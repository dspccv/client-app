(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, dockScrim, bottomDock, tier2Row, floatingPanelsLayer, scrollBottomBtn,
    composerCapsule, composerInputWrap, chatInput, clearInputBtn, sendBtn, sendIconSvg,
    modelBtnIcon, modelBtnLabel, thinkingBtnLabel,
    personaDockBtn, audioDockBtn, autoTtsBtn,
    audioPanel,
    ttsSelectLabel, voiceSelectLabel,
    speedSlider, pitchSlider, speedVal, pitchVal,
    personaPanel, personaSelectBtn, personaSelectLabel,
    personaInstructionsFieldWrap, personaInstructionsPreviewInput,
    personaLinkVoiceBtn, personaLinkVoiceLabel,
    personaLockModelBtn, personaLockModelLabel,
    personaLockReasoningBtn, personaLockReasoningLabel,
    personaOtherAccessBtn, personaOtherAccessLabel,
    personaHistoryAccessBtn, personaHistoryAccessLabel,
    personaAvatarBtn, personaAvatarLabel, personaAvatarFileInput,
    personaBgBtn, personaBgLabel, personaBgFileInput,
    personaRingColorBtn, personaRingColorLabel, personaRingColorSwatch,
    personaDockAvatarImg,
    personaPanelCloseBtn, personaFabCancelBtn, personaFabDoneBtn,
    popoverBackdrop, popoverMenu, drawer, measureCtx
  } = dom;
  const {
    ALL_THINKING_LEVELS, CUSTOM_API_PROVIDERS, CUSTOM_API_PROVIDER_META, PROVIDER_URL_PRESETS,
    TTS_MODELS, STT_MODELS, HANDS_FREE_DEFAULT_RING_COLOR, HANDS_FREE_BUTTON_OPTIONS, PILL_BG_ANIM_MODES, PILL_BG_TUNE_DEFAULTS, AI_HISTORY_ACCESS_OPTIONS, AI_PERSONA_ACCESS_OPTIONS, PIN_LOCK_MODES, ICONS,
    PERSONA_MODES, TTS_SPEECH_MODES, LORE_DEFAULTS,
    TAG_PACK_REACTIVITY_OPTIONS, TAG_PACK_TRANSITION_OPTIONS,
    TAG_PACK_FX_RATE_OPTIONS, TAG_PACK_STAGES, DSP_PRESETS
  } = cfg;
  /* ARCHIVED: Morph catalog
  const { MORPH_MODES } = cfg;
  const { sttSelectLabel, morphSelectLabel } = dom;
  */
  const {
    persistSettings,
    getTtsProfile, inferPresetTtsId, getTtsTagMode, ttsModelSupportsTagPack, ttsModelSupportsPrompt, normalizeTagPack, parseStageTagsInput,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, normalizeAiHistoryAccess, normalizeAiPersonaAccess, normalizePinMode,
    normalizeHandsFreeButton, getHandsFreeButtonLabel,
    clampPillBgTone, clampPillBgBlur, normalizePillBgAnimMode, normalizePillBgTune,
    normalizeEndpointUrl, normalizeCustomApiProvider, detectCustomApiProvider, getProviderDisplayLabel,
    getAvailableLlmEndpoints, getVoiceEndpointConfig,
    normalizeLockReasoning, normalizeSelfHostUrl, getPersonaLockedModelId, getPersonaEndpointConfig,
    normalizeHexColor, normalizePersonaVisual, normalizePersona, normalizeCardMeta, isPersonaDraftDirty,
    generatePersonaId, normalizePersonaMode, normalizeTtsSpeechMode, clampLoreTokenBudget, clampLoreStickyTurns,
    normalizeUserProfile, getEffectiveUserProfile,
    getActivePersona, getPersonaAiHistoryAccess, getPersonaAiPersonaAccess, isPersonaNameTaken, makeUniquePersonaName,
    getLlmVendorIcon, getTtsVendorIcon,
    clampDspMacroPercent, normalizeDspPreset, matchDspPresetId, generateVoiceId, normalizeVoicePreset,
    findVoicePresetEntry, resolveVoicePresetKey, getVoicePresetDisplayName, getPersonasLinkedToVoice,
    ensureVoicePresetsNormalized, computeVoiceSampleRefs, resolveImportedVoicePreset,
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

  const FEED_DEFAULT_PAD_BOTTOM = 202;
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
    return Boolean(editScrollAnim);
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
        if (APP.feed && typeof APP.feed.syncBottomSnap === 'function') {
          APP.feed.syncBottomSnap({ force: true });
        }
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
        if (APP.feed && typeof APP.feed.syncBottomSnap === 'function') {
          APP.feed.syncBottomSnap({ force: true });
        }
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
    if (kbOverlayActive || editScrollAnim) {
      userScrolledFeedDuringKb = true;
      cancelEditScrollAnim(false);
    }
  }, { passive: true });

  chatFeed.addEventListener('wheel', () => {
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
      if (APP.spinner && typeof APP.spinner.setBottomOffset === 'function') {
        APP.spinner.setBottomOffset(bottomOffsetPx);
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
    if (!kbOverlayActive && APP.feed && typeof APP.feed.syncBottomSnap === 'function') {
      APP.feed.syncBottomSnap({ force: true });
    }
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

    kbOverlayActive = false;
    lastKbHeightPx = 0;
    userScrolledFeedDuringKb = false;
    kbPanelLift = 0;
    lastFeedBottomPx = null;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    chatFeed.style.removeProperty('--feed-bottom');
    const hfOverlayClearEl = document.getElementById('handsFreeOverlay');
    if (hfOverlayClearEl) hfOverlayClearEl.style.removeProperty('--hf-dock-clearance');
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
      const hfOverlayKbEl = document.getElementById('handsFreeOverlay');
      if (hfOverlayKbEl) hfOverlayKbEl.style.setProperty('--hf-dock-clearance', `${nextFeedBottom}px`);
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
        const targetPad = Math.max(FEED_DEFAULT_PAD_BOTTOM, kbHeight + 48);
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
      !isAnyPickerOpen();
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

  const COMPOSER_DRAFT_STORAGE_KEY = 'OpenRouterPWA_ComposerDraft_v1';
  const COMPOSER_DRAFT_MAX_CHARS = 65536;
  let composerDraftHydrated = false;
  let composerDraftSaveTimer = null;
  let lastSavedComposerDraft = null;

  function writeComposerDraftNow(rawVal) {
    if (composerDraftSaveTimer) {
      clearTimeout(composerDraftSaveTimer);
      composerDraftSaveTimer = null;
    }
    const text = typeof rawVal === 'string' ? rawVal.slice(0, COMPOSER_DRAFT_MAX_CHARS) : '';
    if (lastSavedComposerDraft === text) return;
    lastSavedComposerDraft = text;
    try {
      if (!window.localStorage) return;
      if (text) {
        window.localStorage.setItem(COMPOSER_DRAFT_STORAGE_KEY, text);
      } else {
        window.localStorage.removeItem(COMPOSER_DRAFT_STORAGE_KEY);
      }
    } catch (_) {}
  }

  function scheduleComposerDraftSave(immediate = false) {
    if (!composerDraftHydrated || !chatInput) return;
    const val = String(chatInput.value || '');
    if (immediate || !val) {
      writeComposerDraftNow(val);
      return;
    }
    if (lastSavedComposerDraft === val) return;
    if (composerDraftSaveTimer) clearTimeout(composerDraftSaveTimer);
    composerDraftSaveTimer = setTimeout(() => {
      composerDraftSaveTimer = null;
      if (chatInput) writeComposerDraftNow(chatInput.value);
    }, 180);
  }

  function restoreComposerDraftOnBoot() {
    composerDraftHydrated = true;
    if (!chatInput) return;
    try {
      if (!window.localStorage) return;
      const saved = window.localStorage.getItem(COMPOSER_DRAFT_STORAGE_KEY);
      if (typeof saved === 'string' && saved.length > 0) {
        const clean = saved.slice(0, COMPOSER_DRAFT_MAX_CHARS);
        lastSavedComposerDraft = clean;
        if (!chatInput.value) {
          chatInput.value = clean;
          chatInput.dataset.jumpCaretEnd = '1';
        }
      } else {
        lastSavedComposerDraft = '';
      }
    } catch (_) {}
  }

  restoreComposerDraftOnBoot();

  function updateComposerLayout() {
    const isMicActive = state.micState !== 'idle';
    if (!isMicActive) {
      scheduleComposerDraftSave(!chatInput.value);
    }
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
    if (APP.spinner && typeof APP.spinner.syncLayout === 'function') {
      APP.spinner.syncLayout();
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
  let lastHeaderVendorKey = '';

  function formatHeaderModelLabel(rawLabel, modelId) {
    const base = String(rawLabel || '').trim();
    if (!base) return '';
    const vendorKey = core.getLlmVendorKey ? core.getLlmVendorKey(modelId) : '';
    let s = base;

    if (vendorKey === 'gemini') {
      s = s.replace(/^(?:google\s*[:\-–—]?\s*)?gemini(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
    } else if (vendorKey === 'deepseek') {
      for (let i = 0; i < 2; i++) {
        const nxt = s.replace(/^deep\s*seek(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
        if (nxt === s) break;
        s = nxt;
      }
    } else if (vendorKey === 'mistral') {
      for (let i = 0; i < 2; i++) {
        const nxt = s.replace(/^mistral(?:\s*ai)?(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
        if (nxt === s) break;
        s = nxt;
      }
    } else if (vendorKey === 'grok') {
      s = s.replace(/^x[\s.\-]?ai(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
    } else if (vendorKey === 'claude') {
      s = s.replace(/^(?:anthropic\s*[:\-–—]?\s*)?claude(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
      s = s.replace(/^anthropic(?=[\s:\-–—/]+|$)[\s:\-–—/]*/i, '');
    }

    s = s.trim();
    return s || base;
  }

  function syncHeaderUI() {
    const curModel = APP.chat.getCurrentModel();
    const curModelId = (curModel && curModel.id) ? curModel.id : state.modelId;
    if (modelBtnIcon) {
      const nextVendorKey = (core.getLlmVendorKey ? core.getLlmVendorKey(curModelId) : '') || curModelId || '';
      if (nextVendorKey !== lastHeaderVendorKey || !modelBtnIcon.innerHTML) {
        lastHeaderVendorKey = nextVendorKey;
        modelBtnIcon.innerHTML = curModelId ? getLlmVendorIcon(curModelId) : '';
      }
    }
    const rawHeaderLabel = curModel ? curModel.label : state.modelLabel;
    modelBtnLabel.textContent = formatHeaderModelLabel(rawHeaderLabel, curModelId);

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
    if (nextPanel !== null && isAnyPickerOpen()) {
      closePersonaPicker();
      closeVoicePicker();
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

    audioDockBtn.classList.toggle('is-active', isAudio || isVoicePickerOpen());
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
     1A. OLED MINIMALIST PERSONA LIST PICKER ADAPTER (delegates to APP.spinner)
     - Short tap on #personaDockBtn -> Minimalist OLED Persona List via APP.spinner
     - Press-and-hold on #personaDockBtn -> Full-screen #personaPanel
     - Tap 3-dot button or press-and-hold any row -> #personaPanel
     ========================================================================= */
  const PERSONA_HOLD_MS = 420;

  function isPersonaPickerOpen() {
    return Boolean(APP.spinner && typeof APP.spinner.isOpen === 'function' && APP.spinner.isOpen('persona'));
  }

  function closePersonaPicker() {
    if (APP.spinner && typeof APP.spinner.close === 'function' && APP.spinner.isOpen('persona')) {
      APP.spinner.close();
    }
  }

  function isVoicePickerOpen() {
    return Boolean(APP.spinner && typeof APP.spinner.isOpen === 'function' && APP.spinner.isOpen('voice'));
  }

  function closeVoicePicker() {
    if (APP.spinner && typeof APP.spinner.close === 'function' && APP.spinner.isOpen('voice')) {
      APP.spinner.close();
    }
  }

  function isAnyPickerOpen() {
    return isPersonaPickerOpen() || isVoicePickerOpen();
  }

  function getTtsEngineShortName(ttsId) {
    const prof = getTtsProfile(ttsId);
    const provider = prof && prof.provider ? prof.provider : '';
    if (provider === 'fish') return 'Fish Audio';
    if (provider === 'gemini') return 'Gemini TTS';
    if (provider === 'grok') return 'Grok Voice';
    if (provider === 'eleven') return 'ElevenLabs';
    if (provider === 'mistral') return 'Mistral Voxtral';
    if (provider === 'heygen') return 'HeyGen';
    const found = Array.isArray(TTS_MODELS) ? TTS_MODELS.find((t) => t && t.id === ttsId) : null;
    return (found && found.name) ? found.name : 'TTS';
  }

  function formatShortVoiceId(rawId) {
    const clean = String(rawId || '').trim();
    if (!clean) return '';
    if (clean.length <= 9) return `ID ${clean}`;
    return `ID ${clean.slice(0, 4)}…${clean.slice(-4)}`;
  }

  function buildPersonaPickerMetaHtml(p) {
    const explicitModelId = getPersonaLockedModelId(p);
    const linkedEntry = (p && typeof p.linkedVoice === 'string' && p.linkedVoice.trim())
      ? findVoicePresetEntry(p.linkedVoice.trim())
      : null;

    let html = '';
    if (explicitModelId) {
      html += `<span class="os-ico os-ico-vendor" aria-hidden="true">${getLlmVendorIcon(explicitModelId)}</span>`;
    }
    if (linkedEntry && linkedEntry.preset) {
      const vp = linkedEntry.preset;
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const ttsSvg = getTtsVendorIcon(effectiveTtsId);
      if (ttsSvg) {
        html += `<span class="os-ico os-ico-vendor" aria-hidden="true">${ttsSvg}</span>`;
      }
    }
    return html;
  }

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
    return linked.map((entry) => getPersonaDisplayName(entry.index)).filter(Boolean);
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

  function buildPersonaPickerSubHtml(p) {
    if (!p || typeof p !== 'object') return '';
    const parts = [];
    const explicitModelId = getPersonaLockedModelId(p);
    if (explicitModelId) {
      const epCfg = getPersonaEndpointConfig(p);
      const modelLbl = getModelDisplayLabel(explicitModelId, epCfg);
      if (modelLbl && modelLbl !== 'None') parts.push(modelLbl);
    }
    const linkedEntry = (typeof p.linkedVoice === 'string' && p.linkedVoice.trim())
      ? findVoicePresetEntry(p.linkedVoice.trim())
      : null;
    if (linkedEntry && linkedEntry.preset) {
      const vp = linkedEntry.preset;
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const prof = getTtsProfile(effectiveTtsId);
      const engineName = getTtsEngineShortName(effectiveTtsId);
      if (prof && prof.provider === 'fish') {
        const hasSamples = Array.isArray(vp.samples) && vp.samples.length > 0;
        const hasVoiceId = Boolean(typeof vp.voiceId === 'string' && vp.voiceId.trim());
        if (hasSamples) {
          parts.push(`${engineName} · Sample`);
        } else if (hasVoiceId) {
          parts.push(`${engineName} · ID`);
        } else {
          parts.push(engineName);
        }
      } else {
        parts.push(engineName);
      }
    }
    if (parts.length === 0) return '';
    return `<span class="os-row-sub-text">${escapeHtml(parts.join(' · '))}</span>`;
  }

  const PERSONA_CARD_IMPORT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';
  const PERSONA_CARD_EXPORT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line></svg>';

  function buildPersonaSpinnerConfig() {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(state.activePersonaIndex) || 0));
    const items = list.map((p, idx) => {
      const avatarUrl = (p && p.avatar && typeof p.avatar.dataUrl === 'string') ? p.avatar.dataUrl : '';
      return {
        id: (p && p.id) || String(idx),
        label: getPersonaDisplayName(idx),
        isSelected: idx === activeIdx,
        showAvatar: true,
        avatarUrl,
        subHtml: buildPersonaPickerSubHtml(p),
        metaHtml: buildPersonaPickerMetaHtml(p)
      };
    });

    return {
      id: 'persona',
      title: 'Personas',
      ariaLabel: 'Select Persona',
      listAriaLabel: 'Personas',
      menuAriaLabel: 'Persona Settings',
      items,
      activeIndex: activeIdx,
      leftActions: [
        {
          id: 'import',
          ariaLabel: 'Import (PNG, JSON)',
          title: 'Import (PNG, JSON)',
          iconHtml: PERSONA_CARD_IMPORT_SVG,
          disabled: Boolean(personaCardBusy),
          onClick: (idx) => {
            openPersonaCardImportPicker(idx);
          }
        },
        {
          id: 'export',
          ariaLabel: 'Share (PNG)',
          title: 'Share (PNG)',
          iconHtml: PERSONA_CARD_EXPORT_SVG,
          onClick: (idx) => {
            openCardExportModal(idx);
          }
        }
      ],
      onSelect: (idx) => {
        if (idx !== state.activePersonaIndex) {
          selectPersonaByIndex(idx, { source: 'manual' });
        }
      },
      onMenu: (idx) => {
        if (Number.isInteger(idx) && idx !== state.activePersonaIndex) {
          selectPersonaByIndex(idx, { source: 'manual' });
        }
        setBottomPanel('persona');
      },
      onHoldItem: (idx, item, rowEl) => {
        if (!Number.isInteger(idx) || !rowEl) return;
        openVoicePresetContextMenu(rowEl, 'persona', { targetIdx: idx, fromHold: true });
      },
      onHoldActive: () => {
        setBottomPanel('persona');
      },
      onClose: () => {
        if (isVoicePresetContextMenuOpen()) {
          closeVoicePresetContextMenu();
        }
        if (personaDockBtn) {
          personaDockBtn.classList.toggle('is-active', state.activeBottomPanel === 'persona');
        }
        updateScrollBottomBtn();
      }
    };
  }

  function refreshPersonaPickerIfOpen() {
    if (!APP.spinner || typeof APP.spinner.isOpen !== 'function') return;
    if (!APP.spinner.isOpen('persona') || APP.spinner.isDragging()) return;
    APP.spinner.refresh(buildPersonaSpinnerConfig());
  }

  function openPersonaPicker() {
    if (state.micState !== 'idle' || !APP.spinner || typeof APP.spinner.open !== 'function') return;
    if (isVoicePresetContextMenuOpen()) closeVoicePresetContextMenu();
    if (state.openPopover) closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) APP.drawer.close();
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) APP.history.close();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    syncFloatingPanelsPosition();
    const opened = APP.spinner.open(buildPersonaSpinnerConfig());
    if (opened && personaDockBtn) {
      personaDockBtn.classList.add('is-active');
    }
    updateScrollBottomBtn();
  }

  function togglePersonaPicker() {
    if (state.micState !== 'idle') return;
    if (isPersonaPickerOpen()) closePersonaPicker();
    else openPersonaPicker();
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

  /* =========================================================================
     1A-2. OLED MINIMALIST VOICE LIST PICKER ADAPTER (delegates to APP.spinner)
     - Short tap on #audioDockBtn -> Minimalist OLED Voice List via APP.spinner
     - Press-and-hold on #audioDockBtn -> Full-screen #audioPanel
     - Tap 3-dot button or press-and-hold any row -> #audioPanel
     - Header action buttons: Copy & Paste voice settings via clipboard
     ========================================================================= */
  const VOICE_CLIPBOARD_MARKER = 'bossbucket_voice_preset_v1';

  async function writeTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  async function copyVoicePresetSettingsToClipboard(targetKey) {
    if (state.micState !== 'idle') return;
    const key = (targetKey && state.voicePresets && state.voicePresets[targetKey])
      ? targetKey
      : state.activeVoicePreset;
    const saved = key && state.voicePresets ? state.voicePresets[key] : null;
    if (!saved) {
      showToast('Voice preset not found');
      return;
    }

    const useLiveDraft = key === state.activeVoicePreset && state.voiceDraft && typeof state.voiceDraft === 'object';
    const sourceObj = useLiveDraft
      ? Object.assign({}, state.voiceDraft, { ttsId: state.ttsId })
      : Object.assign({}, saved, { ttsId: inferPresetTtsId(saved, state.ttsId) });
    const presetData = normalizeVoicePreset(sourceObj, saved);
    presetData.ttsId = inferPresetTtsId(presetData, state.ttsId);
    if (presetData.customModelEnabled) {
      if (presetData.selfHostEnabled && presetData.selfHostVoice) presetData.voice = presetData.selfHostVoice;
      else if (presetData.customApiEnabled && presetData.customApiVoice) presetData.voice = presetData.customApiVoice;
    }
    presetData.name = getPresetDisplayName(key);
    delete presetData.id;
    delete presetData.customModelEnabled;
    delete presetData.customApiEnabled;
    delete presetData.customApiUrl;
    delete presetData.customApiKey;
    delete presetData.customApiModel;
    delete presetData.customApiVoice;
    delete presetData.selfHostEnabled;
    delete presetData.selfHostUrl;
    delete presetData.selfHostApiKey;
    delete presetData.selfHostModel;
    delete presetData.selfHostVoice;

    const payload = {
      type: VOICE_CLIPBOARD_MARKER,
      version: 1,
      preset: presetData
    };
    const ok = await writeTextToClipboard(JSON.stringify(payload, null, 2));
    if (ok) {
      showToast(`Copied: ${getPresetDisplayName(key)}`);
    } else {
      showToast('Clipboard copy failed');
    }
  }

  async function pasteVoicePresetSettingsFromClipboard(targetKey) {
    if (state.micState !== 'idle') return;
    const key = (targetKey && state.voicePresets && state.voicePresets[targetKey])
      ? targetKey
      : state.activeVoicePreset;
    const existing = key && state.voicePresets ? state.voicePresets[key] : null;
    if (!existing) {
      showToast('Voice preset not found');
      return;
    }

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      showToast('Clipboard access unavailable');
      return;
    }

    let rawText = '';
    try {
      rawText = await navigator.clipboard.readText();
    } catch (_) {
      showToast('Clipboard access denied');
      return;
    }

    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      showToast('Clipboard is empty');
      return;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      showToast('Invalid voice settings in clipboard');
      return;
    }

    let incoming = null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (parsed.type === VOICE_CLIPBOARD_MARKER && parsed.preset && typeof parsed.preset === 'object' && !Array.isArray(parsed.preset)) {
        incoming = parsed.preset;
      } else if (
        'ttsId' in parsed || 'voice' in parsed || 'voiceId' in parsed ||
        'speed' in parsed || 'pitch' in parsed || 'dspFilter' in parsed ||
        'tagPack' in parsed || 'dspWeight' in parsed
      ) {
        incoming = parsed;
      }
    }

    if (!incoming) {
      showToast('Invalid voice settings in clipboard');
      return;
    }

    const pastedName = (typeof incoming.name === 'string' && incoming.name.trim())
      ? incoming.name.trim().slice(0, 32)
      : 'Voice';
    const newVoiceId = generateVoiceId();
    const resolvedTtsId = inferPresetTtsId(incoming, state.ttsId);
    const normalized = normalizeVoicePreset(
      Object.assign({}, incoming, { id: newVoiceId, name: pastedName, ttsId: resolvedTtsId })
    );
    normalized.ttsId = resolvedTtsId;

    state.voicePresets[newVoiceId] = normalized;
    selectVoicePresetByKey(newVoiceId, { source: 'manual' });
    syncPersonaUI();
    refreshVoicePickerIfOpen();
    persistSettings(true);
    showToast(`Added voice: ${pastedName}`);
  }

  function buildVoiceLinkedBadgeText(voiceKey) {
    const linked = getPersonasLinkedToVoice(voiceKey);
    if (!linked || linked.length === 0) return null;
    const first = linked[0];
    const pName = getPersonaDisplayName(first.index);
    const extra = linked.length > 1 ? ` +${linked.length - 1}` : '';
    // Check whether another persona shares the same UI label so we can show a mini avatar disambiguator
    const allPersonas = Array.isArray(state.personas) ? state.personas : [];
    const nameLower = pName.toLowerCase();
    let dupCount = 0;
    for (let i = 0; i < allPersonas.length; i++) {
      if (getPersonaDisplayName(i).toLowerCase() === nameLower) dupCount += 1;
    }
    const avatarUrl = (dupCount > 1 && first.persona && first.persona.avatar && first.persona.avatar.dataUrl)
      ? first.persona.avatar.dataUrl
      : '';
    return { text: `${pName}${extra}`, avatarUrl };
  }

  function buildVoicePickerSubHtml(vp) {
    if (!vp || typeof vp !== 'object') return '';
    const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
    const prof = getTtsProfile(effectiveTtsId);
    const engineName = getTtsEngineShortName(effectiveTtsId);
    const parts = [engineName];
    const samples = Array.isArray(vp.samples) ? vp.samples : [];
    const hasSamples = samples.length > 0;

    if (prof && prof.provider === 'fish') {
      if (hasSamples) {
        const firstName = (samples[0] && typeof samples[0].name === 'string' && samples[0].name.trim())
          ? samples[0].name.trim()
          : 'Sample';
        const suffix = samples.length > 1 ? ` +${samples.length - 1}` : '';
        parts.push(`${firstName}${suffix}`);
      } else if (typeof vp.voiceId === 'string' && vp.voiceId.trim()) {
        const shortId = formatShortVoiceId(vp.voiceId);
        if (shortId) parts.push(shortId);
      }
    } else if (prof && prof.caps && prof.caps.samples && hasSamples) {
      const firstName = (samples[0] && typeof samples[0].name === 'string' && samples[0].name.trim())
        ? samples[0].name.trim()
        : 'Sample';
      const suffix = samples.length > 1 ? ` +${samples.length - 1}` : '';
      parts.push(`${firstName}${suffix}`);
    } else if (prof && prof.caps && prof.caps.voice) {
      const voiceName = (APP.tts && typeof APP.tts.resolveVoiceName === 'function')
        ? APP.tts.resolveVoiceName(effectiveTtsId, vp.voice)
        : (typeof vp.voice === 'string' ? vp.voice.trim() : '');
      if (voiceName) parts.push(voiceName);
    }

    return `<span class="os-row-sub-text">${escapeHtml(parts.join(' · '))}</span>`;
  }

  function buildVoicePickerLinkTooltip(voiceKey) {
    const linked = getPersonasLinkedToVoice(voiceKey);
    if (!linked || linked.length === 0) return null;
    const names = linked.map((entry) => getPersonaDisplayName(entry.index));
    return {
      title: 'Linked to:',
      iconHtml: ICONS.linkChain,
      ariaLabel: `Linked to ${names.length} ${names.length === 1 ? 'persona' : 'personas'}`,
      items: names
    };
  }

  function buildVoicePickerMetaHtml(vp) {
    const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
    const ttsSvg = getTtsVendorIcon(effectiveTtsId);
    if (!ttsSvg) return '';
    return `<span class="os-ico os-ico-vendor" aria-hidden="true">${ttsSvg}</span>`;
  }

  function buildVoiceSpinnerConfig() {
    ensureVoicePresetsNormalized(state.voicePresets);
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const activeKey = resolveVoicePresetKey(state.activeVoicePreset) || state.activeVoicePreset;
    const activeIdx = Math.max(0, keys.indexOf(activeKey));
    const items = keys.map((key) => {
      const vp = presets[key];
      return {
        id: key,
        label: getPresetDisplayName(key),
        isSelected: key === activeKey,
        subHtml: buildVoicePickerSubHtml(vp),
        linkTooltip: buildVoicePickerLinkTooltip(key),
        metaHtml: buildVoicePickerMetaHtml(vp)
      };
    });

    return {
      id: 'voice',
      title: 'Voices',
      ariaLabel: 'Select Voice',
      listAriaLabel: 'Voices',
      menuAriaLabel: 'Voice Settings',
      items,
      activeIndex: activeIdx,
      leftActions: [
        {
          id: 'copy',
          ariaLabel: 'Copy Voice Settings',
          title: 'Copy Voice Settings',
          iconHtml: ICONS.copy,
          onClick: (idx, item) => {
            const targetKey = (item && item.id) || keys[idx] || state.activeVoicePreset;
            copyVoicePresetSettingsToClipboard(targetKey);
          }
        },
        {
          id: 'paste',
          ariaLabel: 'Paste Voice Settings',
          title: 'Paste Voice Settings',
          iconHtml: ICONS.paste,
          onClick: (idx, item) => {
            const targetKey = (item && item.id) || keys[idx] || state.activeVoicePreset;
            pasteVoicePresetSettingsFromClipboard(targetKey);
          }
        }
      ],
      onSelect: (idx, item) => {
        const targetKey = (item && item.id) || keys[idx];
        if (targetKey && targetKey !== state.activeVoicePreset) {
          selectVoicePresetByKey(targetKey, { source: 'manual' });
        }
      },
      onMenu: (idx, item) => {
        const targetKey = (item && item.id) || keys[idx];
        if (targetKey && targetKey !== state.activeVoicePreset) {
          selectVoicePresetByKey(targetKey, { source: 'manual' });
        }
        setBottomPanel('audio');
      },
      onHoldItem: (idx, item, rowEl) => {
        const targetKey = (item && item.id) || keys[idx];
        if (!targetKey || !rowEl) return;
        openVoicePresetContextMenu(rowEl, 'voice', { targetKey, fromHold: true });
      },
      onHoldActive: () => {
        setBottomPanel('audio');
      },
      onClose: () => {
        if (isVoicePresetContextMenuOpen()) {
          closeVoicePresetContextMenu();
        }
        if (audioDockBtn) {
          audioDockBtn.classList.toggle('is-active', state.activeBottomPanel === 'audio');
        }
        updateScrollBottomBtn();
      }
    };
  }

  function refreshVoicePickerIfOpen() {
    if (!APP.spinner || typeof APP.spinner.isOpen !== 'function') return;
    if (!APP.spinner.isOpen('voice') || APP.spinner.isDragging()) return;
    APP.spinner.refresh(buildVoiceSpinnerConfig());
  }

  function openVoicePicker() {
    if (state.micState !== 'idle' || !APP.spinner || typeof APP.spinner.open !== 'function') return;
    if (isVoicePresetContextMenuOpen()) closeVoicePresetContextMenu();
    if (state.openPopover) closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) APP.drawer.close();
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) APP.history.close();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    syncFloatingPanelsPosition();
    const opened = APP.spinner.open(buildVoiceSpinnerConfig());
    if (opened && audioDockBtn) {
      audioDockBtn.classList.add('is-active');
    }
    updateScrollBottomBtn();
  }

  function toggleVoicePicker() {
    if (state.micState !== 'idle') return;
    if (isVoicePickerOpen()) closeVoicePicker();
    else openVoicePicker();
  }

  function attachAudioDockGestures() {
    if (!audioDockBtn || audioDockBtn._audioDockGesturesBound) return;
    audioDockBtn._audioDockGesturesBound = true;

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

    audioDockBtn.addEventListener('pointerdown', (e) => {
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
        closeVoicePicker();
        setBottomPanel('audio');
      }, PERSONA_HOLD_MS);
    }, { passive: true });

    audioDockBtn.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        clearHold();
      }
    }, { passive: true });

    audioDockBtn.addEventListener('pointerup', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('pointercancel', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    audioDockBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (state.activeBottomPanel === 'audio') {
        setBottomPanel(null);
      } else {
        toggleVoicePicker();
      }
    });
  }

  attachAudioDockGestures();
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

  let tier2LayoutSyncRaf = null;
  let tier2LayoutSyncUntil = 0;

  function scheduleTier2PanelSync(durationMs = 320) {
    tier2LayoutSyncUntil = Date.now() + durationMs;
    if (tier2LayoutSyncRaf) return;
    const step = () => {
      syncFloatingPanelsPosition();
      if (kbOverlayActive && lastFeedBottomPx !== null) {
        syncViewport();
      }
      updateScrollBottomBtn();
      if (Date.now() < tier2LayoutSyncUntil) {
        tier2LayoutSyncRaf = requestAnimationFrame(step);
      } else {
        tier2LayoutSyncRaf = null;
      }
    };
    tier2LayoutSyncRaf = requestAnimationFrame(step);
  }

  const T2_GLOW_ATTACK_60 = 0.16;
  const T2_GLOW_RELEASE_60 = 0.105;
  const T2_GLOW_SMOOTH_60 = 0.18;
  const T2_GLOW_FADE_MS = 540;

  const t2GlowState = {
    rafId: null,
    lastMs: 0,
    phaseSec: 0,
    breathPhaseSec: 0,
    breathGate: 0,
    voiceEnv: 0,
    voiceSmooth: 0,
    speakingClassOn: false,
    fadeUntilMs: 0,
    hasSpoken: false,
    painted: false
  };

  let t2MorphTimer = null;
  let t2PillG2LastW = 0;
  let t2PillG2LastH = 0;
  const t2PillShellEl = document.getElementById('t2PillShell');
  const t2PillRimSvgEl = document.getElementById('t2PillRimSvg');
  const t2PillRimGradEl = document.getElementById('t2PillRimGrad');
  const t2PillRimClipPathEl = document.getElementById('t2PillRimClipPath');
  const t2PillRimStrokeEl = document.getElementById('t2PillRimStroke');

  function buildT2PillG2Path(w, h) {
    const H = Math.max(10, Number(h) || 94);
    const W = Math.max(H, Number(w) || 358);
    const s = H / 2;
    const pRaw = 1.618235 * s;
    const sx = Math.min(1, (W / 2) / pRaw);
    const R = 0.945045 * s;
    const Rx = R * sx;
    const p = pRaw * sx;
    const x1 = 1.298595 * s * sx;
    const x2 = 1.056759 * s * sx;
    const xM = 0.838159 * s * sx;
    const yM = 0.045229 * s;
    const q1x = 0.672355 * s * sx;
    const q1y = 0.079534 * s;
    const q2x = 0.463134 * s * sx;
    const q2y = 0.151609 * s;
    const xJ = 0.288562 * s * sx;
    const yJ = 0.320192 * s;
    const f = (v) => v.toFixed(2);
    return [
      `M ${f(W - p)} 0`,
      `C ${f(W - x1)} 0 ${f(W - x2)} 0 ${f(W - xM)} ${f(yM)}`,
      `C ${f(W - q1x)} ${f(q1y)} ${f(W - q2x)} ${f(q2y)} ${f(W - xJ)} ${f(yJ)}`,
      `A ${f(Rx)} ${f(R)} 0 0 1 ${f(W - xJ)} ${f(H - yJ)}`,
      `C ${f(W - q2x)} ${f(H - q2y)} ${f(W - q1x)} ${f(H - q1y)} ${f(W - xM)} ${f(H - yM)}`,
      `C ${f(W - x2)} ${f(H)} ${f(W - x1)} ${f(H)} ${f(W - p)} ${f(H)}`,
      `L ${f(p)} ${f(H)}`,
      `C ${f(x1)} ${f(H)} ${f(x2)} ${f(H)} ${f(xM)} ${f(H - yM)}`,
      `C ${f(q1x)} ${f(H - q1y)} ${f(q2x)} ${f(H - q2y)} ${f(xJ)} ${f(H - yJ)}`,
      `A ${f(Rx)} ${f(R)} 0 0 1 ${f(xJ)} ${f(yJ)}`,
      `C ${f(q2x)} ${f(q2y)} ${f(q1x)} ${f(q1y)} ${f(xM)} ${f(yM)}`,
      `C ${f(x2)} 0 ${f(x1)} 0 ${f(p)} 0`,
      'Z'
    ].join(' ');
  }

  function syncT2PillRimStyle(wOverride, hOverride) {
    if (!t2PillRimGradEl || !t2PillRimStrokeEl) return;
    const W = wOverride || t2PillG2LastW || 358;
    const H = hOverride || t2PillG2LastH || 94;
    t2PillRimGradEl.setAttribute('x1', ((W - H) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('y1', ((H - W) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('x2', ((3 * W + H) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('y2', ((3 * H + W) / 4).toFixed(2));

    const rootCs = window.getComputedStyle(document.documentElement);
    const rawW = parseFloat(rootCs.getPropertyValue('--dock-rim-width'));
    const rimW = Number.isFinite(rawW) ? Math.max(0, rawW) : 1;
    const rawGrad = (
      rootCs.getPropertyValue('--dock-rim-gradient-pill') ||
      rootCs.getPropertyValue('--dock-rim-gradient') ||
      ''
    ).trim();

    if (rimW <= 0.001 || rawGrad === 'none') {
      t2PillRimStrokeEl.setAttribute('stroke', 'none');
      t2PillRimStrokeEl.setAttribute('stroke-width', '0');
      return;
    }

    const parsedStops = [];
    const rx = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*([0-9.]+))?\s*\)\s+([0-9.]+)%/gi;
    let m;
    while ((m = rx.exec(rawGrad)) !== null) {
      const a = m[1] !== undefined ? Math.max(0, Math.min(1, parseFloat(m[1]))) : 1;
      const pct = Math.max(0, Math.min(100, parseFloat(m[2])));
      if (Number.isFinite(a) && Number.isFinite(pct)) {
        parsedStops.push([pct, a]);
      }
    }
    const stopsData = parsedStops.length >= 2
      ? parsedStops
      : [[1.4, 0.28], [22.8, 0.11], [48.1, 0.035], [73.3, 0.10], [98.6, 0.25]];

    const stopEls = t2PillRimGradEl.querySelectorAll('stop');
    if (stopEls.length === stopsData.length) {
      for (let i = 0; i < stopsData.length; i++) {
        stopEls[i].setAttribute('offset', `${stopsData[i][0]}%`);
        stopEls[i].setAttribute('stop-opacity', stopsData[i][1].toFixed(3));
      }
    } else {
      const svgNs = 'http://www.w3.org/2000/svg';
      t2PillRimGradEl.innerHTML = '';
      for (let i = 0; i < stopsData.length; i++) {
        const s = document.createElementNS(svgNs, 'stop');
        s.setAttribute('offset', `${stopsData[i][0]}%`);
        s.setAttribute('stop-color', '#ffffff');
        s.setAttribute('stop-opacity', stopsData[i][1].toFixed(3));
        t2PillRimGradEl.appendChild(s);
      }
    }

    t2PillRimStrokeEl.setAttribute('stroke', 'url(#t2PillRimGrad)');
    t2PillRimStrokeEl.setAttribute('stroke-width', (rimW * 2).toFixed(2));
  }

  function syncT2PillG2Contour(force = false) {
    if (!tier2Row || !t2PillShellEl) return;
    const rowW = Math.round((tier2Row.getBoundingClientRect().width || tier2Row.clientWidth || 0) * 100) / 100;
    if (rowW < 140) return;
    const H = 94;
    if (force || Math.abs(rowW - t2PillG2LastW) >= 0.25 || H !== t2PillG2LastH) {
      t2PillG2LastW = rowW;
      t2PillG2LastH = H;
      const d = buildT2PillG2Path(rowW, H);
      t2PillShellEl.style.setProperty('--t2-g2-clip', `path("${d}")`);
      if (t2PillRimSvgEl) t2PillRimSvgEl.setAttribute('viewBox', `0 0 ${rowW.toFixed(2)} ${H}`);
      if (t2PillRimClipPathEl) t2PillRimClipPathEl.setAttribute('d', d);
      if (t2PillRimStrokeEl) {
        t2PillRimStrokeEl.setAttribute('d', d);
        const existingClip = t2PillRimStrokeEl.getAttribute('clip-path');
        const clipParentId = t2PillRimClipPathEl && t2PillRimClipPathEl.parentElement && t2PillRimClipPathEl.parentElement.id;
        const clipRef = existingClip || (clipParentId ? `url(#${clipParentId})` : '');
        if (clipRef) {
          t2PillRimStrokeEl.removeAttribute('clip-path');
          t2PillRimStrokeEl.setAttribute('clip-path', clipRef);
        }
      }
      t2PillShellEl.classList.add('has-g2-contour');
      syncT2PillRimStyle(rowW, H);
    }
  }

  function applyTier2CollapsedState(collapsed) {
    document.documentElement.classList.toggle('t2-collapsed', collapsed);
    if (tier2Row) {
      tier2Row.classList.toggle('is-collapsed', collapsed);
      if (collapsed) {
        if (t2MorphTimer) {
          clearTimeout(t2MorphTimer);
          t2MorphTimer = null;
        }
        tier2Row.classList.remove('is-t2-morphing');
      }
    }
    if (typeof syncT2SpeechGlowForCollapse === 'function') {
      syncT2SpeechGlowForCollapse(collapsed);
    }
  }

  function setTier2Collapsed(nextCollapsed, opts = {}) {
    const next = Boolean(nextCollapsed);
    const changed = tier2Collapsed !== next;

    tier2Collapsed = next;

    if (opts.persist !== false) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(TIER2_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
        }
      } catch (_) {}
    }

    if (changed && !next && tier2Row && !opts.silent) {
      if (t2MorphTimer) clearTimeout(t2MorphTimer);
      tier2Row.classList.add('is-t2-morphing');
      t2MorphTimer = setTimeout(() => {
        t2MorphTimer = null;
        if (tier2Row) tier2Row.classList.remove('is-t2-morphing');
        syncT2PillG2Contour(true);
      }, 330);
    }

    applyTier2CollapsedState(next);
    if (!next && (!changed || opts.silent)) {
      syncT2PillG2Contour();
    }

    if (changed && !opts.silent) {
      try {
        if (navigator.vibrate) navigator.vibrate(10);
      } catch (_) {}
      scheduleTier2PanelSync(next ? 280 : 320);
    } else {
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
    }
  }

  applyTier2CollapsedState(tier2Collapsed);
  syncT2PillG2Contour(true);
  requestAnimationFrame(() => syncT2PillG2Contour(true));
  if (tier2Row && typeof ResizeObserver === 'function') {
    try {
      const t2PillRo = new ResizeObserver(() => syncT2PillG2Contour(false));
      t2PillRo.observe(tier2Row);
    } catch (_) {}
  }
  window.addEventListener('resize', () => syncT2PillG2Contour(false), { passive: true });
  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      const t2RimMo = new MutationObserver(() => syncT2PillRimStyle());
      t2RimMo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    } catch (_) {}
  }

  function isAnyOverlayBlockingMicSwipe() {
    if (document.documentElement.classList.contains('pin-locked')) return true;
    if (state.handsFree) return true;
    if (state.micState !== 'idle' || state.micStarting) return true;
    if (state.activeBottomPanel || state.openPopover || isAnyPickerOpen()) return true;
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
                <button type="button" class="mdd-ep-refresh" data-refresh-ep-idx="${epIdx}" aria-label="Refresh ${escapeHtml(ep.providerLabel || 'endpoint')}"${isLoading ? ' disabled' : ''}>↻</button>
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
              if ((!Array.isArray(curList) || curList.length === 0) && !(cEntry && cEntry.loading)) {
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
                if (selEl && popoverMenu.scrollHeight > popoverMenu.clientHeight) {
                  const targetTop = selEl.offsetTop - Math.floor((popoverMenu.clientHeight - selEl.offsetHeight) / 2);
                  popoverMenu.scrollTop = Math.max(0, targetTop);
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
        <div class="mdd-list">
          <div class="mdd-search-wrap">
            <input type="search" class="mdd-search-input" id="mddModelSearchInput" placeholder="Search models…" autocomplete="off" spellcheck="false" value="${escapeHtml(modelSearchQuery)}" />
          </div>
          <div class="mdd-list" id="mddMultiEpWrap"></div>
        </div>`;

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
    const isLoading = Boolean((cacheEntry && cacheEntry.loading) || state.modelsLoading);
    const errText = (cacheEntry && cacheEntry.error) || state.modelsError || '';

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
                <span class="mdd-opt-label">${escapeHtml(getModelDisplayLabel(curLocked, ep))}</span>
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
    if (isAnyPickerOpen()) {
      closePersonaPicker();
      closeVoicePicker();
    }

    if (type === 'info' && state.openPopover === 'info' && state.openInfoMsgId === payload.id) {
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
    }

    if (type === 'urlPreset') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const targetId = anchorEl.dataset.urlTarget || '';
      const kind = anchorEl.dataset.urlKind || 'llm';
      const targetInput = targetId ? document.getElementById(targetId) : null;
      const curUrl = normalizeEndpointUrl((targetInput && targetInput.value) || '');
      const list = (PROVIDER_URL_PRESETS && PROVIDER_URL_PRESETS[kind])
        || (PROVIDER_URL_PRESETS && PROVIDER_URL_PRESETS.llm)
        || [];

      let html = '<div class="mdd-list">';
      list.forEach((p) => {
        const pUrl = normalizeEndpointUrl(p.url || '');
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
              stopTtsOnManualVoiceChange('manual_voice_change');
            }
            state.voiceDraft.selfHostVoice = nextV;
            syncAudioPanelUI();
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
      const canFetch = ep.isOpenRouter || (blockKind === 'custom_api' ? Boolean(ep.apiKey) : Boolean(ep.baseUrl));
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
          syncPersonaUI();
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
        const label = getPresetDisplayName(key);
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
          syncPersonaUI();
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

    if (type === 'personaAnimMode') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curTune = getActivePillBgTune();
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
          const nextTune = getActivePillBgTune();
          nextTune.animMode = nextMode;
          state.pillBgTune = nextTune;
          if (nextMode === 'breath') {
            t2GlowState.breathPhaseSec = 0;
          }
          syncPillBgTuneUI();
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
            stopTtsOnManualVoiceChange('manual_voice_change');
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

    if (type === 'handsFreeButton') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const curBtn = normalizeHandsFreeButton(state.handsFreeButton);
      const opts = Array.isArray(HANDS_FREE_BUTTON_OPTIONS) ? HANDS_FREE_BUTTON_OPTIONS : [];
      let html = '<div class="mdd-list">';
      opts.forEach((opt) => {
        const sel = curBtn === opt.id ? 'selected' : '';
        html += `
          <button class="model-opt has-sub ${sel}" type="button" data-select-hf-btn="${escapeHtml(opt.id)}">
            <span class="model-opt-text">
              <span class="model-opt-main">${escapeHtml(opt.label)}</span>
              <span class="model-opt-sub">${escapeHtml(opt.sub || '')}</span>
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
          state.handsFreeButton = normalizeHandsFreeButton(btn.dataset.selectHfBtn);
          if (APP.drawer && typeof APP.drawer.syncMicStt === 'function') {
            APP.drawer.syncMicStt();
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
            APP.drawer.startHandsFreeButtonDetect();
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
          background-color: var(--panel-popover-bg);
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
          background-color: var(--panel-btn-bg);
          color: var(--menu-text, #c4c7ce);
        }
        .confirm-modal-btn.is-cancel:active {
          background-color: var(--panel-btn-active-bg);
        }
        .confirm-modal-btn.is-confirm {
          background-color: var(--panel-on-bg);
          color: var(--panel-on-fg);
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
    if (e.key === 'Escape' && state.handsFree && APP.handsFree && typeof APP.handsFree.exit === 'function') {
      APP.handsFree.exit();
      return;
    }
    if (state.micState !== 'idle') {
      if (e.key === 'Escape' && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (isCardExportModalOpen()) {
        closeCardExportModal();
      } else if (isCardImportReportOpen()) {
        closeCardImportReportModal();
      } else if (APP.modal && APP.modal.isOpen && APP.modal.isOpen()) {
        APP.modal.close();
      } else if (APP.feed && APP.feed.isLightboxOpen()) {
        APP.feed.closeLightbox();
      } else if (isConfirmOpen()) {
        closeConfirmDialog();
      } else if (isVoicePresetContextMenuOpen()) {
        closeVoicePresetContextMenu();
      } else if (state.openPopover) {
        closePopover();
      } else if (isAnyPickerOpen()) {
        closePersonaPicker();
        closeVoicePicker();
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
  let voicePresetMoreBtn = null;
  let personaMoreBtn = null;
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
  let voicePresetCtxAnchorEl = null;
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
        background-color: var(--panel-btn-bg);
        color: var(--menu-active-text);
        font-size: 14px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #audioPanel .audio-sample-rm:active {
        background-color: var(--panel-btn-active-bg);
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
        background-color: var(--panel-btn-bg);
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
        background-color: var(--panel-btn-active-bg);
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
      .ctx-backdrop.voice-preset-ctx-backdrop {
        position: absolute;
        inset: 0;
        z-index: 88;
        background: rgba(0, 0, 0, 0.44);
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transition: opacity 0.16s ease, visibility 0s linear 0.18s;
      }
      .ctx-backdrop.voice-preset-ctx-backdrop.visible {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transition: opacity 0.16s ease, visibility 0s linear 0s;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu {
        position: absolute;
        z-index: 89;
        width: 224px;
        padding: 6px;
        border-radius: 23px;
        background-color: var(--panel-popover-bg);
        background-image: none;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        box-shadow: none;
        isolation: isolate;
        overflow: hidden;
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
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu.open {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: scale(1);
        transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item {
        width: 100%;
        min-height: 40px;
        padding: 0 14px;
        border-radius: 17px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-family: var(--font-sans);
        font-size: 14.5px;
        font-weight: 450;
        color: rgba(238, 240, 246, 0.92);
        text-align: left;
        background-color: transparent;
        transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item:active:not(:disabled) {
        background-color: var(--panel-plaque-active-bg);
        color: #ffffff;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-danger {
        color: var(--rec-red, #f05d62);
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-danger:active:not(:disabled) {
        background-color: rgba(240, 93, 98, 0.14);
        color: #ff7b80;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-stub {
        color: var(--text-level, #8e9196);
        opacity: 0.78;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item:disabled,
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-disabled {
        opacity: 0.34;
        pointer-events: none;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-icon {
        width: 16px;
        height: 16px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        opacity: 0.86;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-icon svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .ctx-divider {
        height: 1px;
        margin: 4px 14px;
        background: linear-gradient(
          90deg,
          color-mix(in srgb, var(--panel-divider-color) 0%, transparent) 0%,
          var(--panel-divider-color) 14%,
          var(--panel-divider-color) 86%,
          color-mix(in srgb, var(--panel-divider-color) 0%, transparent) 100%
        );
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
        tagPack: normalizeTagPack(state.voiceDraft.tagPack),
        customModelEnabled: Boolean(state.voiceDraft && state.voiceDraft.customModelEnabled),
        customApiEnabled: Boolean(state.voiceDraft && state.voiceDraft.customApiEnabled),
        customApiUrl: normalizeEndpointUrl((state.voiceDraft && state.voiceDraft.customApiUrl) || ''),
        customApiKey: String((state.voiceDraft && state.voiceDraft.customApiKey) || '').trim(),
        customApiModel: String((state.voiceDraft && state.voiceDraft.customApiModel) || '').trim(),
        customApiVoice: String((state.voiceDraft && state.voiceDraft.customApiVoice) || '').trim(),
        selfHostEnabled: Boolean(state.voiceDraft && state.voiceDraft.selfHostEnabled),
        selfHostUrl: normalizeSelfHostUrl((state.voiceDraft && state.voiceDraft.selfHostUrl) || ''),
        selfHostApiKey: String((state.voiceDraft && state.voiceDraft.selfHostApiKey) || '').trim(),
        selfHostModel: String((state.voiceDraft && state.voiceDraft.selfHostModel) || '').trim(),
        selfHostVoice: String((state.voiceDraft && state.voiceDraft.selfHostVoice) || '').trim()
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
    if (Boolean(aDraft.customModelEnabled) !== Boolean(bDraft.customModelEnabled)) return true;
    if (Boolean(aDraft.customApiEnabled) !== Boolean(bDraft.customApiEnabled)) return true;
    if (normalizeEndpointUrl(aDraft.customApiUrl || '') !== normalizeEndpointUrl(bDraft.customApiUrl || '')) return true;
    if (String(aDraft.customApiModel || '').trim() !== String(bDraft.customApiModel || '').trim()) return true;
    if (String(aDraft.customApiVoice || '').trim() !== String(bDraft.customApiVoice || '').trim()) return true;
    if (Boolean(aDraft.selfHostEnabled) !== Boolean(bDraft.selfHostEnabled)) return true;
    if (normalizeSelfHostUrl(aDraft.selfHostUrl || '') !== normalizeSelfHostUrl(bDraft.selfHostUrl || '')) return true;
    if (String(aDraft.selfHostModel || '').trim() !== String(bDraft.selfHostModel || '').trim()) return true;
    if (String(aDraft.selfHostVoice || '').trim() !== String(bDraft.selfHostVoice || '').trim()) return true;
    return false;
  }

  function selectVoicePresetByKey(keyOrId, opts = null) {
    const key = resolveVoicePresetKey(keyOrId) || keyOrId;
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

  async function renameActiveVoicePreset(explicitKey = null) {
    if (state.micState !== 'idle') return;
    const targetKey = (explicitKey && state.voicePresets && state.voicePresets[explicitKey])
      ? explicitKey
      : state.activeVoicePreset;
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
    if (!ttsModelSupportsPrompt(state.ttsId)) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.ttsSystemPrompt === 'string' ? tp.ttsSystemPrompt : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Tagging instructions',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'System prompt sent directly to TTS engine (optional {{lang}} macro)...',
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
    if (!ttsModelSupportsPrompt(state.ttsId)) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.voiceDirection === 'string' ? tp.voiceDirection : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Voice Direction',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Voice direction & tagging instructions sent to the chat LLM...',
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
    if (!ttsModelSupportsTagPack(state.ttsId) || ttsModelSupportsPrompt(state.ttsId)) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    if (!tp.fishOverrideEnabled) return;
    const currentVal = typeof tp.fishOverride === 'string' ? tp.fishOverride : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Tagging Instructions',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Custom {{tag}} instructions sent to the chat LLM when Auto tagging is Off...',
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

  function pickDefaultAvailableTtsId() {
    const models = Array.isArray(TTS_MODELS) ? TTS_MODELS : [];
    const hasOrKey = Boolean((state.apiKeys && state.apiKeys.openrouter || '').trim());
    const hasElevenKey = Boolean((state.apiKeys && state.apiKeys.elevenlabs || '').trim());
    const geminiDefault = models.find((t) => t && t.id === 'google/gemini-3.8-flash-lite-tts')
      || models.find((t) => t && String(t.id || '').startsWith('google/gemini'));
    if (hasOrKey && geminiDefault) return geminiDefault.id;
    if (!hasOrKey && hasElevenKey && models.some((t) => t && t.id === 'elevenlabs-byok')) {
      return 'elevenlabs-byok';
    }
    if (geminiDefault) return geminiDefault.id;
    return (models[0] && models[0].id) ? models[0].id : 'google/gemini-3.8-flash-lite-tts';
  }

  function createNewDefaultVoicePreset() {
    if (state.micState !== 'idle') return;
    ensureVoicePresetsNormalized(state.voicePresets);
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const existingNames = new Set(keys.map((k) => getPresetDisplayName(k).toLowerCase()));

    let idx = keys.length + 1;
    let newKey = `Voice ${idx}`;
    while (Object.prototype.hasOwnProperty.call(presets, newKey) || existingNames.has(newKey.toLowerCase())) {
      idx += 1;
      newKey = `Voice ${idx}`;
    }

    const defaultTtsId = pickDefaultAvailableTtsId();
    const voices = (APP.tts && typeof APP.tts.getVoices === 'function')
      ? APP.tts.getVoices(defaultTtsId)
      : [];
    const defaultVoice = (voices && voices[0] && voices[0].id) ? voices[0].id : 'Puck';

    const freshPreset = normalizeVoicePreset({
      id: generateVoiceId(),
      name: newKey,
      ttsId: defaultTtsId,
      voice: defaultVoice,
      speed: 1.00,
      pitch: 1.00,
      tagPackEnabled: true
    });
    freshPreset.ttsId = defaultTtsId;

    state.voicePresets[newKey] = freshPreset;
    selectVoicePresetByKey(newKey, { source: 'manual' });
    syncPersonaUI();
    persistSettings(true);
    showToast(`Created: ${newKey}`);
  }

  function duplicateActiveVoicePreset(explicitKey = null) {
    if (state.micState !== 'idle') return;
    const resolvedExplicit = explicitKey ? resolveVoicePresetKey(explicitKey) : '';
    const targetKey = (resolvedExplicit && state.voicePresets && state.voicePresets[resolvedExplicit])
      ? resolvedExplicit
      : (resolveVoicePresetKey(state.activeVoicePreset) || state.activeVoicePreset);
    if (!targetKey || !state.voicePresets || !state.voicePresets[targetKey]) return;

    const isAct = targetKey === state.activeVoicePreset;
    const savedSrc = state.voicePresets[targetKey];
    const resolvedTtsId = isAct ? state.ttsId : inferPresetTtsId(savedSrc, state.ttsId);
    const rawDraft = isAct
      ? captureLiveVoiceDraft()
      : normalizeVoicePreset(Object.assign({}, savedSrc, { ttsId: resolvedTtsId }), savedSrc);
    const baseName = (rawDraft.name && rawDraft.name.trim())
      ? rawDraft.name.trim()
      : getPresetDisplayName(targetKey);
    const { key: newKey, name: newName } = generateDuplicatePresetKeyAndName(baseName);

    const clonedSaved = normalizeVoicePreset(
      Object.assign({}, rawDraft, {
        id: generateVoiceId(),
        name: newName,
        ttsId: resolvedTtsId
      }),
      rawDraft
    );
    clonedSaved.ttsId = resolvedTtsId;

    const prevPresets = state.voicePresets || {};
    const nextPresets = {};
    let inserted = false;
    Object.keys(prevPresets).forEach((k) => {
      if (k === targetKey) {
        nextPresets[newKey] = clonedSaved;
        inserted = true;
      }
      nextPresets[k] = prevPresets[k];
    });
    if (!inserted) {
      nextPresets[newKey] = clonedSaved;
    }
    state.voicePresets = nextPresets;
    if (isAct) {
      state.activeVoicePreset = newKey;
      state.ttsId = resolvedTtsId;
      state.voiceDraft = normalizeVoicePreset(clonedSaved, clonedSaved);
      state.voiceDraft.ttsId = state.ttsId;
      APP.tts.ensureValidVoice();
      syncAudioPanelUI();
      APP.tts.applyLiveSpeed();
      scheduleLiveDspRepatch(true);
    } else {
      selectVoicePresetByKey(newKey, { source: 'manual' });
    }
    syncPersonaUI();
    persistSettings(true);
    showToast(`Duplicated: ${newName}`);
  }

  function requestDeleteActiveVoicePreset(explicitKey = null) {
    if (state.micState !== 'idle') return;
    const keys = Object.keys(state.voicePresets || {});
    if (keys.length <= 1) return;

    const targetKey = (explicitKey && state.voicePresets && state.voicePresets[explicitKey])
      ? explicitKey
      : state.activeVoicePreset;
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
        const wasActive = targetKey === state.activeVoicePreset;
        const idx = curKeys.indexOf(targetKey);
        const targetId = (state.voicePresets[targetKey] && state.voicePresets[targetKey].id) || '';
        delete state.voicePresets[targetKey];
        const matchesDeleted = (ref) => Boolean(ref && (ref === targetKey || (targetId && ref === targetId)));
        if (Array.isArray(state.personas)) {
          state.personas.forEach((p) => {
            if (p && matchesDeleted(p.linkedVoice)) p.linkedVoice = '';
          });
        }
        if (state.personaDraft && matchesDeleted(state.personaDraft.linkedVoice)) {
          state.personaDraft.linkedVoice = '';
        }
        const remaining = Object.keys(state.voicePresets || {});
        if (remaining.length === 0) return;
        if (wasActive) {
          const nextKey = remaining[Math.min(Math.max(0, idx), remaining.length - 1)];
          selectVoicePresetByKey(nextKey);
        } else {
          syncAudioPanelUI();
          persistSettings(true);
        }
        syncPersonaUI();
        showToast(`Deleted: ${displayName}`);
      }
    });
  }

  function ensureVoicePresetContextMenu() {
    injectAudioPanelExtraStyles();
    if (voicePresetCtxMenuEl && voicePresetCtxBackdropEl) return;

    const releaseHoldGuard = () => {
      if (!voicePresetLongPressPointerDown) return;
      voicePresetLongPressPointerDown = false;
      voicePresetCtxIgnoreBackdropUntil = Date.now() + 280;
    };
    window.addEventListener('pointerup', releaseHoldGuard, { passive: true });
    window.addEventListener('pointercancel', releaseHoldGuard, { passive: true });
    window.addEventListener('touchend', releaseHoldGuard, { passive: true });
    window.addEventListener('touchcancel', releaseHoldGuard, { passive: true });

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
    voicePresetCtxMenuEl.setAttribute('aria-label', 'Preset actions');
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
    if (voicePresetCtxAnchorEl) {
      voicePresetCtxAnchorEl.classList.remove('ctx-active');
      voicePresetCtxAnchorEl = null;
    }
    if (voicePresetSelectBtn) voicePresetSelectBtn.classList.remove('ctx-active');
    if (personaSelectBtn) personaSelectBtn.classList.remove('ctx-active');
  }

  function openVoicePresetContextMenu(anchorEl, kind = 'voice', opts = null) {
    if (state.micState !== 'idle' || !anchorEl) return;
    ensureVoicePresetContextMenu();
    closePopover();
    if (voicePresetCtxAnchorEl && voicePresetCtxAnchorEl !== anchorEl) {
      voicePresetCtxAnchorEl.classList.remove('ctx-active');
    }

    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    const cfgOpts = opts && typeof opts === 'object' ? opts : {};
    if (cfgOpts.fromHold) {
      voicePresetLongPressPointerDown = true;
      voicePresetCtxIgnoreBackdropUntil = Date.now() + 360;
    }

    const isPersonaCtx = kind === 'persona';
    const targetPersonaIdx = isPersonaCtx
      ? (Number.isInteger(cfgOpts.targetIdx) ? cfgOpts.targetIdx : state.activePersonaIndex)
      : null;
    const targetVoiceKey = !isPersonaCtx
      ? ((cfgOpts.targetKey && state.voicePresets && state.voicePresets[cfgOpts.targetKey]) ? cfgOpts.targetKey : state.activeVoicePreset)
      : null;

    const canDelete = isPersonaCtx
      ? (Array.isArray(state.personas) && state.personas.length > 1)
      : (Object.keys(state.voicePresets || {}).length > 1);
    const importDisabled = isPersonaCtx && Boolean(personaCardBusy);

    voicePresetCtxMenuEl.setAttribute('aria-label', isPersonaCtx ? 'Persona actions' : 'Voice preset actions');

    const extraActionsHtml = isPersonaCtx
      ? `
        <button type="button" class="vp-ctx-item${importDisabled ? ' is-disabled' : ''}" role="menuitem" data-vp-action="import"${importDisabled ? ' disabled aria-disabled="true"' : ''}>
          <span>Import (PNG, JSON)</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.import}</span>
        </button>
        <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="share">
          <span>Share (PNG)</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.share}</span>
        </button>
      `
      : `
        <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="copy-settings">
          <span>Copy Settings</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.copy}</span>
        </button>
        <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="paste-settings">
          <span>Paste Settings</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.paste}</span>
        </button>
      `;

    voicePresetCtxMenuEl.innerHTML = `
      <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="new">
        <span>New</span>
        <span class="vp-ctx-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></span>
      </button>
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
      ${extraActionsHtml}
    `;

    voicePresetCtxMenuEl.querySelectorAll('[data-vp-action]').forEach((itemBtn) => {
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (itemBtn.disabled) return;
        const action = itemBtn.dataset.vpAction;
        closeVoicePresetContextMenu();
        if (action === 'new') {
          if (isPersonaCtx) createNewDefaultPersona();
          else createNewDefaultVoicePreset();
        } else if (action === 'rename') {
          if (isPersonaCtx) renameActivePersona(targetPersonaIdx);
          else renameActiveVoicePreset(targetVoiceKey);
        } else if (action === 'duplicate') {
          if (isPersonaCtx) duplicateActivePersona(targetPersonaIdx);
          else duplicateActiveVoicePreset(targetVoiceKey);
        } else if (action === 'delete') {
          if (isPersonaCtx) requestDeleteActivePersona(targetPersonaIdx);
          else requestDeleteActiveVoicePreset(targetVoiceKey);
        } else if (action === 'import') {
          openPersonaCardImportPicker(targetPersonaIdx);
        } else if (action === 'share') {
          openCardExportModal(targetPersonaIdx);
        } else if (action === 'copy-settings') {
          copyVoicePresetSettingsToClipboard(targetVoiceKey);
        } else if (action === 'paste-settings') {
          pasteVoicePresetSettingsFromClipboard(targetVoiceKey);
        }
      });
    });

    const shellRect = appShell.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();
    const menuW = voicePresetCtxMenuEl.offsetWidth || 224;
    const menuH = voicePresetCtxMenuEl.scrollHeight || voicePresetCtxMenuEl.offsetHeight || 220;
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
      const maxTop = Math.max(topSafe, Math.round(shellRect.height - menuH - bottomSafe));
      topPx = Math.min(maxTop, Math.max(topSafe, Math.round(rect.bottom - shellRect.top + gap)));
      voicePresetCtxMenuEl.style.transformOrigin = 'top center';
    }

    const anchorCenterX = (rect.left - shellRect.left) + (rect.width / 2);
    const rawLeft = rect.width <= 64
      ? ((rect.right - shellRect.left) - menuW)
      : (anchorCenterX - menuW / 2);
    const leftPx = Math.max(12, Math.min(Math.round(rawLeft), Math.round(shellRect.width - menuW - 12)));

    voicePresetCtxMenuEl.style.top = `${topPx}px`;
    voicePresetCtxMenuEl.style.left = `${leftPx}px`;

    voicePresetCtxAnchorEl = anchorEl;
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
    voicePresetMoreBtn = document.getElementById('voicePresetMoreBtn');
    if (voicePresetMoreBtn) {
      voicePresetMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (isVoicePresetContextMenuOpen() && voicePresetCtxAnchorEl === voicePresetMoreBtn) {
          closeVoicePresetContextMenu();
          return;
        }
        openVoicePresetContextMenu(voicePresetMoreBtn, 'voice');
      });
    }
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
        state.voiceDraft.tagPackEnabled = !(state.voiceDraft.tagPackEnabled !== false);
        syncAudioPanelUI();
        persistSettings();
      });
    }

    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || tagPackFishOverrideToggleBtn.disabled) return;
        const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
        // Auto tagging On <-> fishOverrideEnabled=false; Auto tagging Off <-> fishOverrideEnabled=true (custom Tagging Instructions)
        nextTp.fishOverrideEnabled = !Boolean(nextTp.fishOverrideEnabled);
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

    // Per-Voice Model, API Key and Self-Host sub-accordion bindings
    const voiceModelApiBtn = document.getElementById('voiceModelApiAccordionBtn');
    const voiceModelApiCol = document.getElementById('voiceModelApiCollapse');
    if (voiceModelApiBtn && voiceModelApiCol) {
      voiceModelApiBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(voiceModelApiBtn, voiceModelApiCol);
      });
    }

    const vCustomModelToggle = document.getElementById('voiceCustomModelToggle');
    const vCustomApiToggle = document.getElementById('voiceCustomApiToggle');
    const vCustomApiUrlInput = document.getElementById('voiceCustomApiUrlInput');
    const vCustomApiKeyInput = document.getElementById('voiceCustomApiKeyInput');
    const vCustomApiModelInput = document.getElementById('voiceCustomApiModelInput');
    const vCustomApiVoiceInput = document.getElementById('voiceCustomApiVoiceInput');
    const vSelfHostToggle = document.getElementById('voiceSelfHostToggle');
    const vSelfHostUrlInput = document.getElementById('voiceSelfHostUrlInput');
    const vSelfHostRefreshBtn = document.getElementById('voiceSelfHostRefreshBtn');
    const vSelfHostKeyInput = document.getElementById('voiceSelfHostKeyInput');
    const vSelfHostModelInput = document.getElementById('voiceSelfHostModelInput');
    const vSelfHostVoiceInput = document.getElementById('voiceSelfHostVoiceInput');

    if (vCustomModelToggle) {
      vCustomModelToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        state.voiceDraft.customModelEnabled = !Boolean(state.voiceDraft.customModelEnabled);
        if (state.voiceDraft.customModelEnabled && !state.voiceDraft.customApiEnabled && !state.voiceDraft.selfHostEnabled) {
          state.voiceDraft.customApiEnabled = true;
        }
        syncAudioPanelUI();
        persistSettings();
      });
    }
    if (vCustomApiToggle) {
      vCustomApiToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.voiceDraft.customModelEnabled) return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        const nextOn = !Boolean(state.voiceDraft.customApiEnabled);
        state.voiceDraft.customApiEnabled = nextOn;
        if (nextOn) state.voiceDraft.selfHostEnabled = false;
        syncAudioPanelUI();
        persistSettings();
      });
    }
    if (vSelfHostToggle) {
      vSelfHostToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.voiceDraft.customModelEnabled) return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        const nextOn = !Boolean(state.voiceDraft.selfHostEnabled);
        state.voiceDraft.selfHostEnabled = nextOn;
        if (nextOn) state.voiceDraft.customApiEnabled = false;
        syncAudioPanelUI();
        persistSettings();
        if (nextOn && state.voiceDraft.selfHostUrl && APP.tts && typeof APP.tts.fetchSelfHostVoices === 'function') {
          APP.tts.fetchSelfHostVoices(state.voiceDraft.selfHostUrl, state.voiceDraft.selfHostApiKey, { showFeedback: false });
        }
      });
    }

    const bindVoiceApiInput = (el, key, normFn, maxLen = 256) => {
      if (!el) return;
      el.addEventListener('input', () => {
        const val = normFn ? normFn(el.value) : String(el.value || '').trim().slice(0, maxLen);
        if (val !== state.voiceDraft[key]) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft[key] = val;
        syncAudioDirtyBar();
        persistSettings();
      });
      el.addEventListener('change', () => {
        const val = normFn ? normFn(el.value) : String(el.value || '').trim().slice(0, maxLen);
        state.voiceDraft[key] = val;
        if (el.value !== val) el.value = val;
        syncAudioPanelUI();
        persistSettings();
      });
      el.addEventListener('blur', () => {
        const val = normFn ? normFn(el.value) : String(el.value || '').trim().slice(0, maxLen);
        state.voiceDraft[key] = val;
        if (el.value !== val) el.value = val;
        syncAudioPanelUI();
        persistSettings();
      });
    };

    bindVoiceApiInput(vCustomApiUrlInput, 'customApiUrl', (v) => normalizeEndpointUrl(v), 320);
    bindVoiceApiInput(vCustomApiKeyInput, 'customApiKey', null, 256);
    bindVoiceApiInput(vCustomApiModelInput, 'customApiModel', null, 160);
    bindVoiceApiInput(vCustomApiVoiceInput, 'customApiVoice', null, 128);
    bindVoiceApiInput(vSelfHostUrlInput, 'selfHostUrl', (v) => normalizeSelfHostUrl(v), 320);
    bindVoiceApiInput(vSelfHostKeyInput, 'selfHostApiKey', null, 256);
    bindVoiceApiInput(vSelfHostModelInput, 'selfHostModel', null, 160);
    bindVoiceApiInput(vSelfHostVoiceInput, 'selfHostVoice', null, 128);

    if (vSelfHostRefreshBtn) {
      vSelfHostRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || vSelfHostRefreshBtn.disabled) return;
        if (APP.tts && typeof APP.tts.fetchSelfHostVoices === 'function') {
          APP.tts.fetchSelfHostVoices(
            state.voiceDraft && state.voiceDraft.selfHostUrl,
            state.voiceDraft && state.voiceDraft.selfHostApiKey,
            { showFeedback: true }
          );
        }
      });
    }

  }

  function syncVoiceModelApiUI() {
    const d = state.voiceDraft || {};
    const isMicLocked = state.micState !== 'idle';
    const masterOn = Boolean(d.customModelEnabled);
    const apiOn = masterOn && Boolean(d.customApiEnabled);
    const shOn = masterOn && Boolean(d.selfHostEnabled) && !apiOn;
    const overrideActive = apiOn || shOn;

    if (audioBaseCardEl) {
      audioBaseCardEl.classList.toggle('is-muted-override', overrideActive);
    }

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

    setSw('voiceCustomModelToggle', 'voiceCustomModelVal', masterOn, isMicLocked);
    const wrapEl = document.getElementById('voiceModelApiWrap');
    if (wrapEl) wrapEl.classList.toggle('is-disabled', !masterOn || isMicLocked);

    setSw('voiceCustomApiToggle', 'voiceCustomApiVal', Boolean(d.customApiEnabled), !masterOn || isMicLocked);
    setSubRow('voiceCustomApiUrlRow', ['voiceCustomApiUrlInput', 'voiceCustomApiUrlPresetBtn'], apiOn);
    setSubRow('voiceCustomApiKeyRow', ['voiceCustomApiKeyInput'], apiOn);
    setSubRow('voiceCustomApiModelRow', ['voiceCustomApiModelInput'], apiOn);
    setSubRow('voiceCustomApiVoiceRow', ['voiceCustomApiVoiceInput'], apiOn);

    setSw('voiceSelfHostToggle', 'voiceSelfHostVal', Boolean(d.selfHostEnabled), !masterOn || isMicLocked);
    setSubRow('voiceSelfHostUrlRow', ['voiceSelfHostUrlInput', 'voiceSelfHostRefreshBtn'], shOn);
    setSubRow('voiceSelfHostKeyRow', ['voiceSelfHostKeyInput'], shOn);
    setSubRow('voiceSelfHostModelRow', ['voiceSelfHostModelInput'], shOn);
    setSubRow('voiceSelfHostVoiceRow', ['voiceSelfHostVoiceInput', 'voiceSelfHostVoicePickerBtn'], shOn);

    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && el !== document.activeElement) {
        const s = typeof v === 'string' ? v : '';
        if (el.value !== s) el.value = s;
      }
    };
    setVal('voiceCustomApiUrlInput', d.customApiUrl);
    setVal('voiceCustomApiKeyInput', d.customApiKey);
    setVal('voiceCustomApiModelInput', d.customApiModel);
    setVal('voiceCustomApiVoiceInput', d.customApiVoice);
    setVal('voiceSelfHostUrlInput', d.selfHostUrl);
    setVal('voiceSelfHostKeyInput', d.selfHostApiKey);
    setVal('voiceSelfHostModelInput', d.selfHostModel);
    setVal('voiceSelfHostVoiceInput', d.selfHostVoice);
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

    if (voicePresetMoreBtn) {
      voicePresetMoreBtn.disabled = isMicLocked;
      if (isMicLocked) voicePresetMoreBtn.setAttribute('aria-disabled', 'true');
      else voicePresetMoreBtn.removeAttribute('aria-disabled');
    }
    syncPillBgTuneUI();

    const tagMode = getTtsTagMode(state.ttsId);
    const supportsTagPack = tagMode !== 'none';
    const isPromptedTts = supportsTagPack && ttsModelSupportsPrompt(state.ttsId);
    const isNonPromptedTagTts = supportsTagPack && !isPromptedTts;
    const tpOn = Boolean(state.voiceDraft && state.voiceDraft.tagPackEnabled !== false);
    const tp = normalizeTagPack(state.voiceDraft && state.voiceDraft.tagPack);
    const autoTaggingOn = !Boolean(tp.fishOverrideEnabled);
    const tpInteractive = supportsTagPack && tpOn && !isMicLocked;
    const autoToggleInteractive = tpInteractive && isNonPromptedTagTts;
    const customTagInstrInteractive = autoToggleInteractive && !autoTaggingOn;
    const dirInteractive = tpInteractive && isPromptedTts;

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

    // Non-prompted engines (Fish Audio, Eleven v3+, Grok, Mistral): Auto tagging On/Off + Tagging Instructions
    if (tagPackFishOverrideSectionEl) {
      tagPackFishOverrideSectionEl.classList.toggle('tts-hidden', !isNonPromptedTagTts);
    }
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.disabled = !autoToggleInteractive;
      if (!autoToggleInteractive) tagPackFishOverrideToggleBtn.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideToggleBtn.removeAttribute('aria-disabled');
    }
    if (tagPackFishOverrideRowEl) {
      tagPackFishOverrideRowEl.classList.toggle('is-disabled', !customTagInstrInteractive);
    }
    if (tagPackFishOverrideBtnEl) {
      tagPackFishOverrideBtnEl.disabled = !customTagInstrInteractive;
      if (!customTagInstrInteractive) tagPackFishOverrideBtnEl.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideBtnEl.removeAttribute('aria-disabled');
    }

    // Voice Dynamics & 5 Stage sections stay hidden in UI (preserved in code for Auto tagging engine)
    if (tagPackDynamicsSectionEl) {
      tagPackDynamicsSectionEl.classList.add('tts-hidden');
    }
    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (els && els.section) {
        els.section.classList.add('tts-hidden');
      }
    });

    // Prompted engines (Gemini TTS & other prompted OpenRouter TTS): Tagging instructions + Voice Direction
    if (tagPackGeminiSectionEl) {
      tagPackGeminiSectionEl.classList.toggle('tts-hidden', !isPromptedTts);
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

    syncVoiceModelApiUI();
  }

  function syncAudioPanelUI() {
    ensureUnifiedAudioPanelFields();

    const d = state.voiceDraft;
    const prof = getTtsProfile(state.ttsId);
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || null;

    if (voicePresetSelectLabel) {
      voicePresetSelectLabel.textContent = getPresetDisplayName(state.activeVoicePreset);
    }

    ttsSelectLabel.textContent = ttsObj ? ttsObj.name : (state.ttsId || TTS_MODELS[0].name);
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
    const autoTagOn = !Boolean(tp.fishOverrideEnabled);
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.setAttribute('aria-checked', String(autoTagOn));
      const pill = tagPackFishOverrideToggleBtn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', autoTagOn);
    }
    if (tagPackFishOverrideToggleValEl) {
      tagPackFishOverrideToggleValEl.textContent = autoTagOn ? 'On' : 'Off';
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
    refreshVoicePickerIfOpen();

    const hfOn = Boolean(state.handsFree);
    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
    autoTtsBtn.disabled = hfOn || state.micState !== 'idle';
    if (hfOn) autoTtsBtn.setAttribute('aria-disabled', 'true');
    else if (state.micState === 'idle') autoTtsBtn.removeAttribute('aria-disabled');
    const hfBtn = document.getElementById('handsFreeBtn');
    if (hfBtn) {
      hfBtn.classList.toggle('is-active', hfOn);
      hfBtn.setAttribute('aria-pressed', String(hfOn));
    }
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

  function getPersonaAccessLabel(val) {
    const norm = normalizeAiPersonaAccess(val);
    const opts = Array.isArray(AI_PERSONA_ACCESS_OPTIONS) ? AI_PERSONA_ACCESS_OPTIONS : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'off') return 'None';
    if (norm === 'read_write') return 'Write and read';
    return 'Read only';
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
    const linkedVoiceKey = saved.linkedVoice ? resolveVoicePresetKey(saved.linkedVoice) : '';
    if (linkedVoiceKey && state.voicePresets && state.voicePresets[linkedVoiceKey]) {
      selectVoicePresetByKey(linkedVoiceKey, { source });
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

  async function renameActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    const idx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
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

    if (typeof isPersonaNameTaken === 'function' && isPersonaNameTaken(trimmed, idx)) {
      showToast(`Persona "${trimmed}" already exists`);
      return;
    }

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

  function pickDefaultAvailableLlmModelId() {
    const activeModels = (APP.chat && typeof APP.chat.getActiveModels === 'function')
      ? APP.chat.getActiveModels()
      : [];
    const globalModels = Array.isArray(state.chatModels) ? state.chatModels : [];
    const pool = (Array.isArray(activeModels) && activeModels.length > 0) ? activeModels : globalModels;

    if (Array.isArray(pool) && pool.length > 0) {
      const isArgon = (m) => {
        if (!m || !m.id) return false;
        const hay = `${m.id} ${m.label || ''} ${m.fullName || ''}`.toLowerCase();
        return hay.includes('argon');
      };
      const isGemini = (m) => {
        if (!m || !m.id) return false;
        const idL = String(m.id).toLowerCase();
        return idL.startsWith('google/gemini') || idL.includes('gemini');
      };
      const paidArgon = pool.find((m) => isArgon(m) && !m.isFree && !String(m.id).endsWith(':free'));
      if (paidArgon) return paidArgon.id;
      const anyArgon = pool.find(isArgon);
      if (anyArgon) return anyArgon.id;
      const paidGemini = pool.find((m) => isGemini(m) && !m.isFree && !String(m.id).endsWith(':free'));
      if (paidGemini) return paidGemini.id;
      const anyGemini = pool.find(isGemini);
      if (anyGemini) return anyGemini.id;
      if (pool[0] && pool[0].id) return pool[0].id;
    }

    return (typeof state.modelId === 'string' && state.modelId.trim()) ? state.modelId.trim() : '';
  }

  function createNewDefaultPersona() {
    if (state.micState !== 'idle') return;
    if (!Array.isArray(state.personas)) state.personas = [];
    const existingNames = new Set(state.personas.map((_, i) => getPersonaDisplayName(i).toLowerCase()));

    let num = state.personas.length + 1;
    let newName = `Persona ${num}`;
    while (existingNames.has(newName.toLowerCase())) {
      num += 1;
      newName = `Persona ${num}`;
    }

    const defaultModelId = pickDefaultAvailableLlmModelId();
    const freshPersona = normalizePersona({
      id: typeof generatePersonaId === 'function' ? generatePersonaId() : ('p-' + Date.now().toString(36)),
      name: newName,
      instructions: '',
      linkedModel: defaultModelId,
      linkedReasoning: '',
      linkedVoice: '',
      aiHistoryAccess: 'read_write',
      aiPersonaAccess: 'read',
      ttsSpeechMode: 'all',
      loreEnabled: true
    }, 'read_write');

    state.personas.push(freshPersona);
    selectPersonaByIndex(state.personas.length - 1, { source: 'manual' });
    showToast(`Created: ${newName}`);
  }

  function duplicateActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    const idx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
    if (!list[idx]) return;
    const isAct = idx === state.activePersonaIndex;
    const sourceObj = isAct ? (state.personaDraft || list[idx]) : list[idx];
    const sourceId = (sourceObj && sourceObj.id) || (list[idx] && list[idx].id) || '';
    const baseName = getPersonaDisplayName(idx);
    const newName = generateDuplicatePersonaName(baseName);
    const newId = typeof generatePersonaId === 'function' ? generatePersonaId() : ('p-' + Date.now().toString(36));
    const cloned = normalizePersona(
      Object.assign({}, sourceObj, { id: newId, name: newName }),
      (sourceObj && sourceObj.aiHistoryAccess) || getPersonaAiHistoryAccess()
    );
    state.personas.splice(idx, 0, cloned);
    state.activePersonaIndex = idx;
    state.personaDraft = normalizePersona(cloned, cloned.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();
    if (!isAct && APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(cloned, { persist: false });
    }
    if (!isAct && cloned.linkedVoice) {
      const linkedVoiceKey = resolveVoicePresetKey(cloned.linkedVoice);
      if (linkedVoiceKey && state.voicePresets && state.voicePresets[linkedVoiceKey]) {
        selectVoicePresetByKey(linkedVoiceKey, { source: 'manual' });
      }
    }

    if (sourceId && APP.lore && typeof APP.lore.loadTree === 'function' && typeof APP.lore.saveTree === 'function') {
      APP.lore.loadTree(sourceId).then((srcTree) => {
        const hasNodes = Boolean(srcTree && Array.isArray(srcTree.nodes) && srcTree.nodes.length > 0);
        const hasSrc = Boolean(srcTree && typeof srcTree.rawSource === 'string' && srcTree.rawSource.trim());
        if (hasNodes || hasSrc) {
          return APP.lore.saveTree(cloned.id, {
            nodes: hasNodes ? JSON.parse(JSON.stringify(srcTree.nodes)) : [],
            rawSource: hasSrc ? srcTree.rawSource : '',
            bookMeta: srcTree.bookMeta ? Object.assign({}, srcTree.bookMeta) : undefined
          });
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

  function requestDeleteActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length <= 1) return;

    const targetIdx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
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
        const wasActive = targetIdx === state.activePersonaIndex;
        state.personas.splice(targetIdx, 1);
        if (removedId && APP.lore && typeof APP.lore.deleteTree === 'function') {
          APP.lore.deleteTree(removedId);
        }
        if (wasActive) {
          const nextIdx = Math.min(Math.max(0, targetIdx), state.personas.length - 1);
          selectPersonaByIndex(nextIdx);
        } else {
          if (targetIdx < state.activePersonaIndex) {
            state.activePersonaIndex = Math.max(0, state.activePersonaIndex - 1);
          }
          syncPersonaUI();
          persistSettings(true);
        }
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
  let pendingPersonaImportIdx = null;

  function openPersonaCardImportPicker(targetIdx = null) {
    if (state.micState !== 'idle' || personaCardBusy) return;
    ensurePersonaPanelBindings();
    const cardFileInput = document.getElementById('personaCardFileInput');
    if (!cardFileInput) return;
    pendingPersonaImportIdx = Number.isInteger(targetIdx) ? targetIdx : null;
    cardFileInput.value = '';
    cardFileInput.click();
  }

  /* =========================================================================
     BOSSBUCKET OPTICAL PASSPORT EXPORT PREVIEW & UNIFIED IMPORT REPORT MODALS
     ========================================================================= */
  let cardExportState = null;
  let cardExportModalBound = false;
  let cardImportReportState = null;
  let cardImportReportBound = false;

  function isCardExportModalOpen() {
    const modal = document.getElementById('cardExportModal');
    return Boolean(modal && modal.classList.contains('open'));
  }

  function closeCardExportModal() {
    const backdrop = document.getElementById('cardExportBackdrop');
    const modal = document.getElementById('cardExportModal');
    if (backdrop) {
      backdrop.classList.remove('visible');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    cardExportState = null;
  }

  function isCardImportReportOpen() {
    const modal = document.getElementById('cardImportReportModal');
    return Boolean(modal && modal.classList.contains('open'));
  }

  function closeCardImportReportModal() {
    const backdrop = document.getElementById('cardImportReportBackdrop');
    const modal = document.getElementById('cardImportReportModal');
    if (backdrop) {
      backdrop.classList.remove('visible');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    cardImportReportState = null;
  }

  function triggerBlobDownload(blob, filename) {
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
    }, 4500);
  }

  async function renderCardExportPreview() {
    if (!cardExportState || !APP.cardCodec) return;
    const canvas = document.getElementById('cardExportCanvas');
    const pngStatusEl = document.getElementById('cardExportPngStatus');
    const barStatusEl = document.getElementById('cardExportBarStatus');
    const sampleRowEl = document.getElementById('cardExportSampleRow');
    const sampleStatusEl = document.getElementById('cardExportSampleStatus');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    const pngBtn = document.getElementById('cardExportPngBtn');
    if (!canvas) return;

    const st = cardExportState;
    const hasCustomCover = Boolean(st.customCoverImg);
    const hasAvatarSlot = Boolean(st.avatarImg && hasCustomCover);
    const hasPillSlot = Boolean(st.pillImg);

    const payload = await APP.cardCodec.buildCardPayload(st.persona, {
      loreTree: st.loreTree,
      voicePreset: st.voicePreset,
      sampleRefs: st.sampleRefs,
      hasAvatarSlot,
      hasPillSlot
    });
    st.payload = payload;

    const { budget } = await APP.cardCodec.renderPassportToCanvas(canvas, payload, {
      coverImg: st.customCoverImg || st.avatarImg || null,
      avatarImg: st.avatarImg || null,
      pillImg: st.pillImg || null,
      hasAvatarSlot,
      hasPillSlot
    });
    st.budget = budget;

    if (pngStatusEl) {
      const nodeCount = st.loreTree && Array.isArray(st.loreTree.nodes) ? st.loreTree.nodes.length : 0;
      pngStatusEl.textContent = nodeCount > 0 ? `100% · ${nodeCount} lore nodes` : '100% · Full card';
    }
    if (barStatusEl) {
      barStatusEl.classList.toggle('is-warn', Boolean(budget.loreTruncated || budget.opticalOverflow));
      if (budget.opticalOverflow) {
        barStatusEl.textContent = `Overflow (${budget.fillPercent}%) · Send as File`;
      } else if (budget.loreTruncated) {
        barStatusEl.textContent = `${budget.fillPercent}% · ${budget.keptLoreBlocks}/${budget.totalLoreBlocks} blocks`;
      } else {
        barStatusEl.textContent = `${budget.fillPercent}% · TG / Photos OK`;
      }
    }

    const sampleCount = Array.isArray(st.voiceSamples) ? st.voiceSamples.length : 0;
    if (sampleRowEl) sampleRowEl.hidden = sampleCount === 0;
    if (sampleStatusEl && sampleCount > 0) {
      sampleStatusEl.textContent = sampleCount === 1
        ? (st.voiceSamples[0].name || '1 MP3 file')
        : `${sampleCount} audio files`;
    }
    if (bundleBtn) {
      bundleBtn.hidden = sampleCount === 0;
      bundleBtn.textContent = sampleCount > 1 ? `Export PNG + ${sampleCount} MP3` : 'Export PNG + MP3';
    }
    if (pngBtn) {
      pngBtn.classList.toggle('is-primary', sampleCount === 0);
      pngBtn.textContent = sampleCount > 0 ? 'PNG Only' : 'Export PNG';
    }
  }

  async function executeCardPassportExport(includeSamples) {
    if (!cardExportState || !APP.cardCodec || cardExportState.exporting) return;
    const st = cardExportState;
    st.exporting = true;
    const pngBtn = document.getElementById('cardExportPngBtn');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    if (pngBtn) pngBtn.disabled = true;
    if (bundleBtn) bundleBtn.disabled = true;

    try {
      const canvas = document.getElementById('cardExportCanvas');
      const hasCustomCover = Boolean(st.customCoverImg);
      const hasAvatarSlot = Boolean(st.avatarImg && hasCustomCover);
      const hasPillSlot = Boolean(st.pillImg);

      const encoded = await APP.cardCodec.encodePassportPng(st.payload, {
        canvas,
        coverImg: st.customCoverImg || st.avatarImg || null,
        avatarImg: st.avatarImg || null,
        pillImg: st.pillImg || null,
        hasAvatarSlot,
        hasPillSlot,
        sourcePersona: st.persona,
        loreTree: st.loreTree,
        includeCcv3: true
      });

      const slug = (APP.lore && typeof APP.lore.slugifyId === 'function')
        ? APP.lore.slugifyId(st.persona && st.persona.name, 'persona')
        : 'persona';
      const pngName = `${slug}-card.png`;

      const filesToShare = [];
      const downloadItems = [{ blob: encoded.blob, name: pngName }];

      if (typeof File !== 'undefined') {
        filesToShare.push(new File([encoded.blob], pngName, { type: 'image/png' }));
      }

      if (includeSamples && Array.isArray(st.voiceSamples) && st.voiceSamples.length > 0 && APP.media && typeof APP.media.dataUrlToBlob === 'function') {
        for (let i = 0; i < st.voiceSamples.length; i++) {
          const smp = st.voiceSamples[i];
          if (!smp || !smp.dataUrl) continue;
          const parsed = APP.media.dataUrlToBlob(smp.dataUrl, 'audio/mpeg');
          if (!parsed || !parsed.blob) continue;
          const ext = parsed.mimeType.includes('wav') ? 'wav' : 'mp3';
          const rawSmpName = (smp.name && smp.name.trim()) ? smp.name.trim() : `${slug}-voice-${i + 1}.${ext}`;
          downloadItems.push({ blob: parsed.blob, name: rawSmpName });
          if (typeof File !== 'undefined') {
            filesToShare.push(new File([parsed.blob], rawSmpName, { type: parsed.mimeType || 'audio/mpeg' }));
          }
        }
      }

      const ua = navigator.userAgent || '';
      const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      let shared = false;

      if (isMobileTouch && typeof navigator.share === 'function' && filesToShare.length > 0) {
        try {
          if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: filesToShare })) {
            await navigator.share({ files: filesToShare, title: pngName });
            shared = true;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            return;
          }
        }
      }

      if (!shared) {
        for (let i = 0; i < downloadItems.length; i++) {
          const item = downloadItems[i];
          setTimeout(() => triggerBlobDownload(item.blob, item.name), i * 260);
        }
      }

      closeCardExportModal();
      showToast(downloadItems.length > 1 ? `Exported PNG + ${downloadItems.length - 1} MP3` : `Exported ${pngName}`);
    } catch (err) {
      showToast(err && err.message ? err.message : 'Export failed');
    } finally {
      if (cardExportState) cardExportState.exporting = false;
      if (pngBtn) pngBtn.disabled = false;
      if (bundleBtn) bundleBtn.disabled = false;
    }
  }

  function ensureCardExportModalBindings() {
    if (cardExportModalBound) return;
    cardExportModalBound = true;

    const backdrop = document.getElementById('cardExportBackdrop');
    const cancelBtn = document.getElementById('cardExportCancelBtn');
    const pngBtn = document.getElementById('cardExportPngBtn');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    const coverBtn = document.getElementById('cardExportCoverBtn');
    const coverInput = document.getElementById('cardExportCoverInput');

    if (backdrop) backdrop.addEventListener('click', closeCardExportModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeCardExportModal);
    if (pngBtn) pngBtn.addEventListener('click', () => executeCardPassportExport(false));
    if (bundleBtn) bundleBtn.addEventListener('click', () => executeCardPassportExport(true));

    if (coverBtn && coverInput) {
      coverBtn.addEventListener('click', () => {
        if (!cardExportState || cardExportState.exporting) return;
        coverInput.value = '';
        coverInput.click();
      });
      coverInput.addEventListener('change', async () => {
        const file = coverInput.files && coverInput.files[0];
        coverInput.value = '';
        if (!file || !cardExportState || !APP.cardCodec) return;
        try {
          const img = await APP.cardCodec.loadImageFromBlob(file);
          cardExportState.customCoverImg = img;
          await renderCardExportPreview();
          showToast('Cover updated');
        } catch (_) {
          showToast('Failed to load cover image');
        }
      });
    }
  }

  async function openCardExportModal(targetIdx = null) {
    if (state.micState !== 'idle') return;
    if (!APP.cardCodec || typeof APP.cardCodec.encodePassportPng !== 'function') {
      exportActivePersonaV2Json(targetIdx);
      return;
    }

    ensureCardExportModalBindings();
    closePopover();
    closeVoicePresetContextMenu();
    closePersonaPicker();

    const list = Array.isArray(state.personas) ? state.personas : [];
    const useIndexed = Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex;
    const rawPersona = useIndexed ? list[targetIdx] : (state.personaDraft || getActivePersona());
    if (!rawPersona) return;

    const persona = normalizePersona(rawPersona, rawPersona.aiHistoryAccess);
    const pid = persona.id || getActivePersonaId();
    const loreTree = (pid && APP.lore && typeof APP.lore.loadTree === 'function')
      ? await APP.lore.loadTree(pid)
      : (useIndexed ? null : getActiveLoreTreeSync());

    ensureVoicePresetsNormalized(state.voicePresets);
    let voicePreset = null;
    let voiceSamples = [];
    if (persona.linkedVoice) {
      const entry = findVoicePresetEntry(persona.linkedVoice);
      if (entry && entry.preset) {
        voicePreset = Object.assign({}, entry.preset, {
          name: getPresetDisplayName(entry.key)
        });
        voiceSamples = Array.isArray(entry.preset.samples) ? entry.preset.samples.slice() : [];
      }
    }
    const sampleRefs = voiceSamples.length > 0 ? await computeVoiceSampleRefs(voiceSamples) : [];

    const avatarImg = (persona.avatar && persona.avatar.dataUrl)
      ? await APP.cardCodec.loadImageFromDataUrl(persona.avatar.dataUrl)
      : null;
    const pillImg = (persona.pillBg && persona.pillBg.dataUrl)
      ? await APP.cardCodec.loadImageFromDataUrl(persona.pillBg.dataUrl)
      : null;

    cardExportState = {
      persona,
      loreTree,
      voicePreset,
      voiceSamples,
      sampleRefs,
      avatarImg,
      pillImg,
      customCoverImg: null,
      payload: null,
      budget: null,
      exporting: false
    };

    const titleEl = document.getElementById('cardExportTitle');
    if (titleEl) {
      titleEl.textContent = `Export · ${persona.name || 'Character'}`;
    }

    const backdrop = document.getElementById('cardExportBackdrop');
    const modal = document.getElementById('cardExportModal');
    if (backdrop) {
      backdrop.classList.add('visible');
      backdrop.setAttribute('aria-hidden', 'false');
    }
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }

    try {
      await renderCardExportPreview();
    } catch (err) {
      showToast(err && err.message ? err.message : 'Preview render failed');
    }
  }

  function renderCardImportReportList() {
    const listEl = document.getElementById('cardImportReportList');
    const attachBtn = document.getElementById('cardImportAttachMp3Btn');
    if (!listEl || !cardImportReportState) return;

    const items = cardImportReportState.items || [];
    listEl.innerHTML = '';
    items.forEach((it) => {
      const row = document.createElement('div');
      row.className = `card-import-report-row${it.kind === 'warn' ? ' is-warn' : (it.kind === 'ok' ? ' is-ok' : '')}`;
      row.innerHTML = `
        <span class="card-import-report-k">${escapeHtml(it.label || '')}</span>
        <span class="card-import-report-v">${escapeHtml(it.value || '')}</span>
        ${it.sub ? `<span class="card-import-report-sub">${escapeHtml(it.sub)}</span>` : ''}
      `;
      listEl.appendChild(row);
    });

    const hasMissing = Boolean(cardImportReportState.voiceKey && Array.isArray(cardImportReportState.missingSamples) && cardImportReportState.missingSamples.length > 0);
    if (attachBtn) {
      attachBtn.hidden = !hasMissing;
      if (hasMissing) {
        const cnt = cardImportReportState.missingSamples.length;
        attachBtn.textContent = cnt > 1 ? `Attach MP3 Samples (${cnt})` : 'Attach MP3 Sample';
      }
    }
  }

  function ensureCardImportReportBindings() {
    if (cardImportReportBound) return;
    cardImportReportBound = true;

    const backdrop = document.getElementById('cardImportReportBackdrop');
    const doneBtn = document.getElementById('cardImportReportDoneBtn');
    const attachBtn = document.getElementById('cardImportAttachMp3Btn');
    const sampleInput = document.getElementById('cardImportSampleInput');

    if (backdrop) backdrop.addEventListener('click', closeCardImportReportModal);
    if (doneBtn) doneBtn.addEventListener('click', closeCardImportReportModal);

    if (attachBtn && sampleInput) {
      attachBtn.addEventListener('click', () => {
        if (!cardImportReportState || !cardImportReportState.voiceKey) return;
        sampleInput.value = '';
        // Synchronous click inside live tap gesture (iOS Safari compliant)
        sampleInput.click();
      });

      sampleInput.addEventListener('change', async () => {
        const files = sampleInput.files ? Array.from(sampleInput.files) : [];
        sampleInput.value = '';
        if (!files.length || !cardImportReportState || !cardImportReportState.voiceKey) return;

        const vKey = cardImportReportState.voiceKey;
        const vp = state.voicePresets && state.voicePresets[vKey];
        if (!vp) return;

        if (!Array.isArray(vp.samples)) vp.samples = [];
        let attachedCount = 0;

        for (let i = 0; i < files.length && vp.samples.length < MAX_VOICE_SAMPLES; i++) {
          const f = files[i];
          if (!f || f.size > MAX_VOICE_SAMPLE_BYTES) continue;
          const mime = (f.type || '').toLowerCase();
          if (!mime.startsWith('audio/') && !/\.(?:mp3|wav|m4a|ogg|aac)$/i.test(f.name || '')) continue;
          try {
            const dataUrl = await readAudioFileAsDataUrl(f);
            if (!/^data:audio\//i.test(dataUrl)) continue;
            vp.samples.push({
              id: 'smp-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
              name: f.name || `sample-${vp.samples.length + 1}.mp3`,
              size: f.size || 0,
              dataUrl
            });
            attachedCount += 1;
          } catch (_) {}
        }

        if (attachedCount > 0) {
          if (state.activeVoicePreset === vKey && state.voiceDraft) {
            state.voiceDraft.samples = vp.samples.map((s) => Object.assign({}, s));
          }
          cardImportReportState.missingSamples = [];
          cardImportReportState.items = cardImportReportState.items.map((it) => {
            if (it.id === 'sample') {
              return {
                id: 'sample',
                kind: 'ok',
                label: 'Voice Sample',
                value: `Attached ${attachedCount} audio ${attachedCount === 1 ? 'file' : 'files'}`,
                sub: 'Saved to linked voice preset.'
              };
            }
            return it;
          });
          syncAudioPanelUI();
          persistSettings(true);
          renderCardImportReportList();
          showToast(`Attached ${attachedCount} audio ${attachedCount === 1 ? 'sample' : 'samples'}`);
        } else {
          showToast('Select a valid MP3/WAV file (max 6 MB)');
        }
      });
    }
  }

  function openCardImportReportModal(opts) {
    ensureCardImportReportBindings();
    cardImportReportState = {
      title: (opts && opts.title) || 'Import Report',
      items: (opts && Array.isArray(opts.items)) ? opts.items.slice() : [],
      voiceKey: (opts && opts.voiceKey) || '',
      missingSamples: (opts && Array.isArray(opts.missingSamples)) ? opts.missingSamples.slice() : []
    };

    const titleEl = document.getElementById('cardImportReportTitle');
    if (titleEl) titleEl.textContent = cardImportReportState.title;
    renderCardImportReportList();

    const backdrop = document.getElementById('cardImportReportBackdrop');
    const modal = document.getElementById('cardImportReportModal');
    if (backdrop) {
      backdrop.classList.add('visible');
      backdrop.setAttribute('aria-hidden', 'false');
    }
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  async function applyBbckPassportImport(res) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const incomingId = typeof res.personaId === 'string' ? res.personaId.trim() : '';
    const existingIdx = incomingId ? list.findIndex((p) => p && p.id === incomingId) : -1;

    let targetIdx = -1;
    let mode = 'new'; // 'update' | 'new' | 'reuse_empty'
    let preservedTransport = null;

    if (existingIdx !== -1) {
      const existingName = getPersonaDisplayName(existingIdx);
      let shouldUpdate = false;
      if (APP.modal && typeof APP.modal.openConfirm === 'function') {
        shouldUpdate = await APP.modal.openConfirm({
          title: 'Persona Already Exists',
          message: `"${existingName}" matches this card ID. Update it in place (keeps local API/Self-Host settings) or import as a separate copy?`,
          confirmLabel: 'Update',
          cancelLabel: 'Import as Copy',
          danger: false
        });
      }
      if (shouldUpdate) {
        mode = 'update';
        targetIdx = existingIdx;
        const ex = list[existingIdx];
        preservedTransport = {
          linkedModel: ex.linkedModel || '',
          linkedReasoning: ex.linkedReasoning || '',
          customModelEnabled: Boolean(ex.customModelEnabled),
          customApiEnabled: Boolean(ex.customApiEnabled),
          customApiProvider: ex.customApiProvider || 'auto',
          customApiKey: ex.customApiKey || '',
          customApiModel: ex.customApiModel || '',
          customApiReasoning: ex.customApiReasoning || '',
          selfHostEnabled: Boolean(ex.selfHostEnabled),
          selfHostUrl: ex.selfHostUrl || '',
          selfHostApiKey: ex.selfHostApiKey || '',
          selfHostModel: ex.selfHostModel || '',
          selfHostManualModel: ex.selfHostManualModel || '',
          selfHostReasoning: ex.selfHostReasoning || '',
          aiHistoryAccess: ex.aiHistoryAccess,
          aiPersonaAccess: ex.aiPersonaAccess
        };
      } else {
        mode = 'new';
      }
    } else {
      // Reuse active slot only if it is completely untouched/empty
      const curActive = list[state.activePersonaIndex];
      const isBlankSlot = Boolean(
        curActive &&
        !String(curActive.name || '').trim() &&
        !String(curActive.instructions || '').trim() &&
        !String(curActive.firstMes || '').trim() &&
        !curActive.avatar &&
        !curActive.pillBg
      );
      if (isBlankSlot) {
        mode = 'reuse_empty';
        targetIdx = state.activePersonaIndex;
      }
    }

    const reportItems = [];
    let resolvedLinkedModel = preservedTransport ? preservedTransport.linkedModel : '';
    let resolvedLinkedReasoning = preservedTransport ? preservedTransport.linkedReasoning : '';

    // 1. Match locked LLM model against receiver's current active API key catalog (strictly name-only, zero endpoints/keys)
    if (res.lockedModel && res.lockedModel.name) {
      const activeModels = (APP.chat && typeof APP.chat.getActiveModels === 'function')
        ? APP.chat.getActiveModels()
        : (Array.isArray(state.chatModels) ? state.chatModels : []);
      const match = (APP.cardCodec && typeof APP.cardCodec.matchLlmModel === 'function')
        ? APP.cardCodec.matchLlmModel(res.lockedModel.name, activeModels)
        : { status: 'miss', matchedId: null, matchedModel: null };

      if (match.matchedId) {
        resolvedLinkedModel = match.matchedId;
        const rawReason = normalizeLockReasoning(res.lockedModel.reasoning);
        if (rawReason && match.matchedModel && APP.chat && typeof APP.chat.coerceThinking === 'function') {
          resolvedLinkedReasoning = APP.chat.coerceThinking(match.matchedModel, rawReason);
        } else {
          resolvedLinkedReasoning = rawReason;
        }
        if (match.status === 'family') {
          reportItems.push({
            id: 'llm',
            kind: 'info',
            label: 'LLM Substituted',
            value: `${res.lockedModel.name} → ${match.matchedId}`,
            sub: 'Exact model unavailable on current API key; matched closest model in same family.'
          });
        }
      } else {
        if (!preservedTransport) {
          resolvedLinkedModel = '';
          resolvedLinkedReasoning = '';
        }
        reportItems.push({
          id: 'llm',
          kind: 'warn',
          label: 'Recommended LLM',
          value: res.lockedModel.name,
          sub: 'Not found on your current API key. Using your active chat model instead.'
        });
      }
    }

    // 2. Import / link voice preset by voice.id + check TTS availability & missing MP3 samples
    let resolvedLinkedVoiceId = '';
    let importedVoiceKey = '';
    let missingSamples = [];

    if (res.voiceData && typeof res.voiceData === 'object') {
      const voiceRes = await resolveImportedVoicePreset(res.voiceData);
      if (voiceRes) {
        resolvedLinkedVoiceId = voiceRes.id;
        importedVoiceKey = voiceRes.key;
        missingSamples = Array.isArray(voiceRes.missingSamples) ? voiceRes.missingSamples : [];

        if (voiceRes.ttsRecommended && APP.cardCodec && typeof APP.cardCodec.matchTtsModel === 'function') {
          const ttsCheck = APP.cardCodec.matchTtsModel(voiceRes.ttsRecommended);
          if (!ttsCheck.available) {
            reportItems.push({
              id: 'tts',
              kind: 'warn',
              label: 'Recommended TTS',
              value: ttsCheck.modelName || voiceRes.ttsRecommended,
              sub: ttsCheck.reason || 'Voice preset saved & linked, but this TTS engine requires an API key.'
            });
          }
        }

        if (missingSamples.length > 0) {
          const names = missingSamples.map((s) => s.name).join(', ');
          reportItems.push({
            id: 'sample',
            kind: 'warn',
            label: 'Voice Sample Needed',
            value: names,
            sub: 'Tap below to attach the exported MP3 file for this voice.'
          });
        }
      }
    }

    if (res.stats && res.stats.loreTruncated) {
      reportItems.push({
        id: 'optical',
        kind: 'warn',
        label: 'Optical Photo Transfer',
        value: 'Lore was trimmed to fit compressed photo bar',
        sub: 'Send the PNG as a File (uncompressed) for 100% full lore transfer.'
      });
    }

    // 3. Assemble & save persona
    const finalId = mode === 'update'
      ? incomingId
      : (mode === 'reuse_empty' ? (incomingId || list[targetIdx].id || generatePersonaId()) : ((incomingId && existingIdx === -1) ? incomingId : generatePersonaId()));

    const mergedRaw = Object.assign(
      {},
      res.personaPatch,
      preservedTransport || {},
      {
        id: finalId,
        linkedModel: resolvedLinkedModel,
        linkedReasoning: resolvedLinkedReasoning,
        linkedVoice: resolvedLinkedVoiceId
      }
    );

    const excludeForName = mode === 'new' ? -1 : targetIdx;
    if (typeof makeUniquePersonaName === 'function') {
      mergedRaw.name = makeUniquePersonaName(
        mergedRaw.name || (res.personaPatch && res.personaPatch.name) || 'Persona',
        excludeForName,
        state.personas,
        64
      );
    }

    const normalized = normalizePersona(mergedRaw, mergedRaw.aiHistoryAccess, mergedRaw.aiPersonaAccess);
    if (mode === 'new') {
      state.personas.push(normalized);
      targetIdx = state.personas.length - 1;
    } else {
      state.personas[targetIdx] = normalized;
    }

    state.activePersonaIndex = targetIdx;
    state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    // 4. Save Lore Tree (and reset stale chatLoreStates on update)
    const nodes = Array.isArray(res.nodes) ? res.nodes : [];
    const rawSource = typeof res.rawSource === 'string' ? res.rawSource : '';
    if (nodes.length > 0 || rawSource.trim()) {
      await APP.lore.saveTree(normalized.id, {
        nodes,
        rawSource,
        bookMeta: res.bookMeta || undefined
      });
    } else {
      await APP.lore.deleteTree(normalized.id);
    }
    if (mode === 'update') {
      state.chatLoreStates = {};
    }

    // 5. Apply endpoint & linked voice immediately
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(normalized, { persist: false });
    }
    if (importedVoiceKey && state.voicePresets && state.voicePresets[importedVoiceKey]) {
      selectVoicePresetByKey(importedVoiceKey, { source: 'manual' });
    }

    syncPersonaUI();
    syncAudioPanelUI();
    persistSettings(true);

    // If active chat is empty, render starter greeting right away
    const activeChat = core.getActiveChat ? core.getActiveChat() : null;
    if (activeChat && Array.isArray(activeChat.messages) && activeChat.messages.length === 0 && APP.feed && typeof APP.feed.render === 'function') {
      if (activeChat.meta && activeChat.meta.greetingCleared) {
        delete activeChat.meta.greetingCleared;
      }
      APP.feed.render(false);
    }

    if (reportItems.length > 0) {
      openCardImportReportModal({
        title: `Imported · ${normalized.name || 'Character'}`,
        items: reportItems,
        voiceKey: importedVoiceKey,
        missingSamples
      });
    } else {
      const parts = [mode === 'update' ? `Updated ${normalized.name}` : `Imported ${normalized.name}`];
      if (res.source === 'optical') parts.push('optical');
      if (nodes.length > 0) parts.push(`${nodes.length} lore`);
      if (importedVoiceKey) parts.push(`voice: ${getPresetDisplayName(importedVoiceKey)}`);
      showToast(parts.join(' · '));
    }
  }

  async function handlePersonaCardFilePicked(file, targetIdx = null) {
    if (!file || state.micState !== 'idle' || personaCardBusy) return;
    if (!APP.lore || typeof APP.lore.parseImportFile !== 'function') {
      showToast('Card importer unavailable');
      return;
    }

    const list = Array.isArray(state.personas) ? state.personas : [];
    if (Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex) {
      selectPersonaByIndex(targetIdx, { source: 'manual' });
    }

    personaCardBusy = true;
    const spinnerImportBtn = document.getElementById('oledSpinnerLeftBtn-import');
    if (spinnerImportBtn) {
      spinnerImportBtn.disabled = true;
      spinnerImportBtn.setAttribute('aria-disabled', 'true');
    }

    try {
      const pid = getActivePersonaId();
      const curMode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
      const res = await APP.lore.parseImportFile(file, {
        charName: (state.personaDraft && (state.personaDraft.nickname || state.personaDraft.name)) || '',
        mode: curMode
      });

      if (res.kind === 'bbck' && res.personaPatch) {
        await applyBbckPassportImport(res);
      } else if (res.kind === 'card' && res.personaPatch) {
        const idx = state.activePersonaIndex;
        const base = state.personaDraft || getActivePersona() || normalizePersona(null);
        const mergedRaw = Object.assign({}, base, res.personaPatch, {
          id: pid || base.id,
          linkedVoice: base.linkedVoice || '',
          aiHistoryAccess: getPersonaAiHistoryAccess(),
          aiPersonaAccess: getPersonaAiPersonaAccess()
        });
        if (!res.personaPatch.avatar && base.avatar) mergedRaw.avatar = base.avatar;
        if (!res.personaPatch.pillBg && base.pillBg) mergedRaw.pillBg = base.pillBg;
        if (typeof makeUniquePersonaName === 'function') {
          mergedRaw.name = makeUniquePersonaName(
            mergedRaw.name || getPersonaDisplayName(idx),
            idx,
            state.personas,
            64
          );
        }

        const normalized = normalizePersona(mergedRaw, mergedRaw.aiHistoryAccess, mergedRaw.aiPersonaAccess);
        state.personas[idx] = normalized;
        state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess);
        state.aiHistoryAccess = getPersonaAiHistoryAccess();

        const nodes = Array.isArray(res.nodes) ? res.nodes : [];
        const rawSource = typeof res.rawSource === 'string'
          ? res.rawSource
          : (nodes.length > 0 && typeof APP.lore.serializeNodesToSource === 'function'
            ? APP.lore.serializeNodesToSource(nodes)
            : '');
        if (nodes.length > 0 || rawSource.trim()) {
          await APP.lore.saveTree(normalized.id, {
            nodes,
            rawSource,
            bookMeta: res.bookMeta || undefined
          });
        } else {
          await APP.lore.deleteTree(normalized.id);
        }

        syncPersonaUI();
        persistSettings(true);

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
        const incomingSource = typeof res.rawSource === 'string' && res.rawSource.trim()
          ? res.rawSource.trim()
          : (typeof APP.lore.serializeNodesToSource === 'function' ? APP.lore.serializeNodesToSource(newNodes) : '');
        if (newNodes.length === 0 && !incomingSource) {
          showToast('No lore entries found in file');
          return;
        }
        const existingTree = await APP.lore.loadTree(pid);
        const existingNodes = existingTree && Array.isArray(existingTree.nodes) ? existingTree.nodes : [];
        const existingSource = existingTree && typeof existingTree.rawSource === 'string' && existingTree.rawSource.trim()
          ? existingTree.rawSource.trim()
          : (existingNodes.length > 0 && typeof APP.lore.serializeNodesToSource === 'function'
            ? APP.lore.serializeNodesToSource(existingNodes)
            : '');
        const combinedNodes = existingNodes.concat(newNodes);
        const combinedSource = [existingSource, incomingSource].filter(Boolean).join('\n\n');
        await APP.lore.saveTree(pid, {
          nodes: combinedNodes,
          rawSource: combinedSource,
          bookMeta: res.bookMeta || (existingTree && existingTree.bookMeta) || undefined
        });
        renderPersonaLoreList();
        showToast(`Added ${newNodes.length} ${newNodes.length === 1 ? 'node' : 'nodes'}`);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : 'Import failed');
    } finally {
      personaCardBusy = false;
      if (spinnerImportBtn) {
        spinnerImportBtn.disabled = false;
        spinnerImportBtn.removeAttribute('aria-disabled');
      }
    }
  }

  async function exportActivePersonaV2Json(targetIdx = null) {
    if (state.micState !== 'idle') return;
    if (!APP.lore || typeof APP.lore.exportPersonaAsV2Json !== 'function') return;

    const list = Array.isArray(state.personas) ? state.personas : [];
    const useIndexed = Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex;
    const targetPersona = useIndexed ? list[targetIdx] : state.personaDraft;
    const pid = useIndexed
      ? ((targetPersona && typeof targetPersona.id === 'string') ? targetPersona.id.trim() : '')
      : getActivePersonaId();
    const tree = (pid && typeof APP.lore.loadTree === 'function')
      ? await APP.lore.loadTree(pid)
      : (useIndexed ? { version: 1, personaId: pid, updatedAt: 0, nodes: [] } : getActiveLoreTreeSync());
    const v2 = APP.lore.exportPersonaAsV2Json(targetPersona, tree);
    if (!v2) return;

    const jsonStr = JSON.stringify(v2, null, 2);
    const slug = (typeof APP.lore.slugifyId === 'function'
      ? APP.lore.slugifyId(targetPersona && targetPersona.name, 'persona')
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

  function getEffectiveLoreSourceText(tree) {
    if (!tree || typeof tree !== 'object') return '';
    if (typeof tree.rawSource === 'string' && tree.rawSource.trim()) {
      return tree.rawSource;
    }
    if (Array.isArray(tree.nodes) && tree.nodes.length > 0 && APP.lore && typeof APP.lore.serializeNodesToSource === 'function') {
      return APP.lore.serializeNodesToSource(tree.nodes);
    }
    return '';
  }

  async function openPersonaLoreSourceEditor() {
    if (state.micState !== 'idle' || !APP.lore || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const tree = await APP.lore.loadTree(pid);
    const currentSource = getEffectiveLoreSourceText(tree);

    const nextVal = await APP.modal.openTextEditor({
      title: 'Lore Source',
      fieldType: 'instructions',
      multiline: true,
      value: currentSource,
      placeholder: 'Paste raw lore or ::: Title | key1, key2 ::: blocks...\nNever sent raw to LLM — tap "Turn to Dynamic Lore" to build nodes.',
      trim: false,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const cleaned = String(nextVal).replace(/\r\n/g, '\n');
    const nodes = tree && Array.isArray(tree.nodes) ? tree.nodes : [];
    await APP.lore.saveTree(pid, {
      nodes,
      rawSource: cleaned,
      bookMeta: tree && tree.bookMeta ? tree.bookMeta : undefined
    });
    renderPersonaLoreList();
    showToast(cleaned.trim() ? 'Lore source saved' : 'Lore source cleared');
  }

  async function handleBuildDynamicLoreFromSource() {
    if (state.micState !== 'idle' || personaCardBusy || !APP.lore) return;
    if (typeof APP.lore.compileSourceToNodes !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const tree = await APP.lore.loadTree(pid);
    const rawSource = getEffectiveLoreSourceText(tree).trim();
    if (!rawSource) {
      showToast('Lore source is empty');
      return;
    }

    const charName = (state.personaDraft && (state.personaDraft.nickname || state.personaDraft.name)) || '';
    const compiled = APP.lore.compileSourceToNodes(rawSource, { charName });
    if (!Array.isArray(compiled) || compiled.length === 0) {
      showToast('No lore blocks found');
      return;
    }

    const canonicalSource = typeof APP.lore.serializeNodesToSource === 'function'
      ? APP.lore.serializeNodesToSource(compiled)
      : rawSource;

    await APP.lore.saveTree(pid, {
      nodes: compiled,
      rawSource: canonicalSource,
      bookMeta: tree && tree.bookMeta ? tree.bookMeta : undefined
    });
    if (state.personaDraft && state.personaDraft.loreEnabled === false) {
      state.personaDraft.loreEnabled = true;
      syncPersonaUI();
      persistSettings();
    } else {
      renderPersonaLoreList();
    }
    showToast(`Built ${compiled.length} dynamic ${compiled.length === 1 ? 'node' : 'nodes'}`);
  }

  function handleClearLoreTree() {
    if (state.micState !== 'idle' || !APP.lore) return;
    const pid = getActivePersonaId();
    const tree = getActiveLoreTreeSync();
    const nodeCount = tree && Array.isArray(tree.nodes) ? tree.nodes.length : 0;
    const hasSource = Boolean(getEffectiveLoreSourceText(tree).trim());
    if (!pid || (nodeCount === 0 && !hasSource)) {
      showToast('Lore is already empty');
      return;
    }
    openConfirmDialog({
      title: nodeCount > 0 ? `Clear ${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'}?` : 'Clear Lore Source?',
      subtitle: 'Lore source and all dynamic nodes for this persona will be deleted.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Clear',
      danger: true,
      onConfirm: async () => {
        await APP.lore.deleteTree(pid);
        renderPersonaLoreList();
        showToast('Lore cleared');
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-constant') {
      node.constant = !node.constant;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-hidden') {
      node.hidden = !node.hidden;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'cycle-logic') {
      const order = ['and_any', 'and_all', 'not_any', 'not_all'];
      const curI = order.indexOf(node.selectiveLogic);
      node.selectiveLogic = order[(curI + 1) % order.length];
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      showToast(`Selective logic: ${node.selectiveLogic.toUpperCase().replace('_', ' ')}`);
      return;
    }
    if (action === 'toggle-regex') {
      node.useRegex = !node.useRegex;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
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
        const nextSource = typeof APP.lore.serializeNodesToSource === 'function'
          ? APP.lore.serializeNodesToSource(nextNodes)
          : (tree.rawSource || '');
        await APP.lore.saveTree(pid, { nodes: nextNodes, rawSource: nextSource, bookMeta: tree.bookMeta });
        renderPersonaLoreList();
        showToast(`Deleted: ${node.title}`);
      }
    });
  }

  function renderPersonaLoreList() {
    const listEl = document.getElementById('personaLoreNodesList');
    const nodesCountEl = document.getElementById('personaLoreNodesCount');
    const clearBtn = document.getElementById('personaLoreClearBtn');
    const buildBtn = document.getElementById('personaLoreBuildBtn');
    const sourceBtn = document.getElementById('personaLoreSourceBtn');
    const sourcePreviewEl = document.getElementById('personaLoreSourcePreview');
    const tree = getActiveLoreTreeSync();
    const nodes = tree && Array.isArray(tree.nodes) ? tree.nodes : [];
    const rawSource = getEffectiveLoreSourceText(tree);
    const hasSource = Boolean(rawSource && rawSource.trim());

    if (nodesCountEl) {
      nodesCountEl.textContent = String(nodes.length);
    }
    if (sourcePreviewEl) {
      const oneLine = hasSource ? rawSource.replace(/\s*\n+\s*/g, ' ').trim().slice(0, 120) : '';
      sourcePreviewEl.textContent = oneLine || 'None';
      if (sourceBtn) {
        sourceBtn.classList.toggle('is-placeholder', !oneLine);
      }
    }
    if (buildBtn) {
      buildBtn.disabled = !hasSource;
    }
    if (clearBtn) {
      clearBtn.disabled = nodes.length === 0 && !hasSource;
    }
    if (!listEl) return;

    listEl.innerHTML = '';
    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lore-node-empty';
      empty.textContent = 'No active nodes yet. Import a card or edit Lore Source and tap Turn to Dynamic Lore.';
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

    const nextLinkedKey = normalized.linkedVoice ? resolveVoicePresetKey(normalized.linkedVoice) : '';
    const prevLinkedKey = prevLinked ? resolveVoicePresetKey(prevLinked) : '';
    if (nextLinkedKey && state.voicePresets && state.voicePresets[nextLinkedKey]) {
      const linkChanged = prevLinkedKey !== nextLinkedKey || state.activeVoicePreset !== nextLinkedKey;
      if (linkChanged) {
        selectVoicePresetByKey(nextLinkedKey, { source: 'manual' });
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

    personaMoreBtn = document.getElementById('personaMoreBtn');
    if (personaMoreBtn) {
      personaMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (isVoicePresetContextMenuOpen() && voicePresetCtxAnchorEl === personaMoreBtn) {
          closeVoicePresetContextMenu();
          return;
        }
        openVoicePresetContextMenu(personaMoreBtn, 'persona');
      });
    }

    [
      ['personaSettingsAccordionBtn', 'personaSettingsCollapse'],
      ['personaKnowledgeAccordionBtn', 'personaKnowledgeCollapse'],
      ['personaLoreNodesAccordionBtn', 'personaLoreNodesCollapse'],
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

    const animatedBgToggle = document.getElementById('personaAnimatedBgToggle');
    if (animatedBgToggle) {
      animatedBgToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.animatedBg = state.personaDraft.animatedBg === false;
        syncPersonaUI();
        persistSettings();
      });
    }

    const bgTuneDefs = PILL_BG_TUNE_DEFAULTS || {
      highlights: 0, saturation: 0, midShadows: 0, deepShadows: 0,
      blurFeather: 35, blurRadius: 25, blurOpacity: 44, animMode: 'voice'
    };
    const bindPillTuneSlider = (sliderId, blockId, key, isTone, defaultVal) => {
      const sliderEl = document.getElementById(sliderId);
      const blockEl = document.getElementById(blockId);
      const headEl = blockEl ? blockEl.querySelector('.section-label') : null;
      if (!sliderEl) return;

      const applyVal = (rawVal, immediate) => {
        const cur = getActivePillBgTune();
        cur[key] = isTone ? clampPillBgTone(rawVal) : clampPillBgBlur(rawVal, defaultVal);
        state.pillBgTune = cur;
        syncPillBgTuneUI();
        if (isTone) {
          scheduleActivePillBgRebuild(Boolean(immediate));
        } else {
          applyPillBgBlurVars();
        }
        persistSettings(Boolean(immediate));
      };

      const isResetLocked = attachDoubleTapReset(sliderEl, headEl, () => {
        applyVal(defaultVal, true);
      });
      sliderEl.addEventListener('input', () => {
        if (state.micState !== 'idle' || isResetLocked()) return;
        applyVal(sliderEl.value, false);
      });
      sliderEl.addEventListener('change', () => {
        if (state.micState !== 'idle' || isResetLocked()) return;
        applyVal(sliderEl.value, true);
      });
    };

    bindPillTuneSlider('pillBgHighlightsSlider', 'pillBgHighlightsBlock', 'highlights', true, bgTuneDefs.highlights);
    bindPillTuneSlider('pillBgSaturationSlider', 'pillBgSaturationBlock', 'saturation', true, bgTuneDefs.saturation);
    bindPillTuneSlider('pillBgMidShadowsSlider', 'pillBgMidShadowsBlock', 'midShadows', true, bgTuneDefs.midShadows);
    bindPillTuneSlider('pillBgDeepShadowsSlider', 'pillBgDeepShadowsBlock', 'deepShadows', true, bgTuneDefs.deepShadows);
    bindPillTuneSlider('pillBgBlurFeatherSlider', 'pillBgBlurFeatherBlock', 'blurFeather', false, bgTuneDefs.blurFeather);
    bindPillTuneSlider('pillBgBlurRadiusSlider', 'pillBgBlurRadiusBlock', 'blurRadius', false, bgTuneDefs.blurRadius);
    bindPillTuneSlider('pillBgBlurOpacitySlider', 'pillBgBlurOpacityBlock', 'blurOpacity', false, bgTuneDefs.blurOpacity);

    const openPersonaRingColorPicker = async () => {
      if (state.micState !== 'idle') return;
      if (!APP.modal || typeof APP.modal.openSpectrumColorPicker !== 'function') return;
      const defHex = HANDS_FREE_DEFAULT_RING_COLOR || '#B8ECFF';
      const curHex = normalizeHexColor(state.personaDraft && state.personaDraft.hfRingColor) || defHex;
      const picked = await APP.modal.openSpectrumColorPicker({
        title: 'Hands-Free Ring',
        value: curHex,
        defaultValue: defHex
      });
      if (picked === null) return;
      const norm = normalizeHexColor(picked);
      state.personaDraft.hfRingColor = (!norm || norm === defHex) ? '' : norm;
      syncPersonaUI();
      persistSettings();
    };

    const ringColorRow = document.getElementById('personaRingColorRow');
    const ringColorBtn = personaRingColorBtn || document.getElementById('personaRingColorBtn');
    if (ringColorRow) {
      ringColorRow.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#personaRingColorBtn')) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaRingColorPicker();
      });
    }
    if (ringColorBtn) {
      ringColorBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPersonaRingColorPicker();
      });
    }

    // Card / Document Import file input (triggered from context menu & OLED Persona Picker)
    const cardFileInput = document.getElementById('personaCardFileInput');
    if (cardFileInput) {
      cardFileInput.addEventListener('change', () => {
        const f = cardFileInput.files && cardFileInput.files[0];
        const targetIdx = pendingPersonaImportIdx;
        pendingPersonaImportIdx = null;
        cardFileInput.value = '';
        if (f) handlePersonaCardFilePicked(f, targetIdx);
      });
    }

    // Card Bridge: Canonical Character Name ({{char}}) decoupled from UI label persona.name
    const charNameInput = document.getElementById('personaCharNameInput');
    if (charNameInput) {
      charNameInput.addEventListener('input', () => {
        const cleanVal = charNameInput.value.slice(0, 64);
        const curMeta = (state.personaDraft && state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta === 'object')
          ? Object.assign({}, state.personaDraft.cardMeta)
          : {};
        curMeta.charName = cleanVal;
        state.personaDraft.cardMeta = normalizeCardMeta(curMeta);
        syncPersonaDirtyBar();
        persistSettings();
      });
      charNameInput.addEventListener('blur', () => {
        const cleanVal = charNameInput.value.trim().slice(0, 64);
        if (charNameInput.value !== cleanVal) charNameInput.value = cleanVal;
        const curMeta = (state.personaDraft && state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta === 'object')
          ? Object.assign({}, state.personaDraft.cardMeta)
          : {};
        curMeta.charName = cleanVal;
        state.personaDraft.cardMeta = normalizeCardMeta(curMeta);
        syncPersonaDirtyBar();
        persistSettings();
      });
    }

    // Card Bridge: Dynamic Lore toggle, Lore Source modal row, Turn to Dynamic Lore & Clear buttons
    const loreEnabledToggle = document.getElementById('personaLoreEnabledToggle');
    if (loreEnabledToggle) {
      loreEnabledToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.loreEnabled = state.personaDraft.loreEnabled === false;
        syncPersonaUI();
        persistSettings();
      });
    }

    const loreSourceRow = document.getElementById('personaLoreSourceRow');
    const loreSourceBtn = document.getElementById('personaLoreSourceBtn');
    if (loreSourceRow) {
      loreSourceRow.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#personaLoreSourceBtn')) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaLoreSourceEditor();
      });
    }
    if (loreSourceBtn) {
      loreSourceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPersonaLoreSourceEditor();
      });
    }

    const loreBuildBtn = document.getElementById('personaLoreBuildBtn');
    if (loreBuildBtn) loreBuildBtn.addEventListener('click', handleBuildDynamicLoreFromSource);

    const clearTreeBtn = document.getElementById('personaLoreClearBtn');
    if (clearTreeBtn) clearTreeBtn.addEventListener('click', handleClearLoreTree);

    // Modal preview fields (Scenario, First Message, Dialogue Examples, Post-History, User Bio)
    bindPreviewModalField(
      document.getElementById('personaScenarioWrap'),
      document.getElementById('personaScenarioPreview'),
      () => openPersonaFieldEditor('scenario', 'Scenario', 'Setting or scene context...')
    );
    bindPreviewModalField(
      document.getElementById('personaFirstMesWrap'),
      document.getElementById('personaFirstMesPreview'),
      () => openPersonaFieldEditor('firstMes', 'First Message / Greeting', 'Opening message on new chat...')
    );
    bindPreviewModalField(
      document.getElementById('personaMesExampleWrap'),
      document.getElementById('personaMesExamplePreview'),
      () => openPersonaFieldEditor('mesExample', 'Dialogue Examples', 'Few-shot speech examples...')
    );
    bindPreviewModalField(
      document.getElementById('personaPostHistoryWrap'),
      document.getElementById('personaPostHistoryPreview'),
      () => openPersonaFieldEditor('postHistoryInstructions', 'Post-History Instructions', 'Ephemeral tail reminder before Tag Pack...')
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
    const customApiUrlInput = document.getElementById('personaCustomApiUrlInput');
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

    if (customApiUrlInput) {
      customApiUrlInput.addEventListener('input', () => {
        state.personaDraft.customApiUrl = normalizeEndpointUrl(customApiUrlInput.value);
        state.personaDraft.customApiProvider = 'auto';
        syncPersonaUI();
        persistSettings();
      });
      customApiUrlInput.addEventListener('change', () => {
        const clean = normalizeEndpointUrl(customApiUrlInput.value);
        state.personaDraft.customApiUrl = clean;
        state.personaDraft.customApiProvider = 'auto';
        if (customApiUrlInput.value !== clean) customApiUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
        const ep = getDraftEndpointConfigForBlock('custom_api');
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.apiKey)) {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      });
      customApiUrlInput.addEventListener('blur', () => {
        const clean = normalizeEndpointUrl(customApiUrlInput.value);
        state.personaDraft.customApiUrl = clean;
        if (customApiUrlInput.value !== clean) customApiUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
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

          canvas.width = 0;
          canvas.height = 0;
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

  function getActivePillBgTune() {
    if (typeof normalizePillBgTune === 'function') {
      return normalizePillBgTune(state.pillBgTune);
    }
    const d = PILL_BG_TUNE_DEFAULTS || {
      highlights: 0, saturation: 0, midShadows: 0, deepShadows: 0,
      blurFeather: 35, blurRadius: 25, blurOpacity: 44, animMode: 'voice'
    };
    return Object.assign({}, d, state.pillBgTune || {});
  }

  function formatSignedToneVal(v) {
    const n = Math.round(Number(v) || 0);
    return n > 0 ? `+${n}` : String(n);
  }

  function getPillBgAnimModeLabel(modeId) {
    const norm = normalizePillBgAnimMode(modeId);
    const list = Array.isArray(PILL_BG_ANIM_MODES) ? PILL_BG_ANIM_MODES : [];
    const hit = list.find((m) => m && m.id === norm);
    return hit ? hit.label : (norm === 'breath' ? 'Breath' : 'Voice-reactive');
  }

  function applyPillBgBlurVars() {
    if (!tier2Row) return;
    const t = getActivePillBgTune();
    const nearPx = (t.blurFeather / 35) * 5.5;
    const farPx = (t.blurFeather / 35) * 13.0;
    const insetY = 8 - t.blurRadius * 0.20;
    const insetX = 12 - t.blurRadius * 0.24;
    const auraRadius = Math.max(0, 47 - insetY);
    const opMult = t.blurOpacity / 100;

    tier2Row.style.setProperty('--t2-aura-blur-near', `${nearPx.toFixed(2)}px`);
    tier2Row.style.setProperty('--t2-aura-blur-far', `${farPx.toFixed(2)}px`);
    tier2Row.style.setProperty('--t2-aura-inset-y', `${insetY.toFixed(2)}px`);
    tier2Row.style.setProperty('--t2-aura-inset-x', `${insetX.toFixed(2)}px`);
    tier2Row.style.setProperty('--t2-aura-radius', `${auraRadius.toFixed(2)}px`);
    tier2Row.style.setProperty('--t2-aura-opacity-mult', opMult.toFixed(3));
  }

  function syncPillBgTuneUI() {
    const t = getActivePillBgTune();
    const isMicLocked = state.micState !== 'idle';
    const animOn = Boolean(!state.personaDraft || state.personaDraft.animatedBg !== false);
    const interactive = animOn && !isMicLocked;

    const modeLbl = document.getElementById('personaAnimModeLabel');
    if (modeLbl) modeLbl.textContent = getPillBgAnimModeLabel(t.animMode);
    const modeRow = document.getElementById('personaAnimModeRow');
    const modeBtn = document.getElementById('personaAnimModeBtn');
    if (modeRow) modeRow.classList.toggle('is-disabled', !interactive);
    if (modeBtn) {
      modeBtn.disabled = !interactive;
      if (!interactive) modeBtn.setAttribute('aria-disabled', 'true');
      else modeBtn.removeAttribute('aria-disabled');
    }

    const tuneWrap = document.getElementById('personaBgTuneWrap');
    if (tuneWrap) tuneWrap.classList.toggle('is-disabled', !interactive);

    const setSld = (sliderId, valId, num, formatted) => {
      const el = document.getElementById(sliderId);
      const vl = document.getElementById(valId);
      if (el) {
        if (Number(el.value) !== num) el.value = String(num);
        el.disabled = !interactive;
        if (!interactive) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
      }
      if (vl) vl.textContent = formatted;
    };

    setSld('pillBgHighlightsSlider', 'pillBgHighlightsVal', t.highlights, formatSignedToneVal(t.highlights));
    setSld('pillBgSaturationSlider', 'pillBgSaturationVal', t.saturation, formatSignedToneVal(t.saturation));
    setSld('pillBgMidShadowsSlider', 'pillBgMidShadowsVal', t.midShadows, formatSignedToneVal(t.midShadows));
    setSld('pillBgDeepShadowsSlider', 'pillBgDeepShadowsVal', t.deepShadows, formatSignedToneVal(t.deepShadows));
    setSld('pillBgBlurFeatherSlider', 'pillBgBlurFeatherVal', t.blurFeather, String(t.blurFeather));
    setSld('pillBgBlurRadiusSlider', 'pillBgBlurRadiusVal', t.blurRadius, String(t.blurRadius));
    setSld('pillBgBlurOpacitySlider', 'pillBgBlurOpacityVal', t.blurOpacity, String(t.blurOpacity));

    applyPillBgBlurVars();
  }

  // Strictly monotone Fritsch-Carlson cubic Hermite 1D tone LUT for broad highlights, mid shadows & deep shadows
  function buildDynamicPillToneLut(hlPct, midShPct, deepShPct) {
    const hl = Math.max(-1, Math.min(1, (Number(hlPct) || 0) / 100));
    const ms = Math.max(-1, Math.min(1, (Number(midShPct) || 0) / 100));
    const ds = Math.max(-1, Math.min(1, (Number(deepShPct) || 0) / 100));
    const lut = new Uint8Array(256);
    if (hl === 0 && ms === 0 && ds === 0) {
      for (let x = 0; x < 256; x++) lut[x] = x;
      return lut;
    }

    const xs = [0, 32, 84, 148, 204, 255];
    const ys = [
      ds > 0 ? ds * 26 : 0,
      32 + (ds > 0 ? ds * 38 : ds * 28) + ms * 8,
      84 + ms * 44 + ds * 12 + hl * 8,
      148 + (hl > 0 ? hl * 42 : hl * 36) + ms * 16,
      204 + (hl > 0 ? hl * 46 : hl * 64) + ms * 4,
      255 + (hl < 0 ? hl * 36 : 0)
    ];

    for (let i = 0; i < ys.length; i++) {
      ys[i] = Math.max(0, Math.min(255, ys[i]));
      if (i > 0 && ys[i] < ys[i - 1]) ys[i] = ys[i - 1];
    }

    const n = xs.length;
    const h = new Array(n - 1);
    const delta = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = xs[i + 1] - xs[i];
      delta[i] = (ys[i + 1] - ys[i]) / h[i];
    }

    const m = new Array(n).fill(0);
    m[0] = delta[0];
    m[n - 1] = delta[n - 2];
    for (let i = 1; i < n - 1; i++) {
      if (delta[i - 1] * delta[i] <= 0) {
        m[i] = 0;
      } else {
        const w1 = 2 * h[i] + h[i - 1];
        const w2 = h[i] + 2 * h[i - 1];
        m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
      }
    }

    for (let i = 0; i < n - 1; i++) {
      if (delta[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / delta[i];
        const b = m[i + 1] / delta[i];
        const s = a * a + b * b;
        if (s > 9) {
          const tau = 3 / Math.sqrt(s);
          m[i] = tau * a * delta[i];
          m[i + 1] = tau * b * delta[i];
        }
      }
    }

    for (let x = 0; x < 256; x++) {
      let seg = 0;
      while (seg < n - 2 && x > xs[seg + 1]) seg++;
      const t = (x - xs[seg]) / h[seg];
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      const y = h00 * ys[seg] + h10 * h[seg] * m[seg] + h01 * ys[seg + 1] + h11 * h[seg] * m[seg + 1];
      lut[x] = Math.max(0, Math.min(255, Math.round(y)));
    }
    return lut;
  }

  function buildPeakTonePillBgDataUrl(img, isLight, tuneOverride = null) {
    try {
      const tune = tuneOverride || getActivePillBgTune();
      const nw = img.naturalWidth || img.width || 1;
      const nh = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, 900 / nw, 420 / nh);
      const tw = Math.max(1, Math.round(nw * scale));
      const th = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, tw, th);
      const imgData = ctx.getImageData(0, 0, tw, th);
      const px = imgData.data;

      const lut = buildDynamicPillToneLut(tune.highlights, tune.midShadows, tune.deepShadows);
      const satNorm = Math.max(-1, Math.min(1, (Number(tune.saturation) || 0) / 100));
      const satFactor = satNorm > 0 ? (1 + satNorm * 1.15) : (1 + satNorm);
      const hasSat = Math.abs(satFactor - 1) > 1e-4;

      const scrimKeep = isLight ? 0.92 : 0.78;
      const scrimR = isLight ? 255 * 0.08 : 10 * 0.22;
      const scrimG = isLight ? 255 * 0.08 : 10 * 0.22;
      const scrimB = isLight ? 255 * 0.08 : 14 * 0.22;

      for (let i = 0; i < px.length; i += 4) {
        const rn = px[i] * scrimKeep + scrimR;
        const gn = px[i + 1] * scrimKeep + scrimG;
        const bn = px[i + 2] * scrimKeep + scrimB;
        let r = lut[rn <= 0 ? 0 : (rn >= 255 ? 255 : Math.round(rn))];
        let g = lut[gn <= 0 ? 0 : (gn >= 255 ? 255 : Math.round(gn))];
        let b = lut[bn <= 0 ? 0 : (bn >= 255 ? 255 : Math.round(bn))];
        if (hasSat) {
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = lum + (r - lum) * satFactor;
          g = lum + (g - lum) * satFactor;
          b = lum + (b - lum) * satFactor;
          r = r <= 0 ? 0 : (r >= 255 ? 255 : Math.round(r));
          g = g <= 0 ? 0 : (g >= 255 ? 255 : Math.round(g));
          b = b <= 0 ? 0 : (b >= 255 ? 255 : Math.round(b));
        }
        px[i] = r;
        px[i + 1] = g;
        px[i + 2] = b;
      }
      ctx.putImageData(imgData, 0, 0);
      let outUrl = '';
      try {
        const webp = canvas.toDataURL('image/webp', 0.90);
        if (webp && webp.startsWith('data:image/webp;base64,')) outUrl = webp;
      } catch (_) {}
      if (!outUrl) {
        outUrl = canvas.toDataURL('image/jpeg', 0.90);
      }
      canvas.width = 0;
      canvas.height = 0;
      return outUrl;
    } catch (_) {
      return '';
    }
  }

  const MAX_PILL_BG_SOURCE_CACHE = 4;
  const MAX_PILL_BG_PEAK_CACHE = 6;
  const pillBgSourceCache = new Map();
  const pillBgPeakCache = new Map();

  function trimPillBgCachesForBackground() {
    pillBgPeakCache.clear();
    if (pillBgSourceCache.size > 1) {
      const keepEntry = activePillBgDataUrl && pillBgSourceCache.has(activePillBgDataUrl)
        ? pillBgSourceCache.get(activePillBgDataUrl)
        : null;
      pillBgSourceCache.clear();
      if (keepEntry && activePillBgDataUrl) {
        pillBgSourceCache.set(activePillBgDataUrl, keepEntry);
      }
    }
  }
  let pillBgLightnessReqId = 0;
  let pillBgRebuildTimer = null;
  let activePillBgDataUrl = '';

  function getPillBgToneCacheKey(dataUrl, tune) {
    return `${dataUrl}|${tune.highlights},${tune.saturation},${tune.midShadows},${tune.deepShadows}`;
  }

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

  function resolvePeakForSource(dataUrl, srcEntry) {
    if (!dataUrl || !srcEntry || !srcEntry.img) {
      return { isLight: false, peakDataUrl: '' };
    }
    const tune = getActivePillBgTune();
    const peakKey = getPillBgToneCacheKey(dataUrl, tune);
    if (pillBgPeakCache.has(peakKey)) {
      return { isLight: srcEntry.isLight, peakDataUrl: pillBgPeakCache.get(peakKey) };
    }
    const peakDataUrl = buildPeakTonePillBgDataUrl(srcEntry.img, srcEntry.isLight, tune);
    while (pillBgPeakCache.size >= MAX_PILL_BG_PEAK_CACHE) {
      const firstKey = pillBgPeakCache.keys().next().value;
      if (firstKey === undefined) break;
      pillBgPeakCache.delete(firstKey);
    }
    pillBgPeakCache.set(peakKey, peakDataUrl);
    return { isLight: srcEntry.isLight, peakDataUrl };
  }

  function analyzePillBgProfile(dataUrl) {
    if (!dataUrl) return Promise.resolve({ isLight: false, peakDataUrl: '' });
    if (pillBgSourceCache.has(dataUrl)) {
      return Promise.resolve(resolvePeakForSource(dataUrl, pillBgSourceCache.get(dataUrl)));
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const pillW = (tier2Row && tier2Row.clientWidth > 120) ? tier2Row.clientWidth : 358;
          const pillAspect = pillW / 94;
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
          canvas.width = 0;
          canvas.height = 0;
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
          const srcEntry = { img, isLight };
          while (pillBgSourceCache.size >= MAX_PILL_BG_SOURCE_CACHE) {
            const firstKey = pillBgSourceCache.keys().next().value;
            if (firstKey === undefined) break;
            pillBgSourceCache.delete(firstKey);
          }
          pillBgSourceCache.set(dataUrl, srcEntry);
          resolve(resolvePeakForSource(dataUrl, srcEntry));
        } catch (_) {
          resolve({ isLight: false, peakDataUrl: '' });
        }
      };
      img.onerror = () => resolve({ isLight: false, peakDataUrl: '' });
      img.src = dataUrl;
    });
  }

  function detectPillBgIsLight(dataUrl) {
    return analyzePillBgProfile(dataUrl).then((p) => Boolean(p && p.isLight));
  }

  function applyPillBgProfileToDom(profile) {
    if (!tier2Row) return;
    const prof = profile || { isLight: false, peakDataUrl: '' };
    tier2Row.classList.toggle('is-light-bg', Boolean(prof.isLight));
    if (prof.peakDataUrl) {
      tier2Row.style.setProperty('--t2-bg-peak-img', `url("${prof.peakDataUrl.replace(/"/g, '\"')}")`);
    } else {
      tier2Row.style.removeProperty('--t2-bg-peak-img');
    }
  }

  function applyTier2BgContrast(dataUrl) {
    if (!tier2Row) return;
    activePillBgDataUrl = dataUrl || '';
    pillBgLightnessReqId += 1;
    const reqId = pillBgLightnessReqId;
    if (!dataUrl) {
      applyPillBgProfileToDom(null);
      return;
    }
    if (pillBgSourceCache.has(dataUrl)) {
      applyPillBgProfileToDom(resolvePeakForSource(dataUrl, pillBgSourceCache.get(dataUrl)));
      return;
    }
    analyzePillBgProfile(dataUrl).then((profile) => {
      if (reqId !== pillBgLightnessReqId || !tier2Row) return;
      applyPillBgProfileToDom(profile);
    });
  }

  function scheduleActivePillBgRebuild(immediate = false) {
    if (pillBgRebuildTimer) {
      clearTimeout(pillBgRebuildTimer);
      pillBgRebuildTimer = null;
    }
    if (!activePillBgDataUrl) return;
    const run = () => {
      pillBgRebuildTimer = null;
      if (activePillBgDataUrl) {
        applyTier2BgContrast(activePillBgDataUrl);
      }
    };
    if (immediate) {
      run();
    } else {
      pillBgRebuildTimer = setTimeout(run, 48);
    }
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
    if (personaMoreBtn) {
      personaMoreBtn.disabled = isMicLocked;
      if (isMicLocked) personaMoreBtn.setAttribute('aria-disabled', 'true');
      else personaMoreBtn.removeAttribute('aria-disabled');
    }
    const animBgBtn = document.getElementById('personaAnimatedBgToggle');
    if (animBgBtn) {
      animBgBtn.disabled = isMicLocked;
      if (isMicLocked) animBgBtn.setAttribute('aria-disabled', 'true');
      else animBgBtn.removeAttribute('aria-disabled');
    }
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

    // Global App Key Lock Model & Lock Reasoning (under Link Voice)
    const globalEp = getDraftEndpointConfigForBlock('global');
    const globalModelId = typeof d.linkedModel === 'string' ? d.linkedModel.trim() : '';
    const globalModelLbl = personaLockModelLabel || document.getElementById('personaLockModelLabel');
    if (globalModelLbl) {
      globalModelLbl.textContent = globalModelId ? getModelDisplayLabel(globalModelId, globalEp) : 'None';
    }
    const globalReasonInfo = globalModelId
      ? getReasoningOptionsForLockedModel(globalModelId, globalEp)
      : { available: false, levels: [] };
    const globalReasonLbl = personaLockReasoningLabel || document.getElementById('personaLockReasoningLabel');
    if (globalReasonLbl) {
      globalReasonLbl.textContent = (globalModelId && globalReasonInfo.available)
        ? getLockReasoningLabel(d.linkedReasoning)
        : 'None';
    }
    setSubRow('personaLockModelRow', ['personaLockModelBtn'], true);
    setSubRow('personaLockReasoningRow', ['personaLockReasoningBtn'], Boolean(globalModelId) && globalReasonInfo.available);

    setSw('personaCustomModelToggle', 'personaCustomModelVal', masterOn, isMicLocked);
    const wrapEl = document.getElementById('personaModelApiWrap');
    if (wrapEl) wrapEl.classList.toggle('is-disabled', !masterOn || isMicLocked);

    // Block 1: Custom API Key
    setSw('personaCustomApiToggle', 'personaCustomApiVal', Boolean(d.customApiEnabled), !masterOn || isMicLocked);
    const apiEp = getDraftEndpointConfigForBlock('custom_api');
    const apiCache = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(apiEp)
      : null;

    const apiUrlInput = document.getElementById('personaCustomApiUrlInput');
    if (apiUrlInput) {
      const detectedProv = detectCustomApiProvider(d.customApiKey, 'auto', d.customApiUrl);
      apiUrlInput.placeholder = `Auto (${getProviderDisplayLabel(detectedProv, d.customApiUrl)})`;
      if (apiUrlInput !== document.activeElement) {
        const nextUrl = typeof d.customApiUrl === 'string' ? d.customApiUrl : '';
        if (apiUrlInput.value !== nextUrl) apiUrlInput.value = nextUrl;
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

    setSubRow('personaCustomApiUrlRow', ['personaCustomApiUrlInput', 'personaCustomApiUrlPresetBtn'], apiOn);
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

    const linkedEntry = state.personaDraft.linkedVoice ? findVoicePresetEntry(state.personaDraft.linkedVoice) : null;
    if (state.personaDraft.linkedVoice && !linkedEntry) {
      state.personaDraft.linkedVoice = '';
    } else if (linkedEntry && state.personaDraft.linkedVoice !== linkedEntry.id) {
      state.personaDraft.linkedVoice = linkedEntry.id;
    }
    if (personaLinkVoiceLabel) {
      personaLinkVoiceLabel.textContent = linkedEntry ? getPresetDisplayName(linkedEntry.key) : 'None';
    }

    const otherPersonaAccess = getPersonaAiPersonaAccess();
    if (personaOtherAccessLabel) {
      personaOtherAccessLabel.textContent = getPersonaAccessLabel(otherPersonaAccess);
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

    const defRingHex = HANDS_FREE_DEFAULT_RING_COLOR || '#B8ECFF';
    const curRingHex = normalizeHexColor(state.personaDraft && state.personaDraft.hfRingColor) || defRingHex;
    const ringColorLbl = personaRingColorLabel || document.getElementById('personaRingColorLabel');
    if (ringColorLbl) {
      ringColorLbl.textContent = curRingHex;
    }
    const rr = parseInt(curRingHex.slice(1, 3), 16);
    const rg = parseInt(curRingHex.slice(3, 5), 16);
    const rb = parseInt(curRingHex.slice(5, 7), 16);
    const ringRgbStr = (Number.isFinite(rr) && Number.isFinite(rg) && Number.isFinite(rb))
      ? `${rr}, ${rg}, ${rb}`
      : '184, 236, 255';
    const ringColorDot = personaRingColorSwatch || document.getElementById('personaRingColorSwatch');
    if (ringColorDot) {
      ringColorDot.style.backgroundColor = curRingHex;
      ringColorDot.style.boxShadow = `0 0 8px rgba(${ringRgbStr}, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.28)`;
    }
    if (tier2Row) {
      tier2Row.style.setProperty('--t2-speak-rgb', ringRgbStr);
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
      const hadCustomBg = tier2Row.classList.contains('has-custom-bg');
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
        if (hadCustomBg || !t2PillG2LastW) {
          syncT2PillG2Contour(true);
        } else {
          syncT2PillRimStyle();
        }
      }
    }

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

    setText('personaTtsSpeechLabel', getTtsSpeechModeLabel(state.personaDraft.ttsSpeechMode));
    setSwitch('personaLoreEnabledToggle', 'personaLoreEnabledVal', state.personaDraft.loreEnabled !== false);
    const animatedBgOn = state.personaDraft.animatedBg !== false;
    setSwitch('personaAnimatedBgToggle', 'personaAnimatedBgVal', animatedBgOn);
    syncT2SpeechGlowForAnimatedBg(animatedBgOn);
    syncPillBgTuneUI();

    const charNameEl = document.getElementById('personaCharNameInput');
    if (charNameEl && charNameEl !== document.activeElement) {
      const nextCharName = (state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta.charName === 'string')
        ? state.personaDraft.cardMeta.charName
        : '';
      if (charNameEl.value !== nextCharName) charNameEl.value = nextCharName;
    }

    setField('personaScenarioPreview', state.personaDraft.scenario, 'Setting or scene context...');
    setField('personaFirstMesPreview', state.personaDraft.firstMes, 'Opening message on new chat...');
    setField('personaMesExamplePreview', state.personaDraft.mesExample, 'Few-shot speech examples...');
    setField('personaPostHistoryPreview', state.personaDraft.postHistoryInstructions, 'Ephemeral tail reminder before Tag Pack...');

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
    refreshPersonaPickerIfOpen();
    refreshVoicePickerIfOpen();
    if (APP.handsFree && typeof APP.handsFree.syncPersonaTheme === 'function') {
      APP.handsFree.syncPersonaTheme();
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
    if (state.micState !== 'idle' || state.handsFree) return;
    state.autoTts = !state.autoTts;
    autoTtsBtn.classList.toggle('is-active', state.autoTts);
    autoTtsBtn.setAttribute('aria-pressed', String(state.autoTts));
    if (state.autoTts) {
      if (state.generatingMsgId) {
        if (APP.tts && typeof APP.tts.unlockSync === 'function') {
          APP.tts.unlockSync(true);
        }
        if (APP.chat && typeof APP.chat.syncAutoTtsForActiveGeneration === 'function') {
          APP.chat.syncAutoTtsForActiveGeneration(true);
        }
      }
    } else {
      if (APP.chat && typeof APP.chat.syncAutoTtsForActiveGeneration === 'function') {
        APP.chat.syncAutoTtsForActiveGeneration(false);
      } else if (APP.tts && typeof APP.tts.cancelPendingAuto === 'function') {
        APP.tts.cancelPendingAuto('auto_tts_off');
      }
    }
    persistSettings();
  });

  const handsFreeBtnEl = document.getElementById('handsFreeBtn');
  if (handsFreeBtnEl) {
    handsFreeBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (APP.handsFree && typeof APP.handsFree.toggle === 'function') {
        APP.handsFree.toggle();
        return;
      }
      if (state.micState !== 'idle') return;
      state.handsFree = !state.handsFree;
      handsFreeBtnEl.classList.toggle('is-active', state.handsFree);
      handsFreeBtnEl.setAttribute('aria-pressed', String(state.handsFree));
    });
  }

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
      if (APP.handsFree && typeof APP.handsFree.syncExternalState === 'function') {
        APP.handsFree.syncExternalState();
      }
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
    if (APP.handsFree && typeof APP.handsFree.syncExternalState === 'function') {
      APP.handsFree.syncExternalState();
    }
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
      (state.openPopover === 'personaLockModel' || state.openPopover === 'personaCustomApiModel' || state.openPopover === 'personaSelfHostModel') &&
      activePersonaModelPopoverState &&
      activePersonaModelPopoverState.type === state.openPopover
    ) {
      renderPersonaLockModelPopover(activePersonaModelPopoverState.blockKind, activePersonaModelPopoverState.anchorEl, true);
    } else if (state.openPopover === 'thinking') {
      renderThinkingDropdownContent();
    }
    syncPersonaModelApiUI();
    refreshPersonaPickerIfOpen();
  });
  bus.on('lore:changed', () => {
    renderPersonaLoreList();
  });
  bus.on('mic:starting', () => {
    stopAudioDockEqLoop(false);
    closeCardExportModal();
    closeCardImportReportModal();
    closePersonaPicker();
    closeVoicePicker();
    closeVoicePresetContextMenu();
    closeConfirmDialog();
    if (APP.inspector && APP.inspector.isOpen && APP.inspector.isOpen()) {
      APP.inspector.close();
    }
  });

  /* =========================================================================
     AUDIO-REACTIVE OLED BLOOM ON PERSONA PILL
     Drives pseudo-element bloom layers strictly via CSS custom properties
     (--t2-glow-opacity, --t2-glow-scale, --t2-glow-scale-x, --t2-inner-opacity,
     --t2-bloom-opacity) using an asymmetric envelope follower over 150-3000 Hz
     vocal RMS mixed 80/20 with ambient breathing, plus 3-sine fallback.
     ========================================================================= */
  function setT2GlowSpeakingClass(on) {
    const next = Boolean(on);
    if (t2GlowState.speakingClassOn === next) return;
    t2GlowState.speakingClassOn = next;
    if (tier2Row) {
      tier2Row.classList.toggle('is-tts-speaking', next);
    }
  }

  function clearT2SpeechGlowStyles() {
    setT2GlowSpeakingClass(false);
    if (!t2GlowState.painted) return;
    t2GlowState.painted = false;
    if (tier2Row) {
      tier2Row.style.removeProperty('--t2-glow-opacity');
      tier2Row.style.removeProperty('--t2-glow-scale');
      tier2Row.style.removeProperty('--t2-glow-scale-x');
      tier2Row.style.removeProperty('--t2-inner-opacity');
      tier2Row.style.removeProperty('--t2-peak-opacity');
      tier2Row.style.removeProperty('--t2-bloom-opacity');
    }
  }

  function stopT2SpeechGlowLoop(immediateReset) {
    if (t2GlowState.rafId !== null) {
      cancelAnimationFrame(t2GlowState.rafId);
      t2GlowState.rafId = null;
    }
    t2GlowState.lastMs = 0;
    if (immediateReset) {
      t2GlowState.voiceEnv = 0;
      t2GlowState.voiceSmooth = 0;
      t2GlowState.breathPhaseSec = 0;
      t2GlowState.breathGate = 0;
      t2GlowState.fadeUntilMs = 0;
      clearT2SpeechGlowStyles();
    }
  }

  function samplePseudoVocalModulation(tSec) {
    // 3 non-harmonic sine waves (Perlin-like organic speech cadence fallback)
    const n1 = Math.sin(tSec * 2.13 + 0.4);
    const n2 = Math.sin(tSec * 4.71 + 1.37);
    const n3 = Math.sin(tSec * 8.29 + 2.61);
    const combined = 0.5 + 0.5 * (n1 * 0.48 + n2 * 0.34 + n3 * 0.18);
    return Math.max(0.08, Math.min(0.95, Math.pow(combined, 1.15)));
  }

  function renderT2SpeechGlowFrame(nowMs) {
    const dt = t2GlowState.lastMs > 0
      ? Math.min(0.05, Math.max(0.001, (nowMs - t2GlowState.lastMs) * 0.001))
      : 0.01667;
    t2GlowState.lastMs = nowMs;
    t2GlowState.phaseSec += dt;

    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const realAudioNow = Boolean(
      APP.tts &&
      typeof APP.tts.isSpeakingRealAudio === 'function' &&
      APP.tts.isSpeakingRealAudio()
    );
    if (realAudioNow) {
      t2GlowState.hasSpoken = true;
    }

    const isSpeaking = Boolean(
      visible &&
      !tier2Collapsed &&
      isT2AnimatedBgEnabled() &&
      state.ttsPlayingMsgId &&
      !state.ttsPaused &&
      (t2GlowState.hasSpoken || realAudioNow)
    );

    if (isSpeaking) {
      setT2GlowSpeakingClass(true);
      t2GlowState.fadeUntilMs = 0;
    } else if (t2GlowState.speakingClassOn) {
      setT2GlowSpeakingClass(false);
      t2GlowState.fadeUntilMs = nowMs + T2_GLOW_FADE_MS;
    }

    const curTune = getActivePillBgTune();
    const isBreathMode = curTune.animMode === 'breath';
    const frames60 = dt * 60;

    let peakOpacity = 0;
    let glowDrive = 0;
    let energy = 0;

    if (isBreathMode) {
      if (isSpeaking) {
        t2GlowState.breathPhaseSec += dt;
      }
      const gateTarget = isSpeaking ? 1 : 0;
      const gateRate = gateTarget > t2GlowState.breathGate ? 0.09 : 0.085;
      const gateAlpha = 1 - Math.pow(1 - gateRate, frames60);
      t2GlowState.breathGate += (gateTarget - t2GlowState.breathGate) * gateAlpha;
      if (t2GlowState.breathGate < 0.0005 && gateTarget === 0) {
        t2GlowState.breathGate = 0;
      }

      // Smooth natural breathing cycle (~3.8s inhale + exhale loop) while AI is speaking
      const breathWave = 0.5 - 0.5 * Math.cos(t2GlowState.breathPhaseSec * ((2 * Math.PI) / 3.8));
      const shapedBreath = Math.pow(Math.max(0, Math.min(1, breathWave)), 1.15);
      const breathLevel = shapedBreath * t2GlowState.breathGate;

      // Decay voice trackers cleanly so switching back to Voice-reactive has no stale jump
      t2GlowState.voiceEnv *= Math.pow(0.88, frames60);
      t2GlowState.voiceSmooth *= Math.pow(0.88, frames60);

      if (
        !isSpeaking &&
        nowMs >= t2GlowState.fadeUntilMs &&
        t2GlowState.breathGate <= 0.004
      ) {
        stopT2SpeechGlowLoop(true);
        return;
      }

      peakOpacity = breathLevel;
      glowDrive = breathLevel;
      energy = breathLevel;
    } else {
      t2GlowState.breathGate *= Math.pow(0.88, frames60);

      let targetVoice = 0;
      if (isSpeaking) {
        let rawLvl = null;
        if (APP.tts && typeof APP.tts.getPlaybackLevel === 'function') {
          rawLvl = APP.tts.getPlaybackLevel('voice');
        }
        if (typeof rawLvl === 'number' && Number.isFinite(rawLvl)) {
          const clamped = Math.max(0, Math.min(1, rawLvl));
          targetVoice = clamped > 0.012 ? Math.min(1, clamped * 1.35) : 0;
        } else {
          targetVoice = samplePseudoVocalModulation(t2GlowState.phaseSec);
        }
      }

      // 2-stage frame-rate-independent smooth envelope (organic non-jittery glide, returns cleanly to 0 between words)
      const rate60 = targetVoice > t2GlowState.voiceEnv ? T2_GLOW_ATTACK_60 : T2_GLOW_RELEASE_60;
      const alpha1 = 1 - Math.pow(1 - rate60, frames60);
      t2GlowState.voiceEnv += (targetVoice - t2GlowState.voiceEnv) * alpha1;
      if (t2GlowState.voiceEnv < 0.0005 && targetVoice === 0) {
        t2GlowState.voiceEnv = 0;
      }

      const alpha2 = 1 - Math.pow(1 - T2_GLOW_SMOOTH_60, frames60);
      t2GlowState.voiceSmooth += (t2GlowState.voiceEnv - t2GlowState.voiceSmooth) * alpha2;
      if (t2GlowState.voiceSmooth < 0.0005 && t2GlowState.voiceEnv === 0) {
        t2GlowState.voiceSmooth = 0;
      }

      if (
        !isSpeaking &&
        nowMs >= t2GlowState.fadeUntilMs &&
        t2GlowState.voiceEnv <= 0.004 &&
        t2GlowState.voiceSmooth <= 0.004
      ) {
        stopT2SpeechGlowLoop(true);
        return;
      }

      const smoothVoice = Math.max(0, Math.min(1, t2GlowState.voiceSmooth));
      // Gentle-start convex LUT curve: stays at 0 (normal brightness) on pauses/soft tails, rises smoothly to 1.0 on peaks
      const lutNorm = Math.max(0, Math.min(1, (smoothVoice - 0.15) / 0.43));
      peakOpacity = Math.pow(lutNorm, 1.95);
      // Soft outer halo curve breathing smoothly in sync with speech
      const glowNorm = Math.max(0, Math.min(1, (smoothVoice - 0.08) / 0.50));
      glowDrive = Math.pow(glowNorm, 1.45);
      const ambient = isSpeaking
        ? (0.5 + 0.5 * Math.sin(t2GlowState.phaseSec * 2.55))
        : 0;
      energy = Math.max(0, Math.min(1, ambient * 0.20 + glowDrive * 0.80));
    }

    if (tier2Row) {
      t2GlowState.painted = true;
      const glowOpacity = 0.04 + glowDrive * 0.96;   // 0.04 .. 1.00 outer blur halo driven smoothly by speech
      const glowScaleY = 1.0 + glowDrive * 0.10;     // 1.00 .. 1.10
      const glowScaleX = 1.0 + glowDrive * 0.030;    // proportional horizontal bleed
      const innerOpacity = 0.06 + energy * 0.30;     // restrained glass highlight (default pill)
      const bloomOpacity = 0.10 + energy * 0.44;     // soft internal glow (default pill only)

      tier2Row.style.setProperty('--t2-glow-opacity', glowOpacity.toFixed(3));
      tier2Row.style.setProperty('--t2-glow-scale', glowScaleY.toFixed(4));
      tier2Row.style.setProperty('--t2-glow-scale-x', glowScaleX.toFixed(4));
      tier2Row.style.setProperty('--t2-inner-opacity', innerOpacity.toFixed(3));
      tier2Row.style.setProperty('--t2-peak-opacity', peakOpacity.toFixed(3));
      tier2Row.style.setProperty('--t2-bloom-opacity', bloomOpacity.toFixed(3));
    }

    t2GlowState.rafId = requestAnimationFrame(renderT2SpeechGlowFrame);
  }

  function isT2AnimatedBgEnabled() {
    const src = (state.personaDraft && typeof state.personaDraft === 'object')
      ? state.personaDraft
      : getActivePersona();
    return !src || src.animatedBg !== false;
  }

  function startT2SpeechGlowLoop() {
    if (tier2Collapsed || !isT2AnimatedBgEnabled() || document.visibilityState === 'hidden') return;
    if (t2GlowState.rafId !== null) return;
    t2GlowState.lastMs = 0;
    t2GlowState.rafId = requestAnimationFrame(renderT2SpeechGlowFrame);
  }

  function syncT2SpeechGlowForCollapse(collapsed) {
    if (collapsed || !isT2AnimatedBgEnabled()) {
      stopT2SpeechGlowLoop(true);
    } else if (state.ttsPlayingMsgId && !state.ttsPaused) {
      t2GlowState.hasSpoken = true;
      startT2SpeechGlowLoop();
    }
  }

  function syncT2SpeechGlowForAnimatedBg(enabled) {
    const on = Boolean(enabled);
    if (tier2Row) {
      tier2Row.classList.toggle('no-animated-bg', !on);
    }
    if (!on) {
      stopT2SpeechGlowLoop(true);
    } else if (!tier2Collapsed && state.ttsPlayingMsgId && !state.ttsPaused) {
      t2GlowState.hasSpoken = true;
      startT2SpeechGlowLoop();
    }
  }


  /* =========================================================================
     VOICE DOCK BUTTON SPEAKER <-> 5-BAR AUDIO-REACTIVE EQUALIZER (30 FPS GPU)
     ========================================================================= */
  const AUDIO_DOCK_EQ_INTERVAL_MS = 33; // Matches 30fps cached PCM envelope in tts.js
  const AUDIO_DOCK_EQ_WEIGHTS = [0.54, 0.84, 1.0, 0.80, 0.50];
  const AUDIO_DOCK_EQ_RATES = [6.3, 9.1, 11.6, 8.4, 5.8];
  const AUDIO_DOCK_EQ_PHASES = [0.2, 1.45, 2.7, 4.05, 5.2];

  const audioDockEqState = {
    rafId: null,
    lastStepMs: 0,
    phaseSec: 0,
    env: 0,
    speaking: false,
    bars: null,
    lastScales: [0.22, 0.22, 0.22, 0.22, 0.22],
    resetTimer: null
  };

  function getAudioDockEqBars() {
    if (audioDockEqState.bars && audioDockEqState.bars.length > 0) {
      return audioDockEqState.bars;
    }
    const eqEl = document.getElementById('audioDockEq');
    if (!eqEl) return [];
    audioDockEqState.bars = Array.from(eqEl.querySelectorAll('.t2-audio-bar'));
    return audioDockEqState.bars;
  }

  function resetAudioDockEqBars() {
    const bars = getAudioDockEqBars();
    for (let i = 0; i < bars.length; i++) {
      if (audioDockEqState.lastScales[i] !== 0.22) {
        audioDockEqState.lastScales[i] = 0.22;
        bars[i].style.transform = 'scaleY(0.22)';
      }
    }
  }

  function setAudioDockSpeaking(active) {
    const next = Boolean(active);
    if (audioDockEqState.speaking === next) return;
    audioDockEqState.speaking = next;
    if (audioDockBtn) {
      audioDockBtn.classList.toggle('is-speaking', next);
    }
    if (audioDockEqState.resetTimer) {
      clearTimeout(audioDockEqState.resetTimer);
      audioDockEqState.resetTimer = null;
    }
    if (!next) {
      // Wait for CSS collapse-to-speaker transition (~210ms) before parking bar heights
      audioDockEqState.resetTimer = setTimeout(() => {
        audioDockEqState.resetTimer = null;
        if (!audioDockEqState.speaking) resetAudioDockEqBars();
      }, 220);
    }
  }

  function stopAudioDockEqLoop(immediateReset) {
    if (audioDockEqState.rafId !== null) {
      cancelAnimationFrame(audioDockEqState.rafId);
      audioDockEqState.rafId = null;
    }
    audioDockEqState.lastStepMs = 0;
    audioDockEqState.env = 0;
    setAudioDockSpeaking(false);
    if (immediateReset) {
      if (audioDockEqState.resetTimer) {
        clearTimeout(audioDockEqState.resetTimer);
        audioDockEqState.resetTimer = null;
      }
      resetAudioDockEqBars();
    }
  }

  function tickAudioDockEqFrame(nowMs) {
    audioDockEqState.rafId = null;

    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const isPlaying = Boolean(visible && state.ttsPlayingMsgId && !state.ttsPaused);
    if (!isPlaying) {
      stopAudioDockEqLoop(false);
      return;
    }

    if (audioDockEqState.lastStepMs > 0 && (nowMs - audioDockEqState.lastStepMs) < AUDIO_DOCK_EQ_INTERVAL_MS) {
      audioDockEqState.rafId = requestAnimationFrame(tickAudioDockEqFrame);
      return;
    }

    const dt = audioDockEqState.lastStepMs > 0
      ? Math.min(0.08, Math.max(0.016, (nowMs - audioDockEqState.lastStepMs) * 0.001))
      : 0.033;
    audioDockEqState.lastStepMs = nowMs;
    audioDockEqState.phaseSec += dt;

    let targetLvl = 0;
    let rawLvl = null;
    if (APP.tts && typeof APP.tts.getPlaybackLevel === 'function') {
      rawLvl = APP.tts.getPlaybackLevel('voice');
    }
    if (typeof rawLvl === 'number' && Number.isFinite(rawLvl)) {
      const clamped = Math.max(0, Math.min(1, rawLvl));
      targetLvl = clamped > 0.012 ? Math.min(1, Math.pow(clamped * 1.32, 0.88)) : 0;
    } else {
      targetLvl = samplePseudoVocalModulation(audioDockEqState.phaseSec);
    }

    // Fast punch on speech onset, smooth organic drop between syllables
    const rate = targetLvl > audioDockEqState.env ? 0.56 : 0.30;
    audioDockEqState.env += (targetLvl - audioDockEqState.env) * rate;
    const env = audioDockEqState.env;

    const bars = getAudioDockEqBars();
    const t = audioDockEqState.phaseSec;
    for (let i = 0; i < bars.length; i++) {
      const w = AUDIO_DOCK_EQ_WEIGHTS[i] || 0.7;
      const osc = 0.5 + 0.5 * Math.sin(t * AUDIO_DOCK_EQ_RATES[i] + AUDIO_DOCK_EQ_PHASES[i]);
      const ripple = 0.5 + 0.5 * Math.cos(t * (AUDIO_DOCK_EQ_RATES[i] * 0.63) - i * 1.15);
      const shaped = 0.20 + env * w * (0.48 + 0.36 * osc + 0.16 * ripple);
      const scaleY = Math.max(0.18, Math.min(1.0, shaped));
      if (Math.abs(scaleY - audioDockEqState.lastScales[i]) >= 0.008) {
        audioDockEqState.lastScales[i] = scaleY;
        bars[i].style.transform = `scaleY(${scaleY.toFixed(3)})`;
      }
    }

    audioDockEqState.rafId = requestAnimationFrame(tickAudioDockEqFrame);
  }

  function startAudioDockEqLoop() {
    if (!audioDockBtn || document.visibilityState === 'hidden') return;
    if (!state.ttsPlayingMsgId || state.ttsPaused) return;
    setAudioDockSpeaking(true);
    if (audioDockEqState.rafId !== null) return;
    audioDockEqState.lastStepMs = 0;
    audioDockEqState.rafId = requestAnimationFrame(tickAudioDockEqFrame);
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('tts:playing', () => {
      if (!t2GlowState.speakingClassOn && t2GlowState.breathGate <= 0.01) {
        t2GlowState.breathPhaseSec = 0;
      }
      t2GlowState.hasSpoken = true;
      startT2SpeechGlowLoop();
      startAudioDockEqLoop();
    });
    bus.on('tts:paused', () => {
      t2GlowState.hasSpoken = false;
      if (t2GlowState.speakingClassOn || t2GlowState.voiceEnv > 0.004 || t2GlowState.voiceSmooth > 0.004) startT2SpeechGlowLoop();
      stopAudioDockEqLoop(false);
    });
    bus.on('tts:stopped', () => {
      t2GlowState.hasSpoken = false;
      if (t2GlowState.speakingClassOn || t2GlowState.voiceEnv > 0.004 || t2GlowState.voiceSmooth > 0.004) startT2SpeechGlowLoop();
      stopAudioDockEqLoop(false);
    });
    bus.on('tts:ended', () => {
      t2GlowState.hasSpoken = false;
      if (t2GlowState.speakingClassOn || t2GlowState.voiceEnv > 0.004 || t2GlowState.voiceSmooth > 0.004) startT2SpeechGlowLoop();
      stopAudioDockEqLoop(false);
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      scheduleComposerDraftSave(true);
      trimPillBgCachesForBackground();
      stopT2SpeechGlowLoop(true);
      stopAudioDockEqLoop(true);
    } else if (state.ttsPlayingMsgId && !state.ttsPaused) {
      startAudioDockEqLoop();
      if (!tier2Collapsed && isT2AnimatedBgEnabled()) {
        t2GlowState.hasSpoken = true;
        startT2SpeechGlowLoop();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    scheduleComposerDraftSave(true);
    trimPillBgCachesForBackground();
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
    openVoicePicker,
    closeVoicePicker,
    isVoicePickerOpen,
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
/* hands-free */
