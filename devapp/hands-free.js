(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { appShell, chatInput, sendBtn, micBtn, autoTtsBtn, tier2Row, personaDockBtn, ttsScrubBar, scrubPlayBtn } = dom;
  const {
    clampHandsFreePauseSec, clampMicSensitivity, normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton,
    getHandsFreeButtonLabel, escapeHtml, isEditableTarget, setAudioSessionType,
    lockAudioControls, isAudioControlLocked
  } = core;

  const overlayEl = document.getElementById('handsFreeOverlay');
  const ringBtnEl = document.getElementById('handsFreeRingBtn');
  const statusTextEl = document.getElementById('hfStatusText');
  const subTextEl = document.getElementById('hfSubText');
  const handsFreeBtnEl = document.getElementById('handsFreeBtn');
  const micCancelPillEl = document.getElementById('micCancelPill');
  const recDeckEl = document.getElementById('recDeck');

  const HF_IDLE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes of silence -> Tap to start
  const VAD_POLL_MS = 40;
  const VAD_HFP_RAMP_GUARD_MS = 140;
  const VAD_CAL_NORMAL_MS = 150;
  const VAD_CAL_POST_TTS_MS = 190;
  const POST_TTS_RESTART_DELAY_MS = 650;
  const EMPTY_STT_RESTART_DELAY_MS = 650;
  const PRE_MIC_CHIME_SETTLE_MS = 265;
  const TTS_INTERRUPT_SETTLE_MS = 480;
  const VAD_ZERO_REBUILD_TICKS = 45; // ~1.8 s grace window for BT HFP eSCO ramp-in
  const VAD_SPEECH_CONFIRM_MS = 120;
  const VAD_RESUME_SPEECH_MS = 80;
  const VAD_RESUME_VOICED_MIN_MS = 40;
  const COUNTDOWN_COMMIT_GRACE_MS = 220;
  const COUNTDOWN_HOLD_EXTEND_MS = 420;
  const COUNTDOWN_MAX_HOLD_MS = 900;
  const VAD_SILENCE_BEFORE_COUNTDOWN_MS = 750;
  const VAD_FLOOR_MIN_DB = -78;
  const VAD_FLOOR_MAX_DB = -16;
  const VAD_SPEECH_MIN_DB = -66.0;
  const VAD_CONTINUE_MIN_DB = -68.0;
  const VAD_RESUME_MIN_DB = -65.0;
  const VAD_VOICE_RATIO_MIN = 0.15;
  const VAD_CONT_RATIO_MIN = 0.11;
  const VAD_HARMONIC_MIN = 0.38;
  const VAD_HARMONIC_STRONG = 0.52;
  const VAD_SFM_MAX = 0.50;
  const VAD_SFM_STRONG_MAX = 0.35;
  const VAD_IMPULSE_CREST_DB = 14.5;
  const VAD_MIN_VOICED_FOR_COUNTDOWN_MS = 100;
  const VAD_SHORT_STAT_FRAMES = 18; // ~0.72 s short window for step-change noise (engine/AC)
  const VAD_MIN_STAT_FRAMES = 55; // ~2.2 s sliding Minimum-Statistics window at 40 ms
  const VAD_UNVOICED_FRAMES = 28; // ~1.1 s fresh non-speech background tracker
  const VAD_UNVOICED_MAX_AGE_MS = 2200;
  const VAD_DRONE_ABSORB_MS = 520; // fast absorb for steady AC/road/engine noise
  const VAD_TONAL_DRONE_ABSORB_MS = 1350; // guard held vowels while still absorbing tonal motors/fans
  const VAD_SPEC_BAND_EDGES = [320, 500, 800, 1250, 1900, 2600, 3400];
  const WAVE_BAR_COUNT = 28;

  // C^2-continuous runner spinner physics (zero midpoint/wrap hitch)
  const RUNNER_CYCLE_SEC = 1.48;
  const RUNNER_STEP_RAD = Math.PI * 1.45;
  const RUNNER_BASE_OMEGA = Math.PI * 0.92;
  const RUNNER_MIN_ARC = 0.48;

  // Default light sky-blue neon palette for AI speaking ring & live wave graph
  const AI_SKY_NEON = Object.freeze({
    r: 184,
    g: 236,
    b: 255,
    color: '#B8ECFF',
    barActive: '#dff6ff',
    barIdle: 'rgba(184, 236, 255, 0.38)',
    baseline: 'rgba(184, 236, 255, 0.22)',
    glow1: 'rgba(184, 236, 255, 0.85)',
    glow2: 'rgba(184, 236, 255, 0.42)'
  });

  let activeAiPalette = AI_SKY_NEON;

  function buildAiRingPalette(rawHex) {
    const clean = (core && typeof core.normalizeHexColor === 'function')
      ? core.normalizeHexColor(rawHex)
      : (typeof rawHex === 'string' && /^#?[0-9a-f]{6}$/i.test(rawHex.trim())
        ? '#' + rawHex.trim().replace(/^#/, '').toUpperCase()
        : '');
    if (!clean || clean === AI_SKY_NEON.color) return AI_SKY_NEON;
    const r = parseInt(clean.slice(1, 3), 16);
    const g = parseInt(clean.slice(3, 5), 16);
    const b = parseInt(clean.slice(5, 7), 16);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return AI_SKY_NEON;
    const br = Math.min(255, Math.round(r + (255 - r) * 0.35));
    const bg = Math.min(255, Math.round(g + (255 - g) * 0.35));
    const bb = Math.min(255, Math.round(b + (255 - b) * 0.35));
    return Object.freeze({
      r,
      g,
      b,
      color: clean,
      barActive: `rgb(${br}, ${bg}, ${bb})`,
      barIdle: `rgba(${r}, ${g}, ${b}, 0.38)`,
      baseline: `rgba(${r}, ${g}, ${b}, 0.22)`,
      glow1: `rgba(${r}, ${g}, ${b}, 0.85)`,
      glow2: `rgba(${r}, ${g}, ${b}, 0.42)`
    });
  }

  let phase = 'idle'; // 'idle' | 'starting' | 'listening' | 'countdown' | 'transcribing' | 'thinking' | 'generating' | 'speaking'
  let savedAutoTts = false;
  let idleTimeoutId = null;
  let countdownStartTs = 0;
  let countdownDurationMs = 4000;
  let countdownFrac = 0;
  let countdownHoldUntilTs = 0;
  let pendingResumeMicOnForeground = false;
  let pendingAutoSendTransition = false;
  let postTtsRestartTimer = null;
  let emptySttRestartTimer = null;
  let lastMediaActionTs = 0;
  let fgResumeTimer = null;
  let startingSinceTs = 0;
  let lastTtsEndOrStopAt = 0;
  let hfMicStartToken = 0;
  let audioHoldPending = false;
  let topActionPillEl = null;
  let bottomActionPillEl = null;
  let lastTopPillSig = '';
  let lastBottomPillSig = '';
  let suppressRingClickUntil = 0;

  const HF_SWIPE_LOCK_PX = 18;
  const HF_SWIPE_TRIGGER_PX = 112;
  const HF_SWIPE_MIN_DURATION_MS = 85;
  const HF_SWIPE_MAX_VISUAL_PX = 58;
  const HF_HEADSET_MINI_SVG = '<svg class="hf-pill-headset" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 13v-1.8a7.5 7.5 0 0 1 15 0V13"></path><rect x="3" y="12" width="3.4" height="5.4" rx="1.6"></rect><rect x="17.6" y="12" width="3.4" height="5.4" rx="1.6"></rect><path d="M19.3 17.4v.6a2.8 2.8 0 0 1-2.8 2.8h-2.8"></path><circle cx="12.5" cy="20.8" r="1.05" fill="currentColor" stroke="none"></circle></svg>';
  const HF_SWIPE_CHEV_UP_SVG = '<svg class="hf-pill-chev is-up" viewBox="0 0 24 24" aria-hidden="true"><polyline points="5 15 12 8 19 15"></polyline></svg>';
  const HF_SWIPE_CHEV_DOWN_SVG = '<svg class="hf-pill-chev is-down" viewBox="0 0 24 24" aria-hidden="true"><polyline points="5 9 12 16 19 9"></polyline></svg>';

  function canSwipeDownForPhase(p = phase) {
    return (
      p === 'listening' ||
      p === 'countdown' ||
      p === 'thinking' ||
      p === 'generating' ||
      p === 'speaking' ||
      p === 'audio_paused'
    );
  }

  function formatSecondaryHeadsetHint() {
    const prim = normalizeHandsFreeButton(state.handsFreeButton);
    const sec = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, prim);
    if (!sec || sec === 'off') return '';
    if (typeof getHandsFreeButtonLabel === 'function') {
      return getHandsFreeButtonLabel(sec, 'Double tap');
    }
    if (sec === 'single_tap') return 'Single tap';
    if (sec === 'double_tap') return 'Double tap';
    if (sec === 'triple_tap') return 'Triple tap';
    if (sec.startsWith('key:')) return `Key: ${sec.slice(4)}`;
    return 'Double tap';
  }

  // Passive voice-band SNR VAD state (MediaStreamSource -> AnalyserNode -> zero-gain sink; HPF runs in pure JS)
  let vadCtx = null;
  let vadSource = null;
  let vadAnalyser = null;
  let vadSinkGain = null;
  let vadFloatBuf = null;
  let vadByteBuf = null;
  let vadFreqFloatBuf = null;
  let vadDecBuf = null;
  let vadDecCumSq = null;
  let vadDecFactor = 4;
  let vadSampleRate = 48000;
  let vadIntervalId = null;
  let vadStartedAt = 0;
  let vadIsPostTts = false;
  let vadChimeGuardMs = 0;
  let vadWarmupMs = VAD_HFP_RAMP_GUARD_MS + VAD_CAL_NORMAL_MS;
  let vadWarmupDbs = [];
  let vadNoiseFloorDb = -64;
  let vadFloorSeeded = false;
  let vadPreSpeechPeakDb = -120;
  let vadPreSpeechHighMs = 0;
  let vadSteadyMeanDb = -64;
  let vadSteadyModMs = 0;
  let vadPrevBandDb = null;
  const vadCurBandDb = new Float32Array(VAD_SPEC_BAND_EDGES.length - 1);
  let vadShortDbs = [];
  let vadRecentDbs = [];
  let vadUnvoicedDbs = [];
  let vadUnvoicedTs = [];
  const vadSortScratch = new Float32Array(VAD_MIN_STAT_FRAMES);

  function computeArrayPercentile(arr, frac) {
    const n = Math.min(arr.length, vadSortScratch.length);
    if (n <= 0) return -64;
    for (let i = 0; i < n; i++) vadSortScratch[i] = arr[i];
    const slice = vadSortScratch.subarray(0, n);
    slice.sort();
    return slice[Math.min(n - 1, Math.max(0, Math.floor(n * frac)))];
  }
  let vadDisplayCeilingDb = -38;
  let vadVisDb = -78;
  let vadHasDetectedSpeech = false;
  let vadHasAnyAudioEnergy = false;
  let vadVoiceAccumMs = 0;
  let vadVoicedHarmonicMs = 0;
  let vadSpeechFluxMs = 0;
  let vadAnyEnergyAccumMs = 0;
  let vadSilenceAccumMs = 0;
  let vadResumeAccumMs = 0;
  let vadResumeVoicedMs = 0;
  let vadResumeFluxMs = 0;
  let vadZeroTicks = 0;
  let vadRebuiltOnce = false;
  let vadRunning = false;
  let vadLiveVoiceActive = false;
  let vadLiveSnrDb = 0;
  let pendingPostTtsVad = false;

  // Scrolling live dBFS history for user microphone graph
  const vadWaveHistory = new Array(WAVE_BAR_COUNT);
  function resetWaveHistory() {
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      vadWaveHistory[i] = { db: -84, active: false };
    }
    vadLiveVoiceActive = false;
    vadLiveSnrDb = 0;
    vadVisDb = -78;
    vadDisplayCeilingDb = vadNoiseFloorDb + 19;
  }
  resetWaveHistory();

  // Scrolling live amplitude history for AI TTS playback graph (same 28-bar / 25 Hz cadence as user graph)
  const aiWaveHistory = new Float32Array(WAVE_BAR_COUNT);
  let aiWaveSampleAccMs = 0;
  let aiWaveWindowPeak = 0;
  function resetAiWaveHistory() {
    aiWaveHistory.fill(0);
    aiWaveSampleAccMs = 0;
    aiWaveWindowPeak = 0;
  }

  // Zero-DOM-thrash Retina Canvas HUD state (styles injected ONCE, geometry cached outside rAF)
  let hudStylesInjected = false;
  let hudCanvas = null;
  let micScrimEl = null;
  let hudCtx = null;
  let hudRafId = null;
  let hudBtnSize = 0;
  let hudLastCssSize = 0;
  let hudLastDpr = 0;
  let hudLastFrameMs = 0;
  let hudLastPaintMs = 0;
  let hudIdleSettled = false;
  let domControlsLocked = false;
  const HUD_MIN_FRAME_MS = 18;
  let hudResizeObserver = null;
  let hudFontsPrimed = false;

  function primeHudFonts() {
    if (hudFontsPrimed) return;
    hudFontsPrimed = true;
    try {
      if (typeof document !== 'undefined' && document.fonts && typeof document.fonts.load === 'function') {
        document.fonts.load('500 18px "Google Sans"').catch(() => {});
        document.fonts.load('600 14px "Google Sans"').catch(() => {});
        if (document.fonts.ready && typeof document.fonts.ready.then === 'function') {
          document.fonts.ready.then(() => {
            if (state.handsFree) refreshHudCanvasGeometry();
          }).catch(() => {});
        }
      }
    } catch (_) {}
  }

  const ringAnim = {
    whiteAlpha: 0,    // 0 = unified slate track, 1 = glowing white
    whiteSpan: 1,     // 0..1 angular coverage of the white arc (wipes away CCW)
    runnerAlpha: 0,   // 0..1 visibility of the smooth runner arc
    runnerTime: 0,    // continuous clock for runner arc
    aiAlpha: 0,       // 0..1 light sky-blue neon bloom during speaking
    aiPulse: 0,       // 0..1 smoothed real-time TTS audio amplitude
    userPulse: 0      // 0..1 smoothed real-time mic voice amplitude
  };

  function resetRingAnimForEnter() {
    ringAnim.whiteAlpha = 0;
    ringAnim.whiteSpan = 1;
    ringAnim.runnerAlpha = 0;
    ringAnim.runnerTime = 0;
    ringAnim.aiAlpha = 0;
    ringAnim.aiPulse = 0;
    ringAnim.userPulse = 0;
    hudLastFrameMs = 0;
    resetAiWaveHistory();
  }

  /* =========================================================================
     PRE-SYNTHESIZED PCM16 WAV CHIMES (DEDICATED <audio>, ZERO WEBAUDIO SINK)
     Avoids WebAudio destination contention with MediaRecorder / CoreAudio on iOS.
     ========================================================================= */
  let chimeAudio = null;
  let chimeSilentUrl = '';
  let chimeOpenUrl = '';
  let chimeCloseUrl = '';
  let chimeUnlocked = false;
  let lastOpenChimedStream = null;
  let micWasOpenForChime = false;
  let pendingCloseChime = false;
  let closeChimeFallbackTimer = null;
  let closeChimeSettleTimer = null;
  let hfChimeSeq = 0;
  let lastHfChimeKind = '';
  let lastHfChimeAt = 0;

  // Dedicated subtle warm mic-open ambient bed (audible in a moving car on BT HFP so user knows mic is live)
  let micAmbientAudio = null;
  let micAmbientUrl = '';
  let micAmbientUnlocked = false;
  let micAmbientStartTimer = null;

  function encodeSamplesToWavDataUrl(samples, sampleRate) {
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

  function encodeSamplesToWavBlobUrl(samples, sampleRate) {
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
      return encodeSamplesToWavDataUrl(samples, sampleRate);
    }
  }

  function synthChimeBlobUrl(notes, totalSec, targetRms = 0.265, peakCap = 0.68) {
    const sr = 24000;
    const n = Math.max(240, Math.round(sr * totalSec));
    const buf = new Float32Array(n);
    const attN = Math.max(1, Math.round(0.018 * sr));
    const relN = Math.max(1, Math.round(0.048 * sr));

    for (let k = 0; k < notes.length; k++) {
      const { freq, start, dur, gain, h2, h3, tau } = notes[k];
      const i0 = Math.max(0, Math.round(start * sr));
      const i1 = Math.min(n, Math.round((start + dur) * sr));
      for (let i = i0; i < i1; i++) {
        const idx = i - i0;
        const t = idx / sr;
        const att = idx < attN ? 0.5 * (1 - Math.cos(Math.PI * (idx / attN))) : 1;
        const rem = i1 - 1 - i;
        const rel = rem < relN ? 0.5 * (1 - Math.cos(Math.PI * (rem / relN))) : 1;
        const e1 = Math.exp(-t / tau);
        const e2 = Math.exp(-t / (tau * 0.34));
        const e3 = Math.exp(-t / (tau * 0.18));
        const s =
          Math.sin(2 * Math.PI * freq * t) * e1 +
          h2 * Math.sin(2 * Math.PI * freq * 2 * t) * e2 +
          h3 * Math.sin(2 * Math.PI * freq * 3 * t) * e3;
        buf[i] += gain * att * rel * s;
      }
    }

    // Silky 2400 Hz 1-pole LPF keeps higher glass-bell clarity without sharp eardrum bite
    const lpB = 1 - Math.exp((-2 * Math.PI * 2400) / sr);
    let lpY = 0;
    for (let i = 0; i < n; i++) {
      lpY += lpB * (buf[i] - lpY);
      buf[i] = lpY;
    }

    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-6) {
      let sumSq = 0;
      let activeCnt = 0;
      const thresh = peak * 0.05;
      for (let i = 0; i < n; i++) {
        const v = buf[i];
        if (Math.abs(v) > thresh) {
          sumSq += v * v;
          activeCnt += 1;
        }
      }
      const activeRms = activeCnt > 0 ? Math.sqrt(sumSq / activeCnt) : peak;
      const scale = targetRms / Math.max(activeRms, 1e-6);
      const knee = peakCap * 0.82;
      const headroom = Math.max(0.05, peakCap - knee);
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
    // Add sub-audible -68 dBFS wake-up carrier across lead-in so BT A2DP DAC engages before note 1 attacks
    const wakeN = Math.min(n, Math.round(0.045 * sr));
    const wakeStep = (2 * Math.PI * 32) / sr;
    for (let i = 0; i < wakeN; i++) {
      buf[i] += Math.sin(i * wakeStep) * 0.0004;
    }
    return encodeSamplesToWavBlobUrl(buf, sr);
  }

  const EXPLICIT_HEADSET_MIC_RE = /\b(?:airpods|earpods|beats|buds|headset|headphone|earphone|earbud|hands[- ]?free|hfp|sco|bluetooth|carplay|bose|sony|jbl|sennheiser|jabra|shokz|marshall|soundcore|nothing\s+ear|freebuds|гарнитур\S*|наушник\S*)\b/i;
  const BUILT_IN_MIC_RE = /\b(?:iphone|ipad|ipod|macbook|imac|built[- ]?in|internal|microphone\s+array|array\s+mic|speakerphone|handset|earpiece|realtek|default|communications|встроенн\S*|внутренн\S*|системн\S*)\b/i;
  const GENERIC_MIC_LABEL_RE = /^(?:microphone|mic|audio\s*input|микрофон)(?:\s*\d+)?$/i;

  // Strictly fail-closed: returns true ONLY when an active external / Bluetooth headset mic is confirmed (never on phone speaker)
  function isHeadsetMicStream(stream) {
    if (!stream || typeof stream.getAudioTracks !== 'function') return false;
    const tracks = stream.getAudioTracks();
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

  function createMicAmbientWavUrl() {
    const sr = 16000;
    const durSec = 3.0;
    const n = Math.round(sr * durSec);
    const raw = new Float32Array(n);
    // Deterministic LCG white noise -> smooth natural headset open-mic air (zero tonal hum)
    let seed = 0x51A7F3C9;
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[i] = (seed / 2147483648) - 1.0;
    }
    // 2-pass circular wideband air shaping (220 Hz HPF + gentle 1-pole 2800 Hz LPF) -> seamless natural HFP open-mic air
    const hpA = Math.exp((-2 * Math.PI * 220) / sr);
    const hpG = 0.5 * (1 + hpA);
    const lpB = 1 - Math.exp((-2 * Math.PI * 2800) / sr);
    let hpX = 0;
    let hpY = 0;
    let lp1 = 0;
    const out = new Float32Array(n);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const x = raw[i];
        hpY = hpA * hpY + hpG * (x - hpX);
        hpX = x;
        lp1 += lpB * (hpY - lp1);
        if (pass === 1) out[i] = lp1;
      }
    }
    let outSq = 0;
    for (let i = 0; i < n; i++) outSq += out[i] * out[i];
    const targetRms = 0.048; // ~-26.4 dBFS: clearly audible over car road noise on BT HFP, ~11 dB below TTS speech
    const scale = targetRms / (Math.sqrt(outSq / n) || 1e-6);
    for (let i = 0; i < n; i++) {
      out[i] = Math.max(-0.24, Math.min(0.24, out[i] * scale));
    }

    const dataSize = n * 2;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(wavBuf);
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
    v.setUint32(24, sr, true);
    v.setUint32(28, sr * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, 'data');
    v.setUint32(40, dataSize, true);
    for (let i = 0; i < n; i++) {
      const s = out[i];
      v.setInt16(44 + i * 2, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    }
    try {
      return URL.createObjectURL(new Blob([wavBuf], { type: 'audio/wav' }));
    } catch (_) {
      return encodeSamplesToWavDataUrl(out, sr);
    }
  }

  function ensureChimeAssets() {
    if (!chimeSilentUrl) {
      chimeSilentUrl = encodeSamplesToWavDataUrl(new Float32Array(240), 8000);
    }
    if (!chimeOpenUrl) {
      // Airy soft glass-celesta ascending bloom (G5 -> C6, 295 ms w/ 45 ms BT A2DP lead-in): brighter pitch, zero harsh attack
      chimeOpenUrl = synthChimeBlobUrl([
        { freq: 783.99, start: 0.045, dur: 0.135, gain: 0.86, h2: 0.045, h3: 0.004, tau: 0.110 },
        { freq: 1046.50, start: 0.116, dur: 0.174, gain: 1.00, h2: 0.040, h3: 0.004, tau: 0.128 }
      ], 0.295, 0.265, 0.68);
    }
    if (!chimeCloseUrl) {
      // Airy soft glass-celesta descending tuck (A5 -> E5, 295 ms w/ 45 ms BT A2DP lead-in): matched to open chime
      chimeCloseUrl = synthChimeBlobUrl([
        { freq: 880.00, start: 0.045, dur: 0.130, gain: 0.88, h2: 0.045, h3: 0.004, tau: 0.102 },
        { freq: 659.25, start: 0.112, dur: 0.178, gain: 1.00, h2: 0.045, h3: 0.004, tau: 0.130 }
      ], 0.295, 0.265, 0.68);
    }
    if (!chimeAudio) {
      chimeAudio = new Audio();
      chimeAudio.playsInline = true;
      chimeAudio.setAttribute('playsinline', '');
      chimeAudio.preload = 'auto';
    }
    if (!micAmbientAudio) {
      micAmbientAudio = new Audio();
      micAmbientAudio.playsInline = true;
      micAmbientAudio.setAttribute('playsinline', '');
      micAmbientAudio.preload = 'auto';
      micAmbientAudio.loop = true;
    }
  }

  // Bless dedicated chimeAudio + micAmbientAudio synchronously inside user tap so post-TTS chimes & mic ambient always work on iOS
  function primeMicAmbientAudioSync() {
    if (micAmbientUnlocked && micAmbientAudio) return;
    try {
      ensureChimeAssets();
      if (!micAmbientAudio) return;
      micAmbientAudio.loop = false;
      micAmbientAudio.volume = 1.0;
      micAmbientAudio.src = chimeSilentUrl;
      const p = micAmbientAudio.play();
      const finishPrime = () => {
        micAmbientUnlocked = true;
        if (!state.handsFree || state.micState !== 'recording') {
          try { if (!micAmbientAudio.paused) micAmbientAudio.pause(); } catch (_) {}
        }
      };
      if (p && typeof p.then === 'function') {
        p.then(finishPrime).catch(() => {});
      } else {
        finishPrime();
      }
    } catch (_) {}
  }

  function primeChimeAudioSync() {
    primeMicAmbientAudioSync();
    if (chimeUnlocked && chimeAudio) return;
    try {
      ensureChimeAssets();
      if (!chimeAudio) return;
      chimeAudio.loop = false;
      chimeAudio.volume = 1.0;
      chimeAudio.src = chimeSilentUrl;
      const p = chimeAudio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => { chimeUnlocked = true; }).catch(() => {});
      } else {
        chimeUnlocked = true;
      }
    } catch (_) {}
  }

  function stopMicAmbient() {
    if (micAmbientStartTimer) {
      clearTimeout(micAmbientStartTimer);
      micAmbientStartTimer = null;
    }
    if (!micAmbientAudio) return;
    try {
      if (!micAmbientAudio.paused) micAmbientAudio.pause();
    } catch (_) {}
  }

  function scheduleMicAmbientStart(delayMs = 90, streamHint = null) {
    stopMicAmbient();
    if (!state.handsFree || state.micState !== 'recording') return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const initStream = streamHint || getLiveMicStream();
    if (!isHeadsetMicStream(initStream)) return;
    micAmbientStartTimer = setTimeout(() => {
      micAmbientStartTimer = null;
      if (!state.handsFree || state.micState !== 'recording') return;
      if (phase !== 'listening' && phase !== 'countdown') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const liveStream = streamHint || getLiveMicStream();
      if (!isHeadsetMicStream(liveStream)) return;
      try {
        ensureChimeAssets();
        if (!micAmbientUrl) {
          micAmbientUrl = createMicAmbientWavUrl();
        }
        if (!micAmbientAudio || !micAmbientUrl) return;
        micAmbientAudio.loop = true;
        micAmbientAudio.volume = 1.0;
        if (micAmbientAudio.src !== micAmbientUrl) {
          micAmbientAudio.src = micAmbientUrl;
        }
        const p = micAmbientAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => { micAmbientUnlocked = true; }).catch(() => {});
        } else {
          micAmbientUnlocked = true;
        }
      } catch (_) {}
    }, delayMs);
  }

  function clearPendingCloseChime() {
    pendingCloseChime = false;
    if (closeChimeFallbackTimer) {
      clearTimeout(closeChimeFallbackTimer);
      closeChimeFallbackTimer = null;
    }
    if (closeChimeSettleTimer) {
      clearTimeout(closeChimeSettleTimer);
      closeChimeSettleTimer = null;
    }
  }

  function stopHandsFreeChime(restoreSession = false) {
    clearPendingCloseChime();
    hfChimeSeq += 1;
    if (APP.tts && typeof APP.tts.stopUiChime === 'function') {
      APP.tts.stopUiChime(Boolean(restoreSession));
    }
    if (chimeAudio) {
      chimeAudio.onplaying = null;
      chimeAudio.onended = null;
      chimeAudio.onerror = null;
      try {
        if (!chimeAudio.paused) chimeAudio.pause();
      } catch (_) {}
    }
  }

  function playHandsFreeChime(kind, opts = null) {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return Promise.resolve(false);
    }
    ensureChimeAssets();
    const targetUrl = kind === 'open' ? chimeOpenUrl : chimeCloseUrl;
    if (!targetUrl) return Promise.resolve(false);

    const nowMs = Date.now();
    if (lastHfChimeKind === kind && (nowMs - lastHfChimeAt) < 450) {
      return Promise.resolve(true);
    }
    lastHfChimeKind = kind;
    lastHfChimeAt = nowMs;

    const mySeq = ++hfChimeSeq;
    const o = opts && typeof opts === 'object' ? opts : {};
    const timeoutMs = Math.max(320, Math.min(1500, Number(o.timeoutMs) || 1050));
    const tailMs = Math.max(0, Math.min(200, Number(o.tailMs) || 65));
    const restoreSession = o.restoreSession !== false;

    const isStillValid = () => {
      if (mySeq !== hfChimeSeq) return false;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
      if (state.ttsPlayingMsgId && !state.ttsPaused) return false;
      if (kind === 'open' && (!state.handsFree || state.micState !== 'idle' || state.micStarting)) return false;
      if (kind === 'close' && (state.micState === 'recording' || state.micStarting)) return false;
      return true;
    };

    if (chimeAudio && !chimeAudio.paused) {
      try { chimeAudio.pause(); } catch (_) {}
    }

    const playOnFallbackAudio = () => new Promise((resolve) => {
      if (!chimeAudio || !isStillValid()) {
        resolve(false);
        return;
      }
      let settled = false;
      let timer = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        chimeAudio.onplaying = null;
        chimeAudio.onended = null;
        chimeAudio.onerror = null;
        resolve(Boolean(ok));
      };
      try {
        if (typeof setAudioSessionType === 'function') setAudioSessionType('playback');
        if (!chimeAudio.paused) chimeAudio.pause();
        chimeAudio.loop = false;
        chimeAudio.volume = 1.0;
        chimeAudio.onplaying = () => {
          if (settled || mySeq !== hfChimeSeq) return;
          const durMs = (Number.isFinite(chimeAudio.duration) && chimeAudio.duration > 0)
            ? Math.round(chimeAudio.duration * 1000)
            : 320;
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => finish(true), Math.max(480, durMs + tailMs + 220));
        };
        chimeAudio.onended = () => {
          if (mySeq !== hfChimeSeq) {
            finish(false);
            return;
          }
          if (tailMs > 0) {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => finish(true), tailMs);
          } else {
            finish(true);
          }
        };
        chimeAudio.onerror = () => finish(false);
        if (chimeAudio.src !== targetUrl) {
          chimeAudio.src = targetUrl;
        }
        try { chimeAudio.currentTime = 0; } catch (_) {}
        timer = setTimeout(() => finish(true), timeoutMs);
        const p = chimeAudio.play();
        if (p && typeof p.then === 'function') {
          p.then(() => { chimeUnlocked = true; }).catch(() => finish(false));
        } else {
          chimeUnlocked = true;
        }
      } catch (_) {
        finish(false);
      }
    });

    if (!state.ttsPlayingMsgId && APP.tts && typeof APP.tts.playUiChime === 'function') {
      return APP.tts.playUiChime(targetUrl, { timeoutMs, tailMs, restoreSession }).then((ok) => {
        if (ok) return true;
        if (!isStillValid()) return false;
        return playOnFallbackAudio();
      });
    }

    // Fallback when ttsAudio holds a paused TTS chunk
    return playOnFallbackAudio();
  }

  function flushPendingCloseChime(settleMs = 0) {
    if (!pendingCloseChime) return;
    pendingCloseChime = false;
    if (closeChimeFallbackTimer) {
      clearTimeout(closeChimeFallbackTimer);
      closeChimeFallbackTimer = null;
    }
    const fire = () => {
      closeChimeSettleTimer = null;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (state.micState === 'recording' || state.micStarting) return;
      if (state.ttsPlayingMsgId && !state.ttsPaused) return;
      playHandsFreeChime('close', { timeoutMs: 1050, tailMs: 60, restoreSession: true });
    };
    if (settleMs > 0) {
      if (closeChimeSettleTimer) clearTimeout(closeChimeSettleTimer);
      closeChimeSettleTimer = setTimeout(fire, settleMs);
    } else {
      fire();
    }
  }

  // Defer close chime until stt:audio_restored so CoreAudio mic teardown never ducks or clips playback
  function playCloseChimeOnce(opts = null) {
    if (!micWasOpenForChime) return;
    micWasOpenForChime = false;
    if (opts && opts.immediate) {
      clearPendingCloseChime();
      playHandsFreeChime('close');
      return;
    }
    clearPendingCloseChime();
    pendingCloseChime = true;
    closeChimeFallbackTimer = setTimeout(() => {
      closeChimeFallbackTimer = null;
      flushPendingCloseChime(0);
    }, 1500);
  }

  /* =========================================================================
     SELF-CONTAINED HUD STYLES & RETINA CANVAS SETUP (INJECTED STRICTLY ONCE)
     ========================================================================= */
  function injectDynamicHudStyles() {
    if (hudStylesInjected && document.getElementById('hfDynamicHudStyles')) return;
    let style = document.getElementById('hfDynamicHudStyles');
    if (!style) {
      style = document.createElement('style');
      style.id = 'hfDynamicHudStyles';
      document.head.appendChild(style);
    }
    style.textContent = `
      #handsFreeOverlay {
        background: transparent !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      #handsFreeOverlay::before,
      #handsFreeOverlay::after {
        display: none !important;
        content: none !important;
      }
      #handsFreeOverlay > :not(#handsFreeRingBtn):not(.hf-action-pill),
      #handsFreeOverlay #handsFreeRingBtn > :not(#hfRingCanvas) {
        display: none !important;
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      #handsFreeOverlay #handsFreeRingBtn {
        --hf-ring-size: min(calc(100vw - 44px), 316px, calc(100dvh - var(--hf-dock-clearance, 217px) - var(--hf-top-clearance, 108px) - 176px));
        --hf-swipe-y: 0px;
        --hf-swipe-scale: 1;
        position: relative !important;
        z-index: 2 !important;
        width: var(--hf-ring-size) !important;
        height: var(--hf-ring-size) !important;
        aspect-ratio: 1 / 1 !important;
        flex: 0 0 auto !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        overflow: visible !important;
        background: transparent !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        opacity: 1 !important;
        pointer-events: auto !important;
        touch-action: none !important;
        transform: translate3d(0, var(--hf-swipe-y, 0px), 0) scale(var(--hf-swipe-scale, 1)) !important;
        -webkit-transform: translate3d(0, var(--hf-swipe-y, 0px), 0) scale(var(--hf-swipe-scale, 1)) !important;
        transition: transform 0.36s cubic-bezier(0.22, 1.28, 0.36, 1) !important;
      }
      #handsFreeOverlay #handsFreeRingBtn.is-hf-swiping {
        transition: none !important;
      }
      #handsFreeOverlay #handsFreeRingBtn:active:not(.is-hf-swiping) {
        transform: translate3d(0, 0, 0) scale(0.965) !important;
        -webkit-transform: translate3d(0, 0, 0) scale(0.965) !important;
        transition: transform 0.12s ease !important;
      }
      #handsFreeOverlay .hf-action-pill {
        position: absolute !important;
        left: 50% !important;
        z-index: 3 !important;
        display: inline-flex !important;
        flex-direction: row !important;
        align-items: center !important;
        justify-content: center !important;
        min-width: 0 !important;
        max-width: calc(100% - 20px) !important;
        padding: 8px 16px !important;
        border-radius: 9999px !important;
        background: var(--cs-chat-bg, var(--bg, #000000)) !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        text-align: center !important;
        white-space: nowrap !important;
        pointer-events: none !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        opacity: 1 !important;
        transform: translate3d(-50%, -50%, 0) scale(1) !important;
        -webkit-transform: translate3d(-50%, -50%, 0) scale(1) !important;
        transition: opacity 0.18s ease, transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), background-color 0.16s ease !important;
      }
      #handsFreeOverlay .hf-action-pill.is-hidden {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: translate3d(-50%, -50%, 0) scale(0.94) !important;
        -webkit-transform: translate3d(-50%, -50%, 0) scale(0.94) !important;
      }
      #handsFreeOverlay .hf-action-pill.is-armed {
        background: color-mix(in srgb, var(--cs-chat-bg, var(--bg, #000000)) 88%, #ffffff) !important;
        transform: translate3d(-50%, -50%, 0) scale(1.04) !important;
        -webkit-transform: translate3d(-50%, -50%, 0) scale(1.04) !important;
      }
      html.cs-chat-light #handsFreeOverlay .hf-action-pill.is-armed {
        background: color-mix(in srgb, var(--cs-chat-bg, var(--bg, #000000)) 92%, #000000) !important;
      }
      #handsFreeOverlay .hf-action-pill .hf-pill-sub {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 6px !important;
        max-width: 100% !important;
        font-family: var(--font-sans) !important;
        font-size: 14px !important;
        font-weight: 500 !important;
        line-height: 1.24 !important;
        letter-spacing: -0.008em !important;
        color: rgba(204, 212, 232, 0.72) !important;
        overflow: visible !important;
      }
      html.cs-chat-light #handsFreeOverlay .hf-action-pill .hf-pill-sub {
        color: rgba(20, 21, 25, 0.72) !important;
      }
      #handsFreeOverlay .hf-action-pill.is-armed .hf-pill-sub {
        color: rgba(226, 232, 248, 0.90) !important;
      }
      html.cs-chat-light #handsFreeOverlay .hf-action-pill.is-armed .hf-pill-sub {
        color: rgba(20, 21, 25, 0.90) !important;
      }
      #handsFreeOverlay .hf-action-pill .hf-pill-sub-text {
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        min-width: 0 !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
      }
      #handsFreeOverlay .hf-action-pill .hf-pill-hs-inline {
        display: inline-flex !important;
        align-items: center !important;
        gap: 2.5px !important;
        flex-shrink: 0 !important;
      }
      #handsFreeOverlay .hf-action-pill .hf-pill-chev {
        width: 18px !important;
        height: 18px !important;
        flex-shrink: 0 !important;
        fill: none !important;
        stroke: currentColor !important;
        stroke-width: 2.55 !important;
        stroke-linecap: round !important;
        stroke-linejoin: round !important;
        color: rgba(218, 224, 240, 0.86) !important;
        display: block !important;
      }
      html.cs-chat-light #handsFreeOverlay .hf-action-pill .hf-pill-chev {
        color: rgba(20, 21, 25, 0.84) !important;
      }
      #handsFreeOverlay .hf-action-pill.is-armed .hf-pill-chev {
        color: rgba(238, 242, 255, 0.96) !important;
      }
      #handsFreeOverlay .hf-action-pill .hf-pill-headset {
        width: 14.5px !important;
        height: 14.5px !important;
        flex-shrink: 0 !important;
        stroke: currentColor !important;
        fill: none !important;
        stroke-width: 1.85 !important;
        stroke-linecap: round !important;
        stroke-linejoin: round !important;
        opacity: 0.9 !important;
      }
      #handsFreeOverlay #hfRingCanvas {
        position: absolute;
        left: -36px;
        top: -36px;
        width: calc(100% + 72px);
        height: calc(100% + 72px);
        pointer-events: none;
        display: block !important;
        z-index: 2 !important;
        transform: translate3d(0, 0, 0);
        -webkit-transform: translate3d(0, 0, 0);
      }
      body.hands-free-active #micCancelPill,
      body.hands-free-active #recDeck {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }

      /* Fullscreen dense dark lock scrim covering the screen, strictly under #handsFreeOverlay */
      #hfMicScrim {
        position: absolute;
        inset: 0;
        z-index: 44;
        background: rgba(4, 5, 10, 0.88);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        touch-action: none;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        transition:
          opacity 0.18s ease,
          visibility 0s linear 0.18s;
      }
      body.hands-free-active #hfMicScrim {
        z-index: 52 !important;
        opacity: 1;
        visibility: visible;
        pointer-events: auto !important;
        transition:
          opacity 0.18s ease,
          visibility 0s linear 0s;
      }
      html.cs-chat-light body.hands-free-active #hfMicScrim {
        background: rgba(4, 5, 10, 0.95);
      }

      /* Lift ring and swipe pills strictly above #hfMicScrim (52) & lifted custom pill (53) */
      body.hands-free-active #handsFreeOverlay {
        z-index: 54 !important;
        pointer-events: none !important;
      }
      body.hands-free-active #handsFreeRingBtn {
        pointer-events: auto !important;
      }

      /* Default: lock all non-allowed controls; release #bottomDock stacking so open pill or collapsed scrub bar can lift above #hfMicScrim (52) */
      body.hands-free-active #bottomDock,
      body.hands-free-active #bottomDock *,
      body.hands-free-active #topHeader,
      body.hands-free-active #topHeader *,
      body.hands-free-active #chatFeed,
      body.hands-free-active #chatFeed * {
        pointer-events: none !important;
      }
      body.hands-free-active #bottomDock {
        z-index: auto !important;
      }
      body.hands-free-active #bottomDock::before,
      body.hands-free-active #bottomDock::after {
        z-index: 49 !important;
      }
      body.hands-free-active #bottomDock .scroll-bottom-btn,
      body.hands-free-active #bottomDock .composer-capsule {
        z-index: 50 !important;
      }

      /* Collapsed pill in Hands-Free: side buttons remain tinted beneath #hfMicScrim (50 < 52), ONLY #ttsScrubBar lifts to 53 (Play stays locked) */
      body.hands-free-active:not(.hf-lift-pill) #tier2Row {
        z-index: auto !important;
        isolation: auto !important;
        transform: none !important;
        -webkit-transform: none !important;
        pointer-events: none !important;
      }
      body.hands-free-active:not(.hf-lift-pill) #tier2Row .t2-pill-shell {
        z-index: 49 !important;
      }
      body.hands-free-active:not(.hf-lift-pill) #tier2Row .t2-agent-pair,
      body.hands-free-active:not(.hf-lift-pill) #tier2Row .t2-modes-pair {
        position: relative !important;
        z-index: 50 !important;
      }
      body.hands-free-active:not(.hf-lift-pill) #ttsScrubBar {
        position: relative !important;
        z-index: 53 !important;
        pointer-events: auto !important;
        touch-action: none !important;
      }
      body.hands-free-active:not(.hf-lift-pill) #scrubPlayBtn {
        pointer-events: none !important;
        color: color-mix(in srgb, var(--dock-pill-icon-bright, #e6e6e6) 56%, #080808) !important;
      }
      body.hands-free-active:not(.hf-lift-pill) #scrubPlayBtn svg {
        opacity: 1 !important;
        filter: none !important;
      }

      /* Open pill in Hands-Free (BOTH with and without custom background): lift #tier2Row above #hfMicScrim (53 > 52) */
      body.hands-free-active.hf-lift-pill #tier2Row {
        z-index: 53 !important;
        pointer-events: none !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row * {
        pointer-events: none !important;
      }
      body.hands-free-active.hf-lift-pill #handsFreeBtn {
        pointer-events: auto !important;
        cursor: pointer !important;
      }
      body.hands-free-active.hf-lift-pill #ttsScrubBar {
        pointer-events: auto !important;
        touch-action: none !important;
      }
      body.hands-free-active.hf-lift-pill #scrubPlayBtn {
        pointer-events: none !important;
      }

      /* Open pill disabled icon outlines: 100% opaque bg-polarity muted formulas (light outline on dark bg, dark outline on light bg; zero SVG alpha overlap, zero drop-shadow) */
      body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #personaDockBtn:not(.has-avatar),
      body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #audioDockBtn,
      body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #autoTtsBtn,
      body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #scrubPlayBtn {
        color: color-mix(in srgb, var(--dock-pill-icon-bright, #e6e6e6) 56%, var(--dock-pill-base, #181818)) !important;
      }
      html.cs-pill-light body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #personaDockBtn:not(.has-avatar),
      html.cs-pill-light body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #audioDockBtn,
      html.cs-pill-light body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #autoTtsBtn,
      html.cs-pill-light body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #scrubPlayBtn {
        color: color-mix(in srgb, #181a20 54%, var(--dock-pill-base, #e8e8e8)) !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #autoTtsBtn.is-active {
        background-color: rgba(255, 255, 255, 0.06) !important;
      }
      html.cs-pill-light body.hands-free-active.hf-lift-pill #tier2Row:not(.has-custom-bg) #autoTtsBtn.is-active {
        background-color: rgba(0, 0, 0, 0.06) !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg:not(.is-light-bg) #personaDockBtn:not(.has-avatar),
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg:not(.is-light-bg) #audioDockBtn,
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg:not(.is-light-bg) #autoTtsBtn,
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg:not(.is-light-bg) #scrubPlayBtn {
        color: color-mix(in srgb, var(--dock-pill-icon-bright, #e6e6e6) 68%, var(--dock-pill-solid-bg, #181818)) !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg.is-light-bg #personaDockBtn:not(.has-avatar),
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg.is-light-bg #audioDockBtn,
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg.is-light-bg #autoTtsBtn,
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg.is-light-bg #scrubPlayBtn {
        color: color-mix(in srgb, #181a20 58%, #e6e7eb) !important;
      }
      body.hands-free-active.hf-lift-pill #personaDockBtn:not(.has-avatar) svg,
      body.hands-free-active.hf-lift-pill #audioDockBtn .t2-audio-icon-stage,
      body.hands-free-active.hf-lift-pill #autoTtsBtn svg,
      body.hands-free-active.hf-lift-pill #scrubPlayBtn svg {
        opacity: 1 !important;
        filter: none !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg:not(.is-light-bg) #autoTtsBtn.is-active {
        background-color: rgba(255, 255, 255, 0.09) !important;
      }
      body.hands-free-active.hf-lift-pill #tier2Row.has-custom-bg.is-light-bg #autoTtsBtn.is-active {
        background-color: rgba(0, 0, 0, 0.08) !important;
      }
    `;
    hudStylesInjected = true;
  }

  let suppressGhostClickUntil = 0;

  function ensureActionPills() {
    if (!overlayEl) return;
    if (!topActionPillEl || !topActionPillEl.isConnected) {
      topActionPillEl = document.getElementById('hfTopPill');
      if (!topActionPillEl) {
        topActionPillEl = document.createElement('div');
        topActionPillEl.id = 'hfTopPill';
        topActionPillEl.className = 'hf-action-pill hf-action-pill-top';
        topActionPillEl.setAttribute('aria-hidden', 'true');
        overlayEl.appendChild(topActionPillEl);
      }
    }
    if (!bottomActionPillEl || !bottomActionPillEl.isConnected) {
      bottomActionPillEl = document.getElementById('hfBottomPill');
      if (!bottomActionPillEl) {
        bottomActionPillEl = document.createElement('div');
        bottomActionPillEl.id = 'hfBottomPill';
        bottomActionPillEl.className = 'hf-action-pill hf-action-pill-bottom is-hidden';
        bottomActionPillEl.setAttribute('aria-hidden', 'true');
        overlayEl.appendChild(bottomActionPillEl);
      }
    }
    syncActionPillsUI();
  }

  function positionActionPills() {
    if (!overlayEl || !ringBtnEl || !topActionPillEl || !bottomActionPillEl) return;
    const ovRect = overlayEl.getBoundingClientRect();
    if (!ovRect || ovRect.height <= 0) return;

    const cs = window.getComputedStyle(overlayEl);
    const padTop = parseFloat(cs.paddingTop) || 64;
    const padBot = parseFloat(cs.paddingBottom) || 209;
    const ringH = ringBtnEl.offsetHeight || hudBtnSize || 280;
    if (ringH < 40) return;

    // Exact fixed bounds between top and bottom borders of chat (ignoring Tier-2 pill collapsed state)
    const chatTopLocal = padTop;
    const chatBotLocal = Math.max(chatTopLocal + ringH, ovRect.height - padBot);
    const chatCenterY = (chatTopLocal + chatBotLocal) * 0.5;
    const ringTopLocal = chatCenterY - ringH * 0.5;
    const ringBotLocal = chatCenterY + ringH * 0.5;

    const availAbove = Math.max(0, ringTopLocal - chatTopLocal);
    const availBelow = Math.max(0, chatBotLocal - ringBotLocal);

    const topPillH = topActionPillEl.offsetHeight || 36;
    const botPillH = bottomActionPillEl.offsetHeight || 36;
    const halfPill = Math.max(topPillH, botPillH) * 0.5;
    const minDist = halfPill + 10;
    const idealDist = Math.min(availAbove, availBelow) * 0.5;
    const maxDistTop = Math.max(minDist, availAbove - halfPill - 4);
    const maxDistBot = Math.max(minDist, availBelow - halfPill - 4);
    const dist = Math.max(minDist, Math.min(idealDist, maxDistTop, maxDistBot));

    const topY = Math.round(ringTopLocal - dist);
    const botY = Math.round(ringBotLocal + dist);

    topActionPillEl.style.top = `${topY}px`;
    bottomActionPillEl.style.top = `${botY}px`;
  }

  function syncActionPillsUI() {
    if (!topActionPillEl || !bottomActionPillEl) return;

    const isAiAudioActive = phase === 'speaking' || phase === 'audio_paused';

    const topSig = state.handsFree ? 'exit' : 'off';
    if (topSig !== lastTopPillSig) {
      lastTopPillSig = topSig;
      topActionPillEl.innerHTML = `<span class="hf-pill-sub">${HF_SWIPE_CHEV_UP_SVG}<span class="hf-pill-sub-text">Swipe up to exit</span></span>`;
    }
    topActionPillEl.classList.remove('is-ai-speaking');
    topActionPillEl.classList.toggle('is-hidden', !state.handsFree);
    topActionPillEl.setAttribute('aria-hidden', 'true');

    const isRecordingPhase = phase === 'listening' || phase === 'countdown';
    const showBottom = Boolean(state.handsFree && canSwipeDownForPhase(phase));
    const actionVerb = isRecordingPhase ? 'send' : (isAiAudioActive ? 'interrupt' : 'cancel');
    const hsHint = formatSecondaryHeadsetHint();
    const botSig = showBottom ? `${actionVerb}|${hsHint}` : 'hidden';

    if (showBottom) {
      if (botSig !== lastBottomPillSig) {
        lastBottomPillSig = botSig;
        const safeHint = hsHint
          ? (typeof escapeHtml === 'function' ? escapeHtml(hsHint) : hsHint)
          : '';
        const subContent = safeHint
          ? `<span class="hf-pill-sub-text"><span>Swipe down or</span><span class="hf-pill-hs-inline">${HF_HEADSET_MINI_SVG}<span>${safeHint}</span></span><span>to ${actionVerb}</span></span>`
          : `<span class="hf-pill-sub-text"><span>Swipe down to ${actionVerb}</span></span>`;
        bottomActionPillEl.innerHTML = `<span class="hf-pill-sub">${HF_SWIPE_CHEV_DOWN_SVG}${subContent}</span>`;
      }
    } else {
      lastBottomPillSig = 'hidden';
    }
    bottomActionPillEl.classList.remove('is-ai-speaking');
    bottomActionPillEl.classList.toggle('is-hidden', !showBottom);
    bottomActionPillEl.setAttribute('aria-hidden', 'true');
    if (state.handsFree) {
      positionActionPills();
    }
  }

  function resetRingSwipeVisuals() {
    if (ringBtnEl) {
      ringBtnEl.classList.remove('is-hf-swiping');
      ringBtnEl.style.setProperty('--hf-swipe-y', '0px');
      ringBtnEl.style.setProperty('--hf-swipe-scale', '1');
    }
    if (topActionPillEl) topActionPillEl.classList.remove('is-armed');
    if (bottomActionPillEl) bottomActionPillEl.classList.remove('is-armed');
  }

  function ensureMicScrim() {
    if (micScrimEl && micScrimEl.isConnected) return micScrimEl;
    const host = appShell || (overlayEl && overlayEl.parentElement) || document.body;
    if (!host) return null;
    micScrimEl = document.getElementById('hfMicScrim');
    if (!micScrimEl) {
      micScrimEl = document.createElement('div');
      micScrimEl.id = 'hfMicScrim';
      micScrimEl.setAttribute('aria-hidden', 'true');

      let scrimDownOnHfBtn = false;
      let scrimScrubPtrId = null;
      const isPointInHandsFreeBtn = (x, y) => {
        if (!handsFreeBtnEl) return false;
        const r = handsFreeBtnEl.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      };
      const isPointInScrubBar = (x, y) => {
        if (!ttsScrubBar) return false;
        const r = ttsScrubBar.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      };
      const swallowEvent = (e) => {
        if (!state.handsFree) return;
        e.preventDefault();
        e.stopPropagation();
      };
      micScrimEl.addEventListener('pointerdown', (e) => {
        if (!state.handsFree) return;
        scrimDownOnHfBtn = isPointInHandsFreeBtn(e.clientX, e.clientY);
        scrimScrubPtrId = null;
        if (
          !scrimDownOnHfBtn &&
          isPointInScrubBar(e.clientX, e.clientY) &&
          APP.tts &&
          typeof APP.tts.beginExternalScrub === 'function' &&
          APP.tts.beginExternalScrub(e.pointerId, e.clientX, micScrimEl)
        ) {
          scrimScrubPtrId = e.pointerId;
        }
        e.preventDefault();
        e.stopPropagation();
      });
      micScrimEl.addEventListener('pointermove', (e) => {
        if (!state.handsFree) return;
        if (scrimScrubPtrId !== null && e.pointerId === scrimScrubPtrId && APP.tts && typeof APP.tts.moveExternalScrub === 'function') {
          APP.tts.moveExternalScrub(e.pointerId, e.clientX);
        }
        e.preventDefault();
        e.stopPropagation();
      });
      micScrimEl.addEventListener('pointerup', (e) => {
        if (!state.handsFree) return;
        if (scrimScrubPtrId !== null && e.pointerId === scrimScrubPtrId) {
          scrimScrubPtrId = null;
          if (APP.tts && typeof APP.tts.endExternalScrub === 'function') {
            APP.tts.endExternalScrub(e.pointerId, e.clientX, true);
          }
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const shouldExit = scrimDownOnHfBtn && isPointInHandsFreeBtn(e.clientX, e.clientY);
        scrimDownOnHfBtn = false;
        e.preventDefault();
        e.stopPropagation();
        if (shouldExit) {
          suppressGhostClickUntil = Date.now() + 420;
          exitHandsFree();
        }
      });
      micScrimEl.addEventListener('pointercancel', (e) => {
        scrimDownOnHfBtn = false;
        if (scrimScrubPtrId !== null && (!e || e.pointerId === scrimScrubPtrId)) {
          const pid = scrimScrubPtrId;
          scrimScrubPtrId = null;
          if (APP.tts && typeof APP.tts.endExternalScrub === 'function') {
            APP.tts.endExternalScrub(pid, 0, false);
          }
        }
      });
      micScrimEl.addEventListener('mousedown', swallowEvent);
      micScrimEl.addEventListener('click', swallowEvent);
      micScrimEl.addEventListener('touchmove', swallowEvent, { passive: false });
      micScrimEl.addEventListener('wheel', swallowEvent, { passive: false });

      if (overlayEl && overlayEl.parentElement === host) {
        host.insertBefore(micScrimEl, overlayEl);
      } else {
        host.appendChild(micScrimEl);
      }
    }
    return micScrimEl;
  }

  function refreshHudCanvasGeometry() {
    if (!ringBtnEl || !hudCanvas) return;
    const measured = Math.round(Math.min(ringBtnEl.clientWidth || 0, ringBtnEl.clientHeight || 0));
    if (measured < 40) return;
    hudBtnSize = measured;
    const bleed = 36;
    const cssSize = hudBtnSize + bleed * 2;
    // Cap DPR at 2 so 3x iPhones stay locked at native 60/120fps without huge 1128x1128 textures
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cssSize !== hudLastCssSize || dpr !== hudLastDpr) {
      hudLastCssSize = cssSize;
      hudLastDpr = dpr;
      hudCanvas.width = Math.round(cssSize * dpr);
      hudCanvas.height = Math.round(cssSize * dpr);
      hudIdleSettled = false;
    }
    positionActionPills();
  }

  function ensureHudCanvas() {
    if (!ringBtnEl) return null;
    injectDynamicHudStyles();
    ensureMicScrim();
    ensureActionPills();
    if (!hudCanvas) {
      hudCanvas = document.getElementById('hfRingCanvas');
      if (!hudCanvas) {
        hudCanvas = document.createElement('canvas');
        hudCanvas.id = 'hfRingCanvas';
        hudCanvas.setAttribute('aria-hidden', 'true');
        ringBtnEl.insertBefore(hudCanvas, ringBtnEl.firstChild);
      }
      hudCtx = hudCanvas.getContext('2d');
    }
    primeHudFonts();
    if (!hudResizeObserver && typeof ResizeObserver !== 'undefined' && ringBtnEl) {
      try {
        hudResizeObserver = new ResizeObserver(() => {
          if (state.handsFree) refreshHudCanvasGeometry();
        });
        hudResizeObserver.observe(ringBtnEl);
      } catch (_) {
        hudResizeObserver = null;
      }
    }
    refreshHudCanvasGeometry();
    return hudCtx;
  }

  function easeInOutCubic(x) {
    const t = Math.max(0, Math.min(1, x));
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function smootherstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function approach(cur, target, maxStep) {
    if (cur < target) return Math.min(target, cur + maxStep);
    if (cur > target) return Math.max(target, cur - maxStep);
    return target;
  }

  function getMicSensitivityProfile() {
    const sens = typeof clampMicSensitivity === 'function'
      ? clampMicSensitivity(state.micSensitivity)
      : 50;
    const u = (sens - 50) / 50; // -1 (Headset) .. 0 (Normal) .. +1 (Table/Room)
    return {
      speechMinDb: VAD_SPEECH_MIN_DB - u * 10.0,
      continueMinDb: VAD_CONTINUE_MIN_DB - u * 10.0,
      resumeMinDb: VAD_RESUME_MIN_DB - u * 10.0,
      startSnrDb: 6.8 - u * 3.8,
      contSnrDb: 4.4 - u * 2.2,
      resumeSnrDb: 6.5 - u * 3.5,
      voiceRatioMin: VAD_VOICE_RATIO_MIN - u * 0.045,
      contRatioMin: VAD_CONT_RATIO_MIN - u * 0.03,
      harmonicMin: VAD_HARMONIC_MIN - u * 0.08,
      sfmMax: VAD_SFM_MAX + u * 0.08,
      bandContrastMin: 9.2 - u * 2.0,
      cueContrastMin: 8.0 - u * 1.5,
      cueSnrMin: 7.5 - u * 3.2,
      fluxMidMin: 1.45 - u * 0.30,
      fluxShapeMin: 1.90 - u * 0.35,
      fluxStrongMin: 2.20 - u * 0.40,
      retroSnrMin: 7.2 - u * 3.0
    };
  }

  function getActiveCutoffDb() {
    const sp = getMicSensitivityProfile();
    if (phase === 'countdown') {
      return Math.max(sp.resumeMinDb, vadNoiseFloorDb + sp.resumeSnrDb);
    }
    if (vadHasDetectedSpeech) {
      return Math.max(sp.continueMinDb, vadNoiseFloorDb + sp.contSnrDb);
    }
    const postTtsExtra = (vadIsPostTts && (Date.now() - vadStartedAt) < vadWarmupMs + 800) ? 1.2 : 0;
    return Math.max(sp.speechMinDb, vadNoiseFloorDb + sp.startSnrDb + postTtsExtra);
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawFittedCenterText(ctx, text, cx, cy, maxW, baseSize, weight, color) {
    if (!text) return;
    const fontFamily = '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    let fontSize = baseSize;
    ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
    let measured = ctx.measureText(text).width;
    if (measured > maxW && maxW > 40) {
      fontSize = Math.max(12.5, Math.floor(fontSize * (maxW / measured)));
      ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, cx, cy);
  }

  function isSpinnerPhase(p) {
    return p === 'transcribing' || p === 'thinking' || p === 'generating';
  }

  function boostRingExposure(r, g, b, pulse) {
    const maxC = Math.max(r, g, b, 1);
    const scale = Math.min(255 / maxC, 1.08 + pulse * 0.06);
    const sr = r * scale;
    const sg = g * scale;
    const sb = b * scale;
    const lift = 0.14 + pulse * 0.12;
    return {
      r: Math.min(255, Math.round(sr + (255 - sr) * lift)),
      g: Math.min(255, Math.round(sg + (255 - sg) * lift)),
      b: Math.min(255, Math.round(sb + (255 - sb) * lift))
    };
  }

  function isCountdownCommitReady(nowMs) {
    const baseEnd = countdownStartTs + countdownDurationMs;
    const effectiveEnd = Math.max(baseEnd + COUNTDOWN_COMMIT_GRACE_MS, countdownHoldUntilTs);
    return nowMs >= effectiveEnd;
  }

  // Hot 60/120fps render frame: strictly ZERO DOM style mutations and ZERO layout reads!
  function renderHudCanvasFrame(nowMs) {
    if (!hudCtx || !hudCanvas) return;
    if (hudBtnSize < 40) {
      refreshHudCanvasGeometry();
      if (hudBtnSize < 40) return;
    }

    const ctx = hudCtx;
    const dt = hudLastFrameMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - hudLastFrameMs) * 0.001)) : 0.016;
    hudLastFrameMs = nowMs;

    // Direct 60fps audio-start detector: switch to Speaking on the exact frame chunk 0 becomes audible
    if (
      (phase === 'thinking' || phase === 'generating') &&
      state.ttsPlayingMsgId &&
      !state.ttsPaused &&
      APP.tts &&
      typeof APP.tts.isSpeakingRealAudio === 'function' &&
      APP.tts.isSpeakingRealAudio()
    ) {
      pendingAutoSendTransition = false;
      setPhase('speaking');
    }

    const cssSize = hudLastCssSize;
    const dpr = hudLastDpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize * 0.5;
    const cy = cssSize * 0.5;
    const baseThickness = Math.max(22, Math.round(hudBtnSize * 0.118));
    const outerR = (hudBtnSize * 0.5) - (baseThickness * 0.02);
    const ringThickness = baseThickness;
    const R = outerR - (ringThickness * 0.5);
    const innerR = Math.max(36, R - ringThickness * 0.5);
    const tSec = nowMs * 0.001;

    let remCountdownSec = 0;
    if (phase === 'countdown') {
      const nowWall = Date.now();
      const elapsed = Math.max(0, nowWall - countdownStartTs);
      countdownFrac = countdownDurationMs > 0 ? Math.min(1, elapsed / countdownDurationMs) : 1;
      remCountdownSec = Math.max(0, (countdownDurationMs - elapsed) / 1000);
      const hardExpired = nowWall >= (countdownStartTs + countdownDurationMs + COUNTDOWN_MAX_HOLD_MS + 120);
      if (countdownFrac >= 1 && !vadLiveVoiceActive && ((vadResumeAccumMs <= 0 && isCountdownCommitReady(nowWall)) || hardExpired)) {
        commitAutoSendFromCountdown();
        return;
      }
    }

    // ---------------------------------------------------------------------
    // 0. FLUID CONTINUOUS RING TRANSITIONS + LIVE VOICE / TTS ENVELOPE
    // ---------------------------------------------------------------------
    const wantsSpinner = isSpinnerPhase(phase);
    const wantsAi = phase === 'speaking';
    const wantsAiPaused = phase === 'audio_paused';

    if (phase === 'starting') {
      ringAnim.whiteSpan = approach(ringAnim.whiteSpan, 1, dt * 3.8);
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 0.72, dt * 1.9);
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 4.2);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0, dt * 3.4);
    } else if (phase === 'listening') {
      ringAnim.whiteSpan = approach(ringAnim.whiteSpan, 1, dt * 4.2);
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 1, dt * 2.5);
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 4.5);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0, dt * 3.8);
    } else if (phase === 'countdown') {
      ringAnim.whiteSpan = Math.max(0, Math.min(1, 1 - countdownFrac));
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 1, dt * 4.0);
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 5.0);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0, dt * 4.0);
    } else if (wantsSpinner) {
      if (ringAnim.whiteAlpha > 0.01 && ringAnim.whiteSpan > 0.002) {
        ringAnim.whiteSpan = approach(ringAnim.whiteSpan, 0, dt * 3.0);
        if (ringAnim.whiteSpan <= 0.002) {
          ringAnim.whiteAlpha = 0;
        }
      } else {
        ringAnim.whiteAlpha = 0;
        ringAnim.whiteSpan = 0;
      }

      if (ringAnim.whiteSpan <= 0.28) {
        if (ringAnim.runnerAlpha <= 0.005) {
          ringAnim.runnerTime = 0;
        }
        ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 1, dt * 3.8);
      } else {
        ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 5.0);
      }
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0, dt * 3.6);
    } else if (wantsAi) {
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 0, dt * 4.0);
      if (ringAnim.whiteAlpha <= 0.01) ringAnim.whiteSpan = 1;
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 4.2);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 1, dt * 3.2);
    } else if (wantsAiPaused) {
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 0, dt * 4.0);
      if (ringAnim.whiteAlpha <= 0.01) ringAnim.whiteSpan = 1;
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 4.2);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0.56, dt * 3.6);
    } else {
      ringAnim.whiteAlpha = approach(ringAnim.whiteAlpha, 0, dt * 2.8);
      if (ringAnim.whiteAlpha <= 0.01) ringAnim.whiteSpan = 1;
      ringAnim.runnerAlpha = approach(ringAnim.runnerAlpha, 0, dt * 3.5);
      ringAnim.aiAlpha = approach(ringAnim.aiAlpha, 0, dt * 2.8);
    }

    if (ringAnim.runnerAlpha > 0.005) {
      ringAnim.runnerTime += dt;
    }

    const rawUserPulse = (phase === 'listening' && vadLiveVoiceActive)
      ? Math.max(0.28, Math.min(1, (vadLiveSnrDb - 3) / 17))
      : 0;
    const userRate = rawUserPulse > ringAnim.userPulse ? 16 : 7;
    ringAnim.userPulse += (rawUserPulse - ringAnim.userPulse) * Math.min(1, dt * userRate);

    let rawAiPulse = 0;
    if (wantsAi && APP.tts && typeof APP.tts.getPlaybackLevel === 'function') {
      rawAiPulse = Math.max(0, Math.min(1, Number(APP.tts.getPlaybackLevel()) || 0));
    }
    const aiRate = rawAiPulse > ringAnim.aiPulse ? 18 : 7.5;
    ringAnim.aiPulse += (rawAiPulse - ringAnim.aiPulse) * Math.min(1, dt * aiRate);

    // Push live TTS amplitude into the 28-bar scrolling AI wave graph at exact 25 Hz (40ms) cadence
    if (wantsAi) {
      if (rawAiPulse > aiWaveWindowPeak) aiWaveWindowPeak = rawAiPulse;
      aiWaveSampleAccMs += dt * 1000;
      while (aiWaveSampleAccMs >= VAD_POLL_MS) {
        aiWaveSampleAccMs -= VAD_POLL_MS;
        const barVal = Math.max(0, Math.min(1, aiWaveWindowPeak * 0.65 + ringAnim.aiPulse * 0.35));
        aiWaveWindowPeak = rawAiPulse;
        aiWaveHistory.copyWithin(0, 1);
        aiWaveHistory[WAVE_BAR_COUNT - 1] = barVal;
      }
    }

    // ---------------------------------------------------------------------
    // 1. SEMI-TRANSPARENT DARKENED INNER DISC ONLY (OUTSIDE RING UNTOUCHED)
    // ---------------------------------------------------------------------
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 8, 13, 0.74)';
    ctx.fill();

    // ---------------------------------------------------------------------
    // 2. LAYERED RING RENDERING ON ONE UNIFIED BASE TRACK COLOR (2-PASS LEAN)
    // ---------------------------------------------------------------------
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(154, 162, 182, 0.36)';
    ctx.lineWidth = ringThickness;
    ctx.lineCap = 'butt';
    ctx.stroke();

    // Layer B: White glowing arc (user recording + CCW countdown + wipe-to-runner)
    if (ringAnim.whiteAlpha > 0.005 && ringAnim.whiteSpan > 0.004) {
      const wa = easeInOutCubic(ringAnim.whiteAlpha);
      const span = Math.max(0, Math.min(1, ringAnim.whiteSpan));
      const startA = -Math.PI * 0.5;
      const endA = startA + Math.PI * 2 * span;
      const isFull = span >= 0.997;

      const breath = phase === 'listening' ? (0.5 + 0.5 * Math.sin(tSec * 3.0)) : 0.32;
      const vp = ringAnim.userPulse;
      const dynR = R + vp * 2.2;

      ctx.beginPath();
      if (isFull) ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      else ctx.arc(cx, cy, R, startA, endA, false);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(wa * (0.24 + breath * 0.09)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 12 + vp * 12.8;
      ctx.lineCap = isFull ? 'butt' : 'round';
      ctx.stroke();

      ctx.beginPath();
      if (isFull) ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      else ctx.arc(cx, cy, R, startA, endA, false);
      ctx.strokeStyle = `rgba(255, 255, 255, ${wa.toFixed(3)})`;
      ctx.lineWidth = ringThickness + vp * 2.4;
      ctx.lineCap = isFull ? 'butt' : 'round';
      ctx.stroke();
    }

    // Layer C: C^2-smooth liquid runner arc (transcribing / thinking / generating)
    if (ringAnim.runnerAlpha > 0.005) {
      const ra = easeInOutCubic(ringAnim.runnerAlpha);
      const rt = ringAnim.runnerTime;
      const cycle = Math.floor(rt / RUNNER_CYCLE_SEC);
      const u = (rt / RUNNER_CYCLE_SEC) - cycle;
      const headAdv = smootherstep(0.0, 0.66, u);
      const tailAdv = smootherstep(0.24, 1.0, u);
      const baseAngle = -Math.PI * 0.5 + rt * RUNNER_BASE_OMEGA + cycle * RUNNER_STEP_RAD;
      const arcStart = baseAngle + tailAdv * RUNNER_STEP_RAD;
      const arcEnd = baseAngle + headAdv * RUNNER_STEP_RAD + RUNNER_MIN_ARC;

      ctx.beginPath();
      ctx.arc(cx, cy, R, arcStart, arcEnd);
      ctx.strokeStyle = `rgba(232, 236, 248, ${(ra * 0.16).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 9;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R, arcStart, arcEnd);
      ctx.strokeStyle = `rgba(238, 242, 252, ${(ra * 0.95).toFixed(3)})`;
      ctx.lineWidth = ringThickness;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Layer D: Speaking / Paused AI 2-layer ring in active persona color (default #B8ECFF), lifted exposure, zero inner seam
    if (ringAnim.aiAlpha > 0.005) {
      const aa = easeInOutCubic(ringAnim.aiAlpha);
      const idleBreath = wantsAi ? (0.06 * (0.5 + 0.5 * Math.sin(tSec * 2.8))) : 0;
      const ap = wantsAi ? Math.min(1, ringAnim.aiPulse + idleBreath) : ringAnim.aiPulse;
      const dynR = R + ap * 2.8;
      const litBase = boostRingExposure(activeAiPalette.r, activeAiPalette.g, activeAiPalette.b, 0);
      const lit = boostRingExposure(activeAiPalette.r, activeAiPalette.g, activeAiPalette.b, ap);

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${litBase.r}, ${litBase.g}, ${litBase.b}, ${(aa * 0.22).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 12 + ap * 20.3;
      ctx.lineCap = 'butt';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${lit.r}, ${lit.g}, ${lit.b}, ${aa.toFixed(3)})`;
      ctx.lineWidth = ringThickness + ap * 3.2;
      ctx.lineCap = 'butt';
      ctx.stroke();
    }

    // ---------------------------------------------------------------------
    // 3. INNER STATUS LABEL & LIVE VOICE WAVE (BOTH USER & AI MODEL)
    // ---------------------------------------------------------------------
    const maxTextW = innerR * 1.66;
    const statusSize = Math.min(22.5, Math.max(17.5, innerR * 0.215));
    const hintSize = Math.min(16, Math.max(13, innerR * 0.152));
    const hintColor = 'rgba(204, 212, 232, 0.68)';

    if (phase === 'speaking') {
      // 28-bar scrolling voice graph + "Tap to interrupt" hint below
      const plotW = Math.round(innerR * 1.44);
      const plotH = Math.max(30, Math.round(innerR * 0.44));
      const plotX = cx - plotW * 0.5;
      const plotY = cy - Math.round(plotH * 0.68);
      const plotBottom = plotY + plotH;

      // Subtle hairline baseline
      ctx.beginPath();
      ctx.moveTo(plotX, Math.round(plotBottom) - 0.5);
      ctx.lineTo(plotX + plotW, Math.round(plotBottom) - 0.5);
      ctx.strokeStyle = activeAiPalette.baseline;
      ctx.lineWidth = 1;
      ctx.stroke();

      const step = plotW / WAVE_BAR_COUNT;
      const barW = Math.max(2.0, step * 0.56);
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const val = aiWaveHistory[i] || 0;
        const h = Math.max(2.5, Math.min(plotH, val * plotH));
        const bx = plotX + i * step + (step - barW) * 0.5;
        const by = plotBottom - h;

        ctx.fillStyle = val >= 0.16
          ? activeAiPalette.barActive
          : activeAiPalette.barIdle;
        drawRoundedRectPath(ctx, bx, by, barW, h, barW * 0.5);
        ctx.fill();
      }

      const pauseHintY = plotBottom + Math.max(20, innerR * 0.21);
      drawFittedCenterText(ctx, 'Tap to pause', cx, pauseHintY, innerR * 1.54, hintSize, '500', hintColor);
      return;
    }

    if (phase === 'audio_paused') {
      const labelY = cy - Math.max(11, innerR * 0.115);
      const hintY = cy + Math.max(14, innerR * 0.145);
      drawFittedCenterText(ctx, 'Audio paused', cx, labelY, maxTextW, statusSize, '500', 'rgba(238, 242, 252, 0.94)');
      drawFittedCenterText(ctx, 'Tap to resume', cx, hintY, maxTextW, hintSize, '500', hintColor);
      return;
    }

    if (phase === 'idle') {
      drawFittedCenterText(ctx, 'Tap to start', cx, cy, maxTextW, statusSize, '500', 'rgba(232, 236, 244, 0.92)');
      return;
    }

    if (phase === 'starting') {
      const labelY = cy - Math.max(11, innerR * 0.115);
      const hintY = cy + Math.max(14, innerR * 0.145);
      drawFittedCenterText(ctx, 'Listening', cx, labelY, maxTextW, statusSize, '500', 'rgba(240, 244, 252, 0.92)');
      drawFittedCenterText(ctx, 'Tap to pause', cx, hintY, maxTextW, hintSize, '500', hintColor);
      return;
    }

    if (wantsSpinner) {
      const labelY = cy - Math.max(11, innerR * 0.115);
      const hintY = cy + Math.max(14, innerR * 0.145);
      drawFittedCenterText(ctx, getStatusLabelForPhase(phase), cx, labelY, maxTextW, statusSize, '500', 'rgba(240, 243, 252, 0.95)');
      const spinnerHint = phase === 'transcribing'
        ? 'Tap to cancel'
        : (audioHoldPending ? 'Audio paused · Tap to unpause' : 'Tap to pause audio');
      const spinnerHintColor = (phase !== 'transcribing' && audioHoldPending)
        ? `rgba(${activeAiPalette.r}, ${activeAiPalette.g}, ${activeAiPalette.b}, 0.90)`
        : hintColor;
      drawFittedCenterText(ctx, spinnerHint, cx, hintY, innerR * 1.62, hintSize, '500', spinnerHintColor);
      return;
    }

    // phase === 'listening' || phase === 'countdown'
    const isCountdownWithTimer = phase === 'countdown' && remCountdownSec > 0.05;
    const statusY = isCountdownWithTimer
      ? cy - Math.max(38, innerR * 0.48)
      : cy - Math.max(29, innerR * 0.40);
    const subY = cy - Math.max(10, innerR * 0.16);
    drawFittedCenterText(ctx, 'Listening', cx, statusY, maxTextW, statusSize, '500', 'rgba(248, 250, 255, 0.96)');

    if (isCountdownWithTimer) {
      const timerY = cy - Math.max(20, innerR * 0.25);
      const hintY = cy - Math.max(4, innerR * 0.05);
      const timerSize = Math.min(17, Math.max(13.5, innerR * 0.16));
      drawFittedCenterText(
        ctx,
        `${remCountdownSec.toFixed(1)}s`,
        cx,
        timerY,
        maxTextW,
        timerSize,
        '600',
        'rgba(125, 255, 207, 0.95)'
      );
      drawFittedCenterText(ctx, 'Tap to pause', cx, hintY, maxTextW, hintSize, '500', hintColor);
    } else {
      drawFittedCenterText(ctx, 'Tap to pause', cx, subY, maxTextW, hintSize, '500', hintColor);
    }

    const plotW = Math.round(innerR * 1.44);
    const plotH = isCountdownWithTimer
      ? Math.max(24, Math.round(innerR * 0.36))
      : Math.max(28, Math.round(innerR * 0.42));
    const plotX = cx - plotW * 0.5;
    const plotY = isCountdownWithTimer
      ? cy + Math.max(12, Math.round(innerR * 0.13))
      : cy + Math.max(4, Math.round(innerR * 0.05));
    const plotBottom = plotY + plotH;

    const dispMinDb = Math.max(-84, vadNoiseFloorDb - 2.0);
    const baseCeilDb = Math.min(-10, vadNoiseFloorDb + 17.5);
    vadDisplayCeilingDb = Math.max(baseCeilDb, vadDisplayCeilingDb - dt * 11.0);
    const dispMaxDb = Math.max(dispMinDb + 15, vadDisplayCeilingDb);
    const dbToPlotNorm = (db) => {
      const u = Math.max(0, Math.min(1, (db - dispMinDb) / (dispMaxDb - dispMinDb)));
      return Math.pow(u, 0.88);
    };

    const floorNorm = dbToPlotNorm(vadNoiseFloorDb);
    const cutoffNorm = dbToPlotNorm(getActiveCutoffDb());
    const floorY = plotBottom - Math.max(1, Math.min(plotH - 2, floorNorm * plotH));
    const cutoffY = plotBottom - Math.max(3, Math.min(plotH - 2, cutoffNorm * plotH));

    ctx.beginPath();
    ctx.moveTo(plotX, Math.round(floorY) + 0.5);
    ctx.lineTo(plotX + plotW, Math.round(floorY) + 0.5);
    ctx.strokeStyle = 'rgba(170, 178, 202, 0.24)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const step = plotW / WAVE_BAR_COUNT;
    const barW = Math.max(2.0, step * 0.56);
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      const sample = vadWaveHistory[i] || { db: -80, active: false };
      const norm = dbToPlotNorm(sample.db);
      const h = Math.max(2.5, Math.min(plotH, norm * plotH));
      const bx = plotX + i * step + (step - barW) * 0.5;
      const by = plotBottom - h;

      ctx.fillStyle = sample.active
        ? (phase === 'countdown' ? '#7dffcf' : '#ffffff')
        : 'rgba(176, 184, 208, 0.54)';
      drawRoundedRectPath(ctx, bx, by, barW, h, barW * 0.5);
      ctx.fill();
    }

    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.moveTo(plotX, Math.round(cutoffY) + 0.5);
    ctx.lineTo(plotX + plotW, Math.round(cutoffY) + 0.5);
    ctx.strokeStyle = phase === 'countdown'
      ? 'rgba(125, 255, 207, 0.92)'
      : 'rgba(255, 210, 110, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function startHudLoop() {
    if (hudRafId !== null) return;
    ensureHudCanvas();
    hudLastPaintMs = 0;
    hudIdleSettled = false;
    const loop = (now) => {
      if (!state.handsFree) {
        hudRafId = null;
        return;
      }
      if (document.visibilityState === 'visible') {
        const isIdleQuiet =
          phase === 'idle' &&
          ringAnim.whiteAlpha <= 0.005 &&
          ringAnim.runnerAlpha <= 0.005 &&
          ringAnim.aiAlpha <= 0.005 &&
          ringAnim.aiPulse <= 0.005 &&
          ringAnim.userPulse <= 0.005;
        const isPausedQuiet =
          phase === 'audio_paused' &&
          ringAnim.whiteAlpha <= 0.005 &&
          ringAnim.runnerAlpha <= 0.005 &&
          Math.abs(ringAnim.aiAlpha - 0.56) <= 0.005 &&
          ringAnim.aiPulse <= 0.005 &&
          ringAnim.userPulse <= 0.005;
        const isStaticSettled = hudIdleSettled && (isIdleQuiet || isPausedQuiet);
        if (!isStaticSettled && (hudLastPaintMs === 0 || (now - hudLastPaintMs) >= HUD_MIN_FRAME_MS)) {
          hudLastPaintMs = now;
          renderHudCanvasFrame(now);
          if (
            (phase === 'idle' &&
              ringAnim.whiteAlpha <= 0.005 &&
              ringAnim.runnerAlpha <= 0.005 &&
              ringAnim.aiAlpha <= 0.005 &&
              ringAnim.aiPulse <= 0.005 &&
              ringAnim.userPulse <= 0.005) ||
            (phase === 'audio_paused' &&
              ringAnim.whiteAlpha <= 0.005 &&
              ringAnim.runnerAlpha <= 0.005 &&
              Math.abs(ringAnim.aiAlpha - 0.56) <= 0.005 &&
              ringAnim.aiPulse <= 0.005 &&
              ringAnim.userPulse <= 0.005)
          ) {
            hudIdleSettled = true;
          }
        }
      }
      hudRafId = requestAnimationFrame(loop);
    };
    hudRafId = requestAnimationFrame(loop);
  }

  function stopHudLoop(releaseBacking = false) {
    if (hudRafId !== null) {
      cancelAnimationFrame(hudRafId);
      hudRafId = null;
    }
    hudLastFrameMs = 0;
    hudLastPaintMs = 0;
    hudIdleSettled = false;
    if (hudCtx && hudCanvas) {
      hudCtx.setTransform(1, 0, 0, 1, 0, 0);
      hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
    }
    if (releaseBacking && hudCanvas) {
      hudCanvas.width = 0;
      hudCanvas.height = 0;
      hudLastCssSize = 0;
      hudLastDpr = 0;
      hudBtnSize = 0;
    }
  }

  function syncHandsFreePillLift() {
    if (!state.handsFree) {
      document.body.classList.remove('hf-lift-pill');
      return;
    }
    const isCollapsed = Boolean(
      document.documentElement.classList.contains('t2-collapsed') ||
      (tier2Row && tier2Row.classList.contains('is-collapsed'))
    );
    document.body.classList.toggle('hf-lift-pill', !isCollapsed);
  }

  function syncPersonaTheme() {
    const srcPersona = (state.personaDraft && typeof state.personaDraft === 'object')
      ? state.personaDraft
      : (core && typeof core.getActivePersona === 'function' ? core.getActivePersona() : null);
    const rawHex = srcPersona && typeof srcPersona.hfRingColor === 'string' ? srcPersona.hfRingColor : '';
    activeAiPalette = buildAiRingPalette(rawHex);
    syncHandsFreePillLift();
    if (!overlayEl) return;
    const litPill = boostRingExposure(activeAiPalette.r, activeAiPalette.g, activeAiPalette.b, 0.22);
    overlayEl.style.setProperty('--hf-ai-color', activeAiPalette.color);
    overlayEl.style.setProperty('--hf-ai-pill-color', `rgb(${litPill.r}, ${litPill.g}, ${litPill.b})`);
    overlayEl.style.setProperty('--hf-ai-glow-1', activeAiPalette.glow1);
    overlayEl.style.setProperty('--hf-ai-glow-2', activeAiPalette.glow2);
    hudIdleSettled = false;
  }

  /* =========================================================================
     RING UI, PHASE MANAGEMENT & COMPOSER SEND/STOP LOCKING
     ========================================================================= */
  function stopCountdownVisuals() {
    countdownFrac = 0;
    countdownHoldUntilTs = 0;
  }

  function clearIdleTimer() {
    if (idleTimeoutId) {
      clearTimeout(idleTimeoutId);
      idleTimeoutId = null;
    }
  }

  function resetIdleTimer() {
    clearIdleTimer();
    if (!state.handsFree || phase !== 'listening') return;
    idleTimeoutId = setTimeout(() => {
      idleTimeoutId = null;
      if (!state.handsFree || (phase !== 'listening' && phase !== 'countdown')) return;
      stopMicAmbient();
      stopVad(true);
      stopCountdownVisuals();
      if (state.micState === 'recording' && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel({ silent: true });
      }
      playCloseChimeOnce();
      setPhase('idle');
    }, HF_IDLE_TIMEOUT_MS);
  }

  function syncComposerLockForPhase() {
    if (!state.handsFree) {
      domControlsLocked = false;
      document.body.classList.remove('hf-input-locked', 'hf-send-allowed', 'hf-mic-locked');
      return;
    }

    ensureMicScrim();
    document.body.classList.add('hf-input-locked');
    document.body.classList.remove('hf-mic-locked', 'hf-send-allowed', 'mic-recording', 'mic-transcribing');
    if (micCancelPillEl) micCancelPillEl.hidden = true;
    if (recDeckEl) recDeckEl.hidden = true;

    const isAllowedControl = (el) => Boolean(
      el && (
        el === ringBtnEl ||
        el === handsFreeBtnEl
      )
    );
    const ae = document.activeElement;
    if (ae && !isAllowedControl(ae) && typeof ae.blur === 'function') {
      try { ae.blur(); } catch (_) {}
    }

    // Lock interactive controls once on entry to avoid repeated full-DOM sweeps on every phase transition
    if (!domControlsLocked) {
      domControlsLocked = true;
      const root = appShell || document;
      root.querySelectorAll('button, input, textarea').forEach((el) => {
        if (isAllowedControl(el)) {
          el.disabled = false;
          el.removeAttribute('aria-disabled');
          return;
        }
        el.disabled = true;
        el.setAttribute('aria-disabled', 'true');
      });
    } else {
      [ringBtnEl, handsFreeBtnEl].forEach((el) => {
        if (!el) return;
        el.disabled = false;
        el.removeAttribute('aria-disabled');
      });
    }

    if (sendBtn) {
      sendBtn.classList.remove('ready', 'streaming');
    }
  }

  function getStatusLabelForPhase(p) {
    if (p === 'starting') return 'Listening';
    if (p === 'listening') return 'Listening';
    if (p === 'countdown') return 'Listening';
    if (p === 'transcribing') return 'Transcribing';
    if (p === 'thinking') return 'Thinking';
    if (p === 'generating') return 'Generating audio';
    if (p === 'speaking') return '';
    if (p === 'audio_paused') return 'Audio paused';
    return 'Tap to start';
  }

  function setPhase(nextPhase) {
    const prevPhase = phase;
    phase = nextPhase;
    hudIdleSettled = false;
    if (nextPhase === 'speaking' && prevPhase !== 'speaking') {
      resetAiWaveHistory();
    } else if (prevPhase === 'speaking' && nextPhase !== 'speaking') {
      resetAiWaveHistory();
    }
    if (overlayEl) {
      overlayEl.setAttribute('data-hf-phase', nextPhase);
    }
    if (statusTextEl) statusTextEl.textContent = '';
    if (subTextEl) subTextEl.textContent = '';
    if (ringBtnEl) {
      const label = getStatusLabelForPhase(nextPhase);
      ringBtnEl.setAttribute('aria-label', label || 'Tap to pause');
    }
    if (nextPhase !== 'countdown') {
      stopCountdownVisuals();
    }
    if (nextPhase === 'listening') {
      resetIdleTimer();
    } else {
      clearIdleTimer();
    }
    syncComposerLockForPhase();
    syncActionPillsUI();

    if (
      state.handsFree &&
      (nextPhase === 'idle' || nextPhase === 'audio_paused') &&
      document.visibilityState === 'visible' &&
      APP.tts &&
      typeof APP.tts.ensureKeepalive === 'function'
    ) {
      const btnBinding = normalizeHandsFreeButton(state.handsFreeButton);
      const secBinding = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, btnBinding);
      const hasMsBind = (v) => Boolean(v && v !== 'off' && !v.startsWith('key:'));
      if (hasMsBind(btnBinding) || hasMsBind(secBinding)) {
        APP.tts.ensureKeepalive();
      }
    }
  }

  /* =========================================================================
     PASSIVE ADAPTIVE VAD & AUTO-SEND COUNTDOWN
     ========================================================================= */
  function pauseVadPolling() {
    vadRunning = false;
    if (vadIntervalId) {
      clearInterval(vadIntervalId);
      vadIntervalId = null;
    }
  }

  function disconnectVadNodes() {
    if (APP.stt && typeof APP.stt.detachPcmTap === 'function') {
      APP.stt.detachPcmTap();
    }
    if (vadSource) {
      try { vadSource.disconnect(); } catch (_) {}
      vadSource = null;
    }
    if (vadAnalyser) {
      try { vadAnalyser.disconnect(); } catch (_) {}
      vadAnalyser = null;
    }
    if (vadSinkGain) {
      try { vadSinkGain.disconnect(); } catch (_) {}
      vadSinkGain = null;
    }
  }

  function closeVadCtx() {
    if (!vadCtx) return;
    const c = vadCtx;
    vadCtx = null;
    try {
      if (c.state !== 'closed' && typeof c.close === 'function') {
        c.close().catch(() => {});
      }
    } catch (_) {}
  }

  function primeVadCtxSync() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!vadCtx || vadCtx.state === 'closed') {
        vadCtx = new AC();
      }
      if (vadCtx.state !== 'running' && typeof vadCtx.resume === 'function') {
        vadCtx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  function stopVad(closeContext = false, keepRunning = false) {
    vadRunning = false;
    if (vadIntervalId) {
      clearInterval(vadIntervalId);
      vadIntervalId = null;
    }
    disconnectVadNodes();
    if (closeContext) {
      closeVadCtx();
    } else if (!keepRunning && vadCtx && vadCtx.state === 'running' && typeof vadCtx.suspend === 'function') {
      try { vadCtx.suspend().catch(() => {}); } catch (_) {}
    }
    vadFloatBuf = null;
    vadByteBuf = null;
    vadFreqFloatBuf = null;
    vadDecBuf = null;
    vadDecCumSq = null;
    vadVoicedHarmonicMs = 0;
    vadSpeechFluxMs = 0;
    vadSteadyModMs = 0;
    vadPrevBandDb = null;
    vadShortDbs = [];
    vadRecentDbs = [];
    vadWarmupDbs = [];
    vadUnvoicedDbs = [];
    vadUnvoicedTs = [];
    if (!keepRunning) {
      lastOpenChimedStream = null;
    }
    resetWaveHistory();
  }

  function startAutoSendCountdown() {
    if (!state.handsFree || state.micState !== 'recording' || phase !== 'listening') return;
    const pauseSec = clampHandsFreePauseSec(state.handsFreePauseSec);
    countdownDurationMs = pauseSec * 1000;
    countdownStartTs = Date.now();
    countdownFrac = 0;
    countdownHoldUntilTs = 0;
    vadResumeAccumMs = 0;
    vadResumeVoicedMs = 0;
    vadResumeFluxMs = 0;
    setPhase('countdown');
  }

  function commitAutoSendFromCountdown() {
    if (!state.handsFree || state.micState !== 'recording') return;
    stopMicAmbient();
    ringAnim.whiteSpan = 0;
    ringAnim.whiteAlpha = 0;
    pauseVadPolling();
    stopCountdownVisuals();
    clearIdleTimer();
    setPhase('transcribing');
    if (APP.stt && typeof APP.stt.stop === 'function') {
      APP.stt.stop(true);
    }
    playCloseChimeOnce();
  }

  function pushWaveSample(db, active) {
    vadWaveHistory.shift();
    vadWaveHistory.push({
      db: Number.isFinite(db) ? db : -80,
      active: Boolean(active)
    });
  }

  function computeVoiceBandMetrics(samples, len, filterCoeffs, sampleRate) {
    if (!samples || len < 96 || !filterCoeffs) {
      return { rms: 0, peak: 0, hpPeak: 0, voiceRatio: 0, crestDb: 99, harmonicity: 0 };
    }
    let mean = 0;
    for (let i = 0; i < len; i++) mean += samples[i];
    mean /= len;

    const { hp, lp } = filterCoeffs;
    let hx1 = 0, hx2 = 0, hy1 = 0, hy2 = 0;
    let lx1 = 0, lx2 = 0, ly1 = 0, ly2 = 0;
    let sumHp = 0;
    let sumVoice = 0;
    let peakVoice = 0;
    let peakHp = 0;
    const warmup = 48;

    const decFactor = vadDecFactor || 4;
    const invDec = 1 / decFactor;
    const decBuf = vadDecBuf;
    const maxDec = decBuf ? decBuf.length : 0;
    let decAcc = 0;
    let decCnt = 0;
    let nDec = 0;

    for (let i = 0; i < len; i++) {
      const x0 = samples[i] - mean;
      // Stage 1: 150 Hz Butterworth HPF (removes DC/rumble; preserves male fundamental + broadband for ratio comparison)
      const yHp = hp.b0 * x0 + hp.b1 * hx1 + hp.b2 * hx2 - hp.a1 * hy1 - hp.a2 * hy2;
      hx2 = hx1; hx1 = x0;
      hy2 = hy1; hy1 = yHp;

      // Stage 2: 3400 Hz Butterworth LPF (telephony voice band 150-3400 Hz; attenuates 5-20 kHz cloth rustle/hiss)
      const yV = lp.b0 * yHp + lp.b1 * lx1 + lp.b2 * lx2 - lp.a1 * ly1 - lp.a2 * ly2;
      lx2 = lx1; lx1 = yHp;
      ly2 = ly1; ly1 = yV;

      if (i >= warmup) {
        sumHp += yHp * yHp;
        sumVoice += yV * yV;
        const av = Math.abs(yV);
        const ah = Math.abs(yHp);
        if (av > peakVoice) peakVoice = av;
        if (ah > peakHp) peakHp = ah;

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

    // Amplitude-independent pitch periodicity (normalized autocorrelation across 75-380 Hz)
    let harmonicity = 0;
    if (rms > 1e-5 && decBuf && vadDecCumSq && nDec >= 48) {
      let decMean = 0;
      for (let i = 0; i < nDec; i++) decMean += decBuf[i];
      decMean /= nDec;
      vadDecCumSq[0] = 0;
      for (let i = 0; i < nDec; i++) {
        const v = decBuf[i] - decMean;
        decBuf[i] = v;
        vadDecCumSq[i + 1] = vadDecCumSq[i] + v * v;
      }

      const effSr = Math.max(4000, (Number(sampleRate) || 48000) / decFactor);
      const minLag = Math.max(4, Math.floor(effSr / 380));
      const maxLag = Math.min(Math.floor(nDec * 0.62), Math.ceil(effSr / 75));
      const totalSq = vadDecCumSq[nDec];
      if (totalSq > 1e-12 && maxLag > minLag) {
        for (let lag = minLag; lag <= maxLag; lag++) {
          const m = nDec - lag;
          const e1 = vadDecCumSq[m];
          const e2 = totalSq - vadDecCumSq[lag];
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

    return { rms, peak: peakVoice, hpPeak: peakHp, voiceRatio, crestDb, harmonicity };
  }

  function computeSpectralFeatures(analyser, freqBuf, sampleRate, fftSize) {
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

    // Coarse 6-band sub-band flux & formant peakiness (separates vowels/laughs/throat-clears from flat noise/knocks)
    const bandCount = vadCurBandDb.length;
    let curBandMean = 0;
    let maxBandDb = -120;
    let minBandDb = 0;
    for (let b = 0; b < bandCount; b++) {
      const k0 = Math.max(1, Math.floor(VAD_SPEC_BAND_EDGES[b] / df));
      const k1 = Math.min(binCount - 1, Math.max(k0, Math.ceil(VAD_SPEC_BAND_EDGES[b + 1] / df)));
      let bandPow = 0;
      for (let k = k0; k <= k1; k++) {
        const v = Number.isFinite(freqBuf[k]) ? Math.max(-120, Math.min(0, freqBuf[k])) : -120;
        bandPow += Math.pow(10, v * 0.1);
      }
      const bDb = 10 * Math.log10(Math.max(bandPow / (k1 - k0 + 1), 1e-12));
      vadCurBandDb[b] = bDb;
      curBandMean += bDb;
      if (bDb > maxBandDb) maxBandDb = bDb;
      if (bDb < minBandDb) minBandDb = bDb;
    }
    curBandMean /= bandCount;
    const bandContrastDb = Math.max(0, maxBandDb - minBandDb);

    if (!vadPrevBandDb || vadPrevBandDb.length !== bandCount) {
      vadPrevBandDb = new Float32Array(bandCount);
      for (let b = 0; b < bandCount; b++) vadPrevBandDb[b] = vadCurBandDb[b];
      const lowRumbleDominant = lowPow > sumPow * 14.0;
      return { sfm, midFlux: 0, shapeFlux: 0, bandContrastDb, lowRumbleDominant };
    }

    let prevBandMean = 0;
    for (let b = 0; b < bandCount; b++) prevBandMean += vadPrevBandDb[b];
    prevBandMean /= bandCount;

    let posFluxSum = 0;
    let shapeFluxSum = 0;
    for (let b = 0; b < bandCount; b++) {
      const diff = vadCurBandDb[b] - vadPrevBandDb[b];
      if (diff > 0.8) posFluxSum += (diff - 0.8);
      shapeFluxSum += Math.abs((vadCurBandDb[b] - curBandMean) - (vadPrevBandDb[b] - prevBandMean));
      vadPrevBandDb[b] = vadPrevBandDb[b] * 0.65 + vadCurBandDb[b] * 0.35;
    }

    const midFlux = posFluxSum / bandCount;
    const shapeFlux = shapeFluxSum / bandCount;
    const lowRumbleDominant = lowPow > sumPow * 14.0 && midFlux < 1.5 && shapeFlux < 2.2;
    return { sfm, midFlux, shapeFlux, bandContrastDb, lowRumbleDominant };
  }

  function makeButterworthHpCoeffs(cutoffHz, sampleRate) {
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

  function makeButterworthLpCoeffs(cutoffHz, sampleRate) {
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

  function makeVoiceBandCoeffs(sampleRate) {
    return {
      hp: makeButterworthHpCoeffs(125, sampleRate),
      lp: makeButterworthLpCoeffs(3400, sampleRate)
    };
  }

  function wirePassiveVadGraph(stream, forceFreshCtx = false) {
    disconnectVadNodes();
    if (forceFreshCtx) closeVadCtx();

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !stream) return null;

    const attachOnce = () => {
      if (!vadCtx || vadCtx.state === 'closed') {
        vadCtx = new AC();
      }
      vadSource = vadCtx.createMediaStreamSource(stream);
      vadAnalyser = vadCtx.createAnalyser();
      vadAnalyser.fftSize = 1024;
      vadAnalyser.smoothingTimeConstant = 0.14;
      vadSinkGain = vadCtx.createGain();
      vadSinkGain.gain.value = 0;
      vadSource.connect(vadAnalyser);
      vadAnalyser.connect(vadSinkGain);
      vadSinkGain.connect(vadCtx.destination);
      if (APP.stt && typeof APP.stt.attachPcmTap === 'function') {
        APP.stt.attachPcmTap(vadCtx, vadSource);
      }
      vadSampleRate = Math.max(8000, Number(vadCtx.sampleRate) || 48000);
      vadDecFactor = vadSampleRate >= 36000 ? 4 : (vadSampleRate >= 12000 ? 2 : 1);
      vadFloatBuf = new Float32Array(vadAnalyser.fftSize);
      vadByteBuf = new Uint8Array(vadAnalyser.fftSize);
      vadFreqFloatBuf = new Float32Array(vadAnalyser.frequencyBinCount);
      const maxDecLen = Math.ceil(vadAnalyser.fftSize / vadDecFactor) + 2;
      vadDecBuf = new Float32Array(maxDecLen);
      vadDecCumSq = new Float32Array(maxDecLen + 1);
      if (vadCtx.state !== 'running' && typeof vadCtx.resume === 'function') {
        vadCtx.resume().catch(() => {});
      }
      return makeVoiceBandCoeffs(vadSampleRate);
    };

    try {
      return attachOnce();
    } catch (_) {
      disconnectVadNodes();
      closeVadCtx();
      try {
        return attachOnce();
      } catch (_2) {
        disconnectVadNodes();
        closeVadCtx();
        return null;
      }
    }
  }

  function attachVadToStream(stream, opts = null) {
    // Tear down any prior AudioContext cleanly so the new VAD graph locks onto the active HFP sample rate
    stopVad(true);
    if (!state.handsFree || !stream) return;

    const postTts = Boolean(opts && opts.postTts);
    const chimeGuard = Math.max(0, Number(opts && opts.chimeGuardMs) || 0);
    vadStartedAt = Date.now();
    vadIsPostTts = postTts;
    vadChimeGuardMs = chimeGuard;
    vadWarmupMs = chimeGuard + (postTts ? VAD_CAL_POST_TTS_MS : VAD_CAL_NORMAL_MS);
    vadWarmupDbs = [];
    vadNoiseFloorDb = -64;
    vadFloorSeeded = false;
    vadPreSpeechPeakDb = -120;
    vadPreSpeechHighMs = 0;
    vadSteadyMeanDb = -64;
    vadSteadyModMs = 0;
    vadPrevBandDb = null;
    vadShortDbs = [];
    vadRecentDbs = [];
    vadUnvoicedDbs = [];
    vadUnvoicedTs = [];
    vadDisplayCeilingDb = -38;
    vadVisDb = -78;
    vadHasDetectedSpeech = false;
    vadHasAnyAudioEnergy = false;
    vadVoiceAccumMs = 0;
    vadVoicedHarmonicMs = 0;
    vadSpeechFluxMs = 0;
    vadAnyEnergyAccumMs = 0;
    vadSilenceAccumMs = 0;
    vadResumeAccumMs = 0;
    vadResumeVoicedMs = 0;
    vadResumeFluxMs = 0;
    vadZeroTicks = 0;
    vadRebuiltOnce = false;
    resetWaveHistory();

    let filterCoeffs = wirePassiveVadGraph(stream, false);
    if (!filterCoeffs) {
      stopVad(true);
      return;
    }

    vadRunning = true;

    vadIntervalId = setInterval(() => {
      if (!state.handsFree || state.micState !== 'recording' || !vadAnalyser || !vadCtx) {
        stopVad(true);
        return;
      }

      if (vadCtx.state !== 'running') {
        if (typeof vadCtx.resume === 'function') {
          vadCtx.resume().catch(() => {});
        }
        pushWaveSample(-80, false);
        if (phase === 'countdown' && isCountdownCommitReady(Date.now())) {
          commitAutoSendFromCountdown();
          return;
        }
        vadZeroTicks += 1;
        if (vadZeroTicks >= VAD_ZERO_REBUILD_TICKS && !vadRebuiltOnce) {
          vadRebuiltOnce = true;
          vadZeroTicks = 0;
          const nextCoeffs = wirePassiveVadGraph(stream, vadCtx.state === 'closed');
          if (nextCoeffs) filterCoeffs = nextCoeffs;
        }
        return;
      }

      let len = 0;
      if (typeof vadAnalyser.getFloatTimeDomainData === 'function' && vadFloatBuf) {
        vadAnalyser.getFloatTimeDomainData(vadFloatBuf);
        len = vadFloatBuf.length;
      } else if (vadByteBuf && vadFloatBuf) {
        vadAnalyser.getByteTimeDomainData(vadByteBuf);
        len = vadByteBuf.length;
        for (let i = 0; i < len; i++) {
          vadFloatBuf[i] = (vadByteBuf[i] - 128) / 128;
        }
      }
      if (len === 0) return;

      const { rms, hpPeak, voiceRatio, crestDb, harmonicity } = computeVoiceBandMetrics(vadFloatBuf, len, filterCoeffs, vadSampleRate);
      // Ignore hardware dropout / muted CoreAudio ramp-in buffers (< -86 dBFS broadband peak)
      if (hpPeak < 5e-5) {
        vadVisDb = vadVisDb * 0.72 + (-78) * 0.28;
        pushWaveSample(vadVisDb, false);
        if (phase === 'countdown' && isCountdownCommitReady(Date.now())) {
          commitAutoSendFromCountdown();
          return;
        }
        vadZeroTicks += 1;
        if (vadZeroTicks >= VAD_ZERO_REBUILD_TICKS && !vadRebuiltOnce) {
          vadRebuiltOnce = true;
          vadZeroTicks = 0;
          const nextCoeffs = wirePassiveVadGraph(stream, false);
          if (nextCoeffs) filterCoeffs = nextCoeffs;
        }
        return;
      }
      vadZeroTicks = 0;

      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      const now = Date.now();
      const sinceStart = now - vadStartedAt;

      // Phase 1: Chime + CoreAudio route-switch guard (completely ignore open-chime acoustic energy & room tail)
      if (sinceStart < vadChimeGuardMs) {
        vadVisDb = vadVisDb * 0.72 + vadNoiseFloorDb * 0.28;
        pushWaveSample(vadVisDb, false);
        return;
      }

      // Smooth visual dB (fast attack, natural release) while keeping VAD detection on raw voice-band db
      const visAlpha = db > vadVisDb ? 0.76 : 0.42;
      vadVisDb = vadVisDb + (db - vadVisDb) * visAlpha;
      if (db > vadDisplayCeilingDb) {
        vadDisplayCeilingDb = Math.min(-4, db + 1.5);
      }

      // Phase 2: Short room / car cabin noise floor calibration after chime decay
      if (sinceStart < vadWarmupMs) {
        if (db > -82) {
          vadWarmupDbs.push(db);
          vadShortDbs.push(db);
          if (vadShortDbs.length > VAD_SHORT_STAT_FRAMES) vadShortDbs.shift();
          vadRecentDbs.push(db);
          if (vadRecentDbs.length > VAD_MIN_STAT_FRAMES) vadRecentDbs.shift();
          if (vadWarmupDbs.length >= 2) {
            const p25 = computeArrayPercentile(vadWarmupDbs, 0.25);
            vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(VAD_FLOOR_MAX_DB, p25));
          }
        }
        pushWaveSample(vadVisDb, false);
        return;
      }

      if (!vadFloorSeeded) {
        if (vadWarmupDbs.length > 0) {
          const p25 = computeArrayPercentile(vadWarmupDbs, 0.25);
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-34, p25));
        } else {
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-34, db));
        }
        vadSteadyMeanDb = vadNoiseFloorDb;
        vadDisplayCeilingDb = Math.max(vadDisplayCeilingDb, vadNoiseFloorDb + 19);
        vadFloorSeeded = true;
      }

      // Always update coarse 6-band spectral features so formant flux & engine rumble ratio stay fresh
      const sensProf = getMicSensitivityProfile();
      const specFeat = computeSpectralFeatures(vadAnalyser, vadFreqFloatBuf, vadSampleRate, vadAnalyser.fftSize);
      const hasSpeechFlux =
        !specFeat.lowRumbleDominant &&
        ((specFeat.midFlux >= sensProf.fluxMidMin && specFeat.shapeFlux >= sensProf.fluxShapeMin) || specFeat.midFlux >= sensProf.fluxStrongMin);

      // Soft HF-hiss rejector: cloth rustle & airy sighs sit at voiceRatio ~0.01-0.06; real speech sits at 0.40-0.97
      const isVoicedSpectral = voiceRatio >= sensProf.voiceRatioMin;
      const isContSpectral = voiceRatio >= sensProf.contRatioMin;

      const preCutoffDb = getActiveCutoffDb();
      const preSnrDb = db - vadNoiseFloorDb;

      // Amplitude-independent voicing + coarse formant-flux gate: separates speech from engine rev, AC fan & coughs
      const spectralFlatness = (db >= preCutoffDb - 4 && isContSpectral) ? specFeat.sfm : 1.0;
      const bandContrastDb = specFeat.bandContrastDb || 0;
      const isStrongHarmonic =
        harmonicity >= VAD_HARMONIC_STRONG &&
        spectralFlatness <= VAD_SFM_STRONG_MAX &&
        !specFeat.lowRumbleDominant;
      const isVoicedHarmonic =
        !specFeat.lowRumbleDominant && (
          (harmonicity >= sensProf.harmonicMin && spectralFlatness <= sensProf.sfmMax) ||
          (harmonicity >= 0.54 && spectralFlatness <= Math.max(0.56, sensProf.sfmMax + 0.06)) ||
          (bandContrastDb >= sensProf.bandContrastMin && harmonicity >= Math.max(0.28, sensProf.harmonicMin - 0.07) && spectralFlatness <= Math.max(0.50, sensProf.sfmMax + 0.04))
        );
      // Shouts/sharp vocal attacks keep voiced periodicity/formants; only non-voiced percussive transients count as impulse bursts
      const isImpulseBurst = crestDb >= VAD_IMPULSE_CREST_DB && !isVoicedHarmonic;
      const isCleanVoicedFrame = isVoicedHarmonic && !isImpulseBurst;

      // Continuous multi-window noise floor tracking across BOTH listening and countdown
      if (db > -82) {
        vadShortDbs.push(db);
        if (vadShortDbs.length > VAD_SHORT_STAT_FRAMES) vadShortDbs.shift();
        vadRecentDbs.push(db);
        if (vadRecentDbs.length > VAD_MIN_STAT_FRAMES) vadRecentDbs.shift();
      }

      let shortP40 = db;
      let shortSpread = 99;
      if (vadShortDbs.length >= 10) {
        const shortP15 = computeArrayPercentile(vadShortDbs, 0.15);
        shortP40 = computeArrayPercentile(vadShortDbs, 0.40);
        const shortP90 = computeArrayPercentile(vadShortDbs, 0.90);
        shortSpread = shortP90 - shortP15;
      }

      // Track flat unmodulated engine/AC/road drone (works before speech, mid-phrase, and during countdown)
      const isFlatFrame = !hasSpeechFlux && Math.abs(db - vadSteadyMeanDb) < 2.8;
      const isTonalNonRumble = isStrongHarmonic && !specFeat.lowRumbleDominant;
      if (db > vadNoiseFloorDb + 1.5 && isFlatFrame && (!isTonalNonRumble || shortSpread <= 5.5)) {
        vadSteadyModMs = Math.min(3000, vadSteadyModMs + VAD_POLL_MS);
      } else {
        vadSteadyModMs = Math.max(0, vadSteadyModMs - VAD_POLL_MS * 1.5);
      }
      const droneThreshMs = isTonalNonRumble ? VAD_TONAL_DRONE_ABSORB_MS : VAD_DRONE_ABSORB_MS;
      const isSteadyDrone = vadSteadyModMs >= droneThreshMs;

      // Maintain fresh non-speech background buffer (prunes stale quiet frames after 2.2 s)
      while (vadUnvoicedTs.length > 0 && (now - vadUnvoicedTs[0]) > VAD_UNVOICED_MAX_AGE_MS) {
        vadUnvoicedTs.shift();
        vadUnvoicedDbs.shift();
      }
      const isSpeechLikeEnergy = db >= preCutoffDb - 2.0 && (isCleanVoicedFrame || hasSpeechFlux || (bandContrastDb >= (sensProf.bandContrastMin - 0.5) && isVoicedSpectral));
      if (db > -82 && ((!isCleanVoicedFrame && !hasSpeechFlux && !isImpulseBurst && !isSpeechLikeEnergy) || isSteadyDrone)) {
        vadUnvoicedDbs.push(db);
        vadUnvoicedTs.push(now);
        if (vadUnvoicedDbs.length > VAD_UNVOICED_FRAMES) {
          vadUnvoicedDbs.shift();
          vadUnvoicedTs.shift();
        }
      }

      // Downward floor release (tracks AC/engine turn-off or quieter rooms within ~1 s)
      if (db > -82 && db < vadNoiseFloorDb) {
        const downAlpha = (vadNoiseFloorDb - db) >= 3.0 ? 0.12 : 0.05;
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * (1 - downAlpha) + db * downAlpha);
      }

      // Layer 1: Fast step-change absorber for steady engine/AC/fan startup
      if (isSteadyDrone && vadShortDbs.length >= 10 && shortSpread <= 7.2) {
        const steadyTarget = Math.max(VAD_FLOOR_MIN_DB, Math.min(VAD_FLOOR_MAX_DB, shortP40));
        if (steadyTarget > vadNoiseFloorDb) {
          vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * 0.76 + steadyTarget * 0.24);
        }
      }

      // Layer 2: Fresh unvoiced background follower (handles bumpy road / fluctuating blower noise)
      if (vadUnvoicedDbs.length >= 8) {
        const uvTarget = Math.max(
          VAD_FLOOR_MIN_DB,
          Math.min(VAD_FLOOR_MAX_DB, computeArrayPercentile(vadUnvoicedDbs, 0.35))
        );
        if (uvTarget > vadNoiseFloorDb + 0.4) {
          const uvAlpha = (uvTarget - vadNoiseFloorDb) > 5.0 ? 0.14 : 0.06;
          vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * (1 - uvAlpha) + uvTarget * uvAlpha);
        } else if (uvTarget < vadNoiseFloorDb - 1.5) {
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * 0.92 + uvTarget * 0.08);
        }
      }

      // Layer 3: 2.2 s Minimum-Statistics safety net (tracks baseline shifts even through periodic engine harmonics)
      if (vadRecentDbs.length >= 20) {
        const msTarget = Math.max(
          VAD_FLOOR_MIN_DB,
          Math.min(VAD_FLOOR_MAX_DB, computeArrayPercentile(vadRecentDbs, 0.15) + 1.0)
        );
        if (msTarget > vadNoiseFloorDb + 0.5) {
          const activeModulatedSpeech = isCleanVoicedFrame && shortSpread > 8.5;
          const msAlpha = activeModulatedSpeech ? 0.025 : ((msTarget - vadNoiseFloorDb) > 6.0 ? 0.10 : 0.05);
          vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * (1 - msAlpha) + msTarget * msAlpha);
        } else if (msTarget < vadNoiseFloorDb - 1.5) {
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * 0.94 + msTarget * 0.06);
        }
      }

      vadSteadyMeanDb = vadSteadyMeanDb * 0.8 + db * 0.2;

      // Recompute active cutoff and SNR after floor update so visuals & gating stay tightly synced
      const cutoffDb = getActiveCutoffDb();
      const snrDb = db - vadNoiseFloorDb;
      vadLiveSnrDb = snrDb;

      const isSpeechStartFrame = db >= cutoffDb && isVoicedSpectral && !specFeat.lowRumbleDominant;
      const isContinueFrame = db >= cutoffDb && isContSpectral && !specFeat.lowRumbleDominant;
      const isResumeFrame = db >= cutoffDb && isVoicedSpectral && !specFeat.lowRumbleDominant;
      const isModulatedOnset = !isImpulseBurst && hasSpeechFlux;

      // Clear any accidental speech latch triggered solely by a sudden noise step-up before real voice arrived
      if (
        phase === 'listening' &&
        vadHasDetectedSpeech &&
        isSteadyDrone &&
        vadVoicedHarmonicMs < VAD_MIN_VOICED_FOR_COUNTDOWN_MS &&
        vadSpeechFluxMs < 120
      ) {
        vadHasDetectedSpeech = false;
        vadVoiceAccumMs = 0;
        vadVoicedHarmonicMs = 0;
        vadSpeechFluxMs = 0;
        vadSilenceAccumMs = 0;
      }

      // Far-field speech / vowel / vocal-cue gate: catches words, vowels, shouts, "ahaha", "khm" while ignoring hum & dry knocks
      const cueSfmMax = Math.max(0.50, sensProf.sfmMax + 0.04);
      const isArticulatedVocalCue =
        !isImpulseBurst && hasSpeechFlux && bandContrastDb >= sensProf.cueContrastMin && spectralFlatness <= cueSfmMax && snrDb >= sensProf.cueSnrMin;
      const isCountdownVoiceFrame =
        isResumeFrame && !isImpulseBurst && !isSteadyDrone && (isCleanVoicedFrame || isArticulatedVocalCue || (isModulatedOnset && snrDb >= sensProf.resumeSnrDb + 1.5));
      const isContinueVoiceActive =
        isContinueFrame && !isSteadyDrone && !isImpulseBurst &&
        (isCleanVoicedFrame || isModulatedOnset || (bandContrastDb >= (sensProf.cueContrastMin + 0.5) && spectralFlatness <= cueSfmMax));
      const frameCrossedCutoff = phase === 'countdown'
        ? isCountdownVoiceFrame
        : (vadHasDetectedSpeech
          ? isContinueVoiceActive
          : (isSpeechStartFrame && !isSteadyDrone && (isCleanVoicedFrame || isArticulatedVocalCue)));
      vadLiveVoiceActive = frameCrossedCutoff;
      pushWaveSample(vadVisDb, frameCrossedCutoff);

      if (isContinueVoiceActive) {
        vadAnyEnergyAccumMs += VAD_POLL_MS;
        if (vadAnyEnergyAccumMs >= 80) vadHasAnyAudioEnergy = true;
      } else {
        vadAnyEnergyAccumMs = Math.max(0, vadAnyEnergyAccumMs - VAD_POLL_MS * 0.5);
      }

      // Boost confirmation speed for genuine vowels/formant-rich speech or shouts, never for dry broadband knocks
      const strongBoost = (snrDb >= 12.0 && (isStrongHarmonic || (isCleanVoicedFrame && bandContrastDb >= 10.5)) && !isImpulseBurst) ? 1.45 : 1.0;

      if (phase === 'listening') {
        if (!vadHasDetectedSpeech) {
          if (!vadIsPostTts && isVoicedSpectral && isCleanVoicedFrame && !isSteadyDrone && db >= sensProf.speechMinDb) {
            if (db > vadPreSpeechPeakDb) vadPreSpeechPeakDb = db;
            vadPreSpeechHighMs += VAD_POLL_MS;
          } else {
            vadPreSpeechHighMs = Math.max(0, vadPreSpeechHighMs - VAD_POLL_MS * 0.75);
            if (vadPreSpeechHighMs <= 0) vadPreSpeechPeakDb = -120;
          }
          // Retroactive catch ONLY on user-initiated mic start with sustained voiced harmonic content
          const retroSpeechDrop =
            !vadIsPostTts &&
            !isContinueVoiceActive &&
            vadPreSpeechHighMs >= 120 &&
            vadPreSpeechPeakDb >= sensProf.speechMinDb &&
            (vadPreSpeechPeakDb - vadNoiseFloorDb) >= sensProf.retroSnrMin;

          if (isSpeechStartFrame && !isSteadyDrone) {
            const frameWeight = isCleanVoicedFrame ? strongBoost : (isArticulatedVocalCue ? 0.70 : (isModulatedOnset ? 0.45 : 0.08));
            vadVoiceAccumMs += VAD_POLL_MS * frameWeight;
            if (isCleanVoicedFrame) {
              vadVoicedHarmonicMs += isStrongHarmonic ? VAD_POLL_MS : Math.round(VAD_POLL_MS * 0.85);
            }
            if (isArticulatedVocalCue || (isModulatedOnset && isCleanVoicedFrame)) {
              vadSpeechFluxMs = Math.min(2000, vadSpeechFluxMs + VAD_POLL_MS);
            }
            if (vadVoiceAccumMs >= VAD_SPEECH_CONFIRM_MS && (vadVoicedHarmonicMs >= 40 || vadSpeechFluxMs >= 80)) {
              vadHasDetectedSpeech = true;
              vadSilenceAccumMs = 0;
              resetIdleTimer();
            }
          } else if (retroSpeechDrop) {
            vadHasDetectedSpeech = true;
            vadVoicedHarmonicMs = Math.max(vadVoicedHarmonicMs, vadPreSpeechHighMs);
            vadSilenceAccumMs = VAD_POLL_MS;
            resetIdleTimer();
          } else {
            vadVoiceAccumMs = Math.max(0, vadVoiceAccumMs - VAD_POLL_MS * 0.45);
            vadVoicedHarmonicMs = Math.max(0, vadVoicedHarmonicMs - VAD_POLL_MS * 0.40);
            vadSpeechFluxMs = Math.max(0, vadSpeechFluxMs - VAD_POLL_MS * 0.45);
          }
        } else {
          if (isContinueVoiceActive) {
            vadSilenceAccumMs = 0;
            if (isCleanVoicedFrame) {
              vadVoicedHarmonicMs = Math.min(2000, vadVoicedHarmonicMs + (isStrongHarmonic ? VAD_POLL_MS : Math.round(VAD_POLL_MS * 0.85)));
            }
            if (isArticulatedVocalCue || isModulatedOnset) {
              vadSpeechFluxMs = Math.min(2000, vadSpeechFluxMs + VAD_POLL_MS);
            }
            resetIdleTimer();
          } else {
            vadSilenceAccumMs += VAD_POLL_MS;
            if (vadSilenceAccumMs >= VAD_SILENCE_BEFORE_COUNTDOWN_MS) {
              if (vadVoicedHarmonicMs >= VAD_MIN_VOICED_FOR_COUNTDOWN_MS || vadSpeechFluxMs >= 120) {
                startAutoSendCountdown();
              } else {
                // Reject isolated non-speech impulse / engine burst without leaving Listening
                vadHasDetectedSpeech = false;
                vadVoiceAccumMs = 0;
                vadVoicedHarmonicMs = 0;
                vadSpeechFluxMs = 0;
                vadSilenceAccumMs = 0;
                vadPreSpeechHighMs = 0;
                vadPreSpeechPeakDb = -120;
              }
            }
          }
        }
      } else if (phase === 'countdown') {
        const maxHoldDeadline = countdownStartTs + countdownDurationMs + COUNTDOWN_MAX_HOLD_MS;
        const cancelCountdownToListening = () => {
          vadHasDetectedSpeech = true;
          vadVoicedHarmonicMs = Math.max(vadVoicedHarmonicMs, VAD_MIN_VOICED_FOR_COUNTDOWN_MS);
          vadSilenceAccumMs = 0;
          vadResumeAccumMs = 0;
          vadResumeVoicedMs = 0;
          vadResumeFluxMs = 0;
          vadSteadyModMs = 0;
          stopCountdownVisuals();
          setPhase('listening');
        };
        if (isCountdownVoiceFrame) {
          // Hold commit briefly whenever speech / vowel / laugh / vocal cue arrives
          countdownHoldUntilTs = Math.min(maxHoldDeadline, Math.max(countdownHoldUntilTs, now + COUNTDOWN_HOLD_EXTEND_MS));
          const resumeWeight = isCleanVoicedFrame ? strongBoost : 0.85;
          vadResumeAccumMs += VAD_POLL_MS * resumeWeight;
          if (isCleanVoicedFrame) {
            vadResumeVoicedMs += VAD_POLL_MS;
          }
          if (isArticulatedVocalCue || isModulatedOnset) {
            vadResumeFluxMs += VAD_POLL_MS;
          }
          if (
            vadResumeAccumMs >= VAD_RESUME_SPEECH_MS &&
            (vadResumeVoicedMs >= VAD_RESUME_VOICED_MIN_MS || vadResumeFluxMs >= 60)
          ) {
            cancelCountdownToListening();
            return;
          }
          // Hard anti-stick guard: if user is still speaking at maxHoldDeadline, resume listening instead of freezing at 0.0s
          if (now >= maxHoldDeadline) {
            cancelCountdownToListening();
            return;
          }
        } else {
          // Gentle decay bridges brief gaps inside words/laughs ("a-ha-ha", "k-hm") while still committing promptly after silence
          vadResumeAccumMs = Math.max(0, vadResumeAccumMs - VAD_POLL_MS * 0.35);
          vadResumeVoicedMs = Math.max(0, vadResumeVoicedMs - VAD_POLL_MS * 0.30);
          vadResumeFluxMs = Math.max(0, vadResumeFluxMs - VAD_POLL_MS * 0.35);
          if (now >= maxHoldDeadline) {
            // Never allow countdown to hang past maxHoldDeadline when voice stopped
            commitAutoSendFromCountdown();
            return;
          }
          if (vadResumeAccumMs >= 40) {
            countdownHoldUntilTs = Math.min(maxHoldDeadline, Math.max(countdownHoldUntilTs, now + 140));
          } else if (isCountdownCommitReady(now)) {
            commitAutoSendFromCountdown();
            return;
          }
        }
      }
    }, VAD_POLL_MS);
  }

  /* =========================================================================
     CORE HANDS-FREE ACTIONS (MIC START, INTERRUPT, PRIMARY TAP)
     ========================================================================= */
  function getLiveMicStream() {
    if (APP.stt && typeof APP.stt.getActiveStream === 'function') {
      const s = APP.stt.getActiveStream();
      if (s) return s;
    }
    return state.mediaStream || null;
  }

  function syncActiveRecordingState(streamHint = null) {
    if (!state.handsFree || state.micState !== 'recording') return false;
    pendingAutoSendTransition = false;
    document.body.classList.remove('mic-starting', 'mic-recording', 'mic-transcribing');
    if (micCancelPillEl) micCancelPillEl.hidden = true;
    if (recDeckEl) recDeckEl.hidden = true;
    if (ringBtnEl) {
      ringBtnEl.disabled = false;
      ringBtnEl.removeAttribute('aria-disabled');
    }
    if (handsFreeBtnEl) {
      handsFreeBtnEl.disabled = false;
      handsFreeBtnEl.removeAttribute('aria-disabled');
    }
    if (phase !== 'listening' && phase !== 'countdown') {
      setPhase('listening');
    } else {
      syncComposerLockForPhase();
    }
    const stream = streamHint || getLiveMicStream();
    if (stream && stream !== lastOpenChimedStream) {
      clearPendingCloseChime();
      lastOpenChimedStream = stream;
      micWasOpenForChime = true;
    }
    if (stream && !vadRunning) {
      const isPostTts = pendingPostTtsVad;
      pendingPostTtsVad = false;
      attachVadToStream(stream, {
        postTts: isPostTts,
        chimeGuardMs: VAD_HFP_RAMP_GUARD_MS
      });
      scheduleMicAmbientStart(90, stream);
    }
    return true;
  }

  async function startHandsFreeMic(opts = null) {
    if (!state.handsFree) return false;
    audioHoldPending = false;
    if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
      APP.tts.setHoldBeforePlay(false);
    }
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return true;
    }
    if (state.micStarting) return true;
    const silentOnFailure = Boolean(opts && opts.silentOnFailure);
    const fromUserGesture = Boolean(opts && opts.fromUserGesture);
    pendingPostTtsVad = Boolean(opts && opts.fromPostTts);

    stopHandsFreeChime(false);
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    pendingResumeMicOnForeground = false;

    // Ensure no stale VAD AudioContext or ambient loop lingers before switching BT route to HFP
    stopMicAmbient();
    stopVad(true);

    const skipUnlock = Boolean(opts && opts.skipUnlock);
    if (state.ttsPlayingMsgId && APP.tts && typeof APP.tts.stop === 'function') {
      lastTtsEndOrStopAt = Date.now();
      APP.tts.stop('hf_interrupt');
    }
    if (fromUserGesture && !skipUnlock && APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true, { skipSessionChange: true });
    }
    const myHfStartToken = ++hfMicStartToken;
    startingSinceTs = Date.now();
    if (ringAnim.whiteAlpha <= 0.05) {
      ringAnim.whiteSpan = 1;
    }
    setPhase('starting');

    if (!APP.stt || typeof APP.stt.start !== 'function') {
      setPhase('idle');
      return false;
    }

    // After interrupting AI TTS, let ttsAudio teardown/CoreAudio flush settle (~160 ms) BEFORE starting open chime so note 1 is never clipped
    const preChimeSettleRem = lastTtsEndOrStopAt > 0
      ? Math.max(0, 160 - (Date.now() - lastTtsEndOrStopAt))
      : 0;
    if (preChimeSettleRem > 0) {
      await new Promise((r) => setTimeout(r, preChimeSettleRem));
    }
    if (
      !state.handsFree ||
      myHfStartToken !== hfMicStartToken ||
      document.visibilityState === 'hidden' ||
      state.micState !== 'idle' ||
      state.micStarting
    ) {
      return false;
    }

    // Play open chime BEFORE getUserMedia in forced 'playback' session and wait for actual EOF + acoustic tail
    const chimeStartedAt = Date.now();
    const ttsCooldownRem = lastTtsEndOrStopAt > 0
      ? Math.max(0, TTS_INTERRUPT_SETTLE_MS - (chimeStartedAt - lastTtsEndOrStopAt))
      : 0;
    await playHandsFreeChime('open', { timeoutMs: 1050, tailMs: 65, restoreSession: false });

    const remainingCooldown = Math.max(0, ttsCooldownRem - (Date.now() - chimeStartedAt));
    if (remainingCooldown > 0) {
      await new Promise((r) => setTimeout(r, remainingCooldown));
    }

    if (
      !state.handsFree ||
      myHfStartToken !== hfMicStartToken ||
      document.visibilityState === 'hidden' ||
      state.micState !== 'idle' ||
      state.micStarting
    ) {
      return false;
    }
    if (APP.tts && typeof APP.tts.stopUiChime === 'function') {
      APP.tts.stopUiChime(false);
    }
    if (chimeAudio && !chimeAudio.paused) {
      try { chimeAudio.pause(); } catch (_) {}
    }

    let ok = false;
    try {
      ok = Boolean(await APP.stt.start({ silentOnFailure, bypassGuard: true }));
    } catch (_) {
      ok = false;
    }
    if (!state.handsFree || myHfStartToken !== hfMicStartToken) {
      if (!state.handsFree && (state.micState === 'recording' || state.micStarting) && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel({ silent: true });
      }
      return false;
    }

    if (ok || state.micState === 'recording') {
      syncActiveRecordingState();
      return true;
    }

    if (state.micState === 'idle' && !state.micStarting && !state.generatingMsgId && !state.ttsPlayingMsgId) {
      setPhase('idle');
    }
    return false;
  }

  function handlePrimaryAction(fromUserGesture = true) {
    if (!state.handsFree) return;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (typeof lockAudioControls === 'function') lockAudioControls();

    if (fromUserGesture) {
      primeChimeAudioSync();
    }

    if (state.micState === 'recording' || phase === 'listening' || phase === 'countdown') {
      const hadSpeech = vadHasDetectedSpeech || vadHasAnyAudioEnergy || !vadRunning;
      stopCountdownVisuals();
      clearIdleTimer();
      stopMicAmbient();
      if (state.micState === 'recording') {
        if (hadSpeech && APP.stt && typeof APP.stt.stop === 'function') {
          pauseVadPolling();
          setPhase('transcribing');
          APP.stt.stop(false);
          playCloseChimeOnce();
        } else if (APP.stt && typeof APP.stt.cancel === 'function') {
          stopVad(true);
          APP.stt.cancel({ silent: true });
          playCloseChimeOnce();
          setPhase('idle');
        } else {
          stopVad(true);
          playCloseChimeOnce({ immediate: true });
          setPhase('idle');
        }
      } else {
        stopVad(true);
        setPhase('idle');
      }
      return;
    }

    if (state.micState === 'transcribing' || phase === 'transcribing') {
      pendingAutoSendTransition = false;
      if (APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel({ silent: true });
      }
      setPhase('idle');
      return;
    }

    if (phase === 'starting') {
      if (state.micStarting && (Date.now() - startingSinceTs) < 280) {
        return;
      }
      hfMicStartToken += 1;
      stopHandsFreeChime(true);
      clearTimeout(emptySttRestartTimer);
      emptySttRestartTimer = null;
      if ((state.micStarting || state.micState === 'recording') && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel({ silent: true });
      }
      setPhase('idle');
      return;
    }

    if (phase === 'idle') {
      if (document.activeElement === chatInput && chatInput && typeof chatInput.blur === 'function') {
        try { chatInput.blur(); } catch (_) {}
      }
      startHandsFreeMic({ fromUserGesture, silentOnFailure: false });
      return;
    }

    if (phase === 'thinking' || phase === 'generating') {
      // If chunk 0 already landed in paused state, resume it
      if (APP.tts && typeof APP.tts.isPaused === 'function' && APP.tts.isPaused()) {
        audioHoldPending = false;
        if (typeof APP.tts.setHoldBeforePlay === 'function') APP.tts.setHoldBeforePlay(false);
        if (typeof APP.tts.resume === 'function' && APP.tts.resume()) {
          setPhase('speaking');
          return;
        }
      }
      audioHoldPending = !audioHoldPending;
      if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
        APP.tts.setHoldBeforePlay(audioHoldPending);
      }
      hudIdleSettled = false;
      syncActionPillsUI();
      return;
    }

    if (phase === 'speaking') {
      audioHoldPending = false;
      if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
        APP.tts.setHoldBeforePlay(false);
      }
      if (APP.tts && typeof APP.tts.pause === 'function') {
        APP.tts.pause();
      }
      setPhase('audio_paused');
      return;
    }

    if (phase === 'audio_paused') {
      audioHoldPending = false;
      if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
        APP.tts.setHoldBeforePlay(false);
      }
      if (APP.tts && typeof APP.tts.resume === 'function' && APP.tts.resume()) {
        setPhase('speaking');
        return;
      }
      setPhase('idle');
      startHandsFreeMic({ fromUserGesture, silentOnFailure: false });
      return;
    }
  }

  function handleSecondaryAction(fromUserGesture = true) {
    if (!state.handsFree) return;
    if (!canSwipeDownForPhase(phase)) return;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (typeof lockAudioControls === 'function') lockAudioControls();

    if (fromUserGesture) {
      primeChimeAudioSync();
    }

    if (phase === 'listening' || phase === 'countdown') {
      if (state.micState === 'recording') {
        commitAutoSendFromCountdown();
      }
      return;
    }

    pendingAutoSendTransition = false;
    audioHoldPending = false;
    if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
      APP.tts.setHoldBeforePlay(false);
    }

    // Capture exact heard playback progress BEFORE aborting stream / stopping audio
    const wasAudioPhase = phase === 'speaking' || phase === 'audio_paused';
    const prog = (wasAudioPhase && APP.tts && typeof APP.tts.getHeardProgress === 'function')
      ? APP.tts.getHeardProgress()
      : null;
    const interruptedMsgId = (prog && prog.msgId) || state.ttsPlayingMsgId || state.generatingMsgId || null;
    const heardChars = prog ? prog.heardChars : 0;

    if (APP.chat && typeof APP.chat.abort === 'function') {
      APP.chat.abort(false, true, 'hf_interrupt');
    }
    if (interruptedMsgId && APP.chat && typeof APP.chat.markInterruptedAudio === 'function') {
      APP.chat.markInterruptedAudio(interruptedMsgId, heardChars);
    }
    if (state.ttsPlayingMsgId) {
      lastTtsEndOrStopAt = Date.now();
    }
    const hadLiveTtsForInterrupt = Boolean(wasAudioPhase || state.ttsPlayingMsgId);
    if (APP.tts && typeof APP.tts.stop === 'function') {
      APP.tts.stop('hf_interrupt');
    }
    startHandsFreeMic({ fromUserGesture, skipUnlock: hadLiveTtsForInterrupt, silentOnFailure: false });
  }

  function handleMediaAction(actionId) {
    if (!state.handsFree) return false;
    const primary = normalizeHandsFreeButton(state.handsFreeButton);
    const secondary = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, primary);
    const matchesPrimary = primary !== 'off' && primary === actionId;
    const matchesSecondary = secondary !== 'off' && secondary === actionId;
    if (!matchesPrimary && !matchesSecondary) return false;

    const now = Date.now();
    if (now - lastMediaActionTs < 340) return true;
    lastMediaActionTs = now;

    if (matchesPrimary) {
      handlePrimaryAction(false);
    } else if (matchesSecondary && canSwipeDownForPhase(phase)) {
      handleSecondaryAction(false);
    }
    return true;
  }

  /* =========================================================================
     ENTER / EXIT HANDS-FREE MODE
     ========================================================================= */
  function enterHandsFree() {
    if (state.handsFree) return;
    if (state.micState !== 'idle' || state.micStarting) return;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (typeof lockAudioControls === 'function') lockAudioControls();

    if (APP.ui) {
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
      if (typeof APP.ui.closePersonaPicker === 'function') APP.ui.closePersonaPicker();
      if (typeof APP.ui.closeVoicePicker === 'function') APP.ui.closeVoicePicker();
    }
    if (APP.drawer && typeof APP.drawer.close === 'function') APP.drawer.close();
    if (APP.history && typeof APP.history.close === 'function') APP.history.close();
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try { document.activeElement.blur(); } catch (_) {}
    }

    const isAlreadyAudioPaused = Boolean(state.ttsPlayingMsgId && state.ttsPaused);
    const willStartMicNow = Boolean(
      !isAlreadyAudioPaused &&
      !(state.ttsPlayingMsgId && !state.ttsPaused && APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) &&
      !state.generatingMsgId
    );
    if (!willStartMicNow) {
      primeChimeAudioSync();
    } else {
      primeMicAmbientAudioSync();
    }
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true, { skipSessionChange: willStartMicNow });
    }

    savedAutoTts = Boolean(state.autoTts);
    state.autoTts = true;
    state.handsFree = true;
    if (autoTtsBtn) {
      autoTtsBtn.classList.toggle('is-active', savedAutoTts);
      autoTtsBtn.setAttribute('aria-pressed', String(savedAutoTts));
    }
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;
    audioHoldPending = false;
    if (APP.tts && typeof APP.tts.setHoldBeforePlay === 'function') {
      APP.tts.setHoldBeforePlay(false);
    }
    if (overlayEl) {
      overlayEl.style.removeProperty('--hf-dock-clearance');
    }
    resetRingAnimForEnter();
    resetRingSwipeVisuals();

    domControlsLocked = false;
    document.body.classList.add('hands-free-active');
    if (bus && typeof bus.emit === 'function') {
      bus.emit('handsfree:changed', { active: true });
    }
    if (overlayEl) {
      overlayEl.classList.add('open');
      overlayEl.setAttribute('aria-hidden', 'false');
    }
    if (handsFreeBtnEl) {
      handsFreeBtnEl.classList.add('is-active');
      handsFreeBtnEl.setAttribute('aria-pressed', 'true');
    }

    if (APP.tts && typeof APP.tts.syncMediaSessionHandsFree === 'function') {
      APP.tts.syncMediaSessionHandsFree(true);
    }
    if (APP.tts && typeof APP.tts.trimMemory === 'function') {
      APP.tts.trimMemory({ preserveCurrent: true, aggressive: true });
    }

    syncPersonaTheme();
    ensureHudCanvas();
    requestAnimationFrame(() => {
      if (state.handsFree) refreshHudCanvasGeometry();
    });
    if (APP.ui) {
      APP.ui.syncAudioPanel();
      APP.ui.updateScrollBottomBtn();
    }

    if (isAlreadyAudioPaused) {
      setPhase('audio_paused');
    } else if (state.ttsPlayingMsgId && !state.ttsPaused && APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
      setPhase('speaking');
    } else if (state.generatingMsgId) {
      if (APP.chat && typeof APP.chat.syncAutoTtsForActiveGeneration === 'function') {
        APP.chat.syncAutoTtsForActiveGeneration(true);
      }
      ringAnim.whiteSpan = 0;
      setPhase('thinking');
    } else {
      startHandsFreeMic({ fromUserGesture: true, skipUnlock: true, silentOnFailure: false });
    }

    startHudLoop();
  }

  function exitHandsFree(opts = null) {
    if (!state.handsFree) return;
    const force = Boolean(opts && opts.force);
    if (!force && typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    if (typeof lockAudioControls === 'function') lockAudioControls();

    hfMicStartToken += 1;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    clearIdleTimer();
    stopMicAmbient();
    stopVad(true);
    stopCountdownVisuals();
    stopHudLoop(true);
    resetAiWaveHistory();
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;

    const wasMicRecording = state.micState === 'recording';
    const wasMicBusy = wasMicRecording || state.micState === 'transcribing' || state.micStarting;

    domControlsLocked = false;
    state.handsFree = false;
    state.autoTts = savedAutoTts;
    phase = 'idle';
    if (bus && typeof bus.emit === 'function') {
      bus.emit('handsfree:changed', { active: false });
    }

    if (autoTtsBtn) {
      autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
      autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
    }

    document.body.classList.remove('hands-free-active', 'hf-lift-pill', 'hf-input-locked', 'hf-send-allowed', 'hf-mic-locked', 'mic-starting', 'mic-recording', 'mic-transcribing');
    if (micCancelPillEl) micCancelPillEl.hidden = true;
    if (recDeckEl) recDeckEl.hidden = true;
    if (overlayEl) {
      overlayEl.classList.remove('open');
      overlayEl.setAttribute('aria-hidden', 'true');
      overlayEl.setAttribute('data-hf-phase', 'idle');
      overlayEl.style.removeProperty('--hf-dock-clearance');
    }
    if (handsFreeBtnEl) {
      handsFreeBtnEl.classList.remove('is-active');
      handsFreeBtnEl.setAttribute('aria-pressed', 'false');
    }
    syncActionPillsUI();

    if (APP.tts && typeof APP.tts.syncMediaSessionHandsFree === 'function') {
      APP.tts.syncMediaSessionHandsFree(false);
    }

    if (wasMicRecording) {
      playCloseChimeOnce();
    } else {
      micWasOpenForChime = false;
      stopHandsFreeChime(false);
    }
    if (wasMicBusy && APP.stt && typeof APP.stt.cancel === 'function') {
      APP.stt.cancel({ silent: true });
    }
    lastOpenChimedStream = null;

    if (state.micState === 'idle') {
      if (APP.stt && typeof APP.stt.applyMicLock === 'function') {
        APP.stt.applyMicLock('idle');
      } else {
        const root = appShell || document;
        root.querySelectorAll('button, input, textarea').forEach((el) => {
          if (el === micCancelPillEl || el.id === 'recStopBtn' || el.id === 'recSendBtn') return;
          el.disabled = false;
          el.removeAttribute('aria-disabled');
        });
      }
    }

    // Immediately reconcile Auto-TTS state after exiting Hands-Free (cancels pending unplayed auto-TTS when Off)
    if (APP.chat && typeof APP.chat.syncAutoTtsForActiveGeneration === 'function') {
      APP.chat.syncAutoTtsForActiveGeneration(false);
    } else if (!state.autoTts && APP.tts && typeof APP.tts.cancelPendingAuto === 'function') {
      APP.tts.cancelPendingAuto('auto_tts_off');
    }

    if (APP.tts && typeof APP.tts.trimMemory === 'function') {
      APP.tts.trimMemory({ preserveCurrent: Boolean(state.ttsPlayingMsgId), aggressive: false });
    }
    if (APP.tts && !state.ttsPlayingMsgId && (!state.generatingMsgId || !state.autoTts)) {
      if (typeof APP.tts.clearBgPrime === 'function') APP.tts.clearBgPrime();
      if (typeof APP.tts.releaseIdleAudio === 'function') APP.tts.releaseIdleAudio();
    }

    if (APP.ui) {
      APP.ui.syncAudioPanel();
      APP.ui.syncSendButton();
      APP.ui.updateComposerLayout();
      APP.ui.updateScrollBottomBtn();
    }
  }

  function toggleHandsFree() {
    if (state.handsFree) exitHandsFree();
    else enterHandsFree();
  }

  /* =========================================================================
     EXTERNAL STATE SYNC & BUS LISTENERS
     ========================================================================= */
  function syncExternalState() {
    if (!state.handsFree) return;
    syncHandsFreePillLift();
    if (state.micStarting || phase === 'starting') return;
    if (postTtsRestartTimer !== null || emptySttRestartTimer !== null) return;
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return;
    }
    if (state.micState === 'transcribing') return;
    if (pendingAutoSendTransition && !state.generatingMsgId) return;

    if (state.ttsPlayingMsgId && state.ttsPaused) {
      audioHoldPending = false;
      if (phase !== 'audio_paused') {
        setPhase('audio_paused');
      } else {
        syncComposerLockForPhase();
        syncActionPillsUI();
      }
      return;
    }

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      if (phase === 'speaking') {
        syncComposerLockForPhase();
        syncActionPillsUI();
        return;
      }
      if (APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
        setPhase('speaking');
        return;
      }
      if (state.generatingMsgId) {
        if (phase !== 'thinking') setPhase('thinking');
        else {
          syncComposerLockForPhase();
          syncActionPillsUI();
        }
      } else if (phase !== 'generating') {
        setPhase('generating');
      } else {
        syncComposerLockForPhase();
        syncActionPillsUI();
      }
      return;
    }

    if (state.generatingMsgId) {
      if (phase !== 'thinking' && phase !== 'generating') {
        setPhase('thinking');
      } else {
        syncComposerLockForPhase();
        syncActionPillsUI();
      }
      return;
    }

    if (phase === 'thinking' || phase === 'generating' || phase === 'speaking' || phase === 'audio_paused') {
      setPhase('idle');
    } else {
      syncComposerLockForPhase();
      syncActionPillsUI();
    }
  }

  bus.on('stt:state', (ev) => {
    if (!state.handsFree || !ev) return;
    if (ev.mode === 'recording') {
      syncActiveRecordingState();
    } else if (ev.mode === 'transcribing') {
      if (phase !== 'transcribing') setPhase('transcribing');
      else syncComposerLockForPhase();
    } else if (ev.mode === 'idle') {
      syncComposerLockForPhase();
    }
  });

  bus.on('stt:started', (ev) => {
    if (!state.handsFree) return;
    syncActiveRecordingState(ev && ev.stream ? ev.stream : null);
  });

  bus.on('stt:stopping', (ev) => {
    stopMicAmbient();
    lastOpenChimedStream = null;
    if (ev && (ev.background || ev.canceled)) {
      stopVad(true);
    } else {
      pauseVadPolling();
    }
    stopCountdownVisuals();
    clearIdleTimer();
    if (!state.handsFree) return;
    if (ev && ev.background) {
      micWasOpenForChime = false;
      clearPendingCloseChime();
      pendingResumeMicOnForeground = true;
      setPhase('idle');
    } else {
      // Arm deferred close chime synchronously before releaseMicStreamAndRestoreAudio settles AVAudioSession
      if (micWasOpenForChime) {
        playCloseChimeOnce();
      }
      if (!ev || !ev.canceled) {
        setPhase('transcribing');
      }
    }
  });

  bus.on('stt:recorder_stopped', () => {
    stopVad(true);
  });

  bus.on('stt:audio_restored', () => {
    if (pendingCloseChime) {
      flushPendingCloseChime(200);
    }
    if (
      state.handsFree &&
      (phase === 'idle' || phase === 'audio_paused') &&
      document.visibilityState === 'visible' &&
      APP.tts &&
      typeof APP.tts.ensureKeepalive === 'function'
    ) {
      const btnBinding = normalizeHandsFreeButton(state.handsFreeButton);
      const secBinding = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, btnBinding);
      const hasMsBind = (v) => Boolean(v && v !== 'off' && !v.startsWith('key:'));
      if (hasMsBind(btnBinding) || hasMsBind(secBinding)) {
        APP.tts.ensureKeepalive();
      }
    }
  });

  bus.on('stt:done', (ev) => {
    if (!state.handsFree) return;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    if (ev && ev.readyForAutoSend) {
      pendingAutoSendTransition = true;
      setPhase('thinking');
      return;
    }
    pendingAutoSendTransition = false;
    if (ev && ev.empty && ev.autoSend && !ev.error && !ev.canceled) {
      if (document.visibilityState === 'hidden') {
        pendingResumeMicOnForeground = true;
        setPhase('idle');
        return;
      }
      if (ringAnim.whiteAlpha <= 0.05) {
        ringAnim.whiteSpan = 1;
      }
      setPhase('starting');
      emptySttRestartTimer = setTimeout(() => {
        emptySttRestartTimer = null;
        if (!state.handsFree) return;
        if (state.micStarting || state.micState !== 'idle' || state.generatingMsgId || state.ttsPlayingMsgId) return;
        if (document.visibilityState === 'hidden') {
          pendingResumeMicOnForeground = true;
          setPhase('idle');
          return;
        }
        startHandsFreeMic({ fromUserGesture: false, silentOnFailure: true });
      }, EMPTY_STT_RESTART_DELAY_MS);
      return;
    }
    setPhase('idle');
  });

  bus.on('stt:autosend_end', (ev) => {
    pendingAutoSendTransition = false;
    if (!state.handsFree) return;
    if (!ev || !ev.started) {
      if (!state.micStarting && state.micState === 'idle' && !state.generatingMsgId && !state.ttsPlayingMsgId) {
        setPhase('idle');
      }
    }
  });

  bus.on('stt:canceled', () => {
    stopMicAmbient();
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    lastOpenChimedStream = null;
    stopVad(true);
    stopCountdownVisuals();
    clearIdleTimer();
    pendingAutoSendTransition = false;
    if (!state.handsFree) return;
    if (!state.micStarting && state.micState === 'idle' && !state.generatingMsgId && !state.ttsPlayingMsgId) {
      setPhase('idle');
    }
  });

  bus.on('tts:fetching', () => {
    if (!state.handsFree) return;
    if (phase !== 'speaking' && !state.generatingMsgId) {
      setPhase('generating');
    }
  });

  bus.on('tts:playing', () => {
    stopHandsFreeChime(false);
    if (!state.handsFree) return;
    pendingAutoSendTransition = false;
    audioHoldPending = false;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    if (phase !== 'speaking') {
      setPhase('speaking');
    }
  });

  bus.on('tts:held', () => {
    if (!state.handsFree) return;
    pendingAutoSendTransition = false;
    audioHoldPending = false;
    if (state.ttsPlayingMsgId && state.ttsPaused) {
      setPhase('audio_paused');
    }
  });

  bus.on('tts:paused', () => {
    if (!state.handsFree) return;
    audioHoldPending = false;
    if (state.ttsPlayingMsgId && state.ttsPaused) {
      setPhase('audio_paused');
      return;
    }
    if (!state.micStarting && state.micState === 'idle' && !state.generatingMsgId) {
      setPhase('idle');
    }
  });

  bus.on('tts:stopped', (ev) => {
    lastTtsEndOrStopAt = Date.now();
    if (!state.handsFree) return;
    const reason = ev && ev.reason ? String(ev.reason) : '';
    if (reason === 'hf_interrupt' || reason === 'mic_start' || reason === 'stream_start' || reason === 'switch_message') {
      return;
    }
    if (!state.micStarting && state.micState === 'idle' && !state.generatingMsgId && !state.ttsPlayingMsgId) {
      setPhase('idle');
    }
  });

  bus.on('tts:ended', () => {
    lastTtsEndOrStopAt = Date.now();
    if (!state.handsFree) return;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = setTimeout(() => {
      postTtsRestartTimer = null;
      if (!state.handsFree) return;
      const handoffActive = Boolean(
        state.generatingMsgId ||
        state.ttsPlayingMsgId ||
        (APP.tts && typeof APP.tts.hasStaged === 'function' && APP.tts.hasStaged()) ||
        (APP.tts && typeof APP.tts.isStreamActive === 'function' && APP.tts.isStreamActive())
      );
      if (handoffActive || state.micState !== 'idle') return;

      if (APP.tts && typeof APP.tts.trimMemory === 'function') {
        APP.tts.trimMemory({ preserveCurrent: false, aggressive: true });
      }

      if (document.visibilityState === 'hidden') {
        pendingResumeMicOnForeground = true;
        setPhase('idle');
        return;
      }

      startHandsFreeMic({ fromUserGesture: false, silentOnFailure: true, fromPostTts: true });
    }, POST_TTS_RESTART_DELAY_MS);
  });

  bus.on('ai:error', (ev) => {
    pendingAutoSendTransition = false;
    audioHoldPending = false;
    if (!state.handsFree) return;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    const isSameGen = Boolean(ev && ev.msgId && state.generatingMsgId === ev.msgId);
    if (
      !state.micStarting &&
      state.micState === 'idle' &&
      !state.ttsPlayingMsgId &&
      (!state.generatingMsgId || isSameGen)
    ) {
      setPhase('idle');
    }
  });

  /* =========================================================================
     DOM EVENTS: RESIZE, CIRCLE TAP, COMPOSER SEND INTERRUPT, OUTSIDE EXIT, KEYS, VISIBILITY
     ========================================================================= */
  const onViewportGeometryChange = () => {
    if (state.handsFree) {
      refreshHudCanvasGeometry();
    }
  };
  window.addEventListener('resize', onViewportGeometryChange, { passive: true });
  window.addEventListener('orientationchange', onViewportGeometryChange, { passive: true });
  if (typeof navigator !== 'undefined' && navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    try {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        if (!state.handsFree || state.micState !== 'recording') {
          stopMicAmbient();
          return;
        }
        if (!isHeadsetMicStream(getLiveMicStream())) {
          stopMicAmbient();
        }
      });
    } catch (_) {}
  }

  // Airtight capture-phase gate for the ENTIRE Hands-Free session:
  // ONLY #handsFreeRingBtn, #handsFreeBtn, and #hfMicScrim (for upper-half outside-ring exit) can receive events.
  const blockNonAllowedDuringHandsFree = (e) => {
    if (e.type === 'click' && Date.now() < suppressGhostClickUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!state.handsFree) return;
    const target = e.target;
    const isScrubTarget = Boolean(
      target &&
      ttsScrubBar &&
      (target === ttsScrubBar || ttsScrubBar.contains(target)) &&
      !(scrubPlayBtn && (target === scrubPlayBtn || scrubPlayBtn.contains(target)))
    );
    if (
      target &&
      (
        (ringBtnEl && (target === ringBtnEl || ringBtnEl.contains(target))) ||
        (handsFreeBtnEl && (target === handsFreeBtnEl || handsFreeBtnEl.contains(target))) ||
        (micScrimEl && target === micScrimEl) ||
        (e.type === 'pointerdown' && isScrubTarget)
      )
    ) {
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener('pointerdown', blockNonAllowedDuringHandsFree, true);
  document.addEventListener('click', blockNonAllowedDuringHandsFree, true);
  document.addEventListener('focusin', (e) => {
    if (!state.handsFree) return;
    const target = e.target;
    if (target === ringBtnEl || target === handsFreeBtnEl) return;
    if (target && typeof target.blur === 'function') {
      try { target.blur(); } catch (_) {}
    }
  }, true);

  if (sendBtn) {
    sendBtn.addEventListener('click', (e) => {
      if (!state.handsFree) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  if (ringBtnEl) {
    let swipePtrId = null;
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeStartTs = 0;
    let swipeActive = false;
    let swipeArmedDir = null; // 'up' | 'down' | null

    const finishRingSwipe = (commit) => {
      const wasSwiping = swipeActive;
      const dir = swipeArmedDir;
      const elapsedMs = swipeStartTs > 0 ? (Date.now() - swipeStartTs) : 0;
      swipePtrId = null;
      swipeStartTs = 0;
      swipeActive = false;
      swipeArmedDir = null;
      resetRingSwipeVisuals();

      if (wasSwiping) {
        suppressRingClickUntil = Date.now() + 420;
      }
      if (!commit || !state.handsFree || elapsedMs < HF_SWIPE_MIN_DURATION_MS) return;
      if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
      if (dir === 'up') {
        suppressGhostClickUntil = Date.now() + 420;
        exitHandsFree();
      } else if (dir === 'down' && canSwipeDownForPhase(phase)) {
        handleSecondaryAction(true);
      }
    };

    ringBtnEl.addEventListener('pointerdown', (e) => {
      if (!state.handsFree) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      swipePtrId = e.pointerId;
      swipeStartX = e.clientX;
      swipeStartY = e.clientY;
      swipeStartTs = Date.now();
      swipeActive = false;
      swipeArmedDir = null;
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (swipePtrId === null || e.pointerId !== swipePtrId) return;
      if (!state.handsFree) {
        finishRingSwipe(false);
        return;
      }
      const dx = e.clientX - swipeStartX;
      const dy = e.clientY - swipeStartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!swipeActive) {
        if (absX > 16 && absX > absY) {
          swipePtrId = null;
          return;
        }
        if (absY < HF_SWIPE_LOCK_PX || absY <= absX * 1.25) return;
        swipeActive = true;
        ringBtnEl.classList.add('is-hf-swiping');
      }

      const downAllowed = canSwipeDownForPhase(phase);
      const mostlyVertical = absY >= absX * 1.15;
      let visY = 0;
      let nextArmed = null;

      if (dy < 0) {
        const dist = -dy;
        visY = -HF_SWIPE_MAX_VISUAL_PX * (1 - Math.exp(-dist / 120));
        if (mostlyVertical && dist >= HF_SWIPE_TRIGGER_PX) nextArmed = 'up';
      } else if (dy > 0) {
        const dist = dy;
        if (downAllowed) {
          visY = HF_SWIPE_MAX_VISUAL_PX * (1 - Math.exp(-dist / 120));
          if (mostlyVertical && dist >= HF_SWIPE_TRIGGER_PX) nextArmed = 'down';
        } else {
          // Stiff micro-resistance when swipe down is unavailable in this phase
          visY = 9 * (1 - Math.exp(-dist / 42));
        }
      }

      const progress = Math.min(1, Math.abs(visY) / HF_SWIPE_MAX_VISUAL_PX);
      const scale = 1 - progress * 0.036;
      ringBtnEl.style.setProperty('--hf-swipe-y', `${visY.toFixed(1)}px`);
      ringBtnEl.style.setProperty('--hf-swipe-scale', scale.toFixed(4));

      if (nextArmed !== swipeArmedDir) {
        swipeArmedDir = nextArmed;
        if (topActionPillEl) topActionPillEl.classList.toggle('is-armed', nextArmed === 'up');
        if (bottomActionPillEl) bottomActionPillEl.classList.toggle('is-armed', nextArmed === 'down');
        if (nextArmed) {
          try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
        }
      }
    }, { passive: true });

    window.addEventListener('pointerup', (e) => {
      if (swipePtrId === null || e.pointerId !== swipePtrId) return;
      finishRingSwipe(true);
    }, { passive: true });

    window.addEventListener('pointercancel', (e) => {
      if (swipePtrId === null || e.pointerId !== swipePtrId) return;
      finishRingSwipe(false);
    }, { passive: true });

    ringBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.handsFree) return;
      if (Date.now() < suppressRingClickUntil) {
        e.preventDefault();
        return;
      }
      handlePrimaryAction(true);
    });
  }

  if (overlayEl) {
    overlayEl.addEventListener('click', (e) => {
      if (!state.handsFree) return;
      e.stopPropagation();
    });
  }

  window.addEventListener('keydown', (e) => {
    if (!state.handsFree) return;
    if (isEditableTarget(document.activeElement)) return;
    const prim = normalizeHandsFreeButton(state.handsFreeButton);
    const sec = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, prim);
    if (prim.startsWith('key:')) {
      const targetKey = prim.slice(4);
      if (e.code === targetKey || e.key === targetKey) {
        e.preventDefault();
        e.stopPropagation();
        handlePrimaryAction(true);
        return;
      }
    }
    if (sec.startsWith('key:')) {
      const targetSec = sec.slice(4);
      if (e.code === targetSec || e.key === targetSec) {
        e.preventDefault();
        e.stopPropagation();
        if (canSwipeDownForPhase(phase)) handleSecondaryAction(true);
      }
    }
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (!state.handsFree) return;
    if (document.visibilityState === 'hidden') {
      micWasOpenForChime = false;
      stopHandsFreeChime(false);
      stopMicAmbient();
      stopVad(true);
      stopHudLoop(true);
      bus.emit('memory:pressure', {
        preserveCurrent: Boolean(state.ttsPlayingMsgId && !state.ttsPaused),
        aggressive: true
      });
      if (emptySttRestartTimer !== null) {
        clearTimeout(emptySttRestartTimer);
        emptySttRestartTimer = null;
        pendingResumeMicOnForeground = true;
        setPhase('idle');
      } else if (phase === 'starting' || state.micStarting) {
        hfMicStartToken += 1;
        pendingResumeMicOnForeground = true;
        setPhase('idle');
      } else if (phase === 'listening' || phase === 'countdown') {
        pendingResumeMicOnForeground = true;
      }
      return;
    }

    if (document.visibilityState === 'visible') {
      startHudLoop();
      clearTimeout(fgResumeTimer);
      if (pendingResumeMicOnForeground && state.micState === 'idle' && !state.generatingMsgId && !state.ttsPlayingMsgId) {
        fgResumeTimer = setTimeout(() => {
          fgResumeTimer = null;
          if (!state.handsFree || document.visibilityState !== 'visible') return;
          if (!pendingResumeMicOnForeground || state.micState !== 'idle' || state.generatingMsgId || state.ttsPlayingMsgId) return;
          pendingResumeMicOnForeground = false;
          startHandsFreeMic({ fromUserGesture: false, silentOnFailure: true });
        }, 160);
      } else if (phase === 'idle' && state.micState === 'idle' && !state.generatingMsgId && !state.ttsPlayingMsgId) {
        const btnBinding = normalizeHandsFreeButton(state.handsFreeButton);
        if (btnBinding !== 'off' && !btnBinding.startsWith('key:') && APP.tts && typeof APP.tts.ensureKeepalive === 'function') {
          APP.tts.ensureKeepalive();
        }
      }
    }
  });

  APP.handsFree = {
    enter: enterHandsFree,
    exit: exitHandsFree,
    toggle: toggleHandsFree,
    isActive: () => Boolean(state.handsFree),
    getDisplayAutoTts: () => (state.handsFree ? Boolean(savedAutoTts) : Boolean(state.autoTts)),
    getPhase: () => phase,
    handleMediaAction,
    syncExternalState,
    syncPersonaTheme
  };
})(window.APP = window.APP || {});
/* hands-free */
