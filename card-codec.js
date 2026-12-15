/* ==========================================================================
   card-codec.js — BOSSBUCKET Optical Passport v1 (Dual-Carrier PNG Codec)
   - Geometry: 1280x1280 (80x80 JPEG 16x16 MCU aligned)
   - Left Spine (432x1280): Branding + Self-Calibrating Luma + 8x8 Header +
     Optional Native Avatar (128x128) & Pill (288x128) + 4x4 PAM-4 RS(255,207)
   - Right Cover (848x1280): Cover art (2:3 portrait compatible)
   - Dual-Carrier PNG: Lossless `bbCk` chunk + optional SillyTavern `ccv3`
     tEXt chunk + Telegram/iPhone-surviving optical spine
   Zero external dependencies. Target: iOS Safari Standalone 16.4+ / PWA.
   ========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});

  /* ============================ CONSTANTS ============================ */
  const FORMAT_VERSION = 1;
  const HEADER_MAGIC_0 = 0xBB;
  const HEADER_MAGIC_1 = 0xC1;

  const FLAG_HAS_AVATAR = 1 << 0;
  const FLAG_HAS_PILL = 1 << 1;
  const FLAG_LORE_TRUNCATED = 1 << 2;
  const FLAG_HAS_SAMPLE_REF = 1 << 3;

  const LAYOUT = Object.freeze({
    WIDTH: 1280,
    HEIGHT: 1280,
    SPINE_W: 432,
    COVER_X: 432,
    COVER_W: 848,

    BRAND_Y: 0,
    BRAND_H: 64,
    TOP_CALIB_Y: 42,
    TOP_CALIB_H: 16,
    CALIB_X0: 24,
    CALIB_PATCH_W: 96,

    HEADER_Y: 64,
    HEADER_H: 32,
    HEADER_CELL: 8,
    HEADER_COLS: 54,
    HEADER_ROWS: 4,

    VISUAL_Y: 96,
    VISUAL_H: 128,
    AVATAR_X: 0,
    AVATAR_W: 128,
    PILL_X: 144,
    PILL_W: 288,

    BOTTOM_Y: 1264,
    BOTTOM_H: 16,

    DATA_CELL: 4,
    DATA_COLS: 108, // 432 / 4
    PAM_LEVELS: [16, 94, 172, 244],

    RS_N: 255,
    RS_NSYM: 48,
    RS_K: 207, // 255 - 48, corrects up to 24 arbitrary corrupted bytes/block

    INTERLEAVE_STRIDE: 7919, // Prime, coprime with both 28080 and 31536
    INTERLEAVE_OFFSET: 137
  });

  function getDataGeometry(hasVisualBand) {
    const dataY = hasVisualBand ? (LAYOUT.VISUAL_Y + LAYOUT.VISUAL_H) : LAYOUT.VISUAL_Y;
    const dataH = LAYOUT.BOTTOM_Y - dataY; // 1040 or 1168
    const rows = Math.floor(dataH / LAYOUT.DATA_CELL); // 260 or 292
    const cols = LAYOUT.DATA_COLS; // 108
    const numCells = cols * rows; // 28080 or 31536
    const rawBytes = Math.floor(numCells / 4); // 7020 or 7884
    const numBlocks = Math.floor(rawBytes / LAYOUT.RS_N); // 27 or 30
    const netCapacity = numBlocks * LAYOUT.RS_K; // 5589 or 6210 bytes compressed
    return { dataY, dataH, rows, cols, numCells, rawBytes, numBlocks, netCapacity };
  }

  /* ============================ CRC16 & CRC32 ============================ */
  function crc16Ccitt(bytes, start, end) {
    let crc = 0xFFFF;
    const s = start || 0;
    const e = end == null ? bytes.length : end;
    for (let i = s; i < e; i++) {
      crc ^= (bytes[i] << 8);
      for (let b = 0; b < 8; b++) {
        crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
      }
    }
    return crc;
  }

  const CRC32_TABLE = new Uint32Array(256);
  (function initCrc32() {
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      CRC32_TABLE[n] = c >>> 0;
    }
  })();

  function crc32Bytes(u8, start, end) {
    let c = 0xFFFFFFFF;
    const s = start || 0;
    const e = end == null ? u8.length : end;
    for (let i = s; i < e; i++) {
      c = CRC32_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ============================ GF(256) REED-SOLOMON ============================ */
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGalois() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function gfDiv(a, b) {
    if (b === 0) throw new Error('GF divide by zero');
    if (a === 0) return 0;
    return GF_EXP[(GF_LOG[a] + 255 - GF_LOG[b]) % 255];
  }

  function gfInv(a) {
    return GF_EXP[255 - GF_LOG[a]];
  }

  function gfPolyMulHigh(p, q) {
    const r = new Uint8Array(p.length + q.length - 1);
    for (let j = 0; j < q.length; j++) {
      const qj = q[j];
      if (!qj) continue;
      for (let i = 0; i < p.length; i++) {
        if (p[i]) r[i + j] ^= gfMul(p[i], qj);
      }
    }
    return r;
  }

  function gfPolyEvalHigh(p, x) {
    let y = p[0];
    for (let i = 1; i < p.length; i++) {
      y = gfMul(y, x) ^ p[i];
    }
    return y;
  }

  function gfPolyEvalLow(p, x) {
    let y = 0;
    for (let i = p.length - 1; i >= 0; i--) {
      y = gfMul(y, x) ^ p[i];
    }
    return y;
  }

  const RS_GEN = (function buildRsGen(nsym) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < nsym; i++) {
      g = gfPolyMulHigh(g, new Uint8Array([1, GF_EXP[i]]));
    }
    return g;
  })(LAYOUT.RS_NSYM);

  function rsEncodeBlock(data) {
    const nsym = LAYOUT.RS_NSYM;
    const out = new Uint8Array(data.length + nsym);
    out.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = out[i];
      if (coef !== 0) {
        for (let j = 1; j < RS_GEN.length; j++) {
          out[i + j] ^= gfMul(RS_GEN[j], coef);
        }
      }
    }
    out.set(data, 0);
    return out;
  }

  function rsCalcSyndromes(msg, nsym) {
    const synd = new Uint8Array(nsym);
    let maxS = 0;
    for (let i = 0; i < nsym; i++) {
      const s = gfPolyEvalHigh(msg, GF_EXP[i]);
      synd[i] = s;
      if (s > maxS) maxS = s;
    }
    return { synd, hasError: maxS !== 0 };
  }

  function rsDecodeBlock(codeword) {
    const nsym = LAYOUT.RS_NSYM;
    const msg = new Uint8Array(codeword);
    const n = msg.length;
    const { synd, hasError } = rsCalcSyndromes(msg, nsym);
    if (!hasError) {
      return { data: msg.subarray(0, n - nsym), corrected: 0 };
    }

    // Berlekamp-Massey (lowest-degree-first: [1, L_1, L_2, ...])
    let errLoc = [1];
    let oldLoc = [1];
    for (let i = 0; i < nsym; i++) {
      let delta = synd[i];
      for (let j = 1; j < errLoc.length; j++) {
        delta ^= gfMul(errLoc[j], synd[i - j]);
      }
      oldLoc.unshift(0);
      if (delta !== 0) {
        if (oldLoc.length > errLoc.length) {
          const newLoc = oldLoc.map((c) => gfMul(c, delta));
          const invD = gfInv(delta);
          oldLoc = errLoc.map((c) => gfMul(c, invD));
          errLoc = newLoc;
        }
        while (errLoc.length < oldLoc.length) errLoc.push(0);
        for (let j = 0; j < oldLoc.length; j++) {
          errLoc[j] ^= gfMul(oldLoc[j], delta);
        }
      }
    }
    while (errLoc.length > 1 && errLoc[errLoc.length - 1] === 0) {
      errLoc.pop();
    }
    const errs = errLoc.length - 1;
    if (errs === 0 || errs * 2 > nsym) return null;

    // Chien search
    const errPos = [];
    const xList = [];
    for (let p = 0; p < n; p++) {
      const power = n - 1 - p;
      const xInv = GF_EXP[(255 - power) % 255];
      if (gfPolyEvalLow(errLoc, xInv) === 0) {
        errPos.push(p);
        xList.push(GF_EXP[power % 255]);
      }
    }
    if (errPos.length !== errs) return null;

    // Error evaluator Omega(x) = (S(x) * Lambda(x)) mod x^nsym
    const omega = new Uint8Array(nsym);
    for (let i = 0; i < nsym; i++) {
      let s = 0;
      const lim = Math.min(errLoc.length, i + 1);
      for (let j = 0; j < lim; j++) {
        s ^= gfMul(errLoc[j], synd[i - j]);
      }
      omega[i] = s;
    }

    // Formal derivative Lambda'(x) in GF(2^m)
    const lamPrime = [];
    for (let i = 1; i < errLoc.length; i++) {
      lamPrime.push((i & 1) ? errLoc[i] : 0);
    }

    // Forney algorithm (fcr = 0)
    for (let idx = 0; idx < errs; idx++) {
      const Xi = xList[idx];
      const XiInv = gfInv(Xi);
      const num = gfMul(Xi, gfPolyEvalLow(omega, XiInv));
      const den = gfPolyEvalLow(lamPrime, XiInv);
      if (den === 0) return null;
      msg[errPos[idx]] ^= gfDiv(num, den);
    }

    if (rsCalcSyndromes(msg, nsym).hasError) return null;
    return { data: msg.subarray(0, n - nsym), corrected: errs };
  }

  /* ============================ COMPRESSION (DEFLATE-RAW) ============================ */
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  async function runStream(u8, stream) {
    const writer = stream.writable.getWriter();
    const writePromise = writer.write(u8).then(() => writer.close());
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await writePromise;
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].byteLength;
    }
    return out;
  }

  async function deflateRaw(u8) {
    if (typeof CompressionStream === 'undefined') {
      throw new Error('CompressionStream is not supported in this browser');
    }
    return runStream(u8, new CompressionStream('deflate-raw'));
  }

  async function inflateRaw(u8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('DecompressionStream is not supported in this browser');
    }
    return runStream(u8, new DecompressionStream('deflate-raw'));
  }

  /* ============================ PNG CHUNK ENGINE ============================ */
  const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

  function isPngBytes(u8) {
    if (!u8 || u8.length < 33) return false;
    for (let i = 0; i < 8; i++) {
      if (u8[i] !== PNG_SIG[i]) return false;
    }
    return true;
  }

  function makePngChunk(typeStr, dataBytes) {
    const len = dataBytes.length;
    const chunk = new Uint8Array(12 + len);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(0, len, false);
    for (let i = 0; i < 4; i++) {
      chunk[4 + i] = typeStr.charCodeAt(i) & 0xFF;
    }
    chunk.set(dataBytes, 8);
    const crc = crc32Bytes(chunk, 4, 8 + len);
    dv.setUint32(8 + len, crc, false);
    return chunk;
  }

  function injectPngChunks(pngU8, chunksToInsert) {
    if (!isPngBytes(pngU8)) throw new Error('Invalid PNG buffer');
    const dv = new DataView(pngU8.buffer, pngU8.byteOffset, pngU8.byteLength);
    let pos = 8;
    let iendPos = -1;
    while (pos + 12 <= pngU8.length) {
      const len = dv.getUint32(pos, false);
      const type = String.fromCharCode(
        pngU8[pos + 4], pngU8[pos + 5], pngU8[pos + 6], pngU8[pos + 7]
      );
      if (type === 'IEND') {
        iendPos = pos;
        break;
      }
      pos += 12 + len;
    }
    if (iendPos < 0) throw new Error('PNG missing IEND chunk');

    const built = chunksToInsert.map((c) => makePngChunk(c.type, c.data));
    let extraLen = 0;
    for (let i = 0; i < built.length; i++) extraLen += built[i].length;

    const out = new Uint8Array(pngU8.length + extraLen);
    out.set(pngU8.subarray(0, iendPos), 0);
    let cursor = iendPos;
    for (let i = 0; i < built.length; i++) {
      out.set(built[i], cursor);
      cursor += built[i].length;
    }
    out.set(pngU8.subarray(iendPos), cursor);
    return out;
  }

  function extractPngChunk(pngU8, targetType) {
    if (!isPngBytes(pngU8)) return null;
    const dv = new DataView(pngU8.buffer, pngU8.byteOffset, pngU8.byteLength);
    let pos = 8;
    while (pos + 12 <= pngU8.length) {
      const len = dv.getUint32(pos, false);
      if (pos + 12 + len > pngU8.length) break;
      const type = String.fromCharCode(
        pngU8[pos + 4], pngU8[pos + 5], pngU8[pos + 6], pngU8[pos + 7]
      );
      if (type === targetType) {
        const storedCrc = dv.getUint32(pos + 8 + len, false);
        const calcCrc = crc32Bytes(pngU8, pos + 4, pos + 8 + len);
        if (storedCrc !== calcCrc) return null;
        return pngU8.slice(pos + 8, pos + 8 + len);
      }
      if (type === 'IEND') break;
      pos += 12 + len;
    }
    return null;
  }

  function u8ToBase64(u8) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    }
    return btoa(bin);
  }

  /* ============================ PAYLOAD ALLOWLIST & BUILDER ============================ */
  function cleanString(v) {
    return typeof v === 'string' ? v : '';
  }

  function resolveLockedModelExport(persona) {
    if (!persona || typeof persona !== 'object') return null;

    // Strictly export ONLY locked model name + reasoning (NEVER API keys, URLs, or custom endpoints)
    if (persona.customModelEnabled) {
      if (persona.selfHostEnabled) {
        const m = cleanString(persona.selfHostManualModel || persona.selfHostModel).trim();
        if (m) {
          return {
            name: m,
            reasoning: cleanString(persona.selfHostReasoning || '')
          };
        }
      }
      if (persona.customApiEnabled) {
        const m = cleanString(persona.customApiModel).trim();
        if (m) {
          return {
            name: m,
            reasoning: cleanString(persona.customApiReasoning || '')
          };
        }
      }
    }

    const globalLocked = cleanString(persona.linkedModel).trim();
    if (globalLocked) {
      return {
        name: globalLocked,
        reasoning: cleanString(persona.linkedReasoning || '')
      };
    }

    // Unlocked persona: omit model completely
    return null;
  }

  function sanitizeVoiceForExport(voicePreset, sampleRefs) {
    if (!voicePreset || typeof voicePreset !== 'object') return null;
    const core = APP.core;
    const norm = core && typeof core.normalizeVoicePreset === 'function'
      ? core.normalizeVoicePreset(voicePreset, voicePreset)
      : voicePreset;

    const effTts = core && typeof core.inferPresetTtsId === 'function'
      ? core.inferPresetTtsId(norm, norm.ttsId || '')
      : cleanString(norm.ttsId || '');

    const settings = {
      ttsId: effTts,
      voice: cleanString(norm.voice || 'Puck'),
      speed: typeof norm.speed === 'number' ? norm.speed : 1.0,
      pitch: typeof norm.pitch === 'number' ? norm.pitch : 1.0,
      serverSpeed: typeof norm.serverSpeed === 'number' ? norm.serverSpeed : 1.0,
      voiceId: cleanString(norm.voiceId || ''),
      sampleTranscript: cleanString(norm.sampleTranscript || ''),
      temperature: norm.temperature,
      topP: norm.topP,
      topK: norm.topK,
      seed: norm.seed !== undefined ? norm.seed : null,
      morphId: cleanString(norm.morphId || 'off'),
      dspFilter: Boolean(norm.dspFilter),
      dspWeight: norm.dspWeight,
      dspPresence: norm.dspPresence,
      dspSpace: norm.dspSpace,
      dspComms: Boolean(norm.dspComms),
      dspPreset: cleanString(norm.dspPreset || ''),
      tagPackEnabled: norm.tagPackEnabled !== false,
      tagPack: norm.tagPack || null
    };

    const cleanRefs = Array.isArray(sampleRefs)
      ? sampleRefs
          .filter((r) => r && typeof r.sha256 === 'string' && r.sha256.trim())
          .slice(0, 3)
          .map((r) => ({
            name: cleanString(r.name || 'voice_sample.mp3').slice(0, 80),
            size: Math.max(0, Number(r.size) || 0),
            mime: cleanString(r.mime || 'audio/mpeg'),
            sha256: cleanString(r.sha256).trim().toLowerCase()
          }))
      : [];

    const voiceObj = {
      id: cleanString(norm.id).trim() || null,
      name: cleanString(norm.name).trim() || 'Voice',
      ttsId: effTts || null,
      settings
    };

    if (cleanRefs.length > 0) {
      voiceObj.sampleRefs = cleanRefs;
    }
    return voiceObj;
  }

  async function buildCardPayload(persona, opts) {
    const o = opts || {};
    const p = persona || {};
    const core = APP.core;
    const loreMod = APP.lore;

    const cardMeta = (p.cardMeta && typeof p.cardMeta === 'object') ? Object.assign({}, p.cardMeta) : {};
    const uiName = cleanString(p.name).trim() || 'Character';
    const charName = cleanString(cardMeta.charName || uiName).trim() || uiName;
    cardMeta.charName = charName;

    const personaExport = {
      id: cleanString(p.id).trim() || null,
      name: uiName,
      charName,
      nickname: cleanString(p.nickname || ''),
      mode: cleanString(p.mode || 'roleplay'),
      instructions: cleanString(p.instructions || ''),
      lore: cleanString(p.lore || ''),
      scenario: cleanString(p.scenario || ''),
      mesExample: cleanString(p.mesExample || ''),
      firstMes: cleanString(p.firstMes || ''),
      alternateGreetings: Array.isArray(p.alternateGreetings) ? p.alternateGreetings.map(cleanString) : [],
      postHistoryInstructions: cleanString(p.postHistoryInstructions || ''),
      lockedModel: resolveLockedModelExport(p),
      aiHistoryAccess: cleanString(p.aiHistoryAccess || 'read_write'),
      ttsSpeechMode: cleanString(p.ttsSpeechMode || 'all'),
      loreToolEnabled: Boolean(p.loreToolEnabled),
      loreShadowPrefetch: Boolean(p.loreShadowPrefetch),
      userNameOverride: cleanString(p.userNameOverride || ''),
      userBioOverride: cleanString(p.userBioOverride || ''),
      cardMeta
    };

    // Canonical single-layer lore (rawSource + bookMeta only; nodes compile deterministically)
    let loreExport = null;
    const loreTree = o.loreTree || null;
    let rawSource = cleanString(loreTree && loreTree.rawSource);
    if (!rawSource.trim() && loreTree && Array.isArray(loreTree.nodes) && loreTree.nodes.length > 0 && loreMod && typeof loreMod.serializeNodesToSource === 'function') {
      rawSource = loreMod.serializeNodesToSource(loreTree.nodes);
    }
    const hasLoreData = Boolean(rawSource.trim() || (loreTree && loreTree.bookMeta) || p.loreEnabled !== undefined);
    if (hasLoreData) {
      loreExport = {
        enabled: p.loreEnabled !== undefined ? Boolean(p.loreEnabled) : true,
        tokenBudget: typeof p.loreTokenBudget === 'number' ? p.loreTokenBudget : null,
        stickyTurns: typeof p.loreStickyTurns === 'number' ? p.loreStickyTurns : null,
        rawSource,
        bookMeta: (loreTree && loreTree.bookMeta) ? loreTree.bookMeta : null
      };
    }

    // Resolve voice preset + compute SHA-256 sampleRefs without embedding MP3 bytes
    let voicePreset = o.voicePreset || null;
    if (!voicePreset && p.linkedVoice && core && typeof core.findVoicePresetEntry === 'function') {
      const entry = core.findVoicePresetEntry(p.linkedVoice);
      if (entry && entry.preset) {
        voicePreset = Object.assign({}, entry.preset, {
          name: cleanString(entry.preset.name).trim() || entry.key
        });
      }
    }

    let sampleRefs = Array.isArray(o.sampleRefs) ? o.sampleRefs : null;
    if (!sampleRefs && voicePreset && Array.isArray(voicePreset.samples) && voicePreset.samples.length > 0 && core && typeof core.computeVoiceSampleRefs === 'function') {
      sampleRefs = await core.computeVoiceSampleRefs(voicePreset.samples);
    }

    const voiceExport = sanitizeVoiceForExport(voicePreset, sampleRefs);

    const visualsMeta = {
      hasAvatarSlot: Boolean(o.hasAvatarSlot),
      hasPillSlot: Boolean(o.hasPillSlot)
    };

    return {
      v: FORMAT_VERSION,
      persona: personaExport,
      lore: loreExport,
      voice: voiceExport,
      visuals: visualsMeta
    };
  }

  /* ============================ LORE OPTICAL TRIMMING ============================ */
  function splitLoreBlocks(rawSource) {
    if (!rawSource || !rawSource.trim()) return [];
    const fenceRe = /^:{3,}\s*([^\n]*)\n([\s\S]*?)^:{3,}\s*$/gm;
    const blocks = [];
    let match;
    while ((match = fenceRe.exec(rawSource)) !== null) {
      const header = match[1] || '';
      const full = match[0];
      const isConstant = /\b(?:const|constant)\b/i.test(header);
      blocks.push({ full, isConstant, index: blocks.length });
    }
    if (blocks.length > 0) return blocks;
    return rawSource
      .split(/\n{2,}/)
      .map((chunk, idx) => ({ full: chunk.trim(), isConstant: false, index: idx }))
      .filter((b) => b.full.length > 0);
  }

  async function compressPayloadJson(payload) {
    const jsonBytes = textEncoder.encode(JSON.stringify(payload));
    const compressed = await deflateRaw(jsonBytes);
    return { rawBytes: jsonBytes.length, compressed };
  }

  async function fitPayloadToOptical(fullPayload, hasVisualBand) {
    const geom = getDataGeometry(hasVisualBand);
    const fullComp = await compressPayloadJson(fullPayload);
    const totalBlocks = (fullPayload.lore && fullPayload.lore.rawSource)
      ? splitLoreBlocks(fullPayload.lore.rawSource).length
      : 0;

    if (fullComp.compressed.length <= geom.netCapacity) {
      return {
        opticalPayload: fullPayload,
        compressed: fullComp.compressed,
        rawBytes: fullComp.rawBytes,
        compressedBytes: fullComp.compressed.length,
        capacityBytes: geom.netCapacity,
        fillPercent: Math.min(100, Math.round((fullComp.compressed.length / geom.netCapacity) * 100)),
        loreTruncated: false,
        opticalOverflow: false,
        totalLoreBlocks: totalBlocks,
        keptLoreBlocks: totalBlocks
      };
    }

    if (fullPayload.lore && fullPayload.lore.rawSource && totalBlocks > 0) {
      const blocks = splitLoreBlocks(fullPayload.lore.rawSource);
      const ordered = blocks.slice().sort((a, b) => {
        if (a.isConstant !== b.isConstant) return a.isConstant ? -1 : 1;
        return a.index - b.index;
      });

      const makeTrimmed = (count) => {
        const chosen = ordered.slice(0, count).sort((a, b) => a.index - b.index);
        return Object.assign({}, fullPayload, {
          lore: Object.assign({}, fullPayload.lore, {
            rawSource: chosen.map((b) => b.full).join('\n\n')
          })
        });
      };

      const zeroCandidate = makeTrimmed(0);
      const zeroComp = await compressPayloadJson(zeroCandidate);
      if (zeroComp.compressed.length <= geom.netCapacity) {
        let lo = 0;
        let hi = ordered.length - 1;
        let bestCount = 0;
        let bestPayload = zeroCandidate;
        let bestComp = zeroComp;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const cand = makeTrimmed(mid);
          const comp = await compressPayloadJson(cand);
          if (comp.compressed.length <= geom.netCapacity) {
            bestCount = mid;
            bestPayload = cand;
            bestComp = comp;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        return {
          opticalPayload: bestPayload,
          compressed: bestComp.compressed,
          rawBytes: fullComp.rawBytes,
          compressedBytes: bestComp.compressed.length,
          capacityBytes: geom.netCapacity,
          fillPercent: Math.min(100, Math.round((bestComp.compressed.length / geom.netCapacity) * 100)),
          loreTruncated: true,
          opticalOverflow: false,
          totalLoreBlocks: totalBlocks,
          keptLoreBlocks: bestCount
        };
      }
    }

    return {
      opticalPayload: null,
      compressed: null,
      rawBytes: fullComp.rawBytes,
      compressedBytes: fullComp.compressed.length,
      capacityBytes: geom.netCapacity,
      fillPercent: Math.round((fullComp.compressed.length / geom.netCapacity) * 100),
      loreTruncated: true,
      opticalOverflow: true,
      totalLoreBlocks: totalBlocks,
      keptLoreBlocks: 0
    };
  }

  async function measureOpticalBudget(fullPayload, hasVisualBand) {
    const visualBand = hasVisualBand !== undefined
      ? Boolean(hasVisualBand)
      : Boolean(fullPayload && fullPayload.visuals && (fullPayload.visuals.hasAvatarSlot || fullPayload.visuals.hasPillSlot));
    const res = await fitPayloadToOptical(fullPayload, visualBand);
    return {
      rawBytes: res.rawBytes,
      compressedBytes: res.compressedBytes,
      capacityBytes: res.capacityBytes,
      fillPercent: res.fillPercent,
      loreTruncated: res.loreTruncated,
      opticalOverflow: res.opticalOverflow,
      totalLoreBlocks: res.totalLoreBlocks,
      keptLoreBlocks: res.keptLoreBlocks
    };
  }

  /* ============================ SILLYTAVERN CCV3 BUILDER ============================ */
  function buildCcv3Json(payload, sourcePersona, loreTree) {
    const loreMod = APP.lore;
    const nowSec = Math.floor(Date.now() / 1000);
    if (sourcePersona && loreMod && typeof loreMod.exportPersonaAsV2Json === 'function') {
      const v2 = loreMod.exportPersonaAsV2Json(sourcePersona, loreTree || null);
      if (v2 && v2.data) {
        const data = Object.assign({}, v2.data, {
          creation_date: nowSec,
          modification_date: nowSec
        });
        data.extensions = Object.assign({}, data.extensions || {}, {
          bossbucket_passport: {
            v: FORMAT_VERSION,
            persona_id: (payload && payload.persona && payload.persona.id) || null
          }
        });
        return {
          spec: 'chara_card_v3',
          spec_version: '3.0',
          data
        };
      }
    }

    const p = (payload && payload.persona) || {};
    const charName = cleanString(p.charName || p.name || 'Character');
    return {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: charName,
        nickname: cleanString(p.nickname || ''),
        description: cleanString(p.instructions || ''),
        personality: '',
        scenario: cleanString(p.scenario || ''),
        first_mes: cleanString(p.firstMes || ''),
        mes_example: cleanString(p.mesExample || ''),
        creator_notes: (p.cardMeta && cleanString(p.cardMeta.creatorNotes)) || 'Exported via BOSSBUCKET Optical Passport v1',
        system_prompt: '',
        post_history_instructions: cleanString(p.postHistoryInstructions || ''),
        alternate_greetings: Array.isArray(p.alternateGreetings) ? p.alternateGreetings : [],
        tags: (p.cardMeta && Array.isArray(p.cardMeta.tags)) ? p.cardMeta.tags : [],
        creator: (p.cardMeta && cleanString(p.cardMeta.creator)) || '',
        character_version: (p.cardMeta && cleanString(p.cardMeta.characterVersion)) || '1.0',
        creation_date: nowSec,
        modification_date: nowSec,
        extensions: {
          bossbucket_passport: {
            v: FORMAT_VERSION,
            persona_id: p.id || null
          }
        }
      }
    };
  }

  /* ============================ IMAGE & CANVAS HELPERS ============================ */
  function loadImageFromBlob(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err || new Error('Failed to decode image'));
      };
      img.src = url;
    });
  }

  function loadImageFromDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function drawCoverFit(ctx, img, dx, dy, dw, dh) {
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) return;
    const srcRatio = sw / sh;
    const dstRatio = dw / dh;
    let sx = 0, sy = 0, cw = sw, ch = sh;
    if (srcRatio > dstRatio) {
      cw = sh * dstRatio;
      sx = (sw - cw) * 0.5;
    } else {
      ch = sw / dstRatio;
      sy = (sh - ch) * 0.5;
    }
    ctx.drawImage(img, sx, sy, cw, ch, dx, dy, dw, dh);
  }

  function drawFiducial(ctx, x, y) {
    ctx.fillStyle = '#F4F4F4';
    ctx.fillRect(x, y, 16, 16);
    ctx.fillStyle = '#0A0A0A';
    ctx.fillRect(x + 2, y + 2, 12, 12);
    ctx.fillStyle = '#F4F4F4';
    ctx.fillRect(x + 5, y + 5, 6, 6);
  }

  function drawCalibrationStrip(ctx, y, h) {
    ctx.fillStyle = '#07080A';
    ctx.fillRect(LAYOUT.CALIB_X0 - 8, y, LAYOUT.CALIB_PATCH_W * 4 + 16, h);
    for (let i = 0; i < 4; i++) {
      const lv = LAYOUT.PAM_LEVELS[i];
      ctx.fillStyle = `rgb(${lv},${lv},${lv})`;
      ctx.fillRect(LAYOUT.CALIB_X0 + i * LAYOUT.CALIB_PATCH_W, y, LAYOUT.CALIB_PATCH_W, h);
    }
  }

  function buildHeaderBytes(flags, payloadLen, payloadCrc) {
    const raw = new Uint8Array(9);
    raw[0] = HEADER_MAGIC_0;
    raw[1] = HEADER_MAGIC_1;
    raw[2] = flags & 0xFF;
    raw[3] = (payloadLen >>> 8) & 0xFF;
    raw[4] = payloadLen & 0xFF;
    raw[5] = (payloadCrc >>> 8) & 0xFF;
    raw[6] = payloadCrc & 0xFF;
    const hCrc = crc16Ccitt(raw, 0, 7);
    raw[7] = (hCrc >>> 8) & 0xFF;
    raw[8] = hCrc & 0xFF;

    const rep = new Uint8Array(27);
    rep.set(raw, 0);
    rep.set(raw, 9);
    rep.set(raw, 18);
    return rep;
  }

  function drawHeaderBand(ctx, headerRep27) {
    const cell = LAYOUT.HEADER_CELL;
    const cols = LAYOUT.HEADER_COLS;
    const y0 = LAYOUT.HEADER_Y;
    for (let bitIdx = 0; bitIdx < 216; bitIdx++) {
      const byteVal = headerRep27[bitIdx >> 3];
      const bit = (byteVal >>> (7 - (bitIdx & 7))) & 1;
      const r = Math.floor(bitIdx / cols);
      const c = bitIdx % cols;
      const lv = bit ? LAYOUT.PAM_LEVELS[3] : LAYOUT.PAM_LEVELS[0];
      ctx.fillStyle = `rgb(${lv},${lv},${lv})`;
      ctx.fillRect(c * cell, y0 + r * cell, cell, cell);
    }
  }

  function encodeRsBlocksToMatrix(ctx, compressedBytes, hasVisualBand) {
    const geom = getDataGeometry(hasVisualBand);
    const totalRawBytes = new Uint8Array(geom.rawBytes);

    if (compressedBytes && compressedBytes.length > 0) {
      let srcOff = 0;
      let dstOff = 0;
      const totalBlocks = Math.ceil(compressedBytes.length / LAYOUT.RS_K);
      for (let b = 0; b < totalBlocks; b++) {
        const blockData = new Uint8Array(LAYOUT.RS_K);
        const sliceLen = Math.min(LAYOUT.RS_K, compressedBytes.length - srcOff);
        blockData.set(compressedBytes.subarray(srcOff, srcOff + sliceLen), 0);
        const encoded = rsEncodeBlock(blockData);
        totalRawBytes.set(encoded, dstOff);
        srcOff += sliceLen;
        dstOff += LAYOUT.RS_N;
      }
      for (let i = dstOff; i < totalRawBytes.length; i++) {
        totalRawBytes[i] = ((i * 73 + 41) ^ (i >>> 3)) & 0xFF;
      }
    } else {
      for (let i = 0; i < totalRawBytes.length; i++) {
        totalRawBytes[i] = ((i * 37 + 19) ^ 0xA5) & 0xFF;
      }
    }

    const imgData = ctx.createImageData(LAYOUT.SPINE_W, geom.dataH);
    const buf = imgData.data;
    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const numCells = geom.numCells;
    const cols = geom.cols;
    const cell = LAYOUT.DATA_CELL;
    const rowStridePx = LAYOUT.SPINE_W * 4;

    let symIdx = 0;
    for (let bi = 0; bi < totalRawBytes.length; bi++) {
      const byteVal = totalRawBytes[bi];
      for (let s = 3; s >= 0; s--) {
        const sym = (byteVal >>> (s * 2)) & 3;
        const lv = LAYOUT.PAM_LEVELS[sym];
        const cellIdx = (symIdx * stride + offset) % numCells;
        const r = Math.floor(cellIdx / cols);
        const c = cellIdx % cols;
        const px0 = c * cell;
        const py0 = r * cell;
        for (let dy = 0; dy < cell; dy++) {
          let p = (py0 + dy) * rowStridePx + px0 * 4;
          for (let dx = 0; dx < cell; dx++) {
            buf[p] = lv;
            buf[p + 1] = lv;
            buf[p + 2] = lv;
            buf[p + 3] = 255;
            p += 4;
          }
        }
        symIdx++;
      }
    }

    ctx.putImageData(imgData, 0, geom.dataY);
  }

  function drawDefaultCover(ctx, charName) {
    const x = LAYOUT.COVER_X;
    const w = LAYOUT.COVER_W;
    const h = LAYOUT.HEIGHT;
    const grad = ctx.createLinearGradient(x, 0, x + w, h);
    grad.addColorStop(0, '#141720');
    grad.addColorStop(0.5, '#0B0D12');
    grad.addColorStop(1, '#191324');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, w, h);

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.font = '700 280px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initial = (charName || '?').trim().slice(0, 1).toUpperCase() || '?';
    ctx.fillText(initial, x + w * 0.5, h * 0.48);

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 36px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.fillText((charName || 'Character').slice(0, 28), x + w * 0.5, h * 0.65);
    ctx.restore();
  }

  async function renderPassportToCanvas(canvas, fullPayload, opts) {
    const o = opts || {};
    canvas.width = LAYOUT.WIDTH;
    canvas.height = LAYOUT.HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;

    const hasAvatarSlot = Boolean(o.avatarImg && o.hasAvatarSlot !== false);
    const hasPillSlot = Boolean(o.pillImg && o.hasPillSlot !== false);
    const hasVisualBand = hasAvatarSlot || hasPillSlot;

    const payload = Object.assign({}, fullPayload, {
      visuals: { hasAvatarSlot, hasPillSlot }
    });

    const budget = await fitPayloadToOptical(payload, hasVisualBand);

    // 1. Base background
    ctx.fillStyle = '#07080A';
    ctx.fillRect(0, 0, LAYOUT.WIDTH, LAYOUT.HEIGHT);

    // 2. Right Cover (848x1280)
    const coverImg = o.coverImg || o.avatarImg || null;
    if (coverImg) {
      drawCoverFit(ctx, coverImg, LAYOUT.COVER_X, 0, LAYOUT.COVER_W, LAYOUT.HEIGHT);
    } else {
      drawDefaultCover(ctx, payload.persona && (payload.persona.charName || payload.persona.name));
    }

    // 3. Top Branding + Fiducials + Top Calibration Strip (y=0..63)
    ctx.fillStyle = '#07080A';
    ctx.fillRect(0, LAYOUT.BRAND_Y, LAYOUT.SPINE_W, LAYOUT.BRAND_H);
    drawFiducial(ctx, 0, 0);
    drawFiducial(ctx, LAYOUT.SPINE_W - 16, 0);

    ctx.save();
    ctx.fillStyle = '#F2F4F8';
    ctx.font = '800 22px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BOSSBUCKET', LAYOUT.SPINE_W * 0.5, 16);

    ctx.fillStyle = 'rgba(255,255,255,0.48)';
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const subLabel = budget.opticalOverflow
      ? 'PNG FULL · OVERFLOW'
      : `OPTICAL v1 · ${budget.fillPercent}%`;
    ctx.fillText(subLabel, LAYOUT.SPINE_W * 0.5, 32);
    ctx.restore();

    drawCalibrationStrip(ctx, LAYOUT.TOP_CALIB_Y, LAYOUT.TOP_CALIB_H);

    // 4. Control Header (y=64..95)
    let flags = 0;
    if (hasAvatarSlot) flags |= FLAG_HAS_AVATAR;
    if (hasPillSlot) flags |= FLAG_HAS_PILL;
    if (budget.loreTruncated) flags |= FLAG_LORE_TRUNCATED;
    if (payload.voice && Array.isArray(payload.voice.sampleRefs) && payload.voice.sampleRefs.length > 0) {
      flags |= FLAG_HAS_SAMPLE_REF;
    }

    const optLen = budget.compressed ? budget.compressed.length : 0;
    const optCrc = budget.compressed ? crc16Ccitt(budget.compressed) : 0;
    const headerRep27 = buildHeaderBytes(flags, optLen, optCrc);
    drawHeaderBand(ctx, headerRep27);

    // 5. Optional Native Visual Band (y=96..223)
    if (hasVisualBand) {
      ctx.fillStyle = '#07080A';
      ctx.fillRect(0, LAYOUT.VISUAL_Y, LAYOUT.SPINE_W, LAYOUT.VISUAL_H);
      if (hasAvatarSlot && o.avatarImg) {
        drawCoverFit(ctx, o.avatarImg, LAYOUT.AVATAR_X, LAYOUT.VISUAL_Y, LAYOUT.AVATAR_W, LAYOUT.VISUAL_H);
      } else {
        ctx.fillStyle = '#101218';
        ctx.fillRect(LAYOUT.AVATAR_X, LAYOUT.VISUAL_Y, LAYOUT.AVATAR_W, LAYOUT.VISUAL_H);
      }
      if (hasPillSlot && o.pillImg) {
        drawCoverFit(ctx, o.pillImg, LAYOUT.PILL_X, LAYOUT.VISUAL_Y, LAYOUT.PILL_W, LAYOUT.VISUAL_H);
      } else {
        ctx.fillStyle = '#101218';
        ctx.fillRect(LAYOUT.PILL_X, LAYOUT.VISUAL_Y, LAYOUT.PILL_W, LAYOUT.VISUAL_H);
      }
    }

    // 6. Optical PAM-4 RS(255,207) Data Matrix
    encodeRsBlocksToMatrix(ctx, budget.compressed, hasVisualBand);

    // 7. Bottom Anchor + Redundant Calibration Strip (y=1264..1279)
    ctx.fillStyle = '#07080A';
    ctx.fillRect(0, LAYOUT.BOTTOM_Y, LAYOUT.SPINE_W, LAYOUT.BOTTOM_H);
    drawFiducial(ctx, 0, LAYOUT.BOTTOM_Y);
    drawFiducial(ctx, LAYOUT.SPINE_W - 16, LAYOUT.BOTTOM_Y);
    drawCalibrationStrip(ctx, LAYOUT.BOTTOM_Y, LAYOUT.BOTTOM_H);

    return { payload, budget };
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('canvas.toBlob failed'));
      }, type || 'image/png', quality);
    });
  }

  async function encodePassportPng(fullPayload, opts) {
    const o = opts || {};
    const canvas = o.canvas || document.createElement('canvas');
    const { payload, budget } = await renderPassportToCanvas(canvas, fullPayload, o);

    const rawPngBlob = await canvasToBlob(canvas, 'image/png');
    const rawPngU8 = new Uint8Array(await rawPngBlob.arrayBuffer());

    // 1) Lossless `bbCk` chunk (unlimited lore size, full settings)
    const fullCompressed = await deflateRaw(textEncoder.encode(JSON.stringify(payload)));
    const chunks = [{ type: 'bbCk', data: fullCompressed }];

    // 2) SillyTavern V3 compatibility `tEXt` (`ccv3`) chunk
    if (o.includeCcv3 !== false) {
      const ccv3Obj = o.ccv3Json || buildCcv3Json(payload, o.sourcePersona || null, o.loreTree || null);
      const b64 = u8ToBase64(textEncoder.encode(JSON.stringify(ccv3Obj)));
      const textBytes = textEncoder.encode('ccv3\0' + b64);
      chunks.push({ type: 'tEXt', data: textBytes });
    }

    const finalPngU8 = injectPngChunks(rawPngU8, chunks);
    const finalBlob = new Blob([finalPngU8], { type: 'image/png' });

    return { blob: finalBlob, budget, payload, canvas };
  }

  /* ============================ OPTICAL & DUAL-CARRIER DECODER ============================ */
  function sampleLumaAt(data, w, h, xf, yf) {
    const x = Math.max(0, Math.min(w - 1, Math.floor(xf)));
    const y = Math.max(0, Math.min(h - 1, Math.floor(yf)));
    const p = (y * w + x) * 4;
    return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  function sampleCalibrationCentroids(data, w, h, sx, sy, calibY, calibH) {
    const centroids = [0, 0, 0, 0];
    const y0 = Math.floor((calibY + calibH * 0.25) * sy);
    const y1 = Math.max(y0 + 1, Math.floor((calibY + calibH * 0.75) * sy));
    for (let i = 0; i < 4; i++) {
      const x0 = Math.floor((LAYOUT.CALIB_X0 + i * LAYOUT.CALIB_PATCH_W + 16) * sx);
      const x1 = Math.max(x0 + 1, Math.floor((LAYOUT.CALIB_X0 + (i + 1) * LAYOUT.CALIB_PATCH_W - 16) * sx));
      let sum = 0;
      let cnt = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          sum += sampleLumaAt(data, w, h, x, y);
          cnt++;
        }
      }
      centroids[i] = cnt > 0 ? (sum / cnt) : LAYOUT.PAM_LEVELS[i];
    }
    return centroids;
  }

  function isValidMonotonicCentroids(c) {
    if (!c || c.length !== 4) return false;
    return (c[1] - c[0] > 18) && (c[2] - c[1] > 18) && (c[3] - c[2] > 18);
  }

  function decodeHeaderFromPixels(data, w, h, sx, sy, topCentroids) {
    const threshold = (topCentroids[0] + topCentroids[3]) * 0.5;
    const raw27 = new Uint8Array(27);
    const cell = LAYOUT.HEADER_CELL;
    const cols = LAYOUT.HEADER_COLS;
    const y0 = LAYOUT.HEADER_Y;

    for (let bitIdx = 0; bitIdx < 216; bitIdx++) {
      const r = Math.floor(bitIdx / cols);
      const c = bitIdx % cols;
      const cx0 = (c * cell + 2) * sx;
      const cx1 = (c * cell + 6) * sx;
      const cy0 = (y0 + r * cell + 2) * sy;
      const cy1 = (y0 + r * cell + 6) * sy;

      let luma = 0;
      luma += sampleLumaAt(data, w, h, cx0 + (cx1 - cx0) * 0.25, cy0 + (cy1 - cy0) * 0.25);
      luma += sampleLumaAt(data, w, h, cx0 + (cx1 - cx0) * 0.75, cy0 + (cy1 - cy0) * 0.25);
      luma += sampleLumaAt(data, w, h, cx0 + (cx1 - cx0) * 0.25, cy0 + (cy1 - cy0) * 0.75);
      luma += sampleLumaAt(data, w, h, cx0 + (cx1 - cx0) * 0.75, cy0 + (cy1 - cy0) * 0.75);
      const bit = (luma * 0.25) >= threshold ? 1 : 0;

      if (bit) {
        raw27[bitIdx >> 3] |= (1 << (7 - (bitIdx & 7)));
      }
    }

    const hdr = new Uint8Array(9);
    for (let i = 0; i < 9; i++) {
      const a = raw27[i];
      const b = raw27[i + 9];
      const c = raw27[i + 18];
      hdr[i] = (a & b) | (b & c) | (a & c);
    }

    if (hdr[0] !== HEADER_MAGIC_0 || hdr[1] !== HEADER_MAGIC_1) return null;
    const expectedCrc = (hdr[7] << 8) | hdr[8];
    if (crc16Ccitt(hdr, 0, 7) !== expectedCrc) return null;

    return {
      flags: hdr[2],
      payloadLen: (hdr[3] << 8) | hdr[4],
      payloadCrc: (hdr[5] << 8) | hdr[6]
    };
  }

  async function cropRegionToBlob(sourceCanvas, x, y, w, h, outW, outH, mime, quality) {
    const tmp = document.createElement('canvas');
    tmp.width = outW;
    tmp.height = outH;
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, outW, outH);
    return canvasToBlob(tmp, mime || 'image/jpeg', quality || 0.92);
  }

  async function extractVisualBlobs(canvas, hasAvatarSlot, hasPillSlot) {
    const sx = canvas.width / LAYOUT.WIDTH;
    const sy = canvas.height / LAYOUT.HEIGHT;

    const coverBlob = await cropRegionToBlob(
      canvas,
      LAYOUT.COVER_X * sx, 0, LAYOUT.COVER_W * sx, LAYOUT.HEIGHT * sy,
      LAYOUT.COVER_W, LAYOUT.HEIGHT,
      'image/jpeg', 0.92
    );

    let avatarBlob = null;
    if (hasAvatarSlot) {
      avatarBlob = await cropRegionToBlob(
        canvas,
        LAYOUT.AVATAR_X * sx, LAYOUT.VISUAL_Y * sy, LAYOUT.AVATAR_W * sx, LAYOUT.VISUAL_H * sy,
        256, 256,
        'image/jpeg', 0.92
      );
    } else {
      avatarBlob = coverBlob;
    }

    let pillBlob = null;
    if (hasPillSlot) {
      pillBlob = await cropRegionToBlob(
        canvas,
        LAYOUT.PILL_X * sx, LAYOUT.VISUAL_Y * sy, LAYOUT.PILL_W * sx, LAYOUT.VISUAL_H * sy,
        LAYOUT.PILL_W * 2, LAYOUT.VISUAL_H * 2,
        'image/jpeg', 0.92
      );
    }

    return { coverBlob, avatarBlob, pillBlob };
  }

  async function decodeOpticalFromCanvas(canvas) {
    const w = canvas.width;
    const h = canvas.height;
    if (w < 400 || h < 400) return null;
    const ratio = w / h;
    if (ratio < 0.92 || ratio > 1.08) return null;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const sx = w / LAYOUT.WIDTH;
    const sy = h / LAYOUT.HEIGHT;

    const topC = sampleCalibrationCentroids(data, w, h, sx, sy, LAYOUT.TOP_CALIB_Y, LAYOUT.TOP_CALIB_H);
    const botC = sampleCalibrationCentroids(data, w, h, sx, sy, LAYOUT.BOTTOM_Y, LAYOUT.BOTTOM_H);
    const useTop = isValidMonotonicCentroids(topC);
    const useBot = isValidMonotonicCentroids(botC);
    if (!useTop && !useBot) return null;
    const cTop = useTop ? topC : botC;
    const cBot = useBot ? botC : topC;

    const header = decodeHeaderFromPixels(data, w, h, sx, sy, cTop);
    if (!header || header.payloadLen === 0) return null;

    const hasAvatarSlot = Boolean(header.flags & FLAG_HAS_AVATAR);
    const hasPillSlot = Boolean(header.flags & FLAG_HAS_PILL);
    const hasVisualBand = hasAvatarSlot || hasPillSlot;
    const geom = getDataGeometry(hasVisualBand);

    if (header.payloadLen > geom.netCapacity) return null;

    const numUsedBlocks = Math.ceil(header.payloadLen / LAYOUT.RS_K);
    const neededRawBytes = numUsedBlocks * LAYOUT.RS_N;
    const rawBytes = new Uint8Array(neededRawBytes);

    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const numCells = geom.numCells;
    const cols = geom.cols;
    const cell = LAYOUT.DATA_CELL;
    const dataY = geom.dataY;

    let symIdx = 0;
    for (let bi = 0; bi < neededRawBytes; bi++) {
      let byteVal = 0;
      for (let s = 0; s < 4; s++) {
        const cellIdx = (symIdx * stride + offset) % numCells;
        const r = Math.floor(cellIdx / cols);
        const c = cellIdx % cols;

        const cx0 = (c * cell + 1.0) * sx;
        const cx1 = (c * cell + 3.0) * sx;
        const cy0 = (dataY + r * cell + 1.0) * sy;
        const cy1 = (dataY + r * cell + 3.0) * sy;

        const luma = (
          sampleLumaAt(data, w, h, cx0 + 0.25 * (cx1 - cx0), cy0 + 0.25 * (cy1 - cy0)) +
          sampleLumaAt(data, w, h, cx0 + 0.75 * (cx1 - cx0), cy0 + 0.25 * (cy1 - cy0)) +
          sampleLumaAt(data, w, h, cx0 + 0.25 * (cx1 - cx0), cy0 + 0.75 * (cy1 - cy0)) +
          sampleLumaAt(data, w, h, cx0 + 0.75 * (cx1 - cx0), cy0 + 0.75 * (cy1 - cy0))
        ) * 0.25;

        const t = (dataY + r * cell) / LAYOUT.HEIGHT;
        let bestSym = 0;
        let bestDist = Infinity;
        for (let k = 0; k < 4; k++) {
          const ck = cTop[k] + (cBot[k] - cTop[k]) * t;
          const d = Math.abs(luma - ck);
          if (d < bestDist) {
            bestDist = d;
            bestSym = k;
          }
        }
        byteVal = (byteVal << 2) | bestSym;
        symIdx++;
      }
      rawBytes[bi] = byteVal;
    }

    const compressed = new Uint8Array(header.payloadLen);
    let totalCorrected = 0;
    let dstOff = 0;
    for (let b = 0; b < numUsedBlocks; b++) {
      const cw = rawBytes.subarray(b * LAYOUT.RS_N, (b + 1) * LAYOUT.RS_N);
      const dec = rsDecodeBlock(cw);
      if (!dec) return null;
      totalCorrected += dec.corrected;
      const take = Math.min(LAYOUT.RS_K, header.payloadLen - dstOff);
      compressed.set(dec.data.subarray(0, take), dstOff);
      dstOff += take;
    }

    if (crc16Ccitt(compressed) !== header.payloadCrc) return null;
    const jsonU8 = await inflateRaw(compressed);
    const payload = JSON.parse(textDecoder.decode(jsonU8));
    if (!payload || payload.v !== FORMAT_VERSION || !payload.persona) return null;

    return {
      source: 'optical',
      payload,
      stats: {
        correctedBytes: totalCorrected,
        loreTruncated: Boolean(header.flags & FLAG_LORE_TRUNCATED),
        hasSampleRef: Boolean(header.flags & FLAG_HAS_SAMPLE_REF)
      }
    };
  }

  async function extractBbckChunkPayload(fileOrBlob) {
    try {
      const u8 = new Uint8Array(await fileOrBlob.arrayBuffer());
      const chunkData = extractPngChunk(u8, 'bbCk');
      if (!chunkData) return null;
      const jsonU8 = await inflateRaw(chunkData);
      const payload = JSON.parse(textDecoder.decode(jsonU8));
      if (!payload || payload.v !== FORMAT_VERSION || !payload.persona) return null;
      return payload;
    } catch (_) {
      return null;
    }
  }

  async function decodePassportFile(fileOrBlob) {
    if (!fileOrBlob) return null;

    const bbckPayload = await extractBbckChunkPayload(fileOrBlob);

    let canvas = null;
    try {
      const img = await loadImageFromBlob(fileOrBlob);
      canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
    } catch (_) {
      if (!bbckPayload) return null;
    }

    if (bbckPayload) {
      const hasAvatarSlot = Boolean(bbckPayload.visuals && bbckPayload.visuals.hasAvatarSlot);
      const hasPillSlot = Boolean(bbckPayload.visuals && bbckPayload.visuals.hasPillSlot);
      const visuals = canvas
        ? await extractVisualBlobs(canvas, hasAvatarSlot, hasPillSlot)
        : { coverBlob: null, avatarBlob: null, pillBlob: null };

      const hasSample = Boolean(
        bbckPayload.voice &&
        ((Array.isArray(bbckPayload.voice.sampleRefs) && bbckPayload.voice.sampleRefs.length > 0) ||
          (bbckPayload.voice.sampleRef && bbckPayload.voice.sampleRef.sha256))
      );

      return {
        source: 'bbck',
        payload: bbckPayload,
        visuals,
        stats: {
          correctedBytes: 0,
          loreTruncated: false,
          hasSampleRef: hasSample
        }
      };
    }

    if (!canvas) return null;
    const opt = await decodeOpticalFromCanvas(canvas);
    if (!opt) return null;

    const hasAvatarSlot = Boolean(opt.payload.visuals && opt.payload.visuals.hasAvatarSlot);
    const hasPillSlot = Boolean(opt.payload.visuals && opt.payload.visuals.hasPillSlot);
    const visuals = await extractVisualBlobs(canvas, hasAvatarSlot, hasPillSlot);

    return {
      source: 'optical',
      payload: opt.payload,
      visuals,
      stats: opt.stats
    };
  }

  /* ============================ LLM & TTS MATCHERS ============================ */
  function normalizeModelSlug(modelId) {
    let s = cleanString(modelId).trim().toLowerCase();
    if (!s) return '';
    const slash = s.lastIndexOf('/');
    if (slash >= 0) s = s.slice(slash + 1);
    const colon = s.indexOf(':');
    if (colon >= 0) s = s.slice(0, colon);
    s = s.replace(/-(20\d{2}[-]?\d{2}[-]?\d{2}|latest|preview|exp|0\d{2})$/g, '');
    return s;
  }

  function extractModelFamily(slug) {
    const s = cleanString(slug);
    if (!s) return '';
    const mClaude = s.match(/^(claude)-(opus|sonnet|haiku)/);
    if (mClaude) return `${mClaude[1]}-${mClaude[2]}`;
    const mGemini = s.match(/^(gemini)-[0-9.]+-(pro|flash-lite|flash)/);
    if (mGemini) return `${mGemini[1]}-${mGemini[2]}`;
    const mDeepseek = s.match(/^(deepseek)-(r1|chat|reasoner)/);
    if (mDeepseek) return `${mDeepseek[1]}-${mDeepseek[2]}`;
    const mGrok = s.match(/^(grok)-[0-9.]+-(mini)?/);
    if (mGrok) return mGrok[2] ? 'grok-mini' : 'grok';
    return s;
  }

  function matchLlmModel(lockedModelName, availableModels) {
    const target = cleanString(lockedModelName).trim();
    if (!target || !Array.isArray(availableModels) || availableModels.length === 0) {
      return { status: 'miss', matchedId: null, matchedModel: null };
    }

    const getId = (m) => (typeof m === 'string' ? m : cleanString(m && m.id));
    const targetLower = target.toLowerCase();

    for (let i = 0; i < availableModels.length; i++) {
      const id = getId(availableModels[i]);
      if (id.toLowerCase() === targetLower) {
        return { status: 'exact', matchedId: id, matchedModel: availableModels[i] };
      }
    }

    const targetSlug = normalizeModelSlug(target);
    if (targetSlug) {
      for (let i = 0; i < availableModels.length; i++) {
        const id = getId(availableModels[i]);
        if (normalizeModelSlug(id) === targetSlug) {
          return { status: 'slug', matchedId: id, matchedModel: availableModels[i] };
        }
      }
    }

    const targetFamily = extractModelFamily(targetSlug);
    if (targetFamily && targetFamily !== targetSlug) {
      for (let i = 0; i < availableModels.length; i++) {
        const id = getId(availableModels[i]);
        if (extractModelFamily(normalizeModelSlug(id)) === targetFamily) {
          return { status: 'family', matchedId: id, matchedModel: availableModels[i] };
        }
      }
    }

    return { status: 'miss', matchedId: null, matchedModel: null };
  }

  function matchTtsModel(recommendedTtsId) {
    const target = cleanString(recommendedTtsId).trim();
    if (!target) return { available: true, reason: '' };
    const cfg = APP.cfg || {};
    const state = APP.state || {};
    const apiKeys = (state && state.apiKeys) || {};
    const models = Array.isArray(cfg.TTS_MODELS) ? cfg.TTS_MODELS : [];
    const found = models.find((m) => m && m.id === target) || null;
    if (!found) {
      return { available: false, reason: 'TTS model not found in catalog', modelName: target };
    }
    if (target === 'elevenlabs-byok') {
      const hasKey = Boolean(apiKeys.elevenlabs && apiKeys.elevenlabs.trim());
      return {
        available: hasKey,
        reason: hasKey ? '' : 'Requires ElevenLabs BYOK API key',
        modelName: found.name || target
      };
    }
    const hasOrKey = Boolean(apiKeys.openrouter && apiKeys.openrouter.trim());
    return {
      available: hasOrKey,
      reason: hasOrKey ? '' : 'Requires OpenRouter API key',
      modelName: found.name || target
    };
  }

  /* ============================ EXPORT API ============================ */
  APP.cardCodec = {
    FORMAT_VERSION,
    LAYOUT,
    getDataGeometry,
    buildCardPayload,
    buildCcv3Json,
    measureOpticalBudget,
    fitPayloadToOptical,
    loadImageFromBlob,
    loadImageFromDataUrl,
    renderPassportToCanvas,
    encodePassportPng,
    decodePassportFile,
    extractBbckChunkPayload,
    matchLlmModel,
    matchTtsModel,
    normalizeModelSlug,
    _internal: {
      crc16Ccitt,
      crc32Bytes,
      rsEncodeBlock,
      rsDecodeBlock,
      injectPngChunks,
      extractPngChunk
    }
  };
})(window);
