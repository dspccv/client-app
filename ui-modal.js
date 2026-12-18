(function (APP) {
  'use strict';

  const { cfg, core, bus } = APP;
  const ICONS = (cfg && cfg.ICONS) || {};
  const copyToClipboard = core && core.copyToClipboard;
  const showToast = core && core.showToast;
  const clearWindowSelection = core && core.clearWindowSelection;
  const hashPinCode = core && core.hashPinCode;

  const FALLBACK_CLEAR_ICON = '<svg viewBox="0 0 24 24"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"></path><path d="M22 21H7"></path><path d="m5 11 9 9"></path></svg>';
  const FALLBACK_COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2.5"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
  const FALLBACK_PASTE_ICON = '<svg viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>';
  const FALLBACK_CHECK_ICON = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  const FALLBACK_NO_FILL_ICON = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7.5"></circle><line x1="6.7" y1="17.3" x2="17.3" y2="6.7"></line></svg>';
  const FALLBACK_EYEDROPPER_ICON = '<svg viewBox="0 0 24 24"><path d="M2 22l1-1h3l9-9"></path><path d="M3 21v-3l9-9"></path><path d="M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4z"></path></svg>';
  const FALLBACK_EYE_ICON = '<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
  const FALLBACK_EYE_OFF_ICON = '<svg viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>';
  const FALLBACK_SPECTRUM_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M12.00 4.40 A7.6 7.6 0 0 1 18.68 8.37" style="fill:none;stroke:#ff5a6e;stroke-width:3.4"/>' +
    '<path d="M18.58 8.20 A7.6 7.6 0 0 1 18.48 15.97" style="fill:none;stroke:#ffbd4a;stroke-width:3.4"/>' +
    '<path d="M18.58 15.80 A7.6 7.6 0 0 1 11.80 19.60" style="fill:none;stroke:#52d681;stroke-width:3.4"/>' +
    '<path d="M12.00 19.60 A7.6 7.6 0 0 1 5.32 15.63" style="fill:none;stroke:#4fd2ff;stroke-width:3.4"/>' +
    '<path d="M5.42 15.80 A7.6 7.6 0 0 1 5.52 8.03" style="fill:none;stroke:#7b8cff;stroke-width:3.4"/>' +
    '<path d="M5.42 8.20 A7.6 7.6 0 0 1 12.20 4.40" style="fill:none;stroke:#df6bff;stroke-width:3.4"/>' +
    '</svg>';
  const FALLBACK_CLOSE_X_ICON = '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

  const CUSTOM_COLORS_STORAGE_KEY = 'OpenRouterPWA_CustomChatColors_v1';
  const CUSTOM_COLOR_SLOT_COUNT = 10;

  const COLOR_PICKER_ACTION_EYEDROPPER = '__eyedropper__';
  const COLOR_PICKER_ACTION_HIDE = '__hide__';
  const COLOR_PICKER_ACTION_UNHIDE = '__unhide__';

  const DEFAULT_TITLE = 'Edit Text';
  const FIELD_TITLES = Object.freeze({
    default: DEFAULT_TITLE,
    text: DEFAULT_TITLE,
    presetName: 'Rename Preset',
    chatTitle: 'Rename Chat',
    folderName: 'Rename Folder',
    personaName: 'Rename Persona',
    chatSearch: 'Find Chats',
    instructions: 'Edit Instructions',
    script: 'Edit Script',
    voiceId: 'Edit Voice ID'
  });

  const MULTILINE_FIELD_TYPES = new Set(['instructions', 'script']);
  const CONFIRM_SAVE_FIELD_TYPES = new Set(['presetName', 'chatTitle', 'folderName', 'personaName', 'chatSearch']);

  /* Legacy palettes kept for easy rollback
  const CHAT_COLOR_PALETTE_LEGACY = Object.freeze([
    { value: '#f3d250', label: 'Yellow' },
    { value: '#f4a259', label: 'Apricot' },
    { value: '#eb7a72', label: 'Coral' },
    { value: '#ee8fb4', label: 'Rose' },
    { value: '#c39be8', label: 'Lavender' },
    { value: '#8aa9f0', label: 'Periwinkle' },
    { value: '#6ec3e8', label: 'Sky' },
    { value: '#67cdb8', label: 'Mint' },
    { value: '#8fd175', label: 'Sage' },
    { value: '#cfb59b', label: 'Sand' },
    { value: '#282a32', label: 'Folder Gray' },
    { value: '#15161a', label: 'Dark Gray', isDefault: true }
  ]);

  const CHAT_COLOR_EXTRA_PALETTE_LEGACY = Object.freeze([
    '#ffffff', '#e8e8e8', '#d1d1d1', '#b9b9b9', '#a2a2a2', '#8b8b8b', '#747474', '#5d5d5d', '#464646', '#2e2e2e', '#171717', '#000000',
    '#00293b', '#02114a', '#13002e', '#2f0132', '#3e0113', '#640000', '#5e0000', '#532100', '#4d2c01', '#545303', '#364701', '#013101',
    '#005c83', '#0027a6', '#2f006a', '#6b0170', '#87002b', '#de0000', '#cc0001', '#b34c07', '#ac6201', '#b8b204', '#7b9a01', '#016e01',
    '#0295d8', '#003bfb', '#5501b1', '#b700bc', '#e20147', '#fe0000', '#fe2901', '#fd8d03', '#fcb700', '#f9ff01', '#b6f101', '#01bb00',
    '#02d3fc', '#3295fd', '#9c01ff', '#fd02fd', '#fc2f8c', '#fd5e63', '#fe8359', '#ffb54c', '#fdce44', '#fdfc64', '#d5f762', '#67e266',
    '#00e6fe', '#81b7ff', '#c061fd', '#fe5cff', '#fe7db3', '#fe9798', '#fead92', '#fecd8a', '#ffda89', '#fdfe98', '#e7fb9a', '#a1ec9a',
    '#98f2fb', '#bcdafc', '#deb6ff', '#fdaffb', '#febfda', '#fdcbcc', '#fdd6c7', '#fee6c4', '#fcefc3', '#fbfdcc', '#effbcb', '#caedc5'
  ]);
  */

  const FOLDER_GRAY_COLOR = '#4A4E5A';
  const DEFAULT_FOLDER_COLOR = '#EBCB6B';
  const DEFAULT_CHAT_COLOR = '#000000';

  function applyNightPostProcess(hex) {
    if (typeof hex !== 'string') return hex;
    const raw = hex.trim().replace(/^#/, '');
    if (raw.length !== 6) return hex;
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return hex;

    const toLin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const toSrgb = (v) => {
      const cl = Math.max(0, Math.min(1, v));
      const s = cl <= 0.0031308 ? 12.92 * cl : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
      return Math.max(0, Math.min(255, Math.round(s * 255)));
    };

    const rl = toLin(r);
    const gl = toLin(g);
    const bl = toLin(b);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

    let Ln;
    let cScale;
    if (L > 0.54) {
      Ln = Math.max(0.565, L - 0.048);
      cScale = 0.58;
    } else {
      Ln = 0.18 + (L - 0.18) * 0.84;
      cScale = 0.68;
    }

    const an = a * cScale;
    const bn = bLab * cScale;
    const ln = Ln + 0.3963377774 * an + 0.2158037573 * bn;
    const mn = Ln - 0.1055613458 * an - 0.0638541728 * bn;
    const sn = Ln - 0.0894841775 * an - 1.2914855480 * bn;
    const rOut = ln * ln * ln;
    const gOut = mn * mn * mn;
    const bOut = sn * sn * sn;

    const rr = toSrgb(+4.0767416621 * rOut - 3.3077115913 * gOut + 0.2309699292 * bOut);
    const gg = toSrgb(-1.2684380046 * rOut + 2.6097574011 * gOut - 0.3413193965 * bOut);
    const bb = toSrgb(-0.0041960863 * rOut - 0.7034186147 * gOut + 1.7076147010 * bOut);
    const toHex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
    return `#${toHex(rr)}${toHex(gg)}${toHex(bb)}`;
  }

  const CHAT_COLOR_PALETTE_DAY = Object.freeze([
    // Row 1 (1–4)
    { value: '#E8BA4C', label: 'Marigold' },
    { value: '#EC8B57', label: 'Tangerine' },
    { value: '#E580A4', label: 'Rose Pink' },
    { value: '#3EA054', label: 'Grass Green' },
    // Row 2 (5–8)
    { value: '#318EDC', label: 'Cerulean Blue' },
    { value: '#75CA8E', label: 'Mint Meadow' },
    { value: '#9D70D0', label: 'Amethyst Glow' },
    { value: '#542F7A', label: 'Royal Amethyst' },
    // Row 3 (9–12; #810E28 = #8F102CE6 over #000000)
    { value: '#810E28', label: 'Crimson Wine' },
    { value: '#3F4320', label: 'Olive Moss' },
    { value: '#2B2D18', label: 'Deep Olive' },
    { value: '#203D57', label: 'Prussian Slate' },
    // Row 4 (13–14 + Folder Gray & Reset-to-Default black swatch)
    { value: '#182837', label: 'Midnight Steel' },
    { value: '#1F432E', label: 'Racing Green' },
    { value: FOLDER_GRAY_COLOR, label: 'Folder Gray', invariant: true },
    { value: '', label: 'Reset to Default', isDefault: true, invariant: true, swatchColor: DEFAULT_CHAT_COLOR }
  ]);

  const CHAT_COLOR_PALETTE_NIGHT = Object.freeze(
    CHAT_COLOR_PALETTE_DAY.map((entry) => {
      if (entry.invariant || entry.isDefault) return entry;
      return Object.freeze({
        value: applyNightPostProcess(entry.value),
        label: entry.label
      });
    })
  );

  const CHAT_COLOR_GRAYSCALE_PALETTE = Object.freeze([
    '#CBC7BF', '#AFAAA3', '#938E89', '#5E5A56', '#4D4947', '#3B3D41',
    '#303338', '#26292E', '#1D1F24', '#14161A', '#0A0B0E', '#000000'
  ]);

  const CHAT_COLOR_PALETTE = CHAT_COLOR_PALETTE_NIGHT;
  const CHAT_COLOR_EXTRA_PALETTE = CHAT_COLOR_GRAYSCALE_PALETTE;
  const CHAT_COLOR_PALETTES = Object.freeze({
    night: Object.freeze({
      presets: CHAT_COLOR_PALETTE,
      extra: CHAT_COLOR_GRAYSCALE_PALETTE
    })
  });

  const TEXTAREA_MIN_H = 132;
  const TEXTAREA_MAX_CAP_H = 320;
  const FAB_SIZE = 50;
  const FORM_DROP_HALF_FAB = Math.round(FAB_SIZE / 2);

  const appShell = document.getElementById('appShell');
  const backdropEl = document.getElementById('textEditorBackdrop');
  const modalEl = document.getElementById('textEditorModal');
  const titleEl = document.getElementById('textEditorTitle');
  const fieldWrapEl = document.getElementById('textEditorFieldWrap');
  const inputEl = document.getElementById('textEditorInput');
  const textareaEl = document.getElementById('textEditorTextarea');
  const clearBtn = document.getElementById('textEditorClearBtn');
  const copyBtn = document.getElementById('textEditorCopyBtn');
  const pasteBtn = document.getElementById('textEditorPasteBtn');
  const fabClusterEl = document.getElementById('textEditorFabCluster');
  const saveBtn = document.getElementById('textEditorSaveBtn');
  const closeBtn = document.getElementById('textEditorCloseBtn');
  const colorBackdropEl = document.getElementById('colorPickerBackdrop');
  const colorModalEl = document.getElementById('colorPickerModal');
  const colorTitleEl = document.getElementById('colorPickerTitle');
  const colorGridEl = document.getElementById('colorPickerGrid');
  const colorExtraGridEl = document.getElementById('colorPickerExtraGrid');
  const colorCustomCardEl = document.getElementById('colorPickerCustomCard');
  const colorCustomGridEl = document.getElementById('colorPickerCustomGrid');
  const colorToolsEl = document.getElementById('colorPickerTools');
  const colorSpectrumBtn = document.getElementById('colorPickerSpectrumBtn');
  const colorEyedropperBtn = document.getElementById('colorPickerEyedropperBtn');
  const colorHideBtn = document.getElementById('colorPickerHideBtn');
  const colorFabClusterEl = document.getElementById('colorPickerFabCluster');
  const colorCloseBtn = document.getElementById('colorPickerCloseBtn');
  const confirmBackdropEl = document.getElementById('confirmDialogBackdrop');
  const confirmModalEl = document.getElementById('confirmDialogModal');
  const confirmTitleEl = document.getElementById('confirmDialogTitle');
  const confirmMessageEl = document.getElementById('confirmDialogMessage');
  const confirmCancelBtn = document.getElementById('confirmDialogCancelBtn');
  const confirmConfirmBtn = document.getElementById('confirmDialogConfirmBtn');
  const durationBackdropEl = document.getElementById('durationPickerBackdrop');
  const durationModalEl = document.getElementById('durationPickerModal');
  const durationTitleEl = document.getElementById('durationPickerTitle');
  const durationWheelDays = document.getElementById('durationWheelDays');
  const durationWheelHours = document.getElementById('durationWheelHours');
  const durationWheelMinutes = document.getElementById('durationWheelMinutes');
  const durationHintEl = document.getElementById('durationPickerHint');
  const durationCancelBtn = document.getElementById('durationPickerCancelBtn');
  const durationSaveBtn = document.getElementById('durationPickerSaveBtn');
  const pinOverlayEl = document.getElementById('pinLockOverlay');
  const pinPromptEl = document.getElementById('pinLockPrompt');
  const pinDotsEl = document.getElementById('pinLockDots');
  const pinErrorEl = document.getElementById('pinLockError');
  const pinKeypadEl = document.getElementById('pinLockKeypad');
  const pinCancelBtn = document.getElementById('pinLockCancelBtn');
  const spectrumModalEl = document.getElementById('spectrumColorModal');
  const spectrumTitleEl = document.getElementById('spectrumColorTitle');
  const spectrumHexInput = document.getElementById('spectrumHexInput');
  const spectrumResetBtn = document.getElementById('spectrumResetBtn');
  const spectrumSvPad = document.getElementById('spectrumSvPad');
  const spectrumSvThumb = document.getElementById('spectrumSvThumb');
  const spectrumHueBar = document.getElementById('spectrumHueBar');
  const spectrumHueThumb = document.getElementById('spectrumHueThumb');
  const spectrumSwatchesRow = document.getElementById('spectrumSwatchesRow');
  const spectrumCancelBtn = document.getElementById('spectrumCancelBtn');
  const spectrumDoneBtn = document.getElementById('spectrumDoneBtn');
  const toastEl = document.getElementById('toast');

  const SPECTRUM_DEFAULT_COLOR = '#B8ECFF';
  const SPECTRUM_CHAT_DEFAULT_COLOR = '#6087AD';
  const SPECTRUM_QUICK_SWATCHES = Object.freeze([
    '#B8ECFF', '#8AB4FF', '#C79CFF', '#FF8EC7',
    '#FF7A7A', '#FFB86C', '#FFE885', '#7DFFCF'
  ]);
  const SPECTRUM_CHAT_QUICK_SWATCHES = Object.freeze([
    '#C28A8D', '#C18D7D', '#B9936E', '#7DA885',
    '#68A7B5', '#7AA0C4', '#A691BD', '#BE8A9D'
  ]);

  let activeSession = null;
  let activeColorSession = null;
  let activeSpectrumSession = null;
  let activeConfirmSession = null;
  let activeDurationSession = null;
  let activePinSession = null;
  let copyFeedbackTimer = null;
  let vvListenerBound = false;
  let syncTimers = [];
  let inertedEls = [];
  let cachedKbHeight = 0;
  let cachedKbWidth = 0;
  let clipboardKnownEmpty = false;
  function normalizeHex6(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s) return '';
    const m6 = s.match(/^#?([0-9a-f]{6})$/i);
    if (m6) return '#' + m6[1].toUpperCase();
    const m3 = s.match(/^#?([0-9a-f]{3})$/i);
    if (m3) {
      const h = m3[1].toUpperCase();
      return '#' + h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return '';
  }

  let customColorsState = {
    slots: new Array(CUSTOM_COLOR_SLOT_COUNT).fill(''),
    nextIdx: 0
  };

  function loadCustomColorsState() {
    const emptySlots = new Array(CUSTOM_COLOR_SLOT_COUNT).fill('');
    try {
      const raw = window.localStorage ? window.localStorage.getItem(CUSTOM_COLORS_STORAGE_KEY) : null;
      if (!raw) return { slots: emptySlots, nextIdx: 0 };
      const parsed = JSON.parse(raw);
      const srcSlots = Array.isArray(parsed)
        ? parsed
        : (parsed && Array.isArray(parsed.slots) ? parsed.slots : []);
      const slots = emptySlots.map((_, idx) => normalizeHex6(srcSlots[idx] || ''));
      const rawNext = parsed && !Array.isArray(parsed) ? Number(parsed.nextIdx) : 0;
      const nextIdx = Number.isInteger(rawNext) && rawNext >= 0 && rawNext < CUSTOM_COLOR_SLOT_COUNT ? rawNext : 0;
      return { slots, nextIdx };
    } catch (_) {
      return { slots: emptySlots, nextIdx: 0 };
    }
  }

  function saveCustomColorsState() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(CUSTOM_COLORS_STORAGE_KEY, JSON.stringify({
          slots: customColorsState.slots,
          nextIdx: customColorsState.nextIdx
        }));
      }
    } catch (_) {}
  }

  customColorsState = loadCustomColorsState();

  function isColorInPaletteList(hex, list) {
    const norm = normalizeHex6(hex);
    if (!norm || !Array.isArray(list)) return false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const val = typeof item === 'string' ? item : (item && typeof item.value === 'string' ? item.value : '');
      if (val && normalizeHex6(val) === norm) return true;
    }
    return false;
  }

  function pushCustomColorFifo(hex) {
    const norm = normalizeHex6(hex);
    if (!norm) return -1;
    const existingIdx = customColorsState.slots.indexOf(norm);
    if (existingIdx !== -1) return existingIdx;
    const emptyIdx = customColorsState.slots.indexOf('');
    let writeIdx;
    if (emptyIdx !== -1) {
      writeIdx = emptyIdx;
      customColorsState.slots[writeIdx] = norm;
      customColorsState.nextIdx = (writeIdx + 1) % CUSTOM_COLOR_SLOT_COUNT;
    } else {
      writeIdx = customColorsState.nextIdx % CUSTOM_COLOR_SLOT_COUNT;
      customColorsState.slots[writeIdx] = norm;
      customColorsState.nextIdx = (writeIdx + 1) % CUSTOM_COLOR_SLOT_COUNT;
    }
    saveCustomColorsState();
    return writeIdx;
  }

  function setCustomColorAt(idx, hex) {
    const norm = normalizeHex6(hex);
    if (!norm || idx < 0 || idx >= CUSTOM_COLOR_SLOT_COUNT) return false;
    customColorsState.slots[idx] = norm;
    saveCustomColorsState();
    return true;
  }

  function clearCustomColors() {
    customColorsState.slots = new Array(CUSTOM_COLOR_SLOT_COUNT).fill('');
    customColorsState.nextIdx = 0;
    saveCustomColorsState();
  }

  function getColorPaletteMode() {
    return 'night';
  }

  function setColorPaletteMode() {
    // Palette mode toggle removed; always uses unified dark palette
  }

  if (clearBtn) clearBtn.innerHTML = FALLBACK_CLEAR_ICON;
  if (copyBtn) copyBtn.innerHTML = ICONS.copy || FALLBACK_COPY_ICON;
  if (pasteBtn) pasteBtn.innerHTML = ICONS.paste || FALLBACK_PASTE_ICON;
  if (colorSpectrumBtn) colorSpectrumBtn.innerHTML = FALLBACK_SPECTRUM_ICON;
  if (colorEyedropperBtn) colorEyedropperBtn.innerHTML = ICONS.eyedropper || FALLBACK_EYEDROPPER_ICON;

  function resolveTitle(opts) {
    if (opts && typeof opts.title === 'string' && opts.title.trim()) {
      return opts.title.trim();
    }
    if (opts && typeof opts.fieldType === 'string' && FIELD_TITLES[opts.fieldType]) {
      return FIELD_TITLES[opts.fieldType];
    }
    return DEFAULT_TITLE;
  }

  function getActiveField() {
    if (!activeSession) return inputEl;
    return activeSession.multiline ? textareaEl : inputEl;
  }

  function getTopSafeInsetPx() {
    const hdr = document.getElementById('topHeader');
    if (hdr) {
      const pt = parseFloat(window.getComputedStyle(hdr).paddingTop);
      if (Number.isFinite(pt) && pt > 0) return pt;
    }
    return 12;
  }

  function setFabExpanded(expanded) {
    if (!fabClusterEl) return;
    const isExp = Boolean(expanded && activeSession && activeSession.confirmSave);
    fabClusterEl.classList.toggle('is-expanded', isExp);
    if (saveBtn) {
      saveBtn.setAttribute('aria-hidden', String(!isExp));
      saveBtn.tabIndex = isExp ? 0 : -1;
    }
  }

  function syncPasteBtnState() {
    if (!pasteBtn) return;
    const apiAvailable = Boolean(navigator.clipboard && typeof navigator.clipboard.readText === 'function');
    pasteBtn.disabled = !apiAvailable || clipboardKnownEmpty;
  }

  async function probeClipboardIfPermitted() {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      syncPasteBtnState();
      return;
    }
    if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
      syncPasteBtnState();
      return;
    }
    try {
      const perm = await navigator.permissions.query({ name: 'clipboard-read' });
      if (perm && perm.state === 'granted') {
        const txt = await navigator.clipboard.readText();
        clipboardKnownEmpty = typeof txt !== 'string' || txt.length === 0;
        syncPasteBtnState();
      }
    } catch (_) {
      // iOS Safari does not expose silent clipboard-read permission queries
    }
  }

  function setBackgroundInert(active, keepActiveList) {
    if (!active) {
      inertedEls.forEach((el) => {
        try {
          el.inert = false;
          el.removeAttribute('inert');
        } catch (_) {}
      });
      inertedEls = [];
      return;
    }
    if (!appShell) return;
    setBackgroundInert(false);
    const keepActive = new Set(Array.isArray(keepActiveList) ? keepActiveList : [backdropEl, modalEl, fabClusterEl]);
    if (toastEl) keepActive.add(toastEl);
    Array.from(appShell.children).forEach((el) => {
      if (keepActive.has(el)) return;
      if (el.inert || el.hasAttribute('inert')) return;
      try {
        el.inert = true;
        inertedEls.push(el);
      } catch (_) {}
    });
  }

  function isColorDark(hex) {
    if (typeof hex !== 'string') return false;
    const raw = hex.trim().replace(/^#/, '');
    let r, g, b;
    if (raw.length === 3) {
      r = parseInt(raw[0] + raw[0], 16);
      g = parseInt(raw[1] + raw[1], 16);
      b = parseInt(raw[2] + raw[2], 16);
    } else if (raw.length === 6 || raw.length === 8) {
      const alpha = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
      r = Math.round(parseInt(raw.slice(0, 2), 16) * alpha);
      g = Math.round(parseInt(raw.slice(2, 4), 16) * alpha);
      b = Math.round(parseInt(raw.slice(4, 6), 16) * alpha);
    } else {
      return false;
    }
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false;
    // Legacy thresholds: sRGB lum < 0.45 / YIQ <= 135
    // Perceptual OKLab lightness matched to adaptive color-mix card text
    const toLin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rl = toLin(r);
    const gl = toLin(g);
    const bl = toLin(b);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    const okL = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    return okL <= 0.54;
  }

  function autoSizeTextarea(maxHOverride) {
    if (!activeSession || !activeSession.multiline || !textareaEl) return;
    const maxH = Number.isFinite(maxHOverride)
      ? maxHOverride
      : (activeSession.maxTaH || TEXTAREA_MAX_CAP_H);
    const prevScrollTop = textareaEl.scrollTop;
    textareaEl.style.height = 'auto';
    const nextH = Math.max(TEXTAREA_MIN_H, Math.min(textareaEl.scrollHeight, maxH));
    textareaEl.style.height = `${nextH}px`;
    if (activeSession.userInteracted) {
      textareaEl.scrollTop = prevScrollTop;
    }
  }

  function applyInitialCaretAndScroll(field, isMultiline) {
    if (!field) return;
    const val = String(field.value || '');
    const len = val.length;
    if (len === 0) {
      try { field.setSelectionRange(0, 0); } catch (_) {}
      field.scrollTop = 0;
      field.scrollLeft = 0;
      return;
    }

    const hasOverflow = isMultiline
      ? (field.scrollHeight > field.clientHeight + 2)
      : (field.scrollWidth > field.clientWidth + 2);

    if (hasOverflow) {
      try { field.setSelectionRange(0, 0); } catch (_) {}
      field.scrollTop = 0;
      field.scrollLeft = 0;
    } else {
      try { field.setSelectionRange(len, len); } catch (_) {}
      field.scrollTop = 0;
      field.scrollLeft = 0;
    }
  }

  function syncFieldUiState() {
    if (!activeSession) return;
    const field = getActiveField();
    const raw = field ? String(field.value || '') : '';
    const hasText = raw.length > 0;
    const isDirty = raw !== activeSession.initialValue;

    if (fieldWrapEl) {
      fieldWrapEl.classList.toggle('has-text', hasText);
    }
    if (clearBtn) {
      clearBtn.disabled = !hasText;
    }
    if (copyBtn) {
      copyBtn.disabled = !hasText;
    }
    syncPasteBtnState();

    const checkVal = activeSession.trim ? raw.trim() : raw;
    const canSave = activeSession.allowEmpty || checkVal.length > 0;
    if (saveBtn) {
      saveBtn.disabled = !canSave;
    }

    const shouldExpand = activeSession.confirmSave && (activeSession.confirmWhenValid ? canSave : isDirty);
    setFabExpanded(shouldExpand);

    if (activeSession.multiline) {
      autoSizeTextarea();
    }
  }

  function applyModalLayoutMetrics(fabTop, modalBottomY, maxTaH) {
    if (fabClusterEl) {
      fabClusterEl.style.setProperty('--modal-fab-top', `${fabTop}px`);
    }
    if (modalEl) {
      modalEl.style.setProperty('--modal-bottom-y', `${modalBottomY}px`);
      if (activeSession && activeSession.multiline && Number.isFinite(maxTaH)) {
        activeSession.maxTaH = maxTaH;
        modalEl.style.setProperty('--modal-textarea-max-h', `${maxTaH}px`);
        autoSizeTextarea(maxTaH);
      } else {
        if (activeSession) activeSession.maxTaH = null;
        modalEl.style.removeProperty('--modal-textarea-max-h');
        if (textareaEl) textareaEl.style.height = '';
      }
    }
  }

  function syncModalPosition() {
    if (!activeSession || !modalEl) return;
    const vv = window.visualViewport;
    const shellRect = appShell ? appShell.getBoundingClientRect() : { top: 0, width: window.innerWidth, height: window.innerHeight };
    const shellW = Math.max(1, Math.round(shellRect.width || window.innerWidth));
    const shellH = Math.max(1, Math.round(shellRect.height || window.innerHeight));

    let visTop = 0;
    let visH = shellH;
    if (vv && Number.isFinite(vv.height) && vv.height > 0) {
      visTop = Math.max(0, (vv.offsetTop || 0) - shellRect.top);
      visH = Math.min(shellH - visTop, vv.height);
    }

    const kbHeight = Math.max(0, Math.round(shellH - (visTop + visH)));
    const kbOpen = kbHeight > 100;
    const field = getActiveField();
    const isFieldFocused = Boolean(field && document.activeElement === field);

    // Keep fixed coordinates when iOS keyboard is dismissed via "Done" (unless orientation changes)
    const locked = activeSession.lockedLayout;
    if (locked) {
      const orientationChanged =
        Math.abs(shellW - locked.shellW) > 40 ||
        Math.abs(shellH - locked.shellH) > 40;
      if (orientationChanged) {
        activeSession.lockedLayout = null;
      } else if (locked.fromKb) {
        if (!kbOpen || !isFieldFocused) {
          return;
        }
        if (Math.abs(kbHeight - locked.kbHeight) < 6) {
          return;
        }
      }
    }

    if (kbOpen && isFieldFocused) {
      cachedKbHeight = kbHeight;
      cachedKbWidth = shellW;
    }

    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const hasCachedKb = cachedKbHeight > 100 && Math.abs(cachedKbWidth - shellW) < 40;
    const effectiveKbOpen = kbOpen || hasCachedKb;
    const effectiveVisBottom = kbOpen
      ? (visTop + visH)
      : (hasCachedKb ? Math.max(topSafe + 180, shellH - cachedKbHeight) : (visTop + visH));

    // Cross coordinates remain untouched; form (title + text box + icons) shifts down by half the cross diameter
    const fabBottomGap = effectiveKbOpen ? 14 : 28;
    const fabTop = Math.max(topSafe + 120, Math.round(effectiveVisBottom - fabBottomGap - FAB_SIZE));
    const availTop = topSafe;
    const modalBottomY = Math.max(availTop + 100, fabTop - 12 + FORM_DROP_HALF_FAB);
    const availH = Math.max(96, modalBottomY - availTop);
    const maxTaH = activeSession.multiline
      ? Math.max(76, Math.min(Math.floor(availH - 84), TEXTAREA_MAX_CAP_H))
      : null;

    applyModalLayoutMetrics(fabTop, modalBottomY, maxTaH);

    if (kbOpen && isFieldFocused) {
      activeSession.lockedLayout = {
        fromKb: true,
        kbHeight,
        shellW,
        shellH,
        fabTop,
        modalBottomY,
        maxTaH
      };
    } else if (hasCachedKb && !activeSession.lockedLayout) {
      activeSession.lockedLayout = {
        fromKb: true,
        kbHeight: cachedKbHeight,
        shellW,
        shellH,
        fabTop,
        modalBottomY,
        maxTaH
      };
    }

    if (!activeSession.userInteracted) {
      applyInitialCaretAndScroll(field, activeSession.multiline);
    }
  }

  function clearSyncTimers() {
    syncTimers.forEach((t) => clearTimeout(t));
    syncTimers = [];
  }

  function scheduleModalSync() {
    clearSyncTimers();
    syncModalPosition();
    requestAnimationFrame(() => {
      if (activeSession) syncModalPosition();
    });
    [80, 200, 360].forEach((ms) => {
      syncTimers.push(setTimeout(() => {
        if (activeSession) syncModalPosition();
      }, ms));
    });
  }

  function bindViewportSync() {
    if (vvListenerBound) return;
    vvListenerBound = true;
    window.addEventListener('resize', syncModalPosition);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncModalPosition);
      window.visualViewport.addEventListener('scroll', syncModalPosition);
    }
  }

  function unbindViewportSync() {
    if (!vvListenerBound) return;
    vvListenerBound = false;
    window.removeEventListener('resize', syncModalPosition);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', syncModalPosition);
      window.visualViewport.removeEventListener('scroll', syncModalPosition);
    }
  }

  function finishSession(result) {
    if (!activeSession) return;
    const session = activeSession;
    activeSession = null;

    clearSyncTimers();
    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = null;
    if (copyBtn) {
      copyBtn.classList.remove('is-done');
      copyBtn.innerHTML = ICONS.copy || FALLBACK_COPY_ICON;
    }

    unbindViewportSync();
    setBackgroundInert(false);

    const field = session.multiline ? textareaEl : inputEl;
    if (field && document.activeElement === field) {
      try { field.blur(); } catch (_) {}
    }
    if (textareaEl) {
      textareaEl.style.height = '';
    }

    setFabExpanded(false);
    if (fabClusterEl) {
      fabClusterEl.classList.remove('open');
      fabClusterEl.setAttribute('aria-hidden', 'true');
    }
    if (backdropEl) {
      backdropEl.classList.remove('visible');
      backdropEl.setAttribute('aria-hidden', 'true');
    }
    if (modalEl) {
      modalEl.classList.remove('open');
      modalEl.setAttribute('aria-hidden', 'true');
    }

    if (typeof session.resolve === 'function') {
      session.resolve(result);
    }
  }

  function readNormalizedValue() {
    if (!activeSession) return null;
    const field = getActiveField();
    let val = field ? String(field.value || '') : '';
    if (activeSession.trim) val = val.trim();
    if (activeSession.maxLength && val.length > activeSession.maxLength) {
      val = val.slice(0, activeSession.maxLength);
    }
    return val;
  }

  function commitSave() {
    if (!activeSession) return;
    const val = readNormalizedValue();
    if (val === null) return;
    if (!activeSession.allowEmpty && val.length === 0) return;
    finishSession(val);
  }

  function finishColorSession(result) {
    if (!activeColorSession) return;
    const session = activeColorSession;
    activeColorSession = null;

    setBackgroundInert(false);

    if (colorFabClusterEl) {
      colorFabClusterEl.classList.remove('open');
      colorFabClusterEl.setAttribute('aria-hidden', 'true');
    }
    if (colorBackdropEl) {
      colorBackdropEl.classList.remove('visible');
      colorBackdropEl.setAttribute('aria-hidden', 'true');
    }
    if (colorModalEl) {
      colorModalEl.classList.remove('open');
      colorModalEl.setAttribute('aria-hidden', 'true');
    }

    if (typeof session.resolve === 'function') {
      session.resolve(result);
    }
  }

  function finishConfirmSession(confirmed) {
    if (!activeConfirmSession) return;
    const session = activeConfirmSession;
    activeConfirmSession = null;

    if (activePinSession && pinOverlayEl) {
      setBackgroundInert(true, [pinOverlayEl]);
    } else {
      setBackgroundInert(false);
    }

    if (confirmBackdropEl) {
      confirmBackdropEl.classList.remove('visible');
      confirmBackdropEl.setAttribute('aria-hidden', 'true');
    }
    if (confirmModalEl) {
      confirmModalEl.classList.remove('open');
      confirmModalEl.setAttribute('aria-hidden', 'true');
    }

    if (typeof session.resolve === 'function') {
      session.resolve(Boolean(confirmed));
    }
  }

  function finishDurationSession(result) {
    if (!activeDurationSession) return;
    const session = activeDurationSession;
    activeDurationSession = null;

    if (session.snapTimer) clearTimeout(session.snapTimer);
    if (session.rafId) cancelAnimationFrame(session.rafId);

    setBackgroundInert(false);

    if (durationBackdropEl) {
      durationBackdropEl.classList.remove('visible');
      durationBackdropEl.setAttribute('aria-hidden', 'true');
    }
    if (durationModalEl) {
      durationModalEl.classList.remove('open');
      durationModalEl.setAttribute('aria-hidden', 'true');
    }

    if (typeof session.resolve === 'function') {
      session.resolve(result);
    }
  }

  function finishSpectrumSession(result) {
    if (!activeSpectrumSession) return;
    const session = activeSpectrumSession;
    activeSpectrumSession = null;

    if (spectrumHexInput && document.activeElement === spectrumHexInput) {
      try { spectrumHexInput.blur(); } catch (_) {}
    }

    if (spectrumModalEl) {
      spectrumModalEl.classList.remove('open', 'is-swatch-preview');
      spectrumModalEl.setAttribute('aria-hidden', 'true');
    }

    if (session.preserveColorPicker && activeColorSession) {
      setBackgroundInert(true, [colorBackdropEl, colorModalEl, colorFabClusterEl]);
    } else {
      setBackgroundInert(false);
    }

    if (typeof session.resolve === 'function') {
      session.resolve(result);
    }
  }

  function close() {
    if (activeSpectrumSession) {
      finishSpectrumSession(null);
      return;
    }
    if (activeDurationSession) {
      finishDurationSession(null);
      return;
    }
    if (activeConfirmSession) {
      finishConfirmSession(false);
      return;
    }
    if (activeColorSession) {
      finishColorSession(null);
      return;
    }
    if (activeSession) {
      // Static-cross mode applies any edits directly on close; parent screen owns Save/Cancel
      if (!activeSession.confirmSave) {
        const val = readNormalizedValue();
        if (val === null || val === activeSession.initialValue) {
          finishSession(null);
          return;
        }
        if (!activeSession.allowEmpty && val.length === 0) {
          finishSession(null);
          return;
        }
        finishSession(val);
        return;
      }
      finishSession(null);
      return;
    }
    if (activePinSession && activePinSession.allowCancel) {
      finishPinSession(activePinSession.mode === 'unlock' ? false : null);
    }
  }

  function isOpen() {
    return Boolean(activeSession || activeColorSession || activeSpectrumSession || activeConfirmSession || activeDurationSession || activePinSession);
  }

  /* =========================================================================
     FULL-SCREEN PIN LOCK OVERLAY (SETUP & UNLOCK)
     ========================================================================= */
  function renderPinDots(digits, filledCount) {
    if (!pinDotsEl) return;
    if (pinDotsEl.children.length !== digits) {
      pinDotsEl.innerHTML = '';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < digits; i++) {
        const dot = document.createElement('span');
        dot.className = 'pin-dot';
        frag.appendChild(dot);
      }
      pinDotsEl.appendChild(frag);
    }
    const nodes = pinDotsEl.children;
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].classList.toggle('is-filled', i < filledCount);
    }
  }

  function triggerPinShake(errorMsg) {
    if (pinErrorEl) {
      pinErrorEl.textContent = errorMsg || '';
    }
    if (pinDotsEl) {
      pinDotsEl.classList.remove('is-shake');
      void pinDotsEl.offsetWidth;
      pinDotsEl.classList.add('is-shake');
    }
    try {
      if (navigator.vibrate) navigator.vibrate([18, 40, 18]);
    } catch (_) {}
  }

  function finishPinSession(result) {
    if (!activePinSession) return;
    const session = activePinSession;
    activePinSession = null;

    if (session.stepTimer) {
      clearTimeout(session.stepTimer);
      session.stepTimer = null;
    }

    document.documentElement.classList.remove('pin-locked');
    setBackgroundInert(false);

    if (pinOverlayEl) {
      pinOverlayEl.classList.remove('open');
      pinOverlayEl.setAttribute('aria-hidden', 'true');
    }
    if (pinDotsEl) {
      pinDotsEl.classList.remove('is-shake');
    }
    if (pinErrorEl) {
      pinErrorEl.textContent = '';
    }
    if (pinCancelBtn) {
      pinCancelBtn.style.visibility = '';
      pinCancelBtn.style.pointerEvents = '';
    }

    if (typeof session.resolve === 'function') {
      session.resolve(result);
    }
  }

  function handlePinDigitInput(digit) {
    if (!activePinSession || activeConfirmSession || activePinSession.busy) return;
    const s = activePinSession;
    if (s.buffer.length >= s.digits) return;

    s.buffer += String(digit);
    if (pinErrorEl && pinErrorEl.textContent) {
      pinErrorEl.textContent = '';
    }
    renderPinDots(s.digits, s.buffer.length);

    try {
      if (navigator.vibrate) navigator.vibrate(6);
    } catch (_) {}

    if (s.buffer.length < s.digits) return;

    s.busy = true;
    const entered = s.buffer;

    if (s.mode === 'setup') {
      if (s.step === 'enter') {
        s.firstPin = entered;
        s.step = 'confirm';
        s.stepTimer = setTimeout(() => {
          if (activePinSession !== s) return;
          s.stepTimer = null;
          s.buffer = '';
          s.busy = false;
          if (pinPromptEl) pinPromptEl.textContent = 'Re-enter PIN code';
          renderPinDots(s.digits, 0);
        }, 120);
        return;
      }

      if (entered !== s.firstPin) {
        s.stepTimer = setTimeout(() => {
          if (activePinSession !== s) return;
          s.stepTimer = null;
          s.firstPin = '';
          s.step = 'enter';
          s.buffer = '';
          s.busy = false;
          if (pinPromptEl) pinPromptEl.textContent = `Enter ${s.digits}-digit PIN code`;
          renderPinDots(s.digits, 0);
          triggerPinShake('PINs do not match. Try again.');
        }, 120);
        return;
      }

      s.stepTimer = setTimeout(async () => {
        if (activePinSession !== s) return;
        s.stepTimer = null;
        const confirmed = await openConfirm({
          title: 'Enable PIN Lock',
          message: 'Require this PIN when opening the app?',
          confirmLabel: 'Yes',
          cancelLabel: 'No',
          danger: false
        });
        if (activePinSession !== s) return;
        if (confirmed) {
          finishPinSession(s.firstPin);
        } else {
          finishPinSession(null);
        }
      }, 120);
      return;
    }

    // Unlock mode
    s.stepTimer = setTimeout(async () => {
      if (activePinSession !== s) return;
      s.stepTimer = null;
      let hashed = '';
      try {
        hashed = typeof hashPinCode === 'function' ? await hashPinCode(entered) : '';
      } catch (_) {}
      if (activePinSession !== s) return;

      if (hashed && hashed === s.expectedHash) {
        finishPinSession(true);
      } else {
        s.buffer = '';
        s.busy = false;
        renderPinDots(s.digits, 0);
        triggerPinShake('Incorrect PIN. Try again.');
      }
    }, 100);
  }

  function handlePinBackspace() {
    if (!activePinSession || activeConfirmSession || activePinSession.busy) return;
    const s = activePinSession;
    if (!s.buffer.length) return;
    s.buffer = s.buffer.slice(0, -1);
    renderPinDots(s.digits, s.buffer.length);
  }

  function openPinOverlaySession(cfgSession) {
    if (!pinOverlayEl || !pinPromptEl || !pinDotsEl) {
      return Promise.resolve(cfgSession.mode === 'unlock' ? false : null);
    }

    if (activeSpectrumSession) finishSpectrumSession(null);
    if (activeDurationSession) finishDurationSession(null);
    if (activeConfirmSession) finishConfirmSession(false);
    if (activeColorSession) finishColorSession(null);
    if (activeSession) finishSession(null);
    if (activePinSession) {
      finishPinSession(activePinSession.mode === 'unlock' ? false : null);
    }
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try { document.activeElement.blur(); } catch (_) {}
    }

    const digits = cfgSession.digits === 6 ? 6 : 4;
    const allowCancel = Boolean(cfgSession.allowCancel);

    pinPromptEl.textContent = cfgSession.prompt || `Enter ${digits}-digit PIN code`;
    if (pinErrorEl) pinErrorEl.textContent = '';
    pinDotsEl.classList.remove('is-shake');
    renderPinDots(digits, 0);

    if (pinCancelBtn) {
      pinCancelBtn.style.visibility = allowCancel ? '' : 'hidden';
      pinCancelBtn.style.pointerEvents = allowCancel ? '' : 'none';
    }

    return new Promise((resolve) => {
      activePinSession = {
        mode: cfgSession.mode,
        digits,
        allowCancel,
        expectedHash: cfgSession.expectedHash || '',
        step: 'enter',
        firstPin: '',
        buffer: '',
        busy: false,
        stepTimer: null,
        resolve
      };

      setBackgroundInert(true, [pinOverlayEl]);
      pinOverlayEl.classList.add('open');
      pinOverlayEl.setAttribute('aria-hidden', 'false');
    });
  }

  function openPinSetup(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const digits = Number(o.digits) === 6 ? 6 : 4;
    return openPinOverlaySession({
      mode: 'setup',
      digits,
      allowCancel: true,
      prompt: `Enter ${digits}-digit PIN code`
    });
  }

  function openPinUnlock(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const digits = Number(o.digits) === 6 ? 6 : 4;
    const expectedHash = typeof o.expectedHash === 'string' ? o.expectedHash.trim().toLowerCase() : '';
    const allowCancel = o.allowCancel !== undefined ? Boolean(o.allowCancel) : false;
    const prompt = typeof o.prompt === 'string' && o.prompt.trim() ? o.prompt.trim() : 'Enter PIN code';
    return openPinOverlaySession({
      mode: 'unlock',
      digits,
      allowCancel,
      expectedHash,
      prompt
    });
  }

  function openConfirm(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!confirmModalEl || !confirmBackdropEl) {
      return Promise.resolve(false);
    }

    if (activeSpectrumSession) finishSpectrumSession(null);
    if (activeDurationSession) {
      finishDurationSession(null);
    }
    if (activeSession) {
      finishSession(null);
    }
    if (activeColorSession) {
      finishColorSession(null);
    }
    if (activeConfirmSession) {
      finishConfirmSession(false);
    }
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }

    const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'Confirm';
    const message = typeof o.message === 'string' ? o.message.trim() : '';
    const confirmLabel = typeof o.confirmLabel === 'string' && o.confirmLabel.trim() ? o.confirmLabel.trim() : 'Delete';
    const cancelLabel = typeof o.cancelLabel === 'string' && o.cancelLabel.trim() ? o.cancelLabel.trim() : 'Cancel';
    const danger = o.danger !== undefined ? Boolean(o.danger) : true;

    if (confirmTitleEl) confirmTitleEl.textContent = title;
    if (confirmMessageEl) {
      confirmMessageEl.textContent = message;
      confirmMessageEl.hidden = !message;
    }
    if (confirmCancelBtn) confirmCancelBtn.textContent = cancelLabel;
    if (confirmConfirmBtn) {
      confirmConfirmBtn.textContent = confirmLabel;
      confirmConfirmBtn.classList.toggle('is-danger', danger);
      confirmConfirmBtn.classList.toggle('is-primary', !danger);
    }

    return new Promise((resolve) => {
      activeConfirmSession = { resolve };

      setBackgroundInert(true, [confirmBackdropEl, confirmModalEl]);
      confirmBackdropEl.classList.add('visible');
      confirmBackdropEl.setAttribute('aria-hidden', 'false');
      confirmModalEl.classList.add('open');
      confirmModalEl.setAttribute('aria-hidden', 'false');
    });
  }

  function openColorPicker(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!colorModalEl || !colorBackdropEl || !colorGridEl) {
      return Promise.resolve(null);
    }

    if (activeSpectrumSession) finishSpectrumSession(null);
    if (activeDurationSession) {
      finishDurationSession(null);
    }
    if (activeConfirmSession) {
      finishConfirmSession(false);
    }
    if (activeSession) {
      finishSession(null);
    }
    if (activeColorSession) {
      finishColorSession(null);
    }
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }

    const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'Chat Color';
    const baseColors = Array.isArray(o.colors) && o.colors.length > 0 ? o.colors : CHAT_COLOR_PALETTE;
    const disableExtra = o.showExtra === false || o.extraColors === null;
    const extraColors = disableExtra
      ? []
      : (Array.isArray(o.extraColors) ? o.extraColors : CHAT_COLOR_GRAYSCALE_PALETTE);
    const showCustom = o.showCustom !== false;
    const hasInitial = o.value !== undefined;
    const normalizedCurrent = hasInitial
      ? (typeof o.value === 'string' ? o.value.trim().toLowerCase() : '')
      : null;

    if (colorTitleEl) colorTitleEl.textContent = title;

    const renderSwatchGrid = (gridEl, list, isMini) => {
      if (!gridEl) return;
      gridEl.innerHTML = '';
      const frag = document.createDocumentFragment();
      list.forEach((item) => {
        const entry = typeof item === 'string'
          ? { value: item, label: item || 'Default', isDefault: !item }
          : (item || { value: '', label: 'Default', isDefault: true });
        const val = typeof entry.value === 'string' ? entry.value.trim() : '';
        const swatchColor = typeof entry.swatchColor === 'string' && entry.swatchColor.trim() ? entry.swatchColor.trim() : '';
        const isDef = !isMini && Boolean(entry.isDefault || !val);
        const isSelected =
          normalizedCurrent !== null &&
          (
            (val && val.toLowerCase() === normalizedCurrent) ||
            (isDef && normalizedCurrent === '')
          );

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'ios-color-swatch' +
          (isMini ? ' is-mini' : '') +
          (isDef ? ' is-default' : '') +
          (isSelected ? ' is-selected' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(isSelected));
        btn.setAttribute('aria-label', entry.label || (isDef ? 'Reset to Default' : val));
        btn.dataset.colorValue = val;
        if (swatchColor) {
          btn.style.backgroundColor = swatchColor;
        } else if (!isDef && val) {
          btn.style.backgroundColor = val;
        }
        if (isDef) {
          btn.innerHTML = FALLBACK_NO_FILL_ICON;
          const svg = btn.querySelector('svg');
          if (svg) {
            svg.style.width = '18px';
            svg.style.height = '18px';
            svg.style.strokeWidth = '1.9';
            svg.style.stroke = isSelected ? '#ffffff' : 'rgba(241, 243, 246, 0.58)';
          }
        } else if (isSelected) {
          btn.innerHTML = ICONS.check || FALLBACK_CHECK_ICON;
          if (isColorDark(val)) {
            const svg = btn.querySelector('svg');
            if (svg) svg.style.stroke = '#d6d9e0';
          }
        }
        frag.appendChild(btn);
      });
      gridEl.appendChild(frag);
    };

    const renderCustomRow = () => {
      if (!colorCustomGridEl) return;
      if (colorCustomCardEl) colorCustomCardEl.hidden = !showCustom;
      if (!showCustom) {
        colorCustomGridEl.innerHTML = '';
        return;
      }

      const selIdx = activeColorSession ? activeColorSession.selectedCustomIdx : -1;
      const slots = customColorsState.slots;
      const hasAnyFilled = slots.some(Boolean);
      const selectedColor = selIdx >= 0 && selIdx < CUSTOM_COLOR_SLOT_COUNT ? slots[selIdx] : '';

      colorCustomGridEl.innerHTML = '';
      const frag = document.createDocumentFragment();

      for (let i = 0; i < CUSTOM_COLOR_SLOT_COUNT; i++) {
        const hex = slots[i] || '';
        const isSel = i === selIdx;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'ios-color-swatch is-mini' +
          (hex ? '' : ' is-custom-empty') +
          (isSel ? ' is-selected' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(isSel));
        btn.setAttribute('aria-label', hex ? `Custom color ${i + 1}: ${hex}` : `Empty custom slot ${i + 1}`);
        btn.dataset.customIndex = String(i);
        if (hex) {
          btn.style.backgroundColor = hex;
        }
        frag.appendChild(btn);
      }

      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ios-color-custom-action is-apply';
      applyBtn.dataset.customAction = 'apply';
      applyBtn.setAttribute('aria-label', 'Apply selected custom color');
      applyBtn.title = 'Apply custom color';
      applyBtn.disabled = !selectedColor;
      applyBtn.innerHTML = ICONS.check || FALLBACK_CHECK_ICON;
      frag.appendChild(applyBtn);

      const clearCustomBtn = document.createElement('button');
      clearCustomBtn.type = 'button';
      clearCustomBtn.className = 'ios-color-custom-action is-clear';
      clearCustomBtn.dataset.customAction = 'clear';
      clearCustomBtn.setAttribute('aria-label', 'Clear all custom colors');
      clearCustomBtn.title = 'Clear custom colors';
      clearCustomBtn.disabled = !hasAnyFilled;
      clearCustomBtn.innerHTML = FALLBACK_CLOSE_X_ICON;
      frag.appendChild(clearCustomBtn);

      colorCustomGridEl.appendChild(frag);
    };

    const renderGrids = () => {
      renderSwatchGrid(colorGridEl, baseColors, false);
      if (colorExtraGridEl) {
        const extraCard = colorExtraGridEl.closest('.ios-color-modal-card');
        if (extraColors.length > 0) {
          if (extraCard) extraCard.hidden = false;
          renderSwatchGrid(colorExtraGridEl, extraColors, true);
        } else {
          colorExtraGridEl.innerHTML = '';
          if (extraCard) extraCard.hidden = true;
        }
      }
      renderCustomRow();
    };

    const showSpectrum = o.showSpectrum !== false && o.showTools !== false;
    const showEyedropper = o.showEyedropper !== false && o.showTools !== false;
    const showHide = o.showHide !== false && o.showTools !== false;
    const allHidden = o.hiddenState === 'all' || o.allHidden === true;

    if (colorToolsEl) {
      colorToolsEl.hidden = !showSpectrum && !showEyedropper && !showHide;
    }
    if (colorSpectrumBtn) {
      colorSpectrumBtn.hidden = !showSpectrum;
      colorSpectrumBtn.innerHTML = FALLBACK_SPECTRUM_ICON;
    }
    if (colorEyedropperBtn) {
      colorEyedropperBtn.hidden = !showEyedropper;
      colorEyedropperBtn.innerHTML = ICONS.eyedropper || FALLBACK_EYEDROPPER_ICON;
    }
    if (colorHideBtn) {
      colorHideBtn.hidden = !showHide;
      colorHideBtn.innerHTML = allHidden
        ? (ICONS.eye || FALLBACK_EYE_ICON)
        : (ICONS.eyeOff || FALLBACK_EYE_OFF_ICON);
      colorHideBtn.classList.toggle('is-active', allHidden);
      colorHideBtn.setAttribute('aria-pressed', String(allHidden));
      colorHideBtn.setAttribute('aria-label', allHidden ? 'Show selected' : 'Hide selected');
      colorHideBtn.setAttribute('title', allHidden ? 'Show' : 'Hide');
    }

    return new Promise((resolve) => {
      activeColorSession = {
        resolve,
        allHidden,
        baseColors,
        extraColors,
        normalizedCurrent,
        selectedCustomIdx: -1,
        renderGrids,
        renderCustomRow
      };

      renderGrids();

      setBackgroundInert(true, [colorBackdropEl, colorModalEl, colorFabClusterEl]);
      colorBackdropEl.classList.add('visible');
      colorBackdropEl.setAttribute('aria-hidden', 'false');
      colorModalEl.classList.add('open');
      colorModalEl.setAttribute('aria-hidden', 'false');
      if (colorFabClusterEl) {
        colorFabClusterEl.classList.add('open');
        colorFabClusterEl.setAttribute('aria-hidden', 'false');
      }
    });
  }

  /* =========================================================================
     FULL-SCREEN SPECTRUM COLOR PICKER (HSV SV-PAD + HUE SLIDER + HEX INPUT)
     ========================================================================= */
  function normalizeSpectrumHex(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s) return '';
    const m6 = s.match(/^#?([0-9a-f]{6})$/i);
    if (m6) return '#' + m6[1].toUpperCase();
    const m3 = s.match(/^#?([0-9a-f]{3})$/i);
    if (m3) {
      const h = m3[1].toUpperCase();
      return '#' + h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return '';
  }

  function hexToRgbObj(hex) {
    const clean = normalizeSpectrumHex(hex) || SPECTRUM_DEFAULT_COLOR;
    return {
      r: parseInt(clean.slice(1, 3), 16),
      g: parseInt(clean.slice(3, 5), 16),
      b: parseInt(clean.slice(5, 7), 16)
    };
  }

  function rgbToHexStr(r, g, b) {
    const toH = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
    return `#${toH(r)}${toH(g)}${toH(b)}`;
  }

  function rgbToHsv(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const v = max;
    const s = max > 1e-6 ? (d / max) : 0;
    let h = 0;
    if (d > 1e-6) {
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
      else if (max === gn) h = ((bn - rn) / d + 2) * 60;
      else h = ((rn - gn) / d + 4) * 60;
    }
    return { h: (h + 360) % 360, s, v };
  }

  function hsvToRgb(h, s, v) {
    const hh = ((h % 360) + 360) % 360;
    const ss = Math.max(0, Math.min(1, s));
    const vv = Math.max(0, Math.min(1, v));
    const c = vv * ss;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = vv - c;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (hh < 60) { r1 = c; g1 = x; }
    else if (hh < 120) { r1 = x; g1 = c; }
    else if (hh < 180) { g1 = c; b1 = x; }
    else if (hh < 240) { g1 = x; b1 = c; }
    else if (hh < 300) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }
    return {
      r: Math.round((r1 + m) * 255),
      g: Math.round((g1 + m) * 255),
      b: Math.round((b1 + m) * 255)
    };
  }

  function syncSpectrumUi(skipHexInputUpdate) {
    if (!activeSpectrumSession || !spectrumModalEl) return;
    const st = activeSpectrumSession;
    const rgb = hsvToRgb(st.h, st.s, st.v);
    const hex = rgbToHexStr(rgb.r, rgb.g, rgb.b);
    st.hex = hex;

    const pureHueCss = `hsl(${Math.round(st.h)}, 100%, 50%)`;
    spectrumModalEl.style.setProperty('--spec-color', hex);
    spectrumModalEl.style.setProperty('--spec-halo', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.44)`);

    if (spectrumSvPad) {
      spectrumSvPad.style.backgroundColor = pureHueCss;
    }
    if (spectrumSvThumb) {
      spectrumSvThumb.style.left = `${(st.s * 100).toFixed(2)}%`;
      spectrumSvThumb.style.top = `${((1 - st.v) * 100).toFixed(2)}%`;
    }
    if (spectrumHueThumb) {
      spectrumHueThumb.style.left = `${((st.h / 360) * 100).toFixed(2)}%`;
      spectrumHueThumb.style.backgroundColor = pureHueCss;
    }
    if (spectrumHueBar) {
      spectrumHueBar.setAttribute('aria-valuenow', String(Math.round(st.h)));
    }
    if (spectrumHexInput && !skipHexInputUpdate && document.activeElement !== spectrumHexInput) {
      spectrumHexInput.value = hex;
    }
    if (spectrumResetBtn) {
      spectrumResetBtn.disabled = hex === st.defaultHex;
    }
    if (spectrumSwatchesRow) {
      const nodes = spectrumSwatchesRow.children;
      for (let i = 0; i < nodes.length; i++) {
        const swHex = nodes[i].dataset.specSwatch || '';
        const isSel = swHex === hex;
        nodes[i].classList.toggle('is-selected', isSel);
        nodes[i].setAttribute('aria-selected', String(isSel));
      }
    }
  }

  function applySpectrumHex(rawHex, skipHexInputUpdate) {
    if (!activeSpectrumSession) return false;
    const norm = normalizeSpectrumHex(rawHex);
    if (!norm) return false;
    const rgb = hexToRgbObj(norm);
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    if (hsv.s > 0.005) activeSpectrumSession.h = hsv.h;
    activeSpectrumSession.s = hsv.s;
    activeSpectrumSession.v = hsv.v;
    syncSpectrumUi(Boolean(skipHexInputUpdate));
    return true;
  }

  function updateSpectrumFromSvPoint(clientX, clientY) {
    if (!activeSpectrumSession || !spectrumSvPad) return;
    const rect = spectrumSvPad.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    activeSpectrumSession.s = s;
    activeSpectrumSession.v = v;
    syncSpectrumUi(false);
  }

  function updateSpectrumFromHuePoint(clientX) {
    if (!activeSpectrumSession || !spectrumHueBar) return;
    const rect = spectrumHueBar.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    activeSpectrumSession.h = frac >= 1 ? 359.5 : frac * 360;
    syncSpectrumUi(false);
  }

  function openSpectrumColorPicker(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!spectrumModalEl || !spectrumSvPad || !spectrumHueBar) {
      return Promise.resolve(null);
    }

    const preserveColorPicker = Boolean(o.preserveColorPicker);
    const previewMode = o.previewMode === 'swatch' ? 'swatch' : 'ring';

    if (activeDurationSession) finishDurationSession(null);
    if (activeConfirmSession) finishConfirmSession(false);
    if (!preserveColorPicker && activeColorSession) finishColorSession(null);
    if (activeSession) finishSession(null);
    if (activeSpectrumSession) finishSpectrumSession(null);
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      try { document.activeElement.blur(); } catch (_) {}
    }

    const title = typeof o.title === 'string' && o.title.trim()
      ? o.title.trim()
      : (previewMode === 'swatch' ? 'Pick Color' : 'Hands-Free Ring');
    const defaultHex = normalizeSpectrumHex(o.defaultValue) || (previewMode === 'swatch' ? SPECTRUM_CHAT_DEFAULT_COLOR : SPECTRUM_DEFAULT_COLOR);
    const initialHex = normalizeSpectrumHex(o.value) || defaultHex;
    const swatches = Array.isArray(o.quickSwatches) && o.quickSwatches.length > 0
      ? o.quickSwatches.map(normalizeSpectrumHex).filter(Boolean)
      : (previewMode === 'swatch' ? SPECTRUM_CHAT_QUICK_SWATCHES : SPECTRUM_QUICK_SWATCHES);

    if (spectrumTitleEl) spectrumTitleEl.textContent = title;
    spectrumModalEl.classList.toggle('is-swatch-preview', previewMode === 'swatch');

    if (spectrumSwatchesRow) {
      spectrumSwatchesRow.innerHTML = '';
      const frag = document.createDocumentFragment();
      swatches.forEach((hex) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'spectrum-quick-swatch';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-label', hex);
        btn.dataset.specSwatch = hex;
        btn.style.backgroundColor = hex;
        frag.appendChild(btn);
      });
      spectrumSwatchesRow.appendChild(frag);
    }

    const initRgb = hexToRgbObj(initialHex);
    const initHsv = rgbToHsv(initRgb.r, initRgb.g, initRgb.b);

    return new Promise((resolve) => {
      activeSpectrumSession = {
        h: initHsv.s > 0.005 ? initHsv.h : 196,
        s: initHsv.s,
        v: initHsv.v,
        hex: initialHex,
        defaultHex,
        preserveColorPicker,
        resolve
      };

      if (spectrumHexInput) spectrumHexInput.value = initialHex;
      syncSpectrumUi(false);

      setBackgroundInert(true, [spectrumModalEl]);
      spectrumModalEl.classList.add('open');
      spectrumModalEl.setAttribute('aria-hidden', 'false');
    });
  }

  if (spectrumSvPad) {
    let svPtrId = null;
    spectrumSvPad.addEventListener('pointerdown', (e) => {
      if (!activeSpectrumSession) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (spectrumHexInput && document.activeElement === spectrumHexInput) {
        try { spectrumHexInput.blur(); } catch (_) {}
      }
      svPtrId = e.pointerId;
      try { spectrumSvPad.setPointerCapture(e.pointerId); } catch (_) {}
      updateSpectrumFromSvPoint(e.clientX, e.clientY);
    });
    spectrumSvPad.addEventListener('pointermove', (e) => {
      if (svPtrId === null || e.pointerId !== svPtrId || !activeSpectrumSession) return;
      e.preventDefault();
      updateSpectrumFromSvPoint(e.clientX, e.clientY);
    });
    const endSvDrag = (e) => {
      if (svPtrId === null || (e && e.pointerId !== svPtrId)) return;
      try { spectrumSvPad.releasePointerCapture(svPtrId); } catch (_) {}
      svPtrId = null;
    };
    spectrumSvPad.addEventListener('pointerup', endSvDrag);
    spectrumSvPad.addEventListener('pointercancel', endSvDrag);
  }

  if (spectrumHueBar) {
    let huePtrId = null;
    spectrumHueBar.addEventListener('pointerdown', (e) => {
      if (!activeSpectrumSession) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      if (spectrumHexInput && document.activeElement === spectrumHexInput) {
        try { spectrumHexInput.blur(); } catch (_) {}
      }
      huePtrId = e.pointerId;
      try { spectrumHueBar.setPointerCapture(e.pointerId); } catch (_) {}
      updateSpectrumFromHuePoint(e.clientX);
    });
    spectrumHueBar.addEventListener('pointermove', (e) => {
      if (huePtrId === null || e.pointerId !== huePtrId || !activeSpectrumSession) return;
      e.preventDefault();
      updateSpectrumFromHuePoint(e.clientX);
    });
    const endHueDrag = (e) => {
      if (huePtrId === null || (e && e.pointerId !== huePtrId)) return;
      try { spectrumHueBar.releasePointerCapture(huePtrId); } catch (_) {}
      huePtrId = null;
    };
    spectrumHueBar.addEventListener('pointerup', endHueDrag);
    spectrumHueBar.addEventListener('pointercancel', endHueDrag);
  }

  if (spectrumHexInput) {
    spectrumHexInput.addEventListener('input', () => {
      if (!activeSpectrumSession) return;
      let cleaned = spectrumHexInput.value.toUpperCase().replace(/[^0-9A-F#]/g, '');
      if (cleaned && !cleaned.startsWith('#')) cleaned = '#' + cleaned.replace(/#/g, '');
      else cleaned = cleaned.replace(/(?!^)#/g, '');
      cleaned = cleaned.slice(0, 7);
      if (spectrumHexInput.value !== cleaned) spectrumHexInput.value = cleaned;
      if (cleaned.length === 7) {
        applySpectrumHex(cleaned, true);
      }
    });
    spectrumHexInput.addEventListener('blur', () => {
      if (!activeSpectrumSession) return;
      if (!applySpectrumHex(spectrumHexInput.value, false)) {
        spectrumHexInput.value = activeSpectrumSession.hex;
      }
    });
    spectrumHexInput.addEventListener('keydown', (e) => {
      if (!activeSpectrumSession) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!applySpectrumHex(spectrumHexInput.value, false)) {
          spectrumHexInput.value = activeSpectrumSession.hex;
        }
        try { spectrumHexInput.blur(); } catch (_) {}
      }
    });
  }

  if (spectrumResetBtn) {
    spectrumResetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!activeSpectrumSession) return;
      applySpectrumHex(activeSpectrumSession.defaultHex, false);
    });
  }

  if (spectrumSwatchesRow) {
    spectrumSwatchesRow.addEventListener('click', (e) => {
      if (!activeSpectrumSession) return;
      const btn = e.target && e.target.closest ? e.target.closest('.spectrum-quick-swatch') : null;
      if (!btn || !spectrumSwatchesRow.contains(btn)) return;
      e.stopPropagation();
      applySpectrumHex(btn.dataset.specSwatch || '', false);
    });
  }

  if (spectrumCancelBtn) {
    spectrumCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      finishSpectrumSession(null);
    });
  }

  if (spectrumDoneBtn) {
    spectrumDoneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!activeSpectrumSession) return;
      if (spectrumHexInput && document.activeElement === spectrumHexInput) {
        applySpectrumHex(spectrumHexInput.value, false);
      }
      finishSpectrumSession(activeSpectrumSession.hex);
    });
  }

  const WHEEL_ITEM_H_FALLBACK = 42;
  let durationWheelsBuiltMaxDays = -1;

  function getWheelItemHeight(colEl) {
    if (!colEl) return WHEEL_ITEM_H_FALLBACK;
    const first = colEl.querySelector('.ios-wheel-item');
    if (first && first.offsetHeight > 0) return first.offsetHeight;
    return WHEEL_ITEM_H_FALLBACK;
  }

  function populateWheelColumn(colEl, minVal, maxVal) {
    if (!colEl) return;
    colEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (let v = minVal; v <= maxVal; v++) {
      const item = document.createElement('div');
      item.className = 'ios-wheel-item';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', 'false');
      item.dataset.val = String(v);
      item.textContent = String(v);
      frag.appendChild(item);
    }
    colEl.appendChild(frag);
  }

  function ensureDurationWheelsBuilt(maxDays) {
    if (durationWheelsBuiltMaxDays === maxDays) return;
    durationWheelsBuiltMaxDays = maxDays;
    populateWheelColumn(durationWheelDays, 0, maxDays);
    populateWheelColumn(durationWheelHours, 0, 23);
    populateWheelColumn(durationWheelMinutes, 0, 59);
  }

  function readWheelIndex(colEl, maxVal) {
    if (!colEl) return 0;
    const h = getWheelItemHeight(colEl);
    const idx = Math.round(colEl.scrollTop / h);
    return Math.max(0, Math.min(maxVal, idx));
  }

  function setWheelValue(colEl, val, smooth) {
    if (!colEl) return;
    const h = getWheelItemHeight(colEl);
    const targetTop = Math.max(0, val * h);
    if (smooth && typeof colEl.scrollTo === 'function') {
      try {
        colEl.scrollTo({ top: targetTop, behavior: 'smooth' });
      } catch (_) {
        colEl.scrollTop = targetTop;
      }
    } else {
      colEl.scrollTop = targetTop;
    }
  }

  function highlightWheelSelection(colEl, selectedVal) {
    if (!colEl) return;
    const items = colEl.children;
    for (let i = 0; i < items.length; i++) {
      const isSel = i === selectedVal;
      items[i].classList.toggle('is-selected', isSel);
      items[i].setAttribute('aria-selected', String(isSel));
    }
  }

  function formatDurationSummary(days, hours, minutes) {
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    parts.push(`${minutes}m`);
    return parts.join(' ');
  }

  function syncDurationWheelsState(enforceMinSnap) {
    if (!activeDurationSession) return;
    const s = activeDurationSession;
    const d = readWheelIndex(durationWheelDays, s.maxDays);
    const h = readWheelIndex(durationWheelHours, 23);
    let m = readWheelIndex(durationWheelMinutes, 59);

    const changed = d !== s.days || h !== s.hours || m !== s.minutes;
    if (changed && s.initialized && navigator.vibrate) {
      try { navigator.vibrate(5); } catch (_) {}
    }

    const total = d * 1440 + h * 60 + m;
    if (enforceMinSnap && total < s.minMinutes) {
      m = Math.min(59, s.minMinutes);
      setWheelValue(durationWheelMinutes, m, true);
    }

    s.days = d;
    s.hours = h;
    s.minutes = m;

    highlightWheelSelection(durationWheelDays, d);
    highlightWheelSelection(durationWheelHours, h);
    highlightWheelSelection(durationWheelMinutes, m);

    if (durationHintEl) {
      const effTotal = d * 1440 + h * 60 + m;
      if (effTotal < s.minMinutes) {
        durationHintEl.textContent = `Min interval: ${s.minMinutes}m`;
      } else {
        durationHintEl.textContent = `Every ${formatDurationSummary(d, h, m)}`;
      }
    }
  }

  function openDurationPicker(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!durationModalEl || !durationBackdropEl || !durationWheelDays || !durationWheelHours || !durationWheelMinutes) {
      return Promise.resolve(null);
    }

    if (activeConfirmSession) finishConfirmSession(false);
    if (activeColorSession) finishColorSession(null);
    if (activeSession) finishSession(null);
    if (activeSpectrumSession) finishSpectrumSession(null);
    if (activeDurationSession) finishDurationSession(null);
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }

    const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'Backup Interval';
    const maxDays = Number.isFinite(Number(o.maxDays)) ? Math.max(1, Math.min(30, Math.floor(Number(o.maxDays)))) : 14;
    const minMinutes = Number.isFinite(Number(o.minMinutes)) ? Math.max(1, Math.min(59, Math.floor(Number(o.minMinutes)))) : 5;
    const maxTotal = maxDays * 1440 + 23 * 60 + 59;
    const rawVal = Number(o.value);
    const clampedTotal = Number.isFinite(rawVal)
      ? Math.max(minMinutes, Math.min(maxTotal, Math.round(rawVal)))
      : 1440;

    const initDays = Math.floor(clampedTotal / 1440);
    const initHours = Math.floor((clampedTotal % 1440) / 60);
    const initMinutes = clampedTotal % 60;

    if (durationTitleEl) durationTitleEl.textContent = title;
    if (durationCancelBtn) durationCancelBtn.textContent = (typeof o.cancelLabel === 'string' && o.cancelLabel.trim()) ? o.cancelLabel.trim() : 'Cancel';
    if (durationSaveBtn) durationSaveBtn.textContent = (typeof o.saveLabel === 'string' && o.saveLabel.trim()) ? o.saveLabel.trim() : 'Done';

    ensureDurationWheelsBuilt(maxDays);

    return new Promise((resolve) => {
      activeDurationSession = {
        days: initDays,
        hours: initHours,
        minutes: initMinutes,
        minMinutes,
        maxDays,
        maxTotal,
        initialized: false,
        rafId: null,
        snapTimer: null,
        resolve
      };

      setBackgroundInert(true, [durationBackdropEl, durationModalEl]);
      durationBackdropEl.classList.add('visible');
      durationBackdropEl.setAttribute('aria-hidden', 'false');
      durationModalEl.classList.add('open');
      durationModalEl.setAttribute('aria-hidden', 'false');

      // Apply initial scroll positions after layout is visible
      setWheelValue(durationWheelDays, initDays, false);
      setWheelValue(durationWheelHours, initHours, false);
      setWheelValue(durationWheelMinutes, initMinutes, false);
      syncDurationWheelsState(false);

      requestAnimationFrame(() => {
        if (!activeDurationSession) return;
        setWheelValue(durationWheelDays, initDays, false);
        setWheelValue(durationWheelHours, initHours, false);
        setWheelValue(durationWheelMinutes, initMinutes, false);
        syncDurationWheelsState(false);
        activeDurationSession.initialized = true;
      });
    });
  }

  function openTextEditor(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!modalEl || !backdropEl || !inputEl || !textareaEl) {
      return Promise.resolve(null);
    }

    if (activeSpectrumSession) finishSpectrumSession(null);
    if (activeDurationSession) {
      finishDurationSession(null);
    }
    if (activeConfirmSession) {
      finishConfirmSession(false);
    }
    if (activeColorSession) {
      finishColorSession(null);
    }
    if (activeSession) {
      finishSession(null);
    }
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }

    const fieldType = typeof o.fieldType === 'string' && o.fieldType.trim() ? o.fieldType.trim() : 'default';
    const multiline = o.multiline !== undefined ? Boolean(o.multiline) : MULTILINE_FIELD_TYPES.has(fieldType);
    const confirmSave = o.confirmSave !== undefined
      ? Boolean(o.confirmSave)
      : (CONFIRM_SAVE_FIELD_TYPES.has(fieldType) || !multiline);
    const confirmWhenValid = Boolean(o.confirmWhenValid);
    const maxLength = typeof o.maxLength === 'number' && Number.isFinite(o.maxLength) && o.maxLength > 0
      ? Math.floor(o.maxLength)
      : null;
    const trim = o.trim !== undefined ? Boolean(o.trim) : !multiline;
    const allowEmpty = o.allowEmpty !== undefined ? Boolean(o.allowEmpty) : multiline;
    const title = resolveTitle(o);
    const rawInitial = o.value !== undefined && o.value !== null ? String(o.value) : '';
    const initialValue = maxLength ? rawInitial.slice(0, maxLength) : rawInitial;
    const placeholder = typeof o.placeholder === 'string' ? o.placeholder : (multiline ? 'Enter text...' : 'Name');
    const saveLabel = typeof o.saveLabel === 'string' && o.saveLabel.trim() ? o.saveLabel.trim() : 'Save';
    const enterKeyHint = typeof o.enterKeyHint === 'string' && o.enterKeyHint.trim() ? o.enterKeyHint.trim() : 'done';

    if (titleEl) titleEl.textContent = title;
    if (saveBtn) {
      const lbl = saveBtn.querySelector('.fab-sat-label');
      if (lbl) lbl.textContent = saveLabel;
      else saveBtn.textContent = saveLabel;
      saveBtn.setAttribute('aria-label', saveLabel);
    }
    if (fabClusterEl) {
      fabClusterEl.dataset.fabDir = confirmSave ? 'horizontal-right' : 'static';
    }

    modalEl.classList.toggle('is-multiline', multiline);
    inputEl.hidden = multiline;
    textareaEl.hidden = !multiline;

    const activeField = multiline ? textareaEl : inputEl;
    const inactiveField = multiline ? inputEl : textareaEl;
    inactiveField.value = '';

    activeField.placeholder = placeholder;
    if (maxLength) activeField.setAttribute('maxlength', String(maxLength));
    else activeField.removeAttribute('maxlength');

    if (!multiline) {
      if (typeof o.inputMode === 'string' && o.inputMode) {
        activeField.setAttribute('inputmode', o.inputMode);
      } else {
        activeField.removeAttribute('inputmode');
      }
      activeField.setAttribute('enterkeyhint', enterKeyHint);
    }

    activeField.value = initialValue;

    return new Promise((resolve) => {
      activeSession = {
        fieldType,
        title,
        multiline,
        confirmSave,
        confirmWhenValid,
        maxLength,
        trim,
        allowEmpty,
        initialValue,
        userInteracted: false,
        maxTaH: null,
        lockedLayout: null,
        resolve
      };

      setBackgroundInert(true);
      setFabExpanded(false);
      backdropEl.classList.add('visible');
      backdropEl.setAttribute('aria-hidden', 'false');
      modalEl.classList.add('open');
      modalEl.setAttribute('aria-hidden', 'false');
      if (fabClusterEl) {
        fabClusterEl.classList.add('open');
        fabClusterEl.setAttribute('aria-hidden', 'false');
      }

      syncFieldUiState();
      syncModalPosition();
      bindViewportSync();
      probeClipboardIfPermitted();

      // Synchronous focus inside the tap gesture so iOS Safari opens the keyboard immediately
      try { activeField.focus({ preventScroll: true }); } catch (_) {
        try { activeField.focus(); } catch (_) {}
      }
      applyInitialCaretAndScroll(activeField, multiline);
      scheduleModalSync();
    });
  }

  async function handleCopyClick() {
    if (!activeSession) return;
    const field = getActiveField();
    const val = field ? String(field.value || '') : '';
    if (!val) {
      if (showToast) showToast('Field is empty');
      return;
    }

    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(val);
        copied = true;
      } catch (_) {}
    }
    if (!copied && typeof copyToClipboard === 'function') {
      copyToClipboard(val);
      copied = true;
    }

    if (copied) {
      clipboardKnownEmpty = false;
      syncPasteBtnState();
      if (copyBtn) {
        copyBtn.classList.add('is-done');
        copyBtn.innerHTML = ICONS.check || FALLBACK_CHECK_ICON;
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = setTimeout(() => {
          copyFeedbackTimer = null;
          if (copyBtn) {
            copyBtn.classList.remove('is-done');
            copyBtn.innerHTML = ICONS.copy || FALLBACK_COPY_ICON;
          }
        }, 1200);
      }
      if (showToast) showToast('Copied');
    }
  }

  async function handlePasteClick() {
    if (!activeSession || (pasteBtn && pasteBtn.disabled)) return;
    const field = getActiveField();
    if (!field) return;

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      clipboardKnownEmpty = true;
      syncPasteBtnState();
      return;
    }

    try {
      let clipText = await navigator.clipboard.readText();
      if (typeof clipText !== 'string' || clipText.length === 0) {
        clipboardKnownEmpty = true;
        syncPasteBtnState();
        return;
      }
      clipboardKnownEmpty = false;
      syncPasteBtnState();

      if (!activeSession.multiline) {
        clipText = clipText.replace(/[\r\n]+/g, ' ');
      }

      const cur = String(field.value || '');
      const hasSel = typeof field.selectionStart === 'number' && typeof field.selectionEnd === 'number';
      const start = hasSel ? field.selectionStart : cur.length;
      const end = hasSel ? field.selectionEnd : cur.length;

      let nextVal = cur.slice(0, start) + clipText + cur.slice(end);
      let nextCaret = start + clipText.length;
      if (activeSession.maxLength && nextVal.length > activeSession.maxLength) {
        nextVal = nextVal.slice(0, activeSession.maxLength);
        nextCaret = Math.min(nextCaret, nextVal.length);
      }

      activeSession.userInteracted = true;
      field.value = nextVal;
      syncFieldUiState();
      try {
        field.focus({ preventScroll: true });
        field.setSelectionRange(nextCaret, nextCaret);
      } catch (_) {}
      if (showToast) showToast('Pasted');
    } catch (_) {
      // User dismissed iOS Paste prompt or clipboard access was denied
    }
  }

  function handleClearClick() {
    if (!activeSession) return;
    const field = getActiveField();
    if (!field) return;
    activeSession.userInteracted = true;
    field.value = '';
    syncFieldUiState();
    try { field.focus({ preventScroll: true }); } catch (_) {
      try { field.focus(); } catch (_) {}
    }
  }

  function keepKeyboardOpenOnPointerDown(btnEl) {
    if (!btnEl) return;
    btnEl.addEventListener('pointerdown', (e) => {
      if (!activeSession || btnEl.disabled) return;
      e.preventDefault();
    });
  }

  if (backdropEl) {
    backdropEl.addEventListener('click', () => close());
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });
  }
  if (colorBackdropEl) {
    colorBackdropEl.addEventListener('click', () => close());
  }
  if (colorCloseBtn) {
    colorCloseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });
  }
  function handleColorGridClick(e) {
    if (!activeColorSession) return;
    const container = e.currentTarget;
    const swatch = e.target && e.target.closest ? e.target.closest('.ios-color-swatch') : null;
    if (!swatch || !container || !container.contains(swatch)) return;
    e.stopPropagation();
    finishColorSession(swatch.dataset.colorValue || '');
  }

  if (colorGridEl) {
    colorGridEl.addEventListener('click', handleColorGridClick);
  }
  if (colorExtraGridEl) {
    colorExtraGridEl.addEventListener('click', handleColorGridClick);
  }
  if (colorCustomGridEl) {
    colorCustomGridEl.addEventListener('click', (e) => {
      if (!activeColorSession) return;
      const actionBtn = e.target && e.target.closest ? e.target.closest('.ios-color-custom-action') : null;
      if (actionBtn && colorCustomGridEl.contains(actionBtn)) {
        e.stopPropagation();
        if (actionBtn.disabled) return;
        const act = actionBtn.dataset.customAction;
        if (act === 'apply') {
          const idx = activeColorSession.selectedCustomIdx;
          const hex = idx >= 0 && idx < CUSTOM_COLOR_SLOT_COUNT ? customColorsState.slots[idx] : '';
          if (hex) {
            finishColorSession(hex);
          }
        } else if (act === 'clear') {
          clearCustomColors();
          activeColorSession.selectedCustomIdx = -1;
          activeColorSession.renderCustomRow();
        }
        return;
      }

      const slotBtn = e.target && e.target.closest ? e.target.closest('.ios-color-swatch') : null;
      if (!slotBtn || !colorCustomGridEl.contains(slotBtn)) return;
      e.stopPropagation();
      const idx = Number(slotBtn.dataset.customIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= CUSTOM_COLOR_SLOT_COUNT) return;
      activeColorSession.selectedCustomIdx = activeColorSession.selectedCustomIdx === idx ? -1 : idx;
      activeColorSession.renderCustomRow();
    });
  }
  if (colorSpectrumBtn) {
    colorSpectrumBtn.addEventListener('click', async (e) => {
      if (!activeColorSession) return;
      e.stopPropagation();
      const session = activeColorSession;
      const targetSlot = session.selectedCustomIdx;
      const slotHex = targetSlot >= 0 && targetSlot < CUSTOM_COLOR_SLOT_COUNT ? customColorsState.slots[targetSlot] : '';
      const curItemHex = normalizeHex6(session.normalizedCurrent || '');
      const startHex = slotHex || (curItemHex && curItemHex !== '#000000' ? curItemHex : SPECTRUM_CHAT_DEFAULT_COLOR);

      const picked = await openSpectrumColorPicker({
        title: 'Pick Color',
        value: startHex,
        defaultValue: startHex,
        previewMode: 'swatch',
        quickSwatches: SPECTRUM_CHAT_QUICK_SWATCHES,
        preserveColorPicker: true
      });

      if (activeColorSession !== session) return;
      if (picked === null) return;

      const normHex = normalizeHex6(picked);
      if (!normHex) return;

      const inBaseOrGray =
        isColorInPaletteList(normHex, session.baseColors) ||
        isColorInPaletteList(normHex, session.extraColors);

      if (targetSlot >= 0 && targetSlot < CUSTOM_COLOR_SLOT_COUNT) {
        if (!inBaseOrGray) {
          setCustomColorAt(targetSlot, normHex);
          session.renderCustomRow();
        } else if (showToast) {
          showToast('Color already in palette');
        }
        return;
      }

      if (!inBaseOrGray) {
        pushCustomColorFifo(normHex);
      }
      finishColorSession(normHex);
    });
  }
  if (colorEyedropperBtn) {
    colorEyedropperBtn.addEventListener('click', (e) => {
      if (!activeColorSession) return;
      e.stopPropagation();
      finishColorSession(COLOR_PICKER_ACTION_EYEDROPPER);
    });
  }
  if (colorHideBtn) {
    colorHideBtn.addEventListener('click', (e) => {
      if (!activeColorSession) return;
      e.stopPropagation();
      finishColorSession(activeColorSession.allHidden ? COLOR_PICKER_ACTION_UNHIDE : COLOR_PICKER_ACTION_HIDE);
    });
  }
  if (confirmBackdropEl) {
    confirmBackdropEl.addEventListener('click', () => finishConfirmSession(false));
  }
  if (confirmCancelBtn) {
    confirmCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      finishConfirmSession(false);
    });
  }
  if (confirmConfirmBtn) {
    confirmConfirmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      finishConfirmSession(true);
    });
  }
  if (durationBackdropEl) {
    durationBackdropEl.addEventListener('click', () => finishDurationSession(null));
  }
  if (durationCancelBtn) {
    durationCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      finishDurationSession(null);
    });
  }
  if (durationSaveBtn) {
    durationSaveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!activeDurationSession) return;
      syncDurationWheelsState(false);
      const s = activeDurationSession;
      const total = Math.max(s.minMinutes, Math.min(s.maxTotal, s.days * 1440 + s.hours * 60 + s.minutes));
      finishDurationSession(total);
    });
  }
  [durationWheelDays, durationWheelHours, durationWheelMinutes].forEach((colEl) => {
    if (!colEl) return;
    colEl.addEventListener('scroll', () => {
      if (!activeDurationSession) return;
      if (!activeDurationSession.rafId) {
        activeDurationSession.rafId = requestAnimationFrame(() => {
          if (!activeDurationSession) return;
          activeDurationSession.rafId = null;
          syncDurationWheelsState(false);
        });
      }
      clearTimeout(activeDurationSession.snapTimer);
      activeDurationSession.snapTimer = setTimeout(() => {
        if (!activeDurationSession) return;
        activeDurationSession.snapTimer = null;
        syncDurationWheelsState(true);
      }, 150);
    }, { passive: true });

    colEl.addEventListener('click', (e) => {
      if (!activeDurationSession) return;
      const item = e.target && e.target.closest ? e.target.closest('.ios-wheel-item') : null;
      if (!item || !colEl.contains(item)) return;
      const val = Number(item.dataset.val);
      if (Number.isFinite(val)) {
        setWheelValue(colEl, val, true);
      }
    });
  });
  if (saveBtn) {
    saveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      commitSave();
    });
  }
  if (clearBtn) {
    keepKeyboardOpenOnPointerDown(clearBtn);
    clearBtn.addEventListener('click', () => handleClearClick());
  }
  if (copyBtn) {
    keepKeyboardOpenOnPointerDown(copyBtn);
    copyBtn.addEventListener('click', () => handleCopyClick());
  }
  if (pasteBtn) {
    pasteBtn.addEventListener('click', () => handlePasteClick());
  }

  [inputEl, textareaEl].forEach((fieldEl) => {
    if (!fieldEl) return;
    fieldEl.addEventListener('pointerdown', () => {
      if (activeSession) activeSession.userInteracted = true;
    }, { passive: true });
    fieldEl.addEventListener('touchstart', () => {
      if (activeSession) activeSession.userInteracted = true;
    }, { passive: true });
    fieldEl.addEventListener('input', () => {
      if (activeSession) activeSession.userInteracted = true;
      syncFieldUiState();
    });
  });

  if (inputEl) {
    inputEl.addEventListener('keydown', (e) => {
      if (activeSession) activeSession.userInteracted = true;
      if (e.key === 'Enter') {
        e.preventDefault();
        commitSave();
      }
    });
  }
  if (textareaEl) {
    textareaEl.addEventListener('keydown', (e) => {
      if (activeSession) activeSession.userInteracted = true;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        commitSave();
      }
    });
  }

  // Re-enable Paste if user copies/cuts anywhere or returns from another app
  ['copy', 'cut'].forEach((ev) => {
    document.addEventListener(ev, () => {
      clipboardKnownEmpty = false;
      syncPasteBtnState();
    }, true);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      clipboardKnownEmpty = false;
      syncPasteBtnState();
      if (activeSession) probeClipboardIfPermitted();
    }
  });

  window.addEventListener('focus', () => {
    clipboardKnownEmpty = false;
    syncPasteBtnState();
    if (activeSession) probeClipboardIfPermitted();
  });

  if (pinKeypadEl) {
    pinKeypadEl.addEventListener('click', (e) => {
      if (!activePinSession || activeConfirmSession) return;
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn || !pinKeypadEl.contains(btn)) return;
      e.stopPropagation();
      if (btn.dataset.pinDigit !== undefined) {
        handlePinDigitInput(btn.dataset.pinDigit);
      } else if (btn.dataset.pinAction === 'backspace') {
        handlePinBackspace();
      }
    });
  }

  if (pinCancelBtn) {
    pinCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!activePinSession || !activePinSession.allowCancel || activeConfirmSession) return;
      finishPinSession(activePinSession.mode === 'unlock' ? false : null);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (activePinSession && !activeConfirmSession) {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        e.stopPropagation();
        handlePinDigitInput(e.key);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        handlePinBackspace();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (activePinSession.allowCancel) {
          finishPinSession(activePinSession.mode === 'unlock' ? false : null);
        }
        return;
      }
    }
    if (e.key === 'Escape' && (activeSession || activeColorSession || activeSpectrumSession || activeConfirmSession || activeDurationSession)) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }, true);

  if (bus && typeof bus.on === 'function') {
    bus.on('mic:starting', () => {
      if (activeSpectrumSession) finishSpectrumSession(null);
      close();
    });
  }

  APP.modal = {
    DEFAULT_TITLE,
    FIELD_TITLES,
    DEFAULT_FOLDER_COLOR,
    DEFAULT_CHAT_COLOR,
    CHAT_COLOR_PALETTE,
    CHAT_COLOR_EXTRA_PALETTE,
    CHAT_COLOR_PALETTES,
    getColorPaletteMode,
    setColorPaletteMode,
    COLOR_PICKER_ACTION_EYEDROPPER,
    COLOR_PICKER_ACTION_HIDE,
    COLOR_PICKER_ACTION_UNHIDE,
    isColorDark,
    resolveTitle,
    openTextEditor,
    openColorPicker,
    openSpectrumColorPicker,
    openConfirm,
    openDurationPicker,
    openPinSetup,
    openPinUnlock,
    close,
    isOpen
  };
})(window.APP = window.APP || {});
