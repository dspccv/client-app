(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { handsFreeBtn, autoTtsBtn, bottomDock, chatInput } = dom;
  const {
    clampHandsFreePauseSec,
    normalizeHandsFreeButton,
    showToast,
    setAudioSessionType
  } = core;

  const overlayEl = document.getElementById('handsFreeOverlay');
  const ringBtn = document.getElementById('handsFreeRingBtn');
  const ringProgressEl = document.getElementById('handsFreeRingProgress');
  const spinnerEl = document.getElementById('handsFreeSpinner');
  const statusTextEl = document.getElementById('handsFreeStatusText');
  const statusSubEl = document.getElementById('handsFreeStatusSub');

  const RING_RADIUS = 138;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS; // ~867.08

  // VAD tuning
  const VAD_SPEECH_RMS = 0.022;
  const VAD_SILENCE_RMS = 0.013;
  const VAD_SPEECH_HOLD_MS = 160;
  const VAD_SILENCE_DELAY_MS = 450;

  let phase = 'off'; // 'off' | 'paused' | 'listening' | 'countdown' | 'transcribing' | 'sending' | 'thinking' | 'speaking'
  let sessionToken = 0;

  // Audio capture & VAD resources
  let hfStream = null;
  let hfRecorder = null;
  let hfChunks = [];
  let hfMimeType = '';
  let hfRecStartedAt = 0;
  let hfAudioCtx = null;
  let hfAnalyser = null;
  let hfSourceNode = null;
  let hfTimeDomainBuf = null;
  let hfRafId = null;

  // VAD state
  let hasSpoken = false;
  let speechStartAt = 0;
  let silenceStartAt = 0;
  let countdownStartAt = 0;
  let countdownTotalMs = 4000;
  let smoothedLevel = 0;

  // STT / Timers
  let sttAbortController = null;
  let autoListenTimer = null;
  let lastActionAt = 0;

  const PHASE_CLASSES = [
    'hf-state-paused',
    'hf-state-listening',
    'hf-state-countdown',
    'hf-state-transcribing',
    'hf-state-sending',
    'hf-state-thinking',
    'hf-state-speaking'
  ];

  function updateOverlayBottomOffset() {
    if (!overlayEl || !bottomDock) return;
    const h = bottomDock.offsetHeight || 188;
    overlayEl.style.setProperty('--hf-bottom', `${h}px`);
  }

  function syncDockButtons() {
    const active = Boolean(state.handsFree);
    if (handsFreeBtn) {
      handsFreeBtn.classList.toggle('is-active', active);
      handsFreeBtn.setAttribute('aria-pressed', String(active));
    }
    if (autoTtsBtn) {
      autoTtsBtn.classList.toggle('is-hf-locked', active);
      autoTtsBtn.disabled = active;
      if (active) {
        autoTtsBtn.setAttribute('aria-disabled', 'true');
      } else {
        autoTtsBtn.removeAttribute('aria-disabled');
      }
    }
  }

  function setRingProgress(frac) {
    if (!ringProgressEl) return;
    const clamped = Math.max(0, Math.min(1, Number(frac) || 0));
    const offset = RING_CIRCUMFERENCE * (1 - clamped);
    ringProgressEl.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(2)}`;
    ringProgressEl.style.strokeDashoffset = `${offset.toFixed(2)}`;
  }

  function setPhase(nextPhase, customSub = null) {
    phase = nextPhase;
    if (!overlayEl) return;

    PHASE_CLASSES.forEach((cls) => overlayEl.classList.remove(cls));
    overlayEl.classList.remove('hf-voice-active');
    overlayEl.style.setProperty('--hf-level', '0');

    const isOpen = Boolean(state.handsFree && nextPhase !== 'off');
    overlayEl.classList.toggle('open', isOpen);
    overlayEl.setAttribute('aria-hidden', String(!isOpen));

    if (!isOpen) {
      if (spinnerEl) spinnerEl.hidden = true;
      setRingProgress(0);
      return;
    }

    updateOverlayBottomOffset();
    overlayEl.classList.add(`hf-state-${nextPhase}`);

    const showSpin =
      nextPhase === 'transcribing' ||
      nextPhase === 'sending' ||
      nextPhase === 'thinking';
    if (spinnerEl) spinnerEl.hidden = !showSpin;

    if (nextPhase === 'paused') {
      setRingProgress(0);
      if (statusTextEl) statusTextEl.textContent = 'Paused';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Tap to speak';
    } else if (nextPhase === 'listening') {
      setRingProgress(1);
      if (statusTextEl) statusTextEl.textContent = 'Listening';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Speak or tap to send';
    } else if (nextPhase === 'countdown') {
      if (statusTextEl) {
        const sec = Math.max(1, Math.ceil(countdownTotalMs / 1000));
        statusTextEl.textContent = `Sending in ${sec}s`;
      }
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Tap to send now';
    } else if (nextPhase === 'transcribing') {
      setRingProgress(0);
      if (statusTextEl) statusTextEl.textContent = 'Transcribing…';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Tap to cancel';
    } else if (nextPhase === 'sending') {
      setRingProgress(0);
      if (statusTextEl) statusTextEl.textContent = 'Sending…';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : '';
    } else if (nextPhase === 'thinking') {
      setRingProgress(0);
      if (statusTextEl) statusTextEl.textContent = 'Thinking…';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Tap to stop';
    } else if (nextPhase === 'speaking') {
      setRingProgress(1);
      if (statusTextEl) statusTextEl.textContent = 'Speaking';
      if (statusSubEl) statusSubEl.textContent = customSub !== null ? customSub : 'Tap to interrupt';
    }
  }

  function clearAutoListenTimer() {
    if (autoListenTimer) {
      clearTimeout(autoListenTimer);
      autoListenTimer = null;
    }
  }

  function stopVadLoop() {
    if (hfRafId) {
      cancelAnimationFrame(hfRafId);
      hfRafId = null;
    }
  }

  function releaseCaptureResources(restoreSession = true) {
    stopVadLoop();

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

    if (hfSourceNode) {
      try { hfSourceNode.disconnect(); } catch (_) {}
      hfSourceNode = null;
    }
    hfAnalyser = null;
    hfTimeDomainBuf = null;

    if (hfAudioCtx) {
      const ctx = hfAudioCtx;
      hfAudioCtx = null;
      try {
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
          ctx.close().catch(() => {});
        }
      } catch (_) {}
    }

    if (hfStream) {
      const s = hfStream;
      hfStream = null;
      try {
        s.getTracks().forEach((t) => {
          try { t.onended = null; } catch (_) {}
          try { t.enabled = false; } catch (_) {}
          try { t.stop(); } catch (_) {}
        });
      } catch (_) {}
    }

    if (restoreSession && (!state.ttsPlayingMsgId || state.ttsPaused)) {
      setAudioSessionType(state.handsFree ? 'playback' : 'ambient');
    }
  }

  function cancelPendingStt() {
    if (sttAbortController) {
      try { sttAbortController.abort(); } catch (_) {}
      sttAbortController = null;
    }
  }

  function startVadLoop(token) {
    stopVadLoop();
    const tick = () => {
      if (token !== sessionToken || !state.handsFree || (phase !== 'listening' && phase !== 'countdown')) {
        stopVadLoop();
        return;
      }

      const now = performance.now();
      let rms = 0;
      if (hfAnalyser && hfTimeDomainBuf) {
        hfAnalyser.getFloatTimeDomainData(hfTimeDomainBuf);
        let sum = 0;
        for (let i = 0; i < hfTimeDomainBuf.length; i++) {
          const v = hfTimeDomainBuf[i];
          sum += v * v;
        }
        rms = Math.sqrt(sum / hfTimeDomainBuf.length);
      }

      const normLevel = Math.min(1, rms / 0.14);
      smoothedLevel = smoothedLevel * 0.72 + normLevel * 0.28;

      if (overlayEl) {
        overlayEl.style.setProperty('--hf-level', smoothedLevel.toFixed(3));
        overlayEl.classList.toggle('hf-voice-active', rms >= VAD_SPEECH_RMS);
      }

      if (phase === 'listening') {
        if (rms >= VAD_SPEECH_RMS) {
          if (!speechStartAt) speechStartAt = now;
          if (!hasSpoken && (now - speechStartAt) >= VAD_SPEECH_HOLD_MS) {
            hasSpoken = true;
          }
          silenceStartAt = 0;
        } else if (hasSpoken && rms < VAD_SILENCE_RMS) {
          if (!silenceStartAt) silenceStartAt = now;
          if ((now - silenceStartAt) >= VAD_SILENCE_DELAY_MS) {
            countdownTotalMs = clampHandsFreePauseSec(state.handsFreePauseSec) * 1000;
            countdownStartAt = now;
            setPhase('countdown');
          }
        } else if (!hasSpoken) {
          speechStartAt = 0;
        }
      } else if (phase === 'countdown') {
        if (rms >= VAD_SPEECH_RMS) {
          speechStartAt = now;
          silenceStartAt = 0;
          setPhase('listening');
        } else {
          const elapsed = now - countdownStartAt;
          const remaining = Math.max(0, countdownTotalMs - elapsed);
          const frac = countdownTotalMs > 0 ? (remaining / countdownTotalMs) : 0;
          setRingProgress(frac);
          if (statusTextEl) {
            const sec = Math.max(1, Math.ceil(remaining / 1000));
            statusTextEl.textContent = `Sending in ${sec}s`;
          }
          if (remaining <= 0) {
            stopVadLoop();
            finishListeningAndSend();
            return;
          }
        }
      }

      hfRafId = requestAnimationFrame(tick);
    };

    hfRafId = requestAnimationFrame(tick);
  }

  async function startListening() {
    if (!state.handsFree) return;
    if (state.micState !== 'idle' || state.micStarting) return;

    clearAutoListenTimer();
    cancelPendingStt();
    releaseCaptureResources(false);

    if (APP.stt && typeof APP.stt.buildEndpoint === 'function') {
      const ep = APP.stt.buildEndpoint();
      if (ep && ep.error) {
        showToast(ep.error);
        setPhase('paused', 'Check STT settings');
        return;
      }
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      showToast('Microphone is unavailable in this browser');
      setPhase('paused', 'Microphone unavailable');
      return;
    }

    const myToken = ++sessionToken;

    if (APP.tts) {
      if (state.ttsPlayingMsgId) APP.tts.stop('hf_listen');
      if (typeof APP.tts.setHandsFreeBridge === 'function') {
        APP.tts.setHandsFreeBridge(false);
      }
    }

    setAudioSessionType('auto');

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
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch (err) {
      if (myToken !== sessionToken || !state.handsFree) return;
      const name = err && err.name ? err.name : '';
      showToast(name === 'NotAllowedError' || name === 'PermissionDeniedError'
        ? 'Microphone access is blocked'
        : 'Failed to access microphone');
      setPhase('paused', 'Tap to retry mic');
      return;
    }

    if (myToken !== sessionToken || !state.handsFree || document.visibilityState === 'hidden') {
      try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
      if (state.handsFree) setPhase('paused');
      return;
    }

    const mimeType = (APP.stt && typeof APP.stt.pickMimeType === 'function') ? APP.stt.pickMimeType() : '';
    let recorder = null;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (_2) {
        try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
        showToast('Failed to initialize recording');
        setPhase('paused');
        return;
      }
    }

    hfStream = stream;
    hfRecorder = recorder;
    hfChunks = [];
    hfMimeType = recorder.mimeType || mimeType || 'audio/mp4';
    hfRecStartedAt = Date.now();
    hasSpoken = false;
    speechStartAt = 0;
    silenceStartAt = 0;
    smoothedLevel = 0;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) hfChunks.push(e.data);
    };

    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (myToken === sessionToken && (phase === 'listening' || phase === 'countdown')) {
          pause({ silent: true });
        }
      };
    });

    // Attach AnalyserNode for VAD
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      try {
        hfAudioCtx = new AC();
        hfSourceNode = hfAudioCtx.createMediaStreamSource(stream);
        hfAnalyser = hfAudioCtx.createAnalyser();
        hfAnalyser.fftSize = 1024;
        hfAnalyser.smoothingTimeConstant = 0.25;
        hfTimeDomainBuf = new Float32Array(hfAnalyser.fftSize);
        hfSourceNode.connect(hfAnalyser);
      } catch (_) {
        hfAnalyser = null;
      }
    }

    try {
      recorder.start(250);
    } catch (_) {
      releaseCaptureResources(true);
      setPhase('paused');
      return;
    }

    setPhase('listening');
    startVadLoop(myToken);
  }

  async function finishListeningAndSend() {
    if (!state.handsFree || (phase !== 'listening' && phase !== 'countdown')) return;

    const myToken = ++sessionToken;
    stopVadLoop();
    const recorder = hfRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (hfRecStartedAt || Date.now())) / 1000));

    setPhase('transcribing');

    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        let done = false;
        let tId = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (tId) clearTimeout(tId);
          resolve();
        };
        recorder.onstop = finish;
        recorder.onerror = finish;
        try { recorder.stop(); } catch (_) { finish(); }
        tId = setTimeout(finish, 1200);
      });
    }

    const mimeType = hfMimeType || (hfChunks[0] && hfChunks[0].type) || 'audio/mp4';
    const blob = new Blob(hfChunks, { type: mimeType });
    hfChunks = [];

    releaseCaptureResources(true);

    if (myToken !== sessionToken || !state.handsFree) return;

    if (APP.tts && typeof APP.tts.setHandsFreeBridge === 'function') {
      APP.tts.setHandsFreeBridge(true);
    }

    if (!blob || blob.size < 256) {
      if (state.handsFree) startListening();
      return;
    }

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    sttAbortController = ctrl;

    try {
      const res = await APP.stt.transcribeBlob(blob, {
        mimeType,
        elapsedSec,
        signal: ctrl ? ctrl.signal : undefined
      });
      if (sttAbortController === ctrl) sttAbortController = null;
      if (myToken !== sessionToken || !state.handsFree || !res || res.canceled) return;

      const transcript = String(res.transcript || '').trim();
      if (!transcript) {
        startListening();
        return;
      }

      setPhase('sending');
      if (APP.stt && typeof APP.stt.appendTranscript === 'function') {
        APP.stt.appendTranscript(transcript);
      } else if (chatInput) {
        chatInput.value = transcript;
      }
      if (APP.ui) {
        APP.ui.updateComposerLayout();
        APP.ui.syncSendButton();
      }
      if (APP.chat && typeof APP.chat.sendOrStop === 'function') {
        await APP.chat.sendOrStop();
      }
    } catch (err) {
      if (sttAbortController === ctrl) sttAbortController = null;
      if (myToken !== sessionToken || !state.handsFree) return;
      showToast(err && err.message ? err.message : 'Transcription error');
      setPhase('paused', 'Tap to retry');
    }
  }

  function pause(opts = null) {
    if (!state.handsFree) return;
    sessionToken += 1;
    clearAutoListenTimer();
    cancelPendingStt();
    releaseCaptureResources(true);
    if (state.generatingMsgId && APP.chat) {
      APP.chat.abort(false, true);
    }
    if (state.ttsPlayingMsgId && APP.tts) {
      APP.tts.stop('hf_pause');
    }
    if (APP.tts && typeof APP.tts.setHandsFreeBridge === 'function') {
      APP.tts.setHandsFreeBridge(true);
    }
    setPhase('paused');
    if (!(opts && opts.silent)) {
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
    }
  }

  function enable() {
    if (state.handsFree) return;
    if (state.micState !== 'idle' || state.micStarting) {
      showToast('Finish active recording first');
      return;
    }

    if (APP.ui) {
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
    }
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    state.handsFree = true;
    syncDockButtons();
    updateOverlayBottomOffset();

    if (state.generatingMsgId) {
      setPhase('thinking');
    } else if (state.ttsPlayingMsgId && !state.ttsPaused) {
      setPhase('speaking');
    } else {
      startListening();
    }
  }

  function disable() {
    if (!state.handsFree) return;
    sessionToken += 1;
    clearAutoListenTimer();
    cancelPendingStt();
    releaseCaptureResources(false);

    state.handsFree = false;
    setPhase('off');
    syncDockButtons();

    if (APP.tts && typeof APP.tts.setHandsFreeBridge === 'function') {
      APP.tts.setHandsFreeBridge(false);
    }
  }

  function toggle() {
    if (state.handsFree) disable();
    else enable();
  }

  function triggerPrimaryAction() {
    if (!state.handsFree) return;
    const now = Date.now();
    if (now - lastActionAt < 280) return;
    lastActionAt = now;

    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    if (phase === 'paused') {
      startListening();
    } else if (phase === 'listening' || phase === 'countdown') {
      if (hasSpoken || (Date.now() - hfRecStartedAt) > 900) {
        finishListeningAndSend();
      } else {
        pause();
      }
    } else if (phase === 'transcribing') {
      pause();
    } else if (phase === 'thinking' || phase === 'sending') {
      if (APP.chat) APP.chat.abort(false, true);
      startListening();
    } else if (phase === 'speaking') {
      if (APP.tts) APP.tts.stop('hf_interrupt');
      startListening();
    }
  }

  function handleMediaAction(action) {
    if (!state.handsFree) return false;
    const binding = normalizeHandsFreeButton(state.handsFreeButton);
    if (binding === 'off' || binding.startsWith('key:')) return false;

    const matched =
      (binding === 'single_tap' && (action === 'play' || action === 'pause' || action === 'stop')) ||
      (binding === 'double_tap' && action === 'nexttrack') ||
      (binding === 'triple_tap' && action === 'previoustrack');

    if (!matched) return false;
    triggerPrimaryAction();
    return true;
  }

  function onExternalAudioPause() {
    if (!state.handsFree) return false;
    const binding = normalizeHandsFreeButton(state.handsFreeButton);
    if (binding !== 'single_tap') return false;
    if (phase === 'speaking') {
      triggerPrimaryAction();
      return true;
    }
    return false;
  }

  function onVisibilityHidden() {
    if (!state.handsFree) return;
    // Keep TTS speaking alive in background, but safely release hardware mic if listening
    if (phase === 'listening' || phase === 'countdown') {
      sessionToken += 1;
      clearAutoListenTimer();
      releaseCaptureResources(false);
      setPhase('paused', 'Tap to resume');
    }
  }

  /* =========================================================================
     BUS & DOM EVENT BINDINGS
     ========================================================================= */
  bus.on('ai:start', () => {
    if (!state.handsFree) return;
    clearAutoListenTimer();
    setPhase('thinking');
  });

  bus.on('ai:aborted', () => {
    if (!state.handsFree) return;
    if (phase === 'thinking' || phase === 'sending') {
      setPhase('paused');
    }
  });

  bus.on('ai:error', () => {
    if (!state.handsFree) return;
    if (phase === 'thinking' || phase === 'sending') {
      setPhase('paused', 'Tap to retry');
    }
  });

  bus.on('ai:done', (info) => {
    if (!state.handsFree) return;
    if (info && info.emptyText) {
      clearAutoListenTimer();
      autoListenTimer = setTimeout(() => {
        autoListenTimer = null;
        if (state.handsFree && !state.ttsPlayingMsgId && !state.generatingMsgId) {
          startListening();
        }
      }, 300);
    }
  });

  bus.on('tts:started', () => {
    if (!state.handsFree) return;
    clearAutoListenTimer();
    setPhase('speaking');
  });

  bus.on('tts:ended', () => {
    if (!state.handsFree) return;
    if (APP.tts && typeof APP.tts.hasStaged === 'function' && APP.tts.hasStaged()) return;
    clearAutoListenTimer();
    autoListenTimer = setTimeout(() => {
      autoListenTimer = null;
      if (state.handsFree && !state.ttsPlayingMsgId && !state.generatingMsgId && document.visibilityState !== 'hidden') {
        startListening();
      } else if (state.handsFree && document.visibilityState === 'hidden') {
        setPhase('paused', 'Tap to speak');
      }
    }, 280);
  });

  bus.on('tts:error', () => {
    if (!state.handsFree) return;
    setPhase('paused', 'TTS error — tap to speak');
  });

  if (handsFreeBtn) {
    handsFreeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });
  }

  if (ringBtn) {
    ringBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerPrimaryAction();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (!state.handsFree) return;
    const binding = normalizeHandsFreeButton(state.handsFreeButton);
    if (!binding.startsWith('key:')) return;
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    const wantKey = binding.slice(4);
    if (e.code === wantKey || e.key === wantKey) {
      e.preventDefault();
      triggerPrimaryAction();
    }
  });

  window.addEventListener('resize', updateOverlayBottomOffset);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateOverlayBottomOffset);
  }

  syncDockButtons();

  APP.handsFree = {
    enable,
    disable,
    toggle,
    pause,
    startListening,
    triggerAction: triggerPrimaryAction,
    handleMediaAction,
    onExternalAudioPause,
    onVisibilityHidden,
    syncButtons: syncDockButtons,
    getPhase: () => phase
  };
})(window.APP = window.APP || {});