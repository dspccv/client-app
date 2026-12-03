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
    getTtsProfile, clampTtsServerSpeed, clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, clampDspBipolar20, clampDspCompressorPercent, normalizeVoicePreset,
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
  let lastFeedBottomPx = null;
  let lastPanelsBottomPx = null;
  let lastPanelsMaxHPx = null;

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
        chatFeed.scrollTop = Math.min(chatFeed.scrollTop, Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight));
      }
      updateScrollBottomBtn();
      return;
    }

    // Small shifts get a noticeably unhurried, silky S-curve so they never feel like a twitch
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
    }
    if (lastPanelsMaxHPx !== maxH) {
      lastPanelsMaxHPx = maxH;
      if (audioPanel) audioPanel.style.maxHeight = `${maxH}px`;
      if (personaPanel) personaPanel.style.maxHeight = `${maxH}px`;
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
      chatFeed.scrollTop = maxScroll;
    } else if (chatFeed.scrollTop > maxScroll) {
      chatFeed.scrollTop = maxScroll;
    }
  }

  function clearKeyboardOverlayAdjustments() {
    const hadDockLift = lastFeedBottomPx !== null;
    const curFeedPad = parseFloat(chatFeed.style.paddingBottom) || 0;
    const hadFeedPad = curFeedPad > FEED_DEFAULT_PAD_BOTTOM + 1;
    const wasNearBottom = hadDockLift
      ? (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 80
      : false;

    kbOverlayActive = false;
    lastKbHeightPx = 0;
    userScrolledFeedDuringKb = false;
    kbPanelLift = 0;
    lastFeedBottomPx = null;
    bottomDock.style.bottom = '0px';
    bottomDock.style.paddingBottom = '';
    chatFeed.style.removeProperty('--feed-bottom');
    if (audioPanel) audioPanel.style.paddingBottom = '';
    if (personaPanel) personaPanel.style.paddingBottom = '';
    if (drawer) drawer.style.paddingBottom = '';

    const openEditTa = chatFeed.querySelector('.msg-user-card.is-editing .msg-edit-ta');
    if (openEditTa && openEditTa.style.maxHeight && parseFloat(openEditTa.style.maxHeight) < 219) {
      openEditTa.style.maxHeight = '220px';
      if (openEditTa.scrollHeight > openEditTa.offsetHeight + 2) {
        const prevScroll = openEditTa._userInteracted ? openEditTa.scrollTop : 0;
        openEditTa.style.height = `${Math.max(64, Math.min(openEditTa.scrollHeight, 220))}px`;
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

    // Never shrink or push #appShell under the iOS status bar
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
        (drawer && drawer.style.paddingBottom)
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
    const inChatInput = activeEl === chatInput;
    const activePanel = activeEl && activeEl.closest ? activeEl.closest('.slide-panel') : null;
    const inDrawer = Boolean(drawer && activeEl && drawer.contains(activeEl));
    const inChatFeed = Boolean(chatFeed && activeEl && chatFeed.contains(activeEl));

    if (inChatInput) {
      // Main composer sits at the bottom edge -> lift only #bottomDock above keyboard
      cancelEditScrollAnim(true);
      kbPanelLift = 0;
      if (audioPanel) audioPanel.style.paddingBottom = '';
      if (personaPanel) personaPanel.style.paddingBottom = '';
      if (drawer) drawer.style.paddingBottom = '';

      bottomDock.style.bottom = `${kbHeight}px`;
      bottomDock.style.paddingBottom = '8px';
      const dockH = Math.round(bottomDock.getBoundingClientRect().height || 140);
      const nextFeedBottom = dockH + kbHeight;
      if (lastFeedBottomPx !== nextFeedBottom) {
        const wasNearBottom = (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 80;
        lastFeedBottomPx = nextFeedBottom;
        chatFeed.style.setProperty('--feed-bottom', `${nextFeedBottom}px`);
        clampFeedScrollAfterResize(wasNearBottom);
      }
      syncFloatingPanelsPosition();
      updateScrollBottomBtn();
      return;
    }

    // For ALL other inputs: keyboard overlays #bottomDock; #bottomDock stays anchored at bottom: 0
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
        cancelEditScrollAnim(true);
        drawer.style.paddingBottom = `${kbHeight + 24}px`;
        if (dom.chatListEl && dom.chatListEl.contains(activeEl)) {
          scrollContainerToRevealEl(dom.chatListEl, activeEl, safeTop + 6, safeBottom);
        }
        scrollContainerToRevealEl(drawer, activeEl, safeTop + 6, safeBottom);
      } else if (inChatFeed) {
        if (drawer) drawer.style.paddingBottom = '';
        if (editScrollAnim && editScrollAnim.shrinkPad) {
          cancelEditScrollAnim(false);
        }
        const targetPad = kbHeight + 48;
        if (Math.abs((parseFloat(chatFeed.style.paddingBottom) || 0) - targetPad) >= 2) {
          chatFeed.style.paddingBottom = `${targetPad}px`;
        }

        const editCard = activeEl && activeEl.closest ? activeEl.closest('.msg-user-card') : null;
        const revealTarget = editCard || activeEl;
        const feedRect = chatFeed.getBoundingClientRect();
        const feedSafeTop = Math.max(safeTop + 6, Math.ceil(feedRect.top) + 8);
        const editSafeBottom = Math.max(feedSafeTop + 120, vh - 18);

        if (editCard && activeEl.tagName === 'TEXTAREA') {
          const btnBar = editCard.querySelector('.msg-edit-actions');
          const btnBarH = btnBar ? Math.ceil(btnBar.getBoundingClientRect().height + 10) : 44;
          const cardCs = window.getComputedStyle(editCard);
          const cardPadV = (parseFloat(cardCs.paddingTop) || 13) + (parseFloat(cardCs.paddingBottom) || 13);
          const availCardH = Math.max(120, editSafeBottom - feedSafeTop);
          const maxTaH = Math.max(64, Math.min(220, Math.floor(availCardH - btnBarH - cardPadV)));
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
        const editCard = ae.closest ? ae.closest('.msg-user-card.is-editing') : null;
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
      state.micState === 'idle';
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

  scrollBottomBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    chatFeed.scrollTo({ top: maxScroll, behavior: 'smooth' });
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
    document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open').forEach((el) => {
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
      positionPopover(anchorEl, { align: 'left', dropUp: false, autoFlip: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectVoicePresetByKey(btn.dataset.selectVoicePreset);
          closePopover();
        });
      });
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
          state.voiceDraft.serverSpeed = clampTtsServerSpeed(state.voiceDraft.serverSpeed, state.ttsId);
          state.voiceDraft.temperature = clampTtsTemperature(state.voiceDraft.temperature, state.ttsId);
          state.voiceDraft.topP = clampTtsTopP(state.voiceDraft.topP, state.ttsId);
          state.voiceDraft.topK = clampTtsTopK(state.voiceDraft.topK, state.ttsId);
          APP.tts.ensureValidVoice();
          syncAudioPanelUI();
          syncFloatingPanelsPosition();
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
      html += `<button type="button" class="info-download-btn" id="infoDownloadAudioBtn" style="margin-top:6px;width:100%;height:34px;padding:0 12px;border-radius:10px;background-color:var(--surface-composer);color:var(--menu-active-text);font-size:13px;font-weight:500;display:flex;align-items:center;justify-content:center;gap:6px;transition:opacity 0.14s ease, background-color 0.14s ease;">Скачать аудио</button>`;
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
              dlBtn.textContent = `Скачать аудио (${st.loaded}/${st.total})`;
            }
          }).catch(() => {});
        }

        dlBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle' || dlBtn.dataset.busy === '1') return;
          if (!APP.tts || !APP.tts.downloadAudio) return;
          const prevLabel = dlBtn.textContent;
          dlBtn.dataset.busy = '1';
          dlBtn.textContent = 'Сборка MP3…';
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

  document.querySelectorAll('[data-popover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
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
    if (state.micState !== 'idle') return;
    if (e.key === 'Escape') {
      if (APP.feed && APP.feed.isLightboxOpen()) {
        APP.feed.closeLightbox();
      } else if (isConfirmOpen()) {
        closeConfirmDialog();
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
     4B. AUDIO PANEL: PRESET DROPDOWN TOOLBAR + PER-MODEL DYNAMIC VISIBILITY
     Layout (IMG_8140):
       [Preset v] [Trash] [Copy (i+1)] [Save]
       Name -> TTS -> Voice / (Voice ID -> Samples [+] -> Script) -> Seed
       Speed -> Pitch -> Temperature -> Top P -> Top K (all in .vp-sliders)
       [STT / Morph dark sub-section]
     ========================================================================= */
  let audioPanelBuilt = false;
  let voicePresetSelectBtn = null;
  let voicePresetSelectLabel = null;
  let deleteVoicePresetBtn = null;
  let copyVoicePresetBtn = null;
  let voicePresetNameInput = null;
  let voiceSelectRowEl = null;
  let voiceSelectBtnEl = null;
  let ttsVoiceIdRow = null;
  let ttsVoiceIdInput = null;
  let ttsSamplesRow = null;
  let ttsSamplesFieldEl = null;
  let ttsSamplesFileInput = null;
  let ttsSamplesAddBtn = null;
  let ttsTranscriptRow = null;
  let ttsSampleTranscriptInput = null;
  let ttsSeedRow = null;
  let ttsSeedInput = null;
  let ttsServerSpeedRow = null;
  let ttsServerSpeedSlider = null;
  let ttsServerSpeedVal = null;
  let ttsTempRow = null;
  let ttsTempSlider = null;
  let ttsTempVal = null;
  let ttsTopPRow = null;
  let ttsTopPSlider = null;
  let ttsTopPVal = null;
  let ttsTopKRow = null;
  let ttsTopKSlider = null;
  let ttsTopKVal = null;
  let dspControlsWrap = null;
  let dspFilterToggleBtn = null;
  let dspFilterHintEl = null;
  let dspFilterBoxEl = null;
  let dspSlidersWrap = null;
  let dspReverbRow = null;
  let dspReverbSlider = null;
  let dspReverbVal = null;
  let dspEchoRow = null;
  let dspEchoSlider = null;
  let dspEchoVal = null;
  let dspCompRow = null;
  let dspCompSlider = null;
  let dspCompVal = null;

  const MAX_VOICE_SAMPLES = 3;
  const MAX_VOICE_SAMPLE_BYTES = 6 * 1024 * 1024;

  function injectAudioPanelExtraStyles() {
    if (document.getElementById('audioPanelExtraStyles')) return;
    const st = document.createElement('style');
    st.id = 'audioPanelExtraStyles';
    st.textContent = `
      #audioPanel .tts-hidden {
        display: none !important;
      }
      #audioPanel .panel-field-label {
        width: 62px;
      }
      #audioPanel .voice-toolbar {
        display: flex;
        align-items: center;
        gap: 7px;
        width: 100%;
      }
      #audioPanel .voice-preset-dropdown {
        flex: 1;
        min-width: 0;
        height: 38px;
        padding: 0 12px;
        border-radius: 12px;
        background-color: var(--menu-dark);
        color: var(--menu-active-text);
        font-size: 14.5px;
        font-weight: 500;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        transition: background-color 0.14s ease;
      }
      #audioPanel .voice-preset-dropdown span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #audioPanel .voice-preset-dropdown:active,
      #audioPanel .voice-preset-dropdown.open {
        background-color: var(--surface-composer);
      }
      #audioPanel .voice-preset-dropdown .chev {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        stroke: var(--text-chevron);
        fill: none;
        stroke-width: 2.1;
        stroke-linecap: round;
        stroke-linejoin: round;
        transition: transform 0.16s ease;
      }
      #audioPanel .voice-preset-dropdown.open .chev {
        transform: rotate(180deg);
      }
      #audioPanel .voice-icon-btn {
        width: 38px;
        height: 38px;
        min-width: 38px;
        flex-shrink: 0;
        border-radius: 12px;
        background-color: var(--surface-composer);
        color: var(--menu-active-text);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;
      }
      #audioPanel .voice-icon-btn:active {
        background-color: var(--composer-btn);
        transform: scale(0.95);
      }
      #audioPanel .voice-icon-btn svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      #audioPanel .voice-icon-btn.is-danger {
        color: #e2787d;
      }
      #audioPanel .voice-icon-btn:disabled {
        opacity: 0.32;
        pointer-events: none;
      }
      #audioPanel #saveVoicePresetBtn {
        height: 38px;
        padding: 0 15px;
        border-radius: 12px;
        font-size: 13.5px;
        font-weight: 500;
      }
      #audioPanel .audio-text-input {
        flex: 1;
        min-width: 0;
        height: 38px;
        padding: 0 12px;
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
      #audioPanel .audio-samples-field {
        flex: 1;
        min-width: 0;
        min-height: 38px;
        padding: 5px 10px;
        border-radius: 11px;
        background-color: var(--menu-dark);
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      #audioPanel .audio-samples-placeholder {
        font-size: 14px;
        color: var(--text-placeholder);
        padding-left: 2px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      #audioPanel .tts-sample-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        max-width: 100%;
        padding: 3px 6px 3px 9px;
        border-radius: 9999px;
        background-color: var(--surface-composer);
        color: var(--menu-active-text);
        font-size: 12px;
      }
      #audioPanel .tts-sample-chip-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 128px;
      }
      #audioPanel .tts-sample-rm {
        width: 17px;
        height: 17px;
        border-radius: 50%;
        background-color: var(--menu-bg);
        color: var(--menu-active-text);
        font-size: 12px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #audioPanel .audio-transcript-input {
        flex: 1;
        min-width: 0;
        min-height: 38px;
        max-height: 86px;
        padding: 8px 12px;
        border-radius: 11px;
        background-color: var(--menu-dark);
        color: var(--text-input);
        caret-color: var(--text-input);
        font-size: 16px !important;
        line-height: 1.35;
        resize: none;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      #audioPanel .audio-transcript-input::placeholder {
        color: var(--text-placeholder);
      }
      #audioPanel .slider-head {
        cursor: pointer;
      }
      #audioPanel .dsp-controls-group {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #audioPanel .dsp-sliders-wrap {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        padding: 2px 2px 0;
      }
      #audioPanel .dsp-sliders-wrap .dsp-slider-full {
        grid-column: 1 / -1;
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
          : (voicePresetNameInput ? voicePresetNameInput.value : state.voiceDraft.name),
        ttsId: state.ttsId,
        serverSpeed: clampTtsServerSpeed(state.voiceDraft.serverSpeed, state.ttsId),
        voiceId: ttsVoiceIdInput ? ttsVoiceIdInput.value : state.voiceDraft.voiceId,
        samples: rawSamples,
        sampleTranscript: ttsSampleTranscriptInput ? ttsSampleTranscriptInput.value : state.voiceDraft.sampleTranscript,
        seed: ttsSeedInput ? ttsSeedInput.value : state.voiceDraft.seed,
        morphId: state.morphId || 'off',
        dspFilter: Boolean(state.voiceDraft && state.voiceDraft.dspFilter),
        dspReverb: clampDspBipolar20(state.voiceDraft && state.voiceDraft.dspReverb),
        dspEcho: clampDspBipolar20(state.voiceDraft && state.voiceDraft.dspEcho),
        dspCompressor: clampDspCompressorPercent(state.voiceDraft && state.voiceDraft.dspCompressor)
      }),
      state.voiceDraft
    );
  }

  function buildIncrementedPresetName(currentRawName) {
    const cleaned = String(currentRawName || '').trim() || getPresetDisplayName(state.activeVoicePreset) || 'Voice';
    const existingLower = new Set(
      Object.keys(state.voicePresets || {}).map((k) => getPresetDisplayName(k).toLowerCase())
    );
    const suffixMatch = cleaned.match(/^(.*?)\s*\((\d+)\)$/);
    const base = suffixMatch ? (suffixMatch[1].trim() || cleaned) : cleaned;
    let idx = suffixMatch ? (parseInt(suffixMatch[2], 10) + 1) : 1;
    let candidate = `${base} (${idx})`;
    while (existingLower.has(candidate.toLowerCase())) {
      idx += 1;
      candidate = `${base} (${idx})`;
    }
    return candidate.slice(0, 32);
  }

  function selectVoicePresetByKey(key) {
    if (!key || !state.voicePresets[key]) return;
    state.activeVoicePreset = key;
    const saved = state.voicePresets[key];
    if (saved.ttsId && TTS_MODELS.some((t) => t.id === saved.ttsId)) {
      state.ttsId = saved.ttsId;
    }
    state.voiceDraft = normalizeVoicePreset(saved, saved);
    state.morphId = state.voiceDraft.morphId || 'off';
    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    syncFloatingPanelsPosition();
    APP.tts.applyLiveSpeed();
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
      else APP.tts.repatchPitch();
    }
    persistSettings();
  }

  function duplicateActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    const curName = (voicePresetNameInput ? voicePresetNameInput.value : state.voiceDraft.name).trim()
      || getPresetDisplayName(state.activeVoicePreset);
    const newName = buildIncrementedPresetName(curName);
    const cloned = captureLiveVoiceDraft(newName);
    const newKey = `vp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    state.voicePresets[newKey] = normalizeVoicePreset(cloned, cloned);
    state.activeVoicePreset = newKey;
    state.voiceDraft = normalizeVoicePreset(cloned, cloned);

    syncAudioPanelUI();
    syncFloatingPanelsPosition();
    persistSettings(true);
    showToast(`Создан: ${newName}`);
  }

  function deleteActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    const keys = Object.keys(state.voicePresets || {});
    if (keys.length <= 1) return;

    const curKey = state.activeVoicePreset;
    const curLabel = getPresetDisplayName(curKey);
    const curIdx = keys.indexOf(curKey);
    delete state.voicePresets[curKey];

    const remaining = Object.keys(state.voicePresets);
    const nextKey = remaining[Math.max(0, Math.min(curIdx, remaining.length - 1))];
    selectVoicePresetByKey(nextKey);
    persistSettings(true);
    showToast(`Удалён: ${curLabel}`);
  }

  // Reliable iOS touch + desktop mouse double-tap detector on both <input type="range"> and .slider-head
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

  function createSliderGroupEl(idPrefix, labelText, min, max, step, valText, onInput, onReset) {
    const group = document.createElement('div');
    group.className = 'slider-group';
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

    const isResetLocked = attachDoubleTapReset(input, head, onReset);
    input.addEventListener('input', () => {
      if (isResetLocked()) return;
      onInput(parseFloat(input.value));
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

  function renderVoiceSamplesField() {
    if (!ttsSamplesFieldEl) return;
    const samples = Array.isArray(state.voiceDraft.samples) ? state.voiceDraft.samples : [];
    ttsSamplesFieldEl.innerHTML = '';

    if (samples.length === 0) {
      const ph = document.createElement('span');
      ph.className = 'audio-samples-placeholder';
      ph.textContent = 'MP3 / WAV samples...';
      ttsSamplesFieldEl.appendChild(ph);
      return;
    }

    samples.forEach((smp) => {
      const chip = document.createElement('span');
      chip.className = 'tts-sample-chip';
      const kb = smp.size > 0 ? ` (${Math.max(1, Math.round(smp.size / 1024))}K)` : '';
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
      ttsSamplesFieldEl.appendChild(chip);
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
        showToast(`${f.name}: больше 6 МБ`);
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
    voiceSelectBtnEl = document.getElementById('voiceSelectBtn');
    voiceSelectRowEl = voiceSelectBtnEl ? voiceSelectBtnEl.closest('.panel-field-row') : null;

    // 0. Rebuild top preset row into IMG_8140 toolbar: [Preset v] [Trash] [Copy] [Save]
    if (presetRow) {
      presetRow.classList.add('voice-toolbar');
      presetRow.querySelectorAll('.panel-preset-btn').forEach((b) => b.remove());

      voicePresetSelectBtn = document.createElement('button');
      voicePresetSelectBtn.type = 'button';
      voicePresetSelectBtn.id = 'voicePresetSelectBtn';
      voicePresetSelectBtn.className = 'voice-preset-dropdown panel-select-btn';
      voicePresetSelectBtn.dataset.popover = 'voicePreset';
      voicePresetSelectBtn.setAttribute('aria-label', 'Выбрать пресет голоса');
      voicePresetSelectBtn.innerHTML = '<span id="voicePresetSelectLabel">Voice 1</span><svg class="chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>';
      voicePresetSelectLabel = voicePresetSelectBtn.querySelector('#voicePresetSelectLabel');
      voicePresetSelectBtn.addEventListener('click', (e) => {
        if (state.micState !== 'idle') return;
        e.stopPropagation();
        openPopover('voicePreset', voicePresetSelectBtn);
      });

      deleteVoicePresetBtn = document.createElement('button');
      deleteVoicePresetBtn.type = 'button';
      deleteVoicePresetBtn.id = 'deleteVoicePresetBtn';
      deleteVoicePresetBtn.className = 'voice-icon-btn is-danger';
      deleteVoicePresetBtn.setAttribute('aria-label', 'Удалить пресет');
      deleteVoicePresetBtn.innerHTML = ICONS.trash;
      deleteVoicePresetBtn.addEventListener('click', deleteActiveVoicePreset);

      copyVoicePresetBtn = document.createElement('button');
      copyVoicePresetBtn.type = 'button';
      copyVoicePresetBtn.id = 'copyVoicePresetBtn';
      copyVoicePresetBtn.className = 'voice-icon-btn';
      copyVoicePresetBtn.setAttribute('aria-label', 'Копировать пресет');
      copyVoicePresetBtn.innerHTML = ICONS.copy;
      copyVoicePresetBtn.addEventListener('click', duplicateActiveVoicePreset);

      presetRow.insertBefore(voicePresetSelectBtn, saveVoicePresetBtn);
      presetRow.insertBefore(deleteVoicePresetBtn, saveVoicePresetBtn);
      presetRow.insertBefore(copyVoicePresetBtn, saveVoicePresetBtn);
    }

    // Touch-safe double-tap reset directly on Speed & Pitch sliders and headers
    if (speedSlider && speedSlider.parentElement) {
      const sh = speedSlider.parentElement.querySelector('.slider-head');
      speedSlider._isResetLocked = attachDoubleTapReset(speedSlider, sh, () => {
        state.voiceDraft.speed = 1.00;
        syncAudioPanelUI();
        APP.tts.applyLiveSpeed();
      });
    }
    if (pitchSlider && pitchSlider.parentElement) {
      const ph = pitchSlider.parentElement.querySelector('.slider-head');
      pitchSlider._isResetLocked = attachDoubleTapReset(pitchSlider, ph, () => {
        state.voiceDraft.pitch = 1.00;
        syncAudioPanelUI();
        if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
          if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
          else APP.tts.repatchPitch();
        }
      });
    }

    // 1. Name row (right under toolbar, above TTS)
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

    // 2. Voice ID row (Fish Audio only, exact same style as Name)
    ttsVoiceIdRow = document.createElement('div');
    ttsVoiceIdRow.className = 'panel-field-row';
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
    });
    ttsVoiceIdRow.appendChild(ttsVoiceIdInput);

    // 3. Samples row (Fish Audio only: dark field + square '+' button matching toolbar style)
    ttsSamplesRow = document.createElement('div');
    ttsSamplesRow.className = 'panel-field-row';
    ttsSamplesRow.innerHTML = '<span class="panel-field-label">Samples:</span>';

    ttsSamplesFieldEl = document.createElement('div');
    ttsSamplesFieldEl.className = 'audio-samples-field';
    ttsSamplesFieldEl.id = 'ttsSamplesList';

    ttsSamplesAddBtn = document.createElement('button');
    ttsSamplesAddBtn.type = 'button';
    ttsSamplesAddBtn.id = 'ttsSamplesAddBtn';
    ttsSamplesAddBtn.className = 'voice-icon-btn';
    ttsSamplesAddBtn.setAttribute('aria-label', 'Добавить MP3 сэмпл');
    ttsSamplesAddBtn.innerHTML = '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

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

    ttsSamplesRow.appendChild(ttsSamplesFieldEl);
    ttsSamplesRow.appendChild(ttsSamplesAddBtn);
    ttsSamplesRow.appendChild(ttsSamplesFileInput);

    // 4. Transcript row (Fish Audio only, aligned right under Samples)
    ttsTranscriptRow = document.createElement('div');
    ttsTranscriptRow.className = 'panel-field-row';
    ttsTranscriptRow.innerHTML = '<label class="panel-field-label" for="ttsSampleTranscriptInput">Script:</label>';
    ttsSampleTranscriptInput = document.createElement('textarea');
    ttsSampleTranscriptInput.id = 'ttsSampleTranscriptInput';
    ttsSampleTranscriptInput.className = 'audio-transcript-input';
    ttsSampleTranscriptInput.rows = 1;
    ttsSampleTranscriptInput.placeholder = 'Sample transcript (optional)...';
    ttsSampleTranscriptInput.addEventListener('input', () => {
      state.voiceDraft.sampleTranscript = ttsSampleTranscriptInput.value;
    });
    ttsTranscriptRow.appendChild(ttsSampleTranscriptInput);

    // 5. Seed row (Gemini & ElevenLabs only, grouped with fields above sliders)
    ttsSeedRow = document.createElement('div');
    ttsSeedRow.className = 'panel-field-row';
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

    // Place ALL fields/dropdowns cleanly BEFORE .vp-sliders
    const fieldAnchor = slidersWrap || null;
    [ttsVoiceIdRow, ttsSamplesRow, ttsTranscriptRow, ttsSeedRow].forEach((el) => {
      if (fieldAnchor) audioPanel.insertBefore(el, fieldAnchor);
      else audioPanel.appendChild(el);
    });

    // 6. Append Server speed, Temperature, Top P, Top K directly inside .vp-sliders right after Pitch
    const serverSpeedCtrl = createSliderGroupEl(
      'ttsServerSpeed', 'Server speed', 0.70, 1.30, 0.05, '1.00x',
      (val) => {
        if (state.micState !== 'idle') return;
        state.voiceDraft.serverSpeed = clampTtsServerSpeed(val, state.ttsId);
        syncAudioPanelUI();
      },
      () => {
        state.voiceDraft.serverSpeed = getTtsProfile(state.ttsId).defaults.serverSpeed;
        syncAudioPanelUI();
      }
    );
    ttsServerSpeedRow = serverSpeedCtrl.group;
    ttsServerSpeedSlider = serverSpeedCtrl.input;
    ttsServerSpeedVal = serverSpeedCtrl.strong;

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

    if (slidersWrap) {
      slidersWrap.appendChild(ttsServerSpeedRow);
      slidersWrap.appendChild(ttsTempRow);
      slidersWrap.appendChild(ttsTopPRow);
      slidersWrap.appendChild(ttsTopKRow);
    }

    // 7. Universal "DSP Filtering" + Reverb / Deep Echo sliders in Voice section (above STT/Morph sub-section)
    const audioSub = audioPanel.querySelector('.audio-sub-section');
    if (!dspFilterToggleBtn) {
      const scheduleLiveDspRepatch = (immediate = false) => {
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
      };

      dspControlsWrap = document.createElement('div');
      dspControlsWrap.id = 'dspControlsGroup';
      dspControlsWrap.className = 'dsp-controls-group';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'dspFilterToggleBtn';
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
      title.textContent = 'DSP Filtering';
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
      dspControlsWrap.appendChild(btn);

      // Sliders for Reverb & Deep Echo (shown directly below DSP Filtering when enabled)
      dspSlidersWrap = document.createElement('div');
      dspSlidersWrap.id = 'dspEffectsSliders';
      dspSlidersWrap.className = 'dsp-sliders-wrap';

      const reverbCtrl = createSliderGroupEl(
        'dspReverb', 'Reverb', -20, 20, 1, '0',
        (val) => {
          if (state.micState !== 'idle') return;
          const v = clampDspBipolar20(val);
          state.voiceDraft.dspReverb = v;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspReverb = v;
          }
          syncAudioPanelUI();
          persistSettings(false);
          scheduleLiveDspRepatch(false);
        },
        () => {
          state.voiceDraft.dspReverb = 0;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspReverb = 0;
          }
          syncAudioPanelUI();
          persistSettings(true);
          scheduleLiveDspRepatch(true);
        }
      );
      dspReverbRow = reverbCtrl.group;
      dspReverbSlider = reverbCtrl.input;
      dspReverbVal = reverbCtrl.strong;
      dspReverbSlider.addEventListener('change', () => {
        persistSettings(true);
        scheduleLiveDspRepatch(true);
      });

      const echoCtrl = createSliderGroupEl(
        'dspEcho', 'Deep Echo', -20, 20, 1, '0',
        (val) => {
          if (state.micState !== 'idle') return;
          const v = clampDspBipolar20(val);
          state.voiceDraft.dspEcho = v;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspEcho = v;
          }
          syncAudioPanelUI();
          persistSettings(false);
          scheduleLiveDspRepatch(false);
        },
        () => {
          state.voiceDraft.dspEcho = 0;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspEcho = 0;
          }
          syncAudioPanelUI();
          persistSettings(true);
          scheduleLiveDspRepatch(true);
        }
      );
      dspEchoRow = echoCtrl.group;
      dspEchoSlider = echoCtrl.input;
      dspEchoVal = echoCtrl.strong;
      dspEchoSlider.addEventListener('change', () => {
        persistSettings(true);
        scheduleLiveDspRepatch(true);
      });

      const compCtrl = createSliderGroupEl(
        'dspComp', 'Compressor', 0, 100, 5, '50%',
        (val) => {
          if (state.micState !== 'idle') return;
          const pct = clampDspCompressorPercent(val);
          state.voiceDraft.dspCompressor = pct;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspCompressor = pct;
          }
          syncAudioPanelUI();
          persistSettings(false);
          scheduleLiveDspRepatch(false);
        },
        () => {
          state.voiceDraft.dspCompressor = 50;
          if (state.voicePresets[state.activeVoicePreset]) {
            state.voicePresets[state.activeVoicePreset].dspCompressor = 50;
          }
          syncAudioPanelUI();
          persistSettings(true);
          scheduleLiveDspRepatch(true);
        }
      );
      dspCompRow = compCtrl.group;
      dspCompRow.classList.add('dsp-slider-full');
      dspCompSlider = compCtrl.input;
      dspCompVal = compCtrl.strong;
      dspCompSlider.addEventListener('change', () => {
        persistSettings(true);
        scheduleLiveDspRepatch(true);
      });

      dspSlidersWrap.appendChild(dspReverbRow);
      dspSlidersWrap.appendChild(dspEchoRow);
      dspSlidersWrap.appendChild(dspCompRow);
      dspControlsWrap.appendChild(dspSlidersWrap);

      // Mount inside the Voice section right before the STT/Morph sub-section
      if (audioSub && audioSub.parentNode === audioPanel) {
        audioPanel.insertBefore(dspControlsWrap, audioSub);
      } else {
        audioPanel.appendChild(dspControlsWrap);
      }

      btn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        const nextVal = !Boolean(state.voiceDraft.dspFilter);
        state.voiceDraft.dspFilter = nextVal;
        if (state.voicePresets[state.activeVoicePreset]) {
          state.voicePresets[state.activeVoicePreset].dspFilter = nextVal;
        }
        syncAudioPanelUI();
        syncFloatingPanelsPosition();
        persistSettings(true);
        scheduleLiveDspRepatch(true);
      });

      dspFilterToggleBtn = btn;
      dspFilterHintEl = hint;
      dspFilterBoxEl = box;
    }
  }

  function syncTtsSamplingSlidersDisabledState() {
    ensureUnifiedAudioPanelFields();
    const caps = getTtsProfile(state.ttsId).caps;
    const isMicLocked = state.micState !== 'idle';

    setRowVisibilityAndLock(voiceSelectRowEl, [voiceSelectBtnEl], Boolean(caps.voice), isMicLocked);
    setRowVisibilityAndLock(ttsVoiceIdRow, [ttsVoiceIdInput], Boolean(caps.voiceId), isMicLocked);
    setRowVisibilityAndLock(ttsSamplesRow, [ttsSamplesAddBtn], Boolean(caps.samples), isMicLocked);
    setRowVisibilityAndLock(ttsTranscriptRow, [ttsSampleTranscriptInput], Boolean(caps.sampleTranscript), isMicLocked);
    setRowVisibilityAndLock(ttsSeedRow, [ttsSeedInput], Boolean(caps.seed), isMicLocked);
    setRowVisibilityAndLock(ttsServerSpeedRow, [ttsServerSpeedSlider], Boolean(caps.serverSpeed), isMicLocked);
    setRowVisibilityAndLock(ttsTempRow, [ttsTempSlider], Boolean(caps.temperature), isMicLocked);
    setRowVisibilityAndLock(ttsTopPRow, [ttsTopPSlider], Boolean(caps.topP), isMicLocked);
    setRowVisibilityAndLock(ttsTopKRow, [ttsTopKSlider], Boolean(caps.topK), isMicLocked);

    if (deleteVoicePresetBtn) {
      const canDelete = Object.keys(state.voicePresets || {}).length > 1 && !isMicLocked;
      deleteVoicePresetBtn.disabled = !canDelete;
    }
    if (copyVoicePresetBtn) {
      copyVoicePresetBtn.disabled = isMicLocked;
    }
    if (dspFilterToggleBtn) {
      dspFilterToggleBtn.disabled = isMicLocked;
      if (isMicLocked) dspFilterToggleBtn.setAttribute('aria-disabled', 'true');
      else dspFilterToggleBtn.removeAttribute('aria-disabled');
    }
    const dspOn = Boolean(state.voiceDraft && state.voiceDraft.dspFilter);
    setRowVisibilityAndLock(dspSlidersWrap, [dspReverbSlider, dspEchoSlider, dspCompSlider], dspOn, isMicLocked);
  }

  function syncAudioPanelUI() {
    ensureUnifiedAudioPanelFields();

    const d = state.voiceDraft;
    const prof = getTtsProfile(state.ttsId);
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];

    if (voicePresetSelectLabel) {
      voicePresetSelectLabel.textContent = getPresetDisplayName(state.activeVoicePreset);
    }

    ttsSelectLabel.textContent = ttsObj.name;
    const baseVoiceLabel = APP.tts.resolveVoiceName(state.ttsId, d.voice);
    const hasSampleOverride = Boolean(prof.caps.voice && prof.caps.samples && Array.isArray(d.samples) && d.samples.length > 0);
    voiceSelectLabel.textContent = hasSampleOverride ? `${baseVoiceLabel} · Sample` : baseVoiceLabel;
    sttSelectLabel.textContent = sttObj.name;
    morphSelectLabel.textContent = morphObj.name;

    if (voicePresetNameInput && voicePresetNameInput !== document.activeElement) {
      voicePresetNameInput.value = d.name || getPresetDisplayName(state.activeVoicePreset);
    }
    if (ttsVoiceIdInput && ttsVoiceIdInput !== document.activeElement) {
      ttsVoiceIdInput.value = d.voiceId || '';
    }
    if (ttsSampleTranscriptInput && ttsSampleTranscriptInput !== document.activeElement) {
      ttsSampleTranscriptInput.value = d.sampleTranscript || '';
    }
    renderVoiceSamplesField();

    speedSlider.value = d.speed.toFixed(2);
    pitchSlider.value = d.pitch.toFixed(2);
    speedVal.textContent = `${d.speed.toFixed(2)}x`;
    pitchVal.textContent = `${d.pitch.toFixed(2)}x`;

    const serverSpeedNum = clampTtsServerSpeed(d.serverSpeed, state.ttsId);
    if (ttsServerSpeedSlider) {
      ttsServerSpeedSlider.min = prof.ranges.serverSpeedMin.toFixed(2);
      ttsServerSpeedSlider.max = prof.ranges.serverSpeedMax.toFixed(2);
      ttsServerSpeedSlider.value = serverSpeedNum.toFixed(2);
    }
    if (ttsServerSpeedVal) ttsServerSpeedVal.textContent = `${serverSpeedNum.toFixed(2)}x`;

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

    const fmtSigned20 = (v) => (v > 0 ? `+${v}` : String(v));
    const dspReverbNum = clampDspBipolar20(d.dspReverb);
    const dspEchoNum = clampDspBipolar20(d.dspEcho);
    const dspCompPct = clampDspCompressorPercent(d.dspCompressor);
    if (dspReverbSlider) dspReverbSlider.value = String(dspReverbNum);
    if (dspReverbVal) dspReverbVal.textContent = fmtSigned20(dspReverbNum);
    if (dspEchoSlider) dspEchoSlider.value = String(dspEchoNum);
    if (dspEchoVal) dspEchoVal.textContent = fmtSigned20(dspEchoNum);
    if (dspCompSlider) dspCompSlider.value = String(dspCompPct);
    if (dspCompVal) dspCompVal.textContent = `${dspCompPct}%`;

    if (dspFilterToggleBtn && dspFilterHintEl && dspFilterBoxEl) {
      const on = Boolean(d.dspFilter);
      dspFilterToggleBtn.setAttribute('aria-checked', String(on));
      let hintText = 'Off';
      if (on) {
        const fxParts = [];
        if (dspReverbNum !== 0) fxParts.push(`Rev ${fmtSigned20(dspReverbNum)}`);
        if (dspEchoNum !== 0) fxParts.push(`Echo ${fmtSigned20(dspEchoNum)}`);
        if (dspCompPct > 0) fxParts.push(`Comp ${dspCompPct}%`);
        hintText = fxParts.length > 0 ? `On · ${fxParts.join(' · ')}` : 'On · EQ';
      }
      dspFilterHintEl.textContent = hintText;
      dspFilterHintEl.style.color = on ? 'var(--text-level)' : 'var(--text-meta)';
      dspFilterBoxEl.style.backgroundColor = on ? 'var(--pill-light-bg)' : 'var(--bg-checkbox-off)';
      const svg = dspFilterBoxEl.querySelector('svg');
      if (svg) svg.style.opacity = on ? '1' : '0';
    }

    syncTtsSamplingSlidersDisabledState();

    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
  }

  speedSlider.addEventListener('input', () => {
    if (speedSlider._isResetLocked && speedSlider._isResetLocked()) return;
    state.voiceDraft.speed = parseFloat(speedSlider.value);
    syncAudioPanelUI();
    APP.tts.applyLiveSpeed();
  });

  pitchSlider.addEventListener('input', () => {
    if (pitchSlider._isResetLocked && pitchSlider._isResetLocked()) return;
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
    const normalized = captureLiveVoiceDraft();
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
  bus.on('mic:starting', () => {
    closeConfirmDialog();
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
    confirm: openConfirmDialog,
    isKbOpen: () => kbOverlayActive,
    isEditScrollAnimating,
    cancelEditScroll: cancelEditScrollAnim,
    renderModelDropdown: renderModelDropdownContent
  };
})(window.APP = window.APP || {});
