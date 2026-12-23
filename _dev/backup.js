(function (APP) {
  'use strict';

  const { state, cfg, core, bus } = APP;
  const {
    openDB, idbGet, idbGetAll, idbGetAllKeys, idbPut, idbDeleteMany, idbClear,
    buildSettingsSnapshot, persistSettings, readNavState, flushPendingPersistence,
    sanitizeChatForDB, sanitizeFolderForDB,
    waitForChatPersistence, getChatUnloadedArchiveMeta, getChatUnloadedCount,
    getChatArchivedTextBytes, loadFullChatMessages, buildChatArchiveRecordsFromMessages,
    clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    syncPinLockCacheFlag, getPersonaLoreKey,
    ensureVoicePresetsNormalized, findVoicePresetEntry, resolveVoicePresetKey,
    showToast, formatAbsoluteChatDate, pluralChats, pluralFolders
  } = core;

  const BACKUP_SCHEMA = 'bossbucket-backup';
  const BACKUP_VERSION = 2;
  const APP_VERSION = '1.10';
  const NAV_STORAGE_KEY = 'OpenRouterPWA_NavState_v1';
  const LORE_KV_PREFIX = (cfg && cfg.LORE_KV_PREFIX) || 'lore:';

  // Safe uncompressed payload budget for iOS Safari WebKit (~40 MB raw JSON -> compact gzip)
  const SAFE_CAP_BYTES = 40 * 1024 * 1024;
  const MEDIA_KINDS = new Set(['image', 'audio', 'video']);
  const SCHEDULER_TICK_MS = 60 * 1000;

  let backupBusy = false;
  let schedulerTimer = null;
  let startupCheckTimer = null;

  // Cached IndexedDB lore:* metrics for synchronous analyzeStorage()
  let cachedLoreBytesByPersona = Object.create(null);
  let cachedLoreNodesByPersona = Object.create(null);
  let loreStatsHydrated = false;
  let loreStatsLoading = false;

  const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  /* =========================================================================
     FORMATTING HELPERS
     ========================================================================= */
  function formatBytes(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${Math.round(b)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatIntervalLabel(totalMinutes) {
    const clamped = clampAutoBackupIntervalMin(totalMinutes);
    const d = Math.floor(clamped / 1440);
    const h = Math.floor((clamped % 1440) / 60);
    const m = clamped % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function buildBackupFilename(date, isGzip) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const yyyy = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `bossbucket-backup-${yyyy}-${mo}-${dd}-${hh}${mm}.${isGzip ? 'bbk.gz' : 'bbk.json'}`;
  }

  function estimateUtf8Bytes(str) {
    if (typeof str !== 'string' || !str.length) return 0;
    // Fast exact path for long ASCII base64 data URLs without allocating temporary buffers
    if (str.length >= 2048 && /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,/i.test(str.slice(0, 96))) {
      return str.length;
    }
    if (textEncoder) {
      return textEncoder.encode(str).length;
    }
    return str.length * 2;
  }

  function estimateJsonBytes(obj) {
    try {
      return estimateUtf8Bytes(JSON.stringify(obj));
    } catch (_) {
      return 0;
    }
  }

  /* =========================================================================
     LORE TREES (kv `lore:*`) STORAGE ACCOUNTING & COLLECTOR
     ========================================================================= */
  function collectValidPersonaIds() {
    const ids = new Set();
    if (Array.isArray(state.personas)) {
      for (let i = 0; i < state.personas.length; i++) {
        const p = state.personas[i];
        if (p && typeof p.id === 'string' && p.id.trim()) {
          ids.add(p.id.trim());
        }
      }
    }
    if (state.personaDraft && typeof state.personaDraft.id === 'string' && state.personaDraft.id.trim()) {
      ids.add(state.personaDraft.id.trim());
    }
    return ids;
  }

  async function readAllLoreEntriesFromDb() {
    if (APP.lore && typeof APP.lore.listAllLoreEntries === 'function') {
      return await APP.lore.listAllLoreEntries();
    }
    const allKv = await idbGetAll('kv');
    const entries = [];
    for (let i = 0; i < allKv.length; i++) {
      const row = allKv[i];
      if (!row || typeof row.key !== 'string' || !row.key.startsWith(LORE_KV_PREFIX)) continue;
      const personaId = row.key.slice(LORE_KV_PREFIX.length).trim();
      if (!personaId || !row.value || typeof row.value !== 'object') continue;
      entries.push({ key: row.key, personaId, tree: row.value });
    }
    return entries;
  }

  async function refreshLoreStorageEstimate() {
    if (loreStatsLoading) return;
    loreStatsLoading = true;
    try {
      const prevBytesSum = Object.values(cachedLoreBytesByPersona).reduce((a, b) => a + (Number(b) || 0), 0);
      const prevNodesSum = Object.values(cachedLoreNodesByPersona).reduce((a, b) => a + (Number(b) || 0), 0);

      const entries = await readAllLoreEntriesFromDb();
      const nextBytes = Object.create(null);
      const nextNodes = Object.create(null);
      let nextBytesSum = 0;
      let nextNodesSum = 0;

      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (!e || !e.personaId || !e.tree) continue;
        const nodes = Array.isArray(e.tree.nodes) ? e.tree.nodes : [];
        if (nodes.length === 0) continue;
        const sz = estimateJsonBytes(e.tree) + estimateUtf8Bytes(e.personaId) + 32;
        nextBytes[e.personaId] = sz;
        nextNodes[e.personaId] = nodes.length;
        nextBytesSum += sz;
        nextNodesSum += nodes.length;
      }

      cachedLoreBytesByPersona = nextBytes;
      cachedLoreNodesByPersona = nextNodes;
      loreStatsHydrated = true;

      if (nextBytesSum !== prevBytesSum || nextNodesSum !== prevNodesSum) {
        bus.emit('backups:updated');
      }
    } catch (_) {
    } finally {
      loreStatsLoading = false;
    }
  }

  function computeLiveLoreEstimate() {
    const validIds = collectValidPersonaIds();
    let loreBytes = 0;
    let loreNodeCount = 0;

    validIds.forEach((pid) => {
      let liveTree = null;
      if (APP.lore && typeof APP.lore.getCachedTree === 'function') {
        liveTree = APP.lore.getCachedTree(pid);
      }
      if (!liveTree && state.activeLoreTree && state.activeLoreTree.personaId === pid) {
        liveTree = state.activeLoreTree;
      }

      if (liveTree && typeof liveTree === 'object') {
        const nodes = Array.isArray(liveTree.nodes) ? liveTree.nodes : [];
        if (nodes.length > 0) {
          const sz = estimateJsonBytes(liveTree) + estimateUtf8Bytes(pid) + 32;
          cachedLoreBytesByPersona[pid] = sz;
          cachedLoreNodesByPersona[pid] = nodes.length;
          loreBytes += sz;
          loreNodeCount += nodes.length;
        } else {
          delete cachedLoreBytesByPersona[pid];
          delete cachedLoreNodesByPersona[pid];
        }
        return;
      }

      loreBytes += Number(cachedLoreBytesByPersona[pid]) || 0;
      loreNodeCount += Number(cachedLoreNodesByPersona[pid]) || 0;
    });

    if (!loreStatsHydrated && !loreStatsLoading) {
      refreshLoreStorageEstimate();
    }

    return { loreBytes, loreNodeCount };
  }

  async function collectLoreTreesForBackup() {
    const loreMap = Object.create(null);
    const validIds = collectValidPersonaIds();
    const entries = await readAllLoreEntriesFromDb();
    let loreNodeCount = 0;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || !e.personaId || !e.tree) continue;
      if (validIds.size > 0 && !validIds.has(e.personaId)) continue;
      const nodes = Array.isArray(e.tree.nodes) ? e.tree.nodes : [];
      const hasRawSrc = typeof e.tree.rawSource === 'string' && e.tree.rawSource.trim().length > 0;
      if (nodes.length === 0 && !hasRawSrc) continue;
      loreMap[e.personaId] = JSON.parse(JSON.stringify(e.tree));
      loreNodeCount += nodes.length;
    }

    // Ensure any in-RAM cached tree for a valid persona is also captured
    validIds.forEach((pid) => {
      if (loreMap[pid]) return;
      let liveTree = APP.lore && typeof APP.lore.getCachedTree === 'function'
        ? APP.lore.getCachedTree(pid)
        : null;
      if (!liveTree && state.activeLoreTree && state.activeLoreTree.personaId === pid) {
        liveTree = state.activeLoreTree;
      }
      if (liveTree && Array.isArray(liveTree.nodes) && liveTree.nodes.length > 0) {
        loreMap[pid] = JSON.parse(JSON.stringify(liveTree));
        loreNodeCount += liveTree.nodes.length;
      }
    });

    return { loreMap, loreNodeCount };
  }

  /* =========================================================================
     GZIP COMPRESSION / DECOMPRESSION (NATIVE STREAMS API + RAW JSON FALLBACK)
     ========================================================================= */
  function supportsNativeGzip() {
    return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
  }

  async function compressJsonString(jsonStr) {
    const rawBytes = textEncoder ? textEncoder.encode(jsonStr) : new Uint8Array(0);
    const rawLen = rawBytes.byteLength || jsonStr.length;

    if (supportsNativeGzip() && typeof Response !== 'undefined') {
      try {
        const cs = new CompressionStream('gzip');
        const stream = new Blob([rawBytes]).stream().pipeThrough(cs);
        const ab = await new Response(stream).arrayBuffer();
        const bytes = new Uint8Array(ab);
        return { bytes, rawBytes: rawLen, compressedBytes: bytes.byteLength, gzip: true };
      } catch (_) {}
    }

    return { bytes: rawBytes, rawBytes: rawLen, compressedBytes: rawBytes.byteLength, gzip: false };
  }

  async function decompressPayloadBytes(input) {
    let bytes;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else if (typeof Blob !== 'undefined' && input instanceof Blob) {
      bytes = new Uint8Array(await input.arrayBuffer());
    } else if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else {
      throw new Error('Invalid backup data format');
    }

    if (bytes.byteLength < 2) {
      throw new Error('Backup file is empty or corrupted');
    }

    const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (isGzip) {
      if (typeof DecompressionStream === 'undefined' || typeof Response === 'undefined') {
        throw new Error('Browser does not support gzip decompression');
      }
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const ab = await new Response(stream).arrayBuffer();
      const plainBytes = new Uint8Array(ab);
      return textDecoder ? textDecoder.decode(plainBytes) : new Response(plainBytes).text();
    }

    return textDecoder ? textDecoder.decode(bytes) : new Response(bytes).text();
  }

  /* =========================================================================
     STORAGE SCAN & ZERO-COPY CAP PLANNER (TEXT / DOCS / MEDIA / VOICE SAMPLES)
     Respects per-category inclusion flags & deduplicates shared SHA-256 mediaIds.
     ========================================================================= */
  function isMediaIdAlive(mediaId) {
    if (!mediaId) return false;
    if (APP.media && typeof APP.media.has === 'function') {
      if (!APP.media.isReady || APP.media.isReady()) {
        return APP.media.has(mediaId);
      }
    }
    return true;
  }

  function stripSensitiveKeysFromSettings(settingsObj) {
    if (!settingsObj || typeof settingsObj !== 'object') return;
    settingsObj.apiKeys = { openrouter: '', customUrl: '', elevenlabs: '' };
    if (Array.isArray(settingsObj.customProviderKeys)) {
      settingsObj.customProviderKeys = settingsObj.customProviderKeys.map((e) => (
        e && typeof e === 'object' ? Object.assign({}, e, { apiKey: '' }) : e
      ));
    }
    if (settingsObj.globalSelfHost && typeof settingsObj.globalSelfHost === 'object') {
      settingsObj.globalSelfHost = Object.assign({}, settingsObj.globalSelfHost, { apiKey: '' });
    }
    if (settingsObj.customStt && typeof settingsObj.customStt === 'object') {
      settingsObj.customStt = Object.assign({}, settingsObj.customStt, { apiKey: '', selfHostApiKey: '' });
    }
    if (settingsObj.webSearch && typeof settingsObj.webSearch === 'object') {
      settingsObj.webSearch = Object.assign({}, settingsObj.webSearch, { apiKey: '' });
    }
    if (Array.isArray(settingsObj.personas)) {
      settingsObj.personas = settingsObj.personas.map((p) => (
        p && typeof p === 'object'
          ? Object.assign({}, p, { customApiKey: '', selfHostApiKey: '' })
          : p
      ));
    }
    if (settingsObj.personaDraft && typeof settingsObj.personaDraft === 'object') {
      settingsObj.personaDraft = Object.assign({}, settingsObj.personaDraft, { customApiKey: '', selfHostApiKey: '' });
    }
    if (settingsObj.voicePresets && typeof settingsObj.voicePresets === 'object') {
      const nextVp = {};
      Object.keys(settingsObj.voicePresets).forEach((k) => {
        const vp = settingsObj.voicePresets[k];
        nextVp[k] = (vp && typeof vp === 'object')
          ? Object.assign({}, vp, { customApiKey: '', selfHostApiKey: '' })
          : vp;
      });
      settingsObj.voicePresets = nextVp;
    }
    if (settingsObj.voiceDraft && typeof settingsObj.voiceDraft === 'object') {
      settingsObj.voiceDraft = Object.assign({}, settingsObj.voiceDraft, { customApiKey: '', selfHostApiKey: '' });
    }
  }

  function scanCurrentStorage(includeApiKeys) {
    const incKeys = includeApiKeys !== undefined ? Boolean(includeApiKeys) : (state.backupIncludeApiKeys !== false);
    const incDocs = state.backupIncludeDocs !== false;
    const incMedia = state.backupIncludeMedia !== false;
    const incSamples = state.backupIncludeVoiceSamples !== false;

    const settingsSnap = buildSettingsSnapshot();
    if (!incKeys) {
      stripSensitiveKeysFromSettings(settingsSnap);
    }

    let voiceSamplesBytes = 0;
    const trimCandidates = [];

    // Strip voice sample dataUrls from settings copy to measure pure text settings separately
    const measurePresetSamples = (preset, scopeKey) => {
      if (!preset || !Array.isArray(preset.samples)) return;
      preset.samples.forEach((smp, sIdx) => {
        if (!smp || typeof smp.dataUrl !== 'string' || !smp.dataUrl) return;
        const sz = estimateUtf8Bytes(smp.dataUrl);
        voiceSamplesBytes += sz;
        if (incSamples) {
          trimCandidates.push({
            tier: 3, // Last resort only if voice samples alone exceed cap
            kind: 'voiceSample',
            bytes: sz,
            refKey: `vs:${scopeKey}:${sIdx}`
          });
        }
      });
    };

    const strippedPresets = {};
    Object.keys(settingsSnap.voicePresets || {}).forEach((k) => {
      const vp = settingsSnap.voicePresets[k];
      measurePresetSamples(vp, `p:${k}`);
      if (vp && typeof vp === 'object') {
        strippedPresets[k] = Object.assign({}, vp, {
          samples: Array.isArray(vp.samples)
            ? vp.samples.map((s) => ({ id: s.id, name: s.name, size: s.size }))
            : []
        });
      }
    });

    measurePresetSamples(settingsSnap.voiceDraft, 'draft');
    const strippedDraft = settingsSnap.voiceDraft && typeof settingsSnap.voiceDraft === 'object'
      ? Object.assign({}, settingsSnap.voiceDraft, {
          samples: Array.isArray(settingsSnap.voiceDraft.samples)
            ? settingsSnap.voiceDraft.samples.map((s) => ({ id: s.id, name: s.name, size: s.size }))
            : []
        })
      : null;

    const settingsTextShell = Object.assign({}, settingsSnap, {
      voicePresets: strippedPresets,
      voiceDraft: strippedDraft
    });

    const foldersClean = (Array.isArray(state.folders) ? state.folders : [])
      .map(sanitizeFolderForDB)
      .filter(Boolean);

    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const usage24h = (Array.isArray(state.usageLog) ? state.usageLog : [])
      .filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff24h);

    const navState = readNavState();
    const { loreBytes, loreNodeCount } = computeLiveLoreEstimate();

    let textBytes =
      estimateJsonBytes(settingsTextShell) +
      estimateJsonBytes(foldersClean) +
      estimateJsonBytes(usage24h) +
      estimateJsonBytes(navState) +
      estimateJsonBytes(state.modelCapsOverrides || {}) +
      estimateJsonBytes(state.ttsFormatOverrides || {}) +
      loreBytes +
      2048;

    let docsBytes = 0;
    let mediaBytes = 0;
    let chatCount = 0;
    let messageCount = 0;

    // Deduplicate content-addressed mediaIds so cloned chats never double-count storage
    const seenMediaIds = new Map();

    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !chat.id) continue;
      chatCount += 1;

      // Measure chat metadata and memory slots excluding heavy media blobs
      textBytes += 180 +
        estimateUtf8Bytes(chat.id) +
        estimateUtf8Bytes(chat.title || '') +
        estimateUtf8Bytes(chat.date || '') +
        (typeof chat.anchor === 'string' ? estimateUtf8Bytes(chat.anchor) : 0) +
        (chat.reference && typeof chat.reference.text === 'string' ? estimateUtf8Bytes(chat.reference.text) : 0) +
        (chat.workingDoc ? estimateJsonBytes(chat.workingDoc) : 0) +
        (Array.isArray(chat.directives) && chat.directives.length > 0 ? estimateJsonBytes(chat.directives) : 0) +
        (chat.summary ? estimateJsonBytes(chat.summary) : 0) +
        (chat.meta ? estimateJsonBytes(chat.meta) : 0);

      // Account for Reference slot images (stored in IDB `media` by mediaId)
      if (chat.reference && Array.isArray(chat.reference.images)) {
        for (let ri = 0; ri < chat.reference.images.length; ri++) {
          const rim = chat.reference.images[ri];
          if (!rim || !rim.mediaId) continue;
          textBytes += 110 + estimateUtf8Bytes(rim.name || '');
          if (!isMediaIdAlive(rim.mediaId) || seenMediaIds.has(rim.mediaId)) continue;
          const rawSize = Math.max(0, Number(rim.size) || 0);
          const encodedBytes = Math.ceil((rawSize * 4) / 3) + 96;
          seenMediaIds.set(rim.mediaId, {
            category: 'media',
            isTextDoc: false,
            bytes: encodedBytes,
            mimeType: rim.mimeType || 'image/jpeg'
          });
          mediaBytes += encodedBytes;
          if (incMedia) {
            trimCandidates.push({
              tier: 1,
              kind: 'media',
              bytes: encodedBytes,
              refKey: `media:${rim.mediaId}`
            });
          }
        }
      }

      // Account for unloaded archived messages & their media references without blocking IDB reads
      const unloadedCount = typeof getChatUnloadedCount === 'function' ? getChatUnloadedCount(chat) : 0;
      if (unloadedCount > 0) {
        messageCount += unloadedCount;
        textBytes += typeof getChatArchivedTextBytes === 'function' ? getChatArchivedTextBytes(chat) : 0;
        const unloadedMeta = typeof getChatUnloadedArchiveMeta === 'function' ? getChatUnloadedArchiveMeta(chat) : [];
        for (let ui = 0; ui < unloadedMeta.length; ui++) {
          const refs = unloadedMeta[ui] && unloadedMeta[ui].mediaRefs;
          if (!Array.isArray(refs)) continue;
          for (let ri = 0; ri < refs.length; ri++) {
            const ref = refs[ri];
            if (!ref || !ref.id || !isMediaIdAlive(ref.id) || seenMediaIds.has(ref.id)) continue;
            const isMedia = MEDIA_KINDS.has(ref.kind);
            const isTextDoc = ref.kind === 'text';
            const rawSize = Math.max(0, Number(ref.size) || 0);
            const encodedBytes = isTextDoc
              ? (rawSize + 96)
              : (Math.ceil((rawSize * 4) / 3) + 96);
            const category = isMedia ? 'media' : 'docs';
            seenMediaIds.set(ref.id, {
              category,
              isTextDoc,
              bytes: encodedBytes,
              mimeType: ref.mimeType || ''
            });
            if (isMedia) {
              mediaBytes += encodedBytes;
              if (incMedia) {
                trimCandidates.push({
                  tier: 1,
                  kind: 'media',
                  bytes: encodedBytes,
                  refKey: `media:${ref.id}`
                });
              }
            } else {
              docsBytes += encodedBytes;
              if (incDocs) {
                trimCandidates.push({
                  tier: 2,
                  kind: 'doc',
                  bytes: encodedBytes,
                  refKey: `media:${ref.id}`
                });
              }
            }
          }
        }
      }

      const msgs = Array.isArray(chat.messages) ? chat.messages : [];
      for (let mi = 0; mi < msgs.length; mi++) {
        const m = msgs[mi];
        if (!m) continue;
        messageCount += 1;

        textBytes += 140 +
          estimateUtf8Bytes(m.id || '') +
          estimateUtf8Bytes(m.text || '') +
          estimateUtf8Bytes(m.plainText || '') +
          estimateUtf8Bytes(m.html || '') +
          (Array.isArray(m.greetings) ? estimateJsonBytes(m.greetings) : 0) +
          (m.citations ? estimateJsonBytes(m.citations) : 0) +
          (m.usage ? estimateJsonBytes(m.usage) : 0);

        if (Array.isArray(m.attachments)) {
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (!att) continue;
            textBytes += 110 + estimateUtf8Bytes(att.name || '') + estimateUtf8Bytes(att.mimeType || '');

            const isMedia = MEDIA_KINDS.has(att.kind);

            if (att.mediaId) {
              if (!isMediaIdAlive(att.mediaId)) continue;
              if (!seenMediaIds.has(att.mediaId)) {
                const isTextDoc = att.kind === 'text';
                const rawSize = Math.max(0, Number(att.size) || 0);
                const encodedBytes = isTextDoc
                  ? (rawSize + 96)
                  : (Math.ceil((rawSize * 4) / 3) + 96);
                const category = isMedia ? 'media' : 'docs';
                seenMediaIds.set(att.mediaId, {
                  category,
                  isTextDoc,
                  bytes: encodedBytes,
                  mimeType: att.mimeType || ''
                });
                if (isMedia) {
                  mediaBytes += encodedBytes;
                  if (incMedia) {
                    trimCandidates.push({
                      tier: 1,
                      kind: 'media',
                      bytes: encodedBytes,
                      refKey: `media:${att.mediaId}`
                    });
                  }
                } else {
                  docsBytes += encodedBytes;
                  if (incDocs) {
                    trimCandidates.push({
                      tier: 2,
                      kind: 'doc',
                      bytes: encodedBytes,
                      refKey: `media:${att.mediaId}`
                    });
                  }
                }
              }
              continue;
            }

            // Legacy inline fallback (unmigrated attachment)
            const dataBytes = typeof att.dataUrl === 'string' ? estimateUtf8Bytes(att.dataUrl) : 0;
            const thumbBytes = typeof att.thumbUrl === 'string' ? estimateUtf8Bytes(att.thumbUrl) : 0;
            const textContentBytes = typeof att.textContent === 'string' ? estimateUtf8Bytes(att.textContent) : 0;
            const payloadBytes = dataBytes + thumbBytes + textContentBytes;

            if (payloadBytes > 0) {
              if (isMedia) {
                mediaBytes += payloadBytes;
                if (incMedia) {
                  trimCandidates.push({
                    tier: 1,
                    kind: 'media',
                    bytes: payloadBytes,
                    refKey: `att:${chat.id}:${m.id}:${ai}`
                  });
                }
              } else {
                docsBytes += payloadBytes;
                if (incDocs) {
                  trimCandidates.push({
                    tier: 2,
                    kind: 'doc',
                    bytes: payloadBytes,
                    refKey: `att:${chat.id}:${m.id}:${ai}`
                  });
                }
              }
            }
          }
        }

        if (Array.isArray(m.images)) {
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img) continue;
            if (img.mediaId) {
              textBytes += 96;
              if (!isMediaIdAlive(img.mediaId)) continue;
              if (!seenMediaIds.has(img.mediaId)) {
                const rawSize = Math.max(0, Number(img.size) || 0);
                const encodedBytes = Math.ceil((rawSize * 4) / 3) + 96;
                seenMediaIds.set(img.mediaId, {
                  category: 'media',
                  isTextDoc: false,
                  bytes: encodedBytes,
                  mimeType: img.mimeType || 'image/png'
                });
                mediaBytes += encodedBytes;
                if (incMedia) {
                  trimCandidates.push({
                    tier: 1,
                    kind: 'media',
                    bytes: encodedBytes,
                    refKey: `media:${img.mediaId}`
                  });
                }
              }
            } else if (typeof img.url === 'string') {
              const urlBytes = estimateUtf8Bytes(img.url);
              if (/^data:/i.test(img.url)) {
                mediaBytes += urlBytes;
                if (incMedia) {
                  trimCandidates.push({
                    tier: 1,
                    kind: 'media',
                    bytes: urlBytes,
                    refKey: `img:${chat.id}:${m.id}:${ii}`
                  });
                }
              } else {
                textBytes += urlBytes + 32;
              }
            }
          }
        }
      }
    }

    const totalBytes = textBytes + docsBytes + mediaBytes + voiceSamplesBytes;
    const activeBytes =
      textBytes +
      (incDocs ? docsBytes : 0) +
      (incMedia ? mediaBytes : 0) +
      (incSamples ? voiceSamplesBytes : 0);
    const overCap = activeBytes > SAFE_CAP_BYTES;

    // Plan deterministic trimming across INCLUDED categories only:
    // tier 1 (chat media) -> tier 2 (docs) -> tier 3 (voice samples), largest first
    const trimSet = new Set();
    let trimmedMediaCount = 0;
    let trimmedDocCount = 0;
    let trimmedVoiceSampleCount = 0;
    let trimmedBytes = 0;
    let estimatedFinalBytes = activeBytes;

    if (overCap) {
      trimCandidates.sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        return b.bytes - a.bytes;
      });
      for (let i = 0; i < trimCandidates.length && estimatedFinalBytes > SAFE_CAP_BYTES; i++) {
        const cand = trimCandidates[i];
        trimSet.add(cand.refKey);
        estimatedFinalBytes = Math.max(0, estimatedFinalBytes - cand.bytes);
        trimmedBytes += cand.bytes;
        if (cand.kind === 'media') trimmedMediaCount += 1;
        else if (cand.kind === 'doc') trimmedDocCount += 1;
        else trimmedVoiceSampleCount += 1;
      }
    }

    return {
      textBytes,
      loreBytes,
      loreNodeCount,
      docsBytes,
      mediaBytes,
      voiceSamplesBytes,
      totalBytes,
      activeBytes,
      safeCapBytes: SAFE_CAP_BYTES,
      overCap,
      chatCount,
      folderCount: foldersClean.length,
      messageCount,
      trimSet,
      seenMediaIds,
      includedFlags: { incKeys, incDocs, incMedia, incSamples },
      trimEstimate: {
        trimmedMediaCount,
        trimmedDocCount,
        trimmedVoiceSampleCount,
        trimmedTotalCount: trimmedMediaCount + trimmedDocCount + trimmedVoiceSampleCount,
        trimmedBytes,
        estimatedFinalBytes
      }
    };
  }

  function analyzeStorage() {
    const scan = scanCurrentStorage(state.backupIncludeApiKeys !== false);
    return {
      textBytes: scan.textBytes,
      loreBytes: scan.loreBytes,
      loreNodeCount: scan.loreNodeCount,
      docsBytes: scan.docsBytes,
      mediaBytes: scan.mediaBytes,
      voiceSamplesBytes: scan.voiceSamplesBytes,
      totalBytes: scan.totalBytes,
      activeBytes: scan.activeBytes,
      safeCapBytes: scan.safeCapBytes,
      overCap: scan.overCap,
      chatCount: scan.chatCount,
      folderCount: scan.folderCount,
      messageCount: scan.messageCount,
      trimEstimate: scan.trimEstimate
    };
  }

  /* =========================================================================
     BACKUP PAYLOAD BUILDER (ASYNC v2 WITH DEDUPLICATED `media` + `loreTrees`)
     Never mutates live APP.state.
     ========================================================================= */
  async function buildBackupPayload(includeApiKeys) {
    const incKeys = includeApiKeys !== undefined ? Boolean(includeApiKeys) : (state.backupIncludeApiKeys !== false);
    if (typeof waitForChatPersistence === 'function') {
      await waitForChatPersistence();
    }
    await refreshLoreStorageEstimate();
    const scan = scanCurrentStorage(incKeys);
    const { incDocs, incMedia, incSamples } = scan.includedFlags;
    const trimSet = scan.trimSet;

    const settingsSnap = buildSettingsSnapshot();
    const clonedSettings = JSON.parse(JSON.stringify(settingsSnap));
    if (!incKeys) {
      stripSensitiveKeysFromSettings(clonedSettings);
    }

    // Apply category exclusion or Tier 3 voice sample trims
    if (!incSamples || scan.trimEstimate.trimmedVoiceSampleCount > 0) {
      Object.keys(clonedSettings.voicePresets || {}).forEach((k) => {
        const vp = clonedSettings.voicePresets[k];
        if (vp && Array.isArray(vp.samples)) {
          vp.samples = !incSamples
            ? []
            : vp.samples.filter((_, idx) => !trimSet.has(`vs:p:${k}:${idx}`));
        }
      });
      if (clonedSettings.voiceDraft && Array.isArray(clonedSettings.voiceDraft.samples)) {
        clonedSettings.voiceDraft.samples = !incSamples
          ? []
          : clonedSettings.voiceDraft.samples.filter((_, idx) => !trimSet.has(`vs:draft:${idx}`));
      }
    }

    const foldersClean = (Array.isArray(state.folders) ? state.folders : [])
      .map(sanitizeFolderForDB)
      .filter(Boolean);

    const chatsOut = [];
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !chat.id) continue;
      const fullMsgs = (typeof loadFullChatMessages === 'function' && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(chat) > 0)
        ? await loadFullChatMessages(chat)
        : (Array.isArray(chat.messages) ? chat.messages : []);
      const base = sanitizeChatForDB(chat, fullMsgs);
      delete base.archivedCount;
      delete base.archiveChunkCount;
      delete base.archivedTextBytes;
      delete base.archiveMeta;

      if (base.reference && Array.isArray(base.reference.images)) {
        for (let ri = 0; ri < base.reference.images.length; ri++) {
          const rim = base.reference.images[ri];
          if (!rim || !rim.mediaId) continue;
          if (isMediaIdAlive(rim.mediaId) && !scan.seenMediaIds.has(rim.mediaId)) {
            scan.seenMediaIds.set(rim.mediaId, {
              category: 'media',
              isTextDoc: false,
              bytes: Math.max(0, Number(rim.size) || 0),
              mimeType: rim.mimeType || 'image/jpeg'
            });
          }
        }
      }
      const outMsgs = [];
      const srcMsgs = Array.isArray(base.messages) ? base.messages : [];

      for (let mi = 0; mi < srcMsgs.length; mi++) {
        const m = srcMsgs[mi];
        if (!m) continue;
        const msgCopy = Object.assign({}, m);

        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
          msgCopy.attachments = m.attachments.map((att, ai) => {
            if (!att) return att;
            const isMedia = MEDIA_KINDS.has(att.kind);
            const catIncluded = isMedia ? incMedia : incDocs;

            if (att.mediaId) {
              if (isMediaIdAlive(att.mediaId) && !scan.seenMediaIds.has(att.mediaId)) {
                scan.seenMediaIds.set(att.mediaId, {
                  category: isMedia ? 'media' : 'docs',
                  isTextDoc: att.kind === 'text',
                  bytes: Math.max(0, Number(att.size) || 0),
                  mimeType: att.mimeType || ''
                });
              }
              const kept = catIncluded && !trimSet.has(`media:${att.mediaId}`) && isMediaIdAlive(att.mediaId);
              const copy = Object.assign({}, att);
              if (!kept) {
                copy.offloaded = true;
                if (trimSet.has(`media:${att.mediaId}`)) copy.backupTrimmed = true;
              }
              return copy;
            }

            const key = `att:${chat.id}:${m.id}:${ai}`;
            if (catIncluded && !trimSet.has(key)) {
              return Object.assign({}, att);
            }
            return {
              id: att.id,
              name: att.name,
              kind: att.kind,
              mimeType: att.mimeType,
              size: att.size,
              w: att.w,
              h: att.h,
              offloaded: true,
              backupTrimmed: true
            };
          });
        }

        if (Array.isArray(m.images) && m.images.length > 0) {
          const keptImgs = [];
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img) continue;
            if (img.mediaId) {
              if (isMediaIdAlive(img.mediaId) && !scan.seenMediaIds.has(img.mediaId)) {
                scan.seenMediaIds.set(img.mediaId, {
                  category: 'media',
                  isTextDoc: false,
                  bytes: Math.max(0, Number(img.size) || 0),
                  mimeType: img.mimeType || 'image/png'
                });
              }
              keptImgs.push(Object.assign({}, img));
            } else if (typeof img.url === 'string' && /^data:/i.test(img.url)) {
              const key = `img:${chat.id}:${m.id}:${ii}`;
              if (incMedia && !trimSet.has(key)) {
                keptImgs.push(Object.assign({}, img));
              }
            } else {
              keptImgs.push(Object.assign({}, img));
            }
          }
          msgCopy.images = keptImgs.length > 0 ? keptImgs : undefined;
        }

        outMsgs.push(msgCopy);
      }

      base.messages = outMsgs;
      chatsOut.push(base);
    }

    // Serialize deduplicated media blobs from IndexedDB `media` store
    const mediaOut = Object.create(null);
    if (APP.media && typeof APP.media.getRecord === 'function') {
      for (const [mediaId, info] of scan.seenMediaIds.entries()) {
        const catIncluded = info.category === 'media' ? incMedia : incDocs;
        if (!catIncluded || trimSet.has(`media:${mediaId}`)) continue;
        const rec = await APP.media.getRecord(mediaId);
        if (!rec || !rec.blob) continue;
        if (info.isTextDoc) {
          const textVal = await APP.media.blobToText(rec.blob);
          mediaOut[mediaId] = {
            mimeType: rec.mimeType || info.mimeType || 'text/plain;charset=utf-8',
            text: textVal
          };
        } else {
          const b64 = await APP.media.blobToBase64(rec.blob);
          if (!b64) continue;
          const entry = {
            mimeType: rec.mimeType || info.mimeType || rec.blob.type || 'application/octet-stream',
            base64: b64
          };
          if (rec.w) entry.w = rec.w;
          if (rec.h) entry.h = rec.h;
          mediaOut[mediaId] = entry;
        }
      }
    }

    // Serialize all persona lore trees from IndexedDB `kv` (`lore:*`)
    const { loreMap, loreNodeCount } = await collectLoreTreesForBackup();

    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const usage24h = (Array.isArray(state.usageLog) ? state.usageLog : [])
      .filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff24h);

    const now = Date.now();
    const payload = {
      schema: BACKUP_SCHEMA,
      version: BACKUP_VERSION,
      appVersion: APP_VERSION,
      createdAt: now,
      includesApiKeys: incKeys,
      trimmedCount: scan.trimEstimate.trimmedTotalCount,
      settings: clonedSettings,
      folders: foldersClean,
      chats: chatsOut,
      media: mediaOut,
      loreTrees: loreMap,
      navState: readNavState(),
      usageLog: usage24h,
      rateLimitInfo: state.rateLimitInfo || null,
      modelRateLimits: state.modelRateLimits || {},
      modelCapsOverrides: state.modelCapsOverrides || {},
      ttsFormatOverrides: state.ttsFormatOverrides || {},
      creditsInfo: incKeys ? state.creditsInfo : null,
      keyInfo: incKeys ? state.keyInfo : null
    };

    return {
      payload,
      meta: {
        createdAt: now,
        chatCount: chatsOut.length,
        folderCount: foldersClean.length,
        loreNodeCount,
        trimmedCount: scan.trimEstimate.trimmedTotalCount,
        includesApiKeys: incKeys
      }
    };
  }

  /* =========================================================================
     LOCAL SNAPSHOTS (INDEXEDDB `backups` STORE — RING BUFFER)
     ========================================================================= */
  function extractSnapshotMeta(rec) {
    if (!rec || !rec.id) return null;
    return {
      id: rec.id,
      createdAt: Number(rec.createdAt) || 0,
      compressedBytes: Number(rec.compressedBytes) || 0,
      rawBytes: Number(rec.rawBytes) || 0,
      gzip: Boolean(rec.gzip),
      trimmedCount: Number(rec.trimmedCount) || 0,
      chatCount: Number(rec.chatCount) || 0,
      folderCount: Number(rec.folderCount) || 0,
      loreNodeCount: Number(rec.loreNodeCount) || 0,
      includesApiKeys: Boolean(rec.includesApiKeys)
    };
  }

  async function listSnapshots() {
    if (typeof openDB === 'function') {
      try {
        const db = await openDB();
        const items = await new Promise((resolve) => {
          try {
            const tx = db.transaction('backups', 'readonly');
            const store = tx.objectStore('backups');
            const out = [];
            const req = store.openCursor();
            req.onerror = () => resolve(null);
            req.onsuccess = (ev) => {
              const cursor = ev.target && ev.target.result;
              if (cursor) {
                const meta = extractSnapshotMeta(cursor.value);
                if (meta) out.push(meta);
                cursor.continue();
              } else {
                resolve(out);
              }
            };
          } catch (_) {
            resolve(null);
          }
        });
        if (Array.isArray(items)) {
          items.sort((a, b) => b.createdAt - a.createdAt);
          return items;
        }
      } catch (_) {}
    }

    const all = await idbGetAll('backups');
    if (!Array.isArray(all) || all.length === 0) return [];
    const items = all.map(extractSnapshotMeta).filter(Boolean);
    items.sort((a, b) => b.createdAt - a.createdAt);
    return items;
  }

  async function pruneSnapshotsToLimit(maxFilesOverride) {
    const maxFiles = clampAutoBackupMaxFiles(
      maxFilesOverride !== undefined ? maxFilesOverride : state.autoBackupMaxFiles
    );
    const list = await listSnapshots();
    if (list.length <= maxFiles) return 0;
    const toDelete = list.slice(maxFiles).map((r) => r.id);
    await idbDeleteMany('backups', toDelete);
    bus.emit('backups:updated');
    return toDelete.length;
  }

  async function deleteSnapshot(snapshotId) {
    if (!snapshotId) return false;
    const ok = await idbDeleteMany('backups', [snapshotId]);
    if (ok) bus.emit('backups:updated');
    return ok;
  }

  async function runAutoBackup(opts = {}) {
    if (backupBusy) return { ok: false, reason: 'busy' };
    backupBusy = true;
    try {
      flushPendingPersistence();
      let built = await buildBackupPayload(state.backupIncludeApiKeys !== false);
      const meta = built.meta;
      let jsonStr = JSON.stringify(built.payload);
      built = null;
      let packed = await compressJsonString(jsonStr);
      jsonStr = '';

      const compressedBytes = packed.compressedBytes;
      const id = `snap-${meta.createdAt}-${Math.floor(Math.random() * 10000)}`;
      let record = {
        id,
        createdAt: meta.createdAt,
        compressedBytes,
        rawBytes: packed.rawBytes,
        gzip: packed.gzip,
        trimmedCount: meta.trimmedCount,
        chatCount: meta.chatCount,
        folderCount: meta.folderCount,
        loreNodeCount: meta.loreNodeCount || 0,
        includesApiKeys: meta.includesApiKeys,
        payload: packed.bytes
      };
      packed = null;

      const saved = await idbPut('backups', record);
      record = null;
      if (!saved) {
        throw new Error('Failed to save local snapshot to IndexedDB');
      }

      state.lastAutoBackupAt = meta.createdAt;
      persistSettings(true);
      await pruneSnapshotsToLimit(state.autoBackupMaxFiles);
      bus.emit('backups:updated');

      if (!opts.silent) {
        showToast(`Auto-backup saved (${formatBytes(compressedBytes)})`);
      }
      return { ok: true, id, compressedBytes, trimmedCount: meta.trimmedCount };
    } catch (err) {
      if (!opts.silent) {
        showToast(err && err.message ? err.message : 'Auto-backup failed');
      }
      return { ok: false, error: err };
    } finally {
      backupBusy = false;
    }
  }

  async function maybeRunAutoBackup() {
    if (!state.autoBackupEnabled) return false;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
    if (
      backupBusy ||
      state.handsFree ||
      state.micStarting ||
      state.micState !== 'idle' ||
      state.generatingMsgId ||
      (state.ttsPlayingMsgId && !state.ttsPaused)
    ) return false;

    const intervalMs = clampAutoBackupIntervalMin(state.autoBackupIntervalMin) * 60 * 1000;
    const lastAt = Number(state.lastAutoBackupAt) || 0;
    const now = Date.now();

    if (lastAt > 0 && (now - lastAt) < intervalMs) {
      return false;
    }

    const res = await runAutoBackup({ silent: true });
    return Boolean(res && res.ok);
  }

  /* =========================================================================
     MANUAL FILE EXPORT (SHARE SHEET ON iOS / SAVE DIALOG ON DESKTOP)
     Does NOT insert into local IndexedDB snapshots list.
     ========================================================================= */
  async function createManualBackupFile() {
    if (backupBusy) return { ok: false, reason: 'busy' };
    backupBusy = true;
    try {
      flushPendingPersistence();
      let built = await buildBackupPayload(state.backupIncludeApiKeys !== false);
      const meta = built.meta;
      let jsonStr = JSON.stringify(built.payload);
      built = null;
      const packed = await compressJsonString(jsonStr);
      jsonStr = '';

      const mime = packed.gzip ? 'application/gzip' : 'application/json';
      const filename = buildBackupFilename(new Date(meta.createdAt), packed.gzip);
      const blob = new Blob([packed.bytes], { type: mime });

      const ua = navigator.userAgent || '';
      const isIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isMobileTouch = isIOS || /Android/i.test(ua);

      let shared = false;
      if (isMobileTouch && typeof navigator.share === 'function' && typeof File !== 'undefined') {
        try {
          const fileObj = new File([blob], filename, { type: mime });
          const canShare = typeof navigator.canShare !== 'function' || navigator.canShare({ files: [fileObj] });
          if (canShare) {
            await navigator.share({
              files: [fileObj],
              title: filename
            });
            shared = true;
          }
        } catch (shareErr) {
          if (shareErr && shareErr.name === 'AbortError') {
            return { ok: false, canceled: true };
          }
          // Fall through to anchor download if share failed (e.g., NotAllowedError after heavy gzip)
        }
      }

      if (!shared) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          try { document.body.removeChild(a); } catch (_) {}
          try { URL.revokeObjectURL(url); } catch (_) {}
        }, 4000);
      }

      const trimNote = meta.trimmedCount > 0 ? ` · trimmed attachments: ${meta.trimmedCount}` : '';
      showToast(`Backup ready (${formatBytes(packed.compressedBytes)}${trimNote})`);
      return { ok: true, filename, compressedBytes: packed.compressedBytes, trimmedCount: meta.trimmedCount };
    } catch (err) {
      showToast(err && err.message ? err.message : 'Failed to create backup');
      return { ok: false, error: err };
    } finally {
      backupBusy = false;
    }
  }

  /* =========================================================================
     RESTORE ENGINE (SNAPSHOT OR UPLOADED FILE -> CONFIRM -> FULL OVERWRITE)
     Supports both v2 (`payload.media` + `payload.loreTrees`) and legacy v1 payloads.
     ========================================================================= */
  function validateBackupPayload(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('File does not contain a valid backup object');
    }
    if (parsed.schema !== BACKUP_SCHEMA) {
      throw new Error('Unsupported file format (expected a bossbucket backup)');
    }
    if (!parsed.settings || typeof parsed.settings !== 'object') {
      throw new Error('Backup is missing app settings');
    }
    if (!Array.isArray(parsed.chats)) {
      throw new Error('Backup is missing chat list');
    }
    return parsed;
  }

  async function writeRestoredChatsBulk(chats) {
    const db = await openDB();
    const hasArchiveStore = db.objectStoreNames.contains('chatArchive');
    const storeNames = hasArchiveStore ? ['chats', 'chatArchive'] : ['chats'];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      const chatStore = tx.objectStore('chats');
      const archStore = hasArchiveStore ? tx.objectStore('chatArchive') : null;
      chatStore.clear();
      if (archStore) archStore.clear();

      chats.forEach((c) => {
        if (!c || !c.id) return;
        if (archStore && typeof buildChatArchiveRecordsFromMessages === 'function') {
          const packed = buildChatArchiveRecordsFromMessages(c.id, c.messages || [], c);
          const chatShell = Object.assign({}, c, {
            archiveMeta: packed.archiveMeta,
            archivedCount: packed.archivedCount,
            archiveChunkCount: packed.archiveChunkCount,
            archivedTextBytes: packed.archivedTextBytes
          });
          chatStore.put(sanitizeChatForDB(chatShell, packed.tailMessages));
          for (let i = 0; i < packed.archiveRecords.length; i++) {
            archStore.put(packed.archiveRecords[i]);
          }
        } else {
          chatStore.put(sanitizeChatForDB(c));
        }
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Failed to write chats'));
    });
  }

  async function writeRestoredMediaBulk(mediaDict) {
    await idbClear('media');
    if (!mediaDict || typeof mediaDict !== 'object' || !APP.media) return;
    const keys = Object.keys(mediaDict);
    for (let i = 0; i < keys.length; i++) {
      const mediaId = keys[i];
      const entry = mediaDict[mediaId];
      if (!mediaId || !entry || typeof entry !== 'object') continue;
      let blob = null;
      const mimeType = String(entry.mimeType || 'application/octet-stream').trim();
      if (typeof entry.text === 'string') {
        blob = new Blob([entry.text], { type: mimeType || 'text/plain;charset=utf-8' });
      } else if (typeof entry.base64 === 'string' && entry.base64) {
        try {
          blob = APP.media.base64ToBlob(entry.base64, mimeType);
        } catch (_) {
          blob = null;
        }
      }
      if (!blob) continue;
      await APP.media.putBlobWithId(mediaId, blob, {
        mimeType,
        w: entry.w,
        h: entry.h
      });
    }
  }

  async function writeRestoredLoreTreesBulk(loreTreesDict) {
    const allKvKeys = typeof idbGetAllKeys === 'function'
      ? await idbGetAllKeys('kv')
      : (await idbGetAll('kv')).map((r) => r && r.key).filter(Boolean);
    const oldLoreKeys = (Array.isArray(allKvKeys) ? allKvKeys : [])
      .filter((k) => typeof k === 'string' && k.startsWith(LORE_KV_PREFIX));
    if (oldLoreKeys.length > 0) {
      await idbDeleteMany('kv', oldLoreKeys);
    }

    cachedLoreBytesByPersona = Object.create(null);
    cachedLoreNodesByPersona = Object.create(null);
    loreStatsHydrated = false;
    state.activeLoreTree = null;
    state.chatLoreStates = {};

    if (!loreTreesDict || typeof loreTreesDict !== 'object') return;
    const keys = Object.keys(loreTreesDict);
    for (let i = 0; i < keys.length; i++) {
      const rawKey = keys[i];
      const pid = rawKey.startsWith(LORE_KV_PREFIX)
        ? rawKey.slice(LORE_KV_PREFIX.length).trim()
        : String(rawKey || '').trim();
      const rawTree = loreTreesDict[rawKey];
      if (!pid || !rawTree || typeof rawTree !== 'object') continue;
      const normalizedTree = (APP.lore && typeof APP.lore.normalizeTree === 'function')
        ? APP.lore.normalizeTree(rawTree, pid)
        : Object.assign({ version: 1, personaId: pid, updatedAt: Date.now(), nodes: [] }, rawTree, { personaId: pid });
      const hasRawSrc = typeof normalizedTree.rawSource === 'string' && normalizedTree.rawSource.trim().length > 0;
      if ((!Array.isArray(normalizedTree.nodes) || normalizedTree.nodes.length === 0) && !hasRawSrc) continue;
      const kvKey = typeof getPersonaLoreKey === 'function'
        ? getPersonaLoreKey(pid)
        : `${LORE_KV_PREFIX}${pid}`;
      if (kvKey) {
        await idbPut('kv', { key: kvKey, value: normalizedTree });
      }
    }
  }

  async function applyBackupPayload(payload) {
    if (APP.tts && typeof APP.tts.stop === 'function') APP.tts.stop();
    if (APP.chat && typeof APP.chat.abort === 'function') APP.chat.abort(false, true);
    if (APP.media && typeof APP.media.releaseAllUrls === 'function') APP.media.releaseAllUrls();

    const restoredSettings = JSON.parse(JSON.stringify(payload.settings));
    const includesKeys = payload.includesApiKeys !== false;

    if (!includesKeys) {
      // Preserve current device's API keys across all provider slots when restoring a keyless backup
      restoredSettings.apiKeys = {
        openrouter: (state.apiKeys && state.apiKeys.openrouter) || '',
        customUrl: (state.apiKeys && state.apiKeys.customUrl) || '',
        elevenlabs: (state.apiKeys && state.apiKeys.elevenlabs) || ''
      };
      if (Array.isArray(state.customProviderKeys) && state.customProviderKeys.some((e) => e && e.apiKey)) {
        restoredSettings.customProviderKeys = JSON.parse(JSON.stringify(state.customProviderKeys));
      }
      if (state.globalSelfHost && state.globalSelfHost.apiKey) {
        restoredSettings.globalSelfHost = Object.assign(
          {},
          restoredSettings.globalSelfHost && typeof restoredSettings.globalSelfHost === 'object' ? restoredSettings.globalSelfHost : {},
          { apiKey: state.globalSelfHost.apiKey }
        );
      }
      if (state.customStt && (state.customStt.apiKey || state.customStt.selfHostApiKey)) {
        restoredSettings.customStt = Object.assign(
          {},
          restoredSettings.customStt && typeof restoredSettings.customStt === 'object' ? restoredSettings.customStt : {},
          {
            apiKey: state.customStt.apiKey || '',
            selfHostApiKey: state.customStt.selfHostApiKey || ''
          }
        );
      }
      if (state.webSearch && state.webSearch.apiKey) {
        restoredSettings.webSearch = Object.assign(
          {},
          restoredSettings.webSearch && typeof restoredSettings.webSearch === 'object' ? restoredSettings.webSearch : {},
          { apiKey: state.webSearch.apiKey }
        );
      }
    } else if (!restoredSettings.apiKeys || typeof restoredSettings.apiKeys !== 'object') {
      restoredSettings.apiKeys = { openrouter: '', customUrl: '', elevenlabs: '' };
    }

    // Ensure restored voice presets have stable independent IDs and migrate legacy linkedVoice references
    if (restoredSettings.voicePresets && typeof restoredSettings.voicePresets === 'object') {
      if (typeof ensureVoicePresetsNormalized === 'function') {
        ensureVoicePresetsNormalized(restoredSettings.voicePresets);
      }
      if (restoredSettings.activeVoicePreset && typeof resolveVoicePresetKey === 'function') {
        const resolvedKey = resolveVoicePresetKey(restoredSettings.activeVoicePreset, restoredSettings.voicePresets);
        if (resolvedKey) restoredSettings.activeVoicePreset = resolvedKey;
      }
      const migrateVoiceRef = (ref) => {
        if (!ref || typeof ref !== 'string') return '';
        const found = typeof findVoicePresetEntry === 'function'
          ? findVoicePresetEntry(ref, restoredSettings.voicePresets)
          : null;
        return found ? found.id : '';
      };
      if (Array.isArray(restoredSettings.personas)) {
        restoredSettings.personas.forEach((p) => {
          if (p && typeof p === 'object' && p.linkedVoice) {
            p.linkedVoice = migrateVoiceRef(p.linkedVoice);
          }
        });
      }
      if (restoredSettings.personaDraft && typeof restoredSettings.personaDraft === 'object' && restoredSettings.personaDraft.linkedVoice) {
        restoredSettings.personaDraft.linkedVoice = migrateVoiceRef(restoredSettings.personaDraft.linkedVoice);
      }
    }

    const restoredFolders = (Array.isArray(payload.folders) ? payload.folders : [])
      .map(sanitizeFolderForDB)
      .filter(Boolean);

    const restoredChats = (Array.isArray(payload.chats) ? payload.chats : [])
      .filter((c) => c && typeof c === 'object' && c.id)
      .map(sanitizeChatForDB);

    // Prune imported usage log to the last 24h; older usage will naturally refresh from OpenRouter on boot
    const cutoff24h = Date.now() - 24 * 60 * 60 * 1000;
    const restoredUsageLog = (Array.isArray(payload.usageLog) ? payload.usageLog : [])
      .filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff24h);

    // Clear ephemeral TTS cache + stale disk index, restore media store (v2) or clear for v1 migration on reload, overwrite chats atomically
    await idbClear('ttsCache');
    await idbDeleteMany('kv', ['ttsCacheIndex_v1']);
    await writeRestoredMediaBulk(payload.media && typeof payload.media === 'object' ? payload.media : null);
    await writeRestoredChatsBulk(restoredChats);

    // Replace all lore:* entries in kv before writing restored settings
    const loreDict = payload.loreTrees && typeof payload.loreTrees === 'object' ? payload.loreTrees : null;
    await writeRestoredLoreTreesBulk(loreDict);

    // Write KV stores
    await idbPut('kv', { key: 'settings', value: restoredSettings });
    await idbPut('kv', { key: 'customProviderKeys', value: Array.isArray(restoredSettings.customProviderKeys) ? restoredSettings.customProviderKeys : [] });
    await idbPut('kv', { key: 'folders', value: restoredFolders });
    await idbPut('kv', { key: 'usageLog', value: restoredUsageLog });

    if (typeof syncPinLockCacheFlag === 'function') {
      syncPinLockCacheFlag(restoredSettings.pinMode, restoredSettings.pinHash);
    }
    if (typeof core.applyColorScheme === 'function') {
      core.applyColorScheme(restoredSettings.colorScheme, { cache: true });
    }

    if (payload.rateLimitInfo && typeof payload.rateLimitInfo === 'object') {
      await idbPut('kv', { key: 'rateLimitInfo', value: payload.rateLimitInfo });
    }
    if (payload.modelRateLimits && typeof payload.modelRateLimits === 'object') {
      await idbPut('kv', { key: 'modelRateLimits', value: payload.modelRateLimits });
    }
    if (payload.modelCapsOverrides && typeof payload.modelCapsOverrides === 'object') {
      await idbPut('kv', { key: 'modelCapsOverrides', value: payload.modelCapsOverrides });
    }
    if (payload.ttsFormatOverrides && typeof payload.ttsFormatOverrides === 'object') {
      await idbPut('kv', { key: 'ttsFormatOverrides', value: payload.ttsFormatOverrides });
    }
    if (includesKeys && payload.creditsInfo && typeof payload.creditsInfo === 'object') {
      await idbPut('kv', { key: 'creditsInfo', value: payload.creditsInfo });
    }
    if (includesKeys && payload.keyInfo && typeof payload.keyInfo === 'object') {
      await idbPut('kv', { key: 'keyInfo', value: payload.keyInfo });
    }

    // Restore synchronous nav state (active chat, scroll offsets, expanded folders)
    try {
      if (window.localStorage) {
        const nav = payload.navState && typeof payload.navState === 'object' ? payload.navState : {};
        const validChatIds = new Set(restoredChats.map((c) => c.id));
        const validFolderIds = new Set(restoredFolders.map((f) => f.id));

        const nextActiveChat = (typeof nav.activeChatId === 'string' && validChatIds.has(nav.activeChatId))
          ? nav.activeChatId
          : (typeof restoredSettings.activeChatId === 'string' && validChatIds.has(restoredSettings.activeChatId)
              ? restoredSettings.activeChatId
              : (restoredChats[0] ? restoredChats[0].id : null));

        const cleanScroll = {};
        if (nav.scrollByChatId && typeof nav.scrollByChatId === 'object') {
          Object.keys(nav.scrollByChatId).forEach((k) => {
            if (!validChatIds.has(k)) return;
            const v = Number(nav.scrollByChatId[k]);
            if (Number.isFinite(v) && v >= 0) cleanScroll[k] = Math.round(v);
          });
        }

        const cleanExpanded = Array.isArray(nav.expandedFolderIds)
          ? nav.expandedFolderIds.filter((fid) => typeof fid === 'string' && validFolderIds.has(fid))
          : [];

        window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
          activeChatId: nextActiveChat,
          scrollByChatId: cleanScroll,
          expandedFolderIds: cleanExpanded
        }));
      }
    } catch (_) {}
  }

  async function confirmAndRestorePayload(payload, sourceLabel) {
    const chatCount = Array.isArray(payload.chats) ? payload.chats.length : 0;
    const folderCount = Array.isArray(payload.folders) ? payload.folders.length : 0;
    let loreNodeCount = 0;
    if (payload.loreTrees && typeof payload.loreTrees === 'object') {
      Object.keys(payload.loreTrees).forEach((pid) => {
        const t = payload.loreTrees[pid];
        if (t && Array.isArray(t.nodes)) loreNodeCount += t.nodes.length;
      });
    }
    const dateStr = payload.createdAt ? formatAbsoluteChatDate(new Date(payload.createdAt)) : '';
    const keysNote = payload.includesApiKeys !== false
      ? 'API keys will be restored from the backup.'
      : 'API keys are not included — your current keys will be kept.';

    const parts = [];
    if (sourceLabel) parts.push(sourceLabel);
    if (dateStr) parts.push(`from ${dateStr}`);
    const head = parts.join(' ');
    const countParts = [pluralChats(chatCount), pluralFolders(folderCount)];
    if (loreNodeCount > 0) {
      countParts.push(`${loreNodeCount} lore ${loreNodeCount === 1 ? 'node' : 'nodes'}`);
    }
    const counts = countParts.join(', ');
    const message = `Restore data (${head ? head + ' · ' : ''}${counts})? Current chats and settings will be replaced. ${keysNote}`;

    if (APP.modal && typeof APP.modal.openConfirm === 'function') {
      const ok = await APP.modal.openConfirm({
        title: 'Restore Backup?',
        message,
        confirmLabel: 'Restore',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!ok) return { ok: false, canceled: true };
    }

    await applyBackupPayload(payload);
    showToast('Backup restored, reloading…');
    setTimeout(() => {
      try { window.location.reload(); } catch (_) {}
    }, 280);
    return { ok: true };
  }

  async function restoreFromSnapshot(snapshotId) {
    if (backupBusy || !snapshotId) return { ok: false };
    backupBusy = true;
    try {
      const rec = await idbGet('backups', snapshotId);
      if (!rec || !rec.payload) {
        showToast('Local backup not found');
        return { ok: false };
      }
      const jsonStr = await decompressPayloadBytes(rec.payload);
      const parsed = validateBackupPayload(JSON.parse(jsonStr));
      return await confirmAndRestorePayload(parsed, 'Auto-backup');
    } catch (err) {
      showToast(err && err.message ? err.message : 'Failed to restore backup');
      return { ok: false, error: err };
    } finally {
      backupBusy = false;
    }
  }

  async function restoreFromFile(file) {
    if (backupBusy || !file) return { ok: false };
    backupBusy = true;
    try {
      const ab = await file.arrayBuffer();
      const jsonStr = await decompressPayloadBytes(ab);
      const parsed = validateBackupPayload(JSON.parse(jsonStr));
      const cleanName = String(file.name || 'File').slice(0, 48);
      return await confirmAndRestorePayload(parsed, cleanName);
    } catch (err) {
      showToast(err && err.message ? err.message : 'Failed to read backup file');
      return { ok: false, error: err };
    } finally {
      backupBusy = false;
    }
  }

  /* =========================================================================
     AUTO-BACKUP SCHEDULER & LORE CHANGE SYNC
     ========================================================================= */
  if (bus && typeof bus.on === 'function') {
    bus.on('lore:changed', () => {
      refreshLoreStorageEstimate();
    });
  }

  function startScheduler() {
    clearTimeout(startupCheckTimer);
    clearInterval(schedulerTimer);
    refreshLoreStorageEstimate();

    startupCheckTimer = setTimeout(() => {
      startupCheckTimer = null;
      maybeRunAutoBackup();
    }, 4000);

    schedulerTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        maybeRunAutoBackup();
      }
    }, SCHEDULER_TICK_MS);
  }

  APP.backup = {
    SAFE_CAP_BYTES,
    formatBytes,
    formatIntervalLabel,
    analyzeStorage,
    refreshLoreStats: refreshLoreStorageEstimate,
    createManualBackupFile,
    runAutoBackup,
    maybeRunAutoBackup,
    listSnapshots,
    deleteSnapshot,
    pruneSnapshotsToLimit,
    restoreFromSnapshot,
    restoreFromFile,
    startScheduler,
    isBusy: () => backupBusy
  };
})(window.APP = window.APP || {});
