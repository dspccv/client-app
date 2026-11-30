(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const { ttsScrubBar, scrubPlayBtn } = dom;
  const {
    OPENROUTER_API_BASE, TTS_MODELS, ELEVEN_BYOK_MODEL_ID,
    GEMINI_VOICES, GROK_FALLBACK_VOICES,
    ELEVENLABS_OPENROUTER_FALLBACK_VOICES, ELEVENLABS_BYOK_FALLBACK_VOICES,
    ICONS, TTS_IR_PAIRED, TTS_IR_RE, TTS_STRIP_RE, TTS_ANY_TOKEN_RE
  } = cfg;
  const {
    idbGet, idbGetAll, idbPut, idbDeleteMany,
    recordUsageEntry, captureRateLimitHeaders,
    ttsModelSupportsSamplingParams, getActiveTtsSamplingParams, formatTtsSamplingKey,
    showToast, getActiveChat,
    setAudioSessionType, setPreservesPitch, getDecodeAudioContext, getSharedDecodeAudioCtx,
    isPersonaTtsTagsActive, stripWhitelistedTtsTags, parseResponseErrorText
  } = core;

  /* =========================================================================
     iOS SAFARI / WEBKIT TTS ENGINE:
     - Single <audio> + SILENT_WAV_URL sync unlock inside user tap
     - Dynamic voices via GET /api/v1/audio/speech/models + ElevenLabs BYOK
     - Pristine original WAV cache (API always at 1.0x/1.0x)
     - Non-destructive RIFF WAV sampleRate/byteRate patch + playbackRate comp
     - Markdown cleanup + first-paragraph fast-start chunking + prefetch
     ========================================================================= */
  function createSilentWavDataUrl() {
    const sampleRate = 8000;
    const numSamples = 400; // 50ms silence
    const dataSize = numSamples * 2;
    const buf = new ArrayBuffer(44 + dataSize);
    const v = new DataView(buf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    v.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, sampleRate, true);
    v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, 'data');
    v.setUint32(40, dataSize, true);
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return 'data:audio/wav;base64,' + btoa(bin);
  }

  const SILENT_WAV_URL = createSilentWavDataUrl();

  const ttsAudio = new Audio();
  ttsAudio.playsInline = true;
  ttsAudio.setAttribute('playsinline', '');
  ttsAudio.preload = 'auto';

  ttsAudio.addEventListener('timeupdate', () => {
    if (!state.ttsPlayingMsgId || state.ttsPaused || state.ttsRepatching) return;
    if (!state.ttsCurrentChunk || !ttsAudio.src || ttsAudio.src === SILENT_WAV_URL) return;
    updateScrubBarUI();
  });

  ttsAudio.addEventListener('loadedmetadata', () => {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk || !ttsAudio.src || ttsAudio.src === SILENT_WAV_URL) return;
    const idx = state.ttsActiveChunkIndex;
    if (idx >= 0 && !state.ttsChunkActualSec[idx] && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
      state.ttsChunkActualSec[idx] = ttsAudio.duration * (state.ttsAppliedPitch || 1.0);
    }
    updateScrubBarUI();
  });

  const ttsOriginalWavCache = new Map();
  const MAX_TTS_CACHE_ITEMS = 40;


  // Must be called synchronously inside a user tap handler on iOS Safari
  function unlockAudioSyncInUserGesture(forceSilentPrime = false) {
    if (state.micState === 'idle' && !state.micStarting && ((APP.stt && APP.stt.hasActiveStreams()) || state.mediaStream)) {
      if (APP.stt) APP.stt.releaseStreams(false);
    }
    setAudioSessionType('playback');
    try {
      const ctx = getSharedDecodeAudioCtx();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    } catch (_) {}

    if (forceSilentPrime || !state.ttsPlayingMsgId) {
      try {
        ttsAudio.pause();
        ttsAudio.src = SILENT_WAV_URL;
        ttsAudio.currentTime = 0;
        setPreservesPitch(ttsAudio, true);
        ttsAudio.playbackRate = 1.0;
        const p = ttsAudio.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (_) {}
    }
  }

  function getVoicesForTtsModel(ttsId) {
    if (ttsId === 'elevenlabs-byok') {
      return state.elevenByokVoices && state.elevenByokVoices.length > 0
        ? state.elevenByokVoices
        : ELEVENLABS_BYOK_FALLBACK_VOICES;
    }

    const dynamic = state.ttsVoicesByModel && state.ttsVoicesByModel[ttsId];
    if (Array.isArray(dynamic) && dynamic.length > 0) {
      return dynamic;
    }

    if (ttsId.includes('grok')) {
      return GROK_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));
    }
    if (ttsId.startsWith('elevenlabs/')) {
      return ELEVENLABS_OPENROUTER_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));
    }
    return GEMINI_VOICES.map((v) => ({ id: v, name: v }));
  }

  function resolveVoiceDisplayName(ttsId, voiceIdOrName) {
    const list = getVoicesForTtsModel(ttsId);
    const found = list.find((v) => v.id === voiceIdOrName || v.name === voiceIdOrName);
    if (found) return found.name;
    return voiceIdOrName || (list[0] ? list[0].name : 'Puck');
  }

  function resolveVoiceApiId(ttsId, voiceIdOrName) {
    const list = getVoicesForTtsModel(ttsId);
    const found = list.find((v) => v.id === voiceIdOrName || v.name === voiceIdOrName);
    if (found) return found.id;
    return list[0] ? list[0].id : (voiceIdOrName || 'Puck');
  }

  function ensureValidVoiceForCurrentTts() {
    const list = getVoicesForTtsModel(state.ttsId);
    if (!list || list.length === 0) return;
    const cur = state.voiceDraft.voice;
    const match = list.find((v) => v.id === cur || v.name === cur);
    if (match) {
      state.voiceDraft.voice = match.id;
    } else {
      state.voiceDraft.voice = list[0].id;
    }
  }

  function normalizeVoiceList(rawVoices) {
    if (!Array.isArray(rawVoices)) return [];
    const out = [];
    const seen = new Set();
    rawVoices.forEach((v) => {
      if (!v) return;
      let id = '';
      let name = '';
      if (typeof v === 'string') {
        id = v.trim();
        name = id;
      } else if (typeof v === 'object') {
        id = String(v.id || v.voice_id || v.slug || v.name || '').trim();
        name = String(v.name || v.label || id).trim();
      }
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({ id, name });
    });
    return out;
  }

  const TTS_FORMAT_PRIORITY = ['wav', 'pcm', 'mp3', 'ogg', 'opus', 'aac', 'flac'];

  function normalizeTtsFormatList(rawFormats) {
    if (!Array.isArray(rawFormats)) return [];
    const out = [];
    const seen = new Set();
    rawFormats.forEach((f) => {
      let val = '';
      if (typeof f === 'string') val = f;
      else if (f && typeof f === 'object') val = f.id || f.format || f.name || '';
      val = String(val || '').toLowerCase().trim().replace(/^audio\//, '');
      if (val === 'mpeg') val = 'mp3';
      if (!val || seen.has(val)) return;
      seen.add(val);
      out.push(val);
    });
    return out;
  }

  function resolvePreferredTtsFormat(ttsId) {
    if (state.ttsFormatOverrides && Object.prototype.hasOwnProperty.call(state.ttsFormatOverrides, ttsId)) {
      return state.ttsFormatOverrides[ttsId];
    }

    const advertised = state.ttsFormatsByModel && state.ttsFormatsByModel[ttsId];
    if (Array.isArray(advertised) && advertised.length > 0) {
      for (let i = 0; i < TTS_FORMAT_PRIORITY.length; i++) {
        if (advertised.includes(TTS_FORMAT_PRIORITY[i])) {
          return TTS_FORMAT_PRIORITY[i];
        }
      }
      return advertised[0];
    }

    const lower = String(ttsId || '').toLowerCase();
    // Grok Voice TTS and ElevenLabs on OpenRouter reliably output MP3 (Grok rejects WAV)
    if (lower.includes('grok') || lower.startsWith('x-ai/')) return 'mp3';
    if (lower.startsWith('elevenlabs/')) return 'mp3';
    // Gemini TTS natively supports WAV (zero decode overhead for Pitch/Speed patch)
    if (lower.startsWith('google/')) return 'wav';
    return 'mp3';
  }

  function saveTtsFormatOverride(ttsId, fmt) {
    if (!ttsId) return;
    state.ttsFormatOverrides[ttsId] = fmt;
    idbPut('kv', { key: 'ttsFormatOverrides', value: state.ttsFormatOverrides });
  }

  async function fetchOpenRouterTtsModels() {
    const headers = { Accept: 'application/json' };
    const key = (state.apiKeys.openrouter || '').trim();
    if (key) headers.Authorization = `Bearer ${key}`;

    try {
      const resp = await fetch(`${OPENROUTER_API_BASE}/audio/speech/models`, {
        method: 'GET',
        headers
      });
      if (!resp.ok) return;
      const json = await resp.json();
      const list = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ? json : []);
      if (!list.length) return;

      const updatedVoices = Object.assign({}, state.ttsVoicesByModel);
      const updatedFormats = Object.assign({}, state.ttsFormatsByModel);

      list.forEach((item) => {
        if (!item || !item.id) return;
        const voices = normalizeVoiceList(
          item.voices ||
          item.supported_voices ||
          (item.architecture && item.architecture.voices)
        );
        if (voices.length > 0) {
          updatedVoices[item.id] = voices;
        }
        const formats = normalizeTtsFormatList(
          item.supported_formats ||
          item.output_formats ||
          item.response_formats ||
          item.audio_formats ||
          item.formats ||
          (item.architecture && (item.architecture.output_formats || item.architecture.supported_formats))
        );
        if (formats.length > 0) {
          updatedFormats[item.id] = formats;
        }
      });

      state.ttsVoicesByModel = updatedVoices;
      state.ttsFormatsByModel = updatedFormats;
      idbPut('kv', { key: 'cachedTtsVoices', value: updatedVoices });
      idbPut('kv', { key: 'cachedTtsFormats', value: updatedFormats });
      ensureValidVoiceForCurrentTts();
      if (APP.ui) APP.ui.syncAudioPanel();
    } catch (_) {}
  }

  async function fetchElevenLabsByokVoices() {
    const elKey = (state.apiKeys.elevenlabs || '').trim();
    if (!elKey) {
      state.elevenByokVoices = ELEVENLABS_BYOK_FALLBACK_VOICES.slice();
      return;
    }
    try {
      const resp = await fetch('https://api.elevenlabs.io/v1/voices', {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'xi-api-key': elKey
        }
      });
      if (!resp.ok) return;
      const json = await resp.json();
      const voices = normalizeVoiceList(json && json.voices);
      if (voices.length > 0) {
        state.elevenByokVoices = voices;
        idbPut('kv', { key: 'cachedElevenVoices', value: voices });
        if (state.ttsId === 'elevenlabs-byok') {
          ensureValidVoiceForCurrentTts();
          if (APP.ui) APP.ui.syncAudioPanel();
        }
      }
    } catch (_) {}
  }

  /* ---- WAV Parsing, Encoding & Non-Destructive Pitch/Speed Patching ---- */
  function parseWavHeaderMetadata(arrayBuf) {
    if (!arrayBuf || arrayBuf.byteLength < 44) return null;
    const view = new DataView(arrayBuf);
    const read4 = (off) =>
      String.fromCharCode(
        view.getUint8(off),
        view.getUint8(off + 1),
        view.getUint8(off + 2),
        view.getUint8(off + 3)
      );
    if (read4(0) !== 'RIFF' || read4(8) !== 'WAVE') return null;

    let offset = 12;
    while (offset + 8 <= arrayBuf.byteLength) {
      const chunkId = read4(offset);
      const chunkSize = view.getUint32(offset + 4, true);
      if (chunkId === 'fmt ' && offset + 8 + 16 <= arrayBuf.byteLength) {
        const fmtStart = offset + 8;
        const audioFormat = view.getUint16(fmtStart, true);
        const numChannels = view.getUint16(fmtStart + 2, true);
        const sampleRate = view.getUint32(fmtStart + 4, true);
        const blockAlign = view.getUint16(fmtStart + 12, true);
        const bitsPerSample = view.getUint16(fmtStart + 14, true);
        if (audioFormat !== 1 && audioFormat !== 3) return null; // PCM or IEEE float only
        if (!sampleRate || !blockAlign) return null;
        return {
          sampleRateOffset: fmtStart + 4,
          byteRateOffset: fmtStart + 8,
          origSampleRate: sampleRate,
          blockAlign,
          numChannels,
          bitsPerSample
        };
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    return null;
  }

  function wrapPcm16ToWav(pcmBytes, sampleRate = 24000, numChannels = 1) {
    const bitsPerSample = 16;
    const blockAlign = numChannels * (bitsPerSample / 8);
    const byteRate = sampleRate * blockAlign;
    const dataSize = pcmBytes.byteLength;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    new Uint8Array(wavBuf, 44).set(new Uint8Array(pcmBytes));
    return wavBuf;
  }

  function encodeAudioBufferToWav(audioBuffer) {
    const numChannels = Math.min(2, audioBuffer.numberOfChannels || 1);
    const sampleRate = audioBuffer.sampleRate || 24000;
    const numFrames = audioBuffer.length;
    const blockAlign = numChannels * 2;
    const dataSize = numFrames * blockAlign;
    const wavBuf = new ArrayBuffer(44 + dataSize);
    const view = new DataView(wavBuf);
    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const channels = [];
    for (let ch = 0; ch < numChannels; ch++) {
      channels.push(audioBuffer.getChannelData(ch));
    }

    let pos = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
        view.setInt16(pos, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        pos += 2;
      }
    }
    return wavBuf;
  }

  async function normalizeToCanonicalWav(rawArrayBuf, contentType = '', fallbackPcmRate = 0) {
    const existingMeta = parseWavHeaderMetadata(rawArrayBuf);
    if (existingMeta) {
      return Object.assign({ originalWav: rawArrayBuf, isPatchableWav: true, mimeType: 'audio/wav' }, existingMeta);
    }

    if (fallbackPcmRate > 0 && (!contentType || contentType.includes('pcm') || contentType.includes('octet-stream'))) {
      const wrapped = wrapPcm16ToWav(rawArrayBuf, fallbackPcmRate, 1);
      const meta = parseWavHeaderMetadata(wrapped);
      if (meta) {
        return Object.assign({ originalWav: wrapped, isPatchableWav: true, mimeType: 'audio/wav' }, meta);
      }
    }

    // Non-WAV audio (MP3/OGG/AAC): decode once into pristine 16-bit PCM WAV
    try {
      const ctx = getDecodeAudioContext();
      if (ctx) {
        const decoded = await ctx.decodeAudioData(rawArrayBuf.slice(0));
        const wavBuf = encodeAudioBufferToWav(decoded);
        const meta = parseWavHeaderMetadata(wavBuf);
        if (meta) {
          return Object.assign({ originalWav: wavBuf, isPatchableWav: true, mimeType: 'audio/wav' }, meta);
        }
      }
    } catch (_) {}

    // Last-resort fallback if browser cannot decode compressed format via WebAudio
    return {
      originalWav: rawArrayBuf,
      isPatchableWav: false,
      mimeType: contentType && contentType.startsWith('audio/') ? contentType.split(';')[0] : 'audio/mpeg',
      origSampleRate: 24000,
      blockAlign: 2,
      sampleRateOffset: 24,
      byteRateOffset: 28
    };
  }

  // Always derives a fresh Blob from the untouched originalWav so returning to 1.00/1.00 = 100% original audio
  function buildPatchedPlaybackSource(canonical, speed, pitch) {
    const safeSpeed = Math.max(0.70, Math.min(1.60, Number(speed) || 1.0));
    const safePitch = Math.max(0.75, Math.min(1.25, Number(pitch) || 1.0));

    if (!canonical.isPatchableWav) {
      return {
        blob: new Blob([canonical.originalWav], { type: canonical.mimeType || 'audio/mpeg' }),
        appliedPitch: 1.0,
        playbackRate: safeSpeed
      };
    }

    if (Math.abs(safePitch - 1.0) < 0.001) {
      return {
        blob: new Blob([canonical.originalWav], { type: 'audio/wav' }),
        appliedPitch: 1.0,
        playbackRate: safeSpeed
      };
    }

    // Clone pristine buffer so cached originalWav is NEVER mutated
    const patchedBuf = canonical.originalWav.slice(0);
    const view = new DataView(patchedBuf);
    const patchedRate = Math.max(8000, Math.min(192000, Math.round(canonical.origSampleRate * safePitch)));
    const patchedByteRate = patchedRate * canonical.blockAlign;
    view.setUint32(canonical.sampleRateOffset, patchedRate, true);
    view.setUint32(canonical.byteRateOffset, patchedByteRate, true);

    const actualPitchRatio = patchedRate / canonical.origSampleRate;
    const compensatedRate = Math.max(0.5, Math.min(4.0, safeSpeed / actualPitchRatio));

    return {
      blob: new Blob([patchedBuf], { type: 'audio/wav' }),
      appliedPitch: actualPitchRatio,
      playbackRate: compensatedRate
    };
  }


  const TTS_TAG_MAP = {
    grok: {
      paired: true,
      ev: { pause: '[pause]', sigh: '[sigh]', laugh: '[laugh]', chuckle: '[chuckle]', breath: '[breath]' }
    },
    gemini: {
      paired: false,
      ev: { pause: '[short pause]', sigh: '[sigh]', laugh: '[laughing]', chuckle: '[chuckle]', breath: '[gasp]' },
      open: { whisper: '[whispering] ', soft: '[softly] ', loud: '[shouting] ', slow: '[slowly] ', fast: '[quickly] ', emphasis: '' }
    },
    eleven: {
      paired: false,
      ev: { pause: '... ', sigh: '[sighs]', laugh: '[laughs]', chuckle: '[chuckles]', breath: '[exhales]' },
      open: { whisper: '[whispers] ', soft: '[softly] ', loud: '[shouts] ', slow: '', fast: '', emphasis: '' }
    }
  };


  function isElevenTtsTagsSupported(ttsId) {
    const raw = ttsId === 'elevenlabs-byok' ? ELEVEN_BYOK_MODEL_ID : String(ttsId || '');
    const m = raw.toLowerCase().match(/(?:^|[\s/_-])v(\d+(?:\.\d+)?)/);
    return Boolean(m && parseFloat(m[1]) >= 3);
  }

  function getTtsTagMode(ttsId) {
    const id = String(ttsId || '').toLowerCase();
    if (id.includes('grok') || id.startsWith('x-ai/')) return 'grok';
    if (id.startsWith('google/')) return 'gemini';
    if (id === 'elevenlabs-byok' || id.startsWith('elevenlabs/')) {
      return isElevenTtsTagsSupported(id) ? 'eleven' : 'none';
    }
    return 'none';
  }

  function compileTtsTags(text, ttsId) {
    if (!text) return '';
    const mode = getTtsTagMode(ttsId);
    if (mode === 'none') return stripWhitelistedTtsTags(text, false);
    const cfg = TTS_TAG_MAP[mode];

    const compiled = String(text).replace(TTS_IR_RE, (_, slash, rawName) => {
      const t = rawName.toLowerCase();
      if (cfg.ev[t] !== undefined) return slash ? '' : cfg.ev[t];
      if (cfg.paired) return slash ? `</${t}>` : `<${t}>`;
      return slash ? '' : (cfg.open[t] || '');
    });
    // Strip any leftover legacy tags not present in canonical IR
    return compiled.replace(TTS_STRIP_RE, '');
  }

  /* ---- Markdown Cleanup & First-Paragraph Fast-Start Chunking ---- */
  function cleanTextForTts(raw, ttsId = state.ttsId) {
    if (!raw) return '';
    let s = String(raw).replace(/\r\n/g, '\n');

    s = s.replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/!\[[^\]]*\]\((?:https?:\/\/|data:image\/)[^)\s]+(?:\s+"[^"]*")?\)/gi, ' ');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+(?:\s+"[^"]*")?)\)/gi, '$1');
    s = s.replace(/https?:\/\/\S+/g, ' ');
    s = s.replace(/`([^`\n]+)`/g, '$1');
    s = s.replace(/<[^>]+>/g, ' ');
    s = s.replace(/^[ \t]*(?:#{1,6}\s+|>\s?|[-*•]\s+)/gm, '');
    s = s.replace(/(\*\*|__|~~)/g, '');
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');

    // Compile IR tags for the selected provider when Auto TTS Tags is enabled; strip otherwise
    s = isPersonaTtsTagsActive() ? compileTtsTags(s, ttsId) : stripWhitelistedTtsTags(s, false);

    s = s.replace(/[ \t]+/g, ' ');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  function inspectTagStateAtSplit(text, cutIndex) {
    const stack = [];
    let safeCut = cutIndex;
    TTS_ANY_TOKEN_RE.lastIndex = 0;
    let m;

    while ((m = TTS_ANY_TOKEN_RE.exec(text)) !== null) {
      const tok = m[0];
      const start = m.index;
      const end = start + tok.length;

      // Never slice through the middle of a tag token itself
      if (start < safeCut && safeCut < end) {
        safeCut = start;
        break;
      }
      if (start >= safeCut) break;

      const isAngle = tok.startsWith('<');
      const isClose = isAngle ? tok.startsWith('</') : tok.startsWith('[/');
      const name = tok.replace(/^[\[<]\/?|[\]>]$/g, '').toLowerCase();

      if (!TTS_IR_PAIRED.includes(name)) continue;

      if (!isClose) {
        stack.push({ name, isAngle, openStart: start });
      } else {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].name === name && stack[k].isAngle === isAngle) {
            stack.splice(k, 1);
            break;
          }
        }
      }
    }

    return { safeCut, openStack: stack };
  }

  function splitTextByLimit(text, maxLen) {
    const out = [];
    let rest = text.trim();
    while (rest.length > maxLen) {
      let cut = -1;
      const slice = rest.slice(0, maxLen + 1);
      const sentRe = /[.!?…](?:\s|$)/g;
      let m;
      while ((m = sentRe.exec(slice)) !== null) {
        if (m.index >= Math.floor(maxLen * 0.4)) {
          cut = m.index + 1;
        }
      }
      if (cut === -1) {
        const commaIdx = slice.lastIndexOf(', ');
        if (commaIdx >= Math.floor(maxLen * 0.5)) cut = commaIdx + 1;
      }
      if (cut === -1) {
        const spaceIdx = slice.lastIndexOf(' ');
        cut = spaceIdx >= Math.floor(maxLen * 0.4) ? spaceIdx : maxLen;
      }

      // Guard paired & standalone TTS tags from being broken across chunks
      let { safeCut, openStack } = inspectTagStateAtSplit(rest, cut);
      if (openStack.length > 0 && openStack[0].openStart >= Math.floor(maxLen * 0.25)) {
        safeCut = openStack[0].openStart;
        openStack = [];
      }
      if (safeCut <= 0) safeCut = Math.min(maxLen, rest.length);

      let head = rest.slice(0, safeCut).trim();
      let tail = rest.slice(safeCut).trim();

      // If a paired tag spans across the forced cut, close at chunk end & reopen in next chunk
      if (openStack.length > 0 && head && tail) {
        for (let k = openStack.length - 1; k >= 0; k--) {
          const t = openStack[k];
          head += t.isAngle ? `</${t.name}>` : `[/${t.name}]`;
        }
        let reopenPrefix = '';
        for (let k = 0; k < openStack.length; k++) {
          const t = openStack[k];
          reopenPrefix += t.isAngle ? `<${t.name}>` : `[${t.name}]`;
        }
        tail = reopenPrefix + tail;
      }

      if (head) out.push(head);
      rest = tail;
    }
    if (rest) out.push(rest);
    return out;
  }

  function chunkTextForTts(cleanedText) {
    if (!cleanedText) return [];
    const paragraphs = cleanedText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return [];

    const FIRST_CHUNK_MAX = 690; // +25% vs 550 so chunk 1 has time to finish loading
    const FIRST_CHUNK_MIN = 360;
    const MAX_CHUNK = 950;

    const chunks = [];
    let remainingPieces = [];

    if (paragraphs[0].length > FIRST_CHUNK_MAX) {
      const firstParts = splitTextByLimit(paragraphs[0], FIRST_CHUNK_MAX);
      chunks.push(firstParts[0]);
      remainingPieces = firstParts.slice(1).concat(paragraphs.slice(1));
    } else {
      let chunk0 = paragraphs[0];
      let idx = 1;
      while (idx < paragraphs.length) {
        const nextPara = paragraphs[idx];
        if (chunk0.length + 2 + nextPara.length <= FIRST_CHUNK_MAX) {
          chunk0 += '\n\n' + nextPara;
          idx += 1;
        } else if (chunk0.length < FIRST_CHUNK_MIN) {
          const room = FIRST_CHUNK_MAX - chunk0.length - 2;
          if (room >= 120) {
            const sp = splitTextByLimit(nextPara, room);
            chunk0 += '\n\n' + sp[0];
            remainingPieces = sp.slice(1).concat(paragraphs.slice(idx + 1));
            idx = paragraphs.length;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      chunks.push(chunk0);
      if (remainingPieces.length === 0 && idx < paragraphs.length) {
        remainingPieces = paragraphs.slice(idx);
      }
    }

    let current = '';
    remainingPieces.forEach((piece) => {
      if (piece.length > MAX_CHUNK) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        splitTextByLimit(piece, MAX_CHUNK).forEach((sub) => chunks.push(sub));
        return;
      }
      if (!current) {
        current = piece;
      } else if (current.length + 2 + piece.length <= MAX_CHUNK) {
        current += '\n\n' + piece;
      } else {
        chunks.push(current);
        current = piece;
      }
    });

    if (current) chunks.push(current);
    return chunks;
  }

  const MAX_TTS_IDB_ITEMS = 25;

  function putTtsCacheRam(key, canonical) {
    if (ttsOriginalWavCache.has(key)) {
      ttsOriginalWavCache.delete(key);
    }
    ttsOriginalWavCache.set(key, canonical);
    while (ttsOriginalWavCache.size > MAX_TTS_CACHE_ITEMS) {
      const oldestKey = ttsOriginalWavCache.keys().next().value;
      ttsOriginalWavCache.delete(oldestKey);
    }
  }

  async function pruneTtsCacheIdb() {
    try {
      const all = await idbGetAll('ttsCache');
      if (!all || all.length <= MAX_TTS_IDB_ITEMS) return;
      all.sort((a, b) => (a.lastUsedAt || 0) - (b.lastUsedAt || 0));
      const excessCount = all.length - MAX_TTS_IDB_ITEMS;
      const keysToDelete = all.slice(0, excessCount).map((r) => r.key).filter(Boolean);
      await idbDeleteMany('ttsCache', keysToDelete);
    } catch (_) {}
  }

  async function getTtsCachePersistent(key) {
    if (ttsOriginalWavCache.has(key)) {
      const cached = ttsOriginalWavCache.get(key);
      ttsOriginalWavCache.delete(key);
      ttsOriginalWavCache.set(key, cached);
      return cached;
    }

    const rec = await idbGet('ttsCache', key);
    if (!rec || !rec.wav) return null;

    let wavBuf = null;
    if (rec.wav instanceof ArrayBuffer) {
      wavBuf = rec.wav;
    } else if (ArrayBuffer.isView(rec.wav)) {
      wavBuf = rec.wav.buffer.slice(rec.wav.byteOffset, rec.wav.byteOffset + rec.wav.byteLength);
    }
    if (!wavBuf || wavBuf.byteLength < 64) return null;

    const canonical = {
      originalWav: wavBuf,
      isPatchableWav: Boolean(rec.isPatchableWav),
      mimeType: rec.mimeType || 'audio/wav',
      origSampleRate: Number(rec.origSampleRate) || 24000,
      blockAlign: Number(rec.blockAlign) || 2,
      sampleRateOffset: Number(rec.sampleRateOffset) || 24,
      byteRateOffset: Number(rec.byteRateOffset) || 28,
      numChannels: Number(rec.numChannels) || 1,
      bitsPerSample: Number(rec.bitsPerSample) || 16
    };

    putTtsCacheRam(key, canonical);
    // Refresh LRU timestamp in IndexedDB asynchronously
    idbPut('ttsCache', Object.assign({}, rec, { lastUsedAt: Date.now() }));
    return canonical;
  }

  function putTtsCache(key, canonical) {
    putTtsCacheRam(key, canonical);
    if (!canonical || !canonical.originalWav) return;
    const record = {
      key,
      wav: canonical.originalWav,
      isPatchableWav: Boolean(canonical.isPatchableWav),
      mimeType: canonical.mimeType || 'audio/wav',
      origSampleRate: canonical.origSampleRate || 24000,
      blockAlign: canonical.blockAlign || 2,
      sampleRateOffset: canonical.sampleRateOffset || 24,
      byteRateOffset: canonical.byteRateOffset || 28,
      numChannels: canonical.numChannels || 1,
      bitsPerSample: canonical.bitsPerSample || 16,
      lastUsedAt: Date.now()
    };
    idbPut('ttsCache', record).then(() => pruneTtsCacheIdb());
  }

  async function fetchTtsChunkCanonicalWav(chunkText, ttsId, voiceApiId, signal, samplingParams = null) {
    const activeSampling = ttsModelSupportsSamplingParams(ttsId) ? samplingParams : null;
    const samplingKey = formatTtsSamplingKey(activeSampling);
    const cacheKey = samplingKey
      ? `${ttsId}::${voiceApiId}::${samplingKey}::${chunkText}`
      : `${ttsId}::${voiceApiId}::${chunkText}`;
    const cached = await getTtsCachePersistent(cacheKey);
    if (cached) {
      return cached;
    }
    if (signal && signal.aborted) {
      const abortErr = new Error('Aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const ttsModelMeta = TTS_MODELS.find((t) => t.id === ttsId) || TTS_MODELS[0];
    let resp;
    let fallbackPcmRate = 0;

    if (ttsId === 'elevenlabs-byok') {
      const elKey = (state.apiKeys.elevenlabs || '').trim();
      if (!elKey) {
        throw new Error('Не задан ElevenLabs Key. Откройте меню слева → «API ключи».');
      }
      const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceApiId)}?output_format=pcm_24000`;
      fallbackPcmRate = 24000;
      resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/pcm, audio/mpeg',
          'xi-api-key': elKey
        },
        body: JSON.stringify({
          text: chunkText,
          model_id: ELEVEN_BYOK_MODEL_ID
        }),
        signal
      });
    } else {
      let url = `${OPENROUTER_API_BASE}/audio/speech`;
      let apiKey = (state.apiKeys.openrouter || '').trim();
      let isOpenRouter = true;

      if (state.provider === 'direct') {
        const base = (state.apiKeys.customUrl || '').trim().replace(/\/+$/, '');
        if (!base) {
          throw new Error('Не указан Custom Endpoint URL в меню «API ключи».');
        }
        url = /\/audio\/speech$/i.test(base) ? base : `${base}/audio/speech`;
        isOpenRouter = false;
      } else if (!apiKey) {
        throw new Error('Не задан OpenRouter Key. Откройте меню слева → «API ключи».');
      }

      const headers = {
        'Content-Type': 'application/json',
        Accept: 'audio/wav, audio/mpeg, */*'
      };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      if (isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'OpenRouter PWA';
      }

      const attemptOrder = [];
      const primaryFmt = resolvePreferredTtsFormat(ttsId);
      attemptOrder.push(primaryFmt);
      ['mp3', 'pcm', 'wav', ''].forEach((cand) => {
        if (!attemptOrder.includes(cand)) attemptOrder.push(cand);
      });

      let lastErrDetail = '';
      let lastErrStatus = 0;
      const droppedSamplingFields = new Set();

      for (let aIdx = 0; aIdx < attemptOrder.length; aIdx++) {
        if (signal && signal.aborted) {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const chosenFmt = attemptOrder[aIdx];
        fallbackPcmRate = chosenFmt === 'pcm' ? 24000 : 0;

        // Always generate at speed 1.0 so the cached WAV is pristine original audio
        const payload = {
          model: ttsId,
          input: chunkText,
          voice: voiceApiId,
          speed: 1.0
        };
        if (chosenFmt) {
          payload.response_format = chosenFmt;
        }
        if (activeSampling) {
          if (!droppedSamplingFields.has('temperature')) payload.temperature = activeSampling.temperature;
          if (!droppedSamplingFields.has('top_p')) payload.top_p = activeSampling.topP;
          if (!droppedSamplingFields.has('top_k')) payload.top_k = activeSampling.topK;
        }

        resp = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal
        });

        captureRateLimitHeaders(resp.headers, ttsId);

        if (resp.ok) {
          if (aIdx > 0) {
            saveTtsFormatOverride(ttsId, chosenFmt);
          }
          break;
        }

        lastErrStatus = resp.status;
        lastErrDetail = await parseResponseErrorText(resp);
        const lowerErr = String(lastErrDetail || '').toLowerCase();

        // If upstream rejects a sampling param (e.g. top_k/top_p/temperature), drop it and retry same format
        if (
          activeSampling &&
          droppedSamplingFields.size < 3 &&
          (resp.status === 400 || resp.status === 422)
        ) {
          let droppedAny = false;
          if (lowerErr.includes('top_k') || lowerErr.includes('topk')) {
            if (!droppedSamplingFields.has('top_k')) { droppedSamplingFields.add('top_k'); droppedAny = true; }
          }
          if (lowerErr.includes('top_p') || lowerErr.includes('topp')) {
            if (!droppedSamplingFields.has('top_p')) { droppedSamplingFields.add('top_p'); droppedAny = true; }
          }
          if (lowerErr.includes('temperature')) {
            if (!droppedSamplingFields.has('temperature')) { droppedSamplingFields.add('temperature'); droppedAny = true; }
          }
          if (
            !droppedAny &&
            (lowerErr.includes('unrecognized') || lowerErr.includes('unknown field') || lowerErr.includes('extra_forbidden') || lowerErr.includes('additional properties'))
          ) {
            ['temperature', 'top_p', 'top_k'].forEach((k) => {
              if (!droppedSamplingFields.has(k)) { droppedSamplingFields.add(k); droppedAny = true; }
            });
          }
          if (droppedAny) {
            aIdx -= 1;
            continue;
          }
        }

        const isFormatRejection =
          (resp.status === 400 || resp.status === 415 || resp.status === 422) &&
          (
            lowerErr.includes('format') ||
            lowerErr.includes('wav') ||
            lowerErr.includes('pcm') ||
            lowerErr.includes('mp3') ||
            lowerErr.includes('codec') ||
            lowerErr.includes('mime') ||
            lowerErr.includes('unsupported')
          );

        if (!isFormatRejection || aIdx === attemptOrder.length - 1) {
          throw new Error(`TTS ошибка (${lastErrStatus}): ${lastErrDetail || 'сбой озвучки'}`);
        }
      }
    }

    if (!resp.ok) {
      const detail = await parseResponseErrorText(resp);
      throw new Error(`TTS ошибка (${resp.status}): ${detail || 'сбой озвучки'}`);
    }

    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const rawBuf = await resp.arrayBuffer();
    if (!rawBuf || rawBuf.byteLength < 64) {
      throw new Error('TTS вернул пустое аудио');
    }

    const canonical = await normalizeToCanonicalWav(rawBuf, contentType, fallbackPcmRate);
    putTtsCache(cacheKey, canonical);

    const estCost = ttsModelMeta && ttsModelMeta.usdPer1MChars
      ? (chunkText.length / 1000000) * ttsModelMeta.usdPer1MChars
      : 0;
    recordUsageEntry({
      type: 'tts',
      modelId: ttsId,
      modelLabel: ttsModelMeta ? ttsModelMeta.name : ttsId,
      chars: chunkText.length,
      cost: estCost,
      isFree: false
    });
    bus.emit('usage:added');

    return canonical;
  }

  function revokeActiveTtsBlobUrl() {
    if (state.ttsActiveBlobUrl) {
      try { URL.revokeObjectURL(state.ttsActiveBlobUrl); } catch (_) {}
      state.ttsActiveBlobUrl = null;
    }
  }

  function stopActivePlayback() {
    state.ttsSessionId += 1;
    clearTimeout(state.ttsPitchRepatchTimer);
    state.ttsPitchRepatchTimer = null;

    if (state.ttsAbortController) {
      const ctrl = state.ttsAbortController;
      state.ttsAbortController = null;
      try { ctrl.abort(); } catch (_) {}
    }

    state.ttsPendingSeek = null;
    state.ttsSeekInterrupt = null;
    state.ttsOnResumePrefetch = null;

    if (state.ttsResolveCurrentPlay) {
      const resolvePrev = state.ttsResolveCurrentPlay;
      state.ttsResolveCurrentPlay = null;
      try { resolvePrev(); } catch (_) {}
    }

    ttsAudio.onended = null;
    ttsAudio.onerror = null;
    ttsAudio.onloadedmetadata = null;
    try { ttsAudio.pause(); } catch (_) {}
    revokeActiveTtsBlobUrl();

    state.ttsCurrentChunk = null;
    state.ttsAppliedPitch = 1.0;
    state.ttsPlayingMsgId = null;
    state.ttsPaused = false;
    state.ttsActiveModelId = null;
    state.ttsActiveVoiceApiId = null;
    state.ttsActiveSamplingKey = '';
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    resetTtsScrubState();
    updateTtsIcons();
  }

  function applyLiveSpeedToPlayingAudio() {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    const safeSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));
    const appliedPitch = state.ttsAppliedPitch || 1.0;
    const rate = Math.max(0.5, Math.min(4.0, safeSpeed / appliedPitch));
    setPreservesPitch(ttsAudio, true);
    try { ttsAudio.playbackRate = rate; } catch (_) {}
  }

  function repatchPlayingChunkWithCurrentPitch(forcePlay = false) {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk || !state.ttsCurrentChunk.isPatchableWav) return;
    if (state.ttsPaused && !forcePlay) {
      state.ttsPitchChangedWhilePaused = true;
      return;
    }

    const sessionId = state.ttsSessionId;
    const rawTime = Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0
      ? ttsAudio.currentTime
      : (state.ttsPausedTime || 0);
    const rawDur = Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0
      ? ttsAudio.duration
      : (state.ttsPausedDuration || 0);
    const progress = rawDur > 0 ? Math.max(0, Math.min(0.98, rawTime / rawDur)) : 0;

    const { blob, appliedPitch, playbackRate } = buildPatchedPlaybackSource(
      state.ttsCurrentChunk,
      state.voiceDraft.speed,
      state.voiceDraft.pitch
    );
    state.ttsAppliedPitch = appliedPitch;
    state.ttsPitchChangedWhilePaused = false;

    const oldOnEnded = ttsAudio.onended;
    const oldOnError = ttsAudio.onerror;
    const nextUrl = URL.createObjectURL(blob);
    revokeActiveTtsBlobUrl();
    state.ttsActiveBlobUrl = nextUrl;

    state.ttsRepatching = true;
    ttsAudio.onloadedmetadata = () => {
      if (state.ttsSessionId !== sessionId) return;
      if (progress > 0 && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
        try { ttsAudio.currentTime = Math.min(ttsAudio.duration - 0.05, progress * ttsAudio.duration); } catch (_) {}
      }
      state.ttsRepatching = false;
      setPreservesPitch(ttsAudio, true);
      try { ttsAudio.playbackRate = playbackRate; } catch (_) {}
      updateScrubBarUI();
    };
    ttsAudio.onended = oldOnEnded;
    ttsAudio.onerror = oldOnError;
    ttsAudio.src = nextUrl;
    setPreservesPitch(ttsAudio, true);
    try { ttsAudio.playbackRate = playbackRate; } catch (_) {}
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  function pauseActivePlayback() {
    if (!state.ttsPlayingMsgId || state.ttsPaused) return;
    state.ttsPausedTime = Number.isFinite(ttsAudio.currentTime) ? ttsAudio.currentTime : 0;
    state.ttsPausedDuration = Number.isFinite(ttsAudio.duration) ? ttsAudio.duration : 0;
    try { ttsAudio.pause(); } catch (_) {}
    state.ttsPaused = true;
    updateTtsIcons();
  }

  function resumeActivePlaybackIfCompatible() {
    if (!state.ttsPlayingMsgId || !state.ttsPaused || !state.ttsCurrentChunk) return false;

    const currentVoiceApiId = resolveVoiceApiId(state.ttsId, state.voiceDraft.voice);
    const currentSamplingKey = formatTtsSamplingKey(getActiveTtsSamplingParams(state.ttsId));
    // Restart from beginning ONLY if model, voice, or Gemini sampling params changed (requiring a new TTS request)
    if (
      state.ttsActiveModelId !== state.ttsId ||
      state.ttsActiveVoiceApiId !== currentVoiceApiId ||
      state.ttsActiveSamplingKey !== currentSamplingKey
    ) {
      return false;
    }

    state.ttsPaused = false;
    updateTtsIcons();
    setAudioSessionType('playback');
    if (typeof state.ttsOnResumePrefetch === 'function') {
      const fn = state.ttsOnResumePrefetch;
      state.ttsOnResumePrefetch = null;
      try { fn(); } catch (_) {}
    }

    const desiredPitch = Math.max(0.75, Math.min(1.25, Number(state.voiceDraft.pitch) || 1.0));
    const pitchDiff = Math.abs(desiredPitch - (state.ttsAppliedPitch || 1.0));

    if (state.ttsCurrentChunk.isPatchableWav && (state.ttsPitchChangedWhilePaused || pitchDiff > 0.006)) {
      repatchPlayingChunkWithCurrentPitch(true);
      return true;
    }

    applyLiveSpeedToPlayingAudio();
    const p = ttsAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        // Fallback if iOS released audio buffer during long pause: rebuild Blob at saved time
        if (state.ttsPlayingMsgId && !state.ttsPaused && state.ttsCurrentChunk) {
          repatchPlayingChunkWithCurrentPitch(true);
        }
      });
    }
    return true;
  }

  function playCanonicalChunkOnSingleAudio(canonical, sessionId, onPlaybackStarted = null, startFrac = 0, startPaused = false) {
    return new Promise((resolve, reject) => {
      if (state.ttsSessionId !== sessionId) {
        resolve('aborted');
        return;
      }

      setAudioSessionType('playback');
      state.ttsCurrentChunk = canonical;
      const { blob, appliedPitch, playbackRate } = buildPatchedPlaybackSource(
        canonical,
        state.voiceDraft.speed,
        state.voiceDraft.pitch
      );
      state.ttsAppliedPitch = appliedPitch;

      const blobUrl = URL.createObjectURL(blob);
      revokeActiveTtsBlobUrl();
      state.ttsActiveBlobUrl = blobUrl;

      let settled = false;
      let startedNotified = false;
      const safeStartFrac = Math.max(0, Math.min(0.99, Number(startFrac) || 0));
      let startOffsetApplied = safeStartFrac <= 0;

      const notifyStarted = () => {
        if (startedNotified || state.ttsSessionId !== sessionId) return;
        startedNotified = true;
        if (typeof onPlaybackStarted === 'function') {
          try { onPlaybackStarted(); } catch (_) {}
        }
      };

      let cancelHandle = null;
      let seekHandle = null;
      const finish = (err, reason = 'ended') => {
        if (settled) return;
        settled = true;
        if (state.ttsResolveCurrentPlay === cancelHandle) {
          state.ttsResolveCurrentPlay = null;
        }
        if (state.ttsSeekInterrupt === seekHandle) {
          state.ttsSeekInterrupt = null;
        }
        if (state.ttsOnResumePrefetch) {
          state.ttsOnResumePrefetch = null;
        }
        state.ttsRepatching = false;
        ttsAudio.onended = null;
        ttsAudio.onerror = null;
        ttsAudio.onloadedmetadata = null;
        if (err) reject(err);
        else resolve(reason);
      };
      cancelHandle = () => finish(null, 'aborted');
      seekHandle = () => {
        try { ttsAudio.pause(); } catch (_) {}
        finish(null, 'seek');
      };
      state.ttsResolveCurrentPlay = cancelHandle;
      state.ttsSeekInterrupt = seekHandle;

      const enforceRate = () => {
        if (state.ttsSessionId !== sessionId) return;
        setPreservesPitch(ttsAudio, true);
        const curSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));
        const curRate = Math.max(0.5, Math.min(4.0, curSpeed / (state.ttsAppliedPitch || 1.0)));
        try { ttsAudio.playbackRate = curRate; } catch (_) {}
      };

      const applyStartOffsetIfReady = () => {
        if (state.ttsSessionId !== sessionId) return;
        if (!startOffsetApplied && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
          const targetTime = Math.max(0, Math.min(ttsAudio.duration - 0.05, safeStartFrac * ttsAudio.duration));
          try { ttsAudio.currentTime = targetTime; } catch (_) {}
          startOffsetApplied = true;
          if (state.ttsPaused) {
            state.ttsPausedTime = targetTime;
            state.ttsPausedDuration = ttsAudio.duration;
          }
          state.ttsRepatching = false;
        } else if (startPaused && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
          state.ttsPausedTime = Number.isFinite(ttsAudio.currentTime) ? ttsAudio.currentTime : 0;
          state.ttsPausedDuration = ttsAudio.duration;
          state.ttsRepatching = false;
        }
        enforceRate();
        updateScrubBarUI();
      };

      if (!startOffsetApplied) {
        state.ttsRepatching = true;
      }

      ttsAudio.onloadedmetadata = applyStartOffsetIfReady;
      ttsAudio.onended = () => finish(null, 'ended');
      ttsAudio.onerror = () => finish(new Error('Ошибка воспроизведения аудио'));

      ttsAudio.src = blobUrl;
      setPreservesPitch(ttsAudio, true);
      try { ttsAudio.playbackRate = playbackRate; } catch (_) {}

      if (startPaused) {
        state.ttsPaused = true;
        state.ttsOnResumePrefetch = notifyStarted;
        try { ttsAudio.pause(); } catch (_) {}
        if (ttsAudio.readyState >= 1) {
          applyStartOffsetIfReady();
        }
        updateTtsIcons();
        return;
      }

      const playPromise = ttsAudio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            applyStartOffsetIfReady();
            notifyStarted();
          })
          .catch((err) => {
            if (state.ttsSessionId !== sessionId) {
              finish(null, 'aborted');
            } else {
              finish(err || new Error('Автовоспроизведение заблокировано iOS'));
            }
          });
      } else {
        applyStartOffsetIfReady();
        notifyStarted();
      }
    });
  }

  function findMessageById(msgId) {
    const chat = getActiveChat();
    if (chat) {
      const found = chat.messages.find((m) => m.id === msgId);
      if (found) return found;
    }
    for (let i = 0; i < state.chats.length; i++) {
      const found = state.chats[i].messages.find((m) => m.id === msgId);
      if (found) return found;
    }
    return null;
  }

  async function togglePlayback(msgId, fromUserGesture = true) {
    if (state.micState !== 'idle') return;

    if (state.ttsPlayingMsgId === msgId) {
      if (!state.ttsPaused) {
        if (state.ttsCurrentChunk && ttsAudio.src && ttsAudio.src !== SILENT_WAV_URL) {
          pauseActivePlayback();
        } else {
          // Still fetching first chunk before audio began -> cancel cleanly
          stopActivePlayback();
        }
        return;
      }
      // Currently paused on the same message: resume unless voice or TTS model changed
      if (resumeActivePlaybackIfCompatible()) {
        return;
      }
    }

    stopActivePlayback();

    const msg = findMessageById(msgId);
    if (!msg) return;

    const rawText = msg.role === 'user' ? (msg.text || '') : (msg.plainText || '');
    const cleaned = cleanTextForTts(rawText, state.ttsId);
    const chunks = chunkTextForTts(cleaned);

    if (chunks.length === 0) {
      showToast('Нет текста для озвучки');
      return;
    }

    // Synchronous silent WAV prime inside tap gesture for iOS Safari autoplay & background retention
    if (fromUserGesture) {
      unlockAudioSyncInUserGesture(true);
    } else {
      setAudioSessionType('playback');
    }

    const ttsId = state.ttsId;
    const voiceApiId = resolveVoiceApiId(ttsId, state.voiceDraft.voice);
    const samplingParams = getActiveTtsSamplingParams(ttsId);
    const samplingKey = formatTtsSamplingKey(samplingParams);

    const sessionId = ++state.ttsSessionId;
    const controller = new AbortController();
    state.ttsAbortController = controller;
    state.ttsPlayingMsgId = msgId;
    state.ttsPaused = false;
    state.ttsActiveModelId = ttsId;
    state.ttsActiveVoiceApiId = voiceApiId;
    state.ttsActiveSamplingKey = samplingKey;
    state.ttsPausedTime = 0;
    state.ttsPausedDuration = 0;
    state.ttsPitchChangedWhilePaused = false;
    state.ttsChunkWeights = chunks.map(getSpeakableCharWeight);
    state.ttsChunkActualSec = new Array(chunks.length).fill(null);
    state.ttsChunkLoaded = new Array(chunks.length).fill(false);
    state.ttsCanonicalChunks = new Array(chunks.length).fill(null);
    state.ttsActiveChunkIndex = -1;
    state.ttsLastChunkFrac = 0;
    state.ttsRepatching = false;
    state.ttsPendingSeek = null;
    state.ttsSeekInterrupt = null;
    state.ttsOnResumePrefetch = null;
    state.ttsScrubDragging = false;
    state.ttsScrubDragPct = 0;
    updateTtsIcons();

    try {
      // Hold at most 1 lookahead chunk (i + 1) buffered ahead of currently playing chunk i.
      // Once chunk (i + 1) is ready in memory/cache, no further chunk (i + 2) is requested
      // until chunk (i + 1) actually starts playing.
      const chunkBuffer = new Array(chunks.length).fill(null);

      const ensureChunkRequested = (idx) => {
        if (idx < 0 || idx >= chunks.length) return null;
        if (state.ttsSessionId !== sessionId) return null;
        if (!chunkBuffer[idx]) {
          const p = fetchTtsChunkCanonicalWav(chunks[idx], ttsId, voiceApiId, controller.signal, samplingParams)
            .then((canonical) => {
              if (state.ttsSessionId === sessionId) {
                state.ttsCanonicalChunks[idx] = canonical;
                state.ttsChunkLoaded[idx] = true;
                const durSec = getCanonicalWavDurationSec(canonical);
                if (durSec) state.ttsChunkActualSec[idx] = durSec;
                updateScrubBarUI();
              }
              return canonical;
            });
          p.catch(() => {});
          chunkBuffer[idx] = p;
        }
        return chunkBuffer[idx];
      };

      ensureChunkRequested(0);

      let i = 0;
      let startFrac = 0;
      let startPaused = false;

      while (i < chunks.length) {
        if (state.ttsSessionId !== sessionId) return;

        const canonical = state.ttsCanonicalChunks[i] || (await ensureChunkRequested(i));
        if (state.ttsSessionId !== sessionId) return;

        if (state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          continue;
        }

        state.ttsActiveChunkIndex = i;
        state.ttsLastChunkFrac = startFrac;
        updateScrubBarUI();

        // Trigger download ONLY for the single immediate next chunk (i + 1) once chunk i starts playing
        const playResult = await playCanonicalChunkOnSingleAudio(
          canonical,
          sessionId,
          () => {
            if (i + 1 < chunks.length && !chunkBuffer[i + 1]) {
              ensureChunkRequested(i + 1);
            }
          },
          startFrac,
          startPaused
        );

        if (state.ttsSessionId !== sessionId) return;

        if (playResult === 'seek' && state.ttsPendingSeek) {
          const req = state.ttsPendingSeek;
          state.ttsPendingSeek = null;
          i = req.chunkIndex;
          startFrac = req.chunkFrac;
          startPaused = Boolean(req.paused);
          continue;
        }

        state.ttsLastChunkFrac = 1;
        updateScrubBarUI();
        i += 1;
        startFrac = 0;
        startPaused = false;
      }
    } catch (err) {
      if (state.ttsSessionId !== sessionId || (err && err.name === 'AbortError')) {
        return;
      }
      showToast(err && err.message ? err.message : 'Ошибка озвучки TTS');
    } finally {
      if (state.ttsSessionId === sessionId) {
        state.ttsAbortController = null;
        state.ttsCurrentChunk = null;
        state.ttsAppliedPitch = 1.0;
        revokeActiveTtsBlobUrl();
        state.ttsPlayingMsgId = null;
        state.ttsPaused = false;
        state.ttsActiveModelId = null;
        state.ttsActiveVoiceApiId = null;
        state.ttsActiveSamplingKey = '';
        state.ttsPausedTime = 0;
        state.ttsPausedDuration = 0;
        state.ttsPitchChangedWhilePaused = false;
        resetTtsScrubState();
        updateTtsIcons();
      }
    }
  }

  function applyTtsButtonState(btn, msgId) {
    const isTarget = msgId === state.ttsPlayingMsgId;
    const isPlaying = isTarget && !state.ttsPaused;
    const isPaused = isTarget && state.ttsPaused;
    btn.innerHTML = isPlaying ? ICONS.pauseAudio : ICONS.speaker;
    btn.classList.toggle('speaking', isPlaying);
    btn.classList.toggle('active', isPaused);
    btn.setAttribute('aria-label', isPlaying ? 'Пауза' : (isPaused ? 'Продолжить озвучку' : 'Озвучить'));
  }

  function getCanonicalWavDurationSec(canonical) {
    if (!canonical || !canonical.isPatchableWav || !canonical.originalWav) return null;
    const byteRate = (canonical.origSampleRate || 0) * (canonical.blockAlign || 0);
    if (!byteRate) return null;
    const buf = canonical.originalWav;
    let dataBytes = Math.max(0, buf.byteLength - 44);
    if (buf.byteLength >= 44) {
      const view = new DataView(buf);
      let off = 12;
      while (off + 8 <= buf.byteLength) {
        const id = String.fromCharCode(
          view.getUint8(off),
          view.getUint8(off + 1),
          view.getUint8(off + 2),
          view.getUint8(off + 3)
        );
        const size = view.getUint32(off + 4, true);
        if (id === 'data') {
          dataBytes = Math.min(size, Math.max(0, buf.byteLength - (off + 8)));
          break;
        }
        off += 8 + size + (size % 2);
      }
    }
    const sec = dataBytes / byteRate;
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  }

  function getSpeakableCharWeight(chunkText) {
    if (!chunkText) return 1;
    const stripped = String(chunkText)
      .replace(TTS_ANY_TOKEN_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return Math.max(1, stripped.length);
  }

  function resetTtsScrubState() {
    state.ttsChunkWeights = [];
    state.ttsChunkActualSec = [];
    state.ttsChunkLoaded = [];
    state.ttsCanonicalChunks = [];
    state.ttsActiveChunkIndex = -1;
    state.ttsLastChunkFrac = 0;
    state.ttsRepatching = false;
    state.ttsSeekInterrupt = null;
    state.ttsPendingSeek = null;
    state.ttsOnResumePrefetch = null;
    state.ttsScrubDragging = false;
    state.ttsScrubDragPct = 0;
    if (ttsScrubBar) {
      ttsScrubBar.classList.remove('is-scrubbing');
    }
  }

  function computeTtsDurationModel() {
    const weights = state.ttsChunkWeights;
    if (!state.ttsPlayingMsgId || !Array.isArray(weights) || weights.length === 0) {
      return { durs: [], totalDur: 0, loadedDur: 0, maxLoadedChunkIdx: -1, bufferedPct: 0 };
    }

    let sumActualSec = 0;
    let sumActualWeight = 0;
    for (let k = 0; k < weights.length; k++) {
      const sec = state.ttsChunkActualSec[k];
      if (typeof sec === 'number' && sec > 0) {
        sumActualSec += sec;
        sumActualWeight += weights[k];
      }
    }
    const secPerChar = sumActualWeight > 0 ? (sumActualSec / sumActualWeight) : 0.068;

    const durs = new Array(weights.length);
    let totalDur = 0;
    for (let k = 0; k < weights.length; k++) {
      const actual = state.ttsChunkActualSec[k];
      const d = (typeof actual === 'number' && actual > 0) ? actual : (weights[k] * secPerChar);
      durs[k] = d;
      totalDur += d;
    }

    let maxLoadedChunkIdx = -1;
    let loadedDur = 0;
    for (let k = 0; k < weights.length; k++) {
      if (state.ttsChunkLoaded[k] && state.ttsCanonicalChunks[k]) {
        maxLoadedChunkIdx = k;
        loadedDur += durs[k];
      } else {
        break;
      }
    }

    const bufferedPct = totalDur > 0 ? Math.max(0, Math.min(100, (loadedDur / totalDur) * 100)) : 0;
    return { durs, totalDur, loadedDur, maxLoadedChunkIdx, bufferedPct };
  }

  function computeTtsScrubMetrics() {
    const model = computeTtsDurationModel();
    if (model.totalDur <= 0) {
      return { bufferedPct: 0, playedPct: 0 };
    }

    const bufferedPct = model.bufferedPct;

    if (state.ttsScrubDragging) {
      const clampedDrag = Math.max(0, Math.min(bufferedPct, state.ttsScrubDragPct));
      state.ttsScrubDragPct = clampedDrag;
      return { bufferedPct, playedPct: clampedDrag };
    }

    let playedPct = 0;
    const activeIdx = state.ttsActiveChunkIndex;
    if (activeIdx >= 0 && activeIdx < model.durs.length) {
      let completedDur = 0;
      for (let k = 0; k < activeIdx; k++) {
        completedDur += model.durs[k];
      }

      let frac = state.ttsLastChunkFrac || 0;
      if (state.ttsPaused) {
        if (state.ttsPausedDuration > 0) {
          frac = Math.max(0, Math.min(1, (state.ttsPausedTime || 0) / state.ttsPausedDuration));
        }
      } else if (!state.ttsRepatching && ttsAudio.src && ttsAudio.src !== SILENT_WAV_URL && Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {
        frac = Math.max(0, Math.min(1, (ttsAudio.currentTime || 0) / ttsAudio.duration));
        state.ttsLastChunkFrac = frac;
      }

      const playedDur = completedDur + (model.durs[activeIdx] * frac);
      playedPct = Math.max(0, Math.min(bufferedPct, (playedDur / model.totalDur) * 100));
    }

    return { bufferedPct, playedPct };
  }

  function mapPercentToChunkTarget(rawPct) {
    const model = computeTtsDurationModel();
    if (model.maxLoadedChunkIdx < 0 || model.totalDur <= 0 || model.loadedDur <= 0) {
      return null;
    }

    const clampedPct = Math.max(0, Math.min(model.bufferedPct, Number(rawPct) || 0));
    const maxSec = Math.max(0, model.loadedDur - 0.05);
    const targetSec = Math.max(0, Math.min(maxSec, (clampedPct / 100) * model.totalDur));

    let acc = 0;
    for (let k = 0; k <= model.maxLoadedChunkIdx; k++) {
      const segDur = model.durs[k];
      if (targetSec < acc + segDur || k === model.maxLoadedChunkIdx) {
        const localSec = Math.max(0, targetSec - acc);
        const chunkFrac = segDur > 0 ? Math.max(0, Math.min(0.99, localSec / segDur)) : 0;
        return { chunkIndex: k, chunkFrac, clampedPct };
      }
      acc += segDur;
    }
    return null;
  }

  function seekActiveTtsToPercent(rawPct) {
    if (!state.ttsPlayingMsgId) return;
    const target = mapPercentToChunkTarget(rawPct);
    if (!target) {
      updateScrubBarUI();
      return;
    }

    if (
      target.chunkIndex === state.ttsActiveChunkIndex &&
      state.ttsCurrentChunk &&
      ttsAudio.src &&
      ttsAudio.src !== SILENT_WAV_URL &&
      Number.isFinite(ttsAudio.duration) &&
      ttsAudio.duration > 0
    ) {
      const newTime = Math.max(0, Math.min(ttsAudio.duration - 0.05, target.chunkFrac * ttsAudio.duration));
      try { ttsAudio.currentTime = newTime; } catch (_) {}
      state.ttsLastChunkFrac = target.chunkFrac;
      if (state.ttsPaused) {
        state.ttsPausedTime = newTime;
        state.ttsPausedDuration = ttsAudio.duration;
      }
      updateScrubBarUI();
      return;
    }

    state.ttsPendingSeek = {
      chunkIndex: target.chunkIndex,
      chunkFrac: target.chunkFrac,
      paused: state.ttsPaused
    };
    state.ttsLastChunkFrac = target.chunkFrac;
    if (typeof state.ttsSeekInterrupt === 'function') {
      state.ttsSeekInterrupt();
    } else {
      updateScrubBarUI();
    }
  }

  function updateScrubBarUI() {
    const isPlaying = Boolean(state.ttsPlayingMsgId && !state.ttsPaused);
    const isPaused = Boolean(state.ttsPlayingMsgId && state.ttsPaused);

    if (scrubPlayBtn) {
      scrubPlayBtn.innerHTML = isPlaying ? ICONS.pauseAudio : ICONS.playAudio;
      scrubPlayBtn.classList.toggle('is-playing', isPlaying);
      scrubPlayBtn.setAttribute('aria-label', isPlaying ? 'Пауза' : (isPaused ? 'Продолжить озвучку' : 'Озвучить последнее сообщение'));
    }

    if (ttsScrubBar) {
      const { bufferedPct, playedPct } = computeTtsScrubMetrics();
      ttsScrubBar.style.setProperty('--scrub-buffered', `${bufferedPct.toFixed(2)}%`);
      ttsScrubBar.style.setProperty('--scrub-progress', `${playedPct.toFixed(2)}%`);
    }
  }

  function getLastPlayableAssistantMessage() {
    const chat = getActiveChat();
    if (!chat || !Array.isArray(chat.messages)) return null;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m && m.role === 'assistant' && !m.isError && !m.liveThinking && (m.plainText || '').trim()) {
        return m;
      }
    }
    return null;
  }

  const scrubDrag = {
    pointerId: null,
    startX: 0,
    dragging: false,
    suppressClickUntil: 0
  };

  function getScrubClampedPctForClientX(clientX) {
    if (!ttsScrubBar) return 0;
    const rect = ttsScrubBar.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const rawPct = ((clientX - rect.left) / rect.width) * 100;
    const { bufferedPct } = computeTtsDurationModel();
    return Math.max(0, Math.min(bufferedPct, rawPct));
  }

  function finishScrubDrag(commitSeek) {
    if (scrubDrag.pointerId === null) return;
    const wasDragging = scrubDrag.dragging;
    const pid = scrubDrag.pointerId;
    scrubDrag.pointerId = null;
    scrubDrag.dragging = false;

    if (ttsScrubBar) {
      ttsScrubBar.classList.remove('is-scrubbing');
      try {
        if (ttsScrubBar.hasPointerCapture && ttsScrubBar.hasPointerCapture(pid)) {
          ttsScrubBar.releasePointerCapture(pid);
        }
      } catch (_) {}
    }

    if (wasDragging) {
      scrubDrag.suppressClickUntil = Date.now() + 400;
      const finalPct = state.ttsScrubDragPct;
      state.ttsScrubDragging = false;
      if (commitSeek) {
        seekActiveTtsToPercent(finalPct);
      } else {
        updateScrubBarUI();
      }
    } else {
      state.ttsScrubDragging = false;
    }
  }

  if (ttsScrubBar) {
    ttsScrubBar.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!state.ttsPlayingMsgId) return;
      const model = computeTtsDurationModel();
      if (model.bufferedPct <= 0) return;

      scrubDrag.pointerId = e.pointerId;
      scrubDrag.startX = e.clientX;
      scrubDrag.dragging = false;
    });

    window.addEventListener('pointermove', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      if (!state.ttsPlayingMsgId) {
        finishScrubDrag(false);
        return;
      }

      if (!scrubDrag.dragging) {
        if (Math.abs(e.clientX - scrubDrag.startX) < 6) return;
        scrubDrag.dragging = true;
        state.ttsScrubDragging = true;
        ttsScrubBar.classList.add('is-scrubbing');
        try { ttsScrubBar.setPointerCapture(e.pointerId); } catch (_) {}
      }

      const clampedPct = getScrubClampedPctForClientX(e.clientX);
      state.ttsScrubDragPct = clampedPct;
      updateScrubBarUI();
    });

    window.addEventListener('pointerup', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      if (scrubDrag.dragging) {
        state.ttsScrubDragPct = getScrubClampedPctForClientX(e.clientX);
      }
      finishScrubDrag(true);
    });

    window.addEventListener('pointercancel', (e) => {
      if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;
      finishScrubDrag(false);
    });

    ttsScrubBar.addEventListener('click', (e) => {
      if (Date.now() < scrubDrag.suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);
  }

  if (scrubPlayBtn) {
    scrubPlayBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      if (Date.now() < scrubDrag.suppressClickUntil) return;
      if (state.ttsPlayingMsgId) {
        togglePlayback(state.ttsPlayingMsgId, true);
        return;
      }
      const lastAi = getLastPlayableAssistantMessage();
      if (!lastAi) {
        showToast('Нет ответа ИИ для озвучки');
        return;
      }
      togglePlayback(lastAi.id, true);
    });
  }

  function updateTtsIcons() {
    document.querySelectorAll('[data-tts-btn]').forEach((btn) => {
      applyTtsButtonState(btn, btn.dataset.ttsBtn);
    });
    updateScrubBarUI();
  }

  bus.on('mic:starting', () => stopActivePlayback());
  bus.on('ai:done', (info) => {
    if (info && info.msgId && state.autoTts && state.micState === 'idle') {
      togglePlayback(info.msgId, false);
    }
  });

  APP.tts = {
    toggle: togglePlayback,
    stop: stopActivePlayback,
    unlockSync: unlockAudioSyncInUserGesture,
    applyLiveSpeed: applyLiveSpeedToPlayingAudio,
    repatchPitch: repatchPlayingChunkWithCurrentPitch,
    seekPercent: seekActiveTtsToPercent,
    updateIcons: updateTtsIcons,
    applyBtnState: applyTtsButtonState,
    getVoices: getVoicesForTtsModel,
    resolveVoiceName: resolveVoiceDisplayName,
    resolveVoiceApiId,
    ensureValidVoice: ensureValidVoiceForCurrentTts,
    fetchModels: fetchOpenRouterTtsModels,
    fetchElevenVoices: fetchElevenLabsByokVoices
  };
})(window.APP = window.APP || {});
