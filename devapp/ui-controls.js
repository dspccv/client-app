(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const ui = (APP._ui = APP._ui || {});
  const {
    appShell, chatFeed, dockScrim, bottomDock, tier2Row, floatingPanelsLayer, scrollBottomBtn,
    composerCapsule, composerInputWrap, chatInput, clearInputBtn, sendBtn, sendIconSvg,
    modelBtnIcon, modelBtnLabel, thinkingBtnLabel,
    personaDockBtn, audioDockBtn, autoTtsBtn,
    audioPanel, personaPanel, personaPanelCloseBtn,
    popoverBackdrop, drawer, measureCtx
  } = dom;
  const { TTS_MODELS, ICONS } = cfg;
  const {
    persistSettings, getTtsProfile, getLlmVendorIcon, isEditableTarget, isAudioControlLocked
  } = core;

  ui.suppressClickUntil = { voicePreset: 0, personaPreset: 0 };
  ui.ctxHoldState = { pointerDown: false, ignoreBackdropUntil: 0 };

  function getTopSafeInsetPx() {
    const hdr = document.getElementById('topHeader');
    if (hdr) {
      const pt = parseFloat(window.getComputedStyle(hdr).paddingTop);
      if (Number.isFinite(pt) && pt > 0) return pt;
    }
    return 12;
  }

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
  const chatPreviewCloseHistoryBtn = document.getElementById('chatPreviewCloseHistoryBtn');

  if (chatPreviewCloseHistoryBtn) {
    chatPreviewCloseHistoryBtn.addEventListener('click', () => {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      if (APP.feed && typeof APP.feed.closePreview === 'function') {
        APP.feed.closePreview();
      }
      if (APP.history && typeof APP.history.close === 'function') {
        APP.history.close();
      }
    });
  }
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

  let baseViewportHeight = Math.max(
    window.innerHeight || 0,
    window.visualViewport ? Math.round(window.visualViewport.height) : 0
  );
  let viewportSyncTimers = [];
  let editDesktopRevealTimer = null;
  let kbPanelLift = 0;
  let kbOverlayActive = false;
  let kbChatWasOpen = false;
  let lastKbHeightPx = 0;
  let lastKbDockH = 0;
  let userScrolledFeedDuringKb = false;
  let editScrollAnim = null;
  let lastFeedComposerExtraPx = 0;
  let t2FeedAnimTimer = null;
  let lastPanelsBottomPx = null;
  let lastPanelsMaxHPx = null;
  let previewNormalBottomPx = null;

  function getBottomSafePadPx() {
    if (bottomDock) {
      const pb = parseFloat(window.getComputedStyle(bottomDock).paddingBottom);
      if (Number.isFinite(pb) && pb >= 40) return Math.round(pb);
    }
    return 49;
  }

  function getFeedDefaultPadBottomPx() {
    const safeBot = getBottomSafePadPx();
    if (document.documentElement.classList.contains('t2-collapsed')) {
      return safeBot + 132 + lastFeedComposerExtraPx;
    }
    return safeBot + 78 + lastFeedComposerExtraPx;
  }

  function pulseFeedDockTransition(durationMs = 360) {
    document.documentElement.classList.add('is-t2-feed-anim');
    if (t2FeedAnimTimer) clearTimeout(t2FeedAnimTimer);
    t2FeedAnimTimer = setTimeout(() => {
      t2FeedAnimTimer = null;
      document.documentElement.classList.remove('is-t2-feed-anim');
    }, durationMs);
  }

  function syncFeedComposerExtra(animate = false) {
    if (!chatFeed || !composerCapsule) return;
    if (kbOverlayActive || state.micState !== 'idle' || state.micStarting) return;
    const attachTray = document.getElementById('attachTray');
    const attachH = attachTray ? Math.round(attachTray.offsetHeight || 0) : 0;
    const capH = Math.round(composerCapsule.offsetHeight || 60);
    const extra = Math.max(0, (capH - 60) + attachH);
    if (extra === lastFeedComposerExtraPx) return;
    lastFeedComposerExtraPx = extra;
    if (animate) pulseFeedDockTransition(340);
    chatFeed.style.setProperty('--feed-composer-extra', `${extra}px`);
  }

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
    const defaultPad = getFeedDefaultPadBottomPx();
    const shrinkPad = Boolean(opts && opts.shrinkPad);
    const startPad = shrinkPad ? (parseFloat(chatFeed.style.paddingBottom) || defaultPad) : null;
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
      if (APP.feed && typeof APP.feed.saveCurrentScrollPosition === 'function') {
        APP.feed.saveCurrentScrollPosition(false);
      } else if (state.activeChatId && core.recordChatScrollPosition) {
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
        const minNeededPad = defaultPad + Math.max(0, curScroll - naturalMax);
        const easedPad = startPad + (defaultPad - startPad) * eased;
        chatFeed.style.paddingBottom = `${Math.max(defaultPad, Math.ceil(Math.max(minNeededPad, easedPad)))}px`;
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
    tier2PinBottomActive = false;
    if (kbOverlayActive || editScrollAnim) {
      userScrolledFeedDuringKb = true;
      cancelEditScrollAnim(false);
    }
  }, { passive: true });

  chatFeed.addEventListener('wheel', () => {
    tier2PinBottomActive = false;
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
    let rect = tier2Row ? tier2Row.getBoundingClientRect() : null;
    if (!rect || !rect.height) {
      rect = composerCapsule ? composerCapsule.getBoundingClientRect() : null;
    }
    if (!rect || !rect.height) return 166;
    const shellRect = appShell.getBoundingClientRect();
    const refBottom = shellRect.height > 0 ? shellRect.bottom : getFullShellHeightPx();
    return Math.max(76, Math.round(refBottom - rect.top + 10));
  }

  function getComposerMaxInputHeightPx() {
    if (!kbOverlayActive || document.activeElement !== chatInput) return 156;
    const vv = window.visualViewport;
    const vh = vv ? Math.round(vv.height) : window.innerHeight;
    const hdr = document.getElementById('topHeader');
    const heroEl = !document.documentElement.classList.contains('t2-collapsed') ? document.getElementById('heroBanner') : null;
    const heroBot = heroEl ? Math.ceil(heroEl.getBoundingClientRect().bottom) : 0;
    const hdrBot = Math.max(heroBot, hdr ? Math.ceil(hdr.getBoundingClientRect().bottom) : Math.ceil(getTopSafeInsetPx() + 56));
    const attachTray = document.getElementById('attachTray');
    const attachH = attachTray ? Math.ceil(attachTray.offsetHeight || 0) : 0;
    const chromeH = 44 + 26 + 16 + attachH + 34;
    const avail = Math.floor(vh - hdrBot - chromeH);
    return Math.max(68, Math.min(204, avail));
  }

  function syncKbChatFeedPadding(pinBottom = false) {
    if (!kbOverlayActive || !document.body.classList.contains('kb-chat-open') || !chatFeed || !bottomDock) return;
    const dockH = Math.round(bottomDock.getBoundingClientRect().height || 78);
    const prevDockH = lastKbDockH;
    const distFromBottom = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
    const wasNearBottom = distFromBottom <= 96;
    const targetPad = Math.max(getFeedDefaultPadBottomPx(), lastKbHeightPx + dockH + 14);
    const curPad = parseFloat(chatFeed.style.paddingBottom) || 0;
    if (Math.abs(curPad - targetPad) >= 2) {
      chatFeed.style.paddingBottom = `${targetPad}px`;
    }
    if ((pinBottom || (wasNearBottom && prevDockH > 0 && dockH !== prevDockH)) && !userScrolledFeedDuringKb) {
      const nextMax = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
      chatFeed.scrollTop = nextMax;
    }
    lastKbDockH = dockH;
    const hfOverlayKbEl = document.getElementById('handsFreeOverlay');
    if (hfOverlayKbEl) hfOverlayKbEl.style.setProperty('--hf-dock-clearance', `${dockH + lastKbHeightPx}px`);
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
    syncFeedComposerExtra(true);
  }

  function resetPreviewPanelKeyboardLayout() {
    previewNormalBottomPx = null;
    if (chatPreviewPanelEl) {
      chatPreviewPanelEl.classList.remove('is-kb-open');
      chatPreviewPanelEl.classList.remove('is-kb-input');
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
    const defaultPad = getFeedDefaultPadBottomPx();
    const curFeedPad = parseFloat(chatFeed.style.paddingBottom) || 0;
    const hadFeedPad = curFeedPad > defaultPad + 1;

    kbOverlayActive = false;
    kbChatWasOpen = false;
    lastKbHeightPx = 0;
    lastKbDockH = 0;
    userScrolledFeedDuringKb = false;
    document.body.classList.remove('kb-chat-open');
    kbPanelLift = 0;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    if (composerCapsule) composerCapsule.style.removeProperty('--composer-max-h');
    if (chatInput && chatInput.value) {
      updateComposerLayout();
    }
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

    if (hadFeedPad) {
      const extraPad = Math.max(0, curFeedPad - defaultPad);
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
      const enteringKbChat = !kbChatWasOpen;
      const distBeforeKb = chatFeed ? (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) : 9999;
      const shouldPinBottom = enteringKbChat && distBeforeKb <= 96 && !userScrolledFeedDuringKb;

      kbChatWasOpen = true;
      document.body.classList.add('kb-chat-open');
      cancelEditScrollAnim(false);
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (audioPanelScrollEl) audioPanelScrollEl.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      if (personaPanelScrollEl) personaPanelScrollEl.style.paddingBottom = '';
      if (drawer) drawer.style.paddingBottom = '';
      if (historyDrawerEl) historyDrawerEl.style.paddingBottom = '';

      bottomDock.style.bottom = `${kbHeight}px`;
      bottomDock.style.paddingBottom = '10px';
      updateComposerLayout();
      syncKbChatFeedPadding(shouldPinBottom);
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    kbChatWasOpen = false;
    lastKbDockH = 0;
    document.body.classList.remove('kb-chat-open');
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';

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
        chatPreviewPanelEl.classList.toggle('is-kb-input', activeEl === chatPreviewInputEl);
        chatPreviewPanelEl.style.top = '0px';
        chatPreviewPanelEl.style.bottom = `${nextBottom}px`;
        chatPreviewPanelEl.style.height = 'auto';
        chatPreviewPanelEl.style.maxHeight = `${availH}px`;
        chatPreviewPanelEl.style.transform = 'translate3d(0, 0, 0)';
        chatPreviewPanelEl.style.zIndex = '12';

        if (activeEl === chatPreviewInputEl) {
          const hdrEl = chatPreviewPanelEl.querySelector('.chat-preview-header');
          const tbEl = chatPreviewPanelEl.querySelector('.chat-preview-toolbar');
          const hdrH = hdrEl ? Math.ceil(hdrEl.getBoundingClientRect().height) : 74;
          const tbH = tbEl ? Math.ceil(tbEl.getBoundingClientRect().height) : 40;
          const maxTaH = Math.max(54, Math.min(164, Math.floor(availH - (hdrH + tbH + 112))));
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
        const targetPad = Math.max(getFeedDefaultPadBottomPx(), kbHeight + 48);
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
    if (chatPreviewPanelEl && e.target === chatPreviewInputEl) {
      chatPreviewPanelEl.classList.add('is-kb-input');
    }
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
        const dockTop = bottomDock ? Math.floor(bottomDock.getBoundingClientRect().top) : Math.floor(feedRect.bottom);
        const visibleFeedBottom = Math.min(Math.floor(feedRect.bottom), dockTop) - 12;
        const targetScroll = computeEditRevealTargetScroll(editCard, Math.ceil(feedRect.top) + 8, visibleFeedBottom);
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
      if (chatPreviewPanelEl && document.activeElement !== chatPreviewInputEl) {
        chatPreviewPanelEl.classList.remove('is-kb-input');
      }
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
    if (APP.feed && typeof APP.feed.wakeCompositor === 'function') {
      APP.feed.wakeCompositor();
    }
  });

  /* =========================================================================
     SCROLL-TO-BOTTOM FLOATING BUTTON VISIBILITY
     ========================================================================= */
  let lastScrollBtnVisible = null;
  let scrollBtnRafId = null;

  function getScrollBottomThresholdPx() {
    const screenH = chatFeed.clientHeight || window.innerHeight || 600;
    return Math.max(120, Math.round(screenH * 0.5));
  }

  function updateScrollBottomBtn(inRaf = false) {
    const distFromBottom = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
    const shouldShow =
      distFromBottom >= getScrollBottomThresholdPx() &&
      !state.activeBottomPanel &&
      !isAnyPickerOpen();
    if (shouldShow !== lastScrollBtnVisible) {
      lastScrollBtnVisible = shouldShow;
      scrollBottomBtn.classList.toggle('visible', shouldShow);
      muteGlassTargetsDuringMotion(['scrollBtn'], shouldShow ? 200 : 0);
    }
    if (inRaf && glassScatterRafId === null) {
      syncGlassAmbientScatter();
    } else {
      scheduleGlassScatterSync(0);
    }
    return shouldShow;
  }

  /* =========================================================================
     FAKE BACKDROP TEXT LAYERS (ALL GLASS BUTTONS) & PLAYBACK PILL WIDTH SYNC
     Each glass host (#topHeader, #bottomDock, #historyPanelHeader) renders a
     centered fake text line strictly BELOW its blur/scrim and glass buttons
     so native scrim + backdrop-filter produce 1:1 optical match with real
     content. Opacity is locked frame-for-frame to actual ink/card area
     strictly INSIDE each button's inner glass box (zero pre-trigger margin).
     ========================================================================= */
  const hdrEl = document.getElementById('topHeader');
  const hdrFakeTextLayerEl = document.getElementById('hdrFakeTextLayer');
  const dockFakeTextLayerEl = document.getElementById('dockFakeTextLayer');
  const historyPanelHeaderEl = document.getElementById('historyPanelHeader');
  const historyFakeTextLayerEl = document.getElementById('historyFakeTextLayer');
  const historyBottomDockEl = document.getElementById('historyBottomDock');
  const historyBottomDockBarEl = document.getElementById('historyBottomDockBar');
  const historyDockFakeTextLayerEl = document.getElementById('historyDockFakeTextLayer');
  const t2ModesPairEl = tier2Row ? tier2Row.querySelector('.t2-modes-pair') : null;
  const glassRange = typeof document.createRange === 'function' ? document.createRange() : null;

  const GLASS_FAKE_LINES = {
    hdrLeft: ['Messages flowing softly under glass', 'Real typography refracted smoothly'],
    hdrNew: ['New thread line', 'Glass surface text'],
    dockAgent: ['Message stream continues under glass', 'Refracted text lines behind controls'],
    dockPlayback: ['Audio playback stream flowing under frosted glass bar', 'Continuous typography refracted across the scrub pill'],
    scrollBtn: ['Scroll down', 'Chat stream'],
    histHdrPill: ['Share & sort threads', 'Archive actions'],
    histDockLeft: ['Search archived chats and filter colors under glass', 'Recent folders and pinned threads behind dock'],
    histDockCenter: ['New folder · New chat · Selection tools under glass', 'Pinned threads and archive actions behind capsule'],
    histDockExit: ['Close history', 'Return chat']
  };

  function makeGlassTarget(cfgItem) {
    if (!cfgItem || !cfgItem.el || !cfgItem.layerEl || !cfgItem.hostEl) return null;
    const slot = document.createElement('div');
    slot.className = 'glass-ft-slot';
    slot.dataset.ftKey = cfgItem.key;
    const pair = GLASS_FAKE_LINES[cfgItem.key] || ['Ambient glass text', 'Refracted chat line'];
    for (let li = 0; li < pair.length; li++) {
      const line = document.createElement('span');
      line.className = 'glass-ft-line';
      line.textContent = pair[li];
      slot.appendChild(line);
    }
    cfgItem.layerEl.appendChild(slot);
    return Object.assign({}, cfgItem, { slot, lastOp: -1, lastGeo: '', holdHiddenUntil: 0 });
  }

  const glassMainTargets = [
    { key: 'hdrLeft', el: document.querySelector('#topHeader .hdr-left-pill'), hostEl: hdrEl, layerEl: hdrFakeTextLayerEl, dock: false, scrollBtn: false },
    { key: 'hdrNew', el: document.getElementById('btn-new-chat'), hostEl: hdrEl, layerEl: hdrFakeTextLayerEl, dock: false, scrollBtn: false },
    { key: 'dockAgent', el: document.querySelector('#tier2Row .t2-agent-pair'), hostEl: bottomDock, layerEl: dockFakeTextLayerEl, dock: true, scrollBtn: false },
    { key: 'dockPlayback', el: document.getElementById('t2PlaybackPill'), hostEl: bottomDock, layerEl: dockFakeTextLayerEl, dock: true, scrollBtn: false },
    { key: 'scrollBtn', el: scrollBottomBtn, hostEl: bottomDock, layerEl: dockFakeTextLayerEl, dock: false, scrollBtn: true }
  ].map(makeGlassTarget).filter(Boolean);

  const glassHistoryTargets = [
    { key: 'histHdrPill', el: document.getElementById('historyHeaderUtilityPill'), hostEl: historyPanelHeaderEl, layerEl: historyFakeTextLayerEl },
    { key: 'histDockLeft', el: document.getElementById('historyDockLeft'), hostEl: historyBottomDockEl, layerEl: historyDockFakeTextLayerEl },
    { key: 'histDockCenter', el: document.getElementById('historyDockCenter'), hostEl: historyBottomDockEl, layerEl: historyDockFakeTextLayerEl },
    { key: 'histDockExit', el: document.getElementById('closeHistoryBtn'), hostEl: historyBottomDockEl, layerEl: historyDockFakeTextLayerEl }
  ].map(makeGlassTarget).filter(Boolean);

  const glassAllTargets = glassMainTargets.concat(glassHistoryTargets);

  let glassScatterRafId = null;
  let glassTrackUntilMs = 0;
  let glassSettleTimer = null;
  const GLASS_SCATTER_CHILD_SEL = '.msg-user-card, .msg-note-card, .ai-content, .msg-attachments, .msg-images, .live-thinking-row';

  function syncPlaybackPillOpenWidth() {
    const pbEl = document.getElementById('t2PlaybackPill');
    if (!pbEl || !t2ModesPairEl) return;
    const availW = Math.floor(t2ModesPairEl.getBoundingClientRect().width || t2ModesPairEl.clientWidth || 0);
    if (availW >= 64) {
      const isCollapsed = document.documentElement.classList.contains('t2-collapsed');
      const headOccupied = isCollapsed ? 44 : 60;
      const revealW = Math.max(48, availW - headOccupied);
      pbEl.style.setProperty('--pb-open-w', `${availW}px`);
      pbEl.style.setProperty('--pb-reveal-w', `${revealW}px`);
    }
  }

  function hideGlassSlot(t) {
    if (!t || !t.slot) return;
    if (t.lastOp !== 0) {
      t.slot.style.opacity = '0';
      t.lastOp = 0;
    }
  }

  function positionGlassSlot(t, r, hostRect, inset) {
    const sx = (r.left - hostRect.left + inset).toFixed(1);
    const sy = (r.top - hostRect.top + inset).toFixed(1);
    const sw = Math.max(0, r.width - inset * 2).toFixed(1);
    const sh = Math.max(0, r.height - inset * 2).toFixed(1);
    const geo = `${sx},${sy},${sw},${sh}`;
    if (geo !== t.lastGeo) {
      t.lastGeo = geo;
      t.slot.style.left = `${sx}px`;
      t.slot.style.top = `${sy}px`;
      t.slot.style.width = `${sw}px`;
      t.slot.style.height = `${sh}px`;
    }
  }

  function muteGlassTargetsDuringMotion(keys, durationMs) {
    const until = performance.now() + Math.max(0, Number(durationMs) || 0);
    for (let i = 0; i < glassAllTargets.length; i++) {
      const t = glassAllTargets[i];
      if (!keys || keys.includes(t.key)) {
        t.holdHiddenUntil = Math.max(t.holdHiddenUntil, until);
        hideGlassSlot(t);
      }
    }
    if (glassSettleTimer) clearTimeout(glassSettleTimer);
    glassSettleTimer = setTimeout(() => {
      glassSettleTimer = null;
      scheduleGlassScatterSync(0);
    }, Math.max(20, (Number(durationMs) || 0) + 20));
  }

  function accumulateGlassOverlap(activeTargets, cr, bandTop, bandBot, weight = 1) {
    if (cr.width <= 0 || cr.height <= 0 || cr.bottom <= bandTop || cr.top >= bandBot) return;
    for (let ti = 0; ti < activeTargets.length; ti++) {
      const item = activeTargets[ti];
      if (item.covSum >= 1) continue;
      const ir = item.inner;
      const ovX = Math.min(ir.right, cr.right) - Math.max(ir.left, cr.left);
      if (ovX <= 0) continue;
      const ovY = Math.min(ir.bottom, cr.bottom) - Math.max(ir.top, cr.top);
      if (ovY <= 0) continue;
      const effH = weight < 1 ? ovY : Math.min(ovY, 18);
      const contrib = (ovX * effH * weight) / item.refArea;
      item.covSum = Math.min(1, item.covSum + contrib);
    }
  }

  function accumulateTextNodesOverlap(activeTargets, containerEl, bandTop, bandBot) {
    if (!glassRange || !containerEl) return;
    const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const val = node.nodeValue;
      if (!val || !/\S/.test(val)) continue;
      try {
        glassRange.selectNodeContents(node);
        const rects = glassRange.getClientRects();
        for (let ri = 0; ri < rects.length; ri++) {
          accumulateGlassOverlap(activeTargets, rects[ri], bandTop, bandBot, 1);
        }
      } catch (_) {}
    }
  }

  function applyGlassSlotOpacities(activeTargets, baseOp) {
    for (let ti = 0; ti < activeTargets.length; ti++) {
      const item = activeTargets[ti];
      const nextOp = Math.round(Math.max(0, 1 - item.covSum) * baseOp * 1000) / 1000;
      if (item.t.lastOp < 0 || Math.abs(nextOp - item.t.lastOp) >= 0.005) {
        item.t.slot.style.opacity = String(nextOp);
        item.t.lastOp = nextOp;
      }
    }
  }

  function makeActiveGlassEntry(t, r, inset) {
    const inner = {
      left: r.left + inset,
      right: r.right - inset,
      top: r.top + inset,
      bottom: r.bottom - inset
    };
    const innerW = Math.max(16, inner.right - inner.left);
    return { t, r, inner, refArea: Math.max(240, innerW * 18), covSum: 0 };
  }

  function syncHistoryGlassFakeText(nowMs, isOverride) {
    if (glassHistoryTargets.length === 0) return;
    const isHistOpen = Boolean(historyDrawerEl && historyDrawerEl.classList.contains('open'));
    const isDragging = Boolean(historyDrawerEl && historyDrawerEl.classList.contains('is-dragging-items'));
    const isPreviewOpen = Boolean(chatPreviewPanelEl && chatPreviewPanelEl.classList.contains('open'));
    if (!isHistOpen || isPreviewOpen || isDragging || state.handsFree || state.micState !== 'idle') {
      for (let i = 0; i < glassHistoryTargets.length; i++) hideGlassSlot(glassHistoryTargets[i]);
      return;
    }

    const isLightMenu = isOverride
      ? isDemoHexLight(window.getComputedStyle(document.documentElement).getPropertyValue('--cs-menu-bg'))
      : false;
    if (historyFakeTextLayerEl) historyFakeTextLayerEl.classList.toggle('is-light-field', isLightMenu);
    if (historyDockFakeTextLayerEl) historyDockFakeTextLayerEl.classList.toggle('is-light-field', isLightMenu);

    const hdrRect = historyPanelHeaderEl ? historyPanelHeaderEl.getBoundingClientRect() : null;
    const dockRect = historyBottomDockEl ? historyBottomDockEl.getBoundingClientRect() : null;

    const activeTargets = [];
    let minTop = Infinity;
    let maxBot = -Infinity;

    for (let i = 0; i < glassHistoryTargets.length; i++) {
      const t = glassHistoryTargets[i];
      if (!t.slot) continue;
      if (nowMs < t.holdHiddenUntil || t.el.hidden) {
        hideGlassSlot(t);
        continue;
      }
      const hostRect = t.hostEl === historyPanelHeaderEl ? hdrRect : dockRect;
      if (!hostRect || hostRect.width <= 0 || hostRect.height <= 0) {
        hideGlassSlot(t);
        continue;
      }
      const r = t.el.getBoundingClientRect();
      if (r.width <= 12 || r.height <= 12) {
        hideGlassSlot(t);
        continue;
      }
      const inset = 4;
      positionGlassSlot(t, r, hostRect, inset);
      const entry = makeActiveGlassEntry(t, r, inset);
      activeTargets.push(entry);
      if (entry.inner.top < minTop) minTop = entry.inner.top;
      if (entry.inner.bottom > maxBot) maxBot = entry.inner.bottom;
    }

    if (activeTargets.length === 0) return;

    const listHosts = [
      document.getElementById('historyPinnedList'),
      dom.chatListEl || document.getElementById('chatList')
    ];
    for (let hi = 0; hi < listHosts.length; hi++) {
      const listEl = listHosts[hi];
      if (!listEl) continue;
      const rows = listEl.querySelectorAll('.chat-item, .folder-item, .folder-header, .chat-row');
      const items = rows.length > 0 ? rows : listEl.children;
      for (let i = 0; i < items.length; i++) {
        const el = items[i];
        if (!el || el.nodeType !== 1) continue;
        const rr = el.getBoundingClientRect();
        if (rr.width <= 0 || rr.height <= 0 || rr.bottom <= minTop || rr.top >= maxBot) continue;
        accumulateGlassOverlap(activeTargets, rr, minTop, maxBot, 0.28);
        accumulateTextNodesOverlap(activeTargets, el, minTop, maxBot);
      }
    }

    applyGlassSlotOpacities(activeTargets, isOverride ? 0.16 : 0.18);
  }

  function syncGlassAmbientScatter() {
    const nowMs = performance.now();
    const root = document.documentElement;
    const isOverride = root.classList.contains('cs-override');

    syncHistoryGlassFakeText(nowMs, isOverride);

    if (!chatFeed || glassMainTargets.length === 0) return;

    const overlayBlocking = Boolean(
      state.handsFree ||
      state.micState !== 'idle' ||
      (drawer && drawer.classList.contains('open')) ||
      (historyDrawerEl && historyDrawerEl.classList.contains('open')) ||
      (audioPanel && audioPanel.classList.contains('open')) ||
      (personaPanel && personaPanel.classList.contains('open'))
    );
    if (overlayBlocking) {
      for (let i = 0; i < glassMainTargets.length; i++) hideGlassSlot(glassMainTargets[i]);
      return;
    }

    const isCollapsed = root.classList.contains('t2-collapsed');
    const isKbChat = document.body.classList.contains('kb-chat-open');
    const inHeroBanner = !isCollapsed;

    const hdrRect = hdrEl ? hdrEl.getBoundingClientRect() : null;
    const dockRect = bottomDock ? bottomDock.getBoundingClientRect() : null;
    const activeTargets = [];
    let minTop = Infinity;
    let maxBot = -Infinity;

    for (let i = 0; i < glassMainTargets.length; i++) {
      const t = glassMainTargets[i];
      if (!t.slot) continue;
      if (nowMs < t.holdHiddenUntil) {
        hideGlassSlot(t);
        continue;
      }
      if (inHeroBanner && (t.dock || t.hostEl === hdrEl)) {
        hideGlassSlot(t);
        continue;
      }
      if (t.dock && isKbChat) {
        hideGlassSlot(t);
        continue;
      }
      if (t.scrollBtn && !t.el.classList.contains('visible')) {
        hideGlassSlot(t);
        continue;
      }
      const hostRect = t.hostEl === hdrEl ? hdrRect : dockRect;
      if (!hostRect || hostRect.width <= 0) {
        hideGlassSlot(t);
        continue;
      }
      const r = t.el.getBoundingClientRect();
      if (r.width <= 12 || r.height <= 12) {
        hideGlassSlot(t);
        continue;
      }
      const inset = t.scrollBtn ? 4.5 : 4;
      positionGlassSlot(t, r, hostRect, inset);
      const entry = makeActiveGlassEntry(t, r, inset);
      activeTargets.push(entry);
      if (entry.inner.top < minTop) minTop = entry.inner.top;
      if (entry.inner.bottom > maxBot) maxBot = entry.inner.bottom;
    }

    if (activeTargets.length === 0) return;

    const blocks = chatFeed.children;
    for (let bi = 0; bi < blocks.length; bi++) {
      const blk = blocks[bi];
      if (!blk || blk.nodeType !== 1) continue;
      const br = blk.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || br.bottom <= minTop || br.top >= maxBot) continue;

      if (blk.classList.contains('msg-block')) {
        const parts = blk.querySelectorAll(GLASS_SCATTER_CHILD_SEL);
        if (parts.length > 0) {
          for (let pi = 0; pi < parts.length; pi++) {
            const p = parts[pi];
            const pr = p.getBoundingClientRect();
            if (pr.width <= 0 || pr.height <= 0 || pr.bottom <= minTop || pr.top >= maxBot) continue;

            if (p.classList.contains('ai-content')) {
              const codeCards = p.querySelectorAll('.code-block-wrap');
              for (let ci = 0; ci < codeCards.length; ci++) {
                accumulateGlassOverlap(activeTargets, codeCards[ci].getBoundingClientRect(), minTop, maxBot, 0.32);
              }
              accumulateTextNodesOverlap(activeTargets, p, minTop, maxBot);
            } else if (p.classList.contains('msg-user-card') || p.classList.contains('msg-note-card')) {
              accumulateGlassOverlap(activeTargets, pr, minTop, maxBot, 0.32);
              accumulateTextNodesOverlap(activeTargets, p, minTop, maxBot);
            } else if (p.classList.contains('msg-images') || p.classList.contains('msg-attachments') || p.classList.contains('live-thinking-row')) {
              accumulateGlassOverlap(activeTargets, pr, minTop, maxBot, 1);
            }
          }
        }
      } else if (!blk.classList.contains('chat-empty')) {
        accumulateGlassOverlap(activeTargets, br, minTop, maxBot, 0.45);
        accumulateTextNodesOverlap(activeTargets, blk, minTop, maxBot);
      }
    }

    applyGlassSlotOpacities(activeTargets, isOverride ? 0.16 : 0.18);
  }

  function scheduleGlassScatterSync(trackMs = 0) {
    if (trackMs > 0) {
      const targetEnd = performance.now() + trackMs;
      if (targetEnd > glassTrackUntilMs) glassTrackUntilMs = targetEnd;
    }
    if (glassScatterRafId !== null) return;
    const step = (now) => {
      glassScatterRafId = null;
      syncGlassAmbientScatter();
      if (now < glassTrackUntilMs) {
        glassScatterRafId = requestAnimationFrame(step);
      }
    };
    glassScatterRafId = requestAnimationFrame(step);
  }

  if (historyPanelScrollEl) {
    historyPanelScrollEl.addEventListener('scroll', () => scheduleGlassScatterSync(0), { passive: true });
  }

  if (typeof MutationObserver === 'function') {
    try {
      const glassMo = new MutationObserver(() => scheduleGlassScatterSync(0));
      if (chatFeed) glassMo.observe(chatFeed, { childList: true, characterData: true, subtree: true });
      if (dom.chatListEl) glassMo.observe(dom.chatListEl, { childList: true });
      const histPinnedListEl = document.getElementById('historyPinnedList');
      if (histPinnedListEl) glassMo.observe(histPinnedListEl, { childList: true });
      if (historyDrawerEl) glassMo.observe(historyDrawerEl, { attributes: true, attributeFilter: ['class'] });
      if (historyBottomDockBarEl) {
        const histDockMo = new MutationObserver(() => {
          muteGlassTargetsDuringMotion(['histDockLeft', 'histDockCenter'], 540);
        });
        histDockMo.observe(historyBottomDockBarEl, { attributes: true, attributeFilter: ['class'] });
      }
      if (chatPreviewPanelEl) glassMo.observe(chatPreviewPanelEl, { attributes: true, attributeFilter: ['class'] });
      if (drawer) glassMo.observe(drawer, { attributes: true, attributeFilter: ['class'] });
      if (audioPanel) glassMo.observe(audioPanel, { attributes: true, attributeFilter: ['class'] });
      if (personaPanel) glassMo.observe(personaPanel, { attributes: true, attributeFilter: ['class'] });
      if (document.body) glassMo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      if (document.documentElement) glassMo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    } catch (_) {}
  }

  requestAnimationFrame(() => {
    syncPlaybackPillOpenWidth();
    syncGlassAmbientScatter();
  });

  chatFeed.addEventListener('scroll', () => {
    if (scrollBtnRafId) return;
    scrollBtnRafId = requestAnimationFrame(() => {
      scrollBtnRafId = null;
      updateScrollBottomBtn(true);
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
    // Never short-circuit clearing an empty draft: external writers or pre-debounce sends must always purge localStorage
    if (text && lastSavedComposerDraft === text) return;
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

  function clearComposerDraft() {
    writeComposerDraftNow('');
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

    const maxInputH = getComposerMaxInputHeightPx();
    composerCapsule.style.setProperty('--composer-max-h', `${maxInputH}px`);

    if (!hasAnyText) {
      composerCapsule.classList.remove('is-expanded');
      state.isExpanded = false;
      chatInput.style.height = '';
      if (kbOverlayActive && document.body.classList.contains('kb-chat-open')) {
        syncKbChatFeedPadding(false);
      }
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
      if (kbOverlayActive && document.body.classList.contains('kb-chat-open')) {
        syncKbChatFeedPadding(false);
      }
      syncFloatingPanelsPosition();
      return;
    }

    composerCapsule.classList.add('is-expanded');
    state.isExpanded = true;
    chatInput.style.height = 'auto';
    const targetHeight = Math.min(chatInput.scrollHeight, maxInputH);
    chatInput.style.height = `${Math.max(25, targetHeight)}px`;
    if (chatInput.dataset.jumpCaretEnd === '1') {
      chatInput.scrollTop = chatInput.scrollHeight;
    }
    if (kbOverlayActive && document.body.classList.contains('kb-chat-open')) {
      syncKbChatFeedPadding(false);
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
    syncPlaybackPillOpenWidth();
    if (APP.spinner && typeof APP.spinner.syncLayout === 'function') {
      APP.spinner.syncLayout();
    }
    updateScrollBottomBtn();
    scheduleGlassScatterSync(0);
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

  /* =========================================================================
     1A. FLOATING HEADER BURGER MENU (Search & Settings)
     ========================================================================= */
  const headerBurgerBtn = document.getElementById('btn-header-burger');
  const headerBurgerBackdrop = document.getElementById('headerBurgerBackdrop');
  const headerBurgerMenu = document.getElementById('headerBurgerMenu');

  function isHeaderBurgerOpen() {
    return Boolean(headerBurgerMenu && headerBurgerMenu.classList.contains('open'));
  }

  function closeHeaderBurger() {
    if (headerBurgerMenu) {
      headerBurgerMenu.classList.remove('open');
      headerBurgerMenu.setAttribute('aria-hidden', 'true');
    }
    if (headerBurgerBackdrop) {
      headerBurgerBackdrop.classList.remove('visible');
      headerBurgerBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (headerBurgerBtn) {
      headerBurgerBtn.classList.remove('is-active');
      headerBurgerBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function openHeaderBurger() {
    if (!headerBurgerMenu || state.micState !== 'idle' || state.micStarting) return;
    if (state.openPopover && ui.closePopover) ui.closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (isAnyPickerOpen()) {
      closePersonaPicker();
      closeVoicePicker();
    }
    if (ui.isVoicePresetContextMenuOpen && ui.isVoicePresetContextMenuOpen()) {
      ui.closeVoicePresetContextMenu();
    }
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    headerBurgerMenu.classList.add('open');
    headerBurgerMenu.setAttribute('aria-hidden', 'false');
    if (headerBurgerBackdrop) {
      headerBurgerBackdrop.classList.add('visible');
      headerBurgerBackdrop.setAttribute('aria-hidden', 'false');
    }
    if (headerBurgerBtn) {
      headerBurgerBtn.classList.add('is-active');
      headerBurgerBtn.setAttribute('aria-expanded', 'true');
    }
  }

  if (headerBurgerBtn) {
    headerBurgerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || state.micStarting) return;
      if (isHeaderBurgerOpen()) closeHeaderBurger();
      else openHeaderBurger();
    });
  }

  if (headerBurgerBackdrop) {
    headerBurgerBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeHeaderBurger();
    });
  }

  if (headerBurgerMenu) {
    headerBurgerMenu.addEventListener('click', (e) => {
      const item = e.target && e.target.closest ? e.target.closest('.header-burger-item') : null;
      if (item) closeHeaderBurger();
    });
  }

  function setBottomPanel(nextPanel) {
    if ((state.micState !== 'idle' || state.micStarting) && nextPanel !== null) return;
    const prevPanel = state.activeBottomPanel;

    if (ui.isVoicePresetContextMenuOpen && ui.isVoicePresetContextMenuOpen()) {
      ui.closeVoicePresetContextMenu();
    }
    if (nextPanel !== null && isAnyPickerOpen()) {
      closePersonaPicker();
      closeVoicePicker();
    }
    if (isHeaderBurgerOpen()) {
      closeHeaderBurger();
    }
    if (state.openPopover && ui.closePopover) {
      ui.closePopover();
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
    const heroInfoBtn = document.getElementById('heroInfoBtn');
    if (heroInfoBtn) heroInfoBtn.classList.toggle('is-active', isPersona);

    const audioCloseBtn = ui.getAudioPanelCloseBtn ? ui.getAudioPanelCloseBtn() : document.getElementById('audioPanelCloseBtn');
    if (isAudio && ui.wasAudioDraftDirty && ui.wasAudioDraftDirty()) {
      triggerFabMainRecoil(audioCloseBtn, audioPanel);
    } else if (!isAudio) {
      cancelFabMainRecoil(audioCloseBtn);
    }

    if (isPersona && ui.wasPersonaDraftDirty && ui.wasPersonaDraftDirty()) {
      triggerFabMainRecoil(personaPanelCloseBtn, personaPanel);
    } else if (!isPersona) {
      cancelFabMainRecoil(personaPanelCloseBtn);
    }

    if (prevPanel !== null && nextPanel === null && APP.feed && typeof APP.feed.wakeCompositor === 'function') {
      APP.feed.wakeCompositor();
    }

    updateScrollBottomBtn();
  }

  function toggleBottomPanel(panelName) {
    if (state.micState !== 'idle' || state.micStarting) return;
    const wasOpen = state.activeBottomPanel === panelName;
    setBottomPanel(wasOpen ? null : panelName);
  }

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
    const raw = String(ttsId || '').trim();
    const low = raw.toLowerCase();
    const prof = getTtsProfile(raw);
    const provider = prof && prof.provider ? prof.provider : '';
    if (provider === 'fish') return 'Fish Audio';
    if (provider === 'gemini') return 'Gemini TTS';
    if (provider === 'grok') return 'Grok Voice';
    if (provider === 'eleven') return 'ElevenLabs';
    if (provider === 'mistral') return 'Mistral Voxtral';
    if (provider === 'heygen') return 'HeyGen';
    if (/^(?:openai\/)?(?:gpt-4o-mini-tts|tts-1(?:-hd)?)$/i.test(low)) return 'OpenAI TTS';
    const found = Array.isArray(TTS_MODELS) ? TTS_MODELS.find((t) => t && t.id === raw) : null;
    if (found && found.name) return found.name;
    return raw || 'TTS';
  }

  function formatShortVoiceId(rawId) {
    const clean = String(rawId || '').trim();
    if (!clean) return '';
    if (clean.length <= 9) return `ID ${clean}`;
    return `ID ${clean.slice(0, 4)}…${clean.slice(-4)}`;
  }


  dockScrim.addEventListener('click', () => setBottomPanel(null));

  /* =========================================================================
     1B. TIER-2 GRAPHITE PILL VERTICAL SWIPE COLLAPSE / EXPAND
     ========================================================================= */
  const TIER2_COLLAPSED_STORAGE_KEY = 'OpenRouterPWA_Tier2Collapsed_v1';
  const HERO_COMPACT_STORAGE_KEY = 'OpenRouterPWA_HeroCompact_v1';
  const TIER2_SWIPE_THRESHOLD_PX = 20;
  let tier2Collapsed = document.documentElement.classList.contains('t2-collapsed');
  try {
    if (!tier2Collapsed && window.localStorage && window.localStorage.getItem(TIER2_COLLAPSED_STORAGE_KEY) === '1') {
      tier2Collapsed = true;
    }
  } catch (_) {}

  let heroCompact = document.documentElement.classList.contains('hero-compact');
  try {
    if (!heroCompact && !tier2Collapsed && window.localStorage && window.localStorage.getItem(HERO_COMPACT_STORAGE_KEY) === '1') {
      heroCompact = true;
    }
  } catch (_) {}
  if (tier2Collapsed) heroCompact = false;

  let tier2LayoutSyncRaf = null;
  let tier2LayoutSyncUntil = 0;
  let tier2PinBottomActive = false;

  function scheduleTier2PanelSync(durationMs = 320, pinBottom = false) {
    tier2LayoutSyncUntil = Date.now() + durationMs;
    if (pinBottom) tier2PinBottomActive = true;
    if (tier2LayoutSyncRaf) return;
    const step = () => {
      syncFloatingPanelsPosition();
      if (kbOverlayActive) {
        syncViewport();
      }
      if (tier2PinBottomActive && chatFeed) {
        chatFeed.scrollTop = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
      }
      updateScrollBottomBtn();
      if (Date.now() < tier2LayoutSyncUntil) {
        tier2LayoutSyncRaf = requestAnimationFrame(step);
      } else {
        tier2LayoutSyncRaf = null;
        tier2PinBottomActive = false;
      }
    };
    tier2LayoutSyncRaf = requestAnimationFrame(step);
  }

  let t2RimLastSig = '';

  let t2MorphTimer = null;
  let t2PillG2LastW = 0;
  let t2PillG2LastH = 0;
  const t2PillShellEl = document.getElementById('t2PillShell');
  const t2PillBgEl = document.getElementById('t2PillBg');
  const t2PillRimSvgEl = document.getElementById('t2PillRimSvg');
  const t2PillRimGradEl = document.getElementById('t2PillRimGrad');
  const t2PillRimClipPathEl = document.getElementById('t2PillRimClipPath');
  const t2PillRimStrokeEl = document.getElementById('t2PillRimStroke');

  function buildT2PillG2Path(w, h) {
    const H = Math.max(10, Number(h) || 88);
    const W = Math.max(H, Number(w) || 358);
    const halfH = H / 2;
    const R = halfH * 0.992;
    const theta = 20 * Math.PI / 180;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const tanT = Math.tan(theta);
    const xJ = R * (1 - sinT);
    const yJ = halfH - R * cosT;
    const c = yJ / sinT;
    const xP2 = xJ + yJ / tanT;
    const b = (1.5 * c * c) / (R * sinT);
    const p = Math.min(W / 2, xP2 + 2 * b);
    const xP2c = Math.min(xP2, p);
    const a = Math.max(0, p - xP2c - b);
    const xP1 = Math.max(xP2c, p - a);
    const f = (v) => v.toFixed(2);
    return [
      `M ${f(W - p)} 0`,
      `C ${f(W - xP1)} 0 ${f(W - xP2c)} 0 ${f(W - xJ)} ${f(yJ)}`,
      `A ${f(R)} ${f(R)} 0 0 1 ${f(W - xJ)} ${f(H - yJ)}`,
      `C ${f(W - xP2c)} ${f(H)} ${f(W - xP1)} ${f(H)} ${f(W - p)} ${f(H)}`,
      `L ${f(p)} ${f(H)}`,
      `C ${f(xP1)} ${f(H)} ${f(xP2c)} ${f(H)} ${f(xJ)} ${f(H - yJ)}`,
      `A ${f(R)} ${f(R)} 0 0 1 ${f(xJ)} ${f(yJ)}`,
      `C ${f(xP2c)} 0 ${f(xP1)} 0 ${f(p)} 0`,
      'Z'
    ].join(' ');
  }

  let t2PillRimGroupEl = null;
  let t2PillGlassGrad1El = null;
  let t2PillGlassGrad2El = null;
  let t2PillGlassStroke1El = null;
  let t2PillGlassStroke2El = null;
  let t2PillEdgeGroupEl = null;
  let t2PillEdgeVignetteEls = [];
  let t2PillEdgeHairlineEl = null;
  let t2PillEdgeFeatherEls = [];

  function ensureT2PillRimGroup() {
    if (!t2PillRimSvgEl || !t2PillRimStrokeEl) return null;
    if (t2PillRimGroupEl && t2PillRimGroupEl.parentNode === t2PillRimSvgEl) return t2PillRimGroupEl;
    const svgNs = 'http://www.w3.org/2000/svg';
    let grp = document.getElementById('t2PillRimGroup');
    if (!grp) {
      grp = document.createElementNS(svgNs, 'g');
      grp.setAttribute('id', 't2PillRimGroup');
      grp.setAttribute('clip-path', 'url(#t2PillRimClip)');
      grp.setAttribute('opacity', '1');
      t2PillRimSvgEl.appendChild(grp);
    }
    if (t2PillRimStrokeEl.parentNode !== grp) {
      t2PillRimStrokeEl.removeAttribute('clip-path');
      grp.appendChild(t2PillRimStrokeEl);
    }
    t2PillRimGroupEl = grp;
    return grp;
  }

  function ensureT2PillGlassSvgNodes() {
    if (!t2PillRimSvgEl || !t2PillRimGradEl) return false;
    const rimGrp = ensureT2PillRimGroup();
    if (!rimGrp) return false;
    if (t2PillGlassStroke1El && t2PillGlassStroke2El) return true;
    const svgNs = 'http://www.w3.org/2000/svg';
    const defs = t2PillRimSvgEl.querySelector('defs');
    if (!defs) return false;

    const makeRadGrad = (id) => {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElementNS(svgNs, 'radialGradient');
        el.setAttribute('id', id);
        el.setAttribute('gradientUnits', 'userSpaceOnUse');
        el.setAttribute('cx', '0');
        el.setAttribute('cy', '0');
        el.setAttribute('r', '1');
        defs.appendChild(el);
      }
      return el;
    };

    const makeStroke = (id, gradId) => {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElementNS(svgNs, 'path');
        el.setAttribute('id', id);
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', `url(#${gradId})`);
        el.setAttribute('stroke-width', '0');
        el.setAttribute('d', (t2PillRimStrokeEl && t2PillRimStrokeEl.getAttribute('d')) || '');
      }
      el.removeAttribute('clip-path');
      if (el.parentNode !== rimGrp) rimGrp.appendChild(el);
      return el;
    };

    t2PillGlassGrad1El = makeRadGrad('t2PillGlassGrad1');
    t2PillGlassGrad2El = makeRadGrad('t2PillGlassGrad2');
    t2PillGlassStroke1El = makeStroke('t2PillGlassStroke1', 't2PillGlassGrad1');
    t2PillGlassStroke2El = makeStroke('t2PillGlassStroke2', 't2PillGlassGrad2');
    return true;
  }

  function ensureT2PillEdgeSvgNodes() {
    if (!t2PillRimSvgEl || !t2PillRimStrokeEl) return false;
    const rimGrp = ensureT2PillRimGroup();
    if (
      t2PillEdgeGroupEl &&
      t2PillEdgeVignetteEls.length === 4 &&
      t2PillEdgeFeatherEls.length === 4 &&
      t2PillEdgeHairlineEl
    ) {
      return true;
    }
    const svgNs = 'http://www.w3.org/2000/svg';

    let grp = document.getElementById('t2PillEdgeGroup');
    if (!grp) {
      grp = document.createElementNS(svgNs, 'g');
      grp.setAttribute('id', 't2PillEdgeGroup');
      grp.setAttribute('clip-path', 'url(#t2PillRimClip)');
      grp.setAttribute('opacity', '0');
      const anchor = (rimGrp && rimGrp.parentNode === t2PillRimSvgEl) ? rimGrp : t2PillRimStrokeEl;
      t2PillRimSvgEl.insertBefore(grp, anchor);
    }
    t2PillEdgeGroupEl = grp;

    const curD = t2PillRimStrokeEl.getAttribute('d') || '';
    const makePath = (id) => {
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElementNS(svgNs, 'path');
        el.setAttribute('id', id);
        el.setAttribute('fill', 'none');
        el.setAttribute('stroke', 'none');
        el.setAttribute('stroke-width', '0');
        el.setAttribute('d', curD);
        grp.appendChild(el);
      } else if (el.parentNode !== grp) {
        grp.appendChild(el);
      }
      return el;
    };

    t2PillEdgeVignetteEls = [
      makePath('t2PillEdgeVignette0'),
      makePath('t2PillEdgeVignette1'),
      makePath('t2PillEdgeVignette2'),
      makePath('t2PillEdgeVignette3')
    ];
    t2PillEdgeHairlineEl = makePath('t2PillEdgeHairline');
    t2PillEdgeFeatherEls = [
      makePath('t2PillEdgeFeather0'),
      makePath('t2PillEdgeFeather1'),
      makePath('t2PillEdgeFeather2'),
      makePath('t2PillEdgeFeather3')
    ];
    return true;
  }

  function setSvgGradStops(gradEl, stopsData, stopColor = '#ffffff') {
    if (!gradEl) return;
    const stopEls = gradEl.querySelectorAll('stop');
    if (stopEls.length === stopsData.length) {
      for (let i = 0; i < stopsData.length; i++) {
        stopEls[i].setAttribute('offset', `${stopsData[i][0]}%`);
        stopEls[i].setAttribute('stop-color', stopColor);
        stopEls[i].setAttribute('stop-opacity', stopsData[i][1].toFixed(3));
      }
      return;
    }
    const svgNs = 'http://www.w3.org/2000/svg';
    gradEl.innerHTML = '';
    for (let i = 0; i < stopsData.length; i++) {
      const s = document.createElementNS(svgNs, 'stop');
      s.setAttribute('offset', `${stopsData[i][0]}%`);
      s.setAttribute('stop-color', stopColor);
      s.setAttribute('stop-opacity', stopsData[i][1].toFixed(3));
      gradEl.appendChild(s);
    }
  }

  function syncT2PillRimStyle(wOverride, hOverride) {
    if (!t2PillRimGradEl || !t2PillRimStrokeEl) return;
    if (tier2Collapsed) return;
    const root = document.documentElement;
    const hasCustomBg = Boolean(tier2Row && tier2Row.classList.contains('has-custom-bg'));
    const isGlassPlain = root.classList.contains('cs-glass-rim');
    const isNonePlain = root.classList.contains('cs-no-dock-effect');
    const isBgGlass = hasCustomBg && root.classList.contains('cs-bg-glass');
    const isBgEdge = hasCustomBg && root.classList.contains('cs-bg-edge');
    const isLightBg = Boolean(tier2Row && tier2Row.classList.contains('is-light-bg'));
    const isChatLight = root.classList.contains('cs-chat-light');

    const W = wOverride || t2PillG2LastW || 358;
    const H = hOverride || t2PillG2LastH || 88;
    const rootCs = window.getComputedStyle(root);

    const rawW = parseFloat(rootCs.getPropertyValue(hasCustomBg ? '--cs-bg-glass-width' : '--dock-rim-width'));
    const rimW = Number.isFinite(rawW) ? Math.max(0, rawW) : (hasCustomBg ? 0 : 1);
    const rawGrad = (
      hasCustomBg
        ? (rootCs.getPropertyValue('--cs-bg-glass-gradient') || '')
        : (rootCs.getPropertyValue('--dock-rim-gradient-pill') || rootCs.getPropertyValue('--dock-rim-gradient') || '')
    ).trim();
    const rawBgGlassOp = parseFloat(rootCs.getPropertyValue('--cs-bg-glass-opacity'));
    const rimOpacity = hasCustomBg
      ? (Number.isFinite(rawBgGlassOp) ? Math.max(0, Math.min(1, rawBgGlassOp)) : 1)
      : 1;

    const rawEdgeMode = (rootCs.getPropertyValue('--cs-bg-edge-mode') || '').trim().toLowerCase();
    const edgeMode = isBgEdge
      ? ((rawEdgeMode === 'feather' || rawEdgeMode === 'hairline' || rawEdgeMode === 'vignette' || rawEdgeMode === 'custom')
          ? rawEdgeMode
          : 'feather')
      : 'off';
    const rawEdgeFeather = parseFloat(rootCs.getPropertyValue('--cs-bg-edge-feather'));
    const rawEdgeVignette = parseFloat(rootCs.getPropertyValue('--cs-bg-edge-vignette'));
    const rawEdgeHairline = parseFloat(rootCs.getPropertyValue('--cs-bg-edge-hairline'));
    const rawEdgeOp = parseFloat(rootCs.getPropertyValue('--cs-bg-edge-opacity'));

    let edgeFeather = 0;
    let edgeVignette = 0;
    let edgeHairline = 0;
    let edgeOp = 0;
    if (edgeMode === 'feather') {
      edgeFeather = 0.65;
      edgeOp = 1;
    } else if (edgeMode === 'hairline') {
      edgeHairline = 0.65;
      edgeOp = 1;
    } else if (edgeMode === 'vignette') {
      edgeVignette = 0.60;
      edgeOp = 1;
    } else if (edgeMode === 'custom') {
      edgeFeather = Number.isFinite(rawEdgeFeather) ? Math.max(0, Math.min(1, rawEdgeFeather)) : 0.55;
      edgeVignette = Number.isFinite(rawEdgeVignette) ? Math.max(0, Math.min(1, rawEdgeVignette)) : 0.45;
      edgeHairline = Number.isFinite(rawEdgeHairline) ? Math.max(0, Math.min(1, rawEdgeHairline)) : 0.50;
      edgeOp = Number.isFinite(rawEdgeOp) ? Math.max(0, Math.min(1, rawEdgeOp)) : 1;
    }
    const chatBgColor = (rootCs.getPropertyValue('--cs-chat-bg') || rootCs.getPropertyValue('--bg') || '#000000').trim() || '#000000';

    const useGlassMode = hasCustomBg ? isBgGlass : isGlassPlain;
    const hideRim = hasCustomBg ? (!isBgGlass || rimOpacity <= 0.001) : isNonePlain;

    const sig = `${W.toFixed(2)}|${H.toFixed(2)}|${hasCustomBg ? 'bg' : 'pl'}|${isLightBg ? 'L' : 'D'}|${isChatLight ? 'CL' : 'CD'}|${rimW.toFixed(3)}|${rimOpacity.toFixed(3)}|${useGlassMode ? 'g' : 'r'}|${hideRim ? '0' : '1'}|${rawGrad}|${edgeMode !== 'off' ? `ed:${edgeMode},${edgeFeather.toFixed(3)},${edgeVignette.toFixed(3)},${edgeHairline.toFixed(3)},${edgeOp.toFixed(3)},${chatBgColor}` : 'ed0'}`;
    if (sig === t2RimLastSig) return;
    t2RimLastSig = sig;

    const curD = t2PillRimStrokeEl.getAttribute('d') || '';

    // 1. Render GPU-cheap static vector Pill BG Edge Soften inside <g id="t2PillEdgeGroup"> (strictly under Glass Highlight)
    const hasActiveEdge = edgeMode !== 'off' && edgeOp > 0.001 && (edgeFeather > 0.001 || edgeVignette > 0.001 || edgeHairline > 0.001);
    if (hasActiveEdge) {
      if (ensureT2PillEdgeSvgNodes()) {
        t2PillEdgeGroupEl.setAttribute('opacity', edgeOp.toFixed(3));
        if (curD) {
          for (let i = 0; i < t2PillEdgeVignetteEls.length; i++) {
            if (t2PillEdgeVignetteEls[i].getAttribute('d') !== curD) t2PillEdgeVignetteEls[i].setAttribute('d', curD);
          }
          if (t2PillEdgeHairlineEl.getAttribute('d') !== curD) t2PillEdgeHairlineEl.setAttribute('d', curD);
          for (let i = 0; i < t2PillEdgeFeatherEls.length; i++) {
            if (t2PillEdgeFeatherEls[i].getAttribute('d') !== curD) t2PillEdgeFeatherEls[i].setAttribute('d', curD);
          }
        }

        // 4-layer Soft Vignette (smooth perimeter darkening strictly inside G2 contour)
        if (edgeVignette > 0.001) {
          const v = edgeVignette;
          const vigPasses = [
            [(4.5 + 8.5 * v) * 2, 0.065 * v],
            [(2.8 + 5.2 * v) * 2, 0.105 * v],
            [(1.5 + 2.8 * v) * 2, 0.155 * v],
            [(0.7 + 1.2 * v) * 2, 0.210 * v]
          ];
          for (let i = 0; i < 4; i++) {
            const el = t2PillEdgeVignetteEls[i];
            el.setAttribute('stroke', '#000000');
            el.setAttribute('stroke-width', vigPasses[i][0].toFixed(2));
            el.setAttribute('stroke-opacity', vigPasses[i][1].toFixed(3));
          }
        } else {
          for (let i = 0; i < 4; i++) {
            t2PillEdgeVignetteEls[i].setAttribute('stroke', 'none');
            t2PillEdgeVignetteEls[i].setAttribute('stroke-width', '0');
          }
        }

        // Subtle subpixel Inner Hairline (0.95px stroke clipped in half by G2 contour -> ~0.475px inward)
        // Gentle opacity preserves crisp G2 anti-aliasing without darkening bright artwork highlights near the edge
        if (edgeHairline > 0.001) {
          const hlColor = isLightBg ? '#000000' : (isChatLight ? '#000000' : chatBgColor);
          const hlAlpha = (isLightBg ? 0.22 : (isChatLight ? 0.24 : 0.26)) * edgeHairline;
          t2PillEdgeHairlineEl.setAttribute('stroke', hlColor);
          t2PillEdgeHairlineEl.setAttribute('stroke-width', '0.95');
          t2PillEdgeHairlineEl.setAttribute('stroke-opacity', hlAlpha.toFixed(3));
        } else {
          t2PillEdgeHairlineEl.setAttribute('stroke', 'none');
          t2PillEdgeHairlineEl.setAttribute('stroke-width', '0');
        }

        // 4-layer subpixel Edge Feather melting artwork boundary into --cs-chat-bg (eliminates WebKit clip-path stair-stepping)
        if (edgeFeather > 0.001) {
          const f = edgeFeather;
          const featherPasses = [
            [(1.60 + 2.80 * f) * 2, 0.090 * f],
            [(1.05 + 1.55 * f) * 2, 0.170 * f],
            [(0.65 + 0.75 * f) * 2, 0.320 * f],
            [(0.35 + 0.30 * f) * 2, 0.640 * f]
          ];
          for (let i = 0; i < 4; i++) {
            const el = t2PillEdgeFeatherEls[i];
            el.setAttribute('stroke', chatBgColor);
            el.setAttribute('stroke-width', featherPasses[i][0].toFixed(2));
            el.setAttribute('stroke-opacity', featherPasses[i][1].toFixed(3));
          }
        } else {
          for (let i = 0; i < 4; i++) {
            t2PillEdgeFeatherEls[i].setAttribute('stroke', 'none');
            t2PillEdgeFeatherEls[i].setAttribute('stroke-width', '0');
          }
        }
      }
    } else if (t2PillEdgeGroupEl) {
      t2PillEdgeGroupEl.setAttribute('opacity', '0');
      for (let i = 0; i < t2PillEdgeVignetteEls.length; i++) {
        t2PillEdgeVignetteEls[i].setAttribute('stroke', 'none');
        t2PillEdgeVignetteEls[i].setAttribute('stroke-width', '0');
      }
      if (t2PillEdgeHairlineEl) {
        t2PillEdgeHairlineEl.setAttribute('stroke', 'none');
        t2PillEdgeHairlineEl.setAttribute('stroke-width', '0');
      }
      for (let i = 0; i < t2PillEdgeFeatherEls.length; i++) {
        t2PillEdgeFeatherEls[i].setAttribute('stroke', 'none');
        t2PillEdgeFeatherEls[i].setAttribute('stroke-width', '0');
      }
    }

    const clearGlassStrokes = () => {
      if (t2PillGlassStroke1El) {
        t2PillGlassStroke1El.setAttribute('stroke', 'none');
        t2PillGlassStroke1El.setAttribute('stroke-width', '0');
      }
      if (t2PillGlassStroke2El) {
        t2PillGlassStroke2El.setAttribute('stroke', 'none');
        t2PillGlassStroke2El.setAttribute('stroke-width', '0');
      }
    };

    t2PillRimGradEl.setAttribute('x1', ((W - H) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('y1', ((H - W) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('x2', ((3 * W + H) / 4).toFixed(2));
    t2PillRimGradEl.setAttribute('y2', ((3 * H + W) / 4).toFixed(2));

    const rimGrp = ensureT2PillRimGroup();
    if (hideRim || rimW <= 0.001 || rawGrad === 'none') {
      if (rimGrp) rimGrp.setAttribute('opacity', '0');
      t2PillRimStrokeEl.setAttribute('stroke', 'none');
      t2PillRimStrokeEl.setAttribute('stroke-width', '0');
      clearGlassStrokes();
      return;
    }

    const strokeW = (rimW * 2).toFixed(2);
    const stopRx = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*([0-9.]+))?\s*\)\s+([0-9.]+)%/gi;
    const parseStops = (str) => {
      const out = [];
      let mm;
      stopRx.lastIndex = 0;
      while ((mm = stopRx.exec(str)) !== null) {
        const a = mm[1] !== undefined ? Math.max(0, Math.min(1, parseFloat(mm[1]))) : 1;
        const pct = Math.max(0, Math.min(100, parseFloat(mm[2])));
        if (Number.isFinite(a) && Number.isFinite(pct)) out.push([pct, a]);
      }
      return out;
    };

    if (useGlassMode) {
      if (rimGrp) rimGrp.setAttribute('opacity', rimOpacity.toFixed(3));
      const linMatch = rawGrad.match(/linear-gradient\([^()]*(?:\([^()]*\)[^()]*)*\)/i);
      const baseStops = linMatch ? parseStops(linMatch[0]) : [];
      const finalBaseStops = baseStops.length >= 2
        ? baseStops
        : [[0, 0.19], [24, 0.09], [50, 0.045], [76, 0.085], [100, 0.15]];
      const hasBase = finalBaseStops.some((st) => st[1] > 0.001);
      t2PillRimStrokeEl.removeAttribute('stroke-opacity');
      if (hasBase) {
        setSvgGradStops(t2PillRimGradEl, finalBaseStops);
        t2PillRimStrokeEl.setAttribute('stroke', 'url(#t2PillRimGrad)');
        t2PillRimStrokeEl.setAttribute('stroke-width', strokeW);
      } else {
        t2PillRimStrokeEl.setAttribute('stroke', 'none');
        t2PillRimStrokeEl.setAttribute('stroke-width', '0');
      }

      if (ensureT2PillGlassSvgNodes()) {
        if (curD) {
          if (t2PillGlassStroke1El.getAttribute('d') !== curD) t2PillGlassStroke1El.setAttribute('d', curD);
          if (t2PillGlassStroke2El.getAttribute('d') !== curD) t2PillGlassStroke2El.setAttribute('d', curD);
        }
        const radRx = /radial-gradient\(\s*ellipse\s+([0-9.]+)%\s+([0-9.]+)%\s+at\s+([0-9.]+)%\s+([0-9.]+)%\s*,([^()]*(?:\([^()]*\)[^()]*)*)\)/gi;
        const lobes = [];
        let rm;
        while ((rm = radRx.exec(rawGrad)) !== null) {
          lobes.push({
            rxPct: parseFloat(rm[1]),
            ryPct: parseFloat(rm[2]),
            cxPct: parseFloat(rm[3]),
            cyPct: parseFloat(rm[4]),
            stops: parseStops(rm[5])
          });
        }
        const applyLobe = (lobe, gradEl, strokeEl, gradId) => {
          strokeEl.removeAttribute('stroke-opacity');
          if (!lobe || lobe.stops.length < 2 || !lobe.stops.some((st) => st[1] > 0.001)) {
            strokeEl.setAttribute('stroke', 'none');
            strokeEl.setAttribute('stroke-width', '0');
            return;
          }
          const cx = (lobe.cxPct / 100) * W;
          const cy = (lobe.cyPct / 100) * H;
          const rx = Math.max(1, (lobe.rxPct / 100) * W);
          const ry = Math.max(1, (lobe.ryPct / 100) * H);
          gradEl.setAttribute('gradientTransform', `translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(${rx.toFixed(2)} ${ry.toFixed(2)})`);
          setSvgGradStops(gradEl, lobe.stops);
          strokeEl.setAttribute('stroke', `url(#${gradId})`);
          strokeEl.setAttribute('stroke-width', strokeW);
        };
        applyLobe(lobes[0], t2PillGlassGrad1El, t2PillGlassStroke1El, 't2PillGlassGrad1');
        applyLobe(lobes[1], t2PillGlassGrad2El, t2PillGlassStroke2El, 't2PillGlassGrad2');
      }
      return;
    }

    if (rimGrp) rimGrp.setAttribute('opacity', '1');
    clearGlassStrokes();
    const parsedStops = parseStops(rawGrad);
    const stopsData = parsedStops.length >= 2
      ? parsedStops
      : [[1.4, 0.28], [22.8, 0.11], [48.1, 0.035], [73.3, 0.10], [98.6, 0.25]];
    setSvgGradStops(t2PillRimGradEl, stopsData);
    t2PillRimStrokeEl.removeAttribute('stroke-opacity');
    t2PillRimStrokeEl.setAttribute('stroke', 'url(#t2PillRimGrad)');
    t2PillRimStrokeEl.setAttribute('stroke-width', strokeW);
  }

  const t2SupportsCssRound = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('height', 'round(nearest, 10px, 2px)');

  function getExpandedT2PillHeight(rowW) {
    const isMorphing = Boolean(tier2Row && tier2Row.classList.contains('is-t2-morphing'));
    // Measure exact settled shell height (never during morph transition, never t2PillBgEl which is +2px on custom-bg)
    if (!tier2Collapsed && !isMorphing && t2PillShellEl) {
      const shellH = t2PillShellEl.getBoundingClientRect().height;
      if (Number.isFinite(shellH) && shellH >= 80 && shellH <= 108) {
        return Math.round(shellH * 100) / 100;
      }
    }
    if (window.innerWidth >= 520) return 88;
    if (rowW > 0) {
      const rawH = (rowW * 88) / 358;
      const snappedH = t2SupportsCssRound ? (Math.round(rawH / 2) * 2) : rawH;
      return Math.round(Math.max(84, Math.min(104, snappedH)) * 100) / 100;
    }
    return 88;
  }

  function syncT2PillG2Contour(force = false, prewarm = false) {
    if (!tier2Row || !t2PillShellEl) return;
    if (!tier2Collapsed && !t2MorphTimer && tier2Row.classList.contains('is-t2-morphing')) {
      tier2Row.classList.remove('is-t2-morphing');
    }
    if (!force && !prewarm && tier2Row.classList.contains('is-t2-morphing')) return;
    const rowW = Math.round((tier2Row.getBoundingClientRect().width || tier2Row.clientWidth || 0) * 100) / 100;
    if (rowW < 140) return;
    const H = getExpandedT2PillHeight(rowW);
    if (force || Math.abs(rowW - t2PillG2LastW) >= 0.25 || Math.abs(H - t2PillG2LastH) >= 0.25) {
      t2PillG2LastW = rowW;
      t2PillG2LastH = H;
      if (force) t2RimLastSig = '';
      const d = buildT2PillG2Path(rowW, H);
      t2PillShellEl.style.setProperty('--t2-g2-clip', `path("${d}")`);
      if (t2PillRimSvgEl) t2PillRimSvgEl.setAttribute('viewBox', `0 0 ${rowW.toFixed(2)} ${H.toFixed(2)}`);
      if (t2PillRimClipPathEl) t2PillRimClipPathEl.setAttribute('d', d);
      if (t2PillRimStrokeEl) t2PillRimStrokeEl.setAttribute('d', d);
      if (t2PillGlassStroke1El) t2PillGlassStroke1El.setAttribute('d', d);
      if (t2PillGlassStroke2El) t2PillGlassStroke2El.setAttribute('d', d);
      for (let i = 0; i < t2PillEdgeVignetteEls.length; i++) {
        t2PillEdgeVignetteEls[i].setAttribute('d', d);
      }
      if (t2PillEdgeHairlineEl) t2PillEdgeHairlineEl.setAttribute('d', d);
      for (let i = 0; i < t2PillEdgeFeatherEls.length; i++) {
        t2PillEdgeFeatherEls[i].setAttribute('d', d);
      }
      t2PillShellEl.classList.add('has-g2-contour');
      syncT2PillRimStyle(rowW, H);
    } else if (!tier2Collapsed && !t2RimLastSig) {
      syncT2PillRimStyle(rowW, H);
    }
  }

  let autoTtsGlyphGroupEl = null;
  let autoTtsDebossLastAttr = '';

  function ensureAutoTtsDebossSvg() {
    if (!autoTtsBtn) return null;
    if (autoTtsGlyphGroupEl && autoTtsGlyphGroupEl.isConnected) return autoTtsGlyphGroupEl;
    const svg = autoTtsBtn.querySelector('svg');
    if (!svg) return null;
    const svgNs = 'http://www.w3.org/2000/svg';
    const vbW = (svg.viewBox && svg.viewBox.baseVal && svg.viewBox.baseVal.width) || 24;
    const s = vbW / 24;
    const f = (v) => (v * s).toFixed(3);

    const addEl = (parent, tag, attrs) => {
      const el = document.createElementNS(svgNs, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      parent.appendChild(el);
      return el;
    };

    const makeDebossFilter = (defs, id, cfg) => {
      if (document.getElementById(id)) return;
      const flt = addEl(defs, 'filter', {
        id,
        x: '-25%',
        y: '-25%',
        width: '150%',
        height: '150%',
        'color-interpolation-filters': 'sRGB'
      });
      // 1. Translucent carved trench floor (preserves underlying surface/art texture)
      addEl(flt, 'feFlood', { 'flood-color': '#000000', 'flood-opacity': cfg.floorA, result: 'flCol' });
      addEl(flt, 'feComposite', { in: 'flCol', in2: 'SourceAlpha', operator: 'in', result: 'floor' });
      // 2. Concave inner shadow strictly inside SourceAlpha (top-left overhanging edge)
      addEl(flt, 'feOffset', { in: 'SourceAlpha', dx: f(0.36), dy: f(0.64), result: 'shOff' });
      addEl(flt, 'feGaussianBlur', { in: 'shOff', stdDeviation: f(0.48), result: 'shBlur' });
      addEl(flt, 'feComposite', { in: 'SourceAlpha', in2: 'shBlur', operator: 'out', result: 'inShMask' });
      addEl(flt, 'feFlood', { 'flood-color': '#000000', 'flood-opacity': cfg.shA, result: 'shCol' });
      addEl(flt, 'feComposite', { in: 'shCol', in2: 'inShMask', operator: 'in', result: 'inShadow' });
      // 3. Subtle upper-left shoulder roll-in strictly outside SourceAlpha
      addEl(flt, 'feOffset', { in: 'SourceAlpha', dx: f(-0.14), dy: f(-0.26), result: 'aoOff' });
      addEl(flt, 'feGaussianBlur', { in: 'aoOff', stdDeviation: f(0.24), result: 'aoBlur' });
      addEl(flt, 'feComposite', { in: 'aoBlur', in2: 'SourceAlpha', operator: 'out', result: 'aoMask' });
      addEl(flt, 'feFlood', { 'flood-color': '#000000', 'flood-opacity': cfg.aoA, result: 'aoCol' });
      addEl(flt, 'feComposite', { in: 'aoCol', in2: 'aoMask', operator: 'in', result: 'outerAo' });
      // 4. Razor lower-right chamfer catchlight strictly outside SourceAlpha
      addEl(flt, 'feOffset', { in: 'SourceAlpha', dx: f(0.20), dy: f(0.40), result: 'lipOff' });
      addEl(flt, 'feGaussianBlur', { in: 'lipOff', stdDeviation: f(0.20), result: 'lipBlur' });
      addEl(flt, 'feComposite', { in: 'lipBlur', in2: 'SourceAlpha', operator: 'out', result: 'lipMask' });
      addEl(flt, 'feFlood', { 'flood-color': '#ffffff', 'flood-opacity': cfg.lipA, result: 'lipCol' });
      addEl(flt, 'feComposite', { in: 'lipCol', in2: 'lipMask', operator: 'in', result: 'outerLip' });

      const merge = addEl(flt, 'feMerge', {});
      addEl(merge, 'feMergeNode', { in: 'outerLip' });
      addEl(merge, 'feMergeNode', { in: 'outerAo' });
      addEl(merge, 'feMergeNode', { in: 'floor' });
      addEl(merge, 'feMergeNode', { in: 'inShadow' });
    };

    let defs = svg.querySelector('defs');
    if (!defs) {
      defs = document.createElementNS(svgNs, 'defs');
      svg.insertBefore(defs, svg.firstChild);
    }
    makeDebossFilter(defs, 't2AutoTtsDebossDark', { floorA: '0.36', shA: '0.82', aoA: '0.13', lipA: '0.24' });
    makeDebossFilter(defs, 't2AutoTtsDebossLight', { floorA: '0.18', shA: '0.50', aoA: '0.10', lipA: '0.72' });

    let grp = svg.querySelector('.t2-autotts-glyph');
    if (!grp) {
      grp = document.createElementNS(svgNs, 'g');
      grp.setAttribute('class', 't2-autotts-glyph');
      const shapes = Array.from(svg.childNodes).filter((n) => n !== defs);
      for (const n of shapes) grp.appendChild(n);
      svg.appendChild(grp);
    }
    autoTtsGlyphGroupEl = grp;
    return grp;
  }

  function syncAutoTtsDebossFilter() {
    // Speaker Auto-Play icon switches waves <-> X natively via CSS without SVG filter wrapping
  }

  const heroBannerEl = document.getElementById('heroBanner');
  const heroModelSlotEl = document.getElementById('heroModelSlot');
  const headerCenterSlotEl = document.getElementById('headerCenterSlot') || document.querySelector('#topHeader .header-center');
  const headerModelTriggersEl = document.getElementById('headerModelTriggers') || document.querySelector('#topHeader .gemini-header-triggers');
  const heroPersonaSlotEl = document.getElementById('heroPersonaSlot');
  const heroVoiceSlotEl = document.getElementById('heroVoiceSlot');
  const heroPlaySlotEl = document.getElementById('heroPlaySlot');
  const heroScrubSlotEl = document.getElementById('heroScrubSlot');
  const heroAutoTtsSlotEl = document.getElementById('heroAutoTtsSlot');
  const t2AgentPairEl = document.getElementById('t2AgentPair') || (tier2Row ? tier2Row.querySelector('.t2-agent-pair') : null);
  const t2PlaybackRevealEl = document.getElementById('t2PlaybackReveal');
  const scrubPlayBtnEl = dom.scrubPlayBtn || document.getElementById('scrubPlayBtn');
  const ttsScrubBarEl = dom.ttsScrubBar || document.getElementById('ttsScrubBar');

  function mountBannerControls(inBannerMode) {
    if (heroBannerEl) {
      heroBannerEl.setAttribute('aria-hidden', String(!inBannerMode));
    }
    if (inBannerMode) {
      if (heroModelSlotEl && headerModelTriggersEl && headerModelTriggersEl.parentNode !== heroModelSlotEl) {
        heroModelSlotEl.appendChild(headerModelTriggersEl);
      }
      if (heroPersonaSlotEl && personaDockBtn && personaDockBtn.parentNode !== heroPersonaSlotEl) {
        heroPersonaSlotEl.appendChild(personaDockBtn);
      }
      if (heroVoiceSlotEl && audioDockBtn && audioDockBtn.parentNode !== heroVoiceSlotEl) {
        heroVoiceSlotEl.appendChild(audioDockBtn);
      }
      if (heroPlaySlotEl && scrubPlayBtnEl && scrubPlayBtnEl.parentNode !== heroPlaySlotEl) {
        heroPlaySlotEl.appendChild(scrubPlayBtnEl);
      }
      if (heroScrubSlotEl && ttsScrubBarEl && ttsScrubBarEl.parentNode !== heroScrubSlotEl) {
        heroScrubSlotEl.appendChild(ttsScrubBarEl);
      }
      if (heroAutoTtsSlotEl && autoTtsBtn && autoTtsBtn.parentNode !== heroAutoTtsSlotEl) {
        heroAutoTtsSlotEl.appendChild(autoTtsBtn);
      }
    } else {
      if (headerCenterSlotEl && headerModelTriggersEl && headerModelTriggersEl.parentNode !== headerCenterSlotEl) {
        headerCenterSlotEl.appendChild(headerModelTriggersEl);
      }
      if (t2AgentPairEl) {
        if (personaDockBtn && personaDockBtn.parentNode !== t2AgentPairEl) {
          t2AgentPairEl.appendChild(personaDockBtn);
        }
        if (audioDockBtn && audioDockBtn.parentNode !== t2AgentPairEl) {
          t2AgentPairEl.appendChild(audioDockBtn);
        }
      }
      const pbPill = document.getElementById('t2PlaybackPill');
      if (pbPill && autoTtsBtn && autoTtsBtn.parentNode !== pbPill) {
        if (t2PlaybackRevealEl && t2PlaybackRevealEl.parentNode === pbPill) {
          pbPill.insertBefore(autoTtsBtn, t2PlaybackRevealEl);
        } else {
          pbPill.appendChild(autoTtsBtn);
        }
      }
      if (t2PlaybackRevealEl) {
        if (scrubPlayBtnEl && scrubPlayBtnEl.parentNode !== t2PlaybackRevealEl) {
          t2PlaybackRevealEl.appendChild(scrubPlayBtnEl);
        }
        if (ttsScrubBarEl && ttsScrubBarEl.parentNode !== t2PlaybackRevealEl) {
          t2PlaybackRevealEl.appendChild(ttsScrubBarEl);
        }
      }
    }
  }

  function applyHeroCompactState(compact) {
    const active = Boolean(compact && !tier2Collapsed);
    document.documentElement.classList.toggle('hero-compact', active);
    if (heroBannerEl) {
      heroBannerEl.classList.toggle('is-compact', active);
    }
  }

  function setHeroCompact(nextCompact, opts = {}) {
    const next = Boolean(nextCompact && !tier2Collapsed);
    const changed = heroCompact !== next;
    const wasAtFeedBottom = Boolean(
      changed && chatFeed &&
      (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) <= 36
    );

    if (changed && state.openPopover && ui.closePopover) {
      ui.closePopover();
    }

    heroCompact = next;

    if (opts.persist !== false) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(HERO_COMPACT_STORAGE_KEY, next ? '1' : '0');
        }
      } catch (_) {}
    }

    applyHeroCompactState(next);

    if (changed) {
      muteGlassTargetsDuringMotion(['hdrLeft', 'hdrNew'], 340);
      if (bus && typeof bus.emit === 'function') {
        bus.emit('hero:compact', { compact: next });
      }
      if (!opts.silent) {
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        scheduleTier2PanelSync(360, wasAtFeedBottom);
      } else {
        syncFloatingPanelsPosition();
        updateScrollBottomBtn();
      }
    }
  }

  function applyTier2CollapsedState(collapsed) {
    document.documentElement.classList.toggle('t2-collapsed', collapsed);
    applyHeroCompactState(collapsed ? false : heroCompact);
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
    mountBannerControls(!collapsed);
    syncAutoTtsDebossFilter();
  }

  function setTier2Collapsed(nextCollapsed, opts = {}) {
    const next = Boolean(nextCollapsed);
    const changed = tier2Collapsed !== next;
    const wasAtFeedBottom = Boolean(
      changed && !next && chatFeed &&
      (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) <= 36
    );

    if (changed && state.openPopover && ui.closePopover) {
      ui.closePopover();
    }

    tier2Collapsed = next;
    if (next && heroCompact) {
      heroCompact = false;
      if (opts.persist !== false) {
        try {
          if (window.localStorage) {
            window.localStorage.setItem(HERO_COMPACT_STORAGE_KEY, '0');
          }
        } catch (_) {}
      }
    }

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
        syncT2PillG2Contour(false);
      }, 360);
    }

    if (changed && !opts.silent) {
      pulseFeedDockTransition(next ? 300 : 360);
    }

    applyTier2CollapsedState(next);
    syncFeedComposerExtra(false);
    if (!next) {
      syncT2PillG2Contour(false, true);
    }

    if (changed) {
      muteGlassTargetsDuringMotion(['dockAgent', 'dockPlayback', 'hdrLeft', 'hdrNew'], 340);
      requestAnimationFrame(() => {
        syncPlaybackPillOpenWidth();
        if (next && typeof syncPlaybackPillExpanded === 'function') {
          syncPlaybackPillExpanded();
        }
      });
    }

    if (changed && bus && typeof bus.emit === 'function') {
      bus.emit('tier2:collapsed', { collapsed: next });
    }

    if (changed && !opts.silent) {
      try {
        if (navigator.vibrate) navigator.vibrate(10);
      } catch (_) {}
      scheduleTier2PanelSync(next ? 280 : 360, wasAtFeedBottom);
    } else {
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
    }
  }

  applyTier2CollapsedState(tier2Collapsed);
  syncT2PillG2Contour(true);
  requestAnimationFrame(() => syncT2PillG2Contour(true));
  if (t2PillShellEl) {
    t2PillShellEl.addEventListener('transitionend', (e) => {
      if (e.target !== t2PillShellEl || e.propertyName !== 'height' || tier2Collapsed) return;
      if (t2MorphTimer) {
        clearTimeout(t2MorphTimer);
        t2MorphTimer = null;
      }
      if (tier2Row) tier2Row.classList.remove('is-t2-morphing');
      syncT2PillG2Contour(false);
    });
  }
  if (tier2Row && typeof ResizeObserver === 'function') {
    try {
      const t2PillRo = new ResizeObserver(() => {
        if (tier2Row.classList.contains('is-t2-morphing')) return;
        syncT2PillG2Contour(false);
      });
      t2PillRo.observe(tier2Row);
    } catch (_) {}
  }
  window.addEventListener('resize', () => syncT2PillG2Contour(false), { passive: true });
  const recoverT2PillG2AfterWake = () => {
    if (tier2Collapsed) return;
    if (t2MorphTimer) {
      clearTimeout(t2MorphTimer);
      t2MorphTimer = null;
    }
    if (tier2Row) tier2Row.classList.remove('is-t2-morphing');
    t2PillG2LastW = 0;
    t2PillG2LastH = 0;
    t2RimLastSig = '';
    syncT2PillG2Contour(true);
    requestAnimationFrame(() => syncT2PillG2Contour(true));
  };
  window.addEventListener('pageshow', recoverT2PillG2AfterWake, { passive: true });
  window.addEventListener('orientationchange', () => {
    setTimeout(recoverT2PillG2AfterWake, 140);
  }, { passive: true });

  if (typeof MutationObserver === 'function' && document.documentElement) {
    try {
      let t2RimRaf = 0;
      const t2RimMo = new MutationObserver(() => {
        syncAutoTtsDebossFilter();
        if (t2RimRaf || tier2Collapsed) return;
        t2RimRaf = requestAnimationFrame(() => {
          t2RimRaf = 0;
          syncT2PillG2Contour(false);
          syncT2PillRimStyle();
        });
      });
      t2RimMo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
      if (tier2Row) {
        t2RimMo.observe(tier2Row, { attributes: true, attributeFilter: ['class'] });
      }
      if (autoTtsBtn) {
        t2RimMo.observe(autoTtsBtn, { attributes: true, attributeFilter: ['class'] });
      }
    } catch (_) {}
  }

  function isAnyOverlayBlockingMicSwipe() {
    if (document.documentElement.classList.contains('pin-locked')) return true;
    if (state.handsFree) return true;
    if (state.micState !== 'idle' || state.micStarting) return true;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return true;
    if (state.activeBottomPanel || state.openPopover || isAnyPickerOpen() || isHeaderBurgerOpen()) return true;
    if (drawer && drawer.classList.contains('open')) return true;
    if (historyDrawerEl && historyDrawerEl.classList.contains('open')) return true;
    if (APP.modal && typeof APP.modal.isOpen === 'function' && APP.modal.isOpen()) return true;
    if (APP.feed && typeof APP.feed.isLightboxOpen === 'function' && APP.feed.isLightboxOpen()) return true;
    if (APP.inspector && typeof APP.inspector.isOpen === 'function' && APP.inspector.isOpen()) return true;
    if (isConfirmOpen() || (ui.isVoicePresetContextMenuOpen && ui.isVoicePresetContextMenuOpen())) return true;
    if ((ui.isCardExportModalOpen && ui.isCardExportModalOpen()) || (ui.isCardImportReportOpen && ui.isCardImportReportOpen())) return true;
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

  const dockBannerEl = document.getElementById('dockBanner');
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
      if (dockBannerEl) {
        dockBannerEl.classList.remove('is-swiping');
        dockBannerEl.style.setProperty('--banner-drag-y', '0px');
      }
    };

    tier2Row.addEventListener('pointerdown', (e) => {
      if (state.handsFree || state.micState !== 'idle' || state.micStarting) return;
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
        // Upward swipe inside the blind mic zone (outside persona) yields to mic swipe
        if (dy < 0 && t2StartInMicZone) {
          resetTier2Swipe(false);
          return;
        }
        t2MovedVertically = true;
        tier2Row.classList.add('is-swiping');
        if (dockBannerEl && !tier2Collapsed && dy > 0) {
          dockBannerEl.classList.add('is-swiping');
        }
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
      if (dockBannerEl && canCollapse) {
        dockBannerEl.classList.add('is-swiping');
        dockBannerEl.style.setProperty('--banner-drag-y', `${Math.min(36, dy * 0.45).toFixed(1)}px`);
      }

      if (canCollapse && dy >= TIER2_SWIPE_THRESHOLD_PX) {
        t2SwipeTriggered = true;
        t2SuppressClickUntil = Date.now() + 450;
        tier2Row.classList.remove('is-swiping');
        tier2Row.style.setProperty('--t2-nudge', '0px');
        if (dockBannerEl) {
          dockBannerEl.classList.remove('is-swiping');
          dockBannerEl.style.setProperty('--banner-drag-y', '0px');
        }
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

  if (heroBannerEl) {
    const HERO_SWIPE_THRESHOLD_PX = 26;
    let heroSwipePtrId = null;
    let heroStartX = 0;
    let heroStartY = 0;
    let heroLockedAxis = false;
    let heroSwipeTriggered = false;
    let heroSuppressClickUntil = 0;

    const resetHeroSwipe = (suppressClick) => {
      if (suppressClick) {
        heroSuppressClickUntil = Date.now() + 450;
      }
      heroSwipePtrId = null;
      heroLockedAxis = false;
      heroSwipeTriggered = false;
      heroBannerEl.classList.remove('is-swiping');
      heroBannerEl.style.setProperty('--hero-drag-y', '0px');
    };

    heroBannerEl.addEventListener('pointerdown', (e) => {
      if (tier2Collapsed || state.handsFree || state.micState !== 'idle' || state.micStarting) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('#ttsScrubBar')) return;
      heroSwipePtrId = e.pointerId;
      heroStartX = e.clientX;
      heroStartY = e.clientY;
      heroLockedAxis = false;
      heroSwipeTriggered = false;
    }, { passive: true });

    window.addEventListener('pointermove', (e) => {
      if (heroSwipePtrId === null || e.pointerId !== heroSwipePtrId) return;
      if (heroSwipeTriggered || tier2Collapsed) return;

      const dx = e.clientX - heroStartX;
      const dy = e.clientY - heroStartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      const canSwipeUp = !heroCompact;
      const canSwipeDown = true;

      if (!heroLockedAxis) {
        if (absX > 10 && absX >= absY) {
          resetHeroSwipe(false);
          return;
        }
        if (absY < 6 || absY <= absX * 1.15) return;
        if (dy < 0 && !canSwipeUp) return;
        if (dy > 0 && !canSwipeDown) return;
        heroLockedAxis = true;
        heroBannerEl.classList.add('is-swiping');
      }

      if (dy < 0 && canSwipeUp) {
        const dragY = Math.max(-18, dy * 0.30);
        heroBannerEl.style.setProperty('--hero-drag-y', `${dragY.toFixed(1)}px`);
        if (dy <= -HERO_SWIPE_THRESHOLD_PX) {
          heroSwipeTriggered = true;
          heroSuppressClickUntil = Date.now() + 480;
          heroBannerEl.classList.remove('is-swiping');
          heroBannerEl.style.setProperty('--hero-drag-y', '0px');
          setHeroCompact(true);
        }
      } else if (dy > 0 && canSwipeDown) {
        const dragY = Math.min(24, dy * 0.34);
        heroBannerEl.style.setProperty('--hero-drag-y', `${dragY.toFixed(1)}px`);
        if (dy >= HERO_SWIPE_THRESHOLD_PX) {
          heroSwipeTriggered = true;
          heroSuppressClickUntil = Date.now() + 480;
          heroBannerEl.classList.remove('is-swiping');
          heroBannerEl.style.setProperty('--hero-drag-y', '0px');
          if (heroCompact) {
            setHeroCompact(false);
          } else {
            setTier2Collapsed(true);
          }
        }
      } else {
        heroBannerEl.style.setProperty('--hero-drag-y', '0px');
      }
    }, { passive: true });

    window.addEventListener('pointerup', (e) => {
      if (heroSwipePtrId === null || e.pointerId !== heroSwipePtrId) return;
      resetHeroSwipe(heroLockedAxis || heroSwipeTriggered);
    }, { passive: true });

    window.addEventListener('pointercancel', (e) => {
      if (heroSwipePtrId === null || e.pointerId !== heroSwipePtrId) return;
      resetHeroSwipe(heroLockedAxis || heroSwipeTriggered);
    }, { passive: true });

    heroBannerEl.addEventListener('click', (e) => {
      if (Date.now() < heroSuppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);

    const heroInfoBtnEl = document.getElementById('heroInfoBtn');
    if (heroInfoBtnEl) {
      heroInfoBtnEl.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || state.micStarting || state.handsFree) return;
        if (Date.now() < heroSuppressClickUntil) return;
        toggleBottomPanel('persona');
      });
    }

    heroBannerEl.addEventListener('transitionend', (e) => {
      if (e.target !== heroBannerEl || e.propertyName !== 'height') return;
      syncFloatingPanelsPosition();
      if (kbOverlayActive) syncViewport();
      updateScrollBottomBtn();
    });
  }

  /* =========================================================================
     1C. BLIND-OPERATION MIC SWIPE-UP GESTURE
     Zone: composer bottom + 38% height up to composer top + 80% height, minus Persona avatar.
     Pulling composer up under the circular mic plaque arms recording; starts synchronously inside touchend / pointerup.
     ========================================================================= */
  let micSwipePlaqueEl = null;
  let cancelActiveMicSwipe = null;

  function ensureMicSwipePlaque() {
    if (micSwipePlaqueEl && micSwipePlaqueEl.isConnected) return micSwipePlaqueEl;
    if (!bottomDock) return null;
    micSwipePlaqueEl = document.getElementById('micSwipePlaque');
    if (!micSwipePlaqueEl) {
      micSwipePlaqueEl = document.createElement('div');
      micSwipePlaqueEl.id = 'micSwipePlaque';
      micSwipePlaqueEl.className = 'mic-swipe-plaque';
      micSwipePlaqueEl.setAttribute('aria-hidden', 'true');
      const micPaths = (ICONS && ICONS.micIdle) || '<rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><line x1="12" y1="19" x2="12" y2="22"></line>';
      micSwipePlaqueEl.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${micPaths}</svg>`;
      bottomDock.appendChild(micSwipePlaqueEl);
    }
    return micSwipePlaqueEl;
  }

  if (appShell && composerCapsule) {
    const MIC_SWIPE_LOCK_PX = 16;
    const MIC_SWIPE_ARM_PX = 104;
    const MIC_SWIPE_DISARM_PX = 82;
    const MIC_SWIPE_MIN_DURATION_MS = 70;
    const MIC_SWIPE_PLAQUE_GAP_PX = 44;
    const MIC_SWIPE_ARM_NUDGE_PX = 62;
    const MIC_SWIPE_EXTRA_NUDGE_PX = 14;
    let micSwipeTouchId = null;
    let micSwipeMouseActive = false;
    let micSwipeStartX = 0;
    let micSwipeStartY = 0;
    let micSwipeStartTs = 0;
    let micSwipeLockedUp = false;
    let micSwipeArmed = false;
    let micSwipeSuppressClickUntil = 0;

    const positionMicSwipePlaque = () => {
      const plaque = ensureMicSwipePlaque();
      if (!plaque || !bottomDock) return;
      const dockRect = bottomDock.getBoundingClientRect();
      const capRect = composerCapsule.getBoundingClientRect();
      const capTopFromDockBottom = Math.max(60, dockRect.bottom - capRect.top);
      plaque.style.bottom = `${Math.round(capTopFromDockBottom + MIC_SWIPE_PLAQUE_GAP_PX)}px`;
    };

    const resetMicSwipeVisuals = () => {
      document.body.classList.remove('is-mic-swiping');
      composerCapsule.classList.remove('is-mic-swiping', 'is-mic-armed');
      composerCapsule.style.setProperty('--mic-swipe-nudge', '0px');
      if (micSwipePlaqueEl) {
        micSwipePlaqueEl.classList.remove('is-visible', 'is-armed');
      }
    };

    const cancelMicSwipe = (suppressClick = false) => {
      if (suppressClick) {
        micSwipeSuppressClickUntil = Date.now() + 450;
      }
      micSwipeTouchId = null;
      micSwipeMouseActive = false;
      micSwipeStartTs = 0;
      micSwipeLockedUp = false;
      micSwipeArmed = false;
      resetMicSwipeVisuals();
    };
    cancelActiveMicSwipe = cancelMicSwipe;

    const handleMicSwipeMove = (clientX, clientY, ev) => {
      const dx = clientX - micSwipeStartX;
      const dy = clientY - micSwipeStartY;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (!micSwipeLockedUp) {
        if (dy > 10 || (absX > 12 && absX >= absY)) {
          cancelMicSwipe(false);
          return;
        }
        if (dy > -MIC_SWIPE_LOCK_PX || absY <= absX * 1.25) return;
        micSwipeLockedUp = true;
        positionMicSwipePlaque();
        document.body.classList.add('is-mic-swiping');
        composerCapsule.classList.add('is-mic-swiping');
        if (micSwipePlaqueEl) {
          micSwipePlaqueEl.classList.add('is-visible');
        }
      }

      if (ev && ev.cancelable) {
        ev.preventDefault();
      }

      const upDist = Math.max(0, -dy);
      const travel = Math.max(0, upDist - MIC_SWIPE_LOCK_PX);
      const armTravel = MIC_SWIPE_ARM_PX - MIC_SWIPE_LOCK_PX;
      const nudge = travel <= armTravel
        ? -(travel / armTravel) * MIC_SWIPE_ARM_NUDGE_PX
        : -(MIC_SWIPE_ARM_NUDGE_PX + MIC_SWIPE_EXTRA_NUDGE_PX * (1 - Math.exp(-(travel - armTravel) / 50)));
      composerCapsule.style.setProperty('--mic-swipe-nudge', `${nudge.toFixed(1)}px`);

      if (!micSwipeArmed && upDist >= MIC_SWIPE_ARM_PX) {
        micSwipeArmed = true;
        composerCapsule.classList.add('is-mic-armed');
        if (micSwipePlaqueEl) micSwipePlaqueEl.classList.add('is-armed');
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      } else if (micSwipeArmed && upDist < MIC_SWIPE_DISARM_PX) {
        micSwipeArmed = false;
        composerCapsule.classList.remove('is-mic-armed');
        if (micSwipePlaqueEl) micSwipePlaqueEl.classList.remove('is-armed');
      }
    };

    const handleMicSwipeEnd = (ev) => {
      const wasLocked = micSwipeLockedUp;
      const wasArmed = micSwipeArmed;
      const elapsedMs = micSwipeStartTs > 0 ? (Date.now() - micSwipeStartTs) : 0;
      cancelMicSwipe(wasLocked || wasArmed);

      if (wasArmed && elapsedMs >= MIC_SWIPE_MIN_DURATION_MS) {
        if (ev && ev.cancelable) {
          ev.preventDefault();
        }
        if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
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
      micSwipeStartTs = Date.now();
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
      micSwipeStartTs = Date.now();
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
    if (ui.closeVoicePresetContextMenu) ui.closeVoicePresetContextMenu();
    if (ui.closePopover) ui.closePopover();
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

  popoverBackdrop.addEventListener('click', () => { if (ui.closePopover) ui.closePopover(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.handsFree && APP.handsFree && typeof APP.handsFree.exit === 'function') {
      APP.handsFree.exit();
      return;
    }
    if (state.micState !== 'idle' || state.micStarting) {
      if (e.key === 'Escape' && APP.stt && typeof APP.stt.cancel === 'function') {
        APP.stt.cancel();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (ui.isCardExportModalOpen && ui.isCardExportModalOpen()) {
        ui.closeCardExportModal();
      } else if (ui.isCardImportReportOpen && ui.isCardImportReportOpen()) {
        ui.closeCardImportReportModal();
      } else if (APP.modal && APP.modal.isOpen && APP.modal.isOpen()) {
        APP.modal.close();
      } else if (APP.feed && APP.feed.isLightboxOpen()) {
        APP.feed.closeLightbox();
      } else if (isConfirmOpen()) {
        closeConfirmDialog();
      } else if (ui.isVoicePresetContextMenuOpen && ui.isVoicePresetContextMenuOpen()) {
        ui.closeVoicePresetContextMenu();
      } else if (isHeaderBurgerOpen()) {
        closeHeaderBurger();
      } else if (state.openPopover && ui.closePopover) {
        ui.closePopover();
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

  autoTtsBtn.addEventListener('click', () => {
    if (state.micState !== 'idle' || state.handsFree) return;
    if (typeof isAudioControlLocked === 'function' && isAudioControlLocked()) return;
    state.autoTts = !state.autoTts;
    autoTtsBtn.classList.toggle('is-active', state.autoTts);
    autoTtsBtn.setAttribute('aria-pressed', String(state.autoTts));
    syncAutoTtsDebossFilter();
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

  const attachBtnEl = document.getElementById('attachBtn');
  if (attachBtnEl) {
    attachBtnEl.innerHTML =
      '<svg class="plus-glyph-solid" viewBox="0 0 24 24" shape-rendering="geometricPrecision" aria-hidden="true">' +
      '<path d="M11.075 5.0A0.925 0.925 0 0 1 12.925 5.0V11.075H19.0A0.925 0.925 0 0 1 19.0 12.925H12.925V19.0A0.925 0.925 0 0 1 11.075 19.0V12.925H5.0A0.925 0.925 0 0 1 5.0 11.075H11.075Z"></path>' +
      '</svg>';
    attachBtnEl.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      if (ui.closePopover) ui.closePopover();
      setBottomPanel(null);
      if (APP.feed) APP.feed.openFilePicker();
    });
  }

  /* =========================================================================
     4D. COMPOSER SEND / STOP & MIC RECORDING LOCK FLOW
     ========================================================================= */
  function syncSendButton() {
    if (state.handsFree) {
      sendBtn.classList.remove('ready', 'streaming');
      sendBtn.classList.add('mode-handsfree', 'is-active');
      sendBtn.setAttribute('aria-label', 'Exit Hands Free');
      sendBtn.setAttribute('aria-pressed', 'true');
      return;
    }
    sendBtn.classList.remove('is-active');
    sendBtn.setAttribute('aria-pressed', 'false');

    if (state.generatingMsgId) {
      sendBtn.classList.remove('ready', 'mode-handsfree');
      sendBtn.classList.add('streaming');
      sendBtn.setAttribute('aria-label', 'Stop');
      if (APP.handsFree && typeof APP.handsFree.syncExternalState === 'function') {
        APP.handsFree.syncExternalState();
      }
      return;
    }
    sendBtn.classList.remove('streaming');

    if (state.micState === 'recording') {
      sendBtn.disabled = false;
      sendBtn.removeAttribute('aria-disabled');
      sendBtn.classList.remove('mode-handsfree');
      sendBtn.classList.add('ready');
      sendBtn.setAttribute('aria-label', 'Stop recording and send');
      return;
    }

    const hasPayload =
      state.micState === 'idle' &&
      !state.micStarting &&
      (chatInput.value.trim().length > 0 || (state.pendingAttachments && state.pendingAttachments.length > 0));
    sendBtn.classList.toggle('ready', hasPayload);
    sendBtn.classList.toggle('mode-handsfree', !hasPayload);
    sendBtn.setAttribute('aria-label', hasPayload ? 'Send' : 'Hands Free');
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
    const pmState = ui.getActivePersonaModelPopoverState ? ui.getActivePersonaModelPopoverState() : null;
    if (state.openPopover === 'model') {
      if (ui.renderModelDropdownContent) ui.renderModelDropdownContent(true);
    } else if (
      (state.openPopover === 'personaLockModel' || state.openPopover === 'personaCustomApiModel' || state.openPopover === 'personaSelfHostModel') &&
      pmState &&
      pmState.type === state.openPopover
    ) {
      if (ui.renderPersonaLockModelPopover) ui.renderPersonaLockModelPopover(pmState.blockKind, pmState.anchorEl, true);
    } else if (state.openPopover === 'thinking') {
      if (ui.renderThinkingDropdownContent) ui.renderThinkingDropdownContent();
    }
    if (ui.syncPersonaModelApiUI) ui.syncPersonaModelApiUI();
    if (ui.refreshPersonaPickerIfOpen) ui.refreshPersonaPickerIfOpen();
  });
  bus.on('lore:changed', () => {
    if (ui.renderPersonaLoreList) ui.renderPersonaLoreList();
  });
  bus.on('mic:starting', () => {
    closeHeaderBurger();
    if (typeof cancelActiveMicSwipe === 'function') cancelActiveMicSwipe(false);
    stopAudioDockEqLoop(false);
    if (ui.closeCardExportModal) ui.closeCardExportModal();
    if (ui.closeCardImportReportModal) ui.closeCardImportReportModal();
    closePersonaPicker();
    closeVoicePicker();
    if (ui.closeVoicePresetContextMenu) ui.closeVoicePresetContextMenu();
    closeConfirmDialog();
    if (APP.inspector && APP.inspector.isOpen && APP.inspector.isOpen()) {
      APP.inspector.close();
    }
  });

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
    const isPlaying = Boolean(visible && !state.handsFree && state.ttsPlayingMsgId && !state.ttsPaused);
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
    if (!audioDockBtn || state.handsFree || document.visibilityState === 'hidden') return;
    if (!state.ttsPlayingMsgId || state.ttsPaused) return;
    setAudioDockSpeaking(true);
    if (audioDockEqState.rafId !== null) return;
    audioDockEqState.lastStepMs = 0;
    audioDockEqState.rafId = requestAnimationFrame(tickAudioDockEqFrame);
  }

  function samplePseudoVocalModulation(tSec) {
    const n1 = Math.sin(tSec * 2.13 + 0.4);
    const n2 = Math.sin(tSec * 4.71 + 1.37);
    const n3 = Math.sin(tSec * 8.29 + 2.61);
    const combined = 0.5 + 0.5 * (n1 * 0.48 + n2 * 0.34 + n3 * 0.18);
    return Math.max(0.08, Math.min(0.95, Math.pow(combined, 1.15)));
  }

  const t2PlaybackPillEl = document.getElementById('t2PlaybackPill');

  function syncPlaybackPillExpanded(forceOpen = null) {
    if (!t2PlaybackPillEl) return;
    syncPlaybackPillOpenWidth();
    const isOpen = forceOpen !== null
      ? Boolean(forceOpen)
      : Boolean(state.ttsPlayingMsgId);
    const wasOpen = t2PlaybackPillEl.classList.contains('is-playback-open');
    t2PlaybackPillEl.classList.toggle('is-playback-open', isOpen);
    scheduleGlassScatterSync(wasOpen !== isOpen ? 600 : 0);
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('tts:playing', () => {
      syncPlaybackPillExpanded(true);
      startAudioDockEqLoop();
    });
    bus.on('tts:paused', () => {
      syncPlaybackPillExpanded(Boolean(state.ttsPlayingMsgId));
      stopAudioDockEqLoop(false);
    });
    bus.on('tts:held', () => {
      syncPlaybackPillExpanded(Boolean(state.ttsPlayingMsgId));
      stopAudioDockEqLoop(false);
    });
    bus.on('tts:stopped', () => {
      syncPlaybackPillExpanded(false);
      stopAudioDockEqLoop(false);
    });
    bus.on('tts:ended', () => {
      syncPlaybackPillExpanded(false);
      stopAudioDockEqLoop(false);
    });
    bus.on('handsfree:changed', (ev) => {
      syncSendButton();
      if (ev && ev.active) {
        stopAudioDockEqLoop(true);
      } else if (state.ttsPlayingMsgId && !state.ttsPaused) {
        startAudioDockEqLoop();
      }
    });
  }
  syncPlaybackPillExpanded();

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      scheduleComposerDraftSave(true);
      if (ui.trimPillBgCachesForBackground) ui.trimPillBgCachesForBackground();
      stopAudioDockEqLoop(true);
    } else {
      recoverT2PillG2AfterWake();
      if (!state.handsFree && state.ttsPlayingMsgId && !state.ttsPaused) {
        startAudioDockEqLoop();
      }
    }
  });

  window.addEventListener('pagehide', () => {
    scheduleComposerDraftSave(true);
    if (ui.trimPillBgCachesForBackground) ui.trimPillBgCachesForBackground();
  });


  /* =========================================================================
     DEMO TOUCH INDICATOR (FULLSCREEN RETINA CANVAS FOR PROMO RECORDING)
     - Zero DOM / zero listeners / zero RAF overhead when disabled
     - Tap + ripple, quadratic Bezier swipe/drag trail w/ halo, 36px->19.5px hold ring + 430ms lock flash
     - Auto-inverts to dark graphite on light themes
     ========================================================================= */
  const DEMO_TOUCH_STORAGE_KEY = 'OpenRouterPWA_DemoTouch_v1';
  const DEMO_HOLD_DELAY_MS = 120;
  const DEMO_HOLD_TRIGGER_MS = 430;
  const DEMO_HOLD_MOVE_TOL_PX = 12;
  const DEMO_TRAIL_MAX_AGE_MS = 310;

  let demoTouchEnabled = false;
  let demoCanvas = null;
  let demoCtx = null;
  let demoRafId = null;
  let demoW = 0;
  let demoH = 0;
  let demoDpr = 1;
  let demoLastTouchTs = 0;

  const demoPointers = new Map();
  const demoRipples = [];
  const demoFadingTrails = [];

  function isDemoHexLight(rawHex) {
    const s = String(rawHex || '').trim();
    const m = s.match(/^#?([0-9a-f]{6})$/i);
    if (!m) return false;
    const r = parseInt(m[1].slice(0, 2), 16);
    const g = parseInt(m[1].slice(2, 4), 16);
    const b = parseInt(m[1].slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 138;
  }

  function isDemoLightTheme() {
    const root = document.documentElement;
    if (!root || !root.classList.contains('cs-override')) return false;
    if (chatPreviewPanelEl && chatPreviewPanelEl.classList.contains('open')) {
      return root.classList.contains('cs-note-light');
    }
    const anyMenuOpen = Boolean(
      (drawer && drawer.classList.contains('open')) ||
      (historyDrawerEl && historyDrawerEl.classList.contains('open')) ||
      (audioPanel && audioPanel.classList.contains('open')) ||
      (personaPanel && personaPanel.classList.contains('open'))
    );
    if (anyMenuOpen) {
      const menuHex = window.getComputedStyle(root).getPropertyValue('--cs-menu-bg');
      return isDemoHexLight(menuHex);
    }
    return root.classList.contains('cs-chat-light');
  }

  function resizeDemoCanvas() {
    if (!demoCanvas || !demoCtx) return;
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const w = Math.max(1, Math.round(window.innerWidth || document.documentElement.clientWidth || 390));
    const h = Math.max(1, Math.round(window.innerHeight || document.documentElement.clientHeight || 844));
    if (w === demoW && h === demoH && dpr === demoDpr) return;
    demoW = w;
    demoH = h;
    demoDpr = dpr;
    demoCanvas.width = Math.round(w * dpr);
    demoCanvas.height = Math.round(h * dpr);
    demoCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function scheduleDemoFrame() {
    if (!demoTouchEnabled || demoRafId !== null) return;
    demoRafId = requestAnimationFrame(renderDemoFrame);
  }

  function pushDemoRipple(x, y, now, isHoldFlash = false) {
    demoRipples.push({
      x,
      y,
      t0: now,
      dur: isHoldFlash ? 290 : 340,
      r0: isHoldFlash ? 19.5 : 18,
      r1: isHoldFlash ? 39 : 42,
      isHoldFlash
    });
    if (demoRipples.length > 24) demoRipples.shift();
  }

  function demoPointerStart(id, x, y) {
    if (!demoTouchEnabled) return;
    const now = performance.now();
    demoPointers.set(id, {
      x,
      y,
      startX: x,
      startY: y,
      downAt: now,
      moved: false,
      holdLocked: false,
      holdFlashAt: 0,
      trail: [{ x, y, t: now }]
    });
    pushDemoRipple(x, y, now, false);
    scheduleDemoFrame();
  }

  function demoPointerMove(id, x, y) {
    if (!demoTouchEnabled) return;
    const p = demoPointers.get(id);
    if (!p) return;
    const now = performance.now();
    p.x = x;
    p.y = y;
    if (!p.moved && Math.hypot(x - p.startX, y - p.startY) >= DEMO_HOLD_MOVE_TOL_PX) {
      p.moved = true;
    }
    const lastPt = p.trail[p.trail.length - 1];
    if (!lastPt || Math.hypot(x - lastPt.x, y - lastPt.y) >= 2.2) {
      p.trail.push({ x, y, t: now });
      if (p.trail.length > 54) p.trail.shift();
    }
    scheduleDemoFrame();
  }

  function demoPointerEnd(id, x, y) {
    if (!demoTouchEnabled) return;
    const p = demoPointers.get(id);
    if (!p) return;
    const now = performance.now();
    const endX = Number.isFinite(x) ? x : p.x;
    const endY = Number.isFinite(y) ? y : p.y;
    if (p.trail.length >= 2) {
      const lastPt = p.trail[p.trail.length - 1];
      if (!lastPt || Math.hypot(endX - lastPt.x, endY - lastPt.y) >= 1.5) {
        p.trail.push({ x: endX, y: endY, t: now });
      }
      demoFadingTrails.push({
        points: p.trail,
        releasedAt: now,
        endX,
        endY
      });
      if (demoFadingTrails.length > 10) demoFadingTrails.shift();
    } else if (!p.holdLocked) {
      demoFadingTrails.push({
        points: [{ x: endX, y: endY, t: now }],
        releasedAt: now,
        endX,
        endY
      });
    }
    demoPointers.delete(id);
    scheduleDemoFrame();
  }

  function onDemoTouchStart(e) {
    demoLastTouchTs = Date.now();
    const list = e.changedTouches;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      demoPointerStart(`t:${t.identifier}`, t.clientX, t.clientY);
    }
  }

  function onDemoTouchMove(e) {
    demoLastTouchTs = Date.now();
    const list = e.changedTouches;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      demoPointerMove(`t:${t.identifier}`, t.clientX, t.clientY);
    }
  }

  function onDemoTouchEnd(e) {
    demoLastTouchTs = Date.now();
    const list = e.changedTouches;
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      demoPointerEnd(`t:${t.identifier}`, t.clientX, t.clientY);
    }
  }

  function onDemoMouseDown(e) {
    if (e.button !== 0 || Date.now() - demoLastTouchTs < 700) return;
    demoPointerStart('m', e.clientX, e.clientY);
  }

  function onDemoMouseMove(e) {
    if (!demoPointers.has('m') || Date.now() - demoLastTouchTs < 700) return;
    demoPointerMove('m', e.clientX, e.clientY);
  }

  function onDemoMouseUp(e) {
    if (!demoPointers.has('m') || Date.now() - demoLastTouchTs < 700) return;
    demoPointerEnd('m', e.clientX, e.clientY);
  }

  function drawDemoBezierTrail(ctx, points, now, isLight, releaseFade) {
    if (!points || points.length < 2) return;
    const rgbHalo = isLight ? '44, 49, 60' : '216, 224, 240';
    const rgbCore = isLight ? '26, 30, 38' : '244, 247, 255';
    const n = points.length;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 1; i < n; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const age = Math.max(0, now - p1.t);
      const ageK = Math.max(0, 1 - age / DEMO_TRAIL_MAX_AGE_MS);
      if (ageK <= 0.005) continue;
      const prog = i / (n - 1);
      const progK = Math.pow(prog, 0.88);
      const fade = ageK * progK * releaseFade;
      if (fade <= 0.008) continue;

      const x0 = i === 1 ? p0.x : (points[i - 2].x + p0.x) * 0.5;
      const y0 = i === 1 ? p0.y : (points[i - 2].y + p0.y) * 0.5;
      const x1 = i === n - 1 ? p1.x : (p0.x + p1.x) * 0.5;
      const y1 = i === n - 1 ? p1.y : (p0.y + p1.y) * 0.5;
      const coreW = 1.6 + 10.2 * progK * (0.45 + 0.55 * ageK);

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(p0.x, p0.y, x1, y1);
      ctx.strokeStyle = `rgba(${rgbHalo}, ${(0.17 * fade).toFixed(3)})`;
      ctx.lineWidth = coreW * 2.1;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(p0.x, p0.y, x1, y1);
      ctx.strokeStyle = `rgba(${rgbCore}, ${(0.54 * fade).toFixed(3)})`;
      ctx.lineWidth = coreW;
      ctx.stroke();
    }
  }

  function drawDemoTouchDot(ctx, x, y, radius, alpha, isLight, locked) {
    if (alpha <= 0.005) return;
    const fillRgb = isLight ? '42, 46, 56' : '212, 218, 232';
    const rimRgb = isLight ? '24, 28, 36' : '244, 247, 255';
    const innerRgb = isLight ? '255, 255, 255' : '255, 255, 255';

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${fillRgb}, ${((isLight ? 0.24 : 0.34) * alpha).toFixed(3)})`;
    ctx.fill();

    ctx.lineWidth = locked ? 2.1 : 1.75;
    ctx.strokeStyle = `rgba(${rimRgb}, ${((locked ? 0.96 : 0.86) * alpha).toFixed(3)})`;
    ctx.stroke();

    // Subtle specular ring inside the dot for crisp legibility over photos & busy UI
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, radius - 2.2), 0, Math.PI * 2);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = `rgba(${innerRgb}, ${((isLight ? 0.22 : 0.16) * alpha).toFixed(3)})`;
    ctx.stroke();
    ctx.restore();
  }

  function renderDemoFrame(now) {
    demoRafId = null;
    if (!demoTouchEnabled || !demoCtx) return;

    resizeDemoCanvas();
    const ctx = demoCtx;
    ctx.clearRect(0, 0, demoW, demoH);

    const isLight = isDemoLightTheme();
    const rimRgb = isLight ? '26, 30, 40' : '244, 248, 255';
    const glowRgb = isLight ? '32, 38, 50' : '216, 232, 255';

    // 1. Fading released trails & release dot fade-out
    for (let i = demoFadingTrails.length - 1; i >= 0; i--) {
      const tr = demoFadingTrails[i];
      const relAge = now - tr.releasedAt;
      if (relAge >= DEMO_TRAIL_MAX_AGE_MS) {
        demoFadingTrails.splice(i, 1);
        continue;
      }
      const relFade = 1 - relAge / DEMO_TRAIL_MAX_AGE_MS;
      if (tr.points.length >= 2) {
        drawDemoBezierTrail(ctx, tr.points, now, isLight, relFade);
      }
      if (relAge < 145) {
        const dotK = 1 - relAge / 145;
        drawDemoTouchDot(ctx, tr.endX, tr.endY, 17.5 - 2 * (1 - dotK), dotK * 0.82, isLight, false);
      }
    }

    // 2. Tap ripples & hold lock-in flash rings
    for (let i = demoRipples.length - 1; i >= 0; i--) {
      const rp = demoRipples[i];
      const u = (now - rp.t0) / rp.dur;
      if (u >= 1) {
        demoRipples.splice(i, 1);
        continue;
      }
      if (u < 0) continue;
      const eased = 1 - Math.pow(1 - u, 3);
      const rad = rp.r0 + (rp.r1 - rp.r0) * eased;
      const alpha = (rp.isHoldFlash ? 0.94 : 0.62) * Math.pow(1 - u, 1.35);

      ctx.save();
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rad, 0, Math.PI * 2);
      ctx.lineWidth = rp.isHoldFlash ? (2.6 - 1.2 * eased) : (1.7 - 0.6 * eased);
      ctx.strokeStyle = `rgba(${rimRgb}, ${alpha.toFixed(3)})`;
      if (rp.isHoldFlash) {
        ctx.shadowColor = `rgba(${glowRgb}, ${(0.75 * (1 - u)).toFixed(3)})`;
        ctx.shadowBlur = 12 * (1 - u);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3. Active pointers: trail + dot + contracting hold ring (36px -> 19.5px) + 430ms lock-in flash
    demoPointers.forEach((p) => {
      // Prune stale trail points
      while (p.trail.length > 2 && (now - p.trail[0].t) > DEMO_TRAIL_MAX_AGE_MS) {
        p.trail.shift();
      }
      if (p.trail.length >= 2) {
        drawDemoBezierTrail(ctx, p.trail, now, isLight, 1);
      }

      const elapsed = Math.max(0, now - p.downAt);
      if (!p.moved && !p.holdLocked && elapsed >= DEMO_HOLD_TRIGGER_MS) {
        p.holdLocked = true;
        p.holdFlashAt = now;
        pushDemoRipple(p.x, p.y, now, true);
      }

      const pressIn = Math.min(1, elapsed / 90);
      const dotR = 16.5 + 1.5 * pressIn;
      drawDemoTouchDot(ctx, p.x, p.y, dotR, 1, isLight, p.holdLocked && !p.moved);

      if (!p.moved && elapsed >= DEMO_HOLD_DELAY_MS) {
        const span = Math.max(1, DEMO_HOLD_TRIGGER_MS - DEMO_HOLD_DELAY_MS);
        const t = Math.min(1, (elapsed - DEMO_HOLD_DELAY_MS) / span);
        const eased = 1 - Math.pow(1 - t, 2.2);
        const ringR = 36 - (36 - 19.5) * eased;

        let flashBoost = 0;
        if (p.holdLocked && p.holdFlashAt > 0) {
          const fu = (now - p.holdFlashAt) / 240;
          if (fu >= 0 && fu < 1) {
            flashBoost = Math.pow(1 - fu, 1.6);
          }
        }

        const ringAlpha = p.holdLocked
          ? Math.min(1, 0.72 + 0.28 * flashBoost)
          : (0.18 + 0.76 * t);
        const ringWidth = p.holdLocked
          ? (2.1 + 1.4 * flashBoost)
          : (1.5 + 0.9 * t);

        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rimRgb}, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = ringWidth;
        ctx.shadowColor = `rgba(${glowRgb}, ${(0.45 + 0.45 * (p.holdLocked ? (0.4 + 0.6 * flashBoost) : t)).toFixed(3)})`;
        ctx.shadowBlur = p.holdLocked ? (8 + 14 * flashBoost) : (5 + 11 * t);
        ctx.stroke();
        ctx.restore();
      }
    });

    if (demoPointers.size > 0 || demoRipples.length > 0 || demoFadingTrails.length > 0) {
      demoRafId = requestAnimationFrame(renderDemoFrame);
    }
  }

  function setDemoTouchEnabled(nextEnabled, opts = {}) {
    const next = Boolean(nextEnabled);
    if (opts && opts.persist) {
      try {
        if (window.localStorage) {
          if (next) window.localStorage.setItem(DEMO_TOUCH_STORAGE_KEY, '1');
          else window.localStorage.removeItem(DEMO_TOUCH_STORAGE_KEY);
        }
      } catch (_) {}
    }

    state.devDemoTouch = next;
    if (demoTouchEnabled === next) {
      if (bus && typeof bus.emit === 'function') bus.emit('demoTouch:changed', { enabled: next });
      return next;
    }

    demoTouchEnabled = next;
    if (next) {
      demoCanvas = document.createElement('canvas');
      demoCanvas.className = 'demo-touch-canvas';
      demoCanvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(demoCanvas);
      demoCtx = demoCanvas.getContext('2d');
      demoW = 0;
      demoH = 0;
      resizeDemoCanvas();

      window.addEventListener('touchstart', onDemoTouchStart, { capture: true, passive: true });
      window.addEventListener('touchmove', onDemoTouchMove, { capture: true, passive: true });
      window.addEventListener('touchend', onDemoTouchEnd, { capture: true, passive: true });
      window.addEventListener('touchcancel', onDemoTouchEnd, { capture: true, passive: true });
      window.addEventListener('mousedown', onDemoMouseDown, { capture: true, passive: true });
      window.addEventListener('mousemove', onDemoMouseMove, { capture: true, passive: true });
      window.addEventListener('mouseup', onDemoMouseUp, { capture: true, passive: true });
      window.addEventListener('resize', resizeDemoCanvas, { passive: true });
    } else {
      if (demoRafId !== null) {
        cancelAnimationFrame(demoRafId);
        demoRafId = null;
      }
      window.removeEventListener('touchstart', onDemoTouchStart, true);
      window.removeEventListener('touchmove', onDemoTouchMove, true);
      window.removeEventListener('touchend', onDemoTouchEnd, true);
      window.removeEventListener('touchcancel', onDemoTouchEnd, true);
      window.removeEventListener('mousedown', onDemoMouseDown, true);
      window.removeEventListener('mousemove', onDemoMouseMove, true);
      window.removeEventListener('mouseup', onDemoMouseUp, true);
      window.removeEventListener('resize', resizeDemoCanvas);
      demoPointers.clear();
      demoRipples.length = 0;
      demoFadingTrails.length = 0;
      if (demoCanvas && demoCanvas.parentNode) {
        demoCanvas.parentNode.removeChild(demoCanvas);
      }
      demoCanvas = null;
      demoCtx = null;
      demoW = 0;
      demoH = 0;
    }

    if (bus && typeof bus.emit === 'function') {
      bus.emit('demoTouch:changed', { enabled: next });
    }
    return next;
  }

  (function initDemoTouchOnBoot() {
    let fromUrl = false;
    try {
      if (typeof URLSearchParams === 'function' && window.location && window.location.search) {
        const val = String(new URLSearchParams(window.location.search).get('demo') || '').trim().toLowerCase();
        if (val === '1' || val === 'true') fromUrl = true;
      }
    } catch (_) {}
    if (fromUrl) {
      setDemoTouchEnabled(true, { persist: false });
      return;
    }
    try {
      if (window.localStorage && window.localStorage.getItem(DEMO_TOUCH_STORAGE_KEY) === '1') {
        setDemoTouchEnabled(true, { persist: false });
      }
    } catch (_) {}
  })();

  Object.assign(ui, {
    PERSONA_HOLD_MS,
    audioPanelScrollEl,
    personaPanelScrollEl,
    audioPanelFabCluster,
    personaPanelFabCluster,
    setFabClusterExpanded,
    triggerFabMainRecoil,
    cancelFabMainRecoil,
    getTopSafeInsetPx,
    syncFloatingPanelsPosition,
    updateScrollBottomBtn,
    syncHeaderUI,
    isHeaderBurgerOpen,
    closeHeaderBurger,
    setBottomPanel,
    toggleBottomPanel,
    isPersonaPickerOpen,
    closePersonaPicker,
    isVoicePickerOpen,
    closeVoicePicker,
    isAnyPickerOpen,
    getTtsEngineShortName,
    formatShortVoiceId,
    syncT2PillG2Contour,
    syncT2PillRimStyle,
    getT2PillG2LastW: () => t2PillG2LastW,
    openConfirmDialog,
    closeConfirmDialog,
    isConfirmOpen,
    toggleAccordion,
    attachDoubleTapReset,
    createAudioSliderBlock
  });

  APP.ui = Object.assign(APP.ui || {}, {
    syncHeader: syncHeaderUI,
    syncSendButton,
    syncPlaybackPill: syncPlaybackPillExpanded,
    updateComposerLayout,
    saveComposerDraft: writeComposerDraftNow,
    clearComposerDraft,
    syncViewport,
    syncFloatingPanelsPosition,
    updateScrollBottomBtn,
    setBottomPanel,
    closePersonaPicker,
    isPersonaPickerOpen,
    closeVoicePicker,
    isVoicePickerOpen,
    setTier2Collapsed,
    isTier2Collapsed: () => tier2Collapsed,
    setHeroCompact,
    isHeroCompact: () => heroCompact,
    confirm: openConfirmDialog,
    isKbOpen: () => kbOverlayActive,
    isEditScrollAnimating,
    cancelEditScroll: cancelEditScrollAnim,
    setDemoTouchEnabled,
    isDemoTouchEnabled: () => demoTouchEnabled
  });
})(window.APP = window.APP || {});
/* ui-controls */
