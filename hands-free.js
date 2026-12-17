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
  const WAVE_DB_MIN = -74;
  const WAVE_DB_MAX = -20;
  const WAVE_BAR_COUNT = 26;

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
  let vadLastDb = WAVE_DB_MIN;

  // Scrolling live voice waveform buffer for the HUD visualizer
  const vadWaveHistory = new Array(WAVE_BAR_COUNT);
  function resetWaveHistory() {
    for (let i = 0; i < WAVE_BAR_COUNT; i++) {
      vadWaveHistory[i] = { norm: 0, active: false };
    }
    vadLiveVoiceActive = false;
    vadLiveSnrDb = 0;
    vadLastDb = WAVE_DB_MIN;
  }
  resetWaveHistory();

  // Dominant neon color cache keyed by pillBg dataUrl
  const neonColorCache = new Map();
  let neonColorReqId = 0;
  let currentAiNeon = DEFAULT_AI_NEON;

  // Retina Canvas HUD state (completely bypasses iOS Safari SVG filter/transform repaint bugs)
  let hudCanvas = null;
  let hudCtx = null;
  let hudRafId = null;
  let hudLastCssSize = 0;
  let hudLastDpr = 0;
  let hudSubTextCache = '';

  /* =========================================================================
     SELF-CONTAINED HUD STYLES & RETINA CANVAS SETUP
     Injected into <head> so HUD renders & #btn-send locks work even if index.html is cached
     ========================================================================= */
  function injectDynamicHudStyles() {
    if (document.getElementById('hfDynamicHudStyles')) return;
    const style = document.createElement('style');
    style.id = 'hfDynamicHudStyles';
    style.textContent = `
      #handsFreeOverlay .hf-ring-svg {
        display: none !important;
      }
      #handsFreeOverlay #handsFreeRingBtn {
        position: relative !important;
        display: flex !important;
        align-items: center !important;
        justify-content: center !important;
        overflow: visible !important;
        opacity: 1 !important;
        pointer-events: auto !important;
        transform: scale(1) !important;
        transition: transform 0.14s ease !important;
      }
      #handsFreeOverlay #handsFreeRingBtn:active {
        transform: scale(0.965) !important;
      }
      #handsFreeOverlay #hfRingCanvas {
        position: absolute;
        left: -26px;
        top: -26px;
        width: calc(100% + 52px);
        height: calc(100% + 52px);
        pointer-events: none;
        display: block;
        z-index: 1;
      }
      #handsFreeOverlay .hf-ring-center {
        position: relative;
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        max-width: 66%;
        padding: 0 6px;
        pointer-events: none;
        transition: transform 0.18s ease;
      }
      #handsFreeOverlay:not([data-hf-phase="idle"]) .hf-ring-center {
        transform: translateY(-20px);
      }
      #handsFreeOverlay[data-hf-phase="idle"] .hf-ring-center {
        transform: translateY(0);
      }
      #handsFreeOverlay .hf-ring-status {
        font-size: 19px;
        font-weight: 500;
        line-height: 1.22;
        letter-spacing: -0.015em;
        color: rgba(246, 248, 255, 0.96);
        text-shadow: 0 2px 14px rgba(0, 0, 0, 0.92);
      }
      #handsFreeOverlay .hf-ring-sub {
        margin-top: 3px;
        font-size: 14.5px;
        font-weight: 600;
        line-height: 1.18;
        font-variant-numeric: tabular-nums;
        color: rgba(218, 224, 240, 0.88);
        text-shadow: 0 1px 10px rgba(0, 0, 0, 0.9);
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
    document.head.appendChild(style);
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

  function dbToWaveNorm(db) {
    return Math.max(0, Math.min(1, (db - WAVE_DB_MIN) / (WAVE_DB_MAX - WAVE_DB_MIN)));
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

  function setSubTextFast(txt) {
    if (!subTextEl || txt === hudSubTextCache) return;
    hudSubTextCache = txt;
    subTextEl.textContent = txt;
  }

  function renderHudCanvasFrame(nowMs) {
    const ctx = ensureHudCanvas();
    if (!ctx || !hudCanvas || !ringBtnEl) return;

    const btnSize = Math.round(ringBtnEl.clientWidth || 240);
    if (btnSize < 40) return;

    const bleed = 26;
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

    // Update countdown fraction using Date.now() (immune to WebKit rAF timestamp drift)
    if (phase === 'countdown') {
      const elapsed = Math.max(0, Date.now() - countdownStartTs);
      countdownFrac = countdownDurationMs > 0 ? Math.min(1, elapsed / countdownDurationMs) : 1;
      const remSec = Math.max(0, (countdownDurationMs - elapsed) / 1000);
      setSubTextFast(remSec > 0.05 ? `${remSec.toFixed(1)}s` : '');
      if (countdownFrac >= 1) {
        commitAutoSendFromCountdown();
        return;
      }
    } else if (phase === 'listening') {
      setSubTextFast(vadHasDetectedSpeech ? (vadLiveVoiceActive ? 'Voice' : 'Listening') : '');
    } else {
      setSubTextFast('');
    }

    // ---------------------------------------------------------------------
    // 1. OUTER NEON DONUT RING
    // ---------------------------------------------------------------------
    ctx.save();
    if (phase === 'idle') {
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(154, 160, 178, 0.66)';
      ctx.lineWidth = ringThickness;
      ctx.stroke();
    } else if (phase === 'listening') {
      const breath = 0.5 + 0.5 * Math.sin(tSec * 3.1);
      const voiceBoost = vadLiveVoiceActive ? Math.min(1, Math.max(0.35, (vadLiveSnrDb - 3) / 16)) : 0;

      // Soft multi-pass outer white neon halo (works reliably on every iOS GPU)
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.12 + breath * 0.08 + voiceBoost * 0.14).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 16 + voiceBoost * 8;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.22 + breath * 0.12 + voiceBoost * 0.16).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 7 + voiceBoost * 4;
      ctx.stroke();

      // Core pure white ring
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = ringThickness + voiceBoost * 2.2;
      ctx.stroke();
    } else if (phase === 'countdown') {
      // Base glowing white ring
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = ringThickness + 11;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = ringThickness;
      ctx.stroke();

      // Counter-clockwise gray sweep starting at 12 o'clock, eating away the white ring
      if (countdownFrac > 0.002) {
        const startA = -Math.PI * 0.5;
        const endA = startA - Math.PI * 2 * countdownFrac;
        ctx.beginPath();
        ctx.arc(cx, cy, R, startA, endA, true);
        ctx.strokeStyle = '#6c7284';
        ctx.lineWidth = ringThickness + 2.4;
        ctx.lineCap = 'butt';
        ctx.stroke();
      }
    } else if (phase === 'speaking') {
      const { r, g, b } = currentAiNeon || DEFAULT_AI_NEON;
      const pulse = 0.5 + 0.5 * Math.sin(tSec * 3.6);

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.15 + pulse * 0.14).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 18 + pulse * 6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.28 + pulse * 0.16).toFixed(3)})`;
      ctx.lineWidth = ringThickness + 8 + pulse * 3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.lineWidth = ringThickness + pulse * 1.5;
      ctx.stroke();
    } else {
      // starting | transcribing | thinking | generating -> breathing matte gray + orbiting arc
      const breathe = 0.55 + 0.24 * (0.5 + 0.5 * Math.sin(tSec * 3.8));
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(154, 160, 178, ${breathe.toFixed(3)})`;
      ctx.lineWidth = ringThickness;
      ctx.stroke();

      const spinA = -Math.PI * 0.5 + tSec * 2.8;
      ctx.beginPath();
      ctx.arc(cx, cy, R, spinA, spinA + 0.85);
      ctx.strokeStyle = 'rgba(236, 240, 252, 0.55)';
      ctx.lineWidth = ringThickness;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();

    // ---------------------------------------------------------------------
    // 2. LIVE VOICE WAVE + NOISE-FLOOR & CUTOFF THRESHOLD VISUALIZER
    // ---------------------------------------------------------------------
    if (phase === 'idle') return;

    const waveW = Math.round(innerR * 1.38);
    const waveH = Math.max(30, Math.round(innerR * 0.44));
    const waveX = cx - waveW * 0.5;
    const waveY = cy + Math.round(innerR * 0.17);
    const wavePadX = 6;
    const wavePadY = 5;
    const plotX = waveX + wavePadX;
    const plotY = waveY + wavePadY;
    const plotW = Math.max(20, waveW - wavePadX * 2);
    const plotH = Math.max(16, waveH - wavePadY * 2);
    const plotBottom = plotY + plotH;

    ctx.save();
    // Subtle translucent dark pill backing so wave & cutoff line pop cleanly
    drawRoundedRectPath(ctx, waveX, waveY, waveW, waveH, 10);
    ctx.fillStyle = 'rgba(10, 11, 17, 0.52)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const step = plotW / WAVE_BAR_COUNT;
    const barW = Math.max(1.8, step * 0.56);

    if (phase === 'listening' || phase === 'countdown') {
      const floorNorm = dbToWaveNorm(vadNoiseFloorDb);
      const cutoffNorm = dbToWaveNorm(getActiveCutoffDb());
      const floorH = Math.max(0, Math.min(plotH, floorNorm * plotH));
      const cutoffY = plotBottom - Math.max(2, Math.min(plotH - 2, cutoffNorm * plotH));

      // Shaded ambient room noise floor band
      if (floorH > 1) {
        ctx.fillStyle = 'rgba(130, 138, 162, 0.16)';
        ctx.fillRect(plotX, plotBottom - floorH, plotW, floorH);
      }

      // 26 scrolling live microphone bars (oldest left -> newest right)
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const sample = vadWaveHistory[i] || { norm: 0, active: false };
        const h = Math.max(2.5, Math.min(plotH, sample.norm * plotH));
        const bx = plotX + i * step + (step - barW) * 0.5;
        const by = plotBottom - h;

        if (sample.active) {
          ctx.fillStyle = phase === 'countdown' ? '#8cffd6' : '#ffffff';
        } else {
          ctx.fillStyle = 'rgba(160, 168, 190, 0.52)';
        }
        drawRoundedRectPath(ctx, bx, by, barW, h, barW * 0.5);
        ctx.fill();
      }

      // Live dashed cutoff threshold line (crossing this line = voice detected / countdown canceled)
      ctx.beginPath();
      ctx.setLineDash([4, 3]);
      ctx.moveTo(plotX, Math.round(cutoffY) + 0.5);
      ctx.lineTo(plotX + plotW, Math.round(cutoffY) + 0.5);
      ctx.strokeStyle = phase === 'countdown'
        ? 'rgba(140, 255, 214, 0.78)'
        : 'rgba(255, 206, 112, 0.82)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (phase === 'speaking') {
      const { r, g, b } = currentAiNeon || DEFAULT_AI_NEON;
      const midY = plotY + plotH * 0.5;
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const p = i / (WAVE_BAR_COUNT - 1);
        const env = Math.sin(p * Math.PI);
        const w1 = Math.sin(tSec * 6.4 + i * 0.52);
        const w2 = Math.cos(tSec * 4.1 - i * 0.34);
        const amp = (0.24 + 0.76 * Math.abs(w1 * 0.62 + w2 * 0.38)) * env;
        const h = Math.max(3, amp * plotH * 0.92);
        const bx = plotX + i * step + (step - barW) * 0.5;
        drawRoundedRectPath(ctx, bx, midY - h * 0.5, barW, h, barW * 0.5);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.55 + amp * 0.45).toFixed(3)})`;
        ctx.fill();
      }
    } else {
      // starting | transcribing | thinking | generating -> calm traveling bar pulse
      const midY = plotY + plotH * 0.5;
      const focusIdx = ((tSec * 14) % WAVE_BAR_COUNT);
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const dist = Math.min(Math.abs(i - focusIdx), WAVE_BAR_COUNT - Math.abs(i - focusIdx));
        const bump = Math.max(0, 1 - dist / 4.5);
        const h = 3 + bump * (plotH * 0.58);
        const bx = plotX + i * step + (step - barW) * 0.5;
        drawRoundedRectPath(ctx, bx, midY - h * 0.5, barW, h, barW * 0.5);
        ctx.fillStyle = `rgba(194, 200, 218, ${(0.28 + bump * 0.62).toFixed(3)})`;
        ctx.fill();
      }
    }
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
    if (hudCtx && hudCanvas) {
      hudCtx.setTransform(1, 0, 0, 1, 0, 0);
      hudCtx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
    }
  }

  /* =========================================================================
     DOMINANT THEMATIC NEON COLOR EXTRACTOR (PILL BACKGROUND IMAGE)
     Downscales to 64x20 matching pill aspect, trims near-black/white/gray,
     clusters HSL hues with saturation/mid-lightness weighting, boosts to neon.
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
    setSubTextFast('');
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

    // Send/Stop button in composer is genuinely pressable whenever it performs a valid action:
    // - recording (Send immediately without waiting for auto-send pause)
    // - LLM generating (Stop button aborts generation cleanly)
    // - idle or speaking (Send typed text / attachments)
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
    if (p === 'starting') return 'Starting…';
    if (p === 'listening') return 'Listening';
    if (p === 'countdown') return 'Sending…';
    if (p === 'transcribing') return 'Transcribing…';
    if (p === 'thinking') return 'Thinking…';
    if (p === 'generating') return 'Generating audio…';
    if (p === 'speaking') return 'Speaking';
    return 'Tap to start';
  }

  function setPhase(nextPhase) {
    phase = nextPhase;
    if (overlayEl) {
      overlayEl.setAttribute('data-hf-phase', nextPhase);
    }
    if (statusTextEl) {
      statusTextEl.textContent = getStatusLabelForPhase(nextPhase);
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

  // Create & unlock a single long-lived AudioContext synchronously inside user tap (no destination sink)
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
    setSubTextFast(`${pauseSec.toFixed(1)}s`);
  }

  function commitAutoSendFromCountdown() {
    if (!state.handsFree || state.micState !== 'recording') return;
    stopVad(false);
    stopCountdownVisuals();
    clearIdleTimer();
    setPhase('transcribing');
    if (APP.stt && typeof APP.stt.stop === 'function') {
      APP.stt.stop(true);
    }
  }

  function pushWaveSample(norm, active) {
    vadWaveHistory.shift();
    vadWaveHistory.push({
      norm: Math.max(0, Math.min(1, Number(norm) || 0)),
      active: Boolean(active)
    });
  }

  // Pure-JS DC removal + 2nd-order Butterworth 180 Hz high-pass filter (zero extra WebAudio nodes, zero destination sink)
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

      // Interval-level countdown completion guard (fires even if rAF is throttled)
      if (phase === 'countdown' && Date.now() - countdownStartTs >= countdownDurationMs) {
        commitAutoSendFromCountdown();
        return;
      }

      if (vadCtx.state !== 'running') {
        if (typeof vadCtx.resume === 'function') {
          vadCtx.resume().catch(() => {});
        }
        pushWaveSample(0, false);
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
        pushWaveSample(0, false);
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
      vadLastDb = db;

      if (!vadFloorSeeded) {
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, Math.min(-38, db));
        vadFloorSeeded = true;
      } else if (db < vadNoiseFloorDb) {
        // Asymmetric minimum follower: drops quickly toward true room silence even if user spoke immediately
        vadNoiseFloorDb = Math.max(VAD_FLOOR_MIN_DB, vadNoiseFloorDb * 0.74 + db * 0.26);
      }

      if (sinceStart < VAD_CLICK_GUARD_MS) {
        pushWaveSample(dbToWaveNorm(db), false);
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
      pushWaveSample(dbToWaveNorm(db), frameCrossedCutoff);

      // Never raise noise floor during speech or countdown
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
    hudSubTextCache = '';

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

    startHudLoop();

    if (state.ttsPlayingMsgId && !state.ttsPaused && APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
      setPhase('speaking');
    } else if (state.generatingMsgId) {
      setPhase('thinking');
    } else {
      startHandsFreeMic({ fromUserGesture: true, skipUnlock: true, silentOnFailure: false });
    }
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
    if (state.micState === 'recording') {
      syncActiveRecordingState();
      return;
    }
    if (state.micState === 'transcribing') return;
    if (pendingAutoSendTransition && !state.generatingMsgId) return;

    if (state.ttsPlayingMsgId && !state.ttsPaused) {
      if (APP.tts && typeof APP.tts.isSpeakingRealAudio === 'function' && APP.tts.isSpeakingRealAudio()) {
        if (phase !== 'speaking') setPhase('speaking');
        else syncComposerLockForPhase();
        return;
      }
      if (state.generatingMsgId) {
        if (phase !== 'generating' && phase !== 'thinking') setPhase('thinking');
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
    if (phase !== 'speaking') {
      setPhase('generating');
    }
  });

  bus.on('tts:playing', () => {
    if (!state.handsFree) return;
    pendingAutoSendTransition = false;
    clearTimeout(postTtsRestartTimer);
    postTtsRestartTimer = null;
    syncPersonaTheme();
    setPhase('speaking');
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
    // Capture-phase hook: if user taps Send with typed text while AI is speaking in Hands-Free, stop TTS cleanly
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
