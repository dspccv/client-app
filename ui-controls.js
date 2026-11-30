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
    popoverBackdrop, popoverMenu, measureCtx
  } = dom;
  const { TTS_MODELS, STT_MODELS, MORPH_MODES, ICONS } = cfg;
  const {
    persistSettings,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    ttsModelSupportsSamplingParams,
    formatCompactInt, showToast, escapeHtml, isEditableTarget
  } = core;

  function syncFloatingPanelsPosition() {
    const rect = tier2Row.getBoundingClientRect();
    if (!rect.height) return;
    const shellRect = appShell.getBoundingClientRect();
    const refBottom = shellRect.height > 0 ? shellRect.bottom : window.innerHeight;
    const bottomOffset = Math.max(76, Math.round(refBottom - rect.top + 10));
    floatingPanelsLayer.style.setProperty('--panels-bottom', `${bottomOffset}px`);
  }

  /* =========================================================================
     iOS VISUAL VIEWPORT KEYBOARD ANCHORING
     Anchor bottomDock & floatingPanelsLayer strictly inside appShell (position: absolute)
     so iOS Safari PWA keyboard animations can never hide the composer behind the keyboard.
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

  function syncViewport() {
    const vv = window.visualViewport;
    const vh = vv ? Math.round(vv.height) : window.innerHeight;
    const vTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;

    if (!isEditableTarget(document.activeElement) && vh > baseViewportHeight) {
      baseViewportHeight = vh;
    }

    const kbDelta = Math.max(window.innerHeight - vh, baseViewportHeight - vh);
    const isKbOpen = kbDelta > 100;

    appShell.style.height = `${vh}px`;
    appShell.style.top = `${vTop}px`;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = isKbOpen ? '8px' : '';

    syncFloatingPanelsPosition();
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
    window.visualViewport.addEventListener('scroll', syncViewport);
  }

  document.addEventListener('focusin', (e) => {
    if (!isEditableTarget(e.target)) return;
    scheduleViewportSync();
    if (e.target === chatInput) {
      setTimeout(() => {
        if (window.scrollY !== 0) {
          try { window.scrollTo(0, 0); } catch (_) {}
        }
        syncViewport();
      }, 120);
    }
  });

  document.addEventListener('focusout', (e) => {
    if (!isEditableTarget(e.target)) return;
    setTimeout(() => {
      if (!isEditableTarget(document.activeElement)) {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      scheduleViewportSync();
    }, 80);
  });

  window.addEventListener('orientationchange', () => {
    baseViewportHeight = 0;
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
          APP.tts.ensureValidVoice();
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'voice') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const voices = APP.tts.getVoices(state.ttsId);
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
     4B. AUDIO (VOICE & MIC) PANEL LOGIC (+ GEMINI TEMPERATURE / TOP P / TOP K)
     ========================================================================= */
  let ttsTempSlider = null;
  let ttsTopPSlider = null;
  let ttsTopKSlider = null;
  let ttsTempVal = null;
  let ttsTopPVal = null;
  let ttsTopKVal = null;
  let ttsSamplingEntries = [];

  function findSliderBlockContainer(sliderEl, valEl, siblingSliderEl) {
    if (!sliderEl || !audioPanel) return null;
    let node = sliderEl.parentElement;
    while (node && node !== audioPanel) {
      const hasVal = !valEl || node.contains(valEl);
      const hasSibling = siblingSliderEl && node.contains(siblingSliderEl);
      if (hasVal && !hasSibling) return node;
      if (hasSibling) break;
      node = node.parentElement;
    }
    return null;
  }

  function updateClonedSliderLabel(clone, newLabel, newSliderId) {
    const lbl = clone.querySelector('label');
    if (lbl) {
      if (lbl.htmlFor === 'pitchSlider') lbl.htmlFor = newSliderId;
      let updated = false;
      lbl.childNodes.forEach((n) => {
        if (n.nodeType === 3 && n.textContent.trim()) {
          n.textContent = newLabel;
          updated = true;
        }
      });
      if (!updated) {
        const innerSpan = Array.from(lbl.querySelectorAll('span')).find(
          (sp) => sp.dataset.ttsSamplingVal !== '1' && sp.id !== newSliderId
        );
        if (innerSpan) {
          innerSpan.textContent = newLabel;
          updated = true;
        }
      }
      if (updated) return;
    }

    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT, null);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const txt = (textNode.textContent || '').trim();
      if (!txt) continue;
      const p = textNode.parentElement;
      if (p && (p.dataset.ttsSamplingVal === '1' || p.id === 'pitchVal')) continue;
      if (/pitch|питч|тон/i.test(txt)) {
        textNode.textContent = newLabel;
        return;
      }
    }

    const fallbackEl = Array.from(clone.querySelectorAll('span, div, p')).find(
      (el) => el.children.length === 0 && el.dataset.ttsSamplingVal !== '1' && el.textContent.trim().length > 0
    );
    if (fallbackEl) {
      fallbackEl.textContent = newLabel;
    }
  }

  function ensureTtsSamplingSliders() {
    if (ttsTempSlider || !audioPanel || !pitchSlider) return;

    const specs = [
      {
        key: 'temperature',
        sliderId: 'ttsTempSlider',
        valId: 'ttsTempVal',
        label: 'Temperature',
        min: '0.00',
        max: '2.00',
        step: '0.05',
        getVal: () => clampTtsTemperature(state.voiceDraft.temperature),
        setVal: (raw) => { state.voiceDraft.temperature = clampTtsTemperature(raw); },
        format: (v) => clampTtsTemperature(v).toFixed(2)
      },
      {
        key: 'topP',
        sliderId: 'ttsTopPSlider',
        valId: 'ttsTopPVal',
        label: 'Top P',
        min: '0.01',
        max: '1.00',
        step: '0.01',
        getVal: () => clampTtsTopP(state.voiceDraft.topP),
        setVal: (raw) => { state.voiceDraft.topP = clampTtsTopP(raw); },
        format: (v) => clampTtsTopP(v).toFixed(2)
      },
      {
        key: 'topK',
        sliderId: 'ttsTopKSlider',
        valId: 'ttsTopKVal',
        label: 'Top K',
        min: '1',
        max: '100',
        step: '1',
        getVal: () => clampTtsTopK(state.voiceDraft.topK),
        setVal: (raw) => { state.voiceDraft.topK = clampTtsTopK(raw); },
        format: (v) => String(clampTtsTopK(v))
      }
    ];

    const pitchBlock = findSliderBlockContainer(pitchSlider, pitchVal, speedSlider);
    const parentEl = pitchBlock ? pitchBlock.parentElement : null;
    const parentCS = parentEl ? window.getComputedStyle(parentEl) : null;
    const gtc = parentCS ? String(parentCS.gridTemplateColumns || '').trim() : '';
    const gridColCount = gtc && gtc !== 'none'
      ? (gtc.includes('repeat(2') ? 2 : gtc.split(/\s+/).length)
      : 1;
    const isTwoColGrid =
      Boolean(parentCS) &&
      (parentCS.display === 'grid' || parentCS.display === 'inline-grid') &&
      gridColCount === 2;
    const isFlexRowNoWrap =
      Boolean(parentCS) &&
      (parentCS.display === 'flex' || parentCS.display === 'inline-flex') &&
      parentCS.flexDirection.startsWith('row') &&
      parentCS.flexWrap === 'nowrap';

    const buildRowFromSpec = (spec) => {
      let rowEl;
      let sliderEl;
      let valEl;

      if (pitchBlock) {
        rowEl = pitchBlock.cloneNode(true);
        rowEl.classList.add('tts-sampling-row');
        rowEl.dataset.ttsSamplingRow = spec.key;

        valEl = rowEl.querySelector('#pitchVal');
        if (valEl) {
          valEl.id = spec.valId;
          valEl.dataset.ttsSamplingVal = '1';
          valEl.textContent = spec.format(spec.getVal());
        }

        sliderEl = rowEl.querySelector('#pitchSlider') || rowEl.querySelector('input[type="range"]');
        if (sliderEl) {
          sliderEl.id = spec.sliderId;
          sliderEl.min = spec.min;
          sliderEl.max = spec.max;
          sliderEl.step = spec.step;
          sliderEl.value = spec.format(spec.getVal());
          sliderEl.setAttribute('aria-label', spec.label);
        }

        updateClonedSliderLabel(rowEl, spec.label, spec.sliderId);
      } else {
        rowEl = document.createElement('div');
        rowEl.className = 'tts-sampling-row tts-sampling-fallback-row';
        rowEl.dataset.ttsSamplingRow = spec.key;

        const head = document.createElement('div');
        head.className = 'tts-sampling-fallback-head';
        const lbl = document.createElement('label');
        lbl.htmlFor = spec.sliderId;
        lbl.textContent = spec.label;
        valEl = document.createElement('span');
        valEl.id = spec.valId;
        valEl.className = 'tts-sampling-fallback-val';
        valEl.dataset.ttsSamplingVal = '1';
        valEl.textContent = spec.format(spec.getVal());
        head.appendChild(lbl);
        head.appendChild(valEl);

        sliderEl = document.createElement('input');
        sliderEl.type = 'range';
        sliderEl.id = spec.sliderId;
        if (pitchSlider.className) sliderEl.className = pitchSlider.className;
        sliderEl.min = spec.min;
        sliderEl.max = spec.max;
        sliderEl.step = spec.step;
        sliderEl.value = spec.format(spec.getVal());
        sliderEl.setAttribute('aria-label', spec.label);

        rowEl.appendChild(head);
        rowEl.appendChild(sliderEl);
      }

      if (sliderEl) {
        sliderEl.addEventListener('input', () => {
          if (state.micState !== 'idle' || !ttsModelSupportsSamplingParams(state.ttsId)) return;
          spec.setVal(parseFloat(sliderEl.value));
          syncAudioPanelUI();
        });
      }

      return { spec, rowEl, sliderEl, valEl };
    };

    const created = specs.map(buildRowFromSpec);
    ttsSamplingEntries = created;

    if (pitchBlock && isFlexRowNoWrap && parentEl) {
      const stack = document.createElement('div');
      stack.className = 'tts-sampling-stack';
      stack.id = 'ttsSamplingStack';
      created.forEach((entry, i) => {
        if (i === 2) entry.rowEl.classList.add('span-full');
        stack.appendChild(entry.rowEl);
      });
      parentEl.insertAdjacentElement('afterend', stack);
    } else if (pitchBlock) {
      let anchor = pitchBlock;
      created.forEach((entry, i) => {
        if (isTwoColGrid && i === 2) entry.rowEl.classList.add('span-full');
        anchor.insertAdjacentElement('afterend', entry.rowEl);
        anchor = entry.rowEl;
      });
    } else {
      let anchor = pitchSlider.parentElement || audioPanel;
      created.forEach((entry) => {
        if (anchor === audioPanel) {
          audioPanel.appendChild(entry.rowEl);
        } else {
          anchor.insertAdjacentElement('afterend', entry.rowEl);
          anchor = entry.rowEl;
        }
      });
    }

    ttsTempSlider = created[0].sliderEl;
    ttsTempVal = created[0].valEl;
    ttsTopPSlider = created[1].sliderEl;
    ttsTopPVal = created[1].valEl;
    ttsTopKSlider = created[2].sliderEl;
    ttsTopKVal = created[2].valEl;
  }

  function syncTtsSamplingSlidersDisabledState() {
    if (!ttsSamplingEntries || ttsSamplingEntries.length === 0) return;
    const supported = ttsModelSupportsSamplingParams(state.ttsId);
    const isLocked = state.micState !== 'idle';
    const disabled = !supported || isLocked;

    ttsSamplingEntries.forEach(({ rowEl, sliderEl }) => {
      if (rowEl) {
        rowEl.classList.toggle('is-disabled', !supported);
      }
      if (sliderEl) {
        sliderEl.disabled = disabled;
        if (disabled) sliderEl.setAttribute('aria-disabled', 'true');
        else sliderEl.removeAttribute('aria-disabled');
      }
    });
  }

  function syncAudioPanelUI() {
    ensureTtsSamplingSliders();

    const d = state.voiceDraft;
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];

    ttsSelectLabel.textContent = ttsObj.name;
    voiceSelectLabel.textContent = APP.tts.resolveVoiceName(state.ttsId, d.voice);
    sttSelectLabel.textContent = sttObj.name;
    morphSelectLabel.textContent = morphObj.name;

    speedSlider.value = d.speed.toFixed(2);
    pitchSlider.value = d.pitch.toFixed(2);
    speedVal.textContent = `${d.speed.toFixed(2)}x`;
    pitchVal.textContent = `${d.pitch.toFixed(2)}x`;

    const tempNum = clampTtsTemperature(d.temperature);
    const topPNum = clampTtsTopP(d.topP);
    const topKNum = clampTtsTopK(d.topK);

    if (ttsTempSlider) ttsTempSlider.value = tempNum.toFixed(2);
    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);
    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);
    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);
    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);
    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);

    syncTtsSamplingSlidersDisabledState();

    document.querySelectorAll('#voicePresetGroup .panel-preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.voicePreset === state.activeVoicePreset);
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
        state.voiceDraft = {
          voice: saved.voice,
          speed: saved.speed,
          pitch: saved.pitch,
          temperature: clampTtsTemperature(saved.temperature),
          topP: clampTtsTopP(saved.topP),
          topK: clampTtsTopK(saved.topK)
        };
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
    const tempNum = clampTtsTemperature(state.voiceDraft.temperature);
    const topPNum = clampTtsTopP(state.voiceDraft.topP);
    const topKNum = clampTtsTopK(state.voiceDraft.topK);
    state.voiceDraft.temperature = tempNum;
    state.voiceDraft.topP = topPNum;
    state.voiceDraft.topK = topKNum;

    state.voicePresets[state.activeVoicePreset] = {
      voice: state.voiceDraft.voice,
      speed: state.voiceDraft.speed,
      pitch: state.voiceDraft.pitch,
      temperature: tempNum,
      topP: topPNum,
      topK: topKNum
    };
    persistSettings(true);
    saveVoicePresetBtn.textContent = 'Saved';
    saveVoicePresetBtn.classList.add('saved');
    clearTimeout(voiceSaveFlashTimer);
    voiceSaveFlashTimer = setTimeout(() => {
      saveVoicePresetBtn.textContent = 'Save';
      saveVoicePresetBtn.classList.remove('saved');
    }, 1200);
    const vName = APP.tts.resolveVoiceName(state.ttsId, state.voiceDraft.voice);
    const extra = ttsModelSupportsSamplingParams(state.ttsId)
      ? ` · T ${tempNum.toFixed(2)} / P ${topPNum.toFixed(2)} / K ${topKNum}`
      : '';
    showToast(`${state.activeVoicePreset}: ${vName} · ${state.voiceDraft.speed.toFixed(2)}x${extra}`);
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
