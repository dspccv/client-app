(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    privacyAccordionBtn, privacyAccordionCollapse, privacyBtnVal, privacyPinLabel,
    privacyHistoryAccessToggle, privacyHistoryAccessVal,
    statsPanel, orKeyInput, customUrlInput, elevenKeyInput,
    drawer
  } = dom;
  const { TTS_MODELS, STT_MODELS, PIN_LOCK_MODES, ICONS } = cfg;
  const {
    persistSettings, clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    normalizePinMode, getPinDigitLength, normalizePinHash, hashPinCode, isPinLockActive, syncPinLockCacheFlag,
    formatUsd3, formatCompactInt, formatTimestampLabel, showToast, escapeHtml, clearWindowSelection
  } = core;

  const drawerPanelScroll = document.getElementById('drawerPanelScroll');
  const drawerFabCluster = document.getElementById('drawerFabCluster');
  const drawerFabDeleteMediaBtn = document.getElementById('drawerFabDeleteMediaBtn');
  const drawerFabSelectAllBtn = document.getElementById('drawerFabSelectAllBtn');
  const closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  const menuBtn = document.getElementById('btn-menu');

  const mediaAccordionBtn = document.getElementById('mediaAccordionBtn');
  const mediaAccordionCollapse = document.getElementById('mediaAccordionCollapse');
  const mediaBtnVal = document.getElementById('mediaBtnVal');
  const mediaTabMediaBtn = document.getElementById('mediaTabMediaBtn');
  const mediaTabMediaCount = document.getElementById('mediaTabMediaCount');
  const mediaTabDocsBtn = document.getElementById('mediaTabDocsBtn');
  const mediaTabDocsCount = document.getElementById('mediaTabDocsCount');
  const mediaSortLabel = document.getElementById('mediaSortLabel');
  const mediaSelBar = document.getElementById('mediaSelBar');
  const mediaSelSummary = document.getElementById('mediaSelSummary');
  const mediaSelClearBtn = document.getElementById('mediaSelClearBtn');
  const mediaMgrList = document.getElementById('mediaMgrList');

  const backupAccordionBtn = document.getElementById('backupAccordionBtn');
  const backupAccordionCollapse = document.getElementById('backupAccordionCollapse');
  const backupBtnVal = document.getElementById('backupBtnVal');
  const backupAutoToggle = document.getElementById('backupAutoToggle');
  const backupAutoVal = document.getElementById('backupAutoVal');
  const backupIntervalBtn = document.getElementById('backupIntervalBtn');
  const backupIntervalLabel = document.getElementById('backupIntervalLabel');
  const backupMaxFilesInput = document.getElementById('backupMaxFilesInput');
  const backupIncludeKeysToggle = document.getElementById('backupIncludeKeysToggle');
  const backupIncludeKeysVal = document.getElementById('backupIncludeKeysVal');
  const backupRestoreLabel = document.getElementById('backupRestoreLabel');
  const backupFileInput = document.getElementById('backupFileInput');
  const backupStatsPanel = document.getElementById('backupStatsPanel');
  const backupCreateBtn = document.getElementById('backupCreateBtn');

  let keyReloadTimer = null;
  let lastFetchedOrKey = '';

  /* =========================================================================
     MEDIA & DOCS MANAGER STATE & HELPERS
     ========================================================================= */
  let mediaActiveTab = 'media'; // 'media' | 'docs'
  let mediaSortMode = 'newest'; // 'newest' | 'oldest' | 'largest'
  const selectedMediaIds = new Set();
  let drawerFabExpanded = false;
  let drawerFabRecoilTimer = null;
  let lastMediaCatalog = { items: [], mediaBytes: 0, docsBytes: 0, totalBytes: 0, mediaCount: 0, docsCount: 0, totalCount: 0 };

  function formatStorageBytes(bytes) {
    if (APP.backup && typeof APP.backup.formatBytes === 'function') {
      return APP.backup.formatBytes(bytes);
    }
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${Math.round(b)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function getMediaTypeBadge(item) {
    if (!item) return 'FILE';
    if (item.kind === 'pdf') return 'PDF';
    const m = String(item.name || '').match(/\.([a-z0-9]{1,5})$/i);
    if (m) return m[1].toUpperCase();
    if (item.kind === 'image') return 'IMG';
    if (item.kind === 'audio') return 'AUD';
    if (item.kind === 'video') return 'VID';
    return 'TXT';
  }

  function getMediaSortLabel(mode) {
    if (mode === 'oldest') return 'Oldest';
    if (mode === 'largest') return 'Largest';
    return 'Newest';
  }

  function getFreshMediaCatalog() {
    if (APP.media && typeof APP.media.buildCatalog === 'function') {
      lastMediaCatalog = APP.media.buildCatalog();
    } else {
      lastMediaCatalog = { items: [], mediaBytes: 0, docsBytes: 0, totalBytes: 0, mediaCount: 0, docsCount: 0, totalCount: 0 };
    }
    return lastMediaCatalog;
  }

  function getVisibleMediaItems(catalog) {
    const cat = catalog || lastMediaCatalog;
    const list = (cat.items || []).filter((it) => it && it.category === mediaActiveTab);
    list.sort((a, b) => {
      if (mediaSortMode === 'oldest') {
        const diff = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
        if (diff !== 0) return diff;
        return (Number(b.size) || 0) - (Number(a.size) || 0);
      }
      if (mediaSortMode === 'largest') {
        const diff = (Number(b.size) || 0) - (Number(a.size) || 0);
        if (diff !== 0) return diff;
        return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      }
      const diff = (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      if (diff !== 0) return diff;
      return (Number(b.size) || 0) - (Number(a.size) || 0);
    });
    return list;
  }

  function triggerDrawerFabRecoil() {
    if (!closeDrawerBtn) return;
    closeDrawerBtn.classList.remove('is-launching');
    void closeDrawerBtn.offsetWidth;
    closeDrawerBtn.classList.add('is-launching');
    clearTimeout(drawerFabRecoilTimer);
    drawerFabRecoilTimer = setTimeout(() => {
      closeDrawerBtn.classList.remove('is-launching');
    }, 420);
  }

  function syncDrawerFabCluster(opts = {}) {
    const isOpen = Boolean(drawer && drawer.classList.contains('open'));
    const nextExpanded = Boolean(isOpen && state.mediaAccordionOpen && selectedMediaIds.size > 0);
    const wasExpanded = drawerFabExpanded;
    drawerFabExpanded = nextExpanded;

    if (drawerFabCluster) {
      drawerFabCluster.classList.toggle('is-expanded', nextExpanded);
    }

    [drawerFabDeleteMediaBtn, drawerFabSelectAllBtn].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-hidden', String(!nextExpanded));
      btn.tabIndex = nextExpanded ? 0 : -1;
    });

    if (drawerFabSelectAllBtn) {
      const visible = getVisibleMediaItems();
      const allSelected = visible.length > 0 && visible.every((it) => selectedMediaIds.has(it.mediaId));
      const lblEl = drawerFabSelectAllBtn.querySelector('.fab-sat-label');
      if (lblEl) lblEl.textContent = allSelected ? 'None' : 'All';
      drawerFabSelectAllBtn.setAttribute('aria-label', allSelected ? 'Clear selection' : 'Select all visible files');
    }

    if (nextExpanded && !wasExpanded && !opts.silent) {
      triggerDrawerFabRecoil();
    } else if (!nextExpanded && closeDrawerBtn) {
      clearTimeout(drawerFabRecoilTimer);
      drawerFabRecoilTimer = null;
      closeDrawerBtn.classList.remove('is-launching');
    }
  }

  function syncMediaSelectionBar() {
    const visible = getVisibleMediaItems();
    const visibleMap = new Map();
    visible.forEach((it) => visibleMap.set(it.mediaId, it));

    // Prune any selection IDs no longer in the visible tab
    Array.from(selectedMediaIds).forEach((id) => {
      if (!visibleMap.has(id)) selectedMediaIds.delete(id);
    });

    const count = selectedMediaIds.size;
    let totalBytes = 0;
    selectedMediaIds.forEach((id) => {
      const item = visibleMap.get(id);
      if (item) totalBytes += Number(item.size) || 0;
    });

    if (mediaSelBar) {
      mediaSelBar.hidden = count === 0;
    }
    if (mediaSelSummary && count > 0) {
      mediaSelSummary.textContent = `${count} selected · ${formatStorageBytes(totalBytes)}`;
    }
    syncDrawerFabCluster();
  }

  function clearMediaSelection(opts = {}) {
    if (selectedMediaIds.size === 0) {
      syncDrawerFabCluster({ silent: true });
      return;
    }
    selectedMediaIds.clear();
    if (mediaMgrList) {
      mediaMgrList.querySelectorAll('.media-mgr-card.selected').forEach((card) => {
        card.classList.remove('selected');
        const chk = card.querySelector('.media-mgr-check-col');
        if (chk) chk.setAttribute('aria-checked', 'false');
      });
    }
    if (mediaSelBar) mediaSelBar.hidden = true;
    syncDrawerFabCluster({ silent: Boolean(opts && opts.silent) });
  }

  function toggleMediaItemSelection(mediaId, cardEl, checkEl) {
    if (!mediaId) return;
    const willSelect = !selectedMediaIds.has(mediaId);
    if (willSelect) selectedMediaIds.add(mediaId);
    else selectedMediaIds.delete(mediaId);

    if (cardEl) cardEl.classList.toggle('selected', willSelect);
    if (checkEl) checkEl.setAttribute('aria-checked', String(willSelect));
    syncMediaSelectionBar();
  }

  function syncMediaHeaderUI() {
    const catalog = getFreshMediaCatalog();
    if (mediaBtnVal) {
      mediaBtnVal.textContent = formatStorageBytes(catalog.totalBytes);
    }
    if (mediaTabMediaCount) {
      mediaTabMediaCount.textContent = String(catalog.mediaCount);
    }
    if (mediaTabDocsCount) {
      mediaTabDocsCount.textContent = String(catalog.docsCount);
    }
    if (mediaTabMediaBtn) {
      const isMedia = mediaActiveTab === 'media';
      mediaTabMediaBtn.classList.toggle('is-active', isMedia);
      mediaTabMediaBtn.setAttribute('aria-selected', String(isMedia));
    }
    if (mediaTabDocsBtn) {
      const isDocs = mediaActiveTab === 'docs';
      mediaTabDocsBtn.classList.toggle('is-active', isDocs);
      mediaTabDocsBtn.setAttribute('aria-selected', String(isDocs));
    }
    if (mediaSortLabel) {
      mediaSortLabel.textContent = getMediaSortLabel(mediaSortMode);
    }
    return catalog;
  }

  function renderMediaManagerList() {
    const catalog = syncMediaHeaderUI();
    if (!mediaMgrList) return;

    const visible = getVisibleMediaItems(catalog);
    const validVisible = new Set(visible.map((it) => it.mediaId));
    Array.from(selectedMediaIds).forEach((id) => {
      if (!validVisible.has(id)) selectedMediaIds.delete(id);
    });

    if (visible.length === 0) {
      mediaMgrList.innerHTML = mediaActiveTab === 'media'
        ? '<div class="media-mgr-empty">No stored media files</div>'
        : '<div class="media-mgr-empty">No stored documents</div>';
      syncMediaSelectionBar();
      return;
    }

    const nowDate = new Date();
    const frag = document.createDocumentFragment();

    visible.forEach((item) => {
      const isSel = selectedMediaIds.has(item.mediaId);
      const card = document.createElement('div');
      card.className = `media-mgr-card${isSel ? ' selected' : ''}`;
      card.dataset.mediaId = item.mediaId;

      const main = document.createElement('div');
      main.className = 'media-mgr-card-main';

      // Context snippet from the message (or start of next assistant reply)
      const ctxEl = document.createElement('div');
      if (item.contextText) {
        ctxEl.className = `media-mgr-context${item.contextIsReply ? ' is-reply' : ''}`;
        ctxEl.textContent = item.contextIsReply ? `↳ ${item.contextText}` : item.contextText;
      } else {
        ctxEl.className = 'media-mgr-context is-empty';
        ctxEl.textContent = 'No message text';
      }
      main.appendChild(ctxEl);

      // Interactive file frame button -> loads full file on demand from IDB
      const fileBtn = document.createElement('button');
      fileBtn.type = 'button';
      fileBtn.className = 'media-mgr-file-btn';
      fileBtn.setAttribute('aria-label', `Open ${item.name}`);

      const subParts = [formatStorageBytes(item.size)];
      if (item.w > 0 && item.h > 0) {
        subParts.push(`${item.w}×${item.h}`);
      }
      const refHtml = item.refCount > 1
        ? `<span class="media-mgr-ref-pill" title="Referenced in ${item.refCount} posts">×${item.refCount}</span>`
        : '';

      fileBtn.innerHTML = `
        <span class="media-mgr-type-badge">${escapeHtml(getMediaTypeBadge(item))}</span>
        <span class="media-mgr-file-info">
          <span class="media-mgr-file-name">${escapeHtml(item.name || 'File')}</span>
          <span class="media-mgr-file-sub">${escapeHtml(subParts.join(' · '))}</span>
        </span>
        ${refHtml}
      `;
      fileBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (APP.feed && typeof APP.feed.openMediaViewer === 'function') {
          APP.feed.openMediaViewer(item);
        }
      });
      main.appendChild(fileBtn);

      // Post date & chat title
      const metaEl = document.createElement('div');
      metaEl.className = 'media-mgr-meta';
      const dateLabel = formatTimestampLabel(item.createdAt, 'Unknown date', nowDate);
      const hiddenIcoHtml = item.chatHidden && ICONS.eyeOff
        ? `<span class="media-mgr-hidden-ico" title="Hidden chat" aria-hidden="true">${ICONS.eyeOff}</span>`
        : '';
      metaEl.innerHTML = `
        <span class="media-mgr-meta-date">${escapeHtml(dateLabel)}</span>
        <span class="media-mgr-meta-sep" aria-hidden="true">·</span>
        ${hiddenIcoHtml}
        <span class="media-mgr-meta-chat">${escapeHtml(item.chatTitle || 'New Chat')}</span>
      `;
      main.appendChild(metaEl);

      // Right selection checkbox column
      const checkCol = document.createElement('div');
      checkCol.className = 'media-mgr-check-col';
      checkCol.setAttribute('role', 'checkbox');
      checkCol.setAttribute('aria-checked', String(isSel));
      checkCol.setAttribute('aria-label', `Select ${item.name || 'file'}`);
      checkCol.innerHTML = `
        <div class="ios-checkbox">
          <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
        </div>
      `;
      checkCol.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        toggleMediaItemSelection(item.mediaId, card, checkCol);
      });

      card.appendChild(main);
      card.appendChild(checkCol);
      frag.appendChild(card);
    });

    mediaMgrList.textContent = '';
    mediaMgrList.appendChild(frag);
    syncMediaSelectionBar();
  }

  function getMediaSelectPresets() {
    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    if (visible.length === 0) return [];
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const defs = [
      { id: 'older_30d', label: 'Older than 30 days', match: (it) => it.createdAt > 0 && (now - it.createdAt) >= 30 * DAY_MS },
      { id: 'older_7d', label: 'Older than 7 days', match: (it) => it.createdAt > 0 && (now - it.createdAt) >= 7 * DAY_MS },
      { id: 'larger_1m', label: 'Larger than 1 MB', match: (it) => (Number(it.size) || 0) >= 1024 * 1024 },
      { id: 'all', label: mediaActiveTab === 'media' ? 'All media' : 'All docs', match: () => true }
    ];
    return defs.map((d) => {
      let count = 0;
      let bytes = 0;
      for (let i = 0; i < visible.length; i++) {
        if (d.match(visible[i])) {
          count += 1;
          bytes += Number(visible[i].size) || 0;
        }
      }
      return { id: d.id, label: d.label, count, bytes };
    });
  }

  function applyMediaSelectPreset(presetId) {
    if (presetId === 'clear') {
      clearMediaSelection();
      return;
    }
    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    selectedMediaIds.clear();

    visible.forEach((it) => {
      let ok = false;
      if (presetId === 'older_30d') ok = it.createdAt > 0 && (now - it.createdAt) >= 30 * DAY_MS;
      else if (presetId === 'older_7d') ok = it.createdAt > 0 && (now - it.createdAt) >= 7 * DAY_MS;
      else if (presetId === 'larger_1m') ok = (Number(it.size) || 0) >= 1024 * 1024;
      else if (presetId === 'all') ok = true;
      if (ok) selectedMediaIds.add(it.mediaId);
    });

    if (mediaMgrList) {
      mediaMgrList.querySelectorAll('.media-mgr-card').forEach((card) => {
        const isSel = selectedMediaIds.has(card.dataset.mediaId);
        card.classList.toggle('selected', isSel);
        const chk = card.querySelector('.media-mgr-check-col');
        if (chk) chk.setAttribute('aria-checked', String(isSel));
      });
    }
    syncMediaSelectionBar();
  }

  function setMediaSort(nextMode) {
    if (nextMode !== 'newest' && nextMode !== 'oldest' && nextMode !== 'largest') return;
    mediaSortMode = nextMode;
    renderMediaManagerList();
  }

  async function confirmAndDeleteSelectedMedia() {
    if (state.micState !== 'idle' || selectedMediaIds.size === 0) return;
    if (!APP.media || typeof APP.media.deleteMany !== 'function') return;

    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    const visibleMap = new Map();
    visible.forEach((it) => visibleMap.set(it.mediaId, it));

    const idsToDelete = Array.from(selectedMediaIds).filter((id) => visibleMap.has(id));
    if (idsToDelete.length === 0) {
      clearMediaSelection();
      return;
    }

    let freedBytes = 0;
    idsToDelete.forEach((id) => {
      const it = visibleMap.get(id);
      if (it) freedBytes += Number(it.size) || 0;
    });

    const count = idsToDelete.length;
    const sizeText = formatStorageBytes(freedBytes);
    const title = count === 1 ? 'Delete file?' : `Delete ${count} files?`;
    const message = `Delete ${count === 1 ? 'this file' : `${count} files`} (${sizeText}) from local storage? Chat posts will stay intact with file placeholders. This cannot be undone.`;

    if (APP.modal && typeof APP.modal.openConfirm === 'function') {
      const confirmed = await APP.modal.openConfirm({
        title,
        message,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!confirmed) return;
    }

    selectedMediaIds.clear();
    await APP.media.deleteMany(idsToDelete);
    renderMediaManagerList();
    if (state.backupAccordionOpen) {
      renderBackupStatsPanel();
    }
    showToast(`Deleted ${count} ${count === 1 ? 'file' : 'files'} · ${sizeText} freed`);
  }

  /* =========================================================================
     BALANCE & STATS ACCORDION
     ========================================================================= */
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
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;">Key limit: $${formatUsd3(state.keyInfo.limitRemaining)} / $${formatUsd3(state.keyInfo.limit)}</div>`;
    } else if (!hasOrKey) {
      keyLimitSubHtml = '<div class="stats-balance-lbl" style="margin-top:2px;">Add OpenRouter Key</div>';
    } else if (state.balanceError) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;color:#f2b8bc;">${escapeHtml(state.balanceError)}</div>`;
    }

    const dailySpendText = `$${formatUsd3(totalCost24h)}`;
    const apiDailyHint =
      typeof state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h + 0.0005
        ? `<div class="stats-balance-lbl" style="font-size:11px;">API today: $${formatUsd3(state.keyInfo.usageDaily)}</div>`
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

    const ttsRows = TTS_MODELS.map((t) => {
      const u = byKey[`tts:${t.id}`] || { requests: 0, chars: 0, cost: 0 };
      return {
        id: t.id,
        label: t.name,
        isFree: Boolean(t.id.endsWith(':free') || (t.usdPer1MChars === 0 && t.id !== 'elevenlabs-byok')),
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
        isFree: Boolean(s.id.endsWith(':free')),
        requests: u.requests,
        seconds: u.seconds,
        cost: u.cost
      };
    });

    // Sort all spend lists by descending USD cost, then activity
    const sortBySpendDesc = (a, b) => {
      const diff = (Number(b.cost) || 0) - (Number(a.cost) || 0);
      if (Math.abs(diff) > 1e-9) return diff;
      const aAct = (Number(a.requests) || 0) + (Number(a.tokens) || 0) + (Number(a.chars) || 0) + (Number(a.seconds) || 0);
      const bAct = (Number(b.requests) || 0) + (Number(b.tokens) || 0) + (Number(b.chars) || 0) + (Number(b.seconds) || 0);
      if (bAct !== aAct) return bAct - aAct;
      return String(a.label || '').localeCompare(String(b.label || ''));
    };

    chatRows.sort(sortBySpendDesc);
    ttsRows.sort(sortBySpendDesc);
    sttRows.sort(sortBySpendDesc);

    // Build explicit Free Quota breakdown across all models offering a free tier
    const freeQuotaEntries = [];
    const seenFreeIds = new Set();
    const collectFreeEntry = (item, unitType) => {
      if (!item || !item.isFree || seenFreeIds.has(item.id)) return;
      seenFreeIds.add(item.id);
      const mRl = state.modelRateLimits && state.modelRateLimits[item.id];
      const limit = mRl && typeof mRl.limit === 'number' && mRl.limit > 0 ? mRl.limit : freeLimit;
      const used =
        mRl && typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit >= mRl.remaining
          ? Math.max(item.requests || 0, mRl.limit - mRl.remaining)
          : (item.requests || 0);
      const resetIn = APP.chat.getResetCountdownHHMM(mRl ? mRl.resetMs : null);
      freeQuotaEntries.push({
        id: item.id,
        label: item.label,
        unitType,
        used,
        limit,
        resetIn
      });
    };

    chatRows.forEach((r) => collectFreeEntry(r, 'chat'));
    ttsRows.forEach((r) => collectFreeEntry(r, 'tts'));
    sttRows.forEach((r) => collectFreeEntry(r, 'stt'));

    let freeQuotaHtml = '';
    if (freeQuotaEntries.length === 0) {
      freeQuotaHtml = `<div class="stats-quota-empty">No free-tier models loaded (${totalFreeReqs24h}/${freeLimit} req)</div>`;
    } else {
      freeQuotaHtml = '<div class="stats-quota-list">';
      freeQuotaEntries.forEach((fq) => {
        const cleanName = String(fq.label || fq.id).replace(/\s*\(:?free\)\s*$/i, '').trim() || fq.id;
        freeQuotaHtml += `
          <div class="stats-quota-row">
            <span class="stats-quota-model">${escapeHtml(cleanName)}</span>
            <span class="stats-quota-val">${fq.used} / ${fq.limit} req · ${escapeHtml(fq.resetIn)}</span>
          </div>`;
      });
      freeQuotaHtml += '</div>';
    }

    const sectionHead = (title) =>
      `<div style="font-size:11px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-meta);padding-top:4px;">${title}</div>`;

    let tableHtml = '';

    tableHtml += sectionHead('Chat · Gemini (24h)');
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
        subText = `${mUsed}/${mLimit} req${r.tokens > 0 ? ` · ${formatCompactInt(r.tokens)} tok` : ''}`;
        valText = '$0.000';
      } else {
        if (r.tokens > 0 && r.cachedTokens > 0 && r.promptTokens > 0) {
          const hitPct = Math.min(100, Math.round((r.cachedTokens / r.promptTokens) * 100));
          subText = `${formatCompactInt(r.tokens)} tok · ${hitPct}% cached`;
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

    tableHtml += sectionHead('TTS · Speech (24h)');
    ttsRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.chars > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.chars > 0 ? `${formatCompactInt(r.chars)} chars` : '0 chars';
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

    tableHtml += sectionHead('STT · Microphone (24h)');
    sttRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.seconds > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.seconds > 0 ? `${formatCompactInt(r.seconds)} sec` : '0 sec';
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
            <div class="stats-balance-lbl">OpenRouter Balance</div>
            <div class="stats-balance-val">${accBal !== null ? `$${formatUsd3(accBal)}` : '$0.000'}</div>
            ${keyLimitSubHtml}
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;">
              <span class="stats-balance-lbl">Last 24h</span>
              <button class="mdd-refresh-btn" id="statsRefreshBtn" type="button" ${state.balanceLoading ? 'disabled' : ''}>${state.balanceLoading ? '…' : '↻'}</button>
            </div>
            <div style="font-size:15px;font-weight:500;color:var(--menu-active-text);margin-top:2px;">${dailySpendText}</div>
            ${apiDailyHint}
          </div>
        </div>

        <div class="stats-quota-box">
          <div class="stats-quota-head">
            <span class="stats-quota-title">Free Quota (24h)</span>
            <span class="stats-quota-reset">Resets in ${escapeHtml(globalRst)}</span>
          </div>
          ${freeQuotaHtml}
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
     DATA BACKUP ACCORDION UI, STORAGE STATS & CONTROLS
     ========================================================================= */
  function formatBackupIntervalFallback(totalMinutes) {
    if (APP.backup && typeof APP.backup.formatIntervalLabel === 'function') {
      return APP.backup.formatIntervalLabel(totalMinutes);
    }
    const clamped = clampAutoBackupIntervalMin(totalMinutes);
    const d = Math.floor(clamped / 1440);
    const h = Math.floor((clamped % 1440) / 60);
    const m = clamped % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function syncBackupRestoreLabel() {
    if (!backupRestoreLabel) return;
    if (!APP.backup || typeof APP.backup.listSnapshots !== 'function') {
      backupRestoreLabel.textContent = 'Load…';
      return;
    }
    APP.backup.listSnapshots().then((snaps) => {
      if (!backupRestoreLabel) return;
      const count = Array.isArray(snaps) ? snaps.length : 0;
      backupRestoreLabel.textContent = count > 0 ? `${count} saved` : 'Load…';
    }).catch(() => {
      if (backupRestoreLabel) backupRestoreLabel.textContent = 'Load…';
    });
  }

  function renderBackupStatsPanel() {
    if (!backupStatsPanel || !APP.backup || typeof APP.backup.analyzeStorage !== 'function') return;
    const stats = APP.backup.analyzeStorage();
    const fmt = APP.backup.formatBytes;
    const capText = fmt(stats.safeCapBytes);
    const activeBytes = Number.isFinite(stats.activeBytes) ? stats.activeBytes : stats.totalBytes;
    const activeText = fmt(activeBytes);
    const pct = stats.safeCapBytes > 0
      ? Math.min(100, Math.max(activeBytes > 0 ? 2 : 0, Math.round((activeBytes / stats.safeCapBytes) * 100)))
      : 0;

    const incDocs = state.backupIncludeDocs !== false;
    const incMedia = state.backupIncludeMedia !== false;
    const incSamples = state.backupIncludeVoiceSamples !== false;
    const checkSvg = ICONS && ICONS.check
      ? ICONS.check
      : '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    let noteHtml = '';
    if (stats.overCap && stats.trimEstimate && stats.trimEstimate.trimmedTotalCount > 0) {
      const cutCount = stats.trimEstimate.trimmedTotalCount;
      const cutSize = fmt(stats.trimEstimate.trimmedBytes);
      noteHtml = `<div class="backup-stats-note is-warn">Exceeds ${escapeHtml(capText)} safe limit: ${cutCount} heaviest ${cutCount === 1 ? 'item' : 'items'} (−${escapeHtml(cutSize)}) will be skipped. Text &amp; settings stay intact.</div>`;
    } else {
      noteHtml = `<div class="backup-stats-note">Safe Safari limit is ${escapeHtml(capText)} (uncompressed). Anything above is skipped, trimming heaviest media first.</div>`;
    }

    backupStatsPanel.innerHTML = `
      <div class="backup-stats-head">
        <span class="backup-stats-title">Backup Size (raw)</span>
        <span class="backup-stats-total${stats.overCap ? ' is-over' : ''}">${escapeHtml(activeText)} / ${escapeHtml(capText)}</span>
      </div>
      <div class="backup-stats-bar-track">
        <div class="backup-stats-bar-fill${stats.overCap ? ' is-over' : ''}" style="width:${pct}%;"></div>
      </div>
      <div class="backup-stats-table">
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Text, chats &amp; settings</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.textBytes))}</span>
            <span class="backup-cat-spacer" aria-hidden="true"></span>
          </span>
        </div>
        <div class="backup-stats-row${incDocs ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Documents</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.docsBytes))}</span>
            <button class="backup-cat-check${incDocs ? ' is-checked' : ''}" type="button" data-backup-cat="docs" role="checkbox" aria-checked="${incDocs}" aria-label="Include documents">${checkSvg}</button>
          </span>
        </div>
        <div class="backup-stats-row${incMedia ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Chat media</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.mediaBytes))}</span>
            <button class="backup-cat-check${incMedia ? ' is-checked' : ''}" type="button" data-backup-cat="media" role="checkbox" aria-checked="${incMedia}" aria-label="Include chat media">${checkSvg}</button>
          </span>
        </div>
        <div class="backup-stats-row${incSamples ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Voice samples</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.voiceSamplesBytes))}</span>
            <button class="backup-cat-check${incSamples ? ' is-checked' : ''}" type="button" data-backup-cat="samples" role="checkbox" aria-checked="${incSamples}" aria-label="Include voice samples">${checkSvg}</button>
          </span>
        </div>
      </div>
      ${noteHtml}`;

    backupStatsPanel.querySelectorAll('[data-backup-cat]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        const cat = btn.dataset.backupCat;
        if (cat === 'docs') {
          state.backupIncludeDocs = !(state.backupIncludeDocs !== false);
        } else if (cat === 'media') {
          state.backupIncludeMedia = !(state.backupIncludeMedia !== false);
        } else if (cat === 'samples') {
          state.backupIncludeVoiceSamples = !(state.backupIncludeVoiceSamples !== false);
        }
        persistSettings(true);
        renderBackupStatsPanel();
      });
    });
  }

  function syncBackupUI() {
    const autoOn = Boolean(state.autoBackupEnabled);
    const intervalMin = clampAutoBackupIntervalMin(state.autoBackupIntervalMin);
    const intervalText = formatBackupIntervalFallback(intervalMin);
    const maxFiles = clampAutoBackupMaxFiles(state.autoBackupMaxFiles);
    const includeKeys = state.backupIncludeApiKeys !== false;

    if (backupBtnVal) {
      backupBtnVal.textContent = autoOn ? intervalText : 'Off';
    }
    if (backupAutoToggle) {
      backupAutoToggle.setAttribute('aria-checked', String(autoOn));
      const pill = backupAutoToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', autoOn);
    }
    if (backupAutoVal) {
      backupAutoVal.textContent = autoOn ? 'On' : 'Off';
    }
    if (backupIntervalLabel) {
      backupIntervalLabel.textContent = intervalText;
    }
    if (backupMaxFilesInput && backupMaxFilesInput !== document.activeElement) {
      backupMaxFilesInput.value = String(maxFiles);
    }
    if (backupIncludeKeysToggle) {
      backupIncludeKeysToggle.setAttribute('aria-checked', String(includeKeys));
      const pill = backupIncludeKeysToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', includeKeys);
    }
    if (backupIncludeKeysVal) {
      backupIncludeKeysVal.textContent = includeKeys ? 'On' : 'Off';
    }

    syncBackupRestoreLabel();
  }

  /* =========================================================================
     PRIVACY ACCORDION UI & PIN LOCK FLOW
     ========================================================================= */
  let pinFlowBusy = false;

  function getPinModeLabel(mode) {
    const norm = normalizePinMode(mode);
    const list = Array.isArray(PIN_LOCK_MODES) ? PIN_LOCK_MODES : [];
    const found = list.find((m) => m.id === norm);
    if (found) return found.label;
    if (norm === '4') return '4-Digit';
    if (norm === '6') return '6-Digit';
    return 'None';
  }

  function syncPrivacyUI() {
    const activeMode = isPinLockActive() ? normalizePinMode(state.pinMode) : 'none';
    const pinLabel = getPinModeLabel(activeMode);
    const historyAllowed = state.globalHistoryAccess !== false;

    if (privacyBtnVal) {
      if (historyAllowed) {
        privacyBtnVal.textContent = pinLabel;
      } else {
        privacyBtnVal.textContent = activeMode === 'none' ? 'History Off' : `${pinLabel} · History Off`;
      }
    }
    if (privacyPinLabel) {
      privacyPinLabel.textContent = pinLabel;
    }
    if (privacyHistoryAccessToggle) {
      privacyHistoryAccessToggle.setAttribute('aria-checked', String(historyAllowed));
      const pill = privacyHistoryAccessToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', historyAllowed);
    }
    if (privacyHistoryAccessVal) {
      privacyHistoryAccessVal.textContent = historyAllowed ? 'On' : 'Off';
    }
  }

  async function handlePinModeSelect(nextModeRaw) {
    if (state.micState !== 'idle' || pinFlowBusy) return;
    const nextMode = normalizePinMode(nextModeRaw);
    const hasActivePin = isPinLockActive();
    const curMode = hasActivePin ? normalizePinMode(state.pinMode) : 'none';

    if (nextMode === curMode) {
      syncPrivacyUI();
      return;
    }

    if (!APP.modal || typeof APP.modal.openPinSetup !== 'function' || typeof APP.modal.openPinUnlock !== 'function') {
      syncPrivacyUI();
      return;
    }

    pinFlowBusy = true;
    try {
      if (hasActivePin) {
        const curDigits = getPinDigitLength(curMode);
        const verified = await APP.modal.openPinUnlock({
          digits: curDigits,
          expectedHash: state.pinHash,
          allowCancel: true,
          prompt: 'Enter current PIN code'
        });
        if (!verified) {
          syncPrivacyUI();
          return;
        }
      }

      if (nextMode === 'none') {
        state.pinMode = 'none';
        state.pinHash = '';
        syncPinLockCacheFlag('none', '');
        persistSettings(true);
        syncPrivacyUI();
        showToast('PIN lock disabled');
        return;
      }

      const nextDigits = getPinDigitLength(nextMode);
      const createdPin = await APP.modal.openPinSetup({ digits: nextDigits });
      if (!createdPin) {
        syncPrivacyUI();
        return;
      }

      const nextHash = normalizePinHash(await hashPinCode(createdPin));
      if (!nextHash) {
        syncPrivacyUI();
        return;
      }

      state.pinMode = nextMode;
      state.pinHash = nextHash;
      syncPinLockCacheFlag(nextMode, nextHash);
      persistSettings(true);
      syncPrivacyUI();
      showToast(hasActivePin ? 'PIN lock updated' : 'PIN lock enabled');
    } finally {
      pinFlowBusy = false;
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
    syncPrivacyUI();
    syncMediaHeaderUI();
    syncBackupUI();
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

  function openDrawer() {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    APP.ui.setBottomPanel(null);
    if (APP.history && typeof APP.history.isOpen === 'function' && APP.history.isOpen()) {
      APP.history.close();
    }
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();
    clearMediaSelection({ silent: true });

    document.body.classList.add('drawer-open');
    if (drawer) {
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
    }

    syncDrawerSettingsUI();
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) {
      renderStatsPanelContent();
      APP.chat.fetchBalance(false);
      startStatsTickTimer();
    }
    if (state.mediaAccordionOpen) {
      renderMediaManagerList();
    }
    if (state.backupAccordionOpen) {
      renderBackupStatsPanel();
    }
    syncDrawerFabCluster({ silent: true });
    if (drawerPanelScroll) {
      void drawerPanelScroll.scrollHeight;
    }
  }

  function closeDrawer() {
    stopStatsTickTimer();
    clearMediaSelection({ silent: true });
    if (APP.ui && typeof APP.ui.closePopover === 'function') {
      APP.ui.closePopover();
    }
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    const historyStillOpen = Boolean(APP.history && typeof APP.history.isOpen === 'function' && APP.history.isOpen());
    if (!historyStillOpen) {
      document.body.classList.remove('drawer-open');
    }
  }

  if (menuBtn) menuBtn.addEventListener('click', openDrawer);
  if (closeDrawerBtn) {
    closeDrawerBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      if (selectedMediaIds.size > 0 || drawerFabExpanded) {
        clearMediaSelection();
        return;
      }
      closeDrawer();
    });
  }

  if (drawerFabDeleteMediaBtn) {
    drawerFabDeleteMediaBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmAndDeleteSelectedMedia();
    });
  }

  if (drawerFabSelectAllBtn) {
    drawerFabSelectAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      const visible = getVisibleMediaItems();
      const allSelected = visible.length > 0 && visible.every((it) => selectedMediaIds.has(it.mediaId));
      applyMediaSelectPreset(allSelected ? 'clear' : 'all');
    });
  }

  if (mediaAccordionBtn && mediaAccordionCollapse) {
    mediaAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = mediaAccordionBtn.classList.toggle('open');
      mediaAccordionCollapse.classList.toggle('open', isOpen);
      mediaAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.mediaAccordionOpen = isOpen;
      if (isOpen) {
        renderMediaManagerList();
      } else {
        clearMediaSelection();
      }
    });
  }

  [mediaTabMediaBtn, mediaTabDocsBtn].forEach((tabBtn) => {
    if (!tabBtn) return;
    tabBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const nextTab = tabBtn.dataset.mediaTab === 'docs' ? 'docs' : 'media';
      if (nextTab === mediaActiveTab) return;
      mediaActiveTab = nextTab;
      clearMediaSelection({ silent: true });
      renderMediaManagerList();
    });
  });

  if (mediaSelClearBtn) {
    mediaSelClearBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      clearMediaSelection();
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

  if (privacyAccordionBtn && privacyAccordionCollapse) {
    privacyAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = privacyAccordionBtn.classList.toggle('open');
      privacyAccordionCollapse.classList.toggle('open', isOpen);
      privacyAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.privacyAccordionOpen = isOpen;
      if (isOpen) {
        syncPrivacyUI();
      }
    });
  }

  if (privacyHistoryAccessToggle) {
    privacyHistoryAccessToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.globalHistoryAccess = !(state.globalHistoryAccess !== false);
      persistSettings(true);
      syncPrivacyUI();
    });
  }

  if (backupAccordionBtn && backupAccordionCollapse) {
    backupAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = backupAccordionBtn.classList.toggle('open');
      backupAccordionCollapse.classList.toggle('open', isOpen);
      backupAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.backupAccordionOpen = isOpen;
      if (isOpen) {
        syncBackupUI();
        renderBackupStatsPanel();
      }
    });
  }

  if (backupAutoToggle) {
    backupAutoToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.autoBackupEnabled = !Boolean(state.autoBackupEnabled);
      persistSettings(true);
      syncBackupUI();
      if (state.autoBackupEnabled && APP.backup && typeof APP.backup.maybeRunAutoBackup === 'function') {
        APP.backup.maybeRunAutoBackup();
      }
    });
  }

  if (backupIntervalBtn) {
    backupIntervalBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      if (!APP.modal || typeof APP.modal.openDurationPicker !== 'function') return;
      const pickedMin = await APP.modal.openDurationPicker({
        title: 'Backup Interval',
        value: clampAutoBackupIntervalMin(state.autoBackupIntervalMin),
        maxDays: 14,
        minMinutes: 5
      });
      if (typeof pickedMin !== 'number' || !Number.isFinite(pickedMin)) return;
      state.autoBackupIntervalMin = clampAutoBackupIntervalMin(pickedMin);
      persistSettings(true);
      syncBackupUI();
      if (state.autoBackupEnabled && APP.backup && typeof APP.backup.maybeRunAutoBackup === 'function') {
        APP.backup.maybeRunAutoBackup();
      }
    });
  }

  if (backupMaxFilesInput) {
    backupMaxFilesInput.addEventListener('input', () => {
      const digits = backupMaxFilesInput.value.replace(/[^\d]/g, '').slice(0, 2);
      if (backupMaxFilesInput.value !== digits) backupMaxFilesInput.value = digits;
      if (digits) {
        state.autoBackupMaxFiles = clampAutoBackupMaxFiles(Number(digits));
        persistSettings(false);
      }
    });

    const commitMaxFiles = () => {
      const clamped = clampAutoBackupMaxFiles(backupMaxFilesInput.value);
      state.autoBackupMaxFiles = clamped;
      backupMaxFilesInput.value = String(clamped);
      persistSettings(true);
      if (APP.backup && typeof APP.backup.pruneSnapshotsToLimit === 'function') {
        APP.backup.pruneSnapshotsToLimit(clamped);
      }
    };

    backupMaxFilesInput.addEventListener('change', commitMaxFiles);
    backupMaxFilesInput.addEventListener('blur', commitMaxFiles);
  }

  if (backupIncludeKeysToggle) {
    backupIncludeKeysToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.backupIncludeApiKeys = !(state.backupIncludeApiKeys !== false);
      persistSettings(true);
      syncBackupUI();
      if (state.backupAccordionOpen) {
        renderBackupStatsPanel();
      }
    });
  }

  if (backupFileInput) {
    backupFileInput.addEventListener('change', () => {
      const file = backupFileInput.files && backupFileInput.files[0];
      backupFileInput.value = '';
      if (!file) return;
      if (APP.backup && typeof APP.backup.restoreFromFile === 'function') {
        APP.backup.restoreFromFile(file);
      }
    });
  }

  if (backupCreateBtn) {
    backupCreateBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      if (!APP.backup || typeof APP.backup.createManualBackupFile !== 'function') return;
      if (APP.backup.isBusy && APP.backup.isBusy()) return;

      const prevLabel = backupCreateBtn.textContent;
      backupCreateBtn.disabled = true;
      backupCreateBtn.textContent = 'Creating Backup…';
      try {
        await APP.backup.createManualBackupFile();
      } finally {
        backupCreateBtn.disabled = false;
        backupCreateBtn.textContent = prevLabel;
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

  bus.on('balance:updated', () => {
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  bus.on('models:updated', () => {
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  bus.on('backups:updated', () => {
    syncBackupUI();
    if (state.backupAccordionOpen) renderBackupStatsPanel();
  });

  bus.on('media:changed', () => {
    syncMediaHeaderUI();
    if (state.mediaAccordionOpen) renderMediaManagerList();
    if (state.backupAccordionOpen) renderBackupStatsPanel();
  });

  APP.drawer = {
    open: openDrawer,
    close: closeDrawer,
    isOpen: () => Boolean(drawer && drawer.classList.contains('open')),
    syncSettings: syncDrawerSettingsUI,
    syncBalanceBtn: syncBalanceButtonUI,
    syncPrivacy: syncPrivacyUI,
    handlePinModeSelect,
    syncBackup: syncBackupUI,
    renderStats: renderStatsPanelContent,
    renderBackupStats: renderBackupStatsPanel,
    renderMediaManager: renderMediaManagerList,
    getMediaSort: () => mediaSortMode,
    setMediaSort,
    getMediaSelectPresets,
    applyMediaSelectPreset,
    hasMediaSelection: () => selectedMediaIds.size > 0,
    clearMediaSelection,
    setLastFetchedOrKey: (k) => { lastFetchedOrKey = k || ''; }
  };
})(window.APP = window.APP || {});
