(function () {
  'use strict';

  /* =========================================================================
     CONSTANTS & CATALOGS
     ========================================================================= */
  const DB_NAME = 'OpenRouterPWA_DB';
  const DB_VERSION = 2;
  const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';

  const ALL_THINKING_LEVELS = [
    { id: 'none', label: 'None' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' }
  ];

  // Fallback Gemini list used only before first successful GET /api/v1/models
  const FALLBACK_GEMINI_MODELS = [
    {
      id: 'google/gemini-2.5-pro',
      label: '2.5 Pro',
      fullName: 'Google: Gemini 2.5 Pro',
      supportsFlex: true,
      supportsReasoning: true,
      thinkingLevels: ['low', 'medium', 'high'],
      isFree: false,
      pricing: { prompt: 0, completion: 0 }
    },
    {
      id: 'google/gemini-2.5-flash',
      label: '2.5 Flash',
      fullName: 'Google: Gemini 2.5 Flash',
      supportsFlex: true,
      supportsReasoning: true,
      thinkingLevels: ['none', 'low', 'medium', 'high'],
      isFree: false,
      pricing: { prompt: 0, completion: 0 }
    },
    {
      id: 'google/gemini-2.5-flash-lite',
      label: '2.5 Flash-Lite',
      fullName: 'Google: Gemini 2.5 Flash-Lite',
      supportsFlex: true,
      supportsReasoning: true,
      thinkingLevels: ['none', 'low', 'medium', 'high'],
      isFree: false,
      pricing: { prompt: 0, completion: 0 }
    }
  ];

  const TTS_MODELS = [
    { id: 'google/gemini-3.8-flash-lite-tts', name: 'Gemini 3.8 Flash Lite TTS', usdPer1MChars: 9 },
    { id: 'google/gemini-3.8-flash-tts', name: 'Gemini 3.8 Flash TTS', usdPer1MChars: 13 },
    { id: 'x-ai/grok-voice-tts-1.0', name: 'Grok Voice TTS 1.0', usdPer1MChars: 15 },
    { id: 'fish-audio/drama-3', name: 'Fish Audio Drama 3', usdPer1MUtf8Bytes: 10 },
    { id: 'fish-audio/s2.1-pro', name: 'Fish Audio S2.1 Pro', usdPer1MUtf8Bytes: 15 },
    { id: 'fish-audio/s2.1-pro-free:free', name: 'Fish Audio S2.1 Pro (:free)', usdPer1MUtf8Bytes: 0, isFree: true },
    { id: 'elevenlabs/eleven-v4-turbo', name: 'Eleven v4 Turbo', usdPer1MChars: 40 },
    { id: 'elevenlabs-byok', name: 'ElevenLabs BYOK', usdPer1MChars: 0 }
  ];

  const TTS_MODEL_CAPS_PROFILES = {
    gemini: {
      supportsVoiceId: false,
      supportsVoiceClone: false,
      sampling: {
        temperature: { supported: true, min: 0.00, max: 2.00, step: 0.05, default: 1.00 },
        topP:        { supported: true, min: 0.01, max: 1.00, step: 0.01, default: 0.95 },
        topK:        { supported: true, min: 1,    max: 100,  step: 1,    default: 40 }
      }
    },
    fish: {
      supportsVoiceId: true,
      supportsVoiceClone: true,
      sampling: {
        temperature: { supported: true,  min: 0.00, max: 1.00, step: 0.05, default: 0.70 },
        topP:        { supported: true,  min: 0.10, max: 1.00, step: 0.01, default: 0.70 },
        topK:        { supported: false, min: 1,    max: 100,  step: 1,    default: 40 }
      }
    },
    none: {
      supportsVoiceId: false,
      supportsVoiceClone: false,
      sampling: {
        temperature: { supported: false, min: 0.00, max: 2.00, step: 0.05, default: 1.00 },
        topP:        { supported: false, min: 0.01, max: 1.00, step: 0.01, default: 0.95 },
        topK:        { supported: false, min: 1,    max: 100,  step: 1,    default: 40 }
      }
    }
  };

  function isFishTtsModel(ttsId) {
    return String(ttsId || '').toLowerCase().startsWith('fish-audio/');
  }

  function getTtsModelCapabilities(ttsId) {
    const lower = String(ttsId || '').toLowerCase();
    if (lower.startsWith('google/gemini-')) return TTS_MODEL_CAPS_PROFILES.gemini;
    if (lower.startsWith('fish-audio/')) return TTS_MODEL_CAPS_PROFILES.fish;
    return TTS_MODEL_CAPS_PROFILES.none;
  }

  function ttsModelSupportsVoiceId(ttsId) {
    return Boolean(getTtsModelCapabilities(ttsId).supportsVoiceId);
  }

  function ttsModelSupportsParam(ttsId, key) {
    const caps = getTtsModelCapabilities(ttsId);
    return Boolean(caps && caps.sampling && caps.sampling[key] && caps.sampling[key].supported);
  }

  function getTtsParamSpec(ttsId, key) {
    const caps = getTtsModelCapabilities(ttsId);
    return (caps && caps.sampling && caps.sampling[key]) || TTS_MODEL_CAPS_PROFILES.none.sampling[key];
  }

  function getTtsParamDefaultForModel(ttsId, key) {
    return getTtsParamSpec(ttsId, key).default;
  }

  function clampTtsParamForModel(ttsId, key, raw) {
    const spec = getTtsParamSpec(ttsId, key);
    const n = Number(raw);
    if (!Number.isFinite(n)) return spec.default;
    const clamped = Math.max(spec.min, Math.min(spec.max, n));
    if (key === 'topK') return Math.round(clamped);
    return Math.round(clamped * 100) / 100;
  }

  function normalizeFishVoiceIdInput(raw) {
    const s = String(raw || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (!s) return '';
    const urlMatch = s.match(/fish\.audio\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?m\/([a-zA-Z0-9_-]+)/i);
    if (urlMatch && urlMatch[1]) {
      return urlMatch[1].trim();
    }
    return s;
  }

  const utf8TextEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function getUtf8ByteLength(str) {
    const s = String(str || '');
    if (utf8TextEncoder) return utf8TextEncoder.encode(s).length;
    try {
      return unescape(encodeURIComponent(s)).length;
    } catch (_) {
      return s.length;
    }
  }

  function computeSimpleHash(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${(h >>> 0).toString(36)}_${s.length}`;
  }

  function arrayBufferToBase64(arrayBuf) {
    const bytes = new Uint8Array(arrayBuf);
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(''));
  }

  function base64ToUint8Array(b64) {
    const bin = atob(String(b64 || ''));
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function extractFishPresetFields(src) {
    const o = src && typeof src === 'object' ? src : {};
    return {
      fishVoiceId: normalizeFishVoiceIdInput(typeof o.fishVoiceId === 'string' ? o.fishVoiceId : ''),
      fishSampleId: typeof o.fishSampleId === 'string' ? o.fishSampleId : '',
      fishSampleName: typeof o.fishSampleName === 'string' ? o.fishSampleName : '',
      fishSampleFormat: o.fishSampleFormat === 'wav' ? 'wav' : (o.fishSampleFormat === 'mp3' ? 'mp3' : ''),
      fishSampleSize: Number.isFinite(Number(o.fishSampleSize)) ? Math.max(0, Number(o.fishSampleSize)) : 0,
      fishSampleHash: typeof o.fishSampleHash === 'string' ? o.fishSampleHash : '',
      fishSampleTranscript: typeof o.fishSampleTranscript === 'string' ? o.fishSampleTranscript : ''
    };
  }

  function clampTtsTemperature(v, ttsId = null) {
    return clampTtsParamForModel(ttsId || 'google/gemini-3.8-flash-lite-tts', 'temperature', v);
  }

  function clampTtsTopP(v, ttsId = null) {
    return clampTtsParamForModel(ttsId || 'google/gemini-3.8-flash-lite-tts', 'topP', v);
  }

  function clampTtsTopK(v, ttsId = null) {
    return clampTtsParamForModel(ttsId || 'google/gemini-3.8-flash-lite-tts', 'topK', v);
  }

  function getActiveTtsSamplingParams(ttsId) {
    const d = state.voiceDraft || {};
    const out = {};
    let hasAny = false;
    if (ttsModelSupportsParam(ttsId, 'temperature')) {
      out.temperature = clampTtsParamForModel(ttsId, 'temperature', d.temperature);
      hasAny = true;
    }
    if (ttsModelSupportsParam(ttsId, 'topP')) {
      out.topP = clampTtsParamForModel(ttsId, 'topP', d.topP);
      hasAny = true;
    }
    if (ttsModelSupportsParam(ttsId, 'topK')) {
      out.topK = clampTtsParamForModel(ttsId, 'topK', d.topK);
      hasAny = true;
    }
    return hasAny ? out : null;
  }

  function formatTtsSamplingKey(params) {
    if (!params) return '';
    const parts = [];
    if (typeof params.temperature === 'number') parts.push(`t=${params.temperature.toFixed(2)}`);
    if (typeof params.topP === 'number') parts.push(`p=${params.topP.toFixed(2)}`);
    if (typeof params.topK === 'number') parts.push(`k=${params.topK}`);
    return parts.join(',');
  }

  function createDefaultVoicePresets() {
    return [
      Object.assign({
        id: 'vp-1',
        name: 'Voice 1',
        ttsId: 'google/gemini-3.8-flash-lite-tts',
        voice: 'Puck',
        speed: 1.15,
        pitch: 1.00,
        temperature: 1.00,
        topP: 0.95,
        topK: 40
      }, extractFishPresetFields()),
      Object.assign({
        id: 'vp-2',
        name: 'Voice 2',
        ttsId: 'google/gemini-3.8-flash-lite-tts',
        voice: 'Zephyr',
        speed: 1.25,
        pitch: 0.96,
        temperature: 1.00,
        topP: 0.95,
        topK: 40
      }, extractFishPresetFields()),
      Object.assign({
        id: 'vp-3',
        name: 'Voice 3',
        ttsId: 'google/gemini-3.8-flash-lite-tts',
        voice: 'Charon',
        speed: 1.00,
        pitch: 0.92,
        temperature: 1.00,
        topP: 0.95,
        topK: 40
      }, extractFishPresetFields()),
      Object.assign({
        id: 'vp-4',
        name: 'Voice 4',
        ttsId: 'google/gemini-3.8-flash-lite-tts',
        voice: 'Fenrir',
        speed: 1.10,
        pitch: 0.88,
        temperature: 1.00,
        topP: 0.95,
        topK: 40
      }, extractFishPresetFields())
    ];
  }

  function normalizeVoicePresetObj(raw, fallbackId, fallbackName, fallbackTtsId = '') {
    const o = raw && typeof raw === 'object' ? raw : {};
    const validTtsId = o.ttsId && TTS_MODELS.some((t) => t.id === o.ttsId)
      ? o.ttsId
      : (fallbackTtsId && TTS_MODELS.some((t) => t.id === fallbackTtsId) ? fallbackTtsId : '');
    const paramModel = validTtsId || 'google/gemini-3.8-flash-lite-tts';
    const rawSpeed = Number(o.speed);
    const rawPitch = Number(o.pitch);
    return Object.assign({
      id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : fallbackId,
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : fallbackName,
      ttsId: validTtsId,
      voice: typeof o.voice === 'string' && o.voice.trim() ? o.voice.trim() : 'Puck',
      speed: Number.isFinite(rawSpeed) ? Math.max(0.70, Math.min(1.60, rawSpeed)) : 1.00,
      pitch: Number.isFinite(rawPitch) ? Math.max(0.75, Math.min(1.25, rawPitch)) : 1.00,
      temperature: o.temperature !== undefined
        ? clampTtsParamForModel(paramModel, 'temperature', o.temperature)
        : getTtsParamDefaultForModel(paramModel, 'temperature'),
      topP: o.topP !== undefined
        ? clampTtsParamForModel(paramModel, 'topP', o.topP)
        : getTtsParamDefaultForModel(paramModel, 'topP'),
      topK: o.topK !== undefined
        ? clampTtsParamForModel(paramModel, 'topK', o.topK)
        : getTtsParamDefaultForModel(paramModel, 'topK')
    }, extractFishPresetFields(o));
  }

  const STT_MODELS = [
    { id: 'openai/whisper-large-v3', name: 'Whisper Large v3', usdPerMin: 0.0015 },
    { id: 'x-ai/grok-stt-2.0', name: 'Grok STT 2.0', usdPerMin: 0.00168 },
    { id: 'google/gemini-3.5-transcribe', name: 'Gemini 3.5 Transcribe', usdPerMin: 0.005 }
  ];

  // Morph is fixed to Off at this stage
  const MORPH_MODES = [
    { id: 'off', name: 'Off' }
  ];

  const GEMINI_VOICES = [
    'Puck', 'Zephyr', 'Aoede', 'Charon',
    'Fenrir', 'Kore', 'Leda', 'Orus',
    'Perseus', 'Callirrhoe', 'Autonoe', 'Enceladus',
    'Iapetus', 'Umbriel', 'Algieba', 'Despina',
    'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia',
    'Achernar', 'Alnilam', 'Schedar', 'Gacrux',
    'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix',
    'Sadachbia', 'Sadaltager', 'Sulafat'
  ];

  const GROK_FALLBACK_VOICES = ['Ara', 'Rex', 'Sal', 'Eve', 'Leo'];

  const ELEVENLABS_OPENROUTER_FALLBACK_VOICES = [
    'Rachel', 'Aria', 'Roger', 'Sarah', 'Charlie',
    'George', 'Callum', 'Liam', 'Charlotte', 'Alice'
  ];

  const ELEVENLABS_BYOK_FALLBACK_VOICES = [
    { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel' },
    { id: '9BWtsMINqrJLrRacOk9x', name: 'Aria' },
    { id: 'CwhRBWXzGAHq8TQ4Fs17', name: 'Roger' },
    { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah' },
    { id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie' },
    { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George' },
    { id: 'N2lVS1w4EtoT3dr4eOWO', name: 'Callum' },
    { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' }
  ];

  const INITIAL_CHATS = [
    {
      id: 'chat-1',
      title: 'Фиксы Thinking, Tier-2 и карточки',
      date: 'Сегодня · 16:12',
      pinned: false,
      order: 0,
      messages: [
        {
          id: 'm1',
          role: 'user',
          timestamp: '16:08  •  25/11/26',
          collapsed: false,
          text: 'Поправь три момента: при раскрытии Thinking кнопка Flex не должна пропадать, а заголовок Thinking должен быть на том же тёмном фоне #15161a. Второй ряд кнопок над вводом в отжатом виде сделай цвета поля ввода, в нажатом — цвета кнопки Save. И плашку моего сообщения подними до #1e1f24.'
        },
        {
          id: 'm2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '16:09  •  25/11/26',
          collapsed: false,
          html: '<p>Все три правки применены строго по спецификации без лишних обводок и рамок:</p><ul><li><strong>Меню моделей и Thinking:</strong> ограничение высоты <code>.gemini-model-menu</code> привязано к <code>calc(100dvh - env(safe-area-inset-top) - 96px)</code>, а заголовок <code>Thinking level</code> и его опции объединены в единую тёмную капсулу <code>#15161a</code> — строка <code>Flex : On / Off</code> остаётся полностью видимой под ним при раскрытом списке.</li><li><strong>Кнопки Tier-2 и Save:</strong> отжатые пиллы используют <code>#2e3038</code> (в тон полю ввода), а нажатые — ровно цвета кнопки <code>Save</code> (<code>#cfd2da</code> / <code>#121316</code>).</li><li><strong>Карточка пользователя:</strong> фон <code>.msg-user-card</code> переведён на <code>#1e1f24</code> с плавным градиентом сворачивания в тот же оттенок.</li></ul>',
          plainText: 'Меню моделей расширено до calc(100dvh - env(safe-area-inset-top) - 96px), Thinking level и уровни объединены в единый блок #15161a с видимым Flex снизу; отжатые кнопки Tier-2 используют #2e3038, нажатые — цвета Save (#cfd2da / #121316); карточка пользователя переведена на #1e1f24.'
        },
        {
          id: 'm3',
          role: 'user',
          timestamp: '16:10  •  25/11/26',
          collapsed: false,
          text: 'Проверь сворачивание длинных сообщений, кнопку «•••» справа внизу для метаданных и блокировку всего интерфейса при записи с микрофона.'
        },
        {
          id: 'm4',
          role: 'assistant',
          model: '4 Hydrogen',
          timestamp: '16:11  •  25/11/26',
          collapsed: false,
          html: '<p>Нажмите стрелку справа под любым сообщением для сворачивания до 3 строк или <code>•••</code>, чтобы увидеть время и модель генерации без загромождения ленты. При прокрутке вверх по центру над доком появляется кнопка быстрого возврата вниз.</p><p>Тап по <code>#btn-mic</code> закрывает открытые панели, блокирует весь интерфейс кроме кнопки остановки, а после остановки
