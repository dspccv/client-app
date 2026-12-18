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

  function setRecTimersText(text) {
    if (micStatusTimer) micStatusTimer.textContent = text;
    if (recDeckTimer) recDeckTimer.textContent = text;
  }

  function setRecStatusText(text) {
    if (micStatusHint) micStatusHint.textContent = text;
    if (recDeckText) recDeckText.textContent = text;
  }

  /* =========================================================================
     STT HALLUCINATION & NOISE FILTER (CYRILLIC + LATIN ONLY)
     Drops ASR silence/rustle/sigh phantoms: Hindi/Devanagari, CJK, Korean,
     Arabic, Thai, non-speech tags ([music], (sigh)), subtitle credits & loops.
     ========================================================================= */
  const STT_ALLOWED_LETTER_RE = /[A-Za-z\u00C0-\u024F\u0400-\u04FF]/g;
  // Comprehensive non-Cyrillic/non-Latin scripts commonly hallucinated by ASR on sighs/rustles
  const STT_FOREIGN_SCRIPT_RE = /[\u0370-\u03FF\u0530-\u058F\u0590-\u077F\u0900-\u137F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/g;
  const STT_FOREIGN_TOKEN_RE = /[\u0370-\u03FF\u0530-\u058F\u0590-\u077F\u0900-\u137F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;

  const STT_STAGE_ANNOTATION_RE = /(?:\[[^\]\r\n]{1,48}\]|\([^)\r\n]{1,48}\)|\*[^*\r\n]{1,36}\*)/g;
  const STT_NON_SPEECH_INNER_RE = /^(?:music|музыка|sigh|sighs|sighing|вздох|вздыхает|breath|breathing|exhale|inhale|дыхание|cough|coughing|кашель|laugh|laughter|laughing|смех|chuckle|silence|тишина|applause|аплодисменты|inaudible|неразборчиво|static|шум|rustling|шорох|noise|background\s+noise|blank_audio|blank\s+audio|no\s+speech|sound|clicking|click|beep|hum|groan|panting|sniff|snort|snoring|clear(?:s|ing)?\s+throat|whispering|unintelligible|foreign\s+language|speaking\s+foreign|cheering|gasp|хрип|треск|помехи|щелчок|фон|фоновый\s+шум)$/i;

  const STT_PHANTOM_EXACT_RE = /^(?:субтитры\s+(?:сделал|создавал|делал|подготовил)\b.*|редактор\s+субтитров\b.*|корректор\b.*|автор\s+субтитров\b.*|продолжение\s+следует|спасибо\s+за\s+(?:просмотр|внимание)|подписывайтесь\s+на\s+канал.*|подпишитесь\s+на\s+канал.*|ставьте\s+лайк(?:и)?.*|ставь\s+лайк.*|до\s+новых\s+встреч|дима\s+торжок.*|синецкий.*|а\.?\s*семкин.*|а\.?\s*егорова.*|конец\s+фильма|тишина|музыка|thank\s+you\s+for\s+watching.*|thanks\s+for\s+watching.*|thank\s+you\s+for\s+listening.*|thanks\s+for\s+listening.*|please\s+subscribe.*|subscribe\s+to\s+(?:my|the)\s+channel.*|like\s+and\s+subscribe.*|subtitles\s+by\b.*|captions\s+by\b.*|transcribed\s+by\b.*|amara\.org.*|mbc\s+news.*|all\s+rights\s+reserved.*|copyright\b.*|background\s+noise|no\s+speech|inaudible|silence)$/i;

  const STT_SINGLE_NOISE_CHAR_RE = /^[бвгджзклмнпрстфхцчшщъыьэbcdfghjklmnpqrstvwxz]$/i;

  function filterSttHallucinations(rawTranscript) {
    let s = String(rawTranscript || '').trim();
    if (!s) return '';

    // 1. Strip music symbols & non-speech stage annotations ([music], (sigh), [тишина], etc.)
    s = s.replace(/[♪♫♬♩]+/g, ' ');
    s = s.replace(STT_STAGE_ANNOTATION_RE, (full) => {
      const inner = full.slice(1, -1).replace(/\s+/g, ' ').trim();
      if (!inner || STT_NON_SPEECH_INNER_RE.test(inner)) return ' ';
      return full;
    });
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) return '';

    // 2. Enforce Cyrillic + Latin scripts only (blocks Hindi/Devanagari, CJK, Korean, Arabic, Thai, etc. from breath/rustle)
    const allowedMatches = s.match(STT_ALLOWED_LETTER_RE) || [];
    const foreignMatches = s.match(STT_FOREIGN_SCRIPT_RE) || [];
    const allowedCount = allowedMatches.length;
    const foreignCount = foreignMatches.length;

    if (allowedCount === 0) return '';

    if (foreignCount > 0) {
      const foreignRatio = foreignCount / (allowedCount + foreignCount);
      // Heavy foreign-script presence or tiny mixed noise -> drop entire phantom
      if (foreignRatio >= 0.25 || allowedCount <= 3) {
        return '';
      }
      // Stray foreign-script token appended to real Russian/English speech -> strip only the foreign tokens
      s = s
        .split(/\s+/)
        .filter((tok) => tok && !STT_FOREIGN_TOKEN_RE.test(tok))
        .join(' ')
        .replace(/^[\s,.;:!?—–-]+|[\s,;—–-]+$/g, '')
        .trim();
      if (!s) return '';
    }

    // 3. Reject known ASR silence/subtitle phantom phrases (short utterances <= 100 chars)
    const normPhrase = s
      .replace(/^[\s"'«»“”„.,!?;:…—–\-()\[\]]+|[\s"'«»“”„.,!?;:…—–\-()\[\]]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normPhrase) return '';
    if (normPhrase.length <= 100 && STT_PHANTOM_EXACT_RE.test(normPhrase)) {
      return '';
    }

    // 4. Reject single-consonant hiss/click or degenerate repeated-letter breath loops ("ммммм", "а а а а а")
    const lettersOnly = normPhrase.toLowerCase().replace(/[^a-z\u00e0-\u024f\u0400-\u04ff]/g, '');
    if (!lettersOnly) return '';
    if (lettersOnly.length === 1 && STT_SINGLE_NOISE_CHAR_RE.test(lettersOnly)) {
      return '';
    }
    if (lettersOnly.length >= 4) {
      const uniq = new Set(lettersOnly.split(''));
      if (uniq.size === 1) return '';
      if (uniq.size === 2 && /^(?:[аоуэыиеaeiouyhmхшсф]+)$/i.test(lettersOnly) && normPhrase.split(/\s+/).length >= 3) {
        return '';
      }
    }

    return s;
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
    const isHandsFree = Boolean(state.handsFree);

    const showNormalMicUi = isLocked && !isHandsFree;
    document.body.classList.toggle('mic-recording', isRecording && !isHandsFree);
    document.body.classList.toggle('mic-transcribing', isTranscribing && !isHandsFree);

    appShell.querySelectorAll('button, input, textarea').forEach((el) => {
      if (el === scrollBottomBtn) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      if (isHandsFree && (el.id === 'handsFreeBtn' || el.id === 'handsFreeRingBtn')) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      if (isHandsFree && el.id === 'autoTtsBtn') {
        el.disabled = true;
        el.setAttribute('aria-disabled', 'true');
        return;
      }
      if (el === micCancelPill) {
        const showCancel = isLocked && !isHandsFree;
        el.hidden = !showCancel;
        el.disabled = !showCancel;
        el.setAttribute('aria-hidden', String(!showCancel));
        el.tabIndex = showCancel ? 0 : -1;
        if (!showCancel) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === recStopBtn || el === recSendBtn) {
        const showDeck = isRecording && !isHandsFree;
        el.disabled = !showDeck;
        el.tabIndex = showDeck ? 0 : -1;
        if (!showDeck) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === micBtn) {
        const lockMic = isLocked || isHandsFree;
        el.disabled = lockMic;
        if (lockMic) el.setAttribute('aria-disabled', 'true');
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

    if (recDeck) {
      recDeck.hidden = !showNormalMicUi;
      recDeck.setAttribute('aria-hidden', String(!showNormalMicUi));
    }

    micBtn.classList.toggle('recording', isRecording && !isHandsFree);
    micBtn.classList.toggle('transcribing', isTranscribing && !isHandsFree);

    if (isRecording && !isHandsFree) {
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
    } else if (isTranscribing && !isHandsFree) {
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
    if (isHandsFree && sendBtn) {
      if (isRecording) {
        sendBtn.disabled = false;
        sendBtn.removeAttribute('aria-disabled');
      } else if (isTranscribing) {
        sendBtn.disabled = true;
        sendBtn.setAttribute('aria-disabled', 'true');
        sendBtn.classList.remove('ready', 'streaming');
      }
    }
    bus.emit('stt:state', { mode, autoSend: Boolean(state.autoSendAfterTranscribe) });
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

  function shouldKeepAudioWarmForAutoTts() {
    return Boolean(
      state.autoTts &&
      (
        (state.micState === 'transcribing' && state.autoSendAfterTranscribe) ||
        state.generatingMsgId
      )
    );
  }

  function releaseMicStreamAndRestoreAudio(restorePlaybackSession = true, opts = null) {
    const preserveRecorderCallbacks = Boolean(opts && opts.preserveRecorderCallbacks);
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
      if (!preserveRecorderCallbacks) {
        try { rec.ondataavailable = null; } catch (_) {}
        try { rec.onstop = null; } catch (_) {}
        try { rec.onerror = null; } catch (_) {}
      }
      try {
        if (rec.state && rec.state !== 'inactive' && (!preserveRecorderCallbacks || rec.state === 'recording')) {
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
      const keepWarmForAutoTts = shouldKeepAudioWarmForAutoTts();
      // If hardware mic never actually opened (e.g. permission denied) or app is hidden, settle session directly
      if ((!hadStreams && !hadRecorder) || document.visibilityState === 'hidden') {
        const targetSession = isTtsActivelyPlaying ? 'playback' : (keepWarmForAutoTts ? 'playback' : 'ambient');
        if (!isTtsActivelyPlaying) {
          setAudioSessionType(targetSession);
          if (keepWarmForAutoTts && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
            APP.tts.ensureKeepalive();
          }
        }
        bus.emit('stt:audio_restored', { sessionType: targetSession });
        return;
      }

      // Two-step iOS WebKit audioSession reset after stopping real mic tracks:
      // 1) stay in 'auto' briefly while CoreAudio tears down the hardware input node (drops orange mic dot)
      // 2) transition to 'playback' (+ keepalive) if record-to-send Auto-TTS is waiting, otherwise return to 'ambient'
      setAudioSessionType('auto');
      state.audioSessionRestoreTimer = setTimeout(() => {
        state.audioSessionRestoreTimer = null;
        if (
          state.micState !== 'recording' &&
          !state.micStarting &&
          activeMicStreams.size === 0 &&
          !state.mediaStream
        ) {
          const stillTtsPlaying = Boolean(state.ttsPlayingMsgId && !state.ttsPaused);
          const stillWarmForAutoTts = shouldKeepAudioWarmForAutoTts();
          const targetSession = stillTtsPlaying ? 'playback' : (stillWarmForAutoTts ? 'playback' : 'ambient');
          if (!stillTtsPlaying) {
            setAudioSessionType(targetSession);
            if (stillWarmForAutoTts && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
              APP.tts.ensureKeepalive();
            }
          }
          bus.emit('stt:audio_restored', { sessionType: targetSession });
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

    state.autoSendAfterTranscribe = false;
    state.recordedChunks = [];
    bus.emit('stt:stopping', { autoSend: false, canceled: true });
    releaseMicStreamAndRestoreAudio(true);
    applyAppMicLock('idle');
    if (APP.tts) {
      if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
      if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
    }
    bus.emit('stt:canceled', { silent });

    if (APP.ui) {
      APP.ui.updateComposerLayout();
      APP.ui.syncSendButton();
      APP.ui.updateScrollBottomBtn();
    }

    if (!silent) {
      try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
      showToast('Recording canceled');
    }
  }

  function abortMicOnBackground() {
    if (state.micStarting) {
      state.micCancelPending = true;
    }
    if (state.micState === 'recording') {
      sttSessionToken += 1;
      clearInterval(state.recInterval);
      state.recInterval = null;
      state.autoSendAfterTranscribe = false;
      state.recordedChunks = [];
      bus.emit('stt:stopping', { autoSend: false, background: true });
      releaseMicStreamAndRestoreAudio(false);
      if (APP.tts && typeof APP.tts.clearBgPrime === 'function') {
        APP.tts.clearBgPrime();
      }
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType('ambient');
      }
      applyAppMicLock('idle');
      if (APP.ui) {
        APP.ui.updateComposerLayout();
        APP.ui.syncSendButton();
        APP.ui.updateScrollBottomBtn();
      }
    } else if (hasDirtyMicResources()) {
      const keepWarm = shouldKeepAudioWarmForAutoTts();
      releaseMicStreamAndRestoreAudio(false, {
        preserveRecorderCallbacks: state.micState === 'transcribing'
      });
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType(keepWarm ? 'playback' : 'ambient');
        if (keepWarm && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
          APP.tts.ensureKeepalive();
        }
      }
    } else if (state.audioSessionRestoreTimer) {
      clearTimeout(state.audioSessionRestoreTimer);
      state.audioSessionRestoreTimer = null;
      const keepWarm = shouldKeepAudioWarmForAutoTts();
      if (!state.ttsPlayingMsgId || state.ttsPaused) {
        setAudioSessionType(keepWarm ? 'playback' : 'ambient');
        if (keepWarm && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
          APP.tts.ensureKeepalive();
        }
      }
    } else if (shouldKeepAudioWarmForAutoTts() && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
      APP.tts.ensureKeepalive();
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
    return status === 402 || status === 408 || status === 429 || status >= 500;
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
    const silentOnFailure = Boolean(opts && opts.silentOnFailure);
    // Re-entrancy guard: prevents double-tap from opening a second leaked getUserMedia stream
    if (state.micStarting || state.micState !== 'idle') return false;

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
      return false;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      if (!silentOnFailure) showToast('Microphone is unavailable in this browser');
      return false;
    }
    if (typeof MediaRecorder === 'undefined') {
      if (!silentOnFailure) showToast('MediaRecorder is not supported');
      return false;
    }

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
      state.micStarting = false;
      micBtn.disabled = Boolean(state.handsFree);
      releaseMicStreamAndRestoreAudio(true);
      if (!silentOnFailure) {
        const name = err && err.name ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          showToast('Microphone access is blocked in Safari settings');
        } else {
          showToast('Failed to access microphone');
        }
      }
      return false;
    }

    // Immediately register every acquired MediaStream so it can never be orphaned
    activeMicStreams.add(stream);

    if (state.micCancelPending || document.visibilityState === 'hidden') {
      state.micStarting = false;
      state.micCancelPending = false;
      micBtn.disabled = Boolean(state.handsFree);
      releaseMicStreamAndRestoreAudio(true);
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
        state.micStarting = false;
        micBtn.disabled = Boolean(state.handsFree);
        releaseMicStreamAndRestoreAudio(true);
        if (!silentOnFailure) showToast('Failed to initialize recording');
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
          stopMicAndTranscribe(false);
        }
      };
    });

    state.micStarting = false;
    state.recSeconds = 0;
    state.recStartedAt = Date.now();
    setRecTimersText('0:00');
    applyAppMicLock('recording');

    clearInterval(state.recInterval);
    state.recInterval = setInterval(() => {
      state.recSeconds += 1;
      setRecTimersText(formatMMSS(state.recSeconds));
    }, 1000);

    try {
      recorder.start(250);
    } catch (_) {
      clearInterval(state.recInterval);
      state.recInterval = null;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      if (!silentOnFailure) showToast('Failed to start recording');
      return false;
    }

    bus.emit('stt:started', { stream });
    return true;
  }

  async function stopMicAndTranscribe(autoSend = false) {
    if (state.micState !== 'recording') return;

    const myToken = ++sttSessionToken;
    clearInterval(state.recInterval);
    state.recInterval = null;

    const shouldAutoSend = Boolean(autoSend);
    state.autoSendAfterTranscribe = shouldAutoSend;

    const recorder = state.mediaRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));

    bus.emit('stt:stopping', { autoSend: shouldAutoSend, canceled: false });
    applyAppMicLock('transcribing');

    // Synchronously unlock iOS <audio> inside the Send tap before the first await so Auto-TTS works after STT finishes
    // Skip in Hands-Free: TTS is already unlocked on mode enter/ring tap, and switching audioSession mid-teardown ducks the close chime
    const shouldPrimeAutoTts = Boolean(
      !state.handsFree &&
      shouldAutoSend &&
      state.autoTts &&
      APP.tts &&
      typeof APP.tts.unlockSync === 'function'
    );
    if (shouldPrimeAutoTts) {
      APP.tts.unlockSync(true);
    }

    let readyForAutoSend = false;
    let appendedToInput = false;
    let emptyTranscript = false;
    let hadError = false;
    let wasCanceled = false;
    let snapshotBeforeSend = '';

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
        emptyTranscript = true;
        showToast('Recording is too short');
        return;
      }

      const endpoint = buildSttEndpoint();
      if (endpoint.error) {
        hadError = true;
        showToast(endpoint.error);
        return;
      }

      const sttId = state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || STT_MODELS[0];
      const ext = getFileExtForAudioMime(mimeType);

      const fetchResult = await fetchSttWithRetry(endpoint, audioBlob, ext, sttId, myToken);
      if (!fetchResult || fetchResult.canceled || myToken !== sttSessionToken) {
        wasCanceled = true;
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

      transcript = filterSttHallucinations(sanitizeTextForLlmHistory(transcript));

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
        emptyTranscript = true;
        showToast('No speech recognized');
        return;
      }

      // Strictly append transcript to the very end of the input field
      appendedToInput = appendTranscriptToInput(transcript);
      if (appendedToInput && shouldAutoSend) {
        snapshotBeforeSend = chatInput.value;
        readyForAutoSend = true;
      }
    } catch (err) {
      hadError = true;
      if (hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
      if (myToken === sttSessionToken) {
        showToast(err && err.message ? err.message : 'Transcription error');
      }
    } finally {
      if (myToken === sttSessionToken) {
        state.autoSendAfterTranscribe = false;
        if (hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
        applyAppMicLock('idle');
        if (shouldPrimeAutoTts && !readyForAutoSend && APP.tts) {
          if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
          if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
        }
        if (APP.ui) {
          APP.ui.updateComposerLayout();
          APP.ui.syncSendButton();
          APP.ui.updateScrollBottomBtn();
        }
        if (appendedToInput && !readyForAutoSend) {
          scrollComposerToEnd();
        }
        bus.emit('stt:done', {
          autoSend: shouldAutoSend,
          readyForAutoSend,
          appended: appendedToInput,
          empty: emptyTranscript,
          error: hadError,
          canceled: wasCanceled
        });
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
      } finally {
        bus.emit('stt:autosend_end', { started: Boolean(state.generatingMsgId || state.ttsPlayingMsgId) });
        if (shouldPrimeAutoTts && !state.generatingMsgId && !state.ttsPlayingMsgId && APP.tts) {
          if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
          if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
        }
      }
    }
  }

  micBtn.addEventListener('click', () => {
    if (state.handsFree || state.micStarting || state.micState === 'transcribing') return;
    if (state.micState === 'recording') {
      stopMicAndTranscribe(false);
    } else {
      startMicRecording();
    }
  });

  if (recStopBtn) {
    recStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.handsFree || state.micState !== 'recording') return;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      stopMicAndTranscribe(false);
    });
  }

  if (recSendBtn) {
    recSendBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.handsFree || state.micState !== 'recording') return;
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
      if (state.handsFree || (state.micState !== 'recording' && state.micState !== 'transcribing')) return;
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
      if (state.handsFree) return;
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
    getActiveStream: () => state.mediaStream,
    applyMicLock: applyAppMicLock
  };
})(window.APP = window.APP || {});
/* hands-free */
