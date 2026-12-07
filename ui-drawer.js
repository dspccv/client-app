(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    chatFeed, balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    statsPanel, orKeyInput, customUrlInput, elevenKeyInput,
    drawer, chatListEl
  } = dom;
  const { TTS_MODELS, STT_MODELS, ICONS } = cfg;
  const {
    idbDeleteMany, persistSettings, saveNavState, recordChatScrollPosition, persistChat,
    formatUsd3, formatCompactInt, formatChatDateLabel, showToast,
    createNewChatObject, escapeHtml, pluralChats,
    sortChatsPinnedFirst, clearWindowSelection
  } = core;

  const drawerPanelScroll = document.getElementById('drawerPanelScroll');
  const closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const drawerFabCluster = document.getElementById('drawerFabCluster');
  const drawerFabPinBtn = document.getElementById('drawerFabPinBtn');
  const drawerFabColorBtn = document.getElementById('drawerFabColorBtn');
  const drawerFabRenameBtn = document.getElementById('drawerFabRenameBtn');
  const drawerFabDuplicateBtn = document.getElementById('drawerFabDuplicateBtn');
  const drawerFabDeleteBtn = document.getElementById('drawerFabDeleteBtn');
  const selectAllBtn = document.getElementById('selectAllBtn');
  const deselectAllBtn = document.getElementById('deselectAllBtn');
  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  const newChatBtn = document.getElementById('btn-new-chat');
  const menuBtn = document.getElementById('btn-menu');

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

    let keyLimitSubHtml = '';
    if (state.keyInfo.limit !== null && state.keyInfo.limitRemaining !== null) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;">Лимит ключа: $${formatUsd3(state.keyInfo.limitRemaining)} / $${formatUsd3(state.keyInfo.limit)}</div>`;
    } else if (!hasOrKey) {
      keyLimitSubHtml = '<div class="stats-balance-lbl" style="margin-top:2px;">Вставьте OpenRouter Key</div>';
    } else if (state.balanceError) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;color:#f2b8bc;">${escapeHtml(state.balanceError)}</div>`;
    }

    const dailySpendText = `$${formatUsd3(totalCost24h)}`;
    const apiDailyHint =
      typeof state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h + 0.0005
        ? `<div class="stats-balance-lbl" style="font-size:11px;">API день: $${formatUsd3(state.keyInfo.usageDaily)}</div>`
        : '';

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
     5. FULL-SCREEN MENU DRAWER: API KEYS, BILLING, SELECTION & FAB ACTIONS
     ========================================================================= */
  let keyReloadTimer = null;
  let lastFetchedOrKey = '';
  let fabActionsExpanded = false;
  let fabRecoilTimer = null;

  function triggerDrawerFabRecoil() {
    if (!closeDrawerBtn) return;
    closeDrawerBtn.classList.remove('is-launching');
    void closeDrawerBtn.offsetWidth;
    closeDrawerBtn.classList.add('is-launching');
    clearTimeout(fabRecoilTimer);
    fabRecoilTimer = setTimeout(() => {
      closeDrawerBtn.classList.remove('is-launching');
    }, 420);
  }

  function getSelectedChatsInOrder() {
    if (!state.selectedChatIds || state.selectedChatIds.size === 0) return [];
    return state.chats.filter((c) => state.selectedChatIds.has(c.id));
  }

  function syncDrawerFabMeta() {
    const selected = getSelectedChatsInOrder();
    const allPinned = selected.length > 0 && selected.every((c) => Boolean(c.pinned));
    if (drawerFabPinBtn) {
      drawerFabPinBtn.setAttribute('aria-label', allPinned ? 'Unpin selected chats' : 'Pin selected chats');
    }
  }

  function setDrawerFabExpanded(expanded, opts = {}) {
    const isDrawerOpen = Boolean(drawer && drawer.classList.contains('open'));
    const next = Boolean(expanded && isDrawerOpen && state.selectedChatIds.size > 0);
    const wasExpanded = fabActionsExpanded;
    fabActionsExpanded = next;

    if (drawerFabCluster) {
      drawerFabCluster.classList.toggle('is-expanded', next);
    }

    [drawerFabPinBtn, drawerFabColorBtn, drawerFabRenameBtn, drawerFabDuplicateBtn, drawerFabDeleteBtn].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-hidden', String(!next));
      btn.tabIndex = next ? 0 : -1;
    });

    syncDrawerFabMeta();

    if (next && !wasExpanded && !opts.silent) {
      triggerDrawerFabRecoil();
    }
  }

  function syncDrawerSettingsUI() {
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

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      APP.ui.closePopover();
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
  }

  function openDrawer() {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    APP.ui.setBottomPanel(null);
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();

    state.selectedChatIds.clear();
    state.renamingChatId = null;
    fabActionsExpanded = false;

    document.body.classList.add('drawer-open');
    if (drawer) {
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
    }
    setDrawerFabExpanded(false, { silent: true });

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
    state.selectedChatIds.clear();
    state.renamingChatId = null;
    setDrawerFabExpanded(false, { silent: true });
    document.body.classList.remove('drawer-open');
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
  }

  if (menuBtn) menuBtn.addEventListener('click', openDrawer);
  if (closeDrawerBtn) {
    closeDrawerBtn.addEventListener('click', () => {
      // First click collapses satellites while keeping selection; second click closes drawer
      if (fabActionsExpanded) {
        setDrawerFabExpanded(false);
        return;
      }
      closeDrawer();
    });
  }

  if (apiAccordionBtn && apiAccordionCollapse) {
    apiAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = apiAccordionBtn.classList.toggle('open');
      apiAccordionCollapse.classList.toggle('open', isOpen);
      apiAccordionBtn.setAttribute('aria-expanded', String(isOpen));
    });
  }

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

  function applyChatSelection(chatId, shouldSelect) {
    if (!chatId) return;
    const already = state.selectedChatIds.has(chatId);
    if (already !== shouldSelect) {
      if (shouldSelect) state.selectedChatIds.add(chatId);
      else state.selectedChatIds.delete(chatId);

      const rowEl = chatListEl.querySelector(`.chat-item[data-chat-id="${chatId}"]`);
      if (rowEl) {
        rowEl.classList.toggle('selected', shouldSelect);
        const checkCol = rowEl.querySelector('.chat-check-col');
        if (checkCol) checkCol.setAttribute('aria-checked', String(shouldSelect));
      }
    }

    setDrawerFabExpanded(state.selectedChatIds.size > 0);
  }

  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.chats.forEach((c) => applyChatSelection(c.id, true));
      setDrawerFabExpanded(state.selectedChatIds.size > 0);
    });
  }

  if (deselectAllBtn) {
    deselectAllBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      Array.from(state.selectedChatIds).forEach((id) => applyChatSelection(id, false));
      setDrawerFabExpanded(false);
    });
  }

  /* =========================================================================
     FAB SATELLITE ACTIONS (Delete | Duplicate | Rename | Pin | Color)
     ========================================================================= */
  if (drawerFabDeleteBtn) {
    drawerFabDeleteBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || state.selectedChatIds.size === 0) return;

      const idsToDelete = Array.from(state.selectedChatIds);
      const removedCount = idsToDelete.length;
      const activeWasDeleted = state.selectedChatIds.has(state.activeChatId);

      state.chats = state.chats.filter((c) => !state.selectedChatIds.has(c.id));
      idsToDelete.forEach((delId) => {
        if (state.chatScrollPositions) delete state.chatScrollPositions[delId];
      });
      state.selectedChatIds.clear();
      idbDeleteMany('chats', idsToDelete);

      setDrawerFabExpanded(false);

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
  }

  if (drawerFabRenameBtn) {
    drawerFabRenameBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedChatsInOrder();
      if (selected.length === 0 || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

      const isMulti = selected.length > 1;
      const editorOpts = isMulti
        ? {
            title: `Rename ${selected.length} chats (Name 1, 2, 3…)`,
            value: '',
            placeholder: 'Base name → Name 1, Name 2…',
            multiline: false,
            confirmSave: true
          }
        : {
            title: 'Rename Chat',
            value: selected[0].title || '',
            placeholder: 'Chat name',
            multiline: false,
            confirmSave: true
          };

      const result = await APP.modal.openTextEditor(editorOpts);
      if (typeof result !== 'string') return;

      const trimmed = result.trim();
      if (!trimmed) return;

      if (isMulti) {
        selected.forEach((chat, idx) => {
          chat.title = `${trimmed} ${idx + 1}`;
          persistChat(chat);
        });
      } else {
        selected[0].title = trimmed;
        persistChat(selected[0]);
      }

      renderChatList();
    });
  }

  if (drawerFabPinBtn) {
    drawerFabPinBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedChatsInOrder();
      if (selected.length === 0) return;

      const allPinned = selected.every((c) => Boolean(c.pinned));
      const nextPinned = !allPinned;

      selected.forEach((chat) => {
        if (Boolean(chat.pinned) !== nextPinned) {
          chat.pinned = nextPinned;
          persistChat(chat);
        }
      });

      sortChatsPinnedFirst();
      renderChatList();
    });
  }

  if (drawerFabColorBtn) {
    drawerFabColorBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedChatsInOrder();
      if (selected.length === 0 || !APP.modal || typeof APP.modal.openColorPicker !== 'function') return;

      const firstColor = String(selected[0].color || '').trim().toLowerCase();
      const allSameColor = selected.every((c) => String(c.color || '').trim().toLowerCase() === firstColor);

      const picked = await APP.modal.openColorPicker({
        title: selected.length > 1 ? `Color (${selected.length})` : 'Chat Color',
        value: allSameColor ? firstColor : undefined
      });

      if (typeof picked !== 'string') return;

      const nextColor = picked.trim() || null;
      selected.forEach((chat) => {
        chat.color = nextColor;
        persistChat(chat);
      });

      renderChatList();
    });
  }

  function buildUniqueCopyTitle(baseTitle, usedTitles) {
    const clean = String(baseTitle || 'Новый чат')
      .trim()
      .replace(/\s+\(copy(?:\s+\d+)?\)$/i, '')
      .trim() || 'Новый чат';
    let candidate = `${clean} (copy)`;
    let n = 2;
    while (usedTitles.has(candidate.toLowerCase())) {
      candidate = `${clean} (copy ${n})`;
      n += 1;
    }
    usedTitles.add(candidate.toLowerCase());
    return candidate;
  }

  function cloneChatForDuplicate(chat, usedTitles, seqIdx, targetOrder) {
    const clonedMessages = Array.isArray(chat.messages)
      ? chat.messages.map((m, idx) => {
          const copy = JSON.parse(JSON.stringify(m));
          copy.id = `${m.role === 'user' ? 'u' : 'a'}-${Date.now()}-${seqIdx}-${idx}-${Math.floor(Math.random() * 1000)}`;
          return copy;
        })
      : [];
    const copy = createNewChatObject({
      title: buildUniqueCopyTitle(chat.title, usedTitles),
      date: chat.date,
      pinned: Boolean(chat.pinned),
      folderId: chat.folderId || null,
      color: chat.color || null,
      messages: clonedMessages,
      meta: chat.meta ? JSON.parse(JSON.stringify(chat.meta)) : undefined
    });
    if (typeof targetOrder === 'number' && Number.isFinite(targetOrder)) {
      copy.order = targetOrder;
      if (targetOrder <= state.nextOrder) {
        state.nextOrder = Math.floor(targetOrder) - 1;
      }
    }
    if (chat.summary && typeof chat.summary === 'object') {
      copy.summary = JSON.parse(JSON.stringify(chat.summary));
    }
    return copy;
  }

  if (drawerFabDuplicateBtn) {
    drawerFabDuplicateBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedChatsInOrder();
      if (selected.length === 0) return;

      const usedTitles = new Set(state.chats.map((c) => String(c.title || '').trim().toLowerCase()));
      const newIds = [];
      const clones = [];

      // Insert each duplicate directly above its original (preserving pinned group & order)
      selected.forEach((orig, seqIdx) => {
        const idx = state.chats.indexOf(orig);
        if (idx === -1) return;
        const prev = idx > 0 ? state.chats[idx - 1] : null;
        const sameGroupPrev = prev && Boolean(prev.pinned) === Boolean(orig.pinned) ? prev : null;
        const origOrder = typeof orig.order === 'number' ? orig.order : 0;
        const targetOrder = sameGroupPrev
          ? ((typeof sameGroupPrev.order === 'number' ? sameGroupPrev.order : origOrder - 1) + origOrder) / 2
          : origOrder - 1;

        const copy = cloneChatForDuplicate(orig, usedTitles, seqIdx, targetOrder);
        state.chats.splice(idx, 0, copy);
        persistChat(copy);
        clones.push(copy);
        newIds.push(copy.id);
      });

      sortChatsPinnedFirst();
      state.selectedChatIds.clear();
      newIds.forEach((id) => state.selectedChatIds.add(id));

      persistSettings(true);
      fabActionsExpanded = true;
      renderChatList();
      showToast(`Duplicated: ${clones.length === 1 ? clones[0].title : pluralChats(clones.length)}`);
    });
  }

  /* =========================================================================
     SWIPE-SELECT ON RIGHT CHECKBOX COLUMN
     ========================================================================= */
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

  if (chatListEl) {
    chatListEl.addEventListener('touchmove', (e) => {
      if (!dragSelect.active) return;
      e.preventDefault();
      const t = e.touches[0];
      if (t) moveDragSelect(t.clientX, t.clientY);
    }, { passive: false });
  }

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

  function renderChatList() {
    if (!chatListEl) return;
    const prevScroll = drawerPanelScroll ? drawerPanelScroll.scrollTop : 0;

    // Prune any stale IDs from selection
    const validIds = new Set(state.chats.map((c) => c.id));
    Array.from(state.selectedChatIds).forEach((id) => {
      if (!validIds.has(id)) state.selectedChatIds.delete(id);
    });

    if (state.chats.length === 0) {
      chatListEl.innerHTML = '<div class="chat-list-empty">История чатов пуста</div>';
      setDrawerFabExpanded(false, { silent: true });
      return;
    }

    const frag = document.createDocumentFragment();
    const isColorDark = APP.modal && typeof APP.modal.isColorDark === 'function' ? APP.modal.isColorDark : null;

    state.chats.forEach((chat) => {
      const isActive = chat.id === state.activeChatId;
      const isSelected = state.selectedChatIds.has(chat.id);
      const chatColor = typeof chat.color === 'string' && chat.color.trim() ? chat.color.trim() : '';

      const row = document.createElement('div');
      row.className = `chat-item${isActive ? ' active' : ''}${isSelected ? ' selected' : ''}${chatColor ? ' has-color' : ''}${chatColor && isColorDark && isColorDark(chatColor) ? ' is-dark-color' : ''}`;
      row.dataset.chatId = chat.id;
      if (chatColor) {
        row.style.setProperty('--chat-color', chatColor);
      }

      const mainArea = document.createElement('div');
      mainArea.className = 'chat-item-main';

      const dateLabel = formatChatDateLabel(chat);
      mainArea.innerHTML = `
        <div class="chat-title">${escapeHtml(chat.title)}</div>
        <div class="chat-item-meta">${escapeHtml(dateLabel)} · ${chat.messages.length} сообщ.</div>
      `;

      mainArea.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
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
    if (drawerPanelScroll) drawerPanelScroll.scrollTop = prevScroll;

    setDrawerFabExpanded(fabActionsExpanded && state.selectedChatIds.size > 0, { silent: true });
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
    closeContextMenu: () => {},
    setLastFetchedOrKey: (k) => { lastFetchedOrKey = k || ''; }
  };
})(window.APP = window.APP || {});