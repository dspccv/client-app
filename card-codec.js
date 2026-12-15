/* ==========================================================================
   card-codec.js — BOSSBUCKET Optical Passport v1.3 (Bottom-Dock Stealth PNG)
   - Geometry: 1280x1280 (80x80 JPEG 16x16 MCU aligned)
   - Top-Left Optical Spine (432x1056):
       y=0..15    Top fiducials + 4-level stealth calibration strip
       y=16..47   8x8 3x-redundant Control Header (magic 0xBB 0xC3)
       y=48..1039 2x2 Stealth Binary Luma [16, 108] + Y-Locked Ambient Chroma
                  RS(255,207) -> 52 blocks -> 10,764 B net compressed (~45 KB text)
       y=1040..1055 Bottom fiducials + redundant calibration strip
   - Top-Right Main Cover (848x1056, x=432..1280):
       Smart portrait/square framing with smooth ambient gradient backdrop
   - Full-Width Bottom Dock (1280x224, y=1056..1280):
       Left   (16..416,  1072..1264, 400x192): BOSSBUCKET identity & metadata plaque
       Center (448..1056, 1072..1264, 608x192): Native Pill Background (zero-crop contain)
       Right  (1072..1264, 1072..1264, 192x192): Native Avatar (zero-crop contain)
   - Backward-compatible decoder: reads v1.3 (0xC3), v1.2 (0xC2), v1.0 (0xC1)
     plus lossless `bbCk` PNG chunk + SillyTavern `ccv3` tEXt chunk.
   Zero external dependencies. Target: iOS Safari Standalone 16.4+ / PWA.
   ========================================================================== */
(function (global) {
  'use strict';

  const APP = (global.APP = global.APP || {});

  /* ============================ CONSTANTS ============================ */
  const FORMAT_VERSION = 1;
  const HEADER_MAGIC_0 = 0xBB;
  const HEADER_MAGIC_V1_PAM4 = 0xC1; // Legacy 4x4 PAM-4 (top visual band)
  const HEADER_MAGIC_V2_BIN2 = 0xC2; // Legacy 2x2 Stealth Binary (top visual band)
  const HEADER_MAGIC_V3_DOCK = 0xC3; // Current v1.3 2x2 Stealth Binary + Full-Width Bottom Dock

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

    // v1.3 Bottom-Dock coordinates (every boundary is an exact multiple of 16px MCU)
    FOOTER_Y: 1056,
    FOOTER_H: 224,
    COVER_H: 1056,

    TOP_CALIB_Y: 0,
    TOP_CALIB_H: 16,
    CALIB_X0: 24,
    CALIB_PATCH_W: 96,

    HEADER_Y: 16,
    HEADER_H: 32,
    HEADER_CELL: 8,
    HEADER_COLS: 54,
    HEADER_ROWS: 4,

    DATA_Y: 48,
    DATA_H: 992, // 1040 - 48 = 62 * 16
    BOT_CALIB_Y: 1040,
    BOT_CALIB_H: 16,

    // Bottom Dock slots (y=1072..1264, h=192)
    PLAQUE_X: 16,
    PLAQUE_Y: 1072,
    PLAQUE_W: 400,
    PLAQUE_H: 192,

    PILL_X: 448,
    PILL_Y: 1072,
    PILL_W: 608,
    PILL_H: 192,

    AVATAR_X: 1072,
    AVATAR_Y: 1072,
    AVATAR_W: 192,
    AVATAR_H: 192,

    // Legacy v1.0 / v1.2 coordinates (kept solely for backward-compatible decoding)
    LEGACY_TOP_CALIB_Y: 42,
    LEGACY_TOP_CALIB_H: 16,
    LEGACY_HEADER_Y: 64,
    LEGACY_VISUAL_Y: 96,
    LEGACY_VISUAL_H: 128,
    LEGACY_AVATAR_X: 0,
    LEGACY_AVATAR_W: 128,
    LEGACY_PILL_X: 144,
    LEGACY_PILL_W: 288,
    LEGACY_BOTTOM_Y: 1264,
    LEGACY_BOTTOM_H: 16,

    // Stealth dark matte binary Luma levels (0 -> 16, 1 -> 108; zero blinding white noise)
    STEALTH_LEVELS: [16, 108],
    STEALTH_CALIB_4: [16, 46, 78, 108],
    DATA_CELL: 2,
    DATA_COLS: 216, // 432 / 2

    LEGACY_CELL: 4,
    LEGACY_COLS: 108,
    LEGACY_PAM_LEVELS: [16, 94, 172, 244],

    RS_N: 255,
    RS_NSYM: 48,
    RS_K: 207, // 255 - 48, corrects up to 24 arbitrary corrupted bytes/block

    INTERLEAVE_STRIDE: 7919, // Prime, coprime with 107136, 112320, 126144, 28080, 31536
    INTERLEAVE_OFFSET: 137
  });

  function getDataGeometry(modeOrHasVisual, legacyPam4Flag) {
    // v1.3 Bottom-Dock geometry (default when called without legacy mode)
    if (modeOrHasVisual === 'v3' || modeOrHasVisual === undefined) {
      const dataY = LAYOUT.DATA_Y; // 48
      const dataH = LAYOUT.DATA_H; // 992
      const cell = LAYOUT.DATA_CELL; // 2
      const cols = LAYOUT.DATA_COLS; // 216
      const rows = Math.floor(dataH / cell); // 496
      const numCells = cols * rows; // 107136
      const rawBytes = Math.floor(numCells / 8); // 13392
      const numBlocks = Math.floor(rawBytes / LAYOUT.RS_N); // 52
      const netCapacity = numBlocks * LAYOUT.RS_K; // 10764 bytes compressed (~45 KB text)
      return { dataY, dataH, cell, rows, cols, numCells, rawBytes, numBlocks, netCapacity, bitsPerCell: 1 };
    }

    // Legacy v1.0 / v1.2 geometry
    const hasVisualBand = Boolean(modeOrHasVisual);
    const dataY = hasVisualBand ? (LAYOUT.LEGACY_VISUAL_Y + LAYOUT.LEGACY_VISUAL_H) : LAYOUT.LEGACY_VISUAL_Y;
    const dataH = LAYOUT.LEGACY_BOTTOM_Y - dataY;
    if (legacyPam4Flag) {
      const cell = LAYOUT.LEGACY_CELL;
      const cols = LAYOUT.LEGACY_COLS;
      const rows = Math.floor(dataH / cell);
      const numCells = cols * rows;
      const rawBytes = Math.floor(numCells / 4);
      const numBlocks = Math.floor(rawBytes / LAYOUT.RS_N);
      const netCapacity = numBlocks * LAYOUT.RS_K;
      return { dataY, dataH, cell, rows, cols, numCells, rawBytes, numBlocks, netCapacity, bitsPerCell: 2 };
    }
    const cell = LAYOUT.DATA_CELL;
    const cols = LAYOUT.DATA_COLS;
    const rows = Math.floor(dataH / cell);
    const numCells = cols * rows;
    const rawBytes = Math.floor(numCells / 8);
    const numBlocks = Math.floor(rawBytes / LAYOUT.RS_N);
    const netCapacity = numBlocks * LAYOUT.RS_K;
    return { dataY, dataH, cell, rows, cols, numCells, rawBytes, numBlocks, netCapacity, bitsPerCell: 1 };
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

    const omega = new Uint8Array(nsym);
    for (let i = 0; i < nsym; i++) {
      let s = 0;
      const lim = Math.min(errLoc.length, i + 1);
      for (let j = 0; j < lim; j++) {
        s ^= gfMul(errLoc[j], synd[i - j]);
      }
      omega[i] = s;
    }

    const lamPrime = [];
    for (let i = 1; i < errLoc.length; i++) {
      lamPrime.push((i & 1) ? errLoc[i] : 0);
    }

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

  /* ============================ COMPRESSION (iOS WEBKIT SAFE) ============================ */
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  async function runStream(u8, stream) {
    if (typeof Response !== 'undefined' && typeof Blob !== 'undefined') {
      const piped = new Blob([u8]).stream().pipeThrough(stream);
      const ab = await new Response(piped).arrayBuffer();
      return new Uint8Array(ab);
    }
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

  /* ============================ COMPACT PAYLOAD BUILDER ============================ */
  function cleanString(v) {
    return typeof v === 'string' ? v : '';
  }

  function resolveLockedModelExport(persona) {
    if (!persona || typeof persona !== 'object') return null;

    if (persona.customModelEnabled) {
      if (persona.selfHostEnabled) {
        const m = cleanString(persona.selfHostManualModel || persona.selfHostModel).trim();
        if (m) {
          return { name: m, reasoning: cleanString(persona.selfHostReasoning || '') };
        }
      }
      if (persona.customApiEnabled) {
        const m = cleanString(persona.customApiModel).trim();
        if (m) {
          return { name: m, reasoning: cleanString(persona.customApiReasoning || '') };
        }
      }
    }

    const globalLocked = cleanString(persona.linkedModel).trim();
    if (globalLocked) {
      return { name: globalLocked, reasoning: cleanString(persona.linkedReasoning || '') };
    }
    return null;
  }

  function compactTagPackForExport(rawTagPack) {
    if (!rawTagPack || typeof rawTagPack !== 'object') return undefined;
    const cfg = APP.cfg || {};
    const defTsp = cleanString(cfg.DEFAULT_GEMINI_TTS_SYSTEM_PROMPT).trim();
    const defVd = cleanString(cfg.DEFAULT_GEMINI_VOICE_DIRECTION).trim();
    const defFo = cleanString(cfg.DEFAULT_FISH_PROMPTED_TAGGING).trim();

    const out = {};
    if (rawTagPack.reactivity && rawTagPack.reactivity !== 'natural') out.reactivity = rawTagPack.reactivity;
    if (rawTagPack.transition && rawTagPack.transition !== 'balanced') out.transition = rawTagPack.transition;
    if (rawTagPack.fxRate && rawTagPack.fxRate !== 'natural') out.fxRate = rawTagPack.fxRate;

    if (rawTagPack.stages && typeof rawTagPack.stages === 'object') {
      const stagesOut = {};
      const stageKeys = Object.keys(rawTagPack.stages);
      for (let i = 0; i < stageKeys.length; i++) {
        const sk = stageKeys[i];
        const st = rawTagPack.stages[sk];
        if (!st || typeof st !== 'object') continue;
        const tags = cleanString(st.tags).trim();
        const only = Boolean(st.only);
        if (tags || only) {
          stagesOut[sk] = only ? { tags, only: true } : { tags };
        }
      }
      if (Object.keys(stagesOut).length > 0) out.stages = stagesOut;
    }

    const tsp = cleanString(rawTagPack.ttsSystemPrompt).trim();
    if (tsp !== defTsp) out.ttsSystemPrompt = tsp;

    const vd = cleanString(rawTagPack.voiceDirection).trim();
    if (vd !== defVd) out.voiceDirection = vd;

    if (rawTagPack.fishOverrideEnabled) out.fishOverrideEnabled = true;
    const fo = cleanString(rawTagPack.fishOverride).trim();
    if (fo !== defFo) out.fishOverride = fo;

    return Object.keys(out).length > 0 ? out : undefined;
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
      pitch: typeof norm.pitch === 'number' ? norm.pitch : 1.0
    };

    if (typeof norm.serverSpeed === 'number' && norm.serverSpeed !== 1.0) settings.serverSpeed = norm.serverSpeed;
    if (cleanString(norm.voiceId).trim()) settings.voiceId = cleanString(norm.voiceId).trim();
    if (cleanString(norm.sampleTranscript).trim()) settings.sampleTranscript = cleanString(norm.sampleTranscript);
    if (norm.temperature !== undefined && norm.temperature !== 1.0) settings.temperature = norm.temperature;
    if (norm.topP !== undefined && norm.topP !== 0.95) settings.topP = norm.topP;
    if (norm.topK !== undefined && norm.topK !== 40) settings.topK = norm.topK;
    if (norm.seed !== null && norm.seed !== undefined) settings.seed = norm.seed;
    if (norm.morphId && norm.morphId !== 'off') settings.morphId = norm.morphId;
    if (norm.dspFilter) settings.dspFilter = true;
    if (norm.dspWeight !== undefined && norm.dspWeight !== 56) settings.dspWeight = norm.dspWeight;
    if (norm.dspPresence !== undefined && norm.dspPresence !== 54) settings.dspPresence = norm.dspPresence;
    if (norm.dspSpace !== undefined && norm.dspSpace !== 0) settings.dspSpace = norm.dspSpace;
    if (norm.dspComms) settings.dspComms = true;
    if (norm.dspPreset && norm.dspPreset !== 'studio') settings.dspPreset = norm.dspPreset;
    if (norm.tagPackEnabled === false) settings.tagPackEnabled = false;

    const compactTp = compactTagPackForExport(norm.tagPack);
    if (compactTp) settings.tagPack = compactTp;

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

  function compactCardMetaForExport(rawMeta, charName) {
    const out = {};
    if (charName) out.charName = charName;
    if (!rawMeta || typeof rawMeta !== 'object') return out;
    if (cleanString(rawMeta.creator).trim()) out.creator = cleanString(rawMeta.creator).trim();
    if (cleanString(rawMeta.characterVersion).trim()) out.characterVersion = cleanString(rawMeta.characterVersion).trim();
    if (cleanString(rawMeta.creatorNotes).trim()) out.creatorNotes = cleanString(rawMeta.creatorNotes).trim();
    if (Array.isArray(rawMeta.tags) && rawMeta.tags.length > 0) out.tags = rawMeta.tags.slice(0, 32);
    return out;
  }

  async function buildCardPayload(persona, opts) {
    const o = opts || {};
    const p = persona || {};
    const core = APP.core;
    const loreMod = APP.lore;

    const uiName = cleanString(p.name).trim() || 'Character';
    const charName = cleanString((p.cardMeta && p.cardMeta.charName) || uiName).trim() || uiName;
    const cardMeta = compactCardMetaForExport(p.cardMeta, charName);

    const personaExport = {
      id: cleanString(p.id).trim() || null,
      name: uiName,
      charName
    };

    if (cleanString(p.nickname).trim()) personaExport.nickname = cleanString(p.nickname).trim();
    if (p.mode && p.mode !== 'roleplay') personaExport.mode = cleanString(p.mode);
    if (cleanString(p.instructions)) personaExport.instructions = cleanString(p.instructions);
    if (cleanString(p.lore)) personaExport.lore = cleanString(p.lore);
    if (cleanString(p.scenario)) personaExport.scenario = cleanString(p.scenario);
    if (cleanString(p.mesExample)) personaExport.mesExample = cleanString(p.mesExample);
    if (cleanString(p.firstMes)) personaExport.firstMes = cleanString(p.firstMes);
    if (Array.isArray(p.alternateGreetings) && p.alternateGreetings.length > 0) {
      personaExport.alternateGreetings = p.alternateGreetings.map(cleanString).filter(Boolean);
    }
    if (cleanString(p.postHistoryInstructions)) personaExport.postHistoryInstructions = cleanString(p.postHistoryInstructions);

    const locked = resolveLockedModelExport(p);
    if (locked) personaExport.lockedModel = locked;

    if (p.aiHistoryAccess && p.aiHistoryAccess !== 'read_write') personaExport.aiHistoryAccess = cleanString(p.aiHistoryAccess);
    if (p.ttsSpeechMode && p.ttsSpeechMode !== 'all') personaExport.ttsSpeechMode = cleanString(p.ttsSpeechMode);
    if (p.loreToolEnabled) personaExport.loreToolEnabled = true;
    if (p.loreShadowPrefetch) personaExport.loreShadowPrefetch = true;
    if (cleanString(p.userNameOverride).trim()) personaExport.userNameOverride = cleanString(p.userNameOverride).trim();
    if (cleanString(p.userBioOverride).trim()) personaExport.userBioOverride = cleanString(p.userBioOverride).trim();
    if (Object.keys(cardMeta).length > 0) personaExport.cardMeta = cardMeta;

    let loreExport = null;
    const loreTree = o.loreTree || null;
    let rawSource = cleanString(loreTree && loreTree.rawSource);
    if (!rawSource.trim() && loreTree && Array.isArray(loreTree.nodes) && loreTree.nodes.length > 0 && loreMod && typeof loreMod.serializeNodesToSource === 'function') {
      rawSource = loreMod.serializeNodesToSource(loreTree.nodes);
    }
    const hasCustomBudget = typeof p.loreTokenBudget === 'number' && p.loreTokenBudget !== 1200;
    const hasCustomSticky = typeof p.loreStickyTurns === 'number' && p.loreStickyTurns !== 3;
    const hasLoreData = Boolean(rawSource.trim() || p.loreEnabled === false || hasCustomBudget || hasCustomSticky);
    if (hasLoreData) {
      loreExport = { enabled: p.loreEnabled !== false };
      if (hasCustomBudget) loreExport.tokenBudget = p.loreTokenBudget;
      if (hasCustomSticky) loreExport.stickyTurns = p.loreStickyTurns;
      if (rawSource.trim()) loreExport.rawSource = rawSource;
      if (loreTree && loreTree.bookMeta) {
        const bm = loreTree.bookMeta;
        if (bm.tokenBudget || bm.scanDepth || bm.caseSensitive || bm.recursiveScanning) {
          loreExport.bookMeta = bm;
        }
      }
    }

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

    const out = {
      v: FORMAT_VERSION,
      persona: personaExport,
      visuals: {
        layout: 'v3_bottom',
        hasAvatarSlot: Boolean(o.hasAvatarSlot),
        hasPillSlot: Boolean(o.hasPillSlot)
      }
    };
    if (loreExport) out.lore = loreExport;
    if (voiceExport) out.voice = voiceExport;
    return out;
  }

  /* ============================ GRACEFUL OPTICAL TRIMMING ============================ */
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

  function clonePayloadShallow(p) {
    return JSON.parse(JSON.stringify(p));
  }

  async function fitPayloadToOptical(fullPayload) {
    const geom = getDataGeometry('v3');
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

    let working = clonePayloadShallow(fullPayload);
    if (working.persona && working.persona.cardMeta && working.persona.cardMeta.creatorNotes) {
      delete working.persona.cardMeta.creatorNotes;
      const c1 = await compressPayloadJson(working);
      if (c1.compressed.length <= geom.netCapacity) {
        return {
          opticalPayload: working,
          compressed: c1.compressed,
          rawBytes: fullComp.rawBytes,
          compressedBytes: c1.compressed.length,
          capacityBytes: geom.netCapacity,
          fillPercent: Math.min(100, Math.round((c1.compressed.length / geom.netCapacity) * 100)),
          loreTruncated: true,
          opticalOverflow: false,
          totalLoreBlocks: totalBlocks,
          keptLoreBlocks: totalBlocks
        };
      }
    }

    if (working.lore && working.lore.rawSource && totalBlocks > 0) {
      const blocks = splitLoreBlocks(working.lore.rawSource);
      const ordered = blocks.slice().sort((a, b) => {
        if (a.isConstant !== b.isConstant) return a.isConstant ? -1 : 1;
        return a.index - b.index;
      });

      const makeTrimmed = (baseObj, count) => {
        const chosen = ordered.slice(0, count).sort((a, b) => a.index - b.index);
        const clone = clonePayloadShallow(baseObj);
        clone.lore.rawSource = chosen.map((b) => b.full).join('\n\n');
        return clone;
      };

      const zeroCandidate = makeTrimmed(working, 0);
      const zeroComp = await compressPayloadJson(zeroCandidate);
      if (zeroComp.compressed.length <= geom.netCapacity) {
        let lo = 0;
        let hi = ordered.length - 1;
        let bestCount = 0;
        let bestPayload = zeroCandidate;
        let bestComp = zeroComp;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const cand = makeTrimmed(working, mid);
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
      working = zeroCandidate;
    }

    const trimSteps = [
      (w) => { if (w.persona && w.persona.alternateGreetings) delete w.persona.alternateGreetings; },
      (w) => { if (w.persona && w.persona.mesExample) delete w.persona.mesExample; },
      (w) => { if (w.voice && w.voice.settings && w.voice.settings.sampleTranscript) delete w.voice.settings.sampleTranscript; }
    ];
    for (let i = 0; i < trimSteps.length; i++) {
      trimSteps[i](working);
      const comp = await compressPayloadJson(working);
      if (comp.compressed.length <= geom.netCapacity) {
        return {
          opticalPayload: working,
          compressed: comp.compressed,
          rawBytes: fullComp.rawBytes,
          compressedBytes: comp.compressed.length,
          capacityBytes: geom.netCapacity,
          fillPercent: Math.min(100, Math.round((comp.compressed.length / geom.netCapacity) * 100)),
          loreTruncated: true,
          opticalOverflow: false,
          totalLoreBlocks: totalBlocks,
          keptLoreBlocks: 0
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

  async function measureOpticalBudget(fullPayload) {
    const res = await fitPayloadToOptical(fullPayload);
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
        return { spec: 'chara_card_v3', spec_version: '3.0', data };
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
        creator_notes: (p.cardMeta && cleanString(p.cardMeta.creatorNotes)) || 'Exported via BOSSBUCKET Optical Passport',
        system_prompt: '',
        post_history_instructions: cleanString(p.postHistoryInstructions || ''),
        alternate_greetings: Array.isArray(p.alternateGreetings) ? p.alternateGreetings : [],
        tags: (p.cardMeta && Array.isArray(p.cardMeta.tags)) ? p.cardMeta.tags : [],
        creator: (p.cardMeta && cleanString(p.cardMeta.creator)) || '',
        character_version: (p.cardMeta && cleanString(p.cardMeta.characterVersion)) || '1.0',
        creation_date: nowSec,
        modification_date: nowSec,
        extensions: {
          bossbucket_passport: { v: FORMAT_VERSION, persona_id: p.id || null }
        }
      }
    };
  }

  /* ============================ IMAGE, AMBIENT CHROMA & CANVAS ============================ */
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

  function computeContainRect(img, dw, dh) {
    const sw = img ? (img.naturalWidth || img.width || 0) : 0;
    const sh = img ? (img.naturalHeight || img.height || 0) : 0;
    if (!sw || !sh) return [0, 0, dw, dh];
    const scale = Math.min(dw / sw, dh / sh);
    const rw = Math.max(1, Math.min(dw, Math.round(sw * scale)));
    const rh = Math.max(1, Math.min(dh, Math.round(sh * scale)));
    const rx = Math.floor((dw - rw) * 0.5);
    const ry = Math.floor((dh - rh) * 0.5);
    return [rx, ry, rw, rh];
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.min(w, h) * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  // Extract smooth top/bottom/mid RGB stops from an image to render a silky, non-blocky backdrop
  function sampleEdgeColors(img) {
    try {
      const c = document.createElement('canvas');
      c.width = 8;
      c.height = 8;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingEnabled = true;
      drawCoverFit(g, img, 0, 0, 8, 8);
      const px = g.getImageData(0, 0, 8, 8).data;
      const avgBand = (rowStart, rowEnd) => {
        let r = 0, gr = 0, b = 0, n = 0;
        for (let y = rowStart; y < rowEnd; y++) {
          for (let x = 0; x < 8; x++) {
            const p = (y * 8 + x) * 4;
            r += px[p];
            gr += px[p + 1];
            b += px[p + 2];
            n++;
          }
        }
        return [
          Math.round((r / n) * 0.30),
          Math.round((gr / n) * 0.30),
          Math.round((b / n) * 0.30)
        ];
      };
      return {
        top: avgBand(0, 2),
        mid: avgBand(2, 6),
        bot: avgBand(6, 8)
      };
    } catch (_) {
      return { top: [12, 14, 18], mid: [9, 10, 14], bot: [12, 14, 18] };
    }
  }

  // Smooth non-blocky cover renderer for 848x1056 (aspect ~4:5):
  // Portraits (<= 0.90) fill edge-to-edge; square/wide art fits cleanly over a silky ambient gradient.
  function drawCoverSmart(ctx, img, dx, dy, dw, dh) {
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) return;
    const srcRatio = sw / sh;
    if (srcRatio <= 0.90) {
      drawCoverFit(ctx, img, dx, dy, dw, dh);
      return;
    }

    const tones = sampleEdgeColors(img);
    const grad = ctx.createLinearGradient(dx, dy, dx, dy + dh);
    grad.addColorStop(0, `rgb(${tones.top[0]},${tones.top[1]},${tones.top[2]})`);
    grad.addColorStop(0.5, `rgb(${tones.mid[0]},${tones.mid[1]},${tones.mid[2]})`);
    grad.addColorStop(1, `rgb(${tones.bot[0]},${tones.bot[1]},${tones.bot[2]})`);
    ctx.fillStyle = grad;
    ctx.fillRect(dx, dy, dw, dh);

    const rect = computeContainRect(img, dw, dh);
    ctx.drawImage(img, 0, 0, sw, sh, dx + rect[0], dy + rect[1], rect[2], rect[3]);
  }

  function sampleCoverAmbientChroma(coverImg) {
    if (!coverImg) return null;
    try {
      const mw = 16;
      const mh = 48;
      const tmp = document.createElement('canvas');
      tmp.width = mw;
      tmp.height = mh;
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.imageSmoothingEnabled = true;
      drawCoverFit(tctx, coverImg, 0, 0, mw, mh);
      const px = tctx.getImageData(0, 0, mw, mh).data;

      const cbGrid = new Float32Array(mw * mh);
      const crGrid = new Float32Array(mw * mh);
      let avgCb = 0;
      let avgCr = 0;
      for (let i = 0; i < mw * mh; i++) {
        const r = px[i * 4];
        const g = px[i * 4 + 1];
        const b = px[i * 4 + 2];
        cbGrid[i] = (-0.168736 * r - 0.331264 * g + 0.5 * b) * 0.38;
        crGrid[i] = (0.5 * r - 0.418688 * g - 0.081312 * b) * 0.38;
        avgCb += cbGrid[i];
        avgCr += crGrid[i];
      }
      avgCb /= (mw * mh);
      avgCr /= (mw * mh);

      return { mw, mh, cbGrid, crGrid, avgCb, avgCr };
    } catch (_) {
      return null;
    }
  }

  function yCbCrToRgbClamped(y, cb, cr) {
    const maxChromaScale = Math.min(1.0, Math.max(0.0, (y - 6) / 40.0));
    const cbs = Math.max(-22, Math.min(22, cb)) * maxChromaScale;
    const crs = Math.max(-22, Math.min(22, cr)) * maxChromaScale;
    const r = Math.max(0, Math.min(255, Math.round(y + 1.402 * crs)));
    const g = Math.max(0, Math.min(255, Math.round(y - 0.344136 * cbs - 0.714136 * crs)));
    const b = Math.max(0, Math.min(255, Math.round(y + 1.772 * cbs)));
    return [r, g, b];
  }

  function drawFiducial(ctx, x, y, avgCb, avgCr) {
    const hi = yCbCrToRgbClamped(LAYOUT.STEALTH_LEVELS[1], avgCb || 0, avgCr || 0);
    const lo = yCbCrToRgbClamped(LAYOUT.STEALTH_LEVELS[0], avgCb || 0, avgCr || 0);
    ctx.fillStyle = `rgb(${hi[0]},${hi[1]},${hi[2]})`;
    ctx.fillRect(x, y, 16, 16);
    ctx.fillStyle = `rgb(${lo[0]},${lo[1]},${lo[2]})`;
    ctx.fillRect(x + 2, y + 2, 12, 12);
    ctx.fillStyle = `rgb(${hi[0]},${hi[1]},${hi[2]})`;
    ctx.fillRect(x + 5, y + 5, 6, 6);
  }

  function drawCalibrationStrip(ctx, y, h, avgCb, avgCr) {
    ctx.fillStyle = '#090A0D';
    ctx.fillRect(LAYOUT.CALIB_X0 - 8, y, LAYOUT.CALIB_PATCH_W * 4 + 16, h);
    for (let i = 0; i < 4; i++) {
      const lv = LAYOUT.STEALTH_CALIB_4[i];
      const rgb = yCbCrToRgbClamped(lv, (avgCb || 0) * 0.6, (avgCr || 0) * 0.6);
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fillRect(LAYOUT.CALIB_X0 + i * LAYOUT.CALIB_PATCH_W, y, LAYOUT.CALIB_PATCH_W, h);
    }
  }

  function buildHeaderBytes(flags, payloadLen, payloadCrc) {
    const raw = new Uint8Array(9);
    raw[0] = HEADER_MAGIC_0;
    raw[1] = HEADER_MAGIC_V3_DOCK;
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

  function drawHeaderBand(ctx, headerRep27, avgCb, avgCr) {
    const cell = LAYOUT.HEADER_CELL;
    const cols = LAYOUT.HEADER_COLS;
    const y0 = LAYOUT.HEADER_Y;
    const hi = yCbCrToRgbClamped(LAYOUT.STEALTH_LEVELS[1], avgCb || 0, avgCr || 0);
    const lo = yCbCrToRgbClamped(LAYOUT.STEALTH_LEVELS[0], avgCb || 0, avgCr || 0);
    const hiCss = `rgb(${hi[0]},${hi[1]},${hi[2]})`;
    const loCss = `rgb(${lo[0]},${lo[1]},${lo[2]})`;

    for (let bitIdx = 0; bitIdx < 216; bitIdx++) {
      const byteVal = headerRep27[bitIdx >> 3];
      const bit = (byteVal >>> (7 - (bitIdx & 7))) & 1;
      const r = Math.floor(bitIdx / cols);
      const c = bitIdx % cols;
      ctx.fillStyle = bit ? hiCss : loCss;
      ctx.fillRect(c * cell, y0 + r * cell, cell, cell);
    }
  }

  function encodeRsBlocksToMatrix(ctx, compressedBytes, ambient) {
    const geom = getDataGeometry('v3');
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
    const rows = geom.rows;
    const cell = geom.cell; // 2
    const rowStridePx = LAYOUT.SPINE_W * 4;
    const lv0 = LAYOUT.STEALTH_LEVELS[0];
    const lv1 = LAYOUT.STEALTH_LEVELS[1];

    const hasAmb = Boolean(ambient && ambient.cbGrid && ambient.crGrid);
    const mw = hasAmb ? ambient.mw : 1;
    const mh = hasAmb ? ambient.mh : 1;
    const cbGrid = hasAmb ? ambient.cbGrid : null;
    const crGrid = hasAmb ? ambient.crGrid : null;

    let symIdx = 0;
    for (let bi = 0; bi < totalRawBytes.length; bi++) {
      const byteVal = totalRawBytes[bi];
      for (let bitPos = 7; bitPos >= 0; bitPos--) {
        const bit = (byteVal >>> bitPos) & 1;
        const yLv = bit ? lv1 : lv0;
        const cellIdx = (symIdx * stride + offset) % numCells;
        const r = Math.floor(cellIdx / cols);
        const c = cellIdx % cols;

        let rr = yLv;
        let gg = yLv;
        let bb = yLv;
        if (hasAmb) {
          const fx = (c / cols) * (mw - 1);
          const fy = (r / rows) * (mh - 1);
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const x1 = Math.min(mw - 1, x0 + 1);
          const y1 = Math.min(mh - 1, y0 + 1);
          const tx = fx - x0;
          const ty = fy - y0;

          const i00 = y0 * mw + x0;
          const i10 = y0 * mw + x1;
          const i01 = y1 * mw + x0;
          const i11 = y1 * mw + x1;

          const cb = (cbGrid[i00] * (1 - tx) + cbGrid[i10] * tx) * (1 - ty) +
                     (cbGrid[i01] * (1 - tx) + cbGrid[i11] * tx) * ty;
          const cr = (crGrid[i00] * (1 - tx) + crGrid[i10] * tx) * (1 - ty) +
                     (crGrid[i01] * (1 - tx) + crGrid[i11] * tx) * ty;

          const rgb = yCbCrToRgbClamped(yLv, cb, cr);
          rr = rgb[0];
          gg = rgb[1];
          bb = rgb[2];
        }

        const px0 = c * cell;
        const py0 = r * cell;
        for (let dy = 0; dy < cell; dy++) {
          let p = (py0 + dy) * rowStridePx + px0 * 4;
          for (let dx = 0; dx < cell; dx++) {
            buf[p] = rr;
            buf[p + 1] = gg;
            buf[p + 2] = bb;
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
    const h = LAYOUT.COVER_H;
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
    ctx.fillText(initial, x + w * 0.5, h * 0.46);

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '600 36px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.fillText((charName || 'Character').slice(0, 28), x + w * 0.5, h * 0.65);
    ctx.restore();
  }

  function fitTextEllipsis(ctx, text, maxWidth) {
    const raw = cleanString(text);
    if (!raw) return '';
    if (ctx.measureText(raw).width <= maxWidth) return raw;
    let out = raw;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + '…';
  }

  function drawBottomBrandPlaque(ctx, payload, budget, avgCb, avgCr) {
    const x = LAYOUT.PLAQUE_X;
    const y = LAYOUT.PLAQUE_Y;
    const w = LAYOUT.PLAQUE_W;
    const h = LAYOUT.PLAQUE_H;

    const surfaceRgb = yCbCrToRgbClamped(20, avgCb * 0.85, avgCr * 0.85);
    const rimRgb = yCbCrToRgbClamped(58, avgCb * 0.9, avgCr * 0.9);
    const accentRgb = yCbCrToRgbClamped(196, avgCb * 0.45, avgCr * 0.45);
    const mutedRgb = yCbCrToRgbClamped(126, avgCb * 0.4, avgCr * 0.4);

    ctx.save();
    drawRoundedRectPath(ctx, x, y, w, h, 14);
    ctx.fillStyle = `rgb(${surfaceRgb[0]},${surfaceRgb[1]},${surfaceRgb[2]})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${rimRgb[0]},${rimRgb[1]},${rimRgb[2]},0.65)`;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Subtle corner registration ticks inside plaque
    const tk = 8;
    ctx.strokeStyle = `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},0.30)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x + 12, y + 12 + tk); ctx.lineTo(x + 12, y + 12); ctx.lineTo(x + 12 + tk, y + 12);
    ctx.moveTo(x + w - 12 - tk, y + 12); ctx.lineTo(x + w - 12, y + 12); ctx.lineTo(x + w - 12, y + 12 + tk);
    ctx.moveTo(x + 12, y + h - 12 - tk); ctx.lineTo(x + 12, y + h - 12); ctx.lineTo(x + 12 + tk, y + h - 12);
    ctx.moveTo(x + w - 12 - tk, y + h - 12); ctx.lineTo(x + w - 12, y + h - 12); ctx.lineTo(x + w - 12, y + h - 12 - tk);
    ctx.stroke();

    // Header row: BOSSBUCKET logo + passport fill badge
    ctx.fillStyle = `rgb(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]})`;
    ctx.font = '800 22px "Chakra Petch", -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('BOSSBUCKET', x + 22, y + 36);

    const badgeText = budget.opticalOverflow
      ? 'PNG FULL'
      : `v1.3 · ${budget.fillPercent}%`;
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const badgeW = Math.ceil(ctx.measureText(badgeText).width) + 16;
    const badgeX = x + w - 22 - badgeW;
    const badgeY = y + 25;
    drawRoundedRectPath(ctx, badgeX, badgeY, badgeW, 22, 6);
    ctx.fillStyle = budget.opticalOverflow
      ? 'rgba(242, 184, 188, 0.16)'
      : 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    ctx.fillStyle = budget.opticalOverflow
      ? '#F2B8BC'
      : `rgb(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]})`;
    ctx.textAlign = 'center';
    ctx.fillText(badgeText, badgeX + badgeW * 0.5, badgeY + 11.5);

    // Hairline divider
    ctx.fillStyle = `rgba(${rimRgb[0]},${rimRgb[1]},${rimRgb[2]},0.45)`;
    ctx.fillRect(x + 22, y + 58, w - 44, 1);

    // Persona display name
    const pMeta = payload.persona || {};
    const dispName = cleanString(pMeta.name || pMeta.charName || 'Character');
    ctx.textAlign = 'left';
    ctx.fillStyle = '#F1F3F6';
    ctx.font = '700 22px -apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", sans-serif';
    ctx.fillText(fitTextEllipsis(ctx, dispName, w - 44), x + 22, y + 86);

    // Structured metadata rows
    const voiceName = (payload.voice && cleanString(payload.voice.name)) || 'None';
    const hasMp3 = Boolean(payload.voice && Array.isArray(payload.voice.sampleRefs) && payload.voice.sampleRefs.length > 0);
    const lockedRaw = (pMeta.lockedModel && cleanString(pMeta.lockedModel.name)) || '';
    const lockedShort = lockedRaw
      ? (lockedRaw.includes('/') ? lockedRaw.split('/').pop() : lockedRaw)
      : 'Unlocked';
    const loreBlocks = budget.totalLoreBlocks || 0;
    const loreLabel = loreBlocks > 0
      ? (budget.loreTruncated ? `${budget.keptLoreBlocks}/${loreBlocks} blocks` : `${loreBlocks} ${loreBlocks === 1 ? 'block' : 'blocks'}`)
      : 'None';

    const rows = [
      ['MODEL', lockedShort],
      ['VOICE', hasMp3 ? `${voiceName} · MP3` : voiceName],
      ['LORE', loreLabel]
    ];

    for (let i = 0; i < rows.length; i++) {
      const ry = y + 118 + i * 21;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = `rgb(${mutedRgb[0]},${mutedRgb[1]},${mutedRgb[2]})`;
      ctx.fillText(rows[i][0], x + 22, ry);

      ctx.font = '500 12.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = 'rgba(232, 236, 244, 0.86)';
      ctx.fillText(fitTextEllipsis(ctx, rows[i][1], w - 102), x + 80, ry);
    }

    ctx.restore();
  }

  function drawEmptyPillPlaceholder(ctx, payload, avgCb, avgCr) {
    const x = LAYOUT.PILL_X;
    const y = LAYOUT.PILL_Y;
    const w = LAYOUT.PILL_W;
    const h = LAYOUT.PILL_H;

    const bgRgb = yCbCrToRgbClamped(16, avgCb * 0.7, avgCr * 0.7);
    const rimRgb = yCbCrToRgbClamped(48, avgCb * 0.7, avgCr * 0.7);
    ctx.save();
    drawRoundedRectPath(ctx, x, y, w, h, 12);
    ctx.fillStyle = `rgb(${bgRgb[0]},${bgRgb[1]},${bgRgb[2]})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${rimRgb[0]},${rimRgb[1]},${rimRgb[2]},0.55)`;
    ctx.lineWidth = 1;
    ctx.stroke();

    const pMeta = payload.persona || {};
    const charName = cleanString(pMeta.charName || pMeta.name || 'Character');
    const tags = (pMeta.cardMeta && Array.isArray(pMeta.cardMeta.tags)) ? pMeta.cardMeta.tags.slice(0, 5) : [];

    ctx.fillStyle = 'rgba(232, 236, 244, 0.45)';
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('CHARACTER CARD · OPTICAL CARRIER', x + 22, y + 36);

    ctx.fillStyle = 'rgba(241, 243, 246, 0.85)';
    ctx.font = '600 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
    ctx.fillText(fitTextEllipsis(ctx, charName, w - 44), x + 22, y + 72);

    if (tags.length > 0) {
      let cx = x + 22;
      const cy = y + 124;
      ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (let i = 0; i < tags.length; i++) {
        const t = cleanString(tags[i]).trim().slice(0, 18);
        if (!t) continue;
        const tw = Math.ceil(ctx.measureText(t).width) + 18;
        if (cx + tw > x + w - 22) break;
        drawRoundedRectPath(ctx, cx, cy - 13, tw, 26, 7);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fill();
        ctx.fillStyle = 'rgba(220,226,236,0.78)';
        ctx.fillText(t, cx + 9, cy + 0.5);
        cx += tw + 8;
      }
    } else {
      ctx.fillStyle = 'rgba(170, 178, 194, 0.42)';
      ctx.font = '500 13px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.fillText('No custom pill background attached', x + 22, y + 124);
    }

    ctx.restore();
  }

  async function renderPassportToCanvas(canvas, fullPayload, opts) {
    const o = opts || {};
    canvas.width = LAYOUT.WIDTH;
    canvas.height = LAYOUT.HEIGHT;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;

    const hasAvatarSlot = Boolean(o.avatarImg);
    const hasPillSlot = Boolean(o.pillImg && o.hasPillSlot !== false);

    const avatarRect = hasAvatarSlot ? computeContainRect(o.avatarImg, LAYOUT.AVATAR_W, LAYOUT.AVATAR_H) : null;
    const pillRect = hasPillSlot ? computeContainRect(o.pillImg, LAYOUT.PILL_W, LAYOUT.PILL_H) : null;

    const visualsOut = {
      layout: 'v3_bottom',
      hasAvatarSlot,
      hasPillSlot
    };
    if (avatarRect) visualsOut.avatarRect = avatarRect;
    if (pillRect) visualsOut.pillRect = pillRect;

    const payload = Object.assign({}, fullPayload, {
      visuals: visualsOut
    });

    const budget = await fitPayloadToOptical(payload);
    const coverImg = o.coverImg || o.avatarImg || null;
    const ambient = sampleCoverAmbientChroma(coverImg);
    const avgCb = ambient ? ambient.avgCb : 0;
    const avgCr = ambient ? ambient.avgCr : 0;

    const baseBg = yCbCrToRgbClamped(11, avgCb * 0.85, avgCr * 0.85);
    const baseBgCss = `rgb(${baseBg[0]},${baseBg[1]},${baseBg[2]})`;

    // 1. Base chassis background
    ctx.fillStyle = baseBgCss;
    ctx.fillRect(0, 0, LAYOUT.WIDTH, LAYOUT.HEIGHT);

    // 2. Top-Right Main Cover (x=432..1280, y=0..1056, 848x1056 ~ 4:5)
    if (coverImg) {
      drawCoverSmart(ctx, coverImg, LAYOUT.COVER_X, 0, LAYOUT.COVER_W, LAYOUT.COVER_H);
    } else {
      drawDefaultCover(ctx, payload.persona && (payload.persona.charName || payload.persona.name));
    }

    // 3. Top-Left Optical Spine (x=0..432, y=0..1056)
    // 3a. Top Fiducials + Top Calibration Strip (y=0..15)
    ctx.fillStyle = baseBgCss;
    ctx.fillRect(0, LAYOUT.TOP_CALIB_Y, LAYOUT.SPINE_W, LAYOUT.TOP_CALIB_H);
    drawFiducial(ctx, 0, LAYOUT.TOP_CALIB_Y, avgCb, avgCr);
    drawFiducial(ctx, LAYOUT.SPINE_W - 16, LAYOUT.TOP_CALIB_Y, avgCb, avgCr);
    drawCalibrationStrip(ctx, LAYOUT.TOP_CALIB_Y, LAYOUT.TOP_CALIB_H, avgCb, avgCr);

    // 3b. Control Header (y=16..47)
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
    drawHeaderBand(ctx, headerRep27, avgCb, avgCr);

    // 3c. Optical 2x2 Stealth Binary Matrix + Ambient Cover Chroma (y=48..1039)
    encodeRsBlocksToMatrix(ctx, budget.compressed, ambient);

    // 3d. Bottom Optical Anchor + Redundant Calibration Strip (y=1040..1055)
    ctx.fillStyle = baseBgCss;
    ctx.fillRect(0, LAYOUT.BOT_CALIB_Y, LAYOUT.SPINE_W, LAYOUT.BOT_CALIB_H);
    drawFiducial(ctx, 0, LAYOUT.BOT_CALIB_Y, avgCb, avgCr);
    drawFiducial(ctx, LAYOUT.SPINE_W - 16, LAYOUT.BOT_CALIB_Y, avgCb, avgCr);
    drawCalibrationStrip(ctx, LAYOUT.BOT_CALIB_Y, LAYOUT.BOT_CALIB_H, avgCb, avgCr);

    // 4. Full-Width Bottom Dock (y=1056..1280, 1280x224)
    ctx.fillStyle = baseBgCss;
    ctx.fillRect(0, LAYOUT.FOOTER_Y, LAYOUT.WIDTH, LAYOUT.FOOTER_H);
    const sepRgb = yCbCrToRgbClamped(42, avgCb, avgCr);
    ctx.fillStyle = `rgba(${sepRgb[0]},${sepRgb[1]},${sepRgb[2]},0.65)`;
    ctx.fillRect(0, LAYOUT.FOOTER_Y, LAYOUT.WIDTH, 1);

    // 4a. Left Plaque (BOSSBUCKET logo + metadata, 400x192)
    drawBottomBrandPlaque(ctx, payload, budget, avgCb, avgCr);

    // 4b. Center-Right Pill Background Slot (608x192, outer stroke keeps interior pixels pure)
    if (hasPillSlot && o.pillImg && pillRect) {
      const sw = o.pillImg.naturalWidth || o.pillImg.width;
      const sh = o.pillImg.naturalHeight || o.pillImg.height;
      ctx.fillStyle = '#000000';
      ctx.fillRect(LAYOUT.PILL_X, LAYOUT.PILL_Y, LAYOUT.PILL_W, LAYOUT.PILL_H);
      ctx.drawImage(
        o.pillImg, 0, 0, sw, sh,
        LAYOUT.PILL_X + pillRect[0], LAYOUT.PILL_Y + pillRect[1], pillRect[2], pillRect[3]
      );
      ctx.strokeStyle = `rgba(${sepRgb[0]},${sepRgb[1]},${sepRgb[2]},0.75)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(LAYOUT.PILL_X - 0.5, LAYOUT.PILL_Y - 0.5, LAYOUT.PILL_W + 1, LAYOUT.PILL_H + 1);
    } else {
      drawEmptyPillPlaceholder(ctx, payload, avgCb, avgCr);
    }

    // 4c. Far-Right Native Avatar Slot (192x192, zero-crop contain, outer stroke keeps interior pixels pure)
    if (hasAvatarSlot && o.avatarImg && avatarRect) {
      const sw = o.avatarImg.naturalWidth || o.avatarImg.width;
      const sh = o.avatarImg.naturalHeight || o.avatarImg.height;
      ctx.fillStyle = '#000000';
      ctx.fillRect(LAYOUT.AVATAR_X, LAYOUT.AVATAR_Y, LAYOUT.AVATAR_W, LAYOUT.AVATAR_H);
      ctx.drawImage(
        o.avatarImg, 0, 0, sw, sh,
        LAYOUT.AVATAR_X + avatarRect[0], LAYOUT.AVATAR_Y + avatarRect[1], avatarRect[2], avatarRect[3]
      );
      ctx.strokeStyle = `rgba(${sepRgb[0]},${sepRgb[1]},${sepRgb[2]},0.75)`;
      ctx.lineWidth = 1;
      ctx.strokeRect(LAYOUT.AVATAR_X - 0.5, LAYOUT.AVATAR_Y - 0.5, LAYOUT.AVATAR_W + 1, LAYOUT.AVATAR_H + 1);
    } else {
      const emptyAvBg = yCbCrToRgbClamped(16, avgCb * 0.7, avgCr * 0.7);
      ctx.save();
      drawRoundedRectPath(ctx, LAYOUT.AVATAR_X, LAYOUT.AVATAR_Y, LAYOUT.AVATAR_W, LAYOUT.AVATAR_H, 12);
      ctx.fillStyle = `rgb(${emptyAvBg[0]},${emptyAvBg[1]},${emptyAvBg[2]})`;
      ctx.fill();
      ctx.fillStyle = 'rgba(220,226,236,0.22)';
      ctx.font = '700 64px -apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const init = cleanString(payload.persona && (payload.persona.name || payload.persona.charName)).trim().slice(0, 1).toUpperCase() || '?';
      ctx.fillText(init, LAYOUT.AVATAR_X + LAYOUT.AVATAR_W * 0.5, LAYOUT.AVATAR_Y + LAYOUT.AVATAR_H * 0.5);
      ctx.restore();
    }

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

    // 1) Lossless `bbCk` chunk (unlimited lore size, 100% untruncated settings)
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
      centroids[i] = cnt > 0 ? (sum / cnt) : LAYOUT.STEALTH_CALIB_4[i];
    }
    return centroids;
  }

  function isValidMonotonicCentroids(c) {
    if (!c || c.length !== 4) return false;
    return (c[1] - c[0] > 9) && (c[2] - c[1] > 9) && (c[3] - c[2] > 9);
  }

  function decodeHeaderAtY(data, w, h, sx, sy, topCentroids, headerY, allowedMagics) {
    const threshold = (topCentroids[0] + topCentroids[3]) * 0.5;
    const raw27 = new Uint8Array(27);
    const cell = LAYOUT.HEADER_CELL;
    const cols = LAYOUT.HEADER_COLS;

    for (let bitIdx = 0; bitIdx < 216; bitIdx++) {
      const r = Math.floor(bitIdx / cols);
      const c = bitIdx % cols;
      const cx0 = (c * cell + 2) * sx;
      const cx1 = (c * cell + 6) * sx;
      const cy0 = (headerY + r * cell + 2) * sy;
      const cy1 = (headerY + r * cell + 6) * sy;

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

    if (hdr[0] !== HEADER_MAGIC_0) return null;
    if (allowedMagics.indexOf(hdr[1]) === -1) return null;
    const expectedCrc = (hdr[7] << 8) | hdr[8];
    if (crc16Ccitt(hdr, 0, 7) !== expectedCrc) return null;

    return {
      magic1: hdr[1],
      isV3Dock: hdr[1] === HEADER_MAGIC_V3_DOCK,
      isLegacyPam4: hdr[1] === HEADER_MAGIC_V1_PAM4,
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

  function sanitizeSlotRect(rect, maxW, maxH) {
    if (!Array.isArray(rect) || rect.length !== 4) return [0, 0, maxW, maxH];
    const rx = Math.max(0, Math.min(maxW - 1, Math.round(Number(rect[0]) || 0)));
    const ry = Math.max(0, Math.min(maxH - 1, Math.round(Number(rect[1]) || 0)));
    const rw = Math.max(8, Math.min(maxW - rx, Math.round(Number(rect[2]) || maxW)));
    const rh = Math.max(8, Math.min(maxH - ry, Math.round(Number(rect[3]) || maxH)));
    return [rx, ry, rw, rh];
  }

  async function extractVisualBlobs(canvas, visualsMeta, forceV3Dock) {
    const sx = canvas.width / LAYOUT.WIDTH;
    const sy = canvas.height / LAYOUT.HEIGHT;
    const meta = (visualsMeta && typeof visualsMeta === 'object') ? visualsMeta : {};
    const isV3 = Boolean(forceV3Dock || meta.layout === 'v3_bottom');
    const hasAvatarSlot = Boolean(meta.hasAvatarSlot);
    const hasPillSlot = Boolean(meta.hasPillSlot);

    const coverH = isV3 ? LAYOUT.COVER_H : LAYOUT.HEIGHT;
    const coverBlob = await cropRegionToBlob(
      canvas,
      LAYOUT.COVER_X * sx, 0, LAYOUT.COVER_W * sx, coverH * sy,
      LAYOUT.COVER_W, coverH,
      'image/jpeg', 0.92
    );

    const avX = isV3 ? LAYOUT.AVATAR_X : LAYOUT.LEGACY_AVATAR_X;
    const avY = isV3 ? LAYOUT.AVATAR_Y : LAYOUT.LEGACY_VISUAL_Y;
    const avW = isV3 ? LAYOUT.AVATAR_W : LAYOUT.LEGACY_AVATAR_W;
    const avH = isV3 ? LAYOUT.AVATAR_H : LAYOUT.LEGACY_VISUAL_H;

    const plX = isV3 ? LAYOUT.PILL_X : LAYOUT.LEGACY_PILL_X;
    const plY = isV3 ? LAYOUT.PILL_Y : LAYOUT.LEGACY_VISUAL_Y;
    const plW = isV3 ? LAYOUT.PILL_W : LAYOUT.LEGACY_PILL_W;
    const plH = isV3 ? LAYOUT.PILL_H : LAYOUT.LEGACY_VISUAL_H;

    let avatarBlob = null;
    if (hasAvatarSlot) {
      const ar = sanitizeSlotRect(meta.avatarRect, avW, avH);
      const outScale = isV3 ? 1.5 : 2;
      avatarBlob = await cropRegionToBlob(
        canvas,
        (avX + ar[0]) * sx, (avY + ar[1]) * sy, ar[2] * sx, ar[3] * sy,
        Math.max(16, Math.round(ar[2] * outScale)), Math.max(16, Math.round(ar[3] * outScale)),
        'image/jpeg', 0.92
      );
    } else {
      avatarBlob = coverBlob;
    }

    let pillBlob = null;
    if (hasPillSlot) {
      const pr = sanitizeSlotRect(meta.pillRect, plW, plH);
      const outScale = isV3 ? 1.5 : 2;
      pillBlob = await cropRegionToBlob(
        canvas,
        (plX + pr[0]) * sx, (plY + pr[1]) * sy, pr[2] * sx, pr[3] * sy,
        Math.max(16, Math.round(pr[2] * outScale)), Math.max(16, Math.round(pr[3] * outScale)),
        'image/jpeg', 0.92
      );
    }

    return { coverBlob, avatarBlob, pillBlob };
  }

  async function tryDecodeOpticalLayout(data, w, h, sx, sy, spec) {
    const topC = sampleCalibrationCentroids(data, w, h, sx, sy, spec.topCalibY, spec.topCalibH);
    const botC = sampleCalibrationCentroids(data, w, h, sx, sy, spec.botCalibY, spec.botCalibH);
    const useTop = isValidMonotonicCentroids(topC);
    const useBot = isValidMonotonicCentroids(botC);
    if (!useTop && !useBot) return null;
    const cTop = useTop ? topC : botC;
    const cBot = useBot ? botC : topC;

    const header = decodeHeaderAtY(data, w, h, sx, sy, cTop, spec.headerY, spec.allowedMagics);
    if (!header || header.payloadLen === 0) return null;

    const hasAvatarSlot = Boolean(header.flags & FLAG_HAS_AVATAR);
    const hasPillSlot = Boolean(header.flags & FLAG_HAS_PILL);
    const hasVisualBand = hasAvatarSlot || hasPillSlot;
    const geom = header.isV3Dock
      ? getDataGeometry('v3')
      : getDataGeometry(hasVisualBand, header.isLegacyPam4);

    if (header.payloadLen > geom.netCapacity) return null;

    const numUsedBlocks = Math.ceil(header.payloadLen / LAYOUT.RS_K);
    const neededRawBytes = numUsedBlocks * LAYOUT.RS_N;
    const rawBytes = new Uint8Array(neededRawBytes);

    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const numCells = geom.numCells;
    const cols = geom.cols;
    const cell = geom.cell;
    const dataY = geom.dataY;
    const spanY = Math.max(1, spec.botCalibY - spec.topCalibY);

    if (header.isLegacyPam4) {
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

          const t = Math.max(0, Math.min(1, ((dataY + r * cell) - spec.topCalibY) / spanY));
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
    } else {
      const thTop = (cTop[0] + cTop[3]) * 0.5;
      const thBot = (cBot[0] + cBot[3]) * 0.5;
      let symIdx = 0;
      for (let bi = 0; bi < neededRawBytes; bi++) {
        let byteVal = 0;
        for (let b = 0; b < 8; b++) {
          const cellIdx = (symIdx * stride + offset) % numCells;
          const r = Math.floor(cellIdx / cols);
          const c = cellIdx % cols;

          const x0 = c * 2 * sx;
          const y0 = (dataY + r * 2) * sy;
          const luma = (
            sampleLumaAt(data, w, h, x0 + 0.35 * sx, y0 + 0.35 * sy) +
            sampleLumaAt(data, w, h, x0 + 1.65 * sx, y0 + 0.35 * sy) +
            sampleLumaAt(data, w, h, x0 + 0.35 * sx, y0 + 1.65 * sy) +
            sampleLumaAt(data, w, h, x0 + 1.65 * sx, y0 + 1.65 * sy)
          ) * 0.25;

          const t = Math.max(0, Math.min(1, ((dataY + r * 2) - spec.topCalibY) / spanY));
          const thresh = thTop + (thBot - thTop) * t;
          const bit = luma >= thresh ? 1 : 0;
          byteVal = (byteVal << 1) | bit;
          symIdx++;
        }
        rawBytes[bi] = byteVal;
      }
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
      isV3Dock: header.isV3Dock,
      payload,
      stats: {
        correctedBytes: totalCorrected,
        loreTruncated: Boolean(header.flags & FLAG_LORE_TRUNCATED),
        hasSampleRef: Boolean(header.flags & FLAG_HAS_SAMPLE_REF)
      }
    };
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

    // 1. Try current v1.3 Bottom-Dock layout (0xC3)
    const v3Res = await tryDecodeOpticalLayout(data, w, h, sx, sy, {
      topCalibY: LAYOUT.TOP_CALIB_Y,
      topCalibH: LAYOUT.TOP_CALIB_H,
      botCalibY: LAYOUT.BOT_CALIB_Y,
      botCalibH: LAYOUT.BOT_CALIB_H,
      headerY: LAYOUT.HEADER_Y,
      allowedMagics: [HEADER_MAGIC_V3_DOCK]
    });
    if (v3Res) return v3Res;

    // 2. Fallback to legacy v1.2 / v1.0 layouts (0xC2 / 0xC1)
    return tryDecodeOpticalLayout(data, w, h, sx, sy, {
      topCalibY: LAYOUT.LEGACY_TOP_CALIB_Y,
      topCalibH: LAYOUT.LEGACY_TOP_CALIB_H,
      botCalibY: LAYOUT.LEGACY_BOTTOM_Y,
      botCalibH: LAYOUT.LEGACY_BOTTOM_H,
      headerY: LAYOUT.LEGACY_HEADER_Y,
      allowedMagics: [HEADER_MAGIC_V2_BIN2, HEADER_MAGIC_V1_PAM4]
    });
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
      const visuals = canvas
        ? await extractVisualBlobs(canvas, bbckPayload.visuals || {}, false)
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

    const visuals = await extractVisualBlobs(canvas, opt.payload.visuals || {}, opt.isV3Dock);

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
