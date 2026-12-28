(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const { ttsScrubBar, scrubPlayBtn } = dom;
  const {
    OPENROUTER_API_BASE, TTS_MODELS, ELEVEN_BYOK_MODEL_ID,
    GEMINI_VOICES, GROK_FALLBACK_VOICES, MISTRAL_VOXTRAL3_FALLBACK_VOICES, MISTRAL_MINI_FALLBACK_VOICES, HEYGEN_FALLBACK_VOICES,
    ELEVENLABS_OPENROUTER_FALLBACK_VOICES, ELEVENLABS_BYOK_FALLBACK_VOICES,
    ICONS, FISH_S2_TAG_POOL,
    TTS_IR_PAIRED, TTS_IR_RE, TTS_STRIP_RE, TTS_CONTAINER_RE, TTS_ANY_TOKEN_RE,
    SPEAKABLE_CHAR_RE, SAY_OPEN_TAG_RE, SAY_CLOSE_TAG_RE
  } = cfg;
  const {
    openDB, idbGet, idbGetAll, idbGetAllKeys, idbPut, idbDeleteMany,
    recordUsageEntry, captureRateLimitHeaders,
    getTtsProfile, getTtsTagMode, parseTagPack, getTagPackSignature,
    sanitizeApiKey, getVoiceEndpointConfig, findGlobalKeyForProvider, normalizeEndpointUrl,
    clampDspMacroPercent, clampDspEqDb, normalizeDspPreset, getActiveTtsSamplingParams, formatTtsSamplingKey, buildVoiceSnapshot,
    showToast, getActiveChat, normalizeTtsSpeechMode, getActiveSpeechMode,
    setAudioSessionType, setPreservesPitch,
    getDecodeAudioContext, closeDecodeAudioContext, getSharedDecodeAudioCtx,
    isVoiceTagPackActive, stripControlDirectives, hasSayOpenTag, stripSayWrappers, extractSayBlocks, extractDialogueOnlySpeech, stripWhitelistedTtsTags, parseResponseErrorText
  } = core;

  /* =========================================================================
     LAYER 0: iOS SINGLE <audio> ELEMENT & SILENT WAV UNLOCK
     ========================================================================= */
  function createSilentWavDataUrl(durationSec = 0.05, sampleRate = 8000) {
    const numSamples = Math.max(160, Math.round(sampleRate * durationSec));
    const dataSize = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    v.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, 'data');
    v.setUint32(40, dataSize, true);
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  const SILENT_WAV_URL = createSilentWavDataUrl(0.05, 24000);

  // 8s continuous sub-audible (-84.3 dBFS, 24 Hz exact-cycle sine) WAV Blob keeps iOS Safari background audio session
  // alive across chunk boundaries, STT transcription, and LLM streaming without triggering CoreAudio silence suspension.
  function createKeepaliveWavBlobUrl(durationSec = 8.0, sampleRate = 8000) {
    const numSamples = Math.max(8000, Math.round(sampleRate * durationSec));
    const dataSize = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    v.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, 'data');
    v.setUint32(40, dataSize, true);
    const cycles = Math.max(1, Math.round(24 * (numSamples / sampleRate)));
    const twoPiCyclesOverN = (2 * Math.PI * cycles) / numSamples;
    for (let i = 0; i < numSamples; i++) {
      const sample = Math.round(Math.sin(i * twoPiCyclesOverN) * 2);
      v.setInt16(44 + i * 2, sample, true);
    }
    try {
      return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    } catch (_) {
      return createSilentWavDataUrl(0.4, 8000);
    }
  }

  const SILENT_BRIDGE_WAV_URL = createKeepaliveWavBlobUrl(8.0, 24000);
  // 'playback' keeps TTS alive when switching apps or locking screen on iOS Safari; idle/paused returns to 'ambient'
  const TTS_ACTIVE_AUDIO_SESSION = 'playback';

  const uiChimeUrls = new Set();
  let uiChimeActive = false;
  let uiChimeToken = 0;
  let uiChimeResolve = null;
  let uiChimeTimer = null;

  function isSilentAudioSrc(src) {
    return Boolean(src && (src === SILENT_WAV_URL || src === SILENT_BRIDGE_WAV_URL || uiChimeUrls.has(src)));
  }

  const ttsAudio = new Audio();
  ttsAudio.playsInline = true;
  ttsAudio.setAttribute('playsinline', '');
  ttsAudio.preload = 'auto';

  // Dedicated secondary <audio> for continuous iOS background audio assertion (lazily loaded on first audio use)
  const bgKeepaliveAudio = new Audio();
  bgKeepaliveAudio.playsInline = true;
  bgKeepaliveAudio.setAttribute('playsinline', '');
  bgKeepaliveAudio.preload = 'none';
  bgKeepaliveAudio.loop = true;
  bgKeepaliveAudio.muted = false;

  let audioSessionEverActivated = false;
  let ignoreInternalPauseUntil = 0;
  let ignoreBgPauseUntil = 0;
  let realAudioHasStartedPlaying = false;
  let ttsAudioBoundChunkIndex = -1;
  let ttsAudioBoundUrl = '';
  let activePlaybackEnvelope = null;
  let ttsAudioUnlockedByGesture = false;
  let bgKeepaliveUnlockedByGesture = false;
  let bgKeepaliveActive = false;
  let bgAutoPrimeActive = false;
  let holdBeforePlay = false;

  function setHoldBeforePlay(val) {
    holdBeforePlay = Boolean(val);
  }

  function isHoldBeforePlay() {
    return Boolean(holdBeforePlay);
  }
  let mediaSessionHandlersBound = false;
  let lastMediaSessionTitle = '';
  let silentPrimeSafetyTimer = null;

  function clearSilentPrimeSafetyTimer() {
    if (silentPrimeSafetyTimer) {
      clearTimeout(silentPrimeSafetyTimer);
      silentPrimeSafetyTimer = null;
    }
  }

  function resolveMediaSessionTitle(msgId) {
    try {
      if (msgId && typeof findMessageById === 'function') {
        const msg = findMessageById(msgId);
        if (msg && typeof msg.personaName === 'string' && msg.personaName.trim()) {
          return msg.personaName.trim();
        }
      }
      const p = typeof core.getActivePersona === 'function' ? core.getActivePersona() : null;
      if (p && typeof p.name === 'string' && p.name.trim()) {
        return p.name.trim();
      }
    } catch (_) {}
    return 'Voice Playback';
  }

  function syncMediaSessionHandsFree(enabled) {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaSession || typeof navigator.mediaSession.setActionHandler !== 'function') {
        return;
      }
      const ms = navigator.mediaSession;
      const on = Boolean(enabled);
      if (on) {
        try {
          ms.setActionHandler('nexttrack', () => {
            if (state.handsFree && APP.handsFree && typeof APP.handsFree.handleMediaAction === 'function') {
              APP.handsFree.handleMediaAction('double_tap');
            }
          });
        } catch (_) {}
        try {
          ms.setActionHandler('previoustrack', () => {
            if (state.handsFree && APP.handsFree && typeof APP.handsFree.handleMediaAction === 'function') {
              APP.handsFree.handleMediaAction('triple_tap');
            }
          });
        } catch (_) {}
      } else {
        try { ms.setActionHandler('nexttrack', null); } catch (_) {}
        try { ms.setActionHandler('previoustrack', null); } catch (_) {}
      }
    } catch (_) {}
  }

  function syncMediaSession(playbackState, msgId = null) {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaSession) return;
      const ms = navigator.mediaSession;
      if (playbackState !== 'playing' && playbackState !== 'paused') {
        lastMediaSessionTitle = '';
        if (!mediaSessionHandlersBound) return;
        try { ms.metadata = null; } catch (_) {}
        ms.playbackState = 'none';
        return;
      }
      if (!mediaSessionHandlersBound && typeof ms.setActionHandler === 'function') {
        mediaSessionHandlersBound = true;
        try {
          ms.setActionHandler('play', () => {
            if (state.handsFree && APP.handsFree && typeof APP.handsFree.handleMediaAction === 'function') {
              if (APP.handsFree.handleMediaAction('single_tap')) return;
            }
            if (state.ttsPlayingMsgId && state.ttsPaused) {
              resumeActivePlaybackIfCompatible();
            }
          });
        } catch (_) {}
        try {
          ms.setActionHandler('pause', () => {
            if (state.handsFree && APP.handsFree && typeof APP.handsFree.handleMediaAction === 'function') {
              if (APP.handsFree.handleMediaAction('single_tap')) return;
            }
            if (state.ttsPlayingMsgId && !state.ttsPaused) {
              pauseActivePlayback();
            }
          });
        } catch (_) {}
        try {
          ms.setActionHandler('stop', () => {
            if (state.handsFree && APP.handsFree && typeof APP.handsFree.handleMediaAction === 'function') {
              if (APP.handsFree.handleMediaAction('single_tap')) return;
            }
            if (state.ttsPlayingMsgId) {
              stopActivePlayback('media_session_stop');
            }
          });
        } catch (_) {}
      }

      if (state.handsFree) {
        syncMediaSessionHandsFree(true);
      }

      if (playbackState === 'playing' || playbackState === 'paused') {
        const title = resolveMediaSessionTitle(msgId || state.ttsPlayingMsgId);
        if (typeof MediaMetadata === 'function' && title !== lastMediaSessionTitle) {
          lastMediaSessionTitle = title;
          ms.metadata = new MediaMetadata({
            title,
            artist: 'bossbucket'
          });
        }
        ms.playbackState = playbackState;
      } else {
        lastMediaSessionTitle = '';
        ms.playbackState = 'none';
      }
    } catch (_) {}
  }

  function markInternalAudioTransition(ms = 420) {
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    ignoreInternalPauseUntil = Math.max(ignoreInternalPauseUntil, now + ms);
    realAudioHasStartedPlaying = false;
  }

  function isWithinInternalPauseGuard() {
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    return now < ignoreInternalPauseUntil;
  }

  function pauseTtsAudioInternally() {
    markInternalAudioTransition(380);
    try {
      if (!ttsAudio.paused) ttsAudio.pause();
    } catch (_) {}
  }

  function getTtsEndToleranceSec() {
    const rate = Number.isFinite(ttsAudio.playbackRate) && ttsAudio.playbackRate > 0 ? ttsAudio.playbackRate : 1.0;
    return Math.max(0.25, 0.28 * rate);
  }

  function isTtsAudioAtEnd() {
    if (ttsAudio.ended) return true;
    const dur = ttsAudio.duration;
    const ct = ttsAudio.currentTime;
    return Number.isFinite(dur) && dur > 0 && Number.isFinite(ct) && ct >= dur - getTtsEndToleranceSec();
  }

  ttsAudio.addEventListener('timeupdate', () => {
    if (!state.ttsPlayingMsgId || state.ttsPaused || state.ttsRepatching) return;
    if (!state.ttsCurrentChunk || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src)) return;
    if (ttsAudioBoundChunkIndex !== state.ttsActiveChunkIndex || !ttsAudioBoundUrl || ttsAudio.src !== ttsAudioBoundUrl) return;
    if (!realAudioHasStartedPlaying && !ttsAudio.paused && ttsAudio.currentTime > 0) {
      realAudioHasStartedPlaying = true;
      bus.emit('tts:playing', { msgId: state.ttsPlayingMsgId });
    }
    updateScrubBarUI();
    if (ttsAudio.ended && typeof activeChunkOnEnded === 'function') {
      activeChunkOnEnded();
    }
  });

  ttsAudio.addEventListener('loadedmetadata', () => {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src)) return;
    if (!ttsAudioBoundUrl || ttsAudio.src !== ttsAudioBoundUrl) return;
    const idx = state.ttsActiveChunkIndex;
    if (idx >= 0 && !state.ttsChunkActualSec[idx] && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
      state.ttsChunkActualSec[idx] = ttsAudio.duration * (state.ttsAppliedPitch || 1.0);
    }
    updateScrubBarUI();
  });

  // Sync UI and release AVAudioSession when iOS externally pauses playback (call, Siri, another media app, AirPods)
  ttsAudio.addEventListener('pause', () => {
    if (isWithinInternalPauseGuard() || state.ttsRepatching) return;
    if (!state.ttsPlayingMsgId || state.ttsPaused) return;
    if (!ttsAudio.src || isSilentAudioSrc(ttsAudio.src)) return;
    if (!realAudioHasStartedPlaying) return;
    // iOS Safari may fire 'pause' at EOF (ended=true or currentTime~=duration) without firing 'ended'
    if (isTtsAudioAtEnd()) {
      if (typeof activeChunkOnEnded === 'function') {
        activeChunkOnEnded();
      }
      return;
    }
    pauseActivePlayback({ external: true });
  });

  try {
    if (navigator.audioSession && typeof navigator.audioSession.addEventListener === 'function') {
      navigator.audioSession.addEventListener('statechange', () => {
        const sesState = navigator.audioSession && navigator.audioSession.state;
        if (sesState === 'interrupted') {
          if (state.ttsPlayingMsgId && !state.ttsPaused) {
            pauseActivePlayback({ external: true });
          } else if (bgKeepaliveActive || bgAutoPrimeActive) {
            stopBgKeepalive();
            syncMediaSession('none');
          }
        }
      });
    }
  } catch (_) {}

  let activeChunkOnEnded = null;
  let activeChunkOnError = null;

  function cancelPendingAudioSessionTimer() {
    if (state.audioSessionRestoreTimer) {
      clearTimeout(state.audioSessionRestoreTimer);
      state.audioSessionRestoreTimer = null;
    }
  }

  let silentKeepaliveSessionId = 0;

  function isAwaitingBackgroundAutoTts() {
    if (!state.autoTts) return false;
    const awaitingStt = Boolean(state.micState === 'transcribing' && state.autoSendAfterTranscribe);
    const awaitingLlm = Boolean(state.generatingMsgId);
    return Boolean(awaitingStt || awaitingLlm || bgAutoPrimeActive);
  }

  function markBgInternalPause(ms = 420) {
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    ignoreBgPauseUntil = Math.max(ignoreBgPauseUntil, now + ms);
  }

  let bgKeepaliveSelfHealCount = 0;
  let lastBgWatchdogTs = 0;

  function isAudioSessionExternallyInterrupted() {
    try {
      return Boolean(navigator.audioSession && navigator.audioSession.state === 'interrupted');
    } catch (_) {
      return false;
    }
  }

  function shouldHoldBgKeepaliveChannel() {
    if (state.micState === 'recording' || state.micStarting) return false;
    return Boolean(
      (state.ttsPlayingMsgId && (!state.ttsPaused || state.handsFree)) ||
      isAwaitingBackgroundAutoTts() ||
      isHandsFreeForegroundHeadsetArmed()
    );
  }

  function startBgKeepalive(skipSessionChange = false) {
    bgKeepaliveActive = true;
    bgKeepaliveSelfHealCount = 0;
    if (!skipSessionChange) {
      audioSessionEverActivated = true;
      setAudioSessionType(TTS_ACTIVE_AUDIO_SESSION);
      syncMediaSession('playing', state.ttsPlayingMsgId);
    }
    try {
      if (bgKeepaliveAudio.src !== SILENT_BRIDGE_WAV_URL) {
        bgKeepaliveAudio.src = SILENT_BRIDGE_WAV_URL;
      }
      bgKeepaliveAudio.loop = true;
      bgKeepaliveAudio.muted = false;
      if (bgKeepaliveAudio.paused) {
        const p = bgKeepaliveAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => { bgKeepaliveUnlockedByGesture = true; }).catch(() => {});
        } else {
          bgKeepaliveUnlockedByGesture = true;
        }
      } else {
        bgKeepaliveUnlockedByGesture = true;
      }
    } catch (_) {}
  }

  function primeBgKeepaliveSyncForMic() {
    if (bgKeepaliveUnlockedByGesture || bgKeepaliveActive) return;
    try {
      if (bgKeepaliveAudio.src !== SILENT_BRIDGE_WAV_URL) {
        bgKeepaliveAudio.src = SILENT_BRIDGE_WAV_URL;
      }
      bgKeepaliveAudio.loop = false;
      bgKeepaliveAudio.muted = false;
      if (!bgKeepaliveAudio.paused) {
        bgKeepaliveUnlockedByGesture = true;
        return;
      }
      const p = bgKeepaliveAudio.play();
      const pauseAfterPrime = () => {
        bgKeepaliveUnlockedByGesture = true;
        if (!bgKeepaliveActive) {
          markBgInternalPause(420);
          try {
            if (!bgKeepaliveAudio.paused) bgKeepaliveAudio.pause();
          } catch (_) {}
        }
      };
      if (p && typeof p.then === 'function') {
        p.then(pauseAfterPrime).catch(() => {});
      } else {
        pauseAfterPrime();
      }
    } catch (_) {}
  }

  function stopBgKeepalive() {
    bgKeepaliveActive = false;
    bgAutoPrimeActive = false;
    bgKeepaliveSelfHealCount = 0;
    silentKeepaliveSessionId = 0;
    clearSilentPrimeSafetyTimer();
    markBgInternalPause(420);
    try {
      if (!bgKeepaliveAudio.paused) {
        bgKeepaliveAudio.pause();
      }
    } catch (_) {}
  }

  bgKeepaliveAudio.addEventListener('pause', () => {
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (now < ignoreBgPauseUntil || !bgKeepaliveActive) return;
    if (state.micState !== 'idle' || state.micStarting) return;
    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const externallyInterrupted = isAudioSessionExternallyInterrupted();

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      // In background or during an external interruption (YouTube/call/Siri), NEVER call bgKeepaliveAudio.play() back
      if (!isHidden && !externallyInterrupted) {
        if (realAudioHasStartedPlaying && !ttsAudio.paused && ttsAudio.src && !isSilentAudioSrc(ttsAudio.src)) {
          return;
        }
        if ((isWithinInternalPauseGuard() || state.ttsRepatching || !state.ttsCurrentChunk) && bgKeepaliveSelfHealCount < 1) {
          bgKeepaliveSelfHealCount += 1;
          try {
            const p = bgKeepaliveAudio.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch (_) {}
          return;
        }
      }
      // Genuine external interruption (call, Siri, Spotify/YouTube, Lock Screen pause): yield cleanly without fighting CoreAudio
      if (state.ttsCurrentChunk) {
        pauseActivePlayback({ external: true });
      } else {
        stopBgKeepalive();
        releaseAudioSessionToIdle(isHidden || externallyInterrupted);
      }
    } else if (bgAutoPrimeActive) {
      stopBgKeepalive();
      releaseAudioSessionToIdle(isHidden || externallyInterrupted);
    }
  });

  // Active-audio heartbeat: (1) auto-closes stale keepalive if state became idle, (2) catches missed chunk EOF on iOS lockscreen
  bgKeepaliveAudio.addEventListener('timeupdate', () => {
    if (!bgKeepaliveActive) return;
    if (
      state.ttsPlayingMsgId &&
      !state.ttsPaused &&
      !state.ttsRepatching &&
      state.ttsCurrentChunk &&
      realAudioHasStartedPlaying &&
      ttsAudio.src &&
      !isSilentAudioSrc(ttsAudio.src) &&
      isTtsAudioAtEnd() &&
      typeof activeChunkOnEnded === 'function'
    ) {
      activeChunkOnEnded();
      return;
    }
    const now = Date.now();
    if (now - lastBgWatchdogTs < 3500) return;
    lastBgWatchdogTs = now;
    if (!shouldHoldBgKeepaliveChannel()) {
      stopBgKeepalive();
      releaseAudioSessionToIdle();
    }
  });

  function startSilentKeepalive(sessionId) {
    if (!sessionId || state.ttsSessionId !== sessionId || state.ttsPaused) return;
    clearSilentPrimeSafetyTimer();
    silentKeepaliveSessionId = sessionId;
    startBgKeepalive(false);
  }

  function stopSilentKeepalive(shouldPause = false) {
    silentKeepaliveSessionId = 0;
    clearSilentPrimeSafetyTimer();
    if (shouldPause) {
      stopBgKeepalive();
    }
  }

  function ensureKeepaliveRunning() {
    if (state.micState === 'recording' || state.micStarting || state.audioSessionRestoreTimer) return;
    if (state.ttsPaused && !state.handsFree) return;
    const shouldRun = Boolean(
      (state.ttsPlayingMsgId && (!state.ttsPaused || state.handsFree)) ||
      isAwaitingBackgroundAutoTts() ||
      isHandsFreeForegroundHeadsetArmed()
    );
    if (!shouldRun) return;
    cancelPendingAudioSessionTimer();
    startBgKeepalive(false);
    if (!state.ttsPlayingMsgId) {
      scheduleSilentPrimeSafetyCheck(4000);
    }
  }

  function clearBgPrime() {
    bgAutoPrimeActive = false;
    if (!state.ttsPlayingMsgId && !activeStreamSession) {
      stopBgKeepalive();
    }
  }

  function stopUiChime(restoreSession = false) {
    const wasActive = uiChimeActive;
    uiChimeToken += 1;
    uiChimeActive = false;
    if (uiChimeTimer) {
      clearTimeout(uiChimeTimer);
      uiChimeTimer = null;
    }
    const resolver = uiChimeResolve;
    uiChimeResolve = null;
    if (wasActive && !state.ttsPlayingMsgId) {
      ttsAudio.onended = null;
      ttsAudio.onerror = null;
      ttsAudio.onloadedmetadata = null;
      ttsAudio.onplaying = null;
      if (!ttsAudio.paused) {
        pauseTtsAudioInternally();
      }
      if (restoreSession && state.micState === 'idle' && !state.micStarting && !bgKeepaliveActive) {
        setAudioSessionType('ambient');
      }
    }
    if (resolver) {
      try { resolver(false); } catch (_) {}
    }
  }

  // Play short UI chime on the already gesture-unlocked primary ttsAudio with forced 'playback' audioSession
  function playUiChime(url, opts = null) {
    if (!url || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
      return Promise.resolve(false);
    }
    if (state.ttsPlayingMsgId) {
      return Promise.resolve(false);
    }
    const o = opts && typeof opts === 'object' ? opts : {};
    const timeoutMs = Math.max(320, Math.min(1500, Number(o.timeoutMs) || 1050));
    const tailMs = Math.max(0, Math.min(200, Number(o.tailMs) || 65));
    const restoreSession = o.restoreSession !== false;

    uiChimeUrls.add(url);
    stopUiChime(false);
    cancelPendingAudioSessionTimer();
    audioSessionEverActivated = true;
    setAudioSessionType(TTS_ACTIVE_AUDIO_SESSION);

    const myToken = ++uiChimeToken;
    uiChimeActive = true;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (uiChimeToken === myToken) {
          uiChimeActive = false;
          uiChimeResolve = null;
          if (uiChimeTimer) {
            clearTimeout(uiChimeTimer);
            uiChimeTimer = null;
          }
          if (!state.ttsPlayingMsgId) {
            ttsAudio.onended = null;
            ttsAudio.onerror = null;
            ttsAudio.onloadedmetadata = null;
            ttsAudio.onplaying = null;
            if (restoreSession && state.micState === 'idle' && !state.micStarting && !bgKeepaliveActive) {
              setAudioSessionType('ambient');
            }
          }
        }
        resolve(Boolean(ok));
      };
      uiChimeResolve = finish;

      try {
        if (!ttsAudio.paused) {
          pauseTtsAudioInternally();
        }
        ttsAudio.loop = false;
        try { ttsAudio.removeAttribute('loop'); } catch (_) {}
        ttsAudio.volume = 1.0;
        applyAudioRateSafely(ttsAudio, 1.0);
        markInternalAudioTransition(420);
        ttsAudio.onloadedmetadata = null;
        ttsAudio.onplaying = () => {
          if (settled || uiChimeToken !== myToken) return;
          const durMs = (Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0)
            ? Math.round(ttsAudio.duration * 1000)
            : 320;
          if (uiChimeTimer) clearTimeout(uiChimeTimer);
          uiChimeTimer = setTimeout(() => finish(true), Math.max(480, durMs + tailMs + 220));
        };
        ttsAudio.onended = () => {
          if (uiChimeToken !== myToken) return;
          if (tailMs > 0) {
            if (uiChimeTimer) clearTimeout(uiChimeTimer);
            uiChimeTimer = setTimeout(() => finish(true), tailMs);
          } else {
            finish(true);
          }
        };
        ttsAudio.onerror = () => {
          if (uiChimeToken !== myToken) return;
          finish(false);
        };
        if (ttsAudio.src !== url) {
          ttsAudio.src = url;
        }
        try { ttsAudio.currentTime = 0; } catch (_) {}
        uiChimeTimer = setTimeout(() => finish(true), timeoutMs);

        let retried = false;
        const attempt = () => {
          if (settled || uiChimeToken !== myToken || state.ttsPlayingMsgId) {
            finish(false);
            return;
          }
          const p = ttsAudio.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              ttsAudioUnlockedByGesture = true;
            }).catch(() => {
              if (settled || uiChimeToken !== myToken || state.ttsPlayingMsgId) {
                finish(false);
                return;
              }
              if (!retried) {
                retried = true;
                setAudioSessionType(TTS_ACTIVE_AUDIO_SESSION, true);
                setTimeout(attempt, 75);
              } else {
                finish(false);
              }
            });
          } else {
            ttsAudioUnlockedByGesture = true;
          }
        };
        attempt();
      } catch (_) {
        finish(false);
      }
    });
  }

  function detachAndUnloadTtsAudio(keepBgAlive = false) {
    stopUiChime(false);
    ttsAudioBoundChunkIndex = -1;
    ttsAudioBoundUrl = '';
    activePlaybackEnvelope = null;
    if (!keepBgAlive) {
      stopBgKeepalive();
    }
    try {
      ttsAudio.loop = false;
      ttsAudio.removeAttribute('loop');
    } catch (_) {}
    ttsAudio.onended = null;
    ttsAudio.onerror = null;
    ttsAudio.onloadedmetadata = null;
    ttsAudio.onplaying = null;
    const hasLoadedSource = Boolean(ttsAudio.getAttribute('src') || ttsAudio.src || !ttsAudio.paused);
    if (hasLoadedSource) {
      pauseTtsAudioInternally();
      try { ttsAudio.removeAttribute('src'); } catch (_) {}
      try { ttsAudio.load(); } catch (_) {}
    }
    applyAudioRateSafely(ttsAudio, 1.0);
    revokeActiveTtsBlobUrl(0, true);
  }

  function releaseAudioSessionToIdle(skipSessionChange = false) {
    cancelPendingAudioSessionTimer();
    closeDecodeAudioContext();
    if (!state.ttsPlayingMsgId) {
      syncMediaSession('none');
    }
    if (
      !skipSessionChange &&
      audioSessionEverActivated &&
      state.micState === 'idle' &&
      !state.micStarting &&
      !isAudioSessionExternallyInterrupted()
    ) {
      setAudioSessionType('ambient');
    }
  }

  function releaseIdleAudioOnLifecycle(opts = null) {
    const isBackground = Boolean(
      (opts && opts.background) ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    );

    if (state.micState !== 'idle' || state.micStarting) {
      // Never kill background Auto-TTS keepalive while STT transcription is completing in background
      if (isBackground && isAwaitingBackgroundAutoTts() && !state.mediaStream && !(APP.stt && APP.stt.hasActiveStreams && APP.stt.hasActiveStreams())) {
        startBgKeepalive(false);
      }
      return;
    }

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      // Never disturb active TTS when switching away from the app so iOS keeps background audio alive
      if (isBackground) {
        if (!bgKeepaliveActive || bgKeepaliveAudio.paused) {
          startBgKeepalive(false);
        }
        trimIdleTtsMemory({ preserveCurrent: true, aggressive: true });
        return;
      }

      // Returning to foreground: recover missed EOF or reflect genuine external pause
      if (
        realAudioHasStartedPlaying &&
        ttsAudio.paused &&
        !state.ttsRepatching &&
        !isWithinInternalPauseGuard() &&
        ttsAudio.src &&
        !isSilentAudioSrc(ttsAudio.src)
      ) {
        if (isTtsAudioAtEnd()) {
          if (typeof activeChunkOnEnded === 'function') {
            activeChunkOnEnded();
          }
        } else {
          pauseActivePlayback();
        }
      }
      return;
    }

    // Preserve keepalive bridge while STT auto-send / LLM generation is pending Auto-TTS or foreground Hands-Free headset listen
    if (isAwaitingBackgroundAutoTts() || (!isBackground && isHandsFreeForegroundHeadsetArmed())) {
      if (isBackground) startBgKeepalive(false);
      return;
    }

    if (state.ttsPlayingMsgId && state.ttsPaused) {
      if (state.handsFree) {
        if (ttsAudio.src) {
          if (Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0) {
            state.ttsPausedTime = ttsAudio.currentTime;
          }
          if (Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
            state.ttsPausedDuration = ttsAudio.duration;
          }
          state.ttsPitchChangedWhilePaused = true;
          detachAndUnloadTtsAudio(true);
        }
        if (!bgKeepaliveActive || bgKeepaliveAudio.paused) {
          startBgKeepalive(false);
        }
        if (isBackground) trimIdleTtsMemory(true);
        return;
      }
      if (ttsAudio.src || bgKeepaliveActive) {
        if (Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0) {
          state.ttsPausedTime = ttsAudio.currentTime;
        }
        if (Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
          state.ttsPausedDuration = ttsAudio.duration;
        }
        state.ttsPitchChangedWhilePaused = true;
        detachAndUnloadTtsAudio();
      }
      if (isBackground) trimIdleTtsMemory(true);
      releaseAudioSessionToIdle();
      return;
    }

    if (ttsAudio.src || state.ttsActiveBlobUrl || bgKeepaliveActive || !bgKeepaliveAudio.paused) {
      detachAndUnloadTtsAudio();
    }
    if (isBackground) trimIdleTtsMemory(false);
    releaseAudioSessionToIdle();
  }

  function isHandsFreeForegroundHeadsetArmed() {
    const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const isMsBind = (v) => Boolean(v && v !== 'off' && !String(v).startsWith('key:'));
    return Boolean(
      state.handsFree &&
      isVisible &&
      (isMsBind(state.handsFreeButton) || isMsBind(state.handsFreeSecondaryButton))
    );
  }

  function scheduleSilentPrimeSafetyCheck(delayMs = 4000) {
    clearSilentPrimeSafetyTimer();
    silentPrimeSafetyTimer = setTimeout(() => {
      silentPrimeSafetyTimer = null;
      if (state.ttsPlayingMsgId || activeStreamSession) {
        return;
      }
      if (state.micState === 'recording' || state.micStarting) {
        scheduleSilentPrimeSafetyCheck(4000);
        return;
      }
      const awaitingSttAutoSend = Boolean(
        state.micState === 'transcribing' &&
        state.autoSendAfterTranscribe &&
        state.autoTts
      );
      const awaitingLlmStream = Boolean(state.generatingMsgId && state.autoTts);
      if (awaitingSttAutoSend || awaitingLlmStream || isHandsFreeForegroundHeadsetArmed() || uiChimeActive) {
        scheduleSilentPrimeSafetyCheck(4000);
        return;
      }
      bgAutoPrimeActive = false;
      detachAndUnloadTtsAudio();
      releaseAudioSessionToIdle();
    }, delayMs);
  }

  // Must be called synchronously inside a user tap handler on iOS Safari
  function unlockAudioSyncInUserGesture(forceSilentPrime = false, opts = null) {
    clearSilentPrimeSafetyTimer();
    const skipSessionChange = Boolean(opts && opts.skipSessionChange);
    if (state.micState === 'idle' && !state.micStarting && ((APP.stt && APP.stt.hasActiveStreams()) || state.mediaStream)) {
      if (APP.stt) APP.stt.releaseStreams(false);
    }

    const micStillLive = Boolean(
      skipSessionChange ||
      state.micState !== 'idle' ||
      state.micStarting ||
      state.mediaStream ||
      (APP.stt && typeof APP.stt.hasActiveStreams === 'function' && APP.stt.hasActiveStreams())
    );
    if (!micStillLive) {
      cancelPendingAudioSessionTimer();
      closeDecodeAudioContext();
    }

    if (forceSilentPrime || !state.ttsPlayingMsgId) {
      if (forceSilentPrime && state.autoTts && !state.ttsPlayingMsgId) {
        bgAutoPrimeActive = true;
      }

      // Bless dedicated keepalive once inside user gesture without looping A2DP audio over a live/opening mic
      if (micStillLive) {
        primeBgKeepaliveSyncForMic();
      } else {
        startBgKeepalive(false);
      }

      // Also bless primary ttsAudio once inside user gesture without disrupting active real speech or an opening mic
      const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const ttsIsIdle = !uiChimeActive && (!state.ttsPlayingMsgId || state.ttsPaused || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src));
      if (ttsIsIdle && (!ttsAudioUnlockedByGesture || (!isHidden && !micStillLive))) {
        try {
          ttsAudio.onended = null;
          ttsAudio.onerror = null;
          ttsAudio.onloadedmetadata = null;
          ttsAudio.onplaying = null;
          markInternalAudioTransition(320);
          ttsAudio.loop = false;
          try { ttsAudio.removeAttribute('loop'); } catch (_) {}
          ttsAudio.src = SILENT_WAV_URL;
          applyAudioRateSafely(ttsAudio, 1.0);
          const p = ttsAudio.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              ttsAudioUnlockedByGesture = true;
            }).catch(() => {});
          } else {
            ttsAudioUnlockedByGesture = true;
          }
        } catch (_) {}
      }

      if (!state.ttsPlayingMsgId) {
        scheduleSilentPrimeSafetyCheck(4000);
      }
    }
  }

  /* =========================================================================
     VOICE CATALOGS & MODEL METADATA DISCOVERY
     ========================================================================= */
  function getVoicesForTtsModel(ttsId) {
    if (ttsId === 'elevenlabs-byok') {
      return state.elevenByokVoices && state.elevenByokVoices.length > 0
        ? state.elevenByokVoices
        : ELEVENLABS_BYOK_FALLBACK_VOICES;
    }

    const dynamic = state.ttsVoicesByModel && state.ttsVoicesByModel[ttsId];
    if (Array.isArray(dynamic) && dynamic.length > 0) {
      return dynamic;
    }

    const prof = getTtsProfile(ttsId);
    if (prof.provider === 'fish' || prof.provider === 'openai_custom') return [];
    if (prof.provider === 'heygen') {
      return HEYGEN_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));
    }
    if (prof.provider === 'mistral') {
      const fb = String(ttsId || '').includes('2603')
        ? MISTRAL_MINI_FALLBACK_VOICES
        : MISTRAL_VOXTRAL3_FALLBACK_VOICES;
      return fb.map((v) => ({ id: v, name: v }));
    }
    if (prof.provider === 'grok') return GROK_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));
    if (prof.provider === 'eleven') return ELEVENLABS_OPENROUTER_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));
    return GEMINI_VOICES.map((v) => ({ id: v, name: v }));
  }

  function resolveVoiceDisplayName(ttsId, voiceIdOrName) {
    const list = getVoicesForTtsModel(ttsId);
    if (!list.length) {
      const prov = getTtsProfile(ttsId).provider;
      if (prov === 'fish') return 'Default / Custom';
      return String(voiceIdOrName || '').trim() || 'Default';
    }
    const found = list.find((v) => v.id === voiceIdOrName || v.name === voiceIdOrName);
    if (found) return found.name;
    return voiceIdOrName || list[0].name;
  }

  function resolveVoiceApiId(ttsId, voiceIdOrName) {
    const list = getVoicesForTtsModel(ttsId);
    if (!list.length) {
      const prov = getTtsProfile(ttsId).provider;
      return prov === 'fish' ? '' : String(voiceIdOrName || '').trim();
    }
    const found = list.find((v) => v.id === voiceIdOrName || v.name === voiceIdOrName);
    if (found) return found.id;
    return list[0].id;
  }

  function ensureValidVoiceForCurrentTts() {
    const list = getVoicesForTtsModel(state.ttsId);
    if (!list || list.length === 0) return;
    const cur = state.voiceDraft.voice;
    const match = list.find((v) => v.id === cur || v.name === cur);
    state.voiceDraft.voice = match ? match.id : list[0].id;
  }

  function normalizeVoiceList(rawVoices) {
    if (!Array.isArray(rawVoices)) return [];
    const out = [];
    const seen = new Set();
    rawVoices.forEach((v) => {
      if (!v) return;
      let id = '';
      let name = '';
      if (typeof v === 'string') {
        id = v.trim();
        name = id;
      } else if (typeof v === 'object') {
        id = String(v.id || v.voice_id || v.slug || v.name || '').trim();
        name = String(v.name || v.label || id).trim();
      }
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({ id, name });
    });
    return out;
  }

  const TTS_FORMAT_PRIORITY = ['wav', 'mp3', 'pcm', 'ogg', 'opus', 'aac', 'flac'];

  function normalizeTtsFormatList(rawFormats) {
    if (!Array.isArray(rawFormats)) return [];
    const out = [];
    const seen = new Set();
    rawFormats.forEach((f) => {
      let val = '';
      if (typeof f === 'string') val = f;
      else if (f && typeof f === 'object') val = f.id || f.format || f.name || '';
      val = String(val || '').toLowerCase().trim().replace(/^audio\//, '');
      if (val === 'mpeg') val = 'mp3';
      if (!val || seen.has(val)) return;
      seen.add(val);
      out.push(val);
    });
    return out;
  }

  function resolvePreferredTtsFormat(ttsId) {
    const prof = getTtsProfile(ttsId);
    // Fish Audio: never stick to stale 'pcm' overrides from older builds (prevents sample-rate chipmunk bug)
    if (prof.provider === 'fish') {
      if (state.ttsFormatOverrides && Object.prototype.hasOwnProperty.call(state.ttsFormatOverrides, ttsId)) {
        delete state.ttsFormatOverrides[ttsId];
        idbPut('kv', { key: 'ttsFormatOverrides', value: state.ttsFormatOverrides });
      }
      return 'mp3';
    }
    if (state.ttsFormatOverrides && Object.prototype.hasOwnProperty.call(state.ttsFormatOverrides, ttsId)) {
      return state.ttsFormatOverrides[ttsId];
    }
    // OpenRouter: HeyGen is strictly 44.1 kHz mono PCM only; Gemini TTS prefers WAV
    if (prof.provider === 'heygen') return 'pcm';
    if (prof.provider === 'gemini') return 'wav';
    const advertised = state.ttsFormatsByModel && state.ttsFormatsByModel[ttsId];
    if (Array.isArray(advertised) && advertised.length > 0) {
      if (advertised.includes(prof.format)) return prof.format;
      for (let i = 0; i < TTS_FORMAT_PRIORITY.length; i++) {
        const cand = TTS_FORMAT_PRIORITY[i];
        if (cand === 'wav' && prof.provider !== 'gemini') continue;
        if (advertised.includes(cand)) return cand;
      }
      return advertised[0];
    }
    return prof.format || 'mp3';
  }

  function saveTtsFormatOverride(ttsId, fmt) {
    if (!ttsId) return;
    const p = getTtsProfile(ttsId).provider;
    if (p === 'fish' || p === 'heygen') return;
    state.ttsFormatOverrides[ttsId] = fmt;
    idbPut('kv', { key: 'ttsFormatOverrides', value: state.ttsFormatOverrides });
  }

  async function fetchOpenRouterTtsModels() {
    const headers = { Accept: 'application/json' };
    const mainOr = typeof sanitizeApiKey === 'function'
      ? sanitizeApiKey(state.apiKeys.openrouter || '')
      : (state.apiKeys.openrouter || '').trim();
    const orFallback = !mainOr && typeof findGlobalKeyForProvider === 'function'
      ? findGlobalKeyForProvider('openrouter')
      : null;
    const key = mainOr || (orFallback && orFallback.apiKey) || '';
    if (key) headers.Authorization = `Bearer ${key}`;

    try {
      const resp = await fetch(`${OPENROUTER_API_BASE}/audio/speech/models`, {
        method: 'GET',
        headers
      });
      if (!resp.ok) return;
      const json = await resp.json();
      const list = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
      if (!list.length) return;

      const updatedVoices = Object.assign({}, state.ttsVoicesByModel);
      const updatedFormats = Object.assign({}, state.ttsFormatsByModel);

      const extractEnumList = (node) => {
        if (!node) return [];
        if (Array.isArray(node)) return node;
        if (typeof node === 'object') {
          if (Array.isArray(node.values)) return node.values;
          if (Array.isArray(node.enum)) return node.enum;
          if (Array.isArray(node.options)) return node.options;
        }
        return [];
      };

      const collectRawFromObj = (obj, voiceAcc, fmtAcc) => {
        if (!obj || typeof obj !== 'object') return;
        const vCandidates = [
          obj.voices,
          obj.supported_voices,
          obj.voice,
          obj.parameters && obj.parameters.voice,
          obj.speech_output_parameters && obj.speech_output_parameters.voice,
          obj.output && obj.output.voice,
          obj.architecture && obj.architecture.voices
        ];
        vCandidates.forEach((c) => {
          const arr = extractEnumList(c);
          if (arr.length > 0) voiceAcc.push(...arr);
        });

        const fCandidates = [
          obj.supported_formats,
          obj.output_formats,
          obj.response_formats,
          obj.response_format,
          obj.audio_formats,
          obj.formats,
          obj.parameters && obj.parameters.response_format,
          obj.speech_output_parameters && obj.speech_output_parameters.response_format,
          obj.output && obj.output.response_format,
          obj.architecture && obj.architecture.output_formats,
          obj.architecture && obj.architecture.supported_formats
        ];
        fCandidates.forEach((c) => {
          const arr = extractEnumList(c);
          if (arr.length > 0) fmtAcc.push(...arr);
        });
      };

      list.forEach((item) => {
        if (!item || !item.id) return;
        const rawV = [];
        const rawF = [];
        collectRawFromObj(item, rawV, rawF);
        if (Array.isArray(item.endpoints)) {
          item.endpoints.forEach((ep) => collectRawFromObj(ep, rawV, rawF));
        }
        const voices = normalizeVoiceList(rawV);
        if (voices.length > 0) updatedVoices[item.id] = voices;
        const formats = normalizeTtsFormatList(rawF);
        if (formats.length > 0) updatedFormats[item.id] = formats;
      });

      state.ttsVoicesByModel = updatedVoices;
      state.ttsFormatsByModel = updatedFormats;
      idbPut('kv', { key: 'cachedTtsVoices', value: updatedVoices });
      idbPut('kv', { key: 'cachedTtsFormats', value: updatedFormats });
      ensureValidVoiceForCurrentTts();
      if (APP.ui) APP.ui.syncAudioPanel();
    } catch (_) {}
  }

  async function fetchElevenLabsByokVoices() {
    const globalEl = typeof findGlobalKeyForProvider === 'function' ? findGlobalKeyForProvider('elevenlabs') : null;
    const rawElKey = (globalEl && globalEl.apiKey) || (state.apiKeys.elevenlabs || '');
    const elKey = typeof sanitizeApiKey === 'function' ? sanitizeApiKey(rawElKey) : String(rawElKey || '').trim();
    const elBase = ((globalEl && globalEl.url) || 'https://api.elevenlabs.io/v1').replace(/\/+$/, '');
    if (!elKey) {
      state.elevenByokVoices = ELEVENLABS_BYOK_FALLBACK_VOICES.slice();
      return;
    }
    try {
      const resp = await fetch(`${elBase}/voices`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'xi-api-key': elKey
        }
      });
      if (!resp.ok) return;
      const json = await resp.json();
      const voices = normalizeVoiceList(json && json.voices);
      if (voices.length > 0) {
        state.elevenByokVoices = voices;
        idbPut('kv', { key: 'cachedElevenVoices', value: voices });
        if (state.ttsId === 'elevenlabs-byok') {
          ensureValidVoiceForCurrentTts();
          if (APP.ui) APP.ui.syncAudioPanel();
        }
      }
    } catch (_) {}
  }

  const selfHostTtsVoicesCache = new Map();

  function getSelfHostVoicesCacheKey(rawUrl) {
    return normalizeEndpointUrl(String(rawUrl || ''), { ensureV1: true }).toLowerCase();
  }

  function getSelfHostTtsVoices(rawUrl) {
    const key = getSelfHostVoicesCacheKey(rawUrl);
    if (!key) return [];
    return selfHostTtsVoicesCache.get(key) || [];
  }

  async function fetchSelfHostTtsVoices(rawUrl, apiKey = '', opts = null) {
    const showFeedback = Boolean(opts && opts.showFeedback);
    const base = normalizeEndpointUrl(String(rawUrl || ''), { ensureV1: true });
    if (!base || !/^https?:\/\//i.test(base)) {
      if (showFeedback) showToast('Enter a valid Base URL first');
      return [];
    }
    if (/^http:\/\//i.test(base) && typeof window !== 'undefined' && window.location && window.location.protocol === 'https:') {
      if (showFeedback) showToast('Blocked by Mixed Content — use https:// for Self-Host TTS');
      return [];
    }
    const headers = { Accept: 'application/json' };
    const cleanKey = typeof sanitizeApiKey === 'function' ? sanitizeApiKey(apiKey || '') : String(apiKey || '').trim();
    if (cleanKey) headers.Authorization = `Bearer ${cleanKey}`;

    let authStatus = 0;
    const candidates = [`${base}/audio/voices`, `${base}/voices`];
    for (let i = 0; i < candidates.length; i++) {
      try {
        const resp = await fetch(candidates[i], { method: 'GET', headers });
        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403) authStatus = resp.status;
          continue;
        }
        const json = await resp.json();
        const rawList = Array.isArray(json)
          ? json
          : (Array.isArray(json && json.voices)
            ? json.voices
            : (Array.isArray(json && json.data) ? json.data : []));
        const voices = normalizeVoiceList(rawList);
        if (voices.length > 0) {
          selfHostTtsVoicesCache.set(base.toLowerCase(), voices);
          if (showFeedback) showToast(`Loaded ${voices.length} voices`);
          return voices;
        }
      } catch (_) {}
    }
    if (showFeedback) {
      showToast(authStatus ? `Self-Host TTS unauthorized (${authStatus}) — check API Key` : 'No voice list returned — enter Voice ID manually');
    }
    return [];
  }

  /* =========================================================================
     LAYER 2: STRICT CANONICAL 16-BIT PCM WAV NORMALIZER (ALL PROVIDERS)
     ========================================================================= */
  function readFourCC(view, off) {
    return String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3)
    );
  }

  function parseWavHeaderMetadata(arrayBuf) {
    if (!arrayBuf || arrayBuf.byteLength < 44) return null;
    const view = new DataView(arrayBuf);
    if (readFourCC(view, 0) !== 'RIFF' || readFourCC(view, 8) !== 'WAVE') return null;

    let fmt = null;
    let dataOffset = -1;
    let dataSize = 0;
    let offset = 12;

    while (offset + 8 <= arrayBuf.byteLength) {
      const chunkId = readFourCC(view, offset);
      const chunkSize = view.getUint32(offset + 4, true);
      if (chunkId === 'fmt ' && offset + 8 + 16 <= arrayBuf.byteLength) {
        const fmtStart = offset + 8;
        const audioFormat = view.getUint16(fmtStart, true);
        const numChannels = view.getUint16(fmtStart + 2, true);
        const sampleRate = view.getUint32(fmtStart + 4, true);
        const blockAlign = view.getUint16(fmtStart + 12, true);
        const bitsPerSample = view.getUint16(fmtStart + 14, true);
        if ((audioFormat === 1 || audioFormat === 3) && sampleRate > 0 && blockAlign > 0) {
          fmt = {
            sampleRateOffset: fmtStart + 4,
            byteRateOffset: fmtStart + 8,
            origSampleRate: sampleRate,
            blockAlign,
            numChannels,
            bitsPerSample
          };
        }
      } else if (chunkId === 'data') {
        dataOffset = offset;
        dataSize = chunkSize;
        break;
      }
      if (chunkSize === 0xFFFFFFFF || offset + 8 + chunkSize > arrayBuf.byteLength) break;
      offset += 8 + chunkSize + (chunkSize % 2);
    }

    if (!fmt) return null;
    return Object.assign(fmt, { dataOffset, dataSize });
  }

  // Repairs streaming WAV files (e.g. Fish Audio / chunked encoders) with 0 or 0xFFFFFFFF sizes
  function repairStreamingWavBuffer(arrayBuf, meta) {
    const view = new DataView(arrayBuf);
    const riffSize = view.getUint32(4, true);
    const expectedRiff = Math.max(36, arrayBuf.byteLength - 8);
    const actualDataBytes = meta.dataOffset >= 0
      ? Math.max(0, arrayBuf.byteLength - (meta.dataOffset + 8))
      : Math.max(0, arrayBuf.byteLength - 44);

    const needsRiffFix = riffSize === 0 || riffSize === 0xFFFFFFFF || riffSize > expectedRiff;
    const needsDataFix = meta.dataOffset >= 0 && (meta.dataSize === 0 || meta.dataSize === 0xFFFFFFFF || meta.dataSize > actualDataBytes);

    if (!needsRiffFix && !needsDataFix) return arrayBuf;

    const fixed = arrayBuf.slice(0);
    const fv = new DataView(fixed);
    if (needsRiffFix) fv.setUint32(4, expectedRiff, true);
    if (needsDataFix) fv.setUint32(meta.dataOffset + 4, actualDataBytes, true);
    return fixed;
  }

  function wrapPcm16ToWav(pcmBytes, sampleRate = 24000, numChannels = 1) {
    const bitsPerSample = 16;
    const blockAlign = numChannels * (bitsPerSample / 8);
    const byteRate = sampleRate * blockAlign;
    const dataSize = pcmBytes.byteLength - (pcmBytes.byteLength % blockAlign);
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    new Uint8Array(wavBuf, 44).set(new Uint8Array(pcmBytes, 0, dataSize));
    return wavBuf;
  }

  function encodeFloatMonoToWav(samples, sampleRate) {
    const numFrames = samples.length;
    const dataSize = numFrames * 2;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    let pos = 44;
    for (let i = 0; i < numFrames; i++) {
      const s = Math.max(-1, Math.min(1, samples[i] || 0));
      view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      pos += 2;
    }
    return wavBuf;
  }

  function encodeFloatChannelsToWav(channels, sampleRate) {
    if (!Array.isArray(channels) || channels.length <= 1) {
      return encodeFloatMonoToWav((channels && channels[0]) || new Float32Array(0), sampleRate);
    }
    const chL = channels[0];
    const chR = channels[1] || channels[0];
    const numFrames = Math.min(chL.length, chR.length);
    const numChannels = 2;
    const blockAlign = numChannels * 2;
    const dataSize = numFrames * blockAlign;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    let pos = 44;
    for (let i = 0; i < numFrames; i++) {
      const sL = Math.max(-1, Math.min(1, chL[i] || 0));
      const sR = Math.max(-1, Math.min(1, chR[i] || 0));
      view.setInt16(pos, sL < 0 ? sL * 0x8000 : sL * 0x7fff, true);
      view.setInt16(pos + 2, sR < 0 ? sR * 0x8000 : sR * 0x7fff, true);
      pos += 4;
    }
    return wavBuf;
  }


  const NATIVE_MP3_DECODE_RATE = 44100;

  function looksLikeCompressedAudioBytes(buf) {
    if (!buf || buf.byteLength < 4) return false;
    const b = new Uint8Array(buf, 0, Math.min(12, buf.byteLength));
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return true;
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return true;
    if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return true;
    if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return true;
    return false;
  }

  function encodeAudioBufferToWav(audioBuffer) {
    const numChannels = Math.min(2, audioBuffer.numberOfChannels || 1);
    const sampleRate = audioBuffer.sampleRate || NATIVE_MP3_DECODE_RATE;
    const numFrames = audioBuffer.length;
    const blockAlign = numChannels * 2;
    const dataSize = numFrames * blockAlign;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) channels.push(audioBuffer.getChannelData(ch));

    let pos = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
        view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        pos += 2;
      }
    }
    return wavBuf;
  }

  function raceWithTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
      let done = false;
      const tid = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('Audio processing timeout'));
      }, ms);
      Promise.resolve(promise).then(
        (val) => {
          if (done) return;
          done = true;
          clearTimeout(tid);
          resolve(val);
        },
        (err) => {
          if (done) return;
          done = true;
          clearTimeout(tid);
          reject(err);
        }
      );
    });
  }

  // Decode compressed audio at native 44.1 kHz via OfflineAudioContext (zero live AudioContext, zero 12 kHz low-pass cutoff)
  async function decodeAudioBufferOffline(rawArrayBuf, targetRate = NATIVE_MP3_DECODE_RATE) {
    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (OAC) {
      try {
        const decCtx = new OAC(1, 128, targetRate);
        const decoded = await raceWithTimeout(
          decCtx.decodeAudioData(rawArrayBuf.slice(0)),
          isHidden ? 9000 : 8000
        );
        if (decoded && decoded.length > 0) return decoded;
      } catch (_) {}
    }

    // Never open a live AudioContext while backgrounded on iOS (it suspends and can disrupt AVAudioSession)
    if (isHidden) return null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const ctx = getDecodeAudioContext();
      if (!ctx) return null;
      try {
        return await raceWithTimeout(ctx.decodeAudioData(rawArrayBuf.slice(0)), 6000);
      } catch (_) {
        // retry once on fresh context
      } finally {
        closeDecodeAudioContext();
      }
    }
    return null;
  }

  // Store WAV natively if already WAV/PCM; keep compressed MP3 untouched and lazy-decode at 44.1 kHz ONLY when pitch !== 1.0
  async function ingestToCanonicalWav(rawArrayBuf, contentType = '', fallbackPcmRate = 0) {
    const existingMeta = parseWavHeaderMetadata(rawArrayBuf);
    if (existingMeta) {
      const repaired = repairStreamingWavBuffer(rawArrayBuf, existingMeta);
      const cleanMeta = parseWavHeaderMetadata(repaired) || existingMeta;
      return Object.assign({ originalWav: repaired, isPatchableWav: true, mimeType: 'audio/wav' }, cleanMeta);
    }

    if (
      fallbackPcmRate > 0 &&
      !looksLikeCompressedAudioBytes(rawArrayBuf) &&
      (!contentType || contentType.includes('pcm') || contentType.includes('l16') || contentType.includes('raw') || contentType.includes('octet-stream'))
    ) {
      const wrapped = wrapPcm16ToWav(rawArrayBuf, fallbackPcmRate, 1);
      const meta = parseWavHeaderMetadata(wrapped);
      if (meta) {
        return Object.assign({ originalWav: wrapped, isPatchableWav: true, mimeType: 'audio/wav' }, meta);
      }
    }

    // Keep pristine compressed MP3/OGG bytes untouched (full 44.1 kHz timbre, zero resampling)
    return {
      originalWav: rawArrayBuf,
      isPatchableWav: false,
      mimeType: contentType && contentType.startsWith('audio/') ? contentType.split(';')[0] : 'audio/mpeg',
      origSampleRate: fallbackPcmRate || NATIVE_MP3_DECODE_RATE,
      blockAlign: 2,
      sampleRateOffset: 24,
      byteRateOffset: 28,
      decodedWav: null,
      decodedMeta: null
    };
  }

  async function ensurePatchableWav(canonical) {
    if (!canonical) return null;
    if (canonical.isPatchableWav) {
      return {
        wavBuf: canonical.originalWav,
        origSampleRate: canonical.origSampleRate,
        blockAlign: canonical.blockAlign,
        sampleRateOffset: canonical.sampleRateOffset,
        byteRateOffset: canonical.byteRateOffset
      };
    }
    if (canonical.decodedWav && canonical.decodedMeta) {
      return {
        wavBuf: canonical.decodedWav,
        origSampleRate: canonical.decodedMeta.origSampleRate,
        blockAlign: canonical.decodedMeta.blockAlign,
        sampleRateOffset: canonical.decodedMeta.sampleRateOffset,
        byteRateOffset: canonical.decodedMeta.byteRateOffset
      };
    }
    const decoded = await decodeAudioBufferOffline(canonical.originalWav, NATIVE_MP3_DECODE_RATE);
    if (!decoded) return null;
    const wavBuf = encodeAudioBufferToWav(decoded);
    const meta = parseWavHeaderMetadata(wavBuf);
    if (!meta) return null;
    canonical.decodedWav = wavBuf;
    canonical.decodedMeta = meta;
    return {
      wavBuf,
      origSampleRate: meta.origSampleRate,
      blockAlign: meta.blockAlign,
      sampleRateOffset: meta.sampleRateOffset,
      byteRateOffset: meta.byteRateOffset
    };
  }

  /* =========================================================================
     LAYER 3: OFFLINE 44.1 kHz STUDIO PREAMP DSP & WAV PITCH PATCH
     ========================================================================= */
  const dspRoomIrCache = new Map();
  const dspShaperCurveCache = new Map();
  let dspRenderQueueTail = Promise.resolve();

  function runSerializedDspTask(taskFn) {
    const next = dspRenderQueueTail.then(taskFn, taskFn);
    dspRenderQueueTail = next.then(() => {}, () => {});
    return next;
  }

  function safeClampEqDb(v) {
    if (typeof clampDspEqDb === 'function') return clampDspEqDb(v, 0);
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(Math.max(-6, Math.min(6, n)) * 2) / 2;
  }

  function safeNormPreset(raw, legacyComms) {
    if (typeof normalizeDspPreset === 'function') {
      const p = normalizeDspPreset(raw, '');
      if (p) return p;
      return legacyComms ? 'lofi' : 'studio';
    }
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'asmr' || s === 'room' || s === 'lofi' || s === 'studio') return s;
    if (s === 'comms' || legacyComms) return 'lofi';
    return 'studio';
  }

  function getCurrentTtsDspOptions(pitchOverride, draftOverride = null) {
    const d = (draftOverride && typeof draftOverride === 'object') ? draftOverride : (state.voiceDraft || {});
    const dspFilter = Boolean(d.dspFilter);
    const preset = dspFilter ? safeNormPreset(d.dspPreset, Boolean(d.dspComms)) : 'studio';
    const weightPct = dspFilter ? clampDspMacroPercent(d.dspWeight, 56) : 0;
    const presencePct = dspFilter ? clampDspMacroPercent(d.dspPresence, 54) : 0;
    const spacePct = dspFilter ? clampDspMacroPercent(d.dspSpace, 0) : 0;
    const deEssPct = dspFilter ? clampDspMacroPercent(d.dspDeEss, 36) : 0;
    const breathPct = dspFilter ? clampDspMacroPercent(d.dspBreath, 0) : 0;
    const eqBody = dspFilter ? safeClampEqDb(d.dspEqBody) : 0;
    const eqMud = dspFilter ? safeClampEqDb(d.dspEqMud) : 0;
    const eqFocus = dspFilter ? safeClampEqDb(d.dspEqFocus) : 0;
    const eqAir = dspFilter ? safeClampEqDb(d.dspEqAir) : 0;
    const rawPitch = pitchOverride !== undefined ? pitchOverride : d.pitch;
    const safePitch = Math.round(Math.max(0.75, Math.min(1.25, Number(rawPitch) || 1.0)) * 100) / 100;
    return {
      dspFilter,
      preset,
      weightPct,
      presencePct,
      spacePct,
      deEssPct,
      breathPct,
      eqBody,
      eqMud,
      eqFocus,
      eqAir,
      weight: weightPct / 100,
      presence: presencePct / 100,
      space: spacePct / 100,
      deEss: deEssPct / 100,
      breath: breathPct / 100,
      pitch: safePitch,
      key: `dsp=${dspFilter ? 1 : 0}|m=${preset}|w=${weightPct}|pr=${presencePct}|sp=${spacePct}|de=${deEssPct}|br=${breathPct}|eq=${eqBody},${eqMud},${eqFocus},${eqAir}|p=${safePitch.toFixed(2)}`
    };
  }

  // Pre-compressor voice cleaner:
  // PASS 1: Pause-Bounded Positive Breath Suppressor (runs BEFORE De-Esser on raw un-notched sibilant spectrum)
  // PASS 2: Ratio-triggered dynamic split-band De-Esser (unity-peak BPF subtraction)
  function applyPreCompVoiceClean(monoSamples, sampleRate, safePitch, deEssAmt, breathAmt) {
    if (!monoSamples || monoSamples.length < 64) return monoSamples;
    const deOn = deEssAmt > 0.005;
    const brOn = breathAmt > 0.005;
    if (!deOn && !brOn) return monoSamples;

    const n = monoSamples.length;
    const fs = Math.max(8000, Number(sampleRate) || NATIVE_MP3_DECODE_RATE);
    const pitch = Math.max(0.75, Math.min(1.25, Number(safePitch) || 1.0));

    // PASS 1: Pause-Bounded Positive Breath Suppressor (default = UNTOUCHED)
    // Runs before De-Esser so sibilants/affricates (-ts, -ks, s, sh) keep their raw 5-9 kHz spectrum.
    // Protects trailing consonants, stop-closure releases (-t/-k/-p/-ts/-ks like "minutes"/"megabits"),
    // vocal fry, word-initial consonants, short bursts, and whispered chunks.
    if (brOn) {
      const hop = Math.max(80, Math.round(fs * 0.010));
      const numFrames = Math.ceil(n / hop);
      const dec = Math.max(1, Math.round(fs / 3200));
      const decFs = fs / dec;
      const decLen = Math.ceil(n / dec);
      const minLag = Math.max(4, Math.floor(decFs / 360));
      const maxLag = Math.max(minLag + 4, Math.ceil(decFs / 52));
      const corrWin = Math.max(48, Math.round(decFs * 0.026));

      if (numFrames >= 18 && decLen >= corrWin + minLag + 2) {
        const decSig = new Float32Array(decLen);
        const prefSum = new Float64Array(decLen + 1);
        const prefSq = new Float64Array(decLen + 1);

        const frameRms = new Float32Array(numFrames);
        const frameLow = new Float32Array(numFrames);
        const frameMid = new Float32Array(numFrames);
        const frameSib = new Float32Array(numFrames);
        const frameZcr = new Float32Array(numFrames);
        const frameNacf = new Float32Array(numFrames);

        // Unity-gain 1-pole band splitters (exact 0 dB passband at both 24 kHz and 44.1 kHz)
        const hp55A = Math.exp((-2 * Math.PI * 55) / fs);
        const hp55G = 0.5 * (1 + hp55A);
        const lp750B = 1 - Math.exp((-2 * Math.PI * 750) / fs);
        const hp750A = Math.exp((-2 * Math.PI * 750) / fs);
        const hp750G = 0.5 * (1 + hp750A);
        const lp3600B = 1 - Math.exp((-2 * Math.PI * 3600) / fs);
        const hp4400A = Math.exp((-2 * Math.PI * 4400) / fs);
        const hp4400G = 0.5 * (1 + hp4400A);

        let hp55Y = 0;
        let hp55X = 0;
        let l1 = 0;
        let l2 = 0;
        let hp750Y = 0;
        let hp750X = 0;
        let midY = 0;
        let sibY = 0;
        let sibX = 0;

        let acc = 0;
        let accCnt = 0;
        let dIdx = 0;
        const invDec = 1 / dec;

        let fIdx = 0;
        let fEnd = Math.min(n, hop);
        let fSq = 0;
        let fLsq = 0;
        let fMsq = 0;
        let fSsq = 0;
        let fZc = 0;
        let fCnt = 0;
        let prevPos = monoSamples[0] >= 0;

        for (let i = 0; i < n; i++) {
          const x = monoSamples[i];
          hp55Y = hp55A * hp55Y + hp55G * (x - hp55X);
          hp55X = x;

          l1 += lp750B * (hp55Y - l1);
          l2 += lp750B * (l1 - l2);

          hp750Y = hp750A * hp750Y + hp750G * (hp55Y - hp750X);
          hp750X = hp55Y;
          midY += lp3600B * (hp750Y - midY);

          sibY = hp4400A * sibY + hp4400G * (x - sibX);
          sibX = x;

          acc += l2;
          accCnt += 1;
          if (accCnt === dec) {
            const v = acc * invDec;
            decSig[dIdx] = v;
            prefSum[dIdx + 1] = prefSum[dIdx] + v;
            prefSq[dIdx + 1] = prefSq[dIdx] + v * v;
            dIdx += 1;
            acc = 0;
            accCnt = 0;
          }

          fSq += x * x;
          fLsq += l2 * l2;
          fMsq += midY * midY;
          fSsq += sibY * sibY;
          if (fCnt > 0) {
            const curPos = x >= 0;
            if (curPos !== prevPos) {
              fZc += 1;
              prevPos = curPos;
            }
          } else {
            prevPos = x >= 0;
          }
          fCnt += 1;

          if (i + 1 === fEnd) {
            const invC = 1 / Math.max(1, fCnt);
            frameRms[fIdx] = Math.sqrt(fSq * invC);
            frameLow[fIdx] = Math.sqrt(fLsq * invC);
            frameMid[fIdx] = Math.sqrt(fMsq * invC);
            frameSib[fIdx] = Math.sqrt(fSsq * invC);
            frameZcr[fIdx] = (fZc * 0.5 * fs) * invC;
            fIdx += 1;
            fEnd = Math.min(n, (fIdx + 1) * hop);
            fSq = 0;
            fLsq = 0;
            fMsq = 0;
            fSsq = 0;
            fZc = 0;
            fCnt = 0;
          }
        }
        if (accCnt > 0 && dIdx < decLen) {
          const v = acc / accCnt;
          decSig[dIdx] = v;
          prefSum[dIdx + 1] = prefSum[dIdx] + v;
          prefSq[dIdx + 1] = prefSq[dIdx] + v * v;
          dIdx += 1;
        }
        while (dIdx < decLen) {
          prefSum[dIdx + 1] = prefSum[dIdx];
          prefSq[dIdx + 1] = prefSq[dIdx];
          dIdx += 1;
        }

        const activeRmsList = [];
        for (let f = 0; f < numFrames; f++) {
          if (frameRms[f] > 0.002) activeRmsList.push(frameRms[f]);
        }

        if (activeRmsList.length >= 10) {
          activeRmsList.sort((a, b) => a - b);
          const roughRms = activeRmsList[Math.min(activeRmsList.length - 1, Math.floor(activeRmsList.length * 0.72))];
          if (Number.isFinite(roughRms) && roughRms >= 1e-4) {
            const nacfFloor = Math.max(0.002, roughRms * 0.025);
            const halfCw = corrWin >> 1;
            const invCw = 1 / corrWin;

            const evalLag = (centerD, lag) => {
              const hl = lag >> 1;
              let sA = centerD - halfCw - hl;
              let sB = sA + lag;
              if (sA < 0) {
                sA = 0;
                sB = lag;
              }
              if (sB + corrWin > decLen) {
                sB = decLen - corrWin;
                sA = sB - lag;
                if (sA < 0) return 0;
              }
              const sumA = prefSum[sA + corrWin] - prefSum[sA];
              const sqA = prefSq[sA + corrWin] - prefSq[sA];
              const varA = sqA - (sumA * sumA) * invCw;
              const sumB = prefSum[sB + corrWin] - prefSum[sB];
              const sqB = prefSq[sB + corrWin] - prefSq[sB];
              const varB = sqB - (sumB * sumB) * invCw;
              if (varA <= 1e-11 || varB <= 1e-11) return 0;
              let dot = 0;
              for (let j = 0; j < corrWin; j++) {
                dot += decSig[sA + j] * decSig[sB + j];
              }
              const cov = dot - (sumA * sumB) * invCw;
              return cov / Math.sqrt(varA * varB);
            };

            const voiced = new Uint8Array(numFrames);
            const voicedRmsList = [];
            for (let f = 0; f < numFrames; f++) {
              const r = frameRms[f];
              if (r < nacfFloor) continue;
              const invR = 1 / (r + 1e-9);
              const lr = frameLow[f] * invR;
              const mr = frameMid[f] * invR;
              const sr = frameSib[f] * invR;
              const zcr = frameZcr[f];

              // Protect deep gravelly vocal fry word endings immediately (low-band dominant, low ZCR, minimal hiss)
              if (lr >= 0.68 && sr < 0.15 && zcr < 750 && r >= roughRms * 0.12) {
                voiced[f] = 1;
                voicedRmsList.push(r);
                continue;
              }

              if (lr < 0.30 || zcr > 1550 || sr > 0.26) continue;

              const centerD = Math.round(((f + 0.5) * hop) / dec);
              let bestR = 0;
              let bestLag = minLag;
              for (let lag = minLag; lag <= maxLag; lag += 2) {
                const corr = evalLag(centerD, lag);
                if (corr > bestR) {
                  bestR = corr;
                  bestLag = lag;
                }
              }
              if (bestLag - 1 >= minLag) {
                const cL = evalLag(centerD, bestLag - 1);
                if (cL > bestR) bestR = cL;
              }
              if (bestLag + 1 <= maxLag) {
                const cR = evalLag(centerD, bestLag + 1);
                if (cR > bestR) bestR = cR;
              }
              frameNacf[f] = bestR;

              // Real vowels dominate low band over mid+hiss; rejects resonant guttural throat inhales
              const isV = (
                (bestR >= 0.52 && zcr < 1150 && sr < 0.20 && lr >= mr * 0.90) ||
                (bestR >= 0.68 && zcr < 1550 && lr >= 0.45 && sr < 0.22)
              );
              if (isV) {
                voiced[f] = 1;
                voicedRmsList.push(r);
              }
            }

            // Whispered-speech / pure-unvoiced chunk guard
            if (voicedRmsList.length >= 3 && (voicedRmsList.length / Math.max(1, activeRmsList.length)) >= 0.16) {
              voicedRmsList.sort((a, b) => a - b);
              const speechRms = voicedRmsList[Math.min(voicedRmsList.length - 1, Math.floor(voicedRmsList.length * 0.65))];
              if (Number.isFinite(speechRms) && speechRms >= 1e-4) {
                const vClean = new Uint8Array(voiced);
                for (let f = 1; f < numFrames - 1; f++) {
                  if (!voiced[f] && voiced[f - 1] && voiced[f + 1]) {
                    vClean[f] = 1;
                  }
                }
                let scanF = 0;
                while (scanF < numFrames) {
                  if (!vClean[scanF]) {
                    scanF += 1;
                    continue;
                  }
                  const i0 = scanF;
                  while (scanF < numFrames && vClean[scanF]) scanF += 1;
                  if (scanF - i0 <= 2) {
                    let maxN = 0;
                    let maxLr = 0;
                    for (let k = i0; k < scanF; k++) {
                      if (frameNacf[k] > maxN) maxN = frameNacf[k];
                      const lr = frameLow[k] / (frameRms[k] + 1e-9);
                      if (lr > maxLr) maxLr = lr;
                    }
                    if (maxN < 0.78 && maxLr < 0.72) {
                      for (let k = i0; k < scanF; k++) vClean[k] = 0;
                    }
                  }
                }

                // Pause-bounded positive detection with symmetric left & right stop-closure shields
                const silThresh = Math.max(0.0022, speechRms * 0.032);
                const breathMask = new Float32Array(numFrames);
                const scratchR = [];
                const scratchSib = [];
                const scratchMid = [];
                const scratchLow = [];

                const isPureSibilantFrame = (k) => {
                  const invR = 1 / (frameRms[k] + 1e-9);
                  const sr = frameSib[k] * invR;
                  const mr = frameMid[k] * invR;
                  const lr = frameLow[k] * invR;
                  return (lr < 0.12 && (sr / (mr + 1e-9)) > 1.25) || (frameZcr[k] > 5000 && lr < 0.12);
                };

                let f = 0;
                while (f < numFrames) {
                  if (vClean[f] || frameRms[f] < silThresh) {
                    f += 1;
                    continue;
                  }
                  const a0 = f;
                  while (f < numFrames && !vClean[f] && frameRms[f] >= silThresh) f += 1;
                  const a1 = f;

                  // Invariant A: never touch unvoiced speech continuing directly out of a vowel
                  if (a0 > 0 && vClean[a0 - 1]) continue;

                  // Invariant B: hard consonant shield (< 170 ms stays untouched)
                  if (a1 - a0 < 17) continue;

                  let b0 = a0;
                  let b1 = a1;

                  // Invariant C1 (Left Stop-Closure Shield): if preceded by <= 140 ms silence after a voiced vowel
                  // (e.g. "minu[t-closure]ts" / "megabi[t-closure]ts" / "ligh[t-closure]ts" glued to an inhale),
                  // protect the full stop release / affricate (-t/-k/-p/-ts/-ks/-ps/-ch) before touching any trailing inhale
                  if (a0 > 0) {
                    let gapL = a0 - 1;
                    const gapMin = Math.max(0, a0 - 15);
                    while (gapL >= gapMin && !vClean[gapL] && frameRms[gapL] < silThresh) gapL -= 1;
                    if (gapL >= gapMin && gapL >= 0 && vClean[gapL]) {
                      let k = a0;
                      const maxL = Math.min(a1, a0 + 20);
                      if (k + 1 < maxL && !isPureSibilantFrame(k) && isPureSibilantFrame(k + 1)) {
                        k += 1;
                      }
                      while (k < maxL && isPureSibilantFrame(k)) {
                        k += 1;
                      }
                      b0 = Math.max(k, Math.min(a1, a0 + 13));
                    }
                  }

                  // Invariant C2 (Right Word-Onset Shield): protect glued initial consonant before vowel or stop cluster
                  const touchesRightVowel = a1 < numFrames && Boolean(vClean[a1]);
                  let followedByStopCluster = false;
                  if (!touchesRightVowel && a1 < numFrames) {
                    let gapK = a1;
                    const gapMax = Math.min(numFrames, a1 + 10);
                    while (gapK < gapMax && !vClean[gapK] && frameRms[gapK] < silThresh) gapK += 1;
                    if (gapK < gapMax) {
                      const vScanEnd = Math.min(numFrames, gapK + 7);
                      for (let vk = gapK; vk < vScanEnd; vk++) {
                        if (vClean[vk]) {
                          followedByStopCluster = true;
                          break;
                        }
                      }
                    }
                  }

                  if (touchesRightVowel || followedByStopCluster) {
                    let k = a1 - 1;
                    const minR = Math.max(b0, a1 - 14);
                    if (k > minR && !isPureSibilantFrame(k) && isPureSibilantFrame(k - 1)) {
                      k -= 1;
                    }
                    while (k >= minR && isPureSibilantFrame(k)) {
                      k -= 1;
                    }
                    if (touchesRightVowel) {
                      k = Math.min(k, a1 - 11);
                    } else {
                      k = Math.min(k, a1 - 2);
                    }
                    b1 = Math.max(b0, k + 1);
                  }

                  if (b1 - b0 < 15) continue;

                  scratchR.length = 0;
                  scratchSib.length = 0;
                  scratchMid.length = 0;
                  scratchLow.length = 0;
                  let peakRms = 0;
                  for (let k = b0; k < b1; k++) {
                    const rk = frameRms[k];
                    if (rk > peakRms) peakRms = rk;
                    const invR = 1 / (rk + 1e-9);
                    scratchR.push(rk);
                    scratchSib.push(frameSib[k] * invR);
                    scratchMid.push(frameMid[k] * invR);
                    scratchLow.push(frameLow[k] * invR);
                  }
                  scratchR.sort((a, b) => a - b);
                  scratchSib.sort((a, b) => a - b);
                  scratchMid.sort((a, b) => a - b);
                  scratchLow.sort((a, b) => a - b);
                  const midIdx = scratchR.length >> 1;
                  const medRms = scratchR[midIdx];
                  if (medRms > speechRms * 0.72 || peakRms > speechRms * 1.05) continue;

                  const medSibR = scratchSib[midIdx];
                  const medMidR = scratchMid[midIdx];
                  const medLowR = scratchLow[midIdx];
                  if (medLowR < 0.12 && (medSibR / (medMidR + 1e-9)) > 1.25) continue;

                  for (let k = b0; k < b1; k++) {
                    breathMask[k] = 1;
                  }
                }

                const maxAttenDb = Math.pow(breathAmt, 1.05) * 4.5;
                const minGain = Math.pow(10, -maxAttenDb / 20);
                const frameGain = new Float32Array(numFrames);
                for (let i = 0; i < numFrames; i++) {
                  frameGain[i] = 1 - breathMask[i] * (1 - minGain);
                }

                // 2-pass triangular smoothing (~20 ms gentle crossfade into/out of confirmed pause-breath islands)
                let smoothGain = new Float32Array(frameGain);
                let smoothTmp = new Float32Array(numFrames);
                for (let pass = 0; pass < 2; pass++) {
                  for (let i = 0; i < numFrames; i++) {
                    const gL = i > 0 ? smoothGain[i - 1] : smoothGain[i];
                    const gC = smoothGain[i];
                    const gR = i + 1 < numFrames ? smoothGain[i + 1] : smoothGain[i];
                    smoothTmp[i] = 0.25 * gL + 0.50 * gC + 0.25 * gR;
                  }
                  const swap = smoothGain;
                  smoothGain = smoothTmp;
                  smoothTmp = swap;
                }

                const lpBrB = 1 - Math.exp((-2 * Math.PI * 2200) / fs);
                const invGainSpan = 1 / Math.max(0.05, 1 - minGain);
                let lpBrY = 0;

                for (let i = 0; i < numFrames; i++) {
                  const s0 = i * hop;
                  const s1 = Math.min(n, s0 + hop);
                  const ln = s1 - s0;
                  const g0 = smoothGain[i];
                  const g1 = i + 1 < numFrames ? smoothGain[i + 1] : smoothGain[i];
                  const invLn = 1 / Math.max(1, ln);
                  for (let j = 0; j < ln; j++) {
                    const idx = s0 + j;
                    const x = monoSamples[idx];
                    lpBrY += lpBrB * (x - lpBrY);
                    const g = g0 + (g1 - g0) * (j * invLn);
                    if (g < 0.995) {
                      const attenFrac = Math.min(1, (1 - g) * invGainSpan);
                      const warmX = x * (1 - 0.32 * attenFrac) + lpBrY * (0.32 * attenFrac);
                      monoSamples[idx] = warmX * g;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // PASS 2: Ratio-triggered split-band De-Esser (runs cleanly after breath suppression)
    if (deOn) {
      const hop20 = Math.max(128, Math.round(fs * 0.02));
      const frm = [];
      for (let i = 0; i < n; i += hop20) {
        const end = Math.min(n, i + hop20);
        let sumSq = 0;
        for (let j = i; j < end; j++) {
          const s = monoSamples[j];
          sumSq += s * s;
        }
        const r = Math.sqrt(sumSq / (end - i));
        if (r > 0.00316) frm.push(r);
      }
      if (frm.length > 0) {
        frm.sort((a, b) => a - b);
        const spRmsDe = frm[Math.min(frm.length - 1, Math.floor(frm.length * 0.72))];
        if (Number.isFinite(spRmsDe) && spRmsDe >= 1e-4) {
          const nyqLim = fs * 0.42;
          const fc = Math.max(1800, Math.min(nyqLim, 6600 / pitch));
          const w0 = (2 * Math.PI * fc) / fs;
          const c = Math.cos(w0);
          const s = Math.sin(w0);
          const alpha = s / (2 * 1.05);
          const a0 = 1 + alpha;
          const b0 = alpha / a0;
          const b2 = -alpha / a0;
          const a1 = (-2 * c) / a0;
          const a2 = (1 - alpha) / a0;

          const envCoeff = (tauSec) => 1 - Math.exp(-1 / (fs * Math.max(0.0004, tauSec * pitch)));
          const sibAtt = envCoeff(0.0010);
          const sibRel = envCoeff(0.026);
          const bbAtt = envCoeff(0.0022);
          const bbRel = envCoeff(0.030);
          const deAtt = envCoeff(0.0012);
          const deRel = envCoeff(0.032);

          const ratioThresh = 0.30 - deEssAmt * 0.14;
          const ratioDenom = Math.max(0.18, 0.62 - ratioThresh);
          const sibFloor = spRmsDe * 0.05;
          const sibLvlSpan = spRmsDe * 0.10 + 1e-6;
          const maxDeAlpha = Math.min(0.84, 0.14 + deEssAmt * 0.70);

          let zS1 = 0;
          let zS2 = 0;
          let sibEnv = 0;
          let bbEnv = 0;
          let deAlpha = 0;

          for (let i = 0; i < n; i++) {
            const x = monoSamples[i];
            const ax = Math.abs(x);
            bbEnv += (ax > bbEnv ? bbAtt : bbRel) * (ax - bbEnv);

            const sib = b0 * x + zS1;
            zS1 = -a1 * sib + zS2;
            zS2 = b2 * x - a2 * sib;
            const asib = Math.abs(sib);
            sibEnv += (asib > sibEnv ? sibAtt : sibRel) * (asib - sibEnv);

            const ratio = sibEnv / (bbEnv + 1e-6);
            let targetAlpha = 0;
            if (sibEnv > sibFloor && ratio > ratioThresh) {
              const over = Math.min(1.0, (ratio - ratioThresh) / ratioDenom);
              const lvlW = Math.min(1.0, (sibEnv - sibFloor) / sibLvlSpan);
              targetAlpha = Math.min(maxDeAlpha, over * lvlW * maxDeAlpha * 1.15);
            }
            deAlpha += (targetAlpha > deAlpha ? deAtt : deRel) * (targetAlpha - deAlpha);
            monoSamples[i] = x - deAlpha * sib;
          }
        }
      }
    }

    return monoSamples;
  }


  // Pure-JS transparent speech-referenced dynamics for Podcast / ASMR / Live Room
  // Avoids WebKit DynamicsCompressorNode auto-makeup & 3-6 kHz pre-emphasis pumping.
  // Band-limited sidechain (160 Hz - 4.2 kHz) keeps sub-bass and sibilants from pumping gain.
  function applyTransparentPreampDynamics(monoSamples, sampleRate, safePitch, preset, weightAmt, presenceAmt) {
    if (!monoSamples || monoSamples.length < 128) return monoSamples;
    if (preset === 'lofi') return monoSamples;
    const isStudio = preset === 'studio';
    const isAsmr = preset === 'asmr';
    const isRoom = preset === 'room';
    if (!isStudio && !isAsmr && !isRoom) return monoSamples;
    if (isStudio && weightAmt <= 0.005 && presenceAmt <= 0.005) return monoSamples;

    const n = monoSamples.length;
    const fs = Math.max(8000, Number(sampleRate) || NATIVE_MP3_DECODE_RATE);
    const pitch = Math.max(0.75, Math.min(1.25, Number(safePitch) || 1.0));

    // Band-limited sidechain coefficients (scaled by 1/pitch so playbackRate lands on exact Hz)
    const scHpHz = Math.min(fs * 0.25, 160 / pitch);
    const scLpHz = Math.min(fs * 0.42, 4200 / pitch);
    const aHp = Math.exp((-2 * Math.PI * scHpHz) / fs);
    const hpG = 0.5 * (1 + aHp);
    const aLp = 1 - Math.exp((-2 * Math.PI * scLpHz) / fs);

    // Measure reference active-speech RMS on the band-limited sidechain (72nd percentile of active 20 ms frames)
    const hop = Math.max(128, Math.round(fs * 0.02));
    const activeRms = [];
    let mHpX1 = 0, mHpY1 = 0, mLpY = 0;
    for (let i = 0; i < n; i += hop) {
      const end = Math.min(n, i + hop);
      let sumSq = 0;
      for (let j = i; j < end; j++) {
        const x = monoSamples[j];
        const hp = hpG * (x - mHpX1) + aHp * mHpY1;
        mHpX1 = x;
        mHpY1 = hp;
        mLpY += aLp * (hp - mLpY);
        sumSq += mLpY * mLpY;
      }
      const r = Math.sqrt(sumSq / Math.max(1, end - i));
      if (r > 0.00316) activeRms.push(r);
    }
    if (activeRms.length === 0) return monoSamples;
    activeRms.sort((a, b) => a - b);
    const spRms = activeRms[Math.min(activeRms.length - 1, Math.floor(activeRms.length * 0.72))];
    if (!Number.isFinite(spRms) || spRms < 1e-4) return monoSamples;
    const refDb = 20 * Math.log10(spRms);

    const envCoeff = (tauSec) => 1 - Math.exp(-1 / (fs * Math.max(0.0005, tauSec * pitch)));
    const rmsAtt = envCoeff(isStudio ? 0.022 : 0.018);
    const rmsRel = envCoeff(isStudio ? 0.200 : (isAsmr ? 0.160 : 0.190));
    const pkAtt = envCoeff(0.004);
    const pkRel = envCoeff(0.070);
    const gAtt = envCoeff(0.006);
    const gRel = envCoeff(isAsmr ? 0.075 : 0.090);

    const softKneeGr = (lvlDb, thDb, ratio, kneeDb) => {
      const diff = lvlDb - thDb;
      const halfK = kneeDb * 0.5;
      if (diff <= -halfK) return 0;
      const over = diff < halfK
        ? ((diff + halfK) * (diff + halfK)) / (2 * kneeDb)
        : diff;
      return over * (1 - 1 / ratio);
    };

    const stPkTh = refDb + 5.5 - presenceAmt * 2.5;
    const stPkRatio = 1.6 + presenceAmt * 0.9;
    const stRmsTh = refDb + 1.5 - (weightAmt * 0.3 + presenceAmt * 0.7) * 2.5;
    const stRmsRatio = 1.25 + presenceAmt * 0.45;
    const stMaxGr = 2.0 + presenceAmt * 3.0;

    const asmrMaxUp = 1.8 + presenceAmt * 3.2;
    const asmrPkTh = refDb + 3.5;

    const rmRmsTh = refDb + 1.0 - presenceAmt * 2.0;
    const rmRmsRatio = 1.3 + presenceAmt * 0.4;

    let hpX1 = 0, hpY1 = 0, lpY = 0;
    let rmsSq = spRms * spRms * 0.25;
    let pkEnv = spRms * 0.5;
    let gainDb = 0;

    for (let i = 0; i < n; i++) {
      const x = monoSamples[i];
      const hp = hpG * (x - hpX1) + aHp * hpY1;
      hpX1 = x;
      hpY1 = hp;
      lpY += aLp * (hp - lpY);

      const sq = lpY * lpY;
      rmsSq += (sq > rmsSq ? rmsAtt : rmsRel) * (sq - rmsSq);
      const aSc = Math.abs(lpY);
      pkEnv += (aSc > pkEnv ? pkAtt : pkRel) * (aSc - pkEnv);

      const rmsDb = 10 * Math.log10(Math.max(1e-10, rmsSq));
      const pkDb = 20 * Math.log10(Math.max(1e-5, pkEnv));

      let targetDb = 0;
      if (isStudio) {
        const gr = softKneeGr(rmsDb, stRmsTh, stRmsRatio, 8.0) + softKneeGr(pkDb, stPkTh, stPkRatio, 6.0);
        targetDb = -Math.min(stMaxGr, gr);
      } else if (isAsmr) {
        const pkGr = Math.min(3.5, softKneeGr(pkDb, asmrPkTh, 2.0, 8.0));
        const rel = rmsDb - refDb;
        let upDb = 0;
        if (rel > -34.0 && rel < 0.0) {
          let w = 1.0;
          if (rel < -20.0) {
            const u = (rel + 34.0) / 14.0;
            w = u * u * (3 - 2 * u);
          } else if (rel > -12.0) {
            const u = -rel / 12.0;
            w = u * u * (3 - 2 * u);
          }
          upDb = asmrMaxUp * w;
        }
        targetDb = upDb - pkGr;
      } else {
        const gr = softKneeGr(rmsDb, rmRmsTh, rmRmsRatio, 8.0);
        targetDb = -Math.min(3.2, gr);
      }

      gainDb += (targetDb < gainDb ? gAtt : gRel) * (targetDb - gainDb);
      if (Math.abs(gainDb) > 0.01) {
        monoSamples[i] = x * Math.pow(10, gainDb / 20);
      }
    }

    return monoSamples;
  }

  // Cached DC-centered analog saturation transfer curves for Podcast low-band iron harmonics & Lo-Fi tape/radio
  function getPreampWaveShaperCurve(kind, driveVal = 1.3) {
    const qDrive = Math.round(Math.max(0.8, Math.min(4.0, Number(driveVal) || 1.3)) * 10) / 10;
    const key = `${kind}:${qDrive}`;
    let cached = dspShaperCurveCache.get(key);
    if (cached) return cached;

    const n = 2049; // odd length guarantees exact zero crossing at midpoint
    const curve = new Float32Array(n);
    if (kind === 'transformer_low') {
      // Pure harmonic difference curve (f(0)=0, f'(0)=0): adds clean 2nd/3rd warmth on <1100 Hz side-branch with zero phase cancellation
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        const asym = x + 0.045 * x * x * (1 - Math.abs(x) * 0.30);
        curve[i] = Math.tanh(qDrive * asym) / qDrive - x;
      }
    } else if (kind === 'transformer') {
      // Subtle Neve-style asymmetric iron warmth (low 2nd/3rd harmonics, transparent near 0)
      const norm = Math.tanh(qDrive);
      const dcOff = Math.tanh(0);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        const asym = x + 0.032 * x * x * (1 - Math.abs(x) * 0.35);
        curve[i] = (Math.tanh(qDrive * asym) - dcOff) / norm;
      }
    } else if (kind === 'exciter') {
      // Gentle upper-harmonic air sheen for ASMR >8.5 kHz side-branch
      const norm = Math.tanh(qDrive);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        const h = x + 0.08 * x * x;
        curve[i] = Math.tanh(qDrive * h) / norm;
      }
    } else {
      // Analog magnetic tape saturation (scales cleanly into vintage radio grit at higher drive)
      const bias = 0.045 + Math.max(0, qDrive - 1.4) * 0.02;
      const norm = Math.tanh(qDrive);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        const biased = x + bias * x * x;
        curve[i] = Math.tanh(qDrive * biased) / norm;
      }
    }
    curve[(n - 1) >> 1] = 0;

    if (dspShaperCurveCache.size >= 12) {
      dspShaperCurveCache.delete(dspShaperCurveCache.keys().next().value);
    }
    dspShaperCurveCache.set(key, curve);
    return curve;
  }

  // Extract mono Float32 samples directly from a 16-bit PCM WAV buffer (fast, zero decodeAudioData overhead)
  function extractMonoFloatFromWav(wavBuf) {
    const meta = parseWavHeaderMetadata(wavBuf);
    if (!meta || meta.bitsPerSample !== 16 || meta.dataOffset < 0) return null;
    const dataStart = meta.dataOffset + 8;
    const availBytes = Math.max(0, wavBuf.byteLength - dataStart);
    const dataBytes = meta.dataSize > 0 && meta.dataSize !== 0xFFFFFFFF ? Math.min(meta.dataSize, availBytes) : availBytes;
    const numChannels = Math.max(1, meta.numChannels || 1);
    const numFrames = Math.floor(dataBytes / (numChannels * 2));
    if (numFrames <= 0) return null;
    const view = new DataView(wavBuf, dataStart, numFrames * numChannels * 2);
    const mono = new Float32Array(numFrames);
    if (numChannels === 1) {
      for (let i = 0; i < numFrames; i++) {
        mono[i] = view.getInt16(i * 2, true) / 32768;
      }
    } else {
      for (let i = 0; i < numFrames; i++) {
        let sum = 0;
        for (let ch = 0; ch < numChannels; ch++) {
          sum += view.getInt16((i * numChannels + ch) * 2, true) / 32768;
        }
        mono[i] = sum / numChannels;
      }
    }
    return { samples: mono, sampleRate: meta.origSampleRate || NATIVE_MP3_DECODE_RATE };
  }

  // Extract 1 or 2 Float32 channels from a 16-bit PCM WAV buffer (preserves Stereo Space/Air on MP3 export)
  function extractChannelsFloatFromWav(wavBuf) {
    const meta = parseWavHeaderMetadata(wavBuf);
    if (!meta || meta.bitsPerSample !== 16 || meta.dataOffset < 0) return null;
    const dataStart = meta.dataOffset + 8;
    const availBytes = Math.max(0, wavBuf.byteLength - dataStart);
    const dataBytes = meta.dataSize > 0 && meta.dataSize !== 0xFFFFFFFF ? Math.min(meta.dataSize, availBytes) : availBytes;
    const numChannels = Math.max(1, meta.numChannels || 1);
    const numFrames = Math.floor(dataBytes / (numChannels * 2));
    if (numFrames <= 0) return null;
    const view = new DataView(wavBuf, dataStart, numFrames * numChannels * 2);
    if (numChannels === 1) {
      const mono = new Float32Array(numFrames);
      for (let i = 0; i < numFrames; i++) {
        mono[i] = view.getInt16(i * 2, true) / 32768;
      }
      return { channels: [mono], sampleRate: meta.origSampleRate || NATIVE_MP3_DECODE_RATE };
    }
    const chL = new Float32Array(numFrames);
    const chR = new Float32Array(numFrames);
    for (let i = 0; i < numFrames; i++) {
      const base = i * numChannels * 2;
      chL[i] = view.getInt16(base, true) / 32768;
      chR[i] = view.getInt16(base + 2, true) / 32768;
    }
    return { channels: [chL, chR], sampleRate: meta.origSampleRate || NATIVE_MP3_DECODE_RATE };
  }

  // Deterministic 3D geometric image-source early reflections + 3-band frequency-dependent velvet-noise room IR
  // Stored as plain Float32Arrays (zero AudioBuffer pinning), energy-normalized for ConvolverNode(normalize = false)
  function getGeometricStereoRoomIR(ctx, sampleRate, variant, durationSec, spaceAmt) {
    const qSpace = Math.round(Math.max(0, Math.min(1, Number(spaceAmt) || 0.5)) * 20) / 20;
    const qDur = Math.round(Math.max(0.10, Math.min(0.45, Number(durationSec) || 0.28)) * 100) / 100;
    const key = `geo:${variant}:${sampleRate}:${qDur}:${qSpace}`;
    let cached = dspRoomIrCache.get(key);

    if (!cached) {
      const sr = Math.max(8000, Number(sampleRate) || 44100);
      const length = Math.max(512, Math.round(sr * qDur));
      const chL = new Float32Array(length);
      const chR = new Float32Array(length);

      // Asymmetric acoustic room dimensions (meters) prevent periodic flutter / metallic comb ringing
      const isFurnishedRoom = variant === 'room';
      const dims = variant === 'booth'
        ? { Lx: 2.25, Ly: 2.85, Lz: 2.35, sx: 0.92, sy: 1.05, sz: 1.38, mx: 1.32, my: 1.52, mz: 1.36, refl: 0.56, earlyScale: 0.34, tailScale: 0.36, targetE: 0.44 }
        : (variant === 'lofi'
          ? { Lx: 3.10, Ly: 3.90, Lz: 2.55, sx: 1.15, sy: 1.35, sz: 1.40, mx: 1.85, my: 2.05, mz: 1.36, refl: 0.68, earlyScale: 0.38, tailScale: 0.48, targetE: 0.50 }
          : { Lx: 3.05, Ly: 3.85, Lz: 2.48, sx: 1.12, sy: 1.28, sz: 1.44, mx: 1.86, my: 2.04, mz: 1.32, refl: 0.54, earlyScale: 0.62, tailScale: 0.22, targetE: 0.44 });

      const cSound = 343.0;
      const micHalfSpan = isFurnishedRoom ? 0.055 : 0.14;
      const micYOff = isFurnishedRoom ? 0.015 : 0.03;
      const micL = [dims.mx - micHalfSpan, dims.my + micYOff, dims.mz];
      const micR = [dims.mx + micHalfSpan, dims.my - micYOff, dims.mz];
      const directDist = Math.hypot(dims.mx - dims.sx, dims.my - dims.sy, dims.mz - dims.sz);
      const tDirect = directDist / cSound;
      const earlyMinT = isFurnishedRoom ? 0.0018 : 0.0022;
      const earlyMaxT = isFurnishedRoom ? 0.032 : 0.046;

      // 1st & 2nd order 3D image-source reflections with wall HF absorption kernel
      for (let nx = -2; nx <= 2; nx++) {
        for (let ny = -2; ny <= 2; ny++) {
          for (let nz = -2; nz <= 2; nz++) {
            const order = Math.abs(nx) + Math.abs(ny) + Math.abs(nz);
            if (order === 0 || order > 2) continue;
            const ix = nx * dims.Lx + ((nx & 1) === 0 ? dims.sx : (dims.Lx - dims.sx));
            const iy = ny * dims.Ly + ((ny & 1) === 0 ? dims.sy : (dims.Ly - dims.sy));
            const iz = nz * dims.Lz + ((nz & 1) === 0 ? dims.sz : (dims.Lz - dims.sz));
            const dL = Math.hypot(micL[0] - ix, micL[1] - iy, micL[2] - iz);
            const dR = Math.hypot(micR[0] - ix, micR[1] - iy, micR[2] - iz);
            const tL = dL / cSound - tDirect;
            const tR = dR / cSound - tDirect;
            if (tL <= earlyMinT || tR <= earlyMinT || tL >= earlyMaxT || tR >= earlyMaxT) continue;

            const polarity = ((nx + ny + nz) & 1) === 0 ? 1 : -1;
            const coeff = Math.pow(dims.refl, order) * polarity * dims.earlyScale;
            const ampL = coeff * (directDist / Math.max(0.45, dL));
            const ampR = coeff * (directDist / Math.max(0.45, dR));
            const pL = Math.round(tL * sr);
            const pR = Math.round(tR * sr);
            const wSide = order === 1 ? (isFurnishedRoom ? 0.24 : 0.22) : (isFurnishedRoom ? 0.30 : 0.29);
            const wCenter = 1 - 2 * wSide;

            if (pL >= 1 && pL < length - 1) {
              chL[pL - 1] += ampL * wSide;
              chL[pL] += ampL * wCenter;
              chL[pL + 1] += ampL * wSide;
            }
            if (pR >= 1 && pR < length - 1) {
              chR[pR - 1] += ampR * wSide;
              chR[pR] += ampR * wCenter;
              chR[pR + 1] += ampR * wSide;
            }
          }
        }
      }

      // 3-band frequency-dependent velvet-noise diffuse tail (curtains/furniture damp highs 3-4x faster than low-mids)
      const preTail = Math.min(length - 64, Math.max(128, Math.round((isFurnishedRoom ? 0.010 : 0.015) * sr)));
      const tauScale = variant === 'booth' ? 0.55 : (variant === 'lofi' ? 0.72 : 1.0);
      const tauLow = isFurnishedRoom ? (0.034 + qSpace * 0.024) : ((0.088 + qSpace * 0.092) * tauScale);
      const tauMid = isFurnishedRoom ? (0.022 + qSpace * 0.016) : ((0.054 + qSpace * 0.056) * tauScale);
      const tauHi = isFurnishedRoom ? (0.009 + qSpace * 0.007) : ((0.022 + qSpace * 0.020) * tauScale);

      const aLp900 = 1 - Math.exp((-2 * Math.PI * (isFurnishedRoom ? 850 : 900)) / sr);
      const aLp3600 = 1 - Math.exp((-2 * Math.PI * (isFurnishedRoom ? 2700 : (variant === 'lofi' ? 2800 : 3600))) / sr);
      const aHp185 = Math.exp((-2 * Math.PI * (isFurnishedRoom ? 220 : 185)) / sr);
      const hpG = 0.5 * (1 + aHp185);
      const grid = Math.max(12, Math.round(sr / 2200));
      const seeds = [0x524F4F4D, 0x3A91C75B];
      const channels = [chL, chR];
      const fadeInSamples = Math.max(1, Math.round((isFurnishedRoom ? 0.010 : 0.018) * sr));
      const fadeOutSamples = Math.max(1, Math.round((isFurnishedRoom ? 0.020 : 0.024) * sr));
      const lowTailW = isFurnishedRoom ? 1.05 : 1.15;
      const hiTailW = isFurnishedRoom ? 0.22 : (variant === 'lofi' ? 0.25 : 0.52);

      for (let chIdx = 0; chIdx < 2; chIdx++) {
        const out = channels[chIdx];
        const velvet = new Float32Array(length);
        let seed = seeds[chIdx];
        for (let pos = preTail; pos + grid < length; pos += grid) {
          seed ^= (seed << 13);
          seed ^= (seed >>> 17);
          seed ^= (seed << 5);
          const off = (seed >>> 0) % grid;
          const sgn = ((seed >>> 16) & 1) ? 1 : -1;
          velvet[pos + off] = sgn;
        }
        let lp900 = 0;
        let lp3600 = 0;
        let hpX1 = 0;
        let hpY1 = 0;
        for (let i = preTail; i < length; i++) {
          const x = velvet[i];
          lp900 += aLp900 * (x - lp900);
          lp3600 += aLp3600 * (x - lp3600);
          const bLow = lp900;
          const bMid = lp3600 - lp900;
          const bHi = x - lp3600;
          const rel = i - preTail;
          const t = rel / sr;
          const fIn = rel < fadeInSamples ? (rel / fadeInSamples) : 1;
          const rem = length - 1 - i;
          const fOut = rem < fadeOutSamples ? (rem / fadeOutSamples) : 1;
          const y = fIn * fOut * (
            bLow * Math.exp(-t / tauLow) * lowTailW +
            bMid * Math.exp(-t / tauMid) * 0.95 +
            bHi * Math.exp(-t / tauHi) * hiTailW
          );
          const hpY = hpG * (y - hpX1) + aHp185 * hpY1;
          hpX1 = y;
          hpY1 = hpY;
          out[i] += hpY * dims.tailScale;
        }
      }

      // Deterministic calibrated RMS energy normalization
      let sumSq = 0;
      for (let i = 0; i < length; i++) {
        sumSq += chL[i] * chL[i] + chR[i] * chR[i];
      }
      const rmsE = Math.sqrt(Math.max(1e-10, sumSq * 0.5));
      const scale = dims.targetE / rmsE;
      for (let i = 0; i < length; i++) {
        chL[i] *= scale;
        chR[i] *= scale;
      }

      if (dspRoomIrCache.size >= 4) {
        dspRoomIrCache.delete(dspRoomIrCache.keys().next().value);
      }
      cached = { left: chL, right: chR, length };
      dspRoomIrCache.set(key, cached);
    }

    const buf = ctx.createBuffer(2, cached.length, sampleRate);
    buf.getChannelData(0).set(cached.left);
    buf.getChannelData(1).set(cached.right);
    return buf;
  }

  // Subtle speech-enveloped warm analog tape/vinyl texture for Lo-Fi (strictly fades to zero in pauses & chunk edges)
  function applyLofiAnalogTexture(channels, sampleRate, spaceAmt, presenceAmt, radioMorph) {
    if (!Array.isArray(channels) || channels.length === 0 || !channels[0] || channels[0].length < 256) return;
    const texAmt = Math.max(spaceAmt * 0.85, radioMorph * 0.75);
    if (texAmt <= 0.04) return;

    const fs = Math.max(8000, Number(sampleRate) || 44100);
    const chCount = channels.length >= 2 ? 2 : 1;
    const n = channels[0].length;
    const chL = channels[0];
    const chR = chCount === 2 ? channels[1] : null;

    // Gentle -46 to -40 dBFS analog bed, gated smoothly by speech envelope so silence stays clean
    const baseLevel = (0.0042 + texAmt * 0.0052) * (1 + radioMorph * 0.55);
    const attA = Math.exp(-1 / (0.018 * fs));
    const relA = Math.exp(-1 / (0.140 * fs));
    const lpCut = radioMorph > 0.35 ? 3200 : 4800;
    const lpB = 1 - Math.exp((-2 * Math.PI * lpCut) / fs);
    const hpA = Math.exp((-2 * Math.PI * 380) / fs);
    const hpG = 0.5 * (1 + hpA);

    let env = 0;
    let seed = 0x4C4F4649 ^ (n & 0xFFFF);
    let lpL = 0, hpX1L = 0, hpY1L = 0;
    let lpR = 0, hpX1R = 0, hpY1R = 0;
    let crackleHold = 0;

    for (let i = 0; i < n; i++) {
      const sL = chL[i];
      const mag = chR ? 0.5 * (Math.abs(sL) + Math.abs(chR[i])) : Math.abs(sL);
      env = (mag > env ? attA : relA) * env + (1 - (mag > env ? attA : relA)) * mag;
      // Smooth speech-presence gate (0 in dead silence, 1 during speech)
      const gate = Math.max(0, Math.min(1, (env - 0.0045) / 0.024));
      if (gate <= 0.001) continue;

      seed ^= (seed << 13);
      seed ^= (seed >>> 17);
      seed ^= (seed << 5);
      const wL = ((seed >>> 0) / 4294967295) * 2 - 1;
      lpL += lpB * (wL - lpL);
      const nL = hpG * (lpL - hpX1L) + hpA * hpY1L;
      hpX1L = lpL;
      hpY1L = nL;

      // Occasional micro vinyl dust tick (soft & subtle, disabled in full radio morph)
      let tick = 0;
      if (crackleHold > 0) {
        crackleHold -= 1;
      } else if (radioMorph < 0.4 && spaceAmt > 0.12 && ((seed >>> 0) % 16500) === 0) {
        tick = ((seed & 1) ? 1 : -1) * (0.012 + spaceAmt * 0.010);
        crackleHold = Math.round(fs * 0.09);
      }

      const g = gate * baseLevel;
      chL[i] = sL + nL * g + tick * gate;

      if (chR) {
        seed ^= (seed << 13);
        seed ^= (seed >>> 17);
        seed ^= (seed << 5);
        const wR = ((seed >>> 0) / 4294967295) * 2 - 1;
        lpR += lpB * (wR - lpR);
        const nR = hpG * (lpR - hpX1R) + hpA * hpY1R;
        hpX1R = lpR;
        hpY1R = nR;
        chR[i] = chR[i] + nR * g + tick * gate * 0.65;
      }
    }
  }

  // ITU-R BS.1770 K-weighted dual-gate (100 ms blocks, -50 dBFS abs / -10 dB rel) linked mono/stereo loudness leveling + soft limiter
  function normalizeActiveSpeechRmsChannels(channels, sampleRate, targetRms = 0.175, gainAnchor = null, inPlace = true) {
    if (!Array.isArray(channels) || channels.length === 0 || !channels[0] || channels[0].length === 0) {
      return { channels: channels || [], appliedGain: 1.0 };
    }
    const chCount = channels.length >= 2 ? 2 : 1;
    const chL = channels[0];
    const chR = chCount === 2 ? channels[1] : null;
    const numFrames = chCount === 2 ? Math.min(chL.length, chR.length) : chL.length;
    if (numFrames <= 0) return { channels, appliedGain: 1.0 };

    const fs = Math.max(8000, Number(sampleRate) || NATIVE_MP3_DECODE_RATE);
    const hop = Math.max(256, Math.round(fs * 0.05)); // 50 ms half-block (100 ms overlapping analysis blocks)
    const absGateSq = 1e-5; // -50 dBFS absolute floor

    // Stage 1: 2nd-order Butterworth HPF at 100 Hz (measurement branch only)
    const wHp = (2 * Math.PI * 100) / fs;
    const cHp = Math.cos(wHp);
    const sHp = Math.sin(wHp);
    const aHp = sHp / Math.SQRT2;
    const a0Hp = 1 + aHp;
    const hpB0 = ((1 + cHp) * 0.5) / a0Hp;
    const hpB1 = -(1 + cHp) / a0Hp;
    const hpB2 = hpB0;
    const hpA1 = (-2 * cHp) / a0Hp;
    const hpA2 = (1 - aHp) / a0Hp;

    // Stage 2: ITU-R BS.1770 high-shelf +4 dB at 1681.97 Hz (measurement branch only)
    const A = Math.pow(10, 4 / 40);
    const wHs = (2 * Math.PI * 1681.97) / fs;
    const cHs = Math.cos(wHs);
    const sHs = Math.sin(wHs);
    const aHs = sHs / Math.SQRT2;
    const tHs = 2 * Math.sqrt(A) * aHs;
    const a0Hs = (A + 1) - (A - 1) * cHs + tHs;
    const hsB0 = (A * ((A + 1) + (A - 1) * cHs + tHs)) / a0Hs;
    const hsB1 = (-2 * A * ((A - 1) + (A + 1) * cHs)) / a0Hs;
    const hsB2 = (A * ((A + 1) + (A - 1) * cHs - tHs)) / a0Hs;
    const hsA1 = (2 * ((A - 1) - (A + 1) * cHs)) / a0Hs;
    const hsA2 = ((A + 1) - (A - 1) * cHs - tHs) / a0Hs;

    let hpZ1 = 0;
    let hpZ2 = 0;
    let hsZ1 = 0;
    let hsZ2 = 0;
    const halfEnergies = [];
    const halfLens = [];
    let globalEnergy = 0;
    let maxPeak = 0;

    for (let i = 0; i < numFrames; i += hop) {
      const end = Math.min(numFrames, i + hop);
      const len = end - i;
      let frameSum = 0;
      for (let j = i; j < end; j++) {
        let x0;
        if (chCount === 2) {
          const l = chL[j];
          const r = chR[j];
          const al = Math.abs(l);
          const ar = Math.abs(r);
          if (al > maxPeak) maxPeak = al;
          if (ar > maxPeak) maxPeak = ar;
          x0 = (l + r) * 0.5;
        } else {
          x0 = chL[j];
          const ax0 = Math.abs(x0);
          if (ax0 > maxPeak) maxPeak = ax0;
        }
        const y1 = hpB0 * x0 + hpZ1;
        hpZ1 = hpB1 * x0 - hpA1 * y1 + hpZ2;
        hpZ2 = hpB2 * x0 - hpA2 * y1;
        const y2 = hsB0 * y1 + hsZ1;
        hsZ1 = hsB1 * y1 - hsA1 * y2 + hsZ2;
        hsZ2 = hsB2 * y1 - hsA2 * y2;
        frameSum += y2 * y2;
      }
      halfEnergies.push(frameSum);
      halfLens.push(len);
      globalEnergy += frameSum;
    }

    // Build overlapping 100 ms blocks (2 consecutive 50 ms hops)
    const aboveAbsSq = [];
    let sumAbsSq = 0;
    if (halfEnergies.length >= 2) {
      for (let b = 0; b < halfEnergies.length - 1; b++) {
        const bLen = halfLens[b] + halfLens[b + 1];
        const bSq = (halfEnergies[b] + halfEnergies[b + 1]) / bLen;
        if (bSq >= absGateSq) {
          aboveAbsSq.push(bSq);
          sumAbsSq += bSq;
        }
      }
    } else if (halfEnergies.length === 1) {
      const bSq = halfEnergies[0] / halfLens[0];
      if (bSq >= absGateSq) {
        aboveAbsSq.push(bSq);
        sumAbsSq += bSq;
      }
    }

    let rms = 0;
    if (aboveAbsSq.length > 0) {
      const unGatedMeanSq = sumAbsSq / aboveAbsSq.length;
      // Standard BS.1770 relative gate: -10 dB below ungated active-speech mean
      const relGateSq = Math.max(absGateSq, unGatedMeanSq * 0.10);
      const activeSq = [];
      for (let k = 0; k < aboveAbsSq.length; k++) {
        if (aboveAbsSq[k] >= relGateSq) activeSq.push(aboveAbsSq[k]);
      }
      if (activeSq.length > 0) {
        activeSq.sort((a, b) => a - b);
        // Trim top 5% brief transient bursts so a single shout spike does not under-level the rest of the chunk
        const trimCount = Math.max(1, Math.ceil(activeSq.length * 0.95));
        let sumCore = 0;
        for (let k = 0; k < trimCount; k++) sumCore += activeSq[k];
        rms = Math.sqrt(sumCore / trimCount);
      } else {
        rms = Math.sqrt(unGatedMeanSq);
      }
    } else {
      rms = Math.sqrt(globalEnergy / numFrames);
    }

    if (!Number.isFinite(rms) || rms < 1e-4) return { channels, appliedGain: 1.0 };

    const MIN_GAIN = 0.55;
    const MAX_GAIN = 2.15;
    let desiredGain = Math.max(MIN_GAIN, Math.min(MAX_GAIN, targetRms / rms));

    // Peak-safe headroom guard so loud/screaming chunks never get overdriven into heavy limiter distortion
    if (maxPeak > 0.01 && maxPeak * desiredGain > 1.35) {
      desiredGain = Math.max(MIN_GAIN, Math.min(desiredGain, 1.35 / maxPeak));
    }

    let gain = desiredGain;
    if (gainAnchor && typeof gainAnchor === 'object') {
      const prevAnchor = gainAnchor.value;
      if (typeof prevAnchor === 'number' && Number.isFinite(prevAnchor) && prevAnchor > 0) {
        // Gentle inertia (+/-1 dB around chunk's true target) prevents outlier chunk #0 from poisoning chunk #1
        const blended = desiredGain * 0.82 + prevAnchor * 0.18;
        const lo = Math.max(MIN_GAIN, desiredGain * 0.88);
        const hi = Math.min(MAX_GAIN, desiredGain * 1.12);
        gain = Math.max(lo, Math.min(hi, blended));
        gainAnchor.value = prevAnchor * 0.65 + gain * 0.35;
      } else {
        gainAnchor.value = gain;
      }
    }

    const ceilKnee = 0.86;
    const ceilHeadroom = 0.10; // asymptotic cap at ~0.96
    const fadeInSamples = Math.min(Math.round(fs * 0.008), numFrames);
    const fadeOutSamples = Math.min(Math.round(fs * 0.006), Math.max(0, numFrames - fadeInSamples));
    const fadeOutStart = numFrames - fadeOutSamples;

    const outChannels = [];
    for (let c = 0; c < chCount; c++) {
      const src = channels[c];
      const out = (inPlace && src.length === numFrames) ? src : new Float32Array(numFrames);
      for (let i = 0; i < numFrames; i++) {
        let x = src[i] * gain;
        if (i < fadeInSamples) {
          x *= i / fadeInSamples;
        } else if (fadeOutSamples > 1 && i >= fadeOutStart) {
          x *= (numFrames - 1 - i) / fadeOutSamples;
        }
        const ax = Math.abs(x);
        if (ax > ceilKnee) {
          const over = (ax - ceilKnee) / ceilHeadroom;
          const limited = ceilKnee + ceilHeadroom * Math.tanh(over);
          x = x < 0 ? -limited : limited;
        }
        out[i] = x;
      }
      outChannels.push(out);
    }

    return { channels: outChannels, appliedGain: gain };
  }

  function normalizeActiveSpeechRms(samples, sampleRate, targetRms = 0.175, gainAnchor = null) {
    const res = normalizeActiveSpeechRmsChannels([samples], sampleRate, targetRms, gainAnchor);
    return { samples: res.channels[0] || samples, appliedGain: res.appliedGain };
  }

  function renderDspProcessedWav(canonical, dspOpts, gainAnchor = null) {
    if (!canonical || !dspOpts) return Promise.resolve(null);
    if (!canonical._dspCache) canonical._dspCache = new Map();
    if (canonical._dspCache.has(dspOpts.key)) {
      const cached = canonical._dspCache.get(dspOpts.key);
      if (
        gainAnchor &&
        typeof gainAnchor === 'object' &&
        (gainAnchor.value === null || !Number.isFinite(gainAnchor.value)) &&
        cached &&
        typeof cached.appliedGain === 'number' &&
        cached.appliedGain > 0
      ) {
        gainAnchor.value = cached.appliedGain;
      }
      return Promise.resolve(cached);
    }
    if (!canonical._dspInflight) canonical._dspInflight = new Map();
    if (canonical._dspInflight.has(dspOpts.key)) {
      return canonical._dspInflight.get(dspOpts.key);
    }

    const taskPromise = runSerializedDspTask(() => renderDspProcessedWavInner(canonical, dspOpts, gainAnchor))
      .finally(() => {
        if (canonical._dspInflight && canonical._dspInflight.get(dspOpts.key) === taskPromise) {
          canonical._dspInflight.delete(dspOpts.key);
        }
      });
    canonical._dspInflight.set(dspOpts.key, taskPromise);
    return taskPromise;
  }

  async function renderDspProcessedWavInner(canonical, dspOpts, gainAnchor = null) {
    if (!canonical || !dspOpts) return null;
    if (!canonical._dspCache) canonical._dspCache = new Map();
    if (canonical._dspCache.has(dspOpts.key)) {
      const cached = canonical._dspCache.get(dspOpts.key);
      if (
        gainAnchor &&
        typeof gainAnchor === 'object' &&
        (gainAnchor.value === null || !Number.isFinite(gainAnchor.value)) &&
        cached &&
        typeof cached.appliedGain === 'number' &&
        cached.appliedGain > 0
      ) {
        gainAnchor.value = cached.appliedGain;
      }
      return cached;
    }

    const safePitch = Math.max(0.75, Math.min(1.25, Number(dspOpts.pitch) || 1.0));
    const dspOn = Boolean(dspOpts.dspFilter);
    const preset = dspOn ? safeNormPreset(dspOpts.preset, false) : 'studio';
    const weightAmt = dspOn ? Math.max(0, Math.min(1, Number(dspOpts.weight) || 0)) : 0;
    const presenceAmt = dspOn ? Math.max(0, Math.min(1, Number(dspOpts.presence) || 0)) : 0;
    const spaceAmt = dspOn ? Math.max(0, Math.min(1, Number(dspOpts.space) || 0)) : 0;
    const deEssAmt = dspOn ? Math.max(0, Math.min(1, Number(dspOpts.deEss) || 0)) : 0;
    const breathAmt = dspOn ? Math.max(0, Math.min(1, Number(dspOpts.breath) || 0)) : 0;
    const eqBody = dspOn ? safeClampEqDb(dspOpts.eqBody) : 0;
    const eqMud = dspOn ? safeClampEqDb(dspOpts.eqMud) : 0;
    const eqFocus = dspOn ? safeClampEqDb(dspOpts.eqFocus) : 0;
    const eqAir = dspOn ? safeClampEqDb(dspOpts.eqAir) : 0;
    const radioMorph = preset === 'lofi'
      ? Math.max(0, Math.min(1, (presenceAmt - 0.62) / 0.38)) * Math.max(0.25, 1.0 - weightAmt * 0.85)
      : 0;
    const needsPitch = Math.abs(safePitch - 1.0) >= 0.001;
    const needsGraph = dspOn || needsPitch;

    // Fast always-on RMS leveling path when DSP is off and pitch === 1.00
    if (!needsGraph) {
      let rawMono = null;
      let outRate = NATIVE_MP3_DECODE_RATE;
      if (canonical.isPatchableWav) {
        const direct = extractMonoFloatFromWav(canonical.originalWav);
        if (direct && direct.samples.length > 0) {
          rawMono = direct.samples;
          outRate = direct.sampleRate;
        }
      }
      if (!rawMono) {
        const decodedFast = await decodeAudioBufferOffline(canonical.originalWav, NATIVE_MP3_DECODE_RATE);
        if (!decodedFast || decodedFast.length === 0) return null;
        outRate = decodedFast.sampleRate || NATIVE_MP3_DECODE_RATE;
        if (decodedFast.numberOfChannels > 1) {
          const c0 = decodedFast.getChannelData(0);
          const c1 = decodedFast.getChannelData(1);
          for (let i = 0; i < decodedFast.length; i++) c0[i] = (c0[i] + c1[i]) * 0.5;
          rawMono = c0;
        } else {
          rawMono = decodedFast.getChannelData(0);
        }
      }

      const leveledFastRes = normalizeActiveSpeechRms(rawMono, outRate, 0.175, gainAnchor);
      const wavBufFast = encodeFloatMonoToWav(leveledFastRes.samples, outRate);
      rawMono = null;
      const metaFast = parseWavHeaderMetadata(wavBufFast);
      if (!metaFast) return null;

      const entryFast = {
        wavBuf: wavBufFast,
        origSampleRate: metaFast.origSampleRate,
        blockAlign: metaFast.blockAlign,
        sampleRateOffset: metaFast.sampleRateOffset,
        byteRateOffset: metaFast.byteRateOffset,
        pitchBaked: true,
        bakedPitch: 1.0,
        appliedGain: leveledFastRes.appliedGain
      };
      clearCanonicalDspMap(canonical);
      canonical._dspCache.set(dspOpts.key, entryFast);
      enforceRamBudget({ preserveCanonical: canonical });
      return entryFast;
    }

    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const renderRate = NATIVE_MP3_DECODE_RATE;
    const useStereo = Boolean(dspOn && spaceAmt > 0.005);
    const outChannelCount = useStereo ? 2 : 1;

    // Direct 16-bit PCM WAV extraction skips a second OfflineAudioContext & ArrayBuffer.slice() on Gemini WAV
    let directPcm = null;
    let decoded = null;
    if (canonical.isPatchableWav && OAC) {
      directPcm = extractChannelsFloatFromWav(canonical.originalWav);
    }
    if (!directPcm) {
      decoded = await decodeAudioBufferOffline(canonical.originalWav, NATIVE_MP3_DECODE_RATE);
      if (!decoded || decoded.length === 0) return null;
    }

    const srcDurationSec = directPcm
      ? (directPcm.channels[0].length / Math.max(8000, directPcm.sampleRate || renderRate))
      : decoded.duration;

    // Topology-aware tail keeps room decay natural without audible gaps between chunks
    let tailSec = 0.015;
    if (useStereo) {
      if (preset === 'room') tailSec = Math.min(0.22, 0.08 + spaceAmt * 0.14);
      else if (preset === 'asmr') tailSec = 0.025;
      else if (preset === 'lofi') tailSec = Math.min(0.24, 0.08 + spaceAmt * 0.16);
      else tailSec = Math.min(0.22, 0.07 + spaceAmt * 0.14);
    } else if (dspOn && preset === 'lofi') {
      tailSec = 0.030;
    }
    const pitchedDur = srcDurationSec / safePitch;
    const totalFrames = Math.max(128, Math.ceil((pitchedDur + tailSec) * renderRate));

    let rendered = null;
    let renderedChannels = null;
    let pitchBakedInDsp = false;

    if (OAC) {
      try {
        const ctx = new OAC(outChannelCount, totalFrames, renderRate);
        const src = ctx.createBufferSource();
        const needsPreClean = Boolean(dspOn && (deEssAmt > 0.005 || breathAmt > 0.005));
        const needsJsDyn = Boolean(
          dspOn &&
          preset !== 'lofi' &&
          (preset === 'asmr' || preset === 'room' || weightAmt > 0.005 || presenceAmt > 0.005)
        );
        const needsMonoPrePass = needsPreClean || needsJsDyn;
        if (directPcm) {
          const srcChCount = directPcm.channels.length;
          const srcFrames = directPcm.channels[0].length;
          const srcRate = Math.max(8000, directPcm.sampleRate || renderRate);
          if (needsMonoPrePass) {
            const monoIn = new Float32Array(srcFrames);
            if (srcChCount >= 2) {
              const c0 = directPcm.channels[0];
              const c1 = directPcm.channels[1];
              for (let i = 0; i < srcFrames; i++) monoIn[i] = (c0[i] + c1[i]) * 0.5;
            } else {
              monoIn.set(directPcm.channels[0]);
            }
            if (needsPreClean) {
              applyPreCompVoiceClean(monoIn, srcRate, safePitch, deEssAmt, breathAmt);
            }
            if (needsJsDyn) {
              applyTransparentPreampDynamics(monoIn, srcRate, safePitch, preset, weightAmt, presenceAmt);
            }
            const srcBuf = ctx.createBuffer(1, srcFrames, srcRate);
            srcBuf.getChannelData(0).set(monoIn);
            src.buffer = srcBuf;
          } else {
            const srcBuf = ctx.createBuffer(srcChCount, srcFrames, srcRate);
            for (let c = 0; c < srcChCount; c++) {
              srcBuf.getChannelData(c).set(directPcm.channels[c]);
            }
            src.buffer = srcBuf;
          }
        } else if (needsMonoPrePass) {
          const srcFrames = decoded.length;
          const srcRate = Math.max(8000, decoded.sampleRate || renderRate);
          const monoIn = new Float32Array(srcFrames);
          if (decoded.numberOfChannels >= 2) {
            const c0 = decoded.getChannelData(0);
            const c1 = decoded.getChannelData(1);
            for (let i = 0; i < srcFrames; i++) monoIn[i] = (c0[i] + c1[i]) * 0.5;
          } else {
            monoIn.set(decoded.getChannelData(0));
          }
          if (needsPreClean) {
            applyPreCompVoiceClean(monoIn, srcRate, safePitch, deEssAmt, breathAmt);
          }
          if (needsJsDyn) {
            applyTransparentPreampDynamics(monoIn, srcRate, safePitch, preset, weightAmt, presenceAmt);
          }
          const srcBuf = ctx.createBuffer(1, srcFrames, srcRate);
          srcBuf.getChannelData(0).set(monoIn);
          src.buffer = srcBuf;
        } else {
          src.buffer = decoded;
        }
        // Bake Pitch FIRST before preamp EQ / Compressor / Comms / Stereo Space so every filter hits exact Hz at 44.1 kHz
        src.playbackRate.value = safePitch;
        pitchBakedInDsp = true;

        // Normalize source to clean mono center bus before preamp processing
        const inBus = ctx.createGain();
        inBus.channelCount = 1;
        inBus.channelCountMode = 'explicit';
        src.connect(inBus);
        let head = inBus;

        const addFilter = (type, freq, q, gainDb = 0) => {
          const f = ctx.createBiquadFilter();
          f.type = type;
          f.frequency.value = freq;
          if (q !== null && q !== undefined) f.Q.value = q;
          if (gainDb !== 0) f.gain.value = gainDb;
          head.connect(f);
          head = f;
          return f;
        };

        if (dspOn) {
          // 0. 4-Band Pre-Preamp Vocal EQ (fixes reference-mic boxiness/nasality on cloned voices before saturation & comp)
          if (Math.abs(eqBody) >= 0.05) addFilter('lowshelf', 120, 0.71, eqBody);
          if (Math.abs(eqMud) >= 0.05) addFilter('peaking', 320, 1.15, eqMud);
          if (Math.abs(eqFocus) >= 0.05) addFilter('peaking', 2200, 1.10, eqFocus);
          if (Math.abs(eqAir) >= 0.05) addFilter('highshelf', 9000, 0.71, eqAir);

          if (preset === 'asmr') {
            // TOPOLOGY B: ASMR — True near-field 2-4 cm capsule EQ (full chest depth + intimate mids + silky air; upward lift already applied in JS)
            addFilter('highpass', 36, 0.71, 0);
            addFilter('lowshelf', 130, 0.71, 1.4 + weightAmt * 4.5);
            addFilter('peaking', 210, 0.90, 0.5 + weightAmt * 1.3);
            addFilter('peaking', 2600, 0.85, 0.4 + presenceAmt * 1.1);
            addFilter('peaking', 6800, 2.4, deEssAmt > 0.005 ? -(0.5 + presenceAmt * 0.7) : -(0.9 + presenceAmt * 1.4));
            addFilter('highshelf', 9500, 0.71, 1.0 + presenceAmt * 3.1);
          } else if (preset === 'room') {
            // TOPOLOGY C: LIVE ROOM — Phone / camera mic at ~1 m in a furnished room (natural proximity roll-off + room boxiness + MEMS midrange)
            addFilter('highpass', 108, 0.71, 0);
            const distLowDb = -(1.8 + spaceAmt * 1.4) + weightAmt * 2.2;
            if (Math.abs(distLowDb) >= 0.1) addFilter('lowshelf', 175, 0.71, distLowDb);
            const roomBoxDb = 0.4 + spaceAmt * 0.9;
            if (roomBoxDb >= 0.1) addFilter('peaking', 520, 1.10, roomBoxDb);
            const micMidDb = 0.5 + presenceAmt * 2.2;
            if (Math.abs(micMidDb) >= 0.1) addFilter('peaking', 2150, 1.00, micMidDb);
            const distAirDb = -(1.4 + spaceAmt * 1.4) + presenceAmt * 0.8;
            if (Math.abs(distAirDb) >= 0.1) addFilter('highshelf', 7800, 0.71, distAirDb);
            addFilter('lowpass', 13500, 0.65, 0);
          } else if (preset === 'lofi') {
            // TOPOLOGY D: ANALOG LO-FI — Warm cassette/vinyl by default; smoothly morphs into tactical radio when Weight low & Presence cranked
            const hpHz = 68 + radioMorph * 242; // 68 Hz warm tape -> 310 Hz radio
            const lpHz = 6200 - radioMorph * 3050; // 6.2 kHz velvety tape -> 3.15 kHz radio
            addFilter('highpass', hpHz, 0.78 + radioMorph * 0.18, 0);

            const warmBumpDb = (1.3 + weightAmt * 3.4) * (1 - radioMorph * 0.85);
            if (warmBumpDb > 0.1) addFilter('peaking', 165, 0.85, warmBumpDb);

            if (radioMorph > 0.04) {
              addFilter('peaking', 1550, 1.15, radioMorph * 4.2);
            }
            const fatigueDipDb = -1.8 * (1 - radioMorph);
            if (fatigueDipDb < -0.1) addFilter('peaking', 2350, 0.90, fatigueDipDb);

            addFilter('lowpass', lpHz, 0.68 + radioMorph * 0.24, 0);

            // Analog Tape Saturation (smooth even harmonics -> crunchy radio grit at high radioMorph)
            const tapeDrive = 1.18 + presenceAmt * 0.52 + radioMorph * 0.95;
            const preDrive = ctx.createGain();
            preDrive.gain.value = 1.0 + presenceAmt * 0.28 + radioMorph * 0.38;
            const tapeShaper = ctx.createWaveShaper();
            tapeShaper.curve = getPreampWaveShaperCurve('tape', tapeDrive);
            tapeShaper.oversample = '2x';
            const postLp = ctx.createBiquadFilter();
            postLp.type = 'lowpass';
            postLp.frequency.value = Math.min(8200, lpHz * 1.25);
            postLp.Q.value = 0.71;
            const postTrim = ctx.createGain();
            postTrim.gain.value = 1 / Math.max(1.0, preDrive.gain.value * 0.86);
            head.connect(preDrive);
            preDrive.connect(tapeShaper);
            tapeShaper.connect(postLp);
            postLp.connect(postTrim);
            head = postTrim;

            // Subtle Analog Tape Wow (0.55 Hz) & Flutter (3.7 Hz) modulated delay (organic pitch drift ~0.18%)
            const wowIntensity = (0.35 + spaceAmt * 0.65) * (1 - radioMorph * 0.65);
            if (wowIntensity > 0.08) {
              const tapeDelay = ctx.createDelay(0.04);
              tapeDelay.delayTime.value = 0.006;

              const wowOsc = ctx.createOscillator();
              wowOsc.type = 'sine';
              wowOsc.frequency.value = 0.55;
              const wowGain = ctx.createGain();
              wowGain.gain.value = 0.00048 * wowIntensity;
              wowOsc.connect(wowGain);
              wowGain.connect(tapeDelay.delayTime);
              wowOsc.start(0);

              const flutOsc = ctx.createOscillator();
              flutOsc.type = 'sine';
              flutOsc.frequency.value = 3.7;
              const flutGain = ctx.createGain();
              flutGain.gain.value = 0.000075 * wowIntensity;
              flutOsc.connect(flutGain);
              flutGain.connect(tapeDelay.delayTime);
              flutOsc.start(0);

              head.connect(tapeDelay);
              head = tapeDelay;
            }

            const lofiComp = ctx.createDynamicsCompressor();
            lofiComp.threshold.value = -15 - presenceAmt * 9;
            lofiComp.knee.value = 18 - radioMorph * 8;
            lofiComp.ratio.value = 2.4 + presenceAmt * 1.6 + radioMorph * 2.2;
            lofiComp.attack.value = 0.014 - radioMorph * 0.008;
            lofiComp.release.value = 0.16;
            head.connect(lofiComp);
            head = lofiComp;
          } else {
            // TOPOLOGY A: PODCAST — Transparent broadcast EQ + pure low-band (<1100 Hz) parallel iron harmonics (dynamics handled cleanly in JS)
            addFilter('highpass', 75, 0.71, 0);
            if (weightAmt > 0.005) {
              addFilter('lowshelf', 115, 0.71, weightAmt * 4.6);
            }
            // Light boxiness cleanup at 285 Hz without hollowing natural chest mids
            addFilter('peaking', 285, 1.20, -(0.4 + weightAmt * 0.75));

            if (presenceAmt > 0.005) {
              // Smooth broadcast clarity at 2.8 kHz + airy 10.5 kHz sheen above sibilance (zero harsh 4.8 kHz edge)
              addFilter('peaking', 2800, 0.85, presenceAmt * 1.65);
              addFilter('peaking', 6800, 2.4, deEssAmt > 0.005 ? (-presenceAmt * 0.5) : (-presenceAmt * 1.1));
              addFilter('highshelf', 10500, 0.71, presenceAmt * 3.0);
            }

            // Pure Low-Band Parallel Iron Harmonics (<1100 Hz): enriches chest/bass with 0% IM3 distortion on vowels & sibilants
            const ironAmt = Math.max(weightAmt * 0.75, presenceAmt * 0.25);
            if (ironAmt > 0.04) {
              const studioSum = ctx.createGain();
              studioSum.gain.value = 1.0;
              head.connect(studioSum);

              const txLp = ctx.createBiquadFilter();
              txLp.type = 'lowpass';
              txLp.frequency.value = 1100;
              txLp.Q.value = 0.71;
              const txDrive = ctx.createGain();
              txDrive.gain.value = 1.25 + ironAmt * 0.45;
              const txShaper = ctx.createWaveShaper();
              txShaper.curve = getPreampWaveShaperCurve('transformer_low', 1.35 + ironAmt * 0.35);
              txShaper.oversample = '2x';
              const txCleanLp = ctx.createBiquadFilter();
              txCleanLp.type = 'lowpass';
              txCleanLp.frequency.value = 2400;
              txCleanLp.Q.value = 0.71;
              const txMix = ctx.createGain();
              txMix.gain.value = ironAmt * 0.45;

              head.connect(txLp);
              txLp.connect(txDrive);
              txDrive.connect(txShaper);
              txShaper.connect(txCleanLp);
              txCleanLp.connect(txMix);
              txMix.connect(studioSum);
              head = studioSum;
            }
          }
        }

        // 4. Spatial Stage (topology-specific: NO comb-filtering Haas delays!)
        if (useStereo) {
          if (preset === 'asmr') {
            // Phase-safe Mid/Side near-field wrap: 100% untouched deep center Mid + anti-phase decorrelated Side (>300 Hz)
            // Guarantees zero comb filtering in mono (L + R = 2 * Mid) while wrapping intimate air around both ears in headphones
            const merger = ctx.createChannelMerger(2);
            head.connect(merger, 0, 0);
            head.connect(merger, 0, 1);

            const sideHp = ctx.createBiquadFilter();
            sideHp.type = 'highpass';
            sideHp.frequency.value = 300;
            sideHp.Q.value = 0.71;
            const sideAir = ctx.createBiquadFilter();
            sideAir.type = 'highshelf';
            sideAir.frequency.value = 3800;
            sideAir.Q.value = 0.71;
            sideAir.gain.value = 2.0;
            const sideAp1 = ctx.createBiquadFilter();
            sideAp1.type = 'allpass';
            sideAp1.frequency.value = 900;
            sideAp1.Q.value = 0.80;
            const sideAp2 = ctx.createBiquadFilter();
            sideAp2.type = 'allpass';
            sideAp2.frequency.value = 2800;
            sideAp2.Q.value = 0.75;

            const sideAmt = spaceAmt * 0.36;
            const sideGainL = ctx.createGain();
            sideGainL.gain.value = sideAmt;
            const sideGainR = ctx.createGain();
            sideGainR.gain.value = -sideAmt;

            head.connect(sideHp);
            sideHp.connect(sideAir);
            sideAir.connect(sideAp1);
            sideAp1.connect(sideAp2);
            sideAp2.connect(sideGainL);
            sideAp2.connect(sideGainR);
            sideGainL.connect(merger, 0, 0);
            sideGainR.connect(merger, 0, 1);

            merger.connect(ctx.destination);
          } else {
            // Geometric 3D room / treated booth / vintage space via calibrated ConvolverNode (normalize = false)
            const merger = ctx.createChannelMerger(2);
            const dryGain = ctx.createGain();
            if (preset === 'room') {
              // Authentic furnished room mic distance: natural direct presence with short dense wall reflections
              dryGain.gain.value = 0.96 - spaceAmt * 0.20;
            } else if (preset === 'lofi') {
              dryGain.gain.value = 0.96 - spaceAmt * 0.16;
            } else {
              dryGain.gain.value = 0.98 - spaceAmt * 0.10;
            }
            head.connect(dryGain);
            dryGain.connect(merger, 0, 0);
            dryGain.connect(merger, 0, 1);
            merger.connect(ctx.destination);

            const irVariant = preset === 'room' ? 'room' : (preset === 'lofi' ? 'lofi' : 'booth');
            const irDur = preset === 'room'
              ? (0.11 + spaceAmt * 0.09)
              : (preset === 'lofi' ? (0.14 + spaceAmt * 0.12) : (0.12 + spaceAmt * 0.10));

            const roomConv = ctx.createConvolver();
            roomConv.normalize = false;
            roomConv.buffer = getGeometricStereoRoomIR(ctx, renderRate, irVariant, irDur, spaceAmt);
            head.connect(roomConv);

            const roomWet = ctx.createGain();
            if (preset === 'room') {
              roomWet.gain.value = 0.14 + spaceAmt * 0.42;
            } else if (preset === 'lofi') {
              roomWet.gain.value = spaceAmt * 0.36;
            } else {
              roomWet.gain.value = spaceAmt * 0.28;
            }
            roomConv.connect(roomWet);
            roomWet.connect(ctx.destination);
          }
        } else {
          head.connect(ctx.destination);
        }

        src.start(0);
        const isHiddenRender = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        rendered = await raceWithTimeout(ctx.startRendering(), isHiddenRender ? 10000 : 12000);
        if (rendered && rendered.length > 0) {
          if (useStereo && rendered.numberOfChannels >= 2) {
            renderedChannels = [
              rendered.getChannelData(0),
              rendered.getChannelData(1)
            ];
          } else {
            renderedChannels = [rendered.getChannelData(0)];
          }
        }
      } catch (_) {
        pitchBakedInDsp = false;
      }
    }

    let outSampleRate = renderRate;
    if (!renderedChannels) {
      if (directPcm) {
        renderedChannels = [directPcm.channels[0]];
        outSampleRate = directPcm.sampleRate || renderRate;
      } else if (decoded) {
        renderedChannels = [decoded.getChannelData(0)];
        outSampleRate = decoded.sampleRate || renderRate;
      } else {
        return null;
      }
      pitchBakedInDsp = false;
    } else {
      decoded = null;
      directPcm = null;
    }

    // Subtle speech-enveloped analog tape/vinyl texture for Lo-Fi (strictly zero in silence & chunk boundaries)
    if (dspOn && preset === 'lofi' && renderedChannels) {
      applyLofiAnalogTexture(renderedChannels, outSampleRate, spaceAmt, presenceAmt, radioMorph);
    }

    // Smooth end fade-out on room tail so chunk boundaries never click
    const fadeSec = useStereo ? 0.028 : 0.015;
    const fadeSamples = Math.min(Math.round(outSampleRate * fadeSec), renderedChannels[0].length);
    if (fadeSamples > 1) {
      for (let c = 0; c < renderedChannels.length; c++) {
        const buf = renderedChannels[c];
        const startFade = buf.length - fadeSamples;
        for (let i = 0; i < fadeSamples; i++) {
          buf[startFade + i] *= (fadeSamples - 1 - i) / fadeSamples;
        }
      }
    }

    // 5. Linked Active-Speech RMS Loudness Leveling (ALWAYS ON, in-place) + Soft Peak Limiter
    const leveledRes = normalizeActiveSpeechRmsChannels(renderedChannels, outSampleRate, 0.175, gainAnchor, true);
    const wavBuf = encodeFloatChannelsToWav(leveledRes.channels, outSampleRate);
    renderedChannels = null;
    rendered = null;
    decoded = null;
    directPcm = null;
    const meta = parseWavHeaderMetadata(wavBuf);
    if (!meta) return null;

    const entry = {
      wavBuf,
      origSampleRate: meta.origSampleRate,
      blockAlign: meta.blockAlign,
      sampleRateOffset: meta.sampleRateOffset,
      byteRateOffset: meta.byteRateOffset,
      pitchBaked: pitchBakedInDsp,
      bakedPitch: pitchBakedInDsp ? safePitch : 1.0,
      appliedGain: leveledRes.appliedGain
    };

    clearCanonicalDspMap(canonical);
    canonical._dspCache.set(dspOpts.key, entry);
    enforceRamBudget({ preserveCanonical: canonical });
    return entry;
  }

  function computeWavAmplitudeEnvelope(wavBuf, fps = 30) {
    if (!wavBuf || wavBuf.byteLength < 44) return null;
    const meta = parseWavHeaderMetadata(wavBuf);
    if (!meta || meta.bitsPerSample !== 16 || meta.dataOffset < 0) return null;
    const dataStart = meta.dataOffset + 8;
    const availBytes = Math.max(0, wavBuf.byteLength - dataStart);
    const dataBytes = meta.dataSize > 0 && meta.dataSize !== 0xFFFFFFFF ? Math.min(meta.dataSize, availBytes) : availBytes;
    const numChannels = Math.max(1, meta.numChannels || 1);
    const numFrames = Math.floor(dataBytes / (numChannels * 2));
    const sr = Math.max(8000, meta.origSampleRate || NATIVE_MP3_DECODE_RATE);
    if (numFrames <= 0) return null;

    const hopFrames = Math.max(1, Math.round(sr / fps));
    const numBins = Math.max(1, Math.ceil(numFrames / hopFrames));
    const env = new Float32Array(numBins);
    const voiceEnv = new Float32Array(numBins);
    const view = new DataView(wavBuf, dataStart, numFrames * numChannels * 2);
    const stride = sr >= 32000 ? 2 : 1;
    const effSr = sr / stride;

    // 2nd-order Butterworth vocal bandpass (150 Hz - 3000 Hz) for mid-band speech RMS
    const hpHz = Math.min(150, effSr * 0.15);
    const lpHz = Math.min(3000, effSr * 0.42);
    const wHp = (2 * Math.PI * hpHz) / effSr;
    const cHp = Math.cos(wHp);
    const sHp = Math.sin(wHp);
    const aHp = sHp / Math.SQRT2;
    const a0Hp = 1 + aHp;
    const hpB0 = ((1 + cHp) * 0.5) / a0Hp;
    const hpB1 = -(1 + cHp) / a0Hp;
    const hpB2 = hpB0;
    const hpA1 = (-2 * cHp) / a0Hp;
    const hpA2 = (1 - aHp) / a0Hp;

    const wLp = (2 * Math.PI * lpHz) / effSr;
    const cLp = Math.cos(wLp);
    const sLp = Math.sin(wLp);
    const aLp = sLp / Math.SQRT2;
    const a0Lp = 1 + aLp;
    const lpB0 = ((1 - cLp) * 0.5) / a0Lp;
    const lpB1 = (1 - cLp) / a0Lp;
    const lpB2 = lpB0;
    const lpA1 = (-2 * cLp) / a0Lp;
    const lpA2 = (1 - aLp) / a0Lp;

    let hpZ1 = 0;
    let hpZ2 = 0;
    let lpZ1 = 0;
    let lpZ2 = 0;
    let prev = 0;

    for (let b = 0; b < numBins; b++) {
      const startF = b * hopFrames;
      const endF = Math.min(numFrames, startF + hopFrames);
      let sumSq = 0;
      let voiceSumSq = 0;
      let count = 0;
      for (let f = startF; f < endF; f += stride) {
        const s = view.getInt16(f * numChannels * 2, true) / 32768;
        sumSq += s * s;

        const y1 = hpB0 * s + hpZ1;
        hpZ1 = hpB1 * s - hpA1 * y1 + hpZ2;
        hpZ2 = hpB2 * s - hpA2 * y1;

        const y2 = lpB0 * y1 + lpZ1;
        lpZ1 = lpB1 * y1 - lpA1 * y2 + lpZ2;
        lpZ2 = lpB2 * y1 - lpA2 * y2;

        voiceSumSq += y2 * y2;
        count += 1;
      }
      const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
      const db = 20 * Math.log10(Math.max(rms, 1e-5));
      // Wide 44 dB perceptual range (-46..-2 dBFS) with convex expansion so studio-leveled speech (-26..-8 dBFS) shows rich low/mid/high gradation
      const raw = Math.max(0, Math.min(1, (db + 46) / 44));
      const shaped = Math.pow(raw, 1.65);
      // Natural VU-style 1-pole smoothing (fast attack, musical release)
      const alpha = shaped > prev ? 0.78 : 0.48;
      prev = prev + (shaped - prev) * alpha;
      env[b] = prev;

      // Raw unsmoothed 150-3000 Hz vocal RMS (downstream UI applies its own envelope follower)
      const voiceRms = count > 0 ? Math.sqrt(voiceSumSq / count) : 0;
      const voiceDb = 20 * Math.log10(Math.max(voiceRms, 1e-5));
      const voiceRaw = Math.max(0, Math.min(1, (voiceDb + 44) / 38));
      voiceEnv[b] = Math.pow(voiceRaw, 1.35);
    }

    return { env, voiceEnv, fps, durationSec: numFrames / sr };
  }

  function getOrBuildEnvelopeForEntry(entry) {
    if (!entry || !entry.wavBuf) return null;
    if (entry._env30 === undefined) {
      entry._env30 = computeWavAmplitudeEnvelope(entry.wavBuf, 30);
    }
    return entry._env30;
  }

  function tryBuildCachedPlaybackSourceSync(canonical, speed, pitch, draftOverride = null) {
    if (!canonical || !canonical._dspCache) return null;
    const safeSpeed = Math.max(0.70, Math.min(1.60, Number(speed) || 1.0));
    const safePitch = Math.max(0.75, Math.min(1.25, Number(pitch) || 1.0));
    const dspOpts = getCurrentTtsDspOptions(safePitch, draftOverride);
    const cached = canonical._dspCache.get(dspOpts.key);
    if (!cached || !cached.wavBuf || !cached.pitchBaked) return null;
    if (state.ttsMessageGainAnchor === null && typeof cached.appliedGain === 'number' && cached.appliedGain > 0) {
      state.ttsMessageGainAnchor = cached.appliedGain;
    }
    const appliedPitch = cached.bakedPitch || 1.0;
    const compensatedRate = Math.max(0.5, Math.min(4.0, safeSpeed / appliedPitch));
    return {
      blob: new Blob([cached.wavBuf], { type: 'audio/wav' }),
      appliedPitch,
      appliedDspKey: dspOpts.key,
      playbackRate: compensatedRate,
      envelope: getOrBuildEnvelopeForEntry(cached)
    };
  }

  async function buildPatchedPlaybackSource(canonical, speed, pitch, draftOverride = null) {
    const safeSpeed = Math.max(0.70, Math.min(1.60, Number(speed) || 1.0));
    const safePitch = Math.max(0.75, Math.min(1.25, Number(pitch) || 1.0));
    const dspOpts = getCurrentTtsDspOptions(safePitch, draftOverride);
    const needsPitch = Math.abs(safePitch - 1.0) >= 0.001;

    // Always-on loudness leveling (RMS + cross-chunk anchor + soft limiter) + optional DSP/Pitch baked at 44.1 kHz
    const gainAnchor = { value: state.ttsMessageGainAnchor };
    const processed = await renderDspProcessedWav(canonical, dspOpts, gainAnchor);
    if (typeof gainAnchor.value === 'number' && Number.isFinite(gainAnchor.value) && gainAnchor.value > 0) {
      state.ttsMessageGainAnchor = gainAnchor.value;
    }
    if (processed && processed.pitchBaked) {
      const appliedPitch = processed.bakedPitch || 1.0;
      const compensatedRate = Math.max(0.5, Math.min(4.0, safeSpeed / appliedPitch));
      return {
        blob: new Blob([processed.wavBuf], { type: 'audio/wav' }),
        appliedPitch,
        appliedDspKey: dspOpts.key,
        playbackRate: compensatedRate,
        envelope: getOrBuildEnvelopeForEntry(processed)
      };
    }
    if (processed && !needsPitch) {
      return {
        blob: new Blob([processed.wavBuf], { type: 'audio/wav' }),
        appliedPitch: 1.0,
        appliedDspKey: dspOpts.key,
        playbackRate: safeSpeed,
        envelope: getOrBuildEnvelopeForEntry(processed)
      };
    }

    // Fallback only if OfflineAudioContext & WAV extraction both failed (avoid duplicate hidden decode stall)
    const isHiddenBg = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (isHiddenBg && !canonical.isPatchableWav && !canonical.decodedWav) {
      return {
        blob: new Blob([canonical.originalWav], { type: canonical.mimeType || 'audio/mpeg' }),
        appliedPitch: 1.0,
        appliedDspKey: dspOpts.key,
        playbackRate: safeSpeed,
        envelope: null
      };
    }
    const patchable = await ensurePatchableWav(canonical);
    if (!patchable) {
      return {
        blob: new Blob([canonical.originalWav], { type: canonical.mimeType || 'audio/mpeg' }),
        appliedPitch: 1.0,
        appliedDspKey: dspOpts.key,
        playbackRate: safeSpeed,
        envelope: null
      };
    }
    if (!needsPitch) {
      return {
        blob: new Blob([patchable.wavBuf], { type: 'audio/wav' }),
        appliedPitch: 1.0,
        appliedDspKey: dspOpts.key,
        playbackRate: safeSpeed,
        envelope: getOrBuildEnvelopeForEntry(patchable)
      };
    }

    const patchedBuf = patchable.wavBuf.slice(0);
    const view = new DataView(patchedBuf);
    const patchedRate = Math.max(8000, Math.min(192000, Math.round(patchable.origSampleRate * safePitch)));
    const patchedByteRate = patchedRate * patchable.blockAlign;
    view.setUint32(patchable.sampleRateOffset, patchedRate, true);
    view.setUint32(patchable.byteRateOffset, patchedByteRate, true);

    const actualPitchRatio = patchedRate / patchable.origSampleRate;
    const compensatedRate = Math.max(0.5, Math.min(4.0, safeSpeed / actualPitchRatio));

    return {
      blob: new Blob([patchedBuf], { type: 'audio/wav' }),
      appliedPitch: actualPitchRatio,
      appliedDspKey: dspOpts.key,
      playbackRate: compensatedRate,
      envelope: computeWavAmplitudeEnvelope(patchedBuf, 30)
    };
  }

  /* =========================================================================
     LAYER 1: TAG PACK COMPILER, PER-MODEL CHUNKER & PROVIDER FETCH ADAPTERS
     ========================================================================= */
  const FISH_S2_TAG_POOL_SET = new Set(
    (Array.isArray(FISH_S2_TAG_POOL) ? FISH_S2_TAG_POOL : []).map((t) => String(t).toLowerCase().trim())
  );

  // Legacy IR map retained strictly for older messages saved before {{tag}} Tag Pack migration
  const TTS_LEGACY_IR_MAP = {
    grok: {
      paired: true,
      ev: { pause: '[pause]', sigh: '[sigh]', laugh: '[laugh]', chuckle: '[chuckle]', breath: '[breath]' }
    },
    gemini: {
      paired: false,
      ev: { pause: '[short pause]', sigh: '[sigh]', laugh: '[laughing]', chuckle: '[chuckle]', breath: '[gasp]' },
      open: { whisper: '[whispering] ', soft: '[softly] ', loud: '[shouting] ', slow: '[slowly] ', fast: '[quickly] ', emphasis: '' }
    },
    fish: {
      paired: false,
      ev: { pause: '[short pause]', sigh: '[sigh]', laugh: '[laughing]', chuckle: '[chuckle]', breath: '[gasp]' },
      open: { whisper: '[whispering] ', soft: '[soft] ', loud: '[shouting] ', slow: '', fast: '', emphasis: '' }
    },
    eleven: {
      paired: false,
      ev: { pause: '... ', sigh: '[sighs]', laugh: '[laughs]', chuckle: '[chuckles]', breath: '[exhales]' },
      open: { whisper: '[whispers] ', soft: '[softly] ', loud: '[shouts] ', slow: '', fast: '', emphasis: '' }
    },
    mistral: {
      paired: false,
      ev: { pause: '... ', sigh: '', laugh: '', chuckle: '', breath: '' },
      open: { whisper: '', soft: '', loud: '', slow: '[pace=slow] ', fast: '[pace=fast] ', emphasis: '' }
    }
  };

  const STANDALONE_FX_TAG_RE = /^(?:short pause|pause|sigh|sighs|laugh|laughing|laughs|chuckle|chuckles|gasp|breath|exhales|groan|evil laugh|soft chuckle|quiet moan|cough|snort)$/i;
  const LEADING_BRACKET_TAG_RE = /^(?:\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\]\s*)+/;
  const TRAILING_BRACKET_TAG_RE = /(?:\s*\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\])+\s*$/;
  const BRACKET_CLUSTER_RE = /(?:\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\]\s*)+/g;

  function isSafeOpenEnglishTag(cleanText) {
    if (!cleanText || cleanText.length > 36) return false;
    if (!/^[A-Za-z][A-Za-z0-9 ,/'_-]{0,35}$/.test(cleanText)) return false;
    const words = cleanText.split(/[\s,]+/).filter(Boolean);
    return words.length >= 1 && words.length <= 4;
  }

  function isSafeGeminiOpenTag(cleanText) {
    if (!cleanText || cleanText.length > 136) return false;
    if (!/^[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,135}$/.test(cleanText)) return false;
    const words = cleanText.split(/[\s,;:/]+/).filter(Boolean);
    return words.length >= 1 && words.length <= 16;
  }

  function compileSingleContainerTag(rawInner, mode, parsedPack) {
    const clean = String(rawInner || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();

    // Gemini TTS: completely ignores ARC / Voice Dynamics locks and passes Voice Direction tags cleanly
    if (mode === 'gemini') {
      if (isSafeGeminiOpenTag(clean)) {
        return `[${clean}]`;
      }
      return '';
    }

    const allowedMap = parsedPack && parsedPack.allowedMap instanceof Map ? parsedPack.allowedMap : null;
    const allowedSet = parsedPack && parsedPack.allowedSet instanceof Set ? parsedPack.allowedSet : null;
    const isStrict = Boolean(parsedPack && parsedPack.allCustomStrict);
    const fxDisabled = Boolean(parsedPack && parsedPack.fxDisabled);

    const resolveCustomExact = (tokLower) => {
      if (allowedMap && allowedMap.has(tokLower)) return allowedMap.get(tokLower);
      if (allowedSet && allowedSet.has(tokLower)) return tokLower;
      return '';
    };

    if (mode === 'fish') {
      // Use prompted tagging active: allow free-form Fish S2+ English tags and bypass ARC / whitelist locks
      if (parsedPack && parsedPack.fishOverrideActive) {
        if (isSafeGeminiOpenTag(clean)) {
          return `[${clean}]`;
        }
        return '';
      }

      // Exact custom tag match first (preserves original casing for Fish ICL sampleTranscript anchoring)
      const directExact = resolveCustomExact(lower);
      if (directExact) return `[${directExact}]`;

      const parts = lower.split(/\s*,\s*/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
      const accepted = [];
      for (let i = 0; i < parts.length; i++) {
        const tok = parts[i];
        if (!tok) continue;
        const exact = resolveCustomExact(tok);
        if (exact) {
          accepted.push(exact);
          continue;
        }
        if (isStrict) continue;
        if (fxDisabled && STANDALONE_FX_TAG_RE.test(tok)) continue;
        if (FISH_S2_TAG_POOL_SET.has(tok)) accepted.push(tok);
      }
      return accepted.length > 0 ? accepted.map((t) => `[${t}]`).join('') : '';
    }

    if (mode === 'eleven') {
      const exact = resolveCustomExact(lower);
      if (exact) return `[${exact}]`;
      if (isStrict) return '';
      if (fxDisabled && STANDALONE_FX_TAG_RE.test(lower)) return '';
      if (isSafeOpenEnglishTag(clean)) {
        return `[${clean}]`;
      }
      return '';
    }

    if (mode === 'grok') {
      if (fxDisabled) return '';
      if (lower === 'pause' || lower === 'short pause') return '[pause]';
      if (lower === 'sigh' || lower === 'sighs') return '[sigh]';
      if (lower === 'laugh' || lower === 'laughing' || lower === 'laughs') return '[laugh]';
      if (lower === 'chuckle' || lower === 'chuckles') return '[chuckle]';
      if (lower === 'breath' || lower === 'gasp' || lower === 'exhales') return '[breath]';
      return '';
    }

    if (mode === 'mistral') {
      if (lower === 'pause' || lower === 'short pause') return fxDisabled ? '' : '... ';
      if (lower === 'slow' || lower === 'slowly') return '[pace=slow] ';
      if (lower === 'fast' || lower === 'quickly') return '[pace=fast] ';
      return '';
    }

    return '';
  }

  function compileTtsTags(text, ttsId, draftOverride = null) {
    if (!text) return '';
    const mode = getTtsTagMode(ttsId);
    if (mode === 'none') return stripWhitelistedTtsTags(text, false);

    const srcDraft = (draftOverride && typeof draftOverride === 'object') ? draftOverride : state.voiceDraft;
    const parsedPack = parseTagPack(srcDraft && srcDraft.tagPack);
    if (mode === 'gemini') {
      if (!parsedPack.hasVoiceDirection && !parsedPack.hasTtsSystemPrompt) return stripWhitelistedTtsTags(text, false);
    } else if (mode === 'fish' && parsedPack.fishOverrideActive) {
      // Use prompted tagging active: compile free-form tags even if DTTS Tagging / ARC stages are off
    } else if (!parsedPack.hasAnyActiveStage) {
      return stripWhitelistedTtsTags(text, false);
    }
    const compiledTokens = [];

    // Step 1: Compile {{tag}} containers into safe placeholders so legacy IR cleanup never strips them
    let s = String(text).replace(TTS_CONTAINER_RE, (match, rawInner, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      const out = compileSingleContainerTag(rawInner, mode, parsedPack);

      if (!out) {
        const needsSpace =
          prev && next &&
          !/[\s(\[«“"'*_~{}]/.test(prev) &&
          !/[\s.,!?;:…)\]"'»”*_~{}]/.test(next);
        return needsSpace ? ' ' : '';
      }

      const idx = compiledTokens.length;
      compiledTokens.push(out);
      const leadSpace = prev && !/[\s(\[«“"'{}]/.test(prev) ? ' ' : '';
      const trailSpace = next && !/[\s.,!?;:…)\]"'»”{[]/.test(next) && !out.endsWith(' ') ? ' ' : '';
      return `${leadSpace}@@TTSTAG_${idx}@@${trailSpace}`;
    });

    // Step 2: Backward-compatible compilation for legacy [tag] IR messages
    const legacyCfg = TTS_LEGACY_IR_MAP[mode];
    if (legacyCfg) {
      s = s.replace(TTS_IR_RE, (_, slash, rawName) => {
        const t = rawName.toLowerCase();
        if (legacyCfg.ev[t] !== undefined) return slash ? '' : legacyCfg.ev[t];
        if (legacyCfg.paired) return slash ? `</${t}>` : `<${t}>`;
        return slash ? '' : (legacyCfg.open[t] || '');
      });
    }
    s = s.replace(TTS_STRIP_RE, '');

    // Step 3: Restore compiled Tag Pack tokens
    s = s.replace(/@@TTSTAG_(\d+)@@/g, (_, idx) => compiledTokens[Number(idx)] || '');

    // Step 4: Fish Audio cadence guard — replace mid-sentence dash/semicolon/colon before a register tag with a period
    if (mode === 'fish') {
      s = normalizeFishMidSentenceTagPunctuation(s, parsedPack);
    }
    return s;
  }

  function normalizeFishMidSentenceTagPunctuation(text, parsedPack) {
    if (!text) return '';
    const customFxSet = (parsedPack && !parsedPack.fishOverrideActive && parsedPack.fxLowerSet instanceof Set)
      ? parsedPack.fxLowerSet
      : null;
    return String(text).replace(
      /([^\s.!?…\n])[ \t]*([—–;:])[ \t]*((?:\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\][ \t]*)+)/g,
      (full, prevCh, _punct, cluster) => {
        const innerRe = /\[([A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139})\]/g;
        let hasRegisterTag = false;
        let im;
        while ((im = innerRe.exec(cluster)) !== null) {
          const inner = im[1].trim();
          if (!inner) continue;
          const lower = inner.toLowerCase();
          if (STANDALONE_FX_TAG_RE.test(inner)) continue;
          if (customFxSet && customFxSet.has(lower)) continue;
          hasRegisterTag = true;
          break;
        }
        if (!hasRegisterTag) return full;
        return `${prevCh}. ${cluster.trimStart()}`;
      }
    );
  }

  function stripDialogueNarration(raw) {
    if (!raw) return '';
    return extractDialogueOnlySpeech(raw, { streaming: false });
  }

  function stripWorkspaceStructuralBlocks(raw) {
    if (!raw) return '';
    let s = String(raw);

    // 1. Strip explicit visual / silent / details / HTML table blocks first
    s = s.replace(/<(?:details|visual|artifact|silent|no-tts|table)\b[^>]*>[\s\S]*?<\/(?:details|visual|artifact|silent|no-tts|table)>/gi, '\n');
    s = s.replace(/<!--[\s\S]*?-->/g, ' ');
    s = s.replace(/\[\[\s*SILENT\s*\]\][\s\S]*?\[\[\s*\/SILENT\s*\]\]/gi, '\n');

    // 2. If the response wraps an explicit spoken summary block, voice only that summary
    const explicitSummary = s.match(/<(?:voice-summary|tts-summary)\b[^>]*>([\s\S]*?)<\/(?:voice-summary|tts-summary)>/i);
    if (explicitSummary && explicitSummary[1] && explicitSummary[1].trim()) {
      return explicitSummary[1].trim();
    }

    // 3. Line-by-line filter: drop Markdown tables, checklists, lists, headings, HRs, raw JSON, bare URLs
    const lines = s.split('\n');
    const kept = [];
    let inTable = false;

    const isTableSep = (t) => /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(t);
    const isPipeRow = (t) => (/^\|.*\|$/.test(t) || ((t.match(/\|/g) || []).length >= 2));

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        inTable = false;
        kept.push('');
        continue;
      }

      const nextTrimmed = i + 1 < lines.length ? lines[i + 1].trim() : '';
      if (isTableSep(trimmed) || isPipeRow(trimmed) || (trimmed.includes('|') && isTableSep(nextTrimmed))) {
        inTable = true;
        continue;
      }
      if (inTable && trimmed.includes('|')) {
        continue;
      }
      inTable = false;

      if (/^([-*_]){3,}$/.test(trimmed)) continue;
      if (/^#{1,6}\s+/.test(trimmed)) continue;
      if (/^(?:[-*•+]|\d+[.)])\s+/.test(trimmed)) continue;
      if (/^[\[\]{}],?$/.test(trimmed)) continue;
      if (/^"[^"\n]{1,64}"\s*:\s*/.test(trimmed)) continue;
      if (/^https?:\/\/\S+$/.test(trimmed)) continue;

      kept.push(line);
    }

    return kept.join('\n');
  }

  function applySpeechModeFilter(raw, speechMode) {
    const mode = typeof normalizeTtsSpeechMode === 'function'
      ? normalizeTtsSpeechMode(speechMode)
      : (speechMode || 'all');
    if (mode === 'dialogue_only') return stripDialogueNarration(raw);
    if (mode === 'summary_only') return stripWorkspaceStructuralBlocks(raw);
    return raw;
  }

  function cleanTextForTts(raw, ttsId = state.ttsId, draftOverride = null, speechModeOverride = null) {
    if (!raw) return '';
    let s = String(raw).replace(/\r\n/g, '\n');

    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = stripControlDirectives(s, false);

    const effSpeechMode = (speechModeOverride !== null && speechModeOverride !== undefined)
      ? (typeof normalizeTtsSpeechMode === 'function' ? normalizeTtsSpeechMode(speechModeOverride) : speechModeOverride)
      : 'all';
    if (effSpeechMode !== 'all') {
      s = applySpeechModeFilter(s, effSpeechMode);
      if (!s || !s.trim()) return '';
    }
    s = typeof stripSayWrappers === 'function'
      ? stripSayWrappers(s, false)
      : s.replace(/\[\[\s*\/?\s*say\s*\]\]/gi, '');

    s = s.replace(/!\[[^\]]*\]\((?:https?:\/\/|data:image\/)[^)\s]+(?:\s+"[^"]*")?\)/gi, ' ');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+(?:\s+"[^"]*")?)\)/gi, '$1');
    s = s.replace(/https?:\/\/\S+/g, ' ');
    s = s.replace(/`([^`\n]+)`/g, '$1');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/^[ \t]*(?:#{1,6}\s+|>\s?|[-*•]\s+)/gm, '');
    s = s.replace(/(\*\*|__|~~)/g, '');
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');

    s = isVoiceTagPackActive(ttsId, draftOverride)
      ? compileTtsTags(s, ttsId, draftOverride)
      : stripWhitelistedTtsTags(s, false);

    s = s.replace(/[ \t]+/g, ' ');
    s = s.replace(/\n{3,}/g, '\n\n');
    s = s.trim();

    if (effSpeechMode !== 'all') {
      const speakableCheck = s.replace(TTS_ANY_TOKEN_RE, '').replace(BRACKET_CLUSTER_RE, '').trim();
      if (!SPEAKABLE_CHAR_RE.test(speakableCheck)) return '';
    }
    return s;
  }

  function extractLastDeliveryTagCluster(chunkText, parsedPack) {
    if (!chunkText) return '';
    const customFxSet = parsedPack && parsedPack.fxLowerSet instanceof Set ? parsedPack.fxLowerSet : null;
    let lastCluster = '';
    BRACKET_CLUSTER_RE.lastIndex = 0;
    let m;
    while ((m = BRACKET_CLUSTER_RE.exec(chunkText)) !== null) {
      const rawCluster = m[0];
      const tags = [];
      const innerRe = /\[([A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139})\]/g;
      let im;
      while ((im = innerRe.exec(rawCluster)) !== null) {
        const inner = im[1].trim();
        if (!inner) continue;
        const lower = inner.toLowerCase();
        if (STANDALONE_FX_TAG_RE.test(inner)) continue;
        if (customFxSet && customFxSet.has(lower)) continue;
        tags.push(`[${inner}]`);
      }
      if (tags.length > 0) {
        lastCluster = tags.join('');
      }
    }
    return lastCluster;
  }

  function closeHangingFishChunkEnd(chunkText) {
    if (!chunkText) return '';
    const s = String(chunkText).trim();
    if (!s) return '';
    const plainTail = s.replace(TTS_ANY_TOKEN_RE, '').replace(BRACKET_CLUSTER_RE, '').trim();
    if (!plainTail || /[.!?…]["»”')\]]*$/.test(plainTail)) return s;
    if (/[ \t]*[,;:—–](["»”')\]]*)$/.test(s)) {
      return s.replace(/[ \t]*[,;:—–](["»”')\]]*)$/, '$1.');
    }
    return `${s}.`;
  }

  function applySingleChunkContinuity(rawChunk, contState) {
    if (!rawChunk) return '';
    if (!contState) return String(rawChunk).trim();
    if (!contState.supportsBracketTags) {
      const trimmed = String(rawChunk).trim();
      return contState.isFish ? closeHangingFishChunkEnd(trimmed) : trimmed;
    }
    let c = String(rawChunk).replace(TRAILING_BRACKET_TAG_RE, '').trim();
    if (!c) return '';

    const startsWithTag = LEADING_BRACKET_TAG_RE.test(c);
    if (!startsWithTag && !contState.prevEndedSentence && contState.prevDeliveryCluster) {
      c = `${contState.prevDeliveryCluster} ${c}`;
    }

    const foundCluster = extractLastDeliveryTagCluster(c, contState.parsedPack);
    if (foundCluster) {
      contState.prevDeliveryCluster = foundCluster;
    }

    const plainTail = c.replace(TTS_ANY_TOKEN_RE, '').replace(BRACKET_CLUSTER_RE, '').trim();
    contState.prevEndedSentence = /[.!?…]["»”')\]]*$/.test(plainTail);
    if (contState.prevEndedSentence) {
      contState.prevDeliveryCluster = '';
    } else if (contState.isFish) {
      // Prevent Fish Audio hanging intonation when a long sentence had to be split across chunks
      c = closeHangingFishChunkEnd(c);
    }
    return c;
  }

  function createTagContinuityState(ttsId, draftOverride = null) {
    const mode = getTtsTagMode(ttsId);
    const isFish = getTtsProfile(ttsId).provider === 'fish';
    const srcDraft = (draftOverride && typeof draftOverride === 'object') ? draftOverride : state.voiceDraft;
    const supportsBracketTags = isVoiceTagPackActive(ttsId, srcDraft) && (mode === 'fish' || mode === 'gemini' || mode === 'eleven');
    const rawParsed = (supportsBracketTags && mode !== 'gemini') ? parseTagPack(srcDraft && srcDraft.tagPack) : null;
    return {
      isFish,
      supportsBracketTags,
      parsedPack: (rawParsed && !(mode === 'fish' && rawParsed.fishOverrideActive)) ? rawParsed : null,
      prevDeliveryCluster: '',
      prevEndedSentence: true
    };
  }

  function applyChunkTagContinuity(chunks, ttsId, draftOverride = null) {
    if (!Array.isArray(chunks) || chunks.length === 0) return [];
    const contState = createTagContinuityState(ttsId, draftOverride);
    if (!contState.supportsBracketTags && !contState.isFish) return chunks;

    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      const processed = applySingleChunkContinuity(chunks[i], contState);
      if (processed) out.push(processed);
    }
    return out;
  }

  function inspectTagStateAtSplit(text, cutIndex) {
    const stack = [];
    let safeCut = cutIndex;
    TTS_ANY_TOKEN_RE.lastIndex = 0;
    let m;

    while ((m = TTS_ANY_TOKEN_RE.exec(text)) !== null) {
      const tok = m[0];
      const start = m.index;
      const end = start + tok.length;

      if (start < safeCut && safeCut < end) {
        safeCut = start;
        break;
      }
      if (start >= safeCut) break;

      const isAngle = tok.startsWith('<');
      const isClose = isAngle ? tok.startsWith('</') : tok.startsWith('[/');
      const name = tok.replace(/^[\[<]\/?|[\]>]$/g, '').toLowerCase();

      if (!TTS_IR_PAIRED.includes(name)) continue;

      if (!isClose) {
        stack.push({ name, isAngle, openStart: start });
      } else {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].name === name && stack[k].isAngle === isAngle) {
            stack.splice(k, 1);
            break;
          }
        }
      }
    }

    // Also guard custom underscore bracket tags not matched by legacy TTS_ANY_TOKEN_RE
    BRACKET_CLUSTER_RE.lastIndex = 0;
    while ((m = BRACKET_CLUSTER_RE.exec(text)) !== null) {
      if (m.index < safeCut && safeCut < m.index + m[0].length) {
        safeCut = m.index;
        break;
      }
      if (m.index >= safeCut) break;
    }

    // Keep any trailing [tag] cluster attached to the next chunk instead of stranding it at the end of head
    const headBeforePull = text.slice(0, safeCut);
    const danglingMatch = headBeforePull.match(/(?:\s*\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\])+\s*$/);
    if (danglingMatch && danglingMatch.index > 0) {
      safeCut = danglingMatch.index;
    }

    return { safeCut, openStack: stack };
  }

  function splitTextByLimit(text, maxLen) {
    const out = [];
    let rest = text.trim();
    while (rest.length > maxLen) {
      let cut = -1;
      const slice = rest.slice(0, maxLen + 1);
      const minSentPos = Math.floor(maxLen * 0.35);
      const sentRe = /[.!?…]["»”')\]]*(?:\s|$)/g;
      let m;
      while ((m = sentRe.exec(slice)) !== null) {
        if (m.index >= minSentPos) cut = m.index + m[0].trimEnd().length;
      }
      // Prefer cutting right before an inline [tag] shift when no sentence boundary fits
      if (cut === -1) {
        const tagBoundaryRe = /\s+(?=\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\])/g;
        let tm;
        while ((tm = tagBoundaryRe.exec(slice)) !== null) {
          if (tm.index >= minSentPos) cut = tm.index;
        }
      }
      if (cut === -1) {
        const commaIdx = slice.lastIndexOf(', ');
        if (commaIdx >= Math.floor(maxLen * 0.5)) cut = commaIdx + 1;
      }
      if (cut === -1) {
        const spaceIdx = slice.lastIndexOf(' ');
        cut = spaceIdx >= Math.floor(maxLen * 0.4) ? spaceIdx : maxLen;
      }

      let { safeCut, openStack } = inspectTagStateAtSplit(rest, cut);
      if (openStack.length > 0 && openStack[0].openStart >= Math.floor(maxLen * 0.25)) {
        safeCut = openStack[0].openStart;
        openStack = [];
      }
      if (safeCut <= 0) safeCut = Math.min(maxLen, rest.length);

      let head = rest.slice(0, safeCut).trim();
      let tail = rest.slice(safeCut).trim();

      if (openStack.length > 0 && head && tail) {
        for (let k = openStack.length - 1; k >= 0; k--) {
          const t = openStack[k];
          head += t.isAngle ? `</${t.name}>` : `[/${t.name}]`;
        }
        let reopenPrefix = '';
        for (let k = 0; k < openStack.length; k++) {
          const t = openStack[k];
          reopenPrefix += t.isAngle ? `<${t.name}>` : `[${t.name}]`;
        }
        tail = reopenPrefix + tail;
      }

      if (head) out.push(head);
      rest = tail;
    }
    if (rest) out.push(rest);
    return out;
  }

  function chunkTextForTts(cleanedText, ttsId = state.ttsId, draftOverride = null) {
    if (!cleanedText) return [];
    const paragraphs = cleanedText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return [];

    const limits = getTtsProfile(ttsId).chunk;
    const FIRST_CHUNK_MAX = limits.firstMax;
    const FIRST_CHUNK_MIN = limits.firstMin;
    const MAX_CHUNK = limits.max;

    const chunks = [];
    let remainingPieces = [];

    if (paragraphs[0].length > FIRST_CHUNK_MAX) {
      const firstParts = splitTextByLimit(paragraphs[0], FIRST_CHUNK_MAX);
      chunks.push(firstParts[0]);
      remainingPieces = firstParts.slice(1).concat(paragraphs.slice(1));
    } else {
      let chunk0 = paragraphs[0];
      let idx = 1;
      while (idx < paragraphs.length) {
        const nextPara = paragraphs[idx];
        if (chunk0.length + 2 + nextPara.length <= FIRST_CHUNK_MAX) {
          chunk0 += '\n\n' + nextPara;
          idx += 1;
        } else if (chunk0.length < FIRST_CHUNK_MIN) {
          const room = FIRST_CHUNK_MAX - chunk0.length - 2;
          if (room >= 100) {
            const sp = splitTextByLimit(nextPara, room);
            chunk0 += '\n\n' + sp[0];
            remainingPieces = sp.slice(1).concat(paragraphs.slice(idx + 1));
            idx = paragraphs.length;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      chunks.push(chunk0);
      if (remainingPieces.length === 0 && idx < paragraphs.length) {
        remainingPieces = paragraphs.slice(idx);
      }
    }

    let current = '';
    remainingPieces.forEach((piece) => {
      if (piece.length > MAX_CHUNK) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        splitTextByLimit(piece, MAX_CHUNK).forEach((sub) => chunks.push(sub));
        return;
      }
      if (!current) {
        current = piece;
      } else if (current.length + 2 + piece.length <= MAX_CHUNK) {
        current += '\n\n' + piece;
      } else {
        chunks.push(current);
        current = piece;
      }
    });

    if (current) chunks.push(current);
    return applyChunkTagContinuity(chunks, ttsId, draftOverride);
  }

  /* ---- Fish Audio Reference Sample Combiner (1 clip -> direct, 2-3 clips -> single WAV) ---- */
  let cachedMergedSampleKey = '';
  let cachedMergedSampleDataUrl = '';

  function dataUrlToArrayBuffer(dataUrl) {
    const idx = String(dataUrl || '').indexOf(',');
    if (idx === -1) return new ArrayBuffer(0);
    const bin = atob(dataUrl.slice(idx + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    const chunk = 0x8000;
    let bin = '';
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  async function buildSingleReferenceAudioDataUrl(samples, maxSecLimit = 30) {
    if (!Array.isArray(samples) || samples.length === 0) return '';
    if (samples.length === 1) return samples[0].dataUrl;

    const maxSec = Math.max(10, Math.min(180, Number(maxSecLimit) || 30));
    const key = `v2|${maxSec}|` + samples.map((s) => `${s.id}:${s.size}`).join('|');
    if (key === cachedMergedSampleKey && cachedMergedSampleDataUrl) {
      return cachedMergedSampleDataUrl;
    }

    // Merge 2-3 samples cleanly via Web Audio OfflineAudioContext.startRendering() at native 44.1 kHz
    const targetRate = NATIVE_MP3_DECODE_RATE;
    const gapSec = 0.25;
    const decodedBufs = [];

    for (let i = 0; i < samples.length; i++) {
      const ab = dataUrlToArrayBuffer(samples[i].dataUrl);
      const buf = await decodeAudioBufferOffline(ab, targetRate);
      if (buf && buf.length > 0 && buf.duration > 0) {
        decodedBufs.push(buf);
      }
    }

    if (decodedBufs.length === 0) return samples[0].dataUrl;

    let totalSec = 0;
    decodedBufs.forEach((b, idx) => {
      totalSec += b.duration + (idx > 0 ? gapSec : 0);
    });
    const finalSec = Math.max(0.1, Math.min(maxSec, totalSec));
    const finalFrames = Math.max(128, Math.ceil(finalSec * targetRate));
    let mergedMono = null;

    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (OAC) {
      try {
        const renderCtx = new OAC(1, finalFrames, targetRate);
        let offsetSec = 0;
        for (let i = 0; i < decodedBufs.length && offsetSec < finalSec; i++) {
          if (i > 0) offsetSec += gapSec;
          if (offsetSec >= finalSec) break;
          const src = renderCtx.createBufferSource();
          src.buffer = decodedBufs[i];
          src.connect(renderCtx.destination);
          src.start(offsetSec);
          offsetSec += decodedBufs[i].duration;
        }
        const rendered = await renderCtx.startRendering();
        if (rendered && rendered.length > 0) {
          mergedMono = rendered.getChannelData(0);
        }
      } catch (_) {}
    }

    // Linear-interpolation fallback only if OfflineAudioContext rendering is unavailable
    if (!mergedMono) {
      const gapFrames = Math.round(targetRate * gapSec);
      const parts = decodedBufs.map((buf) => {
        const srcRate = buf.sampleRate || targetRate;
        const srcLen = buf.length;
        const ch0 = buf.getChannelData(0);
        const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
        const outLen = Math.max(1, Math.round(srcLen * (targetRate / srcRate)));
        const out = new Float32Array(outLen);
        const ratio = srcRate / targetRate;
        for (let j = 0; j < outLen; j++) {
          const exact = j * ratio;
          const i0 = Math.min(srcLen - 1, Math.floor(exact));
          const i1 = Math.min(srcLen - 1, i0 + 1);
          const frac = exact - i0;
          const s0 = ch1 ? (ch0[i0] + ch1[i0]) * 0.5 : ch0[i0];
          const s1 = ch1 ? (ch0[i1] + ch1[i1]) * 0.5 : ch0[i1];
          out[j] = s0 + (s1 - s0) * frac;
        }
        return out;
      });
      mergedMono = new Float32Array(finalFrames);
      let cursor = 0;
      for (let i = 0; i < parts.length && cursor < finalFrames; i++) {
        if (i > 0) cursor = Math.min(finalFrames, cursor + gapFrames);
        const take = Math.min(parts[i].length, finalFrames - cursor);
        mergedMono.set(parts[i].subarray(0, take), cursor);
        cursor += take;
      }
    }

    const wavBuf = encodeFloatMonoToWav(mergedMono, targetRate);
    cachedMergedSampleKey = key;
    cachedMergedSampleDataUrl = 'data:audio/wav;base64,' + arrayBufferToBase64(wavBuf);
    return cachedMergedSampleDataUrl;
  }

  function buildVoiceCacheTag(ttsId, voiceApiId, voiceId, samples, transcript, samplingKey) {
    const prof = getTtsProfile(ttsId);
    const parts = [ttsId];
    if (prof.caps && prof.caps.samples && samples && samples.length > 0) {
      const sTag = samples.map((s) => `${s.id}:${s.size}`).join(',');
      const trLen = prof.caps.sampleTranscript ? (transcript || '').length : 0;
      parts.push(`smp:${sTag}:tr=${trLen}`);
    } else if (prof.caps && prof.caps.voiceId && voiceId) {
      parts.push(`vid:${voiceId}`);
    } else {
      parts.push(`v:${voiceApiId || 'default'}`);
    }
    if (samplingKey) parts.push(samplingKey);
    return parts.join('::');
  }

  function hashShortString(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  /* ---- Dynamic Byte-Budgeted RAM + Disk-Backed IndexedDB Audio Cache ---- */
  const ttsOriginalWavCache = new Map();
  const TTS_IDB_INDEX_KEY = 'ttsCacheIndex_v1';
  const TTS_IDB_LEGACY_FALLBACK_BYTES = 512 * 1024;
  const ttsIdbMeta = new Map(); // cacheKey -> { size, lastUsedAt }
  let ttsIdbIndexReady = false;
  let ttsIdbIndexPromise = null;
  let ttsIdbIndexDirty = false;
  let ttsIdbIndexSaveTimer = null;

  // Lightweight per-message registry storing ONLY cacheKey strings (zero ArrayBuffers in RAM)
  const ttsBufferedByMsgId = new Map();
  const MAX_MSG_BUFFER_RECORDS = 8;

  function isIosMemoryConstrained() {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iP(?:hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints) > 1);
  }

  function getRamBudgetConfig() {
    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const ios = isIosMemoryConstrained();
    if (isHidden) {
      return { maxBytes: 3 * 1024 * 1024, maxItems: 2 };
    }
    if (state.handsFree) {
      return {
        maxBytes: (ios ? 4 : 10) * 1024 * 1024,
        maxItems: ios ? 3 : 8
      };
    }
    return {
      maxBytes: (ios ? 6 : 20) * 1024 * 1024,
      maxItems: ios ? 5 : 16
    };
  }

  function getIdbBudgetConfig() {
    const ios = isIosMemoryConstrained();
    return {
      maxBytes: (ios ? 28 : 48) * 1024 * 1024,
      maxItems: ios ? 48 : 96
    };
  }

  function estimateCanonicalRamBytes(canonical) {
    if (!canonical) return 0;
    let total = 0;
    if (canonical.originalWav && typeof canonical.originalWav.byteLength === 'number') {
      total += canonical.originalWav.byteLength;
    }
    if (canonical.decodedWav && typeof canonical.decodedWav.byteLength === 'number') {
      total += canonical.decodedWav.byteLength;
    }
    if (canonical._dspCache && typeof canonical._dspCache.forEach === 'function') {
      canonical._dspCache.forEach((entry) => {
        if (!entry) return;
        if (entry.wavBuf && typeof entry.wavBuf.byteLength === 'number') {
          total += entry.wavBuf.byteLength;
        }
        if (entry._env30) {
          if (entry._env30.env && entry._env30.env.byteLength) total += entry._env30.env.byteLength;
          if (entry._env30.voiceEnv && entry._env30.voiceEnv.byteLength) total += entry._env30.voiceEnv.byteLength;
        }
      });
    }
    return total;
  }

  function clearCanonicalDspMap(canonical) {
    if (!canonical || !canonical._dspCache) return;
    canonical._dspCache.forEach((entry) => {
      if (!entry) return;
      entry.wavBuf = null;
      entry._env30 = null;
    });
    canonical._dspCache.clear();
  }

  function releaseCanonicalDspBuffers(canonical, force = false) {
    if (!canonical) return;
    if (!force && canonical === state.ttsCurrentChunk) return;
    clearCanonicalDspMap(canonical);
    if (!canonical.isPatchableWav) {
      canonical.decodedWav = null;
      canonical.decodedMeta = null;
    }
  }

  function collectPinnedCanonicals(extraPin = null, preserveCurrent = true) {
    const pinned = new Set();
    if (extraPin) pinned.add(extraPin);
    if (preserveCurrent && state.ttsCurrentChunk) {
      pinned.add(state.ttsCurrentChunk);
    }
    const activeIdx = typeof state.ttsActiveChunkIndex === 'number' ? state.ttsActiveChunkIndex : -1;
    if (preserveCurrent && state.ttsPlayingMsgId) {
      if (Array.isArray(state.ttsCanonicalChunks)) {
        if (activeIdx >= 0 && state.ttsCanonicalChunks[activeIdx]) {
          pinned.add(state.ttsCanonicalChunks[activeIdx]);
        }
        const nextIdx = activeIdx >= 0 ? activeIdx + 1 : 0;
        if (state.ttsCanonicalChunks[nextIdx]) {
          pinned.add(state.ttsCanonicalChunks[nextIdx]);
        }
      }
      if (activeStreamSession && Array.isArray(activeStreamSession.canonicals)) {
        if (activeIdx >= 0 && activeStreamSession.canonicals[activeIdx]) {
          pinned.add(activeStreamSession.canonicals[activeIdx]);
        }
        const nextIdx = activeIdx >= 0 ? activeIdx + 1 : 0;
        if (activeStreamSession.canonicals[nextIdx]) {
          pinned.add(activeStreamSession.canonicals[nextIdx]);
        }
      }
    }
    if (stagedStreamSessions && stagedStreamSessions.size > 0) {
      stagedStreamSessions.forEach((sess) => {
        if (sess && Array.isArray(sess.canonicals) && sess.canonicals[0]) {
          pinned.add(sess.canonicals[0]);
        }
      });
    }
    return pinned;
  }

  function computeRamCacheBytes() {
    let bytes = 0;
    ttsOriginalWavCache.forEach((canonical) => {
      bytes += estimateCanonicalRamBytes(canonical);
    });
    return bytes;
  }

  function enforceRamBudget(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const cfgBudget = getRamBudgetConfig();
    const maxBytes = typeof o.maxBytes === 'number' && o.maxBytes >= 0 ? o.maxBytes : cfgBudget.maxBytes;
    const maxItems = typeof o.maxItems === 'number' && o.maxItems >= 0 ? o.maxItems : cfgBudget.maxItems;
    const preserveCurrent = o.preserveCurrent !== false;
    const aggressive = Boolean(o.aggressive);
    const pinned = collectPinnedCanonicals(o.preserveCanonical || null, preserveCurrent);

    // Pass 1: strip heavy 44.1 kHz DSP/decoded WAV buffers from non-pinned entries first
    let totalBytes = computeRamCacheBytes();
    if (aggressive || totalBytes > maxBytes) {
      ttsOriginalWavCache.forEach((canonical) => {
        if (!pinned.has(canonical)) {
          releaseCanonicalDspBuffers(canonical, !preserveCurrent || canonical !== state.ttsCurrentChunk);
        }
      });
      totalBytes = computeRamCacheBytes();
    }

    // Pass 2: evict oldest non-pinned entries until within both byte & item budgets
    if (aggressive || totalBytes > maxBytes || ttsOriginalWavCache.size > maxItems) {
      const keys = Array.from(ttsOriginalWavCache.keys());
      for (let i = 0; i < keys.length; i++) {
        if (!aggressive && totalBytes <= maxBytes && ttsOriginalWavCache.size <= maxItems) break;
        const k = keys[i];
        const c = ttsOriginalWavCache.get(k);
        if (!c || pinned.has(c)) continue;
        const cBytes = estimateCanonicalRamBytes(c);
        ttsOriginalWavCache.delete(k);
        releaseCanonicalDspBuffers(c, true);
        totalBytes = Math.max(0, totalBytes - cBytes);
      }
    }
  }

  function releaseWindowedSessionChunks(session, chunkBufferArr, activeIdx) {
    const keepMin = Math.max(0, activeIdx);
    const keepMax = activeIdx + 1;

    if (Array.isArray(state.ttsCanonicalChunks)) {
      for (let k = 0; k < state.ttsCanonicalChunks.length; k++) {
        if (k >= keepMin && k <= keepMax) continue;
        const c = state.ttsCanonicalChunks[k];
        if (c && c !== state.ttsCurrentChunk) {
          releaseCanonicalDspBuffers(c, true);
          state.ttsCanonicalChunks[k] = null;
        }
      }
    }

    if (session && Array.isArray(session.canonicals)) {
      for (let k = 0; k < session.canonicals.length; k++) {
        if (k >= keepMin && k <= keepMax) continue;
        const c = session.canonicals[k];
        if (c && c !== state.ttsCurrentChunk) {
          releaseCanonicalDspBuffers(c, true);
          session.canonicals[k] = null;
          if (Array.isArray(session.chunkPromises) && state.ttsChunkLoaded[k]) {
            session.chunkPromises[k] = null;
          }
        }
      }
    }

    if (Array.isArray(chunkBufferArr)) {
      for (let k = 0; k < chunkBufferArr.length; k++) {
        if (k >= keepMin && k <= keepMax) continue;
        if (chunkBufferArr[k] && state.ttsChunkLoaded[k]) {
          chunkBufferArr[k] = null;
        }
      }
    }

    enforceRamBudget();
  }

  function trimIdleTtsMemory(optsOrPreserve = true) {
    const isBool = typeof optsOrPreserve === 'boolean';
    const preserveCurrent = isBool
      ? optsOrPreserve
      : (optsOrPreserve && typeof optsOrPreserve === 'object' ? optsOrPreserve.preserveCurrent !== false : true);
    const aggressive = isBool
      ? true
      : (optsOrPreserve && typeof optsOrPreserve === 'object' ? optsOrPreserve.aggressive !== false : true);
    const clearRefSample = isBool
      ? !optsOrPreserve
      : Boolean(optsOrPreserve && typeof optsOrPreserve === 'object' && (optsOrPreserve.clearRefSample || optsOrPreserve.aggressive));

    dspRoomIrCache.clear();
    flushPendingBlobUrlRevocations();
    if (clearRefSample) {
      cachedMergedSampleKey = '';
      cachedMergedSampleDataUrl = '';
    }
    if (!preserveCurrent && state.ttsCurrentChunk) {
      releaseCanonicalDspBuffers(state.ttsCurrentChunk, true);
    }
    enforceRamBudget({ preserveCurrent, aggressive });
    if (ttsIdbIndexDirty) {
      scheduleTtsIdbIndexPersist(true);
    }
  }

  function recordBufferedMessageChunk(msgId, totalChunks, idx, canonical, allowGrow = false) {
    if (!msgId || !canonical) return;
    const minLen = Math.max(totalChunks || 0, idx + 1);
    let rec = ttsBufferedByMsgId.get(msgId);
    if (!rec || (!allowGrow && rec.totalChunks !== minLen)) {
      rec = { totalChunks: minLen, keys: new Array(minLen).fill(null) };
    } else {
      ttsBufferedByMsgId.delete(msgId);
      if (minLen > rec.keys.length) {
        while (rec.keys.length < minLen) rec.keys.push(null);
      }
      rec.totalChunks = Math.max(rec.totalChunks, minLen);
    }
    if (canonical._cacheKey) {
      rec.keys[idx] = canonical._cacheKey;
    }
    ttsBufferedByMsgId.set(msgId, rec);
    while (ttsBufferedByMsgId.size > MAX_MSG_BUFFER_RECORDS) {
      const oldestMsgId = ttsBufferedByMsgId.keys().next().value;
      ttsBufferedByMsgId.delete(oldestMsgId);
    }
  }

  function putTtsCacheRam(key, canonical) {
    if (!key || !canonical) return;
    canonical._cacheKey = key;
    if (ttsOriginalWavCache.has(key)) ttsOriginalWavCache.delete(key);
    ttsOriginalWavCache.set(key, canonical);
    enforceRamBudget({ preserveCanonical: canonical });
  }

  function scheduleTtsIdbIndexPersist(immediate = false) {
    ttsIdbIndexDirty = true;
    const flushNow = () => {
      if (!ttsIdbIndexReady || !ttsIdbIndexDirty) return;
      ttsIdbIndexDirty = false;
      const entries = Object.create(null);
      ttsIdbMeta.forEach((meta, k) => {
        if (!meta) return;
        entries[k] = {
          s: Math.max(0, Math.round(Number(meta.size) || 0)),
          t: Math.max(0, Math.round(Number(meta.lastUsedAt) || 0))
        };
      });
      idbPut('kv', { key: TTS_IDB_INDEX_KEY, value: { v: 1, entries } }).catch(() => {});
    };

    if (immediate) {
      if (ttsIdbIndexSaveTimer) {
        clearTimeout(ttsIdbIndexSaveTimer);
        ttsIdbIndexSaveTimer = null;
      }
      flushNow();
      return;
    }
    if (ttsIdbIndexSaveTimer) return;
    ttsIdbIndexSaveTimer = setTimeout(() => {
      ttsIdbIndexSaveTimer = null;
      flushNow();
    }, 600);
  }

  async function ensureTtsIdbIndex() {
    if (ttsIdbIndexReady) return ttsIdbMeta;
    if (ttsIdbIndexPromise) return await ttsIdbIndexPromise;

    ttsIdbIndexPromise = (async () => {
      try {
        const rec = await idbGet('kv', TTS_IDB_INDEX_KEY);
        const rawEntries = rec && rec.value && rec.value.entries && typeof rec.value.entries === 'object'
          ? rec.value.entries
          : null;
        if (rawEntries) {
          const keys = Object.keys(rawEntries);
          for (let i = 0; i < keys.length; i++) {
            const k = keys[i];
            const item = rawEntries[k];
            if (!item || typeof item !== 'object') continue;
            if (!ttsIdbMeta.has(k)) {
              ttsIdbMeta.set(k, {
                size: Math.max(0, Number(item.s !== undefined ? item.s : item.size) || TTS_IDB_LEGACY_FALLBACK_BYTES),
                lastUsedAt: Math.max(0, Number(item.t !== undefined ? item.t : item.lastUsedAt) || 1)
              });
            }
          }
          ttsIdbIndexReady = true;
          return ttsIdbMeta;
        }

        // One-time zero-deserialization bootstrap using getAllKeys() (never loads WAV ArrayBuffers into RAM)
        const existingKeys = typeof idbGetAllKeys === 'function' ? await idbGetAllKeys('ttsCache') : [];
        if (Array.isArray(existingKeys)) {
          for (let i = 0; i < existingKeys.length; i++) {
            const k = existingKeys[i];
            if (typeof k === 'string' && k && !ttsIdbMeta.has(k)) {
              ttsIdbMeta.set(k, {
                size: TTS_IDB_LEGACY_FALLBACK_BYTES,
                lastUsedAt: 1 + i
              });
            }
          }
        }
        ttsIdbIndexReady = true;
        scheduleTtsIdbIndexPersist(false);
        return ttsIdbMeta;
      } catch (_) {
        ttsIdbIndexReady = true;
        return ttsIdbMeta;
      } finally {
        ttsIdbIndexPromise = null;
      }
    })();

    return await ttsIdbIndexPromise;
  }

  let ttsIdbPruneRunning = false;
  let ttsIdbPruneQueued = false;

  async function pruneTtsCacheIdb() {
    if (ttsIdbPruneRunning) {
      ttsIdbPruneQueued = true;
      return;
    }
    ttsIdbPruneRunning = true;
    try {
      await ensureTtsIdbIndex();
      const { maxBytes, maxItems } = getIdbBudgetConfig();
      let totalBytes = 0;
      const items = [];
      ttsIdbMeta.forEach((meta, key) => {
        const size = Math.max(0, Number(meta && meta.size) || TTS_IDB_LEGACY_FALLBACK_BYTES);
        totalBytes += size;
        items.push({
          key,
          size,
          lastUsedAt: (meta && Number(meta.lastUsedAt)) || 0
        });
      });

      if (items.length <= maxItems && totalBytes <= maxBytes) {
        return;
      }

      items.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
      const keysToDelete = [];
      let remainCount = items.length;
      let remainBytes = totalBytes;

      for (let i = 0; i < items.length; i++) {
        if (remainCount <= maxItems && remainBytes <= maxBytes) break;
        const entry = items[i];
        keysToDelete.push(entry.key);
        ttsIdbMeta.delete(entry.key);
        remainCount -= 1;
        remainBytes = Math.max(0, remainBytes - entry.size);
      }

      if (keysToDelete.length > 0) {
        await idbDeleteMany('ttsCache', keysToDelete);
        scheduleTtsIdbIndexPersist(false);
      }
    } catch (_) {
    } finally {
      ttsIdbPruneRunning = false;
      if (ttsIdbPruneQueued) {
        ttsIdbPruneQueued = false;
        pruneTtsCacheIdb();
      }
    }
  }

  async function getTtsCachePersistent(key, opts = null) {
    if (!key) return null;
    if (ttsOriginalWavCache.has(key)) {
      const cached = ttsOriginalWavCache.get(key);
      ttsOriginalWavCache.delete(key);
      ttsOriginalWavCache.set(key, cached);
      if (ttsIdbIndexReady && ttsIdbMeta.has(key)) {
        const prev = ttsIdbMeta.get(key);
        ttsIdbMeta.set(key, {
          size: prev.size || (cached.originalWav ? cached.originalWav.byteLength : 0),
          lastUsedAt: Date.now()
        });
        scheduleTtsIdbIndexPersist(false);
      }
      return cached;
    }

    await ensureTtsIdbIndex();
    const rec = await idbGet('ttsCache', key);
    if (!rec || !rec.wav) {
      if (ttsIdbMeta.delete(key)) {
        scheduleTtsIdbIndexPersist(false);
      }
      return null;
    }

    let wavBuf = null;
    if (rec.wav instanceof ArrayBuffer) {
      wavBuf = rec.wav;
    } else if (ArrayBuffer.isView(rec.wav)) {
      wavBuf = rec.wav.buffer.slice(rec.wav.byteOffset, rec.wav.byteOffset + rec.wav.byteLength);
    }
    if (!wavBuf || wavBuf.byteLength < 64) return null;

    const canonical = {
      originalWav: wavBuf,
      isPatchableWav: Boolean(rec.isPatchableWav),
      mimeType: rec.mimeType || 'audio/wav',
      origSampleRate: Number(rec.origSampleRate) || 24000,
      blockAlign: Number(rec.blockAlign) || 2,
      sampleRateOffset: Number(rec.sampleRateOffset) || 24,
      byteRateOffset: Number(rec.byteRateOffset) || 28,
      numChannels: Number(rec.numChannels) || 1,
      bitsPerSample: Number(rec.bitsPerSample) || 16,
      sourceFmt: rec.sourceFmt || (rec.isPatchableWav ? 'wav' : 'mp3'),
      _cacheKey: key
    };

    // Update lightweight metadata index ONLY (never rewrites multi-MB WAV back to IDB on cache read)
    ttsIdbMeta.set(key, { size: wavBuf.byteLength, lastUsedAt: Date.now() });
    scheduleTtsIdbIndexPersist(false);

    if (!opts || !opts.skipRamCache) {
      putTtsCacheRam(key, canonical);
    }
    return canonical;
  }

  function putTtsCache(key, canonical) {
    if (!key || !canonical) return;
    canonical._cacheKey = key;
    putTtsCacheRam(key, canonical);
    if (!canonical.originalWav) return;
    const now = Date.now();
    const sizeBytes = canonical.originalWav.byteLength || 0;
    ttsIdbMeta.set(key, { size: sizeBytes, lastUsedAt: now });
    scheduleTtsIdbIndexPersist(false);

    const record = {
      key,
      wav: canonical.originalWav,
      isPatchableWav: Boolean(canonical.isPatchableWav),
      mimeType: canonical.mimeType || 'audio/wav',
      origSampleRate: canonical.origSampleRate || 24000,
      blockAlign: canonical.blockAlign || 2,
      sampleRateOffset: canonical.sampleRateOffset || 24,
      byteRateOffset: canonical.byteRateOffset || 28,
      numChannels: canonical.numChannels || 1,
      bitsPerSample: canonical.bitsPerSample || 16,
      sourceFmt: canonical.sourceFmt || (canonical.isPatchableWav ? 'wav' : 'mp3'),
      lastUsedAt: now
    };
    idbPut('ttsCache', record).then((saved) => {
      if (!saved) {
        if (ttsIdbMeta.delete(key)) scheduleTtsIdbIndexPersist(false);
        return;
      }
      pruneTtsCacheIdb();
    });
  }

  function getTtsCacheStats() {
    const ramCfg = getRamBudgetConfig();
    const idbCfg = getIdbBudgetConfig();
    let idbBytes = 0;
    ttsIdbMeta.forEach((m) => {
      idbBytes += Math.max(0, Number(m && m.size) || 0);
    });
    return {
      ramItems: ttsOriginalWavCache.size,
      ramBytes: computeRamCacheBytes(),
      ramBudgetBytes: ramCfg.maxBytes,
      ramMaxItems: ramCfg.maxItems,
      idbItems: ttsIdbMeta.size,
      idbBytes,
      idbBudgetBytes: idbCfg.maxBytes,
      idbMaxItems: idbCfg.maxItems,
      trackedMessages: ttsBufferedByMsgId.size
    };
  }

  /* ---- Language Detection & Strict Anti-Translation TTS Directives (Gemini Only) ---- */
  const ENGLISH_FUNCTION_WORD_RE = /\b(?:the|and|is|are|was|were|have|has|had|that|this|these|those|with|from|they|them|their|you|your|for|not|but|what|when|where|who|how|will|would|could|should|into|about|just|like|he|she|we|it)\b/i;

  const ttsUnsupportedParamsByModel = new Map();

  function getUnsupportedParamsSet(ttsId) {
    return ttsUnsupportedParamsByModel.get(ttsId) || null;
  }

  function markUnsupportedParams(ttsId, keys) {
    if (!ttsId || !keys) return;
    let set = ttsUnsupportedParamsByModel.get(ttsId);
    if (!set) {
      set = new Set();
      ttsUnsupportedParamsByModel.set(ttsId, set);
    }
    keys.forEach((k) => {
      if (k) set.add(k);
    });
  }

  function detectCyrillicLanguage(plainText, fallbackLang) {
    if (/[\u0404\u0454\u0406\u0456\u0407\u0457\u0490\u0491]/.test(plainText)) {
      return { code: 'uk', name: 'Ukrainian', script: 'cyrillic' };
    }
    if (/[\u040E\u045E]/.test(plainText)) {
      return { code: 'be', name: 'Belarusian', script: 'cyrillic' };
    }
    if (/[\u0402\u0452\u0408\u0458\u0409\u0459\u040A\u045A\u040B\u045B\u040F\u045F]/.test(plainText)) {
      return { code: 'sr', name: 'Serbian', script: 'cyrillic' };
    }
    if (fallbackLang && fallbackLang.script === 'cyrillic' && fallbackLang.code) {
      return fallbackLang;
    }
    return { code: 'ru', name: 'Russian', script: 'cyrillic' };
  }

  function detectLatinLanguage(plainText, fallbackLang) {
    const lower = plainText.toLowerCase();
    if (/[\u0105\u0107\u0119\u0142\u0144\u015B\u017A\u017C]/.test(lower)) {
      return { code: 'pl', name: 'Polish', script: 'latin' };
    }
    if (/[\u011F\u0131\u015F]/.test(lower)) {
      return { code: 'tr', name: 'Turkish', script: 'latin' };
    }
    if (/[\u00DF]/.test(lower) || (/\b(?:und|nicht|ist|das|der|die|ein|eine|mit|auf|ich|wir)\b/.test(lower) && /[\u00E4\u00F6\u00FC]/.test(lower))) {
      return { code: 'de', name: 'German', script: 'latin' };
    }
    if (/[\u00E3\u00F5]/.test(lower) || /\b(?:voc\u00EA|n\u00E3o|tamb\u00E9m|para|com|isso|est\u00E1)\b/.test(lower)) {
      return { code: 'pt', name: 'Portuguese', script: 'latin' };
    }
    if (/[\u00F1\u00BF\u00A1]/.test(lower) || /\b(?:que|para|pero|como|est\u00E1|tambien|tambi\u00E9n|porque|cuando)\b/.test(lower)) {
      return { code: 'es', name: 'Spanish', script: 'latin' };
    }
    if (/[\u0153\u00E0\u00E8\u00E9\u00EA\u00E7\u00F9]/.test(lower) && /\b(?:les|des|une|est|dans|pour|avec|pas|que|qui|c'est|mais)\b/.test(lower)) {
      return { code: 'fr', name: 'French', script: 'latin' };
    }
    if (/\b(?:che|non|per|una|sono|con|questo|quello|anche|perch\u00E9)\b/.test(lower)) {
      return { code: 'it', name: 'Italian', script: 'latin' };
    }
    if (ENGLISH_FUNCTION_WORD_RE.test(lower)) {
      return { code: 'en', name: 'English', script: 'latin' };
    }
    if (fallbackLang && fallbackLang.script === 'latin' && fallbackLang.code) {
      return fallbackLang;
    }
    return { code: '', name: '', script: 'latin' };
  }

  function detectTtsLanguage(rawText, fallbackLang = null) {
    const plain = String(rawText || '')
      .replace(TTS_ANY_TOKEN_RE, ' ')
      .replace(BRACKET_CLUSTER_RE, ' ')
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!plain) return fallbackLang || { code: '', name: '', script: '' };

    const cyrillic = (plain.match(/[\u0400-\u04FF]/g) || []).length;
    const latin = (plain.match(/[A-Za-z\u00C0-\u024F]/g) || []).length;
    const kana = (plain.match(/[\u3040-\u30FF]/g) || []).length;
    const hangul = (plain.match(/[\uAC00-\uD7AF]/g) || []).length;
    const han = (plain.match(/[\u4E00-\u9FFF]/g) || []).length;
    const arabic = (plain.match(/[\u0600-\u06FF]/g) || []).length;
    const hebrew = (plain.match(/[\u0590-\u05FF]/g) || []).length;
    const devanagari = (plain.match(/[\u0900-\u097F]/g) || []).length;
    const greek = (plain.match(/[\u0370-\u03FF]/g) || []).length;
    const thai = (plain.match(/[\u0E00-\u0E7F]/g) || []).length;

    const totalLetters = cyrillic + latin + kana + hangul + han + arabic + hebrew + devanagari + greek + thai;
    if (totalLetters === 0) {
      return fallbackLang || { code: '', name: '', script: '' };
    }

    // Prioritize Cyrillic whenever Russian/Cyrillic text contains English tech terms or brand names
    if (cyrillic > 0) {
      const cyrRatio = cyrillic / totalLetters;
      const fallbackIsCyrillic = Boolean(fallbackLang && fallbackLang.script === 'cyrillic');
      if (
        cyrillic >= latin ||
        (fallbackIsCyrillic && (cyrillic >= 2 || totalLetters <= 24)) ||
        (cyrillic >= 4 && (cyrRatio >= 0.35 || !ENGLISH_FUNCTION_WORD_RE.test(plain)))
      ) {
        return detectCyrillicLanguage(plain, fallbackLang);
      }
    }

    if (kana > 0 && kana + han >= latin) return { code: 'ja', name: 'Japanese', script: 'cjk' };
    if (hangul > 0 && hangul >= latin) return { code: 'ko', name: 'Korean', script: 'hangul' };
    if (han > 0 && han >= latin) return { code: 'zh', name: 'Chinese', script: 'cjk' };
    if (arabic > 0 && arabic >= latin) return { code: 'ar', name: 'Arabic', script: 'arabic' };
    if (hebrew > 0 && hebrew >= latin) return { code: 'he', name: 'Hebrew', script: 'hebrew' };
    if (devanagari > 0 && devanagari >= latin) return { code: 'hi', name: 'Hindi', script: 'devanagari' };
    if (greek > 0 && greek >= latin) return { code: 'el', name: 'Greek', script: 'greek' };
    if (thai > 0 && thai >= latin) return { code: 'th', name: 'Thai', script: 'thai' };

    if (latin > 0) {
      return detectLatinLanguage(plain, fallbackLang);
    }

    return fallbackLang || { code: '', name: '', script: '' };
  }

  function resolveGeminiTtsSystemPrompt(rawPrompt, langInfo) {
    const raw = String(rawPrompt || '').replace(/\r\n/g, '\n').trim();
    if (!raw) return '';
    const langName = (langInfo && langInfo.name) ? String(langInfo.name).trim() : '';
    let resolved = raw;
    if (langName) {
      resolved = resolved.replace(/\{\{\s*lang\s*\}\}/gi, langName);
    } else {
      resolved = resolved
        .replace(/\bnative\s+\{\{\s*lang\s*\}\}/gi, 'native')
        .replace(/\{\{\s*lang\s*\}\}/gi, 'the exact written language');
    }
    return resolved.trim();
  }

  // Fallback language lock used only when Dynamic TTS Tagging is turned OFF on Gemini TTS
  function buildTtsLanguageInstructions(langInfo, hasBracketTags) {
    const parts = [
      'CRITICAL SPEECH RULES: Read the input text strictly verbatim, word for word, in the exact language it is written in. NEVER translate, paraphrase, rewrite, add, or omit any words. NEVER switch the main spoken language.'
    ];

    if (langInfo && langInfo.name) {
      parts.push(
        `PRIMARY LANGUAGE: ${langInfo.name}. Speak with natural, authentic native ${langInfo.name} pronunciation, phonetics, and cadence throughout the entire utterance. When isolated foreign words, technical terms, acronyms, or brand names appear inside ${langInfo.name} text, pronounce only those specific foreign words naturally and IMMEDIATELY return to native ${langInfo.name} without translating the surrounding text and without carrying any foreign accent onto ${langInfo.name} words.`
      );
    } else {
      parts.push(
        'Maintain authentic native pronunciation for the exact written language. When isolated foreign words, technical terms, acronyms, or brand names appear, pronounce only those specific words naturally and immediately return to the surrounding text language without translating or carrying over a foreign accent.'
      );
    }

    if (hasBracketTags) {
      parts.push(
        'Treat square-bracket tokens like [softly] or [sigh] strictly as silent vocal delivery cues: never read them aloud, and never allow English cue words to switch the spoken language to English.'
      );
    }

    return parts.join(' ');
  }

  function buildTtsChunkCacheKey(signature, chunkText, langInfo, isGemini, geminiSysPromptKey = '') {
    if (isGemini) {
      const langTag = (langInfo && langInfo.code) ? langInfo.code : 'auto';
      const sysPart = geminiSysPromptKey ? `::${geminiSysPromptKey}` : '';
      return `v9::${signature}::${langTag}${sysPart}::${chunkText}`;
    }
    return `v7::${signature}::${chunkText}`;
  }

  const OPENAI_DIRECT_TTS_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'];

  function decodeBase64ToArrayBuffer(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const bin = atob(clean);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  function resolveDirectTtsModelId(ep, snapTtsId) {
    const explicit = String((ep && ep.model) || '').trim();
    if (!ep || ep.isOpenRouter) return explicit || snapTtsId || state.ttsId;
    if (ep.mode === 'self_host') return explicit || 'tts-1';
    const prov = String(ep.provider || '').toLowerCase();
    if (prov === 'gemini') {
      const m = explicit ? explicit.replace(/^(?:models|google)\//i, '').replace(/:free$/i, '') : '';
      return m || 'gemini-3.8-flash-lite-tts';
    }
    if (prov === 'openai') {
      const m = explicit ? explicit.replace(/^openai\//i, '').replace(/:free$/i, '') : '';
      return m || 'gpt-4o-mini-tts';
    }
    if (prov === 'mistral') {
      const m = explicit ? explicit.replace(/^(?:mistralai|mistral)\//i, '').replace(/:free$/i, '') : '';
      return m || 'voxtral-mini-tts-3-0';
    }
    if (prov === 'xai') {
      const m = explicit ? explicit.replace(/^(?:x-ai|xai)\//i, '').replace(/:free$/i, '') : '';
      return m || 'grok-voice-tts-1.0';
    }
    if (prov === 'elevenlabs') {
      const m = explicit ? explicit.replace(/^elevenlabs\//i, '').replace(/:free$/i, '') : '';
      return m || ELEVEN_BYOK_MODEL_ID;
    }
    if (prov === 'fish') {
      const m = explicit ? explicit.replace(/^fish-audio\//i, '').replace(/:free$/i, '') : '';
      return m || 's2.1-pro';
    }
    return explicit || snapTtsId || 'tts-1';
  }

  function resolveDirectElevenVoiceId(rawCandidate) {
    const clean = String(rawCandidate || '').trim();
    const list = (Array.isArray(state.elevenByokVoices) && state.elevenByokVoices.length > 0)
      ? state.elevenByokVoices
      : ELEVENLABS_BYOK_FALLBACK_VOICES;
    if (clean) {
      const lower = clean.toLowerCase();
      const byId = list.find((v) => v && String(v.id || '').toLowerCase() === lower);
      if (byId && byId.id) return byId.id;
      const byName = list.find((v) => v && String(v.name || '').toLowerCase() === lower);
      if (byName && byName.id) return byName.id;
      // Only pass through raw string if it isn't obviously a Gemini/Grok/OpenAI default voice name
      const foreignNames = GEMINI_VOICES.concat(GROK_FALLBACK_VOICES, OPENAI_DIRECT_TTS_VOICES).map((n) => n.toLowerCase());
      if (!foreignNames.includes(lower)) return clean;
    }
    return (list[0] && list[0].id) || '21m00Tcm4TlvDq8ikWAM';
  }

  /* ---- Unified Provider Fetcher (ALWAYS generates clean speed=1.0 -> Canonical WAV) ---- */
  async function fetchTtsChunkCanonicalWav(chunkText, reqCfg, signal) {
    const { ttsId, voiceApiId, voiceId, samples, sampleTranscript, samplingParams, signature, messageLang, geminiTtsSysPrompt, geminiUseRawSysPrompt, geminiSysPromptKey } = reqCfg;
    const ep = (reqCfg.endpoint && typeof reqCfg.endpoint === 'object')
      ? reqCfg.endpoint
      : getVoiceEndpointConfig(reqCfg.snapshot);
    const prof = getTtsProfile(ttsId);
    const isSelfHost = ep.mode === 'self_host';
    const isOpenRouterEp = Boolean(ep.isOpenRouter);
    const isGeminiDirect = Boolean(ep.mode === 'custom_api' && ep.protocol === 'gemini' && !isOpenRouterEp);
    const isGemini = (prof.provider === 'gemini' && isOpenRouterEp) || isGeminiDirect;
    const chunkLang = isGemini ? detectTtsLanguage(chunkText, messageLang || null) : null;
    const cacheKey = buildTtsChunkCacheKey(signature, chunkText, chunkLang, isGemini, geminiSysPromptKey || '');
    const cached = await getTtsCachePersistent(cacheKey);
    if (cached) {
      cached._cacheKey = cacheKey;
      return cached;
    }

    if (signal && signal.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const ttsModelMeta = TTS_MODELS.find((t) => t.id === ttsId) || null;
    const hasBracketTags = isGemini && /\[[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139}\]/.test(chunkText);
    const ttsInstructions = isGemini
      ? (geminiUseRawSysPrompt
        ? resolveGeminiTtsSystemPrompt(geminiTtsSysPrompt, chunkLang)
        : buildTtsLanguageInstructions(chunkLang, hasBracketTags))
      : '';
    let resp;
    let fallbackPcmRate = prof.pcmRate || 24000;
    let usedFmt = prof.format || 'mp3';

    const isHttpsPage = typeof window !== 'undefined' && window.location && window.location.protocol === 'https:';
    const cleanKeyFn = (k) => (typeof sanitizeApiKey === 'function' ? sanitizeApiKey(k || '') : String(k || '').trim());
    const formatTtsHttpError = (status, detail) => {
      const provLabel = ep.providerLabel || 'TTS';
      const srcPart = ep.keySource ? ` [${ep.keySource}]` : '';
      const suffix = detail ? `: ${detail}` : '';
      if (status === 401 || status === 403) {
        return `TTS unauthorized (${status}) for ${provLabel}${srcPart}${suffix || ': check API key'}`;
      }
      if (status === 404) {
        return `TTS endpoint/model not found (404) on ${provLabel}${suffix || ': check Base URL, Model ID, or Voice ID'}`;
      }
      return `TTS error (${status}) [${provLabel}]${suffix || ': synthesis failed'}`;
    };

    let directDecodedBuf = null;
    let directDecodedCt = '';

    if (ep.protocol === 'elevenlabs' || (ep.mode === 'app' && ttsId === 'elevenlabs-byok')) {
      const elKey = cleanKeyFn(ep.apiKey) || cleanKeyFn(state.apiKeys.elevenlabs);
      if (!elKey) {
        throw new Error('ElevenLabs Key is not set. Open Settings → AI Providers / API Keys or Persona Voice → Model, API Key and Self-Host.');
      }
      const elBase = (ep.baseUrl || 'https://api.elevenlabs.io/v1').replace(/\/+$/, '');
      if (/^http:\/\//i.test(elBase) && isHttpsPage) {
        throw new Error('ElevenLabs Endpoint URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.');
      }
      const elVoiceId = resolveDirectElevenVoiceId((ep.mode !== 'app' ? ep.voice : '') || voiceApiId || voiceId);
      const elModelId = ep.mode === 'app'
        ? ELEVEN_BYOK_MODEL_ID
        : resolveDirectTtsModelId(ep, ttsId);
      const bodyObj = {
        text: chunkText,
        model_id: elModelId
      };
      if (samplingParams && typeof samplingParams.seed === 'number') {
        bodyObj.seed = samplingParams.seed;
      }
      const elHeaders = {
        'Content-Type': 'application/json',
        Accept: 'audio/pcm, audio/mpeg',
        'xi-api-key': elKey
      };
      fallbackPcmRate = 24000;
      usedFmt = 'pcm';
      resp = await fetch(`${elBase}/text-to-speech/${encodeURIComponent(elVoiceId)}?output_format=pcm_24000`, {
        method: 'POST',
        headers: elHeaders,
        body: JSON.stringify(bodyObj),
        signal
      });
      // ElevenLabs Free/Starter tiers reject pcm_24000 (403/400) -> automatic fallback to mp3_44100_128
      if (!resp.ok && (resp.status === 400 || resp.status === 403)) {
        const fbResp = await fetch(`${elBase}/text-to-speech/${encodeURIComponent(elVoiceId)}?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: Object.assign({}, elHeaders, { Accept: 'audio/mpeg' }),
          body: JSON.stringify(bodyObj),
          signal
        });
        if (fbResp.ok) {
          resp = fbResp;
          fallbackPcmRate = 0;
          usedFmt = 'mp3';
        }
      }
    } else if (isGeminiDirect) {
      const gemKey = cleanKeyFn(ep.apiKey);
      if (!gemKey) {
        throw new Error('Google AI Studio API Key is not set. Open Settings → AI Providers / API Keys or Persona Voice → Model, API Key and Self-Host.');
      }
      const gemBase = (ep.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '').replace(/\/openai$/i, '');
      if (/^http:\/\//i.test(gemBase) && isHttpsPage) {
        throw new Error('Google AI Studio URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.');
      }
      const gemModel = resolveDirectTtsModelId(ep, ttsId);
      const rawGemVoice = String(ep.voice || voiceApiId || 'Puck').trim();
      const matchedGemVoice = GEMINI_VOICES.find((v) => v.toLowerCase() === rawGemVoice.toLowerCase()) || rawGemVoice || 'Puck';
      const genConfig = {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: matchedGemVoice }
          }
        }
      };
      if (samplingParams) {
        if (typeof samplingParams.temperature === 'number') genConfig.temperature = samplingParams.temperature;
        if (typeof samplingParams.topP === 'number') genConfig.topP = samplingParams.topP;
        if (typeof samplingParams.topK === 'number') genConfig.topK = samplingParams.topK;
        if (typeof samplingParams.seed === 'number') genConfig.seed = samplingParams.seed;
      }
      // Direct Google AI Studio Gemini TTS reads delivery/style direction from the prompt text
      // (systemInstruction is ignored or rejected on TTS models); separate notes from transcript cleanly.
      const gemPromptText = ttsInstructions
        ? `# DIRECTOR'S NOTES (silent delivery instructions — NEVER read aloud):\n${ttsInstructions}\n\n#### TRANSCRIPT (read strictly verbatim):\n${chunkText}`
        : chunkText;
      const gemBody = {
        contents: [{ role: 'user', parts: [{ text: gemPromptText }] }],
        generationConfig: genConfig
      };
      const gemUrl = `${gemBase}/models/${encodeURIComponent(gemModel)}:generateContent`;
      resp = await fetch(gemUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'x-goog-api-key': gemKey
        },
        body: JSON.stringify(gemBody),
        signal
      });
      if (resp.ok) {
        const gemJson = await resp.json();
        const parts = (gemJson && gemJson.candidates && gemJson.candidates[0] && gemJson.candidates[0].content && gemJson.candidates[0].content.parts) || [];
        const audioPart = parts.find((p) => p && p.inlineData && typeof p.inlineData.data === 'string' && p.inlineData.data.length > 0);
        if (!audioPart) {
          throw new Error('Google AI Studio TTS returned no audio data (check that Model ID supports AUDIO output, e.g. gemini-3.8-flash-lite-tts or gemini-2.5-flash-preview-tts)');
        }
        const mime = String(audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000').toLowerCase();
        const rateM = mime.match(/rate=(\d+)/i);
        fallbackPcmRate = rateM ? (parseInt(rateM[1], 10) || 24000) : 24000;
        usedFmt = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3' : (mime.includes('wav') ? 'wav' : 'pcm');
        directDecodedBuf = decodeBase64ToArrayBuffer(audioPart.inlineData.data);
        directDecodedCt = mime;
      }
    } else if (ep.protocol === 'xai' && ep.mode === 'custom_api' && !isOpenRouterEp) {
      const xaiKey = cleanKeyFn(ep.apiKey);
      if (!xaiKey) {
        throw new Error('xAI API Key is not set. Open Settings → AI Providers / API Keys or Persona Voice → Model, API Key and Self-Host.');
      }
      const xaiBase = (ep.baseUrl || 'https://api.x.ai/v1').replace(/\/+$/, '');
      const url = ep.speechUrl
        ? ep.speechUrl
        : (/\/tts$/i.test(xaiBase) ? xaiBase : `${xaiBase}/tts`);
      if (/^http:\/\//i.test(url) && isHttpsPage) {
        throw new Error('xAI TTS URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.');
      }
      const rawXaiVoice = String(ep.voice || voiceApiId || 'eve').trim().toLowerCase();
      const xaiVoice = (GEMINI_VOICES.some((v) => v.toLowerCase() === rawXaiVoice) && !ep.voice) ? 'eve' : (rawXaiVoice || 'eve');
      usedFmt = 'mp3';
      fallbackPcmRate = 0;
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg, audio/wav, */*',
          Authorization: `Bearer ${xaiKey}`
        },
        body: JSON.stringify({
          text: chunkText,
          voice_id: xaiVoice,
          output_format: { codec: 'mp3', sample_rate: 24000, bit_rate: 128000 }
        }),
        signal
      });
    } else if (ep.protocol === 'mistral' && ep.mode === 'custom_api' && !isOpenRouterEp) {
      const mKey = cleanKeyFn(ep.apiKey);
      if (!mKey) {
        throw new Error('Mistral API Key is not set. Open Settings → AI Providers / API Keys or Persona Voice → Model, API Key and Self-Host.');
      }
      const mBase = (ep.baseUrl || 'https://api.mistral.ai/v1').replace(/\/+$/, '');
      const url = ep.speechUrl
        ? ep.speechUrl
        : (/\/audio\/speech$/i.test(mBase) ? mBase : `${mBase}/audio/speech`);
      if (/^http:\/\//i.test(url) && isHttpsPage) {
        throw new Error('Mistral TTS URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.');
      }
      const mModel = resolveDirectTtsModelId(ep, ttsId);
      const rawMVoice = String(ep.voice || voiceApiId || '').trim();
      const mVoice = (GEMINI_VOICES.some((v) => v.toLowerCase() === rawMVoice.toLowerCase()) && !ep.voice)
        ? MISTRAL_VOXTRAL3_FALLBACK_VOICES[0]
        : (rawMVoice || MISTRAL_VOXTRAL3_FALLBACK_VOICES[0]);
      usedFmt = 'wav';
      fallbackPcmRate = 0;
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, audio/wav, audio/mpeg, */*',
          Authorization: `Bearer ${mKey}`
        },
        body: JSON.stringify({
          model: mModel,
          input: chunkText,
          voice_id: mVoice,
          response_format: 'wav'
        }),
        signal
      });
      if (resp.ok) {
        const mCt = (resp.headers.get('content-type') || '').toLowerCase();
        if (mCt.includes('application/json')) {
          const mJson = await resp.json();
          const b64 = mJson && typeof mJson.audio_data === 'string' ? mJson.audio_data : '';
          if (!b64) {
            throw new Error('Mistral TTS returned empty audio_data');
          }
          directDecodedBuf = decodeBase64ToArrayBuffer(b64);
          directDecodedCt = 'audio/wav';
        }
      }
    } else if (ep.protocol === 'fish' && ep.mode === 'custom_api' && !isOpenRouterEp) {
      const fishKey = cleanKeyFn(ep.apiKey);
      if (!fishKey) {
        throw new Error('Fish Audio API Key is not set in Persona Voice → Model, API Key and Self-Host.');
      }
      const fishBase = (ep.baseUrl || 'https://api.fish.audio/v1').replace(/\/+$/, '');
      const url = ep.speechUrl
        ? ep.speechUrl
        : (/\/tts$/i.test(fishBase) ? fishBase : `${fishBase}/tts`);
      if (/^http:\/\//i.test(url) && isHttpsPage) {
        throw new Error('Fish Audio URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.');
      }
      usedFmt = 'mp3';
      fallbackPcmRate = 0;
      const bodyObj = {
        text: chunkText,
        format: 'mp3'
      };
      const refId = String(ep.voice || voiceId || '').trim();
      if (refId) bodyObj.reference_id = refId;
      if (samplingParams && typeof samplingParams.temperature === 'number') bodyObj.temperature = samplingParams.temperature;
      if (samplingParams && typeof samplingParams.topP === 'number') bodyObj.top_p = samplingParams.topP;
      const fishModelHdr = String(ep.model || '').trim().replace(/^fish-audio\//i, '').replace(/:free$/i, '');
      const fishHeaders = {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg, audio/wav, */*',
        Authorization: `Bearer ${fishKey}`
      };
      if (fishModelHdr) fishHeaders.model = fishModelHdr;
      resp = await fetch(url, {
        method: 'POST',
        headers: fishHeaders,
        body: JSON.stringify(bodyObj),
        signal
      });
    } else {
      let url = `${OPENROUTER_API_BASE}/audio/speech`;
      let apiKey = cleanKeyFn(ep.apiKey);
      const isOpenRouter = isOpenRouterEp;

      if (isSelfHost) {
        const target = String(ep.speechUrl || ep.baseUrl || '').trim().replace(/\/+$/, '');
        if (!target) {
          throw new Error('Self-Host TTS Base URL is not set. Open Persona Voice → Preset Settings → Model, API Key and Self-Host.');
        }
        if (/^http:\/\//i.test(target) && isHttpsPage) {
          throw new Error('Self-Host TTS URL uses http:// from an HTTPS page (blocked by Mixed Content). Use an https:// proxy/tunnel.');
        }
        url = ep.speechUrl ? ep.speechUrl : (/\/audio\/speech$/i.test(target) ? target : `${target}/audio/speech`);
      } else if (ep.mode === 'custom_api') {
        const target = String(ep.speechUrl || ep.baseUrl || '').trim().replace(/\/+$/, '');
        if (!target) {
          throw new Error('TTS Endpoint URL is required for this API key. Pick a provider preset or enter a URL in Persona Voice → Model, API Key and Self-Host.');
        }
        if (/^http:\/\//i.test(target) && isHttpsPage) {
          throw new Error(`${ep.providerLabel || 'Voice API'} URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.`);
        }
        url = ep.speechUrl ? ep.speechUrl : (/\/audio\/speech$/i.test(target) ? target : `${target}/audio/speech`);
        if (!apiKey && ep.provider !== 'custom') {
          throw new Error(`${ep.providerLabel || 'Voice API'} key is not set. Open Persona Voice → Preset Settings → Model, API Key and Self-Host.`);
        }
      } else {
        const orFallback = !apiKey && typeof findGlobalKeyForProvider === 'function'
          ? findGlobalKeyForProvider('openrouter')
          : null;
        apiKey = apiKey || cleanKeyFn(state.apiKeys.openrouter) || (orFallback && orFallback.apiKey) || '';
        if (!apiKey) {
          throw new Error('OpenRouter Key is not set. Open Settings and enter your OpenRouter Key.');
        }
      }

      const headers = {
        'Content-Type': 'application/json',
        Accept: 'audio/wav, audio/mpeg, audio/pcm, */*'
      };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      if (isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'Bossbucket';
      }

      // Prepare stateless voice cloning reference (OpenRouter Fish Audio & HeyGen Voice) once before format loop
      let inputReferences = null;
      if (isOpenRouter && prof.caps && prof.caps.samples && Array.isArray(samples) && samples.length > 0) {
        const refDataUrl = await buildSingleReferenceAudioDataUrl(samples, prof.maxSampleSec || 30);
        if (refDataUrl) {
          inputReferences = [{ type: 'input_audio', input_audio: { data: refDataUrl } }];
          if (prof.caps.sampleTranscript) {
            const cleanTr = String(sampleTranscript || '').trim();
            if (cleanTr) {
              inputReferences.push({ type: 'text', text: cleanTr });
            }
          }
        }
      }

      const attemptOrder = [];
      if (isSelfHost || (!isOpenRouter && prof.provider === 'openai_custom')) {
        ['wav', 'mp3', ''].forEach((cand) => attemptOrder.push(cand));
      } else {
        const primaryFmt = resolvePreferredTtsFormat(ttsId);
        attemptOrder.push(primaryFmt);
        const fallbackFmts = prof.provider === 'gemini'
          ? ['wav', 'pcm', '']
          : (prof.provider === 'heygen' ? ['pcm', ''] : ['mp3', 'pcm', '']);
        fallbackFmts.forEach((cand) => {
          if (!attemptOrder.includes(cand)) attemptOrder.push(cand);
        });
      }

      let lastErrDetail = '';
      let lastErrStatus = 0;
      const droppedOptions = new Set(getUnsupportedParamsSet(ttsId) || []);
      const newlyDropped = new Set();
      let paramDropRetries = 0;
      const MAX_PARAM_DROP_RETRIES = 6;
      let budgetRetries = 0;
      const MAX_BUDGET_RETRIES = 3;
      let transientRetries = 0;
      const MAX_TRANSIENT_RETRIES = 2;

      const waitAbortable = (ms) => new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
          const ae = new Error('Aborted');
          ae.name = 'AbortError';
          reject(ae);
          return;
        }
        const onAbort = () => {
          clearTimeout(tid);
          const ae = new Error('Aborted');
          ae.name = 'AbortError';
          reject(ae);
        };
        const tid = setTimeout(() => {
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
      });

      for (let aIdx = 0; aIdx < attemptOrder.length; aIdx++) {
        if (signal && signal.aborted) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const chosenFmt = attemptOrder[aIdx];
        usedFmt = chosenFmt || 'auto';
        fallbackPcmRate = (chosenFmt === 'pcm' || prof.format === 'pcm') ? (prof.pcmRate || 24000) : 0;

        // Server always produces 1.0x audio (Fish Audio & Self-Host never receive unnecessary params)
        const effectiveModelId = isOpenRouter ? (ttsId || 'tts-1') : resolveDirectTtsModelId(ep, ttsId);
        const payload = {
          model: effectiveModelId,
          input: chunkText
        };
        if (isOpenRouter && prof.sendServerSpeed && prof.provider !== 'fish') {
          payload.speed = 1.0;
        }
        if (chosenFmt) {
          payload.response_format = chosenFmt;
        }

        if (inputReferences) {
          // OpenRouter spec: voice and input_references are mutually exclusive for cloning models
          payload.input_references = inputReferences;
        } else if (isOpenRouter && prof.caps && prof.caps.voiceId && !ep.voice && voiceId) {
          payload.voice = voiceId;
        } else if (!isOpenRouter && ep.provider === 'openai') {
          const candOaiVoice = String(ep.voice || '').trim().toLowerCase();
          if (candOaiVoice) {
            payload.voice = candOaiVoice;
          } else {
            const snapLower = String(voiceApiId || '').trim().toLowerCase();
            payload.voice = OPENAI_DIRECT_TTS_VOICES.includes(snapLower) ? snapLower : 'alloy';
          }
        } else if (isSelfHost || ep.mode === 'custom_api') {
          const customVoiceVal = String(ep.voice || voiceApiId || voiceId || '').trim();
          if (customVoiceVal) payload.voice = customVoiceVal;
        } else if (prof.caps && prof.caps.voiceId && voiceId) {
          payload.voice = voiceId;
        } else if (voiceApiId) {
          payload.voice = voiceApiId;
        }

        // Send anti-translation / primary-language lock directive & language code strictly for Gemini TTS only
        if (isGemini) {
          if (ttsInstructions && !droppedOptions.has('instructions')) {
            payload.instructions = ttsInstructions;
          }
          if (chunkLang && chunkLang.code && !droppedOptions.has('language')) {
            payload.language = chunkLang.code;
          }
        }

        // Send active sampling/seed params at top-level payload (never to Self-Host or OpenAI direct /audio/speech)
        if (!isSelfHost && ep.provider !== 'openai' && samplingParams && !droppedOptions.has('__all_sampling__')) {
          if (typeof samplingParams.temperature === 'number' && !droppedOptions.has('temperature')) {
            payload.temperature = samplingParams.temperature;
          }
          if (typeof samplingParams.topP === 'number' && !droppedOptions.has('top_p')) {
            payload.top_p = samplingParams.topP;
          }
          if (typeof samplingParams.topK === 'number' && !droppedOptions.has('top_k')) {
            payload.top_k = samplingParams.topK;
          }
          if (typeof samplingParams.seed === 'number' && !droppedOptions.has('seed')) {
            payload.seed = samplingParams.seed;
          }
        }

        try {
          resp = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal
          });
        } catch (netErr) {
          if ((signal && signal.aborted) || (netErr && netErr.name === 'AbortError')) {
            throw netErr;
          }
          if (transientRetries < MAX_TRANSIENT_RETRIES) {
            transientRetries += 1;
            await waitAbortable(350 * transientRetries);
            aIdx -= 1;
            continue;
          }
          throw netErr;
        }

        if (isOpenRouter) captureRateLimitHeaders(resp.headers, ttsId);

        if (resp.ok) {
          const okCt = (resp.headers.get('content-type') || '').toLowerCase();
          if (okCt.includes('text/html') || okCt.includes('application/json') || okCt.includes('text/plain')) {
            const badDetail = await parseResponseErrorText(resp);
            if (transientRetries < MAX_TRANSIENT_RETRIES) {
              transientRetries += 1;
              await waitAbortable(400 * transientRetries);
              aIdx -= 1;
              continue;
            }
            throw new Error(`TTS error: ${badDetail || 'invalid audio response'}`);
          }
          if (aIdx > 0) saveTtsFormatOverride(ttsId, chosenFmt);
          if (newlyDropped.size > 0) markUnsupportedParams(ttsId, newlyDropped);
          break;
        }

        lastErrStatus = resp.status;
        lastErrDetail = await parseResponseErrorText(resp);
        const lowerErr = String(lastErrDetail || '').toLowerCase();

        const isFormatRejection =
          (resp.status === 400 || resp.status === 415 || resp.status === 422) &&
          (
            lowerErr.includes('format') ||
            lowerErr.includes('wav') ||
            lowerErr.includes('pcm') ||
            lowerErr.includes('mp3') ||
            lowerErr.includes('codec') ||
            lowerErr.includes('mime')
          );

        // Gracefully drop unsupported optional keys if upstream rejects them (preserving instructions as long as possible)
        if (
          !isFormatRejection &&
          paramDropRetries < MAX_PARAM_DROP_RETRIES &&
          (resp.status === 400 || resp.status === 422)
        ) {
          let droppedAny = false;
          const dropKey = (k) => {
            if (!droppedOptions.has(k)) {
              droppedOptions.add(k);
              newlyDropped.add(k);
              droppedAny = true;
            }
          };

          if (Object.prototype.hasOwnProperty.call(payload, 'instructions') && (lowerErr.includes('instructions') || lowerErr.includes('instruction'))) {
            dropKey('instructions');
          }
          if (Object.prototype.hasOwnProperty.call(payload, 'language') && (lowerErr.includes('language_code') || lowerErr.includes('language'))) {
            dropKey('language');
          }
          ['top_k', 'top_p', 'temperature', 'seed'].forEach((k) => {
            if (Object.prototype.hasOwnProperty.call(payload, k) && (lowerErr.includes(k) || lowerErr.includes(k.replace('_', '')))) {
              dropKey(k);
            }
          });

          const isGenericParamRejection =
            lowerErr.includes('provider.options') ||
            lowerErr.includes('unrecognized') ||
            lowerErr.includes('unknown field') ||
            lowerErr.includes('additional properties') ||
            lowerErr.includes('extra_forbidden') ||
            lowerErr.includes('invalid parameter') ||
            lowerErr.includes('unsupported parameter') ||
            (
              !lowerErr.includes('voice') &&
              !lowerErr.includes('model') &&
              !lowerErr.includes('credit') &&
              !lowerErr.includes('balance') &&
              !lowerErr.includes('quota') &&
              !lowerErr.includes('rate limit') &&
              !lowerErr.includes('api key') &&
              !lowerErr.includes('unauthorized')
            );

          if (!droppedAny && isGenericParamRejection) {
            // Prioritized stepwise drop: language -> instructions -> sampling params
            if (Object.prototype.hasOwnProperty.call(payload, 'language')) {
              dropKey('language');
            } else if (Object.prototype.hasOwnProperty.call(payload, 'instructions')) {
              dropKey('instructions');
            } else if (
              samplingParams &&
              !droppedOptions.has('__all_sampling__') &&
              (
                Object.prototype.hasOwnProperty.call(payload, 'temperature') ||
                Object.prototype.hasOwnProperty.call(payload, 'top_p') ||
                Object.prototype.hasOwnProperty.call(payload, 'top_k') ||
                Object.prototype.hasOwnProperty.call(payload, 'seed')
              )
            ) {
              dropKey('__all_sampling__');
            }
          }

          if (droppedAny) {
            paramDropRetries += 1;
            aIdx -= 1;
            continue;
          }
        }

        // OpenRouter/provider concurrent credit-hold collision (402 while LLM SSE stream is still reserving max_tokens)
        const isFundsHoldErr =
          resp.status === 402 ||
          /exceed.{0,28}(?:available\s+funds|balance|credits|limit)|more\s+credits|insufficient\s+(?:funds|credits|balance)/i.test(lowerErr);

        if (isFundsHoldErr && budgetRetries < MAX_BUDGET_RETRIES) {
          budgetRetries += 1;
          if (state.generatingMsgId) {
            // Wait up to 4s for the concurrent LLM stream to finish and release its upfront OpenRouter reservation
            const waitStart = Date.now();
            while (state.generatingMsgId && (Date.now() - waitStart) < 4000) {
              await waitAbortable(220);
            }
            await waitAbortable(450);
          } else {
            await waitAbortable(650 * budgetRetries);
          }
          aIdx -= 1;
          continue;
        }

        const isTransientStatus =
          resp.status === 408 ||
          resp.status === 429 ||
          (resp.status >= 500 && resp.status <= 599);

        if (isTransientStatus && transientRetries < MAX_TRANSIENT_RETRIES) {
          transientRetries += 1;
          await waitAbortable(450 * transientRetries);
          aIdx -= 1;
          continue;
        }

        const isUnsupportedFmtFallback =
          isFormatRejection ||
          ((resp.status === 400 || resp.status === 415 || resp.status === 422) && lowerErr.includes('unsupported'));

        if (!isUnsupportedFmtFallback || aIdx === attemptOrder.length - 1) {
          throw new Error(formatTtsHttpError(lastErrStatus, lastErrDetail));
        }
      }
    }

    if (!resp.ok) {
      const detail = await parseResponseErrorText(resp);
      throw new Error(formatTtsHttpError(resp.status, detail));
    }

    let contentType = directDecodedCt || (resp.headers.get('content-type') || '').toLowerCase();
    let rawBuf = directDecodedBuf;
    if (!rawBuf) {
      if (contentType.includes('text/html') || contentType.includes('application/json') || contentType.includes('text/plain')) {
        const badBody = await parseResponseErrorText(resp);
        throw new Error(`TTS error: ${badBody || 'invalid audio response'}`);
      }
      rawBuf = await resp.arrayBuffer();
    }
    if (!rawBuf || rawBuf.byteLength < 64) {
      throw new Error('TTS returned empty audio');
    }

    const canonical = await ingestToCanonicalWav(rawBuf, contentType, fallbackPcmRate);
    canonical.sourceFmt = usedFmt || (canonical.isPatchableWav ? 'wav' : 'mp3');
    putTtsCache(cacheKey, canonical);

    const estCost = (isOpenRouterEp && ttsModelMeta && ttsModelMeta.usdPer1MChars)
      ? (chunkText.length / 1000000) * ttsModelMeta.usdPer1MChars
      : 0;
    recordUsageEntry({
      type: 'tts',
      provider: ep.provider || (isOpenRouterEp ? 'openrouter' : 'custom'),
      providerLabel: ep.providerLabel || '',
      isOpenRouter: Boolean(isOpenRouterEp),
      modelId: ttsId,
      modelLabel: ttsModelMeta ? ttsModelMeta.name : (ep.providerLabel ? `${ep.providerLabel}: ${ttsId}` : ttsId),
      chars: chunkText.length,
      cost: estCost,
      isFree: !isOpenRouterEp || (ttsModelMeta ? ttsModelMeta.usdPer1MChars === 0 : true)
    });
    bus.emit('usage:added');

    return canonical;
  }

  /* =========================================================================
     LAYER 4: PROVIDER-AGNOSTIC SINGLE-<audio> PLAYER & SCRUB BAR
     ========================================================================= */
  const pendingRevokeBlobTimers = new Map();

  function flushPendingBlobUrlRevocations() {
    pendingRevokeBlobTimers.forEach((tid, url) => {
      clearTimeout(tid);
      try { URL.revokeObjectURL(url); } catch (_) {}
    });
    pendingRevokeBlobTimers.clear();
  }

  function revokeActiveTtsBlobUrl(deferMs = 0, flushDeferred = false) {
    if (flushDeferred) {
      flushPendingBlobUrlRevocations();
    }
    if (!state.ttsActiveBlobUrl) return;
    const oldUrl = state.ttsActiveBlobUrl;
    state.ttsActiveBlobUrl = null;
    if (deferMs > 0) {
      const tid = setTimeout(() => {
        pendingRevokeBlobTimers.delete(oldUrl);
        try { URL.revokeObjectURL(oldUrl); } catch (_) {}
      }, deferMs);
      pendingRevokeBlobTimers.set(oldUrl, tid);
    } else {
      try { URL.revokeObjectURL(oldUrl); } catch (_) {}
    }
  }

  function applyAudioRateSafely(audioEl, rate) {
    setPreservesPitch(audioEl, true);
    try { audioEl.defaultPlaybackRate = rate; } catch (_) {}
    try { audioEl.playbackRate = rate; } catch (_) {}
  }

  /* =========================================================================
     LAYER 4A: SNAPSHOT-ISOLATED SINGLE-<audio> PLAYER & STREAMING TTS ENGINE
     ========================================================================= */
  let activeStreamSession = null;
  const stagedStreamSessions = new Map();
  const handledStreamMsgIds = new Set();
  let activePlaybackMeta = { sessionId: 0, isAuto: false, firstChunkInPlayer: false };

  function isAutoPlaybackBlockedBeforeStart(sessionId) {
    return Boolean(
      activePlaybackMeta.sessionId === sessionId &&
      activePlaybackMeta.isAuto &&
      !activePlaybackMeta.firstChunkInPlayer &&
      !state.autoTts
    );
  }

  function markFirstChunkInPlayer(sessionId) {
    if (activePlaybackMeta.sessionId === sessionId) {
      activePlaybackMeta.firstChunkInPlayer = true;
    }
    if (activeStreamSession && activeStreamSession.sessionId === sessionId) {
      activeStreamSession.firstChunkInPlayer = true;
    }
  }

  function cancelPendingAutoPlayback(reason = 'auto_tts_off') {
    let canceled = false;
    if (stagedStreamSessions.size > 0) {
      Array.from(stagedStreamSessions.entries()).forEach(([id, sess]) => {
        if (sess && sess.isAuto) {
          abortStreamPlayback(id, reason);
          canceled = true;
        }
      });
    }
    if (
      state.ttsPlayingMsgId &&
      activePlaybackMeta.sessionId === state.ttsSessionId &&
      activePlaybackMeta.isAuto &&
      !activePlaybackMeta.firstChunkInPlayer
    ) {
      stopActivePlayback(reason);
      canceled = true;
    } else if (!state.ttsPlayingMsgId && bgAutoPrimeActive) {
      clearBgPrime();
      releaseIdleAudioOnLifecycle();
    }
    return canceled;
  }

  function markStreamMsgHandled(msgId) {
    if (!msgId) return;
    if (handledStreamMsgIds.has(msgId)) handledStreamMsgIds.delete(msgId);
    handledStreamMsgIds.add(msgId);
    while (handledStreamMsgIds.size > 24) {
      handledStreamMsgIds.delete(handledStreamMsgIds.keys().next().value);
    }
  }

  function wakeStreamSession(session) {
    if (!session || typeof session.waitResolve !== 'function') return;
    const fn = session.waitResolve;
    session.waitResolve = null;
    try { fn(); } catch (_) {}
  }

  function waitForStreamProgress(session) {
    if (!session || session.aborted || session.streamEnded) return Promise.resolve();
    return new Promise((resolve) => {
      session.waitResolve = resolve;
    });
  }

  function clearActivePlaybackStateFields() {
    state.ttsAbortController = null;
    state.ttsCurrentChunk = null;
    state.ttsAppliedPitch = 1.0;
    state.ttsAppliedDspKey = '';
    state.ttsMessageGainAnchor = null;
    state.ttsPlayingMsgId = null;
    state.ttsStreamingMsgId = null;
    state.ttsPaused = false;
    state.ttsActiveModelId = null;
    state.ttsActiveVoiceApiId = null;
    state.ttsActiveSamplingKey = '';
    state.ttsActiveSignature = '';
    state.ttsActiveTagPackKey = '';
    state.ttsActiveSpeechMode = 'all';
    state.ttsActiveVoiceSnapshot = null;
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    activePlaybackMeta = { sessionId: 0, isAuto: false, firstChunkInPlayer: false };
    resetTtsScrubState();
  }

  function stopActivePlayback(reason = 'manual', opts = null) {
    const keepAudioWarm = Boolean(opts && opts.keepAudioWarm);
    const prevMsgId = state.ttsPlayingMsgId || state.ttsStreamingMsgId || (activeStreamSession && activeStreamSession.msgId) || null;
    const hadActive = Boolean(prevMsgId || state.ttsAbortController || activeStreamSession || ttsAudio.src);

    stopUiChime(false);
    state.ttsSessionId += 1;
    if (reason !== 'stream_start') {
      holdBeforePlay = false;
    }
    clearTimeout(state.ttsPitchRepatchTimer);
    state.ttsPitchRepatchTimer = null;

    if (reason === 'hf_interrupt') {
      abortAllStagedPlayback();
    }

    if (activeStreamSession) {
      const prevStream = activeStreamSession;
      activeStreamSession = null;
      prevStream.aborted = true;
      prevStream.streamEnded = true;
      if (prevStream.controller) {
        try { prevStream.controller.abort(); } catch (_) {}
      }
      wakeStreamSession(prevStream);
    }

    if (state.ttsAbortController) {
      const ctrl = state.ttsAbortController;
      state.ttsAbortController = null;
      try { ctrl.abort(); } catch (_) {}
    }

    state.ttsPendingSeek = null;
    state.ttsSeekInterrupt = null;
    state.ttsOnResumePrefetch = null;

    if (state.ttsResolveCurrentPlay) {
      const resolvePrev = state.ttsResolveCurrentPlay;
      state.ttsResolveCurrentPlay = null;
      try { resolvePrev(); } catch (_) {}
    }

    const isMicTransition = reason === 'mic_start' || reason === 'hf_interrupt';
    const hasRealTtsAudio = Boolean(
      prevMsgId ||
      (ttsAudio.src && !isSilentAudioSrc(ttsAudio.src))
    );
    activeChunkOnEnded = null;
    activeChunkOnError = null;
    if (!keepAudioWarm) {
      if (isMicTransition && !hasRealTtsAudio) {
        stopBgKeepalive();
        if (!ttsAudio.paused) pauseTtsAudioInternally();
        clearActivePlaybackStateFields();
        releaseAudioSessionToIdle(true);
      } else {
        detachAndUnloadTtsAudio();
        clearActivePlaybackStateFields();
        releaseAudioSessionToIdle(isMicTransition);
      }
    } else {
      clearActivePlaybackStateFields();
    }
    if (isMicTransition) {
      trimIdleTtsMemory({ preserveCurrent: false, aggressive: true });
    } else {
      enforceRamBudget({ preserveCurrent: false });
    }
    updateTtsIcons();

    if (hadActive && prevMsgId) {
      bus.emit('tts:stopped', { msgId: prevMsgId, reason: String(reason || 'manual') });
    }
  }

  function buildRequestConfigFromSnapshot(snapshot) {
    const snap = (snapshot && typeof snapshot === 'object') ? snapshot : buildVoiceSnapshot();
    const endpoint = (snap.endpoint && typeof snap.endpoint === 'object')
      ? snap.endpoint
      : getVoiceEndpointConfig(snap);
    const isCustomEp = endpoint.mode === 'custom_api' || endpoint.mode === 'self_host';
    const ttsId = isCustomEp
      ? resolveDirectTtsModelId(endpoint, snap.ttsId || state.ttsId)
      : (snap.ttsId || state.ttsId);
    const customVoice = isCustomEp ? String(endpoint.voice || '').trim() : '';
    const voiceApiId = customVoice || resolveVoiceApiId(ttsId, snap.voice);
    const voiceId = (isCustomEp && endpoint.protocol === 'fish' && customVoice)
      ? customVoice
      : String(snap.voiceId || '').trim();
    const samples = Array.isArray(snap.samples) ? snap.samples.slice() : [];
    const sampleTranscript = String(snap.sampleTranscript || '').trim();
    const samplingParams = snap.samplingParams || getActiveTtsSamplingParams(ttsId, snap);
    const samplingKey = snap.samplingKey !== undefined ? snap.samplingKey : formatTtsSamplingKey(samplingParams);
    const epSig = isCustomEp
      ? `::ep=${endpoint.mode}:${endpoint.provider || ''}:${hashShortString(endpoint.speechUrl || endpoint.baseUrl || '')}:${hashShortString(customVoice)}`
      : '';
    const signature = buildVoiceCacheTag(ttsId, voiceApiId, voiceId, samples, sampleTranscript, samplingKey) + epSig;
    const tagMode = getTtsTagMode(ttsId);
    const tpActive = isVoiceTagPackActive(ttsId, snap);
    const parsedTp = parseTagPack(snap.tagPack);
    const geminiUseRawSysPrompt = Boolean(tagMode === 'gemini' && snap.tagPackEnabled !== false);
    const geminiTtsSysPrompt = geminiUseRawSysPrompt ? parsedTp.ttsSystemPrompt : '';
    const geminiSysPromptKey = tagMode === 'gemini'
      ? (geminiUseRawSysPrompt
        ? (geminiTtsSysPrompt ? `tsp=${hashShortString(geminiTtsSysPrompt)}` : 'tsp=empty')
        : 'tsp=off')
      : '';
    const tpSig = tpActive
      ? (tagMode === 'gemini'
        ? `gemini:${geminiSysPromptKey}`
        : `${tagMode}:${getTagPackSignature(snap.tagPack)}`)
      : '';
    const tagPackKey = tpActive ? `1:${tpSig.length}:${hashShortString(tpSig)}` : '0';
    return {
      ttsId,
      voiceApiId,
      voiceId,
      samples,
      sampleTranscript,
      samplingParams,
      samplingKey,
      signature,
      tagPackKey,
      geminiTtsSysPrompt,
      geminiUseRawSysPrompt,
      geminiSysPromptKey,
      endpoint,
      snapshot: snap,
      messageLang: null
    };
  }

  function buildCurrentRequestConfig() {
    return buildRequestConfigFromSnapshot(buildVoiceSnapshot());
  }

  function applyLiveSpeedToPlayingAudio() {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    const safeSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));
    const appliedPitch = state.ttsAppliedPitch || 1.0;
    const rate = Math.max(0.5, Math.min(4.0, safeSpeed / appliedPitch));
    applyAudioRateSafely(ttsAudio, rate);
  }

  function startPatchedBlobOnAudio(sessionId, source, progress) {
    const { blob, appliedPitch, appliedDspKey, playbackRate, envelope } = source;
    activePlaybackEnvelope = envelope || null;
    state.ttsAppliedPitch = appliedPitch;
    state.ttsAppliedDspKey = appliedDspKey;
    state.ttsPitchChangedWhilePaused = false;

    const oldOnEnded = activeChunkOnEnded || ttsAudio.onended;
    const oldOnError = activeChunkOnError || ttsAudio.onerror;
    const nextUrl = URL.createObjectURL(blob);

    cancelPendingAudioSessionTimer();
    startBgKeepalive(false);
    ttsAudioBoundChunkIndex = -1;
    ttsAudioBoundUrl = '';
    state.ttsRepatching = true;
    ttsAudio.loop = false;
    try { ttsAudio.removeAttribute('loop'); } catch (_) {}
    let repatchMetaLoaded = false;
    ttsAudio.onloadedmetadata = () => {
      if (state.ttsSessionId !== sessionId || ttsAudio.src !== nextUrl) return;
      repatchMetaLoaded = true;
      if (progress > 0 && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
        try { ttsAudio.currentTime = Math.min(ttsAudio.duration - 0.05, progress * ttsAudio.duration); } catch (_) {}
      }
      ttsAudioBoundChunkIndex = state.ttsActiveChunkIndex;
      ttsAudioBoundUrl = nextUrl;
      state.ttsRepatching = false;
      applyAudioRateSafely(ttsAudio, playbackRate);
      updateScrubBarUI();
    };
    ttsAudio.onended = oldOnEnded;
    ttsAudio.onerror = oldOnError;
    ttsAudio.onplaying = () => {
      if (state.ttsSessionId === sessionId && ttsAudio.src === nextUrl) {
        if (repatchMetaLoaded) {
          ttsAudioBoundChunkIndex = state.ttsActiveChunkIndex;
          ttsAudioBoundUrl = nextUrl;
        }
        realAudioHasStartedPlaying = true;
        applyAudioRateSafely(ttsAudio, playbackRate);
        bus.emit('tts:playing', { msgId: state.ttsPlayingMsgId });
      }
    };
    markInternalAudioTransition(420);
    ttsAudio.muted = false;
    ttsAudio.volume = 1.0;
    applyAudioRateSafely(ttsAudio, playbackRate);
    ttsAudio.src = nextUrl;
    revokeActiveTtsBlobUrl(800);
    state.ttsActiveBlobUrl = nextUrl;
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  let activeRepatchSeq = 0;

  async function repatchPlayingChunkWithCurrentPitch(forcePlay = false) {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    // Safety guard: never repatch with mismatched TTS model/voice signature
    const curCfg = buildCurrentRequestConfig();
    if (state.ttsActiveSignature && state.ttsActiveSignature !== curCfg.signature) {
      stopActivePlayback('manual_voice_change');
      return;
    }
    if (state.ttsPaused && !forcePlay) {
      state.ttsPitchChangedWhilePaused = true;
      return;
    }

    const curDspKey = getCurrentTtsDspOptions().key;
    if (!forcePlay && state.ttsAppliedDspKey === curDspKey && ttsAudio.src && !isSilentAudioSrc(ttsAudio.src)) {
      return;
    }

    const myRepatchSeq = ++activeRepatchSeq;
    const sessionId = state.ttsSessionId;
    const targetChunk = state.ttsCurrentChunk;
    const getLiveProgress = () => {
      const rawTime = Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0
        ? ttsAudio.currentTime
        : (state.ttsPausedTime || 0);
      const rawDur = Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0
        ? ttsAudio.duration
        : (state.ttsPausedDuration || 0);
      return rawDur > 0 ? Math.max(0, Math.min(0.98, rawTime / rawDur)) : 0;
    };

    // Fast synchronous resume path from RAM DSP cache (zero await, stays inside iOS user gesture)
    const syncSource = tryBuildCachedPlaybackSourceSync(
      targetChunk,
      state.voiceDraft.speed,
      state.voiceDraft.pitch
    );
    if (syncSource) {
      startPatchedBlobOnAudio(sessionId, syncSource, getLiveProgress());
      return;
    }

    const asyncSource = await buildPatchedPlaybackSource(
      targetChunk,
      state.voiceDraft.speed,
      state.voiceDraft.pitch
    );
    if (
      myRepatchSeq !== activeRepatchSeq ||
      state.ttsSessionId !== sessionId ||
      state.ttsCurrentChunk !== targetChunk ||
      state.ttsPaused
    ) {
      return;
    }
    startPatchedBlobOnAudio(sessionId, asyncSource, getLiveProgress());
  }

  function pauseActivePlayback(opts = null) {
    if (!state.ttsPlayingMsgId || state.ttsPaused) return;
    const pausedMsgId = state.ttsPlayingMsgId;
    const isExternal = Boolean(opts && opts.external);
    const isHiddenOrInterrupted = Boolean(
      isAudioSessionExternallyInterrupted() ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    );
    if (Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0) {
      state.ttsPausedTime = ttsAudio.currentTime;
    }
    if (Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
      state.ttsPausedDuration = ttsAudio.duration;
    }
    state.ttsPaused = true;
    state.ttsPitchChangedWhilePaused = true;
    const keepHfSession = Boolean(state.handsFree && !(isExternal && isHiddenOrInterrupted));
    // In Hands-Free foreground, keep silent bgKeepaliveAudio alive for headset taps; otherwise yield completely
    detachAndUnloadTtsAudio(keepHfSession);
    enforceRamBudget({ preserveCurrent: true });
    if (keepHfSession) {
      startBgKeepalive(false);
      syncMediaSession('playing', pausedMsgId);
    } else {
      syncMediaSession('none');
      releaseAudioSessionToIdle(isExternal && isHiddenOrInterrupted);
    }
    updateTtsIcons();
    bus.emit('tts:paused', { msgId: pausedMsgId });
  }

  function resumeActivePlaybackIfCompatible() {
    if (!state.ttsPlayingMsgId || !state.ttsPaused || !state.ttsCurrentChunk) return false;
    const curCfg = buildCurrentRequestConfig();
    if (state.ttsActiveSignature !== curCfg.signature) return false;
    if ((state.ttsActiveTagPackKey || '') !== curCfg.tagPackKey) return false;
    const playingMsg = findMessageById(state.ttsPlayingMsgId);
    const expectedSpeechMode = playingMsg && playingMsg.role === 'user' ? 'all' : getActiveSpeechMode();
    if ((state.ttsActiveSpeechMode || 'all') !== expectedSpeechMode) return false;

    state.ttsPaused = false;
    updateTtsIcons();
    cancelPendingAudioSessionTimer();
    if (typeof state.ttsOnResumePrefetch === 'function') {
      const fn = state.ttsOnResumePrefetch;
      state.ttsOnResumePrefetch = null;
      try { fn(); } catch (_) {}
    }

    const desiredPitch = Math.max(0.75, Math.min(1.25, Number(state.voiceDraft.pitch) || 1.0));
    const pitchDiff = Math.abs(desiredPitch - (state.ttsAppliedPitch || 1.0));
    const dspChanged = state.ttsAppliedDspKey !== getCurrentTtsDspOptions().key;
    const needsReload = state.ttsPitchChangedWhilePaused || pitchDiff > 0.006 || dspChanged || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src);

    if (needsReload) {
      const hasSyncCache = Boolean(tryBuildCachedPlaybackSourceSync(
        state.ttsCurrentChunk,
        state.voiceDraft.speed,
        state.voiceDraft.pitch
      ));
      if (!hasSyncCache) {
        // Re-bless <audio> synchronously before async DSP re-render (e.g. if user moved pitch/DSP slider while paused)
        unlockAudioSyncInUserGesture(true);
      }
      repatchPlayingChunkWithCurrentPitch(true);
      return true;
    }

    startBgKeepalive(false);
    applyLiveSpeedToPlayingAudio();
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (state.ttsPlayingMsgId && !state.ttsPaused && state.ttsCurrentChunk) {
          repatchPlayingChunkWithCurrentPitch(true);
        }
      });
    }
    return true;
  }

  async function playCanonicalChunkOnSingleAudio(canonical, sessionId, onPlaybackStarted = null, startFrac = 0, startPaused = false, dspOverride = null, isHeldStart = false) {
    if (state.ttsSessionId !== sessionId || isAutoPlaybackBlockedBeforeStart(sessionId)) return 'aborted';

    const effSpeed = dspOverride && typeof dspOverride.speed === 'number' ? dspOverride.speed : state.voiceDraft.speed;
    const effPitch = dspOverride && typeof dspOverride.pitch === 'number' ? dspOverride.pitch : state.voiceDraft.pitch;

    // Synchronous RAM DSP cache hit avoids an extra microtask hop so handoffs stay inside the active iOS media event
    let source = tryBuildCachedPlaybackSourceSync(canonical, effSpeed, effPitch, dspOverride);
    if (!source) {
      source = await buildPatchedPlaybackSource(
        canonical,
        effSpeed,
        effPitch,
        dspOverride
      );
      if (state.ttsSessionId !== sessionId || isAutoPlaybackBlockedBeforeStart(sessionId)) return 'aborted';
    }
    const { blob, appliedPitch, appliedDspKey, playbackRate, envelope } = source;

    return new Promise((resolve, reject) => {
      if (state.ttsSessionId !== sessionId || isAutoPlaybackBlockedBeforeStart(sessionId)) {
        resolve('aborted');
        return;
      }

      state.ttsCurrentChunk = canonical;
      state.ttsAppliedPitch = appliedPitch;
      state.ttsAppliedDspKey = appliedDspKey;
      activePlaybackEnvelope = envelope || null;

      let settled = false;
      let startedNotified = false;
      const safeStartFrac = Math.max(0, Math.min(0.99, Number(startFrac) || 0));
      let startOffsetApplied = safeStartFrac <= 0;

      const notifyStarted = () => {
        if (startedNotified || state.ttsSessionId !== sessionId) return;
        startedNotified = true;
        if (typeof onPlaybackStarted === 'function') {
          try { onPlaybackStarted(); } catch (_) {}
        }
      };

      let cancelHandle = null;
      let seekHandle = null;
      let endWatchInterval = null;
      let nearEndTicks = 0;
      let lastWatchedTime = -1;
      const clearEndWatch = () => {
        if (endWatchInterval !== null) {
          clearInterval(endWatchInterval);
          endWatchInterval = null;
        }
      };
      const finish = (err, reason = 'ended') => {
        if (settled) return;
        settled = true;
        clearEndWatch();
        markInternalAudioTransition(260);
        if (state.ttsResolveCurrentPlay === cancelHandle) state.ttsResolveCurrentPlay = null;
        if (state.ttsSeekInterrupt === seekHandle) state.ttsSeekInterrupt = null;
        if (state.ttsOnResumePrefetch) state.ttsOnResumePrefetch = null;
        ttsAudioBoundChunkIndex = -1;
        ttsAudioBoundUrl = '';
        if (state.ttsCurrentChunk === canonical) state.ttsCurrentChunk = null;
        state.ttsRepatching = false;
        activePlaybackEnvelope = null;
        activeChunkOnEnded = null;
        activeChunkOnError = null;
        ttsAudio.onended = null;
        ttsAudio.onerror = null;
        ttsAudio.onloadedmetadata = null;
        ttsAudio.onplaying = null;
        if (err) reject(err);
        else resolve(reason);
      };
      cancelHandle = () => finish(null, 'aborted');
      seekHandle = () => {
        pauseTtsAudioInternally();
        finish(null, 'seek');
      };
      state.ttsResolveCurrentPlay = cancelHandle;
      state.ttsSeekInterrupt = seekHandle;

      let currentBlobUrl = '';
      let metadataLoadedForCurrentUrl = false;
      let mediaErrorRetries = 0;
      const MAX_MEDIA_ERROR_RETRIES = 2;
      let loadAndPlayBlob = null;

      activeChunkOnEnded = () => finish(null, 'ended');
      activeChunkOnError = () => {
        if (settled || state.ttsSessionId !== sessionId) return;
        if (!currentBlobUrl || ttsAudio.src !== currentBlobUrl) return;
        if (mediaErrorRetries < MAX_MEDIA_ERROR_RETRIES && !state.ttsPaused && typeof loadAndPlayBlob === 'function') {
          mediaErrorRetries += 1;
          const retryDelay = mediaErrorRetries === 1 ? 140 : 320;
          setTimeout(() => {
            if (!settled && state.ttsSessionId === sessionId && !state.ttsPaused) {
              startBgKeepalive(false);
              loadAndPlayBlob(true);
            }
          }, retryDelay);
          return;
        }
        finish(new Error('Audio playback error'));
      };

      const parkPausedOnChunk = (fracToPark, toastMsg = '', parkOpts = null) => {
        const isHeld = Boolean(parkOpts && parkOpts.held);
        const baseDur = getCanonicalWavDurationSec(canonical) || state.ttsChunkActualSec[state.ttsActiveChunkIndex] || 1;
        const pitchedDur = baseDur / (appliedPitch || 1.0);
        state.ttsPaused = true;
        state.ttsPausedDuration = pitchedDur;
        state.ttsPausedTime = Math.max(0, Math.min(0.99, Number(fracToPark) || 0)) * pitchedDur;
        state.ttsPitchChangedWhilePaused = true;
        state.ttsOnResumePrefetch = notifyStarted;
        const keepHfSession = Boolean(state.handsFree);
        detachAndUnloadTtsAudio(keepHfSession);
        if (keepHfSession) {
          startBgKeepalive(false);
          syncMediaSession('playing', state.ttsPlayingMsgId);
        } else {
          syncMediaSession('none');
          releaseAudioSessionToIdle();
        }
        updateTtsIcons();
        if (toastMsg) showToast(toastMsg);
        if (isHeld) {
          bus.emit('tts:held', { msgId: state.ttsPlayingMsgId });
        }
        bus.emit('tts:paused', { msgId: state.ttsPlayingMsgId, held: isHeld });
      };

      let effStartPaused = Boolean(startPaused);
      let effHeld = Boolean(isHeldStart);
      if (!effStartPaused && holdBeforePlay && state.ttsActiveChunkIndex <= 0) {
        holdBeforePlay = false;
        effStartPaused = true;
        effHeld = true;
      }
      if (effStartPaused) {
        parkPausedOnChunk(safeStartFrac, '', { held: effHeld });
        return;
      }

      stopUiChime(false);
      cancelPendingAudioSessionTimer();
      startBgKeepalive(false);

      const enforceRate = () => {
        if (state.ttsSessionId !== sessionId) return;
        const curSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));
        const curRate = Math.max(0.5, Math.min(4.0, curSpeed / (state.ttsAppliedPitch || 1.0)));
        applyAudioRateSafely(ttsAudio, curRate);
      };

      const bindActiveChunkIfCurrent = () => {
        if (settled || state.ttsSessionId !== sessionId) return;
        if (
          metadataLoadedForCurrentUrl &&
          currentBlobUrl &&
          ttsAudio.src === currentBlobUrl &&
          startOffsetApplied &&
          ttsAudio.readyState >= 1 &&
          Number.isFinite(ttsAudio.duration) &&
          ttsAudio.duration > 0
        ) {
          ttsAudioBoundChunkIndex = state.ttsActiveChunkIndex;
          ttsAudioBoundUrl = currentBlobUrl;
        }
      };

      const applyStartOffsetIfReady = (fromMetadata = false) => {
        if (state.ttsSessionId !== sessionId) return;
        if (!currentBlobUrl || ttsAudio.src !== currentBlobUrl) return;
        if (fromMetadata) {
          metadataLoadedForCurrentUrl = true;
        }
        if (!metadataLoadedForCurrentUrl) {
          enforceRate();
          return;
        }
        if (!startOffsetApplied && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
          const targetTime = Math.max(0, Math.min(ttsAudio.duration - 0.05, safeStartFrac * ttsAudio.duration));
          try { ttsAudio.currentTime = targetTime; } catch (_) {}
          startOffsetApplied = true;
          if (state.ttsPaused) {
            state.ttsPausedTime = targetTime;
            state.ttsPausedDuration = ttsAudio.duration;
          }
          state.ttsRepatching = false;
        } else if (fromMetadata && safeStartFrac <= 0 && Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0.15) {
          // Guard against iOS WebKit carrying over the previous chunk's EOF cursor onto the fresh blob
          try { ttsAudio.currentTime = 0; } catch (_) {}
        }
        bindActiveChunkIfCurrent();
        enforceRate();
        updateScrubBarUI();
      };

      if (!startOffsetApplied) state.ttsRepatching = true;

      ttsAudio.loop = false;
      try { ttsAudio.removeAttribute('loop'); } catch (_) {}
      ttsAudio.onerror = null;
      ttsAudio.onloadedmetadata = () => applyStartOffsetIfReady(true);
      ttsAudio.onplaying = () => {
        if (state.ttsSessionId !== sessionId) return;
        if (currentBlobUrl && ttsAudio.src === currentBlobUrl) {
          realAudioHasStartedPlaying = true;
          bindActiveChunkIfCurrent();
          enforceRate();
          updateScrubBarUI();
          bus.emit('tts:playing', { msgId: state.ttsPlayingMsgId });
        }
      };
      ttsAudio.onended = activeChunkOnEnded;

      // Guard against iOS WebKit finishing a WAV blob at playbackRate != 1 without dispatching 'ended'
      endWatchInterval = setInterval(() => {
        if (settled || state.ttsSessionId !== sessionId) {
          clearEndWatch();
          return;
        }
        if (state.ttsPaused || state.ttsRepatching || !startedNotified) {
          nearEndTicks = 0;
          return;
        }
        if (state.ttsCurrentChunk !== canonical || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src)) {
          return;
        }
        if (ttsAudio.ended) {
          finish(null, 'ended');
          return;
        }
        const dur = ttsAudio.duration;
        const ct = ttsAudio.currentTime;
        if (Number.isFinite(dur) && dur > 0 && Number.isFinite(ct)) {
          const tol = getTtsEndToleranceSec();
          if (ttsAudio.paused && ct >= dur - tol) {
            finish(null, 'ended');
            return;
          }
          if (ct >= dur - 0.05) {
            nearEndTicks += 1;
            if (nearEndTicks >= 2) {
              finish(null, 'ended');
              return;
            }
          } else if (ct >= dur - tol && Math.abs(ct - lastWatchedTime) < 0.005) {
            nearEndTicks += 1;
            if (nearEndTicks >= 3) {
              finish(null, 'ended');
              return;
            }
          } else {
            nearEndTicks = 0;
          }
          lastWatchedTime = ct;
        }
      }, 200);

      const isHiddenPlay = typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const retryDelays = isHiddenPlay ? [80, 220, 500, 950] : [80, 200, 420];
      let retryIdx = 0;
      const attemptPlay = () => {
        if (settled || state.ttsSessionId !== sessionId) return;
        const activeUrl = currentBlobUrl;
        const playPromise = ttsAudio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              if (settled || state.ttsSessionId !== sessionId) return;
              ttsAudioUnlockedByGesture = true;
              bgAutoPrimeActive = false;
              if (!ttsAudio.paused && !isSilentAudioSrc(ttsAudio.src)) {
                realAudioHasStartedPlaying = true;
              }
              applyStartOffsetIfReady();
              notifyStarted();
              bus.emit('tts:playing', { msgId: state.ttsPlayingMsgId });
            })
            .catch((err) => {
              if (settled || state.ttsSessionId !== sessionId) {
                finish(null, 'aborted');
                return;
              }
              if (retryIdx < retryDelays.length && !state.ttsPaused && ttsAudio.src === activeUrl) {
                const waitMs = retryDelays[retryIdx++];
                setTimeout(() => {
                  if (!settled && state.ttsSessionId === sessionId && !state.ttsPaused && ttsAudio.src === activeUrl) {
                    startBgKeepalive(false);
                    attemptPlay();
                  }
                }, waitMs);
                return;
              }
              // If iOS still blocks autoplay after retries, park cleanly in paused state so a single Play tap resumes here
              if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
                parkPausedOnChunk(safeStartFrac, 'Tap Play to resume audio');
                return;
              }
              finish(err || new Error('Autoplay blocked by iOS'));
            });
        } else {
          if (!ttsAudio.paused && !isSilentAudioSrc(ttsAudio.src)) {
            realAudioHasStartedPlaying = true;
          }
          applyStartOffsetIfReady();
          notifyStarted();
          bus.emit('tts:playing', { msgId: state.ttsPlayingMsgId });
        }
      };

      loadAndPlayBlob = (forceReload = false) => {
        if (settled || state.ttsSessionId !== sessionId) return;
        if (isAutoPlaybackBlockedBeforeStart(sessionId)) {
          finish(null, 'aborted');
          return;
        }
        ttsAudioBoundChunkIndex = -1;
        ttsAudioBoundUrl = '';
        metadataLoadedForCurrentUrl = false;
        const nextUrl = URL.createObjectURL(blob);
        currentBlobUrl = nextUrl;
        retryIdx = 0;
        // Swap src directly without an intermediate pause() so iOS never relinquishes background audio focus between chunks
        markInternalAudioTransition(420);
        ttsAudio.onerror = null;
        ttsAudio.muted = false;
        ttsAudio.volume = 1.0;
        applyAudioRateSafely(ttsAudio, playbackRate);
        ttsAudio.src = nextUrl;
        markFirstChunkInPlayer(sessionId);
        if (forceReload) {
          try { ttsAudio.load(); } catch (_) {}
        }
        ttsAudio.onerror = activeChunkOnError;
        revokeActiveTtsBlobUrl(800);
        state.ttsActiveBlobUrl = nextUrl;
        attemptPlay();
      };

      loadAndPlayBlob(false);
    });
  }

  /* =========================================================================
     INCREMENTAL STREAMING TTS CHUNKER & STAGED PREFETCH ENGINE
     ========================================================================= */
  const STREAM_ABBREV_END_RE = /(?:^|[\s(\[«“"'-])(?:т\.д|т\.е|т\.п|т\.к|т\.н|и\s+др|др|пр|см|стр|гг|вв|руб|коп|тыс|млн|млрд|mr|mrs|ms|dr|prof|st|vs|etc|e\.g|i\.e|fig|no|vol|v)\.$/i;

  function findSafeStreamingScanEnd(raw, fromOffset, speechMode = 'all') {
    let end = raw.length;
    if (fromOffset >= end) return fromOffset;

    const slice = raw.slice(fromOffset, end);

    // 1. Stop before an unclosed fenced code block (``` without matching closing ```)
    const fenceRe = /```/g;
    let fenceCount = 0;
    let lastFenceIdx = -1;
    let fm;
    while ((fm = fenceRe.exec(slice)) !== null) {
      fenceCount += 1;
      lastFenceIdx = fm.index;
    }
    if (fenceCount % 2 === 1 && lastFenceIdx >= 0) {
      end = fromOffset + lastFenceIdx;
    }

    // 2. Hold back incomplete trailing tags, control directives, inline code, or markdown links
    const tail = raw.slice(fromOffset, end);
    const holdbackPatterns = [
      /(\{\{[^{}\r\n]{0,144}\}?|\{)$/,
      /(\[\[(?:[^\]\r\n]{0,164}\]?)|\[)$/,
      /(\[\/?(?:att(?::[a-z]*)?|[a-z-]{1,20}))$/i,
      /(!?\[[^\]\r\n]{0,80}\]\([^)\r\n]{0,200})$/
    ];
    for (let i = 0; i < holdbackPatterns.length; i++) {
      const m = tail.match(holdbackPatterns[i]);
      if (m && m.index !== undefined) {
        const candEnd = fromOffset + m.index;
        if (candEnd < end) end = candEnd;
      }
    }

    // Also hold back an unclosed inline backtick
    const subTail = raw.slice(fromOffset, end);
    let tickCount = 0;
    let lastTick = -1;
    for (let i = 0; i < subTail.length; i++) {
      if (subTail[i] === '`') {
        tickCount += 1;
        lastTick = i;
      }
    }
    if (tickCount % 2 === 1 && lastTick >= 0) {
      end = fromOffset + lastTick;
    }

    // 3. Speech-mode streaming holdbacks so partial RP narration or structural blocks never leak mid-stream
    if (speechMode === 'dialogue_only') {
      const curTail = raw.slice(fromOffset, end);
      const lastNl = curTail.lastIndexOf('\n');
      const lineOffset = lastNl + 1;
      const lineStr = curTail.slice(lineOffset);
      let starOpen = -1;
      let underOpen = -1;

      for (let i = 0; i < lineStr.length; i++) {
        const ch = lineStr[i];
        if (ch === '*') {
          if (lineStr[i + 1] === '*') {
            i += 1;
            continue;
          }
          const prefix = lineStr.slice(0, i);
          if (starOpen === -1 && /^\s*$/.test(prefix) && lineStr[i + 1] === ' ') {
            continue;
          }
          if (starOpen === -1) {
            if (lineStr[i + 1] && !/\s/.test(lineStr[i + 1])) starOpen = i;
          } else {
            starOpen = -1;
          }
        } else if (ch === '_') {
          if (lineStr[i + 1] === '_') {
            i += 1;
            continue;
          }
          const prev = i > 0 ? lineStr[i - 1] : '';
          const next = lineStr[i + 1] || '';
          const prevWord = /[A-Za-z0-9\u0400-\u04FF_]/.test(prev);
          const nextWord = /[A-Za-z0-9\u0400-\u04FF_]/.test(next);
          if (underOpen === -1) {
            if (!prevWord && next && !/\s/.test(next)) underOpen = i;
          } else if (!nextWord) {
            underOpen = -1;
          }
        }
      }

      if (starOpen !== -1 && (lineStr.length - starOpen) < 500) {
        const candEnd = fromOffset + lineOffset + starOpen;
        if (candEnd < end) end = candEnd;
      }
      if (underOpen !== -1 && (lineStr.length - underOpen) < 500) {
        const candEnd = fromOffset + lineOffset + underOpen;
        if (candEnd < end) end = candEnd;
      }
    } else if (speechMode === 'summary_only') {
      const curTail = raw.slice(fromOffset, end);
      const silentBlockTags = ['details', 'visual', 'artifact', 'silent', 'no-tts', 'table'];
      for (let ti = 0; ti < silentBlockTags.length; ti++) {
        const tag = silentBlockTags[ti];
        const openRe = new RegExp(`<${tag}\\b[^>]*>`, 'gi');
        const closeRe = new RegExp(`<\\/${tag}>`, 'gi');
        let lastOpen = -1;
        let lastClose = -1;
        let om;
        while ((om = openRe.exec(curTail)) !== null) lastOpen = om.index;
        let cm;
        while ((cm = closeRe.exec(curTail)) !== null) lastClose = cm.index;
        if (lastOpen !== -1 && lastOpen > lastClose) {
          const candEnd = fromOffset + lastOpen;
          if (candEnd < end) end = candEnd;
        }
      }
      const openSilentMarker = curTail.search(/\[\[\s*SILENT\s*\]\](?![\s\S]*\[\[\s*\/SILENT\s*\]\])/i);
      if (openSilentMarker !== -1) {
        const candEnd = fromOffset + openSilentMarker;
        if (candEnd < end) end = candEnd;
      }

      const postTail = raw.slice(fromOffset, end);
      const lastNl = postTail.lastIndexOf('\n');
      const trailingLine = postTail.slice(lastNl + 1);
      const trimLine = trailingLine.trimStart();
      if (
        trimLine.length > 0 &&
        trailingLine.length < 240 &&
        /^(?:\||#{1,6}(?:\s|$)|[-*•+](?:\s|$)|\d+[.)](?:\s|$)|---+|===+|<!--|<[a-z/]|\{\s*$|\[\s*$|"[^"\n]{1,64}"\s*:)/i.test(trimLine)
      ) {
        const candEnd = fromOffset + lastNl + 1;
        if (candEnd < end) end = candEnd;
      }
    }

    return Math.max(fromOffset, end);
  }

  function trimBackDanglingRawTags(rawSegment) {
    // Keep trailing {{tag}} or [[...]] attached to the NEXT chunk instead of leaving it orphaned at chunk end
    const m = rawSegment.match(/(?:[ \t]*(?:\{\{[^{}\r\n]{1,140}\}\}|\[\[\s*(?:(?:VOICE|HANDOFF)\s*:[^\]\r\n]{1,160}|\/?\s*say)\s*\]\])+[ \t]*)+$/i);
    if (m && m.index > 0) {
      return m.index;
    }
    return rawSegment.length;
  }

  function findNextStreamingCut(rawSegment, ttsId, snapshot, isFirstChunk, speechMode = 'all') {
    if (!rawSegment) return -1;
    const prof = getTtsProfile(ttsId);
    const isFish = prof.provider === 'fish';
    const minSpeak = isFirstChunk
      ? 42
      : (isFish ? 90 : Math.min(230, Math.round(prof.chunk.firstMin * 0.65)));
    const minParaSpeak = isFirstChunk
      ? 28
      : Math.max(32, Math.floor(minSpeak * 0.55));
    const maxSpeak = isFirstChunk
      ? (isFish ? 175 : Math.min(170, prof.chunk.firstMax))
      : (isFish ? 230 : Math.min(460, prof.chunk.max));

    const speakLenAt = (relIdx) => {
      const sub = rawSegment.slice(0, relIdx);
      const cleaned = cleanTextForTts(sub, ttsId, snapshot, speechMode);
      return cleaned ? getSpeakableCharWeight(cleaned) : 0;
    };

    // Quick exit if entire segment is still too short to emit
    const fullClean = cleanTextForTts(rawSegment, ttsId, snapshot, speechMode);
    const fullSpeak = fullClean ? getSpeakableCharWeight(fullClean) : 0;
    if (fullSpeak < minParaSpeak) return -1;

    // Track protected spans (code fences, inline code, {{...}}, [[...]], URLs)
    const protectedSpans = [];
    const protRe = /```[\s\S]*?```|`[^`\n]+`|\{\{[^{}\r\n]{1,140}\}\}|\[\[[^\]\r\n]{1,160}\]\]|https?:\/\/\S+/g;
    let pm;
    while ((pm = protRe.exec(rawSegment)) !== null) {
      protectedSpans.push([pm.index, pm.index + pm[0].length]);
    }
    const isInsideProtected = (pos) => {
      for (let i = 0; i < protectedSpans.length; i++) {
        if (pos > protectedSpans[i][0] && pos < protectedSpans[i][1]) return true;
      }
      return false;
    };

    const candidates = [];

    // 1. Paragraph breaks (\n\n)
    const paraRe = /\n{2,}/g;
    let m;
    while ((m = paraRe.exec(rawSegment)) !== null) {
      const cutPos = m.index + m[0].length;
      if (isInsideProtected(m.index)) continue;
      candidates.push({ pos: cutPos, kind: 'para' });
    }

    // 2. Sentence boundaries (. ! ? … followed by optional closers and whitespace)
    const sentRe = /([.!?…])(["»”')\]*_]*)(?=\s|$)/g;
    while ((m = sentRe.exec(rawSegment)) !== null) {
      const punctIdx = m.index;
      const punct = m[1];
      const cutPos = punctIdx + m[0].length;
      if (isInsideProtected(punctIdx)) continue;
      // Require whitespace after the boundary during streaming so we know it's not a decimal/domain/ellipsis continuing
      if (cutPos >= rawSegment.length) continue;
      if (punct === '.') {
        const prevCh = punctIdx > 0 ? rawSegment[punctIdx - 1] : '';
        const nextCh = rawSegment[punctIdx + 1] || '';
        if (nextCh === '.') continue; // mid-ellipsis
        if (/\d/.test(prevCh) && /\d/.test(nextCh)) continue; // decimal / version number (e.g. 1.10)
        // Skip numbered list markers like "1. " at start of line
        const lineStart = rawSegment.lastIndexOf('\n', punctIdx) + 1;
        if (/^\s*\d{1,3}\.$/.test(rawSegment.slice(lineStart, punctIdx + 1))) continue;
        // Skip single-letter initials (e.g. "А. С.")
        if (/(?:^|\s)[A-ZА-ЯЁ]\.$/.test(rawSegment.slice(Math.max(0, punctIdx - 4), punctIdx + 1))) continue;
        // Skip known abbreviations
        const prefixCheck = rawSegment.slice(Math.max(0, punctIdx - 12), punctIdx + 1);
        if (STREAM_ABBREV_END_RE.test(prefixCheck)) continue;
      }
      candidates.push({ pos: cutPos, kind: 'sent' });
    }

    candidates.sort((a, b) => a.pos - b.pos);

    let chosenCut = -1;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const sLen = speakLenAt(c.pos);
      const reqMin = c.kind === 'para' ? minParaSpeak : minSpeak;
      if (sLen >= reqMin) {
        if (sLen <= maxSpeak || chosenCut === -1) {
          chosenCut = c.pos;
          if (isFirstChunk) break; // lowest latency on first chunk
        }
        if (sLen > maxSpeak) break;
      }
    }

    // 3. Hard ceiling fallback if a massive run-on block exceeds maxSpeak without punctuation
    if (chosenCut === -1 && fullSpeak >= maxSpeak) {
      let approxPos = Math.min(rawSegment.length, Math.floor(rawSegment.length * (maxSpeak / Math.max(1, fullSpeak))));
      if (speechMode !== 'all') {
        let lo = 0;
        let hi = rawSegment.length;
        for (let iter = 0; iter < 10 && lo < hi; iter++) {
          const mid = (lo + hi) >> 1;
          if (speakLenAt(mid) < maxSpeak) lo = mid + 1;
          else hi = mid;
        }
        approxPos = lo;
      }
      approxPos = Math.max(32, Math.min(rawSegment.length - 1, approxPos));
      // Prefer comma, semicolon, colon, or dash before space
      let bestFallback = -1;
      const minBackPos = speechMode !== 'all' ? Math.max(1, approxPos - 140) : Math.floor(approxPos * 0.45);
      for (let p = approxPos; p >= minBackPos; p--) {
        if (isInsideProtected(p)) continue;
        const ch = rawSegment[p - 1];
        if ((ch === ',' || ch === ';' || ch === ':' || ch === '—' || ch === '–') && /\s/.test(rawSegment[p] || '')) {
          if (speechMode === 'all' || speakLenAt(p) >= minParaSpeak) {
            bestFallback = p;
            break;
          }
        }
      }
      if (bestFallback === -1) {
        const minSpacePos = speechMode !== 'all' ? Math.max(1, approxPos - 140) : Math.floor(approxPos * 0.4);
        for (let p = approxPos; p >= minSpacePos; p--) {
          if (isInsideProtected(p)) continue;
          if (/\s/.test(rawSegment[p])) {
            if (speechMode === 'all' || speakLenAt(p + 1) >= minParaSpeak) {
              bestFallback = p + 1;
              break;
            }
          }
        }
      }
      if (bestFallback > 0) chosenCut = bestFallback;
    }

    if (chosenCut <= 0) return -1;
    const trimmedCut = trimBackDanglingRawTags(rawSegment.slice(0, chosenCut));
    return trimmedCut > 0 ? trimmedCut : chosenCut;
  }

  function prebakeChunkInBackground(canonical, sessionId) {
    if (!canonical || state.ttsSessionId !== sessionId) return;
    try {
      const dspOpts = getCurrentTtsDspOptions(state.voiceDraft && state.voiceDraft.pitch);
      if (canonical._dspCache && canonical._dspCache.has(dspOpts.key)) return;
      const anchor = { value: state.ttsMessageGainAnchor };
      renderDspProcessedWav(canonical, dspOpts, anchor).then(() => {
        if (
          state.ttsSessionId === sessionId &&
          state.ttsMessageGainAnchor === null &&
          typeof anchor.value === 'number' &&
          Number.isFinite(anchor.value) &&
          anchor.value > 0
        ) {
          state.ttsMessageGainAnchor = anchor.value;
        }
      }).catch(() => {});
    } catch (_) {}
  }

  function ensureSessionChunkRequested(session, idx) {
    if (!session || session.aborted) return null;
    if (idx < 0 || idx >= session.chunks.length) return null;
    if (!session.staged && state.ttsSessionId !== session.sessionId) return null;

    if (!session.chunkPromises[idx]) {
      if (!session.staged && idx === 0 && state.ttsSessionId === session.sessionId) {
        bus.emit('tts:fetching', { msgId: session.msgId, chunkIndex: 0 });
      }
      const chunkText = session.chunks[idx];
      const p = fetchTtsChunkCanonicalWav(chunkText, session.reqCfg, session.controller.signal)
        .then(async (canonical) => {
          if (session.aborted) return canonical;
          session.canonicals[idx] = canonical;
          recordBufferedMessageChunk(session.msgId, session.chunks.length, idx, canonical, true);

          if (!session.staged && state.ttsSessionId === session.sessionId) {
            while (state.ttsCanonicalChunks.length <= idx) {
              state.ttsCanonicalChunks.push(null);
              state.ttsChunkLoaded.push(false);
              state.ttsChunkActualSec.push(null);
            }
            state.ttsCanonicalChunks[idx] = canonical;
            state.ttsChunkLoaded[idx] = true;
            const durSec = getCanonicalWavDurationSec(canonical);
            if (durSec) state.ttsChunkActualSec[idx] = durSec;
            updateScrubBarUI();
            // Pre-bake upcoming chunk DSP/RMS in RAM immediately so chunk handoffs stay synchronous on iOS (incl. background)
            if (idx > 0 || state.ttsActiveChunkIndex < 0) {
              prebakeChunkInBackground(canonical, session.sessionId);
            }
          } else if (session.staged && idx === 0) {
            // Pre-bake DSP/RMS for chunk #0 in memory while Persona A is still finishing
            try {
              const snap = session.snapshot;
              const dspOpts = getCurrentTtsDspOptions(snap.pitch, snap);
              const anchor = { value: session.gainAnchor };
              const baked = await renderDspProcessedWav(canonical, dspOpts, anchor);
              if (typeof anchor.value === 'number' && Number.isFinite(anchor.value) && anchor.value > 0) {
                session.gainAnchor = anchor.value;
              }
              if (baked) session.chunk0Prebaked = true;
            } catch (_) {}
          }
          return canonical;
        });
      p.catch(() => {});
      session.chunkPromises[idx] = p;
    }
    return session.chunkPromises[idx];
  }

  function enqueueEmittedStreamChunks(session, cleanedText) {
    if (!session || session.aborted || !cleanedText) return;
    const ttsId = session.reqCfg.ttsId;
    const maxLimit = getTtsProfile(ttsId).chunk.max;
    const speakWeight = getSpeakableCharWeight(cleanedText);
    const needsResplit = speakWeight > maxLimit || cleanedText.length > Math.round(maxLimit * 1.45);
    const rawPieces = needsResplit ? splitTextByLimit(cleanedText, maxLimit) : [cleanedText];

    let emittedAny = false;
    for (let i = 0; i < rawPieces.length; i++) {
      const piece = applySingleChunkContinuity(rawPieces[i], session.continuity);
      if (!piece) continue;

      if (!session.reqCfg.messageLang && getTtsProfile(ttsId).provider === 'gemini') {
        session.reqCfg.messageLang = detectTtsLanguage(piece);
      }

      const idx = session.chunks.length;
      session.chunks.push(piece);
      session.chunkPromises.push(null);
      session.canonicals.push(null);
      emittedAny = true;

      if (!session.staged && state.ttsSessionId === session.sessionId) {
        state.ttsChunkWeights.push(getSpeakableCharWeight(piece));
        state.ttsChunkActualSec.push(null);
        state.ttsChunkLoaded.push(false);
        state.ttsCanonicalChunks.push(null);
      }

      // Kick off chunk #0 immediately (both active & staged); lookahead active + 1 (skip parallel chunk #1 while LLM is still holding credit reservation)
      if (idx === 0) {
        ensureSessionChunkRequested(session, 0);
      } else if (
        !session.staged &&
        state.ttsSessionId === session.sessionId &&
        (idx === state.ttsActiveChunkIndex + 1 || (idx === 1 && state.ttsActiveChunkIndex <= 0 && !state.generatingMsgId))
      ) {
        ensureSessionChunkRequested(session, idx);
      }
    }

    if (emittedAny) {
      if (!session.staged && state.ttsSessionId === session.sessionId) {
        updateScrubBarUI();
      }
      wakeStreamSession(session);
    }
  }

  function drainDialogueOnlyStreamBuffer(session, isFinal = false) {
    const raw = session.rawBuffer || '';
    const ttsId = session.reqCfg.ttsId;
    const snap = session.snapshot;

    const emitCleanedSpeech = (rawSpeech, allowFullChunkSplit = false) => {
      const cleaned = cleanTextForTts(rawSpeech, ttsId, snap, 'dialogue_only');
      if (!cleaned) return;
      if (allowFullChunkSplit && session.chunks.length === 0) {
        const pieces = chunkTextForTts(cleaned, ttsId, snap);
        for (let i = 0; i < pieces.length; i++) {
          enqueueEmittedStreamChunks(session, pieces[i]);
        }
      } else {
        enqueueEmittedStreamChunks(session, cleaned);
      }
    };

    if (isFinal) {
      if (session.inSayBlock) {
        const tail = raw.slice(session.consumedOffset);
        const closeM = tail.match(SAY_CLOSE_TAG_RE);
        const openNextM = tail.match(SAY_OPEN_TAG_RE);
        let cutLen = tail.length;
        let advanceLen = tail.length;
        if (closeM && (!openNextM || closeM.index <= openNextM.index)) {
          cutLen = closeM.index;
          advanceLen = closeM.index + closeM[0].length;
        } else if (openNextM) {
          cutLen = openNextM.index;
          advanceLen = openNextM.index;
        }
        let chunkBody = tail.slice(0, cutLen);
        if (session.pendingSayTagPrefix) {
          chunkBody = `${session.pendingSayTagPrefix} ${chunkBody}`;
          session.pendingSayTagPrefix = '';
        }
        session.consumedOffset += advanceLen;
        session.inSayBlock = false;
        emitCleanedSpeech(chunkBody, false);
      }

      const rem = raw.slice(session.consumedOffset);
      session.consumedOffset = raw.length;
      if (!rem || !rem.trim()) return;

      if (session.sayProtocolSeen || hasSayOpenTag(rem)) {
        session.sayProtocolSeen = true;
        const extracted = extractSayBlocks(rem);
        if (extracted) {
          emitCleanedSpeech(extracted, session.chunks.length === 0);
        }
        return;
      }

      // Smart fallback only if the model never emitted [[say]] in the entire response
      const fallbackCleaned = cleanTextForTts(rem, ttsId, snap, 'dialogue_only');
      if (fallbackCleaned) {
        if (session.chunks.length === 0) {
          const pieces = chunkTextForTts(fallbackCleaned, ttsId, snap);
          for (let i = 0; i < pieces.length; i++) {
            enqueueEmittedStreamChunks(session, pieces[i]);
          }
        } else {
          enqueueEmittedStreamChunks(session, fallbackCleaned);
        }
      }
      return;
    }

    let safetyGuard = 0;
    while (safetyGuard < 16) {
      safetyGuard += 1;
      if (session.consumedOffset >= raw.length) break;

      if (!session.inSayBlock) {
        const tail = raw.slice(session.consumedOffset);
        const openM = tail.match(SAY_OPEN_TAG_RE);
        if (!openM) {
          // Hold back all un-wrapped narration until [[say]] appears (or isFinal runs fallback)
          break;
        }
        session.sayProtocolSeen = true;
        session.pendingSayTagPrefix = (openM[1] || '').trim();
        session.consumedOffset += openM.index + openM[0].length;
        session.inSayBlock = true;
        continue;
      }

      // Inside an active [[say]]... block: check for closing [[/say]] first
      const tail = raw.slice(session.consumedOffset);
      const closeM = tail.match(SAY_CLOSE_TAG_RE);
      const strayOpenM = tail.match(SAY_OPEN_TAG_RE);

      if (closeM && (!strayOpenM || closeM.index <= strayOpenM.index)) {
        let blockRaw = tail.slice(0, closeM.index);
        if (session.pendingSayTagPrefix) {
          blockRaw = `${session.pendingSayTagPrefix} ${blockRaw}`;
          session.pendingSayTagPrefix = '';
        }
        session.consumedOffset += closeM.index + closeM[0].length;
        session.inSayBlock = false;
        emitCleanedSpeech(blockRaw, false);
        continue;
      }

      if (strayOpenM) {
        let blockRaw = tail.slice(0, strayOpenM.index);
        if (session.pendingSayTagPrefix) {
          blockRaw = `${session.pendingSayTagPrefix} ${blockRaw}`;
          session.pendingSayTagPrefix = '';
        }
        session.consumedOffset += strayOpenM.index;
        session.inSayBlock = false;
        emitCleanedSpeech(blockRaw, false);
        continue;
      }

      // Still streaming inside a long [[say]] monologue — emit completed sentences immediately
      const safeEnd = findSafeStreamingScanEnd(raw, session.consumedOffset, 'dialogue_only');
      if (safeEnd <= session.consumedOffset) break;

      const segment = raw.slice(session.consumedOffset, safeEnd);
      const cutRel = findNextStreamingCut(segment, ttsId, snap, session.chunks.length === 0, 'dialogue_only');
      if (cutRel <= 0) break;

      let cutRaw = segment.slice(0, cutRel);
      if (session.pendingSayTagPrefix) {
        cutRaw = `${session.pendingSayTagPrefix} ${cutRaw}`;
        session.pendingSayTagPrefix = '';
      }
      session.consumedOffset += cutRel;
      emitCleanedSpeech(cutRaw, false);
    }
  }

  function drainStreamTextBuffer(session, isFinal = false) {
    if (!session || session.aborted) return;
    const raw = session.rawBuffer || '';
    const ttsId = session.reqCfg.ttsId;
    const snap = session.snapshot;
    const speechMode = session.speechMode || 'all';

    // Head-of-stream holdback for [[VOICE:...]] or opening {{tag}} before chunk #0 is emitted
    if (!isFinal && session.chunks.length === 0) {
      const tail = raw.slice(session.consumedOffset);
      const leadTrim = tail.trimStart();
      if (!leadTrim) return;
      if (leadTrim.startsWith('{{') && !leadTrim.includes('}}') && leadTrim.length < 144) {
        return;
      }
      const afterLeadTags = leadTrim.replace(/^(?:\{\{[^{}\r\n]{1,140}\}\}\s*)+/, '');
      if (afterLeadTags.startsWith('[') && !afterLeadTags.includes(']]') && afterLeadTags.length < 180) {
        return;
      }
    }

    if (speechMode === 'dialogue_only') {
      drainDialogueOnlyStreamBuffer(session, isFinal);
      return;
    }

    if (isFinal) {
      if (session.inCodeFence) {
        const closeIdx = raw.indexOf('```', session.consumedOffset);
        if (closeIdx === -1) {
          session.consumedOffset = raw.length;
          return;
        }
        session.consumedOffset = closeIdx + 3;
        session.inCodeFence = false;
      }
      const rem = raw.slice(session.consumedOffset);
      session.consumedOffset = raw.length;
      if (rem && rem.trim()) {
        const cleaned = cleanTextForTts(rem, ttsId, snap, speechMode);
        if (cleaned) {
          const finalPieces = chunkTextForTts(cleaned, ttsId, snap);
          // Re-run through session continuity only if prior chunks were already emitted
          if (session.chunks.length === 0) {
            for (let i = 0; i < finalPieces.length; i++) {
              enqueueEmittedStreamChunks(session, finalPieces[i]);
            }
          } else {
            enqueueEmittedStreamChunks(session, cleaned);
          }
        }
      }
      return;
    }

    let safetyGuard = 0;
    while (safetyGuard < 12) {
      safetyGuard += 1;
      if (session.consumedOffset >= raw.length) break;

      if (session.inCodeFence) {
        const closeIdx = raw.indexOf('```', session.consumedOffset);
        if (closeIdx === -1) break;
        session.consumedOffset = closeIdx + 3;
        session.inCodeFence = false;
        continue;
      }

      const safeEnd = findSafeStreamingScanEnd(raw, session.consumedOffset, speechMode);
      if (safeEnd <= session.consumedOffset) break;

      const segment = raw.slice(session.consumedOffset, safeEnd);
      const cutRel = findNextStreamingCut(segment, ttsId, snap, session.chunks.length === 0, speechMode);
      if (cutRel <= 0) break;

      const cutRaw = segment.slice(0, cutRel);
      session.consumedOffset += cutRel;
      const fenceHits = (cutRaw.match(/```/g) || []).length;
      if (fenceHits % 2 === 1) session.inCodeFence = !session.inCodeFence;

      const cleaned = cleanTextForTts(cutRaw, ttsId, snap, speechMode);
      if (cleaned) {
        enqueueEmittedStreamChunks(session, cleaned);
      }
    }
  }

  async function runStreamPlaybackLoop(session) {
    const sessionId = session.sessionId;
    const msgId = session.msgId;
    let completedNaturally = false;

    try {
      let i = 0;
      let startFrac = 0;
      let startPaused = false;
      let hasSpokenAnyChunk = Boolean(session.fromHandoff);

      while (true) {
        if (state.ttsSessionId !== sessionId || session.aborted) return;

        while (i >= session.chunks.length) {
          if (session.streamEnded) break;
          if (!state.ttsPaused) {
            startSilentKeepalive(sessionId);
          }
          await waitForStreamProgress(session);
          if (state.ttsSessionId !== sessionId || session.aborted) return;
          if (state.ttsPendingSeek) {
            const req = state.ttsPendingSeek;
            state.ttsPendingSeek = null;
            i = req.chunkIndex;
            startFrac = req.chunkFrac;
            startPaused = Boolean(req.paused);
            break;
          }
        }

        if (i >= session.chunks.length && session.streamEnded) {
          completedNaturally = true;
          break;
        }
        if (state.ttsSessionId !== sessionId || session.aborted || isAutoPlaybackBlockedBeforeStart(sessionId)) return;

        if (!session.canonicals[i] && !state.ttsPaused) {
          startSilentKeepalive(sessionId);
        }

        const canonical = session.canonicals[i] || (await ensureSessionChunkRequested(session, i));
        if (state.ttsSessionId !== sessionId || session.aborted || isAutoPlaybackBlockedBeforeStart(sessionId)) return;

        if (state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          continue;
        }

        ttsAudioBoundChunkIndex = -1;
        ttsAudioBoundUrl = '';
        state.ttsActiveChunkIndex = i;
        state.ttsLastChunkFrac = startFrac;
        releaseWindowedSessionChunks(session, null, i);
        updateScrubBarUI();

        const useSnapDsp = Boolean(
          session.snapshot &&
          i === 0 &&
          session.fromHandoff &&
          state.ttsActiveSignature &&
          state.ttsActiveSignature !== buildCurrentRequestConfig().signature
        );
        let heldBeforeChunk0 = false;
        if (i === 0 && !startPaused && holdBeforePlay) {
          holdBeforePlay = false;
          startPaused = true;
          heldBeforeChunk0 = true;
        }
        const playResult = await playCanonicalChunkOnSingleAudio(
          canonical,
          sessionId,
          () => {
            hasSpokenAnyChunk = true;
            if (i + 1 < session.chunks.length) {
              if (!session.chunkPromises[i + 1]) {
                ensureSessionChunkRequested(session, i + 1);
              } else if (session.canonicals[i + 1]) {
                prebakeChunkInBackground(session.canonicals[i + 1], sessionId);
              }
            }
          },
          startFrac,
          startPaused,
          useSnapDsp ? session.snapshot : null,
          heldBeforeChunk0
        );

        if (playResult === 'aborted' || state.ttsSessionId !== sessionId || session.aborted) return;

        releaseCanonicalDspBuffers(canonical, true);

        if (playResult === 'seek' && state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          releaseWindowedSessionChunks(session, null, i);
          continue;
        }

        state.ttsLastChunkFrac = 1;
        updateScrubBarUI();
        i += 1;
        releaseWindowedSessionChunks(session, null, i);
        startFrac = 0;
        startPaused = false;
      }
    } catch (err) {
      if (state.ttsSessionId !== sessionId || session.aborted || (err && err.name === 'AbortError')) return;
      showToast(err && err.message ? err.message : 'TTS playback error');
    } finally {
      if (state.ttsSessionId === sessionId) {
        if (activeStreamSession === session) {
          activeStreamSession = null;
        }
        activeChunkOnEnded = null;
        activeChunkOnError = null;

        // Keep <audio> and AVAudioSession warm during a staged persona handoff so iOS Safari never revokes autoplay
        let endedEmitted = false;
        if (completedNaturally && !session.aborted && stagedStreamSessions.size > 0) {
          endedEmitted = true;
          bus.emit('tts:ended', { msgId });
          if (state.ttsSessionId !== sessionId) {
            return;
          }
        }

        holdBeforePlay = false;
        detachAndUnloadTtsAudio();
        clearActivePlaybackStateFields();
        if (state.handsFree) {
          trimIdleTtsMemory({ preserveCurrent: false, aggressive: true });
        } else {
          enforceRamBudget({ preserveCurrent: false });
        }
        releaseAudioSessionToIdle();
        updateTtsIcons();
        if (completedNaturally && !session.aborted && !endedEmitted) {
          bus.emit('tts:ended', { msgId });
        }
      }
    }
  }

  function findStreamSessionByMsgId(msgId) {
    if (!msgId) return null;
    if (activeStreamSession && activeStreamSession.msgId === msgId) return activeStreamSession;
    return stagedStreamSessions.get(msgId) || null;
  }

  function beginStreamPlayback(msgId, opts = null) {
    if (!msgId) return false;
    const o = opts && typeof opts === 'object' ? opts : {};
    const staged = Boolean(o.staged);
    const isAuto = o.isAuto !== false;

    if (!staged && state.micState !== 'idle') return false;
    if (isAuto && !state.autoTts) return false;

    const snapshot = o.snapshot && typeof o.snapshot === 'object'
      ? o.snapshot
      : buildVoiceSnapshot(o.presetKey ? { presetKey: o.presetKey } : null);
    const speechMode = getActiveSpeechMode(o.speechMode);
    const reqCfg = buildRequestConfigFromSnapshot(snapshot);
    const controller = new AbortController();

    const session = {
      msgId,
      sessionId: 0,
      staged,
      isAuto,
      firstChunkInPlayer: false,
      speechMode,
      snapshot,
      reqCfg,
      controller,
      continuity: createTagContinuityState(reqCfg.ttsId, snapshot),
      chunks: [],
      chunkPromises: [],
      canonicals: [],
      gainAnchor: null,
      chunk0Prebaked: false,
      rawBuffer: '',
      consumedOffset: 0,
      inCodeFence: false,
      sayProtocolSeen: false,
      inSayBlock: false,
      pendingSayTagPrefix: '',
      streamEnded: false,
      aborted: false,
      waitResolve: null,
      loopPromise: null
    };

    markStreamMsgHandled(msgId);

    if (staged) {
      const prevStaged = stagedStreamSessions.get(msgId);
      if (prevStaged) {
        prevStaged.aborted = true;
        try { prevStaged.controller.abort(); } catch (_) {}
        wakeStreamSession(prevStaged);
      }
      stagedStreamSessions.set(msgId, session);
      return true;
    }

    stopActivePlayback('stream_start', { keepAudioWarm: true });
    if (o.fromUserGesture) unlockAudioSyncInUserGesture(true);

    const sessionId = ++state.ttsSessionId;
    session.sessionId = sessionId;
    activeStreamSession = session;
    activePlaybackMeta = { sessionId, isAuto, firstChunkInPlayer: false };

    state.ttsAbortController = controller;
    state.ttsPlayingMsgId = msgId;
    state.ttsStreamingMsgId = msgId;
    state.ttsPaused = false;
    state.ttsMessageGainAnchor = null;
    state.ttsActiveModelId = reqCfg.ttsId;
    state.ttsActiveVoiceApiId = reqCfg.voiceApiId;
    state.ttsActiveSamplingKey = reqCfg.samplingKey;
    state.ttsActiveSignature = reqCfg.signature;
    state.ttsActiveTagPackKey = reqCfg.tagPackKey;
    state.ttsActiveSpeechMode = speechMode;
    state.ttsActiveVoiceSnapshot = snapshot;
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    resetTtsScrubState();
    updateTtsIcons();

    session.loopPromise = runStreamPlaybackLoop(session);
    return true;
  }

  function updateStreamVoice(msgId, nextSnapshot, nextSpeechMode = null) {
    const session = findStreamSessionByMsgId(msgId);
    if (!session || session.aborted || session.chunks.length > 0) return false;
    const snap = nextSnapshot && typeof nextSnapshot === 'object' ? nextSnapshot : buildVoiceSnapshot();
    const reqCfg = buildRequestConfigFromSnapshot(snap);
    session.snapshot = snap;
    session.reqCfg = reqCfg;
    if (typeof nextSpeechMode === 'string' && nextSpeechMode.trim()) {
      session.speechMode = getActiveSpeechMode(nextSpeechMode);
    }
    session.continuity = createTagContinuityState(reqCfg.ttsId, snap);
    if (!session.staged && state.ttsSessionId === session.sessionId) {
      state.ttsActiveModelId = reqCfg.ttsId;
      state.ttsActiveVoiceApiId = reqCfg.voiceApiId;
      state.ttsActiveSamplingKey = reqCfg.samplingKey;
      state.ttsActiveSignature = reqCfg.signature;
      state.ttsActiveTagPackKey = reqCfg.tagPackKey;
      state.ttsActiveSpeechMode = session.speechMode || 'all';
      state.ttsActiveVoiceSnapshot = snap;
    }
    return true;
  }

  function pushStreamText(msgId, fullRawText) {
    const session = findStreamSessionByMsgId(msgId);
    if (!session || session.aborted || session.streamEnded) return;
    if (typeof fullRawText !== 'string') return;
    if (fullRawText.length < session.consumedOffset) return;
    if (fullRawText === session.rawBuffer) return;
    session.rawBuffer = fullRawText;
    drainStreamTextBuffer(session, false);
  }

  function endStreamPlayback(msgId, finalRawText = null) {
    const session = findStreamSessionByMsgId(msgId);
    if (!session || session.aborted) return;
    if (typeof finalRawText === 'string' && finalRawText.length >= session.consumedOffset) {
      session.rawBuffer = finalRawText;
    }
    drainStreamTextBuffer(session, true);
    session.streamEnded = true;
    wakeStreamSession(session);
  }

  function abortStreamPlayback(msgId, reason = 'stream_abort') {
    if (!msgId) return false;
    const staged = stagedStreamSessions.get(msgId);
    if (staged) {
      stagedStreamSessions.delete(msgId);
      staged.aborted = true;
      staged.streamEnded = true;
      if (Array.isArray(staged.canonicals)) {
        for (let k = 0; k < staged.canonicals.length; k++) {
          releaseCanonicalDspBuffers(staged.canonicals[k], true);
          staged.canonicals[k] = null;
        }
      }
      try { staged.controller.abort(); } catch (_) {}
      wakeStreamSession(staged);
      enforceRamBudget();
      return true;
    }
    if (activeStreamSession && activeStreamSession.msgId === msgId) {
      stopActivePlayback(reason);
      return true;
    }
    return false;
  }

  function abortAllStagedPlayback() {
    stagedStreamSessions.forEach((session) => {
      session.aborted = true;
      session.streamEnded = true;
      if (Array.isArray(session.canonicals)) {
        for (let k = 0; k < session.canonicals.length; k++) {
          releaseCanonicalDspBuffers(session.canonicals[k], true);
          session.canonicals[k] = null;
        }
      }
      try { session.controller.abort(); } catch (_) {}
      wakeStreamSession(session);
    });
    stagedStreamSessions.clear();
    enforceRamBudget();
  }

  function commitStagedPlayback(msgId) {
    const session = stagedStreamSessions.get(msgId);
    if (!session || session.aborted || state.micState !== 'idle') return false;
    if (session.isAuto && !state.autoTts) {
      abortStreamPlayback(msgId, 'auto_tts_off');
      return false;
    }
    stagedStreamSessions.delete(msgId);

    // Quietly detach any previous session handles without unloading <audio> or resetting AVAudioSession
    clearTimeout(state.ttsPitchRepatchTimer);
    state.ttsPitchRepatchTimer = null;
    if (activeStreamSession) {
      const prevStream = activeStreamSession;
      activeStreamSession = null;
      prevStream.aborted = true;
      prevStream.streamEnded = true;
      if (prevStream.controller) {
        try { prevStream.controller.abort(); } catch (_) {}
      }
      wakeStreamSession(prevStream);
    }
    if (state.ttsAbortController && state.ttsAbortController !== session.controller) {
      try { state.ttsAbortController.abort(); } catch (_) {}
    }
    state.ttsPendingSeek = null;
    state.ttsSeekInterrupt = null;
    state.ttsOnResumePrefetch = null;
    if (state.ttsResolveCurrentPlay) {
      const resolvePrev = state.ttsResolveCurrentPlay;
      state.ttsResolveCurrentPlay = null;
      try { resolvePrev(); } catch (_) {}
    }
    activeChunkOnEnded = null;
    activeChunkOnError = null;

    const sessionId = ++state.ttsSessionId;
    session.staged = false;
    session.fromHandoff = true;
    session.firstChunkInPlayer = false;
    session.sessionId = sessionId;
    activeStreamSession = session;
    activePlaybackMeta = { sessionId, isAuto: Boolean(session.isAuto), firstChunkInPlayer: false };

    state.ttsAbortController = session.controller;
    state.ttsPlayingMsgId = msgId;
    state.ttsStreamingMsgId = session.streamEnded ? null : msgId;
    state.ttsPaused = false;
    state.ttsMessageGainAnchor = session.gainAnchor;
    state.ttsActiveModelId = session.reqCfg.ttsId;
    state.ttsActiveVoiceApiId = session.reqCfg.voiceApiId;
    state.ttsActiveSamplingKey = session.reqCfg.samplingKey;
    state.ttsActiveSignature = session.reqCfg.signature;
    state.ttsActiveTagPackKey = session.reqCfg.tagPackKey;
    state.ttsActiveSpeechMode = session.speechMode || 'all';
    state.ttsActiveVoiceSnapshot = session.snapshot;
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    resetTtsScrubState();

    // Hydrate scrub bar arrays from already-emitted / already-fetched chunks
    state.ttsChunkWeights = session.chunks.map(getSpeakableCharWeight);
    state.ttsChunkActualSec = session.canonicals.map((c) => (c ? getCanonicalWavDurationSec(c) : null));
    state.ttsChunkLoaded = session.canonicals.map((c) => Boolean(c));
    state.ttsCanonicalChunks = session.canonicals.slice();
    if (session.canonicals.length > 0) {
      for (let k = 0; k < session.canonicals.length; k++) {
        if (session.canonicals[k]) {
          recordBufferedMessageChunk(msgId, session.chunks.length, k, session.canonicals[k], true);
        }
      }
    }
    updateTtsIcons();

    if (session.chunks.length > 0 && !session.chunkPromises[0]) {
      ensureSessionChunkRequested(session, 0);
    }

    session.loopPromise = runStreamPlaybackLoop(session);
    return true;
  }

  function isStreamActiveFor(msgId = null) {
    if (!activeStreamSession) return false;
    return msgId ? activeStreamSession.msgId === msgId : true;
  }

  function hasStagedFor(msgId = null) {
    return msgId ? stagedStreamSessions.has(msgId) : stagedStreamSessions.size > 0;
  }

  function findMessageById(msgId) {
    const chat = getActiveChat();
    if (chat) {
      const found = chat.messages.find((m) => m.id === msgId);
      if (found) return found;
    }
    for (let i = 0; i < state.chats.length; i++) {
      const found = state.chats[i].messages.find((m) => m.id === msgId);
      if (found) return found;
    }
    return null;
  }

  async function togglePlayback(msgId, fromUserGesture = true, opts = null) {
    if (state.micState !== 'idle') return;
    const isAuto = Boolean(opts && opts.isAuto);
    if (isAuto && !state.autoTts) return;

    if (state.ttsPlayingMsgId === msgId) {
      if (!state.ttsPaused) {
        if (state.ttsCurrentChunk && ttsAudio.src && !isSilentAudioSrc(ttsAudio.src)) {
          pauseActivePlayback();
        } else {
          stopActivePlayback('user_stop');
        }
        return;
      }
      if (resumeActivePlaybackIfCompatible()) return;
    }

    stopActivePlayback('switch_message', { keepAudioWarm: fromUserGesture });

    const msg = findMessageById(msgId);
    if (!msg) return;

    const snapshot = buildVoiceSnapshot();
    const reqCfg = buildRequestConfigFromSnapshot(snapshot);
    const speechMode = msg.role === 'assistant' ? getActiveSpeechMode() : 'all';
    const rawText = msg.role === 'user' ? (msg.text || '') : (msg.plainText || '');
    const cleaned = cleanTextForTts(rawText, reqCfg.ttsId, snapshot, speechMode);
    reqCfg.messageLang = getTtsProfile(reqCfg.ttsId).provider === 'gemini' ? detectTtsLanguage(cleaned) : null;
    const chunks = chunkTextForTts(cleaned, reqCfg.ttsId, snapshot);

    if (chunks.length === 0) {
      detachAndUnloadTtsAudio();
      releaseAudioSessionToIdle();
      showToast(
        speechMode === 'dialogue_only'
          ? 'No dialogue to speak'
          : (speechMode === 'summary_only' ? 'No summary to speak' : 'No text to speak')
      );
      return;
    }

    if (fromUserGesture) unlockAudioSyncInUserGesture(true);

    const sessionId = ++state.ttsSessionId;
    activePlaybackMeta = { sessionId, isAuto, firstChunkInPlayer: false };
    const controller = new AbortController();
    state.ttsAbortController = controller;
    state.ttsPlayingMsgId = msgId;
    state.ttsStreamingMsgId = null;
    state.ttsPaused = false;
    state.ttsMessageGainAnchor = null;
    state.ttsActiveModelId = reqCfg.ttsId;
    state.ttsActiveVoiceApiId = reqCfg.voiceApiId;
    state.ttsActiveSamplingKey = reqCfg.samplingKey;
    state.ttsActiveSignature = reqCfg.signature;
    state.ttsActiveTagPackKey = reqCfg.tagPackKey;
    state.ttsActiveSpeechMode = speechMode;
    state.ttsActiveVoiceSnapshot = snapshot;
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    state.ttsChunkWeights = chunks.map(getSpeakableCharWeight);
    state.ttsChunkActualSec = new Array(chunks.length).fill(null);
    state.ttsChunkLoaded = new Array(chunks.length).fill(false);
    state.ttsCanonicalChunks = new Array(chunks.length).fill(null);
    state.ttsActiveChunkIndex = -1;
    state.ttsLastChunkFrac = 0;
    state.ttsRepatching = false;
    state.ttsPendingSeek = null;
    state.ttsSeekInterrupt = null;
    state.ttsOnResumePrefetch = null;
    state.ttsScrubDragging = false;
    state.ttsScrubDragPct = 0;
    updateTtsIcons();

    let completedNaturally = false;

    try {
      const chunkBuffer = new Array(chunks.length).fill(null);

      const ensureChunkRequested = (idx) => {
        if (idx < 0 || idx >= chunks.length || state.ttsSessionId !== sessionId) return null;
        if (!chunkBuffer[idx]) {
          if (idx === 0 && state.ttsSessionId === sessionId) {
            bus.emit('tts:fetching', { msgId, chunkIndex: 0 });
          }
          const p = fetchTtsChunkCanonicalWav(chunks[idx], reqCfg, controller.signal)
            .then((canonical) => {
              recordBufferedMessageChunk(msgId, chunks.length, idx, canonical);
              if (state.ttsSessionId === sessionId) {
                state.ttsCanonicalChunks[idx] = canonical;
                state.ttsChunkLoaded[idx] = true;
                const durSec = getCanonicalWavDurationSec(canonical);
                if (durSec) state.ttsChunkActualSec[idx] = durSec;
                updateScrubBarUI();
                // Pre-bake upcoming chunk DSP/RMS in RAM immediately so chunk handoffs stay synchronous on iOS Safari
                if (idx > 0 || state.ttsActiveChunkIndex < 0) {
                  prebakeChunkInBackground(canonical, sessionId);
                }
              }
              return canonical;
            });
          p.catch(() => {});
          chunkBuffer[idx] = p;
        }
        return chunkBuffer[idx];
      };

      ensureChunkRequested(0);

      let i = 0;
      let startFrac = 0;
      let startPaused = false;

      while (i < chunks.length) {
        if (state.ttsSessionId !== sessionId || isAutoPlaybackBlockedBeforeStart(sessionId)) return;

        if (!state.ttsCanonicalChunks[i] && !state.ttsPaused) {
          startSilentKeepalive(sessionId);
        }

        const canonical = state.ttsCanonicalChunks[i] || (await ensureChunkRequested(i));
        if (state.ttsSessionId !== sessionId || isAutoPlaybackBlockedBeforeStart(sessionId)) return;

        if (state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          continue;
        }

        ttsAudioBoundChunkIndex = -1;
        ttsAudioBoundUrl = '';
        state.ttsActiveChunkIndex = i;
        state.ttsLastChunkFrac = startFrac;
        releaseWindowedSessionChunks(null, chunkBuffer, i);
        updateScrubBarUI();

        let heldBeforeChunk0 = false;
        if (i === 0 && !startPaused && holdBeforePlay) {
          holdBeforePlay = false;
          startPaused = true;
          heldBeforeChunk0 = true;
        }
        const playResult = await playCanonicalChunkOnSingleAudio(
          canonical,
          sessionId,
          () => {
            if (i + 1 < chunks.length) {
              if (!chunkBuffer[i + 1]) {
                ensureChunkRequested(i + 1);
              } else if (state.ttsCanonicalChunks[i + 1]) {
                prebakeChunkInBackground(state.ttsCanonicalChunks[i + 1], sessionId);
              }
            }
          },
          startFrac,
          startPaused,
          null,
          heldBeforeChunk0
        );

        if (playResult === 'aborted' || state.ttsSessionId !== sessionId) return;

        releaseCanonicalDspBuffers(canonical, true);

        if (playResult === 'seek' && state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          releaseWindowedSessionChunks(null, chunkBuffer, i);
          continue;
        }

        state.ttsLastChunkFrac = 1;
        updateScrubBarUI();
        i += 1;
        releaseWindowedSessionChunks(null, chunkBuffer, i);
        startFrac = 0;
        startPaused = false;
      }

      completedNaturally = true;
    } catch (err) {
      if (state.ttsSessionId !== sessionId || (err && err.name === 'AbortError')) return;
      showToast(err && err.message ? err.message : 'TTS playback error');
    } finally {
      if (state.ttsSessionId === sessionId) {
        activeChunkOnEnded = null;
        activeChunkOnError = null;
        detachAndUnloadTtsAudio();
        clearActivePlaybackStateFields();
        if (state.handsFree) {
          trimIdleTtsMemory({ preserveCurrent: false, aggressive: true });
        } else {
          enforceRamBudget({ preserveCurrent: false });
        }
        releaseAudioSessionToIdle();
        updateTtsIcons();
        if (completedNaturally) {
          bus.emit('tts:ended', { msgId });
        }
      }
    }
  }

  function applyTtsButtonState(btn, msgId) {
    const isTarget = msgId === state.ttsPlayingMsgId;
    const isPlaying = isTarget && !state.ttsPaused;
    const isPaused = isTarget && state.ttsPaused;
    btn.innerHTML = isPlaying ? ICONS.pauseAudio : ICONS.speaker;
    btn.classList.toggle('speaking', isPlaying);
    btn.classList.toggle('active', isPaused);
    btn.setAttribute('aria-label', isPlaying ? 'Pause' : (isPaused ? 'Resume audio' : 'Speak'));
  }

  function getCanonicalWavDurationSec(canonical) {
    if (!canonical || !canonical.isPatchableWav || !canonical.originalWav) return null;
    const byteRate = (canonical.origSampleRate || 0) * (canonical.blockAlign || 0);
    if (!byteRate) return null;
    const buf = canonical.originalWav;
    let dataBytes = Math.max(0, buf.byteLength - 44);
    if (buf.byteLength >= 44) {
      const view = new DataView(buf);
      let off = 12;
      while (off + 8 <= buf.byteLength) {
        const id = readFourCC(view, off);
        const size = view.getUint32(off + 4, true);
        if (id === 'data') {
          dataBytes = size === 0xFFFFFFFF ? Math.max(0, buf.byteLength - (off + 8)) : Math.min(size, Math.max(0, buf.byteLength - (off + 8)));
          break;
        }
        off += 8 + size + (size % 2);
      }
    }
    const sec = dataBytes / byteRate;
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  }

  function getSpeakableCharWeight(chunkText) {
    if (!chunkText) return 1;
    const stripped = String(chunkText)
      .replace(TTS_ANY_TOKEN_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Math.max(1, stripped.length);
  }

  function resetTtsScrubState() {
    ttsAudioBoundChunkIndex = -1;
    ttsAudioBoundUrl = '';
    state.ttsChunkWeights = [];
    state.ttsChunkActualSec = [];
    state.ttsChunkLoaded = [];
    state.ttsCanonicalChunks = [];
    state.ttsActiveChunkIndex = -1;
    state.ttsLastChunkFrac = 0;
    state.ttsRepatching = false;
    state.ttsSeekInterrupt = null;
    state.ttsPendingSeek = null;
    state.ttsOnResumePrefetch = null;
    state.ttsScrubDragging = false;
    state.ttsScrubDragPct = 0;
    if (ttsScrubBar) ttsScrubBar.classList.remove('is-scrubbing');
  }

  function computeTtsDurationModel() {
    const weights = state.ttsChunkWeights;
    if (!state.ttsPlayingMsgId || !Array.isArray(weights) || weights.length === 0) {
      return { durs: [], totalDur: 0, loadedDur: 0, maxLoadedChunkIdx: -1, bufferedPct: 0 };
    }

    let sumActualSec = 0;
    let sumActualWeight = 0;
    for (let k = 0; k < weights.length; k++) {
      const sec = state.ttsChunkActualSec[k];
      if (typeof sec === 'number' && sec > 0) {
        sumActualSec += sec;
        sumActualWeight += weights[k];
      }
    }
    const secPerChar = sumActualWeight > 0 ? (sumActualSec / sumActualWeight) : 0.068;

    const durs = new Array(weights.length);
    let totalDur = 0;
    for (let k = 0; k < weights.length; k++) {
      const actual = state.ttsChunkActualSec[k];
      const d = (typeof actual === 'number' && actual > 0) ? actual : (weights[k] * secPerChar);
      durs[k] = d;
      totalDur += d;
    }

    let maxLoadedChunkIdx = -1;
    let loadedDur = 0;
    for (let k = 0; k < weights.length; k++) {
      if (state.ttsChunkLoaded[k]) {
        maxLoadedChunkIdx = k;
        loadedDur += durs[k];
      } else {
        break;
      }
    }

    const bufferedPct = totalDur > 0 ? Math.max(0, Math.min(100, (loadedDur / totalDur) * 100)) : 0;
    return { durs, totalDur, loadedDur, maxLoadedChunkIdx, bufferedPct };
  }

  function computeTtsScrubMetrics() {
    const model = computeTtsDurationModel();
    if (model.totalDur <= 0) return { bufferedPct: 0, playedPct: 0 };

    const bufferedPct = model.bufferedPct;
    if (state.ttsScrubDragging) {
      const clampedDrag = Math.max(0, Math.min(bufferedPct, state.ttsScrubDragPct));
      state.ttsScrubDragPct = clampedDrag;
      return { bufferedPct, playedPct: clampedDrag };
    }

    let playedPct = 0;
    const activeIdx = state.ttsActiveChunkIndex;
    if (activeIdx >= 0 && activeIdx < model.durs.length) {
      let completedDur = 0;
      for (let k = 0; k < activeIdx; k++) completedDur += model.durs[k];

      let frac = state.ttsLastChunkFrac || 0;
      if (state.ttsPaused) {
        if (state.ttsPausedDuration > 0) {
          frac = Math.max(0, Math.min(1, (state.ttsPausedTime || 0) / state.ttsPausedDuration));
        }
      } else if (
        !state.ttsRepatching &&
        state.ttsCurrentChunk &&
        ttsAudioBoundChunkIndex === activeIdx &&
        ttsAudioBoundUrl &&
        ttsAudio.src === ttsAudioBoundUrl &&
        !isSilentAudioSrc(ttsAudio.src) &&
        Number.isFinite(ttsAudio.duration) &&
        ttsAudio.duration > 0 &&
        !(ttsAudio.ended && frac < 0.85)
      ) {
        const rawFrac = Math.max(0, Math.min(1, (ttsAudio.currentTime || 0) / ttsAudio.duration));
        // Ignore single-frame stale EOF cursor carried over across chunk src swap before playback advances
        if (!(frac < 0.15 && rawFrac > 0.92 && ttsAudio.readyState < 3)) {
          frac = rawFrac;
          state.ttsLastChunkFrac = frac;
        }
      }

      const playedDur = completedDur + (model.durs[activeIdx] * frac);
      playedPct = Math.max(0, Math.min(bufferedPct, (playedDur / model.totalDur) * 100));
    }

    return { bufferedPct, playedPct };
  }

  function mapPercentToChunkTarget(rawPct) {
    const model = computeTtsDurationModel();
    if (model.maxLoadedChunkIdx < 0 || model.totalDur <= 0 || model.loadedDur <= 0) return null;

    const clampedPct = Math.max(0, Math.min(model.bufferedPct, Number(rawPct) || 0));
    const maxSec = Math.max(0, model.loadedDur - 0.05);
    const targetSec = Math.max(0, Math.min(maxSec, (clampedPct / 100) * model.totalDur));

    let acc = 0;
    for (let k = 0; k <= model.maxLoadedChunkIdx; k++) {
      const segDur = model.durs[k];
      if (targetSec < acc + segDur || k === model.maxLoadedChunkIdx) {
        const localSec = Math.max(0, targetSec - acc);
        const chunkFrac = segDur > 0 ? Math.max(0, Math.min(0.99, localSec / segDur)) : 0;
        return { chunkIndex: k, chunkFrac, clampedPct };
      }
      acc += segDur;
    }
    return null;
  }

  function seekActiveTtsToPercent(rawPct) {
    if (!state.ttsPlayingMsgId) return;
    const target = mapPercentToChunkTarget(rawPct);
    if (!target) {
      updateScrubBarUI();
      return;
    }

    if (
      target.chunkIndex === state.ttsActiveChunkIndex &&
      state.ttsCurrentChunk &&
      ttsAudioBoundChunkIndex === target.chunkIndex &&
      ttsAudioBoundUrl &&
      ttsAudio.src === ttsAudioBoundUrl &&
      !isSilentAudioSrc(ttsAudio.src) &&
      Number.isFinite(ttsAudio.duration) &&
      ttsAudio.duration > 0
    ) {
      const newTime = Math.max(0, Math.min(ttsAudio.duration - 0.05, target.chunkFrac * ttsAudio.duration));
      try { ttsAudio.currentTime = newTime; } catch (_) {}
      state.ttsLastChunkFrac = target.chunkFrac;
      if (state.ttsPaused) {
        state.ttsPausedTime = newTime;
        state.ttsPausedDuration = ttsAudio.duration;
      }
      updateScrubBarUI();
      return;
    }

    state.ttsPendingSeek = {
      chunkIndex: target.chunkIndex,
      chunkFrac: target.chunkFrac,
      paused: state.ttsPaused
    };
    state.ttsLastChunkFrac = target.chunkFrac;
    if (typeof state.ttsSeekInterrupt === 'function') state.ttsSeekInterrupt();
    else updateScrubBarUI();
  }

  function updateScrubBarUI() {
    const isPlaying = Boolean(state.ttsPlayingMsgId && !state.ttsPaused);
    const isPaused = Boolean(state.ttsPlayingMsgId && state.ttsPaused);

    if (scrubPlayBtn) {
      scrubPlayBtn.innerHTML = isPlaying ? ICONS.pauseAudio : ICONS.playAudio;
      scrubPlayBtn.classList.toggle('is-playing', isPlaying);
      scrubPlayBtn.setAttribute('aria-label', isPlaying ? 'Pause' : (isPaused ? 'Resume audio' : 'Speak last message'));
    }

    if (ttsScrubBar) {
      const { bufferedPct, playedPct } = computeTtsScrubMetrics();
      ttsScrubBar.style.setProperty('--scrub-buffered', `${bufferedPct.toFixed(2)}%`);
      ttsScrubBar.style.setProperty('--scrub-progress', `${playedPct.toFixed(2)}%`);
    }
  }

  function getLastPlayableAssistantMessage() {
    const chat = getActiveChat();
    if (!chat || !Array.isArray(chat.messages)) return null;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m && m.role === 'assistant' && !m.isError && !m.liveThinking && (m.plainText || '').trim()) {
        return m;
      }
    }
    return null;
  }

  const scrubDrag = {
    pointerId: null,
    startX: 0,
    dragging: false,
    captureEl: null,
    suppressClickUntil: 0
  };

  function getScrubClampedPctForClientX(clientX) {
    if (!ttsScrubBar) return 0;
    const rect = ttsScrubBar.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const rawPct = ((clientX - rect.left) / rect.width) * 100;
    const { bufferedPct } = computeTtsDurationModel();
    return Math.max(0, Math.min(bufferedPct, rawPct));
  }

  function finishScrubDrag(commitSeek) {
    if (scrubDrag.pointerId === null) return;
    const wasDragging = scrubDrag.dragging;
    const pid = scrubDrag.pointerId;
    const capEl = scrubDrag.captureEl || ttsScrubBar;
    scrubDrag.pointerId = null;
    scrubDrag.dragging = false;
    scrubDrag.captureEl = null;

    if (ttsScrubBar) {
      ttsScrubBar.classList.remove('is-scrubbing');
    }
    if (capEl) {
      try {
        if (capEl.hasPointerCapture && capEl.hasPointerCapture(pid)) {
          capEl.releasePointerCapture(pid);
        }
      } catch (_) {}
    }

    if (wasDragging) {
      scrubDrag.suppressClickUntil = Date.now() + 400;
      const finalPct = state.ttsScrubDragPct;
      state.ttsScrubDragging = false;
      if (commitSeek) seekActiveTtsToPercent(finalPct);
      else updateScrubBarUI();
    } else {
      state.ttsScrubDragging = false;
    }
  }

  function beginExternalScrub(pointerId, clientX, captureEl = null) {
    if (state.micState !== 'idle' || !state.ttsPlayingMsgId) return false;
    if (computeTtsDurationModel().bufferedPct <= 0) return false;
    scrubDrag.pointerId = pointerId;
    scrubDrag.startX = clientX;
    scrubDrag.dragging = false;
    scrubDrag.captureEl = captureEl || ttsScrubBar;
    return true;
  }

  function moveExternalScrub(pointerId, clientX) {
    if (scrubDrag.pointerId === null || pointerId !== scrubDrag.pointerId) return false;
    if (!state.ttsPlayingMsgId) {
      finishScrubDrag(false);
      return false;
    }
    if (!scrubDrag.dragging) {
      if (Math.abs(clientX - scrubDrag.startX) < 6) return true;
      scrubDrag.dragging = true;
      state.ttsScrubDragging = true;
      if (ttsScrubBar) ttsScrubBar.classList.add('is-scrubbing');
      const capEl = scrubDrag.captureEl || ttsScrubBar;
      if (capEl) {
        try { capEl.setPointerCapture(pointerId); } catch (_) {}
      }
    }
    state.ttsScrubDragPct = getScrubClampedPctForClientX(clientX);
    updateScrubBarUI();
    return true;
  }

  function endExternalScrub(pointerId, clientX, commitSeek = true) {
    if (scrubDrag.pointerId === null || pointerId !== scrubDrag.pointerId) return false;
    if (commitSeek && scrubDrag.dragging && typeof clientX === 'number') {
      state.ttsScrubDragPct = getScrubClampedPctForClientX(clientX);
    }
    finishScrubDrag(Boolean(commitSeek));
    return true;
  }

  if (ttsScrubBar) {
    ttsScrubBar.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!state.ttsPlayingMsgId) return;
      if (computeTtsDurationModel().bufferedPct <= 0) return;
      if (state.handsFree) {
        e.stopPropagation();
      }
      beginExternalScrub(e.pointerId, e.clientX, ttsScrubBar);
    });

    window.addEventListener('pointermove', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      moveExternalScrub(e.pointerId, e.clientX);
    });

    window.addEventListener('pointerup', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      endExternalScrub(e.pointerId, e.clientX, true);
    });

    window.addEventListener('pointercancel', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      endExternalScrub(e.pointerId, e.clientX, false);
    });

    ttsScrubBar.addEventListener('click', (e) => {
      if (state.handsFree || Date.now() < scrubDrag.suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  if (scrubPlayBtn) {
    scrubPlayBtn.addEventListener('click', () => {
      if (state.handsFree || state.micState !== 'idle') return;
      if (Date.now() < scrubDrag.suppressClickUntil) return;
      if (state.ttsPlayingMsgId) {
        togglePlayback(state.ttsPlayingMsgId, true);
        return;
      }
      const lastAi = getLastPlayableAssistantMessage();
      if (!lastAi) {
        showToast('No AI response to speak');
        return;
      }
      togglePlayback(lastAi.id, true);
    });
  }

  function updateTtsIcons() {
    document.querySelectorAll('[data-tts-btn]').forEach((btn) => {
      applyTtsButtonState(btn, btn.dataset.ttsBtn);
    });
    updateScrubBarUI();
  }

  bus.on('mic:starting', () => stopActivePlayback('mic_start'));
  bus.on('memory:pressure', (opts) => trimIdleTtsMemory(opts || { preserveCurrent: true, aggressive: true }));
  bus.on('ai:done', (info) => {
    if (!info || !info.msgId || !state.autoTts || state.micState !== 'idle') return;
    if (info.skipAutoTts) return;
    if (handledStreamMsgIds.has(info.msgId)) return;
    if (activeStreamSession && activeStreamSession.msgId === info.msgId) return;
    if (stagedStreamSessions.has(info.msgId)) return;
    togglePlayback(info.msgId, false, { isAuto: true });
  });


  /* =========================================================================
     LAYER 5: BUFFERED MESSAGE AUDIO EXPORT -> MP3 (ACTIVE SPEED/PITCH/DSP)
     ========================================================================= */
  const LAMEJS_CDN_URLS = [
    'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js',
    'https://unpkg.com/lamejs@1.2.1/lame.min.js'
  ];
  let lamejsLoadPromise = null;

  function loadLameJsLibrary() {
    if (window.lamejs && typeof window.lamejs.Mp3Encoder === 'function') {
      return Promise.resolve(window.lamejs);
    }
    if (lamejsLoadPromise) return lamejsLoadPromise;

    lamejsLoadPromise = (async () => {
      for (let i = 0; i < LAMEJS_CDN_URLS.length; i++) {
        const url = LAMEJS_CDN_URLS[i];
        try {
          await new Promise((resolve, reject) => {
            const sc = document.createElement('script');
            sc.src = url;
            sc.async = true;
            sc.onload = () => resolve();
            sc.onerror = () => {
              sc.remove();
              reject(new Error('Failed to load lamejs'));
            };
            document.head.appendChild(sc);
          });
          if (window.lamejs && typeof window.lamejs.Mp3Encoder === 'function') {
            return window.lamejs;
          }
        } catch (_) {}
      }
      lamejsLoadPromise = null;
      return null;
    })();

    return lamejsLoadPromise;
  }

  function preloadMp3Encoder() {
    loadLameJsLibrary().catch(() => {});
  }

  // Pitch-preserving WSOLA time-stretcher for export when Speed/Pitch compensation ratio != 1.0
  function wsolaTimeStretchMono(input, sampleRate, tempoRatio) {
    if (!input || input.length < 2048 || Math.abs(tempoRatio - 1.0) < 0.008) {
      return input;
    }
    const safeRatio = Math.max(0.5, Math.min(2.5, Number(tempoRatio) || 1.0));
    let winLen = Math.round(sampleRate * 0.024);
    if (winLen % 2 === 1) winLen += 1;
    const hopOut = winLen >> 1;
    const hopIn = hopOut * safeRatio;
    const search = Math.round(sampleRate * 0.008);

    const hann = new Float32Array(winLen);
    for (let i = 0; i < winLen; i++) {
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winLen));
    }

    const nIn = input.length;
    const nOut = Math.max(winLen, Math.round(nIn / safeRatio));
    const out = new Float32Array(nOut + winLen);
    const norm = new Float32Array(nOut + winLen);

    for (let i = 0; i < winLen; i++) {
      const w = hann[i];
      out[i] += input[i] * w;
      norm[i] += w;
    }

    let outPos = hopOut;
    let prevInPos = 0;
    let stepIdx = 1;

    while (outPos + winLen <= out.length) {
      const targetIn = Math.round(stepIdx * hopIn);
      if (targetIn + winLen > nIn) break;

      let chosen = targetIn;
      const refStart = prevInPos + hopOut;
      if (refStart + hopOut <= nIn) {
        const lo = Math.max(0, targetIn - search);
        const hi = Math.min(nIn - winLen, targetIn + search);
        let bestCorr = -1e30;
        for (let cand = lo; cand <= hi; cand += 2) {
          let corr = 0;
          for (let k = 0; k < hopOut; k += 4) {
            corr += input[refStart + k] * input[cand + k];
          }
          if (corr > bestCorr) {
            bestCorr = corr;
            chosen = cand;
          }
        }
      }

      for (let i = 0; i < winLen; i++) {
        const w = hann[i];
        out[outPos + i] += input[chosen + i] * w;
        norm[outPos + i] += w;
      }
      prevInPos = chosen;
      outPos += hopOut;
      stepIdx += 1;
    }

    const validLen = Math.min(out.length, outPos + hopOut);
    const res = new Float32Array(validLen);
    for (let i = 0; i < validLen; i++) {
      const nVal = norm[i];
      res[i] = nVal > 1e-4 ? Math.max(-1, Math.min(1, out[i] / nVal)) : out[i];
    }
    return res;
  }

  function encodeFloatChannelsToMp3Blob(channels, sampleRate, kbps = 128) {
    if (!window.lamejs || typeof window.lamejs.Mp3Encoder !== 'function') return null;
    if (!Array.isArray(channels) || channels.length === 0 || !channels[0]) return null;
    const isStereo = channels.length >= 2 && Boolean(channels[1]);
    const chL = channels[0];
    const chR = isStereo ? channels[1] : null;
    const numFrames = isStereo ? Math.min(chL.length, chR.length) : chL.length;
    if (numFrames <= 0) return null;

    const encoder = new window.lamejs.Mp3Encoder(isStereo ? 2 : 1, sampleRate, isStereo ? Math.max(160, kbps) : kbps);
    const pcmL = new Int16Array(numFrames);
    const pcmR = isStereo ? new Int16Array(numFrames) : null;
    for (let i = 0; i < numFrames; i++) {
      const sL = Math.max(-1, Math.min(1, chL[i] || 0));
      pcmL[i] = sL < 0 ? Math.round(sL * 0x8000) : Math.round(sL * 0x7fff);
      if (isStereo) {
        const sR = Math.max(-1, Math.min(1, chR[i] || 0));
        pcmR[i] = sR < 0 ? Math.round(sR * 0x8000) : Math.round(sR * 0x7fff);
      }
    }

    const mp3Parts = [];
    const blockSize = 1152;
    for (let i = 0; i < numFrames; i += blockSize) {
      const end = Math.min(i + blockSize, numFrames);
      const encoded = isStereo
        ? encoder.encodeBuffer(pcmL.subarray(i, end), pcmR.subarray(i, end))
        : encoder.encodeBuffer(pcmL.subarray(i, end));
      if (encoded && encoded.length > 0) {
        mp3Parts.push(new Uint8Array(encoded));
      }
    }
    const tail = encoder.flush();
    if (tail && tail.length > 0) {
      mp3Parts.push(new Uint8Array(tail));
    }
    if (mp3Parts.length === 0) return null;
    return new Blob(mp3Parts, { type: 'audio/mpeg' });
  }

  async function collectBufferedChunkRefsForMessage(msgId) {
    if (!msgId) return { refs: [], totalChunks: 0 };
    await ensureTtsIdbIndex();

    const isKeyAvailable = (k) => Boolean(k && (ttsOriginalWavCache.has(k) || ttsIdbMeta.has(k)));

    // 1. Active playing/paused message buffer (captures partial downloads immediately without loading IDB WAVs)
    if (state.ttsPlayingMsgId === msgId && Array.isArray(state.ttsChunkLoaded) && state.ttsChunkLoaded.length > 0) {
      const total = state.ttsChunkLoaded.length;
      const msgRec = ttsBufferedByMsgId.get(msgId);
      const refs = [];
      for (let i = 0; i < total; i++) {
        const ramChunk = Array.isArray(state.ttsCanonicalChunks) ? state.ttsCanonicalChunks[i] : null;
        const key = (ramChunk && ramChunk._cacheKey) || (msgRec && Array.isArray(msgRec.keys) ? msgRec.keys[i] : null);
        if (ramChunk) {
          refs.push({ key: key || null, canonical: ramChunk });
        } else if (state.ttsChunkLoaded[i] && isKeyAvailable(key)) {
          refs.push({ key, canonical: null });
        }
      }
      if (refs.length > 0) {
        return { refs, totalChunks: total };
      }
    }

    // 2. Recent per-message key registry (checks RAM + lightweight IDB metadata index, zero WAV deserialization)
    const msgRec = ttsBufferedByMsgId.get(msgId);
    if (msgRec && Array.isArray(msgRec.keys)) {
      const refs = [];
      for (let i = 0; i < msgRec.keys.length; i++) {
        const key = msgRec.keys[i];
        if (isKeyAvailable(key)) {
          refs.push({ key, canonical: ttsOriginalWavCache.get(key) || null });
        }
      }
      if (refs.length > 0) {
        return { refs, totalChunks: msgRec.totalChunks || msgRec.keys.length };
      }
    }

    // 3. Fallback: inspect lightweight IDB metadata index under current config (zero network requests, zero WAV reads)
    const msg = findMessageById(msgId);
    if (!msg) return { refs: [], totalChunks: 0 };
    const reqCfg = buildCurrentRequestConfig();
    const speechMode = msg.role === 'assistant' ? getActiveSpeechMode() : 'all';
    const rawText = msg.role === 'user' ? (msg.text || '') : (msg.plainText || '');
    const cleaned = cleanTextForTts(rawText, reqCfg.ttsId, null, speechMode);
    const isGemini = getTtsProfile(reqCfg.ttsId).provider === 'gemini';
    reqCfg.messageLang = isGemini ? detectTtsLanguage(cleaned) : null;
    const textChunks = chunkTextForTts(cleaned, reqCfg.ttsId);
    if (textChunks.length === 0) return { refs: [], totalChunks: 0 };

    const refs = [];
    for (let i = 0; i < textChunks.length; i++) {
      const chunkLang = isGemini ? detectTtsLanguage(textChunks[i], reqCfg.messageLang) : null;
      const cacheKey = buildTtsChunkCacheKey(reqCfg.signature, textChunks[i], chunkLang, isGemini, reqCfg.geminiSysPromptKey || '');
      if (isKeyAvailable(cacheKey)) {
        refs.push({ key: cacheKey, canonical: ttsOriginalWavCache.get(cacheKey) || null });
      }
    }
    return { refs, totalChunks: textChunks.length };
  }

  async function getMessageBufferedAudioStatus(msgId) {
    const res = await collectBufferedChunkRefsForMessage(msgId);
    return { loaded: res.refs.length, total: res.totalChunks };
  }

  function triggerBlobDownloadFallback(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 30000);
  }

  let audioExportInProgress = false;

  async function downloadMessageAudio(msgId) {
    if (audioExportInProgress || !msgId) return { ok: false, empty: true };
    const { refs, totalChunks } = await collectBufferedChunkRefsForMessage(msgId);
    // Strict requirement: if nothing is buffered for this message, do NOT open any save dialog
    if (refs.length === 0) {
      return { ok: false, empty: true };
    }

    audioExportInProgress = true;
    try {
      const safeSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft && state.voiceDraft.speed) || 1.0));
      const safePitch = Math.max(0.75, Math.min(1.25, Number(state.voiceDraft && state.voiceDraft.pitch) || 1.0));
      const dspOpts = getCurrentTtsDspOptions(safePitch);

      // Kick off lamejs load in parallel with chunk DSP rendering
      const lamePromise = loadLameJsLibrary();

      const chunkChannelParts = [];
      let exportRate = NATIVE_MP3_DECODE_RATE;
      let exportChannelCount = 1;
      let appliedPitch = 1.0;
      const exportGainAnchor = { value: null };
      let loadedCount = 0;

      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i];
        const canonical = ref.canonical || (ref.key ? await getTtsCachePersistent(ref.key, { skipRamCache: true }) : null);
        if (!canonical) continue;
        loadedCount += 1;
        try {
          const processed = await renderDspProcessedWav(canonical, dspOpts, exportGainAnchor);
          if (!processed || !processed.wavBuf) continue;
          const extracted = extractChannelsFloatFromWav(processed.wavBuf);
          if (!extracted || !Array.isArray(extracted.channels) || !extracted.channels[0] || extracted.channels[0].length === 0) continue;
          exportRate = extracted.sampleRate || NATIVE_MP3_DECODE_RATE;
          if (extracted.channels.length >= 2) exportChannelCount = 2;
          if (processed.pitchBaked) appliedPitch = processed.bakedPitch || safePitch;
          chunkChannelParts.push(extracted.channels);
        } finally {
          if (canonical !== state.ttsCurrentChunk) {
            releaseCanonicalDspBuffers(canonical, true);
          }
        }
      }

      if (chunkChannelParts.length === 0) {
        return { ok: false, empty: true };
      }

      // Stitch loaded chunks with a tiny 35 ms clean pause between them (preserving stereo when Space / Air is active)
      const gapFrames = Math.round(exportRate * 0.035);
      let totalLen = 0;
      chunkChannelParts.forEach((chs, idx) => {
        totalLen += chs[0].length + (idx > 0 ? gapFrames : 0);
      });
      let stitchedChannels = [];
      for (let c = 0; c < exportChannelCount; c++) {
        const buf = new Float32Array(totalLen);
        let cursor = 0;
        for (let i = 0; i < chunkChannelParts.length; i++) {
          if (i > 0) cursor += gapFrames;
          const srcCh = chunkChannelParts[i][c] || chunkChannelParts[i][0];
          buf.set(srcCh, cursor);
          cursor += srcCh.length;
        }
        stitchedChannels.push(buf);
      }
      chunkChannelParts.length = 0;

      // Apply exact Speed compensation (matches <audio> playbackRate = speed / appliedPitch with preservesPitch=true)
      const tempoRatio = safeSpeed / (appliedPitch || 1.0);
      let finalChannels;
      if (Math.abs(tempoRatio - 1.0) >= 0.01) {
        finalChannels = stitchedChannels.map((ch) => wsolaTimeStretchMono(ch, exportRate, tempoRatio));
        stitchedChannels = null;
      } else {
        finalChannels = stitchedChannels;
      }

      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const partTag = loadedCount < totalChunks ? `-part${loadedCount}of${totalChunks}` : '';

      await lamePromise;
      let outBlob = encodeFloatChannelsToMp3Blob(finalChannels, exportRate, 128);
      let filename = `voice-${stamp}${partTag}.mp3`;
      let mimeType = 'audio/mpeg';

      if (!outBlob) {
        // Offline fallback if MP3 encoder CDN could not be loaded
        const wavBuf = encodeFloatChannelsToWav(finalChannels, exportRate);
        outBlob = new Blob([wavBuf], { type: 'audio/wav' });
        filename = `voice-${stamp}${partTag}.wav`;
        mimeType = 'audio/wav';
      }

      // Prefer native iOS Share / Save to Files sheet when supported, else standard <a download> save dialog
      let shared = false;
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File === 'function') {
        try {
          const shareFile = new File([outBlob], filename, { type: mimeType });
          if (!navigator.canShare || navigator.canShare({ files: [shareFile] })) {
            await navigator.share({ files: [shareFile] });
            shared = true;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            shared = true; // User intentionally dismissed the save sheet
          }
        }
      }

      if (!shared) {
        triggerBlobDownloadFallback(outBlob, filename);
      }

      return { ok: true, loaded: loadedCount, total: totalChunks, format: mimeType === 'audio/mpeg' ? 'mp3' : 'wav' };
    } catch (err) {
      showToast(err && err.message ? err.message : 'Failed to save audio');
      return { ok: false, empty: false };
    } finally {
      audioExportInProgress = false;
    }
  }

  /* =========================================================================
     ARCHIVE: SERVER SPEED (DISABLED — isolated for clean removal; Fish Audio never sends payload.speed)
     ========================================================================= */
  const ARCHIVE_SERVER_SPEED = Object.freeze({
    enabled: false,
    resolve(ttsId, voiceDraft) {
      if (!this.enabled) return null;
      const prof = getTtsProfile(ttsId);
      if (!prof || !prof.caps || !prof.caps.serverSpeed) return null;
      if (typeof core.clampTtsServerSpeed === 'function') {
        return core.clampTtsServerSpeed(voiceDraft && voiceDraft.serverSpeed, ttsId);
      }
      const n = Number(voiceDraft && voiceDraft.serverSpeed);
      return Number.isFinite(n) ? Math.max(0.7, Math.min(1.3, n)) : 1.0;
    },
    buildCachePart(ttsId, serverSpeed) {
      if (!this.enabled) return '';
      const prof = getTtsProfile(ttsId);
      if (prof && prof.caps && prof.caps.serverSpeed && typeof serverSpeed === 'number' && Math.abs(serverSpeed - 1.0) >= 0.001) {
        return `spd=${serverSpeed.toFixed(2)}`;
      }
      return '';
    },
    applyPayload(payload, prof, serverSpeed, droppedOptions) {
      if (!this.enabled) return false;
      if (
        prof && prof.caps && prof.caps.serverSpeed &&
        typeof serverSpeed === 'number' &&
        (!droppedOptions || (!droppedOptions.has('speed') && !droppedOptions.has('__all__')))
      ) {
        payload.speed = serverSpeed;
        return true;
      }
      return false;
    }
  });
  /* =========================================================================
     END ARCHIVE: SERVER SPEED
     ========================================================================= */

  function getHeardProgress() {
    if (!state.ttsPlayingMsgId) return null;
    const msgId = state.ttsPlayingMsgId;
    const weights = Array.isArray(state.ttsChunkWeights) ? state.ttsChunkWeights : [];
    const activeIdx = typeof state.ttsActiveChunkIndex === 'number' ? state.ttsActiveChunkIndex : -1;
    let frac = 0;
    if (activeIdx >= 0) {
      if (state.ttsPaused) {
        if (state.ttsPausedDuration > 0) {
          frac = Math.max(0, Math.min(1, (state.ttsPausedTime || 0) / state.ttsPausedDuration));
        } else {
          frac = Math.max(0, Math.min(1, Number(state.ttsLastChunkFrac) || 0));
        }
      } else if (
        !state.ttsRepatching &&
        state.ttsCurrentChunk &&
        ttsAudioBoundChunkIndex === activeIdx &&
        ttsAudioBoundUrl &&
        ttsAudio.src === ttsAudioBoundUrl &&
        !isSilentAudioSrc(ttsAudio.src) &&
        Number.isFinite(ttsAudio.duration) &&
        ttsAudio.duration > 0
      ) {
        frac = Math.max(0, Math.min(1, (ttsAudio.currentTime || 0) / ttsAudio.duration));
      } else {
        frac = Math.max(0, Math.min(1, Number(state.ttsLastChunkFrac) || 0));
      }
    }
    let heardChars = 0;
    if (activeIdx >= 0 && weights.length > 0) {
      for (let k = 0; k < activeIdx && k < weights.length; k++) {
        heardChars += Math.max(0, Number(weights[k]) || 0);
      }
      if (activeIdx < weights.length) {
        heardChars += Math.round((Math.max(0, Number(weights[activeIdx]) || 0)) * frac);
      }
    }
    const metrics = computeTtsScrubMetrics();
    return {
      msgId,
      heardChars: Math.max(0, Math.round(heardChars)),
      chunkIndex: activeIdx,
      chunkFrac: frac,
      totalChunks: weights.length,
      playedPct: metrics ? metrics.playedPct : 0
    };
  }

  APP.tts = {
    toggle: togglePlayback,
    pause: pauseActivePlayback,
    resume: resumeActivePlaybackIfCompatible,
    stop: stopActivePlayback,
    setHoldBeforePlay,
    isHoldBeforePlay,
    isPaused: () => Boolean(state.ttsPlayingMsgId && state.ttsPaused),
    getHeardProgress,
    beginStream: beginStreamPlayback,
    pushStreamText,
    endStream: endStreamPlayback,
    abortStream: abortStreamPlayback,
    updateStreamVoice,
    commitStaged: commitStagedPlayback,
    abortAllStaged: abortAllStagedPlayback,
    cancelPendingAuto: cancelPendingAutoPlayback,
    isStreamActive: isStreamActiveFor,
    hasStaged: hasStagedFor,
    releaseIdleAudio: releaseIdleAudioOnLifecycle,
    trimMemory: trimIdleTtsMemory,
    getCacheStats: getTtsCacheStats,
    unlockSync: unlockAudioSyncInUserGesture,
    ensureKeepalive: ensureKeepaliveRunning,
    clearBgPrime,
    playUiChime,
    stopUiChime,
    syncMediaSessionHandsFree,
    isSpeakingRealAudio: () => Boolean(
      state.ttsPlayingMsgId &&
      !state.ttsPaused &&
      ttsAudio.src &&
      !isSilentAudioSrc(ttsAudio.src) &&
      (realAudioHasStartedPlaying || (!ttsAudio.paused && ttsAudio.currentTime > 0))
    ),
    getPlaybackLevel: (mode) => {
      if (!state.ttsPlayingMsgId || state.ttsPaused || !ttsAudio.src || isSilentAudioSrc(ttsAudio.src) || ttsAudio.paused) {
        return 0;
      }
      const meta = activePlaybackEnvelope;
      const useVoiceBand = mode === 'voice';
      const arr = meta ? (useVoiceBand ? (meta.voiceEnv || meta.env) : meta.env) : null;
      if (!meta || !arr || arr.length === 0) {
        if (useVoiceBand) return realAudioHasStartedPlaying ? null : 0;
        return realAudioHasStartedPlaying ? 0.30 : 0;
      }
      const t = Number(ttsAudio.currentTime) || 0;
      if (t < 0) return 0;
      const fIdx = t * meta.fps;
      const i0 = Math.floor(fIdx);
      if (i0 >= arr.length) return 0;
      const i1 = Math.min(arr.length - 1, i0 + 1);
      const frac = fIdx - i0;
      return arr[i0] + (arr[i1] - arr[i0]) * frac;
    },
    applyLiveSpeed: applyLiveSpeedToPlayingAudio,
    repatchPitch: repatchPlayingChunkWithCurrentPitch,
    seekPercent: seekActiveTtsToPercent,
    beginExternalScrub,
    moveExternalScrub,
    endExternalScrub,
    updateIcons: updateTtsIcons,
    applyBtnState: applyTtsButtonState,
    getVoices: getVoicesForTtsModel,
    resolveVoiceName: resolveVoiceDisplayName,
    resolveVoiceApiId,
    ensureValidVoice: ensureValidVoiceForCurrentTts,
    downloadAudio: downloadMessageAudio,
    getBufferedStatus: getMessageBufferedAudioStatus,
    getActiveSpeechMode,
    filterSpeechText: applySpeechModeFilter,
    preloadMp3Encoder,
    fetchModels: fetchOpenRouterTtsModels,
    fetchElevenVoices: fetchElevenLabsByokVoices,
    getSelfHostVoices: getSelfHostTtsVoices,
    fetchSelfHostVoices: fetchSelfHostTtsVoices
  };
})(window.APP = window.APP || {});
/* tts */
