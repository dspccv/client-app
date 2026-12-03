(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    appShell, chatFeed, balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    statsPanel, orKeyInput, customUrlInput, elevenKeyInput,
    ctxBackdrop, ctxMenu, drawer, drawerBackdrop,
    chatListEl, selCountBadge, bulkDeleteBtn
  } = dom;
  const { TTS_MODELS, STT_MODELS, ICONS } = cfg;
  const {
    idbDeleteMany, persistSettings, saveNavState, recordChatScrollPosition, persistChat,
    formatUsd3, formatCompactInt, formatChatDateLabel, showToast,
    createNewChatObject, escapeHtml, pluralChats,
    sortChatsPinnedFirst, clearWindowSelection
  } = core;

  function syncBalanceButtonUI() {
    if (!balanceBtnVal) return;
    const bal = APP.chat.getDisplayBalance();
    const text = bal !== null ? `$${formatUsd3(bal)}` : '$0.000';
    balanceBtnVal.textContent = text;
    balanceBtnVal.dataset.label = text;
  }

  function isBalanceAccordionVisible() {
    return Boolean(state.balanceAccordionOpen && drawer && drawer.classList.contains('open'));
  }

  function stopStatsTickTimer() {
    if (state.statsTickTimer) {
      clearInterval(state.statsTickTimer);
      state.statsTickTimer = null;
    }
  }

  function startStatsTickTimer() {
    stopStatsTickTimer();
    if (!state.balanceAccordionOpen) return;
    state.statsTickTimer = setInterval(() => {
      if (isBalanceAccordionVisible()) {
        renderStatsPanelContent();
      } else {
        stopStatsTickTimer();
      }
    }, 30000);
  }

  function renderStatsPanelContent() {
    if (!statsPanel) return;
    const { byKey, totalCost24h, totalFreeReqs24h } = APP.chat.aggregateUsage24h();
    const hasOrKey = Boolean((state.apiKeys.openrouter || '').trim());
    const accBal = APP.chat.getDisplayBalance();
    const freeLimit = APP.chat.getDailyFreeQuotaLimit();
    const globalRst = APP.chat.getResetCountdownHHMM();

    // Key spend limit sub-line (only if limited key like $4)
    let keyLimitSubHtml = '';
    if (state.keyInfo.limit !== null && state.keyInfo.limitRemaining !== null) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;">Лимит ключа: $${formatUsd3(state.keyInfo.limitRemaining)} / $${formatUsd3(state.keyInfo.limit)}</div>`;
    } else if (!hasOrKey) {
      keyLimitSubHtml = '<div class="stats-balance-lbl" style="margin-top:2px;">Вставьте OpenRouter Key</div>';
    } else if (state.balanceError) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;color:#f2b8bc;">${escapeHtml(state.balanceError)}</div>`;
    }

    // 24h spend: prefer real local sum; if OpenRouter reports higher daily usage on the key, show it as subtle hint
    const dailySpendText = `$${formatUsd3(totalCost24h)}`;
    const apiDailyHint =
      typeof state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h + 0.0005
        ? `<div class="stats-balance-lbl" style="font-size:11px;">API день: $${formatUsd3(state.keyInfo.usageDaily)}</div>`
        : '';

    // Build full list of ALL models in selectors (Chat Gemini, TTS, STT)
    const chatRows = [];
    const seenChatIds = new Set();
    (state.chatModels || []).forEach((m) => {
      seenChatIds.add(m.id);
      const u = byKey[`chat:${m.id}`] || { requests: 0, tokens: 0, promptTokens: 0, cachedTokens: 0, cost: 0, isFree: Boolean(m.isFree) };
      chatRows.push({
        id: m.id,
        label: m.label,
        isFree: Boolean(m.isFree || m.id.endsWith(':free')),
        requests: u.requests,
        tokens: u.tokens,
        promptTokens: u.promptTokens || 0,
        cachedTokens: u.cachedTokens || 0,
        cost: u.cost
      });
    });
    // Include any chat model used in last 24h that isn't currently in chatModels
    Object.values(byKey).forEach((u) => {
      if (u.type === 'chat' && !seenChatIds.has(u.modelId)) {
        chatRows.push({
          id: u.modelId,
          label: u.modelLabel || u.modelId,
          isFree: u.isFree,
          requests: u.requests,
          tokens: u.tokens,
          promptTokens: u.promptTokens || 0,
          cachedTokens: u.cachedTokens || 0,
          cost: u.cost
        });
      }
    });

    // Sort active (used in 24h) models to top of Chat list, preserving selector order within each group
    chatRows.sort((a, b) => {
      const aUsed = a.requests > 0 || a.tokens > 0 || a.cost > 0 ? 1 : 0;
      const bUsed = b.requests > 0 || b.tokens > 0 || b.cost > 0 ? 1 : 0;
      return bUsed - aUsed;
    });

    const ttsRows = TTS_MODELS.map((t) => {
      const u = byKey[`tts:${t.id}`] || { requests: 0, chars: 0, cost: 0 };
      return {
        id: t.id,
        label: t.name,
        requests: u.requests,
        chars: u.chars,
        cost: u.cost
      };
    });

    const sttRows = STT_MODELS.map((s) => {
      const u = byKey[`stt:${s.id}`] || { requests: 0, seconds: 0, cost: 0 };
      return {
        id: s.id,
        label: s.name,
        requests: u.requests,
        seconds: u.seconds,
        cost: u.cost
      };
    });

    const sectionHead = (title) =>
      `<div style="font-size:11px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-meta);padding-top:4px;">${title}</div>`;

    let tableHtml = '';

    tableHtml += sectionHead('Chat · Gemini (24ч)');
    chatRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.tokens > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      let subText = '';
      let valText = '';

      if (r.isFree) {
        const mRl = state.modelRateLimits && state.modelRateLimits[r.id];
        const mLimit = mRl && typeof mRl.limit === 'number' && mRl.limit > 0 ? mRl.limit : freeLimit;
        const mUsed =
          mRl && typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit >= mRl.remaining
            ? Math.max(r.requests, mRl.limit - mRl.remaining)
            : r.requests;
        const mRst = APP.chat.getResetCountdownHHMM(mRl ? mRl.resetMs : null);
        subText = `Q ${mUsed}/${mLimit}, RST in ${mRst}`;
        valText = r.tokens > 0 ? `${formatCompactInt(r.tokens)} tok` : '0';
      } else {
        if (r.tokens > 0 && r.cachedTokens > 0 && r.promptTokens > 0) {
          const hitPct = Math.min(100, Math.round((r.cachedTokens / r.promptTokens) * 100));
          subText = `${formatCompactInt(r.tokens)} tok · кэш ${hitPct}%`;
        } else {
          subText = r.tokens > 0 ? `${formatCompactInt(r.tokens)} tok` : '0 tok';
        }
        valText = r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';
      }

      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    tableHtml += sectionHead('TTS · Озвучка (24ч)');
    ttsRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.chars > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.chars > 0 ? `${formatCompactInt(r.chars)} симв` : '0 симв';
      const valText = r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';
      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    tableHtml += sectionHead('STT · Микрофон (24ч)');
    sttRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.seconds > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.seconds > 0 ? `${formatCompactInt(r.seconds)} сек` : '0 сек';
      const valText = r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';
      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    statsPanel.innerHTML = `
      <div class="stats-card">
        <div class="stats-top-row">
          <div style="min-width:0;">
            <div class="stats-balance-lbl">Баланс OpenRouter</div>
            <div class="stats-balance-val">${accBal !== null ? `$${formatUsd3(accBal)}` : '$0.000'}</div>
            ${keyLimitSubHtml}
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;">
              <span class="stats-balance-lbl">За 24ч</span>
              <button class="mdd-refresh-btn" id="statsRefreshBtn" type="button" ${state.balanceLoading ? 'disabled' : ''}>${state.balanceLoading ? '…' : '↻'}</button>
            </div>
            <div style="font-size:15px;font-weight:500;color:var(--menu-active-text);margin-top:2px;">${dailySpendText}</div>
            ${apiDailyHint}
          </div>
        </div>

        <div class="stats-quota-box">
          <span style="color:var(--text-level);">Free (:free)</span>
          <span style="color:var(--menu-active-text);font-weight:500;">Q ${totalFreeReqs24h}/${freeLimit}, RST in ${globalRst}</span>
        </div>

        <div class="stats-table stats-table-scroll">
          ${tableHtml}
        </div>
      </div>`;

    const refreshBtn = document.getElementById('statsRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        APP.chat.fetchBalance(true);
      });
    }
  }

  /* =========================================================================
     5. LEFT DRAWER: API KEYS PERSISTENCE, SILENT SWITCH, SWIPE-SELECT, PIN
     ========================================================================= */
  let keyReloadTimer = null;
  let lastFetchedOrKey = '';

  function syncDrawerSettingsUI() {
    document.querySelectorAll('#providerSwitch .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.provider === state.provider);
    });
    if (orKeyInput && orKeyInput.value !== state.apiKeys.openrouter) {
      orKeyInput.value = state.apiKeys.openrouter || '';
    }
    if (customUrlInput && customUrlInput.value !== state.apiKeys.customUrl) {
      customUrlInput.value = state.apiKeys.customUrl || '';
    }
    if (elevenKeyInput && elevenKeyInput.value !== state.apiKeys.elevenlabs) {
      elevenKeyInput.value = state.apiKeys.elevenlabs || '';
    }
  }

  function handleOrKeyChange(immediateFetch = false) {
    const val = (orKeyInput.value || '').trim();
    state.apiKeys.openrouter = val;
    persistSettings(immediateFetch);

    clearTimeout(keyReloadTimer);
    if (val === lastFetchedOrKey) return;

    const triggerFetch = () => {
      lastFetchedOrKey = state.apiKeys.openrouter;
      APP.chat.fetchModels(false);
      APP.chat.fetchBalance(false);
      APP.tts.fetchModels();
    };

    if (immediateFetch) {
      triggerFetch();
    } else {
      keyReloadTimer = setTimeout(triggerFetch, 700);
    }
  }

  if (orKeyInput) {
    orKeyInput.addEventListener('input', () => handleOrKeyChange(false));
    orKeyInput.addEventListener('change', () => handleOrKeyChange(true));
    orKeyInput.addEventListener('blur', () => handleOrKeyChange(true));
  }

  if (customUrlInput) {
    customUrlInput.addEventListener('input', () => {
      state.apiKeys.customUrl = (customUrlInput.value || '').trim();
      persistSettings(false);
    });
    customUrlInput.addEventListener('change', () => {
      state.apiKeys.customUrl = (customUrlInput.value || '').trim();
      persistSettings(true);
    });
  }

  if (elevenKeyInput) {
    elevenKeyInput.addEventListener('input', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(false);
    });
    elevenKeyInput.addEventListener('change', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(true);
      APP.tts.fetchElevenVoices();
    });
    elevenKeyInput.addEventListener('blur', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(true);
      APP.tts.fetchElevenVoices();
    });
  }

  document.getElementById('btn-new-chat').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    closeContextMenu();
    APP.ui.setBottomPanel(null);
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    APP.tts.stop();
    APP.chat.abort(false, true);
    if (state.activeChatId && chatFeed) {
      recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
    }
    const existingEmpty = state.chats.find((c) => c.messages.length === 0);
    if (existingEmpty) {
      state.activeChatId = existingEmpty.id;
    } else {
      const fresh = createNewChatObject();
      state.chats.unshift(fresh);
      sortChatsPinnedFirst();
      state.activeChatId = fresh.id;
      persistChat(fresh);
    }
    saveNavState();
    persistSettings(true);
    APP.feed.render(false, { restoreScroll: true });
    showToast('Открыт новый чат');
  });

  function openDrawer() {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    closeContextMenu();
    APP.ui.setBottomPanel(null);
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();
    document.body.classList.add('drawer-open');
    drawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    syncDrawerSettingsUI();
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) {
      renderStatsPanelContent();
      APP.chat.fetchBalance(false);
      startStatsTickTimer();
    }
    renderChatList();
  }

  function closeDrawer() {
    stopStatsTickTimer();
    endDragSelect();
    closeContextMenu();
    state.renamingChatId = null;
    document.body.classList.remove('drawer-open');
    drawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  }

  document.getElementById('btn-menu').addEventListener('click', openDrawer);
  document.getElementById('closeDrawerBtn').addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);

  document.querySelectorAll('#providerSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      document.querySelectorAll('#providerSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.provider = btn.dataset.provider;
      persistSettings(true);
    });
  });

  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  apiAccordionBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const isOpen = apiAccordionBtn.classList.toggle('open');
    apiAccordionCollapse.classList.toggle('open', isOpen);
    apiAccordionBtn.setAttribute('aria-expanded', String(isOpen));
  });

  if (balanceAccordionBtn && balanceAccordionCollapse) {
    balanceAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = balanceAccordionBtn.classList.toggle('open');
      balanceAccordionCollapse.classList.toggle('open', isOpen);
      balanceAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.balanceAccordionOpen = isOpen;
      if (isOpen) {
        renderStatsPanelContent();
        APP.chat.fetchBalance(false);
        startStatsTickTimer();
      } else {
        stopStatsTickTimer();
      }
    });
  }

  document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const inp = document.getElementById(btn.dataset.togglePw);
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  function syncBulkToolbarUI() {
    const count = state.selectedChatIds.size;
    selCountBadge.textContent = String(count);
    selCountBadge.classList.toggle('visible', count > 0);
    bulkDeleteBtn.classList.toggle('has-selection', count > 0);
  }

  function applyChatSelection(chatId, shouldSelect) {
    if (!chatId) return;
    const already = state.selectedChatIds.has(chatId);
    if (already === shouldSelect) return;

    if (shouldSelect) state.selectedChatIds.add(chatId);
    else state.selectedChatIds.delete(chatId);

    const rowEl = chatListEl.querySelector(`.chat-item[data-chat-id="${chatId}"]`);
    if (rowEl) {
      rowEl.classList.toggle('selected', shouldSelect);
      const checkCol = rowEl.querySelector('.chat-check-col');
      if (checkCol) checkCol.setAttribute('aria-checked', String(shouldSelect));
    }
    syncBulkToolbarUI();
  }

  bulkDeleteBtn.addEventListener('click', () => {
    if (state.micState !== 'idle' || state.selectedChatIds.size === 0) return;

    closeContextMenu();
    const idsToDelete = Array.from(state.selectedChatIds);
    const removedCount = idsToDelete.length;
    const activeWasDeleted = state.selectedChatIds.has(state.activeChatId);

    state.chats = state.chats.filter((c) => !state.selectedChatIds.has(c.id));
    idsToDelete.forEach((delId) => {
      if (state.chatScrollPositions) delete state.chatScrollPositions[delId];
    });
    state.selectedChatIds.clear();
    idbDeleteMany('chats', idsToDelete);

    if (activeWasDeleted) {
      APP.tts.stop();
      APP.chat.abort(false, true);
      if (state.chats.length === 0) {
        const fresh = createNewChatObject();
        state.chats.push(fresh);
        state.activeChatId = fresh.id;
        persistChat(fresh);
      } else {
        state.activeChatId = state.chats[0].id;
      }
      saveNavState();
      persistSettings(true);
      APP.feed.render(false, { restoreScroll: true });
    } else {
      saveNavState();
    }

    renderChatList();
    showToast(`Удалено: ${pluralChats(removedCount)}`);
  });

  document.getElementById('selectAllBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    state.chats.forEach((c) => applyChatSelection(c.id, true));
  });

  document.getElementById('deselectAllBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    Array.from(state.selectedChatIds).forEach((id) => applyChatSelection(id, false));
  });

  function closeContextMenu() {
    state.contextMenuChatId = null;
    ctxMenu.classList.remove('open', 'drop-up');
    ctxBackdrop.classList.remove('visible');
    chatListEl.querySelectorAll('.chat-item.context-highlight').forEach((el) => {
      el.classList.remove('context-highlight');
    });
  }

  function renderContextMenuContent(chat) {
    const isPinned = Boolean(chat.pinned);
    ctxMenu.innerHTML = `
      <button class="ctx-item" id="ctxRenameBtn" role="menuitem">
        <span class="ctx-item-left">
          ${ICONS.editPencil}
          <span>Переименовать</span>
        </span>
      </button>
      <button class="ctx-item ${isPinned ? 'is-pinned' : ''}" id="ctxPinBtn" role="menuitemcheckbox" aria-checked="${isPinned}">
        <span class="ctx-item-left">
          ${ICONS.pushpin}
          <span>Pin</span>
        </span>
        <span class="ctx-pin-box">${ICONS.check}</span>
      </button>
    `;

    document.getElementById('ctxRenameBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const targetId = chat.id;
      closeContextMenu();
      startInlineRename(targetId);
    });

    document.getElementById('ctxPinBtn').addEventListener('click', () => {
      chat.pinned = !chat.pinned;
      sortChatsPinnedFirst();
      persistChat(chat);
      renderContextMenuContent(chat);
      renderChatList();
      const rowEl = chatListEl.querySelector(`.chat-item[data-chat-id="${chat.id}"]`);
      if (rowEl) rowEl.classList.add('context-highlight');
    });
  }

  function openContextMenu(chatId, rowEl) {
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat || !rowEl) return;

    clearWindowSelection();
    closeContextMenu();
    state.contextMenuChatId = chatId;
    rowEl.classList.add('context-highlight');
    renderContextMenuContent(chat);

    const shellRect = appShell.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    const menuW = 198;
    const menuH = 104;

    ctxMenu.style.top = 'auto';
    ctxMenu.style.bottom = 'auto';
    ctxMenu.style.left = 'auto';
    ctxMenu.style.right = 'auto';

    const spaceBelow = shellRect.bottom - rowRect.bottom - 14;
    const spaceAbove = rowRect.top - shellRect.top - 14;
    if (spaceBelow < menuH && spaceAbove > spaceBelow) {
      ctxMenu.classList.add('drop-up');
      ctxMenu.style.bottom = `${shellRect.bottom - rowRect.top + 6}px`;
    } else {
      ctxMenu.classList.remove('drop-up');
      ctxMenu.style.top = `${rowRect.bottom - shellRect.top + 6}px`;
    }

    const desiredLeft = Math.min(rowRect.left - shellRect.left + 16, shellRect.width - menuW - 12);
    ctxMenu.style.left = `${Math.max(12, desiredLeft)}px`;

    ctxBackdrop.classList.add('visible');
    ctxMenu.classList.add('open');

    if (navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
  }

  ctxBackdrop.addEventListener('click', closeContextMenu);

  function startInlineRename(chatId) {
    state.renamingChatId = chatId;
    renderChatList();
    const inp = chatListEl.querySelector('.chat-rename-input');
    if (inp) {
      // Focus synchronously within the user-gesture click stack so iOS Safari raises the keyboard
      try { inp.focus({ preventScroll: true }); } catch (_) { inp.focus(); }
      try {
        inp.setSelectionRange(0, inp.value.length);
      } catch (_) {
        try { inp.select(); } catch (_) {}
      }
    }
  }

  const dragSelect = {
    active: false,
    mode: true,
    lastChatId: null,
    usedTouch: false
  };

  function startDragSelect(chatId) {
    clearWindowSelection();
    dragSelect.active = true;
    dragSelect.mode = !state.selectedChatIds.has(chatId);
    dragSelect.lastChatId = chatId;
    applyChatSelection(chatId, dragSelect.mode);
  }

  function moveDragSelect(clientX, clientY) {
    if (!dragSelect.active) return;
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return;
    const col = el.closest('.chat-check-col');
    if (!col) return;
    const chatId = col.dataset.chatId;
    if (chatId && chatId !== dragSelect.lastChatId) {
      dragSelect.lastChatId = chatId;
      applyChatSelection(chatId, dragSelect.mode);
    }
  }

  function endDragSelect() {
    dragSelect.active = false;
    dragSelect.lastChatId = null;
  }

  window.addEventListener('pointermove', (e) => {
    if (!dragSelect.active || dragSelect.usedTouch) return;
    moveDragSelect(e.clientX, e.clientY);
  });

  window.addEventListener('pointerup', () => {
    if (dragSelect.active && !dragSelect.usedTouch) endDragSelect();
  });

  window.addEventListener('pointercancel', () => {
    if (dragSelect.active) endDragSelect();
  });

  chatListEl.addEventListener('touchmove', (e) => {
    if (!dragSelect.active) return;
    e.preventDefault();
    const t = e.touches[0];
    if (t) moveDragSelect(t.clientX, t.clientY);
  }, { passive: false });

  window.addEventListener('touchend', () => {
    if (dragSelect.active) {
      endDragSelect();
      setTimeout(() => { dragSelect.usedTouch = false; }, 350);
    }
  }, { passive: true });

  window.addEventListener('touchcancel', () => {
    if (dragSelect.active) {
      endDragSelect();
      dragSelect.usedTouch = false;
    }
  }, { passive: true });

  let drawerSwipeStartX = 0;
  let drawerSwipeStartY = 0;
  let drawerSwipeBlocked = false;

  drawer.addEventListener('touchstart', (e) => {
    drawerSwipeBlocked = Boolean(e.target.closest('.chat-check-col')) || Boolean(state.contextMenuChatId) || Boolean(state.renamingChatId);
    drawerSwipeStartX = e.touches[0].clientX;
    drawerSwipeStartY = e.touches[0].clientY;
  }, { passive: true });

  drawer.addEventListener('touchend', (e) => {
    if (drawerSwipeBlocked || dragSelect.active) return;
    const dx = drawerSwipeStartX - e.changedTouches[0].clientX;
    const dy = Math.abs(drawerSwipeStartY - e.changedTouches[0].clientY);
    if (dx > 64 && dx > dy * 1.5) closeDrawer();
  }, { passive: true });

  function renderChatList() {
    const prevListScroll = chatListEl.scrollTop;

    if (state.chats.length === 0) {
      chatListEl.innerHTML = '<div class="chat-list-empty">История чатов пуста</div>';
      syncBulkToolbarUI();
      return;
    }

    const frag = document.createDocumentFragment();

    state.chats.forEach((chat) => {
      const isActive = chat.id === state.activeChatId;
      const isSelected = state.selectedChatIds.has(chat.id);
      const isRenaming = state.renamingChatId === chat.id;

      const row = document.createElement('div');
      row.className = `chat-item${isActive ? ' active' : ''}${isSelected ? ' selected' : ''}`;
      row.dataset.chatId = chat.id;

      const mainArea = document.createElement('div');
      mainArea.className = 'chat-item-main';

      if (isRenaming) {
        const oldTitle = chat.title;
        const openedAt = Date.now();
        let settled = false;

        const renameInput = document.createElement('input');
        renameInput.type = 'text';
        renameInput.className = 'chat-rename-input';
        renameInput.value = oldTitle;
        renameInput.autocomplete = 'off';
        renameInput.setAttribute('enterkeyhint', 'done');
        renameInput.setAttribute('aria-label', 'Новое название чата');

        const commitRename = (save) => {
          if (settled) return;
          settled = true;
          if (save) {
            const trimmed = renameInput.value.trim();
            chat.title = trimmed.length > 0 ? trimmed : oldTitle;
            persistChat(chat);
          } else {
            chat.title = oldTitle;
          }
          state.renamingChatId = null;
          renderChatList();
        };

        renameInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitRename(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            commitRename(false);
          }
        });

        renameInput.addEventListener('blur', () => {
          if (Date.now() - openedAt < 120 && state.renamingChatId === chat.id && renameInput.isConnected) {
            try { renameInput.focus({ preventScroll: true }); } catch (_) { renameInput.focus(); }
            return;
          }
          commitRename(true);
        });
        renameInput.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
        renameInput.addEventListener('pointerdown', (e) => e.stopPropagation());
        renameInput.addEventListener('mousedown', (e) => e.stopPropagation());
        renameInput.addEventListener('click', (e) => e.stopPropagation());

        mainArea.appendChild(renameInput);

        const metaEl = document.createElement('div');
        metaEl.className = 'chat-item-meta';
        metaEl.textContent = `${formatChatDateLabel(chat)} · ${chat.messages.length} сообщ.`;
        mainArea.appendChild(metaEl);
      } else {
        const dateLabel = formatChatDateLabel(chat);
        mainArea.innerHTML = `
          <div class="chat-title">${escapeHtml(chat.title)}</div>
          <div class="chat-item-meta">${escapeHtml(dateLabel)} · ${chat.messages.length} сообщ.</div>
        `;

        let lpTimer = null;
        let lpStartX = 0;
        let lpStartY = 0;
        let lpTriggered = false;

        const cancelLongPress = () => {
          if (lpTimer) {
            clearTimeout(lpTimer);
            lpTimer = null;
          }
        };

        const armLongPress = (x, y) => {
          clearWindowSelection();
          cancelLongPress();
          lpTriggered = false;
          lpStartX = x;
          lpStartY = y;
          lpTimer = setTimeout(() => {
            lpTimer = null;
            lpTriggered = true;
            clearWindowSelection();
            openContextMenu(chat.id, row);
          }, 450);
        };

        mainArea.addEventListener('touchstart', (e) => {
          clearWindowSelection();
          const t = e.touches[0];
          if (t) armLongPress(t.clientX, t.clientY);
        }, { passive: true });

        mainArea.addEventListener('touchmove', (e) => {
          if (!lpTimer) return;
          const t = e.touches[0];
          if (!t) return;
          if (Math.hypot(t.clientX - lpStartX, t.clientY - lpStartY) > 10) {
            cancelLongPress();
          }
        }, { passive: true });

        mainArea.addEventListener('touchend', () => {
          cancelLongPress();
          if (lpTriggered) clearWindowSelection();
        }, { passive: true });

        mainArea.addEventListener('touchcancel', cancelLongPress, { passive: true });

        mainArea.addEventListener('pointerdown', (e) => {
          clearWindowSelection();
          if (e.pointerType === 'touch' || e.button !== 0) return;
          armLongPress(e.clientX, e.clientY);
        });

        mainArea.addEventListener('pointermove', (e) => {
          if (!lpTimer || e.pointerType === 'touch') return;
          if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 10) {
            cancelLongPress();
          }
        });

        mainArea.addEventListener('pointerup', cancelLongPress);
        mainArea.addEventListener('pointerleave', cancelLongPress);

        mainArea.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          cancelLongPress();
          clearWindowSelection();
          openContextMenu(chat.id, row);
        });

        mainArea.addEventListener('click', () => {
          if (lpTriggered) {
            lpTriggered = false;
            return;
          }
          if (state.contextMenuChatId || state.micState !== 'idle') return;
          state.editingMsgId = null;
          state.editingMsgDraft = '';
          APP.tts.stop();
          APP.chat.abort(false, true);
          if (state.activeChatId && chatFeed) {
            recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
          }
          state.activeChatId = chat.id;
          saveNavState();
          persistSettings(true);
          APP.feed.render(false, { restoreScroll: true });
          closeDrawer();
        });
      }

      row.appendChild(mainArea);

      if (chat.pinned) {
        const pinEl = document.createElement('div');
        pinEl.className = 'chat-pin-indicator';
        pinEl.setAttribute('aria-label', 'Закреплённый чат');
        pinEl.innerHTML = ICONS.pushpin;
        row.appendChild(pinEl);
      }

      const checkCol = document.createElement('div');
      checkCol.className = 'chat-check-col';
      checkCol.dataset.chatId = chat.id;
      checkCol.setAttribute('role', 'checkbox');
      checkCol.setAttribute('aria-checked', String(isSelected));
      checkCol.setAttribute('aria-label', `Выбрать чат ${chat.title}`);
      checkCol.innerHTML = `
        <div class="ios-checkbox">
          <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
        </div>
      `;

      checkCol.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragSelect.usedTouch = true;
        startDragSelect(chat.id);
      }, { passive: false });

      checkCol.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || dragSelect.usedTouch) return;
        e.preventDefault();
        e.stopPropagation();
        startDragSelect(chat.id);
      });

      row.appendChild(checkCol);
      frag.appendChild(row);
    });

    chatListEl.textContent = '';
    chatListEl.appendChild(frag);
    chatListEl.scrollTop = prevListScroll;

    syncBulkToolbarUI();
  }

  bus.on('balance:updated', () => {
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  bus.on('models:updated', () => {
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  APP.drawer = {
    open: openDrawer,
    close: closeDrawer,
    isOpen: () => Boolean(drawer && drawer.classList.contains('open')),
    renderChatList,
    syncSettings: syncDrawerSettingsUI,
    syncBalanceBtn: syncBalanceButtonUI,
    renderStats: renderStatsPanelContent,
    closeContextMenu,
    setLastFetchedOrKey: (k) => { lastFetchedOrKey = k || ''; }
  };
})(window.APP = window.APP || {});
