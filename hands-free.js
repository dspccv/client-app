(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { chatInput } = dom;
  const {
    clampHandsFreePauseSec,
    normalizeHandsFreeButton,
    getHandsFreeButtonLabel,
    isEditableTarget,
    showToast,
    setAudioSessionType,
    closeDecodeAudioContext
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

  // Adaptive VAD tuning (handles quiet rooms & car cabin noise cleanly)
  const VAD_CALIBRATE_MS = 380;
  const VAD_SPEECH_CONFIRM_MS = 150;
  const VAD_RESUME_CONFIRM_MS = 95;
  const VAD_SILENCE_HOLD_MS = 650;
  const VAD_MIN_SPEECH_RMS = 0.022;
  const VAD_MIN_SILENCE_RMS = 0.015;
  const AUTO_LISTEN_DELAY_MS = 360;
  const HEADSET_DEBOUNCE_MS = 360;

  let phase = 'off'; // 'off' | 'starting' | 'paused' | 'listening' | 'countdown' | 'transcribing' | 'sending' | 'thinking' | 'speaking'
  let sessionToken = 0;

  // Dedicated Hands-Free mic & VAD resources (strictly isolated from manual stt.js recording)
  const hfStreams = new Set();
  let hfMediaStream = null;
  let hfRecorder = null;
  let hfChunks = [];
  let hfMimeType = 'audio/mp4';
  let hfRecStartedAt = 0;

  // Single reusable AudioContext warmed synchronously inside the tap gesture so iOS Safari keeps VAD running across turns
  let vadAudioCtx = null;
  let vadAnalyser = null;
  let vadSourceNode = null;
  let vadDataArray = null;
  let vadRafId = null;

  let vadNoiseFloor = 0.01;
  let vadCalibratingUntil = 0;
  let vadHasSpoken = false;
  let vadSpeechStartAt = 0;
  let vadSilenceStartAt = 0;
  let vadVoiceActive = false;

  let countdownStartedAt = 0;
  let countdownDurationMs = 4000;
  let lastCountdownDisplayedSec = -1;

  let sttAbortController = null;
  let autoListenTimer = null;
  let postDoneWatchTimer = null;
  let audioSessionResetTimer = null;
  let standbyBridgeActive = false;
  let internalTtsStopGuard = false;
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
    if (audioSessionResetTimer) {
      clearTimeout(audioSessionResetTimer);
      audioSessionResetTimer = null;
    }
  }

  function ensureVadAudioContextSync() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!vadAudioCtx || vadAudioCtx.state === 'closed') {
        vadAudioCtx = new AC();
      }
      if (vadAudioCtx.state === 'suspended' && typeof vadAudioCtx.resume === 'function') {
        vadAudioCtx.resume().catch(() => {});
      }
      return vadAudioCtx;
    } catch (_) {
      return null;
    }
  }

  function stopVadLoop(closeCtx = false) {
    if (vadRafId !== null) {
      cancelAnimationFrame(vadRafId);
      vadRafId = null;
    }
    if (vadSourceNode) {
      try { vadSourceNode.disconnect(); } catch (_) {}
      vadSourceNode = null;
    }
    if (vadAnalyser) {
      try { vadAnalyser.disconnect(); } catch (_) {}
      vadAnalyser = null;
    }
    vadDataArray = null;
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
    if (overlayEl) {
      overlayEl.classList.remove('hf-voice-active');
      overlayEl.style.setProperty('--hf-level', '0');
    }
  }

  function hardStopStream(stream) {
    if (!stream) return;
    try {
      const tracks = typeof stream.getTracks === 'function' ? stream.getTracks().slice() : [];
      tracks.forEach((track) => {
        try { track.onended = null; } catch (_) {}
        try { track.enabled = false; } catch (_) {}
        try { track.stop(); } catch (_) {}
        try {
          if (typeof stream.removeTrack === 'function') stream.removeTrack(track);
        } catch (_) {}
      });
    } catch (_) {}
  }

  function releaseHfMicResources(nextAudioSession = 'ambient', opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const skipSessionReset = Boolean(o.skipSessionReset);
    const closeVadCtx = Boolean(o.closeVadCtx);

    stopVadLoop(closeVadCtx);

    if (audioSessionResetTimer) {
      clearTimeout(audioSessionResetTimer);
      audioSessionResetTimer = null;
    }

    const hadMic = Boolean(hfRecorder || hfMediaStream || hfStreams.size > 0);

    if (hfRecorder) {
      const rec = hfRecorder;
      hfRecorder = null;
      try { rec.ondataavailable = null; } catch (_) {}
      try { rec.onstop = null; } catch (_) {}
      try { rec.onerror = null; } catch (_) {}
      try {
        if (rec.state && rec.state !== 'inactive') rec.stop();
      } catch (_) {}
    }

    if (hfMediaStream) {
      hfStreams.add(hfMediaStream);
      hfMediaStream = null;
    }

    hfStreams.forEach((s) => hardStopStream(s));
    hfStreams.clear();
    hfChunks = [];

    if (hadMic && !skipSessionReset) {
      closeDecodeAudioContext();
      if (document.visibilityState === 'hidden') {
        if (!state.ttsPlayingMsgId || state.ttsPaused) {
          setAudioSessionType(nextAudioSession);
        }
        return;
      }
      // Two-step iOS CoreAudio teardown (clears orange mic dot cleanly before returning to playback/ambient)
      setAudioSessionType('auto');
      audioSessionResetTimer = setTimeout(() => {
        audioSessionResetTimer = null;
        if (
          phase !== 'starting' &&
          phase !== 'listening' &&
          phase !== 'countdown' &&
          state.micState === 'idle' &&
          !state.micStarting &&
          hfStreams.size === 0
        ) {
          if (!state.ttsPlayingMsgId || state.ttsPaused) {
            setAudioSessionType(nextAudioSession);
          }
        }
      }, 190);
    }
  }

  function abortPendingStt() {
    if (sttAbortController) {
      const c = sttAbortController;
      sttAbortController = null;
      try { c.abort(); } catch (_) {}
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
    // Always sync toolbar buttons first even if overlay DOM is missing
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
    if (state.micState !== 'idle') return true;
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

  function runVadFrame() {
    if (phase !== 'listening' && phase !== 'countdown') {
      vadRafId = null;
      return;
    }

    const now = performance.now();
    let rms = 0;

    if (vadAnalyser && vadDataArray) {
      if (vadAudioCtx && vadAudioCtx.state === 'suspended' && typeof vadAudioCtx.resume === 'function') {
        vadAudioCtx.resume().catch(() => {});
      }
      vadAnalyser.getByteTimeDomainData(vadDataArray);
      let sumSq = 0;
      for (let i = 0; i < vadDataArray.length; i++) {
        const centered = (vadDataArray[i] - 128) / 128;
        sumSq += centered * centered;
      }
      rms = Math.sqrt(sumSq / vadDataArray.length);
    }

    // Calibrate noise floor over initial 380ms, then gently track ambient noise during silence
    if (now < vadCalibratingUntil) {
      vadNoiseFloor = vadNoiseFloor * 0.72 + rms * 0.28;
    } else if (!vadVoiceActive) {
      const clampedAmbient = Math.min(rms, Math.max(0.06, vadNoiseFloor * 1.5));
      vadNoiseFloor = vadNoiseFloor * 0.965 + clampedAmbient * 0.035;
    }

    const speechThresh = Math.max(VAD_MIN_SPEECH_RMS, vadNoiseFloor * 2.35 + 0.008);
    const silenceThresh = Math.max(VAD_MIN_SILENCE_RMS, vadNoiseFloor * 1.65 + 0.005);

    const visualLevel = Math.max(0, Math.min(1, (rms - vadNoiseFloor) / 0.14));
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
        if (!vadHasSpoken && (now - vadSpeechStartAt) >= VAD_SPEECH_CONFIRM_MS) {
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
      // User resumed speaking before countdown finished -> cancel countdown seamlessly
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
        commitRecordingAndSend(false);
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

  async function startListening(opts = {}) {
    if (!state.handsFree || state.micState !== 'idle' || state.micStarting) return;
    if (document.visibilityState === 'hidden') {
      pauseHandsFree({ silent: true });
      return;
    }

    const fromUserGesture = Boolean(opts && opts.fromUserGesture);
    const myToken = ++sessionToken;
    clearTimers();
    abortPendingStt();

    // Validate STT endpoint upfront so we don't open mic only to fail later
    if (APP.stt && typeof APP.stt.buildEndpoint === 'function') {
      const ep = APP.stt.buildEndpoint();
      if (ep && ep.error) {
        showToast(ep.error);
        pauseHandsFree({ silent: true });
        return;
      }
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Microphone is unavailable in this browser');
      exitHandsFree();
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      showToast('MediaRecorder is not supported');
      exitHandsFree();
      return;
    }

    // Show overlay immediately on Frame 0 before awaiting getUserMedia
    setPhase('starting');

    // Only stop standby silent bridge if it was actually active (avoid thrashing <audio>/audioSession on iOS)
    if (standbyBridgeActive) {
      setStandbyBridge(false);
    }

    // Tear down any leftover mic stream without scheduling a delayed audioSession reset
    releaseHfMicResources('auto', { skipSessionReset: true, closeVadCtx: false });
    if (APP.stt && typeof APP.stt.hasActiveStreams === 'function' && APP.stt.hasActiveStreams()) {
      APP.stt.releaseStreams(false);
    }

    // Keep audioSession in 'auto' while opening hardware mic so iOS binds mic cleanly
    setAudioSessionType('auto');

    // Warm/resume VAD AudioContext synchronously inside user gesture (BEFORE await) so iOS never suspends it
    if (fromUserGesture) {
      ensureVadAudioContextSync();
    }

    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
      } catch (_) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false } });
        } catch (_2) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      }
    } catch (err) {
      if (myToken !== sessionToken || !state.handsFree) return;
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showToast('Microphone access is blocked in Safari settings');
      } else {
        showToast('Failed to access microphone');
      }
      pauseHandsFree({ silent: true });
      return;
    }

    hfStreams.add(stream);

    if (myToken !== sessionToken || !state.handsFree || document.visibilityState === 'hidden') {
      releaseHfMicResources('ambient', { closeVadCtx: false });
      if (state.handsFree) pauseHandsFree({ silent: true });
      return;
    }

    const mimeType = (APP.stt && typeof APP.stt.pickMimeType === 'function')
      ? APP.stt.pickMimeType()
      : '';
    let recorder = null;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (_2) {
        releaseHfMicResources('ambient', { closeVadCtx: false });
        showToast('Failed to initialize recording');
        pauseHandsFree({ silent: true });
        return;
      }
    }

    hfMediaStream = stream;
    hfRecorder = recorder;
    hfChunks = [];
    hfMimeType = recorder.mimeType || mimeType || 'audio/mp4';
    hfRecStartedAt = Date.now();

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        hfChunks.push(e.data);
      }
    };

    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (
          track.readyState === 'ended' &&
          myToken === sessionToken &&
          (phase === 'listening' || phase === 'countdown')
        ) {
          pauseHandsFree({ silent: true });
        }
      };
    });

    // Attach AnalyserNode to the already-warmed VAD AudioContext (never re-creates CoreAudio client mid-stream)
    try {
      const ctx = ensureVadAudioContextSync();
      if (ctx) {
        vadSourceNode = ctx.createMediaStreamSource(stream);
        vadAnalyser = ctx.createAnalyser();
        vadAnalyser.fftSize = 512;
        vadAnalyser.smoothingTimeConstant = 0.25;
        vadSourceNode.connect(vadAnalyser);
        vadDataArray = new Uint8Array(vadAnalyser.fftSize);
      }
    } catch (_) {
      stopVadLoop(false);
    }

    vadNoiseFloor = 0.01;
    vadCalibratingUntil = performance.now() + VAD_CALIBRATE_MS;
    vadHasSpoken = false;
    vadSpeechStartAt = 0;
    vadSilenceStartAt = 0;
    vadVoiceActive = false;
    lastCountdownDisplayedSec = -1;

    try {
      recorder.start(250);
    } catch (_) {
      releaseHfMicResources('ambient', { closeVadCtx: false });
      showToast('Failed to start recording');
      pauseHandsFree({ silent: true });
      return;
    }

    bindMediaSessionForHandsFree();
    setPhase('listening');
    vadRafId = requestAnimationFrame(runVadFrame);
  }

  async function commitRecordingAndSend(fromUserGesture = false) {
    if (phase !== 'listening' && phase !== 'countdown') return;

    const myToken = ++sessionToken;
    clearTimers();
    stopVadLoop(false);

    const recorder = hfRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (hfRecStartedAt || Date.now())) / 1000));
    const mimeType = hfMimeType || 'audio/mp4';

    // Synchronously unlock iOS <audio> inside ring-tap gesture before awaiting recorder stop (mirrors stt.js record-to-send)
    if (fromUserGesture && APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    setPhase('transcribing');

    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        let done = false;
        let t = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (t) clearTimeout(t);
          resolve();
        };
        recorder.onstop = finish;
        recorder.onerror = finish;
        try { recorder.stop(); } catch (_) { finish(); }
        t = setTimeout(finish, 1200);
      });
    }

    const rawChunks = hfChunks.slice();
    // Release hardware mic immediately & return iOS audioSession to 'playback' for upcoming Auto-TTS
    releaseHfMicResources('playback', { closeVadCtx: false });

    if (myToken !== sessionToken || !state.handsFree) {
      return;
    }

    const audioBlob = new Blob(rawChunks, { type: mimeType });
    if (!audioBlob || audioBlob.size < 256) {
      showToast('Recording is too short');
      if (state.handsFree && myToken === sessionToken) {
        scheduleAutoListen(260);
      }
      return;
    }

    if (!APP.stt || typeof APP.stt.transcribeBlob !== 'function') {
      showToast('STT engine unavailable');
      pauseHandsFree({ silent: true });
      return;
    }

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    sttAbortController = ctrl;

    let transcript = '';
    try {
      const res = await APP.stt.transcribeBlob(audioBlob, {
        mimeType,
        elapsedSec,
        signal: ctrl ? ctrl.signal : null
      });
      if (sttAbortController === ctrl) sttAbortController = null;
      if (myToken !== sessionToken || !state.handsFree) return;
      if (res && res.canceled) return;
      transcript = String((res && res.transcript) || '').trim();
    } catch (err) {
      if (sttAbortController === ctrl) sttAbortController = null;
      if (myToken !== sessionToken || !state.handsFree) return;
      showToast(err && err.message ? err.message : 'Transcription error');
      pauseHandsFree({ silent: true });
      return;
    }

    if (!transcript) {
      showToast('No speech recognized');
      if (state.handsFree && myToken === sessionToken) {
        scheduleAutoListen(280);
      }
      return;
    }

    if (APP.stt && typeof APP.stt.appendTranscript === 'function') {
      APP.stt.appendTranscript(transcript);
    } else if (chatInput) {
      chatInput.value = chatInput.value.trim() ? `${chatInput.value.trim()} ${transcript}` : transcript;
    }

    if (APP.ui) {
      APP.ui.updateComposerLayout();
      APP.ui.syncSendButton();
    }

    setPhase('sending');

    if (APP.chat && typeof APP.chat.sendOrStop === 'function') {
      try {
        await APP.chat.sendOrStop();
      } catch (_) {
        if (myToken === sessionToken && state.handsFree) {
          pauseHandsFree({ silent: true });
        }
      }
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
      if (state.micState !== 'idle' || state.generatingMsgId || state.ttsPlayingMsgId) return;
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
    abortPendingStt();
    releaseHfMicResources('ambient', { closeVadCtx: false });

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
    abortPendingStt();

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
        commitRecordingAndSend(isGesture);
      } else {
        pauseHandsFree();
      }
      return;
    }

    if (phase === 'countdown') {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      commitRecordingAndSend(isGesture);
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

    // If AI is already speaking or generating right now, sync seamlessly to its live state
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
    abortPendingStt();
    releaseHfMicResources('ambient', { closeVadCtx: true });

    state.handsFree = false;
    phase = 'off';

    setStandbyBridge(false);
    renderOverlay();

    if (!opts || !opts.silent) {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
    }
  }

  function toggleHandsFree() {
    if (state.micState !== 'idle' || state.micStarting) return;
    if (state.handsFree) {
      exitHandsFree();
    } else {
      enterHandsFree();
    }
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
     BUS SUBSCRIPTIONS (CHAT + TTS LIFECYCLE)
     ========================================================================= */
  bus.on('ai:start', () => {
    if (!state.handsFree) return;
    clearTimers();
    if (phase === 'sending' || phase === 'paused' || phase === 'thinking') {
      setPhase('thinking');
    } else if (phase === 'starting' || phase === 'listening' || phase === 'countdown') {
      // User typed and hit Send manually while Hands-Free was open
      releaseHfMicResources('playback', { closeVadCtx: false });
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
    // Safety net: if AI finished and TTS neither started nor queued (e.g. Dialogue Only filtered all text), resume listening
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
      releaseHfMicResources('playback', { closeVadCtx: false });
    }
    bindMediaSessionForHandsFree();
    setPhase('speaking');
  });

  bus.on('tts:ended', () => {
    if (!state.handsFree) return;
    if (APP.tts && typeof APP.tts.hasStaged === 'function' && APP.tts.hasStaged()) {
      // Persona handoff in progress: keep waiting seamlessly for Persona B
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
    if (reason === 'stream_start' || reason === 'handoff_commit' || reason === 'hands_free_barge_in') {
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
    hasActiveStreams: () => hfStreams.size > 0
  };
})(window.APP = window.APP || {});
