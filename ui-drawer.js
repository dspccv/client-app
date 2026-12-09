(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    statsPanel, orKeyInput, customUrlInput, elevenKeyInput,
    drawer
  } = dom;
  const { TTS_MODELS, STT_MODELS } = cfg;
  const {
    persistSettings, clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    formatUsd3, formatCompactInt, escapeHtml, clearWindowSelection
  } = core;

  const drawerPanelScroll = document.getElementById('drawerPanelScroll');
  const closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  const menuBtn = document.getElementById('btn-menu');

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
    const totalText = fmt(stats.totalBytes);
    const pct = stats.safeCapBytes > 0
      ? Math.min(100, Math.max(stats.totalBytes > 0 ? 2 : 0, Math.round((stats.totalBytes / stats.safeCapBytes) * 100)))
      : 0;

    let noteHtml = '';
    if (stats.overCap && stats.trimEstimate && stats.trimEstimate.trimmedTotalCount > 0) {
      const cutCount = stats.trimEstimate.trimmedTotalCount;
      const cutSize = fmt(stats.trimEstimate.trimmedBytes);
      noteHtml = `<div class="backup-stats-note is-warn">Превышен безопасный лимит ${escapeHtml(capText)}: не войдут самые тяжёлые файлы (${cutCount} шт., −${escapeHtml(cutSize)}). Текст и настройки сохранятся целиком.</div>`;
    } else {
      noteHtml = `<div class="backup-stats-note">Безопасный лимит для Safari — ${escapeHtml(capText)} (до gzip). Всё выше лимита не сохраняется, сначала урезаются самые тяжёлые медиафайлы.</div>`;
    }

    backupStatsPanel.innerHTML = `
      <div class="backup-stats-head">
        <span class="backup-stats-title">Объём бэкапа (до gzip)</span>
        <span class="backup-stats-total${stats.overCap ? ' is-over' : ''}">${escapeHtml(totalText)} / ${escapeHtml(capText)}</span>
      </div>
      <div class="backup-stats-bar-track">
        <div class="backup-stats-bar-fill${stats.overCap ? ' is-over' : ''}" style="width:${pct}%;"></div>
      </div>
      <div class="backup-stats-table">
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Текст, чаты и настройки</span>
          <span class="backup-stats-val">${escapeHtml(fmt(stats.textBytes))}</span>
        </div>
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Документы</span>
          <span class="backup-stats-val">${escapeHtml(fmt(stats.docsBytes))}</span>
        </div>
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Медиа истории чатов</span>
          <span class="backup-stats-val">${escapeHtml(fmt(stats.mediaBytes))}</span>
        </div>
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Войс-сэмплы</span>
          <span class="backup-stats-val">${escapeHtml(fmt(stats.voiceSamplesBytes))}</span>
        </div>
      </div>
      ${noteHtml}`;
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
    if (state.backupAccordionOpen) {
      renderBackupStatsPanel();
    }
    if (drawerPanelScroll) {
      void drawerPanelScroll.scrollHeight;
    }
  }

  function closeDrawer() {
    stopStatsTickTimer();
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
  if (closeDrawerBtn) closeDrawerBtn.addEventListener('click', closeDrawer);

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
      backupCreateBtn.textContent = 'Создаю бэкап…';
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

  APP.drawer = {
    open: openDrawer,
    close: closeDrawer,
    isOpen: () => Boolean(drawer && drawer.classList.contains('open')),
    syncSettings: syncDrawerSettingsUI,
    syncBalanceBtn: syncBalanceButtonUI,
    syncBackup: syncBackupUI,
    renderStats: renderStatsPanelContent,
    renderBackupStats: renderBackupStatsPanel,
    setLastFetchedOrKey: (k) => { lastFetchedOrKey = k || ''; }
  };
})(window.APP = window.APP || {});
