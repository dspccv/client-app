(function (APP) {
  'use strict';

  const { state, dom, cfg, core } = APP;
  const ui = (APP._ui = APP._ui || {});
  const {
    appShell, personaAvatarFileInput, personaBgFileInput,
    popoverBackdrop, popoverMenu, measureCtx
  } = dom;
  const {
    ALL_THINKING_LEVELS, CUSTOM_API_PROVIDERS, PROVIDER_URL_PRESETS,
    TTS_MODELS, STT_MODELS, HANDS_FREE_BUTTON_OPTIONS, PILL_BG_ANIM_MODES,
    AI_HISTORY_ACCESS_OPTIONS, AI_PERSONA_ACCESS_OPTIONS, PIN_LOCK_MODES, ICONS,
    PERSONA_MODES, TTS_SPEECH_MODES,
    TAG_PACK_REACTIVITY_OPTIONS, TAG_PACK_TRANSITION_OPTIONS, TAG_PACK_FX_RATE_OPTIONS
  } = cfg;
  const {
    persistSettings, inferPresetTtsId, getTtsTagMode, ttsModelSupportsTagPack, normalizeTagPack,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeAiHistoryAccess, normalizeAiPersonaAccess, normalizePinMode,
    normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton, getHandsFreeButtonLabel,
    normalizePillBgAnimMode, normalizePillBgTune,
    normalizeEndpointUrl, normalizeCustomApiProvider, getAvailableLlmEndpoints,
    normalizeLockReasoning, getPersonaLockedModelId, getPersonaEndpointConfig,
    normalizePersonaVisual, normalizePersonaMode, normalizeTtsSpeechMode,
    getActivePersona, getPersonaAiHistoryAccess, getPersonaAiPersonaAccess,
    getLlmVendorIcon, getTtsVendorIcon,
    findVoicePresetEntry, getPersonasLinkedToVoice, ensureVoicePresetsNormalized,
    formatUsd3, formatCompactInt, formatAbsoluteChatDate, escapeHtml
  } = core;
  const {
    getTopSafeInsetPx, syncHeaderUI, setBottomPanel,
    isAnyPickerOpen, closePersonaPicker, closeVoicePicker
  } = ui;

  function normalizeVendorSvgSig(svgHtml) {
    if (!svgHtml || typeof svgHtml !== 'string') return '';
    return svgHtml
      .replace(/<title[\s\S]*?<\/title>/gi, '')
      .replace(/\s(?:id|aria-label|title|data-[a-z0-9_-]+)="[^"]*"/gi, '')
      .replace(/url\(#[^)]*\)/gi, 'url(#)')
      .replace(/(?:xlink:)?href="#[^"]*"/gi, 'href="#"')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function buildPersonaDropdownMetaHtml(p) {
    if (!p || typeof p !== 'object') return '';
    const explicitModelId = getPersonaLockedModelId(p);
    const linkedEntry = (typeof p.linkedVoice === 'string' && p.linkedVoice.trim())
      ? findVoicePresetEntry(p.linkedVoice.trim())
      : null;

    const icons = [];
    let llmVendorKey = '';
    let llmSig = '';

    if (explicitModelId) {
      llmVendorKey = core.getLlmVendorKey ? core.getLlmVendorKey(explicitModelId) : '';
      const llmSvg = getLlmVendorIcon(explicitModelId);
      if (llmSvg) {
        llmSig = normalizeVendorSvgSig(llmSvg);
        icons.push(llmSvg);
      }
    }

    if (linkedEntry && linkedEntry.preset) {
      const vp = linkedEntry.preset;
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const ttsVendorKey = core.getTtsVendorKey ? core.getTtsVendorKey(effectiveTtsId) : '';
      const ttsSvg = getTtsVendorIcon(effectiveTtsId);
      if (ttsSvg) {
        const ttsSig = normalizeVendorSvgSig(ttsSvg);
        const sameVendor = Boolean(
          (llmVendorKey && ttsVendorKey && llmVendorKey === ttsVendorKey) ||
          (llmSig && ttsSig && llmSig === ttsSig)
        );
        if (!sameVendor) {
          icons.push(ttsSvg);
        }
      }
    }

    if (icons.length === 0) return '';
    return icons
      .map((svg) => `<span class="mdd-persona-vendor-ico" aria-hidden="true">${svg}</span>`)
      .join('');
  }

  function getVoiceLinkedPersonaNames(voiceKey) {
    const linked = getPersonasLinkedToVoice(voiceKey);
    if (!linked || linked.length === 0) return [];
    return linked.map((entry) => ui.getPersonaDisplayName(entry.index)).filter(Boolean);
  }

  function buildVoiceDropdownLinkedPlaceholderHtml(voiceKey) {
    const names = getVoiceLinkedPersonaNames(voiceKey);
    if (names.length === 0) return '';
    const pillsHtml = names
      .map((n) => `<span class="mdd-link-pill">${escapeHtml(n)}</span>`)
      .join('');
    return `<span class="mdd-linked-group" data-voice-linked-key="${escapeHtml(voiceKey)}"><span class="mdd-link-ico" aria-hidden="true">${ICONS.linkChain}</span>${pillsHtml}</span>`;
  }

  function fitVoiceDropdownLinkedGroups() {
    if (!popoverMenu) return;
    const groups = popoverMenu.querySelectorAll('.mdd-linked-group[data-voice-linked-key]');
    if (!groups || groups.length === 0) return;

    const ctx = measureCtx || document.createElement('canvas').getContext('2d');
    const baseCs = window.getComputedStyle(popoverMenu);
    const fontFamily = (baseCs && baseCs.fontFamily) || '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    const measurePillText = (str) => {
      if (!ctx) return str.length * 6.6;
      ctx.font = `450 11.5px ${fontFamily}`;
      return ctx.measureText(str).width;
    };

    const LINK_ICO_W = 12;
    const GROUP_GAP = 4;
    const PILL_PAD_X = 16; // 7px left + 7px right + 2px safety

    groups.forEach((groupEl) => {
      const voiceKey = groupEl.dataset.voiceLinkedKey;
      const names = getVoiceLinkedPersonaNames(voiceKey);
      if (names.length === 0) {
        groupEl.innerHTML = '';
        return;
      }

      const nameRowEl = groupEl.closest('.mdd-opt-name-row');
      const voiceNameEl = nameRowEl ? nameRowEl.querySelector('.mdd-opt-voice-name') : null;
      if (!nameRowEl || !voiceNameEl) return;

      voiceNameEl.style.maxWidth = '';
      const rowAvailW = nameRowEl.clientWidth;
      if (rowAvailW <= 24) return;

      const nameCs = window.getComputedStyle(voiceNameEl);
      let voiceNameW = voiceNameEl.scrollWidth || voiceNameEl.offsetWidth || 0;
      if (ctx) {
        ctx.font = `${nameCs.fontWeight || '400'} ${nameCs.fontSize || '15px'} ${nameCs.fontFamily || fontFamily}`;
        voiceNameW = Math.ceil(ctx.measureText(voiceNameEl.textContent || '').width) + 2;
      }

      const rowGap = 7;
      const minGroupW = 104;
      const maxVoiceW = Math.max(58, rowAvailW - rowGap - minGroupW);
      if (voiceNameW > maxVoiceW) {
        voiceNameEl.style.maxWidth = `${Math.floor(maxVoiceW)}px`;
        voiceNameW = maxVoiceW;
      }

      const availForGroup = Math.max(0, Math.floor(rowAvailW - voiceNameW - rowGap));
      const availForPills = Math.max(0, availForGroup - LINK_ICO_W - GROUP_GAP);
      const n = names.length;
      const pillWidths = names.map((nm) => Math.ceil(measurePillText(nm)) + PILL_PAD_X);
      const moreWidth = (rem) => Math.ceil(measurePillText(`and ${rem} more`)) + GROUP_GAP + 3;
      const icoHtml = `<span class="mdd-link-ico" aria-hidden="true">${ICONS.linkChain}</span>`;

      let totalAll = 0;
      for (let i = 0; i < n; i++) {
        totalAll += pillWidths[i] + (i > 0 ? GROUP_GAP : 0);
      }

      if (totalAll <= availForPills) {
        groupEl.innerHTML = icoHtml + names
          .map((nm) => `<span class="mdd-link-pill">${escapeHtml(nm)}</span>`)
          .join('');
        return;
      }

      let fitCount = 0;
      for (let k = n - 1; k >= 1; k--) {
        let sumW = 0;
        for (let i = 0; i < k; i++) {
          sumW += pillWidths[i] + (i > 0 ? GROUP_GAP : 0);
        }
        const rem = n - k;
        if (sumW + moreWidth(rem) <= availForPills) {
          fitCount = k;
          break;
        }
      }

      if (fitCount >= 1) {
        const rem = n - fitCount;
        const pillsHtml = names.slice(0, fitCount)
          .map((nm) => `<span class="mdd-link-pill">${escapeHtml(nm)}</span>`)
          .join('');
        groupEl.innerHTML = `${icoHtml}${pillsHtml}<span class="mdd-link-more">and ${rem} more</span>`;
        return;
      }

      // Even the 1st persona pill is wider than the remaining row: clamp ONLY to remaining width minus "and N more" (if n > 1)
      const rem = n - 1;
      const reservedMore = rem > 0 ? moreWidth(rem) : 0;
      const maxFirstPillW = Math.floor(availForPills - reservedMore);
      if (maxFirstPillW >= 28) {
        const moreHtml = rem > 0 ? `<span class="mdd-link-more">and ${rem} more</span>` : '';
        groupEl.innerHTML = `${icoHtml}<span class="mdd-link-pill is-clamped" style="max-width:${maxFirstPillW}px">${escapeHtml(names[0])}</span>${moreHtml}`;
      } else {
        groupEl.innerHTML = `${icoHtml}<span class="mdd-link-more">${n}</span>`;
      }
    });
  }

  let openPopoverAnchorEl = null;
  let activeModelPopoverAnchorEl = null;
  const expandedModelEndpointKeys = new Set();

  function closePopover() {
    state.openPopover = null;
    state.openInfoMsgId = null;
    openPopoverAnchorEl = null;
    activeModelPopoverAnchorEl = null;
    activePersonaModelPopoverState = null;
    popoverMenu.style.maxHeight = '';
    popoverMenu.style.zIndex = '';
    popoverBackdrop.style.zIndex = '';
    popoverMenu.classList.remove('open', 'drop-up', 'gemini-model-menu', 'selector-menu', 'info-popover');
    popoverBackdrop.classList.remove('visible');
    document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open, .audio-preset-btn.open, .audio-select-btn.open, .media-mgr-tool-btn.open, .url-combo-btn.open').forEach((el) => {
      el.classList.remove('open');
    });
    document.querySelectorAll('.msg-icon-btn.info-open').forEach((el) => {
      el.classList.remove('info-open', 'active');
    });
  }

  function positionPopover(anchorEl, opts = {}) {
    const {
      align = 'left',
      dropUp = false,
      autoFlip = false,
      matchWidth = false,
      fixedWidth = null
    } = opts;

    const shellRect = appShell.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();

    const gap = 8;
    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 6);
    const bottomSafe = 16;

    const spaceAbove = Math.max(96, Math.floor(rect.top - shellRect.top - topSafe - gap));
    const spaceBelow = Math.max(96, Math.floor(shellRect.bottom - rect.bottom - bottomSafe - gap));

    popoverMenu.style.top = 'auto';
    popoverMenu.style.bottom = 'auto';
    popoverMenu.style.left = 'auto';
    popoverMenu.style.right = 'auto';
    popoverMenu.style.maxHeight = '';
    popoverMenu.style.overscrollBehavior = 'contain';
    popoverMenu.style.width = fixedWidth ? `${fixedWidth}px` : (matchWidth ? `${Math.max(rect.width, 210)}px` : 'auto');

    const naturalH = popoverMenu.scrollHeight || popoverMenu.offsetHeight || 160;
    const measuredW = fixedWidth || popoverMenu.offsetWidth || 240;

    let shouldDropUp = dropUp;
    if (autoFlip) {
      if (spaceBelow < naturalH + 10 && spaceAbove > spaceBelow) {
        shouldDropUp = true;
      }
    } else if (shouldDropUp && spaceAbove < 140 && spaceBelow > spaceAbove) {
      shouldDropUp = false;
    }

    const availH = shouldDropUp ? spaceAbove : spaceBelow;
    popoverMenu.style.maxHeight = `${availH}px`;

    if (shouldDropUp) {
      popoverMenu.classList.add('drop-up');
      const bottomOffset = Math.round(shellRect.bottom - rect.top + gap);
      popoverMenu.style.bottom = `${bottomOffset}px`;
    } else {
      popoverMenu.classList.remove('drop-up');
      popoverMenu.style.top = `${Math.round(rect.bottom - shellRect.top + gap)}px`;
    }

    if (align === 'center') {
      const leftOffset = Math.max(10, Math.round((shellRect.width - measuredW) / 2));
      popoverMenu.style.left = `${leftOffset}px`;
    } else if (align === 'right') {
      const maxRight = Math.max(10, Math.round(shellRect.width - measuredW - 10));
      const rightOffset = Math.max(10, Math.min(Math.round(shellRect.right - rect.right), maxRight));
      popoverMenu.style.right = `${rightOffset}px`;
    } else {
      let leftOffset = rect.left - shellRect.left;
      const maxLeft = shellRect.width - measuredW - 10;
      leftOffset = Math.max(10, Math.min(Math.round(leftOffset), Math.max(10, Math.round(maxLeft))));
      popoverMenu.style.left = `${leftOffset}px`;
    }
  }

  let modelSearchQuery = '';
  let personaModelSearchQuery = '';
  let activePersonaModelPopoverState = null;

  function filterModelsListByQuery(models, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return models;
    const terms = q.split(/\s+/).filter(Boolean);
    return models.filter((m) => {
      if (!m) return false;
      const hay = `${m.label || ''} ${m.id || ''} ${m.fullName || ''}`.toLowerCase();
      for (let i = 0; i < terms.length; i++) {
        if (!hay.includes(terms[i])) return false;
      }
      return true;
    });
  }

  const MDD_PLUS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
  const MDD_REFRESH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18.41 15.70A7.40 7.40 0 1 1 17.50 7.05"></path><path d="M17.50 3.25V7.05H13.70"></path></svg>';
  const MDD_SEARCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><line x1="16.65" y1="16.65" x2="21" y2="21"></line></svg>';

  function scrollPopoverToEl(targetEl) {
    const scrollHost = popoverMenu.querySelector('.mdd-scroll-body') || popoverMenu;
    if (!targetEl || !scrollHost || scrollHost.scrollHeight <= scrollHost.clientHeight) return;
    const hostRect = scrollHost.getBoundingClientRect();
    const elRect = targetEl.getBoundingClientRect();
    const relTop = (elRect.top - hostRect.top) + scrollHost.scrollTop;
    const targetTop = relTop - Math.floor((scrollHost.clientHeight - targetEl.offsetHeight) / 2);
    scrollHost.scrollTop = Math.max(0, targetTop);
  }

  function renderModelDropdownContent(preserveSearch = false) {
    const activeEp = APP.chat && typeof APP.chat.getActiveEndpointConfig === 'function'
      ? APP.chat.getActiveEndpointConfig()
      : { providerLabel: 'OpenRouter', cacheKey: 'app:openrouter', mode: 'app' };
    const availableEps = typeof getAvailableLlmEndpoints === 'function'
      ? getAvailableLlmEndpoints()
      : [activeEp];

    if (!preserveSearch) {
      modelSearchQuery = '';
    }

    // Multi-endpoint accordion UI when >1 endpoints exist (e.g. Global + Persona, or multiple global providers)
    if (availableEps.length > 1) {
      const renderMultiBody = (containerEl, q) => {
        const queryTrim = String(q || '').trim();
        let html = '';

        availableEps.forEach((ep, epIdx) => {
          const epKey = ep.cacheKey || `ep-${epIdx}`;
          const models = APP.chat && typeof APP.chat.getModelsForEndpoint === 'function'
            ? APP.chat.getModelsForEndpoint(ep)
            : [];
          const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
            ? APP.chat.getEndpointCacheEntry(ep)
            : null;
          const isLoading = Boolean(cacheEntry && cacheEntry.loading);
          const errText = (cacheEntry && cacheEntry.error) || '';
          const isActiveEp = epKey === activeEp.cacheKey;
          const filtered = filterModelsListByQuery(models, queryTrim);

          if (queryTrim && filtered.length === 0) {
            return;
          }

          const isOpen = queryTrim ? true : expandedModelEndpointKeys.has(epKey);
          const countLabel = isLoading
            ? '…'
            : (queryTrim ? `${filtered.length}` : `${models.length}`);

          let modelsHtml = '';
          if (isOpen) {
            if (isActiveEp && state.modelId && !models.some((m) => m && m.id === state.modelId) && !queryTrim) {
              const curObj = APP.chat.getCurrentModel();
              modelsHtml += `
                <button class="model-opt selected" data-select-model="${escapeHtml(state.modelId)}" data-ep-idx="${epIdx}" title="${escapeHtml(state.modelId)}">
                  <span class="mdd-opt-lead">
                    <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(state.modelId)}</span>
                    <span class="mdd-opt-label">${escapeHtml((curObj && curObj.label) || state.modelLabel || state.modelId)}</span>
                  </span>
                  ${ICONS.mddCheck}
                </button>`;
            }
            if (filtered.length === 0) {
              const emptyText = isLoading
                ? `Loading ${ep.providerLabel}…`
                : (errText || 'No models loaded — tap ↻');
              modelsHtml += `<div class="mdd-status-row"><span>${escapeHtml(emptyText)}</span></div>`;
            } else {
              filtered.forEach((m) => {
                const sel = (isActiveEp && state.modelId === m.id) ? 'selected' : '';
                modelsHtml += `
                  <button class="model-opt ${sel}" data-select-model="${escapeHtml(m.id)}" data-ep-idx="${epIdx}" title="${escapeHtml(m.id)}">
                    <span class="mdd-opt-lead">
                      <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(m.id)}</span>
                      <span class="mdd-opt-label">${escapeHtml(m.label)}</span>
                    </span>
                    ${ICONS.mddCheck}
                  </button>`;
              });
            }
          }

          html += `
            <div class="mdd-ep-group" data-ep-key="${escapeHtml(epKey)}">
              <div class="mdd-ep-row">
                <button type="button" class="mdd-ep-trigger${isActiveEp ? ' is-active-ep' : ''}${isOpen ? ' is-open' : ''}" data-toggle-ep-idx="${epIdx}" aria-expanded="${isOpen}">
                  <span class="mdd-ep-title-wrap">
                    <span class="mdd-ep-name">${escapeHtml(ep.providerLabel || ep.shortLabel || 'Endpoint')}</span>
                    <span class="mdd-ep-count">${escapeHtml(countLabel)}</span>
                  </span>
                  <span class="mdd-ep-plus" aria-hidden="true">${MDD_PLUS_SVG}</span>
                </button>
                <button type="button" class="mdd-ep-refresh${isLoading ? ' is-loading' : ''}" data-refresh-ep-idx="${epIdx}" aria-label="Refresh ${escapeHtml(ep.providerLabel || 'endpoint')}"${isLoading ? ' disabled' : ''}>${MDD_REFRESH_SVG}</button>
              </div>
              <div class="mdd-ep-models" data-ep-models-idx="${epIdx}"${isOpen ? '' : ' hidden'}>
                ${modelsHtml}
              </div>
            </div>`;
        });

        if (!html && queryTrim) {
          html = '<div class="mdd-status-row"><span>No matching models</span></div>';
        }
        containerEl.innerHTML = html;

        containerEl.querySelectorAll('[data-toggle-ep-idx]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const epIdx = Number(btn.dataset.toggleEpIdx);
            const targetEp = availableEps[epIdx];
            if (!targetEp || !targetEp.cacheKey) return;
            const willOpen = !expandedModelEndpointKeys.has(targetEp.cacheKey);
            if (willOpen) expandedModelEndpointKeys.add(targetEp.cacheKey);
            else expandedModelEndpointKeys.delete(targetEp.cacheKey);

            if (willOpen && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
              const curList = APP.chat.getModelsForEndpoint(targetEp);
              const cEntry = APP.chat.getEndpointCacheEntry(targetEp);
              const canFetchEp = targetEp.isOpenRouter ||
                (targetEp.mode === 'custom_api' && Boolean(targetEp.apiKey || (targetEp.provider === 'custom' && targetEp.baseUrl))) ||
                (targetEp.mode === 'self_host' && Boolean(targetEp.baseUrl));
              if (canFetchEp && (!Array.isArray(curList) || curList.length === 0) && !(cEntry && cEntry.loading)) {
                APP.chat.fetchModelsForEndpoint(targetEp, { showFeedback: false, force: false });
              }
            }

            renderMultiBody(containerEl, modelSearchQuery);
            if (activeModelPopoverAnchorEl) {
              positionPopover(activeModelPopoverAnchorEl, { align: 'center', fixedWidth: 268 });
            }
            if (willOpen && targetEp.cacheKey === activeEp.cacheKey) {
              requestAnimationFrame(() => {
                if (state.openPopover !== 'model') return;
                const listEl = containerEl.querySelector(`[data-ep-models-idx="${epIdx}"]`);
                const selEl = listEl ? listEl.querySelector('.model-opt.selected') : null;
                if (selEl) {
                  scrollPopoverToEl(selEl);
                }
              });
            }
          });
        });

        containerEl.querySelectorAll('[data-refresh-ep-idx]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const epIdx = Number(btn.dataset.refreshEpIdx);
            const targetEp = availableEps[epIdx];
            if (targetEp && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
              APP.chat.fetchModelsForEndpoint(targetEp, { showFeedback: true, force: true });
            }
          });
        });

        containerEl.querySelectorAll('[data-select-model]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const targetId = btn.dataset.selectModel;
            const epIdx = Number(btn.dataset.epIdx);
            const targetEp = availableEps[epIdx] || activeEp;
            const list = APP.chat && typeof APP.chat.getModelsForEndpoint === 'function'
              ? APP.chat.getModelsForEndpoint(targetEp)
              : [];
            const found = list.find((m) => m && m.id === targetId) ||
              (APP.chat && typeof APP.chat.deriveModelMeta === 'function' ? APP.chat.deriveModelMeta({ id: targetId }, targetEp) : null);
            if (!found) return;
            APP.chat.applySelectedModel(found, true, targetEp);
            closePopover();
          });
        });
      };

      const existingMultiWrap = preserveSearch ? popoverMenu.querySelector('#mddMultiEpWrap') : null;
      const existingSearch = preserveSearch ? popoverMenu.querySelector('#mddModelSearchInput') : null;
      if (existingMultiWrap && existingSearch) {
        renderMultiBody(existingMultiWrap, modelSearchQuery);
        if (activeModelPopoverAnchorEl) {
          positionPopover(activeModelPopoverAnchorEl, { align: 'center', fixedWidth: 268 });
        }
        return;
      }

      popoverMenu.innerHTML = `
        <div class="mdd-head">
          <div class="mdd-search-wrap">
            <span class="mdd-search-ico" aria-hidden="true">${MDD_SEARCH_SVG}</span>
            <input type="search" class="mdd-search-input" id="mddModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(modelSearchQuery)}" />
          </div>
        </div>
        <div class="mdd-scroll-body" id="mddMultiEpWrap"></div>`;

      const multiWrap = popoverMenu.querySelector('#mddMultiEpWrap');
      if (multiWrap) renderMultiBody(multiWrap, modelSearchQuery);

      const searchEl = popoverMenu.querySelector('#mddModelSearchInput');
      if (searchEl) {
        searchEl.addEventListener('click', (e) => e.stopPropagation());
        searchEl.addEventListener('input', () => {
          modelSearchQuery = searchEl.value || '';
          if (multiWrap) renderMultiBody(multiWrap, modelSearchQuery);
          if (activeModelPopoverAnchorEl) {
            positionPopover(activeModelPopoverAnchorEl, { align: 'center', fixedWidth: 268 });
          }
        });
      }
      return;
    }

    // Single-endpoint flat list (clean, zero extra click)
    const ep = availableEps[0] || activeEp;
    const models = APP.chat && typeof APP.chat.getModelsForEndpoint === 'function'
      ? APP.chat.getModelsForEndpoint(ep)
      : (Array.isArray(state.chatModels) ? state.chatModels : []);
    const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(ep)
      : null;
    const isSameAsActive = Boolean(ep && activeEp && ep.cacheKey === activeEp.cacheKey);
    const isLoading = Boolean((cacheEntry && cacheEntry.loading) || (isSameAsActive && state.modelsLoading));
    const errText = (cacheEntry && cacheEntry.error) || (isSameAsActive ? state.modelsError : '') || '';

    let statusText = '';
    if (isLoading) {
      statusText = `Loading ${ep.providerLabel}…`;
    } else if (errText) {
      statusText = errText;
    } else {
      statusText = `${ep.providerLabel} · ${models.length}`;
    }

    const showSearch = models.length > 8;
    const renderItemsInto = (containerEl, q) => {
      const filtered = filterModelsListByQuery(models, q);
      let itemsHtml = '';
      if (state.modelId && !models.some((m) => m && m.id === state.modelId) && !q) {
        const curObj = APP.chat.getCurrentModel();
        itemsHtml += `
          <button class="model-opt selected" data-select-model="${escapeHtml(state.modelId)}" title="${escapeHtml(state.modelId)}">
            <span class="mdd-opt-lead">
              <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(state.modelId)}</span>
              <span class="mdd-opt-label">${escapeHtml((curObj && curObj.label) || state.modelLabel || state.modelId)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      }
      if (filtered.length === 0) {
        itemsHtml += `<div class="mdd-status-row"><span>${escapeHtml(q ? 'No matching models' : (isLoading ? 'Loading…' : 'No models loaded'))}</span></div>`;
      } else {
        filtered.forEach((m) => {
          const sel = state.modelId === m.id ? 'selected' : '';
          itemsHtml += `
            <button class="model-opt ${sel}" data-select-model="${escapeHtml(m.id)}" title="${escapeHtml(m.id)}">
              <span class="mdd-opt-lead">
                <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(m.id)}</span>
                <span class="mdd-opt-label">${escapeHtml(m.label)}</span>
              </span>
              ${ICONS.mddCheck}
            </button>`;
        });
      }
      containerEl.innerHTML = itemsHtml;
      containerEl.querySelectorAll('[data-select-model]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.selectModel;
          const found = models.find((m) => m && m.id === targetId) ||
            (APP.chat && typeof APP.chat.deriveModelMeta === 'function' ? APP.chat.deriveModelMeta({ id: targetId }, ep) : null);
          if (!found) return;
          APP.chat.applySelectedModel(found, true, ep);
          closePopover();
        });
      });
    };

    const existingSearchInput = preserveSearch ? popoverMenu.querySelector('#mddModelSearchInput') : null;
    const existingItemsWrap = preserveSearch ? popoverMenu.querySelector('#mddModelItemsWrap') : null;
    const existingStatusSpan = preserveSearch ? popoverMenu.querySelector('#mddModelStatusText') : null;

    if (existingItemsWrap && existingStatusSpan && (!showSearch || existingSearchInput)) {
      existingStatusSpan.textContent = statusText;
      const existingRefBtn = popoverMenu.querySelector('#mddRefreshModelsBtn');
      if (existingRefBtn) {
        existingRefBtn.disabled = isLoading;
        existingRefBtn.classList.toggle('is-loading', isLoading);
      }
      renderItemsInto(existingItemsWrap, modelSearchQuery);
      return;
    }

    let html = '<div class="mdd-head">';
    html += `
      <div class="mdd-status-row">
        <span id="mddModelStatusText">${escapeHtml(statusText)}</span>
        <button type="button" class="mdd-refresh-btn${isLoading ? ' is-loading' : ''}" id="mddRefreshModelsBtn" aria-label="Refresh models"${isLoading ? ' disabled' : ''}>${MDD_REFRESH_SVG}</button>
      </div>`;
    if (showSearch) {
      html += `
        <div class="mdd-search-wrap">
          <span class="mdd-search-ico" aria-hidden="true">${MDD_SEARCH_SVG}</span>
          <input type="search" class="mdd-search-input" id="mddModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(modelSearchQuery)}" />
        </div>`;
    }
    html += '</div>';
    html += '<div class="mdd-scroll-body" id="mddModelItemsWrap"></div>';
    popoverMenu.innerHTML = html;

    const itemsWrap = popoverMenu.querySelector('#mddModelItemsWrap');
    if (itemsWrap) {
      renderItemsInto(itemsWrap, modelSearchQuery);
    }

    const searchEl = popoverMenu.querySelector('#mddModelSearchInput');
    if (searchEl) {
      searchEl.addEventListener('click', (e) => e.stopPropagation());
      searchEl.addEventListener('input', () => {
        modelSearchQuery = searchEl.value || '';
        if (itemsWrap) renderItemsInto(itemsWrap, modelSearchQuery);
      });
    }

    const refreshBtn = popoverMenu.querySelector('#mddRefreshModelsBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: true, force: true });
        }
      });
    }
  }

  function getDraftEndpointConfigForBlock(blockKind) {
    const d = state.personaDraft || getActivePersona() || {};
    if (blockKind === 'global') {
      return getPersonaEndpointConfig(Object.assign({}, d, {
        customModelEnabled: false,
        customApiEnabled: false,
        selfHostEnabled: false
      }));
    }
    if (blockKind === 'self_host') {
      return getPersonaEndpointConfig(Object.assign({}, d, {
        customModelEnabled: true,
        customApiEnabled: false,
        selfHostEnabled: true
      }));
    }
    return getPersonaEndpointConfig(Object.assign({}, d, {
      customModelEnabled: true,
      customApiEnabled: true,
      selfHostEnabled: false
    }));
  }

  function getLockReasoningLabel(val) {
    const norm = normalizeLockReasoning(val);
    if (!norm) return 'None';
    if (norm === 'none') return 'Off';
    const found = (ALL_THINKING_LEVELS || []).find((t) => t.id === norm);
    return found ? found.label : norm;
  }

  function getReasoningOptionsForLockedModel(modelId, epCfg) {
    const cleanId = typeof modelId === 'string' ? modelId.trim() : '';
    if (!cleanId) {
      return {
        available: true,
        levels: (ALL_THINKING_LEVELS || []).map((t) => ({
          id: t.id,
          label: t.id === 'none' ? 'Off' : t.label
        }))
      };
    }
    const list = APP.chat && typeof APP.chat.getModelsForEndpoint === 'function'
      ? APP.chat.getModelsForEndpoint(epCfg)
      : [];
    const found = list.find((m) => m && m.id === cleanId) ||
      (APP.chat && typeof APP.chat.deriveModelMeta === 'function' ? APP.chat.deriveModelMeta({ id: cleanId }, epCfg) : null);
    const levels = APP.chat && typeof APP.chat.getAvailableThinkingLevels === 'function'
      ? APP.chat.getAvailableThinkingLevels(found)
      : [{ id: 'none', label: 'None' }];
    const hasReasoning = Boolean(found && found.supportsReasoning) && !(levels.length <= 1 && levels[0].id === 'none');
    if (!hasReasoning) {
      return { available: false, levels: [] };
    }
    return {
      available: true,
      levels: levels.map((t) => ({
        id: t.id,
        label: t.id === 'none' ? 'Off' : t.label
      }))
    };
  }

  function renderPersonaLockModelPopover(blockKind, anchorEl, preserveSearch = false) {
    const isGlobal = blockKind === 'global';
    const isSelfHost = blockKind === 'self_host';
    const ep = getDraftEndpointConfigForBlock(blockKind);
    const models = APP.chat && typeof APP.chat.getModelsForEndpoint === 'function'
      ? APP.chat.getModelsForEndpoint(ep)
      : [];
    const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(ep)
      : null;
    const isLoading = Boolean(cacheEntry && cacheEntry.loading);
    const errText = (cacheEntry && cacheEntry.error) || '';
    const fieldKey = isGlobal ? 'linkedModel' : (isSelfHost ? 'selfHostModel' : 'customApiModel');
    const reasonFieldKey = isGlobal ? 'linkedReasoning' : (isSelfHost ? 'selfHostReasoning' : 'customApiReasoning');
    const curLocked = (state.personaDraft && typeof state.personaDraft[fieldKey] === 'string')
      ? state.personaDraft[fieldKey].trim()
      : '';

    if (!preserveSearch) {
      personaModelSearchQuery = '';
    }

    const statusText = isLoading
      ? `Loading ${ep.providerLabel}…`
      : (errText || `${ep.providerLabel} · ${models.length}`);

    const showSearch = models.length > 8;
    const renderItemsInto = (containerEl, q) => {
      const filtered = filterModelsListByQuery(models, q);
      let itemsHtml = '';
      if (!q) {
        itemsHtml += `
          <button class="model-opt ${!curLocked ? 'selected' : ''}" data-select-persona-lock-model="">
            <span>None</span>
            ${ICONS.mddCheck}
          </button>`;
        if (curLocked && !models.some((m) => m && m.id === curLocked)) {
          itemsHtml += `
            <button class="model-opt selected" data-select-persona-lock-model="${escapeHtml(curLocked)}" title="${escapeHtml(curLocked)}">
              <span class="mdd-opt-lead">
                <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(curLocked)}</span>
                <span class="mdd-opt-label">${escapeHtml(ui.getModelDisplayLabel(curLocked, ep))}</span>
              </span>
              ${ICONS.mddCheck}
            </button>`;
        }
      }
      if (filtered.length === 0 && q) {
        itemsHtml += '<div class="mdd-status-row"><span>No matching models</span></div>';
      } else {
        filtered.forEach((m) => {
          if (!m || !m.id) return;
          const sel = curLocked === m.id ? 'selected' : '';
          itemsHtml += `
            <button class="model-opt ${sel}" data-select-persona-lock-model="${escapeHtml(m.id)}" title="${escapeHtml(m.id)}">
              <span class="mdd-opt-lead">
                <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(m.id)}</span>
                <span class="mdd-opt-label">${escapeHtml(m.label || m.id)}</span>
              </span>
              ${ICONS.mddCheck}
            </button>`;
        });
      }
      containerEl.innerHTML = itemsHtml;
      containerEl.querySelectorAll('[data-select-persona-lock-model]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextId = btn.dataset.selectPersonaLockModel || '';
          state.personaDraft[fieldKey] = nextId;
          // Reset locked reasoning when model is cleared (global) or incompatible with newly locked model
          if (isGlobal && !nextId) {
            state.personaDraft[reasonFieldKey] = '';
          } else {
            const curReason = normalizeLockReasoning(state.personaDraft[reasonFieldKey]);
            if (curReason) {
              const effModelForReason = isSelfHost
                ? ((state.personaDraft.selfHostManualModel || '').trim() || nextId)
                : nextId;
              const rInfo = getReasoningOptionsForLockedModel(effModelForReason, ep);
              if (!rInfo.available || !rInfo.levels.some((l) => l.id === curReason)) {
                state.personaDraft[reasonFieldKey] = '';
              }
            }
          }
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    };

    const existingSearchInput = preserveSearch ? popoverMenu.querySelector('#personaModelSearchInput') : null;
    const existingItemsWrap = preserveSearch ? popoverMenu.querySelector('#personaModelItemsWrap') : null;
    const existingStatusSpan = preserveSearch ? popoverMenu.querySelector('#personaModelStatusText') : null;

    if (existingItemsWrap && existingStatusSpan && (!showSearch || existingSearchInput)) {
      existingStatusSpan.textContent = statusText;
      const existingRefBtn = popoverMenu.querySelector('#personaLockModelRefreshBtn');
      if (existingRefBtn) {
        existingRefBtn.disabled = isLoading;
        existingRefBtn.classList.toggle('is-loading', isLoading);
      }
      renderItemsInto(existingItemsWrap, personaModelSearchQuery);
      return;
    }

    let html = '<div class="mdd-head">';
    html += `
      <div class="mdd-status-row">
        <span id="personaModelStatusText">${escapeHtml(statusText)}</span>
        <button type="button" class="mdd-refresh-btn${isLoading ? ' is-loading' : ''}" id="personaLockModelRefreshBtn" aria-label="Refresh models"${isLoading ? ' disabled' : ''}>${MDD_REFRESH_SVG}</button>
      </div>`;
    if (showSearch) {
      html += `
        <div class="mdd-search-wrap">
          <span class="mdd-search-ico" aria-hidden="true">${MDD_SEARCH_SVG}</span>
          <input type="search" class="mdd-search-input" id="personaModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(personaModelSearchQuery)}" />
        </div>`;
    }
    html += '</div>';
    html += '<div class="mdd-scroll-body" id="personaModelItemsWrap"></div>';
    popoverMenu.innerHTML = html;

    const itemsWrap = popoverMenu.querySelector('#personaModelItemsWrap');
    if (itemsWrap) {
      renderItemsInto(itemsWrap, personaModelSearchQuery);
    }

    const searchEl = popoverMenu.querySelector('#personaModelSearchInput');
    if (searchEl) {
      searchEl.addEventListener('click', (e) => e.stopPropagation());
      searchEl.addEventListener('input', () => {
        personaModelSearchQuery = searchEl.value || '';
        if (itemsWrap) renderItemsInto(itemsWrap, personaModelSearchQuery);
      });
    }

    const refreshBtn = popoverMenu.querySelector('#personaLockModelRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: true, force: true });
        }
      });
    }

    if (!preserveSearch && anchorEl) {
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 268 });
    }
  }

  function renderThinkingDropdownContent() {
    const curModel = APP.chat.getCurrentModel();
    const availableLevels = APP.chat.getAvailableThinkingLevels(curModel);
    const hasThinking = !(availableLevels.length <= 1 && availableLevels[0].id === 'none');
    const thinkObj = availableLevels.find((t) => t.id === state.thinking)
      || availableLevels.find((t) => t.id === 'none')
      || availableLevels[0];
    const currentLabel = (!hasThinking || state.thinking === 'none' || !thinkObj) ? 'None' : thinkObj.label;

    const flexAvailable = Boolean(curModel && curModel.supportsFlex);
    const flexOn = flexAvailable && state.flexEnabled;
    const flexClass = !flexAvailable ? 'is-disabled' : (flexOn ? 'is-on' : '');
    const flexText = !flexAvailable ? 'Flex : N/A' : (flexOn ? 'Flex : On' : 'Flex : Off');

    let html = `
      <div class="mdd-head">
        <div class="mdd-status-row">
          <span>Thinking level · ${escapeHtml(currentLabel)}</span>
        </div>
      </div>
      <div class="mdd-scroll-body">`;

    availableLevels.forEach((t) => {
      const sel = (state.thinking === t.id || (!hasThinking && t.id === 'none')) ? 'selected' : '';
      html += `
        <button class="model-opt ${sel}" data-select-think="${escapeHtml(t.id)}">
          <span>${escapeHtml(t.label)}</span>
          ${ICONS.mddCheck}
        </button>`;
    });

    html += `
      <div class="mdd-sep" role="separator"></div>
      <button class="mdd-flex-item ${flexClass}" id="mddFlexToggle" role="switch" aria-checked="${flexOn}" ${!flexAvailable ? 'aria-disabled="true"' : ''}>
        <span class="mdd-flex-left">
          <span class="mdd-flex-icon" aria-hidden="true">${ICONS.flexBolt}</span>
          <span>${flexText}</span>
        </span>
        ${flexOn ? ICONS.mddCheck : ''}
      </button>`;

    html += '</div>';
    popoverMenu.innerHTML = html;

    popoverMenu.querySelectorAll('[data-select-think]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.thinking = btn.dataset.selectThink;
        syncHeaderUI();
        persistSettings();
        closePopover();
      });
    });

    const flexBtn = document.getElementById('mddFlexToggle');
    if (flexBtn) {
      flexBtn.addEventListener('click', () => {
        if (!flexAvailable) return;
        state.flexEnabled = !state.flexEnabled;
        persistSettings();
        renderThinkingDropdownContent();
      });
    }
  }

  function openPopover(type, anchorEl, payload = null) {
    if (state.micState !== 'idle' || state.micStarting) return;

    if (ui.isVoicePresetContextMenuOpen && ui.isVoicePresetContextMenuOpen()) {
      ui.closeVoicePresetContextMenu();
    }
    if (isAnyPickerOpen()) {
      closePersonaPicker();
      closeVoicePicker();
    }

    if (type === 'info' && state.openPopover === 'info' && payload && state.openInfoMsgId === payload.id) {
      closePopover();
      return;
    }
    if (type === 'urlPreset' && state.openPopover === 'urlPreset' && openPopoverAnchorEl === anchorEl) {
      closePopover();
      return;
    }
    if (type !== 'info' && type !== 'urlPreset' && state.openPopover === type) {
      closePopover();
      return;
    }

    if (type === 'model' || type === 'thinking' || type === 'info') {
      setBottomPanel(null);
    }

    closePopover();
    state.openPopover = type;
    openPopoverAnchorEl = anchorEl || null;

    if (anchorEl && anchorEl.closest && anchorEl.closest('.drawer')) {
      popoverBackdrop.style.zIndex = '84';
      popoverMenu.style.zIndex = '86';
    }

    if (type === 'model') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      activeModelPopoverAnchorEl = anchorEl;
      expandedModelEndpointKeys.clear();
      renderModelDropdownContent();
      positionPopover(anchorEl, { align: 'center', fixedWidth: 268 });

      const avail = typeof getAvailableLlmEndpoints === 'function' ? getAvailableLlmEndpoints() : [];
      if (avail.length === 1 && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
        const onlyEp = avail[0];
        const entry = APP.chat.getEndpointCacheEntry ? APP.chat.getEndpointCacheEntry(onlyEp) : null;
        const canFetchOnly = onlyEp && (
          onlyEp.isOpenRouter ||
          (onlyEp.mode === 'custom_api' && Boolean(onlyEp.apiKey || (onlyEp.provider === 'custom' && onlyEp.baseUrl))) ||
          (onlyEp.mode === 'self_host' && Boolean(onlyEp.baseUrl))
        );
        if (canFetchOnly && (!entry || (!entry.loading && (!Array.isArray(entry.models) || entry.models.length === 0) && !entry.error))) {
          APP.chat.fetchModelsForEndpoint(onlyEp, { showFeedback: false, force: false });
        }
      }
    }

    if (type === 'urlPreset') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const targetId = anchorEl.dataset.urlTarget || '';
      const kind = anchorEl.dataset.urlKind || 'llm';
      const targetInput = targetId ? document.getElementById(targetId) : null;
      const normOpts = (kind === 'llm' || kind === 'all') ? { forOpenAiCompat: true } : (kind === 'tts' ? { forNativeGemini: true } : null);
      const curUrl = normalizeEndpointUrl((targetInput && targetInput.value) || '', normOpts);
      const list = (PROVIDER_URL_PRESETS && PROVIDER_URL_PRESETS[kind])
        || (PROVIDER_URL_PRESETS && PROVIDER_URL_PRESETS.llm)
        || [];

      let html = '<div class="mdd-list">';
      list.forEach((p) => {
        const pUrl = normalizeEndpointUrl(p.url || '', normOpts);
        const sel = curUrl.toLowerCase() === pUrl.toLowerCase() ? 'selected' : '';
        const sub = p.url ? p.url.replace(/^https?:\/\//i, '') : 'Detect automatically from key';
        html += `
          <button class="model-opt has-sub ${sel}" type="button" data-pick-url-preset="${escapeHtml(p.url || '')}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(p.label)}</span>
              <span class="model-opt-sub">${escapeHtml(sub)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 272 });

      popoverMenu.querySelectorAll('[data-pick-url-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pickedUrl = btn.dataset.pickUrlPreset || '';
          if (targetInput) {
            targetInput.value = pickedUrl;
            targetInput.dispatchEvent(new Event('input', { bubbles: true }));
            targetInput.dispatchEvent(new Event('change', { bubbles: true }));
          }
          closePopover();
        });
      });
    }

    if (type === 'voiceSelfHostVoice') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const renderShVoiceList = () => {
        const shUrl = (state.voiceDraft && state.voiceDraft.selfHostUrl) || '';
        const curVoice = (state.voiceDraft && state.voiceDraft.selfHostVoice) || '';
        const voices = (APP.tts && typeof APP.tts.getSelfHostVoices === 'function')
          ? APP.tts.getSelfHostVoices(shUrl)
          : [];
        let html = '<div class="mdd-list">';
        html += `
          <div class="mdd-status-row">
            <span>Self-Host voices · ${voices.length}</span>
            <button type="button" class="mdd-refresh-btn" id="mddShVoicesRefreshBtn">↻</button>
          </div>`;
        if (voices.length === 0) {
          html += '<div class="mdd-status-row"><span>No fetched voices — enter ID manually or tap ↻</span></div>';
        } else {
          voices.forEach((v) => {
            const sel = (curVoice === v.id || curVoice === v.name) ? 'selected' : '';
            html += `
              <button class="model-opt ${sel}" type="button" data-pick-sh-voice="${escapeHtml(v.id)}">
                <span>${escapeHtml(v.name)}</span>
                ${ICONS.mddCheck}
              </button>`;
          });
        }
        html += '</div>';
        popoverMenu.innerHTML = html;
        positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 256 });

        const refBtn = popoverMenu.querySelector('#mddShVoicesRefreshBtn');
        if (refBtn) {
          refBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (APP.tts && typeof APP.tts.fetchSelfHostVoices === 'function') {
              refBtn.disabled = true;
              await APP.tts.fetchSelfHostVoices(
                state.voiceDraft && state.voiceDraft.selfHostUrl,
                state.voiceDraft && state.voiceDraft.selfHostApiKey,
                { showFeedback: true }
              );
              if (state.openPopover === 'voiceSelfHostVoice') renderShVoiceList();
            }
          });
        }
        popoverMenu.querySelectorAll('[data-pick-sh-voice]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const nextV = btn.dataset.pickShVoice || '';
            if (nextV !== state.voiceDraft.selfHostVoice) {
              if (ui.stopTtsOnManualVoiceChange) ui.stopTtsOnManualVoiceChange('manual_voice_change');
            }
            state.voiceDraft.selfHostVoice = nextV;
            if (ui.syncAudioPanelUI) ui.syncAudioPanelUI();
            persistSettings();
            closePopover();
          });
        });
      };
      renderShVoiceList();
    }

    if (type === 'thinking') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      renderThinkingDropdownContent();
      positionPopover(anchorEl, { align: 'center', fixedWidth: 268 });
    }

    if (type === 'voicePreset') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const keys = Object.keys(state.voicePresets || {});
      let html = '<div class="mdd-list has-wide-icons">';
      keys.forEach((key) => {
        const p = state.voicePresets[key];
        const label = (p && p.name && p.name.trim()) ? p.name.trim() : key;
        const effTtsId = inferPresetTtsId(p, state.ttsId);
        const linkedHtml = buildVoiceDropdownLinkedPlaceholderHtml(key);
        const sel = state.activeVoicePreset === key ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-voice-preset="${escapeHtml(key)}">
            <span class="mdd-opt-lead">
              <span class="mdd-vendor-ico" aria-hidden="true">${getTtsVendorIcon(effTtsId)}</span>
              <span class="mdd-opt-name-row">
                <span class="mdd-opt-voice-name">${escapeHtml(label)}</span>
                ${linkedHtml}
              </span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      const rowEl = anchorEl.closest && anchorEl.closest('.audio-preset-row');
      const popW = rowEl ? Math.round(rowEl.getBoundingClientRect().width) : null;
      positionPopover(anchorEl, { align: 'center', dropUp: false, autoFlip: true, matchWidth: !popW, fixedWidth: popW });
      fitVoiceDropdownLinkedGroups();
      requestAnimationFrame(() => {
        if (state.openPopover === 'voicePreset') fitVoiceDropdownLinkedGroups();
      });

      popoverMenu.querySelectorAll('[data-select-voice-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (ui.selectVoicePresetByKey) ui.selectVoicePresetByKey(btn.dataset.selectVoicePreset);
          closePopover();
        });
      });
    }

    if (type === 'personaPreset') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const list = Array.isArray(state.personas) ? state.personas : [];
      let html = '<div class="mdd-list">';
      list.forEach((p, idx) => {
        const label = ui.getPersonaDisplayName(idx);
        const metaHtml = buildPersonaDropdownMetaHtml(p);
        const sel = state.activePersonaIndex === idx ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-idx="${idx}">
            <span class="mdd-opt-label">${escapeHtml(label)}</span>
            ${metaHtml ? `<span class="mdd-persona-meta" aria-hidden="true">${metaHtml}</span>` : ''}
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      const rowEl = anchorEl.closest && anchorEl.closest('.audio-preset-row');
      const popW = rowEl ? Math.round(rowEl.getBoundingClientRect().width) : null;
      positionPopover(anchorEl, { align: 'center', dropUp: false, autoFlip: true, matchWidth: !popW, fixedWidth: popW });

      popoverMenu.querySelectorAll('[data-select-persona-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (ui.selectPersonaByIndex) ui.selectPersonaByIndex(Number(btn.dataset.selectPersonaIdx));
          closePopover();
        });
      });
    }

    if (type === 'personaMode') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curMode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
      const opts = Array.isArray(PERSONA_MODES) ? PERSONA_MODES : [
        { id: 'roleplay', label: 'Roleplay' },
        { id: 'workspace', label: 'Workspace' }
      ];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curMode === opt.id ? 'selected' : '';
        const sub = opt.id === 'workspace'
          ? 'Mandate, Knowledge Graph, Circuit 2 tool'
          : 'Character card, zero-latency voice lore';
        html += `
          <button class="model-opt has-sub ${sel}" type="button" data-select-persona-mode="${escapeHtml(opt.id)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(opt.label)}</span>
              <span class="model-opt-sub">${escapeHtml(sub)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 256 });

      popoverMenu.querySelectorAll('[data-select-persona-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = normalizePersonaMode(btn.dataset.selectPersonaMode);
          const prevMode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
          state.personaDraft.mode = nextMode;
          if (nextMode !== prevMode) {
            if (nextMode === 'workspace') {
              state.personaDraft.loreToolEnabled = true;
              state.personaDraft.loreStickyTurns = 4;
              if (normalizeTtsSpeechMode(state.personaDraft.ttsSpeechMode) === 'dialogue_only') {
                state.personaDraft.ttsSpeechMode = 'summary_only';
              }
            } else {
              state.personaDraft.loreToolEnabled = false;
              state.personaDraft.loreStickyTurns = 3;
              if (normalizeTtsSpeechMode(state.personaDraft.ttsSpeechMode) === 'summary_only') {
                state.personaDraft.ttsSpeechMode = 'dialogue_only';
              }
            }
          }
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaTtsSpeech') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curSpeech = normalizeTtsSpeechMode(state.personaDraft && state.personaDraft.ttsSpeechMode);
      const opts = Array.isArray(TTS_SPEECH_MODES) ? TTS_SPEECH_MODES : [
        { id: 'all', label: 'All text' },
        { id: 'dialogue_only', label: 'Dialogue only' },
        { id: 'summary_only', label: 'Summary only' }
      ];
      const descMap = {
        all: 'Show & speak full response',
        dialogue_only: 'Strip all non-speech narration in chat & voice',
        summary_only: 'Speak summary only; skip tables & lists in voice'
      };
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curSpeech === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt has-sub ${sel}" type="button" data-select-persona-speech="${escapeHtml(opt.id)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(opt.label)}</span>
              <span class="model-opt-sub">${escapeHtml(descMap[opt.id] || '')}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 256 });

      popoverMenu.querySelectorAll('[data-select-persona-speech]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const prevSpeech = normalizeTtsSpeechMode(state.personaDraft && state.personaDraft.ttsSpeechMode);
          const nextSpeech = normalizeTtsSpeechMode(btn.dataset.selectPersonaSpeech);
          state.personaDraft.ttsSpeechMode = nextSpeech;
          if (nextSpeech !== prevSpeech) {
            if (ui.stopTtsOnManualVoiceChange) ui.stopTtsOnManualVoiceChange('manual_speech_filter_change');
          }
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'loreNodeMenu' && payload && payload.nodeId) {
      const node = ui.findLoreNodeInActiveTree ? ui.findLoreNodeInActiveTree(payload.nodeId) : null;
      if (!node) {
        closePopover();
        return;
      }
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');

      const logicLabels = {
        and_any: 'AND ANY',
        and_all: 'AND ALL',
        not_any: 'NOT ANY',
        not_all: 'NOT ALL'
      };
      const curLogicLbl = logicLabels[node.selectiveLogic] || 'AND ANY';

      let html = '<div class="mdd-list">';
      html += `<button class="model-opt" type="button" data-lore-act="edit-content"><span>Edit Content</span></button>`;
      html += `<button class="model-opt" type="button" data-lore-act="edit-title"><span>Edit Title</span></button>`;
      html += `<button class="model-opt" type="button" data-lore-act="edit-keys"><span>Trigger Keys (${(node.keys || []).length})</span></button>`;
      html += `<button class="model-opt" type="button" data-lore-act="edit-sec-keys"><span>Secondary Keys (${(node.secondaryKeys || []).length})</span></button>`;
      html += `<button class="model-opt" type="button" data-lore-act="edit-links"><span>Links (${(node.links || []).length})</span></button>`;
      html += `<button class="model-opt" type="button" data-lore-act="edit-summary"><span>Edit Summary</span></button>`;
      html += '<div class="ctx-sep" role="separator"></div>';
      html += `<button class="model-opt ${node.enabled !== false ? 'selected' : ''}" type="button" data-lore-act="toggle-enabled"><span>Enabled</span>${ICONS.mddCheck}</button>`;
      html += `<button class="model-opt ${node.constant ? 'selected' : ''}" type="button" data-lore-act="toggle-constant"><span>Always On (Constant)</span>${ICONS.mddCheck}</button>`;
      html += `<button class="model-opt ${node.hidden ? 'selected' : ''}" type="button" data-lore-act="toggle-hidden"><span>Hidden from Index</span>${ICONS.mddCheck}</button>`;
      html += `<button class="model-opt ${node.selective ? 'selected' : ''}" type="button" data-lore-act="toggle-selective"><span>Selective (${escapeHtml(curLogicLbl)})</span>${ICONS.mddCheck}</button>`;
      if (node.selective) {
        html += `<button class="model-opt" type="button" data-lore-act="cycle-logic"><span>Logic: ${escapeHtml(curLogicLbl)}</span></button>`;
      }
      html += `<button class="model-opt ${node.useRegex ? 'selected' : ''}" type="button" data-lore-act="toggle-regex"><span>Regex Keys</span>${ICONS.mddCheck}</button>`;
      html += '</div>';

      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 238 });

      popoverMenu.querySelectorAll('[data-lore-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.loreAct;
          const targetId = payload.nodeId;
          closePopover();
          if (ui.handleLoreNodeMenuAction) ui.handleLoreNodeMenuAction(targetId, act);
        });
      });
    }

    if (type === 'personaCustomApiProvider') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curProv = normalizeCustomApiProvider(state.personaDraft && state.personaDraft.customApiProvider);
      let html = '<div class="mdd-list">';
      (CUSTOM_API_PROVIDERS || []).forEach((prov) => {
        const sel = curProv === prov.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" type="button" data-select-custom-api-provider="${escapeHtml(prov.id)}">
            <span>${escapeHtml(prov.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-custom-api-provider]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.personaDraft.customApiProvider = normalizeCustomApiProvider(btn.dataset.selectCustomApiProvider);
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
          const ep = getDraftEndpointConfigForBlock('custom_api');
          if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.apiKey || (ep.provider === 'custom' && ep.baseUrl))) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        });
      });
    }

    if (type === 'personaLockModel' || type === 'personaCustomApiModel' || type === 'personaSelfHostModel') {
      const blockKind = type === 'personaLockModel'
        ? 'global'
        : (type === 'personaSelfHostModel' ? 'self_host' : 'custom_api');
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      activePersonaModelPopoverState = { type, blockKind, anchorEl };
      renderPersonaLockModelPopover(blockKind, anchorEl, false);

      const ep = getDraftEndpointConfigForBlock(blockKind);
      const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
        ? APP.chat.getEndpointCacheEntry(ep)
        : null;
      const canFetch = ep.isOpenRouter || (ep.mode === 'custom_api' ? Boolean(ep.apiKey || (ep.provider === 'custom' && ep.baseUrl)) : Boolean(ep.baseUrl));
      if (canFetch && (!cacheEntry || (!cacheEntry.loading && (!Array.isArray(cacheEntry.models) || cacheEntry.models.length === 0) && !cacheEntry.error))) {
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      }
    }

    if (type === 'personaLockReasoning' || type === 'personaCustomApiReasoning' || type === 'personaSelfHostReasoning') {
      const isGlobal = type === 'personaLockReasoning';
      const isSelfHost = type === 'personaSelfHostReasoning';
      const blockKind = isGlobal ? 'global' : (isSelfHost ? 'self_host' : 'custom_api');
      const reasonKey = isGlobal ? 'linkedReasoning' : (isSelfHost ? 'selfHostReasoning' : 'customApiReasoning');
      const ep = getDraftEndpointConfigForBlock(blockKind);
      const lockedModelId = isGlobal
        ? (state.personaDraft.linkedModel || '').trim()
        : (isSelfHost
          ? ((state.personaDraft.selfHostManualModel || '').trim() || (state.personaDraft.selfHostModel || '').trim())
          : (state.personaDraft.customApiModel || '').trim());
      if (isGlobal && !lockedModelId) {
        closePopover();
        return;
      }
      const rInfo = getReasoningOptionsForLockedModel(lockedModelId, ep);
      if (isGlobal && !rInfo.available) {
        closePopover();
        return;
      }
      const curReason = normalizeLockReasoning(state.personaDraft && state.personaDraft[reasonKey]);

      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');

      let html = '<div class="mdd-list">';
      html += `
        <button class="model-opt ${!curReason ? 'selected' : ''}" type="button" data-select-lock-reasoning="">
          <span>None</span>
          ${ICONS.mddCheck}
        </button>`;
      if (rInfo.available && rInfo.levels.length > 0) {
        rInfo.levels.forEach((lvl) => {
          const sel = curReason === lvl.id ? 'selected' : '';
          html += `
            <button class="model-opt ${sel}" type="button" data-select-lock-reasoning="${escapeHtml(lvl.id)}">
              <span>${escapeHtml(lvl.label)}</span>
              ${ICONS.mddCheck}
            </button>`;
        });
      }
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-lock-reasoning]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.personaDraft[reasonKey] = normalizeLockReasoning(btn.dataset.selectLockReasoning);
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaLinkVoice') {
      ensureVoicePresetsNormalized(state.voicePresets);
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curLinkedRaw = (state.personaDraft && typeof state.personaDraft.linkedVoice === 'string')
        ? state.personaDraft.linkedVoice.trim()
        : '';
      const curLinkedEntry = curLinkedRaw ? findVoicePresetEntry(curLinkedRaw) : null;
      const curLinkedKey = curLinkedEntry ? curLinkedEntry.key : '';
      const keys = Object.keys(state.voicePresets || {});
      let html = '<div class="mdd-list">';
      html += `
        <button class="model-opt ${!curLinkedKey ? 'selected' : ''}" data-select-persona-link-voice="">
          <span>None</span>
          ${ICONS.mddCheck}
        </button>`;
      keys.forEach((key) => {
        const vp = state.voicePresets[key];
        const vpId = (vp && typeof vp.id === 'string' && vp.id.trim()) ? vp.id.trim() : key;
        const label = ui.getPresetDisplayName(key);
        const linkedHtml = buildVoiceDropdownLinkedPlaceholderHtml(key);
        const sel = curLinkedKey === key ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-link-voice="${escapeHtml(vpId)}">
            <span class="mdd-opt-name-row">
              <span class="mdd-opt-voice-name">${escapeHtml(label)}</span>
              ${linkedHtml}
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      const shellW = appShell ? Math.round(appShell.getBoundingClientRect().width) : 390;
      const plvW = Math.min(316, Math.max(Math.round(anchorEl.getBoundingClientRect().width), Math.min(276, shellW - 32)));
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: plvW });
      fitVoiceDropdownLinkedGroups();
      requestAnimationFrame(() => {
        if (state.openPopover === 'personaLinkVoice') fitVoiceDropdownLinkedGroups();
      });

      popoverMenu.querySelectorAll('[data-select-persona-link-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.personaDraft.linkedVoice = btn.dataset.selectPersonaLinkVoice || '';
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaOtherAccess') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curAccess = getPersonaAiPersonaAccess();
      const opts = Array.isArray(AI_PERSONA_ACCESS_OPTIONS) ? AI_PERSONA_ACCESS_OPTIONS : [
        { id: 'off', label: 'None' },
        { id: 'read', label: 'Read only' },
        { id: 'read_write', label: 'Write and read' }
      ];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curAccess === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-other="${escapeHtml(opt.id)}">
            <span>${escapeHtml(opt.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-persona-other]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextVal = normalizeAiPersonaAccess(btn.dataset.selectPersonaOther);
          state.personaDraft.aiPersonaAccess = nextVal;
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaHistoryAccess') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curAccess = getPersonaAiHistoryAccess();
      const opts = Array.isArray(AI_HISTORY_ACCESS_OPTIONS) ? AI_HISTORY_ACCESS_OPTIONS : [
        { id: 'off', label: 'Never' },
        { id: 'read', label: 'Read only' },
        { id: 'read_write', label: 'Write and read' }
      ];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curAccess === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-history="${escapeHtml(opt.id)}">
            <span>${escapeHtml(opt.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-persona-history]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextVal = normalizeAiHistoryAccess(btn.dataset.selectPersonaHistory);
          state.personaDraft.aiHistoryAccess = nextVal;
          state.aiHistoryAccess = getPersonaAiHistoryAccess();
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaAnimMode') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curTune = normalizePillBgTune(state.pillBgTune);
      const opts = Array.isArray(PILL_BG_ANIM_MODES) ? PILL_BG_ANIM_MODES : [
        { id: 'voice', label: 'Voice-reactive' },
        { id: 'breath', label: 'Breath' }
      ];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curTune.animMode === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" type="button" data-select-pill-anim-mode="${escapeHtml(opt.id)}">
            <span>${escapeHtml(opt.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-pill-anim-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = normalizePillBgAnimMode(btn.dataset.selectPillAnimMode);
          const nextTune = normalizePillBgTune(state.pillBgTune);
          nextTune.animMode = nextMode;
          state.pillBgTune = nextTune;
          persistSettings(true);
          closePopover();
        });
      });
    }

    if (type === 'personaAvatar' || type === 'personaBg') {
      const isAvatar = type === 'personaAvatar';
      const fieldKey = isAvatar ? 'avatar' : 'pillBg';
      const curVisual = normalizePersonaVisual(state.personaDraft && state.personaDraft[fieldKey]);
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');

      let html = '<div class="mdd-list">';
      html += `
        <button class="model-opt ${!curVisual ? 'selected' : ''}" type="button" data-persona-visual-none="1">
          <span>None</span>
          ${ICONS.mddCheck}
        </button>`;
      html += '<div class="ctx-sep" role="separator"></div>';
      html += `
        <button class="model-opt" type="button" id="popoverPersonaVisualLoadBtn">
          <span>Load from file…</span>
          <span class="mdd-flex-icon" aria-hidden="true">${ICONS.import || ''}</span>
        </button>`;
      html += '</div>';

      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      const noneBtn = popoverMenu.querySelector('[data-persona-visual-none]');
      if (noneBtn) {
        noneBtn.addEventListener('click', () => {
          state.personaDraft[fieldKey] = null;
          if (ui.syncPersonaUI) ui.syncPersonaUI();
          persistSettings();
          closePopover();
        });
      }

      const loadBtn = document.getElementById('popoverPersonaVisualLoadBtn');
      if (loadBtn) {
        loadBtn.addEventListener('click', () => {
          closePopover();
          const fileInput = isAvatar ? personaAvatarFileInput : personaBgFileInput;
          if (fileInput) {
            fileInput.value = '';
            fileInput.click();
          }
        });
      }
    }

    if (type === 'pinLock') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curMode = normalizePinMode(state.pinMode);
      const modes = Array.isArray(PIN_LOCK_MODES) ? PIN_LOCK_MODES : [
        { id: 'none', label: 'None', digits: 0 },
        { id: '4', label: '4-Digit', digits: 4 },
        { id: '6', label: '6-Digit', digits: 6 }
      ];
      let html = '<div class="mdd-list">';
      modes.forEach((m) => {
        const sel = curMode === m.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" type="button" data-select-pin-mode="${escapeHtml(m.id)}">
            <span>${escapeHtml(m.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-pin-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = normalizePinMode(btn.dataset.selectPinMode);
          closePopover();
          if (APP.drawer && typeof APP.drawer.handlePinModeSelect === 'function') {
            APP.drawer.handlePinModeSelect(nextMode);
          }
        });
      });
    }

    if (type === 'mediaSort') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curSort = (APP.drawer && typeof APP.drawer.getMediaSort === 'function')
        ? APP.drawer.getMediaSort()
        : 'newest';
      const sortOpts = [
        { id: 'newest', label: 'Newest' },
        { id: 'oldest', label: 'Oldest' },
        { id: 'largest', label: 'Largest' }
      ];
      let html = '<div class="mdd-list">';
      sortOpts.forEach((opt) => {
        const sel = curSort === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" type="button" data-select-media-sort="${escapeHtml(opt.id)}">
            <span>${escapeHtml(opt.label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-media-sort]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextSort = btn.dataset.selectMediaSort || 'newest';
          closePopover();
          if (APP.drawer && typeof APP.drawer.setMediaSort === 'function') {
            APP.drawer.setMediaSort(nextSort);
          }
        });
      });
    }

    if (type === 'mediaSelect') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const presets = (APP.drawer && typeof APP.drawer.getMediaSelectPresets === 'function')
        ? APP.drawer.getMediaSelectPresets()
        : [];
      const hasSel = Boolean(APP.drawer && typeof APP.drawer.hasMediaSelection === 'function' && APP.drawer.hasMediaSelection());
      const fmtBytes = (APP.backup && typeof APP.backup.formatBytes === 'function')
        ? APP.backup.formatBytes
        : (b) => `${b} B`;

      let html = '<div class="mdd-list">';
      if (!Array.isArray(presets) || presets.length === 0) {
        html += '<div class="mdd-status-row"><span>No files in folder</span></div>';
      } else {
        presets.forEach((p) => {
          const cnt = Number(p.count) || 0;
          const sz = Number(p.bytes) || 0;
          const sub = cnt > 0 ? `${cnt} ${cnt === 1 ? 'file' : 'files'} · ${fmtBytes(sz)}` : '0 files';
          const disAttr = cnt === 0 ? ' disabled style="opacity:0.42;pointer-events:none;"' : '';
          html += `
            <button class="model-opt has-sub" type="button" data-media-select-preset="${escapeHtml(p.id)}"${disAttr}>
              <span class="model-opt-text">
                <span class="model-opt-main">${escapeHtml(p.label)}</span>
                <span class="model-opt-sub">${escapeHtml(sub)}</span>
              </span>
            </button>`;
        });
      }
      if (hasSel) {
        html += '<div class="ctx-sep" role="separator"></div>';
        html += `
          <button class="model-opt" type="button" data-media-select-preset="clear">
            <span>Clear selection</span>
          </button>`;
      }
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 236 });

      popoverMenu.querySelectorAll('[data-media-select-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.dataset.mediaSelectPreset;
          closePopover();
          if (pid && APP.drawer && typeof APP.drawer.applyMediaSelectPreset === 'function') {
            APP.drawer.applyMediaSelectPreset(pid);
          }
        });
      });
    }

    if (type === 'backupRestore') {
      if (APP.backup && typeof APP.backup.isBusy === 'function' && APP.backup.isBusy()) {
        closePopover();
        return;
      }
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');

      const renderBackupRestoreList = (snapshots, isLoading) => {
        let html = '<div class="mdd-list">';
        if (isLoading) {
          html += '<div class="mdd-status-row"><span>Loading backups…</span></div>';
        } else if (!Array.isArray(snapshots) || snapshots.length === 0) {
          html += '<div class="mdd-status-row"><span>No local backups</span></div>';
        } else {
          snapshots.forEach((snap) => {
            const dateText = snap.createdAt ? formatAbsoluteChatDate(new Date(snap.createdAt)) : snap.id;
            const sizeText = APP.backup && typeof APP.backup.formatBytes === 'function'
              ? APP.backup.formatBytes(snap.compressedBytes)
              : '';
            const cnt = Number(snap.chatCount) || 0;
            const metaParts = [];
            if (sizeText) metaParts.push(sizeText);
            metaParts.push(`${cnt} ${cnt === 1 ? 'chat' : 'chats'}`);
            if (!snap.includesApiKeys) metaParts.push('no keys');
            if (snap.trimmedCount > 0) metaParts.push(`trimmed: ${snap.trimmedCount}`);
            html += `
              <button class="model-opt has-sub" type="button" data-restore-snap="${escapeHtml(snap.id)}">
                <span class="model-opt-text">
                  <span class="model-opt-main">${escapeHtml(dateText)}</span>
                  <span class="model-opt-sub">${escapeHtml(metaParts.join(' · '))}</span>
                </span>
              </button>`;
          });
        }
        html += '<div class="ctx-sep" role="separator"></div>';
        html += `
          <button class="model-opt" type="button" id="popoverBackupLoadFileBtn">
            <span>Load from file…</span>
            <span class="mdd-flex-icon" aria-hidden="true">${ICONS.import || ''}</span>
          </button>`;
        html += '</div>';

        popoverMenu.innerHTML = html;

        popoverMenu.querySelectorAll('[data-restore-snap]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const snapId = btn.dataset.restoreSnap;
            closePopover();
            if (snapId && APP.backup && typeof APP.backup.restoreFromSnapshot === 'function') {
              APP.backup.restoreFromSnapshot(snapId);
            }
          });
        });

        const loadFileBtn = document.getElementById('popoverBackupLoadFileBtn');
        if (loadFileBtn) {
          loadFileBtn.addEventListener('click', () => {
            closePopover();
            const fileInput = document.getElementById('backupFileInput');
            if (fileInput) {
              fileInput.value = '';
              fileInput.click();
            }
          });
        }
      };

      const popOpts = { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 268 };
      renderBackupRestoreList([], true);
      positionPopover(anchorEl, popOpts);

      if (APP.backup && typeof APP.backup.listSnapshots === 'function') {
        APP.backup.listSnapshots().then((snaps) => {
          if (state.openPopover !== 'backupRestore') return;
          renderBackupRestoreList(snaps, false);
          positionPopover(anchorEl, popOpts);
        }).catch(() => {
          if (state.openPopover !== 'backupRestore') return;
          renderBackupRestoreList([], false);
          positionPopover(anchorEl, popOpts);
        });
      } else {
        renderBackupRestoreList([], false);
        positionPopover(anchorEl, popOpts);
      }
    }


    if (type === 'tts') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list has-wide-icons">';
      TTS_MODELS.forEach((t) => {
        const sel = state.ttsId === t.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-tts="${escapeHtml(t.id)}">
            <span class="mdd-opt-lead">
              <span class="mdd-vendor-ico" aria-hidden="true">${getTtsVendorIcon(t.id)}</span>
              <span class="mdd-opt-label">${escapeHtml(t.name)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTts = btn.dataset.selectTts;
          if (nextTts !== state.ttsId) {
            if (ui.stopTtsOnManualVoiceChange) ui.stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.ttsId = nextTts;
          state.voiceDraft.ttsId = state.ttsId;
          state.voiceDraft.tagPack = normalizeTagPack(state.voiceDraft.tagPack);
          /* ARCHIVED: Server speed clamp on TTS change
          state.voiceDraft.serverSpeed = clampTtsServerSpeed(state.voiceDraft.serverSpeed, state.ttsId);
          */
          state.voiceDraft.temperature = clampTtsTemperature(state.voiceDraft.temperature, state.ttsId);
          state.voiceDraft.topP = clampTtsTopP(state.voiceDraft.topP, state.ttsId);
          state.voiceDraft.topK = clampTtsTopK(state.voiceDraft.topK, state.ttsId);
          APP.tts.ensureValidVoice();
          if (ui.syncAudioPanelUI) ui.syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'tagPackReactivity' || type === 'tagPackTransition' || type === 'tagPackFxRate') {
      const effTtsId = inferPresetTtsId(state.voiceDraft, state.ttsId);
      const curTagMode = getTtsTagMode(effTtsId);
      if (!ttsModelSupportsTagPack(effTtsId) || curTagMode === 'gemini' || !state.voiceDraft || state.voiceDraft.tagPackEnabled === false) {
        closePopover();
        return;
      }
      const tp = normalizeTagPack(state.voiceDraft.tagPack);
      if (curTagMode === 'fish' && tp.fishOverrideEnabled) {
        closePopover();
        return;
      }
      const fieldMeta = type === 'tagPackReactivity'
        ? { key: 'reactivity', options: TAG_PACK_REACTIVITY_OPTIONS }
        : (type === 'tagPackTransition'
          ? { key: 'transition', options: TAG_PACK_TRANSITION_OPTIONS }
          : { key: 'fxRate', options: TAG_PACK_FX_RATE_OPTIONS });
      const curVal = tp[fieldMeta.key];
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      (fieldMeta.options || []).forEach((opt) => {
        const sel = curVal === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt has-sub ${sel}" data-select-tp-opt="${escapeHtml(opt.id)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(opt.label)}</span>
              ${opt.desc ? `<span class="model-opt-sub">${escapeHtml(opt.desc)}</span>` : ''}
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-tp-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
          nextTp[fieldMeta.key] = btn.dataset.selectTpOpt;
          state.voiceDraft.tagPack = normalizeTagPack(nextTp);
          if (ui.syncAudioPanelUI) ui.syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'voice') {
      const voices = APP.tts.getVoices(state.ttsId);
      if (!(ui.isVoiceSelectEnabledForModel ? ui.isVoiceSelectEnabledForModel(state.ttsId) : true) || voices.length === 0) {
        closePopover();
        return;
      }
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const currentVoice = state.voiceDraft.voice;
      let html = '<div class="mdd-list">';
      voices.forEach((v) => {
        const sel = currentVoice === v.id || currentVoice === v.name ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-voice="${escapeHtml(v.id)}">
            <span>${escapeHtml(v.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextVoice = btn.dataset.selectVoice;
          if (nextVoice !== state.voiceDraft.voice) {
            if (ui.stopTtsOnManualVoiceChange) ui.stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.voice = nextVoice;
          if (ui.syncAudioPanelUI) ui.syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'stt') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const models = Array.isArray(STT_MODELS) ? STT_MODELS : [];
      let html = '<div class="mdd-list">';
      models.forEach((s) => {
        const sel = state.sttId === s.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" type="button" data-select-stt="${escapeHtml(s.id)}">
            <span class="mdd-opt-lead">
              <span class="mdd-vendor-ico" aria-hidden="true">${getLlmVendorIcon(s.id)}</span>
              <span class="mdd-opt-label">${escapeHtml(s.name)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 252 });

      popoverMenu.querySelectorAll('[data-select-stt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.sttId = btn.dataset.selectStt;
          if (APP.drawer && typeof APP.drawer.syncMicStt === 'function') {
            APP.drawer.syncMicStt();
          }
          persistSettings(true);
          closePopover();
        });
      });
    }

    if (type === 'handsFreeButton' || type === 'handsFreeSecondaryButton') {
      const isSecondary = type === 'handsFreeSecondaryButton';
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curPrim = normalizeHandsFreeButton(state.handsFreeButton);
      const curSec = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, curPrim);
      const curBtn = isSecondary ? curSec : curPrim;
      const opts = Array.isArray(HANDS_FREE_BUTTON_OPTIONS) ? HANDS_FREE_BUTTON_OPTIONS : [];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curBtn === opt.id ? 'selected' : '';
        const subText = (isSecondary && opt.id === 'off')
          ? 'Swipe down on screen only'
          : (opt.sub || '');
        html += `
          <button class="model-opt has-sub ${sel}" type="button" data-select-hf-btn="${escapeHtml(opt.id)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(opt.label)}</span>
              <span class="model-opt-sub">${escapeHtml(subText)}</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      });
      if (curBtn.startsWith('key:')) {
        html += `
          <button class="model-opt has-sub selected" type="button" data-select-hf-btn="${escapeHtml(curBtn)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(getHandsFreeButtonLabel(curBtn))}</span>
              <span class="model-opt-sub">Custom Bluetooth / remote key</span>
            </span>
            ${ICONS.mddCheck}
          </button>`;
      }
      html += '<div class="ctx-sep" role="separator"></div>';
      html += `
        <button class="model-opt" type="button" id="popoverDetectHeadsetTapBtn">
          <span>Detect headset tap…</span>
        </button>`;
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, fixedWidth: 256 });

      popoverMenu.querySelectorAll('[data-select-hf-btn]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = btn.dataset.selectHfBtn;
          if (isSecondary) {
            const nextSec = normalizeHandsFreeSecondaryButton(picked);
            if (nextSec !== 'off' && nextSec === curPrim) {
              state.handsFreeButton = (curSec !== 'off' && curSec !== nextSec)
                ? curSec
                : (nextSec !== 'single_tap' ? 'single_tap' : 'double_tap');
            }
            state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton(nextSec, state.handsFreeButton);
          } else {
            const nextPrim = normalizeHandsFreeButton(picked);
            state.handsFreeButton = nextPrim;
            if (nextPrim !== 'off' && curSec === nextPrim) {
              state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton(
                (curPrim !== 'off' && curPrim !== nextPrim)
                  ? curPrim
                  : (nextPrim !== 'double_tap' ? 'double_tap' : 'triple_tap'),
                nextPrim
              );
            }
          }
          if (APP.drawer && typeof APP.drawer.syncMicStt === 'function') {
            APP.drawer.syncMicStt();
          }
          if (APP.handsFree && typeof APP.handsFree.syncExternalState === 'function') {
            APP.handsFree.syncExternalState();
          }
          persistSettings(true);
          closePopover();
        });
      });

      const detectBtn = document.getElementById('popoverDetectHeadsetTapBtn');
      if (detectBtn) {
        detectBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closePopover();
          if (APP.drawer && typeof APP.drawer.startHandsFreeButtonDetect === 'function') {
            APP.drawer.startHandsFreeButtonDetect(isSecondary ? 'secondary' : 'primary');
          }
        });
      }
    }

    /* ARCHIVED: Morph popover

    if (type === 'morph') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      MORPH_MODES.forEach((m) => {
        const sel = state.morphId === m.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-morph="${m.id}">
            <span>${m.name}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-morph]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMorph = btn.dataset.selectMorph || 'off';
          state.morphId = nextMorph;
          state.voiceDraft.morphId = nextMorph;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].morphId = nextMorph;
          }
          if (ui.syncAudioPanelUI) ui.syncAudioPanelUI();
          persistSettings(true);
          if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
            if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
            else APP.tts.repatchPitch();
          }
          closePopover();
        });
      });
    }
    */

    if (type === 'info' && payload) {
      state.openInfoMsgId = payload.id;
      anchorEl.classList.add('info-open', 'active');
      popoverMenu.classList.add('info-popover');

      const monthsShortEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const formatInfoTimestamp = (rawTs) => {
        if (typeof rawTs !== 'string' || !rawTs.trim()) return '';
        let s = rawTs;
        s = s
          .replace(/Изменено/g, 'Edited')
          .replace(/изменено/g, 'edited')
          .replace(/Создано/g, 'Created')
          .replace(/создано/g, 'created')
          .replace(/Отправлено/g, 'Sent')
          .replace(/отправлено/g, 'sent')
          .replace(/Обновлено/g, 'Updated')
          .replace(/обновлено/g, 'updated')
          .replace(/Сегодня/g, 'Today')
          .replace(/сегодня/g, 'today')
          .replace(/Вчера/g, 'Yesterday')
          .replace(/вчера/g, 'yesterday')
          .replace(/Изм\./g, 'Edited')
          .replace(/изм\./g, 'edited');
        s = s.replace(/\b(\d{2})\/(\d{2})\/(\d{2,4})\b/g, (full, dStr, mStr, yStr) => {
          const dd = Number(dStr);
          const mo = Number(mStr);
          const yr = yStr.length === 2 ? 2000 + Number(yStr) : Number(yStr);
          if (mo < 1 || mo > 12 || dd < 1 || dd > 31) return full;
          return `${monthsShortEn[mo - 1]} ${dd}, ${yr}`;
        });
        return s;
      };

      let html = '<div class="info-pop-stack">';
      html += `<div class="info-pop-time">${escapeHtml(formatInfoTimestamp(payload.timestamp))}</div>`;
      if (payload.role === 'assistant') {
        const modelName = payload.model || state.modelLabel;
        html += `<div class="info-pop-model">Model: <strong>${escapeHtml(modelName)}</strong></div>`;
        const u = payload.usage && typeof payload.usage === 'object' ? payload.usage : null;
        const explicitIsOr = (u && typeof u.isOpenRouter === 'boolean')
          ? u.isOpenRouter
          : (typeof payload.isOpenRouter === 'boolean' ? payload.isOpenRouter : null);
        const rawProviderId = (u && typeof u.provider === 'string' && u.provider.trim())
          ? u.provider.trim().toLowerCase()
          : '';
        const isOpenRouterReply = explicitIsOr !== null
          ? explicitIsOr
          : (!rawProviderId || rawProviderId === 'openrouter');
        const endpointLabel = (u && typeof u.providerLabel === 'string' && u.providerLabel.trim())
          ? u.providerLabel.trim()
          : ((typeof payload.endpointLabel === 'string' && payload.endpointLabel.trim())
            ? payload.endpointLabel.trim()
            : (isOpenRouterReply ? 'OpenRouter' : (rawProviderId || '')));
        if (endpointLabel) {
          html += `<div class="info-pop-model">Endpoint: <strong>${escapeHtml(endpointLabel)}</strong></div>`;
        }
        if (u && (u.promptTokens > 0 || u.completionTokens > 0)) {
          const pTok = Number(u.promptTokens) || 0;
          const cTok = Math.min(pTok, Number(u.cachedTokens) || 0);
          const outTok = Number(u.completionTokens) || 0;
          const rTok = Number(u.reasoningTokens) || 0;
          const pct = pTok > 0 ? Math.min(100, Math.round((cTok / pTok) * 100)) : 0;
          html += `<div class="info-pop-model">Input: <strong>${formatCompactInt(pTok)}</strong><span class="info-pop-sub">cache ${formatCompactInt(cTok)} · ${pct}%</span></div>`;
          html += `<div class="info-pop-model">Output: <strong>${formatCompactInt(outTok)}</strong>${rTok > 0 ? `<span class="info-pop-sub">think ${formatCompactInt(rTok)}</span>` : ''}</div>`;
          if (u.sentChars > 0) {
            const sb = u.sentBreakdown;
            let bdHtml = '';
            if (sb && typeof sb === 'object') {
              const parts = [];
              if (sb.sys > 0) parts.push(`sys ${formatCompactInt(sb.sys)}`);
              if (sb.chat > 0) parts.push(`chat ${formatCompactInt(sb.chat)}`);
              if (sb.files > 0) parts.push(`files ${formatCompactInt(sb.files)}`);
              if (sb.tools > 0) parts.push(`tools ${formatCompactInt(sb.tools)}`);
              if (parts.length > 0) bdHtml = `<span class="info-pop-sub">${escapeHtml(parts.join(' · '))}</span>`;
            }
            html += `<div class="info-pop-model">Prompt text: <strong>${formatCompactInt(u.sentChars)}</strong> chars${bdHtml}</div>`;
          }
          if (isOpenRouterReply && typeof u.cost === 'number' && u.cost > 0) {
            const costStr = u.cost < 0.001
              ? u.cost.toFixed(4)
              : formatUsd3(u.cost);
            html += `<div class="info-pop-model">Cost: <strong>$${costStr}</strong></div>`;
          }
        }
      }
      html += `<button type="button" class="info-download-btn" id="infoDownloadAudioBtn" style="margin-top:6px;width:100%;height:34px;padding:0 12px;border-radius:10px;background-color:var(--panel-btn-bg);color:var(--menu-active-text);font-size:13px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;transition:opacity 0.14s ease, background-color 0.14s ease;">Download audio</button>`;
      html += '</div>';

      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', autoFlip: true });

      const dlBtn = document.getElementById('infoDownloadAudioBtn');
      if (dlBtn) {
        const targetMsgId = payload.id;
        if (APP.tts && APP.tts.preloadMp3Encoder) APP.tts.preloadMp3Encoder();

        if (APP.tts && APP.tts.getBufferedStatus) {
          APP.tts.getBufferedStatus(targetMsgId).then((st) => {
            if (!dlBtn.isConnected || state.openInfoMsgId !== targetMsgId) return;
            if (!st || st.loaded === 0) {
              dlBtn.style.opacity = '0.45';
            } else if (st.total > 0 && st.loaded < st.total) {
              dlBtn.textContent = `Download audio (${st.loaded}/${st.total})`;
            }
          }).catch(() => {});
        }

        dlBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle' || state.micStarting || dlBtn.dataset.busy === '1') return;
          if (!APP.tts || !APP.tts.downloadAudio) return;
          const prevLabel = dlBtn.textContent;
          dlBtn.dataset.busy = '1';
          dlBtn.textContent = 'Building MP3…';
          try {
            const res = await APP.tts.downloadAudio(targetMsgId);
            if (res && res.ok) {
              closePopover();
            } else if (dlBtn.isConnected) {
              dlBtn.textContent = prevLabel;
              dlBtn.dataset.busy = '0';
            }
          } catch (_) {
            if (dlBtn.isConnected) {
              dlBtn.textContent = prevLabel;
              dlBtn.dataset.busy = '0';
            }
          }
        });
      }
    }

    popoverBackdrop.classList.add('visible');
    popoverMenu.classList.add('open');

    popoverMenu.scrollTop = 0;
    const scrollBodyEl = popoverMenu.querySelector('.mdd-scroll-body');
    if (scrollBodyEl) scrollBodyEl.scrollTop = 0;
    const selectedEl = popoverMenu.querySelector('.selected');
    if (selectedEl) {
      scrollPopoverToEl(selectedEl);
    }
  }

  document.querySelectorAll('[data-popover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.micState !== 'idle' || state.micStarting) return;
      if (btn.id === 'voicePresetSelectBtn' && Date.now() < ui.suppressClickUntil.voicePreset) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (btn.id === 'personaSelectBtn' && Date.now() < ui.suppressClickUntil.personaPreset) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      openPopover(btn.dataset.popover, btn);
    });
  });

  Object.assign(ui, {
    closePopover,
    openPopover,
    renderModelDropdownContent,
    renderThinkingDropdownContent,
    renderPersonaLockModelPopover,
    getDraftEndpointConfigForBlock,
    getLockReasoningLabel,
    getReasoningOptionsForLockedModel,
    getActivePersonaModelPopoverState: () => activePersonaModelPopoverState
  });

  APP.ui = Object.assign(APP.ui || {}, {
    openPopover,
    closePopover,
    renderModelDropdown: renderModelDropdownContent
  });
})(window.APP = window.APP || {});
/* ui-popovers */
