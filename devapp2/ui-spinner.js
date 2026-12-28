(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { appShell, measureCtx } = dom;
  const { escapeHtml, clearWindowSelection } = core;

  /* =========================================================================
     OLED MINIMALIST POPUP LIST PICKER (REUSABLE: PERSONA, VOICE, ETC.)
     - Self-contained CSS + DOM + native iOS scroll sheet (pure black OLED, zero border/outline)
     - Drop-in APP.spinner API compatible with existing adapters & lifecycle hooks
     - Supports per-row circular link button + floating micro tooltip ("Linked to:")
     - Exports: APP.spinner
     ========================================================================= */
  const HOLD_MS = 420;
  const HOLD_MOVE_CANCEL_PX = 10;

  const MENU_DOTS_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<line x1="4.5" y1="7" x2="19.5" y2="7"></line>' +
      '<line x1="4.5" y1="12" x2="19.5" y2="12"></line>' +
      '<line x1="4.5" y1="17" x2="19.5" y2="17"></line>' +
    '</svg>';

  const CLOSE_X_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<line x1="18" y1="6" x2="6" y2="18"></line>' +
      '<line x1="6" y1="6" x2="18" y2="18"></line>' +
    '</svg>';

  const LINK_CHAIN_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M10 13a4.5 4.5 0 0 0 6.8.5l2.6-2.6a4.5 4.5 0 0 0-6.36-6.36l-1.5 1.5"></path>' +
      '<path d="M14 11a4.5 4.5 0 0 0-6.8-.5l-2.6 2.6a4.5 4.5 0 0 0 6.36 6.36l1.5-1.5"></path>' +
    '</svg>';

  const PICKER_CSS = `
    /* ==========================================================================
       OLED MINIMALIST POPUP LIST PICKER (Self-contained in ui-spinner.js)
       Zero borders & zero outlines — slate-indigo OLED panel tone-matched to dock voice button
       ========================================================================== */
    .oled-spinner-backdrop {
      position: absolute;
      inset: 0;
      z-index: 52;
      background: rgba(0, 0, 0, 0.56);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 0.18s ease, visibility 0s linear 0.2s;
    }

    .oled-spinner-backdrop.visible {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transition: opacity 0.18s ease, visibility 0s linear 0s;
    }

    .oled-spinner-panel {
      --panels-bottom: 166px;
      --picker-bg: var(--panel-popover-bg);
      --picker-divider: color-mix(in srgb, var(--picker-bg) 86%, #ffffff);
      --picker-chip-bg: color-mix(in srgb, var(--picker-bg) 86%, #ffffff);
      --picker-chip-active-bg: color-mix(in srgb, var(--picker-bg) 76%, #ffffff);
      --picker-row-selected-bg: color-mix(in srgb, var(--picker-bg) 89%, #ffffff);
      --picker-row-elevated-bg: color-mix(in srgb, var(--picker-bg) 82%, #ffffff);
      --picker-row-press-bg: color-mix(in srgb, var(--picker-bg) 93%, #ffffff);
      --picker-avatar-bg: color-mix(in srgb, var(--picker-bg) 88%, #ffffff);
      --picker-avatar-selected-bg: color-mix(in srgb, var(--picker-bg) 80%, #ffffff);
      --picker-rim-tint: color-mix(in srgb, var(--picker-bg) 18%, #ffffff);
      --picker-rim-1: color-mix(in srgb, var(--picker-rim-tint) 22%, transparent);
      --picker-rim-2: color-mix(in srgb, var(--picker-rim-tint) 10%, transparent);
      --picker-rim-3: color-mix(in srgb, var(--picker-rim-tint) 4%, transparent);
      --picker-rim-4: color-mix(in srgb, var(--picker-rim-tint) 10%, transparent);
      --picker-rim-5: color-mix(in srgb, var(--picker-rim-tint) 20%, transparent);
      --picker-row-rim-1: color-mix(in srgb, var(--picker-rim-tint) 15%, transparent);
      --picker-row-rim-2: color-mix(in srgb, var(--picker-rim-tint) 7%, transparent);
      --picker-row-rim-3: color-mix(in srgb, var(--picker-rim-tint) 4%, transparent);
      --picker-row-rim-4: color-mix(in srgb, var(--picker-rim-tint) 12%, transparent);
      --picker-title: color-mix(in srgb, var(--picker-bg) 12%, #ffffff);
      --picker-count: color-mix(in srgb, var(--picker-bg) 48%, #ffffff);
      --picker-btn-fg: color-mix(in srgb, var(--picker-bg) 20%, #ffffff);
      --picker-btn-active-fg: color-mix(in srgb, var(--picker-bg) 4%, #ffffff);
      --picker-avatar-fg: color-mix(in srgb, var(--picker-bg) 22%, #ffffff);
      --picker-avatar-ring: color-mix(in srgb, var(--picker-rim-tint) 11%, transparent);
      --picker-avatar-selected-ring: color-mix(in srgb, var(--picker-rim-tint) 22%, transparent);
      --picker-row-title: color-mix(in srgb, var(--picker-bg) 16%, #ffffff);
      --picker-row-title-sel: color-mix(in srgb, var(--picker-bg) 4%, #ffffff);
      --picker-row-sub: color-mix(in srgb, var(--picker-bg) 44%, #ffffff);
      --picker-row-sub-sel: color-mix(in srgb, var(--picker-bg) 32%, #ffffff);
      --picker-row-sub-more: color-mix(in srgb, var(--picker-bg) 36%, #ffffff);
      --picker-link-fg: color-mix(in srgb, var(--picker-bg) 24%, #ffffff);
      --picker-link-sel-fg: color-mix(in srgb, var(--picker-bg) 10%, #ffffff);
      --picker-link-ring: color-mix(in srgb, var(--picker-rim-tint) 16%, transparent);
      --picker-link-sel-ring: color-mix(in srgb, var(--picker-rim-tint) 24%, transparent);
      --picker-link-active-ring: color-mix(in srgb, var(--picker-rim-tint) 36%, transparent);
      --picker-meta-fg: color-mix(in srgb, var(--picker-bg) 16%, #ffffff);
      --picker-meta-sel-fg: color-mix(in srgb, var(--picker-bg) 4%, #ffffff);
      --picker-menu-fg: color-mix(in srgb, var(--picker-bg) 42%, #ffffff);
      --picker-menu-sel-fg: color-mix(in srgb, var(--picker-bg) 20%, #ffffff);
      --picker-menu-active-bg: color-mix(in srgb, var(--picker-bg) 84%, #ffffff);
      --picker-empty-fg: color-mix(in srgb, var(--picker-bg) 46%, #ffffff);
      --picker-master-bg: color-mix(in srgb, var(--picker-bg) 82%, #ffffff);
      --picker-master-sel-bg: color-mix(in srgb, var(--picker-bg) 74%, #ffffff);
      --picker-master-fg: color-mix(in srgb, var(--picker-bg) 18%, #ffffff);
      --picker-master-sel-fg: color-mix(in srgb, var(--picker-bg) 6%, #ffffff);
      position: absolute;
      left: 14px;
      right: 14px;
      top: calc(50% + (var(--safe-top, 0px) - var(--safe-bottom, 0px)) / 2);
      bottom: auto;
      max-width: 404px;
      margin: 0 auto;
      max-height: min(560px, calc(100% - var(--safe-top, 0px) - var(--safe-bottom, 0px) - 48px));
      z-index: 54;
      isolation: isolate;
      display: flex;
      flex-direction: column;
      border-radius: 23px;
      background-color: var(--picker-bg);
      background-image: none;
      box-shadow:
        0 24px 60px rgba(0, 0, 0, 0.9),
        0 6px 20px rgba(0, 0, 0, 0.65);
      overflow: hidden;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, -50%, 0) scale(0.965);
      transform-origin: center center;
      transition:
        opacity 0.18s ease,
        transform 0.22s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0.22s;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
    }

    .oled-spinner-panel::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      padding: 1px;
      pointer-events: none;
      z-index: 4;
      background: linear-gradient(
        135deg,
        var(--picker-rim-1) 0%,
        var(--picker-rim-2) 24%,
        var(--picker-rim-3) 50%,
        var(--picker-rim-4) 76%,
        var(--picker-rim-5) 100%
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

    .oled-spinner-panel.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translate3d(0, -50%, 0) scale(1);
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

    .os-sheet-header {
      position: relative;
      z-index: 2;
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 14px 12px 11px 18px;
    }

    .os-sheet-header::after {
      content: "";
      position: absolute;
      left: 16px;
      right: 16px;
      bottom: 0;
      height: 1px;
      pointer-events: none;
      background: linear-gradient(
        90deg,
        color-mix(in srgb, var(--picker-divider) 0%, transparent) 0%,
        var(--picker-divider) 14%,
        var(--picker-divider) 86%,
        color-mix(in srgb, var(--picker-divider) 0%, transparent) 100%
      );
    }

    .os-sheet-heading {
      display: inline-flex;
      align-items: baseline;
      gap: 7px;
      min-width: 0;
    }

    .os-sheet-title {
      font-family: var(--font-sans);
      font-size: 14.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--picker-title);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-sheet-count {
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 500;
      color: var(--picker-count);
      font-variant-numeric: tabular-nums;
    }

    .os-sheet-tools {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    .os-sheet-actions {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }

    .os-sheet-actions:empty {
      display: none;
    }

    .oled-spinner-left-btn,
    .os-sheet-close-btn {
      position: relative;
      width: 33px;
      height: 33px;
      min-width: 33px;
      min-height: 33px;
      border-radius: 50%;
      background-color: var(--picker-chip-bg);
      color: var(--picker-btn-fg);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
    }

    .oled-spinner-left-btn svg,
    .os-sheet-close-btn svg {
      width: 16px;
      height: 16px;
      stroke: currentColor;
      fill: none;
      stroke-width: 1.9;
      stroke-linecap: round;
      stroke-linejoin: round;
      pointer-events: none;
    }

    .oled-spinner-left-btn:active:not(:disabled),
    .os-sheet-close-btn:active {
      background-color: var(--picker-chip-active-bg);
      color: var(--picker-btn-active-fg);
      transform: scale(0.9);
    }

    .oled-spinner-left-btn:disabled {
      opacity: 0.38;
      pointer-events: none;
    }

    .oled-spinner-list {
      position: relative;
      z-index: 2;
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      -webkit-overflow-scrolling: touch;
      overscroll-behavior: contain;
      padding: 7px 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      scrollbar-width: none;
    }

    .oled-spinner-list::-webkit-scrollbar {
      display: none;
    }

    .os-row {
      position: relative;
      width: 100%;
      min-height: 62px;
      border-radius: 17px;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 4px 0 0;
      background-color: transparent;
      transition: background-color 0.14s ease, transform 0.14s ease;
    }

    .os-row.is-selected {
      background-color: var(--picker-row-selected-bg);
      box-shadow: none;
    }

    .os-row.is-selected::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      padding: 1px;
      pointer-events: none;
      background: linear-gradient(
        135deg,
        var(--picker-row-rim-1) 0%,
        var(--picker-row-rim-2) 34%,
        var(--picker-row-rim-3) 68%,
        var(--picker-row-rim-4) 100%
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

    .os-row.is-hold-priming {
      transform: scale(0.975);
      background-color: var(--picker-row-elevated-bg);
    }

    .os-row.ctx-active {
      background-color: var(--picker-row-selected-bg);
    }

    .os-row-select {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 62px;
      padding: 10px 4px 10px 13px;
      border-radius: 17px;
      background: transparent;
      display: flex;
      align-items: center;
      gap: 12px;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.12s ease;
    }

    .os-row:not(.is-selected) .os-row-select:active {
      background-color: var(--picker-row-press-bg);
    }

    .os-row-select.no-menu-pad {
      padding-right: 10px;
    }

    .os-row-avatar {
      position: relative;
      width: 40px;
      height: 40px;
      min-width: 40px;
      border-radius: 50%;
      overflow: hidden;
      background-color: var(--picker-avatar-bg);
      color: var(--picker-avatar-fg);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-family: var(--font-sans);
      font-size: 15px;
      font-weight: 600;
      letter-spacing: -0.01em;
      box-shadow: inset 0 0 0 1px var(--picker-avatar-ring);
    }

    .os-row.is-selected .os-row-avatar {
      background-color: var(--picker-avatar-selected-bg);
      color: var(--picker-row-title-sel);
      box-shadow: inset 0 0 0 1px var(--picker-avatar-selected-ring);
    }

    .os-row-avatar img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      pointer-events: none;
    }

    .os-row-body {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 3px;
      padding-right: 4px;
    }

    .os-row-title-line {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .os-row-title {
      flex: 0 1 auto;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 17px;
      font-weight: 480;
      line-height: 1.24;
      letter-spacing: -0.015em;
      color: var(--picker-row-title);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-row.is-selected .os-row-title {
      font-weight: 590;
      color: var(--picker-row-title-sel);
    }

    .os-row-sub {
      display: flex;
      align-items: center;
      gap: 4.5px;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 450;
      line-height: 1.28;
      color: var(--picker-row-sub);
    }

    .os-row-sub:empty {
      display: none;
    }

    .os-row.is-selected .os-row-sub {
      color: var(--picker-row-sub-sel);
    }

    .os-row-sub-part {
      display: inline-flex;
      align-items: center;
      gap: 3.5px;
      min-width: 0;
      flex: 0 1 auto;
    }

    .os-row-sub-part.is-model {
      flex: 0 10 auto;
    }

    .os-row-sub-sep {
      flex: 0 0 auto;
      opacity: 0.58;
    }

    .os-row-sub-ico {
      width: 12.5px;
      height: 12.5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      opacity: 0.88;
    }

    .os-row-sub-ico svg {
      width: 12.5px;
      height: 12.5px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.9;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .os-row-sub-text {
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .os-row-sub-more {
      flex: 0 0 auto;
      white-space: nowrap;
      color: var(--picker-row-sub-more);
    }

    /* Circular link button placed directly beside the vendor logo */
    .os-row-link-btn {
      flex: 0 0 auto;
      width: 28px;
      height: 28px;
      min-width: 28px;
      min-height: 28px;
      border-radius: 50%;
      padding: 0;
      margin-right: 2px;
      background-color: var(--picker-chip-bg);
      box-shadow: inset 0 0 0 1px var(--picker-link-ring);
      color: var(--picker-link-fg);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease, transform 0.1s ease;
    }

    .os-row-link-btn svg {
      width: 13.5px;
      height: 13.5px;
      display: block;
      pointer-events: none;
    }

    .os-row.is-selected .os-row-link-btn {
      background-color: var(--picker-row-elevated-bg);
      box-shadow: inset 0 0 0 1px var(--picker-link-sel-ring);
      color: var(--picker-link-sel-fg);
    }

    .os-row-link-btn:active,
    .os-row-link-btn.is-open {
      background-color: var(--picker-chip-active-bg);
      box-shadow: inset 0 0 0 1px var(--picker-link-active-ring);
      color: var(--picker-btn-active-fg);
    }

    .os-row-link-btn:active {
      transform: scale(0.9);
    }

    .os-row-meta {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 9px;
      line-height: 0;
      color: var(--picker-meta-fg);
      padding: 4px 2px;
      cursor: pointer;
      touch-action: manipulation;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta {
      gap: 10px;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta.is-merged-vendor {
      min-width: 70px;
      justify-content: center;
    }

    .os-row-meta:empty {
      display: none;
    }

    .os-row.is-selected .os-row-meta {
      color: var(--picker-meta-sel-fg);
    }

    /* Shared vendor icon helpers */
    .os-ico {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      line-height: 0;
      overflow: visible;
    }

    .os-ico svg {
      display: block;
      overflow: visible;
    }

    .os-row-meta .os-ico-vendor {
      width: auto;
      min-width: 26px;
      height: 26px;
      color: inherit;
    }

    .os-row-meta .os-ico-vendor svg {
      width: 26px;
      height: 26px;
    }

    .os-row-meta .os-ico-vendor svg.pp-vendor-wide {
      width: 32px;
      height: 22px;
    }

    .os-row-meta .os-ico-vendor svg.pp-vendor-eleven {
      width: 44px;
      height: 20px;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor {
      min-width: 28px;
      height: 28px;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg {
      width: 28px;
      height: 28px;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-wide {
      width: 34px;
      height: 23px;
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-eleven {
      width: 46px;
      height: 21px;
    }

    /* Fish Audio mark: larger & brighter so thin waveform bars balance against colored marks */
    .os-row-meta .os-ico-vendor svg.pp-vendor-fish {
      width: 31px;
      height: 26px;
      transform: scale(1.14);
      transform-origin: center;
      filter: brightness(1.04) drop-shadow(0 0 0.35px rgba(255, 255, 255, 0.18));
    }

    .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-fish {
      width: 33px;
      height: 28px;
      transform: scale(1.15);
    }

    .os-row-menu-btn {
      flex: 0 0 auto;
      width: 34px;
      height: 40px;
      border-radius: 12px;
      padding: 0;
      background: transparent;
      color: var(--picker-menu-fg);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease;
    }

    .os-row.is-selected .os-row-menu-btn {
      color: var(--picker-menu-sel-fg);
    }

    .os-master-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 2.5px 6.5px;
      border-radius: 6px;
      background-color: var(--picker-master-bg);
      color: var(--picker-master-fg);
      font-family: var(--font-sans);
      font-size: 9.5px;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      white-space: nowrap;
      pointer-events: none;
      flex-shrink: 0;
    }

    .os-row.is-selected .os-master-badge {
      background-color: var(--picker-master-sel-bg);
      color: var(--picker-master-sel-fg);
    }

    .os-row-menu-btn svg {
      width: 18px;
      height: 18px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.9;
      stroke-linecap: round;
      pointer-events: none;
    }

    .os-row-menu-btn:active {
      background-color: var(--picker-menu-active-bg);
      color: var(--picker-btn-active-fg);
      transform: scale(0.9);
    }

    .os-empty-state {
      padding: 26px 16px;
      text-align: center;
      font-family: var(--font-sans);
      font-size: 14px;
      color: var(--picker-empty-fg);
    }

    /* Micro tooltip popover for linked personas */
    .os-tooltip-catcher {
      position: absolute;
      inset: 0;
      z-index: 55;
      background: transparent;
      pointer-events: auto;
    }

    .os-tooltip-card {
      --picker-bg: var(--panel-popover-bg);
      --picker-tip-rim-tint: color-mix(in srgb, var(--picker-bg) 18%, #ffffff);
      --picker-tip-head: color-mix(in srgb, var(--picker-bg) 40%, #ffffff);
      --picker-tip-item: color-mix(in srgb, var(--picker-bg) 10%, #ffffff);
      --picker-tip-rim-1: color-mix(in srgb, var(--picker-tip-rim-tint) 20%, transparent);
      --picker-tip-rim-2: color-mix(in srgb, var(--picker-tip-rim-tint) 9%, transparent);
      --picker-tip-rim-3: color-mix(in srgb, var(--picker-tip-rim-tint) 5%, transparent);
      --picker-tip-rim-4: color-mix(in srgb, var(--picker-tip-rim-tint) 15%, transparent);
      position: absolute;
      z-index: 56;
      min-width: 148px;
      max-width: 236px;
      padding: 10px 13px 11px;
      border-radius: 17px;
      background-color: var(--picker-bg);
      background-image: none;
      box-shadow:
        0 16px 40px rgba(0, 0, 0, 0.92),
        0 4px 14px rgba(0, 0, 0, 0.65);
      isolation: isolate;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, 4px, 0) scale(0.95);
      transition:
        opacity 0.14s ease,
        transform 0.16s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0.16s;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
    }

    .os-tooltip-card::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      padding: 1px;
      pointer-events: none;
      background: linear-gradient(
        135deg,
        var(--picker-tip-rim-1) 0%,
        var(--picker-tip-rim-2) 32%,
        var(--picker-tip-rim-3) 66%,
        var(--picker-tip-rim-4) 100%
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

    .os-tooltip-card.open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translate3d(0, 0, 0) scale(1);
      transition:
        opacity 0.14s ease,
        transform 0.16s cubic-bezier(0.22, 1, 0.36, 1),
        visibility 0s linear 0s;
    }

    .os-tip-head {
      display: flex;
      align-items: center;
      gap: 5.5px;
      margin-bottom: 6px;
      font-family: var(--font-sans);
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.01em;
      color: var(--picker-tip-head);
    }

    .os-tip-ico {
      width: 12px;
      height: 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .os-tip-ico svg {
      width: 12px;
      height: 12px;
      display: block;
    }

    .os-tip-list {
      display: flex;
      flex-direction: column;
      gap: 3.5px;
      max-height: 184px;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
    }

    .os-tip-list::-webkit-scrollbar {
      display: none;
    }

    .os-tip-item {
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 480;
      line-height: 1.3;
      color: var(--picker-tip-item);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    @media (max-width: 395px) {
      .oled-spinner-panel {
        left: 10px;
        right: 10px;
        border-radius: 22px;
      }
      .os-sheet-header {
        padding: 13px 10px 10px 15px;
      }
      .os-row {
        gap: 5px;
      }
      .os-row-select {
        padding: 9px 4px 9px 11px;
        gap: 10px;
      }
      .os-row-avatar {
        width: 38px;
        height: 38px;
        min-width: 38px;
      }
      .os-row-title {
        font-size: 16px;
      }
      .os-row-sub {
        font-size: 12px;
      }
      .os-row-link-btn {
        width: 26px;
        height: 26px;
        min-width: 26px;
        min-height: 26px;
      }
      .os-row-link-btn svg {
        width: 12.5px;
        height: 12.5px;
      }
      .os-row-meta {
        gap: 8px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta {
        gap: 9px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta.is-merged-vendor {
        min-width: 65px;
      }
      .os-row-meta .os-ico-vendor {
        min-width: 24px;
        height: 24px;
      }
      .os-row-meta .os-ico-vendor svg {
        width: 24px;
        height: 24px;
      }
      .os-row-meta .os-ico-vendor svg.pp-vendor-wide {
        width: 29px;
        height: 20px;
      }
      .os-row-meta .os-ico-vendor svg.pp-vendor-eleven {
        width: 40px;
        height: 18px;
      }
      .os-row-meta .os-ico-vendor svg.pp-vendor-fish {
        width: 29px;
        height: 24px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor {
        min-width: 26px;
        height: 26px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg {
        width: 26px;
        height: 26px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-wide {
        width: 31px;
        height: 21px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-eleven {
        width: 42px;
        height: 19px;
      }
      .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-fish {
        width: 31px;
        height: 26px;
      }
    }

    /* Independent Persona & Voice picker backgrounds (decoupled from --panel-plaque-bg) */
    .oled-spinner-panel[data-picker-id="persona"],
    .os-tooltip-card[data-picker-id="persona"] {
      --picker-bg: var(--persona-picker-bg, var(--panel-popover-bg));
    }

    .oled-spinner-panel[data-picker-id="voice"],
    .os-tooltip-card[data-picker-id="voice"] {
      --picker-bg: var(--voice-picker-bg, var(--panel-popover-bg));
    }

    /* Adaptive dark ink & shading when user picks a light Persona or Voice picker background */
    html.cs-persona-picker-light .oled-spinner-panel[data-picker-id="persona"],
    html.cs-voice-picker-light .oled-spinner-panel[data-picker-id="voice"] {
      --picker-divider: color-mix(in srgb, var(--picker-bg) 82%, #000000);
      --picker-chip-bg: color-mix(in srgb, var(--picker-bg) 89%, #000000);
      --picker-chip-active-bg: color-mix(in srgb, var(--picker-bg) 80%, #000000);
      --picker-row-selected-bg: color-mix(in srgb, var(--picker-bg) 88%, #000000);
      --picker-row-elevated-bg: color-mix(in srgb, var(--picker-bg) 82%, #000000);
      --picker-row-press-bg: color-mix(in srgb, var(--picker-bg) 93%, #000000);
      --picker-avatar-bg: color-mix(in srgb, var(--picker-bg) 86%, #000000);
      --picker-avatar-selected-bg: color-mix(in srgb, var(--picker-bg) 78%, #000000);
      --picker-rim-tint: color-mix(in srgb, var(--picker-bg) 18%, #000000);
      --picker-rim-1: color-mix(in srgb, var(--picker-rim-tint) 18%, transparent);
      --picker-rim-2: color-mix(in srgb, var(--picker-rim-tint) 8%, transparent);
      --picker-rim-3: color-mix(in srgb, var(--picker-rim-tint) 4%, transparent);
      --picker-rim-4: color-mix(in srgb, var(--picker-rim-tint) 8%, transparent);
      --picker-rim-5: color-mix(in srgb, var(--picker-rim-tint) 16%, transparent);
      --picker-row-rim-1: color-mix(in srgb, var(--picker-rim-tint) 13%, transparent);
      --picker-row-rim-2: color-mix(in srgb, var(--picker-rim-tint) 6%, transparent);
      --picker-row-rim-3: color-mix(in srgb, var(--picker-rim-tint) 4%, transparent);
      --picker-row-rim-4: color-mix(in srgb, var(--picker-rim-tint) 10%, transparent);
      --picker-title: color-mix(in srgb, var(--picker-bg) 12%, #000000);
      --picker-count: color-mix(in srgb, var(--picker-bg) 46%, #000000);
      --picker-btn-fg: color-mix(in srgb, var(--picker-bg) 16%, #000000);
      --picker-btn-active-fg: color-mix(in srgb, var(--picker-bg) 4%, #000000);
      --picker-avatar-fg: color-mix(in srgb, var(--picker-bg) 18%, #000000);
      --picker-avatar-ring: color-mix(in srgb, var(--picker-rim-tint) 12%, transparent);
      --picker-avatar-selected-ring: color-mix(in srgb, var(--picker-rim-tint) 22%, transparent);
      --picker-row-title: color-mix(in srgb, var(--picker-bg) 14%, #000000);
      --picker-row-title-sel: color-mix(in srgb, var(--picker-bg) 4%, #000000);
      --picker-row-sub: color-mix(in srgb, var(--picker-bg) 42%, #000000);
      --picker-row-sub-sel: color-mix(in srgb, var(--picker-bg) 28%, #000000);
      --picker-row-sub-more: color-mix(in srgb, var(--picker-bg) 34%, #000000);
      --picker-link-fg: color-mix(in srgb, var(--picker-bg) 20%, #000000);
      --picker-link-sel-fg: color-mix(in srgb, var(--picker-bg) 8%, #000000);
      --picker-link-ring: color-mix(in srgb, var(--picker-rim-tint) 14%, transparent);
      --picker-link-sel-ring: color-mix(in srgb, var(--picker-rim-tint) 22%, transparent);
      --picker-link-active-ring: color-mix(in srgb, var(--picker-rim-tint) 34%, transparent);
      --picker-meta-fg: color-mix(in srgb, var(--picker-bg) 16%, #000000);
      --picker-meta-sel-fg: color-mix(in srgb, var(--picker-bg) 4%, #000000);
      --picker-menu-fg: color-mix(in srgb, var(--picker-bg) 40%, #000000);
      --picker-menu-sel-fg: color-mix(in srgb, var(--picker-bg) 18%, #000000);
      --picker-menu-active-bg: color-mix(in srgb, var(--picker-bg) 86%, #000000);
      --picker-empty-fg: color-mix(in srgb, var(--picker-bg) 44%, #000000);
      --picker-master-bg: color-mix(in srgb, var(--picker-bg) 84%, #000000);
      --picker-master-sel-bg: color-mix(in srgb, var(--picker-bg) 76%, #000000);
      --picker-master-fg: color-mix(in srgb, var(--picker-bg) 16%, #000000);
      --picker-master-sel-fg: color-mix(in srgb, var(--picker-bg) 6%, #000000);
    }

    html.cs-persona-picker-light .oled-spinner-panel[data-picker-id="persona"] .os-row-meta .os-ico-vendor svg.pp-vendor-fish,
    html.cs-voice-picker-light .oled-spinner-panel[data-picker-id="voice"] .os-row-meta .os-ico-vendor svg.pp-vendor-fish {
      filter: none;
    }

    html.cs-persona-picker-light .os-tooltip-card[data-picker-id="persona"],
    html.cs-voice-picker-light .os-tooltip-card[data-picker-id="voice"] {
      --picker-tip-rim-tint: color-mix(in srgb, var(--picker-bg) 18%, #000000);
      --picker-tip-head: color-mix(in srgb, var(--picker-bg) 40%, #000000);
      --picker-tip-item: color-mix(in srgb, var(--picker-bg) 10%, #000000);
      --picker-tip-rim-1: color-mix(in srgb, var(--picker-tip-rim-tint) 16%, transparent);
      --picker-tip-rim-2: color-mix(in srgb, var(--picker-tip-rim-tint) 8%, transparent);
      --picker-tip-rim-3: color-mix(in srgb, var(--picker-tip-rim-tint) 4%, transparent);
      --picker-tip-rim-4: color-mix(in srgb, var(--picker-tip-rim-tint) 14%, transparent);
    }
  `;

  let backdropEl = null;
  let panelEl = null;
  let titleEl = null;
  let countEl = null;
  let actionsEl = null;
  let closeBtnEl = null;
  let listEl = null;
  let tooltipCatcherEl = null;
  let tooltipEl = null;
  let interactionsBound = false;

  let activeConfig = null;
  let activeId = null;
  let currentItems = [];
  let activeItemIdx = 0;
  let bottomOffsetPx = 166;
  let closeHideTimer = null;
  let tooltipHideTimer = null;
  let activeTooltipAnchorBtn = null;
  let fitSubListRafId = 0;
  let isListPointerActive = false;
  let cancelRowHold = null;
  let subListBindings = [];
  let fallbackMeasureCtx = null;

  function getTextMeasureCtx() {
    if (measureCtx) return measureCtx;
    if (!fallbackMeasureCtx) {
      const c = document.createElement('canvas');
      fallbackMeasureCtx = c.getContext('2d');
    }
    return fallbackMeasureCtx;
  }

  function ensureStyles() {
    if (document.getElementById('oledSpinnerStyles')) return;
    const styleEl = document.createElement('style');
    styleEl.id = 'oledSpinnerStyles';
    styleEl.textContent = PICKER_CSS;
    document.head.appendChild(styleEl);
  }

  function ensureDom() {
    ensureStyles();
    if (panelEl && backdropEl && listEl && titleEl && countEl && actionsEl && closeBtnEl && tooltipEl && tooltipCatcherEl) {
      return true;
    }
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
        '<div class="os-sheet-header">' +
          '<div class="os-sheet-heading">' +
            '<span class="os-sheet-title" id="oledSpinnerTitle">Select</span>' +
            '<span class="os-sheet-count" id="oledSpinnerCount"></span>' +
          '</div>' +
          '<div class="os-sheet-tools">' +
            '<div class="os-sheet-actions" id="oledSpinnerLeftActions"></div>' +
            '<button type="button" class="os-sheet-close-btn" id="oledSpinnerCloseBtn" aria-label="Close">' +
              CLOSE_X_SVG +
            '</button>' +
          '</div>' +
        '</div>' +
        '<div class="oled-spinner-list" id="oledSpinnerList" role="listbox" aria-label="Options"></div>';
    }

    tooltipCatcherEl = document.getElementById('oledSpinnerTooltipCatcher');
    if (!tooltipCatcherEl) {
      tooltipCatcherEl = document.createElement('div');
      tooltipCatcherEl.id = 'oledSpinnerTooltipCatcher';
      tooltipCatcherEl.className = 'os-tooltip-catcher';
      tooltipCatcherEl.setAttribute('aria-hidden', 'true');
      tooltipCatcherEl.hidden = true;
    }

    tooltipEl = document.getElementById('oledSpinnerTooltip');
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.id = 'oledSpinnerTooltip';
      tooltipEl.className = 'os-tooltip-card';
      tooltipEl.setAttribute('role', 'tooltip');
      tooltipEl.setAttribute('aria-hidden', 'true');
      tooltipEl.hidden = true;
    }

    const popoverBackdropEl = document.getElementById('popoverBackdrop');
    const insertBeforeAnchor = (el) => {
      if (el.parentNode) return;
      if (popoverBackdropEl && popoverBackdropEl.parentNode === appShell) {
        appShell.insertBefore(el, popoverBackdropEl);
      } else {
        appShell.appendChild(el);
      }
    };
    insertBeforeAnchor(backdropEl);
    insertBeforeAnchor(panelEl);
    insertBeforeAnchor(tooltipCatcherEl);
    insertBeforeAnchor(tooltipEl);

    titleEl = document.getElementById('oledSpinnerTitle');
    countEl = document.getElementById('oledSpinnerCount');
    actionsEl = document.getElementById('oledSpinnerLeftActions');
    closeBtnEl = document.getElementById('oledSpinnerCloseBtn');
    listEl = document.getElementById('oledSpinnerList');

    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    bindInteractions();
    return Boolean(panelEl && backdropEl && listEl);
  }

  function closeTooltip(immediate = false) {
    if (tooltipHideTimer) {
      clearTimeout(tooltipHideTimer);
      tooltipHideTimer = null;
    }
    if (activeTooltipAnchorBtn) {
      activeTooltipAnchorBtn.classList.remove('is-open');
      activeTooltipAnchorBtn.setAttribute('aria-expanded', 'false');
      activeTooltipAnchorBtn = null;
    }
    if (tooltipCatcherEl) {
      tooltipCatcherEl.hidden = true;
    }
    if (!tooltipEl) return;
    const wasOpen = tooltipEl.classList.contains('open');
    tooltipEl.classList.remove('open');
    tooltipEl.setAttribute('aria-hidden', 'true');
    if (immediate || !wasOpen) {
      tooltipEl.hidden = true;
    } else {
      tooltipHideTimer = setTimeout(() => {
        tooltipHideTimer = null;
        if (tooltipEl && !tooltipEl.classList.contains('open')) {
          tooltipEl.hidden = true;
        }
      }, 170);
    }
  }

  function openLinkTooltip(anchorBtn, spec) {
    if (!anchorBtn || !spec || !Array.isArray(spec.items) || spec.items.length === 0) return;
    if (!tooltipEl || !tooltipCatcherEl || !appShell) return;

    if (activeTooltipAnchorBtn === anchorBtn && tooltipEl.classList.contains('open')) {
      closeTooltip();
      return;
    }

    closeTooltip(true);
    activeTooltipAnchorBtn = anchorBtn;
    anchorBtn.classList.add('is-open');
    anchorBtn.setAttribute('aria-expanded', 'true');

    const titleText = typeof spec.title === 'string' && spec.title.trim() ? spec.title.trim() : 'Linked to:';
    const iconHtml = typeof spec.iconHtml === 'string' && spec.iconHtml ? spec.iconHtml : LINK_CHAIN_SVG;
    const rowsHtml = spec.items
      .map((name) => `<div class="os-tip-item">${escapeHtml(String(name || ''))}</div>`)
      .join('');

    tooltipEl.innerHTML =
      '<div class="os-tip-head">' +
        `<span class="os-tip-ico" aria-hidden="true">${iconHtml}</span>` +
        `<span>${escapeHtml(titleText)}</span>` +
      '</div>' +
      `<div class="os-tip-list">${rowsHtml}</div>`;

    tooltipCatcherEl.hidden = false;
    tooltipEl.hidden = false;
    tooltipEl.style.top = '0px';
    tooltipEl.style.left = '0px';

    const shellRect = appShell.getBoundingClientRect();
    const btnRect = anchorBtn.getBoundingClientRect();
    const tipW = tooltipEl.offsetWidth || 180;
    const tipH = tooltipEl.offsetHeight || 72;
    const gap = 8;
    const padX = 12;
    const padTop = 14;
    const padBottom = 14;

    const btnCenterX = (btnRect.left - shellRect.left) + (btnRect.width / 2);
    const leftPx = Math.max(
      padX,
      Math.min(Math.round(btnCenterX - tipW / 2), Math.round(shellRect.width - tipW - padX))
    );

    const spaceAbove = (btnRect.top - shellRect.top) - padTop - gap;
    const spaceBelow = (shellRect.bottom - btnRect.bottom) - padBottom - gap;
    let topPx;
    if (spaceAbove >= tipH || spaceAbove >= spaceBelow) {
      topPx = Math.max(padTop, Math.round((btnRect.top - shellRect.top) - tipH - gap));
      tooltipEl.style.transformOrigin = 'bottom center';
    } else {
      topPx = Math.min(
        Math.round(shellRect.height - tipH - padBottom),
        Math.round((btnRect.bottom - shellRect.top) + gap)
      );
      tooltipEl.style.transformOrigin = 'top center';
    }

    tooltipEl.style.left = `${leftPx}px`;
    tooltipEl.style.top = `${topPx}px`;
    void tooltipEl.offsetWidth;
    tooltipEl.classList.add('open');
    tooltipEl.setAttribute('aria-hidden', 'false');
  }

  function bindInteractions() {
    if (interactionsBound || !backdropEl || !closeBtnEl || !listEl) return;
    interactionsBound = true;

    backdropEl.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });

    closeBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (state.micState !== 'idle' || !isOpen()) return;
      close();
    });

    if (tooltipCatcherEl) {
      tooltipCatcherEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeTooltip();
      });
    }

    if (tooltipEl) {
      tooltipEl.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTooltip();
      });
    }

    listEl.addEventListener('scroll', () => {
      if (activeTooltipAnchorBtn) closeTooltip(true);
    }, { passive: true });

    listEl.addEventListener('touchstart', () => {
      isListPointerActive = true;
    }, { passive: true });

    listEl.addEventListener('touchend', () => {
      isListPointerActive = false;
    }, { passive: true });

    listEl.addEventListener('touchcancel', () => {
      isListPointerActive = false;
    }, { passive: true });

    listEl.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function getMenuHandler() {
    if (!activeConfig) return null;
    if (typeof activeConfig.onMenu === 'function') return activeConfig.onMenu;
    if (typeof activeConfig.onHoldActive === 'function') return activeConfig.onHoldActive;
    return null;
  }

  function getHoldItemHandler() {
    if (!activeConfig) return null;
    if (typeof activeConfig.onHoldItem === 'function') return activeConfig.onHoldItem;
    return null;
  }

  function renderHeaderActions(actions) {
    if (!actionsEl) return;
    actionsEl.innerHTML = '';
    const list = Array.isArray(actions) ? actions.filter((a) => a && typeof a === 'object') : [];
    if (list.length === 0) return;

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

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen() || btn.disabled) return;
        closeTooltip(true);
        const idxCopy = activeItemIdx;
        const itemCopy = currentItems[idxCopy];
        if (act.closeOnClick) {
          close();
        }
        if (typeof act.onClick === 'function') {
          act.onClick(idxCopy, itemCopy, btn);
        }
      });

      frag.appendChild(btn);
    });
    actionsEl.appendChild(frag);
  }

  function commitSelection(targetIdx) {
    const cfgCopy = activeConfig;
    const item = currentItems[targetIdx];
    close();
    if (cfgCopy && typeof cfgCopy.onSelect === 'function' && item !== undefined) {
      cfgCopy.onSelect(targetIdx, item);
    }
  }

  function openItemSettings(targetIdx) {
    const menuFn = getMenuHandler();
    if (!menuFn) return;
    const item = currentItems[targetIdx];
    close();
    menuFn(targetIdx, item);
  }

  function getInitialChar(label) {
    const clean = String(label || '').trim();
    return clean ? clean.charAt(0).toUpperCase() : '?';
  }

  function getVendorIconSignature(node) {
    if (!node) return '';
    const svg = node.tagName && node.tagName.toLowerCase() === 'svg' ? node : node.querySelector('svg');
    if (!svg) return (node.textContent || '').replace(/\s+/g, ' ').trim();
    return svg.outerHTML
      .replace(/<title[\s\S]*?<\/title>/gi, '')
      .replace(/\s(?:id|aria-label|title|data-[a-z0-9_-]+)="[^"]*"/gi, '')
      .replace(/url\(#[^)]*\)/gi, 'url(#)')
      .replace(/(?:xlink:)?href="#[^"]*"/gi, 'href="#"')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function dedupePersonaMetaIcons(metaEl) {
    if (!metaEl || activeId !== 'persona') return;
    let iconNodes = Array.from(metaEl.querySelectorAll('.os-ico-vendor'));
    if (iconNodes.length < 2) {
      iconNodes = Array.from(metaEl.children);
    }
    if (iconNodes.length < 2) return;

    const seen = new Set();
    let removed = 0;
    for (let i = 0; i < iconNodes.length; i++) {
      const node = iconNodes[i];
      const sig = getVendorIconSignature(node);
      if (!sig) continue;
      if (seen.has(sig)) {
        node.remove();
        removed += 1;
      } else {
        seen.add(sig);
      }
    }

    if (removed > 0 && metaEl.children.length === 1) {
      metaEl.classList.add('is-merged-vendor');
    }
  }

  function renderFittedSubList(subEl, spec, availWidthPx) {
    const names = Array.isArray(spec.items) ? spec.items.filter(Boolean) : [];
    if (names.length === 0) {
      subEl.innerHTML = '';
      return;
    }

    const prefix = typeof spec.prefix === 'string' ? spec.prefix : '';
    const iconHtml = typeof spec.iconHtml === 'string' && spec.iconHtml
      ? `<span class="os-row-sub-ico" aria-hidden="true">${spec.iconHtml}</span>`
      : '';
    const iconReserve = iconHtml ? 18 : 0;
    const maxTextW = Math.max(48, Math.floor(availWidthPx - iconReserve - 8));

    const ctx = getTextMeasureCtx();
    if (ctx) {
      const cs = window.getComputedStyle(subEl);
      const weight = cs.fontWeight || '450';
      const size = cs.fontSize || '12.5px';
      const family = cs.fontFamily || '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.font = `${weight} ${size} ${family}`;
    }

    const measure = (str) => (ctx ? ctx.measureText(str).width : str.length * 6.8);

    const fullText = `${prefix}${names.join(', ')}`;
    if (names.length === 1 || measure(fullText) <= maxTextW) {
      subEl.innerHTML =
        iconHtml +
        `<span class="os-row-sub-text">${escapeHtml(fullText)}</span>`;
      return;
    }

    let fitCount = 0;
    for (let m = names.length - 1; m >= 1; m--) {
      const rem = names.length - m;
      const candMain = `${prefix}${names.slice(0, m).join(', ')}`;
      const candMore = ` and ${rem} more`;
      if (measure(candMain + candMore) <= maxTextW) {
        fitCount = m;
        break;
      }
    }

    if (fitCount >= 1) {
      const rem = names.length - fitCount;
      const mainText = `${prefix}${names.slice(0, fitCount).join(', ')}`;
      subEl.innerHTML =
        iconHtml +
        `<span class="os-row-sub-text">${escapeHtml(mainText)}</span>` +
        `<span class="os-row-sub-more"> and ${rem} more</span>`;
      return;
    }

    const rem = names.length - 1;
    const firstMain = `${prefix}${names[0]}`;
    subEl.innerHTML =
      iconHtml +
      `<span class="os-row-sub-text">${escapeHtml(firstMain)}</span>` +
      `<span class="os-row-sub-more"> and ${rem} more</span>`;
  }

  function fitAllSubLists() {
    if (!panelEl || panelEl.hidden || subListBindings.length === 0) return;
    for (let i = 0; i < subListBindings.length; i++) {
      const entry = subListBindings[i];
      if (!entry || !entry.subEl || !entry.subEl.isConnected) continue;
      const w = entry.subEl.clientWidth || (entry.bodyEl ? entry.bodyEl.clientWidth : 0);
      if (w > 24) {
        renderFittedSubList(entry.subEl, entry.spec, w);
      }
    }
  }

  function scheduleFitSubLists() {
    if (fitSubListRafId) {
      cancelAnimationFrame(fitSubListRafId);
      fitSubListRafId = 0;
    }
    if (subListBindings.length === 0) return;
    fitAllSubLists();
    fitSubListRafId = requestAnimationFrame(() => {
      fitSubListRafId = 0;
      fitAllSubLists();
    });
  }

  function renderListItems(items, activeIdx) {
    if (!listEl) return;
    closeTooltip(true);
    if (typeof cancelRowHold === 'function') {
      cancelRowHold();
      cancelRowHold = null;
    }
    subListBindings = [];

    currentItems = Array.isArray(items) ? items : [];
    const count = currentItems.length;
    const maxIdx = Math.max(0, count - 1);
    activeItemIdx = Math.max(0, Math.min(maxIdx, Number(activeIdx) || 0));

    if (countEl) {
      countEl.textContent = count > 0 ? String(count) : '';
    }

    listEl.innerHTML = '';
    if (count === 0) {
      const empty = document.createElement('div');
      empty.className = 'os-empty-state';
      empty.textContent = 'No items';
      listEl.appendChild(empty);
      return;
    }

    const hasMenu = Boolean(getMenuHandler());
    const hasHoldItem = Boolean(getHoldItemHandler());
    const hasHold = hasMenu || hasHoldItem;
    const menuAriaLabel = (activeConfig && activeConfig.menuAriaLabel) || 'Settings';
    const frag = document.createDocumentFragment();

    currentItems.forEach((item, idx) => {
      const isSelected = Boolean(item && (item.isSelected !== undefined ? item.isSelected : idx === activeItemIdx));
      const label = (item && typeof item.label === 'string') ? item.label : String(idx + 1);
      const subList = (item && item.subList && typeof item.subList === 'object' && Array.isArray(item.subList.items) && item.subList.items.length > 0)
        ? item.subList
        : null;
      const subHtml = (!subList && item && typeof item.subHtml === 'string') ? item.subHtml : '';
      const metaHtml = (item && typeof item.metaHtml === 'string')
        ? item.metaHtml
        : ((item && typeof item.slotMetaHtml === 'string') ? item.slotMetaHtml : '');
      const linkTooltip = (item && item.linkTooltip && typeof item.linkTooltip === 'object' && Array.isArray(item.linkTooltip.items) && item.linkTooltip.items.length > 0)
        ? item.linkTooltip
        : null;
      const showAvatar = Boolean(item && (item.showAvatar || item.avatarUrl));
      const avatarUrl = (item && typeof item.avatarUrl === 'string' && item.avatarUrl) ? item.avatarUrl : '';

      const row = document.createElement('div');
      row.className = `os-row${isSelected ? ' is-selected' : ''}`;
      row.dataset.spinnerIdx = String(idx);

      const selectBtn = document.createElement('button');
      selectBtn.type = 'button';
      selectBtn.className = `os-row-select${hasMenu ? '' : ' no-menu-pad'}`;
      selectBtn.setAttribute('role', 'option');
      selectBtn.setAttribute('aria-selected', String(isSelected));

      let avatarHtml = '';
      if (showAvatar) {
        if (avatarUrl) {
          avatarHtml = `<span class="os-row-avatar" aria-hidden="true"><img src="${escapeHtml(avatarUrl)}" alt="" draggable="false"></span>`;
        } else {
          avatarHtml = `<span class="os-row-avatar" aria-hidden="true">${escapeHtml(getInitialChar(label))}</span>`;
        }
      }

      let initialSubHtml = subHtml;
      if (subList) {
        const ico = subList.iconHtml ? `<span class="os-row-sub-ico" aria-hidden="true">${subList.iconHtml}</span>` : '';
        const pref = typeof subList.prefix === 'string' ? subList.prefix : '';
        initialSubHtml = `${ico}<span class="os-row-sub-text">${escapeHtml(pref + subList.items.join(', '))}</span>`;
      }

      selectBtn.innerHTML =
        avatarHtml +
        '<span class="os-row-body">' +
          '<span class="os-row-title-line">' +
            `<span class="os-row-title">${escapeHtml(label)}</span>` +
          '</span>' +
          `<span class="os-row-sub">${initialSubHtml}</span>` +
        '</span>';

      if (subList) {
        const bodyEl = selectBtn.querySelector('.os-row-body');
        const subEl = selectBtn.querySelector('.os-row-sub');
        if (subEl) {
          subListBindings.push({ bodyEl, subEl, spec: subList });
        }
      }

      let holdTimer = null;
      let primeTimer = null;
      let ptrId = null;
      let startX = 0;
      let startY = 0;
      let suppressClickUntil = 0;

      const clearHold = () => {
        if (holdTimer) {
          clearTimeout(holdTimer);
          holdTimer = null;
        }
        if (primeTimer) {
          clearTimeout(primeTimer);
          primeTimer = null;
        }
        ptrId = null;
        row.classList.remove('is-hold-priming');
      };

      if (hasHold) {
        selectBtn.addEventListener('pointerdown', (e) => {
          if (state.micState !== 'idle' || !isOpen()) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          if (typeof cancelRowHold === 'function') cancelRowHold();
          clearHold();
          ptrId = e.pointerId;
          startX = e.clientX;
          startY = e.clientY;
          cancelRowHold = clearHold;

          primeTimer = setTimeout(() => {
            primeTimer = null;
            if (ptrId !== null) row.classList.add('is-hold-priming');
          }, 110);

          holdTimer = setTimeout(() => {
            holdTimer = null;
            if (ptrId === null || state.micState !== 'idle' || !isOpen()) return;
            suppressClickUntil = Date.now() + 900;
            clearHold();
            clearWindowSelection();
            try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
            const holdFn = getHoldItemHandler();
            if (holdFn) {
              isListPointerActive = false;
              closeTooltip(true);
              holdFn(idx, currentItems[idx], row);
            } else {
              openItemSettings(idx);
            }
          }, HOLD_MS);
        }, { passive: true });

        selectBtn.addEventListener('pointermove', (e) => {
          if (ptrId === null || e.pointerId !== ptrId) return;
          if (Math.hypot(e.clientX - startX, e.clientY - startY) > HOLD_MOVE_CANCEL_PX) {
            clearHold();
          }
        }, { passive: true });

        selectBtn.addEventListener('pointerup', (e) => {
          if (ptrId !== null && e.pointerId !== ptrId) return;
          clearHold();
        }, { passive: true });

        selectBtn.addEventListener('pointercancel', (e) => {
          if (ptrId !== null && e.pointerId !== ptrId) return;
          clearHold();
        }, { passive: true });
      }

      selectBtn.addEventListener('click', (e) => {
        if (Date.now() < suppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (state.micState !== 'idle' || !isOpen()) return;
        commitSelection(idx);
      });

      row.appendChild(selectBtn);

      if (linkTooltip) {
        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'os-row-link-btn';
        linkBtn.setAttribute('aria-label', linkTooltip.ariaLabel || `Linked personas: ${label}`);
        linkBtn.setAttribute('aria-expanded', 'false');
        linkBtn.innerHTML = (typeof linkTooltip.iconHtml === 'string' && linkTooltip.iconHtml)
          ? linkTooltip.iconHtml
          : LINK_CHAIN_SVG;
        linkBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (state.micState !== 'idle' || !isOpen()) return;
          openLinkTooltip(linkBtn, linkTooltip);
        });
        row.appendChild(linkBtn);
      }

      if (metaHtml) {
        const metaEl = document.createElement('span');
        metaEl.className = 'os-row-meta';
        metaEl.setAttribute('aria-hidden', 'true');
        metaEl.innerHTML = metaHtml;
        dedupePersonaMetaIcons(metaEl);
        metaEl.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (state.micState !== 'idle' || !isOpen()) return;
          commitSelection(idx);
        });
        row.appendChild(metaEl);
      }

      if (hasMenu) {
        const menuBtn = document.createElement('button');
        menuBtn.type = 'button';
        menuBtn.className = 'os-row-menu-btn';
        menuBtn.setAttribute('aria-label', `${menuAriaLabel}: ${label}`);
        menuBtn.innerHTML = MENU_DOTS_SVG;
        menuBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (state.micState !== 'idle' || !isOpen()) return;
          openItemSettings(idx);
        });
        row.appendChild(menuBtn);
      }

      frag.appendChild(row);
    });

    listEl.appendChild(frag);
  }

  function scrollActiveIntoView() {
    if (!listEl) return;
    const selectedEl = listEl.querySelector('.os-row.is-selected');
    if (!selectedEl || listEl.scrollHeight <= listEl.clientHeight) {
      listEl.scrollTop = 0;
      return;
    }
    const targetTop = selectedEl.offsetTop - Math.floor((listEl.clientHeight - selectedEl.offsetHeight) / 2);
    listEl.scrollTop = Math.max(0, targetTop);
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
  }

  function isOpen(id) {
    const opened = Boolean(panelEl && panelEl.classList.contains('open'));
    if (!opened) return false;
    if (typeof id === 'string' && id) return activeId === id;
    return true;
  }

  function isDragging() {
    return isListPointerActive;
  }

  function getActiveId() {
    return isOpen() ? activeId : null;
  }

  function getCenteredIndex() {
    return activeItemIdx;
  }

  function setBottomOffset(px) {
    if (!Number.isFinite(px)) return;
    bottomOffsetPx = Math.round(px);
    if (panelEl) {
      panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    }
  }

  function open(config) {
    if (state.micState !== 'idle' || !config || !ensureDom()) return false;

    const prevOnClose = (isOpen() && activeConfig && activeConfig.id !== config.id && typeof activeConfig.onClose === 'function')
      ? activeConfig.onClose
      : null;

    clearCloseHideTimer();
    closeTooltip(true);
    isListPointerActive = false;

    activeConfig = config;
    activeId = typeof config.id === 'string' && config.id ? config.id : 'default';
    panelEl.dataset.pickerId = activeId;
    if (tooltipEl) tooltipEl.dataset.pickerId = activeId;

    if (typeof config.bottomOffsetPx === 'number' && Number.isFinite(config.bottomOffsetPx)) {
      setBottomOffset(config.bottomOffsetPx);
    }
    if (config.ariaLabel) {
      panelEl.setAttribute('aria-label', config.ariaLabel);
    }
    if (config.listAriaLabel && listEl) {
      listEl.setAttribute('aria-label', config.listAriaLabel);
    }
    if (titleEl) {
      titleEl.textContent = config.title || config.listAriaLabel || config.ariaLabel || 'Select';
    }

    renderHeaderActions(config.leftActions);

    const wasHidden = Boolean(panelEl.hidden);
    setOverlayHidden(false);

    const items = Array.isArray(config.items) ? config.items : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, items.length - 1), Number(config.activeIndex) || 0));
    renderListItems(items, activeIdx);

    if (wasHidden) {
      void panelEl.offsetWidth;
    }

    backdropEl.classList.add('visible');
    backdropEl.setAttribute('aria-hidden', 'false');
    panelEl.classList.add('open');
    panelEl.setAttribute('aria-hidden', 'false');

    scheduleFitSubLists();
    scrollActiveIntoView();

    if (prevOnClose) {
      try { prevOnClose(); } catch (_) {}
    }
    return true;
  }

  function refresh(configPatch) {
    if (!isOpen() || isListPointerActive || !configPatch) return;
    if (configPatch.id && activeId && configPatch.id !== activeId) return;

    const prevScrollTop = listEl ? listEl.scrollTop : 0;
    activeConfig = Object.assign({}, activeConfig || {}, configPatch);

    if (titleEl) {
      titleEl.textContent = activeConfig.title || activeConfig.listAriaLabel || activeConfig.ariaLabel || 'Select';
    }
    if (Object.prototype.hasOwnProperty.call(configPatch, 'leftActions')) {
      renderHeaderActions(activeConfig.leftActions);
    }

    const items = Array.isArray(activeConfig.items) ? activeConfig.items : currentItems;
    const activeIdx = Math.max(0, Math.min(Math.max(0, items.length - 1), Number(activeConfig.activeIndex) || 0));
    renderListItems(items, activeIdx);
    scheduleFitSubLists();

    if (listEl) {
      listEl.scrollTop = prevScrollTop;
    }
  }

  function syncLayout() {
    if (!isOpen() || !panelEl) return;
    closeTooltip(true);
    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    scheduleFitSubLists();
  }

  function close() {
    clearCloseHideTimer();
    closeTooltip(true);
    if (fitSubListRafId) {
      cancelAnimationFrame(fitSubListRafId);
      fitSubListRafId = 0;
    }
    if (typeof cancelRowHold === 'function') {
      cancelRowHold();
      cancelRowHold = null;
    }
    isListPointerActive = false;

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

    if (wasOpen) {
      closeHideTimer = setTimeout(() => {
        closeHideTimer = null;
        if (!isOpen()) {
          setOverlayHidden(true);
        }
      }, 220);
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
