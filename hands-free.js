(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const {
    clampHandsFreePauseSec,
    normalizeHandsFreeButton,
    getHandsFreeButtonLabel,
    isEditableTarget
  } = core;

  let overlayEl = null;
  let ringBtnEl = null;
  let ringProgressEl = null;
  let spinnerEl = null;
  let statusTextEl = null;
  let statusSubEl = null;
  let ringBtnBound = false;

  const RING_RADIUS = 138;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ~867.08

  // Adaptive VAD tuning (runs directly on the live MediaStream opened by stt.js)
  const VAD_CALIBRATE_MS = 340;
  const VAD_SPEECH_CONFIRM_MS = 120;
  const VAD_LOUD_CONFIRM_MS = 60;
  const VAD_RESUME_CONFIRM_MS = 85;
  const VAD_SILENCE_HOLD_MS = 650;
  const VAD_MIN_SPEECH_RMS = 0.011;
  const VAD_MIN_SILENCE_RMS = 0.007;
  const AUTO_LISTEN_DELAY_MS = 360;
  const HEADSET_DEBOUNCE_MS = 360;

  let phase = 'off'; // 'off' | 'starting' | 'paused' | 'listening' | 'countdown' | 'transcribing' | 'sending' | 'thinking' | 'speaking'
  let sessionToken = 0;

  // Lightweight VAD analyser attached to stt.js's active MediaStream (read-only tap, never owns mic tracks)
  let vadAudioCtx = null;
  let vadAnalyser = null;
  let vadSourceNode = null;
  let vadSilentGain = null;
  let vadFloatData = null;
  let vadByteData = null;
  let vadRafId = null;
  let vadStreamRef = null;

  let vadNoiseFloor = 0.005;
  let vadSmoothedRms = 0;
  let vadCalibratingUntil = 0;
  let vadCalibrationStarted = false;
  let vadGotSignal = false;
  let vadListeningStartedAt = 0;
  let vadRecoveryAttempted = false;
  let vadHasSpoken = false;
  let vadSpeechStartAt = 0;
  let vadSilenceStartAt = 0;
  let vadVoiceActive = false;

  let countdownStartedAt = 0;
  let countdownDurationMs = 4000;
  let lastCountdownDisplayedSec = -1;

  let autoListenTimer = null;
  let postDoneWatchTimer = null;
  let standbyBridgeActive = false;
  let internalTtsStopGuard = false;
  let internalSttCancelGuard = false;
  let lastHeadsetTriggerAt = 0;

  const PHASE_CLASSES = [
    'hf-state-starting',
    'hf-state-paused',
    'hf-state-listening',
    'hf-state-countdown',
    'hf-state-transcribing',
    'hf-state-sending',
    'hf-state-thinking',
    'hf-state-speaking'
  ];

  function ensureOverlayDom() {
    if (!overlayEl || !overlayEl.isConnected) {
      overlayEl = document.getElementById('handsFreeOverlay');
      ringBtnEl = document.getElementById('handsFreeRingBtn');
      ringProgressEl = document.getElementById('handsFreeRingProgress');
      spinnerEl = document.getElementById('handsFreeSpinner');
      statusTextEl = document.getElementById('handsFreeStatusText');
      statusSubEl = document.getElementById('handsFreeStatusSub');
      ringBtnBound = false;
    }
    if (ringBtnEl && !ringBtnBound) {
      ringBtnBound = true;
      ringBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!state.handsFree || phase === 'off') return;
        triggerControl('ring');
      });
    }
    return overlayEl;
  }

  function syncButtonsUI() {
    if (APP.ui && typeof APP.ui.syncHandsFreeButtons === 'function') {
      APP.ui.syncHandsFreeButtons();
      return;
    }
    const hfOn = Boolean(state.handsFree);
    const hfBtn = dom.handsFreeBtn || document.getElementById('handsFreeBtn');
    const autoBtn = dom.autoTtsBtn || document.getElementById('autoTtsBtn');
    if (hfBtn) {
      hfBtn.classList.toggle('is-active', hfOn);
      hfBtn.setAttribute('aria-pressed', String(hfOn));
    }
    if (autoBtn) {
      autoBtn.classList.toggle('is-hf-locked', hfOn);
      if (state.micState === 'idle') {
        autoBtn.disabled = hfOn;
        if (hfOn) autoBtn.setAttribute('aria-disabled', 'true');
        else autoBtn.removeAttribute('aria-disabled');
      }
    }
  }

  function clearTimers() {
    if (autoListenTimer) {
      clearTimeout(autoListenTimer);
      autoListenTimer = null;
    }
    if (postDoneWatchTimer) {
      clearTimeout(postDoneWatchTimer);
      postDoneWatchTimer = null;
    }
  }

  function ensureVadAudioContextSync(forceRecreate = false) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (forceRecreate && vadAudioCtx) {
        const old = vadAudioCtx;
        vadAudioCtx = null;
        try {
          if (old.state !== 'closed' && typeof old.close === 'function') {
            old.close().catch(() => {});
          }
        } catch (_) {}
      }
      if (!vadAudioCtx || vadAudioCtx.state === 'closed' || vadAudioCtx.state === 'interrupted') {
        if (vadAudioCtx && vadAudioCtx.state === 'interrupted') {
          const old = vadAudioCtx;
          vadAudioCtx = null;
          try { old.close().catch(() => {}); } catch (_) {}
        }
        vadAudioCtx = new AC();
      }
      if (vadAudioCtx.state !== 'running' && typeof vadAudioCtx.resume === 'function') {
        vadAudioCtx.resume().catch(() => {});
      }
      return vadAudioCtx;
    } catch (_) {
      return null;
    }
  }

  function disconnectVadNodes() {
    if (vadSourceNode) {
      try { vadSourceNode.disconnect(); } catch (_) {}
      vadSourceNode = null;
    }
    if (vadAnalyser) {
      try { vadAnalyser.disconnect(); } catch (_) {}
      vadAnalyser = null;
    }
    if (vadSilentGain) {
      try { vadSilentGain.disconnect(); } catch (_) {}
      vadSilentGain = null;
    }
    vadFloatData = null;
    vadByteData = null;
    vadStreamRef = null;
  }

  function attachVadToStream(stream, forceRecreateCtx = false) {
    disconnectVadNodes();
    if (!stream) return false;
    try {
      const ctx = ensureVadAudioContextSync(forceRecreateCtx);
      if (!ctx) return false;
      vadStreamRef = stream;
      vadSourceNode = ctx.createMediaStreamSource(stream);
      vadAnalyser = ctx.createAnalyser();
      vadAnalyser.fftSize = 1024;
      vadAnalyser.smoothingTimeConstant = 0.2;
      // iOS WebKit pull-based WebAudio graph must terminate at ctx.destination (muted via 0-gain)
      vadSilentGain = ctx.createGain();
      vadSilentGain.gain.value = 0;

      vadSourceNode.connect(vadAnalyser);
      vadAnalyser.connect(vadSilentGain);
      vadSilentGain.connect(ctx.destination);

      if (typeof vadAnalyser.getFloatTimeDomainData === 'function' && typeof Float32Array !== 'undefined') {
        vadFloatData = new Float32Array(vadAnalyser.fftSize);
        vadByteData = null;
      } else {
        vadFloatData = null;
        vadByteData = new Uint8Array(vadAnalyser.fftSize);
      }
      return true;
    } catch (_) {
      disconnectVadNodes();
      return false;
    }
  }

  function stopVadLoop(closeCtx = false) {
    if (vadRafId !== null) {
      cancelAnimationFrame(vadRafId);
      vadRafId = null;
    }
    disconnectVadNodes();
    if (closeCtx && vadAudioCtx) {
      const ctx = vadAudioCtx;
      vadAudioCtx = null;
      try {
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
          ctx.close().catch(() => {});
        }
      } catch (_) {}
    }
    vadVoiceActive = false;
    vadSmoothedRms = 0;
    if (overlayEl) {
      overlayEl.classList.remove('hf-voice-active');
      overlayEl.style.setProperty('--hf-level', '0');
    }
  }

  function cancelSttCaptureSilently() {
    if (!APP.stt || typeof APP.stt.cancel !== 'function') return;
    if (state.micState !== 'idle' || state.micStarting) {
      internalSttCancelGuard = true;
      try {
        APP.stt.cancel({ silent: true });
      } finally {
        internalSttCancelGuard = false;
      }
    }
  }

  function setRingProgressFraction(remainingFrac) {
    if (!ringProgressEl) return;
    const clamped = Math.max(0, Math.min(1, Number(remainingFrac) || 0));
    const offset = RING_CIRCUMFERENCE * (1 - clamped);
    ringProgressEl.style.strokeDasharray = RING_CIRCUMFERENCE.toFixed(2);
    ringProgressEl.style.strokeDashoffset = offset.toFixed(2);
  }

  function getHeadsetHintLabel() {
    const btn = normalizeHandsFreeButton(state.handsFreeButton);
    if (btn === 'off') return '';
    return getHandsFreeButtonLabel(btn);
  }

  function renderOverlay() {
    syncButtonsUI();

    const el = ensureOverlayDom();
    if (!el) return;

    const isOpen = Boolean(state.handsFree && phase !== 'off');
    el.classList.toggle('open', isOpen);
    el.setAttribute('aria-hidden', String(!isOpen));

    PHASE_CLASSES.forEach((cls) => el.classList.remove(cls));
    if (phase !== 'off') {
      el.classList.add(`hf-state-${phase}`);
    } else {
      el.classList.add('hf-state-paused');
    }

    const showSpinner =
      phase === 'starting' ||
      phase === 'transcribing' ||
      phase === 'sending' ||
      phase === 'thinking';
    if (spinnerEl) spinnerEl.hidden = !showSpinner;

    let mainLabel = 'Paused';
    let subLabel = 'Tap to speak';

    if (phase === 'starting') {
      mainLabel = 'Listening…';
      subLabel = 'Opening microphone';
      setRingProgressFraction(0);
    } else if (phase === 'paused') {
      mainLabel = 'Paused';
      const hs = getHeadsetHintLabel();
      subLabel = hs ? `Tap or ${hs} to speak` : 'Tap to speak';
      setRingProgressFraction(0);
    } else if (phase === 'listening') {
      mainLabel = 'Listening';
      subLabel = vadHasSpoken ? 'Tap to send now' : 'Speak now · Tap to pause';
      setRingProgressFraction(1);
    } else if (phase === 'countdown') {
      const remainMs = Math.max(0, countdownDurationMs - (performance.now() - countdownStartedAt));
      const sec = Math.max(1, Math.ceil(remainMs / 1000));
      mainLabel = `Sending in ${sec}s`;
      subLabel = 'Tap to send now';
    } else if (phase === 'transcribing') {
      mainLabel = 'Transcribing…';
      subLabel = 'Tap to cancel';
      setRingProgressFraction(0);
    } else if (phase === 'sending') {
      mainLabel = 'Sending…';
      subLabel = 'Tap to cancel';
      setRingProgressFraction(0);
    } else if (phase === 'thinking') {
      mainLabel = 'Thinking…';
      subLabel = 'Tap to cancel';
      setRingProgressFraction(0);
    } else if (phase === 'speaking') {
      mainLabel = 'Speaking';
      subLabel = 'Tap to interrupt';
      setRingProgressFraction(1);
    }

    if (statusTextEl) statusTextEl.textContent = mainLabel;
    if (statusSubEl) statusSubEl.textContent = subLabel;
  }

  function setPhase(nextPhase) {
    phase = nextPhase;
    if (nextPhase !== 'listening') {
      vadVoiceActive = false;
      if (overlayEl) {
        overlayEl.classList.remove('hf-voice-active');
        overlayEl.style.setProperty('--hf-level', '0');
      }
    }
    renderOverlay();
  }

  function bindMediaSessionForHandsFree() {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
      const ms = navigator.mediaSession;
      if (typeof ms.setActionHandler !== 'function') return;

      const wrap = (actionName, fallbackFn) => {
        try {
          ms.setActionHandler(actionName, () => {
            if (state.handsFree && handleMediaAction(actionName)) return;
            if (typeof fallbackFn === 'function') fallbackFn();
          });
        } catch (_) {}
      };

      wrap('play', () => {
        if (state.ttsPlayingMsgId && state.ttsPaused && APP.tts) {
          APP.tts.toggle(state.ttsPlayingMsgId, true);
        }
      });
      wrap('pause', () => {
        if (state.ttsPlayingMsgId && !state.ttsPaused && APP.tts) {
          APP.tts.toggle(state.ttsPlayingMsgId, true);
        }
      });
      wrap('stop', () => {
        if (state.ttsPlayingMsgId && APP.tts) {
          APP.tts.stop('media_session_stop');
        }
      });
      wrap('nexttrack', null);
      wrap('previoustrack', null);
    } catch (_) {}
  }

  function setStandbyBridge(active) {
    const next = Boolean(active);
    if (next === standbyBridgeActive) return;
    standbyBridgeActive = next;
    if (APP.tts && typeof APP.tts.setHandsFreeBridge === 'function') {
      APP.tts.setHandsFreeBridge(next);
    }
  }

  function syncStandbyBridge() {
    const btnMode = normalizeHandsFreeButton(state.handsFreeButton);
    const needBridge = Boolean(
      state.handsFree &&
      phase === 'paused' &&
      btnMode !== 'off' &&
      document.visibilityState !== 'hidden' &&
      !state.ttsPlayingMsgId &&
      !state.generatingMsgId &&
      state.micState === 'idle'
    );
    if (needBridge) {
      bindMediaSessionForHandsFree();
      setStandbyBridge(true);
    } else if (phase === 'off' || phase === 'starting' || phase === 'listening' || phase === 'countdown') {
      setStandbyBridge(false);
    }
  }

  function isUiBlockedForGlobalKey() {
    if (state.activeBottomPanel) return true;
    if (state.openPopover) return true;
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) return true;
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) return true;
    if (APP.modal && APP.modal.isOpen && APP.modal.isOpen()) return true;
    if (APP.spinner && APP.spinner.isOpen && APP.spinner.isOpen()) return true;
    return false;
  }

  function matchesHeadsetAction(actionName) {
    const bound = normalizeHandsFreeButton(state.handsFreeButton);
    if (bound === 'off') return false;
    if (bound === 'single_tap') {
      return actionName === 'play' || actionName === 'pause' || actionName === 'stop';
    }
    if (bound === 'double_tap') {
      return actionName === 'nexttrack';
    }
    if (bound === 'triple_tap') {
      return actionName === 'previoustrack';
    }
    return false;
  }

  function handleMediaAction(actionName) {
    if (!state.handsFree || phase === 'off') return false;
    if (!matchesHeadsetAction(actionName)) return false;

    const now = Date.now();
    if (now - lastHeadsetTriggerAt < HEADSET_DEBOUNCE_MS) return true;
    lastHeadsetTriggerAt = now;

    triggerControl('headset');
    return true;
  }

  function onExternalAudioPause() {
    if (!state.handsFree || phase !== 'speaking') return false;
    if (normalizeHandsFreeButton(state.handsFreeButton) !== 'single_tap') return false;

    const now = Date.now();
    if (now - lastHeadsetTriggerAt < HEADSET_DEBOUNCE_MS) return true;
    lastHeadsetTriggerAt = now;

    triggerControl('headset');
    return true;
  }

  function sampleMicRms() {
    if (!vadAnalyser) return 0;
    if (vadAudioCtx && vadAudioCtx.state !== 'running' && typeof vadAudioCtx.resume === 'function') {
      vadAudioCtx.resume().catch(() => {});
    }
    if (vadFloatData) {
      vadAnalyser.getFloatTimeDomainData(vadFloatData);
      let sumSq = 0;
      for (let i = 0; i < vadFloatData.length; i++) {
        const v = vadFloatData[i];
        sumSq += v * v;
      }
      return Math.sqrt(sumSq / vadFloatData.length);
    }
    if (vadByteData) {
      vadAnalyser.getByteTimeDomainData(vadByteData);
      let sumSq = 0;
      for (let i = 0; i < vadByteData.length; i++) {
        const centered = (vadByteData[i] - 128) / 128;
        sumSq += centered * centered;
      }
      return Math.sqrt(sumSq / vadByteData.length);
    }
    return 0;
  }

  function runVadFrame() {
    if (phase !== 'listening' && phase !== 'countdown') {
      vadRafId = null;
      return;
    }

    const now = performance.now();
    const rawRms = sampleMicRms();

    if (rawRms > 0.00015) {
      vadGotSignal = true;
      if (!vadCalibrationStarted) {
        vadCalibrationStarted = true;
        vadNoiseFloor = Math.min(0.03, rawRms);
        vadCalibratingUntil = now + VAD_CALIBRATE_MS;
      }
    } else if (!vadGotSignal && !vadRecoveryAttempted && vadStreamRef && (now - vadListeningStartedAt) > 900) {
      vadRecoveryAttempted = true;
      attachVadToStream(vadStreamRef, true);
    }

    if (rawRms > vadSmoothedRms) {
      vadSmoothedRms = vadSmoothedRms * 0.40 + rawRms * 0.60;
    } else {
      vadSmoothedRms = vadSmoothedRms * 0.78 + rawRms * 0.22;
    }
    const rms = vadSmoothedRms;

    if (vadCalibrationStarted && now < vadCalibratingUntil) {
      const clampedInit = Math.min(rawRms, 0.045);
      vadNoiseFloor = vadNoiseFloor * 0.78 + clampedInit * 0.22;
    } else if (vadGotSignal && !vadVoiceActive) {
      const clampedAmbient = Math.min(rawRms, Math.max(0.035, vadNoiseFloor * 1.4));
      vadNoiseFloor = vadNoiseFloor * 0.97 + clampedAmbient * 0.03;
    }

    const speechThresh = Math.max(VAD_MIN_SPEECH_RMS, vadNoiseFloor * 2.15 + 0.005);
    const silenceThresh = Math.max(VAD_MIN_SILENCE_RMS, vadNoiseFloor * 1.45 + 0.003);

    const visualLevel = Math.max(0, Math.min(1, (rms - vadNoiseFloor) / 0.08));
    if (overlayEl) {
      overlayEl.style.setProperty('--hf-level', visualLevel.toFixed(3));
    }

    if (phase === 'listening') {
      if (rms >= speechThresh) {
        vadSilenceStartAt = 0;
        if (!vadSpeechStartAt) vadSpeechStartAt = now;
        if (!vadVoiceActive) {
          vadVoiceActive = true;
          if (overlayEl) overlayEl.classList.add('hf-voice-active');
        }
        const needMs = rms >= speechThresh * 1.8 ? VAD_LOUD_CONFIRM_MS : VAD_SPEECH_CONFIRM_MS;
        if (!vadHasSpoken && (now - vadSpeechStartAt) >= needMs) {
          vadHasSpoken = true;
          if (statusSubEl) statusSubEl.textContent = 'Tap to send now';
        }
      } else if (rms < silenceThresh) {
        vadSpeechStartAt = 0;
        if (vadVoiceActive) {
          vadVoiceActive = false;
          if (overlayEl) overlayEl.classList.remove('hf-voice-active');
        }
        if (vadHasSpoken) {
          if (!vadSilenceStartAt) vadSilenceStartAt = now;
          if ((now - vadSilenceStartAt) >= VAD_SILENCE_HOLD_MS) {
            enterCountdown();
          }
        }
      }
    } else if (phase === 'countdown') {
      if (rms >= speechThresh) {
        if (!vadSpeechStartAt) vadSpeechStartAt = now;
        if ((now - vadSpeechStartAt) >= VAD_RESUME_CONFIRM_MS) {
          vadSilenceStartAt = 0;
          vadVoiceActive = true;
          if (overlayEl) overlayEl.classList.add('hf-voice-active');
          setPhase('listening');
          vadRafId = requestAnimationFrame(runVadFrame);
          return;
        }
      } else {
        vadSpeechStartAt = 0;
      }

      const elapsed = now - countdownStartedAt;
      const remainMs = Math.max(0, countdownDurationMs - elapsed);
      const remainFrac = countdownDurationMs > 0 ? (remainMs / countdownDurationMs) : 0;
      setRingProgressFraction(remainFrac);

      const displaySec = Math.max(1, Math.ceil(remainMs / 1000));
      if (displaySec !== lastCountdownDisplayedSec) {
        lastCountdownDisplayedSec = displaySec;
        if (statusTextEl) statusTextEl.textContent = `Sending in ${displaySec}s`;
      }

      if (remainMs <= 0) {
        vadRafId = null;
        commitRecordingAndSend();
        return;
      }
    }

    vadRafId = requestAnimationFrame(runVadFrame);
  }

  function enterCountdown() {
    if (phase !== 'listening') return;
    const pauseSec = clampHandsFreePauseSec(state.handsFreePauseSec);
    countdownDurationMs = pauseSec * 1000;
    countdownStartedAt = performance.now();
    lastCountdownDisplayedSec = pauseSec;
    vadSpeechStartAt = 0;
    setPhase('countdown');
    setRingProgressFraction(1);
  }

  function startListening(opts = {}) {
    if (!state.handsFree || state.micState !== 'idle' || state.micStarting) return;
    if (document.visibilityState === 'hidden') {
      pauseHandsFree({ silent: true });
      return;
    }

    sessionToken += 1;
    clearTimers();
    stopVadLoop(false);

    if (standbyBridgeActive) {
      setStandbyBridge(false);
    }

    // Warm VAD AudioContext synchronously inside user gesture before stt.js awaits getUserMedia
    if (opts && opts.fromUserGesture) {
      ensureVadAudioContextSync(false);
    }

    setPhase('starting');

    // Delegate 100% of microphone acquisition, MediaRecorder & iOS audioSession handling to stt.js
    if (APP.stt && typeof APP.stt.start === 'function') {
      APP.stt.start({ handsFree: true });
    } else {
      pauseHandsFree({ silent: true });
    }
  }

  function commitRecordingAndSend() {
    if (phase !== 'listening' && phase !== 'countdown') return;
    clearTimers();
    stopVadLoop(false);

    // Delegate stop, audioSession teardown, iOS TTS unlock, transcription & auto-send to stt.js
    if (APP.stt && typeof APP.stt.stop === 'function' && state.micState === 'recording') {
      APP.stt.stop(true);
    } else {
      pauseHandsFree({ silent: true });
    }
  }

  function scheduleAutoListen(delayMs = AUTO_LISTEN_DELAY_MS) {
    if (autoListenTimer) {
      clearTimeout(autoListenTimer);
      autoListenTimer = null;
    }
    const myToken = sessionToken;
    autoListenTimer = setTimeout(() => {
      autoListenTimer = null;
      if (myToken !== sessionToken || !state.handsFree) return;
      if (document.visibilityState === 'hidden') {
        pauseHandsFree({ silent: true });
        return;
      }
      if (state.micState !== 'idle' || state.micStarting || state.generatingMsgId || state.ttsPlayingMsgId) return;
      if (APP.tts && typeof APP.tts.hasStaged === 'function' && APP.tts.hasStaged()) return;
      if (isUiBlockedForGlobalKey()) {
        pauseHandsFree({ silent: true });
        return;
      }
      startListening({ fromUserGesture: false });
    }, delayMs);
  }

  function pauseHandsFree(opts = {}) {
    if (!state.handsFree) return;
    sessionToken += 1;
    clearTimers();
    stopVadLoop(false);
    cancelSttCaptureSilently();

    if (phase !== 'paused') {
      setPhase('paused');
    } else {
      renderOverlay();
    }
    syncStandbyBridge();

    if (!opts || !opts.silent) {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
    }
  }

  function interruptAndListen(fromUserGesture = true) {
    if (!state.handsFree) return;
    clearTimers();
    stopVadLoop(false);

    if (state.generatingMsgId && APP.chat && typeof APP.chat.abort === 'function') {
      APP.chat.abort(false, true);
    }

    if (state.ttsPlayingMsgId && APP.tts && typeof APP.tts.stop === 'function') {
      internalTtsStopGuard = true;
      try {
        APP.tts.stop('hands_free_barge_in');
      } finally {
        internalTtsStopGuard = false;
      }
    }

    try { if (navigator.vibrate) navigator.vibrate(14); } catch (_) {}
    startListening({ fromUserGesture });
  }

  function triggerControl(source = 'ring') {
    if (!state.handsFree || phase === 'off') return;
    const isGesture = source === 'ring';

    if (phase === 'starting') {
      pauseHandsFree();
      return;
    }

    if (phase === 'paused') {
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      startListening({ fromUserGesture: isGesture });
      return;
    }

    if (phase === 'listening') {
      if (vadHasSpoken) {
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
        commitRecordingAndSend();
      } else {
        pauseHandsFree();
      }
      return;
    }

    if (phase === 'countdown') {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      commitRecordingAndSend();
      return;
    }

    if (phase === 'transcribing') {
      pauseHandsFree();
      return;
    }

    if (phase === 'sending' || phase === 'thinking') {
      if (state.generatingMsgId && APP.chat && typeof APP.chat.abort === 'function') {
        APP.chat.abort(false, true);
      }
      if (state.ttsPlayingMsgId && APP.tts && typeof APP.tts.stop === 'function') {
        internalTtsStopGuard = true;
        try {
          APP.tts.stop('hands_free_cancel');
        } finally {
          internalTtsStopGuard = false;
        }
      }
      pauseHandsFree();
      return;
    }

    if (phase === 'speaking') {
      interruptAndListen(isGesture);
    }
  }

  function enterHandsFree() {
    if (state.handsFree) return;
    if (state.micState !== 'idle' || state.micStarting) return;

    ensureOverlayDom();

    // Permanently bless iOS Safari <audio> inside the tap gesture without mutating audioSession
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(false, { blessOnly: true });
    }

    if (APP.ui) {
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
      if (typeof APP.ui.closePersonaPicker === 'function') APP.ui.closePersonaPicker();
      if (typeof APP.ui.closeVoicePicker === 'function') APP.ui.closeVoicePicker();
    }
    if (APP.drawer && typeof APP.drawer.close === 'function') APP.drawer.close();
    if (APP.history && typeof APP.history.close === 'function') APP.history.close();
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    state.handsFree = true;
    try { if (navigator.vibrate) navigator.vibrate(14); } catch (_) {}

    if (APP.ui && typeof APP.ui.syncFloatingPanelsPosition === 'function') {
      APP.ui.syncFloatingPanelsPosition();
    }

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      bindMediaSessionForHandsFree();
      setPhase('speaking');
      return;
    }
    if (state.generatingMsgId) {
      if (APP.tts && typeof APP.tts.unlockSync === 'function') {
        APP.tts.unlockSync(true);
      }
      bindMediaSessionForHandsFree();
      setPhase('thinking');
      return;
    }

    startListening({ fromUserGesture: true });
  }

  function exitHandsFree(opts = {}) {
    if (!state.handsFree && phase === 'off') return;
    sessionToken += 1;
    clearTimers();
    stopVadLoop(true);
    cancelSttCaptureSilently();

    state.handsFree = false;
    phase = 'off';

    setStandbyBridge(false);
    renderOverlay();

    if (!opts || !opts.silent) {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
    }
  }

  function toggleHandsFree() {
    if (state.handsFree) {
      exitHandsFree();
      return;
    }
    if (state.micState !== 'idle' || state.micStarting) return;
    enterHandsFree();
  }

  function onVisibilityHidden() {
    if (!state.handsFree) return;
    if (phase === 'starting' || phase === 'listening' || phase === 'countdown') {
      pauseHandsFree({ silent: true });
    } else if (phase === 'paused') {
      setStandbyBridge(false);
    }
  }

  function setBottomOffset(px) {
    const el = ensureOverlayDom();
    if (!el) return;
    const val = Math.max(88, Math.round(Number(px) || 188));
    el.style.setProperty('--hf-bottom', `${val}px`);
  }

  ensureOverlayDom();

  /* =========================================================================
     HARDWARE / BLUETOOTH KEYBOARD LISTENERS
     ========================================================================= */
  window.addEventListener('keydown', (e) => {
    if (!state.handsFree || phase === 'off') return;
    if (isEditableTarget(e.target) || isUiBlockedForGlobalKey()) return;

    const bound = normalizeHandsFreeButton(state.handsFreeButton);
    if (bound === 'off') return;

    const rawCode = String(e.code || '').trim();
    const rawKey = String(e.key || '').trim();
    let matched = false;

    if (bound === 'single_tap' && (rawCode === 'MediaPlayPause' || rawKey === 'MediaPlayPause')) {
      matched = true;
    } else if (bound === 'double_tap' && (rawCode === 'MediaTrackNext' || rawKey === 'MediaTrackNext')) {
      matched = true;
    } else if (bound === 'triple_tap' && (rawCode === 'MediaTrackPrevious' || rawKey === 'MediaTrackPrevious')) {
      matched = true;
    } else if (bound.startsWith('key:')) {
      const target = bound.slice(4);
      if (target && (rawCode === target || rawKey === target)) {
        matched = true;
      }
    }

    if (!matched) return;
    e.preventDefault();
    e.stopPropagation();

    const now = Date.now();
    if (now - lastHeadsetTriggerAt < HEADSET_DEBOUNCE_MS) return;
    lastHeadsetTriggerAt = now;

    triggerControl('headset');
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      onVisibilityHidden();
    } else if (state.handsFree && phase === 'paused') {
      syncStandbyBridge();
    }
  });

  /* =========================================================================
     BUS SUBSCRIPTIONS (STT + CHAT + TTS LIFECYCLE)
     ========================================================================= */
  bus.on('stt:recording', (ev) => {
    if (!state.handsFree || !ev || !ev.handsFree) return;
    attachVadToStream(ev.stream, false);

    vadNoiseFloor = 0.005;
    vadSmoothedRms = 0;
    vadCalibrationStarted = false;
    vadCalibratingUntil = performance.now() + VAD_CALIBRATE_MS;
    vadGotSignal = false;
    vadListeningStartedAt = performance.now();
    vadRecoveryAttempted = false;
    vadHasSpoken = false;
    vadSpeechStartAt = 0;
    vadSilenceStartAt = 0;
    vadVoiceActive = false;
    lastCountdownDisplayedSec = -1;

    bindMediaSessionForHandsFree();
    setPhase('listening');
    vadRafId = requestAnimationFrame(runVadFrame);
  });

  bus.on('stt:transcribing', (ev) => {
    if (!state.handsFree || !ev || !ev.handsFree) return;
    stopVadLoop(false);
    setPhase('transcribing');
  });

  bus.on('stt:idle', (ev) => {
    if (!state.handsFree || !ev || !ev.handsFree) return;
    stopVadLoop(false);
    if (internalSttCancelGuard) return;

    const outcome = ev.outcome || '';
    if (outcome === 'sent') {
      setPhase('sending');
      return;
    }
    if (outcome === 'unsupported') {
      exitHandsFree({ silent: true });
      return;
    }
    if (outcome === 'too_short' || outcome === 'empty') {
      scheduleAutoListen(280);
      return;
    }
    if (phase !== 'paused' && phase !== 'off') {
      pauseHandsFree({ silent: true });
    }
  });

  bus.on('ai:start', () => {
    if (!state.handsFree) return;
    clearTimers();
    if (phase === 'sending' || phase === 'paused' || phase === 'thinking') {
      setPhase('thinking');
    } else if (phase === 'starting' || phase === 'listening' || phase === 'countdown') {
      stopVadLoop(false);
      cancelSttCaptureSilently();
      setPhase('thinking');
    }
  });

  bus.on('ai:done', (info) => {
    if (!state.handsFree) return;
    if (info && info.emptyText) {
      if (!state.ttsPlayingMsgId && !(APP.tts && APP.tts.hasStaged && APP.tts.hasStaged())) {
        scheduleAutoListen(360);
      }
      return;
    }
    if (postDoneWatchTimer) clearTimeout(postDoneWatchTimer);
    const myToken = sessionToken;
    postDoneWatchTimer = setTimeout(() => {
      postDoneWatchTimer = null;
      if (myToken !== sessionToken || !state.handsFree) return;
      if (
        (phase === 'thinking' || phase === 'sending') &&
        !state.generatingMsgId &&
        !state.ttsPlayingMsgId &&
        !(APP.tts && APP.tts.hasStaged && APP.tts.hasStaged())
      ) {
        scheduleAutoListen(180);
      }
    }, 950);
  });

  bus.on('ai:aborted', () => {
    if (!state.handsFree) return;
    if (phase === 'sending' || phase === 'thinking') {
      pauseHandsFree({ silent: true });
    }
  });

  bus.on('ai:error', () => {
    if (!state.handsFree) return;
    if (phase === 'sending' || phase === 'thinking') {
      pauseHandsFree({ silent: true });
    }
  });

  bus.on('tts:started', () => {
    if (!state.handsFree) return;
    standbyBridgeActive = false;
    if (postDoneWatchTimer) {
      clearTimeout(postDoneWatchTimer);
      postDoneWatchTimer = null;
    }
    if (phase === 'starting' || phase === 'listening' || phase === 'countdown') {
      stopVadLoop(false);
      cancelSttCaptureSilently();
    }
    bindMediaSessionForHandsFree();
    setPhase('speaking');
  });

  bus.on('tts:ended', () => {
    if (!state.handsFree) return;
    if (APP.tts && typeof APP.tts.hasStaged === 'function' && APP.tts.hasStaged()) {
      return;
    }
    if (state.generatingMsgId) {
      setPhase('thinking');
      return;
    }
    if (document.visibilityState === 'hidden') {
      pauseHandsFree({ silent: true });
      return;
    }
    if (phase === 'speaking' || phase === 'thinking') {
      scheduleAutoListen(AUTO_LISTEN_DELAY_MS);
    }
  });

  bus.on('tts:paused', () => {
    if (!state.handsFree || internalTtsStopGuard) return;
    if (phase === 'speaking') {
      pauseHandsFree({ silent: true });
    }
  });

  bus.on('tts:stopped', (ev) => {
    if (!state.handsFree || internalTtsStopGuard) return;
    const reason = String((ev && ev.reason) || '');
    if (reason === 'stream_start' || reason === 'handoff_commit' || reason === 'hands_free_barge_in' || reason === 'mic_start') {
      return;
    }
    if (phase === 'speaking') {
      pauseHandsFree({ silent: true });
    }
  });

  bus.on('tts:error', () => {
    if (!state.handsFree) return;
    if (phase === 'speaking' || phase === 'thinking' || phase === 'sending') {
      pauseHandsFree({ silent: true });
    }
  });

  APP.handsFree = {
    enter: enterHandsFree,
    exit: exitHandsFree,
    toggle: toggleHandsFree,
    pause: pauseHandsFree,
    trigger: triggerControl,
    isActive: () => Boolean(state.handsFree && phase !== 'off'),
    getPhase: () => phase,
    setBottomOffset,
    handleMediaAction,
    onExternalAudioPause,
    onVisibilityHidden,
    hasActiveStreams: () => Boolean(APP.stt && typeof APP.stt.isHandsFreeCapture === 'function' && APP.stt.isHandsFreeCapture() && APP.stt.hasActiveStreams())
  };
})(window.APP = window.APP || {});
