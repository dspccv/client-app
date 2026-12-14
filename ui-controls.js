(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, dockScrim, bottomDock, tier2Row, floatingPanelsLayer, scrollBottomBtn,
    composerCapsule, composerInputWrap, chatInput, clearInputBtn, sendBtn, sendIconSvg,
    modelBtnLabel, thinkingBtnLabel,
    personaDockBtn, audioDockBtn, autoTtsBtn,
    audioPanel,
    ttsSelectLabel, voiceSelectLabel,
    speedSlider, pitchSlider, speedVal, pitchVal,
    personaPanel, personaSelectBtn, personaSelectLabel,
    personaInstructionsFieldWrap, personaInstructionsPreviewInput,
    personaLinkVoiceBtn, personaLinkVoiceLabel,
    personaPickerBackdrop, personaPickerPanel, personaPickerList,
    personaHistoryAccessBtn, personaHistoryAccessLabel,
    personaAvatarBtn, personaAvatarLabel, personaAvatarFileInput,
    personaBgBtn, personaBgLabel, personaBgFileInput,
    personaDockAvatarImg,
    personaPanelCloseBtn, personaFabCancelBtn, personaFabDoneBtn,
    popoverBackdrop, popoverMenu, drawer, measureCtx
  } = dom;
  const {
    ALL_THINKING_LEVELS, CUSTOM_API_PROVIDERS, CUSTOM_API_PROVIDER_META,
    TTS_MODELS, AI_HISTORY_ACCESS_OPTIONS, PIN_LOCK_MODES, ICONS,
    PERSONA_MODES, TTS_SPEECH_MODES, LORE_DEFAULTS,
    TAG_PACK_REACTIVITY_OPTIONS, TAG_PACK_TRANSITION_OPTIONS,
    TAG_PACK_FX_RATE_OPTIONS, TAG_PACK_STAGES, DSP_PRESETS
  } = cfg;
  /* ARCHIVED: STT & Morph catalogs
  const { STT_MODELS, MORPH_MODES } = cfg;
  const { sttSelectLabel, morphSelectLabel } = dom;
  */
  const {
    persistSettings,
    getTtsProfile, inferPresetTtsId, getTtsTagMode, ttsModelSupportsTagPack, normalizeTagPack, parseStageTagsInput,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, normalizeAiHistoryAccess, normalizePinMode,
    normalizeCustomApiProvider, detectCustomApiProvider, normalizeLockReasoning, normalizeSelfHostUrl, getPersonaLockedModelId, getPersonaEndpointConfig,
    normalizePersonaVisual, normalizePersona, isPersonaDraftDirty,
    generatePersonaId, normalizePersonaMode, normalizeTtsSpeechMode, clampLoreTokenBudget, clampLoreStickyTurns,
    normalizeUserProfile, getEffectiveUserProfile,
    getActivePersona, getPersonaAiHistoryAccess,
    getLlmVendorIcon, getTtsVendorIcon,
    clampDspMacroPercent, normalizeDspPreset, matchDspPresetId, normalizeVoicePreset,
    isVoiceDraftDirty,
    formatUsd3, formatCompactInt, formatAbsoluteChatDate, showToast, escapeHtml, isEditableTarget, clearWindowSelection
  } = core;
  /* ARCHIVED: Server speed clamp
  const { clampTtsServerSpeed } = core;
  */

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

  const audioPanelScrollEl = document.getElementById('audioPanelScroll');
  const personaPanelScrollEl = document.getElementById('personaPanelScroll');
  const drawerPanelScrollEl = document.getElementById('drawerPanelScroll');
  const historyDrawerEl = document.getElementById('historyDrawer');
  const historyPanelScrollEl = document.getElementById('historyPanelScroll');
  const chatPreviewPanelEl = document.getElementById('chatPreviewPanel');
  const chatPreviewInputEl = document.getElementById('chatPreviewInput');
  const audioPanelFabCluster = document.getElementById('audioPanelFabCluster');
  const personaPanelFabCluster = document.getElementById('personaPanelFabCluster');

  const fabLaunchTimers = new WeakMap();

  function setFabClusterExpanded(clusterEl, expanded) {
    if (!clusterEl) return;
    const isExp = Boolean(expanded);
    clusterEl.classList.toggle('is-expanded', isExp);
    clusterEl.querySelectorAll('.fab-sat').forEach((btn) => {
      btn.setAttribute('aria-hidden', String(!isExp));
      btn.tabIndex = isExp ? 0 : -1;
    });
  }

  function triggerFabMainRecoil(btnEl, hostPanelEl) {
    if (!btnEl || (hostPanelEl && !hostPanelEl.classList.contains('open'))) return;
    btnEl.classList.remove('is-launching');
    void btnEl.offsetWidth;
    btnEl.classList.add('is-launching');
    const prevTimer = fabLaunchTimers.get(btnEl);
    if (prevTimer) clearTimeout(prevTimer);
    fabLaunchTimers.set(btnEl, setTimeout(() => {
      fabLaunchTimers.delete(btnEl);
      btnEl.classList.remove('is-launching');
    }, 420));
  }

  function cancelFabMainRecoil(btnEl) {
    if (!btnEl) return;
    const prevTimer = fabLaunchTimers.get(btnEl);
    if (prevTimer) {
      clearTimeout(prevTimer);
      fabLaunchTimers.delete(btnEl);
    }
    btnEl.classList.remove('is-launching');
  }

  const FEED_DEFAULT_PAD_BOTTOM = 38;
  let baseViewportHeight = Math.max(
    window.innerHeight || 0,
    window.visualViewport ? Math.round(window.visualViewport.height) : 0
  );
  let viewportSyncTimers = [];
  let editDesktopRevealTimer = null;
  let kbPanelLift = 0;
  let kbOverlayActive = false;
  let lastKbHeightPx = 0;
  let userScrolledFeedDuringKb = false;
  let editScrollAnim = null;
  let tier2FeedAnim = null;
  let lastFeedBottomPx = null;
  let lastPanelsBottomPx = null;
  let lastPanelsMaxHPx = null;
  let previewNormalBottomPx = null;

  function sampleUiCubicBezier(t, x1, y1, x2, y2) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;
    const sx = (u) => ((ax * u + bx) * u + cx) * u;
    const sy = (u) => ((ay * u + by) * u + cy) * u;
    const sdx = (u) => (3 * ax * u + 2 * bx) * u + cx;
    let u = t;
    for (let i = 0; i < 6; i++) {
      const dx = sx(u) - t;
      if (Math.abs(dx) < 1e-5) break;
      const d = sdx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= dx / d;
    }
    return sy(Math.max(0, Math.min(1, u)));
  }

  function cancelEditScrollAnim(clearPadding = false) {
    if (editDesktopRevealTimer) {
      clearTimeout(editDesktopRevealTimer);
      editDesktopRevealTimer = null;
    }
    if (editScrollAnim) {
      cancelAnimationFrame(editScrollAnim.rafId);
      editScrollAnim = null;
    }
    if (clearPadding && chatFeed.style.paddingBottom) {
      chatFeed.style.paddingBottom = '';
    }
  }

  function isEditScrollAnimating() {
    return Boolean(editScrollAnim || tier2FeedAnim);
  }

  function animateFeedScrollForEdit(targetScrollTop, opts = null) {
    const startScroll = chatFeed.scrollTop;
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    const clampedTarget = Math.max(0, Math.min(Math.round(targetScrollTop), maxScroll));
    const shrinkPad = Boolean(opts && opts.shrinkPad);
    const startPad = shrinkPad ? (parseFloat(chatFeed.style.paddingBottom) || FEED_DEFAULT_PAD_BOTTOM) : null;
    const naturalMax = shrinkPad && Number.isFinite(opts.naturalMaxScroll) ? opts.naturalMaxScroll : clampedTarget;
    const dist = Math.abs(clampedTarget - startScroll);

    if (editScrollAnim) {
      const sameMode = Boolean(editScrollAnim.shrinkPad) === shrinkPad;
      if (sameMode && Math.abs(editScrollAnim.targetScroll - clampedTarget) < 2) {
        return;
      }
      cancelAnimationFrame(editScrollAnim.rafId);
      editScrollAnim = null;
    }

    if (dist < 1.5) {
      if (shrinkPad) {
        chatFeed.style.paddingBottom = '';
        chatFeed.scrollTop = Math.min(chatFeed.scrollTop, Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight));
      }
      updateScrollBottomBtn();
      return;
    }

    const isSmall = dist < 140;
    const duration = isSmall
      ? Math.round(350 + (dist / 140) * 60)
      : Math.round(Math.min(480, 390 + Math.sqrt(dist - 140) * 4.5));

    const rec = {
      rafId: 0,
      startScroll,
      targetScroll: clampedTarget,
      shrinkPad,
      startTime: null
    };
    editScrollAnim = rec;

    const finish = () => {
      if (editScrollAnim !== rec) return;
      editScrollAnim = null;
      if (shrinkPad) {
        chatFeed.style.paddingBottom = '';
      }
      const finalMax = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
      chatFeed.scrollTop = Math.max(0, Math.min(clampedTarget, finalMax));
      if (state.activeChatId && core.recordChatScrollPosition) {
        core.recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, false);
      }
      updateScrollBottomBtn();
    };

    const step = (now) => {
      if (editScrollAnim !== rec) return;
      if (rec.startTime === null) rec.startTime = now;
      const rawT = duration > 0 ? Math.min(1, (now - rec.startTime) / duration) : 1;
      const eased = rawT >= 1
        ? 1
        : isSmall
          ? sampleUiCubicBezier(rawT, 0.36, 0.04, 0.22, 1)
          : sampleUiCubicBezier(rawT, 0.28, 0.06, 0.16, 1);

      const curScroll = startScroll + (clampedTarget - startScroll) * eased;
      if (shrinkPad && startPad !== null) {
        const minNeededPad = FEED_DEFAULT_PAD_BOTTOM + Math.max(0, curScroll - naturalMax);
        const easedPad = startPad + (FEED_DEFAULT_PAD_BOTTOM - startPad) * eased;
        chatFeed.style.paddingBottom = `${Math.max(FEED_DEFAULT_PAD_BOTTOM, Math.ceil(Math.max(minNeededPad, easedPad)))}px`;
      }
      chatFeed.scrollTop = curScroll;

      if (rawT < 1) {
        rec.rafId = requestAnimationFrame(step);
      } else {
        finish();
      }
    };

    rec.rafId = requestAnimationFrame(step);
  }

  chatFeed.addEventListener('touchstart', () => {
    if (tier2FeedAnim) {
      tier2FeedAnim.userScrolled = true;
    }
    if (kbOverlayActive || editScrollAnim) {
      userScrolledFeedDuringKb = true;
      cancelEditScrollAnim(false);
    }
  }, { passive: true });

  chatFeed.addEventListener('wheel', () => {
    if (tier2FeedAnim) {
      tier2FeedAnim.userScrolled = true;
    }
    if (kbOverlayActive || editScrollAnim) {
      userScrolledFeedDuringKb = true;
      cancelEditScrollAnim(false);
    }
  }, { passive: true });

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
    if (lastPanelsBottomPx !== bottomOffsetPx) {
      lastPanelsBottomPx = bottomOffsetPx;
      floatingPanelsLayer.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
      if (personaPickerPanel) {
        personaPickerPanel.style.setProperty('--panels-bottom', `${bottomOffsetPx}px`);
      }
    }
    if (lastPanelsMaxHPx !== maxH) {
      lastPanelsMaxHPx = maxH;
    }
  }

  function syncFloatingPanelsPosition() {
    const fullH = getFullShellHeightPx();
    const normalBottom = getNormalPanelsBottomPx();
    applyPanelsBounds(normalBottom + kbPanelLift, fullH);
  }

  function clampFeedScrollAfterResize(wasNearBottom) {
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    if (wasNearBottom) {
      if (APP.feed && typeof APP.feed.setAutoScroll === 'function') {
        APP.feed.setAutoScroll(true, { programmaticMs: 240 });
      }
      chatFeed.scrollTop = maxScroll;
    } else if (chatFeed.scrollTop > maxScroll) {
      chatFeed.scrollTop = maxScroll;
    }
  }

  function resetPreviewPanelKeyboardLayout() {
    previewNormalBottomPx = null;
    if (chatPreviewPanelEl) {
      chatPreviewPanelEl.classList.remove('is-kb-open');
      chatPreviewPanelEl.style.top = '';
      chatPreviewPanelEl.style.bottom = '';
      chatPreviewPanelEl.style.height = '';
      chatPreviewPanelEl.style.maxHeight = '';
      chatPreviewPanelEl.style.transform = '';
      chatPreviewPanelEl.style.zIndex = '';
    }
    if (chatPreviewInputEl && chatPreviewInputEl.style.maxHeight) {
      chatPreviewInputEl.style.maxHeight = '';
      const inputRow = chatPreviewInputEl.closest('.chat-preview-input-row');
      const isExpanded = Boolean(inputRow && inputRow.classList.contains('is-expanded'));
      if (isExpanded && chatPreviewInputEl.value) {
        chatPreviewInputEl.style.height = 'auto';
        const nextH = Math.max(32, Math.min(chatPreviewInputEl.scrollHeight, 164));
        chatPreviewInputEl.style.height = `${nextH}px`;
        chatPreviewInputEl.classList.toggle('is-scrollable', chatPreviewInputEl.scrollHeight > 165);
      } else {
        chatPreviewInputEl.style.height = '';
        chatPreviewInputEl.classList.remove('is-scrollable');
      }
    }
    if (chatPreviewPanelEl) {
      const previewEditTa = chatPreviewPanelEl.querySelector('.msg-note-card.is-editing .msg-note-edit-ta');
      if (previewEditTa && previewEditTa.style.maxHeight && parseFloat(previewEditTa.style.maxHeight) < 219) {
        previewEditTa.style.maxHeight = '220px';
        if (previewEditTa.scrollHeight > previewEditTa.offsetHeight + 2) {
          const prevScroll = previewEditTa._userInteracted ? previewEditTa.scrollTop : 0;
          previewEditTa.style.height = `${Math.max(72, Math.min(previewEditTa.scrollHeight, 220))}px`;
          previewEditTa.scrollTop = prevScroll;
        }
      }
    }
  }

  function clearKeyboardOverlayAdjustments() {
    const hadDockLift = lastFeedBottomPx !== null;
    const curFeedPad = parseFloat(chatFeed.style.paddingBottom) || 0;
    const hadFeedPad = curFeedPad > FEED_DEFAULT_PAD_BOTTOM + 1;
    const wasNearBottom = hadDockLift
      ? (
          (APP.feed && typeof APP.feed.isAutoScrollEnabled === 'function' && APP.feed.isAutoScrollEnabled()) ||
          (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 80
        )
      : false;

    cancelTier2FeedAnim(true);
    kbOverlayActive = false;
    lastKbHeightPx = 0;
    userScrolledFeedDuringKb = false;
    kbPanelLift = 0;
    lastFeedBottomPx = null;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    chatFeed.style.removeProperty('--feed-bottom');
    if (audioPanel) audioPanel.style.paddingBottom = '';
    if (audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
    if (personaPanel) personaPanel.style.paddingBottom = '';
    if (personaPanelScrollEl) personaPanelScrollEl.style.paddingBottom = '';
    if (drawer) drawer.style.paddingBottom = '';
    if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';
    resetPreviewPanelKeyboardLayout();

    const openEditTa = chatFeed.querySelector('.msg-user-card.is-editing .msg-edit-ta, .msg-note-card.is-editing .msg-edit-ta');
    if (openEditTa && openEditTa.style.maxHeight && parseFloat(openEditTa.style.maxHeight) < 219) {
      const minH = openEditTa.classList.contains('msg-note-edit-ta') ? 72 : 64;
      openEditTa.style.maxHeight = '220px';
      if (openEditTa.scrollHeight > openEditTa.offsetHeight + 2) {
        const prevScroll = openEditTa._userInteracted ? openEditTa.scrollTop : 0;
        openEditTa.style.height = `${Math.max(minH, Math.min(openEditTa.scrollHeight, 220))}px`;
        openEditTa.scrollTop = prevScroll;
      }
    }

    if (hadDockLift) {
      cancelEditScrollAnim(true);
      clampFeedScrollAfterResize(wasNearBottom);
      return;
    }

    if (hadFeedPad) {
      const extraPad = Math.max(0, curFeedPad - FEED_DEFAULT_PAD_BOTTOM);
      const naturalMaxScroll = Math.max(0, (chatFeed.scrollHeight - extraPad) - chatFeed.clientHeight);
      if (chatFeed.scrollTop > naturalMaxScroll + 1.5) {
        animateFeedScrollForEdit(naturalMaxScroll, { shrinkPad: true, naturalMaxScroll });
      } else {
        cancelEditScrollAnim(true);
      }
    } else if (chatFeed.style.paddingBottom) {
      cancelEditScrollAnim(true);
    }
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

  function computeEditRevealTargetScroll(el, safeTop, safeBottom) {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const curScroll = chatFeed.scrollTop;
    if (rect.bottom > safeBottom) {
      return curScroll + Math.ceil(rect.bottom - safeBottom);
    }
    if (rect.top < safeTop) {
      return Math.max(0, curScroll - Math.ceil(safeTop - rect.top));
    }
    return null;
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

    if (appShell.style.height !== '') appShell.style.height = '';
    if (appShell.style.top !== '0px') appShell.style.top = '0px';

    if (isKbOpen && (window.scrollY > 0 || vTop > 0)) {
      try { window.scrollTo(0, 0); } catch (_) {}
    }

    if (!isKbOpen) {
      if (
        kbOverlayActive ||
        lastFeedBottomPx !== null ||
        (chatFeed.style.paddingBottom && (!editScrollAnim || !editScrollAnim.shrinkPad)) ||
        (drawer && drawer.style.paddingBottom) ||
        (historyDrawerEl && historyDrawerEl.style.paddingBottom) ||
        (chatPreviewPanelEl && chatPreviewPanelEl.classList.contains('is-kb-open'))
      ) {
        clearKeyboardOverlayAdjustments();
      }
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    if (Math.abs(kbHeight - lastKbHeightPx) >= 20) {
      userScrolledFeedDuringKb = false;
      lastKbHeightPx = kbHeight;
    }
    kbOverlayActive = true;
    const safeTop = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const safeBottom = Math.max(safeTop + 60, vh - 14);
    const inTextModal = Boolean(activeEl && activeEl.closest && activeEl.closest('.ios-text-modal'));
    if (inTextModal) {
      resetPreviewPanelKeyboardLayout();
      bottomDock.style.bottom = '0px';
      bottomDock.style.paddingBottom = '';
      if (lastFeedBottomPx !== null) {
        lastFeedBottomPx = null;
        chatFeed.style.removeProperty('--feed-bottom');
      }
      updateScrollBottomBtn();
      return;
    }

    const inChatInput = activeEl === chatInput;
    const activePanel = activeEl && activeEl.closest ? activeEl.closest('.slide-panel') : null;
    const inDrawer = Boolean(drawer && activeEl && drawer.contains(activeEl));
    const inPreviewPanel = Boolean(chatPreviewPanelEl && activeEl && chatPreviewPanelEl.contains(activeEl));
    const inHistoryDrawer = Boolean(historyDrawerEl && activeEl && historyDrawerEl.contains(activeEl));
    const inChatFeed = Boolean(chatFeed && activeEl && chatFeed.contains(activeEl));

    if (!inPreviewPanel) {
      resetPreviewPanelKeyboardLayout();
    }

    if (inChatInput) {
      if (tier2FeedAnim) {
        cancelTier2FeedAnim(true);
      }
      cancelEditScrollAnim(true);
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      if (personaPanelScrollEl) personaPanelScrollEl.style.paddingBottom = '';
      if (drawer) drawer.style.paddingBottom = '';
      if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';

      bottomDock.style.bottom = `${kbHeight}px`;
      bottomDock.style.paddingBottom = '8px';
      const dockH = Math.round(bottomDock.getBoundingClientRect().height || 140);
      const nextFeedBottom = dockH + kbHeight;
      if (lastFeedBottomPx !== nextFeedBottom) {
        const wasNearBottom =
          (APP.feed && typeof APP.feed.isAutoScrollEnabled === 'function' && APP.feed.isAutoScrollEnabled()) ||
          (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 80;
        lastFeedBottomPx = nextFeedBottom;
        chatFeed.style.setProperty('--feed-bottom', `${nextFeedBottom}px`);
        clampFeedScrollAfterResize(wasNearBottom);
      }
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    if (lastFeedBottomPx !== null) {
      lastFeedBottomPx = null;
      chatFeed.style.removeProperty('--feed-bottom');
    }

    const normalBottom = getNormalPanelsBottomPx();

    if (activePanel) {
      cancelEditScrollAnim(true);
      if (drawer) drawer.style.paddingBottom = '';
      if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';

      if (activePanel === audioPanel || activePanel === personaPanel) {
        kbPanelLift = 0;
        if (activePanel === audioPanel && personaPanelScrollEl) personaPanelScrollEl.style.paddingBottom = '';
        if (activePanel === personaPanel && audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
        applyPanelsBounds(normalBottom, fullH);
        const scrollHost = activePanel === audioPanel
          ? (audioPanelScrollEl || audioPanel)
          : (personaPanelScrollEl || personaPanel);
        const extraPad = Math.max(24, kbHeight + 28);
        scrollHost.style.paddingBottom = `${extraPad}px`;
        scrollContainerToRevealEl(scrollHost, activeEl, safeTop + 52, safeBottom);
      } else {
        if (audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
        const maxNormalH = Math.max(160, Math.round(fullH - normalBottom - safeTop - 10));
        applyPanelsBounds(normalBottom + kbPanelLift, fullH);

        const rect = activeEl.getBoundingClientRect();
        const overlap = Math.ceil(rect.bottom - safeBottom);

        if (overlap > 0) {
          const isTallPanel = activePanel.scrollHeight > activePanel.clientHeight + 2 || activePanel.offsetHeight >= maxNormalH - 20;
          if (isTallPanel) {
            const extraPad = Math.max(12, kbHeight - normalBottom + 28);
            activePanel.style.paddingBottom = `${extraPad}px`;
            scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
          } else {
            const maxLift = Math.max(0, kbHeight + 10 - normalBottom);
            kbPanelLift = Math.min(maxLift, kbPanelLift + overlap);
            applyPanelsBounds(normalBottom + kbPanelLift, fullH);
            scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
          }
        } else if (rect.top < safeTop + 6) {
          scrollContainerToRevealEl(activePanel, activeEl, safeTop + 6, safeBottom);
        }
      }
    } else {
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      if (personaPanelScrollEl) personaPanelScrollEl.style.paddingBottom = '';
      applyPanelsBounds(normalBottom, fullH);

      if (inDrawer) {
        cancelEditScrollAnim(true);
        if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';
        drawer.style.paddingBottom = `${kbHeight + 24}px`;
        scrollContainerToRevealEl(drawerPanelScrollEl || drawer, activeEl, safeTop + 6, safeBottom);
      } else if (inPreviewPanel) {
        cancelEditScrollAnim(true);
        if (drawer) drawer.style.paddingBottom = '';
        if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';

        const hostRect = historyDrawerEl
          ? historyDrawerEl.getBoundingClientRect()
          : appShell.getBoundingClientRect();
        if (previewNormalBottomPx === null && !chatPreviewPanelEl.classList.contains('is-kb-open')) {
          const csBottom = parseFloat(window.getComputedStyle(chatPreviewPanelEl).bottom);
          previewNormalBottomPx = Number.isFinite(csBottom) && csBottom >= 0 ? Math.round(csBottom) : 0;
        }
        const normalBottomPx = previewNormalBottomPx !== null ? previewNormalBottomPx : 0;
        const kbOverlap = Math.max(0, Math.ceil(hostRect.bottom - vh));
        const maxAllowedBottom = Math.max(0, Math.floor(hostRect.height - 200));
        const nextBottom = Math.min(maxAllowedBottom, Math.max(normalBottomPx, kbOverlap));
        const availH = Math.max(200, Math.floor(hostRect.height - nextBottom));

        chatPreviewPanelEl.classList.add('is-kb-open');
        chatPreviewPanelEl.style.top = '0px';
        chatPreviewPanelEl.style.bottom = `${nextBottom}px`;
        chatPreviewPanelEl.style.height = 'auto';
        chatPreviewPanelEl.style.maxHeight = `${availH}px`;
        chatPreviewPanelEl.style.transform = 'translate3d(0, 0, 0)';
        chatPreviewPanelEl.style.zIndex = '8';

        if (activeEl === chatPreviewInputEl) {
          const hdrEl = chatPreviewPanelEl.querySelector('.chat-preview-header');
          const tbEl = chatPreviewPanelEl.querySelector('.chat-preview-toolbar');
          const modeActionsEl = chatPreviewPanelEl.querySelector('.chat-preview-mode-actions');
          const hdrH = hdrEl ? Math.ceil(hdrEl.getBoundingClientRect().height) : 74;
          const tbH = tbEl ? Math.ceil(tbEl.getBoundingClientRect().height) : 28;
          const modeActionsH = modeActionsEl ? Math.ceil(modeActionsEl.getBoundingClientRect().height) + 16 : 0;
          const maxTaH = Math.max(54, Math.min(164, Math.floor(availH - (hdrH + tbH + modeActionsH + 136))));
          const prevMaxH = parseFloat(chatPreviewInputEl.style.maxHeight) || 164;
          if (Math.abs(prevMaxH - maxTaH) >= 2) {
            chatPreviewInputEl.style.maxHeight = `${maxTaH}px`;
          }
          const inputRow = chatPreviewInputEl.closest('.chat-preview-input-row');
          const isExpanded = Boolean(inputRow && inputRow.classList.contains('is-expanded'));
          if (isExpanded && chatPreviewInputEl.value) {
            chatPreviewInputEl.style.height = 'auto';
            const nextH = Math.max(32, Math.min(chatPreviewInputEl.scrollHeight, maxTaH));
            chatPreviewInputEl.style.height = `${nextH}px`;
            chatPreviewInputEl.classList.toggle('is-scrollable', chatPreviewInputEl.scrollHeight > maxTaH + 1);
          }
        } else if (activeEl && activeEl.tagName === 'TEXTAREA') {
          const previewFeedEl = chatPreviewPanelEl.querySelector('.chat-preview-feed');
          const editCard = activeEl.closest ? activeEl.closest('.msg-note-card.is-editing') : null;
          if (previewFeedEl && editCard) {
            const feedRect = previewFeedEl.getBoundingClientRect();
            const btnBar = editCard.querySelector('.msg-note-edit-actions');
            const lblEl = editCard.querySelector('.msg-note-label');
            const btnBarH = btnBar ? Math.ceil(btnBar.getBoundingClientRect().height + 10) : 42;
            const lblH = lblEl ? Math.ceil(lblEl.getBoundingClientRect().height + 6) : 16;
            const cardCs = window.getComputedStyle(editCard);
            const cardPadV = (parseFloat(cardCs.paddingTop) || 10) + (parseFloat(cardCs.paddingBottom) || 12);
            const availCardH = Math.max(120, Math.floor(feedRect.height - 20));
            const maxTaH = Math.max(72, Math.min(220, Math.floor(availCardH - btnBarH - lblH - cardPadV)));
            const prevMaxH = parseFloat(activeEl.style.maxHeight) || 220;
            if (Math.abs(prevMaxH - maxTaH) >= 2) {
              activeEl.style.maxHeight = `${maxTaH}px`;
            }
            if (activeEl.offsetHeight > maxTaH + 1) {
              const prevScroll = activeEl._userInteracted ? activeEl.scrollTop : 0;
              activeEl.style.height = `${maxTaH}px`;
              activeEl.scrollTop = prevScroll;
            }
            scrollContainerToRevealEl(previewFeedEl, editCard, Math.ceil(feedRect.top) + 8, Math.floor(feedRect.bottom) - 8);
          }
        }
      } else if (inHistoryDrawer) {
        cancelEditScrollAnim(true);
        if (drawer) drawer.style.paddingBottom = '';
        historyDrawerEl.style.paddingBottom = `${kbHeight + 24}px`;
        if (dom.chatListEl && dom.chatListEl.contains(activeEl)) {
          scrollContainerToRevealEl(dom.chatListEl, activeEl, safeTop + 6, safeBottom);
        }
        scrollContainerToRevealEl(historyPanelScrollEl || historyDrawerEl, activeEl, safeTop + 6, safeBottom);
      } else if (inChatFeed) {
        if (drawer) drawer.style.paddingBottom = '';
        if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';
        if (editScrollAnim && editScrollAnim.shrinkPad) {
          cancelEditScrollAnim(false);
        }
        const targetPad = kbHeight + 48;
        if (Math.abs((parseFloat(chatFeed.style.paddingBottom) || 0) - targetPad) >= 2) {
          chatFeed.style.paddingBottom = `${targetPad}px`;
        }

        const editCard = activeEl && activeEl.closest ? activeEl.closest('.msg-user-card, .msg-note-card') : null;
        const revealTarget = editCard || activeEl;
        const feedRect = chatFeed.getBoundingClientRect();
        const feedSafeTop = Math.max(safeTop + 6, Math.ceil(feedRect.top) + 8);
        const editSafeBottom = Math.max(feedSafeTop + 120, vh - 18);

        if (editCard && activeEl.tagName === 'TEXTAREA') {
          const btnBar = editCard.querySelector('.msg-edit-actions');
          const lblEl = editCard.querySelector('.msg-note-label');
          const btnBarH = btnBar ? Math.ceil(btnBar.getBoundingClientRect().height + 10) : 44;
          const lblH = lblEl ? Math.ceil(lblEl.getBoundingClientRect().height + 6) : 0;
          const cardCs = window.getComputedStyle(editCard);
          const cardPadV = (parseFloat(cardCs.paddingTop) || 13) + (parseFloat(cardCs.paddingBottom) || 13);
          const availCardH = Math.max(120, editSafeBottom - feedSafeTop);
          const minTaH = activeEl.classList.contains('msg-note-edit-ta') ? 72 : 64;
          const maxTaH = Math.max(minTaH, Math.min(220, Math.floor(availCardH - btnBarH - lblH - cardPadV)));
          const prevMaxH = parseFloat(activeEl.style.maxHeight) || 220;
          if (Math.abs(prevMaxH - maxTaH) >= 2) {
            activeEl.style.maxHeight = `${maxTaH}px`;
          }
          if (activeEl.offsetHeight > maxTaH + 1) {
            const prevScroll = activeEl._userInteracted ? activeEl.scrollTop : 0;
            activeEl.style.height = `${maxTaH}px`;
            activeEl.scrollTop = prevScroll;
          }
        }

        if (!userScrolledFeedDuringKb) {
          const targetScroll = computeEditRevealTargetScroll(revealTarget, feedSafeTop, editSafeBottom);
          if (targetScroll !== null) {
            animateFeedScrollForEdit(targetScroll);
          }
        }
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
      const needsReset = window.scrollY > 0 || (window.visualViewport && window.visualViewport.offsetTop > 0);
      if (needsReset) {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      if (kbOverlayActive || isEditableTarget(document.activeElement) || needsReset) {
        syncViewport();
      }
    });
  }

  document.addEventListener('focusin', (e) => {
    if (!isEditableTarget(e.target)) return;
    if (e.target.closest && !e.target.closest('.slide-panel')) {
      kbPanelLift = 0;
    }
    if (chatFeed && chatFeed.contains(e.target)) {
      userScrolledFeedDuringKb = false;
      if (editDesktopRevealTimer) clearTimeout(editDesktopRevealTimer);
      editDesktopRevealTimer = setTimeout(() => {
        editDesktopRevealTimer = null;
        if (kbOverlayActive || userScrolledFeedDuringKb) return;
        const ae = document.activeElement;
        if (!ae || !chatFeed.contains(ae)) return;
        const editCard = ae.closest ? ae.closest('.msg-user-card.is-editing, .msg-note-card.is-editing') : null;
        if (!editCard) return;
        const feedRect = chatFeed.getBoundingClientRect();
        const targetScroll = computeEditRevealTargetScroll(editCard, Math.ceil(feedRect.top) + 8, Math.floor(feedRect.bottom) - 12);
        if (targetScroll !== null) animateFeedScrollForEdit(targetScroll);
      }, 220);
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
    previewNormalBottomPx = null;
    scheduleViewportSync();
  });

  /* =========================================================================
     SCROLL-TO-BOTTOM FLOATING BUTTON VISIBILITY
     ========================================================================= */
  let lastScrollBtnVisible = null;
  let scrollBtnRafId = null;

  function updateScrollBottomBtn() {
    const distFromBottom = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
    const shouldShow =
      distFromBottom > 70 &&
      !state.activeBottomPanel &&
      !isPersonaPickerOpen();
    if (shouldShow !== lastScrollBtnVisible) {
      lastScrollBtnVisible = shouldShow;
      scrollBottomBtn.classList.toggle('visible', shouldShow);
    }
  }

  chatFeed.addEventListener('scroll', () => {
    if (scrollBtnRafId) return;
    scrollBtnRafId = requestAnimationFrame(() => {
      scrollBtnRafId = null;
      updateScrollBottomBtn();
    });
  }, { passive: true });

  scrollBottomBtn.addEventListener('click', (e) => {
    if (e) e.stopPropagation();
    if (APP.feed && typeof APP.feed.scrollToBottomSmooth === 'function') {
      APP.feed.scrollToBottomSmooth();
      return;
    }
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    chatFeed.scrollTo({ top: maxScroll, behavior: 'smooth' });
  });

  /* =========================================================================
     COMPOSER AUTO-EXPAND / AUTO-COLLAPSE + CLEAR (×) BUTTON
     ========================================================================= */
  function getAvailSingleWidth() {
    const capW = composerCapsule.clientWidth;
    if (!capW) return 140;
    return Math.max(44, capW - 20 - 132 - 12 - 28);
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
    if (chatInput.dataset.jumpCaretEnd === '1') {
      chatInput.scrollTop = chatInput.scrollHeight;
    }
    syncFloatingPanelsPosition();
  }

  clearInputBtn.addEventListener('pointerdown', (e) => {
    if (state.micState !== 'idle') return;
    e.preventDefault();
  });

  clearInputBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (state.micState !== 'idle') return;
    const wasFocused = document.activeElement === chatInput;
    chatInput.value = '';
    delete chatInput.dataset.jumpCaretEnd;
    updateComposerLayout();
    syncSendButton();
    if (wasFocused) {
      try { chatInput.focus(); } catch (_) {}
    }
  });

  window.addEventListener('resize', () => {
    updateComposerLayout();
    syncFloatingPanelsPosition();
    if (isPersonaPickerOpen()) {
      syncPersonaPickerPadding();
      snapPersonaPickerImmediate();
    }
    updateScrollBottomBtn();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      updateComposerLayout();
      syncFloatingPanelsPosition();
    });
  }

  /* =========================================================================
     1. HEADER SYNC (ALWAYS SHOWS "None" WHEN THINKING IS OFF / UNAVAILABLE)
     ========================================================================= */
  function syncHeaderUI() {
    const curModel = APP.chat.getCurrentModel();
    modelBtnLabel.textContent = curModel ? curModel.label : state.modelLabel;

    const availableLevels = APP.chat.getAvailableThinkingLevels(curModel);
    const hasThinking = !(availableLevels.length <= 1 && availableLevels[0].id === 'none');
    const thinkObj = availableLevels.find((t) => t.id === state.thinking)
      || availableLevels.find((t) => t.id === 'none')
      || availableLevels[availableLevels.length - 1];

    thinkingBtnLabel.textContent = (!hasThinking || state.thinking === 'none' || !thinkObj)
      ? 'None'
      : thinkObj.label;
    thinkingBtnLabel.classList.remove('hidden');
  }

  function setBottomPanel(nextPanel) {
    if (state.micState !== 'idle' && nextPanel !== null) return;

    if (isVoicePresetContextMenuOpen()) {
      closeVoicePresetContextMenu();
    }
    if (nextPanel !== null && isPersonaPickerOpen()) {
      closePersonaPicker();
    }
    if (state.openPopover) {
      closePopover();
    }
    if (nextPanel !== 'audio' && APP.inspector && APP.inspector.isOpen && APP.inspector.isOpen()) {
      APP.inspector.close();
    }
    if (nextPanel !== null) {
      if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) {
        APP.drawer.close();
      }
      if (APP.history && APP.history.isOpen && APP.history.isOpen()) {
        APP.history.close();
      }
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
    dockScrim.classList.toggle('visible', false);

    audioDockBtn.classList.toggle('is-active', isAudio);
    personaDockBtn.classList.toggle('is-active', isPersona || isPersonaPickerOpen());

    if (isAudio && wasAudioDraftDirty) {
      triggerFabMainRecoil(audioPanelCloseBtn, audioPanel);
    } else if (!isAudio) {
      cancelFabMainRecoil(audioPanelCloseBtn);
    }

    if (isPersona && wasPersonaDraftDirty) {
      triggerFabMainRecoil(personaPanelCloseBtn, personaPanel);
    } else if (!isPersona) {
      cancelFabMainRecoil(personaPanelCloseBtn);
    }

    updateScrollBottomBtn();
  }

  function toggleBottomPanel(panelName) {
    if (state.micState !== 'idle') return;
    const wasOpen = state.activeBottomPanel === panelName;
    setBottomPanel(wasOpen ? null : panelName);
  }

  /* =========================================================================
     1A. OLED CENTER-STAGE PERSONA PICKER OVERLAY & DOCK GESTURES
     - Short tap on #personaDockBtn -> Frameless OLED Persona Picker (8 visible slots)
     - Combination-lock cylindrical drum physics (60/120fps rAF):
       * Non-linear drag detent notches (soft hold in valleys, crisp click-over across ridges)
       * Periodic magnetic ratchet torque during coast + subtle underdamped spring click-in
       * Distinct tick click animation per notch & tactile seat click-in glow + bloom on settle
       * Optical center lens lift (smooth S-curve parting, convex scale 1.00->1.052, early slate-to-OLED fade)
     - Main OLED plaque shows strictly vendor logos (LLM first, linked TTS second) with smooth crossfade
     - Peripheral plaques show persona + LLM + spaced link + wave + TTS
     - Tap any slot (peripheral or centered) -> selects persona & closes picker
     - Press-and-hold on #personaDockBtn -> Full-screen #personaPanel
     - Press-and-hold on CENTERED ACTIVE persona inside Picker -> #personaPanel (closes Picker)
     - Press-and-hold on NON-selected personas -> disabled
     ========================================================================= */
  const PERSONA_HOLD_MS = 420;
  const PERSONA_HOLD_MOVE_CANCEL_PX = 8;
  const PP_SLOT_H = 46;
  const PP_GAP = 4;
  const PP_STRIDE = PP_SLOT_H + PP_GAP;
  const PP_CENTER_H = 96;
  const PP_EXTRA_SPREAD = Math.round((PP_CENTER_H - PP_SLOT_H) / 2) + PP_GAP;
  const PP_DRAG_PX_PER_SLOT = 76;
  const PP_DRAG_DETENT = 0.50;
  const PP_MAX_VEL = 11.2;
  const PP_DECAY = 1.90;
  const PP_DETENT_TORQUE = 24.0;
  const PP_DETENT_BARRIER = PP_DETENT_TORQUE / Math.PI;
  const PP_SPRING_K = 285;
  const PP_SPRING_C = 26.8;
  const PP_OVERSCROLL_MAX = 0.34;
  const PP_TWO_PI = Math.PI * 2;

  const personaPickerCenterOled = document.getElementById('personaPickerCenterOled');
  const personaPickerCenterRail = document.getElementById('personaPickerCenterRail');

  let ppSlotEls = [];
  let ppCenterCardEls = [];
  let ppCenterCardInnerEls = [];
  let ppSlotPointerNone = [];
  let ppSlotHidden = [];
  let ppSlotBgOp = [];
  let ppCardHidden = [];
  let ppPos = 0;
  let ppVel = 0;
  let ppPhase = 'idle'; // 'idle' | 'drag' | 'coast' | 'snap'
  let ppSnapTarget = 0;
  let ppSeatClickFired = true;
  let ppAnimRafId = 0;
  let ppLastAnimTs = 0;
  let ppCenteredIdx = 0;
  let ppLastTickIdx = 0;
  let ppGlowTimer = null;
  let ppCardAnimTimer = null;
  let ppCardAnimEl = null;
  let ppCancelCenterHold = null;
  let ppSuppressClickUntil = 0;
  let ppActiveDragging = false;
  let ppWheelSnapTimer = null;

  function isPersonaPickerOpen() {
    return Boolean(personaPickerPanel && personaPickerPanel.classList.contains('open'));
  }

  function isPersonaPickerUserDragging() {
    return ppActiveDragging;
  }

  function clearPersonaPickerClickAnims() {
    if (ppGlowTimer) {
      clearTimeout(ppGlowTimer);
      ppGlowTimer = null;
    }
    if (ppCardAnimTimer) {
      clearTimeout(ppCardAnimTimer);
      ppCardAnimTimer = null;
    }
    if (personaPickerCenterOled) {
      personaPickerCenterOled.classList.remove('is-tick-glow', 'is-seat-glow');
    }
    if (ppCardAnimEl) {
      ppCardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      ppCardAnimEl = null;
    }
  }

  function triggerPersonaPickerTickClick(idx, dir) {
    const innerEl = ppCenterCardInnerEls[idx];
    if (innerEl) {
      if (ppCardAnimEl && ppCardAnimEl !== innerEl) {
        ppCardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      }
      if (ppCardAnimTimer) {
        clearTimeout(ppCardAnimTimer);
        ppCardAnimTimer = null;
      }
      innerEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      void innerEl.offsetWidth;
      const cls = dir >= 0 ? 'is-tick-down' : 'is-tick-up';
      innerEl.classList.add(cls);
      ppCardAnimEl = innerEl;
      ppCardAnimTimer = setTimeout(() => {
        ppCardAnimTimer = null;
        innerEl.classList.remove('is-tick-down', 'is-tick-up');
        if (ppCardAnimEl === innerEl) ppCardAnimEl = null;
      }, 160);
    }

    if (personaPickerCenterOled) {
      if (ppGlowTimer) {
        clearTimeout(ppGlowTimer);
        ppGlowTimer = null;
      }
      personaPickerCenterOled.classList.remove('is-tick-glow', 'is-seat-glow');
      void personaPickerCenterOled.offsetWidth;
      personaPickerCenterOled.classList.add('is-tick-glow');
      ppGlowTimer = setTimeout(() => {
        ppGlowTimer = null;
        if (personaPickerCenterOled) personaPickerCenterOled.classList.remove('is-tick-glow');
      }, 170);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(5);
    } catch (_) {}
  }

  function triggerPersonaPickerSeatClick(idx) {
    const innerEl = ppCenterCardInnerEls[idx];
    if (innerEl) {
      if (ppCardAnimEl && ppCardAnimEl !== innerEl) {
        ppCardAnimEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      }
      if (ppCardAnimTimer) {
        clearTimeout(ppCardAnimTimer);
        ppCardAnimTimer = null;
      }
      innerEl.classList.remove('is-tick-down', 'is-tick-up', 'is-seat-click');
      void innerEl.offsetWidth;
      innerEl.classList.add('is-seat-click');
      ppCardAnimEl = innerEl;
      ppCardAnimTimer = setTimeout(() => {
        ppCardAnimTimer = null;
        innerEl.classList.remove('is-seat-click');
        if (ppCardAnimEl === innerEl) ppCardAnimEl = null;
      }, 280);
    }

    if (personaPickerCenterOled) {
      if (ppGlowTimer) {
        clearTimeout(ppGlowTimer);
        ppGlowTimer = null;
      }
      personaPickerCenterOled.classList.remove('is-tick-glow', 'is-seat-glow');
      void personaPickerCenterOled.offsetWidth;
      personaPickerCenterOled.classList.add('is-seat-glow');
      ppGlowTimer = setTimeout(() => {
        ppGlowTimer = null;
        if (personaPickerCenterOled) personaPickerCenterOled.classList.remove('is-seat-glow');
      }, 300);
    }

    try {
      if (navigator.vibrate) navigator.vibrate(8);
    } catch (_) {}
  }

  function stopPersonaPickerPhysics() {
    if (ppAnimRafId) {
      cancelAnimationFrame(ppAnimRafId);
      ppAnimRafId = 0;
    }
    ppLastAnimTs = 0;
    if (ppPhase !== 'drag') {
      ppPhase = 'idle';
    }
  }

  function clearPersonaPickerWheelTimer() {
    if (ppWheelSnapTimer) {
      clearTimeout(ppWheelSnapTimer);
      ppWheelSnapTimer = null;
    }
  }

  function getPersonaPickerMetrics(count) {
    const n = Math.max(1, Number(count) || 1);
    let stageH;
    if (n === 1) {
      stageH = 132;
    } else {
      const maxSide = Math.min(3.5, n - 1);
      stageH = Math.min(462, Math.round(2 * (PP_EXTRA_SPREAD + maxSide * PP_STRIDE + PP_SLOT_H / 2 + 12)));
    }
    if (stageH % 2 !== 0) stageH += 1;
    return { stageH };
  }

  function syncPersonaPickerPadding() {
    if (!personaPickerPanel) return 0;
    const count = ppSlotEls.length || (Array.isArray(state.personas) ? state.personas.length : 1);
    const { stageH } = getPersonaPickerMetrics(count);
    personaPickerPanel.style.setProperty('--pp-stage-h', `${stageH}px`);
    return stageH;
  }

  function applyPersonaPickerRubberBand(rawPos, maxIdx) {
    if (rawPos < 0) {
      const over = -rawPos;
      const damped = over / (1 + over * 2.8);
      return -Math.min(PP_OVERSCROLL_MAX, damped);
    }
    if (rawPos > maxIdx) {
      const over = rawPos - maxIdx;
      const damped = over / (1 + over * 2.8);
      return maxIdx + Math.min(PP_OVERSCROLL_MAX, damped);
    }
    return rawPos;
  }

  // Combination-lock drag detent warp: soft resistance in each valley, crisp click-over across the ridge
  function mapPersonaPickerDragDetent(linearPos, maxIdx) {
    if (linearPos <= 0 || linearPos >= maxIdx) {
      return applyPersonaPickerRubberBand(linearPos, maxIdx);
    }
    return linearPos - (PP_DRAG_DETENT * Math.sin(PP_TWO_PI * linearPos)) / PP_TWO_PI;
  }

  // Inverse of mapPersonaPickerDragDetent via Newton's method so catching mid-motion has zero position jump
  function invertPersonaPickerDragDetent(visualPos, maxIdx) {
    if (visualPos <= 0 || visualPos >= maxIdx) return visualPos;
    let u = visualPos;
    for (let k = 0; k < 4; k++) {
      const f = u - (PP_DRAG_DETENT * Math.sin(PP_TWO_PI * u)) / PP_TWO_PI - visualPos;
      const fp = 1 - PP_DRAG_DETENT * Math.cos(PP_TWO_PI * u);
      u -= f / fp;
    }
    return u;
  }

  function ppSmoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function renderPersonaPickerFrame(posVal, allowTickFeedback = false) {
    if (!personaPickerList || ppSlotEls.length === 0) return;

    const maxIdx = Math.max(0, ppSlotEls.length - 1);
    const pos = Number.isFinite(posVal) ? posVal : ppPos;
    const clampedPos = Math.max(0, Math.min(maxIdx, pos));
    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(clampedPos)));
    ppCenteredIdx = nearestIdx;

    if (allowTickFeedback && nearestIdx !== ppLastTickIdx) {
      const dir = nearestIdx > ppLastTickIdx ? 1 : -1;
      ppLastTickIdx = nearestIdx;
      triggerPersonaPickerTickClick(nearestIdx, dir);
    }

    if (personaPickerCenterRail) {
      const railPos = (ppPhase === 'idle' && Math.abs(pos - nearestIdx) < 0.004) ? nearestIdx : pos;
      const railY = -(railPos * PP_CENTER_H);
      const railYStr = Math.abs(railY - Math.round(railY)) < 0.01 ? String(Math.round(railY)) : railY.toFixed(2);
      personaPickerCenterRail.style.transform = `translate3d(0, ${railYStr}px, 0)`;
    }

    // Optical center lens handoff on OLED cards (clean crossfade synced with slot melt)
    for (let i = 0; i < ppCenterCardEls.length; i++) {
      const cardEl = ppCenterCardEls[i];
      const absD = Math.abs(i - pos);
      if (absD >= 0.85) {
        if (ppCardHidden[i] !== true) {
          ppCardHidden[i] = true;
          cardEl.style.opacity = '0';
          cardEl.style.transform = 'scale(0.91)';
        }
      } else {
        ppCardHidden[i] = false;
        const cardOp = 1 - ppSmoothstep(0.08, 0.78, absD);
        const cardScale = 0.91 + 0.09 * cardOp;
        cardEl.style.opacity = cardOp.toFixed(3);
        cardEl.style.transform = `scale(${cardScale.toFixed(4)})`;
      }
    }

    // Flat optical lens positioning: smooth S-curve parting, convex scale lift (1.00->1.052), early slate fade into OLED black
    for (let i = 0; i < ppSlotEls.length; i++) {
      const slotEl = ppSlotEls[i];
      const d = i - pos;
      const absD = Math.abs(d);

      if (absD > 4.6) {
        if (ppSlotHidden[i] !== true) {
          ppSlotHidden[i] = true;
          slotEl.style.visibility = 'hidden';
          slotEl.style.opacity = '0';
          if (ppSlotPointerNone[i] !== true) {
            ppSlotPointerNone[i] = true;
            slotEl.style.pointerEvents = 'none';
          }
        }
        continue;
      }

      if (ppSlotHidden[i] !== false) {
        ppSlotHidden[i] = false;
        slotEl.style.visibility = 'visible';
      }

      const sign = d >= 0 ? 1 : -1;
      const push = sign * PP_EXTRA_SPREAD * ppSmoothstep(0, 1.12, absD);
      const y = d * PP_STRIDE + push;

      let opacity;
      if (absD <= 0.34) {
        opacity = 0;
      } else if (absD < 0.86) {
        opacity = ppSmoothstep(0.34, 0.86, absD);
      } else {
        opacity = Math.max(0.30, 1 - (absD - 1) * 0.15);
      }

      const scale = absD < 1
        ? 1 + 0.052 * (1 - ppSmoothstep(0, 1, absD))
        : Math.max(0.91, 1 - (absD - 1) * 0.032);

      const bgOp = ppSmoothstep(0.54, 0.96, absD);
      const bgOpStr = bgOp <= 0.002 ? '0' : (bgOp >= 0.998 ? '1' : bgOp.toFixed(3));
      if (ppSlotBgOp[i] !== bgOpStr) {
        ppSlotBgOp[i] = bgOpStr;
        slotEl.style.setProperty('--pp-bg-op', bgOpStr);
      }

      const yStr = Math.abs(y - Math.round(y)) < 0.01 ? String(Math.round(y)) : y.toFixed(2);
      slotEl.style.transform = `translate3d(0, ${yStr}px, 0) scale(${scale.toFixed(4)})`;
      slotEl.style.opacity = opacity.toFixed(3);

      const wantNone = absD < 0.55;
      if (ppSlotPointerNone[i] !== wantNone) {
        ppSlotPointerNone[i] = wantNone;
        slotEl.style.pointerEvents = wantNone ? 'none' : 'auto';
      }
    }
  }

  function startPersonaPickerPhysicsLoop() {
    if (ppAnimRafId) return;
    ppLastAnimTs = performance.now();

    const tick = (now) => {
      ppAnimRafId = 0;
      if (!isPersonaPickerOpen() || ppPhase === 'drag' || ppPhase === 'idle' || ppSlotEls.length === 0) {
        ppLastAnimTs = 0;
        return;
      }

      const maxIdx = Math.max(0, ppSlotEls.length - 1);
      const dtTotal = Math.min(0.05, Math.max(0.001, (now - ppLastAnimTs) / 1000));
      ppLastAnimTs = now;
      const subSteps = dtTotal > 0.018 ? 2 : 1;
      const dt = dtTotal / subSteps;
      let shouldFireSeatIdx = null;

      for (let s = 0; s < subSteps; s++) {
        if (ppPhase === 'coast') {
          // Periodic combination-lock detent torque slows drum on each ridge & clicks it down into each valley
          const detentAcc = -PP_DETENT_TORQUE * Math.sin(PP_TWO_PI * ppPos);
          ppVel += detentAcc * dt;
          ppVel *= Math.exp(-PP_DECAY * dt);
          ppPos += ppVel * dt;

          if (ppPos < -PP_OVERSCROLL_MAX) {
            ppPos = -PP_OVERSCROLL_MAX;
            ppVel = 0;
          } else if (ppPos > maxIdx + PP_OVERSCROLL_MAX) {
            ppPos = maxIdx + PP_OVERSCROLL_MAX;
            ppVel = 0;
          }

          if (ppPos < 0 || ppPos > maxIdx) {
            ppVel *= Math.exp(-24 * dt);
            ppSnapTarget = Math.max(0, Math.min(maxIdx, Math.round(ppPos)));
            ppPhase = 'snap';
          } else {
            const pot = (PP_DETENT_TORQUE / PP_TWO_PI) * (1 - Math.cos(PP_TWO_PI * ppPos));
            const energy = 0.5 * ppVel * ppVel + pot;
            if (energy < PP_DETENT_BARRIER * 1.04) {
              ppSnapTarget = Math.max(0, Math.min(maxIdx, Math.round(ppPos)));
              ppPhase = 'snap';
            }
          }
        } else if (ppPhase === 'snap') {
          const acc = -PP_SPRING_K * (ppPos - ppSnapTarget) - PP_SPRING_C * ppVel;
          ppVel += acc * dt;
          ppPos += ppVel * dt;

          if (!ppSeatClickFired && Math.abs(ppPos - ppSnapTarget) < 0.085 && Math.abs(ppVel) < 3.2) {
            ppSeatClickFired = true;
            shouldFireSeatIdx = ppSnapTarget;
          }

          if (Math.abs(ppPos - ppSnapTarget) < 0.002 && Math.abs(ppVel) < 0.02) {
            ppPos = ppSnapTarget;
            ppVel = 0;
            ppPhase = 'idle';
            if (!ppSeatClickFired) {
              ppSeatClickFired = true;
              shouldFireSeatIdx = ppSnapTarget;
            }
            break;
          }
        }
      }

      renderPersonaPickerFrame(ppPos, true);

      if (shouldFireSeatIdx !== null) {
        ppLastTickIdx = shouldFireSeatIdx;
        triggerPersonaPickerSeatClick(shouldFireSeatIdx);
      }

      if (ppPhase === 'coast' || ppPhase === 'snap') {
        ppAnimRafId = requestAnimationFrame(tick);
      } else {
        ppLastAnimTs = 0;
      }
    };

    ppAnimRafId = requestAnimationFrame(tick);
  }

  function snapPersonaPickerImmediate(explicitIdx = null) {
    if (!personaPickerList || ppSlotEls.length === 0) return;
    stopPersonaPickerPhysics();
    clearPersonaPickerWheelTimer();
    clearPersonaPickerClickAnims();
    const maxIdx = Math.max(0, ppSlotEls.length - 1);
    const hasExplicit = typeof explicitIdx === 'number' && Number.isFinite(explicitIdx);
    const targetIdx = hasExplicit
      ? Math.max(0, Math.min(maxIdx, Math.round(explicitIdx)))
      : Math.max(0, Math.min(maxIdx, Math.round(ppPos)));
    ppPos = targetIdx;
    ppVel = 0;
    ppSnapTarget = targetIdx;
    ppPhase = 'idle';
    ppSeatClickFired = true;
    ppLastTickIdx = targetIdx;
    renderPersonaPickerFrame(ppPos, false);
  }

  function closePersonaPicker() {
    if (typeof ppCancelCenterHold === 'function') {
      ppCancelCenterHold();
    }
    stopPersonaPickerPhysics();
    clearPersonaPickerWheelTimer();
    clearPersonaPickerClickAnims();
    ppActiveDragging = false;
    ppVel = 0;
    ppPhase = 'idle';
    ppSeatClickFired = true;
    if (!personaPickerPanel) return;
    const wasOpen = personaPickerPanel.classList.contains('open');
    personaPickerPanel.classList.remove('open');
    personaPickerPanel.setAttribute('aria-hidden', 'true');
    if (personaPickerBackdrop) {
      personaPickerBackdrop.classList.remove('visible');
      personaPickerBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (personaDockBtn) {
      personaDockBtn.classList.toggle('is-active', state.activeBottomPanel === 'persona');
    }
    if (wasOpen) {
      updateScrollBottomBtn();
    }
  }

  function buildPersonaPickerSlotMetaHtml(p) {
    const explicitModelId = getPersonaLockedModelId(p);
    const effectiveModelId = explicitModelId || state.modelId || '';
    const llmSvg = getLlmVendorIcon(effectiveModelId);

    const linkedVoiceKey = (
      p &&
      typeof p.linkedVoice === 'string' &&
      p.linkedVoice.trim() &&
      state.voicePresets &&
      state.voicePresets[p.linkedVoice.trim()]
    ) ? p.linkedVoice.trim() : '';

    let voiceMetaHtml = '';
    if (linkedVoiceKey) {
      const vp = state.voicePresets[linkedVoiceKey];
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const ttsSvg = getTtsVendorIcon(effectiveTtsId);
      voiceMetaHtml =
        `<span class="pp-ico pp-ico-link" aria-hidden="true">${ICONS.linkChain}</span>` +
        `<span class="pp-ico pp-ico-wave" aria-hidden="true">${ICONS.voiceWaveSmall}</span>` +
        `<span class="pp-ico pp-ico-vendor" aria-hidden="true">${ttsSvg}</span>`;
    }

    return (
      `<span class="pp-ico pp-ico-persona" aria-hidden="true">${ICONS.personaSmall}</span>` +
      `<span class="pp-ico pp-ico-vendor${explicitModelId ? '' : ' is-inherited'}" aria-hidden="true">${llmSvg}</span>` +
      voiceMetaHtml
    );
  }

  function buildPersonaPickerCenterMetaHtml(p) {
    const explicitModelId = getPersonaLockedModelId(p);
    const effectiveModelId = explicitModelId || state.modelId || '';
    const llmSvg = getLlmVendorIcon(effectiveModelId);

    const linkedVoiceKey = (
      p &&
      typeof p.linkedVoice === 'string' &&
      p.linkedVoice.trim() &&
      state.voicePresets &&
      state.voicePresets[p.linkedVoice.trim()]
    ) ? p.linkedVoice.trim() : '';

    let ttsIconHtml = '';
    if (linkedVoiceKey) {
      const vp = state.voicePresets[linkedVoiceKey];
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const ttsSvg = getTtsVendorIcon(effectiveTtsId);
      ttsIconHtml = `<span class="pp-ico pp-ico-vendor" aria-hidden="true">${ttsSvg}</span>`;
    }

    return (
      `<span class="pp-ico pp-ico-vendor${explicitModelId ? '' : ' is-inherited'}" aria-hidden="true">${llmSvg}</span>` +
      ttsIconHtml
    );
  }

  function renderPersonaPickerList(opts = null) {
    if (!personaPickerList) return;
    if (typeof ppCancelCenterHold === 'function') {
      ppCancelCenterHold();
    }
    clearPersonaPickerClickAnims();
    const list = Array.isArray(state.personas) ? state.personas : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(state.activePersonaIndex) || 0));
    const initialIdx = (opts && typeof opts.initialIdx === 'number' && Number.isFinite(opts.initialIdx))
      ? Math.max(0, Math.min(Math.max(0, list.length - 1), Math.round(opts.initialIdx)))
      : activeIdx;

    personaPickerList.innerHTML = '';
    if (personaPickerCenterRail) {
      personaPickerCenterRail.innerHTML = '';
    }
    ppSlotEls = [];
    ppCenterCardEls = [];
    ppCenterCardInnerEls = [];
    ppSlotPointerNone = [];
    ppSlotHidden = [];
    ppSlotBgOp = [];
    ppCardHidden = [];

    const slotFrag = document.createDocumentFragment();
    const railFrag = document.createDocumentFragment();

    list.forEach((p, idx) => {
      const isSelected = idx === activeIdx;
      const name = getPersonaDisplayName(idx);
      const slotMetaHtml = buildPersonaPickerSlotMetaHtml(p);
      const centerMetaHtml = buildPersonaPickerCenterMetaHtml(p);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `persona-picker-slot${isSelected ? ' is-selected' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(isSelected));
      btn.dataset.personaIdx = String(idx);

      const inner = document.createElement('span');
      inner.className = 'persona-picker-slot-inner';
      inner.innerHTML =
        `<span class="persona-picker-name">${escapeHtml(name)}</span>` +
        `<span class="persona-picker-meta">${slotMetaHtml}</span>`;
      btn.appendChild(inner);

      btn.addEventListener('click', (e) => {
        if (Date.now() < ppSuppressClickUntil) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        e.stopPropagation();
        if (idx !== state.activePersonaIndex) {
          selectPersonaByIndex(idx, { source: 'manual' });
        }
        closePersonaPicker();
      });

      ppSlotEls.push(btn);
      ppSlotPointerNone.push(null);
      ppSlotHidden.push(null);
      ppSlotBgOp.push(null);
      slotFrag.appendChild(btn);

      if (personaPickerCenterRail) {
        const card = document.createElement('div');
        card.className = 'pp-center-card';
        card.dataset.personaIdx = String(idx);

        const cardInner = document.createElement('div');
        cardInner.className = 'pp-center-card-inner';
        cardInner.innerHTML =
          `<span class="pp-center-name">${escapeHtml(name)}</span>` +
          `<span class="pp-center-meta">${centerMetaHtml}</span>`;
        card.appendChild(cardInner);

        ppCenterCardEls.push(card);
        ppCenterCardInnerEls.push(cardInner);
        ppCardHidden.push(null);
        railFrag.appendChild(card);
      }
    });

    personaPickerList.appendChild(slotFrag);
    if (personaPickerCenterRail) {
      personaPickerCenterRail.appendChild(railFrag);
    }
    syncPersonaPickerPadding();
    ppPos = initialIdx;
    ppVel = 0;
    ppSnapTarget = initialIdx;
    ppPhase = 'idle';
    ppSeatClickFired = true;
    ppLastTickIdx = initialIdx;
    renderPersonaPickerFrame(ppPos, false);
  }

  function bindPersonaPickerListInteractions() {
    if (!personaPickerList || personaPickerList._ppInteractionsBound) return;
    personaPickerList._ppInteractionsBound = true;

    let holdTimer = null;
    let primeTimer = null;
    let activePtrId = null;
    let startX = 0;
    let startY = 0;
    let startLinearPos = 0;
    let startedInCenterBand = false;
    let startedSlotIdx = null;
    let wasCoastingOnDown = false;
    let pointerMoved = false;
    let holdFired = false;
    let dragSamples = [];

    const clearCenterHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (primeTimer) {
        clearTimeout(primeTimer);
        primeTimer = null;
      }
      if (personaPickerCenterOled) {
        personaPickerCenterOled.classList.remove('is-hold-priming');
      }
    };

    ppCancelCenterHold = () => {
      clearCenterHold();
      activePtrId = null;
      ppActiveDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      wasCoastingOnDown = false;
      dragSamples = [];
    };

    // Prevent iOS Safari native bounce/scroll hijack while dragging the rotary drum
    personaPickerList.addEventListener('touchmove', (e) => {
      if (isPersonaPickerOpen() && activePtrId !== null && e.cancelable) {
        e.preventDefault();
      }
    }, { passive: false });

    personaPickerList.addEventListener('wheel', (e) => {
      if (!isPersonaPickerOpen() || ppSlotEls.length === 0) return;
      if (e.cancelable) e.preventDefault();
      clearCenterHold();
      clearPersonaPickerWheelTimer();
      stopPersonaPickerPhysics();

      const maxIdx = Math.max(0, ppSlotEls.length - 1);
      const curLinear = invertPersonaPickerDragDetent(ppPos, maxIdx);
      const nextLinear = curLinear + e.deltaY / (PP_DRAG_PX_PER_SLOT * 1.35);
      ppPos = mapPersonaPickerDragDetent(nextLinear, maxIdx);
      ppVel = 0;
      ppPhase = 'idle';
      ppSeatClickFired = false;
      renderPersonaPickerFrame(ppPos, true);

      ppWheelSnapTimer = setTimeout(() => {
        ppWheelSnapTimer = null;
        if (!isPersonaPickerOpen() || ppActiveDragging || ppSlotEls.length === 0) return;
        const mIdx = Math.max(0, ppSlotEls.length - 1);
        ppSnapTarget = Math.max(0, Math.min(mIdx, Math.round(ppPos)));
        ppVel = 0;
        ppPhase = 'snap';
        ppSeatClickFired = false;
        startPersonaPickerPhysicsLoop();
      }, 110);
    }, { passive: false });

    personaPickerList.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle' || !isPersonaPickerOpen()) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearPersonaPickerWheelTimer();
      clearCenterHold();
      wasCoastingOnDown = (ppPhase === 'coast' && Math.abs(ppVel) > 0.65);
      stopPersonaPickerPhysics();
      ppVel = 0;

      const maxIdx = Math.max(0, ppSlotEls.length - 1);
      const now = performance.now();
      activePtrId = e.pointerId;
      ppActiveDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startLinearPos = invertPersonaPickerDragDetent(ppPos, maxIdx);
      pointerMoved = false;
      holdFired = false;
      dragSamples = [{ y: e.clientY, t: now }];

      const listRect = personaPickerList.getBoundingClientRect();
      const centerY = listRect.top + listRect.height / 2;
      startedInCenterBand = Math.abs(e.clientY - centerY) <= (PP_CENTER_H / 2);

      const slotBtn = !startedInCenterBand && e.target && e.target.closest
        ? e.target.closest('.persona-picker-slot')
        : null;
      const parsedIdx = slotBtn ? Number(slotBtn.dataset.personaIdx) : NaN;
      startedSlotIdx = Number.isInteger(parsedIdx) ? parsedIdx : null;

      // Press-and-hold works strictly on the currently SELECTED active persona in the center OLED plaque
      if (startedInCenterBand && !wasCoastingOnDown && ppCenteredIdx === state.activePersonaIndex) {
        primeTimer = setTimeout(() => {
          primeTimer = null;
          if (activePtrId !== null && !pointerMoved && personaPickerCenterOled) {
            personaPickerCenterOled.classList.add('is-hold-priming');
          }
        }, 90);
        holdTimer = setTimeout(() => {
          holdTimer = null;
          if (activePtrId === null || pointerMoved || state.micState !== 'idle') return;
          if (ppCenteredIdx !== state.activePersonaIndex) return;
          holdFired = true;
          ppSuppressClickUntil = Date.now() + 900;
          clearCenterHold();
          activePtrId = null;
          ppActiveDragging = false;
          dragSamples = [];
          clearWindowSelection();
          try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
          closePersonaPicker();
          setBottomPanel('persona');
        }, PERSONA_HOLD_MS);
      }
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !isPersonaPickerOpen()) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!pointerMoved) {
        if (Math.hypot(dx, dy) <= PERSONA_HOLD_MOVE_CANCEL_PX) return;
        pointerMoved = true;
        clearCenterHold();
        ppPhase = 'drag';
        ppSeatClickFired = false;
      }

      const maxIdx = Math.max(0, ppSlotEls.length - 1);
      const linearPos = startLinearPos - (dy / PP_DRAG_PX_PER_SLOT);
      ppPos = mapPersonaPickerDragDetent(linearPos, maxIdx);

      const now = performance.now();
      dragSamples.push({ y: e.clientY, t: now });
      const cutoff = now - 95;
      while (dragSamples.length > 2 && dragSamples[0].t < cutoff) {
        dragSamples.shift();
      }

      renderPersonaPickerFrame(ppPos, true);
    }, { passive: true });

    const finishPointer = (e, allowTap) => {
      if (activePtrId === null || (e && e.pointerId !== activePtrId)) return;

      const wasCenterTap = allowTap && startedInCenterBand && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const tapSlotIdx = (allowTap && !startedInCenterBand && startedSlotIdx !== null && !pointerMoved && !holdFired && !wasCoastingOnDown)
        ? startedSlotIdx
        : null;
      const wasEmptyTap = allowTap && !startedInCenterBand && startedSlotIdx === null && !pointerMoved && !holdFired && !wasCoastingOnDown;
      const samples = dragSamples;

      clearCenterHold();
      activePtrId = null;
      ppActiveDragging = false;
      startedInCenterBand = false;
      startedSlotIdx = null;
      wasCoastingOnDown = false;
      dragSamples = [];

      if (holdFired) return;

      if (wasCenterTap) {
        ppSuppressClickUntil = Date.now() + 400;
        const targetIdx = ppCenteredIdx;
        if (targetIdx !== state.activePersonaIndex) {
          selectPersonaByIndex(targetIdx, { source: 'manual' });
        }
        closePersonaPicker();
        return;
      }

      if (tapSlotIdx !== null) {
        ppSuppressClickUntil = Date.now() + 400;
        if (tapSlotIdx !== state.activePersonaIndex) {
          selectPersonaByIndex(tapSlotIdx, { source: 'manual' });
        }
        closePersonaPicker();
        return;
      }

      if (wasEmptyTap) {
        ppSuppressClickUntil = Date.now() + 300;
        closePersonaPicker();
        return;
      }

      ppSuppressClickUntil = Date.now() + 300;
      if (!isPersonaPickerOpen() || ppSlotEls.length === 0) return;

      const maxIdx = Math.max(0, ppSlotEls.length - 1);
      const now = performance.now();
      let velSlotsPerSec = 0;

      if (pointerMoved && samples.length >= 2) {
        const last = samples[samples.length - 1];
        // If finger paused >75ms before lift, treat as deliberate placement with zero flick velocity
        if (now - last.t <= 75) {
          let first = samples[0];
          for (let i = samples.length - 2; i >= 0; i--) {
            if (last.t - samples[i].t >= 24) {
              first = samples[i];
              break;
            }
          }
          const dtSec = (last.t - first.t) / 1000;
          if (dtSec > 0.004) {
            const rawSlotsPerSec = -((last.y - first.y) / dtSec) / PP_DRAG_PX_PER_SLOT;
            const absScaled = Math.abs(rawSlotsPerSec) * 0.78;
            const velMag = PP_MAX_VEL * Math.tanh(absScaled / PP_MAX_VEL);
            velSlotsPerSec = (rawSlotsPerSec >= 0 ? 1 : -1) * velMag;
          }
        }
      }

      ppVel = velSlotsPerSec;
      ppSeatClickFired = false;
      const pot0 = (PP_DETENT_TORQUE / PP_TWO_PI) * (1 - Math.cos(PP_TWO_PI * ppPos));
      const energy0 = 0.5 * ppVel * ppVel + pot0;

      if (energy0 > PP_DETENT_BARRIER * 1.38 && ppPos >= 0 && ppPos <= maxIdx) {
        ppPhase = 'coast';
      } else {
        ppPhase = 'snap';
        if (Math.abs(ppVel) > 1.35) {
          const stepped = ppVel > 0 ? Math.floor(ppPos) + 1 : Math.ceil(ppPos) - 1;
          ppSnapTarget = Math.max(0, Math.min(maxIdx, stepped));
        } else {
          ppSnapTarget = Math.max(0, Math.min(maxIdx, Math.round(ppPos)));
        }
      }
      startPersonaPickerPhysicsLoop();
    };

    window.addEventListener('pointerup', (e) => finishPointer(e, true), { passive: true });
    window.addEventListener('pointercancel', (e) => finishPointer(e, false), { passive: true });
    personaPickerList.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  bindPersonaPickerListInteractions();

  function openPersonaPicker() {
    if (state.micState !== 'idle' || !personaPickerPanel) return;
    if (isVoicePresetContextMenuOpen()) closeVoicePresetContextMenu();
    if (state.openPopover) closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) APP.drawer.close();
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) APP.history.close();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    stopPersonaPickerPhysics();
    clearPersonaPickerWheelTimer();
    clearPersonaPickerClickAnims();
    ppActiveDragging = false;

    const list = Array.isArray(state.personas) ? state.personas : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(state.activePersonaIndex) || 0));

    syncFloatingPanelsPosition();
    renderPersonaPickerList({ initialIdx: activeIdx });
    snapPersonaPickerImmediate(activeIdx);

    if (personaPickerBackdrop) {
      personaPickerBackdrop.classList.add('visible');
      personaPickerBackdrop.setAttribute('aria-hidden', 'false');
    }
    personaPickerPanel.classList.add('open');
    personaPickerPanel.setAttribute('aria-hidden', 'false');
    if (personaDockBtn) {
      personaDockBtn.classList.add('is-active');
    }
    updateScrollBottomBtn();
  }

  function togglePersonaPicker() {
    if (state.micState !== 'idle') return;
    if (isPersonaPickerOpen()) closePersonaPicker();
    else openPersonaPicker();
  }

  if (personaPickerBackdrop) {
    personaPickerBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closePersonaPicker();
    });
  }

  function attachPersonaDockGestures() {
    if (!personaDockBtn || personaDockBtn._personaDockGesturesBound) return;
    personaDockBtn._personaDockGesturesBound = true;

    let holdTimer = null;
    let activePtrId = null;
    let startX = 0;
    let startY = 0;
    let suppressClickUntil = 0;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      activePtrId = null;
    };

    personaDockBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearHold();
      activePtrId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePtrId === null || state.micState !== 'idle') return;
        suppressClickUntil = Date.now() + 900;
        clearHold();
        clearWindowSelection();
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
        closePersonaPicker();
        setBottomPanel('persona');
      }, PERSONA_HOLD_MS);
    }, { passive: true });

    personaDockBtn.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        clearHold();
      }
    }, { passive: true });

    personaDockBtn.addEventListener('pointerup', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('pointercancel', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    personaDockBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (state.activeBottomPanel === 'persona') {
        setBottomPanel(null);
      } else {
        togglePersonaPicker();
      }
    });
  }

  audioDockBtn.addEventListener('click', () => toggleBottomPanel('audio'));
  attachPersonaDockGestures();
  dockScrim.addEventListener('click', () => setBottomPanel(null));

  /* =========================================================================
     1B. TIER-2 GRAPHITE PILL VERTICAL SWIPE COLLAPSE / EXPAND
     ========================================================================= */
  const TIER2_COLLAPSED_STORAGE_KEY = 'OpenRouterPWA_Tier2Collapsed_v1';
  const TIER2_SWIPE_THRESHOLD_PX = 20;
  let tier2Collapsed = document.documentElement.classList.contains('t2-collapsed');
  try {
    if (!tier2Collapsed && window.localStorage && window.localStorage.getItem(TIER2_COLLAPSED_STORAGE_KEY) === '1') {
      tier2Collapsed = true;
    }
  } catch (_) {}

  const FEED_MARGIN_EXPANDED_PX = 188;
  const FEED_MARGIN_COLLAPSED_PX = 162;

  function cancelTier2FeedAnim(clearInlineMargin = true) {
    if (tier2FeedAnim) {
      if (tier2FeedAnim.rafId) cancelAnimationFrame(tier2FeedAnim.rafId);
      tier2FeedAnim = null;
    }
    document.documentElement.classList.remove('t2-animating');
    if (clearInlineMargin && chatFeed) {
      chatFeed.style.marginBottom = '';
    }
  }

  function startTier2FeedAnim(opts) {
    const {
      isCollapsing,
      isKbDockActive,
      startMargin,
      targetMargin,
      wasAtBottom,
      startDist,
      startScrollTop
    } = opts;
    const durationMs = isCollapsing ? 260 : 300;
    const rec = {
      rafId: 0,
      startTime: (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(),
      durationMs,
      isCollapsing,
      isKbDockActive,
      startMargin,
      targetMargin,
      wasAtBottom,
      startDist,
      startScrollTop,
      userScrolled: false
    };
    tier2FeedAnim = rec;

    const applyFrame = (eased, isFinal) => {
      if (rec.isKbDockActive || (kbOverlayActive && lastFeedBottomPx !== null)) {
        if (chatFeed && chatFeed.style.marginBottom) {
          chatFeed.style.marginBottom = '';
        }
        syncViewport();
      } else if (chatFeed) {
        if (isFinal) {
          chatFeed.style.marginBottom = '';
        } else {
          const curMargin = rec.startMargin + (rec.targetMargin - rec.startMargin) * eased;
          chatFeed.style.marginBottom = `${curMargin.toFixed(2)}px`;
        }

        if (!rec.userScrolled) {
          const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
          if (rec.wasAtBottom) {
            if (APP.feed && typeof APP.feed.setAutoScroll === 'function') {
              APP.feed.setAutoScroll(true, { programmaticMs: isFinal ? 220 : 120 });
            }
            const curDist = rec.startDist * (1 - eased);
            chatFeed.scrollTop = Math.max(0, Math.min(maxScroll, maxScroll - curDist));
          } else {
            chatFeed.scrollTop = Math.max(0, Math.min(maxScroll, rec.startScrollTop));
          }
        }
      }
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
    };

    const tick = (now) => {
      if (tier2FeedAnim !== rec) return;
      if (now < rec.startTime) rec.startTime = now;
      const rawT = rec.durationMs > 0 ? Math.min(1, (now - rec.startTime) / rec.durationMs) : 1;
      const eased = rawT >= 1
        ? 1
        : (rec.isCollapsing
          ? sampleUiCubicBezier(rawT, 0.32, 0.72, 0, 1)
          : sampleUiCubicBezier(rawT, 0.22, 1, 0.36, 1));

      const done = rawT >= 1;
      applyFrame(eased, done);

      if (!done) {
        rec.rafId = requestAnimationFrame(tick);
      } else {
        tier2FeedAnim = null;
        if (!rec.userScrolled && state.activeChatId && core.recordChatScrollPosition) {
          core.recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, false);
        }
      }
    };

    rec.rafId = requestAnimationFrame(tick);
  }

  function applyTier2CollapsedState(collapsed) {
    document.documentElement.classList.toggle('t2-collapsed', collapsed);
    if (tier2Row) {
      tier2Row.classList.toggle('is-collapsed', collapsed);
    }
  }

  function setTier2Collapsed(nextCollapsed, opts = {}) {
    const next = Boolean(nextCollapsed);
    const changed = tier2Collapsed !== next;
    const isKbDockActive = kbOverlayActive && lastFeedBottomPx !== null;
    const prevWasAtBottom = tier2FeedAnim ? tier2FeedAnim.wasAtBottom : false;
    const fallbackStartMargin = tier2Collapsed ? FEED_MARGIN_COLLAPSED_PX : FEED_MARGIN_EXPANDED_PX;
    const startMargin = chatFeed
      ? (parseFloat(window.getComputedStyle(chatFeed).marginBottom) || fallbackStartMargin)
      : fallbackStartMargin;
    const startScrollTop = chatFeed ? chatFeed.scrollTop : 0;
    const startMaxScroll = chatFeed ? Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight) : 0;
    const startDist = Math.max(0, startMaxScroll - startScrollTop);
    const wasAtBottom = changed && (prevWasAtBottom || startDist <= 12);

    tier2Collapsed = next;

    if (opts.persist !== false) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(TIER2_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
        }
      } catch (_) {}
    }

    if (changed && !opts.silent) {
      cancelTier2FeedAnim(false);

      // Lock current margin-bottom inline before toggling class so WebKit never snaps in 1 frame
      if (!isKbDockActive && chatFeed) {
        chatFeed.style.marginBottom = `${startMargin.toFixed(2)}px`;
      }

      applyTier2CollapsedState(next);

      try {
        if (navigator.vibrate) navigator.vibrate(10);
      } catch (_) {}

      const targetMargin = next ? FEED_MARGIN_COLLAPSED_PX : FEED_MARGIN_EXPANDED_PX;
      startTier2FeedAnim({
        isCollapsing: next,
        isKbDockActive,
        startMargin,
        targetMargin,
        wasAtBottom,
        startDist,
        startScrollTop
      });
    } else {
      cancelTier2FeedAnim(true);
      applyTier2CollapsedState(next);
    }
  }

  applyTier2CollapsedState(tier2Collapsed);

  function isAnyOverlayBlockingMicSwipe() {
    if (document.documentElement.classList.contains('pin-locked')) return true;
    if (state.micState !== 'idle' || state.micStarting) return true;
    if (state.activeBottomPanel || state.openPopover || isPersonaPickerOpen()) return true;
    if (drawer && drawer.classList.contains('open')) return true;
    if (historyDrawerEl && historyDrawerEl.classList.contains('open')) return true;
    if (APP.modal && typeof APP.modal.isOpen === 'function' && APP.modal.isOpen()) return true;
    if (APP.feed && typeof APP.feed.isLightboxOpen === 'function' && APP.feed.isLightboxOpen()) return true;
    if (APP.inspector && typeof APP.inspector.isOpen === 'function' && APP.inspector.isOpen()) return true;
    if (isConfirmOpen() || isVoicePresetContextMenuOpen()) return true;
    return false;
  }

  function isPointInMicSwipeZone(clientX, clientY, target) {
    if (!composerCapsule || !appShell) return false;
    if (isAnyOverlayBlockingMicSwipe()) return false;

    const shellRect = appShell.getBoundingClientRect();
    const capRect = composerCapsule.getBoundingClientRect();
    if (!capRect.height || !shellRect.width) return false;

    const capH = Math.max(60, capRect.height);
    const zoneTop = capRect.top - capH * 0.80;
    const zoneBottom = Math.min(shellRect.bottom - 14, capRect.bottom + capH * 0.38);

    if (clientX < shellRect.left || clientX > shellRect.right) return false;
    if (clientY < zoneTop || clientY > zoneBottom) return false;

    // Exclude Persona Avatar button area (works in both expanded 70px and collapsed 44px pill states)
    if (target && target.closest && target.closest('#personaDockBtn')) return false;
    if (personaDockBtn) {
      const pr = personaDockBtn.getBoundingClientRect();
      if (
        pr.width > 0 && pr.height > 0 &&
        clientX >= pr.left - 4 && clientX <= pr.right + 4 &&
        clientY >= pr.top - 4 && clientY <= pr.bottom + 4
      ) {
        return false;
      }
    }

    // Preserve vertical scrolling inside overflowing chatInput unless already at the bottom
    if (target === chatInput && chatInput.scrollHeight > chatInput.clientHeight + 4) {
      const distFromTaBottom = chatInput.scrollHeight - chatInput.scrollTop - chatInput.clientHeight;
      if (distFromTaBottom > 6) return false;
    }

    return true;
  }

  if (tier2Row) {
    let t2SwipePointerId = null;
    let t2StartX = 0;
    let t2StartY = 0;
    let t2StartInMicZone = false;
    let t2MovedVertically = false;
    let t2SwipeTriggered = false;
    let t2SuppressClickUntil = 0;

    const resetTier2Swipe = (suppressClick) => {
      if (suppressClick) {
        t2SuppressClickUntil = Date.now() + 420;
      }
      t2SwipePointerId = null;
      t2StartInMicZone = false;
      t2MovedVertically = false;
      t2SwipeTriggered = false;
      tier2Row.classList.remove('is-swiping');
      tier2Row.style.setProperty('--t2-nudge', '0px');
    };

    tier2Row.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('#ttsScrubBar')) return;
      t2SwipePointerId = e.pointerId;
      t2StartX = e.clientX;
      t2StartY = e.clientY;
      t2StartInMicZone = isPointInMicSwipeZone(e.clientX, e.clientY, e.target);
      t2MovedVertically = false;
      t2SwipeTriggered = false;
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (t2SwipePointerId === null || e.pointerId !== t2SwipePointerId) return;
      if (t2SwipeTriggered) return;

      const dx = e.clientX - t2StartX;
      const dy = e.clientY - t2StartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!t2MovedVertically) {
        if (absX > 10 && absX >= absY) {
          resetTier2Swipe(false);
          return;
        }
        if (absY < 6 || absY <= absX * 1.15) return;
        // Upward swipe inside the blind mic zone (outside avatar) yields to mic swipe
        if (dy < 0 && t2StartInMicZone) {
          resetTier2Swipe(false);
          return;
        }
        t2MovedVertically = true;
        tier2Row.classList.add('is-swiping');
      }

      if (dy < 0 && t2StartInMicZone) {
        resetTier2Swipe(false);
        return;
      }

      const canCollapse = !tier2Collapsed && dy > 0;
      const canExpand = tier2Collapsed && dy < 0;
      const maxNudge = (canCollapse || canExpand) ? 7 : 3;
      const gain = (canCollapse || canExpand) ? 0.28 : 0.12;
      const nudge = Math.max(-maxNudge, Math.min(maxNudge, dy * gain));
      tier2Row.style.setProperty('--t2-nudge', `${nudge.toFixed(1)}px`);

      if (canCollapse && dy >= TIER2_SWIPE_THRESHOLD_PX) {
        t2SwipeTriggered = true;
        t2SuppressClickUntil = Date.now() + 450;
        tier2Row.classList.remove('is-swiping');
        tier2Row.style.setProperty('--t2-nudge', '0px');
        setTier2Collapsed(true);
      } else if (canExpand && dy <= -TIER2_SWIPE_THRESHOLD_PX) {
        t2SwipeTriggered = true;
        t2SuppressClickUntil = Date.now() + 450;
        tier2Row.classList.remove('is-swiping');
        tier2Row.style.setProperty('--t2-nudge', '0px');
        setTier2Collapsed(false);
      }
    }, { passive: true });

    window.addEventListener('pointerup', (e) => {
      if (t2SwipePointerId === null || e.pointerId !== t2SwipePointerId) return;
      resetTier2Swipe(t2MovedVertically || t2SwipeTriggered);
    }, { passive: true });

    window.addEventListener('pointercancel', (e) => {
      if (t2SwipePointerId === null || e.pointerId !== t2SwipePointerId) return;
      resetTier2Swipe(t2MovedVertically || t2SwipeTriggered);
    }, { passive: true });

    tier2Row.addEventListener('click', (e) => {
      if (Date.now() < t2SuppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);

    tier2Row.addEventListener('transitionend', (e) => {
      if (e.target !== tier2Row || e.propertyName !== 'height') return;
      syncFloatingPanelsPosition();
      if (kbOverlayActive) syncViewport();
      updateScrollBottomBtn();
    });
  }

  /* =========================================================================
     1C. BLIND-OPERATION MIC SWIPE-UP GESTURE
     Zone: composer bottom + 38% height up to composer top + 80% height, minus Persona avatar.
     Starts recording synchronously inside touchend / pointerup for 100% iOS Safari gesture trust.
     ========================================================================= */
  if (appShell && composerCapsule) {
    const MIC_SWIPE_LOCK_PX = 8;
    const MIC_SWIPE_ARM_PX = 28;
    const MIC_SWIPE_DISARM_PX = 14;
    let micSwipeTouchId = null;
    let micSwipeMouseActive = false;
    let micSwipeStartX = 0;
    let micSwipeStartY = 0;
    let micSwipeLockedUp = false;
    let micSwipeArmed = false;
    let micSwipeSuppressClickUntil = 0;

    const resetMicSwipeVisuals = () => {
      composerCapsule.classList.remove('is-mic-swiping', 'is-mic-armed');
      composerCapsule.style.setProperty('--mic-swipe-nudge', '0px');
    };

    const cancelMicSwipe = (suppressClick = false) => {
      if (suppressClick) {
        micSwipeSuppressClickUntil = Date.now() + 450;
      }
      micSwipeTouchId = null;
      micSwipeMouseActive = false;
      micSwipeLockedUp = false;
      micSwipeArmed = false;
      resetMicSwipeVisuals();
    };

    const handleMicSwipeMove = (clientX, clientY, ev) => {
      const dx = clientX - micSwipeStartX;
      const dy = clientY - micSwipeStartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!micSwipeLockedUp) {
        if (dy > 8 || (absX > 10 && absX >= absY)) {
          cancelMicSwipe(false);
          return;
        }
        if (dy > -MIC_SWIPE_LOCK_PX || absY <= absX * 1.2) return;
        micSwipeLockedUp = true;
        composerCapsule.classList.add('is-mic-swiping');
      }

      if (ev && ev.cancelable) {
        ev.preventDefault();
      }

      const upDist = Math.max(0, -dy);
      const nudge = -Math.min(11, upDist * 0.28);
      composerCapsule.style.setProperty('--mic-swipe-nudge', `${nudge.toFixed(1)}px`);

      if (!micSwipeArmed && upDist >= MIC_SWIPE_ARM_PX) {
        micSwipeArmed = true;
        composerCapsule.classList.add('is-mic-armed');
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      } else if (micSwipeArmed && upDist < MIC_SWIPE_DISARM_PX) {
        micSwipeArmed = false;
        composerCapsule.classList.remove('is-mic-armed');
      }
    };

    const handleMicSwipeEnd = (ev) => {
      const wasLocked = micSwipeLockedUp;
      const wasArmed = micSwipeArmed;
      cancelMicSwipe(wasLocked || wasArmed);

      if (wasArmed) {
        if (ev && ev.cancelable) {
          ev.preventDefault();
        }
        if (APP.stt && typeof APP.stt.start === 'function') {
          APP.stt.start();
        }
      }
    };

    appShell.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) {
        if (micSwipeTouchId !== null) cancelMicSwipe(false);
        return;
      }
      const t = e.touches[0];
      if (!isPointInMicSwipeZone(t.clientX, t.clientY, e.target)) return;
      micSwipeTouchId = t.identifier;
      micSwipeMouseActive = false;
      micSwipeStartX = t.clientX;
      micSwipeStartY = t.clientY;
      micSwipeLockedUp = false;
      micSwipeArmed = false;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (micSwipeTouchId === null) return;
      let match = null;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === micSwipeTouchId) {
          match = e.touches[i];
          break;
        }
      }
      if (!match) return;
      handleMicSwipeMove(match.clientX, match.clientY, e);
    }, { passive: false });

    window.addEventListener('touchend', (e) => {
      if (micSwipeTouchId === null) return;
      let ended = false;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === micSwipeTouchId) {
          ended = true;
          break;
        }
      }
      if (!ended) return;
      handleMicSwipeEnd(e);
    }, { passive: false });

    window.addEventListener('touchcancel', (e) => {
      if (micSwipeTouchId === null) return;
      cancelMicSwipe(micSwipeLockedUp);
    }, { passive: true });

    // Desktop mouse fallback
    appShell.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (!isPointInMicSwipeZone(e.clientX, e.clientY, e.target)) return;
      micSwipeMouseActive = true;
      micSwipeTouchId = null;
      micSwipeStartX = e.clientX;
      micSwipeStartY = e.clientY;
      micSwipeLockedUp = false;
      micSwipeArmed = false;
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (!micSwipeMouseActive || e.pointerType !== 'mouse') return;
      handleMicSwipeMove(e.clientX, e.clientY, e);
    }, { passive: false });

    window.addEventListener('pointerup', (e) => {
      if (!micSwipeMouseActive || e.pointerType !== 'mouse') return;
      handleMicSwipeEnd(e);
    }, { passive: false });

    window.addEventListener('pointercancel', (e) => {
      if (!micSwipeMouseActive || e.pointerType !== 'mouse') return;
      cancelMicSwipe(micSwipeLockedUp);
    }, { passive: true });

    appShell.addEventListener('click', (e) => {
      if (Date.now() < micSwipeSuppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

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
    activePersonaModelPopoverState = null;
    popoverMenu.style.maxHeight = '';
    popoverMenu.style.zIndex = '';
    popoverBackdrop.style.zIndex = '';
    popoverMenu.classList.remove('open', 'drop-up', 'gemini-model-menu', 'selector-menu', 'info-popover');
    popoverBackdrop.classList.remove('visible');
    document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open, .audio-preset-btn.open, .audio-select-btn.open, .media-mgr-tool-btn.open').forEach((el) => {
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

  function renderModelDropdownContent(preserveSearch = false) {
    const ep = APP.chat && typeof APP.chat.getActiveEndpointConfig === 'function'
      ? APP.chat.getActiveEndpointConfig()
      : { providerLabel: 'OpenRouter', cacheKey: 'app:openrouter', mode: 'app' };
    const models = APP.chat && typeof APP.chat.getActiveModels === 'function'
      ? APP.chat.getActiveModels()
      : (Array.isArray(state.chatModels) ? state.chatModels : []);
    const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(ep)
      : null;
    const isLoading = Boolean((cacheEntry && cacheEntry.loading) || state.modelsLoading);
    const errText = (cacheEntry && cacheEntry.error) || state.modelsError || '';

    if (!preserveSearch) {
      modelSearchQuery = '';
    }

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
            <span>${escapeHtml((curObj && curObj.label) || state.modelLabel || state.modelId)}</span>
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
              <span>${escapeHtml(m.label)}</span>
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
          APP.chat.applySelectedModel(found, true);
          closePopover();
        });
      });
    };

    const existingSearchInput = preserveSearch ? popoverMenu.querySelector('#mddModelSearchInput') : null;
    const existingItemsWrap = preserveSearch ? popoverMenu.querySelector('#mddModelItemsWrap') : null;
    const existingStatusSpan = preserveSearch ? popoverMenu.querySelector('#mddModelStatusText') : null;

    if (existingItemsWrap && existingStatusSpan && (!showSearch || existingSearchInput)) {
      existingStatusSpan.textContent = statusText;
      renderItemsInto(existingItemsWrap, modelSearchQuery);
      return;
    }

    let html = '<div class="mdd-list">';
    html += `
      <div class="mdd-status-row">
        <span id="mddModelStatusText">${escapeHtml(statusText)}</span>
        <button type="button" class="mdd-refresh-btn" id="mddRefreshModelsBtn"${isLoading ? ' disabled' : ''}>↻</button>
      </div>`;
    if (showSearch) {
      html += `
        <div class="mdd-search-wrap">
          <input type="search" class="mdd-search-input" id="mddModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(modelSearchQuery)}" />
        </div>`;
    }
    html += '<div class="mdd-list" id="mddModelItemsWrap"></div>';
    html += '</div>';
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
    const fieldKey = isSelfHost ? 'selfHostModel' : 'customApiModel';
    const reasonFieldKey = isSelfHost ? 'selfHostReasoning' : 'customApiReasoning';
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
              <span>${escapeHtml(getModelDisplayLabel(curLocked, ep))}</span>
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
              <span>${escapeHtml(m.label || m.id)}</span>
              ${ICONS.mddCheck}
            </button>`;
        });
      }
      containerEl.innerHTML = itemsHtml;
      containerEl.querySelectorAll('[data-select-persona-lock-model]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextId = btn.dataset.selectPersonaLockModel || '';
          state.personaDraft[fieldKey] = nextId;
          // Reset locked reasoning if incompatible with newly locked model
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
          syncPersonaUI();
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
      renderItemsInto(existingItemsWrap, personaModelSearchQuery);
      return;
    }

    let html = '<div class="mdd-list">';
    html += `
      <div class="mdd-status-row">
        <span id="personaModelStatusText">${escapeHtml(statusText)}</span>
        <button type="button" class="mdd-refresh-btn" id="personaLockModelRefreshBtn"${isLoading ? ' disabled' : ''}>↻</button>
      </div>`;
    if (showSearch) {
      html += `
        <div class="mdd-search-wrap">
          <input type="search" class="mdd-search-input" id="personaModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(personaModelSearchQuery)}" />
        </div>`;
    }
    html += '<div class="mdd-list" id="personaModelItemsWrap"></div>';
    html += '</div>';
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

    let html = '<div class="mdd-list">';

    html += `
      <div class="mdd-status-row">
        <span>Thinking level · ${escapeHtml(currentLabel)}</span>
      </div>`;

    availableLevels.forEach((t) => {
      const sel = (state.thinking === t.id || (!hasThinking && t.id === 'none')) ? 'selected' : '';
      html += `
        <button class="model-opt ${sel}" data-select-think="${escapeHtml(t.id)}">
          <span>${escapeHtml(t.label)}</span>
          ${ICONS.mddCheck}
        </button>`;
    });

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
    if (state.micState !== 'idle') return;

    if (isVoicePresetContextMenuOpen()) {
      closeVoicePresetContextMenu();
    }
    if (isPersonaPickerOpen()) {
      closePersonaPicker();
    }

    if (type === 'info' && state.openPopover === 'info' && state.openInfoMsgId === payload.id) {
      closePopover();
      return;
    }
    if (type !== 'info' && state.openPopover === type) {
      closePopover();
      return;
    }

    if (type === 'model' || type === 'thinking' || type === 'info') {
      setBottomPanel(null);
    }

    closePopover();
    state.openPopover = type;

    if (anchorEl && anchorEl.closest && anchorEl.closest('.drawer')) {
      popoverBackdrop.style.zIndex = '84';
      popoverMenu.style.zIndex = '86';
    }

    if (type === 'model') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      renderModelDropdownContent();
      positionPopover(anchorEl, { align: 'center', fixedWidth: 268 });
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
      let html = '<div class="mdd-list">';
      keys.forEach((key) => {
        const p = state.voicePresets[key];
        const label = (p && p.name && p.name.trim()) ? p.name.trim() : key;
        const sel = state.activeVoicePreset === key ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-voice-preset="${escapeHtml(key)}">
            <span>${escapeHtml(label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'center', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectVoicePresetByKey(btn.dataset.selectVoicePreset);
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
        const label = getPersonaDisplayName(idx);
        const sel = state.activePersonaIndex === idx ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-idx="${idx}">
            <span>${escapeHtml(label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'center', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-persona-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectPersonaByIndex(Number(btn.dataset.selectPersonaIdx));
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
          syncPersonaUI();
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
            stopTtsOnManualVoiceChange('manual_speech_filter_change');
          }
          syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'loreNodeMenu' && payload && payload.nodeId) {
      const node = findLoreNodeInActiveTree(payload.nodeId);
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
          handleLoreNodeMenuAction(targetId, act);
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
          syncPersonaUI();
          persistSettings();
          closePopover();
          const ep = getDraftEndpointConfigForBlock('custom_api');
          if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.apiKey)) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        });
      });
    }

    if (type === 'personaCustomApiModel' || type === 'personaSelfHostModel') {
      const blockKind = type === 'personaSelfHostModel' ? 'self_host' : 'custom_api';
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      activePersonaModelPopoverState = { type, blockKind, anchorEl };
      renderPersonaLockModelPopover(blockKind, anchorEl, false);

      const ep = getDraftEndpointConfigForBlock(blockKind);
      const cacheEntry = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
        ? APP.chat.getEndpointCacheEntry(ep)
        : null;
      const canFetch = ep.isOpenRouter || (blockKind === 'custom_api' ? Boolean(ep.apiKey) : Boolean(ep.baseUrl));
      if (canFetch && (!cacheEntry || (!cacheEntry.loading && (!Array.isArray(cacheEntry.models) || cacheEntry.models.length === 0) && !cacheEntry.error))) {
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      }
    }

    if (type === 'personaCustomApiReasoning' || type === 'personaSelfHostReasoning') {
      const isSelfHost = type === 'personaSelfHostReasoning';
      const blockKind = isSelfHost ? 'self_host' : 'custom_api';
      const reasonKey = isSelfHost ? 'selfHostReasoning' : 'customApiReasoning';
      const ep = getDraftEndpointConfigForBlock(blockKind);
      const lockedModelId = isSelfHost
        ? ((state.personaDraft.selfHostManualModel || '').trim() || (state.personaDraft.selfHostModel || '').trim())
        : (state.personaDraft.customApiModel || '').trim();
      const rInfo = getReasoningOptionsForLockedModel(lockedModelId, ep);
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
          syncPersonaUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'personaLinkVoice') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curLinked = (state.personaDraft && typeof state.personaDraft.linkedVoice === 'string')
        ? state.personaDraft.linkedVoice.trim()
        : '';
      const keys = Object.keys(state.voicePresets || {});
      let html = '<div class="mdd-list">';
      html += `
        <button class="model-opt ${!curLinked ? 'selected' : ''}" data-select-persona-link-voice="">
          <span>None</span>
          ${ICONS.mddCheck}
        </button>`;
      keys.forEach((key) => {
        const label = getPresetDisplayName(key);
        const sel = curLinked === key ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-persona-link-voice="${escapeHtml(key)}">
            <span>${escapeHtml(label)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-persona-link-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.personaDraft.linkedVoice = btn.dataset.selectPersonaLinkVoice || '';
          syncPersonaUI();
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
          syncPersonaUI();
          persistSettings();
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
          syncPersonaUI();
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
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTts = btn.dataset.selectTts;
          const prevTagMode = getTtsTagMode(state.ttsId);
          const nextTagMode = getTtsTagMode(nextTts);
          if (nextTts !== state.ttsId) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.ttsId = nextTts;
          state.voiceDraft.ttsId = state.ttsId;
          const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
          state.voiceDraft.tagPack = nextTp;
          if (prevTagMode === 'fish' && nextTagMode !== 'fish' && nextTp.fishOverrideEnabled && state.voiceDraft.tagPackEnabled === false) {
            state.voiceDraft.tagPackEnabled = true;
          } else if (nextTagMode === 'fish' && nextTp.fishOverrideEnabled && state.voiceDraft.tagPackEnabled !== false) {
            state.voiceDraft.tagPackEnabled = false;
          }
          /* ARCHIVED: Server speed clamp on TTS change
          state.voiceDraft.serverSpeed = clampTtsServerSpeed(state.voiceDraft.serverSpeed, state.ttsId);
          */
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

    if (type === 'tagPackReactivity' || type === 'tagPackTransition' || type === 'tagPackFxRate') {
      const curTagMode = getTtsTagMode(state.ttsId);
      if (!ttsModelSupportsTagPack(state.ttsId) || curTagMode === 'gemini' || !state.voiceDraft || state.voiceDraft.tagPackEnabled === false) {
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
      positionPopover(anchorEl, { align: 'right', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextVoice = btn.dataset.selectVoice;
          if (nextVoice !== state.voiceDraft.voice) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.voice = nextVoice;
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    /* ARCHIVED: STT & Morph popovers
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
          const nextMorph = btn.dataset.selectMorph || 'off';
          state.morphId = nextMorph;
          state.voiceDraft.morphId = nextMorph;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].morphId = nextMorph;
          }
          syncAudioPanelUI();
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
        if (payload.usage && (payload.usage.promptTokens > 0 || payload.usage.completionTokens > 0)) {
          const pTok = Number(payload.usage.promptTokens) || 0;
          const cTok = Math.min(pTok, Number(payload.usage.cachedTokens) || 0);
          const outTok = Number(payload.usage.completionTokens) || 0;
          const rTok = Number(payload.usage.reasoningTokens) || 0;
          const pct = pTok > 0 ? Math.min(100, Math.round((cTok / pTok) * 100)) : 0;
          html += `<div class="info-pop-model">Input: <strong>${formatCompactInt(pTok)}</strong><span class="info-pop-sub">cache ${formatCompactInt(cTok)} · ${pct}%</span></div>`;
          html += `<div class="info-pop-model">Output: <strong>${formatCompactInt(outTok)}</strong>${rTok > 0 ? `<span class="info-pop-sub">think ${formatCompactInt(rTok)}</span>` : ''}</div>`;
          if (payload.usage.sentChars > 0) {
            const sb = payload.usage.sentBreakdown;
            let bdHtml = '';
            if (sb && typeof sb === 'object') {
              const parts = [];
              if (sb.sys > 0) parts.push(`sys ${formatCompactInt(sb.sys)}`);
              if (sb.chat > 0) parts.push(`chat ${formatCompactInt(sb.chat)}`);
              if (sb.files > 0) parts.push(`files ${formatCompactInt(sb.files)}`);
              if (sb.tools > 0) parts.push(`tools ${formatCompactInt(sb.tools)}`);
              if (parts.length > 0) bdHtml = `<span class="info-pop-sub">${escapeHtml(parts.join(' · '))}</span>`;
            }
            html += `<div class="info-pop-model">Prompt text: <strong>${formatCompactInt(payload.usage.sentChars)}</strong> chars${bdHtml}</div>`;
          }
          if (typeof payload.usage.cost === 'number' && payload.usage.cost > 0) {
            const costStr = payload.usage.cost < 0.001
              ? payload.usage.cost.toFixed(4)
              : formatUsd3(payload.usage.cost);
            html += `<div class="info-pop-model">Cost: <strong>$${costStr}</strong></div>`;
          }
        }
      }
      html += `<button type="button" class="info-download-btn" id="infoDownloadAudioBtn" style="margin-top:6px;width:100%;height:34px;padding:0 12px;border-radius:10px;background-color:var(--surface-composer);color:var(--menu-active-text);font-size:13px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;transition:opacity 0.14s ease, background-color 0.14s ease;">Download audio</button>`;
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
          if (state.micState !== 'idle' || dlBtn.dataset.busy === '1') return;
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
    const selectedEl = popoverMenu.querySelector('.selected');
    if (selectedEl && popoverMenu.scrollHeight > popoverMenu.clientHeight) {
      const targetTop = selectedEl.offsetTop - Math.floor((popoverMenu.clientHeight - selectedEl.offsetHeight) / 2);
      popoverMenu.scrollTop = Math.max(0, targetTop);
    }
  }

  let voicePresetSuppressClickUntil = 0;
  let personaPresetSuppressClickUntil = 0;

  document.querySelectorAll('[data-popover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (btn.id === 'voicePresetSelectBtn' && Date.now() < voicePresetSuppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (btn.id === 'personaSelectBtn' && Date.now() < personaPresetSuppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      openPopover(btn.dataset.popover, btn);
    });
  });

  /* =========================================================================
     2B. BORDERLESS ACTION CONFIRM DIALOG (NO NATIVE confirm())
     ========================================================================= */
  let confirmModalEl = null;
  let confirmTitleEl = null;
  let confirmSubEl = null;
  let confirmCancelBtn = null;
  let confirmOkBtn = null;
  let confirmCallback = null;

  function ensureConfirmModal() {
    if (confirmModalEl) return;
    if (!document.getElementById('appConfirmModalStyles')) {
      const st = document.createElement('style');
      st.id = 'appConfirmModalStyles';
      st.textContent = `
        .confirm-modal-backdrop {
          position: absolute;
          inset: 0;
          z-index: 92;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 20px;
          background: rgba(0, 0, 0, 0.56);
          backdrop-filter: blur(4px);
          -webkit-backdrop-filter: blur(4px);
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          transition: opacity 0.16s ease, visibility 0s linear 0.18s;
        }
        .confirm-modal-backdrop.open {
          opacity: 1;
          visibility: visible;
          pointer-events: auto;
          transition: opacity 0.16s ease, visibility 0s linear 0s;
        }
        .confirm-modal-card {
          width: min(100%, 284px);
          background-color: var(--menu-bg, #1e1f24);
          border-radius: 20px;
          padding: 18px 16px 14px;
          box-shadow: 0 20px 48px rgba(0, 0, 0, 0.86);
          display: flex;
          flex-direction: column;
          gap: 15px;
          transform: scale(0.95);
          transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .confirm-modal-backdrop.open .confirm-modal-card {
          transform: scale(1);
        }
        .confirm-modal-title {
          font-size: 16.5px;
          font-weight: 500;
          line-height: 1.3;
          color: var(--text-header, #e3e3e3);
          text-align: center;
          letter-spacing: -0.01em;
        }
        .confirm-modal-sub {
          font-size: 13.5px;
          line-height: 1.4;
          color: var(--text-level, #8e9196);
          text-align: center;
          margin-top: -8px;
        }
        .confirm-modal-sub:empty {
          display: none;
        }
        .confirm-modal-actions {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          width: 100%;
        }
        .confirm-modal-btn {
          height: 40px;
          border-radius: 12px;
          font-size: 14.5px;
          font-weight: 500;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: background-color 0.12s ease, opacity 0.12s ease, transform 0.1s ease;
        }
        .confirm-modal-btn:active {
          transform: scale(0.97);
        }
        .confirm-modal-btn.is-cancel {
          background-color: var(--surface-composer, #2e3038);
          color: var(--menu-text, #c4c7ce);
        }
        .confirm-modal-btn.is-cancel:active {
          background-color: var(--composer-btn, #3e414c);
        }
        .confirm-modal-btn.is-confirm {
          background-color: var(--save-bg, #cfd2da);
          color: var(--save-fg, #121316);
        }
        .confirm-modal-btn.is-confirm:active {
          opacity: 0.86;
        }
        .confirm-modal-btn.is-danger {
          background-color: var(--mic-rec-bg, #7a292e);
          color: var(--text-bright, #ffffff);
        }
        .confirm-modal-btn.is-danger:active {
          background-color: #8f3238;
        }
      `;
      document.head.appendChild(st);
    }

    confirmModalEl = document.createElement('div');
    confirmModalEl.id = 'confirmModal';
    confirmModalEl.className = 'confirm-modal-backdrop';
    confirmModalEl.setAttribute('role', 'dialog');
    confirmModalEl.setAttribute('aria-modal', 'true');
    confirmModalEl.innerHTML = `
      <div class="confirm-modal-card">
        <div class="confirm-modal-title" id="confirmModalTitle"></div>
        <div class="confirm-modal-sub" id="confirmModalSub"></div>
        <div class="confirm-modal-actions">
          <button type="button" class="confirm-modal-btn is-cancel" id="confirmModalCancelBtn">Cancel</button>
          <button type="button" class="confirm-modal-btn is-confirm" id="confirmModalOkBtn">Confirm</button>
        </div>
      </div>
    `;
    appShell.appendChild(confirmModalEl);

    confirmTitleEl = confirmModalEl.querySelector('#confirmModalTitle');
    confirmSubEl = confirmModalEl.querySelector('#confirmModalSub');
    confirmCancelBtn = confirmModalEl.querySelector('#confirmModalCancelBtn');
    confirmOkBtn = confirmModalEl.querySelector('#confirmModalOkBtn');

    confirmModalEl.addEventListener('click', (e) => {
      if (e.target === confirmModalEl) closeConfirmDialog();
    });
    confirmCancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeConfirmDialog();
    });
    confirmOkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cb = confirmCallback;
      closeConfirmDialog();
      if (typeof cb === 'function') cb();
    });
  }

  function isConfirmOpen() {
    return Boolean(confirmModalEl && confirmModalEl.classList.contains('open'));
  }

  function closeConfirmDialog() {
    confirmCallback = null;
    if (confirmModalEl) confirmModalEl.classList.remove('open');
  }

  function openConfirmDialog(opts = {}) {
    if (state.micState !== 'idle') return;
    ensureConfirmModal();
    closeVoicePresetContextMenu();
    closePopover();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    confirmTitleEl.textContent = opts.title || 'Are you sure?';
    confirmSubEl.textContent = opts.subtitle || '';
    confirmCancelBtn.textContent = opts.cancelLabel || 'Cancel';
    confirmOkBtn.textContent = opts.confirmLabel || 'Confirm';
    confirmOkBtn.classList.toggle('is-danger', Boolean(opts.danger));
    confirmOkBtn.classList.toggle('is-confirm', !opts.danger);
    confirmCallback = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;
    confirmModalEl.classList.add('open');
  }

  popoverBackdrop.addEventListener('click', closePopover);
  document.addEventListener('keydown', (e) => {
    if (state.micState !== 'idle') {
      if (e.key === 'Escape' && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (APP.modal && APP.modal.isOpen && APP.modal.isOpen()) {
        APP.modal.close();
      } else if (APP.feed && APP.feed.isLightboxOpen()) {
        APP.feed.closeLightbox();
      } else if (isConfirmOpen()) {
        closeConfirmDialog();
      } else if (isVoicePresetContextMenuOpen()) {
        closeVoicePresetContextMenu();
      } else if (state.openPopover) {
        closePopover();
      } else if (isPersonaPickerOpen()) {
        closePersonaPicker();
      } else if (APP.inspector && APP.inspector.isOpen && APP.inspector.isOpen()) {
        APP.inspector.close();
      } else if (state.activeBottomPanel) {
        setBottomPanel(null);
      } else if (state.editingMsgId) {
        APP.chat.cancelEdit();
      } else if (!state.renamingChatId) {
        if (APP.history && APP.history.isOpen && APP.history.isOpen()) {
          if (APP.feed && APP.feed.isPreviewEditing && APP.feed.isPreviewEditing()) {
            APP.feed.cancelPreviewEdit();
          } else if (APP.feed && APP.feed.isPreviewOpen && APP.feed.isPreviewOpen()) {
            APP.feed.closePreview();
          } else {
            APP.history.close();
          }
        } else if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) {
          if (typeof APP.drawer.hasMediaSelection === 'function' && APP.drawer.hasMediaSelection()) {
            APP.drawer.clearMediaSelection();
          } else {
            APP.drawer.close();
          }
        }
      }
    }
  });

  /* =========================================================================
     4B. FULL-SCREEN AUDIO (PERSONA VOICE) PANEL
     ========================================================================= */
  let audioPanelBuilt = false;
  let audioPanelCloseBtn = null;
  let audioFabCancelBtn = null;
  let audioFabDoneBtn = null;
  let wasAudioDraftDirty = false;
  let voicePresetSelectBtn = null;
  let voicePresetSelectLabel = null;
  let presetSettingsAccordionBtn = null;
  let presetSettingsCollapse = null;
  let audioBaseCardEl = null;
  let advancedSettingsAccordionEl = null;
  let advancedSettingsAccordionBtn = null;
  let advancedSettingsCollapse = null;
  let audioVoiceRowEl = null;
  let voiceSelectBtnEl = null;
  let audioProviderFieldsEl = null;
  let audioSlidersContainerEl = null;

  let ttsVoiceIdRow = null;
  let ttsVoiceIdInput = null;
  let customSampleAccordionEl = null;
  let customSampleAccordionBtn = null;
  let customSampleCollapseEl = null;
  let customSampleBadgeEl = null;
  let ttsSamplesListEl = null;
  let ttsSamplesAddBtn = null;
  let ttsSamplesFileInput = null;
  let ttsTranscriptWrap = null;
  let ttsSampleTranscriptInput = null;
  let ttsScriptClearBtn = null;
  let ttsScriptPasteBtn = null;
  let ttsSeedRow = null;
  let ttsSeedInput = null;

  let tagPackAccordionEl = null;
  let tagPackAccordionBtn = null;
  let tagPackAccordionCollapse = null;
  let tagPackEnabledToggleBtn = null;
  let tagPackEnabledValEl = null;
  let tagPackControlsWrapEl = null;
  let tagPackFishOverrideSectionEl = null;
  let tagPackFishOverrideToggleBtn = null;
  let tagPackFishOverrideToggleValEl = null;
  let tagPackFishOverrideRowEl = null;
  let tagPackFishOverrideBtnEl = null;
  let tagPackFishOverridePreviewEl = null;
  let tagPackDynamicsSectionEl = null;
  let tagPackReactivityRowEl = null;
  let tagPackReactivityBtnEl = null;
  let tagPackReactivityLabelEl = null;
  let tagPackTransitionRowEl = null;
  let tagPackTransitionBtnEl = null;
  let tagPackTransitionLabelEl = null;
  let tagPackFxRateRowEl = null;
  let tagPackFxRateBtnEl = null;
  let tagPackFxRateLabelEl = null;
  let tagPackStageEls = Object.create(null);
  let tagPackGeminiSectionEl = null;
  let tagPackTtsSystemPromptRowEl = null;
  let tagPackTtsSystemPromptBtnEl = null;
  let tagPackTtsSystemPromptPreviewEl = null;
  let tagPackVoiceDirectionRowEl = null;
  let tagPackVoiceDirectionBtnEl = null;
  let tagPackVoiceDirectionPreviewEl = null;

  let voicePresetCtxBackdropEl = null;
  let voicePresetCtxMenuEl = null;
  let voicePresetLongPressPointerDown = false;
  let voicePresetCtxIgnoreBackdropUntil = 0;

  let ttsTempBlock = null;
  let ttsTempSlider = null;
  let ttsTempVal = null;
  let ttsTempMinEl = null;
  let ttsTempMaxEl = null;
  let ttsTopPBlock = null;
  let ttsTopPSlider = null;
  let ttsTopPVal = null;
  let ttsTopKBlock = null;
  let ttsTopKSlider = null;
  let ttsTopKVal = null;

  let dspAccordionBtn = null;
  let dspAccordionCollapse = null;
  let dspAccordionBody = null;
  let dspEnabledRowEl = null;
  let dspFilterToggleBtn = null;
  let dspFilterStateTextEl = null;
  let dspPresetsSectionEl = null;
  let dspPresetBtns = Object.create(null);
  let dspWeightBlock = null;
  let dspWeightSlider = null;
  let dspWeightVal = null;
  let dspPresenceBlock = null;
  let dspPresenceSlider = null;
  let dspPresenceVal = null;
  let dspSpaceBlock = null;
  let dspSpaceSlider = null;
  let dspSpaceVal = null;

  const MAX_VOICE_SAMPLES = 3;
  const MAX_VOICE_SAMPLE_BYTES = 6 * 1024 * 1024;
  const VOICE_PRESET_HOLD_MS = 450;
  const VOICE_PRESET_MOVE_CANCEL_PX = 10;

  const CLEAR_X_ICON = '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

  function injectAudioPanelExtraStyles() {
    if (document.getElementById('audioPanelExtraStyles')) return;
    const st = document.createElement('style');
    st.id = 'audioPanelExtraStyles';
    st.textContent = `
      #audioPanel .tts-hidden {
        display: none !important;
      }
      #tagPackDynamicsSection {
        transition: opacity 0.16s ease;
      }
      #tagPackDynamicsSection.is-muted {
        opacity: 0.42;
        pointer-events: none;
      }
      #audioPanel .section-label {
        cursor: pointer;
      }
      #voicePresetSelectBtn,
      #personaSelectBtn {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      #audioPanel .audio-sample-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #audioPanel .audio-sample-rm {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background-color: var(--menu-bg);
        color: var(--menu-active-text);
        font-size: 14px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #audioPanel .audio-sample-rm:active {
        background-color: var(--composer-btn);
      }
      #audioPanel .audio-script-row {
        display: flex;
        align-items: stretch;
        gap: 8px;
        width: 100%;
      }
      #audioPanel .audio-script-row .audio-textarea {
        flex: 1;
        min-width: 0;
      }
      #audioPanel .audio-script-actions {
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex-shrink: 0;
      }
      #audioPanel .audio-script-icon-btn {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #e3e3e3);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;
      }
      #audioPanel .audio-script-icon-btn svg {
        width: 17px;
        height: 17px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      #audioPanel .audio-script-icon-btn:active:not(:disabled) {
        background-color: var(--composer-btn, #3e414c);
        transform: scale(0.95);
      }
      #audioPanel .audio-script-icon-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      #audioPanel .audio-nested-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      #audioPanel .audio-nested-hint {
        font-size: 12px;
        font-weight: 400;
        color: var(--text-meta);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .voice-preset-ctx-backdrop {
        position: absolute;
        inset: 0;
        z-index: 88;
        background: rgba(0, 0, 0, 0.36);
        backdrop-filter: blur(2px);
        -webkit-backdrop-filter: blur(2px);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transition: opacity 0.16s ease, visibility 0s linear 0.18s;
      }
      .voice-preset-ctx-backdrop.visible {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transition: opacity 0.16s ease, visibility 0s linear 0s;
      }
      .voice-preset-ctx-menu {
        position: absolute;
        z-index: 89;
        width: 226px;
        padding: 6px;
        border-radius: 16px;
        background-color: rgba(34, 36, 42, 0.94);
        backdrop-filter: blur(22px);
        -webkit-backdrop-filter: blur(22px);
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.72);
        display: flex;
        flex-direction: column;
        gap: 2px;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform-origin: top center;
        transform: scale(0.92);
        transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0.18s;
      }
      .voice-preset-ctx-menu.open {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: scale(1);
        transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
      }
      .voice-preset-ctx-menu .vp-ctx-item {
        width: 100%;
        min-height: 40px;
        padding: 0 12px;
        border-radius: 11px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-size: 15px;
        font-weight: 400;
        color: var(--menu-active-text, #e8eaef);
        text-align: left;
        background-color: transparent;
        transition: background-color 0.12s ease, opacity 0.12s ease;
      }
      .voice-preset-ctx-menu .vp-ctx-item:active:not(:disabled) {
        background-color: rgba(255, 255, 255, 0.1);
      }
      .voice-preset-ctx-menu .vp-ctx-item.is-danger {
        color: #ff6b6b;
      }
      .voice-preset-ctx-menu .vp-ctx-item.is-stub {
        color: var(--text-level, #8e9196);
        opacity: 0.78;
      }
      .voice-preset-ctx-menu .vp-ctx-item:disabled,
      .voice-preset-ctx-menu .vp-ctx-item.is-disabled {
        opacity: 0.34;
        pointer-events: none;
      }
      .voice-preset-ctx-menu .vp-ctx-icon {
        width: 17px;
        height: 17px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .voice-preset-ctx-menu .vp-ctx-icon svg {
        width: 17px;
        height: 17px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .voice-preset-ctx-menu .ctx-divider {
        height: 1px;
        margin: 4px 8px;
        background-color: rgba(255, 255, 255, 0.09);
      }
    `;
    document.head.appendChild(st);
  }

  function isVoiceSelectEnabledForModel(ttsId) {
    return Boolean(getTtsProfile(ttsId).caps.voice);
  }

  function setRowVisibilityAndLock(rowEl, controls, isSupported, isMicLocked) {
    if (rowEl) rowEl.classList.toggle('tts-hidden', !isSupported);
    const disabled = !isSupported || isMicLocked;
    controls.forEach((ctrl) => {
      if (!ctrl) return;
      ctrl.disabled = disabled;
      if (disabled) ctrl.setAttribute('aria-disabled', 'true');
      else ctrl.removeAttribute('aria-disabled');
    });
  }

  function getPresetDisplayName(key) {
    const p = state.voicePresets && state.voicePresets[key];
    return (p && p.name && p.name.trim()) ? p.name.trim() : key;
  }

  function captureLiveVoiceDraft(overrideName) {
    const rawSamples = Array.isArray(state.voiceDraft.samples)
      ? state.voiceDraft.samples.map((s) => Object.assign({}, s))
      : [];
    return normalizeVoicePreset(
      Object.assign({}, state.voiceDraft, {
        name: overrideName !== undefined
          ? overrideName
          : state.voiceDraft.name,
        ttsId: state.ttsId,
        voiceId: ttsVoiceIdInput ? ttsVoiceIdInput.value : state.voiceDraft.voiceId,
        samples: rawSamples,
        sampleTranscript: ttsSampleTranscriptInput ? ttsSampleTranscriptInput.value : state.voiceDraft.sampleTranscript,
        seed: ttsSeedInput ? ttsSeedInput.value : state.voiceDraft.seed,
        dspFilter: Boolean(state.voiceDraft && state.voiceDraft.dspFilter),
        dspWeight: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspWeight, 56),
        dspPresence: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspPresence, 54),
        dspSpace: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspSpace, 0),
        dspComms: Boolean(state.voiceDraft && state.voiceDraft.dspComms),
        dspPreset: normalizeDspPreset(state.voiceDraft && state.voiceDraft.dspPreset),
        tagPackEnabled: state.voiceDraft.tagPackEnabled !== false,
        tagPack: normalizeTagPack(state.voiceDraft.tagPack)
      }),
      state.voiceDraft
    );
  }

  function scheduleLiveDspRepatch(immediate = false) {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    if (state.ttsPaused) {
      state.ttsPitchChangedWhilePaused = true;
      return;
    }
    clearTimeout(state.ttsPitchRepatchTimer);
    if (immediate) {
      APP.tts.repatchPitch();
    } else {
      state.ttsPitchRepatchTimer = setTimeout(() => {
        APP.tts.repatchPitch();
      }, 140);
    }
  }

  function stopTtsOnManualVoiceChange(reason = 'manual_voice_change') {
    clearTimeout(state.ttsPitchRepatchTimer);
    state.ttsPitchRepatchTimer = null;
    if (APP.tts && typeof APP.tts.stop === 'function') {
      APP.tts.stop(reason);
    }
  }

  function hasVoiceSynthesisDiverged(aDraft, aTtsId, bDraft, bTtsId) {
    if (!aDraft || !bDraft) return true;
    const normTtsA = (aTtsId || aDraft.ttsId || '').trim();
    const normTtsB = (bTtsId || bDraft.ttsId || '').trim();
    if (normTtsA !== normTtsB) return true;
    if (String(aDraft.voice || '') !== String(bDraft.voice || '')) return true;
    if (String(aDraft.voiceId || '').trim() !== String(bDraft.voiceId || '').trim()) return true;
    if (String(aDraft.sampleTranscript || '').trim() !== String(bDraft.sampleTranscript || '').trim()) return true;
    const sA = Array.isArray(aDraft.samples) ? aDraft.samples : [];
    const sB = Array.isArray(bDraft.samples) ? bDraft.samples : [];
    if (sA.length !== sB.length) return true;
    for (let i = 0; i < sA.length; i++) {
      if (String((sA[i] && sA[i].id) || '') !== String((sB[i] && sB[i].id) || '')) return true;
      if ((Number(sA[i] && sA[i].size) || 0) !== (Number(sB[i] && sB[i].size) || 0)) return true;
    }
    if (Math.abs((Number(aDraft.temperature) || 0) - (Number(bDraft.temperature) || 0)) >= 0.005) return true;
    if (Math.abs((Number(aDraft.topP) || 0) - (Number(bDraft.topP) || 0)) >= 0.005) return true;
    if ((Number(aDraft.topK) || 0) !== (Number(bDraft.topK) || 0)) return true;
    if (normalizeTtsSeed(aDraft.seed) !== normalizeTtsSeed(bDraft.seed)) return true;
    if (Boolean(aDraft.tagPackEnabled !== false) !== Boolean(bDraft.tagPackEnabled !== false)) return true;
    if (core.getTagPackSignature && core.getTagPackSignature(aDraft.tagPack) !== core.getTagPackSignature(bDraft.tagPack)) return true;
    return false;
  }

  function selectVoicePresetByKey(key, opts = null) {
    if (!key || !state.voicePresets[key]) return;
    const source = (opts && opts.source) ? String(opts.source) : 'manual';
    if (source === 'manual') {
      stopTtsOnManualVoiceChange('manual_voice_change');
    }
    state.activeVoicePreset = key;
    const saved = state.voicePresets[key];
    const resolvedTtsId = inferPresetTtsId(saved, state.ttsId);
    if (!saved.ttsId && resolvedTtsId) {
      saved.ttsId = resolvedTtsId;
    }
    state.ttsId = resolvedTtsId;
    state.voiceDraft = normalizeVoicePreset(Object.assign({}, saved, { ttsId: resolvedTtsId }), saved);
    state.voiceDraft.ttsId = state.ttsId;
    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    persistSettings(true);
  }

  function generateDuplicatePresetKeyAndName(baseName) {
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const existingNames = new Set(keys.map((k) => getPresetDisplayName(k).toLowerCase()));

    let keyIdx = keys.length + 1;
    let newKey = `Voice ${keyIdx}`;
    while (Object.prototype.hasOwnProperty.call(presets, newKey)) {
      keyIdx += 1;
      newKey = `Voice ${keyIdx}`;
    }

    const cleanBase = String(baseName || 'Voice')
      .trim()
      .replace(/\s+copy(?:\s+\d+)?$/i, '')
      .trim() || 'Voice';

    let suffix = ' Copy';
    let candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
    let n = 2;
    while (existingNames.has(candidate.toLowerCase())) {
      suffix = ` Copy ${n}`;
      candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
      n += 1;
    }

    return { key: newKey, name: candidate };
  }

  async function renameActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    const targetKey = state.activeVoicePreset;
    if (!targetKey || !state.voicePresets[targetKey]) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const currentName = getPresetDisplayName(targetKey);
    const nextName = await APP.modal.openTextEditor({
      fieldType: 'presetName',
      value: currentName,
      placeholder: 'Preset name',
      maxLength: 32,
      allowEmpty: false
    });

    if (nextName === null) return;
    if (!state.voicePresets[targetKey]) return;

    const trimmed = String(nextName).trim().slice(0, 32);
    if (!trimmed) return;

    state.voicePresets[targetKey].name = trimmed;
    if (state.activeVoicePreset === targetKey && state.voiceDraft) {
      state.voiceDraft.name = trimmed;
    }

    syncAudioPanelUI();
    syncPersonaUI();
    persistSettings(true);
    showToast(`Renamed: ${trimmed}`);
  }

  function getTagPackOptionLabel(options, id, fallbackLabel) {
    const found = (options || []).find((o) => o.id === id);
    return found ? found.label : fallbackLabel;
  }

  async function openTagPackStageEditor(stageId) {
    if (state.micState !== 'idle') return;
    if (!ttsModelSupportsTagPack(state.ttsId)) return;
    if (getTtsTagMode(state.ttsId) === 'gemini') return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const stageMeta = (TAG_PACK_STAGES || []).find((s) => s.id === stageId);
    if (!stageMeta) return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    if (getTtsTagMode(state.ttsId) === 'fish' && tp.fishOverrideEnabled) return;
    if (stageId === 'fx' && tp.fxRate === 'off') return;

    const currentVal = (tp.stages[stageId] && typeof tp.stages[stageId].tags === 'string')
      ? tp.stages[stageId].tags
      : '';

    const nextVal = await APP.modal.openTextEditor({
      title: stageMeta.title,
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Tags: [tag1], [tag2] or plain comma-separated\nEmpty = auto · "none" = off',
      maxLength: 500,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    const cleaned = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 500);
    const parsed = parseStageTagsInput(cleaned);
    nextTp.stages[stageId].tags = parsed.mode === 'auto' ? '' : (parsed.mode === 'none' ? 'none' : cleaned);
    if (parsed.mode !== 'custom') {
      nextTp.stages[stageId].only = false;
    }
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackTtsSystemPromptEditor() {
    if (state.micState !== 'idle') return;
    if (getTtsTagMode(state.ttsId) !== 'gemini') return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.ttsSystemPrompt === 'string' ? tp.ttsSystemPrompt : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'TTS System Prompt',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'System prompt sent directly to Gemini TTS (optional {{lang}} macro)...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.ttsSystemPrompt = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackVoiceDirectionEditor() {
    if (state.micState !== 'idle') return;
    if (getTtsTagMode(state.ttsId) !== 'gemini') return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.voiceDirection === 'string' ? tp.voiceDirection : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Voice Direction',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Tagging instructions sent directly to the chat LLM...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.voiceDirection = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackFishOverrideEditor() {
    if (state.micState !== 'idle') return;
    if (getTtsTagMode(state.ttsId) !== 'fish') return;
    if (!state.voiceDraft) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    if (!tp.fishOverrideEnabled) return;
    const currentVal = typeof tp.fishOverride === 'string' ? tp.fishOverride : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Override DTTS tagging',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Character voice override, {{tag}} format, and Fish Audio cadence instructions...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.fishOverride = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  function duplicateActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    const activeKey = state.activeVoicePreset;
    const rawDraft = captureLiveVoiceDraft();
    const baseName = (rawDraft.name && rawDraft.name.trim())
      ? rawDraft.name.trim()
      : getPresetDisplayName(activeKey);
    const { key: newKey, name: newName } = generateDuplicatePresetKeyAndName(baseName);

    const clonedSaved = normalizeVoicePreset(
      Object.assign({}, rawDraft, {
        name: newName,
        ttsId: state.ttsId
      }),
      rawDraft
    );

    state.voicePresets[newKey] = clonedSaved;
    state.activeVoicePreset = newKey;
    state.voiceDraft = normalizeVoicePreset(clonedSaved, clonedSaved);
    state.voiceDraft.ttsId = state.ttsId;

    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    APP.tts.applyLiveSpeed();
    scheduleLiveDspRepatch(true);
    persistSettings(true);
    showToast(`Duplicated: ${newName}`);
  }

  function requestDeleteActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    const keys = Object.keys(state.voicePresets || {});
    if (keys.length <= 1) return;

    const targetKey = state.activeVoicePreset;
    if (!targetKey || !state.voicePresets[targetKey]) return;
    const displayName = getPresetDisplayName(targetKey);

    openConfirmDialog({
      title: `Delete "${displayName}"?`,
      subtitle: 'This voice preset will be permanently removed.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        const curKeys = Object.keys(state.voicePresets || {});
        if (curKeys.length <= 1 || !state.voicePresets[targetKey]) return;
        const idx = curKeys.indexOf(targetKey);
        delete state.voicePresets[targetKey];
        if (Array.isArray(state.personas)) {
          state.personas.forEach((p) => {
            if (p && p.linkedVoice === targetKey) p.linkedVoice = '';
          });
        }
        if (state.personaDraft && state.personaDraft.linkedVoice === targetKey) {
          state.personaDraft.linkedVoice = '';
        }
        const remaining = Object.keys(state.voicePresets || {});
        if (remaining.length === 0) return;
        const nextKey = remaining[Math.min(Math.max(0, idx), remaining.length - 1)];
        selectVoicePresetByKey(nextKey);
        syncPersonaUI();
        showToast(`Deleted: ${displayName}`);
      }
    });
  }

  function ensureVoicePresetContextMenu() {
    if (voicePresetCtxMenuEl && voicePresetCtxBackdropEl) return;

    voicePresetCtxBackdropEl = document.createElement('div');
    voicePresetCtxBackdropEl.id = 'voicePresetCtxBackdrop';
    voicePresetCtxBackdropEl.className = 'ctx-backdrop voice-preset-ctx-backdrop';
    voicePresetCtxBackdropEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (voicePresetLongPressPointerDown || Date.now() < voicePresetCtxIgnoreBackdropUntil) return;
      closeVoicePresetContextMenu();
    });
    voicePresetCtxBackdropEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    voicePresetCtxMenuEl = document.createElement('div');
    voicePresetCtxMenuEl.id = 'voicePresetCtxMenu';
    voicePresetCtxMenuEl.className = 'ctx-menu ios-ctx-menu voice-preset-ctx-menu';
    voicePresetCtxMenuEl.setAttribute('role', 'menu');
    voicePresetCtxMenuEl.setAttribute('aria-label', 'Voice preset actions');
    voicePresetCtxMenuEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    appShell.appendChild(voicePresetCtxBackdropEl);
    appShell.appendChild(voicePresetCtxMenuEl);
  }

  function isVoicePresetContextMenuOpen() {
    return Boolean(voicePresetCtxMenuEl && voicePresetCtxMenuEl.classList.contains('open'));
  }

  function closeVoicePresetContextMenu() {
    if (voicePresetCtxMenuEl) voicePresetCtxMenuEl.classList.remove('open');
    if (voicePresetCtxBackdropEl) voicePresetCtxBackdropEl.classList.remove('visible');
    if (voicePresetSelectBtn) voicePresetSelectBtn.classList.remove('ctx-active');
    if (personaSelectBtn) personaSelectBtn.classList.remove('ctx-active');
  }

  function openVoicePresetContextMenu(anchorEl, kind = 'voice') {
    if (state.micState !== 'idle' || !anchorEl) return;
    ensureVoicePresetContextMenu();
    closePopover();

    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    const isPersonaCtx = kind === 'persona';
    const canDelete = isPersonaCtx
      ? (Array.isArray(state.personas) && state.personas.length > 1)
      : (Object.keys(state.voicePresets || {}).length > 1);

    voicePresetCtxMenuEl.innerHTML = `
      <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="rename">
        <span>Rename</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.editPencil}</span>
      </button>
      <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="duplicate">
        <span>Duplicate</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.copy}</span>
      </button>
      <button type="button" class="vp-ctx-item is-danger${canDelete ? '' : ' is-disabled'}" role="menuitem" data-vp-action="delete"${canDelete ? '' : ' disabled aria-disabled="true"'}>
        <span>Delete</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.trash}</span>
      </button>
      <div class="ctx-divider" role="separator"></div>
      <button type="button" class="vp-ctx-item is-stub" role="menuitem" data-vp-action="import">
        <span>Import</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.import}</span>
      </button>
      <button type="button" class="vp-ctx-item is-stub" role="menuitem" data-vp-action="paste-settings">
        <span>Paste Settings</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.paste}</span>
      </button>
      <button type="button" class="vp-ctx-item is-stub" role="menuitem" data-vp-action="share">
        <span>Share</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.share}</span>
      </button>
    `;

    voicePresetCtxMenuEl.querySelectorAll('[data-vp-action]').forEach((itemBtn) => {
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (itemBtn.disabled) return;
        const action = itemBtn.dataset.vpAction;
        closeVoicePresetContextMenu();
        if (action === 'rename') {
          if (isPersonaCtx) renameActivePersona();
          else renameActiveVoicePreset();
        } else if (action === 'duplicate') {
          if (isPersonaCtx) duplicateActivePersona();
          else duplicateActiveVoicePreset();
        } else if (action === 'delete') {
          if (isPersonaCtx) requestDeleteActivePersona();
          else requestDeleteActiveVoicePreset();
        } else if (action === 'import') {
          showToast('Import: coming soon');
        } else if (action === 'paste-settings') {
          showToast('Paste Settings: coming soon');
        } else if (action === 'share') {
          showToast('Share: coming soon');
        }
      });
    });

    const shellRect = appShell.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();
    const menuW = voicePresetCtxMenuEl.offsetWidth || 226;
    const menuH = voicePresetCtxMenuEl.scrollHeight || voicePresetCtxMenuEl.offsetHeight || 230;
    const gap = 8;
    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const bottomSafe = 16;

    const spaceBelow = shellRect.bottom - rect.bottom - bottomSafe - gap;
    const spaceAbove = rect.top - shellRect.top - topSafe - gap;
    const openAbove = spaceBelow < menuH && spaceAbove > spaceBelow;

    let topPx;
    if (openAbove) {
      topPx = Math.max(topSafe, Math.round(rect.top - shellRect.top - menuH - gap));
      voicePresetCtxMenuEl.style.transformOrigin = 'bottom center';
    } else {
      topPx = Math.round(rect.bottom - shellRect.top + gap);
      voicePresetCtxMenuEl.style.transformOrigin = 'top center';
    }

    const anchorCenterX = (rect.left - shellRect.left) + (rect.width / 2);
    const leftPx = Math.max(12, Math.min(Math.round(anchorCenterX - menuW / 2), Math.round(shellRect.width - menuW - 12)));

    voicePresetCtxMenuEl.style.top = `${topPx}px`;
    voicePresetCtxMenuEl.style.left = `${leftPx}px`;

    anchorEl.classList.add('ctx-active');
    voicePresetCtxBackdropEl.classList.add('visible');
    voicePresetCtxMenuEl.classList.add('open');
  }

  function attachVoicePresetLongPress(btnEl) {
    if (!btnEl || btnEl._voicePresetLongPressBound) return;
    btnEl._voicePresetLongPressBound = true;

    let holdTimer = null;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;

    const clearHoldTimer = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const endPointerTracking = () => {
      clearHoldTimer();
      activePointerId = null;
      if (voicePresetLongPressPointerDown) {
        voicePresetLongPressPointerDown = false;
        voicePresetCtxIgnoreBackdropUntil = Date.now() + 260;
      }
      if (longPressFired) {
        voicePresetSuppressClickUntil = Date.now() + 450;
      }
    };

    btnEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearHoldTimer();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      longPressFired = false;
      voicePresetLongPressPointerDown = false;
      voicePresetSuppressClickUntil = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        voicePresetLongPressPointerDown = true;
        voicePresetSuppressClickUntil = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        openVoicePresetContextMenu(btnEl);
      }, VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > VOICE_PRESET_MOVE_CANCEL_PX) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('pointerup', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointercancel', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && holdTimer) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    window.addEventListener('pointerup', () => {
      if (activePointerId !== null || voicePresetLongPressPointerDown) {
        endPointerTracking();
      }
    }, { passive: true });

    window.addEventListener('pointercancel', () => {
      if (activePointerId !== null || voicePresetLongPressPointerDown) {
        endPointerTracking();
      }
    }, { passive: true });

    if (audioPanelScrollEl) {
      audioPanelScrollEl.addEventListener('scroll', () => {
        if (holdTimer) {
          clearHoldTimer();
          activePointerId = null;
        }
      }, { passive: true });
    }

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Capture-phase guard guarantees normal dropdown never opens after hold-and-press
    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < voicePresetSuppressClickUntil) {
        longPressFired = false;
        voicePresetSuppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function attachAudioCloseLongPress(btnEl) {
    if (!btnEl || btnEl._audioCloseLongPressBound) return;
    btnEl._audioCloseLongPressBound = true;

    let holdTimer = null;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;
    let suppressClickUntil = 0;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const endTracking = () => {
      clearHold();
      activePointerId = null;
      if (longPressFired) {
        suppressClickUntil = Date.now() + 450;
      }
    };

    btnEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearHold();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      longPressFired = false;
      suppressClickUntil = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        suppressClickUntil = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        closePopover();
        closeVoicePresetContextMenu();
        if (APP.inspector && typeof APP.inspector.open === 'function') {
          APP.inspector.open();
        }
      }, VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > VOICE_PRESET_MOVE_CANCEL_PX) {
        clearHold();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('pointerup', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endTracking();
    }, { passive: true });

    btnEl.addEventListener('pointercancel', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endTracking();
    }, { passive: true });

    btnEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && holdTimer) {
        clearHold();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < suppressClickUntil) {
        longPressFired = false;
        suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function toggleAccordion(btnEl, collapseEl) {
    if (!btnEl || !collapseEl) return;
    const nextOpen = !collapseEl.classList.contains('open');
    btnEl.classList.toggle('open', nextOpen);
    btnEl.setAttribute('aria-expanded', String(nextOpen));
    collapseEl.classList.toggle('open', nextOpen);
  }

  // Reliable iOS touch + desktop mouse double-tap detector on both <input type="range"> and .section-label
  function attachDoubleTapReset(sliderEl, headEl, onReset) {
    let lastTapTs = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let downX = 0;
    let downY = 0;
    let downTs = 0;
    let ignoreNextInputUntil = 0;

    const triggerReset = () => {
      if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
      ignoreNextInputUntil = Date.now() + 180;
      onReset();
      requestAnimationFrame(() => onReset());
      setTimeout(() => onReset(), 40);
    };

    const bindTarget = (el) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
        downX = e.clientX;
        downY = e.clientY;
        downTs = Date.now();
      }, { passive: true });

      el.addEventListener('pointerup', (e) => {
        if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
        const now = Date.now();
        const moveDist = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (moveDist > 14 || (now - downTs) > 260) {
          lastTapTs = 0;
          return;
        }
        const tapDist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
        if (lastTapTs > 0 && (now - lastTapTs) <= 340 && tapDist <= 36) {
          lastTapTs = 0;
          triggerReset();
        } else {
          lastTapTs = now;
          lastTapX = e.clientX;
          lastTapY = e.clientY;
        }
      }, { passive: true });
    };

    bindTarget(sliderEl);
    bindTarget(headEl);
    return () => Date.now() < ignoreNextInputUntil;
  }

  function createAudioSliderBlock(opts) {
    const {
      idPrefix, labelText, min, max, step, valText, minLabel, maxLabel, onInput, onChange, onReset
    } = opts;

    const block = document.createElement('div');
    block.className = 'audio-slider-block';
    block.id = `${idPrefix}SliderBlock`;

    const head = document.createElement('div');
    head.className = 'section-label';
    head.title = 'Double-tap to reset';
    const lbl = document.createElement('span');
    lbl.textContent = `${labelText}:`;
    const strong = document.createElement('strong');
    strong.className = 'section-label-val';
    strong.id = `${idPrefix}Val`;
    strong.textContent = valText;
    head.appendChild(lbl);
    head.appendChild(strong);

    const card = document.createElement('div');
    card.className = 'audio-slider-card';

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'mono-range';
    input.id = `${idPrefix}Slider`;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.setAttribute('aria-label', labelText);

    const minSpan = document.createElement('span');
    minSpan.className = 'slider-bound slider-bound-min';
    minSpan.textContent = minLabel !== undefined ? minLabel : String(min);
    const maxSpan = document.createElement('span');
    maxSpan.className = 'slider-bound slider-bound-max';
    maxSpan.textContent = maxLabel !== undefined ? maxLabel : String(max);

    const isResetLocked = attachDoubleTapReset(input, head, onReset);
    input.addEventListener('input', () => {
      if (isResetLocked()) return;
      onInput(parseFloat(input.value));
    });
    if (typeof onChange === 'function') {
      input.addEventListener('change', () => {
        if (isResetLocked()) return;
        onChange(parseFloat(input.value));
      });
    }

    card.appendChild(minSpan);
    card.appendChild(input);
    card.appendChild(maxSpan);
    block.appendChild(head);
    block.appendChild(card);
    return { block, input, strong, minSpan, maxSpan };
  }

  function readAudioFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read audio file'));
      reader.readAsDataURL(file);
    });
  }

  function renderVoiceSamplesList() {
    if (!ttsSamplesListEl) return;
    const samples = Array.isArray(state.voiceDraft.samples) ? state.voiceDraft.samples : [];
    ttsSamplesListEl.innerHTML = '';

    if (customSampleBadgeEl) {
      customSampleBadgeEl.textContent = samples.length > 0 ? `${samples.length}/${MAX_VOICE_SAMPLES}` : 'None';
    }

    samples.forEach((smp) => {
      const row = document.createElement('div');
      row.className = 'audio-sample-row';
      const kb = smp.size > 0 ? ` (${Math.max(1, Math.round(smp.size / 1024))} KB)` : '';
      const nameEl = document.createElement('span');
      nameEl.className = 'audio-sample-name';
      nameEl.textContent = `${smp.name || 'sample.mp3'}${kb}`;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'audio-sample-rm';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', 'Remove sample');
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        state.voiceDraft.samples = (state.voiceDraft.samples || []).filter((x) => x.id !== smp.id);
        syncAudioPanelUI();
        persistSettings();
      });

      row.appendChild(nameEl);
      row.appendChild(rmBtn);
      ttsSamplesListEl.appendChild(row);
    });
  }

  async function handleVoiceSamplesPicked(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!Array.isArray(state.voiceDraft.samples)) state.voiceDraft.samples = [];
    const files = Array.from(fileList);
    let added = 0;

    for (let i = 0; i < files.length; i++) {
      if (state.voiceDraft.samples.length >= MAX_VOICE_SAMPLES) {
        showToast(`Maximum ${MAX_VOICE_SAMPLES} samples allowed`);
        break;
      }
      const f = files[i];
      if (!f) continue;
      if (f.size > MAX_VOICE_SAMPLE_BYTES) {
        showToast(`${f.name}: exceeds 6 MB limit`);
        continue;
      }
      const mime = (f.type || '').toLowerCase();
      const okAudio = mime.startsWith('audio/') || /\.(?:mp3|wav|m4a|ogg|aac)$/i.test(f.name || '');
      if (!okAudio) {
        showToast(`${f.name}: select an MP3 or WAV file`);
        continue;
      }
      try {
        const dataUrl = await readAudioFileAsDataUrl(f);
        if (!/^data:audio\//i.test(dataUrl)) {
          showToast(`${f.name}: invalid audio format`);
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
        showToast(`Failed to read ${f.name}`);
      }
    }

    if (added > 0) {
      stopTtsOnManualVoiceChange('manual_voice_change');
      syncAudioPanelUI();
      persistSettings();
      showToast(`Loaded samples: ${state.voiceDraft.samples.length}`);
    }
  }

  function syncScriptActionButtons() {
    const caps = getTtsProfile(state.ttsId).caps;
    const isMicLocked = state.micState !== 'idle';
    const supported = Boolean(caps.sampleTranscript);
    const hasText = Boolean(ttsSampleTranscriptInput && ttsSampleTranscriptInput.value.length > 0);

    if (ttsScriptClearBtn) {
      const dis = !supported || isMicLocked || !hasText;
      ttsScriptClearBtn.disabled = dis;
      if (dis) ttsScriptClearBtn.setAttribute('aria-disabled', 'true');
      else ttsScriptClearBtn.removeAttribute('aria-disabled');
    }
    if (ttsScriptPasteBtn) {
      const dis = !supported || isMicLocked;
      ttsScriptPasteBtn.disabled = dis;
      if (dis) ttsScriptPasteBtn.setAttribute('aria-disabled', 'true');
      else ttsScriptPasteBtn.removeAttribute('aria-disabled');
    }
  }

  function cancelVoiceDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const saved = state.voicePresets && state.voicePresets[state.activeVoicePreset];
    if (!saved) return;
    const prevTtsId = state.ttsId;
    const prevDraft = state.voiceDraft;
    const nextTtsId = inferPresetTtsId(saved, state.ttsId);
    if (!saved.ttsId && nextTtsId) {
      saved.ttsId = nextTtsId;
    }
    const nextDraft = normalizeVoicePreset(Object.assign({}, saved, { ttsId: nextTtsId }), saved);
    nextDraft.ttsId = nextTtsId;
    const synthesisChanged = hasVoiceSynthesisDiverged(prevDraft, prevTtsId, nextDraft, nextTtsId);
    if (synthesisChanged) {
      stopTtsOnManualVoiceChange('manual_voice_change');
    }
    state.ttsId = nextTtsId;
    state.voiceDraft = nextDraft;
    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    if (!synthesisChanged) {
      APP.tts.applyLiveSpeed();
      scheduleLiveDspRepatch(true);
    }
    persistSettings(true);
    showToast('Changes canceled');
  }

  function saveVoiceDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const normalized = captureLiveVoiceDraft();
    state.voiceDraft = normalized;
    state.voicePresets[state.activeVoicePreset] = normalizeVoicePreset(normalized, normalized);
    syncAudioPanelUI();
    persistSettings(true);

    const label = normalized.name || state.activeVoicePreset;
    showToast(`Saved: ${label}`);
  }

  function syncAudioDirtyBar() {
    const saved = state.voicePresets && state.voicePresets[state.activeVoicePreset];
    const dirty = isVoiceDraftDirty(state.voiceDraft, saved, state.ttsId);
    setFabClusterExpanded(audioPanelFabCluster, dirty);

    if (dirty && !wasAudioDraftDirty) {
      triggerFabMainRecoil(audioPanelCloseBtn, audioPanel);
    }
    wasAudioDraftDirty = dirty;
  }

  function ensureUnifiedAudioPanelFields() {
    if (audioPanelBuilt || !audioPanel) return;
    audioPanelBuilt = true;
    injectAudioPanelExtraStyles();

    audioPanelCloseBtn = document.getElementById('audioPanelCloseBtn');
    if (audioPanelCloseBtn) {
      attachAudioCloseLongPress(audioPanelCloseBtn);
      audioPanelCloseBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        setBottomPanel(null);
      });
    }
    audioFabCancelBtn = document.getElementById('audioFabCancelBtn');
    if (audioFabCancelBtn) {
      audioFabCancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelVoiceDraftChanges();
      });
    }
    audioFabDoneBtn = document.getElementById('audioFabDoneBtn');
    if (audioFabDoneBtn) {
      audioFabDoneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        saveVoiceDraftChanges();
      });
    }
    voicePresetSelectBtn = document.getElementById('voicePresetSelectBtn');
    voicePresetSelectLabel = document.getElementById('voicePresetSelectLabel');
    presetSettingsAccordionBtn = document.getElementById('presetSettingsAccordionBtn');
    presetSettingsCollapse = document.getElementById('presetSettingsCollapse');
    audioBaseCardEl = document.getElementById('audioBaseCard');
    advancedSettingsAccordionEl = document.getElementById('advancedSettingsAccordion');
    advancedSettingsAccordionBtn = document.getElementById('advancedSettingsAccordionBtn');
    advancedSettingsCollapse = document.getElementById('advancedSettingsCollapse');
    audioVoiceRowEl = document.getElementById('audioVoiceRow');
    voiceSelectBtnEl = document.getElementById('voiceSelectBtn');
    audioProviderFieldsEl = document.getElementById('audioProviderFields');
    audioSlidersContainerEl = document.getElementById('audioSlidersContainer');
    tagPackAccordionEl = document.getElementById('tagPackAccordion');
    tagPackAccordionBtn = document.getElementById('tagPackAccordionBtn');
    tagPackAccordionCollapse = document.getElementById('tagPackAccordionCollapse');
    tagPackEnabledToggleBtn = document.getElementById('tagPackEnabledToggle');
    tagPackEnabledValEl = document.getElementById('tagPackEnabledVal');
    tagPackControlsWrapEl = document.getElementById('tagPackControlsWrap');
    tagPackFishOverrideSectionEl = document.getElementById('tagPackFishOverrideSection');
    tagPackFishOverrideToggleBtn = document.getElementById('tagPackFishOverrideToggle');
    tagPackFishOverrideToggleValEl = document.getElementById('tagPackFishOverrideToggleVal');
    tagPackFishOverrideRowEl = document.getElementById('tagPackFishOverrideRow');
    tagPackFishOverrideBtnEl = document.getElementById('tagPackFishOverrideBtn');
    tagPackFishOverridePreviewEl = document.getElementById('tagPackFishOverridePreview');
    tagPackDynamicsSectionEl = document.getElementById('tagPackDynamicsSection');
    tagPackReactivityRowEl = document.getElementById('tagPackReactivityRow');
    tagPackReactivityBtnEl = document.getElementById('tagPackReactivityBtn');
    tagPackReactivityLabelEl = document.getElementById('tagPackReactivityLabel');
    tagPackTransitionRowEl = document.getElementById('tagPackTransitionRow');
    tagPackTransitionBtnEl = document.getElementById('tagPackTransitionBtn');
    tagPackTransitionLabelEl = document.getElementById('tagPackTransitionLabel');
    tagPackFxRateRowEl = document.getElementById('tagPackFxRateRow');
    tagPackFxRateBtnEl = document.getElementById('tagPackFxRateBtn');
    tagPackFxRateLabelEl = document.getElementById('tagPackFxRateLabel');
    tagPackStageEls = Object.create(null);
    (TAG_PACK_STAGES || []).forEach((st) => {
      tagPackStageEls[st.id] = {
        section: document.getElementById(`tagPackStageSection-${st.id}`),
        onlyRow: document.getElementById(`tagPackOnlyRow-${st.id}`),
        onlyToggle: document.getElementById(`tagPackOnlyToggle-${st.id}`),
        onlyVal: document.getElementById(`tagPackOnlyVal-${st.id}`),
        fieldWrap: document.getElementById(`tagPackStageFieldWrap-${st.id}`),
        preview: document.getElementById(`tagPackStagePreview-${st.id}`)
      };
    });
    tagPackGeminiSectionEl = document.getElementById('tagPackGeminiSection');
    tagPackTtsSystemPromptRowEl = document.getElementById('tagPackTtsSystemPromptRow');
    tagPackTtsSystemPromptBtnEl = document.getElementById('tagPackTtsSystemPromptBtn');
    tagPackTtsSystemPromptPreviewEl = document.getElementById('tagPackTtsSystemPromptPreview');
    tagPackVoiceDirectionRowEl = document.getElementById('tagPackVoiceDirectionRow');
    tagPackVoiceDirectionBtnEl = document.getElementById('tagPackVoiceDirectionBtn');
    tagPackVoiceDirectionPreviewEl = document.getElementById('tagPackVoiceDirectionPreview');
    dspAccordionBtn = document.getElementById('dspAccordionBtn');
    dspAccordionCollapse = document.getElementById('dspAccordionCollapse');
    dspAccordionBody = document.getElementById('dspAccordionBody');

    attachVoicePresetLongPress(voicePresetSelectBtn);

    if (presetSettingsAccordionBtn && presetSettingsCollapse) {
      presetSettingsAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(presetSettingsAccordionBtn, presetSettingsCollapse);
      });
    }

    if (advancedSettingsAccordionBtn && advancedSettingsCollapse) {
      advancedSettingsAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(advancedSettingsAccordionBtn, advancedSettingsCollapse);
      });
    }

    // Dynamic Tag Pack sub-accordion: Enabled switch + Dynamics + 5 Stage cards (Use these tags only + 3-line modal preview)
    if (tagPackAccordionBtn && tagPackAccordionCollapse) {
      tagPackAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(tagPackAccordionBtn, tagPackAccordionCollapse);
      });
    }

    if (tagPackEnabledToggleBtn) {
      tagPackEnabledToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || tagPackEnabledToggleBtn.disabled) return;
        const nextOn = !(state.voiceDraft.tagPackEnabled !== false);
        state.voiceDraft.tagPackEnabled = nextOn;
        const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
        if (nextOn && nextTp.fishOverrideEnabled) {
          nextTp.fishOverrideEnabled = false;
        }
        state.voiceDraft.tagPack = normalizeTagPack(nextTp);
        syncAudioPanelUI();
        persistSettings();
      });
    }

    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || tagPackFishOverrideToggleBtn.disabled) return;
        const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
        const nextOn = !Boolean(nextTp.fishOverrideEnabled);
        nextTp.fishOverrideEnabled = nextOn;
        if (nextOn) {
          state.voiceDraft.tagPackEnabled = false;
        }
        state.voiceDraft.tagPack = normalizeTagPack(nextTp);
        syncAudioPanelUI();
        persistSettings();
      });
    }

    if (tagPackFishOverrideRowEl) {
      tagPackFishOverrideRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackFishOverrideBtn')) return;
        if (tagPackFishOverrideBtnEl && tagPackFishOverrideBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackFishOverrideEditor();
      });
    }

    if (tagPackFishOverrideBtnEl) {
      tagPackFishOverrideBtnEl.addEventListener('click', (e) => {
        if (tagPackFishOverrideBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackFishOverrideEditor();
      });
    }

    if (tagPackTtsSystemPromptRowEl) {
      tagPackTtsSystemPromptRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackTtsSystemPromptBtn')) return;
        if (tagPackTtsSystemPromptBtnEl && tagPackTtsSystemPromptBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackTtsSystemPromptEditor();
      });
    }

    if (tagPackTtsSystemPromptBtnEl) {
      tagPackTtsSystemPromptBtnEl.addEventListener('click', (e) => {
        if (tagPackTtsSystemPromptBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackTtsSystemPromptEditor();
      });
    }

    if (tagPackVoiceDirectionRowEl) {
      tagPackVoiceDirectionRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackVoiceDirectionBtn')) return;
        if (tagPackVoiceDirectionBtnEl && tagPackVoiceDirectionBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackVoiceDirectionEditor();
      });
    }

    if (tagPackVoiceDirectionBtnEl) {
      tagPackVoiceDirectionBtnEl.addEventListener('click', (e) => {
        if (tagPackVoiceDirectionBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackVoiceDirectionEditor();
      });
    }

    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (!els) return;

      if (els.onlyToggle) {
        els.onlyToggle.addEventListener('click', () => {
          if (state.micState !== 'idle' || els.onlyToggle.disabled) return;
          const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
          const curStage = nextTp.stages[st.id];
          if (!curStage || parseStageTagsInput(curStage.tags).mode !== 'custom') return;
          curStage.only = !Boolean(curStage.only);
          state.voiceDraft.tagPack = normalizeTagPack(nextTp);
          syncAudioPanelUI();
          persistSettings();
        });
      }

      if (els.fieldWrap) {
        els.fieldWrap.addEventListener('click', (e) => {
          if (e.target === els.preview) return;
          e.preventDefault();
          e.stopPropagation();
          openTagPackStageEditor(st.id);
        });
      }

      if (els.preview) {
        let stDownX = 0;
        let stDownY = 0;
        let stScrollTop = 0;
        let stMoved = false;

        els.preview.addEventListener('pointerdown', (e) => {
          stDownX = e.clientX;
          stDownY = e.clientY;
          stScrollTop = els.preview.scrollTop;
          stMoved = false;
        }, { passive: true });

        els.preview.addEventListener('pointermove', (e) => {
          if (
            Math.hypot(e.clientX - stDownX, e.clientY - stDownY) > 8 ||
            Math.abs(els.preview.scrollTop - stScrollTop) > 2
          ) {
            stMoved = true;
          }
        }, { passive: true });

        els.preview.addEventListener('focus', () => {
          try { els.preview.blur(); } catch (_) {}
        });

        els.preview.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (stMoved) {
            stMoved = false;
            return;
          }
          openTagPackStageEditor(st.id);
        });
      }
    });

    // Touch-safe double-tap reset on Speed (autosaves to active preset) & Pitch (draft only)
    const speedHead = document.querySelector('#audioSpeedSection .section-label');
    if (speedSlider) {
      speedSlider._isResetLocked = attachDoubleTapReset(speedSlider, speedHead, () => {
        state.voiceDraft.speed = 1.00;
        if (state.voicePresets[state.activeVoicePreset]) {
          state.voicePresets[state.activeVoicePreset].speed = 1.00;
        }
        syncAudioPanelUI();
        APP.tts.applyLiveSpeed();
        persistSettings(true);
      });
    }

    const pitchHead = document.querySelector('#pitchSliderBlock .section-label');
    if (pitchSlider) {
      pitchSlider._isResetLocked = attachDoubleTapReset(pitchSlider, pitchHead, () => {
        state.voiceDraft.pitch = 1.00;
        syncAudioPanelUI();
        persistSettings();
        scheduleLiveDspRepatch(true);
      });
    }

    // Dynamic provider fields inside #audioProviderFields: Voice ID, Custom Sample nested accordion, Seed
    if (audioProviderFieldsEl) {
      // 1. Voice ID row
      ttsVoiceIdRow = document.createElement('div');
      ttsVoiceIdRow.className = 'audio-field-row';
      ttsVoiceIdRow.id = 'ttsVoiceIdRow';
      ttsVoiceIdRow.innerHTML = '<label class="audio-field-label" for="ttsVoiceIdInput">Voice ID</label>';
      ttsVoiceIdInput = document.createElement('input');
      ttsVoiceIdInput.type = 'text';
      ttsVoiceIdInput.id = 'ttsVoiceIdInput';
      ttsVoiceIdInput.className = 'audio-input';
      ttsVoiceIdInput.placeholder = 'Reference ID';
      ttsVoiceIdInput.autocomplete = 'off';
      ttsVoiceIdInput.spellcheck = false;
      ttsVoiceIdInput.addEventListener('input', () => {
        const nextVal = ttsVoiceIdInput.value.trim();
        if (nextVal !== state.voiceDraft.voiceId) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.voiceId = nextVal;
        syncAudioDirtyBar();
        persistSettings();
      });
      ttsVoiceIdRow.appendChild(ttsVoiceIdInput);

      // 2. Nested Custom Sample Accordion
      customSampleAccordionEl = document.createElement('div');
      customSampleAccordionEl.className = 'audio-nested-accordion';
      customSampleAccordionEl.id = 'customSampleAccordion';

      customSampleAccordionBtn = document.createElement('button');
      customSampleAccordionBtn.type = 'button';
      customSampleAccordionBtn.id = 'customSampleAccordionBtn';
      customSampleAccordionBtn.className = 'audio-nested-trigger';
      customSampleAccordionBtn.setAttribute('aria-expanded', 'false');
      customSampleAccordionBtn.setAttribute('aria-controls', 'customSampleCollapse');
      customSampleAccordionBtn.innerHTML = `
        <span class="audio-nested-title-wrap">
          <span>Custom Sample</span>
          <span class="audio-nested-hint" id="customSampleBadge">None</span>
        </span>
        <svg class="chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>
      `;
      customSampleBadgeEl = customSampleAccordionBtn.querySelector('#customSampleBadge');

      customSampleCollapseEl = document.createElement('div');
      customSampleCollapseEl.className = 'audio-nested-collapse';
      customSampleCollapseEl.id = 'customSampleCollapse';

      const customSampleInner = document.createElement('div');
      customSampleInner.className = 'audio-nested-inner';

      const customSampleBody = document.createElement('div');
      customSampleBody.className = 'audio-nested-body';
      customSampleBody.id = 'customSampleBody';

      const samplesRow = document.createElement('div');
      samplesRow.className = 'audio-field-row';
      samplesRow.innerHTML = '<span class="audio-field-label">Audio Files</span>';

      ttsSamplesAddBtn = document.createElement('button');
      ttsSamplesAddBtn.type = 'button';
      ttsSamplesAddBtn.id = 'ttsSamplesAddBtn';
      ttsSamplesAddBtn.className = 'audio-file-btn';
      ttsSamplesAddBtn.textContent = '+ Add Sample';
      ttsSamplesAddBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || ttsSamplesAddBtn.disabled) return;
        ttsSamplesFileInput.value = '';
        ttsSamplesFileInput.click();
      });

      ttsSamplesFileInput = document.createElement('input');
      ttsSamplesFileInput.type = 'file';
      ttsSamplesFileInput.id = 'ttsSamplesFileInput';
      ttsSamplesFileInput.accept = 'audio/mpeg,audio/mp3,audio/wav,.mp3,.wav';
      ttsSamplesFileInput.multiple = true;
      ttsSamplesFileInput.style.display = 'none';
      ttsSamplesFileInput.addEventListener('change', () => {
        if (ttsSamplesFileInput.files && ttsSamplesFileInput.files.length > 0) {
          handleVoiceSamplesPicked(ttsSamplesFileInput.files);
        }
        ttsSamplesFileInput.value = '';
      });

      samplesRow.appendChild(ttsSamplesAddBtn);
      samplesRow.appendChild(ttsSamplesFileInput);

      ttsSamplesListEl = document.createElement('div');
      ttsSamplesListEl.className = 'audio-samples-list';
      ttsSamplesListEl.id = 'ttsSamplesList';

      const overrideNote = document.createElement('div');
      overrideNote.className = 'audio-override-note';
      overrideNote.textContent = 'Loaded samples override Voice ID.';

      ttsTranscriptWrap = document.createElement('div');
      ttsTranscriptWrap.className = 'audio-field-stack';
      ttsTranscriptWrap.id = 'ttsTranscriptWrap';
      ttsTranscriptWrap.innerHTML = '<label class="audio-field-label" for="ttsSampleTranscriptInput">Script</label>';

      const scriptRow = document.createElement('div');
      scriptRow.className = 'audio-script-row';

      ttsSampleTranscriptInput = document.createElement('textarea');
      ttsSampleTranscriptInput.id = 'ttsSampleTranscriptInput';
      ttsSampleTranscriptInput.className = 'audio-textarea';
      ttsSampleTranscriptInput.rows = 3;
      ttsSampleTranscriptInput.placeholder = 'Sample transcript (optional)...';
      ttsSampleTranscriptInput.addEventListener('input', () => {
        if (ttsSampleTranscriptInput.value !== state.voiceDraft.sampleTranscript) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.sampleTranscript = ttsSampleTranscriptInput.value;
        syncScriptActionButtons();
        syncAudioDirtyBar();
        persistSettings();
      });

      const scriptActions = document.createElement('div');
      scriptActions.className = 'audio-script-actions';

      ttsScriptClearBtn = document.createElement('button');
      ttsScriptClearBtn.type = 'button';
      ttsScriptClearBtn.id = 'ttsScriptClearBtn';
      ttsScriptClearBtn.className = 'audio-script-icon-btn';
      ttsScriptClearBtn.setAttribute('aria-label', 'Clear script');
      ttsScriptClearBtn.title = 'Clear';
      ttsScriptClearBtn.innerHTML = CLEAR_X_ICON;
      ttsScriptClearBtn.addEventListener('pointerdown', (e) => {
        if (state.micState !== 'idle' || ttsScriptClearBtn.disabled) return;
        e.preventDefault();
      });
      ttsScriptClearBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || ttsScriptClearBtn.disabled) return;
        if (state.voiceDraft.sampleTranscript) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        ttsSampleTranscriptInput.value = '';
        state.voiceDraft.sampleTranscript = '';
        syncScriptActionButtons();
        syncAudioDirtyBar();
        persistSettings();
      });

      ttsScriptPasteBtn = document.createElement('button');
      ttsScriptPasteBtn.type = 'button';
      ttsScriptPasteBtn.id = 'ttsScriptPasteBtn';
      ttsScriptPasteBtn.className = 'audio-script-icon-btn';
      ttsScriptPasteBtn.setAttribute('aria-label', 'Paste script');
      ttsScriptPasteBtn.title = 'Paste';
      ttsScriptPasteBtn.innerHTML = ICONS.paste;
      ttsScriptPasteBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle' || ttsScriptPasteBtn.disabled) return;
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          showToast('Clipboard access unavailable');
          return;
        }
        try {
          const clipText = await navigator.clipboard.readText();
          if (!clipText) {
            showToast('Clipboard is empty');
            return;
          }
          const nextVal = String(clipText).slice(0, 10000);
          if (nextVal !== state.voiceDraft.sampleTranscript) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          ttsSampleTranscriptInput.value = nextVal;
          state.voiceDraft.sampleTranscript = nextVal;
          syncScriptActionButtons();
          syncAudioDirtyBar();
          persistSettings();
          showToast('Script pasted');
        } catch (_) {
          showToast('Clipboard access denied');
        }
      });

      scriptActions.appendChild(ttsScriptClearBtn);
      scriptActions.appendChild(ttsScriptPasteBtn);
      scriptRow.appendChild(ttsSampleTranscriptInput);
      scriptRow.appendChild(scriptActions);
      ttsTranscriptWrap.appendChild(scriptRow);

      customSampleBody.appendChild(samplesRow);
      customSampleBody.appendChild(ttsSamplesListEl);
      customSampleBody.appendChild(overrideNote);
      customSampleBody.appendChild(ttsTranscriptWrap);

      customSampleInner.appendChild(customSampleBody);
      customSampleCollapseEl.appendChild(customSampleInner);
      customSampleAccordionEl.appendChild(customSampleAccordionBtn);
      customSampleAccordionEl.appendChild(customSampleCollapseEl);

      customSampleAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(customSampleAccordionBtn, customSampleCollapseEl);
      });

      // 3. Seed row (standalone 1st-level gray plaque matching TTS/Voice style, no light-gray pill under digits)
      ttsSeedRow = document.createElement('div');
      ttsSeedRow.className = 'audio-field-row audio-row-card';
      ttsSeedRow.id = 'ttsSeedRow';
      ttsSeedRow.innerHTML = '<label class="audio-field-label" for="ttsSeedInput">Seed</label>';
      ttsSeedInput = document.createElement('input');
      ttsSeedInput.type = 'text';
      ttsSeedInput.id = 'ttsSeedInput';
      ttsSeedInput.className = 'audio-input is-bare';
      ttsSeedInput.setAttribute('inputmode', 'numeric');
      ttsSeedInput.placeholder = 'Random';
      ttsSeedInput.autocomplete = 'off';
      ttsSeedInput.addEventListener('input', () => {
        const digits = ttsSeedInput.value.replace(/[^\d]/g, '').slice(0, 10);
        if (ttsSeedInput.value !== digits) ttsSeedInput.value = digits;
        const nextSeed = normalizeTtsSeed(digits);
        if (nextSeed !== state.voiceDraft.seed) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.seed = nextSeed;
        syncAudioDirtyBar();
        persistSettings();
      });
      ttsSeedRow.appendChild(ttsSeedInput);

      // Voice ID belongs in the first gray card alongside TTS / Voice
      if (audioBaseCardEl) {
        audioBaseCardEl.appendChild(ttsVoiceIdRow);
      } else {
        audioProviderFieldsEl.appendChild(ttsVoiceIdRow);
      }
      // Seed sits directly below sampling sliders inside Advanced, followed by Custom Sample
      audioProviderFieldsEl.appendChild(ttsSeedRow);
      audioProviderFieldsEl.appendChild(customSampleAccordionEl);
    }

    // Dynamic sampling sliders inside #audioSlidersContainer (after Pitch)
    if (audioSlidersContainerEl) {
      /* ARCHIVED: Server speed slider
      const serverSpeedCtrl = createAudioSliderBlock({
        idPrefix: 'ttsServerSpeed', labelText: 'Server speed',
        min: 0.70, max: 1.30, step: 0.05, valText: '1.00x', minLabel: '0.70x', maxLabel: '1.30x',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.serverSpeed = clampTtsServerSpeed(val, state.ttsId);
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          state.voiceDraft.serverSpeed = getTtsProfile(state.ttsId).defaults.serverSpeed;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      */

      const tempCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTemp', labelText: 'Temperature',
        min: 0.00, max: 2.00, step: 0.05, valText: '1.00', minLabel: '0.00', maxLabel: '2.00',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTemp = clampTtsTemperature(val, state.ttsId);
          if (nextTemp !== state.voiceDraft.temperature) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.temperature = nextTemp;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTemp = getTtsProfile(state.ttsId).defaults.temperature;
          if (defTemp !== state.voiceDraft.temperature) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.temperature = defTemp;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTempBlock = tempCtrl.block;
      ttsTempSlider = tempCtrl.input;
      ttsTempVal = tempCtrl.strong;
      ttsTempMinEl = tempCtrl.minSpan;
      ttsTempMaxEl = tempCtrl.maxSpan;

      const topPCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTopP', labelText: 'Top P',
        min: 0.01, max: 1.00, step: 0.01, valText: '0.95', minLabel: '0.01', maxLabel: '1.00',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTopP = clampTtsTopP(val, state.ttsId);
          if (nextTopP !== state.voiceDraft.topP) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topP = nextTopP;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTopP = getTtsProfile(state.ttsId).defaults.topP;
          if (defTopP !== state.voiceDraft.topP) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topP = defTopP;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTopPBlock = topPCtrl.block;
      ttsTopPSlider = topPCtrl.input;
      ttsTopPVal = topPCtrl.strong;

      const topKCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTopK', labelText: 'Top K',
        min: 1, max: 100, step: 1, valText: '40', minLabel: '1', maxLabel: '100',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTopK = clampTtsTopK(val, state.ttsId);
          if (nextTopK !== state.voiceDraft.topK) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topK = nextTopK;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTopK = getTtsProfile(state.ttsId).defaults.topK;
          if (defTopK !== state.voiceDraft.topK) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topK = defTopK;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTopKBlock = topKCtrl.block;
      ttsTopKSlider = topKCtrl.input;
      ttsTopKVal = topKCtrl.strong;

      audioSlidersContainerEl.appendChild(ttsTempBlock);
      audioSlidersContainerEl.appendChild(ttsTopPBlock);
      audioSlidersContainerEl.appendChild(ttsTopKBlock);
    }

    // Studio Preamp sub-accordion (Enabled switch + 4 vibe presets + 3 macro sliders with 2% precision)
    if (dspAccordionBtn && dspAccordionCollapse && dspAccordionBody) {
      dspAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(dspAccordionBtn, dspAccordionCollapse);
      });

      dspEnabledRowEl = document.createElement('div');
      dspEnabledRowEl.className = 'audio-field-row audio-row-card';
      dspEnabledRowEl.id = 'dspEnabledRow';
      dspEnabledRowEl.innerHTML = '<span class="audio-field-label">Enabled</span>';

      dspFilterToggleBtn = document.createElement('button');
      dspFilterToggleBtn.type = 'button';
      dspFilterToggleBtn.id = 'dspFilterToggleBtn';
      dspFilterToggleBtn.className = 'audio-switch-btn';
      dspFilterToggleBtn.setAttribute('role', 'switch');
      dspFilterToggleBtn.setAttribute('aria-checked', 'false');
      dspFilterToggleBtn.setAttribute('aria-label', 'Studio Preamp Enabled');
      dspFilterToggleBtn.innerHTML = `
        <span class="audio-switch-val" id="dspFilterStateText">Off</span>
        <span class="audio-toggle-btn" aria-hidden="true"></span>
      `;
      dspFilterStateTextEl = dspFilterToggleBtn.querySelector('#dspFilterStateText');

      dspFilterToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || dspFilterToggleBtn.disabled) return;
        state.voiceDraft.dspFilter = !Boolean(state.voiceDraft.dspFilter);
        syncAudioPanelUI();
        persistSettings();
        scheduleLiveDspRepatch(true);
      });

      dspEnabledRowEl.appendChild(dspFilterToggleBtn);

      const syncDraftDspPresetMatch = () => {
        state.voiceDraft.dspPreset = matchDspPresetId(
          state.voiceDraft.dspWeight,
          state.voiceDraft.dspPresence,
          state.voiceDraft.dspSpace,
          Boolean(state.voiceDraft.dspComms)
        );
      };

      dspPresetsSectionEl = document.createElement('div');
      dspPresetsSectionEl.className = 'dsp-presets-section';
      dspPresetsSectionEl.id = 'dspPresetsSection';
      const presetsHead = document.createElement('div');
      presetsHead.className = 'section-label';
      presetsHead.textContent = 'Vibe Presets';
      const presetsGrid = document.createElement('div');
      presetsGrid.className = 'dsp-presets-grid';
      presetsGrid.id = 'dspPresetsGrid';
      dspPresetBtns = Object.create(null);

      (DSP_PRESETS || []).forEach((preset) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dsp-preset-btn';
        btn.id = `dspPresetBtn-${preset.id}`;
        btn.dataset.dspPreset = preset.id;
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = preset.label;
        btn.addEventListener('click', () => {
          if (state.micState !== 'idle' || btn.disabled) return;
          state.voiceDraft.dspWeight = preset.weight;
          state.voiceDraft.dspPresence = preset.presence;
          state.voiceDraft.dspSpace = preset.space;
          state.voiceDraft.dspComms = Boolean(preset.comms);
          state.voiceDraft.dspPreset = preset.id;
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        });
        dspPresetBtns[preset.id] = btn;
        presetsGrid.appendChild(btn);
      });
      dspPresetsSectionEl.appendChild(presetsHead);
      dspPresetsSectionEl.appendChild(presetsGrid);

      const weightCtrl = createAudioSliderBlock({
        idPrefix: 'dspWeight', labelText: 'Weight / Sub',
        min: 0, max: 100, step: 2, valText: '56%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspWeight = clampDspMacroPercent(val, 56);
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(false);
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspWeight = 0;
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspWeightBlock = weightCtrl.block;
      dspWeightSlider = weightCtrl.input;
      dspWeightVal = weightCtrl.strong;

      const presenceCtrl = createAudioSliderBlock({
        idPrefix: 'dspPresence', labelText: 'Presence / Upfront',
        min: 0, max: 100, step: 2, valText: '54%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspPresence = clampDspMacroPercent(val, 54);
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(false);
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspPresence = 0;
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspPresenceBlock = presenceCtrl.block;
      dspPresenceSlider = presenceCtrl.input;
      dspPresenceVal = presenceCtrl.strong;

      const spaceCtrl = createAudioSliderBlock({
        idPrefix: 'dspSpace', labelText: 'Space / Air',
        min: 0, max: 100, step: 2, valText: '0%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspSpace = clampDspMacroPercent(val, 0);
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(false);
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspSpace = 0;
          syncDraftDspPresetMatch();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspSpaceBlock = spaceCtrl.block;
      dspSpaceSlider = spaceCtrl.input;
      dspSpaceVal = spaceCtrl.strong;

      dspAccordionBody.innerHTML = '';
      dspAccordionBody.appendChild(dspEnabledRowEl);
      dspAccordionBody.appendChild(dspPresetsSectionEl);
      dspAccordionBody.appendChild(dspWeightBlock);
      dspAccordionBody.appendChild(dspPresenceBlock);
      dspAccordionBody.appendChild(dspSpaceBlock);
    }

  }

  function syncTtsSamplingSlidersDisabledState() {
    ensureUnifiedAudioPanelFields();
    const caps = getTtsProfile(state.ttsId).caps;
    const isMicLocked = state.micState !== 'idle';

    setRowVisibilityAndLock(audioVoiceRowEl, [voiceSelectBtnEl], Boolean(caps.voice), isMicLocked);
    setRowVisibilityAndLock(ttsVoiceIdRow, [ttsVoiceIdInput], Boolean(caps.voiceId), isMicLocked);
    setRowVisibilityAndLock(customSampleAccordionEl, [ttsSamplesAddBtn], Boolean(caps.samples), isMicLocked);
    setRowVisibilityAndLock(ttsTranscriptWrap, [ttsSampleTranscriptInput], Boolean(caps.sampleTranscript), isMicLocked);
    syncScriptActionButtons();
    setRowVisibilityAndLock(ttsSeedRow, [ttsSeedInput], Boolean(caps.seed), isMicLocked);
    setRowVisibilityAndLock(ttsTempBlock, [ttsTempSlider], Boolean(caps.temperature), isMicLocked);
    setRowVisibilityAndLock(ttsTopPBlock, [ttsTopPSlider], Boolean(caps.topP), isMicLocked);
    setRowVisibilityAndLock(ttsTopKBlock, [ttsTopKSlider], Boolean(caps.topK), isMicLocked);

    const hasAdvancedFields = Boolean(caps.seed || caps.samples);
    if (audioSlidersContainerEl) audioSlidersContainerEl.classList.remove('tts-hidden');
    if (audioProviderFieldsEl) audioProviderFieldsEl.classList.toggle('tts-hidden', !hasAdvancedFields);
    if (advancedSettingsAccordionEl) advancedSettingsAccordionEl.classList.remove('tts-hidden');

    const tagMode = getTtsTagMode(state.ttsId);
    const supportsTagPack = tagMode !== 'none';
    const isGeminiTag = tagMode === 'gemini';
    const isFishTag = tagMode === 'fish';
    const supportsArcStages = isFishTag || tagMode === 'eleven';
    const showArcStages = supportsArcStages || isGeminiTag;
    const supportsReactivity = supportsArcStages || tagMode === 'mistral';
    const supportsTransition = supportsArcStages;
    const tpOn = Boolean(state.voiceDraft && state.voiceDraft.tagPackEnabled !== false);
    const tp = normalizeTagPack(state.voiceDraft && state.voiceDraft.tagPack);
    const fishPromptedOn = Boolean(isFishTag && tp.fishOverrideEnabled);
    const tpInteractive = supportsTagPack && tpOn && !isMicLocked;
    const fishToggleInteractive = isFishTag && !isMicLocked;
    const fishOverrideFieldInteractive = fishToggleInteractive && fishPromptedOn;
    const arcMuted = isGeminiTag || (tpOn && fishPromptedOn);
    const arcInteractive = tpInteractive && !isGeminiTag && !fishPromptedOn;
    const dirInteractive = tpInteractive && isGeminiTag;

    if (tagPackAccordionEl) {
      tagPackAccordionEl.classList.toggle('tts-hidden', !supportsTagPack);
    }
    if (tagPackEnabledToggleBtn) {
      const disToggle = !supportsTagPack || isMicLocked;
      tagPackEnabledToggleBtn.disabled = disToggle;
      if (disToggle) tagPackEnabledToggleBtn.setAttribute('aria-disabled', 'true');
      else tagPackEnabledToggleBtn.removeAttribute('aria-disabled');
    }
    if (tagPackControlsWrapEl) {
      tagPackControlsWrapEl.classList.toggle('is-disabled', !tpInteractive);
    }

    if (tagPackFishOverrideSectionEl) {
      tagPackFishOverrideSectionEl.classList.toggle('tts-hidden', !isFishTag);
    }
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.disabled = !fishToggleInteractive;
      if (!fishToggleInteractive) tagPackFishOverrideToggleBtn.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideToggleBtn.removeAttribute('aria-disabled');
    }
    if (tagPackFishOverrideRowEl) {
      tagPackFishOverrideRowEl.classList.toggle('is-disabled', !fishOverrideFieldInteractive);
    }
    if (tagPackFishOverrideBtnEl) {
      tagPackFishOverrideBtnEl.disabled = !fishOverrideFieldInteractive;
      if (!fishOverrideFieldInteractive) tagPackFishOverrideBtnEl.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideBtnEl.removeAttribute('aria-disabled');
    }

    if (tagPackDynamicsSectionEl) {
      tagPackDynamicsSectionEl.classList.toggle('is-muted', arcMuted);
    }
    setRowVisibilityAndLock(tagPackReactivityRowEl, [tagPackReactivityBtnEl], supportsReactivity || isGeminiTag, !arcInteractive || !supportsReactivity);
    setRowVisibilityAndLock(tagPackTransitionRowEl, [tagPackTransitionBtnEl], supportsTransition || isGeminiTag, !arcInteractive || !supportsTransition);
    setRowVisibilityAndLock(tagPackFxRateRowEl, [tagPackFxRateBtnEl], supportsTagPack, !arcInteractive);
    [tagPackReactivityRowEl, tagPackTransitionRowEl, tagPackFxRateRowEl].forEach((row) => {
      if (row) row.classList.remove('is-disabled');
    });

    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (!els) return;
      const stageData = tp.stages[st.id] || { tags: '', only: false };
      const parsedStage = parseStageTagsInput(stageData.tags);
      const hasCustom = parsedStage.mode === 'custom';
      const fxMuted = !arcMuted && st.id === 'fx' && tp.fxRate === 'off';
      const stageMuted = arcMuted || fxMuted;
      const stageInteractive = arcInteractive && supportsArcStages && !fxMuted;
      const onlyEnabled = stageInteractive && hasCustom;

      if (els.section) {
        els.section.classList.toggle('tts-hidden', !showArcStages);
        els.section.classList.toggle('is-muted', stageMuted);
      }
      if (els.onlyRow) {
        els.onlyRow.classList.toggle('is-disabled', !onlyEnabled);
      }
      if (els.onlyToggle) {
        els.onlyToggle.disabled = !onlyEnabled;
        if (!onlyEnabled) els.onlyToggle.setAttribute('aria-disabled', 'true');
        else els.onlyToggle.removeAttribute('aria-disabled');
      }
      if (els.fieldWrap) {
        els.fieldWrap.classList.toggle('is-disabled', !stageInteractive);
      }
      if (els.preview) {
        els.preview.disabled = !stageInteractive;
        if (!stageInteractive) els.preview.setAttribute('aria-disabled', 'true');
        else els.preview.removeAttribute('aria-disabled');
      }
    });

    if (tagPackGeminiSectionEl) {
      tagPackGeminiSectionEl.classList.toggle('is-disabled', !dirInteractive);
    }
    [tagPackTtsSystemPromptBtnEl, tagPackVoiceDirectionBtnEl].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !dirInteractive;
      if (!dirInteractive) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });

    if (dspFilterToggleBtn) {
      dspFilterToggleBtn.disabled = isMicLocked;
      if (isMicLocked) dspFilterToggleBtn.setAttribute('aria-disabled', 'true');
      else dspFilterToggleBtn.removeAttribute('aria-disabled');
    }

    const dspOn = Boolean(state.voiceDraft && state.voiceDraft.dspFilter);
    const dspCommsOn = Boolean(state.voiceDraft && state.voiceDraft.dspComms);
    const dspDis = !dspOn || isMicLocked;
    const weightDis = dspDis || dspCommsOn;
    if (dspPresetsSectionEl) {
      dspPresetsSectionEl.classList.toggle('is-disabled', dspDis);
    }
    Object.keys(dspPresetBtns).forEach((pid) => {
      const btn = dspPresetBtns[pid];
      if (!btn) return;
      btn.disabled = dspDis;
      if (dspDis) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
    if (dspWeightBlock) dspWeightBlock.classList.toggle('is-disabled', weightDis);
    if (dspWeightSlider) {
      dspWeightSlider.disabled = weightDis;
      if (weightDis) dspWeightSlider.setAttribute('aria-disabled', 'true');
      else dspWeightSlider.removeAttribute('aria-disabled');
    }
    [dspPresenceBlock, dspSpaceBlock].forEach((b) => {
      if (b) b.classList.toggle('is-disabled', dspDis);
    });
    [dspPresenceSlider, dspSpaceSlider].forEach((s) => {
      if (!s) return;
      s.disabled = dspDis;
      if (dspDis) s.setAttribute('aria-disabled', 'true');
      else s.removeAttribute('aria-disabled');
    });
  }

  function syncAudioPanelUI() {
    ensureUnifiedAudioPanelFields();

    const d = state.voiceDraft;
    const prof = getTtsProfile(state.ttsId);
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];

    if (voicePresetSelectLabel) {
      voicePresetSelectLabel.textContent = getPresetDisplayName(state.activeVoicePreset);
    }

    ttsSelectLabel.textContent = ttsObj.name;
    const baseVoiceLabel = APP.tts.resolveVoiceName(state.ttsId, d.voice);
    const hasSampleOverride = Boolean(prof.caps.voice && prof.caps.samples && Array.isArray(d.samples) && d.samples.length > 0);
    voiceSelectLabel.textContent = hasSampleOverride ? `${baseVoiceLabel} · Sample` : baseVoiceLabel;

    /* ARCHIVED: STT & Morph labels
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];
    if (sttSelectLabel) sttSelectLabel.textContent = sttObj.name;
    if (morphSelectLabel) morphSelectLabel.textContent = morphObj.name;
    */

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
    if (ttsTempMinEl) ttsTempMinEl.textContent = prof.ranges.tempMin.toFixed(2);
    if (ttsTempMaxEl) ttsTempMaxEl.textContent = prof.ranges.tempMax.toFixed(2);
    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);
    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);
    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);
    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);
    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);
    if (ttsSeedInput && ttsSeedInput !== document.activeElement) {
      ttsSeedInput.value = d.seed !== null && d.seed !== undefined ? String(d.seed) : '';
    }

    const tpOn = d.tagPackEnabled !== false;
    const tp = normalizeTagPack(d.tagPack);
    if (tagPackEnabledToggleBtn) {
      tagPackEnabledToggleBtn.setAttribute('aria-checked', String(tpOn));
      const pill = tagPackEnabledToggleBtn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', tpOn);
    }
    if (tagPackEnabledValEl) {
      tagPackEnabledValEl.textContent = tpOn ? 'On' : 'Off';
    }
    const foOn = Boolean(tp.fishOverrideEnabled);
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.setAttribute('aria-checked', String(foOn));
      const pill = tagPackFishOverrideToggleBtn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', foOn);
    }
    if (tagPackFishOverrideToggleValEl) {
      tagPackFishOverrideToggleValEl.textContent = foOn ? 'On' : 'Off';
    }
    if (tagPackFishOverridePreviewEl) {
      const foRaw = typeof tp.fishOverride === 'string' ? tp.fishOverride.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackFishOverridePreviewEl.textContent = foRaw || 'None';
      if (tagPackFishOverrideBtnEl) {
        tagPackFishOverrideBtnEl.classList.toggle('is-placeholder', !foRaw);
      }
    }
    if (tagPackReactivityLabelEl) {
      tagPackReactivityLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_REACTIVITY_OPTIONS, tp.reactivity, 'Natural');
    }
    if (tagPackTransitionLabelEl) {
      tagPackTransitionLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_TRANSITION_OPTIONS, tp.transition, 'Balanced');
    }
    if (tagPackFxRateLabelEl) {
      tagPackFxRateLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_FX_RATE_OPTIONS, tp.fxRate, 'Natural');
    }
    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (!els) return;
      const stageData = tp.stages[st.id] || { tags: '', only: false };
      const hasCustom = parseStageTagsInput(stageData.tags).mode === 'custom';
      const onlyOn = hasCustom && Boolean(stageData.only);
      if (els.onlyToggle) {
        els.onlyToggle.setAttribute('aria-checked', String(onlyOn));
        const pill = els.onlyToggle.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', onlyOn);
      }
      if (els.onlyVal) {
        els.onlyVal.textContent = onlyOn ? 'On' : 'Off';
      }
      if (els.preview) {
        const nextVal = stageData.tags ? stageData.tags.replace(/\s*\n+\s*/g, ', ') : '';
        if (els.preview.value !== nextVal) {
          els.preview.value = nextVal;
        }
      }
    });

    if (tagPackTtsSystemPromptPreviewEl) {
      const tspRaw = typeof tp.ttsSystemPrompt === 'string' ? tp.ttsSystemPrompt.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackTtsSystemPromptPreviewEl.textContent = tspRaw || 'None';
      if (tagPackTtsSystemPromptBtnEl) {
        tagPackTtsSystemPromptBtnEl.classList.toggle('is-placeholder', !tspRaw);
      }
    }

    if (tagPackVoiceDirectionPreviewEl) {
      const vdRaw = typeof tp.voiceDirection === 'string' ? tp.voiceDirection.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackVoiceDirectionPreviewEl.textContent = vdRaw || 'None';
      if (tagPackVoiceDirectionBtnEl) {
        tagPackVoiceDirectionBtnEl.classList.toggle('is-placeholder', !vdRaw);
      }
    }

    const dspWeightPct = clampDspMacroPercent(d.dspWeight, 56);
    const dspPresencePct = clampDspMacroPercent(d.dspPresence, 54);
    const dspSpacePct = clampDspMacroPercent(d.dspSpace, 0);
    const dspCommsOn = Boolean(d.dspComms);
    const activeDspPresetId = matchDspPresetId(dspWeightPct, dspPresencePct, dspSpacePct, dspCommsOn);
    if (dspWeightSlider) dspWeightSlider.value = String(dspWeightPct);
    if (dspWeightVal) dspWeightVal.textContent = dspCommsOn ? 'Comms' : `${dspWeightPct}%`;
    if (dspPresenceSlider) dspPresenceSlider.value = String(dspPresencePct);
    if (dspPresenceVal) dspPresenceVal.textContent = `${dspPresencePct}%`;
    if (dspSpaceSlider) dspSpaceSlider.value = String(dspSpacePct);
    if (dspSpaceVal) dspSpaceVal.textContent = `${dspSpacePct}%`;
    Object.keys(dspPresetBtns).forEach((pid) => {
      const btn = dspPresetBtns[pid];
      if (!btn) return;
      const isAct = activeDspPresetId === pid;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-pressed', String(isAct));
    });

    if (dspFilterToggleBtn) {
      const on = Boolean(d.dspFilter);
      dspFilterToggleBtn.setAttribute('aria-checked', String(on));
      if (dspFilterStateTextEl) {
        dspFilterStateTextEl.textContent = on ? 'On' : 'Off';
      }
    }

    syncTtsSamplingSlidersDisabledState();
    syncAudioDirtyBar();

    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
  }

  // Speed autosaves directly into active preset and does NOT trigger dirty state
  speedSlider.addEventListener('input', () => {
    if (speedSlider._isResetLocked && speedSlider._isResetLocked()) return;
    const nextSpeed = parseFloat(speedSlider.value);
    state.voiceDraft.speed = nextSpeed;
    if (state.voicePresets[state.activeVoicePreset]) {
      state.voicePresets[state.activeVoicePreset].speed = nextSpeed;
    }
    syncAudioPanelUI();
    APP.tts.applyLiveSpeed();
    persistSettings();
  });

  speedSlider.addEventListener('change', () => {
    persistSettings(true);
  });

  // Pitch is heard immediately but only saved to preset on Save
  pitchSlider.addEventListener('input', () => {
    if (pitchSlider._isResetLocked && pitchSlider._isResetLocked()) return;
    state.voiceDraft.pitch = parseFloat(pitchSlider.value);
    syncAudioPanelUI();
    persistSettings();
    scheduleLiveDspRepatch(false);
  });

  pitchSlider.addEventListener('change', () => {
    persistSettings();
    scheduleLiveDspRepatch(true);
  });


  /* =========================================================================
     4C. FULL-SCREEN PERSONA SETTINGS PANEL LOGIC
     ========================================================================= */
  let personaPanelBound = false;
  let wasPersonaDraftDirty = false;
  let lastAppliedSpeechMode = null;

  function getPersonaDisplayName(idx) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const p = list[idx];
    return (p && p.name && p.name.trim()) ? p.name.trim() : `Persona ${idx + 1}`;
  }

  function getHistoryAccessLabel(val) {
    const norm = normalizeAiHistoryAccess(val);
    const opts = Array.isArray(AI_HISTORY_ACCESS_OPTIONS) ? AI_HISTORY_ACCESS_OPTIONS : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'off') return 'Never';
    if (norm === 'read') return 'Read only';
    return 'Write and read';
  }

  function syncPersonaDirtyBar() {
    const saved = getActivePersona();
    const dirty = isPersonaDraftDirty(state.personaDraft, saved);
    setFabClusterExpanded(personaPanelFabCluster, dirty);

    if (dirty && !wasPersonaDraftDirty) {
      triggerFabMainRecoil(personaPanelCloseBtn, personaPanel);
    }
    wasPersonaDraftDirty = dirty;
  }

  function getModelDisplayLabel(modelId, epCfg = null) {
    const id = typeof modelId === 'string' ? modelId.trim() : '';
    if (!id) return 'None';
    if (epCfg && APP.chat && typeof APP.chat.getModelsForEndpoint === 'function') {
      const epList = APP.chat.getModelsForEndpoint(epCfg);
      const hitEp = epList.find((m) => m && m.id === id);
      if (hitEp && hitEp.label) return hitEp.label;
    }
    const list = Array.isArray(state.chatModels) ? state.chatModels : [];
    const found = list.find((m) => m && m.id === id);
    if (found && found.label) return found.label;
    if (APP.chat && typeof APP.chat.formatShortModelLabel === 'function') {
      return APP.chat.formatShortModelLabel({ id });
    }
    const tail = id.includes('/') ? id.split('/').pop() : id;
    return tail || id;
  }

  function selectPersonaByIndex(idx, opts = null) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length === 0) return;
    const source = (opts && opts.source) ? String(opts.source) : 'manual';
    const clamped = Math.max(0, Math.min(list.length - 1, Number(idx) || 0));
    if (source === 'manual') {
      stopTtsOnManualVoiceChange('manual_persona_change');
    }
    state.activePersonaIndex = clamped;
    const saved = normalizePersona(list[clamped], list[clamped] && list[clamped].aiHistoryAccess);
    list[clamped] = saved;
    state.personaDraft = normalizePersona(saved, saved.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    // Auto-apply persona endpoint, locked model, and locked reasoning
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(saved, { persist: false });
    }

    // Auto-apply linked voice preset (always restores saved persona binding & resets voiceDraft)
    if (saved.linkedVoice && state.voicePresets && state.voicePresets[saved.linkedVoice]) {
      selectVoicePresetByKey(saved.linkedVoice, { source });
    }

    if (APP.lore && typeof APP.lore.syncActivePersonaLore === 'function') {
      const targetId = saved.id;
      APP.lore.syncActivePersonaLore().then(() => {
        const cur = getActivePersona();
        if (cur && cur.id === targetId) {
          renderPersonaLoreList();
        }
      }).catch(() => {});
    }

    syncPersonaUI();
    persistSettings(true);
  }

  async function renameActivePersona() {
    if (state.micState !== 'idle') return;
    const idx = state.activePersonaIndex;
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (!list[idx]) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const currentName = getPersonaDisplayName(idx);
    const nextName = await APP.modal.openTextEditor({
      title: 'Rename Persona',
      value: currentName,
      placeholder: 'Persona name',
      maxLength: 32,
      allowEmpty: false
    });

    if (nextName === null) return;
    if (!state.personas[idx]) return;

    const trimmed = String(nextName).trim().slice(0, 32);
    if (!trimmed) return;

    state.personas[idx].name = trimmed;
    if (state.activePersonaIndex === idx && state.personaDraft) {
      state.personaDraft.name = trimmed;
    }

    syncPersonaUI();
    persistSettings(true);
    showToast(`Renamed: ${trimmed}`);
  }

  function generateDuplicatePersonaName(baseName) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const existingNames = new Set(list.map((_, i) => getPersonaDisplayName(i).toLowerCase()));
    const cleanBase = String(baseName || 'Persona')
      .trim()
      .replace(/\s+copy(?:\s+\d+)?$/i, '')
      .trim() || 'Persona';

    let suffix = ' Copy';
    let candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
    let n = 2;
    while (existingNames.has(candidate.toLowerCase())) {
      suffix = ` Copy ${n}`;
      candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
      n += 1;
    }
    return candidate;
  }

  function duplicateActivePersona() {
    if (state.micState !== 'idle') return;
    const idx = state.activePersonaIndex;
    const sourceId = (state.personaDraft && state.personaDraft.id) || (state.personas[idx] && state.personas[idx].id) || '';
    const baseName = getPersonaDisplayName(idx);
    const newName = generateDuplicatePersonaName(baseName);
    const newId = typeof generatePersonaId === 'function' ? generatePersonaId() : ('p-' + Date.now().toString(36));
    const cloned = normalizePersona(
      Object.assign({}, state.personaDraft, { id: newId, name: newName }),
      getPersonaAiHistoryAccess()
    );
    state.personas.push(cloned);
    state.activePersonaIndex = state.personas.length - 1;
    state.personaDraft = normalizePersona(cloned, cloned.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    if (sourceId && APP.lore && typeof APP.lore.loadTree === 'function' && typeof APP.lore.saveTree === 'function') {
      APP.lore.loadTree(sourceId).then((srcTree) => {
        if (srcTree && Array.isArray(srcTree.nodes) && srcTree.nodes.length > 0) {
          return APP.lore.saveTree(cloned.id, { nodes: JSON.parse(JSON.stringify(srcTree.nodes)) });
        }
        return APP.lore.syncActivePersonaLore();
      }).then(() => {
        renderPersonaLoreList();
      }).catch(() => {});
    }

    syncPersonaUI();
    persistSettings(true);
    showToast(`Duplicated: ${newName}`);
  }

  function requestDeleteActivePersona() {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length <= 1) return;

    const targetIdx = state.activePersonaIndex;
    if (!list[targetIdx]) return;
    const removedId = list[targetIdx].id || '';
    const displayName = getPersonaDisplayName(targetIdx);

    openConfirmDialog({
      title: `Delete "${displayName}"?`,
      subtitle: 'This persona and its lore graph will be permanently removed.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        if (!Array.isArray(state.personas) || state.personas.length <= 1 || !state.personas[targetIdx]) return;
        state.personas.splice(targetIdx, 1);
        if (removedId && APP.lore && typeof APP.lore.deleteTree === 'function') {
          APP.lore.deleteTree(removedId);
        }
        const nextIdx = Math.min(Math.max(0, targetIdx), state.personas.length - 1);
        selectPersonaByIndex(nextIdx);
        showToast(`Deleted: ${displayName}`);
      }
    });
  }

  const PERSONA_MODE_SKINS = {
    roleplay: {
      instructionsLabel: 'System instructions',
      instructionsPlaceholder: 'System instructions...',
      instructionsModalTitle: 'System Instructions',
      knowledgeTrigger: 'Knowledge / Lore',
      staticLoreLabel: 'Static Core Lore (always in context)',
      staticLorePlaceholder: 'Optional always-on lore...',
      nodesLabel: 'Indexed Nodes',
      samplesTrigger: 'Speech Samples / Behaviour Matrix',
      scenarioLabel: 'Scenario',
      scenarioPlaceholder: 'Setting or session context...',
      firstMesLabel: 'First Message / Greeting',
      firstMesPlaceholder: 'Opening message on new chat...',
      mesExampleLabel: 'Dialogue Examples',
      mesExamplePlaceholder: 'Few-shot speech / output examples...',
      postHistoryLabel: 'Post-History Instructions',
      postHistoryPlaceholder: 'Ephemeral tail reminder before Tag Pack...'
    },
    workspace: {
      instructionsLabel: 'Core Mandate',
      instructionsPlaceholder: 'Role, decision criteria, scope & constraints...',
      instructionsModalTitle: 'Core Mandate',
      knowledgeTrigger: 'Knowledge Graph',
      staticLoreLabel: 'Core Reference (always in context)',
      staticLorePlaceholder: 'Always-on core invariants & specs...',
      nodesLabel: 'Graph Nodes',
      samplesTrigger: 'Protocols & Output Calibration',
      scenarioLabel: 'Operating Context',
      scenarioPlaceholder: 'Project context or environment...',
      firstMesLabel: 'Session Starters',
      firstMesPlaceholder: 'Opening prompt on new session...',
      mesExampleLabel: 'Reference Output Formats',
      mesExamplePlaceholder: 'Few-shot output examples (tickets, reviews, pitches)...',
      postHistoryLabel: 'Output Linter',
      postHistoryPlaceholder: 'Pre-reply compliance & formatting check...'
    }
  };

  function getActivePersonaSkin() {
    const mode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
    return PERSONA_MODE_SKINS[mode] || PERSONA_MODE_SKINS.roleplay;
  }

  function getModeLabel(val) {
    const norm = normalizePersonaMode(val);
    const opts = Array.isArray(PERSONA_MODES) ? PERSONA_MODES : [];
    const found = opts.find((o) => o.id === norm);
    return found ? found.label : (norm === 'workspace' ? 'Workspace' : 'Roleplay');
  }

  function getTtsSpeechModeLabel(val) {
    const norm = normalizeTtsSpeechMode(val);
    const opts = Array.isArray(TTS_SPEECH_MODES) ? TTS_SPEECH_MODES : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'dialogue_only') return 'Dialogue only';
    if (norm === 'summary_only') return 'Summary only';
    return 'All text';
  }

  function getActivePersonaId() {
    if (state.personaDraft && typeof state.personaDraft.id === 'string' && state.personaDraft.id.trim()) {
      return state.personaDraft.id.trim();
    }
    const active = getActivePersona();
    return active && typeof active.id === 'string' ? active.id.trim() : '';
  }

  function getActiveLoreTreeSync() {
    const pid = getActivePersonaId();
    if (!pid) return { version: 1, personaId: '', updatedAt: 0, nodes: [] };
    if (APP.lore && typeof APP.lore.getCachedTree === 'function') {
      const cached = APP.lore.getCachedTree(pid);
      if (cached) return cached;
    }
    if (state.activeLoreTree && state.activeLoreTree.personaId === pid) {
      return state.activeLoreTree;
    }
    return { version: 1, personaId: pid, updatedAt: 0, nodes: [] };
  }

  function findLoreNodeInActiveTree(nodeId) {
    const tree = getActiveLoreTreeSync();
    if (!tree || !Array.isArray(tree.nodes)) return null;
    return tree.nodes.find((n) => n && n.id === nodeId) || null;
  }

  async function openPersonaInstructionsEditor() {
    if (state.micState !== 'idle') return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const skin = getActivePersonaSkin();
    const currentVal = (state.personaDraft && typeof state.personaDraft.instructions === 'string')
      ? state.personaDraft.instructions
      : '';

    const nextVal = await APP.modal.openTextEditor({
      title: skin.instructionsModalTitle,
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: skin.instructionsPlaceholder,
      trim: false,
      allowEmpty: true
    });

    if (nextVal === null) return;
    state.personaDraft.instructions = String(nextVal);
    syncPersonaUI();
    persistSettings();
  }

  async function openPersonaFieldEditor(fieldKey, getTitle, getPlaceholder, opts = null) {
    if (state.micState !== 'idle') return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const o = opts && typeof opts === 'object' ? opts : {};
    const isUserBio = fieldKey === '__userBio__';
    const currentVal = isUserBio
      ? ((state.userProfile && typeof state.userProfile.bio === 'string') ? state.userProfile.bio : '')
      : ((state.personaDraft && typeof state.personaDraft[fieldKey] === 'string') ? state.personaDraft[fieldKey] : '');

    const nextVal = await APP.modal.openTextEditor({
      title: typeof getTitle === 'function' ? getTitle() : String(getTitle || 'Edit'),
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: typeof getPlaceholder === 'function' ? getPlaceholder() : String(getPlaceholder || ''),
      maxLength: o.maxLength || undefined,
      trim: Boolean(o.trim),
      allowEmpty: true
    });

    if (nextVal === null) return;
    if (isUserBio) {
      state.userProfile = normalizeUserProfile({
        name: (state.userProfile && state.userProfile.name) || '',
        bio: String(nextVal)
      });
      syncPersonaUI();
      persistSettings(true);
      return;
    }

    state.personaDraft[fieldKey] = String(nextVal);
    syncPersonaUI();
    persistSettings();
  }

  function bindPreviewModalField(wrapEl, taEl, onActivate) {
    if (wrapEl) {
      wrapEl.addEventListener('click', (e) => {
        if (e.target === taEl) return;
        e.preventDefault();
        e.stopPropagation();
        onActivate();
      });
    }
    if (taEl) {
      let downX = 0;
      let downY = 0;
      let downScroll = 0;
      let moved = false;
      taEl.addEventListener('pointerdown', (e) => {
        downX = e.clientX;
        downY = e.clientY;
        downScroll = taEl.scrollTop;
        moved = false;
      }, { passive: true });
      taEl.addEventListener('pointermove', (e) => {
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8 || Math.abs(taEl.scrollTop - downScroll) > 2) {
          moved = true;
        }
      }, { passive: true });
      taEl.addEventListener('focus', () => {
        try { taEl.blur(); } catch (_) {}
      });
      taEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (moved) {
          moved = false;
          return;
        }
        onActivate();
      });
    }
  }

  let personaCardBusy = false;

  async function handlePersonaCardFilePicked(file) {
    if (!file || state.micState !== 'idle' || personaCardBusy) return;
    if (!APP.lore || typeof APP.lore.parseImportFile !== 'function') {
      showToast('Card importer unavailable');
      return;
    }

    personaCardBusy = true;
    const importBtn = document.getElementById('personaCardImportBtn');
    const prevSpanText = importBtn && importBtn.querySelector('span') ? importBtn.querySelector('span').textContent : '';
    if (importBtn) {
      importBtn.disabled = true;
      const sp = importBtn.querySelector('span');
      if (sp) sp.textContent = 'Importing…';
    }

    try {
      const pid = getActivePersonaId();
      const curMode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
      const res = await APP.lore.parseImportFile(file, {
        charName: (state.personaDraft && (state.personaDraft.nickname || state.personaDraft.name)) || '',
        mode: curMode
      });

      if (res.kind === 'card' && res.personaPatch) {
        const idx = state.activePersonaIndex;
        const base = state.personaDraft || getActivePersona() || normalizePersona(null);
        const mergedRaw = Object.assign({}, base, res.personaPatch, {
          id: pid || base.id,
          linkedVoice: base.linkedVoice || '',
          aiHistoryAccess: getPersonaAiHistoryAccess()
        });
        if (!res.personaPatch.avatar && base.avatar) mergedRaw.avatar = base.avatar;
        if (!res.personaPatch.pillBg && base.pillBg) mergedRaw.pillBg = base.pillBg;

        const normalized = normalizePersona(mergedRaw, mergedRaw.aiHistoryAccess);
        state.personas[idx] = normalized;
        state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess);
        state.aiHistoryAccess = getPersonaAiHistoryAccess();

        const nodes = Array.isArray(res.nodes) ? res.nodes : [];
        if (nodes.length > 0) {
          await APP.lore.saveTree(normalized.id, { nodes });
        } else {
          await APP.lore.deleteTree(normalized.id);
        }

        syncPersonaUI();
        persistSettings(true);

        // If active chat is empty, render starter greeting right away
        const activeChat = core.getActiveChat ? core.getActiveChat() : null;
        if (activeChat && Array.isArray(activeChat.messages) && activeChat.messages.length === 0 && APP.feed && typeof APP.feed.render === 'function') {
          if (activeChat.meta && activeChat.meta.greetingCleared) {
            delete activeChat.meta.greetingCleared;
          }
          APP.feed.render(false);
        }

        const parts = [`Imported ${normalized.name || 'Card'}`];
        if (nodes.length > 0) parts.push(`${nodes.length} nodes`);
        if (res.stats && res.stats.splitApplied) parts.push('auto-split');
        if (res.stats && res.stats.greetingCount > 1) parts.push(`${res.stats.greetingCount} greetings`);
        showToast(parts.join(' · '));
      } else {
        const newNodes = Array.isArray(res.nodes) ? res.nodes : [];
        if (newNodes.length === 0) {
          showToast('No lore entries found in file');
          return;
        }
        const existingTree = await APP.lore.loadTree(pid);
        const combined = (existingTree && Array.isArray(existingTree.nodes) ? existingTree.nodes : []).concat(newNodes);
        await APP.lore.saveTree(pid, { nodes: combined });
        renderPersonaLoreList();
        showToast(`Added ${newNodes.length} ${newNodes.length === 1 ? 'node' : 'nodes'}`);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : 'Import failed');
    } finally {
      personaCardBusy = false;
      if (importBtn) {
        importBtn.disabled = false;
        const sp = importBtn.querySelector('span');
        if (sp && prevSpanText) sp.textContent = prevSpanText;
      }
    }
  }

  async function exportActivePersonaV2Json() {
    if (state.micState !== 'idle') return;
    if (!APP.lore || typeof APP.lore.exportPersonaAsV2Json !== 'function') return;

    const pid = getActivePersonaId();
    const tree = typeof APP.lore.loadTree === 'function' ? await APP.lore.loadTree(pid) : getActiveLoreTreeSync();
    const v2 = APP.lore.exportPersonaAsV2Json(state.personaDraft, tree);
    if (!v2) return;

    const jsonStr = JSON.stringify(v2, null, 2);
    const slug = (typeof APP.lore.slugifyId === 'function'
      ? APP.lore.slugifyId(state.personaDraft && state.personaDraft.name, 'persona')
      : 'persona');
    const filename = `${slug}-card-v2.json`;
    const blob = new Blob([jsonStr], { type: 'application/json' });

    const ua = navigator.userAgent || '';
    const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isMobileTouch && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const fileObj = new File([blob], filename, { type: 'application/json' });
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [fileObj] })) {
          await navigator.share({ files: [fileObj], title: filename });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 4000);
    showToast(`Exported ${filename}`);
  }

  async function addManualLoreNode() {
    if (state.micState !== 'idle' || !APP.lore || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const title = await APP.modal.openTextEditor({
      title: 'New Node Title',
      value: '',
      placeholder: 'Entity, rule, or topic title...',
      maxLength: 100,
      allowEmpty: false
    });
    if (title === null || !String(title).trim()) return;

    const keysRaw = await APP.modal.openTextEditor({
      title: 'Trigger Keys (comma-separated)',
      value: String(title).trim(),
      placeholder: 'keyword1, keyword2 (leave blank for constant/manual)',
      maxLength: 300,
      allowEmpty: true
    });
    if (keysRaw === null) return;

    const content = await APP.modal.openTextEditor({
      title: `Content: ${String(title).trim()}`,
      fieldType: 'instructions',
      multiline: true,
      value: '',
      placeholder: 'Verbatim facts, rules, or lore details...',
      trim: true,
      allowEmpty: false
    });
    if (content === null || !String(content).trim()) return;

    const tree = await APP.lore.loadTree(pid);
    const nodes = (tree && Array.isArray(tree.nodes) ? tree.nodes.slice() : []);
    const newNode = APP.lore.normalizeNode({
      title: String(title).trim(),
      keys: String(keysRaw || ''),
      content: String(content).trim()
    }, nodes.length);
    nodes.push(newNode);
    await APP.lore.saveTree(pid, { nodes });
    renderPersonaLoreList();
    showToast(`Added node: ${newNode.title}`);
  }

  async function handleAiIndexRawText() {
    if (state.micState !== 'idle' || personaCardBusy || !APP.lore || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const rawInput = await APP.modal.openTextEditor({
      title: 'AI Index Raw Text',
      fieldType: 'instructions',
      multiline: true,
      value: '',
      placeholder: 'Paste raw notes, lore, or documentation to index verbatim by block IDs...',
      trim: true,
      allowEmpty: false
    });
    if (rawInput === null || !String(rawInput).trim()) return;

    personaCardBusy = true;
    const btn = document.getElementById('personaLoreAiCompileBtn');
    const sp = btn ? btn.querySelector('span') : null;
    const prevLbl = sp ? sp.textContent : '';
    if (btn) btn.disabled = true;
    if (sp) sp.textContent = 'Indexing…';

    try {
      const compiledNodes = await APP.lore.compileRawTextToLore(String(rawInput).trim(), state.personaDraft);
      const existing = await APP.lore.loadTree(pid);
      const merged = (existing && Array.isArray(existing.nodes) ? existing.nodes : []).concat(compiledNodes);
      await APP.lore.saveTree(pid, { nodes: merged });
      renderPersonaLoreList();
      showToast(`Indexed ${compiledNodes.length} ${compiledNodes.length === 1 ? 'node' : 'nodes'}`);
    } catch (err) {
      showToast(err && err.message ? err.message : 'AI indexing failed');
    } finally {
      personaCardBusy = false;
      if (btn) btn.disabled = false;
      if (sp && prevLbl) sp.textContent = prevLbl;
    }
  }

  async function handleSanitizePersonaCard() {
    if (state.micState !== 'idle' || personaCardBusy || !APP.lore) return;
    const curInstr = state.personaDraft && typeof state.personaDraft.instructions === 'string'
      ? state.personaDraft.instructions.trim()
      : '';
    if (!curInstr) {
      showToast('System instructions are empty');
      return;
    }

    const hasApi = Boolean(
      (state.apiKeys && state.apiKeys.openrouter && state.apiKeys.openrouter.trim()) ||
      (state.provider === 'custom' && state.apiKeys && state.apiKeys.customUrl && state.apiKeys.customUrl.trim())
    );

    openConfirmDialog({
      title: 'Clean Card?',
      subtitle: hasApi
        ? 'Remove wiki metadata and death spoilers from instructions using a fast model?'
        : 'Remove wiki metadata lines offline (set API key for full spoiler cleanup)?',
      cancelLabel: 'Cancel',
      confirmLabel: 'Clean',
      danger: false,
      onConfirm: async () => {
        if (personaCardBusy) return;
        personaCardBusy = true;
        const btn = document.getElementById('personaCardSanitizeBtn');
        const sp = btn ? btn.querySelector('span') : null;
        const prevLbl = sp ? sp.textContent : '';
        if (btn) btn.disabled = true;
        if (sp) sp.textContent = 'Cleaning…';
        try {
          const res = await APP.lore.sanitizePersonaCard(state.personaDraft, { useLlm: hasApi });
          if (res && typeof res.instructions === 'string') {
            state.personaDraft.instructions = res.instructions;
            syncPersonaUI();
            persistSettings();
            showToast(res.removedSummary || 'Card cleaned');
          }
        } catch (err) {
          showToast(err && err.message ? err.message : 'Card cleanup failed');
        } finally {
          personaCardBusy = false;
          if (btn) btn.disabled = false;
          if (sp && prevLbl) sp.textContent = prevLbl;
        }
      }
    });
  }

  function handleClearLoreTree() {
    if (state.micState !== 'idle' || !APP.lore) return;
    const pid = getActivePersonaId();
    const tree = getActiveLoreTreeSync();
    if (!pid || !tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) {
      showToast('Tree is already empty');
      return;
    }
    const count = tree.nodes.length;
    openConfirmDialog({
      title: `Clear ${count} ${count === 1 ? 'node' : 'nodes'}?`,
      subtitle: 'All dynamic lore nodes for this persona will be deleted.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Clear',
      danger: true,
      onConfirm: async () => {
        await APP.lore.deleteTree(pid);
        renderPersonaLoreList();
        showToast('Lore tree cleared');
      }
    });
  }

  async function handleLoreNodeMenuAction(nodeId, action) {
    if (state.micState !== 'idle' || !APP.lore || !nodeId) return;
    const pid = getActivePersonaId();
    if (!pid) return;
    const tree = await APP.lore.loadTree(pid);
    if (!tree || !Array.isArray(tree.nodes)) return;
    const idx = tree.nodes.findIndex((n) => n && n.id === nodeId);
    if (idx === -1) return;
    const node = tree.nodes[idx];

    if (action === 'toggle-enabled') {
      node.enabled = node.enabled === false;
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-constant') {
      node.constant = !node.constant;
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-hidden') {
      node.hidden = !node.hidden;
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-selective') {
      if (!node.selective && (!Array.isArray(node.secondaryKeys) || node.secondaryKeys.length === 0)) {
        if (APP.modal && typeof APP.modal.openTextEditor === 'function') {
          const secVal = await APP.modal.openTextEditor({
            title: 'Secondary Keys (for Selective)',
            value: '',
            placeholder: 'secondary1, secondary2',
            maxLength: 300,
            allowEmpty: false
          });
          if (secVal === null || !String(secVal).trim()) return;
          node.secondaryKeys = String(secVal).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
          node.selective = node.secondaryKeys.length > 0;
        }
      } else {
        node.selective = !node.selective;
      }
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'cycle-logic') {
      const order = ['and_any', 'and_all', 'not_any', 'not_all'];
      const curI = order.indexOf(node.selectiveLogic);
      node.selectiveLogic = order[(curI + 1) % order.length];
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      showToast(`Selective logic: ${node.selectiveLogic.toUpperCase().replace('_', ' ')}`);
      return;
    }
    if (action === 'toggle-regex') {
      node.useRegex = !node.useRegex;
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    if (action === 'edit-content') {
      const next = await APP.modal.openTextEditor({
        title: node.title || 'Node Content',
        fieldType: 'instructions',
        multiline: true,
        value: node.content || '',
        placeholder: 'Node content...',
        trim: true,
        allowEmpty: false
      });
      if (next === null) return;
      node.content = String(next).trim();
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-title') {
      const next = await APP.modal.openTextEditor({
        title: 'Node Title',
        value: node.title || '',
        placeholder: 'Title...',
        maxLength: 100,
        allowEmpty: false
      });
      if (next === null || !String(next).trim()) return;
      node.title = String(next).trim();
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-keys') {
      const next = await APP.modal.openTextEditor({
        title: 'Trigger Keys',
        value: (node.keys || []).join(', '),
        placeholder: 'key1, key2, key3',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.keys = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-sec-keys') {
      const next = await APP.modal.openTextEditor({
        title: 'Secondary Keys',
        value: (node.secondaryKeys || []).join(', '),
        placeholder: 'secondary1, secondary2',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.secondaryKeys = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      node.selective = node.secondaryKeys.length > 0 ? Boolean(node.selective || true) : false;
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-links') {
      const otherIds = tree.nodes.filter((n) => n && n.id !== node.id).map((n) => n.id).slice(0, 12).join(', ');
      const next = await APP.modal.openTextEditor({
        title: 'Linked Node IDs (1-hop)',
        value: (node.links || []).join(', '),
        placeholder: otherIds ? `e.g. ${otherIds}` : 'node_id_1, node_id_2',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.links = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-summary') {
      const next = await APP.modal.openTextEditor({
        title: 'Node Summary (1 line)',
        value: node.summary || '',
        placeholder: 'Brief 1-line summary for index...',
        maxLength: 180,
        allowEmpty: true
      });
      if (next === null) return;
      node.summary = String(next).trim();
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
    }
  }

  function requestDeleteLoreNode(nodeId) {
    if (state.micState !== 'idle' || !APP.lore || !nodeId) return;
    const pid = getActivePersonaId();
    const node = findLoreNodeInActiveTree(nodeId);
    if (!pid || !node) return;
    openConfirmDialog({
      title: `Delete "${node.title}"?`,
      subtitle: 'This lore node will be removed from the graph.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        const tree = await APP.lore.loadTree(pid);
        if (!tree || !Array.isArray(tree.nodes)) return;
        const nextNodes = tree.nodes.filter((n) => n && n.id !== nodeId);
        await APP.lore.saveTree(pid, { nodes: nextNodes });
        renderPersonaLoreList();
        showToast(`Deleted: ${node.title}`);
      }
    });
  }

  function renderPersonaLoreList() {
    const listEl = document.getElementById('personaLoreNodesList');
    const badgeEl = document.getElementById('personaLoreCountBadge');
    const clearBtn = document.getElementById('personaLoreClearBtn');
    const tree = getActiveLoreTreeSync();
    const nodes = tree && Array.isArray(tree.nodes) ? tree.nodes : [];

    if (badgeEl) {
      badgeEl.textContent = String(nodes.length);
    }
    if (clearBtn) {
      clearBtn.disabled = nodes.length === 0;
    }
    if (!listEl) return;

    listEl.innerHTML = '';
    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lore-node-empty';
      const isWs = normalizePersonaMode(state.personaDraft && state.personaDraft.mode) === 'workspace';
      empty.textContent = isWs
        ? 'No graph nodes yet. Import a doc or tap + Add Node.'
        : 'No lore nodes yet. Import a card/doc or tap + Add Node.';
      listEl.appendChild(empty);
      return;
    }

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const frag = document.createDocumentFragment();

    nodes.forEach((node) => {
      const item = document.createElement('div');
      item.className = `lore-node-item${node.enabled === false ? ' is-disabled' : ''}`;

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'lore-node-main';

      const head = document.createElement('div');
      head.className = 'lore-node-head';

      const titleEl = document.createElement('span');
      titleEl.className = 'lore-node-title';
      const parent = node.parentId ? byId.get(node.parentId) : null;
      titleEl.textContent = parent ? `${parent.title} › ${node.title}` : node.title;
      head.appendChild(titleEl);

      const badges = document.createElement('span');
      badges.className = 'lore-node-badges';
      if (node.constant) {
        badges.innerHTML += '<span class="lore-badge is-const">Const</span>';
      }
      if (node.hidden) {
        badges.innerHTML += '<span class="lore-badge is-hidden">Hidden</span>';
      }
      if (node.selective) {
        badges.innerHTML += '<span class="lore-badge">Sel</span>';
      }
      if (node.useRegex) {
        badges.innerHTML += '<span class="lore-badge">Rx</span>';
      }
      if (node.enabled === false) {
        badges.innerHTML += '<span class="lore-badge">Off</span>';
      }
      if (badges.childElementCount > 0) {
        head.appendChild(badges);
      }
      mainBtn.appendChild(head);

      if (node.summary) {
        const sumEl = document.createElement('div');
        sumEl.className = 'lore-node-summary';
        sumEl.textContent = node.summary;
        mainBtn.appendChild(sumEl);
      }

      const metaParts = [];
      if (Array.isArray(node.keys) && node.keys.length > 0) {
        metaParts.push(`Keys: ${node.keys.slice(0, 5).join(', ')}${node.keys.length > 5 ? '…' : ''}`);
      } else if (node.constant) {
        metaParts.push('Always active in Zone 1');
      }
      if (Array.isArray(node.links) && node.links.length > 0) {
        metaParts.push(`Links: ${node.links.length}`);
      }
      if (metaParts.length > 0) {
        const keysEl = document.createElement('div');
        keysEl.className = 'lore-node-keys';
        keysEl.textContent = metaParts.join(' · ');
        mainBtn.appendChild(keysEl);
      }

      mainBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleLoreNodeMenuAction(node.id, 'edit-content');
      });

      const actionsEl = document.createElement('div');
      actionsEl.className = 'lore-node-actions';

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'lore-node-ico-btn';
      moreBtn.setAttribute('aria-label', 'Node options');
      moreBtn.innerHTML = ICONS.moreDots;
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPopover('loreNodeMenu', moreBtn, { nodeId: node.id });
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'lore-node-ico-btn is-danger';
      delBtn.setAttribute('aria-label', 'Delete node');
      delBtn.innerHTML = ICONS.trash;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        requestDeleteLoreNode(node.id);
      });

      actionsEl.appendChild(moreBtn);
      actionsEl.appendChild(delBtn);
      item.appendChild(mainBtn);
      item.appendChild(actionsEl);
      frag.appendChild(item);
    });

    listEl.appendChild(frag);
  }

  function cancelPersonaDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const saved = getActivePersona();
    if (!saved) return;
    state.personaDraft = normalizePersona(saved, saved.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(saved, { persist: false });
    }
    syncPersonaUI();
    persistSettings(true);
    showToast('Changes canceled');
  }

  function savePersonaDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const idx = state.activePersonaIndex;
    const prevSaved = state.personas && state.personas[idx] ? state.personas[idx] : null;
    const prevEp = getPersonaEndpointConfig(prevSaved);
    const prevLinked = prevSaved && typeof prevSaved.linkedVoice === 'string' ? prevSaved.linkedVoice : '';
    const normalized = normalizePersona(state.personaDraft, getPersonaAiHistoryAccess());
    state.personas[idx] = normalized;
    state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    const nextEp = getPersonaEndpointConfig(normalized);
    const endpointChanged =
      prevEp.cacheKey !== nextEp.cacheKey ||
      prevEp.lockedModel !== nextEp.lockedModel ||
      prevEp.lockedReasoning !== nextEp.lockedReasoning ||
      (nextEp.lockedModel && state.modelId !== nextEp.lockedModel) ||
      (nextEp.lockedReasoning && state.thinking !== nextEp.lockedReasoning);
    if (endpointChanged && APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(normalized, { persist: false });
    }

    if (normalized.linkedVoice && state.voicePresets && state.voicePresets[normalized.linkedVoice]) {
      const linkChanged = prevLinked !== normalized.linkedVoice || state.activeVoicePreset !== normalized.linkedVoice;
      if (linkChanged) {
        selectVoicePresetByKey(normalized.linkedVoice, { source: 'manual' });
      }
    }

    syncPersonaUI();
    persistSettings(true);
    showToast(`Saved: ${getPersonaDisplayName(idx)}`);
  }

  function attachPersonaPresetLongPress(btnEl) {
    if (!btnEl || btnEl._personaPresetLongPressBound) return;
    btnEl._personaPresetLongPressBound = true;

    let holdTimer = null;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;

    const clearHoldTimer = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const endPointerTracking = () => {
      clearHoldTimer();
      activePointerId = null;
      if (voicePresetLongPressPointerDown) {
        voicePresetLongPressPointerDown = false;
        voicePresetCtxIgnoreBackdropUntil = Date.now() + 260;
      }
      if (longPressFired) {
        personaPresetSuppressClickUntil = Date.now() + 450;
      }
    };

    btnEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearHoldTimer();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      longPressFired = false;
      voicePresetLongPressPointerDown = false;
      personaPresetSuppressClickUntil = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        voicePresetLongPressPointerDown = true;
        personaPresetSuppressClickUntil = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        openVoicePresetContextMenu(btnEl, 'persona');
      }, VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > VOICE_PRESET_MOVE_CANCEL_PX) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('pointerup', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointercancel', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && holdTimer) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    if (personaPanelScrollEl) {
      personaPanelScrollEl.addEventListener('scroll', () => {
        if (holdTimer) {
          clearHoldTimer();
          activePointerId = null;
        }
      }, { passive: true });
    }

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < personaPresetSuppressClickUntil) {
        longPressFired = false;
        personaPresetSuppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function ensurePersonaPanelBindings() {
    if (personaPanelBound || !personaPanel) return;
    personaPanelBound = true;

    attachPersonaPresetLongPress(personaSelectBtn);

    [
      ['personaSettingsAccordionBtn', 'personaSettingsCollapse'],
      ['personaKnowledgeAccordionBtn', 'personaKnowledgeCollapse'],
      ['personaSpeechSamplesAccordionBtn', 'personaSpeechSamplesCollapse'],
      ['personaVisualsAccordionBtn', 'personaVisualsCollapse'],
      ['personaModelApiAccordionBtn', 'personaModelApiCollapse']
    ].forEach(([btnId, colId]) => {
      const btnEl = document.getElementById(btnId);
      const colEl = document.getElementById(colId);
      if (btnEl && colEl) {
        btnEl.addEventListener('click', () => {
          if (state.micState !== 'idle') return;
          toggleAccordion(btnEl, colEl);
        });
      }
    });

    if (personaInstructionsFieldWrap) {
      personaInstructionsFieldWrap.addEventListener('click', (e) => {
        if (e.target === personaInstructionsPreviewInput) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaInstructionsEditor();
      });
    }

    if (personaInstructionsPreviewInput) {
      let piDownX = 0;
      let piDownY = 0;
      let piScrollTop = 0;
      let piMoved = false;

      personaInstructionsPreviewInput.addEventListener('pointerdown', (e) => {
        piDownX = e.clientX;
        piDownY = e.clientY;
        piScrollTop = personaInstructionsPreviewInput.scrollTop;
        piMoved = false;
      }, { passive: true });

      personaInstructionsPreviewInput.addEventListener('pointermove', (e) => {
        if (
          Math.hypot(e.clientX - piDownX, e.clientY - piDownY) > 8 ||
          Math.abs(personaInstructionsPreviewInput.scrollTop - piScrollTop) > 2
        ) {
          piMoved = true;
        }
      }, { passive: true });

      personaInstructionsPreviewInput.addEventListener('focus', () => {
        try { personaInstructionsPreviewInput.blur(); } catch (_) {}
      });

      personaInstructionsPreviewInput.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (piMoved) {
          piMoved = false;
          return;
        }
        openPersonaInstructionsEditor();
      });
    }

    if (personaPanelCloseBtn) {
      personaPanelCloseBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        setBottomPanel(null);
      });
    }

    if (personaFabCancelBtn) {
      personaFabCancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelPersonaDraftChanges();
      });
    }

    if (personaFabDoneBtn) {
      personaFabDoneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        savePersonaDraftChanges();
      });
    }

    const bindVisualInput = (inputEl, kind) => {
      if (!inputEl) return;
      inputEl.addEventListener('change', () => {
        const file = inputEl.files && inputEl.files[0];
        inputEl.value = '';
        if (file) {
          handlePersonaVisualFilePicked(file, kind);
        }
      });
    };
    bindVisualInput(personaAvatarFileInput, 'avatar');
    bindVisualInput(personaBgFileInput, 'pillBg');

    // Card / Document Import & V2 JSON Export
    const cardImportBtn = document.getElementById('personaCardImportBtn');
    const cardFileInput = document.getElementById('personaCardFileInput');
    const cardExportBtn = document.getElementById('personaCardExportBtn');
    if (cardImportBtn && cardFileInput) {
      cardImportBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || personaCardBusy) return;
        cardFileInput.value = '';
        cardFileInput.click();
      });
      cardFileInput.addEventListener('change', () => {
        const f = cardFileInput.files && cardFileInput.files[0];
        cardFileInput.value = '';
        if (f) handlePersonaCardFilePicked(f);
      });
    }
    if (cardExportBtn) {
      cardExportBtn.addEventListener('click', () => {
        exportActivePersonaV2Json();
      });
    }

    // Lore & Circuit 2 settings toggles / inputs
    const loreEnabledToggle = document.getElementById('personaLoreEnabledToggle');
    if (loreEnabledToggle) {
      loreEnabledToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.loreEnabled = state.personaDraft.loreEnabled === false;
        syncPersonaUI();
        persistSettings();
      });
    }

    const loreBudgetInput = document.getElementById('personaLoreBudgetInput');
    if (loreBudgetInput) {
      loreBudgetInput.addEventListener('input', () => {
        const digits = loreBudgetInput.value.replace(/[^\d]/g, '').slice(0, 5);
        if (loreBudgetInput.value !== digits) loreBudgetInput.value = digits;
        if (digits) {
          state.personaDraft.loreTokenBudget = clampLoreTokenBudget(Number(digits));
          syncPersonaDirtyBar();
          persistSettings();
        }
      });
      loreBudgetInput.addEventListener('blur', () => {
        const clamped = clampLoreTokenBudget(Number(loreBudgetInput.value));
        state.personaDraft.loreTokenBudget = clamped;
        loreBudgetInput.value = String(clamped);
        syncPersonaDirtyBar();
        persistSettings();
      });
    }

    const loreStickyInput = document.getElementById('personaLoreStickyInput');
    if (loreStickyInput) {
      loreStickyInput.addEventListener('input', () => {
        const digits = loreStickyInput.value.replace(/[^\d]/g, '').slice(0, 2);
        if (loreStickyInput.value !== digits) loreStickyInput.value = digits;
        if (digits !== '') {
          state.personaDraft.loreStickyTurns = clampLoreStickyTurns(Number(digits));
          syncPersonaDirtyBar();
          persistSettings();
        }
      });
      loreStickyInput.addEventListener('blur', () => {
        const clamped = clampLoreStickyTurns(Number(loreStickyInput.value));
        state.personaDraft.loreStickyTurns = clamped;
        loreStickyInput.value = String(clamped);
        syncPersonaDirtyBar();
        persistSettings();
      });
    }

    const loreToolToggle = document.getElementById('personaLoreToolToggle');
    if (loreToolToggle) {
      loreToolToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.loreToolEnabled = !Boolean(state.personaDraft.loreToolEnabled);
        syncPersonaUI();
        persistSettings();
      });
    }

    const lorePrefetchToggle = document.getElementById('personaLorePrefetchToggle');
    if (lorePrefetchToggle) {
      lorePrefetchToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.loreShadowPrefetch = !Boolean(state.personaDraft.loreShadowPrefetch);
        syncPersonaUI();
        persistSettings();
      });
    }

    // Lore & Card action buttons
    const addNodeBtn = document.getElementById('personaLoreAddNodeBtn');
    if (addNodeBtn) addNodeBtn.addEventListener('click', addManualLoreNode);

    const aiCompileBtn = document.getElementById('personaLoreAiCompileBtn');
    if (aiCompileBtn) aiCompileBtn.addEventListener('click', handleAiIndexRawText);

    const sanitizeBtn = document.getElementById('personaCardSanitizeBtn');
    if (sanitizeBtn) sanitizeBtn.addEventListener('click', handleSanitizePersonaCard);

    const clearTreeBtn = document.getElementById('personaLoreClearBtn');
    if (clearTreeBtn) clearTreeBtn.addEventListener('click', handleClearLoreTree);

    // Modal preview fields (Static Core Lore, Scenario, First Message, Dialogue Examples, Post-History, User Bio)
    bindPreviewModalField(
      document.getElementById('personaStaticLoreWrap'),
      document.getElementById('personaStaticLorePreview'),
      () => openPersonaFieldEditor('lore', () => getActivePersonaSkin().staticLoreLabel, () => getActivePersonaSkin().staticLorePlaceholder)
    );
    bindPreviewModalField(
      document.getElementById('personaScenarioWrap'),
      document.getElementById('personaScenarioPreview'),
      () => openPersonaFieldEditor('scenario', () => getActivePersonaSkin().scenarioLabel, () => getActivePersonaSkin().scenarioPlaceholder)
    );
    bindPreviewModalField(
      document.getElementById('personaFirstMesWrap'),
      document.getElementById('personaFirstMesPreview'),
      () => openPersonaFieldEditor('firstMes', () => getActivePersonaSkin().firstMesLabel, () => getActivePersonaSkin().firstMesPlaceholder)
    );
    bindPreviewModalField(
      document.getElementById('personaMesExampleWrap'),
      document.getElementById('personaMesExamplePreview'),
      () => openPersonaFieldEditor('mesExample', () => getActivePersonaSkin().mesExampleLabel, () => getActivePersonaSkin().mesExamplePlaceholder)
    );
    bindPreviewModalField(
      document.getElementById('personaPostHistoryWrap'),
      document.getElementById('personaPostHistoryPreview'),
      () => openPersonaFieldEditor('postHistoryInstructions', () => getActivePersonaSkin().postHistoryLabel, () => getActivePersonaSkin().postHistoryPlaceholder)
    );
    bindPreviewModalField(
      document.getElementById('personaUserBioWrap'),
      document.getElementById('personaUserBioPreview'),
      () => openPersonaFieldEditor('__userBio__', 'User Bio ({{user}})', 'Short user bio (optional)...', { maxLength: 2000, trim: true })
    );

    const userNameInput = document.getElementById('personaUserNameInput');
    if (userNameInput) {
      userNameInput.addEventListener('input', () => {
        const cleanName = userNameInput.value.slice(0, 48);
        state.userProfile = normalizeUserProfile({
          name: cleanName,
          bio: (state.userProfile && state.userProfile.bio) || ''
        });
        persistSettings();
      });
      userNameInput.addEventListener('blur', () => {
        const norm = normalizeUserProfile(state.userProfile);
        state.userProfile = norm;
        if (userNameInput.value !== norm.name) userNameInput.value = norm.name;
        persistSettings(true);
      });
    }

    // Model, API Key and Self-Host bindings
    let customApiKeyFetchTimer = null;
    const customModelToggle = document.getElementById('personaCustomModelToggle');
    const customApiToggle = document.getElementById('personaCustomApiToggle');
    const customApiKeyInput = document.getElementById('personaCustomApiKeyInput');
    const customApiRefreshBtn = document.getElementById('personaCustomApiRefreshBtn');
    const selfHostToggle = document.getElementById('personaSelfHostToggle');
    const selfHostUrlInput = document.getElementById('personaSelfHostUrlInput');
    const selfHostKeyInput = document.getElementById('personaSelfHostKeyInput');
    const selfHostRefreshBtn = document.getElementById('personaSelfHostRefreshBtn');
    const selfHostManualModelInput = document.getElementById('personaSelfHostManualModelInput');

    if (customModelToggle) {
      customModelToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.customModelEnabled = !Boolean(state.personaDraft.customModelEnabled);
        syncPersonaUI();
        persistSettings();
      });
    }

    if (customApiToggle) {
      customApiToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.personaDraft.customModelEnabled) return;
        const nextOn = !Boolean(state.personaDraft.customApiEnabled);
        state.personaDraft.customApiEnabled = nextOn;
        if (nextOn) {
          state.personaDraft.selfHostEnabled = false;
        }
        syncPersonaUI();
        persistSettings();
        if (nextOn && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          const ep = getDraftEndpointConfigForBlock('custom_api');
          if (ep.isOpenRouter || ep.apiKey) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        }
      });
    }

    if (selfHostToggle) {
      selfHostToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.personaDraft.customModelEnabled) return;
        const nextOn = !Boolean(state.personaDraft.selfHostEnabled);
        state.personaDraft.selfHostEnabled = nextOn;
        if (nextOn) {
          state.personaDraft.customApiEnabled = false;
        }
        syncPersonaUI();
        persistSettings();
        if (nextOn && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          const ep = getDraftEndpointConfigForBlock('self_host');
          if (ep.baseUrl) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        }
      });
    }

    if (customApiKeyInput) {
      customApiKeyInput.addEventListener('input', () => {
        state.personaDraft.customApiKey = customApiKeyInput.value.trim().slice(0, 256);
        syncPersonaUI();
        persistSettings();
        clearTimeout(customApiKeyFetchTimer);
        if (state.personaDraft.customApiKey.length >= 12) {
          customApiKeyFetchTimer = setTimeout(() => {
            customApiKeyFetchTimer = null;
            if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
              APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('custom_api'), { showFeedback: false, force: false });
            }
          }, 700);
        }
      });
      customApiKeyInput.addEventListener('blur', () => {
        clearTimeout(customApiKeyFetchTimer);
        customApiKeyFetchTimer = null;
        const ep = getDraftEndpointConfigForBlock('custom_api');
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.apiKey)) {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      });
    }

    if (customApiRefreshBtn) {
      customApiRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || customApiRefreshBtn.disabled) return;
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('custom_api'), { showFeedback: true, force: true });
        }
      });
    }

    if (selfHostUrlInput) {
      selfHostUrlInput.addEventListener('input', () => {
        state.personaDraft.selfHostUrl = normalizeSelfHostUrl(selfHostUrlInput.value);
        syncPersonaDirtyBar();
        persistSettings();
      });
      selfHostUrlInput.addEventListener('blur', () => {
        const clean = normalizeSelfHostUrl(selfHostUrlInput.value);
        state.personaDraft.selfHostUrl = clean;
        if (selfHostUrlInput.value !== clean) selfHostUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
        if (/^https?:\/\//i.test(clean) && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('self_host'), { showFeedback: false, force: false });
        }
      });
    }

    if (selfHostKeyInput) {
      selfHostKeyInput.addEventListener('input', () => {
        state.personaDraft.selfHostApiKey = selfHostKeyInput.value.trim().slice(0, 256);
        syncPersonaDirtyBar();
        persistSettings();
      });
      selfHostKeyInput.addEventListener('blur', () => {
        const ep = getDraftEndpointConfigForBlock('self_host');
        if (/^https?:\/\//i.test(ep.baseUrl) && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      });
    }

    if (selfHostRefreshBtn) {
      selfHostRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || selfHostRefreshBtn.disabled) return;
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('self_host'), { showFeedback: true, force: true });
        }
      });
    }

    if (selfHostManualModelInput) {
      selfHostManualModelInput.addEventListener('input', () => {
        state.personaDraft.selfHostManualModel = selfHostManualModelInput.value.trim().slice(0, 160);
        syncPersonaModelApiUI();
        syncPersonaDirtyBar();
        persistSettings();
      });
    }
  }

  const MAX_PERSONA_VISUAL_BYTES = 12 * 1024 * 1024;
  const MAX_PERSONA_GIF_BYTES = 4 * 1024 * 1024;

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(file);
    });
  }

  function optimizePersonaVisualImage(file, kind) {
    const mime = (file.type || '').toLowerCase();
    if (mime === 'image/gif' && file.size <= MAX_PERSONA_GIF_BYTES) {
      return readFileAsDataUrl(file);
    }

    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const maxW = kind === 'avatar' ? 320 : 1080;
          const maxH = kind === 'avatar' ? 320 : 480;
          const scale = Math.min(1, maxW / nw, maxH / nh);
          const tw = Math.max(1, Math.round(nw * scale));
          const th = Math.max(1, Math.round(nh * scale));

          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, tw, th);

          const hasAlphaCandidate = mime === 'image/png' || mime === 'image/webp' || mime === 'image/avif';
          let dataUrl = '';
          try {
            const webpUrl = canvas.toDataURL('image/webp', 0.86);
            if (webpUrl && webpUrl.startsWith('data:image/webp;base64,')) {
              dataUrl = webpUrl;
            }
          } catch (_) {}

          if (!dataUrl) {
            if (hasAlphaCandidate) {
              dataUrl = canvas.toDataURL('image/png');
              if (kind === 'pillBg' && dataUrl.length > 620000) {
                dataUrl = canvas.toDataURL('image/jpeg', 0.86);
              }
            } else {
              dataUrl = canvas.toDataURL('image/jpeg', 0.88);
            }
          }

          URL.revokeObjectURL(objUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        readFileAsDataUrl(file).then(resolve, reject);
      };
      img.src = objUrl;
    });
  }

  const pillBgLightnessCache = new Map();
  let pillBgLightnessReqId = 0;

  function rgbToOkLabL(r, g, b) {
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
    return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  }

  function detectPillBgIsLight(dataUrl) {
    if (!dataUrl) return Promise.resolve(false);
    if (pillBgLightnessCache.has(dataUrl)) {
      return Promise.resolve(pillBgLightnessCache.get(dataUrl));
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const pillW = (tier2Row && tier2Row.clientWidth > 120) ? tier2Row.clientWidth : 358;
          const pillAspect = pillW / 82;
          const imgAspect = nw / nh;

          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (imgAspect > pillAspect) {
            sw = nh * pillAspect;
            sx = (nw - sw) / 2;
          } else {
            sh = nw / pillAspect;
            sy = (nh - sh) / 2;
          }

          const cw = 64;
          const ch = 16;
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#141414';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);

          const data = ctx.getImageData(0, 0, cw, ch).data;
          // Sample the icon zone (right ~80% of the pill, excluding the avatar circle on the left)
          const xStart = 12;
          const xEnd = cw - 2;
          const yStart = 2;
          const yEnd = ch - 2;
          let sumL = 0;
          let count = 0;
          for (let y = yStart; y < yEnd; y++) {
            for (let x = xStart; x < xEnd; x++) {
              const idx = (y * cw + x) * 4;
              sumL += rgbToOkLabL(data[idx], data[idx + 1], data[idx + 2]);
              count += 1;
            }
          }
          const avgOkL = count > 0 ? (sumL / count) : 0;
          const isLight = avgOkL > 0.54;
          if (pillBgLightnessCache.size >= 24) {
            const firstKey = pillBgLightnessCache.keys().next().value;
            if (firstKey !== undefined) pillBgLightnessCache.delete(firstKey);
          }
          pillBgLightnessCache.set(dataUrl, isLight);
          resolve(isLight);
        } catch (_) {
          resolve(false);
        }
      };
      img.onerror = () => resolve(false);
      img.src = dataUrl;
    });
  }

  function applyTier2BgContrast(dataUrl) {
    if (!tier2Row) return;
    pillBgLightnessReqId += 1;
    const reqId = pillBgLightnessReqId;
    if (!dataUrl) {
      tier2Row.classList.remove('is-light-bg');
      return;
    }
    if (pillBgLightnessCache.has(dataUrl)) {
      tier2Row.classList.toggle('is-light-bg', Boolean(pillBgLightnessCache.get(dataUrl)));
      return;
    }
    detectPillBgIsLight(dataUrl).then((isLight) => {
      if (reqId !== pillBgLightnessReqId || !tier2Row) return;
      tier2Row.classList.toggle('is-light-bg', Boolean(isLight));
    });
  }

  async function handlePersonaVisualFilePicked(file, kind) {
    if (!file || state.micState !== 'idle') return;
    const isAvatar = kind === 'avatar';
    const mime = (file.type || '').toLowerCase();
    const okImg = mime.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|avif)$/i.test(file.name || '');
    if (!okImg) {
      showToast('Select an image file');
      return;
    }
    if (file.size > MAX_PERSONA_VISUAL_BYTES) {
      showToast('Image exceeds 12 MB limit');
      return;
    }

    try {
      const dataUrl = await optimizePersonaVisualImage(file, kind);
      const normalized = normalizePersonaVisual({
        name: (file.name || (isAvatar ? 'Avatar' : 'Background')).trim().slice(0, 80),
        dataUrl
      });
      if (!normalized) {
        showToast('Unsupported image format');
        return;
      }
      state.personaDraft[isAvatar ? 'avatar' : 'pillBg'] = normalized;
      syncPersonaUI();
      persistSettings();
      showToast(isAvatar ? 'Avatar loaded' : 'Background image loaded');
    } catch (_) {
      showToast('Failed to load image');
    }
  }

  function syncPersonaModelApiUI() {
    const d = state.personaDraft || getActivePersona() || {};
    const isMicLocked = state.micState !== 'idle';
    const masterOn = Boolean(d.customModelEnabled);
    const apiOn = masterOn && Boolean(d.customApiEnabled);
    const shOn = masterOn && Boolean(d.selfHostEnabled) && !apiOn;

    const setSw = (btnId, valId, isOn, disabled) => {
      const btn = document.getElementById(btnId);
      const valEl = document.getElementById(valId);
      if (btn) {
        btn.setAttribute('aria-checked', String(Boolean(isOn)));
        btn.disabled = Boolean(disabled);
        const pill = btn.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', Boolean(isOn));
      }
      if (valEl) valEl.textContent = isOn ? 'On' : 'Off';
    };

    const setSubRow = (rowId, ctrlIds, enabled) => {
      const row = document.getElementById(rowId);
      const active = Boolean(enabled && !isMicLocked);
      if (row) row.classList.toggle('is-disabled', !active);
      ctrlIds.forEach((cid) => {
        const el = document.getElementById(cid);
        if (!el) return;
        el.disabled = !active;
        if (!active) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
      });
    };

    setSw('personaCustomModelToggle', 'personaCustomModelVal', masterOn, isMicLocked);
    const wrapEl = document.getElementById('personaModelApiWrap');
    if (wrapEl) wrapEl.classList.toggle('is-disabled', !masterOn || isMicLocked);

    // Block 1: Custom API Key
    setSw('personaCustomApiToggle', 'personaCustomApiVal', Boolean(d.customApiEnabled), !masterOn || isMicLocked);
    const apiEp = getDraftEndpointConfigForBlock('custom_api');
    const apiCache = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(apiEp)
      : null;

    const provExp = normalizeCustomApiProvider(d.customApiProvider);
    const provLabelEl = document.getElementById('personaCustomApiProviderLabel');
    if (provLabelEl) {
      if (provExp === 'auto') {
        const detectedMeta = CUSTOM_API_PROVIDER_META[detectCustomApiProvider(d.customApiKey, 'auto')] || CUSTOM_API_PROVIDER_META.openrouter;
        provLabelEl.textContent = `Auto (${detectedMeta.label})`;
      } else {
        const foundProv = (CUSTOM_API_PROVIDERS || []).find((p) => p.id === provExp);
        provLabelEl.textContent = foundProv ? foundProv.label : provExp;
      }
    }

    const apiKeyInput = document.getElementById('personaCustomApiKeyInput');
    if (apiKeyInput && apiKeyInput !== document.activeElement) {
      const nextVal = typeof d.customApiKey === 'string' ? d.customApiKey : '';
      if (apiKeyInput.value !== nextVal) apiKeyInput.value = nextVal;
    }

    const apiRefreshBtn = document.getElementById('personaCustomApiRefreshBtn');
    if (apiRefreshBtn) {
      apiRefreshBtn.classList.toggle('is-loading', Boolean(apiCache && apiCache.loading));
    }

    const apiModelId = typeof d.customApiModel === 'string' ? d.customApiModel.trim() : '';
    const apiModelLbl = document.getElementById('personaCustomApiModelLabel');
    if (apiModelLbl) {
      apiModelLbl.textContent = apiModelId ? getModelDisplayLabel(apiModelId, apiEp) : 'None';
    }

    const apiReasonInfo = getReasoningOptionsForLockedModel(apiModelId, apiEp);
    const apiReasonLbl = document.getElementById('personaCustomApiReasoningLabel');
    if (apiReasonLbl) {
      apiReasonLbl.textContent = apiReasonInfo.available ? getLockReasoningLabel(d.customApiReasoning) : 'None';
    }

    setSubRow('personaCustomApiProviderRow', ['personaCustomApiProviderBtn'], apiOn);
    setSubRow('personaCustomApiKeyRow', ['personaCustomApiKeyInput', 'personaCustomApiRefreshBtn'], apiOn);
    setSubRow('personaCustomApiModelRow', ['personaCustomApiModelBtn'], apiOn);
    setSubRow('personaCustomApiReasoningRow', ['personaCustomApiReasoningBtn'], apiOn && apiReasonInfo.available);

    // Block 2: Self-Host
    setSw('personaSelfHostToggle', 'personaSelfHostVal', Boolean(d.selfHostEnabled), !masterOn || isMicLocked);
    const shEp = getDraftEndpointConfigForBlock('self_host');
    const shCache = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(shEp)
      : null;

    const shUrlInput = document.getElementById('personaSelfHostUrlInput');
    if (shUrlInput && shUrlInput !== document.activeElement) {
      const nextUrl = typeof d.selfHostUrl === 'string' ? d.selfHostUrl : '';
      if (shUrlInput.value !== nextUrl) shUrlInput.value = nextUrl;
    }

    const shKeyInput = document.getElementById('personaSelfHostKeyInput');
    if (shKeyInput && shKeyInput !== document.activeElement) {
      const nextK = typeof d.selfHostApiKey === 'string' ? d.selfHostApiKey : '';
      if (shKeyInput.value !== nextK) shKeyInput.value = nextK;
    }

    const shRefreshBtn = document.getElementById('personaSelfHostRefreshBtn');
    if (shRefreshBtn) {
      shRefreshBtn.classList.toggle('is-loading', Boolean(shCache && shCache.loading));
    }

    const shModelId = typeof d.selfHostModel === 'string' ? d.selfHostModel.trim() : '';
    const shManualId = typeof d.selfHostManualModel === 'string' ? d.selfHostManualModel.trim() : '';
    const shModelLbl = document.getElementById('personaSelfHostModelLabel');
    if (shModelLbl) {
      shModelLbl.textContent = shModelId ? getModelDisplayLabel(shModelId, shEp) : 'None';
    }

    const shManualInput = document.getElementById('personaSelfHostManualModelInput');
    if (shManualInput && shManualInput !== document.activeElement) {
      if (shManualInput.value !== shManualId) shManualInput.value = shManualId;
    }

    const shEffectiveModelId = shManualId || shModelId;
    const shReasonInfo = getReasoningOptionsForLockedModel(shEffectiveModelId, shEp);
    const shReasonLbl = document.getElementById('personaSelfHostReasoningLabel');
    if (shReasonLbl) {
      shReasonLbl.textContent = shReasonInfo.available ? getLockReasoningLabel(d.selfHostReasoning) : 'None';
    }

    setSubRow('personaSelfHostUrlRow', ['personaSelfHostUrlInput', 'personaSelfHostRefreshBtn'], shOn);
    setSubRow('personaSelfHostKeyRow', ['personaSelfHostKeyInput'], shOn);
    setSubRow('personaSelfHostModelRow', ['personaSelfHostModelBtn'], shOn);
    setSubRow('personaSelfHostManualModelRow', ['personaSelfHostManualModelInput'], shOn);
    setSubRow('personaSelfHostReasoningRow', ['personaSelfHostReasoningBtn'], shOn && shReasonInfo.available);
  }

  function syncPersonaUI() {
    ensurePersonaPanelBindings();
    const idx = state.activePersonaIndex;
    const activeSaved = getActivePersona() || normalizePersona(null);
    if (!state.personaDraft || typeof state.personaDraft !== 'object') {
      state.personaDraft = normalizePersona(activeSaved, activeSaved.aiHistoryAccess);
    }

    const displayName = getPersonaDisplayName(idx);
    if (personaSelectLabel) {
      personaSelectLabel.textContent = displayName;
    }

    if (personaDockBtn) {
      const dockLabel = activeSaved.name && activeSaved.name.trim() ? activeSaved.name.trim() : 'AI Persona';
      personaDockBtn.setAttribute('aria-label', dockLabel);
      personaDockBtn.title = dockLabel;
    }

    if (personaInstructionsPreviewInput) {
      const nextInstr = typeof state.personaDraft.instructions === 'string' ? state.personaDraft.instructions : '';
      if (personaInstructionsPreviewInput.value !== nextInstr) {
        personaInstructionsPreviewInput.value = nextInstr;
      }
    }

    const linkedKey = (state.personaDraft.linkedVoice && state.voicePresets && state.voicePresets[state.personaDraft.linkedVoice])
      ? state.personaDraft.linkedVoice
      : '';
    if (state.personaDraft.linkedVoice && !linkedKey) {
      state.personaDraft.linkedVoice = '';
    }
    if (personaLinkVoiceLabel) {
      personaLinkVoiceLabel.textContent = linkedKey ? getPresetDisplayName(linkedKey) : 'None';
    }

    const personaAccess = getPersonaAiHistoryAccess();
    state.aiHistoryAccess = personaAccess;
    if (personaHistoryAccessLabel) {
      personaHistoryAccessLabel.textContent = getHistoryAccessLabel(personaAccess);
    }

    const curAvatar = normalizePersonaVisual(state.personaDraft.avatar);
    const curBg = normalizePersonaVisual(state.personaDraft.pillBg);
    if (personaAvatarLabel) {
      personaAvatarLabel.textContent = curAvatar ? curAvatar.name : 'None';
    }
    if (personaBgLabel) {
      personaBgLabel.textContent = curBg ? curBg.name : 'None';
    }

    if (personaDockBtn && personaDockAvatarImg) {
      if (curAvatar && curAvatar.dataUrl) {
        if (personaDockAvatarImg.getAttribute('src') !== curAvatar.dataUrl) {
          personaDockAvatarImg.src = curAvatar.dataUrl;
        }
        personaDockAvatarImg.hidden = false;
        personaDockBtn.classList.add('has-avatar');
      } else {
        personaDockBtn.classList.remove('has-avatar');
        personaDockAvatarImg.hidden = true;
        personaDockAvatarImg.removeAttribute('src');
      }
    }

    if (tier2Row) {
      if (curBg && curBg.dataUrl) {
        const safeBgUrl = `url("${curBg.dataUrl.replace(/"/g, '\\"')}")`;
        if (tier2Row.style.getPropertyValue('--t2-bg-img') !== safeBgUrl) {
          tier2Row.style.setProperty('--t2-bg-img', safeBgUrl);
        }
        tier2Row.classList.add('has-custom-bg');
        applyTier2BgContrast(curBg.dataUrl);
      } else {
        tier2Row.classList.remove('has-custom-bg', 'is-light-bg');
        tier2Row.style.removeProperty('--t2-bg-img');
        applyTier2BgContrast('');
      }
    }

    // Dynamic Roleplay / Workspace skin labels & placeholders
    const skin = getActivePersonaSkin();
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== val) el.textContent = val;
    };
    const setField = (id, val, ph) => {
      const el = document.getElementById(id);
      if (!el) return;
      const str = typeof val === 'string' ? val : '';
      if (el.value !== str) el.value = str;
      if (ph !== undefined && el.placeholder !== ph) el.placeholder = ph;
    };
    const setSwitch = (btnId, valId, isOn) => {
      const btn = document.getElementById(btnId);
      const valEl = document.getElementById(valId);
      if (btn) {
        btn.setAttribute('aria-checked', String(Boolean(isOn)));
        const pill = btn.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', Boolean(isOn));
      }
      if (valEl) valEl.textContent = isOn ? 'On' : 'Off';
    };

    setText('personaInstructionsLabel', skin.instructionsLabel);
    if (personaInstructionsPreviewInput && personaInstructionsPreviewInput.placeholder !== skin.instructionsPlaceholder) {
      personaInstructionsPreviewInput.placeholder = skin.instructionsPlaceholder;
    }
    setText('personaModeLabel', getModeLabel(state.personaDraft.mode));
    setText('personaTtsSpeechLabel', getTtsSpeechModeLabel(state.personaDraft.ttsSpeechMode));
    setText('personaKnowledgeTriggerLabel', skin.knowledgeTrigger);
    setText('personaStaticLoreLabel', skin.staticLoreLabel);
    setText('personaLoreNodesLabel', skin.nodesLabel);
    setText('personaSpeechSamplesTriggerLabel', skin.samplesTrigger);
    setText('personaScenarioLabel', skin.scenarioLabel);
    setText('personaFirstMesLabel', skin.firstMesLabel);
    setText('personaMesExampleLabel', skin.mesExampleLabel);
    setText('personaPostHistoryLabel', skin.postHistoryLabel);

    setSwitch('personaLoreEnabledToggle', 'personaLoreEnabledVal', state.personaDraft.loreEnabled !== false);
    setSwitch('personaLoreToolToggle', 'personaLoreToolVal', Boolean(state.personaDraft.loreToolEnabled));
    setSwitch('personaLorePrefetchToggle', 'personaLorePrefetchVal', Boolean(state.personaDraft.loreShadowPrefetch));

    const budgetEl = document.getElementById('personaLoreBudgetInput');
    if (budgetEl && budgetEl !== document.activeElement) {
      budgetEl.value = String(clampLoreTokenBudget(state.personaDraft.loreTokenBudget));
    }
    const stickyEl = document.getElementById('personaLoreStickyInput');
    if (stickyEl && stickyEl !== document.activeElement) {
      stickyEl.value = String(clampLoreStickyTurns(state.personaDraft.loreStickyTurns));
    }

    setField('personaStaticLorePreview', state.personaDraft.lore, skin.staticLorePlaceholder);
    setField('personaScenarioPreview', state.personaDraft.scenario, skin.scenarioPlaceholder);
    setField('personaFirstMesPreview', state.personaDraft.firstMes, skin.firstMesPlaceholder);
    setField('personaMesExamplePreview', state.personaDraft.mesExample, skin.mesExamplePlaceholder);
    setField('personaPostHistoryPreview', state.personaDraft.postHistoryInstructions, skin.postHistoryPlaceholder);

    const up = normalizeUserProfile(state.userProfile);
    const userNameEl = document.getElementById('personaUserNameInput');
    if (userNameEl && userNameEl !== document.activeElement && userNameEl.value !== up.name) {
      userNameEl.value = up.name;
    }
    const userBioEl = document.getElementById('personaUserBioPreview');
    if (userBioEl) {
      const bioOneLine = up.bio ? up.bio.replace(/\s*\n+\s*/g, ' ') : '';
      if (userBioEl.value !== bioOneLine) userBioEl.value = bioOneLine;
    }

    syncPersonaModelApiUI();
    renderPersonaLoreList();
    syncPersonaDirtyBar();
    if (isPersonaPickerOpen() && !isPersonaPickerUserDragging()) {
      const keepIdx = ppCenteredIdx;
      renderPersonaPickerList({ initialIdx: keepIdx });
      snapPersonaPickerImmediate(keepIdx);
    }

    const nextSpeechMode = normalizeTtsSpeechMode(state.personaDraft && state.personaDraft.ttsSpeechMode);
    if (lastAppliedSpeechMode !== null && lastAppliedSpeechMode !== nextSpeechMode) {
      const toggledDialogueDisplay = (lastAppliedSpeechMode === 'dialogue_only') !== (nextSpeechMode === 'dialogue_only');
      lastAppliedSpeechMode = nextSpeechMode;
      if (toggledDialogueDisplay) {
        if (APP.feed && typeof APP.feed.render === 'function') {
          APP.feed.render(false);
        }
        if (APP.feed && typeof APP.feed.isPreviewOpen === 'function' && APP.feed.isPreviewOpen() && typeof APP.feed.refreshPreview === 'function') {
          APP.feed.refreshPreview();
        }
      }
    } else if (lastAppliedSpeechMode === null) {
      lastAppliedSpeechMode = nextSpeechMode;
    }
  }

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
  const STOP_SQUARE_SVG =
    '<rect x="5.4" y="5.4" width="13.2" height="13.2" rx="2.8"></rect>';

  function syncSendButton() {
    if (state.generatingMsgId) {
      sendBtn.classList.remove('ready');
      sendBtn.classList.add('streaming');
      sendBtn.setAttribute('aria-label', 'Stop');
      sendIconSvg.innerHTML = STOP_SQUARE_SVG;
      return;
    }
    sendBtn.classList.remove('streaming');

    if (state.micState === 'recording') {
      sendBtn.disabled = false;
      sendBtn.removeAttribute('aria-disabled');
      sendBtn.classList.add('ready');
      sendBtn.setAttribute('aria-label', 'Stop recording and send');
      sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
      return;
    }

    const hasPayload =
      state.micState === 'idle' &&
      (chatInput.value.trim().length > 0 || (state.pendingAttachments && state.pendingAttachments.length > 0));
    sendBtn.classList.toggle('ready', hasPayload);
    sendBtn.setAttribute('aria-label', 'Send');
    sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
  }

  let composerEndJumpTimers = [];
  let composerForceEndUntil = 0;

  function placeComposerCaretAtEnd() {
    if (!chatInput) return;
    const len = chatInput.value.length;
    if (document.activeElement === chatInput) {
      try { chatInput.setSelectionRange(len, len); } catch (_) {}
    }
    chatInput.scrollTop = chatInput.scrollHeight;
  }

  function scheduleComposerEndJump() {
    composerEndJumpTimers.forEach((t) => clearTimeout(t));
    composerEndJumpTimers = [];
    placeComposerCaretAtEnd();
    requestAnimationFrame(() => placeComposerCaretAtEnd());
    [40, 120].forEach((ms) => {
      composerEndJumpTimers.push(setTimeout(() => {
        if (document.activeElement === chatInput) {
          placeComposerCaretAtEnd();
        }
      }, ms));
    });
  }

  chatInput.addEventListener('focus', () => {
    if (state.micState !== 'idle') return;
    const hasVal = chatInput.value.length > 0;
    const hadPendingJump = chatInput.dataset.jumpCaretEnd === '1';
    delete chatInput.dataset.jumpCaretEnd;
    if (hasVal || hadPendingJump) {
      composerForceEndUntil = Date.now() + 260;
      scheduleComposerEndJump();
    }
  });

  chatInput.addEventListener('mouseup', () => {
    if (state.micState !== 'idle') return;
    if (Date.now() < composerForceEndUntil) {
      placeComposerCaretAtEnd();
    }
  });

  chatInput.addEventListener('touchend', () => {
    if (state.micState !== 'idle') return;
    if (Date.now() < composerForceEndUntil) {
      requestAnimationFrame(() => placeComposerCaretAtEnd());
    }
  }, { passive: true });

  ['input', 'keyup', 'change'].forEach((evt) => {
    chatInput.addEventListener(evt, () => {
      if (state.micState !== 'idle') return;
      composerForceEndUntil = 0;
      delete chatInput.dataset.jumpCaretEnd;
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
    if (state.openPopover === 'model') {
      renderModelDropdownContent(true);
    } else if (
      (state.openPopover === 'personaCustomApiModel' || state.openPopover === 'personaSelfHostModel') &&
      activePersonaModelPopoverState &&
      activePersonaModelPopoverState.type === state.openPopover
    ) {
      renderPersonaLockModelPopover(activePersonaModelPopoverState.blockKind, activePersonaModelPopoverState.anchorEl, true);
    } else if (state.openPopover === 'thinking') {
      renderThinkingDropdownContent();
    }
    syncPersonaModelApiUI();
    if (isPersonaPickerOpen() && !isPersonaPickerUserDragging()) {
      const keepIdx = ppCenteredIdx;
      renderPersonaPickerList({ initialIdx: keepIdx });
      snapPersonaPickerImmediate(keepIdx);
    }
  });
  bus.on('lore:changed', () => {
    renderPersonaLoreList();
  });
  bus.on('mic:starting', () => {
    closePersonaPicker();
    closeVoicePresetContextMenu();
    closeConfirmDialog();
    if (APP.inspector && APP.inspector.isOpen && APP.inspector.isOpen()) {
      APP.inspector.close();
    }
  });

  APP.ui = {
    syncHeader: syncHeaderUI,
    syncAudioPanel: syncAudioPanelUI,
    syncTtsSamplingDisabled: syncTtsSamplingSlidersDisabledState,
    syncPersona: syncPersonaUI,
    selectVoicePreset: selectVoicePresetByKey,
    selectPersona: selectPersonaByIndex,
    syncSendButton,
    updateComposerLayout,
    syncViewport,
    syncFloatingPanelsPosition,
    updateScrollBottomBtn,
    setBottomPanel,
    openPersonaPicker,
    closePersonaPicker,
    isPersonaPickerOpen,
    setTier2Collapsed,
    isTier2Collapsed: () => tier2Collapsed,
    openPopover,
    closePopover,
    confirm: openConfirmDialog,
    isKbOpen: () => kbOverlayActive,
    isEditScrollAnimating,
    cancelEditScroll: cancelEditScrollAnim,
    renderModelDropdown: renderModelDropdownContent
  };
})(window.APP = window.APP || {});
