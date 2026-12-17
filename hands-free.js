(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { chatInput, sendBtn, micBtn, autoTtsBtn } = dom;
  const {
    clampHandsFreePauseSec, normalizeHandsFreeButton,
    normalizePersonaVisual, getActivePersona, isEditableTarget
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
  const VAD_CLICK_GUARD_MS = 140;
  const VAD_SPEECH_CONFIRM_MS = 100;
  const VAD_RESUME_SPEECH_MS = 80;
  const VAD_SILENCE_BEFORE_COUNTDOWN_MS = 750;
  const VAD_FLOOR_MIN_DB = -74;
  const VAD_FLOOR_MAX_DB = -30;
  const VAD_SPEECH_MIN_DB = -58;
  const VAD_CONTINUE_MIN_DB = -61;
  const VAD_RESUME_MIN_DB = -59;
  const WAVE_BAR_COUNT = 28;

  // C^2-continuous runner spinner physics (matches chat thinking spinner rhythm with zero midpoint/wrap hitch)
  const RUNNER_CYCLE_SEC = 1.48;
  const RUNNER_STEP_RAD = Math.PI * 1.45;
  const RUNNER_BASE_OMEGA = Math.PI * 0.92;
  const RUNNER_MIN_ARC = 0.48;

  const DEFAULT_AI_NEON = Object.freeze({
    r: 92,
    g: 200,
    b: 255,
    color: '#5cc8ff',
    glow1: 'rgba(92, 200, 255, 0.85)',
    glow2: 'rgba(92, 200, 255, 0.42)'
  });

  let phase = 'idle'; // 'idle' | 'starting' | 'listening' | 'countdown' | 'transcribing' | 'thinking' | 'generating' | 'speaking'
  let savedAutoTts = false;
  let idleTimeoutId = null;
  let countdownStartTs = 0;
  let countdownDurationMs = 4000;
  let countdownFrac = 0;
  let pendingResumeMicOnForeground = false;
  let pendingAutoSendTransition = false;
  let postTtsRestartTimer = null;
  let lastMediaActionTs = 0;
  let fgResumeTimer = null;
  let startingSinceTs = 0;

  // Passive voice-band SNR VAD state (strictly 2 nodes: MediaStreamSource -> AnalyserNode; HPF runs in pure JS)
  let vadCtx = null;
  let vadSource = null;
  let vadAnalyser = null;
  let vadFloatBuf = null;
  let vadByteBuf = null;
  let vadIntervalId = null;
  let vadStartedAt = 0;
  let vadNoiseFloorDb = -60;
  let vadFloorSeeded = false;
  let vadPreSpeechPeakDb = -120;
  let vadPreSpeechHighMs = 0;
  let vadHasDetectedSpeech = false;
  let vadHasAnyAudioEnergy = false;
  let vadVoiceAccumMs = 0;
  let vadAnyEnergyAccumMs = 0;
  let vadSilenceAccumMs = 0;
  let vadResumeAccumMs = 0;
  let vadZeroTicks = 0;
  let vadRebuiltOnce = false;
  let vadRunning = false;
  let vadLiveVoiceActive = false;
  let vadLiveSnrDb = 0;

  // Scrolling live dBFS history (bars, thin floor baseline & dashed cutoff share one auto-ranging scale)
  const vadWaveHistory = new Array(WAVE_BAR_COUNT);
  function resetWaveHistory() {
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      vadWaveHistory[i] = { db: -80, active: false };
    }
    vadLiveVoiceActive = false;
    vadLiveSnrDb = 0;
  }
  resetWaveHistory();

  // Dominant neon color cache keyed by pillBg dataUrl
  const neonColorCache = new Map();
  let neonColorReqId = 0;
  let currentAiNeon = DEFAULT_AI_NEON;

  // Retina Canvas HUD & continuous fluid ring transition state (zero blur, zero full-screen scrim, zero abrupt snaps)
  let hudCanvas = null;
  let hudCtx = null;
  let hudRafId = null;
  let hudLastCssSize = 0;
  let hudLastDpr = 0;
  let hudLastFrameMs = 0;

  const ringAnim = {
    whiteAlpha: 0,    // 0 = unified slate track, 1 = glowing white
    whiteSpan: 1,     // 0..1 angular coverage of the white arc (wipes away CCW)
    runnerAlpha: 0,   // 0..1 visibility of the smooth runner arc
    runnerTime: 0,    // continuous clock for runner arc
    aiAlpha: 0,       // 0..1 neon AI color bloom during speaking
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
  }

  /* =========================================================================
     SELF-CONTAINED HUD STYLES & RETINA CANVAS SETUP
     Zero backdrop-filter blur and zero outer scrim: outside the ring is
     completely untouched; only the interior of the circle is softly darkened.
     ========================================================================= */
  function injectDynamicHudStyles() {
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
        position: relative !important;
        z-index: 2 !important;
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
        left: -30px;
        top: -30px;
        width: calc(100% + 60px);
        height: calc(100% + 60px);
        pointer-events: none;
        display: block !important;
        z-index: 2 !important;
        transform: translate3d(0, 0, 0);
        -webkit-transform: translate3d(0, 0, 0);
      }
      body.hands-free-active.hf-send-allowed #btn-send {
        pointer-events: auto !important;
        opacity: 1 !important;
      }
      body.hands-free-active:not(.hf-send-allowed) #btn-send {
        pointer-events: none !important;
        opacity: 0.32 !important;
      }
      body.hands-free-active #micCancelPill,
      body.hands-free-active #recDeck {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `;
  }

  function ensureHudCanvas() {
    if (!ringBtnEl) return null;
    injectDynamicHudStyles();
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
      return Math.max(VAD_RESUME_MIN_DB, vadNoiseFloorDb + 4.8);
    }
    if (vadHasDetectedSpeech) {
      return Math.max(VAD_CONTINUE_MIN_DB, vadNoiseFloorDb + 4.0);
    }
    return Math.max(VAD_SPEECH_MIN_DB, vadNoiseFloorDb + 6.5);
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

  function renderHudCanvasFrame(nowMs) {
    const ctx = ensureHudCanvas();
    if (!ctx || !hudCanvas || !ringBtnEl) return;

    const btnSize = Math.round(ringBtnEl.clientWidth || 240);
    if (btnSize < 40) return;

    const dt = hudLastFrameMs > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - hudLastFrameMs) * 0.001)) : 0.016;
    hudLastFrameMs = nowMs;

    // 60fps direct audio-start detector: the very frame chunk 0 begins audible playback,
    // switch immediately out of Thinking/Generating into Speaking (drops status text & starts blue pulse).
    if (
      (phase === 'thinking' || phase === 'generating') &&
      state.ttsPlayingMsgId &&
      !state.ttsPaused &&
      APP.tts &&
      typeof APP.tts.isSpeakingRealAudio === 'function' &&
      APP.tts.isSpeakingRealAudio()
    ) {
      pendingAutoSendTransition = false;
      syncPersonaTheme();
      setPhase('speaking');
    }

    const bleed = 30;
    const cssSize = btnSize + bleed * 2;
    const dpr = Math.min(3, window.devicePixelRatio || 1);

    if (cssSize !== hudLastCssSize || dpr !== hudLastDpr) {
      hudLastCssSize = cssSize;
      hudLastDpr = dpr;
      hudCanvas.width = Math.round(cssSize * dpr);
      hudCanvas.height = Math.round(cssSize * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize * 0.5;
    const cy = cssSize * 0.5;
    const ringThickness = Math.max(22, Math.round(btnSize * 0.118));
    const R = (btnSize * 0.5) - (ringThickness * 0.52);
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
    // 0. FLUID CONTINUOUS RING TRANSITIONS + REAL-TIME VOICE & TTS AMPLITUDE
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

    // Smooth real-time user voice pulse (listening)
    const rawUserPulse = (phase === 'listening' && vadLiveVoiceActive)
      ? Math.max(0.28, Math.min(1, (vadLiveSnrDb - 3) / 17))
      : 0;
    const userRate = rawUserPulse > ringAnim.userPulse ? 16 : 7;
    ringAnim.userPulse += (rawUserPulse - ringAnim.userPulse) * Math.min(1, dt * userRate);

    // Smooth real-time AI TTS playback amplitude pulse (speaking)
    let rawAiPulse = 0;
    if (wantsAi && APP.tts && typeof APP.tts.getPlaybackLevel === 'function') {
      rawAiPulse = Math.max(0, Math.min(1, Number(APP.tts.getPlaybackLevel()) || 0));
    }
    const aiRate = rawAiPulse > ringAnim.aiPulse ? 18 : 7.5;
    ringAnim.aiPulse += (rawAiPulse - ringAnim.aiPulse) * Math.min(1, dt * aiRate);

    // ---------------------------------------------------------------------
    // 1. SEMI-TRANSPARENT DARKENED INNER DISC ONLY (OUTSIDE RING UNTOUCHED)
    // ---------------------------------------------------------------------
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 8, 13, 0.74)';
    ctx.fill();

    // ---------------------------------------------------------------------
    // 2. LAYERED RING RENDERING ON ONE UNIFIED BASE TRACK COLOR
    // ---------------------------------------------------------------------
    // Layer A: Unified resting track
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(154, 162, 182, 0.36)';
    ctx.lineWidth = ringThickness;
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
      ctx.strokeStyle = `rgba(255, 255, 255, ${(wa * (0.10 + breath * 0.07 + vp * 0.16)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 16 + vp * 10;
      ctx.lineCap = isFull ? 'butt' : 'round';
      ctx.stroke();

      ctx.beginPath();
      if (isFull) ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      else ctx.arc(cx, cy, R, startA, endA, false);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(wa * (0.19 + breath * 0.10 + vp * 0.18)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 7 + vp * 5;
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

    // Layer D: Speaking AI neon ring pulsing from REAL TTS chunk audio amplitude (sky-blue / persona neon)
    if (ringAnim.aiAlpha > 0.005) {
      const aa = easeInOutCubic(ringAnim.aiAlpha);
      const { r, g, b } = currentAiNeon || DEFAULT_AI_NEON;
      const idleBreath = 0.06 * (0.5 + 0.5 * Math.sin(tSec * 2.8));
      const ap = Math.min(1, ringAnim.aiPulse + idleBreath);
      const dynR = R + ap * 2.8;

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(aa * (0.10 + ap * 0.24)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 14 + ap * 18;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(aa * (0.22 + ap * 0.28)).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 6 + ap * 9;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, dynR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${aa.toFixed(3)})`;
      ctx.lineWidth = ringThickness + ap * 3.4;
      ctx.stroke();
    }
    ctx.restore();

    // ---------------------------------------------------------------------
    // 3. INNER STATUS LABEL & NAKED VOICE WAVE
    // ---------------------------------------------------------------------
    const maxTextW = innerR * 1.66;

    if (phase === 'speaking') {
      // No status text and no wave while AI speaks — just the darkened disc & audio-reactive neon ring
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

    const dispMinDb = Math.max(-78, vadNoiseFloorDb - 5);
    const dispMaxDb = Math.max(dispMinDb + 24, vadNoiseFloorDb + 26);
    const dbToPlotNorm = (db) => Math.max(0, Math.min(1, (db - dispMinDb) / (dispMaxDb - dispMinDb)));

    const floorNorm = dbToPlotNorm(vadNoiseFloorDb);
    const cutoffNorm = dbToPlotNorm(getActiveCutoffDb());
    const floorY = plotBottom - Math.max(1, Math.min(plotH - 2, floorNorm * plotH));
    const cutoffY = plotBottom - Math.max(3, Math.min(plotH - 2, cutoffNorm * plotH));

    ctx.save();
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

      if (sample.active) {
        ctx.fillStyle = phase === 'countdown' ? '#7dffcf' : '#ffffff';
      } else {
        ctx.fillStyle = 'rgba(176, 184, 208, 0.54)';
      }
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
    ctx.restore();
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
     DOMINANT THEMATIC NEON COLOR EXTRACTOR (PILL BACKGROUND IMAGE)
     ========================================================================= */
  function rgbToHsl(r255, g255, b255) {
    const r = r255 / 255;
    const g = g255 / 255;
    const b = b255 / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const l = (max + min) * 0.5;
    if (d === 0) return { h: 0, s: 0, l, max };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = 0;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    return { h, s, l, max };
  }

  function hslToRgb(hDeg, s, l) {
    const h = ((hDeg % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c * 0.5;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255)
    };
  }

  function extractDominantNeonColor(dataUrl) {
    if (!dataUrl) return Promise.resolve(DEFAULT_AI_NEON);
    if (neonColorCache.has(dataUrl)) {
      return Promise.resolve(neonColorCache.get(dataUrl));
    }

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const targetAspect = 358 / 82;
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

          const cw = 64;
          const ch = 20;
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
          const data = ctx.getImageData(0, 0, cw, ch).data;

          const BINS = 36;
          const binWeight = new Float64Array(BINS);
          const binCos = new Float64Array(BINS);
          const binSin = new Float64Array(BINS);
          const binSat = new Float64Array(BINS);
          const binLit = new Float64Array(BINS);

          let validPixels = 0;
          let coloredPixels = 0;

          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 140) continue;
            validPixels += 1;
            const { h, s, l, max } = rgbToHsl(data[i], data[i + 1], data[i + 2]);
            if (l < 0.12 || max < 0.16 || l > 0.90 || s < 0.16) continue;

            coloredPixels += 1;
            const lightFactor = Math.max(0.08, 1 - Math.abs(l - 0.50) * 1.35);
            const w = Math.pow(s, 1.8) * lightFactor;
            const bin = Math.min(BINS - 1, Math.floor(h / (360 / BINS)));
            const rad = (h * Math.PI) / 180;
            binWeight[bin] += w;
            binCos[bin] += Math.cos(rad) * w;
            binSin[bin] += Math.sin(rad) * w;
            binSat[bin] += s * w;
            binLit[bin] += l * w;
          }

          if (validPixels === 0 || coloredPixels < Math.max(8, validPixels * 0.03)) {
            cacheNeonColor(dataUrl, DEFAULT_AI_NEON);
            resolve(DEFAULT_AI_NEON);
            return;
          }

          let bestBin = 0;
          let bestScore = -1;
          for (let b = 0; b < BINS; b++) {
            const prev = (b + BINS - 1) % BINS;
            const next = (b + 1) % BINS;
            const score = binWeight[b] + 0.35 * (binWeight[prev] + binWeight[next]);
            if (score > bestScore) {
              bestScore = score;
              bestBin = b;
            }
          }

          if (bestScore <= 0) {
            cacheNeonColor(dataUrl, DEFAULT_AI_NEON);
            resolve(DEFAULT_AI_NEON);
            return;
          }

          const clusterBins = [(bestBin + BINS - 1) % BINS, bestBin, (bestBin + 1) % BINS];
          let sumW = 0;
          let sumCos = 0;
          let sumSin = 0;
          let sumS = 0;
          let sumL = 0;
          for (let k = 0; k < clusterBins.length; k++) {
            const idx = clusterBins[k];
            sumW += binWeight[idx];
            sumCos += binCos[idx];
            sumSin += binSin[idx];
            sumS += binSat[idx];
            sumL += binLit[idx];
          }

          let avgH = (Math.atan2(sumSin, sumCos) * 180) / Math.PI;
          if (avgH < 0) avgH += 360;
          const avgS = sumW > 0 ? (sumS / sumW) : 0.8;
          const avgL = sumW > 0 ? (sumL / sumW) : 0.55;

          const outS = Math.max(0.78, Math.min(0.98, avgS * 1.32 + 0.18));
          let outL = Math.max(0.58, Math.min(0.68, avgL * 0.36 + 0.44));
          if (avgH >= 210 && avgH <= 275) {
            outL = Math.min(0.73, outL + 0.05);
          }

          const { r, g, b } = hslToRgb(avgH, outS, outL);
          const result = Object.freeze({
            r,
            g,
            b,
            color: `rgb(${r}, ${g}, ${b})`,
            glow1: `rgba(${r}, ${g}, ${b}, 0.86)`,
            glow2: `rgba(${r}, ${g}, ${b}, 0.44)`
          });
          cacheNeonColor(dataUrl, result);
          resolve(result);
        } catch (_) {
          resolve(DEFAULT_AI_NEON);
        }
      };
      img.onerror = () => resolve(DEFAULT_AI_NEON);
      img.src = dataUrl;
    });
  }

  function cacheNeonColor(key, val) {
    if (neonColorCache.size >= 24) {
      const oldest = neonColorCache.keys().next().value;
      if (oldest !== undefined) neonColorCache.delete(oldest);
    }
    neonColorCache.set(key, val);
  }

  function applyNeonThemeVars(theme) {
    const t = theme || DEFAULT_AI_NEON;
    currentAiNeon = t;
    if (!overlayEl) return;
    overlayEl.style.setProperty('--hf-ai-color', t.color);
    overlayEl.style.setProperty('--hf-ai-glow-1', t.glow1);
    overlayEl.style.setProperty('--hf-ai-glow-2', t.glow2);
  }

  function syncPersonaTheme() {
    if (!overlayEl) return;
    const srcPersona = state.personaDraft || getActivePersona();
    const curBg = normalizePersonaVisual(srcPersona && srcPersona.pillBg);
    const dataUrl = (curBg && curBg.dataUrl) ? curBg.dataUrl : '';
    neonColorReqId += 1;
    const reqId = neonColorReqId;
    if (!dataUrl) {
      applyNeonThemeVars(DEFAULT_AI_NEON);
      return;
    }
    if (neonColorCache.has(dataUrl)) {
      applyNeonThemeVars(neonColorCache.get(dataUrl));
      return;
    }
    extractDominantNeonColor(dataUrl).then((res) => {
      if (reqId !== neonColorReqId) return;
      applyNeonThemeVars(res);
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
      setPhase('idle');
    }, HF_IDLE_TIMEOUT_MS);
  }

  function syncComposerLockForPhase() {
    if (!state.handsFree) {
      document.body.classList.remove('hf-input-locked', 'hf-send-allowed');
      return;
    }

    const isRecording = state.micState === 'recording';
    const isTranscribing = state.micState === 'transcribing' || phase === 'transcribing';
    const isGeneratingLlm = Boolean(state.generatingMsgId);
    const lockTextInput = Boolean(
      state.micState !== 'idle' ||
      phase === 'starting' ||
      phase === 'listening' ||
      phase === 'countdown' ||
      phase === 'transcribing' ||
      phase === 'thinking' ||
      phase === 'generating'
    );

    const canUseSendBtn = Boolean(
      isRecording ||
      isGeneratingLlm ||
      (!lockTextInput && state.micState === 'idle')
    ) && !isTranscribing && phase !== 'starting';

    document.body.classList.toggle('hf-input-locked', lockTextInput);
    document.body.classList.toggle('hf-send-allowed', canUseSendBtn);
    document.body.classList.remove('mic-recording', 'mic-transcribing');
    if (micCancelPillEl) micCancelPillEl.hidden = true;
    if (recDeckEl) recDeckEl.hidden = true;

    if (lockTextInput) {
      if (document.activeElement === chatInput && chatInput && typeof chatInput.blur === 'function') {
        try { chatInput.blur(); } catch (_) {}
      }
      if (chatInput) {
        chatInput.disabled = true;
        chatInput.setAttribute('aria-disabled', 'true');
      }
    } else if (state.micState === 'idle') {
      if (chatInput) {
        chatInput.disabled = false;
        chatInput.removeAttribute('aria-disabled');
      }
    }

    if (sendBtn) {
      if (canUseSendBtn) {
        sendBtn.disabled = false;
        sendBtn.removeAttribute('aria-disabled');
      } else {
        sendBtn.disabled = true;
        sendBtn.setAttribute('aria-disabled', 'true');
        sendBtn.classList.remove('ready', 'streaming');
      }
    }

    if (autoTtsBtn) {
      autoTtsBtn.disabled = true;
      autoTtsBtn.setAttribute('aria-disabled', 'true');
    }
    if (micBtn) {
      micBtn.disabled = true;
      micBtn.setAttribute('aria-disabled', 'true');
    }
    if (handsFreeBtnEl) {
      handsFreeBtnEl.disabled = false;
      handsFreeBtnEl.removeAttribute('aria-disabled');
    }
    if (ringBtnEl) {
      ringBtnEl.disabled = false;
      ringBtnEl.removeAttribute('aria-disabled');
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
    phase = nextPhase;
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

  function stopVad(closeContext = false) {
    vadRunning = false;
    if (vadIntervalId) {
      clearInterval(vadIntervalId);
      vadIntervalId = null;
    }
    disconnectVadNodes();
    if (closeContext) {
      closeVadCtx();
    } else if (vadCtx && vadCtx.state === 'running' && typeof vadCtx.suspend === 'function') {
      try { vadCtx.suspend().catch(() => {}); } catch (_) {}
    }
    vadFloatBuf = null;
    vadByteBuf = null;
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
  }

  function pushWaveSample(db, active) {
    vadWaveHistory.shift();
    vadWaveHistory.push({
      db: Number.isFinite(db) ? db : -80,
      active: Boolean(active)
    });
  }

  function computeVoiceBandMetrics(samples, len, hpCoeffs) {
    if (!samples || len < 96) return { rms: 0, peak: 0 };
    let mean = 0;
    for (let i = 0; i < len; i++) mean += samples[i];
    mean /= len;

    const { b0, b1, b2, a1, a2 } = hpCoeffs;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    let sumSq = 0;
    let peak = 0;
    const warmup = 48;

    for (let i = 0; i < len; i++) {
      const x0 = samples[i] - mean;
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
      if (i >= warmup) {
        sumSq += y0 * y0;
        const a = Math.abs(y0);
        if (a > peak) peak = a;
      }
    }
    const count = len - warmup;
    return { rms: Math.sqrt(sumSq / count), peak };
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
      vadFloatBuf = new Float32Array(vadAnalyser.fftSize);
      vadByteBuf = new Uint8Array(vadAnalyser.fftSize);
      if (vadCtx.state !== 'running' && typeof vadCtx.resume === 'function') {
        vadCtx.resume().catch(() => {});
      }
      return makeButterworthHpCoeffs(180, vadCtx.sampleRate || 48000);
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

  function attachVadToStream(stream) {
    stopVad(false);
    if (!state.handsFree || !stream) return;

    vadStartedAt = Date.now();
    vadNoiseFloorDb = -60;
    vadFloorSeeded = false;
    vadPreSpeechPeakDb = -120;
    vadPreSpeechHighMs = 0;
    vadHasDetectedSpeech = false;
    vadHasAnyAudioEnergy = false;
    vadVoiceAccumMs = 0;
    vadAnyEnergyAccumMs = 0;
    vadSilenceAccumMs = 0;
    vadResumeAccumMs = 0;
    vadZeroTicks = 0;
    vadRebuiltOnce = false;
    resetWaveHistory();

    let hpCoeffs = wirePassiveVadGraph(stream, false);
    if (!hpCoeffs) {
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
          if (nextCoeffs) hpCoeffs = nextCoeffs;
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

      const { rms, peak } = computeVoiceBandMetrics(vadFloatBuf, len, hpCoeffs);
      if (peak < 1e-6) {
        pushWaveSample(-80, false);
        vadZeroTicks += 1;
        if (vadZeroTicks >= 15 && !vadRebuiltOnce) {
          vadRebuiltOnce = true;
          vadZeroTicks = 0;
          const nextCoeffs = wirePassiveVadGraph(stream, true);
          if (nextCoeffs) hpCoeffs = nextCoeffs;
        }
        return;
      }
      vadZeroTicks = 0;

      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      const peakDb = 20 * Math.log10(Math.max(peak, 1e-6));
      const now = Date.now();
      const sinceStart = now - vadStartedAt;

      if (!vadFloorSeeded) {
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-38, db));
        vadFloorSeeded = true;
      } else if (db < vadNoiseFloorDb) {
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * 0.74 + db * 0.26);
      }

      if (sinceStart < VAD_CLICK_GUARD_MS) {
        pushWaveSample(db, false);
        return;
      }

      const snrDb = db - vadNoiseFloorDb;
      const peakSnrDb = peakDb - vadNoiseFloorDb;
      vadLiveSnrDb = snrDb;

      const isSpeechStartFrame =
        (db >= VAD_SPEECH_MIN_DB && snrDb >= 6.5) ||
        (peakDb >= -48 && peakSnrDb >= 11.5);

      const isContinueFrame =
        (db >= VAD_CONTINUE_MIN_DB && snrDb >= 4.0) ||
        (peakDb >= -51 && peakSnrDb >= 9.0);

      const isResumeFrame =
        (db >= VAD_RESUME_MIN_DB && snrDb >= 4.8) ||
        (peakDb >= -49 && peakSnrDb >= 10.0);

      const frameCrossedCutoff = phase === 'countdown'
        ? isResumeFrame
        : (vadHasDetectedSpeech ? isContinueFrame : isSpeechStartFrame);
      vadLiveVoiceActive = frameCrossedCutoff;
      pushWaveSample(db, frameCrossedCutoff);

      if (phase === 'listening' && !isContinueFrame && db > vadNoiseFloorDb) {
        vadNoiseFloorDb = Math.min(VAD_FLOOR_MAX_DB, vadNoiseFloorDb * 0.985 + db * 0.015);
      }

      if (isContinueFrame) {
        vadAnyEnergyAccumMs += VAD_POLL_MS;
        if (vadAnyEnergyAccumMs >= 80) vadHasAnyAudioEnergy = true;
      } else {
        vadAnyEnergyAccumMs = Math.max(0, vadAnyEnergyAccumMs - VAD_POLL_MS * 0.5);
      }

      const strongBoost = snrDb >= 12 ? 1.5 : 1.0;

      if (phase === 'listening') {
        if (!vadHasDetectedSpeech) {
          if (db >= VAD_SPEECH_MIN_DB) {
            if (db > vadPreSpeechPeakDb) vadPreSpeechPeakDb = db;
            vadPreSpeechHighMs += VAD_POLL_MS;
          }
          const retroSpeechDrop =
            !isContinueFrame &&
            vadPreSpeechHighMs >= 100 &&
            vadPreSpeechPeakDb >= VAD_SPEECH_MIN_DB &&
            (vadPreSpeechPeakDb - vadNoiseFloorDb) >= 8.5;

          if (isSpeechStartFrame) {
            vadVoiceAccumMs += VAD_POLL_MS * strongBoost;
            if (vadVoiceAccumMs >= VAD_SPEECH_CONFIRM_MS) {
              vadHasDetectedSpeech = true;
              vadSilenceAccumMs = 0;
              resetIdleTimer();
            }
          } else if (retroSpeechDrop) {
            vadHasDetectedSpeech = true;
            vadSilenceAccumMs = VAD_POLL_MS;
            resetIdleTimer();
          } else {
            vadVoiceAccumMs = Math.max(0, vadVoiceAccumMs - VAD_POLL_MS * 0.55);
          }
        } else {
          if (isContinueFrame) {
            vadSilenceAccumMs = 0;
            resetIdleTimer();
          } else {
            vadSilenceAccumMs += VAD_POLL_MS;
            if (vadSilenceAccumMs >= VAD_SILENCE_BEFORE_COUNTDOWN_MS) {
              startAutoSendCountdown();
            }
          }
        }
      } else if (phase === 'countdown') {
        if (isResumeFrame) {
          vadResumeAccumMs += VAD_POLL_MS * strongBoost;
          if (vadResumeAccumMs >= VAD_RESUME_SPEECH_MS) {
            vadHasDetectedSpeech = true;
            vadSilenceAccumMs = 0;
            vadResumeAccumMs = 0;
            stopCountdownVisuals();
            setPhase('listening');
          }
        } else {
          vadResumeAccumMs = Math.max(0, vadResumeAccumMs - VAD_POLL_MS * 0.5);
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
    if (stream && !vadRunning) {
      attachVadToStream(stream);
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

    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    pendingResumeMicOnForeground = false;

    const skipUnlock = Boolean(opts && opts.skipUnlock);
    if (fromUserGesture) {
      primeVadCtxSync();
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
        } else if (APP.stt && typeof APP.stt.cancel === 'function') {
          APP.stt.cancel({ silent: true });
          setPhase('idle');
        } else {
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
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    savedAutoTts = Boolean(state.autoTts);
    state.autoTts = true;
    state.handsFree = true;
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;
    resetRingAnimForEnter();

    ensureHudCanvas();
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
    clearTimeout(fgResumeTimer);
    fgResumeTimer = null;
    clearIdleTimer();
    stopVad(true);
    stopCountdownVisuals();
    stopHudLoop();
    pendingResumeMicOnForeground = false;
    pendingAutoSendTransition = false;

    const wasMicBusy = state.micState === 'recording' || state.micState === 'transcribing' || state.micStarting;

    state.handsFree = false;
    state.autoTts = savedAutoTts;
    phase = 'idle';

    document.body.classList.remove('hands-free-active', 'hf-input-locked', 'hf-send-allowed', 'mic-recording', 'mic-transcribing');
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

    if (state.micState === 'idle') {
      if (chatInput) {
        chatInput.disabled = false;
        chatInput.removeAttribute('aria-disabled');
      }
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.removeAttribute('aria-disabled');
      }
      if (micBtn) {
        micBtn.disabled = false;
        micBtn.removeAttribute('aria-disabled');
      }
      if (autoTtsBtn) {
        autoTtsBtn.disabled = false;
        autoTtsBtn.removeAttribute('aria-disabled');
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
    if (postTtsRestartTimer !== null) return;
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return;
    }
    if (state.micState === 'transcribing') return;
    if (pendingAutoSendTransition && !state.generatingMsgId) return;

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      // Once speaking has started for this active playback, NEVER revert to thinking/generating during inter-chunk swaps
      if (phase === 'speaking') {
        syncComposerLockForPhase();
        return;
      }
      if (APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
        syncPersonaTheme();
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
      pendingResumeMicOnForeground = true;
      setPhase('idle');
    } else if (!ev || !ev.canceled) {
      setPhase('transcribing');
    }
  });

  bus.on('stt:done', (ev) => {
    if (!state.handsFree) return;
    if (ev && ev.readyForAutoSend) {
      pendingAutoSendTransition = true;
      setPhase('thinking');
    } else {
      pendingAutoSendTransition = false;
      setPhase('idle');
    }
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
    // Stay cleanly on Thinking while LLM is still generating; only show Generating audio if LLM already finished
    if (phase !== 'speaking' && !state.generatingMsgId) {
      setPhase('generating');
    }
  });

  bus.on('tts:playing', () => {
    if (!state.handsFree) return;
    pendingAutoSendTransition = false;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    syncPersonaTheme();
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

      startHandsFreeMic({ fromUserGesture: false, silentOnFailure: true });
    }, 140);
  });

  /* =========================================================================
     DOM EVENTS: CIRCLE TAP, COMPOSER SEND INTERRUPT, OUTSIDE EXIT, KEYS, VISIBILITY
     ========================================================================= */
  if (sendBtn) {
    sendBtn.addEventListener('click', () => {
      if (!state.handsFree) return;
      if (phase === 'speaking' && state.micState === 'idle' && state.ttsPlayingMsgId) {
        const hasPayload = Boolean(
          (chatInput && chatInput.value.trim()) ||
          (state.pendingAttachments && state.pendingAttachments.length > 0)
        );
        if (hasPayload && APP.tts && typeof APP.tts.stop === 'function') {
          APP.tts.stop('hf_interrupt');
        }
      }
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
      if (e.target === ringBtnEl || (ringBtnEl && ringBtnEl.contains(e.target))) {
        return;
      }
      e.stopPropagation();
      if (phase === 'idle' && document.activeElement === chatInput && chatInput && typeof chatInput.blur === 'function') {
        try { chatInput.blur(); } catch (_) {}
        return;
      }
      exitHandsFree();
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
      stopVad(true);
      if (phase === 'listening' || phase === 'countdown') {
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
