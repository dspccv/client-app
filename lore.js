(function (APP) {
  'use strict';

  const { state, bus, cfg, core } = APP;

  /* =========================================================================
     CONSTANTS & STOP-WORD FILTERS
     ========================================================================= */
  const LORE_TREE_VERSION = 1;
  const MAX_NODES_PER_TREE = 400;
  const MAX_NODE_CONTENT_CHARS = 24000;
  const MAX_KEY_LEN = 80;
  const MAX_KEYS_PER_NODE = 32;
  const MAX_LINKS_PER_NODE = 24;

  const GENERIC_STOP_KEYS = new Set([
    'a', 'an', 'the', 'and', 'or', 'but', 'for', 'nor', 'with', 'from', 'into', 'onto',
    'this', 'that', 'these', 'those', 'they', 'them', 'their', 'there', 'here', 'where',
    'when', 'what', 'which', 'who', 'whom', 'whose', 'how', 'why', 'about', 'after',
    'before', 'during', 'under', 'over', 'between', 'through', 'above', 'below',
    'system', 'project', 'user', 'assistant', 'character', 'person', 'people', 'human',
    'world', 'city', 'place', 'area', 'thing', 'stuff', 'story', 'lore', 'note', 'notes',
    'info', 'information', 'data', 'text', 'file', 'document', 'section', 'part', 'item',
    'main', 'general', 'other', 'basic', 'summary', 'overview', 'details', 'history',
    'система', 'проект', 'человек', 'люди', 'город', 'место', 'мир', 'история', 'файл',
    'текст', 'данные', 'раздел', 'часть', 'информация', 'описание', 'заметка', 'общее'
  ]);

  const CORE_HEADING_RE = /\b(?:personality|appearance|look|looks|speech|voice|dialogue|mannerism|trait|traits|identity|profile|abilities|combat|skill|skills|psychology|behavior|mandate|role|objective|scope|rules|constraints|principles|persona)\b/i;
  const LORE_HEADING_RE = /\b(?:world|setting|lore|universe|history|background|backstory|character|characters|cast|npc|npcs|faction|factions|organization|organizations|corporation|corporations|location|locations|district|districts|geography|timeline|glossary|terms|equipment|gear|inventory|cyberware|magic|technology|architecture|modules|dependencies|compliance|policies|stakeholders|clients|deals|playbook|reference)\b/i;
  const ENTITY_LIST_HEADING_RE = /\b(?:main characters|characters|cast|npcs|factions|organizations|locations|districts|glossary|stakeholders|clients|team|crew|modules|services)\b/i;

  const SELECTIVE_LOGIC_MODES = ['and_any', 'and_all', 'not_any', 'not_all'];

  const treeCache = new Map();

  /* =========================================================================
     TOKEN ESTIMATION, SLUGS & MACRO RESOLUTION
     ========================================================================= */
  function estimateTokens(text) {
    if (!text) return 0;
    const s = String(text);
    return Math.max(1, Math.ceil(s.length / 3.6));
  }

  function slugifyId(raw, fallback = 'node') {
    const base = String(raw || '')
      .toLowerCase()
      .replace(/\{\{[^}]+\}\}/g, '')
      .replace(/[^a-z0-9\u0400-\u04ff]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 42);
    return base || fallback;
  }

  function makeUniqueNodeId(base, usedSet) {
    const clean = slugifyId(base, 'node');
    if (!usedSet.has(clean)) {
      usedSet.add(clean);
      return clean;
    }
    let n = 2;
    while (usedSet.has(`${clean}_${n}`)) n += 1;
    const finalId = `${clean}_${n}`;
    usedSet.add(finalId);
    return finalId;
  }

  function getPersonaCharDisplayName(persona) {
    const p = persona && typeof persona === 'object' ? persona : core.getActivePersona();
    if (!p) return 'Assistant';
    const nick = typeof p.nickname === 'string' ? p.nickname.trim() : '';
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    return nick || name || 'Assistant';
  }

  function resolveMacros(text, personaOverride = null, userProfileOverride = null) {
    if (typeof text !== 'string' || !text) return '';
    const p = personaOverride && typeof personaOverride === 'object' ? personaOverride : core.getActivePersona();
    const u = userProfileOverride && typeof userProfileOverride === 'object'
      ? userProfileOverride
      : core.getEffectiveUserProfile(p);
    const charDisplay = getPersonaCharDisplayName(p);
    const charLegal = (p && typeof p.name === 'string' && p.name.trim()) ? p.name.trim() : charDisplay;
    const userDisplay = (u && typeof u.name === 'string' && u.name.trim()) ? u.name.trim() : 'User';

    return text
      .replace(/\{\{\s*char\s*\}\}/gi, charDisplay)
      .replace(/\{\{\s*char_name\s*\}\}/gi, charLegal)
      .replace(/\{\{\s*bot\s*\}\}/gi, charDisplay)
      .replace(/<bot>/gi, charDisplay)
      .replace(/\{\{\s*user\s*\}\}/gi, userDisplay)
      .replace(/<user>/gi, userDisplay)
      .replace(/\{\{\s*original\s*\}\}/gi, '');
  }

  /* =========================================================================
     LORE NODE & TREE NORMALIZATION + INDEXEDDB PERSISTENCE
     ========================================================================= */
  function normalizeSelectiveLogic(raw) {
    if (typeof raw === 'number') {
      if (raw === 1) return 'not_all';
      if (raw === 2) return 'not_any';
      if (raw === 3) return 'and_all';
      return 'and_any';
    }
    const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (SELECTIVE_LOGIC_MODES.includes(s)) return s;
    return 'and_any';
  }

  function normalizeKeyList(raw, filterGeneric = false) {
    const arr = Array.isArray(raw)
      ? raw
      : (typeof raw === 'string' ? raw.split(/[,;\n]+/) : []);
    const out = [];
    const seen = new Set();
    for (let i = 0; i < arr.length && out.length < MAX_KEYS_PER_NODE; i++) {
      if (typeof arr[i] !== 'string') continue;
      const clean = arr[i].replace(/\s+/g, ' ').trim().slice(0, MAX_KEY_LEN);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (filterGeneric && (lower.length < 3 || GENERIC_STOP_KEYS.has(lower))) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push(clean);
    }
    return out;
  }

  function normalizeLinkList(raw, selfId = '') {
    const arr = Array.isArray(raw)
      ? raw
      : (typeof raw === 'string' ? raw.split(/[,;\n]+/) : []);
    const out = [];
    const seen = new Set();
    for (let i = 0; i < arr.length && out.length < MAX_LINKS_PER_NODE; i++) {
      if (typeof arr[i] !== 'string') continue;
      const clean = arr[i].trim().slice(0, 64);
      if (!clean || clean === selfId || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }

  function buildAutoSummary(title, content) {
    const clean = String(content || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return String(title || '').slice(0, 120);
    const firstSentence = clean.match(/^(.{20,140}?[.!?])(?:\s|$)/);
    if (firstSentence) return firstSentence[1].trim();
    return clean.length > 130 ? `${clean.slice(0, 129).trim()}…` : clean;
  }

  function normalizeNode(raw, index = 0, usedIds = null) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const title = typeof src.title === 'string' && src.title.trim()
      ? src.title.trim().slice(0, 100)
      : (typeof src.name === 'string' && src.name.trim()
        ? src.name.trim().slice(0, 100)
        : (typeof src.comment === 'string' && src.comment.trim()
          ? src.comment.trim().slice(0, 100)
          : `Entry ${index + 1}`));

    const rawId = typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 64)
      : slugifyId(title, `node_${index + 1}`);
    const id = usedIds ? makeUniqueNodeId(rawId, usedIds) : rawId;

    const content = typeof src.content === 'string'
      ? src.content.replace(/\r\n/g, '\n').trim().slice(0, MAX_NODE_CONTENT_CHARS)
      : '';
    const summary = typeof src.summary === 'string' && src.summary.trim()
      ? src.summary.replace(/\s+/g, ' ').trim().slice(0, 180)
      : buildAutoSummary(title, content);

    const parentRaw = typeof src.parentId === 'string' ? src.parentId.trim().slice(0, 64) : '';
    const parentId = parentRaw && parentRaw !== id ? parentRaw : null;

    const prioNum = Number(src.priority);
    const priority = Number.isFinite(prioNum) ? Math.max(-1000, Math.min(10000, Math.round(prioNum))) : 100;

    let stickyTurns = null;
    if (src.stickyTurns !== null && src.stickyTurns !== undefined && src.stickyTurns !== '') {
      const st = Number(src.stickyTurns);
      if (Number.isFinite(st)) {
        stickyTurns = Math.max(0, Math.min(cfg.LORE_DEFAULTS.maxStickyTurns, Math.round(st)));
      }
    }

    const keys = normalizeKeyList(src.keys !== undefined ? src.keys : src.key, false);
    const secondaryKeys = normalizeKeyList(
      src.secondaryKeys !== undefined ? src.secondaryKeys : src.secondary_keys,
      false
    );

    return {
      id,
      parentId,
      title,
      summary,
      keys,
      secondaryKeys,
      selective: Boolean(src.selective && secondaryKeys.length > 0),
      selectiveLogic: normalizeSelectiveLogic(
        src.selectiveLogic !== undefined ? src.selectiveLogic : src.selective_logic
      ),
      useRegex: Boolean(src.useRegex !== undefined ? src.useRegex : src.use_regex),
      caseSensitive: Boolean(src.caseSensitive !== undefined ? src.caseSensitive : src.case_sensitive),
      constant: Boolean(src.constant),
      hidden: Boolean(src.hidden),
      enabled: src.enabled !== false,
      priority,
      stickyTurns,
      links: normalizeLinkList(src.links, id),
      content
    };
  }

  function createEmptyTree(personaId = '') {
    return {
      version: LORE_TREE_VERSION,
      personaId: String(personaId || '').trim(),
      updatedAt: Date.now(),
      nodes: []
    };
  }

  function normalizeTree(raw, personaId = '') {
    const src = raw && typeof raw === 'object' ? raw : {};
    const pid = String(personaId || src.personaId || '').trim();
    const rawNodes = Array.isArray(src.nodes) ? src.nodes : [];
    const usedIds = new Set();
    const nodes = [];

    for (let i = 0; i < rawNodes.length && nodes.length < MAX_NODES_PER_TREE; i++) {
      const n = normalizeNode(rawNodes[i], i, usedIds);
      if (n.content || n.title) nodes.push(n);
    }

    const idSet = new Set(nodes.map((n) => n.id));
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.parentId && !idSet.has(n.parentId)) n.parentId = null;
      n.links = n.links.filter((lid) => lid !== n.id && idSet.has(lid));
    }

    // Break any parent cycles
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const visited = new Set([n.id]);
      let cur = n.parentId;
      while (cur) {
        if (visited.has(cur)) {
          n.parentId = null;
          break;
        }
        visited.add(cur);
        const parent = byId.get(cur);
        cur = parent ? parent.parentId : null;
      }
    }

    return {
      version: LORE_TREE_VERSION,
      personaId: pid,
      updatedAt: typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) && src.updatedAt > 0
        ? Math.floor(src.updatedAt)
        : Date.now(),
      nodes
    };
  }

  function getCachedTree(personaId) {
    const pid = String(personaId || '').trim();
    if (!pid) return null;
    return treeCache.get(pid) || null;
  }

  async function loadTree(personaId) {
    const pid = String(personaId || '').trim();
    if (!pid) return createEmptyTree('');
    if (treeCache.has(pid)) {
      const cached = treeCache.get(pid);
      const active = core.getActivePersona();
      if (active && active.id === pid) state.activeLoreTree = cached;
      return cached;
    }
    const kvKey = core.getPersonaLoreKey(pid);
    const rec = kvKey ? await core.idbGet('kv', kvKey) : null;
    const tree = rec && rec.value ? normalizeTree(rec.value, pid) : createEmptyTree(pid);
    treeCache.set(pid, tree);
    const active = core.getActivePersona();
    if (active && active.id === pid) {
      state.activeLoreTree = tree;
    }
    return tree;
  }

  async function saveTree(personaId, rawTree, opts = {}) {
    const pid = String(personaId || '').trim();
    if (!pid) return null;
    const tree = normalizeTree(rawTree, pid);
    tree.updatedAt = Date.now();
    treeCache.set(pid, tree);
    const kvKey = core.getPersonaLoreKey(pid);
    if (kvKey) {
      await core.idbPut('kv', { key: kvKey, value: tree });
    }
    const active = core.getActivePersona();
    if (active && active.id === pid) {
      state.activeLoreTree = tree;
    }
    if (!opts.silent) {
      bus.emit('lore:changed', { personaId: pid, nodeCount: tree.nodes.length });
    }
    return tree;
  }

  async function deleteTree(personaId, opts = {}) {
    const pid = String(personaId || '').trim();
    if (!pid) return false;
    treeCache.delete(pid);
    const kvKey = core.getPersonaLoreKey(pid);
    if (kvKey) {
      await core.idbDeleteMany('kv', [kvKey]);
    }
    const active = core.getActivePersona();
    if (active && active.id === pid) {
      state.activeLoreTree = createEmptyTree(pid);
    }
    if (!opts.silent) {
      bus.emit('lore:changed', { personaId: pid, deleted: true, nodeCount: 0 });
    }
    return true;
  }

  async function syncActivePersonaLore() {
    const active = core.getActivePersona();
    if (!active || !active.id) {
      state.activeLoreTree = createEmptyTree('');
      return state.activeLoreTree;
    }
    const tree = await loadTree(active.id);
    state.activeLoreTree = tree;
    return tree;
  }

  async function listAllLoreEntries() {
    const allKv = await core.idbGetAll('kv');
    const prefix = cfg.LORE_KV_PREFIX || 'lore:';
    const entries = [];
    for (let i = 0; i < allKv.length; i++) {
      const row = allKv[i];
      if (!row || typeof row.key !== 'string' || !row.key.startsWith(prefix)) continue;
      const personaId = row.key.slice(prefix.length).trim();
      if (!personaId || !row.value) continue;
      const tree = normalizeTree(row.value, personaId);
      entries.push({ key: row.key, personaId, tree });
    }
    return entries;
  }

  /* =========================================================================
     PNG METADATA EXTRACTOR (ccv3 PRIORITY OVER chara, tEXt / iTXt / zTXt)
     ========================================================================= */
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

  function decodeUtf8Bytes(bytes) {
    if (typeof TextDecoder === 'function') {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    try { return decodeURIComponent(escape(out)); } catch (_) { return out; }
  }

  function decodeBase64Utf8(b64Str) {
    const clean = String(b64Str || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return decodeUtf8Bytes(bytes);
  }

  async function inflateZlibBytes(compressedBytes) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('Compressed PNG text chunk unsupported in this browser');
    }
    const ds = new DecompressionStream('deflate');
    const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  function readAsciiSlice(bytes, start, end) {
    let s = '';
    for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function findNullByte(bytes, from, limit) {
    for (let i = from; i < limit; i++) {
      if (bytes[i] === 0) return i;
    }
    return -1;
  }

  async function extractPngCardPayload(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 16) return null;
    for (let i = 0; i < PNG_SIG.length; i++) {
      if (bytes[i] !== PNG_SIG[i]) return null;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    const found = Object.create(null);

    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset, false);
      const type = readAsciiSlice(bytes, offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) break;

      if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
        const nul = findNullByte(bytes, dataStart, dataEnd);
        if (nul > dataStart) {
          const keyword = readAsciiSlice(bytes, dataStart, nul).toLowerCase();
          if (keyword === 'ccv3' || keyword === 'chara') {
            try {
              let rawText = '';
              if (type === 'tEXt') {
                rawText = readAsciiSlice(bytes, nul + 1, dataEnd);
              } else if (type === 'zTXt') {
                const compMethod = bytes[nul + 1];
                if (compMethod === 0) {
                  const inflated = await inflateZlibBytes(bytes.subarray(nul + 2, dataEnd));
                  rawText = decodeUtf8Bytes(inflated);
                }
              } else if (type === 'iTXt') {
                const compFlag = bytes[nul + 1];
                const compMethod = bytes[nul + 2];
                const langEnd = findNullByte(bytes, nul + 3, dataEnd);
                const transEnd = langEnd !== -1 ? findNullByte(bytes, langEnd + 1, dataEnd) : -1;
                if (transEnd !== -1) {
                  const payloadBytes = bytes.subarray(transEnd + 1, dataEnd);
                  if (compFlag === 1 && compMethod === 0) {
                    rawText = decodeUtf8Bytes(await inflateZlibBytes(payloadBytes));
                  } else {
                    rawText = decodeUtf8Bytes(payloadBytes);
                  }
                }
              }
              if (rawText) found[keyword] = rawText;
            } catch (_) {}
          }
        }
      } else if (type === 'IEND') {
        break;
      }

      offset = dataEnd + 4;
    }

    const preferredKey = found.ccv3 ? 'ccv3' : (found.chara ? 'chara' : null);
    if (!preferredKey) return null;

    const rawVal = found[preferredKey].trim();
    let jsonText = '';
    if (rawVal.startsWith('{')) {
      jsonText = rawVal;
    } else {
      jsonText = decodeBase64Utf8(rawVal);
    }
    const parsed = JSON.parse(jsonText);
    return { chunkKey: preferredKey, cardJson: parsed };
  }

  function downscaleImageBlobToVisual(blob, fileName = 'avatar.jpg', maxDim = 384, quality = 0.86) {
    return new Promise((resolve) => {
      let settled = false;
      let tmpUrl = '';
      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (tmpUrl) {
          try { URL.revokeObjectURL(tmpUrl); } catch (_) {}
          tmpUrl = '';
        }
        resolve(res);
      };
      const timer = setTimeout(() => finish(null), 5000);
      try {
        tmpUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          try {
            const w0 = img.naturalWidth || img.width || 0;
            const h0 = img.naturalHeight || img.height || 0;
            if (!w0 || !h0) { finish(null); return; }
            const scale = Math.min(1, maxDim / Math.max(w0, h0));
            const w = Math.max(1, Math.round(w0 * scale));
            const h = Math.max(1, Math.round(h0 * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            let dataUrl = '';
            try { dataUrl = canvas.toDataURL('image/webp', quality); } catch (_) {}
            if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
              dataUrl = canvas.toDataURL('image/jpeg', quality);
            }
            const visual = core.normalizePersonaVisual({ name: fileName, dataUrl });
            finish(visual);
          } catch (_) {
            finish(null);
          }
        };
        img.onerror = () => finish(null);
        img.src = tmpUrl;
      } catch (_) {
        finish(null);
      }
    });
  }

  /* =========================================================================
     DETERMINISTIC MARKDOWN SPLITTER ($0, 0ms) FOR LONG CARDS & RAW DOCS
     ========================================================================= */
  function extractEntityKeysFromName(rawName, charName = '') {
    const clean = String(rawName || '')
      .replace(/\{\{[^}]+\}\}/g, '')
      .replace(/[():*"'`[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return [];

    const keys = [];
    const seen = new Set();
    const charLower = String(charName || '').trim().toLowerCase();

    const addKey = (k) => {
      const trimmed = k.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || lower.length < 3 || GENERIC_STOP_KEYS.has(lower)) return;
      if (charLower && lower === charLower) return;
      if (seen.has(lower)) return;
      seen.add(lower);
      keys.push(trimmed);
    };

    addKey(clean);
    const words = clean.split(/\s+/);
    if (words.length >= 2 && words.length <= 4) {
      for (let i = 0; i < words.length; i++) {
        if (words[i].length >= 4) addKey(words[i]);
      }
    }
    return keys.slice(0, 6);
  }

  function extractKeysFromSection(title, body, charName = '') {
    const keys = extractEntityKeysFromName(title, charName);
    const seen = new Set(keys.map((k) => k.toLowerCase()));
    const charLower = String(charName || '').trim().toLowerCase();

    const add = (k) => {
      const clean = String(k || '').replace(/\s+/g, ' ').trim();
      const lower = clean.toLowerCase();
      if (!clean || lower.length < 3 || lower.length > 42) return;
      if (GENERIC_STOP_KEYS.has(lower)) return;
      if (charLower && lower === charLower) return;
      if (seen.has(lower)) return;
      seen.add(lower);
      keys.push(clean);
    };

    // Extract bolded proper terms or quoted names inside the section
    const boldRe = /\*\*([A-Za-z\u0400-\u04ff][A-Za-z0-9\u0400-\u04ff' -]{2,36})\*\*/g;
    let m;
    while ((m = boldRe.exec(body)) !== null && keys.length < 10) {
      const candidate = m[1].replace(/:$/, '').trim();
      if (candidate.split(/\s+/).length <= 3) add(candidate);
    }

    // Extract capitalized multi-word proper nouns (e.g. Night City, Adam Smasher, Arasaka Tower)
    const properRe = /\b([A-Z\u0410-\u042f][a-z\u0430-\u044f]{2,}(?:\s+[A-Z\u0410-\u042f][a-z\u0430-\u044f]{2,}){1,2})\b/g;
    while ((m = properRe.exec(body)) !== null && keys.length < 12) {
      add(m[1]);
    }

    return keys.slice(0, 10);
  }

  function splitBoldEntityList(body, parentId, charName, usedIds) {
    const blocks = String(body || '')
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    const parsed = [];
    const entityRe = /^(?:[-*•]\s*)?\*\*([^*\n]{2,64}?):?\*\*:?\s+([\s\S]+)$/;
    for (let i = 0; i < blocks.length; i++) {
      const m = blocks[i].match(entityRe);
      if (!m) continue;
      const entityName = m[1].replace(/:$/, '').trim();
      const entityDesc = m[2].trim();
      if (!entityName || entityDesc.length < 18) continue;
      parsed.push({ entityName, entityDesc });
    }

    // Only explode into child nodes when the section is genuinely a structured list (>= 3 entities)
    if (parsed.length < 3 || parsed.length < blocks.length * 0.6) return null;

    const nodes = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      const keys = extractEntityKeysFromName(item.entityName, charName);
      if (keys.length === 0) continue;
      const id = makeUniqueNodeId(item.entityName, usedIds);
      nodes.push(normalizeNode({
        id,
        parentId,
        title: item.entityName,
        summary: buildAutoSummary(item.entityName, item.entityDesc),
        keys,
        content: `**${item.entityName}:** ${item.entityDesc}`,
        priority: 100
      }, i));
    }
    return nodes.length >= 2 ? nodes : null;
  }

  function autoLinkNodesByMention(nodes) {
    if (!Array.isArray(nodes) || nodes.length < 2) return;
    const matchers = nodes.map((n) => ({
      id: n.id,
      terms: (n.keys || []).filter((k) => k.length >= 4).slice(0, 3).map((k) => k.toLowerCase())
    }));

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const textLower = String(node.content || '').toLowerCase();
      if (!textLower) continue;
      const existing = new Set(node.links || []);
      for (let j = 0; j < matchers.length && existing.size < 6; j++) {
        const target = matchers[j];
        if (target.id === node.id || target.id === node.parentId || existing.has(target.id)) continue;
        if (target.terms.some((t) => textLower.includes(t))) {
          existing.add(target.id);
        }
      }
      node.links = Array.from(existing);
    }
  }

  function splitMarkdownToCoreAndLore(rawText, charName = '', opts = {}) {
    const src = String(rawText || '').replace(/\r\n/g, '\n').trim();
    const forceAllLore = Boolean(opts && opts.allLore);
    if (!src) return { coreText: '', nodes: [] };

    const lines = src.split('\n');
    const sections = [];
    let currentTitle = '';
    let currentLines = [];

    const flush = () => {
      const body = currentLines.join('\n').replace(/^\s*---+\s*$/gm, '').trim();
      if (currentTitle || body) {
        sections.push({ title: currentTitle, body });
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const hm = line.match(/^(#{1,3})\s+(.+?)\s*#*$/);
      if (hm) {
        flush();
        currentTitle = hm[2].trim();
        currentLines = [];
      } else {
        currentLines.push(line);
      }
    }
    flush();

    if (sections.length <= 1 && !forceAllLore) {
      return { coreText: src, nodes: [] };
    }

    const coreParts = [];
    const nodes = [];
    const usedIds = new Set();
    const charLower = String(charName || '').trim().toLowerCase();

    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const titleClean = sec.title.replace(/\{\{\s*char\s*\}\}/gi, charName || 'char').trim();
      const titleLower = titleClean.toLowerCase();

      const mentionsChar = Boolean(
        /\{\{\s*char\s*\}\}/i.test(sec.title) ||
        (charLower && charLower.length >= 2 && titleLower.includes(charLower))
      );

      let isLore = forceAllLore;
      if (!forceAllLore) {
        if (!sec.title && i === 0) {
          isLore = false;
        } else if (LORE_HEADING_RE.test(titleClean) && !CORE_HEADING_RE.test(titleClean)) {
          isLore = true;
        } else if (!mentionsChar && !CORE_HEADING_RE.test(titleClean) && sec.body.length >= 260 && i > 0) {
          isLore = true;
        }
      }

      if (!isLore) {
        const block = sec.title ? `# ${sec.title}\n\n${sec.body}` : sec.body;
        if (block.trim()) coreParts.push(block.trim());
        continue;
      }

      const secTitle = titleClean || `Section ${i + 1}`;
      const parentId = makeUniqueNodeId(secTitle, usedIds);
      const exploded = ENTITY_LIST_HEADING_RE.test(secTitle)
        ? splitBoldEntityList(sec.body, parentId, charName, usedIds)
        : null;

      if (exploded && exploded.length >= 2) {
        // Parent group node holds a lightweight index summary; children hold full per-entity entries
        const childNames = exploded.map((c) => c.title).join(', ');
        nodes.push(normalizeNode({
          id: parentId,
          parentId: null,
          title: secTitle,
          summary: `Directory: ${childNames.slice(0, 150)}`,
          keys: extractEntityKeysFromName(secTitle, charName),
          content: `${secTitle}: ${childNames}`,
          priority: 80
        }, nodes.length));
        exploded.forEach((child) => nodes.push(child));
      } else {
        const keys = extractKeysFromSection(secTitle, sec.body, charName);
        nodes.push(normalizeNode({
          id: parentId,
          parentId: null,
          title: secTitle,
          summary: buildAutoSummary(secTitle, sec.body),
          keys,
          content: sec.body,
          priority: 100
        }, nodes.length));
      }
    }

    autoLinkNodesByMention(nodes);
    return {
      coreText: coreParts.join('\n\n---\n\n').trim(),
      nodes
    };
  }

  /* =========================================================================
     CHARACTER BOOK CONVERTER (V2 / V3 / SILLYTAVERN WORLD INFO)
     ========================================================================= */
  function convertCharacterBookToNodes(book) {
    if (!book || typeof book !== 'object') return [];
    let rawEntries = [];
    if (Array.isArray(book.entries)) {
      rawEntries = book.entries;
    } else if (book.entries && typeof book.entries === 'object') {
      rawEntries = Object.values(book.entries);
    } else if (Array.isArray(book)) {
      rawEntries = book;
    }

    const usedIds = new Set();
    const nodes = [];

    for (let i = 0; i < rawEntries.length && nodes.length < MAX_NODES_PER_TREE; i++) {
      const e = rawEntries[i];
      if (!e || typeof e !== 'object') continue;
      const content = typeof e.content === 'string' ? e.content.replace(/\r\n/g, '\n').trim() : '';
      if (!content) continue;

      const title = (typeof e.name === 'string' && e.name.trim())
        ? e.name.trim()
        : ((typeof e.comment === 'string' && e.comment.trim())
          ? e.comment.trim()
          : (Array.isArray(e.keys) && e.keys[0] ? String(e.keys[0]).trim() : `Lore ${i + 1}`));

      const keys = normalizeKeyList(e.keys !== undefined ? e.keys : e.key, false);
      const secondaryKeys = normalizeKeyList(
        e.secondary_keys !== undefined ? e.secondary_keys : (e.keysecondary !== undefined ? e.keysecondary : e.secondaryKeys),
        false
      );

      const ext = e.extensions && typeof e.extensions === 'object' ? e.extensions : {};
      const enabled = e.enabled !== undefined ? Boolean(e.enabled) : (e.disable !== undefined ? !e.disable : true);
      const selectiveLogic = e.selective_logic !== undefined
        ? e.selective_logic
        : (e.selectiveLogic !== undefined ? e.selectiveLogic : ext.selectiveLogic);
      const priority = Number.isFinite(Number(e.priority))
        ? Number(e.priority)
        : (Number.isFinite(Number(e.insertion_order))
          ? Number(e.insertion_order)
          : (Number.isFinite(Number(e.order)) ? Number(e.order) : 100));

      const stickyVal = ext.sticky !== undefined ? ext.sticky : (e.sticky !== undefined ? e.sticky : null);

      const preferredId = (typeof ext.nodeId === 'string' && ext.nodeId.trim())
        ? ext.nodeId.trim()
        : (e.id !== undefined && e.id !== null ? `lb_${e.id}_${title}` : title);
      nodes.push(normalizeNode({
        id: makeUniqueNodeId(preferredId, usedIds),
        parentId: typeof ext.parentId === 'string' && ext.parentId.trim() ? ext.parentId.trim() : null,
        title,
        summary: buildAutoSummary(title, content),
        keys,
        secondaryKeys,
        selective: Boolean(e.selective && secondaryKeys.length > 0),
        selectiveLogic,
        useRegex: Boolean(e.use_regex !== undefined ? e.use_regex : (e.useRegex !== undefined ? e.useRegex : false)),
        caseSensitive: Boolean(e.case_sensitive !== undefined ? e.case_sensitive : (e.caseSensitive !== undefined ? e.caseSensitive : ext.case_sensitive)),
        constant: Boolean(e.constant),
        hidden: Boolean(ext.hidden),
        enabled,
        priority,
        stickyTurns: stickyVal,
        links: Array.isArray(ext.links) ? ext.links : [],
        content
      }, i));
    }

    autoLinkNodesByMention(nodes);
    return nodes;
  }

  /* =========================================================================
     UNIVERSAL CARD & FILE IMPORTER (V1 / V2 / V3 PNG, JSON, LOREBOOK, TXT/MD)
     ========================================================================= */
  function parseCardJson(rawObj, opts = {}) {
    if (!rawObj || typeof rawObj !== 'object') {
      throw new Error('Invalid JSON structure');
    }

    // Case A: Standalone World Info / Lorebook JSON (no character name/description, has entries)
    if (!rawObj.data && !rawObj.name && rawObj.entries && typeof rawObj.entries === 'object') {
      const nodes = convertCharacterBookToNodes(rawObj);
      return {
        kind: 'lorebook',
        personaPatch: null,
        nodes,
        stats: { spec: 'lorebook', nodeCount: nodes.length, splitApplied: false }
      };
    }

    // Detect V3 / V2 / V1 envelope
    const isEnvelope = Boolean(rawObj.data && typeof rawObj.data === 'object');
    const data = isEnvelope ? rawObj.data : rawObj;
    const spec = typeof rawObj.spec === 'string' && rawObj.spec.trim()
      ? rawObj.spec.trim()
      : (isEnvelope ? 'chara_card_v2' : 'chara_card_v1');
    const specVersion = typeof rawObj.spec_version === 'string'
      ? rawObj.spec_version.trim()
      : (spec === 'chara_card_v3' ? '3.0' : (spec === 'chara_card_v2' ? '2.0' : '1.0'));

    const name = typeof data.name === 'string' ? data.name.trim().slice(0, 64) : '';
    const nickname = typeof data.nickname === 'string' ? data.nickname.trim().slice(0, 64) : '';
    const description = typeof data.description === 'string' ? data.description.replace(/\r\n/g, '\n').trim() : '';
    const personality = typeof data.personality === 'string' ? data.personality.replace(/\r\n/g, '\n').trim() : '';
    const scenario = typeof data.scenario === 'string' ? data.scenario.replace(/\r\n/g, '\n').trim() : '';
    const systemPrompt = typeof data.system_prompt === 'string' ? data.system_prompt.replace(/\r\n/g, '\n').trim() : '';
    const mesExample = typeof data.mes_example === 'string' ? data.mes_example.replace(/\r\n/g, '\n').trim() : '';
    const firstMes = typeof data.first_mes === 'string' ? data.first_mes.replace(/\r\n/g, '\n').trim() : '';
    const alternateGreetings = core.normalizeAlternateGreetings(data.alternate_greetings);
    const postHistoryInstructions = typeof data.post_history_instructions === 'string'
      ? data.post_history_instructions.replace(/\r\n/g, '\n').trim()
      : '';

    let nodes = convertCharacterBookToNodes(data.character_book);
    let coreDescription = description;
    let splitApplied = false;

    // Deterministic $0 split when character_book is empty and description is a long Markdown sheet
    if (nodes.length === 0 && description.length >= 1800 && /^#{1,3}\s+/m.test(description)) {
      const splitRes = splitMarkdownToCoreAndLore(description, nickname || name, { allLore: false });
      if (splitRes.nodes.length > 0 && splitRes.coreText.length >= 120) {
        coreDescription = splitRes.coreText;
        nodes = splitRes.nodes;
        splitApplied = true;
      }
    }

    // Compose unified Core instructions cleanly
    const instrParts = [];
    if (systemPrompt) instrParts.push(systemPrompt);
    if (coreDescription) instrParts.push(coreDescription);
    if (personality && !coreDescription.includes(personality)) {
      instrParts.push(`# Personality\n${personality}`);
    }
    const instructions = instrParts.join('\n\n').trim();

    // Extract V3 embedded data URI assets (avatar / background) if present
    let embeddedAvatar = null;
    let embeddedBg = null;
    if (Array.isArray(data.assets)) {
      for (let i = 0; i < data.assets.length; i++) {
        const asset = data.assets[i];
        if (!asset || typeof asset.uri !== 'string' || !asset.uri.startsWith('data:image/')) continue;
        const aType = String(asset.type || '').toLowerCase();
        if (!embeddedAvatar && (aType === 'icon' || aType === 'avatar')) {
          embeddedAvatar = core.normalizePersonaVisual({ name: asset.name || 'avatar', dataUrl: asset.uri });
        } else if (!embeddedBg && aType === 'background') {
          embeddedBg = core.normalizePersonaVisual({ name: asset.name || 'background', dataUrl: asset.uri });
        }
      }
    }

    const chubExt = data.extensions && data.extensions.chub && typeof data.extensions.chub === 'object'
      ? data.extensions.chub
      : null;

    const cardMeta = core.normalizeCardMeta({
      spec,
      specVersion,
      creator: data.creator || '',
      characterVersion: data.character_version || '',
      source: chubExt ? 'chub' : (opts.source || 'card'),
      fullPath: chubExt && chubExt.full_path ? chubExt.full_path : '',
      creatorNotes: data.creator_notes || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      importedAt: Date.now()
    });

    const bbExt = data.extensions && data.extensions.bossbucket && typeof data.extensions.bossbucket === 'object'
      ? data.extensions.bossbucket
      : null;
    const resolvedMode = opts.mode === 'workspace'
      ? 'workspace'
      : (bbExt && bbExt.mode === 'workspace' ? 'workspace' : 'roleplay');

    const personaPatch = {
      name: name || 'Imported Persona',
      nickname,
      mode: resolvedMode,
      instructions,
      scenario,
      mesExample,
      firstMes,
      alternateGreetings,
      postHistoryInstructions,
      loreEnabled: true,
      loreToolEnabled: bbExt && bbExt.loreToolEnabled !== undefined ? Boolean(bbExt.loreToolEnabled) : (resolvedMode === 'workspace'),
      ttsSpeechMode: bbExt && bbExt.ttsSpeechMode ? core.normalizeTtsSpeechMode(bbExt.ttsSpeechMode) : 'all',
      loreTokenBudget: bbExt && bbExt.loreTokenBudget ? core.clampLoreTokenBudget(bbExt.loreTokenBudget) : cfg.LORE_DEFAULTS.tokenBudget,
      loreStickyTurns: bbExt && bbExt.loreStickyTurns !== undefined ? core.clampLoreStickyTurns(bbExt.loreStickyTurns) : cfg.LORE_DEFAULTS.stickyTurns,
      cardMeta
    };
    if (embeddedAvatar) personaPatch.avatar = embeddedAvatar;
    if (embeddedBg) personaPatch.pillBg = embeddedBg;

    return {
      kind: 'card',
      personaPatch,
      nodes,
      stats: {
        spec,
        specVersion,
        nodeCount: nodes.length,
        greetingCount: (firstMes ? 1 : 0) + alternateGreetings.length,
        splitApplied
      }
    };
  }

  async function parseImportFile(file, opts = {}) {
    if (!file) throw new Error('No file selected');
    const fileName = String(file.name || 'import');
    const lowerName = fileName.toLowerCase();
    const mime = String(file.type || '').toLowerCase();

    // 1. PNG Character Card (V3 ccv3 or V2/V1 chara)
    if (mime === 'image/png' || lowerName.endsWith('.png')) {
      const ab = await file.arrayBuffer();
      const extracted = await extractPngCardPayload(ab);
      if (!extracted || !extracted.cardJson) {
        throw new Error('No character card metadata (ccv3/chara) found in PNG');
      }
      const res = parseCardJson(extracted.cardJson, Object.assign({ source: 'png' }, opts));
      if (res.personaPatch && !res.personaPatch.avatar) {
        const avatarVisual = await downscaleImageBlobToVisual(file, fileName, 384, 0.86);
        if (avatarVisual) res.personaPatch.avatar = avatarVisual;
      }
      res.stats.pngChunk = extracted.chunkKey;
      return res;
    }

    // 2. JSON Character Card or Standalone Lorebook
    if (mime === 'application/json' || lowerName.endsWith('.json')) {
      const text = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        throw new Error('Invalid JSON file');
      }
      return parseCardJson(parsed, Object.assign({ source: 'json' }, opts));
    }

    // 3. Raw Markdown / Plain Text Document -> deterministic lore nodes ($0)
    const rawText = (await file.text()).replace(/\r\n/g, '\n').trim();
    if (!rawText) throw new Error('File is empty');
    const splitRes = splitMarkdownToCoreAndLore(rawText, opts.charName || '', { allLore: true });
    let nodes = splitRes.nodes;
    if (nodes.length === 0) {
      const title = fileName.replace(/\.[^.]+$/, '').trim() || 'Imported Document';
      nodes = [normalizeNode({
        id: slugifyId(title, 'doc_1'),
        title,
        summary: buildAutoSummary(title, rawText),
        keys: extractKeysFromSection(title, rawText, ''),
        content: rawText.slice(0, MAX_NODE_CONTENT_CHARS),
        priority: 100
      }, 0)];
    }
    return {
      kind: 'raw_doc',
      rawText,
      personaPatch: null,
      nodes,
      stats: { spec: 'raw_text', nodeCount: nodes.length, splitApplied: true }
    };
  }

  /* =========================================================================
     CIRCUIT 1 CLIENT MATCHER (0ms, LIGHT STEMMING, SELECTIVE AND/NOT, STICKY)
     ========================================================================= */
  const LATIN_SUFFIX_RE = /(?:ings|ing|ions|ion|ment|ness|able|ible|ies|ied|ers|est|ed|es|s)$/i;
  const CYRILLIC_SUFFIX_RE = /(?:иями|ями|ами|ого|его|ому|ему|ыми|ими|ою|ею|ой|ей|ий|ый|ое|ее|ая|яя|ов|ев|ом|ем|ах|ях|ам|ям|ии|ию|ия|у|ю|а|я|е|и|о|ы)$/i;

  function stemWord(word) {
    const w = String(word || '').toLowerCase();
    if (w.length < 5) return w;
    if (/[а-яё]/i.test(w)) {
      const stripped = w.replace(CYRILLIC_SUFFIX_RE, '');
      return stripped.length >= 4 ? stripped : w;
    }
    const stripped = w.replace(LATIN_SUFFIX_RE, '');
    return stripped.length >= 4 ? stripped : w;
  }

  function tokenizeStems(text) {
    const set = new Set();
    const rawWords = String(text || '').toLowerCase().match(/[a-z0-9\u0400-\u04ff]{3,}/gi);
    if (!rawWords) return set;
    for (let i = 0; i < rawWords.length; i++) {
      const w = rawWords[i];
      set.add(w);
      const st = stemWord(w);
      if (st !== w) set.add(st);
    }
    return set;
  }

  function escapeRegexStr(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function matchSingleKey(keyStr, haystackRaw, haystackLower, haystackStems, opts) {
    const k = String(keyStr || '').trim();
    if (!k) return false;

    if (opts.useRegex) {
      if (k.length > 120) return false;
      try {
        let pattern = k;
        let flags = opts.caseSensitive ? '' : 'i';
        const slashMatch = k.match(/^\/(.+)\/([gimsuy]*)$/);
        if (slashMatch) {
          pattern = slashMatch[1];
          flags = slashMatch[2].replace(/[gy]/g, '');
        }
        const re = new RegExp(pattern, flags);
        return re.test(haystackRaw);
      } catch (_) {
        return false;
      }
    }

    const hay = opts.caseSensitive ? haystackRaw : haystackLower;
    const needle = opts.caseSensitive ? k : k.toLowerCase();

    // Multi-word phrase: check direct substring with word-ish boundaries
    if (/\s/.test(needle)) {
      if (hay.includes(needle)) return true;
      // Fallback: all significant words of phrase present as stems
      const parts = needle.split(/\s+/).filter((p) => p.length >= 3);
      if (parts.length >= 2 && !opts.caseSensitive) {
        return parts.every((p) => haystackStems.has(stemWord(p)));
      }
      return false;
    }

    // Short single token (<= 4 chars): enforce non-word boundary to avoid substring noise
    if (needle.length <= 4) {
      const re = new RegExp(`(?:^|[^a-z0-9\\u0400-\\u04ff])${escapeRegexStr(needle)}(?:$|[^a-z0-9\\u0400-\\u04ff])`, opts.caseSensitive ? '' : 'i');
      return re.test(haystackRaw);
    }

    if (hay.includes(needle)) return true;
    if (!opts.caseSensitive) {
      const st = stemWord(needle);
      if (st.length >= 4 && haystackStems.has(st)) return true;
    }
    return false;
  }

  function doesNodeMatch(node, haystackRaw, haystackLower, haystackStems) {
    if (!node || !node.enabled || node.constant) return false;
    const keys = Array.isArray(node.keys) ? node.keys : [];
    if (keys.length === 0) return false;

    const matchOpts = { useRegex: Boolean(node.useRegex), caseSensitive: Boolean(node.caseSensitive) };
    const primaryHit = keys.some((k) => matchSingleKey(k, haystackRaw, haystackLower, haystackStems, matchOpts));
    if (!primaryHit) return false;

    if (!node.selective || !Array.isArray(node.secondaryKeys) || node.secondaryKeys.length === 0) {
      return true;
    }

    const secHits = node.secondaryKeys.map((k) => matchSingleKey(k, haystackRaw, haystackLower, haystackStems, matchOpts));
    switch (node.selectiveLogic) {
      case 'and_all':
        return secHits.every(Boolean);
      case 'not_any':
        return !secHits.some(Boolean);
      case 'not_all':
        return !secHits.every(Boolean);
      case 'and_any':
      default:
        return secHits.some(Boolean);
    }
  }

  function getOrCreateChatLoreState(chatId) {
    const cid = String(chatId || '_default');
    if (!state.chatLoreStates || typeof state.chatLoreStates !== 'object') {
      state.chatLoreStates = {};
    }
    if (!state.chatLoreStates[cid] || typeof state.chatLoreStates[cid] !== 'object') {
      state.chatLoreStates[cid] = { sticky: {}, prefetchedIds: [] };
    }
    return state.chatLoreStates[cid];
  }

  function resetChatLoreState(chatId) {
    if (!chatId || !state.chatLoreStates) return;
    delete state.chatLoreStates[chatId];
  }

  function markNodesSticky(chatId, nodeIds, ttlOverride = null) {
    if (!chatId || !Array.isArray(nodeIds) || nodeIds.length === 0) return;
    const st = getOrCreateChatLoreState(chatId);
    const ttl = ttlOverride !== null ? ttlOverride : cfg.LORE_DEFAULTS.stickyTurns;
    if (ttl <= 0) return;
    for (let i = 0; i < nodeIds.length; i++) {
      const id = String(nodeIds[i] || '').trim();
      if (!id) continue;
      st.sticky[id] = Math.max(Number(st.sticky[id]) || 0, ttl);
    }
  }

  function buildManifestPrompt(tree, persona = null) {
    if (!tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) return '';
    const p = persona || core.getActivePersona();
    const visible = tree.nodes.filter((n) => n && n.enabled && !n.constant && !n.hidden);
    if (visible.length === 0) return '';

    const isWorkspace = p && p.mode === 'workspace';
    const header = isWorkspace
      ? '[Knowledge Graph Index — call read_lore_nodes(node_ids) when details are needed]'
      : '[Lore Index — call read_lore_nodes(node_ids) if deeper recall is needed]';

    const lines = [header];
    for (let i = 0; i < visible.length; i++) {
      const n = visible[i];
      const parentTag = n.parentId ? ` (parent:${n.parentId})` : '';
      const sum = resolveMacros(n.summary || '', p);
      lines.push(`- ${n.id}${parentTag}: ${n.title} — ${sum}`);
    }
    return lines.join('\n');
  }

  function evaluateTurnLore(opts = {}) {
    const persona = opts.persona || core.getActivePersona();
    const tree = opts.tree || (persona ? getCachedTree(persona.id) : null) || state.activeLoreTree;
    const emptyResult = {
      constantNodes: [],
      constantPromptBlock: '',
      activeNodes: [],
      activePromptBlock: '',
      manifestBlock: '',
      matchedIds: [],
      stickyIds: [],
      approxTokens: 0
    };

    if (!persona || persona.loreEnabled === false || !tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) {
      return emptyResult;
    }

    const userProfile = opts.userProfile || core.getEffectiveUserProfile(persona);
    const byId = new Map();
    const constantNodes = [];
    for (let i = 0; i < tree.nodes.length; i++) {
      const n = tree.nodes[i];
      if (!n || !n.enabled) continue;
      byId.set(n.id, n);
      if (n.constant) constantNodes.push(n);
    }

    constantNodes.sort((a, b) => (b.priority || 0) - (a.priority || 0));
    const constantPromptBlock = constantNodes.length > 0
      ? constantNodes.map((n) => `### ${n.title}\n${resolveMacros(n.content, persona, userProfile)}`).join('\n\n')
      : '';

    const manifestBlock = persona.loreToolEnabled ? buildManifestPrompt(tree, persona) : '';

    // Build scan window: last 2 recent messages + current userText
    const recentPieces = [];
    const recentMessages = Array.isArray(opts.recentMessages) ? opts.recentMessages : [];
    const sliceStart = Math.max(0, recentMessages.length - 2);
    for (let i = sliceStart; i < recentMessages.length; i++) {
      const m = recentMessages[i];
      if (!m) continue;
      const t = m.role === 'user' ? (m.text || '') : (m.plainText || '');
      if (t) recentPieces.push(t);
    }
    if (typeof opts.userText === 'string' && opts.userText.trim()) {
      recentPieces.push(opts.userText.trim());
    }

    const haystackRaw = recentPieces.join('\n');
    const haystackLower = haystackRaw.toLowerCase();
    const haystackStems = tokenizeStems(haystackRaw);

    const chatState = getOrCreateChatLoreState(opts.chatId);
    const defaultSticky = core.clampLoreStickyTurns(persona.loreStickyTurns);

    // Tier 1: direct matches on current turn
    const directHits = [];
    const directSet = new Set();
    for (let i = 0; i < tree.nodes.length; i++) {
      const n = tree.nodes[i];
      if (!n || !n.enabled || n.constant) continue;
      if (doesNodeMatch(n, haystackRaw, haystackLower, haystackStems)) {
        directHits.push(n);
        directSet.add(n.id);
      }
    }

    // Tier 2: shadow-prefetched IDs queued after the previous assistant reply
    const prefetchHits = [];
    const prefetchSet = new Set();
    const queuedPrefetch = Array.isArray(chatState.prefetchedIds) ? chatState.prefetchedIds : [];
    for (let i = 0; i < queuedPrefetch.length; i++) {
      const pid = queuedPrefetch[i];
      if (directSet.has(pid) || prefetchSet.has(pid)) continue;
      const node = byId.get(pid);
      if (node && !node.constant) {
        prefetchHits.push(node);
        prefetchSet.add(pid);
      }
    }
    chatState.prefetchedIds = [];

    // Tier 3: 1-hop links from directly matched nodes
    const linkHits = [];
    const linkSet = new Set();
    for (let i = 0; i < directHits.length; i++) {
      const links = Array.isArray(directHits[i].links) ? directHits[i].links : [];
      for (let j = 0; j < links.length; j++) {
        const lid = links[j];
        if (directSet.has(lid) || prefetchSet.has(lid) || linkSet.has(lid)) continue;
        const linked = byId.get(lid);
        if (linked && !linked.constant) {
          linkHits.push(linked);
          linkSet.add(lid);
        }
      }
    }

    // Tier 4: decaying sticky nodes from prior turns
    const stickyHits = [];
    const nextSticky = {};
    const prevSticky = chatState.sticky || {};
    Object.keys(prevSticky).forEach((sid) => {
      const rem = Number(prevSticky[sid]) || 0;
      const node = byId.get(sid);
      if (!node || node.constant || rem <= 0) return;
      if (!directSet.has(sid) && !prefetchSet.has(sid) && !linkSet.has(sid)) {
        stickyHits.push(node);
        if (rem - 1 > 0) nextSticky[sid] = rem - 1;
      }
    });

    // Refresh TTL for newly triggered & prefetched nodes
    const refreshSticky = (node) => {
      const ttl = node.stickyTurns !== null && node.stickyTurns !== undefined ? node.stickyTurns : defaultSticky;
      if (ttl > 0) nextSticky[node.id] = ttl;
    };
    directHits.forEach(refreshSticky);
    prefetchHits.forEach(refreshSticky);
    chatState.sticky = nextSticky;

    const sortByPrio = (a, b) => (b.priority || 0) - (a.priority || 0);
    directHits.sort(sortByPrio);
    prefetchHits.sort(sortByPrio);
    linkHits.sort(sortByPrio);
    stickyHits.sort(sortByPrio);

    // Enforce strict token budget by tier priority
    const budget = core.clampLoreTokenBudget(persona.loreTokenBudget);
    const candidates = [
      ...directHits.map((n) => ({ node: n, tier: 'direct' })),
      ...prefetchHits.map((n) => ({ node: n, tier: 'prefetch' })),
      ...linkHits.map((n) => ({ node: n, tier: 'link' })),
      ...stickyHits.map((n) => ({ node: n, tier: 'sticky' }))
    ];

    const selected = [];
    const selectedIds = new Set();
    let usedTokens = 0;

    for (let i = 0; i < candidates.length; i++) {
      const { node, tier } = candidates[i];
      if (selectedIds.has(node.id)) continue;
      const resolvedBody = resolveMacros(node.content, persona, userProfile);
      let block = `[${node.title}]`;
      if (node.parentId && !selectedIds.has(node.parentId)) {
        const parent = byId.get(node.parentId);
        if (parent) {
          block = `[${parent.title} > ${node.title}]\n(Context: ${resolveMacros(parent.summary, persona, userProfile)})`;
        }
      }
      const entryText = `${block}\n${resolvedBody}`;
      const tok = estimateTokens(entryText);

      // Always allow the very first direct hit even if it slightly exceeds a small budget
      if (usedTokens + tok > budget && !(selected.length === 0 && tier === 'direct')) {
        continue;
      }
      selected.push({ node, tier, entryText, tokens: tok });
      selectedIds.add(node.id);
      usedTokens += tok;
    }

    const headerLabel = persona.mode === 'workspace'
      ? '[Active Knowledge Context — ephemeral for this turn]'
      : '[Active World Context — ephemeral for this turn]';

    const activePromptBlock = selected.length > 0
      ? `${headerLabel}\n${selected.map((s) => s.entryText).join('\n\n')}`
      : '';

    return {
      constantNodes,
      constantPromptBlock,
      activeNodes: selected.map((s) => s.node),
      activePromptBlock,
      manifestBlock,
      matchedIds: directHits.map((n) => n.id),
      stickyIds: Object.keys(nextSticky),
      approxTokens: usedTokens
    };
  }

  /* =========================================================================
     CIRCUIT 2 TOOL DEFINITION & EXECUTION (read_lore_nodes)
     ========================================================================= */
  function getLoreToolDefinition(persona = null, treeOverride = null) {
    const p = persona || core.getActivePersona();
    if (!p || p.loreEnabled === false || !p.loreToolEnabled) return null;
    const tree = treeOverride || getCachedTree(p.id) || state.activeLoreTree;
    if (!tree || !Array.isArray(tree.nodes)) return null;
    const visibleCount = tree.nodes.filter((n) => n && n.enabled && !n.constant && !n.hidden).length;
    if (visibleCount === 0) return null;

    return {
      type: 'function',
      function: {
        name: 'read_lore_nodes',
        description: p.mode === 'workspace'
          ? 'Read full detailed specification/documentation nodes from the Knowledge Graph Index by exact node IDs.'
          : 'Read full lore entries from the Lore Index by exact node IDs when needed to answer accurately.',
        parameters: {
          type: 'object',
          properties: {
            node_ids: {
              type: 'array',
              items: { type: 'string' },
              description: 'Exact node IDs listed in the index (max 5 per call).'
            }
          },
          required: ['node_ids']
        }
      }
    };
  }

  function executeReadLoreTool(rawArgs, persona = null, treeOverride = null, chatId = null) {
    const p = persona || core.getActivePersona();
    const tree = treeOverride || (p ? getCachedTree(p.id) : null) || state.activeLoreTree;
    const args = typeof rawArgs === 'string'
      ? (() => { try { return JSON.parse(rawArgs); } catch (_) { return {}; } })()
      : (rawArgs && typeof rawArgs === 'object' ? rawArgs : {});

    const requested = Array.isArray(args.node_ids) ? args.node_ids.slice(0, 5) : [];
    if (!tree || !Array.isArray(tree.nodes) || requested.length === 0) {
      return JSON.stringify({ nodes: [], missing: requested });
    }

    const userProfile = core.getEffectiveUserProfile(p);
    const byId = new Map(tree.nodes.filter((n) => n && n.enabled).map((n) => [n.id, n]));
    const found = [];
    const missing = [];
    const hitIds = [];

    for (let i = 0; i < requested.length; i++) {
      const id = String(requested[i] || '').trim();
      const node = byId.get(id);
      if (!node || node.hidden) {
        missing.push(id);
        continue;
      }
      hitIds.push(node.id);
      const linkedSummaries = (node.links || [])
        .map((lid) => byId.get(lid))
        .filter((ln) => ln && !ln.hidden)
        .map((ln) => ({ id: ln.id, title: ln.title, summary: resolveMacros(ln.summary, p, userProfile) }));

      found.push({
        id: node.id,
        parentId: node.parentId,
        title: node.title,
        content: resolveMacros(node.content, p, userProfile),
        linked: linkedSummaries
      });
    }

    if (chatId && hitIds.length > 0) {
      markNodesSticky(chatId, hitIds, core.clampLoreStickyTurns(p ? p.loreStickyTurns : 3));
    }

    return JSON.stringify({ nodes: found, missing });
  }

  /* =========================================================================
     DIALOGUE EXAMPLES (ZONE 2) & GREETING HELPERS
     ========================================================================= */
  function parseMesExamples(rawMesExample, persona = null, userProfile = null, maxExchanges = 3) {
    const raw = typeof rawMesExample === 'string' ? rawMesExample.replace(/\r\n/g, '\n').trim() : '';
    if (!raw) return [];
    const p = persona || core.getActivePersona();
    const u = userProfile || core.getEffectiveUserProfile(p);
    const charName = getPersonaCharDisplayName(p).toLowerCase();
    const legalName = (p && p.name ? p.name.trim().toLowerCase() : charName);
    const userName = (u && u.name ? u.name.trim().toLowerCase() : 'user');

    const blocks = raw.split(/<START>/i).map((b) => b.trim()).filter(Boolean);
    const turns = [];
    const maxMsgs = Math.max(2, maxExchanges * 2);

    const speakerRe = /^(?:\*\*|__)?([^:\n*]{1,42})(?:\*\*|__)?:\s*([\s\S]*)$/;

    for (let bi = 0; bi < blocks.length && turns.length < maxMsgs; bi++) {
      const block = resolveMacros(blocks[bi], p, u).replace(/^\s*---+\s*$/gm, '').trim();
      const lines = block.split('\n');
      let currentRole = null;
      let currentBuf = [];

      const flushTurn = () => {
        if (!currentRole) return;
        const content = currentBuf.join('\n').trim();
        if (!content) return;
        if (turns.length > 0 && turns[turns.length - 1].role === currentRole) {
          turns[turns.length - 1].content += '\n\n' + content;
        } else {
          turns.push({ role: currentRole, content });
        }
        currentRole = null;
        currentBuf = [];
      };

      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const m = line.match(speakerRe);
        if (m) {
          const speakerRaw = m[1].trim();
          const speakerLower = speakerRaw.toLowerCase();
          const rest = m[2].trim();
          const isChar = speakerLower === charName || speakerLower === legalName || speakerLower === 'assistant' || speakerLower === 'bot';
          const isUser = speakerLower === userName || speakerLower === 'user' || speakerLower === 'you';
          flushTurn();
          currentRole = isChar ? 'assistant' : 'user';
          // Preserve third-party speaker name in example prompts (e.g. David / Pilar)
          const formatted = (!isChar && !isUser) ? `${speakerRaw}: ${rest}` : rest;
          currentBuf = formatted ? [formatted] : [];
        } else if (currentRole) {
          currentBuf.push(line);
        }
      }
      flushTurn();
    }

    // Ensure synthetic examples start with 'user' and end with 'assistant' for clean alternating history
    while (turns.length > 0 && turns[0].role !== 'user') turns.shift();
    while (turns.length > 0 && turns[turns.length - 1].role !== 'assistant') turns.pop();
    return turns.slice(0, maxMsgs);
  }

  function getGreetingList(persona = null, userProfile = null) {
    const p = persona || core.getActivePersona();
    if (!p) return [];
    const u = userProfile || core.getEffectiveUserProfile(p);
    const out = [];
    if (typeof p.firstMes === 'string' && p.firstMes.trim()) {
      out.push(resolveMacros(p.firstMes.trim(), p, u));
    }
    if (Array.isArray(p.alternateGreetings)) {
      for (let i = 0; i < p.alternateGreetings.length; i++) {
        const g = typeof p.alternateGreetings[i] === 'string' ? p.alternateGreetings[i].trim() : '';
        if (g) out.push(resolveMacros(g, p, u));
      }
    }
    return out;
  }

  function buildStarterMessage(persona = null, userProfile = null) {
    const p = persona || core.getActivePersona();
    if (!p) return null;
    const greetings = getGreetingList(p, userProfile);
    if (greetings.length === 0) return null;
    const now = Date.now();
    const first = greetings[0];
    return {
      id: 'a-' + now + '-greet',
      role: 'assistant',
      personaName: getPersonaCharDisplayName(p),
      timestamp: core.formatCompactTimestamp(new Date(now)),
      createdAt: now,
      plainText: first,
      isGreeting: true,
      greetings,
      greetingIndex: 0
    };
  }

  /* =========================================================================
     ON-DEMAND LLM UTILITIES:
     1) Extractive Block-Index Compiler (0% hallucination, verbatim preservation)
     2) Card Wiki-Rot Sanitizer
     3) Async Shadow Prefetch (0ms voice latency)
     ========================================================================= */
  function resolveFastUtilityModel() {
    const list = Array.isArray(state.chatModels) ? state.chatModels : [];
    const flashLite = list.find((m) => /flash-lite/i.test(m.id));
    if (flashLite) return flashLite.id;
    const flash = list.find((m) => /flash/i.test(m.id) && !/tts|image/i.test(m.id));
    if (flash) return flash.id;
    return state.modelId || 'google/gemini-2.5-flash-lite';
  }

  async function callUtilityLlm(messages, opts = {}) {
    const isCustom = state.provider === 'custom' && Boolean(state.apiKeys.customUrl && state.apiKeys.customUrl.trim());
    const apiKey = state.apiKeys.openrouter ? state.apiKeys.openrouter.trim() : '';
    if (!isCustom && !apiKey) {
      throw new Error('OpenRouter API key is required');
    }
    const baseUrl = isCustom
      ? state.apiKeys.customUrl.trim().replace(/\/+$/, '')
      : cfg.OPENROUTER_API_BASE;
    const model = opts.model || resolveFastUtilityModel();

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
    if (!isCustom) {
      headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
      headers['X-Title'] = 'bossbucket';
    }

    const body = {
      model,
      messages,
      temperature: opts.temperature !== undefined ? opts.temperature : 0.1,
      max_tokens: opts.maxTokens || 4096,
      stream: false
    };

    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: opts.signal
    });
    core.captureRateLimitHeaders(resp.headers, model);

    if (!resp.ok) {
      const errText = await core.parseResponseErrorText(resp);
      throw new Error(errText || `HTTP ${resp.status}`);
    }

    const json = await resp.json();
    const content = json && json.choices && json.choices[0] && json.choices[0].message
      ? String(json.choices[0].message.content || '')
      : '';

    if (json && json.usage) {
      core.recordUsageEntry({
        kind: opts.usageKind || 'lore',
        model,
        promptTokens: Number(json.usage.prompt_tokens) || 0,
        completionTokens: Number(json.usage.completion_tokens) || 0,
        cost: Number(json.usage.cost) || 0
      });
    }
    return content;
  }

  function extractJsonObject(rawText) {
    const s = String(rawText || '').trim();
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : s;
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
      throw new Error('Model did not return a JSON object');
    }
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  }

  function sliceRawTextIntoBlocks(rawText, maxBlockChars = 900) {
    const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
    const paras = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const blocks = [];
    let idx = 1;

    const pushBlock = (text) => {
      const id = 'B' + String(idx++).padStart(3, '0');
      blocks.push({ id, text });
    };

    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      if (p.length <= maxBlockChars) {
        pushBlock(p);
        continue;
      }
      // Split oversized paragraph by lines or sentences
      const lines = p.split('\n');
      let buf = '';
      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        if (buf && (buf.length + line.length + 1) > maxBlockChars) {
          pushBlock(buf.trim());
          buf = line;
        } else {
          buf = buf ? `${buf}\n${line}` : line;
        }
      }
      if (buf.trim()) pushBlock(buf.trim());
    }
    return blocks;
  }

  async function compileRawTextToLore(rawText, persona = null, opts = {}) {
    const blocks = sliceRawTextIntoBlocks(rawText, opts.maxBlockChars || 900);
    if (blocks.length === 0) throw new Error('Input text is empty');

    const blockMap = new Map(blocks.map((b) => [b.id, b.text]));
    const numberedDoc = blocks.map((b) => `[${b.id}]\n${b.text}`).join('\n\n');
    const isWorkspace = persona && persona.mode === 'workspace';

    const systemPrompt = [
      'You are an extractive knowledge-graph indexer. NEVER rewrite or summarize source content into the output.',
      'The user provides numbered verbatim source blocks [B001], [B002], etc.',
      'Return STRICT JSON ONLY with shape: { "nodes": [ { "id": "snake_id", "parentId": null | "snake_id", "title": "Short Title", "summary": "1 concise line", "keys": ["specific_anchor"], "links": ["other_snake_id"], "hidden": false, "constant": false, "blockIds": ["B001", "B002"] } ] }.',
      'RULES:',
      '1. Assign every relevant block ID verbatim via blockIds. A block touching two topics MAY appear in both nodes (with a link between them).',
      '2. Keys MUST be specific proper nouns, unique terms, IDs, slang, or product/entity anchors. NEVER use generic words (system, project, city, human, world, user, info, file, data).',
      '3. Use parentId for logical hierarchy and links for hard cross-references/dependencies.',
      isWorkspace
        ? '4. Mark strict compliance/red-line rules that should only fire on trigger as hidden: true.'
        : '4. Mark plot secrets or hidden twists that should not spoil the scene prematurely as hidden: true.'
    ].join('\n');

    const rawReply = await callUtilityLlm([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: numberedDoc.slice(0, 120000) }
    ], {
      maxTokens: 4096,
      temperature: 0.1,
      signal: opts.signal,
      usageKind: 'lore_compile'
    });

    const parsed = extractJsonObject(rawReply);
    const rawNodes = Array.isArray(parsed.nodes) ? parsed.nodes : [];
    const usedIds = new Set();
    const builtNodes = [];

    for (let i = 0; i < rawNodes.length && builtNodes.length < MAX_NODES_PER_TREE; i++) {
      const rn = rawNodes[i];
      if (!rn || typeof rn !== 'object') continue;
      const bIds = Array.isArray(rn.blockIds) ? rn.blockIds : [];
      const contentParts = [];
      const seenBlocks = new Set();
      for (let j = 0; j < bIds.length; j++) {
        const bid = String(bIds[j] || '').trim().toUpperCase();
        if (seenBlocks.has(bid) || !blockMap.has(bid)) continue;
        seenBlocks.add(bid);
        contentParts.push(blockMap.get(bid));
      }
      const verbatimContent = contentParts.join('\n\n').trim();
      if (!verbatimContent) continue;

      builtNodes.push(normalizeNode({
        id: makeUniqueNodeId(rn.id || rn.title || `node_${i + 1}`, usedIds),
        parentId: rn.parentId || null,
        title: rn.title || `Node ${i + 1}`,
        summary: rn.summary || buildAutoSummary(rn.title, verbatimContent),
        keys: normalizeKeyList(rn.keys, true),
        links: Array.isArray(rn.links) ? rn.links : [],
        hidden: Boolean(rn.hidden),
        constant: Boolean(rn.constant),
        content: verbatimContent
      }, i));
    }

    if (builtNodes.length === 0) {
      throw new Error('Indexer returned no valid nodes');
    }

    return normalizeTree({ nodes: builtNodes }, persona ? persona.id : '').nodes;
  }

  function sanitizeCardTextDeterministic(text) {
    if (typeof text !== 'string' || !text) return '';
    return text
      .replace(/^\s*\*\*Voiced\s+By:?\*\*.*$/gim, '')
      .replace(/^\s*Voiced\s+By:.*$/gim, '')
      .replace(/\[(?:citation needed|edit)\]/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function sanitizePersonaCard(persona, opts = {}) {
    if (!persona || typeof persona !== 'object') {
      throw new Error('No active persona');
    }
    const cleanDeterministic = sanitizeCardTextDeterministic(persona.instructions || '');
    if (!opts.useLlm) {
      return {
        instructions: cleanDeterministic,
        removedSummary: 'Removed wiki metadata lines (Voiced By / edit tags).'
      };
    }

    const systemPrompt = [
      'You are cleaning an imported character/persona prompt for live interactive chat.',
      'Remove ONLY out-of-universe wiki metadata (voice actors, episode citations, trivia, real-world author references) and future-death spoilers that break live in-character roleplay (e.g. stating the character is already dead or listing their tombstone inscription when the character is alive in the scene).',
      'Preserve personality, appearance, speech patterns, relationships, equipment, and formatting verbatim.',
      'Return STRICT JSON ONLY: { "instructions": "...", "removedSummary": "1 concise line describing what was cleaned" }.'
    ].join('\n');

    const rawReply = await callUtilityLlm([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: cleanDeterministic.slice(0, 48000) }
    ], {
      maxTokens: 4096,
      temperature: 0.1,
      signal: opts.signal,
      usageKind: 'lore_sanitize'
    });

    const parsed = extractJsonObject(rawReply);
    if (!parsed || typeof parsed.instructions !== 'string' || !parsed.instructions.trim()) {
      throw new Error('Sanitizer returned empty instructions');
    }
    return {
      instructions: parsed.instructions.trim(),
      removedSummary: typeof parsed.removedSummary === 'string' ? parsed.removedSummary.trim() : 'Cleaned card metadata and spoilers.'
    };
  }

  async function runShadowPrefetch(chatId, persona, tree, recentMessages) {
    if (!chatId || !persona || !persona.loreEnabled || !persona.loreShadowPrefetch) return [];
    if (!tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) return [];
    const manifest = buildManifestPrompt(tree, persona);
    if (!manifest) return [];

    const tail = (Array.isArray(recentMessages) ? recentMessages : []).slice(-2);
    if (tail.length === 0) return [];
    const snippet = tail
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.role === 'user' ? (m.text || '') : (m.plainText || '')).slice(0, 600)}`)
      .join('\n');

    try {
      const raw = await callUtilityLlm([
        {
          role: 'system',
          content: 'Select up to 3 node IDs from the index that are implicitly relevant to the next turn of the conversation (even if keywords were not spoken explicitly). Return STRICT JSON ONLY: { "ids": ["node_id"] }. Return { "ids": [] } if none are clearly relevant.'
        },
        {
          role: 'user',
          content: `${manifest}\n\nRecent exchange:\n${snippet}`
        }
      ], {
        maxTokens: 160,
        temperature: 0.0,
        usageKind: 'lore_prefetch'
      });

      const parsed = extractJsonObject(raw);
      const validSet = new Set(tree.nodes.filter((n) => n && n.enabled && !n.constant && !n.hidden).map((n) => n.id));
      const ids = Array.isArray(parsed.ids)
        ? parsed.ids.map((id) => String(id || '').trim()).filter((id) => validSet.has(id)).slice(0, 3)
        : [];
      const chatState = getOrCreateChatLoreState(chatId);
      chatState.prefetchedIds = ids;
      return ids;
    } catch (_) {
      return [];
    }
  }

  /* =========================================================================
     EXPORT PERSONA + LORE TREE AS PORTABLE CHARA CARD V2 JSON
     ========================================================================= */
  function exportPersonaAsV2Json(persona, tree = null) {
    const p = persona || core.getActivePersona();
    if (!p) return null;
    const t = tree || getCachedTree(p.id) || createEmptyTree(p.id);
    const logicToNum = { and_any: 0, not_all: 1, not_any: 2, and_all: 3 };

    const bookEntries = (t.nodes || []).map((n, idx) => ({
      id: idx,
      name: n.title,
      comment: n.summary || n.title,
      keys: n.keys || [],
      secondary_keys: n.secondaryKeys || [],
      selective: Boolean(n.selective),
      selective_logic: logicToNum[n.selectiveLogic] !== undefined ? logicToNum[n.selectiveLogic] : 0,
      use_regex: Boolean(n.useRegex),
      case_sensitive: Boolean(n.caseSensitive),
      constant: Boolean(n.constant),
      enabled: n.enabled !== false,
      priority: Number(n.priority) || 100,
      insertion_order: Number(n.priority) || 100,
      content: n.content || '',
      extensions: {
        nodeId: n.id,
        parentId: n.parentId || null,
        links: n.links || [],
        hidden: Boolean(n.hidden),
        sticky: n.stickyTurns
      }
    }));

    return {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: p.name || 'Persona',
        nickname: p.nickname || '',
        description: p.instructions || '',
        personality: '',
        scenario: p.scenario || '',
        first_mes: p.firstMes || '',
        alternate_greetings: Array.isArray(p.alternateGreetings) ? p.alternateGreetings : [],
        mes_example: p.mesExample || '',
        system_prompt: '',
        post_history_instructions: p.postHistoryInstructions || '',
        creator: (p.cardMeta && p.cardMeta.creator) || '',
        creator_notes: (p.cardMeta && p.cardMeta.creatorNotes) || '',
        character_version: (p.cardMeta && p.cardMeta.characterVersion) || '1.0',
        tags: (p.cardMeta && Array.isArray(p.cardMeta.tags)) ? p.cardMeta.tags : [p.mode || 'roleplay'],
        character_book: bookEntries.length > 0 ? { name: `${p.name || 'Persona'} Lore`, entries: bookEntries } : null,
        extensions: {
          bossbucket: {
            mode: p.mode || 'roleplay',
            ttsSpeechMode: p.ttsSpeechMode || 'all',
            loreTokenBudget: p.loreTokenBudget,
            loreStickyTurns: p.loreStickyTurns,
            loreToolEnabled: Boolean(p.loreToolEnabled)
          }
        }
      }
    };
  }

  /* =========================================================================
     PUBLIC API (APP.lore)
     ========================================================================= */
  APP.lore = {
    LORE_TREE_VERSION,
    estimateTokens,
    slugifyId,
    getPersonaCharDisplayName,
    resolveMacros,
    createEmptyTree,
    normalizeNode,
    normalizeTree,
    getCachedTree,
    loadTree,
    saveTree,
    deleteTree,
    syncActivePersonaLore,
    listAllLoreEntries,
    extractPngCardPayload,
    splitMarkdownToCoreAndLore,
    convertCharacterBookToNodes,
    parseCardJson,
    parseImportFile,
    stemWord,
    evaluateTurnLore,
    resetChatLoreState,
    markNodesSticky,
    buildManifestPrompt,
    getLoreToolDefinition,
    executeReadLoreTool,
    parseMesExamples,
    getGreetingList,
    buildStarterMessage,
    compileRawTextToLore,
    sanitizeCardTextDeterministic,
    sanitizePersonaCard,
    runShadowPrefetch,
    exportPersonaAsV2Json
  };
})(window.APP = window.APP || {});
