(function (APP) {
  'use strict';

  const { state, dom, core, bus } = APP;
  const { appShell } = dom;
  const { escapeHtml, clearWindowSelection } = core;

  /* =========================================================================
     OLED MINIMALIST POPUP LIST PICKER (REUSABLE: PERSONA, VOICE, ETC.)
     - Self-contained CSS + DOM + native iOS scroll sheet (zero border/outline)
     - Drop-in APP.spinner API compatible with existing adapters & lifecycle hooks
     - Exports: APP.spinner
     ========================================================================= */
  const HOLD_MS = 420;
  const HOLD_MOVE_CANCEL_PX = 10;

  const MENU_DOTS_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<circle cx="12" cy="5.5" r="1.75"></circle>' +
      '<circle cx="12" cy="12" r="1.75"></circle>' +
      '<circle cx="12" cy="18.5" r="1.75"></circle>' +
    '</svg>';

  const CLOSE_X_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<line x1="18" y1="6" x2="6" y2="18"></line>' +
      '<line x1="6" y1="6" x2="18" y2="18"></line>' +
    '</svg>';

  const PICKER_CSS = `
    /* ==========================================================================
       OLED MINIMALIST POPUP LIST PICKER (Self-contained in ui-spinner.js)
       Zero borders & zero outlines — Liquid Glass specular hairlines & shadows
       ========================================================================== */
    .oled-spinner-backdrop {
      position: absolute;
      inset: 0;
      z-index: 52;
      background: rgba(0, 0, 0, 0.52);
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
      position: absolute;
      left: 14px;
      right: 14px;
      bottom: calc(var(--panels-bottom) + 8px);
      max-width: 400px;
      margin: 0 auto;
      max-height: min(472px, calc(100dvh - var(--safe-top) - var(--panels-bottom) - 22px));
      z-index: 54;
      isolation: isolate;
      display: flex;
      flex-direction: column;
      border-radius: 24px;
      background-color: rgba(16, 17, 20, 0.94);
      background-image: linear-gradient(
        180deg,
        rgba(255, 255, 255, 0.042) 0%,
        rgba(255, 255, 255, 0.012) 28%,
        rgba(0, 0, 0, 0.12) 100%
      );
      backdrop-filter: blur(28px);
      -webkit-backdrop-filter: blur(28px);
      box-shadow:
        0 24px 60px rgba(0, 0, 0, 0.84),
        0 6px 18px rgba(0, 0, 0, 0.52),
        inset 0 0.5px 0 rgba(255, 255, 255, 0.08);
      overflow: hidden;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate3d(0, 14px, 0) scale(0.965);
      transform-origin: bottom center;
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
        145deg,
        rgba(255, 255, 255, 0.22) 0%,
        rgba(255, 255, 255, 0.08) 26%,
        rgba(255, 255, 255, 0.035) 54%,
        rgba(255, 255, 255, 0.08) 80%,
        rgba(255, 255, 255, 0.18) 100%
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
      transform: translate3d(0, 0, 0) scale(1);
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
      padding: 13px 12px 10px 18px;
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
        rgba(255, 255, 255, 0) 0%,
        rgba(255, 255, 255, 0.075) 14%,
        rgba(255, 255, 255, 0.075) 86%,
        rgba(255, 255, 255, 0) 100%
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
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: rgba(238, 240, 246, 0.92);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-sheet-count {
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 500;
      color: rgba(154, 158, 172, 0.68);
      font-variant-numeric: tabular-nums;
    }

    .os-sheet-tools {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .os-sheet-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .os-sheet-actions:empty {
      display: none;
    }

    .oled-spinner-left-btn,
    .os-sheet-close-btn {
      position: relative;
      width: 32px;
      height: 32px;
      min-width: 32px;
      min-height: 32px;
      border-radius: 50%;
      background-color: rgba(255, 255, 255, 0.065);
      color: rgba(214, 218, 228, 0.84);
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
      width: 15.5px;
      height: 15.5px;
      stroke: currentColor;
      fill: none;
      stroke-width: 1.9;
      stroke-linecap: round;
      stroke-linejoin: round;
      pointer-events: none;
    }

    .oled-spinner-left-btn:active:not(:disabled),
    .os-sheet-close-btn:active {
      background-color: rgba(255, 255, 255, 0.15);
      color: #ffffff;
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
      padding: 6px 8px 9px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      scrollbar-width: none;
    }

    .oled-spinner-list::-webkit-scrollbar {
      display: none;
    }

    .os-row {
      position: relative;
      width: 100%;
      min-height: 52px;
      border-radius: 15px;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 0 4px 0 0;
      background-color: transparent;
      transition: background-color 0.14s ease, transform 0.14s ease;
    }

    .os-row.is-selected {
      background-color: rgba(255, 255, 255, 0.085);
      box-shadow:
        0 2px 10px rgba(0, 0, 0, 0.34),
        inset 0 0.5px 0 rgba(255, 255, 255, 0.07);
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
        rgba(255, 255, 255, 0.22) 0%,
        rgba(255, 255, 255, 0.08) 32%,
        rgba(255, 255, 255, 0.04) 68%,
        rgba(255, 255, 255, 0.14) 100%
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
      background-color: rgba(255, 255, 255, 0.11);
    }

    .os-row-select {
      flex: 1 1 auto;
      min-width: 0;
      min-height: 52px;
      padding: 8px 6px 8px 12px;
      border-radius: 15px;
      background: transparent;
      display: flex;
      align-items: center;
      gap: 10px;
      text-align: left;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.12s ease;
    }

    .os-row:not(.is-selected) .os-row-select:active {
      background-color: rgba(255, 255, 255, 0.055);
    }

    .os-row-select.no-menu-pad {
      padding-right: 12px;
    }

    .os-row-avatar {
      position: relative;
      width: 34px;
      height: 34px;
      min-width: 34px;
      border-radius: 50%;
      overflow: hidden;
      background-color: rgba(255, 255, 255, 0.07);
      color: rgba(206, 210, 222, 0.78);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 600;
      letter-spacing: -0.01em;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    }

    .os-row.is-selected .os-row-avatar {
      background-color: rgba(255, 255, 255, 0.12);
      color: #ffffff;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.22);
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
      gap: 2px;
    }

    .os-row-title-line {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .os-row-active-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background-color: #ffffff;
      box-shadow: 0 0 8px rgba(255, 255, 255, 0.65);
      flex-shrink: 0;
      display: none;
    }

    .os-row.is-selected .os-row-active-dot {
      display: inline-block;
    }

    .os-row-title {
      flex: 0 1 auto;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 15.5px;
      font-weight: 480;
      line-height: 1.24;
      letter-spacing: -0.014em;
      color: rgba(220, 224, 234, 0.88);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .os-row.is-selected .os-row-title {
      font-weight: 590;
      color: #ffffff;
    }

    .os-row-sub {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      font-family: var(--font-sans);
      font-size: 11.5px;
      font-weight: 450;
      line-height: 1.28;
      color: rgba(154, 158, 174, 0.78);
    }

    .os-row-sub:empty {
      display: none;
    }

    .os-row.is-selected .os-row-sub {
      color: rgba(188, 192, 206, 0.86);
    }

    .os-row-sub-ico {
      width: 11.5px;
      height: 11.5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      opacity: 0.85;
    }

    .os-row-sub-ico svg {
      width: 11.5px;
      height: 11.5px;
      display: block;
    }

    .os-row-sub-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .os-row-meta {
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      line-height: 0;
      color: rgba(164, 168, 182, 0.72);
      pointer-events: none;
      margin-left: 4px;
    }

    .os-row-meta:empty {
      display: none;
    }

    .os-row.is-selected .os-row-meta {
      color: rgba(240, 242, 248, 0.9);
    }

    /* Shared vendor & indicator icon helpers */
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

    .os-row-meta .os-ico-persona,
    .os-row-meta .os-ico-wave {
      width: 16px;
      height: 16px;
      border-radius: 50%;
      box-shadow: inset 0 0 0 1.05px currentColor;
      opacity: 0.72;
    }

    .os-row-meta .os-ico-persona svg {
      width: 11px;
      height: 11px;
    }

    .os-row-meta .os-ico-wave svg {
      width: 11.5px;
      height: 11.5px;
    }

    .os-row-meta .os-ico-pair {
      display: inline-flex;
      align-items: center;
      gap: 3.5px;
    }

    .os-row-meta .os-ico-vendor {
      width: 21px;
      height: 21px;
      color: inherit;
    }

    .os-row-meta .os-ico-vendor svg {
      width: 21px;
      height: 21px;
    }

    .os-row-menu-btn {
      flex: 0 0 auto;
      width: 32px;
      height: 36px;
      border-radius: 11px;
      padding: 0;
      background: transparent;
      color: rgba(166, 170, 184, 0.68);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
      transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease;
    }

    .os-row.is-selected .os-row-menu-btn {
      color: rgba(214, 218, 228, 0.86);
    }

    .os-row-menu-btn svg {
      width: 17px;
      height: 17px;
      display: block;
      fill: currentColor;
      stroke: none;
      pointer-events: none;
    }

    .os-row-menu-btn:active {
      background-color: rgba(255, 255, 255, 0.11);
      color: #ffffff;
      transform: scale(0.9);
    }

    .os-empty-state {
      padding: 24px 16px;
      text-align: center;
      font-family: var(--font-sans);
      font-size: 13.5px;
      color: rgba(156, 160, 174, 0.72);
    }

    @media (max-width: 395px) {
      .oled-spinner-panel {
        left: 10px;
        right: 10px;
        border-radius: 22px;
      }
      .os-sheet-header {
        padding: 12px 10px 9px 15px;
      }
      .os-row-select {
        padding: 7px 4px 7px 10px;
        gap: 9px;
      }
      .os-row-title {
        font-size: 15px;
      }
      .os-row-meta .os-ico-vendor,
      .os-row-meta .os-ico-vendor svg {
        width: 20px;
        height: 20px;
      }
    }
  `;

  let backdropEl = null;
  let panelEl = null;
  let titleEl = null;
  let countEl = null;
  let actionsEl = null;
  let closeBtnEl = null;
  let listEl = null;
  let interactionsBound = false;

  let activeConfig = null;
  let activeId = null;
  let currentItems = [];
  let activeItemIdx = 0;
  let bottomOffsetPx = 166;
  let closeHideTimer = null;
  let isListPointerActive = false;
  let cancelRowHold = null;

  function ensureStyles() {
    if (document.getElementById('oledSpinnerStyles')) return;
    const styleEl = document.createElement('style');
    styleEl.id = 'oledSpinnerStyles';
    styleEl.textContent = PICKER_CSS;
    document.head.appendChild(styleEl);
  }

  function ensureDom() {
    ensureStyles();
    if (panelEl && backdropEl && listEl && titleEl && countEl && actionsEl && closeBtnEl) return true;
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

    titleEl = document.getElementById('oledSpinnerTitle');
    countEl = document.getElementById('oledSpinnerCount');
    actionsEl = document.getElementById('oledSpinnerLeftActions');
    closeBtnEl = document.getElementById('oledSpinnerCloseBtn');
    listEl = document.getElementById('oledSpinnerList');

    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    bindInteractions();
    return Boolean(panelEl && backdropEl && listEl);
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

  function renderListItems(items, activeIdx) {
    if (!listEl) return;
    if (typeof cancelRowHold === 'function') {
      cancelRowHold();
      cancelRowHold = null;
    }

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
    const menuAriaLabel = (activeConfig && activeConfig.menuAriaLabel) || 'Settings';
    const frag = document.createDocumentFragment();

    currentItems.forEach((item, idx) => {
      const isSelected = Boolean(item && (item.isSelected !== undefined ? item.isSelected : idx === activeItemIdx));
      const label = (item && typeof item.label === 'string') ? item.label : String(idx + 1);
      const subHtml = (item && typeof item.subHtml === 'string') ? item.subHtml : '';
      const metaHtml = (item && typeof item.metaHtml === 'string')
        ? item.metaHtml
        : ((item && typeof item.slotMetaHtml === 'string') ? item.slotMetaHtml : '');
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

      selectBtn.innerHTML =
        avatarHtml +
        '<span class="os-row-body">' +
          '<span class="os-row-title-line">' +
            '<span class="os-row-active-dot" aria-hidden="true"></span>' +
            `<span class="os-row-title">${escapeHtml(label)}</span>` +
          '</span>' +
          `<span class="os-row-sub">${subHtml}</span>` +
        '</span>' +
        `<span class="os-row-meta" aria-hidden="true">${metaHtml}</span>`;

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

      if (hasMenu) {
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
            openItemSettings(idx);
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
    isListPointerActive = false;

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

    if (listEl) {
      listEl.scrollTop = prevScrollTop;
    }
  }

  function syncLayout() {
    if (!isOpen() || !panelEl) return;
    panelEl.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
  }

  function close() {
    clearCloseHideTimer();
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
