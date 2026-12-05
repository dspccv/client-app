(function (APP) {
  'use strict';

  const { core, bus } = APP;
  const { showToast, copyToClipboard, clearWindowSelection } = core;

  const FONT_PRESETS = [
    { key: 'google-sans', label: 'Google Sans', css: "'Google Sans', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif" },
    { key: 'inter', label: 'Inter', css: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" },
    { key: 'google-sans-code', label: 'GS Code', css: "'Google Sans Code', ui-monospace, SFMono-Regular, Menlo, monospace" },
    { key: 'system-sans', label: 'SF Pro', css: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif" },
    { key: 'system-mono', label: 'SF Mono', css: "ui-monospace, 'SF Mono', Menlo, monospace" },
    { key: 'serif', label: 'Georgia', css: "Georgia, 'Times New Roman', serif" }
  ];

  const STYLE_PRESETS = [
    { key: '300-normal', label: 'Light 300', weight: '300', style: 'normal' },
    { key: '400-normal', label: 'Regular 400', weight: '400', style: 'normal' },
    { key: '500-normal', label: 'Medium 500', weight: '500', style: 'normal' },
    { key: '600-normal', label: 'SemiBold 600', weight: '600', style: 'normal' },
    { key: '700-normal', label: 'Bold 700', weight: '700', style: 'normal' },
    { key: '400-italic', label: 'Italic 400', weight: '400', style: 'italic' },
    { key: '500-italic', label: 'Med Italic', weight: '500', style: 'italic' },
    { key: '600-italic', label: 'Semi Italic', weight: '600', style: 'italic' },
    { key: '700-italic', label: 'Bold Italic', weight: '700', style: 'italic' }
  ];

  const KNOWN_TEXT_CLASSES = [
    'section-label',
    'section-label-val',
    'audio-panel-title',
    'audio-field-label',
    'slider-bound',
    'audio-switch-val',
    'audio-override-note',
    'audio-nested-hint',
    'audio-hdr-pill',
    'audio-file-btn',
    'audio-sample-name'
  ];

  const BUTTON_TEXT_CONTAINERS = [
    'audio-preset-btn',
    'audio-select-btn',
    'audio-accordion-trigger',
    'audio-nested-trigger',
    'audio-switch-btn'
  ];

  let initialized = false;
  let active = false;
  let selectedEl = null;
  let dockTop = false;
  let collapsed = false;

  const edits = new Map();
  let savedReadonly = [];
  let pointerSession = null;

  let audioPanelEl = null;
  let barEl = null;
  let targetLabelEl = null;
  let parentBtn = null;
  let resetElBtn = null;
  let dockBtn = null;
  let collapseBtn = null;
  let bodyEl = null;
  let controlsGroupEl = null;
  let fontSelectEl = null;
  let styleSelectEl = null;
  let sizeDecBtn = null;
  let sizeIncBtn = null;
  let sizeValEl = null;
  let alignBtns = [];
  let posXDecBtn = null;
  let posXIncBtn = null;
  let posXValEl = null;
  let posYDecBtn = null;
  let posYIncBtn = null;
  let posYValEl = null;
  let posZeroBtn = null;
  let resetAllBtn = null;
  let saveBtn = null;
  let closeBtn = null;

  function isInsideBar(node) {
    return Boolean(barEl && node && (node === barEl || barEl.contains(node)));
  }

  function hasDirectText(el) {
    if (!el || !el.childNodes) return false;
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function isTextInputEl(el) {
    if (!el) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return t !== 'range' && t !== 'file' && t !== 'checkbox' && t !== 'radio';
    }
    return false;
  }

  function hasAnyClass(el, list) {
    if (!el || !el.classList) return false;
    for (let i = 0; i < list.length; i++) {
      if (el.classList.contains(list[i])) return true;
    }
    return false;
  }

  function getDirectTextSpanFromButton(btn) {
    if (!btn) return null;
    if (btn.classList.contains('audio-nested-trigger')) {
      const wrap = btn.querySelector('.audio-nested-title-wrap');
      if (wrap) {
        const firstSpan = wrap.querySelector('span');
        if (firstSpan) return firstSpan;
      }
    }
    const children = btn.children || [];
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (
        ch.tagName === 'SPAN' &&
        !ch.classList.contains('audio-toggle-btn') &&
        hasDirectText(ch)
      ) {
        return ch;
      }
    }
    return null;
  }

  function resolveSelectableTarget(rawTarget) {
    if (!audioPanelEl || !rawTarget || !(rawTarget instanceof Element)) return null;
    if (!audioPanelEl.contains(rawTarget) || isInsideBar(rawTarget)) return null;
    if (rawTarget.closest('#audioPanelCloseBtn') || rawTarget.closest('#audioArchivedControls')) return null;

    let el = rawTarget;
    if (el.closest('svg')) {
      const svg = el.closest('svg');
      el = svg ? svg.parentElement : null;
    }

    while (el && el !== audioPanelEl) {
      if (el.id === 'audioPanelScroll' || el.id === 'audioPanelHeader') return null;

      if (isTextInputEl(el)) return el;
      if (hasDirectText(el) && el.tagName !== 'BUTTON') return el;
      if (hasAnyClass(el, KNOWN_TEXT_CLASSES)) return el;

      if (el.tagName === 'BUTTON') {
        if (hasDirectText(el)) return el;
        if (hasAnyClass(el, BUTTON_TEXT_CONTAINERS)) {
          const span = getDirectTextSpanFromButton(el);
          if (span) return span;
        }
        return null;
      }

      if (
        el.classList.contains('audio-slider-card') ||
        el.classList.contains('audio-card') ||
        el.classList.contains('audio-row-card') ||
        el.classList.contains('audio-section')
      ) {
        return null;
      }

      el = el.parentElement;
    }

    return null;
  }

  function getSelectableParent(el) {
    if (!el || !audioPanelEl) return null;
    const p = el.parentElement;
    if (!p || p === audioPanelEl) return null;
    if (p.classList.contains('section-label')) return p;
    if (p.classList.contains('audio-nested-title-wrap')) return p;
    return null;
  }

  function detectFontKey(fontFamilyCss) {
    const raw = String(fontFamilyCss || '').toLowerCase();
    const first = raw.split(',')[0].replace(/['"]/g, '').trim();
    if (first.includes('google sans code')) return 'google-sans-code';
    if (first.includes('google sans')) return 'google-sans';
    if (first === 'inter') return 'inter';
    if (first.includes('mono') || first.includes('menlo') || first.includes('consolas')) return 'system-mono';
    if (first.includes('georgia') || first.includes('serif')) return 'serif';
    if (first.includes('apple-system') || first.includes('sf pro') || first.includes('blinkmacsystemfont')) return 'system-sans';
    return 'google-sans';
  }

  function normalizeWeight(w) {
    const s = String(w || '400').toLowerCase().trim();
    if (s === 'normal') return '400';
    if (s === 'bold') return '700';
    const num = parseInt(s, 10);
    if (!Number.isFinite(num)) return '400';
    if (num <= 350) return '300';
    if (num <= 450) return '400';
    if (num <= 550) return '500';
    if (num <= 650) return '600';
    return '700';
  }

  function detectStyleKey(fontWeight, fontStyle) {
    const w = normalizeWeight(fontWeight);
    const st = String(fontStyle || 'normal').toLowerCase().includes('italic') ? 'italic' : 'normal';
    const key = `${w}-${st}`;
    if (STYLE_PRESETS.some((p) => p.key === key)) return key;
    if (st === 'italic') return '400-italic';
    return `${w}-normal`;
  }

  function detectAlign(el, cs) {
    const disp = cs.display || '';
    if (disp.includes('flex')) {
      const jc = cs.justifyContent || '';
      if (jc === 'center') return 'center';
      if (jc === 'flex-end' || jc === 'end' || jc === 'right') return 'right';
      if (jc === 'flex-start' || jc === 'start' || jc === 'left') return 'left';
    }
    const ta = (cs.textAlign || '').toLowerCase();
    if (ta === 'center') return 'center';
    if (ta === 'right' || ta === 'end') return 'right';
    return 'left';
  }

  function roundHalf(n) {
    return Math.round(n * 2) / 2;
  }

  function formatSize(n) {
    const r = roundHalf(n);
    return Number.isInteger(r) ? `${r}` : r.toFixed(1);
  }

  function getElementLabel(el) {
    if (!el) return '';
    if (isTextInputEl(el)) {
      const v = (el.value || el.placeholder || el.id || 'Input').trim();
      return v.length > 22 ? v.slice(0, 21) + '…' : v;
    }
    const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt) return txt.length > 22 ? txt.slice(0, 21) + '…' : txt;
    return el.id ? `#${el.id}` : el.tagName.toLowerCase();
  }

  function buildElementSelector(el) {
    if (!el || !audioPanelEl) return '';
    if (el.id) return `#${el.id}`;

    const parts = [];
    let cur = el;
    while (cur && cur !== audioPanelEl) {
      if (cur.id) {
        parts.unshift(`#${cur.id}`);
        break;
      }
      const tag = cur.tagName.toLowerCase();
      const cls = Array.from(cur.classList || []).filter(
        (c) => c !== 'li-selected' && c !== 'li-modified' && c !== 'li-dragging' && c !== 'tts-hidden'
      );
      let seg = cls.length > 0 ? `.${cls[0]}` : tag;
      const parent = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((ch) => {
          if (cls.length > 0) return ch.classList && ch.classList.contains(cls[0]);
          return ch.tagName === cur.tagName;
        });
        if (same.length > 1) {
          const idx = same.indexOf(cur) + 1;
          seg += `:nth-of-type(${idx})`;
        }
      }
      parts.unshift(seg);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function captureRecord(el) {
    if (edits.has(el)) return edits.get(el);
    const cs = window.getComputedStyle(el);
    const fontKey = detectFontKey(cs.fontFamily);
    const styleKey = detectStyleKey(cs.fontWeight, cs.fontStyle);
    const fontSize = roundHalf(parseFloat(cs.fontSize) || 15);
    const align = detectAlign(el, cs);

    const rec = {
      el,
      origComputed: {
        fontFamily: cs.fontFamily,
        fontKey,
        fontWeight: normalizeWeight(cs.fontWeight),
        fontStyle: String(cs.fontStyle || 'normal').toLowerCase().includes('italic') ? 'italic' : 'normal',
        styleKey,
        fontSize,
        align,
        display: cs.display || '',
        parentDisplay: el.parentElement ? (window.getComputedStyle(el.parentElement).display || '') : '',
        flexGrow: cs.flexGrow || '0'
      },
      origInline: {
        fontFamily: el.style.getPropertyValue('font-family'),
        fontFamilyPrio: el.style.getPropertyPriority('font-family'),
        fontWeight: el.style.getPropertyValue('font-weight'),
        fontStyle: el.style.getPropertyValue('font-style'),
        fontSize: el.style.getPropertyValue('font-size'),
        fontSizePrio: el.style.getPropertyPriority('font-size'),
        textAlign: el.style.getPropertyValue('text-align'),
        textAlignPrio: el.style.getPropertyPriority('text-align'),
        justifyContent: el.style.getPropertyValue('justify-content'),
        justifySelf: el.style.getPropertyValue('justify-self'),
        width: el.style.getPropertyValue('width'),
        flex: el.style.getPropertyValue('flex'),
        transform: el.style.getPropertyValue('transform')
      },
      current: {
        fontKey,
        styleKey,
        fontSize,
        align,
        dx: 0,
        dy: 0
      },
      touched: {
        font: false,
        style: false,
        size: false,
        align: false,
        pos: false
      }
    };

    edits.set(el, rec);
    return rec;
  }

  function restoreProp(el, prop, val, prio) {
    if (val) el.style.setProperty(prop, val, prio || '');
    else el.style.removeProperty(prop);
  }

  function isRecordDirty(rec) {
    if (!rec) return false;
    const o = rec.origComputed;
    const c = rec.current;
    return Boolean(
      (rec.touched.font && c.fontKey !== o.fontKey) ||
      (rec.touched.style && c.styleKey !== o.styleKey) ||
      (rec.touched.size && Math.abs(c.fontSize - o.fontSize) > 0.01) ||
      (rec.touched.align && c.align !== o.align) ||
      (c.dx !== 0 || c.dy !== 0)
    );
  }

  function getDirtyRecords() {
    const dirtySet = new Set();
    edits.forEach((rec, el) => {
      if (el.isConnected && isRecordDirty(rec)) dirtySet.add(el);
    });
    if (dirtySet.size === 0 || !audioPanelEl) return [];

    const ordered = [];
    const all = audioPanelEl.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      if (dirtySet.has(all[i])) {
        ordered.push(edits.get(all[i]));
      }
    }
    return ordered;
  }

  function applyRecord(rec) {
    const el = rec.el;
    const o = rec.origComputed;
    const oi = rec.origInline;
    const c = rec.current;

    if (rec.touched.font && c.fontKey !== o.fontKey) {
      const fp = FONT_PRESETS.find((f) => f.key === c.fontKey);
      if (fp) el.style.setProperty('font-family', fp.css, 'important');
    } else {
      restoreProp(el, 'font-family', oi.fontFamily, oi.fontFamilyPrio);
    }

    if (rec.touched.style && c.styleKey !== o.styleKey) {
      const sp = STYLE_PRESETS.find((s) => s.key === c.styleKey);
      if (sp) {
        el.style.setProperty('font-weight', sp.weight, 'important');
        el.style.setProperty('font-style', sp.style, 'important');
      }
    } else {
      restoreProp(el, 'font-weight', oi.fontWeight);
      restoreProp(el, 'font-style', oi.fontStyle);
    }

    if (rec.touched.size && Math.abs(c.fontSize - o.fontSize) > 0.01) {
      el.style.setProperty('font-size', `${formatSize(c.fontSize)}px`, 'important');
    } else {
      restoreProp(el, 'font-size', oi.fontSize, oi.fontSizePrio);
    }

    if (rec.touched.align && c.align !== o.align) {
      el.style.setProperty('text-align', c.align, 'important');
      if (o.display.includes('flex')) {
        const jc = c.align === 'left' ? 'flex-start' : (c.align === 'right' ? 'flex-end' : 'center');
        el.style.setProperty('justify-content', jc, 'important');
      }
      if (o.parentDisplay.includes('grid')) {
        const js = c.align === 'left' ? 'start' : (c.align === 'right' ? 'end' : 'center');
        el.style.setProperty('justify-self', js, 'important');
        el.style.setProperty('width', '100%', 'important');
      } else if (
        o.parentDisplay.includes('flex') &&
        o.flexGrow === '0' &&
        el.parentElement &&
        hasAnyClass(el.parentElement, BUTTON_TEXT_CONTAINERS)
      ) {
        el.style.setProperty('flex', '1', 'important');
      }
    } else {
      restoreProp(el, 'text-align', oi.textAlign, oi.textAlignPrio);
      restoreProp(el, 'justify-content', oi.justifyContent);
      restoreProp(el, 'justify-self', oi.justifySelf);
      restoreProp(el, 'width', oi.width);
      restoreProp(el, 'flex', oi.flex);
    }

    if (c.dx !== 0 || c.dy !== 0) {
      const base = oi.transform && oi.transform !== 'none' ? `${oi.transform} ` : '';
      el.style.setProperty('transform', `${base}translate(${c.dx}px, ${c.dy}px)`);
    } else {
      restoreProp(el, 'transform', oi.transform);
    }

    el.classList.toggle('li-modified', isRecordDirty(rec));
  }

  function resetRecord(rec) {
    if (!rec) return;
    const o = rec.origComputed;
    rec.current.fontKey = o.fontKey;
    rec.current.styleKey = o.styleKey;
    rec.current.fontSize = o.fontSize;
    rec.current.align = o.align;
    rec.current.dx = 0;
    rec.current.dy = 0;
    rec.touched.font = false;
    rec.touched.style = false;
    rec.touched.size = false;
    rec.touched.align = false;
    rec.touched.pos = false;
    applyRecord(rec);
    edits.delete(rec.el);
  }

  function resetAll() {
    const allRecs = Array.from(edits.values());
    allRecs.forEach((rec) => resetRecord(rec));
    syncBarUI();
    showToast('Layout reset to code defaults');
  }

  function selectElement(el) {
    if (selectedEl && selectedEl !== el) {
      selectedEl.classList.remove('li-selected', 'li-dragging');
    }
    selectedEl = el || null;
    if (selectedEl) {
      selectedEl.classList.add('li-selected');
    }
    syncBarUI();
  }

  function syncBarUI() {
    if (!barEl) return;
    const dirtyCount = getDirtyRecords().length;

    if (resetAllBtn) {
      resetAllBtn.disabled = dirtyCount === 0;
      resetAllBtn.textContent = dirtyCount > 0 ? `Reset (${dirtyCount})` : 'Reset';
    }
    if (saveBtn) {
      saveBtn.disabled = dirtyCount === 0;
      saveBtn.textContent = dirtyCount > 0 ? `Save (${dirtyCount})` : 'Save';
    }

    if (!selectedEl || !selectedEl.isConnected) {
      if (targetLabelEl) {
        targetLabelEl.textContent = dirtyCount > 0 ? `Tap text · ${dirtyCount} edited` : 'Tap text · drag selected';
        targetLabelEl.classList.add('is-empty');
      }
      if (controlsGroupEl) controlsGroupEl.classList.add('is-dimmed');
      if (parentBtn) parentBtn.disabled = true;
      if (resetElBtn) resetElBtn.disabled = true;
      return;
    }

    const rec = edits.get(selectedEl);
    const cs = rec ? null : window.getComputedStyle(selectedEl);
    const curFontKey = rec ? rec.current.fontKey : detectFontKey(cs.fontFamily);
    const curStyleKey = rec ? rec.current.styleKey : detectStyleKey(cs.fontWeight, cs.fontStyle);
    const curSize = rec ? rec.current.fontSize : roundHalf(parseFloat(cs.fontSize) || 15);
    const curAlign = rec ? rec.current.align : detectAlign(selectedEl, cs);
    const curDx = rec ? rec.current.dx : 0;
    const curDy = rec ? rec.current.dy : 0;

    if (targetLabelEl) {
      targetLabelEl.textContent = getElementLabel(selectedEl);
      targetLabelEl.classList.remove('is-empty');
    }
    if (controlsGroupEl) controlsGroupEl.classList.remove('is-dimmed');
    if (parentBtn) parentBtn.disabled = !getSelectableParent(selectedEl);
    if (resetElBtn) resetElBtn.disabled = !isRecordDirty(rec);

    if (fontSelectEl) fontSelectEl.value = curFontKey;
    if (styleSelectEl) styleSelectEl.value = curStyleKey;
    if (sizeValEl) sizeValEl.textContent = formatSize(curSize);

    alignBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.liAlign === curAlign);
    });

    if (posXValEl) posXValEl.textContent = curDx > 0 ? `+${curDx}` : String(curDx);
    if (posYValEl) posYValEl.textContent = curDy > 0 ? `+${curDy}` : String(curDy);
  }

  function updateSelected(mutator) {
    if (!selectedEl || !selectedEl.isConnected) return;
    const rec = captureRecord(selectedEl);
    mutator(rec);
    applyRecord(rec);
    if (!isRecordDirty(rec)) {
      edits.delete(selectedEl);
    }
    syncBarUI();
  }

  function fmtSigned(n) {
    return n > 0 ? `+${n}px` : `${n}px`;
  }

  function buildExportReport() {
    const dirty = getDirtyRecords();
    if (dirty.length === 0) return '';

    const scrollEl = document.getElementById('audioPanelScroll');
    const ar = audioPanelEl.getBoundingClientRect();
    const lines = [];
    lines.push('/* === LAYOUT MODE EXPORT (#audioPanel) === */');
    lines.push(`/* Viewport: ${Math.round(ar.width)}x${Math.round(ar.height)} | ScrollY: ${scrollEl ? Math.round(scrollEl.scrollTop) : 0} */`);
    lines.push('');

    dirty.forEach((rec, idx) => {
      const el = rec.el;
      const o = rec.origComputed;
      const c = rec.current;
      const sel = buildElementSelector(el);
      const label = getElementLabel(el);

      lines.push(`/* ${idx + 1}. "${label}" */`);
      lines.push(`${sel} {`);

      if (rec.touched.font && c.fontKey !== o.fontKey) {
        const fp = FONT_PRESETS.find((f) => f.key === c.fontKey);
        const oldFp = FONT_PRESETS.find((f) => f.key === o.fontKey);
        lines.push(`  font-family: ${fp ? fp.css : c.fontKey}; /* was: ${oldFp ? oldFp.label : o.fontKey} */`);
      }

      if (rec.touched.style && c.styleKey !== o.styleKey) {
        const sp = STYLE_PRESETS.find((s) => s.key === c.styleKey);
        if (sp) {
          if (sp.weight !== o.fontWeight) {
            lines.push(`  font-weight: ${sp.weight}; /* was: ${o.fontWeight} */`);
          }
          if (sp.style !== o.fontStyle) {
            lines.push(`  font-style: ${sp.style}; /* was: ${o.fontStyle} */`);
          }
        }
      }

      if (rec.touched.size && Math.abs(c.fontSize - o.fontSize) > 0.01) {
        lines.push(`  font-size: ${formatSize(c.fontSize)}px; /* was: ${formatSize(o.fontSize)}px */`);
      }

      if (rec.touched.align && c.align !== o.align) {
        lines.push(`  text-align: ${c.align}; /* was: ${o.align} */`);
      }

      if (c.dx !== 0 || c.dy !== 0) {
        lines.push(`  /* Drag offset: dx ${fmtSigned(c.dx)}, dy ${fmtSigned(c.dy)} */`);
      }

      if (c.dx !== 0 || c.dy !== 0 || (rec.touched.align && c.align !== o.align)) {
        const r = el.getBoundingClientRect();
        const pr = el.parentElement ? el.parentElement.getBoundingClientRect() : null;
        if (pr && r.width > 0) {
          const pLeft = Math.round(r.left - pr.left);
          const pRight = Math.round(pr.right - r.right);
          const pCenterErr = Math.round(((r.left + r.right) / 2) - ((pr.left + pr.right) / 2));
          const pTop = Math.round(r.top - pr.top);
          const parentTag = el.parentElement.id ? `#${el.parentElement.id}` : (el.parentElement.classList[0] ? `.${el.parentElement.classList[0]}` : el.parentElement.tagName.toLowerCase());
          lines.push(`  /* vs parent (${parentTag}): left ${pLeft}px | centerErr ${fmtSigned(pCenterErr)} | right ${pRight}px | top ${pTop}px */`);
        }
        if (ar && r.width > 0) {
          const aLeft = Math.round(r.left - ar.left);
          const aRight = Math.round(ar.right - r.right);
          const aCenterErr = Math.round(((r.left + r.right) / 2) - ((ar.left + ar.right) / 2));
          lines.push(`  /* vs #audioPanel: left ${aLeft}px | centerErr ${fmtSigned(aCenterErr)} | right ${aRight}px */`);
        }
      }

      lines.push('}');
      lines.push('');
    });

    return lines.join('\n').trim();
  }

  async function handleSaveExport() {
    const report = buildExportReport();
    if (!report) {
      showToast('No CSS changes to save');
      return;
    }

    let copied = false;
    try {
      copied = Boolean(await copyToClipboard(report));
    } catch (_) {
      copied = false;
    }

    if (APP.modal && typeof APP.modal.openTextEditor === 'function') {
      if (copied) showToast('CSS copied · you can add notes below');
      const edited = await APP.modal.openTextEditor({
        title: 'Layout Mode Export',
        value: report,
        placeholder: 'CSS export...',
        multiline: true,
        allowEmpty: false,
        maxLength: 50000
      });
      if (edited && edited.trim()) {
        try {
          await copyToClipboard(edited);
          showToast('Export copied to clipboard');
        } catch (_) {
          showToast('Use Copy icon above field');
        }
      }
    } else {
      showToast(copied ? 'Layout CSS copied to clipboard' : 'Copy failed');
    }
  }

  function bindHoldStepper(btn, stepFn) {
    if (!btn) return;
    let delayTimer = null;
    let repeatTimer = null;
    let steppedByPointer = false;

    const stop = () => {
      if (delayTimer) { clearTimeout(delayTimer); delayTimer = null; }
      if (repeatTimer) { clearInterval(repeatTimer); repeatTimer = null; }
    };

    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      steppedByPointer = true;
      stepFn();
      stop();
      delayTimer = setTimeout(() => {
        repeatTimer = setInterval(stepFn, 65);
      }, 340);
    });

    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('click', (e) => {
      if (steppedByPointer) {
        steppedByPointer = false;
        e.preventDefault();
        return;
      }
      stepFn();
    });
  }

  /* =========================================================================
     CAPTURE-PHASE INTERCEPTION INSIDE #audioPanel (SCROLL PRESERVED)
     ========================================================================= */
  function onPanelClickCapture(e) {
    if (!active || isInsideBar(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onPanelMutateCapture(e) {
    if (!active || isInsideBar(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.type === 'focusin' && e.target && typeof e.target.blur === 'function') {
      e.target.blur();
    }
  }

  function onPanelPointerDownCapture(e) {
    if (!active || isInsideBar(e.target)) return;
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const onSelected = Boolean(
      selectedEl &&
      selectedEl.isConnected &&
      (e.target === selectedEl || selectedEl.contains(e.target))
    );

    let startDx = 0;
    let startDy = 0;
    if (onSelected) {
      const rec = edits.get(selectedEl);
      if (rec) {
        startDx = rec.current.dx;
        startDy = rec.current.dy;
      }
      clearWindowSelection();
    }

    pointerSession = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      target: e.target,
      onSelected,
      dragging: false,
      startDx,
      startDy
    };
  }

  function onPanelPointerUpCapture(e) {
    if (!active || isInsideBar(e.target)) return;
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onWindowPointerMove(e) {
    if (!active || !pointerSession || e.pointerId !== pointerSession.id) return;
    const dxMove = e.clientX - pointerSession.startX;
    const dyMove = e.clientY - pointerSession.startY;
    const dist = Math.hypot(dxMove, dyMove);

    if (pointerSession.onSelected && selectedEl && selectedEl.isConnected) {
      if (!pointerSession.dragging && dist > 3) {
        pointerSession.dragging = true;
        selectedEl.classList.add('li-dragging');
      }
      if (pointerSession.dragging) {
        const nextX = Math.round(pointerSession.startDx + dxMove);
        const nextY = Math.round(pointerSession.startDy + dyMove);
        updateSelected((rec) => {
          rec.current.dx = nextX;
          rec.current.dy = nextY;
          rec.touched.pos = true;
        });
      }
    }
  }

  function onWindowPointerUp(e) {
    if (!active || !pointerSession || e.pointerId !== pointerSession.id) return;
    const sess = pointerSession;
    pointerSession = null;

    if (selectedEl) selectedEl.classList.remove('li-dragging');

    if (sess.dragging) return;

    const dist = Math.hypot(e.clientX - sess.startX, e.clientY - sess.startY);
    if (dist <= 8) {
      const candidate = resolveSelectableTarget(sess.target);
      if (candidate) {
        selectElement(candidate);
      }
    }
  }

  function onWindowPointerCancel(e) {
    if (!pointerSession || e.pointerId !== pointerSession.id) return;
    pointerSession = null;
    if (selectedEl) selectedEl.classList.remove('li-dragging');
  }

  function onPanelTouchMoveCapture(e) {
    if (!active || isInsideBar(e.target)) return;
    if (pointerSession && pointerSession.onSelected) {
      e.preventDefault();
    }
  }

  function lockAudioPanelInputs(lock) {
    if (!audioPanelEl) return;
    if (lock) {
      savedReadonly = [];
      audioPanelEl.querySelectorAll('input, textarea').forEach((inp) => {
        if (isInsideBar(inp)) return;
        if (inp.type === 'range' || inp.type === 'file') return;
        savedReadonly.push({ el: inp, hadReadonly: inp.hasAttribute('readonly') });
        inp.setAttribute('readonly', 'readonly');
        if (document.activeElement === inp && typeof inp.blur === 'function') {
          inp.blur();
        }
      });
    } else {
      savedReadonly.forEach(({ el, hadReadonly }) => {
        if (!el || !el.isConnected) return;
        if (!hadReadonly) el.removeAttribute('readonly');
      });
      savedReadonly = [];
    }
  }

  function bindBarControls() {
    if (initialized) return;
    audioPanelEl = document.getElementById('audioPanel');
    barEl = document.getElementById('layoutInspectorBar');
    if (!audioPanelEl || !barEl) return;
    initialized = true;

    targetLabelEl = document.getElementById('liTargetLabel');
    parentBtn = document.getElementById('liParentBtn');
    resetElBtn = document.getElementById('liResetElBtn');
    dockBtn = document.getElementById('liDockBtn');
    collapseBtn = document.getElementById('liCollapseBtn');
    bodyEl = document.getElementById('liBody');
    controlsGroupEl = document.getElementById('liControlsGroup');
    fontSelectEl = document.getElementById('liFontSelect');
    styleSelectEl = document.getElementById('liStyleSelect');
    sizeDecBtn = document.getElementById('liSizeDec');
    sizeIncBtn = document.getElementById('liSizeInc');
    sizeValEl = document.getElementById('liSizeVal');
    alignBtns = Array.from(barEl.querySelectorAll('[data-li-align]'));
    posXDecBtn = document.getElementById('liPosXDec');
    posXIncBtn = document.getElementById('liPosXInc');
    posXValEl = document.getElementById('liPosXVal');
    posYDecBtn = document.getElementById('liPosYDec');
    posYIncBtn = document.getElementById('liPosYInc');
    posYValEl = document.getElementById('liPosYVal');
    posZeroBtn = document.getElementById('liPosZeroBtn');
    resetAllBtn = document.getElementById('liResetAllBtn');
    saveBtn = document.getElementById('liSaveBtn');
    closeBtn = document.getElementById('liCloseBtn');

    fontSelectEl.addEventListener('change', () => {
      const nextFont = fontSelectEl.value;
      updateSelected((rec) => {
        rec.current.fontKey = nextFont;
        rec.touched.font = true;
      });
    });

    styleSelectEl.addEventListener('change', () => {
      const nextStyle = styleSelectEl.value;
      updateSelected((rec) => {
        rec.current.styleKey = nextStyle;
        rec.touched.style = true;
      });
    });

    bindHoldStepper(sizeDecBtn, () => {
      updateSelected((rec) => {
        rec.current.fontSize = Math.max(8, roundHalf(rec.current.fontSize - 0.5));
        rec.touched.size = true;
      });
    });

    bindHoldStepper(sizeIncBtn, () => {
      updateSelected((rec) => {
        rec.current.fontSize = Math.min(40, roundHalf(rec.current.fontSize + 0.5));
        rec.touched.size = true;
      });
    });

    alignBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextAlign = btn.dataset.liAlign;
        updateSelected((rec) => {
          rec.current.align = nextAlign;
          rec.touched.align = true;
        });
      });
    });

    bindHoldStepper(posXDecBtn, () => {
      updateSelected((rec) => {
        rec.current.dx -= 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posXIncBtn, () => {
      updateSelected((rec) => {
        rec.current.dx += 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posYDecBtn, () => {
      updateSelected((rec) => {
        rec.current.dy -= 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posYIncBtn, () => {
      updateSelected((rec) => {
        rec.current.dy += 1;
        rec.touched.pos = true;
      });
    });

    posZeroBtn.addEventListener('click', () => {
      updateSelected((rec) => {
        rec.current.dx = 0;
        rec.current.dy = 0;
        rec.touched.pos = false;
      });
    });

    parentBtn.addEventListener('click', () => {
      const parent = getSelectableParent(selectedEl);
      if (parent) selectElement(parent);
    });

    resetElBtn.addEventListener('click', () => {
      if (!selectedEl) return;
      const rec = edits.get(selectedEl);
      if (rec) {
        resetRecord(rec);
        syncBarUI();
        showToast('Element reset');
      }
    });

    dockBtn.addEventListener('click', () => {
      dockTop = !dockTop;
      barEl.classList.toggle('is-dock-top', dockTop);
    });

    collapseBtn.addEventListener('click', () => {
      collapsed = !collapsed;
      bodyEl.classList.toggle('is-collapsed', collapsed);
      collapseBtn.innerHTML = collapsed
        ? '<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>'
        : '<svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
    });

    resetAllBtn.addEventListener('click', () => {
      resetAll();
    });

    saveBtn.addEventListener('click', () => {
      handleSaveExport();
    });

    closeBtn.addEventListener('click', () => {
      close();
    });

    // Capture-phase listeners on #audioPanel
    audioPanelEl.addEventListener('click', onPanelClickCapture, true);
    audioPanelEl.addEventListener('input', onPanelMutateCapture, true);
    audioPanelEl.addEventListener('change', onPanelMutateCapture, true);
    audioPanelEl.addEventListener('focusin', onPanelMutateCapture, true);
    audioPanelEl.addEventListener('contextmenu', onPanelMutateCapture, true);
    audioPanelEl.addEventListener('pointerdown', onPanelPointerDownCapture, true);
    audioPanelEl.addEventListener('pointerup', onPanelPointerUpCapture, true);
    audioPanelEl.addEventListener('touchmove', onPanelTouchMoveCapture, { capture: true, passive: false });

    window.addEventListener('pointermove', onWindowPointerMove, { capture: true, passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, { capture: true, passive: true });
    window.addEventListener('pointercancel', onWindowPointerCancel, { capture: true, passive: true });
  }

  function open() {
    bindBarControls();
    if (!audioPanelEl || !barEl || active) return;

    active = true;
    collapsed = false;
    bodyEl.classList.remove('is-collapsed');
    collapseBtn.innerHTML = '<svg viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

    lockAudioPanelInputs(true);
    audioPanelEl.classList.add('inspector-active');
    barEl.hidden = false;
    barEl.setAttribute('aria-hidden', 'false');

    edits.forEach((rec, el) => {
      if (el.isConnected && isRecordDirty(rec)) {
        el.classList.add('li-modified');
      }
    });

    if (selectedEl && selectedEl.isConnected) {
      selectedEl.classList.add('li-selected');
    } else {
      selectedEl = null;
    }

    syncBarUI();
    showToast('Layout Mode ON');
  }

  function close() {
    if (!active) return;
    active = false;
    pointerSession = null;

    lockAudioPanelInputs(false);

    if (selectedEl) {
      selectedEl.classList.remove('li-selected', 'li-dragging');
    }
    if (audioPanelEl) {
      audioPanelEl.classList.remove('inspector-active');
    }
    if (barEl) {
      barEl.hidden = true;
      barEl.setAttribute('aria-hidden', 'true');
    }

    showToast('Layout Mode OFF');
  }

  function isOpen() {
    return active;
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('mic:starting', () => {
      if (active) close();
    });
  }

  APP.inspector = {
    open,
    close,
    isOpen,
    resetAll,
    buildExportReport
  };
})(window.APP = window.APP || {});
