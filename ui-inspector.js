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

  const FALLBACK_CSS_COLOR_TOKENS = [
    '--text-bright', '--menu-active-text', '--text-btn-bright', '--text-header',
    '--text-chat', '--save-bg', '--text-input', '--menu-text', '--text-code',
    '--voice-value-color', '--text-thinking', '--text-level', '--text-clear-x',
    '--text-placeholder', '--text-meta', '--text-disabled', '--text-dim',
    '--send-ready-bg', '--composer-btn-active', '--mic-transcribing-bg',
    '--composer-btn', '--bg-scroll-btn-active', '--bg-surface-hover',
    '--bg-header-btn-active', '--surface-composer', '--bg-drawer-tab-active',
    '--bg-scroll-btn', '--bg-drawer-row-ctx', '--bg-checkbox-off',
    '--bg-drawer-row-selected', '--bg-header-btn', '--menu-bg', '--bg-code',
    '--bg-drawer-row-active', '--bg-drawer-plaque', '--menu-dark', '--save-fg',
    '--pill-light-text', '--bg-drawer', '--bg',
    '--rec-red', '--mic-rec-bg', '--send-stop-bg'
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
  let groupMode = true;
  let keepLayout = true;
  let paletteOpen = false;

  const edits = new Map();
  const layoutOverrides = new Map();
  let lastLayoutSummary = [];
  let cssPalette = [];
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
  let groupToggleBtn = null;
  let groupToggleLabelEl = null;
  let keepLayoutBtn = null;
  let controlsGroupEl = null;
  let fontSelectEl = null;
  let styleSelectEl = null;
  let sizeDecBtn = null;
  let sizeIncBtn = null;
  let sizeValEl = null;
  let alignBtns = [];
  let colorBtn = null;
  let colorChipEl = null;
  let colorPaletteEl = null;
  let paletteInfoEl = null;
  let colorResetBtn = null;
  let paletteCloseBtn = null;
  let paletteGridEl = null;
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

  function isExcludedNode(node) {
    if (!node || !(node instanceof Element)) return true;
    if (isInsideBar(node)) return true;
    if (node.closest('#audioArchivedControls') || node.closest('#audioPanelCloseBtn')) return true;
    return false;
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
    if (!audioPanelEl.contains(rawTarget) || isExcludedNode(rawTarget)) return null;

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

  /* =========================================================================
     SEMANTIC CSS GROUPING (SAME-CSS MULTI-EDIT)
     ========================================================================= */
  function queryPanel(selector) {
    if (!audioPanelEl) return [];
    const list = Array.from(audioPanelEl.querySelectorAll(selector));
    return list.filter((n) => !isExcludedNode(n));
  }

  function resolveGroup(el) {
    if (!el || !audioPanelEl) return null;
    const parent = el.parentElement;

    if (el.id === 'audioPanelTitle' || el.classList.contains('audio-panel-title')) {
      return {
        key: 'panel-title',
        selector: '#audioPanel .audio-panel-title',
        getMembers: () => queryPanel('.audio-panel-title')
      };
    }

    if (el.classList.contains('audio-hdr-pill')) {
      return {
        key: 'hdr-pill',
        selector: '#audioPanel .audio-hdr-pill',
        getMembers: () => queryPanel('.audio-hdr-pill')
      };
    }

    if (el.classList.contains('section-label-val')) {
      return {
        key: 'section-label-val',
        selector: '#audioPanel .section-label-val',
        getMembers: () => queryPanel('.section-label-val')
      };
    }

    if (
      (el.classList.contains('section-label') && !el.querySelector('.section-label-val')) ||
      (parent && parent.classList.contains('section-label') && !el.classList.contains('section-label-val'))
    ) {
      return {
        key: 'section-label-text',
        selector: '#audioPanel .section-label',
        getMembers: () => {
          const out = [];
          queryPanel('.section-label').forEach((lbl) => {
            const valChild = lbl.querySelector('.section-label-val');
            if (!valChild) {
              out.push(lbl);
            } else {
              const spanChild = Array.from(lbl.children).find(
                (ch) => ch.tagName === 'SPAN' && !ch.classList.contains('section-label-val')
              );
              if (spanChild) out.push(spanChild);
            }
          });
          return out;
        }
      };
    }

    if (el.classList.contains('section-label')) {
      return {
        key: 'section-label-row',
        selector: '#audioPanel .section-label',
        getMembers: () => queryPanel('.section-label')
      };
    }

    if (parent && parent.classList.contains('audio-preset-btn')) {
      return {
        key: 'preset-btn-text',
        selector: '#audioPanel .audio-preset-btn > span',
        getMembers: () => queryPanel('.audio-preset-btn > span')
      };
    }

    if (parent && parent.classList.contains('audio-accordion-trigger')) {
      return {
        key: 'accordion-trigger-text',
        selector: '#audioPanel .audio-accordion-trigger > span',
        getMembers: () => queryPanel('.audio-accordion-trigger > span')
      };
    }

    if (el.classList.contains('audio-field-label')) {
      return {
        key: 'field-label',
        selector: '#audioPanel .audio-field-label',
        getMembers: () => queryPanel('.audio-field-label')
      };
    }

    if (parent && parent.classList.contains('audio-select-btn')) {
      return {
        key: 'select-btn-text',
        selector: '#audioPanel .audio-select-btn > span',
        getMembers: () => queryPanel('.audio-select-btn > span')
      };
    }

    if (el.classList.contains('audio-input')) {
      return {
        key: 'audio-input',
        selector: '#audioPanel .audio-input',
        getMembers: () => queryPanel('.audio-input')
      };
    }

    if (el.classList.contains('audio-switch-val')) {
      return {
        key: 'switch-val',
        selector: '#audioPanel .audio-switch-val',
        getMembers: () => queryPanel('.audio-switch-val')
      };
    }

    if (el.classList.contains('slider-bound')) {
      return {
        key: 'slider-bound',
        selector: '#audioPanel .slider-bound',
        getMembers: () => queryPanel('.slider-bound')
      };
    }

    if (el.classList.contains('audio-nested-hint')) {
      return {
        key: 'nested-hint',
        selector: '#audioPanel .audio-nested-hint',
        getMembers: () => queryPanel('.audio-nested-hint')
      };
    }

    if (parent && parent.classList.contains('audio-nested-title-wrap')) {
      return {
        key: 'nested-title',
        selector: '#audioPanel .audio-nested-title-wrap > span:first-child',
        getMembers: () => queryPanel('.audio-nested-title-wrap > span:first-child')
      };
    }

    if (el.classList.contains('audio-nested-title-wrap')) {
      return {
        key: 'nested-title-wrap',
        selector: '#audioPanel .audio-nested-title-wrap',
        getMembers: () => queryPanel('.audio-nested-title-wrap')
      };
    }

    if (el.classList.contains('audio-override-note')) {
      return {
        key: 'override-note',
        selector: '#audioPanel .audio-override-note',
        getMembers: () => queryPanel('.audio-override-note')
      };
    }

    if (el.classList.contains('audio-file-btn')) {
      return {
        key: 'file-btn',
        selector: '#audioPanel .audio-file-btn',
        getMembers: () => queryPanel('.audio-file-btn')
      };
    }

    if (el.classList.contains('audio-sample-name')) {
      return {
        key: 'sample-name',
        selector: '#audioPanel .audio-sample-name',
        getMembers: () => queryPanel('.audio-sample-name')
      };
    }

    if (el.classList.contains('audio-textarea')) {
      return {
        key: 'audio-textarea',
        selector: '#audioPanel .audio-textarea',
        getMembers: () => queryPanel('.audio-textarea')
      };
    }

    const fallbackSel = buildElementSelector(el);
    return {
      key: `single:${fallbackSel}`,
      selector: fallbackSel,
      getMembers: () => [el]
    };
  }

  function getActiveTargetElements() {
    if (!selectedEl || !selectedEl.isConnected) return [];
    if (!groupMode) return [selectedEl];
    const grp = resolveGroup(selectedEl);
    if (!grp) return [selectedEl];
    const members = grp.getMembers();
    if (!members.includes(selectedEl)) members.unshift(selectedEl);
    return members;
  }

  function refreshGroupPeerHighlights() {
    if (!audioPanelEl) return;
    audioPanelEl.querySelectorAll('.li-group-peer').forEach((n) => n.classList.remove('li-group-peer'));
    if (!active || !selectedEl || !selectedEl.isConnected || !groupMode) return;
    const members = getActiveTargetElements();
    members.forEach((m) => {
      if (m !== selectedEl) m.classList.add('li-group-peer');
    });
  }

  /* =========================================================================
     CSS COLOR PALETTE EXTRACTION & UTILITIES
     ========================================================================= */
  function rgbToHex(rgbStr) {
    if (!rgbStr) return '';
    const trimmed = String(rgbStr).trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
    if (/^#[0-9a-f]{3}$/.test(trimmed)) {
      return '#' + trimmed[1] + trimmed[1] + trimmed[2] + trimmed[2] + trimmed[3] + trimmed[3];
    }
    const m = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/);
    if (!m) return '';
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return '';
    const r = Math.max(0, Math.min(255, parseInt(m[1], 10)));
    const g = Math.max(0, Math.min(255, parseInt(m[2], 10)));
    const b = Math.max(0, Math.min(255, parseInt(m[3], 10)));
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return { r: 0, g: 0, b: 0 };
    return {
      r: parseInt(h.slice(0, 2), 16) || 0,
      g: parseInt(h.slice(2, 4), 16) || 0,
      b: parseInt(h.slice(4, 6), 16) || 0
    };
  }

  function colorTokenPriority(token) {
    if (token === '--voice-value-color') return 100;
    if (token === '--voice-param-label-color') return 98;
    if (token.startsWith('--text-')) return 95;
    if (token.startsWith('--menu-active-text') || token.startsWith('--menu-text')) return 92;
    if (token.startsWith('--save-')) return 88;
    if (token === '--rec-red') return 86;
    if (token === '--bg' || token === '--menu-bg' || token === '--menu-dark' || token === '--surface-composer') return 82;
    if (token.startsWith('--voice-')) return 75;
    if (token.startsWith('--pill-')) return 70;
    if (token.startsWith('--composer-') || token.startsWith('--send-') || token.startsWith('--mic-')) return 60;
    if (token.startsWith('--bg-drawer')) return 30;
    return 50;
  }

  function scanCssColors() {
    if (!audioPanelEl) return [];
    const candidateNames = new Set(FALLBACK_CSS_COLOR_TOKENS);

    try {
      const sheets = Array.from(document.styleSheets || []);
      sheets.forEach((sheet) => {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch (_) {
          return;
        }
        if (!rules) return;
        for (let i = 0; i < rules.length; i++) {
          const rule = rules[i];
          if (!rule || !rule.style || !rule.selectorText) continue;
          const sel = rule.selectorText;
          if (!sel.includes(':root') && !sel.includes('#audioPanel')) continue;
          for (let j = 0; j < rule.style.length; j++) {
            const prop = rule.style[j];
            if (prop && prop.startsWith('--')) {
              candidateNames.add(prop);
            }
          }
        }
      });
    } catch (_) {}

    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:0;height:0;';
    audioPanelEl.appendChild(probe);

    const byHex = new Map();
    candidateNames.forEach((token) => {
      probe.style.color = '';
      probe.style.color = `var(${token})`;
      if (!probe.style.color) return;
      const computed = window.getComputedStyle(probe).color;
      // Skip non-color variables (they fall back to inherited color)
      const rawVal = window.getComputedStyle(audioPanelEl).getPropertyValue(token).trim();
      if (!rawVal) return;
      if (/(?:px|em|rem|%|deg|ms|s|calc\(|sans-serif|monospace)/i.test(rawVal)) return;
      if (!rawVal.startsWith('#') && !rawVal.startsWith('rgb') && !rawVal.startsWith('var(')) return;

      const hex = rgbToHex(computed);
      if (!hex) return;

      const prio = colorTokenPriority(token);
      if (!byHex.has(hex)) {
        byHex.set(hex, { hex, token, aliases: [token], prio });
      } else {
        const entry = byHex.get(hex);
        if (!entry.aliases.includes(token)) entry.aliases.push(token);
        if (prio > entry.prio) {
          entry.token = token;
          entry.prio = prio;
        }
      }
    });

    probe.remove();

    const list = Array.from(byHex.values()).map((item) => {
      const { r, g, b } = hexToRgb(item.hex);
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      return Object.assign(item, { lum, isAccent: sat >= 36 });
    });

    list.sort((a, b) => {
      if (a.isAccent !== b.isAccent) return a.isAccent ? 1 : -1;
      return b.lum - a.lum;
    });

    cssPalette = list;
    return cssPalette;
  }

  function findTokenForHex(hex) {
    if (!hex) return null;
    const h = hex.toLowerCase();
    const hit = cssPalette.find((c) => c.hex === h);
    return hit ? hit.token : null;
  }

  function renderPaletteGrid(activeHex) {
    if (!paletteGridEl) return;
    if (cssPalette.length === 0) scanCssColors();
    const normActive = (activeHex || '').toLowerCase();

    if (paletteGridEl.childElementCount !== cssPalette.length) {
      paletteGridEl.innerHTML = '';
      cssPalette.forEach((entry) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'li-swatch';
        btn.dataset.hex = entry.hex;
        btn.dataset.token = entry.token;
        btn.style.backgroundColor = entry.hex;
        btn.title = `${entry.token} (${entry.hex})`;
        btn.setAttribute('aria-label', `${entry.token} ${entry.hex}`);
        btn.addEventListener('click', () => {
          updateTargets((rec) => {
            rec.current.colorHex = entry.hex;
            rec.current.colorToken = entry.token;
            rec.touched.color = true;
          });
        });
        paletteGridEl.appendChild(btn);
      });
    }

    paletteGridEl.querySelectorAll('.li-swatch').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.hex === normActive);
    });
  }

  /* =========================================================================
     STYLE DETECTION & RECORD MANAGEMENT
     ========================================================================= */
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
    const parent = el.parentElement;
    if (parent && parent.classList.contains('section-label')) {
      const pcs = window.getComputedStyle(parent);
      const pjc = pcs.justifyContent || '';
      if (pjc === 'center') return 'center';
      if (pjc === 'flex-end' || pjc === 'end' || pjc === 'right') return 'right';
      return 'left';
    }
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
      return v.length > 20 ? v.slice(0, 19) + '…' : v;
    }
    const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt) return txt.length > 20 ? txt.slice(0, 19) + '…' : txt;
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
        (c) => c !== 'li-selected' && c !== 'li-group-peer' && c !== 'li-modified' && c !== 'li-dragging' && c !== 'tts-hidden'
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
    if (cssPalette.length === 0) scanCssColors();

    const cs = window.getComputedStyle(el);
    const fontKey = detectFontKey(cs.fontFamily);
    const styleKey = detectStyleKey(cs.fontWeight, cs.fontStyle);
    const fontSize = roundHalf(parseFloat(cs.fontSize) || 15);
    const align = detectAlign(el, cs);
    const colorHex = rgbToHex(cs.color) || '#f1f3f6';
    const colorToken = findTokenForHex(colorHex);
    const parent = el.parentElement;
    const isSectionLabelChild = Boolean(parent && parent.classList.contains('section-label'));

    const rec = {
      el,
      group: resolveGroup(el),
      origComputed: {
        fontFamily: cs.fontFamily,
        fontKey,
        fontWeight: normalizeWeight(cs.fontWeight),
        fontStyle: String(cs.fontStyle || 'normal').toLowerCase().includes('italic') ? 'italic' : 'normal',
        styleKey,
        fontSize,
        align,
        colorHex,
        colorToken,
        display: cs.display || '',
        parentDisplay: parent ? (window.getComputedStyle(parent).display || '') : '',
        flexGrow: cs.flexGrow || '0',
        isSectionLabelChild
      },
      origInline: {
        fontFamily: el.style.getPropertyValue('font-family'),
        fontFamilyPrio: el.style.getPropertyPriority('font-family'),
        fontWeight: el.style.getPropertyValue('font-weight'),
        fontStyle: el.style.getPropertyValue('font-style'),
        fontSize: el.style.getPropertyValue('font-size'),
        fontSizePrio: el.style.getPropertyPriority('font-size'),
        color: el.style.getPropertyValue('color'),
        colorPrio: el.style.getPropertyPriority('color'),
        textAlign: el.style.getPropertyValue('text-align'),
        textAlignPrio: el.style.getPropertyPriority('text-align'),
        justifyContent: el.style.getPropertyValue('justify-content'),
        justifySelf: el.style.getPropertyValue('justify-self'),
        width: el.style.getPropertyValue('width'),
        flex: el.style.getPropertyValue('flex'),
        transform: el.style.getPropertyValue('transform'),
        parentJustifyContent: isSectionLabelChild ? parent.style.getPropertyValue('justify-content') : ''
      },
      current: {
        fontKey,
        styleKey,
        fontSize,
        align,
        colorHex,
        colorToken,
        dx: 0,
        dy: 0
      },
      touched: {
        font: false,
        style: false,
        size: false,
        align: false,
        color: false,
        pos: false
      }
    };

    edits.set(el, rec);
    return rec;
  }

  function restoreProp(el, prop, val, prio) {
    if (!el) return;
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
      (rec.touched.color && c.colorHex !== o.colorHex) ||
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

    if (rec.touched.color && c.colorHex !== o.colorHex) {
      const cssVal = c.colorToken ? `var(${c.colorToken})` : c.colorHex;
      el.style.setProperty('color', cssVal, 'important');
    } else {
      restoreProp(el, 'color', oi.color, oi.colorPrio);
    }

    if (rec.touched.align && c.align !== o.align) {
      el.style.setProperty('text-align', c.align, 'important');
      const jc = c.align === 'left' ? 'flex-start' : (c.align === 'right' ? 'flex-end' : 'center');
      if (o.isSectionLabelChild && el.parentElement) {
        el.parentElement.style.setProperty('justify-content', jc, 'important');
      }
      if (o.display.includes('flex')) {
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
      if (o.isSectionLabelChild && el.parentElement) {
        restoreProp(el.parentElement, 'justify-content', oi.parentJustifyContent);
      }
    }

    if (c.dx !== 0 || c.dy !== 0) {
      const base = oi.transform && oi.transform !== 'none' ? `${oi.transform} ` : '';
      el.style.setProperty('transform', `${base}translate(${c.dx}px, ${c.dy}px)`);
    } else {
      restoreProp(el, 'transform', oi.transform);
    }

    el.classList.toggle('li-modified', isRecordDirty(rec));
  }

  /* =========================================================================
     KEEP LAYOUT ENGINE — COMPRESS/EXPAND SURROUNDING SPACES ON FONT RESIZE
     ========================================================================= */
  const LAYOUT_PROPS = [
    'gap', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
    'height', 'min-height', 'margin-top', 'margin-bottom', 'line-height'
  ];

  function clearLayoutCompensation() {
    layoutOverrides.forEach((saved, el) => {
      if (!el || !el.isConnected) return;
      LAYOUT_PROPS.forEach((prop) => {
        const prev = saved[prop];
        if (prev && prev.val) el.style.setProperty(prop, prev.val, prev.prio || '');
        else el.style.removeProperty(prop);
      });
    });
    layoutOverrides.clear();
    lastLayoutSummary = [];
  }

  function snapshotLayoutEl(el) {
    if (layoutOverrides.has(el)) return;
    const saved = {};
    LAYOUT_PROPS.forEach((prop) => {
      saved[prop] = {
        val: el.style.getPropertyValue(prop),
        prio: el.style.getPropertyPriority(prop)
      };
    });
    layoutOverrides.set(el, saved);
  }

  function setLayoutProp(el, prop, val) {
    snapshotLayoutEl(el);
    el.style.setProperty(prop, val, 'important');
  }

  function syncKeepLayoutCompensation() {
    clearLayoutCompensation();
    if (!keepLayout || !audioPanelEl) return;

    const sectionDeltas = new Map();
    const rowDeltas = new Map();
    const sliderCardDeltas = new Map();
    const noteDeltas = [];

    edits.forEach((rec, el) => {
      if (!el.isConnected || !rec.touched.size) return;
      const dSize = roundHalf(rec.current.fontSize - rec.origComputed.fontSize);
      if (Math.abs(dSize) < 0.01) return;

      const secLabel = el.classList.contains('section-label')
        ? el
        : (el.parentElement && el.parentElement.classList.contains('section-label') ? el.parentElement : null);

      if (secLabel) {
        const container = secLabel.closest('.audio-slider-block') || secLabel.closest('.audio-section');
        if (container) {
          const prev = sectionDeltas.get(container);
          if (!prev || Math.abs(dSize) > Math.abs(prev.dSize)) {
            sectionDeltas.set(container, { dSize, secLabel });
          }
        }
        return;
      }

      if (el.classList.contains('slider-bound')) {
        const card = el.closest('.audio-slider-card');
        if (card) {
          const prev = sliderCardDeltas.get(card);
          if (prev === undefined || Math.abs(dSize) > Math.abs(prev)) {
            sliderCardDeltas.set(card, dSize);
          }
        }
        return;
      }

      if (el.classList.contains('audio-override-note')) {
        noteDeltas.push({ el, dSize });
        return;
      }

      const rowCtrl = el.closest(
        '.audio-accordion-trigger, .audio-nested-trigger, .audio-preset-btn, .audio-select-btn, .audio-switch-btn, .audio-field-row, .audio-hdr-pill, .audio-panel-title'
      );
      if (rowCtrl) {
        const prev = rowDeltas.get(rowCtrl);
        if (prev === undefined || Math.abs(dSize) > Math.abs(prev)) {
          rowDeltas.set(rowCtrl, dSize);
        }
      }
    });

    const summaryMap = new Map();
    const addSummary = (key, selector, propText) => {
      if (!summaryMap.has(key)) {
        summaryMap.set(key, { selector, props: new Set() });
      }
      summaryMap.get(key).props.add(propText);
    };

    // 1. Section labels above cards (.audio-section / .audio-slider-block)
    sectionDeltas.forEach(({ dSize, secLabel }, container) => {
      const cs = window.getComputedStyle(container);
      const origGap = parseFloat(cs.rowGap || cs.gap) || 7;
      const dh = roundHalf(dSize * 1.25);
      const nextGap = Math.max(0, roundHalf(origGap - dh));
      setLayoutProp(container, 'gap', `${formatSize(nextGap)}px`);

      const clsKey = container.classList.contains('audio-slider-block') ? '.audio-slider-block' : '.audio-section';
      addSummary(`gap:${clsKey}`, `#audioPanel ${clsKey}`, `gap: ${formatSize(nextGap)}px; /* was: ${formatSize(origGap)}px (Keep Layout) */`);

      if (dh > origGap) {
        const overflow = Math.min(8, roundHalf(dh - origGap));
        setLayoutProp(secLabel, 'line-height', '1.05');
        setLayoutProp(secLabel, 'margin-bottom', `${formatSize(-overflow)}px`);
        addSummary('lbl:overflow', '#audioPanel .section-label', `line-height: 1.05; margin-bottom: ${formatSize(-overflow)}px; /* Keep Layout overflow */`);
      }
    });

    // 2. Single-row controls (triggers, pills, dropdowns, field rows, title)
    rowDeltas.forEach((dSize, ctrl) => {
      const cs = window.getComputedStyle(ctrl);
      const dh = roundHalf(dSize * 1.2);

      if (ctrl.classList.contains('audio-accordion-trigger') || ctrl.classList.contains('audio-nested-trigger')) {
        const origPadT = parseFloat(cs.paddingTop) || 10;
        const origPadB = parseFloat(cs.paddingBottom) || 10;
        const nextPadT = Math.max(2, roundHalf(origPadT - dh / 2));
        const nextPadB = Math.max(2, roundHalf(origPadB - dh / 2));
        setLayoutProp(ctrl, 'height', 'var(--voice-ctrl-h)');
        setLayoutProp(ctrl, 'padding-top', `${formatSize(nextPadT)}px`);
        setLayoutProp(ctrl, 'padding-bottom', `${formatSize(nextPadB)}px`);
        if (dSize > 0) setLayoutProp(ctrl, 'line-height', '1.08');
        const clsName = ctrl.classList.contains('audio-accordion-trigger') ? '.audio-accordion-trigger' : '.audio-nested-trigger';
        addSummary(`row:${clsName}`, `#audioPanel ${clsName}`, `height: var(--voice-ctrl-h); padding-top: ${formatSize(nextPadT)}px; padding-bottom: ${formatSize(nextPadB)}px; /* was: ${formatSize(origPadT)}px (Keep Layout) */`);
      } else if (ctrl.classList.contains('audio-hdr-pill')) {
        const origPadL = parseFloat(cs.paddingLeft) || 13;
        const nextPadH = Math.max(6, roundHalf(origPadL - dSize * 0.7));
        setLayoutProp(ctrl, 'height', '32px');
        setLayoutProp(ctrl, 'padding-left', `${formatSize(nextPadH)}px`);
        setLayoutProp(ctrl, 'padding-right', `${formatSize(nextPadH)}px`);
        addSummary('row:.audio-hdr-pill', '#audioPanel .audio-hdr-pill', `padding-left: ${formatSize(nextPadH)}px; padding-right: ${formatSize(nextPadH)}px; /* was: ${formatSize(origPadL)}px (Keep Layout) */`);
      } else if (ctrl.classList.contains('audio-panel-title')) {
        setLayoutProp(ctrl, 'height', '44px');
        setLayoutProp(ctrl, 'line-height', '1');
        addSummary('row:.audio-panel-title', '#audioPanel .audio-panel-title', 'height: 44px; line-height: 1; /* Keep Layout */');
      } else {
        setLayoutProp(ctrl, 'height', 'var(--voice-ctrl-h)');
        if (dSize > 0) setLayoutProp(ctrl, 'line-height', '1.08');
      }
    });

    // 3. Slider cards (.slider-bound resize tightens/expands gap to range track)
    sliderCardDeltas.forEach((dSize, card) => {
      const cs = window.getComputedStyle(card);
      const origGap = parseFloat(cs.columnGap || cs.gap) || 8;
      const nextGap = Math.max(2, roundHalf(origGap - dSize * 0.75));
      setLayoutProp(card, 'gap', `${formatSize(nextGap)}px`);
      addSummary('slider:gap', '#audioPanel .audio-slider-card', `gap: ${formatSize(nextGap)}px; /* was: ${formatSize(origGap)}px (Keep Layout) */`);
    });

    // 4. Override note inside Custom Sample
    noteDeltas.forEach(({ el, dSize }) => {
      const dh = roundHalf(dSize * 1.35);
      const m = Math.max(-6, roundHalf(-dh / 2));
      setLayoutProp(el, 'margin-top', `${formatSize(m)}px`);
      setLayoutProp(el, 'margin-bottom', `${formatSize(m)}px`);
      addSummary('note:margin', '#audioPanel .audio-override-note', `margin-top: ${formatSize(m)}px; margin-bottom: ${formatSize(m)}px; /* Keep Layout */`);
    });

    lastLayoutSummary = Array.from(summaryMap.values()).map((item) => ({
      selector: item.selector,
      props: Array.from(item.props)
    }));
  }

  /* =========================================================================
     RESET & SELECTION
     ========================================================================= */
  function resetRecord(rec) {
    if (!rec) return;
    const o = rec.origComputed;
    rec.current.fontKey = o.fontKey;
    rec.current.styleKey = o.styleKey;
    rec.current.fontSize = o.fontSize;
    rec.current.align = o.align;
    rec.current.colorHex = o.colorHex;
    rec.current.colorToken = o.colorToken;
    rec.current.dx = 0;
    rec.current.dy = 0;
    rec.touched.font = false;
    rec.touched.style = false;
    rec.touched.size = false;
    rec.touched.align = false;
    rec.touched.color = false;
    rec.touched.pos = false;
    applyRecord(rec);
    edits.delete(rec.el);
  }

  function resetAll() {
    clearLayoutCompensation();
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
    refreshGroupPeerHighlights();
    syncBarUI();
  }

  function setPaletteOpen(nextOpen) {
    paletteOpen = Boolean(nextOpen);
    if (colorPaletteEl) colorPaletteEl.hidden = !paletteOpen;
    if (colorBtn) {
      colorBtn.classList.toggle('is-open', paletteOpen);
      colorBtn.setAttribute('aria-expanded', String(paletteOpen));
    }
    if (paletteOpen) {
      syncBarUI();
    }
  }

  function syncBarUI() {
    if (!barEl) return;
    const dirtyCount = getDirtyRecords().length;

    if (groupToggleBtn) {
      groupToggleBtn.classList.toggle('is-on', groupMode);
      groupToggleBtn.setAttribute('aria-pressed', String(groupMode));
    }
    if (groupToggleLabelEl) {
      groupToggleLabelEl.textContent = groupMode ? 'Same CSS' : 'Single 1x';
    }
    if (keepLayoutBtn) {
      keepLayoutBtn.classList.toggle('is-on', keepLayout);
      keepLayoutBtn.setAttribute('aria-pressed', String(keepLayout));
    }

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
      if (paletteOpen) setPaletteOpen(false);
      return;
    }

    const targets = getActiveTargetElements();
    const rec = edits.get(selectedEl);
    const cs = rec ? null : window.getComputedStyle(selectedEl);
    const curFontKey = rec ? rec.current.fontKey : detectFontKey(cs.fontFamily);
    const curStyleKey = rec ? rec.current.styleKey : detectStyleKey(cs.fontWeight, cs.fontStyle);
    const curSize = rec ? rec.current.fontSize : roundHalf(parseFloat(cs.fontSize) || 15);
    const curAlign = rec ? rec.current.align : detectAlign(selectedEl, cs);
    const curColorHex = rec ? rec.current.colorHex : (rgbToHex(cs.color) || '#f1f3f6');
    const curColorToken = rec ? rec.current.colorToken : findTokenForHex(curColorHex);
    const curDx = rec ? rec.current.dx : 0;
    const curDy = rec ? rec.current.dy : 0;

    const baseLbl = getElementLabel(selectedEl);
    if (targetLabelEl) {
      targetLabelEl.textContent = (groupMode && targets.length > 1) ? `${baseLbl} · ${targets.length}` : baseLbl;
      targetLabelEl.classList.remove('is-empty');
    }
    if (controlsGroupEl) controlsGroupEl.classList.remove('is-dimmed');
    if (parentBtn) parentBtn.disabled = !getSelectableParent(selectedEl);

    const anyTargetDirty = targets.some((t) => isRecordDirty(edits.get(t)));
    if (resetElBtn) resetElBtn.disabled = !anyTargetDirty;

    if (fontSelectEl) fontSelectEl.value = curFontKey;
    if (styleSelectEl) styleSelectEl.value = curStyleKey;
    if (sizeValEl) sizeValEl.textContent = formatSize(curSize);

    alignBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.liAlign === curAlign);
    });

    if (colorChipEl) {
      colorChipEl.style.backgroundColor = curColorHex;
    }
    if (paletteInfoEl) {
      paletteInfoEl.textContent = curColorToken ? `${curColorToken} · ${curColorHex}` : curColorHex;
    }
    if (paletteOpen) {
      renderPaletteGrid(curColorHex);
    }

    if (posXValEl) posXValEl.textContent = curDx > 0 ? `+${curDx}` : String(curDx);
    if (posYValEl) posYValEl.textContent = curDy > 0 ? `+${curDy}` : String(curDy);
  }

  function updateTargets(mutator) {
    const targets = getActiveTargetElements();
    if (targets.length === 0) return;

    targets.forEach((el) => {
      const rec = captureRecord(el);
      mutator(rec, el);
      applyRecord(rec);
      if (!isRecordDirty(rec)) {
        edits.delete(el);
      }
    });

    syncKeepLayoutCompensation();
    syncBarUI();
  }

  /* =========================================================================
     EXPORT REPORT (GROUPS IDENTICAL CSS EDITS + KEEP LAYOUT SPACING)
     ========================================================================= */
  function fmtSigned(n) {
    return n > 0 ? `+${n}px` : `${n}px`;
  }

  function buildPropLinesForRecord(rec) {
    const o = rec.origComputed;
    const c = rec.current;
    const props = [];

    if (rec.touched.font && c.fontKey !== o.fontKey) {
      const fp = FONT_PRESETS.find((f) => f.key === c.fontKey);
      const oldFp = FONT_PRESETS.find((f) => f.key === o.fontKey);
      props.push(`  font-family: ${fp ? fp.css : c.fontKey}; /* was: ${oldFp ? oldFp.label : o.fontKey} */`);
    }

    if (rec.touched.style && c.styleKey !== o.styleKey) {
      const sp = STYLE_PRESETS.find((s) => s.key === c.styleKey);
      if (sp) {
        if (sp.weight !== o.fontWeight) {
          props.push(`  font-weight: ${sp.weight}; /* was: ${o.fontWeight} */`);
        }
        if (sp.style !== o.fontStyle) {
          props.push(`  font-style: ${sp.style}; /* was: ${o.fontStyle} */`);
        }
      }
    }

    if (rec.touched.size && Math.abs(c.fontSize - o.fontSize) > 0.01) {
      props.push(`  font-size: ${formatSize(c.fontSize)}px; /* was: ${formatSize(o.fontSize)}px */`);
    }

    if (rec.touched.color && c.colorHex !== o.colorHex) {
      const val = c.colorToken ? `var(${c.colorToken})` : c.colorHex;
      const was = o.colorToken ? `${o.colorToken} (${o.colorHex})` : o.colorHex;
      props.push(`  color: ${val}; /* ${c.colorHex}, was: ${was} */`);
    }

    if (rec.touched.align && c.align !== o.align) {
      props.push(`  text-align: ${c.align}; /* was: ${o.align} */`);
    }

    if (c.dx !== 0 || c.dy !== 0) {
      props.push(`  /* Drag offset: dx ${fmtSigned(c.dx)}, dy ${fmtSigned(c.dy)} */`);
    }

    return props;
  }

  function buildExportReport() {
    const dirty = getDirtyRecords();
    if (dirty.length === 0) return '';

    const scrollEl = document.getElementById('audioPanelScroll');
    const ar = audioPanelEl.getBoundingClientRect();
    const lines = [];
    lines.push('/* === LAYOUT MODE EXPORT (#audioPanel) === */');
    lines.push(`/* Viewport: ${Math.round(ar.width)}x${Math.round(ar.height)} | ScrollY: ${scrollEl ? Math.round(scrollEl.scrollTop) : 0} | Keep Layout: ${keepLayout ? 'ON' : 'OFF'} */`);
    lines.push('');

    // Group dirty records that belong to the same CSS group AND share identical property diffs
    const buckets = [];
    const bucketMap = new Map();

    dirty.forEach((rec) => {
      const propLines = buildPropLinesForRecord(rec);
      const grpKey = rec.group ? rec.group.key : '';
      const sig = grpKey ? `${grpKey}::${propLines.join('|')}` : '';

      if (sig && bucketMap.has(sig)) {
        bucketMap.get(sig).recs.push(rec);
      } else {
        const b = { recs: [rec], propLines };
        buckets.push(b);
        if (sig) bucketMap.set(sig, b);
      }
    });

    buckets.forEach((bucket, idx) => {
      const firstRec = bucket.recs[0];
      const isGroupedRule = bucket.recs.length > 1 && firstRec.group && firstRec.group.selector;
      const sel = isGroupedRule ? firstRec.group.selector : buildElementSelector(firstRec.el);
      const labels = bucket.recs.map((r) => `"${getElementLabel(r.el)}"`);
      const labelSummary = labels.length > 4
        ? `${labels.slice(0, 4).join(', ')} +${labels.length - 4} more`
        : labels.join(', ');

      lines.push(`/* ${idx + 1}. ${isGroupedRule ? `[CSS Group · ${bucket.recs.length}] ` : ''}${labelSummary} */`);
      lines.push(`${sel} {`);
      bucket.propLines.forEach((p) => lines.push(p));

      const c = firstRec.current;
      const o = firstRec.origComputed;
      if (c.dx !== 0 || c.dy !== 0 || (firstRec.touched.align && c.align !== o.align)) {
        const el = firstRec.el;
        const r = el.getBoundingClientRect();
        const pr = el.parentElement ? el.parentElement.getBoundingClientRect() : null;
        if (pr && r.width > 0) {
          const pLeft = Math.round(r.left - pr.left);
          const pRight = Math.round(pr.right - r.right);
          const pCenterErr = Math.round(((r.left + r.right) / 2) - ((pr.left + pr.right) / 2));
          const pTop = Math.round(r.top - pr.top);
          const parentTag = el.parentElement.id
            ? `#${el.parentElement.id}`
            : (el.parentElement.classList[0] ? `.${el.parentElement.classList[0]}` : el.parentElement.tagName.toLowerCase());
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

    if (keepLayout && lastLayoutSummary.length > 0) {
      lines.push('/* === KEEP LAYOUT SPACING ADJUSTMENTS === */');
      lastLayoutSummary.forEach((item) => {
        lines.push(`${item.selector} {`);
        item.props.forEach((p) => lines.push(`  ${p}`));
        lines.push('}');
      });
      lines.push('');
    }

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

    let startOffsets = null;
    if (onSelected) {
      startOffsets = new Map();
      getActiveTargetElements().forEach((el) => {
        const rec = edits.get(el);
        startOffsets.set(el, {
          dx: rec ? rec.current.dx : 0,
          dy: rec ? rec.current.dy : 0
        });
      });
      clearWindowSelection();
    }

    pointerSession = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      target: e.target,
      onSelected,
      dragging: false,
      startOffsets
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
      if (pointerSession.dragging && pointerSession.startOffsets) {
        const ddx = Math.round(dxMove);
        const ddy = Math.round(dyMove);
        updateTargets((rec, el) => {
          const base = pointerSession.startOffsets.get(el) || { dx: 0, dy: 0 };
          rec.current.dx = base.dx + ddx;
          rec.current.dy = base.dy + ddy;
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
    groupToggleBtn = document.getElementById('liGroupToggleBtn');
    groupToggleLabelEl = document.getElementById('liGroupToggleLabel');
    keepLayoutBtn = document.getElementById('liKeepLayoutBtn');
    controlsGroupEl = document.getElementById('liControlsGroup');
    fontSelectEl = document.getElementById('liFontSelect');
    styleSelectEl = document.getElementById('liStyleSelect');
    sizeDecBtn = document.getElementById('liSizeDec');
    sizeIncBtn = document.getElementById('liSizeInc');
    sizeValEl = document.getElementById('liSizeVal');
    alignBtns = Array.from(barEl.querySelectorAll('[data-li-align]'));
    colorBtn = document.getElementById('liColorBtn');
    colorChipEl = document.getElementById('liColorChip');
    colorPaletteEl = document.getElementById('liColorPalette');
    paletteInfoEl = document.getElementById('liPaletteInfo');
    colorResetBtn = document.getElementById('liColorResetBtn');
    paletteCloseBtn = document.getElementById('liPaletteCloseBtn');
    paletteGridEl = document.getElementById('liPaletteGrid');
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

    groupToggleBtn.addEventListener('click', () => {
      groupMode = !groupMode;
      refreshGroupPeerHighlights();
      syncBarUI();
      showToast(groupMode ? 'Editing all matching CSS' : 'Editing single element');
    });

    keepLayoutBtn.addEventListener('click', () => {
      keepLayout = !keepLayout;
      syncKeepLayoutCompensation();
      syncBarUI();
      showToast(keepLayout ? 'Keep Layout ON' : 'Keep Layout OFF');
    });

    fontSelectEl.addEventListener('change', () => {
      const nextFont = fontSelectEl.value;
      updateTargets((rec) => {
        rec.current.fontKey = nextFont;
        rec.touched.font = true;
      });
    });

    styleSelectEl.addEventListener('change', () => {
      const nextStyle = styleSelectEl.value;
      updateTargets((rec) => {
        rec.current.styleKey = nextStyle;
        rec.touched.style = true;
      });
    });

    bindHoldStepper(sizeDecBtn, () => {
      if (!selectedEl) return;
      const curRec = edits.get(selectedEl);
      const baseSize = curRec ? curRec.current.fontSize : roundHalf(parseFloat(window.getComputedStyle(selectedEl).fontSize) || 15);
      const nextSize = Math.max(8, roundHalf(baseSize - 0.5));
      updateTargets((rec) => {
        rec.current.fontSize = nextSize;
        rec.touched.size = true;
      });
    });

    bindHoldStepper(sizeIncBtn, () => {
      if (!selectedEl) return;
      const curRec = edits.get(selectedEl);
      const baseSize = curRec ? curRec.current.fontSize : roundHalf(parseFloat(window.getComputedStyle(selectedEl).fontSize) || 15);
      const nextSize = Math.min(40, roundHalf(baseSize + 0.5));
      updateTargets((rec) => {
        rec.current.fontSize = nextSize;
        rec.touched.size = true;
      });
    });

    alignBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextAlign = btn.dataset.liAlign;
        updateTargets((rec) => {
          rec.current.align = nextAlign;
          rec.touched.align = true;
        });
      });
    });

    colorBtn.addEventListener('click', () => {
      if (!selectedEl) return;
      setPaletteOpen(!paletteOpen);
    });

    colorResetBtn.addEventListener('click', () => {
      updateTargets((rec) => {
        rec.current.colorHex = rec.origComputed.colorHex;
        rec.current.colorToken = rec.origComputed.colorToken;
        rec.touched.color = false;
      });
    });

    paletteCloseBtn.addEventListener('click', () => {
      setPaletteOpen(false);
    });

    bindHoldStepper(posXDecBtn, () => {
      updateTargets((rec) => {
        rec.current.dx -= 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posXIncBtn, () => {
      updateTargets((rec) => {
        rec.current.dx += 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posYDecBtn, () => {
      updateTargets((rec) => {
        rec.current.dy -= 1;
        rec.touched.pos = true;
      });
    });

    bindHoldStepper(posYIncBtn, () => {
      updateTargets((rec) => {
        rec.current.dy += 1;
        rec.touched.pos = true;
      });
    });

    posZeroBtn.addEventListener('click', () => {
      updateTargets((rec) => {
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
      const targets = getActiveTargetElements();
      if (targets.length === 0) return;
      let any = false;
      targets.forEach((el) => {
        const rec = edits.get(el);
        if (rec) {
          resetRecord(rec);
          any = true;
        }
      });
      if (any) {
        syncKeepLayoutCompensation();
        syncBarUI();
        showToast(groupMode && targets.length > 1 ? 'CSS group reset' : 'Element reset');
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

    scanCssColors();
    active = true;
    collapsed = false;
    setPaletteOpen(false);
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

    refreshGroupPeerHighlights();
    syncKeepLayoutCompensation();
    syncBarUI();
    showToast('Layout Mode ON');
  }

  function close() {
    if (!active) return;
    active = false;
    pointerSession = null;
    setPaletteOpen(false);

    lockAudioPanelInputs(false);

    if (selectedEl) {
      selectedEl.classList.remove('li-selected', 'li-dragging');
    }
    if (audioPanelEl) {
      audioPanelEl.querySelectorAll('.li-group-peer').forEach((n) => n.classList.remove('li-group-peer'));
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
