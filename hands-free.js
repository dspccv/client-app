(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { appShell, chatInput, sendBtn, micBtn, autoTtsBtn } = dom;
  const {
    clampHandsFreePauseSec, normalizeHandsFreeButton,
    isEditableTarget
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
  const VAD_CHIME_GUARD_MS = 210;
  const VAD_CAL_NORMAL_MS = 140;
  const VAD_CAL_POST_TTS_MS = 180;
  const POST_TTS_RESTART_DELAY_MS = 380;
  const EMPTY_STT_RESTART_DELAY_MS = 260;
  const VAD_SPEECH_CONFIRM_MS = 140;
  const VAD_RESUME_SPEECH_MS = 90;
  const VAD_SILENCE_BEFORE_COUNTDOWN_MS = 750;
  const VAD_FLOOR_MIN_DB = -70;
  const VAD_FLOOR_MAX_DB = -36;
  const VAD_SPEECH_MIN_DB = -54.0;
  const VAD_CONTINUE_MIN_DB = -57.0;
  const VAD_RESUME_MIN_DB = -55.5;
  const VAD_VOICE_RATIO_MIN = 0.18;
  const VAD_CONT_RATIO_MIN = 0.12;
  const VAD_HARMONIC_MIN = 0.44;
  const VAD_HARMONIC_STRONG = 0.56;
  const VAD_SFM_MAX = 0.40;
  const VAD_SFM_STRONG_MAX = 0.32;
  const VAD_IMPULSE_CREST_DB = 13.0;
  const VAD_MIN_VOICED_FOR_COUNTDOWN_MS = 120;
  const WAVE_BAR_COUNT = 28;

  // C^2-continuous runner spinner physics (zero midpoint/wrap hitch)
  const RUNNER_CYCLE_SEC = 1.48;
  const RUNNER_STEP_RAD = Math.PI * 1.45;
  const RUNNER_BASE_OMEGA = Math.PI * 0.92;
  const RUNNER_MIN_ARC = 0.48;

  // Default light sky-blue neon palette for AI speaking ring & live wave graph (used when persona has no pill background)
  const AI_SKY_NEON = Object.freeze({
    r: 184,
    g: 236,
    b: 255,
    barR: 223,
    barG: 246,
    barB: 255,
    color: '#b8ecff',
    glow1: 'rgba(184, 236, 255, 0.85)',
    glow2: 'rgba(184, 236, 255, 0.42)'
  });

  // Dynamic persona pill-background theme state & LRU cache
  const AI_THEME_CACHE_MAX = 24;
  const aiThemeCache = new Map();
  let aiThemeReqId = 0;
  let aiThemeTarget = AI_SKY_NEON;
  const aiThemeCur = {
    r: AI_SKY_NEON.r,
    g: AI_SKY_NEON.g,
    b: AI_SKY_NEON.b,
    barR: AI_SKY_NEON.barR,
    barG: AI_SKY_NEON.barG,
    barB: AI_SKY_NEON.barB
  };

  let phase = 'idle'; // 'idle' | 'starting' | 'listening' | 'countdown' | 'transcribing' | 'thinking' | 'generating' | 'speaking'
  let savedAutoTts = false;
  let idleTimeoutId = null;
  let countdownStartTs = 0;
  let countdownDurationMs = 4000;
  let countdownFrac = 0;
  let pendingResumeMicOnForeground = false;
  let pendingAutoSendTransition = false;
  let postTtsRestartTimer = null;
  let emptySttRestartTimer = null;
  let lastMediaActionTs = 0;
  let fgResumeTimer = null;
  let startingSinceTs = 0;

  // Passive voice-band SNR VAD state (strictly 2 nodes: MediaStreamSource -> AnalyserNode; HPF runs in pure JS)
  let vadCtx = null;
  let vadSource = null;
  let vadAnalyser = null;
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
  let vadWarmupMs = VAD_CHIME_GUARD_MS + VAD_CAL_NORMAL_MS;
  let vadWarmupDbs = [];
  let vadNoiseFloorDb = -62;
  let vadFloorSeeded = false;
  let vadPreSpeechPeakDb = -120;
  let vadPreSpeechHighMs = 0;
  let vadSteadyMeanDb = -58;
  let vadSteadyAboveMs = 0;
  let vadDisplayCeilingDb = -36;
  let vadVisDb = -74;
  let vadHasDetectedSpeech = false;
  let vadHasAnyAudioEnergy = false;
  let vadVoiceAccumMs = 0;
  let vadVoicedHarmonicMs = 0;
  let vadAnyEnergyAccumMs = 0;
  let vadSilenceAccumMs = 0;
  let vadResumeAccumMs = 0;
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
      vadWaveHistory[i] = { db: -80, active: false };
    }
    vadLiveVoiceActive = false;
    vadLiveSnrDb = 0;
    vadVisDb = -74;
    vadDisplayCeilingDb = vadNoiseFloorDb + 26;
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

  function synthChimeDataUrl(notes, totalSec, masterPeak) {
    const sr = 24000;
    const n = Math.max(240, Math.round(sr * totalSec));
    const buf = new Float32Array(n);
    const attN = Math.max(1, Math.round(0.006 * sr));
    const relN = Math.max(1, Math.round(0.014 * sr));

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
        const e2 = Math.exp(-t / (tau * 0.42));
        const e3 = Math.exp(-t / (tau * 0.22));
        const s =
          Math.sin(2 * Math.PI * freq * t) * e1 +
          h2 * Math.sin(2 * Math.PI * freq * 2 * t) * e2 +
          h3 * Math.sin(2 * Math.PI * freq * 3 * t) * e3;
        buf[i] += gain * att * rel * s;
      }
    }

    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(buf[i]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-6) {
      const scale = masterPeak / peak;
      for (let i = 0; i < n; i++) buf[i] *= scale;
    }
    return encodeSamplesToWavDataUrl(buf, sr);
  }

  function ensureChimeAssets() {
    if (!chimeSilentUrl) {
      chimeSilentUrl = encodeSamplesToWavDataUrl(new Float32Array(240), 8000);
    }
    if (!chimeOpenUrl) {
      // Soft ascending warm droplet (E5 -> A5, 105 ms): clear "mic ready" cue without harshness
      chimeOpenUrl = synthChimeDataUrl([
        { freq: 659.25, start: 0.000, dur: 0.072, gain: 0.85, h2: 0.15, h3: 0.03, tau: 0.026 },
        { freq: 880.00, start: 0.034, dur: 0.071, gain: 1.00, h2: 0.16, h3: 0.04, tau: 0.029 }
      ], 0.105, 0.24);
    }
    if (!chimeCloseUrl) {
      // Soft descending tuck (G5 -> D5, 95 ms): unmistakably distinct from open cue
      chimeCloseUrl = synthChimeDataUrl([
        { freq: 783.99, start: 0.000, dur: 0.060, gain: 0.90, h2: 0.09, h3: 0.015, tau: 0.022 },
        { freq: 587.33, start: 0.030, dur: 0.065, gain: 0.95, h2: 0.07, h3: 0.010, tau: 0.025 }
      ], 0.095, 0.20);
    }
    if (!chimeAudio) {
      chimeAudio = new Audio();
      chimeAudio.playsInline = true;
      chimeAudio.setAttribute('playsinline', '');
      chimeAudio.preload = 'auto';
    }
  }

  // Bless dedicated chimeAudio synchronously inside user tap so post-TTS / post-countdown chimes always work on iOS
  function primeChimeAudioSync() {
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

  function playHandsFreeChime(kind) {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    try {
      ensureChimeAssets();
      if (!chimeAudio) return false;
      const targetUrl = kind === 'open' ? chimeOpenUrl : chimeCloseUrl;
      if (!targetUrl) return false;
      try {
        if (!chimeAudio.paused) chimeAudio.pause();
      } catch (_) {}
      chimeAudio.loop = false;
      chimeAudio.volume = 1.0;
      if (chimeAudio.src !== targetUrl) {
        chimeAudio.src = targetUrl;
      }
      try { chimeAudio.currentTime = 0; } catch (_) {}
      const p = chimeAudio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function playCloseChimeOnce() {
    if (!micWasOpenForChime) return;
    micWasOpenForChime = false;
    playHandsFreeChime('close');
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
      #handsFreeOverlay > :not(#handsFreeRingBtn),
      #handsFreeOverlay #handsFreeRingBtn > :not(#hfRingCanvas) {
        display: none !important;
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      #handsFreeOverlay #handsFreeRingBtn {
        --hf-ring-size: min(calc(100vw - 44px), 316px, calc(100dvh - var(--hf-dock-clearance, 188px) - max(20px, var(--safe-top, 0px)) - 36px));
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
        transform: translate3d(0, 0, 0) scale(1) !important;
        -webkit-transform: translate3d(0, 0, 0) scale(1) !important;
        transition: transform 0.14s ease !important;
      }
      #handsFreeOverlay #handsFreeRingBtn:active {
        transform: translate3d(0, 0, 0) scale(0.965) !important;
        -webkit-transform: translate3d(0, 0, 0) scale(0.965) !important;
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

      /* Fullscreen semi-transparent dark lock scrim for the ENTIRE Hands-Free session (zero blur, sits strictly UNDER ring & expanded pill / Hands-Free btn) */
      #hfMicScrim {
        position: absolute;
        inset: 0;
        z-index: 44;
        background: rgba(4, 5, 10, 0.46);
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
        z-index: 47 !important;
        opacity: 1;
        visibility: visible;
        pointer-events: auto !important;
        transition:
          opacity 0.18s ease,
          visibility 0s linear 0s;
      }

      /* Lift ring strictly above #hfMicScrim (47) while letting empty space around ring hit the lock scrim */
      body.hands-free-active #handsFreeOverlay {
        z-index: 49 !important;
        pointer-events: none !important;
      }
      body.hands-free-active #handsFreeRingBtn {
        pointer-events: auto !important;
      }

      /* Break #bottomDock stacking context for the entire Hands-Free session so composer sits under scrim (44 < 47)
         while expanded persona pill (or collapsed #handsFreeBtn alone) stays uncovered above scrim (51 > 47) */
      body.hands-free-active #bottomDock {
        z-index: auto !important;
      }
      body.hands-free-active #bottomDock::before,
      body.hands-free-active #bottomDock::after {
        z-index: 42 !important;
      }
      body.hands-free-active #composerCapsule {
        z-index: 44 !important;
        pointer-events: none !important;
      }
      body.hands-free-active #composerCapsule *,
      body.hands-free-active #topHeader,
      body.hands-free-active #topHeader *,
      body.hands-free-active #chatFeed,
      body.hands-free-active #chatFeed * {
        pointer-events: none !important;
      }
      body.hands-free-active #btn-send {
        pointer-events: none !important;
        opacity: 0.32 !important;
        background-color: transparent !important;
        color: var(--text-muted) !important;
        box-shadow: none !important;
      }

      /* Case A: Expanded persona pill stays completely uncovered above scrim (51 > 47); all controls on it disabled except #handsFreeBtn */
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) {
        z-index: 51 !important;
        pointer-events: none !important;
      }
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) #personaDockBtn {
        opacity: 1 !important;
        pointer-events: none !important;
      }
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) #audioDockBtn,
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) #ttsScrubBar,
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) #autoTtsBtn {
        opacity: 0.36 !important;
        pointer-events: none !important;
      }
      html:not(.t2-collapsed) body.hands-free-active #tier2Row:not(.is-collapsed) #handsFreeBtn {
        opacity: 1 !important;
        pointer-events: auto !important;
      }

      /* Case B: Collapsed tier-2 row sits under scrim EXCEPT #handsFreeBtn alone (51 > 47) */
      html.t2-collapsed body.hands-free-active #tier2Row,
      body.hands-free-active #tier2Row.is-collapsed {
        z-index: auto !important;
        isolation: auto !important;
        transform: none !important;
        -webkit-backface-visibility: visible !important;
        backface-visibility: visible !important;
        pointer-events: none !important;
      }
      html.t2-collapsed body.hands-free-active #tier2Row .t2-pill-shell,
      body.hands-free-active #tier2Row.is-collapsed .t2-pill-shell {
        z-index: 43 !important;
      }
      html.t2-collapsed body.hands-free-active #tier2Row .t2-agent-pair,
      body.hands-free-active #tier2Row.is-collapsed .t2-agent-pair,
      html.t2-collapsed body.hands-free-active #tier2Row #ttsScrubBar,
      body.hands-free-active #tier2Row.is-collapsed #ttsScrubBar,
      html.t2-collapsed body.hands-free-active #tier2Row #autoTtsBtn,
      body.hands-free-active #tier2Row.is-collapsed #autoTtsBtn {
        position: relative !important;
        z-index: 44 !important;
        pointer-events: none !important;
      }
      html.t2-collapsed body.hands-free-active #tier2Row .t2-modes-pair,
      body.hands-free-active #tier2Row.is-collapsed .t2-modes-pair {
        z-index: auto !important;
        pointer-events: none !important;
      }
      html.t2-collapsed body.hands-free-active #tier2Row #handsFreeBtn,
      body.hands-free-active #tier2Row.is-collapsed #handsFreeBtn {
        position: relative !important;
        z-index: 51 !important;
        opacity: 1 !important;
        pointer-events: auto !important;
      }
    `;
    hudStylesInjected = true;
  }

  let suppressGhostClickUntil = 0;

  function isUpperOutsideRingTap(clientX, clientY) {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
    const shell = appShell || document.documentElement;
    const shellRect = shell.getBoundingClientRect();
    if (!shellRect || shellRect.height <= 0) return false;

    // Upper half of the screen: from top edge down to the vertical center
    const midY = shellRect.top + shellRect.height * 0.5;
    if (clientY < shellRect.top || clientY > midY) return false;

    // Must be strictly outside BOTH the solid ring AND its semi-transparent outer glow contour
    if (ringBtnEl) {
      const rRect = ringBtnEl.getBoundingClientRect();
      if (rRect && rRect.width > 0 && rRect.height > 0) {
        const cx = rRect.left + rRect.width * 0.5;
        const cy = rRect.top + rRect.height * 0.5;
        const solidRadius = Math.max(rRect.width, rRect.height) * 0.5;
        // Semi-transparent halo extends up to ~23px past solidRadius; 26px covers both contours cleanly
        const outerHaloRadius = solidRadius + 26;
        if (Math.hypot(clientX - cx, clientY - cy) <= outerHaloRadius) {
          return false;
        }
      }
    }
    return true;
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

      let scrimPtrId = null;
      let scrimStartX = 0;
      let scrimStartY = 0;
      let scrimMoved = false;

      micScrimEl.addEventListener('pointerdown', (e) => {
        if (!state.handsFree) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();
        scrimPtrId = e.pointerId;
        scrimStartX = e.clientX;
        scrimStartY = e.clientY;
        scrimMoved = false;
      });

      micScrimEl.addEventListener('pointermove', (e) => {
        if (!state.handsFree) return;
        e.stopPropagation();
        if (scrimPtrId !== null && e.pointerId === scrimPtrId && !scrimMoved) {
          if (Math.hypot(e.clientX - scrimStartX, e.clientY - scrimStartY) > 12) {
            scrimMoved = true;
          }
        }
      });

      micScrimEl.addEventListener('pointerup', (e) => {
        if (!state.handsFree) return;
        e.preventDefault();
        e.stopPropagation();
        const isCleanTap = scrimPtrId !== null && e.pointerId === scrimPtrId && !scrimMoved;
        scrimPtrId = null;
        scrimMoved = false;
        if (isCleanTap && isUpperOutsideRingTap(e.clientX, e.clientY)) {
          suppressGhostClickUntil = Date.now() + 450;
          exitHandsFree();
        }
      });

      micScrimEl.addEventListener('pointercancel', (e) => {
        if (scrimPtrId !== null && e.pointerId === scrimPtrId) {
          scrimPtrId = null;
          scrimMoved = false;
        }
      });

      const swallowEvent = (e) => {
        if (!state.handsFree) return;
        e.preventDefault();
        e.stopPropagation();
      };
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
    }
  }

  function ensureHudCanvas() {
    if (!ringBtnEl) return null;
    injectDynamicHudStyles();
    ensureMicScrim();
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

  function getActiveCutoffDb() {
    if (phase === 'countdown') {
      return Math.max(VAD_RESUME_MIN_DB, vadNoiseFloorDb + 6.0);
    }
    if (vadHasDetectedSpeech) {
      return Math.max(VAD_CONTINUE_MIN_DB, vadNoiseFloorDb + 5.0);
    }
    const postTtsExtra = (vadIsPostTts && (Date.now() - vadStartedAt) < vadWarmupMs + 800) ? 2.0 : 0;
    return Math.max(VAD_SPEECH_MIN_DB, vadNoiseFloorDb + 8.0 + postTtsExtra);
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
    const ringThickness = Math.max(22, Math.round(hudBtnSize * 0.118));
    const R = (hudBtnSize * 0.5) - (ringThickness * 0.52);
    const innerR = Math.max(36, R - ringThickness * 0.5);
    const tSec = nowMs * 0.001;

    let remCountdownSec = 0;
    if (phase === 'countdown') {
      const elapsed = Math.max(0, Date.now() - countdownStartTs);
      countdownFrac = countdownDurationMs > 0 ? Math.min(1, elapsed / countdownDurationMs) : 1;
      remCountdownSec = Math.max(0, (countdownDurationMs - elapsed) / 1000);
      if (countdownFrac >= 1) {
        commitAutoSendFromCountdown();
        return;
      }
    }

    // ---------------------------------------------------------------------
    // 0. FLUID CONTINUOUS RING TRANSITIONS + LIVE VOICE / TTS ENVELOPE
    // ---------------------------------------------------------------------
    const wantsSpinner = isSpinnerPhase(phase);
    const wantsAi = phase === 'speaking';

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
      ctx.strokeStyle = `rgba(255, 255, 255, ${(wa * (0.16 + breath * 0.08 + vp * 0.18)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 18 + vp * 12;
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

    // Smoothly track active persona AI theme color (instant snap while AI ring is hidden)
    if (ringAnim.aiAlpha <= 0.01) {
      aiThemeCur.r = aiThemeTarget.r;
      aiThemeCur.g = aiThemeTarget.g;
      aiThemeCur.b = aiThemeTarget.b;
      aiThemeCur.barR = aiThemeTarget.barR;
      aiThemeCur.barG = aiThemeTarget.barG;
      aiThemeCur.barB = aiThemeTarget.barB;
    } else {
      const themeLerp = Math.min(1, dt * 8.0);
      aiThemeCur.r += (aiThemeTarget.r - aiThemeCur.r) * themeLerp;
      aiThemeCur.g += (aiThemeTarget.g - aiThemeCur.g) * themeLerp;
      aiThemeCur.b += (aiThemeTarget.b - aiThemeCur.b) * themeLerp;
      aiThemeCur.barR += (aiThemeTarget.barR - aiThemeCur.barR) * themeLerp;
      aiThemeCur.barG += (aiThemeTarget.barG - aiThemeCur.barG) * themeLerp;
      aiThemeCur.barB += (aiThemeTarget.barB - aiThemeCur.barB) * themeLerp;
    }

    // Layer D: Speaking AI neon ring in persona thematic color (fallback #b8ecff), pulsing from real TTS amplitude
    if (ringAnim.aiAlpha > 0.005) {
      const aa = easeInOutCubic(ringAnim.aiAlpha);
      const r = Math.round(aiThemeCur.r);
      const g = Math.round(aiThemeCur.g);
      const b = Math.round(aiThemeCur.b);
      const idleBreath = 0.06 * (0.5 + 0.5 * Math.sin(tSec * 2.8));
      const ap = Math.min(1, ringAnim.aiPulse + idleBreath);
      const dynR = R + ap * 2.8;

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(aa * (0.16 + ap * 0.28)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 18 + ap * 21;
      ctx.lineCap = 'butt';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${aa.toFixed(3)})`;
      ctx.lineWidth = ringThickness + ap * 3.2;
      ctx.lineCap = 'butt';
      ctx.stroke();
    }

    // ---------------------------------------------------------------------
    // 3. INNER STATUS LABEL & LIVE VOICE WAVE (BOTH USER & AI MODEL)
    // ---------------------------------------------------------------------
    const maxTextW = innerR * 1.66;

    if (phase === 'speaking') {
      // No status text during AI playback — centered 28-bar scrolling voice graph in persona thematic color
      const r = Math.round(aiThemeCur.r);
      const g = Math.round(aiThemeCur.g);
      const b = Math.round(aiThemeCur.b);
      const barActiveColor = `rgb(${Math.round(aiThemeCur.barR)}, ${Math.round(aiThemeCur.barG)}, ${Math.round(aiThemeCur.barB)})`;
      const barIdleColor = `rgba(${r}, ${g}, ${b}, 0.38)`;
      const plotW = Math.round(innerR * 1.46);
      const plotH = Math.max(32, Math.round(innerR * 0.46));
      const plotX = cx - plotW * 0.5;
      const plotY = cy - plotH * 0.5;
      const plotBottom = plotY + plotH;

      // Subtle hairline baseline
      ctx.beginPath();
      ctx.moveTo(plotX, Math.round(plotBottom) - 0.5);
      ctx.lineTo(plotX + plotW, Math.round(plotBottom) - 0.5);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
      ctx.lineWidth = 1;
      ctx.stroke();

      const step = plotW / WAVE_BAR_COUNT;
      const barW = Math.max(2.0, step * 0.56);
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const val = aiWaveHistory[i] || 0;
        const h = Math.max(2.5, Math.min(plotH, val * plotH));
        const bx = plotX + i * step + (step - barW) * 0.5;
        const by = plotBottom - h;

        ctx.fillStyle = val >= 0.16 ? barActiveColor : barIdleColor;
        drawRoundedRectPath(ctx, bx, by, barW, h, barW * 0.5);
        ctx.fill();
      }
      return;
    }

    if (phase === 'idle') {
      drawFittedCenterText(ctx, 'Tap to start', cx, cy, maxTextW, 19.5, '500', 'rgba(232, 236, 244, 0.90)');
      return;
    }

    if (phase === 'starting') {
      drawFittedCenterText(ctx, 'Listening', cx, cy, maxTextW, 19, '500', 'rgba(240, 244, 252, 0.90)');
      return;
    }

    if (wantsSpinner) {
      drawFittedCenterText(ctx, getStatusLabelForPhase(phase), cx, cy, maxTextW, 19, '500', 'rgba(240, 243, 252, 0.94)');
      return;
    }

    // phase === 'listening' || phase === 'countdown'
    const statusY = phase === 'countdown' ? (cy - innerR * 0.34) : (cy - innerR * 0.22);
    drawFittedCenterText(ctx, 'Listening', cx, statusY, maxTextW, 19, '500', 'rgba(248, 250, 255, 0.96)');

    if (phase === 'countdown' && remCountdownSec > 0.05) {
      drawFittedCenterText(
        ctx,
        `${remCountdownSec.toFixed(1)}s`,
        cx,
        cy - innerR * 0.13,
        maxTextW,
        14.5,
        '600',
        'rgba(125, 255, 207, 0.94)'
      );
    }

    const plotW = Math.round(innerR * 1.44);
    const plotH = Math.max(30, Math.round(innerR * 0.44));
    const plotX = cx - plotW * 0.5;
    const plotY = cy + Math.round(innerR * 0.06);
    const plotBottom = plotY + plotH;

    const dispMinDb = Math.max(-75, vadNoiseFloorDb - 3);
    const baseCeilDb = Math.min(-6, vadNoiseFloorDb + 26);
    vadDisplayCeilingDb = Math.max(baseCeilDb, vadDisplayCeilingDb - dt * 6.0);
    const dispMaxDb = Math.max(dispMinDb + 24, vadDisplayCeilingDb);
    const dbToPlotNorm = (db) => {
      const u = Math.max(0, Math.min(1, (db - dispMinDb) / (dispMaxDb - dispMinDb)));
      return u;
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
    const loop = (now) => {
      if (!state.handsFree) {
        hudRafId = null;
        return;
      }
      renderHudCanvasFrame(now);
      hudRafId = requestAnimationFrame(loop);
    };
    hudRafId = requestAnimationFrame(loop);
  }

  function stopHudLoop() {
    if (hudRafId !== null) {
      cancelAnimationFrame(hudRafId);
      hudRafId = null;
    }
    hudLastFrameMs = 0;
    if (hudCtx && hudCanvas) {
      hudCtx.setTransform(1, 0, 0, 1, 0, 0);
      hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
    }
  }

  /* =========================================================================
     PERSONA PILL BACKGROUND DOMINANT THEMATIC COLOR EXTRACTOR
     Downscales to 72x24 center-cover crop, filters blacks/whites/grays, clusters
     via circular 36-bin smoothed hue histogram with chroma & mid-lightness weighting,
     and tunes HSL + Rec.709 perceptual luminance for crisp OLED neon glow.
     Works identically whether the tier-2 persona pill is expanded or collapsed.
     ========================================================================= */
  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) * 0.5;
    const d = max - min;
    if (d < 1e-6) return { h: 0, s: 0, l, c: 0 };
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
    return { h: (h + 360) % 360, s, l, c: d };
  }

  function hslToRgb(h, s, l) {
    const hn = (((h % 360) + 360) % 360) / 360;
    if (s <= 1e-6) {
      const v = Math.round(Math.max(0, Math.min(1, l)) * 255);
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      let x = t;
      if (x < 0) x += 1;
      if (x > 1) x -= 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return {
      r: Math.round(Math.max(0, Math.min(1, hue2rgb(hn + 1 / 3))) * 255),
      g: Math.round(Math.max(0, Math.min(1, hue2rgb(hn))) * 255),
      b: Math.round(Math.max(0, Math.min(1, hue2rgb(hn - 1 / 3))) * 255)
    };
  }

  function rgbRelativeLuma(r, g, b) {
    const lin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  function rgbToHex(r, g, b) {
    const hex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
    return `#${hex(r)}${hex(g)}${hex(b)}`;
  }

  function buildNeonPaletteFromHsl(h, avgS, avgL, isMonochrome) {
    let rgb;
    let barRgb;
    if (isMonochrome) {
      const s = Math.min(0.22, Math.max(0.08, avgS * 0.55));
      const l = 0.80;
      rgb = hslToRgb(h, s, l);
      barRgb = hslToRgb(h, Math.min(0.26, s + 0.04), 0.90);
    } else {
      const s = Math.max(0.64, Math.min(0.92, 0.66 + (avgS - 0.22) * 0.40));
      let l = Math.max(0.60, Math.min(0.72, 0.61 + Math.max(0, avgL - 0.30) * 0.24));
      rgb = hslToRgb(h, s, l);
      const y = rgbRelativeLuma(rgb.r, rgb.g, rgb.b);
      if (y < 0.25) {
        let lo = l;
        let hi = 0.76;
        for (let iter = 0; iter < 8; iter++) {
          const mid = (lo + hi) * 0.5;
          const probe = hslToRgb(h, s, mid);
          if (rgbRelativeLuma(probe.r, probe.g, probe.b) < 0.25) lo = mid;
          else hi = mid;
        }
        l = (lo + hi) * 0.5;
        rgb = hslToRgb(h, s, l);
      } else if (y > 0.68) {
        let lo = 0.52;
        let hi = l;
        for (let iter = 0; iter < 8; iter++) {
          const mid = (lo + hi) * 0.5;
          const probe = hslToRgb(h, s, mid);
          if (rgbRelativeLuma(probe.r, probe.g, probe.b) > 0.68) hi = mid;
          else lo = mid;
        }
        l = (lo + hi) * 0.5;
        rgb = hslToRgb(h, s, l);
      }
      barRgb = hslToRgb(h, Math.min(0.96, s + 0.04), Math.min(0.90, l + 0.14));
    }

    return Object.freeze({
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      barR: barRgb.r,
      barG: barRgb.g,
      barB: barRgb.b,
      color: rgbToHex(rgb.r, rgb.g, rgb.b),
      glow1: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.85)`,
      glow2: `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.42)`
    });
  }

  function extractDominantThemeFromImageData(data, width, height) {
    const BINS = 36;
    const makeBins = () => ({
      w: new Float64Array(BINS),
      cos: new Float64Array(BINS),
      sin: new Float64Array(BINS),
      s: new Float64Array(BINS),
      l: new Float64Array(BINS),
      c: new Float64Array(BINS),
      count: 0
    });

    const primary = makeBins();
    const darkChroma = makeBins();
    let validPixels = 0;
    let monoW = 0;
    let monoCos = 0;
    let monoSin = 0;
    let monoS = 0;
    let monoL = 0;

    const invW = width > 1 ? 1 / (width - 1) : 0;
    const invH = height > 1 ? 1 / (height - 1) : 0;

    for (let y = 0; y < height; y++) {
      const dy = (y * invH - 0.5) * 2;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const a = data[idx + 3];
        if (a < 160) continue;
        validPixels += 1;

        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const maxC = Math.max(r, g, b);
        const { h, s, l, c } = rgbToHsl(r, g, b);

        // Reject blown highlights & pure whites
        if (l > 0.92 || (l > 0.86 && s < 0.22)) continue;

        const dx = (x * invW - 0.5) * 2;
        const spatialW = 0.85 + 0.30 * Math.max(0, 1 - 0.45 * (dx * dx + dy * dy));
        const rad = h * (Math.PI / 180);
        const cosH = Math.cos(rad);
        const sinH = Math.sin(rad);
        const bin = Math.floor(h / 10) % BINS;

        // Primary thematic pixels: excludes crushed blacks, near-whites, and muddy grays
        if (l >= 0.10 && maxC >= 26 && s >= 0.15 && c >= 0.08) {
          const lWeight = Math.max(0.15, 1 - Math.abs(l - 0.50) * 1.45);
          const cWeight = Math.pow(c, 1.35) * (0.35 + 0.65 * s);
          const w = cWeight * lWeight * spatialW;
          primary.w[bin] += w;
          primary.cos[bin] += w * cosH;
          primary.sin[bin] += w * sinH;
          primary.s[bin] += w * s;
          primary.l[bin] += w * l;
          primary.c[bin] += w * c;
          primary.count += 1;
        } else if (l >= 0.05 && l < 0.10 && maxC >= 16 && s >= 0.22 && c >= 0.04) {
          // Moody dark-neon backup bucket (only used when primary chromatic area is tiny)
          const w = Math.pow(c, 1.15) * s * spatialW;
          darkChroma.w[bin] += w;
          darkChroma.cos[bin] += w * cosH;
          darkChroma.sin[bin] += w * sinH;
          darkChroma.s[bin] += w * s;
          darkChroma.l[bin] += w * l;
          darkChroma.c[bin] += w * c;
          darkChroma.count += 1;
        } else if (l >= 0.12 && l <= 0.88) {
          const mw = spatialW * (0.4 + 0.6 * (1 - Math.abs(l - 0.5)));
          monoW += mw;
          monoCos += mw * cosH;
          monoSin += mw * sinH;
          monoS += mw * s;
          monoL += mw * l;
        }
      }
    }

    if (validPixels === 0) return AI_SKY_NEON;

    const minChromaPixels = Math.max(6, Math.floor(validPixels * 0.02));
    const bucket = primary.count >= minChromaPixels
      ? primary
      : (darkChroma.count >= minChromaPixels ? darkChroma : null);

    if (bucket) {
      let bestBin = 0;
      let bestScore = -1;
      for (let i = 0; i < BINS; i++) {
        const prev = (i + BINS - 1) % BINS;
        const next = (i + 1) % BINS;
        const score = bucket.w[prev] * 0.25 + bucket.w[i] * 0.50 + bucket.w[next] * 0.25;
        if (score > bestScore) {
          bestScore = score;
          bestBin = i;
        }
      }

      if (bestScore > 0) {
        let sumW = 0;
        let sumCos = 0;
        let sumSin = 0;
        let sumS = 0;
        let sumL = 0;
        let sumC = 0;
        for (let off = -2; off <= 2; off++) {
          const idx = (bestBin + off + BINS) % BINS;
          const bw = bucket.w[idx];
          if (bw <= 0) continue;
          const kernel = off === 0 ? 1.0 : (Math.abs(off) === 1 ? 0.72 : 0.38);
          sumW += bw * kernel;
          sumCos += bucket.cos[idx] * kernel;
          sumSin += bucket.sin[idx] * kernel;
          sumS += bucket.s[idx] * kernel;
          sumL += bucket.l[idx] * kernel;
          sumC += bucket.c[idx] * kernel;
        }
        if (sumW > 1e-6) {
          const meanH = ((Math.atan2(sumSin, sumCos) * 180) / Math.PI + 360) % 360;
          const meanS = sumS / sumW;
          const meanL = sumL / sumW;
          const meanC = sumC / sumW;
          if (meanC >= 0.04) {
            return buildNeonPaletteFromHsl(meanH, meanS, meanL, false);
          }
        }
      }
    }

    if (monoW > 1e-6) {
      const mH = (Math.hypot(monoCos, monoSin) > 1e-5)
        ? (((Math.atan2(monoSin, monoCos) * 180) / Math.PI + 360) % 360)
        : 210;
      return buildNeonPaletteFromHsl(mH, monoS / monoW, monoL / monoW, true);
    }

    return AI_SKY_NEON;
  }

  function extractPillBgTheme(dataUrl) {
    if (!dataUrl) return Promise.resolve(AI_SKY_NEON);
    if (aiThemeCache.has(dataUrl)) {
      return Promise.resolve(aiThemeCache.get(dataUrl));
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const cw = 72;
          const ch = 24;
          const targetAspect = cw / ch;
          const imgAspect = nw / nh;

          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (imgAspect > targetAspect) {
            sw = nh * targetAspect;
            sx = (nw - sw) * 0.5;
          } else {
            sh = nw / targetAspect;
            sy = (nh - sh) * 0.5;
          }

          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            resolve(AI_SKY_NEON);
            return;
          }
          ctx.imageSmoothingEnabled = true;
          try { ctx.imageSmoothingQuality = 'medium'; } catch (_) {}
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);

          const imgData = ctx.getImageData(0, 0, cw, ch);
          const theme = extractDominantThemeFromImageData(imgData.data, cw, ch);
          if (aiThemeCache.size >= AI_THEME_CACHE_MAX) {
            const firstKey = aiThemeCache.keys().next().value;
            if (firstKey !== undefined) aiThemeCache.delete(firstKey);
          }
          aiThemeCache.set(dataUrl, theme);
          resolve(theme);
        } catch (_) {
          resolve(AI_SKY_NEON);
        }
      };
      img.onerror = () => resolve(AI_SKY_NEON);
      img.src = dataUrl;
    });
  }

  function getActivePillBgDataUrl() {
    const src = (state.personaDraft && typeof state.personaDraft === 'object')
      ? state.personaDraft
      : (core && typeof core.getActivePersona === 'function' ? core.getActivePersona() : null);
    if (!src || !src.pillBg) return '';
    const norm = (core && typeof core.normalizePersonaVisual === 'function')
      ? core.normalizePersonaVisual(src.pillBg)
      : src.pillBg;
    return (norm && typeof norm.dataUrl === 'string') ? norm.dataUrl : '';
  }

  function applyAiThemePalette(theme) {
    const next = theme || AI_SKY_NEON;
    aiThemeTarget = next;
    if (ringAnim.aiAlpha <= 0.01) {
      aiThemeCur.r = next.r;
      aiThemeCur.g = next.g;
      aiThemeCur.b = next.b;
      aiThemeCur.barR = next.barR;
      aiThemeCur.barG = next.barG;
      aiThemeCur.barB = next.barB;
    }
    if (overlayEl) {
      overlayEl.style.setProperty('--hf-ai-color', next.color);
      overlayEl.style.setProperty('--hf-ai-glow-1', next.glow1);
      overlayEl.style.setProperty('--hf-ai-glow-2', next.glow2);
    }
  }

  function syncPersonaTheme() {
    aiThemeReqId += 1;
    const reqId = aiThemeReqId;
    const dataUrl = getActivePillBgDataUrl();
    if (!dataUrl) {
      applyAiThemePalette(AI_SKY_NEON);
      return;
    }
    if (aiThemeCache.has(dataUrl)) {
      applyAiThemePalette(aiThemeCache.get(dataUrl));
      return;
    }
    extractPillBgTheme(dataUrl).then((theme) => {
      if (reqId !== aiThemeReqId) return;
      applyAiThemePalette(theme);
    });
  }

  /* =========================================================================
     RING UI, PHASE MANAGEMENT & COMPOSER SEND/STOP LOCKING
     ========================================================================= */
  function stopCountdownVisuals() {
    countdownFrac = 0;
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
      stopVad(false);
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
      document.body.classList.remove('hf-input-locked', 'hf-send-allowed', 'hf-mic-locked');
      return;
    }

    ensureMicScrim();
    document.body.classList.add('hf-input-locked');
    document.body.classList.remove('hf-mic-locked', 'hf-send-allowed', 'mic-recording', 'mic-transcribing');
    if (micCancelPillEl) micCancelPillEl.hidden = true;
    if (recDeckEl) recDeckEl.hidden = true;

    const ae = document.activeElement;
    if (ae && ae !== ringBtnEl && ae !== handsFreeBtnEl && typeof ae.blur === 'function') {
      try { ae.blur(); } catch (_) {}
    }

    // Lock EVERY interactive control inside #appShell for the entire Hands-Free session except ring & #handsFreeBtn
    const root = appShell || document;
    root.querySelectorAll('button, input, textarea').forEach((el) => {
      if (el === ringBtnEl || el === handsFreeBtnEl) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      el.disabled = true;
      el.setAttribute('aria-disabled', 'true');
    });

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
    return 'Tap to start';
  }

  function setPhase(nextPhase) {
    const prevPhase = phase;
    phase = nextPhase;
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
      ringBtnEl.setAttribute('aria-label', label || 'Hands Free speaking');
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

    if (
      state.handsFree &&
      nextPhase === 'idle' &&
      document.visibilityState === 'visible' &&
      APP.tts &&
      typeof APP.tts.ensureKeepalive === 'function'
    ) {
      const btnBinding = normalizeHandsFreeButton(state.handsFreeButton);
      if (btnBinding !== 'off' && !btnBinding.startsWith('key:')) {
        APP.tts.ensureKeepalive();
      }
    }
  }

  /* =========================================================================
     PASSIVE ADAPTIVE VAD & AUTO-SEND COUNTDOWN
     ========================================================================= */
  function disconnectVadNodes() {
    if (vadSource) {
      try { vadSource.disconnect(); } catch (_) {}
      vadSource = null;
    }
    if (vadAnalyser) {
      try { vadAnalyser.disconnect(); } catch (_) {}
      vadAnalyser = null;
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
      if (vadCtx.state === 'suspended' && typeof vadCtx.resume === 'function') {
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
    resetWaveHistory();
  }

  function startAutoSendCountdown() {
    if (!state.handsFree || state.micState !== 'recording' || phase !== 'listening') return;
    const pauseSec = clampHandsFreePauseSec(state.handsFreePauseSec);
    countdownDurationMs = pauseSec * 1000;
    countdownStartTs = Date.now();
    countdownFrac = 0;
    vadResumeAccumMs = 0;
    setPhase('countdown');
  }

  function commitAutoSendFromCountdown() {
    if (!state.handsFree || state.micState !== 'recording') return;
    ringAnim.whiteSpan = 0;
    ringAnim.whiteAlpha = 0;
    stopVad(false);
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

  function computeSpectralFlatness(analyser, freqBuf, sampleRate, fftSize) {
    if (!analyser || !freqBuf || typeof analyser.getFloatFrequencyData !== 'function') {
      return 0.35;
    }
    analyser.getFloatFrequencyData(freqBuf);
    const binCount = freqBuf.length;
    if (binCount < 16) return 0.35;
    const sr = Math.max(8000, Number(sampleRate) || 48000);
    const df = sr / Math.max(256, Number(fftSize) || 1024);
    const b0 = Math.max(1, Math.floor(250 / df));
    const b1 = Math.min(binCount - 1, Math.ceil(3200 / df));
    if (b1 <= b0) return 0.35;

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
    if (maxDb <= -119 || sumPow <= 1e-18) return 0.35;
    const meanDb = sumDb / n;
    const meanPow = sumPow / n;
    const sfm = Math.pow(10, meanDb * 0.1) / Math.max(meanPow, 1e-18);
    return Math.max(0, Math.min(1, sfm));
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
      hp: makeButterworthHpCoeffs(150, sampleRate),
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
      vadSource.connect(vadAnalyser);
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
    // Keep vadCtx running (do NOT call suspend() right before resume() to avoid WebKit CoreAudio race on Turn 2+)
    stopVad(false, true);
    if (!state.handsFree || !stream) return;

    const postTts = Boolean(opts && opts.postTts);
    const chimeGuard = Math.max(0, Number(opts && opts.chimeGuardMs) || 0);
    vadStartedAt = Date.now();
    vadIsPostTts = postTts;
    vadChimeGuardMs = chimeGuard;
    vadWarmupMs = chimeGuard + (postTts ? VAD_CAL_POST_TTS_MS : VAD_CAL_NORMAL_MS);
    vadWarmupDbs = [];
    vadNoiseFloorDb = -62;
    vadFloorSeeded = false;
    vadPreSpeechPeakDb = -120;
    vadPreSpeechHighMs = 0;
    vadSteadyMeanDb = -62;
    vadSteadyAboveMs = 0;
    vadDisplayCeilingDb = -36;
    vadVisDb = -74;
    vadHasDetectedSpeech = false;
    vadHasAnyAudioEnergy = false;
    vadVoiceAccumMs = 0;
    vadVoicedHarmonicMs = 0;
    vadAnyEnergyAccumMs = 0;
    vadSilenceAccumMs = 0;
    vadResumeAccumMs = 0;
    vadZeroTicks = 0;
    vadRebuiltOnce = false;
    resetWaveHistory();

    let filterCoeffs = wirePassiveVadGraph(stream, false);
    if (!filterCoeffs) {
      stopVad(false);
      return;
    }

    vadRunning = true;

    vadIntervalId = setInterval(() => {
      if (!state.handsFree || state.micState !== 'recording' || !vadAnalyser || !vadCtx) {
        stopVad(false);
        return;
      }

      if (phase === 'countdown' && Date.now() - countdownStartTs >= countdownDurationMs) {
        commitAutoSendFromCountdown();
        return;
      }

      if (vadCtx.state !== 'running') {
        if (typeof vadCtx.resume === 'function') {
          vadCtx.resume().catch(() => {});
        }
        pushWaveSample(-80, false);
        vadZeroTicks += 1;
        if (vadZeroTicks >= 15 && !vadRebuiltOnce) {
          vadRebuiltOnce = true;
          vadZeroTicks = 0;
          const nextCoeffs = wirePassiveVadGraph(stream, true);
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
        vadZeroTicks += 1;
        if (vadZeroTicks >= 15 && !vadRebuiltOnce) {
          vadRebuiltOnce = true;
          vadZeroTicks = 0;
          const nextCoeffs = wirePassiveVadGraph(stream, true);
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
        vadDisplayCeilingDb = Math.min(-4, db + 3);
      }

      // Phase 2: Short clean room noise calibration after chime decay
      if (sinceStart < vadWarmupMs) {
        if (db > -74) {
          vadWarmupDbs.push(db);
          if (vadWarmupDbs.length >= 2) {
            const sorted = vadWarmupDbs.slice().sort((a, b) => a - b);
            const p25 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.25))];
            vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-40, p25));
          }
        }
        pushWaveSample(vadVisDb, false);
        return;
      }

      if (!vadFloorSeeded) {
        if (vadWarmupDbs.length > 0) {
          const sorted = vadWarmupDbs.slice().sort((a, b) => a - b);
          // 25th percentile of post-chime valid frames (> -74 dB): locks onto quiet room floor even if user begins speaking early
          const p25 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.25))];
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-40, p25));
        } else {
          vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-40, db));
        }
        vadSteadyMeanDb = vadNoiseFloorDb;
        vadDisplayCeilingDb = Math.max(vadDisplayCeilingDb, vadNoiseFloorDb + 26);
        vadFloorSeeded = true;
      } else if (db > -74 && db < vadNoiseFloorDb) {
        // Very gentle downward floor follower so brief quiet lulls never drag thresholds down during countdown
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * 0.96 + db * 0.04);
      }

      const snrDb = db - vadNoiseFloorDb;
      vadLiveSnrDb = snrDb;

      // Soft HF-hiss rejector: cloth rustle & airy sighs sit at voiceRatio ~0.01-0.06; real speech sits at 0.45-0.97
      const isVoicedSpectral = voiceRatio >= VAD_VOICE_RATIO_MIN;
      const isContSpectral = voiceRatio >= VAD_CONT_RATIO_MIN;

      const cutoffDb = getActiveCutoffDb();
      const isSpeechStartFrame = db >= cutoffDb && isVoicedSpectral;
      const isContinueFrame = db >= cutoffDb && isContSpectral;
      const isResumeFrame = db >= cutoffDb && isVoicedSpectral;

      // Amplitude-independent voicing gate: separates periodic speech vowels from aperiodic coughs/knocks
      const spectralFlatness = (db >= cutoffDb - 4 && isContSpectral)
        ? computeSpectralFlatness(vadAnalyser, vadFreqFloatBuf, vadSampleRate, vadAnalyser.fftSize)
        : 1.0;
      const isStrongHarmonic =
        harmonicity >= VAD_HARMONIC_STRONG &&
        spectralFlatness <= VAD_SFM_STRONG_MAX;
      const isVoicedHarmonic =
        (harmonicity >= VAD_HARMONIC_MIN && spectralFlatness <= VAD_SFM_MAX) ||
        (harmonicity >= 0.60 && spectralFlatness <= 0.48);
      const isImpulseBurst = crestDb >= VAD_IMPULSE_CREST_DB && !isStrongHarmonic;
      const isCleanVoicedFrame = isVoicedHarmonic && !isImpulseBurst;

      const frameCrossedCutoff = phase === 'countdown'
        ? (isResumeFrame && isCleanVoicedFrame)
        : (vadHasDetectedSpeech ? isContinueFrame : (isSpeechStartFrame && isCleanVoicedFrame));
      vadLiveVoiceActive = frameCrossedCutoff;
      pushWaveSample(vadVisDb, frameCrossedCutoff);

      // Adapt noise floor slowly upward ONLY during quiet non-speech listening (NEVER during countdown so user speech cannot lock itself out)
      if (phase === 'listening' && !isContinueFrame && db > vadNoiseFloorDb && db < vadNoiseFloorDb + 6.0) {
        vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * 0.985 + db * 0.015);
      }

      // Anti-trap: if steady low-variance ambient noise (fan / late CoreAudio ramp) sits above floor before speech, adapt upward
      if (phase === 'listening' && !vadHasDetectedSpeech && db > vadNoiseFloorDb && Math.abs(db - vadSteadyMeanDb) < 2.2) {
        vadSteadyAboveMs += VAD_POLL_MS;
        if (vadSteadyAboveMs >= 900) {
          vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * 0.90 + db * 0.10);
        }
      } else {
        vadSteadyAboveMs = 0;
      }
      vadSteadyMeanDb = vadSteadyMeanDb * 0.8 + db * 0.2;

      if (isContinueFrame) {
        vadAnyEnergyAccumMs += VAD_POLL_MS;
        if (vadAnyEnergyAccumMs >= 80) vadHasAnyAudioEnergy = true;
      } else {
        vadAnyEnergyAccumMs = Math.max(0, vadAnyEnergyAccumMs - VAD_POLL_MS * 0.5);
      }

      // Only boost confirmation speed for genuine harmonic speech, never for impulsive cough/knock bursts
      const strongBoost = (snrDb >= 13.0 && isStrongHarmonic && !isImpulseBurst) ? 1.35 : 1.0;

      if (phase === 'listening') {
        if (!vadHasDetectedSpeech) {
          if (!vadIsPostTts && isVoicedSpectral && isCleanVoicedFrame && db >= VAD_SPEECH_MIN_DB) {
            if (db > vadPreSpeechPeakDb) vadPreSpeechPeakDb = db;
            vadPreSpeechHighMs += VAD_POLL_MS;
          } else {
            vadPreSpeechHighMs = Math.max(0, vadPreSpeechHighMs - VAD_POLL_MS * 0.75);
            if (vadPreSpeechHighMs <= 0) vadPreSpeechPeakDb = -120;
          }
          // Retroactive catch ONLY on user-initiated mic start with sustained voiced harmonic content
          const retroSpeechDrop =
            !vadIsPostTts &&
            !isContinueFrame &&
            vadPreSpeechHighMs >= 120 &&
            vadPreSpeechPeakDb >= VAD_SPEECH_MIN_DB &&
            (vadPreSpeechPeakDb - vadNoiseFloorDb) >= 9.5;

          if (isSpeechStartFrame) {
            const frameWeight = isCleanVoicedFrame ? strongBoost : (isImpulseBurst ? 0.20 : 0.35);
            vadVoiceAccumMs += VAD_POLL_MS * frameWeight;
            if (isCleanVoicedFrame) {
              vadVoicedHarmonicMs += isStrongHarmonic ? VAD_POLL_MS : Math.round(VAD_POLL_MS * 0.8);
            }
            if (vadVoiceAccumMs >= VAD_SPEECH_CONFIRM_MS) {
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
            vadVoiceAccumMs = Math.max(0, vadVoiceAccumMs - VAD_POLL_MS * 0.55);
            vadVoicedHarmonicMs = Math.max(0, vadVoicedHarmonicMs - VAD_POLL_MS * 0.45);
          }
        } else {
          if (isContinueFrame) {
            vadSilenceAccumMs = 0;
            if (isCleanVoicedFrame) {
              vadVoicedHarmonicMs = Math.min(2000, vadVoicedHarmonicMs + (isStrongHarmonic ? VAD_POLL_MS : Math.round(VAD_POLL_MS * 0.8)));
            }
            resetIdleTimer();
          } else {
            vadSilenceAccumMs += VAD_POLL_MS;
            if (vadSilenceAccumMs >= VAD_SILENCE_BEFORE_COUNTDOWN_MS) {
              if (vadVoicedHarmonicMs >= VAD_MIN_VOICED_FOR_COUNTDOWN_MS) {
                startAutoSendCountdown();
              } else {
                // Reject aperiodic cough / impulse burst without leaving Listening
                vadHasDetectedSpeech = false;
                vadVoiceAccumMs = 0;
                vadVoicedHarmonicMs = 0;
                vadSilenceAccumMs = 0;
                vadPreSpeechHighMs = 0;
                vadPreSpeechPeakDb = -120;
              }
            }
          }
        }
      } else if (phase === 'countdown') {
        if (isResumeFrame) {
          const resumeWeight = isCleanVoicedFrame ? strongBoost : (isImpulseBurst ? 0.15 : 0.25);
          vadResumeAccumMs += VAD_POLL_MS * resumeWeight;
          if (vadResumeAccumMs >= VAD_RESUME_SPEECH_MS) {
            vadHasDetectedSpeech = true;
            vadVoicedHarmonicMs = Math.max(vadVoicedHarmonicMs, VAD_MIN_VOICED_FOR_COUNTDOWN_MS);
            vadSilenceAccumMs = 0;
            vadResumeAccumMs = 0;
            stopCountdownVisuals();
            setPhase('listening');
          }
        } else {
          // Gentle decay bridges brief consonant dips inside a word while still rejecting isolated micro-rustles
          vadResumeAccumMs = Math.max(0, vadResumeAccumMs - VAD_POLL_MS * 0.40);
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
    document.body.classList.remove('mic-recording', 'mic-transcribing');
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
    let playedOpenChime = false;
    if (stream && stream !== lastOpenChimedStream) {
      lastOpenChimedStream = stream;
      micWasOpenForChime = true;
      playedOpenChime = playHandsFreeChime('open');
    }
    if (stream && !vadRunning) {
      const isPostTts = pendingPostTtsVad;
      pendingPostTtsVad = false;
      attachVadToStream(stream, {
        postTts: isPostTts,
        chimeGuardMs: playedOpenChime ? VAD_CHIME_GUARD_MS : 0
      });
    }
    return true;
  }

  async function startHandsFreeMic(opts = null) {
    if (!state.handsFree) return false;
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return true;
    }
    if (state.micStarting) return true;
    const silentOnFailure = Boolean(opts && opts.silentOnFailure);
    const fromUserGesture = Boolean(opts && opts.fromUserGesture);
    pendingPostTtsVad = Boolean(opts && opts.fromPostTts);

    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    pendingResumeMicOnForeground = false;

    const skipUnlock = Boolean(opts && opts.skipUnlock);
    if (fromUserGesture) {
      primeVadCtxSync();
      primeChimeAudioSync();
      if (!skipUnlock && APP.tts && typeof APP.tts.unlockSync === 'function') {
        APP.tts.unlockSync(true);
      }
    }
    startingSinceTs = Date.now();
    if (ringAnim.whiteAlpha <= 0.05) {
      ringAnim.whiteSpan = 1;
    }
    setPhase('starting');

    if (state.ttsPlayingMsgId && APP.tts && typeof APP.tts.stop === 'function') {
      APP.tts.stop('hf_interrupt');
    }

    if (!APP.stt || typeof APP.stt.start !== 'function') {
      setPhase('idle');
      return false;
    }

    let ok = false;
    try {
      ok = Boolean(await APP.stt.start({ silentOnFailure }));
    } catch (_) {
      ok = false;
    }
    if (!state.handsFree) return false;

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

    if (fromUserGesture) {
      primeVadCtxSync();
      primeChimeAudioSync();
    }

    if (state.micState === 'recording' || phase === 'listening' || phase === 'countdown') {
      const hadSpeech = vadHasDetectedSpeech || vadHasAnyAudioEnergy || !vadRunning;
      stopVad(false);
      stopCountdownVisuals();
      clearIdleTimer();
      if (state.micState === 'recording') {
        if (hadSpeech && APP.stt && typeof APP.stt.stop === 'function') {
          setPhase('transcribing');
          APP.stt.stop(false);
          playCloseChimeOnce();
        } else if (APP.stt && typeof APP.stt.cancel === 'function') {
          APP.stt.cancel({ silent: true });
          playCloseChimeOnce();
          setPhase('idle');
        } else {
          playCloseChimeOnce();
          setPhase('idle');
        }
      } else {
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
      if (state.micStarting && (Date.now() - startingSinceTs) < 4000) {
        return;
      }
      clearTimeout(emptySttRestartTimer);
      emptySttRestartTimer = null;
      if (state.micStarting && APP.stt && typeof APP.stt.cancel === 'function') {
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
      if (APP.chat && typeof APP.chat.abort === 'function') {
        APP.chat.abort(false, true);
      }
      if (APP.tts && typeof APP.tts.stop === 'function') {
        APP.tts.stop('hf_interrupt');
      }
      startHandsFreeMic({ fromUserGesture, silentOnFailure: false });
      return;
    }

    if (phase === 'speaking') {
      if (APP.tts && typeof APP.tts.stop === 'function') {
        APP.tts.stop('hf_interrupt');
      }
      startHandsFreeMic({ fromUserGesture, silentOnFailure: false });
    }
  }

  function handleMediaAction(actionId) {
    if (!state.handsFree) return false;
    const binding = normalizeHandsFreeButton(state.handsFreeButton);
    if (binding === 'off' || binding !== actionId) return false;
    const now = Date.now();
    if (now - lastMediaActionTs < 340) return true;
    lastMediaActionTs = now;
    handlePrimaryAction(false);
    return true;
  }

  /* =========================================================================
     ENTER / EXIT HANDS-FREE MODE
     ========================================================================= */
  function enterHandsFree() {
    if (state.handsFree) return;
    if (state.micState !== 'idle' || state.micStarting) return;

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

    primeVadCtxSync();
    primeChimeAudioSync();
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    savedAutoTts = Boolean(state.autoTts);
    state.autoTts = true;
    state.handsFree = true;
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;
    resetRingAnimForEnter();

    document.body.classList.add('hands-free-active');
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

    syncPersonaTheme();
    ensureHudCanvas();
    if (APP.ui) {
      APP.ui.syncAudioPanel();
      APP.ui.updateScrollBottomBtn();
    }

    if (state.ttsPlayingMsgId && !state.ttsPaused && APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
      setPhase('speaking');
    } else if (state.generatingMsgId) {
      ringAnim.whiteSpan = 0;
      setPhase('thinking');
    } else {
      startHandsFreeMic({ fromUserGesture: true, skipUnlock: true, silentOnFailure: false });
    }

    startHudLoop();
  }

  function exitHandsFree() {
    if (!state.handsFree) return;

    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    clearIdleTimer();
    stopVad(true);
    stopCountdownVisuals();
    stopHudLoop();
    resetAiWaveHistory();
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;

    const wasMicRecording = state.micState === 'recording';
    const wasMicBusy = wasMicRecording || state.micState === 'transcribing' || state.micStarting;

    state.handsFree = false;
    state.autoTts = savedAutoTts;
    phase = 'idle';

    document.body.classList.remove('hands-free-active', 'hf-input-locked', 'hf-send-allowed', 'hf-mic-locked', 'mic-recording', 'mic-transcribing');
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

    if (APP.tts && typeof APP.tts.syncMediaSessionHandsFree === 'function') {
      APP.tts.syncMediaSessionHandsFree(false);
    }

    if (wasMicBusy && APP.stt && typeof APP.stt.cancel === 'function') {
      APP.stt.cancel({ silent: true });
    }
    if (wasMicRecording) {
      playCloseChimeOnce();
    } else {
      micWasOpenForChime = false;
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

    if (APP.tts && !state.ttsPlayingMsgId && !state.generatingMsgId) {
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
    if (state.micStarting || phase === 'starting') return;
    if (postTtsRestartTimer !== null || emptySttRestartTimer !== null) return;
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return;
    }
    if (state.micState === 'transcribing') return;
    if (pendingAutoSendTransition && !state.generatingMsgId) return;

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      if (phase === 'speaking') {
        syncComposerLockForPhase();
        return;
      }
      if (APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
        setPhase('speaking');
        return;
      }
      if (state.generatingMsgId) {
        if (phase !== 'thinking') setPhase('thinking');
        else syncComposerLockForPhase();
      } else if (phase !== 'generating') {
        setPhase('generating');
      } else {
        syncComposerLockForPhase();
      }
      return;
    }

    if (state.generatingMsgId) {
      if (phase !== 'thinking' && phase !== 'generating') {
        setPhase('thinking');
      } else {
        syncComposerLockForPhase();
      }
      return;
    }

    if (phase === 'thinking' || phase === 'generating' || phase === 'speaking') {
      setPhase('idle');
    } else {
      syncComposerLockForPhase();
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
    stopVad(false);
    stopCountdownVisuals();
    clearIdleTimer();
    if (!state.handsFree) return;
    if (ev && ev.background) {
      micWasOpenForChime = false;
      pendingResumeMicOnForeground = true;
      setPhase('idle');
    } else {
      // Catches external track-ended / stop events; deduplicated via micWasOpenForChime
      if (micWasOpenForChime) {
        setTimeout(() => playCloseChimeOnce(), 0);
      }
      if (!ev || !ev.canceled) {
        setPhase('transcribing');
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
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    stopVad(false);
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
    if (!state.handsFree) return;
    pendingAutoSendTransition = false;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(emptySttRestartTimer);
    emptySttRestartTimer = null;
    if (phase !== 'speaking') {
      setPhase('speaking');
    }
  });

  bus.on('tts:paused', () => {
    if (!state.handsFree) return;
    if (!state.micStarting && state.micState === 'idle' && !state.generatingMsgId) {
      setPhase('idle');
    }
  });

  bus.on('tts:stopped', (ev) => {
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

      if (document.visibilityState === 'hidden') {
        pendingResumeMicOnForeground = true;
        setPhase('idle');
        return;
      }

      startHandsFreeMic({ fromUserGesture: false, silentOnFailure: true, fromPostTts: true });
    }, POST_TTS_RESTART_DELAY_MS);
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
    if (
      target &&
      (
        (ringBtnEl && (target === ringBtnEl || ringBtnEl.contains(target))) ||
        (handsFreeBtnEl && (target === handsFreeBtnEl || handsFreeBtnEl.contains(target))) ||
        (micScrimEl && target === micScrimEl)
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
    ringBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!state.handsFree) return;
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
    const binding = normalizeHandsFreeButton(state.handsFreeButton);
    if (!binding.startsWith('key:')) return;
    if (isEditableTarget(document.activeElement)) return;
    const targetKey = binding.slice(4);
    if (e.code === targetKey || e.key === targetKey) {
      e.preventDefault();
      e.stopPropagation();
      handlePrimaryAction(true);
    }
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (!state.handsFree) return;
    if (document.visibilityState === 'hidden') {
      micWasOpenForChime = false;
      stopVad(true);
      if (emptySttRestartTimer !== null) {
        clearTimeout(emptySttRestartTimer);
        emptySttRestartTimer = null;
        pendingResumeMicOnForeground = true;
        setPhase('idle');
      } else if (phase === 'listening' || phase === 'countdown') {
        pendingResumeMicOnForeground = true;
      }
      return;
    }

    if (document.visibilityState === 'visible') {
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
    getPhase: () => phase,
    handleMediaAction,
    syncExternalState,
    syncPersonaTheme
  };
})(window.APP = window.APP || {});
/* hands-free */
