(function (APP) {
  'use strict';

  const { bus, state, cfg, core } = APP;
  const {
    DB_NAME, DB_VERSION, CHAT_TAIL_LIMIT, CHAT_ARCHIVE_CHUNK_SIZE, CHAT_MEMORY_LIMITS
  } = cfg;
  const {
    clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    clampDspEqDb, clampDspMacroPercent, clampHandsFreePauseSec, clampMicSensitivity,
    detectCustomApiProvider, formatAbsoluteChatDate, getChatLastPostMs, getMessageTimestampMs,
    getPersonaAiHistoryAccess, normalizeColorScheme, normalizeColorSchemePresets,
    normalizeCustomProviderEntries, normalizeCustomStt, normalizeDspPreset, normalizeEndpointUrl,
    normalizeGlobalSelfHost, normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton,
    normalizeHexColor, normalizePinHash, normalizePinMode, normalizeUserProfile, normalizeWebSearch,
    parseEntityIdTimestampMs, sanitizeApiKey, sanitizeTextForLlmHistory, sha256BytesHex,
    sortFoldersPinnedFirst, stripTtsTagsOutsideCode
  } = core;

  /* =========================================================================
     INDEXEDDB STORAGE LAYER (v4: kv, chats, ttsCache, backups, media)
     ========================================================================= */
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        dbPromise = null;
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('chats')) {
          db.createObjectStore('chats', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('ttsCache')) {
          db.createObjectStore('ttsCache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('backups')) {
          db.createObjectStore('backups', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('media')) {
          db.createObjectStore('media', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('chatArchive')) {
          const archStore = db.createObjectStore('chatArchive', { keyPath: 'key' });
          archStore.createIndex('byChatId', 'chatId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('IndexedDB open error'));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      };
    });
    return dbPromise;
  }

  async function idbGetStrict(storeName, key) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        fn(val);
      };
      const tx = db.transaction(storeName, 'readonly');
      tx.onabort = () => done(reject, tx.error || new Error('IndexedDB transaction aborted'));
      tx.onerror = () => done(reject, tx.error || new Error('IndexedDB transaction error'));
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => done(resolve, req.result);
      req.onerror = () => done(reject, req.error || new Error('IndexedDB get error'));
    });
  }

  async function idbGet(storeName, key) {
    try {
      return await idbGetStrict(storeName, key);
    } catch (_) {
      return undefined;
    }
  }

  async function idbGetAllStrict(storeName) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        fn(val);
      };
      const tx = db.transaction(storeName, 'readonly');
      tx.onabort = () => done(reject, tx.error || new Error('IndexedDB transaction aborted'));
      tx.onerror = () => done(reject, tx.error || new Error('IndexedDB transaction error'));
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => done(resolve, req.result || []);
      req.onerror = () => done(reject, req.error || new Error('IndexedDB getAll error'));
    });
  }

  async function idbGetAll(storeName) {
    try {
      return await idbGetAllStrict(storeName);
    } catch (_) {
      return [];
    }
  }

  async function idbGetAllKeys(storeName) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        if (typeof store.getAllKeys === 'function') {
          const req = store.getAllKeys();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
          return;
        }
        const keys = [];
        const curReq = store.openKeyCursor ? store.openKeyCursor() : store.openCursor();
        curReq.onsuccess = (ev) => {
          const cur = ev.target.result;
          if (cur) {
            keys.push(cur.key);
            cur.continue();
          } else {
            resolve(keys);
          }
        };
        curReq.onerror = () => reject(curReq.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function idbPut(storeName, value) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function idbDeleteMany(storeName, keys) {
    if (!keys || keys.length === 0) return true;
    if (storeName === 'chats') invalidateHistoryCatalog();
    try {
      const db = await openDB();
      if (storeName === 'chats' && db.objectStoreNames.contains('chatArchive')) {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
          const chatStore = tx.objectStore('chats');
          const archStore = tx.objectStore('chatArchive');
          const byChatIdx = archStore.indexNames.contains('byChatId') ? archStore.index('byChatId') : null;
          keys.forEach((k) => {
            chatStore.delete(k);
            if (byChatIdx && typeof IDBKeyRange !== 'undefined') {
              const curReq = byChatIdx.openKeyCursor(IDBKeyRange.only(k));
              curReq.onsuccess = (ev) => {
                const cur = ev.target && ev.target.result;
                if (cur) {
                  archStore.delete(cur.primaryKey);
                  cur.continue();
                }
              };
            }
          });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      }
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        keys.forEach((k) => store.delete(k));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function idbClear(storeName) {
    if (storeName === 'chats' || storeName === 'kv') invalidateHistoryCatalog();
    try {
      const db = await openDB();
      if (storeName === 'chats' && db.objectStoreNames.contains('chatArchive')) {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
          tx.objectStore('chats').clear();
          tx.objectStore('chatArchive').clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      }
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }


  /* =========================================================================
     STATE PERSISTENCE HELPERS (INDEXEDDB)
     ========================================================================= */
  let persistSettingsTimer = null;

  function buildSettingsSnapshot() {
    return {
      provider: state.provider,
      apiKeys: {
        openrouter: sanitizeApiKey(state.apiKeys.openrouter || ''),
        customUrl: normalizeEndpointUrl(state.apiKeys.customUrl || ''),
        elevenlabs: sanitizeApiKey(state.apiKeys.elevenlabs || '')
      },
      customProviderKeys: normalizeCustomProviderEntries(state.customProviderKeys),
      globalSelfHost: normalizeGlobalSelfHost(state.globalSelfHost),
      customStt: normalizeCustomStt(state.customStt),
      webSearch: normalizeWebSearch(state.webSearch),
      activeChatId: state.activeChatId,
      nextOrder: state.nextOrder,
      modelId: state.modelId,
      modelLabel: state.modelLabel,
      flexEnabled: Boolean(state.flexEnabled),
      thinking: state.thinking,
      ttsId: state.ttsId,
      sttId: state.sttId,
      handsFreePauseSec: clampHandsFreePauseSec(state.handsFreePauseSec),
      micSensitivity: clampMicSensitivity(state.micSensitivity),
      handsFreeButton: normalizeHandsFreeButton(state.handsFreeButton),
      handsFreeSecondaryButton: normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, state.handsFreeButton),
      morphId: (state.morphId === 'wraith' || state.morphId === 'wraith_heavy') ? state.morphId : 'off',
      dspFilter: Boolean(state.voiceDraft && state.voiceDraft.dspFilter),
      dspPreset: normalizeDspPreset(state.voiceDraft && state.voiceDraft.dspPreset, 'studio'),
      dspWeight: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspWeight, 56),
      dspPresence: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspPresence, 54),
      dspSpace: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspSpace, 0),
      dspDeEss: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspDeEss, 36),
      dspBreath: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspBreath, 0),
      dspEqBody: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqBody, 0),
      dspEqMud: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqMud, 0),
      dspEqFocus: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqFocus, 0),
      dspEqAir: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqAir, 0),
      autoTts: Boolean(state.autoTts),
      aiHistoryAccess: getPersonaAiHistoryAccess(),
      activeVoicePreset: state.activeVoicePreset,
      voicePresets: state.voicePresets,
      voiceDraft: state.voiceDraft,
      userProfile: normalizeUserProfile(state.userProfile),
      activePersonaIndex: state.activePersonaIndex,
      personas: state.personas,
      personaDraft: state.personaDraft,
      autoBackupEnabled: Boolean(state.autoBackupEnabled),
      autoBackupIntervalMin: clampAutoBackupIntervalMin(state.autoBackupIntervalMin),
      autoBackupMaxFiles: clampAutoBackupMaxFiles(state.autoBackupMaxFiles),
      backupIncludeApiKeys: state.backupIncludeApiKeys !== false,
      backupIncludeDocs: state.backupIncludeDocs !== false,
      backupIncludeMedia: state.backupIncludeMedia !== false,
      backupIncludeVoiceSamples: state.backupIncludeVoiceSamples !== false,
      lastAutoBackupAt: typeof state.lastAutoBackupAt === 'number' && Number.isFinite(state.lastAutoBackupAt) && state.lastAutoBackupAt > 0
        ? Math.floor(state.lastAutoBackupAt)
        : 0,
      pinMode: normalizePinMode(state.pinMode),
      pinHash: normalizePinHash(state.pinHash),
      globalHistoryAccess: state.globalHistoryAccess !== false,
      colorScheme: normalizeColorScheme(state.colorScheme),
      colorSchemePresets: normalizeColorSchemePresets(state.colorSchemePresets),
      activeColorSchemePreset: typeof state.activeColorSchemePreset === 'string' && state.activeColorSchemePreset.trim()
        ? state.activeColorSchemePreset.trim().slice(0, 64)
        : 'default',
      devShowChatPropsBtn: Boolean(state.devShowChatPropsBtn)
    };
  }

  const NAV_STORAGE_KEY = 'OpenRouterPWA_NavState_v1';
  let navScrollSaveTimer = null;

  function normalizeChatScrollRecord(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < 0) return null;
      return { scrollTop: Math.round(raw), msgId: '', offset: 0, atBottom: false };
    }
    if (raw && typeof raw === 'object') {
      const topNum = Number(raw.scrollTop);
      const scrollTop = Number.isFinite(topNum) && topNum >= 0 ? Math.round(topNum) : 0;
      const msgId = typeof raw.msgId === 'string' ? raw.msgId.trim().slice(0, 80) : '';
      const offNum = Number(raw.offset);
      const offset = Number.isFinite(offNum) ? Math.round(offNum) : 0;
      const atBottom = Boolean(raw.atBottom);
      return { scrollTop, msgId, offset, atBottom };
    }
    return null;
  }

  function getChatScrollRecord(chatId) {
    if (!chatId || !state.chatScrollPositions || typeof state.chatScrollPositions !== 'object') return null;
    if (!Object.prototype.hasOwnProperty.call(state.chatScrollPositions, chatId)) return null;
    return normalizeChatScrollRecord(state.chatScrollPositions[chatId]);
  }

  function readNavState() {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(NAV_STORAGE_KEY) : null;
      if (!raw) return { activeChatId: null, scrollByChatId: {}, expandedFolderIds: [] };
      const parsed = JSON.parse(raw);
      const activeChatId = parsed && typeof parsed.activeChatId === 'string' && parsed.activeChatId ? parsed.activeChatId : null;
      const scrollByChatId = {};
      if (parsed && parsed.scrollByChatId && typeof parsed.scrollByChatId === 'object') {
        Object.keys(parsed.scrollByChatId).forEach((k) => {
          if (!k) return;
          const rec = normalizeChatScrollRecord(parsed.scrollByChatId[k]);
          if (rec) scrollByChatId[k] = rec;
        });
      }
      const expandedFolderIds = Array.isArray(parsed && parsed.expandedFolderIds)
        ? parsed.expandedFolderIds.filter((id) => typeof id === 'string' && id.trim())
        : [];
      return { activeChatId, scrollByChatId, expandedFolderIds };
    } catch (_) {
      return { activeChatId: null, scrollByChatId: {}, expandedFolderIds: [] };
    }
  }

  function saveNavState() {
    clearTimeout(navScrollSaveTimer);
    navScrollSaveTimer = null;
    try {
      if (!window.localStorage) return;
      const map = state.chatScrollPositions || {};
      const validIds = Array.isArray(state.chats) && state.chats.length > 0
        ? new Set(state.chats.map((c) => c.id))
        : null;
      const cleanMap = {};
      const keys = Object.keys(map);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (validIds && !validIds.has(k)) continue;
        const rec = normalizeChatScrollRecord(map[k]);
        if (rec) cleanMap[k] = rec;
      }
      state.chatScrollPositions = cleanMap;

      const validFolderIds = Array.isArray(state.folders)
        ? new Set(state.folders.map((f) => f && f.id).filter(Boolean))
        : null;
      const expandedList = [];
      if (state.expandedFolderIds && typeof state.expandedFolderIds.forEach === 'function') {
        state.expandedFolderIds.forEach((fid) => {
          if (typeof fid === 'string' && fid && (!validFolderIds || validFolderIds.has(fid))) {
            expandedList.push(fid);
          }
        });
      }

      window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
        activeChatId: state.activeChatId || null,
        scrollByChatId: cleanMap,
        expandedFolderIds: expandedList
      }));
    } catch (_) {}
  }

  function recordChatScrollPosition(chatId, scrollTopOrRecord, immediate = false) {
    if (!chatId) return;
    const prev = getChatScrollRecord(chatId);
    let next;
    if (scrollTopOrRecord && typeof scrollTopOrRecord === 'object') {
      next = normalizeChatScrollRecord(scrollTopOrRecord);
    } else {
      const val = Math.max(0, Math.round(Number(scrollTopOrRecord) || 0));
      next = {
        scrollTop: val,
        msgId: prev ? prev.msgId : '',
        offset: prev ? prev.offset : 0,
        atBottom: prev ? prev.atBottom : false
      };
    }
    if (!next) return;
    const changed = !prev ||
      prev.scrollTop !== next.scrollTop ||
      prev.msgId !== next.msgId ||
      prev.offset !== next.offset ||
      prev.atBottom !== next.atBottom;
    state.chatScrollPositions[chatId] = next;
    if (immediate) {
      saveNavState();
      return;
    }
    if (!changed) return;
    clearTimeout(navScrollSaveTimer);
    navScrollSaveTimer = setTimeout(() => {
      navScrollSaveTimer = null;
      saveNavState();
    }, 350);
  }

  function persistSettings(immediate = false) {
    if (!state.hydrated) {
      clearTimeout(persistSettingsTimer);
      persistSettingsTimer = null;
      return;
    }
    const saveNow = () => {
      if (!state.hydrated) return;
      idbPut('kv', { key: 'settings', value: buildSettingsSnapshot() });
    };
    if (immediate) {
      clearTimeout(persistSettingsTimer);
      persistSettingsTimer = null;
      saveNow();
      return;
    }
    clearTimeout(persistSettingsTimer);
    persistSettingsTimer = setTimeout(() => {
      persistSettingsTimer = null;
      saveNow();
    }, 180);
  }

  function flushPendingPersistence() {
    if (!state.hydrated) return;
    saveNavState();
    if (persistSettingsTimer) {
      persistSettings(true);
    }
  }

  function sanitizeAttachmentForDB(att) {
    if (!att || typeof att !== 'object') return null;
    const out = {
      id: att.id,
      kind: att.kind,
      name: att.name,
      mimeType: att.mimeType,
      size: typeof att.size === 'number' && Number.isFinite(att.size) ? Math.max(0, Math.round(att.size)) : 0
    };
    if (typeof att.mediaId === 'string' && att.mediaId.trim()) {
      out.mediaId = att.mediaId.trim();
    } else {
      // Legacy fallback only when not yet migrated into `media` store
      if (typeof att.dataUrl === 'string' && att.dataUrl) out.dataUrl = att.dataUrl;
      if (typeof att.thumbUrl === 'string' && att.thumbUrl) out.thumbUrl = att.thumbUrl;
      if (typeof att.textContent === 'string') out.textContent = att.textContent;
    }
    if (typeof att.w === 'number' && Number.isFinite(att.w) && att.w > 0) out.w = Math.round(att.w);
    if (typeof att.h === 'number' && Number.isFinite(att.h) && att.h > 0) out.h = Math.round(att.h);
    if (att.offloaded) out.offloaded = true;
    if (typeof att.lastSentAt === 'number' && Number.isFinite(att.lastSentAt) && att.lastSentAt > 0) out.lastSentAt = att.lastSentAt;
    if (att.awaitingConfirm) out.awaitingConfirm = true;
    if (typeof att.turnsUntilAsk === 'number' && Number.isFinite(att.turnsUntilAsk) && att.turnsUntilAsk > 0) out.turnsUntilAsk = att.turnsUntilAsk;
    if (att.backupTrimmed) out.backupTrimmed = true;
    return out;
  }

  function sanitizeImageForDB(img) {
    if (!img || typeof img !== 'object') return null;
    const out = {
      alt: typeof img.alt === 'string' ? img.alt : 'Image'
    };
    if (typeof img.mediaId === 'string' && img.mediaId.trim()) {
      out.mediaId = img.mediaId.trim();
      if (typeof img.mimeType === 'string' && img.mimeType) out.mimeType = img.mimeType;
      if (typeof img.size === 'number' && Number.isFinite(img.size) && img.size > 0) out.size = Math.round(img.size);
    } else if (typeof img.url === 'string' && img.url) {
      out.url = img.url;
    } else {
      return null;
    }
    if (typeof img.w === 'number' && Number.isFinite(img.w) && img.w > 0) out.w = Math.round(img.w);
    if (typeof img.h === 'number' && Number.isFinite(img.h) && img.h > 0) out.h = Math.round(img.h);
    return out;
  }

  /* =========================================================================
     CHAT ARCHIVE CHUNKING (LAST 25 MESSAGES IN RAM/TAIL, OLDER CHUNKS IN IDB)
     ========================================================================= */
  const chatDbQueues = new Map();

  function enqueueChatDbOp(chatId, taskFn) {
    const key = String(chatId || '');
    const prev = chatDbQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => taskFn());
    chatDbQueues.set(key, next);
    next.finally(() => {
      if (chatDbQueues.get(key) === next) chatDbQueues.delete(key);
    });
    return next;
  }

  function waitForChatPersistence(chatId = null) {
    if (!chatId) {
      return Promise.all(Array.from(chatDbQueues.values()).map((p) => p.catch(() => {})));
    }
    return (chatDbQueues.get(String(chatId)) || Promise.resolve()).catch(() => {});
  }

  function makeArchiveChunkKey(chatId, chunkIndex) {
    const idx = Math.max(0, Math.floor(Number(chunkIndex) || 0));
    return `${chatId}:${String(idx).padStart(6, '0')}`;
  }

  function sanitizeMessageForDB(m) {
    if (!m || typeof m !== 'object') return null;
    const cleanAtts = Array.isArray(m.attachments) && m.attachments.length > 0
      ? m.attachments.map(sanitizeAttachmentForDB).filter(Boolean)
      : undefined;
    const cleanImgs = Array.isArray(m.images) && m.images.length > 0
      ? m.images.map(sanitizeImageForDB).filter(Boolean)
      : undefined;
    return {
      id: m.id,
      role: m.role,
      kind: (m.kind === 'note' || m.kind === 'master') ? m.kind : undefined,
      model: m.model || undefined,
      endpointLabel: typeof m.endpointLabel === 'string' && m.endpointLabel.trim() ? m.endpointLabel.trim().slice(0, 96) : undefined,
      isOpenRouter: typeof m.isOpenRouter === 'boolean' ? m.isOpenRouter : undefined,
      personaName: typeof m.personaName === 'string' && m.personaName.trim() ? m.personaName.trim().slice(0, 64) : undefined,
      timestamp: m.timestamp,
      createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) && m.createdAt > 0 ? m.createdAt : undefined,
      collapsed: Boolean(m.collapsed),
      isError: m.isError ? true : undefined,
      text: m.text !== undefined ? m.text : undefined,
      html: m.html !== undefined ? m.html : undefined,
      plainText: m.plainText !== undefined ? m.plainText : undefined,
      heardOffset: typeof m.heardOffset === 'number' && Number.isFinite(m.heardOffset) && m.heardOffset >= 0
        ? Math.floor(m.heardOffset)
        : undefined,
      isGreeting: m.isGreeting ? true : undefined,
      greetings: Array.isArray(m.greetings) && m.greetings.length > 0
        ? m.greetings.filter((g) => typeof g === 'string' && g.trim()).slice(0, 20)
        : undefined,
      greetingIndex: typeof m.greetingIndex === 'number' && Number.isFinite(m.greetingIndex) && m.greetingIndex >= 0
        ? Math.floor(m.greetingIndex)
        : undefined,
      attachments: cleanAtts && cleanAtts.length > 0 ? cleanAtts : undefined,
      images: cleanImgs && cleanImgs.length > 0 ? cleanImgs : undefined,
      citations: Array.isArray(m.citations) && m.citations.length > 0 ? m.citations : undefined,
      usage: m.usage || undefined
    };
  }

  function estimateArchiveMessageBytes(m) {
    if (!m || typeof m !== 'object') return 0;
    let bytes = 140;
    if (typeof m.id === 'string') bytes += m.id.length;
    if (typeof m.text === 'string') bytes += m.text.length * 1.4;
    if (typeof m.plainText === 'string') bytes += m.plainText.length * 1.4;
    if (typeof m.html === 'string') bytes += m.html.length * 1.2;
    if (Array.isArray(m.attachments)) bytes += m.attachments.length * 140;
    if (Array.isArray(m.images)) bytes += m.images.length * 110;
    if (Array.isArray(m.citations)) bytes += m.citations.length * 120;
    return Math.round(bytes);
  }

  function extractMediaRefsFromMessages(msgs, chat = null) {
    const byId = new Map();
    const list = Array.isArray(msgs) ? msgs : [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== 'object') continue;
      const msgTs = getMessageTimestampMs(m, chat);
      if (Array.isArray(m.attachments)) {
        for (let ai = 0; ai < m.attachments.length; ai++) {
          const att = m.attachments[ai];
          if (!att || typeof att.mediaId !== 'string' || !att.mediaId.trim()) continue;
          const id = att.mediaId.trim();
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              kind: String(att.kind || 'text'),
              name: String(att.name || 'File').slice(0, 80),
              mimeType: String(att.mimeType || '').slice(0, 64),
              size: Math.max(0, Math.round(Number(att.size) || 0)),
              w: Number(att.w) > 0 ? Math.round(Number(att.w)) : 0,
              h: Number(att.h) > 0 ? Math.round(Number(att.h)) : 0,
              createdAt: msgTs,
              msgId: m.id || ''
            });
          }
        }
      }
      if (Array.isArray(m.images)) {
        for (let ii = 0; ii < m.images.length; ii++) {
          const img = m.images[ii];
          if (!img || typeof img.mediaId !== 'string' || !img.mediaId.trim()) continue;
          const id = img.mediaId.trim();
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              kind: 'image',
              name: (img.alt && img.alt.trim() && img.alt.trim() !== 'Image') ? img.alt.trim().slice(0, 80) : 'AI Image',
              mimeType: String(img.mimeType || 'image/png').slice(0, 64),
              size: Math.max(0, Math.round(Number(img.size) || 0)),
              w: Number(img.w) > 0 ? Math.round(Number(img.w)) : 0,
              h: Number(img.h) > 0 ? Math.round(Number(img.h)) : 0,
              createdAt: msgTs,
              msgId: m.id || ''
            });
          }
        }
      }
    }
    return Array.from(byId.values());
  }

  function mergeMediaRefsLists(listA, listB) {
    const byId = new Map();
    const pushAll = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        if (!r || typeof r.id !== 'string' || !r.id) continue;
        if (!byId.has(r.id)) byId.set(r.id, r);
      }
    };
    pushAll(listA);
    pushAll(listB);
    return Array.from(byId.values());
  }

  function buildArchiveMetaEntry(msgs, chat = null) {
    const list = Array.isArray(msgs) ? msgs : [];
    let bytes = 0;
    for (let i = 0; i < list.length; i++) bytes += estimateArchiveMessageBytes(list[i]);
    return {
      count: list.length,
      bytes,
      mediaRefs: extractMediaRefsFromMessages(list, chat)
    };
  }

  function normalizeArchiveMeta(rawMeta) {
    if (!Array.isArray(rawMeta) || rawMeta.length === 0) return [];
    const out = [];
    for (let i = 0; i < rawMeta.length; i++) {
      const e = rawMeta[i];
      if (!e || typeof e !== 'object') continue;
      const count = Math.max(0, Math.floor(Number(e.count) || 0));
      const bytes = Math.max(0, Math.round(Number(e.bytes) || 0));
      const mediaRefs = Array.isArray(e.mediaRefs)
        ? e.mediaRefs
            .filter((r) => r && typeof r.id === 'string' && r.id.trim())
            .map((r) => ({
              id: r.id.trim(),
              kind: String(r.kind || 'text'),
              name: String(r.name || 'File').slice(0, 80),
              mimeType: String(r.mimeType || '').slice(0, 64),
              size: Math.max(0, Math.round(Number(r.size) || 0)),
              w: Number(r.w) > 0 ? Math.round(Number(r.w)) : 0,
              h: Number(r.h) > 0 ? Math.round(Number(r.h)) : 0,
              createdAt: Number(r.createdAt) > 0 ? Math.floor(Number(r.createdAt)) : 0,
              msgId: typeof r.msgId === 'string' ? r.msgId : ''
            }))
        : [];
      out.push({ count, bytes, mediaRefs });
    }
    return out;
  }

  function getChatArchiveMeta(chat) {
    if (!chat || typeof chat !== 'object') return [];
    if (!Array.isArray(chat.archiveMeta)) return [];
    return chat.archiveMeta;
  }

  function syncChatArchiveFields(chat) {
    if (!chat || typeof chat !== 'object') return;
    const meta = normalizeArchiveMeta(chat.archiveMeta);
    chat.archiveMeta = meta;
    let totalCount = 0;
    let totalBytes = 0;
    for (let i = 0; i < meta.length; i++) {
      totalCount += meta[i].count;
      totalBytes += meta[i].bytes;
    }
    chat.archivedCount = totalCount;
    chat.archiveChunkCount = meta.length;
    chat.archivedTextBytes = totalBytes;
    if (
      typeof chat._loadedArchiveStartChunk !== 'number' ||
      chat._loadedArchiveStartChunk < 0 ||
      chat._loadedArchiveStartChunk > meta.length
    ) {
      chat._loadedArchiveStartChunk = meta.length;
    }
  }

  function getChatLoadedStartChunk(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const metaLen = Array.isArray(chat.archiveMeta) ? chat.archiveMeta.length : 0;
    if (
      typeof chat._loadedArchiveStartChunk === 'number' &&
      chat._loadedArchiveStartChunk >= 0 &&
      chat._loadedArchiveStartChunk <= metaLen
    ) {
      return chat._loadedArchiveStartChunk;
    }
    return metaLen;
  }

  function hasLoadedArchiveInRam(chat) {
    if (!chat || typeof chat !== 'object') return false;
    const metaLen = Array.isArray(chat.archiveMeta) ? chat.archiveMeta.length : 0;
    return metaLen > 0 && getChatLoadedStartChunk(chat) < metaLen;
  }

  function getChatUnloadedArchiveMeta(chat) {
    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    return startChunk > 0 ? meta.slice(0, startChunk) : [];
  }

  function getChatUnloadedCount(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const meta = getChatArchiveMeta(chat);
    if (meta.length === 0) return Math.max(0, Number(chat.archivedCount) || 0);
    const startChunk = getChatLoadedStartChunk(chat);
    let total = 0;
    for (let i = 0; i < startChunk; i++) {
      total += Number(meta[i] && meta[i].count) || 0;
    }
    return total;
  }

  function getChatTotalMessageCount(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const loadedLen = Array.isArray(chat.messages) ? chat.messages.length : 0;
    return getChatUnloadedCount(chat) + loadedLen;
  }

  function getChatArchivedTextBytes(chat) {
    const unloaded = getChatUnloadedArchiveMeta(chat);
    let bytes = 0;
    for (let i = 0; i < unloaded.length; i++) {
      bytes += Number(unloaded[i] && unloaded[i].bytes) || 0;
    }
    return bytes;
  }

  function normalizeChatReference(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const text = typeof raw.text === 'string'
      ? raw.text.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.referenceTextMax)
      : '';
    const rawImgs = Array.isArray(raw.images) ? raw.images : [];
    const images = [];
    const seen = new Set();
    for (let i = 0; i < rawImgs.length && images.length < CHAT_MEMORY_LIMITS.referenceImagesMax; i++) {
      const im = rawImgs[i];
      if (!im || typeof im !== 'object') continue;
      const mediaId = typeof im.mediaId === 'string' ? im.mediaId.trim() : '';
      if (!mediaId || seen.has(mediaId)) continue;
      seen.add(mediaId);
      const entry = {
        id: typeof im.id === 'string' && im.id.trim() ? im.id.trim().slice(0, 64) : `refimg-${i}-${mediaId.slice(0, 10)}`,
        mediaId,
        name: typeof im.name === 'string' && im.name.trim() ? im.name.trim().slice(0, 80) : `Image ${images.length + 1}`,
        mimeType: typeof im.mimeType === 'string' && im.mimeType.trim() ? im.mimeType.trim().slice(0, 64) : 'image/jpeg',
        size: typeof im.size === 'number' && Number.isFinite(im.size) && im.size > 0 ? Math.round(im.size) : 0
      };
      if (typeof im.w === 'number' && Number.isFinite(im.w) && im.w > 0) entry.w = Math.round(im.w);
      if (typeof im.h === 'number' && Number.isFinite(im.h) && im.h > 0) entry.h = Math.round(im.h);
      images.push(entry);
    }
    if (!text && images.length === 0) return undefined;
    return { text, images };
  }

  function normalizeChatAnchor(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.anchorMax);
  }

  function normalizeChatWorkingDoc(raw) {
    if (typeof raw === 'string') {
      const text = raw.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.workingDocMax);
      return text ? { text, undo: [], updatedAt: Date.now() } : undefined;
    }
    if (!raw || typeof raw !== 'object') return undefined;
    const text = typeof raw.text === 'string'
      ? raw.text.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.workingDocMax)
      : '';
    const rawUndo = Array.isArray(raw.undo) ? raw.undo : [];
    const undo = [];
    for (let i = Math.max(0, rawUndo.length - CHAT_MEMORY_LIMITS.workingDocUndoMax); i < rawUndo.length; i++) {
      if (typeof rawUndo[i] === 'string') {
        undo.push(rawUndo[i].replace(/\r\n/g, '\n').slice(0, CHAT_MEMORY_LIMITS.workingDocMax));
      }
    }
    const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.floor(raw.updatedAt)
      : 0;
    if (!text && undo.length === 0) return undefined;
    return { text, undo, updatedAt };
  }

  function normalizeChatDirectives(raw) {
    if (!raw) return [];
    const srcArr = Array.isArray(raw)
      ? raw
      : (typeof raw === 'string' && raw.trim()
          ? [{ id: 'd-1', kind: 'rule', text: raw }]
          : []);
    const out = [];
    let totalChars = 0;
    const usedIds = new Set();
    for (let i = 0; i < srcArr.length && out.length < CHAT_MEMORY_LIMITS.directivesMaxItems; i++) {
      const item = srcArr[i];
      if (!item) continue;
      const rawText = typeof item === 'string' ? item : (typeof item.text === 'string' ? item.text : '');
      const cleanText = rawText.replace(/\r\n/g, '\n').trim();
      if (!cleanText) continue;
      const remaining = CHAT_MEMORY_LIMITS.directivesMaxChars - totalChars;
      if (remaining <= 0) break;
      const clipped = cleanText.length > remaining ? cleanText.slice(0, remaining).trim() : cleanText;
      if (!clipped) continue;
      const kind = (typeof item === 'object' && item.kind === 'example') ? 'example' : 'rule';
      let id = (typeof item === 'object' && typeof item.id === 'string' && item.id.trim())
        ? item.id.trim().slice(0, 32)
        : `d-${out.length + 1}`;
      if (usedIds.has(id)) id = `d-${out.length + 1}-${Math.random().toString(36).slice(2, 5)}`;
      usedIds.add(id);
      out.push({ id, kind, text: clipped });
      totalChars += clipped.length;
    }
    return out;
  }

  function getChatDirectivesCharCount(chatOrList) {
    const list = Array.isArray(chatOrList)
      ? chatOrList
      : (chatOrList && Array.isArray(chatOrList.directives) ? chatOrList.directives : []);
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i] && typeof list[i].text === 'string') total += list[i].text.length;
    }
    return total;
  }

  function normalizeChatSummary(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const rawEpisodes = Array.isArray(raw.episodes) ? raw.episodes : null;
    if (rawEpisodes && rawEpisodes.length > 0) {
      const episodes = [];
      for (let i = 0; i < rawEpisodes.length; i++) {
        const ep = rawEpisodes[i];
        if (!ep || typeof ep !== 'object') continue;
        const text = typeof ep.text === 'string' ? ep.text.replace(/\r\n/g, '\n').trim() : '';
        const uptoMsgId = typeof ep.uptoMsgId === 'string' ? ep.uptoMsgId.trim() : '';
        if (!text || !uptoMsgId) continue;
        episodes.push({
          id: typeof ep.id === 'string' && ep.id.trim() ? ep.id.trim().slice(0, 48) : `ep-${episodes.length + 1}`,
          uptoMsgId,
          text,
          sourceChars: Math.max(0, Number(ep.sourceChars) || 0),
          createdAt: Math.max(0, Number(ep.createdAt) || 0)
        });
      }
      if (episodes.length === 0) return undefined;
      const lastEp = episodes[episodes.length - 1];
      const uptoMsgId = (typeof raw.uptoMsgId === 'string' && raw.uptoMsgId.trim()) ? raw.uptoMsgId.trim() : lastEp.uptoMsgId;
      const totalSourceChars = Math.max(
        0,
        Number(raw.sourceChars) || episodes.reduce((acc, e) => acc + (Number(e.sourceChars) || 0), 0)
      );
      return {
        version: 2,
        uptoMsgId,
        sourceChars: totalSourceChars,
        updatedAt: Math.max(0, Number(raw.updatedAt) || lastEp.createdAt || 0),
        episodes
      };
    }

    // Legacy v1 single-text summary -> seamlessly represented as 1 episode in v2
    const legacyText = typeof raw.text === 'string' ? raw.text.replace(/\r\n/g, '\n').trim() : '';
    const legacyUpto = typeof raw.uptoMsgId === 'string' ? raw.uptoMsgId.trim() : '';
    if (!legacyText || !legacyUpto) return undefined;
    const srcChars = Math.max(0, Number(raw.sourceChars) || 0);
    const updAt = Math.max(0, Number(raw.updatedAt) || 0);
    return {
      version: 2,
      uptoMsgId: legacyUpto,
      sourceChars: srcChars,
      updatedAt: updAt,
      episodes: [{
        id: 'ep-1',
        uptoMsgId: legacyUpto,
        text: legacyText,
        sourceChars: srcChars,
        createdAt: updAt
      }]
    };
  }

  function getChatSummaryPlainText(summary) {
    const norm = normalizeChatSummary(summary);
    if (!norm || !Array.isArray(norm.episodes) || norm.episodes.length === 0) return '';
    if (norm.episodes.length === 1) return norm.episodes[0].text;
    return norm.episodes
      .map((ep, idx) => `— Episode ${idx + 1} —\n${ep.text}`)
      .join('\n\n');
  }

  function normalizeChatMemoryFields(chat) {
    if (!chat || typeof chat !== 'object') return chat;
    const ref = normalizeChatReference(chat.reference);
    if (ref) chat.reference = ref;
    else delete chat.reference;

    const anchor = normalizeChatAnchor(chat.anchor);
    if (anchor) chat.anchor = anchor;
    else delete chat.anchor;

    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    if (wd) chat.workingDoc = wd;
    else delete chat.workingDoc;

    const dirs = normalizeChatDirectives(chat.directives);
    if (dirs.length > 0) chat.directives = dirs;
    else delete chat.directives;

    const sum = normalizeChatSummary(chat.summary);
    if (sum) chat.summary = sum;
    else if (chat.summary) delete chat.summary;

    const forkedFrom = typeof chat.forkedFrom === 'string' && chat.forkedFrom.trim()
      ? chat.forkedFrom.trim().slice(0, 64)
      : '';
    if (forkedFrom) chat.forkedFrom = forkedFrom;
    else delete chat.forkedFrom;

    return chat;
  }

  function sanitizeChatForDB(chat, messagesOverride = null) {
    const cleanSummary = normalizeChatSummary(chat.summary);
    const cleanReference = normalizeChatReference(chat.reference);
    const cleanAnchor = normalizeChatAnchor(chat.anchor);
    const cleanWorkingDoc = normalizeChatWorkingDoc(chat.workingDoc);
    const cleanDirectives = normalizeChatDirectives(chat.directives);
    const cleanForkedFrom = typeof chat.forkedFrom === 'string' && chat.forkedFrom.trim()
      ? chat.forkedFrom.trim().slice(0, 64)
      : undefined;

    const cleanArchiveMeta = normalizeArchiveMeta(chat.archiveMeta);
    let archivedCount = 0;
    let archivedTextBytes = 0;
    for (let i = 0; i < cleanArchiveMeta.length; i++) {
      archivedCount += cleanArchiveMeta[i].count;
      archivedTextBytes += cleanArchiveMeta[i].bytes;
    }

    const srcMsgs = Array.isArray(messagesOverride) ? messagesOverride : (chat.messages || []);

    return {
      id: chat.id,
      title: chat.title,
      date: chat.date,
      pinned: Boolean(chat.pinned),
      folderId: typeof chat.folderId === 'string' && chat.folderId.trim() ? chat.folderId.trim() : null,
      color: typeof chat.color === 'string' && chat.color.trim() ? chat.color.trim().slice(0, 32) : null,
      hidden: Boolean(chat.hidden),
      meta: chat.meta && typeof chat.meta === 'object' ? chat.meta : undefined,
      updatedAt: typeof chat.updatedAt === 'number' && Number.isFinite(chat.updatedAt) && chat.updatedAt > 0 ? chat.updatedAt : undefined,
      lastApiAt: typeof chat.lastApiAt === 'number' && Number.isFinite(chat.lastApiAt) && chat.lastApiAt > 0 ? chat.lastApiAt : undefined,
      reference: cleanReference,
      anchor: cleanAnchor || undefined,
      workingDoc: cleanWorkingDoc,
      directives: cleanDirectives.length > 0 ? cleanDirectives : undefined,
      forkedFrom: cleanForkedFrom,
      summary: cleanSummary,
      order: typeof chat.order === 'number' ? chat.order : 0,
      archivedCount: archivedCount > 0 ? archivedCount : undefined,
      archiveChunkCount: cleanArchiveMeta.length > 0 ? cleanArchiveMeta.length : undefined,
      archivedTextBytes: archivedTextBytes > 0 ? archivedTextBytes : undefined,
      archiveMeta: cleanArchiveMeta.length > 0 ? cleanArchiveMeta : undefined,
      messages: srcMsgs.map(sanitizeMessageForDB).filter(Boolean)
    };
  }

  function hasActiveStreamingMsgInChat(chat) {
    if (!chat || !Array.isArray(chat.messages)) return false;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m && (m.streaming || m.liveThinking)) return true;
    }
    return false;
  }

  function persistChat(chat) {
    if (!chat || !chat.id) return Promise.resolve(false);
    invalidateHistoryCatalog();
    const chatId = chat.id;
    const prevMeta = normalizeArchiveMeta(chat.archiveMeta);
    const oldChunkCount = prevMeta.length;
    const startChunk = getChatLoadedStartChunk(chat);
    const rawMsgs = Array.isArray(chat.messages) ? chat.messages : [];

    // Case 1: Archive chunks [startChunk .. oldChunkCount-1] are currently loaded in RAM inside chat.messages
    if (startChunk < oldChunkCount) {
      const allClean = rawMsgs.map(sanitizeMessageForDB).filter(Boolean);
      const tailClean = allClean.length > CHAT_TAIL_LIMIT
        ? allClean.slice(allClean.length - CHAT_TAIL_LIMIT)
        : allClean;
      const toArchive = allClean.length > CHAT_TAIL_LIMIT
        ? allClean.slice(0, allClean.length - CHAT_TAIL_LIMIT)
        : [];

      const nextMeta = prevMeta.slice(0, startChunk);
      const putChunks = [];
      for (let off = 0; off < toArchive.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
        const slice = toArchive.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
        const chunkIdx = nextMeta.length;
        nextMeta.push(buildArchiveMetaEntry(slice, chat));
        putChunks.push({
          key: makeArchiveChunkKey(chatId, chunkIdx),
          chatId,
          chunkIndex: chunkIdx,
          messages: slice
        });
      }

      const deleteKeys = [];
      for (let k = nextMeta.length; k < oldChunkCount; k++) {
        deleteKeys.push(makeArchiveChunkKey(chatId, k));
      }

      chat.archiveMeta = nextMeta;
      syncChatArchiveFields(chat);
      chat._loadedArchiveStartChunk = Math.min(startChunk, nextMeta.length);

      const chatRecord = sanitizeChatForDB(chat, tailClean);
      return enqueueChatDbOp(chatId, async () => {
        try {
          const db = await openDB();
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
            const archStore = tx.objectStore('chatArchive');
            const chatStore = tx.objectStore('chats');
            for (let i = 0; i < putChunks.length; i++) archStore.put(putChunks[i]);
            for (let i = 0; i < deleteKeys.length; i++) archStore.delete(deleteKeys[i]);
            chatStore.put(chatRecord);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
          });
        } catch (_) {
          return false;
        }
      });
    }

    // Case 2: At-rest tail overflow (> 25 msgs) -> atomically append overflow to chatArchive and trim RAM tail to 25
    const editingInChat = Boolean(state.editingMsgId && rawMsgs.some((m) => m && m.id === state.editingMsgId));
    if (rawMsgs.length > CHAT_TAIL_LIMIT && !hasActiveStreamingMsgInChat(chat) && !editingInChat) {
      const cut = rawMsgs.length - CHAT_TAIL_LIMIT;
      const overflowClean = rawMsgs.slice(0, cut).map(sanitizeMessageForDB).filter(Boolean);
      const tailLive = rawMsgs.slice(cut);
      const nextMeta = prevMeta.slice();

      let appendChunkIdx = -1;
      let appendMsgs = [];
      let rest = overflowClean;

      if (nextMeta.length > 0 && nextMeta[nextMeta.length - 1].count < CHAT_ARCHIVE_CHUNK_SIZE) {
        const lastIdx = nextMeta.length - 1;
        const room = CHAT_ARCHIVE_CHUNK_SIZE - nextMeta[lastIdx].count;
        appendMsgs = overflowClean.slice(0, room);
        rest = overflowClean.slice(room);
        appendChunkIdx = lastIdx;
        const addEntry = buildArchiveMetaEntry(appendMsgs, chat);
        nextMeta[lastIdx] = {
          count: nextMeta[lastIdx].count + addEntry.count,
          bytes: nextMeta[lastIdx].bytes + addEntry.bytes,
          mediaRefs: mergeMediaRefsLists(nextMeta[lastIdx].mediaRefs, addEntry.mediaRefs)
        };
      }

      const freshChunks = [];
      for (let off = 0; off < rest.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
        const slice = rest.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
        const chunkIdx = nextMeta.length;
        nextMeta.push(buildArchiveMetaEntry(slice, chat));
        freshChunks.push({
          key: makeArchiveChunkKey(chatId, chunkIdx),
          chatId,
          chunkIndex: chunkIdx,
          messages: slice
        });
      }

      chat.messages = tailLive;
      chat.archiveMeta = nextMeta;
      syncChatArchiveFields(chat);
      chat._loadedArchiveStartChunk = nextMeta.length;

      const chatRecord = sanitizeChatForDB(chat, tailLive);
      return enqueueChatDbOp(chatId, async () => {
        try {
          const db = await openDB();
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
            const archStore = tx.objectStore('chatArchive');
            const chatStore = tx.objectStore('chats');

            const writeFreshAndChat = () => {
              for (let i = 0; i < freshChunks.length; i++) archStore.put(freshChunks[i]);
              chatStore.put(chatRecord);
            };

            if (appendChunkIdx >= 0 && appendMsgs.length > 0) {
              const targetKey = makeArchiveChunkKey(chatId, appendChunkIdx);
              const getReq = archStore.get(targetKey);
              getReq.onsuccess = () => {
                const existing = getReq.result;
                const mergedMsgs = (existing && Array.isArray(existing.messages) ? existing.messages : []).concat(appendMsgs);
                archStore.put({
                  key: targetKey,
                  chatId,
                  chunkIndex: appendChunkIdx,
                  messages: mergedMsgs
                });
                writeFreshAndChat();
              };
              getReq.onerror = () => reject(getReq.error);
            } else {
              writeFreshAndChat();
            }

            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
          });
        } catch (_) {
          return false;
        }
      });
    }

    // Case 3: Standard tail save (<= 25 messages or mid-stream)
    chat.archiveMeta = prevMeta;
    syncChatArchiveFields(chat);
    const chatRecord = sanitizeChatForDB(chat);
    return enqueueChatDbOp(chatId, () => idbPut('chats', chatRecord));
  }

  function buildChatArchiveRecordsFromMessages(chatId, fullMessages, chatMetaHint = null) {
    const cleanAll = (Array.isArray(fullMessages) ? fullMessages : [])
      .map(sanitizeMessageForDB)
      .filter(Boolean);
    const tailMessages = cleanAll.length > CHAT_TAIL_LIMIT
      ? cleanAll.slice(cleanAll.length - CHAT_TAIL_LIMIT)
      : cleanAll;
    const toArchive = cleanAll.length > CHAT_TAIL_LIMIT
      ? cleanAll.slice(0, cleanAll.length - CHAT_TAIL_LIMIT)
      : [];

    const archiveMeta = [];
    const archiveRecords = [];
    let archivedCount = 0;
    let archivedTextBytes = 0;

    for (let off = 0; off < toArchive.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
      const slice = toArchive.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
      const chunkIdx = archiveMeta.length;
      const metaEntry = buildArchiveMetaEntry(slice, chatMetaHint);
      archiveMeta.push(metaEntry);
      archivedCount += metaEntry.count;
      archivedTextBytes += metaEntry.bytes;
      archiveRecords.push({
        key: makeArchiveChunkKey(chatId, chunkIdx),
        chatId,
        chunkIndex: chunkIdx,
        messages: slice
      });
    }

    return {
      tailMessages,
      archiveMeta,
      archiveRecords,
      archivedCount,
      archiveChunkCount: archiveMeta.length,
      archivedTextBytes
    };
  }

  async function loadChatArchiveChunk(chatId, chunkIndex) {
    if (!chatId || chunkIndex < 0) return [];
    await waitForChatPersistence(chatId);
    const rec = await idbGet('chatArchive', makeArchiveChunkKey(chatId, chunkIndex));
    return rec && Array.isArray(rec.messages) ? rec.messages : [];
  }

  async function loadPreviousArchiveChunk(chat) {
    if (!chat || !chat.id) return { loadedCount: 0, messages: [], remainingCount: 0, chunkIndex: -1 };
    await waitForChatPersistence(chat.id);
    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    if (startChunk <= 0 || meta.length === 0) {
      return { loadedCount: 0, messages: [], remainingCount: 0, chunkIndex: -1 };
    }
    const targetChunk = startChunk - 1;
    const rec = await idbGet('chatArchive', makeArchiveChunkKey(chat.id, targetChunk));
    const chunkMsgs = rec && Array.isArray(rec.messages) ? rec.messages : [];

    if (getChatLoadedStartChunk(chat) !== startChunk) {
      return { loadedCount: 0, messages: [], remainingCount: getChatUnloadedCount(chat), chunkIndex: targetChunk };
    }

    const existingIds = new Set((chat.messages || []).map((m) => m && m.id).filter(Boolean));
    const fresh = chunkMsgs.filter((m) => m && (!m.id || !existingIds.has(m.id)));
    chat.messages = fresh.concat(chat.messages || []);
    chat._loadedArchiveStartChunk = targetChunk;

    return {
      loadedCount: fresh.length,
      messages: fresh,
      remainingCount: getChatUnloadedCount(chat),
      chunkIndex: targetChunk
    };
  }

  async function loadArchiveDownToChunk(chat, targetChunkIdx) {
    if (!chat || !chat.id) return 0;
    const want = Math.max(0, Math.floor(Number(targetChunkIdx) || 0));
    let totalLoaded = 0;
    while (getChatLoadedStartChunk(chat) > want) {
      const res = await loadPreviousArchiveChunk(chat);
      if (!res || res.chunkIndex < 0) break;
      totalLoaded += res.loadedCount;
    }
    return totalLoaded;
  }

  async function readArchiveChunkRange(chatId, fromChunk, toChunk) {
    if (!chatId || toChunk < fromChunk) return [];
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return [];
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const range = typeof IDBKeyRange !== 'undefined'
          ? IDBKeyRange.bound(makeArchiveChunkKey(chatId, fromChunk), makeArchiveChunkKey(chatId, toChunk))
          : null;
        const out = [];
        const req = range ? store.openCursor(range) : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && val.chunkIndex >= fromChunk && val.chunkIndex <= toChunk && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) out.push(val.messages[i]);
            }
            cur.continue();
          } else {
            resolve(out);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function loadFullChatMessages(chat) {
    if (!chat || !chat.id) return [];
    await waitForChatPersistence(chat.id);
    const startChunk = getChatLoadedStartChunk(chat);
    const tailMsgs = Array.isArray(chat.messages) ? chat.messages.slice() : [];
    if (startChunk <= 0) return tailMsgs;
    const unloadedMsgs = await readArchiveChunkRange(chat.id, 0, startChunk - 1);
    return unloadedMsgs.concat(tailMsgs);
  }

  async function loadChatMessagesSlice(chat, opts = null) {
    if (!chat || !chat.id) return { total: 0, startIdx: 0, endIdx: 0, messages: [] };
    await waitForChatPersistence(chat.id);
    const o = opts && typeof opts === 'object' ? opts : {};
    const hasAround = Number.isFinite(Number(o.aroundMsg)) && Number(o.aroundMsg) >= 1;
    const defaultLimit = hasAround ? 7 : 24;
    const limit = Math.max(1, Math.min(80, Math.round(Number(o.limit) || defaultLimit)));
    const offset = Math.max(0, Math.round(Number(o.offset) || 0));
    const fromEnd = o.fromEnd !== false;

    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    const loadedMsgs = Array.isArray(chat.messages) ? chat.messages : [];
    const unloadedCount = getChatUnloadedCount(chat);
    const total = unloadedCount + loadedMsgs.length;
    if (total === 0) return { total: 0, startIdx: 0, endIdx: 0, messages: [] };

    let startIdx = 0;
    let endIdx = 0;
    if (hasAround) {
      const targetIdx = Math.max(0, Math.min(total - 1, Math.round(Number(o.aroundMsg)) - 1));
      const halfBefore = Math.floor((limit - 1) / 2);
      startIdx = Math.max(0, Math.min(Math.max(0, total - limit), targetIdx - halfBefore));
      endIdx = Math.min(total, startIdx + limit);
    } else if (fromEnd) {
      endIdx = Math.max(0, total - offset);
      startIdx = Math.max(0, endIdx - limit);
    } else {
      startIdx = Math.min(total, offset);
      endIdx = Math.min(total, startIdx + limit);
    }

    if (endIdx <= startIdx) return { total, startIdx, endIdx, messages: [] };

    if (startIdx >= unloadedCount) {
      return {
        total,
        startIdx,
        endIdx,
        messages: loadedMsgs.slice(startIdx - unloadedCount, endIdx - unloadedCount)
      };
    }

    const archEnd = Math.min(endIdx, unloadedCount);
    let cursor = 0;
    let firstChunk = -1;
    let lastChunk = -1;
    let firstChunkOffset = 0;
    for (let i = 0; i < startChunk; i++) {
      const cnt = Number(meta[i] && meta[i].count) || 0;
      const chunkEnd = cursor + cnt;
      if (chunkEnd > startIdx && cursor < archEnd) {
        if (firstChunk === -1) {
          firstChunk = i;
          firstChunkOffset = cursor;
        }
        lastChunk = i;
      }
      cursor = chunkEnd;
    }

    const combined = [];
    if (firstChunk !== -1 && lastChunk >= firstChunk) {
      const archMsgs = await readArchiveChunkRange(chat.id, firstChunk, lastChunk);
      const localStart = Math.max(0, startIdx - firstChunkOffset);
      const localEnd = Math.min(archMsgs.length, archEnd - firstChunkOffset);
      for (let i = localStart; i < localEnd; i++) combined.push(archMsgs[i]);
    }
    if (endIdx > unloadedCount) {
      const tailSlice = loadedMsgs.slice(0, endIdx - unloadedCount);
      for (let i = 0; i < tailSlice.length; i++) combined.push(tailSlice[i]);
    }

    return { total, startIdx, endIdx, messages: combined };
  }

  function trimChatToTail(chat) {
    if (!chat || !Array.isArray(chat.messages)) return 0;
    if (chat.id === state.generatingChatId && state.generatingMsgId) return 0;
    if (state.editingMsgId && chat.messages.some((m) => m && m.id === state.editingMsgId)) return 0;

    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    if (startChunk >= meta.length) return 0;

    let loadedArchiveCount = 0;
    for (let i = startChunk; i < meta.length; i++) {
      loadedArchiveCount += Number(meta[i] && meta[i].count) || 0;
    }

    let trimmed = 0;
    if (loadedArchiveCount > 0 && chat.messages.length >= loadedArchiveCount) {
      chat.messages = chat.messages.slice(loadedArchiveCount);
      trimmed = loadedArchiveCount;
    } else if (chat.messages.length > CHAT_TAIL_LIMIT) {
      trimmed = chat.messages.length - CHAT_TAIL_LIMIT;
      chat.messages = chat.messages.slice(-CHAT_TAIL_LIMIT);
    }
    chat._loadedArchiveStartChunk = meta.length;
    return trimmed;
  }

  function trimAllChatsToTail(excludeChatId = null) {
    let totalTrimmed = 0;
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || (excludeChatId && c.id === excludeChatId)) continue;
      totalTrimmed += trimChatToTail(c);
    }
    return totalTrimmed;
  }

  async function deleteChatArchive(chatId) {
    if (!chatId) return true;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return true;
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('chatArchive', 'readwrite');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        if (idx && typeof IDBKeyRange !== 'undefined') {
          const req = idx.openKeyCursor(IDBKeyRange.only(chatId));
          req.onsuccess = (ev) => {
            const cur = ev.target && ev.target.result;
            if (cur) {
              store.delete(cur.primaryKey);
              cur.continue();
            }
          };
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function migrateLongChatsToArchive() {
    if (!state.hydrated) return { migratedChats: 0, archivedMessages: 0 };
    const chats = Array.isArray(state.chats) ? state.chats : [];
    let migratedChats = 0;
    let archivedMessages = 0;
    for (let i = 0; i < chats.length; i++) {
      const chat = chats[i];
      if (!chat || !chat.id || !Array.isArray(chat.messages)) continue;
      syncChatArchiveFields(chat);
      if (chat.messages.length > CHAT_TAIL_LIMIT && !hasLoadedArchiveInRam(chat)) {
        const overflow = chat.messages.length - CHAT_TAIL_LIMIT;
        await persistChat(chat);
        migratedChats += 1;
        archivedMessages += overflow;
      }
    }
    return { migratedChats, archivedMessages };
  }

  function messageMatchesArchiveQuery(m, needleLower) {
    if (!m || typeof m !== 'object') return false;
    let raw = '';
    if (typeof m.plainText === 'string' && m.plainText) raw = m.plainText;
    else if (typeof m.text === 'string' && m.text) raw = m.text;
    if (!raw) return false;
    if (m.role === 'assistant' && m.kind !== 'note') {
      raw = stripTtsTagsOutsideCode(raw, false);
    }
    return raw.toLowerCase().includes(needleLower);
  }

  async function findChatIdsMatchingArchiveQuery(query) {
    const needle = String(query || '').trim().toLowerCase();
    const matched = new Set();
    if (!needle) return matched;
    await waitForChatPersistence();
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return matched;
      return await new Promise((resolve) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const req = tx.objectStore('chatArchive').openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId && !matched.has(val.chatId) && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (messageMatchesArchiveQuery(val.messages[i], needle)) {
                  matched.add(val.chatId);
                  break;
                }
              }
            }
            cur.continue();
          } else {
            resolve(matched);
          }
        };
        req.onerror = () => resolve(matched);
      });
    } catch (_) {
      return matched;
    }
  }

  async function findMatchingArchiveChunkIndices(chatId, query) {
    const needle = String(query || '').trim().toLowerCase();
    const hits = [];
    if (!chatId || !needle) return hits;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return hits;
      return await new Promise((resolve) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        const req = (idx && typeof IDBKeyRange !== 'undefined')
          ? idx.openCursor(IDBKeyRange.only(chatId))
          : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (messageMatchesArchiveQuery(val.messages[i], needle)) {
                  hits.push(Number(val.chunkIndex) || 0);
                  break;
                }
              }
            }
            cur.continue();
          } else {
            hits.sort((a, b) => a - b);
            resolve(hits);
          }
        };
        req.onerror = () => resolve(hits);
      });
    } catch (_) {
      return hits;
    }
  }

  async function findArchiveChunkIndexForMessageId(chatId, msgId) {
    if (!chatId || !msgId) return -1;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return -1;
      return await new Promise((resolve) => {
        let foundChunk = -1;
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        const req = (idx && typeof IDBKeyRange !== 'undefined')
          ? idx.openCursor(IDBKeyRange.only(chatId))
          : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (val.messages[i] && val.messages[i].id === msgId) {
                  foundChunk = Number(val.chunkIndex) || 0;
                  resolve(foundChunk);
                  return;
                }
              }
            }
            cur.continue();
          } else {
            resolve(foundChunk);
          }
        };
        req.onerror = () => resolve(-1);
      });
    } catch (_) {
      return -1;
    }
  }

  function sanitizeFolderForDB(folder) {
    if (!folder || typeof folder !== 'object' || !folder.id) return null;
    const id = String(folder.id).trim();
    if (!id) return null;
    const name = typeof folder.name === 'string' && folder.name.trim()
      ? folder.name.trim().slice(0, 64)
      : 'New Folder';
    const rawParent = typeof folder.parentId === 'string' ? folder.parentId.trim() : '';
    const parentId = rawParent && rawParent !== id ? rawParent : null;
    return {
      id,
      name,
      parentId,
      pinned: Boolean(folder.pinned),
      color: typeof folder.color === 'string' && folder.color.trim() ? folder.color.trim().slice(0, 32) : null,
      hidden: Boolean(folder.hidden),
      order: typeof folder.order === 'number' && Number.isFinite(folder.order) ? folder.order : 0,
      updatedAt: typeof folder.updatedAt === 'number' && Number.isFinite(folder.updatedAt) && folder.updatedAt > 0
        ? folder.updatedAt
        : undefined,
      meta: folder.meta && typeof folder.meta === 'object' ? folder.meta : undefined
    };
  }

  function persistFolders() {
    invalidateHistoryCatalog();
    const clean = (Array.isArray(state.folders) ? state.folders : [])
      .map(sanitizeFolderForDB)
      .filter(Boolean);
    idbPut('kv', { key: 'folders', value: clean });
  }

  function pruneUsageLog24h() {
    const cutoff = Date.now() - 25 * 60 * 60 * 1000;
    state.usageLog = (state.usageLog || []).filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff);
  }

  function hasGeminiAiStudioKey() {
    const entries = normalizeCustomProviderEntries(state.customProviderKeys);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || !e.apiKey) continue;
      if (detectCustomApiProvider(e.apiKey, 'auto', e.url) === 'gemini') return true;
    }
    const personas = Array.isArray(state.personas) ? state.personas : [];
    for (let i = 0; i < personas.length; i++) {
      const p = personas[i];
      if (!p || !p.customModelEnabled || !p.customApiEnabled) continue;
      const key = String(p.customApiKey || '').trim();
      const url = normalizeEndpointUrl(p.customApiUrl || '');
      if (key && detectCustomApiProvider(key, p.customApiProvider || 'auto', url) === 'gemini') return true;
    }
    return false;
  }

  function getPacificMidnightResetInfo(nowMs = Date.now()) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    try {
      const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
      });
      const getParts = (ms) => {
        const out = {};
        dtf.formatToParts(new Date(ms)).forEach((p) => {
          if (p.type !== 'literal') out[p.type] = Number(p.value);
        });
        return out;
      };
      const cur = getParts(now);
      const elapsedSec = (cur.hour % 24) * 3600 + cur.minute * 60 + cur.second;
      let dayStartMs = now - elapsedSec * 1000;
      dayStartMs -= (dayStartMs % 1000);
      // Re-align across DST transition hours if needed
      const checkStart = getParts(dayStartMs);
      if (checkStart.hour === 1) dayStartMs -= 3600 * 1000;
      else if (checkStart.hour === 23) dayStartMs += 3600 * 1000;

      // Find next PT midnight (23h, 24h, or 25h away on DST days)
      let nextResetMs = dayStartMs + 24 * 3600 * 1000;
      const checkNext = getParts(nextResetMs);
      if (checkNext.hour === 1) nextResetMs -= 3600 * 1000;
      else if (checkNext.hour === 23) nextResetMs += 3600 * 1000;

      const diffMs = Math.max(0, nextResetMs - now);
      const totalMinutes = Math.ceil(diffMs / 60000);
      const hours = Math.floor(totalMinutes / 60);
      const mins = totalMinutes % 60;
      return {
        dayStartMs,
        nextResetMs,
        countdownHHMM: `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
      };
    } catch (_) {
      const offsetMs = 8 * 3600 * 1000;
      const shifted = now - offsetMs;
      const dayStartMs = shifted - (shifted % (24 * 3600 * 1000)) + offsetMs;
      const nextResetMs = dayStartMs + 24 * 3600 * 1000;
      const totalMinutes = Math.ceil(Math.max(0, nextResetMs - now) / 60000);
      return {
        dayStartMs,
        nextResetMs,
        countdownHHMM: `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`
      };
    }
  }

  function recordGeminiQuotaLimit(modelId, patch) {
    const cleanId = String(modelId || '').trim().replace(/^models\//i, '');
    if (!cleanId || !patch || typeof patch !== 'object') return null;
    if (!state.geminiQuotas || typeof state.geminiQuotas !== 'object') {
      state.geminiQuotas = {};
    }
    const prev = state.geminiQuotas[cleanId] || {};
    const next = Object.assign({}, prev, { updatedAt: Date.now() });
    if (typeof patch.rpmLimit === 'number' && Number.isFinite(patch.rpmLimit) && patch.rpmLimit >= 0) {
      next.rpmLimit = Math.round(patch.rpmLimit);
    }
    if (typeof patch.tpmLimit === 'number' && Number.isFinite(patch.tpmLimit) && patch.tpmLimit >= 0) {
      next.tpmLimit = Math.round(patch.tpmLimit);
    }
    if (typeof patch.rpdLimit === 'number' && Number.isFinite(patch.rpdLimit) && patch.rpdLimit >= 0) {
      next.rpdLimit = Math.round(patch.rpdLimit);
    }
    if (typeof patch.retryAfterMs === 'number' && Number.isFinite(patch.retryAfterMs) && patch.retryAfterMs > Date.now()) {
      next.retryAfterMs = Math.round(patch.retryAfterMs);
    }
    state.geminiQuotas[cleanId] = next;
    idbPut('kv', { key: 'geminiQuotas', value: state.geminiQuotas });
    return next;
  }

  function parseGeminiQuotaError(rawDetail, fallbackModelId = '') {
    const text = String(rawDetail || '').trim();
    if (!text) return null;

    let detectedModel = String(fallbackModelId || '').trim().replace(/^models\//i, '');
    let rpmLimit = null;
    let tpmLimit = null;
    let rpdLimit = null;
    let retryAfterSec = null;

    const classifyViolation = (quotaId, quotaMetric, rawVal) => {
      const n = Number(rawVal);
      if (!Number.isFinite(n) || n < 0) return;
      const sig = `${String(quotaId || '')} ${String(quotaMetric || '')}`.toLowerCase();
      if (sig.includes('perday') || sig.includes('per_day') || sig.includes('daily')) {
        rpdLimit = n;
      } else if (sig.includes('token') || sig.includes('tpm')) {
        tpmLimit = n;
      } else if (sig.includes('request') || sig.includes('perminute') || sig.includes('per_minute') || sig.includes('rpm')) {
        rpmLimit = n;
      }
    };

    // 1. Try structured JSON details (QuotaFailure / RetryInfo) if raw JSON was preserved
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const errObj = Array.isArray(parsed) ? (parsed[0] && parsed[0].error) : (parsed && parsed.error) || parsed;
        const details = errObj && Array.isArray(errObj.details) ? errObj.details : [];
        details.forEach((d) => {
          if (!d || typeof d !== 'object') return;
          if (Array.isArray(d.violations)) {
            d.violations.forEach((v) => {
              if (!v || typeof v !== 'object') return;
              if (v.quotaDimensions && v.quotaDimensions.model && !detectedModel) {
                detectedModel = String(v.quotaDimensions.model).trim().replace(/^models\//i, '');
              }
              classifyViolation(v.quotaId, v.quotaMetric, v.quotaValue);
            });
          }
          if (typeof d.retryDelay === 'string') {
            const rm = d.retryDelay.match(/(\d+(?:\.\d+)?)/);
            if (rm) retryAfterSec = parseFloat(rm[1]);
          }
        });
      } catch (_) {}
    }

    // 2. Plain-text regex extraction (Google's standard human-readable 429 message format)
    const modelM = text.match(/\bmodel:\s*([A-Za-z0-9._:/-]+)/i);
    if (modelM && modelM[1]) {
      detectedModel = modelM[1].trim().replace(/^models\//i, '').replace(/[.,;)]+$/, '');
    }
    const retryM = text.match(/(?:retry\s+in|retryDelay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s\b/i);
    if (retryM && retryM[1]) {
      const sec = parseFloat(retryM[1]);
      if (Number.isFinite(sec) && sec > 0) retryAfterSec = sec;
    }

    const lineMatches = text.match(/Quota exceeded for metric:[^\n]+/gi) || [];
    lineMatches.forEach((line) => {
      const limM = line.match(/\blimit:\s*([\d,]+)/i);
      if (!limM) return;
      const val = Number(limM[1].replace(/,/g, ''));
      const lowerLine = line.toLowerCase();
      if (lowerLine.includes('per_day') || lowerLine.includes('perday') || lowerLine.includes('daily')) {
        rpdLimit = val;
      } else if (lowerLine.includes('token')) {
        tpmLimit = val;
      } else if (lowerLine.includes('request')) {
        rpmLimit = val;
      }
    });

    if (rpmLimit === null && tpmLimit === null && rpdLimit === null) {
      const genericLimM = text.match(/\blimit:\s*([\d,]+)/i);
      if (genericLimM) {
        classifyViolation('', text, genericLimM[1].replace(/,/g, ''));
      }
    }

    if (!detectedModel || (rpmLimit === null && tpmLimit === null && rpdLimit === null && retryAfterSec === null)) {
      return null;
    }

    const patch = {};
    if (rpmLimit !== null) patch.rpmLimit = rpmLimit;
    if (tpmLimit !== null) patch.tpmLimit = tpmLimit;
    if (rpdLimit !== null) patch.rpdLimit = rpdLimit;
    if (retryAfterSec !== null) patch.retryAfterMs = Date.now() + Math.round(retryAfterSec * 1000);
    recordGeminiQuotaLimit(detectedModel, patch);
    return Object.assign({ modelId: detectedModel, retryAfterSec }, patch);
  }

  function recordUsageEntry(entry) {
    if (!entry) return;
    pruneUsageLog24h();
    state.usageLog.push(Object.assign({ ts: Date.now() }, entry));
    idbPut('kv', { key: 'usageLog', value: state.usageLog });
  }

  function normalizeResetTimestampMs(rawReset) {
    if (rawReset === null || rawReset === undefined || rawReset === '') return null;
    const n = Number(rawReset);
    if (!Number.isFinite(n) || n <= 0) return null;
    // OpenRouter may send epoch seconds (< 1e12) or epoch milliseconds (>= 1e12)
    return n < 1e12 ? Math.round(n * 1000) : Math.round(n);
  }

  function captureRateLimitHeaders(headers, modelId = null) {
    if (!headers || !headers.get) return;
    const limit = headers.get('x-ratelimit-limit');
    const remaining = headers.get('x-ratelimit-remaining');
    const reset = headers.get('x-ratelimit-reset');
    if (limit !== null || remaining !== null || reset !== null) {
      const info = {
        limit: limit !== null && limit !== '' && Number.isFinite(Number(limit)) ? Number(limit) : null,
        remaining: remaining !== null && remaining !== '' && Number.isFinite(Number(remaining)) ? Number(remaining) : null,
        resetMs: normalizeResetTimestampMs(reset),
        updatedAt: Date.now()
      };
      state.rateLimitInfo = info;
      idbPut('kv', { key: 'rateLimitInfo', value: state.rateLimitInfo });

      if (modelId) {
        state.modelRateLimits[modelId] = info;
        idbPut('kv', { key: 'modelRateLimits', value: state.modelRateLimits });
      }
    }
  }


  /* =========================================================================
     ERROR LOG (PERSISTED IN IDB KV + GLOBAL ERROR LISTENERS)
     ========================================================================= */
  const ERROR_LOG_KV_KEY = 'errorLog';
  const ERROR_LOG_MAX_ENTRIES = 80;
  const ERROR_LOG_MAX_MSG_CHARS = 500;
  const ERROR_LOG_MAX_DETAIL_CHARS = 320;
  let errorLogLoaded = false;
  let errorLogLoadPromise = null;

  function normalizeErrorLogEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const msg = String(raw.message || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_MSG_CHARS);
    if (!msg) return null;
    const ts = Number(raw.ts);
    const src = String(raw.source || 'App').replace(/[^A-Za-z0-9_\- ]/g, '').trim().slice(0, 24) || 'App';
    const detail = String(raw.detail || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_DETAIL_CHARS);
    return {
      ts: Number.isFinite(ts) && ts > 0 ? Math.round(ts) : Date.now(),
      source: src,
      message: msg,
      detail
    };
  }

  function normalizeErrorLog(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    for (let i = 0; i < rawList.length; i++) {
      const entry = normalizeErrorLogEntry(rawList[i]);
      if (entry) out.push(entry);
    }
    if (out.length > ERROR_LOG_MAX_ENTRIES) {
      return out.slice(out.length - ERROR_LOG_MAX_ENTRIES);
    }
    return out;
  }

  function persistErrorLog() {
    if (!Array.isArray(state.errorLog)) state.errorLog = [];
    if (state.errorLog.length > ERROR_LOG_MAX_ENTRIES) {
      state.errorLog = state.errorLog.slice(state.errorLog.length - ERROR_LOG_MAX_ENTRIES);
    }
    idbPut('kv', { key: ERROR_LOG_KV_KEY, value: state.errorLog });
  }

  async function loadErrorLog() {
    if (errorLogLoaded) return state.errorLog || [];
    if (errorLogLoadPromise) return errorLogLoadPromise;
    errorLogLoadPromise = (async () => {
      try {
        const rec = await idbGet('kv', ERROR_LOG_KV_KEY);
        const stored = normalizeErrorLog(rec && rec.value);
        const current = normalizeErrorLog(state.errorLog);
        if (stored.length > 0 || current.length > 0) {
          const merged = stored.slice();
          const seen = new Set(merged.map((e) => `${e.ts}|${e.source}|${e.message}`));
          current.forEach((e) => {
            const sig = `${e.ts}|${e.source}|${e.message}`;
            if (!seen.has(sig)) {
              seen.add(sig);
              merged.push(e);
            }
          });
          merged.sort((a, b) => a.ts - b.ts);
          state.errorLog = merged.slice(-ERROR_LOG_MAX_ENTRIES);
        } else {
          state.errorLog = [];
        }
        errorLogLoaded = true;
        bus.emit('errorlog:updated');
        return state.errorLog;
      } catch (_) {
        errorLogLoaded = true;
        return state.errorLog || [];
      } finally {
        errorLogLoadPromise = null;
      }
    })();
    return errorLogLoadPromise;
  }

  function logError(source, message, detail = '') {
    const cleanMsg = String(message || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_MSG_CHARS);
    if (!cleanMsg) return null;
    const cleanSrc = String(source || 'App').replace(/[^A-Za-z0-9_\- ]/g, '').trim().slice(0, 24) || 'App';
    const cleanDetail = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_DETAIL_CHARS);
    if (!Array.isArray(state.errorLog)) state.errorLog = [];

    const now = Date.now();
    const last = state.errorLog.length > 0 ? state.errorLog[state.errorLog.length - 1] : null;
    if (last && (now - last.ts) <= 2000) {
      const lastLow = last.message.toLowerCase();
      const curLow = cleanMsg.toLowerCase();
      if (lastLow === curLow || lastLow.startsWith(curLow) || curLow.startsWith(lastLow)) {
        return last;
      }
    }

    const entry = {
      ts: now,
      source: cleanSrc,
      message: cleanMsg,
      detail: cleanDetail
    };
    state.errorLog.push(entry);
    if (state.errorLog.length > ERROR_LOG_MAX_ENTRIES) {
      state.errorLog = state.errorLog.slice(state.errorLog.length - ERROR_LOG_MAX_ENTRIES);
    }
    if (errorLogLoaded) {
      persistErrorLog();
    } else {
      loadErrorLog().then(() => persistErrorLog()).catch(() => {});
    }
    bus.emit('errorlog:updated');
    return entry;
  }

  function clearErrorLog() {
    state.errorLog = [];
    errorLogLoaded = true;
    persistErrorLog();
    bus.emit('errorlog:updated');
  }

  function formatErrorLogTimestamp(ts) {
    const d = new Date(Number(ts) || Date.now());
    const pad2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatErrorLogText() {
    const list = Array.isArray(state.errorLog) ? state.errorLog : [];
    const ver = (typeof window !== 'undefined' && window.APP_VERSION) ? window.APP_VERSION : 'unknown';
    const lines = [
      `Bossbucket v${ver} — Error Log`,
      `Exported: ${formatErrorLogTimestamp(Date.now())}`,
      `Entries: ${list.length} / ${ERROR_LOG_MAX_ENTRIES}`,
      ''
    ];
    if (list.length === 0) {
      lines.push('(No errors recorded)');
    } else {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e) continue;
        const det = e.detail ? ` | ${e.detail}` : '';
        lines.push(`[${formatErrorLogTimestamp(e.ts)}] [${e.source || 'App'}] ${e.message}${det}`);
      }
    }
    return lines.join('\n') + '\n';
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('error', (ev) => {
      if (!ev) return;
      const msg = (ev.error && ev.error.message) || ev.message || 'Unhandled runtime error';
      const loc = ev.filename ? `${String(ev.filename).split('/').pop()}:${ev.lineno || 0}` : '';
      logError('Runtime', msg, loc);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      if (!ev) return;
      const reason = ev.reason;
      if (reason && reason.name === 'AbortError') return;
      const msg = (reason && typeof reason === 'object' && reason.message)
        ? reason.message
        : String(reason || 'Unhandled promise rejection');
      logError('Promise', msg);
    });
    setTimeout(() => {
      loadErrorLog().catch(() => {});
    }, 0);
  }


  /* =========================================================================
     CHAT & FOLDER ENTITY FACTORIES & TREE NORMALIZATION
     ========================================================================= */
  function createNewChatObject(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'New Chat';
    const order = typeof o.order === 'number' && Number.isFinite(o.order) ? o.order : state.nextOrder--;
    const chat = {
      id: 'chat-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      title,
      date: typeof o.date === 'string' && o.date ? o.date : formatAbsoluteChatDate(new Date()),
      pinned: Boolean(o.pinned),
      folderId: typeof o.folderId === 'string' && o.folderId.trim() ? o.folderId.trim() : null,
      color: typeof o.color === 'string' && o.color.trim() ? o.color.trim().slice(0, 32) : null,
      hidden: Boolean(o.hidden),
      order,
      messages: Array.isArray(o.messages) ? o.messages : []
    };
    if (o.meta && typeof o.meta === 'object') {
      chat.meta = o.meta;
    }
    if (typeof o.anchor === 'string' && o.anchor.trim()) {
      chat.anchor = normalizeChatAnchor(o.anchor);
    }
    if (o.reference && typeof o.reference === 'object') {
      const ref = normalizeChatReference(o.reference);
      if (ref) chat.reference = ref;
    }
    if (o.workingDoc) {
      const wd = normalizeChatWorkingDoc(o.workingDoc);
      if (wd) chat.workingDoc = wd;
    }
    if (o.directives) {
      const dirs = normalizeChatDirectives(o.directives);
      if (dirs.length > 0) chat.directives = dirs;
    }
    if (typeof o.forkedFrom === 'string' && o.forkedFrom.trim()) {
      chat.forkedFrom = o.forkedFrom.trim().slice(0, 64);
    }
    return chat;
  }

  function createNewFolderObject(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 64) : 'New Folder';
    const now = Date.now();
    const order = typeof o.order === 'number' && Number.isFinite(o.order) ? o.order : state.nextOrder--;
    const folder = {
      id: 'folder-' + now + '-' + Math.floor(Math.random() * 1000),
      name,
      parentId: typeof o.parentId === 'string' && o.parentId.trim() ? o.parentId.trim() : null,
      pinned: Boolean(o.pinned),
      color: typeof o.color === 'string' && o.color.trim() ? o.color.trim().slice(0, 32) : null,
      hidden: Boolean(o.hidden),
      order,
      updatedAt: typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) && o.updatedAt > 0 ? o.updatedAt : now
    };
    if (o.meta && typeof o.meta === 'object') {
      folder.meta = o.meta;
    }
    return folder;
  }

  function isDescendantFolder(folderId, possibleAncestorId) {
    if (!folderId || !possibleAncestorId) return false;
    if (folderId === possibleAncestorId) return true;
    const map = new Map();
    (state.folders || []).forEach((f) => {
      if (f && f.id) map.set(f.id, f);
    });
    const visited = new Set();
    let cur = folderId;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const node = map.get(cur);
      if (!node || !node.parentId) return false;
      if (node.parentId === possibleAncestorId) return true;
      cur = node.parentId;
    }
    return false;
  }

  function getFolderDescendantIds(folderId) {
    const result = new Set();
    if (!folderId) return result;
    const folders = Array.isArray(state.folders) ? state.folders : [];
    const byParent = new Map();
    folders.forEach((f) => {
      if (!f || !f.id) return;
      const pid = f.parentId || null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(f.id);
    });
    const queue = [folderId];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur || result.has(cur)) continue;
      result.add(cur);
      const children = byParent.get(cur);
      if (children) {
        for (let i = 0; i < children.length; i++) {
          if (!result.has(children[i])) queue.push(children[i]);
        }
      }
    }
    return result;
  }

  function getFolderSubtreeStats(folderId) {
    const descIds = getFolderDescendantIds(folderId);
    let chatCount = 0;
    let lastChatMs = 0;
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || !c.folderId || !descIds.has(c.folderId)) continue;
      chatCount += 1;
      const ms = getChatLastPostMs(c);
      if (ms > lastChatMs) lastChatMs = ms;
    }

    let lastFolderMs = 0;
    const folders = Array.isArray(state.folders) ? state.folders : [];
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (!f || !descIds.has(f.id)) continue;
      const ts = (typeof f.updatedAt === 'number' && Number.isFinite(f.updatedAt) && f.updatedAt > 0)
        ? f.updatedAt
        : parseEntityIdTimestampMs(f.id);
      if (ts > lastFolderMs) lastFolderMs = ts;
    }

    return {
      chatCount,
      folderCount: Math.max(0, descIds.size - 1),
      lastPostMs: lastChatMs > 0 ? lastChatMs : lastFolderMs
    };
  }

  function normalizeFoldersTree() {
    const rawList = Array.isArray(state.folders) ? state.folders : [];
    const seenIds = new Set();
    const clean = [];
    let foldersDirty = false;

    for (let i = 0; i < rawList.length; i++) {
      const item = sanitizeFolderForDB(rawList[i]);
      if (!item || seenIds.has(item.id)) {
        foldersDirty = true;
        continue;
      }
      seenIds.add(item.id);
      clean.push(item);
    }

    const folderMap = new Map();
    clean.forEach((f) => folderMap.set(f.id, f));

    // Drop invalid parentId references and break any cycles
    clean.forEach((f) => {
      if (f.parentId && !folderMap.has(f.parentId)) {
        f.parentId = null;
        foldersDirty = true;
        return;
      }
      const visited = new Set([f.id]);
      let cur = f.parentId;
      while (cur) {
        if (visited.has(cur)) {
          f.parentId = null;
          foldersDirty = true;
          break;
        }
        visited.add(cur);
        const parent = folderMap.get(cur);
        cur = parent ? parent.parentId : null;
      }
    });

    state.folders = clean;
    sortFoldersPinnedFirst();

    // Clean orphan folderId on chats
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (c && c.folderId && !folderMap.has(c.folderId)) {
        c.folderId = null;
        persistChat(c);
      }
    }

    // Ensure nextOrder stays strictly below every existing order
    let minOrder = 0;
    for (let i = 0; i < chats.length; i++) {
      const ord = Number(chats[i] && chats[i].order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    }
    for (let i = 0; i < clean.length; i++) {
      const ord = Number(clean[i].order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    }
    if (!Number.isFinite(state.nextOrder) || state.nextOrder >= minOrder) {
      state.nextOrder = minOrder - 1;
    }

    if (state.expandedFolderIds && typeof state.expandedFolderIds.forEach === 'function') {
      Array.from(state.expandedFolderIds).forEach((fid) => {
        if (!folderMap.has(fid)) state.expandedFolderIds.delete(fid);
      });
    }
    if (state.selectedFolderIds && typeof state.selectedFolderIds.forEach === 'function') {
      Array.from(state.selectedFolderIds).forEach((fid) => {
        if (!folderMap.has(fid)) state.selectedFolderIds.delete(fid);
      });
    }

    if (foldersDirty) {
      persistFolders();
    } else {
      invalidateHistoryCatalog();
    }
  }


  /* =========================================================================
     LLM HISTORY CATALOG & EPHEMERAL HANDLE INDEX (DFS, COLOR & PIN, NO HIDDEN FILTER)
     - Visual hidden curtain is intentionally ignored here: all folders/chats are visible
     - Sequential ephemeral handles F1..Fn / C1..Cm rebuild cleanly on any tree mutation
     ========================================================================= */
  const HISTORY_CATALOG_FULL_LIMIT = 140;
  const historyCatalogCache = {
    dirty: true,
    version: 0,
    activeChatId: null,
    folderCount: 0,
    chatCount: 0,
    activeHandle: null,
    handleToEntry: new Map(),
    idToHandle: new Map(),
    folderChildren: new Map(),
    folderMap: new Map(),
    chatMap: new Map(),
    fullText: ''
  };

  function invalidateHistoryCatalog() {
    if (typeof historyCatalogCache === 'object' && historyCatalogCache) {
      historyCatalogCache.dirty = true;
    }
  }

  function sanitizeCatalogLabel(raw, fallback) {
    const s = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return s || fallback;
  }

  function getFolderPathLabels(folderId) {
    if (!folderId) return 'Root';
    const fMap = new Map();
    const folders = Array.isArray(state.folders) ? state.folders : [];
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (f && f.id) fMap.set(f.id, f);
    }
    const parts = [];
    const visited = new Set();
    let cur = folderId;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const node = fMap.get(cur);
      if (!node) break;
      parts.unshift(sanitizeCatalogLabel(node.name, 'Untitled Folder'));
      cur = node.parentId || null;
    }
    return parts.length > 0 ? parts.join(' / ') : 'Root';
  }

  const HISTORY_COLOR_PRESETS = Object.freeze({
    yellow: '#E8BA4C',
    orange: '#EC8B57',
    pink: '#E580A4',
    green: '#3EA054',
    blue: '#318EDC',
    light_green: '#75CA8E',
    purple: '#9D70D0',
    dark_purple: '#542F7A',
    red: '#810E28'
  });

  const HISTORY_COLOR_HEX_TO_PRESET = Object.freeze(
    Object.keys(HISTORY_COLOR_PRESETS).reduce((acc, key) => {
      acc[HISTORY_COLOR_PRESETS[key].toUpperCase()] = key;
      return acc;
    }, Object.create(null))
  );

  function resolveHistoryColor(raw) {
    if (raw === undefined) {
      return { provided: false, valid: true, value: null, kind: 'omitted', preset: null };
    }
    if (raw === null) {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    if (typeof raw !== 'string') {
      return { provided: true, valid: false, value: null, kind: 'invalid', preset: null };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    const normKey = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
    if (normKey === 'default' || normKey === 'none' || normKey === 'reset' || normKey === 'clear') {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    if (Object.prototype.hasOwnProperty.call(HISTORY_COLOR_PRESETS, normKey)) {
      return {
        provided: true,
        valid: true,
        value: HISTORY_COLOR_PRESETS[normKey],
        kind: 'preset',
        preset: normKey
      };
    }
    const hex = normalizeHexColor(trimmed);
    if (hex) {
      const matchedPreset = HISTORY_COLOR_HEX_TO_PRESET[hex] || null;
      return {
        provided: true,
        valid: true,
        value: hex,
        kind: matchedPreset ? 'preset' : 'hex',
        preset: matchedPreset
      };
    }
    return { provided: true, valid: false, value: null, kind: 'invalid', preset: null };
  }

  function formatHistoryColorForCatalog(rawColor) {
    if (typeof rawColor !== 'string') return '';
    const trimmed = rawColor.trim();
    if (!trimmed) return '';
    const hex = normalizeHexColor(trimmed);
    if (!hex) return trimmed;
    return HISTORY_COLOR_HEX_TO_PRESET[hex] || hex;
  }

  function ensureHistoryFolderPath(rawPath, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const colorRes = resolveHistoryColor(o.color);
    if (!colorRes.valid) {
      return {
        ok: false,
        error: `Invalid folder color "${String(o.color)}". Use one of (${Object.keys(HISTORY_COLOR_PRESETS).join(', ')}), a #RRGGBB hex code, or "default".`
      };
    }
    const hasPinned = typeof o.pinned === 'boolean';
    const applyStyleToExisting = o.applyStyleToExisting !== false;

    let parts = String(rawPath || '')
      .split(/[\/\\]+/)
      .map((s) => sanitizeCatalogLabel(s, ''))
      .filter(Boolean);

    if (parts.length > 1 && parts[0].toLowerCase() === 'root') {
      parts = parts.slice(1);
    }
    if (parts.length === 0 || (parts.length === 1 && parts[0].toLowerCase() === 'root')) {
      return {
        ok: true,
        isRoot: true,
        folder: null,
        id: null,
        handle: 'root',
        path: 'Root',
        createdCount: 0,
        createdHandles: [],
        changed: false
      };
    }

    if (!Array.isArray(state.folders)) state.folders = [];
    let curParentId = typeof o.parentId === 'string' && o.parentId.trim() ? o.parentId.trim() : null;
    if (curParentId && !state.folders.some((f) => f && f.id === curParentId)) {
      curParentId = null;
    }

    const createdFolders = [];
    let curFolder = null;
    let changed = false;

    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i].slice(0, 64);
      const segLower = seg.toLowerCase();
      const isLast = i === parts.length - 1;

      let existing = null;
      for (let j = 0; j < state.folders.length; j++) {
        const f = state.folders[j];
        if (!f || !f.id) continue;
        if ((f.parentId || null) !== curParentId) continue;
        if (sanitizeCatalogLabel(f.name, '').toLowerCase() === segLower) {
          existing = f;
          break;
        }
      }

      if (existing) {
        curFolder = existing;
        if (isLast && applyStyleToExisting) {
          if (colorRes.provided && (curFolder.color || null) !== colorRes.value) {
            curFolder.color = colorRes.value;
            curFolder.updatedAt = Date.now();
            changed = true;
          }
          if (hasPinned && Boolean(curFolder.pinned) !== o.pinned) {
            curFolder.pinned = o.pinned;
            curFolder.updatedAt = Date.now();
            changed = true;
          }
        }
      } else {
        curFolder = createNewFolderObject({
          name: seg,
          parentId: curParentId,
          color: isLast && colorRes.provided ? colorRes.value : null,
          pinned: isLast && hasPinned ? o.pinned : false
        });
        state.folders.push(curFolder);
        createdFolders.push(curFolder);
        changed = true;
      }
      curParentId = curFolder.id;
    }

    if (changed) {
      sortFoldersPinnedFirst();
      persistFolders();
      persistSettings();
      ensureHistoryCatalogIndex(true);
    } else {
      ensureHistoryCatalogIndex(false);
    }

    return {
      ok: true,
      isRoot: false,
      folder: curFolder,
      id: curFolder.id,
      handle: getHistoryHandleById(curFolder.id, 'folder'),
      path: getFolderPathLabels(curFolder.id),
      createdCount: createdFolders.length,
      createdHandles: createdFolders.map((f) => getHistoryHandleById(f.id, 'folder')).filter(Boolean),
      changed
    };
  }

  function formatCatalogFolderFlags(folder, extraCountText) {
    const flags = [];
    if (folder.pinned) flags.push('pin');
    const colorLabel = formatHistoryColorForCatalog(folder.color);
    if (colorLabel) flags.push(`color:${colorLabel}`);
    if (extraCountText) flags.push(extraCountText);
    return flags.length > 0 ? ` (${flags.join(', ')})` : '';
  }

  function formatCatalogChatFlags(chat, isActive) {
    const flags = [];
    if (isActive) flags.push('ACTIVE');
    if (chat.pinned) flags.push('pin');
    const colorLabel = formatHistoryColorForCatalog(chat.color);
    if (colorLabel) flags.push(`color:${colorLabel}`);
    if (typeof chat.anchor === 'string' && chat.anchor.trim()) flags.push('anchor');
    if (chat.reference && ((typeof chat.reference.text === 'string' && chat.reference.text.trim()) || (Array.isArray(chat.reference.images) && chat.reference.images.length > 0))) flags.push('ref');
    if (chat.workingDoc && typeof chat.workingDoc.text === 'string' && chat.workingDoc.text.trim()) flags.push('doc');
    const msgCount = getChatTotalMessageCount(chat);
    flags.push(`${msgCount}m`);
    return ` (${flags.join(', ')})`;
  }

  function compareTreeSiblings(a, b) {
    const aPin = Boolean(a.item && a.item.pinned);
    const bPin = Boolean(b.item && b.item.pinned);
    if (aPin !== bPin) return aPin ? -1 : 1;
    const aOrd = Number(a.item && a.item.order);
    const bOrd = Number(b.item && b.item.order);
    const ao = Number.isFinite(aOrd) ? aOrd : 0;
    const bo = Number.isFinite(bOrd) ? bOrd : 0;
    if (ao !== bo) return ao - bo;
    return String(a.id || '').localeCompare(String(b.id || ''));
  }

  function buildHistoryCatalogGraph() {
    const folders = Array.isArray(state.folders) ? state.folders : [];
    const chats = Array.isArray(state.chats) ? state.chats : [];
    const folderMap = new Map();
    const chatMap = new Map();
    const childrenByParent = new Map();

    const addChild = (pid, entry) => {
      const key = pid || null;
      if (!childrenByParent.has(key)) childrenByParent.set(key, []);
      childrenByParent.get(key).push(entry);
    };

    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (!f || !f.id || folderMap.has(f.id)) continue;
      folderMap.set(f.id, f);
    }

    folderMap.forEach((f, fid) => {
      let pid = (typeof f.parentId === 'string' && folderMap.has(f.parentId)) ? f.parentId : null;
      if (pid) {
        const seen = new Set([fid]);
        let cur = pid;
        while (cur) {
          if (seen.has(cur)) {
            pid = null;
            break;
          }
          seen.add(cur);
          const parent = folderMap.get(cur);
          cur = parent && parent.parentId && folderMap.has(parent.parentId) ? parent.parentId : null;
        }
      }
      addChild(pid, { kind: 'folder', id: fid, item: f });
    });

    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || !c.id || chatMap.has(c.id)) continue;
      chatMap.set(c.id, c);
      const pid = (typeof c.folderId === 'string' && folderMap.has(c.folderId)) ? c.folderId : null;
      addChild(pid, { kind: 'chat', id: c.id, item: c });
    }

    childrenByParent.forEach((arr) => arr.sort(compareTreeSiblings));

    const handleToEntry = new Map();
    const idToHandle = new Map();
    let fSeq = 0;
    let cSeq = 0;
    let activeHandle = null;
    const visitedFolders = new Set();

    const assignDfs = (pid) => {
      const kids = childrenByParent.get(pid) || [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.kind === 'folder') {
          if (visitedFolders.has(k.id)) continue;
          visitedFolders.add(k.id);
          fSeq += 1;
          const h = `F${fSeq}`;
          handleToEntry.set(h, { kind: 'folder', id: k.id });
          idToHandle.set(`folder:${k.id}`, h);
          assignDfs(k.id);
        } else {
          cSeq += 1;
          const h = `C${cSeq}`;
          handleToEntry.set(h, { kind: 'chat', id: k.id });
          idToHandle.set(`chat:${k.id}`, h);
          if (k.id === state.activeChatId) activeHandle = h;
        }
      }
    };

    assignDfs(null);

    historyCatalogCache.dirty = false;
    historyCatalogCache.version += 1;
    historyCatalogCache.activeChatId = state.activeChatId || null;
    historyCatalogCache.folderCount = fSeq;
    historyCatalogCache.chatCount = cSeq;
    historyCatalogCache.activeHandle = activeHandle;
    historyCatalogCache.handleToEntry = handleToEntry;
    historyCatalogCache.idToHandle = idToHandle;
    historyCatalogCache.folderChildren = childrenByParent;
    historyCatalogCache.folderMap = folderMap;
    historyCatalogCache.chatMap = chatMap;
    historyCatalogCache.fullText = '';
  }

  function ensureHistoryCatalogIndex(force = false) {
    if (force || historyCatalogCache.dirty || historyCatalogCache.activeChatId !== (state.activeChatId || null)) {
      buildHistoryCatalogGraph();
    }
  }

  function renderCatalogSubtreeLines(parentId, startDepth, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const compact = Boolean(o.compact);
    const keepChatIds = o.keepChatIds || null;
    const lines = [];
    const visited = new Set();

    const walk = (pid, depth) => {
      const kids = historyCatalogCache.folderChildren.get(pid) || [];
      const indent = depth > 0 ? '  '.repeat(depth) : '';
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.kind === 'folder') {
          if (visited.has(k.id)) continue;
          visited.add(k.id);
          const h = historyCatalogCache.idToHandle.get(`folder:${k.id}`) || k.id;
          const name = sanitizeCatalogLabel(k.item.name, 'Untitled Folder');
          let extra = '';
          if (compact) {
            const st = getFolderSubtreeStats(k.id);
            const parts = [];
            if (st.folderCount > 0) parts.push(`${st.folderCount}f`);
            parts.push(`${st.chatCount}c`);
            extra = parts.join('/');
          }
          lines.push(`${indent}[${h}/] ${name}${formatCatalogFolderFlags(k.item, extra)}`);
          walk(k.id, depth + 1);
        } else {
          if (compact && depth > 0 && keepChatIds && !keepChatIds.has(k.id)) continue;
          const h = historyCatalogCache.idToHandle.get(`chat:${k.id}`) || k.id;
          const title = sanitizeCatalogLabel(k.item.title, 'New Chat');
          const isActive = k.id === state.activeChatId;
          lines.push(`${indent}[${h}] ${title}${formatCatalogChatFlags(k.item, isActive)}`);
        }
      }
    };

    walk(parentId, startDepth);
    return lines;
  }

  function rebuildHistoryCatalog(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    ensureHistoryCatalogIndex(true);
    return getHistoryCatalog(Object.assign({}, o, { force: false }));
  }

  function normalizeHandleToken(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^\[|\]$/g, '').replace(/\/+$/, '').trim();
  }

  function resolveHistoryHandle(ref, expectedKind = null) {
    ensureHistoryCatalogIndex(false);
    if (ref === null || ref === undefined || ref === '') {
      if (expectedKind === 'folder' || expectedKind === null) {
        return { kind: 'root', id: null, handle: 'root', item: null };
      }
      return null;
    }

    const token = normalizeHandleToken(String(ref));
    if (!token || token.toLowerCase() === 'root' || token === '/') {
      if (expectedKind === 'folder' || expectedKind === null) {
        return { kind: 'root', id: null, handle: 'root', item: null };
      }
      return null;
    }

    const upper = token.toUpperCase();
    const mapped = historyCatalogCache.handleToEntry.get(upper);
    if (mapped) {
      if (expectedKind && mapped.kind !== expectedKind) return null;
      const item = mapped.kind === 'folder'
        ? historyCatalogCache.folderMap.get(mapped.id)
        : historyCatalogCache.chatMap.get(mapped.id);
      if (!item) return null;
      return { kind: mapped.kind, id: mapped.id, handle: upper, item };
    }

    if ((!expectedKind || expectedKind === 'folder') && historyCatalogCache.folderMap.has(token)) {
      const f = historyCatalogCache.folderMap.get(token);
      const h = historyCatalogCache.idToHandle.get(`folder:${token}`) || token;
      return { kind: 'folder', id: token, handle: h, item: f };
    }
    if ((!expectedKind || expectedKind === 'chat') && historyCatalogCache.chatMap.has(token)) {
      const c = historyCatalogCache.chatMap.get(token);
      const h = historyCatalogCache.idToHandle.get(`chat:${token}`) || token;
      return { kind: 'chat', id: token, handle: h, item: c };
    }

    return null;
  }

  function getHistoryHandleById(id, kind = null) {
    if (!id) return null;
    ensureHistoryCatalogIndex(false);
    if (kind === 'folder' || !kind) {
      const fh = historyCatalogCache.idToHandle.get(`folder:${id}`);
      if (fh) return fh;
    }
    if (kind === 'chat' || !kind) {
      const ch = historyCatalogCache.idToHandle.get(`chat:${id}`);
      if (ch) return ch;
    }
    return null;
  }

  function getHistoryCatalog(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    ensureHistoryCatalogIndex(Boolean(o.force));

    const folderRef = o.folder !== undefined && o.folder !== null && String(o.folder).trim() !== ''
      ? String(o.folder).trim()
      : null;

    if (folderRef) {
      const resolved = resolveHistoryHandle(folderRef, 'folder');
      if (!resolved) {
        return {
          ok: false,
          error: `Folder not found: ${folderRef}`,
          version: historyCatalogCache.version,
          folderCount: historyCatalogCache.folderCount,
          chatCount: historyCatalogCache.chatCount,
          activeHandle: historyCatalogCache.activeHandle,
          text: ''
        };
      }
      const targetId = resolved.kind === 'root' ? null : resolved.id;
      const pathStr = targetId ? getFolderPathLabels(targetId) : 'Root';
      const header = targetId
        ? `Catalog v${historyCatalogCache.version} · Folder [${resolved.handle}/] ${pathStr}${formatCatalogFolderFlags(resolved.item, '')}:`
        : `Catalog v${historyCatalogCache.version} · Root (${historyCatalogCache.folderCount} folders, ${historyCatalogCache.chatCount} chats, active=${historyCatalogCache.activeHandle || 'none'}):`;
      const lines = renderCatalogSubtreeLines(targetId, 0, { compact: false });
      const text = lines.length > 0 ? `${header}\n${lines.join('\n')}` : `${header}\n(empty)`;
      return {
        ok: true,
        version: historyCatalogCache.version,
        folderCount: historyCatalogCache.folderCount,
        chatCount: historyCatalogCache.chatCount,
        activeHandle: historyCatalogCache.activeHandle,
        compacted: false,
        text
      };
    }

    const totalItems = historyCatalogCache.folderCount + historyCatalogCache.chatCount;
    const shouldCompact = !o.full && totalItems > HISTORY_CATALOG_FULL_LIMIT;

    if (!shouldCompact && historyCatalogCache.fullText) {
      return {
        ok: true,
        version: historyCatalogCache.version,
        folderCount: historyCatalogCache.folderCount,
        chatCount: historyCatalogCache.chatCount,
        activeHandle: historyCatalogCache.activeHandle,
        compacted: false,
        text: historyCatalogCache.fullText
      };
    }

    const header = `Catalog v${historyCatalogCache.version} (${historyCatalogCache.folderCount} folders, ${historyCatalogCache.chatCount} chats, active=${historyCatalogCache.activeHandle || 'none'}):`;
    let lines;
    if (shouldCompact) {
      const keepChatIds = new Set();
      if (state.activeChatId) keepChatIds.add(state.activeChatId);
      const recent = [];
      historyCatalogCache.chatMap.forEach((c) => {
        if (c.pinned) keepChatIds.add(c.id);
        recent.push({ id: c.id, ts: getChatLastPostMs(c) });
      });
      recent.sort((a, b) => b.ts - a.ts);
      for (let i = 0; i < Math.min(15, recent.length); i++) {
        keepChatIds.add(recent[i].id);
      }
      lines = renderCatalogSubtreeLines(null, 0, { compact: true, keepChatIds });
      lines.push(`(Compacted: >${HISTORY_CATALOG_FULL_LIMIT} items. Pass folder="F#" to list all chats inside a folder.)`);
    } else {
      lines = renderCatalogSubtreeLines(null, 0, { compact: false });
    }

    const text = lines.length > 0 ? `${header}\n${lines.join('\n')}` : `${header}\n(empty)`;
    if (!shouldCompact) {
      historyCatalogCache.fullText = text;
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      folderCount: historyCatalogCache.folderCount,
      chatCount: historyCatalogCache.chatCount,
      activeHandle: historyCatalogCache.activeHandle,
      compacted: shouldCompact,
      text
    };
  }

  function formatChatAnchorForRead(chat) {
    if (!chat || typeof chat !== 'object') return '';
    ensureHistoryCatalogIndex(false);
    const handle = historyCatalogCache.idToHandle.get(`chat:${chat.id}`) || chat.id;
    const title = sanitizeCatalogLabel(chat.title, 'New Chat');
    const pathStr = getFolderPathLabels(chat.folderId);
    const folderHandle = chat.folderId ? (historyCatalogCache.idToHandle.get(`folder:${chat.folderId}`) || '') : 'root';
    const total = getChatTotalMessageCount(chat);
    const anchor = normalizeChatAnchor(chat.anchor);
    const ref = normalizeChatReference(chat.reference);
    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    const dirs = normalizeChatDirectives(chat.directives);
    const sum = normalizeChatSummary(chat.summary);

    const header = [
      `[${handle}] ${title}`,
      `folder: ${folderHandle && folderHandle !== 'root' ? `[${folderHandle}/] ` : ''}${pathStr}`,
      chat.id === state.activeChatId ? 'ACTIVE' : null,
      `messages: ${total}`,
      ref ? `ref: ${ref.text.length}ch/${ref.images.length}img` : null,
      wd && wd.text ? `working_doc: ${wd.text.length}ch` : null,
      dirs.length > 0 ? `directives: ${dirs.length}` : null,
      sum && sum.episodes ? `summary_episodes: ${sum.episodes.length}` : null
    ].filter(Boolean).join(' | ');

    const out = [header];
    if (anchor) {
      out.push(`[Anchor]\n${anchor}`);
    } else {
      out.push('[Anchor]\n(empty)');
    }
    return out.join('\n');
  }

  function formatChatForLlmRead(chat, opts = null) {
    if (!chat || typeof chat !== 'object') return '';
    ensureHistoryCatalogIndex(false);
    const o = opts && typeof opts === 'object' ? opts : {};
    if (o.anchorOnly) {
      return formatChatAnchorForRead(chat);
    }
    const hasAround = Number.isFinite(Number(o.aroundMsg)) && Number(o.aroundMsg) >= 1;
    const defaultLimit = hasAround ? 7 : 24;
    const limit = Math.max(1, Math.min(80, Math.round(Number(o.limit) || defaultLimit)));
    const offset = Math.max(0, Math.round(Number(o.offset) || 0));
    const fromEnd = o.fromEnd !== false;
    const isTargeted = hasAround || limit <= 5;
    const defaultMaxChars = isTargeted ? 22000 : 14000;
    const maxChars = Math.max(1000, Math.min(28000, Math.round(Number(o.maxChars) || defaultMaxChars)));
    const perMsgMax = isTargeted ? 14000 : 3200;

    const handle = historyCatalogCache.idToHandle.get(`chat:${chat.id}`) || chat.id;
    const title = sanitizeCatalogLabel(chat.title, 'New Chat');
    const pathStr = getFolderPathLabels(chat.folderId);
    const folderHandle = chat.folderId ? (historyCatalogCache.idToHandle.get(`folder:${chat.folderId}`) || '') : 'root';
    const hasSliceOverride = Array.isArray(o.messagesSlice);
    const msgs = hasSliceOverride ? o.messagesSlice : (Array.isArray(chat.messages) ? chat.messages : []);
    const total = hasSliceOverride ? Math.max(msgs.length, Number(o.totalMessages) || msgs.length) : getChatTotalMessageCount(chat);

    let startIdx = 0;
    let endIdx = 0;
    let localBase = 0;
    if (hasSliceOverride) {
      startIdx = Math.max(0, Number(o.startIdx) || 0);
      endIdx = Math.max(startIdx, Number(o.endIdx) || (startIdx + msgs.length));
      localBase = startIdx;
    } else if (total > 0) {
      if (hasAround) {
        const targetIdx = Math.max(0, Math.min(total - 1, Math.round(Number(o.aroundMsg)) - 1));
        const halfBefore = Math.floor((limit - 1) / 2);
        startIdx = Math.max(0, Math.min(Math.max(0, total - limit), targetIdx - halfBefore));
        endIdx = Math.min(total, startIdx + limit);
      } else if (fromEnd) {
        endIdx = Math.max(0, total - offset);
        startIdx = Math.max(0, endIdx - limit);
      } else {
        startIdx = Math.min(total, offset);
        endIdx = Math.min(total, startIdx + limit);
      }
    }

    const headerParts = [
      `[${handle}] ${title}`,
      `folder: ${folderHandle && folderHandle !== 'root' ? `[${folderHandle}/] ` : ''}${pathStr}`,
      `pin: ${chat.pinned ? 'yes' : 'no'}`,
      `color: ${formatHistoryColorForCatalog(chat.color) || 'default'}`,
      chat.id === state.activeChatId ? 'ACTIVE' : null,
      `messages: ${total}`
    ].filter(Boolean);

    if (total > 0) {
      headerParts.push(`showing: ${startIdx + 1}..${endIdx}`);
    }

    const out = [headerParts.join(' | ')];
    const chatAnchor = normalizeChatAnchor(chat.anchor);
    if (chatAnchor) {
      out.push(`[Anchor]: ${chatAnchor}`);
    }
    if (total === 0) {
      out.push('(no messages)');
      return out.join('\n');
    }

    let usedChars = out[0].length;
    let truncated = false;

    for (let i = startIdx; i < endIdx; i++) {
      const m = msgs[i - localBase];
      if (!m) continue;
      if (o.excludeMaster && m.kind === 'master') continue;
      const isNote = m.kind === 'note';
      const roleTag = isNote ? 'NOTE' : (m.kind === 'master' ? (m.role === 'assistant' ? 'MASTER' : 'MASTER_USER') : (m.role === 'assistant' ? 'ASSISTANT' : 'USER'));
      let body = (m.role === 'assistant' && !isNote)
        ? (typeof m.plainText === 'string' ? m.plainText : (typeof m.text === 'string' ? m.text : ''))
        : (typeof m.text === 'string' ? m.text : (typeof m.plainText === 'string' ? m.plainText : ''));
      if (m.role === 'assistant' && !isNote) {
        body = sanitizeTextForLlmHistory(body);
        if (!o.keepRawTags) {
          body = stripTtsTagsOutsideCode(body, false);
        }
      }
      body = body.trim();

      const extras = [];
      if (Array.isArray(m.attachments) && m.attachments.length > 0) {
        m.attachments.forEach((a) => {
          if (a && a.name) extras.push(`[att: ${sanitizeCatalogLabel(a.name, 'file')}]`);
        });
      }
      if (Array.isArray(m.images) && m.images.length > 0) {
        extras.push(`[${m.images.length} img]`);
      }
      if (extras.length > 0) {
        body = body ? `${body}\n${extras.join(' ')}` : extras.join(' ');
      }
      if (!body) body = '(empty)';
      if (body.length > perMsgMax) {
        body = body.slice(0, perMsgMax).trimEnd() + '… [clipped]';
      }

      const line = `#${i + 1} [${roleTag}]: ${body}`;
      if (usedChars + line.length + 2 > maxChars) {
        const remain = maxChars - usedChars - 40;
        if (remain > 120) {
          out.push(line.slice(0, remain).trimEnd() + '… [budget limit]');
        }
        truncated = true;
        break;
      }
      out.push(line);
      usedChars += line.length + 1;
    }

    if (truncated || startIdx > 0 || endIdx < total) {
      out.push(`(Range ${startIdx + 1}..${endIdx} of ${total}. Use around_msg=N or offset/limit/from_end to read more.)`);
    }

    return out.join('\n');
  }

  function getCleanSearchableMessageText(m) {
    if (!m || typeof m !== 'object') return '';
    const isNote = m.kind === 'note';
    let raw = (m.role === 'assistant' && !isNote)
      ? (typeof m.plainText === 'string' ? m.plainText : (typeof m.text === 'string' ? m.text : ''))
      : (typeof m.text === 'string' ? m.text : (typeof m.plainText === 'string' ? m.plainText : ''));
    if (!raw) return '';
    if (m.role === 'assistant' && !isNote) {
      raw = stripTtsTagsOutsideCode(sanitizeTextForLlmHistory(raw), false);
    }
    return raw;
  }

  function buildSearchSnippetAround(cleanText, matchIdx, matchLen) {
    const s = Math.max(0, matchIdx - 56);
    const e = Math.min(cleanText.length, matchIdx + Math.max(1, matchLen) + 104);
    let snippet = cleanText.slice(s, e).replace(/\s+/g, ' ').trim();
    if (s > 0) snippet = '…' + snippet;
    if (e < cleanText.length) snippet += '…';
    return snippet;
  }

  function formatSearchRoleTag(m) {
    if (!m) return 'MSG';
    if (m.kind === 'note') return 'NOTE';
    if (m.kind === 'master') return m.role === 'assistant' ? 'MASTER' : 'MASTER_USER';
    return m.role === 'assistant' ? 'ASSISTANT' : 'USER';
  }

  function tokenizeSearchQuery(qLower) {
    const parts = String(qLower || '').split(/[\s,.;:!?()\[\]{}"'«»—–\-\/\\]+/).filter((t) => t.length >= 2);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < parts.length && out.length < 8; i++) {
      if (!seen.has(parts[i])) {
        seen.add(parts[i]);
        out.push(parts[i]);
      }
    }
    return out;
  }

  function matchMessageByQuery(cleanText, qLower, tokens, tokenMode) {
    if (!cleanText) return null;
    const lower = cleanText.toLowerCase();
    if (!tokenMode) {
      const idx = lower.indexOf(qLower);
      if (idx === -1) return null;
      return { idx, len: qLower.length };
    }
    if (!tokens || tokens.length < 2) return null;
    let firstIdx = -1;
    let firstLen = 0;
    for (let i = 0; i < tokens.length; i++) {
      const pos = lower.indexOf(tokens[i]);
      if (pos === -1) return null;
      if (firstIdx === -1 || pos < firstIdx) {
        firstIdx = pos;
        firstLen = tokens[i].length;
      }
    }
    return firstIdx !== -1 ? { idx: firstIdx, len: firstLen } : null;
  }

  function searchHistoryCatalog(query, opts = null) {
    ensureHistoryCatalogIndex(false);
    const q = String(query || '').trim().toLowerCase();
    const o = opts && typeof opts === 'object' ? opts : {};
    const includeMessages = o.includeMessages !== false;
    const excludeMaster = Boolean(o.excludeMaster);
    const maxResults = Math.max(1, Math.min(50, Math.round(Number(o.maxResults) || 20)));
    const maxSnippetsPerChat = Math.max(1, Math.min(5, Math.round(Number(o.maxSnippetsPerChat) || 3)));

    if (!q) {
      return { ok: false, error: 'Empty search query', version: historyCatalogCache.version, text: '' };
    }

    const folderHits = [];
    const chatHits = [];

    historyCatalogCache.folderMap.forEach((f, fid) => {
      const name = sanitizeCatalogLabel(f.name, 'Untitled Folder');
      if (name.toLowerCase().includes(q)) {
        const h = historyCatalogCache.idToHandle.get(`folder:${fid}`) || fid;
        folderHits.push(`[${h}/] ${getFolderPathLabels(fid)}${formatCatalogFolderFlags(f, '')}`);
      }
    });

    historyCatalogCache.chatMap.forEach((c, cid) => {
      if (chatHits.length >= maxResults) return;
      const title = sanitizeCatalogLabel(c.title, 'New Chat');
      const h = historyCatalogCache.idToHandle.get(`chat:${cid}`) || cid;
      const pathStr = getFolderPathLabels(c.folderId);
      const titleMatched = title.toLowerCase().includes(q);
      const msgMatches = [];

      if (includeMessages && Array.isArray(c.messages)) {
        const unloadedOffset = getChatUnloadedCount(c);
        for (let i = c.messages.length - 1; i >= 0; i--) {
          const m = c.messages[i];
          if (!m || (excludeMaster && m.kind === 'master')) continue;
          const clean = getCleanSearchableMessageText(m);
          if (!clean) continue;
          const idx = clean.toLowerCase().indexOf(q);
          if (idx !== -1) {
            msgMatches.push({
              msgNum: unloadedOffset + i + 1,
              role: formatSearchRoleTag(m),
              snippet: buildSearchSnippetAround(clean, idx, q.length)
            });
            if (msgMatches.length >= maxSnippetsPerChat) break;
          }
        }
      }

      if (titleMatched || msgMatches.length > 0) {
        const isActive = cid === state.activeChatId;
        const headLine = `[${h}] ${title} (${pathStr})${formatCatalogChatFlags(c, isActive)}`;
        if (msgMatches.length > 0) {
          const detailLines = msgMatches.map((hm) => `  #${hm.msgNum} [${hm.role}]: "${hm.snippet}"`);
          chatHits.push(`${headLine}\n${detailLines.join('\n')}`);
        } else {
          chatHits.push(headLine);
        }
      }
    });

    const parts = [`Search "${query}" (Catalog v${historyCatalogCache.version}):`];
    if (folderHits.length > 0) {
      parts.push('Folders:\n' + folderHits.slice(0, maxResults).join('\n'));
    }
    if (chatHits.length > 0) {
      parts.push('Chats:\n' + chatHits.join('\n'));
    }
    if (folderHits.length === 0 && chatHits.length === 0) {
      parts.push('(no matches)');
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      folderHitsCount: folderHits.length,
      chatHitsCount: chatHits.length,
      text: parts.join('\n')
    };
  }

  async function searchHistoryMessagesFull(query, opts = null) {
    ensureHistoryCatalogIndex(false);
    const rawQ = String(query || '').trim();
    const qLower = rawQ.toLowerCase();
    const o = opts && typeof opts === 'object' ? opts : {};
    const includeMessages = o.includeMessages !== false;
    const excludeMaster = Boolean(o.excludeMaster);
    const maxResults = Math.max(1, Math.min(50, Math.round(Number(o.maxResults) || 20)));
    const maxHitsPerChat = Math.max(1, Math.min(5, Math.round(Number(o.maxHitsPerChat) || 3)));

    if (!qLower) {
      return { ok: false, error: 'Empty search query', version: historyCatalogCache.version, text: '' };
    }

    const folderHits = [];
    historyCatalogCache.folderMap.forEach((f, fid) => {
      const name = sanitizeCatalogLabel(f.name, 'Untitled Folder');
      if (name.toLowerCase().includes(qLower)) {
        const h = historyCatalogCache.idToHandle.get(`folder:${fid}`) || fid;
        folderHits.push(`[${h}/] ${getFolderPathLabels(fid)}${formatCatalogFolderFlags(f, '')}`);
      }
    });

    // Precompute unloaded chunk base offsets per chat so archived message indices map 1:1 to global #msgNum
    const chatChunkOffsets = new Map();
    const chatLoadedStart = new Map();
    historyCatalogCache.chatMap.forEach((c, cid) => {
      const meta = getChatArchiveMeta(c);
      const startChunk = getChatLoadedStartChunk(c);
      chatLoadedStart.set(cid, startChunk);
      const offsets = [];
      let cursor = 0;
      for (let i = 0; i < meta.length; i++) {
        offsets.push(cursor);
        cursor += Number(meta[i] && meta[i].count) || 0;
      }
      chatChunkOffsets.set(cid, offsets);
    });

    // Single pass scan of unloaded chatArchive chunks in IndexedDB when includeMessages is enabled
    const archiveChunks = [];
    if (includeMessages) {
      await waitForChatPersistence();
      try {
        const db = await openDB();
        if (db.objectStoreNames.contains('chatArchive')) {
          await new Promise((resolve) => {
            const tx = db.transaction('chatArchive', 'readonly');
            const req = tx.objectStore('chatArchive').openCursor();
            req.onsuccess = (ev) => {
              const cur = ev.target && ev.target.result;
              if (cur) {
                const val = cur.value;
                if (val && val.chatId && historyCatalogCache.chatMap.has(val.chatId) && Array.isArray(val.messages)) {
                  const loadedStart = chatLoadedStart.get(val.chatId) || 0;
                  const chunkIdx = Number(val.chunkIndex) || 0;
                  if (chunkIdx < loadedStart) {
                    archiveChunks.push({ chatId: val.chatId, chunkIndex: chunkIdx, messages: val.messages });
                  }
                }
                cur.continue();
              } else {
                resolve();
              }
            };
            req.onerror = () => resolve();
          });
        }
      } catch (_) {}
    }

    const tokens = tokenizeSearchQuery(qLower);

    const runMessageScan = (tokenMode) => {
      const perChat = new Map();
      const ensureRec = (cid) => {
        if (!perChat.has(cid)) {
          perChat.set(cid, { titleMatched: false, totalMsgHits: 0, hits: [] });
        }
        return perChat.get(cid);
      };

      historyCatalogCache.chatMap.forEach((c, cid) => {
        const title = sanitizeCatalogLabel(c.title, 'New Chat');
        const tMatch = !tokenMode
          ? title.toLowerCase().includes(qLower)
          : (tokens.length >= 2 && tokens.every((tk) => title.toLowerCase().includes(tk)));
        if (tMatch) {
          ensureRec(cid).titleMatched = true;
        }
        if (!includeMessages || !Array.isArray(c.messages)) return;
        const unloadedOffset = getChatUnloadedCount(c);
        for (let i = c.messages.length - 1; i >= 0; i--) {
          const m = c.messages[i];
          if (!m || (excludeMaster && m.kind === 'master')) continue;
          const clean = getCleanSearchableMessageText(m);
          const hit = matchMessageByQuery(clean, qLower, tokens, tokenMode);
          if (!hit) continue;
          const rec = ensureRec(cid);
          rec.totalMsgHits += 1;
          if (rec.hits.length < maxHitsPerChat) {
            rec.hits.push({
              msgNum: unloadedOffset + i + 1,
              role: formatSearchRoleTag(m),
              snippet: buildSearchSnippetAround(clean, hit.idx, hit.len)
            });
          }
        }
      });

      if (includeMessages && archiveChunks.length > 0) {
        // Scan newest archive chunks first so recent matches appear first
        archiveChunks.sort((a, b) => b.chunkIndex - a.chunkIndex);
        for (let ci = 0; ci < archiveChunks.length; ci++) {
          const ch = archiveChunks[ci];
          const offsets = chatChunkOffsets.get(ch.chatId) || [];
          const baseOffset = offsets[ch.chunkIndex] !== undefined ? offsets[ch.chunkIndex] : (ch.chunkIndex * CHAT_ARCHIVE_CHUNK_SIZE);
          const msgs = ch.messages;
          for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (!m || (excludeMaster && m.kind === 'master')) continue;
            const clean = getCleanSearchableMessageText(m);
            const hit = matchMessageByQuery(clean, qLower, tokens, tokenMode);
            if (!hit) continue;
            const rec = ensureRec(ch.chatId);
            rec.totalMsgHits += 1;
            if (rec.hits.length < maxHitsPerChat) {
              rec.hits.push({
                msgNum: baseOffset + i + 1,
                role: formatSearchRoleTag(m),
                snippet: buildSearchSnippetAround(clean, hit.idx, hit.len)
              });
            }
          }
        }
      }

      return perChat;
    };

    let matchMode = 'exact';
    let perChatMatches = runMessageScan(false);
    let totalMessageHits = 0;
    perChatMatches.forEach((rec) => { totalMessageHits += rec.totalMsgHits; });

    if (includeMessages && totalMessageHits === 0 && perChatMatches.size === 0 && tokens.length >= 2) {
      const tokenMatches = runMessageScan(true);
      let tokenMsgHits = 0;
      tokenMatches.forEach((rec) => { tokenMsgHits += rec.totalMsgHits; });
      if (tokenMsgHits > 0 || tokenMatches.size > 0) {
        matchMode = 'all_words';
        perChatMatches = tokenMatches;
        totalMessageHits = tokenMsgHits;
      }
    }

    const chatHits = [];
    let totalMatchedChats = 0;
    historyCatalogCache.chatMap.forEach((c, cid) => {
      const rec = perChatMatches.get(cid);
      if (!rec || (!rec.titleMatched && rec.totalMsgHits === 0)) return;
      totalMatchedChats += 1;
      if (chatHits.length >= maxResults) return;
      const title = sanitizeCatalogLabel(c.title, 'New Chat');
      const h = historyCatalogCache.idToHandle.get(`chat:${cid}`) || cid;
      const pathStr = getFolderPathLabels(c.folderId);
      const isActive = cid === state.activeChatId;
      const headLine = `[${h}] ${title} (${pathStr})${formatCatalogChatFlags(c, isActive)}${rec.totalMsgHits > 0 ? ` [${rec.totalMsgHits} ${rec.totalMsgHits === 1 ? 'hit' : 'hits'}]` : ''}`;
      if (rec.hits.length > 0) {
        rec.hits.sort((a, b) => b.msgNum - a.msgNum);
        const detailLines = rec.hits.map((hm) => `  #${hm.msgNum} [${hm.role}]: "${hm.snippet}"`);
        if (rec.totalMsgHits > rec.hits.length) {
          detailLines.push(`  (+${rec.totalMsgHits - rec.hits.length} more matching messages in this chat)`);
        }
        chatHits.push(`${headLine}\n${detailLines.join('\n')}`);
      } else {
        chatHits.push(headLine);
      }
    });

    const modeNote = matchMode === 'all_words' ? ' [all-words fallback]' : '';
    const parts = [`Search "${rawQ}"${modeNote} (Catalog v${historyCatalogCache.version}, client-scanned full history + archive):`];
    if (folderHits.length > 0) {
      parts.push('Folders:\n' + folderHits.slice(0, maxResults).join('\n'));
    }
    if (chatHits.length > 0) {
      parts.push('Chats:\n' + chatHits.join('\n'));
      if (totalMatchedChats > chatHits.length) {
        parts.push(`(Showing ${chatHits.length} of ${totalMatchedChats} matching chats; increase max_results or refine query.)`);
      }
      if (totalMessageHits > 0) {
        parts.push('(To read any matched post in full, call read_chat with chat="C#" and around_msg=N.)');
      }
    }
    if (folderHits.length === 0 && chatHits.length === 0) {
      parts.push('(no matches)');
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      matchMode,
      folderHitsCount: folderHits.length,
      chatHitsCount: totalMatchedChats,
      totalMessageHits,
      text: parts.join('\n')
    };
  }


  /* =========================================================================
     LAZY BLOB MEDIA STORE & LRU OBJECT-URL MANAGER (APP.media)
     - Native Blobs stored in IDB `media` keyed by SHA-256 content hash (`m-...`)
     - Synchronous `liveKeys` Set for O(1) existence checks without IDB reads
     - Bounded LRU ObjectURL cache with automatic revokeObjectURL on eviction / background
     - Zero chat mutation on media deletion: missing blobs render as placeholders
     ========================================================================= */
  const MEDIA_MAX_OBJECT_URLS = 16;
  const MEDIA_CATEGORY_KINDS = new Set(['image', 'audio', 'video']);

  const mediaLiveKeys = new Set();
  const mediaUrlCache = new Map(); // mediaId -> { url, mimeType, size }
  const mediaPinnedIds = new Set();
  const mediaPendingUrlLoads = new Map();
  let mediaIndexReady = false;

  function base64ToUint8Array(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function base64ToBlob(b64, mimeType = 'application/octet-stream') {
    const bytes = base64ToUint8Array(b64);
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  function dataUrlToBlob(dataUrl, fallbackMime = 'application/octet-stream') {
    const raw = String(dataUrl || '');
    const commaIdx = raw.indexOf(',');
    if (commaIdx === -1) return null;
    const header = raw.slice(0, commaIdx);
    const body = raw.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;,]+)/i);
    const parsedMime = (mimeMatch && mimeMatch[1] ? mimeMatch[1].trim().toLowerCase() : '') || fallbackMime || 'application/octet-stream';
    const isBase64 = /;base64$/i.test(header);
    try {
      if (isBase64) {
        const bytes = base64ToUint8Array(body);
        return { blob: new Blob([bytes], { type: parsedMime }), mimeType: parsedMime };
      }
      const decoded = decodeURIComponent(body);
      return { blob: new Blob([decoded], { type: parsedMime }), mimeType: parsedMime };
    } catch (_) {
      return null;
    }
  }

  function blobToDataUrl(blob, mimeOverride = '') {
    if (!blob) return Promise.resolve('');
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        let res = String(reader.result || '');
        const cleanMime = String(mimeOverride || '').trim();
        if (cleanMime && res.startsWith('data:')) {
          const commaIdx = res.indexOf(',');
          if (commaIdx !== -1) {
            res = `data:${cleanMime};base64,${res.slice(commaIdx + 1)}`;
          }
        }
        resolve(res);
      };
      reader.onerror = () => reject(new Error('Failed to encode blob as data URL'));
      reader.readAsDataURL(blob);
    });
  }

  async function blobToBase64(blob) {
    const du = await blobToDataUrl(blob);
    const idx = du.indexOf(',');
    return idx !== -1 ? du.slice(idx + 1) : '';
  }

  async function blobToText(blob) {
    if (!blob) return '';
    if (typeof blob.text === 'function') {
      return await blob.text();
    }
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read text blob'));
      reader.readAsText(blob, 'utf-8');
    });
  }

  function measureImageBlobDimensions(blob) {
    if (!blob) return Promise.resolve({ w: 0, h: 0 });
    return new Promise((resolve) => {
      let settled = false;
      let tmpUrl = '';
      const finish = (w, h) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (tmpUrl) {
          try { URL.revokeObjectURL(tmpUrl); } catch (_) {}
          tmpUrl = '';
        }
        resolve({
          w: Number.isFinite(w) && w > 0 ? Math.round(w) : 0,
          h: Number.isFinite(h) && h > 0 ? Math.round(h) : 0
        });
      };
      const timer = setTimeout(() => finish(0, 0), 4000);
      try {
        tmpUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => finish(img.naturalWidth || img.width || 0, img.naturalHeight || img.height || 0);
        img.onerror = () => finish(0, 0);
        img.src = tmpUrl;
      } catch (_) {
        finish(0, 0);
      }
    });
  }

  async function hashBlobToMediaId(blob) {
    const ab = typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Response(blob).arrayBuffer();
    const hex = await sha256BytesHex(new Uint8Array(ab));
    return `m-${hex.slice(0, 40)}`;
  }

  function evictLruUrlsIfNeeded() {
    if (mediaUrlCache.size <= MEDIA_MAX_OBJECT_URLS) return;
    for (const [key, entry] of mediaUrlCache.entries()) {
      if (mediaUrlCache.size <= MEDIA_MAX_OBJECT_URLS) break;
      if (mediaPinnedIds.has(key)) continue;
      mediaUrlCache.delete(key);
      if (entry && entry.url) {
        try { URL.revokeObjectURL(entry.url); } catch (_) {}
      }
    }
  }

  async function initMediaIndex() {
    const keys = await idbGetAllKeys('media');
    mediaLiveKeys.clear();
    if (Array.isArray(keys)) {
      for (let i = 0; i < keys.length; i++) {
        if (typeof keys[i] === 'string' && keys[i]) {
          mediaLiveKeys.add(keys[i]);
        }
      }
    }
    mediaIndexReady = true;
    return mediaLiveKeys.size;
  }

  function hasMedia(mediaId) {
    return Boolean(mediaId && mediaLiveKeys.has(mediaId));
  }

  async function putMediaBlob(blob, meta = {}) {
    if (!blob) return null;
    const mimeType = String(meta.mimeType || blob.type || 'application/octet-stream').trim();
    const typedBlob = (blob.type === mimeType || !mimeType) ? blob : new Blob([blob], { type: mimeType });
    const mediaId = await hashBlobToMediaId(typedBlob);
    const size = Math.max(0, Number(typedBlob.size) || 0);
    const w = typeof meta.w === 'number' && Number.isFinite(meta.w) && meta.w > 0 ? Math.round(meta.w) : undefined;
    const h = typeof meta.h === 'number' && Number.isFinite(meta.h) && meta.h > 0 ? Math.round(meta.h) : undefined;

    if (!mediaLiveKeys.has(mediaId)) {
      const record = {
        id: mediaId,
        blob: typedBlob,
        mimeType,
        size,
        w,
        h,
        createdAt: Date.now()
      };
      const ok = await idbPut('media', record);
      if (!ok) return null;
      mediaLiveKeys.add(mediaId);
      if (!meta.silent) {
        bus.emit('media:changed', { addedIds: [mediaId] });
      }
    }
    return { mediaId, mimeType, size, w, h };
  }

  async function putMediaBlobWithId(mediaId, blob, meta = {}) {
    const cleanId = String(mediaId || '').trim();
    if (!cleanId || !blob) return false;
    const mimeType = String(meta.mimeType || blob.type || 'application/octet-stream').trim();
    const typedBlob = (blob.type === mimeType || !mimeType) ? blob : new Blob([blob], { type: mimeType });
    const record = {
      id: cleanId,
      blob: typedBlob,
      mimeType,
      size: Math.max(0, Number(typedBlob.size) || 0),
      w: typeof meta.w === 'number' && Number.isFinite(meta.w) && meta.w > 0 ? Math.round(meta.w) : undefined,
      h: typeof meta.h === 'number' && Number.isFinite(meta.h) && meta.h > 0 ? Math.round(meta.h) : undefined,
      createdAt: typeof meta.createdAt === 'number' && meta.createdAt > 0 ? meta.createdAt : Date.now()
    };
    const ok = await idbPut('media', record);
    if (ok) mediaLiveKeys.add(cleanId);
    return ok;
  }

  async function putMediaDataUrl(dataUrl, meta = {}) {
    const parsed = dataUrlToBlob(dataUrl, meta.mimeType);
    if (!parsed || !parsed.blob) return null;
    let w = meta.w;
    let h = meta.h;
    const effMime = meta.mimeType || parsed.mimeType;
    if ((!w || !h) && /^image\//i.test(effMime)) {
      const dims = await measureImageBlobDimensions(parsed.blob);
      if (dims.w > 0 && dims.h > 0) {
        w = dims.w;
        h = dims.h;
      }
    }
    return await putMediaBlob(parsed.blob, Object.assign({}, meta, { mimeType: effMime, w, h }));
  }

  async function putMediaText(text, meta = {}) {
    const mimeType = String(meta.mimeType || 'text/plain;charset=utf-8').trim();
    const blob = new Blob([String(text || '')], { type: mimeType });
    return await putMediaBlob(blob, Object.assign({}, meta, { mimeType }));
  }

  async function getMediaRecord(mediaId) {
    if (!mediaId) return null;
    const rec = await idbGet('media', mediaId);
    if (!rec || !rec.blob) {
      if (mediaLiveKeys.delete(mediaId)) {
        bus.emit('media:changed', { missingId: mediaId });
      }
      return null;
    }
    mediaLiveKeys.add(mediaId);
    return rec;
  }

  async function getMediaBlob(mediaId) {
    const rec = await getMediaRecord(mediaId);
    return rec && rec.blob ? rec.blob : null;
  }

  async function getMediaDataUrl(mediaId, mimeOverride = '') {
    const rec = await getMediaRecord(mediaId);
    if (!rec || !rec.blob) return '';
    const effMime = String(mimeOverride || rec.mimeType || rec.blob.type || '').trim();
    return await blobToDataUrl(rec.blob, effMime);
  }

  async function getMediaText(mediaId) {
    const rec = await getMediaRecord(mediaId);
    if (!rec || !rec.blob) return null;
    return await blobToText(rec.blob);
  }

  async function acquireMediaUrl(mediaId, opts = {}) {
    if (!mediaId || !mediaLiveKeys.has(mediaId)) return null;
    if (opts && opts.pin) {
      mediaPinnedIds.add(mediaId);
    }

    if (mediaUrlCache.has(mediaId)) {
      const existing = mediaUrlCache.get(mediaId);
      // Refresh LRU position
      mediaUrlCache.delete(mediaId);
      mediaUrlCache.set(mediaId, existing);
      return existing.url;
    }

    if (mediaPendingUrlLoads.has(mediaId)) {
      return await mediaPendingUrlLoads.get(mediaId);
    }

    const loadPromise = (async () => {
      try {
        const rec = await getMediaRecord(mediaId);
        if (!rec || !rec.blob) return null;
        if (!mediaLiveKeys.has(mediaId)) return null;
        const url = URL.createObjectURL(rec.blob);
        mediaUrlCache.set(mediaId, {
          url,
          mimeType: rec.mimeType || rec.blob.type || '',
          size: Number(rec.size) || rec.blob.size || 0
        });
        evictLruUrlsIfNeeded();
        return url;
      } catch (_) {
        return null;
      } finally {
        mediaPendingUrlLoads.delete(mediaId);
      }
    })();

    mediaPendingUrlLoads.set(mediaId, loadPromise);
    return await loadPromise;
  }

  function unpinMediaUrl(mediaId) {
    if (!mediaId) return;
    mediaPinnedIds.delete(mediaId);
    evictLruUrlsIfNeeded();
  }

  function revokeMediaUrl(mediaId) {
    if (!mediaId) return;
    mediaPinnedIds.delete(mediaId);
    const entry = mediaUrlCache.get(mediaId);
    if (!entry) return;
    mediaUrlCache.delete(mediaId);
    if (entry.url) {
      try { URL.revokeObjectURL(entry.url); } catch (_) {}
    }
  }

  function releaseAllMediaUrls(opts = {}) {
    const keepPinned = Boolean(opts && opts.keepPinned);
    for (const [key, entry] of Array.from(mediaUrlCache.entries())) {
      if (keepPinned && mediaPinnedIds.has(key)) continue;
      mediaUrlCache.delete(key);
      if (!keepPinned) mediaPinnedIds.delete(key);
      if (entry && entry.url) {
        try { URL.revokeObjectURL(entry.url); } catch (_) {}
      }
    }
  }

  async function deleteMediaMany(mediaIds, opts = {}) {
    const ids = Array.from(new Set((mediaIds || []).filter((id) => typeof id === 'string' && id.trim())));
    if (ids.length === 0) return 0;
    ids.forEach((id) => {
      revokeMediaUrl(id);
      mediaLiveKeys.delete(id);
    });
    await idbDeleteMany('media', ids);
    if (!opts.silent) {
      bus.emit('media:changed', { deletedIds: ids });
    }
    return ids.length;
  }

  function collectReferencedMediaIds(chatsList) {
    const used = new Set();
    const chats = Array.isArray(chatsList) ? chatsList : (Array.isArray(state.chats) ? state.chats : []);
    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat) continue;
      if (chat.reference && Array.isArray(chat.reference.images)) {
        for (let ri = 0; ri < chat.reference.images.length; ri++) {
          const rim = chat.reference.images[ri];
          if (rim && typeof rim.mediaId === 'string' && rim.mediaId) {
            used.add(rim.mediaId);
          }
        }
      }
      if (Array.isArray(chat.archiveMeta)) {
        for (let ai = 0; ai < chat.archiveMeta.length; ai++) {
          const refs = chat.archiveMeta[ai] && chat.archiveMeta[ai].mediaRefs;
          if (!Array.isArray(refs)) continue;
          for (let ri = 0; ri < refs.length; ri++) {
            if (refs[ri] && typeof refs[ri].id === 'string' && refs[ri].id) {
              used.add(refs[ri].id);
            }
          }
        }
      }
      if (!Array.isArray(chat.messages)) continue;
      const msgs = chat.messages;
      for (let mi = 0; mi < msgs.length; mi++) {
        const m = msgs[mi];
        if (!m) continue;
        if (Array.isArray(m.attachments)) {
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (att && typeof att.mediaId === 'string' && att.mediaId) {
              used.add(att.mediaId);
            }
          }
        }
        if (Array.isArray(m.images)) {
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (img && typeof img.mediaId === 'string' && img.mediaId) {
              used.add(img.mediaId);
            }
          }
        }
      }
    }
    return used;
  }

  async function gcUnusedMedia(opts = {}) {
    if (!mediaIndexReady) await initMediaIndex();
    const referenced = collectReferencedMediaIds();
    const pendingAtts = Array.isArray(state.pendingAttachments) ? state.pendingAttachments : [];
    for (let i = 0; i < pendingAtts.length; i++) {
      if (pendingAtts[i] && typeof pendingAtts[i].mediaId === 'string' && pendingAtts[i].mediaId) {
        referenced.add(pendingAtts[i].mediaId);
      }
    }
    const orphans = [];
    mediaLiveKeys.forEach((id) => {
      if (!referenced.has(id)) orphans.push(id);
    });
    if (orphans.length === 0) return 0;
    return await deleteMediaMany(orphans, opts);
  }

  async function migrateLegacyChatsMedia() {
    if (!mediaIndexReady) await initMediaIndex();
    const chats = Array.isArray(state.chats) ? state.chats : [];
    let migratedFiles = 0;
    let migratedChats = 0;

    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !Array.isArray(chat.messages)) continue;
      let chatDirty = false;

      for (let mi = 0; mi < chat.messages.length; mi++) {
        const m = chat.messages[mi];
        if (!m) continue;

        if (Array.isArray(m.attachments)) {
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (!att) continue;

            if (typeof att.dataUrl === 'string' && att.dataUrl.startsWith('data:')) {
              const saved = await putMediaDataUrl(att.dataUrl, {
                mimeType: att.mimeType || '',
                w: att.w,
                h: att.h,
                silent: true
              });
              if (saved && saved.mediaId) {
                att.mediaId = saved.mediaId;
                att.mimeType = saved.mimeType || att.mimeType;
                att.size = saved.size || att.size || 0;
                if (saved.w) att.w = saved.w;
                if (saved.h) att.h = saved.h;
                delete att.dataUrl;
                delete att.thumbUrl;
                chatDirty = true;
                migratedFiles += 1;
              }
            } else if (att.kind === 'text' && typeof att.textContent === 'string' && !att.mediaId) {
              const saved = await putMediaText(att.textContent, {
                mimeType: att.mimeType || 'text/plain;charset=utf-8',
                silent: true
              });
              if (saved && saved.mediaId) {
                att.mediaId = saved.mediaId;
                att.size = saved.size || att.size || 0;
                delete att.textContent;
                chatDirty = true;
                migratedFiles += 1;
              }
            } else if (att.mediaId && (att.dataUrl || att.thumbUrl || att.textContent !== undefined)) {
              delete att.dataUrl;
              delete att.thumbUrl;
              delete att.textContent;
              chatDirty = true;
            }
          }
        }

        if (Array.isArray(m.images)) {
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img) continue;
            if (typeof img.url === 'string' && /^data:image\//i.test(img.url)) {
              const saved = await putMediaDataUrl(img.url, {
                mimeType: img.mimeType || '',
                w: img.w,
                h: img.h,
                silent: true
              });
              if (saved && saved.mediaId) {
                img.mediaId = saved.mediaId;
                img.mimeType = saved.mimeType || 'image/png';
                img.size = saved.size || 0;
                if (saved.w) img.w = saved.w;
                if (saved.h) img.h = saved.h;
                delete img.url;
                chatDirty = true;
                migratedFiles += 1;
              }
            }
          }
        }
      }

      if (chatDirty) {
        await idbPut('chats', sanitizeChatForDB(chat));
        migratedChats += 1;
      }
    }

    if (migratedFiles > 0) {
      bus.emit('media:changed', { migratedFiles, migratedChats });
    }
    return { migratedFiles, migratedChats };
  }

  function extractSnippetClean(rawText, maxChars = 150) {
    if (typeof rawText !== 'string' || !rawText.trim()) return '';
    const cleaned = stripTtsTagsOutsideCode(rawText, false)
      .replace(/```[\s\S]*?```/g, ' [code] ')
      .replace(/[#*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return '';
    return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1).trim()}…` : cleaned;
  }

  function buildMediaCatalog(chatsList) {
    const chats = Array.isArray(chatsList) ? chatsList : (Array.isArray(state.chats) ? state.chats : []);
    const byId = new Map();

    const registerRef = (entryData) => {
      const id = entryData.mediaId;
      if (!id || !mediaLiveKeys.has(id)) return;
      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          mediaId: id,
          category: entryData.category,
          kind: entryData.kind,
          name: entryData.name,
          mimeType: entryData.mimeType,
          size: entryData.size,
          w: entryData.w || 0,
          h: entryData.h || 0,
          createdAt: entryData.createdAt,
          oldestAt: entryData.createdAt,
          chatId: entryData.chatId,
          chatTitle: entryData.chatTitle,
          chatHidden: entryData.chatHidden,
          msgId: entryData.msgId,
          contextText: entryData.contextText,
          contextIsReply: entryData.contextIsReply,
          refCount: 1,
          refs: [{
            chatId: entryData.chatId,
            chatTitle: entryData.chatTitle,
            msgId: entryData.msgId,
            createdAt: entryData.createdAt,
            chatHidden: entryData.chatHidden
          }]
        });
      } else {
        existing.refCount += 1;
        existing.refs.push({
          chatId: entryData.chatId,
          chatTitle: entryData.chatTitle,
          msgId: entryData.msgId,
          createdAt: entryData.createdAt,
          chatHidden: entryData.chatHidden
        });
        if (entryData.size > existing.size) existing.size = entryData.size;
        if (!existing.w && entryData.w) existing.w = entryData.w;
        if (!existing.h && entryData.h) existing.h = entryData.h;
        if (entryData.createdAt > 0 && (existing.oldestAt === 0 || entryData.createdAt < existing.oldestAt)) {
          existing.oldestAt = entryData.createdAt;
        }
        // Keep metadata from the newest non-empty context reference
        if (entryData.createdAt >= existing.createdAt) {
          existing.createdAt = entryData.createdAt;
          existing.chatId = entryData.chatId;
          existing.chatTitle = entryData.chatTitle;
          existing.chatHidden = entryData.chatHidden;
          existing.msgId = entryData.msgId;
          if (entryData.contextText || !existing.contextText) {
            existing.contextText = entryData.contextText;
            existing.contextIsReply = entryData.contextIsReply;
          }
        }
      }
    };

    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !chat.id || !Array.isArray(chat.messages)) continue;
      const chatTitle = (chat.title && chat.title.trim()) ? chat.title.trim() : 'New Chat';
      const chatHidden = Boolean(chat.hidden);

      if (chat.reference && Array.isArray(chat.reference.images)) {
        const refTs = (typeof chat.updatedAt === 'number' && chat.updatedAt > 0) ? chat.updatedAt : getChatLastPostMs(chat);
        for (let ri = 0; ri < chat.reference.images.length; ri++) {
          const rim = chat.reference.images[ri];
          if (!rim || !rim.mediaId || !mediaLiveKeys.has(rim.mediaId)) continue;
          registerRef({
            mediaId: rim.mediaId,
            category: 'media',
            kind: 'image',
            name: String(rim.name || 'Reference Image'),
            mimeType: String(rim.mimeType || 'image/jpeg'),
            size: Math.max(0, Number(rim.size) || 0),
            w: Number(rim.w) || 0,
            h: Number(rim.h) || 0,
            createdAt: refTs,
            chatId: chat.id,
            chatTitle,
            chatHidden,
            msgId: '',
            contextText: 'Reference image (Chat Properties)',
            contextIsReply: false
          });
        }
      }

      const unloadedMeta = getChatUnloadedArchiveMeta(chat);
      for (let ui = 0; ui < unloadedMeta.length; ui++) {
        const refs = unloadedMeta[ui] && unloadedMeta[ui].mediaRefs;
        if (!Array.isArray(refs)) continue;
        for (let ri = 0; ri < refs.length; ri++) {
          const ref = refs[ri];
          if (!ref || !ref.id || !mediaLiveKeys.has(ref.id)) continue;
          const isMedia = MEDIA_CATEGORY_KINDS.has(ref.kind);
          registerRef({
            mediaId: ref.id,
            category: isMedia ? 'media' : 'docs',
            kind: ref.kind || (isMedia ? 'image' : 'text'),
            name: String(ref.name || 'File'),
            mimeType: String(ref.mimeType || ''),
            size: Math.max(0, Number(ref.size) || 0),
            w: Number(ref.w) || 0,
            h: Number(ref.h) || 0,
            createdAt: Number(ref.createdAt) || 0,
            chatId: chat.id,
            chatTitle,
            chatHidden,
            msgId: ref.msgId || '',
            contextText: '',
            contextIsReply: false
          });
        }
      }

      const msgs = chat.messages;

      for (let mi = 0; mi < msgs.length; mi++) {
        const m = msgs[mi];
        if (!m) continue;
        const msgTs = getMessageTimestampMs(m, chat);

        const resolveMsgContext = () => {
          const ownRaw = m.role === 'user' ? (m.text || '') : (m.plainText || '');
          const ownClean = extractSnippetClean(ownRaw, 150);
          if (ownClean.length >= 25) {
            return { contextText: ownClean, contextIsReply: false };
          }
          // When user post has no/very short caption, pull start of next assistant reply as context
          if (m.role === 'user') {
            for (let ni = mi + 1; ni < msgs.length && ni <= mi + 2; ni++) {
              const nm = msgs[ni];
              if (nm && nm.role === 'assistant' && !nm.isError && nm.plainText) {
                const replyClean = extractSnippetClean(nm.plainText, 140);
                if (replyClean) {
                  return {
                    contextText: ownClean ? `${ownClean} · ↳ ${replyClean}` : replyClean,
                    contextIsReply: !ownClean
                  };
                }
                break;
              }
            }
          }
          return { contextText: ownClean, contextIsReply: false };
        };

        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
          let cachedCtx = null;
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (!att || !att.mediaId || !mediaLiveKeys.has(att.mediaId)) continue;
            if (!cachedCtx) cachedCtx = resolveMsgContext();
            const isMedia = MEDIA_CATEGORY_KINDS.has(att.kind);
            registerRef({
              mediaId: att.mediaId,
              category: isMedia ? 'media' : 'docs',
              kind: att.kind || (isMedia ? 'image' : 'text'),
              name: String(att.name || 'File'),
              mimeType: String(att.mimeType || ''),
              size: Math.max(0, Number(att.size) || 0),
              w: Number(att.w) || 0,
              h: Number(att.h) || 0,
              createdAt: msgTs,
              chatId: chat.id,
              chatTitle,
              chatHidden,
              msgId: m.id || '',
              contextText: cachedCtx.contextText,
              contextIsReply: cachedCtx.contextIsReply
            });
          }
        }

        if (Array.isArray(m.images) && m.images.length > 0) {
          let cachedCtx = null;
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img || !img.mediaId || !mediaLiveKeys.has(img.mediaId)) continue;
            if (!cachedCtx) cachedCtx = resolveMsgContext();
            registerRef({
              mediaId: img.mediaId,
              category: 'media',
              kind: 'image',
              name: (img.alt && img.alt.trim() && img.alt.trim() !== 'Image') ? img.alt.trim() : 'AI Image',
              mimeType: String(img.mimeType || 'image/png'),
              size: Math.max(0, Number(img.size) || 0),
              w: Number(img.w) || 0,
              h: Number(img.h) || 0,
              createdAt: msgTs,
              chatId: chat.id,
              chatTitle,
              chatHidden,
              msgId: m.id || '',
              contextText: cachedCtx.contextText,
              contextIsReply: false
            });
          }
        }
      }
    }

    const items = Array.from(byId.values());
    let mediaBytes = 0;
    let docsBytes = 0;
    let mediaCount = 0;
    let docsCount = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.category === 'media') {
        mediaBytes += it.size;
        mediaCount += 1;
      } else {
        docsBytes += it.size;
        docsCount += 1;
      }
    }

    return {
      items,
      mediaBytes,
      docsBytes,
      totalBytes: mediaBytes + docsBytes,
      mediaCount,
      docsCount,
      totalCount: items.length
    };
  }

  const media = {
    MAX_OBJECT_URLS: MEDIA_MAX_OBJECT_URLS,
    initIndex: initMediaIndex,
    isReady: () => mediaIndexReady,
    has: hasMedia,
    getLiveCount: () => mediaLiveKeys.size,
    getAllLiveIds: () => Array.from(mediaLiveKeys),
    dataUrlToBlob,
    blobToDataUrl,
    blobToBase64,
    base64ToBlob,
    blobToText,
    measureImageDimensions: measureImageBlobDimensions,
    putBlob: putMediaBlob,
    putBlobWithId: putMediaBlobWithId,
    putDataUrl: putMediaDataUrl,
    putText: putMediaText,
    getRecord: getMediaRecord,
    getBlob: getMediaBlob,
    getDataUrl: getMediaDataUrl,
    getText: getMediaText,
    acquireUrl: acquireMediaUrl,
    unpinUrl: unpinMediaUrl,
    revokeUrl: revokeMediaUrl,
    releaseAllUrls: releaseAllMediaUrls,
    deleteMany: deleteMediaMany,
    collectReferencedIds: collectReferencedMediaIds,
    gcUnused: gcUnusedMedia,
    migrateLegacyChats: migrateLegacyChatsMedia,
    buildCatalog: buildMediaCatalog
  };

  APP.cfg.HISTORY_COLOR_PRESETS = HISTORY_COLOR_PRESETS;
  APP.media = media;
  Object.assign(APP.core, {
    openDB, idbGet, idbGetStrict, idbGetAll, idbGetAllStrict, idbGetAllKeys, idbPut, idbDeleteMany, idbClear,
    buildSettingsSnapshot, persistSettings, normalizeChatScrollRecord, getChatScrollRecord, readNavState, saveNavState, recordChatScrollPosition, flushPendingPersistence, normalizeChatReference, normalizeChatAnchor, normalizeChatWorkingDoc, normalizeChatDirectives, getChatDirectivesCharCount, normalizeChatSummary, getChatSummaryPlainText, normalizeChatMemoryFields, formatChatAnchorForRead, sanitizeMessageForDB, sanitizeChatForDB, persistChat, sanitizeFolderForDB, persistFolders, waitForChatPersistence, syncChatArchiveFields, getChatArchiveMeta, getChatLoadedStartChunk, hasLoadedArchiveInRam, getChatUnloadedArchiveMeta, getChatUnloadedCount, getChatTotalMessageCount, getChatArchivedTextBytes, buildChatArchiveRecordsFromMessages, loadChatArchiveChunk, loadPreviousArchiveChunk, loadArchiveDownToChunk, loadFullChatMessages, loadChatMessagesSlice, trimChatToTail, trimAllChatsToTail, deleteChatArchive, migrateLongChatsToArchive, findChatIdsMatchingArchiveQuery, findMatchingArchiveChunkIndices, findArchiveChunkIndexForMessageId,
    pruneUsageLog24h, recordUsageEntry, normalizeResetTimestampMs, captureRateLimitHeaders,
    hasGeminiAiStudioKey, getPacificMidnightResetInfo, recordGeminiQuotaLimit, parseGeminiQuotaError,
    createNewChatObject, createNewFolderObject,
    isDescendantFolder, getFolderDescendantIds, getFolderSubtreeStats, normalizeFoldersTree,
    resolveHistoryColor, formatHistoryColorForCatalog, ensureHistoryFolderPath, invalidateHistoryCatalog, rebuildHistoryCatalog, getHistoryCatalog, resolveHistoryHandle, getHistoryHandleById, getFolderPathLabels, formatChatForLlmRead, searchHistoryCatalog, searchHistoryMessagesFull,
    ERROR_LOG_MAX_ENTRIES, logError, loadErrorLog, clearErrorLog, formatErrorLogText
  });
})(window.APP = window.APP || {});
