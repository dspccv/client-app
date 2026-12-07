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
    idbDeleteMany, persistSettings, saveNavState, recordChatScrollPosition, persistChat, persistFolders,
    formatUsd3, formatCompactInt, formatTimestampLabel, formatChatDateLabel, showToast,
    createNewChatObject, createNewFolderObject, isDescendantFolder, getFolderDescendantIds,
    getFolderSubtreeStats, escapeHtml, pluralChats, pluralFolders,
    sortChatsPinnedFirst, sortFoldersPinnedFirst, clearWindowSelection
  } = core;

  const drawerPanelScroll = document.getElementById('drawerPanelScroll');
  const closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const drawerFabCluster = document.getElementById('drawerFabCluster');
  const drawerFabDuplicateBtn = document.getElementById('drawerFabDuplicateBtn');
  const drawerFabPinBtn = document.getElementById('drawerFabPinBtn');
  const drawerFabColorBtn = document.getElementById('drawerFabColorBtn');
  const drawerFabRenameBtn = document.getElementById('drawerFabRenameBtn');
  const drawerFabDeleteBtn = document.getElementById('drawerFabDeleteBtn');
  const drawerNewFolderBtn = document.getElementById('drawerNewFolderBtn');
  const drawerNewChatBtn = document.getElementById('drawerNewChatBtn');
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
     TREE HELPERS (UNIFIED FOLDERS + CHATS ORDERING & SELECTION)
     ========================================================================= */
  let keyReloadTimer = null;
  let lastFetchedOrKey = '';
  let fabActionsExpanded = false;
  let fabRecoilTimer = null;

  function ensureSelectionSets() {
    if (!state.selectedChatIds) state.selectedChatIds = new Set();
    if (!state.selectedFolderIds) state.selectedFolderIds = new Set();
    if (!state.expandedFolderIds) state.expandedFolderIds = new Set();
    if (!Array.isArray(state.folders)) state.folders = [];
  }

  function getTotalSelectedCount() {
    ensureSelectionSets();
    return state.selectedChatIds.size + state.selectedFolderIds.size;
  }

  function isItemSelected(type, id) {
    ensureSelectionSets();
    return type === 'folder' ? state.selectedFolderIds.has(id) : state.selectedChatIds.has(id);
  }

  function clearAllSelections() {
    ensureSelectionSets();
    state.selectedChatIds.clear();
    state.selectedFolderIds.clear();
  }

  function getSiblingsInParent(parentId) {
    const pid = parentId || null;
    const out = [];
    (state.folders || []).forEach((f) => {
      if ((f.parentId || null) === pid) {
        out.push({ type: 'folder', id: f.id, item: f, parentId: pid });
      }
    });
    (state.chats || []).forEach((c) => {
      if ((c.folderId || null) === pid) {
        out.push({ type: 'chat', id: c.id, item: c, parentId: pid });
      }
    });
    out.sort((a, b) => {
      const pa = Boolean(a.item.pinned);
      const pb = Boolean(b.item.pinned);
      if (pa !== pb) return pa ? -1 : 1;
      const oa = Number(a.item.order) || 0;
      const ob = Number(b.item.order) || 0;
      if (oa !== ob) return oa - ob;
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return 0;
    });
    return out;
  }

  function buildFlatTree(includeCollapsed = false) {
    ensureSelectionSets();
    const out = [];
    const visitedFolders = new Set();

    const walk = (parentId, depth) => {
      const siblings = getSiblingsInParent(parentId);
      for (let i = 0; i < siblings.length; i++) {
        const entry = siblings[i];
        out.push({
          type: entry.type,
          id: entry.id,
          item: entry.item,
          parentId: entry.parentId,
          depth
        });
        if (entry.type === 'folder' && !visitedFolders.has(entry.id)) {
          visitedFolders.add(entry.id);
          if (includeCollapsed || state.expandedFolderIds.has(entry.id)) {
            walk(entry.id, depth + 1);
          }
        }
      }
    };

    walk(null, 0);
    return out;
  }

  function getSelectedEntriesInOrder() {
    const flat = buildFlatTree(true);
    return flat.filter((entry) => isItemSelected(entry.type, entry.id));
  }

  function filterTopLevelEntries(entries) {
    const folderIds = new Set(entries.filter((e) => e.type === 'folder').map((e) => e.id));
    if (folderIds.size === 0) return entries.slice();
    return entries.filter((e) => {
      const parent = e.type === 'folder' ? e.item.parentId : e.item.folderId;
      let cur = parent;
      const seen = new Set();
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        if (folderIds.has(cur)) return false;
        const f = state.folders.find((x) => x.id === cur);
        cur = f ? f.parentId : null;
      }
      return true;
    });
  }

  function getMinOrderInParent(parentId) {
    const siblings = getSiblingsInParent(parentId);
    let min = 0;
    siblings.forEach((s) => {
      const ord = Number(s.item.order);
      if (Number.isFinite(ord) && ord < min) min = ord;
    });
    return min;
  }

  function reindexParentOrders(parentId) {
    const siblings = getSiblingsInParent(parentId);
    let foldersChanged = false;
    siblings.forEach((s, idx) => {
      if (s.item.order !== idx) {
        s.item.order = idx;
        if (s.type === 'chat') persistChat(s.item);
        else foldersChanged = true;
      }
    });
    if (foldersChanged) persistFolders();
  }

  function syncNextOrderFloor() {
    let minOrder = 0;
    (state.chats || []).forEach((c) => {
      const ord = Number(c && c.order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    });
    (state.folders || []).forEach((f) => {
      const ord = Number(f && f.order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    });
    state.nextOrder = Math.min(Number(state.nextOrder) || -1, minOrder - 1);
  }

  /* =========================================================================
     FAB CLUSTER STATE & ANIMATION
     ========================================================================= */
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

  function syncDrawerFabMeta() {
    const selected = getSelectedEntriesInOrder();
    const allPinned = selected.length > 0 && selected.every((e) => Boolean(e.item.pinned));
    if (drawerFabPinBtn) {
      drawerFabPinBtn.setAttribute('aria-label', allPinned ? 'Unpin selected items' : 'Pin selected items');
    }
  }

  function setDrawerFabExpanded(expanded, opts = {}) {
    const isDrawerOpen = Boolean(drawer && drawer.classList.contains('open'));
    const next = Boolean(expanded && isDrawerOpen && getTotalSelectedCount() > 0);
    const wasExpanded = fabActionsExpanded;
    fabActionsExpanded = next;

    if (drawerFabCluster) {
      drawerFabCluster.classList.toggle('is-expanded', next);
    }

    [drawerFabDuplicateBtn, drawerFabPinBtn, drawerFabColorBtn, drawerFabRenameBtn, drawerFabDeleteBtn].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-hidden', String(!next));
      btn.tabIndex = next ? 0 : -1;
    });

    syncDrawerFabMeta();

    if (next && !wasExpanded && !opts.silent) {
      triggerDrawerFabRecoil();
    }
  }

  /* =========================================================================
     API KEYS & TOP HEADER NEW CHAT
     ========================================================================= */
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
      const existingEmpty = state.chats.find((c) => c.messages.length === 0 && !c.folderId);
      if (existingEmpty) {
        state.activeChatId = existingEmpty.id;
      } else {
        const fresh = createNewChatObject({ order: getMinOrderInParent(null) - 1 });
        state.chats.unshift(fresh);
        sortChatsPinnedFirst();
        syncNextOrderFloor();
        state.activeChatId = fresh.id;
        persistChat(fresh);
      }
      saveNavState();
      persistSettings(true);
      APP.feed.render(false, { restoreScroll: true });
      showToast('Открыт новый чат');
    });
  }

  /* =========================================================================
     DRAWER OPEN / CLOSE & ACCORDIONS
     ========================================================================= */
  function openDrawer() {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    APP.ui.setBottomPanel(null);
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();

    clearAllSelections();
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
    cancelDnd();
    clearAllSelections();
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

  /* =========================================================================
     CREATE FOLDER / CREATE CHAT INSIDE DRAWER
     ========================================================================= */
  function getCreateTargetParentId() {
    ensureSelectionSets();
    if (state.selectedFolderIds.size === 1 && state.selectedChatIds.size === 0) {
      const fid = Array.from(state.selectedFolderIds)[0];
      if (state.folders.some((f) => f.id === fid)) return fid;
    }
    return null;
  }

  if (drawerNewFolderBtn) {
    drawerNewFolderBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const parentId = getCreateTargetParentId();
      const folder = createNewFolderObject({
        parentId,
        order: getMinOrderInParent(parentId) - 1
      });
      state.folders.unshift(folder);
      if (parentId) {
        state.expandedFolderIds.add(parentId);
      }
      sortFoldersPinnedFirst();
      syncNextOrderFloor();
      persistFolders();
      saveNavState();
      persistSettings(true);
      renderChatList();
      showToast(parentId ? 'Папка создана внутри каталога' : 'Создана новая папка');
    });
  }

  if (drawerNewChatBtn) {
    drawerNewChatBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const parentId = getCreateTargetParentId();
      const fresh = createNewChatObject({
        folderId: parentId,
        order: getMinOrderInParent(parentId) - 1
      });
      state.chats.unshift(fresh);
      if (parentId) {
        state.expandedFolderIds.add(parentId);
      }
      sortChatsPinnedFirst();
      syncNextOrderFloor();
      persistChat(fresh);
      saveNavState();
      persistSettings(true);
      renderChatList();
      showToast(parentId ? 'Чат создан внутри папки' : 'Создан новый чат');
    });
  }

  /* =========================================================================
     SELECTION (FOLDERS + CHATS)
     ========================================================================= */
  function applyItemSelection(type, itemId, shouldSelect) {
    if (!itemId) return;
    ensureSelectionSets();
    const targetSet = type === 'folder' ? state.selectedFolderIds : state.selectedChatIds;
    const already = targetSet.has(itemId);
    if (already !== shouldSelect) {
      if (shouldSelect) targetSet.add(itemId);
      else targetSet.delete(itemId);

      const rowEl = chatListEl.querySelector(`.chat-item[data-item-type="${type}"][data-item-id="${itemId}"]`);
      if (rowEl) {
        rowEl.classList.toggle('selected', shouldSelect);
        const checkCol = rowEl.querySelector('.chat-check-col');
        if (checkCol) checkCol.setAttribute('aria-checked', String(shouldSelect));
      }
    }

    setDrawerFabExpanded(getTotalSelectedCount() > 0);
  }

  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      ensureSelectionSets();
      state.folders.forEach((f) => applyItemSelection('folder', f.id, true));
      state.chats.forEach((c) => applyItemSelection('chat', c.id, true));
      setDrawerFabExpanded(getTotalSelectedCount() > 0);
    });
  }

  if (deselectAllBtn) {
    deselectAllBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      ensureSelectionSets();
      Array.from(state.selectedFolderIds).forEach((id) => applyItemSelection('folder', id, false));
      Array.from(state.selectedChatIds).forEach((id) => applyItemSelection('chat', id, false));
      setDrawerFabExpanded(false);
    });
  }

  /* =========================================================================
     FAB SATELLITE ACTIONS (Delete | Duplicate | Rename | Pin | Color)
     ========================================================================= */
  if (drawerFabDeleteBtn) {
    drawerFabDeleteBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle' || getTotalSelectedCount() === 0) return;

      const selectedFolders = Array.from(state.selectedFolderIds);
      const selectedChats = Array.from(state.selectedChatIds);

      const foldersToDelete = new Set();
      selectedFolders.forEach((fid) => {
        getFolderDescendantIds(fid).forEach((id) => foldersToDelete.add(id));
      });

      const chatsToDelete = new Set(selectedChats);
      state.chats.forEach((c) => {
        if (c.folderId && foldersToDelete.has(c.folderId)) {
          chatsToDelete.add(c.id);
        }
      });

      const fCount = foldersToDelete.size;
      const cCount = chatsToDelete.size;
      if (fCount === 0 && cCount === 0) return;

      let confirmTitle = 'Удалить?';
      let confirmMsg = '';
      if (fCount > 0 && cCount > 0) {
        confirmTitle = 'Удалить каталог?';
        confirmMsg = `Будет удалено: ${pluralFolders(fCount)} и ${pluralChats(cCount)} внутри. Это действие нельзя отменить.`;
      } else if (fCount > 0) {
        if (fCount === 1) {
          const onlyFolder = state.folders.find((f) => foldersToDelete.has(f.id));
          confirmTitle = 'Удалить папку?';
          confirmMsg = `Удалить папку «${onlyFolder ? onlyFolder.name : 'Новая папка'}»?`;
        } else {
          confirmTitle = 'Удалить папки?';
          confirmMsg = `Будет удалено: ${pluralFolders(fCount)}.`;
        }
      } else {
        if (cCount === 1) {
          const onlyChat = state.chats.find((c) => chatsToDelete.has(c.id));
          confirmTitle = 'Удалить чат?';
          confirmMsg = `Удалить чат «${onlyChat ? onlyChat.title : 'Новый чат'}»?`;
        } else {
          confirmTitle = 'Удалить чаты?';
          confirmMsg = `Будет удалено: ${pluralChats(cCount)}.`;
        }
      }

      if (APP.modal && typeof APP.modal.openConfirm === 'function') {
        const ok = await APP.modal.openConfirm({
          title: confirmTitle,
          message: confirmMsg,
          confirmLabel: 'Удалить',
          cancelLabel: 'Отмена',
          danger: true
        });
        if (!ok) return;
      }

      const activeWasDeleted = chatsToDelete.has(state.activeChatId);

      if (fCount > 0) {
        state.folders = state.folders.filter((f) => !foldersToDelete.has(f.id));
        foldersToDelete.forEach((fid) => state.expandedFolderIds.delete(fid));
        persistFolders();
      }

      if (cCount > 0) {
        const chatIdsArr = Array.from(chatsToDelete);
        state.chats = state.chats.filter((c) => !chatsToDelete.has(c.id));
        chatIdsArr.forEach((delId) => {
          if (state.chatScrollPositions) delete state.chatScrollPositions[delId];
        });
        idbDeleteMany('chats', chatIdsArr);
      }

      clearAllSelections();
      setDrawerFabExpanded(false);

      if (activeWasDeleted || state.chats.length === 0) {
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
      if (fCount > 0 && cCount > 0) {
        showToast(`Удалено: ${pluralFolders(fCount)}, ${pluralChats(cCount)}`);
      } else if (fCount > 0) {
        showToast(`Удалено: ${pluralFolders(fCount)}`);
      } else {
        showToast(`Удалено: ${pluralChats(cCount)}`);
      }
    });
  }

  if (drawerFabRenameBtn) {
    drawerFabRenameBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedEntriesInOrder();
      if (selected.length === 0 || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

      const isMulti = selected.length > 1;
      const single = selected[0];
      const editorOpts = isMulti
        ? {
            title: `Rename ${selected.length} items (Name 1, 2, 3…)`,
            value: '',
            placeholder: 'Base name → Name 1, Name 2…',
            multiline: false,
            confirmSave: true
          }
        : single.type === 'folder'
          ? {
              fieldType: 'folderName',
              title: 'Rename Folder',
              value: single.item.name || '',
              placeholder: 'Folder name',
              multiline: false,
              confirmSave: true
            }
          : {
              fieldType: 'chatTitle',
              title: 'Rename Chat',
              value: single.item.title || '',
              placeholder: 'Chat name',
              multiline: false,
              confirmSave: true
            };

      const result = await APP.modal.openTextEditor(editorOpts);
      if (typeof result !== 'string') return;

      const trimmed = result.trim();
      if (!trimmed) return;

      let foldersChanged = false;
      if (isMulti) {
        selected.forEach((entry, idx) => {
          const nextName = `${trimmed} ${idx + 1}`;
          if (entry.type === 'folder') {
            entry.item.name = nextName;
            entry.item.updatedAt = Date.now();
            foldersChanged = true;
          } else {
            entry.item.title = nextName;
            persistChat(entry.item);
          }
        });
      } else if (single.type === 'folder') {
        single.item.name = trimmed;
        single.item.updatedAt = Date.now();
        foldersChanged = true;
      } else {
        single.item.title = trimmed;
        persistChat(single.item);
      }

      if (foldersChanged) persistFolders();
      renderChatList();
    });
  }

  if (drawerFabPinBtn) {
    drawerFabPinBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedEntriesInOrder();
      if (selected.length === 0) return;

      const allPinned = selected.every((e) => Boolean(e.item.pinned));
      const nextPinned = !allPinned;
      let foldersChanged = false;

      selected.forEach((entry) => {
        if (Boolean(entry.item.pinned) !== nextPinned) {
          entry.item.pinned = nextPinned;
          if (entry.type === 'folder') foldersChanged = true;
          else persistChat(entry.item);
        }
      });

      if (foldersChanged) {
        sortFoldersPinnedFirst();
        persistFolders();
      }
      sortChatsPinnedFirst();
      renderChatList();
    });
  }

  if (drawerFabColorBtn) {
    drawerFabColorBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      const selected = getSelectedEntriesInOrder();
      if (selected.length === 0 || !APP.modal || typeof APP.modal.openColorPicker !== 'function') return;

      const normalizedColors = selected.map((e) => (typeof e.item.color === 'string' ? e.item.color.trim().toLowerCase() : ''));
      const allSameColor = normalizedColors.every((col) => col === normalizedColors[0]);
      const pickerOpts = {
        title: selected.length > 1 ? `Color (${selected.length})` : (selected[0].type === 'folder' ? 'Folder Color' : 'Chat Color')
      };
      if (allSameColor) {
        pickerOpts.value = selected[0].item.color || '';
      }

      const picked = await APP.modal.openColorPicker(pickerOpts);
      if (typeof picked !== 'string') return;

      const nextColor = picked.trim() || null;
      let foldersChanged = false;

      selected.forEach((entry) => {
        if ((entry.item.color || null) !== nextColor) {
          entry.item.color = nextColor;
          if (entry.type === 'folder') foldersChanged = true;
          else persistChat(entry.item);
        }
      });

      if (foldersChanged) persistFolders();
      renderChatList();
    });
  }

  function buildUniqueCopyName(baseName, usedNames, fallback) {
    const clean = String(baseName || fallback)
      .trim()
      .replace(/\s+\(copy(?:\s+\d+)?\)$/i, '')
      .trim() || fallback;
    let candidate = `${clean} (copy)`;
    let n = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${clean} (copy ${n})`;
      n += 1;
    }
    usedNames.add(candidate.toLowerCase());
    return candidate;
  }

  function cloneChatItem(chat, targetFolderId, titleOverride, targetOrder, seqIdx) {
    const clonedMessages = Array.isArray(chat.messages)
      ? chat.messages.map((m, idx) => {
          const copy = JSON.parse(JSON.stringify(m));
          copy.id = `${m.role === 'user' ? 'u' : 'a'}-${Date.now()}-${seqIdx}-${idx}-${Math.floor(Math.random() * 1000)}`;
          return copy;
        })
      : [];
    const copy = createNewChatObject({
      title: titleOverride !== undefined ? titleOverride : chat.title,
      date: chat.date,
      pinned: Boolean(chat.pinned),
      folderId: targetFolderId !== undefined ? targetFolderId : (chat.folderId || null),
      color: chat.color || null,
      order: targetOrder,
      messages: clonedMessages,
      meta: chat.meta ? JSON.parse(JSON.stringify(chat.meta)) : undefined
    });
    if (chat.summary && typeof chat.summary === 'object') {
      copy.summary = JSON.parse(JSON.stringify(chat.summary));
    }
    return copy;
  }

  function cloneFolderSubtree(origFolder, targetParentId, nameOverride, targetOrder, seqState) {
    const clonedFolder = createNewFolderObject({
      name: nameOverride !== undefined ? nameOverride : origFolder.name,
      parentId: targetParentId,
      pinned: Boolean(origFolder.pinned),
      color: origFolder.color || null,
      order: targetOrder,
      meta: origFolder.meta ? JSON.parse(JSON.stringify(origFolder.meta)) : undefined
    });
    state.folders.push(clonedFolder);

    const childFolders = state.folders.filter((f) => (f.parentId || null) === origFolder.id && f.id !== clonedFolder.id);
    childFolders.forEach((cf) => {
      cloneFolderSubtree(cf, clonedFolder.id, cf.name, cf.order, seqState);
    });

    const childChats = state.chats.filter((c) => (c.folderId || null) === origFolder.id);
    childChats.forEach((cc) => {
      const chatCopy = cloneChatItem(cc, clonedFolder.id, cc.title, cc.order, seqState.seq++);
      state.chats.push(chatCopy);
      persistChat(chatCopy);
    });

    return clonedFolder;
  }

  if (drawerFabDuplicateBtn) {
    drawerFabDuplicateBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const selected = filterTopLevelEntries(getSelectedEntriesInOrder());
      if (selected.length === 0) return;

      const usedChatTitles = new Set(state.chats.map((c) => String(c.title || '').trim().toLowerCase()));
      const usedFolderNames = new Set(state.folders.map((f) => String(f.name || '').trim().toLowerCase()));
      const touchedParents = new Set();
      const newFolderIds = [];
      const newChatIds = [];
      const seqState = { seq: 0 };

      selected.forEach((entry) => {
        const pid = entry.parentId || null;
        touchedParents.add(pid);
        const siblings = getSiblingsInParent(pid);
        const idx = siblings.findIndex((s) => s.type === entry.type && s.id === entry.id);
        const prev = idx > 0 ? siblings[idx - 1] : null;
        const sameGroupPrev = prev && Boolean(prev.item.pinned) === Boolean(entry.item.pinned) ? prev : null;
        const origOrder = Number(entry.item.order) || 0;
        const targetOrder = sameGroupPrev
          ? ((Number(sameGroupPrev.item.order) || (origOrder - 1)) + origOrder) / 2
          : origOrder - 1;

        if (entry.type === 'folder') {
          const nextName = buildUniqueCopyName(entry.item.name, usedFolderNames, 'Новая папка');
          const cloned = cloneFolderSubtree(entry.item, pid, nextName, targetOrder, seqState);
          newFolderIds.push(cloned.id);
        } else {
          const nextTitle = buildUniqueCopyName(entry.item.title, usedChatTitles, 'Новый чат');
          const cloned = cloneChatItem(entry.item, pid, nextTitle, targetOrder, seqState.seq++);
          state.chats.push(cloned);
          persistChat(cloned);
          newChatIds.push(cloned.id);
        }
      });

      touchedParents.forEach((pid) => reindexParentOrders(pid));
      sortFoldersPinnedFirst();
      sortChatsPinnedFirst();
      syncNextOrderFloor();

      if (newFolderIds.length > 0) persistFolders();

      clearAllSelections();
      newFolderIds.forEach((id) => state.selectedFolderIds.add(id));
      newChatIds.forEach((id) => state.selectedChatIds.add(id));

      persistSettings(true);
      fabActionsExpanded = true;
      renderChatList();
      const totalClones = newFolderIds.length + newChatIds.length;
      showToast(`Duplicated: ${totalClones}`);
    });
  }

  /* =========================================================================
     SWIPE-SELECT ON RIGHT CHECKBOX COLUMN
     ========================================================================= */
  const dragSelect = {
    active: false,
    mode: true,
    lastKey: null,
    usedTouch: false
  };

  function startDragSelect(type, itemId) {
    clearWindowSelection();
    dragSelect.active = true;
    dragSelect.mode = !isItemSelected(type, itemId);
    dragSelect.lastKey = `${type}:${itemId}`;
    applyItemSelection(type, itemId, dragSelect.mode);
  }

  function moveDragSelect(clientX, clientY) {
    if (!dragSelect.active) return;
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return;
    const col = el.closest('.chat-check-col');
    if (!col) return;
    const type = col.dataset.itemType;
    const itemId = col.dataset.itemId;
    const key = `${type}:${itemId}`;
    if (type && itemId && key !== dragSelect.lastKey) {
      dragSelect.lastKey = key;
      applyItemSelection(type, itemId, dragSelect.mode);
    }
  }

  function endDragSelect() {
    dragSelect.active = false;
    dragSelect.lastKey = null;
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

  /* =========================================================================
     PRESS-AND-HOLD DRAG & DROP (iOS PARTING GAP + FOLDER DROP OVERLAY)
     ========================================================================= */
  const HOLD_MS = 320;
  const MOVE_CANCEL_PX = 9;
  const AUTO_EXPAND_MS = 600;
  const ROW_GAP = 5;

  const dnd = {
    pending: false,
    active: false,
    usedTouch: false,
    pointerId: null,
    holdTimer: null,
    expandTimer: null,
    expandTargetId: null,
    scrollRaf: null,
    startX: 0,
    startY: 0,
    curX: 0,
    curY: 0,
    anchorRow: null,
    anchorType: null,
    anchorId: null,
    dragEntries: [],
    draggedFolderIds: new Set(),
    draggedChatIds: new Set(),
    ghostEl: null,
    ghostOffsetY: 26,
    ghostLeft: 0,
    slotEl: null,
    slotH: 50,
    rowsMeta: [],
    dropTarget: null,
    justDroppedAt: 0
  };

  function clearDndTimers() {
    clearTimeout(dnd.holdTimer);
    dnd.holdTimer = null;
    clearTimeout(dnd.expandTimer);
    dnd.expandTimer = null;
    dnd.expandTargetId = null;
    if (dnd.scrollRaf) {
      cancelAnimationFrame(dnd.scrollRaf);
      dnd.scrollRaf = null;
    }
  }

  function resetRowTransforms() {
    if (!chatListEl) return;
    chatListEl.querySelectorAll('.chat-item').forEach((el) => {
      el.style.removeProperty('--dnd-shift');
      el.classList.remove('is-drop-into', 'is-drag-source', 'is-hold-priming');
    });
    if (dnd.slotEl) {
      dnd.slotEl.classList.remove('visible');
    }
  }

  function cancelDnd() {
    clearDndTimers();
    if (dnd.anchorRow) {
      dnd.anchorRow.classList.remove('is-hold-priming');
    }
    if (dnd.ghostEl && dnd.ghostEl.parentNode) {
      dnd.ghostEl.parentNode.removeChild(dnd.ghostEl);
    }
    if (dnd.slotEl && dnd.slotEl.parentNode) {
      dnd.slotEl.parentNode.removeChild(dnd.slotEl);
    }
    if (drawer) drawer.classList.remove('is-dragging-items');
    resetRowTransforms();

    dnd.pending = false;
    dnd.active = false;
    dnd.pointerId = null;
    dnd.anchorRow = null;
    dnd.dragEntries = [];
    dnd.draggedFolderIds.clear();
    dnd.draggedChatIds.clear();
    dnd.ghostEl = null;
    dnd.slotEl = null;
    dnd.rowsMeta = [];
    dnd.dropTarget = null;
  }

  function captureRowsMeta() {
    if (!chatListEl) {
      dnd.rowsMeta = [];
      return;
    }
    const listRect = chatListEl.getBoundingClientRect();
    const els = Array.from(chatListEl.querySelectorAll('.chat-item'));
    dnd.rowsMeta = els
      .filter((el) => !el.classList.contains('is-drag-source'))
      .map((el) => {
        const prevShift = el.style.getPropertyValue('--dnd-shift');
        if (prevShift) el.style.setProperty('--dnd-shift', '0px');
        const r = el.getBoundingClientRect();
        if (prevShift) el.style.setProperty('--dnd-shift', prevShift);
        return {
          el,
          type: el.dataset.itemType,
          id: el.dataset.itemId,
          parentId: el.dataset.parentId || null,
          depth: Number(el.dataset.depth) || 0,
          pinned: el.dataset.pinned === '1',
          expanded: el.classList.contains('is-expanded'),
          topInList: r.top - listRect.top,
          height: r.height
        };
      });
  }

  function isRowDragged(type, id) {
    return type === 'folder' ? dnd.draggedFolderIds.has(id) : dnd.draggedChatIds.has(id);
  }

  function buildDragGhost(anchorRow, count) {
    if (!drawer || !anchorRow) return;
    const drawerRect = drawer.getBoundingClientRect();
    const rowRect = anchorRow.getBoundingClientRect();

    const ghost = document.createElement('div');
    ghost.className = `dnd-drag-ghost${count > 1 ? ' is-multi' : ''}`;
    ghost.style.width = `${Math.round(rowRect.width)}px`;

    const card = document.createElement('div');
    card.className = 'dnd-drag-ghost-card';
    const clone = anchorRow.cloneNode(true);
    clone.classList.remove('is-hold-priming', 'is-drag-source');
    card.appendChild(clone);

    if (count > 1) {
      const badge = document.createElement('div');
      badge.className = 'dnd-ghost-badge';
      badge.textContent = String(count);
      card.appendChild(badge);
    }

    ghost.appendChild(card);
    drawer.appendChild(ghost);

    dnd.ghostEl = ghost;
    dnd.ghostLeft = Math.round(rowRect.left - drawerRect.left);
    dnd.ghostOffsetY = Math.max(12, Math.min(rowRect.height - 12, dnd.curY - rowRect.top));
    positionGhost();
  }

  function positionGhost() {
    if (!dnd.ghostEl || !drawer) return;
    const drawerRect = drawer.getBoundingClientRect();
    const y = Math.round(dnd.curY - drawerRect.top - dnd.ghostOffsetY);
    dnd.ghostEl.style.transform = `translate3d(${dnd.ghostLeft}px, ${y}px, 0) scale(1.03)`;
  }

  function startActiveDrag() {
    if (!dnd.pending || !dnd.anchorRow) return;
    dnd.pending = false;
    dnd.active = true;
    clearWindowSelection();

    const anchorSelected = isItemSelected(dnd.anchorType, dnd.anchorId);
    let entries;
    if (anchorSelected && getTotalSelectedCount() > 0) {
      entries = filterTopLevelEntries(getSelectedEntriesInOrder());
    } else {
      const flat = buildFlatTree(true);
      const found = flat.find((e) => e.type === dnd.anchorType && e.id === dnd.anchorId);
      entries = found ? [found] : [];
    }

    if (entries.length === 0) {
      cancelDnd();
      return;
    }

    dnd.dragEntries = entries;
    dnd.draggedFolderIds.clear();
    dnd.draggedChatIds.clear();
    entries.forEach((e) => {
      if (e.type === 'folder') {
        getFolderDescendantIds(e.id).forEach((fid) => dnd.draggedFolderIds.add(fid));
      } else {
        dnd.draggedChatIds.add(e.id);
      }
    });
    state.chats.forEach((c) => {
      if (c.folderId && dnd.draggedFolderIds.has(c.folderId)) {
        dnd.draggedChatIds.add(c.id);
      }
    });

    dnd.slotH = entries.length > 1 ? 58 : Math.max(48, Math.round(dnd.anchorRow.getBoundingClientRect().height));
    buildDragGhost(dnd.anchorRow, entries.length);

    if (drawer) drawer.classList.add('is-dragging-items');
    if (chatListEl) {
      chatListEl.querySelectorAll('.chat-item').forEach((el) => {
        el.classList.remove('is-hold-priming');
        if (isRowDragged(el.dataset.itemType, el.dataset.itemId)) {
          el.classList.add('is-drag-source');
        }
      });

      const slot = document.createElement('div');
      slot.className = 'dnd-drop-slot';
      slot.style.height = `${dnd.slotH}px`;
      chatListEl.appendChild(slot);
      dnd.slotEl = slot;
    }

    captureRowsMeta();
    updateDropTarget();
    startDndAutoScroll();
  }

  function scheduleAutoExpandFolder(folderId) {
    if (dnd.expandTargetId === folderId) return;
    clearTimeout(dnd.expandTimer);
    dnd.expandTargetId = folderId;
    if (!folderId) return;

    dnd.expandTimer = setTimeout(() => {
      dnd.expandTimer = null;
      if (!dnd.active || dnd.expandTargetId !== folderId) return;
      if (!state.expandedFolderIds.has(folderId)) {
        state.expandedFolderIds.add(folderId);
        saveNavState();
        renderChatList();
        if (chatListEl) {
          chatListEl.querySelectorAll('.chat-item').forEach((el) => {
            if (isRowDragged(el.dataset.itemType, el.dataset.itemId)) {
              el.classList.add('is-drag-source');
            }
          });
          if (dnd.slotEl) chatListEl.appendChild(dnd.slotEl);
        }
        captureRowsMeta();
        updateDropTarget();
      }
    }, AUTO_EXPAND_MS);
  }

  function updateDropTarget() {
    if (!dnd.active || !chatListEl) return;
    const listRect = chatListEl.getBoundingClientRect();
    const relY = dnd.curY - listRect.top;
    const rows = dnd.rowsMeta;

    let target = null;

    if (rows.length === 0) {
      target = { mode: 'empty', parentId: null, pinned: false, insertIndex: 0, depth: 0, slotY: 0 };
    } else {
      // Check if pointer is inside a row
      let matched = null;
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (relY >= r.topInList - ROW_GAP && relY <= r.topInList + r.height + ROW_GAP) {
          matched = { row: r, idx: i };
          break;
        }
      }

      if (!matched) {
        if (relY < rows[0].topInList) {
          const r0 = rows[0];
          target = {
            mode: 'before',
            refRow: r0,
            insertIndex: 0,
            parentId: r0.parentId,
            pinned: r0.pinned,
            depth: r0.depth,
            slotY: Math.max(0, r0.topInList)
          };
        } else {
          const last = rows[rows.length - 1];
          target = {
            mode: 'after',
            refRow: last,
            insertIndex: rows.length,
            parentId: last.type === 'folder' && last.expanded ? last.id : last.parentId,
            pinned: last.type === 'folder' && last.expanded ? false : last.pinned,
            depth: last.type === 'folder' && last.expanded ? last.depth + 1 : last.depth,
            slotY: last.topInList + last.height + ROW_GAP
          };
        }
      } else {
        const { row, idx } = matched;
        const frac = Math.max(0, Math.min(1, (relY - row.topInList) / Math.max(1, row.height)));
        if (row.type === 'folder' && frac >= 0.25 && frac <= 0.75) {
          target = {
            mode: 'into',
            folderId: row.id,
            refRow: row
          };
        } else if (frac < 0.5) {
          target = {
            mode: 'before',
            refRow: row,
            insertIndex: idx,
            parentId: row.parentId,
            pinned: row.pinned,
            depth: row.depth,
            slotY: row.topInList
          };
        } else {
          const intoExpanded = row.type === 'folder' && row.expanded;
          const nextRow = idx + 1 < rows.length ? rows[idx + 1] : null;
          target = {
            mode: 'after',
            refRow: row,
            insertIndex: idx + 1,
            parentId: intoExpanded ? row.id : row.parentId,
            pinned: intoExpanded ? (nextRow && nextRow.parentId === row.id ? nextRow.pinned : false) : row.pinned,
            depth: intoExpanded ? row.depth + 1 : row.depth,
            slotY: row.topInList + row.height + ROW_GAP
          };
        }
      }
    }

    dnd.dropTarget = target;

    // Apply visual feedback: either folder highlight overlay OR iOS parting gap
    const shiftPx = dnd.slotH + ROW_GAP;
    if (target && target.mode === 'into') {
      rows.forEach((r) => {
        r.el.style.setProperty('--dnd-shift', '0px');
        r.el.classList.toggle('is-drop-into', r.id === target.folderId && r.type === 'folder');
      });
      if (dnd.slotEl) dnd.slotEl.classList.remove('visible');
      if (target.refRow && !target.refRow.expanded) {
        scheduleAutoExpandFolder(target.folderId);
      } else {
        scheduleAutoExpandFolder(null);
      }
    } else {
      scheduleAutoExpandFolder(null);
      rows.forEach((r, idx) => {
        r.el.classList.remove('is-drop-into');
        const shift = target && idx >= target.insertIndex ? `${shiftPx}px` : '0px';
        r.el.style.setProperty('--dnd-shift', shift);
      });
      if (dnd.slotEl && target) {
        const indentPx = Math.min(target.depth || 0, 5) * 16;
        dnd.slotEl.style.left = `${indentPx}px`;
        dnd.slotEl.style.top = `${Math.round(target.slotY)}px`;
        dnd.slotEl.classList.add('visible');
      }
    }
  }

  function startDndAutoScroll() {
    if (!drawerPanelScroll) return;
    const step = () => {
      if (!dnd.active) {
        dnd.scrollRaf = null;
        return;
      }
      const rect = drawerPanelScroll.getBoundingClientRect();
      const edge = 64;
      let delta = 0;
      if (dnd.curY < rect.top + edge) {
        delta = -Math.ceil(((rect.top + edge - dnd.curY) / edge) * 10);
      } else if (dnd.curY > rect.bottom - edge) {
        delta = Math.ceil(((dnd.curY - (rect.bottom - edge)) / edge) * 10);
      }
      if (delta !== 0) {
        drawerPanelScroll.scrollTop += delta;
        updateDropTarget();
      }
      dnd.scrollRaf = requestAnimationFrame(step);
    };
    dnd.scrollRaf = requestAnimationFrame(step);
  }

  function commitDrop() {
    const target = dnd.dropTarget;
    const entries = dnd.dragEntries.slice();
    if (!target || entries.length === 0) {
      cancelDnd();
      return;
    }

    const touchedParents = new Set();
    entries.forEach((e) => touchedParents.add(e.parentId || null));

    let foldersChanged = false;
    const targetParentId = target.mode === 'into' ? target.folderId : (target.parentId || null);

    // Guard against dropping a folder into itself or its own descendant
    const validEntries = entries.filter((e) => {
      if (e.type === 'folder' && targetParentId && isDescendantFolder(targetParentId, e.id)) {
        return false;
      }
      return true;
    });

    if (validEntries.length === 0) {
      cancelDnd();
      return;
    }

    touchedParents.add(targetParentId);

    if (target.mode === 'into') {
      const baseOrder = getMinOrderInParent(targetParentId) - validEntries.length;
      validEntries.forEach((e, i) => {
        if (e.type === 'folder') {
          e.item.parentId = targetParentId;
          e.item.pinned = false;
          e.item.order = baseOrder + i;
          foldersChanged = true;
        } else {
          e.item.folderId = targetParentId;
          e.item.pinned = false;
          e.item.order = baseOrder + i;
          persistChat(e.item);
        }
      });
      state.expandedFolderIds.add(targetParentId);
    } else {
      const targetPinned = Boolean(target.pinned);
      const draggedKeys = new Set(validEntries.map((e) => `${e.type}:${e.id}`));
      const siblings = getSiblingsInParent(targetParentId).filter((s) => !draggedKeys.has(`${s.type}:${s.id}`));

      let insertPos = siblings.length;
      if (target.refRow && target.refRow.parentId === targetParentId) {
        const refIdx = siblings.findIndex((s) => s.type === target.refRow.type && s.id === target.refRow.id);
        if (refIdx !== -1) {
          insertPos = target.mode === 'before' ? refIdx : refIdx + 1;
        }
      } else if (target.mode === 'after' && target.refRow && target.refRow.type === 'folder' && target.refRow.id === targetParentId) {
        insertPos = 0;
      }

      const movedSiblings = validEntries.map((e) => {
        if (e.type === 'folder') {
          e.item.parentId = targetParentId;
          e.item.pinned = targetPinned;
          foldersChanged = true;
        } else {
          e.item.folderId = targetParentId;
          e.item.pinned = targetPinned;
          persistChat(e.item);
        }
        return { type: e.type, id: e.id, item: e.item, parentId: targetParentId };
      });

      siblings.splice(insertPos, 0, ...movedSiblings);
      siblings.forEach((s, idx) => {
        s.item.order = idx;
        if (s.type === 'folder') foldersChanged = true;
        else persistChat(s.item);
      });
    }

    touchedParents.forEach((pid) => reindexParentOrders(pid));
    if (foldersChanged) {
      sortFoldersPinnedFirst();
      persistFolders();
    }
    sortChatsPinnedFirst();
    syncNextOrderFloor();
    saveNavState();
    persistSettings(true);

    dnd.justDroppedAt = Date.now();
    cancelDnd();
    renderChatList();
  }

  function beginHoldCandidate(row, type, id, clientX, clientY, usedTouch, pointerId) {
    if (state.micState !== 'idle' || dnd.active) return;
    cancelDnd();
    dnd.pending = true;
    dnd.usedTouch = usedTouch;
    dnd.pointerId = pointerId;
    dnd.startX = clientX;
    dnd.startY = clientY;
    dnd.curX = clientX;
    dnd.curY = clientY;
    dnd.anchorRow = row;
    dnd.anchorType = type;
    dnd.anchorId = id;
    row.classList.add('is-hold-priming');

    dnd.holdTimer = setTimeout(() => {
      dnd.holdTimer = null;
      startActiveDrag();
    }, HOLD_MS);
  }

  function handleDndMove(clientX, clientY) {
    dnd.curX = clientX;
    dnd.curY = clientY;
    if (dnd.pending) {
      if (Math.hypot(clientX - dnd.startX, clientY - dnd.startY) > MOVE_CANCEL_PX) {
        cancelDnd();
      }
      return;
    }
    if (dnd.active) {
      positionGhost();
      updateDropTarget();
    }
  }

  function handleDndEnd() {
    if (dnd.active) {
      commitDrop();
    } else if (dnd.pending) {
      cancelDnd();
    }
  }

  window.addEventListener('pointermove', (e) => {
    if (dnd.usedTouch || (!dnd.pending && !dnd.active)) return;
    handleDndMove(e.clientX, e.clientY);
  });

  window.addEventListener('pointerup', () => {
    if (dnd.usedTouch || (!dnd.pending && !dnd.active)) return;
    handleDndEnd();
  });

  window.addEventListener('pointercancel', () => {
    if (dnd.pending || dnd.active) cancelDnd();
  });

  window.addEventListener('touchmove', (e) => {
    if (!dnd.usedTouch || (!dnd.pending && !dnd.active)) return;
    const t = e.touches[0];
    if (!t) return;
    if (dnd.active) e.preventDefault();
    handleDndMove(t.clientX, t.clientY);
  }, { passive: false });

  window.addEventListener('touchend', () => {
    if (!dnd.usedTouch) return;
    if (dnd.pending || dnd.active) handleDndEnd();
    setTimeout(() => { dnd.usedTouch = false; }, 350);
  }, { passive: true });

  window.addEventListener('touchcancel', () => {
    if (dnd.pending || dnd.active) cancelDnd();
    dnd.usedTouch = false;
  }, { passive: true });

  /* =========================================================================
     RENDER FLAT TREE (FOLDERS + CHATS)
     ========================================================================= */
  function renderChatList() {
    if (!chatListEl) return;
    ensureSelectionSets();
    const prevScroll = drawerPanelScroll ? drawerPanelScroll.scrollTop : 0;

    // Prune any stale IDs from selection
    const validChatIds = new Set(state.chats.map((c) => c.id));
    Array.from(state.selectedChatIds).forEach((id) => {
      if (!validChatIds.has(id)) state.selectedChatIds.delete(id);
    });
    const validFolderIds = new Set(state.folders.map((f) => f.id));
    Array.from(state.selectedFolderIds).forEach((id) => {
      if (!validFolderIds.has(id)) state.selectedFolderIds.delete(id);
    });

    const flat = buildFlatTree(false);
    if (flat.length === 0) {
      chatListEl.innerHTML = '<div class="chat-list-empty">История чатов пуста</div>';
      setDrawerFabExpanded(false, { silent: true });
      return;
    }

    const frag = document.createDocumentFragment();
    const isColorDark = APP.modal && typeof APP.modal.isColorDark === 'function' ? APP.modal.isColorDark : null;

    flat.forEach((entry) => {
      const isFolder = entry.type === 'folder';
      const item = entry.item;
      const isActive = !isFolder && item.id === state.activeChatId;
      const isSelected = isItemSelected(entry.type, item.id);
      const isExpanded = isFolder && state.expandedFolderIds.has(item.id);

      const itemColor = typeof item.color === 'string' && item.color.trim() ? item.color.trim() : '';
      const isDarkColor = Boolean(itemColor && isColorDark && isColorDark(itemColor));

      const row = document.createElement('div');
      row.className = `chat-item${isFolder ? ' is-folder' : ''}${isExpanded ? ' is-expanded' : ''}${isActive ? ' active' : ''}${isSelected ? ' selected' : ''}${itemColor ? ' has-color' : ''}${isDarkColor ? ' is-dark-color' : ''}`;
      row.dataset.itemType = entry.type;
      row.dataset.itemId = item.id;
      if (!isFolder) row.dataset.chatId = item.id;
      row.dataset.parentId = entry.parentId || '';
      row.dataset.depth = String(entry.depth);
      row.dataset.pinned = item.pinned ? '1' : '0';
      row.style.setProperty('--tree-depth', String(entry.depth));
      if (itemColor) {
        row.style.setProperty('--chat-color', itemColor);
      }

      const mainArea = document.createElement('div');
      mainArea.className = 'chat-item-main';

      if (isFolder) {
        const stats = getFolderSubtreeStats(item.id);
        const dateLabel = formatTimestampLabel(stats.lastPostMs, 'Новая папка');
        const folderIcon = isExpanded ? ICONS.folderOpen : ICONS.folder;
        mainArea.innerHTML = `
          <div class="chat-folder-icon" aria-hidden="true">${folderIcon}</div>
          <div class="chat-item-text">
            <div class="chat-title">${escapeHtml(item.name)}</div>
            <div class="chat-item-meta">${escapeHtml(dateLabel)} · ${pluralChats(stats.chatCount)}</div>
          </div>
        `;
      } else {
        const dateLabel = formatChatDateLabel(item);
        mainArea.innerHTML = `
          <div class="chat-title">${escapeHtml(item.title)}</div>
          <div class="chat-item-meta">${escapeHtml(dateLabel)} · ${item.messages.length} сообщ.</div>
        `;
      }

      mainArea.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        beginHoldCandidate(row, entry.type, item.id, t.clientX, t.clientY, true, null);
      }, { passive: true });

      mainArea.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || dnd.usedTouch || e.button !== 0) return;
        beginHoldCandidate(row, entry.type, item.id, e.clientX, e.clientY, false, e.pointerId);
      });

      mainArea.addEventListener('click', () => {
        if (state.micState !== 'idle' || dnd.active) return;
        if (Date.now() - dnd.justDroppedAt < 280) return;

        if (isFolder) {
          if (state.expandedFolderIds.has(item.id)) state.expandedFolderIds.delete(item.id);
          else state.expandedFolderIds.add(item.id);
          saveNavState();
          renderChatList();
          return;
        }

        state.editingMsgId = null;
        state.editingMsgDraft = '';
        APP.tts.stop();
        APP.chat.abort(false, true);
        if (state.activeChatId && chatFeed) {
          recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
        }
        state.activeChatId = item.id;
        saveNavState();
        persistSettings(true);
        APP.feed.render(false, { restoreScroll: true });
        closeDrawer();
      });

      row.appendChild(mainArea);

      if (item.pinned) {
        const pinEl = document.createElement('div');
        pinEl.className = 'chat-pin-indicator';
        pinEl.setAttribute('aria-label', isFolder ? 'Закреплённая папка' : 'Закреплённый чат');
        pinEl.innerHTML = ICONS.pushpin;
        row.appendChild(pinEl);
      }

      const checkCol = document.createElement('div');
      checkCol.className = 'chat-check-col';
      checkCol.dataset.itemType = entry.type;
      checkCol.dataset.itemId = item.id;
      if (!isFolder) checkCol.dataset.chatId = item.id;
      checkCol.setAttribute('role', 'checkbox');
      checkCol.setAttribute('aria-checked', String(isSelected));
      checkCol.setAttribute('aria-label', isFolder ? `Выбрать папку ${item.name}` : `Выбрать чат ${item.title}`);
      checkCol.innerHTML = `
        <div class="ios-checkbox">
          <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
        </div>
      `;

      checkCol.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragSelect.usedTouch = true;
        startDragSelect(entry.type, item.id);
      }, { passive: false });

      checkCol.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || dragSelect.usedTouch) return;
        e.preventDefault();
        e.stopPropagation();
        startDragSelect(entry.type, item.id);
      });

      row.appendChild(checkCol);
      frag.appendChild(row);
    });

    chatListEl.textContent = '';
    chatListEl.appendChild(frag);
    if (drawerPanelScroll) drawerPanelScroll.scrollTop = prevScroll;

    setDrawerFabExpanded(fabActionsExpanded && getTotalSelectedCount() > 0, { silent: true });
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