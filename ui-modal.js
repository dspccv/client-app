(function (APP) {
  'use strict';

  const { cfg, core, bus } = APP;
  const ICONS = (cfg && cfg.ICONS) || {};
  const copyToClipboard = core && core.copyToClipboard;
  const showToast = core && core.showToast;
  const clearWindowSelection = core && core.clearWindowSelection;

  const FALLBACK_CLEAR_ICON = '<svg viewBox="0 0 24 24"><path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"></path><path d="M22 21H7"></path><path d="m5 11 9 9"></path></svg>';
  const FALLBACK_COPY_ICON = '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2.5"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
  const FALLBACK_PASTE_ICON = '<svg viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>';
  const FALLBACK_CHECK_ICON = '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>';

  const DEFAULT_TITLE = 'Edit Text';
  const FIELD_TITLES = Object.freeze({
    default: DEFAULT_TITLE,
    text: DEFAULT_TITLE,
    presetName: 'Rename Preset',
    chatTitle: 'Rename Chat',
    folderName: 'Rename Folder',
    personaName: 'Rename Persona',
    instructions: 'Edit Instructions',
    script: 'Edit Script',
    voiceId: 'Edit Voice ID'
  });

  const MULTILINE_FIELD_TYPES = new Set(['instructions', 'script']);
  const TEXTAREA_MIN_H = 132;
  const TEXTAREA_MAX_CAP_H = 320;
  const FAB_SIZE = 50;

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
  const resetBtn = document.getElementById('textEditorResetBtn');
  const saveBtn = document.getElementById('textEditorSaveBtn');
  const closeBtn = document.getElementById('textEditorCloseBtn');
  const toastEl = document.getElementById('toast');

  let activeSession = null;
  let copyFeedbackTimer = null;
  let vvListenerBound = false;
  let syncTimers = [];
  let inertedEls = [];

  if (clearBtn) clearBtn.innerHTML = FALLBACK_CLEAR_ICON;
  if (copyBtn) copyBtn.innerHTML = ICONS.copy || FALLBACK_COPY_ICON;
  if (pasteBtn) pasteBtn.innerHTML = ICONS.paste || FALLBACK_PASTE_ICON;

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
    const isExp = Boolean(expanded);
    fabClusterEl.classList.toggle('is-expanded', isExp);
    [resetBtn, saveBtn].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-hidden', String(!isExp));
      btn.tabIndex = isExp ? 0 : -1;
    });
  }

  function setBackgroundInert(active) {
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
    const keepActive = new Set([backdropEl, modalEl, fabClusterEl, toastEl]);
    Array.from(appShell.children).forEach((el) => {
      if (keepActive.has(el)) return;
      if (el.inert || el.hasAttribute('inert')) return;
      try {
        el.inert = true;
        inertedEls.push(el);
      } catch (_) {}
    });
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
    if (saveBtn) {
      const checkVal = activeSession.trim ? raw.trim() : raw;
      const canSave = activeSession.allowEmpty || checkVal.length > 0;
      saveBtn.disabled = !canSave;
    }

    setFabExpanded(isDirty);

    if (activeSession.multiline) {
      autoSizeTextarea();
    }
  }

  function syncModalPosition() {
    if (!activeSession || !modalEl) return;
    const vv = window.visualViewport;
    const shellRect = appShell ? appShell.getBoundingClientRect() : { top: 0, height: window.innerHeight };
    const shellH = Math.max(1, shellRect.height || window.innerHeight);

    let visTop = 0;
    let visH = shellH;
    if (vv && Number.isFinite(vv.height) && vv.height > 0) {
      visTop = Math.max(0, (vv.offsetTop || 0) - shellRect.top);
      visH = Math.min(shellH - visTop, vv.height);
    }

    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const kbHeight = Math.max(0, Math.round(shellH - (visTop + visH)));
    const kbOpen = kbHeight > 100;
    const fabBottomGap = kbOpen ? 14 : 28;
    const fabTop = Math.max(topSafe + 120, Math.round(visTop + visH - fabBottomGap - FAB_SIZE));

    if (fabClusterEl) {
      fabClusterEl.style.setProperty('--modal-fab-top', `${fabTop}px`);
    }

    const availTop = topSafe;
    const modalBottomY = Math.max(availTop + 100, fabTop - 12);
    const availH = Math.max(96, modalBottomY - availTop);
    modalEl.style.setProperty('--modal-bottom-y', `${modalBottomY}px`);

    if (activeSession.multiline) {
      const maxTaH = Math.max(76, Math.min(Math.floor(availH - 84), TEXTAREA_MAX_CAP_H));
      activeSession.maxTaH = maxTaH;
      modalEl.style.setProperty('--modal-textarea-max-h', `${maxTaH}px`);
      autoSizeTextarea(maxTaH);
    } else {
      activeSession.maxTaH = null;
      modalEl.style.removeProperty('--modal-textarea-max-h');
      if (textareaEl) textareaEl.style.height = '';
    }

    if (!activeSession.userInteracted) {
      applyInitialCaretAndScroll(getActiveField(), activeSession.multiline);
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

  function commitSave() {
    if (!activeSession) return;
    const field = getActiveField();
    let val = field ? String(field.value || '') : '';
    if (activeSession.trim) val = val.trim();
    if (activeSession.maxLength && val.length > activeSession.maxLength) {
      val = val.slice(0, activeSession.maxLength);
    }
    if (!activeSession.allowEmpty && val.length === 0) return;
    finishSession(val);
  }

  function close() {
    finishSession(null);
  }

  function isOpen() {
    return Boolean(activeSession);
  }

  function openTextEditor(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!modalEl || !backdropEl || !inputEl || !textareaEl) {
      return Promise.resolve(null);
    }

    if (activeSession) {
      finishSession(null);
    }
    if (typeof clearWindowSelection === 'function') {
      clearWindowSelection();
    }

    const fieldType = typeof o.fieldType === 'string' && o.fieldType.trim() ? o.fieldType.trim() : 'default';
    const multiline = o.multiline !== undefined ? Boolean(o.multiline) : MULTILINE_FIELD_TYPES.has(fieldType);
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
    const resetLabel = typeof o.resetLabel === 'string' && o.resetLabel.trim() ? o.resetLabel.trim() : 'Reset';

    if (titleEl) titleEl.textContent = title;
    if (saveBtn) {
      const lbl = saveBtn.querySelector('.fab-sat-label');
      if (lbl) lbl.textContent = saveLabel;
      else saveBtn.textContent = saveLabel;
    }
    if (resetBtn) {
      const lbl = resetBtn.querySelector('.fab-sat-label');
      if (lbl) lbl.textContent = resetLabel;
      else resetBtn.textContent = resetLabel;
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
    }

    activeField.value = initialValue;

    return new Promise((resolve) => {
      activeSession = {
        fieldType,
        title,
        multiline,
        maxLength,
        trim,
        allowEmpty,
        initialValue,
        userInteracted: false,
        maxTaH: null,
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

      // Synchronous focus inside the tap gesture so iOS Safari opens the keyboard immediately
      try { activeField.focus({ preventScroll: true }); } catch (_) {
        try { activeField.focus(); } catch (_) {}
      }
      applyInitialCaretAndScroll(activeField, multiline);
      scheduleModalSync();
    });
  }

  function handleResetClick() {
    if (!activeSession) return;
    const field = getActiveField();
    if (!field) return;
    field.value = activeSession.initialValue;
    activeSession.userInteracted = false;
    syncFieldUiState();
    try { field.focus({ preventScroll: true }); } catch (_) {
      try { field.focus(); } catch (_) {}
    }
    applyInitialCaretAndScroll(field, activeSession.multiline);
  }

  async function handleCopyClick() {
    if (!activeSession) return;
    const field = getActiveField();
    const val = field ? String(field.value || '') : '';
    if (!val) {
      if (showToast) showToast('Поле пустое');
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
      if (showToast) showToast('Скопировано');
    }
  }

  async function handlePasteClick() {
    if (!activeSession) return;
    const field = getActiveField();
    if (!field) return;

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      if (showToast) showToast('Буфер обмена недоступен');
      return;
    }

    try {
      let clipText = await navigator.clipboard.readText();
      if (typeof clipText !== 'string' || clipText.length === 0) {
        if (showToast) showToast('Буфер обмена пуст');
        return;
      }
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
      if (showToast) showToast('Вставлено');
    } catch (_) {
      if (showToast) showToast('Нет доступа к буферу обмена');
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
  if (resetBtn) {
    keepKeyboardOpenOnPointerDown(resetBtn);
    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleResetClick();
    });
  }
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeSession) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }, true);

  if (bus && typeof bus.on === 'function') {
    bus.on('mic:starting', () => close());
  }

  APP.modal = {
    DEFAULT_TITLE,
    FIELD_TITLES,
    resolveTitle,
    openTextEditor,
    close,
    isOpen
  };
})(window.APP = window.APP || {});
