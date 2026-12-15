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

    // Kinetic flywheel + magnetic detent physics
    dragPxPerSlot: 70,
    dragDetent: 0.30,     // subtle tactile valley notch under finger without stickiness
    maxVel: 16.5,         // weighted flywheel speed ceiling (slots/sec)
    flickGain: 0.68,      // tempered flick gain so light swipes stay controlled
    decay: 1.32,          // smooth weighted coast without runaway spin (1/sec)
    detentTorque: 16.0,   // rhythmic magnetic ratchet torque during coast
    springK: 320,         // crisp detent capture stiffness
    springC: 21.8,        // underdamped (zeta ~0.61 -> tactile micro-overshoot settle)
    overscrollMax: 0.42,  // single-item rubber-band cap (slots)

    // 3D cylindrical barrel projection
    cylinderRadius: 340,  // virtual drum radius (px) preserving center OLED clearance
    perspective: 920      // 3D viewport perspective depth (px)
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
      bottom: calc(var(--panels-bottom) + 6px);
      height: var(--os-stage-h);
      max-height: calc(100dvh - var(--safe-top) - var(--panels-bottom) - 16px);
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

    .oled-spinner-panel:not(.open),
    .oled-spinner-panel:not(.open) * {
      pointer-events: none !important;
      touch-action: auto !important;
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
      perspective: ${TUNING.perspective}px;
      -webkit-perspective: ${TUNING.perspective}px;
      perspective-origin: 50% 50%;
      -webkit-perspective-origin: 50% 50%;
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
      transform-origin: 50% 50%;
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
      padding: 0 36px;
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
      left: 16px;
      right: 16px;
      top: 2px;
      bottom: 2px;
      z-index: 0;
      border-radius: 9999px;
      pointer-events: none;
      opacity: var(--os-bg-op, 1);
      background-color: rgba(22, 22, 24, 0.88);
      background-image: linear-gradient(
        180deg,
        rgba(255, 255, 255, 0.028) 0%,
        rgba(255, 255, 255, 0.005) 42%,
        rgba(0, 0, 0, 0.07) 100%
      );
      box-shadow:
        0 3px 12px rgba(0, 0, 0, 0.42),
        inset 0 0.5px 0 rgba(255, 255, 255, 0.05);
      transition: background-color 0.14s ease;
    }

    .oled-spinner-slot-inner::after {
      content: "";
      position: absolute;
      left: 16px;
      right: 16px;
      top: 2px;
      bottom: 2px;
      z-index: 0;
      border-radius: 9999px;
      padding: 1px;
      pointer-events: none;
      opacity: var(--os-bg-op, 1);
      background: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.27) 0%,
        rgba(255, 255, 255, 0.13) 22%,
        rgba(255, 255, 255, 0.085) 50%,
        rgba(255, 255, 255, 0.125) 78%,
        rgba(255, 255, 255, 0.24) 100%
      );
      -webkit-mask:
        linear-gradient(#fff 0 0) content-box,
        linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask:
        linear-gradient(#fff 0 0) content-box,
        linear-gradient(#fff 0 0);
      mask-composite: exclude;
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
      background-color: rgba(34, 34, 38, 0.94);
    }

    .oled-spinner-slot:active .oled-spinner-slot-inner::after {
      background: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.34) 0%,
        rgba(255, 255, 255, 0.17) 22%,
        rgba(255, 255, 255, 0.11) 50%,
        rgba(255, 255, 255, 0.16) 78%,
        rgba(255, 255, 255, 0.30) 100%
      );
    }

    .oled-spinner-name {
      flex: 1 1 auto;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 17.5px;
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
      color: rgba(218, 220, 228, 0.74);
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
      inset: 0;
      z-index: 1;
      pointer-events: none;
      overflow: visible;
    }

    .os-center-oled-fill {
      position: relative;
      width: 100%;
      height: 100%;
      background-color: #000000;
    }

    .os-center-oled-fill::before,
    .os-center-oled-fill::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      pointer-events: none;
    }

    .os-center-oled-fill::before {
      bottom: calc(100% - 1px);
      height: 22px;
      background: linear-gradient(
        0deg,
        #000000 0%,
        rgba(0, 0, 0, 0.92) 10%,
        rgba(0, 0, 0, 0.66) 26%,
        rgba(0, 0, 0, 0.34) 46%,
        rgba(0, 0, 0, 0.12) 68%,
        rgba(0, 0, 0, 0.03) 86%,
        rgba(0, 0, 0, 0) 100%
      );
    }

    .os-center-oled-fill::after {
      top: calc(100% - 1px);
      height: 26px;
      background: linear-gradient(
        180deg,
        #000000 0%,
        rgba(0, 0, 0, 0.94) 10%,
        rgba(0, 0, 0, 0.68) 26%,
        rgba(0, 0, 0, 0.36) 46%,
        rgba(0, 0, 0, 0.13) 68%,
        rgba(0, 0, 0, 0.03) 86%,
        rgba(0, 0, 0, 0) 100%
      );
    }

    .os-center-oled-viewport {
      position: relative;
      z-index: 2;
      width: 100%;
      height: 100%;
      overflow: hidden;
      pointer-events: none;
      -webkit-mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.75) 3%, #000 8%, #000 95%, rgba(0, 0, 0, 0.75) 98%, transparent 100%);
      mask-image: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.75) 3%, #000 8%, #000 95%, rgba(0, 0, 0, 0.75) 98%, transparent 100%);
      transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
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
      position: relative;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }

    .os-center-card-inner.is-tick-down .os-center-title-wrap {
      animation: osTickDown 0.28s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .os-center-card-inner.is-tick-up .os-center-title-wrap {
      animation: osTickUp 0.28s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .os-center-card-inner.is-seat-click .os-center-title-wrap {
      animation: osSeatClick 0.46s cubic-bezier(0.22, 1, 0.36, 1);
    }

    @keyframes osTickDown {
      0% { transform: translate3d(0, 1.4px, 0) scale(0.974); }
      48% { transform: translate3d(0, -0.3px, 0) scale(1.016); }
      100% { transform: translate3d(0, 0, 0) scale(1); }
    }

    @keyframes osTickUp {
      0% { transform: translate3d(0, -1.4px, 0) scale(0.974); }
      48% { transform: translate3d(0, 0.3px, 0) scale(1.016); }
      100% { transform: translate3d(0, 0, 0) scale(1); }
    }

    @keyframes osSeatClick {
      0% { transform: scale(0.96); }
      44% { transform: scale(1.036); }
      76% { transform: scale(0.996); }
      100% { transform: scale(1); }
    }

    .os-center-menu-btn {
      position: absolute;
      left: 14px;
      top: 50%;
      transform: translate3d(0, -50%, 0);
      z-index: 5;
      width: 36px;
      height: 42px;
      padding: 0;
      background: transparent;
      color: rgba(218, 222, 232, 0.74);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      pointer-events: auto;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
      transition: color 0.14s ease, transform 0.12s ease, opacity 0.14s ease;
    }

    .os-center-menu-btn svg {
      width: 20px;
      height: 20px;
      display: block;
      fill: currentColor;
      stroke: none;
      transform-origin: center center;
      will-change: transform, opacity;
    }

    .os-center-menu-btn svg circle {
      will-change: opacity;
    }

    .os-center-menu-btn:active {
      color: #ffffff;
      transform: translate3d(0, -50%, 0) scale(0.9);
    }

    .os-center-menu-btn.is-hidden {
      display: none;
    }

    .oled-spinner-panel:not(.open) .os-center-menu-btn {
      pointer-events: none;
    }

    .oled-spinner-fab-cluster {
      --fab-size: 50px;
      --fab-offset: calc(var(--fab-size) * 2 - 10px);
      right: 55px;
      bottom: calc(max(49px, calc(var(--safe-bottom) + 23px)) + 76px);
      z-index: 54;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, 16px, 0);
      transition:
        opacity 0.16s ease,
        transform 0.18s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0.18s;
    }

    .oled-spinner-fab-cluster.open {
      opacity: 1;
      visibility: visible;
      transform: translate3d(0, 0, 0);
      transition:
        opacity 0.16s ease,
        transform 0.18s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0s;
    }

    .oled-spinner-fab-cluster:not(.open) .fab-main,
    .oled-spinner-fab-cluster:not(.open) .fab-sat {
      pointer-events: none !important;
    }

    .oled-spinner-fab-cluster:not(.open) .fab-sat {
      opacity: 0;
      transform: translate3d(0, 0, 0) scale(0.32);
      transition: none;
    }

    .oled-spinner-fab-cluster .fab-sat svg {
      width: 32px;
      height: 32px;
      stroke-width: 1.8;
    }

    .oled-spinner-left-actions {
      --os-act-size: 42px;
      position: absolute;
      left: 55px;
      bottom: calc(max(49px, calc(var(--safe-bottom) + 23px)) + 76px);
      height: 50px;
      z-index: 54;
      display: flex;
      align-items: center;
      gap: 14px;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, 16px, 0);
      transition:
        opacity 0.16s ease,
        transform 0.18s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0.18s;
    }

    .oled-spinner-left-actions.open {
      opacity: 1;
      visibility: visible;
      transform: translate3d(0, 0, 0);
      transition:
        opacity 0.16s ease,
        transform 0.18s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0s;
    }

    .oled-spinner-left-actions.is-empty {
      display: none;
    }

    .oled-spinner-left-btn {
      position: relative;
      width: var(--os-act-size);
      height: var(--os-act-size);
      min-width: var(--os-act-size);
      min-height: var(--os-act-size);
      border-radius: 50%;
      background-color: #16171b;
      color: #d6d9e2;
      box-shadow:
        0 8px 24px rgba(0, 0, 0, 0.72),
        0 2px 6px rgba(0, 0, 0, 0.45);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      pointer-events: auto;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
      transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
    }

    .oled-spinner-left-btn::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      padding: 1px;
      pointer-events: none;
      background: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.24) 0%,
        rgba(255, 255, 255, 0.09) 24%,
        rgba(255, 255, 255, 0.03) 50%,
        rgba(255, 255, 255, 0.09) 76%,
        rgba(255, 255, 255, 0.22) 100%
      );
      -webkit-mask:
        linear-gradient(#fff 0 0) content-box,
        linear-gradient(#fff 0 0);
      -webkit-mask-composite: xor;
      mask:
        linear-gradient(#fff 0 0) content-box,
        linear-gradient(#fff 0 0);
      mask-composite: exclude;
    }

    .oled-spinner-left-btn svg {
      width: 19px;
      height: 19px;
      flex-shrink: 0;
      stroke: currentColor;
      fill: none;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
      pointer-events: none;
    }

    .oled-spinner-left-btn:active:not(:disabled) {
      background-color: #24262d;
      color: #ffffff;
      transform: scale(0.9);
    }

    .oled-spinner-left-btn:disabled {
      opacity: 0.42;
      pointer-events: none;
    }

    .oled-spinner-left-actions:not(.open) .oled-spinner-left-btn {
      pointer-events: none !important;
    }

    .os-center-title-wrap {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      max-width: calc(100% - 48px);
      transform-origin: center center;
      will-change: transform;
    }

    .os-center-name {
      max-width: 100%;
      font-family: var(--font-sans);
      font-size: 25px;
      font-weight: 600;
      line-height: 1.15;
      letter-spacing: -0.022em;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-center-title-badge {
      position: absolute;
      left: calc(100% + 4px);
      top: -10px;
      width: 20px;
      height: 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 0;
      color: rgba(244, 246, 250, 0.84);
      pointer-events: none;
    }

    .os-center-title-badge svg {
      width: 20px;
      height: 20px;
      display: block;
    }

    .os-center-meta {
      position: absolute;
      right: 0;
      bottom: 4px;
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 4px;
      line-height: 0;
      color: rgba(146, 150, 162, 0.85);
    }

    .oled-spinner-panel.os-meta-middle .os-center-meta {
      top: 50%;
      right: -16px;
      bottom: auto;
      transform: translate3d(0, -50%, 0);
    }

    .oled-spinner-panel.os-meta-middle .os-center-card-inner:not(.has-center-meta) .os-center-title-wrap {
      max-width: calc(100% - 76px);
    }

    .oled-spinner-panel.os-meta-middle .os-center-card-inner.has-center-meta {
      padding-left: 24px;
      padding-right: 106px;
    }

    .oled-spinner-panel.os-meta-middle .os-center-card-inner.has-center-meta .os-center-title-wrap {
      max-width: calc(100% - 26px);
      margin-right: 18px;
    }

    .os-center-meta:empty {
      display: none;
    }

    /* Voice selector right-side linked personas plaque */
    .os-voice-link-card {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      justify-content: center;
      gap: 2px;
      min-width: 72px;
      max-width: 108px;
      max-height: calc(var(--os-center-h) - 18px);
      padding: 5px 8px;
      border-radius: 12px;
      background-color: rgba(255, 255, 255, 0.055);
      box-shadow:
        inset 0 0.5px 0 rgba(255, 255, 255, 0.08),
        0 2px 10px rgba(0, 0, 0, 0.45);
      overflow: hidden;
      line-height: 1.2;
      text-align: right;
      pointer-events: none;
    }

    .os-vlink-head {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 3px;
      width: 100%;
      font-family: var(--font-sans);
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.01em;
      line-height: 1.2;
      color: rgba(164, 168, 182, 0.86);
      white-space: nowrap;
    }

    .os-vlink-head svg {
      width: 11px;
      height: 11px;
      flex-shrink: 0;
      display: block;
    }

    .os-vlink-list {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 1px;
      width: 100%;
      min-width: 0;
      overflow: hidden;
    }

    .os-vlink-item {
      display: block;
      width: 100%;
      font-family: var(--font-sans);
      font-size: 10.5px;
      font-weight: 500;
      line-height: 1.22;
      letter-spacing: -0.01em;
      color: rgba(236, 238, 244, 0.92);
      text-align: right;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-vlink-more {
      display: block;
      width: 100%;
      font-family: var(--font-sans);
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.05;
      letter-spacing: 0.08em;
      color: rgba(176, 180, 194, 0.82);
      text-align: right;
    }

    /* Shared icon & badge helpers for spinner content (Persona, Voice, etc.) */
    .os-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      line-height: 0;
    }

    .os-ico svg {
      display: block;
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

    /* Peripheral slot meta sizing: -15% scaled icon+logo composition, enlarged link icon pill for voices */
    .oled-spinner-meta {
      align-self: center;
      height: 100%;
      gap: 4px;
      line-height: 0;
      color: rgba(148, 152, 164, 0.68);
    }

    .oled-spinner-meta .os-ico-persona {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 1.1px currentColor;
      color: rgba(148, 152, 164, 0.68);
      opacity: 1;
    }

    .oled-spinner-meta .os-ico-persona svg {
      width: 13px;
      height: 13px;
    }

    .oled-spinner-meta .os-ico-vendor + .os-ico-wave {
      margin-left: 5px;
    }

    .oled-spinner-meta .os-ico-wave {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 1.1px currentColor;
      color: rgba(148, 152, 164, 0.68);
      opacity: 1;
    }

    .oled-spinner-meta .os-ico-wave svg {
      width: 14px;
      height: 14px;
    }

    .oled-spinner-meta .os-ico-link-pill {
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background-color: rgba(255, 255, 255, 0.075);
      box-shadow: inset 0 0 0 1.2px rgba(176, 180, 194, 0.72);
      color: rgba(214, 218, 228, 0.88);
      margin-right: 2px;
      opacity: 1;
    }

    .oled-spinner-meta .os-ico-link-pill svg {
      width: 15px;
      height: 15px;
    }

    .oled-spinner-meta .os-ico-vendor {
      width: 27px;
      height: 27px;
      align-self: center;
      color: rgba(148, 152, 164, 0.68);
      opacity: 1;
    }

    .oled-spinner-meta .os-ico-vendor svg {
      width: 27px;
      height: 27px;
      opacity: 1;
    }

    .oled-spinner-meta .os-meta-auto {
      height: 27px;
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: rgba(148, 152, 164, 0.68);
    }

    /* Center selector meta sizing: -15% scaled icon+logo composition */
    .os-center-meta .os-ico-persona {
      width: 17px;
      height: 17px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 1.1px currentColor;
      color: rgba(146, 150, 162, 0.82);
      opacity: 1;
    }

    .os-center-meta .os-ico-persona svg {
      width: 12px;
      height: 12px;
    }

    .os-center-meta .os-ico-vendor + .os-ico-wave {
      margin-left: 7px;
    }

    .os-center-meta .os-ico-wave {
      width: 17px;
      height: 17px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 1.1px currentColor;
      color: rgba(146, 150, 162, 0.82);
      opacity: 1;
    }

    .os-center-meta .os-ico-wave svg {
      width: 13px;
      height: 13px;
    }

    .os-center-meta .os-ico-vendor {
      width: 26px;
      height: 26px;
      color: rgba(244, 246, 250, 0.84);
      opacity: 1;
    }

    .os-center-meta .os-ico-vendor svg {
      width: 26px;
      height: 26px;
      opacity: 1;
    }

    .os-center-meta .os-meta-auto {
      height: 26px;
      font-size: 9.5px;
      font-weight: 650;
      letter-spacing: 0.05em;
      color: rgba(255, 255, 255, 0.72);
    }

    .os-ico-vendor.is-inherited {
      opacity: 1;
    }

    @media (max-width: 395px) {
      .os-center-menu-btn {
        left: 8px;
      }
      .os-center-name {
        font-size: 23.5px;
      }
      .os-center-title-badge {
        width: 18px;
        height: 18px;
        top: -9px;
      }
      .os-center-title-badge svg {
        width: 18px;
        height: 18px;
      }
      .oled-spinner-slot-inner {
        padding: 0 30px;
      }
      .oled-spinner-slot-inner::before,
      .oled-spinner-slot-inner::after {
        left: 14px;
        right: 14px;
      }
      .os-center-card {
        padding: 0 24px;
      }
      .oled-spinner-panel.os-meta-middle .os-center-meta {
        right: -12px;
      }
      .oled-spinner-panel.os-meta-middle .os-center-card-inner.has-center-meta {
        padding-left: 22px;
        padding-right: 98px;
      }
      .os-voice-link-card {
        max-width: 98px;
        padding: 5px 7px;
      }
      .oled-spinner-meta {
        gap: 3.5px;
      }
      .oled-spinner-meta .os-ico-vendor + .os-ico-wave {
        margin-left: 4px;
      }
      .os-center-meta .os-ico-vendor + .os-ico-wave {
        margin-left: 6px;
      }
      .oled-spinner-left-actions {
        left: 36px;
        gap: 12px;
      }
    }
  `;

  let backdropEl = null;
  let panelEl = null;
  let listEl = null;
  let centerOledEl = null;
  let centerRailEl = null;
  let centerMenuBtnEl = null;
  let centerMenuSvgEl = null;
  let centerMenuDotEls = [];
  let fabClusterEl = null;
  let leftActionsEl = null;
  let closeFabEl = null;
  let confirmFabEl = null;
  let confirmFabExpanded = false;
  let closeRecoilTimer = null;
  let closeHideTimer = null;
  let dragSettleTimer = null;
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
  let phase = 'idle'; // 'idle' | 'drag' | 'coast' | 'snap' | 'pick'
  let snapTarget = 0;
  let pickStartPos = 0;
  let pickTargetPos = 0;
  let pickStartTs = 0;
  let pickDurationMs = 200;
  let pickCommitIdx = null;
  let pickCloseTimer = null;
  let seatClickFired = true;
  let animRafId = 0;
  let lastAnimTs = 0;
  let centeredIdx = 0;
  let lastTickVirtual = 0;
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
    if (panelEl && backdropEl && listEl && centerOledEl && centerRailEl && centerMenuBtnEl && fabClusterEl && leftActionsEl && closeFabEl && confirmFabEl) return true;
    if (!appShell) return false;

    backdropEl = document.getElementById('oledSpinnerBackdrop');
    if (!backdropEl) {
      backdropEl = document.createElement('div');
      backdropEl.id = 'oledSpinnerBackdrop';
      backdropEl.className = 'oled-spinner-backdrop';
      backdropEl.setAttribute('aria-hidden', 'true');
      backdropEl.hidden = true;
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
      panelEl.hidden = true;
      panelEl.innerHTML =
        '<div class="oled-spinner-viewport">' +
          '<div class="oled-spinner-list" id="oledSpinnerList" role="listbox" aria-label="Options"></div>' +
        '</div>' +
        '<div class="os-center-oled" id="oledSpinnerCenterOled">' +
          '<div class="os-center-oled-bg" aria-hidden="true"><div class="os-center-oled-fill"></div></div>' +
          '<button type="button" class="os-center-menu-btn is-hidden" id="oledSpinnerCenterMenuBtn" aria-label="Settings">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5.5" r="1.75"></circle><circle cx="12" cy="12" r="1.75"></circle><circle cx="12" cy="18.5" r="1.75"></circle></svg>' +
          '</button>' +
          '<div class="os-center-oled-viewport" aria-hidden="true">' +
            '<div class="os-center-rail" id="oledSpinnerCenterRail"></div>' +
          '</div>' +
        '</div>';
    }

    fabClusterEl = document.getElementById('oledSpinnerFabCluster');
    if (!fabClusterEl) {
      fabClusterEl = document.createElement('div');
      fabClusterEl.id = 'oledSpinnerFabCluster';
      fabClusterEl.className = 'fab-cluster oled-spinner-fab-cluster';
      fabClusterEl.setAttribute('data-fab-dir', 'fan-left');
      fabClusterEl.setAttribute('aria-hidden', 'true');
      fabClusterEl.hidden = true;
      fabClusterEl.innerHTML =
        '<button class="fab-sat" id="oledSpinnerConfirmBtn" data-slot="1" type="button" aria-label="Confirm selection" aria-hidden="true" tabindex="-1">' +
          '<span class="fab-sat-icon">' +
            '<svg viewBox="0 0 32 32" aria-hidden="true">' +
              '<polyline points="6.5 16.5 13.2 23.2 25.5 9.2"></polyline>' +
            '</svg>' +
          '</span>' +
        '</button>' +
        '<button class="fab-main" id="oledSpinnerCloseBtn" type="button" aria-label="Close">' +
          '<svg viewBox="0 0 32 32" aria-hidden="true">' +
            '<line x1="27" y1="5" x2="5" y2="27"></line>' +
            '<line x1="5" y1="5" x2="27" y2="27"></line>' +
          '</svg>' +
        '</button>';
    }

    leftActionsEl = document.getElementById('oledSpinnerLeftActions');
    if (!leftActionsEl) {
      leftActionsEl = document.createElement('div');
      leftActionsEl.id = 'oledSpinnerLeftActions';
      leftActionsEl.className = 'oled-spinner-left-actions is-empty';
      leftActionsEl.setAttribute('aria-hidden', 'true');
      leftActionsEl.hidden = true;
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
    if (!fabClusterEl.parentNode) {
      if (popoverBackdropEl && popoverBackdropEl.parentNode === appShell) {
        appShell.insertBefore(fabClusterEl, popoverBackdropEl);
      } else {
        appShell.appendChild(fabClusterEl);
      }
    }
    if (!leftActionsEl.parentNode) {
      if (popoverBackdropEl && popoverBackdropEl.parentNode === appShell) {
        appShell.insertBefore(leftActionsEl, popoverBackdropEl);
      } else {
        appShell.appendChild(leftActionsEl);
      }
    }

    listEl = document.getElementById('oledSpinnerList');
    centerOledEl = document.getElementById('oledSpinnerCenterOled');
    centerRailEl = document.getElementById('oledSpinnerCenterRail');
    centerMenuBtnEl = document.getElementById('oledSpinnerCenterMenuBtn');
    centerMenuSvgEl = centerMenuBtnEl ? centerMenuBtnEl.querySelector('svg') : null;
    centerMenuDotEls = centerMenuSvgEl ? Array.from(centerMenuSvgEl.querySelectorAll('circle')) : [];
    closeFabEl = document.getElementById('oledSpinnerCloseBtn');
    confirmFabEl = document.getElementById('oledSpinnerConfirmBtn');

    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    bindInteractions();
    return Boolean(panelEl && listEl && centerOledEl && centerRailEl);
  }

  function renderLeftActions(actions) {
    if (!leftActionsEl) return;
    leftActionsEl.innerHTML = '';
    const list = Array.isArray(actions) ? actions.filter((a) => a && typeof a === 'object') : [];
    if (list.length === 0) {
      leftActionsEl.classList.add('is-empty');
      leftActionsEl.classList.remove('open');
      leftActionsEl.setAttribute('aria-hidden', 'true');
      return;
    }

    leftActionsEl.classList.remove('is-empty');
    const frag = document.createDocumentFragment();
    list.forEach((act, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'oled-spinner-left-btn';
      const actId = typeof act.id === 'string' && act.id ? act.id : String(i);
      btn.id = `oledSpinnerLeftBtn-${actId}`;
      btn.dataset.actionId = actId;
      const label = typeof act.ariaLabel === 'string' && act.ariaLabel ? act.ariaLabel : (act.title || actId);
      btn.setAttribute('aria-label', label);
      if (typeof act.title === 'string' && act.title) {
        btn.title = act.title;
      }
      if (act.disabled) {
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
      }
      btn.innerHTML = typeof act.iconHtml === 'string' ? act.iconHtml : '';

      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      }, { passive: true });

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen() || btn.disabled) return;
        const count = currentItems.length;
        const idxCopy = count > 1 ? mod(Math.round(pos), count) : 0;
        const itemCopy = currentItems[idxCopy];
        suppressClickUntil = Date.now() + 450;
        if (act.closeOnClick) {
          close();
        }
        if (typeof act.onClick === 'function') {
          act.onClick(idxCopy, itemCopy, btn);
        }
      });

      frag.appendChild(btn);
    });
    leftActionsEl.appendChild(frag);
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
    if (cardAnimTimer) {
      clearTimeout(cardAnimTimer);
      cardAnimTimer = null;
    }
    if (cardAnimEl) {
      cardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      cardAnimEl = null;
    }
  }

  function clearDragSettleTimer() {
    if (dragSettleTimer) {
      clearTimeout(dragSettleTimer);
      dragSettleTimer = null;
    }
  }

  function clearCloseRecoil() {
    if (closeRecoilTimer) {
      clearTimeout(closeRecoilTimer);
      closeRecoilTimer = null;
    }
    if (closeFabEl) {
      closeFabEl.classList.remove('is-launching');
    }
  }

  function setConfirmFabExpanded(expanded, opts = null) {
    const next = Boolean(expanded) && currentItems.length > 1;
    const prev = confirmFabExpanded;
    const silent = Boolean(opts && opts.silent);
    confirmFabExpanded = next;

    if (fabClusterEl) {
      fabClusterEl.classList.toggle('is-expanded', next);
    }
    if (confirmFabEl) {
      confirmFabEl.setAttribute('aria-hidden', String(!next));
      confirmFabEl.tabIndex = next ? 0 : -1;
    }

    if (!silent && next && !prev && closeFabEl && isOpen()) {
      clearCloseRecoil();
      void closeFabEl.offsetWidth;
      closeFabEl.classList.add('is-launching');
      closeRecoilTimer = setTimeout(() => {
        closeRecoilTimer = null;
        if (closeFabEl) closeFabEl.classList.remove('is-launching');
      }, 420);
    } else if (silent) {
      clearCloseRecoil();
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
      }, 310);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(3);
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
      }, 490);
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

  function clearPickCommit() {
    if (pickCloseTimer) {
      clearTimeout(pickCloseTimer);
      pickCloseTimer = null;
    }
    pickCommitIdx = null;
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
    const inner = centerCardInnerEls[poolIdx];
    const item = currentItems[itemIdx];
    const label = (item && typeof item.label === 'string') ? item.label : String(itemIdx + 1);
    const centerTitleBadgeHtml = (item && typeof item.centerTitleBadgeHtml === 'string') ? item.centerTitleBadgeHtml : '';
    const centerMetaHtml = (item && typeof item.centerMetaHtml === 'string') ? item.centerMetaHtml : '';

    card.dataset.spinnerIdx = String(itemIdx);
    inner.classList.toggle('has-center-meta', Boolean(centerMetaHtml));
    inner.innerHTML =
      `<span class="os-center-title-wrap${centerTitleBadgeHtml ? ' has-title-badge' : ''}">` +
        `<span class="os-center-name">${escapeHtml(label)}</span>` +
        (centerTitleBadgeHtml ? `<span class="os-center-title-badge" aria-hidden="true">${centerTitleBadgeHtml}</span>` : '') +
      `</span>` +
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

    // Sync 3-dot settings icon shimmer/cross-fade smoothly with drum rotation
    if (centerMenuSvgEl && centerMenuDotEls.length > 0) {
      const distFromDetent = looping
        ? Math.abs(curPos - nearestVirtual)
        : Math.min(0.5, Math.abs(curPos));
      if (distFromDetent < 0.004) {
        centerMenuSvgEl.style.transform = 'scale(1)';
        for (let i = 0; i < centerMenuDotEls.length; i++) {
          centerMenuDotEls[i].style.opacity = '1';
        }
      } else {
        const motionMix = smoothstep(0.01, 0.16, distFromDetent);
        const midDip = Math.pow(Math.sin(Math.PI * curPos), 2);
        const svgScale = 1 - 0.11 * midDip;
        const spread = 0.085 * motionMix;
        centerMenuSvgEl.style.transform = `scale(${svgScale.toFixed(4)})`;
        for (let i = 0; i < centerMenuDotEls.length; i++) {
          const offsetIdx = i - 1; // -1, 0, +1
          const dotDip = Math.pow(Math.sin(Math.PI * (curPos + offsetIdx * spread)), 2);
          const dotOp = 1 - 0.84 * dotDip;
          centerMenuDotEls[i].style.opacity = dotOp.toFixed(3);
        }
      }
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
            cardEl.style.transform = `translate3d(0, ${(d * TUNING.centerH).toFixed(2)}px, 0) scale(0.93)`;
          }
        } else {
          cardHidden[p] = false;
          const cardOp = 1 - smoothstep(0.08, 0.78, absD);
          const cardScale = 0.93 + 0.07 * cardOp;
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
      slotEl.dataset.spinnerVirtual = String(v);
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
        slotEl.style.visibility = '';
      }

      const sign = d >= 0 ? 1 : -1;
      const push = sign * EXTRA_SPREAD * smoothstep(0, 1.12, absD);
      const arc = d * STRIDE + push;
      const R = TUNING.cylinderRadius;
      const angleRad = Math.max(-1.32, Math.min(1.32, arc / R));
      const angleDeg = -angleRad * (180 / Math.PI);
      const cosA = Math.cos(angleRad);
      const y = Math.sin(angleRad) * R;
      const z = (cosA - 1) * R;

      let opacity;
      if (absD <= 0.34) {
        opacity = 0;
      } else if (absD < 0.86) {
        opacity = smoothstep(0.34, 0.86, absD);
      } else {
        opacity = Math.max(0.34, Math.pow(Math.max(0, cosA), 0.72));
        if (absD > 4.1) {
          opacity *= 1 - smoothstep(4.1, 4.65, absD);
        }
      }

      const scale = absD < 1
        ? 1 + 0.042 * (1 - smoothstep(0, 1, absD))
        : Math.max(0.92, 1 - (absD - 1) * 0.018);

      const bgOp = smoothstep(0.54, 0.96, absD);
      const bgOpStr = bgOp <= 0.002 ? '0' : (bgOp >= 0.998 ? '1' : bgOp.toFixed(3));
      if (slotBgOp[p] !== bgOpStr) {
        slotBgOp[p] = bgOpStr;
        slotEl.style.setProperty('--os-bg-op', bgOpStr);
      }

      const yStr = Math.abs(y - Math.round(y)) < 0.01 ? String(Math.round(y)) : y.toFixed(2);
      const zStr = Math.abs(z) < 0.05 ? '0' : z.toFixed(1);
      const degStr = Math.abs(angleDeg) < 0.05 ? '0' : angleDeg.toFixed(2);
      slotEl.style.transform = `translate3d(0, ${yStr}px, ${zStr}px) rotateX(${degStr}deg) scale(${scale.toFixed(4)})`;
      slotEl.style.opacity = opacity.toFixed(3);

      const wantNone = absD < 0.55 || opacity < 0.05;
      if (slotPointerNone[p] !== wantNone) {
        slotPointerNone[p] = wantNone;
        slotEl.style.pointerEvents = wantNone ? 'none' : '';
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

      if (phase === 'pick') {
        const rawT = pickDurationMs > 0 ? Math.min(1, Math.max(0, (now - pickStartTs) / pickDurationMs)) : 1;
        const eased = 1 - Math.pow(1 - rawT, 3);
        pos = pickStartPos + (pickTargetPos - pickStartPos) * eased;
        renderFrame(pos, true);

        if (rawT >= 1) {
          pos = pickTargetPos;
          vel = 0;
          phase = 'idle';
          renderFrame(pos, false);
          const landedIdx = pickCommitIdx;
          pickCommitIdx = null;
          const landedVirt = Math.round(pickTargetPos);
          lastTickVirtual = landedVirt;
          const cardPoolIdx = looping ? mod(landedVirt, CENTER_POOL_SIZE) : 0;
          triggerSeatClick(cardPoolIdx);
          if (landedIdx !== null) {
            clearPickCommit();
            pickCloseTimer = setTimeout(() => {
              pickCloseTimer = null;
              if (isOpen()) {
                commitSelection(landedIdx);
              }
            }, 170);
          }
          lastAnimTs = 0;
        } else {
          animRafId = requestAnimationFrame(tick);
        }
        return;
      }

      const dtTotal = Math.min(0.05, Math.max(0.001, (now - lastAnimTs) / 1000));
      lastAnimTs = now;
      const subSteps = Math.min(4, Math.max(2, Math.ceil(dtTotal / 0.008)));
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

      if (phase === 'snap' && Math.abs(pos - snapTarget) < 0.14 && Math.abs(vel) < 1.65) {
        const landedIdx = looping ? mod(snapTarget, currentItems.length) : 0;
        setConfirmFabExpanded(landedIdx !== activeItemIdx);
      } else if (phase === 'idle') {
        setConfirmFabExpanded(centeredIdx !== activeItemIdx);
      }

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
    clearPickCommit();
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
    setConfirmFabExpanded(targetIdx !== activeItemIdx, { silent: true });
  }

  function commitSelection(targetIdx) {
    clearPickCommit();
    const cfgCopy = activeConfig;
    const item = currentItems[targetIdx];
    close();
    if (cfgCopy && typeof cfgCopy.onSelect === 'function' && item !== undefined) {
      cfgCopy.onSelect(targetIdx, item);
    }
  }

  function selectViaTravel(targetIdx, targetVirtual = null) {
    const count = currentItems.length;
    if (!isOpen() || count === 0 || targetIdx < 0 || targetIdx >= count) return;

    clearPickCommit();
    clearWheelTimer();
    stopPhysics();

    const looping = isLooping();
    let targetV = 0;
    if (looping) {
      if (Number.isInteger(targetVirtual)) {
        targetV = targetVirtual;
      } else {
        const base = Math.round(pos);
        let delta = mod(targetIdx - mod(base, count), count);
        if (delta > count / 2) delta -= count;
        targetV = base + delta;
      }
    }

    const dist = Math.abs(targetV - pos);
    if (dist < 0.02) {
      commitSelection(targetIdx);
      return;
    }

    pickStartPos = pos;
    pickTargetPos = targetV;
    pickStartTs = performance.now();
    pickDurationMs = Math.round(Math.min(310, 135 + dist * 42));
    pickCommitIdx = targetIdx;
    vel = 0;
    seatClickFired = false;
    phase = 'pick';
    startPhysicsLoop();
  }

  function renderItems(items, activeIdx, initialIdx) {
    if (!listEl) return;
    if (typeof cancelCenterHold === 'function') {
      cancelCenterHold();
    }
    clearPickCommit();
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
          const virt = Number(btn.dataset.spinnerVirtual);
          if (Number.isInteger(idx) && idx >= 0 && idx < currentItems.length) {
            selectViaTravel(idx, Number.isInteger(virt) ? virt : null);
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
    let startedSlotVirtual = null;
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
      clearDragSettleTimer();
      activePtrId = null;
      activeDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      startedSlotVirtual = null;
      wasCoastingOnDown = false;
      dragSamples = [];
    };

    backdropEl.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });

    if (centerMenuBtnEl) {
      centerMenuBtnEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      }, { passive: true });
      centerMenuBtnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen()) return;
        const cfgCopy = activeConfig;
        const menuFn = cfgCopy && (typeof cfgCopy.onMenu === 'function'
          ? cfgCopy.onMenu
          : (typeof cfgCopy.onHoldActive === 'function' ? cfgCopy.onHoldActive : null));
        if (!menuFn) return;
        const count = currentItems.length;
        const idxCopy = count > 1 ? mod(Math.round(pos), count) : 0;
        const itemCopy = currentItems[idxCopy];
        suppressClickUntil = Date.now() + 450;
        close();
        menuFn(idxCopy, itemCopy);
      });
    }

    if (closeFabEl) {
      closeFabEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      }, { passive: true });
      closeFabEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen()) return;
        suppressClickUntil = Date.now() + 450;
        close();
      });
    }

    if (confirmFabEl) {
      confirmFabEl.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      }, { passive: true });
      confirmFabEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen() || !confirmFabExpanded || currentItems.length === 0) return;
        const count = currentItems.length;
        const targetIdx = pickCommitIdx !== null
          ? pickCommitIdx
          : (count > 1 ? mod(Math.round(pos), count) : 0);
        suppressClickUntil = Date.now() + 450;
        commitSelection(targetIdx);
      });
    }

    listEl.addEventListener('touchmove', (e) => {
      if (isOpen() && activePtrId !== null && e.cancelable) {
        e.preventDefault();
      }
    }, { passive: false });

    listEl.addEventListener('wheel', (e) => {
      if (!isOpen() || currentItems.length === 0) return;
      if (e.cancelable) e.preventDefault();
      clearPickCommit();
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

      clearPickCommit();
      clearWheelTimer();
      clearDragSettleTimer();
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
      const parsedVirt = slotBtn ? Number(slotBtn.dataset.spinnerVirtual) : NaN;
      startedSlotIdx = Number.isInteger(parsedIdx) ? parsedIdx : null;
      startedSlotVirtual = Number.isInteger(parsedVirt) ? parsedVirt : null;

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

      // Only reveal/hide confirm checkmark while dragging if finger is nearly stationary on a slot
      let dragSpeed = Infinity;
      if (dragSamples.length >= 2) {
        const lastS = dragSamples[dragSamples.length - 1];
        const firstS = dragSamples[0];
        const dtS = (lastS.t - firstS.t) / 1000;
        if (dtS > 0.015) {
          dragSpeed = Math.abs((lastS.y - firstS.y) / dtS) / TUNING.dragPxPerSlot;
        }
      }
      const distToSlot = looping ? Math.abs(pos - Math.round(pos)) : Math.abs(pos);
      clearDragSettleTimer();
      if (dragSpeed < 0.35 && distToSlot < 0.22) {
        setConfirmFabExpanded(centeredIdx !== activeItemIdx);
      } else {
        dragSettleTimer = setTimeout(() => {
          dragSettleTimer = null;
          if (!isOpen() || phase !== 'drag') return;
          const dSlot = isLooping() ? Math.abs(pos - Math.round(pos)) : Math.abs(pos);
          if (dSlot < 0.32) {
            setConfirmFabExpanded(centeredIdx !== activeItemIdx);
          }
        }, 140);
      }
    }, { passive: true });

    const finishPointer = (e, allowTap) => {
      if (activePtrId === null || (e && e.pointerId !== activePtrId)) return;

      const wasCenterTap = allowTap && startedInCenterBand && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const tapSlotIdx = (allowTap && !startedInCenterBand && startedSlotIdx !== null && !pointerMoved && !holdFired && !wasCoastingOnDown)
        ? startedSlotIdx
        : null;
      const tapSlotVirtual = tapSlotIdx !== null ? startedSlotVirtual : null;
      const wasEmptyTap = allowTap && !startedInCenterBand && startedSlotIdx === null && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const samples = dragSamples;

      clearCenterHold();
      clearDragSettleTimer();
      activePtrId = null;
      activeDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      startedSlotVirtual = null;
      wasCoastingOnDown = false;
      dragSamples = [];

      if (holdFired) return;

      if (wasCenterTap) {
        suppressClickUntil = Date.now() + 400;
        commitSelection(centeredIdx);
        return;
      }

      if (tapSlotIdx !== null) {
        suppressClickUntil = Date.now() + 450;
        selectViaTravel(tapSlotIdx, tapSlotVirtual);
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

  function clearCloseHideTimer() {
    if (closeHideTimer) {
      clearTimeout(closeHideTimer);
      closeHideTimer = null;
    }
  }

  function setOverlayHidden(isHidden) {
    const h = Boolean(isHidden);
    if (backdropEl) backdropEl.hidden = h;
    if (panelEl) panelEl.hidden = h;
    if (fabClusterEl) fabClusterEl.hidden = h;
    if (leftActionsEl) {
      leftActionsEl.hidden = h || leftActionsEl.classList.contains('is-empty');
    }
  }

  function open(config) {
    if (state.micState !== 'idle' || !config || !ensureDom()) return false;

    const prevOnClose = (isOpen() && activeConfig && activeConfig.id !== config.id && typeof activeConfig.onClose === 'function')
      ? activeConfig.onClose
      : null;

    clearCloseHideTimer();
    clearPickCommit();
    stopPhysics();
    clearWheelTimer();
    clearDragSettleTimer();
    clearClickAnims();
    clearCloseRecoil();
    setConfirmFabExpanded(false, { silent: true });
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
    if (centerMenuBtnEl) {
      const hasMenu = Boolean(typeof config.onMenu === 'function' || typeof config.onHoldActive === 'function');
      centerMenuBtnEl.classList.toggle('is-hidden', !hasMenu);
      centerMenuBtnEl.setAttribute('aria-label', config.menuAriaLabel || 'Settings');
    }

    panelEl.classList.toggle('os-meta-middle', config.centerMetaAlign === 'middle');
    renderLeftActions(config.leftActions);

    const wasHidden = Boolean(panelEl.hidden);
    setOverlayHidden(false);

    const items = Array.isArray(config.items) ? config.items : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, items.length - 1), Number(config.activeIndex) || 0));
    const initialIdx = (typeof config.initialIndex === 'number' && Number.isFinite(config.initialIndex))
      ? config.initialIndex
      : activeIdx;

    renderItems(items, activeIdx, initialIdx);
    snapImmediate(initialIdx);

    if (wasHidden) {
      void panelEl.offsetWidth;
    }

    backdropEl.classList.add('visible');
    backdropEl.setAttribute('aria-hidden', 'false');
    panelEl.classList.add('open');
    panelEl.setAttribute('aria-hidden', 'false');
    if (fabClusterEl) {
      fabClusterEl.classList.add('open');
      fabClusterEl.setAttribute('aria-hidden', 'false');
    }
    if (leftActionsEl && !leftActionsEl.classList.contains('is-empty')) {
      leftActionsEl.hidden = false;
      leftActionsEl.classList.add('open');
      leftActionsEl.setAttribute('aria-hidden', 'false');
    }

    if (prevOnClose) {
      try { prevOnClose(); } catch (_) {}
    }
    return true;
  }

  function refresh(configPatch) {
    if (!isOpen() || activeDragging || phase === 'pick' || pickCloseTimer || !configPatch) return;
    if (configPatch.id && activeId && configPatch.id !== activeId) return;

    activeConfig = Object.assign({}, activeConfig || {}, configPatch);
    if (centerMenuBtnEl) {
      const hasMenu = Boolean(typeof activeConfig.onMenu === 'function' || typeof activeConfig.onHoldActive === 'function');
      centerMenuBtnEl.classList.toggle('is-hidden', !hasMenu);
      if (activeConfig.menuAriaLabel) {
        centerMenuBtnEl.setAttribute('aria-label', activeConfig.menuAriaLabel);
      }
    }
    panelEl.classList.toggle('os-meta-middle', Boolean(activeConfig && activeConfig.centerMetaAlign === 'middle'));
    if (Object.prototype.hasOwnProperty.call(configPatch, 'leftActions')) {
      renderLeftActions(activeConfig.leftActions);
      if (leftActionsEl) {
        const isEmpty = leftActionsEl.classList.contains('is-empty');
        leftActionsEl.hidden = isEmpty;
        if (!isEmpty) {
          leftActionsEl.classList.add('open');
          leftActionsEl.setAttribute('aria-hidden', 'false');
        }
      }
    }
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
    clearCloseHideTimer();
    if (typeof cancelCenterHold === 'function') {
      cancelCenterHold();
    }
    clearPickCommit();
    stopPhysics();
    clearWheelTimer();
    clearDragSettleTimer();
    clearClickAnims();
    clearCloseRecoil();
    setConfirmFabExpanded(false, { silent: true });
    activeDragging = false;
    vel = 0;
    phase = 'idle';
    seatClickFired = true;

    const wasOpen = Boolean(panelEl && panelEl.classList.contains('open'));
    const prevConfig = activeConfig;
    activeConfig = null;
    activeId = null;

    for (let p = 0; p < slotEls.length; p++) {
      if (slotEls[p]) slotEls[p].style.pointerEvents = 'none';
      slotPointerNone[p] = true;
    }

    if (panelEl) {
      panelEl.classList.remove('open');
      panelEl.setAttribute('aria-hidden', 'true');
    }
    if (fabClusterEl) {
      fabClusterEl.classList.remove('open');
      fabClusterEl.setAttribute('aria-hidden', 'true');
    }
    if (leftActionsEl) {
      leftActionsEl.classList.remove('open');
      leftActionsEl.setAttribute('aria-hidden', 'true');
    }
    if (backdropEl) {
      backdropEl.classList.remove('visible');
      backdropEl.setAttribute('aria-hidden', 'true');
    }

    if (wasOpen) {
      closeHideTimer = setTimeout(() => {
        closeHideTimer = null;
        if (!isOpen()) {
          setOverlayHidden(true);
        }
      }, 240);
    } else {
      setOverlayHidden(true);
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
