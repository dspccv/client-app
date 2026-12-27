(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, scrollBottomBtn, composerCapsule, chatInput, sendBtn, micBtn, micIconSvg,
    micStatusBar, recDot, micStatusTimer, micStatusHint
  } = dom;
  const { OPENROUTER_API_BASE, STT_MODELS, ICONS } = cfg;
  const {
    idbGet, idbPut, getActiveChat,
    recordUsageEntry, captureRateLimitHeaders,
    sanitizeApiKey, getSttEndpointConfig, clampMicSensitivity,
    showToast, formatMMSS, logError,
    lockAudioControls, isAudioControlLocked,
    setAudioSessionType, getDecodeAudioContext, closeDecodeAudioContext,
    sanitizeTextForLlmHistory, parseResponseErrorText
  } = core;

  const micCancelPill = document.getElementById('micCancelPill');
  const recDeck = document.getElementById('recDeck');
  const recStopBtn = document.getElementById('recStopBtn');
  const recSendBtn = document.getElementById('recSendBtn');
  const recWaveWrap = document.getElementById('recWaveWrap');
  const recWaveCanvas = document.getElementById('recWaveCanvas');
  const recTranscribingState = document.getElementById('recTranscribingState');
  const recDeckSpinner = document.getElementById('recDeckSpinner');
  const recDeckText = document.getElementById('recDeckText');
  const recDeckTimer = document.getElementById('recDeckTimer');

  let sttSessionToken = 0;
  let micStartToken = 0;
  let sttAbortController = null;
  let sttRetryTimer = null;
  let lastMicReleasedAt = 0;
  const MIC_REOPEN_COOLDOWN_MS = 550;

  const COMPOSER_DRAFT_KEY = 'OpenRouterPWA_ComposerDraft_v1';
  const PENDING_STT_KV_KEY = 'pendingSttAudio';
  const PENDING_STT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  let pendingSttJob = null; // { blob, ext, elapsedSec, createdAt, reason }
  let inflightSttBackup = null; // { blob, ext, elapsedSec }
  let pendingSttBarEl = null;
  let pendingSttRetryBtnEl = null;
  let pendingSttLabelEl = null;
  let pendingSttRetrying = false;

  function persistComposerDraftImmediate(text) {
    const str = typeof text === 'string' ? text.slice(0, 65536) : '';
    if (APP.ui && typeof APP.ui.saveComposerDraft === 'function') {
      APP.ui.saveComposerDraft(str);
      return;
    }
    try {
      if (!window.localStorage) return;
      if (str) window.localStorage.setItem(COMPOSER_DRAFT_KEY, str);
      else window.localStorage.removeItem(COMPOSER_DRAFT_KEY);
    } catch (_) {}
  }

  function ensurePendingSttBar() {
    if (pendingSttBarEl && pendingSttBarEl.isConnected) return pendingSttBarEl;
    if (!document.getElementById('sttPendingRetryStyles')) {
      const st = document.createElement('style');
      st.id = 'sttPendingRetryStyles';
      st.textContent = `
        .stt-retry-bar {
          display: none;
          align-items: center;
          gap: 6px;
          margin: 0 16px 8px;
          padding: 4px 6px 4px 12px;
          min-height: 38px;
          border-radius: 9999px;
          background-color: var(--panel-plaque-bg, #2d2d2d);
          color: var(--panel-param-color, #e2e2e5);
          pointer-events: auto;
          z-index: 3;
        }
        .stt-retry-bar.visible { display: flex; }
        body.mic-recording .stt-retry-bar,
        body.mic-transcribing .stt-retry-bar,
        body.hands-free-active .stt-retry-bar { display: none !important; }
        .stt-retry-main {
          flex: 1;
          min-width: 0;
          height: 30px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          text-align: left;
          font-size: 13px;
          font-weight: 500;
          color: inherit;
        }
        .stt-retry-main:active { opacity: 0.72; }
        .stt-retry-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
          background-color: var(--rec-red, #f05d62);
        }
        .stt-retry-label {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .stt-retry-dismiss {
          width: 28px;
          height: 28px;
          flex-shrink: 0;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          color: var(--panel-value-color, #a0a0a4);
          font-size: 16px;
          line-height: 1;
        }
        .stt-retry-dismiss:active {
          background-color: rgba(255, 255, 255, 0.08);
          color: #ffffff;
        }
      `;
      document.head.appendChild(st);
    }

    pendingSttBarEl = document.createElement('div');
    pendingSttBarEl.id = 'sttPendingRetryBar';
    pendingSttBarEl.className = 'stt-retry-bar';
    pendingSttBarEl.innerHTML =
      '<button type="button" class="stt-retry-main" id="sttRetryMainBtn" aria-label="Retry voice transcription">' +
        '<span class="stt-retry-dot" aria-hidden="true"></span>' +
        '<span class="stt-retry-label" id="sttRetryLabel">Voice saved · Tap to retry</span>' +
      '</button>' +
      '<button type="button" class="stt-retry-dismiss" id="sttRetryDismissBtn" aria-label="Discard saved voice">&times;</button>';

    if (composerCapsule && composerCapsule.parentNode) {
      composerCapsule.parentNode.insertBefore(pendingSttBarEl, composerCapsule);
    } else if (appShell) {
      appShell.appendChild(pendingSttBarEl);
    }

    pendingSttRetryBtnEl = pendingSttBarEl.querySelector('#sttRetryMainBtn');
    pendingSttLabelEl = pendingSttBarEl.querySelector('#sttRetryLabel');
    const dismissBtn = pendingSttBarEl.querySelector('#sttRetryDismissBtn');

    if (pendingSttRetryBtnEl) {
      pendingSttRetryBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || state.micStarting || pendingSttRetrying) return;
        retryPendingSttJob({ silentOffline: false });
      });
    }
    if (dismissBtn) {
      dismissBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        clearPendingSttJob();
      });
    }
    return pendingSttBarEl;
  }

  function syncPendingSttBar() {
    const hasJob = Boolean(pendingSttJob && pendingSttJob.blob && pendingSttJob.blob.size >= 256);
    if (!hasJob && !pendingSttBarEl) return;
    const bar = ensurePendingSttBar();
    if (!bar) return;
    bar.classList.toggle('visible', hasJob);
    if (pendingSttLabelEl && hasJob) {
      const durTag = pendingSttJob.elapsedSec ? ` (${formatMMSS(pendingSttJob.elapsedSec)})` : '';
      const fromBg = pendingSttJob.reason === 'background';
      if (pendingSttRetrying) {
        pendingSttLabelEl.textContent = fromBg ? 'Transcribing saved voice…' : 'Retrying saved voice…';
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        pendingSttLabelEl.textContent = fromBg
          ? `Offline · Recording saved${durTag}`
          : `Offline · Voice saved${durTag} (will retry online)`;
      } else if (fromBg) {
        pendingSttLabelEl.textContent = `Recording saved${durTag} · Tap to transcribe`;
      } else {
        pendingSttLabelEl.textContent = `Voice saved${durTag} · Tap to retry transcription`;
      }
    }
    if (APP.ui && typeof APP.ui.syncFloatingPanelsPosition === 'function') {
      APP.ui.syncFloatingPanelsPosition();
    }
  }

  function savePendingSttJob(blob, ext, elapsedSec, opts = null) {
    if (!blob || blob.size < 256) return;
    pendingSttJob = {
      blob,
      ext: ext || '.wav',
      elapsedSec: Math.max(1, Math.round(Number(elapsedSec) || 1)),
      createdAt: Date.now(),
      reason: (opts && opts.reason) || 'error'
    };
    if (typeof idbPut === 'function') {
      idbPut('kv', { key: PENDING_STT_KV_KEY, value: pendingSttJob });
    }
    syncPendingSttBar();
  }

  function clearPendingSttJob() {
    pendingSttJob = null;
    if (typeof idbPut === 'function') {
      idbPut('kv', { key: PENDING_STT_KV_KEY, value: null });
    }
    syncPendingSttBar();
  }

  async function restorePendingSttJobOnBoot() {
    if (typeof idbGet !== 'function') return;
    try {
      const rec = await idbGet('kv', PENDING_STT_KV_KEY);
      const val = rec && rec.value && typeof rec.value === 'object' ? rec.value : null;
      if (!val || !val.blob || val.blob.size < 256) return;
      if (val.createdAt && (Date.now() - val.createdAt) > PENDING_STT_MAX_AGE_MS) {
        clearPendingSttJob();
        return;
      }
      pendingSttJob = val;
      syncPendingSttBar();
    } catch (_) {}
  }

  setTimeout(restorePendingSttJobOnBoot, 600);

  function formatRecScreenTimer(totalSec) {
    const s = Math.max(0, Math.floor(Number(totalSec) || 0));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function setRecTimersFromSeconds(sec) {
    if (micStatusTimer) micStatusTimer.textContent = formatMMSS(sec);
    if (recDeckTimer) recDeckTimer.textContent = formatRecScreenTimer(sec);
  }

  function setRecStatusText(text) {
    if (micStatusHint) micStatusHint.textContent = text;
    if (recDeckText) recDeckText.textContent = text;
  }

  /* =========================================================================
     PRE-SYNTHESIZED PCM16 WAV LIVE-MIC CHIMES (REGULAR MIC + HANDS-FREE)
     Dedicated <audio> (zero WebAudio sink, zero audioSession switch during mic).
     Open chime fires on real hardware capture readiness; close chime fires right
     after recorder.stop() before stream teardown so audio cues stay 1:1 synced.
     ========================================================================= */
  const EXPLICIT_HEADSET_MIC_RE = /\b(?:airpods|earpods|beats|buds|headset|headphone|earphone|earbud|hands[- ]?free|hfp|sco|bluetooth|carplay|bose|sony|jbl|sennheiser|jabra|shokz|marshall|soundcore|nothing\s+ear|freebuds|гарнитур\S*|наушник\S*)\b/i;
  const BUILT_IN_MIC_RE = /\b(?:iphone|ipad|ipod|macbook|imac|built[- ]?in|internal|microphone\s+array|array\s+mic|speakerphone|handset|earpiece|realtek|default|communications|встроенн\S*|внутренн\S*|системн\S*)\b/i;
  const GENERIC_MIC_LABEL_RE = /^(?:microphone|mic|audio\s*input|микрофон)(?:\s*\d+)?$/i;

  function isHeadsetMicStream(stream) {
    const s = stream || state.mediaStream || null;
    if (!s || typeof s.getAudioTracks !== 'function') return false;
    const tracks = s.getAudioTracks();
    if (!tracks || tracks.length === 0) return false;
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      if (!tr || tr.readyState === 'ended') continue;
      const label = String(tr.label || '').trim();
      if (!label) continue;
      if (EXPLICIT_HEADSET_MIC_RE.test(label)) return true;
      if (BUILT_IN_MIC_RE.test(label) || GENERIC_MIC_LABEL_RE.test(label)) return false;
      return true;
    }
    return false;
  }

  const REC_CHIME_SR = 24000;
  let recChimeAudio = null;
  let recChimeSilentUrl = '';
  let recChimeOpenPcm = null;
  let recChimeClosePcm = null;
  let recChimeOpenUrl = '';
  let recChimeCloseUrl = '';
  let recChimeUnlocked = false;
  let recChimePlayingLive = false;
  let recChimeResolveActive = null;
  let recChimeTimer = null;
  let activeWebAudioChimeNode = null;
  let activeMicAudioCtx = null;
  let recPendingPostTeardownClose = false;
  let recPostTeardownCloseTimer = null;
  let recMicWasOpenForChime = false;
  let recChimeSeq = 0;
  let lastRecChimeKind = '';
  let lastRecChimeAt = 0;
  let closeReleaseToken = 0;
  let deferredMicReleaseActive = false;
  let deferredReleaseClearIdleTts = false;

  function encodeRecChimeWavDataUrl(samples, sampleRate) {
    const numFrames = samples.length;
    const dataSize = numFrames * 2;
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
    for (let i = 0; i < numFrames; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
      v.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
    }
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  function encodeRecChimeWavBlobUrl(samples, sampleRate) {
    const numFrames = samples.length;
    const dataSize = numFrames * 2;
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
    for (let i = 0; i < numFrames; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
      v.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
    }
    try {
      return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    } catch (_) {
      return encodeRecChimeWavDataUrl(samples, sampleRate);
    }
  }

  function measureChimeKWeightedRms(samples, sr) {
    const wHp = (2 * Math.PI * 100) / sr;
    const cHp = Math.cos(wHp);
    const sHp = Math.sin(wHp);
    const aHp = sHp / Math.SQRT2;
    const a0Hp = 1 + aHp;
    const hpB0 = ((1 + cHp) * 0.5) / a0Hp;
    const hpB1 = -(1 + cHp) / a0Hp;
    const hpB2 = hpB0;
    const hpA1 = (-2 * cHp) / a0Hp;
    const hpA2 = (1 - aHp) / a0Hp;

    const A = Math.pow(10, 4 / 40);
    const wHs = (2 * Math.PI * 1681.97) / sr;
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

    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    const thresh = peak * 0.08;
    let hpZ1 = 0, hpZ2 = 0, hsZ1 = 0, hsZ2 = 0;
    let sumSq = 0;
    let activeCnt = 0;
    for (let i = 0; i < samples.length; i++) {
      const x0 = samples[i];
      const y1 = hpB0 * x0 + hpZ1;
      hpZ1 = hpB1 * x0 - hpA1 * y1 + hpZ2;
      hpZ2 = hpB2 * x0 - hpA2 * y1;
      const y2 = hsB0 * y1 + hsZ1;
      hsZ1 = hsB1 * y1 - hsA1 * y2 + hsZ2;
      hsZ2 = hsB2 * y1 - hsA2 * y2;
      if (Math.abs(x0) > thresh) {
        sumSq += y2 * y2;
        activeCnt += 1;
      }
    }
    return activeCnt > 0 ? Math.sqrt(sumSq / activeCnt) : 0;
  }

  function synthRecChimePcm(notes, totalSec, targetKRms = 0.128, peakCap = 0.30) {
    const sr = REC_CHIME_SR;
    const n = Math.max(240, Math.round(sr * totalSec));
    const buf = new Float32Array(n);

    for (let k = 0; k < notes.length; k++) {
      const nt = notes[k];
      const freq = nt.freq;
      const i0 = Math.max(0, Math.round(nt.start * sr));
      const i1 = Math.min(n, Math.round((nt.start + nt.dur) * sr));
      const attN = Math.max(1, Math.round((nt.att || 0.0035) * sr));
      const relN = Math.max(1, Math.round((nt.rel || 0.028) * sr));
      const tau = nt.tau || 0.058;
      const h2 = nt.h2 !== undefined ? nt.h2 : 0.11;
      const h3 = nt.h3 !== undefined ? nt.h3 : 0.016;
      const tau2 = nt.tau2 || 0.015;
      const tau3 = nt.tau3 || 0.008;

      for (let i = i0; i < i1; i++) {
        const idx = i - i0;
        const t = idx / sr;
        const att = idx < attN ? 0.5 * (1 - Math.cos(Math.PI * (idx / attN))) : 1;
        const rem = i1 - 1 - i;
        const rel = rem < relN ? 0.5 * (1 - Math.cos(Math.PI * (rem / relN))) : 1;
        const w = 2 * Math.PI * freq * t;
        const s =
          Math.sin(w) * Math.exp(-t / tau) +
          h2 * Math.sin(w * 2) * Math.exp(-t / tau2) +
          h3 * Math.sin(w * 3) * Math.exp(-t / tau3);
        buf[i] += nt.gain * att * rel * s;
      }
    }

    // Gentle 4.2 kHz LPF keeps the crisp glassy iOS dictation ping without harsh digital edge
    const lpB = 1 - Math.exp((-2 * Math.PI * 4200) / sr);
    let lpY = 0;
    for (let i = 0; i < n; i++) {
      lpY += lpB * (buf[i] - lpY);
      buf[i] = lpY;
    }

    const fadeN = Math.min(n, Math.round(0.006 * sr));
    for (let i = 0; i < fadeN; i++) {
      buf[n - 1 - i] *= i / fadeN;
    }

    // Calibrate narrowband chime ~2.5 dB below broadband TTS K-RMS (0.175) so perceptual loudness sits right with speech
    const curKRms = measureChimeKWeightedRms(buf, sr);
    if (curKRms > 1e-6) {
      const scale = targetKRms / curKRms;
      const knee = peakCap * 0.85;
      const headroom = Math.max(0.03, peakCap - knee);
      for (let i = 0; i < n; i++) {
        let x = buf[i] * scale;
        const ax = Math.abs(x);
        if (ax > knee) {
          const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
          x = x < 0 ? -shaped : shaped;
        }
        buf[i] = x;
      }
    }
    return buf;
  }

  function ensureRecChimeAssets() {
    if (!recChimeSilentUrl) {
      recChimeSilentUrl = encodeRecChimeWavDataUrl(new Float32Array(240), 8000);
    }
    if (!recChimeOpenPcm) {
      // Classic iOS dictation begin: crisp rising perfect fourth (F5 -> Bb5, 200 ms, HFP-clean)
      recChimeOpenPcm = synthRecChimePcm([
        { freq: 698.46, start: 0.004, dur: 0.076, gain: 0.88, tau: 0.044, att: 0.0035, rel: 0.020, h2: 0.11, tau2: 0.014, h3: 0.016, tau3: 0.008 },
        { freq: 932.33, start: 0.068, dur: 0.128, gain: 1.00, tau: 0.068, att: 0.0035, rel: 0.030, h2: 0.10, tau2: 0.016, h3: 0.014, tau3: 0.008 }
      ], 0.200, 0.128, 0.30);
      recChimeOpenUrl = encodeRecChimeWavBlobUrl(recChimeOpenPcm, REC_CHIME_SR);
    }
    if (!recChimeClosePcm) {
      // Classic iOS dictation end: crisp falling perfect fourth (Bb5 -> F5, 195 ms, HFP-clean)
      recChimeClosePcm = synthRecChimePcm([
        { freq: 932.33, start: 0.004, dur: 0.070, gain: 0.86, tau: 0.038, att: 0.0035, rel: 0.018, h2: 0.10, tau2: 0.013, h3: 0.014, tau3: 0.007 },
        { freq: 698.46, start: 0.064, dur: 0.126, gain: 1.00, tau: 0.066, att: 0.0035, rel: 0.030, h2: 0.11, tau2: 0.015, h3: 0.015, tau3: 0.008 }
      ], 0.195, 0.122, 0.29);
      recChimeCloseUrl = encodeRecChimeWavBlobUrl(recChimeClosePcm, REC_CHIME_SR);
    }
    if (!recChimeAudio) {
      recChimeAudio = new Audio();
      recChimeAudio.playsInline = true;
      recChimeAudio.setAttribute('playsinline', '');
      recChimeAudio.preload = 'auto';
    }
  }

  function unloadRecChimeAudioElement() {
    if (!recChimeAudio) return;
    recChimeAudio.onplaying = null;
    recChimeAudio.onended = null;
    recChimeAudio.onerror = null;
    try {
      if (!recChimeAudio.paused) recChimeAudio.pause();
    } catch (_) {}
    if (recChimeAudio.getAttribute('src') || recChimeAudio.src) {
      try { recChimeAudio.removeAttribute('src'); } catch (_) {}
      try { recChimeAudio.load(); } catch (_) {}
    }
  }

  function clearPostTeardownCloseChime() {
    recPendingPostTeardownClose = false;
    if (recPostTeardownCloseTimer) {
      clearTimeout(recPostTeardownCloseTimer);
      recPostTeardownCloseTimer = null;
    }
  }

  // Must run synchronously inside a user tap/swipe handler before the first await so fallback chimes work on iOS
  function primeRecChimeSync() {
    if (recChimeUnlocked && recChimeAudio) return;
    try {
      ensureRecChimeAssets();
      if (!recChimeAudio) return;
      recChimeAudio.loop = false;
      recChimeAudio.volume = 1.0;
      recChimeAudio.src = recChimeSilentUrl;
      const p = recChimeAudio.play();
      const finishPrime = () => {
        recChimeUnlocked = true;
        if (!recChimePlayingLive) unloadRecChimeAudioElement();
      };
      if (p && typeof p.then === 'function') {
        p.then(finishPrime).catch(() => {});
      } else {
        finishPrime();
      }
    } catch (_) {}
  }

  function stopRecChime(restoreSession = false) {
    clearPostTeardownCloseChime();
    recChimeSeq += 1;
    recChimePlayingLive = false;
    if (recChimeTimer) {
      clearTimeout(recChimeTimer);
      recChimeTimer = null;
    }
    if (activeWebAudioChimeNode) {
      const node = activeWebAudioChimeNode;
      activeWebAudioChimeNode = null;
      try { node.onended = null; } catch (_) {}
      try { node.stop(); } catch (_) {}
      try { node.disconnect(); } catch (_) {}
    }
    const resolver = recChimeResolveActive;
    recChimeResolveActive = null;
    if (APP.tts && typeof APP.tts.stopUiChime === 'function') {
      APP.tts.stopUiChime(Boolean(restoreSession));
    }
    unloadRecChimeAudioElement();
    if (resolver) {
      try { resolver(false); } catch (_) {}
    }
  }

  function getRunningMicAudioCtx() {
    if (activeMicAudioCtx && activeMicAudioCtx.state === 'running') return activeMicAudioCtx;
    if (waveCtx && waveCtx.state === 'running') return waveCtx;
    return null;
  }

  // Plays chime directly on the ALREADY-RUNNING mic AudioContext (zero <audio>/AVPlayer contention with getUserMedia on iOS)
  function playWebAudioChimeOnCtx(ctx, pcm, mySeq, tailMs, timeoutMs) {
    if (!ctx || ctx.state !== 'running' || !pcm || pcm.length === 0) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (mySeq === recChimeSeq) {
          recChimePlayingLive = false;
          recChimeResolveActive = null;
          if (recChimeTimer) {
            clearTimeout(recChimeTimer);
            recChimeTimer = null;
          }
          if (activeWebAudioChimeNode) {
            try { activeWebAudioChimeNode.onended = null; } catch (_) {}
            try { activeWebAudioChimeNode.disconnect(); } catch (_) {}
            activeWebAudioChimeNode = null;
          }
        }
        resolve(Boolean(ok));
      };
      recChimeResolveActive = finish;
      recChimePlayingLive = true;

      try {
        const ab = ctx.createBuffer(1, pcm.length, REC_CHIME_SR);
        ab.getChannelData(0).set(pcm);
        const srcNode = ctx.createBufferSource();
        srcNode.buffer = ab;
        srcNode.connect(ctx.destination);
        activeWebAudioChimeNode = srcNode;
        srcNode.onended = () => {
          if (mySeq !== recChimeSeq) {
            finish(false);
            return;
          }
          if (tailMs > 0) {
            if (recChimeTimer) clearTimeout(recChimeTimer);
            recChimeTimer = setTimeout(() => finish(true), tailMs);
          } else {
            finish(true);
          }
        };
        recChimeTimer = setTimeout(() => finish(true), timeoutMs);
        srcNode.start(0);
      } catch (_) {
        finish(false);
      }
    });
  }

  // Fallback <audio> player ONLY when no mic AudioContext is running (strictly after mic teardown, immediately unloads src)
  function playHtmlAudioChimeFallback(targetUrl, mySeq, tailMs, timeoutMs) {
    if (!targetUrl || !recChimeAudio) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (mySeq === recChimeSeq) {
          recChimePlayingLive = false;
          recChimeResolveActive = null;
          if (recChimeTimer) {
            clearTimeout(recChimeTimer);
            recChimeTimer = null;
          }
          unloadRecChimeAudioElement();
        }
        resolve(Boolean(ok));
      };
      recChimeResolveActive = finish;
      recChimePlayingLive = true;

      try {
        if (!recChimeAudio.paused) recChimeAudio.pause();
        recChimeAudio.loop = false;
        recChimeAudio.volume = 1.0;
        recChimeAudio.onplaying = () => {
          if (settled || mySeq !== recChimeSeq) return;
          const durMs = (Number.isFinite(recChimeAudio.duration) && recChimeAudio.duration > 0)
            ? Math.round(recChimeAudio.duration * 1000)
            : 210;
          if (recChimeTimer) clearTimeout(recChimeTimer);
          recChimeTimer = setTimeout(() => finish(true), Math.max(240, durMs + tailMs + 80));
        };
        recChimeAudio.onended = () => {
          if (mySeq !== recChimeSeq) {
            finish(false);
            return;
          }
          if (tailMs > 0) {
            if (recChimeTimer) clearTimeout(recChimeTimer);
            recChimeTimer = setTimeout(() => finish(true), tailMs);
          } else {
            finish(true);
          }
        };
        recChimeAudio.onerror = () => finish(false);
        recChimeAudio.src = targetUrl;
        try { recChimeAudio.currentTime = 0; } catch (_) {}
        recChimeTimer = setTimeout(() => finish(true), timeoutMs);
        const p = recChimeAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => { recChimeUnlocked = true; }).catch(() => finish(false));
        } else {
          recChimeUnlocked = true;
        }
      } catch (_) {
        finish(false);
      }
    });
  }

  function playLiveRecChime(kind, opts = null) {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return Promise.resolve(false);
    }
    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      return Promise.resolve(false);
    }
    ensureRecChimeAssets();
    const pcm = kind === 'open' ? recChimeOpenPcm : recChimeClosePcm;
    const targetUrl = kind === 'open' ? recChimeOpenUrl : recChimeCloseUrl;
    if (!pcm) return Promise.resolve(false);

    const nowMs = Date.now();
    if (lastRecChimeKind === kind && (nowMs - lastRecChimeAt) < 350) {
      return Promise.resolve(true);
    }
    lastRecChimeKind = kind;
    lastRecChimeAt = nowMs;

    stopRecChime(false);
    const mySeq = ++recChimeSeq;
    const o = opts && typeof opts === 'object' ? opts : {};
    const timeoutMs = Math.max(220, Math.min(700, Number(o.timeoutMs) || 340));
    const tailMs = Math.max(0, Math.min(60, Number(o.tailMs) || 20));

    const liveCtx = getRunningMicAudioCtx();
    if (liveCtx) {
      return playWebAudioChimeOnCtx(liveCtx, pcm, mySeq, tailMs, timeoutMs);
    }
    if (o.webAudioOnly) {
      return Promise.resolve(false);
    }
    return playHtmlAudioChimeFallback(targetUrl, mySeq, tailMs, timeoutMs);
  }

  function playOpenChimeLive(streamHint = null) {
    if (state.micState !== 'recording') return Promise.resolve(false);
    recMicWasOpenForChime = true;
    // Prefer running waveCtx/vadCtx so zero HTML <audio> overlaps getUserMedia on iOS
    return playLiveRecChime('open', {
      stream: streamHint || state.mediaStream,
      timeoutMs: 320,
      tailMs: 15,
      webAudioOnly: Boolean(getRunningMicAudioCtx())
    });
  }

  function cancelDeferredMicRelease() {
    closeReleaseToken += 1;
    deferredMicReleaseActive = false;
    deferredReleaseClearIdleTts = false;
  }

  function releaseMicAfterCloseChime(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const restoreSession = o.restoreSession !== false;
    const emitRecorderStopped = Boolean(o.emitRecorderStopped);
    const shouldReleaseIdleTts = Boolean(o.releaseIdleTts);
    const shouldPlay = Boolean(
      o.playChime &&
      document.visibilityState !== 'hidden' &&
      !(state.ttsPlayingMsgId && !state.ttsPaused)
    );

    cancelDeferredMicRelease();
    const finishRelease = (clearIdle) => {
      if (emitRecorderStopped) bus.emit('stt:recorder_stopped');
      releaseMicStreamAndRestoreAudio(restoreSession);
      if (clearIdle && APP.tts && !state.ttsPlayingMsgId && !state.generatingMsgId && state.micState === 'idle') {
        if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
        if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
      }
    };

    if (!shouldPlay) {
      finishRelease(shouldReleaseIdleTts);
      return;
    }

    // If the mic AudioContext is running, play close chime cleanly on WebAudio (zero <audio> during getUserMedia), then tear down
    const liveCtx = getRunningMicAudioCtx();
    if (liveCtx) {
      const myRelToken = ++closeReleaseToken;
      deferredMicReleaseActive = true;
      deferredReleaseClearIdleTts = shouldReleaseIdleTts;

      playLiveRecChime('close', { webAudioOnly: true, timeoutMs: 280, tailMs: 20 })
        .catch(() => false)
        .finally(() => {
          if (myRelToken !== closeReleaseToken) return;
          const clearIdle = deferredReleaseClearIdleTts;
          deferredMicReleaseActive = false;
          deferredReleaseClearIdleTts = false;
          finishRelease(clearIdle);
        });
      return;
    }

    // AudioContext already closed (e.g. Hands-Free cancel/exit): release mic immediately and play fallback <audio> chime strictly AFTER stt:audio_restored
    recPendingPostTeardownClose = true;
    finishRelease(shouldReleaseIdleTts);
  }

  bus.on('stt:audio_restored', () => {
    if (!recPendingPostTeardownClose) return;
    clearPostTeardownCloseChime();
    recPostTeardownCloseTimer = setTimeout(() => {
      recPostTeardownCloseTimer = null;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (state.micState === 'recording' || state.micStarting) return;
      if (state.ttsPlayingMsgId && !state.ttsPaused) return;
      playLiveRecChime('close', { timeoutMs: 360, tailMs: 20 });
    }, 80);
  });

  bus.on('tts:playing', () => {
    const wasDeferred = deferredMicReleaseActive;
    clearPostTeardownCloseChime();
    cancelDeferredMicRelease();
    stopRecChime(false);
    if (wasDeferred && hasDirtyMicResources()) {
      bus.emit('stt:recorder_stopped');
      releaseMicStreamAndRestoreAudio(false);
      setAudioSessionType('playback', true);
    }
  });

  /* =========================================================================
     PASSIVE VOICE-BAND LIVE WAVEFORM & ACOUSTIC NOISE FILTER (FAR-FIELD + CAR)
     Strictly 2 nodes (MediaStreamSource -> AnalyserNode, zero destination sink):
     180-3400 Hz Butterworth bandpass + mid-band formant flux (380-3400 Hz) +
     HF-hiss voiceRatio gate + 75-380 Hz pitch harmonicity + SFM + impulse gate.
     ========================================================================= */
  const REC_READY_FALLBACK_MS = 300;
  const REC_WAVE_POLL_MS = 40;
  const REC_WAVE_ZERO_REBUILD_TICKS = 45; // ~1.8 s grace window for BT HFP eSCO ramp-in
  const REC_WAVE_BAR_COUNT = 44;
  const REC_CHIME_GUARD_MS = 220;
  const REC_CAL_NORMAL_MS = 120;
  const REC_WAVE_FLOOR_MIN_DB = -78;
  const REC_WAVE_FLOOR_MAX_DB = -16;
  const REC_SPEECH_MIN_DB = -66.0;
  const REC_CONTINUE_MIN_DB = -68.0;
  const REC_VOICE_RATIO_MIN = 0.15;
  const REC_CONT_RATIO_MIN = 0.11;
  const REC_HARMONIC_MIN = 0.38;
  const REC_HARMONIC_STRONG = 0.52;
  const REC_SFM_MAX = 0.50;
  const REC_SFM_STRONG_MAX = 0.35;
  const REC_IMPULSE_CREST_DB = 14.5;
  const REC_SPEECH_CONFIRM_MS = 120;
  const REC_SHORT_STAT_FRAMES = 18; // ~0.72 s short window for step-change noise (engine/AC)
  const REC_MIN_STAT_FRAMES = 55; // ~2.2 s sliding Minimum-Statistics window at 40 ms
  const REC_UNVOICED_FRAMES = 28; // ~1.1 s fresh non-speech background tracker
  const REC_UNVOICED_MAX_AGE_MS = 2200;
  const REC_DRONE_ABSORB_MS = 520; // fast absorb for steady AC/road/engine noise
  const REC_TONAL_DRONE_ABSORB_MS = 1350; // guard held vowels while still absorbing tonal motors/fans
  const REC_SPEC_BAND_EDGES = [320, 500, 800, 1250, 1900, 2600, 3400];

  let waveCtx = null;
  let waveSource = null;
  let waveAnalyser = null;
  let waveSinkGain = null;
  let waveFloatBuf = null;
  let waveByteBuf = null;
  let waveFreqFloatBuf = null;
  let waveDecBuf = null;
  let waveDecCumSq = null;
  let waveDecFactor = 4;
  let waveSampleRate = 48000;
  let wavePollId = null;
  let waveFastCheckTimer = null;
  let waveReadyFallbackTimer = null;
  let waveRafId = null;
  let waveCanvasCtx = null;
  let waveLastW = 0;
  let waveLastH = 0;
  let waveLastDpr = 0;
  let waveLastFrameMs = 0;
  let waveStartedAt = 0;
  let waveChimeGuardMs = 0;
  let waveWarmupMs = REC_CHIME_GUARD_MS + REC_CAL_NORMAL_MS;
  let waveWarmupDbs = [];
  let waveFloorSeeded = false;
  let waveFloorDb = -64;
  let waveSteadyMeanDb = -64;
  let waveSteadyModMs = 0;
  let wavePrevBandDb = null;
  const waveCurBandDb = new Float32Array(REC_SPEC_BAND_EDGES.length - 1);
  let waveShortDbs = [];
  let waveRecentDbs = [];
  let waveUnvoicedDbs = [];
  let waveUnvoicedTs = [];
  const waveSortScratch = new Float32Array(REC_MIN_STAT_FRAMES);

  function computeWaveArrayPercentile(arr, frac) {
    const n = Math.min(arr.length, waveSortScratch.length);
    if (n <= 0) return -64;
    for (let i = 0; i < n; i++) waveSortScratch[i] = arr[i];
    const slice = waveSortScratch.subarray(0, n);
    slice.sort();
    return slice[Math.min(n - 1, Math.max(0, Math.floor(n * frac)))];
  }

  let waveCeilingDb = -38;
  let waveVisDb = -78;
  let waveZeroTicks = 0;
  let waveRebuiltOnce = false;
  let waveFilterCoeffs = null;
  let waveRunning = false;
  let waveValidTicks = 0;
  let waveHasDetectedSpeech = false;
  let waveVoiceAccumMs = 0;
  let waveVoicedHarmonicMs = 0;
  let waveSustainedUnvoicedMs = 0;
  let waveMidFluxAccumMs = 0;

  const waveHistory = new Array(REC_WAVE_BAR_COUNT);
  function resetRecWaveHistory() {
    for (let i = 0; i < REC_WAVE_BAR_COUNT; i++) {
      waveHistory[i] = { db: -84, active: false };
    }
    waveFloorDb = -64;
    waveSteadyMeanDb = -64;
    waveSteadyModMs = 0;
    waveFloorSeeded = false;
    waveWarmupDbs = [];
    waveShortDbs = [];
    waveRecentDbs = [];
    waveUnvoicedDbs = [];
    waveUnvoicedTs = [];
    wavePrevBandDb = null;
    waveVisDb = -78;
    waveCeilingDb = -38;
    waveValidTicks = 0;
    waveHasDetectedSpeech = false;
    waveVoiceAccumMs = 0;
    waveVoicedHarmonicMs = 0;
    waveSustainedUnvoicedMs = 0;
    waveMidFluxAccumMs = 0;
  }
  resetRecWaveHistory();

  function getRecMicSensitivityProfile() {
    const sens = typeof clampMicSensitivity === 'function'
      ? clampMicSensitivity(state.micSensitivity)
      : 50;
    const u = (sens - 50) / 50; // -1 (Headset) .. 0 (Normal) .. +1 (Table/Room)
    return {
      speechMinDb: REC_SPEECH_MIN_DB - u * 10.0,
      continueMinDb: REC_CONTINUE_MIN_DB - u * 10.0,
      startSnrDb: 6.8 - u * 3.8,
      contSnrDb: 4.4 - u * 2.2,
      voiceRatioMin: REC_VOICE_RATIO_MIN - u * 0.045,
      contRatioMin: REC_CONT_RATIO_MIN - u * 0.03,
      harmonicMin: REC_HARMONIC_MIN - u * 0.08,
      sfmMax: REC_SFM_MAX + u * 0.08,
      bandContrastMin: 9.2 - u * 2.0,
      fluxMidMin: 1.45 - u * 0.30,
      fluxShapeMin: 1.90 - u * 0.35,
      fluxStrongMin: 2.20 - u * 0.40
    };
  }

  function getRecWaveCutoffDb() {
    const sp = getRecMicSensitivityProfile();
    if (waveHasDetectedSpeech) {
      return Math.max(sp.continueMinDb, waveFloorDb + sp.contSnrDb);
    }
    return Math.max(sp.speechMinDb, waveFloorDb + sp.startSnrDb);
  }

  function getRecWaveSpeechSnapshot() {
    const gated = Boolean(waveRunning && waveValidTicks >= 6);
    const hadSpeech = Boolean(
      waveHasDetectedSpeech ||
      waveVoicedHarmonicMs >= 80 ||
      waveMidFluxAccumMs >= 160 ||
      waveSustainedUnvoicedMs >= 260
    );
    return { gated, hadSpeech };
  }

  function pushRecWaveSample(db, active) {
    waveHistory.shift();
    waveHistory.push({
      db: Number.isFinite(db) ? db : -80,
      active: Boolean(active)
    });
  }

  function makeWaveHpCoeffs(cutoffHz, sampleRate) {
    const sr = Math.max(8000, Number(sampleRate) || 48000);
    const w0 = (2 * Math.PI * cutoffHz) / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / Math.SQRT2;
    const a0 = 1 + alpha;
    return {
      b0: ((1 + cosW) * 0.5) / a0,
      b1: -(1 + cosW) / a0,
      b2: ((1 + cosW) * 0.5) / a0,
      a1: (-2 * cosW) / a0,
      a2: (1 - alpha) / a0
    };
  }

  function makeWaveLpCoeffs(cutoffHz, sampleRate) {
    const sr = Math.max(8000, Number(sampleRate) || 48000);
    const clampedFc = Math.min(cutoffHz, sr * 0.42);
    const w0 = (2 * Math.PI * clampedFc) / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / Math.SQRT2;
    const a0 = 1 + alpha;
    return {
      b0: ((1 - cosW) * 0.5) / a0,
      b1: (1 - cosW) / a0,
      b2: ((1 - cosW) * 0.5) / a0,
      a1: (-2 * cosW) / a0,
      a2: (1 - alpha) / a0
    };
  }

  function computeRecWaveBandMetrics(samples, len, coeffs, sampleRate) {
    if (!samples || len < 96 || !coeffs) {
      return { rms: 0, hpPeak: 0, voiceRatio: 0, crestDb: 99, harmonicity: 0 };
    }
    let mean = 0;
    for (let i = 0; i < len; i++) mean += samples[i];
    mean /= len;

    const { hp, lp } = coeffs;
    let hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
    let lx1 = 0, lx2 = 0, ly1 = 0, ly2 = 0;
    let sumHp = 0;
    let sumVoice = 0;
    let peakVoice = 0;
    let hpPeak = 0;
    const warmup = 48;

    const decFactor = waveDecFactor || 4;
    const invDec = 1 / decFactor;
    const decBuf = waveDecBuf;
    const maxDec = decBuf ? decBuf.length : 0;
    let decAcc = 0;
    let decCnt = 0;
    let nDec = 0;

    for (let i = 0; i < len; i++) {
      const x0 = samples[i] - mean;
      const yHp = hp.b0 * x0 + hp.b1 * hx1 + hp.b2 * hx2 - hp.a1 * hy1 - hp.a2 * hy2;
      hx2 = hx1; hx1 = x0;
      hy2 = hy1; hy1 = yHp;

      const yV = lp.b0 * yHp + lp.b1 * lx1 + lp.b2 * lx2 - lp.a1 * ly1 - lp.a2 * ly2;
      lx2 = lx1; lx1 = yHp;
      ly2 = ly1; ly1 = yV;

      if (i >= warmup) {
        sumHp += yHp * yHp;
        sumVoice += yV * yV;
        const av = Math.abs(yV);
        const ah = Math.abs(yHp);
        if (av > peakVoice) peakVoice = av;
        if (ah > hpPeak) hpPeak = ah;

        if (decBuf && nDec < maxDec) {
          decAcc += yV;
          decCnt += 1;
          if (decCnt === decFactor) {
            decBuf[nDec++] = decAcc * invDec;
            decAcc = 0;
            decCnt = 0;
          }
        }
      }
    }

    const count = len - warmup;
    const rms = Math.sqrt(sumVoice / count);
    const voiceRatio = sumHp > 1e-12 ? Math.min(1, sumVoice / sumHp) : 0;
    const crestDb = rms > 1e-6 ? (20 * Math.log10(Math.max(peakVoice, 1e-6)) - 20 * Math.log10(rms)) : 99;

    let harmonicity = 0;
    if (rms > 1e-5 && decBuf && waveDecCumSq && nDec >= 48) {
      let decMean = 0;
      for (let i = 0; i < nDec; i++) decMean += decBuf[i];
      decMean /= nDec;
      waveDecCumSq[0] = 0;
      for (let i = 0; i < nDec; i++) {
        const v = decBuf[i] - decMean;
        decBuf[i] = v;
        waveDecCumSq[i + 1] = waveDecCumSq[i] + v * v;
      }

      const effSr = Math.max(4000, (Number(sampleRate) || 48000) / decFactor);
      const minLag = Math.max(4, Math.floor(effSr / 380));
      const maxLag = Math.min(Math.floor(nDec * 0.62), Math.ceil(effSr / 75));
      const totalSq = waveDecCumSq[nDec];
      if (totalSq > 1e-12 && maxLag > minLag) {
        for (let lag = minLag; lag <= maxLag; lag++) {
          const m = nDec - lag;
          const e1 = waveDecCumSq[m];
          const e2 = totalSq - waveDecCumSq[lag];
          const denom = Math.sqrt(e1 * e2);
          if (denom > 1e-12) {
            let dot = 0;
            for (let i = 0; i < m; i++) {
              dot += decBuf[i] * decBuf[i + lag];
            }
            const corr = dot / denom;
            if (corr > harmonicity) harmonicity = corr;
          }
        }
      }
    }

    return { rms, hpPeak, voiceRatio, crestDb, harmonicity };
  }

  function computeRecWaveSpectralFeatures(analyser, freqBuf, sampleRate, fftSize) {
    if (!analyser || !freqBuf || typeof analyser.getFloatFrequencyData !== 'function') {
      return { sfm: 0.35, midFlux: 0, shapeFlux: 0, bandContrastDb: 0, lowRumbleDominant: false };
    }
    analyser.getFloatFrequencyData(freqBuf);
    const binCount = freqBuf.length;
    if (binCount < 16) return { sfm: 0.35, midFlux: 0, shapeFlux: 0, bandContrastDb: 0, lowRumbleDominant: false };
    const sr = Math.max(8000, Number(sampleRate) || 48000);
    const df = sr / Math.max(256, Number(fftSize) || 1024);
    const bLow0 = Math.max(1, Math.floor(25 / df));
    const bLow1 = Math.min(binCount - 1, Math.max(bLow0, Math.ceil(95 / df)));
    const b0 = Math.max(1, Math.floor(320 / df));
    const b1 = Math.min(binCount - 1, Math.ceil(3400 / df));
    if (b1 <= b0) return { sfm: 0.35, midFlux: 0, shapeFlux: 0, bandContrastDb: 0, lowRumbleDominant: false };

    let lowPow = 0;
    for (let i = bLow0; i <= bLow1; i++) {
      const dbVal = Number.isFinite(freqBuf[i]) ? Math.max(-120, Math.min(0, freqBuf[i])) : -120;
      lowPow += Math.pow(10, dbVal * 0.1);
    }

    let sumDb = 0;
    let sumPow = 0;
    let maxDb = -120;
    const n = b1 - b0 + 1;
    for (let i = b0; i <= b1; i++) {
      let dbVal = freqBuf[i];
      if (!Number.isFinite(dbVal) || dbVal < -120) dbVal = -120;
      else if (dbVal > 0) dbVal = 0;
      if (dbVal > maxDb) maxDb = dbVal;
      sumDb += dbVal;
      sumPow += Math.pow(10, dbVal * 0.1);
    }
    if (maxDb <= -119 || sumPow <= 1e-18) {
      return { sfm: 0.35, midFlux: 0, shapeFlux: 0, bandContrastDb: 0, lowRumbleDominant: false };
    }
    const meanDb = sumDb / n;
    const meanPow = sumPow / n;
    const sfm = Math.max(0, Math.min(1, Math.pow(10, meanDb * 0.1) / Math.max(meanPow, 1e-18)));

    // Coarse 6-band sub-band flux & formant peakiness
    const bandCount = waveCurBandDb.length;
    let curBandMean = 0;
    let maxBandDb = -120;
    let minBandDb = 0;
    for (let b = 0; b < bandCount; b++) {
      const k0 = Math.max(1, Math.floor(REC_SPEC_BAND_EDGES[b] / df));
      const k1 = Math.min(binCount - 1, Math.max(k0, Math.ceil(REC_SPEC_BAND_EDGES[b + 1] / df)));
      let bandPow = 0;
      for (let k = k0; k <= k1; k++) {
        const v = Number.isFinite(freqBuf[k]) ? Math.max(-120, Math.min(0, freqBuf[k])) : -120;
        bandPow += Math.pow(10, v * 0.1);
      }
      const bDb = 10 * Math.log10(Math.max(bandPow / (k1 - k0 + 1), 1e-12));
      waveCurBandDb[b] = bDb;
      curBandMean += bDb;
      if (bDb > maxBandDb) maxBandDb = bDb;
      if (bDb < minBandDb) minBandDb = bDb;
    }
    curBandMean /= bandCount;
    const bandContrastDb = Math.max(0, maxBandDb - minBandDb);

    if (!wavePrevBandDb || wavePrevBandDb.length !== bandCount) {
      wavePrevBandDb = new Float32Array(bandCount);
      for (let b = 0; b < bandCount; b++) wavePrevBandDb[b] = waveCurBandDb[b];
      const lowRumbleDominant = lowPow > sumPow * 14.0;
      return { sfm, midFlux: 0, shapeFlux: 0, bandContrastDb, lowRumbleDominant };
    }

    let prevBandMean = 0;
    for (let b = 0; b < bandCount; b++) prevBandMean += wavePrevBandDb[b];
    prevBandMean /= bandCount;

    let posFluxSum = 0;
    let shapeFluxSum = 0;
    for (let b = 0; b < bandCount; b++) {
      const diff = waveCurBandDb[b] - wavePrevBandDb[b];
      if (diff > 0.8) posFluxSum += (diff - 0.8);
      shapeFluxSum += Math.abs((waveCurBandDb[b] - curBandMean) - (wavePrevBandDb[b] - prevBandMean));
      wavePrevBandDb[b] = wavePrevBandDb[b] * 0.65 + waveCurBandDb[b] * 0.35;
    }

    const midFlux = posFluxSum / bandCount;
    const shapeFlux = shapeFluxSum / bandCount;
    const lowRumbleDominant = lowPow > sumPow * 14.0 && midFlux < 1.5 && shapeFlux < 2.2;
    return { sfm, midFlux, shapeFlux, bandContrastDb, lowRumbleDominant };
  }

  /* =========================================================================
     LOSSLESS LIVE PCM TAP & ZERO-ARTIFACT 16 kHz MONO PCM16 WAV CONDITIONER
     Avoids iOS Safari MediaRecorder audio/mp4 (AAC) HFP sample-rate/codec
     garbling and boosts raw un-AGC'd mic speech cleanly without STFT/Wiener.
     ========================================================================= */
  const STT_WAV_TARGET_SR = 16000;
  const STT_PCM_MAX_DURATION_SEC = 300;
  let pcmTapNode = null;
  let pcmTapSink = null;
  let pcmTapSource = null;
  let pcmCaptureSegments = [];
  let pcmCaptureDurationSec = 0;

  function detachPcmTap() {
    if (pcmTapNode) {
      try { pcmTapNode.onaudioprocess = null; } catch (_) {}
      try { pcmTapNode.disconnect(); } catch (_) {}
      pcmTapNode = null;
    }
    if (pcmTapSink) {
      try { pcmTapSink.disconnect(); } catch (_) {}
      pcmTapSink = null;
    }
    if (pcmTapSource) {
      pcmTapSource = null;
    }
  }

  function resetPcmCapture() {
    detachPcmTap();
    pcmCaptureSegments = [];
    pcmCaptureDurationSec = 0;
  }

  function attachPcmTap(ctx, sourceNode) {
    detachPcmTap();
    if (!ctx || !sourceNode || typeof ctx.createScriptProcessor !== 'function') return false;
    try {
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      proc.onaudioprocess = (ev) => {
        if (state.micState !== 'recording') return;
        const inBuf = ev && ev.inputBuffer;
        if (!inBuf || inBuf.numberOfChannels < 1) return;
        const outBuf = ev && ev.outputBuffer;
        if (outBuf && outBuf.numberOfChannels >= 1) {
          outBuf.getChannelData(0).fill(0);
        }
        const sr = Math.max(8000, Number(inBuf.sampleRate || ctx.sampleRate) || 48000);
        const ch0 = inBuf.getChannelData(0);
        if (!ch0 || ch0.length === 0) return;
        const dur = ch0.length / sr;
        if (pcmCaptureDurationSec + dur > STT_PCM_MAX_DURATION_SEC) return;
        const copy = new Float32Array(ch0.length);
        copy.set(ch0);
        pcmCaptureSegments.push({ data: copy, sr });
        pcmCaptureDurationSec += dur;
      };
      sourceNode.connect(proc);
      proc.connect(sink);
      sink.connect(ctx.destination);
      pcmTapNode = proc;
      pcmTapSink = sink;
      pcmTapSource = sourceNode;
      activeMicAudioCtx = ctx;
      return true;
    } catch (_) {
      detachPcmTap();
      return false;
    }
  }

  function applyBiquadInPlace(buf, c) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const b0 = c.b0, b1 = c.b1, b2 = c.b2, a1 = c.a1, a2 = c.a2;
    for (let i = 0; i < buf.length; i++) {
      const x0 = buf[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x0;
      y2 = y1; y1 = y0;
      buf[i] = y0;
    }
  }

  function resampleSegmentTo16k(samples, srcSr) {
    const sr = Math.max(8000, Number(srcSr) || 48000);
    const n = samples ? samples.length : 0;
    if (n === 0) return new Float32Array(0);
    if (Math.abs(sr - STT_WAV_TARGET_SR) <= 50) {
      const out = new Float32Array(n);
      out.set(samples);
      return out;
    }
    const work = new Float32Array(n);
    work.set(samples);
    // 4th-order anti-aliasing LPF at 7000 Hz before downsampling prevents HF aliasing into speech band
    if (sr > STT_WAV_TARGET_SR + 500) {
      const lp = makeWaveLpCoeffs(7000, sr);
      applyBiquadInPlace(work, lp);
      applyBiquadInPlace(work, lp);
    }
    const ratio = sr / STT_WAV_TARGET_SR;
    const outLen = Math.max(1, Math.round(n / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const frac = pos - i0;
      const s0 = i0 < n ? work[i0] : 0;
      const s1 = (i0 + 1) < n ? work[i0 + 1] : s0;
      out[i] = s0 + (s1 - s0) * frac;
    }
    return out;
  }

  function encodeFloat32ToWavBlob(samples, sampleRate) {
    const numFrames = samples.length;
    const dataSize = numFrames * 2;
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
    for (let i = 0; i < numFrames; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
      v.setInt16(44 + i * 2, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  function buildConditionedWavFromSegments(segments) {
    if (!Array.isArray(segments) || segments.length === 0) return null;
    const resampled = [];
    let totalLen = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (!seg || !seg.data || seg.data.length === 0) continue;
      const r = resampleSegmentTo16k(seg.data, seg.sr);
      if (r.length > 0) {
        resampled.push(r);
        totalLen += r.length;
      }
    }
    if (totalLen < Math.round(STT_WAV_TARGET_SR * 0.08)) return null;

    const pcm = new Float32Array(totalLen);
    let offset = 0;
    for (let i = 0; i < resampled.length; i++) {
      pcm.set(resampled[i], offset);
      offset += resampled[i].length;
    }

    // 1. Strip leading/trailing pure digital-zero BT HFP ramp-in (keep 250 ms margin)
    let firstActive = -1;
    let lastActive = -1;
    for (let i = 0; i < pcm.length; i++) {
      if (Math.abs(pcm[i]) >= 1.5e-4) {
        firstActive = i;
        break;
      }
    }
    if (firstActive === -1) {
      return { blob: null, silent: true, durationSec: totalLen / STT_WAV_TARGET_SR, peakDb: -96 };
    }
    for (let i = pcm.length - 1; i >= firstActive; i--) {
      if (Math.abs(pcm[i]) >= 1.5e-4) {
        lastActive = i;
        break;
      }
    }
    const padSamples = Math.round(STT_WAV_TARGET_SR * 0.25);
    const sliceStart = Math.max(0, firstActive - padSamples);
    const sliceEnd = Math.min(pcm.length, lastActive + padSamples + 1);
    const work = pcm.slice(sliceStart, sliceEnd);
    const n = work.length;
    if (n < Math.round(STT_WAV_TARGET_SR * 0.08)) {
      return { blob: null, silent: true, durationSec: n / STT_WAV_TARGET_SR, peakDb: -96 };
    }

    // 2. DC offset removal + 85 Hz Butterworth HPF (removes rumble/thumps, keeps 100% of voice band)
    let mean = 0;
    for (let i = 0; i < n; i++) mean += work[i];
    mean /= n;
    for (let i = 0; i < n; i++) work[i] -= mean;
    applyBiquadInPlace(work, makeWaveHpCoeffs(85, STT_WAV_TARGET_SR));

    // 3. Measure 20 ms frame RMS distribution (90th pct = active speech, 15th pct = background floor)
    const frameLen = Math.round(STT_WAV_TARGET_SR * 0.02);
    const frameCount = Math.max(1, Math.floor(n / frameLen));
    const frameRms = new Float32Array(frameCount);
    let rawPeak = 0;
    for (let f = 0; f < frameCount; f++) {
      const s0 = f * frameLen;
      let sumSq = 0;
      for (let j = 0; j < frameLen; j++) {
        const val = work[s0 + j];
        const av = Math.abs(val);
        if (av > rawPeak) rawPeak = av;
        sumSq += val * val;
      }
      frameRms[f] = Math.sqrt(sumSq / frameLen);
    }
    const rawPeakDb = 20 * Math.log10(Math.max(rawPeak, 1e-6));
    if (rawPeak < 4e-4) {
      return { blob: null, silent: true, durationSec: n / STT_WAV_TARGET_SR, peakDb: rawPeakDb };
    }

    const sortedRms = frameRms.slice().sort();
    const speechRms = sortedRms[Math.min(frameCount - 1, Math.floor(frameCount * 0.90))];
    const noiseRms = sortedRms[Math.min(frameCount - 1, Math.floor(frameCount * 0.15))];

    // 4. Linear speech-level normalization to -18 dBFS (0.126) + noise-floor safety cap + transparent soft limiter
    let gain = speechRms > 1e-5 ? (0.126 / speechRms) : 1.0;
    gain = Math.max(0.5, Math.min(22.0, gain));
    if (noiseRms > 1e-5) {
      const noiseSafeGain = Math.max(1.0, 0.045 / noiseRms);
      gain = Math.min(gain, noiseSafeGain);
    }

    for (let i = 0; i < n; i++) {
      const x = work[i] * gain;
      const ax = Math.abs(x);
      if (ax > 0.78) {
        const shaped = 0.78 + 0.16 * Math.tanh((ax - 0.78) / 0.16);
        work[i] = x < 0 ? -shaped : shaped;
      } else {
        work[i] = x;
      }
    }

    const wavBlob = encodeFloat32ToWavBlob(work, STT_WAV_TARGET_SR);
    return {
      blob: wavBlob,
      silent: false,
      durationSec: n / STT_WAV_TARGET_SR,
      peakDb: rawPeakDb,
      appliedGain: gain
    };
  }

  async function decodeAudioBlobToSegments(blob) {
    if (!blob || blob.size < 256) return null;
    try {
      const ctx = typeof getDecodeAudioContext === 'function' ? getDecodeAudioContext() : null;
      if (!ctx || typeof ctx.decodeAudioData !== 'function') return null;
      const ab = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(ab.slice(0));
      if (!decoded || decoded.length < 128) return null;
      const chCount = decoded.numberOfChannels || 1;
      const len = decoded.length;
      const mono = new Float32Array(len);
      if (chCount === 1) {
        mono.set(decoded.getChannelData(0));
      } else {
        const inv = 1 / chCount;
        for (let c = 0; c < chCount; c++) {
          const ch = decoded.getChannelData(c);
          for (let i = 0; i < len; i++) mono[i] += ch[i] * inv;
        }
      }
      return [{ data: mono, sr: decoded.sampleRate || 48000 }];
    } catch (_) {
      return null;
    }
  }

  function pauseRecWavePolling() {
    waveRunning = false;
    if (waveFastCheckTimer) {
      clearTimeout(waveFastCheckTimer);
      waveFastCheckTimer = null;
    }
    if (waveReadyFallbackTimer) {
      clearTimeout(waveReadyFallbackTimer);
      waveReadyFallbackTimer = null;
    }
    if (wavePollId) {
      clearInterval(wavePollId);
      wavePollId = null;
    }
    if (waveRafId !== null) {
      cancelAnimationFrame(waveRafId);
      waveRafId = null;
    }
  }

  function disconnectRecWaveNodes() {
    detachPcmTap();
    if (waveSource) {
      try { waveSource.disconnect(); } catch (_) {}
      waveSource = null;
    }
    if (waveAnalyser) {
      try { waveAnalyser.disconnect(); } catch (_) {}
      waveAnalyser = null;
    }
    if (waveSinkGain) {
      try { waveSinkGain.disconnect(); } catch (_) {}
      waveSinkGain = null;
    }
  }

  function closeRecWaveCtx() {
    if (!waveCtx) return;
    const c = waveCtx;
    if (activeMicAudioCtx === c) activeMicAudioCtx = null;
    waveCtx = null;
    try {
      if (c.state !== 'closed' && typeof c.close === 'function') {
        c.close().catch(() => {});
      }
    } catch (_) {}
  }

  function primeRecWaveCtxSync() {
    if (state.handsFree) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!waveCtx || waveCtx.state === 'closed') {
        waveCtx = new AC();
      }
      if (waveCtx.state !== 'running' && typeof waveCtx.resume === 'function') {
        waveCtx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  function wirePassiveRecWaveGraph(stream, forceFreshCtx = false) {
    disconnectRecWaveNodes();
    if (forceFreshCtx) closeRecWaveCtx();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !stream) return null;

    const attachOnce = () => {
      if (!waveCtx || waveCtx.state === 'closed') {
        waveCtx = new AC();
      }
      waveSource = waveCtx.createMediaStreamSource(stream);
      waveAnalyser = waveCtx.createAnalyser();
      waveAnalyser.fftSize = 1024;
      waveAnalyser.smoothingTimeConstant = 0.14;
      waveSinkGain = waveCtx.createGain();
      waveSinkGain.gain.value = 0;
      waveSource.connect(waveAnalyser);
      waveAnalyser.connect(waveSinkGain);
      waveSinkGain.connect(waveCtx.destination);
      attachPcmTap(waveCtx, waveSource);
      waveSampleRate = Math.max(8000, Number(waveCtx.sampleRate) || 48000);
      waveDecFactor = waveSampleRate >= 36000 ? 4 : (waveSampleRate >= 12000 ? 2 : 1);
      waveFloatBuf = new Float32Array(waveAnalyser.fftSize);
      waveByteBuf = new Uint8Array(waveAnalyser.fftSize);
      waveFreqFloatBuf = new Float32Array(waveAnalyser.frequencyBinCount);
      const maxDecLen = Math.ceil(waveAnalyser.fftSize / waveDecFactor) + 2;
      waveDecBuf = new Float32Array(maxDecLen);
      waveDecCumSq = new Float32Array(maxDecLen + 1);
      if (waveCtx.state !== 'running' && typeof waveCtx.resume === 'function') {
        waveCtx.resume().catch(() => {});
      }
      return {
        hp: makeWaveHpCoeffs(125, waveSampleRate),
        lp: makeWaveLpCoeffs(3400, waveSampleRate)
      };
    };

    try {
      return attachOnce();
    } catch (_) {
      disconnectRecWaveNodes();
      closeRecWaveCtx();
      try {
        return attachOnce();
      } catch (_2) {
        disconnectRecWaveNodes();
        closeRecWaveCtx();
        return null;
      }
    }
  }

  function drawRecWaveRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function renderRecWaveFrame(nowMs) {
    if (!recWaveCanvas) return;
    if (!waveCanvasCtx) waveCanvasCtx = recWaveCanvas.getContext('2d');
    if (!waveCanvasCtx) return;

    const w = Math.round(recWaveCanvas.clientWidth || 0);
    const h = Math.round(recWaveCanvas.clientHeight || 0);
    if (w < 20 || h < 12) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w !== waveLastW || h !== waveLastH || dpr !== waveLastDpr) {
      waveLastW = w;
      waveLastH = h;
      waveLastDpr = dpr;
      recWaveCanvas.width = Math.round(w * dpr);
      recWaveCanvas.height = Math.round(h * dpr);
    }

    const dt = waveLastFrameMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - waveLastFrameMs) * 0.001)) : 0.016;
    waveLastFrameMs = nowMs;

    const ctx = waveCanvasCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padX = 2;
    const plotX = padX;
    const plotW = Math.max(20, w - padX * 2);
    const plotTop = 3;
    const plotH = Math.max(12, h - 6);
    const plotBottom = plotTop + plotH;

    const dispMinDb = Math.max(-84, waveFloorDb - 2.0);
    const baseCeilDb = Math.min(-10, waveFloorDb + 17.5);
    waveCeilingDb = Math.max(baseCeilDb, waveCeilingDb - dt * 11.0);
    const dispMaxDb = Math.max(dispMinDb + 15, waveCeilingDb);
    const dbToNorm = (db) => {
      const u = Math.max(0, Math.min(1, (db - dispMinDb) / (dispMaxDb - dispMinDb)));
      return Math.pow(u, 0.88);
    };

    const floorNorm = dbToNorm(waveFloorDb);
    const cutoffNorm = dbToNorm(getRecWaveCutoffDb());
    const floorY = plotBottom - Math.max(1, Math.min(plotH - 2, floorNorm * plotH));
    const cutoffY = plotBottom - Math.max(3, Math.min(plotH - 2, cutoffNorm * plotH));

    ctx.beginPath();
    ctx.moveTo(plotX, Math.round(floorY) + 0.5);
    ctx.lineTo(plotX + plotW, Math.round(floorY) + 0.5);
    ctx.strokeStyle = 'rgba(170, 178, 202, 0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const step = plotW / REC_WAVE_BAR_COUNT;
    const barW = Math.max(2.0, Math.min(4.2, step * 0.54));
    for (let i = 0; i < REC_WAVE_BAR_COUNT; i++) {
      const sample = waveHistory[i] || { db: -80, active: false };
      const norm = dbToNorm(sample.db);
      const bh = Math.max(2.5, Math.min(plotH, norm * plotH));
      const bx = plotX + i * step + (step - barW) * 0.5;
      const by = plotBottom - bh;

      ctx.fillStyle = sample.active
        ? '#f2f5ff'
        : 'rgba(170, 178, 204, 0.46)';
      drawRecWaveRoundedRect(ctx, bx, by, barW, bh, barW * 0.5);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.moveTo(plotX, Math.round(cutoffY) + 0.5);
    ctx.lineTo(plotX + plotW, Math.round(cutoffY) + 0.5);
    ctx.strokeStyle = 'rgba(255, 210, 110, 0.56)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function stopRecWave(closeContext = true) {
    waveRunning = false;
    if (waveFastCheckTimer) {
      clearTimeout(waveFastCheckTimer);
      waveFastCheckTimer = null;
    }
    if (waveReadyFallbackTimer) {
      clearTimeout(waveReadyFallbackTimer);
      waveReadyFallbackTimer = null;
    }
    if (wavePollId) {
      clearInterval(wavePollId);
      wavePollId = null;
    }
    if (waveRafId !== null) {
      cancelAnimationFrame(waveRafId);
      waveRafId = null;
    }
    waveLastFrameMs = 0;
    disconnectRecWaveNodes();
    if (closeContext) closeRecWaveCtx();
    waveFloatBuf = null;
    waveByteBuf = null;
    waveFreqFloatBuf = null;
    waveDecBuf = null;
    waveDecCumSq = null;
    wavePrevBandDb = null;
    waveFilterCoeffs = null;
    resetRecWaveHistory();
    if (waveCanvasCtx && recWaveCanvas) {
      waveCanvasCtx.setTransform(1, 0, 0, 1, 0, 0);
      waveCanvasCtx.clearRect(0, 0, recWaveCanvas.width, recWaveCanvas.height);
    }
    if (recWaveCanvas && closeContext) {
      recWaveCanvas.width = 0;
      recWaveCanvas.height = 0;
      waveLastW = 0;
      waveLastH = 0;
      waveLastDpr = 0;
    }
  }

  function startRecWave(stream, opts = null) {
    stopRecWave(false);
    const onReady = opts && typeof opts.onReady === 'function' ? opts.onReady : null;
    if (state.handsFree || state.micState !== 'recording' || !stream || !recWaveCanvas) {
      if (onReady) {
        try { onReady({ fallback: true }); } catch (_) {}
      }
      return;
    }

    const chimeGuard = Math.max(0, Number(opts && opts.chimeGuardMs) || REC_CHIME_GUARD_MS);
    const readyFallbackMs = Math.max(120, Number(opts && opts.readyFallbackMs) || REC_READY_FALLBACK_MS);
    let waveReadyFired = false;

    const notifyWaveReady = (fromFallback) => {
      if (waveReadyFired) return;
      waveReadyFired = true;
      if (waveReadyFallbackTimer) {
        clearTimeout(waveReadyFallbackTimer);
        waveReadyFallbackTimer = null;
      }
      if (waveFastCheckTimer) {
        clearTimeout(waveFastCheckTimer);
        waveFastCheckTimer = null;
      }
      waveStartedAt = Date.now();
      waveChimeGuardMs = chimeGuard;
      waveWarmupMs = chimeGuard + REC_CAL_NORMAL_MS;
      if (onReady) {
        try { onReady({ fallback: Boolean(fromFallback) }); } catch (_) {}
      }
    };

    waveStartedAt = Date.now();
    waveChimeGuardMs = chimeGuard;
    waveWarmupMs = chimeGuard + REC_CAL_NORMAL_MS;
    waveZeroTicks = 0;
    waveRebuiltOnce = false;
    resetRecWaveHistory();

    waveFilterCoeffs = wirePassiveRecWaveGraph(stream, false);
    if (!waveFilterCoeffs) {
      stopRecWave(true);
      if (onReady) {
        try { onReady({ fallback: true }); } catch (_) {}
      }
      return;
    }

    waveRunning = true;
    if (onReady) {
      waveReadyFallbackTimer = setTimeout(() => {
        waveReadyFallbackTimer = null;
        if (!waveRunning || state.handsFree || state.micState !== 'recording' || state.mediaStream !== stream) return;
        notifyWaveReady(true);
      }, readyFallbackMs);
    }

    const runWavePollTick = () => {
      if (state.handsFree || state.micState !== 'recording' || !waveAnalyser || !waveCtx) {
        stopRecWave(true);
        return;
      }

      if (waveCtx.state !== 'running') {
        if (typeof waveCtx.resume === 'function') waveCtx.resume().catch(() => {});
        pushRecWaveSample(-80, false);
        waveZeroTicks += 1;
        if (waveZeroTicks >= REC_WAVE_ZERO_REBUILD_TICKS && !waveRebuiltOnce) {
          waveRebuiltOnce = true;
          waveZeroTicks = 0;
          const next = wirePassiveRecWaveGraph(stream, waveCtx.state === 'closed');
          if (next) waveFilterCoeffs = next;
        }
        return;
      }

      let len = 0;
      if (typeof waveAnalyser.getFloatTimeDomainData === 'function' && waveFloatBuf) {
        waveAnalyser.getFloatTimeDomainData(waveFloatBuf);
        len = waveFloatBuf.length;
      } else if (waveByteBuf && waveFloatBuf) {
        waveAnalyser.getByteTimeDomainData(waveByteBuf);
        len = waveByteBuf.length;
        for (let i = 0; i < len; i++) {
          waveFloatBuf[i] = (waveByteBuf[i] - 128) / 128;
        }
      }
      if (len === 0) return;

      const { rms, hpPeak, voiceRatio, crestDb, harmonicity } = computeRecWaveBandMetrics(
        waveFloatBuf, len, waveFilterCoeffs, waveSampleRate
      );
      if (hpPeak < 5e-5) {
        waveVisDb = waveVisDb * 0.72 + (-78) * 0.28;
        pushRecWaveSample(waveVisDb, false);
        waveZeroTicks += 1;
        if (waveZeroTicks >= REC_WAVE_ZERO_REBUILD_TICKS && !waveRebuiltOnce) {
          waveRebuiltOnce = true;
          waveZeroTicks = 0;
          const next = wirePassiveRecWaveGraph(stream, false);
          if (next) waveFilterCoeffs = next;
        }
        return;
      }
      waveZeroTicks = 0;
      if (!waveReadyFired) {
        notifyWaveReady(false);
      }

      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      const now = Date.now();
      const sinceStart = now - waveStartedAt;

      // Phase 1: Chime + CoreAudio route-switch guard (ignore open-chime acoustic tail)
      if (sinceStart < waveChimeGuardMs) {
        waveVisDb = waveVisDb * 0.72 + waveFloorDb * 0.28;
        pushRecWaveSample(waveVisDb, false);
        return;
      }

      const visAlpha = db > waveVisDb ? 0.76 : 0.42;
      waveVisDb = waveVisDb + (db - waveVisDb) * visAlpha;
      if (db > waveCeilingDb) {
        waveCeilingDb = Math.min(-4, db + 1.5);
      }

      // Phase 2: Short room / car noise floor calibration after chime decay
      if (sinceStart < waveWarmupMs) {
        if (db > -82) {
          waveWarmupDbs.push(db);
          waveShortDbs.push(db);
          if (waveShortDbs.length > REC_SHORT_STAT_FRAMES) waveShortDbs.shift();
          waveRecentDbs.push(db);
          if (waveRecentDbs.length > REC_MIN_STAT_FRAMES) waveRecentDbs.shift();
          if (waveWarmupDbs.length >= 2) {
            const p25 = computeWaveArrayPercentile(waveWarmupDbs, 0.25);
            waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, Math.min(REC_WAVE_FLOOR_MAX_DB, p25));
          }
        }
        pushRecWaveSample(waveVisDb, false);
        return;
      }

      if (!waveFloorSeeded) {
        if (waveWarmupDbs.length > 0) {
          const p25 = computeWaveArrayPercentile(waveWarmupDbs, 0.25);
          waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, Math.min(-34, p25));
        } else {
          waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, Math.min(-34, db));
        }
        waveSteadyMeanDb = waveFloorDb;
        waveCeilingDb = Math.max(waveCeilingDb, waveFloorDb + 19);
        waveFloorSeeded = true;
      }

      waveValidTicks += 1;

      // Coarse 6-band spectral features cut single-bin noise variance on AC/engine hum
      const sensProf = getRecMicSensitivityProfile();
      const specFeat = computeRecWaveSpectralFeatures(waveAnalyser, waveFreqFloatBuf, waveSampleRate, waveAnalyser.fftSize);
      const hasSpeechFlux =
        !specFeat.lowRumbleDominant &&
        ((specFeat.midFlux >= sensProf.fluxMidMin && specFeat.shapeFlux >= sensProf.fluxShapeMin) || specFeat.midFlux >= sensProf.fluxStrongMin);

      const isVoicedSpectral = voiceRatio >= sensProf.voiceRatioMin;
      const isContSpectral = voiceRatio >= sensProf.contRatioMin;
      const preCutoffDb = getRecWaveCutoffDb();
      const preSnrDb = db - waveFloorDb;

      const spectralFlatness = (db >= preCutoffDb - 4 && isContSpectral) ? specFeat.sfm : 1.0;
      const bandContrastDb = specFeat.bandContrastDb || 0;
      const isStrongHarmonic =
        harmonicity >= REC_HARMONIC_STRONG &&
        spectralFlatness <= REC_SFM_STRONG_MAX &&
        !specFeat.lowRumbleDominant;
      const isVoicedHarmonic =
        !specFeat.lowRumbleDominant && (
          (harmonicity >= sensProf.harmonicMin && spectralFlatness <= sensProf.sfmMax) ||
          (harmonicity >= 0.54 && spectralFlatness <= Math.max(0.56, sensProf.sfmMax + 0.06)) ||
          (bandContrastDb >= sensProf.bandContrastMin && harmonicity >= Math.max(0.28, sensProf.harmonicMin - 0.07) && spectralFlatness <= Math.max(0.50, sensProf.sfmMax + 0.04))
        );
      const isImpulseBurst = crestDb >= REC_IMPULSE_CREST_DB && !isVoicedHarmonic;
      const isCleanVoicedFrame = isVoicedHarmonic && !isImpulseBurst;

      // Continuous multi-window noise floor tracking throughout the entire recording
      if (db > -82) {
        waveShortDbs.push(db);
        if (waveShortDbs.length > REC_SHORT_STAT_FRAMES) waveShortDbs.shift();
        waveRecentDbs.push(db);
        if (waveRecentDbs.length > REC_MIN_STAT_FRAMES) waveRecentDbs.shift();
      }

      let shortP40 = db;
      let shortSpread = 99;
      if (waveShortDbs.length >= 10) {
        const shortP15 = computeWaveArrayPercentile(waveShortDbs, 0.15);
        shortP40 = computeWaveArrayPercentile(waveShortDbs, 0.40);
        const shortP90 = computeWaveArrayPercentile(waveShortDbs, 0.90);
        shortSpread = shortP90 - shortP15;
      }

      // Track flat unmodulated engine/AC/road drone even after speech has started
      const isFlatFrame = !hasSpeechFlux && Math.abs(db - waveSteadyMeanDb) < 2.8;
      const isTonalNonRumble = isStrongHarmonic && !specFeat.lowRumbleDominant;
      if (db > waveFloorDb + 1.5 && isFlatFrame && (!isTonalNonRumble || shortSpread <= 5.5)) {
        waveSteadyModMs = Math.min(3000, waveSteadyModMs + REC_WAVE_POLL_MS);
      } else {
        waveSteadyModMs = Math.max(0, waveSteadyModMs - REC_WAVE_POLL_MS * 1.5);
      }
      const droneThreshMs = isTonalNonRumble ? REC_TONAL_DRONE_ABSORB_MS : REC_DRONE_ABSORB_MS;
      const isSteadyDrone = waveSteadyModMs >= droneThreshMs;

      // Maintain fresh non-speech background buffer (prunes stale quiet frames after 2.2 s)
      while (waveUnvoicedTs.length > 0 && (now - waveUnvoicedTs[0]) > REC_UNVOICED_MAX_AGE_MS) {
        waveUnvoicedTs.shift();
        waveUnvoicedDbs.shift();
      }
      const isSpeechLikeEnergy = db >= preCutoffDb - 2.0 && (isCleanVoicedFrame || hasSpeechFlux || (bandContrastDb >= (sensProf.bandContrastMin - 0.5) && isVoicedSpectral));
      if (db > -82 && ((!isCleanVoicedFrame && !hasSpeechFlux && !isImpulseBurst && !isSpeechLikeEnergy) || isSteadyDrone)) {
        waveUnvoicedDbs.push(db);
        waveUnvoicedTs.push(now);
        if (waveUnvoicedDbs.length > REC_UNVOICED_FRAMES) {
          waveUnvoicedDbs.shift();
          waveUnvoicedTs.shift();
        }
      }

      // Downward floor release (tracks AC/engine turn-off or quieter rooms within ~1 s)
      if (db > -82 && db < waveFloorDb) {
        const downAlpha = (waveFloorDb - db) >= 3.0 ? 0.12 : 0.05;
        waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, waveFloorDb * (1 - downAlpha) + db * downAlpha);
      }

      // Layer 1: Fast step-change absorber for steady engine/AC/fan startup
      if (isSteadyDrone && waveShortDbs.length >= 10 && shortSpread <= 7.2) {
        const steadyTarget = Math.max(REC_WAVE_FLOOR_MIN_DB, Math.min(REC_WAVE_FLOOR_MAX_DB, shortP40));
        if (steadyTarget > waveFloorDb) {
          waveFloorDb = Math.min(REC_WAVE_FLOOR_MAX_DB, waveFloorDb * 0.76 + steadyTarget * 0.24);
        }
      }

      // Layer 2: Fresh unvoiced background follower (handles bumpy road / fluctuating blower noise)
      if (waveUnvoicedDbs.length >= 8) {
        const uvTarget = Math.max(
          REC_WAVE_FLOOR_MIN_DB,
          Math.min(REC_WAVE_FLOOR_MAX_DB, computeWaveArrayPercentile(waveUnvoicedDbs, 0.35))
        );
        if (uvTarget > waveFloorDb + 0.4) {
          const uvAlpha = (uvTarget - waveFloorDb) > 5.0 ? 0.14 : 0.06;
          waveFloorDb = Math.min(REC_WAVE_FLOOR_MAX_DB, waveFloorDb * (1 - uvAlpha) + uvTarget * uvAlpha);
        } else if (uvTarget < waveFloorDb - 1.5) {
          waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, waveFloorDb * 0.92 + uvTarget * 0.08);
        }
      }

      // Layer 3: 2.2 s Minimum-Statistics safety net (tracks baseline shifts even through periodic engine harmonics)
      if (waveRecentDbs.length >= 20) {
        const msTarget = Math.max(
          REC_WAVE_FLOOR_MIN_DB,
          Math.min(REC_WAVE_FLOOR_MAX_DB, computeWaveArrayPercentile(waveRecentDbs, 0.15) + 1.0)
        );
        if (msTarget > waveFloorDb + 0.5) {
          const activeModulatedSpeech = isCleanVoicedFrame && shortSpread > 8.5;
          const msAlpha = activeModulatedSpeech ? 0.025 : ((msTarget - waveFloorDb) > 6.0 ? 0.10 : 0.05);
          waveFloorDb = Math.min(REC_WAVE_FLOOR_MAX_DB, waveFloorDb * (1 - msAlpha) + msTarget * msAlpha);
        } else if (msTarget < waveFloorDb - 1.5) {
          waveFloorDb = Math.max(REC_WAVE_FLOOR_MIN_DB, waveFloorDb * 0.94 + msTarget * 0.06);
        }
      }

      waveSteadyMeanDb = waveSteadyMeanDb * 0.8 + db * 0.2;

      // Recompute active cutoff and SNR after floor update so visuals & gating stay tightly synced
      const cutoffDb = getRecWaveCutoffDb();
      const snrDb = db - waveFloorDb;
      const isSpeechStartFrame = db >= cutoffDb && isVoicedSpectral && !specFeat.lowRumbleDominant;
      const isContinueFrame = db >= cutoffDb && isContSpectral && !specFeat.lowRumbleDominant;
      const isModulatedOnset = !isImpulseBurst && hasSpeechFlux;

      // Clear accidental speech latch triggered solely by a sudden noise step-up before real voice arrived
      if (
        waveHasDetectedSpeech &&
        isSteadyDrone &&
        waveVoicedHarmonicMs < 80 &&
        waveMidFluxAccumMs < 160 &&
        waveSustainedUnvoicedMs < 260
      ) {
        waveHasDetectedSpeech = false;
        waveVoiceAccumMs = 0;
      }

      const frameCrossedCutoff = waveHasDetectedSpeech
        ? (isContinueFrame && !isSteadyDrone)
        : (isSpeechStartFrame && !isSteadyDrone && (isCleanVoicedFrame || isModulatedOnset));
      pushRecWaveSample(waveVisDb, frameCrossedCutoff);

      const strongBoost = (snrDb >= 12.0 && (isStrongHarmonic || hasSpeechFlux) && !isImpulseBurst) ? 1.35 : 1.0;
      if (isSpeechStartFrame && !isSteadyDrone) {
        if (isCleanVoicedFrame) {
          waveVoicedHarmonicMs = Math.min(5000, waveVoicedHarmonicMs + (isStrongHarmonic ? REC_WAVE_POLL_MS : Math.round(REC_WAVE_POLL_MS * 0.8)));
        } else if (!isImpulseBurst && (hasSpeechFlux || shortSpread > 4.5)) {
          // Track sustained modulated non-impulsive voice-band energy so whispered/far-field speech passes
          waveSustainedUnvoicedMs = Math.min(5000, waveSustainedUnvoicedMs + REC_WAVE_POLL_MS);
        }
        if (isModulatedOnset) {
          waveMidFluxAccumMs = Math.min(5000, waveMidFluxAccumMs + REC_WAVE_POLL_MS);
        }
        if (!waveHasDetectedSpeech) {
          const frameWeight = isCleanVoicedFrame ? strongBoost : (isModulatedOnset ? 0.55 : (isImpulseBurst ? 0.10 : 0.12));
          waveVoiceAccumMs += REC_WAVE_POLL_MS * frameWeight;
          if (waveVoiceAccumMs >= REC_SPEECH_CONFIRM_MS && (waveVoicedHarmonicMs >= 40 || waveMidFluxAccumMs >= 80 || waveSustainedUnvoicedMs >= 200)) {
            waveHasDetectedSpeech = true;
          }
        }
      } else {
        if (!waveHasDetectedSpeech) {
          waveVoiceAccumMs = Math.max(0, waveVoiceAccumMs - REC_WAVE_POLL_MS * 0.55);
        }
        if (waveSustainedUnvoicedMs < 260) {
          waveSustainedUnvoicedMs = Math.max(0, waveSustainedUnvoicedMs - REC_WAVE_POLL_MS * 0.65);
        }
      }
    };

    waveFastCheckTimer = setTimeout(() => {
      waveFastCheckTimer = null;
      if (waveRunning) runWavePollTick();
    }, 16);
    wavePollId = setInterval(runWavePollTick, REC_WAVE_POLL_MS);

    const loop = (now) => {
      if (state.handsFree || state.micState !== 'recording') {
        waveRafId = null;
        return;
      }
      renderRecWaveFrame(now);
      waveRafId = requestAnimationFrame(loop);
    };
    waveRafId = requestAnimationFrame(loop);
  }

  /* =========================================================================
     STT HALLUCINATION & NOISE FILTER (CYRILLIC + LATIN ONLY)
     Drops ASR silence/rustle/sigh phantoms: Hindi/Devanagari, CJK, Korean,
     Arabic, Thai, non-speech tags ([music], (sigh)), subtitle credits & loops.
     ========================================================================= */
  const STT_ALLOWED_LETTER_RE = /[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF]/g;
  // Comprehensive non-Cyrillic/non-Latin scripts commonly hallucinated by ASR on sighs/rustles
  const STT_FOREIGN_SCRIPT_RE = /[\u0370-\u03FF\u0530-\u058F\u0590-\u077F\u0900-\u137F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/g;
  const STT_FOREIGN_TOKEN_RE = /[\u0370-\u03FF\u0530-\u058F\u0590-\u077F\u0900-\u137F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;

  const STT_STAGE_ANNOTATION_RE = /(?:\[[^\]\r\n]{1,48}\]|\([^)\r\n]{1,48}\)|\*[^*\r\n]{1,36}\*)/g;
  const STT_NON_SPEECH_INNER_RE = /^(?:music|музыка|sigh|sighs|sighing|вздох|вздыхает|breath|breathing|exhale|inhale|дыхание|cough|coughing|кашель|laugh|laughter|laughing|смех|chuckle|silence|тишина|applause|аплодисменты|inaudible|неразборчиво|static|шум|rustling|шорох|noise|background\s+noise|blank_audio|blank\s+audio|no\s+speech|sound|clicking|click|beep|hum|groan|panting|sniff|snort|snoring|clear(?:s|ing)?\s+throat|whispering|unintelligible|foreign\s+language|speaking\s+foreign|cheering|gasp|хрип|треск|помехи|щелчок|фон|фоновый\s+шум)$/i;

  const STT_PHANTOM_EXACT_RE = /^(?:субтитры\s+(?:сделал|создавал|делал|подготовил)\b.*|редактор\s+субтитров\b.*|корректор\b.*|автор\s+субтитров\b.*|продолжение\s+следует|спасибо\s+за\s+(?:просмотр|внимание)|подписывайтесь\s+на\s+канал.*|подпишитесь\s+на\s+канал.*|ставьте\s+лайк(?:и)?.*|ставь\s+лайк.*|до\s+новых\s+встреч|дима\s+торжок.*|синецкий.*|а\.?\s*семкин.*|а\.?\s*егорова.*|конец\s+фильма|тишина|музыка|thank\s+you\s+for\s+watching.*|thanks\s+for\s+watching.*|thank\s+you\s+for\s+listening.*|thanks\s+for\s+listening.*|please\s+subscribe.*|subscribe\s+to\s+(?:my|the)\s+channel.*|like\s+and\s+subscribe.*|subtitles\s+by\b.*|captions\s+by\b.*|transcribed\s+by\b.*|amara\.org.*|mbc\s+news.*|all\s+rights\s+reserved.*|copyright\b.*|untertitel.*|sous-titres.*|subt[íi]tulos.*|merci\s+d['’]avoir\s+regard[ée].*|gracias\s+por\s+ver.*|vielen\s+dank\s+f[üu]rs\s+zuschauen.*|dzi[ęe]kuj[ęe]\s+za\s+obejrzenie.*|background\s+noise|no\s+speech|inaudible|silence)$/i;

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
    const lettersOnly = normPhrase.toLowerCase().replace(/[^a-z0-9\u00e0-\u024f\u0400-\u04ff]/g, '');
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
    persistComposerDraftImmediate(chatInput.value);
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
    document.body.classList.remove('mic-starting');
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

      if (recWaveWrap) recWaveWrap.hidden = false;
      if (recDeckTimer) recDeckTimer.hidden = false;
      if (recTranscribingState) recTranscribingState.hidden = true;
      if (recDeckSpinner) recDeckSpinner.hidden = true;
      if (recDeckText) recDeckText.textContent = 'Recording';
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

      if (recWaveWrap) recWaveWrap.hidden = true;
      if (recDeckTimer) recDeckTimer.hidden = true;
      if (recTranscribingState) recTranscribingState.hidden = false;
      if (recDeckSpinner) recDeckSpinner.hidden = false;
      if (recDeckText) recDeckText.textContent = label;
    } else {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micIdle;
      micBtn.setAttribute('aria-label', 'Microphone');
      micStatusBar.classList.remove('active');
      chatInput.style.display = 'block';

      if (recWaveWrap) recWaveWrap.hidden = false;
      if (recDeckTimer) recDeckTimer.hidden = false;
      if (recTranscribingState) recTranscribingState.hidden = true;
      if (recDeckSpinner) recDeckSpinner.hidden = true;
      if (recDeckText) recDeckText.textContent = 'Recording';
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
    activeMicAudioCtx = null;
    detachPcmTap();
    stopRecWave(true);
    unloadRecChimeAudioElement();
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
    if (hadStreams || hadRecorder) {
      lastMicReleasedAt = Date.now();
    }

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

      if (isTtsActivelyPlaying) {
        setAudioSessionType('playback', true);
        bus.emit('stt:audio_restored', { sessionType: 'playback' });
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
      }, 450);
    }
  }

  function cancelMicRecording(opts = {}) {
    const silent = Boolean(opts && opts.silent);
    const fromUser = Boolean(opts && opts.fromUser);
    const wantCloseChime = opts && opts.playCloseChime !== undefined ? Boolean(opts.playCloseChime) : !silent;
    if (fromUser && typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;

    if (state.micStarting) {
      if (typeof lockAudioControls === 'function') lockAudioControls();
      micStartToken += 1;
      state.micStarting = false;
      state.micCancelPending = false;
      document.body.classList.remove('mic-starting');
      cancelDeferredMicRelease();
      recMicWasOpenForChime = false;
      stopRecChime(false);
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
      return;
    }

    if (state.micState !== 'recording' && state.micState !== 'transcribing') {
      return;
    }
    if (typeof lockAudioControls === 'function') lockAudioControls();

    const wasRecording = state.micState === 'recording';
    const shouldPlayClose = Boolean(wasRecording && wantCloseChime && recMicWasOpenForChime && document.visibilityState !== 'hidden');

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
    pauseRecWavePolling();
    resetPcmCapture();
    inflightSttBackup = null;
    recMicWasOpenForChime = false;

    if (state.mediaRecorder) {
      const rec = state.mediaRecorder;
      state.mediaRecorder = null;
      try { rec.ondataavailable = null; } catch (_) {}
      try { rec.onstop = null; } catch (_) {}
      try { rec.onerror = null; } catch (_) {}
      try {
        if (rec.state && rec.state !== 'inactive') rec.stop();
      } catch (_) {}
    }

    bus.emit('stt:stopping', { autoSend: false, canceled: true });
    if (shouldPlayClose) {
      applyAppMicLock('idle');
      releaseMicAfterCloseChime({
        playChime: true,
        restoreSession: true,
        emitRecorderStopped: true,
        releaseIdleTts: true
      });
    } else {
      cancelDeferredMicRelease();
      stopRecChime(false);
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      if (APP.tts) {
        if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
        if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
      }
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
    cancelDeferredMicRelease();
    recMicWasOpenForChime = false;
    stopRecChime(false);
    if (state.micStarting) {
      micStartToken += 1;
      state.micStarting = false;
      state.micCancelPending = false;
      document.body.classList.remove('mic-starting');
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
      return;
    }
    if (state.micState === 'recording') {
      sttSessionToken += 1;
      clearInterval(state.recInterval);
      state.recInterval = null;
      const wasHandsFree = Boolean(state.handsFree);
      const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));
      const recRef = state.mediaRecorder;
      const hfPhase = (wasHandsFree && APP.handsFree && typeof APP.handsFree.getPhase === 'function')
        ? APP.handsFree.getPhase()
        : '';
      const shouldPreserveAudio = !wasHandsFree || hfPhase === 'countdown';

      let preserveRecorderForFinalFlush = false;
      if (shouldPreserveAudio) {
        try {
          if (recRef && recRef.state === 'recording' && typeof recRef.requestData === 'function') {
            recRef.requestData();
          }
        } catch (_) {}
        const mimeType = state.recordedMimeType || (state.recordedChunks[0] && state.recordedChunks[0].type) || 'audio/mp4';
        const ext = getFileExtForAudioMime(mimeType);
        const savedChunks = Array.isArray(state.recordedChunks) ? state.recordedChunks.slice() : [];
        const immediateBlob = savedChunks.length > 0 ? new Blob(savedChunks, { type: mimeType }) : null;
        if (immediateBlob && immediateBlob.size >= 256) {
          savePendingSttJob(immediateBlob, ext, elapsedSec, { reason: 'background' });
        }
        if (recRef && recRef.state && recRef.state !== 'inactive') {
          preserveRecorderForFinalFlush = true;
          const cleanupBgRec = () => {
            try { recRef.ondataavailable = null; } catch (_) {}
            try { recRef.onstop = null; } catch (_) {}
            try { recRef.onerror = null; } catch (_) {}
          };
          recRef.ondataavailable = (ev) => {
            if (ev && ev.data && ev.data.size > 0) {
              savedChunks.push(ev.data);
              const fullBlob = new Blob(savedChunks, { type: mimeType });
              if (fullBlob.size >= 256) {
                savePendingSttJob(fullBlob, ext, elapsedSec, { reason: 'background' });
              }
            }
          };
          recRef.onstop = cleanupBgRec;
          recRef.onerror = cleanupBgRec;
        }
      }

      state.autoSendAfterTranscribe = false;
      state.recordedChunks = [];
      bus.emit('stt:stopping', { autoSend: false, background: true });
      releaseMicStreamAndRestoreAudio(false, { preserveRecorderCallbacks: preserveRecorderForFinalFlush });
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
    } else if (state.micState === 'transcribing') {
      if (inflightSttBackup && inflightSttBackup.blob && inflightSttBackup.blob.size >= 256) {
        savePendingSttJob(
          inflightSttBackup.blob,
          inflightSttBackup.ext || '.wav',
          inflightSttBackup.elapsedSec || 1,
          { reason: 'background' }
        );
      }
      if (hasDirtyMicResources()) {
        const keepWarm = shouldKeepAudioWarmForAutoTts();
        releaseMicStreamAndRestoreAudio(false, { preserveRecorderCallbacks: true });
        if (!state.ttsPlayingMsgId || state.ttsPaused) {
          setAudioSessionType(keepWarm ? 'playback' : 'ambient');
          if (keepWarm && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
            APP.tts.ensureKeepalive();
          }
        }
      } else if (shouldKeepAudioWarmForAutoTts() && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
        APP.tts.ensureKeepalive();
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
    if (typeof getSttEndpointConfig === 'function') {
      return getSttEndpointConfig();
    }
    const key = typeof sanitizeApiKey === 'function'
      ? sanitizeApiKey(state.apiKeys.openrouter || '')
      : (state.apiKeys.openrouter || '').trim();
    if (!key) {
      return { error: 'OpenRouter Key is not set. Open Settings and enter your OpenRouter Key.' };
    }
    return {
      mode: 'app',
      url: `${OPENROUTER_API_BASE}/audio/transcriptions`,
      apiKey: key,
      model: state.sttId,
      isOpenRouter: true,
      providerLabel: 'OpenRouter',
      keySource: 'Main OpenRouter Key'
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
    const maxAttempts = 3;
    const retryDelaysMs = [0, 900, 1800];
    let lastError = null;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineErr = new Error('Offline — voice recording saved');
      offlineErr.isTransientNetwork = true;
      throw offlineErr;
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (token !== sttSessionToken) {
        return { canceled: true };
      }

      if (attempt > 1) {
        setRecStatusText('Retrying…');
        const stillValid = await waitCancellable(retryDelaysMs[attempt - 1] || 1200, token);
        if (!stillValid) return { canceled: true };
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr = new Error('Offline — voice recording saved');
          offlineErr.isTransientNetwork = true;
          throw offlineErr;
        }
        setRecStatusText(state.autoSendAfterTranscribe ? 'Transcribing & sending…' : 'Transcribing…');
      }

      const fd = new FormData();
      fd.append('file', audioBlob, `voice${ext}`);
      const isWhisperCppInference = /\/inference$/i.test(String(endpoint.url || ''));
      if (isWhisperCppInference) {
        fd.append('response_format', 'json');
      } else if (sttId) {
        fd.append('model', sttId);
      }

      const headers = {};
      const cleanSttKey = typeof sanitizeApiKey === 'function'
        ? sanitizeApiKey(endpoint.apiKey || '')
        : String(endpoint.apiKey || '').trim();
      if (cleanSttKey) headers.Authorization = `Bearer ${cleanSttKey}`;
      if (endpoint.isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'Bossbucket';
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

        if (token !== sttSessionToken) {
          if (timeoutId) clearTimeout(timeoutId);
          if (sttAbortController === controller) sttAbortController = null;
          return { canceled: true };
        }

        if (endpoint.isOpenRouter) {
          captureRateLimitHeaders(resp.headers, sttId);
        }

        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          if (timeoutId) clearTimeout(timeoutId);
          if (sttAbortController === controller) sttAbortController = null;
          const provLabel = endpoint.providerLabel || 'STT';
          const srcPart = endpoint.keySource ? ` [${endpoint.keySource}]` : '';
          let msg;
          if (resp.status === 401 || resp.status === 403) {
            msg = `STT unauthorized (${resp.status}) for ${provLabel}${srcPart}: ${detail || 'check API key'}`;
          } else if (resp.status === 404) {
            msg = `STT endpoint/model not found (404) on ${provLabel}: ${detail || 'check URL or Model ID'}`;
          } else {
            msg = `STT error (${resp.status}) [${provLabel}]: ${detail || 'transcription failed'}`;
          }
          const err = new Error(msg);
          err.httpStatus = resp.status;
          err.isTransientNetwork = isRetryableSttStatus(resp.status);
          if (attempt < maxAttempts && err.isTransientNetwork) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        let rawTranscript = '';
        if (ct.includes('application/json')) {
          const json = await resp.json();
          rawTranscript = String((json && (json.text || json.transcription || (json.data && json.data.text))) || '').trim();
        } else if (ct.startsWith('text/plain') || !ct) {
          const rawTxt = String(await resp.text()).trim();
          if (!/^<(?:!doctype|html|head|body)\b/i.test(rawTxt)) {
            rawTranscript = rawTxt;
          }
        } else {
          const badCtErr = new Error(`STT returned a non-text response (${ct.split(';')[0]})`);
          badCtErr.isTransientNetwork = false;
          throw badCtErr;
        }

        if (timeoutId) clearTimeout(timeoutId);
        if (sttAbortController === controller) sttAbortController = null;

        if (token !== sttSessionToken) {
          return { canceled: true };
        }

        return { canceled: false, rawTranscript };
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

        const isBodyOrNetworkDrop = Boolean(
          timedOut ||
          !err ||
          err.name === 'TypeError' ||
          err.name === 'SyntaxError' ||
          err.isTransientNetwork ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        );
        lastError = timedOut ? new Error('STT timed out — voice saved') : err;
        if (lastError && typeof lastError === 'object') {
          lastError.isTransientNetwork = isBodyOrNetworkDrop;
        }
        if (attempt < maxAttempts && isBodyOrNetworkDrop) {
          continue;
        }
        throw lastError;
      }
    }

    throw lastError || new Error('Transcription error');
  }

  async function startMicRecording(opts = null) {
    const silentOnFailure = Boolean(opts && opts.silentOnFailure);
    const bypassGuard = Boolean(opts && opts.bypassGuard);
    // Re-entrancy + 500ms audio control guard: prevents double-tap / BT HFP race conditions
    if (state.micStarting || state.micState !== 'idle') return false;
    if (!bypassGuard && typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return false;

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

    // Synchronously bless chime <audio> inside user gesture before any await so live open/close chimes always play on iOS
    primeRecChimeSync();

    if (typeof lockAudioControls === 'function') lockAudioControls();
    const myStartToken = ++micStartToken;
    const startedInHandsFree = Boolean(state.handsFree);
    state.micStarting = true;
    state.micCancelPending = false;
    document.body.classList.toggle('mic-starting', !startedInHandsFree);
    micBtn.disabled = true;

    const wasTtsActiveBeforeMic = Boolean(state.ttsPlayingMsgId);
    bus.emit('mic:starting');
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    // Clean any leftover stream or pending close chime before hardware mic acquisition
    cancelDeferredMicRelease();
    recMicWasOpenForChime = false;
    stopRecChime(false);
    resetPcmCapture();
    releaseMicStreamAndRestoreAudio(false);
    state.micSessionDirty = true;

    const waitStartTs = Date.now();
    const ttsSettleMs = (!state.handsFree && wasTtsActiveBeforeMic) ? 150 : 0;
    const sinceRelease = lastMicReleasedAt > 0 ? (waitStartTs - lastMicReleasedAt) : MIC_REOPEN_COOLDOWN_MS;
    const reopenWaitMs = sinceRelease < MIC_REOPEN_COOLDOWN_MS ? (MIC_REOPEN_COOLDOWN_MS - sinceRelease) : 0;
    const preOpenWaitMs = Math.max(ttsSettleMs, reopenWaitMs);

    if (preOpenWaitMs > 0) {
      await new Promise((r) => setTimeout(r, preOpenWaitMs));
    }

    if (
      myStartToken !== micStartToken ||
      state.micCancelPending ||
      document.visibilityState === 'hidden' ||
      Boolean(state.handsFree) !== startedInHandsFree
    ) {
      if (myStartToken === micStartToken) {
        state.micStarting = false;
        state.micCancelPending = false;
        document.body.classList.remove('mic-starting');
        micBtn.disabled = Boolean(state.handsFree);
        releaseMicStreamAndRestoreAudio(true);
      }
      return false;
    }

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
      if (myStartToken !== micStartToken) {
        return false;
      }
      state.micStarting = false;
      document.body.classList.remove('mic-starting');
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

    if (
      myStartToken !== micStartToken ||
      state.micCancelPending ||
      document.visibilityState === 'hidden' ||
      Boolean(state.handsFree) !== startedInHandsFree
    ) {
      hardStopSingleStream(stream);
      if (myStartToken === micStartToken) {
        state.micStarting = false;
        state.micCancelPending = false;
        document.body.classList.remove('mic-starting');
        micBtn.disabled = Boolean(state.handsFree);
        releaseMicStreamAndRestoreAudio(true);
      }
      return false;
    }

    // Immediately register every acquired MediaStream so it can never be orphaned
    activeMicStreams.add(stream);

    const mimeType = pickSupportedRecorderMimeType();
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err2) {
        activeMicStreams.delete(stream);
        hardStopSingleStream(stream);
        if (myStartToken === micStartToken) {
          state.micStarting = false;
          document.body.classList.remove('mic-starting');
          micBtn.disabled = Boolean(state.handsFree);
          releaseMicStreamAndRestoreAudio(true);
          if (!silentOnFailure) showToast('Failed to initialize recording');
        }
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

    // If iOS forcibly interrupts the mic (screen lock / incoming call / Siri), preserve audio cleanly
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (state.micState === 'recording' && state.mediaStream === stream) {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            abortMicOnBackground();
          } else {
            stopMicAndTranscribe(false);
          }
        }
      };
    });

    state.micStarting = false;
    document.body.classList.remove('mic-starting');
    state.recSeconds = 0;
    state.recStartedAt = Date.now();
    setRecTimersFromSeconds(0);
    applyAppMicLock('recording');

    clearInterval(state.recInterval);
    state.recInterval = null;

    try {
      const isMp4Rec = /mp4|m4a|aac/i.test(state.recordedMimeType || mimeType || '');
      if (isMp4Rec) {
        try {
          recorder.start();
        } catch (_mp4Err) {
          recorder.start(250);
        }
      } else {
        recorder.start(250);
      }
    } catch (_) {
      clearInterval(state.recInterval);
      state.recInterval = null;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      if (!silentOnFailure) showToast('Failed to start recording');
      return false;
    }

    if (!state.handsFree) {
      setRecStatusText('Starting…');
      startRecWave(stream, {
        chimeGuardMs: REC_CHIME_GUARD_MS,
        readyFallbackMs: REC_READY_FALLBACK_MS,
        onReady: () => {
          if (state.handsFree || state.micState !== 'recording' || state.mediaStream !== stream) return;
          state.recSeconds = 0;
          state.recStartedAt = Date.now();
          setRecTimersFromSeconds(0);
          if (micStatusHint) micStatusHint.textContent = 'Recording…';
          if (recDeckText) recDeckText.textContent = 'Recording';
          clearInterval(state.recInterval);
          state.recInterval = setInterval(() => {
            state.recSeconds += 1;
            setRecTimersFromSeconds(state.recSeconds);
          }, 1000);
          playOpenChimeLive(stream);
        }
      });
    } else {
      state.recInterval = setInterval(() => {
        state.recSeconds += 1;
        setRecTimersFromSeconds(state.recSeconds);
      }, 1000);
    }

    bus.emit('stt:started', { stream });
    return true;
  }

  async function stopMicAndTranscribe(autoSend = false, opts = null) {
    if (state.micState !== 'recording') return;
    const fromUser = Boolean(opts && opts.fromUser);
    if (fromUser && typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (typeof lockAudioControls === 'function') lockAudioControls();

    const myToken = ++sttSessionToken;
    clearInterval(state.recInterval);
    state.recInterval = null;

    const shouldAutoSend = Boolean(autoSend);
    state.autoSendAfterTranscribe = shouldAutoSend;

    const recorder = state.mediaRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));

    // Pause UI polling immediately, but keep AudioContext alive until MediaRecorder finishes flushing
    pauseRecWavePolling();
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
    let activeUploadBlob = null;
    let activeUploadExt = '.wav';

    try {
      // Snapshot lossless PCM tap right as recording ends (before AudioContext teardown)
      const harvestedPcmSegments = pcmCaptureSegments.slice();
      const harvestedPcmDurSec = pcmCaptureDurationSec;
      detachPcmTap();
      pcmCaptureSegments = [];
      pcmCaptureDurationSec = 0;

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

      // Recorder is now stopped: detach it, play close chime immediately on the still-open channel, then release hardware mic
      if (state.mediaRecorder === recorder) {
        state.mediaRecorder = null;
      }
      if (recorder) {
        try { recorder.ondataavailable = null; } catch (_) {}
        try { recorder.onstop = null; } catch (_) {}
        try { recorder.onerror = null; } catch (_) {}
      }
      const playCloseNow = Boolean(recMicWasOpenForChime && myToken === sttSessionToken);
      recMicWasOpenForChime = false;
      releaseMicAfterCloseChime({
        playChime: playCloseNow,
        restoreSession: true,
        emitRecorderStopped: true
      });

      if (myToken !== sttSessionToken) {
        state.recordedChunks = [];
        return;
      }

      const mimeType = state.recordedMimeType || (state.recordedChunks[0] && state.recordedChunks[0].type) || 'audio/mp4';
      const rawRecorderBlob = new Blob(state.recordedChunks, { type: mimeType });
      state.recordedChunks = [];

      const pcmCoversRecording = harvestedPcmSegments.length > 0 && (
        elapsedSec < 1.5 || harvestedPcmDurSec >= elapsedSec * 0.50
      );

      let uploadBlob = null;
      let uploadExt = '.wav';
      let captureSource = 'raw';
      let measuredPeakDb = -96;

      if (pcmCoversRecording) {
        const pcmRes = buildConditionedWavFromSegments(harvestedPcmSegments);
        if (pcmRes && pcmRes.blob && !pcmRes.silent) {
          uploadBlob = pcmRes.blob;
          uploadExt = '.wav';
          captureSource = 'pcm';
          measuredPeakDb = pcmRes.peakDb;
        } else if (pcmRes && pcmRes.silent && (!rawRecorderBlob || rawRecorderBlob.size < 256)) {
          emptyTranscript = true;
          showToast('No speech recognized');
          return;
        }
      }

      if (!uploadBlob && rawRecorderBlob && rawRecorderBlob.size >= 256) {
        const decodedSegs = await decodeAudioBlobToSegments(rawRecorderBlob);
        if (decodedSegs) {
          const decRes = buildConditionedWavFromSegments(decodedSegs);
          if (decRes && decRes.blob && !decRes.silent) {
            uploadBlob = decRes.blob;
            uploadExt = '.wav';
            captureSource = 'decoded';
            measuredPeakDb = decRes.peakDb;
          } else if (decRes && decRes.silent) {
            emptyTranscript = true;
            showToast('No speech recognized');
            return;
          }
        }
        if (!uploadBlob) {
          uploadBlob = rawRecorderBlob;
          uploadExt = getFileExtForAudioMime(mimeType);
          captureSource = 'raw';
        }
      }

      if (!uploadBlob || uploadBlob.size < 256) {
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

      const sttId = (endpoint && typeof endpoint.model === 'string' && endpoint.model.trim())
        ? endpoint.model.trim()
        : state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || null;
      activeUploadBlob = uploadBlob;
      activeUploadExt = uploadExt;
      inflightSttBackup = { blob: uploadBlob, ext: uploadExt, elapsedSec };

      bus.emit('memory:pressure', { preserveCurrent: false, aggressive: true });

      const fetchResult = await fetchSttWithRetry(endpoint, uploadBlob, uploadExt, sttId, myToken);
      if (!fetchResult || fetchResult.canceled || myToken !== sttSessionToken) {
        wasCanceled = true;
        return;
      }

      const rawTextFromApi = String(fetchResult.rawTranscript || '').trim();
      let transcript = filterSttHallucinations(sanitizeTextForLlmHistory(rawTextFromApi));

      const estCost = (endpoint.isOpenRouter && sttMeta && sttMeta.usdPerMin)
        ? (elapsedSec / 60) * sttMeta.usdPerMin
        : 0;
      recordUsageEntry({
        type: 'stt',
        modelId: sttId,
        modelLabel: sttMeta ? sttMeta.name : (endpoint.providerLabel ? `${endpoint.providerLabel}: ${sttId}` : sttId),
        seconds: elapsedSec,
        cost: estCost,
        isFree: !endpoint.isOpenRouter || !(sttMeta && sttMeta.usdPerMin)
      });
      bus.emit('usage:added');

      if (!transcript) {
        emptyTranscript = true;
        if (typeof logError === 'function' && measuredPeakDb > -36) {
          const reason = rawTextFromApi ? `filtered="${rawTextFromApi.slice(0, 80)}"` : 'empty API response';
          logError('STT', `No speech recognized (${reason})`, `model=${sttId} src=${captureSource} dur=${elapsedSec}s size=${uploadBlob.size}B peak=${measuredPeakDb.toFixed(1)}dB`);
        }
        showToast('No speech recognized');
        return;
      }

      // Strictly append transcript to the very end of the input field
      appendedToInput = appendTranscriptToInput(transcript);
      activeUploadBlob = null;
      inflightSttBackup = null;
      if (appendedToInput && pendingSttJob) {
        clearPendingSttJob();
      }
      if (appendedToInput && shouldAutoSend) {
        snapshotBeforeSend = chatInput.value;
        readyForAutoSend = true;
      }
    } catch (err) {
      hadError = true;
      if (!deferredMicReleaseActive && hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
      if (myToken === sttSessionToken) {
        const canSaveBlob = Boolean(activeUploadBlob && activeUploadBlob.size >= 256);
        const wasHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const isRecoverable = Boolean(
          canSaveBlob && (
            wasHidden ||
            (err && (err.isTransientNetwork || err.name === 'AbortError' || err.name === 'NetworkError')) ||
            (typeof navigator !== 'undefined' && navigator.onLine === false)
          )
        );
        if (isRecoverable) {
          savePendingSttJob(activeUploadBlob, activeUploadExt, elapsedSec, {
            reason: wasHidden ? 'background' : 'error'
          });
          showToast(wasHidden ? 'Recording saved — tap to transcribe' : 'Network error — voice saved for retry');
        } else {
          showToast(err && err.message ? err.message : 'Transcription error');
        }
      }
    } finally {
      if (myToken === sttSessionToken) {
        inflightSttBackup = null;
        state.autoSendAfterTranscribe = false;
        if (!deferredMicReleaseActive && hasDirtyMicResources()) releaseMicStreamAndRestoreAudio(true);
        applyAppMicLock('idle');
        if (shouldPrimeAutoTts && !readyForAutoSend && APP.tts) {
          if (deferredMicReleaseActive) {
            deferredReleaseClearIdleTts = true;
          } else {
            if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
            if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
          }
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
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (snapshotBeforeSend && chatInput.value !== snapshotBeforeSend) {
          chatInput.value = snapshotBeforeSend;
          chatInput.dataset.jumpCaretEnd = '1';
          persistComposerDraftImmediate(chatInput.value);
        }
        if (APP.ui) {
          APP.ui.updateComposerLayout();
          APP.ui.syncSendButton();
        }
        scrollComposerToEnd();
        showToast('Offline — message kept in input');
        bus.emit('stt:autosend_end', { started: false });
        if (shouldPrimeAutoTts && APP.tts) {
          if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
          if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
        }
        return;
      }

      const beforeSendSeq = Number(state.userSendSeq) || 0;
      const beforeChat = typeof getActiveChat === 'function' ? getActiveChat() : null;
      const beforeChatId = beforeChat ? beforeChat.id : state.activeChatId;
      const beforeMsgs = beforeChat && Array.isArray(beforeChat.messages) ? beforeChat.messages : [];
      const beforeCount = beforeMsgs.length;
      const beforeLastId = beforeCount > 0 && beforeMsgs[beforeCount - 1] ? beforeMsgs[beforeCount - 1].id : '';
      const expectedTrim = snapshotBeforeSend.trim();

      const restoreInputIfNotInChat = () => {
        if (!expectedTrim) return;
        // If handleSendOrStop() committed the message to chat, chat.js owns recovery; never resurrect sent text
        if ((Number(state.userSendSeq) || 0) > beforeSendSeq) return;
        const afterChat =
          (Array.isArray(state.chats) ? state.chats.find((c) => c && c.id === beforeChatId) : null) ||
          (typeof getActiveChat === 'function' ? getActiveChat() : null);
        const afterMsgs = afterChat && Array.isArray(afterChat.messages) ? afterChat.messages : [];
        const appearedInChat = Boolean(
          afterMsgs.length > beforeCount ||
          afterMsgs.some((m) => m && m.role === 'user' && m.id !== beforeLastId && String(m.text || '').trim() === expectedTrim)
        );
        if (!appearedInChat && !chatInput.value.trim()) {
          chatInput.value = snapshotBeforeSend;
          chatInput.dataset.jumpCaretEnd = '1';
          persistComposerDraftImmediate(chatInput.value);
          if (APP.ui) {
            APP.ui.updateComposerLayout();
            APP.ui.syncSendButton();
          }
          scrollComposerToEnd();
        }
      };

      try {
        await APP.chat.sendOrStop();
      } catch (_) {
        restoreInputIfNotInChat();
      } finally {
        restoreInputIfNotInChat();
        bus.emit('stt:autosend_end', { started: Boolean(state.generatingMsgId || state.ttsPlayingMsgId) });
        if (shouldPrimeAutoTts && !state.generatingMsgId && !state.ttsPlayingMsgId && APP.tts) {
          if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
          if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
        }
      }
    }
  }

  async function retryPendingSttJob(opts = null) {
    const silentOffline = Boolean(opts && opts.silentOffline);
    if (pendingSttRetrying || !pendingSttJob || !pendingSttJob.blob || pendingSttJob.blob.size < 256) return false;
    if (state.micState !== 'idle' || state.micStarting) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (!silentOffline) showToast('Still offline — voice recording stays saved');
      syncPendingSttBar();
      return false;
    }

    const endpoint = buildSttEndpoint();
    if (endpoint.error) {
      if (!silentOffline) showToast(endpoint.error);
      return false;
    }

    const job = pendingSttJob;
    const myToken = ++sttSessionToken;
    pendingSttRetrying = true;
    state.autoSendAfterTranscribe = false;
    syncPendingSttBar();
    applyAppMicLock('transcribing');

    let ok = false;
    try {
      const sttId = (endpoint && typeof endpoint.model === 'string' && endpoint.model.trim())
        ? endpoint.model.trim()
        : state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || null;
      const uploadBlob = job.blob;
      const uploadExt = job.ext || '.m4a';
      const fetchResult = await fetchSttWithRetry(endpoint, uploadBlob, uploadExt, sttId, myToken);
      if (!fetchResult || fetchResult.canceled || myToken !== sttSessionToken) {
        return false;
      }

      const transcript = filterSttHallucinations(sanitizeTextForLlmHistory(fetchResult.rawTranscript || ''));
      const estCost = (endpoint.isOpenRouter && sttMeta && sttMeta.usdPerMin)
        ? ((job.elapsedSec || 1) / 60) * sttMeta.usdPerMin
        : 0;
      recordUsageEntry({
        type: 'stt',
        modelId: sttId,
        modelLabel: sttMeta ? sttMeta.name : (endpoint.providerLabel ? `${endpoint.providerLabel}: ${sttId}` : sttId),
        seconds: job.elapsedSec || 1,
        cost: estCost,
        isFree: !endpoint.isOpenRouter || !(sttMeta && sttMeta.usdPerMin)
      });
      bus.emit('usage:added');

      clearPendingSttJob();
      if (!transcript) {
        showToast('No speech recognized');
        return false;
      }

      appendTranscriptToInput(transcript);
      ok = true;
      showToast('Voice transcribed');
      return true;
    } catch (err) {
      if (myToken === sttSessionToken) {
        if (!silentOffline) {
          showToast(err && err.message ? err.message : 'Retry failed — voice stays saved');
        }
      }
      return false;
    } finally {
      pendingSttRetrying = false;
      if (myToken === sttSessionToken) {
        state.autoSendAfterTranscribe = false;
        applyAppMicLock('idle');
        if (APP.ui) {
          APP.ui.updateComposerLayout();
          APP.ui.syncSendButton();
          APP.ui.updateScrollBottomBtn();
        }
        if (ok) scrollComposerToEnd();
      }
      syncPendingSttBar();
    }
  }

  window.addEventListener('online', () => {
    syncPendingSttBar();
    if (
      pendingSttJob &&
      pendingSttJob.reason !== 'background' &&
      !pendingSttRetrying &&
      state.micState === 'idle' &&
      !state.micStarting &&
      !state.handsFree
    ) {
      retryPendingSttJob({ silentOffline: true });
    }
  });

  window.addEventListener('offline', () => {
    syncPendingSttBar();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      syncPendingSttBar();
    }
  });

  micBtn.addEventListener('click', () => {
    if (state.handsFree || state.micStarting || state.micState === 'transcribing') return;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (state.micState === 'recording') {
      stopMicAndTranscribe(false, { fromUser: true });
    } else {
      startMicRecording();
    }
  });

  if (recStopBtn) {
    recStopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.handsFree || state.micState !== 'recording') return;
      if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      stopMicAndTranscribe(false, { fromUser: true });
    });
  }

  if (recSendBtn) {
    recSendBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.handsFree || state.micState !== 'recording') return;
      if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
      try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      stopMicAndTranscribe(true, { fromUser: true });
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
      if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
      cancelMicRecording({ fromUser: true });
    });
  }

  APP.stt = {
    start: startMicRecording,
    stop: stopMicAndTranscribe,
    cancel: cancelMicRecording,
    retryPending: retryPendingSttJob,
    hasPendingAudio: () => Boolean(pendingSttJob && pendingSttJob.blob),
    abortOnBackground: abortMicOnBackground,
    releaseStreams: releaseMicStreamAndRestoreAudio,
    hasActiveStreams: () => activeMicStreams.size > 0,
    getActiveStream: () => state.mediaStream,
    attachPcmTap,
    detachPcmTap,
    primeChimeSync: primeRecChimeSync,
    playOpenChimeLive,
    isHeadsetStream: isHeadsetMicStream,
    applyMicLock: applyAppMicLock
  };
})(window.APP = window.APP || {});
/* hands-free */
