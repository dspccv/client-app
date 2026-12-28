/* ==========================================================================
   card-codec.js — BOSSBUCKET Optical Passport v1.5 (Monolithic Dark Field)
   - Geometry: 1280x1280 (100% aligned to 16x16 JPEG MCU & 8x8 DCT grid)
   - 64px Tile-Aligned Center Island (zero chopped 64x64 Truchet arcs, 16px #000000
     outer guard frame + 16px #000000 separator between Portrait & Bottom Pill):
       Preset 0 (STD):     guard [256,128,1024,1152] -> Plaque 96 + Cover 688 + 16px gap + Pill 192 (736px wide)
       Preset 1 (TALL):    guard [256, 64,1024,1216] -> Plaque 96 + Cover 816 + 16px gap + Pill 192 (736px wide)
       Preset 2 (COMPACT): guard [256,192,1024,1088] -> Plaque 112 + Cover 752 (no-pill, 736px wide)
   - Unified 4-fold Symmetric 64x64 Macro-Truchet Obsidian Field across ALL tiers
     (anti-aliased pixel-resolution Truchet ribbons + subtractive AC-only DCT-OFDM):
       Tier 0: 4-carrier AC-BPSK  (Y=[12,44], rippleRMS=3.5)  -> ~5.4-7.0 KB comp (~19-25 KB text)
       Tier 1: 8-carrier AC-BPSK  (Y=[18,50], rippleRMS=6.0)  -> ~10.9-13.9 KB comp (~37-48 KB text)
       Tier 2: 14-carrier AC-BPSK (Y=[26,58], rippleRMS=8.9)  -> ~19.4-24.6 KB comp (~66-84 KB text)
       Tier 3: 14-carrier AC-PAM4 (Y=[58,88], rippleRMS=17.3) -> ~38.8-49.2 KB comp (~132-168 KB text)
   - Invisible 4x complementary-whitened AC-BPSK Control Header (magic 0xBB 0xC5) blended
     into outer 32px top/bottom Truchet arcs + 128 joint-OLS channel pilots + RS(255,223)
     soft-erasure decoding + pure achromatic monochrome obsidian (Cb=Cr=0, Display P3 safe).
   - Lossless PNG ancillary chunks: `bbCk` (full payload), `bbAv` (original avatar), `bbPl` (original pill)
   - Backward-compatible decoder: reads v1.5 (0xC5), v1.4 (0xC4), v1.3 (0xC3),
     v1.2 (0xC2), v1.0 (0xC1) plus lossless `bbCk` PNG chunk + SillyTavern `ccv3`.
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
  const HEADER_MAGIC_V3_DOCK = 0xC3; // Legacy v1.3 2x2 Left Spine + Bottom Dock
  const HEADER_MAGIC_V4_SPIRAL = 0xC4; // Legacy v1.4 Dual-Rail Spiral + Adaptive DCT-OFDM
  const HEADER_MAGIC_V5_MONO = 0xC5;   // Current v1.5 Monolithic Dark Field + Tight Center Island

  const FLAG_HAS_AVATAR = 1 << 0;
  const FLAG_HAS_PILL = 1 << 1;
  const FLAG_LORE_TRUNCATED = 1 << 2;
  const FLAG_HAS_SAMPLE_REF = 1 << 3;
  const FLAG_PACKED_V4 = 1 << 4;

  // Legacy v1.4 tier IDs
  const TIER_DOT_4X4 = 0;
  const TIER_BAR_4X2 = 1;
  const TIER_OFDM_20 = 2;
  const TIER_OFDM_30 = 3;

  // Current v1.5 unified Truchet AC-OFDM tier IDs (internal only)
  const TIER_V5_BPSK4 = 0;
  const TIER_V5_BPSK8 = 1;
  const TIER_V5_BPSK14 = 2;
  const TIER_V5_PAM4_28 = 3;

  const V4_TIER_LABELS = Object.freeze([
    '4x4 Dot-Matrix',
    '4x2 Micro-Bar',
    'DCT-OFDM-20',
    'DCT-OFDM-30'
  ]);

  const TIER_LABELS = Object.freeze([
    'Truchet-4',
    'Truchet-8',
    'Truchet-14',
    'Truchet-28'
  ]);

  const V5_PRESET_STD = 0;
  const V5_PRESET_TALL = 1;
  const V5_PRESET_COMPACT = 2;

  // Guard boundaries strictly divisible by 64px (exact 64x64 Truchet tile grid, zero sliced arcs);
  // interior elements strictly divisible by 16px MCU with a clean 16px black gap above the pill banner.
  const V5_PRESETS = Object.freeze([
    Object.freeze({
      id: 0,
      guard: [256, 128, 1024, 1152],
      plaque: [272, 144, 736, 96],
      coverWithPill: [272, 240, 736, 688],
      pill: [272, 944, 736, 192],
      coverNoPill: [272, 240, 736, 896]
    }),
    Object.freeze({
      id: 1,
      guard: [256, 64, 1024, 1216],
      plaque: [272, 80, 736, 96],
      coverWithPill: [272, 176, 736, 816],
      pill: [272, 1008, 736, 192],
      coverNoPill: [272, 176, 736, 1024]
    }),
    Object.freeze({
      id: 2,
      guard: [256, 192, 1024, 1088],
      plaque: [272, 208, 736, 112],
      coverWithPill: [272, 320, 736, 752],
      pill: null,
      coverNoPill: [272, 320, 736, 752]
    })
  ]);

  const LAYOUT = Object.freeze({
    WIDTH: 1280,
    HEIGHT: 1280,

    // v1.4 Dual-Rail Spiral coordinates (every boundary multiple of 16px MCU)
    V4_RAIL_W: 288,         // 36 * 8px
    V4_LEFT_RAIL_X: 0,
    V4_RIGHT_RAIL_X: 992,   // 1280 - 288 = 124 * 8px
    V4_RAIL_BW: 36,         // 288 / 8
    V4_RAIL_BH: 160,        // 1280 / 8
    V4_RIGHT_RAIL_BX: 124,  // 992 / 8

    V4_CENTER_X: 304,       // 288 + 16px guard gap
    V4_CENTER_W: 672,       // 42 * 16px

    V4_PLAQUE_X: 304,
    V4_PLAQUE_Y: 16,
    V4_PLAQUE_W: 672,
    V4_PLAQUE_H: 112,

    V4_COVER_X: 304,
    V4_COVER_Y: 144,
    V4_COVER_W: 672,
    V4_COVER_H: 912,

    // v1.4.3 Full-width bottom Pill banner (aligned with cover x=304..976, 24px top/bottom black margins)
    V4_PILL_WIDE_X: 304,
    V4_PILL_WIDE_Y: 1080,
    V4_PILL_WIDE_W: 672,    // 42 * 16px MCU (3.82:1, matches 1200x314 Retina pill)
    V4_PILL_WIDE_H: 176,    // 11 * 16px MCU

    // v1.4.3 Corner Avatar photo badge on bottom-right of cover (MCU-aligned inner square + 8px paper frame)
    V4_BADGE_MAX_SIZE: 256, // 16 * 16px MCU (>= 228px Retina 3x on iPhone 15 Pro Max)
    V4_BADGE_FRAME: 8,      // crisp matte paper border strictly outside the extracted avatar rect
    V4_BADGE_INSET: 8,      // visible cover strip between paper frame and cover edge
    V4_BADGE_RIGHT: 960,    // 976 - 8 (inset) - 8 (frame) = 60 * 16px MCU
    V4_BADGE_BOTTOM: 1040,  // 1056 - 8 (inset) - 8 (frame) = 65 * 16px MCU

    // Legacy v1.4.2 equal-spaced dock coords (kept for backward-compatible decoding)
    V4_DOCK_X: 288,
    V4_DOCK_Y: 1056,
    V4_DOCK_W: 704,
    V4_DOCK_H: 224,
    V4_DOCK_MAX_H: 176,
    V4_DOCK_MIN_GAP: 32,
    V4_DOCK_MAX_PILL_W: 400,
    V4_DOCK_MAX_AVATAR_W: 200,

    // Legacy v1.4.0/v1.4.1 fixed dock slots (kept for backward-compatible decoding)
    V4_PILL_X: 304,
    V4_PILL_Y: 1072,
    V4_PILL_W: 464,
    V4_PILL_H: 192,

    V4_AVATAR_X: 784,       // 304 + 464 + 16px gap
    V4_AVATAR_Y: 1072,
    V4_AVATAR_W: 192,
    V4_AVATAR_H: 192,

    V4_HEADER_COPIES_PER_RAIL: 3,
    V4_HEADER_BLOCKS_PER_COPY: 20, // 20 blocks * 4 bits = 80 bits = 10 bytes
    V4_PILOT_COUNT: 128,

    // v1.5 Monolithic Dark Field header & badge geometry
    V5_HEADER_COPIES: 4,
    V5_HEADER_BLOCKS_PER_COPY: 40, // 40 blocks * 2 bits (1-of-4 argmax) = 80 bits = 10 bytes
    V5_PILOT_COUNT: 128,
    V5_BADGE_MAX_SIZE: 240,
    V5_BADGE_FRAME: 8,
    V5_BADGE_INSET: 8,
    V4_RS_N: 255,
    V4_RS_NSYM: 32,
    V4_RS_K: 223,           // 255 - 32: up to 16 hard errors or 32 soft erasures/block

    // Legacy v1.3 Bottom-Dock coordinates (kept for backward-compatible decoding)
    SPINE_W: 432,
    COVER_X: 432,
    COVER_W: 848,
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
    DATA_H: 992,
    BOT_CALIB_Y: 1040,
    BOT_CALIB_H: 16,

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

    // Legacy v1.0 / v1.2 coordinates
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

    STEALTH_LEVELS: [16, 108],
    STEALTH_CALIB_4: [16, 46, 78, 108],
    DATA_CELL: 2,
    DATA_COLS: 216,

    LEGACY_CELL: 4,
    LEGACY_COLS: 108,
    LEGACY_PAM_LEVELS: [16, 94, 172, 244],

    RS_N: 255,
    RS_NSYM: 48,
    RS_K: 207,

    INTERLEAVE_STRIDE: 7919, // Prime, coprime with 9164, 107136, 112320, 126144, 28080, 31536
    INTERLEAVE_OFFSET: 137
  });

  /* ============================ V1.4 SPIRAL + CORE BLOCK MAP ============================ */
  let _v4BlockMapCache = null;

  function buildSingleRailBlocks(mirrored) {
    const bw = LAYOUT.V4_RAIL_BW; // 36
    const bh = LAYOUT.V4_RAIL_BH; // 160
    const grid = new Uint8Array(bw * bh);
    const spiral = [];

    function addBlock(x, y, orient) {
      const idx = y * bw + x;
      if (grid[idx] !== 0) return;
      grid[idx] = 1;
      const bx = mirrored ? (bw - 1 - x) : x;
      spiral.push({ bx, by: y, orient, rail: mirrored ? 1 : 0 });
    }

    // 3 full continuous rectangular spiral turns: 16px track (2 blocks) + 8px channel (1 block)
    for (let k = 0; k < 3; k++) {
      const L = 3 * k;
      const R = bw - 1 - 3 * k;
      const T = 3 * k;
      const B = bh - 1 - 3 * k;
      const startX = (k === 0) ? (R - 5) : (R + 1);
      for (let x = startX; x >= L; x--) {
        addBlock(x, B, 'H');
        addBlock(x, B - 1, 'H');
      }
      for (let y = B - 2; y >= T; y--) {
        addBlock(L, y, 'V');
        addBlock(L + 1, y, 'V');
      }
      for (let x = L + 2; x <= R; x++) {
        addBlock(x, T, 'H');
        addBlock(x, T + 1, 'H');
      }
      for (let y = T + 2; y <= B - 3; y++) {
        addBlock(R - 1, y, 'V');
        addBlock(R, y, 'V');
      }
    }

    // Bridge from Turn 2 right arm into solid inner core
    addBlock(27, 150, 'H');
    addBlock(27, 149, 'H');

    const core = [];
    for (let y = 9; y <= 150; y++) {
      for (let x = 9; x <= 26; x++) {
        grid[y * bw + x] = 2;
        const bx = mirrored ? (bw - 1 - x) : x;
        core.push({ bx, by: y, orient: 'C', rail: mirrored ? 1 : 0 });
      }
    }

    return { spiral, core };
  }

  function getV4BlockMap() {
    if (_v4BlockMapCache) return _v4BlockMapCache;

    const left = buildSingleRailBlocks(false);
    const right = buildSingleRailBlocks(true);
    const rxOff = LAYOUT.V4_RIGHT_RAIL_BX; // 124

    const hdrPerRail = LAYOUT.V4_HEADER_COPIES_PER_RAIL * LAYOUT.V4_HEADER_BLOCKS_PER_COPY; // 60
    const headerLeft = left.spiral.slice(0, hdrPerRail).map((b) => ({
      bx: b.bx, lbx: b.bx, by: b.by, orient: b.orient, rail: 0
    }));
    const headerRight = right.spiral.slice(0, hdrPerRail).map((b) => ({
      bx: b.bx + rxOff, lbx: b.bx, by: b.by, orient: b.orient, rail: 1
    }));

    const allData = [];
    for (let i = hdrPerRail; i < left.spiral.length; i++) {
      const b = left.spiral[i];
      allData.push({ bx: b.bx, lbx: b.bx, by: b.by, orient: b.orient, rail: 0 });
    }
    for (let i = 0; i < left.core.length; i++) {
      const b = left.core[i];
      allData.push({ bx: b.bx, lbx: b.bx, by: b.by, orient: b.orient, rail: 0 });
    }
    for (let i = hdrPerRail; i < right.spiral.length; i++) {
      const b = right.spiral[i];
      allData.push({ bx: b.bx + rxOff, lbx: b.bx, by: b.by, orient: b.orient, rail: 1 });
    }
    for (let i = 0; i < right.core.length; i++) {
      const b = right.core[i];
      allData.push({ bx: b.bx + rxOff, lbx: b.bx, by: b.by, orient: b.orient, rail: 1 });
    }

    const pilotCount = LAYOUT.V4_PILOT_COUNT;
    const pilotMask = new Uint8Array(allData.length);
    for (let i = 0; i < pilotCount; i++) {
      const idx = Math.round((i * (allData.length - 1)) / (pilotCount - 1));
      pilotMask[idx] = 1;
    }

    const pilotBlocks = [];
    const payloadBlocks = [];
    for (let i = 0; i < allData.length; i++) {
      if (pilotMask[i]) pilotBlocks.push(allData[i]);
      else payloadBlocks.push(allData[i]);
    }

    _v4BlockMapCache = {
      headerLeft,
      headerRight,
      pilotBlocks,
      payloadBlocks,
      totalActiveBlocks: headerLeft.length + headerRight.length + allData.length
    };
    return _v4BlockMapCache;
  }

  function getV4TierSpec(tier) {
    const map = getV4BlockMap();
    const numBlocksAvail = map.payloadBlocks.length; // 9164
    let bitsPerBlock = 30;
    if (tier === TIER_DOT_4X4) bitsPerBlock = 4;
    else if (tier === TIER_BAR_4X2) bitsPerBlock = 8;
    else if (tier === TIER_OFDM_20) bitsPerBlock = 20;
    else bitsPerBlock = 30;

    const rawBytes = Math.floor((numBlocksAvail * bitsPerBlock) / 8);
    const numRsBlocks = Math.floor(rawBytes / LAYOUT.V4_RS_N);
    const netCapacity = numRsBlocks * LAYOUT.V4_RS_K;

    return {
      tier,
      label: V4_TIER_LABELS[tier] || V4_TIER_LABELS[TIER_OFDM_30],
      bitsPerBlock,
      payloadBlocks: numBlocksAvail,
      rawBytes,
      numBlocks: numRsBlocks,
      netCapacity,
      rsN: LAYOUT.V4_RS_N,
      rsK: LAYOUT.V4_RS_K,
      rsNsym: LAYOUT.V4_RS_NSYM
    };
  }

  /* ============================ V1.5 MONOLITHIC BLOCK MAP ============================ */
  const _v5BlockMapCache = {};
  let _v5HeaderBlocksCache = null;

  function getV5HeaderBlocks() {
    if (_v5HeaderBlocksCache) return _v5HeaderBlocksCache;
    const pool = [];
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 160; x++) pool.push({ bx: x, by: y });
    }
    for (let y = 156; y < 160; y++) {
      for (let x = 0; x < 160; x++) pool.push({ bx: x, by: y });
    }
    const totalHdr = LAYOUT.V5_HEADER_COPIES * LAYOUT.V5_HEADER_BLOCKS_PER_COPY; // 160
    const out = new Array(totalHdr);
    for (let i = 0; i < totalHdr; i++) {
      const idx = Math.round((i * (pool.length - 1)) / (totalHdr - 1));
      out[i] = pool[idx];
    }
    _v5HeaderBlocksCache = out;
    return out;
  }

  function getV5PresetSpec(presetId) {
    const id = Number(presetId) | 0;
    return V5_PRESETS[id] || V5_PRESETS[V5_PRESET_STD];
  }

  function selectV5Preset(coverImg, hasPillSlot) {
    const sw = coverImg ? (coverImg.naturalWidth || coverImg.width || 0) : 0;
    const sh = coverImg ? (coverImg.naturalHeight || coverImg.height || 0) : 0;
    const isPortrait = sw > 0 && sh > 0 && (sw / sh) <= 0.88;
    if (hasPillSlot) {
      return isPortrait ? V5_PRESET_TALL : V5_PRESET_STD;
    }
    return isPortrait ? V5_PRESET_STD : V5_PRESET_COMPACT;
  }

  function getV5BlockMap(presetId) {
    const spec = getV5PresetSpec(presetId);
    if (_v5BlockMapCache[spec.id]) return _v5BlockMapCache[spec.id];

    const headerBlocks = getV5HeaderBlocks();
    const hdrMask = new Uint8Array(160 * 160);
    for (let i = 0; i < headerBlocks.length; i++) {
      hdrMask[headerBlocks[i].by * 160 + headerBlocks[i].bx] = 1;
    }

    const gx0 = spec.guard[0] >>> 3;
    const gy0 = spec.guard[1] >>> 3;
    const gx1 = spec.guard[2] >>> 3;
    const gy1 = spec.guard[3] >>> 3;

    const allData = [];
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        if (x >= gx0 && x < gx1 && y >= gy0 && y < gy1) continue;
        if (hdrMask[y * 160 + x]) continue;
        allData.push({ bx: x, by: y });
      }
    }

    const pilotCount = LAYOUT.V5_PILOT_COUNT;
    const pilotMask = new Uint8Array(allData.length);
    for (let i = 0; i < pilotCount; i++) {
      const idx = Math.round((i * (allData.length - 1)) / (pilotCount - 1));
      pilotMask[idx] = 1;
    }

    const pilotBlocks = [];
    const payloadBlocks = [];
    for (let i = 0; i < allData.length; i++) {
      if (pilotMask[i]) pilotBlocks.push(allData[i]);
      else payloadBlocks.push(allData[i]);
    }

    const built = {
      preset: spec.id,
      headerBlocks,
      pilotBlocks,
      payloadBlocks,
      totalActiveBlocks: headerBlocks.length + allData.length
    };
    _v5BlockMapCache[spec.id] = built;
    return built;
  }

  function getV5TierSpec(tier, presetId) {
    const map = getV5BlockMap(presetId);
    const numBlocksAvail = map.payloadBlocks.length;
    let bitsPerBlock = 28;
    if (tier === TIER_V5_BPSK4) bitsPerBlock = 4;
    else if (tier === TIER_V5_BPSK8) bitsPerBlock = 8;
    else if (tier === TIER_V5_BPSK14) bitsPerBlock = 14;
    else bitsPerBlock = 28;

    const rawBytes = Math.floor((numBlocksAvail * bitsPerBlock) / 8);
    const numRsBlocks = Math.floor(rawBytes / LAYOUT.V4_RS_N);
    const netCapacity = numRsBlocks * LAYOUT.V4_RS_K;

    return {
      tier,
      preset: map.preset,
      label: TIER_LABELS[tier] || TIER_LABELS[TIER_V5_PAM4_28],
      bitsPerBlock,
      payloadBlocks: numBlocksAvail,
      rawBytes,
      numBlocks: numRsBlocks,
      netCapacity,
      rsN: LAYOUT.V4_RS_N,
      rsK: LAYOUT.V4_RS_K,
      rsNsym: LAYOUT.V4_RS_NSYM
    };
  }

  function selectBestV5Tier(compressedLen, presetId) {
    for (let t = TIER_V5_BPSK4; t <= TIER_V5_PAM4_28; t++) {
      const spec = getV5TierSpec(t, presetId);
      if (compressedLen <= spec.netCapacity) return spec;
    }
    return null;
  }

  function getDataGeometry(modeOrHasVisual, legacyPam4Flag) {
    if (modeOrHasVisual === 'v5' || modeOrHasVisual === undefined) {
      const maxSpec = getV5TierSpec(TIER_V5_PAM4_28, V5_PRESET_STD);
      return {
        version: 'v5',
        preset: maxSpec.preset,
        tier: maxSpec.tier,
        bitsPerBlock: maxSpec.bitsPerBlock,
        payloadBlocks: maxSpec.payloadBlocks,
        rawBytes: maxSpec.rawBytes,
        numBlocks: maxSpec.numBlocks,
        netCapacity: maxSpec.netCapacity,
        rsN: maxSpec.rsN,
        rsK: maxSpec.rsK,
        rsNsym: maxSpec.rsNsym
      };
    }

    if (modeOrHasVisual === 'v4') {
      const maxSpec = getV4TierSpec(TIER_OFDM_30);
      return {
        version: 'v4',
        tier: maxSpec.tier,
        bitsPerBlock: maxSpec.bitsPerBlock,
        payloadBlocks: maxSpec.payloadBlocks,
        rawBytes: maxSpec.rawBytes,
        numBlocks: maxSpec.numBlocks,
        netCapacity: maxSpec.netCapacity,
        rsN: maxSpec.rsN,
        rsK: maxSpec.rsK,
        rsNsym: maxSpec.rsNsym
      };
    }

    if (modeOrHasVisual === 'v3') {
      const dataY = LAYOUT.DATA_Y;
      const dataH = LAYOUT.DATA_H;
      const cell = LAYOUT.DATA_CELL;
      const cols = LAYOUT.DATA_COLS;
      const rows = Math.floor(dataH / cell);
      const numCells = cols * rows;
      const rawBytes = Math.floor(numCells / 8);
      const numBlocks = Math.floor(rawBytes / LAYOUT.RS_N);
      const netCapacity = numBlocks * LAYOUT.RS_K;
      return { dataY, dataH, cell, rows, cols, numCells, rawBytes, numBlocks, netCapacity, bitsPerCell: 1 };
    }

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

  /* ============================ GF(256) REED-SOLOMON + ERASURES ============================ */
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

  const RS_GEN_CACHE = {};
  function getRsGen(nsym) {
    if (RS_GEN_CACHE[nsym]) return RS_GEN_CACHE[nsym];
    let g = new Uint8Array([1]);
    for (let i = 0; i < nsym; i++) {
      g = gfPolyMulHigh(g, new Uint8Array([1, GF_EXP[i]]));
    }
    RS_GEN_CACHE[nsym] = g;
    return g;
  }

  function rsEncodeBlock(data, nsymOpt) {
    const nsym = nsymOpt || LAYOUT.RS_NSYM;
    const gen = getRsGen(nsym);
    const out = new Uint8Array(data.length + nsym);
    out.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = out[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j++) {
          out[i + j] ^= gfMul(gen[j], coef);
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

  function rsDecodeBlock(codeword, nsymOpt, erasePosOpt) {
    const nsym = nsymOpt || LAYOUT.RS_NSYM;
    const msg = new Uint8Array(codeword);
    const n = msg.length;
    const { synd, hasError } = rsCalcSyndromes(msg, nsym);
    if (!hasError) {
      return { data: msg.subarray(0, n - nsym), corrected: 0 };
    }

    const epos = [];
    if (Array.isArray(erasePosOpt) && erasePosOpt.length > 0) {
      const seen = new Uint8Array(n);
      for (let i = 0; i < erasePosOpt.length; i++) {
        const p = erasePosOpt[i] | 0;
        if (p >= 0 && p < n && !seen[p]) {
          seen[p] = 1;
          epos.push(p);
        }
      }
    }
    if (epos.length > nsym) return null;

    let gamma = [1];
    for (let idx = 0; idx < epos.length; idx++) {
      const power = n - 1 - epos[idx];
      const Xi = GF_EXP[power % 255];
      const nxt = new Array(gamma.length + 1).fill(0);
      for (let i = 0; i < gamma.length; i++) {
        nxt[i] ^= gamma[i];
        nxt[i + 1] ^= gfMul(gamma[i], Xi);
      }
      gamma = nxt;
    }

    const fsynd = new Uint8Array(nsym);
    for (let i = 0; i < nsym; i++) {
      let s = 0;
      const lim = Math.min(gamma.length, i + 1);
      for (let j = 0; j < lim; j++) {
        s ^= gfMul(gamma[j], synd[i - j]);
      }
      fsynd[i] = s;
    }

    let errLoc = [1];
    let oldLoc = [1];
    const syndShift = epos.length;
    for (let i = 0; i < nsym - syndShift; i++) {
      const K = i + syndShift;
      let delta = fsynd[K];
      for (let j = 1; j < errLoc.length; j++) {
        delta ^= gfMul(errLoc[j], fsynd[K - j]);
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
    if (errs * 2 + epos.length > nsym) return null;

    const totalLoc = new Array(errLoc.length + gamma.length - 1).fill(0);
    for (let i = 0; i < errLoc.length; i++) {
      if (!errLoc[i]) continue;
      for (let j = 0; j < gamma.length; j++) {
        if (gamma[j]) totalLoc[i + j] ^= gfMul(errLoc[i], gamma[j]);
      }
    }

    const allPos = [];
    const xList = [];
    for (let p = 0; p < n; p++) {
      const power = n - 1 - p;
      const xInv = GF_EXP[(255 - power) % 255];
      if (gfPolyEvalLow(totalLoc, xInv) === 0) {
        allPos.push(p);
        xList.push(GF_EXP[power % 255]);
      }
    }
    if (allPos.length !== errs + epos.length) return null;

    const omega = new Uint8Array(nsym);
    for (let i = 0; i < nsym; i++) {
      let s = 0;
      const lim = Math.min(totalLoc.length, i + 1);
      for (let j = 0; j < lim; j++) {
        s ^= gfMul(totalLoc[j], synd[i - j]);
      }
      omega[i] = s;
    }

    const lamPrime = [];
    for (let i = 1; i < totalLoc.length; i++) {
      lamPrime.push((i & 1) ? totalLoc[i] : 0);
    }

    for (let idx = 0; idx < allPos.length; idx++) {
      const Xi = xList[idx];
      const XiInv = gfInv(Xi);
      const num = gfMul(Xi, gfPolyEvalLow(omega, XiInv));
      const den = gfPolyEvalLow(lamPrime, XiInv);
      if (den === 0) return null;
      msg[allPos[idx]] ^= gfDiv(num, den);
    }

    if (rsCalcSyndromes(msg, nsym).hasError) return null;
    return { data: msg.subarray(0, n - nsym), corrected: allPos.length };
  }

  function rsDecodeWithSoftErasures(codeword, reliability, nsym) {
    const hard = rsDecodeBlock(codeword, nsym, null);
    if (hard) return hard;
    if (!reliability || reliability.length !== codeword.length) return null;

    const order = new Array(codeword.length);
    for (let i = 0; i < codeword.length; i++) order[i] = i;
    order.sort((a, b) => reliability[a] - reliability[b]);

    const trials = [8, 14, 20, 26, Math.min(nsym, 30)];
    for (let ti = 0; ti < trials.length; ti++) {
      const k = trials[ti];
      if (k > nsym) continue;
      const attempt = rsDecodeBlock(codeword, nsym, order.slice(0, k));
      if (attempt) return attempt;
    }
    return null;
  }

  /* ============================ WHITENING MASK ============================ */
  function makeWhiteningMask(length) {
    const mask = new Uint8Array(length);
    let s = 0x9E3779B9 >>> 0;
    for (let i = 0; i < length; i++) {
      s ^= (s << 13) >>> 0;
      s ^= (s >>> 17) >>> 0;
      s ^= (s << 5) >>> 0;
      mask[i] = (s >>> 24) & 0xFF;
    }
    return mask;
  }

  /* ============================ COMPRESSION & V4 PRE-FILTER ============================ */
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

  function foldCyrillicUtf8(u8) {
    const out = [];
    const n = u8.length;
    for (let i = 0; i < n; ) {
      const b = u8[i];
      if (b === 0xD0 && i + 1 < n && u8[i + 1] >= 0x80 && u8[i + 1] <= 0xBF) {
        out.push(u8[i + 1]);
        i += 2;
      } else if (b === 0xD1 && i + 1 < n && u8[i + 1] >= 0x80 && u8[i + 1] <= 0xBF) {
        out.push(u8[i + 1] + 0x40);
        i += 2;
      } else if (b >= 0x7F) {
        out.push(0x7F, b);
        i += 1;
      } else {
        out.push(b);
        i += 1;
      }
    }
    return new Uint8Array(out);
  }

  function unfoldCyrillicUtf8(u8) {
    const out = [];
    const n = u8.length;
    for (let i = 0; i < n; ) {
      const b = u8[i];
      if (b === 0x7F) {
        if (i + 1 >= n) throw new Error('Truncated Cyrillic escape');
        out.push(u8[i + 1]);
        i += 2;
      } else if (b >= 0x80 && b <= 0xBF) {
        out.push(0xD0, b);
        i += 1;
      } else if (b >= 0xC0) {
        out.push(0xD1, b - 0x40);
        i += 1;
      } else {
        out.push(b);
        i += 1;
      }
    }
    return new Uint8Array(out);
  }

  function packPayloadBinaryV4(payload) {
    const clone = clonePayloadShallow(payload);
    let loreRaw = '';
    if (clone.lore && typeof clone.lore.rawSource === 'string' && clone.lore.rawSource.length > 0) {
      loreRaw = clone.lore.rawSource;
      delete clone.lore.rawSource;
    }
    let instRaw = '';
    if (clone.persona && typeof clone.persona.instructions === 'string' && clone.persona.instructions.length > 0) {
      instRaw = clone.persona.instructions;
      delete clone.persona.instructions;
    }
    const jsonBytes = foldCyrillicUtf8(textEncoder.encode(JSON.stringify(clone)));
    const instBytes = instRaw ? foldCyrillicUtf8(textEncoder.encode(instRaw)) : new Uint8Array(0);
    const loreBytes = loreRaw ? foldCyrillicUtf8(textEncoder.encode(loreRaw)) : new Uint8Array(0);

    const total = 13 + jsonBytes.length + instBytes.length + loreBytes.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    out[0] = 0x01;
    dv.setUint32(1, jsonBytes.length, false);
    dv.setUint32(5, instBytes.length, false);
    dv.setUint32(9, loreBytes.length, false);
    let off = 13;
    out.set(jsonBytes, off); off += jsonBytes.length;
    if (instBytes.length > 0) { out.set(instBytes, off); off += instBytes.length; }
    if (loreBytes.length > 0) { out.set(loreBytes, off); }
    return out;
  }

  function unpackPayloadBinaryV4(buf) {
    if (!buf || buf.length < 13 || buf[0] !== 0x01) {
      throw new Error('Invalid V4 packed container');
    }
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const jsonLen = dv.getUint32(1, false);
    const instLen = dv.getUint32(5, false);
    const loreLen = dv.getUint32(9, false);
    if (13 + jsonLen + instLen + loreLen > buf.length) {
      throw new Error('Truncated V4 packed container');
    }
    let off = 13;
    const jsonU8 = unfoldCyrillicUtf8(buf.subarray(off, off + jsonLen));
    off += jsonLen;
    const payload = JSON.parse(textDecoder.decode(jsonU8));
    if (instLen > 0) {
      const instU8 = unfoldCyrillicUtf8(buf.subarray(off, off + instLen));
      off += instLen;
      if (!payload.persona) payload.persona = {};
      payload.persona.instructions = textDecoder.decode(instU8);
    }
    if (loreLen > 0) {
      const loreU8 = unfoldCyrillicUtf8(buf.subarray(off, off + loreLen));
      if (!payload.lore) payload.lore = { enabled: true };
      payload.lore.rawSource = textDecoder.decode(loreU8);
    }
    return payload;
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

  // Pack a data:image/...;base64,... string into a raw lossless PNG ancillary chunk ([mimeLen][mimeAscii][bytes])
  function encodeVisualDataUrlChunk(dataUrl) {
    if (typeof dataUrl !== 'string') return null;
    const m = dataUrl.trim().match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!m) return null;
    const mime = m[1].toLowerCase().slice(0, 60);
    try {
      const bin = atob(m[2].replace(/\s+/g, ''));
      if (!bin.length || bin.length > 1600000) return null;
      const mimeBytes = textEncoder.encode(mime);
      const out = new Uint8Array(1 + mimeBytes.length + bin.length);
      out[0] = mimeBytes.length & 0xFF;
      out.set(mimeBytes, 1);
      const off = 1 + mimeBytes.length;
      for (let i = 0; i < bin.length; i++) {
        out[off + i] = bin.charCodeAt(i) & 0xFF;
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  function decodeVisualChunkToBlob(chunkBytes) {
    if (!chunkBytes || chunkBytes.length < 16) return null;
    const mimeLen = chunkBytes[0];
    if (!mimeLen || mimeLen > 64 || 1 + mimeLen >= chunkBytes.length) return null;
    const mime = textDecoder.decode(chunkBytes.subarray(1, 1 + mimeLen));
    if (!/^image\/[a-z0-9.+-]+$/i.test(mime)) return null;
    return new Blob([chunkBytes.subarray(1 + mimeLen)], { type: mime });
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
        return m ? { name: m, reasoning: cleanString(persona.selfHostReasoning || '') } : null;
      }
      if (persona.customApiEnabled) {
        const m = cleanString(persona.customApiModel).trim();
        return m ? { name: m, reasoning: cleanString(persona.customApiReasoning || '') } : null;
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
    const normText = (v) => cleanString(v).replace(/\r\n/g, '\n').trim();
    const defTsp = normText(cfg.DEFAULT_GEMINI_TTS_SYSTEM_PROMPT);
    const defVd = normText(cfg.DEFAULT_GEMINI_VOICE_DIRECTION);
    const defFo = normText(cfg.DEFAULT_FISH_PROMPTED_TAGGING);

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

    const tsp = normText(rawTagPack.ttsSystemPrompt);
    if (tsp !== defTsp) out.ttsSystemPrompt = tsp;

    const vd = normText(rawTagPack.voiceDirection);
    if (vd !== defVd) out.voiceDirection = vd;

    const fo = normText(rawTagPack.fishOverride);
    if (rawTagPack.fishOverrideEnabled) {
      out.fishOverrideEnabled = true;
    } else if (fo === '') {
      out.fishOverrideEnabled = false;
    }
    if (fo !== defFo) out.fishOverride = fo;

    return Object.keys(out).length > 0 ? out : undefined;
  }

  function sanitizeVoiceForExport(voicePreset, sampleRefs) {
    if (!voicePreset || typeof voicePreset !== 'object') return null;
    const core = APP.core;
    const norm = core && typeof core.normalizeVoicePreset === 'function'
      ? core.normalizeVoicePreset(voicePreset, voicePreset)
      : voicePreset;

    const shModel = cleanString(norm.selfHostModel).trim();
    const shVoice = cleanString(norm.selfHostVoice).trim();
    const caModel = cleanString(norm.customApiModel).trim();
    const caVoice = cleanString(norm.customApiVoice).trim();

    let effTts = '';
    if (norm.customModelEnabled && norm.selfHostEnabled) {
      effTts = shModel;
    } else if (norm.customModelEnabled && norm.customApiEnabled) {
      effTts = caModel;
    } else if (cleanString(norm.ttsId).trim()) {
      effTts = cleanString(norm.ttsId).trim();
    } else if (cleanString(norm.voiceId).trim()) {
      effTts = 'fish-audio/s2.1-pro';
    }

    let effVoice = cleanString(norm.voice || 'Puck');
    if (norm.customModelEnabled) {
      if (norm.selfHostEnabled && shVoice) {
        effVoice = shVoice;
      } else if (norm.customApiEnabled && caVoice) {
        effVoice = caVoice;
      }
    }

    const settings = {
      ttsId: effTts,
      voice: effVoice,
      speed: typeof norm.speed === 'number' ? norm.speed : 1.0,
      pitch: typeof norm.pitch === 'number' ? norm.pitch : 1.0
    };
    if (shModel) settings.selfHostModel = shModel;
    if (shVoice) settings.selfHostVoice = shVoice;
    if (caModel) settings.customApiModel = caModel;
    if (caVoice) settings.customApiVoice = caVoice;

    if (typeof norm.serverSpeed === 'number' && norm.serverSpeed !== 1.0) settings.serverSpeed = norm.serverSpeed;
    if (cleanString(norm.voiceId).trim()) settings.voiceId = cleanString(norm.voiceId).trim();
    if (cleanString(norm.sampleTranscript).trim()) settings.sampleTranscript = cleanString(norm.sampleTranscript);
    if (norm.temperature !== undefined && norm.temperature !== 1.0) settings.temperature = norm.temperature;
    if (norm.topP !== undefined && norm.topP !== 0.95) settings.topP = norm.topP;
    if (norm.topK !== undefined && norm.topK !== 40) settings.topK = norm.topK;
    if (norm.seed !== null && norm.seed !== undefined) settings.seed = norm.seed;
    if (norm.morphId && norm.morphId !== 'off') settings.morphId = norm.morphId;
    const dspPresets = (APP.cfg && Array.isArray(APP.cfg.DSP_PRESETS)) ? APP.cfg.DSP_PRESETS : [];
    const activeDspPreset = norm.dspPreset || 'studio';
    const preObj = dspPresets.find((p) => p && p.id === activeDspPreset) || null;
    const presetDefDeEss = (preObj && typeof preObj.deEss === 'number') ? preObj.deEss : 36;

    if (norm.dspFilter) settings.dspFilter = true;
    // Always preserve explicit dspPreset when Preamp is enabled or non-studio so core.js legacy heuristics never hijack studio -> room/asmr
    if (norm.dspFilter || activeDspPreset !== 'studio') settings.dspPreset = activeDspPreset;
    if (norm.dspWeight !== undefined && norm.dspWeight !== 56) settings.dspWeight = norm.dspWeight;
    if (norm.dspPresence !== undefined && norm.dspPresence !== 54) settings.dspPresence = norm.dspPresence;
    if (norm.dspSpace !== undefined && norm.dspSpace !== 0) settings.dspSpace = norm.dspSpace;
    if (norm.dspDeEss !== undefined && norm.dspDeEss !== presetDefDeEss) settings.dspDeEss = norm.dspDeEss;
    if (norm.dspBreath !== undefined && norm.dspBreath !== 0) settings.dspBreath = norm.dspBreath;
    if (norm.dspEqBody !== undefined && Math.abs(Number(norm.dspEqBody) || 0) >= 0.05) settings.dspEqBody = norm.dspEqBody;
    if (norm.dspEqMud !== undefined && Math.abs(Number(norm.dspEqMud) || 0) >= 0.05) settings.dspEqMud = norm.dspEqMud;
    if (norm.dspEqFocus !== undefined && Math.abs(Number(norm.dspEqFocus) || 0) >= 0.05) settings.dspEqFocus = norm.dspEqFocus;
    if (norm.dspEqAir !== undefined && Math.abs(Number(norm.dspEqAir) || 0) >= 0.05) settings.dspEqAir = norm.dspEqAir;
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
    if (cleanString(p.hardRules).trim()) {
      const hrMax = (APP.cfg && APP.cfg.CHAT_MEMORY_LIMITS && APP.cfg.CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
      personaExport.hardRules = cleanString(p.hardRules).replace(/\r\n/g, '\n').slice(0, hrMax);
    }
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

    // Preserve Self-Host / Custom API model names (strictly zero URLs & zero API keys; switches remain Off on import)
    const shModel = cleanString(p.selfHostModel).trim();
    const shManualModel = cleanString(p.selfHostManualModel).trim();
    const shReason = cleanString(p.selfHostReasoning).trim();
    if (shModel) personaExport.selfHostModel = shModel;
    if (shManualModel) personaExport.selfHostManualModel = shManualModel;
    if ((shModel || shManualModel) && shReason) personaExport.selfHostReasoning = shReason;

    const caModel = cleanString(p.customApiModel).trim();
    const caReason = cleanString(p.customApiReasoning).trim();
    if (caModel) personaExport.customApiModel = caModel;
    if (caModel && caReason) personaExport.customApiReasoning = caReason;

    if (p.aiHistoryAccess && p.aiHistoryAccess !== 'read_write') personaExport.aiHistoryAccess = cleanString(p.aiHistoryAccess);
    if (p.aiPersonaAccess && p.aiPersonaAccess !== 'read') personaExport.aiPersonaAccess = cleanString(p.aiPersonaAccess);
    if (p.ttsSpeechMode && p.ttsSpeechMode !== 'all') personaExport.ttsSpeechMode = cleanString(p.ttsSpeechMode);
    const normRingHex = (core && typeof core.normalizeHexColor === 'function')
      ? core.normalizeHexColor(p.hfRingColor)
      : cleanString(p.hfRingColor).trim();
    if (normRingHex) personaExport.hfRingColor = normRingHex;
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
        layout: 'v5_mono',
        preset: o.preset !== undefined ? (Number(o.preset) | 0) : (o.hasPillSlot ? V5_PRESET_STD : V5_PRESET_COMPACT),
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

  function clonePayloadShallow(p) {
    return JSON.parse(JSON.stringify(p));
  }

  async function compressPayloadOptimal(payload) {
    const jsonBytes = textEncoder.encode(JSON.stringify(payload));
    const plainComp = await deflateRaw(jsonBytes);
    try {
      const packedRaw = packPayloadBinaryV4(payload);
      const packedComp = await deflateRaw(packedRaw);
      if (packedComp.length < plainComp.length) {
        return { rawBytes: jsonBytes.length, compressed: packedComp, isPackedV4: true };
      }
    } catch (_) {
      // fallback to plain deflate
    }
    return { rawBytes: jsonBytes.length, compressed: plainComp, isPackedV4: false };
  }

  async function fitPayloadToOptical(fullPayload, opts) {
    const o = opts || {};
    const vis = fullPayload && fullPayload.visuals;
    const presetId = o.preset !== undefined
      ? (Number(o.preset) | 0)
      : (vis && vis.preset !== undefined
        ? (Number(vis.preset) | 0)
        : (vis && vis.hasPillSlot === false ? V5_PRESET_COMPACT : V5_PRESET_STD));
    const maxSpec = getV5TierSpec(TIER_V5_PAM4_28, presetId);
    const maxCap = maxSpec.netCapacity;
    const fullComp = await compressPayloadOptimal(fullPayload);
    const totalBlocks = (fullPayload.lore && fullPayload.lore.rawSource)
      ? splitLoreBlocks(fullPayload.lore.rawSource).length
      : 0;

    function buildResult(optPayload, compObj, loreTruncated, keptLoreBlocks) {
      const tierSpec = selectBestV5Tier(compObj.compressed.length, presetId) || maxSpec;
      return {
        opticalPayload: optPayload,
        compressed: compObj.compressed,
        isPackedV4: Boolean(compObj.isPackedV4),
        preset: presetId,
        tier: tierSpec.tier,
        tierLabel: tierSpec.label,
        rawBytes: fullComp.rawBytes,
        compressedBytes: compObj.compressed.length,
        capacityBytes: maxCap,
        tierCapacityBytes: tierSpec.netCapacity,
        fillPercent: Math.min(100, Math.round((compObj.compressed.length / maxCap) * 100)),
        loreTruncated,
        opticalOverflow: false,
        totalLoreBlocks: totalBlocks,
        keptLoreBlocks
      };
    }

    if (fullComp.compressed.length <= maxCap) {
      return buildResult(fullPayload, fullComp, false, totalBlocks);
    }

    let working = clonePayloadShallow(fullPayload);
    if (working.persona && working.persona.cardMeta && working.persona.cardMeta.creatorNotes) {
      delete working.persona.cardMeta.creatorNotes;
      const c1 = await compressPayloadOptimal(working);
      if (c1.compressed.length <= maxCap) {
        return buildResult(working, c1, true, totalBlocks);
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
      const zeroComp = await compressPayloadOptimal(zeroCandidate);
      if (zeroComp.compressed.length <= maxCap) {
        let lo = 0;
        let hi = ordered.length - 1;
        let bestCount = 0;
        let bestPayload = zeroCandidate;
        let bestComp = zeroComp;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const cand = makeTrimmed(working, mid);
          const comp = await compressPayloadOptimal(cand);
          if (comp.compressed.length <= maxCap) {
            bestCount = mid;
            bestPayload = cand;
            bestComp = comp;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        return buildResult(bestPayload, bestComp, true, bestCount);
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
      const comp = await compressPayloadOptimal(working);
      if (comp.compressed.length <= maxCap) {
        return buildResult(working, comp, true, 0);
      }
    }

    return {
      opticalPayload: null,
      compressed: null,
      isPackedV4: false,
      preset: presetId,
      tier: TIER_V5_PAM4_28,
      tierLabel: TIER_LABELS[TIER_V5_PAM4_28],
      rawBytes: fullComp.rawBytes,
      compressedBytes: fullComp.compressed.length,
      capacityBytes: maxCap,
      tierCapacityBytes: maxCap,
      fillPercent: Math.round((fullComp.compressed.length / maxCap) * 100),
      loreTruncated: true,
      opticalOverflow: true,
      totalLoreBlocks: totalBlocks,
      keptLoreBlocks: 0
    };
  }

  async function measureOpticalBudget(fullPayload, opts) {
    const res = await fitPayloadToOptical(fullPayload, opts);
    return {
      rawBytes: res.rawBytes,
      compressedBytes: res.compressedBytes,
      capacityBytes: res.capacityBytes,
      tier: res.tier,
      tierLabel: res.tierLabel,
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

  /* ============================ OKLCH PURE COVER TINT ENGINE ============================ */
  function srgbToLinear(c) {
    const v = c / 255;
    return v <= 0.04045 ? (v / 12.92) : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function linearToSrgbByte(v) {
    const c = Math.max(0, Math.min(1, v));
    const s = c <= 0.0031308 ? (12.92 * c) : (1.055 * Math.pow(c, 1 / 2.4) - 0.055);
    return Math.max(0, Math.min(255, Math.round(s * 255)));
  }

  function rgbToOklch(r8, g8, b8) {
    const r = srgbToLinear(r8);
    const g = srgbToLinear(g8);
    const b = srgbToLinear(b8);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const bv = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    const C = Math.hypot(a, bv);
    let h = Math.atan2(bv, a) * (180 / Math.PI);
    if (h < 0) h += 360;
    return { L, C, h };
  }

  function oklchToRgb(L, C, hDeg) {
    const rad = hDeg * (Math.PI / 180);
    const a = C * Math.cos(rad);
    const b = C * Math.sin(rad);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bv = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
    return [linearToSrgbByte(r), linearToSrgbByte(g), linearToSrgbByte(bv)];
  }

  function parseHexRgb(hex) {
    const s = cleanString(hex).trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return [
      parseInt(s.slice(0, 2), 16),
      parseInt(s.slice(2, 4), 16),
      parseInt(s.slice(4, 6), 16)
    ];
  }

  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('');
  }

  function extractCoverTheme(coverImg, fallbackHex) {
    let bestHue = 205;
    let foundChromatic = false;
    let coverChromaP90 = 0.12;

    if (coverImg) {
      try {
        const tmp = document.createElement('canvas');
        tmp.width = 64;
        tmp.height = 64;
        const tctx = tmp.getContext('2d', { willReadFrequently: true });
        tctx.drawImage(coverImg, 0, 0, 64, 64);
        const px = tctx.getImageData(0, 0, 64, 64).data;
        tmp.width = 0;
        tmp.height = 0;

        const bins = new Float64Array(36);
        const hueSin = new Float64Array(36);
        const hueCos = new Float64Array(36);
        const chromas = [];
        let totalWeight = 0;

        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 128) continue;
          const { L, C, h } = rgbToOklch(px[i], px[i + 1], px[i + 2]);
          if (C < 0.055 || L < 0.16 || L > 0.90) continue;
          chromas.push(C);
          const midWeight = 1 - Math.abs(2 * L - 1);
          const w = C * C * (0.35 + 0.65 * midWeight);
          const bi = Math.floor(h / 10) % 36;
          bins[bi] += w;
          const rad = h * (Math.PI / 180);
          hueSin[bi] += Math.sin(rad) * w;
          hueCos[bi] += Math.cos(rad) * w;
          totalWeight += w;
        }

        if (chromas.length >= 16) {
          chromas.sort((a, b) => a - b);
          coverChromaP90 = chromas[Math.min(chromas.length - 1, Math.floor(chromas.length * 0.9))];
        }

        if (totalWeight > 0.05) {
          let maxScore = -1;
          let bestBin = 0;
          for (let b = 0; b < 36; b++) {
            const score = 0.25 * bins[(b + 35) % 36] + 0.50 * bins[b] + 0.25 * bins[(b + 1) % 36];
            if (score > maxScore) {
              maxScore = score;
              bestBin = b;
            }
          }
          const bPrev = (bestBin + 35) % 36;
          const bNext = (bestBin + 1) % 36;
          const sSum = hueSin[bPrev] * 0.5 + hueSin[bestBin] + hueSin[bNext] * 0.5;
          const cSum = hueCos[bPrev] * 0.5 + hueCos[bestBin] + hueCos[bNext] * 0.5;
          let hPeak = Math.atan2(sSum, cSum) * (180 / Math.PI);
          if (hPeak < 0) hPeak += 360;
          bestHue = hPeak;
          foundChromatic = true;
        }
      } catch (_) {
        // fallback below
      }
    }

    if (!foundChromatic && fallbackHex) {
      const fb = parseHexRgb(fallbackHex);
      if (fb) {
        const ok = rgbToOklch(fb[0], fb[1], fb[2]);
        if (ok.C >= 0.04) {
          bestHue = ok.h;
          coverChromaP90 = Math.max(coverChromaP90, ok.C);
          foundChromatic = true;
        }
      }
    }

    if (bestHue >= 85 && bestHue <= 115) {
      bestHue = bestHue - 12;
    }

    // Adaptive chroma plateau (18..31 in YCbCr units — midpoint between v1.4.3 muted & v1.4.4 vivid)
    const chromaNorm = Math.max(0, Math.min(1, (coverChromaP90 - 0.06) / 0.16));
    const chromaTarget = foundChromatic ? (18.0 + 13.0 * chromaNorm) : 18.0;

    const accRgb = oklchToRgb(0.74, 0.13 + 0.025 * chromaNorm, bestHue);
    const accentHex = rgbToHex(accRgb[0], accRgb[1], accRgb[2]);

    // Extract unit YCbCr chromatic direction for bestHue (normalized by max(|cb|, |cr|))
    const tintRgb = oklchToRgb(0.56, 0.135, bestHue);
    const rawCb = -0.168736 * tintRgb[0] - 0.331264 * tintRgb[1] + 0.500000 * tintRgb[2];
    const rawCr = +0.500000 * tintRgb[0] - 0.418688 * tintRgb[1] - 0.081312 * tintRgb[2];
    const maxRaw = Math.max(Math.abs(rawCb), Math.abs(rawCr), 1e-6);
    const uCb = rawCb / maxRaw;
    const uCr = rawCr / maxRaw;

    // Precompute exact sRGB bicone slopes so yToTintedRgb holds flat chroma across midtones
    // (zero 4:2:0 gradient, zero RGB clipping, pure DC shift under BT.601/BT.709 mismatch)
    const dR = 1.402 * uCr;
    const dG = -0.344136 * uCb - 0.714136 * uCr;
    const dB = 1.772 * uCb;
    const maxPos = Math.max(1e-6, dR, dG, dB);
    const maxNeg = Math.max(1e-6, -dR, -dG, -dB);

    return {
      cb: uCb * chromaTarget,
      cr: uCr * chromaTarget,
      uCb,
      uCr,
      chromaTarget,
      maxPos,
      maxNeg,
      accentHex,
      hueDeg: bestHue
    };
  }

  function yToTintedRgb(yVal, theme, outRgb, outOffset) {
    const y = yVal < 0 ? 0 : (yVal > 255 ? 255 : yVal);
    let c = theme ? theme.chromaTarget : 0;
    if (c <= 0) {
      const v = Math.round(y);
      outRgb[outOffset] = v;
      outRgb[outOffset + 1] = v;
      outRgb[outOffset + 2] = v;
      outRgb[outOffset + 3] = 255;
      return;
    }
    const cHi = (251 - y) / theme.maxPos;
    const cLo = (y - 4) / theme.maxNeg;
    if (cHi < c) c = cHi;
    if (cLo < c) c = cLo;
    if (c < 0) c = 0;

    const cb = theme.uCb * c;
    const cr = theme.uCr * c;
    const r = Math.round(y + 1.402 * cr);
    const g = Math.round(y - 0.344136 * cb - 0.714136 * cr);
    const b = Math.round(y + 1.772 * cb);
    outRgb[outOffset] = r < 0 ? 0 : (r > 255 ? 255 : r);
    outRgb[outOffset + 1] = g < 0 ? 0 : (g > 255 ? 255 : g);
    outRgb[outOffset + 2] = b < 0 ? 0 : (b > 255 ? 255 : b);
    outRgb[outOffset + 3] = 255;
  }

  /* ============================ 8x8 DCT-OFDM ENGINE ============================ */
  const DCT_C = new Float64Array(64);
  const DCT_CT = new Float64Array(64);
  (function initDctBasis() {
    for (let u = 0; u < 8; u++) {
      const alpha = u === 0 ? Math.sqrt(1 / 8) : Math.sqrt(2 / 8);
      for (let x = 0; x < 8; x++) {
        const val = alpha * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
        DCT_C[u * 8 + x] = val;
        DCT_CT[x * 8 + u] = val;
      }
    }
  })();

  const _dctTmp = new Float64Array(64);
  function dct2Block(src64, dst64) {
    for (let i = 0; i < 8; i++) {
      const rowOff = i * 8;
      for (let j = 0; j < 8; j++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) {
          sum += DCT_C[rowOff + k] * src64[k * 8 + j];
        }
        _dctTmp[rowOff + j] = sum;
      }
    }
    for (let i = 0; i < 8; i++) {
      const rowOff = i * 8;
      for (let j = 0; j < 8; j++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) {
          sum += _dctTmp[rowOff + k] * DCT_CT[k * 8 + j];
        }
        dst64[rowOff + j] = sum;
      }
    }
  }

  function idct2Block(coeff64, dst64) {
    for (let i = 0; i < 8; i++) {
      const rowOff = i * 8;
      for (let j = 0; j < 8; j++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) {
          sum += DCT_CT[rowOff + k] * coeff64[k * 8 + j];
        }
        _dctTmp[rowOff + j] = sum;
      }
    }
    for (let i = 0; i < 8; i++) {
      const rowOff = i * 8;
      for (let j = 0; j < 8; j++) {
        let sum = 0;
        for (let k = 0; k < 8; k++) {
          sum += _dctTmp[rowOff + k] * DCT_C[k * 8 + j];
        }
        dst64[rowOff + j] = sum;
      }
    }
  }

  const OFDM_FREQS_20 = [0, 1, 8, 2, 9, 16, 3, 10, 17, 24];
  const OFDM_FREQS_30 = [0, 1, 8, 2, 9, 16, 3, 10, 17, 24, 4, 11, 18, 25, 32];
  const PAM4_ENCODE = [-3.0, -1.0, 3.0, 1.0];

  function getOfdmParams(tier) {
    if (tier === TIER_OFDM_20) {
      return { freqs: OFDM_FREQS_20, stepAc: 20.0, stepDc: 42.0, yMid: 96.0 };
    }
    return { freqs: OFDM_FREQS_30, stepAc: 18.0, stepDc: 40.0, yMid: 104.0 };
  }

  // Pure achromatic monochrome obsidian theme (Cb=Cr=0): invariant under Display P3, BT.601/709 & 4:2:0 JPEG
  function makeDarkFieldTheme() {
    return {
      cb: 0,
      cr: 0,
      uCb: 0,
      uCr: 0,
      chromaTarget: 0,
      maxPos: 1,
      maxNeg: 1,
      accentHex: '#8e9196',
      hueDeg: 0
    };
  }

  /* ---- Unified 64x64 4-fold Symmetric Macro-Truchet + Subtractive AC-OFDM (v1.5) ---- */
  const V5_AC_FREQS_4  = [1, 8, 2, 9];
  const V5_AC_FREQS_8  = [1, 8, 2, 9, 16, 3, 10, 17];
  const V5_AC_FREQS_14 = [1, 8, 2, 9, 16, 3, 10, 17, 24, 4, 11, 18, 25, 32];
  const V5_HDR_FREQS   = [2, 16]; // (0,2) and (2,0) — 2 bits/block, low Truchet energy, high Q55 survival
  const V5_HDR_COPY_MASKS = [
    [0xA5, 0x5A, 0x3C, 0xC3, 0x69, 0x96, 0x55, 0xAA, 0xF0, 0x0F],
    [0x5A, 0xA5, 0xC3, 0x3C, 0x96, 0x69, 0xAA, 0x55, 0x0F, 0xF0], // bitwise complement of copy 0
    [0x9C, 0x63, 0xE1, 0x1E, 0x4B, 0xB4, 0x72, 0x8D, 0x39, 0xC6],
    [0x63, 0x9C, 0x1E, 0xE1, 0xB4, 0x4B, 0x8D, 0x72, 0xC6, 0x39]  // bitwise complement of copy 2
  ];

  let _v5TruchetLutCache = null;

  function getV5TruchetLut() {
    if (_v5TruchetLutCache) return _v5TruchetLutCache;
    const TILE = 64;
    const r = TILE * 0.5;
    const hw = 3.0;     // 6.0px ribbon core width
    const feather = 3.5; // smooth cosine edge (zero aliasing under JPEG & resize)
    const masks = [new Float32Array(TILE * TILE), new Float32Array(TILE * TILE)];
    const dcts = [new Float32Array(64 * 64), new Float32Array(64 * 64)];
    const blk64 = new Float64Array(64);
    const out64 = new Float64Array(64);

    for (let o = 0; o < 2; o++) {
      const m = masks[o];
      for (let ly = 0; ly < TILE; ly++) {
        const py = ly + 0.5;
        const rowOff = ly * TILE;
        for (let lx = 0; lx < TILE; lx++) {
          const px = lx + 0.5;
          let d;
          if (o === 0) {
            const dA = Math.abs(Math.hypot(px, py) - r);
            const dB = Math.abs(Math.hypot(TILE - px, TILE - py) - r);
            d = dA < dB ? dA : dB;
          } else {
            const dA = Math.abs(Math.hypot(TILE - px, py) - r);
            const dB = Math.abs(Math.hypot(px, TILE - py) - r);
            d = dA < dB ? dA : dB;
          }
          let t = (d - hw) / feather;
          if (t < 0) t = 0;
          else if (t > 1) t = 1;
          m[rowOff + lx] = 0.5 * (1.0 + Math.cos(Math.PI * t));
        }
      }

      const dArr = dcts[o];
      for (let sy = 0; sy < 8; sy++) {
        for (let sx = 0; sx < 8; sx++) {
          for (let dy = 0; dy < 8; dy++) {
            const mRow = (sy * 8 + dy) * TILE + sx * 8;
            const bRow = dy * 8;
            for (let dx = 0; dx < 8; dx++) {
              blk64[bRow + dx] = m[mRow + dx];
            }
          }
          dct2Block(blk64, out64);
          const dstOff = (sy * 8 + sx) * 64;
          for (let k = 0; k < 64; k++) dArr[dstOff + k] = out64[k];
        }
      }
    }

    // 20x20 4-fold mirror-symmetric architectural orientation grid (seamless C1 arcs on every tile edge)
    const orient = new Uint8Array(20 * 20);
    let s = 0x42425452 >>> 0;
    for (let ty = 0; ty < 20; ty++) {
      for (let tx = 0; tx < 20; tx++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        orient[ty * 20 + tx] = (s >>> 31) & 1;
      }
    }
    for (let ty = 0; ty < 10; ty++) {
      for (let tx = 0; tx < 10; tx++) {
        const o = orient[ty * 20 + tx];
        orient[ty * 20 + (19 - tx)] = 1 - o;
        orient[(19 - ty) * 20 + tx] = 1 - o;
        orient[(19 - ty) * 20 + (19 - tx)] = o;
      }
    }

    _v5TruchetLutCache = { masks, dcts, orient };
    return _v5TruchetLutCache;
  }

  function getV5TruchetVig(bx, by) {
    const cx = (bx * 8 + 4.0 - 640.0) / 640.0;
    const cy = (by * 8 + 4.0 - 640.0) / 640.0;
    let r = Math.hypot(cx, cy) - 0.50;
    if (r < 0) r = 0;
    else if (r > 1) r = 1;
    return 1.0 - 0.16 * r;
  }

  function getV5OfdmParams(tier) {
    if (tier === TIER_V5_BPSK4) {
      return { freqs: V5_AC_FREQS_4, stepAc: 14.5, hdrStep: 21.0, yBg: 20.0, yArc: 52.0, yFloor: 2.0, yCeil: 250.0, isBpsk: true };
    }
    if (tier === TIER_V5_BPSK8) {
      return { freqs: V5_AC_FREQS_8, stepAc: 18.5, hdrStep: 21.0, yBg: 26.0, yArc: 58.0, yFloor: 2.0, yCeil: 250.0, isBpsk: true };
    }
    if (tier === TIER_V5_BPSK14) {
      return { freqs: V5_AC_FREQS_14, stepAc: 20.0, hdrStep: 22.0, yBg: 34.0, yArc: 66.0, yFloor: 2.0, yCeil: 250.0, isBpsk: true };
    }
    return { freqs: V5_AC_FREQS_14, stepAc: 16.5, hdrStep: 24.0, yBg: 62.0, yArc: 92.0, yFloor: 2.0, yCeil: 250.0, isBpsk: false };
  }

  function buildV5HeaderBytes(flags, preset, tier, payloadLen, payloadCrc) {
    const hdr = new Uint8Array(10);
    hdr[0] = HEADER_MAGIC_0;
    hdr[1] = HEADER_MAGIC_V5_MONO;
    hdr[2] = flags & 0xFF;
    hdr[3] = (((preset & 0x07) << 2) | (tier & 0x03)) & 0xFF;
    hdr[4] = (payloadLen >>> 8) & 0xFF;
    hdr[5] = payloadLen & 0xFF;
    hdr[6] = (payloadCrc >>> 8) & 0xFF;
    hdr[7] = payloadCrc & 0xFF;
    const hCrc = crc16Ccitt(hdr, 0, 8);
    hdr[8] = (hCrc >>> 8) & 0xFF;
    hdr[9] = hCrc & 0xFF;
    return hdr;
  }

  function renderTruchetAcBlock(buf, bufW, bx, by, coeff64, ofdmParams, lut) {
    const delta = new Float64Array(64);
    idct2Block(coeff64, delta);

    const o = lut.orient[(by >>> 3) * 20 + (bx >>> 3)];
    const mask = lut.masks[o];
    const sx = (bx & 7) * 8;
    const sy = (by & 7) * 8;
    const vig = getV5TruchetVig(bx, by);
    const yBg = ofdmParams.yBg;
    const ySpan = (ofdmParams.yArc - yBg) * vig;
    const yFloor = ofdmParams.yFloor;
    const yCeil = ofdmParams.yCeil;

    const px0 = bx * 8;
    const py0 = by * 8;
    for (let dy = 0; dy < 8; dy++) {
      const mRow = (sy + dy) * 64 + sx;
      const dRow = dy * 8;
      const dstRow = (py0 + dy) * bufW + px0;
      for (let dx = 0; dx < 8; dx++) {
        let yVal = yBg + ySpan * mask[mRow + dx] + delta[dRow + dx];
        if (yVal < yFloor) yVal = yFloor;
        else if (yVal > yCeil) yVal = yCeil;
        const v = Math.round(yVal);
        const off = (dstRow + dx) * 4;
        buf[off] = v;
        buf[off + 1] = v;
        buf[off + 2] = v;
        buf[off + 3] = 255;
      }
    }
  }

  function renderV5MonolithicField(ctx, compressedBytes, headerBytes10, presetId, tier) {
    const map = getV5BlockMap(presetId);
    const spec = getV5TierSpec(tier, presetId);
    const ofdmParams = getV5OfdmParams(tier);
    const lut = getV5TruchetLut();
    const rawBytes = new Uint8Array(spec.rawBytes);

    // 1. RS(255, 223) encode payload blocks
    if (compressedBytes && compressedBytes.length > 0) {
      let srcOff = 0;
      let dstOff = 0;
      const totalBlocks = Math.ceil(compressedBytes.length / LAYOUT.V4_RS_K);
      for (let b = 0; b < totalBlocks; b++) {
        const blockData = new Uint8Array(LAYOUT.V4_RS_K);
        const sliceLen = Math.min(LAYOUT.V4_RS_K, compressedBytes.length - srcOff);
        blockData.set(compressedBytes.subarray(srcOff, srcOff + sliceLen), 0);
        const encoded = rsEncodeBlock(blockData, LAYOUT.V4_RS_NSYM);
        rawBytes.set(encoded, dstOff);
        srcOff += sliceLen;
        dstOff += LAYOUT.V4_RS_N;
      }
      let s = 0x517CC1B7 >>> 0;
      for (let i = dstOff; i < rawBytes.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        rawBytes[i] = (s >>> 24) & 0xFF;
      }
    } else {
      let s = 0xA5A55A5A >>> 0;
      for (let i = 0; i < rawBytes.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        rawBytes[i] = (s >>> 24) & 0xFF;
      }
    }

    // 2. 2D Whitening XOR
    const mask = makeWhiteningMask(rawBytes.length);
    for (let i = 0; i < rawBytes.length; i++) {
      rawBytes[i] ^= mask[i];
    }

    const W = LAYOUT.WIDTH;
    const fullImg = createOpaqueBlackImageData(ctx, W, LAYOUT.HEIGHT);
    const buf = fullImg.data;
    const coeff = new Float64Array(64);

    // 3. Draw 4x complementary-whitened AC-BPSK Control Header blended seamlessly into Truchet
    const hdrBlocks = map.headerBlocks;
    const hdrStep = ofdmParams.hdrStep;
    for (let copy = 0; copy < LAYOUT.V5_HEADER_COPIES; copy++) {
      const base = copy * LAYOUT.V5_HEADER_BLOCKS_PER_COPY;
      const cMask = V5_HDR_COPY_MASKS[copy];
      for (let bi = 0; bi < 10; bi++) {
        const byteVal = headerBytes10[bi] ^ cMask[bi];
        for (let s = 0; s < 4; s++) {
          const sym2 = (byteVal >>> (6 - s * 2)) & 3;
          const blk = hdrBlocks[base + bi * 4 + s];
          coeff.fill(0);
          coeff[V5_HDR_FREQS[0]] = ((sym2 >>> 1) & 1 ? 1.0 : -1.0) * hdrStep;
          coeff[V5_HDR_FREQS[1]] = ((sym2 & 1) ? 1.0 : -1.0) * hdrStep;
          renderTruchetAcBlock(buf, W, blk.bx, blk.by, coeff, ofdmParams, lut);
        }
      }
    }

    // 4. Draw 128 Channel Pilot Blocks on top of the same Truchet field
    const freqs = ofdmParams.freqs;
    const nCoeffs = freqs.length;
    const stepAc = ofdmParams.stepAc;
    const isBpsk = Boolean(ofdmParams.isBpsk);
    for (let pi = 0; pi < map.pilotBlocks.length; pi++) {
      const pb = map.pilotBlocks[pi];
      coeff.fill(0);
      for (let ci = 0; ci < nCoeffs; ci++) {
        const sym = isBpsk
          ? (((pi + ci * 3) & 1) ? 1.0 : -1.0)
          : PAM4_ENCODE[(pi + ci * 3) & 3];
        coeff[freqs[ci]] = sym * stepAc;
      }
      renderTruchetAcBlock(buf, W, pb.bx, pb.by, coeff, ofdmParams, lut);
    }

    // 5. Prime-Stride Interleaved Payload Rendering across the entire Truchet surround
    const numPayBlocks = map.payloadBlocks.length;
    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const totalAvailBits = rawBytes.length * 8;

    let bitCursor = 0;
    function readBits(k) {
      let val = 0;
      for (let i = 0; i < k; i++) {
        let bit = 0;
        if (bitCursor < totalAvailBits) {
          bit = (rawBytes[bitCursor >>> 3] >>> (7 - (bitCursor & 7))) & 1;
        }
        val = (val << 1) | bit;
        bitCursor++;
      }
      return val;
    }

    for (let i = 0; i < numPayBlocks; i++) {
      const bIdx = (i * stride + offset) % numPayBlocks;
      const blk = map.payloadBlocks[bIdx];
      coeff.fill(0);
      if (isBpsk) {
        for (let ci = 0; ci < nCoeffs; ci++) {
          coeff[freqs[ci]] = (readBits(1) ? 1.0 : -1.0) * stepAc;
        }
      } else {
        for (let ci = 0; ci < nCoeffs; ci++) {
          coeff[freqs[ci]] = PAM4_ENCODE[readBits(2)] * stepAc;
        }
      }
      renderTruchetAcBlock(buf, W, blk.bx, blk.by, coeff, ofdmParams, lut);
    }

    ctx.putImageData(fullImg, 0, 0);
  }

  /* ============================ V1.4 HEADER & RAIL RENDERERS ============================ */
  function buildV4HeaderBytes(flags, tier, payloadLen, payloadCrc) {
    const hdr = new Uint8Array(10);
    hdr[0] = HEADER_MAGIC_0;
    hdr[1] = HEADER_MAGIC_V4_SPIRAL;
    hdr[2] = flags & 0xFF;
    hdr[3] = tier & 0xFF;
    hdr[4] = (payloadLen >>> 8) & 0xFF;
    hdr[5] = payloadLen & 0xFF;
    hdr[6] = (payloadCrc >>> 8) & 0xFF;
    hdr[7] = payloadCrc & 0xFF;
    const hCrc = crc16Ccitt(hdr, 0, 8);
    hdr[8] = (hCrc >>> 8) & 0xFF;
    hdr[9] = hCrc & 0xFF;
    return hdr;
  }

  function renderDot4x4Block(buf, bufW, lbx, by, bits4, theme, yLo, yHi) {
    const px0 = lbx * 8;
    const py0 = by * 8;
    for (let cy = 0; cy < 2; cy++) {
      for (let cx = 0; cx < 2; cx++) {
        const bit = (bits4 >>> (3 - (cy * 2 + cx))) & 1;
        const yCell = bit ? yHi : yLo;
        for (let dy = 0; dy < 4; dy++) {
          const py = py0 + cy * 4 + dy;
          for (let dx = 0; dx < 4; dx++) {
            const px = px0 + cx * 4 + dx;
            const isSep = (dx === 3 || dy === 3);
            const off = (py * bufW + px) * 4;
            if (isSep) {
              buf[off] = 6; buf[off + 1] = 6; buf[off + 2] = 6; buf[off + 3] = 255;
            } else {
              yToTintedRgb(yCell, theme, buf, off);
            }
          }
        }
      }
    }
  }

  function renderBar4x2Block(buf, bufW, lbx, by, byteVal, orient, theme) {
    const px0 = lbx * 8;
    const py0 = by * 8;
    const yLo = 24;
    const yHi = 148;
    if (orient === 'V') {
      for (let bi = 0; bi < 8; bi++) {
        const bit = (byteVal >>> (7 - bi)) & 1;
        const yCell = bit ? yHi : yLo;
        const col = bi & 3;
        const row = bi >>> 2;
        for (let dy = 0; dy < 4; dy++) {
          const py = py0 + row * 4 + dy;
          const isSep = dy === 3;
          for (let dx = 0; dx < 2; dx++) {
            const px = px0 + col * 2 + dx;
            const off = (py * bufW + px) * 4;
            if (isSep) {
              buf[off] = 6; buf[off + 1] = 6; buf[off + 2] = 6; buf[off + 3] = 255;
            } else {
              yToTintedRgb(yCell, theme, buf, off);
            }
          }
        }
      }
    } else {
      for (let bi = 0; bi < 8; bi++) {
        const bit = (byteVal >>> (7 - bi)) & 1;
        const yCell = bit ? yHi : yLo;
        const row = bi >>> 1;
        const col = bi & 1;
        for (let dy = 0; dy < 2; dy++) {
          const py = py0 + row * 2 + dy;
          for (let dx = 0; dx < 4; dx++) {
            const px = px0 + col * 4 + dx;
            const isSep = dx === 3;
            const off = (py * bufW + px) * 4;
            if (isSep) {
              buf[off] = 6; buf[off + 1] = 6; buf[off + 2] = 6; buf[off + 3] = 255;
            } else {
              yToTintedRgb(yCell, theme, buf, off);
            }
          }
        }
      }
    }
  }

  function renderOfdmBlock(buf, bufW, lbx, by, symVec, ofdmParams, theme) {
    const coeff = new Float64Array(64);
    const blk = new Float64Array(64);
    const { freqs, stepAc, stepDc, yMid } = ofdmParams;

    coeff[0] = yMid * 8.0 + PAM4_ENCODE[symVec[0]] * stepDc;
    for (let ci = 1; ci < freqs.length; ci++) {
      coeff[freqs[ci]] = PAM4_ENCODE[symVec[ci]] * stepAc;
    }
    idct2Block(coeff, blk);

    const px0 = lbx * 8;
    const py0 = by * 8;
    for (let dy = 0; dy < 8; dy++) {
      const py = py0 + dy;
      const rowOff = dy * 8;
      for (let dx = 0; dx < 8; dx++) {
        let yVal = blk[rowOff + dx];
        if (yVal < 24) yVal = 24;
        else if (yVal > 224) yVal = 224;
        yToTintedRgb(yVal, theme, buf, (py * bufW + (px0 + dx)) * 4);
      }
    }
  }

  function createOpaqueBlackImageData(ctx, w, h) {
    const imgData = ctx.createImageData(w, h);
    const d = imgData.data;
    for (let i = 3; i < d.length; i += 4) d[i] = 255;
    return imgData;
  }

  function renderV4Rails(ctx, compressedBytes, headerBytes10, tier, theme) {
    const map = getV4BlockMap();
    const spec = getV4TierSpec(tier);
    const rawBytes = new Uint8Array(spec.rawBytes);

    // 1. RS(255, 223) encode payload blocks
    if (compressedBytes && compressedBytes.length > 0) {
      let srcOff = 0;
      let dstOff = 0;
      const totalBlocks = Math.ceil(compressedBytes.length / LAYOUT.V4_RS_K);
      for (let b = 0; b < totalBlocks; b++) {
        const blockData = new Uint8Array(LAYOUT.V4_RS_K);
        const sliceLen = Math.min(LAYOUT.V4_RS_K, compressedBytes.length - srcOff);
        blockData.set(compressedBytes.subarray(srcOff, srcOff + sliceLen), 0);
        const encoded = rsEncodeBlock(blockData, LAYOUT.V4_RS_NSYM);
        rawBytes.set(encoded, dstOff);
        srcOff += sliceLen;
        dstOff += LAYOUT.V4_RS_N;
      }
      let s = 0x517CC1B7 >>> 0;
      for (let i = dstOff; i < rawBytes.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        rawBytes[i] = (s >>> 24) & 0xFF;
      }
    } else {
      let s = 0xA5A55A5A >>> 0;
      for (let i = 0; i < rawBytes.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        rawBytes[i] = (s >>> 24) & 0xFF;
      }
    }

    // 2. 2D Whitening XOR
    const mask = makeWhiteningMask(rawBytes.length);
    for (let i = 0; i < rawBytes.length; i++) {
      rawBytes[i] ^= mask[i];
    }

    // Allocate two dedicated opaque #000000 288x1280 rail buffers (zero getImageData readback!)
    const railW = LAYOUT.V4_RAIL_W;
    const leftImg = createOpaqueBlackImageData(ctx, railW, LAYOUT.HEIGHT);
    const rightImg = createOpaqueBlackImageData(ctx, railW, LAYOUT.HEIGHT);
    const railBufs = [leftImg.data, rightImg.data];

    // 3. Draw 6x redundant Control Header (3 Left + 3 Right outer spiral)
    function drawHeaderCopies(blocks) {
      for (let copy = 0; copy < LAYOUT.V4_HEADER_COPIES_PER_RAIL; copy++) {
        const base = copy * LAYOUT.V4_HEADER_BLOCKS_PER_COPY;
        for (let bi = 0; bi < 10; bi++) {
          const byteVal = headerBytes10[bi];
          const hiNib = (byteVal >>> 4) & 0x0F;
          const loNib = byteVal & 0x0F;
          const b0 = blocks[base + bi * 2];
          const b1 = blocks[base + bi * 2 + 1];
          renderDot4x4Block(railBufs[b0.rail], railW, b0.lbx, b0.by, hiNib, theme, 26, 158);
          renderDot4x4Block(railBufs[b1.rail], railW, b1.lbx, b1.by, loNib, theme, 26, 158);
        }
      }
    }
    drawHeaderCopies(map.headerLeft);
    drawHeaderCopies(map.headerRight);

    // 4. Draw 128 Channel Pilot Blocks
    const isOfdm = (tier === TIER_OFDM_20 || tier === TIER_OFDM_30);
    if (isOfdm) {
      const ofdmParams = getOfdmParams(tier);
      const nCoeffs = ofdmParams.freqs.length;
      const symVec = new Uint8Array(nCoeffs);
      for (let pi = 0; pi < map.pilotBlocks.length; pi++) {
        for (let ci = 0; ci < nCoeffs; ci++) {
          symVec[ci] = (pi + ci * 3) & 3;
        }
        const pb = map.pilotBlocks[pi];
        renderOfdmBlock(railBufs[pb.rail], railW, pb.lbx, pb.by, symVec, ofdmParams, theme);
      }
    } else {
      const pilotPatterns = [0x00, 0xFF, 0xAA, 0x55];
      for (let pi = 0; pi < map.pilotBlocks.length; pi++) {
        const pb = map.pilotBlocks[pi];
        const pat = pilotPatterns[pi & 3];
        if (tier === TIER_DOT_4X4) {
          renderDot4x4Block(railBufs[pb.rail], railW, pb.lbx, pb.by, pat & 0x0F, theme, 24, 152);
        } else {
          renderBar4x2Block(railBufs[pb.rail], railW, pb.lbx, pb.by, pat, pb.orient, theme);
        }
      }
    }

    // 5. Prime-Stride Interleaved Payload Rendering across both rails
    const numPayBlocks = map.payloadBlocks.length;
    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const totalAvailBits = rawBytes.length * 8;

    let bitCursor = 0;
    function readBits(k) {
      let val = 0;
      for (let i = 0; i < k; i++) {
        let bit = 0;
        if (bitCursor < totalAvailBits) {
          bit = (rawBytes[bitCursor >>> 3] >>> (7 - (bitCursor & 7))) & 1;
        }
        val = (val << 1) | bit;
        bitCursor++;
      }
      return val;
    }

    if (tier === TIER_DOT_4X4) {
      for (let i = 0; i < numPayBlocks; i++) {
        const bIdx = (i * stride + offset) % numPayBlocks;
        const blk = map.payloadBlocks[bIdx];
        renderDot4x4Block(railBufs[blk.rail], railW, blk.lbx, blk.by, readBits(4), theme, 24, 152);
      }
    } else if (tier === TIER_BAR_4X2) {
      for (let i = 0; i < numPayBlocks; i++) {
        const bIdx = (i * stride + offset) % numPayBlocks;
        const blk = map.payloadBlocks[bIdx];
        renderBar4x2Block(railBufs[blk.rail], railW, blk.lbx, blk.by, readBits(8), blk.orient, theme);
      }
    } else {
      const ofdmParams = getOfdmParams(tier);
      const nCoeffs = ofdmParams.freqs.length;
      const symVec = new Uint8Array(nCoeffs);
      for (let i = 0; i < numPayBlocks; i++) {
        const bIdx = (i * stride + offset) % numPayBlocks;
        const blk = map.payloadBlocks[bIdx];
        for (let ci = 0; ci < nCoeffs; ci++) {
          symVec[ci] = readBits(2);
        }
        renderOfdmBlock(railBufs[blk.rail], railW, blk.lbx, blk.by, symVec, ofdmParams, theme);
      }
    }

    ctx.putImageData(leftImg, LAYOUT.V4_LEFT_RAIL_X, 0);
    ctx.putImageData(rightImg, LAYOUT.V4_RIGHT_RAIL_X, 0);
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

  /* ---- Banner-in-Cover Duplicate / Crop Detector (NCC on Luma + RGB) ---- */
  function computePatchNccRgb(covData, covW, x0, y0, tw, th, tmplRgb, tmplLuma, tmplLumaNorm, tmplRgbNorm) {
    const count = tw * th;
    let sumL = 0, sumR = 0, sumG = 0, sumB = 0;
    for (let dy = 0; dy < th; dy++) {
      let pOff = ((y0 + dy) * covW + x0) * 4;
      for (let dx = 0; dx < tw; dx++) {
        const r = covData[pOff];
        const g = covData[pOff + 1];
        const b = covData[pOff + 2];
        sumR += r; sumG += g; sumB += b;
        sumL += 0.299 * r + 0.587 * g + 0.114 * b;
        pOff += 4;
      }
    }
    const meanL = sumL / count;
    const meanR = sumR / count;
    const meanG = sumG / count;
    const meanB = sumB / count;

    let dotL = 0, normL = 0;
    let dotRgb = 0, normRgb = 0;
    let absDiff = 0;
    let ti = 0;
    const rawOff = count * 3;
    for (let dy = 0; dy < th; dy++) {
      let pOff = ((y0 + dy) * covW + x0) * 4;
      for (let dx = 0; dx < tw; dx++) {
        const r = covData[pOff];
        const g = covData[pOff + 1];
        const b = covData[pOff + 2];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const dl = l - meanL;
        const dr = r - meanR;
        const dg = g - meanG;
        const db = b - meanB;
        const t3 = ti * 3;
        dotL += dl * tmplLuma[ti];
        normL += dl * dl;
        dotRgb += dr * tmplRgb[t3] + dg * tmplRgb[t3 + 1] + db * tmplRgb[t3 + 2];
        normRgb += dr * dr + dg * dg + db * db;
        absDiff += Math.abs(r - tmplRgb[rawOff + t3]) + Math.abs(g - tmplRgb[rawOff + t3 + 1]) + Math.abs(b - tmplRgb[rawOff + t3 + 2]);
        pOff += 4;
        ti++;
      }
    }
    const lumaNcc = (normL > 1e-6 && tmplLumaNorm > 1e-6) ? (dotL / (Math.sqrt(normL) * tmplLumaNorm)) : 0;
    const rgbNcc = (normRgb > 1e-6 && tmplRgbNorm > 1e-6) ? (dotRgb / (Math.sqrt(normRgb) * tmplRgbNorm)) : 0;
    const mad = absDiff / (count * 3);
    return { lumaNcc, rgbNcc, mad };
  }

  function prepareTemplateStats(img, tw, th) {
    const c = document.createElement('canvas');
    c.width = tw;
    c.height = th;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingEnabled = true;
    cx.drawImage(img, 0, 0, tw, th);
    const px = cx.getImageData(0, 0, tw, th).data;
    c.width = 0;
    c.height = 0;

    const count = tw * th;
    let sumL = 0, sumR = 0, sumG = 0, sumB = 0;
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      sumR += px[p]; sumG += px[p + 1]; sumB += px[p + 2];
      sumL += 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
    }
    const meanL = sumL / count;
    const meanR = sumR / count;
    const meanG = sumG / count;
    const meanB = sumB / count;

    const tmplRgb = new Float64Array(count * 6);
    const tmplLuma = new Float64Array(count);
    const rawOff = count * 3;
    let normL = 0, normRgb = 0;
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      const r = px[p], g = px[p + 1], b = px[p + 2];
      const dl = (0.299 * r + 0.587 * g + 0.114 * b) - meanL;
      const dr = r - meanR, dg = g - meanG, db = b - meanB;
      tmplLuma[i] = dl;
      normL += dl * dl;
      const t3 = i * 3;
      tmplRgb[t3] = dr; tmplRgb[t3 + 1] = dg; tmplRgb[t3 + 2] = db;
      tmplRgb[rawOff + t3] = r; tmplRgb[rawOff + t3 + 1] = g; tmplRgb[rawOff + t3 + 2] = b;
      normRgb += dr * dr + dg * dg + db * db;
    }
    return { tmplRgb, tmplLuma, tmplLumaNorm: Math.sqrt(normL), tmplRgbNorm: Math.sqrt(normRgb) };
  }

  function matchPillInCover(coverImg, pillImg) {
    if (!coverImg || !pillImg) {
      return { kind: 'none', ncc: 0, rgbNcc: 0, mad: 255, cropRect: null };
    }
    const cw0 = coverImg.naturalWidth || coverImg.width || 0;
    const ch0 = coverImg.naturalHeight || coverImg.height || 0;
    const pw0 = pillImg.naturalWidth || pillImg.width || 0;
    const ph0 = pillImg.naturalHeight || pillImg.height || 0;
    if (!cw0 || !ch0 || !pw0 || !ph0) {
      return { kind: 'none', ncc: 0, rgbNcc: 0, mad: 255, cropRect: null };
    }

    const presetId = selectV5Preset(coverImg, false);
    const pSpec = getV5PresetSpec(presetId);
    const coverSlot = pSpec.coverNoPill;
    const covRatio = cw0 / ch0;
    const pilRatio = pw0 / ph0;

    // 1. Whole-image exact match check (e.g. user uploaded the banner itself as cover)
    if (Math.abs(covRatio - pilRatio) / Math.max(covRatio, pilRatio) <= 0.20) {
      const ew = 64;
      const eh = Math.max(12, Math.round(64 / pilRatio));
      const cCov = document.createElement('canvas');
      cCov.width = ew;
      cCov.height = eh;
      const ccx = cCov.getContext('2d', { willReadFrequently: true });
      ccx.imageSmoothingEnabled = true;
      ccx.drawImage(coverImg, 0, 0, ew, eh);
      const covData = ccx.getImageData(0, 0, ew, eh).data;
      cCov.width = 0;
      cCov.height = 0;

      const tStats = prepareTemplateStats(pillImg, ew, eh);
      const res = computePatchNccRgb(covData, ew, 0, 0, ew, eh, tStats.tmplRgb, tStats.tmplLuma, tStats.tmplLumaNorm, tStats.tmplRgbNorm);
      if (res.lumaNcc >= 0.88 && res.rgbNcc >= 0.86 && res.mad <= 32.0) {
        const containRect = computeContainRect(coverImg, coverSlot[2], coverSlot[3]);
        return {
          kind: 'exact',
          ncc: res.lumaNcc,
          rgbNcc: res.rgbNcc,
          mad: res.mad,
          cropRect: containRect
        };
      }
    }

    // 2. Multi-scale sub-region match inside the exact coverNoPill drawCoverFit projection
    const sw = 64;
    const sh = Math.max(16, Math.round(sw * coverSlot[3] / coverSlot[2]));
    const cProj = document.createElement('canvas');
    cProj.width = sw;
    cProj.height = sh;
    const pcx = cProj.getContext('2d', { willReadFrequently: true });
    pcx.imageSmoothingEnabled = true;
    drawCoverFit(pcx, coverImg, 0, 0, sw, sh);
    const projData = pcx.getImageData(0, 0, sw, sh).data;
    cProj.width = 0;
    cProj.height = 0;

    let bestScore = -2;
    let best = { lumaNcc: 0, rgbNcc: 0, mad: 255, nx: 0, ny: 0, nw: 1, nh: 0.25 };
    const scales = [1.0, 0.90, 0.80, 0.70, 0.60];

    for (let si = 0; si < scales.length; si++) {
      const tw = Math.max(16, Math.round(sw * scales[si]));
      const th = Math.max(6, Math.round(tw / pilRatio));
      if (tw > sw || th > sh) continue;
      const tStats = prepareTemplateStats(pillImg, tw, th);
      const stepX = tw === sw ? 1 : 2;
      for (let y = 0; y <= sh - th; y++) {
        for (let x = 0; x <= sw - tw; x += stepX) {
          const r = computePatchNccRgb(projData, sw, x, y, tw, th, tStats.tmplRgb, tStats.tmplLuma, tStats.tmplLumaNorm, tStats.tmplRgbNorm);
          const sc = 0.5 * (r.lumaNcc + r.rgbNcc);
          if (sc > bestScore) {
            bestScore = sc;
            best = { lumaNcc: r.lumaNcc, rgbNcc: r.rgbNcc, mad: r.mad, nx: x / sw, ny: y / sh, nw: tw / sw, nh: th / sh };
          }
        }
      }
    }

    if (best.lumaNcc >= 0.85 && best.rgbNcc >= 0.83 && best.mad <= 36.0) {
      const cropRect = sanitizeSlotRect([
        Math.round(best.nx * coverSlot[2]),
        Math.round(best.ny * coverSlot[3]),
        Math.round(best.nw * coverSlot[2]),
        Math.round(best.nh * coverSlot[3])
      ], coverSlot[2], coverSlot[3]);
      return {
        kind: 'crop',
        ncc: best.lumaNcc,
        rgbNcc: best.rgbNcc,
        mad: best.mad,
        cropRect
      };
    }

    return { kind: 'none', ncc: best.lumaNcc, rgbNcc: best.rgbNcc, mad: best.mad, cropRect: null };
  }

  // Center Pill & Avatar vertically and horizontally across the full bottom black field (704x224)
  // with strictly equal spacing: leftMargin == middleGap == rightMargin (or centered when solo).
  function computeV4BottomDockLayout(pillImg, avatarImg, hasPillSlot, hasAvatarSlot) {
    const dockW = LAYOUT.V4_DOCK_W;
    const dockH = LAYOUT.V4_DOCK_H;
    const maxH = LAYOUT.V4_DOCK_MAX_H;
    const minGap = LAYOUT.V4_DOCK_MIN_GAP;

    const fitSize = (img, maxW, maxHeight) => {
      const sw = img ? (img.naturalWidth || img.width || 0) : 0;
      const sh = img ? (img.naturalHeight || img.height || 0) : 0;
      if (!sw || !sh) return [Math.min(maxW, maxHeight), maxHeight];
      const scale = Math.min(maxW / sw, maxHeight / sh);
      return [
        Math.max(1, Math.min(maxW, Math.round(sw * scale))),
        Math.max(1, Math.min(maxHeight, Math.round(sh * scale)))
      ];
    };

    const hasP = Boolean(hasPillSlot && pillImg);
    const hasA = Boolean(hasAvatarSlot && avatarImg);
    if (!hasP && !hasA) return { pillRect: null, avatarRect: null };

    if (hasP && !hasA) {
      const [pw, ph] = fitSize(pillImg, dockW - 2 * minGap, maxH);
      const px = Math.round((dockW - pw) * 0.5);
      const py = Math.round((dockH - ph) * 0.5);
      return { pillRect: [px, py, pw, ph], avatarRect: null };
    }

    if (hasA && !hasP) {
      const [aw, ah] = fitSize(avatarImg, dockW - 2 * minGap, maxH);
      const ax = Math.round((dockW - aw) * 0.5);
      const ay = Math.round((dockH - ah) * 0.5);
      return { pillRect: null, avatarRect: [ax, ay, aw, ah] };
    }

    const availW = dockW - 3 * minGap;
    let [pw, ph] = fitSize(pillImg, LAYOUT.V4_DOCK_MAX_PILL_W, maxH);
    let [aw, ah] = fitSize(avatarImg, LAYOUT.V4_DOCK_MAX_AVATAR_W, maxH);
    if (pw + aw > availW) {
      const k = availW / (pw + aw);
      pw = Math.max(1, Math.round(pw * k));
      ph = Math.max(1, Math.round(ph * k));
      aw = Math.max(1, Math.round(aw * k));
      ah = Math.max(1, Math.round(ah * k));
    }

    const gap = (dockW - pw - aw) / 3;
    const px = Math.round(gap);
    const ax = Math.round(px + pw + gap);
    const py = Math.round((dockH - ph) * 0.5);
    const ay = Math.round((dockH - ah) * 0.5);
    return {
      pillRect: [px, py, pw, ph],
      avatarRect: [ax, ay, aw, ah]
    };
  }

  // Compute bottom-right avatar badge rect relative to coverRect [cx, cy, cw, ch]
  function computeV4CornerAvatarRect(avatarImg, coverRectOpt) {
    const cx = coverRectOpt ? coverRectOpt[0] : LAYOUT.V4_COVER_X;
    const cy = coverRectOpt ? coverRectOpt[1] : LAYOUT.V4_COVER_Y;
    const cw = coverRectOpt ? coverRectOpt[2] : LAYOUT.V4_COVER_W;
    const ch = coverRectOpt ? coverRectOpt[3] : LAYOUT.V4_COVER_H;
    const maxS = coverRectOpt ? Math.min(LAYOUT.V5_BADGE_MAX_SIZE, Math.floor(Math.min(cw, ch) * 0.38)) : LAYOUT.V4_BADGE_MAX_SIZE;
    const fr = LAYOUT.V4_BADGE_FRAME;
    const ins = LAYOUT.V4_BADGE_INSET;
    const sw = avatarImg ? (avatarImg.naturalWidth || avatarImg.width || 0) : 0;
    const sh = avatarImg ? (avatarImg.naturalHeight || avatarImg.height || 0) : 0;
    let aw = maxS;
    let ah = maxS;
    if (sw > 0 && sh > 0) {
      const scale = Math.min(maxS / sw, maxS / sh);
      aw = Math.max(16, Math.min(maxS, Math.round(sw * scale)));
      ah = Math.max(16, Math.min(maxS, Math.round(sh * scale)));
    }
    const absX = (cx + cw - ins - fr) - aw;
    const absY = (cy + ch - ins - fr) - ah;
    return [absX - cx, absY - cy, aw, ah];
  }

  // Draw crisp sharp-cornered photo badge on bottom-right of cover with matte paper frame
  // and drop shadow strictly clipped to the cover bounds (zero bleed onto optical field or pill).
  function drawV4CornerAvatarBadge(ctx, avatarImg, relRect, coverRectOpt) {
    if (!avatarImg || !Array.isArray(relRect) || relRect.length !== 4) return;
    const sw = avatarImg.naturalWidth || avatarImg.width || 0;
    const sh = avatarImg.naturalHeight || avatarImg.height || 0;
    if (!sw || !sh) return;

    const cx = coverRectOpt ? coverRectOpt[0] : LAYOUT.V4_COVER_X;
    const cy = coverRectOpt ? coverRectOpt[1] : LAYOUT.V4_COVER_Y;
    const cw = coverRectOpt ? coverRectOpt[2] : LAYOUT.V4_COVER_W;
    const ch = coverRectOpt ? coverRectOpt[3] : LAYOUT.V4_COVER_H;

    const ax = cx + relRect[0];
    const ay = cy + relRect[1];
    const aw = relRect[2];
    const ah = relRect[3];
    const fr = LAYOUT.V4_BADGE_FRAME;
    const fx = ax - fr;
    const fy = ay - fr;
    const fw = aw + fr * 2;
    const fh = ah + fr * 2;

    ctx.save();
    // Clip shadow strictly to cover rectangle so guard gaps & optical field remain 100% pure
    ctx.beginPath();
    ctx.rect(cx, cy, cw, ch);
    ctx.clip();

    // Matte off-white paper backing casting soft shadow onto the cover art
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetX = -4;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#F2F2F4';
    ctx.fillRect(fx, fy, fw, fh);

    // Clear shadow before drawing pure unrounded avatar pixels
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;

    ctx.fillStyle = '#000000';
    ctx.fillRect(ax, ay, aw, ah);
    ctx.drawImage(avatarImg, 0, 0, sw, sh, ax, ay, aw, ah);
    ctx.restore();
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

  const APP_VERSION_BADGE = 'v 1.10';

  function drawCoverSmart(ctx, img, dx, dy, dw, dh) {
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) return;
    ctx.fillStyle = '#000000';
    ctx.fillRect(dx, dy, dw, dh);
    const srcRatio = sw / sh;
    if (srcRatio <= 0.85) {
      drawCoverFit(ctx, img, dx, dy, dw, dh);
      return;
    }
    const rect = computeContainRect(img, dw, dh);
    ctx.drawImage(img, 0, 0, sw, sh, dx + rect[0], dy + rect[1], rect[2], rect[3]);
  }

  function drawDefaultCover(ctx, charName, accentHex, rectOpt) {
    const x = rectOpt ? rectOpt[0] : LAYOUT.V4_COVER_X;
    const y = rectOpt ? rectOpt[1] : LAYOUT.V4_COVER_Y;
    const w = rectOpt ? rectOpt[2] : LAYOUT.V4_COVER_W;
    const h = rectOpt ? rectOpt[3] : LAYOUT.V4_COVER_H;
    ctx.save();
    ctx.fillStyle = '#0B0C10';
    ctx.fillRect(x, y, w, h);

    const cx = x + w * 0.5;
    const cy = y + h * 0.47;
    const rOuter = Math.round(Math.min(w, h) * 0.25);

    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.font = '700 220px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initial = (charName || '?').trim().slice(0, 1).toUpperCase() || '?';
    ctx.fillText(initial, cx, cy + 6);

    ctx.fillStyle = accentHex || '#8e9196';
    ctx.font = '500 26px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText((charName || 'Character').slice(0, 28), cx, y + h * 0.78);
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

  function resolveLockedModelDisplayName(lockedName) {
    const raw = cleanString(lockedName).trim();
    if (!raw) return '';
    const models = (APP.chat && typeof APP.chat.getActiveModels === 'function')
      ? APP.chat.getActiveModels()
      : (APP.state && Array.isArray(APP.state.chatModels) ? APP.state.chatModels : []);
    if (Array.isArray(models)) {
      const hit = models.find((m) => m && m.id === raw);
      if (hit && hit.label) return hit.label;
    }
    return raw.includes('/') ? raw.split('/').pop() : raw;
  }

  function resolveVoiceModelDisplayName(voiceObj) {
    if (!voiceObj || typeof voiceObj !== 'object') return '';
    const ttsId = cleanString(voiceObj.ttsId || (voiceObj.settings && voiceObj.settings.ttsId)).trim();
    if (!ttsId) return '';
    const catalog = (APP.cfg && Array.isArray(APP.cfg.TTS_MODELS)) ? APP.cfg.TTS_MODELS : [];
    const found = catalog.find((m) => m && m.id === ttsId);
    if (found && found.name) return found.name;
    return ttsId.includes('/') ? ttsId.split('/').pop() : ttsId;
  }

  function drawTopBrandPlaque(ctx, payload, theme, rectOpt) {
    const x = rectOpt ? rectOpt[0] : LAYOUT.V4_PLAQUE_X;
    const y = rectOpt ? rectOpt[1] : LAYOUT.V4_PLAQUE_Y;
    const w = rectOpt ? rectOpt[2] : LAYOUT.V4_PLAQUE_W;
    const h = rectOpt ? rectOpt[3] : LAYOUT.V4_PLAQUE_H;
    const cx = x + w * 0.5;

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, y, w, h);

    const arm = 14;
    const pad = 4;
    ctx.strokeStyle = (theme && theme.accentHex) ? theme.accentHex : '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(x + pad, y + pad + arm);
    ctx.lineTo(x + pad, y + pad);
    ctx.lineTo(x + pad + arm, y + pad);

    ctx.moveTo(x + w - pad - arm, y + pad);
    ctx.lineTo(x + w - pad, y + pad);
    ctx.lineTo(x + w - pad, y + pad + arm);

    ctx.moveTo(x + pad, y + h - pad - arm);
    ctx.lineTo(x + pad, y + h - pad);
    ctx.lineTo(x + pad + arm, y + h - pad);

    ctx.moveTo(x + w - pad - arm, y + h - pad);
    ctx.lineTo(x + w - pad, y + h - pad);
    ctx.lineTo(x + w - pad, y + h - pad - arm);
    ctx.stroke();

    const pMeta = (payload && payload.persona) || {};
    const dispName = cleanString(pMeta.name || pMeta.charName || 'Character').trim();
    const lockedLabel = (pMeta.lockedModel && pMeta.lockedModel.name)
      ? resolveLockedModelDisplayName(pMeta.lockedModel.name)
      : '';
    const voiceModelLabel = resolveVoiceModelDisplayName(payload && payload.voice);
    const metaParts = [];
    if (lockedLabel) metaParts.push(lockedLabel);
    if (voiceModelLabel) metaParts.push(voiceModelLabel);
    const metaLine = metaParts.join('  ·  ');

    const rows = [{ kind: 'brand', h: 30 }];
    if (dispName) rows.push({ kind: 'persona', text: dispName, h: 26 });
    if (metaLine) rows.push({ kind: 'meta', text: metaLine, h: 18 });

    const gap = h <= 96 ? 3 : 5;
    let totalH = 0;
    for (let i = 0; i < rows.length; i++) {
      totalH += rows[i].h + (i > 0 ? gap : 0);
    }

    let curY = y + Math.round((h - totalH) * 0.5);
    const maxTextW = w - 64;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const midY = curY + row.h * 0.5;

      if (row.kind === 'brand') {
        ctx.font = '700 28px "Chakra Petch", "Google Sans Code", ui-monospace, SFMono-Regular, Menlo, monospace';
        const prevSpacing = typeof ctx.letterSpacing === 'string' ? ctx.letterSpacing : null;
        if (prevSpacing !== null) ctx.letterSpacing = '0.8px';
        const brandW = ctx.measureText('bossbucket').width;
        ctx.fillStyle = '#e3e3e3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('bossbucket', cx, midY + 1);
        if (prevSpacing !== null) ctx.letterSpacing = prevSpacing;

        ctx.font = '500 11px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
        const badgeTextW = ctx.measureText(APP_VERSION_BADGE).width;
        const pillW = Math.ceil(badgeTextW) + 12;
        const pillH = 18;
        const pillX = Math.round(cx + brandW * 0.5 + 8);
        const pillY = Math.round(midY - 12);
        if (pillX + pillW <= x + w - 20) {
          drawRoundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH * 0.5);
          ctx.fillStyle = '#1e1f24';
          ctx.fill();
          ctx.fillStyle = '#8e9196';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(APP_VERSION_BADGE, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
        }
      } else if (row.kind === 'persona') {
        ctx.font = '600 21px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = '#f1f3f6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitTextEllipsis(ctx, row.text, maxTextW), cx, midY);
      } else {
        ctx.font = '400 14px "Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = '#8e9196';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitTextEllipsis(ctx, row.text, maxTextW), cx, midY);
      }

      curY += row.h + gap;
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
    const hasPillData = Boolean(o.pillImg && o.hasPillSlot !== false);
    const coverImg = o.coverImg || o.avatarImg || null;
    const avatarInCover = Boolean(hasAvatarSlot && coverImg && coverImg === o.avatarImg);
    const pillInCover = Boolean(hasPillData && coverImg && o.pillInCover);
    const showBottomPill = Boolean(hasPillData && !pillInCover);

    const presetId = selectV5Preset(coverImg, showBottomPill);
    const pSpec = getV5PresetSpec(presetId);
    const plaqueSlot = pSpec.plaque;
    const coverSlot = (showBottomPill && pSpec.pill) ? pSpec.coverWithPill : pSpec.coverNoPill;
    const pillSlot = (showBottomPill && pSpec.pill) ? pSpec.pill : null;

    const showCornerBadge = Boolean(hasAvatarSlot && o.avatarImg && !avatarInCover);
    const avatarRect = showCornerBadge ? computeV4CornerAvatarRect(o.avatarImg, coverSlot) : null;
    const pillRect = pillSlot ? [0, 0, pillSlot[2], pillSlot[3]] : null;
    const useCoverContain = Boolean(avatarInCover || (pillInCover && o.pillCoverMode === 'exact'));
    const coverRect = useCoverContain ? computeContainRect(coverImg, coverSlot[2], coverSlot[3]) : null;

    let pillCrop = null;
    if (pillInCover) {
      if (o.pillCoverMode === 'exact' && coverRect) {
        pillCrop = coverRect;
      } else if (Array.isArray(o.pillCrop) && o.pillCrop.length === 4) {
        pillCrop = sanitizeSlotRect(o.pillCrop, coverSlot[2], coverSlot[3]);
      } else {
        const autoM = matchPillInCover(coverImg, o.pillImg);
        if (autoM && autoM.cropRect) {
          pillCrop = sanitizeSlotRect(autoM.cropRect, coverSlot[2], coverSlot[3]);
        } else {
          const defH = Math.min(coverSlot[3], Math.round(coverSlot[2] * 176 / 672));
          pillCrop = [0, Math.floor((coverSlot[3] - defH) * 0.5), coverSlot[2], defH];
        }
      }
    }

    const visualsOut = {
      layout: 'v5_mono',
      preset: presetId,
      badgeLayout: 'v4_corner',
      hasAvatarSlot,
      hasPillSlot: Boolean(pillSlot || pillInCover)
    };
    if (avatarInCover) visualsOut.avatarInCover = true;
    if (pillInCover) {
      visualsOut.pillInCover = true;
      if (pillCrop) visualsOut.pillCrop = pillCrop;
    }
    if (coverRect) visualsOut.coverRect = coverRect;
    if (avatarRect) visualsOut.avatarRect = avatarRect;
    if (pillRect) visualsOut.pillRect = pillRect;

    const payload = Object.assign({}, fullPayload, {
      visuals: visualsOut
    });

    const budget = await fitPayloadToOptical(payload, { preset: presetId });
    const theme = makeDarkFieldTheme();

    // 1. Render seamless monolithic dark optical field across the entire 1280x1280 surround
    let flags = 0;
    if (hasAvatarSlot) flags |= FLAG_HAS_AVATAR;
    if (pillSlot || pillInCover) flags |= FLAG_HAS_PILL;
    if (budget.loreTruncated) flags |= FLAG_LORE_TRUNCATED;
    if (payload.voice && Array.isArray(payload.voice.sampleRefs) && payload.voice.sampleRefs.length > 0) {
      flags |= FLAG_HAS_SAMPLE_REF;
    }
    if (budget.isPackedV4) flags |= FLAG_PACKED_V4;

    const optLen = budget.compressed ? budget.compressed.length : 0;
    const optCrc = budget.compressed ? crc16Ccitt(budget.compressed) : 0;
    const headerBytes10 = buildV5HeaderBytes(flags, presetId, budget.tier, optLen, optCrc);

    renderV5MonolithicField(ctx, budget.compressed, headerBytes10, presetId, budget.tier, theme);

    // 2. Pure #000000 16px MCU guard frame enclosing the tight central island
    const g = pSpec.guard;
    ctx.fillStyle = '#000000';
    ctx.fillRect(g[0], g[1], g[2] - g[0], g[3] - g[1]);

    // 3. Top Brand Plaque pressed tightly to the top of the portrait (0px vertical gap)
    drawTopBrandPlaque(ctx, payload, theme, plaqueSlot);

    // 4. Portrait / Main Cover (or branded monogram placeholder when no avatar/cover is set)
    if (coverImg) {
      if (useCoverContain && coverRect) {
        const sw = coverImg.naturalWidth || coverImg.width;
        const sh = coverImg.naturalHeight || coverImg.height;
        ctx.fillStyle = '#000000';
        ctx.fillRect(coverSlot[0], coverSlot[1], coverSlot[2], coverSlot[3]);
        ctx.drawImage(
          coverImg, 0, 0, sw, sh,
          coverSlot[0] + coverRect[0], coverSlot[1] + coverRect[1], coverRect[2], coverRect[3]
        );
      } else {
        drawCoverFit(ctx, coverImg, coverSlot[0], coverSlot[1], coverSlot[2], coverSlot[3]);
      }
    } else {
      drawDefaultCover(
        ctx,
        payload.persona && (payload.persona.charName || payload.persona.name),
        theme.accentHex,
        coverSlot
      );
    }

    // 4b. Bottom-right framed Avatar badge resting on cover (only when separate cover is used)
    if (showCornerBadge && avatarRect) {
      drawV4CornerAvatarBadge(ctx, o.avatarImg, avatarRect, coverSlot);
    }

    // 5. Full-width Pill Banner pressed tightly to the bottom of the portrait (0px vertical gap)
    if (pillSlot && o.pillImg) {
      drawCoverFit(ctx, o.pillImg, pillSlot[0], pillSlot[1], pillSlot[2], pillSlot[3]);
    }

    return { payload, budget, theme };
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

    const fullCompressed = await deflateRaw(textEncoder.encode(JSON.stringify(payload)));
    const chunks = [{ type: 'bbCk', data: fullCompressed }];

    // Lossless original avatar (`bbAv`) and pill (`bbPl`) binary chunks (survive AirDrop / Telegram File)
    const srcPersona = o.sourcePersona || null;
    const avDataUrl = cleanString(o.avatarDataUrl || (srcPersona && srcPersona.avatar && srcPersona.avatar.dataUrl));
    const plDataUrl = cleanString(o.pillDataUrl || (srcPersona && srcPersona.pillBg && srcPersona.pillBg.dataUrl));
    if (o.avatarImg && avDataUrl) {
      const avChunk = encodeVisualDataUrlChunk(avDataUrl);
      if (avChunk) chunks.push({ type: 'bbAv', data: avChunk });
    }
    if (o.pillImg && o.hasPillSlot !== false && plDataUrl) {
      const plChunk = encodeVisualDataUrlChunk(plDataUrl);
      if (plChunk) chunks.push({ type: 'bbPl', data: plChunk });
    }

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

  function sampleLumaBilinear(data, w, h, xf, yf) {
    const x0 = Math.max(0, Math.min(w - 1, Math.floor(xf)));
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(yf)));
    const x1 = Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, xf - x0));
    const fy = Math.max(0, Math.min(1, yf - y0));

    const p00 = (y0 * w + x0) * 4;
    const p10 = (y0 * w + x1) * 4;
    const p01 = (y1 * w + x0) * 4;
    const p11 = (y1 * w + x1) * 4;

    const l00 = 0.299 * data[p00] + 0.587 * data[p00 + 1] + 0.114 * data[p00 + 2];
    const l10 = 0.299 * data[p10] + 0.587 * data[p10 + 1] + 0.114 * data[p10 + 2];
    const l01 = 0.299 * data[p01] + 0.587 * data[p01 + 1] + 0.114 * data[p01 + 2];
    const l11 = 0.299 * data[p11] + 0.587 * data[p11 + 1] + 0.114 * data[p11 + 2];

    const top = l00 + (l10 - l00) * fx;
    const bot = l01 + (l11 - l01) * fx;
    return top + (bot - top) * fy;
  }

  function computeOtsuThreshold(samples) {
    if (!samples || samples.length === 0) return 90;
    const hist = new Uint32Array(256);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(0, Math.min(255, Math.round(samples[i])));
      hist[v]++;
    }
    const total = samples.length;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0;
    let wB = 0;
    let maxVar = -1;
    let bestT = 90;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const diff = mB - mF;
      const between = wB * wF * diff * diff;
      if (between > maxVar) {
        maxVar = between;
        bestT = t;
      }
    }
    return bestT + 0.5;
  }

  function sampleDot4x4BlockLumas(data, w, h, sx, sy, bx, by, out4) {
    const px0 = bx * 8;
    const py0 = by * 8;
    for (let cy = 0; cy < 2; cy++) {
      for (let cx = 0; cx < 2; cx++) {
        const cxBase = px0 + cx * 4;
        const cyBase = py0 + cy * 4;
        const v = (
          sampleLumaBilinear(data, w, h, (cxBase + 0.9) * sx, (cyBase + 0.9) * sy) +
          sampleLumaBilinear(data, w, h, (cxBase + 2.1) * sx, (cyBase + 0.9) * sy) +
          sampleLumaBilinear(data, w, h, (cxBase + 0.9) * sx, (cyBase + 2.1) * sy) +
          sampleLumaBilinear(data, w, h, (cxBase + 2.1) * sx, (cyBase + 2.1) * sy)
        ) * 0.25;
        out4[cy * 2 + cx] = v;
      }
    }
  }

  function sampleBar4x2BlockLumas(data, w, h, sx, sy, bx, by, orient, out8) {
    const px0 = bx * 8;
    const py0 = by * 8;
    if (orient === 'V') {
      for (let bi = 0; bi < 8; bi++) {
        const col = bi & 3;
        const row = bi >>> 2;
        const bx0 = px0 + col * 2;
        const by0 = py0 + row * 4;
        out8[bi] = (
          sampleLumaBilinear(data, w, h, (bx0 + 0.5) * sx, (by0 + 0.9) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 1.5) * sx, (by0 + 0.9) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 0.5) * sx, (by0 + 2.1) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 1.5) * sx, (by0 + 2.1) * sy)
        ) * 0.25;
      }
    } else {
      for (let bi = 0; bi < 8; bi++) {
        const row = bi >>> 1;
        const col = bi & 1;
        const bx0 = px0 + col * 4;
        const by0 = py0 + row * 2;
        out8[bi] = (
          sampleLumaBilinear(data, w, h, (bx0 + 0.9) * sx, (by0 + 0.5) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 2.1) * sx, (by0 + 0.5) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 0.9) * sx, (by0 + 1.5) * sy) +
          sampleLumaBilinear(data, w, h, (bx0 + 2.1) * sx, (by0 + 1.5) * sy)
        ) * 0.25;
      }
    }
  }

  function validateV4Header(hdr) {
    if (!hdr || hdr.length < 10) return null;
    if (hdr[0] !== HEADER_MAGIC_0 || hdr[1] !== HEADER_MAGIC_V4_SPIRAL) return null;
    const tier = hdr[3];
    if (tier > TIER_OFDM_30) return null;
    const expectedCrc = (hdr[8] << 8) | hdr[9];
    if (crc16Ccitt(hdr, 0, 8) !== expectedCrc) return null;
    return {
      flags: hdr[2],
      tier,
      payloadLen: (hdr[4] << 8) | hdr[5],
      payloadCrc: (hdr[6] << 8) | hdr[7]
    };
  }

  function decodeV4Header(data, w, h, sx, sy, map) {
    const allHdrBlocks = map.headerLeft.concat(map.headerRight);
    const lumas = new Float64Array(allHdrBlocks.length * 4);
    const tmp4 = new Float64Array(4);
    for (let i = 0; i < allHdrBlocks.length; i++) {
      sampleDot4x4BlockLumas(data, w, h, sx, sy, allHdrBlocks[i].bx, allHdrBlocks[i].by, tmp4);
      lumas[i * 4] = tmp4[0];
      lumas[i * 4 + 1] = tmp4[1];
      lumas[i * 4 + 2] = tmp4[2];
      lumas[i * 4 + 3] = tmp4[3];
    }

    const threshL = computeOtsuThreshold(lumas.subarray(0, 240));
    const threshR = computeOtsuThreshold(lumas.subarray(240, 480));

    const copies = [];
    for (let c = 0; c < 6; c++) {
      const thresh = c < 3 ? threshL : threshR;
      const bytes = new Uint8Array(10);
      const base = c * 80;
      for (let bitIdx = 0; bitIdx < 80; bitIdx++) {
        if (lumas[base + bitIdx] >= thresh) {
          bytes[bitIdx >>> 3] |= (1 << (7 - (bitIdx & 7)));
        }
      }
      copies.push(bytes);
    }

    const maj6 = new Uint8Array(10);
    for (let bi = 0; bi < 10; bi++) {
      let outB = 0;
      for (let bit = 7; bit >= 0; bit--) {
        let ones = 0;
        for (let c = 0; c < 6; c++) {
          if ((copies[c][bi] >>> bit) & 1) ones++;
        }
        if (ones >= 3) outB |= (1 << bit);
      }
      maj6[bi] = outB;
    }
    const v6 = validateV4Header(maj6);
    if (v6) return v6;

    for (let side = 0; side < 2; side++) {
      const off = side * 3;
      const maj3 = new Uint8Array(10);
      for (let bi = 0; bi < 10; bi++) {
        const a = copies[off][bi], b = copies[off + 1][bi], c = copies[off + 2][bi];
        maj3[bi] = (a & b) | (b & c) | (a & c);
      }
      const v3 = validateV4Header(maj3);
      if (v3) return v3;
    }

    for (let c = 0; c < 6; c++) {
      const vc = validateV4Header(copies[c]);
      if (vc) return vc;
    }
    return null;
  }

  function extract8x8LumaBlock(data, w, h, sx, sy, bx, by, out64) {
    const exact1to1 = (w === LAYOUT.WIDTH && h === LAYOUT.HEIGHT);
    const px0 = bx * 8;
    const py0 = by * 8;
    if (exact1to1) {
      for (let dy = 0; dy < 8; dy++) {
        const rowOff = (py0 + dy) * w + px0;
        const dstOff = dy * 8;
        for (let dx = 0; dx < 8; dx++) {
          const p = (rowOff + dx) * 4;
          out64[dstOff + dx] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        }
      }
    } else {
      for (let dy = 0; dy < 8; dy++) {
        const yf = (py0 + dy + 0.5) * sy - 0.5;
        const dstOff = dy * 8;
        for (let dx = 0; dx < 8; dx++) {
          const xf = (px0 + dx + 0.5) * sx - 0.5;
          out64[dstOff + dx] = sampleLumaBilinear(data, w, h, xf, yf);
        }
      }
    }
  }

  function solveLinear3x3(a00, a01, a02, a11, a12, a22, b0, b1, b2) {
    const M = [
      [a00, a01, a02, b0],
      [a01, a11, a12, b1],
      [a02, a12, a22, b2]
    ];
    for (let col = 0; col < 3; col++) {
      let piv = col;
      let maxV = Math.abs(M[col][col]);
      for (let r = col + 1; r < 3; r++) {
        const v = Math.abs(M[r][col]);
        if (v > maxV) { maxV = v; piv = r; }
      }
      if (maxV < 1e-9) return null;
      if (piv !== col) {
        const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp;
      }
      const div = M[col][col];
      for (let j = col; j < 4; j++) M[col][j] /= div;
      for (let r = 0; r < 3; r++) {
        if (r === col) continue;
        const f = M[r][col];
        for (let j = col; j < 4; j++) M[r][j] -= f * M[col][j];
      }
    }
    return [M[0][3], M[1][3], M[2][3]];
  }

  function getV5TruchetBlockDctCoeff(lut, bx, by, freqIdx) {
    const o = lut.orient[(by >>> 3) * 20 + (bx >>> 3)];
    const subIdx = ((by & 7) * 8 + (bx & 7)) * 64 + freqIdx;
    return getV5TruchetVig(bx, by) * lut.dcts[o][subIdx];
  }

  function validateV5Header(hdr) {
    if (!hdr || hdr.length < 10) return null;
    if (hdr[0] !== HEADER_MAGIC_0 || hdr[1] !== HEADER_MAGIC_V5_MONO) return null;
    const preset = (hdr[3] >>> 2) & 0x07;
    const tier = hdr[3] & 0x03;
    if (preset >= V5_PRESETS.length || tier > TIER_V5_PAM4_28) return null;
    const expectedCrc = (hdr[8] << 8) | hdr[9];
    if (crc16Ccitt(hdr, 0, 8) !== expectedCrc) return null;
    return {
      flags: hdr[2],
      preset,
      tier,
      payloadLen: (hdr[4] << 8) | hdr[5],
      payloadCrc: (hdr[6] << 8) | hdr[7]
    };
  }

  function decodeV5Header(data, w, h, sx, sy) {
    const hdrBlocks = getV5HeaderBlocks();
    const nHdr = hdrBlocks.length; // 160
    const lut = getV5TruchetLut();
    const blk64 = new Float64Array(64);
    const dct64 = new Float64Array(64);

    const m0 = new Float64Array(nHdr);
    const m1 = new Float64Array(nHdr);
    const y0 = new Float64Array(nHdr);
    const y1 = new Float64Array(nHdr);

    let sm0 = 0, sy0 = 0, smm0 = 0, smy0 = 0;
    let sm1 = 0, sy1 = 0, smm1 = 0, smy1 = 0;
    const f0 = V5_HDR_FREQS[0];
    const f1 = V5_HDR_FREQS[1];

    for (let i = 0; i < nHdr; i++) {
      const blk = hdrBlocks[i];
      extract8x8LumaBlock(data, w, h, sx, sy, blk.bx, blk.by, blk64);
      dct2Block(blk64, dct64);

      const mv0 = getV5TruchetBlockDctCoeff(lut, blk.bx, blk.by, f0);
      const mv1 = getV5TruchetBlockDctCoeff(lut, blk.bx, blk.by, f1);
      const yv0 = dct64[f0];
      const yv1 = dct64[f1];

      m0[i] = mv0; y0[i] = yv0;
      sm0 += mv0; sy0 += yv0; smm0 += mv0 * mv0; smy0 += mv0 * yv0;

      m1[i] = mv1; y1[i] = yv1;
      sm1 += mv1; sy1 += yv1; smm1 += mv1 * mv1; smy1 += mv1 * yv1;
    }

    const den0 = nHdr * smm0 - sm0 * sm0;
    const g0 = Math.abs(den0) > 1e-6 ? ((nHdr * smy0 - sm0 * sy0) / den0) : 0;
    const b0 = (sy0 - g0 * sm0) / nHdr;

    const den1 = nHdr * smm1 - sm1 * sm1;
    const g1 = Math.abs(den1) > 1e-6 ? ((nHdr * smy1 - sm1 * sy1) / den1) : 0;
    const b1 = (sy1 - g1 * sm1) / nHdr;

    const copies = [];
    for (let c = 0; c < LAYOUT.V5_HEADER_COPIES; c++) {
      const base = c * LAYOUT.V5_HEADER_BLOCKS_PER_COPY;
      const cMask = V5_HDR_COPY_MASKS[c];
      const bytes = new Uint8Array(10);
      for (let bi = 0; bi < 10; bi++) {
        let bVal = 0;
        for (let s = 0; s < 4; s++) {
          const idx = base + bi * 4 + s;
          const bitHi = (y0[idx] - (g0 * m0[idx] + b0)) >= 0 ? 1 : 0;
          const bitLo = (y1[idx] - (g1 * m1[idx] + b1)) >= 0 ? 1 : 0;
          bVal = (bVal << 2) | (bitHi << 1) | bitLo;
        }
        bytes[bi] = bVal ^ cMask[bi];
      }
      copies.push(bytes);
    }

    // 1. 4-copy majority vote (thresholds 3 and 2)
    for (let th = 3; th >= 2; th--) {
      const maj = new Uint8Array(10);
      for (let bi = 0; bi < 10; bi++) {
        let outB = 0;
        for (let bit = 7; bit >= 0; bit--) {
          let ones = 0;
          for (let c = 0; c < 4; c++) {
            if ((copies[c][bi] >>> bit) & 1) ones++;
          }
          if (ones >= th) outB |= (1 << bit);
        }
        maj[bi] = outB;
      }
      const vMaj = validateV5Header(maj);
      if (vMaj) return vMaj;
    }

    // 2. All 4 leave-one-out 3-copy majorities (survives complete loss of 1 edge)
    for (let skip = 0; skip < 4; skip++) {
      const idx = [];
      for (let c = 0; c < 4; c++) if (c !== skip) idx.push(c);
      const maj3 = new Uint8Array(10);
      for (let bi = 0; bi < 10; bi++) {
        const a = copies[idx[0]][bi], b = copies[idx[1]][bi], c = copies[idx[2]][bi];
        maj3[bi] = (a & b) | (b & c) | (a & c);
      }
      const v3 = validateV5Header(maj3);
      if (v3) return v3;
    }

    // 3. Individual copies fallback
    for (let c = 0; c < 4; c++) {
      const vc = validateV5Header(copies[c]);
      if (vc) return vc;
    }
    return null;
  }

  async function tryDecodeOpticalV5(data, w, h, sx, sy) {
    const header = decodeV5Header(data, w, h, sx, sy);
    if (!header || header.payloadLen === 0) return null;

    const map = getV5BlockMap(header.preset);
    const spec = getV5TierSpec(header.tier, header.preset);
    if (header.payloadLen > spec.netCapacity) return null;

    const ofdmParams = getV5OfdmParams(header.tier);
    const freqs = ofdmParams.freqs;
    const nCoeffs = freqs.length;
    const pilotN = map.pilotBlocks.length;
    const isBpsk = Boolean(ofdmParams.isBpsk);
    const lut = getV5TruchetLut();

    const numUsedBlocks = Math.ceil(header.payloadLen / LAYOUT.V4_RS_K);
    const neededRawBytes = numUsedBlocks * LAYOUT.V4_RS_N;
    const rawBytes = new Uint8Array(neededRawBytes);
    const byteRel = new Float64Array(neededRawBytes);
    byteRel.fill(1e9);

    const numPayBlocks = map.payloadBlocks.length;
    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const neededBits = neededRawBytes * 8;
    const neededPayBlocks = Math.ceil(neededBits / spec.bitsPerBlock);

    let bitCursor = 0;
    function pushBit(bit, margin) {
      if (bitCursor >= neededBits) return;
      const bi = bitCursor >>> 3;
      if (bit) rawBytes[bi] |= (1 << (7 - (bitCursor & 7)));
      if (margin < byteRel[bi]) byteRel[bi] = margin;
      bitCursor++;
    }

    // Joint 3-parameter OLS per carrier on 128 pilots: y_rx = a * x_sym + g * m_truchet + b
    const blk64 = new Float64Array(64);
    const dct64 = new Float64Array(64);
    const sumX  = new Float64Array(nCoeffs);
    const sumM  = new Float64Array(nCoeffs);
    const sumY  = new Float64Array(nCoeffs);
    const sumXX = new Float64Array(nCoeffs);
    const sumXM = new Float64Array(nCoeffs);
    const sumMM = new Float64Array(nCoeffs);
    const sumXY = new Float64Array(nCoeffs);
    const sumMY = new Float64Array(nCoeffs);

    for (let pi = 0; pi < pilotN; pi++) {
      const pb = map.pilotBlocks[pi];
      extract8x8LumaBlock(data, w, h, sx, sy, pb.bx, pb.by, blk64);
      dct2Block(blk64, dct64);
      for (let ci = 0; ci < nCoeffs; ci++) {
        const fIdx = freqs[ci];
        const x = isBpsk
          ? (((pi + ci * 3) & 1) ? 1.0 : -1.0)
          : PAM4_ENCODE[(pi + ci * 3) & 3];
        const m = getV5TruchetBlockDctCoeff(lut, pb.bx, pb.by, fIdx);
        const y = dct64[fIdx];
        sumX[ci]  += x;
        sumM[ci]  += m;
        sumY[ci]  += y;
        sumXX[ci] += x * x;
        sumXM[ci] += x * m;
        sumMM[ci] += m * m;
        sumXY[ci] += x * y;
        sumMY[ci] += m * y;
      }
    }

    const gains = new Float64Array(nCoeffs);
    const trGains = new Float64Array(nCoeffs);
    const biases = new Float64Array(nCoeffs);

    for (let ci = 0; ci < nCoeffs; ci++) {
      let sol = solveLinear3x3(
        sumXX[ci], sumXM[ci], sumX[ci],
        sumMM[ci], sumM[ci], pilotN,
        sumXY[ci], sumMY[ci], sumY[ci]
      );
      if (!sol) {
        const den = pilotN * sumXX[ci] - sumX[ci] * sumX[ci];
        if (Math.abs(den) < 1e-6) return null;
        const a2 = (pilotN * sumXY[ci] - sumX[ci] * sumY[ci]) / den;
        const b2 = (sumY[ci] - a2 * sumX[ci]) / pilotN;
        sol = [a2, 0.0, b2];
      }
      if (Math.abs(sol[0]) < 2.0) return null;
      gains[ci] = sol[0];
      trGains[ci] = sol[1];
      biases[ci] = sol[2];
    }

    for (let i = 0; i < neededPayBlocks; i++) {
      const bIdx = (i * stride + offset) % numPayBlocks;
      const blk = map.payloadBlocks[bIdx];
      extract8x8LumaBlock(data, w, h, sx, sy, blk.bx, blk.by, blk64);
      dct2Block(blk64, dct64);
      for (let ci = 0; ci < nCoeffs; ci++) {
        const fIdx = freqs[ci];
        const m = getV5TruchetBlockDctCoeff(lut, blk.bx, blk.by, fIdx);
        const norm = (dct64[fIdx] - trGains[ci] * m - biases[ci]) / gains[ci];
        if (isBpsk) {
          pushBit(norm >= 0 ? 1 : 0, Math.abs(norm));
        } else {
          const b1 = norm >= 0 ? 1 : 0;
          const m1 = Math.abs(norm);
          const b0 = m1 < 2.0 ? 1 : 0;
          const m0 = Math.abs(m1 - 2.0);
          pushBit(b1, m1);
          pushBit(b0, m0);
        }
      }
    }

    const mask = makeWhiteningMask(neededRawBytes);
    for (let i = 0; i < neededRawBytes; i++) {
      rawBytes[i] ^= mask[i];
    }

    const compressed = new Uint8Array(header.payloadLen);
    let totalCorrected = 0;
    let dstOff = 0;
    for (let b = 0; b < numUsedBlocks; b++) {
      const cw = rawBytes.subarray(b * LAYOUT.V4_RS_N, (b + 1) * LAYOUT.V4_RS_N);
      const rel = byteRel.subarray(b * LAYOUT.V4_RS_N, (b + 1) * LAYOUT.V4_RS_N);
      const dec = rsDecodeWithSoftErasures(cw, rel, LAYOUT.V4_RS_NSYM);
      if (!dec) return null;
      totalCorrected += dec.corrected;
      const take = Math.min(LAYOUT.V4_RS_K, header.payloadLen - dstOff);
      compressed.set(dec.data.subarray(0, take), dstOff);
      dstOff += take;
    }

    if (crc16Ccitt(compressed) !== header.payloadCrc) return null;
    const inflated = await inflateRaw(compressed);
    const payload = (header.flags & FLAG_PACKED_V4)
      ? unpackPayloadBinaryV4(inflated)
      : JSON.parse(textDecoder.decode(inflated));

    if (!payload || payload.v !== FORMAT_VERSION || !payload.persona) return null;

    return {
      source: 'optical',
      layoutMode: 'v5_mono',
      payload,
      stats: {
        correctedBytes: totalCorrected,
        preset: header.preset,
        tier: header.tier,
        tierLabel: TIER_LABELS[header.tier] || '',
        loreTruncated: Boolean(header.flags & FLAG_LORE_TRUNCATED),
        hasSampleRef: Boolean(header.flags & FLAG_HAS_SAMPLE_REF)
      }
    };
  }

  async function tryDecodeOpticalV4(data, w, h, sx, sy) {
    const map = getV4BlockMap();
    const header = decodeV4Header(data, w, h, sx, sy, map);
    if (!header || header.payloadLen === 0) return null;

    const spec = getV4TierSpec(header.tier);
    if (header.payloadLen > spec.netCapacity) return null;

    const numUsedBlocks = Math.ceil(header.payloadLen / LAYOUT.V4_RS_K);
    const neededRawBytes = numUsedBlocks * LAYOUT.V4_RS_N;
    const rawBytes = new Uint8Array(neededRawBytes);
    const byteRel = new Float64Array(neededRawBytes);
    byteRel.fill(1e9);

    const numPayBlocks = map.payloadBlocks.length;
    const stride = LAYOUT.INTERLEAVE_STRIDE;
    const offset = LAYOUT.INTERLEAVE_OFFSET;
    const neededBits = neededRawBytes * 8;
    const neededPayBlocks = Math.ceil(neededBits / spec.bitsPerBlock);

    let bitCursor = 0;
    function pushBit(bit, margin) {
      if (bitCursor >= neededBits) return;
      const bi = bitCursor >>> 3;
      if (bit) rawBytes[bi] |= (1 << (7 - (bitCursor & 7)));
      if (margin < byteRel[bi]) byteRel[bi] = margin;
      bitCursor++;
    }

    if (header.tier === TIER_DOT_4X4 || header.tier === TIER_BAR_4X2) {
      const pilotSamples = [];
      const tmp4 = new Float64Array(4);
      const tmp8 = new Float64Array(8);
      for (let pi = 0; pi < map.pilotBlocks.length; pi++) {
        const pb = map.pilotBlocks[pi];
        if (header.tier === TIER_DOT_4X4) {
          sampleDot4x4BlockLumas(data, w, h, sx, sy, pb.bx, pb.by, tmp4);
          for (let k = 0; k < 4; k++) pilotSamples.push(tmp4[k]);
        } else {
          sampleBar4x2BlockLumas(data, w, h, sx, sy, pb.bx, pb.by, pb.orient, tmp8);
          for (let k = 0; k < 8; k++) pilotSamples.push(tmp8[k]);
        }
      }
      const thresh = computeOtsuThreshold(pilotSamples);

      for (let i = 0; i < neededPayBlocks; i++) {
        const bIdx = (i * stride + offset) % numPayBlocks;
        const blk = map.payloadBlocks[bIdx];
        if (header.tier === TIER_DOT_4X4) {
          sampleDot4x4BlockLumas(data, w, h, sx, sy, blk.bx, blk.by, tmp4);
          for (let k = 0; k < 4; k++) {
            const diff = tmp4[k] - thresh;
            pushBit(diff >= 0 ? 1 : 0, Math.abs(diff));
          }
        } else {
          sampleBar4x2BlockLumas(data, w, h, sx, sy, blk.bx, blk.by, blk.orient, tmp8);
          for (let k = 0; k < 8; k++) {
            const diff = tmp8[k] - thresh;
            pushBit(diff >= 0 ? 1 : 0, Math.abs(diff));
          }
        }
      }
    } else {
      const ofdmParams = getOfdmParams(header.tier);
      const freqs = ofdmParams.freqs;
      const nCoeffs = freqs.length;
      const pilotN = map.pilotBlocks.length;

      const blk64 = new Float64Array(64);
      const dct64 = new Float64Array(64);

      const sumX = new Float64Array(nCoeffs);
      const sumY = new Float64Array(nCoeffs);
      const sumXX = new Float64Array(nCoeffs);
      const sumXY = new Float64Array(nCoeffs);

      for (let pi = 0; pi < pilotN; pi++) {
        const pb = map.pilotBlocks[pi];
        extract8x8LumaBlock(data, w, h, sx, sy, pb.bx, pb.by, blk64);
        dct2Block(blk64, dct64);
        for (let ci = 0; ci < nCoeffs; ci++) {
          const x = PAM4_ENCODE[(pi + ci * 3) & 3];
          const y = dct64[freqs[ci]];
          sumX[ci] += x;
          sumY[ci] += y;
          sumXX[ci] += x * x;
          sumXY[ci] += x * y;
        }
      }

      const gains = new Float64Array(nCoeffs);
      const biases = new Float64Array(nCoeffs);
      for (let ci = 0; ci < nCoeffs; ci++) {
        const denom = pilotN * sumXX[ci] - sumX[ci] * sumX[ci];
        if (Math.abs(denom) < 1e-6) return null;
        const a = (pilotN * sumXY[ci] - sumX[ci] * sumY[ci]) / denom;
        const b = (sumY[ci] - a * sumX[ci]) / pilotN;
        if (Math.abs(a) < 2.0) return null;
        gains[ci] = a;
        biases[ci] = b;
      }

      for (let i = 0; i < neededPayBlocks; i++) {
        const bIdx = (i * stride + offset) % numPayBlocks;
        const blk = map.payloadBlocks[bIdx];
        extract8x8LumaBlock(data, w, h, sx, sy, blk.bx, blk.by, blk64);
        dct2Block(blk64, dct64);
        for (let ci = 0; ci < nCoeffs; ci++) {
          const norm = (dct64[freqs[ci]] - biases[ci]) / gains[ci];
          const b1 = norm >= 0 ? 1 : 0;
          const m1 = Math.abs(norm);
          const b0 = m1 < 2.0 ? 1 : 0;
          const m0 = Math.abs(m1 - 2.0);
          pushBit(b1, m1);
          pushBit(b0, m0);
        }
      }
    }

    const mask = makeWhiteningMask(neededRawBytes);
    for (let i = 0; i < neededRawBytes; i++) {
      rawBytes[i] ^= mask[i];
    }

    const compressed = new Uint8Array(header.payloadLen);
    let totalCorrected = 0;
    let dstOff = 0;
    for (let b = 0; b < numUsedBlocks; b++) {
      const cw = rawBytes.subarray(b * LAYOUT.V4_RS_N, (b + 1) * LAYOUT.V4_RS_N);
      const rel = byteRel.subarray(b * LAYOUT.V4_RS_N, (b + 1) * LAYOUT.V4_RS_N);
      const dec = rsDecodeWithSoftErasures(cw, rel, LAYOUT.V4_RS_NSYM);
      if (!dec) return null;
      totalCorrected += dec.corrected;
      const take = Math.min(LAYOUT.V4_RS_K, header.payloadLen - dstOff);
      compressed.set(dec.data.subarray(0, take), dstOff);
      dstOff += take;
    }

    if (crc16Ccitt(compressed) !== header.payloadCrc) return null;
    const inflated = await inflateRaw(compressed);
    const payload = (header.flags & FLAG_PACKED_V4)
      ? unpackPayloadBinaryV4(inflated)
      : JSON.parse(textDecoder.decode(inflated));

    if (!payload || payload.v !== FORMAT_VERSION || !payload.persona) return null;

    return {
      source: 'optical',
      layoutMode: 'v4_spiral',
      payload,
      stats: {
        correctedBytes: totalCorrected,
        tier: header.tier,
        tierLabel: V4_TIER_LABELS[header.tier] || '',
        loreTruncated: Boolean(header.flags & FLAG_LORE_TRUNCATED),
        hasSampleRef: Boolean(header.flags & FLAG_HAS_SAMPLE_REF)
      }
    };
  }

  /* ============================ LEGACY V1.0-V1.3 DECODER ============================ */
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

  async function tryDecodeOpticalLegacy(data, w, h, sx, sy, spec) {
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
      const dec = rsDecodeBlock(cw, LAYOUT.RS_NSYM, null);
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
      layoutMode: header.isV3Dock ? 'v3_bottom' : 'legacy',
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

    const v5Res = await tryDecodeOpticalV5(data, w, h, sx, sy);
    if (v5Res) return v5Res;

    const v4Res = await tryDecodeOpticalV4(data, w, h, sx, sy);
    if (v4Res) return v4Res;

    const v3Res = await tryDecodeOpticalLegacy(data, w, h, sx, sy, {
      topCalibY: LAYOUT.TOP_CALIB_Y,
      topCalibH: LAYOUT.TOP_CALIB_H,
      botCalibY: LAYOUT.BOT_CALIB_Y,
      botCalibH: LAYOUT.BOT_CALIB_H,
      headerY: LAYOUT.HEADER_Y,
      allowedMagics: [HEADER_MAGIC_V3_DOCK]
    });
    if (v3Res) return v3Res;

    return tryDecodeOpticalLegacy(data, w, h, sx, sy, {
      topCalibY: LAYOUT.LEGACY_TOP_CALIB_Y,
      topCalibH: LAYOUT.LEGACY_TOP_CALIB_H,
      botCalibY: LAYOUT.LEGACY_BOTTOM_Y,
      botCalibH: LAYOUT.LEGACY_BOTTOM_H,
      headerY: LAYOUT.LEGACY_HEADER_Y,
      allowedMagics: [HEADER_MAGIC_V2_BIN2, HEADER_MAGIC_V1_PAM4]
    });
  }

  /* ============================ VISUAL SLOT EXTRACTION ============================ */
  async function cropRegionToBlob(sourceCanvas, x, y, w, h, outW, outH, mime, quality) {
    const tmp = document.createElement('canvas');
    tmp.width = Math.max(1, Math.round(outW));
    tmp.height = Math.max(1, Math.round(outH));
    const tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(sourceCanvas, x, y, w, h, 0, 0, tmp.width, tmp.height);
    try {
      return await canvasToBlob(tmp, mime || 'image/png', quality);
    } finally {
      tmp.width = 0;
      tmp.height = 0;
    }
  }

  function sanitizeSlotRect(rect, maxW, maxH) {
    if (!Array.isArray(rect) || rect.length !== 4) return [0, 0, maxW, maxH];
    const rx = Math.max(0, Math.min(maxW - 1, Math.round(Number(rect[0]) || 0)));
    const ry = Math.max(0, Math.min(maxH - 1, Math.round(Number(rect[1]) || 0)));
    const rw = Math.max(8, Math.min(maxW - rx, Math.round(Number(rect[2]) || maxW)));
    const rh = Math.max(8, Math.min(maxH - ry, Math.round(Number(rect[3]) || maxH)));
    return [rx, ry, rw, rh];
  }

  async function extractVisualBlobs(canvas, visualsMeta, forcedLayoutMode) {
    const sx = canvas.width / LAYOUT.WIDTH;
    const sy = canvas.height / LAYOUT.HEIGHT;
    const meta = (visualsMeta && typeof visualsMeta === 'object') ? visualsMeta : {};
    const mode = forcedLayoutMode || meta.layout || 'legacy';
    const isV5 = (mode === 'v5_mono');
    const isV4 = (mode === 'v4_spiral');
    const isV3 = (mode === 'v3_bottom');
    const hasAvatarSlot = Boolean(meta.hasAvatarSlot);
    const hasPillSlot = Boolean(meta.hasPillSlot);

    const pillInCover = Boolean(hasPillSlot && meta.pillInCover && Array.isArray(meta.pillCrop) && meta.pillCrop.length === 4);
    const hasBottomPill = Boolean(hasPillSlot && !pillInCover);

    const v5Spec = isV5 ? getV5PresetSpec(meta.preset) : null;
    const v5Cover = isV5 ? ((hasBottomPill && v5Spec.pill) ? v5Spec.coverWithPill : v5Spec.coverNoPill) : null;
    const v5Pill = (isV5 && hasBottomPill && v5Spec.pill) ? v5Spec.pill : null;

    const covX = isV5 ? v5Cover[0] : (isV4 ? LAYOUT.V4_COVER_X : LAYOUT.COVER_X);
    const covY = isV5 ? v5Cover[1] : (isV4 ? LAYOUT.V4_COVER_Y : 0);
    const covW = isV5 ? v5Cover[2] : (isV4 ? LAYOUT.V4_COVER_W : LAYOUT.COVER_W);
    const covH = isV5 ? v5Cover[3] : (isV4 ? LAYOUT.V4_COVER_H : (isV3 ? LAYOUT.COVER_H : LAYOUT.HEIGHT));

    const coverBlob = await cropRegionToBlob(
      canvas,
      covX * sx, covY * sy, covW * sx, covH * sy,
      Math.round(covW * sx), Math.round(covH * sy),
      'image/png'
    );

    const useV4Corner = Boolean((isV5 || isV4) && meta.badgeLayout === 'v4_corner');
    const useV4Dock = Boolean(isV4 && !useV4Corner && meta.dockCoords);

    const avX = useV4Corner ? covX : (useV4Dock ? LAYOUT.V4_DOCK_X : (isV4 ? LAYOUT.V4_AVATAR_X : (isV3 ? LAYOUT.AVATAR_X : LAYOUT.LEGACY_AVATAR_X)));
    const avY = useV4Corner ? covY : (useV4Dock ? LAYOUT.V4_DOCK_Y : (isV4 ? LAYOUT.V4_AVATAR_Y : (isV3 ? LAYOUT.AVATAR_Y : LAYOUT.LEGACY_VISUAL_Y)));
    const avW = useV4Corner ? covW : (useV4Dock ? LAYOUT.V4_DOCK_W : (isV4 ? LAYOUT.V4_AVATAR_W : (isV3 ? LAYOUT.AVATAR_W : LAYOUT.LEGACY_AVATAR_W)));
    const avH = useV4Corner ? covH : (useV4Dock ? LAYOUT.V4_DOCK_H : (isV4 ? LAYOUT.V4_AVATAR_H : (isV3 ? LAYOUT.AVATAR_H : LAYOUT.LEGACY_VISUAL_H)));

    const plX = v5Pill ? v5Pill[0] : (useV4Corner ? LAYOUT.V4_PILL_WIDE_X : (useV4Dock ? LAYOUT.V4_DOCK_X : (isV4 ? LAYOUT.V4_PILL_X : (isV3 ? LAYOUT.PILL_X : LAYOUT.LEGACY_PILL_X))));
    const plY = v5Pill ? v5Pill[1] : (useV4Corner ? LAYOUT.V4_PILL_WIDE_Y : (useV4Dock ? LAYOUT.V4_DOCK_Y : (isV4 ? LAYOUT.V4_PILL_Y : (isV3 ? LAYOUT.PILL_Y : LAYOUT.LEGACY_VISUAL_Y))));
    const plW = v5Pill ? v5Pill[2] : (useV4Corner ? LAYOUT.V4_PILL_WIDE_W : (useV4Dock ? LAYOUT.V4_DOCK_W : (isV4 ? LAYOUT.V4_PILL_W : (isV3 ? LAYOUT.PILL_W : LAYOUT.LEGACY_PILL_W))));
    const plH = v5Pill ? v5Pill[3] : (useV4Corner ? LAYOUT.V4_PILL_WIDE_H : (useV4Dock ? LAYOUT.V4_DOCK_H : (isV4 ? LAYOUT.V4_PILL_H : (isV3 ? LAYOUT.PILL_H : LAYOUT.LEGACY_PILL_H))));

    let avatarBlob = null;
    if ((isV5 || isV4 || isV3) && meta.avatarInCover && Array.isArray(meta.coverRect) && meta.coverRect.length === 4) {
      const cr = sanitizeSlotRect(meta.coverRect, covW, covH);
      avatarBlob = await cropRegionToBlob(
        canvas,
        (covX + cr[0]) * sx, (covY + cr[1]) * sy, cr[2] * sx, cr[3] * sy,
        Math.max(16, Math.round(cr[2] * sx)), Math.max(16, Math.round(cr[3] * sy)),
        'image/png'
      );
    } else if (hasAvatarSlot) {
      const ar = sanitizeSlotRect(meta.avatarRect, avW, avH);
      avatarBlob = await cropRegionToBlob(
        canvas,
        (avX + ar[0]) * sx, (avY + ar[1]) * sy, ar[2] * sx, ar[3] * sy,
        Math.max(16, Math.round(ar[2] * sx)), Math.max(16, Math.round(ar[3] * sy)),
        'image/png'
      );
    } else if (!isV5 && !isV4 && !isV3) {
      avatarBlob = coverBlob;
    }

    let pillBlob = null;
    if (pillInCover) {
      const pr = sanitizeSlotRect(meta.pillCrop, covW, covH);
      pillBlob = await cropRegionToBlob(
        canvas,
        (covX + pr[0]) * sx, (covY + pr[1]) * sy, pr[2] * sx, pr[3] * sy,
        Math.max(16, Math.round(pr[2] * sx)), Math.max(16, Math.round(pr[3] * sy)),
        'image/png'
      );
    } else if (hasPillSlot) {
      const pr = sanitizeSlotRect(meta.pillRect, plW, plH);
      pillBlob = await cropRegionToBlob(
        canvas,
        (plX + pr[0]) * sx, (plY + pr[1]) * sy, pr[2] * sx, pr[3] * sy,
        Math.max(16, Math.round(pr[2] * sx)), Math.max(16, Math.round(pr[3] * sy)),
        'image/png'
      );
    }

    return { coverBlob, avatarBlob, pillBlob };
  }

  async function extractBbckChunkBundle(fileOrBlob) {
    try {
      const u8 = new Uint8Array(await fileOrBlob.arrayBuffer());
      const chunkData = extractPngChunk(u8, 'bbCk');
      if (!chunkData) return null;
      const jsonU8 = await inflateRaw(chunkData);
      const payload = JSON.parse(textDecoder.decode(jsonU8));
      if (!payload || payload.v !== FORMAT_VERSION || !payload.persona) return null;
      const avChunk = extractPngChunk(u8, 'bbAv');
      const plChunk = extractPngChunk(u8, 'bbPl');
      return {
        payload,
        avatarBlob: avChunk ? decodeVisualChunkToBlob(avChunk) : null,
        pillBlob: plChunk ? decodeVisualChunkToBlob(plChunk) : null
      };
    } catch (_) {
      return null;
    }
  }

  async function extractBbckChunkPayload(fileOrBlob) {
    const bundle = await extractBbckChunkBundle(fileOrBlob);
    return bundle ? bundle.payload : null;
  }

  async function decodePassportFile(fileOrBlob) {
    if (!fileOrBlob) return null;

    const bbckBundle = await extractBbckChunkBundle(fileOrBlob);
    const bbckPayload = bbckBundle ? bbckBundle.payload : null;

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

    try {
      if (bbckPayload) {
        const visuals = canvas
          ? await extractVisualBlobs(canvas, bbckPayload.visuals || {}, null)
          : { coverBlob: null, avatarBlob: null, pillBlob: null };

        if (bbckBundle.avatarBlob) {
          visuals.avatarBlob = bbckBundle.avatarBlob;
          visuals.avatarLossless = true;
        }
        if (bbckBundle.pillBlob) {
          visuals.pillBlob = bbckBundle.pillBlob;
          visuals.pillLossless = true;
        }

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

      const visuals = await extractVisualBlobs(canvas, opt.payload.visuals || {}, opt.layoutMode);

      return {
        source: 'optical',
        payload: opt.payload,
        visuals,
        stats: opt.stats
      };
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  /* ============================ LLM & TTS MATCHERS ============================ */
  function normalizeModelSlug(modelId) {
    if (APP.core && typeof APP.core.normalizePortableModelSlug === 'function') {
      return APP.core.normalizePortableModelSlug(modelId);
    }
    let s = cleanString(modelId).trim().toLowerCase();
    if (!s) return '';
    s = s.replace(/^models\//i, '');
    const slash = s.lastIndexOf('/');
    if (slash >= 0) s = s.slice(slash + 1);
    const colon = s.indexOf(':');
    if (colon >= 0) s = s.slice(0, colon);
    s = s
      .replace(/-(?:gguf|awq|gptq|fp8|fp16|bf16|int4|int8|exl2|mlx|q\d(?:_[a-z0-9]+)*)$/gi, '')
      .replace(/-(?:20\d{2}[-]?\d{2}[-]?\d{2}|latest|preview|exp|0\d{2})$/gi, '')
      .replace(/\.gguf$/i, '');
    return s;
  }

  function extractModelFamily(slug) {
    if (APP.core && typeof APP.core.extractPortableModelFamily === 'function') {
      return APP.core.extractPortableModelFamily(slug);
    }
    const s = cleanString(slug).trim().toLowerCase();
    if (!s) return '';
    const mClaude = s.match(/^(claude)-(opus|sonnet|haiku)/);
    if (mClaude) return `${mClaude[1]}-${mClaude[2]}`;
    const mGemini = s.match(/^(gemini)-[0-9.]+-(pro|flash-lite|flash|ultra)/);
    if (mGemini) return `${mGemini[1]}-${mGemini[2]}`;
    const mGpt = s.match(/^(gpt-[0-9.]+)(?:-(mini|nano|turbo))?/);
    if (mGpt) return mGpt[2] ? `${mGpt[1]}-${mGpt[2]}` : mGpt[1];
    const mO = s.match(/^(o[1-4])(?:-(mini|pro))?/);
    if (mO) return mO[2] ? `${mO[1]}-${mO[2]}` : mO[1];
    const mDeepseek = s.match(/^(deepseek)-(r1|chat|reasoner|v[0-9.]+)/);
    if (mDeepseek) return `${mDeepseek[1]}-${mDeepseek[2]}`;
    const mGrok = s.match(/^(grok)-[0-9.]+(?:-(mini|fast))?/);
    if (mGrok) return mGrok[2] ? `grok-${mGrok[2]}` : 'grok';
    const mMistral = s.match(/^(mistral|voxtral)-(large|medium|small|mini|nemo)/);
    if (mMistral) return `${mMistral[1]}-${mMistral[2]}`;
    const mQwen = s.match(/^(qwen[0-9.]*|qwq)/);
    if (mQwen) return mQwen[1];
    const mLlama = s.match(/^(llama-[0-9.]+)/);
    if (mLlama) return mLlama[1];
    return s;
  }

  function matchLlmModel(lockedModelName, availableModels) {
    if (APP.core && typeof APP.core.resolvePortableModelId === 'function') {
      return APP.core.resolvePortableModelId(lockedModelName, availableModels);
    }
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
    if (!target) return { available: true, reason: '', matchedId: '' };
    const cfg = APP.cfg || {};
    const state = APP.state || {};
    const apiKeys = (state && state.apiKeys) || {};
    const models = Array.isArray(cfg.TTS_MODELS) ? cfg.TTS_MODELS : [];

    let found = models.find((m) => m && m.id.toLowerCase() === target.toLowerCase()) || null;
    if (!found) {
      const targetSlug = normalizeModelSlug(target);
      if (targetSlug) {
        found = models.find((m) => m && normalizeModelSlug(m.id) === targetSlug) || null;
      }
    }

    if (!found) {
      return {
        available: false,
        reason: 'Custom/local TTS model — configure custom API or Self-Host in Persona Voice settings',
        modelName: target,
        matchedId: target
      };
    }
    if (found.id === 'elevenlabs-byok') {
      const hasGlobalEl = Boolean(APP.core && typeof APP.core.findGlobalKeyForProvider === 'function' && APP.core.findGlobalKeyForProvider('elevenlabs'));
      const hasKey = Boolean((apiKeys.elevenlabs && apiKeys.elevenlabs.trim()) || hasGlobalEl);
      return {
        available: hasKey,
        reason: hasKey ? '' : 'Requires ElevenLabs BYOK API key',
        modelName: found.name || found.id,
        matchedId: found.id
      };
    }
    const hasOrKey = Boolean(apiKeys.openrouter && apiKeys.openrouter.trim());
    return {
      available: hasOrKey,
      reason: hasOrKey ? '' : 'Requires OpenRouter API key (or custom Voice endpoint)',
      modelName: found.name || found.id,
      matchedId: found.id
    };
  }

  /* ============================ EXPORT API ============================ */
  APP.cardCodec = {
    FORMAT_VERSION,
    LAYOUT,
    TIER_LABELS,
    getDataGeometry,
    getV4TierSpec,
    getV5TierSpec,
    buildCardPayload,
    buildCcv3Json,
    measureOpticalBudget,
    fitPayloadToOptical,
    extractCoverTheme,
    matchPillInCover,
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
      rsDecodeWithSoftErasures,
      injectPngChunks,
      extractPngChunk,
      foldCyrillicUtf8,
      unfoldCyrillicUtf8,
      getV4BlockMap,
      getV5BlockMap
    }
  };
})(window);
