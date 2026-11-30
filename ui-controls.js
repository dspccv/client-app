(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, dockScrim, bottomDock, tier2Row, floatingPanelsLayer, scrollBottomBtn,
    composerCapsule, composerInputWrap, chatInput, clearInputBtn, sendBtn, sendIconSvg,
    modelBtnLabel, thinkingBtnLabel,
    personaDockBtn, audioDockBtn, autoTtsBtn,
    audioPanel, saveVoicePresetBtn,
    ttsSelectLabel, voiceSelectLabel, sttSelectLabel, morphSelectLabel,
    speedSlider, pitchSlider, speedVal, pitchVal,
    personaPanel, savePersonaPresetBtn, personaNameInput, personaTextareaWrap,
    personaInstructionsInput, clearPersonaBtn,
    popoverBackdrop, popoverMenu, drawer, measureCtx
  } = dom;
  const { TTS_MODELS, STT_MODELS, MORPH_MODES, ICONS } = cfg;
  const {
    persistSettings,
    getTtsProfile, clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, normalizeVoicePreset,
    formatCompactInt, showToast, escapeHtml, isEditableTarget
  } = core;

  /* =========================================================================
     iOS OVERLAY KEYBOARD & FLOATING PANEL POSITIONING
     Keep #appShell at full height so the iOS keyboard overlays the app instead
     of pushing the entire viewport under the status bar. Only lift #bottomDock
     for #chatInput, and shift/scroll other containers strictly when covered.
     ========================================================================= */
  bottomDock.style.position = 'absolute';
  bottomDock.style.left = '0px';
  bottomDock.style.right = '0px';
  bottomDock.style.bottom = '0px';
  floatingPanelsLayer.style.position = 'absolute';
  floatingPanelsLayer.style.inset = '0px';

  let baseViewportHeight = Math.max(
    window.innerHeight || 0,
    window.visualViewport ? Math.round(window.visualViewport.height) : 0
  );
  let viewportSyncTimers = [];
  let kbPanelLift = 0;

  function getFullShellHeightPx() {
    const pwaVar = parseFloat(window.getComputedStyle(document.documentElement).getPropertyValue('--pwa-screen-h'));
    if (Number.isFinite(pwaVar) && pwaVar > 200) return Math.round(pwaVar);
    const sh = Math.round(appShell.getBoundingClientRect().height || 0);
    return Math.max(baseViewportHeight, sh, window.innerHeight || 0);
  }

  function getNormalPanelsBottomPx() {
    const rect = tier2Row.getBoundingClientRect();
    if (!rect.height) return 166;
    const shellRect = appShell.getBoundingClientRect();
    const refBottom = shellRect.height > 0 ? shellRect.bottom : getFullShellHeightPx();
    return Math.max(76, Math.round(refBottom - rect.top + 10));
  }

  function applyPanelsBounds(bottomOffsetPx, fullH) {
    const safeTop = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const maxH = Math.max(160, Math.round(fullH - bottomOffsetPx - safeTop - 10));
    floatingPanelsLayer.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
    if (audioPanel) audioPanel.style.maxHeight = `${maxH}px`;
    if (personaPanel) personaPanel.style.maxHeight = `${maxH}px`;
  }

  function syncFloatingPanelsPosition() {
    const fullH = getFullShellHeightPx();
    const normalBottom = getNormalPanelsBottomPx();
    applyPanelsBounds(normalBottom + kbPanelLift, fullH);
  }

  function clearKeyboardOverlayAdjustments() {
    kbPanelLift = 0;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    chatFeed.style.removeProperty('--feed-bottom');
    chatFeed.style.paddingBottom = '';
    if (audioPanel) audioPanel.style.paddingBottom = '';
    if (personaPanel) personaPanel.style.paddingBottom = '';
    if (drawer) drawer.style.paddingBottom = '';
  }

  function scrollContainerToRevealEl(container, el, safeTop, safeBottom) {
    if (!container || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > safeBottom) {
      container.scrollTop += Math.ceil(rect.bottom - safeBottom);
    } else if (rect.top < safeTop) {
      container.scrollTop -= Math.ceil(safeTop - rect.top);
    }
  }

  function syncViewport() {
    const vv = window.visualViewport;
    const vh = vv ? Math.round(vv.height) : window.innerHeight;
    const vTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
    const activeEl = document.activeElement;
    const hasEditableFocus = isEditableTarget(activeEl);

    if (!hasEditableFocus && vh > baseViewportHeight) {
      baseViewportHeight = vh;
    }

    const fullH = getFullShellHeightPx();
    const kbHeight = Math.max(0, Math.round(fullH - vh));
    const isKbOpen = kbHeight > 100 && hasEditableFocus;

    // Never shrink or push #appShell under the iOS status bar
    appShell.style.height = '';
    appShell.style.top = '0px';

    if (isKbOpen && (window.scrollY > 0 || vTop > 0)) {
      try { window.scrollTo(0, 0); } catch (_) {}
    }

    if (!isKbOpen) {
      clearKeyboardOverlayAdjustments();
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    const safeTop = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const safeBottom = Math.max(safeTop + 60, vh - 14);
    const inChatInput = activeEl === chatInput;
    const activePanel = activeEl && activeEl.closest ? activeEl.closest('.slide-panel') : null;
    const inDrawer = Boolean(drawer && activeEl && drawer.contains(activeEl));
    const inChatFeed = Boolean(chatFeed && activeEl && chatFeed.contains(activeEl));

    if (inChatInput) {
      // Main composer sits at the bottom edge -> lift only #bottomDock above keyboard
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      if (drawer) drawer.style.paddingBottom = '';
      chatFeed.style.paddingBottom = '';

      bottomDock.style.bottom = `${kbHeight}px`;
      bottomDock.style.paddingBottom = '8px';
      const dockH = Math.round(bottomDock.getBoundingClientRect().height || 140);
      chatFeed.style.setProperty('--feed-bottom', `${dockH + kbHeight}px`);
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    // For ALL other inputs: keyboard overlays #bottomDock; #bottomDock stays anchored at bottom: 0
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    chatFeed.style.removeProperty('--feed-bottom');

    const normalBottom = getNormalPanelsBottomPx();

    if (activePanel) {
      if (drawer) drawer.style.paddingBottom = '';
      chatFeed.style.paddingBottom = '';
      const otherPanel = activePanel === audioPanel ? personaPanel : audioPanel;
      if (otherPanel) otherPanel.style.paddingBottom = '';

      const maxNormalH = Math.max(160, Math.round(fullH - normalBottom - safeTop - 10));
      applyPanelsBounds(normalBottom + kbPanelLift, fullH);

      const rect = activeEl.getBoundingClientRect();
      const overlap = Math.ceil(rect.bottom - safeBottom);

      if (overlap > 0) {
        const isTallPanel = activePanel.scrollHeight > activePanel.clientHeight + 2 || activePanel.offsetHeight >= maxNormalH - 20;
        if (isTallPanel) {
          // Tall scrollable panel (e.g. #audioPanel): keep panel frame still, add inner scroll clearance & scroll field into view
          const extraPad = Math.max(12, kbHeight - normalBottom + 28);
          activePanel.style.paddingBottom = `${extraPad}px`;
          scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
        } else {
          // Compact panel (e.g. #personaPanel): lift only by the exact covered amount, capped below status bar
          const maxLift = Math.max(0, kbHeight + 10 - normalBottom);
          kbPanelLift = Math.min(maxLift, kbPanelLift + overlap);
          applyPanelsBounds(normalBottom + kbPanelLift, fullH);
          scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
        }
      } else if (rect.top < safeTop + 6) {
        scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
      }
    } else {
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      applyPanelsBounds(normalBottom, fullH);

      if (inDrawer) {
        chatFeed.style.paddingBottom = '';
        drawer.style.paddingBottom = `${kbHeight + 24}px`;
        scrollContainerToRevealEl(drawer, activeEl, safeTop + 6, safeBottom);
      } else if (inChatFeed) {
        if (drawer) drawer.style.paddingBottom = '';
        chatFeed.style.paddingBottom = `${kbHeight + 36}px`;
        scrollContainerToRevealEl(chatFeed, activeEl, safeTop + 6, safeBottom);
      }
    }

    updateScrollBottomBtn();
  }

  function scheduleViewportSync() {
    viewportSyncTimers.forEach((t) => clearTimeout(t));
    viewportSyncTimers = [];
    syncViewport();
    requestAnimationFrame(syncViewport);
    [60, 180, 340, 520].forEach((ms) => {
      viewportSyncTimers.push(setTimeout(syncViewport, ms));
    });
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', () => {
      if (window.scrollY > 0 || (window.visualViewport && window.visualViewport.offsetTop > 0)) {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      syncViewport();
    });
  }

  document.addEventListener('focusin', (e) => {
    if (!isEditableTarget(e.target)) return;
    if (e.target.closest && !e.target.closest('.slide-panel')) {
      kbPanelLift = 0;
    }
    scheduleViewportSync();
    setTimeout(() => {
      if (window.scrollY !== 0 || (window.visualViewport && window.visualViewport.offsetTop > 0)) {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      syncViewport();
    }, 120);
  });

  document.addEventListener('focusout', (e) => {
    if (!isEditableTarget(e.target)) return;
    setTimeout(() => {
      if (!isEditableTarget(document.activeElement)) {
        kbPanelLift = 0;
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      scheduleViewportSync();
    }, 80);
  });

  window.addEventListener('orientationchange', () => {
    baseViewportHeight = 0;
    kbPanelLift = 0;
    scheduleViewportSync();
  });

  /* =========================================================================
     SCROLL-TO-BOTTOM FLOATING BUTTON VISIBILITY
     ========================================================================= */
  function updateScrollBottomBtn() {
    const distFromBottom = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
    const shouldShow =
      distFromBottom > 70 &&
      !state.activeBottomPanel &&
      state.micState === 'idle';
    scrollBottomBtn.classList.toggle('visible', shouldShow);
  }

  chatFeed.addEventListener('scroll', updateScrollBottomBtn, { passive: true });
  scrollBottomBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    chatFeed.scrollTo({ top: chatFeed.scrollHeight, behavior: 'smooth' });
  });

  /* =========================================================================
     COMPOSER AUTO-EXPAND / AUTO-COLLAPSE + CLEAR (×) BUTTON
     ========================================================================= */
  function getAvailSingleWidth() {
    const capW = composerCapsule.clientWidth;
    if (!capW) return 112;
    return Math.max(44, capW - 22 - 150 - 24 - 28);
  }

  function measureTextSingleLine(text) {
    if (!measureCtx || !text) return 0;
    const cs = window.getComputedStyle(chatInput);
    const weight = cs.fontWeight || '400';
    const size = cs.fontSize || '18px';
    const family = cs.fontFamily || '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    measureCtx.font = `${weight} ${size} ${family}`;
    return measureCtx.measureText(text).width + 6;
  }

  function updateComposerLayout() {
    const isMicActive = state.micState !== 'idle';
    const hasAnyText = !isMicActive && chatInput.value.length > 0;
    composerInputWrap.classList.toggle('has-text', hasAnyText);

    if (!hasAnyText) {
      composerCapsule.classList.remove('is-expanded');
      state.isExpanded = false;
      chatInput.style.height = '';
      syncFloatingPanelsPosition();
      return;
    }

    const val = chatInput.value;
    const hasNewline = val.includes('\n');
    const availSingleWidth = getAvailSingleWidth();
    const measuredWidth = hasNewline ? Infinity : measureTextSingleLine(val);
    const threshold = state.isExpanded ? (availSingleWidth - 18) : (availSingleWidth - 4);

    if (!hasNewline && measuredWidth <= threshold) {
      composerCapsule.classList.remove('is-expanded');
      state.isExpanded = false;
      chatInput.style.height = '';
      syncFloatingPanelsPosition();
      return;
    }

    composerCapsule.classList.add('is-expanded');
    state.isExpanded = true;
    chatInput.style.height = 'auto';
    const targetHeight = Math.min(chatInput.scrollHeight, 156);
    chatInput.style.height = `${Math.max(25, targetHeight)}px`;
    syncFloatingPanelsPosition();
  }

  clearInputBtn.addEventListener('pointerdown', (e) => {
    if (state.micState !== 'idle') return;
    e.preventDefault();
  });

  clearInputBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    chatInput.value = '';
    updateComposerLayout();
    syncSendButton();
    chatInput.focus();
  });

  window.addEventListener('resize', () => {
    updateComposerLayout();
    syncFloatingPanelsPosition();
    updateScrollBottomBtn();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      updateComposerLayout();
      syncFloatingPanelsPosition();
    });
  }

  /* =========================================================================
     1. HEADER SYNC (OMITS REASONING LEVEL WHEN "None")
     ========================================================================= */
  function syncHeaderUI() {
    const curModel = APP.chat.getCurrentModel();
    modelBtnLabel.textContent = curModel ? curModel.label : state.modelLabel;

    const availableLevels = APP.chat.getAvailableThinkingLevels(curModel);
    if (state.thinking === 'none' || availableLevels.length <= 1 && availableLevels[0].id === 'none') {
      thinkingBtnLabel.textContent = '';
      thinkingBtnLabel.classList.add('hidden');
    } else {
      const thinkObj = availableLevels.find((t) => t.id === state.thinking) || availableLevels[availableLevels.length - 1];
      thinkingBtnLabel.textContent = thinkObj ? thinkObj.label : '';
      thinkingBtnLabel.classList.toggle('hidden', !thinkObj || thinkObj.id === 'none');
    }
  }

  function setBottomPanel(nextPanel) {
    if (state.micState !== 'idle' && nextPanel !== null) return;

    if (state.openPopover) {
      closePopover();
    }

    if (nextPanel === null) {
      kbPanelLift = 0;
      const ae = document.activeElement;
      if (ae && ae.closest && ae.closest('.slide-panel') && typeof ae.blur === 'function') {
        ae.blur();
      }
    }

    state.activeBottomPanel = nextPanel;

    if (nextPanel !== null) {
      syncFloatingPanelsPosition();
    }

    const isAudio = nextPanel === 'audio';
    const isPersona = nextPanel === 'persona';

    audioPanel.classList.toggle('open', isAudio);
    personaPanel.classList.toggle('open', isPersona);
    dockScrim.classList.toggle('visible', nextPanel !== null);

    audioDockBtn.classList.toggle('is-active', isAudio);
    personaDockBtn.classList.toggle('is-active', isPersona);

    updateScrollBottomBtn();
  }

  function toggleBottomPanel(panelName) {
    if (state.micState !== 'idle') return;
    const wasOpen = state.activeBottomPanel === panelName;
    setBottomPanel(wasOpen ? null : panelName);
  }

  audioDockBtn.addEventListener('click', () => toggleBottomPanel('audio'));
  personaDockBtn.addEventListener('click', () => toggleBottomPanel('persona'));
  dockScrim.addEventListener('click', () => setBottomPanel(null));

  /* =========================================================================
     2. POPOVERS: DYNAMIC GEMINI MODELS, PER-MODEL THINKING, FLEX, AUDIO, •••
     ========================================================================= */
  function getTopSafeInsetPx() {
    const hdr = document.getElementById('topHeader');
    if (hdr) {
      const pt = parseFloat(window.getComputedStyle(hdr).paddingTop);
      if (Number.isFinite(pt) && pt > 0) return pt;
    }
    return 12;
  }

  function closePopover() {
    state.openPopover = null;
    state.openInfoMsgId = null;
    popoverMenu.style.maxHeight = '';
    popoverMenu.classList.remove('open', 'drop-up', 'gemini-model-menu', 'selector-menu', 'info-popover');
    popoverBackdrop.classList.remove('visible');
    document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open, .msg-icon-btn.info-open').forEach((el) => {
      el.classList.remove('open', 'info-open');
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
      const rightOffset = Math.max(10, Math.round(shellRect.right - rect.right));
      popoverMenu.style.right = `${rightOffset}px`;
    } else {
      let leftOffset = rect.left - shellRect.left;
      const maxLeft = shellRect.width - measuredW - 10;
      leftOffset = Math.max(10, Math.min(Math.round(leftOffset), Math.max(10, Math.round(maxLeft))));
      popoverMenu.style.left = `${leftOffset}px`;
    }
  }

  function renderModelDropdownContent() {
    const curModel = APP.chat.getCurrentModel();
    const availableLevels = APP.chat.getAvailableThinkingLevels(curModel);
    const hasThinkingControl = availableLevels.length > 1;
    const thinkObj = availableLevels.find((t) => t.id === state.thinking) || availableLevels[0];

    const flexAvailable = Boolean(curModel && curModel.supportsFlex);
    const flexOn = flexAvailable && state.flexEnabled;
    const flexClass = !flexAvailable ? 'is-disabled' : (flexOn ? 'is-on' : '');
    const flexText = !flexAvailable ? 'Flex : N/A' : (flexOn ? 'Flex : On' : 'Flex : Off');

    let statusText = '';
    if (state.modelsLoading) {
      statusText = 'Загрузка Gemini…';
    } else if (state.modelsError) {
      statusText = state.modelsError;
    } else {
      statusText = `Gemini · ${state.chatModels.length}`;
    }

    let html = '<div class="mdd-list">';

    html += `
      <div class="mdd-status-row">
        <span>${escapeHtml(statusText)}</span>
        <button class="mdd-refresh-btn" id="mddRefreshModelsBtn" type="button" ${state.modelsLoading ? 'disabled' : ''}>Обновить</button>
      </div>`;

    state.chatModels.forEach((m) => {
      const sel = state.modelId === m.id ? 'selected' : '';
      html += `
        <button class="model-opt ${sel}" data-select-model="${escapeHtml(m.id)}" title="${escapeHtml(m.id)}">
          <span>${escapeHtml(m.label)}</span>
          ${ICONS.mddCheck}
        </button>`;
    });

    /* Unified #15161a container for Thinking header AND model-specific options */
    const thinkExpanded = hasThinkingControl && state.modelThinkingExpanded;
    html += `
      <div class="mdd-thinking-group">
        <button class="mdd-thinking-btn ${thinkExpanded ? 'expanded' : ''} ${!hasThinkingControl ? 'is-disabled' : ''}" id="mddThinkingToggle" aria-expanded="${thinkExpanded}" ${!hasThinkingControl ? 'aria-disabled="true"' : ''}>
          <span class="mdd-thinking-chev">${ICONS.chevronRight}</span>
          <span>Thinking level</span>
          <span class="mdd-thinking-current">${escapeHtml(hasThinkingControl ? thinkObj.label : 'Off')}</span>
        </button>
        <div class="mdd-thinking-panel ${thinkExpanded ? 'expanded' : ''}" id="mddThinkingPanel">
          <div class="mdd-thinking-inner">
            <div class="mdd-thinking-list">`;

    availableLevels.forEach((t) => {
      const sel = state.thinking === t.id ? 'selected' : '';
      html += `
              <button class="mdd-think-opt ${sel}" data-select-think="${t.id}">
                <span>${t.label}</span>
                ${ICONS.mddCheck}
              </button>`;
    });

    html += `
            </div>
          </div>
        </div>
      </div>`;

    /* Flat Flex row directly on #1e1f24 below Thinking container */
    html += `
      <button class="mdd-flex-item ${flexClass}" id="mddFlexToggle" role="switch" aria-checked="${flexOn}" ${!flexAvailable ? 'aria-disabled="true"' : ''}>
        <span class="mdd-flex-left">
          <span class="mdd-flex-icon" aria-hidden="true">${ICONS.flexBolt}</span>
          <span>${flexText}</span>
        </span>
        ${flexOn ? ICONS.mddCheck : ''}
      </button>`;

    html += '</div>';
    popoverMenu.innerHTML = html;

    const refreshBtn = document.getElementById('mddRefreshModelsBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        APP.chat.fetchModels(true);
      });
    }

    popoverMenu.querySelectorAll('[data-select-model]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.chatModels.find((m) => m.id === btn.dataset.selectModel);
        if (!found) return;
        APP.chat.applySelectedModel(found, true);
        closePopover();
      });
    });

    const thinkBtn = document.getElementById('mddThinkingToggle');
    const thinkPanel = document.getElementById('mddThinkingPanel');
    if (thinkBtn && hasThinkingControl) {
      thinkBtn.addEventListener('click', () => {
        state.modelThinkingExpanded = !state.modelThinkingExpanded;
        thinkBtn.classList.toggle('expanded', state.modelThinkingExpanded);
        thinkBtn.setAttribute('aria-expanded', String(state.modelThinkingExpanded));
        thinkPanel.classList.toggle('expanded', state.modelThinkingExpanded);
      });
    }

    popoverMenu.querySelectorAll('[data-select-think]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.thinking = btn.dataset.selectThink;
        syncHeaderUI();
        persistSettings();
        renderModelDropdownContent();
      });
    });

    const flexBtn = document.getElementById('mddFlexToggle');
    if (flexBtn) {
      flexBtn.addEventListener('click', () => {
        if (!flexAvailable) return;
        state.flexEnabled = !state.flexEnabled;
        persistSettings();
        renderModelDropdownContent();
      });
    }
  }

  function openPopover(type, anchorEl, payload = null) {
    if (state.micState !== 'idle') return;

    if (type === 'info' && state.openPopover === 'info' && state.openInfoMsgId === payload.id) {
      closePopover();
      return;
    }
    if (type !== 'info' && state.openPopover === type) {
      closePopover();
      return;
    }

    if (type === 'model' || type === 'info') {
      setBottomPanel(null);
    }

    closePopover();
    state.openPopover = type;

    if (type === 'model') {
      state.modelThinkingExpanded = false;
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      renderModelDropdownContent();
      positionPopover(anchorEl, { align: 'center', fixedWidth: 268 });
    }

    if (type === 'tts') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      TTS_MODELS.forEach((t) => {
        const sel = state.ttsId === t.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-tts="${escapeHtml(t.id)}">
            <span>${escapeHtml(t.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.ttsId = btn.dataset.selectTts;
          state.voiceDraft.temperature = clampTtsTemperature(state.voiceDraft.temperature, state.ttsId);
          state.voiceDraft.topP = clampTtsTopP(state.voiceDraft.topP, state.ttsId);
          state.voiceDraft.topK = clampTtsTopK(state.voiceDraft.topK, state.ttsId);
          APP.tts.ensureValidVoice();
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'voice') {
      const voices = APP.tts.getVoices(state.ttsId);
      if (!isVoiceSelectEnabledForModel(state.ttsId) || voices.length === 0) {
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
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.voiceDraft.voice = btn.dataset.selectVoice;
          syncAudioPanelUI();
          closePopover();
        });
      });
    }

    if (type === 'stt') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      STT_MODELS.forEach((s) => {
        const sel = state.sttId === s.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-stt="${escapeHtml(s.id)}">
            <span>${escapeHtml(s.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-stt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.sttId = btn.dataset.selectStt;
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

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
          state.morphId = 'off';
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'info' && payload) {
      state.openInfoMsgId = payload.id;
      anchorEl.classList.add('info-open', 'active');
      popoverMenu.classList.add('info-popover');

      let html = '<div class="info-pop-stack">';
      html += `<div class="info-pop-time">${escapeHtml(payload.timestamp)}</div>`;
      if (payload.role === 'assistant') {
        const modelName = payload.model || state.modelLabel;
        html += `<div class="info-pop-model">Модель: <strong>${escapeHtml(modelName)}</strong></div>`;
        if (payload.usage && (payload.usage.promptTokens > 0 || payload.usage.completionTokens > 0)) {
          const pTok = Number(payload.usage.promptTokens) || 0;
          const cTok = Math.min(pTok, Number(payload.usage.cachedTokens) || 0);
          const outTok = Number(payload.usage.completionTokens) || 0;
          const rTok = Number(payload.usage.reasoningTokens) || 0;
          const pct = pTok > 0 ? Math.min(100, Math.round((cTok / pTok) * 100)) : 0;
          html += `<div class="info-pop-model">Вход: <strong>${formatCompactInt(pTok)}</strong> (кэш ${formatCompactInt(cTok)} · ${pct}%)</div>`;
          html += `<div class="info-pop-model">Выход: <strong>${formatCompactInt(outTok)}</strong>${rTok > 0 ? ` (think ${formatCompactInt(rTok)})` : ''}</div>`;
          if (payload.usage.sentChars > 0) {
            html += `<div class="info-pop-model">Текст в запросе: <strong>${formatCompactInt(payload.usage.sentChars)}</strong> симв.</div>`;
          }
        }
      }
      html += '</div>';

      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', autoFlip: true });
    }

    popoverBackdrop.classList.add('visible');
    popoverMenu.classList.add('open');

    popoverMenu.scrollTop = 0;
    const selectedEl = popoverMenu.querySelector('.selected');
    if (selectedEl && popoverMenu.scrollHeight > popoverMenu.clientHeight) {
      const targetTop = selectedEl.offsetTop - Math.floor((popoverMenu.clientHeight - selectedEl.offsetHeight) / 2);
      popoverMenu.scrollTop = Math.max(0, targetTop);
    }
  }

  document.querySelectorAll('[data-popover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      e.stopPropagation();
      openPopover(btn.dataset.popover, btn);
    });
  });

  popoverBackdrop.addEventListener('click', closePopover);
  document.addEventListener('keydown', (e) => {
    if (state.micState !== 'idle') return;
    if (e.key === 'Escape') {
      if (APP.feed && APP.feed.isLightboxOpen()) {
        APP.feed.closeLightbox();
      } else if (state.contextMenuChatId) {
        if (APP.drawer) APP.drawer.closeContextMenu();
      } else if (state.openPopover) {
        closePopover();
      } else if (state.activeBottomPanel) {
        setBottomPanel(null);
      } else if (state.editingMsgId) {
        APP.chat.cancelEdit();
      } else if (!state.renamingChatId) {
        if (APP.drawer) APP.drawer.close();
      }
    }
  });

  /* =========================================================================
     4B. AUDIO PANEL: UNIFIED CONTROLS + PER-MODEL CAPABILITY LOCKING
     Order: Presets -> Name -> TTS -> Voice -> Speed -> Pitch ->
            Voice ID (Fish) -> Voice Samples + Transcript (Fish) ->
            Temperature -> Top P -> Top K -> Seed -> STT/Morph
     ========================================================================= */
  let audioPanelBuilt = false;
  let voicePresetNameInput = null;
  let voiceSelectRowEl = null;
  let voiceSelectBtnEl = null;
  let ttsVoiceIdRow = null;
  let ttsVoiceIdInput = null;
  let ttsSamplesSection = null;
  let ttsSamplesFileInput = null;
  let ttsSamplesAddBtn = null;
  let ttsSamplesListEl = null;
  let ttsSampleTranscriptInput = null;
  let ttsTempRow = null;
  let ttsTempSlider = null;
  let ttsTempVal = null;
  let ttsTopPRow = null;
  let ttsTopPSlider = null;
  let ttsTopPVal = null;
  let ttsTopKRow = null;
  let ttsTopKSlider = null;
  let ttsTopKVal = null;
  let ttsSeedRow = null;
  let ttsSeedInput = null;

  const MAX_VOICE_SAMPLES = 3;
  const MAX_VOICE_SAMPLE_BYTES = 4 * 1024 * 1024;

  function injectAudioPanelExtraStyles() {
    if (document.getElementById('audioPanelExtraStyles')) return;
    const st = document.createElement('style');
    st.id = 'audioPanelExtraStyles';
    st.textContent = `
      #audioPanel .tts-lockable {
        transition: opacity 0.15s ease, filter 0.15s ease;
      }
      #audioPanel .tts-lockable.is-disabled {
        opacity: 0.34;
        filter: saturate(0.2);
        pointer-events: none;
      }
      #audioPanel .tts-lockable.is-disabled input,
      #audioPanel .tts-lockable.is-disabled button,
      #audioPanel .tts-lockable.is-disabled textarea {
        cursor: not-allowed;
      }
      #audioPanel .audio-text-input {
        flex: 1;
        min-width: 0;
        height: 38px;
        padding: 0 11px;
        border-radius: 11px;
        background-color: var(--menu-dark);
        color: var(--text-input);
        caret-color: var(--text-input);
        font-size: 16px !important;
        line-height: 1.3;
      }
      #audioPanel .audio-text-input::placeholder {
        color: var(--text-placeholder);
      }
      #audioPanel .tts-samples-box {
        background-color: var(--menu-dark);
        border-radius: 12px;
        padding: 9px 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #audioPanel .tts-samples-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      #audioPanel .tts-samples-title {
        font-size: 13px;
        color: var(--text-level);
      }
      #audioPanel .tts-samples-add-btn {
        height: 30px;
        padding: 0 11px;
        border-radius: 9999px;
        background-color: var(--surface-composer);
        color: var(--menu-active-text);
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
      }
      #audioPanel .tts-samples-add-btn:active {
        background-color: var(--composer-btn);
      }
      #audioPanel .tts-samples-list {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      #audioPanel .tts-samples-list:empty {
        display: none;
      }
      #audioPanel .tts-sample-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: 100%;
        padding: 4px 8px 4px 9px;
        border-radius: 9999px;
        background-color: var(--menu-bg);
        color: var(--menu-text);
        font-size: 12px;
      }
      #audioPanel .tts-sample-chip-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 150px;
      }
      #audioPanel .tts-sample-rm {
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background-color: var(--surface-composer);
        color: var(--menu-active-text);
        font-size: 12px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #audioPanel .tts-transcript-input {
        width: 100%;
        min-height: 44px;
        max-height: 92px;
        padding: 8px 10px;
        border-radius: 10px;
        background-color: var(--menu-bg);
        color: var(--text-input);
        caret-color: var(--text-input);
        font-size: 16px !important;
        line-height: 1.35;
        resize: none;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      #audioPanel .tts-transcript-input::placeholder {
        color: var(--text-placeholder);
      }
      #audioPanel .slider-head {
        cursor: pointer;
      }
    `;
    document.head.appendChild(st);
  }

  function isVoiceSelectEnabledForModel(ttsId) {
    const prof = getTtsProfile(ttsId);
    if (prof.provider === 'fish') {
      const d = state.voiceDraft || {};
      const hasCustom = Boolean((d.voiceId || '').trim()) || (Array.isArray(d.samples) && d.samples.length > 0);
      if (hasCustom) return false;
      const voices = APP.tts ? APP.tts.getVoices(ttsId) : [];
      return voices.length > 0;
    }
    return Boolean(prof.caps.voice);
  }

  function setRowDisabledState(rowEl, controls, isSupported, isMicLocked) {
    const disabled = !isSupported || isMicLocked;
    if (rowEl) rowEl.classList.toggle('is-disabled', !isSupported);
    controls.forEach((ctrl) => {
      if (!ctrl) return;
      ctrl.disabled = disabled;
      if (disabled) ctrl.setAttribute('aria-disabled', 'true');
      else ctrl.removeAttribute('aria-disabled');
    });
  }

  function createSliderGroupEl(idPrefix, labelText, min, max, step, valText, onInput, onReset) {
    const group = document.createElement('div');
    group.className = 'slider-group tts-lockable';
    const head = document.createElement('div');
    head.className = 'slider-head';
    head.title = 'Двойной тап — сброс';
    const lbl = document.createElement('span');
    lbl.textContent = labelText;
    const strong = document.createElement('strong');
    strong.id = `${idPrefix}Val`;
    strong.textContent = valText;
    head.appendChild(lbl);
    head.appendChild(strong);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'mono-range';
    input.id = `${idPrefix}Slider`;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.setAttribute('aria-label', labelText);

    input.addEventListener('input', () => onInput(parseFloat(input.value)));
    head.addEventListener('dblclick', () => {
      if (state.micState !== 'idle' || input.disabled) return;
      onReset();
    });

    group.appendChild(head);
    group.appendChild(input);
    return { group, input, strong };
  }

  function readAudioFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Ошибка чтения аудио'));
      reader.readAsDataURL(file);
    });
  }

  function renderVoiceSamplesList() {
    if (!ttsSamplesListEl) return;
    const samples = Array.isArray(state.voiceDraft.samples) ? state.voiceDraft.samples : [];
    ttsSamplesListEl.innerHTML = '';

    samples.forEach((smp) => {
      const chip = document.createElement('span');
      chip.className = 'tts-sample-chip';
      const kb = smp.size > 0 ? ` (${Math.max(1, Math.round(smp.size / 1024))} KB)` : '';
      chip.innerHTML = `<span class="tts-sample-chip-name">${escapeHtml(smp.name + kb)}</span>`;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'tts-sample-rm';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', 'Удалить сэмпл');
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        state.voiceDraft.samples = (state.voiceDraft.samples || []).filter((x) => x.id !== smp.id);
        syncAudioPanelUI();
      });
      chip.appendChild(rmBtn);
      ttsSamplesListEl.appendChild(chip);
    });
  }

  async function handleVoiceSamplesPicked(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!Array.isArray(state.voiceDraft.samples)) state.voiceDraft.samples = [];
    const files = Array.from(fileList);
    let added = 0;

    for (let i = 0; i < files.length; i++) {
      if (state.voiceDraft.samples.length >= MAX_VOICE_SAMPLES) {
        showToast(`Максимум ${MAX_VOICE_SAMPLES} сэмпла`);
        break;
      }
      const f = files[i];
      if (!f) continue;
      if (f.size > MAX_VOICE_SAMPLE_BYTES) {
        showToast(`${f.name}: больше 4 МБ`);
        continue;
      }
      const mime = (f.type || '').toLowerCase();
      const okAudio = mime.startsWith('audio/') || /\.(?:mp3|wav|m4a|ogg|aac)$/i.test(f.name || '');
      if (!okAudio) {
        showToast(`${f.name}: выберите MP3/WAV аудио`);
        continue;
      }
      try {
        const dataUrl = await readAudioFileAsDataUrl(f);
        if (!/^data:audio\//i.test(dataUrl)) {
          showToast(`${f.name}: неверный аудио формат`);
          continue;
        }
        state.voiceDraft.samples.push({
          id: 'smp-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          name: f.name || `sample-${state.voiceDraft.samples.length + 1}.mp3`,
          size: f.size || 0,
          dataUrl
        });
        added += 1;
      } catch (_) {
        showToast(`Не удалось прочитать ${f.name}`);
      }
    }

    if (added > 0) {
      syncAudioPanelUI();
      showToast(`Загружено сэмплов: ${state.voiceDraft.samples.length}`);
    }
  }

  function ensureUnifiedAudioPanelFields() {
    if (audioPanelBuilt || !audioPanel) return;
    audioPanelBuilt = true;
    injectAudioPanelExtraStyles();

    const presetRow = document.getElementById('voicePresetGroup');
    const slidersWrap = audioPanel.querySelector('.vp-sliders');
    const sttSubSection = audioPanel.querySelector('.audio-sub-section');
    voiceSelectBtnEl = document.getElementById('voiceSelectBtn');
    voiceSelectRowEl = voiceSelectBtnEl ? voiceSelectBtnEl.closest('.panel-field-row') : null;
    if (voiceSelectRowEl) voiceSelectRowEl.classList.add('tts-lockable');

    // Double-tap reset on Speed & Pitch headers
    if (speedSlider && speedSlider.parentElement) {
      const sh = speedSlider.parentElement.querySelector('.slider-head');
      if (sh) {
        sh.addEventListener('dblclick', () => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.speed = 1.00;
          syncAudioPanelUI();
          APP.tts.applyLiveSpeed();
        });
      }
    }
    if (pitchSlider && pitchSlider.parentElement) {
      const ph = pitchSlider.parentElement.querySelector('.slider-head');
      if (ph) {
        ph.addEventListener('dblclick', () => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.pitch = 1.00;
          syncAudioPanelUI();
          if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
            if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
            else APP.tts.repatchPitch();
          }
        });
      }
    }

    // 1. Preset Name row right below voicePresetGroup
    const nameRow = document.createElement('div');
    nameRow.className = 'panel-field-row';
    nameRow.innerHTML = '<label class="panel-field-label" for="voicePresetNameInput">Name:</label>';
    voicePresetNameInput = document.createElement('input');
    voicePresetNameInput.type = 'text';
    voicePresetNameInput.id = 'voicePresetNameInput';
    voicePresetNameInput.className = 'audio-text-input';
    voicePresetNameInput.placeholder = 'Voice preset name';
    voicePresetNameInput.setAttribute('enterkeyhint', 'done');
    voicePresetNameInput.autocomplete = 'off';
    voicePresetNameInput.addEventListener('input', () => {
      state.voiceDraft.name = voicePresetNameInput.value;
    });
    voicePresetNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const trimmed = voicePresetNameInput.value.trim();
        state.voiceDraft.name = trimmed;
        if (state.voicePresets[state.activeVoicePreset]) {
          state.voicePresets[state.activeVoicePreset].name = trimmed;
        }
        syncAudioPanelUI();
        persistSettings(true);
        voicePresetNameInput.blur();
      }
    });
    nameRow.appendChild(voicePresetNameInput);
    if (presetRow) presetRow.insertAdjacentElement('afterend', nameRow);

    // 2. Voice ID (Fish Audio)
    ttsVoiceIdRow = document.createElement('div');
    ttsVoiceIdRow.className = 'panel-field-row tts-lockable';
    ttsVoiceIdRow.innerHTML = '<label class="panel-field-label" for="ttsVoiceIdInput">Voice ID:</label>';
    ttsVoiceIdInput = document.createElement('input');
    ttsVoiceIdInput.type = 'text';
    ttsVoiceIdInput.id = 'ttsVoiceIdInput';
    ttsVoiceIdInput.className = 'audio-text-input';
    ttsVoiceIdInput.placeholder = 'Fish Audio reference_id';
    ttsVoiceIdInput.autocomplete = 'off';
    ttsVoiceIdInput.spellcheck = false;
    ttsVoiceIdInput.addEventListener('input', () => {
      state.voiceDraft.voiceId = ttsVoiceIdInput.value.trim();
      syncTtsSamplingSlidersDisabledState();
    });
    ttsVoiceIdRow.appendChild(ttsVoiceIdInput);

    // 3. Voice Samples (Fish Audio) + Transcript
    ttsSamplesSection = document.createElement('div');
    ttsSamplesSection.className = 'tts-samples-box tts-lockable';

    const sHead = document.createElement('div');
    sHead.className = 'tts-samples-head';
    const sTitle = document.createElement('span');
    sTitle.className = 'tts-samples-title';
    sTitle.textContent = 'Voice Samples (MP3)';
    ttsSamplesAddBtn = document.createElement('button');
    ttsSamplesAddBtn.type = 'button';
    ttsSamplesAddBtn.id = 'ttsSamplesAddBtn';
    ttsSamplesAddBtn.className = 'tts-samples-add-btn';
    ttsSamplesAddBtn.textContent = '+ MP3';
    ttsSamplesFileInput = document.createElement('input');
    ttsSamplesFileInput.type = 'file';
    ttsSamplesFileInput.id = 'ttsSamplesFileInput';
    ttsSamplesFileInput.accept = 'audio/mpeg,audio/mp3,audio/wav,.mp3,.wav';
    ttsSamplesFileInput.multiple = true;
    ttsSamplesFileInput.style.display = 'none';

    ttsSamplesAddBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || ttsSamplesAddBtn.disabled) return;
      ttsSamplesFileInput.value = '';
      ttsSamplesFileInput.click();
    });
    ttsSamplesFileInput.addEventListener('change', () => {
      if (ttsSamplesFileInput.files && ttsSamplesFileInput.files.length > 0) {
        handleVoiceSamplesPicked(ttsSamplesFileInput.files);
      }
      ttsSamplesFileInput.value = '';
    });

    sHead.appendChild(sTitle);
    sHead.appendChild(ttsSamplesAddBtn);
    sHead.appendChild(ttsSamplesFileInput);

    ttsSamplesListEl = document.createElement('div');
    ttsSamplesListEl.className = 'tts-samples-list';
    ttsSamplesListEl.id = 'ttsSamplesList';

    ttsSampleTranscriptInput = document.createElement('textarea');
    ttsSampleTranscriptInput.id = 'ttsSampleTranscriptInput';
    ttsSampleTranscriptInput.className = 'tts-transcript-input';
    ttsSampleTranscriptInput.rows = 2;
    ttsSampleTranscriptInput.placeholder = 'Sample transcript (optional)...';
    ttsSampleTranscriptInput.addEventListener('input', () => {
      state.voiceDraft.sampleTranscript = ttsSampleTranscriptInput.value;
    });

    ttsSamplesSection.appendChild(sHead);
    ttsSamplesSection.appendChild(ttsSamplesListEl);
    ttsSamplesSection.appendChild(ttsSampleTranscriptInput);

    // 4. Sampling sliders: Temperature, Top P, Top K
    const samplingWrap = document.createElement('div');
    samplingWrap.className = 'vp-sliders';

    const tempCtrl = createSliderGroupEl(
      'ttsTemp', 'Temperature', 0.00, 2.00, 0.05, '1.00',
      (val) => {
        if (state.micState !== 'idle') return;
        state.voiceDraft.temperature = clampTtsTemperature(val, state.ttsId);
        syncAudioPanelUI();
      },
      () => {
        state.voiceDraft.temperature = getTtsProfile(state.ttsId).defaults.temperature;
        syncAudioPanelUI();
      }
    );
    ttsTempRow = tempCtrl.group;
    ttsTempSlider = tempCtrl.input;
    ttsTempVal = tempCtrl.strong;

    const topPCtrl = createSliderGroupEl(
      'ttsTopP', 'Top P', 0.01, 1.00, 0.01, '0.95',
      (val) => {
        if (state.micState !== 'idle') return;
        state.voiceDraft.topP = clampTtsTopP(val, state.ttsId);
        syncAudioPanelUI();
      },
      () => {
        state.voiceDraft.topP = getTtsProfile(state.ttsId).defaults.topP;
        syncAudioPanelUI();
      }
    );
    ttsTopPRow = topPCtrl.group;
    ttsTopPSlider = topPCtrl.input;
    ttsTopPVal = topPCtrl.strong;

    const topKCtrl = createSliderGroupEl(
      'ttsTopK', 'Top K', 1, 100, 1, '40',
      (val) => {
        if (state.micState !== 'idle') return;
        state.voiceDraft.topK = clampTtsTopK(val, state.ttsId);
        syncAudioPanelUI();
      },
      () => {
        state.voiceDraft.topK = getTtsProfile(state.ttsId).defaults.topK;
        syncAudioPanelUI();
      }
    );
    ttsTopKRow = topKCtrl.group;
    ttsTopKSlider = topKCtrl.input;
    ttsTopKVal = topKCtrl.strong;

    samplingWrap.appendChild(ttsTempRow);
    samplingWrap.appendChild(ttsTopPRow);
    samplingWrap.appendChild(ttsTopKRow);

    // 5. Seed row
    ttsSeedRow = document.createElement('div');
    ttsSeedRow.className = 'panel-field-row tts-lockable';
    ttsSeedRow.innerHTML = '<label class="panel-field-label" for="ttsSeedInput">Seed:</label>';
    ttsSeedInput = document.createElement('input');
    ttsSeedInput.type = 'text';
    ttsSeedInput.id = 'ttsSeedInput';
    ttsSeedInput.className = 'audio-text-input';
    ttsSeedInput.setAttribute('inputmode', 'numeric');
    ttsSeedInput.placeholder = 'Random';
    ttsSeedInput.autocomplete = 'off';
    ttsSeedInput.addEventListener('input', () => {
      const digits = ttsSeedInput.value.replace(/[^\d]/g, '').slice(0, 10);
      if (ttsSeedInput.value !== digits) ttsSeedInput.value = digits;
      state.voiceDraft.seed = normalizeTtsSeed(digits);
    });
    ttsSeedRow.appendChild(ttsSeedInput);

    // Insert cleanly right after Speed/Pitch (.vp-sliders) and before STT/Morph (.audio-sub-section)
    const insertBeforeEl = sttSubSection || null;
    [ttsVoiceIdRow, ttsSamplesSection, samplingWrap, ttsSeedRow].forEach((el) => {
      if (insertBeforeEl) audioPanel.insertBefore(el, insertBeforeEl);
      else if (slidersWrap) slidersWrap.insertAdjacentElement('afterend', el);
      else audioPanel.appendChild(el);
    });
  }

  function syncTtsSamplingSlidersDisabledState() {
    ensureUnifiedAudioPanelFields();
    const prof = getTtsProfile(state.ttsId);
    const caps = prof.caps;
    const isMicLocked = state.micState !== 'idle';

    const voiceAllowed = isVoiceSelectEnabledForModel(state.ttsId);
    setRowDisabledState(voiceSelectRowEl, [voiceSelectBtnEl], voiceAllowed, isMicLocked);
    setRowDisabledState(ttsVoiceIdRow, [ttsVoiceIdInput], Boolean(caps.voiceId), isMicLocked);
    setRowDisabledState(ttsSamplesSection, [ttsSamplesAddBtn, ttsSampleTranscriptInput], Boolean(caps.samples), isMicLocked);
    setRowDisabledState(ttsTempRow, [ttsTempSlider], Boolean(caps.temperature), isMicLocked);
    setRowDisabledState(ttsTopPRow, [ttsTopPSlider], Boolean(caps.topP), isMicLocked);
    setRowDisabledState(ttsTopKRow, [ttsTopKSlider], Boolean(caps.topK), isMicLocked);
    setRowDisabledState(ttsSeedRow, [ttsSeedInput], Boolean(caps.seed), isMicLocked);
  }

  function syncAudioPanelUI() {
    ensureUnifiedAudioPanelFields();

    const d = state.voiceDraft;
    const prof = getTtsProfile(state.ttsId);
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];

    ttsSelectLabel.textContent = ttsObj.name;
    voiceSelectLabel.textContent = APP.tts.resolveVoiceName(state.ttsId, d.voice);
    sttSelectLabel.textContent = sttObj.name;
    morphSelectLabel.textContent = morphObj.name;

    if (voicePresetNameInput && voicePresetNameInput !== document.activeElement) {
      voicePresetNameInput.value = d.name || '';
    }
    if (ttsVoiceIdInput && ttsVoiceIdInput !== document.activeElement) {
      ttsVoiceIdInput.value = d.voiceId || '';
    }
    if (ttsSampleTranscriptInput && ttsSampleTranscriptInput !== document.activeElement) {
      ttsSampleTranscriptInput.value = d.sampleTranscript || '';
    }
    renderVoiceSamplesList();

    speedSlider.value = d.speed.toFixed(2);
    pitchSlider.value = d.pitch.toFixed(2);
    speedVal.textContent = `${d.speed.toFixed(2)}x`;
    pitchVal.textContent = `${d.pitch.toFixed(2)}x`;

    const tempNum = clampTtsTemperature(d.temperature, state.ttsId);
    const topPNum = clampTtsTopP(d.topP, state.ttsId);
    const topKNum = clampTtsTopK(d.topK, state.ttsId);

    if (ttsTempSlider) {
      ttsTempSlider.min = prof.ranges.tempMin.toFixed(2);
      ttsTempSlider.max = prof.ranges.tempMax.toFixed(2);
      ttsTempSlider.value = tempNum.toFixed(2);
    }
    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);
    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);
    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);
    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);
    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);
    if (ttsSeedInput && ttsSeedInput !== document.activeElement) {
      ttsSeedInput.value = d.seed !== null && d.seed !== undefined ? String(d.seed) : '';
    }

    syncTtsSamplingSlidersDisabledState();

    document.querySelectorAll('#voicePresetGroup .panel-preset-btn').forEach((b) => {
      const key = b.dataset.voicePreset;
      const saved = state.voicePresets[key];
      b.textContent = saved && saved.name && saved.name.trim() ? saved.name.trim() : key;
      b.classList.toggle('active', key === state.activeVoicePreset);
    });

    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
  }

  document.querySelectorAll('#voicePresetGroup .panel-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.activeVoicePreset = btn.dataset.voicePreset;
      const saved = state.voicePresets[state.activeVoicePreset];
      if (saved) {
        if (saved.ttsId && TTS_MODELS.some((t) => t.id === saved.ttsId)) {
          state.ttsId = saved.ttsId;
        }
        state.voiceDraft = normalizeVoicePreset(saved, saved);
        APP.tts.ensureValidVoice();
      }
      syncAudioPanelUI();
      APP.tts.applyLiveSpeed();
      if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
        if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
        else APP.tts.repatchPitch();
      }
      persistSettings();
    });
  });

  speedSlider.addEventListener('input', () => {
    state.voiceDraft.speed = parseFloat(speedSlider.value);
    syncAudioPanelUI();
    APP.tts.applyLiveSpeed();
  });

  pitchSlider.addEventListener('input', () => {
    state.voiceDraft.pitch = parseFloat(pitchSlider.value);
    syncAudioPanelUI();
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) {
        state.ttsPitchChangedWhilePaused = true;
        return;
      }
      clearTimeout(state.ttsPitchRepatchTimer);
      state.ttsPitchRepatchTimer = setTimeout(() => {
        APP.tts.repatchPitch();
      }, 140);
    }
  });

  pitchSlider.addEventListener('change', () => {
    clearTimeout(state.ttsPitchRepatchTimer);
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) {
        state.ttsPitchChangedWhilePaused = true;
        return;
      }
      APP.tts.repatchPitch();
    }
  });

  let voiceSaveFlashTimer = null;
  saveVoicePresetBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const normalized = normalizeVoicePreset(
      Object.assign({}, state.voiceDraft, {
        name: voicePresetNameInput ? voicePresetNameInput.value : state.voiceDraft.name,
        ttsId: state.ttsId,
        voiceId: ttsVoiceIdInput ? ttsVoiceIdInput.value : state.voiceDraft.voiceId,
        sampleTranscript: ttsSampleTranscriptInput ? ttsSampleTranscriptInput.value : state.voiceDraft.sampleTranscript,
        seed: ttsSeedInput ? ttsSeedInput.value : state.voiceDraft.seed
      }),
      state.voiceDraft
    );
    state.voiceDraft = normalized;
    state.voicePresets[state.activeVoicePreset] = normalizeVoicePreset(normalized, normalized);
    syncAudioPanelUI();
    persistSettings(true);

    saveVoicePresetBtn.textContent = 'Saved';
    saveVoicePresetBtn.classList.add('saved');
    clearTimeout(voiceSaveFlashTimer);
    voiceSaveFlashTimer = setTimeout(() => {
      saveVoicePresetBtn.textContent = 'Save';
      saveVoicePresetBtn.classList.remove('saved');
    }, 1200);

    const label = normalized.name || state.activeVoicePreset;
    showToast(`Saved: ${label} · ${normalized.speed.toFixed(2)}x`);
  });

  /* =========================================================================
     4C. AI PERSONA PANEL LOGIC (+ DYNAMIC PER-PERSONA "TTS ТЕГИ" CHECKBOX)
     ========================================================================= */
  let personaTtsTagsToggleBtn = null;
  let personaTtsTagsHintEl = null;
  let personaTtsTagsBoxEl = null;

  function ensurePersonaTtsTagsCheckbox() {
    if (personaTtsTagsToggleBtn || !personaPanel) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'personaTtsTagsToggleBtn';
    btn.setAttribute('role', 'checkbox');
    btn.setAttribute('aria-checked', 'false');
    btn.style.cssText = [
      'width:100%',
      'height:38px',
      'padding:0 12px',
      'border-radius:11px',
      'background-color:var(--menu-dark)',
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'gap:10px',
      'font-size:14px',
      'color:var(--menu-text)',
      'text-align:left',
      'transition:background-color 0.14s ease, color 0.14s ease'
    ].join(';');

    const left = document.createElement('span');
    left.style.cssText = 'display:inline-flex;align-items:center;gap:8px;min-width:0;';

    const title = document.createElement('span');
    title.textContent = 'Auto TTS Tags';
    title.style.cssText = 'color:var(--menu-active-text);font-weight:400;white-space:nowrap;';

    const hint = document.createElement('span');
    hint.textContent = 'Off';
    hint.style.cssText = 'font-size:12px;color:var(--text-meta);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

    left.appendChild(title);
    left.appendChild(hint);

    const box = document.createElement('span');
    box.style.cssText = [
      'width:18px',
      'height:18px',
      'flex-shrink:0',
      'border-radius:5px',
      'background-color:var(--bg-checkbox-off)',
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'transition:background-color 0.14s ease'
    ].join(';');
    box.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--pill-light-text)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" style="opacity:0;transition:opacity 0.14s ease;"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    btn.appendChild(left);
    btn.appendChild(box);
    personaPanel.appendChild(btn);

    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const nextVal = !Boolean(state.personaDraft.ttsTags);
      state.personaDraft.ttsTags = nextVal;
      if (state.personas[state.activePersonaIndex]) {
        state.personas[state.activePersonaIndex].ttsTags = nextVal;
      }
      syncPersonaUI();
      persistSettings(true);
    });

    personaTtsTagsToggleBtn = btn;
    personaTtsTagsHintEl = hint;
    personaTtsTagsBoxEl = box;
  }

  function syncPersonaClearBtn() {
    personaTextareaWrap.classList.toggle('has-text', personaInstructionsInput.value.length > 0);
  }

  function syncPersonaUI() {
    ensurePersonaTtsTagsCheckbox();
    const idx = state.activePersonaIndex;
    const activeSaved = state.personas[idx] || { name: '', instructions: '', ttsTags: false };

    document.querySelectorAll('#personaPresetGroup .panel-preset-btn').forEach((btn) => {
      const i = Number(btn.dataset.personaPreset);
      const p = state.personas[i] || { name: '', instructions: '', ttsTags: false };
      btn.textContent = p.name.trim() ? p.name.trim() : `Persona ${i + 1}`;
      btn.classList.toggle('active', i === idx);
    });

    const dockLabel = activeSaved.name.trim() ? activeSaved.name.trim() : 'AI Persona';
    if (personaDockBtn) {
      personaDockBtn.setAttribute('aria-label', dockLabel);
      personaDockBtn.title = dockLabel;
    }

    personaNameInput.value = state.personaDraft.name;
    personaInstructionsInput.value = state.personaDraft.instructions;
    syncPersonaClearBtn();

    if (personaTtsTagsToggleBtn && personaTtsTagsHintEl && personaTtsTagsBoxEl) {
      const on = Boolean(state.personaDraft.ttsTags);
      personaTtsTagsToggleBtn.setAttribute('aria-checked', String(on));
      personaTtsTagsHintEl.textContent = on ? 'On' : 'Off';
      personaTtsTagsHintEl.style.color = on ? 'var(--text-level)' : 'var(--text-meta)';
      personaTtsTagsBoxEl.style.backgroundColor = on ? 'var(--pill-light-bg)' : 'var(--bg-checkbox-off)';
      const svg = personaTtsTagsBoxEl.querySelector('svg');
      if (svg) svg.style.opacity = on ? '1' : '0';
    }
  }

  document.querySelectorAll('#personaPresetGroup .panel-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const idx = Number(btn.dataset.personaPreset);
      state.activePersonaIndex = idx;
      const p = state.personas[idx] || { name: '', instructions: '', ttsTags: false };
      state.personaDraft = { name: p.name, instructions: p.instructions, ttsTags: Boolean(p.ttsTags) };
      syncPersonaUI();
      persistSettings();
    });
  });

  personaNameInput.addEventListener('input', () => {
    state.personaDraft.name = personaNameInput.value;
  });

  personaNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = personaNameInput.value.trim();
      state.personaDraft.name = trimmed;
      state.personas[state.activePersonaIndex].name = trimmed;
      syncPersonaUI();
      persistSettings(true);
      personaNameInput.blur();
    }
  });

  personaInstructionsInput.addEventListener('input', () => {
    state.personaDraft.instructions = personaInstructionsInput.value;
    syncPersonaClearBtn();
  });

  clearPersonaBtn.addEventListener('pointerdown', (e) => {
    if (state.micState !== 'idle') return;
    e.preventDefault();
  });

  clearPersonaBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    personaInstructionsInput.value = '';
    state.personaDraft.instructions = '';
    syncPersonaClearBtn();
    personaInstructionsInput.focus();
  });

  let personaSaveFlashTimer = null;
  savePersonaPresetBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const idx = state.activePersonaIndex;
    const trimmedName = personaNameInput.value.trim();
    state.personaDraft.name = trimmedName;
    state.personaDraft.instructions = personaInstructionsInput.value;
    state.personas[idx] = {
      name: trimmedName,
      instructions: state.personaDraft.instructions,
      ttsTags: Boolean(state.personaDraft.ttsTags)
    };
    syncPersonaUI();
    persistSettings(true);

    savePersonaPresetBtn.textContent = 'Saved';
    savePersonaPresetBtn.classList.add('saved');
    clearTimeout(personaSaveFlashTimer);
    personaSaveFlashTimer = setTimeout(() => {
      savePersonaPresetBtn.textContent = 'Save';
      savePersonaPresetBtn.classList.remove('saved');
    }, 1200);
    showToast(`Сохранено: ${trimmedName || `Persona ${idx + 1}`}`);
  });

  autoTtsBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    state.autoTts = !state.autoTts;
    autoTtsBtn.classList.toggle('is-active', state.autoTts);
    autoTtsBtn.setAttribute('aria-pressed', String(state.autoTts));
    persistSettings();
  });

  document.getElementById('attachBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    closePopover();
    setBottomPanel(null);
    if (APP.feed) APP.feed.openFilePicker();
  });

  /* =========================================================================
     4D. COMPOSER SEND / STOP & MIC RECORDING LOCK FLOW
     ========================================================================= */
  function syncSendButton() {
    if (state.generatingMsgId) {
      sendBtn.classList.remove('ready');
      sendBtn.classList.add('streaming');
      sendBtn.setAttribute('aria-label', 'Остановить');
      sendIconSvg.innerHTML = '<rect x="7" y="7" width="10" height="10" rx="2.2" fill="currentColor" stroke="none"></rect>';
      return;
    }
    sendBtn.classList.remove('streaming');

    if (state.micState === 'recording') {
      sendBtn.disabled = false;
      sendBtn.removeAttribute('aria-disabled');
      sendBtn.classList.add('ready');
      sendBtn.setAttribute('aria-label', 'Остановить запись и отправить');
      sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
      return;
    }

    const hasPayload =
      state.micState === 'idle' &&
      (chatInput.value.trim().length > 0 || (state.pendingAttachments && state.pendingAttachments.length > 0));
    sendBtn.classList.toggle('ready', hasPayload);
    sendBtn.setAttribute('aria-label', 'Отправить');
    sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
  }

  ['input', 'keyup', 'change'].forEach((evt) => {
    chatInput.addEventListener(evt, () => {
      if (state.micState !== 'idle') return;
      updateComposerLayout();
      syncSendButton();
    });
  });

  chatInput.addEventListener('paste', (e) => {
    if (state.micState !== 'idle') return;
    const cd = e.clipboardData;
    if (cd && cd.items && cd.items.length > 0) {
      const pastedFiles = [];
      for (let i = 0; i < cd.items.length; i++) {
        const it = cd.items[i];
        if (it && it.kind === 'file') {
          const f = it.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        if (APP.feed) APP.feed.processFiles(pastedFiles);
      }
    }
    requestAnimationFrame(() => {
      updateComposerLayout();
      syncSendButton();
    });
  });

  chatInput.addEventListener('keydown', (e) => {
    if (state.micState !== 'idle') {
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 520) {
      e.preventDefault();
      APP.chat.sendOrStop();
    }
  });

  bus.on('models:updated', () => {
    if (state.openPopover === 'model') renderModelDropdownContent();
  });

  APP.ui = {
    syncHeader: syncHeaderUI,
    syncAudioPanel: syncAudioPanelUI,
    syncTtsSamplingDisabled: syncTtsSamplingSlidersDisabledState,
    syncPersona: syncPersonaUI,
    syncSendButton,
    updateComposerLayout,
    syncViewport,
    syncFloatingPanelsPosition,
    updateScrollBottomBtn,
    setBottomPanel,
    openPopover,
    closePopover,
    renderModelDropdown: renderModelDropdownContent
  };
})(window.APP = window.APP || {});
