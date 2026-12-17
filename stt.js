(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, scrollBottomBtn, chatInput, sendBtn, micBtn, micIconSvg,
    micStatusBar, recDot, micStatusTimer, micStatusHint
  } = dom;
  const { OPENROUTER_API_BASE, STT_MODELS, ICONS } = cfg;
  const {
    recordUsageEntry, captureRateLimitHeaders,
    showToast, formatMMSS,
    setAudioSessionType, closeDecodeAudioContext,
    sanitizeTextForLlmHistory, parseResponseErrorText
  } = core;

  const micCancelPill = document.getElementById('micCancelPill');
  const recDeck = document.getElementById('recDeck');
  const recStopBtn = document.getElementById('recStopBtn');
  const recSendBtn = document.getElementById('recSendBtn');
  const recDeckDot = document.getElementById('recDeckDot');
  const recDeckSpinner = document.getElementById('recDeckSpinner');
  const recDeckText = document.getElementById('recDeckText');
  const recDeckTimer = document.getElementById('recDeckTimer');

  let sttSessionToken = 0;
  let sttAbortController = null;
  let sttRetryTimer = null;
  let captureHandsFree = false;

  function setRecTimersText(text) {
    if (micStatusTimer) micStatusTimer.textContent = text;
    if (recDeckTimer) recDeckTimer.textContent = text;
  }

  function setRecStatusText(text) {
    if (micStatusHint) micStatusHint.textContent = text;
    if (recDeckText) recDeckText.textContent = text;
  }

  function appendTranscriptToInput(transcript) {
    const clean = String(transcript || '').trim();
    if (!clean) return false;
    const raw = String(chatInput.value || '');
    if (!raw.trim()) {
      chatInput.value = clean;
    } else if (/\n[ \t]*$/.test(raw)) {
      chatInput.value = `${raw.replace(/[ \t]+$/, '')}${clean}`;
    } else {
      chatInput.value = `${raw.replace(/[ \t]+$/, '')} ${clean}`;
    }
    chatInput.dataset.jumpCaretEnd = '1';
    return true;
  }

  function scrollComposerToEnd() {
    if (!chatInput) return;
    chatInput.scrollTop = chatInput.scrollHeight;
    requestAnimationFrame(() => {
      chatInput.scrollTop = chatInput.scrollHeight;
    });
  }

  /* =========================================================================
     FULL-APP UI LOCK DURING MIC RECORDING & TRANSCRIPTION
     ========================================================================= */
  function applyAppMicLock(mode) {
    state.micState = mode;
    const isRecording = mode === 'recording';
    const isTranscribing = mode === 'transcribing';
    const isLocked = isRecording || isTranscribing;
    const isHfMode = Boolean(captureHandsFree && isLocked);
    const manualLocked = isLocked && !isHfMode;

    document.body.classList.toggle('mic-recording', isRecording && !isHfMode);
    document.body.classList.toggle('mic-transcribing', isTranscribing && !isHfMode);

    const hfBtnEl = dom.handsFreeBtn || document.getElementById('handsFreeBtn');
    const hfRingEl = document.getElementById('handsFreeRingBtn');

    if (isHfMode) {
      if (micBtn) {
        micBtn.disabled = true;
        micBtn.setAttribute('aria-disabled', 'true');
      }
      if (hfBtnEl) {
        hfBtnEl.disabled = false;
        hfBtnEl.removeAttribute('aria-disabled');
      }
      if (hfRingEl) {
        hfRingEl.disabled = false;
        hfRingEl.removeAttribute('aria-disabled');
      }
      if (recDeck) recDeck.setAttribute('aria-hidden', 'true');
      if (micCancelPill) {
        micCancelPill.disabled = true;
        micCancelPill.setAttribute('aria-hidden', 'true');
        micCancelPill.tabIndex = -1;
        micCancelPill.setAttribute('aria-disabled', 'true');
      }
      micBtn.classList.remove('recording', 'transcribing');
      if (APP.ui) {
        if (typeof APP.ui.syncHandsFreeButtons === 'function') APP.ui.syncHandsFreeButtons();
        APP.ui.updateScrollBottomBtn();
      }
      return;
    }

    appShell.querySelectorAll('button, input, textarea').forEach((el) => {
      if (el === scrollBottomBtn) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      if (el === hfRingEl) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      if (el === micCancelPill) {
        el.disabled = !manualLocked;
        el.setAttribute('aria-hidden', String(!manualLocked));
        el.tabIndex = manualLocked ? 0 : -1;
        if (!manualLocked) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === recStopBtn || el === recSendBtn) {
        el.disabled = !(isRecording && !isHfMode);
        el.tabIndex = (isRecording && !isHfMode) ? 0 : -1;
        if (!(isRecording && !isHfMode)) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === micBtn) {
        el.disabled = manualLocked;
        if (manualLocked) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === sendBtn && isRecording && !isHfMode) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      el.disabled = manualLocked;
      if (manualLocked) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    if (recDeck) {
      recDeck.setAttribute('aria-hidden', String(!manualLocked));
    }

    micBtn.classList.toggle('recording', isRecording && !isHfMode);
    micBtn.classList.toggle('transcribing', isTranscribing && !isHfMode);

    if (isRecording) {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micStop;
      micBtn.setAttribute('aria-label', 'Stop recording');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.remove('hidden');
      micStatusTimer.style.display = 'inline';
      micStatusHint.textContent = 'Recording…';

      if (recDeckDot) recDeckDot.hidden = false;
      if (recDeckSpinner) recDeckSpinner.hidden = true;
      if (recDeckText) recDeckText.textContent = 'Recording';
      if (recDeckTimer) recDeckTimer.hidden = false;
    } else if (isTranscribing) {
      micIconSvg.classList.add('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micSpinner;
      micBtn.setAttribute('aria-label', 'Transcribing…');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.add('hidden');
      micStatusTimer.style.display = 'none';
      const label = state.autoSendAfterTranscribe ? 'Transcribing & sending…' : 'Transcribing…';
      micStatusHint.textContent = label;

      if (recDeckDot) recDeckDot.hidden = true;
      if (recDeckSpinner) recDeckSpinner.hidden = false;
      if (recDeckText) recDeckText.textContent = label;
      if (recDeckTimer) recDeckTimer.hidden = true;
    } else {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micIdle;
      micBtn.setAttribute('aria-label', 'Microphone');
      micStatusBar.classList.remove('active');
      chatInput.style.display = 'block';

      if (recDeckDot) recDeckDot.hidden = false;
      if (recDeckSpinner) recDeckSpinner.hidden = true;
      if (recDeckText) recDeckText.textContent = 'Recording';
      if (recDeckTimer) recDeckTimer.hidden = false;
    }

    if (APP.ui) {
      APP.ui.syncTtsSamplingDisabled();
      APP.ui.updateComposerLayout();
      APP.ui.syncSendButton();
      APP.ui.updateScrollBottomBtn();
    }
  }

  /* =========================================================================
     REAL STT ENGINE: MediaRecorder -> /api/v1/audio/transcriptions
     + LEAK-PROOF STREAM REGISTRY, RE-ENTRANCY LOCK & iOS AUDIO SESSION RESET
     ========================================================================= */
  const activeMicStreams = new Set();

  function hardStopSingleStream(stream) {
    if (!stream) return;
    try {
      const tracks = typeof stream.getTracks === 'function' ? stream.getTracks().slice() : [];
      tracks.forEach((track) => {
        try { track.onended = null; } catch (_) {}
        try { track.enabled = false; } catch (_) {}
        try { track.stop(); } catch (_) {}
        try {
          if (typeof stream.removeTrack === 'function') {
            stream.removeTrack(track);
          }
        } catch (_) {}
      });
    } catch (_) {}
  }

  function hasDirtyMicResources() {
    return Boolean(
      state.mediaRecorder ||
      state.mediaStream ||
      activeMicStreams.size > 0 ||
      state.micSessionDirty
    );
  }

  function releaseMicStreamAndRestoreAudio(restorePlaybackSession = true) {
    const hadRecorder = Boolean(state.mediaRecorder);
    const hadStreams = Boolean(state.mediaStream || activeMicStreams.size > 0);
    const hadDirtySession = Boolean(state.micSessionDirty);
    const hadAny = hadRecorder || hadStreams || hadDirtySession;

    // Never cancel a pending restore timer or touch AVAudioSession when mic is already clean
    if (!hadAny && restorePlaybackSession) {
      return;
    }

    clearTimeout(state.audioSessionRestoreTimer);
    state.audioSessionRestoreTimer = null;

    if (state.mediaRecorder) {
      const rec = state.mediaRecorder;
      state.mediaRecorder = null;
      try { rec.ondataavailable = null; } catch (_) {}
      try { rec.onstop = null; } catch (_) {}
      try { rec.onerror = null; } catch (_) {}
      try {
        if (rec.state && rec.state !== 'inactive') {
          rec.stop();
        }
      } catch (_) {}
    }

    if (state.mediaStream) {
      activeMicStreams.add(state.mediaStream);
      state.mediaStream = null;
    }

    activeMicStreams.forEach((s) => hardStopSingleStream(s));
    activeMicStreams.clear();
    state.micSessionDirty = false;

    // Close WebAudio decode context so CoreAudio never keeps PlayAndRecord alive
    if (hadAny) {
      closeDecodeAudioContext();
    }

    if (restorePlaybackSession) {
      const isTtsActivelyPlaying = Boolean(state.ttsPlayingMsgId && !state.ttsPaused);
      const keepWarmForAutoTts = Boolean(state.micState === 'transcribing' && state.autoSendAfterTranscribe && (state.autoTts || state.handsFree));
      // If hardware mic never actually opened (e.g. permission denied) or app is hidden, settle session directly
      if ((!hadStreams && !hadRecorder) || document.visibilityState === 'hidden') {
        if (!isTtsActivelyPlaying) {
          setAudioSessionType(keepWarmForAutoTts ? 'playback' : 'ambient');
        }
        return;
      }

      // Two-step iOS WebKit audioSession reset after stopping real mic tracks:
      // 1) stay in 'auto' briefly while CoreAudio tears down the hardware input node (drops orange mic dot)
      // 2) transition to 'playback' if record-to-send Auto-TTS is waiting, otherwise return to 'ambient'
      setAudioSessionType('auto');
      state.audioSessionRestoreTimer = setTimeout(() => {
        state.audioSessionRestoreTimer = null;
        if (
          state.micState !== 'recording' &&
          !state.micStarting &&
          activeMicStreams.size === 0 &&
          !state.mediaStream &&
          (!state.ttsPlayingMsgId || state.ttsPaused)
        ) {
          const stillWarmForAutoTts = Boolean(state.micState === 'transcribing' && state.autoSendAfterTranscribe && (state.autoTts || state.handsFree));
          setAudioSessionType(stillWarmForAutoTts ? 'playback' : 'ambient');
        }
      }, 200);
    }
  }

  function cancelMicRecording(opts = {}) {
    const silent = Boolean(opts && opts.silent);

    if (state.micStarting) {
      state.micCancelPending = true;
      return;
    }

    if (state.micState !== 'recording' && state.micState !== 'transcribing') {
      return;
    }

    sttSessionToken += 1;
    clearInterval(state.recInterval);
    state.recInterval = null;
    clearTimeout(sttRetryTimer);
    sttRetryTimer = null;

    if (sttAbortController) {
      try { sttAbortController.abort(); } catch (_) {}
      sttAbortController = null;
    }

    const wasHf = captureHandsFree;
    captureHandsFree = false;
    state.autoSendAfterTranscribe = false;
    state.recordedChunks = [];
    releaseMicStreamAndRestoreAudio(true);
    applyAppMicLock('idle');
    if (APP.tts && typeof APP.tts.releaseIdleAudio === 'function') {
      APP.tts.releaseIdleAudio();
    }

    if (APP.ui) {
      APP.ui.updateComposerLayout();
      APP.ui.syncSendButton();
      APP.ui.updateScrollBottomBtn();
    }

    bus.emit('stt:idle', { handsFree: wasHf, outcome: 'canceled' });

    if (!silent) {
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      showToast('Recording canceled');
    }
  }

  function abortMicOnBackground() {
    if (APP.handsFree && typeof APP.handsFree.onVisibilityHidden === 'function') {
      APP.handsFree.onVisibilityHidden();
    }
    if (state.micStarting) {
      state.micCancelPending = true;
    }
    if (state.micState === 'recording') {
      const wasHf = captureHandsFree;
      captureHandsFree = false;
      sttSessionToken += 1;
      clearInterval(state.recInterval);
      state.recInterval = null;
      state.autoSendAfterTranscribe = false;
      state.recordedChunks = [];
      releaseMicStreamAndRestoreAudio(false);
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType('ambient');
      }
      applyAppMicLock('idle');
      bus.emit('stt:idle', { handsFree: wasHf, outcome: 'canceled' });
      if (APP.ui) {
        APP.ui.updateComposerLayout();
        APP.ui.syncSendButton();
        APP.ui.updateScrollBottomBtn();
      }
    } else if (hasDirtyMicResources()) {
      releaseMicStreamAndRestoreAudio(false);
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        const keepWarm = Boolean(state.micState === 'transcribing' && state.autoSendAfterTranscribe && (state.autoTts || state.handsFree));
        setAudioSessionType(keepWarm ? 'playback' : 'ambient');
      }
    } else if (state.audioSessionRestoreTimer) {
      clearTimeout(state.audioSessionRestoreTimer);
      state.audioSessionRestoreTimer = null;
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        const keepWarm = Boolean(state.micState === 'transcribing' && state.autoSendAfterTranscribe && (state.autoTts || state.handsFree));
        setAudioSessionType(keepWarm ? 'playback' : 'ambient');
      }
    }
  }

  function pickSupportedRecorderMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/mp4',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/aac'
    ];
    for (let i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (_) {}
    }
    return '';
  }

  function getFileExtForAudioMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return '.m4a';
    if (m.includes('webm')) return '.webm';
    if (m.includes('ogg')) return '.ogg';
    if (m.includes('wav')) return '.wav';
    return '.m4a';
  }

  function buildSttEndpoint() {
    if (state.provider === 'direct') {
      const base = (state.apiKeys.customUrl || '').trim().replace(/\/+$/, '');
      if (!base) {
        return { error: 'Custom Endpoint URL is not set. Open Settings → AI Providers / API Keys.' };
      }
      const url = /\/audio\/transcriptions$/i.test(base) ? base : `${base}/audio/transcriptions`;
      return { url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };
    }

    const key = (state.apiKeys.openrouter || '').trim();
    if (!key) {
      return { error: 'OpenRouter Key is not set. Open Settings → AI Providers / API Keys.' };
    }
    return {
      url: `${OPENROUTER_API_BASE}/audio/transcriptions`,
      apiKey: key,
      isOpenRouter: true
    };
  }

  function isRetryableSttStatus(status) {
    return status === 408 || status === 429 || status >= 500;
  }

  function waitCancellable(ms, token) {
    return new Promise((resolve) => {
      clearTimeout(sttRetryTimer);
      sttRetryTimer = setTimeout(() => {
        sttRetryTimer = null;
        resolve(token === sttSessionToken);
      }, ms);
    });
  }

  async function fetchSttWithRetry(endpoint, audioBlob, ext, sttId, token) {
    const maxAttempts = 2;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (token !== sttSessionToken) {
        return { canceled: true };
      }

      if (attempt > 1) {
        setRecStatusText('Retrying…');
        const stillValid = await waitCancellable(850, token);
        if (!stillValid) return { canceled: true };
        setRecStatusText(state.autoSendAfterTranscribe ? 'Transcribing & sending…' : 'Transcribing…');
      }

      const fd = new FormData();
      fd.append('file', audioBlob, `voice${ext}`);
      fd.append('model', sttId);

      const headers = {};
      if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
      if (endpoint.isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'OpenRouter PWA';
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      sttAbortController = controller;
      let timedOut = false;
      const timeoutId = controller ? setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) {}
      }, 45000) : null;

      try {
        const resp = await fetch(endpoint.url, {
          method: 'POST',
          headers,
          body: fd,
          signal: controller ? controller.signal : undefined
        });
        if (timeoutId) clearTimeout(timeoutId);
        if (sttAbortController === controller) sttAbortController = null;

        if (token !== sttSessionToken) {
          return { canceled: true };
        }

        captureRateLimitHeaders(resp.headers, sttId);

        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          const err = new Error(`STT error (${resp.status}): ${detail || 'transcription failed'}`);
          if (attempt < maxAttempts && isRetryableSttStatus(resp.status)) {
            lastError = err;
            continue;
          }
          throw err;
        }

        return { canceled: false, resp };
      } catch (err) {
        if (timeoutId) clearTimeout(timeoutId);
        if (sttAbortController === controller) sttAbortController = null;

        if (token !== sttSessionToken) {
          return { canceled: true };
        }

        const isAbort = err && err.name === 'AbortError';
        if (isAbort && !timedOut) {
          return { canceled: true };
        }

        const isNetworkOrTimeout = timedOut || !err || err.name === 'TypeError';
        lastError = timedOut ? new Error('STT timed out — check connection') : err;
        if (attempt < maxAttempts && isNetworkOrTimeout) {
          continue;
        }
        throw lastError;
      }
    }

    throw lastError || new Error('Transcription error');
  }

  async function startMicRecording(opts = null) {
    // Re-entrancy guard: prevents double-tap from opening a second leaked getUserMedia stream
    if (state.micStarting || state.micState !== 'idle') return false;
    const handsFree = Boolean(opts && opts.handsFree);
    if (!handsFree && state.handsFree && APP.handsFree && typeof APP.handsFree.pause === 'function') {
      APP.handsFree.pause({ silent: true });
    }

    if (APP.ui) {
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
    }
    if (APP.drawer && typeof APP.drawer.close === 'function') {
      APP.drawer.close();
    }
    if (APP.history && typeof APP.history.close === 'function') {
      APP.history.close();
    }
    bus.emit('mic:starting');
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    const endpoint = buildSttEndpoint();
    if (endpoint.error) {
      showToast(endpoint.error);
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'failed', reason: 'endpoint' });
      return false;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Microphone is unavailable in this browser');
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'unsupported', reason: 'no_mic' });
      return false;
    }
    if (typeof MediaRecorder === 'undefined') {
      showToast('MediaRecorder is not supported');
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'unsupported', reason: 'no_recorder' });
      return false;
    }

    captureHandsFree = handsFree;
    state.micStarting = true;
    state.micCancelPending = false;
    micBtn.disabled = true;

    // Clean any leftover stream & close WebAudio context before requesting hardware mic
    releaseMicStreamAndRestoreAudio(false);
    state.micSessionDirty = true;
    // Keep audioSession in 'auto' so iOS ties mic hardware lifetime strictly to MediaStreamTrack
    setAudioSessionType('auto');

    let stream = null;
    try {
      try {
        // Disable AEC/NS/AGC so iOS WebKit does not engage VoiceProcessingIO (which cuts speaker volume & switches BT to HFP)
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
      } catch (_) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false }
          });
        } catch (_2) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      }
    } catch (err) {
      captureHandsFree = false;
      state.micStarting = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showToast('Microphone access is blocked in Safari settings');
      } else {
        showToast('Failed to access microphone');
      }
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'failed', reason: name || 'mic_error' });
      return false;
    }

    // Immediately register every acquired MediaStream so it can never be orphaned
    activeMicStreams.add(stream);

    if (state.micCancelPending || document.visibilityState === 'hidden' || (handsFree && !state.handsFree)) {
      captureHandsFree = false;
      state.micStarting = false;
      state.micCancelPending = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'canceled' });
      return false;
    }

    const mimeType = pickSupportedRecorderMimeType();
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err2) {
        captureHandsFree = false;
        state.micStarting = false;
        micBtn.disabled = false;
        releaseMicStreamAndRestoreAudio(true);
        showToast('Failed to initialize recording');
        if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'failed', reason: 'recorder_init' });
        return false;
      }
    }

    state.mediaStream = stream;
    state.mediaRecorder = recorder;
    state.recordedChunks = [];
    state.recordedMimeType = recorder.mimeType || mimeType || 'audio/mp4';

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        state.recordedChunks.push(e.data);
      }
    };

    // If iOS forcibly interrupts the mic (incoming call / Siri), clean up immediately
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (state.micState === 'recording' && state.mediaStream === stream) {
          if (captureHandsFree) {
            cancelMicRecording({ silent: true });
          } else {
            stopMicAndTranscribe(false);
          }
        }
      };
    });

    state.micStarting = false;
    state.recSeconds = 0;
    state.recStartedAt = Date.now();
    if (!handsFree) {
      setRecTimersText('0:00');
    }
    applyAppMicLock('recording');

    clearInterval(state.recInterval);
    if (!handsFree) {
      state.recInterval = setInterval(() => {
        state.recSeconds += 1;
        setRecTimersText(formatMMSS(state.recSeconds));
      }, 1000);
    }

    try {
      recorder.start(250);
    } catch (_) {
      captureHandsFree = false;
      clearInterval(state.recInterval);
      state.recInterval = null;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      showToast('Failed to start recording');
      if (handsFree) bus.emit('stt:idle', { handsFree: true, outcome: 'failed', reason: 'recorder_start' });
      return false;
    }

    bus.emit('stt:recording', { handsFree, stream });
    return true;
  }

  async function stopMicAndTranscribe(autoSend = false) {
    if (state.micState !== 'recording') return;

    const myToken = ++sttSessionToken;
    const wasHandsFree = captureHandsFree;
    clearInterval(state.recInterval);
    state.recInterval = null;

    const shouldAutoSend = Boolean(autoSend);
    state.autoSendAfterTranscribe = shouldAutoSend;

    const recorder = state.mediaRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));

    applyAppMicLock('transcribing');
    bus.emit('stt:transcribing', { handsFree: wasHandsFree, autoSend: shouldAutoSend });

    // Synchronously unlock iOS <audio> inside the Send tap before the first await so Auto-TTS works after STT finishes
    const shouldPrimeAutoTts = Boolean(
      shouldAutoSend &&
      (state.autoTts || state.handsFree) &&
      APP.tts &&
      typeof APP.tts.unlockSync === 'function'
    );
    if (shouldPrimeAutoTts) {
      APP.tts.unlockSync(true);
    }

    let readyForAutoSend = false;
    let appendedToInput = false;
    let snapshotBeforeSend = '';
    let outcome = 'done';

    try {
      if (recorder && recorder.state !== 'inactive') {
        await new Promise((resolve) => {
          let done = false;
          let timerId = null;
          const finish = () => {
            if (done) return;
            done = true;
            if (timerId) clearTimeout(timerId);
            resolve();
          };
          recorder.onstop = finish;
          recorder.onerror = finish;
          try {
            recorder.stop();
          } catch (_) {
            finish();
          }
          timerId = setTimeout(finish, 1200);
        });
      }

      // Immediately release all hardware mic tracks, clear registry & reset iOS audioSession
      releaseMicStreamAndRestoreAudio(true);

      if (myToken !== sttSessionToken) {
        state.recordedChunks = [];
        return;
      }

      const mimeType = state.recordedMimeType || (state.recordedChunks[0] && state.recordedChunks[0].type) || 'audio/mp4';
      const audioBlob = new Blob(state.recordedChunks, { type: mimeType });
      state.recordedChunks = [];

      if (!audioBlob || audioBlob.size < 256) {
        outcome = 'too_short';
        showToast('Recording is too short');
        return;
      }

      const endpoint = buildSttEndpoint();
      if (endpoint.error) {
        outcome = 'error';
        showToast(endpoint.error);
        return;
      }

      const sttId = state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || STT_MODELS[0];
      const ext = getFileExtForAudioMime(mimeType);

      const fetchResult = await fetchSttWithRetry(endpoint, audioBlob, ext, sttId, myToken);
      if (!fetchResult || fetchResult.canceled || myToken !== sttSessionToken) {
        outcome = 'canceled';
        return;
      }

      const resp = fetchResult.resp;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      let transcript = '';
      if (ct.includes('application/json')) {
        const json = await resp.json();
        transcript = String((json && (json.text || (json.data && json.data.text))) || '').trim();
      } else if (ct.startsWith('text/plain') || !ct) {
        const rawTxt = String(await resp.text()).trim();
        if (!/^<(?:!doctype|html|head|body)\b/i.test(rawTxt)) {
          transcript = rawTxt;
        }
      } else {
        throw new Error(`STT returned a non-text response (${ct.split(';')[0]})`);
      }

      if (myToken !== sttSessionToken) {
        return;
      }

      transcript = sanitizeTextForLlmHistory(transcript);

      const estCost = sttMeta && sttMeta.usdPerMin
        ? (elapsedSec / 60) * sttMeta.usdPerMin
        : 0;
      recordUsageEntry({
        type: 'stt',
        modelId: sttId,
        modelLabel: sttMeta ? sttMeta.name : sttId,
        seconds: elapsedSec,
        cost: estCost,
        isFree: false
      });
      bus.emit('usage:added');

      if (!transcript) {
        outcome = 'empty';
        showToast('No speech recognized');
        return;
      }

      // Strictly append transcript to the very end of the input field
      appendedToInput = appendTranscriptToInput(transcript);
      if (appendedToInput && shouldAutoSend) {
        snapshotBeforeSend = chatInput.value;
        readyForAutoSend = true;
        outcome = 'sent';
      }
    } catch (err) {
      outcome = 'error';
      if (hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
      if (myToken === sttSessionToken) {
        showToast(err && err.message ? err.message : 'Transcription error');
      }
    } finally {
      if (myToken === sttSessionToken) {
        captureHandsFree = false;
        state.autoSendAfterTranscribe = false;
        if (hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
        applyAppMicLock('idle');
        if (shouldPrimeAutoTts && !readyForAutoSend && APP.tts && typeof APP.tts.releaseIdleAudio === 'function') {
          APP.tts.releaseIdleAudio();
        }
        if (APP.ui) {
          APP.ui.updateComposerLayout();
          APP.ui.syncSendButton();
          APP.ui.updateScrollBottomBtn();
        }
        if (appendedToInput && !readyForAutoSend) {
          scrollComposerToEnd();
        }
        bus.emit('stt:idle', { handsFree: wasHandsFree, outcome });
      }
    }

    if (myToken === sttSessionToken && readyForAutoSend && state.micState === 'idle' && APP.chat) {
      try {
        await APP.chat.sendOrStop();
      } catch (_) {
        if (snapshotBeforeSend && !chatInput.value.trim()) {
          chatInput.value = snapshotBeforeSend;
          chatInput.dataset.jumpCaretEnd = '1';
          if (APP.ui) {
            APP.ui.updateComposerLayout();
            APP.ui.syncSendButton();
          }
          scrollComposerToEnd();
        }
        if (wasHandsFree) {
          bus.emit('stt:idle', { handsFree: true, outcome: 'error' });
        }
      }
    }
  }

  micBtn.addEventListener('click', () => {
    if (state.micStarting || state.micState === 'transcribing') return;
    if (state.micState === 'recording') {
      stopMicAndTranscribe(false);
    } else {
      startMicRecording();
    }
  });

  if (recStopBtn) {
    recStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'recording') return;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      stopMicAndTranscribe(false);
    });
  }

  if (recSendBtn) {
    recSendBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'recording') return;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      stopMicAndTranscribe(true);
    });
  }

  if (micCancelPill) {
    let cancelPtrId = null;
    let cancelStartX = 0;
    let cancelStartY = 0;
    let cancelLastY = 0;
    let cancelDragging = false;
    let cancelSuppressClickUntil = 0;

    micCancelPill.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'recording' && state.micState !== 'transcribing') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      cancelPtrId = e.pointerId;
      cancelStartX = e.clientX;
      cancelStartY = e.clientY;
      cancelLastY = e.clientY;
      cancelDragging = false;
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (cancelPtrId === null || e.pointerId !== cancelPtrId) return;
      const dx = e.clientX - cancelStartX;
      const dy = e.clientY - cancelStartY;
      if (!cancelDragging && Math.hypot(dx, dy) > 9) {
        cancelDragging = true;
        cancelSuppressClickUntil = Date.now() + 450;
      }
      if (cancelDragging && chatFeed) {
        const stepY = e.clientY - cancelLastY;
        if (stepY !== 0) {
          chatFeed.scrollTop -= stepY;
          cancelLastY = e.clientY;
        }
      }
    }, { passive: true });

    const endCancelPtr = (e) => {
      if (cancelPtrId === null || (e && e.pointerId !== cancelPtrId)) return;
      if (cancelDragging) {
        cancelSuppressClickUntil = Date.now() + 450;
      }
      cancelPtrId = null;
      cancelDragging = false;
    };

    window.addEventListener('pointerup', endCancelPtr, { passive: true });
    window.addEventListener('pointercancel', endCancelPtr, { passive: true });

    micCancelPill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (Date.now() < cancelSuppressClickUntil) {
        e.preventDefault();
        return;
      }
      cancelMicRecording();
    });
  }

  APP.stt = {
    start: startMicRecording,
    stop: stopMicAndTranscribe,
    cancel: cancelMicRecording,
    abortOnBackground: abortMicOnBackground,
    releaseStreams: releaseMicStreamAndRestoreAudio,
    hasActiveStreams: () => activeMicStreams.size > 0,
    isHandsFreeCapture: () => captureHandsFree,
    applyMicLock: applyAppMicLock
  };
})(window.APP = window.APP || {});
