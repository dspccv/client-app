(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const { chatFeed } = dom;
  const { TTS_MODELS, STT_MODELS, MORPH_MODES } = cfg;
  const {
    idbGet, idbGetStrict, idbGetAll, idbGetAllStrict, persistSettings, readNavState, saveNavState,
    recordChatScrollPosition, flushPendingPersistence, persistChat,
    syncChatArchiveFields, migrateLongChatsToArchive, trimAllChatsToTail,
    pruneUsageLog24h, normalizeResetTimestampMs,
    normalizeAiHistoryAccess, clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    normalizePinMode, getPinDigitLength, normalizePinHash, isPinLockActive, syncPinLockCacheFlag,
    normalizeColorScheme, applyColorScheme, normalizeColorSchemePresets,
    sanitizeApiKey, normalizeEndpointUrl,
    normalizeCustomProviderEntries, normalizeGlobalSelfHost, normalizeCustomStt, normalizeWebSearch,
    getPersonaEndpointConfig, findGlobalKeyForProvider,
    clampHandsFreePauseSec, clampMicSensitivity, normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton,
    normalizeUserProfile, normalizePersona, getPersonaAiHistoryAccess, ensureUniquePersonaNames, clampDspBipolar20, clampDspCompressorPercent, normalizeVoicePreset,
    ensureVoicePresetsNormalized, findVoicePresetEntry, resolveVoicePresetKey,
    createNewChatObject, sortChatsPinnedFirst, setAudioSessionType, showToast
  } = core;

  async function readStrictWithRetry(readFn, attempts = 3, delayMs = 140) {
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const value = await readFn();
        return { ok: true, value };
      } catch (err) {
        lastErr = err;
        if (i + 1 < attempts) {
          await new Promise((resolve) => setTimeout(resolve, delayMs * (i + 1)));
        }
      }
    }
    return { ok: false, value: undefined, error: lastErr };
  }

  /* =========================================================================
     ASYNC INITIALIZATION (HYDRATE INDEXEDDB -> MIGRATE MEDIA -> RENDER -> FETCH)
     ========================================================================= */
  async function hydrateFromIndexedDB() {
    state.hydrated = false;

    // 1. Load per-model capability overrides & cached Gemini models (fast boot)
    const capsOvRec = await idbGet('kv', 'modelCapsOverrides');
    if (capsOvRec && capsOvRec.value && typeof capsOvRec.value === 'object') {
      state.modelCapsOverrides = capsOvRec.value;
    }
    const cachedModelsRec = await idbGet('kv', 'cachedGeminiModels');
    if (cachedModelsRec && cachedModelsRec.value && Array.isArray(cachedModelsRec.value.models) && cachedModelsRec.value.models.length > 0) {
      const filteredCached = cachedModelsRec.value.models
        .filter((m) => !APP.chat.isBatchModelMeta(m))
        .map((m) => {
          // Re-derive baseline thinking levels so improved rules apply immediately to cached models
          const derived = APP.chat.deriveThinkingLevels({
            id: m.id,
            name: m.fullName || m.label,
            supported_parameters: m.supportsReasoning ? ['reasoning'] : ['temperature']
          });
          m.supportsReasoning = derived.supportsReasoning;
          m.thinkingLevels = derived.thinkingLevels;
          return APP.chat.applyModelCapsOverride(m);
        });
      if (filteredCached.length > 0) {
        state.chatModels = filteredCached;
      }
    }
    const cachedTtsVoicesRec = await idbGet('kv', 'cachedTtsVoices');
    if (cachedTtsVoicesRec && cachedTtsVoicesRec.value && typeof cachedTtsVoicesRec.value === 'object') {
      state.ttsVoicesByModel = cachedTtsVoicesRec.value;
    }
    const cachedTtsFormatsRec = await idbGet('kv', 'cachedTtsFormats');
    if (cachedTtsFormatsRec && cachedTtsFormatsRec.value && typeof cachedTtsFormatsRec.value === 'object') {
      state.ttsFormatsByModel = cachedTtsFormatsRec.value;
    }
    const ttsFmtOvRec = await idbGet('kv', 'ttsFormatOverrides');
    if (ttsFmtOvRec && ttsFmtOvRec.value && typeof ttsFmtOvRec.value === 'object') {
      state.ttsFormatOverrides = ttsFmtOvRec.value;
    }
    const cachedElevenRec = await idbGet('kv', 'cachedElevenVoices');
    if (cachedElevenRec && Array.isArray(cachedElevenRec.value) && cachedElevenRec.value.length > 0) {
      state.elevenByokVoices = cachedElevenRec.value;
    }

    // 2. Load settings strictly (never treat transient IndexedDB errors as empty defaults)
    const strictGet = typeof idbGetStrict === 'function' ? idbGetStrict : idbGet;
    const strictGetAll = typeof idbGetAllStrict === 'function' ? idbGetAllStrict : idbGetAll;
    const settingsRes = await readStrictWithRetry(() => strictGet('kv', 'settings'));
    const settingsReadOk = Boolean(settingsRes && settingsRes.ok);
    const settingsRec = settingsReadOk ? settingsRes.value : undefined;
    let personasNeedsIdPersist = false;

    if (settingsRec && settingsRec.value) {
      const s = settingsRec.value;
      if (s.provider === 'openrouter' || s.provider === 'direct') state.provider = s.provider;
      if (s.apiKeys) {
        state.apiKeys.openrouter = sanitizeApiKey(s.apiKeys.openrouter || '');
        state.apiKeys.customUrl = normalizeEndpointUrl(s.apiKeys.customUrl || '');
        state.apiKeys.elevenlabs = sanitizeApiKey(s.apiKeys.elevenlabs || '');
      }
      const hasSettingsCustomKeyField = Array.isArray(s.customProviderKeys);
      if (hasSettingsCustomKeyField) {
        state.customProviderKeys = normalizeCustomProviderEntries(s.customProviderKeys);
      }
      if (s.globalSelfHost && typeof s.globalSelfHost === 'object') {
        state.globalSelfHost = normalizeGlobalSelfHost(s.globalSelfHost);
      }
      if (s.customStt && typeof s.customStt === 'object') {
        state.customStt = normalizeCustomStt(s.customStt);
      }
      if (typeof normalizeWebSearch === 'function') {
        state.webSearch = normalizeWebSearch(s.webSearch);
      }
      if (typeof s.nextOrder === 'number') state.nextOrder = s.nextOrder;
      if (typeof s.flexEnabled === 'boolean') state.flexEnabled = s.flexEnabled;
      if (typeof s.thinking === 'string') state.thinking = s.thinking;
      if (typeof s.autoTts === 'boolean') state.autoTts = s.autoTts;
      state.aiHistoryAccess = normalizeAiHistoryAccess(s.aiHistoryAccess);

      if (typeof s.autoBackupEnabled === 'boolean') state.autoBackupEnabled = s.autoBackupEnabled;
      if (s.autoBackupIntervalMin !== undefined) state.autoBackupIntervalMin = clampAutoBackupIntervalMin(s.autoBackupIntervalMin);
      if (s.autoBackupMaxFiles !== undefined) state.autoBackupMaxFiles = clampAutoBackupMaxFiles(s.autoBackupMaxFiles);
      if (typeof s.backupIncludeApiKeys === 'boolean') state.backupIncludeApiKeys = s.backupIncludeApiKeys;
      if (typeof s.backupIncludeDocs === 'boolean') state.backupIncludeDocs = s.backupIncludeDocs;
      if (typeof s.backupIncludeMedia === 'boolean') state.backupIncludeMedia = s.backupIncludeMedia;
      if (typeof s.backupIncludeVoiceSamples === 'boolean') state.backupIncludeVoiceSamples = s.backupIncludeVoiceSamples;
      if (typeof s.lastAutoBackupAt === 'number' && Number.isFinite(s.lastAutoBackupAt) && s.lastAutoBackupAt >= 0) {
        state.lastAutoBackupAt = Math.floor(s.lastAutoBackupAt);
      }

      const hydratedPinMode = normalizePinMode(s.pinMode);
      const hydratedPinHash = normalizePinHash(s.pinHash);
      if ((hydratedPinMode === '4' || hydratedPinMode === '6') && hydratedPinHash) {
        state.pinMode = hydratedPinMode;
        state.pinHash = hydratedPinHash;
      } else {
        state.pinMode = 'none';
        state.pinHash = '';
      }
      state.globalHistoryAccess = s.globalHistoryAccess !== false;
      state.colorScheme = normalizeColorScheme(s.colorScheme);
      state.colorSchemePresets = normalizeColorSchemePresets(s.colorSchemePresets);
      const savedCsPresetId = typeof s.activeColorSchemePreset === 'string' ? s.activeColorSchemePreset.trim() : '';
      state.activeColorSchemePreset = (savedCsPresetId && state.colorSchemePresets.some((p) => p && p.id === savedCsPresetId))
        ? savedCsPresetId
        : 'default';
      state.devShowChatPropsBtn = Boolean(s.devShowChatPropsBtn);

      if (typeof s.ttsId === 'string' && s.ttsId.trim()) state.ttsId = s.ttsId.trim();
      if (s.sttId && STT_MODELS.some((st) => st.id === s.sttId)) state.sttId = s.sttId;
      if (s.handsFreePauseSec !== undefined) state.handsFreePauseSec = clampHandsFreePauseSec(s.handsFreePauseSec);
      if (s.micSensitivity !== undefined && typeof clampMicSensitivity === 'function') {
        state.micSensitivity = clampMicSensitivity(s.micSensitivity);
      }
      if (s.handsFreeButton !== undefined) state.handsFreeButton = normalizeHandsFreeButton(s.handsFreeButton);
      if (s.handsFreeSecondaryButton !== undefined) state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton(s.handsFreeSecondaryButton, state.handsFreeButton);
      else state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton('double_tap', state.handsFreeButton);
      state.morphId = (s.morphId && MORPH_MODES.some((m) => m.id === s.morphId)) ? s.morphId : 'off';

      if (s.voicePresets && typeof s.voicePresets === 'object') {
        const savedKeys = Object.keys(s.voicePresets).filter((k) => s.voicePresets[k] && typeof s.voicePresets[k] === 'object');
        if (savedKeys.length > 0) {
          const nextPresets = {};
          savedKeys.forEach((k) => {
            const rawVp = s.voicePresets[k];
            if (!rawVp || typeof rawVp.id !== 'string' || !rawVp.id.trim()) {
              personasNeedsIdPersist = true;
            }
            nextPresets[k] = rawVp;
          });
          state.voicePresets = nextPresets;
        }
      }
      if (typeof ensureVoicePresetsNormalized === 'function') {
        ensureVoicePresetsNormalized(state.voicePresets);
      }
      const presetKeys = Object.keys(state.voicePresets);
      const resolvedActiveVoiceKey = (s.activeVoicePreset && typeof resolveVoicePresetKey === 'function')
        ? resolveVoicePresetKey(s.activeVoicePreset, state.voicePresets)
        : (s.activeVoicePreset && state.voicePresets[s.activeVoicePreset] ? s.activeVoicePreset : '');
      if (resolvedActiveVoiceKey && state.voicePresets[resolvedActiveVoiceKey]) {
        state.activeVoicePreset = resolvedActiveVoiceKey;
      } else if (presetKeys.length > 0) {
        state.activeVoicePreset = presetKeys[0];
      }
      const activeVp = state.voicePresets[state.activeVoicePreset];
      if (s.voiceDraft && typeof s.voiceDraft === 'object') {
        const seededDraft = (activeVp && activeVp.id)
          ? Object.assign({}, s.voiceDraft, { id: activeVp.id })
          : s.voiceDraft;
        state.voiceDraft = normalizeVoicePreset(seededDraft, activeVp);
        if (activeVp && typeof activeVp.speed === 'number') {
          state.voiceDraft.speed = activeVp.speed;
        }
        if (typeof state.voiceDraft.ttsId === 'string' && state.voiceDraft.ttsId.trim()) {
          state.ttsId = state.voiceDraft.ttsId.trim();
        }
        if (state.voiceDraft.morphId && MORPH_MODES.some((m) => m.id === state.voiceDraft.morphId)) {
          state.morphId = state.voiceDraft.morphId;
        } else {
          state.voiceDraft.morphId = state.morphId || 'off';
        }
      } else if (activeVp) {
        state.voiceDraft = normalizeVoicePreset(activeVp, activeVp);
        if (state.voiceDraft.morphId && MORPH_MODES.some((m) => m.id === state.voiceDraft.morphId)) {
          state.morphId = state.voiceDraft.morphId;
        } else {
          state.voiceDraft.morphId = state.morphId || 'off';
        }
        if (typeof s.dspFilter === 'boolean' && activeVp.dspFilter === undefined) {
          state.voiceDraft.dspFilter = s.dspFilter;
        }
        if (typeof s.dspReverb === 'number' && activeVp.dspReverb === undefined) {
          state.voiceDraft.dspReverb = clampDspBipolar20(s.dspReverb);
        }
        if (typeof s.dspEcho === 'number' && activeVp.dspEcho === undefined) {
          state.voiceDraft.dspEcho = clampDspBipolar20(s.dspEcho);
        }
        if (typeof s.dspCompressor === 'number' && activeVp.dspCompressor === undefined) {
          state.voiceDraft.dspCompressor = clampDspCompressorPercent(s.dspCompressor);
        }
      }

      if (s.userProfile && typeof s.userProfile === 'object') {
        state.userProfile = normalizeUserProfile(s.userProfile);
      }

      // Migrate & hydrate dynamic personas (strip legacy ttsTags, inherit legacy aiHistoryAccess, validate linkedVoice, preserve stable IDs)
      const legacyHistoryAccess = normalizeAiHistoryAccess(s.aiHistoryAccess);
      const sanitizeLinkedVoice = (v) => {
        if (!v || !state.voicePresets) return '';
        const found = typeof findVoicePresetEntry === 'function'
          ? findVoicePresetEntry(v, state.voicePresets)
          : (state.voicePresets[v] ? { key: v, id: (state.voicePresets[v].id || v) } : null);
        if (!found) return '';
        if (found.id !== v) personasNeedsIdPersist = true;
        return found.id;
      };
      if (Array.isArray(s.personas) && s.personas.length > 0) {
        state.personas = s.personas.map((p, idx) => {
          const hasId = Boolean(p && typeof p.id === 'string' && p.id.trim());
          const seeded = hasId ? p : Object.assign({}, p || {}, { id: `p-slot-${idx + 1}` });
          if (!hasId) personasNeedsIdPersist = true;
          const norm = normalizePersona(seeded, legacyHistoryAccess);
          norm.linkedVoice = sanitizeLinkedVoice(norm.linkedVoice);
          return norm;
        });
      } else {
        state.personas = state.personas.map((p, idx) => {
          const seeded = (p && p.id) ? p : Object.assign({}, p || {}, { id: `p-slot-${idx + 1}` });
          const norm = normalizePersona(seeded, legacyHistoryAccess);
          norm.linkedVoice = sanitizeLinkedVoice(norm.linkedVoice);
          return norm;
        });
      }
      if (typeof ensureUniquePersonaNames === 'function' && ensureUniquePersonaNames(state.personas)) {
        personasNeedsIdPersist = true;
      }
      if (typeof s.activePersonaIndex === 'number' && Number.isFinite(s.activePersonaIndex)) {
        state.activePersonaIndex = Math.max(0, Math.min(state.personas.length - 1, Math.floor(s.activePersonaIndex)));
      } else {
        state.activePersonaIndex = 0;
      }
      const activePer = state.personas[state.activePersonaIndex] || state.personas[0];
      if (s.personaDraft && typeof s.personaDraft === 'object') {
        const draftSeed = (s.personaDraft.id && typeof s.personaDraft.id === 'string' && s.personaDraft.id.trim())
          ? s.personaDraft
          : Object.assign({}, s.personaDraft, { id: activePer ? activePer.id : 'p-slot-1' });
        const normDraft = normalizePersona(
          draftSeed,
          activePer ? activePer.aiHistoryAccess : legacyHistoryAccess,
          activePer ? activePer.aiPersonaAccess : 'read'
        );
        if (activePer && activePer.name && normDraft.id === activePer.id) {
          normDraft.name = activePer.name;
        }
        normDraft.linkedVoice = sanitizeLinkedVoice(normDraft.linkedVoice);
        state.personaDraft = normDraft;
      } else if (activePer) {
        state.personaDraft = normalizePersona(activePer, activePer.aiHistoryAccess);
      }
      state.aiHistoryAccess = getPersonaAiHistoryAccess();

      if (s.modelId) {
        const foundModel = state.chatModels.find((m) => m.id === s.modelId);
        if (foundModel) {
          APP.chat.applySelectedModel(foundModel, false);
        } else {
          state.modelId = s.modelId;
          state.modelLabel = s.modelLabel || s.modelId;
          APP.chat.applySelectedModel(APP.chat.getCurrentModel(), false);
        }
      } else {
        APP.chat.applySelectedModel(state.chatModels[0], false);
      }

      // Migrate legacy kv/customProviderKeys strictly when settings predates customProviderKeys
      if (!hasSettingsCustomKeyField) {
        const legacyCustomRec = await idbGet('kv', 'customProviderKeys');
        if (legacyCustomRec && Array.isArray(legacyCustomRec.value) && legacyCustomRec.value.length > 0) {
          state.customProviderKeys = normalizeCustomProviderEntries(legacyCustomRec.value);
          personasNeedsIdPersist = true;
        } else if (state.apiKeys.elevenlabs) {
          state.customProviderKeys = normalizeCustomProviderEntries([{ id: 'cpk-0', apiKey: state.apiKeys.elevenlabs, url: '' }]);
          personasNeedsIdPersist = true;
        }
      }

      // Keep legacy elevenlabs field strictly aligned with customProviderKeys when present
      if (hasSettingsCustomKeyField && typeof core.detectCustomApiProvider === 'function') {
        const elInList = state.customProviderKeys.find((e) => e && e.apiKey && core.detectCustomApiProvider(e.apiKey, 'auto', e.url) === 'elevenlabs');
        state.apiKeys.elevenlabs = elInList ? elInList.apiKey : '';
      }

      // Restore active persona's or global provider / Self-Host endpoint, model & reasoning on cold start
      const coldEp = typeof getPersonaEndpointConfig === 'function' ? getPersonaEndpointConfig(activePer) : null;
      state.activeLlmEndpointKey = (coldEp && coldEp.cacheKey) || '';
      if (
        APP.chat &&
        typeof APP.chat.applyPersonaEndpoint === 'function' &&
        (
          (coldEp && coldEp.cacheKey && coldEp.cacheKey !== 'app:openrouter') ||
          (activePer && activePer.customModelEnabled && (activePer.customApiEnabled || activePer.selfHostEnabled)) ||
          (state.globalSelfHost && state.globalSelfHost.enabled && state.globalSelfHost.url)
        )
      ) {
        APP.chat.applyPersonaEndpoint(activePer, { persist: false, skipFetch: true });
      }

      if (s.activeChatId) state.activeChatId = s.activeChatId;
    } else {
      APP.chat.applySelectedModel(state.chatModels[0], false);
    }

    if (settingsReadOk && typeof applyColorScheme === 'function') {
      applyColorScheme(state.colorScheme, { cache: true });
    }

    // 3. Load folders & chats strictly + prefer synchronous localStorage nav state for last active chat, scroll & expanded folders
    const navState = readNavState();
    state.chatScrollPositions = navState.scrollByChatId || {};
    state.expandedFolderIds = new Set(
      Array.isArray(navState.expandedFolderIds) ? navState.expandedFolderIds : []
    );

    const foldersRes = await readStrictWithRetry(() => strictGet('kv', 'folders'));
    const foldersReadOk = Boolean(foldersRes && foldersRes.ok);
    const foldersRec = foldersReadOk ? foldersRes.value : undefined;
    if (foldersRec && Array.isArray(foldersRec.value)) {
      state.folders = foldersRec.value;
    } else {
      state.folders = [];
    }

    const chatsRes = await readStrictWithRetry(() => strictGetAll('chats'));
    const chatsReadOk = Boolean(chatsRes && chatsRes.ok);
    const savedChats = chatsReadOk && Array.isArray(chatsRes.value) ? chatsRes.value : [];

    const fullHydrationOk = settingsReadOk && foldersReadOk && chatsReadOk;

    if (savedChats.length > 0) {
      if (typeof syncChatArchiveFields === 'function') {
        savedChats.forEach((c) => syncChatArchiveFields(c));
      }
      state.chats = savedChats;
      if (foldersReadOk && typeof core.normalizeFoldersTree === 'function') {
        core.normalizeFoldersTree();
      }
      sortChatsPinnedFirst();
      if (navState.activeChatId && state.chats.some((c) => c.id === navState.activeChatId)) {
        state.activeChatId = navState.activeChatId;
      } else if (!state.chats.some((c) => c.id === state.activeChatId)) {
        state.activeChatId = state.chats[0].id;
      }
      if (fullHydrationOk) {
        saveNavState();
      }
    } else if (fullHydrationOk) {
      if (typeof core.normalizeFoldersTree === 'function') {
        core.normalizeFoldersTree();
      }
      const fresh = createNewChatObject();
      state.chats = [fresh];
      state.activeChatId = fresh.id;
      persistChat(fresh);
      saveNavState();
    } else {
      // Read-only fallback chat in memory when IndexedDB failed — never persisted
      const tempChat = createNewChatObject();
      state.chats = [tempChat];
      state.activeChatId = tempChat.id;
    }

    if (fullHydrationOk) {
      state.hydrated = true;
      if (personasNeedsIdPersist) {
        persistSettings(false);
      }
      if (savedChats.length === 0) {
        persistSettings(true);
      }
    }

    // 3b. Index live media keys (keys-only IDB scan, zero RAM blobs) and migrate any legacy inline payloads
    if (APP.media && typeof APP.media.initIndex === 'function') {
      await APP.media.initIndex();
    }
    if (state.hydrated && APP.media && typeof APP.media.migrateLegacyChats === 'function') {
      await APP.media.migrateLegacyChats();
    }
    if (state.hydrated && typeof migrateLongChatsToArchive === 'function') {
      await migrateLongChatsToArchive();
    }

    // 3c. Lazy-load active persona's lore tree from IndexedDB kv
    if (APP.lore && typeof APP.lore.syncActivePersonaLore === 'function') {
      await APP.lore.syncActivePersonaLore();
    }

    // 4. Load 24h usage log & rate limit metadata
    const usageRec = await idbGet('kv', 'usageLog');
    if (usageRec && Array.isArray(usageRec.value)) {
      state.usageLog = usageRec.value;
      pruneUsageLog24h();
    }
    const rlRec = await idbGet('kv', 'rateLimitInfo');
    if (rlRec && rlRec.value) {
      const rl = rlRec.value;
      state.rateLimitInfo = {
        limit: rl.limit !== undefined ? rl.limit : null,
        remaining: rl.remaining !== undefined ? rl.remaining : null,
        resetMs: rl.resetMs !== undefined ? rl.resetMs : normalizeResetTimestampMs(rl.reset),
        updatedAt: rl.updatedAt || 0
      };
    }
    const mRlRec = await idbGet('kv', 'modelRateLimits');
    if (mRlRec && mRlRec.value && typeof mRlRec.value === 'object') {
      state.modelRateLimits = mRlRec.value;
    }
    const gqRec = await idbGet('kv', 'geminiQuotas');
    if (gqRec && gqRec.value && typeof gqRec.value === 'object') {
      state.geminiQuotas = gqRec.value;
    }
    const credRec = await idbGet('kv', 'creditsInfo');
    if (credRec && credRec.value) {
      state.creditsInfo = Object.assign(state.creditsInfo, credRec.value);
    }
    const keyInfoRec = await idbGet('kv', 'keyInfo');
    if (keyInfoRec && keyInfoRec.value) {
      state.keyInfo = Object.assign(state.keyInfo, keyInfoRec.value);
    }

    APP.drawer.setLastFetchedOrKey(state.apiKeys.openrouter || '');
    return { ok: fullHydrationOk, settingsReadOk, foldersReadOk, chatsReadOk };
  }

  async function initApp() {
    // Keep iOS AVAudioSession non-intrusive ('ambient') at startup so switching to the PWA never ducks background audio
    setAudioSessionType('ambient');

    const hydration = await hydrateFromIndexedDB();

    if (hydration && hydration.settingsReadOk) {
      const pinActive = isPinLockActive();
      syncPinLockCacheFlag(state.pinMode, state.pinHash);
      if (pinActive && APP.modal && typeof APP.modal.openPinUnlock === 'function') {
        document.documentElement.classList.add('pin-locked');
        await APP.modal.openPinUnlock({
          digits: getPinDigitLength(state.pinMode),
          expectedHash: state.pinHash,
          allowCancel: false,
          prompt: 'Enter PIN code'
        });
      } else {
        document.documentElement.classList.remove('pin-locked');
      }
    } else {
      document.documentElement.classList.remove('pin-locked');
      if (typeof showToast === 'function') {
        showToast('Storage read error — reload app (read-only)');
      }
    }

    APP.ui.syncHeader();
    APP.drawer.syncBalanceBtn();
    APP.ui.syncAudioPanel();
    APP.ui.syncPersona();
    APP.drawer.syncSettings();
    APP.ui.syncSendButton();
    APP.ui.updateComposerLayout();
    APP.ui.syncViewport();
    APP.ui.syncFloatingPanelsPosition();
    APP.feed.render(false, { restoreScroll: true });
    if (APP.history && typeof APP.history.syncPropsVisibility === 'function') {
      APP.history.syncPropsVisibility();
    }
    if (APP.history && typeof APP.history.renderChatList === 'function') {
      APP.history.renderChatList();
    }

    APP.tts.ensureValidVoice();
    APP.ui.syncAudioPanel();

    // Fetch live text models, TTS voices & account balance on startup
    APP.chat.fetchModels(false);
    APP.chat.fetchBalance(false);
    APP.tts.fetchModels();
    const hasElKey = Boolean(
      (state.apiKeys.elevenlabs || '').trim() ||
      (typeof findGlobalKeyForProvider === 'function' && findGlobalKeyForProvider('elevenlabs'))
    );
    if (hasElKey) {
      APP.tts.fetchElevenVoices();
    }

    if (state.hydrated && APP.backup && typeof APP.backup.startScheduler === 'function') {
      APP.backup.startScheduler();
    }

    // Background sweep of any orphaned blobs left behind by prior interrupted sessions
    if (state.hydrated) {
      setTimeout(() => {
        if (state.hydrated && APP.media && typeof APP.media.gcUnused === 'function') {
          APP.media.gcUnused({ silent: true });
        }
      }, 2500);
    }

    // Screen Wake Lock prevents idle screen-timeout interruptions while actively recording, playing TTS, or in Hands-Free
    let screenWakeLock = null;
    let wakeLockPending = false;

    const shouldHoldWakeLock = () => Boolean(
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      (
        state.micStarting ||
        state.micState === 'recording' ||
        state.micState === 'transcribing' ||
        (state.ttsPlayingMsgId && !state.ttsPaused) ||
        state.handsFree
      )
    );

    const releaseScreenWakeLock = () => {
      const sentinel = screenWakeLock;
      screenWakeLock = null;
      if (sentinel && !sentinel.released && typeof sentinel.release === 'function') {
        try { sentinel.release().catch(() => {}); } catch (_) {}
      }
    };

    const syncScreenWakeLock = () => {
      if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
        return;
      }
      if (!shouldHoldWakeLock()) {
        releaseScreenWakeLock();
        return;
      }
      if ((screenWakeLock && !screenWakeLock.released) || wakeLockPending) return;
      wakeLockPending = true;
      navigator.wakeLock.request('screen')
        .then((sentinel) => {
          wakeLockPending = false;
          if (!shouldHoldWakeLock()) {
            try { sentinel.release().catch(() => {}); } catch (_) {}
            return;
          }
          screenWakeLock = sentinel;
          try {
            sentinel.addEventListener('release', () => {
              if (screenWakeLock === sentinel) screenWakeLock = null;
            });
          } catch (_) {}
        })
        .catch(() => {
          wakeLockPending = false;
        });
    };

    if (bus && typeof bus.on === 'function') {
      [
        'mic:starting', 'stt:state', 'stt:started', 'stt:stopping', 'stt:done', 'stt:canceled',
        'tts:fetching', 'tts:playing', 'tts:paused', 'tts:stopped', 'tts:ended',
        'handsfree:changed'
      ].forEach((evName) => bus.on(evName, syncScreenWakeLock));
    }

    const handleBackgroundLifecycle = () => {
      releaseScreenWakeLock();
      if (state.hydrated && state.activeChatId && chatFeed) {
        if (APP.feed && typeof APP.feed.saveCurrentScrollPosition === 'function') {
          APP.feed.saveCurrentScrollPosition(true);
        } else {
          recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
        }
      }
      flushPendingPersistence();
      APP.stt.abortOnBackground();
      if (APP.tts && APP.tts.releaseIdleAudio) {
        APP.tts.releaseIdleAudio({ background: true });
      }
      if (APP.feed && typeof APP.feed.unloadMediaForBackground === 'function') {
        APP.feed.unloadMediaForBackground();
      } else if (typeof trimAllChatsToTail === 'function') {
        trimAllChatsToTail();
      }
      if (APP.media && typeof APP.media.releaseAllUrls === 'function') {
        APP.media.releaseAllUrls();
      }
    };

    const handleForegroundLifecycle = () => {
      if (
        state.micState === 'idle' &&
        !state.micStarting &&
        (APP.stt.hasActiveStreams() || state.mediaStream || state.micSessionDirty)
      ) {
        APP.stt.releaseStreams(true);
      }
      // Reconciles iOS background audio interruptions without touching AVAudioSession when already idle/'ambient'
      if (APP.tts && APP.tts.releaseIdleAudio) {
        APP.tts.releaseIdleAudio({ background: false });
      }
      syncScreenWakeLock();
      if (APP.feed && typeof APP.feed.rehydrateVisibleMedia === 'function') {
        APP.feed.rehydrateVisibleMedia();
      }
      if (APP.feed && typeof APP.feed.wakeCompositor === 'function') {
        APP.feed.wakeCompositor();
      }
      const age = Date.now() - (state.creditsInfo.updatedAt || 0);
      if (age > 15000 && sanitizeApiKey(state.apiKeys.openrouter || '')) {
        APP.chat.fetchBalance(false);
      }
      if (state.hydrated && APP.backup && typeof APP.backup.maybeRunAutoBackup === 'function') {
        APP.backup.maybeRunAutoBackup();
      }
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        handleBackgroundLifecycle();
      } else if (document.visibilityState === 'visible') {
        handleForegroundLifecycle();
      }
    });

    window.addEventListener('pagehide', handleBackgroundLifecycle);
    window.addEventListener('pageshow', (e) => {
      if (e && e.persisted) {
        handleForegroundLifecycle();
      }
    });
  }

  initApp();
})(window.APP = window.APP || {});
