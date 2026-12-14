(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { appShell } = dom;
  const { escapeHtml, clearWindowSelection } = core;

  /* =========================================================================
     OLED CENTER-STAGE ROTARY SPINNER (REUSABLE: PERSONA, VOICE, ETC.)
     - Self-contained CSS + DOM + circular revolver-drum detent physics (60/120fps rAF)
     - Edit TUNING & STYLES below to tweak feel, animation, colors, and typography in one file
     - Exports: APP.spinner
     ========================================================================= */
  const TUNING = {
    holdMs: 420,
    holdPrimeMs: 90,
    holdMoveCancelPx: 8,

    // Geometry (px)
    slotH: 56,            // +20% vs 46px
    gap: 4,               // preserved gap
    centerH: 106,         // +10% vs 96px
    visiblePerSide: 4,    // 4 slots visible above & below selector
    maxStageH: 618,
    singleStageH: 146,

    // Combination-lock drum physics
    dragPxPerSlot: 76,
    dragDetent: 0.50,     // 0..0.75: tactile valley hold & ridge snap under finger
    maxVel: 11.2,         // soft-knee max velocity (slots/sec)
    flickGain: 0.78,      // finger velocity multiplier before tanh compression
    decay: 1.90,          // viscous drag during coast (1/sec)
    detentTorque: 24.0,   // periodic magnetic ratchet torque during coast
    springK: 285,         // magnetic detent seat spring stiffness
    springC: 26.8,        // damping (zeta ~0.79 -> crisp tactile settle)
    overscrollMax: 0.34   // single-item rubber-band cap (slots)
  };

  const STRIDE = TUNING.slotH + TUNING.gap;
  const EXTRA_SPREAD = Math.round((TUNING.centerH - TUNING.slotH) / 2) + TUNING.gap;
  const DETENT_BARRIER = TUNING.detentTorque / Math.PI;
  const TWO_PI = Math.PI * 2;

  const SLOT_POOL_RADIUS = TUNING.visiblePerSide + 1;
  const SLOT_POOL_SIZE = SLOT_POOL_RADIUS * 2 + 1; // 11 pooled slots (-5..+5)
  const CENTER_POOL_SIZE = 3;                      // 3 pooled OLED cards (-1..+1)

  const SPINNER_CSS = `
    /* ==========================================================================
       OLED CENTER-STAGE ROTARY SPINNER (Self-contained in ui-spinner.js)
       Zero borders & zero outlines — soft OLED shadow feather & optical lens lift
       ========================================================================== */
    .oled-spinner-backdrop {
      position: absolute;
      inset: 0;
      z-index: 52;
      background: rgba(0, 0, 0, 0.58);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 0.2s ease, visibility 0s linear 0.22s;
    }

    .oled-spinner-backdrop.visible {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transition: opacity 0.2s ease, visibility 0s linear 0s;
    }

    .oled-spinner-panel {
      --os-slot-h: ${TUNING.slotH}px;
      --os-gap: ${TUNING.gap}px;
      --os-center-h: ${TUNING.centerH}px;
      --os-stage-h: ${TUNING.maxStageH}px;
      --panels-bottom: 166px;
      position: absolute;
      left: 0;
      right: 0;
      bottom: calc(var(--panels-bottom) + var(--os-slot-h) + 6px);
      height: var(--os-stage-h);
      max-height: calc(100dvh - var(--safe-top) - var(--panels-bottom) - var(--os-slot-h) - 16px);
      z-index: 54;
      isolation: isolate;
      background: transparent;
      border-radius: 0;
      box-shadow: none;
      overflow: visible;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, 8px, 0);
      transition:
        opacity 0.18s ease,
        transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0.22s;
    }

    .oled-spinner-panel.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translate3d(0, 0, 0);
      transition:
        opacity 0.18s ease,
        transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0s;
    }

    .oled-spinner-viewport {
      position: relative;
      z-index: 2;
      width: 100%;
      height: 100%;
      overflow: hidden;
      -webkit-mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.72) 4%, #000 10%, #000 90%, rgba(0, 0, 0, 0.72) 96%, transparent 100%);
      mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.72) 4%, #000 10%, #000 90%, rgba(0, 0, 0, 0.72) 96%, transparent 100%);
    }

    .oled-spinner-list {
      position: relative;
      width: 100%;
      height: 100%;
      overflow: hidden;
      overscroll-behavior: contain;
      touch-action: none;
      padding: 0;
      display: block;
    }

    .oled-spinner-slot {
      --os-bg-op: 1;
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      width: 100%;
      height: var(--os-slot-h);
      margin-top: calc(var(--os-slot-h) / -2);
      padding: 0;
      background: transparent;
      display: block;
      text-align: left;
      touch-action: none;
      will-change: transform, opacity;
      -webkit-backface-visibility: hidden;
      backface-visibility: hidden;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
    }

    .oled-spinner-slot-inner {
      position: relative;
      width: 100%;
      height: 100%;
      padding: 0 32px;
      color: rgba(218, 220, 228, 0.86);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      transition: color 0.14s ease;
    }

    .oled-spinner-slot-inner::before {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      top: 2px;
      bottom: 2px;
      z-index: 0;
      pointer-events: none;
      opacity: var(--os-bg-op, 1);
      background: linear-gradient(
        90deg,
        transparent 0%,
        rgba(24, 25, 31, 0.14) 4%,
        rgba(26, 27, 33, 0.40) 10%,
        rgba(28, 29, 36, 0.68) 17%,
        rgba(30, 31, 38, 0.86) 25%,
        rgba(32, 33, 41, 0.94) 50%,
        rgba(30, 31, 38, 0.86) 75%,
        rgba(28, 29, 36, 0.68) 83%,
        rgba(26, 27, 33, 0.40) 90%,
        rgba(24, 25, 31, 0.14) 96%,
        transparent 100%
      );
      transition: background 0.14s ease;
    }

    .oled-spinner-slot-inner > * {
      position: relative;
      z-index: 1;
    }

    .oled-spinner-slot:active .oled-spinner-slot-inner {
      color: #ffffff;
    }

    .oled-spinner-slot:active .oled-spinner-slot-inner::before {
      background: linear-gradient(
        90deg,
        transparent 0%,
        rgba(31, 32, 40, 0.18) 4%,
        rgba(34, 35, 44, 0.46) 10%,
        rgba(37, 38, 47, 0.74) 17%,
        rgba(40, 41, 51, 0.90) 25%,
        rgba(43, 44, 55, 0.96) 50%,
        rgba(40, 41, 51, 0.90) 75%,
        rgba(37, 38, 47, 0.74) 83%,
        rgba(34, 35, 44, 0.46) 90%,
        rgba(31, 32, 40, 0.18) 96%,
        transparent 100%
      );
    }

    .oled-spinner-name {
      flex: 1 1 auto;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 16.5px;
      font-weight: 450;
      line-height: 1.22;
      letter-spacing: -0.012em;
      color: inherit;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .oled-spinner-meta {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      color: rgba(218, 220, 226, 0.74);
      pointer-events: none;
    }

    .oled-spinner-meta:empty {
      display: none;
    }

    .os-center-oled {
      position: absolute;
      left: 0;
      right: 0;
      top: 50%;
      height: var(--os-center-h);
      transform: translate3d(0, -50%, 0);
      z-index: 4;
      pointer-events: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .os-center-oled-bg {
      position: absolute;
      left: 0;
      right: 0;
      top: -28px;
      bottom: -28px;
      z-index: 1;
      pointer-events: none;
      -webkit-mask-image: linear-gradient(
        90deg,
        transparent 0%,
        rgba(0, 0, 0, 0.08) 4%,
        rgba(0, 0, 0, 0.28) 9%,
        rgba(0, 0, 0, 0.56) 15%,
        rgba(0, 0, 0, 0.84) 22%,
        #000 30%,
        #000 70%,
        rgba(0, 0, 0, 0.84) 78%,
        rgba(0, 0, 0, 0.56) 85%,
        rgba(0, 0, 0, 0.28) 91%,
        rgba(0, 0, 0, 0.08) 96%,
        transparent 100%
      );
      mask-image: linear-gradient(
        90deg,
        transparent 0%,
        rgba(0, 0, 0, 0.08) 4%,
        rgba(0, 0, 0, 0.28) 9%,
        rgba(0, 0, 0, 0.56) 15%,
        rgba(0, 0, 0, 0.84) 22%,
        #000 30%,
        #000 70%,
        rgba(0, 0, 0, 0.84) 78%,
        rgba(0, 0, 0, 0.56) 85%,
        rgba(0, 0, 0, 0.28) 91%,
        rgba(0, 0, 0, 0.08) 96%,
        transparent 100%
      );
    }

    .os-center-oled-fill {
      width: 100%;
      height: 100%;
      background: linear-gradient(
        180deg,
        rgba(0, 0, 0, 0) 0%,
        rgba(0, 0, 0, 0.06) 5%,
        rgba(0, 0, 0, 0.20) 11%,
        rgba(0, 0, 0, 0.46) 17%,
        rgba(0, 0, 0, 0.76) 23%,
        rgba(0, 0, 0, 0.95) 28%,
        #000000 33%,
        #000000 67%,
        rgba(0, 0, 0, 0.95) 72%,
        rgba(0, 0, 0, 0.76) 77%,
        rgba(0, 0, 0, 0.46) 83%,
        rgba(0, 0, 0, 0.20) 89%,
        rgba(0, 0, 0, 0.06) 95%,
        rgba(0, 0, 0, 0) 100%
      );
    }

    .os-center-oled-click-glow {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      bottom: 0;
      z-index: 1;
      pointer-events: none;
      opacity: 0;
      background: radial-gradient(
        ellipse 64% 62% at 50% 50%,
        rgba(255, 255, 255, 0.14) 0%,
        rgba(220, 224, 236, 0.05) 45%,
        transparent 100%
      );
      will-change: opacity, transform;
    }

    .os-center-oled.is-tick-glow .os-center-oled-click-glow {
      animation: osGlowTick 0.15s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    .os-center-oled.is-seat-glow .os-center-oled-click-glow {
      animation: osGlowSeat 0.28s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }

    @keyframes osGlowTick {
      0% { opacity: 0; transform: scaleX(0.88); }
      30% { opacity: 0.55; transform: scaleX(1.0); }
      100% { opacity: 0; transform: scaleX(1.04); }
    }

    @keyframes osGlowSeat {
      0% { opacity: 0; transform: scaleX(0.84) scaleY(0.9); }
      28% { opacity: 0.95; transform: scaleX(1.03) scaleY(1.02); }
      100% { opacity: 0; transform: scaleX(1.08) scaleY(1); }
    }

    .os-center-oled-viewport {
      position: relative;
      z-index: 2;
      width: 100%;
      height: 100%;
      overflow: hidden;
      pointer-events: none;
      -webkit-mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.52) 9%, #000 18%, #000 84%, rgba(0, 0, 0, 0.52) 92%, transparent 100%);
      mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.52) 9%, #000 18%, #000 84%, rgba(0, 0, 0, 0.52) 92%, transparent 100%);
      transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .os-center-oled.is-hold-priming .os-center-oled-viewport {
      transform: scale(0.955);
    }

    .os-center-rail {
      position: relative;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    .os-center-card {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      width: 100%;
      height: var(--os-center-h);
      padding: 0 32px;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      pointer-events: none;
      will-change: transform, opacity;
      -webkit-backface-visibility: hidden;
      backface-visibility: hidden;
    }

    .os-center-card-inner {
      width: 100%;
      height: 100%;
      padding-top: 4px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 11px;
      pointer-events: none;
      will-change: transform;
    }

    .os-center-card-inner.is-tick-down {
      animation: osTickDown 0.13s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .os-center-card-inner.is-tick-up {
      animation: osTickUp 0.13s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .os-center-card-inner.is-seat-click {
      animation: osSeatClick 0.24s cubic-bezier(0.22, 1, 0.36, 1);
    }

    @keyframes osTickDown {
      0% { transform: translate3d(0, 1.8px, 0) scale(0.978); }
      46% { transform: translate3d(0, -0.4px, 0) scale(1.015); }
      100% { transform: translate3d(0, 0, 0) scale(1); }
    }

    @keyframes osTickUp {
      0% { transform: translate3d(0, -1.8px, 0) scale(0.978); }
      46% { transform: translate3d(0, 0.4px, 0) scale(1.015); }
      100% { transform: translate3d(0, 0, 0) scale(1); }
    }

    @keyframes osSeatClick {
      0% { transform: scale(0.955); }
      38% { transform: scale(1.042); }
      72% { transform: scale(0.994); }
      100% { transform: scale(1); }
    }

    .os-center-card-inner.is-seat-click .os-center-name {
      animation: osSeatNameBloom 0.26s ease-out;
    }

    @keyframes osSeatNameBloom {
      0% { text-shadow: 0 0 0 rgba(255, 255, 255, 0); }
      32% { text-shadow: 0 0 18px rgba(255, 255, 255, 0.34); }
      100% { text-shadow: 0 0 0 rgba(255, 255, 255, 0); }
    }

    .os-center-name {
      max-width: 100%;
      font-family: var(--font-sans);
      font-size: 23px;
      font-weight: 600;
      line-height: 1.15;
      letter-spacing: -0.022em;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-center-meta {
      align-self: flex-end;
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 5px;
      color: #ffffff;
    }

    .os-center-meta:empty {
      display: none;
    }

    /* Shared icon & badge helpers for spinner content (Persona, Voice, etc.) */
    .os-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .os-ico svg {
      display: block;
    }

    .os-ico-link.is-empty {
      opacity: 0 !important;
      visibility: hidden;
    }

    .os-meta-auto {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-family: var(--font-sans);
      line-height: 1;
      text-transform: uppercase;
      white-space: nowrap;
    }

    /* Peripheral slot meta sizing */
    .oled-spinner-meta .os-ico-persona {
      width: 11px;
      height: 11px;
      opacity: 0.56;
    }

    .oled-spinner-meta .os-ico-persona svg {
      width: 11px;
      height: 11px;
    }

    .oled-spinner-meta .os-ico-link {
      width: 10px;
      height: 10px;
      margin: 0 5px;
      opacity: 0.52;
    }

    .oled-spinner-meta .os-ico-link svg {
      width: 10px;
      height: 10px;
    }

    .oled-spinner-meta .os-ico-wave {
      width: 12px;
      height: 12px;
      opacity: 0.64;
    }

    .oled-spinner-meta .os-ico-wave svg {
      width: 12px;
      height: 12px;
    }

    .oled-spinner-meta .os-ico-vendor {
      width: 16px;
      height: 16px;
      color: rgba(232, 234, 240, 0.90);
    }

    .oled-spinner-meta .os-ico-vendor svg {
      width: 16px;
      height: 16px;
    }

    .oled-spinner-meta .os-meta-auto {
      height: 16px;
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: rgba(218, 220, 228, 0.62);
    }

    /* Center selector meta sizing */
    .os-center-meta .os-ico-persona {
      width: 13px;
      height: 13px;
      opacity: 0.68;
    }

    .os-center-meta .os-ico-persona svg {
      width: 13px;
      height: 13px;
    }

    .os-center-meta .os-ico-link {
      width: 12px;
      height: 12px;
      margin: 0 6px;
      opacity: 0.60;
    }

    .os-center-meta .os-ico-link svg {
      width: 12px;
      height: 12px;
    }

    .os-center-meta .os-ico-wave {
      width: 14px;
      height: 14px;
      opacity: 0.74;
    }

    .os-center-meta .os-ico-wave svg {
      width: 14px;
      height: 14px;
    }

    .os-center-meta .os-ico-vendor {
      width: 20px;
      height: 20px;
      color: #ffffff;
    }

    .os-center-meta .os-ico-vendor svg {
      width: 20px;
      height: 20px;
    }

    .os-center-meta .os-meta-auto {
      height: 20px;
      font-size: 11px;
      font-weight: 650;
      letter-spacing: 0.05em;
      color: rgba(255, 255, 255, 0.72);
    }

    .os-ico-vendor.is-inherited {
      opacity: 0.66;
    }

    @media (max-width: 395px) {
      .os-center-name {
        font-size: 21.5px;
      }
      .oled-spinner-slot-inner {
        padding: 0 26px;
      }
      .os-center-card {
        padding: 0 26px;
      }
      .oled-spinner-meta .os-ico-link {
        margin: 0 4px;
      }
      .os-center-meta .os-ico-link {
        margin: 0 5px;
      }
    }
  `;

  let backdropEl = null;
  let panelEl = null;
  let listEl = null;
  let centerOledEl = null;
  let centerRailEl = null;
  let interactionsBound = false;

  let activeConfig = null;
  let activeId = null;
  let currentItems = [];
  let activeItemIdx = 0;

  let slotEls = [];
  let slotInnerEls = [];
  let slotBoundItem = [];
  let slotPointerNone = [];
  let slotHidden = [];
  let slotBgOp = [];

  let centerCardEls = [];
  let centerCardInnerEls = [];
  let cardBoundItem = [];
  let cardHidden = [];

  let pos = 0;
  let vel = 0;
  let phase = 'idle'; // 'idle' | 'drag' | 'coast' | 'snap'
  let snapTarget = 0;
  let seatClickFired = true;
  let animRafId = 0;
  let lastAnimTs = 0;
  let centeredIdx = 0;
  let lastTickVirtual = 0;
  let glowTimer = null;
  let cardAnimTimer = null;
  let cardAnimEl = null;
  let cancelCenterHold = null;
  let suppressClickUntil = 0;
  let activeDragging = false;
  let wheelSnapTimer = null;
  let bottomOffsetPx = 166;

  function mod(n, m) {
    return ((n % m) + m) % m;
  }

  function isLooping() {
    return currentItems.length > 1;
  }

  function ensureStyles() {
    if (document.getElementById('oledSpinnerStyles')) return;
    const styleEl = document.createElement('style');
    styleEl.id = 'oledSpinnerStyles';
    styleEl.textContent = SPINNER_CSS;
    document.head.appendChild(styleEl);
  }

  function ensureDom() {
    ensureStyles();
    if (panelEl && backdropEl && listEl && centerOledEl && centerRailEl) return true;
    if (!appShell) return false;

    backdropEl = document.getElementById('oledSpinnerBackdrop');
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.id = 'oledSpinnerBackdrop';
      backdropEl.className = 'oled-spinner-backdrop';
      backdropEl.setAttribute('aria-hidden', 'true');
    }

    panelEl = document.getElementById('oledSpinnerPanel');
    if (!panelEl) {
      panelEl = document.createElement('div');
      panelEl.id = 'oledSpinnerPanel';
      panelEl.className = 'oled-spinner-panel';
      panelEl.setAttribute('role', 'dialog');
      panelEl.setAttribute('aria-modal', 'true');
      panelEl.setAttribute('aria-label', 'Select Item');
      panelEl.setAttribute('aria-hidden', 'true');
      panelEl.innerHTML =
        '<div class="oled-spinner-viewport">' +
          '<div class="oled-spinner-list" id="oledSpinnerList" role="listbox" aria-label="Options"></div>' +
        '</div>' +
        '<div class="os-center-oled" id="oledSpinnerCenterOled" aria-hidden="true">' +
          '<div class="os-center-oled-bg"><div class="os-center-oled-fill"></div></div>' +
          '<div class="os-center-oled-click-glow" aria-hidden="true"></div>' +
          '<div class="os-center-oled-viewport">' +
            '<div class="os-center-rail" id="oledSpinnerCenterRail"></div>' +
          '</div>' +
        '</div>';
    }

    const popoverBackdropEl = document.getElementById('popoverBackdrop');
    if (!backdropEl.parentNode) {
      if (popoverBackdropEl && popoverBackdropEl.parentNode === appShell) {
        appShell.insertBefore(backdropEl, popoverBackdropEl);
      } else {
        appShell.appendChild(backdropEl);
      }
    }
    if (!panelEl.parentNode) {
      if (popoverBackdropEl && popoverBackdropEl.parentNode === appShell) {
        appShell.insertBefore(panelEl, popoverBackdropEl);
      } else {
        appShell.appendChild(panelEl);
      }
    }

    listEl = document.getElementById('oledSpinnerList');
    centerOledEl = document.getElementById('oledSpinnerCenterOled');
    centerRailEl = document.getElementById('oledSpinnerCenterRail');

    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    bindInteractions();
    return Boolean(panelEl && listEl && centerOledEl && centerRailEl);
  }

  function isOpen(id) {
    const opened = Boolean(panelEl && panelEl.classList.contains('open'));
    if (!opened) return false;
    if (typeof id === 'string' && id) return activeId === id;
    return true;
  }

  function isDragging() {
    return activeDragging;
  }

  function getActiveId() {
    return isOpen() ? activeId : null;
  }

  function getCenteredIndex() {
    return centeredIdx;
  }

  function clearClickAnims() {
    if (glowTimer) {
      clearTimeout(glowTimer);
      glowTimer = null;
    }
    if (cardAnimTimer) {
      clearTimeout(cardAnimTimer);
      cardAnimTimer = null;
    }
    if (centerOledEl) {
      centerOledEl.classList.remove('is-tick-glow', 'is-seat-glow');
    }
    if (cardAnimEl) {
      cardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      cardAnimEl = null;
    }
  }

  function triggerTickClick(cardPoolIdx, dir) {
    const innerEl = centerCardInnerEls[cardPoolIdx];
    if (innerEl) {
      if (cardAnimEl && cardAnimEl !== innerEl) {
        cardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      }
      if (cardAnimTimer) {
        clearTimeout(cardAnimTimer);
        cardAnimTimer = null;
      }
      innerEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      void innerEl.offsetWidth;
      innerEl.classList.add(dir >= 0 ? 'is-tick-down' : 'is-tick-up');
      cardAnimEl = innerEl;
      cardAnimTimer = setTimeout(() => {
        cardAnimTimer = null;
        innerEl.classList.remove('is-tick-down', 'is-tick-up');
        if (cardAnimEl === innerEl) cardAnimEl = null;
      }, 160);
    }

    if (centerOledEl) {
      if (glowTimer) {
        clearTimeout(glowTimer);
        glowTimer = null;
      }
      centerOledEl.classList.remove('is-tick-glow', 'is-seat-glow');
      void centerOledEl.offsetWidth;
      centerOledEl.classList.add('is-tick-glow');
      glowTimer = setTimeout(() => {
        glowTimer = null;
        if (centerOledEl) centerOledEl.classList.remove('is-tick-glow');
      }, 170);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(5);
    } catch (_) {}
  }

  function triggerSeatClick(cardPoolIdx) {
    const innerEl = centerCardInnerEls[cardPoolIdx];
    if (innerEl) {
      if (cardAnimEl && cardAnimEl !== innerEl) {
        cardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      }
      if (cardAnimTimer) {
        clearTimeout(cardAnimTimer);
        cardAnimTimer = null;
      }
      innerEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      void innerEl.offsetWidth;
      innerEl.classList.add('is-seat-click');
      cardAnimEl = innerEl;
      cardAnimTimer = setTimeout(() => {
        cardAnimTimer = null;
        innerEl.classList.remove('is-seat-click');
        if (cardAnimEl === innerEl) cardAnimEl = null;
      }, 280);
    }

    if (centerOledEl) {
      if (glowTimer) {
        clearTimeout(glowTimer);
        glowTimer = null;
      }
      centerOledEl.classList.remove('is-tick-glow', 'is-seat-glow');
      void centerOledEl.offsetWidth;
      centerOledEl.classList.add('is-seat-glow');
      glowTimer = setTimeout(() => {
        glowTimer = null;
        if (centerOledEl) centerOledEl.classList.remove('is-seat-glow');
      }, 300);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(8);
    } catch (_) {}
  }

  function stopPhysics() {
    if (animRafId) {
      cancelAnimationFrame(animRafId);
      animRafId = 0;
    }
    lastAnimTs = 0;
    if (phase !== 'drag') {
      phase = 'idle';
    }
  }

  function clearWheelTimer() {
    if (wheelSnapTimer) {
      clearTimeout(wheelSnapTimer);
      wheelSnapTimer = null;
    }
  }

  function getStageHeight(count) {
    const n = Math.max(1, Number(count) || 1);
    let stageH;
    if (n === 1) {
      stageH = TUNING.singleStageH;
    } else {
      stageH = Math.min(
        TUNING.maxStageH,
        Math.round(2 * (EXTRA_SPREAD + TUNING.visiblePerSide * STRIDE + TUNING.slotH / 2 + 12))
      );
    }
    if (stageH % 2 !== 0) stageH += 1;
    return stageH;
  }

  function syncStageMetrics() {
    if (!panelEl) return 0;
    const count = currentItems.length || 1;
    const stageH = getStageHeight(count);
    panelEl.style.setProperty('--os-stage-h', `${stageH}px`);
    return stageH;
  }

  function setBottomOffset(px) {
    if (!Number.isFinite(px)) return;
    bottomOffsetPx = Math.round(px);
    if (panelEl) {
      panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    }
  }

  function applySingleRubberBand(rawPos) {
    const over = Math.abs(rawPos);
    const damped = Math.min(TUNING.overscrollMax, over / (1 + over * 2.8));
    return rawPos < 0 ? -damped : damped;
  }

  // Combination-lock drag detent warp: soft resistance in valleys, crisp click-over across ridges
  function mapDragDetent(linearPos, looping) {
    if (!looping) {
      return applySingleRubberBand(linearPos);
    }
    return linearPos - (TUNING.dragDetent * Math.sin(TWO_PI * linearPos)) / TWO_PI;
  }

  // Inverse via Newton's method so catching a moving drum has zero position jump
  function invertDragDetent(visualPos, looping) {
    if (!looping) return visualPos;
    let u = visualPos;
    for (let k = 0; k < 4; k++) {
      const f = u - (TUNING.dragDetent * Math.sin(TWO_PI * u)) / TWO_PI - visualPos;
      const fp = 1 - TUNING.dragDetent * Math.cos(TWO_PI * u);
      u -= f / fp;
    }
    return u;
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function hydrateSlot(poolIdx, itemIdx) {
    if (slotBoundItem[poolIdx] === itemIdx) return;
    slotBoundItem[poolIdx] = itemIdx;
    const btn = slotEls[poolIdx];
    const item = currentItems[itemIdx];
    const isSelected = Boolean(item && (item.isSelected !== undefined ? item.isSelected : itemIdx === activeItemIdx));
    const label = (item && typeof item.label === 'string') ? item.label : String(itemIdx + 1);
    const slotMetaHtml = (item && typeof item.slotMetaHtml === 'string') ? item.slotMetaHtml : '';

    btn.classList.toggle('is-selected', isSelected);
    btn.setAttribute('aria-selected', String(isSelected));
    btn.dataset.spinnerIdx = String(itemIdx);
    slotInnerEls[poolIdx].innerHTML =
      `<span class="oled-spinner-name">${escapeHtml(label)}</span>` +
      `<span class="oled-spinner-meta">${slotMetaHtml}</span>`;
  }

  function hydrateCenterCard(poolIdx, itemIdx) {
    if (cardBoundItem[poolIdx] === itemIdx) return;
    cardBoundItem[poolIdx] = itemIdx;
    const card = centerCardEls[poolIdx];
    const item = currentItems[itemIdx];
    const label = (item && typeof item.label === 'string') ? item.label : String(itemIdx + 1);
    const centerMetaHtml = (item && typeof item.centerMetaHtml === 'string') ? item.centerMetaHtml : '';

    card.dataset.spinnerIdx = String(itemIdx);
    centerCardInnerEls[poolIdx].innerHTML =
      `<span class="os-center-name">${escapeHtml(label)}</span>` +
      `<span class="os-center-meta">${centerMetaHtml}</span>`;
  }

  function renderFrame(posVal, allowTickFeedback = false) {
    const count = currentItems.length;
    if (!listEl || count === 0 || slotEls.length === 0) return;

    const looping = count > 1;
    const curPos = Number.isFinite(posVal) ? posVal : pos;
    const nearestVirtual = looping ? Math.round(curPos) : 0;
    const nearestIdx = looping ? mod(nearestVirtual, count) : 0;
    centeredIdx = nearestIdx;

    if (allowTickFeedback && nearestVirtual !== lastTickVirtual) {
      const dir = nearestVirtual > lastTickVirtual ? 1 : -1;
      lastTickVirtual = nearestVirtual;
      const cardPoolIdx = looping ? mod(nearestVirtual, CENTER_POOL_SIZE) : 0;
      hydrateCenterCard(cardPoolIdx, nearestIdx);
      triggerTickClick(cardPoolIdx, dir);
    }

    // Optical center lens handoff on pooled OLED cards (seamless across circular wrap)
    if (centerCardEls.length > 0) {
      const cStart = looping ? nearestVirtual - 1 : 0;
      const cEnd = looping ? nearestVirtual + 1 : 0;
      const railPos = (phase === 'idle' && Math.abs(curPos - nearestVirtual) < 0.004) ? nearestVirtual : curPos;

      for (let v = cStart; v <= cEnd; v++) {
        const p = looping ? mod(v, CENTER_POOL_SIZE) : 0;
        const itemIdx = looping ? mod(v, count) : 0;
        hydrateCenterCard(p, itemIdx);

        const cardEl = centerCardEls[p];
        const d = v - railPos;
        const absD = Math.abs(d);

        if (absD >= 0.85) {
          if (cardHidden[p] !== true) {
            cardHidden[p] = true;
            cardEl.style.opacity = '0';
            cardEl.style.transform = `translate3d(0, ${(d * TUNING.centerH).toFixed(2)}px, 0) scale(0.91)`;
          }
        } else {
          cardHidden[p] = false;
          const cardOp = 1 - smoothstep(0.08, 0.78, absD);
          const cardScale = 0.91 + 0.09 * cardOp;
          const y = d * TUNING.centerH;
          const yStr = Math.abs(y - Math.round(y)) < 0.01 ? String(Math.round(y)) : y.toFixed(2);
          cardEl.style.opacity = cardOp.toFixed(3);
          cardEl.style.transform = `translate3d(0, ${yStr}px, 0) scale(${cardScale.toFixed(4)})`;
        }
      }
    }

    // Flat optical lens positioning across pooled revolver-drum slots (4 visible per side)
    const sStart = looping ? nearestVirtual - SLOT_POOL_RADIUS : 0;
    const sEnd = looping ? nearestVirtual + SLOT_POOL_RADIUS : 0;

    for (let v = sStart; v <= sEnd; v++) {
      const p = looping ? mod(v, SLOT_POOL_SIZE) : 0;
      const itemIdx = looping ? mod(v, count) : 0;
      hydrateSlot(p, itemIdx);

      const slotEl = slotEls[p];
      const d = v - curPos;
      const absD = Math.abs(d);

      if (absD > 4.65) {
        if (slotHidden[p] !== true) {
          slotHidden[p] = true;
          slotEl.style.visibility = 'hidden';
          slotEl.style.opacity = '0';
          if (slotPointerNone[p] !== true) {
            slotPointerNone[p] = true;
            slotEl.style.pointerEvents = 'none';
          }
        }
        continue;
      }

      if (slotHidden[p] !== false) {
        slotHidden[p] = false;
        slotEl.style.visibility = 'visible';
      }

      const sign = d >= 0 ? 1 : -1;
      const push = sign * EXTRA_SPREAD * smoothstep(0, 1.12, absD);
      const y = d * STRIDE + push;

      let opacity;
      if (absD <= 0.34) {
        opacity = 0;
      } else if (absD < 0.86) {
        opacity = smoothstep(0.34, 0.86, absD);
      } else {
        opacity = Math.max(0.38, 1 - (absD - 1) * 0.14);
        if (absD > 4.1) {
          opacity *= 1 - smoothstep(4.1, 4.65, absD);
        }
      }

      const scale = absD < 1
        ? 1 + 0.052 * (1 - smoothstep(0, 1, absD))
        : Math.max(0.90, 1 - (absD - 1) * 0.030);

      const bgOp = smoothstep(0.54, 0.96, absD);
      const bgOpStr = bgOp <= 0.002 ? '0' : (bgOp >= 0.998 ? '1' : bgOp.toFixed(3));
      if (slotBgOp[p] !== bgOpStr) {
        slotBgOp[p] = bgOpStr;
        slotEl.style.setProperty('--os-bg-op', bgOpStr);
      }

      const yStr = Math.abs(y - Math.round(y)) < 0.01 ? String(Math.round(y)) : y.toFixed(2);
      slotEl.style.transform = `translate3d(0, ${yStr}px, 0) scale(${scale.toFixed(4)})`;
      slotEl.style.opacity = opacity.toFixed(3);

      const wantNone = absD < 0.55 || opacity < 0.05;
      if (slotPointerNone[p] !== wantNone) {
        slotPointerNone[p] = wantNone;
        slotEl.style.pointerEvents = wantNone ? 'none' : 'auto';
      }
    }
  }

  function startPhysicsLoop() {
    if (animRafId) return;
    lastAnimTs = performance.now();

    const tick = (now) => {
      animRafId = 0;
      if (!isOpen() || phase === 'drag' || phase === 'idle' || currentItems.length === 0) {
        lastAnimTs = 0;
        return;
      }

      const looping = isLooping();
      const dtTotal = Math.min(0.05, Math.max(0.001, (now - lastAnimTs) / 1000));
      lastAnimTs = now;
      const subSteps = dtTotal > 0.018 ? 2 : 1;
      const dt = dtTotal / subSteps;
      let shouldFireSeatVirtual = null;

      for (let s = 0; s < subSteps; s++) {
        if (phase === 'coast') {
          const detentAcc = -TUNING.detentTorque * Math.sin(TWO_PI * pos);
          vel += detentAcc * dt;
          vel *= Math.exp(-TUNING.decay * dt);
          pos += vel * dt;

          if (!looping) {
            if (pos < -TUNING.overscrollMax) {
              pos = -TUNING.overscrollMax;
              vel = 0;
            } else if (pos > TUNING.overscrollMax) {
              pos = TUNING.overscrollMax;
              vel = 0;
            }
            vel *= Math.exp(-24 * dt);
            snapTarget = 0;
            phase = 'snap';
          } else {
            const pot = (TUNING.detentTorque / TWO_PI) * (1 - Math.cos(TWO_PI * pos));
            const energy = 0.5 * vel * vel + pot;
            if (energy < DETENT_BARRIER * 1.04) {
              snapTarget = Math.round(pos);
              phase = 'snap';
            }
          }
        } else if (phase === 'snap') {
          const acc = -TUNING.springK * (pos - snapTarget) - TUNING.springC * vel;
          vel += acc * dt;
          pos += vel * dt;

          if (!seatClickFired && Math.abs(pos - snapTarget) < 0.085 && Math.abs(vel) < 3.2) {
            seatClickFired = true;
            shouldFireSeatVirtual = snapTarget;
          }

          if (Math.abs(pos - snapTarget) < 0.002 && Math.abs(vel) < 0.02) {
            pos = snapTarget;
            vel = 0;
            phase = 'idle';
            if (!seatClickFired) {
              seatClickFired = true;
              shouldFireSeatVirtual = snapTarget;
            }
            break;
          }
        }
      }

      renderFrame(pos, true);

      if (shouldFireSeatVirtual !== null) {
        lastTickVirtual = shouldFireSeatVirtual;
        const cardPoolIdx = looping ? mod(shouldFireSeatVirtual, CENTER_POOL_SIZE) : 0;
        triggerSeatClick(cardPoolIdx);
      }

      if (phase === 'coast' || phase === 'snap') {
        animRafId = requestAnimationFrame(tick);
      } else {
        lastAnimTs = 0;
      }
    };

    animRafId = requestAnimationFrame(tick);
  }

  function snapImmediate(explicitIdx = null) {
    const count = currentItems.length;
    if (!listEl || count === 0 || slotEls.length === 0) return;
    stopPhysics();
    clearWheelTimer();
    clearClickAnims();

    const looping = count > 1;
    const hasExplicit = typeof explicitIdx === 'number' && Number.isFinite(explicitIdx);
    const targetIdx = looping
      ? mod(hasExplicit ? Math.round(explicitIdx) : Math.round(pos), count)
      : 0;

    pos = targetIdx;
    vel = 0;
    snapTarget = targetIdx;
    phase = 'idle';
    seatClickFired = true;
    lastTickVirtual = targetIdx;
    renderFrame(pos, false);
  }

  function commitSelection(targetIdx) {
    const cfgCopy = activeConfig;
    const item = currentItems[targetIdx];
    close();
    if (cfgCopy && typeof cfgCopy.onSelect === 'function' && item !== undefined) {
      cfgCopy.onSelect(targetIdx, item);
    }
  }

  function renderItems(items, activeIdx, initialIdx) {
    if (!listEl) return;
    if (typeof cancelCenterHold === 'function') {
      cancelCenterHold();
    }
    clearClickAnims();

    currentItems = Array.isArray(items) ? items : [];
    const count = currentItems.length;
    const maxIdx = Math.max(0, count - 1);
    activeItemIdx = Math.max(0, Math.min(maxIdx, Number(activeIdx) || 0));
    const startIdx = (typeof initialIdx === 'number' && Number.isFinite(initialIdx))
      ? (count > 1 ? mod(Math.round(initialIdx), count) : 0)
      : activeItemIdx;

    listEl.innerHTML = '';
    if (centerRailEl) centerRailEl.innerHTML = '';

    slotEls = [];
    slotInnerEls = [];
    slotBoundItem = [];
    slotPointerNone = [];
    slotHidden = [];
    slotBgOp = [];

    centerCardEls = [];
    centerCardInnerEls = [];
    cardBoundItem = [];
    cardHidden = [];

    if (count > 0) {
      const looping = count > 1;
      const slotPoolCount = looping ? SLOT_POOL_SIZE : 1;
      const centerPoolCount = looping ? CENTER_POOL_SIZE : 1;

      const slotFrag = document.createDocumentFragment();
      for (let p = 0; p < slotPoolCount; p++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'oled-spinner-slot';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', 'false');

        const inner = document.createElement('span');
        inner.className = 'oled-spinner-slot-inner';
        btn.appendChild(inner);

        btn.addEventListener('click', (e) => {
          if (Date.now() < suppressClickUntil) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          e.stopPropagation();
          const idx = Number(btn.dataset.spinnerIdx);
          if (Number.isInteger(idx) && idx >= 0 && idx < currentItems.length) {
            commitSelection(idx);
          }
        });

        slotEls.push(btn);
        slotInnerEls.push(inner);
        slotBoundItem.push(-1);
        slotPointerNone.push(null);
        slotHidden.push(null);
        slotBgOp.push(null);
        slotFrag.appendChild(btn);
      }
      listEl.appendChild(slotFrag);

      if (centerRailEl) {
        const railFrag = document.createDocumentFragment();
        for (let p = 0; p < centerPoolCount; p++) {
          const card = document.createElement('div');
          card.className = 'os-center-card';

          const cardInner = document.createElement('div');
          cardInner.className = 'os-center-card-inner';
          card.appendChild(cardInner);

          centerCardEls.push(card);
          centerCardInnerEls.push(cardInner);
          cardBoundItem.push(-1);
          cardHidden.push(null);
          railFrag.appendChild(card);
        }
        centerRailEl.appendChild(railFrag);
      }
    }

    syncStageMetrics();
    pos = startIdx;
    vel = 0;
    snapTarget = startIdx;
    phase = 'idle';
    seatClickFired = true;
    lastTickVirtual = startIdx;
    renderFrame(pos, false);
  }

  function bindInteractions() {
    if (interactionsBound || !listEl || !backdropEl) return;
    interactionsBound = true;

    let holdTimer = null;
    let primeTimer = null;
    let activePtrId = null;
    let startX = 0;
    let startY = 0;
    let startLinearPos = 0;
    let startedInCenterBand = false;
    let startedSlotIdx = null;
    let wasCoastingOnDown = false;
    let pointerMoved = false;
    let holdFired = false;
    let dragSamples = [];

    const clearCenterHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (primeTimer) {
        clearTimeout(primeTimer);
        primeTimer = null;
      }
      if (centerOledEl) {
        centerOledEl.classList.remove('is-hold-priming');
      }
    };

    cancelCenterHold = () => {
      clearCenterHold();
      activePtrId = null;
      activeDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      wasCoastingOnDown = false;
      dragSamples = [];
    };

    backdropEl.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });

    listEl.addEventListener('touchmove', (e) => {
      if (isOpen() && activePtrId !== null && e.cancelable) {
        e.preventDefault();
      }
    }, { passive: false });

    listEl.addEventListener('wheel', (e) => {
      if (!isOpen() || currentItems.length === 0) return;
      if (e.cancelable) e.preventDefault();
      clearCenterHold();
      clearWheelTimer();
      stopPhysics();

      const looping = isLooping();
      const curLinear = invertDragDetent(pos, looping);
      const nextLinear = curLinear + e.deltaY / (TUNING.dragPxPerSlot * 1.35);
      pos = mapDragDetent(nextLinear, looping);
      vel = 0;
      phase = 'idle';
      seatClickFired = false;
      renderFrame(pos, true);

      wheelSnapTimer = setTimeout(() => {
        wheelSnapTimer = null;
        if (!isOpen() || activeDragging || currentItems.length === 0) return;
        snapTarget = isLooping() ? Math.round(pos) : 0;
        vel = 0;
        phase = 'snap';
        seatClickFired = false;
        startPhysicsLoop();
      }, 110);
    }, { passive: false });

    listEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle' || !isOpen()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearWheelTimer();
      clearCenterHold();
      wasCoastingOnDown = (phase === 'coast' && Math.abs(vel) > 0.65);
      stopPhysics();
      vel = 0;

      const looping = isLooping();
      const now = performance.now();
      activePtrId = e.pointerId;
      activeDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startLinearPos = invertDragDetent(pos, looping);
      pointerMoved = false;
      holdFired = false;
      dragSamples = [{ y: e.clientY, t: now }];

      const listRect = listEl.getBoundingClientRect();
      const centerY = listRect.top + listRect.height / 2;
      startedInCenterBand = Math.abs(e.clientY - centerY) <= (TUNING.centerH / 2);

      const slotBtn = !startedInCenterBand && e.target && e.target.closest
        ? e.target.closest('.oled-spinner-slot')
        : null;
      const parsedIdx = slotBtn ? Number(slotBtn.dataset.spinnerIdx) : NaN;
      startedSlotIdx = Number.isInteger(parsedIdx) ? parsedIdx : null;

      // Press-and-hold works strictly on the currently active item centered in the OLED band
      const hasHoldHandler = Boolean(activeConfig && typeof activeConfig.onHoldActive === 'function');
      if (hasHoldHandler && startedInCenterBand && !wasCoastingOnDown && centeredIdx === activeItemIdx) {
        primeTimer = setTimeout(() => {
          primeTimer = null;
          if (activePtrId !== null && !pointerMoved && centerOledEl) {
            centerOledEl.classList.add('is-hold-priming');
          }
        }, TUNING.holdPrimeMs);
        holdTimer = setTimeout(() => {
          holdTimer = null;
          if (activePtrId === null || pointerMoved || state.micState !== 'idle') return;
          if (centeredIdx !== activeItemIdx) return;
          holdFired = true;
          suppressClickUntil = Date.now() + 900;
          clearCenterHold();
          activePtrId = null;
          activeDragging = false;
          dragSamples = [];
          clearWindowSelection();
          try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
          const cfgCopy = activeConfig;
          const idxCopy = centeredIdx;
          const itemCopy = currentItems[idxCopy];
          close();
          if (cfgCopy && typeof cfgCopy.onHoldActive === 'function') {
            cfgCopy.onHoldActive(idxCopy, itemCopy);
          }
        }, TUNING.holdMs);
      }
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !isOpen()) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!pointerMoved) {
        if (Math.hypot(dx, dy) <= TUNING.holdMoveCancelPx) return;
        pointerMoved = true;
        clearCenterHold();
        phase = 'drag';
        seatClickFired = false;
      }

      const looping = isLooping();
      const linearPos = startLinearPos - (dy / TUNING.dragPxPerSlot);
      pos = mapDragDetent(linearPos, looping);

      const now = performance.now();
      dragSamples.push({ y: e.clientY, t: now });
      const cutoff = now - 95;
      while (dragSamples.length > 2 && dragSamples[0].t < cutoff) {
        dragSamples.shift();
      }

      renderFrame(pos, true);
    }, { passive: true });

    const finishPointer = (e, allowTap) => {
      if (activePtrId === null || (e && e.pointerId !== activePtrId)) return;

      const wasCenterTap = allowTap && startedInCenterBand && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const tapSlotIdx = (allowTap && !startedInCenterBand && startedSlotIdx !== null && !pointerMoved && !holdFired && !wasCoastingOnDown)
        ? startedSlotIdx
        : null;
      const wasEmptyTap = allowTap && !startedInCenterBand && startedSlotIdx === null && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const samples = dragSamples;

      clearCenterHold();
      activePtrId = null;
      activeDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      wasCoastingOnDown = false;
      dragSamples = [];

      if (holdFired) return;

      if (wasCenterTap) {
        suppressClickUntil = Date.now() + 400;
        commitSelection(centeredIdx);
        return;
      }

      if (tapSlotIdx !== null) {
        suppressClickUntil = Date.now() + 400;
        commitSelection(tapSlotIdx);
        return;
      }

      if (wasEmptyTap) {
        suppressClickUntil = Date.now() + 300;
        close();
        return;
      }

      suppressClickUntil = Date.now() + 300;
      if (!isOpen() || currentItems.length === 0) return;

      const looping = isLooping();
      const now = performance.now();
      let velSlotsPerSec = 0;

      if (pointerMoved && samples.length >= 2) {
        const last = samples[samples.length - 1];
        if (now - last.t <= 75) {
          let first = samples[0];
          for (let i = samples.length - 2; i >= 0; i--) {
            if (last.t - samples[i].t >= 24) {
              first = samples[i];
              break;
            }
          }
          const dtSec = (last.t - first.t) / 1000;
          if (dtSec > 0.004) {
            const rawSlotsPerSec = -((last.y - first.y) / dtSec) / TUNING.dragPxPerSlot;
            const absScaled = Math.abs(rawSlotsPerSec) * TUNING.flickGain;
            const velMag = TUNING.maxVel * Math.tanh(absScaled / TUNING.maxVel);
            velSlotsPerSec = (rawSlotsPerSec >= 0 ? 1 : -1) * velMag;
          }
        }
      }

      vel = velSlotsPerSec;
      seatClickFired = false;

      if (!looping) {
        phase = 'snap';
        snapTarget = 0;
      } else {
        const pot0 = (TUNING.detentTorque / TWO_PI) * (1 - Math.cos(TWO_PI * pos));
        const energy0 = 0.5 * vel * vel + pot0;

        if (energy0 > DETENT_BARRIER * 1.38) {
          phase = 'coast';
        } else {
          phase = 'snap';
          if (Math.abs(vel) > 1.35) {
            snapTarget = vel > 0 ? Math.floor(pos) + 1 : Math.ceil(pos) - 1;
          } else {
            snapTarget = Math.round(pos);
          }
        }
      }
      startPhysicsLoop();
    };

    window.addEventListener('pointerup', (e) => finishPointer(e, true), { passive: true });
    window.addEventListener('pointercancel', (e) => finishPointer(e, false), { passive: true });
    listEl.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function open(config) {
    if (state.micState !== 'idle' || !config || !ensureDom()) return false;

    const prevOnClose = (isOpen() && activeConfig && activeConfig.id !== config.id && typeof activeConfig.onClose === 'function')
      ? activeConfig.onClose
      : null;

    stopPhysics();
    clearWheelTimer();
    clearClickAnims();
    activeDragging = false;

    activeConfig = config;
    activeId = typeof config.id === 'string' && config.id ? config.id : 'default';

    if (typeof config.bottomOffsetPx === 'number' && Number.isFinite(config.bottomOffsetPx)) {
      setBottomOffset(config.bottomOffsetPx);
    }
    if (config.ariaLabel) {
      panelEl.setAttribute('aria-label', config.ariaLabel);
    }
    if (config.listAriaLabel && listEl) {
      listEl.setAttribute('aria-label', config.listAriaLabel);
    }

    const items = Array.isArray(config.items) ? config.items : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, items.length - 1), Number(config.activeIndex) || 0));
    const initialIdx = (typeof config.initialIndex === 'number' && Number.isFinite(config.initialIndex))
      ? config.initialIndex
      : activeIdx;

    renderItems(items, activeIdx, initialIdx);
    snapImmediate(initialIdx);

    backdropEl.classList.add('visible');
    backdropEl.setAttribute('aria-hidden', 'false');
    panelEl.classList.add('open');
    panelEl.setAttribute('aria-hidden', 'false');

    if (prevOnClose) {
      try { prevOnClose(); } catch (_) {}
    }
    return true;
  }

  function refresh(configPatch) {
    if (!isOpen() || activeDragging || !configPatch) return;
    if (configPatch.id && activeId && configPatch.id !== activeId) return;

    activeConfig = Object.assign({}, activeConfig || {}, configPatch);
    const items = Array.isArray(activeConfig.items) ? activeConfig.items : currentItems;
    const activeIdx = Math.max(0, Math.min(Math.max(0, items.length - 1), Number(activeConfig.activeIndex) || 0));
    const keepIdx = (typeof configPatch.initialIndex === 'number' && Number.isFinite(configPatch.initialIndex))
      ? configPatch.initialIndex
      : centeredIdx;

    renderItems(items, activeIdx, keepIdx);
    snapImmediate(keepIdx);
  }

  function syncLayout() {
    if (!isOpen()) return;
    syncStageMetrics();
    snapImmediate();
  }

  function close() {
    if (typeof cancelCenterHold === 'function') {
      cancelCenterHold();
    }
    stopPhysics();
    clearWheelTimer();
    clearClickAnims();
    activeDragging = false;
    vel = 0;
    phase = 'idle';
    seatClickFired = true;

    const wasOpen = Boolean(panelEl && panelEl.classList.contains('open'));
    const prevConfig = activeConfig;
    activeConfig = null;
    activeId = null;

    if (panelEl) {
      panelEl.classList.remove('open');
      panelEl.setAttribute('aria-hidden', 'true');
    }
    if (backdropEl) {
      backdropEl.classList.remove('visible');
      backdropEl.setAttribute('aria-hidden', 'true');
    }

    if (wasOpen && prevConfig && typeof prevConfig.onClose === 'function') {
      try { prevConfig.onClose(); } catch (_) {}
    }
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('mic:starting', () => close());
  }

  APP.spinner = {
    open,
    close,
    refresh,
    syncLayout,
    setBottomOffset,
    isOpen,
    isDragging,
    getActiveId,
    getCenteredIndex
  };
})(window.APP = window.APP || {});
