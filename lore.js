(function (APP) {
  'use strict';

  const { state, bus, cfg, core } = APP;

  /* =========================================================================
     CONSTANTS & STOP-WORD FILTERS
     ========================================================================= */
  const LORE_TREE_VERSION = 2;
  const MAX_NODES_PER_TREE = 400;
  const MAX_NODE_CONTENT_CHARS = 24000;
  const MAX_RAW_SOURCE_CHARS = 400000;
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

  const CORE_HEADING_RE = /\b(?:personality|appearance|look|looks|speech|voice|dialogue|mannerism|trait|traits|identity|profile|abilities|combat|skill|skills|psychology|behavior|mandate|role|objective|scope|rules|constraints|principles|persona|char|character_profile|bio|core)\b/i;
  const LORE_HEADING_RE = /\b(?:world|setting|lore|universe|history|background|backstory|character|characters|cast|npc|npcs|faction|factions|organization|organizations|corporation|corporations|location|locations|district|districts|geography|timeline|glossary|terms|equipment|gear|inventory|cyberware|magic|technology|architecture|modules|dependencies|compliance|policies|stakeholders|clients|deals|playbook|reference|relations|relationships|creatures|monsters|items|events|politics|religion|culture|society)\b/i;
  const ENTITY_LIST_HEADING_RE = /\b(?:main characters|characters|cast|npcs|factions|organizations|locations|districts|glossary|stakeholders|clients|team|crew|modules|services|relationships|relations|items|creatures)\b/i;
  const XML_SECTION_TAGS = new Set([
    'world', 'setting', 'lore', 'universe', 'history', 'background', 'backstory',
    'characters', 'cast', 'npcs', 'npc', 'factions', 'faction', 'organizations',
    'locations', 'location', 'districts', 'geography', 'timeline', 'glossary',
    'equipment', 'gear', 'inventory', 'magic', 'technology', 'items', 'creatures',
    'relationships', 'relations', 'rules', 'society', 'politics', 'culture',
    'personality', 'appearance', 'speech', 'voice', 'profile', 'identity', 'core', 'bio'
  ]);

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
    const canon = (p.cardMeta && typeof p.cardMeta.charName === 'string') ? p.cardMeta.charName.trim() : '';
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    return nick || canon || name || 'Assistant';
  }

  function resolveMacros(text, personaOverride = null, userProfileOverride = null) {
    if (typeof text !== 'string' || !text) return '';
    const p = personaOverride && typeof personaOverride === 'object' ? personaOverride : core.getActivePersona();
    const u = userProfileOverride && typeof userProfileOverride === 'object'
      ? userProfileOverride
      : core.getEffectiveUserProfile(p);
    const charDisplay = getPersonaCharDisplayName(p);
    const charCanon = (p && p.cardMeta && typeof p.cardMeta.charName === 'string' && p.cardMeta.charName.trim())
      ? p.cardMeta.charName.trim()
      : '';
    const charLegal = charCanon || ((p && typeof p.name === 'string' && p.name.trim()) ? p.name.trim() : charDisplay);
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
     V3 @@ DECORATOR PARSER (CCv3 LOREBOOK ENTRIES)
     ========================================================================= */
  function parseBoolArg(raw, defaultVal = true) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return defaultVal;
    if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
    return defaultVal;
  }

  function parseV3Decorators(rawContent) {
    const text = String(rawContent || '').replace(/\r\n/g, '\n');
    if (!text.trimStart().startsWith('@@')) {
      return { content: text.trim(), patch: null };
    }

    const lines = text.split('\n');
    const patch = {
      additionalKeys: [],
      excludeKeys: []
    };
    let idx = 0;

    while (idx < lines.length) {
      const trimmed = lines[idx].trim();
      if (!trimmed) {
        idx += 1;
        continue;
      }
      const m = trimmed.match(/^@{2,3}([a-zA-Z0-9_-]+)(?:\s+(.*))?$/);
      if (!m) break;

      const isFallback = trimmed.startsWith('@@@');
      const name = m[1].toLowerCase();
      const arg = (m[2] || '').trim();

      if (!isFallback) {
        if (name === 'dont_activate') {
          patch.enabled = false;
        } else if (name === 'activate' || name === 'constant') {
          patch.constant = parseBoolArg(arg, true);
        } else if (name === 'match_whole_words') {
          patch.matchWholeWords = parseBoolArg(arg, true);
        } else if (name === 'case_sensitive') {
          patch.caseSensitive = parseBoolArg(arg, true);
        } else if (name === 'use_regex') {
          patch.useRegex = parseBoolArg(arg, true);
        } else if (name === 'additional_keys' && arg) {
          patch.additionalKeys.push(...arg.split(/[,;]+/).map((s) => s.trim()).filter(Boolean));
        } else if (name === 'exclude_keys' && arg) {
          patch.excludeKeys.push(...arg.split(/[,;]+/).map((s) => s.trim()).filter(Boolean));
        } else if (name === 'activate_only_after') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n) && n >= 0) patch.delay = n;
        } else if (name === 'activate_only_every') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n) && n >= 0) patch.activateOnlyEvery = n;
        } else if (name === 'priority') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n)) patch.priority = n;
        } else if (name === 'sticky') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n) && n >= 0) patch.stickyTurns = n;
        } else if (name === 'cooldown') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n) && n >= 0) patch.cooldown = n;
        } else if (name === 'probability') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n)) patch.probability = Math.max(0, Math.min(100, n));
        } else if (name === 'prevent_recursion') {
          patch.preventRecursion = parseBoolArg(arg, true);
        } else if (name === 'exclude_recursion') {
          patch.excludeRecursion = parseBoolArg(arg, true);
        } else if (name === 'group' && arg) {
          patch.group = arg.slice(0, 48);
        } else if (name === 'group_weight') {
          const n = parseInt(arg, 10);
          if (Number.isFinite(n) && n > 0) patch.groupWeight = n;
        }
      }

      idx += 1;
    }

    const cleanedContent = lines.slice(idx).join('\n').trim();
    return { content: cleanedContent, patch };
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

  function normalizeBookMeta(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const tbNum = Number(src.tokenBudget !== undefined ? src.tokenBudget : src.token_budget);
    const tokenBudget = Number.isFinite(tbNum) && tbNum > 0
      ? core.clampLoreTokenBudget(tbNum)
      : null;

    const sdNum = Number(src.scanDepth !== undefined ? src.scanDepth : src.scan_depth);
    const scanDepth = Number.isFinite(sdNum) && sdNum >= 1
      ? Math.max(1, Math.min(12, Math.round(sdNum)))
      : null;

    return {
      tokenBudget,
      scanDepth,
      caseSensitive: Boolean(src.caseSensitive !== undefined ? src.caseSensitive : src.case_sensitive),
      recursiveScanning: Boolean(src.recursiveScanning !== undefined ? src.recursiveScanning : src.recursive_scanning)
    };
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
    const excludeKeys = normalizeKeyList(
      src.excludeKeys !== undefined ? src.excludeKeys : src.exclude_keys,
      false
    );

    const probRaw = src.probability;
    const probNum = probRaw !== null && probRaw !== undefined && probRaw !== '' ? Number(probRaw) : 100;
    const probability = Number.isFinite(probNum) ? Math.max(0, Math.min(100, Math.round(probNum))) : 100;
    const useProbability = src.useProbability !== undefined
      ? Boolean(src.useProbability)
      : (src.use_probability !== undefined ? Boolean(src.use_probability) : true);

    const group = typeof src.group === 'string' ? src.group.replace(/[\r\n|,]+/g, ' ').trim().slice(0, 48) : '';
    const gwRaw = src.groupWeight !== undefined ? src.groupWeight : src.group_weight;
    const gwNum = gwRaw !== null && gwRaw !== undefined && gwRaw !== '' ? Number(gwRaw) : 100;
    const groupWeight = Number.isFinite(gwNum) && gwNum > 0 ? Math.max(1, Math.min(1000, Math.round(gwNum))) : 100;

    const cdNum = Number(src.cooldown);
    const cooldown = Number.isFinite(cdNum) && cdNum > 0 ? Math.max(0, Math.min(50, Math.round(cdNum))) : 0;

    const delayNum = Number(src.delay);
    const delay = Number.isFinite(delayNum) && delayNum > 0 ? Math.max(0, Math.min(50, Math.round(delayNum))) : 0;

    const everyNum = Number(src.activateOnlyEvery !== undefined ? src.activateOnlyEvery : src.activate_only_every);
    const activateOnlyEvery = Number.isFinite(everyNum) && everyNum > 1
      ? Math.max(0, Math.min(50, Math.round(everyNum)))
      : 0;

    return {
      id,
      parentId,
      title,
      summary,
      keys,
      secondaryKeys,
      excludeKeys,
      selective: Boolean(src.selective && secondaryKeys.length > 0),
      selectiveLogic: normalizeSelectiveLogic(
        src.selectiveLogic !== undefined ? src.selectiveLogic : src.selective_logic
      ),
      useRegex: Boolean(src.useRegex !== undefined ? src.useRegex : src.use_regex),
      caseSensitive: Boolean(src.caseSensitive !== undefined ? src.caseSensitive : src.case_sensitive),
      matchWholeWords: Boolean(src.matchWholeWords !== undefined ? src.matchWholeWords : src.match_whole_words),
      constant: Boolean(src.constant),
      hidden: Boolean(src.hidden),
      enabled: src.enabled !== false,
      priority,
      stickyTurns,
      probability,
      useProbability,
      group,
      groupWeight,
      cooldown,
      delay,
      activateOnlyEvery,
      preventRecursion: Boolean(src.preventRecursion !== undefined ? src.preventRecursion : src.prevent_recursion),
      excludeRecursion: Boolean(src.excludeRecursion !== undefined ? src.excludeRecursion : src.exclude_recursion),
      links: normalizeLinkList(src.links, id),
      content
    };
  }

  function createEmptyTree(personaId = '') {
    return {
      version: LORE_TREE_VERSION,
      personaId: String(personaId || '').trim(),
      updatedAt: Date.now(),
      rawSource: '',
      bookMeta: normalizeBookMeta(null),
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

    const rawSource = typeof src.rawSource === 'string'
      ? src.rawSource.replace(/\r\n/g, '\n').slice(0, MAX_RAW_SOURCE_CHARS)
      : '';

    return {
      version: LORE_TREE_VERSION,
      personaId: pid,
      updatedAt: typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) && src.updatedAt > 0
        ? Math.floor(src.updatedAt)
        : Date.now(),
      rawSource,
      bookMeta: normalizeBookMeta(src.bookMeta),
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
    const existing = treeCache.get(pid) || null;
    const merged = rawTree && typeof rawTree === 'object' ? Object.assign({}, rawTree) : {};
    if (merged.rawSource === undefined && existing && typeof existing.rawSource === 'string') {
      merged.rawSource = existing.rawSource;
    }
    if (merged.bookMeta === undefined && existing && existing.bookMeta) {
      merged.bookMeta = existing.bookMeta;
    }
    const tree = normalizeTree(merged, pid);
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

  function readVisualBlobDirect(blob, fileName = 'visual.jpg') {
    if (!blob || (blob.size || 0) > 1400000) return Promise.resolve(null);
    const mime = String(blob.type || '').toLowerCase();
    if (mime !== 'image/jpeg' && mime !== 'image/webp' && mime !== 'image/gif') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          const visual = dataUrl ? core.normalizePersonaVisual({ name: fileName, dataUrl }) : null;
          resolve(visual);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      } catch (_) {
        resolve(null);
      }
    });
  }

  function downscaleImageBlobToVisual(blob, fileName = 'avatar.jpg', maxDim = 512, quality = 0.93) {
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
            let dataUrl = '';
            try {
              const ctx = canvas.getContext('2d');
              ctx.drawImage(img, 0, 0, w, h);
              try { dataUrl = canvas.toDataURL('image/webp', quality); } catch (_) {}
              if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
                dataUrl = canvas.toDataURL('image/jpeg', quality);
              }
            } finally {
              canvas.width = 0;
              canvas.height = 0;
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
     DETERMINISTIC STRUCTURAL SPLITTER ($0, 0ms) FOR CARDS, DOCS & RAW LORE
     Supports Markdown #, XML <tag>...</tag>, [Section], **Header:** & paragraphs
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

    // Fallback: extract recurring capitalized proper nouns if keys are still sparse
    if (keys.length < 3) {
      const freq = new Map();
      const singleProperRe = /(?:^|[^.!?\n]\s+)\b([A-Z\u0410-\u042f][a-z\u0430-\u044f]{3,22})\b/g;
      while ((m = singleProperRe.exec(body)) !== null) {
        const w = m[1];
        const wl = w.toLowerCase();
        if (GENERIC_STOP_KEYS.has(wl) || (charLower && wl === charLower)) continue;
        freq.set(w, (freq.get(w) || 0) + 1);
      }
      const ranked = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]);
      for (let i = 0; i < ranked.length && keys.length < 6; i++) {
        add(ranked[i][0]);
      }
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
    const matchers = nodes
      .filter((n) => n && !n.excludeRecursion)
      .map((n) => ({
        id: n.id,
        terms: (n.keys || []).filter((k) => k.length >= 4).slice(0, 3).map((k) => k.toLowerCase())
      }));

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (!node || node.preventRecursion) continue;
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

  function humanizeTagTitle(raw) {
    const clean = String(raw || '').replace(/[_-]+/g, ' ').trim();
    if (!clean) return '';
    return clean.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  }

  function parseStructuredSections(src) {
    const lines = String(src || '').split('\n');
    const sections = [];
    let currentTitle = '';
    let currentLines = [];
    let activeXmlTag = '';
    let xmlLines = [];

    const flushCurrent = () => {
      const body = currentLines.join('\n').replace(/^\s*---+\s*$/gm, '').trim();
      if (currentTitle || body) {
        sections.push({ title: currentTitle, body });
      }
      currentTitle = '';
      currentLines = [];
    };

    const mdHeadRe = /^(#{1,3})\s+(.+?)\s*#*$/;
    const bracketHeadRe = /^\[([A-Za-z\u0400-\u04ff][A-Za-z0-9\u0400-\u04ff' /&_-]{1,48})\]\s*:?\s*$/;
    const boldHeadRe = /^\*\*([A-Za-z\u0400-\u04ff][A-Za-z0-9\u0400-\u04ff' /&_-]{1,48}?):?\*\*:?\s*$/;
    const xmlOpenOnlyRe = /^<([a-zA-Z][a-zA-Z0-9_-]{1,32})>\s*$/;
    const xmlInlineRe = /^<([a-zA-Z][a-zA-Z0-9_-]{1,32})>([\s\S]+?)<\/\1>\s*$/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (activeXmlTag) {
        const closeRe = new RegExp(`^<\\/${activeXmlTag}>\\s*$`, 'i');
        if (closeRe.test(trimmed)) {
          const body = xmlLines.join('\n').trim();
          if (body) {
            sections.push({ title: humanizeTagTitle(activeXmlTag), body });
          }
          activeXmlTag = '';
          xmlLines = [];
        } else {
          xmlLines.push(line);
        }
        continue;
      }

      const xmlIn = trimmed.match(xmlInlineRe);
      if (xmlIn && XML_SECTION_TAGS.has(xmlIn[1].toLowerCase())) {
        flushCurrent();
        const body = xmlIn[2].trim();
        if (body) {
          sections.push({ title: humanizeTagTitle(xmlIn[1]), body });
        }
        continue;
      }

      const xmlOp = trimmed.match(xmlOpenOnlyRe);
      if (xmlOp && XML_SECTION_TAGS.has(xmlOp[1].toLowerCase())) {
        flushCurrent();
        activeXmlTag = xmlOp[1].toLowerCase();
        xmlLines = [];
        continue;
      }

      const hm = line.match(mdHeadRe);
      if (hm) {
        flushCurrent();
        currentTitle = hm[2].trim();
        continue;
      }

      const bm = trimmed.match(bracketHeadRe);
      if (bm && (LORE_HEADING_RE.test(bm[1]) || CORE_HEADING_RE.test(bm[1]))) {
        flushCurrent();
        currentTitle = bm[1].trim();
        continue;
      }

      const boldM = trimmed.match(boldHeadRe);
      if (boldM && (LORE_HEADING_RE.test(boldM[1]) || CORE_HEADING_RE.test(boldM[1]))) {
        flushCurrent();
        currentTitle = boldM[1].trim();
        continue;
      }

      currentLines.push(line);
    }

    if (activeXmlTag && xmlLines.length > 0) {
      const body = xmlLines.join('\n').trim();
      if (body) sections.push({ title: humanizeTagTitle(activeXmlTag), body });
    }
    flushCurrent();
    return sections;
  }

  function chunkPlainProseToNodes(rawText, charName, usedIds, targetChunkChars = 950) {
    const paras = String(rawText || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    if (paras.length === 0) return [];
    const chunks = [];
    let buf = [];
    let bufLen = 0;

    const flush = () => {
      if (buf.length === 0) return;
      chunks.push(buf.join('\n\n'));
      buf = [];
      bufLen = 0;
    };

    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      if (bufLen > 0 && (bufLen + p.length + 2) > targetChunkChars) {
        flush();
      }
      buf.push(p);
      bufLen += p.length + 2;
    }
    flush();

    const nodes = [];
    for (let i = 0; i < chunks.length; i++) {
      const body = chunks[i];
      const keys = extractKeysFromSection('', body, charName);
      const firstLine = body.split('\n')[0].replace(/^[#*\s-]+/, '').trim();
      const title = (keys[0] && keys[0].length >= 3)
        ? keys[0]
        : (firstLine.slice(0, 48) || `Lore ${i + 1}`);
      const id = makeUniqueNodeId(title, usedIds);
      nodes.push(normalizeNode({
        id,
        parentId: null,
        title,
        summary: buildAutoSummary(title, body),
        keys,
        content: body,
        priority: 100
      }, i));
    }
    return nodes;
  }

  function splitMarkdownToCoreAndLore(rawText, charName = '', opts = {}) {
    const src = String(rawText || '').replace(/\r\n/g, '\n').trim();
    const forceAllLore = Boolean(opts && opts.allLore);
    if (!src) return { coreText: '', nodes: [] };

    const sections = parseStructuredSections(src);
    const usedIds = new Set();

    if (sections.length <= 1 && !forceAllLore) {
      return { coreText: src, nodes: [] };
    }

    if (forceAllLore && sections.length <= 1 && (!sections[0] || !sections[0].title)) {
      const rawBody = sections[0] ? sections[0].body : src;
      const exploded = splitBoldEntityList(rawBody, null, charName, usedIds);
      if (exploded && exploded.length >= 2) {
        autoLinkNodesByMention(exploded);
        return { coreText: '', nodes: exploded };
      }
      if (rawBody.length > 1200) {
        const proseNodes = chunkPlainProseToNodes(rawBody, charName, usedIds);
        autoLinkNodesByMention(proseNodes);
        return { coreText: '', nodes: proseNodes };
      }
    }

    const coreParts = [];
    const nodes = [];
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
      const exploded = (ENTITY_LIST_HEADING_RE.test(secTitle) || forceAllLore)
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
     LORE SOURCE SERIALIZER & COMPILER (::: ... ::: UNSPLITTABLE BLOCKS)
     Safe with {{...}} TTS/macro tags, [...] Fish tags, and <...> XML blocks
     ========================================================================= */
  function formatNodeFlagsForHeader(node) {
    const flags = [];
    if (node.constant) flags.push('const');
    if (node.enabled === false) flags.push('off');
    if (node.matchWholeWords) flags.push('whole');
    if (node.caseSensitive) flags.push('case');
    if (node.useRegex) flags.push('regex');
    if (node.hidden) flags.push('hidden');
    if (node.preventRecursion) flags.push('no_rec');
    if (node.excludeRecursion) flags.push('ex_rec');
    if (node.useProbability !== false && node.probability < 100) flags.push(`prob=${node.probability}`);
    if (node.group) {
      flags.push(node.groupWeight !== 100 ? `group=${node.group}:${node.groupWeight}` : `group=${node.group}`);
    }
    if (node.cooldown > 0) flags.push(`cd=${node.cooldown}`);
    if (node.delay > 0) flags.push(`delay=${node.delay}`);
    if (node.activateOnlyEvery > 1) flags.push(`every=${node.activateOnlyEvery}`);
    if (node.stickyTurns !== null && node.stickyTurns !== undefined) flags.push(`sticky=${node.stickyTurns}`);
    if (node.priority !== 100) flags.push(`prio=${node.priority}`);
    if (node.selective && Array.isArray(node.secondaryKeys) && node.secondaryKeys.length > 0) {
      flags.push(`sec=${node.secondaryKeys.join(';')}`);
      if (node.selectiveLogic && node.selectiveLogic !== 'and_any') {
        flags.push(`logic=${node.selectiveLogic}`);
      }
    }
    if (Array.isArray(node.excludeKeys) && node.excludeKeys.length > 0) {
      flags.push(`ex=${node.excludeKeys.join(';')}`);
    }
    return flags;
  }

  function serializeNodesToSource(nodes) {
    if (!Array.isArray(nodes) || nodes.length === 0) return '';
    const blocks = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || (!n.content && !n.title)) continue;
      const body = String(n.content || '').replace(/\r\n/g, '\n').trim();
      const fence = /^:{3,}/m.test(body) ? '::::' : ':::';
      const safeTitle = String(n.title || `Entry ${i + 1}`).replace(/[|\r\n]+/g, ' ').trim();
      const keysPart = Array.isArray(n.keys) && n.keys.length > 0
        ? n.keys.map((k) => String(k).replace(/[|\r\n]+/g, ' ').trim()).filter(Boolean).join(', ')
        : '';
      const flags = formatNodeFlagsForHeader(n);

      let header = `${fence} ${safeTitle}`;
      if (keysPart || flags.length > 0) {
        header += ` | ${keysPart}`;
      }
      if (flags.length > 0) {
        header += ` | ${flags.join(', ')}`;
      }
      blocks.push(`${header}\n${body}\n${fence}`);
    }
    return blocks.join('\n\n');
  }

  function parseFencedBlockHeader(headerRaw, body, fallbackIdx, charName) {
    const parts = String(headerRaw || '').split('|').map((s) => s.trim());
    const rawTitle = parts[0] || '';
    const rawKeys = parts.length >= 2 ? parts[1] : '';
    const rawFlags = parts.length >= 3 ? parts.slice(2).join('|') : '';

    const meta = {
      constant: false,
      enabled: true,
      matchWholeWords: false,
      caseSensitive: false,
      useRegex: false,
      hidden: false,
      preventRecursion: false,
      excludeRecursion: false,
      probability: 100,
      useProbability: true,
      group: '',
      groupWeight: 100,
      cooldown: 0,
      delay: 0,
      activateOnlyEvery: 0,
      stickyTurns: null,
      priority: 100,
      secondaryKeys: [],
      selective: false,
      selectiveLogic: 'and_any',
      excludeKeys: [],
      links: [],
      parentId: null,
      id: ''
    };

    if (rawFlags) {
      const tokens = rawFlags.split(',').map((t) => t.trim()).filter(Boolean);
      for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        const eqIdx = tok.indexOf('=');
        const k = (eqIdx === -1 ? tok : tok.slice(0, eqIdx)).trim().toLowerCase();
        const v = eqIdx === -1 ? '' : tok.slice(eqIdx + 1).trim();

        if (k === 'const' || k === 'constant') meta.constant = true;
        else if (k === 'off' || k === 'disabled') meta.enabled = false;
        else if (k === 'whole' || k === 'match_whole_words') meta.matchWholeWords = true;
        else if (k === 'case' || k === 'case_sensitive') meta.caseSensitive = true;
        else if (k === 'regex' || k === 'use_regex') meta.useRegex = true;
        else if (k === 'hidden') meta.hidden = true;
        else if (k === 'no_rec' || k === 'prevent_recursion') meta.preventRecursion = true;
        else if (k === 'ex_rec' || k === 'exclude_recursion') meta.excludeRecursion = true;
        else if ((k === 'prob' || k === 'probability') && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.probability = Math.max(0, Math.min(100, n));
        } else if (k === 'group' && v) {
          const colonIdx = v.lastIndexOf(':');
          if (colonIdx > 0 && /^\d+$/.test(v.slice(colonIdx + 1))) {
            meta.group = v.slice(0, colonIdx).trim();
            meta.groupWeight = parseInt(v.slice(colonIdx + 1), 10);
          } else {
            meta.group = v;
          }
        } else if ((k === 'cd' || k === 'cooldown') && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.cooldown = Math.max(0, n);
        } else if (k === 'delay' && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.delay = Math.max(0, n);
        } else if (k === 'every' && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.activateOnlyEvery = Math.max(0, n);
        } else if (k === 'sticky' && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.stickyTurns = Math.max(0, n);
        } else if ((k === 'prio' || k === 'priority') && v !== '') {
          const n = parseInt(v, 10);
          if (Number.isFinite(n)) meta.priority = n;
        } else if ((k === 'sec' || k === 'secondary') && v) {
          meta.secondaryKeys = v.split(';').map((s) => s.trim()).filter(Boolean);
          meta.selective = meta.secondaryKeys.length > 0;
        } else if (k === 'logic' && v) {
          meta.selectiveLogic = normalizeSelectiveLogic(v);
        } else if ((k === 'ex' || k === 'exclude') && v) {
          meta.excludeKeys = v.split(';').map((s) => s.trim()).filter(Boolean);
        } else if (k === 'links' && v) {
          meta.links = v.split(';').map((s) => s.trim()).filter(Boolean);
        } else if (k === 'parent' && v) {
          meta.parentId = v;
        } else if (k === 'id' && v) {
          meta.id = v;
        }
      }
    }

    // Apply any leading V3 @@ decorators inside the fenced block too
    const dec = parseV3Decorators(body);
    const cleanBody = dec.content;
    if (dec.patch) {
      if (dec.patch.enabled !== undefined) meta.enabled = dec.patch.enabled;
      if (dec.patch.constant !== undefined) meta.constant = dec.patch.constant;
      if (dec.patch.matchWholeWords !== undefined) meta.matchWholeWords = dec.patch.matchWholeWords;
      if (dec.patch.caseSensitive !== undefined) meta.caseSensitive = dec.patch.caseSensitive;
      if (dec.patch.useRegex !== undefined) meta.useRegex = dec.patch.useRegex;
      if (dec.patch.delay !== undefined) meta.delay = dec.patch.delay;
      if (dec.patch.activateOnlyEvery !== undefined) meta.activateOnlyEvery = dec.patch.activateOnlyEvery;
      if (dec.patch.priority !== undefined) meta.priority = dec.patch.priority;
      if (dec.patch.stickyTurns !== undefined) meta.stickyTurns = dec.patch.stickyTurns;
      if (dec.patch.cooldown !== undefined) meta.cooldown = dec.patch.cooldown;
      if (dec.patch.probability !== undefined) meta.probability = dec.patch.probability;
      if (dec.patch.preventRecursion !== undefined) meta.preventRecursion = dec.patch.preventRecursion;
      if (dec.patch.excludeRecursion !== undefined) meta.excludeRecursion = dec.patch.excludeRecursion;
      if (dec.patch.group) meta.group = dec.patch.group;
      if (dec.patch.groupWeight) meta.groupWeight = dec.patch.groupWeight;
      if (dec.patch.excludeKeys.length > 0) meta.excludeKeys = meta.excludeKeys.concat(dec.patch.excludeKeys);
    }

    let keys = normalizeKeyList(rawKeys, false);
    if (dec.patch && dec.patch.additionalKeys.length > 0) {
      keys = normalizeKeyList(keys.concat(dec.patch.additionalKeys), false);
    }

    let title = rawTitle;
    if (!title) {
      const firstLine = cleanBody.split('\n')[0].replace(/^[#*\s-]+/, '').trim();
      title = (keys[0] && keys[0].length >= 2) ? keys[0] : (firstLine.slice(0, 60) || `Entry ${fallbackIdx + 1}`);
    }

    if (keys.length === 0 && !meta.constant) {
      keys = extractKeysFromSection(title, cleanBody, charName);
    }

    return Object.assign(meta, {
      title,
      keys,
      content: cleanBody
    });
  }

  function compileSourceToNodes(rawSource, opts = {}) {
    const src = String(rawSource || '').replace(/\r\n/g, '\n').trim();
    if (!src) return [];
    const charName = typeof opts.charName === 'string' ? opts.charName : '';

    const lines = src.split('\n');
    const segments = [];
    let freeBuf = [];
    let inFence = false;
    let fenceLen = 3;
    let fenceHeader = '';
    let fenceBuf = [];

    const flushFree = () => {
      const text = freeBuf.join('\n').trim();
      if (text) segments.push({ kind: 'free', text });
      freeBuf = [];
    };

    const openFenceRe = /^(:{3,})(?:\s+(.*))?$/;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!inFence) {
        const m = line.match(openFenceRe);
        if (m) {
          flushFree();
          inFence = true;
          fenceLen = m[1].length;
          fenceHeader = (m[2] || '').trim();
          fenceBuf = [];
        } else {
          freeBuf.push(line);
        }
      } else {
        const closeRe = new RegExp(`^:{${fenceLen},}\\s*$`);
        if (closeRe.test(line)) {
          segments.push({ kind: 'fenced', header: fenceHeader, body: fenceBuf.join('\n').trim() });
          inFence = false;
          fenceHeader = '';
          fenceBuf = [];
        } else {
          fenceBuf.push(line);
        }
      }
    }

    if (inFence) {
      const body = fenceBuf.join('\n').trim();
      if (body || fenceHeader) {
        segments.push({ kind: 'fenced', header: fenceHeader, body });
      }
    } else {
      flushFree();
    }

    const usedIds = new Set();
    const nodes = [];

    for (let i = 0; i < segments.length && nodes.length < MAX_NODES_PER_TREE; i++) {
      const seg = segments[i];
      if (seg.kind === 'fenced') {
        if (!seg.body && !seg.header) continue;
        const parsed = parseFencedBlockHeader(seg.header, seg.body, nodes.length, charName);
        if (!parsed.content && !parsed.title) continue;
        nodes.push(normalizeNode(parsed, nodes.length, usedIds));
      } else {
        const splitRes = splitMarkdownToCoreAndLore(seg.text, charName, { allLore: true });
        if (splitRes.nodes.length > 0) {
          for (let j = 0; j < splitRes.nodes.length && nodes.length < MAX_NODES_PER_TREE; j++) {
            nodes.push(normalizeNode(splitRes.nodes[j], nodes.length, usedIds));
          }
        } else if (seg.text) {
          const fallbackTitle = seg.text.split('\n')[0].replace(/^[#*\s-]+/, '').trim().slice(0, 60) || `Entry ${nodes.length + 1}`;
          nodes.push(normalizeNode({
            title: fallbackTitle,
            keys: extractKeysFromSection(fallbackTitle, seg.text, charName),
            content: seg.text
          }, nodes.length, usedIds));
        }
      }
    }

    autoLinkNodesByMention(nodes);
    return normalizeTree({ nodes }, '').nodes;
  }

  /* =========================================================================
     CHARACTER BOOK CONVERTER (V2 / V3 / SILLYTAVERN WORLD INFO)
     ========================================================================= */
  function convertCharacterBookToNodes(book, bookMetaOverride = null) {
    if (!book || typeof book !== 'object') return [];
    const bookMeta = bookMetaOverride || normalizeBookMeta(book);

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
      const rawContent = typeof e.content === 'string' ? e.content.replace(/\r\n/g, '\n').trim() : '';
      if (!rawContent) continue;

      const dec = parseV3Decorators(rawContent);
      const content = dec.content;
      if (!content) continue;
      const dp = dec.patch || {};

      const title = (typeof e.name === 'string' && e.name.trim())
        ? e.name.trim()
        : ((typeof e.comment === 'string' && e.comment.trim())
          ? e.comment.trim()
          : (Array.isArray(e.keys) && e.keys[0] ? String(e.keys[0]).trim() : `Lore ${i + 1}`));

      const ext = e.extensions && typeof e.extensions === 'object' ? e.extensions : {};

      let keys = normalizeKeyList(e.keys !== undefined ? e.keys : e.key, false);
      if (Array.isArray(dp.additionalKeys) && dp.additionalKeys.length > 0) {
        keys = normalizeKeyList(keys.concat(dp.additionalKeys), false);
      }

      const secondaryKeys = normalizeKeyList(
        e.secondary_keys !== undefined ? e.secondary_keys : (e.keysecondary !== undefined ? e.keysecondary : e.secondaryKeys),
        false
      );

      let excludeKeys = normalizeKeyList(
        e.exclude_keys !== undefined ? e.exclude_keys : (e.excludeKeys !== undefined ? e.excludeKeys : ext.excludeKeys),
        false
      );
      if (Array.isArray(dp.excludeKeys) && dp.excludeKeys.length > 0) {
        excludeKeys = normalizeKeyList(excludeKeys.concat(dp.excludeKeys), false);
      }

      let enabled = e.enabled !== undefined ? Boolean(e.enabled) : (e.disable !== undefined ? !e.disable : true);
      if (dp.enabled !== undefined) enabled = dp.enabled;

      const selectiveLogic = e.selective_logic !== undefined
        ? e.selective_logic
        : (e.selectiveLogic !== undefined ? e.selectiveLogic : ext.selectiveLogic);

      let priority = Number.isFinite(Number(e.priority))
        ? Number(e.priority)
        : (Number.isFinite(Number(e.insertion_order))
          ? Number(e.insertion_order)
          : (Number.isFinite(Number(e.order)) ? Number(e.order) : 100));
      if (dp.priority !== undefined) priority = dp.priority;

      let stickyVal = ext.sticky !== undefined ? ext.sticky : (e.sticky !== undefined ? e.sticky : null);
      if (dp.stickyTurns !== undefined) stickyVal = dp.stickyTurns;

      const rawCaseSensitive = e.case_sensitive !== undefined
        ? e.case_sensitive
        : (e.caseSensitive !== undefined ? e.caseSensitive : ext.case_sensitive);
      const caseSensitive = dp.caseSensitive !== undefined
        ? dp.caseSensitive
        : (rawCaseSensitive !== undefined && rawCaseSensitive !== null ? Boolean(rawCaseSensitive) : Boolean(bookMeta.caseSensitive));

      const rawWhole = e.match_whole_words !== undefined
        ? e.match_whole_words
        : (e.matchWholeWords !== undefined ? e.matchWholeWords : ext.match_whole_words);
      const matchWholeWords = dp.matchWholeWords !== undefined ? dp.matchWholeWords : Boolean(rawWhole);

      const rawUseRegex = e.use_regex !== undefined ? e.use_regex : (e.useRegex !== undefined ? e.useRegex : false);
      const useRegex = dp.useRegex !== undefined ? dp.useRegex : Boolean(rawUseRegex);

      const constant = dp.constant !== undefined ? dp.constant : Boolean(e.constant);

      const rawProb = e.probability !== undefined ? e.probability : ext.probability;
      const probability = dp.probability !== undefined ? dp.probability : rawProb;
      const useProbability = e.useProbability !== undefined
        ? Boolean(e.useProbability)
        : (ext.useProbability !== undefined ? Boolean(ext.useProbability) : true);

      const group = dp.group || (typeof e.group === 'string' ? e.group : (typeof ext.group === 'string' ? ext.group : ''));
      const groupWeight = dp.groupWeight !== undefined
        ? dp.groupWeight
        : (e.group_weight !== undefined ? e.group_weight : (e.groupWeight !== undefined ? e.groupWeight : ext.group_weight));

      const cooldown = dp.cooldown !== undefined
        ? dp.cooldown
        : (e.cooldown !== undefined ? e.cooldown : ext.cooldown);
      const delay = dp.delay !== undefined
        ? dp.delay
        : (e.delay !== undefined ? e.delay : ext.delay);
      const activateOnlyEvery = dp.activateOnlyEvery !== undefined
        ? dp.activateOnlyEvery
        : (e.activate_only_every !== undefined ? e.activate_only_every : ext.activateOnlyEvery);

      const preventRecursion = dp.preventRecursion !== undefined
        ? dp.preventRecursion
        : Boolean(e.prevent_recursion !== undefined ? e.prevent_recursion : (e.preventRecursion !== undefined ? e.preventRecursion : ext.prevent_recursion));
      const excludeRecursion = dp.excludeRecursion !== undefined
        ? dp.excludeRecursion
        : Boolean(e.exclude_recursion !== undefined ? e.exclude_recursion : (e.excludeRecursion !== undefined ? e.excludeRecursion : ext.exclude_recursion));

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
        excludeKeys,
        selective: Boolean(e.selective && secondaryKeys.length > 0),
        selectiveLogic,
        useRegex,
        caseSensitive,
        matchWholeWords,
        constant,
        hidden: Boolean(ext.hidden),
        enabled,
        priority,
        stickyTurns: stickyVal,
        probability,
        useProbability,
        group,
        groupWeight,
        cooldown,
        delay,
        activateOnlyEvery,
        preventRecursion,
        excludeRecursion,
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
  function extractDepthPromptText(data, rawObj) {
    const dp = (data && data.extensions && data.extensions.depth_prompt && typeof data.extensions.depth_prompt === 'object')
      ? data.extensions.depth_prompt
      : ((rawObj && rawObj.extensions && rawObj.extensions.depth_prompt && typeof rawObj.extensions.depth_prompt === 'object')
        ? rawObj.extensions.depth_prompt
        : null);
    if (!dp || typeof dp.prompt !== 'string') return '';
    return dp.prompt.replace(/\r\n/g, '\n').trim();
  }

  function parseCardJson(rawObj, opts = {}) {
    if (!rawObj || typeof rawObj !== 'object') {
      throw new Error('Invalid JSON structure');
    }

    // Case A: Standalone World Info / Lorebook JSON (no character name/description, has entries)
    if (!rawObj.data && !rawObj.name && rawObj.entries && typeof rawObj.entries === 'object') {
      const bookMeta = normalizeBookMeta(rawObj);
      const nodes = convertCharacterBookToNodes(rawObj, bookMeta);
      const rawSource = serializeNodesToSource(nodes);
      return {
        kind: 'lorebook',
        personaPatch: null,
        nodes,
        rawSource,
        bookMeta,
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

    let postHistoryInstructions = typeof data.post_history_instructions === 'string'
      ? data.post_history_instructions.replace(/\r\n/g, '\n').trim()
      : '';
    const depthPrompt = extractDepthPromptText(data, rawObj);
    if (depthPrompt && !postHistoryInstructions.includes(depthPrompt)) {
      postHistoryInstructions = postHistoryInstructions
        ? `${postHistoryInstructions}\n\n${depthPrompt}`
        : depthPrompt;
    }

    const bookMeta = normalizeBookMeta(data.character_book);
    let nodes = convertCharacterBookToNodes(data.character_book, bookMeta);
    let coreDescription = description;
    let splitApplied = false;

    // Deterministic $0 structural split when description contains world/lore sections
    const shouldTrySplit = (nodes.length === 0 && description.length >= 1400) ||
      (nodes.length <= 1 && description.length >= 2600);
    if (shouldTrySplit) {
      const splitRes = splitMarkdownToCoreAndLore(description, nickname || name, { allLore: false });
      if (splitRes.nodes.length > 0 && splitRes.coreText.length >= 120) {
        coreDescription = splitRes.coreText;
        nodes = nodes.length > 0 ? normalizeTree({ nodes: nodes.concat(splitRes.nodes) }, '').nodes : splitRes.nodes;
        if (nodes.length > 1) autoLinkNodesByMention(nodes);
        splitApplied = true;
      }
    }

    // Compose unified Core instructions cleanly + deterministic wiki-rot cleanup ($0, 0ms)
    const instrParts = [];
    if (systemPrompt) instrParts.push(systemPrompt);
    if (coreDescription) instrParts.push(coreDescription);
    if (personality && !coreDescription.includes(personality)) {
      instrParts.push(`# Personality\n${personality}`);
    }
    const instructions = sanitizeCardTextDeterministic(instrParts.join('\n\n').trim());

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
      charName: name || '',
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
    const resolvedMode = bbExt && bbExt.mode === 'workspace' ? 'workspace' : 'roleplay';
    const resolvedBudget = (bbExt && bbExt.loreTokenBudget)
      ? core.clampLoreTokenBudget(bbExt.loreTokenBudget)
      : (bookMeta.tokenBudget || cfg.LORE_DEFAULTS.tokenBudget);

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
      loreToolEnabled: false,
      loreShadowPrefetch: false,
      ttsSpeechMode: bbExt && bbExt.ttsSpeechMode ? core.normalizeTtsSpeechMode(bbExt.ttsSpeechMode) : 'all',
      loreTokenBudget: resolvedBudget,
      loreStickyTurns: bbExt && bbExt.loreStickyTurns !== undefined ? core.clampLoreStickyTurns(bbExt.loreStickyTurns) : cfg.LORE_DEFAULTS.stickyTurns,
      cardMeta
    };
    if (embeddedAvatar) personaPatch.avatar = embeddedAvatar;
    if (embeddedBg) personaPatch.pillBg = embeddedBg;

    const rawSource = serializeNodesToSource(nodes);

    return {
      kind: 'card',
      personaPatch,
      nodes,
      rawSource,
      bookMeta,
      stats: {
        spec,
        specVersion,
        nodeCount: nodes.length,
        greetingCount: (firstMes ? 1 : 0) + alternateGreetings.length,
        splitApplied
      }
    };
  }

  async function buildBbckImportResult(decoded, fileName = 'passport.png') {
    const payload = decoded && decoded.payload ? decoded.payload : null;
    if (!payload || !payload.persona) {
      throw new Error('Invalid BOSSBUCKET passport payload');
    }

    const p = payload.persona;
    const uiName = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 64) : 'Imported Persona';
    const charName = typeof p.charName === 'string' && p.charName.trim()
      ? p.charName.trim().slice(0, 64)
      : ((p.cardMeta && typeof p.cardMeta.charName === 'string' && p.cardMeta.charName.trim())
        ? p.cardMeta.charName.trim().slice(0, 64)
        : uiName);

    const loreObj = payload.lore && typeof payload.lore === 'object' ? payload.lore : null;
    const rawSource = loreObj && typeof loreObj.rawSource === 'string'
      ? loreObj.rawSource.replace(/\r\n/g, '\n').trim()
      : '';
    const bookMeta = normalizeBookMeta(loreObj && loreObj.bookMeta);
    const nodes = rawSource ? compileSourceToNodes(rawSource, { charName }) : [];

    const cardMeta = core.normalizeCardMeta(Object.assign({}, p.cardMeta || {}, {
      charName,
      spec: 'bbck_passport_v1',
      specVersion: String(payload.v || 1),
      source: decoded.source === 'optical' ? 'bbck_optical' : 'bbck_png',
      importedAt: Date.now()
    }));

    const instructions = typeof p.instructions === 'string'
      ? p.instructions
      : (typeof p.prompt === 'string' ? p.prompt : '');
    const hrMax = (cfg.CHAT_MEMORY_LIMITS && cfg.CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
    const hardRules = typeof p.hardRules === 'string'
      ? p.hardRules.replace(/\r\n/g, '\n').slice(0, hrMax)
      : '';
    const firstMes = typeof p.firstMes === 'string'
      ? p.firstMes
      : (typeof p.first_mes === 'string' ? p.first_mes : '');
    const alternateGreetings = core.normalizeAlternateGreetings(
      Array.isArray(p.alternateGreetings) ? p.alternateGreetings : p.alternate_greetings
    );
    const mesExample = typeof p.mesExample === 'string'
      ? p.mesExample
      : (typeof p.mes_example === 'string' ? p.mes_example : '');
    const postHistoryInstructions = typeof p.postHistoryInstructions === 'string'
      ? p.postHistoryInstructions
      : (typeof p.post_history_instructions === 'string' ? p.post_history_instructions : '');

    const userNameOverride = typeof p.userNameOverride === 'string'
      ? p.userNameOverride.trim().slice(0, 48)
      : (p.userProfile && typeof p.userProfile.name === 'string' ? p.userProfile.name.trim().slice(0, 48) : '');
    const userBioOverride = typeof p.userBioOverride === 'string'
      ? p.userBioOverride.replace(/\r\n/g, '\n').trim().slice(0, 2000)
      : (p.userProfile && typeof p.userProfile.bio === 'string' ? p.userProfile.bio.replace(/\r\n/g, '\n').trim().slice(0, 2000) : '');

    const personaPatch = {
      name: uiName,
      nickname: typeof p.nickname === 'string' ? p.nickname.trim().slice(0, 64) : '',
      mode: core.normalizePersonaMode(p.mode || p.personaMode),
      instructions,
      hardRules,
      lore: typeof p.lore === 'string' ? p.lore : '',
      scenario: typeof p.scenario === 'string' ? p.scenario : '',
      mesExample,
      firstMes,
      alternateGreetings,
      postHistoryInstructions,
      // Never import endpoint URLs or API keys; locked model resolves separately against receiver's key
      linkedModel: '',
      linkedReasoning: '',
      customModelEnabled: false,
      customApiEnabled: false,
      selfHostEnabled: false,
      aiHistoryAccess: p.aiHistoryAccess !== undefined ? core.normalizeAiHistoryAccess(p.aiHistoryAccess) : 'read_write',
      aiPersonaAccess: p.aiPersonaAccess !== undefined ? core.normalizeAiPersonaAccess(p.aiPersonaAccess) : 'read',
      ttsSpeechMode: core.normalizeTtsSpeechMode(p.ttsSpeechMode || p.speechFilter),
      hfRingColor: core.normalizeHexColor(p.hfRingColor),
      loreEnabled: loreObj && loreObj.enabled !== undefined ? Boolean(loreObj.enabled) : true,
      loreTokenBudget: core.clampLoreTokenBudget(
        (loreObj && loreObj.tokenBudget !== null && loreObj.tokenBudget !== undefined)
          ? loreObj.tokenBudget
          : (bookMeta.tokenBudget || cfg.LORE_DEFAULTS.tokenBudget)
      ),
      loreStickyTurns: core.clampLoreStickyTurns(
        (loreObj && loreObj.stickyTurns !== null && loreObj.stickyTurns !== undefined)
          ? loreObj.stickyTurns
          : cfg.LORE_DEFAULTS.stickyTurns
      ),
      loreToolEnabled: Boolean(p.loreToolEnabled),
      loreShadowPrefetch: Boolean(p.loreShadowPrefetch),
      userNameOverride,
      userBioOverride,
      cardMeta
    };

    const visuals = decoded.visuals || {};
    if (visuals.avatarBlob) {
      const av = visuals.avatarLossless
        ? ((await readVisualBlobDirect(visuals.avatarBlob, fileName)) || (await downscaleImageBlobToVisual(visuals.avatarBlob, fileName, 1024, 0.92)))
        : (await downscaleImageBlobToVisual(visuals.avatarBlob, fileName, 1024, 0.92));
      if (av) personaPatch.avatar = av;
    }
    if (visuals.pillBlob) {
      const bg = visuals.pillLossless
        ? ((await readVisualBlobDirect(visuals.pillBlob, `${uiName}_pill.jpg`)) || (await downscaleImageBlobToVisual(visuals.pillBlob, `${uiName}_pill.jpg`, 1200, 0.93)))
        : (await downscaleImageBlobToVisual(visuals.pillBlob, `${uiName}_pill.jpg`, 1200, 0.93));
      if (bg) personaPatch.pillBg = bg;
    }

    const lockedModel = (p.lockedModel && typeof p.lockedModel === 'object' && typeof p.lockedModel.name === 'string' && p.lockedModel.name.trim())
      ? {
          name: p.lockedModel.name.trim(),
          reasoning: core.normalizeLockReasoning(p.lockedModel.reasoning)
        }
      : null;

    return {
      kind: 'bbck',
      source: decoded.source || 'bbck',
      personaId: typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 64) : '',
      personaPatch,
      nodes,
      rawSource,
      bookMeta,
      lockedModel,
      voiceData: payload.voice || null,
      visuals,
      stats: {
        spec: 'bbck_passport_v1',
        specVersion: String(payload.v || 1),
        source: decoded.source || 'bbck',
        nodeCount: nodes.length,
        greetingCount: (firstMes ? 1 : 0) + alternateGreetings.length,
        correctedBytes: (decoded.stats && decoded.stats.correctedBytes) || 0,
        tier: decoded.stats && decoded.stats.tier !== undefined ? decoded.stats.tier : null,
        tierLabel: (decoded.stats && typeof decoded.stats.tierLabel === 'string') ? decoded.stats.tierLabel : '',
        loreTruncated: Boolean(decoded.stats && decoded.stats.loreTruncated),
        hasSampleRef: Boolean(decoded.stats && decoded.stats.hasSampleRef)
      }
    };
  }

  async function parseImportFile(file, opts = {}) {
    if (!file) throw new Error('No file selected');
    const fileName = String(file.name || 'import');
    const lowerName = fileName.toLowerCase();
    const mime = String(file.type || '').toLowerCase();
    const isPng = mime === 'image/png' || lowerName.endsWith('.png');
    const isRasterImg = isPng || mime.startsWith('image/') || /\.(?:jpe?g|webp|heic|heif)$/i.test(lowerName);

    // 1. Image Character Card: try BOSSBUCKET Optical Passport (bbCk chunk -> optical spine) first, then PNG ccv3/chara
    if (isRasterImg) {
      if (APP.cardCodec && typeof APP.cardCodec.decodePassportFile === 'function') {
        try {
          const decoded = await APP.cardCodec.decodePassportFile(file);
          if (decoded && decoded.payload) {
            return await buildBbckImportResult(decoded, fileName);
          }
        } catch (_) {}
      }

      if (isPng) {
        const ab = await file.arrayBuffer();
        const extracted = await extractPngCardPayload(ab);
        if (!extracted || !extracted.cardJson) {
          throw new Error('No BOSSBUCKET passport or character card metadata (ccv3/chara) found in PNG');
        }
        const res = parseCardJson(extracted.cardJson, Object.assign({ source: 'png' }, opts));
        if (res.personaPatch && !res.personaPatch.avatar) {
          const avatarVisual = await downscaleImageBlobToVisual(file, fileName, 1024, 0.92);
          if (avatarVisual) res.personaPatch.avatar = avatarVisual;
        }
        res.stats.pngChunk = extracted.chunkKey;
        return res;
      }

      throw new Error('No BOSSBUCKET optical passport data found in image');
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

    // 3. Raw Markdown / Plain Text Document -> deterministic lore nodes ($0, respects ::: blocks)
    const rawText = (await file.text()).replace(/\r\n/g, '\n').trim();
    if (!rawText) throw new Error('File is empty');
    let nodes = compileSourceToNodes(rawText, { charName: opts.charName || '' });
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
      rawSource: rawText,
      personaPatch: null,
      nodes,
      bookMeta: null,
      stats: { spec: 'raw_text', nodeCount: nodes.length, splitApplied: true }
    };
  }

  /* =========================================================================
     CIRCUIT 1 CLIENT MATCHER (0ms, STEMMING, WHOLE-WORD, SELECTIVE, RPG RULES)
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

    // Whole-word matching when explicitly enabled or for short tokens (<= 4 chars)
    if (opts.matchWholeWords || needle.length <= 4) {
      const re = new RegExp(
        `(?:^|[^a-z0-9\\u0400-\\u04ff])${escapeRegexStr(needle)}(?:$|[^a-z0-9\\u0400-\\u04ff])`,
        opts.caseSensitive ? '' : 'i'
      );
      return re.test(haystackRaw);
    }

    // Multi-word phrase: check direct substring or stem coverage
    if (/\s/.test(needle)) {
      if (hay.includes(needle)) return true;
      const parts = needle.split(/\s+/).filter((p) => p.length >= 3);
      if (parts.length >= 2 && !opts.caseSensitive) {
        return parts.every((p) => haystackStems.has(stemWord(p)));
      }
      return false;
    }

    if (hay.includes(needle)) return true;
    if (!opts.caseSensitive) {
      const st = stemWord(needle);
      if (st.length >= 4 && haystackStems.has(st)) return true;
    }
    return false;
  }

  function doesNodeMatch(node, haystackRaw, haystackLower, haystackStems, defaultCaseSensitive = false) {
    if (!node || !node.enabled || node.constant) return false;
    const keys = Array.isArray(node.keys) ? node.keys : [];
    if (keys.length === 0) return false;

    const matchOpts = {
      useRegex: Boolean(node.useRegex),
      caseSensitive: Boolean(node.caseSensitive || defaultCaseSensitive),
      matchWholeWords: Boolean(node.matchWholeWords)
    };

    // V3 @@exclude_keys check: immediately block activation if any excluded term appears
    if (Array.isArray(node.excludeKeys) && node.excludeKeys.length > 0) {
      const excluded = node.excludeKeys.some((ek) => matchSingleKey(ek, haystackRaw, haystackLower, haystackStems, matchOpts));
      if (excluded) return false;
    }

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

  function resolveInclusionGroups(nodes) {
    if (!Array.isArray(nodes) || nodes.length <= 1) return nodes;
    const grouped = new Map();
    const ungrouped = [];

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.group) {
        ungrouped.push(n);
      } else {
        const gKey = n.group.toLowerCase();
        if (!grouped.has(gKey)) grouped.set(gKey, []);
        grouped.get(gKey).push(n);
      }
    }

    const winners = ungrouped.slice();
    grouped.forEach((groupNodes) => {
      if (groupNodes.length === 1) {
        winners.push(groupNodes[0]);
        return;
      }
      let totalWeight = 0;
      for (let i = 0; i < groupNodes.length; i++) {
        totalWeight += Math.max(1, Number(groupNodes[i].groupWeight) || 100);
      }
      let roll = Math.random() * totalWeight;
      let picked = groupNodes[0];
      for (let i = 0; i < groupNodes.length; i++) {
        roll -= Math.max(1, Number(groupNodes[i].groupWeight) || 100);
        if (roll <= 0) {
          picked = groupNodes[i];
          break;
        }
      }
      winners.push(picked);
    });
    return winners;
  }

  function getOrCreateChatLoreState(chatId) {
    const cid = String(chatId || '_default');
    if (!state.chatLoreStates || typeof state.chatLoreStates !== 'object') {
      state.chatLoreStates = {};
    }
    if (!state.chatLoreStates[cid] || typeof state.chatLoreStates[cid] !== 'object') {
      state.chatLoreStates[cid] = { sticky: {}, cooldowns: {}, prefetchedIds: [] };
    }
    if (!state.chatLoreStates[cid].sticky) state.chatLoreStates[cid].sticky = {};
    if (!state.chatLoreStates[cid].cooldowns) state.chatLoreStates[cid].cooldowns = {};
    if (!Array.isArray(state.chatLoreStates[cid].prefetchedIds)) state.chatLoreStates[cid].prefetchedIds = [];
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

    if (!persona || persona.charCardEnabled === false || persona.loreEnabled === false || !tree || !Array.isArray(tree.nodes) || tree.nodes.length === 0) {
      return emptyResult;
    }

    const bookMeta = normalizeBookMeta(tree.bookMeta);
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

    // Build scan window using bookMeta.scanDepth (default 2 recent messages) + current userText
    const recentPieces = [];
    const recentMessages = Array.isArray(opts.recentMessages) ? opts.recentMessages : [];
    const scanDepth = bookMeta.scanDepth || 2;
    const sliceStart = Math.max(0, recentMessages.length - scanDepth);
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
    const turnNum = Math.floor(recentMessages.length / 2) + 1;

    // Advance cooldowns from previous turn
    const activeCooldowns = {};
    const prevCooldowns = chatState.cooldowns || {};
    Object.keys(prevCooldowns).forEach((cid) => {
      const rem = Number(prevCooldowns[cid]) || 0;
      if (rem > 0) activeCooldowns[cid] = rem;
    });

    // Tier 1: direct matches on current turn (respecting delay, activateOnlyEvery, cooldown, probability, groups)
    const rawDirectHits = [];
    for (let i = 0; i < tree.nodes.length; i++) {
      const n = tree.nodes[i];
      if (!n || !n.enabled || n.constant) continue;
      if (n.delay > 0 && turnNum < n.delay) continue;
      if (n.activateOnlyEvery > 1 && (turnNum % n.activateOnlyEvery) !== 0) continue;
      if ((activeCooldowns[n.id] || 0) > 0) continue;
      if (!doesNodeMatch(n, haystackRaw, haystackLower, haystackStems, bookMeta.caseSensitive)) continue;
      if (n.useProbability !== false && n.probability < 100) {
        if (n.probability <= 0 || Math.random() * 100 >= n.probability) continue;
      }
      rawDirectHits.push(n);
    }

    const directHits = resolveInclusionGroups(rawDirectHits);
    const directSet = new Set(directHits.map((n) => n.id));

    // Tier 2: shadow-prefetched IDs queued after the previous assistant reply
    const prefetchHits = [];
    const prefetchSet = new Set();
    const queuedPrefetch = Array.isArray(chatState.prefetchedIds) ? chatState.prefetchedIds : [];
    for (let i = 0; i < queuedPrefetch.length; i++) {
      const pid = queuedPrefetch[i];
      if (directSet.has(pid) || prefetchSet.has(pid)) continue;
      const node = byId.get(pid);
      if (node && !node.constant && (activeCooldowns[pid] || 0) <= 0) {
        prefetchHits.push(node);
        prefetchSet.add(pid);
      }
    }
    chatState.prefetchedIds = [];

    // Tier 3: 1-hop links from directly matched nodes (respecting preventRecursion & excludeRecursion)
    const linkHits = [];
    const linkSet = new Set();
    for (let i = 0; i < directHits.length; i++) {
      const srcNode = directHits[i];
      if (srcNode.preventRecursion) continue;
      const links = Array.isArray(srcNode.links) ? srcNode.links : [];
      for (let j = 0; j < links.length; j++) {
        const lid = links[j];
        if (directSet.has(lid) || prefetchSet.has(lid) || linkSet.has(lid)) continue;
        const linked = byId.get(lid);
        if (linked && !linked.constant && !linked.excludeRecursion && (activeCooldowns[lid] || 0) <= 0) {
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
        if (rem - 1 > 0) {
          nextSticky[sid] = rem - 1;
        } else if (node.cooldown > 0) {
          activeCooldowns[sid] = node.cooldown;
        }
      }
    });

    // Decrement existing cooldowns for next turn, then arm cooldowns on newly triggered nodes without sticky
    const nextCooldowns = {};
    Object.keys(activeCooldowns).forEach((cid) => {
      const rem = (Number(activeCooldowns[cid]) || 0) - 1;
      if (rem > 0) nextCooldowns[cid] = rem;
    });

    const refreshSticky = (node) => {
      const ttl = node.stickyTurns !== null && node.stickyTurns !== undefined ? node.stickyTurns : defaultSticky;
      if (ttl > 0) {
        nextSticky[node.id] = ttl;
      } else if (node.cooldown > 0) {
        nextCooldowns[node.id] = node.cooldown;
      }
    };
    directHits.forEach(refreshSticky);
    prefetchHits.forEach(refreshSticky);
    chatState.sticky = nextSticky;
    chatState.cooldowns = nextCooldowns;

    const sortByPrio = (a, b) => (b.priority || 0) - (a.priority || 0);
    directHits.sort(sortByPrio);
    prefetchHits.sort(sortByPrio);
    linkHits.sort(sortByPrio);
    stickyHits.sort(sortByPrio);

    // Enforce strict token budget by tier priority
    const budget = core.clampLoreTokenBudget(persona.loreTokenBudget || bookMeta.tokenBudget || cfg.LORE_DEFAULTS.tokenBudget);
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
    if (!p || p.charCardEnabled === false || p.loreEnabled === false || !p.loreToolEnabled) return null;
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
  const MES_EXAMPLE_MAX_EXCHANGES = 3;

  function parseMesExamples(rawMesExample, persona = null, userProfile = null, maxExchanges = MES_EXAMPLE_MAX_EXCHANGES) {
    const raw = typeof rawMesExample === 'string' ? rawMesExample.replace(/\r\n/g, '\n').trim() : '';
    if (!raw) return [];
    const p = persona || core.getActivePersona();
    if (p && p.charCardEnabled === false) return [];
    const u = userProfile || core.getEffectiveUserProfile(p);
    const charName = getPersonaCharDisplayName(p).toLowerCase();
    const canonName = (p && p.cardMeta && typeof p.cardMeta.charName === 'string' && p.cardMeta.charName.trim())
      ? p.cardMeta.charName.trim().toLowerCase()
      : charName;
    const legalName = (p && p.name ? p.name.trim().toLowerCase() : canonName);
    const userName = (u && u.name ? u.name.trim().toLowerCase() : 'user');

    // Build character aliases (full names + primary given name + parenthetical nickname)
    const honorifics = new Set(['dr', 'mr', 'mrs', 'ms', 'miss', 'sir', 'lady', 'lord', 'prof', 'capt', 'captain', 'sgt', 'lt', 'the', 'a', 'an']);
    const charAliases = new Set(['assistant', 'bot', 'char', 'character']);
    const addCharNameAliases = (nm) => {
      if (!nm) return;
      const clean = String(nm).toLowerCase().trim();
      if (!clean) return;
      charAliases.add(clean);
      const noParen = clean.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
      if (noParen) charAliases.add(noParen);
      const tokens = noParen.split(/[\s,._-]+/).filter(Boolean);
      for (let ti = 0; ti < tokens.length; ti++) {
        const tok = tokens[ti];
        if (tok.length >= 3 && !honorifics.has(tok) && tok !== userName && tok !== 'user' && tok !== 'you') {
          charAliases.add(tok);
          break;
        }
      }
      const parenMatch = clean.match(/\(([^()]{2,24})\)/);
      if (parenMatch && parenMatch[1]) {
        const inner = parenMatch[1].trim();
        if (inner && inner !== userName && !/^v?\d/.test(inner)) {
          charAliases.add(inner);
        }
      }
    };
    addCharNameAliases(charName);
    addCharNameAliases(canonName);
    addCharNameAliases(legalName);
    if (p && typeof p.nickname === 'string' && p.nickname.trim()) {
      addCharNameAliases(p.nickname);
    }

    const userAliases = new Set(['user', 'you', 'human', 'player']);
    if (userName && !charAliases.has(userName)) {
      userAliases.add(userName);
    }

    const proseLabelStop = new Set([
      'note', 'notes', 'hint', 'tip', 'rule', 'rules', 'step', 'example', 'examples',
      'warning', 'caution', 'context', 'scene', 'setting', 'location', 'time', 'date',
      'status', 'summary', 'tldr', 'tl;dr', 'ps', 'p.s', 'edit', 'update', 'todo',
      'first', 'second', 'third', 'next', 'then', 'finally', 'reason', 'result', 'output',
      'input', 'format', 'style', 'tone', 'voice', 'mood', 'action', 'thought',
      'примечание', 'заметка', 'правило', 'шаг', 'пример', 'контекст', 'сцена', 'итог'
    ]);

    const cleanedRaw = raw.replace(/<END>/gi, '');
    const blocks = cleanedRaw.split(/<START>/i).map((b) => b.trim()).filter(Boolean);
    const maxMsgs = Math.max(2, (Number(maxExchanges) || MES_EXAMPLE_MAX_EXCHANGES) * 2);
    const turns = [];

    const boldInsideRe = /^\s*(?:[-•]\s+|#{1,4}\s+)?(?:\*\*|__)([^:\n*_]{1,48})[:：](?:\*\*|__)\s*([\s\S]*)$/;
    const boldOutsideRe = /^\s*(?:[-•]\s+|#{1,4}\s+)?(?:\*\*|__)([^:\n*_]{1,48})(?:\*\*|__)\s*[:：]\s*([\s\S]*)$/;
    const bracketRe = /^\s*(?:[-•]\s+|#{1,4}\s+)?[\[<]([^:\n\]>]{1,48})[\]>]\s*[:：]\s*([\s\S]*)$/;
    const plainRe = /^\s*(?:[-•]\s+|#{1,4}\s+)?(\{\{\s*(?:char|char_name|bot|user)\s*\}\}|[A-Za-z\u0400-\u04FF][A-Za-z0-9\u0400-\u04FF'’.-]*(?:\s+[A-Za-z0-9\u0400-\u04FF'’.-]+){0,3})\s*[:：](?:\s+([\s\S]*)|\s*)$/;
    const properNameRe = /^[A-Z\u0410-\u042F\u0401][a-z\u0430-\u044F\u0451'’-]+(?:\s+[A-Z\u0410-\u042F\u0401][a-z\u0430-\u044F\u0451'’-]+)?$/;

    const classifySpeaker = (rawSpeaker) => {
      const trimmed = String(rawSpeaker || '').trim();
      if (/^\{\{\s*(?:char|char_name|bot)\s*\}\}$/i.test(trimmed) || /^<bot>$/i.test(trimmed)) {
        return { role: 'assistant', known: true };
      }
      if (/^\{\{\s*user\s*\}\}$/i.test(trimmed) || /^<user>$/i.test(trimmed)) {
        return { role: 'user', known: true };
      }
      const resolved = resolveMacros(trimmed, p, u).trim();
      const resolvedLower = resolved.toLowerCase();
      if (charAliases.has(resolvedLower)) return { role: 'assistant', known: true };
      if (userAliases.has(resolvedLower)) return { role: 'user', known: true };
      return { role: 'user', known: false, display: resolved };
    };

    const parseSpeakerLine = (line) => {
      let m = line.match(boldInsideRe) || line.match(boldOutsideRe) || line.match(bracketRe);
      let explicitWrapped = Boolean(m);
      if (!m) m = line.match(plainRe);
      if (!m) return null;
      const rawSpeaker = String(m[1] || '').trim();
      if (!rawSpeaker || /^https?$/i.test(rawSpeaker)) return null;
      const cls = classifySpeaker(rawSpeaker);
      if (!cls.known) {
        const lower = (cls.display || rawSpeaker).toLowerCase();
        if (proseLabelStop.has(lower)) return null;
        if (!explicitWrapped && !properNameRe.test(cls.display || rawSpeaker)) return null;
      }
      return { cls, rest: String(m[2] || '').trim() };
    };

    const pushTurn = (role, content) => {
      const clean = String(content || '').trim();
      if (!clean) return;
      if (turns.length > 0 && turns[turns.length - 1].role === role) {
        turns[turns.length - 1].content += '\n\n' + clean;
      } else {
        turns.push({ role, content: clean });
      }
    };

    for (let bi = 0; bi < blocks.length && turns.length < maxMsgs; bi++) {
      const blockRaw = blocks[bi].replace(/^\s*(?:---+|===+|\*\*\*+)\s*$/gm, '').trim();
      if (!blockRaw) continue;

      const lines = blockRaw.split('\n');
      const blockTurns = [];
      const preambleBuf = [];
      let currentRole = null;
      let currentBuf = [];

      const flushBlockTurn = () => {
        if (!currentRole) return;
        const content = resolveMacros(currentBuf.join('\n').trim(), p, u).trim();
        if (content) {
          if (blockTurns.length > 0 && blockTurns[blockTurns.length - 1].role === currentRole) {
            blockTurns[blockTurns.length - 1].content += '\n\n' + content;
          } else {
            blockTurns.push({ role: currentRole, content });
          }
        }
        currentRole = null;
        currentBuf = [];
      };

      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const sp = parseSpeakerLine(line);
        if (sp) {
          flushBlockTurn();
          currentRole = sp.cls.role;
          const formatted = !sp.cls.known && sp.cls.display
            ? `${sp.cls.display}: ${sp.rest}`.trim()
            : sp.rest;
          currentBuf = formatted ? [formatted] : [];
        } else if (currentRole) {
          currentBuf.push(line);
        } else {
          preambleBuf.push(line);
        }
      }
      flushBlockTurn();

      const preambleText = resolveMacros(preambleBuf.join('\n').trim(), p, u).trim();

      if (blockTurns.length === 0) {
        // Unprefixed SillyTavern prose / quotes block -> preserve as character speech sample
        if (preambleText && turns.length + 2 <= maxMsgs) {
          turns.push({ role: 'user', content: '...' });
          turns.push({ role: 'assistant', content: preambleText });
        }
        continue;
      }

      const hasAnyAssistant = blockTurns.some((t) => t.role === 'assistant');
      if (!hasAnyAssistant) {
        // Fallback if block had only unrecognized/non-char lines -> preserve as character style sample instead of dropping
        const combined = [preambleText, ...blockTurns.map((t) => t.content)].filter(Boolean).join('\n\n').trim();
        if (combined && turns.length + 2 <= maxMsgs) {
          turns.push({ role: 'user', content: '...' });
          turns.push({ role: 'assistant', content: combined });
        }
        continue;
      }

      if (preambleText) {
        if (blockTurns[0].role === 'user') {
          blockTurns[0].content = `${preambleText}\n${blockTurns[0].content}`.trim();
        } else {
          blockTurns.unshift({ role: 'user', content: preambleText });
        }
      } else if (blockTurns[0].role === 'assistant') {
        // Solo {{char}}: block -> pair with neutral user cue so it is never discarded
        blockTurns.unshift({ role: 'user', content: '...' });
      }

      while (blockTurns.length > 0 && blockTurns[blockTurns.length - 1].role !== 'assistant') {
        blockTurns.pop();
      }

      for (let ti = 0; ti < blockTurns.length && turns.length < maxMsgs; ti++) {
        if (turns.length === maxMsgs - 1 && blockTurns[ti].role === 'user') break;
        pushTurn(blockTurns[ti].role, blockTurns[ti].content);
      }
    }

    while (turns.length > 0 && turns[turns.length - 1].role !== 'assistant') {
      turns.pop();
    }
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
    if (!p || p.charCardEnabled === false || p.firstMesEnabled === false) return null;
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
     ON-DEMAND LLM UTILITIES (KEPT FOR COMPATIBILITY)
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
    if (!chatId || !persona || persona.charCardEnabled === false || !persona.loreEnabled || !persona.loreShadowPrefetch) return [];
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
    const bookMeta = normalizeBookMeta(t.bookMeta);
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
      match_whole_words: Boolean(n.matchWholeWords),
      constant: Boolean(n.constant),
      enabled: n.enabled !== false,
      priority: Number(n.priority) || 100,
      insertion_order: Number(n.priority) || 100,
      probability: n.probability !== undefined ? n.probability : 100,
      useProbability: n.useProbability !== false,
      group: n.group || '',
      group_weight: n.groupWeight || 100,
      cooldown: n.cooldown || 0,
      delay: n.delay || 0,
      prevent_recursion: Boolean(n.preventRecursion),
      exclude_recursion: Boolean(n.excludeRecursion),
      content: n.content || '',
      extensions: {
        nodeId: n.id,
        parentId: n.parentId || null,
        links: n.links || [],
        hidden: Boolean(n.hidden),
        sticky: n.stickyTurns,
        match_whole_words: Boolean(n.matchWholeWords),
        probability: n.probability !== undefined ? n.probability : 100,
        useProbability: n.useProbability !== false,
        group: n.group || '',
        group_weight: n.groupWeight || 100,
        cooldown: n.cooldown || 0,
        delay: n.delay || 0,
        prevent_recursion: Boolean(n.preventRecursion),
        exclude_recursion: Boolean(n.excludeRecursion),
        excludeKeys: Array.isArray(n.excludeKeys) ? n.excludeKeys : [],
        activateOnlyEvery: n.activateOnlyEvery || 0
      }
    }));

    const exportCharName = (p.cardMeta && typeof p.cardMeta.charName === 'string' && p.cardMeta.charName.trim())
      ? p.cardMeta.charName.trim()
      : (p.name || 'Persona');

    const characterBook = bookEntries.length > 0
      ? {
          name: `${exportCharName} Lore`,
          token_budget: bookMeta.tokenBudget || p.loreTokenBudget || cfg.LORE_DEFAULTS.tokenBudget,
          scan_depth: bookMeta.scanDepth || 2,
          case_sensitive: Boolean(bookMeta.caseSensitive),
          recursive_scanning: Boolean(bookMeta.recursiveScanning),
          entries: bookEntries
        }
      : null;

    return {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: exportCharName,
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
        character_book: characterBook,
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
    parseV3Decorators,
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
    serializeNodesToSource,
    compileSourceToNodes,
    convertCharacterBookToNodes,
    parseCardJson,
    buildBbckImportResult,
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
    sliceRawTextIntoBlocks,
    compileRawTextToLore,
    sanitizeCardTextDeterministic,
    sanitizePersonaCard,
    runShadowPrefetch,
    exportPersonaAsV2Json
  };
})(window.APP = window.APP || {});
