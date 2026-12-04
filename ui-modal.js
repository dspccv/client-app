(function (APP) {
  'use strict';

  const { cfg, core, bus } = APP;
  const ICONS = (cfg && cfg.ICONS) || {};
  const copyToClipboard = core && core.copyToClipboard;
  const showToast = core && core.showToast;
  const clearWindowSelection = core && core.clearWindowSelection;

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

  const appShell = document.getElementById('appShell');
  const backdropEl = document.getElementById('textEditorBackdrop');
  const modalEl = document.getElementById('textEditorModal');
  const titleEl = document.getElementById('textEditorTitle');
  const copyBtn = document.getElementById('textEditorCopyBtn');
  const pasteBtn = document.getElementById('textEditorPasteBtn');
  const fieldWrapEl = document.getElementById('textEditorFieldWrap');
  const inputEl = document.getElementById('textEditorInput');
  const textareaEl = document.getElementById('textEditorTextarea');
  const clearBtn = document.getElementById('textEditorClearBtn');
  const cancelBtn = document.getElementById('textEditorCancelBtn');
  const saveBtn = document.getElementById('textEditorSaveBtn');

  let activeSession = null;
  let copyFeedbackTimer = null;
  let vvListenerBound = false;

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

  function syncFieldUiState() {
    if (!activeSession) return;
    const field = getActiveField();
    const raw = field ? String(field.value || '') : '';
    if (fieldWrapEl) {
      fieldWrapEl.classList.toggle('has-text', raw.length > 0);
    }
    if (saveBtn) {
      const checkVal = activeSession.trim ? raw.trim() : raw;
      const canSave = activeSession.allowEmpty || checkVal.length > 0;
      saveBtn.disabled = !canSave;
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

    const centerY = Math.round(visTop + visH * 0.5);
    modalEl.style.setProperty('--modal-center-y', `${centerY}px`);

    if (activeSession.multiline) {
      const maxTaH = Math.max(96, Math.min(Math.round(visH * 0.42), 260));
      modalEl.style.setProperty('--modal-textarea-max-h', `${maxTaH}px`);
    } else {
      modalEl.style.removeProperty('--modal-textarea-max-h');
    }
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

    clearTimeout(copyFeedbackTimer);
    copyFeedbackTimer = null;
    if (copyBtn) {
      copyBtn.classList.remove('is-done');
      copyBtn.innerHTML = ICONS.copy || FALLBACK_COPY_ICON;
    }

    unbindViewportSync();

    const field = session.multiline ? textareaEl : inputEl;
    if (field && document.activeElement === field) {
      try { field.blur(); } catch (_) {}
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
    const initialVal = o.value !== undefined && o.value !== null ? String(o.value) : '';
    const placeholder = typeof o.placeholder === 'string' ? o.placeholder : (multiline ? 'Enter text...' : 'Name');
    const saveLabel = typeof o.saveLabel === 'string' && o.saveLabel.trim() ? o.saveLabel.trim() : 'Save';
    const cancelLabel = typeof o.cancelLabel === 'string' && o.cancelLabel.trim() ? o.cancelLabel.trim() : 'Cancel';

    if (titleEl) titleEl.textContent = title;
    if (saveBtn) saveBtn.textContent = saveLabel;
    if (cancelBtn) cancelBtn.textContent = cancelLabel;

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

    activeField.value = maxLength ? initialVal.slice(0, maxLength) : initialVal;

    return new Promise((resolve) => {
      activeSession = {
        fieldType,
        title,
        multiline,
        maxLength,
        trim,
        allowEmpty,
        resolve
      };

      syncFieldUiState();
      syncModalPosition();
      bindViewportSync();

      backdropEl.classList.add('visible');
      backdropEl.setAttribute('aria-hidden', 'false');
      modalEl.classList.add('open');
      modalEl.setAttribute('aria-hidden', 'false');

      requestAnimationFrame(() => {
        if (!activeSession) return;
        try { activeField.focus({ preventScroll: true }); } catch (_) {
          try { activeField.focus(); } catch (_) {}
        }
        try {
          if (o.selectAll && activeField.value.length > 0) {
            activeField.setSelectionRange(0, activeField.value.length);
          } else {
            const len = activeField.value.length;
            activeField.setSelectionRange(len, len);
          }
        } catch (_) {}
        syncModalPosition();
      });
    });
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
    field.value = '';
    syncFieldUiState();
    try { field.focus({ preventScroll: true }); } catch (_) {
      try { field.focus(); } catch (_) {}
    }
  }

  if (backdropEl) {
    backdropEl.addEventListener('click', () => close());
  }
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => close());
  }
  if (saveBtn) {
    saveBtn.addEventListener('click', () => commitSave());
  }
  if (copyBtn) {
    copyBtn.addEventListener('click', () => handleCopyClick());
  }
  if (pasteBtn) {
    pasteBtn.addEventListener('click', () => handlePasteClick());
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', () => handleClearClick());
  }
  if (inputEl) {
    inputEl.addEventListener('input', syncFieldUiState);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitSave();
      }
    });
  }
  if (textareaEl) {
    textareaEl.addEventListener('input', syncFieldUiState);
    textareaEl.addEventListener('keydown', (e) => {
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