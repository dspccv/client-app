(function (APP) {
  'use strict';

  const { state, cfg, core } = APP;
  const { TTS_MODELS, TTS_SAMPLING_DEFAULTS, STT_MODELS } = cfg;
  const {
    idbGet, idbGetAll, persistSettings, persistChat,
    pruneUsageLog24h, normalizeResetTimestampMs,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    createNewChatObject, sortChatsPinnedFirst
  } = core;

  /* =========================================================================
     ASYNC INITIALIZATION (HYDRATE INDEXEDDB -> RENDER -> FETCH MODELS)
     ========================================================================= */
  async function hydrateFromIndexedDB() {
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

    // 2. Load settings
    const settingsRec = await idbGet('kv', 'settings');
    if (settingsRec && settingsRec.value) {
      const s = settingsRec.value;
      if (s.provider === 'openrouter' || s.provider === 'direct') state.provider = s.provider;
      if (s.apiKeys) {
        state.apiKeys.openrouter = s.apiKeys.openrouter || '';
        state.apiKeys.customUrl = s.apiKeys.customUrl || '';
        state.apiKeys.elevenlabs = s.apiKeys.elevenlabs || '';
      }
      if (typeof s.nextOrder === 'number') state.nextOrder = s.nextOrder;
      if (typeof s.flexEnabled === 'boolean') state.flexEnabled = s.flexEnabled;
      if (typeof s.thinking === 'string') state.thinking = s.thinking;
      if (typeof s.autoTts === 'boolean') state.autoTts = s.autoTts;

      if (s.ttsId && TTS_MODELS.some((t) => t.id === s.ttsId)) state.ttsId = s.ttsId;
      if (s.sttId && STT_MODELS.some((st) => st.id === s.sttId)) state.sttId = s.sttId;
      state.morphId = 'off';

      if (s.voicePresets && typeof s.voicePresets === 'object') {
        Object.keys(state.voicePresets).forEach((k) => {
          if (s.voicePresets[k]) {
            const vp = s.voicePresets[k];
            state.voicePresets[k] = {
              voice: vp.voice || state.voicePresets[k].voice,
              speed: Number(vp.speed) || 1.0,
              pitch: Number(vp.pitch) || 1.0,
              temperature: vp.temperature !== undefined ? clampTtsTemperature(vp.temperature) : TTS_SAMPLING_DEFAULTS.temperature,
              topP: vp.topP !== undefined ? clampTtsTopP(vp.topP) : TTS_SAMPLING_DEFAULTS.topP,
              topK: vp.topK !== undefined ? clampTtsTopK(vp.topK) : TTS_SAMPLING_DEFAULTS.topK
            };
          }
        });
      }
      if (s.activeVoicePreset && state.voicePresets[s.activeVoicePreset]) {
        state.activeVoicePreset = s.activeVoicePreset;
      }
      const activeVp = state.voicePresets[state.activeVoicePreset];
      if (activeVp) {
        state.voiceDraft = {
          voice: activeVp.voice,
          speed: activeVp.speed,
          pitch: activeVp.pitch,
          temperature: clampTtsTemperature(activeVp.temperature),
          topP: clampTtsTopP(activeVp.topP),
          topK: clampTtsTopK(activeVp.topK)
        };
      }

      if (Array.isArray(s.personas) && s.personas.length === 4) {
        state.personas = s.personas.map((p) => ({
          name: (p && p.name) || '',
          instructions: (p && p.instructions) || '',
          ttsTags: Boolean(p && p.ttsTags)
        }));
      }
      if (typeof s.activePersonaIndex === 'number' && s.activePersonaIndex >= 0 && s.activePersonaIndex < 4) {
        state.activePersonaIndex = s.activePersonaIndex;
      }
      const activePer = state.personas[state.activePersonaIndex];
      if (activePer) {
        state.personaDraft = {
          name: activePer.name,
          instructions: activePer.instructions,
          ttsTags: Boolean(activePer.ttsTags)
        };
      }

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

      if (s.activeChatId) state.activeChatId = s.activeChatId;
    } else {
      APP.chat.applySelectedModel(state.chatModels[0], false);
    }

    // 3. Load chats (or create a fresh empty chat on clean install)
    const savedChats = await idbGetAll('chats');
    if (savedChats && savedChats.length > 0) {
      state.chats = savedChats;
      sortChatsPinnedFirst();
      if (!state.chats.some((c) => c.id === state.activeChatId)) {
        state.activeChatId = state.chats[0].id;
      }
    } else {
      const fresh = createNewChatObject();
      state.chats = [fresh];
      state.activeChatId = fresh.id;
      persistChat(fresh);
      persistSettings(true);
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
    const credRec = await idbGet('kv', 'creditsInfo');
    if (credRec && credRec.value) {
      state.creditsInfo = Object.assign(state.creditsInfo, credRec.value);
    }
    const keyInfoRec = await idbGet('kv', 'keyInfo');
    if (keyInfoRec && keyInfoRec.value) {
      state.keyInfo = Object.assign(state.keyInfo, keyInfoRec.value);
    }

    APP.drawer.setLastFetchedOrKey(state.apiKeys.openrouter || '');
  }

  async function initApp() {
    await hydrateFromIndexedDB();

    APP.ui.syncHeader();
    APP.drawer.syncBalanceBtn();
    APP.ui.syncAudioPanel();
    APP.ui.syncPersona();
    APP.drawer.syncSettings();
    APP.ui.syncSendButton();
    APP.ui.updateComposerLayout();
    APP.ui.syncViewport();
    APP.ui.syncFloatingPanelsPosition();
    APP.feed.render();
    APP.drawer.renderChatList();

    APP.tts.ensureValidVoice();
    APP.ui.syncAudioPanel();

    // Fetch live Gemini text models, TTS voices & account balance on startup
    APP.chat.fetchModels(false);
    APP.chat.fetchBalance(false);
    APP.tts.fetchModels();
    if ((state.apiKeys.elevenlabs || '').trim()) {
      APP.tts.fetchElevenVoices();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        APP.stt.abortOnBackground();
      } else if (document.visibilityState === 'visible') {
        if (state.micState === 'idle' && !state.micStarting && (APP.stt.hasActiveStreams() || state.mediaStream)) {
          APP.stt.releaseStreams(true);
        }
        const age = Date.now() - (state.creditsInfo.updatedAt || 0);
        if (age > 15000 && (state.apiKeys.openrouter || '').trim()) {
          APP.chat.fetchBalance(false);
        }
      }
    });

    window.addEventListener('pagehide', () => {
      APP.stt.abortOnBackground();
    });
  }

  initApp();
})(window.APP = window.APP || {});
