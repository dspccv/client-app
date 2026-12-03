(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatInput, sendBtn, micBtn, micIconSvg,
    micStatusBar, recDot, micStatusTimer, micStatusHint
  } = dom;
  const { OPENROUTER_API_BASE, STT_MODELS, ICONS } = cfg;
  const {
    recordUsageEntry, captureRateLimitHeaders,
    showToast, formatMMSS,
    setAudioSessionType, closeDecodeAudioContext,
    sanitizeTextForLlmHistory, parseResponseErrorText
  } = core;

  /* =========================================================================
     FULL-APP UI LOCK DURING MIC RECORDING & TRANSCRIPTION
     ========================================================================= */
  function applyAppMicLock(mode) {
    state.micState = mode;
    const isRecording = mode === 'recording';
    const isTranscribing = mode === 'transcribing';
    const isLocked = isRecording || isTranscribing;

    document.body.classList.toggle('mic-recording', isRecording);
    document.body.classList.toggle('mic-transcribing', isTranscribing);

    appShell.querySelectorAll('button, input, textarea').forEach((el) => {
      if (el === micBtn) {
        el.disabled = isTranscribing;
        if (isTranscribing) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === sendBtn && isRecording) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      el.disabled = isLocked;
      if (isLocked) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    micBtn.classList.toggle('recording', isRecording);
    micBtn.classList.toggle('transcribing', isTranscribing);

    if (isRecording) {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micStop;
      micBtn.setAttribute('aria-label', 'Остановить запись');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.remove('hidden');
      micStatusTimer.style.display = 'inline';
      micStatusHint.textContent = 'Запись…';
    } else if (isTranscribing) {
      micIconSvg.classList.add('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micSpinner;
      micBtn.setAttribute('aria-label', 'Транскрибация…');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.add('hidden');
      micStatusTimer.style.display = 'none';
      micStatusHint.textContent = state.autoSendAfterTranscribe ? 'Транскрибация и отправка…' : 'Транскрибация…';
    } else {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micIdle;
      micBtn.setAttribute('aria-label', 'Микрофон');
      micStatusBar.classList.remove('active');
      chatInput.style.display = 'block';
    }

    if (APP.ui) {
      APP.ui.syncTtsSamplingDisabled();
      APP.ui.updateComposerLayout();
      APP.ui.syncSendButton();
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

  function releaseMicStreamAndRestoreAudio(restorePlaybackSession = true) {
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

    // Close WebAudio decode context so CoreAudio never keeps VoiceProcessingIO / PlayAndRecord alive
    closeDecodeAudioContext();

    if (restorePlaybackSession) {
      // Two-step iOS WebKit audioSession reset:
      // 1) 'auto' immediately releases the hardware mic indicator (orange pill/dot)
      // 2) 'ambient' drops out of PlayAndRecord/VoiceProcessing without ducking background audio (YouTube/music)
      setAudioSessionType('auto');
      const isTtsActivelyPlaying = Boolean(state.ttsPlayingMsgId && !state.ttsPaused);
      if (document.visibilityState === 'hidden') {
        if (!isTtsActivelyPlaying) {
          setAudioSessionType('ambient');
        }
        return;
      }
      state.audioSessionRestoreTimer = setTimeout(() => {
        state.audioSessionRestoreTimer = null;
        if (
          state.micState === 'idle' &&
          !state.micStarting &&
          activeMicStreams.size === 0 &&
          (!state.ttsPlayingMsgId || state.ttsPaused)
        ) {
          setAudioSessionType('ambient');
        }
      }, 220);
    }
  }

  function abortMicOnBackground() {
    if (state.micStarting) {
      state.micCancelPending = true;
    }
    if (state.micState === 'recording') {
      clearInterval(state.recInterval);
      state.recInterval = null;
      state.recordedChunks = [];
      releaseMicStreamAndRestoreAudio(false);
      setAudioSessionType('auto');
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType('ambient');
      }
      applyAppMicLock('idle');
      if (APP.ui) {
        APP.ui.updateComposerLayout();
        APP.ui.syncSendButton();
        APP.ui.updateScrollBottomBtn();
      }
    } else if (activeMicStreams.size > 0 || state.mediaStream) {
      releaseMicStreamAndRestoreAudio(false);
      setAudioSessionType('auto');
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType('ambient');
      }
    } else if (state.audioSessionRestoreTimer) {
      clearTimeout(state.audioSessionRestoreTimer);
      state.audioSessionRestoreTimer = null;
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType('ambient');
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
        return { error: 'Не указан Custom Endpoint URL в меню «API ключи».' };
      }
      const url = /\/audio\/transcriptions$/i.test(base) ? base : `${base}/audio/transcriptions`;
      return { url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };
    }

    const key = (state.apiKeys.openrouter || '').trim();
    if (!key) {
      return { error: 'Не задан OpenRouter Key. Откройте меню слева → «API ключи».' };
    }
    return {
      url: `${OPENROUTER_API_BASE}/audio/transcriptions`,
      apiKey: key,
      isOpenRouter: true
    };
  }

  async function startMicRecording() {
    // Re-entrancy guard: prevents double-tap from opening a second leaked getUserMedia stream
    if (state.micStarting || state.micState !== 'idle') return;

    if (APP.ui) {
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
    }
    if (APP.drawer) {
      APP.drawer.closeContextMenu();
      APP.drawer.close();
    }
    bus.emit('mic:starting');
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    const endpoint = buildSttEndpoint();
    if (endpoint.error) {
      showToast(endpoint.error);
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Микрофон недоступен в этом браузере');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      showToast('MediaRecorder не поддерживается');
      return;
    }

    state.micStarting = true;
    state.micCancelPending = false;
    micBtn.disabled = true;

    // Clean any leftover stream & close WebAudio context before requesting hardware mic
    releaseMicStreamAndRestoreAudio(false);
    // Keep audioSession in 'auto' so iOS ties mic hardware lifetime strictly to MediaStreamTrack
    setAudioSessionType('auto');

    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch (err) {
      state.micStarting = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showToast('Нет доступа к микрофону в настройках Safari');
      } else {
        showToast('Не удалось включить микрофон');
      }
      return;
    }

    // Immediately register every acquired MediaStream so it can never be orphaned
    activeMicStreams.add(stream);

    if (state.micCancelPending || document.visibilityState === 'hidden') {
      state.micStarting = false;
      state.micCancelPending = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      return;
    }

    const mimeType = pickSupportedRecorderMimeType();
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err2) {
        state.micStarting = false;
        micBtn.disabled = false;
        releaseMicStreamAndRestoreAudio(true);
        showToast('Ошибка инициализации записи');
        return;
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
          stopMicAndTranscribe();
        }
      };
    });

    state.micStarting = false;
    state.recSeconds = 0;
    state.recStartedAt = Date.now();
    micStatusTimer.textContent = '0:00';
    applyAppMicLock('recording');

    clearInterval(state.recInterval);
    state.recInterval = setInterval(() => {
      state.recSeconds += 1;
      micStatusTimer.textContent = formatMMSS(state.recSeconds);
    }, 1000);

    try {
      recorder.start(250);
    } catch (_) {
      clearInterval(state.recInterval);
      state.recInterval = null;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      showToast('Не удалось начать запись');
    }
  }

  async function stopMicAndTranscribe(autoSend = false) {
    if (state.micState !== 'recording') return;

    clearInterval(state.recInterval);
    state.recInterval = null;

    const shouldAutoSend = Boolean(autoSend);
    state.autoSendAfterTranscribe = shouldAutoSend;

    const recorder = state.mediaRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));

    applyAppMicLock('transcribing');

    let readyForAutoSend = false;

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

      const mimeType = state.recordedMimeType || (state.recordedChunks[0] && state.recordedChunks[0].type) || 'audio/mp4';
      const audioBlob = new Blob(state.recordedChunks, { type: mimeType });
      state.recordedChunks = [];

      if (!audioBlob || audioBlob.size < 256) {
        showToast('Запись слишком короткая');
        return;
      }

      const endpoint = buildSttEndpoint();
      if (endpoint.error) {
        showToast(endpoint.error);
        return;
      }

      const sttId = state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || STT_MODELS[0];
      const ext = getFileExtForAudioMime(mimeType);
      const fd = new FormData();
      fd.append('file', audioBlob, `voice${ext}`);
      fd.append('model', sttId);

      const headers = {};
      if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
      if (endpoint.isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'OpenRouter PWA';
      }

      const resp = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: fd
      });

      captureRateLimitHeaders(resp.headers, sttId);

      if (!resp.ok) {
        const detail = await parseResponseErrorText(resp);
        throw new Error(`STT ошибка (${resp.status}): ${detail || 'сбой распознавания'}`);
      }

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
        throw new Error(`STT вернул нетекстовый ответ (${ct.split(';')[0]})`);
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
        showToast('Речь не распознана');
        return;
      }

      // Insert into input field; auto-send immediately if user tapped Send while recording
      const existing = chatInput.value.trim();
      chatInput.value = existing ? `${existing} ${transcript}` : transcript;
      if (shouldAutoSend) {
        readyForAutoSend = true;
      }
    } catch (err) {
      releaseMicStreamAndRestoreAudio(true);
      showToast(err && err.message ? err.message : 'Ошибка транскрибации');
    } finally {
      state.autoSendAfterTranscribe = false;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      if (APP.ui) {
        APP.ui.updateComposerLayout();
        APP.ui.syncSendButton();
        APP.ui.updateScrollBottomBtn();
      }
    }

    if (readyForAutoSend && state.micState === 'idle' && APP.chat) {
      APP.chat.sendOrStop();
    }
  }

  micBtn.addEventListener('click', () => {
    if (state.micStarting || state.micState === 'transcribing') return;
    if (state.micState === 'recording') {
      stopMicAndTranscribe();
    } else {
      startMicRecording();
    }
  });

  APP.stt = {
    start: startMicRecording,
    stop: stopMicAndTranscribe,
    abortOnBackground: abortMicOnBackground,
    releaseStreams: releaseMicStreamAndRestoreAudio,
    hasActiveStreams: () => activeMicStreams.size > 0,
    applyMicLock: applyAppMicLock
  };
})(window.APP = window.APP || {});
