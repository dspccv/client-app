(function () {
  'use strict';

  /* =========================================================================
     CONSTANTS & CATALOGS (STEP 4.9: FILE UPLOADS + RECORD-TO-SEND + AI IMAGES & LINKS)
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

  function isFishTtsModel(ttsId) {
    return String(ttsId || '').toLowerCase().startsWith('fish-audio/');
  }

  function sanitizeFishVoiceId(raw) {
    let s = String(raw || '')
      .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
      .trim();
    if (!s) return '';
    // Support pasting full fish.audio URLs like https://fish.audio/m/<id>/ or /model/<id>
    const urlMatch = s.match(/fish\.audio\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:m|model|models|voice|voices)\/([a-zA-Z0-9_-]{8,})/i);
    if (urlMatch && urlMatch[1]) {
      return urlMatch[1].trim();
    }
    return s.replace(/\s+/g, '');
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
      fishVoiceId: typeof o.fishVoiceId === 'string' ? o.fishVoiceId : '',
      fishSampleId: typeof o.fishSampleId === 'string' ? o.fishSampleId : '',
      fishSampleName: typeof o.fishSampleName === 'string' ? o.fishSampleName : '',
      fishSampleFormat: o.fishSampleFormat === 'wav' ? 'wav' : (o.fishSampleFormat === 'mp3' ? 'mp3' : ''),
      fishSampleSize: Number.isFinite(Number(o.fishSampleSize)) ? Math.max(0, Number(o.fishSampleSize)) : 0,
      fishSampleHash: typeof o.fishSampleHash === 'string' ? o.fishSampleHash : '',
      fishSampleTranscript: typeof o.fishSampleTranscript === 'string' ? o.fishSampleTranscript : ''
    };
  }

  const TTS_SAMPLING_DEFAULTS = {
    temperature: 1.00,
    topP: 0.95,
    topK: 40
  };

  function getTtsModelCaps(ttsId) {
    const id = String(ttsId || '').toLowerCase();
    if (id.startsWith('google/gemini-')) {
      return {
        supportsVoiceId: false,
        temperature: { supported: true, min: 0.00, max: 2.00, step: 0.05, default: 1.00, decimals: 2 },
        topP: { supported: true, min: 0.01, max: 1.00, step: 0.01, default: 0.95, decimals: 2 },
        topK: { supported: true, min: 1, max: 100, step: 1, default: 40, decimals: 0 }
      };
    }
    if (id.startsWith('fish-audio/')) {
      return {
        supportsVoiceId: true,
        temperature: { supported: true, min: 0.00, max: 1.00, step: 0.05, default: 0.50, decimals: 2 },
        topP: { supported: true, min: 0.10, max: 1.00, step: 0.01, default: 0.60, decimals: 2 },
        topK: { supported: false, min: 1, max: 100, step: 1, default: 40, decimals: 0 }
      };
    }
    return {
      supportsVoiceId: false,
      temperature: { supported: false, min: 0.00, max: 2.00, step: 0.05, default: 1.00, decimals: 2 },
      topP: { supported: false, min: 0.01, max: 1.00, step: 0.01, default: 0.95, decimals: 2 },
      topK: { supported: false, min: 1, max: 100, step: 1, default: 40, decimals: 0 }
    };
  }

  function ttsModelSupportsVoiceId(ttsId) {
    return Boolean(getTtsModelCaps(ttsId).supportsVoiceId);
  }

  function ttsModelSupportsSamplingParam(ttsId, key) {
    const caps = getTtsModelCaps(ttsId);
    return Boolean(caps && caps[key] && caps[key].supported);
  }

  function ttsModelSupportsSamplingParams(ttsId) {
    const caps = getTtsModelCaps(ttsId);
    return Boolean(caps.temperature.supported || caps.topP.supported || caps.topK.supported);
  }

  function clampTtsSpeed(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 1.15;
    return Math.round(Math.max(0.70, Math.min(1.60, n)) * 100) / 100;
  }

  function clampTtsPitch(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 1.00;
    return Math.round(Math.max(0.75, Math.min(1.25, n)) * 100) / 100;
  }

  function clampTtsSamplingValue(key, v, ttsId = null) {
    const caps = getTtsModelCaps(ttsId || (typeof state !== 'undefined' ? state.ttsId : 'google/gemini-3.8-flash-lite-tts'));
    const spec = caps[key] || { min: 0, max: 1, default: TTS_SAMPLING_DEFAULTS[key], decimals: 2 };
    const n = Number(v);
    if (!Number.isFinite(n)) return spec.default;
    const clamped = Math.max(spec.min, Math.min(spec.max, n));
    if (spec.decimals === 0) return Math.round(clamped);
    const factor = Math.pow(10, spec.decimals);
    return Math.round(clamped * factor) / factor;
  }

  function clampTtsTemperature(v, ttsId = null) {
    return clampTtsSamplingValue('temperature', v, ttsId);
  }

  function clampTtsTopP(v, ttsId = null) {
    return clampTtsSamplingValue('topP', v, ttsId);
  }

  function clampTtsTopK(v, ttsId = null) {
    return clampTtsSamplingValue('topK', v, ttsId);
  }

  function getActiveTtsSamplingParams(ttsId) {
    const caps = getTtsModelCaps(ttsId);
    const d = state.voiceDraft || {};
    const out = {};
    let hasAny = false;
    if (caps.temperature.supported) {
      out.temperature = clampTtsTemperature(d.temperature, ttsId);
      hasAny = true;
    }
    if (caps.topP.supported) {
      out.topP = clampTtsTopP(d.topP, ttsId);
      hasAny = true;
    }
    if (caps.topK.supported) {
      out.topK = clampTtsTopK(d.topK, ttsId);
      hasAny = true;
    }
    return hasAny ? out : null;
  }

  function formatTtsSamplingKey(params) {
    if (!params) return '';
    const parts = [];
    if (typeof params.temperature === 'number') parts.push(`t=${params.temperature.toFixed(2)}`);
    if (typeof params.topP === 'number') parts.push(`p=${params.topP.toFixed(2)}`);
    if (typeof params.topK === 'number') parts.push(`k=${Math.round(params.topK)}`);
    return parts.join(',');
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
          html: '<p>Нажмите стрелку справа под любым сообщением для сворачивания до 3 строк или <code>•••</code>, чтобы увидеть время и модель генерации без загромождения ленты. При прокрутке вверх по центру над доком появляется кнопка быстрого возврата вниз.</p><p>Тап по <code>#btn-mic</code> закрывает открытые панели, блокирует весь интерфейс кроме кнопки остановки, а после остановки включает фазу <code>mic-transcribing</code> на 1.6 сек со спиннером до вставки текста.</p>',
          plainText: 'Сворачивание до 3 строк и поповер ••• работают под каждым сообщением; кнопка возврата вниз появляется при скролле вверх; микрофон полностью блокирует интерфейс на время записи и транскрибации.'
        }
      ]
    },
    {
      id: 'chat-2',
      title: 'Разбор уровней H4 EUR/JPY',
      date: 'Вчера · 22:14',
      pinned: false,
      order: 1,
      messages: [
        {
          id: 'c2-m1',
          role: 'user',
          timestamp: '22:13  •  24/11/26',
          collapsed: false,
          text: 'Где ближайший пул ликвидности по EUR/JPY на H4 и стоит ли ждать слом на M15?'
        },
        {
          id: 'c2-m2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '22:14  •  24/11/26',
          collapsed: false,
          html: '<p>Сверху основной пул стопов лежит за <code>164.85</code>, ближайшая зона спроса на H4 — <code>162.40–162.75</code>. До чёткого слома структуры на M15 контртрендовый вход даёт лишний риск.</p>',
          plainText: 'Сверху пул стопов лежит за 164.85, зона спроса H4 — 162.40–162.75. Лучше ждать слом структуры на M15.'
        }
      ]
    },
    {
      id: 'chat-3',
      title: 'Сброс audioSession в iOS Safari',
      date: '24/11/26 · 18:05',
      pinned: false,
      order: 2,
      messages: [
        {
          id: 'c3-m1',
          role: 'user',
          timestamp: '18:04  •  24/11/26',
          collapsed: false,
          text: 'Как гарантированно вернуть вывод с разговорного динамика после MediaRecorder?'
        },
        {
          id: 'c3-m2',
          role: 'assistant',
          model: '3.8 Flash',
          timestamp: '18:05  •  24/11/26',
          collapsed: false,
          html: '<p>Сразу после остановки записи закрываем треки через <code>stream.getTracks().forEach(t =&gt; t.stop())</code> и перед стартом озвучки выставляем <code>navigator.audioSession.type = "playback"</code>.</p>',
          plainText: 'Закрываем все треки микрофона и перед запуском TTS выставляем navigator.audioSession.type = "playback".'
        }
      ]
    },
    {
      id: 'chat-4',
      title: 'Сравнение Gemini 3.8 TTS и Grok',
      date: '23/11/26 · 15:40',
      pinned: false,
      order: 3,
      messages: [
        {
          id: 'c4-m1',
          role: 'user',
          timestamp: '15:39  •  23/11/26',
          collapsed: false,
          text: 'Какая модель стабильнее держит русский темп на 1.20x без артефактов?'
        },
        {
          id: 'c4-m2',
          role: 'assistant',
          model: '4 Hydrogen',
          timestamp: '15:40  •  23/11/26',
          collapsed: false,
          html: '<p>На длинных ответах <code>gemini-3.8-flash-lite-tts</code> держит ровный уровень без клиентского DSP. Первый абзац до 600 знаков откусываем на быстрый старт.</p>',
          plainText: 'На длинных ответах gemini-3.8-flash-lite-tts держит ровный уровень без клиентского DSP.'
        }
      ]
    },
    {
      id: 'chat-5',
      title: '12V PWM охлаждение и Bluetti',
      date: '22/11/26 · 11:20',
      pinned: false,
      order: 4,
      messages: [
        {
          id: 'c5-m1',
          role: 'user',
          timestamp: '11:19  •  22/11/26',
          collapsed: false,
          text: 'Сколько тянут два Arctic P9 PST на 60% оборотов через ручной ШИМ?'
        },
        {
          id: 'c5-m2',
          role: 'assistant',
          model: '3.5 Flash-Lite',
          timestamp: '11:20  •  22/11/26',
          collapsed: false,
          html: '<p>Около <code>0.8–1.1 Вт</code> суммарно с потерями на контроллере — за ночь разряд минимальный.</p>',
          plainText: 'Около 0.8–1.1 Вт суммарно с потерями на контроллере.'
        }
      ]
    },
    {
      id: 'chat-6',
      title: 'Курица и брокколи в Instant Pot',
      date: '21/11/26 · 19:30',
      pinned: false,
      order: 5,
      messages: [
        {
          id: 'c6-m1',
          role: 'user',
          timestamp: '19:29  •  21/11/26',
          collapsed: false,
          text: 'Если закинуть замороженную брокколи сразу с голенями на 10 минут, развалится?'
        },
        {
          id: 'c6-m2',
          role: 'assistant',
          model: '2.5 Flash-Lite',
          timestamp: '19:30  •  21/11/26',
          collapsed: false,
          html: '<p>Да, превратится в пюре. Голени держи 10 минут на <code>High Pressure</code>, затем быстрый сброс пара и брокколи на 2–3 минуты на остаточном тепле.</p>',
          plainText: 'Да, превратится в пюре. Голени 10 минут на High Pressure, брокколи на 2–3 минуты под крышку после сброса пара.'
        }
      ]
    },
    {
      id: 'chat-7',
      title: 'Замена тормозного бустера Prius',
      date: '20/11/26 · 16:12',
      pinned: false,
      order: 6,
      messages: [
        {
          id: 'c7-m1',
          role: 'user',
          timestamp: '16:11  •  20/11/26',
          collapsed: false,
          text: 'Номер оригинального узла 47050-47180 точно идёт на рестайлинг 2015?'
        },
        {
          id: 'c7-m2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '16:12  •  20/11/26',
          collapsed: false,
          html: '<p>Да, <code>47050-47180</code> покрывает 2012–2015 Prius Gen 3. После установки обязательна линейная калибровка клапанов через Techstream.</p>',
          plainText: 'Да, 47050-47180 покрывает 2012–2015 Prius Gen 3. После замены нужна калибровка через Techstream.'
        }
      ]
    },
    {
      id: 'chat-8',
      title: 'Сценарий WAV патча sampleRate',
      date: '19/11/26 · 23:45',
      pinned: false,
      order: 7,
      messages: [
        {
          id: 'c8-m1',
          role: 'user',
          timestamp: '23:44  •  19/11/26',
          collapsed: false,
          text: 'Какие байты в заголовке RIFF WAV нужно переписать при сдвиге питча?'
        },
        {
          id: 'c8-m2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '23:45  •  19/11/26',
          collapsed: false,
          html: '<p>Перезаписываем <code>sampleRate</code> по смещению <code>24</code> и <code>byteRate</code> по смещению <code>28</code> (little-endian uint32), затем компенсируем <code>playbackRate = speed / pitch</code>.</p>',
          plainText: 'Перезаписываем sampleRate на смещении 24 и byteRate на смещении 28 (uint32 LE), затем playbackRate = speed / pitch.'
        }
      ]
    },
    {
      id: 'chat-9',
      title: 'Фонетика и редукция в английском',
      date: '18/11/26 · 13:08',
      pinned: false,
      order: 8,
      messages: [
        {
          id: 'c9-m1',
          role: 'user',
          timestamp: '13:07  •  18/11/26',
          collapsed: false,
          text: 'Как естественно звучит "going to have to" в беглой американской речи?'
        },
        {
          id: 'c9-m2',
          role: 'assistant',
          model: '4 Hydrogen',
          timestamp: '13:08  •  18/11/26',
          collapsed: false,
          html: '<p>В разговорном потоке связка схлопывается до <code>gonna hafta</code> с безударной швой на конце и мягким переходом без паузы.</p>',
          plainText: 'В беглой речи связка редуцируется до gonna hafta с безударной швой без паузы.'
        }
      ]
    },
    {
      id: 'chat-10',
      title: 'Морфинг голоса LPC для STT',
      date: '17/11/26 · 10:50',
      pinned: false,
      order: 9,
      messages: [
        {
          id: 'c10-m1',
          role: 'user',
          timestamp: '10:49  •  17/11/26',
          collapsed: false,
          text: 'Какой коэффициент МакАдамса не просаживает точность Whisper?'
        },
        {
          id: 'c10-m2',
          role: 'assistant',
          model: '3.8 Flash',
          timestamp: '10:50  •  17/11/26',
          collapsed: false,
          html: '<p>Рабочий коридор — <code>0.82–0.88</code> или <code>1.12–1.16</code> с рандомизацией на каждую запись: форманты разъезжаются нелинейно, а разборчивость речи сохраняется.</p>',
          plainText: 'Рабочий коридор — 0.82–0.88 или 1.12–1.16 с рандомизацией на каждую запись.'
        }
      ]
    },
    {
      id: 'chat-11',
      title: 'Сравнение USD/CHF и CAD/JPY на D1',
      date: '16/11/26 · 20:15',
      pinned: false,
      order: 10,
      messages: [
        {
          id: 'c11-m1',
          role: 'user',
          timestamp: '20:14  •  16/11/26',
          collapsed: false,
          text: 'Есть ли рассинхрон по корреляции между USD/CHF и DXY на дневке?'
        },
        {
          id: 'c11-m2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '20:15  •  16/11/26',
          collapsed: false,
          html: '<p>На D1 франк отрабатывает защитный спрос чуть быстрее индекса доллара — перед входом сверь реакцию на дневной зоне предложения.</p>',
          plainText: 'На D1 франк отрабатывает защитный спрос быстрее индекса доллара.'
        }
      ]
    },
    {
      id: 'chat-12',
      title: 'Схема IndexedDB для локальных чатов',
      date: '15/11/26 · 09:42',
      pinned: false,
      order: 11,
      messages: [
        {
          id: 'c12-m1',
          role: 'user',
          timestamp: '09:41  •  15/11/26',
          collapsed: false,
          text: 'Какие object stores заложить на старте, чтобы не переписывать миграции?'
        },
        {
          id: 'c12-m2',
          role: 'assistant',
          model: '4 Argon',
          timestamp: '09:42  •  15/11/26',
          collapsed: false,
          html: '<p>Три стора: <code>chats</code> (мета + updatedAt), <code>messages</code> (индекс по <code>chatId</code>) и <code>settings</code> (ключи, пресеты голоса, персоны, дневные траты).</p>',
          plainText: 'Три стора: chats, messages с индексом по chatId и settings.'
        }
      ]
    },
    {
      id: 'chat-13',
      title: 'Модульный органайзер в багажник',
      date: '14/11/26 · 17:28',
      pinned: false,
      order: 12,
      messages: [
        {
          id: 'c13-m1',
          role: 'user',
          timestamp: '17:27  •  14/11/26',
          collapsed: false,
          text: 'Какую толщину берёзовой фанеры брать под складную спальную полку?'
        },
        {
          id: 'c13-m2',
          role: 'assistant',
          model: '3.5 Flash-Lite',
          timestamp: '17:28  •  14/11/26',
          collapsed: false,
          html: '<p>Оптимальный баланс веса и жёсткости — <code>12 мм</code> с продольным ребром жёсткости; <code>15 мм</code> выдержит без ребра, но заметно тяжелее при сборке.</p>',
          plainText: 'Оптимально 12 мм с продольным ребром жёсткости либо 15 мм без ребра.'
        }
      ]
    },
    {
      id: 'chat-14',
      title: 'Полифенолы в оливковом масле',
      date: '12/11/26 · 12:04',
      pinned: false,
      order: 13,
      messages: [
        {
          id: 'c14-m1',
          role: 'user',
          timestamp: '12:03  •  12/11/26',
          collapsed: false,
          text: 'Почему горечь в горле считается маркером высокого олеокантала?'
        },
        {
          id: 'c14-m2',
          role: 'assistant',
          model: '4 Hydrogen',
          timestamp: '12:04  •  12/11/26',
          collapsed: false,
          html: '<p>Олеокантал напрямую активирует рецепторы <code>TRPA1</code> в задней части глотки — именно они дают характерное першение свежего раннего отжима.</p>',
          plainText: 'Олеокантал напрямую активирует рецепторы TRPA1 в глотке, давая характерное першение свежего масла.'
        }
      ]
    }
  ];

  /* =========================================================================
     INDEXEDDB STORAGE LAYER
     ========================================================================= */
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
    });
    return dbPromise;
  }

  async function idbGet(storeName, key) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return undefined;
    }
  }

  async function idbGetAll(storeName) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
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
    try {
      const db = await openDB();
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

  /* =========================================================================
     APPLICATION STATE
     ========================================================================= */
  const state = {
    chats: JSON.parse(JSON.stringify(INITIAL_CHATS)),
    nextOrder: -1,
    activeChatId: 'chat-1',
    selectedChatIds: new Set(),
    renamingChatId: null,
    contextMenuChatId: null,
    provider: 'openrouter',

    apiKeys: {
      openrouter: '',
      customUrl: '',
      elevenlabs: ''
    },

    chatModels: JSON.parse(JSON.stringify(FALLBACK_GEMINI_MODELS)),
    modelCapsOverrides: {},
    endpointProbedAt: {},
    modelsLoading: false,
    modelsLoadedFromApi: false,
    modelsError: '',

    modelId: FALLBACK_GEMINI_MODELS[0].id,
    modelLabel: FALLBACK_GEMINI_MODELS[0].label,
    modelSupportsFlex: FALLBACK_GEMINI_MODELS[0].supportsFlex,
    flexEnabled: false,

    thinking: 'high',
    modelThinkingExpanded: false,

    ttsId: 'google/gemini-3.8-flash-lite-tts',
    sttId: 'openai/whisper-large-v3',
    morphId: 'off',

    autoTts: false,
    activeBottomPanel: null,

    activeVoicePresetId: 'vp-default-1',
    voicePresets: [
      Object.assign({ id: 'vp-default-1', name: 'Voice 1', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Puck', speed: 1.15, pitch: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }, extractFishPresetFields()),
      Object.assign({ id: 'vp-default-2', name: 'Voice 2', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Zephyr', speed: 1.25, pitch: 0.96, temperature: 1.00, topP: 0.95, topK: 40 }, extractFishPresetFields()),
      Object.assign({ id: 'vp-default-3', name: 'Voice 3', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Charon', speed: 1.00, pitch: 0.92, temperature: 1.00, topP: 0.95, topK: 40 }, extractFishPresetFields()),
      Object.assign({ id: 'vp-default-4', name: 'Voice 4', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Fenrir', speed: 1.10, pitch: 0.88, temperature: 1.00, topP: 0.95, topK: 40 }, extractFishPresetFields())
    ],
    voiceDraft: Object.assign({ name: 'Voice 1', voice: 'Puck', speed: 1.15, pitch: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }, extractFishPresetFields()),
    fishSamplesById: {},
    fishSampleLoading: false,
    fishSampleSttBusy: false,

    activePersonaIndex: 0,
    personas: [
      { name: '', instructions: '', ttsTags: false },
      { name: '', instructions: '', ttsTags: false },
      { name: '', instructions: '', ttsTags: false },
      { name: '', instructions: '', ttsTags: false }
    ],
    personaDraft: { name: '', instructions: '', ttsTags: false },

    usageLog: [],
    rateLimitInfo: null,
    modelRateLimits: {},

    creditsInfo: {
      totalCredits: null,
      totalUsage: null,
      remaining: null,
      updatedAt: 0
    },
    keyInfo: {
      limit: null,
      limitRemaining: null,
      usageDaily: null,
      usageTotal: null,
      isFreeTier: null,
      updatedAt: 0
    },
    balanceLoading: false,
    balanceError: '',
    balanceAccordionOpen: false,
    statsTickTimer: null,

    ttsVoicesByModel: {},
    ttsFormatsByModel: {},
    ttsFormatOverrides: {},
    elevenByokVoices: ELEVENLABS_BYOK_FALLBACK_VOICES.slice(),

    openPopover: null,
    openInfoMsgId: null,
    editingMsgId: null,
    editingMsgDraft: '',
    ttsPlayingMsgId: null,
    ttsPaused: false,
    ttsActiveModelId: null,
    ttsActiveVoiceApiId: null,
    ttsActiveSamplingKey: '',
    ttsPausedTime: 0,
    ttsPausedDuration: 0,
    ttsPitchChangedWhilePaused: false,
    ttsSessionId: 0,
    ttsAbortController: null,
    ttsResolveCurrentPlay: null,
    ttsCurrentChunk: null,
    ttsAppliedPitch: 1.0,
    ttsActiveBlobUrl: null,
    ttsPitchRepatchTimer: null,
    ttsChunkWeights: [],
    ttsChunkActualSec: [],
    ttsChunkLoaded: [],
    ttsCanonicalChunks: [],
    ttsActiveChunkIndex: -1,
    ttsLastChunkFrac: 0,
    ttsRepatching: false,
    ttsSeekInterrupt: null,
    ttsPendingSeek: null,
    ttsOnResumePrefetch: null,
    ttsScrubDragging: false,
    ttsScrubDragPct: 0,

    generatingMsgId: null,
    generatingChatId: null,
    abortController: null,
    streamRafId: null,

    isExpanded: false,
    pendingAttachments: [],

    micState: 'idle',
    micStarting: false,
    micCancelPending: false,
    autoSendAfterTranscribe: false,
    audioSessionRestoreTimer: null,
    recSeconds: 0,
    recStartedAt: 0,
    recInterval: null,
    mediaStream: null,
    mediaRecorder: null,
    recordedChunks: [],
    recordedMimeType: '',

    devTools: {
      patchMode: false,
      accordionOpen: false,
      ghAccordionOpen: false,
      files: {
        html: { slot: 'html', targetPath: 'index.html', inAi: true, file: null },
        js: { slot: 'js', targetPath: 'app.js', inAi: true, file: null }
      },
      backups: [],
      github: {
        token: '',
        repo: '',
        branch: 'main'
      },
      pushJobs: {
        html: { phase: 'idle', label: '', detail: '', commitSha: '', startedAt: 0, pollTimer: null, tickTimer: null },
        js: { phase: 'idle', label: '', detail: '', commitSha: '', startedAt: 0, pollTimer: null, tickTimer: null }
      },
      backupPushJob: { id: null, slot: null },
      previewSyncKeys: true,
      preview: {
        open: false,
        errorsOpen: false,
        token: '',
        jsBlobUrl: null,
        errors: [],
        liveHtmlCache: null,
        liveJsCache: null
      }
    }
  };

  /* =========================================================================
     STATE PERSISTENCE HELPERS (INDEXEDDB)
     ========================================================================= */
  let persistSettingsTimer = null;

  function buildSettingsSnapshot() {
    return {
      provider: state.provider,
      apiKeys: {
        openrouter: state.apiKeys.openrouter || '',
        customUrl: state.apiKeys.customUrl || '',
        elevenlabs: state.apiKeys.elevenlabs || ''
      },
      activeChatId: state.activeChatId,
      nextOrder: state.nextOrder,
      modelId: state.modelId,
      modelLabel: state.modelLabel,
      flexEnabled: Boolean(state.flexEnabled),
      thinking: state.thinking,
      ttsId: state.ttsId,
      sttId: state.sttId,
      morphId: 'off',
      autoTts: Boolean(state.autoTts),
      activeVoicePresetId: state.activeVoicePresetId,
      voicePresets: state.voicePresets,
      activePersonaIndex: state.activePersonaIndex,
      personas: state.personas,
      devPatchMode: Boolean(state.devTools && state.devTools.patchMode),
      devPreviewSyncKeys: Boolean(state.devTools && state.devTools.previewSyncKeys)
    };
  }

  function persistSettings(immediate = false) {
    const saveNow = () => {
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

  function sanitizeChatForDB(chat) {
    return {
      id: chat.id,
      title: chat.title,
      date: chat.date,
      pinned: Boolean(chat.pinned),
      order: typeof chat.order === 'number' ? chat.order : 0,
      messages: (chat.messages || []).map((m) => ({
        id: m.id,
        role: m.role,
        model: m.model || undefined,
        timestamp: m.timestamp,
        collapsed: Boolean(m.collapsed),
        isError: m.isError ? true : undefined,
        text: m.text !== undefined ? m.text : undefined,
        html: m.html !== undefined ? m.html : undefined,
        plainText: m.plainText !== undefined ? m.plainText : undefined,
        attachments: Array.isArray(m.attachments) && m.attachments.length > 0 ? m.attachments : undefined,
        images: Array.isArray(m.images) && m.images.length > 0 ? m.images : undefined,
        citations: Array.isArray(m.citations) && m.citations.length > 0 ? m.citations : undefined,
        usage: m.usage || undefined,
        devPatch: m.devPatch || undefined
      }))
    };
  }

  function persistChat(chat) {
    if (!chat || !chat.id) return;
    idbPut('chats', sanitizeChatForDB(chat));
  }

  function persistAllChats() {
    state.chats.forEach((c) => persistChat(c));
  }
  function pruneUsageLog24h() {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    state.usageLog = (state.usageLog || []).filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff);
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
     OPENROUTER REAL-TIME BALANCE (/credits & /key) & 24H STATS ENGINE
     ========================================================================= */
  let balanceFollowupTimer = null;

  function formatUsd3(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0.000';
    return Math.max(0, num).toFixed(3);
  }

  function formatCompactInt(n) {
    const num = Math.round(Number(n) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function getAccountDisplayBalance() {
    if (typeof state.creditsInfo.remaining === 'number' && Number.isFinite(state.creditsInfo.remaining)) {
      return state.creditsInfo.remaining;
    }
    if (typeof state.keyInfo.limitRemaining === 'number' && Number.isFinite(state.keyInfo.limitRemaining)) {
      return state.keyInfo.limitRemaining;
    }
    return null;
  }

  function syncBalanceButtonUI() {
    if (!balanceBtnVal) return;
    const bal = getAccountDisplayBalance();
    const text = bal !== null ? `$${formatUsd3(bal)}` : '$0.000';
    balanceBtnVal.textContent = text;
    balanceBtnVal.dataset.label = text;
  }

  function isBalanceAccordionVisible() {
    return Boolean(state.balanceAccordionOpen && drawer && drawer.classList.contains('open'));
  }

  function stopStatsTickTimer() {
    if (state.statsTickTimer) {
      clearInterval(state.statsTickTimer);
      state.statsTickTimer = null;
    }
  }

  function startStatsTickTimer() {
    stopStatsTickTimer();
    if (!state.balanceAccordionOpen) return;
    state.statsTickTimer = setInterval(() => {
      if (isBalanceAccordionVisible()) {
        renderStatsPanelContent();
      } else {
        stopStatsTickTimer();
      }
    }, 30000);
  }

  function getDailyFreeQuotaLimit() {
    if (
      state.rateLimitInfo &&
      typeof state.rateLimitInfo.limit === 'number' &&
      state.rateLimitInfo.limit > 0 &&
      (Date.now() - (state.rateLimitInfo.updatedAt || 0)) < 24 * 60 * 60 * 1000
    ) {
      return state.rateLimitInfo.limit;
    }
    if (typeof state.creditsInfo.totalCredits === 'number' && state.creditsInfo.totalCredits >= 10) {
      return 1000;
    }
    if (state.keyInfo.isFreeTier === false) {
      return 1000;
    }
    return 50;
  }

  function getNextUtcMidnightMs() {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0);
  }

  function getResetCountdownHHMM(customResetMs = null) {
    const now = Date.now();
    let targetMs = null;

    if (typeof customResetMs === 'number' && customResetMs > now + 1000) {
      targetMs = customResetMs;
    } else if (
      state.rateLimitInfo &&
      typeof state.rateLimitInfo.resetMs === 'number' &&
      state.rateLimitInfo.resetMs > now + 1000
    ) {
      targetMs = state.rateLimitInfo.resetMs;
    } else {
      targetMs = getNextUtcMidnightMs();
    }

    const diffMs = Math.max(0, targetMs - now);
    const totalMinutes = Math.ceil(diffMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }

  async function fetchOpenRouterBalance(showFeedback = false) {
    const key = (state.apiKeys.openrouter || '').trim();
    if (!key) {
      state.creditsInfo = { totalCredits: null, totalUsage: null, remaining: null, updatedAt: 0 };
      state.keyInfo = { limit: null, limitRemaining: null, usageDaily: null, usageTotal: null, isFreeTier: null, updatedAt: 0 };
      state.balanceError = '';
      syncBalanceButtonUI();
      if (state.balanceAccordionOpen) renderStatsPanelContent();
      return;
    }

    if (state.balanceLoading) return;
    state.balanceLoading = true;
    state.balanceError = '';

    if (state.balanceAccordionOpen) {
      renderStatsPanelContent();
    }

    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${key}`
    };

    try {
      const [creditsRes, keyRes] = await Promise.allSettled([
        fetch(`${OPENROUTER_API_BASE}/credits`, { method: 'GET', headers }),
        fetch(`${OPENROUTER_API_BASE}/key`, { method: 'GET', headers })
      ]);

      let gotAnyData = false;

      if (creditsRes.status === 'fulfilled' && creditsRes.value && creditsRes.value.ok) {
        const json = await creditsRes.value.json();
        const d = (json && json.data) || {};
        const totalCredits = Number(d.total_credits);
        const totalUsage = Number(d.total_usage);
        if (Number.isFinite(totalCredits) && Number.isFinite(totalUsage)) {
          state.creditsInfo = {
            totalCredits,
            totalUsage,
            remaining: Math.max(0, totalCredits - totalUsage),
            updatedAt: Date.now()
          };
          idbPut('kv', { key: 'creditsInfo', value: state.creditsInfo });
          gotAnyData = true;
        }
      }

      if (keyRes.status === 'fulfilled' && keyRes.value && keyRes.value.ok) {
        const json = await keyRes.value.json();
        const d = (json && json.data) || {};
        const limit = d.limit !== null && d.limit !== undefined && Number.isFinite(Number(d.limit)) ? Number(d.limit) : null;
        const limitRemaining = d.limit_remaining !== null && d.limit_remaining !== undefined && Number.isFinite(Number(d.limit_remaining))
          ? Math.max(0, Number(d.limit_remaining))
          : null;
        const usageDaily = d.usage_daily !== null && d.usage_daily !== undefined && Number.isFinite(Number(d.usage_daily))
          ? Math.max(0, Number(d.usage_daily))
          : null;
        const usageTotal = d.usage !== null && d.usage !== undefined && Number.isFinite(Number(d.usage))
          ? Math.max(0, Number(d.usage))
          : null;

        state.keyInfo = {
          limit,
          limitRemaining,
          usageDaily,
          usageTotal,
          isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : null,
          updatedAt: Date.now()
        };
        idbPut('kv', { key: 'keyInfo', value: state.keyInfo });
        gotAnyData = true;
      }

      if (!gotAnyData) {
        const creditsStatus = creditsRes.status === 'fulfilled' && creditsRes.value ? creditsRes.value.status : 0;
        const keyStatus = keyRes.status === 'fulfilled' && keyRes.value ? keyRes.value.status : 0;
        const status = creditsStatus || keyStatus;
        state.balanceError = status === 401 ? 'Неверный API ключ' : `Ошибка баланса${status ? ` (${status})` : ''}`;
        if (showFeedback) showToast(state.balanceError);
      } else if (showFeedback) {
        const bal = getAccountDisplayBalance();
        showToast(bal !== null ? `Баланс: $${formatUsd3(bal)}` : 'Баланс обновлён');
      }
    } catch (err) {
      state.balanceError = 'Ошибка сети при загрузке баланса';
      if (showFeedback) showToast(state.balanceError);
    } finally {
      state.balanceLoading = false;
      syncBalanceButtonUI();
      if (state.balanceAccordionOpen) {
        renderStatsPanelContent();
      }
    }
  }

  function scheduleBalanceRefreshAfterRequest() {
    if (state.provider !== 'openrouter' || !(state.apiKeys.openrouter || '').trim()) return;
    fetchOpenRouterBalance(false);
    clearTimeout(balanceFollowupTimer);
    balanceFollowupTimer = setTimeout(() => {
      balanceFollowupTimer = null;
      fetchOpenRouterBalance(false);
    }, 1800);
  }


  /* =========================================================================
     OPENROUTER GEMINI MODELS DISCOVERY & CAPABILITIES
     ========================================================================= */
  const EXCLUDED_MODEL_SUBSTRINGS = [
    '-tts',
    'tts-',
    '-transcribe',
    '-image',
    'image-preview',
    'imagen',
    'embedding',
    'live-',
    '-live',
    '-audio',
    'lyria',
    'veo',
    ':batch',
    '-batch',
    '/batch'
  ];

  function isBatchModelMeta(raw) {
    if (!raw) return false;
    const id = String(raw.id || '').toLowerCase();
    const name = String(raw.name || raw.fullName || raw.label || '').toLowerCase();
    if (id.includes(':batch') || id.includes('-batch') || id.includes('/batch')) return true;
    if (/\bbatch\b/.test(name)) return true;
    return false;
  }

  function isTextGeminiModel(raw) {
    if (!raw || typeof raw.id !== 'string') return false;
    if (isBatchModelMeta(raw)) return false;
    const id = raw.id.toLowerCase();
    if (!id.startsWith('google/gemini-')) return false;
    if (EXCLUDED_MODEL_SUBSTRINGS.some((sub) => id.includes(sub))) return false;

    const arch = raw.architecture || {};
    if (Array.isArray(arch.output_modalities) && arch.output_modalities.length > 0) {
      if (!arch.output_modalities.includes('text')) return false;
    }
    return true;
  }

  function formatGeminiShortLabel(raw) {
    const id = raw.id || '';
    const isFree = id.endsWith(':free');
    const cleanId = id.replace(/^google\/gemini-/i, '').replace(/:free$/i, '');

    // Prefer clean name from OpenRouter title if concise, otherwise build from slug
    let base = '';
    if (raw.name && typeof raw.name === 'string') {
      base = raw.name
        .replace(/^Google:\s*/i, '')
        .replace(/^Gemini\s+/i, '')
        .replace(/\s*\(free\)\s*$/i, '')
        .trim();
    }
    if (!base) {
      base = cleanId
        .split('-')
        .map((part) => (/^\d/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
        .join(' ');
    }
    return isFree ? `${base} (:free)` : base;
  }

  function parseGeminiVersionScore(id) {
    const m = id.toLowerCase().match(/google\/gemini-(\d+(?:\.\d+)?)/);
    return m ? parseFloat(m[1]) : 0;
  }

  const VALID_EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high'];

  function normalizeEffortList(arr) {
    if (!Array.isArray(arr)) return [];
    const set = new Set(arr.map((x) => String(x || '').toLowerCase().trim()));
    return VALID_EFFORT_ORDER.filter((lvl) => set.has(lvl));
  }

  function extractExplicitEffortsFromMeta(raw) {
    if (!raw || typeof raw !== 'object') return [];
    const candidates = [
      raw.supported_reasoning_efforts,
      raw.reasoning_efforts,
      raw.reasoning && raw.reasoning.supported_efforts,
      raw.reasoning && raw.reasoning.efforts,
      raw.architecture && raw.architecture.supported_reasoning_efforts,
      raw.architecture && raw.architecture.reasoning_efforts
    ];
    for (let i = 0; i < candidates.length; i++) {
      const normalized = normalizeEffortList(candidates[i]);
      if (normalized.length > 0) return normalized;
    }
    return [];
  }

  function deriveThinkingLevels(raw) {
    const id = (raw.id || '').toLowerCase();
    const params = Array.isArray(raw.supported_parameters)
      ? raw.supported_parameters.map((p) => String(p).toLowerCase())
      : [];

    const hasReasoningParam =
      params.includes('reasoning') ||
      params.includes('include_reasoning') ||
      params.includes('reasoning_effort');

    const isKnownThinkingId =
      id.includes('thinking') ||
      /gemini-(2\.5|3|4)/.test(id);

    // If API explicitly gave supported_parameters, trust it strictly
    const supportsReasoning = params.length > 0 ? hasReasoningParam : isKnownThinkingId;

    if (!supportsReasoning) {
      return { supportsReasoning: false, thinkingLevels: ['none'] };
    }

    // Trust explicit effort enum from API metadata if present
    const explicit = extractExplicitEffortsFromMeta(raw);
    if (explicit.length > 0) {
      return { supportsReasoning: true, thinkingLevels: explicit };
    }

    const ver = parseGeminiVersionScore(id);
    const isFlashOrLite = id.includes('flash') || id.includes('lite');
    const isProOrUltra = (id.includes('pro') || id.includes('ultra')) && !isFlashOrLite;

    // Gemini 2.5 Pro, 3.x Pro, and dedicated *-thinking models require low..high
    if (id.includes('thinking') || (/gemini-2\.5-pro/.test(id) && !isFlashOrLite) || (ver >= 3 && ver < 4 && isProOrUltra)) {
      return { supportsReasoning: true, thinkingLevels: ['low', 'medium', 'high'] };
    }

    // Gemini 4.x flagship / non-flash models (e.g. 4 Argon, 4 Hydrogen): reasoning is mandatory (no 'none'), minimal..high allowed
    if (ver >= 4 && !isFlashOrLite) {
      return { supportsReasoning: true, thinkingLevels: ['minimal', 'low', 'medium', 'high'] };
    }

    // Gemini 3.x / 4.x Flash & Flash-Lite: toggleable including minimal
    if (ver >= 3 && isFlashOrLite) {
      return { supportsReasoning: true, thinkingLevels: ['none', 'minimal', 'low', 'medium', 'high'] };
    }

    // Gemini 2.5 Flash / Flash-Lite: toggleable without minimal
    if (ver >= 2.5 && isFlashOrLite) {
      return { supportsReasoning: true, thinkingLevels: ['none', 'low', 'medium', 'high'] };
    }

    return { supportsReasoning: true, thinkingLevels: ['low', 'medium', 'high'] };
  }

  function applyModelCapsOverride(modelObj) {
    if (!modelObj || !modelObj.id) return modelObj;
    const ov = state.modelCapsOverrides && state.modelCapsOverrides[modelObj.id];
    if (!ov || typeof ov !== 'object') return modelObj;
    if (typeof ov.supportsReasoning === 'boolean') {
      modelObj.supportsReasoning = ov.supportsReasoning;
    }
    if (Array.isArray(ov.thinkingLevels) && ov.thinkingLevels.length > 0) {
      const cleaned = normalizeEffortList(ov.thinkingLevels);
      if (cleaned.length > 0) {
        modelObj.thinkingLevels = cleaned;
      }
    }
    if (typeof ov.supportsFlex === 'boolean') {
      modelObj.supportsFlex = ov.supportsFlex;
    }
    if (typeof ov.supportsPromptCaching === 'boolean') {
      modelObj.supportsPromptCaching = ov.supportsPromptCaching;
    }
    return modelObj;
  }

  function saveModelCapsOverride(modelId, patch) {
    if (!modelId || !patch) return;
    const prev = state.modelCapsOverrides[modelId] || {};
    state.modelCapsOverrides[modelId] = Object.assign({}, prev, patch, { updatedAt: Date.now() });
    idbPut('kv', { key: 'modelCapsOverrides', value: state.modelCapsOverrides });

    const m = state.chatModels.find((item) => item.id === modelId);
    if (m) {
      applyModelCapsOverride(m);
      if (state.modelId === modelId) {
        coerceThinkingForModel(m);
        state.modelSupportsFlex = Boolean(m.supportsFlex);
        syncHeaderUI();
        persistSettings();
      }
    }
    if (state.openPopover === 'model') {
      renderModelDropdownContent();
    }
  }

  async function fetchModelEndpointsCapabilities(modelId) {
    if (!modelId || state.provider !== 'openrouter') return;
    const cleanId = String(modelId).split(':')[0];
    const parts = cleanId.split('/');
    if (parts.length !== 2) return;

    const lastProbed = state.endpointProbedAt[modelId] || 0;
    if (Date.now() - lastProbed < 6 * 60 * 60 * 1000) return;
    state.endpointProbedAt[modelId] = Date.now();

    try {
      const headers = { Accept: 'application/json' };
      const key = (state.apiKeys.openrouter || '').trim();
      if (key) headers.Authorization = `Bearer ${key}`;

      const url = `${OPENROUTER_API_BASE}/models/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/endpoints`;
      const resp = await fetch(url, { method: 'GET', headers });
      if (!resp.ok) return;
      const json = await resp.json();
      const data = (json && json.data) || {};
      const endpoints = Array.isArray(data.endpoints) ? data.endpoints : [];
      if (endpoints.length === 0) return;

      const paramSet = new Set();
      let explicitEfforts = [];
      let mandatoryReasoning = false;

      endpoints.forEach((ep) => {
        if (!ep || typeof ep !== 'object') return;
        if (Array.isArray(ep.supported_parameters)) {
          ep.supported_parameters.forEach((p) => paramSet.add(String(p).toLowerCase()));
        }
        const epEfforts = extractExplicitEffortsFromMeta(ep);
        if (epEfforts.length > 0 && explicitEfforts.length === 0) {
          explicitEfforts = epEfforts;
        }
        if (ep.reasoning_required === true || ep.mandatory_reasoning === true) {
          mandatoryReasoning = true;
        }
      });

      const hasReasoning =
        paramSet.has('reasoning') ||
        paramSet.has('include_reasoning') ||
        paramSet.has('reasoning_effort');

      const patch = {};
      if (paramSet.size > 0 && !hasReasoning) {
        patch.supportsReasoning = false;
        patch.thinkingLevels = ['none'];
      } else if (explicitEfforts.length > 0) {
        patch.supportsReasoning = true;
        patch.thinkingLevels = explicitEfforts;
      } else if (mandatoryReasoning) {
        const cur = state.chatModels.find((m) => m.id === modelId);
        const curLevels = (cur && cur.thinkingLevels) || ['minimal', 'low', 'medium', 'high'];
        const withoutNone = curLevels.filter((l) => l !== 'none');
        if (withoutNone.length > 0) {
          patch.supportsReasoning = true;
          patch.thinkingLevels = withoutNone;
        }
      }

      if (Object.keys(patch).length > 0) {
        saveModelCapsOverride(modelId, patch);
      }
    } catch (_) {}
  }

  function deriveFlexSupport(raw) {
    const id = (raw.id || '').toLowerCase();
    if (id.endsWith(':free')) return false;
    const ver = parseGeminiVersionScore(id);
    // Paid Gemini 2.5+ / 3.x / 4.x can attempt Flex (Step 2 shows explicit chat error if model rejects it)
    return ver >= 2.5;
  }

  function normalizeOpenRouterGeminiModels(rawList) {
    const seen = new Set();
    const mapped = [];

    (rawList || []).forEach((raw) => {
      if (!isTextGeminiModel(raw)) return;
      if (seen.has(raw.id)) return;
      seen.add(raw.id);

      const id = raw.id;
      const isFree = id.endsWith(':free');
      const { supportsReasoning, thinkingLevels } = deriveThinkingLevels(raw);
      const supportsFlex = deriveFlexSupport(raw);
      const promptPrice = parseFloat(raw.pricing && raw.pricing.prompt) || 0;
      const completionPrice = parseFloat(raw.pricing && raw.pricing.completion) || 0;
      const cacheReadPrice = parseFloat(raw.pricing && raw.pricing.input_cache_read);
      const cacheWritePrice = parseFloat(raw.pricing && raw.pricing.input_cache_write);

      mapped.push(applyModelCapsOverride({
        id,
        label: formatGeminiShortLabel(raw),
        fullName: raw.name || id,
        supportsFlex,
        supportsReasoning,
        supportsPromptCaching: true,
        thinkingLevels,
        isFree,
        contextLength: raw.context_length || 0,
        pricing: {
          prompt: promptPrice,
          completion: completionPrice,
          cacheRead: Number.isFinite(cacheReadPrice) ? cacheReadPrice : null,
          cacheWrite: Number.isFinite(cacheWritePrice) ? cacheWritePrice : null
        }
      }));
    });

    // Sort: newest version first, paid before :free, Pro/Flagship -> Flash -> Lite
    mapped.sort((a, b) => {
      const va = parseGeminiVersionScore(a.id);
      const vb = parseGeminiVersionScore(b.id);
      if (vb !== va) return vb - va;

      if (a.isFree !== b.isFree) return a.isFree ? 1 : -1;

      const tierRank = (m) => {
        const l = m.id.toLowerCase();
        if (l.includes('pro') || l.includes('ultra') || l.includes('argon')) return 0;
        if (l.includes('flash-lite') || l.includes('lite')) return 2;
        if (l.includes('flash')) return 1;
        return 3;
      };
      const ra = tierRank(a);
      const rb = tierRank(b);
      if (ra !== rb) return ra - rb;

      return a.label.localeCompare(b.label);
    });

    return mapped;
  }

  function getCurrentModelObj() {
    return (
      state.chatModels.find((m) => m.id === state.modelId) ||
      state.chatModels[0] ||
      FALLBACK_GEMINI_MODELS[0]
    );
  }

  function getAvailableThinkingLevels(modelObj) {
    const m = modelObj || getCurrentModelObj();
    const allowedIds = Array.isArray(m && m.thinkingLevels) && m.thinkingLevels.length > 0
      ? m.thinkingLevels
      : ['none'];
    return ALL_THINKING_LEVELS.filter((t) => allowedIds.includes(t.id));
  }

  function coerceThinkingForModel(modelObj) {
    const available = getAvailableThinkingLevels(modelObj);
    const ids = available.map((t) => t.id);
    if (ids.includes(state.thinking)) return;

    if (state.thinking !== 'none') {
      if (ids.includes('high')) state.thinking = 'high';
      else if (ids.includes('medium')) state.thinking = 'medium';
      else state.thinking = ids[ids.length - 1];
    } else {
      state.thinking = ids[0];
    }
  }

  function applySelectedModel(modelObj, shouldPersist = true) {
    const target = modelObj || getCurrentModelObj();
    if (!target) return;
    applyModelCapsOverride(target);
    state.modelId = target.id;
    state.modelLabel = target.label;
    state.modelSupportsFlex = Boolean(target.supportsFlex);
    coerceThinkingForModel(target);
    syncHeaderUI();
    if (shouldPersist) persistSettings();
    fetchModelEndpointsCapabilities(target.id);
  }

  async function fetchGeminiModelsFromOpenRouter(showFeedback = false) {
    if (state.modelsLoading) return;
    state.modelsLoading = true;
    state.modelsError = '';

    if (state.openPopover === 'model') {
      renderModelDropdownContent();
    }

    try {
      const headers = { Accept: 'application/json' };
      const key = (state.apiKeys.openrouter || '').trim();
      if (key) {
        headers.Authorization = `Bearer ${key}`;
      }

      const resp = await fetch(`${OPENROUTER_API_BASE}/models`, {
        method: 'GET',
        headers
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }

      const payload = await resp.json();
      const rawList = Array.isArray(payload && payload.data) ? payload.data : [];
      const geminiModels = normalizeOpenRouterGeminiModels(rawList);

      if (geminiModels.length > 0) {
        state.chatModels = geminiModels;
        state.modelsLoadedFromApi = true;

        // Re-bind current model if it exists in fresh list, else keep first available
        const existing = geminiModels.find((m) => m.id === state.modelId);
        applySelectedModel(existing || geminiModels[0], true);

        idbPut('kv', {
          key: 'cachedGeminiModels',
          value: {
            models: geminiModels,
            updatedAt: Date.now()
          }
        });

        if (showFeedback) {
          showToast(`Загружено моделей Gemini: ${geminiModels.length}`);
        }
      } else {
        state.modelsError = 'Нет текстовых моделей Gemini';
      }
    } catch (err) {
      state.modelsError = `Ошибка загрузки моделей (${err.message || 'сеть'})`;
      if (showFeedback) {
        showToast(state.modelsError);
      }
    } finally {
      state.modelsLoading = false;
      if (state.openPopover === 'model') {
        renderModelDropdownContent();
      }
      if (state.balanceAccordionOpen) {
        renderStatsPanelContent();
      }
    }
  }

  /* =========================================================================
     SVG ICONS
     ========================================================================= */
  const ICONS = {
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2.5"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
    check: '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    trash: '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>',
    speaker: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
    stopAudio: '<svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"></rect></svg>',
    pauseAudio: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"></rect><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"></rect></svg>',
    playAudio: '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"></polygon></svg>',
    moreDots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"></circle><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"></circle><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"></circle></svg>',
    chevron: '<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>',
    chevronRight: '<svg viewBox="0 0 24 24"><polyline points="9 6 15 12 9 18"></polyline></svg>',
    flexBolt: '<svg viewBox="0 0 24 24"><polygon points="13 2 4 14 12 14 11 22 20 10 12 10 13 2"></polygon></svg>',
    mddCheck: '<svg class="mdd-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    editPencil: '<svg viewBox="0 0 24 24"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path></svg>',
    retry: '<svg viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>',
    pushpin: '<svg viewBox="0 0 24 24"><path d="M12 17v5"></path><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"></path></svg>',
    micIdle: '<rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><line x1="12" y1="19" x2="12" y2="22"></line>',
    micStop: '<rect x="7" y="7" width="10" height="10" rx="2.4" fill="currentColor" stroke="none"></rect>',
    micSpinner: '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2.3" stroke-opacity="0.22" fill="none"></circle><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" fill="none"></path>'
  };

  /* =========================================================================
     DOM REFERENCES
     ========================================================================= */
  const appShell = document.getElementById('appShell');
  const chatFeed = document.getElementById('chatFeed');
  const dockScrim = document.getElementById('dockScrim');
  const bottomDock = document.getElementById('bottomDock');
  const tier2Row = document.getElementById('tier2Row');
  const floatingPanelsLayer = document.getElementById('floatingPanelsLayer');
  const scrollBottomBtn = document.getElementById('scrollBottomBtn');

  const composerCapsule = document.getElementById('composerCapsule');
  const composerInputWrap = document.getElementById('composerInputWrap');
  const chatInput = document.getElementById('chatInput');
  const clearInputBtn = document.getElementById('btn-clear-input');
  const sendBtn = document.getElementById('btn-send');
  const sendIconSvg = document.getElementById('sendIconSvg');
  const micBtn = document.getElementById('btn-mic');
  const micIconSvg = document.getElementById('micIconSvg');
  const micStatusBar = document.getElementById('micStatusBar');
  const recDot = document.getElementById('recDot');
  const micStatusTimer = document.getElementById('micStatusTimer');
  const micStatusHint = document.getElementById('micStatusHint');

  const modelBtnLabel = document.getElementById('modelBtnLabel');
  const thinkingBtnLabel = document.getElementById('thinkingBtnLabel');

  const balanceAccordionBtn = document.getElementById('balanceAccordionBtn');
  const balanceAccordionCollapse = document.getElementById('balanceAccordionCollapse');
  const balanceBtnVal = document.getElementById('balanceBtnVal');
  const personaDockBtn = document.getElementById('personaDockBtn');
  const personaDockLabel = document.getElementById('personaDockLabel');
  const audioDockBtn = document.getElementById('audioDockBtn');
  const ttsScrubBar = document.getElementById('ttsScrubBar');
  const scrubPlayBtn = document.getElementById('scrubPlayBtn');
  const autoTtsBtn = document.getElementById('autoTtsBtn');

  const statsPanel = document.getElementById('statsPanel');
  const audioPanel = document.getElementById('audioPanel');
  const saveVoicePresetBtn = document.getElementById('saveVoicePresetBtn');
  const ttsSelectLabel = document.getElementById('ttsSelectLabel');
  const voiceSelectLabel = document.getElementById('voiceSelectLabel');
  const sttSelectLabel = document.getElementById('sttSelectLabel');
  const morphSelectLabel = document.getElementById('morphSelectLabel');
  const speedSlider = document.getElementById('speedSlider');
  const pitchSlider = document.getElementById('pitchSlider');
  const speedVal = document.getElementById('speedVal');
  const pitchVal = document.getElementById('pitchVal');

  const personaPanel = document.getElementById('personaPanel');
  const savePersonaPresetBtn = document.getElementById('savePersonaPresetBtn');
  const personaNameInput = document.getElementById('personaNameInput');
  const personaTextareaWrap = document.getElementById('personaTextareaWrap');
  const personaInstructionsInput = document.getElementById('personaInstructionsInput');
  const clearPersonaBtn = document.getElementById('btn-clear-persona');

  const orKeyInput = document.getElementById('orKeyInput');
  const customUrlInput = document.getElementById('customUrlInput');
  const elevenKeyInput = document.getElementById('elevenKeyInput');

  const popoverBackdrop = document.getElementById('popoverBackdrop');
  const popoverMenu = document.getElementById('popoverMenu');

  const ctxBackdrop = document.getElementById('ctxBackdrop');
  const ctxMenu = document.getElementById('ctxMenu');

  const drawer = document.getElementById('drawer');
  const drawerBackdrop = document.getElementById('drawerBackdrop');
  const chatListEl = document.getElementById('chatList');
  const selCountBadge = document.getElementById('selCountBadge');
  const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');

  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');

  /* =========================================================================
     DYNAMIC STYLES, ATTACHMENTS TRAY & IMAGE LIGHTBOX (NO index.html CHANGES)
     ========================================================================= */
  const MAX_PENDING_ATTACHMENTS = 6;
  const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_PDF_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_TEXT_FILE_CHARS = 180000;

  (function injectDynamicFeatureStyles() {
    if (document.getElementById('appDynamicFeatureStyles')) return;
    const style = document.createElement('style');
    style.id = 'appDynamicFeatureStyles';
    style.textContent = `
      /* Keep Send button fully active & tappable while recording audio */
      body.mic-recording #btn-send {
        pointer-events: auto !important;
        opacity: 1 !important;
        filter: none !important;
      }

      /* Composer pending attachments tray */
      .attach-tray {
        display: none;
        align-items: center;
        gap: 8px;
        padding: 4px 12px 8px;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        pointer-events: auto;
        scrollbar-width: none;
      }
      .attach-tray::-webkit-scrollbar { display: none; }
      .attach-tray.has-items { display: flex; }

      .attach-item {
        position: relative;
        flex-shrink: 0;
        border-radius: 12px;
        background: var(--menu-bg, #1e1f24);
        color: var(--menu-active-text, #f1f3f5);
        overflow: visible;
      }
      .attach-item.is-image {
        width: 58px;
        height: 58px;
      }
      .attach-item-thumb {
        width: 58px;
        height: 58px;
        border-radius: 12px;
        object-fit: cover;
        display: block;
        cursor: zoom-in;
      }
      .attach-item.is-file {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        max-width: 196px;
        height: 46px;
        padding: 0 28px 0 11px;
      }
      .attach-file-badge {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        padding: 3px 6px;
        border-radius: 6px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        letter-spacing: 0.03em;
      }
      .attach-file-meta {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .attach-file-name {
        font-size: 12.5px;
        color: var(--menu-active-text, #f1f3f5);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .attach-file-size {
        font-size: 11px;
        color: var(--text-meta, #8e919a);
      }
      .attach-remove-btn {
        position: absolute;
        top: -6px;
        right: -6px;
        width: 20px;
        height: 20px;
        border-radius: 9999px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        font-size: 13px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.55);
      }

      /* User message attachments inside chat bubble */
      .msg-attachments-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 8px;
      }
      .msg-attachments-row.only-attachments {
        margin-bottom: 0;
      }
      .msg-att-img {
        display: block;
        max-width: min(220px, 100%);
        max-height: 220px;
        border-radius: 12px;
        object-fit: cover;
        cursor: zoom-in;
        background: rgba(255, 255, 255, 0.04);
      }
      .msg-att-chip {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        max-width: 100%;
        padding: 6px 10px;
        border-radius: 10px;
        background: var(--menu-dark, #15161a);
        color: var(--menu-text, #d5d7dd);
        font-size: 12.5px;
      }
      .msg-att-chip-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 185px;
      }

      /* AI links, markdown images, generated image gallery & citations */
      .ai-content a.md-link {
        color: #8ab4f8;
        text-decoration: underline;
        text-underline-offset: 2px;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .ai-content .md-img-wrap {
        display: block;
        margin: 10px 0;
      }
      .ai-content img.md-img,
      .ai-images-grid img.ai-img-el {
        display: block;
        max-width: 100%;
        max-height: 52dvh;
        width: auto;
        height: auto;
        border-radius: 14px;
        object-fit: contain;
        background: rgba(255, 255, 255, 0.04);
        cursor: zoom-in;
      }
      .ai-images-grid {
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-top: 10px;
      }
      .md-img-fallback {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 7px 11px;
        border-radius: 10px;
        background: var(--menu-bg, #1e1f24);
        color: #8ab4f8;
        font-size: 13px;
        text-decoration: none;
        margin: 6px 0;
      }
      .ai-citations-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .ai-citation-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        max-width: 100%;
        padding: 5px 10px;
        border-radius: 9999px;
        background: var(--menu-bg, #1e1f24);
        color: var(--menu-text, #cfd2da);
        font-size: 12px;
        text-decoration: none;
      }
      .ai-citation-chip span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 210px;
      }

      /* Fullscreen image lightbox (iOS-safe for both https:// and data:image/...) */
      .img-lightbox {
        position: fixed;
        inset: 0;
        z-index: 220;
        background: rgba(0, 0, 0, 0.92);
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: calc(env(safe-area-inset-top, 16px) + 52px) 14px calc(env(safe-area-inset-bottom, 16px) + 20px);
      }
      .img-lightbox.open { display: flex; }
      .img-lightbox-bar {
        position: absolute;
        top: calc(env(safe-area-inset-top, 12px) + 10px);
        left: 14px;
        right: 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .img-lightbox-title {
        font-size: 13px;
        color: var(--menu-text, #cfd2da);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .img-lightbox-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .img-lightbox-btn {
        height: 34px;
        padding: 0 13px;
        border-radius: 9999px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        font-size: 13px;
        font-weight: 500;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .img-lightbox-img {
        max-width: 100%;
        max-height: 100%;
        border-radius: 12px;
        object-fit: contain;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);
      }

      /* Gemini TTS sampling sliders (Temperature / Top P / Top K) */
      .tts-sampling-row {
        transition: opacity 0.16s ease, filter 0.16s ease;
      }
      .tts-sampling-row.is-disabled {
        opacity: 0.36;
        filter: saturate(0.25);
        pointer-events: none;
      }
      .tts-sampling-row.is-disabled input[type="range"] {
        cursor: not-allowed;
      }
      .tts-sampling-stack {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      .tts-sampling-row.span-full {
        grid-column: 1 / -1;
      }
      .tts-sampling-fallback-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 8px;
      }
      .tts-sampling-fallback-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13px;
        color: var(--menu-text, #cfd2da);
      }
      .tts-sampling-fallback-val {
        color: var(--text-meta, #8e919a);
        font-variant-numeric: tabular-nums;
      }
      #audioPanel,
      #personaPanel {
        max-height: var(--panel-max-h, calc(100% - var(--panels-bottom, 110px) - env(safe-area-inset-top, 12px) - 8px));
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        overscroll-behavior-y: contain;
      }

      /* Fish Audio Voice ID & Custom Clone Sample controls */
      .fish-audio-controls {
        display: none;
        flex-direction: column;
        gap: 8px;
        width: 100%;
      }
      .fish-audio-controls.visible {
        display: flex;
      }
      .fish-id-row {
        transition: opacity 0.16s ease;
      }
      .fish-id-row.sample-overrides {
        opacity: 0.45;
      }
      .fish-input-wrap {
        flex: 1;
        min-width: 0;
        height: 38px;
        border-radius: 11px;
        background-color: var(--menu-dark, #15161a);
        display: flex;
        align-items: center;
        padding: 0 6px 0 11px;
        gap: 4px;
      }
      .fish-text-input {
        flex: 1;
        min-width: 0;
        width: 100%;
        height: 100%;
        background: transparent;
        color: var(--text-input, #c8cbd0);
        caret-color: var(--text-input, #c8cbd0);
        font-size: 16px !important;
        line-height: 1.25;
      }
      .fish-text-input::placeholder {
        color: var(--text-placeholder, #7a7e86);
      }
      .fish-clear-x {
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        border-radius: 50%;
        color: var(--text-clear-x, #848891);
        display: none;
        align-items: center;
        justify-content: center;
      }
      .fish-clear-x.visible {
        display: inline-flex;
      }
      .fish-clear-x:active {
        color: var(--menu-active-text, #f1f3f6);
      }
      .fish-clear-x svg {
        width: 13px;
        height: 13px;
        stroke: currentColor;
        fill: none;
        stroke-width: 2.1;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .fish-load-btn {
        flex: 1;
        min-width: 0;
        height: 38px;
        padding: 0 12px;
        border-radius: 11px;
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 14px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        transition: background-color 0.14s ease, transform 0.1s ease;
      }
      .fish-load-btn:active {
        background-color: var(--composer-btn, #3e414c);
        transform: scale(0.98);
      }
      .fish-load-btn svg {
        width: 15px;
        height: 15px;
        stroke: currentColor;
        fill: none;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
        flex-shrink: 0;
      }
      .fish-sample-pill {
        flex: 1;
        min-width: 0;
        min-height: 38px;
        padding: 5px 6px 5px 10px;
        border-radius: 11px;
        background-color: var(--menu-dark, #15161a);
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .fish-sample-badge {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        padding: 3px 6px;
        border-radius: 6px;
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
        letter-spacing: 0.03em;
      }
      .fish-sample-meta {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .fish-sample-name {
        font-size: 13px;
        font-weight: 500;
        color: var(--menu-active-text, #f1f3f6);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 1.2;
      }
      .fish-sample-sub {
        font-size: 11px;
        color: var(--text-meta, #6e717a);
        line-height: 1.15;
      }
      .fish-mini-btn {
        height: 28px;
        padding: 0 9px;
        flex-shrink: 0;
        border-radius: 8px;
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 12px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, opacity 0.12s ease;
      }
      .fish-mini-btn:active {
        background-color: var(--composer-btn, #3e414c);
      }
      .fish-mini-btn:disabled {
        opacity: 0.45;
        pointer-events: none;
      }
      .fish-mini-btn.is-icon {
        width: 28px;
        padding: 0;
        color: var(--text-level, #8e9196);
      }
      .fish-mini-btn.is-icon svg {
        width: 13px;
        height: 13px;
        stroke: currentColor;
        fill: none;
        stroke-width: 2.1;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .fish-transcript-row {
        display: none;
        align-items: center;
        gap: 8px;
        width: 100%;
      }
      .fish-transcript-row.visible {
        display: flex;
      }
      .fish-stt-btn {
        height: 38px;
        padding: 0 11px;
        flex-shrink: 0;
        border-radius: 11px;
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 12.5px;
        font-weight: 500;
        white-space: nowrap;
        transition: background-color 0.12s ease, opacity 0.12s ease;
      }
      .fish-stt-btn:active {
        background-color: var(--composer-btn, #3e414c);
      }
      .fish-stt-btn:disabled {
        opacity: 0.45;
        pointer-events: none;
      }
      .fish-status-hint {
        font-size: 11.5px;
        line-height: 1.25;
        color: var(--text-meta, #6e717a);
        padding-left: 64px;
        margin-top: -3px;
      }

      /* Voice Presets Dropdown Toolbar + Name row */
      .voice-preset-toolbar {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
      }
      .voice-preset-select-btn {
        flex: 1;
        min-width: 0;
        height: 36px;
        padding: 0 11px;
        border-radius: 11px;
        background-color: var(--menu-dark, #15161a);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 14px;
        font-weight: 500;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        transition: background-color 0.14s ease;
      }
      .voice-preset-select-btn span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .voice-preset-select-btn:active,
      .voice-preset-select-btn.open {
        background-color: var(--surface-composer, #2e3038);
      }
      .voice-preset-select-btn .chev {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        stroke: var(--text-chevron, #c4c7c5);
        fill: none;
        stroke-width: 2.1;
        stroke-linecap: round;
        stroke-linejoin: round;
        transition: transform 0.16s ease;
      }
      .voice-preset-select-btn.open .chev {
        transform: rotate(180deg);
      }
      .vp-act-btn {
        width: 36px;
        height: 36px;
        flex-shrink: 0;
        border-radius: 11px;
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease, opacity 0.14s ease;
      }
      .vp-act-btn:active {
        background-color: var(--composer-btn, #3e414c);
        transform: scale(0.95);
      }
      .vp-act-btn:disabled {
        opacity: 0.35;
        pointer-events: none;
      }
      .vp-act-btn.is-danger {
        color: #e4a3a7;
      }
      .vp-act-btn.is-danger:active {
        background-color: #4a2327;
        color: #ffd5d8;
      }
      .vp-act-btn svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.95;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      #voicePresetGroup .save-btn {
        height: 36px;
        padding: 0 12px;
        border-radius: 11px;
      }
      .voice-name-input {
        height: 38px !important;
      }

      /* Developer Tools Drawer Accordion, Two-Slot, GitHub Push & Modal UI */
      .dev-hdr-badge {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.03em;
        padding: 2px 7px;
        border-radius: 9999px;
        background-color: var(--bg-drawer-tab-active, #2d3036);
        color: var(--text-level, #8e9196);
        display: none;
      }
      .dev-hdr-badge.visible {
        display: inline-flex;
        align-items: center;
      }
      .dev-hdr-badge.is-live {
        background-color: #1f3a29;
        color: #8be0a9;
      }
      .dev-acc-head {
        cursor: pointer;
      }
      .dev-acc-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .dev-acc-title-text {
        transition: color 0.16s ease;
      }
      .dev-acc-head.is-dev-off .dev-acc-title-text,
      .dev-acc-head.is-dev-off .chev {
        color: var(--text-disabled, #5a5d66);
      }
      .dev-hdr-check-btn {
        width: 26px;
        height: 26px;
        margin: -4px -2px -4px 0;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 7px;
      }
      .dev-hdr-check-btn:active .dev-hdr-check-box {
        transform: scale(0.9);
      }
      .dev-hdr-check-box {
        width: 18px;
        height: 18px;
        border-radius: 5px;
        background-color: var(--bg-checkbox-off, #2a2c32);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, transform 0.12s ease;
      }
      .dev-hdr-check-box svg {
        width: 11px;
        height: 11px;
        stroke: var(--pill-light-text, #111215);
        fill: none;
        stroke-width: 2.8;
        stroke-linecap: round;
        stroke-linejoin: round;
        opacity: 0;
        transform: scale(0.6);
        transition: opacity 0.14s ease, transform 0.14s ease;
      }
      .dev-hdr-check-btn.is-on .dev-hdr-check-box {
        background-color: var(--pill-light-bg, #e3e3e3);
      }
      .dev-hdr-check-btn.is-on .dev-hdr-check-box svg {
        opacity: 1;
        transform: scale(1);
      }
      .dev-tools-body {
        padding: 2px 11px 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        transition: opacity 0.16s ease, filter 0.16s ease;
      }
      .dev-tools-body.is-dev-disabled {
        opacity: 0.36;
        filter: grayscale(1);
        pointer-events: none;
      }
      .dev-file-card {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 9px 10px;
        border-radius: 12px;
        background-color: var(--bg-drawer-input, #111113);
      }
      .dev-slot-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        min-width: 0;
      }
      .dev-slot-title-wrap {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex: 1;
      }
      .dev-slot-badge {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 600;
        letter-spacing: 0.04em;
        padding: 2px 6px;
        border-radius: 6px;
        background-color: var(--bg-drawer-tab-active, #2d3036);
        color: var(--menu-active-text, #f1f3f6);
      }
      .dev-file-meta {
        display: flex;
        flex-direction: column;
        min-width: 0;
        flex: 1;
      }
      .dev-file-name {
        font-family: var(--font-mono, monospace);
        font-size: 12.5px;
        font-weight: 500;
        color: var(--menu-active-text, #f1f3f6);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        line-height: 1.25;
      }
      .dev-file-name.is-empty {
        font-family: var(--font-sans, sans-serif);
        font-weight: 400;
        color: var(--text-meta, #6e717a);
      }
      .dev-file-size {
        font-size: 11px;
        color: var(--text-meta, #6e717a);
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
      }
      .dev-inai-pill {
        flex-shrink: 0;
        height: 24px;
        padding: 0 8px;
        border-radius: 9999px;
        background-color: var(--bg-checkbox-off, #2a2c32);
        color: var(--text-level, #8e9196);
        font-size: 11px;
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
      }
      .dev-inai-pill:active {
        transform: scale(0.95);
      }
      .dev-inai-pill.is-on {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-dommap-hint {
        font-size: 11px;
        color: var(--text-level, #8e9196);
        background-color: var(--bg-drawer-plaque, #1a1b1f);
        padding: 4px 8px;
        border-radius: 8px;
        display: none;
      }
      .dev-dommap-hint.visible {
        display: block;
      }
      .dev-btn-row-2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 5px;
      }
      .dev-btn-row-3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 5px;
      }
      .dev-btn {
        height: 30px;
        padding: 0 8px;
        border-radius: 9px;
        background-color: var(--bg-drawer-tab-active, #2d3036);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 12px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease, transform 0.1s ease;
      }
      .dev-btn:active {
        background-color: var(--composer-btn, #3e414c);
        transform: scale(0.97);
      }
      .dev-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      .dev-btn.is-primary {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-btn.is-danger {
        color: #f0a7ac;
      }
      .dev-btn.is-push-busy,
      .dev-patch-push-btn.is-push-busy,
      .dev-mini-btn.is-push-busy {
        background-color: #2f2c1c;
        color: #f0d788;
      }
      .dev-btn.is-push-live,
      .dev-patch-push-btn.is-push-live,
      .dev-mini-btn.is-push-live {
        background-color: #1c3827;
        color: #9be7b5;
      }
      .dev-btn.is-push-err,
      .dev-patch-push-btn.is-push-err,
      .dev-mini-btn.is-push-err {
        background-color: #3a1d21;
        color: #f4b2b7;
      }
      .dev-push-detail {
        font-size: 11px;
        line-height: 1.3;
        color: var(--text-level, #8e9196);
        padding: 4px 8px;
        border-radius: 8px;
        background-color: var(--bg-drawer-plaque, #1a1b1f);
        display: none;
        word-break: break-word;
      }
      .dev-push-detail.visible {
        display: block;
      }
      .dev-push-detail.is-live {
        color: #9be7b5;
        background-color: #15261c;
      }
      .dev-push-detail.is-err {
        color: #f4b2b7;
        background-color: #291619;
      }

      /* Collapsible GitHub Settings Sub-card inside Developer Tools */
      .dev-gh-card {
        border-radius: 12px;
        background-color: var(--bg-drawer-input, #111113);
        overflow: hidden;
      }
      .dev-gh-trigger {
        width: 100%;
        padding: 9px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13px;
        font-weight: 500;
        color: var(--text-header, #e3e3e3);
      }
      .dev-gh-trigger .chev {
        width: 13px;
        height: 13px;
        color: var(--text-level, #8e9196);
        transition: transform 0.2s ease;
      }
      .dev-gh-trigger.open .chev {
        transform: rotate(180deg);
      }
      .dev-gh-status-pill {
        font-size: 11px;
        font-weight: 500;
        color: var(--text-meta, #6e717a);
      }
      .dev-gh-status-pill.is-ready {
        color: #8be0a9;
      }
      .dev-gh-body {
        padding: 0 10px 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .dev-gh-card .input-wrap {
        background-color: var(--bg-drawer-plaque, #1a1b1f);
        height: 36px;
      }

      /* Backups list */
      .dev-backups-wrap {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .dev-backups-title {
        font-size: 11px;
        font-weight: 500;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        color: var(--text-meta, #6e717a);
        padding: 0 2px;
      }
      .dev-backups-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: 210px;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }
      .dev-backups-empty {
        font-size: 12px;
        color: var(--text-dim, #58585e);
        padding: 6px 8px;
        border-radius: 10px;
        background-color: var(--bg-drawer-input, #111113);
        text-align: center;
      }
      .dev-backup-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px;
        border-radius: 10px;
        background-color: var(--bg-drawer-input, #111113);
      }
      .dev-backup-top {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .dev-backup-meta {
        min-width: 0;
        flex: 1;
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 6px;
      }
      .dev-backup-name {
        font-family: var(--font-mono, monospace);
        font-size: 12px;
        color: var(--text-header, #e3e3e3);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .dev-backup-time {
        font-size: 11px;
        color: var(--text-meta, #6e717a);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .dev-backup-actions {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 5px;
      }
      .dev-mini-btn {
        height: 26px;
        padding: 0 6px;
        border-radius: 7px;
        background-color: var(--bg-drawer-tab-active, #2d3036);
        color: var(--menu-active-text, #f1f3f6);
        font-size: 11.5px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: background-color 0.12s ease, transform 0.1s ease;
      }
      .dev-mini-btn:active {
        background-color: var(--composer-btn, #3e414c);
        transform: scale(0.95);
      }
      .dev-mini-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      .dev-mini-btn.is-danger {
        color: #f0a7ac;
      }

      /* Chat Feed: Collapsed Patches Spoiler & Patch Status Plaque */
      .dev-patch-spoiler {
        margin-top: 8px;
        border-radius: 12px;
        background-color: #16171a;
        overflow: hidden;
      }
      .dev-patch-spoiler summary {
        list-style: none;
        cursor: pointer;
        padding: 8px 12px;
        font-size: 13px;
        font-weight: 500;
        color: var(--text-level, #8e9196);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        -webkit-user-select: none;
        user-select: none;
      }
      .dev-patch-spoiler summary::-webkit-details-marker {
        display: none;
      }
      .dev-patch-spoiler[open] summary {
        color: var(--menu-active-text, #f1f3f6);
      }
      .dev-patch-spoiler-body {
        padding: 0 10px 10px;
      }
      .dev-patch-spoiler pre {
        margin: 0;
        padding: 9px 10px;
        border-radius: 9px;
        background-color: #111113;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        max-height: 280px;
        overflow-y: auto;
      }
      .dev-patch-spoiler pre code {
        font-family: var(--font-mono, monospace);
        font-size: 12px;
        line-height: 1.45;
        color: var(--text-code, #c4c7c5);
        white-space: pre;
        background: transparent;
        padding: 0;
      }
      .dev-patch-streaming-pill {
        margin-top: 8px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 11px;
        border-radius: 10px;
        background-color: #1a1b1f;
        color: var(--text-level, #8e9196);
        font-size: 12.5px;
      }
      .dev-patch-bar {
        margin-top: 9px;
        padding: 10px 12px;
        border-radius: 13px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        font-size: 13px;
        line-height: 1.35;
      }
      .dev-patch-bar.is-ok {
        background-color: #15261c;
        color: #9be7b5;
      }
      .dev-patch-bar.is-err {
        background-color: #291619;
        color: #f4b2b7;
      }
      .dev-patch-status-text {
        font-weight: 500;
        word-break: break-word;
      }
      .dev-patch-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .dev-patch-dl-btn,
      .dev-patch-push-btn {
        height: 30px;
        padding: 0 11px;
        border-radius: 9999px;
        font-size: 12px;
        font-weight: 500;
        white-space: nowrap;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, transform 0.1s ease;
      }
      .dev-patch-dl-btn {
        background-color: #234430;
        color: #d6fbe2;
      }
      .dev-patch-dl-btn:active {
        background-color: #2e593f;
        transform: scale(0.96);
      }
      .dev-patch-push-btn {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-patch-push-btn:active {
        opacity: 0.85;
        transform: scale(0.96);
      }

      /* Borderless Confirmation Modal for GitHub Push */
      .dev-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 240;
        background: rgba(0, 0, 0, 0.72);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .dev-modal-backdrop.open {
        display: flex;
      }
      .dev-modal-card {
        width: 100%;
        max-width: 320px;
        background-color: var(--menu-bg, #1e1f24);
        border-radius: 20px;
        padding: 18px 16px 14px;
        box-shadow: 0 20px 52px rgba(0, 0, 0, 0.88);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .dev-modal-title {
        font-size: 16px;
        font-weight: 600;
        color: var(--text-bright, #ffffff);
        line-height: 1.3;
      }
      .dev-modal-desc {
        font-size: 13.5px;
        line-height: 1.45;
        color: var(--menu-text, #c4c7ce);
        word-break: break-word;
      }
      .dev-modal-desc code {
        font-family: var(--font-mono, monospace);
        font-size: 12.5px;
        background-color: var(--menu-dark, #15161a);
        color: var(--menu-active-text, #f1f3f6);
        padding: 1px 5px;
        border-radius: 5px;
      }
      .dev-modal-actions {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        margin-top: 4px;
      }
      .dev-modal-btn {
        height: 40px;
        border-radius: 12px;
        font-size: 14px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, opacity 0.12s ease, transform 0.1s ease;
      }
      .dev-modal-btn:active {
        transform: scale(0.97);
      }
      .dev-modal-btn.is-cancel {
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
      }
      .dev-modal-btn.is-confirm {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-modal-actions.is-stacked {
        grid-template-columns: 1fr;
      }

      /* Keep toast visible above Preview overlay and confirmation modal */
      .toast {
        z-index: 250 !important;
      }

      /* Developer Tools: Preview Launch Row & Chat Preview Button */
      .dev-preview-launch-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .dev-preview-launch-btn {
        flex: 1;
        height: 34px;
        padding: 0 12px;
        border-radius: 10px;
        background-color: #1f3528;
        color: #a9efc0;
        font-size: 13px;
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        transition: background-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;
      }
      .dev-preview-launch-btn:active {
        background-color: #294635;
        transform: scale(0.97);
      }
      .dev-preview-launch-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      .dev-preview-launch-btn svg {
        width: 13px;
        height: 13px;
        fill: currentColor;
        stroke: none;
        flex-shrink: 0;
      }
      .dev-keys-pill {
        flex-shrink: 0;
        height: 34px;
        padding: 0 10px;
        border-radius: 10px;
        background-color: var(--bg-drawer-input, #111113);
        color: var(--text-level, #8e9196);
        font-size: 11.5px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
        transition: background-color 0.14s ease, color 0.14s ease, transform 0.1s ease;
      }
      .dev-keys-pill:active {
        transform: scale(0.96);
      }
      .dev-keys-pill.is-on {
        background-color: var(--bg-drawer-tab-active, #2d3036);
        color: var(--menu-active-text, #f1f3f6);
      }
      .dev-patch-preview-btn {
        height: 30px;
        padding: 0 11px;
        border-radius: 9999px;
        background-color: #26364a;
        color: #b7d7ff;
        font-size: 12px;
        font-weight: 500;
        white-space: nowrap;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        transition: background-color 0.12s ease, transform 0.1s ease;
      }
      .dev-patch-preview-btn:active {
        background-color: #324863;
        transform: scale(0.96);
      }

      /* Fullscreen Live Local Preview Sandbox Overlay (z-index 230, below modal 240) */
      .dev-preview-overlay {
        position: fixed;
        inset: 0;
        z-index: 230;
        background-color: #000000;
        display: none;
        flex-direction: column;
        overflow: hidden;
      }
      .dev-preview-overlay.open {
        display: flex;
      }
      .dev-preview-bar {
        flex-shrink: 0;
        background-color: #15161a;
        padding: max(8px, env(safe-area-inset-top, 0px)) 10px 8px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.72);
        z-index: 3;
      }
      .dev-preview-bar-left,
      .dev-preview-bar-right {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
      }
      .dev-pv-btn {
        height: 32px;
        padding: 0 10px;
        border-radius: 10px;
        background-color: #262830;
        color: #e6e8ec;
        font-size: 12.5px;
        font-weight: 500;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease;
      }
      .dev-pv-btn:active {
        background-color: #363945;
        transform: scale(0.95);
      }
      .dev-pv-btn.is-icon {
        width: 32px;
        padding: 0;
      }
      .dev-pv-btn.is-primary {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-pv-btn.has-errors {
        background-color: #4a1e23;
        color: #ffb8be;
      }
      .dev-pv-tag {
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.03em;
        color: #8e9196;
        padding: 3px 7px;
        border-radius: 8px;
        background-color: #1e1f24;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dev-preview-stage {
        position: relative;
        flex: 1;
        min-height: 0;
        width: 100%;
        background-color: #000000;
        display: flex;
        flex-direction: column;
      }
      .dev-preview-iframe {
        width: 100%;
        height: 100%;
        flex: 1;
        border: 0;
        background-color: #000000;
        display: block;
      }
      .dev-preview-console {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        max-height: 54%;
        z-index: 4;
        background-color: #16171c;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.85);
        border-bottom-left-radius: 16px;
        border-bottom-right-radius: 16px;
        display: none;
        flex-direction: column;
        overflow: hidden;
      }
      .dev-preview-console.open {
        display: flex;
      }
      .dev-pv-console-head {
        flex-shrink: 0;
        padding: 9px 11px;
        background-color: #1e1f24;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .dev-pv-console-title {
        font-size: 12.5px;
        font-weight: 600;
        color: #f1f3f6;
      }
      .dev-pv-console-actions {
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .dev-pv-console-btn {
        height: 28px;
        padding: 0 9px;
        border-radius: 8px;
        background-color: #2e3038;
        color: #f1f3f6;
        font-size: 11.5px;
        font-weight: 500;
        white-space: nowrap;
      }
      .dev-pv-console-btn:active {
        background-color: #3e414c;
      }
      .dev-pv-console-btn.is-send {
        background-color: var(--save-bg, #cfd2da);
        color: var(--save-fg, #121316);
      }
      .dev-pv-console-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      .dev-pv-console-list {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        padding: 8px 10px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .dev-pv-console-empty {
        font-size: 12.5px;
        color: #7a7e86;
        padding: 12px 6px;
        text-align: center;
      }
      .dev-pv-err-item {
        padding: 8px 10px;
        border-radius: 10px;
        background-color: #261619;
        color: #f5bfc4;
        display: flex;
        flex-direction: column;
        gap: 3px;
        -webkit-user-select: text;
        user-select: text;
      }
      .dev-pv-err-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-family: var(--font-mono, monospace);
        font-size: 11px;
        color: #d98d94;
      }
      .dev-pv-err-msg {
        font-family: var(--font-mono, monospace);
        font-size: 12px;
        line-height: 1.38;
        color: #ffd7da;
        word-break: break-word;
        white-space: pre-wrap;
      }
      .dev-pv-err-stack {
        font-family: var(--font-mono, monospace);
        font-size: 11px;
        line-height: 1.35;
        color: #c7989d;
        white-space: pre-wrap;
        word-break: break-word;
        opacity: 0.85;
      }
    `;
    document.head.appendChild(style);
  })();

  const attachFileInput = document.createElement('input');
  attachFileInput.type = 'file';
  attachFileInput.id = 'attachFileInput';
  attachFileInput.multiple = true;
  attachFileInput.style.display = 'none';
  appShell.appendChild(attachFileInput);

  const attachTrayEl = document.createElement('div');
  attachTrayEl.className = 'attach-tray';
  attachTrayEl.id = 'attachTray';
  if (composerCapsule && composerCapsule.parentNode) {
    composerCapsule.parentNode.insertBefore(attachTrayEl, composerCapsule);
  }

  const imgLightboxEl = document.createElement('div');
  imgLightboxEl.className = 'img-lightbox';
  imgLightboxEl.id = 'imgLightbox';
  imgLightboxEl.innerHTML = `
    <div class="img-lightbox-bar">
      <div class="img-lightbox-title" id="imgLightboxTitle"></div>
      <div class="img-lightbox-actions">
        <a class="img-lightbox-btn" id="imgLightboxOpenBtn" target="_blank" rel="noopener noreferrer">Открыть</a>
        <button class="img-lightbox-btn" id="imgLightboxCloseBtn" type="button">Закрыть</button>
      </div>
    </div>
    <img class="img-lightbox-img" id="imgLightboxImg" alt="">
  `;
  document.body.appendChild(imgLightboxEl);

  const imgLightboxTitle = document.getElementById('imgLightboxTitle');
  const imgLightboxOpenBtn = document.getElementById('imgLightboxOpenBtn');
  const imgLightboxCloseBtn = document.getElementById('imgLightboxCloseBtn');
  const imgLightboxImg = document.getElementById('imgLightboxImg');

  function openImageLightbox(src, title = '') {
    if (!src) return;
    imgLightboxImg.src = src;
    imgLightboxImg.alt = title || 'Изображение';
    imgLightboxTitle.textContent = title || 'Изображение';
    if (/^https?:\/\//i.test(src)) {
      imgLightboxOpenBtn.href = src;
      imgLightboxOpenBtn.removeAttribute('download');
      imgLightboxOpenBtn.textContent = 'Открыть ↗';
      imgLightboxOpenBtn.style.display = 'inline-flex';
    } else if (/^data:image\//i.test(src)) {
      imgLightboxOpenBtn.href = src;
      imgLightboxOpenBtn.setAttribute('download', (title || 'image').replace(/[^\w.-]+/g, '_') + '.png');
      imgLightboxOpenBtn.textContent = 'Скачать';
      imgLightboxOpenBtn.style.display = 'inline-flex';
    } else {
      imgLightboxOpenBtn.style.display = 'none';
    }
    imgLightboxEl.classList.add('open');
  }

  function closeImageLightbox() {
    imgLightboxEl.classList.remove('open');
    imgLightboxImg.removeAttribute('src');
  }

  imgLightboxCloseBtn.addEventListener('click', closeImageLightbox);
  imgLightboxEl.addEventListener('click', (e) => {
    if (e.target === imgLightboxEl) closeImageLightbox();
  });

  function formatFileSizeShort(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} Б`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} КБ`;
    return `${(b / (1024 * 1024)).toFixed(1)} МБ`;
  }

  const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif|svg)$/i;
  const TEXT_EXT_RE = /\.(?:txt|md|markdown|json|csv|tsv|xml|ya?ml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|sh|bash|zsh|sql|log|ini|cfg|conf|toml|env|c|cc|cpp|h|hpp|cs|java|kt|swift|go|rs|rb|php|lua|r|tex|gitignore|dockerfile|makefile)$/i;

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Ошибка чтения файла'));
      reader.readAsDataURL(file);
    });
  }

  function compressImageFileToDataUrl(file, maxSide = 1536, quality = 0.84) {
    return new Promise((resolve, reject) => {
      if (file.type === 'image/gif' || file.type === 'image/svg+xml') {
        readFileAsDataUrl(file).then(resolve, reject);
        return;
      }
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width || 1;
          let h = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, maxSide / Math.max(w, h));
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, tw, th);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          URL.revokeObjectURL(objUrl);
          resolve({ dataUrl, mimeType: 'image/jpeg' });
        } catch (_) {
          URL.revokeObjectURL(objUrl);
          readFileAsDataUrl(file).then((du) => resolve({ dataUrl: du, mimeType: file.type || 'image/jpeg' }), reject);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        readFileAsDataUrl(file).then((du) => resolve({ dataUrl: du, mimeType: file.type || 'image/jpeg' }), reject);
      };
      img.src = objUrl;
    });
  }

  function getAttachmentBadgeLabel(att) {
    if (att.kind === 'pdf') return 'PDF';
    const m = String(att.name || '').match(/\.([a-z0-9]{1,5})$/i);
    return m ? m[1].toUpperCase() : 'TXT';
  }

  function renderAttachTray() {
    const list = state.pendingAttachments || [];
    attachTrayEl.innerHTML = '';
    attachTrayEl.classList.toggle('has-items', list.length > 0);

    list.forEach((att) => {
      const card = document.createElement('div');
      card.className = `attach-item ${att.kind === 'image' ? 'is-image' : 'is-file'}`;

      if (att.kind === 'image') {
        const img = document.createElement('img');
        img.className = 'attach-item-thumb';
        img.src = att.dataUrl;
        img.alt = att.name || 'Фото';
        img.addEventListener('click', () => openImageLightbox(att.dataUrl, att.name || 'Фото'));
        card.appendChild(img);
      } else {
        const badge = document.createElement('span');
        badge.className = 'attach-file-badge';
        badge.textContent = getAttachmentBadgeLabel(att);
        card.appendChild(badge);

        const meta = document.createElement('div');
        meta.className = 'attach-file-meta';
        meta.innerHTML = `<span class="attach-file-name">${escapeHtml(att.name || 'Файл')}</span><span class="attach-file-size">${escapeHtml(formatFileSizeShort(att.size))}</span>`;
        card.appendChild(meta);
      }

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'attach-remove-btn';
      rmBtn.setAttribute('aria-label', 'Удалить вложение');
      rmBtn.textContent = '×';
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        state.pendingAttachments = state.pendingAttachments.filter((item) => item.id !== att.id);
        renderAttachTray();
        syncSendButton();
        syncFloatingPanelsPosition();
      });
      card.appendChild(rmBtn);
      attachTrayEl.appendChild(card);
    });

    syncFloatingPanelsPosition();
  }

  async function processSelectedFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    let added = 0;

    for (let i = 0; i < files.length; i++) {
      if (state.pendingAttachments.length >= MAX_PENDING_ATTACHMENTS) {
        showToast(`Максимум ${MAX_PENDING_ATTACHMENTS} файлов за сообщение`);
        break;
      }

      const file = files[i];
      if (!file) continue;
      const name = file.name || `file-${Date.now()}`;
      const mime = (file.type || '').toLowerCase();

      if (file.size > MAX_RAW_FILE_BYTES) {
        showToast(`${name}: файл больше 20 МБ`);
        continue;
      }

      const isImage = mime.startsWith('image/') || IMAGE_EXT_RE.test(name);
      const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(name);
      const isKnownText =
        mime.startsWith('text/') ||
        mime.includes('json') ||
        mime.includes('xml') ||
        mime.includes('javascript') ||
        mime.includes('ecmascript') ||
        mime.includes('yaml') ||
        mime.includes('csv') ||
        TEXT_EXT_RE.test(name);

      try {
        if (isImage) {
          const res = await compressImageFileToDataUrl(file);
          const dataUrl = typeof res === 'string' ? res : res.dataUrl;
          const outMime = typeof res === 'string' ? (mime || 'image/jpeg') : res.mimeType;
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            kind: 'image',
            name,
            mimeType: outMime,
            size: file.size,
            dataUrl
          });
          added += 1;
        } else if (isPdf) {
          if (file.size > MAX_PDF_FILE_BYTES) {
            showToast(`${name}: PDF больше 10 МБ`);
            continue;
          }
          const dataUrl = await readFileAsDataUrl(file);
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            kind: 'pdf',
            name,
            mimeType: 'application/pdf',
            size: file.size,
            dataUrl
          });
          added += 1;
        } else if (isKnownText || file.size <= 1.5 * 1024 * 1024) {
          const textRaw = await file.text();
          // Reject obvious binary files containing null bytes
          if (textRaw.includes('\u0000')) {
            showToast(`${name}: бинарный формат не поддерживается`);
            continue;
          }
          let clipped = textRaw;
          if (clipped.length > MAX_TEXT_FILE_CHARS) {
            clipped = clipped.slice(0, MAX_TEXT_FILE_CHARS) + '\n\n[...файл обрезан по лимиту 180k символов...]';
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            kind: 'text',
            name,
            mimeType: mime || 'text/plain',
            size: file.size,
            textContent: clipped
          });
          added += 1;
        } else {
          showToast(`${name}: используйте фото, PDF или текстовые файлы`);
        }
      } catch (_) {
        showToast(`Не удалось прочитать ${name}`);
      }
    }

    if (added > 0) {
      renderAttachTray();
      syncSendButton();
      updateComposerLayout();
    }
  }

  attachFileInput.addEventListener('change', () => {
    const files = attachFileInput.files;
    if (files && files.length > 0) {
      processSelectedFiles(files);
    }
    attachFileInput.value = '';
  });

  /* =========================================================================
     GLOBAL iOS SELECTION & CALLOUT LOCK
     ========================================================================= */
  function clearWindowSelection() {
    try {
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && sel.rangeCount > 0) sel.removeAllRanges();
    } catch (_) {}
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const node = el.nodeType === 1 ? el : el.parentElement;
    if (!node) return false;
    return node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || Boolean(node.isContentEditable);
  }

  document.addEventListener('selectstart', (e) => {
    if (isEditableTarget(e.target)) return;
    const el = e.target && e.target.nodeType === 1 ? e.target : (e.target ? e.target.parentElement : null);
    if (document.body.classList.contains('drawer-open') || !el || !el.closest('.msg-body')) {
      e.preventDefault();
      clearWindowSelection();
    }
  }, true);

  document.addEventListener('contextmenu', (e) => {
    if (isEditableTarget(e.target)) return;
    const el = e.target && e.target.nodeType === 1 ? e.target : (e.target ? e.target.parentElement : null);
    if (
      document.body.classList.contains('drawer-open') ||
      !el ||
      el.closest('.drawer, .drawer-backdrop, .chat-item, .top-header, .bottom-dock, .floating-panels-layer, .dock-scrim, .popover-menu, .popover-backdrop, .ctx-menu, .ctx-backdrop')
    ) {
      e.preventDefault();
    }
  }, true);

  document.addEventListener('selectionchange', () => {
    const active = document.activeElement;
    const activeEditable = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    if (document.body.classList.contains('drawer-open') && !activeEditable) {
      clearWindowSelection();
    }
  });

  drawerBackdrop.addEventListener('touchstart', clearWindowSelection, { passive: true });

  /* =========================================================================
     UTILITIES
     ========================================================================= */
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2000);
  }

  function formatCompactTimestamp(date) {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    const mo = String(date.getMonth() + 1).padStart(2, '0');
    const yy = String(date.getFullYear()).slice(-2);
    return `${hh}:${mm}  •  ${dd}/${mo}/${yy}`;
  }

  function formatMMSS(sec) {
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function getActiveChat() {
    return state.chats.find((c) => c.id === state.activeChatId) || state.chats[0] || null;
  }

  function copyToClipboard(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pluralChats(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} чат`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} чата`;
    return `${n} чатов`;
  }

  function sortChatsPinnedFirst() {
    state.chats.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return a.order - b.order;
    });
  }

  function scrollFocusedInputInsidePanel() {
    const active = document.activeElement;
    if (!active || !isEditableTarget(active) || !active.closest) return;
    const panel = active.closest('.slide-panel.open');
    if (!panel) return;
    const pRect = panel.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (!pRect.height || !aRect.height) return;
    const pad = 12;
    if (aRect.top < pRect.top + pad) {
      panel.scrollTop = Math.max(0, panel.scrollTop - (pRect.top + pad - aRect.top));
    } else if (aRect.bottom > pRect.bottom - pad) {
      panel.scrollTop += (aRect.bottom - (pRect.bottom - pad));
    }
  }

  function syncFloatingPanelsPosition() {
    const rect = tier2Row.getBoundingClientRect();
    if (!rect.height) return;
    const shellRect = appShell.getBoundingClientRect();
    const shellH = shellRect.height > 0 ? shellRect.height : window.innerHeight;
    const refBottom = shellRect.height > 0 ? shellRect.bottom : window.innerHeight;
    const bottomOffset = Math.max(76, Math.round(refBottom - rect.top + 10));
    floatingPanelsLayer.style.setProperty('--panels-bottom', `${bottomOffset}px`);

    let safeTop = 0;
    try { safeTop = getSafeAreaTopPx(); } catch (_) {}
    const topMargin = Math.max(safeTop, 12) + 8;
    const maxPanelH = Math.max(110, Math.floor(shellH - bottomOffset - topMargin));
    floatingPanelsLayer.style.setProperty('--panel-max-h', `${maxPanelH}px`);

    const rowAnchor = ttsScrubBar || audioDockBtn || tier2Row;
    const rowTop = rowAnchor ? rowAnchor.getBoundingClientRect().top : rect.top;
    const feedBottom = Math.max(0, Math.round(refBottom - rowTop));
    if (feedBottom > 0) {
      const nextFeedBottom = `${feedBottom}px`;
      if (chatFeed.style.getPropertyValue('--feed-bottom') !== nextFeedBottom) {
        const wasNearBottom = (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 40;
        chatFeed.style.setProperty('--feed-bottom', nextFeedBottom);
        if (wasNearBottom) {
          chatFeed.scrollTop = chatFeed.scrollHeight;
        }
      }
    }
  }

  /* =========================================================================
     FULL-APP UI LOCK DURING MIC RECORDING & TRANSCRIPTION
     ========================================================================= */
  function applyAppMicLock(mode) {
    state.micState = mode;
    const isRecording = mode === 'recording';
    const isTranscribing = mode === 'transcribing';
    const isLocked = isRecording || isTranscribing;

    document.body.classList.toggle('mic-recording', isRecording);
    document.body.classList.toggle('mic-transcribing', isTranscribing);

    appShell.querySelectorAll('button, input, textarea').forEach((el) => {
      if (el === micBtn) {
        el.disabled = isTranscribing;
        if (isTranscribing) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
        return;
      }
      if (el === sendBtn && isRecording) {
        el.disabled = false;
        el.removeAttribute('aria-disabled');
        return;
      }
      el.disabled = isLocked;
      if (isLocked) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    micBtn.classList.toggle('recording', isRecording);
    micBtn.classList.toggle('transcribing', isTranscribing);

    if (isRecording) {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micStop;
      micBtn.setAttribute('aria-label', 'Остановить запись');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.remove('hidden');
      micStatusTimer.style.display = 'inline';
      micStatusHint.textContent = 'Запись…';
    } else if (isTranscribing) {
      micIconSvg.classList.add('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micSpinner;
      micBtn.setAttribute('aria-label', 'Транскрибация…');
      chatInput.style.display = 'none';
      micStatusBar.classList.add('active');
      recDot.classList.add('hidden');
      micStatusTimer.style.display = 'none';
      micStatusHint.textContent = state.autoSendAfterTranscribe ? 'Транскрибация и отправка…' : 'Транскрибация…';
    } else {
      micIconSvg.classList.remove('mic-spinner-svg');
      micIconSvg.innerHTML = ICONS.micIdle;
      micBtn.setAttribute('aria-label', 'Микрофон');
      micStatusBar.classList.remove('active');
      chatInput.style.display = 'block';
    }

    syncTtsSamplingSlidersDisabledState();
    syncFishControlsDisabledState();
    if (typeof syncDevToolsDisabledState === 'function') syncDevToolsDisabledState();
    if (typeof deleteVoicePresetBtn !== 'undefined' && deleteVoicePresetBtn) {
      deleteVoicePresetBtn.disabled = isLocked || !Array.isArray(state.voicePresets) || state.voicePresets.length <= 1;
    }
    updateComposerLayout();
    syncSendButton();
  }

  /* =========================================================================
     iOS VISUAL VIEWPORT KEYBOARD ANCHORING
     Anchor bottomDock & floatingPanelsLayer strictly inside appShell (position: absolute)
     so iOS Safari PWA keyboard animations can never hide the composer behind the keyboard.
     ========================================================================= */
  bottomDock.style.position = 'absolute';
  bottomDock.style.left = '0px';
  bottomDock.style.right = '0px';
  bottomDock.style.bottom = '0px';
  floatingPanelsLayer.style.position = 'absolute';
  floatingPanelsLayer.style.inset = '0px';

  const safeTopProbe = document.createElement('div');
  safeTopProbe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';
  document.body.appendChild(safeTopProbe);

  function getSafeAreaTopPx() {
    const pt = parseFloat(window.getComputedStyle(safeTopProbe).paddingTop);
    return Number.isFinite(pt) ? Math.round(pt) : 0;
  }

  function isStandalonePwa() {
    return Boolean(
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    );
  }

  let baseViewportHeight = Math.max(
    window.innerHeight || 0,
    window.visualViewport ? Math.round(window.visualViewport.height) : 0
  );
  let viewportSyncTimers = [];
  let lastViewportLayoutKey = '';

  function syncViewport() {
    const vv = window.visualViewport;
    const vh = vv ? Math.round(vv.height) : window.innerHeight;
    const vTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;

    if (!isEditableTarget(document.activeElement) && vh > baseViewportHeight) {
      baseViewportHeight = vh;
    }

    const kbDelta = Math.max(window.innerHeight - vh, baseViewportHeight - vh);
    const isKbOpen = kbDelta > 120;
    document.documentElement.classList.toggle('kb-open', isKbOpen);

    if (isKbOpen) {
      const nextKey = `kb:${vTop}:${vh}`;
      if (lastViewportLayoutKey !== nextKey) {
        lastViewportLayoutKey = nextKey;
        document.documentElement.style.height = '';
        document.body.style.height = '';
        appShell.style.position = 'fixed';
        appShell.style.bottom = 'auto';
        appShell.style.top = `${vTop}px`;
        appShell.style.height = `${vh}px`;
        bottomDock.style.bottom = '0px';
        bottomDock.style.paddingBottom = '8px';
      }
    } else {
      const sw = window.screen ? Math.round(window.screen.width) : 0;
      const sh = window.screen ? Math.round(window.screen.height) : 0;
      const isLandscape = window.innerWidth > window.innerHeight;
      const screenW = isLandscape ? Math.max(sw, sh) : Math.min(sw, sh);
      const screenH = isLandscape ? Math.min(sw, sh) : Math.max(sw, sh);
      const widthMatchesScreen = screenW > 0 && Math.abs(window.innerWidth - screenW) <= 4;
      const safeTop = getSafeAreaTopPx();
      const deficit = screenH - vh;

      // Non-oscillating full-screen lock for iOS Standalone PWA (black-translucent + viewport-fit=cover):
      // Keeps screenH both when deficit === safeTop (cold launch) and when deficit === 0 (after expansion).
      const shouldFillStandalone =
        isStandalonePwa() &&
        widthMatchesScreen &&
        safeTop >= 20 &&
        screenH > 0 &&
        deficit >= 0 &&
        deficit <= safeTop + 20;

      if (shouldFillStandalone) {
        const nextKey = `standalone:${screenH}`;
        if (lastViewportLayoutKey !== nextKey) {
          lastViewportLayoutKey = nextKey;
          document.documentElement.style.height = `${screenH}px`;
          document.body.style.height = `${screenH}px`;
          appShell.style.position = 'fixed';
          appShell.style.top = '0px';
          appShell.style.bottom = 'auto';
          appShell.style.height = `${screenH}px`;
          bottomDock.style.bottom = '0px';
          bottomDock.style.paddingBottom = '';
        }
      } else {
        const nextKey = 'full:auto';
        if (lastViewportLayoutKey !== nextKey) {
          lastViewportLayoutKey = nextKey;
          document.documentElement.style.height = '';
          document.body.style.height = '';
          appShell.style.position = 'fixed';
          appShell.style.top = '0px';
          appShell.style.bottom = '0px';
          appShell.style.height = 'auto';
          bottomDock.style.bottom = '0px';
          bottomDock.style.paddingBottom = '';
        }
      }
    }

    syncFloatingPanelsPosition();
    scrollFocusedInputInsidePanel();
    updateScrollBottomBtn();
  }

  function scheduleViewportSync() {
    viewportSyncTimers.forEach((t) => clearTimeout(t));
    viewportSyncTimers = [];
    syncViewport();
    requestAnimationFrame(syncViewport);
    [60, 180, 340, 520].forEach((ms) => {
      viewportSyncTimers.push(setTimeout(syncViewport, ms));
    });
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
  }

  document.addEventListener('focusin', (e) => {
    if (!isEditableTarget(e.target)) return;
    scheduleViewportSync();
    const inSlidePanel = Boolean(e.target && e.target.closest && e.target.closest('.slide-panel'));
    if (e.target === chatInput || inSlidePanel) {
      setTimeout(() => {
        if (window.scrollY !== 0) {
          try { window.scrollTo(0, 0); } catch (_) {}
        }
        syncViewport();
        scrollFocusedInputInsidePanel();
      }, 120);
    }
  });

  document.addEventListener('focusout', (e) => {
    if (!isEditableTarget(e.target)) return;
    setTimeout(() => {
      if (!isEditableTarget(document.activeElement)) {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      scheduleViewportSync();
    }, 80);
  });

  window.addEventListener('orientationchange', () => {
    baseViewportHeight = 0;
    lastViewportLayoutKey = '';
    scheduleViewportSync();
  });

  /* =========================================================================
     SCROLL-TO-BOTTOM FLOATING BUTTON VISIBILITY
     ========================================================================= */
  function updateScrollBottomBtn() {
    const distFromBottom = chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;
    const shouldShow =
      distFromBottom > 70 &&
      !state.activeBottomPanel &&
      state.micState === 'idle';
    scrollBottomBtn.classList.toggle('visible', shouldShow);
  }

  chatFeed.addEventListener('scroll', updateScrollBottomBtn, { passive: true });
  scrollBottomBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    chatFeed.scrollTo({ top: chatFeed.scrollHeight, behavior: 'smooth' });
  });

  /* =========================================================================
     COMPOSER AUTO-EXPAND / AUTO-COLLAPSE + CLEAR (×) BUTTON
     ========================================================================= */
  function getAvailSingleWidth() {
    const capW = composerCapsule.clientWidth;
    if (!capW) return 100;
    const btnW = (sendBtn && sendBtn.offsetWidth) || 59;
    return Math.max(44, capW - 24 - (btnW * 3) - 24 - 28);
  }

  function measureTextSingleLine(text) {
    if (!measureCtx || !text) return 0;
    const cs = window.getComputedStyle(chatInput);
    const weight = cs.fontWeight || '400';
    const size = cs.fontSize || '18px';
    const family = cs.fontFamily || '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    measureCtx.font = `${weight} ${size} ${family}`;
    return measureCtx.measureText(text).width + 6;
  }

  function updateComposerLayout() {
    const isMicActive = state.micState !== 'idle';
    const hasAnyText = !isMicActive && chatInput.value.length > 0;
    composerInputWrap.classList.toggle('has-text', hasAnyText);

    if (!hasAnyText) {
      composerCapsule.classList.remove('is-expanded');
      state.isExpanded = false;
      chatInput.style.height = '';
      syncFloatingPanelsPosition();
      return;
    }

    const val = chatInput.value;
    const hasNewline = val.includes('\n');
    const availSingleWidth = getAvailSingleWidth();
    const measuredWidth = hasNewline ? Infinity : measureTextSingleLine(val);
    const threshold = state.isExpanded ? (availSingleWidth - 18) : (availSingleWidth - 4);

    if (!hasNewline && measuredWidth <= threshold) {
      composerCapsule.classList.remove('is-expanded');
      state.isExpanded = false;
      chatInput.style.height = '';
      syncFloatingPanelsPosition();
      return;
    }

    composerCapsule.classList.add('is-expanded');
    state.isExpanded = true;
    chatInput.style.height = 'auto';
    const targetHeight = Math.min(chatInput.scrollHeight, 156);
    chatInput.style.height = `${Math.max(25, targetHeight)}px`;
    syncFloatingPanelsPosition();
  }

  clearInputBtn.addEventListener('pointerdown', (e) => {
    if (state.micState !== 'idle') return;
    e.preventDefault();
  });

  clearInputBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    chatInput.value = '';
    updateComposerLayout();
    syncSendButton();
    chatInput.focus();
  });

  window.addEventListener('resize', () => {
    updateComposerLayout();
    syncFloatingPanelsPosition();
    updateScrollBottomBtn();
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      updateComposerLayout();
      syncFloatingPanelsPosition();
    });
  }

  /* =========================================================================
     1. HEADER SYNC (OMITS REASONING LEVEL WHEN "None")
     ========================================================================= */
  function syncHeaderUI() {
    const curModel = getCurrentModelObj();
    modelBtnLabel.textContent = curModel ? curModel.label : state.modelLabel;

    const availableLevels = getAvailableThinkingLevels(curModel);
    if (state.thinking === 'none' || availableLevels.length <= 1 && availableLevels[0].id === 'none') {
      thinkingBtnLabel.textContent = '';
      thinkingBtnLabel.classList.add('hidden');
    } else {
      const thinkObj = availableLevels.find((t) => t.id === state.thinking) || availableLevels[availableLevels.length - 1];
      thinkingBtnLabel.textContent = thinkObj ? thinkObj.label : '';
      thinkingBtnLabel.classList.toggle('hidden', !thinkObj || thinkObj.id === 'none');
    }
  }

  /* =========================================================================
     4. DECOUPLED BOTTOM OVERLAY PANELS — SINGLE-PASS ZERO FLICKER
     ========================================================================= */
  function aggregateUsage24h() {
    pruneUsageLog24h();
    const byKey = Object.create(null);
    let totalCost24h = 0;
    let totalFreeReqs24h = 0;

    (state.usageLog || []).forEach((e) => {
      if (!e || !e.modelId) return;
      const type = e.type || 'chat';
      const k = `${type}:${e.modelId}`;
      if (!byKey[k]) {
        byKey[k] = {
          type,
          modelId: e.modelId,
          modelLabel: e.modelLabel || e.modelId,
          requests: 0,
          tokens: 0,
          promptTokens: 0,
          cachedTokens: 0,
          chars: 0,
          seconds: 0,
          cost: 0,
          isFree: Boolean(e.isFree || String(e.modelId).endsWith(':free'))
        };
      }
      const bucket = byKey[k];
      bucket.requests += 1;
      bucket.tokens += Number(e.tokens) || 0;
      bucket.promptTokens += Number(e.promptTokens) || 0;
      bucket.cachedTokens += Number(e.cachedTokens) || 0;
      bucket.chars += Number(e.chars) || 0;
      bucket.seconds += Number(e.seconds) || 0;
      bucket.cost += Number(e.cost) || 0;
      totalCost24h += Number(e.cost) || 0;
      if (bucket.isFree) totalFreeReqs24h += 1;
    });

    return { byKey, totalCost24h, totalFreeReqs24h };
  }

  function renderStatsPanelContent() {
    if (!statsPanel) return;
    const { byKey, totalCost24h, totalFreeReqs24h } = aggregateUsage24h();
    const hasOrKey = Boolean((state.apiKeys.openrouter || '').trim());
    const accBal = getAccountDisplayBalance();
    const freeLimit = getDailyFreeQuotaLimit();
    const globalRst = getResetCountdownHHMM();

    // Key spend limit sub-line (only if limited key like $4)
    let keyLimitSubHtml = '';
    if (state.keyInfo.limit !== null && state.keyInfo.limitRemaining !== null) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;">Лимит ключа: $${formatUsd3(state.keyInfo.limitRemaining)} / $${formatUsd3(state.keyInfo.limit)}</div>`;
    } else if (!hasOrKey) {
      keyLimitSubHtml = '<div class="stats-balance-lbl" style="margin-top:2px;">Вставьте OpenRouter Key</div>';
    } else if (state.balanceError) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;color:#f2b8bc;">${escapeHtml(state.balanceError)}</div>`;
    }

    // 24h spend: prefer real local sum; if OpenRouter reports higher daily usage on the key, show it as subtle hint
    const dailySpendText = `$${formatUsd3(totalCost24h)}`;
    const apiDailyHint =
      typeof state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h + 0.0005
        ? `<div class="stats-balance-lbl" style="font-size:11px;">API день: $${formatUsd3(state.keyInfo.usageDaily)}</div>`
        : '';

    // Build full list of ALL models in selectors (Chat Gemini, TTS, STT)
    const chatRows = [];
    const seenChatIds = new Set();
    (state.chatModels || []).forEach((m) => {
      seenChatIds.add(m.id);
      const u = byKey[`chat:${m.id}`] || { requests: 0, tokens: 0, promptTokens: 0, cachedTokens: 0, cost: 0, isFree: Boolean(m.isFree) };
      chatRows.push({
        id: m.id,
        label: m.label,
        isFree: Boolean(m.isFree || m.id.endsWith(':free')),
        requests: u.requests,
        tokens: u.tokens,
        promptTokens: u.promptTokens || 0,
        cachedTokens: u.cachedTokens || 0,
        cost: u.cost
      });
    });
    // Include any chat model used in last 24h that isn't currently in chatModels
    Object.values(byKey).forEach((u) => {
      if (u.type === 'chat' && !seenChatIds.has(u.modelId)) {
        chatRows.push({
          id: u.modelId,
          label: u.modelLabel || u.modelId,
          isFree: u.isFree,
          requests: u.requests,
          tokens: u.tokens,
          promptTokens: u.promptTokens || 0,
          cachedTokens: u.cachedTokens || 0,
          cost: u.cost
        });
      }
    });

    // Sort active (used in 24h) models to top of Chat list, preserving selector order within each group
    chatRows.sort((a, b) => {
      const aUsed = a.requests > 0 || a.tokens > 0 || a.cost > 0 ? 1 : 0;
      const bUsed = b.requests > 0 || b.tokens > 0 || b.cost > 0 ? 1 : 0;
      return bUsed - aUsed;
    });

    const ttsRows = TTS_MODELS.map((t) => {
      const u = byKey[`tts:${t.id}`] || { requests: 0, chars: 0, cost: 0 };
      return {
        id: t.id,
        label: t.name,
        isFree: Boolean(t.isFree || String(t.id).endsWith(':free')),
        requests: u.requests,
        chars: u.chars,
        cost: u.cost
      };
    });

    const sttRows = STT_MODELS.map((s) => {
      const u = byKey[`stt:${s.id}`] || { requests: 0, seconds: 0, cost: 0 };
      return {
        id: s.id,
        label: s.name,
        requests: u.requests,
        seconds: u.seconds,
        cost: u.cost
      };
    });

    const sectionHead = (title) =>
      `<div style="font-size:11px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-meta);padding-top:4px;">${title}</div>`;

    let tableHtml = '';

    tableHtml += sectionHead('Chat · Gemini (24ч)');
    chatRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.tokens > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      let subText = '';
      let valText = '';

      if (r.isFree) {
        const mRl = state.modelRateLimits && state.modelRateLimits[r.id];
        const mLimit = mRl && typeof mRl.limit === 'number' && mRl.limit > 0 ? mRl.limit : freeLimit;
        const mUsed =
          mRl && typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit >= mRl.remaining
            ? Math.max(r.requests, mRl.limit - mRl.remaining)
            : r.requests;
        const mRst = getResetCountdownHHMM(mRl ? mRl.resetMs : null);
        subText = `Q ${mUsed}/${mLimit}, RST in ${mRst}`;
        valText = r.tokens > 0 ? `${formatCompactInt(r.tokens)} tok` : '0';
      } else {
        if (r.tokens > 0 && r.cachedTokens > 0 && r.promptTokens > 0) {
          const hitPct = Math.min(100, Math.round((r.cachedTokens / r.promptTokens) * 100));
          subText = `${formatCompactInt(r.tokens)} tok · кэш ${hitPct}%`;
        } else {
          subText = r.tokens > 0 ? `${formatCompactInt(r.tokens)} tok` : '0 tok';
        }
        valText = r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';
      }

      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    tableHtml += sectionHead('TTS · Озвучка (24ч)');
    ttsRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.chars > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.isFree
        ? (r.requests > 0 ? `${formatCompactInt(r.chars)} симв · ${r.requests} зап.` : '0 зап.')
        : (r.chars > 0 ? `${formatCompactInt(r.chars)} симв` : '0 симв');
      const valText = r.isFree
        ? 'Free'
        : (r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000');
      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    tableHtml += sectionHead('STT · Микрофон (24ч)');
    sttRows.forEach((r) => {
      const isUsed = r.requests > 0 || r.seconds > 0 || r.cost > 0;
      const dimStyle = isUsed ? '' : 'opacity:0.55;';
      const subText = r.seconds > 0 ? `${formatCompactInt(r.seconds)} сек` : '0 сек';
      const valText = r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';
      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div style="min-width:0;">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(subText)}</div>
          </div>
          <div class="stats-row-val">${escapeHtml(valText)}</div>
        </div>`;
    });

    statsPanel.innerHTML = `
      <div class="stats-card">
        <div class="stats-top-row">
          <div style="min-width:0;">
            <div class="stats-balance-lbl">Баланс OpenRouter</div>
            <div class="stats-balance-val">${accBal !== null ? `$${formatUsd3(accBal)}` : '$0.000'}</div>
            ${keyLimitSubHtml}
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;">
              <span class="stats-balance-lbl">За 24ч</span>
              <button class="mdd-refresh-btn" id="statsRefreshBtn" type="button" ${state.balanceLoading ? 'disabled' : ''}>${state.balanceLoading ? '…' : '↻'}</button>
            </div>
            <div style="font-size:15px;font-weight:500;color:var(--menu-active-text);margin-top:2px;">${dailySpendText}</div>
            ${apiDailyHint}
          </div>
        </div>

        <div class="stats-quota-box">
          <span style="color:var(--text-level);">Free (:free)</span>
          <span style="color:var(--menu-active-text);font-weight:500;">Q ${totalFreeReqs24h}/${freeLimit}, RST in ${globalRst}</span>
        </div>

        <div class="stats-table stats-table-scroll">
          ${tableHtml}
        </div>
      </div>`;

    const refreshBtn = document.getElementById('statsRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fetchOpenRouterBalance(true);
      });
    }
  }

  function setBottomPanel(nextPanel) {
    if (state.micState !== 'idle' && nextPanel !== null) return;

    if (state.openPopover) {
      closePopover();
    }

    state.activeBottomPanel = nextPanel;

    if (nextPanel !== null) {
      syncFloatingPanelsPosition();
    }

    const isAudio = nextPanel === 'audio';
    const isPersona = nextPanel === 'persona';

    audioPanel.classList.toggle('open', isAudio);
    personaPanel.classList.toggle('open', isPersona);
    dockScrim.classList.toggle('visible', nextPanel !== null);

    audioDockBtn.classList.toggle('is-active', isAudio);
    personaDockBtn.classList.toggle('is-active', isPersona);

    updateScrollBottomBtn();
  }

  function toggleBottomPanel(panelName) {
    if (state.micState !== 'idle') return;
    const wasOpen = state.activeBottomPanel === panelName;
    setBottomPanel(wasOpen ? null : panelName);
  }

  audioDockBtn.addEventListener('click', () => toggleBottomPanel('audio'));
  personaDockBtn.addEventListener('click', () => toggleBottomPanel('persona'));
  dockScrim.addEventListener('click', () => setBottomPanel(null));

  /* =========================================================================
     2. POPOVERS: DYNAMIC GEMINI MODELS, PER-MODEL THINKING, FLEX, AUDIO, •••
     ========================================================================= */
  function getTopSafeInsetPx() {
    const hdr = document.getElementById('topHeader');
    if (hdr) {
      const pt = parseFloat(window.getComputedStyle(hdr).paddingTop);
      if (Number.isFinite(pt) && pt > 0) return pt;
    }
    return 12;
  }

  function closePopover() {
    state.openPopover = null;
    state.openInfoMsgId = null;
    popoverMenu.style.maxHeight = '';
    popoverMenu.classList.remove('open', 'drop-up', 'gemini-model-menu', 'selector-menu', 'info-popover');
    popoverBackdrop.classList.remove('visible');
    document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open, .voice-preset-select-btn.open, .msg-icon-btn.info-open').forEach((el) => {
      el.classList.remove('open', 'info-open');
    });
  }

  function positionPopover(anchorEl, opts = {}) {
    const {
      align = 'left',
      dropUp = false,
      autoFlip = false,
      matchWidth = false,
      fixedWidth = null
    } = opts;

    const shellRect = appShell.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();

    const gap = 8;
    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 6);
    const bottomSafe = 16;

    const spaceAbove = Math.max(96, Math.floor(rect.top - shellRect.top - topSafe - gap));
    const spaceBelow = Math.max(96, Math.floor(shellRect.bottom - rect.bottom - bottomSafe - gap));

    popoverMenu.style.top = 'auto';
    popoverMenu.style.bottom = 'auto';
    popoverMenu.style.left = 'auto';
    popoverMenu.style.right = 'auto';
    popoverMenu.style.maxHeight = '';
    popoverMenu.style.overscrollBehavior = 'contain';
    popoverMenu.style.width = fixedWidth ? `${fixedWidth}px` : (matchWidth ? `${Math.max(rect.width, 210)}px` : 'auto');

    const naturalH = popoverMenu.scrollHeight || popoverMenu.offsetHeight || 160;
    const measuredW = fixedWidth || popoverMenu.offsetWidth || 240;

    let shouldDropUp = dropUp;
    if (autoFlip) {
      if (spaceBelow < naturalH + 10 && spaceAbove > spaceBelow) {
        shouldDropUp = true;
      }
    } else if (shouldDropUp && spaceAbove < 140 && spaceBelow > spaceAbove) {
      shouldDropUp = false;
    }

    const availH = shouldDropUp ? spaceAbove : spaceBelow;
    popoverMenu.style.maxHeight = `${availH}px`;

    if (shouldDropUp) {
      popoverMenu.classList.add('drop-up');
      const bottomOffset = Math.round(shellRect.bottom - rect.top + gap);
      popoverMenu.style.bottom = `${bottomOffset}px`;
    } else {
      popoverMenu.classList.remove('drop-up');
      popoverMenu.style.top = `${Math.round(rect.bottom - shellRect.top + gap)}px`;
    }

    if (align === 'center') {
      const leftOffset = Math.max(10, Math.round((shellRect.width - measuredW) / 2));
      popoverMenu.style.left = `${leftOffset}px`;
    } else if (align === 'right') {
      const rightOffset = Math.max(10, Math.round(shellRect.right - rect.right));
      popoverMenu.style.right = `${rightOffset}px`;
    } else {
      let leftOffset = rect.left - shellRect.left;
      const maxLeft = shellRect.width - measuredW - 10;
      leftOffset = Math.max(10, Math.min(Math.round(leftOffset), Math.max(10, Math.round(maxLeft))));
      popoverMenu.style.left = `${leftOffset}px`;
    }
  }

  function renderModelDropdownContent() {
    const curModel = getCurrentModelObj();
    const availableLevels = getAvailableThinkingLevels(curModel);
    const hasThinkingControl = availableLevels.length > 1;
    const thinkObj = availableLevels.find((t) => t.id === state.thinking) || availableLevels[0];

    const flexAvailable = Boolean(curModel && curModel.supportsFlex);
    const flexOn = flexAvailable && state.flexEnabled;
    const flexClass = !flexAvailable ? 'is-disabled' : (flexOn ? 'is-on' : '');
    const flexText = !flexAvailable ? 'Flex : N/A' : (flexOn ? 'Flex : On' : 'Flex : Off');

    let statusText = '';
    if (state.modelsLoading) {
      statusText = 'Загрузка Gemini…';
    } else if (state.modelsError) {
      statusText = state.modelsError;
    } else {
      statusText = `Gemini · ${state.chatModels.length}`;
    }

    let html = '<div class="mdd-list">';

    html += `
      <div class="mdd-status-row">
        <span>${escapeHtml(statusText)}</span>
        <button class="mdd-refresh-btn" id="mddRefreshModelsBtn" type="button" ${state.modelsLoading ? 'disabled' : ''}>Обновить</button>
      </div>`;

    state.chatModels.forEach((m) => {
      const sel = state.modelId === m.id ? 'selected' : '';
      html += `
        <button class="model-opt ${sel}" data-select-model="${escapeHtml(m.id)}" title="${escapeHtml(m.id)}">
          <span>${escapeHtml(m.label)}</span>
          ${ICONS.mddCheck}
        </button>`;
    });

    /* Unified #15161a container for Thinking header AND model-specific options */
    const thinkExpanded = hasThinkingControl && state.modelThinkingExpanded;
    html += `
      <div class="mdd-thinking-group">
        <button class="mdd-thinking-btn ${thinkExpanded ? 'expanded' : ''} ${!hasThinkingControl ? 'is-disabled' : ''}" id="mddThinkingToggle" aria-expanded="${thinkExpanded}" ${!hasThinkingControl ? 'aria-disabled="true"' : ''}>
          <span class="mdd-thinking-chev">${ICONS.chevronRight}</span>
          <span>Thinking level</span>
          <span class="mdd-thinking-current">${escapeHtml(hasThinkingControl ? thinkObj.label : 'Off')}</span>
        </button>
        <div class="mdd-thinking-panel ${thinkExpanded ? 'expanded' : ''}" id="mddThinkingPanel">
          <div class="mdd-thinking-inner">
            <div class="mdd-thinking-list">`;

    availableLevels.forEach((t) => {
      const sel = state.thinking === t.id ? 'selected' : '';
      html += `
              <button class="mdd-think-opt ${sel}" data-select-think="${t.id}">
                <span>${t.label}</span>
                ${ICONS.mddCheck}
              </button>`;
    });

    html += `
            </div>
          </div>
        </div>
      </div>`;

    /* Flat Flex row directly on #1e1f24 below Thinking container */
    html += `
      <button class="mdd-flex-item ${flexClass}" id="mddFlexToggle" role="switch" aria-checked="${flexOn}" ${!flexAvailable ? 'aria-disabled="true"' : ''}>
        <span class="mdd-flex-left">
          <span class="mdd-flex-icon" aria-hidden="true">${ICONS.flexBolt}</span>
          <span>${flexText}</span>
        </span>
        ${flexOn ? ICONS.mddCheck : ''}
      </button>`;

    html += '</div>';
    popoverMenu.innerHTML = html;

    const refreshBtn = document.getElementById('mddRefreshModelsBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        fetchGeminiModelsFromOpenRouter(true);
      });
    }

    popoverMenu.querySelectorAll('[data-select-model]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = state.chatModels.find((m) => m.id === btn.dataset.selectModel);
        if (!found) return;
        applySelectedModel(found, true);
        closePopover();
      });
    });

    const thinkBtn = document.getElementById('mddThinkingToggle');
    const thinkPanel = document.getElementById('mddThinkingPanel');
    if (thinkBtn && hasThinkingControl) {
      thinkBtn.addEventListener('click', () => {
        state.modelThinkingExpanded = !state.modelThinkingExpanded;
        thinkBtn.classList.toggle('expanded', state.modelThinkingExpanded);
        thinkBtn.setAttribute('aria-expanded', String(state.modelThinkingExpanded));
        thinkPanel.classList.toggle('expanded', state.modelThinkingExpanded);
      });
    }

    popoverMenu.querySelectorAll('[data-select-think]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.thinking = btn.dataset.selectThink;
        syncHeaderUI();
        persistSettings();
        renderModelDropdownContent();
      });
    });

    const flexBtn = document.getElementById('mddFlexToggle');
    if (flexBtn) {
      flexBtn.addEventListener('click', () => {
        if (!flexAvailable) return;
        state.flexEnabled = !state.flexEnabled;
        persistSettings();
        renderModelDropdownContent();
      });
    }
  }

  function openPopover(type, anchorEl, payload = null) {
    if (state.micState !== 'idle') return;

    if (type === 'info' && state.openPopover === 'info' && state.openInfoMsgId === payload.id) {
      closePopover();
      return;
    }
    if (type !== 'info' && state.openPopover === type) {
      closePopover();
      return;
    }

    if (type === 'model' || type === 'info') {
      setBottomPanel(null);
    }

    closePopover();
    state.openPopover = type;

    if (type === 'model') {
      state.modelThinkingExpanded = false;
      anchorEl.classList.add('open');
      popoverMenu.classList.add('gemini-model-menu');
      renderModelDropdownContent();
      positionPopover(anchorEl, { align: 'center', fixedWidth: 268 });
    }

    if (type === 'voicePreset') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const list = Array.isArray(state.voicePresets) ? state.voicePresets : [];
      let html = '<div class="mdd-list">';
      list.forEach((p) => {
        const sel = p.id === state.activeVoicePresetId ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-vpreset="${escapeHtml(p.id)}">
            <span>${escapeHtml(p.name || 'Voice')}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-vpreset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectVoicePresetById(btn.dataset.selectVpreset);
          closePopover();
        });
      });
    }

    if (type === 'tts') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      TTS_MODELS.forEach((t) => {
        const sel = state.ttsId === t.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-tts="${escapeHtml(t.id)}">
            <span>${escapeHtml(t.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-tts]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const prevTts = state.ttsId;
          state.ttsId = btn.dataset.selectTts;
          if (prevTts !== state.ttsId) {
            const prevCaps = getTtsModelCaps(prevTts);
            const caps = getTtsModelCaps(state.ttsId);
            if (caps.temperature.supported) {
              const curT = Number(state.voiceDraft.temperature);
              const useDefaultT = !prevCaps.temperature.supported || !Number.isFinite(curT) || Math.abs(curT - prevCaps.temperature.default) < 0.001;
              state.voiceDraft.temperature = useDefaultT ? caps.temperature.default : clampTtsTemperature(curT, state.ttsId);
            }
            if (caps.topP.supported) {
              const curP = Number(state.voiceDraft.topP);
              const useDefaultP = !prevCaps.topP.supported || !Number.isFinite(curP) || Math.abs(curP - prevCaps.topP.default) < 0.001;
              state.voiceDraft.topP = useDefaultP ? caps.topP.default : clampTtsTopP(curP, state.ttsId);
            }
            if (caps.topK.supported) {
              const curK = Number(state.voiceDraft.topK);
              const useDefaultK = !prevCaps.topK.supported || !Number.isFinite(curK) || Math.abs(curK - prevCaps.topK.default) < 0.001;
              state.voiceDraft.topK = useDefaultK ? caps.topK.default : clampTtsTopK(curK, state.ttsId);
            }
          }
          ensureValidVoiceForCurrentTts();
          syncAudioPanelUI();
          syncFloatingPanelsPosition();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'voice') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      const voices = getVoicesForTtsModel(state.ttsId);
      const currentVoice = state.voiceDraft.voice;
      let html = '<div class="mdd-list">';
      voices.forEach((v) => {
        const sel = currentVoice === v.id || currentVoice === v.name ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-voice="${escapeHtml(v.id)}">
            <span>${escapeHtml(v.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-voice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.voiceDraft.voice = btn.dataset.selectVoice;
          syncAudioPanelUI();
          closePopover();
        });
      });
    }

    if (type === 'stt') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      STT_MODELS.forEach((s) => {
        const sel = state.sttId === s.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-stt="${escapeHtml(s.id)}">
            <span>${escapeHtml(s.name)}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-stt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.sttId = btn.dataset.selectStt;
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'morph') {
      anchorEl.classList.add('open');
      popoverMenu.classList.add('selector-menu');
      let html = '<div class="mdd-list">';
      MORPH_MODES.forEach((m) => {
        const sel = state.morphId === m.id ? 'selected' : '';
        html += `
          <button class="model-opt ${sel}" data-select-morph="${m.id}">
            <span>${m.name}</span>
            ${ICONS.mddCheck}
          </button>`;
      });
      html += '</div>';
      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true });

      popoverMenu.querySelectorAll('[data-select-morph]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.morphId = 'off';
          syncAudioPanelUI();
          persistSettings();
          closePopover();
        });
      });
    }

    if (type === 'info' && payload) {
      state.openInfoMsgId = payload.id;
      anchorEl.classList.add('info-open', 'active');
      popoverMenu.classList.add('info-popover');

      let html = '<div class="info-pop-stack">';
      html += `<div class="info-pop-time">${escapeHtml(payload.timestamp)}</div>`;
      if (payload.role === 'assistant') {
        const modelName = payload.model || state.modelLabel;
        html += `<div class="info-pop-model">Модель: <strong>${escapeHtml(modelName)}</strong></div>`;
        if (payload.usage && (payload.usage.promptTokens > 0 || payload.usage.completionTokens > 0)) {
          const pTok = Number(payload.usage.promptTokens) || 0;
          const cTok = Math.min(pTok, Number(payload.usage.cachedTokens) || 0);
          const outTok = Number(payload.usage.completionTokens) || 0;
          const rTok = Number(payload.usage.reasoningTokens) || 0;
          const pct = pTok > 0 ? Math.min(100, Math.round((cTok / pTok) * 100)) : 0;
          html += `<div class="info-pop-model">Вход: <strong>${formatCompactInt(pTok)}</strong> (кэш ${formatCompactInt(cTok)} · ${pct}%)</div>`;
          html += `<div class="info-pop-model">Выход: <strong>${formatCompactInt(outTok)}</strong>${rTok > 0 ? ` (think ${formatCompactInt(rTok)})` : ''}</div>`;
          if (payload.usage.sentChars > 0) {
            html += `<div class="info-pop-model">Текст в запросе: <strong>${formatCompactInt(payload.usage.sentChars)}</strong> симв.</div>`;
          }
        }
      }
      html += '</div>';

      popoverMenu.innerHTML = html;
      positionPopover(anchorEl, { align: 'right', autoFlip: true });
    }

    popoverBackdrop.classList.add('visible');
    popoverMenu.classList.add('open');

    popoverMenu.scrollTop = 0;
    const selectedEl = popoverMenu.querySelector('.selected');
    if (selectedEl && popoverMenu.scrollHeight > popoverMenu.clientHeight) {
      const targetTop = selectedEl.offsetTop - Math.floor((popoverMenu.clientHeight - selectedEl.offsetHeight) / 2);
      popoverMenu.scrollTop = Math.max(0, targetTop);
    }
  }

  document.querySelectorAll('[data-popover]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      e.stopPropagation();
      openPopover(btn.dataset.popover, btn);
    });
  });

  popoverBackdrop.addEventListener('click', closePopover);
  document.addEventListener('keydown', (e) => {
    if (state.micState !== 'idle') return;
    if (e.key === 'Escape') {
      if (typeof isDevConfirmModalOpen === 'function' && isDevConfirmModalOpen()) {
        closeDevConfirmModal();
      } else if (typeof isDevPreviewOpen === 'function' && isDevPreviewOpen()) {
        closeDevPreview();
      } else if (imgLightboxEl && imgLightboxEl.classList.contains('open')) {
        closeImageLightbox();
      } else if (state.contextMenuChatId) {
        closeContextMenu();
      } else if (state.openPopover) {
        closePopover();
      } else if (state.activeBottomPanel) {
        setBottomPanel(null);
      } else if (state.editingMsgId) {
        cancelInlineUserEdit();
      } else if (!state.renamingChatId) {
        closeDrawer();
      }
    }
  });

  /* =========================================================================
     3. CHAT FEED, LIVE-ONLY THINKING & 5-ICON MESSAGE FOOTER
     ========================================================================= */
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

  const IS_LITTLE_ENDIAN = (function () {
    const b = new ArrayBuffer(2);
    new DataView(b).setInt16(0, 256, true);
    return new Int16Array(b)[0] === 256;
  })();
  const ttsOriginalWavCache = new Map();
  const MAX_TTS_CACHE_ITEMS = 40;

  function setAudioSessionType(type) {
    try {
      if (navigator.audioSession && typeof navigator.audioSession.type === 'string') {
        navigator.audioSession.type = type;
      }
    } catch (_) {}
  }

  function setPreservesPitch(audioEl, enabled) {
    try { audioEl.preservesPitch = enabled; } catch (_) {}
    try { audioEl.webkitPreservesPitch = enabled; } catch (_) {}
    try { audioEl.mozPreservesPitch = enabled; } catch (_) {}
  }

  // Zero-leak audio decoder: prefers OfflineAudioContext (never wakes CoreAudio hardware thread),
  // and if falling back to AudioContext, always closes it immediately in finally.
  async function decodeAudioBufferDisposable(rawArrayBuf) {
    if (!rawArrayBuf || rawArrayBuf.byteLength < 64) return null;

    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (OAC) {
      try {
        const offlineCtx = new OAC(1, 1, 24000);
        const decoded = await new Promise((resolve, reject) => {
          const p = offlineCtx.decodeAudioData(rawArrayBuf.slice(0), resolve, reject);
          if (p && typeof p.then === 'function') {
            p.then(resolve, reject);
          }
        });
        if (decoded) return decoded;
      } catch (_) {}
    }

    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    let tempCtx = null;
    try {
      tempCtx = new AC();
      return await new Promise((resolve, reject) => {
        const p = tempCtx.decodeAudioData(rawArrayBuf.slice(0), resolve, reject);
        if (p && typeof p.then === 'function') {
          p.then(resolve, reject);
        }
      });
    } catch (_) {
      return null;
    } finally {
      if (tempCtx && tempCtx.state !== 'closed' && typeof tempCtx.close === 'function') {
        try { tempCtx.close().catch(() => {}); } catch (_) {}
      }
    }
  }

  function closeDecodeAudioContext() {
    // No persistent AudioContext is kept alive; decoding uses disposable OfflineAudioContext.
  }

  // Must be called synchronously inside a user tap handler on iOS Safari
  function unlockAudioSyncInUserGesture(forceSilentPrime = false) {
    if (state.micState === 'idle' && !state.micStarting && (activeMicStreams.size > 0 || state.mediaStream)) {
      releaseMicStreamAndRestoreAudio(false);
    }
    setAudioSessionType('playback');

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
    if (isFishTtsModel(state.ttsId)) return;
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
    const lower = String(ttsId || '').toLowerCase();
    const isFish = lower.startsWith('fish-audio/');

    if (state.ttsFormatOverrides && Object.prototype.hasOwnProperty.call(state.ttsFormatOverrides, ttsId)) {
      const ov = state.ttsFormatOverrides[ttsId];
      // Guard against stale poisoned 'pcm' / empty overrides for Fish Audio
      if (!isFish || ov === 'mp3' || ov === 'wav') {
        return ov;
      }
    }

    if (isFish) {
      return 'mp3';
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

    // Grok Voice TTS and ElevenLabs on OpenRouter reliably output MP3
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
      syncAudioPanelUI();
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
          syncAudioPanelUI();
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

  function encodeAudioBufferToMonoWav(audioBuffer, maxTargetRate = 24000, maxSeconds = 0) {
    const srcRate = audioBuffer.sampleRate || 24000;
    const targetRate = srcRate > maxTargetRate ? maxTargetRate : srcRate;
    const srcFrames = maxSeconds > 0
      ? Math.min(audioBuffer.length, Math.floor(srcRate * maxSeconds))
      : audioBuffer.length;
    const numCh = Math.max(1, audioBuffer.numberOfChannels || 1);
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = numCh > 1 ? audioBuffer.getChannelData(1) : null;

    const outLen = targetRate === srcRate
      ? srcFrames
      : Math.max(1, Math.round((srcFrames / srcRate) * targetRate));
    const dataSize = outLen * 2;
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
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);

    const outI16 = IS_LITTLE_ENDIAN ? new Int16Array(wavBuf, 44, outLen) : null;
    if (targetRate === srcRate) {
      for (let i = 0; i < outLen; i++) {
        let s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        const v = s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;
        if (outI16) outI16[i] = v;
        else view.setInt16(44 + i * 2, v, true);
      }
    } else {
      const ratio = srcRate / targetRate;
      const lastSrcIdx = Math.max(0, srcFrames - 1);
      for (let i = 0; i < outLen; i++) {
        const srcPos = i * ratio;
        const idx = srcPos | 0;
        const frac = srcPos - idx;
        const idxNext = idx < lastSrcIdx ? idx + 1 : lastSrcIdx;
        const s0 = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
        const s1 = ch1 ? (ch0[idxNext] + ch1[idxNext]) * 0.5 : ch0[idxNext];
        let s = s0 + (s1 - s0) * frac;
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        const v = s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;
        if (outI16) outI16[i] = v;
        else view.setInt16(44 + i * 2, v, true);
      }
    }
    return wavBuf;
  }

  async function ensureCanonicalPatchableWav(canonical) {
    if (!canonical || canonical.isPatchableWav || !canonical.originalWav) {
      return canonical;
    }
    if (canonical._decodePromise) {
      return canonical._decodePromise;
    }
    canonical._decodePromise = (async () => {
      try {
        const decoded = await decodeAudioBufferDisposable(canonical.originalWav);
        if (decoded) {
          const wavBuf = encodeAudioBufferToMonoWav(decoded, 24000, 0);
          const meta = parseWavHeaderMetadata(wavBuf);
          if (meta) {
            canonical.originalWav = wavBuf;
            canonical.isPatchableWav = true;
            canonical.needsDecodeForPitch = false;
            canonical.mimeType = 'audio/wav';
            canonical.origSampleRate = meta.origSampleRate;
            canonical.blockAlign = meta.blockAlign;
            canonical.sampleRateOffset = meta.sampleRateOffset;
            canonical.byteRateOffset = meta.byteRateOffset;
            canonical.numChannels = meta.numChannels;
            canonical.bitsPerSample = meta.bitsPerSample;
          }
        }
      } catch (_) {}
      canonical._decodePromise = null;
      return canonical;
    })();
    return canonical._decodePromise;
  }

  function detectAudioContainerKind(arrayBuf) {
    if (!arrayBuf || arrayBuf.byteLength < 12) return 'empty';
    const b = new Uint8Array(arrayBuf, 0, Math.min(32, arrayBuf.byteLength));
    // Detect JSON/HTML/XML text payloads mistakenly delivered with HTTP 200
    let firstNonWs = 0;
    while (firstNonWs < b.length && (b[firstNonWs] === 0x20 || b[firstNonWs] === 0x09 || b[firstNonWs] === 0x0A || b[firstNonWs] === 0x0D)) {
      firstNonWs += 1;
    }
    if (firstNonWs < b.length && (b[firstNonWs] === 0x7B || b[firstNonWs] === 0x5B || b[firstNonWs] === 0x3C)) {
      return 'text_error';
    }
    // RIFF....WAVE
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) {
      return 'wav';
    }
    // ID3 tag (MP3) or raw MPEG frame sync (0xFF 0xE0..0xFF)
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3';
    if (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0) return 'mp3';
    // OggS
    if (b[0] === 0x4F && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg';
    // fLaC
    if (b[0] === 0x66 && b[1] === 0x4C && b[2] === 0x61 && b[3] === 0x43) return 'flac';
    // MP4 / M4A (....ftyp)
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4';
    return 'unknown';
  }

  function repairStreamingWavHeader(arrayBuf) {
    if (!arrayBuf || arrayBuf.byteLength < 44) return arrayBuf;
    const view = new DataView(arrayBuf);
    const read4 = (off) =>
      String.fromCharCode(
        view.getUint8(off),
        view.getUint8(off + 1),
        view.getUint8(off + 2),
        view.getUint8(off + 3)
      );
    if (read4(0) !== 'RIFF' || read4(8) !== 'WAVE') return arrayBuf;

    let needsFix = false;
    const riffSize = view.getUint32(4, true);
    const expectedRiff = arrayBuf.byteLength - 8;
    if (riffSize === 0 || riffSize === 0xFFFFFFFF || riffSize > expectedRiff) {
      needsFix = true;
    }

    let dataOffset = -1;
    let offset = 12;
    while (offset + 8 <= arrayBuf.byteLength) {
      const id = read4(offset);
      const size = view.getUint32(offset + 4, true);
      if (id === 'data') {
        dataOffset = offset;
        const maxData = arrayBuf.byteLength - (offset + 8);
        if (size === 0 || size === 0xFFFFFFFF || size > maxData) {
          needsFix = true;
        }
        break;
      }
      if (size === 0xFFFFFFFF || offset + 8 + size > arrayBuf.byteLength) break;
      offset += 8 + size + (size % 2);
    }

    if (!needsFix) return arrayBuf;
    const fixed = arrayBuf.slice(0);
    const fv = new DataView(fixed);
    fv.setUint32(4, expectedRiff, true);
    if (dataOffset >= 12) {
      fv.setUint32(dataOffset + 4, Math.max(0, fixed.byteLength - (dataOffset + 8)), true);
    }
    return fixed;
  }

  function normalizeAudioBlobMime(contentType, containerKind) {
    let ct = String(contentType || '').split(';')[0].trim().toLowerCase();
    if (ct === 'audio/mp3' || ct === 'audio/x-mpeg' || ct === 'audio/mpeg3') ct = 'audio/mpeg';
    if (ct === 'audio/x-wav' || ct === 'audio/wave') ct = 'audio/wav';
    if (containerKind === 'wav') return 'audio/wav';
    if (containerKind === 'mp3') return 'audio/mpeg';
    if (containerKind === 'ogg') return 'audio/ogg';
    if (containerKind === 'flac') return 'audio/flac';
    if (containerKind === 'mp4') return 'audio/mp4';
    return ct && ct.startsWith('audio/') ? ct : 'audio/mpeg';
  }

  async function normalizeToCanonicalWav(rawArrayBuf, contentType = '', fallbackPcmRate = 0, needPitchWav = false) {
    const containerKind = detectAudioContainerKind(rawArrayBuf);

    if (containerKind === 'wav') {
      const repaired = repairStreamingWavHeader(rawArrayBuf);
      const existingMeta = parseWavHeaderMetadata(repaired);
      if (existingMeta) {
        return Object.assign({ originalWav: repaired, isPatchableWav: true, needsDecodeForPitch: false, mimeType: 'audio/wav' }, existingMeta);
      }
    }

    // Only wrap raw PCM when we explicitly requested PCM AND bytes are NOT already a compressed audio container
    if (fallbackPcmRate > 0 && containerKind === 'unknown' && (!contentType || contentType.includes('pcm') || contentType.includes('octet-stream'))) {
      const wrapped = wrapPcm16ToWav(rawArrayBuf, fallbackPcmRate, 1);
      const meta = parseWavHeaderMetadata(wrapped);
      if (meta) {
        return Object.assign({ originalWav: wrapped, isPatchableWav: true, needsDecodeForPitch: false, mimeType: 'audio/wav' }, meta);
      }
    }

    const mimeType = normalizeAudioBlobMime(contentType, containerKind);

    // When Pitch === 1.00x, keep compressed MP3 untouched (zero CPU decode, ~10x less RAM/IDB).
    // If Pitch !== 1.00x (now or dragged later), decode once into compact 24 kHz mono WAV.
    if (needPitchWav) {
      try {
        const decoded = await decodeAudioBufferDisposable(rawArrayBuf);
        if (decoded) {
          const wavBuf = encodeAudioBufferToMonoWav(decoded, 24000, 0);
          const meta = parseWavHeaderMetadata(wavBuf);
          if (meta) {
            return Object.assign({ originalWav: wavBuf, isPatchableWav: true, needsDecodeForPitch: false, mimeType: 'audio/wav' }, meta);
          }
        }
      } catch (_) {}
    }

    return {
      originalWav: rawArrayBuf,
      isPatchableWav: false,
      needsDecodeForPitch: true,
      mimeType,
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

  /* ---- Flat Speech / TTS Tag Engine (Fish Audio & Gemini native single [tag] syntax) ---- */
  const TTS_EVENT_TAGS = [
    'pause', 'chuckle', 'breath', 'sigh',
    'giggle', 'laugh', 'cry', 'tsk'
  ];

  const TTS_STYLE_TAGS = [
    'whisper', 'soft', 'loud',
    'fast', 'slow', 'emphasis', 'singing'
  ];

  // Legacy paired/Grok tags kept in whitelist so older chat messages always stay clean on screen & audio
  const TTS_LEGACY_TAGS = [
    'build-intensity', 'decrease-intensity',
    'lower-pitch', 'higher-pitch',
    'laugh-speak', 'sing-song'
  ];

  const TTS_ALL_TAGS = TTS_EVENT_TAGS.concat(TTS_STYLE_TAGS, TTS_LEGACY_TAGS);
  const TTS_ALL_TAGS_RE = new RegExp(`\\[\\/?(?:${TTS_ALL_TAGS.join('|')})\\]`, 'gi');
  const TTS_ANY_TOKEN_RE = new RegExp(`(\\[\\/?(?:${TTS_ALL_TAGS.join('|')})\\])`, 'gi');
  const TTS_TRAILING_SINGLE_TAG_RE = new RegExp(`(?:\\s*\\[(?:${TTS_EVENT_TAGS.concat(TTS_STYLE_TAGS).join('|')})\\])+$`, 'i');
  const TTS_LEADING_STYLE_TAGS_RE = new RegExp(`^(?:\\s*\\[(?:${TTS_STYLE_TAGS.join('|')})\\]\\s*)+`, 'i');

  const TTS_FLAT_TAG_MAP = {
    pause: '[pause]',
    chuckle: '[chuckle]',
    breath: '[breath]',
    sigh: '[sigh]',
    giggle: '[giggle]',
    laugh: '[laugh]',
    cry: '[cry]',
    tsk: '[tsk]',
    whisper: '[whisper]',
    soft: '[soft]',
    loud: '[loud]',
    fast: '[fast]',
    slow: '[slow]',
    emphasis: '[emphasis]',
    singing: '[singing]',
    'sing-song': '[singing]',
    'laugh-speak': '[chuckle]'
  };

  const TTS_EVENT_TAG_SET = new Set(TTS_EVENT_TAGS);

  // Auto-injected into system prompt ONLY when the active persona's "Генерить теги речи" checkbox is ON
  const TTS_SPEECH_MARKUP_SYSTEM_BLOCK = [
    '<speech_tts_markup>',
    'Ответ озвучивается вживую (Fish Audio / Gemini TTS). Клиент автоматически скрывает речевые теги на экране и передаёт их только в движок озвучки.',
    'Правила устного ритма и тегов:',
    '- Пиши под ухо, а не под глаз: живая разговорная речь, без длинных причастных паровозов и без ролевых действий в звёздочках (*улыбнулась* и т.п.). 70% выразительности задаёт сам текст и ритм фраз, и только 30% — теги.',
    '- ВСЕ теги пиши СТРОГО одиночными маркерами в квадратных скобках в нижнем регистре латиницей: `[tag]`. НИКОГДА не используй закрывающие теги `[/tag]`, НИКОГДА не используй угловые скобки `<...>`, не оборачивай теги в Markdown и не ставь их внутри кода или ссылок.',
    '- КРИТИЧЕСКИ ВАЖНО для стабильности голоса: НЕ ставь теги смены подачи (`[whisper]`, `[soft]`, `[loud]`, `[fast]`, `[slow]`, `[singing]`) самым первым словом ответа или нового абзаца — сначала дай 1–2 обычных слова или предложение, чтобы голос зафиксировался, и ставь тег перед целой фразой/предложением до точки.',
    '- Допустимая палитра тегов (другие теги выдумывать запрещено):',
    '  Звуки и паузы: [pause], [sigh], [breath], [chuckle], [giggle], [laugh], [tsk], [cry].',
    '  Подача фразы: [whisper], [soft], [loud], [fast], [slow], [emphasis], [singing].',
    '- Не спамь тегами в каждом предложении — ставь их точечно на эмоциональных акцентах, паузах и смене интонации. После удаления тегов текст должен читаться грамматически и пунктуационно идеально.',
    '</speech_tts_markup>'
  ].join('\n');

  function isPersonaTtsTagsActive() {
    const active = state.personas && state.personas[state.activePersonaIndex];
    if (active && typeof active.ttsTags === 'boolean') return active.ttsTags;
    return Boolean(state.personaDraft && state.personaDraft.ttsTags);
  }

  function hasWhitelistedTtsTag(text) {
    if (!text) return false;
    TTS_ALL_TAGS_RE.lastIndex = 0;
    return TTS_ALL_TAGS_RE.test(String(text));
  }

  function cleanSpacingAfterTagRemoval(s) {
    let out = String(s || '');
    out = out.replace(/[ \t]{2,}/g, ' ');
    out = out.replace(/[ \t]+([.,!?;:…])/g, '$1');
    out = out.replace(/([(\[«“])[ \t]+/g, '$1');
    out = out.replace(/^[ \t]+/gm, (m, offset, full) => {
      // Preserve leading spaces only for indented markdown list bullets
      const after = full.slice(offset + m.length);
      return /^(?:[-*•]|\d+\.)\s/.test(after) ? m : '';
    });
    return out;
  }

  function stripWhitelistedTtsTags(text, hideIncompleteTail = false) {
    if (!text) return '';
    let s = String(text);

    // Strip whitelisted complete [tag] and legacy [/tag] tokens
    s = s.replace(TTS_ALL_TAGS_RE, '');

    // During SSE streaming, hide an unfinished trailing "[..." only if it matches a known tag prefix
    if (hideIncompleteTail) {
      const tailMatch = s.match(/(\[\/?[a-z-]*)$/i);
      if (tailMatch) {
        const rawTail = tailMatch[1].toLowerCase();
        const isClosing = rawTail.startsWith('[/');
        const body = rawTail.slice(isClosing ? 2 : 1);
        if (body.length === 0 || TTS_ALL_TAGS.some((t) => t.startsWith(body))) {
          s = s.slice(0, s.length - tailMatch[1].length);
        }
      }
    }

    return cleanSpacingAfterTagRemoval(s);
  }

  function stripTtsTagsOutsideCode(raw, hideIncompleteTail = false) {
    if (!raw) return '';
    const src = String(raw);
    const segments = [];
    const fenceRe = /```[\s\S]*?```/g;
    let last = 0;
    let m;

    const cleanNonFenced = (part, isLast) => {
      // Protect inline code spans `...`
      const inlineTokens = [];
      let protectedPart = part.replace(/`([^`\n]+)`/g, (full) => {
        const idx = inlineTokens.length;
        inlineTokens.push(full);
        return `@@TTSCODE_${idx}@@`;
      });
      protectedPart = stripWhitelistedTtsTags(protectedPart, hideIncompleteTail && isLast);
      return protectedPart.replace(/@@TTSCODE_(\d+)@@/g, (_, idx) => inlineTokens[Number(idx)] || '');
    };

    while ((m = fenceRe.exec(src)) !== null) {
      if (m.index > last) {
        segments.push(cleanNonFenced(src.slice(last, m.index), false));
      }
      segments.push(m[0]);
      last = fenceRe.lastIndex;
    }

    if (last < src.length) {
      segments.push(cleanNonFenced(src.slice(last), true));
    }
    return segments.join('').trim();
  }

  function normalizeTtsTagsForFishOrGemini(text) {
    if (!text) return '';
    let s = String(text);
    // Strip any legacy closing [/tag] tokens and map valid single-marker tags to lowercase [tag]
    s = s.replace(TTS_ALL_TAGS_RE, (full) => {
      if (full.startsWith('[/')) return '';
      const name = full.slice(1, -1).toLowerCase();
      return Object.prototype.hasOwnProperty.call(TTS_FLAT_TAG_MAP, name)
        ? TTS_FLAT_TAG_MAP[name]
        : '';
    });
    return cleanSpacingAfterTagRemoval(s);
  }

  function normalizeTtsTagsForGrokEventsOnly(text) {
    if (!text) return '';
    // Grok paired <...> markup is intentionally unsupported; keep only point sound events in [brackets]
    let s = String(text).replace(TTS_ALL_TAGS_RE, (full) => {
      if (full.startsWith('[/')) return '';
      const name = full.slice(1, -1).toLowerCase();
      return TTS_EVENT_TAG_SET.has(name) ? `[${name}]` : '';
    });
    return cleanSpacingAfterTagRemoval(s);
  }

  function isGrokTtsModel(ttsId) {
    const lower = String(ttsId || '').toLowerCase();
    return lower.includes('grok') || lower.startsWith('x-ai/');
  }

  function isGeminiTtsModel(ttsId) {
    return String(ttsId || '').toLowerCase().startsWith('google/');
  }

  /* ---- Markdown Cleanup & First-Paragraph Fast-Start Chunking ---- */
  function cleanTextForTts(raw, ttsId = state.ttsId) {
    if (!raw) return '';
    const strippedPatch = typeof extractDevPatchDisplayParts === 'function'
      ? extractDevPatchDisplayParts(String(raw), false).cleanComment
      : String(raw);
    let s = String(strippedPatch).replace(/\r\n/g, '\n');

    // Remove fenced code blocks completely
    s = s.replace(/```[\s\S]*?```/g, ' ');
    // Strip markdown images ![alt](url) completely so TTS does not read image URLs/alt
    s = s.replace(/!\[[^\]]*\]\((?:https?:\/\/|data:image\/)[^)\s]+(?:\s+"[^"]*")?\)/gi, ' ');
    // Convert markdown links [label](url) -> label
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+(?:\s+"[^"]*")?)\)/gi, '$1');
    // Strip raw URLs
    s = s.replace(/https?:\/\/\S+/g, ' ');
    // Unwrap inline code
    s = s.replace(/`([^`\n]+)`/g, '$1');
    // Strip raw HTML tags
    s = s.replace(/<[^>]+>/g, ' ');
    // Strip markdown heading/quote/list prefixes
    s = s.replace(/^[ \t]*(?:#{1,6}\s+|>\s?|[-*•]\s+)/gm, '');
    // Strip bold/italic/strikethrough markers
    s = s.replace(/(\*\*|__|~~)/g, '');
    s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');

    // Always normalize/strip stored speech tags based on the active TTS engine (even if checkbox is off)
    if (isFishTtsModel(ttsId) || isGeminiTtsModel(ttsId)) {
      s = normalizeTtsTagsForFishOrGemini(s);
    } else if (isGrokTtsModel(ttsId)) {
      s = normalizeTtsTagsForGrokEventsOnly(s);
    } else {
      // ElevenLabs and other engines: strip speech tags so they are never read aloud
      s = stripWhitelistedTtsTags(s, false);
    }

    // Normalize spaces while keeping paragraph breaks
    s = s.replace(/[ \t]+/g, ' ');
    s = s.replace(/\n{3,}/g, '\n\n');
    return s.trim();
  }

  function findSafeTagSplitPoint(text, cutIndex) {
    let safeCut = cutIndex;
    TTS_ANY_TOKEN_RE.lastIndex = 0;
    let m;

    while ((m = TTS_ANY_TOKEN_RE.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      // Never slice through the middle of a [tag] token
      if (start < safeCut && safeCut < end) {
        safeCut = start;
        break;
      }
      if (start >= safeCut) break;
    }

    return safeCut;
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

      // Guard standalone [tag] tokens from being sliced mid-token or left orphaned at end of chunk
      let safeCut = findSafeTagSplitPoint(rest, cut);
      if (safeCut <= 0) safeCut = Math.min(maxLen, rest.length);

      let head = rest.slice(0, safeCut).trim();
      let tail = rest.slice(safeCut).trim();

      const dangling = head.match(TTS_TRAILING_SINGLE_TAG_RE);
      if (dangling && dangling[0].length < head.length) {
        const movedTag = dangling[0].trim();
        head = head.slice(0, head.length - dangling[0].length).trim();
        tail = tail ? `${movedTag} ${tail}` : movedTag;
      }

      if (head) out.push(head);
      rest = tail;
    }
    if (rest) out.push(rest);
    return out;
  }

  function chunkTextForTts(cleanedText, ttsId = state.ttsId) {
    if (!cleanedText) return [];
    const isFish = isFishTtsModel(ttsId);
    const paragraphs = cleanedText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return [];

    // Fish Audio drifts in timbre on long segments (>25s), so keep chunks compact (300–400 chars).
    const FIRST_CHUNK_MAX = isFish ? 320 : 690;
    const FIRST_CHUNK_MIN = isFish ? 180 : 360;
    const MAX_CHUNK = isFish ? 400 : 950;
    const MIN_SPLIT_ROOM = isFish ? 80 : 120;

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
          if (room >= MIN_SPLIT_ROOM) {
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

    // For Fish Audio, strip leading style-shift tags at char 0 of a chunk so zero-shot speaker timbre locks cleanly
    if (isFish) {
      return chunks
        .map((c) => c.replace(TTS_LEADING_STYLE_TAGS_RE, '').trim())
        .filter(Boolean);
    }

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
      cacheKey: key,
      originalWav: wavBuf,
      isPatchableWav: Boolean(rec.isPatchableWav),
      needsDecodeForPitch: !Boolean(rec.isPatchableWav),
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
    if (canonical) canonical.cacheKey = key;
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

  function deleteTtsCache(key) {
    if (!key) return;
    ttsOriginalWavCache.delete(key);
    idbDeleteMany('ttsCache', [key]);
  }

  function getEffectiveTtsVoiceKey(ttsId) {
    if (!isFishTtsModel(ttsId)) {
      return resolveVoiceApiId(ttsId, state.voiceDraft.voice);
    }
    const d = state.voiceDraft || {};
    const sampleId = String(d.fishSampleId || '').trim();
    if (sampleId) {
      const sampleHash = d.fishSampleHash || sampleId;
      const trHash = computeSimpleHash(String(d.fishSampleTranscript || '').trim());
      return `fish-sample:${sampleHash}:${trHash}`;
    }
    const customId = sanitizeFishVoiceId(d.fishVoiceId);
    return customId ? `fish-id:${customId}` : 'fish-default';
  }

  async function loadFishSampleById(sampleId) {
    const id = String(sampleId || '').trim();
    if (!id) return null;
    if (state.fishSamplesById[id] && state.fishSamplesById[id].base64) {
      return state.fishSamplesById[id];
    }
    const rec = await idbGet('kv', `fishSample:${id}`);
    if (rec && rec.value && rec.value.base64) {
      state.fishSamplesById[id] = rec.value;
      return rec.value;
    }
    return null;
  }

  async function resolveActiveFishVoiceSpec(ttsId) {
    if (!isFishTtsModel(ttsId)) return null;
    const d = state.voiceDraft || {};
    const sampleId = String(d.fishSampleId || '').trim();
    if (sampleId) {
      const sample = await loadFishSampleById(sampleId);
      if (sample && sample.base64) {
        return {
          mode: 'sample',
          sampleId,
          sampleHash: sample.hash || d.fishSampleHash || computeSimpleHash(sample.base64),
          format: sample.format === 'wav' ? 'wav' : 'mp3',
          base64: sample.base64,
          transcript: String(d.fishSampleTranscript || '').trim()
        };
      }
    }
    const customId = sanitizeFishVoiceId(d.fishVoiceId);
    if (customId) {
      return { mode: 'id', voiceId: customId };
    }
    return { mode: 'default' };
  }

  async function fetchTtsChunkCanonicalWav(chunkText, ttsId, voiceApiId, signal, samplingParams = null, fishSpec = null) {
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
          model_id: 'eleven_flash_v2_5'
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

      const isFishModel = isFishTtsModel(ttsId);
      const attemptOrder = [];
      const primaryFmt = resolvePreferredTtsFormat(ttsId);
      attemptOrder.push(primaryFmt);
      const fallbackCandidates = isFishModel ? ['mp3', 'wav'] : ['mp3', 'pcm', 'wav', ''];
      fallbackCandidates.forEach((cand) => {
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
          input: chunkText
        };
        if (isFishModel) {
          if (fishSpec && fishSpec.mode === 'sample' && fishSpec.base64) {
            const refItem = {
              type: 'input_audio',
              input_audio: {
                data: fishSpec.base64,
                format: fishSpec.format === 'wav' ? 'wav' : 'mp3'
              }
            };
            if (fishSpec.transcript) {
              refItem.text = fishSpec.transcript.slice(0, 10000);
            }
            payload.input_references = [refItem];
          } else if (fishSpec && fishSpec.mode === 'id' && fishSpec.voiceId) {
            payload.voice = fishSpec.voiceId;
          }
        } else {
          payload.voice = voiceApiId;
          payload.speed = 1.0;
        }
        if (chosenFmt) {
          payload.response_format = chosenFmt;
        }
        if (activeSampling) {
          if (typeof activeSampling.temperature === 'number' && !droppedSamplingFields.has('temperature')) {
            payload.temperature = activeSampling.temperature;
          }
          if (typeof activeSampling.topP === 'number' && !droppedSamplingFields.has('top_p')) {
            payload.top_p = activeSampling.topP;
          }
          if (typeof activeSampling.topK === 'number' && !droppedSamplingFields.has('top_k')) {
            payload.top_k = activeSampling.topK;
          }
        }

        resp = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal
        });

        captureRateLimitHeaders(resp.headers, ttsId);

        if (resp.ok) {
          if (aIdx > 0 && (!isFishModel || chosenFmt === 'mp3' || chosenFmt === 'wav')) {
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
          if (typeof activeSampling.topK === 'number' && (lowerErr.includes('top_k') || lowerErr.includes('topk'))) {
            if (!droppedSamplingFields.has('top_k')) { droppedSamplingFields.add('top_k'); droppedAny = true; }
          }
          if (typeof activeSampling.topP === 'number' && (lowerErr.includes('top_p') || lowerErr.includes('topp'))) {
            if (!droppedSamplingFields.has('top_p')) { droppedSamplingFields.add('top_p'); droppedAny = true; }
          }
          if (typeof activeSampling.temperature === 'number' && lowerErr.includes('temperature')) {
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

        const mentionsNonFormatIssue =
          lowerErr.includes('voice') ||
          lowerErr.includes('reference') ||
          lowerErr.includes('speaker') ||
          lowerErr.includes('model') ||
          lowerErr.includes('credit') ||
          lowerErr.includes('quota') ||
          lowerErr.includes('rate limit');

        const isFormatRejection =
          !mentionsNonFormatIssue &&
          (resp.status === 400 || resp.status === 415 || resp.status === 422) &&
          (
            lowerErr.includes('response_format') ||
            lowerErr.includes('audio format') ||
            lowerErr.includes('output_format') ||
            lowerErr.includes('unsupported format') ||
            lowerErr.includes('invalid format') ||
            lowerErr.includes('codec') ||
            lowerErr.includes('mime') ||
            /\b(?:wav|pcm|mp3|opus|aac|flac)\b/.test(lowerErr)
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
    if (contentType.includes('application/json') || contentType.startsWith('text/')) {
      const detail = await parseResponseErrorText(resp);
      throw new Error(`TTS вернул ошибку вместо аудио: ${detail || contentType}`);
    }

    const rawBuf = await resp.arrayBuffer();
    if (!rawBuf || rawBuf.byteLength < 256) {
      throw new Error('TTS вернул пустое аудио (проверь Voice ID)');
    }

    const containerKind = detectAudioContainerKind(rawBuf);
    if (containerKind === 'text_error') {
      let errText = '';
      try {
        const txt = new TextDecoder('utf-8').decode(rawBuf.slice(0, 1024));
        try {
          const j = JSON.parse(txt);
          errText = (j && j.error && j.error.message) || (j && j.message) || txt;
        } catch (_) {
          errText = txt;
        }
      } catch (_) {}
      throw new Error(`TTS ошибка: ${String(errText || 'некорректный ответ сервера').slice(0, 220)}`);
    }

    const needPitchWav = Math.abs((Number(state.voiceDraft.pitch) || 1.0) - 1.0) >= 0.001;
    const canonical = await normalizeToCanonicalWav(rawBuf, contentType, fallbackPcmRate, needPitchWav);

    if (canonical.isPatchableWav) {
      const durSec = getCanonicalWavDurationSec(canonical);
      if (durSec !== null && durSec < 0.08 && chunkText.trim().length > 2) {
        throw new Error('TTS вернул пустое аудио (0 сек) — проверь Voice ID');
      }
    }

    canonical.cacheKey = cacheKey;
    putTtsCache(cacheKey, canonical);

    let estCost = 0;
    if (ttsModelMeta) {
      if (typeof ttsModelMeta.usdPer1MUtf8Bytes === 'number') {
        const utf8Bytes = getUtf8ByteLength(chunkText);
        estCost = (utf8Bytes / 1000000) * ttsModelMeta.usdPer1MUtf8Bytes;
      } else if (ttsModelMeta.usdPer1MChars) {
        estCost = (chunkText.length / 1000000) * ttsModelMeta.usdPer1MChars;
      }
    }
    recordUsageEntry({
      type: 'tts',
      modelId: ttsId,
      modelLabel: ttsModelMeta ? ttsModelMeta.name : ttsId,
      chars: chunkText.length,
      cost: estCost,
      isFree: Boolean(ttsModelMeta && ttsModelMeta.isFree)
    });
    scheduleBalanceRefreshAfterRequest();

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
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    const chunk = state.ttsCurrentChunk;
    const desiredPitch = Math.max(0.75, Math.min(1.25, Number(state.voiceDraft.pitch) || 1.0));
    const needsPitchPatch = Math.abs(desiredPitch - 1.0) >= 0.001;

    if (!chunk.isPatchableWav && !chunk.needsDecodeForPitch) return;
    if (state.ttsPaused && !forcePlay) {
      state.ttsPitchChangedWhilePaused = true;
      return;
    }

    const sessionId = state.ttsSessionId;
    if (!chunk.isPatchableWav && needsPitchPatch) {
      ensureCanonicalPatchableWav(chunk).then(() => {
        if (state.ttsSessionId !== sessionId || state.ttsCurrentChunk !== chunk) return;
        if (chunk.isPatchableWav) {
          repatchPlayingChunkWithCurrentPitch(forcePlay);
        }
      });
      return;
    }

    const rawTime = Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime > 0
      ? ttsAudio.currentTime
      : (state.ttsPausedTime || 0);
    const rawDur = Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0
      ? ttsAudio.duration
      : (state.ttsPausedDuration || 0);
    const progress = rawDur > 0 ? Math.max(0, Math.min(0.98, rawTime / rawDur)) : 0;

    const { blob, appliedPitch, playbackRate } = buildPatchedPlaybackSource(
      chunk,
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

    const currentVoiceApiId = getEffectiveTtsVoiceKey(state.ttsId);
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
    const canPitchRepatch = state.ttsCurrentChunk.isPatchableWav || state.ttsCurrentChunk.needsDecodeForPitch;

    if (canPitchRepatch && (state.ttsPitchChangedWhilePaused || pitchDiff > 0.006)) {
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

      // Reset prior SILENT_WAV_URL / previous chunk state cleanly before attaching handlers (iOS WebKit fix)
      ttsAudio.onloadedmetadata = null;
      ttsAudio.onended = null;
      ttsAudio.onerror = null;
      try { ttsAudio.pause(); } catch (_) {}

      ttsAudio.src = blobUrl;
      try { ttsAudio.load(); } catch (_) {}
      setPreservesPitch(ttsAudio, true);
      try { ttsAudio.playbackRate = playbackRate; } catch (_) {}

      let playStartedAt = 0;

      ttsAudio.onloadedmetadata = applyStartOffsetIfReady;
      ttsAudio.onended = () => {
        const elapsedMs = playStartedAt ? (Date.now() - playStartedAt) : 0;
        const dur = ttsAudio.duration;
        const cur = ttsAudio.currentTime;
        const looksBrokenInstantEnd =
          !startPaused &&
          safeStartFrac < 0.85 &&
          elapsedMs < 180 &&
          (!Number.isFinite(dur) || dur < 0.12 || cur < 0.05);
        if (looksBrokenInstantEnd) {
          finish(null, 'instant_ended');
          return;
        }
        finish(null, 'ended');
      };
      ttsAudio.onerror = () => finish(new Error('Ошибка воспроизведения аудио'));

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

      playStartedAt = Date.now();
      const playPromise = ttsAudio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            playStartedAt = Date.now();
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
    const chunks = chunkTextForTts(cleaned, state.ttsId);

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
    const voiceApiId = getEffectiveTtsVoiceKey(ttsId);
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
      const fishSpec = isFishTtsModel(ttsId) ? await resolveActiveFishVoiceSpec(ttsId) : null;
      if (state.ttsSessionId !== sessionId) return;
      if (isFishTtsModel(ttsId) && state.voiceDraft.fishSampleId && (!fishSpec || fishSpec.mode !== 'sample')) {
        showToast('Сэмпл не найден в памяти — используется ID / дефолт');
      }

      // Hold at most 1 lookahead chunk (i + 1) buffered ahead of currently playing chunk i.
      // Once chunk (i + 1) is ready in memory/cache, no further chunk (i + 2) is requested
      // until chunk (i + 1) actually starts playing.
      const chunkBuffer = new Array(chunks.length).fill(null);

      const ensureChunkRequested = (idx) => {
        if (idx < 0 || idx >= chunks.length) return null;
        if (state.ttsSessionId !== sessionId) return null;
        if (!chunkBuffer[idx]) {
          const p = fetchTtsChunkCanonicalWav(chunks[idx], ttsId, voiceApiId, controller.signal, samplingParams, fishSpec)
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

        if (Math.abs((Number(state.voiceDraft.pitch) || 1.0) - 1.0) >= 0.001 && !canonical.isPatchableWav && canonical.needsDecodeForPitch) {
          await ensureCanonicalPatchableWav(canonical);
          if (state.ttsSessionId !== sessionId) return;
        }

        state.ttsActiveChunkIndex = i;
        state.ttsLastChunkFrac = startFrac;
        updateScrubBarUI();

        // Trigger download ONLY for the single immediate next chunk (i + 1) once chunk i starts playing
        let playResult;
        try {
          playResult = await playCanonicalChunkOnSingleAudio(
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
        } catch (playErr) {
          if (state.ttsSessionId !== sessionId) return;
          if (!canonical._decodedRetryDone && !canonical.isPatchableWav && canonical.originalWav) {
            canonical._decodedRetryDone = true;
            await ensureCanonicalPatchableWav(canonical);
            if (state.ttsSessionId !== sessionId) return;
            const decodedDur = getCanonicalWavDurationSec(canonical);
            if (canonical.isPatchableWav && decodedDur && decodedDur >= 0.12) {
              state.ttsChunkActualSec[i] = decodedDur;
              updateScrubBarUI();
              continue;
            }
          }
          if (canonical.cacheKey) deleteTtsCache(canonical.cacheKey);
          throw playErr;
        }

        if (state.ttsSessionId !== sessionId) return;

        if (playResult === 'instant_ended') {
          if (!canonical._decodedRetryDone && !canonical.isPatchableWav && canonical.originalWav) {
            canonical._decodedRetryDone = true;
            await ensureCanonicalPatchableWav(canonical);
            if (state.ttsSessionId !== sessionId) return;
            const decodedDur = getCanonicalWavDurationSec(canonical);
            if (canonical.isPatchableWav && decodedDur && decodedDur >= 0.12) {
              state.ttsChunkActualSec[i] = decodedDur;
              updateScrubBarUI();
              continue;
            }
          }
          if (canonical.cacheKey) deleteTtsCache(canonical.cacheKey);
          throw new Error('Озвучка вернула пустое или битое аудио — проверь Voice ID и попробуй снова');
        }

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

  /* =========================================================================
     MARKDOWN RENDERER & CODE BLOCK COPY DELEGATION
     ========================================================================= */
  function isSafeRenderImageUrl(url) {
    const u = String(url || '').trim();
    return /^https?:\/\//i.test(u) || /^data:image\/(?:png|jpe?g|webp|gif|svg\+xml|avif);base64,[A-Za-z0-9+/=]+$/i.test(u);
  }

  function buildRenderedImageHtml(src, alt) {
    const cleanAlt = String(alt || 'Изображение').trim();
    return (
      `<span class="md-img-wrap">` +
        `<img class="md-img" src="${src}" alt="${cleanAlt}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-lightbox-src="${src}" data-lightbox-title="${cleanAlt}" data-fallback-url="${src}">` +
      `</span>`
    );
  }

  function applyBasicEmphasis(str) {
    let out = str;
    out = out.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(>])__([^_]+?)__(?=[\s)<.,!?:;]|$)/g, '$1<strong>$2</strong>');
    out = out.replace(/(^|[\s(>])\*([^*\n]+?)\*(?=[\s)<.,!?:;]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+?)~~/g, '<del>$1</del>');
    return out;
  }

  function trimTrailingUrlPunctuation(rawUrl) {
    let url = rawUrl;
    let trailing = '';
    while (url.length > 0) {
      const last = url[url.length - 1];
      if (/[.,;:!?»”'"]/.test(last)) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
      if (last === ')') {
        const opens = (url.match(/\(/g) || []).length;
        const closes = (url.match(/\)/g) || []).length;
        if (closes > opens) {
          trailing = last + trailing;
          url = url.slice(0, -1);
          continue;
        }
      }
      if (last === ']') {
        const opens = (url.match(/\[/g) || []).length;
        const closes = (url.match(/\]/g) || []).length;
        if (closes > opens) {
          trailing = last + trailing;
          url = url.slice(0, -1);
          continue;
        }
      }
      break;
    }
    return { url, trailing };
  }

  function formatInlineMarkdown(raw, hideIncompleteTagTail = false) {
    const codeTokens = [];
    const mediaTokens = [];
    const pushMedia = (html) => {
      const idx = mediaTokens.length;
      mediaTokens.push(html);
      return `@@MDMEDIA_${idx}@@`;
    };

    let s = escapeHtml(raw);

    // 1. Protect inline code spans first
    s = s.replace(/`([^`\n]+)`/g, (_, inner) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${inner}</code>`);
      return `@@INLINECODE_${idx}@@`;
    });

    // 2. Always hide whitelisted TTS tags on screen (outside inline code)
    s = stripWhitelistedTtsTags(s, hideIncompleteTagTail);

    // 3. Linked Markdown Images: [![alt](imgUrl)](linkUrl)
    s = s.replace(
      /\[!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (full, alt, imgUrl, linkUrl) => {
        if (!isSafeRenderImageUrl(imgUrl)) return full;
        return pushMedia(
          `<a class="md-link" href="${linkUrl}" target="_blank" rel="noopener noreferrer">${buildRenderedImageHtml(imgUrl, alt)}</a>`
        );
      }
    );

    // 4. Markdown Images: ![alt](url) or ![alt](data:image/...;base64,...)
    s = s.replace(
      /!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (full, alt, imgUrl) => {
        if (!isSafeRenderImageUrl(imgUrl)) return full;
        return pushMedia(buildRenderedImageHtml(imgUrl, alt));
      }
    );

    // 5. Markdown Links: [label](https://...) (supports balanced parens in URLs & optional title)
    s = s.replace(
      /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (_, label, url) => {
        const styledLabel = applyBasicEmphasis(label);
        return pushMedia(
          `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${styledLabel}</a>`
        );
      }
    );

    // 6. Autolinks: <https://...> (escaped to &lt;https://...&gt;)
    s = s.replace(/&lt;(https?:\/\/[^\s<>]+)&gt;/gi, (_, url) => {
      return pushMedia(
        `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
      );
    });

    // 7. Bare http/https URLs outside existing protected tokens
    s = s.replace(/(^|[\s(>«“])(https?:\/\/[^\s<>]+)/gi, (full, prefix, rawUrl) => {
      const { url, trailing } = trimTrailingUrlPunctuation(rawUrl);
      if (!url) return full;
      return (
        prefix +
        pushMedia(`<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`) +
        trailing
      );
    });

    // 8. Bare www.example.com links
    s = s.replace(/(^|[\s(>«“])(www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>]*)?)/gi, (full, prefix, rawHost) => {
      const { url, trailing } = trimTrailingUrlPunctuation(rawHost);
      if (!url) return full;
      return (
        prefix +
        pushMedia(`<a class="md-link" href="https://${url}" target="_blank" rel="noopener noreferrer">${url}</a>`) +
        trailing
      );
    });

    // 9. Bold / Italic / Strikethrough (all URLs & image srcs are safely protected)
    s = applyBasicEmphasis(s);

    // 10. Restore protected links/images & inline code
    s = s.replace(/@@MDMEDIA_(\d+)@@/g, (_, idx) => mediaTokens[Number(idx)] || '');
    s = s.replace(/@@INLINECODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  }

  function renderTextSegmentToHtml(segment, isTrailingStream = false) {
    const lines = segment.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let paraLines = [];
    let listItems = [];

    const flushPara = () => {
      if (paraLines.length === 0) return;
      const rendered = paraLines
        .map((item) => formatInlineMarkdown(item.text, item.isLast).trim())
        .filter(Boolean);
      if (rendered.length > 0) {
        out.push(`<p>${rendered.join('<br>')}</p>`);
      }
      paraLines = [];
    };

    const flushList = () => {
      if (listItems.length === 0) return;
      const rendered = listItems
        .map((item) => formatInlineMarkdown(item.text, item.isLast).trim())
        .filter(Boolean);
      if (rendered.length > 0) {
        out.push(`<ul>${rendered.map((it) => `<li>${it}</li>`).join('')}</ul>`);
      }
      listItems = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const isLastLine = isTrailingStream && i === lines.length - 1;

      if (!trimmed) {
        flushPara();
        flushList();
        continue;
      }

      // Headings (# .. ######)
      const hMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
      if (hMatch) {
        flushPara();
        flushList();
        const hHtml = formatInlineMarkdown(hMatch[1], isLastLine).trim();
        if (hHtml) out.push(`<p><strong>${hHtml}</strong></p>`);
        continue;
      }

      // Unordered or ordered list items
      const ulMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        listItems.push({ text: ulMatch[1], isLast: isLastLine });
        continue;
      }

      // Blockquote
      const bqMatch = trimmed.match(/^>\s?(.*)$/);
      if (bqMatch) {
        flushPara();
        flushList();
        const bqHtml = formatInlineMarkdown(bqMatch[1], isLastLine).trim();
        if (bqHtml) out.push(`<p style="padding-left:10px;opacity:0.86;">${bqHtml}</p>`);
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        flushPara();
        flushList();
        continue;
      }

      flushList();
      paraLines.push({ text: line, isLast: isLastLine });
    }

    flushPara();
    flushList();
    return out.join('');
  }

  function buildCodeBlockHtml(lang, codeText) {
    const cleanLang = (lang || 'code').trim().slice(0, 24) || 'code';
    const trimmedCode = codeText.replace(/^\n/, '').replace(/\n$/, '');
    return (
      `<div class="code-block-wrap">` +
        `<div class="code-block-head">` +
          `<span>${escapeHtml(cleanLang)}</span>` +
          `<button class="code-copy-btn" type="button" data-code-copy>Копировать</button>` +
        `</div>` +
        `<pre><code>${escapeHtml(trimmedCode)}</code></pre>` +
      `</div>`
    );
  }

  function renderMarkdownToHtml(md, isStreaming = false) {
    if (!md) {
      return isStreaming ? '<p><span class="stream-cursor"></span></p>' : '';
    }

    const src = String(md).replace(/\r\n/g, '\n');
    const parts = [];
    const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;

    while ((match = fenceRe.exec(src)) !== null) {
      if (match.index > lastIdx) {
        const before = src.slice(lastIdx, match.index);
        if (before.trim()) parts.push(renderTextSegmentToHtml(before));
      }
      parts.push(buildCodeBlockHtml(match[1], match[2]));
      lastIdx = fenceRe.lastIndex;
    }

    const tail = src.slice(lastIdx);
    if (tail) {
      // Handle an unclosed fenced code block while streaming
      const openFence = tail.match(/^([\s\S]*?)```([^\n`]*)\n([\s\S]*)$/);
      if (openFence) {
        if (openFence[1].trim()) {
          parts.push(renderTextSegmentToHtml(openFence[1]));
        }
        parts.push(buildCodeBlockHtml(openFence[2], openFence[3]));
      } else if (tail.trim()) {
        parts.push(renderTextSegmentToHtml(tail, isStreaming));
      }
    }

    let html = parts.join('');
    if (!html && !isStreaming) {
      const fallbackText = stripWhitelistedTtsTags(src, false);
      html = `<p>${escapeHtml(fallbackText)}</p>`;
    } else if (!html && isStreaming) {
      html = '<p></p>';
    }

    if (isStreaming) {
      const cursor = '<span class="stream-cursor"></span>';
      if (html.endsWith('</p>')) {
        html = html.slice(0, -4) + cursor + '</p>';
      } else if (html.endsWith('</li></ul>')) {
        html = html.slice(0, -10) + cursor + '</li></ul>';
      } else {
        html += cursor;
      }
    }

    return html;
  }

  // Event delegation for Copy buttons & fullscreen image Lightbox inside chatFeed
  chatFeed.addEventListener('click', (e) => {
    const lbTarget = e.target && e.target.closest ? e.target.closest('[data-lightbox-src]') : null;
    if (lbTarget && state.micState === 'idle') {
      // If wrapped inside an <a> link, let normal link navigation happen unless direct image
      if (!lbTarget.closest('a.md-link')) {
        e.stopPropagation();
        openImageLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxTitle || lbTarget.getAttribute('alt') || '');
        return;
      }
    }

    const btn = e.target && e.target.closest ? e.target.closest('[data-code-copy]') : null;
    if (!btn || state.micState !== 'idle') return;
    e.stopPropagation();
    const wrap = btn.closest('.code-block-wrap');
    const codeEl = wrap ? wrap.querySelector('pre code') : null;
    if (!codeEl) return;
    copyToClipboard(codeEl.textContent || '');
    btn.textContent = 'Скопировано';
    setTimeout(() => {
      if (btn.isConnected) btn.textContent = 'Копировать';
    }, 1100);
  });

  // Graceful fallback if a remote AI markdown image fails to load (hotlink block / 404)
  chatFeed.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.matches('img.md-img, img.ai-img-el')) return;
    const url = img.dataset.fallbackUrl || img.getAttribute('src') || '';
    if (!/^https?:\/\//i.test(url)) return;
    const alt = img.getAttribute('alt') || 'Открыть изображение';
    const link = document.createElement('a');
    link.className = 'md-img-fallback';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `${alt} ↗`;
    const parentWrap = img.closest('.md-img-wrap');
    if (parentWrap) parentWrap.replaceWith(link);
    else img.replaceWith(link);
  }, true);

  function cancelActiveStreamHandle() {
    if (state.streamRafId) {
      cancelAnimationFrame(state.streamRafId);
      state.streamRafId = null;
    }
    if (state.abortController) {
      const ctrl = state.abortController;
      state.abortController = null;
      try { ctrl.abort(); } catch (_) {}
    }
  }

  function abortGeneration(notify = true, removeIfEmpty = true) {
    if (!state.generatingMsgId) return false;
    const msgId = state.generatingMsgId;
    const targetChatId = state.generatingChatId || state.activeChatId;
    state.generatingMsgId = null;
    state.generatingChatId = null;
    cancelActiveStreamHandle();

    const chat = state.chats.find((c) => c.id === targetChatId) || getActiveChat();
    if (chat) {
      const idx = chat.messages.findIndex((m) => m.id === msgId);
      if (idx !== -1) {
        const msg = chat.messages[idx];
        const hasContent = Boolean(msg.plainText && msg.plainText.trim().length > 0);
        msg.liveThinking = null;
        msg.streaming = false;
        if (hasContent) {
          msg.html = renderMarkdownToHtml(msg.plainText, false);
        } else if (removeIfEmpty) {
          chat.messages.splice(idx, 1);
        }
        persistChat(chat);
      }
    }
    syncSendButton();
    renderFeed();
    if (notify) showToast('Генерация прервана');
    return true;
  }

  function patchStreamingMessageDOM(msg) {
    if (!msg) return;
    const block = chatFeed.querySelector(`.msg-block[data-msg-id="${msg.id}"]`);
    if (!block) return;

    const isNearBottom = (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 110;
    const footer = block.querySelector('.msg-footer');

    if (msg.liveThinking) {
      let liveRow = block.querySelector('.live-thinking-row');
      if (!liveRow) {
        const oldAi = block.querySelector('.ai-content');
        if (oldAi) oldAi.remove();
        liveRow = document.createElement('div');
        liveRow.className = 'live-thinking-row';
        liveRow.innerHTML = `
          <div class="gemini-dot-spinner" aria-hidden="true">
            <span></span><span></span><span></span>
          </div>
          <span class="live-thinking-text"></span>
        `;
        block.insertBefore(liveRow, footer || null);
      }
      const txtEl = liveRow.querySelector('.live-thinking-text');
      if (txtEl) txtEl.textContent = msg.liveThinking;
    } else {
      const liveRow = block.querySelector('.live-thinking-row');
      if (liveRow) liveRow.remove();

      let aiContent = block.querySelector('.ai-content');
      if (!aiContent) {
        aiContent = document.createElement('div');
        aiContent.className = `msg-body ai-content${msg.collapsed ? ' clamped' : ''}`;
        block.insertBefore(aiContent, footer || null);
      }
      if (msg.isError && msg.html) {
        aiContent.innerHTML = msg.html;
      } else {
        const dpView = extractDevPatchDisplayParts(msg.plainText || '', Boolean(msg.streaming));
        const visibleMd = dpView.hasAnyMarker ? dpView.cleanComment : (msg.plainText || '');
        aiContent.innerHTML = renderMarkdownToHtml(visibleMd, Boolean(msg.streaming) && !dpView.isStreamingPatch);
        let streamPill = block.querySelector('.dev-patch-streaming-pill');
        if (dpView.isStreamingPatch && msg.streaming) {
          if (!streamPill) {
            streamPill = document.createElement('div');
            streamPill.className = 'dev-patch-streaming-pill';
            block.insertBefore(streamPill, footer || null);
          }
          const bCount = dpView.blockCount + 1;
          streamPill.textContent = `Receiving patch block #${bCount}…`;
        } else if (streamPill) {
          streamPill.remove();
        }
      }

      if (Array.isArray(msg.images) && msg.images.length > 0) {
        let imgGrid = block.querySelector('.ai-images-grid');
        if (!imgGrid) {
          imgGrid = document.createElement('div');
          imgGrid.className = 'ai-images-grid';
          block.insertBefore(imgGrid, footer || null);
        }
        if (imgGrid.childElementCount !== msg.images.length) {
          imgGrid.innerHTML = '';
          msg.images.forEach((im) => {
            if (!im || !im.url || !isSafeRenderImageUrl(im.url)) return;
            const imgEl = document.createElement('img');
            imgEl.className = 'ai-img-el';
            imgEl.src = im.url;
            imgEl.alt = im.alt || 'Изображение';
            imgEl.loading = 'lazy';
            imgEl.decoding = 'async';
            imgEl.referrerPolicy = 'no-referrer';
            imgEl.dataset.lightboxSrc = im.url;
            imgEl.dataset.lightboxTitle = im.alt || 'Изображение';
            imgEl.dataset.fallbackUrl = im.url;
            imgGrid.appendChild(imgEl);
          });
        }
      }
    }

    if (isNearBottom) {
      chatFeed.scrollTop = chatFeed.scrollHeight;
    }
    updateScrollBottomBtn();
  }

  function scheduleStreamDOMUpdate(msg) {
    if (state.streamRafId) return;
    state.streamRafId = requestAnimationFrame(() => {
      state.streamRafId = null;
      if (state.generatingMsgId === msg.id) {
        patchStreamingMessageDOM(msg);
      }
    });
  }

  function renderFeed(scrollToBottom = false) {
    const chat = getActiveChat();
    chatFeed.innerHTML = '';

    if (!chat || chat.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'chat-empty';
      empty.innerHTML = `
        <div class="chat-empty-title">Новый диалог</div>
        <div style="font-size:14px;">Напишите сообщение или запишите голос</div>
      `;
      chatFeed.appendChild(empty);
      updateScrollBottomBtn();
      return;
    }

    chat.messages.forEach((msg) => {
      const block = document.createElement('article');
      block.className = 'msg-block';
      block.dataset.msgId = msg.id;

      if (msg.role === 'user') {
        const isEditingThis = state.editingMsgId === msg.id;
        const card = document.createElement('div');
        card.className = `msg-user-card${!isEditingThis && msg.collapsed ? ' collapsed' : ''}`;

        if (isEditingThis) {
          card.style.width = '100%';
          card.style.maxWidth = '100%';

          const editTa = document.createElement('textarea');
          editTa.value = state.editingMsgDraft;
          editTa.rows = 2;
          editTa.setAttribute('aria-label', 'Редактировать сообщение');
          editTa.style.cssText = [
            'width:100%',
            'min-height:64px',
            'max-height:220px',
            'padding:9px 11px',
            'border-radius:12px',
            'background-color:var(--menu-dark)',
            'color:var(--text-input)',
            'caret-color:var(--text-input)',
            'font-family:var(--font-sans)',
            'font-size:16px',
            'line-height:1.45',
            'resize:none',
            'overflow-y:auto',
            '-webkit-overflow-scrolling:touch',
            'display:block'
          ].join(';');

          const autoGrowEditTa = () => {
            editTa.style.height = 'auto';
            editTa.style.height = `${Math.max(64, Math.min(editTa.scrollHeight, 220))}px`;
          };

          editTa.addEventListener('input', () => {
            state.editingMsgDraft = editTa.value;
            autoGrowEditTa();
          });

          editTa.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelInlineUserEdit();
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submitInlineUserEdit(msg.id);
            }
          });

          const btnBar = document.createElement('div');
          btnBar.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:9px;';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.textContent = 'Отмена';
          cancelBtn.style.cssText = [
            'height:34px',
            'padding:0 13px',
            'border-radius:9999px',
            'background-color:var(--surface-composer)',
            'color:var(--menu-text)',
            'font-size:13px',
            'font-weight:500'
          ].join(';');
          cancelBtn.addEventListener('click', () => cancelInlineUserEdit());

          const submitBtn = document.createElement('button');
          submitBtn.type = 'button';
          submitBtn.textContent = 'Отправить';
          submitBtn.style.cssText = [
            'height:34px',
            'padding:0 14px',
            'border-radius:9999px',
            'background-color:var(--save-bg)',
            'color:var(--save-fg)',
            'font-size:13px',
            'font-weight:500'
          ].join(';');
          submitBtn.addEventListener('click', () => submitInlineUserEdit(msg.id));

          btnBar.appendChild(cancelBtn);
          btnBar.appendChild(submitBtn);
          card.appendChild(editTa);
          card.appendChild(btnBar);

          requestAnimationFrame(() => {
            if (!editTa.isConnected) return;
            autoGrowEditTa();
            editTa.focus();
            try { editTa.setSelectionRange(editTa.value.length, editTa.value.length); } catch (_) {}
            try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {}
          });
        } else {
          const hasAtts = Array.isArray(msg.attachments) && msg.attachments.length > 0;
          const hasText = Boolean(msg.text && msg.text.trim());

          if (hasAtts) {
            const attRow = document.createElement('div');
            attRow.className = `msg-attachments-row${!hasText ? ' only-attachments' : ''}`;
            msg.attachments.forEach((att) => {
              if (!att) return;
              if (att.kind === 'image' && att.dataUrl) {
                const img = document.createElement('img');
                img.className = 'msg-att-img';
                img.src = att.dataUrl;
                img.alt = att.name || 'Фото';
                img.loading = 'lazy';
                img.dataset.lightboxSrc = att.dataUrl;
                img.dataset.lightboxTitle = att.name || 'Фото';
                attRow.appendChild(img);
              } else {
                const chip = document.createElement('div');
                chip.className = 'msg-att-chip';
                chip.innerHTML = `<span class="attach-file-badge">${escapeHtml(getAttachmentBadgeLabel(att))}</span><span class="msg-att-chip-name">${escapeHtml(att.name || 'Файл')}</span>`;
                attRow.appendChild(chip);
              }
            });
            card.appendChild(attRow);
          }

          if (hasText) {
            const textEl = document.createElement('div');
            textEl.className = `msg-body${msg.collapsed ? ' clamped' : ''}`;
            textEl.textContent = msg.text;
            card.appendChild(textEl);
          }

          if (msg.collapsed) {
            card.addEventListener('click', () => {
              if (state.micState !== 'idle') return;
              msg.collapsed = false;
              persistChat(chat);
              renderFeed();
            });
          }
        }

        block.appendChild(card);
      } else {
        if (msg.liveThinking) {
          const liveRow = document.createElement('div');
          liveRow.className = 'live-thinking-row';
          liveRow.innerHTML = `
            <div class="gemini-dot-spinner" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <span class="live-thinking-text">${escapeHtml(msg.liveThinking)}</span>
          `;
          block.appendChild(liveRow);
        } else {
          const dpView = (!msg.isError && msg.plainText)
            ? extractDevPatchDisplayParts(msg.plainText, Boolean(msg.streaming))
            : { cleanComment: msg.plainText || '', rawPatches: '', blockCount: 0, hasAnyMarker: false, isStreamingPatch: false };
          const hasDevDisplay = Boolean(dpView.hasAnyMarker || msg.devPatch);

          const aiContent = document.createElement('div');
          aiContent.className = `msg-body ai-content${msg.collapsed ? ' clamped' : ''}`;
          if (msg.isError && msg.html) {
            aiContent.innerHTML = msg.html;
          } else if (msg.streaming) {
            const streamMd = dpView.hasAnyMarker ? dpView.cleanComment : (msg.plainText || '');
            aiContent.innerHTML = renderMarkdownToHtml(streamMd, !dpView.isStreamingPatch);
          } else if (hasDevDisplay) {
            aiContent.innerHTML = dpView.cleanComment
              ? renderMarkdownToHtml(dpView.cleanComment, false)
              : '';
          } else if (msg.plainText && (String(msg.id || '').startsWith('a-') || hasWhitelistedTtsTag(msg.plainText) || !msg.html)) {
            // Re-render real AI replies dynamically so images, links & TTS-tag toggle always render up-to-date
            aiContent.innerHTML = renderMarkdownToHtml(msg.plainText, false);
          } else if (msg.html) {
            aiContent.innerHTML = msg.html;
          } else {
            aiContent.innerHTML = renderMarkdownToHtml(msg.plainText || '', false);
          }
          if (msg.collapsed) {
            aiContent.style.cursor = 'pointer';
            aiContent.addEventListener('click', () => {
              if (state.micState !== 'idle') return;
              msg.collapsed = false;
              persistChat(chat);
              renderFeed();
            });
          }
          if (aiContent.innerHTML || msg.streaming) {
            block.appendChild(aiContent);
          }

          if (dpView.isStreamingPatch && msg.streaming) {
            const streamPill = document.createElement('div');
            streamPill.className = 'dev-patch-streaming-pill';
            streamPill.textContent = `Receiving patch block #${dpView.blockCount + 1}…`;
            block.appendChild(streamPill);
          }

          if (!msg.streaming && !msg.collapsed && dpView.rawPatches) {
            const spoiler = document.createElement('details');
            spoiler.className = 'dev-patch-spoiler';
            const sum = document.createElement('summary');
            const labelCount = dpView.blockCount > 0 ? ` (${dpView.blockCount})` : '';
            sum.innerHTML = `<span>Show patches${labelCount}</span><span style="font-size:11px;opacity:0.7;">▼</span>`;
            const body = document.createElement('div');
            body.className = 'dev-patch-spoiler-body';
            const pre = document.createElement('pre');
            const code = document.createElement('code');
            code.textContent = dpView.rawPatches;
            pre.appendChild(code);
            body.appendChild(pre);
            spoiler.appendChild(sum);
            spoiler.appendChild(body);
            block.appendChild(spoiler);
          }

          if (!msg.streaming && msg.devPatch) {
            const dp = msg.devPatch;
            const bar = document.createElement('div');
            bar.className = `dev-patch-bar ${dp.status === 'ok' ? 'is-ok' : 'is-err'}`;
            const statusSpan = document.createElement('span');
            statusSpan.className = 'dev-patch-status-text';

            const modifiedSlots = Array.isArray(dp.slots) && dp.slots.length > 0
              ? dp.slots
              : (dp.status === 'ok'
                ? [{
                    slot: inferDevSlotFromName(dp.fileName || ''),
                    fileName: dp.fileName || 'file.js',
                    applied: dp.applied || 0
                  }]
                : []);

            if (dp.status === 'ok') {
              if (modifiedSlots.length > 1) {
                const summary = modifiedSlots
                  .map((s) => `${s.fileName} (${s.applied})`)
                  .join(', ');
                statusSpan.textContent = `Patched: ${dp.applied}/${dp.total} · ${summary}`;
              } else {
                const only = modifiedSlots[0];
                statusSpan.textContent = `Patched: ${dp.applied}/${dp.total} blocks applied${only && only.fileName ? ` (${only.fileName})` : ''}`;
              }
            } else {
              statusSpan.textContent = dp.error || 'Patch failed (files unchanged)';
            }
            bar.appendChild(statusSpan);

            if (dp.status === 'ok' && modifiedSlots.length > 0) {
              const acts = document.createElement('div');
              acts.className = 'dev-patch-actions';
              modifiedSlots.forEach((item) => {
                const slotKey = item.slot === 'html' ? 'html' : 'js';
                const slotObj = state.devTools.files[slotKey];
                const dlName = (slotObj && slotObj.file && slotObj.file.name) || item.fileName || slotObj.targetPath;
                const targetPath = (slotObj && slotObj.targetPath) || (slotKey === 'html' ? 'index.html' : 'app.js');

                const dlBtn = document.createElement('button');
                dlBtn.type = 'button';
                dlBtn.className = 'dev-patch-dl-btn';
                dlBtn.textContent = `Download ${dlName}`;
                dlBtn.addEventListener('click', (e) => {
                  e.stopPropagation();
                  if (state.micState !== 'idle') return;
                  downloadDevSlotFile(slotKey);
                });
                acts.appendChild(dlBtn);

                const pushBtn = document.createElement('button');
                pushBtn.type = 'button';
                pushBtn.className = 'dev-patch-push-btn';
                pushBtn.dataset.devPushSlot = slotKey;
                pushBtn.dataset.devPushDefault = `Push ${targetPath}`;
                applyPushButtonAppearance(pushBtn, slotKey, `Push ${targetPath}`);
                pushBtn.addEventListener('click', (e) => {
                  e.stopPropagation();
                  if (state.micState !== 'idle') return;
                  requestPushSlotToGithub(slotKey);
                });
                acts.appendChild(pushBtn);
              });
              const pvBtn = document.createElement('button');
              pvBtn.type = 'button';
              pvBtn.className = 'dev-patch-preview-btn';
              pvBtn.textContent = '▶ Preview';
              pvBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (state.micState !== 'idle') return;
                openDevPreview();
              });
              acts.appendChild(pvBtn);

              bar.appendChild(acts);
            }

            block.appendChild(bar);
          }

          if (Array.isArray(msg.images) && msg.images.length > 0 && !msg.collapsed) {
            const imgGrid = document.createElement('div');
            imgGrid.className = 'ai-images-grid';
            msg.images.forEach((im) => {
              if (!im || !im.url || !isSafeRenderImageUrl(im.url)) return;
              const imgEl = document.createElement('img');
              imgEl.className = 'ai-img-el';
              imgEl.src = im.url;
              imgEl.alt = im.alt || 'Изображение';
              imgEl.loading = 'lazy';
              imgEl.decoding = 'async';
              imgEl.referrerPolicy = 'no-referrer';
              imgEl.dataset.lightboxSrc = im.url;
              imgEl.dataset.lightboxTitle = im.alt || 'Изображение';
              imgEl.dataset.fallbackUrl = im.url;
              imgGrid.appendChild(imgEl);
            });
            if (imgGrid.childElementCount > 0) {
              block.appendChild(imgGrid);
            }
          }

          if (Array.isArray(msg.citations) && msg.citations.length > 0 && !msg.collapsed) {
            const citRow = document.createElement('div');
            citRow.className = 'ai-citations-row';
            msg.citations.forEach((c) => {
              if (!c || !c.url || !/^https?:\/\//i.test(c.url)) return;
              const a = document.createElement('a');
              a.className = 'ai-citation-chip';
              a.href = c.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              let label = c.title || '';
              if (!label) {
                try { label = new URL(c.url).hostname.replace(/^www\./, ''); } catch (_) { label = c.url; }
              }
              a.innerHTML = `<span>${escapeHtml(label)}</span><span style="opacity:0.65;flex-shrink:0;">↗</span>`;
              citRow.appendChild(a);
            });
            if (citRow.childElementCount > 0) {
              block.appendChild(citRow);
            }
          }
        }
      }

      const footer = document.createElement('div');
      footer.className = 'msg-footer';

      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'msg-icon-btn';
      copyBtn.setAttribute('aria-label', 'Копировать');
      copyBtn.innerHTML = ICONS.copy;
      copyBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        let raw = msg.role === 'user' ? msg.text : (msg.plainText || '');
        if (msg.role === 'assistant') {
          const dpCopy = extractDevPatchDisplayParts(raw, false);
          if (dpCopy.hasAnyMarker && dpCopy.cleanComment) {
            raw = dpCopy.cleanComment;
          }
          raw = stripTtsTagsOutsideCode(raw, false);
        }
        copyToClipboard(raw);
        copyBtn.innerHTML = ICONS.check;
        copyBtn.classList.add('active');
        setTimeout(() => {
          copyBtn.innerHTML = ICONS.copy;
          copyBtn.classList.remove('active');
        }, 1100);
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'msg-icon-btn';
      delBtn.setAttribute('aria-label', 'Удалить');
      delBtn.innerHTML = ICONS.trash;
      delBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        if (state.openInfoMsgId === msg.id) closePopover();
        let aborted = false;
        if (state.generatingMsgId === msg.id) {
          state.generatingMsgId = null;
          state.generatingChatId = null;
          cancelActiveStreamHandle();
          syncSendButton();
          aborted = true;
        }
        if (state.ttsPlayingMsgId === msg.id) {
          stopActivePlayback();
          aborted = true;
        }
        chat.messages = chat.messages.filter((m) => m.id !== msg.id);
        persistChat(chat);
        renderFeed();
        if (aborted) showToast('Процесс прерван · сообщение удалено');
      });

      const ttsBtn = document.createElement('button');
      ttsBtn.className = 'msg-icon-btn';
      ttsBtn.dataset.ttsBtn = msg.id;
      applyTtsButtonState(ttsBtn, msg.id);
      ttsBtn.addEventListener('click', () => togglePlayback(msg.id));

      const infoBtn = document.createElement('button');
      infoBtn.className = 'msg-icon-btn';
      infoBtn.setAttribute('aria-label', 'Информация о сообщении');
      infoBtn.innerHTML = ICONS.moreDots;
      infoBtn.addEventListener('click', (e) => {
        if (state.micState !== 'idle') return;
        e.stopPropagation();
        openPopover('info', infoBtn, msg);
      });

      const foldBtn = document.createElement('button');
      foldBtn.className = `msg-icon-btn collapse-btn${msg.collapsed ? '' : ' is-expanded'}`;
      foldBtn.setAttribute('aria-label', msg.collapsed ? 'Развернуть' : 'Свернуть');
      foldBtn.innerHTML = ICONS.chevron;
      foldBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        msg.collapsed = !msg.collapsed;
        persistChat(chat);
        renderFeed();
      });

      if (msg.role === 'user') {
        const editBtn = document.createElement('button');
        editBtn.className = `msg-icon-btn${state.editingMsgId === msg.id ? ' active' : ''}`;
        editBtn.setAttribute('aria-label', 'Редактировать сообщение');
        editBtn.innerHTML = ICONS.editPencil;
        editBtn.addEventListener('click', () => {
          if (state.micState !== 'idle') return;
          if (state.editingMsgId === msg.id) {
            cancelInlineUserEdit();
          } else {
            startInlineUserEdit(msg.id);
          }
        });
        actions.appendChild(editBtn);
      }

      const retryBtn = document.createElement('button');
      retryBtn.className = 'msg-icon-btn';
      retryBtn.setAttribute('aria-label', 'Повторить запрос');
      retryBtn.innerHTML = ICONS.retry;
      retryBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        if (msg.role === 'user') {
          retryFromUserMessage(msg.id);
        } else {
          retryAssistantMessage(msg.id);
        }
      });
      actions.appendChild(retryBtn);

      actions.appendChild(copyBtn);
      actions.appendChild(delBtn);
      actions.appendChild(ttsBtn);
      actions.appendChild(infoBtn);
      actions.appendChild(foldBtn);
      footer.appendChild(actions);

      block.appendChild(footer);
      chatFeed.appendChild(block);
    });

    if (state.micState !== 'idle') {
      applyAppMicLock(state.micState);
    }

    if (scrollToBottom) {
      chatFeed.scrollTop = chatFeed.scrollHeight;
    }
    requestAnimationFrame(updateScrollBottomBtn);
  }

  /* =========================================================================
     4B. AUDIO (VOICE & MIC) PANEL LOGIC (+ GEMINI TEMPERATURE / TOP P / TOP K)
     ========================================================================= */
  let ttsTempSlider = null;
  let ttsTopPSlider = null;
  let ttsTopKSlider = null;
  let ttsTempVal = null;
  let ttsTopPVal = null;
  let ttsTopKVal = null;
  let ttsSamplingEntries = [];

  function findSliderBlockContainer(sliderEl, valEl, siblingSliderEl) {
    if (!sliderEl || !audioPanel) return null;
    let node = sliderEl.parentElement;
    while (node && node !== audioPanel) {
      const hasVal = !valEl || node.contains(valEl);
      const hasSibling = siblingSliderEl && node.contains(siblingSliderEl);
      if (hasVal && !hasSibling) return node;
      if (hasSibling) break;
      node = node.parentElement;
    }
    return null;
  }

  function updateClonedSliderLabel(clone, newLabel, newSliderId) {
    const lbl = clone.querySelector('label');
    if (lbl) {
      if (lbl.htmlFor === 'pitchSlider') lbl.htmlFor = newSliderId;
      let updated = false;
      lbl.childNodes.forEach((n) => {
        if (n.nodeType === 3 && n.textContent.trim()) {
          n.textContent = newLabel;
          updated = true;
        }
      });
      if (!updated) {
        const innerSpan = Array.from(lbl.querySelectorAll('span')).find(
          (sp) => sp.dataset.ttsSamplingVal !== '1' && sp.id !== newSliderId
        );
        if (innerSpan) {
          innerSpan.textContent = newLabel;
          updated = true;
        }
      }
      if (updated) return;
    }

    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT, null);
    let textNode;
    while ((textNode = walker.nextNode())) {
      const txt = (textNode.textContent || '').trim();
      if (!txt) continue;
      const p = textNode.parentElement;
      if (p && (p.dataset.ttsSamplingVal === '1' || p.id === 'pitchVal')) continue;
      if (/pitch|питч|тон/i.test(txt)) {
        textNode.textContent = newLabel;
        return;
      }
    }

    const fallbackEl = Array.from(clone.querySelectorAll('span, div, p')).find(
      (el) => el.children.length === 0 && el.dataset.ttsSamplingVal !== '1' && el.textContent.trim().length > 0
    );
    if (fallbackEl) {
      fallbackEl.textContent = newLabel;
    }
  }

  function attachSliderDoubleTapReset(rowEl, sliderEl, spec) {
    let lastTapAt = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let downX = 0;
    let downY = 0;
    let downAt = 0;
    let lastResetAt = 0;

    const triggerReset = (e) => {
      const now = Date.now();
      if (now - lastResetAt < 400) return;
      if (state.micState !== 'idle') return;
      const allowed = typeof spec.isEnabled === 'function'
        ? spec.isEnabled()
        : ttsModelSupportsSamplingParam(state.ttsId, spec.key);
      if (!allowed) return;

      lastResetAt = now;
      sliderEl._resetLockUntil = now + 180;
      const defVal = typeof spec.getDefault === 'function'
        ? spec.getDefault()
        : getTtsModelCaps(state.ttsId)[spec.key].default;
      spec.setVal(defVal);
      syncAudioPanelUI();
      if (typeof spec.onAfterReset === 'function') {
        spec.onAfterReset(defVal);
      }

      // Re-assert default after iOS Safari finishes synthetic range input/change on 2nd tap
      requestAnimationFrame(() => {
        spec.setVal(defVal);
        syncAudioPanelUI();
      });
      setTimeout(() => {
        spec.setVal(defVal);
        syncAudioPanelUI();
      }, 45);

      if (e && typeof e.preventDefault === 'function' && e.cancelable) {
        try { e.preventDefault(); } catch (_) {}
      }
      const suffix = spec.toastSuffix !== undefined ? spec.toastSuffix : ' (дефолт модели)';
      showToast(`${spec.label} → ${spec.format(defVal)}${suffix}`);
    };

    const handlePointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
      downAt = Date.now();
    };

    const handlePointerUp = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const now = Date.now();
      const moveFromDown = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (now - downAt > 320 || moveFromDown > 14) {
        lastTapAt = 0;
        return;
      }
      const dt = now - lastTapAt;
      const distPrev = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
      if (dt > 0 && dt <= 350 && distPrev <= 36) {
        lastTapAt = 0;
        triggerReset(e);
      } else {
        lastTapAt = now;
        lastTapX = e.clientX;
        lastTapY = e.clientY;
      }
    };

    const targets = rowEl && rowEl !== sliderEl ? [rowEl] : [sliderEl];
    targets.forEach((t) => {
      t.addEventListener('pointerdown', handlePointerDown);
      t.addEventListener('pointerup', handlePointerUp);
      t.addEventListener('dblclick', (e) => {
        triggerReset(e);
      });
    });
  }

  function ensureTtsSamplingSliders() {
    if (ttsTempSlider || !audioPanel || !pitchSlider) return;

    const specs = [
      {
        key: 'temperature',
        sliderId: 'ttsTempSlider',
        valId: 'ttsTempVal',
        label: 'Temperature',
        min: '0.00',
        max: '2.00',
        step: '0.05',
        getVal: () => clampTtsTemperature(state.voiceDraft.temperature, state.ttsId),
        setVal: (raw) => { state.voiceDraft.temperature = clampTtsTemperature(raw, state.ttsId); },
        format: (v) => clampTtsTemperature(v, state.ttsId).toFixed(2)
      },
      {
        key: 'topP',
        sliderId: 'ttsTopPSlider',
        valId: 'ttsTopPVal',
        label: 'Top P',
        min: '0.01',
        max: '1.00',
        step: '0.01',
        getVal: () => clampTtsTopP(state.voiceDraft.topP, state.ttsId),
        setVal: (raw) => { state.voiceDraft.topP = clampTtsTopP(raw, state.ttsId); },
        format: (v) => clampTtsTopP(v, state.ttsId).toFixed(2)
      },
      {
        key: 'topK',
        sliderId: 'ttsTopKSlider',
        valId: 'ttsTopKVal',
        label: 'Top K',
        min: '1',
        max: '100',
        step: '1',
        getVal: () => clampTtsTopK(state.voiceDraft.topK, state.ttsId),
        setVal: (raw) => { state.voiceDraft.topK = clampTtsTopK(raw, state.ttsId); },
        format: (v) => String(clampTtsTopK(v, state.ttsId))
      }
    ];

    const pitchBlock = findSliderBlockContainer(pitchSlider, pitchVal, speedSlider);
    const parentEl = pitchBlock ? pitchBlock.parentElement : null;
    const parentCS = parentEl ? window.getComputedStyle(parentEl) : null;
    const gtc = parentCS ? String(parentCS.gridTemplateColumns || '').trim() : '';
    const gridColCount = gtc && gtc !== 'none'
      ? (gtc.includes('repeat(2') ? 2 : gtc.split(/\s+/).length)
      : 1;
    const isTwoColGrid =
      Boolean(parentCS) &&
      (parentCS.display === 'grid' || parentCS.display === 'inline-grid') &&
      gridColCount === 2;
    const isFlexRowNoWrap =
      Boolean(parentCS) &&
      (parentCS.display === 'flex' || parentCS.display === 'inline-flex') &&
      parentCS.flexDirection.startsWith('row') &&
      parentCS.flexWrap === 'nowrap';

    const buildRowFromSpec = (spec) => {
      let rowEl;
      let sliderEl;
      let valEl;

      if (pitchBlock) {
        rowEl = pitchBlock.cloneNode(true);
        rowEl.classList.add('tts-sampling-row');
        rowEl.dataset.ttsSamplingRow = spec.key;

        valEl = rowEl.querySelector('#pitchVal');
        if (valEl) {
          valEl.id = spec.valId;
          valEl.dataset.ttsSamplingVal = '1';
          valEl.textContent = spec.format(spec.getVal());
        }

        sliderEl = rowEl.querySelector('#pitchSlider') || rowEl.querySelector('input[type="range"]');
        if (sliderEl) {
          sliderEl.id = spec.sliderId;
          sliderEl.min = spec.min;
          sliderEl.max = spec.max;
          sliderEl.step = spec.step;
          sliderEl.value = spec.format(spec.getVal());
          sliderEl.setAttribute('aria-label', spec.label);
        }

        updateClonedSliderLabel(rowEl, spec.label, spec.sliderId);
      } else {
        rowEl = document.createElement('div');
        rowEl.className = 'tts-sampling-row tts-sampling-fallback-row';
        rowEl.dataset.ttsSamplingRow = spec.key;

        const head = document.createElement('div');
        head.className = 'tts-sampling-fallback-head';
        const lbl = document.createElement('label');
        lbl.htmlFor = spec.sliderId;
        lbl.textContent = spec.label;
        valEl = document.createElement('span');
        valEl.id = spec.valId;
        valEl.className = 'tts-sampling-fallback-val';
        valEl.dataset.ttsSamplingVal = '1';
        valEl.textContent = spec.format(spec.getVal());
        head.appendChild(lbl);
        head.appendChild(valEl);

        sliderEl = document.createElement('input');
        sliderEl.type = 'range';
        sliderEl.id = spec.sliderId;
        if (pitchSlider.className) sliderEl.className = pitchSlider.className;
        sliderEl.min = spec.min;
        sliderEl.max = spec.max;
        sliderEl.step = spec.step;
        sliderEl.value = spec.format(spec.getVal());
        sliderEl.setAttribute('aria-label', spec.label);

        rowEl.appendChild(head);
        rowEl.appendChild(sliderEl);
      }

      if (sliderEl) {
        sliderEl.addEventListener('input', () => {
          if (sliderEl._resetLockUntil && Date.now() < sliderEl._resetLockUntil) {
            syncAudioPanelUI();
            return;
          }
          if (state.micState !== 'idle' || !ttsModelSupportsSamplingParam(state.ttsId, spec.key)) return;
          spec.setVal(parseFloat(sliderEl.value));
          syncAudioPanelUI();
        });
        attachSliderDoubleTapReset(rowEl, sliderEl, spec);
      }

      return { spec, rowEl, sliderEl, valEl };
    };

    const created = specs.map(buildRowFromSpec);
    ttsSamplingEntries = created;

    if (pitchBlock && isFlexRowNoWrap && parentEl) {
      const stack = document.createElement('div');
      stack.className = 'tts-sampling-stack';
      stack.id = 'ttsSamplingStack';
      created.forEach((entry, i) => {
        if (i === 2) entry.rowEl.classList.add('span-full');
        stack.appendChild(entry.rowEl);
      });
      parentEl.insertAdjacentElement('afterend', stack);
    } else if (pitchBlock) {
      let anchor = pitchBlock;
      created.forEach((entry, i) => {
        if (isTwoColGrid && i === 2) entry.rowEl.classList.add('span-full');
        anchor.insertAdjacentElement('afterend', entry.rowEl);
        anchor = entry.rowEl;
      });
    } else {
      let anchor = pitchSlider.parentElement || audioPanel;
      created.forEach((entry) => {
        if (anchor === audioPanel) {
          audioPanel.appendChild(entry.rowEl);
        } else {
          anchor.insertAdjacentElement('afterend', entry.rowEl);
          anchor = entry.rowEl;
        }
      });
    }

    ttsTempSlider = created[0].sliderEl;
    ttsTempVal = created[0].valEl;
    ttsTopPSlider = created[1].sliderEl;
    ttsTopPVal = created[1].valEl;
    ttsTopKSlider = created[2].sliderEl;
    ttsTopKVal = created[2].valEl;
  }

  function syncTtsSamplingSlidersDisabledState() {
    if (!ttsSamplingEntries || ttsSamplingEntries.length === 0) return;
    const caps = getTtsModelCaps(state.ttsId);
    const isLocked = state.micState !== 'idle';

    ttsSamplingEntries.forEach(({ spec, rowEl, sliderEl }) => {
      const paramCaps = caps[spec.key] || { supported: false, min: spec.min, max: spec.max, step: spec.step };
      const supported = Boolean(paramCaps.supported);
      const disabled = !supported || isLocked;

      if (rowEl) {
        rowEl.classList.toggle('is-disabled', !supported);
      }
      if (sliderEl) {
        const minStr = paramCaps.decimals === 0 ? String(paramCaps.min) : Number(paramCaps.min).toFixed(paramCaps.decimals || 2);
        const maxStr = paramCaps.decimals === 0 ? String(paramCaps.max) : Number(paramCaps.max).toFixed(paramCaps.decimals || 2);
        const stepStr = paramCaps.decimals === 0 ? String(paramCaps.step) : Number(paramCaps.step).toFixed(paramCaps.decimals || 2);
        if (sliderEl.min !== minStr) sliderEl.min = minStr;
        if (sliderEl.max !== maxStr) sliderEl.max = maxStr;
        if (sliderEl.step !== stepStr) sliderEl.step = stepStr;
        sliderEl.disabled = disabled;
        if (disabled) sliderEl.setAttribute('aria-disabled', 'true');
        else sliderEl.removeAttribute('aria-disabled');
      }
    });
  }

  /* ---- Fish Audio Voice ID & Custom Clone Sample Controls ---- */
  const MAX_FISH_RAW_FILE_BYTES = 15 * 1024 * 1024;
  const MAX_FISH_DIRECT_BYTES = 640 * 1024; // 640 KB direct passthrough; heavier files resample to <=20s 16k mono WAV
  const MAX_FISH_FALLBACK_BYTES = 2 * 1024 * 1024;
  const MAX_FISH_CLONE_SECONDS = 20;

  let fishControlsRoot = null;
  let fishVoiceRowRef = null;
  let fishIdRowEl = null;
  let fishVoiceIdInput = null;
  let fishVoiceIdClearBtn = null;
  let fishLoadCustomBtn = null;
  let fishSamplePillEl = null;
  let fishSampleBadgeEl = null;
  let fishSampleNameEl = null;
  let fishSampleSubEl = null;
  let fishSampleReplaceBtn = null;
  let fishSampleClearBtn = null;
  let fishTranscriptRowEl = null;
  let fishTranscriptInput = null;
  let fishSampleSttBtn = null;
  let fishStatusHintEl = null;
  let fishSampleFileInput = null;

  function resampleAudioBufferToMono16kWav(audioBuffer) {
    return encodeAudioBufferToMonoWav(audioBuffer, 16000, MAX_FISH_CLONE_SECONDS);
  }

  async function processFishSampleFile(file) {
    if (!file) return;
    if (file.size > MAX_FISH_RAW_FILE_BYTES) {
      showToast('Файл больше 15 МБ — возьмите короткий клип 10–20 сек');
      return;
    }

    const name = file.name || `sample-${Date.now()}.mp3`;
    const mime = (file.type || '').toLowerCase();
    const isMp3 = mime === 'audio/mpeg' || mime === 'audio/mp3' || /\.mp3$/i.test(name);
    const isWav = mime === 'audio/wav' || mime === 'audio/wave' || mime === 'audio/x-wav' || /\.wav$/i.test(name);

    state.fishSampleLoading = true;
    syncFishControlsUI();

    try {
      const rawBuf = await file.arrayBuffer();
      if (!rawBuf || rawBuf.byteLength < 256) {
        showToast('Аудиофайл пустой или повреждён');
        return;
      }

      let finalBuf = null;
      let finalFormat = '';

      if (isMp3 && rawBuf.byteLength <= MAX_FISH_DIRECT_BYTES) {
        finalBuf = rawBuf;
        finalFormat = 'mp3';
      } else if (isWav && rawBuf.byteLength <= MAX_FISH_DIRECT_BYTES && parseWavHeaderMetadata(rawBuf)) {
        finalBuf = rawBuf;
        finalFormat = 'wav';
      } else {
        const decoded = await decodeAudioBufferDisposable(rawBuf);

        if (decoded) {
          finalBuf = resampleAudioBufferToMono16kWav(decoded);
          finalFormat = 'wav';
        } else if ((isMp3 || isWav) && rawBuf.byteLength <= MAX_FISH_FALLBACK_BYTES) {
          finalBuf = rawBuf;
          finalFormat = isMp3 ? 'mp3' : 'wav';
        } else {
          showToast('Не удалось декодировать аудио — используйте MP3 или WAV (10–20 сек)');
          return;
        }
      }

      if (!finalBuf || finalBuf.byteLength > MAX_FISH_FALLBACK_BYTES) {
        showToast('Сэмпл слишком тяжёлый — обрежьте до 10–20 сек речи');
        return;
      }

      const base64 = arrayBufferToBase64(finalBuf);
      const hash = computeSimpleHash(base64);
      const sampleId = 'fs-' + Date.now() + '-' + Math.floor(Math.random() * 10000);
      const record = {
        id: sampleId,
        name,
        format: finalFormat,
        base64,
        size: finalBuf.byteLength,
        hash,
        updatedAt: Date.now()
      };

      state.fishSamplesById[sampleId] = record;
      await idbPut('kv', { key: `fishSample:${sampleId}`, value: record });

      state.voiceDraft.fishSampleId = sampleId;
      state.voiceDraft.fishSampleName = name;
      state.voiceDraft.fishSampleFormat = finalFormat;
      state.voiceDraft.fishSampleSize = finalBuf.byteLength;
      state.voiceDraft.fishSampleHash = hash;
      state.voiceDraft.fishSampleTranscript = '';

      syncAudioPanelUI();
      showToast(`Сэмпл: ${name} (${formatFileSizeShort(finalBuf.byteLength)})`);
    } catch (err) {
      showToast(err && err.message ? err.message : 'Ошибка загрузки аудиосэмпла');
    } finally {
      state.fishSampleLoading = false;
      syncFishControlsUI();
    }
  }

  async function transcribeCurrentFishSample() {
    if (state.micState !== 'idle' || state.fishSampleSttBusy || state.fishSampleLoading) return;
    const sampleId = String(state.voiceDraft.fishSampleId || '').trim();
    if (!sampleId) return;

    const endpoint = buildSttEndpoint();
    if (endpoint.error) {
      showToast(endpoint.error);
      return;
    }

    state.fishSampleSttBusy = true;
    syncFishControlsUI();

    try {
      const sample = await loadFishSampleById(sampleId);
      if (!sample || !sample.base64) {
        showToast('Сэмпл не найден в локальной памяти');
        return;
      }

      const bytes = base64ToUint8Array(sample.base64);
      const mimeType = sample.format === 'wav' ? 'audio/wav' : 'audio/mpeg';
      const ext = sample.format === 'wav' ? '.wav' : '.mp3';
      const blob = new Blob([bytes], { type: mimeType });

      const sttId = state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || STT_MODELS[0];
      const fd = new FormData();
      fd.append('file', blob, `fish_sample${ext}`);
      fd.append('model', sttId);

      const headers = {};
      if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
      if (endpoint.isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'OpenRouter PWA';
      }

      const resp = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: fd
      });

      captureRateLimitHeaders(resp.headers, sttId);

      if (!resp.ok) {
        const detail = await parseResponseErrorText(resp);
        throw new Error(`STT ошибка (${resp.status}): ${detail || 'сбой распознавания'}`);
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      let transcript = '';
      if (ct.includes('application/json')) {
        const json = await resp.json();
        transcript = String((json && (json.text || (json.data && json.data.text))) || '').trim();
      } else {
        transcript = String(await resp.text()).trim();
      }
      transcript = sanitizeTextForLlmHistory(transcript);

      const estSec = Math.max(5, Math.min(60, Math.round((sample.size || 160000) / 16000)));
      const estCost = sttMeta && sttMeta.usdPerMin ? (estSec / 60) * sttMeta.usdPerMin : 0;
      recordUsageEntry({
        type: 'stt',
        modelId: sttId,
        modelLabel: sttMeta ? sttMeta.name : sttId,
        seconds: estSec,
        cost: estCost,
        isFree: false
      });
      scheduleBalanceRefreshAfterRequest();

      if (!transcript) {
        showToast('Речь в сэмпле не распознана');
        return;
      }

      state.voiceDraft.fishSampleTranscript = transcript;
      syncFishControlsUI();
      showToast('Транскрипт сэмпла заполнен');
    } catch (err) {
      showToast(err && err.message ? err.message : 'Ошибка транскрибации сэмпла');
    } finally {
      state.fishSampleSttBusy = false;
      syncFishControlsUI();
    }
  }

  function clearDraftFishSample() {
    state.voiceDraft.fishSampleId = '';
    state.voiceDraft.fishSampleName = '';
    state.voiceDraft.fishSampleFormat = '';
    state.voiceDraft.fishSampleSize = 0;
    state.voiceDraft.fishSampleHash = '';
    state.voiceDraft.fishSampleTranscript = '';
    syncAudioPanelUI();
  }

  function ensureFishAudioControls() {
    if (fishControlsRoot || !audioPanel || !voiceSelectLabel) return;

    fishVoiceRowRef = voiceSelectLabel.closest('.panel-field-row');
    if (!fishVoiceRowRef) return;

    fishSampleFileInput = document.createElement('input');
    fishSampleFileInput.type = 'file';
    fishSampleFileInput.id = 'fishSampleFileInput';
    fishSampleFileInput.accept = 'audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.aac';
    fishSampleFileInput.style.display = 'none';
    appShell.appendChild(fishSampleFileInput);

    fishSampleFileInput.addEventListener('change', () => {
      const f = fishSampleFileInput.files && fishSampleFileInput.files[0];
      if (f) processFishSampleFile(f);
      fishSampleFileInput.value = '';
    });

    const root = document.createElement('div');
    root.className = 'fish-audio-controls';
    root.id = 'fishAudioControls';
    root.innerHTML = `
      <div class="panel-field-row fish-id-row" id="fishIdRow">
        <label class="panel-field-label" for="fishVoiceIdInput">Voice ID:</label>
        <div class="fish-input-wrap">
          <input
            type="text"
            class="fish-text-input"
            id="fishVoiceIdInput"
            placeholder="Fish Audio ID (пусто = дефолт)"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            enterkeyhint="done"
          >
          <button class="fish-clear-x" id="fishVoiceIdClearBtn" type="button" aria-label="Очистить Voice ID">
            <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>

      <div class="panel-field-row">
        <span class="panel-field-label">Clone:</span>
        <button class="fish-load-btn" id="fishLoadCustomBtn" type="button">
          <svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
          <span>Load Custom (MP3 / WAV)</span>
        </button>
        <div class="fish-sample-pill" id="fishSamplePill" style="display:none;">
          <span class="fish-sample-badge" id="fishSampleBadge">MP3</span>
          <div class="fish-sample-meta">
            <span class="fish-sample-name" id="fishSampleName">sample.mp3</span>
            <span class="fish-sample-sub" id="fishSampleSub">0 КБ · приоритет над ID</span>
          </div>
          <button class="fish-mini-btn" id="fishSampleReplaceBtn" type="button">Файл</button>
          <button class="fish-mini-btn is-icon" id="fishSampleClearBtn" type="button" aria-label="Убрать сэмпл">
            <svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>
      </div>

      <div class="fish-transcript-row" id="fishTranscriptRow">
        <label class="panel-field-label" for="fishTranscriptInput">Text:</label>
        <div class="fish-input-wrap">
          <input
            type="text"
            class="fish-text-input"
            id="fishTranscriptInput"
            placeholder="Транскрипт сэмпла (опц.)"
            autocomplete="off"
            enterkeyhint="done"
          >
        </div>
        <button class="fish-stt-btn" id="fishSampleSttBtn" type="button" title="Распознать текст сэмпла через STT">STT</button>
      </div>

      <div class="fish-status-hint" id="fishStatusHint"></div>
    `;

    fishVoiceRowRef.insertAdjacentElement('afterend', root);

    fishControlsRoot = root;
    fishIdRowEl = root.querySelector('#fishIdRow');
    fishVoiceIdInput = root.querySelector('#fishVoiceIdInput');
    fishVoiceIdClearBtn = root.querySelector('#fishVoiceIdClearBtn');
    fishLoadCustomBtn = root.querySelector('#fishLoadCustomBtn');
    fishSamplePillEl = root.querySelector('#fishSamplePill');
    fishSampleBadgeEl = root.querySelector('#fishSampleBadge');
    fishSampleNameEl = root.querySelector('#fishSampleName');
    fishSampleSubEl = root.querySelector('#fishSampleSub');
    fishSampleReplaceBtn = root.querySelector('#fishSampleReplaceBtn');
    fishSampleClearBtn = root.querySelector('#fishSampleClearBtn');
    fishTranscriptRowEl = root.querySelector('#fishTranscriptRow');
    fishTranscriptInput = root.querySelector('#fishTranscriptInput');
    fishSampleSttBtn = root.querySelector('#fishSampleSttBtn');
    fishStatusHintEl = root.querySelector('#fishStatusHint');

    fishVoiceIdInput.addEventListener('input', () => {
      const cleaned = sanitizeFishVoiceId(fishVoiceIdInput.value);
      state.voiceDraft.fishVoiceId = cleaned;
      if (fishVoiceIdInput.value !== cleaned && /fish\.audio\//i.test(fishVoiceIdInput.value)) {
        fishVoiceIdInput.value = cleaned;
      }
      syncFishControlsUI();
    });
    fishVoiceIdInput.addEventListener('blur', () => {
      const cleaned = sanitizeFishVoiceId(fishVoiceIdInput.value);
      state.voiceDraft.fishVoiceId = cleaned;
      if (fishVoiceIdInput.value !== cleaned) fishVoiceIdInput.value = cleaned;
      syncFishControlsUI();
    });
    fishVoiceIdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        fishVoiceIdInput.blur();
      }
    });

    fishVoiceIdClearBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      e.preventDefault();
    });
    fishVoiceIdClearBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.voiceDraft.fishVoiceId = '';
      fishVoiceIdInput.value = '';
      syncFishControlsUI();
      fishVoiceIdInput.focus();
    });

    const openPicker = () => {
      if (state.micState !== 'idle' || state.fishSampleLoading) return;
      fishSampleFileInput.value = '';
      fishSampleFileInput.click();
    };
    fishLoadCustomBtn.addEventListener('click', openPicker);
    fishSampleReplaceBtn.addEventListener('click', openPicker);

    fishSampleClearBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      clearDraftFishSample();
    });

    fishTranscriptInput.addEventListener('input', () => {
      state.voiceDraft.fishSampleTranscript = fishTranscriptInput.value;
    });
    fishTranscriptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        fishTranscriptInput.blur();
      }
    });

    fishSampleSttBtn.addEventListener('click', () => {
      transcribeCurrentFishSample();
    });
  }

  function syncFishControlsDisabledState() {
    if (!fishControlsRoot) return;
    const locked = state.micState !== 'idle';
    if (fishLoadCustomBtn) fishLoadCustomBtn.disabled = locked || state.fishSampleLoading;
    if (fishSampleReplaceBtn) fishSampleReplaceBtn.disabled = locked || state.fishSampleLoading;
    if (fishSampleClearBtn) fishSampleClearBtn.disabled = locked || state.fishSampleLoading;
    if (fishSampleSttBtn) {
      fishSampleSttBtn.disabled = locked || state.fishSampleSttBusy || state.fishSampleLoading || !state.voiceDraft.fishSampleId;
      fishSampleSttBtn.textContent = state.fishSampleSttBusy ? '…' : 'STT';
    }
  }

  function syncFishControlsUI() {
    ensureFishAudioControls();
    if (!fishControlsRoot) return;

    const isFish = ttsModelSupportsVoiceId(state.ttsId);
    if (fishVoiceRowRef) {
      fishVoiceRowRef.style.display = isFish ? 'none' : '';
    }
    fishControlsRoot.classList.toggle('visible', isFish);
    if (!isFish) return;

    const d = state.voiceDraft || {};
    const voiceId = String(d.fishVoiceId || '');
    const hasSample = Boolean(d.fishSampleId);

    if (fishVoiceIdInput && fishVoiceIdInput.value !== voiceId) {
      fishVoiceIdInput.value = voiceId;
    }
    if (fishVoiceIdClearBtn) {
      fishVoiceIdClearBtn.classList.toggle('visible', voiceId.length > 0);
    }
    if (fishIdRowEl) {
      fishIdRowEl.classList.toggle('sample-overrides', hasSample);
    }

    if (fishLoadCustomBtn) {
      fishLoadCustomBtn.style.display = hasSample ? 'none' : 'inline-flex';
      const lbl = fishLoadCustomBtn.querySelector('span');
      if (lbl) {
        lbl.textContent = state.fishSampleLoading ? 'Обработка файла…' : 'Load Custom (MP3 / WAV)';
      }
    }

    if (fishSamplePillEl) {
      fishSamplePillEl.style.display = hasSample ? 'flex' : 'none';
      if (hasSample) {
        if (fishSampleBadgeEl) fishSampleBadgeEl.textContent = (d.fishSampleFormat || 'MP3').toUpperCase();
        if (fishSampleNameEl) fishSampleNameEl.textContent = d.fishSampleName || 'custom_sample';
        if (fishSampleSubEl) {
          fishSampleSubEl.textContent = `${formatFileSizeShort(d.fishSampleSize || 0)} · приоритет над ID`;
        }
      }
    }

    if (fishTranscriptRowEl) {
      fishTranscriptRowEl.classList.toggle('visible', hasSample);
    }
    if (fishTranscriptInput && fishTranscriptInput.value !== (d.fishSampleTranscript || '')) {
      fishTranscriptInput.value = d.fishSampleTranscript || '';
    }

    if (fishStatusHintEl) {
      if (hasSample) {
        fishStatusHintEl.textContent = 'Режим: клон из сэмпла (до 20 сек речи, текст улучшает точность)';
      } else if (voiceId.trim()) {
        fishStatusHintEl.textContent = 'Режим: голос из библиотеки Fish Audio по ID';
      } else {
        fishStatusHintEl.textContent = 'Вставь ID с fish.audio или загрузи MP3/WAV (пусто = дефолт)';
      }
    }

    syncFishControlsDisabledState();
  }

  /* ---- Voice Presets Dropdown Toolbar + Delete / New / Save + Name Field ---- */
  let voicePresetControlsReady = false;
  let voicePresetSelectBtn = null;
  let voicePresetSelectLabel = null;
  let deleteVoicePresetBtn = null;
  let newVoicePresetBtn = null;
  let voicePresetNameInput = null;

  function getActiveVoicePresetObj() {
    const list = Array.isArray(state.voicePresets) ? state.voicePresets : [];
    if (list.length === 0) return null;
    const found = list.find((p) => p && p.id === state.activeVoicePresetId);
    if (found) return found;
    state.activeVoicePresetId = list[0].id;
    return list[0];
  }

  function makeIncrementedVoicePresetName(currentName) {
    const raw = String(currentName || 'Voice').trim() || 'Voice';
    const m = raw.match(/^(.*?)\s*\((\d+)\)$/);
    const base = (m ? m[1].trim() : raw) || 'Voice';
    let num = m ? (parseInt(m[2], 10) + 1) : 1;
    const existing = new Set((state.voicePresets || []).map((p) => String((p && p.name) || '').trim().toLowerCase()));
    let candidate = `${base} (${num})`;
    while (existing.has(candidate.toLowerCase())) {
      num += 1;
      candidate = `${base} (${num})`;
    }
    return candidate;
  }

  function loadVoicePresetIntoDraft(preset) {
    if (!preset) return;
    if (preset.ttsId && TTS_MODELS.some((t) => t.id === preset.ttsId)) {
      state.ttsId = preset.ttsId;
    }
    state.voiceDraft = Object.assign({
      name: preset.name || 'Voice',
      voice: preset.voice || 'Puck',
      speed: clampTtsSpeed(preset.speed),
      pitch: clampTtsPitch(preset.pitch),
      temperature: clampTtsTemperature(preset.temperature, state.ttsId),
      topP: clampTtsTopP(preset.topP, state.ttsId),
      topK: clampTtsTopK(preset.topK, state.ttsId)
    }, extractFishPresetFields(preset));
    state.voiceDraft.fishVoiceId = sanitizeFishVoiceId(state.voiceDraft.fishVoiceId);
    ensureValidVoiceForCurrentTts();
    if (state.voiceDraft.fishSampleId) {
      loadFishSampleById(state.voiceDraft.fishSampleId);
    }
  }

  function selectVoicePresetById(presetId) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.voicePresets) ? state.voicePresets : [];
    const target = list.find((p) => p && p.id === presetId);
    if (!target) return;
    state.activeVoicePresetId = target.id;
    loadVoicePresetIntoDraft(target);
    syncAudioPanelUI();
    syncFloatingPanelsPosition();
    applyLiveSpeedToPlayingAudio();
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) state.ttsPitchChangedWhilePaused = true;
      else repatchPlayingChunkWithCurrentPitch();
    }
    persistSettings();
  }

  function createNewVoicePresetFromCurrent() {
    if (state.micState !== 'idle') return;
    const active = getActiveVoicePresetObj();
    const currentName = (state.voiceDraft.name || (active && active.name) || 'Voice').trim();
    const nextName = makeIncrementedVoicePresetName(currentName);

    const fishFields = extractFishPresetFields(state.voiceDraft);
    fishFields.fishVoiceId = sanitizeFishVoiceId(fishFields.fishVoiceId);
    fishFields.fishSampleTranscript = fishFields.fishSampleTranscript.trim();

    const fresh = Object.assign({
      id: 'vp-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
      name: nextName,
      ttsId: state.ttsId,
      voice: state.voiceDraft.voice,
      speed: clampTtsSpeed(state.voiceDraft.speed),
      pitch: clampTtsPitch(state.voiceDraft.pitch),
      temperature: clampTtsTemperature(state.voiceDraft.temperature, state.ttsId),
      topP: clampTtsTopP(state.voiceDraft.topP, state.ttsId),
      topK: clampTtsTopK(state.voiceDraft.topK, state.ttsId)
    }, fishFields);

    state.voicePresets.push(fresh);
    state.activeVoicePresetId = fresh.id;
    state.voiceDraft.name = fresh.name;
    syncAudioPanelUI();
    persistSettings(true);
    showToast(`Создан пресет: ${fresh.name}`);
  }

  function deleteActiveVoicePreset() {
    if (state.micState !== 'idle') return;
    if (!Array.isArray(state.voicePresets) || state.voicePresets.length <= 1) {
      showToast('Нельзя удалить последний пресет');
      return;
    }
    const idx = state.voicePresets.findIndex((p) => p && p.id === state.activeVoicePresetId);
    if (idx === -1) return;
    const removed = state.voicePresets[idx];
    state.voicePresets.splice(idx, 1);
    const nextIdx = Math.min(idx, state.voicePresets.length - 1);
    const nextPreset = state.voicePresets[nextIdx];
    state.activeVoicePresetId = nextPreset.id;
    loadVoicePresetIntoDraft(nextPreset);
    syncAudioPanelUI();
    syncFloatingPanelsPosition();
    persistSettings(true);
    showToast(`Удалён пресет: ${removed.name || 'Voice'}`);
  }

  function ensureVoicePresetControls() {
    if (voicePresetControlsReady || !audioPanel) return;
    const group = document.getElementById('voicePresetGroup');
    if (!group) return;

    voicePresetControlsReady = true;
    group.classList.add('voice-preset-toolbar');
    group.innerHTML = '';

    voicePresetSelectBtn = document.createElement('button');
    voicePresetSelectBtn.type = 'button';
    voicePresetSelectBtn.id = 'voicePresetSelectBtn';
    voicePresetSelectBtn.className = 'voice-preset-select-btn';
    voicePresetSelectBtn.setAttribute('aria-label', 'Выбрать пресет голоса');
    voicePresetSelectBtn.innerHTML = '<span id="voicePresetSelectLabel">Voice 1</span><svg class="chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>';
    voicePresetSelectLabel = voicePresetSelectBtn.querySelector('#voicePresetSelectLabel');

    deleteVoicePresetBtn = document.createElement('button');
    deleteVoicePresetBtn.type = 'button';
    deleteVoicePresetBtn.id = 'deleteVoicePresetBtn';
    deleteVoicePresetBtn.className = 'vp-act-btn is-danger';
    deleteVoicePresetBtn.setAttribute('aria-label', 'Удалить пресет');
    deleteVoicePresetBtn.title = 'Удалить пресет';
    deleteVoicePresetBtn.innerHTML = ICONS.trash;

    newVoicePresetBtn = document.createElement('button');
    newVoicePresetBtn.type = 'button';
    newVoicePresetBtn.id = 'newVoicePresetBtn';
    newVoicePresetBtn.className = 'vp-act-btn';
    newVoicePresetBtn.setAttribute('aria-label', 'Создать новый пресет');
    newVoicePresetBtn.title = 'Создать новый пресет';
    newVoicePresetBtn.innerHTML = '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

    group.appendChild(voicePresetSelectBtn);
    group.appendChild(deleteVoicePresetBtn);
    group.appendChild(newVoicePresetBtn);
    if (saveVoicePresetBtn) {
      group.appendChild(saveVoicePresetBtn);
    }

    const nameRow = document.createElement('div');
    nameRow.className = 'panel-field-row voice-name-row';
    nameRow.id = 'voicePresetNameRow';
    nameRow.innerHTML = `
      <label class="panel-field-label" for="voicePresetNameInput">Name:</label>
      <input
        type="text"
        class="persona-name-input voice-name-input"
        id="voicePresetNameInput"
        placeholder="Название пресета"
        enterkeyhint="done"
        autocomplete="off"
      >
    `;
    group.insertAdjacentElement('afterend', nameRow);
    voicePresetNameInput = nameRow.querySelector('#voicePresetNameInput');

    voicePresetSelectBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      e.stopPropagation();
      openPopover('voicePreset', voicePresetSelectBtn);
    });

    deleteVoicePresetBtn.addEventListener('click', () => {
      deleteActiveVoicePreset();
    });

    newVoicePresetBtn.addEventListener('click', () => {
      createNewVoicePresetFromCurrent();
    });

    voicePresetNameInput.addEventListener('input', () => {
      state.voiceDraft.name = voicePresetNameInput.value;
    });

    voicePresetNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const active = getActiveVoicePresetObj();
        const trimmed = voicePresetNameInput.value.trim();
        if (active && trimmed) {
          active.name = trimmed;
          state.voiceDraft.name = trimmed;
          syncAudioPanelUI();
          persistSettings(true);
        }
        voicePresetNameInput.blur();
      }
    });
  }

  function syncAudioPanelUI() {
    ensureVoicePresetControls();
    ensureTtsSamplingSliders();
    ensureFishAudioControls();

    const activePreset = getActiveVoicePresetObj();
    const d = state.voiceDraft;
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];

    if (voicePresetSelectLabel) {
      voicePresetSelectLabel.textContent = (activePreset && activePreset.name) || 'Voice 1';
    }
    if (voicePresetNameInput && document.activeElement !== voicePresetNameInput) {
      const displayName = d.name !== undefined ? d.name : ((activePreset && activePreset.name) || '');
      if (voicePresetNameInput.value !== displayName) {
        voicePresetNameInput.value = displayName;
      }
    }
    if (deleteVoicePresetBtn) {
      const canDelete = Array.isArray(state.voicePresets) && state.voicePresets.length > 1 && state.micState === 'idle';
      deleteVoicePresetBtn.disabled = !canDelete;
    }

    ttsSelectLabel.textContent = ttsObj.name;
    voiceSelectLabel.textContent = resolveVoiceDisplayName(state.ttsId, d.voice);
    sttSelectLabel.textContent = sttObj.name;
    morphSelectLabel.textContent = morphObj.name;

    speedSlider.value = d.speed.toFixed(2);
    pitchSlider.value = d.pitch.toFixed(2);
    speedVal.textContent = `${d.speed.toFixed(2)}x`;
    pitchVal.textContent = `${d.pitch.toFixed(2)}x`;

    // Sync min/max/step before setting range slider values so browser never mis-clamps
    syncTtsSamplingSlidersDisabledState();

    const tempNum = clampTtsTemperature(d.temperature, state.ttsId);
    const topPNum = clampTtsTopP(d.topP, state.ttsId);
    const topKNum = clampTtsTopK(d.topK, state.ttsId);

    if (ttsTempSlider) ttsTempSlider.value = tempNum.toFixed(2);
    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);
    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);
    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);
    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);
    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);

    syncFishControlsUI();

    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));
    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));
  }

  speedSlider.addEventListener('input', () => {
    if (speedSlider._resetLockUntil && Date.now() < speedSlider._resetLockUntil) {
      syncAudioPanelUI();
      return;
    }
    state.voiceDraft.speed = clampTtsSpeed(parseFloat(speedSlider.value));
    syncAudioPanelUI();
    applyLiveSpeedToPlayingAudio();
  });

  attachSliderDoubleTapReset(
    findSliderBlockContainer(speedSlider, speedVal, pitchSlider),
    speedSlider,
    {
      key: 'speed',
      label: 'Speed',
      isEnabled: () => true,
      getDefault: () => 1.00,
      setVal: (v) => { state.voiceDraft.speed = clampTtsSpeed(v); },
      format: (v) => `${clampTtsSpeed(v).toFixed(2)}x`,
      toastSuffix: '',
      onAfterReset: () => {
        applyLiveSpeedToPlayingAudio();
      }
    }
  );

  pitchSlider.addEventListener('input', () => {
    if (pitchSlider._resetLockUntil && Date.now() < pitchSlider._resetLockUntil) {
      syncAudioPanelUI();
      return;
    }
    state.voiceDraft.pitch = clampTtsPitch(parseFloat(pitchSlider.value));
    syncAudioPanelUI();
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) {
        state.ttsPitchChangedWhilePaused = true;
        return;
      }
      clearTimeout(state.ttsPitchRepatchTimer);
      state.ttsPitchRepatchTimer = setTimeout(() => {
        repatchPlayingChunkWithCurrentPitch();
      }, 140);
    }
  });

  pitchSlider.addEventListener('change', () => {
    if (pitchSlider._resetLockUntil && Date.now() < pitchSlider._resetLockUntil) {
      syncAudioPanelUI();
      return;
    }
    clearTimeout(state.ttsPitchRepatchTimer);
    if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
      if (state.ttsPaused) {
        state.ttsPitchChangedWhilePaused = true;
        return;
      }
      repatchPlayingChunkWithCurrentPitch();
    }
  });

  attachSliderDoubleTapReset(
    findSliderBlockContainer(pitchSlider, pitchVal, speedSlider),
    pitchSlider,
    {
      key: 'pitch',
      label: 'Pitch',
      isEnabled: () => true,
      getDefault: () => 1.00,
      setVal: (v) => { state.voiceDraft.pitch = clampTtsPitch(v); },
      format: (v) => `${clampTtsPitch(v).toFixed(2)}x`,
      toastSuffix: '',
      onAfterReset: () => {
        clearTimeout(state.ttsPitchRepatchTimer);
        if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {
          if (state.ttsPaused) {
            state.ttsPitchChangedWhilePaused = true;
          } else {
            repatchPlayingChunkWithCurrentPitch();
          }
        }
      }
    }
  );

  let voiceSaveFlashTimer = null;
  saveVoicePresetBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const active = getActiveVoicePresetObj();
    if (!active) return;

    const trimmedName = String(
      (voicePresetNameInput ? voicePresetNameInput.value : state.voiceDraft.name) || active.name || 'Voice'
    ).trim() || active.name || 'Voice';

    const tempNum = clampTtsTemperature(state.voiceDraft.temperature, state.ttsId);
    const topPNum = clampTtsTopP(state.voiceDraft.topP, state.ttsId);
    const topKNum = clampTtsTopK(state.voiceDraft.topK, state.ttsId);
    state.voiceDraft.name = trimmedName;
    state.voiceDraft.temperature = tempNum;
    state.voiceDraft.topP = topPNum;
    state.voiceDraft.topK = topKNum;

    const fishFields = extractFishPresetFields(state.voiceDraft);
    fishFields.fishVoiceId = sanitizeFishVoiceId(fishFields.fishVoiceId);
    fishFields.fishSampleTranscript = fishFields.fishSampleTranscript.trim();
    Object.assign(state.voiceDraft, fishFields);

    Object.assign(active, {
      name: trimmedName,
      ttsId: state.ttsId,
      voice: state.voiceDraft.voice,
      speed: clampTtsSpeed(state.voiceDraft.speed),
      pitch: clampTtsPitch(state.voiceDraft.pitch),
      temperature: tempNum,
      topP: topPNum,
      topK: topKNum
    }, fishFields);

    syncAudioPanelUI();
    persistSettings(true);
    saveVoicePresetBtn.textContent = 'Saved';
    saveVoicePresetBtn.classList.add('saved');
    clearTimeout(voiceSaveFlashTimer);
    voiceSaveFlashTimer = setTimeout(() => {
      saveVoicePresetBtn.textContent = 'Save';
      saveVoicePresetBtn.classList.remove('saved');
    }, 1200);

    let vName = resolveVoiceDisplayName(state.ttsId, state.voiceDraft.voice);
    if (ttsModelSupportsVoiceId(state.ttsId)) {
      if (fishFields.fishSampleId) vName = `Clone (${fishFields.fishSampleName || 'sample'})`;
      else if (fishFields.fishVoiceId) vName = `ID ${fishFields.fishVoiceId.slice(0, 10)}…`;
      else vName = 'Fish Default';
    }
    const activeParams = getActiveTtsSamplingParams(state.ttsId);
    const extraParts = [];
    if (activeParams) {
      if (typeof activeParams.temperature === 'number') extraParts.push(`T ${activeParams.temperature.toFixed(2)}`);
      if (typeof activeParams.topP === 'number') extraParts.push(`P ${activeParams.topP.toFixed(2)}`);
      if (typeof activeParams.topK === 'number') extraParts.push(`K ${activeParams.topK}`);
    }
    const extra = extraParts.length ? ` · ${extraParts.join(' / ')}` : '';
    showToast(`${trimmedName}: ${vName} · ${state.voiceDraft.speed.toFixed(2)}x${extra}`);
  });

  /* =========================================================================
     4C. AI PERSONA PANEL LOGIC (+ DYNAMIC PER-PERSONA "TTS ТЕГИ" CHECKBOX)
     ========================================================================= */
  let personaTtsTagsToggleBtn = null;
  let personaTtsTagsHintEl = null;
  let personaTtsTagsBoxEl = null;

  function ensurePersonaTtsTagsCheckbox() {
    if (personaTtsTagsToggleBtn || !personaPanel) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'personaTtsTagsToggleBtn';
    btn.setAttribute('role', 'checkbox');
    btn.setAttribute('aria-checked', 'false');
    btn.style.cssText = [
      'width:100%',
      'height:38px',
      'padding:0 12px',
      'border-radius:11px',
      'background-color:var(--menu-dark)',
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'gap:10px',
      'font-size:14px',
      'color:var(--menu-text)',
      'text-align:left',
      'transition:background-color 0.14s ease, color 0.14s ease'
    ].join(';');

    const left = document.createElement('span');
    left.style.cssText = 'display:inline-flex;align-items:center;gap:8px;min-width:0;';

    const title = document.createElement('span');
    title.textContent = 'Генерить теги речи';
    title.style.cssText = 'color:var(--menu-active-text);font-weight:400;white-space:nowrap;';

    const hint = document.createElement('span');
    hint.textContent = 'Выкл';
    hint.style.cssText = 'font-size:12px;color:var(--text-meta);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

    left.appendChild(title);
    left.appendChild(hint);

    const box = document.createElement('span');
    box.style.cssText = [
      'width:18px',
      'height:18px',
      'flex-shrink:0',
      'border-radius:5px',
      'background-color:var(--bg-checkbox-off)',
      'display:inline-flex',
      'align-items:center',
      'justify-content:center',
      'transition:background-color 0.14s ease'
    ].join(';');
    box.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--pill-light-text)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" style="opacity:0;transition:opacity 0.14s ease;"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    btn.appendChild(left);
    btn.appendChild(box);
    personaPanel.appendChild(btn);

    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const nextVal = !Boolean(state.personaDraft.ttsTags);
      state.personaDraft.ttsTags = nextVal;
      if (state.personas[state.activePersonaIndex]) {
        state.personas[state.activePersonaIndex].ttsTags = nextVal;
      }
      syncPersonaUI();
      persistSettings(true);
    });

    personaTtsTagsToggleBtn = btn;
    personaTtsTagsHintEl = hint;
    personaTtsTagsBoxEl = box;
  }

  function syncPersonaClearBtn() {
    personaTextareaWrap.classList.toggle('has-text', personaInstructionsInput.value.length > 0);
  }

  function syncPersonaUI() {
    ensurePersonaTtsTagsCheckbox();
    const idx = state.activePersonaIndex;
    const activeSaved = state.personas[idx] || { name: '', instructions: '', ttsTags: false };

    document.querySelectorAll('#personaPresetGroup .panel-preset-btn').forEach((btn) => {
      const i = Number(btn.dataset.personaPreset);
      const p = state.personas[i] || { name: '', instructions: '', ttsTags: false };
      btn.textContent = p.name.trim() ? p.name.trim() : `Persona ${i + 1}`;
      btn.classList.toggle('active', i === idx);
    });

    const dockLabel = activeSaved.name.trim() ? activeSaved.name.trim() : 'AI Persona';
    if (personaDockBtn) {
      personaDockBtn.setAttribute('aria-label', dockLabel);
      personaDockBtn.title = dockLabel;
    }
    if (personaDockLabel) {
      personaDockLabel.textContent = dockLabel;
      personaDockLabel.dataset.label = dockLabel;
    }

    personaNameInput.value = state.personaDraft.name;
    personaInstructionsInput.value = state.personaDraft.instructions;
    syncPersonaClearBtn();

    if (personaTtsTagsToggleBtn && personaTtsTagsHintEl && personaTtsTagsBoxEl) {
      const on = Boolean(state.personaDraft.ttsTags);
      personaTtsTagsToggleBtn.setAttribute('aria-checked', String(on));
      personaTtsTagsHintEl.textContent = on ? 'Вкл · Fish / Gemini []' : 'Выкл';
      personaTtsTagsHintEl.style.color = on ? 'var(--text-level)' : 'var(--text-meta)';
      personaTtsTagsBoxEl.style.backgroundColor = on ? 'var(--pill-light-bg)' : 'var(--bg-checkbox-off)';
      const svg = personaTtsTagsBoxEl.querySelector('svg');
      if (svg) svg.style.opacity = on ? '1' : '0';
    }
  }

  document.querySelectorAll('#personaPresetGroup .panel-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const idx = Number(btn.dataset.personaPreset);
      state.activePersonaIndex = idx;
      const p = state.personas[idx] || { name: '', instructions: '', ttsTags: false };
      state.personaDraft = { name: p.name, instructions: p.instructions, ttsTags: Boolean(p.ttsTags) };
      syncPersonaUI();
      persistSettings();
      renderFeed();
    });
  });

  personaNameInput.addEventListener('input', () => {
    state.personaDraft.name = personaNameInput.value;
  });

  personaNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = personaNameInput.value.trim();
      state.personaDraft.name = trimmed;
      state.personas[state.activePersonaIndex].name = trimmed;
      syncPersonaUI();
      persistSettings(true);
      personaNameInput.blur();
    }
  });

  personaInstructionsInput.addEventListener('input', () => {
    state.personaDraft.instructions = personaInstructionsInput.value;
    syncPersonaClearBtn();
  });

  clearPersonaBtn.addEventListener('pointerdown', (e) => {
    if (state.micState !== 'idle') return;
    e.preventDefault();
  });

  clearPersonaBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    personaInstructionsInput.value = '';
    state.personaDraft.instructions = '';
    syncPersonaClearBtn();
    personaInstructionsInput.focus();
  });

  let personaSaveFlashTimer = null;
  savePersonaPresetBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const idx = state.activePersonaIndex;
    const trimmedName = personaNameInput.value.trim();
    state.personaDraft.name = trimmedName;
    state.personaDraft.instructions = personaInstructionsInput.value;
    state.personas[idx] = {
      name: trimmedName,
      instructions: state.personaDraft.instructions,
      ttsTags: Boolean(state.personaDraft.ttsTags)
    };
    syncPersonaUI();
    persistSettings(true);

    savePersonaPresetBtn.textContent = 'Saved';
    savePersonaPresetBtn.classList.add('saved');
    clearTimeout(personaSaveFlashTimer);
    personaSaveFlashTimer = setTimeout(() => {
      savePersonaPresetBtn.textContent = 'Save';
      savePersonaPresetBtn.classList.remove('saved');
    }, 1200);
    showToast(`Сохранено: ${trimmedName || `Persona ${idx + 1}`}`);
  });

  autoTtsBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    state.autoTts = !state.autoTts;
    autoTtsBtn.classList.toggle('is-active', state.autoTts);
    autoTtsBtn.setAttribute('aria-pressed', String(state.autoTts));
    persistSettings();
  });

  document.getElementById('attachBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    closePopover();
    setBottomPanel(null);
    attachFileInput.value = '';
    attachFileInput.click();
  });

  /* =========================================================================
     4D. COMPOSER SEND / STOP & MIC RECORDING LOCK FLOW
     ========================================================================= */
  function syncSendButton() {
    if (state.generatingMsgId) {
      sendBtn.classList.remove('ready');
      sendBtn.classList.add('streaming');
      sendBtn.setAttribute('aria-label', 'Остановить');
      sendIconSvg.innerHTML = '<rect x="7" y="7" width="10" height="10" rx="2.2" fill="currentColor" stroke="none"></rect>';
      return;
    }
    sendBtn.classList.remove('streaming');

    if (state.micState === 'recording') {
      sendBtn.disabled = false;
      sendBtn.removeAttribute('aria-disabled');
      sendBtn.classList.add('ready');
      sendBtn.setAttribute('aria-label', 'Остановить запись и отправить');
      sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
      return;
    }

    const hasPayload =
      state.micState === 'idle' &&
      (chatInput.value.trim().length > 0 || (state.pendingAttachments && state.pendingAttachments.length > 0));
    sendBtn.classList.toggle('ready', hasPayload);
    sendBtn.setAttribute('aria-label', 'Отправить');
    sendIconSvg.innerHTML = '<line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline>';
  }

  ['input', 'keyup', 'change'].forEach((evt) => {
    chatInput.addEventListener(evt, () => {
      if (state.micState !== 'idle') return;
      updateComposerLayout();
      syncSendButton();
    });
  });

  chatInput.addEventListener('paste', (e) => {
    if (state.micState !== 'idle') return;
    const cd = e.clipboardData;
    if (cd && cd.items && cd.items.length > 0) {
      const pastedFiles = [];
      for (let i = 0; i < cd.items.length; i++) {
        const it = cd.items[i];
        if (it && it.kind === 'file') {
          const f = it.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        processSelectedFiles(pastedFiles);
      }
    }
    requestAnimationFrame(() => {
      updateComposerLayout();
      syncSendButton();
    });
  });

  chatInput.addEventListener('keydown', (e) => {
    if (state.micState !== 'idle') {
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 520) {
      e.preventDefault();
      handleSendOrStop();
    }
  });

  /* =========================================================================
     REAL STT ENGINE: MediaRecorder -> /api/v1/audio/transcriptions
     + LEAK-PROOF STREAM REGISTRY, RE-ENTRANCY LOCK & iOS AUDIO SESSION RESET
     ========================================================================= */
  const activeMicStreams = new Set();

  function hardStopSingleStream(stream) {
    if (!stream) return;
    try {
      const tracks = typeof stream.getTracks === 'function' ? stream.getTracks().slice() : [];
      tracks.forEach((track) => {
        try { track.onended = null; } catch (_) {}
        try { track.enabled = false; } catch (_) {}
        try { track.stop(); } catch (_) {}
        try {
          if (typeof stream.removeTrack === 'function') {
            stream.removeTrack(track);
          }
        } catch (_) {}
      });
    } catch (_) {}
  }

  function releaseMicStreamAndRestoreAudio(restorePlaybackSession = true) {
    clearTimeout(state.audioSessionRestoreTimer);
    state.audioSessionRestoreTimer = null;

    if (state.mediaRecorder) {
      const rec = state.mediaRecorder;
      state.mediaRecorder = null;
      try { rec.ondataavailable = null; } catch (_) {}
      try { rec.onstop = null; } catch (_) {}
      try { rec.onerror = null; } catch (_) {}
      try {
        if (rec.state && rec.state !== 'inactive') {
          rec.stop();
        }
      } catch (_) {}
    }

    if (state.mediaStream) {
      activeMicStreams.add(state.mediaStream);
      state.mediaStream = null;
    }

    activeMicStreams.forEach((s) => hardStopSingleStream(s));
    activeMicStreams.clear();

    // Close WebAudio decode context so CoreAudio never keeps VoiceProcessingIO / PlayAndRecord alive
    closeDecodeAudioContext();

    if (restorePlaybackSession) {
      // Two-step iOS WebKit audioSession reset:
      // 1) 'auto' immediately releases the hardware mic indicator (orange pill/dot)
      // 2) delayed 'playback' re-routes output cleanly to the main bottom loudspeaker
      setAudioSessionType('auto');
      state.audioSessionRestoreTimer = setTimeout(() => {
        state.audioSessionRestoreTimer = null;
        if (state.micState === 'idle' && !state.micStarting && activeMicStreams.size === 0) {
          setAudioSessionType('playback');
        }
      }, 220);
    }
  }

  function abortMicOnBackground() {
    if (state.micStarting) {
      state.micCancelPending = true;
    }
    if (state.micState === 'recording') {
      clearInterval(state.recInterval);
      state.recInterval = null;
      state.recordedChunks = [];
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      updateComposerLayout();
      syncSendButton();
      updateScrollBottomBtn();
    } else if (activeMicStreams.size > 0 || state.mediaStream) {
      releaseMicStreamAndRestoreAudio(true);
    }
  }

  function pickSupportedRecorderMimeType() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/mp4',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/aac'
    ];
    for (let i = 0; i < candidates.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (_) {}
    }
    return '';
  }

  function getFileExtForAudioMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return '.m4a';
    if (m.includes('webm')) return '.webm';
    if (m.includes('ogg')) return '.ogg';
    if (m.includes('wav')) return '.wav';
    return '.m4a';
  }

  function buildSttEndpoint() {
    if (state.provider === 'direct') {
      const base = (state.apiKeys.customUrl || '').trim().replace(/\/+$/, '');
      if (!base) {
        return { error: 'Не указан Custom Endpoint URL в меню «API ключи».' };
      }
      const url = /\/audio\/transcriptions$/i.test(base) ? base : `${base}/audio/transcriptions`;
      return { url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };
    }

    const key = (state.apiKeys.openrouter || '').trim();
    if (!key) {
      return { error: 'Не задан OpenRouter Key. Откройте меню слева → «API ключи».' };
    }
    return {
      url: `${OPENROUTER_API_BASE}/audio/transcriptions`,
      apiKey: key,
      isOpenRouter: true
    };
  }

  async function startMicRecording() {
    // Re-entrancy guard: prevents double-tap from opening a second leaked getUserMedia stream
    if (state.micStarting || state.micState !== 'idle') return;

    closePopover();
    closeContextMenu();
    setBottomPanel(null);
    closeDrawer();
    stopActivePlayback();
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    const endpoint = buildSttEndpoint();
    if (endpoint.error) {
      showToast(endpoint.error);
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast('Микрофон недоступен в этом браузере');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      showToast('MediaRecorder не поддерживается');
      return;
    }

    state.micStarting = true;
    state.micCancelPending = false;
    micBtn.disabled = true;

    // Clean any leftover stream & close WebAudio context before requesting hardware mic
    releaseMicStreamAndRestoreAudio(false);
    // Keep audioSession in 'auto' so iOS ties mic hardware lifetime strictly to MediaStreamTrack
    setAudioSessionType('auto');

    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true
          }
        });
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch (err) {
      state.micStarting = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        showToast('Нет доступа к микрофону в настройках Safari');
      } else {
        showToast('Не удалось включить микрофон');
      }
      return;
    }

    // Immediately register every acquired MediaStream so it can never be orphaned
    activeMicStreams.add(stream);

    if (state.micCancelPending || document.visibilityState === 'hidden') {
      state.micStarting = false;
      state.micCancelPending = false;
      micBtn.disabled = false;
      releaseMicStreamAndRestoreAudio(true);
      return;
    }

    const mimeType = pickSupportedRecorderMimeType();
    let recorder;
    try {
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    } catch (_) {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err2) {
        state.micStarting = false;
        micBtn.disabled = false;
        releaseMicStreamAndRestoreAudio(true);
        showToast('Ошибка инициализации записи');
        return;
      }
    }

    state.mediaStream = stream;
    state.mediaRecorder = recorder;
    state.recordedChunks = [];
    state.recordedMimeType = recorder.mimeType || mimeType || 'audio/mp4';

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        state.recordedChunks.push(e.data);
      }
    };

    // If iOS forcibly interrupts the mic (incoming call / Siri), clean up immediately
    stream.getAudioTracks().forEach((track) => {
      track.onended = () => {
        if (state.micState === 'recording' && state.mediaStream === stream) {
          stopMicAndTranscribe();
        }
      };
    });

    state.micStarting = false;
    state.recSeconds = 0;
    state.recStartedAt = Date.now();
    micStatusTimer.textContent = '0:00';
    applyAppMicLock('recording');

    clearInterval(state.recInterval);
    state.recInterval = setInterval(() => {
      state.recSeconds += 1;
      micStatusTimer.textContent = formatMMSS(state.recSeconds);
    }, 1000);

    try {
      recorder.start(250);
    } catch (_) {
      clearInterval(state.recInterval);
      state.recInterval = null;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      showToast('Не удалось начать запись');
    }
  }

  async function stopMicAndTranscribe(autoSend = false) {
    if (state.micState !== 'recording') return;

    clearInterval(state.recInterval);
    state.recInterval = null;

    const shouldAutoSend = Boolean(autoSend);
    state.autoSendAfterTranscribe = shouldAutoSend;

    const recorder = state.mediaRecorder;
    const elapsedSec = Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now())) / 1000));

    applyAppMicLock('transcribing');

    let readyForAutoSend = false;

    try {
      if (recorder && recorder.state !== 'inactive') {
        await new Promise((resolve) => {
          let done = false;
          let timerId = null;
          const finish = () => {
            if (done) return;
            done = true;
            if (timerId) clearTimeout(timerId);
            resolve();
          };
          recorder.onstop = finish;
          recorder.onerror = finish;
          try {
            recorder.stop();
          } catch (_) {
            finish();
          }
          timerId = setTimeout(finish, 1200);
        });
      }

      // Immediately release all hardware mic tracks, clear registry & reset iOS audioSession
      releaseMicStreamAndRestoreAudio(true);

      const mimeType = state.recordedMimeType || (state.recordedChunks[0] && state.recordedChunks[0].type) || 'audio/mp4';
      const audioBlob = new Blob(state.recordedChunks, { type: mimeType });
      state.recordedChunks = [];

      if (!audioBlob || audioBlob.size < 256) {
        showToast('Запись слишком короткая');
        return;
      }

      const endpoint = buildSttEndpoint();
      if (endpoint.error) {
        showToast(endpoint.error);
        return;
      }

      const sttId = state.sttId;
      const sttMeta = STT_MODELS.find((s) => s.id === sttId) || STT_MODELS[0];
      const ext = getFileExtForAudioMime(mimeType);
      const fd = new FormData();
      fd.append('file', audioBlob, `voice${ext}`);
      fd.append('model', sttId);

      const headers = {};
      if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
      if (endpoint.isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
        headers['X-Title'] = 'OpenRouter PWA';
      }

      const resp = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: fd
      });

      captureRateLimitHeaders(resp.headers, sttId);

      if (!resp.ok) {
        const detail = await parseResponseErrorText(resp);
        throw new Error(`STT ошибка (${resp.status}): ${detail || 'сбой распознавания'}`);
      }

      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      let transcript = '';
      if (ct.includes('application/json')) {
        const json = await resp.json();
        transcript = String((json && (json.text || (json.data && json.data.text))) || '').trim();
      } else if (ct.startsWith('text/plain') || !ct) {
        const rawTxt = String(await resp.text()).trim();
        if (!/^<(?:!doctype|html|head|body)\b/i.test(rawTxt)) {
          transcript = rawTxt;
        }
      } else {
        throw new Error(`STT вернул нетекстовый ответ (${ct.split(';')[0]})`);
      }
      transcript = sanitizeTextForLlmHistory(transcript);

      const estCost = sttMeta && sttMeta.usdPerMin
        ? (elapsedSec / 60) * sttMeta.usdPerMin
        : 0;
      recordUsageEntry({
        type: 'stt',
        modelId: sttId,
        modelLabel: sttMeta ? sttMeta.name : sttId,
        seconds: elapsedSec,
        cost: estCost,
        isFree: false
      });
      scheduleBalanceRefreshAfterRequest();

      if (!transcript) {
        showToast('Речь не распознана');
        return;
      }

      // Insert into input field; auto-send immediately if user tapped Send while recording
      const existing = chatInput.value.trim();
      chatInput.value = existing ? `${existing} ${transcript}` : transcript;
      if (shouldAutoSend) {
        readyForAutoSend = true;
      }
    } catch (err) {
      releaseMicStreamAndRestoreAudio(true);
      showToast(err && err.message ? err.message : 'Ошибка транскрибации');
    } finally {
      state.autoSendAfterTranscribe = false;
      releaseMicStreamAndRestoreAudio(true);
      applyAppMicLock('idle');
      updateComposerLayout();
      syncSendButton();
      updateScrollBottomBtn();
    }

    if (readyForAutoSend && state.micState === 'idle') {
      handleSendOrStop();
    }
  }

  micBtn.addEventListener('click', () => {
    if (state.micStarting || state.micState === 'transcribing') return;
    if (state.micState === 'recording') {
      stopMicAndTranscribe();
    } else {
      startMicRecording();
    }
  });

  /* =========================================================================
     OPENROUTER / DIRECT CHAT COMPLETIONS SSE STREAMING ENGINE
     ========================================================================= */
  function extractReasoningDelta(delta) {
    if (!delta || typeof delta !== 'object') return '';
    let out = '';
    if (typeof delta.reasoning === 'string') out += delta.reasoning;
    if (typeof delta.reasoning_content === 'string') out += delta.reasoning_content;
    if (Array.isArray(delta.reasoning_details)) {
      delta.reasoning_details.forEach((item) => {
        if (!item) return;
        if (typeof item.text === 'string') out += item.text;
        else if (typeof item.summary === 'string') out += item.summary;
      });
    }
    return out;
  }

  function formatLiveThinkingSnippet(reasoningBuf) {
    if (!reasoningBuf) return 'Размышляю…';
    const cleaned = reasoningBuf
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*#_`>]/g, '')
      .trim();
    if (!cleaned) return 'Размышляю…';
    const lines = cleaned.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const last = lines[lines.length - 1] || cleaned;
    if (last.length <= 86) return last;
    return '…' + last.slice(-85).trim();
  }

  function buildChatApiEndpoint() {
    if (state.provider === 'direct') {
      const base = (state.apiKeys.customUrl || '').trim().replace(/\/+$/, '');
      if (!base) {
        return { error: 'Не указан Custom Endpoint URL. Откройте меню слева → «API ключи».' };
      }
      const url = /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
      return { url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };
    }

    const key = (state.apiKeys.openrouter || '').trim();
    if (!key) {
      return { error: 'Не задан OpenRouter Key. Откройте меню слева → «API ключи» и вставьте ключ.' };
    }
    return {
      url: `${OPENROUTER_API_BASE}/chat/completions`,
      apiKey: key,
      isOpenRouter: true
    };
  }

  function sanitizeTextForLlmHistory(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw;

    // 1. Strip any embedded data: URI with base64 payload (audio/wav, audio/mp3, image/*, application/*, etc.)
    s = s.replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[^,\s]*)?;base64,[A-Za-z0-9+/=_\-\r\n]+/gi, '');

    // 2. Strip standalone raw Base64 blobs (>= 512 chars) outside normal URLs
    s = s.replace(/\S{512,}/g, (token) => {
      if (/^https?:\/\//i.test(token)) return token;
      const compact = token.replace(/[\r\n]/g, '');
      if (compact.length >= 512 && /^[A-Za-z0-9+/=_-]+$/.test(compact)) {
        return '';
      }
      return token;
    });

    // 3. Strip null/control binary characters & replacement-char garbage runs
    s = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '');
    s = s.replace(/\uFFFD{3,}/g, '');

    return s.trim();
  }

  function extractStrictPlainText(val) {
    if (typeof val === 'string') return sanitizeTextForLlmHistory(val);
    if (Array.isArray(val)) {
      return sanitizeTextForLlmHistory(
        val
          .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n')
      );
    }
    return '';
  }

  function toCachedMultipartContent(text, skipSanitize = false) {
    return [
      {
        type: 'text',
        text: skipSanitize ? String(text) : sanitizeTextForLlmHistory(String(text)),
        cache_control: { type: 'ephemeral' }
      }
    ];
  }

  function countRequestMessagesChars(messages) {
    if (!Array.isArray(messages)) return 0;
    let total = 0;
    for (let i = 0; i < messages.length; i++) {
      const c = messages[i] && messages[i].content;
      if (typeof c === 'string') {
        total += c.length;
      } else if (Array.isArray(c)) {
        for (let j = 0; j < c.length; j++) {
          if (c[j] && c[j].type === 'text' && typeof c[j].text === 'string') {
            total += c[j].text.length;
          }
        }
      }
    }
    return total;
  }

  function buildChatRequestMessages(chat, excludeMsgId, enablePromptCaching = false) {
    const out = [];
    const devContextState = getActiveDevContextState();
    const hasDevContext = devContextState.enabled;

    // In Dev Patch Mode with at least one active In-AI file, bypass Persona & TTS speech tags
    // completely so patching instructions stay conflict-free and Prompt Caching prefix never invalidates.
    const generateSpeechTags = hasDevContext ? false : isPersonaTtsTagsActive();

    if (hasDevContext) {
      const devSysContent = buildDevPatchSystemContent(devContextState, enablePromptCaching);
      if (devSysContent) {
        out.push({ role: 'system', content: devSysContent });
      }
    } else {
      const activePersona = state.personas[state.activePersonaIndex];
      const baseInstructions = activePersona && typeof activePersona.instructions === 'string'
        ? sanitizeTextForLlmHistory(activePersona.instructions)
        : '';
      const sysInstructions = generateSpeechTags
        ? (baseInstructions ? `${baseInstructions}\n\n${TTS_SPEECH_MARKUP_SYSTEM_BLOCK}` : TTS_SPEECH_MARKUP_SYSTEM_BLOCK)
        : baseInstructions;
      if (sysInstructions) {
        out.push({ role: 'system', content: sysInstructions });
      }
    }

    // Strict allowlist: pure text + explicit user-uploaded attachments (image/pdf/text); zero STT/TTS audio blobs
    (chat.messages || []).forEach((m) => {
      if (!m || m.id === excludeMsgId || m.isError) return;
      if (m.role === 'user') {
        const txt = extractStrictPlainText(m.text);
        const atts = Array.isArray(m.attachments) ? m.attachments : [];
        if (atts.length === 0) {
          if (txt) out.push({ role: 'user', content: txt });
          return;
        }

        const parts = [];
        atts.forEach((att) => {
          if (!att) return;
          if (att.kind === 'text' && typeof att.textContent === 'string' && att.textContent.trim()) {
            const safeName = String(att.name || 'file.txt').replace(/[\r\n]/g, ' ');
            parts.push({
              type: 'text',
              text: `[Прикреплённый файл: ${safeName}]\n${att.textContent}`
            });
          }
        });
        if (txt) {
          parts.push({ type: 'text', text: txt });
        }
        atts.forEach((att) => {
          if (!att) return;
          if (att.kind === 'image' && typeof att.dataUrl === 'string' && /^data:image\//i.test(att.dataUrl)) {
            parts.push({
              type: 'image_url',
              image_url: { url: att.dataUrl }
            });
          } else if (att.kind === 'pdf' && typeof att.dataUrl === 'string' && /^data:application\/pdf/i.test(att.dataUrl)) {
            parts.push({
              type: 'file',
              file: {
                filename: String(att.name || 'document.pdf'),
                file_data: att.dataUrl
              }
            });
          }
        });

        if (parts.length > 0) {
          // If only text parts exist, collapse to a single string when possible
          const allText = parts.every((p) => p.type === 'text');
          if (allText) {
            out.push({ role: 'user', content: parts.map((p) => p.text).join('\n\n') });
          } else {
            out.push({ role: 'user', content: parts });
          }
        }
      } else if (m.role === 'assistant') {
        let rawAssistant = typeof m.plainText === 'string' ? m.plainText : '';
        if (rawAssistant && (m.devPatch || rawAssistant.includes('<<<SEARCH') || rawAssistant.includes('<<<FILE:'))) {
          const dpHist = extractDevPatchDisplayParts(rawAssistant, false);
          if (dpHist.hasAnyMarker) {
            const fileDesc = m.devPatch && Array.isArray(m.devPatch.slots) && m.devPatch.slots.length > 0
              ? m.devPatch.slots.map((s) => s.fileName).join(', ')
              : (m.devPatch && m.devPatch.fileName) || 'file';
            const summaryLine = m.devPatch
              ? (m.devPatch.status === 'ok'
                ? `[Patch applied: ${m.devPatch.applied}/${m.devPatch.total} blocks on ${fileDesc}]`
                : `[Patch failed: ${m.devPatch.error || 'error'}]`)
              : '[Patch blocks omitted; latest file(s) are in system context]';
            rawAssistant = dpHist.cleanComment ? `${dpHist.cleanComment}\n\n${summaryLine}` : summaryLine;
          }
        }
        let txt = extractStrictPlainText(rawAssistant);
        // When tag generation is OFF, strip tags from assistant history to prevent few-shot inertia
        if (txt && !generateSpeechTags) {
          txt = stripTtsTagsOutsideCode(txt, false);
        }
        if (txt) out.push({ role: 'assistant', content: txt });
      }
    });

    // OpenRouter Prompt Caching (Anthropic / Google Gemini explicit breakpoints):
    // Breakpoint 1: static system prompt (keeps persona cached across turns & edits)
    // Breakpoint 2: rolling last historical message right before the new user turn
    if (enablePromptCaching && out.length > 0) {
      if (out[0].role === 'system' && typeof out[0].content === 'string' && out[0].content.length >= 256) {
        out[0] = {
          role: 'system',
          content: toCachedMultipartContent(out[0].content, hasDevContext)
        };
      }

      // Place rolling cache breakpoint on the message immediately preceding the latest user turn
      const lastIdx = out.length - 1;
      const historyIdx = lastIdx >= 1 && out[lastIdx].role === 'user' ? lastIdx - 1 : -1;
      if (historyIdx >= 0 && out[historyIdx].role !== 'system') {
        if (typeof out[historyIdx].content === 'string') {
          out[historyIdx] = {
            role: out[historyIdx].role,
            content: toCachedMultipartContent(out[historyIdx].content)
          };
        } else if (Array.isArray(out[historyIdx].content) && out[historyIdx].content.length > 0) {
          const clonedParts = out[historyIdx].content.map((p) => Object.assign({}, p));
          let targetPartIdx = -1;
          for (let k = clonedParts.length - 1; k >= 0; k--) {
            if (clonedParts[k].type === 'text') {
              targetPartIdx = k;
              break;
            }
          }
          if (targetPartIdx === -1) targetPartIdx = clonedParts.length - 1;
          clonedParts[targetPartIdx].cache_control = { type: 'ephemeral' };
          out[historyIdx] = {
            role: out[historyIdx].role,
            content: clonedParts
          };
        }
      }
    }

    return out;
  }

  function mergeStreamUsage(prev, next) {
    if (!next || typeof next !== 'object') return prev;
    if (!prev) return Object.assign({}, next);
    const merged = Object.assign({}, prev, next);
    if (prev.prompt_tokens_details || next.prompt_tokens_details) {
      merged.prompt_tokens_details = Object.assign(
        {},
        prev.prompt_tokens_details || {},
        next.prompt_tokens_details || {}
      );
    }
    if (prev.input_tokens_details || next.input_tokens_details) {
      merged.input_tokens_details = Object.assign(
        {},
        prev.input_tokens_details || {},
        next.input_tokens_details || {}
      );
    }
    if (prev.completion_tokens_details || next.completion_tokens_details) {
      merged.completion_tokens_details = Object.assign(
        {},
        prev.completion_tokens_details || {},
        next.completion_tokens_details || {}
      );
    }
    return merged;
  }

  function extractCachedTokensFromUsage(usage) {
    if (!usage || typeof usage !== 'object') {
      return { cachedTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0 };
    }
    const details = usage.prompt_tokens_details || usage.input_tokens_details || {};
    const compDetails = usage.completion_tokens_details || usage.output_tokens_details || {};
    const rawCached =
      details.cached_tokens !== undefined ? details.cached_tokens :
      (usage.cache_read_input_tokens !== undefined ? usage.cache_read_input_tokens : usage.cached_tokens);
    const rawWrite =
      details.cache_write_tokens !== undefined ? details.cache_write_tokens :
      usage.cache_creation_input_tokens;
    const rawReasoning =
      compDetails.reasoning_tokens !== undefined ? compDetails.reasoning_tokens :
      usage.reasoning_tokens;

    return {
      cachedTokens: Math.max(0, Number(rawCached) || 0),
      cacheWriteTokens: Math.max(0, Number(rawWrite) || 0),
      reasoningTokens: Math.max(0, Number(rawReasoning) || 0)
    };
  }

  function isCacheControlRejectionError(status, detail) {
    if (status !== 400 && status !== 422) return false;
    const lower = String(detail || '').toLowerCase();
    return (
      lower.includes('cache_control') ||
      lower.includes('cache control') ||
      lower.includes('ephemeral') ||
      (lower.includes('content') && lower.includes('must be a string'))
    );
  }

  function learnFromReasoningApiError(modelObj, sentThinking, rawDetail) {
    if (!modelObj || !modelObj.id || !rawDetail) return null;
    const lower = String(rawDetail).toLowerCase();

    const isMandatoryErr =
      (lower.includes('reasoning') && (lower.includes('mandatory') || lower.includes('cannot be disabled') || lower.includes('required'))) ||
      (lower.includes('thinking') && (lower.includes('mandatory') || lower.includes('cannot be disabled')));

    if (isMandatoryErr) {
      const curLevels = Array.isArray(modelObj.thinkingLevels) ? modelObj.thinkingLevels.slice() : ['minimal', 'low', 'medium', 'high'];
      let nextLevels = curLevels.filter((l) => l !== 'none');
      if (sentThinking === 'minimal') {
        nextLevels = nextLevels.filter((l) => l !== 'minimal');
      }
      if (nextLevels.length === 0) nextLevels = ['low', 'medium', 'high'];
      saveModelCapsOverride(modelObj.id, { supportsReasoning: true, thinkingLevels: nextLevels });
      const newObj = ALL_THINKING_LEVELS.find((t) => t.id === state.thinking) || { label: state.thinking };
      return `Для модели ${modelObj.label} Thinking обязателен — недоступная опция скрыта из списка, уровень переключён на ${newObj.label}. Повторите запрос.\n(${rawDetail})`;
    }

    const isUnsupportedReasoningErr =
      (lower.includes('reasoning') && (lower.includes('not supported') || lower.includes('does not support') || lower.includes('unsupported'))) &&
      !lower.includes('effort');

    if (isUnsupportedReasoningErr) {
      saveModelCapsOverride(modelObj.id, { supportsReasoning: false, thinkingLevels: ['none'] });
      return `Модель ${modelObj.label} не поддерживает Thinking — опция отключена автоматически. Повторите запрос.\n(${rawDetail})`;
    }

    const isEffortErr =
      (lower.includes('reasoning') || lower.includes('effort') || lower.includes('thinking')) &&
      (lower.includes('invalid') || lower.includes('unsupported') || lower.includes('not supported') || lower.includes('must be') || lower.includes('allowed') || lower.includes('expected'));

    if (isEffortErr && sentThinking) {
      // Try extracting explicit allowed effort names if error lists them
      let nextLevels = [];
      const enumTailMatch = lower.match(/(?:expected|one of|allowed|supported|valid)[^.\n]*/);
      if (enumTailMatch) {
        const segment = enumTailMatch[0];
        nextLevels = VALID_EFFORT_ORDER.filter((lvl) => new RegExp(`\\b${lvl}\\b`).test(segment));
      }
      if (nextLevels.length === 0) {
        const curLevels = Array.isArray(modelObj.thinkingLevels) ? modelObj.thinkingLevels.slice() : ['low', 'medium', 'high'];
        nextLevels = curLevels.filter((l) => l !== sentThinking);
      }
      if (nextLevels.length === 0) nextLevels = ['low', 'medium', 'high'];
      saveModelCapsOverride(modelObj.id, { supportsReasoning: true, thinkingLevels: nextLevels });
      const newObj = ALL_THINKING_LEVELS.find((t) => t.id === state.thinking) || { label: state.thinking };
      return `Уровень Thinking «${sentThinking}» недоступен для модели ${modelObj.label} — опция скрыта, переключено на ${newObj.label}. Повторите запрос.\n(${rawDetail})`;
    }

    return null;
  }

  function formatApiErrorForChat(status, rawDetail, usingFlex, modelLabel) {
    const detail = String(rawDetail || '').trim();
    const lower = detail.toLowerCase();

    if (usingFlex) {
      const looksLikeFlexRejection =
        status === 400 ||
        status === 404 ||
        status === 422 ||
        lower.includes('flex') ||
        lower.includes('service_tier') ||
        lower.includes('service tier') ||
        lower.includes('tier') ||
        lower.includes('no endpoints found') ||
        lower.includes('no allowed providers') ||
        lower.includes('unsupported') ||
        lower.includes('not supported');

      if (looksLikeFlexRejection) {
        const suffix = detail ? `\n(${detail})` : '';
        return `Режим Flex недоступен для модели ${modelLabel}. Отключите Flex в меню модели и повторите запрос.${suffix}`;
      }
    }

    if (status === 401) {
      return 'Неверный API ключ (401). Проверьте OpenRouter Key в меню слева.';
    }
    if (status === 402) {
      return 'Недостаточно средств на балансе OpenRouter (402).';
    }
    if (status === 429) {
      return `Превышен лимит запросов (429).${detail ? ' ' + detail : ''}`;
    }

    return `Ошибка API${status ? ` (${status})` : ''}: ${detail || 'не удалось получить ответ.'}`;
  }

  function setAssistantError(chat, aiMsg, errorText) {
    aiMsg.liveThinking = null;
    aiMsg.streaming = false;
    aiMsg.isError = true;
    aiMsg.plainText = errorText;
    aiMsg.html = `<div class="msg-error-card">${escapeHtml(errorText).replace(/\n/g, '<br>')}</div>`;
    persistChat(chat);
  }

  async function parseResponseErrorText(resp) {
    try {
      const raw = await resp.text();
      if (!raw) return resp.statusText || '';
      try {
        const j = JSON.parse(raw);
        if (j && j.error) {
          const msg = j.error.message || '';
          const metaRaw = j.error.metadata && j.error.metadata.raw ? String(j.error.metadata.raw) : '';
          if (metaRaw && metaRaw !== msg) {
            return msg ? `${msg} — ${metaRaw}` : metaRaw;
          }
          if (msg) return msg;
        }
        if (j && j.message) return String(j.message);
      } catch (_) {}
      return raw.slice(0, 320);
    } catch (_) {
      return resp.statusText || '';
    }
  }

  function startInlineUserEdit(msgId) {
    if (state.micState !== 'idle') return;
    const chat = getActiveChat();
    if (!chat) return;
    const msg = chat.messages.find((m) => m.id === msgId && m.role === 'user');
    if (!msg) return;
    closePopover();
    setBottomPanel(null);
    msg.collapsed = false;
    state.editingMsgId = msg.id;
    state.editingMsgDraft = msg.text || '';
    renderFeed();
  }

  function cancelInlineUserEdit() {
    if (!state.editingMsgId) return;
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    renderFeed();
  }

  async function submitInlineUserEdit(msgId) {
    if (state.micState !== 'idle') return;
    const chat = getActiveChat();
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === msgId && m.role === 'user');
    if (idx === -1) {
      cancelInlineUserEdit();
      return;
    }

    const newText = String(state.editingMsgDraft || '').trim();
    if (!newText) {
      showToast('Сообщение не может быть пустым');
      return;
    }

    if (state.autoTts) {
      unlockAudioSyncInUserGesture(true);
    }

    closePopover();
    setBottomPanel(null);
    stopActivePlayback();
    abortGeneration(false, true);

    const now = new Date();
    const targetMsg = chat.messages[idx];
    targetMsg.text = newText;
    targetMsg.timestamp = formatCompactTimestamp(now);
    targetMsg.collapsed = false;

    if (idx === 0) {
      chat.title = newText.slice(0, 32) + (newText.length > 32 ? '…' : '');
    }
    chat.date = `Сегодня · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    chat.messages = chat.messages.slice(0, idx + 1);

    state.editingMsgId = null;
    state.editingMsgDraft = '';
    persistChat(chat);

    await runAssistantCompletion(chat);
  }

  async function retryFromUserMessage(msgId) {
    if (state.micState !== 'idle') return;
    const chat = getActiveChat();
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === msgId && m.role === 'user');
    if (idx === -1) return;

    if (state.autoTts) {
      unlockAudioSyncInUserGesture(true);
    }

    closePopover();
    setBottomPanel(null);
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    stopActivePlayback();
    abortGeneration(false, true);

    const now = new Date();
    chat.date = `Сегодня · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    chat.messages = chat.messages.slice(0, idx + 1);
    persistChat(chat);

    await runAssistantCompletion(chat);
  }

  async function retryAssistantMessage(msgId) {
    if (state.micState !== 'idle') return;
    const chat = getActiveChat();
    if (!chat) return;
    const idx = chat.messages.findIndex((m) => m.id === msgId && m.role === 'assistant');
    if (idx === -1) return;

    const hasUserBefore = chat.messages.slice(0, idx).some(
      (m) => m && m.role === 'user' && ((m.text || '').trim() || (Array.isArray(m.attachments) && m.attachments.length > 0))
    );
    if (!hasUserBefore) {
      showToast('Нет исходного сообщения пользователя');
      return;
    }

    if (state.autoTts) {
      unlockAudioSyncInUserGesture(true);
    }

    closePopover();
    setBottomPanel(null);
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    stopActivePlayback();
    abortGeneration(false, true);

    const now = new Date();
    chat.date = `Сегодня · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    chat.messages = chat.messages.slice(0, idx);
    persistChat(chat);

    await runAssistantCompletion(chat);
  }

  async function handleSendOrStop() {
    // Tapping Send during audio recording stops recording, runs STT, and immediately sends the result
    if (state.micState === 'recording') {
      stopMicAndTranscribe(true);
      return;
    }
    if (state.micState !== 'idle') return;
    if (state.generatingMsgId) {
      abortGeneration(true, true);
      return;
    }

    const text = chatInput.value.trim();
    const attachments = state.pendingAttachments.slice();
    if (!text && attachments.length === 0) return;

    // Unlock iOS Safari single <audio> synchronously inside Send tap when Auto TTS is enabled
    if (state.autoTts) {
      unlockAudioSyncInUserGesture(true);
    }

    setBottomPanel(null);
    closePopover();
    state.editingMsgId = null;
    state.editingMsgDraft = '';

    let chat = getActiveChat();
    if (!chat) {
      chat = createNewChatObject();
      state.chats.unshift(chat);
      sortChatsPinnedFirst();
      state.activeChatId = chat.id;
      persistSettings();
    }

    const now = new Date();
    if (chat.messages.length === 0) {
      if (text) {
        chat.title = text.slice(0, 32) + (text.length > 32 ? '…' : '');
      } else if (attachments.length > 0) {
        const firstAtt = attachments[0];
        const fallbackTitle = firstAtt.kind === 'image' ? `Фото: ${firstAtt.name}` : `Файл: ${firstAtt.name}`;
        chat.title = fallbackTitle.slice(0, 32) + (fallbackTitle.length > 32 ? '…' : '');
      }
    }
    chat.date = `Сегодня · ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    chat.messages.push({
      id: 'u-' + Date.now(),
      role: 'user',
      timestamp: formatCompactTimestamp(now),
      collapsed: false,
      text,
      attachments: attachments.length > 0 ? attachments : undefined
    });
    persistChat(chat);

    chatInput.value = '';
    state.pendingAttachments = [];
    renderAttachTray();
    updateComposerLayout();

    await runAssistantCompletion(chat);
  }

  async function runAssistantCompletion(chat) {
    if (!chat) return;
    const curModel = getCurrentModelObj();
    const capturedModelId = curModel ? curModel.id : state.modelId;
    const capturedModelLabel = curModel ? curModel.label : state.modelLabel;
    const availableLevels = getAvailableThinkingLevels(curModel);
    const capturedThinking = state.thinking;
    const usingFlex = state.provider === 'openrouter' && Boolean(curModel && curModel.supportsFlex) && Boolean(state.flexEnabled);
    const devPatchArmed = getActiveDevContextState().enabled;

    const aiId = 'a-' + (Date.now() + 1);
    const aiMsg = {
      id: aiId,
      role: 'assistant',
      model: capturedModelLabel,
      timestamp: formatCompactTimestamp(new Date()),
      collapsed: false,
      liveThinking: state.thinking !== 'none' ? 'Размышляю…' : 'Подключение…',
      streaming: false,
      isError: false,
      plainText: '',
      html: '',
      images: [],
      citations: []
    };

    const appendUniqueAiImage = (url, alt = '') => {
      const cleanUrl = String(url || '').trim();
      if (!cleanUrl || !isSafeRenderImageUrl(cleanUrl)) return false;
      if (aiMsg.images.some((im) => im.url === cleanUrl)) return false;
      aiMsg.images.push({ url: cleanUrl, alt: String(alt || 'Изображение') });
      return true;
    };

    const appendUniqueCitation = (url, title = '') => {
      const cleanUrl = String(url || '').trim();
      if (!/^https?:\/\//i.test(cleanUrl)) return;
      if (aiMsg.citations.some((c) => c.url === cleanUrl)) return;
      aiMsg.citations.push({ url: cleanUrl, title: String(title || '').trim() });
    };

    const collectMultimodalFromObj = (obj) => {
      let textOut = '';
      let addedImg = false;
      if (!obj || typeof obj !== 'object') return { textOut, addedImg };

      if (typeof obj.content === 'string') {
        textOut += obj.content;
      } else if (Array.isArray(obj.content)) {
        obj.content.forEach((part) => {
          if (!part) return;
          if (typeof part === 'string') {
            textOut += part;
          } else if (part.type === 'text' && typeof part.text === 'string') {
            textOut += part.text;
          } else if (part.type === 'image_url' && part.image_url && part.image_url.url) {
            if (appendUniqueAiImage(part.image_url.url, part.alt || '')) addedImg = true;
          } else if (part.type === 'image' && (part.url || part.data)) {
            const u = part.url || `data:${part.mime_type || 'image/png'};base64,${part.data}`;
            if (appendUniqueAiImage(u, part.alt || '')) addedImg = true;
          }
        });
      }

      if (Array.isArray(obj.images)) {
        obj.images.forEach((item) => {
          if (!item) return;
          if (typeof item === 'string') {
            if (appendUniqueAiImage(item, '')) addedImg = true;
          } else if (item.image_url && item.image_url.url) {
            if (appendUniqueAiImage(item.image_url.url, item.alt || '')) addedImg = true;
          } else if (item.url) {
            if (appendUniqueAiImage(item.url, item.alt || '')) addedImg = true;
          } else if (item.b64_json) {
            const mime = item.mime_type || 'image/png';
            if (appendUniqueAiImage(`data:${mime};base64,${item.b64_json}`, item.alt || '')) addedImg = true;
          }
        });
      }

      if (Array.isArray(obj.annotations)) {
        obj.annotations.forEach((ann) => {
          if (!ann) return;
          if (ann.type === 'url_citation' && ann.url_citation && ann.url_citation.url) {
            appendUniqueCitation(ann.url_citation.url, ann.url_citation.title || '');
          } else if (ann.url) {
            appendUniqueCitation(ann.url, ann.title || '');
          }
        });
      }

      return { textOut, addedImg };
    };

    const collectTopLevelCitations = (payloadObj) => {
      if (!payloadObj || typeof payloadObj !== 'object') return;
      if (Array.isArray(payloadObj.citations)) {
        payloadObj.citations.forEach((cit) => {
          if (typeof cit === 'string') appendUniqueCitation(cit, '');
          else if (cit && cit.url) appendUniqueCitation(cit.url, cit.title || '');
        });
      }
    };

    chat.messages.push(aiMsg);

    const endpoint = buildChatApiEndpoint();
    if (endpoint.error) {
      setAssistantError(chat, aiMsg, endpoint.error);
      syncSendButton();
      renderFeed(true);
      return;
    }

    const controller = new AbortController();
    state.abortController = controller;
    state.generatingMsgId = aiId;
    state.generatingChatId = chat.id;
    syncSendButton();
    renderFeed(true);

    const usePromptCaching = Boolean(endpoint.isOpenRouter) && (!curModel || curModel.supportsPromptCaching !== false);

    const outgoingMessages = buildChatRequestMessages(chat, aiId, usePromptCaching);
    const sentPayloadChars = countRequestMessagesChars(outgoingMessages);

    const requestBody = {
      model: capturedModelId,
      messages: outgoingMessages,
      stream: true,
      stream_options: { include_usage: true }
    };

    if (endpoint.isOpenRouter) {
      // OpenRouter native flag to always include cached_tokens + exact discounted cost in SSE usage
      requestBody.usage = { include: true };
      // Stable per-chat identifier helps OpenRouter sticky-route to the same provider/replica for cache hits
      if (chat && chat.id) {
        requestBody.user = String(chat.id).slice(0, 128);
      }
    }

    if (curModel && curModel.supportsReasoning) {
      if (state.thinking === 'none' && availableLevels.some((l) => l.id === 'none')) {
        requestBody.reasoning = { enabled: false };
      } else if (state.thinking !== 'none') {
        requestBody.reasoning = { effort: state.thinking };
      }
    }

    if (usingFlex) {
      requestBody.service_tier = 'flex';
    }

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream'
    };
    if (endpoint.apiKey) {
      headers.Authorization = `Bearer ${endpoint.apiKey}`;
    }
    if (endpoint.isOpenRouter) {
      headers['HTTP-Referer'] = window.location.origin || 'https://localhost';
      headers['X-Title'] = 'OpenRouter PWA';
    }

    let reasoningBuffer = '';
    let finalUsage = null;
    let streamError = null;

    try {
      let resp = await fetch(endpoint.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });

      captureRateLimitHeaders(resp.headers, capturedModelId);

      if (!resp.ok) {
        let detail = await parseResponseErrorText(resp);
        if (state.generatingMsgId !== aiId) return;

        // Safe auto-fallback if a specific model/endpoint rejects explicit cache_control blocks
        if (usePromptCaching && isCacheControlRejectionError(resp.status, detail)) {
          saveModelCapsOverride(capturedModelId, { supportsPromptCaching: false });
          requestBody.messages = buildChatRequestMessages(chat, aiId, false);
          resp = await fetch(endpoint.url, {
            method: 'POST',
            headers,
            body: JSON.stringify(requestBody),
            signal: controller.signal
          });
          captureRateLimitHeaders(resp.headers, capturedModelId);
          if (!resp.ok) {
            detail = await parseResponseErrorText(resp);
            if (state.generatingMsgId !== aiId) return;
          }
        }

        if (!resp.ok) {
          const learnedMsg = (resp.status === 400 || resp.status === 422)
            ? learnFromReasoningApiError(curModel, capturedThinking, detail)
            : null;
          setAssistantError(chat, aiMsg, learnedMsg || formatApiErrorForChat(resp.status, detail, usingFlex, capturedModelLabel));
          return;
        }
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();

      // Fallback if provider returned non-streaming JSON response
      if (contentType.includes('application/json') || !resp.body || !resp.body.getReader) {
        const data = await resp.json();
        if (state.generatingMsgId !== aiId) return;
        if (data && data.error) {
          const msg = data.error.message || JSON.stringify(data.error);
          setAssistantError(chat, aiMsg, formatApiErrorForChat(data.error.code || 0, msg, usingFlex, capturedModelLabel));
          return;
        }
        collectTopLevelCitations(data);
        const choice = data && data.choices && data.choices[0];
        const extracted = collectMultimodalFromObj(choice && choice.message);
        const content = extracted.textOut;
        if (data && data.usage) finalUsage = mergeStreamUsage(finalUsage, data.usage);
        aiMsg.liveThinking = null;
        aiMsg.streaming = false;
        aiMsg.plainText = content;
        if (devPatchArmed) {
          await processDevPatchResponse(aiMsg, true);
        }
        const dpFinalJson = extractDevPatchDisplayParts(aiMsg.plainText, false);
        aiMsg.html = renderMarkdownToHtml(dpFinalJson.hasAnyMarker ? dpFinalJson.cleanComment : aiMsg.plainText, false);
        persistChat(chat);
      } else {
        const reader = resp.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let sseBuffer = '';

        const processSseLine = (rawLine) => {
          const line = rawLine.trim();
          if (!line || line.startsWith(':')) return;
          if (!line.startsWith('data:')) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') return;

          let parsed;
          try {
            parsed = JSON.parse(dataStr);
          } catch (_) {
            return;
          }

          if (parsed && parsed.error) {
            const errMsg = parsed.error.message || (parsed.error.metadata && parsed.error.metadata.raw) || 'Ошибка потока';
            streamError = { code: parsed.error.code || 0, message: errMsg };
            return;
          }

          if (parsed && parsed.usage) {
            finalUsage = mergeStreamUsage(finalUsage, parsed.usage);
          }
          collectTopLevelCitations(parsed);

          const choice = parsed && parsed.choices && parsed.choices[0];
          if (!choice) return;
          const delta = choice.delta || choice.message || {};

          const reasoningChunk = extractReasoningDelta(delta);
          if (reasoningChunk && !aiMsg.plainText && aiMsg.images.length === 0) {
            reasoningBuffer += reasoningChunk;
            aiMsg.liveThinking = formatLiveThinkingSnippet(reasoningBuffer);
            scheduleStreamDOMUpdate(aiMsg);
          }

          const { textOut: contentChunk, addedImg } = collectMultimodalFromObj(delta);
          if (contentChunk || addedImg) {
            if (aiMsg.liveThinking !== null) {
              aiMsg.liveThinking = null;
            }
            aiMsg.streaming = true;
            if (contentChunk) aiMsg.plainText += contentChunk;
            scheduleStreamDOMUpdate(aiMsg);
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (state.generatingMsgId !== aiId) {
            try { await reader.cancel(); } catch (_) {}
            return;
          }
          if (done) break;

          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split('\n');
          sseBuffer = lines.pop() || '';

          for (let i = 0; i < lines.length; i++) {
            processSseLine(lines[i]);
            if (streamError) break;
          }
          if (streamError) {
            try { await reader.cancel(); } catch (_) {}
            break;
          }
        }

        if (!streamError && sseBuffer.trim()) {
          processSseLine(sseBuffer);
        }

        if (state.generatingMsgId !== aiId) return;

        if (streamError) {
          if (aiMsg.plainText.trim()) {
            aiMsg.plainText += `\n\n[${formatApiErrorForChat(streamError.code, streamError.message, usingFlex, capturedModelLabel)}]`;
            aiMsg.liveThinking = null;
            aiMsg.streaming = false;
            aiMsg.html = renderMarkdownToHtml(aiMsg.plainText, false);
            persistChat(chat);
          } else {
            setAssistantError(chat, aiMsg, formatApiErrorForChat(streamError.code, streamError.message, usingFlex, capturedModelLabel));
          }
        } else {
          aiMsg.liveThinking = null;
          aiMsg.streaming = false;
          if (!aiMsg.plainText.trim() && aiMsg.images.length === 0) {
            setAssistantError(chat, aiMsg, 'Модель вернула пустой ответ.');
          } else {
            if (devPatchArmed) {
              await processDevPatchResponse(aiMsg, true);
            }
            const dpFinalSse = extractDevPatchDisplayParts(aiMsg.plainText, false);
            aiMsg.html = renderMarkdownToHtml(dpFinalSse.hasAnyMarker ? dpFinalSse.cleanComment : aiMsg.plainText, false);
            persistChat(chat);
          }
        }
      }

      // Log usage (including cached_tokens & discounted cost) into 24h IndexedDB store + message metadata
      if (!aiMsg.isError && curModel) {
        const promptTok = Number(finalUsage && finalUsage.prompt_tokens) || 0;
        const compTok = Number(finalUsage && finalUsage.completion_tokens) || 0;
        const totalTok = Number(finalUsage && finalUsage.total_tokens) || (promptTok + compTok);
        const { cachedTokens, cacheWriteTokens, reasoningTokens } = extractCachedTokensFromUsage(finalUsage);
        const uncachedPromptTok = Math.max(0, promptTok - cachedTokens);

        let costUsd = 0;
        if (finalUsage && typeof finalUsage.cost === 'number') {
          costUsd = finalUsage.cost;
        } else if (curModel.pricing) {
          const pPrice = curModel.pricing.prompt || 0;
          const cPrice = curModel.pricing.completion || 0;
          const readPrice = typeof curModel.pricing.cacheRead === 'number' && curModel.pricing.cacheRead >= 0
            ? curModel.pricing.cacheRead
            : pPrice * 0.1;
          const writePrice = typeof curModel.pricing.cacheWrite === 'number' && curModel.pricing.cacheWrite > 0
            ? curModel.pricing.cacheWrite
            : 0;
          costUsd =
            uncachedPromptTok * pPrice +
            cachedTokens * readPrice +
            cacheWriteTokens * writePrice +
            compTok * cPrice;
        }

        if (promptTok > 0 || compTok > 0) {
          aiMsg.usage = {
            promptTokens: promptTok,
            completionTokens: compTok,
            reasoningTokens,
            cachedTokens,
            cacheWriteTokens,
            sentChars: sentPayloadChars,
            cost: costUsd
          };
          persistChat(chat);
        }

        recordUsageEntry({
          type: 'chat',
          modelId: capturedModelId,
          modelLabel: capturedModelLabel,
          tokens: totalTok,
          promptTokens: promptTok,
          completionTokens: compTok,
          cachedTokens,
          cacheWriteTokens,
          cost: costUsd,
          isFree: Boolean(curModel.isFree)
        });
        scheduleBalanceRefreshAfterRequest();
      }
    } catch (err) {
      if (state.generatingMsgId !== aiId || (err && err.name === 'AbortError')) {
        return;
      }
      const errMsg = err && err.message ? err.message : 'Сбой сети';
      if (aiMsg.plainText.trim()) {
        aiMsg.liveThinking = null;
        aiMsg.streaming = false;
        aiMsg.plainText += `\n\n[Соединение прервано: ${errMsg}]`;
        aiMsg.html = renderMarkdownToHtml(aiMsg.plainText, false);
        persistChat(chat);
      } else {
        setAssistantError(chat, aiMsg, `Ошибка соединения: ${errMsg}`);
      }
    } finally {
      if (state.generatingMsgId === aiId) {
        if (state.streamRafId) {
          cancelAnimationFrame(state.streamRafId);
          state.streamRafId = null;
        }
        state.abortController = null;
        state.generatingMsgId = null;
        state.generatingChatId = null;
        syncSendButton();

        const isNearBottom = (chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight) < 120;
        if (state.activeChatId === chat.id) {
          renderFeed(isNearBottom);
        }

        if (!aiMsg.isError && aiMsg.plainText && state.autoTts && state.micState === 'idle') {
          togglePlayback(aiId, false);
        }
      }
    }
  }

  sendBtn.addEventListener('click', handleSendOrStop);

  /* =========================================================================
     5. LEFT DRAWER: API KEYS PERSISTENCE, SILENT SWITCH, SWIPE-SELECT, PIN
     ========================================================================= */
  let keyReloadTimer = null;
  let lastFetchedOrKey = '';

  function syncDrawerSettingsUI() {
    document.querySelectorAll('#providerSwitch .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.provider === state.provider);
    });
    if (orKeyInput && orKeyInput.value !== state.apiKeys.openrouter) {
      orKeyInput.value = state.apiKeys.openrouter || '';
    }
    if (customUrlInput && customUrlInput.value !== state.apiKeys.customUrl) {
      customUrlInput.value = state.apiKeys.customUrl || '';
    }
    if (elevenKeyInput && elevenKeyInput.value !== state.apiKeys.elevenlabs) {
      elevenKeyInput.value = state.apiKeys.elevenlabs || '';
    }
  }

  function handleOrKeyChange(immediateFetch = false) {
    const val = (orKeyInput.value || '').trim();
    state.apiKeys.openrouter = val;
    persistSettings(immediateFetch);

    clearTimeout(keyReloadTimer);
    if (val === lastFetchedOrKey) return;

    const triggerFetch = () => {
      lastFetchedOrKey = state.apiKeys.openrouter;
      fetchGeminiModelsFromOpenRouter(false);
      fetchOpenRouterBalance(false);
      fetchOpenRouterTtsModels();
    };

    if (immediateFetch) {
      triggerFetch();
    } else {
      keyReloadTimer = setTimeout(triggerFetch, 700);
    }
  }

  if (orKeyInput) {
    orKeyInput.addEventListener('input', () => handleOrKeyChange(false));
    orKeyInput.addEventListener('change', () => handleOrKeyChange(true));
    orKeyInput.addEventListener('blur', () => handleOrKeyChange(true));
  }

  if (customUrlInput) {
    customUrlInput.addEventListener('input', () => {
      state.apiKeys.customUrl = (customUrlInput.value || '').trim();
      persistSettings(false);
    });
    customUrlInput.addEventListener('change', () => {
      state.apiKeys.customUrl = (customUrlInput.value || '').trim();
      persistSettings(true);
    });
  }

  if (elevenKeyInput) {
    elevenKeyInput.addEventListener('input', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(false);
    });
    elevenKeyInput.addEventListener('change', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(true);
      fetchElevenLabsByokVoices();
    });
    elevenKeyInput.addEventListener('blur', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(true);
      fetchElevenLabsByokVoices();
    });
  }

  function createNewChatObject() {
    return {
      id: 'chat-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      title: 'Новый чат',
      date: 'Только что',
      pinned: false,
      order: state.nextOrder--,
      messages: []
    };
  }

  document.getElementById('btn-new-chat').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    closePopover();
    closeContextMenu();
    setBottomPanel(null);
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    stopActivePlayback();
    abortGeneration(false, true);
    const existingEmpty = state.chats.find((c) => c.messages.length === 0);
    if (existingEmpty) {
      state.activeChatId = existingEmpty.id;
    } else {
      const fresh = createNewChatObject();
      state.chats.unshift(fresh);
      sortChatsPinnedFirst();
      state.activeChatId = fresh.id;
      persistChat(fresh);
    }
    persistSettings();
    renderFeed();
    showToast('Открыт новый чат');
  });

  function openDrawer() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeContextMenu();
    setBottomPanel(null);
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();
    document.body.classList.add('drawer-open');
    drawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    syncDrawerSettingsUI();
    syncBalanceButtonUI();
    renderDevToolsUI();
    if (state.balanceAccordionOpen) {
      renderStatsPanelContent();
      fetchOpenRouterBalance(false);
      startStatsTickTimer();
    }
    renderChatList();
  }

  function closeDrawer() {
    stopStatsTickTimer();
    endDragSelect();
    closeContextMenu();
    state.renamingChatId = null;
    document.body.classList.remove('drawer-open');
    drawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
  }

  document.getElementById('btn-menu').addEventListener('click', openDrawer);
  document.getElementById('closeDrawerBtn').addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);

  document.querySelectorAll('#providerSwitch .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      document.querySelectorAll('#providerSwitch .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.provider = btn.dataset.provider;
      persistSettings(true);
    });
  });

  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  apiAccordionBtn.addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    const isOpen = apiAccordionBtn.classList.toggle('open');
    apiAccordionCollapse.classList.toggle('open', isOpen);
    apiAccordionBtn.setAttribute('aria-expanded', String(isOpen));
  });

  if (balanceAccordionBtn && balanceAccordionCollapse) {
    balanceAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = balanceAccordionBtn.classList.toggle('open');
      balanceAccordionCollapse.classList.toggle('open', isOpen);
      balanceAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.balanceAccordionOpen = isOpen;
      if (isOpen) {
        renderStatsPanelContent();
        fetchOpenRouterBalance(false);
        startStatsTickTimer();
      } else {
        stopStatsTickTimer();
      }
    });
  }

  document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const inp = document.getElementById(btn.dataset.togglePw);
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  });

  function syncBulkToolbarUI() {
    const count = state.selectedChatIds.size;
    selCountBadge.textContent = String(count);
    selCountBadge.classList.toggle('visible', count > 0);
    bulkDeleteBtn.classList.toggle('has-selection', count > 0);
  }

  function applyChatSelection(chatId, shouldSelect) {
    if (!chatId) return;
    const already = state.selectedChatIds.has(chatId);
    if (already === shouldSelect) return;

    if (shouldSelect) state.selectedChatIds.add(chatId);
    else state.selectedChatIds.delete(chatId);

    const rowEl = chatListEl.querySelector(`.chat-item[data-chat-id="${chatId}"]`);
    if (rowEl) {
      rowEl.classList.toggle('selected', shouldSelect);
      const checkCol = rowEl.querySelector('.chat-check-col');
      if (checkCol) checkCol.setAttribute('aria-checked', String(shouldSelect));
    }
    syncBulkToolbarUI();
  }

  bulkDeleteBtn.addEventListener('click', () => {
    if (state.micState !== 'idle' || state.selectedChatIds.size === 0) return;

    closeContextMenu();
    const idsToDelete = Array.from(state.selectedChatIds);
    const removedCount = idsToDelete.length;
    const activeWasDeleted = state.selectedChatIds.has(state.activeChatId);

    state.chats = state.chats.filter((c) => !state.selectedChatIds.has(c.id));
    state.selectedChatIds.clear();
    idbDeleteMany('chats', idsToDelete);

    if (activeWasDeleted) {
      stopActivePlayback();
      abortGeneration(false, true);
      if (state.chats.length === 0) {
        const fresh = createNewChatObject();
        state.chats.push(fresh);
        state.activeChatId = fresh.id;
        persistChat(fresh);
      } else {
        state.activeChatId = state.chats[0].id;
      }
      persistSettings();
      renderFeed();
    }

    renderChatList();
    showToast(`Удалено: ${pluralChats(removedCount)}`);
  });

  document.getElementById('selectAllBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    state.chats.forEach((c) => applyChatSelection(c.id, true));
  });

  document.getElementById('deselectAllBtn').addEventListener('click', () => {
    if (state.micState !== 'idle') return;
    Array.from(state.selectedChatIds).forEach((id) => applyChatSelection(id, false));
  });

  function closeContextMenu() {
    state.contextMenuChatId = null;
    ctxMenu.classList.remove('open', 'drop-up');
    ctxBackdrop.classList.remove('visible');
    chatListEl.querySelectorAll('.chat-item.context-highlight').forEach((el) => {
      el.classList.remove('context-highlight');
    });
  }

  function renderContextMenuContent(chat) {
    const isPinned = Boolean(chat.pinned);
    ctxMenu.innerHTML = `
      <button class="ctx-item" id="ctxRenameBtn" role="menuitem">
        <span class="ctx-item-left">
          ${ICONS.editPencil}
          <span>Переименовать</span>
        </span>
      </button>
      <button class="ctx-item ${isPinned ? 'is-pinned' : ''}" id="ctxPinBtn" role="menuitemcheckbox" aria-checked="${isPinned}">
        <span class="ctx-item-left">
          ${ICONS.pushpin}
          <span>Pin</span>
        </span>
        <span class="ctx-pin-box">${ICONS.check}</span>
      </button>
    `;

    document.getElementById('ctxRenameBtn').addEventListener('click', () => {
      const targetId = chat.id;
      closeContextMenu();
      startInlineRename(targetId);
    });

    document.getElementById('ctxPinBtn').addEventListener('click', () => {
      chat.pinned = !chat.pinned;
      sortChatsPinnedFirst();
      persistChat(chat);
      renderContextMenuContent(chat);
      renderChatList();
      const rowEl = chatListEl.querySelector(`.chat-item[data-chat-id="${chat.id}"]`);
      if (rowEl) rowEl.classList.add('context-highlight');
    });
  }

  function openContextMenu(chatId, rowEl) {
    const chat = state.chats.find((c) => c.id === chatId);
    if (!chat || !rowEl) return;

    clearWindowSelection();
    closeContextMenu();
    state.contextMenuChatId = chatId;
    rowEl.classList.add('context-highlight');
    renderContextMenuContent(chat);

    const shellRect = appShell.getBoundingClientRect();
    const rowRect = rowEl.getBoundingClientRect();
    const menuW = 198;
    const menuH = 104;

    ctxMenu.style.top = 'auto';
    ctxMenu.style.bottom = 'auto';
    ctxMenu.style.left = 'auto';
    ctxMenu.style.right = 'auto';

    const spaceBelow = shellRect.bottom - rowRect.bottom - 14;
    const spaceAbove = rowRect.top - shellRect.top - 14;
    if (spaceBelow < menuH && spaceAbove > spaceBelow) {
      ctxMenu.classList.add('drop-up');
      ctxMenu.style.bottom = `${shellRect.bottom - rowRect.top + 6}px`;
    } else {
      ctxMenu.classList.remove('drop-up');
      ctxMenu.style.top = `${rowRect.bottom - shellRect.top + 6}px`;
    }

    const desiredLeft = Math.min(rowRect.left - shellRect.left + 16, shellRect.width - menuW - 12);
    ctxMenu.style.left = `${Math.max(12, desiredLeft)}px`;

    ctxBackdrop.classList.add('visible');
    ctxMenu.classList.add('open');

    if (navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
  }

  ctxBackdrop.addEventListener('click', closeContextMenu);

  function startInlineRename(chatId) {
    state.renamingChatId = chatId;
    renderChatList();
    requestAnimationFrame(() => {
      const inp = chatListEl.querySelector('.chat-rename-input');
      if (inp) {
        inp.focus();
        inp.select();
      }
    });
  }

  const dragSelect = {
    active: false,
    mode: true,
    lastChatId: null,
    usedTouch: false
  };

  function startDragSelect(chatId) {
    clearWindowSelection();
    dragSelect.active = true;
    dragSelect.mode = !state.selectedChatIds.has(chatId);
    dragSelect.lastChatId = chatId;
    applyChatSelection(chatId, dragSelect.mode);
  }

  function moveDragSelect(clientX, clientY) {
    if (!dragSelect.active) return;
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return;
    const col = el.closest('.chat-check-col');
    if (!col) return;
    const chatId = col.dataset.chatId;
    if (chatId && chatId !== dragSelect.lastChatId) {
      dragSelect.lastChatId = chatId;
      applyChatSelection(chatId, dragSelect.mode);
    }
  }

  function endDragSelect() {
    dragSelect.active = false;
    dragSelect.lastChatId = null;
  }

  window.addEventListener('pointermove', (e) => {
    if (!dragSelect.active || dragSelect.usedTouch) return;
    moveDragSelect(e.clientX, e.clientY);
  });

  window.addEventListener('pointerup', () => {
    if (dragSelect.active && !dragSelect.usedTouch) endDragSelect();
  });

  window.addEventListener('pointercancel', () => {
    if (dragSelect.active) endDragSelect();
  });

  chatListEl.addEventListener('touchmove', (e) => {
    if (!dragSelect.active) return;
    e.preventDefault();
    const t = e.touches[0];
    if (t) moveDragSelect(t.clientX, t.clientY);
  }, { passive: false });

  window.addEventListener('touchend', () => {
    if (dragSelect.active) {
      endDragSelect();
      setTimeout(() => { dragSelect.usedTouch = false; }, 350);
    }
  }, { passive: true });

  window.addEventListener('touchcancel', () => {
    if (dragSelect.active) {
      endDragSelect();
      dragSelect.usedTouch = false;
    }
  }, { passive: true });

  let drawerSwipeStartX = 0;
  let drawerSwipeStartY = 0;
  let drawerSwipeBlocked = false;

  drawer.addEventListener('touchstart', (e) => {
    drawerSwipeBlocked = Boolean(e.target.closest('.chat-check-col')) || Boolean(state.contextMenuChatId) || Boolean(state.renamingChatId);
    drawerSwipeStartX = e.touches[0].clientX;
    drawerSwipeStartY = e.touches[0].clientY;
  }, { passive: true });

  drawer.addEventListener('touchend', (e) => {
    if (drawerSwipeBlocked || dragSelect.active) return;
    const dx = drawerSwipeStartX - e.changedTouches[0].clientX;
    const dy = Math.abs(drawerSwipeStartY - e.changedTouches[0].clientY);
    if (dx > 64 && dx > dy * 1.5) closeDrawer();
  }, { passive: true });

  function renderChatList() {
    chatListEl.innerHTML = '';

    if (state.chats.length === 0) {
      chatListEl.innerHTML = '<div class="chat-list-empty">История чатов пуста</div>';
      syncBulkToolbarUI();
      return;
    }

    state.chats.forEach((chat) => {
      const isActive = chat.id === state.activeChatId;
      const isSelected = state.selectedChatIds.has(chat.id);
      const isRenaming = state.renamingChatId === chat.id;

      const row = document.createElement('div');
      row.className = `chat-item${isActive ? ' active' : ''}${isSelected ? ' selected' : ''}`;
      row.dataset.chatId = chat.id;

      const mainArea = document.createElement('div');
      mainArea.className = 'chat-item-main';

      if (isRenaming) {
        const oldTitle = chat.title;
        let settled = false;

        const renameInput = document.createElement('input');
        renameInput.type = 'text';
        renameInput.className = 'chat-rename-input';
        renameInput.value = oldTitle;
        renameInput.setAttribute('aria-label', 'Новое название чата');

        const commitRename = (save) => {
          if (settled) return;
          settled = true;
          if (save) {
            const trimmed = renameInput.value.trim();
            chat.title = trimmed.length > 0 ? trimmed : oldTitle;
            persistChat(chat);
          } else {
            chat.title = oldTitle;
          }
          state.renamingChatId = null;
          renderChatList();
        };

        renameInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            commitRename(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            commitRename(false);
          }
        });

        renameInput.addEventListener('blur', () => commitRename(true));
        renameInput.addEventListener('click', (e) => e.stopPropagation());

        mainArea.appendChild(renameInput);

        const metaEl = document.createElement('div');
        metaEl.className = 'chat-item-meta';
        metaEl.textContent = `${chat.date} · ${chat.messages.length} сообщ.`;
        mainArea.appendChild(metaEl);
      } else {
        mainArea.innerHTML = `
          <div class="chat-title">${escapeHtml(chat.title)}</div>
          <div class="chat-item-meta">${escapeHtml(chat.date)} · ${chat.messages.length} сообщ.</div>
        `;

        let lpTimer = null;
        let lpStartX = 0;
        let lpStartY = 0;
        let lpTriggered = false;

        const cancelLongPress = () => {
          if (lpTimer) {
            clearTimeout(lpTimer);
            lpTimer = null;
          }
        };

        const armLongPress = (x, y) => {
          clearWindowSelection();
          cancelLongPress();
          lpTriggered = false;
          lpStartX = x;
          lpStartY = y;
          lpTimer = setTimeout(() => {
            lpTimer = null;
            lpTriggered = true;
            clearWindowSelection();
            openContextMenu(chat.id, row);
          }, 450);
        };

        mainArea.addEventListener('touchstart', (e) => {
          clearWindowSelection();
          const t = e.touches[0];
          if (t) armLongPress(t.clientX, t.clientY);
        }, { passive: true });

        mainArea.addEventListener('touchmove', (e) => {
          if (!lpTimer) return;
          const t = e.touches[0];
          if (!t) return;
          if (Math.hypot(t.clientX - lpStartX, t.clientY - lpStartY) > 10) {
            cancelLongPress();
          }
        }, { passive: true });

        mainArea.addEventListener('touchend', () => {
          cancelLongPress();
          if (lpTriggered) clearWindowSelection();
        }, { passive: true });

        mainArea.addEventListener('touchcancel', cancelLongPress, { passive: true });

        mainArea.addEventListener('pointerdown', (e) => {
          clearWindowSelection();
          if (e.pointerType === 'touch' || e.button !== 0) return;
          armLongPress(e.clientX, e.clientY);
        });

        mainArea.addEventListener('pointermove', (e) => {
          if (!lpTimer || e.pointerType === 'touch') return;
          if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 10) {
            cancelLongPress();
          }
        });

        mainArea.addEventListener('pointerup', cancelLongPress);
        mainArea.addEventListener('pointerleave', cancelLongPress);

        mainArea.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          cancelLongPress();
          clearWindowSelection();
          openContextMenu(chat.id, row);
        });

        mainArea.addEventListener('click', () => {
          if (lpTriggered) {
            lpTriggered = false;
            return;
          }
          if (state.contextMenuChatId || state.micState !== 'idle') return;
          state.editingMsgId = null;
          state.editingMsgDraft = '';
          stopActivePlayback();
          abortGeneration(false, true);
          state.activeChatId = chat.id;
          persistSettings();
          renderFeed();
          closeDrawer();
        });
      }

      row.appendChild(mainArea);

      if (chat.pinned) {
        const pinEl = document.createElement('div');
        pinEl.className = 'chat-pin-indicator';
        pinEl.setAttribute('aria-label', 'Закреплённый чат');
        pinEl.innerHTML = ICONS.pushpin;
        row.appendChild(pinEl);
      }

      const checkCol = document.createElement('div');
      checkCol.className = 'chat-check-col';
      checkCol.dataset.chatId = chat.id;
      checkCol.setAttribute('role', 'checkbox');
      checkCol.setAttribute('aria-checked', String(isSelected));
      checkCol.setAttribute('aria-label', `Выбрать чат ${chat.title}`);
      checkCol.innerHTML = `
        <div class="ios-checkbox">
          <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
        </div>
      `;

      checkCol.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dragSelect.usedTouch = true;
        startDragSelect(chat.id);
      }, { passive: false });

      checkCol.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch' || dragSelect.usedTouch) return;
        e.preventDefault();
        e.stopPropagation();
        startDragSelect(chat.id);
      });

      row.appendChild(checkCol);
      chatListEl.appendChild(row);
    });

    syncBulkToolbarUI();
  }

  /* =========================================================================
     DEVELOPER TOOLS V2: TWO-SLOT LOCAL PATCHING + DOM MAP + GITHUB DEPLOY
     ========================================================================= */
  let devToolsDom = null;
  let devFileInput = null;
  let devUploadTargetSlot = 'js';
  let devConfirmModalEl = null;
  let devConfirmPendingCb = null;

  function formatHHMMSS(date) {
    const d = date instanceof Date ? date : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function formatDevFileSizeKB(content) {
    const bytes = getUtf8ByteLength(String(content || ''));
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(2) : kb.toFixed(1)} KB`;
  }

  function inferDevSlotFromName(fileName) {
    return /\.html?$/i.test(String(fileName || '').trim()) ? 'html' : 'js';
  }

  function getActiveDevContextState() {
    const dt = state.devTools;
    if (!dt || !dt.patchMode) {
      return { enabled: false, htmlFile: null, jsFile: null, includeDomMap: false, htmlSourceForMap: null };
    }
    const htmlSlot = dt.files && dt.files.html;
    const jsSlot = dt.files && dt.files.js;
    const htmlLoaded = Boolean(htmlSlot && htmlSlot.file && typeof htmlSlot.file.content === 'string');
    const jsLoaded = Boolean(jsSlot && jsSlot.file && typeof jsSlot.file.content === 'string');
    const htmlFile = htmlLoaded && htmlSlot.inAi ? htmlSlot.file : null;
    const jsFile = jsLoaded && jsSlot.inAi ? jsSlot.file : null;
    const includeDomMap = Boolean(!htmlFile && htmlLoaded && jsFile);

    return {
      enabled: Boolean(htmlFile || jsFile),
      htmlFile,
      jsFile,
      includeDomMap,
      htmlSourceForMap: includeDomMap ? htmlSlot.file : null
    };
  }

  async function persistDevFiles() {
    const files = state.devTools.files;
    const pack = (slotObj) => ({
      inAi: Boolean(slotObj && slotObj.inAi),
      file: slotObj && slotObj.file && typeof slotObj.file.content === 'string'
        ? {
            name: String(slotObj.file.name || slotObj.targetPath),
            content: String(slotObj.file.content),
            updatedAt: Number(slotObj.file.updatedAt) || Date.now()
          }
        : null
    });
    await idbPut('kv', {
      key: 'devFiles',
      value: {
        html: pack(files.html),
        js: pack(files.js)
      }
    });
  }

  async function persistDevBackups() {
    const list = Array.isArray(state.devTools.backups) ? state.devTools.backups : [];
    await idbPut('kv', {
      key: 'devBackups',
      value: list.map((b) => ({
        id: String(b.id),
        slot: b.slot === 'html' ? 'html' : 'js',
        name: String(b.name || (b.slot === 'html' ? 'index.html' : 'app.js')),
        content: String(b.content || ''),
        time: String(b.time || '00:00:00')
      }))
    });
  }

  let persistGithubTimer = null;
  function persistDevGithub(immediate = false) {
    const saveNow = () => {
      const gh = state.devTools.github || {};
      idbPut('kv', {
        key: 'devGithub',
        value: {
          token: String(gh.token || '').trim(),
          repo: String(gh.repo || '').trim(),
          branch: String(gh.branch || 'main').trim() || 'main'
        }
      });
    };
    if (immediate) {
      clearTimeout(persistGithubTimer);
      persistGithubTimer = null;
      saveNow();
      return;
    }
    clearTimeout(persistGithubTimer);
    persistGithubTimer = setTimeout(() => {
      persistGithubTimer = null;
      saveNow();
    }, 220);
  }

  /* ---- Lightweight Auto DOM Map when index.html is loaded but excluded from AI ---- */
  function buildHtmlDomMap(htmlContent) {
    const raw = String(htmlContent || '');
    if (!raw.trim()) return '';

    const outLines = [];
    const allIds = [];
    const cssVars = [];

    try {
      const varRe = /--([a-zA-Z0-9_-]+)\s*:/g;
      const seenVars = new Set();
      let vm;
      while ((vm = varRe.exec(raw)) !== null && cssVars.length < 40) {
        const name = '--' + vm[1];
        if (!seenVars.has(name)) {
          seenVars.add(name);
          cssVars.push(name);
        }
      }
    } catch (_) {}

    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(raw, 'text/html');
      const seenIds = new Set();

      const walk = (el, depth) => {
        if (!el || el.nodeType !== 1 || depth > 6 || outLines.length >= 110) return;
        const tag = el.tagName.toLowerCase();
        if (tag === 'svg' || tag === 'script' || tag === 'style' || tag === 'path' || tag === 'line' || tag === 'polyline' || tag === 'circle' || tag === 'rect' || tag === 'polygon') {
          return;
        }
        const id = el.getAttribute('id') || '';
        if (id && !seenIds.has(id)) {
          seenIds.add(id);
          allIds.push(id);
        }
        const clsList = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3);
        const dataAttrs = [];
        for (let a = 0; a < el.attributes.length; a++) {
          const attr = el.attributes[a];
          if (attr.name.startsWith('data-') && dataAttrs.length < 2) {
            dataAttrs.push(`${attr.name}="${attr.value.slice(0, 24)}"`);
          }
        }
        const isInteresting = Boolean(
          id ||
          dataAttrs.length > 0 ||
          tag === 'header' || tag === 'main' || tag === 'section' || tag === 'aside' ||
          tag === 'button' || tag === 'input' || tag === 'textarea' || tag === 'select' ||
          clsList.length > 0
        );
        if (isInteresting) {
          const indent = '  '.repeat(depth);
          const idPart = id ? `#${id}` : '';
          const clsPart = clsList.length ? '.' + clsList.join('.') : '';
          const dataPart = dataAttrs.length ? ` [${dataAttrs.join(' ')}]` : '';
          outLines.push(`${indent}<${tag}${idPart}${clsPart}${dataPart}>`);
        }
        const children = el.children;
        for (let i = 0; i < children.length; i++) {
          walk(children[i], isInteresting ? depth + 1 : depth);
        }
      };

      if (doc && doc.body) {
        for (let i = 0; i < doc.body.children.length; i++) {
          walk(doc.body.children[i], 0);
        }
      }
    } catch (_) {
      // Fallback regex scan for IDs if DOMParser is unavailable
      const idRe = /\bid\s*=\s*["']([^"']+)["']/gi;
      const seen = new Set();
      let m;
      while ((m = idRe.exec(raw)) !== null && allIds.length < 120) {
        if (!seen.has(m[1])) {
          seen.add(m[1]);
          allIds.push(m[1]);
        }
      }
    }

    const parts = [];
    if (allIds.length > 0) {
      parts.push(`IDs (${allIds.length}): ${allIds.join(', ')}`);
    }
    if (cssVars.length > 0) {
      parts.push(`CSS vars: ${cssVars.join(', ')}`);
    }
    if (outLines.length > 0) {
      parts.push(`DOM tree:\n${outLines.join('\n')}`);
    }
    const body = parts.join('\n\n').slice(0, 3200);
    if (!body) return '';

    return [
      '<html_dom_map source="index.html" editable="false">',
      'NOTE: index.html is loaded locally but currently excluded from AI context (In AI = OFF).',
      'Do NOT emit <<<FILE: index.html patches. If edits to index.html/CSS are needed, tell the user to enable "In AI" on the index.html slot.',
      body,
      '</html_dom_map>'
    ].join('\n');
  }

  function buildDevPatchInstructionsText(ctx) {
    const editableList = [];
    if (ctx.htmlFile) editableList.push(`index.html (uploaded as "${ctx.htmlFile.name}")`);
    if (ctx.jsFile) editableList.push(`app.js (uploaded as "${ctx.jsFile.name}")`);

    const fileTags = [];
    if (ctx.htmlFile) fileTags.push('index.html');
    if (ctx.jsFile) fileTags.push('app.js');
    const exampleTarget = fileTags[fileTags.length - 1] || 'app.js';

    return [
      '<dev_patch_mode>',
      `Editable local file(s) attached below: ${editableList.join(', ')}.`,
      'STRICT RULES:',
      '1. Modify ONLY the exact parts of the code relevant to the user request. NEVER output entire files and NEVER use placeholders like "// rest of code", "// ...", or "/* unchanged */".',
      '2. First write a brief textual explanation/comment for the user describing what you changed.',
      '3. Format ALL code modifications strictly as sequential blocks using this exact delimiter syntax (each delimiter on its own line, NOT wrapped inside markdown ``` fences):',
      `<<<FILE: ${exampleTarget}`,
      '<<<SEARCH',
      '[exact existing code snippet + 2-3 lines of surrounding context above and below]',
      '===',
      '[new replacement code]',
      '>>>REPLACE',
      `4. Always put <<<FILE: ${fileTags.join(' or <<<FILE: ')} directly above each <<<SEARCH block to specify which file it patches.`,
      '5. If multiple changes are required (in one or both files), output multiple blocks one after another in exact application order. All blocks execute as a single atomic transaction.',
      '6. Every SEARCH block must match a unique location in its target file (include enough surrounding lines so it appears exactly once).',
      '7. If the user is only asking a question and no code changes are needed, reply normally without any <<<FILE / <<<SEARCH blocks.',
      '</dev_patch_mode>'
    ].join('\n');
  }

  function buildDevPatchSystemContent(ctx, enablePromptCaching = false) {
    const instrText = buildDevPatchInstructionsText(ctx);
    const htmlBlock = ctx.htmlFile
      ? `<active_file slot="html" target="index.html" name="${String(ctx.htmlFile.name || 'index.html').replace(/["\r\n]/g, '')}">\n${ctx.htmlFile.content}\n</active_file>`
      : '';
    const domMapBlock = ctx.includeDomMap && ctx.htmlSourceForMap
      ? buildHtmlDomMap(ctx.htmlSourceForMap.content)
      : '';
    const jsBlock = ctx.jsFile
      ? `<active_file slot="js" target="app.js" name="${String(ctx.jsFile.name || 'app.js').replace(/["\r\n]/g, '')}">\n${ctx.jsFile.content}\n</active_file>`
      : '';

    // Double Prompt Caching order:
    // Part 1: instructions + index.html (changes rarely -> stays 100% cache hit while iterating on app.js)
    // Part 2: app.js with its own cache breakpoint
    if (!enablePromptCaching) {
      return [instrText, htmlBlock, domMapBlock, jsBlock].filter(Boolean).join('\n\n');
    }

    const parts = [];
    if (htmlBlock && jsBlock) {
      parts.push({
        type: 'text',
        text: `${instrText}\n\n${htmlBlock}`,
        cache_control: { type: 'ephemeral' }
      });
      parts.push({
        type: 'text',
        text: jsBlock,
        cache_control: { type: 'ephemeral' }
      });
    } else if (htmlBlock) {
      parts.push({
        type: 'text',
        text: `${instrText}\n\n${htmlBlock}`,
        cache_control: { type: 'ephemeral' }
      });
    } else if (jsBlock) {
      const prefix = domMapBlock ? `${instrText}\n\n${domMapBlock}` : instrText;
      parts.push({
        type: 'text',
        text: `${prefix}\n\n${jsBlock}`,
        cache_control: { type: 'ephemeral' }
      });
    } else {
      return instrText;
    }

    return parts;
  }

  function downloadTextFile(filename, content) {
    const name = String(filename || 'file.txt').trim() || 'file.txt';
    const isHtml = /\.html?$/i.test(name);
    const mime = isHtml ? 'text/html;charset=utf-8' : 'application/javascript;charset=utf-8';
    const blob = new Blob([String(content || '')], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    try {
      a.click();
    } catch (_) {
      window.open(url, '_blank');
    }
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 4000);
  }

  function downloadDevSlotFile(slotKey) {
    const slotObj = state.devTools && state.devTools.files && state.devTools.files[slotKey];
    const af = slotObj && slotObj.file;
    if (!af || typeof af.content !== 'string') {
      showToast('No file loaded');
      return;
    }
    downloadTextFile(af.name || slotObj.targetPath, af.content);
    showToast(`Downloaded: ${af.name || slotObj.targetPath}`);
  }

  /* ---- Patch Parser & Display Splitter (Supports <<<FILE: index.html / app.js) ---- */
  function parseFileHeaderLine(trimmedLine) {
    const m = String(trimmedLine || '').match(/^<<<FILE\s*:?\s*(.+?)\s*$/i);
    if (!m) return null;
    return m[1].replace(/^["'`]+|["'`]+$/g, '').trim();
  }

  function parseDevPatchBlocks(rawText) {
    const src = String(rawText || '').replace(/\r\n/g, '\n');
    const lines = src.split('\n');
    const blocks = [];
    const rawChunks = [];

    let mode = 'OUTSIDE'; // 'OUTSIDE' | 'SEARCH' | 'REPLACE'
    let curSearch = [];
    let curReplace = [];
    let curRaw = [];
    let pendingFileHint = '';
    let pendingFileLine = '';
    let activeFileHint = '';
    let hasAnyMarker = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (mode === 'OUTSIDE') {
        const fh = parseFileHeaderLine(trimmed);
        if (fh !== null) {
          pendingFileHint = fh;
          pendingFileLine = line;
          continue;
        }
        if (trimmed === '<<<SEARCH') {
          hasAnyMarker = true;
          mode = 'SEARCH';
          curSearch = [];
          curReplace = [];
          activeFileHint = pendingFileHint;
          curRaw = pendingFileLine ? [pendingFileLine, line] : [line];
          pendingFileHint = '';
          pendingFileLine = '';
        } else if (trimmed !== '' && !/^```[a-zA-Z0-9_-]*$/.test(trimmed)) {
          // Clear stray file hint if non-empty prose appeared before <<<SEARCH
          pendingFileHint = '';
          pendingFileLine = '';
        }
      } else if (mode === 'SEARCH') {
        if (trimmed === '===') {
          mode = 'REPLACE';
          curRaw.push(line);
        } else if (trimmed === '<<<SEARCH' || trimmed === '>>>REPLACE' || parseFileHeaderLine(trimmed) !== null) {
          return {
            hasBlocks: true,
            blocks,
            rawPatches: rawChunks.concat([curRaw.join('\n')]).join('\n\n'),
            parseError: `Patch failed on block #${blocks.length + 1}: missing === separator`
          };
        } else {
          curSearch.push(line);
          curRaw.push(line);
        }
      } else if (mode === 'REPLACE') {
        if (trimmed === '>>>REPLACE') {
          curRaw.push(line);
          const rawBlock = curRaw.join('\n');
          blocks.push({
            fileHint: activeFileHint,
            search: curSearch.join('\n'),
            replace: curReplace.join('\n'),
            raw: rawBlock
          });
          rawChunks.push(rawBlock);
          mode = 'OUTSIDE';
          curSearch = [];
          curReplace = [];
          curRaw = [];
          activeFileHint = '';
        } else if (trimmed === '<<<SEARCH' || parseFileHeaderLine(trimmed) !== null) {
          return {
            hasBlocks: true,
            blocks,
            rawPatches: rawChunks.concat([curRaw.join('\n')]).join('\n\n'),
            parseError: `Patch failed on block #${blocks.length + 1}: missing >>>REPLACE closing marker`
          };
        } else {
          curReplace.push(line);
          curRaw.push(line);
        }
      }
    }

    if (mode !== 'OUTSIDE') {
      return {
        hasBlocks: true,
        blocks,
        rawPatches: rawChunks.concat([curRaw.join('\n')]).join('\n\n'),
        parseError: `Patch failed on block #${blocks.length + 1}: incomplete block (missing ${mode === 'SEARCH' ? '=== and >>>REPLACE' : '>>>REPLACE'})`
      };
    }

    return {
      hasBlocks: hasAnyMarker,
      blocks,
      rawPatches: rawChunks.join('\n\n'),
      parseError: null
    };
  }

  function extractDevPatchDisplayParts(rawText, isStreaming = false) {
    const src = String(rawText || '').replace(/\r\n/g, '\n');
    if (!src.includes('<<<SEARCH') && !src.includes('<<<FILE:')) {
      return {
        cleanComment: src,
        rawPatches: '',
        blockCount: 0,
        hasAnyMarker: false,
        isStreamingPatch: false
      };
    }

    const lines = src.split('\n');
    const cleanLines = [];
    const rawChunks = [];
    let mode = 'OUTSIDE';
    let curRaw = [];
    let blockCount = 0;
    let openFenceIdx = -1;
    let pendingFileLine = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (mode === 'OUTSIDE') {
        if (parseFileHeaderLine(trimmed) !== null) {
          if (cleanLines.length > 0 && /^```[a-zA-Z0-9_-]*$/.test(cleanLines[cleanLines.length - 1].trim())) {
            openFenceIdx = cleanLines.length - 1;
            cleanLines.pop();
          }
          pendingFileLine = line;
          continue;
        }
        if (trimmed === '<<<SEARCH') {
          if (!pendingFileLine && cleanLines.length > 0 && /^```[a-zA-Z0-9_-]*$/.test(cleanLines[cleanLines.length - 1].trim())) {
            openFenceIdx = cleanLines.length - 1;
            cleanLines.pop();
          }
          mode = 'IN_BLOCK';
          curRaw = pendingFileLine ? [pendingFileLine, line] : [line];
          pendingFileLine = '';
        } else {
          if (pendingFileLine && trimmed !== '') {
            if (!isStreaming) cleanLines.push(pendingFileLine);
            pendingFileLine = '';
          }
          cleanLines.push(line);
        }
      } else {
        curRaw.push(line);
        if (trimmed === '>>>REPLACE') {
          rawChunks.push(curRaw.join('\n'));
          curRaw = [];
          blockCount += 1;
          mode = 'OUTSIDE';
          if (openFenceIdx !== -1 && i + 1 < lines.length && lines[i + 1].trim() === '```') {
            i += 1;
            openFenceIdx = -1;
          }
        }
      }
    }

    const isStreamingPatch = Boolean(isStreaming && (mode !== 'OUTSIDE' || pendingFileLine));
    if (!isStreaming && mode !== 'OUTSIDE' && curRaw.length > 0) {
      rawChunks.push(curRaw.join('\n'));
    }

    const cleanComment = cleanLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      cleanComment,
      rawPatches: rawChunks.join('\n\n'),
      blockCount,
      hasAnyMarker: true,
      isStreamingPatch
    };
  }

  function buildLineIndex(content) {
    const lines = [];
    const len = content.length;
    let pos = 0;
    while (pos <= len) {
      let nlIdx = content.indexOf('\n', pos);
      if (nlIdx === -1) {
        const text = content.slice(pos).replace(/\r$/, '');
        lines.push({ start: pos, end: pos + text.length, text });
        break;
      }
      const hasCr = nlIdx > pos && content.charCodeAt(nlIdx - 1) === 13;
      const end = hasCr ? nlIdx - 1 : nlIdx;
      lines.push({ start: pos, end, text: content.slice(pos, end) });
      pos = nlIdx + 1;
    }
    return lines;
  }

  function hasTopLevelEsModuleSyntax(code) {
    const s = String(code || '');
    const len = s.length;
    let i = 0;
    let braceDepth = 0;
    let parenDepth = 0;
    let bracketDepth = 0;
    let atStatementStart = true;

    const isIdentChar = (c) => /[A-Za-z0-9_$]/.test(c);

    while (i < len) {
      const ch = s[i];
      const next = i + 1 < len ? s[i + 1] : '';

      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        if (ch === '\n' && parenDepth === 0 && bracketDepth === 0) {
          atStatementStart = true;
        }
        i += 1;
        continue;
      }
      if (ch === '/' && next === '/') {
        i += 2;
        while (i < len && s[i] !== '\n') i += 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i + 1 < len && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
        i = Math.min(len, i + 2);
        continue;
      }
      if (ch === '\'' || ch === '"') {
        const quote = ch;
        i += 1;
        while (i < len) {
          if (s[i] === '\\') { i += 2; continue; }
          if (s[i] === quote) { i += 1; break; }
          i += 1;
        }
        atStatementStart = false;
        continue;
      }
      if (ch === '`') {
        i += 1;
        let tplDepth = 0;
        while (i < len) {
          if (s[i] === '\\') { i += 2; continue; }
          if (s[i] === '$' && s[i + 1] === '{') { tplDepth += 1; i += 2; continue; }
          if (s[i] === '}' && tplDepth > 0) { tplDepth -= 1; i += 1; continue; }
          if (s[i] === '`' && tplDepth === 0) { i += 1; break; }
          i += 1;
        }
        atStatementStart = false;
        continue;
      }

      if (ch === '{') { braceDepth += 1; atStatementStart = true; i += 1; continue; }
      if (ch === '}') { braceDepth = Math.max(0, braceDepth - 1); atStatementStart = true; i += 1; continue; }
      if (ch === '(') { parenDepth += 1; atStatementStart = false; i += 1; continue; }
      if (ch === ')') { parenDepth = Math.max(0, parenDepth - 1); atStatementStart = false; i += 1; continue; }
      if (ch === '[') { bracketDepth += 1; atStatementStart = false; i += 1; continue; }
      if (ch === ']') { bracketDepth = Math.max(0, bracketDepth - 1); atStatementStart = false; i += 1; continue; }
      if (ch === ';') { atStatementStart = true; i += 1; continue; }

      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0 && atStatementStart) {
        if (s.startsWith('import', i) && !isIdentChar(s[i + 6] || '')) {
          let j = i + 6;
          while (j < len && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) j += 1;
          const after = s[j] || '';
          if (after && after !== '(' && after !== '.') return true;
        }
        if (s.startsWith('export', i) && !isIdentChar(s[i + 6] || '')) {
          let j = i + 6;
          while (j < len && (s[j] === ' ' || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) j += 1;
          const after = s[j] || '';
          if (after && after !== '(' && after !== '.' && after !== '=' && after !== ':') return true;
        }
      }

      if (isIdentChar(ch)) {
        while (i < len && isIdentChar(s[i])) i += 1;
        atStatementStart = false;
        continue;
      }

      atStatementStart = false;
      i += 1;
    }

    return false;
  }

  function findUniqueBlockMatchInText(working, searchStr) {
    // 1) Exact substring search
    const exactMatches = [];
    let searchPos = 0;
    while (searchPos <= working.length) {
      const foundIdx = working.indexOf(searchStr, searchPos);
      if (foundIdx === -1) break;
      exactMatches.push(foundIdx);
      searchPos = foundIdx + 1;
    }
    if (exactMatches.length === 1) {
      return { ok: true, start: exactMatches[0], end: exactMatches[0] + searchStr.length, mode: 'exact' };
    }
    if (exactMatches.length > 1) {
      return { ok: false, count: exactMatches.length, reason: `multiple exact matches (${exactMatches.length})` };
    }

    // 2) Fallback line-by-line trimmed search (ignores leading/trailing spaces/tabs & \r\n vs \n)
    const searchLines = searchStr.split(/\r?\n/).map((l) => l.trim());
    const fileLines = buildLineIndex(working);
    const fuzzyMatches = [];
    const maxStart = fileLines.length - searchLines.length;

    for (let startIdx = 0; startIdx <= maxStart; startIdx++) {
      let allEq = true;
      for (let k = 0; k < searchLines.length; k++) {
        if (fileLines[startIdx + k].text.trim() !== searchLines[k]) {
          allEq = false;
          break;
        }
      }
      if (allEq) {
        fuzzyMatches.push(startIdx);
      }
    }

    if (fuzzyMatches.length === 0) {
      return { ok: false, count: 0, reason: 'no exact or trimmed match' };
    }
    if (fuzzyMatches.length > 1) {
      return { ok: false, count: fuzzyMatches.length, reason: `multiple matches (${fuzzyMatches.length}) — add context` };
    }

    const matchStartLine = fuzzyMatches[0];
    const matchEndLine = matchStartLine + searchLines.length - 1;
    return {
      ok: true,
      start: fileLines[matchStartLine].start,
      end: fileLines[matchEndLine].end,
      mode: 'trimmed'
    };
  }

  function mapFileHintToSlot(fileHint) {
    const raw = String(fileHint || '').trim().toLowerCase();
    if (!raw) return null;
    const htmlFile = state.devTools.files.html && state.devTools.files.html.file;
    const jsFile = state.devTools.files.js && state.devTools.files.js.file;
    const htmlName = htmlFile ? String(htmlFile.name || '').toLowerCase() : '';
    const jsName = jsFile ? String(jsFile.name || '').toLowerCase() : '';

    if (raw === 'html' || raw === 'index.html' || raw.endsWith('.html') || raw.endsWith('.htm') || (htmlName && raw === htmlName)) {
      return 'html';
    }
    if (raw === 'js' || raw === 'app.js' || raw.endsWith('.js') || raw.endsWith('.mjs') || (jsName && raw === jsName)) {
      return 'js';
    }
    return 'unknown';
  }

  function applyDevPatchMultiFile(rawResponseText) {
    const parsed = parseDevPatchBlocks(rawResponseText);
    if (!parsed.hasBlocks) {
      return { hasBlocks: false, ok: true, applied: 0, total: 0 };
    }
    if (parsed.parseError) {
      return {
        hasBlocks: true,
        ok: false,
        applied: 0,
        total: parsed.blocks.length + 1,
        error: parsed.parseError
      };
    }
    if (parsed.blocks.length === 0) {
      return { hasBlocks: false, ok: true, applied: 0, total: 0 };
    }

    const ctx = getActiveDevContextState();
    const activeSlotKeys = [];
    if (ctx.htmlFile) activeSlotKeys.push('html');
    if (ctx.jsFile) activeSlotKeys.push('js');

    if (activeSlotKeys.length === 0) {
      return {
        hasBlocks: true,
        ok: false,
        applied: 0,
        total: parsed.blocks.length,
        error: 'Patch failed: no active files enabled in AI'
      };
    }

    const working = {};
    const eolBySlot = {};
    const appliedBySlot = { html: 0, js: 0 };

    ['html', 'js'].forEach((sk) => {
      const f = state.devTools.files[sk] && state.devTools.files[sk].file;
      if (f && typeof f.content === 'string') {
        working[sk] = f.content;
        eolBySlot[sk] = f.content.includes('\r\n') ? '\r\n' : '\n';
      }
    });

    const total = parsed.blocks.length;

    for (let i = 0; i < total; i++) {
      const blockNum = i + 1;
      const blk = parsed.blocks[i];
      const searchStr = blk.search;
      const replaceStr = blk.replace;

      if (!searchStr || !searchStr.trim()) {
        return {
          hasBlocks: true,
          ok: false,
          applied: 0,
          total,
          error: `Patch failed on block #${blockNum}: empty SEARCH block`
        };
      }

      let targetSlot = mapFileHintToSlot(blk.fileHint);
      if (targetSlot === 'unknown') {
        return {
          hasBlocks: true,
          ok: false,
          applied: 0,
          total,
          error: `Patch failed on block #${blockNum}: unknown target file "${blk.fileHint}"`
        };
      }

      if (!targetSlot) {
        if (activeSlotKeys.length === 1) {
          targetSlot = activeSlotKeys[0];
        } else {
          // Try unambiguous auto-detection when both files are in AI and <<<FILE was omitted
          const hits = [];
          activeSlotKeys.forEach((sk) => {
            const probe = findUniqueBlockMatchInText(working[sk], searchStr);
            if (probe.ok) hits.push({ sk, probe });
          });
          if (hits.length === 1) {
            targetSlot = hits[0].sk;
          } else {
            return {
              hasBlocks: true,
              ok: false,
              applied: 0,
              total,
              error: `Patch failed on block #${blockNum}: missing <<<FILE: index.html or app.js header`
            };
          }
        }
      }

      const slotMeta = state.devTools.files[targetSlot];
      if (!slotMeta || !slotMeta.file || typeof working[targetSlot] !== 'string') {
        return {
          hasBlocks: true,
          ok: false,
          applied: 0,
          total,
          error: `Patch failed on block #${blockNum}: target ${targetSlot === 'html' ? 'index.html' : 'app.js'} is not loaded`
        };
      }
      if (!slotMeta.inAi) {
        return {
          hasBlocks: true,
          ok: false,
          applied: 0,
          total,
          error: `Patch failed on block #${blockNum}: ${slotMeta.targetPath} has "In AI" disabled`
        };
      }

      const match = findUniqueBlockMatchInText(working[targetSlot], searchStr);
      if (!match.ok) {
        return {
          hasBlocks: true,
          ok: false,
          applied: 0,
          total,
          error: `Patch failed on ${slotMeta.file.name} block #${blockNum}: ${match.reason}`
        };
      }

      const normalizedReplace = eolBySlot[targetSlot] === '\r\n'
        ? replaceStr.replace(/\r?\n/g, '\r\n')
        : replaceStr.replace(/\r\n/g, '\n');

      working[targetSlot] =
        working[targetSlot].slice(0, match.start) +
        normalizedReplace +
        working[targetSlot].slice(match.end);
      appliedBySlot[targetSlot] += 1;
    }

    // JS syntax validation if app.js was modified (and does not use top-level ES modules)
    if (appliedBySlot.js > 0 && typeof working.js === 'string') {
      const jsName = String((state.devTools.files.js.file && state.devTools.files.js.file.name) || 'app.js');
      if (jsName.toLowerCase().endsWith('.js') && !hasTopLevelEsModuleSyntax(working.js)) {
        try {
          // eslint-disable-next-line no-new-func
          new Function(working.js);
        } catch (synErr) {
          const errMsg = synErr && synErr.message ? synErr.message : String(synErr);
          return {
            hasBlocks: true,
            ok: false,
            applied: 0,
            total,
            error: `JS SyntaxError (${jsName}): ${errMsg}`
          };
        }
      }
    }

    const modifiedSlots = [];
    ['html', 'js'].forEach((sk) => {
      if (appliedBySlot[sk] > 0) {
        modifiedSlots.push({
          slot: sk,
          fileName: state.devTools.files[sk].file.name,
          applied: appliedBySlot[sk],
          patchedContent: working[sk]
        });
      }
    });

    return {
      hasBlocks: true,
      ok: true,
      applied: total,
      total,
      modifiedSlots
    };
  }

  async function processDevPatchResponse(aiMsg, devPatchArmed) {
    if (!devPatchArmed || !aiMsg || aiMsg.isError || !aiMsg.plainText) return;
    const result = applyDevPatchMultiFile(aiMsg.plainText);
    if (!result.hasBlocks) return;

    if (result.ok) {
      const now = Date.now();
      const summarySlots = [];
      result.modifiedSlots.forEach((ms) => {
        state.devTools.files[ms.slot].file = {
          name: ms.fileName,
          content: ms.patchedContent,
          updatedAt: now
        };
        // Reset previous "Live ✓" badge on modified slot since local code is now newer than GitHub
        if (state.devTools.pushJobs[ms.slot].phase === 'live' || state.devTools.pushJobs[ms.slot].phase === 'error') {
          resetPushJobState(ms.slot);
        }
        summarySlots.push({
          slot: ms.slot,
          fileName: ms.fileName,
          applied: ms.applied
        });
      });

      await persistDevFiles();
      aiMsg.devPatch = {
        status: 'ok',
        applied: result.applied,
        total: result.total,
        fileName: summarySlots.map((s) => s.fileName).join(', '),
        slots: summarySlots
      };
      renderDevToolsUI();
      const toastFiles = summarySlots.map((s) => s.fileName).join(' + ');
      showToast(`Patched: ${result.applied}/${result.total} (${toastFiles})`);
    } else {
      aiMsg.devPatch = {
        status: 'error',
        applied: 0,
        total: result.total || 0,
        error: result.error || 'Patch failed'
      };
      showToast(result.error || 'Patch failed');
    }
  }

  /* ---- Confirmation Modal (No timer, two explicit buttons: Cancel / Push) ---- */
  function ensureDevConfirmModal() {
    if (devConfirmModalEl) return;
    const overlay = document.createElement('div');
    overlay.className = 'dev-modal-backdrop';
    overlay.id = 'devConfirmModal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.innerHTML = `
      <div class="dev-modal-card">
        <div class="dev-modal-title" id="devModalTitle">Push to GitHub?</div>
        <div class="dev-modal-desc" id="devModalDesc"></div>
        <div class="dev-modal-actions">
          <button type="button" class="dev-modal-btn is-cancel" id="devModalCancelBtn">Cancel</button>
          <button type="button" class="dev-modal-btn is-confirm" id="devModalConfirmBtn">Push</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    devConfirmModalEl = overlay;

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeDevConfirmModal();
    });
    overlay.querySelector('#devModalCancelBtn').addEventListener('click', () => {
      closeDevConfirmModal();
    });
    overlay.querySelector('#devModalConfirmBtn').addEventListener('click', () => {
      const cb = devConfirmPendingCb;
      closeDevConfirmModal();
      if (typeof cb === 'function') cb();
    });
  }

  function isDevConfirmModalOpen() {
    return Boolean(devConfirmModalEl && devConfirmModalEl.classList.contains('open'));
  }

  function closeDevConfirmModal() {
    devConfirmPendingCb = null;
    if (devConfirmModalEl) {
      devConfirmModalEl.classList.remove('open');
    }
  }

  function resetDevConfirmModalFooter() {
    if (!devConfirmModalEl) return;
    const actionsEl = devConfirmModalEl.querySelector('.dev-modal-actions');
    if (!actionsEl) return;
    actionsEl.classList.remove('is-stacked');
    actionsEl.innerHTML = `
      <button type="button" class="dev-modal-btn is-cancel" id="devModalCancelBtn">Cancel</button>
      <button type="button" class="dev-modal-btn is-confirm" id="devModalConfirmBtn">Push</button>
    `;
    actionsEl.querySelector('#devModalCancelBtn').addEventListener('click', () => {
      closeDevConfirmModal();
    });
    actionsEl.querySelector('#devModalConfirmBtn').addEventListener('click', () => {
      const cb = devConfirmPendingCb;
      closeDevConfirmModal();
      if (typeof cb === 'function') cb();
    });
  }

  function openDevConfirmModal({ title, descHtml, confirmLabel = 'Push', onConfirm }) {
    ensureDevConfirmModal();
    resetDevConfirmModalFooter();
    devConfirmPendingCb = onConfirm || null;
    devConfirmModalEl.querySelector('#devModalTitle').textContent = title || 'Push to GitHub?';
    devConfirmModalEl.querySelector('#devModalDesc').innerHTML = descHtml || '';
    devConfirmModalEl.querySelector('#devModalConfirmBtn').textContent = confirmLabel;
    devConfirmModalEl.classList.add('open');
  }

  /* ---- GitHub Contents API Push + Pages Actions Deployment Polling ---- */
  function utf8ToBase64(str) {
    const text = String(str || '');
    if (utf8TextEncoder) {
      const bytes = utf8TextEncoder.encode(text);
      return arrayBufferToBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    return btoa(unescape(encodeURIComponent(text)));
  }

  function parseGithubRepoConfig() {
    const gh = state.devTools.github || {};
    const token = String(gh.token || '').trim();
    const rawRepo = String(gh.repo || '').trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    const parts = rawRepo.split('/').filter(Boolean);
    const branch = String(gh.branch || 'main').trim() || 'main';
    if (!token) return { error: 'Set GitHub Fine-grained Token in Developer Tools → GitHub Deploy' };
    if (parts.length !== 2) return { error: 'Set Repository as owner/repo in Developer Tools → GitHub Deploy' };
    return { token, owner: parts[0], repo: parts[1], fullRepo: `${parts[0]}/${parts[1]}`, branch };
  }

  function clearPushJobTimers(slotKey) {
    const job = state.devTools.pushJobs[slotKey];
    if (!job) return;
    if (job.pollTimer) { clearTimeout(job.pollTimer); job.pollTimer = null; }
    if (job.tickTimer) { clearInterval(job.tickTimer); job.tickTimer = null; }
  }

  function resetPushJobState(slotKey) {
    clearPushJobTimers(slotKey);
    state.devTools.pushJobs[slotKey] = {
      phase: 'idle',
      label: '',
      detail: '',
      commitSha: '',
      startedAt: 0,
      pollTimer: null,
      tickTimer: null
    };
    if (state.devTools.backupPushJob.slot === slotKey) {
      state.devTools.backupPushJob = { id: null, slot: null };
    }
    syncAllPushStatusUI();
  }

  function applyPushButtonAppearance(btn, slotKey, defaultLabel) {
    if (!btn) return;
    const job = state.devTools.pushJobs[slotKey];
    btn.classList.remove('is-push-busy', 'is-push-live', 'is-push-err');
    if (!job || job.phase === 'idle') {
      btn.textContent = defaultLabel;
      return;
    }
    if (job.phase === 'uploading' || job.phase === 'queued' || job.phase === 'building') {
      btn.classList.add('is-push-busy');
      btn.textContent = job.label || 'Uploading…';
    } else if (job.phase === 'live') {
      btn.classList.add('is-push-live');
      btn.textContent = job.label || 'Live ✓';
    } else if (job.phase === 'error') {
      btn.classList.add('is-push-err');
      btn.textContent = job.label || 'Failed';
    } else {
      btn.textContent = defaultLabel;
    }
  }

  function syncAllPushStatusUI() {
    ['html', 'js'].forEach((sk) => {
      const job = state.devTools.pushJobs[sk];
      if (devToolsDom && devToolsDom.slots && devToolsDom.slots[sk]) {
        const sDom = devToolsDom.slots[sk];
        applyPushButtonAppearance(sDom.pushBtn, sk, 'Push');
        const isBusy = job.phase === 'uploading' || job.phase === 'queued' || job.phase === 'building';
        const hasFile = Boolean(state.devTools.files[sk].file);
        if (sDom.pushBtn) {
          sDom.pushBtn.disabled = state.micState !== 'idle' || !state.devTools.patchMode || !hasFile || isBusy;
        }
        if (sDom.pushDetail) {
          const show = Boolean(job.detail && job.phase !== 'idle');
          sDom.pushDetail.textContent = show ? job.detail : '';
          sDom.pushDetail.classList.toggle('visible', show);
          sDom.pushDetail.classList.toggle('is-live', job.phase === 'live');
          sDom.pushDetail.classList.toggle('is-err', job.phase === 'error');
        }
      }
      // Update any Push buttons attached to chat message plaques
      document.querySelectorAll(`.dev-patch-push-btn[data-dev-push-slot="${sk}"]`).forEach((btn) => {
        const defLbl = btn.dataset.devPushDefault || 'Push';
        applyPushButtonAppearance(btn, sk, defLbl);
        const isBusy = job.phase === 'uploading' || job.phase === 'queued' || job.phase === 'building';
        btn.disabled = state.micState !== 'idle' || isBusy;
      });
    });

    // Update backup row Push button if a backup triggered the active push
    if (devToolsDom && devToolsDom.backupsList) {
      const bp = state.devTools.backupPushJob;
      devToolsDom.backupsList.querySelectorAll('[data-bkp-push-id]').forEach((btn) => {
        const bid = btn.dataset.bkpPushId;
        const bSlot = btn.dataset.bkpPushSlot;
        const job = state.devTools.pushJobs[bSlot];
        const isThisBackup = bp.id === bid && bp.slot === bSlot;
        if (isThisBackup && job && job.phase !== 'idle') {
          applyPushButtonAppearance(btn, bSlot, 'Push');
        } else {
          btn.classList.remove('is-push-busy', 'is-push-live', 'is-push-err');
          btn.textContent = 'Push';
        }
        const slotBusy = job && (job.phase === 'uploading' || job.phase === 'queued' || job.phase === 'building');
        btn.disabled = state.micState !== 'idle' || !state.devTools.patchMode || Boolean(slotBusy);
      });
    }
  }

  function startGithubDeployPolling(slotKey, cfg, targetPath, commitSha) {
    const job = state.devTools.pushJobs[slotKey];
    const startedAt = Date.now();
    const shortSha = String(commitSha || '').slice(0, 7);
    let pollCount = 0;
    const MAX_POLLS = 45; // ~3 min at 4s intervals

    job.phase = 'queued';
    job.commitSha = commitSha;
    job.startedAt = startedAt;
    job.label = 'Building 0s';
    job.detail = `Committed ${shortSha} → waiting for GitHub Pages…`;
    syncAllPushStatusUI();

    job.tickTimer = setInterval(() => {
      const cur = state.devTools.pushJobs[slotKey];
      if (!cur || cur.commitSha !== commitSha || (cur.phase !== 'queued' && cur.phase !== 'building')) {
        clearPushJobTimers(slotKey);
        return;
      }
      const sec = Math.max(1, Math.floor((Date.now() - startedAt) / 1000));
      cur.label = cur.phase === 'building' ? `Building ${sec}s` : `Queued ${sec}s`;
      syncAllPushStatusUI();
    }, 1000);

    const pollOnce = async () => {
      const cur = state.devTools.pushJobs[slotKey];
      if (!cur || cur.commitSha !== commitSha) return;
      pollCount += 1;

      try {
        const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/actions/runs?head_sha=${encodeURIComponent(commitSha)}&per_page=10`;
        const resp = await fetch(url, {
          method: 'GET',
          cache: 'no-store',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${cfg.token}`,
            'X-GitHub-Api-Version': '2022-11-28'
          }
        });

        if (resp.status === 403 || resp.status === 404) {
          clearPushJobTimers(slotKey);
          cur.phase = 'live';
          cur.label = 'Pushed ✓';
          cur.detail = `Committed ${shortSha} (add Actions: Read-only to track Pages build)`;
          syncAllPushStatusUI();
          showToast(`Pushed ${targetPath} (${shortSha})`);
          return;
        }

        if (resp.ok) {
          const json = await resp.json();
          const runs = Array.isArray(json && json.workflow_runs) ? json.workflow_runs : [];
          const pagesRun = runs.find((r) => {
            const n = String((r && r.name) || '').toLowerCase();
            const p = String((r && r.path) || '').toLowerCase();
            return n.includes('pages') || p.includes('pages');
          }) || runs[0] || null;

          if (pagesRun) {
            const st = String(pagesRun.status || '').toLowerCase();
            const conc = String(pagesRun.conclusion || '').toLowerCase();
            const sec = Math.max(1, Math.floor((Date.now() - startedAt) / 1000));

            if (st === 'completed') {
              clearPushJobTimers(slotKey);
              if (conc === 'success') {
                cur.phase = 'live';
                cur.label = 'Live ✓';
                cur.detail = `${targetPath} is live on GitHub Pages (${sec}s · ${shortSha}) — reload to apply`;
                syncAllPushStatusUI();
                showToast(`${targetPath} is Live ✓`);
              } else {
                cur.phase = 'error';
                cur.label = 'Build failed';
                cur.detail = `GitHub Pages build ${conc || 'failed'} (${shortSha})`;
                syncAllPushStatusUI();
                showToast(`Pages build ${conc || 'failed'}`);
              }
              return;
            } else if (st === 'in_progress') {
              cur.phase = 'building';
              cur.label = `Building ${sec}s`;
              cur.detail = `GitHub Pages building ${targetPath} (${shortSha})…`;
              syncAllPushStatusUI();
            } else {
              cur.phase = 'queued';
              cur.label = `Queued ${sec}s`;
              cur.detail = `GitHub Pages queued (${shortSha})…`;
              syncAllPushStatusUI();
            }
          }
        }
      } catch (_) {}

      if (pollCount >= MAX_POLLS) {
        clearPushJobTimers(slotKey);
        cur.phase = 'live';
        cur.label = 'Pushed ✓';
        cur.detail = `Committed ${shortSha} (Pages status timed out — check repo)`;
        syncAllPushStatusUI();
        return;
      }

      cur.pollTimer = setTimeout(pollOnce, 4000);
    };

    job.pollTimer = setTimeout(pollOnce, 3000);
  }

  async function executeGithubPush({ slotKey, targetPath, content, sourceLabel, backupId = null }) {
    const cfg = parseGithubRepoConfig();
    if (cfg.error) {
      showToast(cfg.error);
      if (devToolsDom && !state.devTools.ghAccordionOpen) {
        state.devTools.ghAccordionOpen = true;
        renderDevToolsUI();
      }
      return;
    }

    const prevJob = state.devTools.pushJobs[slotKey];
    if (prevJob && (prevJob.phase === 'uploading' || prevJob.phase === 'queued' || prevJob.phase === 'building')) {
      showToast(`Push for ${targetPath} is already in progress`);
      return;
    }

    clearPushJobTimers(slotKey);
    state.devTools.backupPushJob = backupId ? { id: backupId, slot: slotKey } : { id: null, slot: null };
    state.devTools.pushJobs[slotKey] = {
      phase: 'uploading',
      label: 'Uploading…',
      detail: `Uploading ${targetPath} to ${cfg.fullRepo} (${cfg.branch})…`,
      commitSha: '',
      startedAt: Date.now(),
      pollTimer: null,
      tickTimer: null
    };
    syncAllPushStatusUI();

    const ghHeaders = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    const encodedPath = targetPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
    const contentsUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;

    try {
      // 1) Fetch current file SHA (needed to overwrite existing file)
      let existingSha = null;
      const getResp = await fetch(`${contentsUrl}?ref=${encodeURIComponent(cfg.branch)}`, {
        method: 'GET',
        cache: 'no-store',
        headers: ghHeaders
      });

      if (getResp.ok) {
        const getJson = await getResp.json();
        if (getJson && typeof getJson.sha === 'string') {
          existingSha = getJson.sha;
        }
      } else if (getResp.status !== 404) {
        const errDetail = await parseResponseErrorText(getResp);
        throw new Error(`GitHub GET ${getResp.status}: ${errDetail || 'check token/repo'}`);
      }

      // 2) Commit UTF-8 Base64 content
      const b64 = utf8ToBase64(content);
      const putBody = {
        message: `Update ${targetPath} (${sourceLabel})`,
        content: b64,
        branch: cfg.branch
      };
      if (existingSha) putBody.sha = existingSha;

      const putResp = await fetch(contentsUrl, {
        method: 'PUT',
        headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders),
        body: JSON.stringify(putBody)
      });

      if (!putResp.ok) {
        const errDetail = await parseResponseErrorText(putResp);
        throw new Error(`GitHub PUT ${putResp.status}: ${errDetail || 'push rejected'}`);
      }

      const putJson = await putResp.json();
      const commitSha = (putJson && putJson.commit && putJson.commit.sha) || '';
      if (!commitSha) {
        state.devTools.pushJobs[slotKey].phase = 'live';
        state.devTools.pushJobs[slotKey].label = 'Pushed ✓';
        state.devTools.pushJobs[slotKey].detail = `Committed ${targetPath} to ${cfg.branch}`;
        syncAllPushStatusUI();
        showToast(`Pushed: ${targetPath}`);
        return;
      }

      startGithubDeployPolling(slotKey, cfg, targetPath, commitSha);
    } catch (err) {
      clearPushJobTimers(slotKey);
      const msg = err && err.message ? err.message : 'GitHub push failed';
      state.devTools.pushJobs[slotKey].phase = 'error';
      state.devTools.pushJobs[slotKey].label = 'Push failed';
      state.devTools.pushJobs[slotKey].detail = msg;
      syncAllPushStatusUI();
      showToast(msg);
    }
  }

  function requestPushSlotToGithub(slotKey) {
    const slotObj = state.devTools.files[slotKey];
    if (!slotObj || !slotObj.file || typeof slotObj.file.content !== 'string') {
      showToast('No file loaded');
      return;
    }
    const cfg = parseGithubRepoConfig();
    if (cfg.error) {
      showToast(cfg.error);
      if (!drawer.classList.contains('open')) openDrawer();
      state.devTools.accordionOpen = true;
      state.devTools.ghAccordionOpen = true;
      renderDevToolsUI();
      return;
    }
    const f = slotObj.file;
    const sizeStr = formatDevFileSizeKB(f.content);
    openDevConfirmModal({
      title: `Push ${slotObj.targetPath}?`,
      descHtml: `Загрузить <code>${escapeHtml(f.name)}</code> (${escapeHtml(sizeStr)}) в <code>${escapeHtml(cfg.fullRepo)}</code> (ветка <code>${escapeHtml(cfg.branch)}</code>) как <code>${escapeHtml(slotObj.targetPath)}</code>?`,
      confirmLabel: 'Push',
      onConfirm: () => {
        executeGithubPush({
          slotKey,
          targetPath: slotObj.targetPath,
          content: f.content,
          sourceLabel: `via PWA · ${formatHHMMSS(new Date())}`
        });
      }
    });
  }

  function requestPushBackupToGithub(bkp) {
    if (!bkp || typeof bkp.content !== 'string') return;
    const slotKey = bkp.slot === 'html' ? 'html' : 'js';
    const targetPath = state.devTools.files[slotKey].targetPath;
    const cfg = parseGithubRepoConfig();
    if (cfg.error) {
      showToast(cfg.error);
      state.devTools.ghAccordionOpen = true;
      renderDevToolsUI();
      return;
    }
    const sizeStr = formatDevFileSizeKB(bkp.content);
    openDevConfirmModal({
      title: `Push backup → ${targetPath}?`,
      descHtml: `Перезаписать <code>${escapeHtml(targetPath)}</code> в <code>${escapeHtml(cfg.fullRepo)}</code> (<code>${escapeHtml(cfg.branch)}</code>) бэкапом <code>${escapeHtml(bkp.name)}</code> от <strong>${escapeHtml(bkp.time)}</strong> (${escapeHtml(sizeStr)})?`,
      confirmLabel: 'Push',
      onConfirm: () => {
        executeGithubPush({
          slotKey,
          targetPath,
          content: bkp.content,
          sourceLabel: `backup ${bkp.time}`,
          backupId: bkp.id
        });
      }
    });
  }

  /* ---- Live Local Preview Sandbox (Isolated Preview_DB + Error Bridge) ---- */
  const PREVIEW_DB_NAME = 'OpenRouterPWA_Preview_DB';
  let devPreviewDom = null;
  let devPreviewMsgListenerBound = false;

  function openPreviewDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(PREVIEW_DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('ttsCache')) db.createObjectStore('ttsCache', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Preview DB open error'));
    });
  }

  async function syncApiKeysToPreviewDB() {
    if (!state.devTools.previewSyncKeys) return;
    let db = null;
    try {
      db = await openPreviewDB();
      const existing = await new Promise((resolve) => {
        const tx = db.transaction('kv', 'readonly');
        const req = tx.objectStore('kv').get('settings');
        req.onsuccess = () => resolve(req.result && req.result.value ? req.result.value : null);
        req.onerror = () => resolve(null);
      });
      const nextSettings = Object.assign({}, existing || {}, {
        provider: state.provider,
        apiKeys: {
          openrouter: state.apiKeys.openrouter || '',
          customUrl: state.apiKeys.customUrl || '',
          elevenlabs: state.apiKeys.elevenlabs || ''
        }
      });
      await new Promise((resolve) => {
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ key: 'settings', value: nextSettings });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      });
    } catch (_) {
    } finally {
      if (db) {
        try { db.close(); } catch (_) {}
      }
    }
  }

  function deletePreviewDB() {
    return new Promise((resolve) => {
      if (!window.indexedDB) { resolve(false); return; }
      try {
        const req = indexedDB.deleteDatabase(PREVIEW_DB_NAME);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
        req.onblocked = () => resolve(true);
      } catch (_) {
        resolve(false);
      }
    });
  }

  function revokePreviewBlobUrl() {
    const pv = state.devTools.preview;
    if (pv && pv.jsBlobUrl) {
      try { URL.revokeObjectURL(pv.jsBlobUrl); } catch (_) {}
      pv.jsBlobUrl = null;
    }
  }

  function isolatePreviewJsCode(rawJs) {
    // Redirect production IndexedDB name to isolated Preview DB so sandbox never touches live data
    let code = String(rawJs || '');
    code = code.replace(
      /(const|let|var)\s+DB_NAME\s*=\s*(['"])OpenRouterPWA_DB\2/g,
      `$1 DB_NAME = '${PREVIEW_DB_NAME}'`
    );
    return code;
  }

  function buildPreviewBootstrapSnippet(token, jsBlobUrl) {
    const safeToken = JSON.stringify(String(token || ''));
    const safeBlobUrl = JSON.stringify(String(jsBlobUrl || ''));
    const bootstrapJs = [
      '(function(){',
      '  window.__IS_DEV_PREVIEW__ = true;',
      `  var TOKEN = ${safeToken};`,
      `  var BLOB_URL = ${safeBlobUrl};`,
      '  try {',
      '    Object.defineProperty(window.navigator, "standalone", { configurable: true, get: function(){ return false; } });',
      '  } catch(_) {}',
      '  function cleanSrc(s){',
      '    if (!s) return "";',
      '    var str = String(s);',
      '    if (BLOB_URL && str.indexOf(BLOB_URL) !== -1) return str.split(BLOB_URL).join("app.js");',
      '    return str.replace(/blob:https?:\\/\\/[^\\s:)]+/g, "app.js");',
      '  }',
      '  function send(kind, message, line, col, stack){',
      '    try {',
      '      window.parent.postMessage({',
      '        type: "__DEV_PREVIEW_ERR__",',
      '        token: TOKEN,',
      '        kind: kind || "Error",',
      '        message: cleanSrc(message || "Unknown error").slice(0, 1200),',
      '        line: Number(line) || 0,',
      '        col: Number(col) || 0,',
      '        stack: cleanSrc(stack || "").slice(0, 1400)',
      '      }, "*");',
      '    } catch(_) {}',
      '  }',
      '  window.addEventListener("error", function(ev){',
      '    var msg = (ev && ev.message) || (ev && ev.error && ev.error.message) || "Runtime Error";',
      '    var st = (ev && ev.error && ev.error.stack) ? String(ev.error.stack) : "";',
      '    send("Error", msg, ev && ev.lineno, ev && ev.colno, st);',
      '  });',
      '  window.addEventListener("unhandledrejection", function(ev){',
      '    var r = ev && ev.reason;',
      '    var msg = (r && r.message) ? r.message : String(r || "Unhandled Promise Rejection");',
      '    var st = (r && r.stack) ? String(r.stack) : "";',
      '    send("Promise", msg, 0, 0, st);',
      '  });',
      '  var origErr = console.error;',
      '  console.error = function(){',
      '    try {',
      '      var parts = [];',
      '      for (var i = 0; i < arguments.length; i++) {',
      '        var a = arguments[i];',
      '        if (a && a.stack) parts.push(String(a.stack));',
      '        else if (typeof a === "object") { try { parts.push(JSON.stringify(a)); } catch(_) { parts.push(String(a)); } }',
      '        else parts.push(String(a));',
      '      }',
      '      send("console.error", parts.join(" "), 0, 0, "");',
      '    } catch(_) {}',
      '    if (typeof origErr === "function") return origErr.apply(console, arguments);',
      '  };',
      '})();'
    ].join('\n');

    const previewFixCss = [
      '<style id="__devPreviewFixStyles">',
      '  :root { --safe-top: 0px !important; --safe-bottom: 0px !important; }',
      '  html, body { height: 100% !important; min-height: 100% !important; }',
      '  .app-shell { top: 0 !important; bottom: 0 !important; height: 100% !important; }',
      '  .bottom-dock { padding-bottom: 14px !important; }',
      '</style>'
    ].join('\n');

    return `<script>${bootstrapJs}<\/script>\n${previewFixCss}`;
  }

  function assemblePreviewSrcdoc(rawHtml, rawJs, token) {
    const isolatedJs = isolatePreviewJsCode(rawJs);
    const jsBlob = new Blob([isolatedJs], { type: 'application/javascript;charset=utf-8' });
    const jsBlobUrl = URL.createObjectURL(jsBlob);
    revokePreviewBlobUrl();
    state.devTools.preview.jsBlobUrl = jsBlobUrl;

    let html = String(rawHtml || '');

    // 1) Neutralize iOS pre-body standalone height-lock script so iframe fits cleanly
    html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) => {
      if (tag.includes('ios-standalone') && tag.includes('--pwa-screen-h')) {
        return '<!-- ios-standalone lock disabled in Live Preview -->';
      }
      return tag;
    });

    // 2) Replace the ./app.js loader script (either dynamic inline or <script src="./app.js...">) with our Blob URL
    let replacedLoader = false;
    html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) => {
      if (/(?:\.\/)?app[0-9a-zA-Z_-]*\.js\b/i.test(tag)) {
        replacedLoader = true;
        return `<script src="${jsBlobUrl}"><\/script>`;
      }
      return tag;
    });

    if (!replacedLoader) {
      if (/<\/body>/i.test(html)) {
        html = html.replace(/<\/body>/i, `<script src="${jsBlobUrl}"><\/script>\n</body>`);
      } else {
        html += `\n<script src="${jsBlobUrl}"><\/script>`;
      }
    }

    // 3) Inject <base> (if missing) + error bridge + viewport fix CSS right after <head>
    const hasBase = /<base\b/i.test(html);
    const baseHref = escapeHtml(window.location.href.split('#')[0].split('?')[0]);
    const baseTag = hasBase ? '' : `<base href="${baseHref}">\n`;
    const headInject = `${baseTag}${buildPreviewBootstrapSnippet(token, jsBlobUrl)}\n`;

    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInject}`);
    } else {
      html = `${headInject}${html}`;
    }

    return html;
  }

  async function resolvePreviewSources() {
    const dt = state.devTools;
    const htmlSlotFile = dt.files.html && dt.files.html.file;
    const jsSlotFile = dt.files.js && dt.files.js.file;

    let htmlText = htmlSlotFile && typeof htmlSlotFile.content === 'string' ? htmlSlotFile.content : '';
    let jsText = jsSlotFile && typeof jsSlotFile.content === 'string' ? jsSlotFile.content : '';

    if (!htmlText) {
      if (dt.preview.liveHtmlCache) {
        htmlText = dt.preview.liveHtmlCache;
      } else {
        try {
          const resp = await fetch(`./index.html?preview_src=${Date.now()}`, { cache: 'no-store' });
          if (resp.ok) {
            htmlText = await resp.text();
            dt.preview.liveHtmlCache = htmlText;
          }
        } catch (_) {}
      }
    }

    if (!jsText) {
      if (dt.preview.liveJsCache) {
        jsText = dt.preview.liveJsCache;
      } else {
        try {
          const resp = await fetch(`./app.js?preview_src=${Date.now()}`, { cache: 'no-store' });
          if (resp.ok) {
            jsText = await resp.text();
            dt.preview.liveJsCache = jsText;
          }
        } catch (_) {}
      }
    }

    if (!htmlText) {
      throw new Error('Could not load index.html — upload index.html in Developer Tools');
    }
    if (!jsText) {
      throw new Error('Could not load app.js — upload app.js in Developer Tools');
    }

    const badgeParts = [];
    if (htmlSlotFile) badgeParts.push('HTML*');
    else badgeParts.push('HTML');
    if (jsSlotFile) badgeParts.push('JS*');
    else badgeParts.push('JS');

    return {
      htmlText,
      jsText,
      tagLabel: badgeParts.join(' + ')
    };
  }

  function renderPreviewErrorsUI() {
    if (!devPreviewDom) return;
    const pv = state.devTools.preview;
    const count = pv.errors.length;

    devPreviewDom.errorsBtn.textContent = `Errors (${count})`;
    devPreviewDom.errorsBtn.classList.toggle('has-errors', count > 0);
    devPreviewDom.consoleEl.classList.toggle('open', Boolean(pv.errorsOpen));
    devPreviewDom.sendErrBtn.disabled = count === 0;
    devPreviewDom.clearErrBtn.disabled = count === 0;

    devPreviewDom.consoleList.innerHTML = '';
    if (count === 0) {
      devPreviewDom.consoleList.innerHTML = '<div class="dev-pv-console-empty">No runtime errors captured</div>';
      return;
    }

    pv.errors.forEach((err, idx) => {
      const item = document.createElement('div');
      item.className = 'dev-pv-err-item';
      const loc = err.line ? `app.js:${err.line}${err.col ? `:${err.col}` : ''}` : err.kind;
      item.innerHTML = `
        <div class="dev-pv-err-meta">
          <span>#${idx + 1} · ${escapeHtml(err.kind)} · ${escapeHtml(loc)}</span>
          <span>${escapeHtml(err.time)}</span>
        </div>
        <div class="dev-pv-err-msg">${escapeHtml(err.message)}</div>
        ${err.stack ? `<div class="dev-pv-err-stack">${escapeHtml(err.stack)}</div>` : ''}
      `;
      devPreviewDom.consoleList.appendChild(item);
    });
  }

  function sendPreviewErrorsToAI() {
    const errs = state.devTools.preview.errors || [];
    if (errs.length === 0) return;

    const lines = [
      'Runtime errors captured in Live Preview sandbox (fix these in the active file):',
      ''
    ];
    errs.slice(0, 12).forEach((e, idx) => {
      const loc = e.line ? ` (line ${e.line}${e.col ? `:${e.col}` : ''})` : '';
      lines.push(`${idx + 1}. [${e.kind}]${loc}: ${e.message}`);
      if (e.stack) {
        const shortStack = e.stack.split('\n').slice(0, 4).join('\n');
        lines.push(shortStack);
      }
    });

    closeDevPreview();
    closeDrawer();
    const report = lines.join('\n').trim();
    const existing = chatInput.value.trim();
    chatInput.value = existing ? `${existing}\n\n${report}` : report;
    updateComposerLayout();
    syncSendButton();
    chatInput.focus();
    showToast(`Added ${errs.length} preview error(s) to input`);
  }

  function openPreviewPushPicker() {
    const hasHtml = Boolean(state.devTools.files.html && state.devTools.files.html.file);
    const hasJs = Boolean(state.devTools.files.js && state.devTools.files.js.file);
    if (!hasHtml && !hasJs) {
      showToast('No local files loaded to push');
      return;
    }
    if (hasHtml && !hasJs) {
      requestPushSlotToGithub('html');
      return;
    }
    if (hasJs && !hasHtml) {
      requestPushSlotToGithub('js');
      return;
    }

    // Both slots loaded: show clean stacked chooser modal
    ensureDevConfirmModal();
    devConfirmPendingCb = null;
    const card = devConfirmModalEl.querySelector('.dev-modal-card');
    const titleEl = card.querySelector('#devModalTitle');
    const descEl = card.querySelector('#devModalDesc');
    const actionsEl = card.querySelector('.dev-modal-actions');

    titleEl.textContent = 'Push to GitHub';
    descEl.innerHTML = 'Выбери, какой файл запушить в репозиторий:';
    actionsEl.classList.add('is-stacked');
    actionsEl.innerHTML = `
      <button type="button" class="dev-modal-btn is-confirm" id="devPickPushJsBtn">Push app.js (${escapeHtml(state.devTools.files.js.file.name)})</button>
      <button type="button" class="dev-modal-btn is-confirm" id="devPickPushHtmlBtn">Push index.html (${escapeHtml(state.devTools.files.html.file.name)})</button>
      <button type="button" class="dev-modal-btn is-cancel" id="devPickCancelBtn">Cancel</button>
    `;

    actionsEl.querySelector('#devPickPushJsBtn').addEventListener('click', () => {
      closeDevConfirmModal();
      requestPushSlotToGithub('js');
    });
    actionsEl.querySelector('#devPickPushHtmlBtn').addEventListener('click', () => {
      closeDevConfirmModal();
      requestPushSlotToGithub('html');
    });
    actionsEl.querySelector('#devPickCancelBtn').addEventListener('click', () => {
      closeDevConfirmModal();
    });

    devConfirmModalEl.classList.add('open');
  }

  function ensureDevPreviewOverlay() {
    if (devPreviewDom) return;

    const el = document.createElement('div');
    el.className = 'dev-preview-overlay';
    el.id = 'devPreviewOverlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Live Preview Sandbox');
    el.innerHTML = `
      <div class="dev-preview-bar">
        <div class="dev-preview-bar-left">
          <button type="button" class="dev-pv-btn" id="devPvCloseBtn">Close</button>
          <span class="dev-pv-tag" id="devPvTag">Preview</span>
        </div>
        <div class="dev-preview-bar-right">
          <button type="button" class="dev-pv-btn" id="devPvErrorsBtn">Errors (0)</button>
          <button type="button" class="dev-pv-btn is-icon" id="devPvReloadBtn" aria-label="Reload Preview" title="Reload">↻</button>
          <button type="button" class="dev-pv-btn is-primary" id="devPvPushBtn">Push</button>
        </div>
      </div>
      <div class="dev-preview-stage">
        <div class="dev-preview-console" id="devPvConsole">
          <div class="dev-pv-console-head">
            <span class="dev-pv-console-title">Preview Console · Isolated DB</span>
            <div class="dev-pv-console-actions">
              <button type="button" class="dev-pv-console-btn is-send" id="devPvSendErrBtn" disabled>Send to AI</button>
              <button type="button" class="dev-pv-console-btn" id="devPvClearErrBtn" disabled>Clear</button>
              <button type="button" class="dev-pv-console-btn" id="devPvResetDbBtn">Reset DB</button>
            </div>
          </div>
          <div class="dev-pv-console-list" id="devPvConsoleList"></div>
        </div>
        <iframe
          class="dev-preview-iframe"
          id="devPvIframe"
          title="Live Local Preview"
          allow="microphone; autoplay; clipboard-write"
        ></iframe>
      </div>
    `;
    document.body.appendChild(el);

    devPreviewDom = {
      overlay: el,
      closeBtn: el.querySelector('#devPvCloseBtn'),
      tagEl: el.querySelector('#devPvTag'),
      errorsBtn: el.querySelector('#devPvErrorsBtn'),
      reloadBtn: el.querySelector('#devPvReloadBtn'),
      pushBtn: el.querySelector('#devPvPushBtn'),
      consoleEl: el.querySelector('#devPvConsole'),
      consoleList: el.querySelector('#devPvConsoleList'),
      sendErrBtn: el.querySelector('#devPvSendErrBtn'),
      clearErrBtn: el.querySelector('#devPvClearErrBtn'),
      resetDbBtn: el.querySelector('#devPvResetDbBtn'),
      iframe: el.querySelector('#devPvIframe')
    };

    devPreviewDom.closeBtn.addEventListener('click', () => closeDevPreview());
    devPreviewDom.errorsBtn.addEventListener('click', () => {
      state.devTools.preview.errorsOpen = !state.devTools.preview.errorsOpen;
      renderPreviewErrorsUI();
    });
    devPreviewDom.reloadBtn.addEventListener('click', () => {
      reloadDevPreviewIframe();
    });
    devPreviewDom.pushBtn.addEventListener('click', () => {
      openPreviewPushPicker();
    });
    devPreviewDom.sendErrBtn.addEventListener('click', () => {
      sendPreviewErrorsToAI();
    });
    devPreviewDom.clearErrBtn.addEventListener('click', () => {
      state.devTools.preview.errors = [];
      renderPreviewErrorsUI();
    });
    devPreviewDom.resetDbBtn.addEventListener('click', async () => {
      devPreviewDom.iframe.removeAttribute('srcdoc');
      revokePreviewBlobUrl();
      await deletePreviewDB();
      showToast('Preview DB cleared');
      reloadDevPreviewIframe();
    });

    if (!devPreviewMsgListenerBound) {
      devPreviewMsgListenerBound = true;
      window.addEventListener('message', (ev) => {
        const data = ev && ev.data;
        if (!data || data.type !== '__DEV_PREVIEW_ERR__') return;
        const pv = state.devTools.preview;
        if (!pv.open || !pv.token || data.token !== pv.token) return;
        pv.errors.push({
          kind: String(data.kind || 'Error'),
          message: String(data.message || 'Unknown error'),
          line: Number(data.line) || 0,
          col: Number(data.col) || 0,
          stack: String(data.stack || ''),
          time: formatHHMMSS(new Date())
        });
        if (pv.errors.length > 50) pv.errors.shift();
        renderPreviewErrorsUI();
      });
    }
  }

  function isDevPreviewOpen() {
    return Boolean(state.devTools.preview && state.devTools.preview.open);
  }

  async function reloadDevPreviewIframe() {
    ensureDevPreviewOverlay();
    const pv = state.devTools.preview;
    pv.errors = [];
    pv.errorsOpen = false;
    pv.token = 'pv-' + Date.now() + '-' + Math.floor(Math.random() * 100000);
    renderPreviewErrorsUI();

    try {
      const { htmlText, jsText, tagLabel } = await resolvePreviewSources();
      if (!pv.open) return;
      devPreviewDom.tagEl.textContent = tagLabel;

      await syncApiKeysToPreviewDB();
      if (!pv.open) return;

      const srcdoc = assemblePreviewSrcdoc(htmlText, jsText, pv.token);
      devPreviewDom.iframe.removeAttribute('src');
      devPreviewDom.iframe.srcdoc = srcdoc;
    } catch (err) {
      const msg = err && err.message ? err.message : 'Failed to launch Preview';
      pv.errors.push({
        kind: 'Preview',
        message: msg,
        line: 0,
        col: 0,
        stack: '',
        time: formatHHMMSS(new Date())
      });
      pv.errorsOpen = true;
      renderPreviewErrorsUI();
      showToast(msg);
    }
  }

  async function openDevPreview() {
    if (window.__IS_DEV_PREVIEW__) {
      showToast('Already running inside Live Preview');
      return;
    }
    if (state.micState !== 'idle') return;

    closePopover();
    closeContextMenu();
    setBottomPanel(null);
    stopActivePlayback();
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }

    ensureDevPreviewOverlay();
    state.devTools.preview.open = true;
    devPreviewDom.overlay.classList.add('open');
    await reloadDevPreviewIframe();
  }

  function closeDevPreview() {
    const pv = state.devTools.preview;
    pv.open = false;
    pv.errorsOpen = false;
    pv.token = '';
    if (devPreviewDom) {
      devPreviewDom.overlay.classList.remove('open');
      devPreviewDom.consoleEl.classList.remove('open');
      devPreviewDom.iframe.removeAttribute('srcdoc');
      devPreviewDom.iframe.src = 'about:blank';
    }
    revokePreviewBlobUrl();
  }

  /* ---- Drawer UI Sync & Construction ---- */
  function syncDevToolsDisabledState() {
    if (!devToolsDom) return;
    const locked = state.micState !== 'idle';
    const devOff = !state.devTools.patchMode;
    const bodyLocked = locked || devOff;

    if (devToolsDom.toggleBtn) devToolsDom.toggleBtn.disabled = locked;
    if (devToolsDom.accBtn) devToolsDom.accBtn.classList.toggle('is-dev-off', devOff);
    if (devToolsDom.toolsBody) devToolsDom.toolsBody.classList.toggle('is-dev-disabled', devOff);

    const anySlotLoaded = Boolean(
      (state.devTools.files.html && state.devTools.files.html.file) ||
      (state.devTools.files.js && state.devTools.files.js.file)
    );
    if (devToolsDom.previewLaunchBtn) devToolsDom.previewLaunchBtn.disabled = bodyLocked || !anySlotLoaded;
    if (devToolsDom.previewKeysBtn) devToolsDom.previewKeysBtn.disabled = bodyLocked;
    ['html', 'js'].forEach((sk) => {
      const sDom = devToolsDom.slots[sk];
      const hasFile = Boolean(state.devTools.files[sk].file);
      const job = state.devTools.pushJobs[sk];
      const busy = job && (job.phase === 'uploading' || job.phase === 'queued' || job.phase === 'building');
      if (sDom.inAiBtn) sDom.inAiBtn.disabled = bodyLocked;
      if (sDom.uploadBtn) sDom.uploadBtn.disabled = bodyLocked;
      if (sDom.downloadBtn) sDom.downloadBtn.disabled = bodyLocked || !hasFile;
      if (sDom.backupBtn) sDom.backupBtn.disabled = bodyLocked || !hasFile;
      if (sDom.deleteBtn) sDom.deleteBtn.disabled = bodyLocked || !hasFile;
      if (sDom.pushBtn) sDom.pushBtn.disabled = bodyLocked || !hasFile || busy;
    });

    if (devToolsDom.ghTrigger) devToolsDom.ghTrigger.disabled = bodyLocked;
    if (devToolsDom.ghTokenInput) devToolsDom.ghTokenInput.disabled = bodyLocked;
    if (devToolsDom.ghTokenEyeBtn) devToolsDom.ghTokenEyeBtn.disabled = bodyLocked;
    if (devToolsDom.ghRepoInput) devToolsDom.ghRepoInput.disabled = bodyLocked;
    if (devToolsDom.ghBranchInput) devToolsDom.ghBranchInput.disabled = bodyLocked;

    if (devToolsDom.backupsList) {
      devToolsDom.backupsList.querySelectorAll('button').forEach((b) => {
        if (b.dataset.bkpPushSlot) {
          const j = state.devTools.pushJobs[b.dataset.bkpPushSlot];
          const busy = j && (j.phase === 'uploading' || j.phase === 'queued' || j.phase === 'building');
          b.disabled = bodyLocked || Boolean(busy);
        } else {
          b.disabled = bodyLocked;
        }
      });
    }
  }

  function renderDevToolsUI() {
    ensureDevToolsAccordion();
    if (!devToolsDom) return;

    const dt = state.devTools;
    const ctx = getActiveDevContextState();

    // Sync accordion open states
    devToolsDom.accBtn.classList.toggle('open', Boolean(dt.accordionOpen));
    devToolsDom.accCollapse.classList.toggle('open', Boolean(dt.accordionOpen));
    devToolsDom.accBtn.setAttribute('aria-expanded', String(Boolean(dt.accordionOpen)));

    devToolsDom.ghTrigger.classList.toggle('open', Boolean(dt.ghAccordionOpen));
    devToolsDom.ghCollapse.classList.toggle('open', Boolean(dt.ghAccordionOpen));
    devToolsDom.ghTrigger.setAttribute('aria-expanded', String(Boolean(dt.ghAccordionOpen)));

    if (devToolsDom.hdrBadge) {
      let badgeText = '';
      if (dt.patchMode) {
        if (ctx.htmlFile && ctx.jsFile) badgeText = 'HTML+JS';
        else if (ctx.jsFile) badgeText = 'JS';
        else if (ctx.htmlFile) badgeText = 'HTML';
        else badgeText = 'NO FILES';
      }
      devToolsDom.hdrBadge.textContent = badgeText;
      devToolsDom.hdrBadge.classList.toggle('visible', Boolean(dt.patchMode));
      devToolsDom.hdrBadge.classList.toggle('is-live', ctx.enabled);
    }

    if (devToolsDom.toggleBtn) {
      devToolsDom.toggleBtn.classList.toggle('is-on', Boolean(dt.patchMode));
      devToolsDom.toggleBtn.setAttribute('aria-checked', String(Boolean(dt.patchMode)));
    }

    if (devToolsDom.previewKeysBtn) {
      const skOn = Boolean(dt.previewSyncKeys);
      devToolsDom.previewKeysBtn.classList.toggle('is-on', skOn);
      devToolsDom.previewKeysBtn.setAttribute('aria-pressed', String(skOn));
      devToolsDom.previewKeysBtn.textContent = skOn ? 'Keys ✓' : 'Keys';
    }

    // Render both slots (index.html & app.js)
    ['html', 'js'].forEach((sk) => {
      const slotObj = dt.files[sk];
      const sDom = devToolsDom.slots[sk];
      const af = slotObj && slotObj.file;
      const hasFile = Boolean(af && typeof af.content === 'string');

      if (hasFile) {
        sDom.fileNameEl.textContent = af.name;
        sDom.fileNameEl.classList.remove('is-empty');
        sDom.fileSizeEl.textContent = `${formatDevFileSizeKB(af.content)} → ${slotObj.targetPath}`;
      } else {
        sDom.fileNameEl.textContent = 'No file loaded';
        sDom.fileNameEl.classList.add('is-empty');
        sDom.fileSizeEl.textContent = `target: ${slotObj.targetPath}`;
      }

      sDom.inAiBtn.classList.toggle('is-on', Boolean(slotObj.inAi));
      sDom.inAiBtn.setAttribute('aria-pressed', String(Boolean(slotObj.inAi)));
      sDom.inAiBtn.textContent = slotObj.inAi ? 'In AI ✓' : 'In AI';
    });

    if (devToolsDom.domMapHint) {
      devToolsDom.domMapHint.classList.toggle('visible', Boolean(ctx.includeDomMap));
    }

    // GitHub fields sync
    const ghCfg = parseGithubRepoConfig();
    const ghReady = !ghCfg.error;
    if (devToolsDom.ghStatusPill) {
      devToolsDom.ghStatusPill.textContent = ghReady ? ghCfg.fullRepo : 'Setup';
      devToolsDom.ghStatusPill.classList.toggle('is-ready', ghReady);
    }
    if (devToolsDom.ghTokenInput && document.activeElement !== devToolsDom.ghTokenInput) {
      devToolsDom.ghTokenInput.value = dt.github.token || '';
    }
    if (devToolsDom.ghRepoInput && document.activeElement !== devToolsDom.ghRepoInput) {
      devToolsDom.ghRepoInput.value = dt.github.repo || '';
    }
    if (devToolsDom.ghBranchInput && document.activeElement !== devToolsDom.ghBranchInput) {
      devToolsDom.ghBranchInput.value = dt.github.branch || 'main';
    }

    // Backups list
    if (devToolsDom.backupsList) {
      devToolsDom.backupsList.innerHTML = '';
      const backups = Array.isArray(dt.backups) ? dt.backups : [];
      if (backups.length === 0) {
        devToolsDom.backupsList.innerHTML = '<div class="dev-backups-empty">No backups</div>';
      } else {
        backups.forEach((bkp) => {
          const bSlot = bkp.slot === 'html' ? 'html' : 'js';
          const row = document.createElement('div');
          row.className = 'dev-backup-row';

          const top = document.createElement('div');
          top.className = 'dev-backup-top';
          top.innerHTML = `
            <span class="dev-slot-badge">${bSlot === 'html' ? 'HTML' : 'JS'}</span>
            <div class="dev-backup-meta">
              <span class="dev-backup-name">${escapeHtml(bkp.name)}</span>
              <span class="dev-backup-time">${escapeHtml(bkp.time)} · ${escapeHtml(formatDevFileSizeKB(bkp.content))}</span>
            </div>
          `;

          const acts = document.createElement('div');
          acts.className = 'dev-backup-actions';

          const restoreBtn = document.createElement('button');
          restoreBtn.type = 'button';
          restoreBtn.className = 'dev-mini-btn';
          restoreBtn.textContent = 'Restore';
          restoreBtn.addEventListener('click', async () => {
            if (state.micState !== 'idle' || !state.devTools.patchMode) return;
            state.devTools.files[bSlot].file = {
              name: bkp.name,
              content: bkp.content,
              updatedAt: Date.now()
            };
            if (state.devTools.pushJobs[bSlot].phase === 'live' || state.devTools.pushJobs[bSlot].phase === 'error') {
              resetPushJobState(bSlot);
            }
            await persistDevFiles();
            renderDevToolsUI();
            showToast(`Restored ${bSlot.toUpperCase()}: ${bkp.name} (${bkp.time})`);
          });

          const pushBkpBtn = document.createElement('button');
          pushBkpBtn.type = 'button';
          pushBkpBtn.className = 'dev-mini-btn';
          pushBkpBtn.dataset.bkpPushId = bkp.id;
          pushBkpBtn.dataset.bkpPushSlot = bSlot;
          pushBkpBtn.textContent = 'Push';
          pushBkpBtn.addEventListener('click', () => {
            if (state.micState !== 'idle' || !state.devTools.patchMode) return;
            requestPushBackupToGithub(bkp);
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'dev-mini-btn is-danger';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', async () => {
            if (state.micState !== 'idle' || !state.devTools.patchMode) return;
            state.devTools.backups = (state.devTools.backups || []).filter((item) => item.id !== bkp.id);
            await persistDevBackups();
            renderDevToolsUI();
            showToast('Backup deleted');
          });

          acts.appendChild(restoreBtn);
          acts.appendChild(pushBkpBtn);
          acts.appendChild(delBtn);
          row.appendChild(top);
          row.appendChild(acts);
          devToolsDom.backupsList.appendChild(row);
        });
      }
    }

    syncAllPushStatusUI();
    syncDevToolsDisabledState();
  }

  function buildDevSlotCardHtml(slotKey, badgeText) {
    return `
      <div class="dev-file-card" data-dev-slot-card="${slotKey}">
        <div class="dev-slot-head">
          <div class="dev-slot-title-wrap">
            <span class="dev-slot-badge">${badgeText}</span>
            <div class="dev-file-meta">
              <span class="dev-file-name is-empty" id="devFileName_${slotKey}">No file loaded</span>
              <span class="dev-file-size" id="devFileSize_${slotKey}"></span>
            </div>
          </div>
          <button class="dev-inai-pill is-on" id="devInAi_${slotKey}" type="button" aria-pressed="true">In AI ✓</button>
        </div>
        ${slotKey === 'html' ? '<div class="dev-dommap-hint" id="devDomMapHint">HTML excluded · lightweight DOM map auto-sent to AI</div>' : ''}
        <div class="dev-btn-row-2">
          <button class="dev-btn is-primary" id="devUpload_${slotKey}" type="button">Upload</button>
          <button class="dev-btn" id="devPush_${slotKey}" type="button">Push</button>
        </div>
        <div class="dev-btn-row-3">
          <button class="dev-btn" id="devDownload_${slotKey}" type="button">Download</button>
          <button class="dev-btn" id="devBackup_${slotKey}" type="button">Backup</button>
          <button class="dev-btn is-danger" id="devDelete_${slotKey}" type="button">Delete</button>
        </div>
        <div class="dev-push-detail" id="devPushDetail_${slotKey}"></div>
      </div>
    `;
  }

  function ensureDevToolsAccordion() {
    if (devToolsDom) return;
    const balanceCard = balanceAccordionBtn ? balanceAccordionBtn.closest('.drawer-section-card') : null;
    const drawerContent = drawer ? drawer.querySelector('.drawer-content') : null;
    if (!drawerContent) return;

    devFileInput = document.createElement('input');
    devFileInput.type = 'file';
    devFileInput.id = 'devToolsFileInput';
    devFileInput.accept = '.js,.html,text/javascript,application/javascript,text/html';
    devFileInput.style.display = 'none';
    appShell.appendChild(devFileInput);

    devFileInput.addEventListener('change', async () => {
      const file = devFileInput.files && devFileInput.files[0];
      devFileInput.value = '';
      if (!file) return;
      const fname = String(file.name || '').trim();
      const targetSlot = devUploadTargetSlot === 'html' ? 'html' : 'js';

      if (targetSlot === 'html' && !/\.html?$/i.test(fname)) {
        showToast('HTML slot accepts .html files');
        return;
      }
      if (targetSlot === 'js' && !/\.js$/i.test(fname)) {
        showToast('JS slot accepts .js files');
        return;
      }
      try {
        const content = await file.text();
        state.devTools.files[targetSlot].file = {
          name: fname,
          content,
          updatedAt: Date.now()
        };
        if (state.devTools.pushJobs[targetSlot].phase === 'live' || state.devTools.pushJobs[targetSlot].phase === 'error') {
          resetPushJobState(targetSlot);
        }
        await persistDevFiles();
        renderDevToolsUI();
        showToast(`Loaded ${targetSlot.toUpperCase()}: ${fname} (${formatDevFileSizeKB(content)})`);
      } catch (_) {
        showToast(`Failed to read ${fname}`);
      }
    });

    const card = document.createElement('div');
    card.className = 'drawer-section-card';
    card.id = 'devToolsSectionCard';
    card.innerHTML = `
      <div class="accordion-trigger dev-acc-head" id="devAccordionBtn" role="button" tabindex="0" aria-expanded="false">
        <span class="dev-acc-title-wrap">
          <span class="dev-acc-title-text">Developer Tools</span>
          <span class="dev-hdr-badge" id="devHdrBadge"></span>
        </span>
        <span class="accordion-trigger-right">
          <button class="dev-hdr-check-btn" id="devPatchModeToggle" type="button" role="checkbox" aria-checked="false" aria-label="Dev Patch Mode">
            <span class="dev-hdr-check-box">
              <svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>
            </span>
          </button>
          <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
        </span>
      </div>
      <div class="accordion-collapse" id="devAccordionCollapse">
        <div class="accordion-inner">
          <div class="dev-tools-body" id="devToolsBody">

            <div class="dev-preview-launch-row">
              <button class="dev-preview-launch-btn" id="devPreviewLaunchBtn" type="button">
                <svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
                <span>Live Preview</span>
              </button>
              <button class="dev-keys-pill is-on" id="devPreviewKeysBtn" type="button" aria-pressed="true" title="Копировать API ключи в изолированную базу превью">Keys ✓</button>
            </div>

            ${buildDevSlotCardHtml('html', 'HTML')}
            ${buildDevSlotCardHtml('js', 'JS')}

            <div class="dev-gh-card">
              <button class="dev-gh-trigger" id="devGhAccordionBtn" type="button" aria-expanded="false">
                <span>GitHub Deploy</span>
                <span class="accordion-trigger-right">
                  <span class="dev-gh-status-pill" id="devGhStatusPill">Setup</span>
                  <svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </span>
              </button>
              <div class="accordion-collapse" id="devGhAccordionCollapse">
                <div class="accordion-inner">
                  <div class="dev-gh-body">
                    <div class="field-group">
                      <label class="field-label" for="devGhTokenInput">Fine-grained Token</label>
                      <div class="input-wrap">
                        <input type="password" id="devGhTokenInput" placeholder="github_pat_..." autocomplete="off">
                        <button class="eye-btn" id="devGhTokenEyeBtn" type="button" aria-label="Показать GitHub Token">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
                        </button>
                      </div>
                    </div>
                    <div class="field-group">
                      <label class="field-label" for="devGhRepoInput">Repository (owner/repo)</label>
                      <div class="input-wrap">
                        <input type="text" id="devGhRepoInput" placeholder="username/my-repo" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
                      </div>
                    </div>
                    <div class="field-group">
                      <label class="field-label" for="devGhBranchInput">Branch</label>
                      <div class="input-wrap">
                        <input type="text" id="devGhBranchInput" placeholder="main" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="dev-backups-wrap">
              <div class="dev-backups-title">Backups</div>
              <div class="dev-backups-list" id="devBackupsList"></div>
            </div>
          </div>
        </div>
      </div>
    `;

    if (balanceCard && balanceCard.parentNode === drawerContent) {
      balanceCard.insertAdjacentElement('afterend', card);
    } else {
      const chatSec = drawerContent.querySelector('.chat-list-section');
      if (chatSec) drawerContent.insertBefore(card, chatSec);
      else drawerContent.appendChild(card);
    }

    const bindSlotDom = (sk) => ({
      fileNameEl: card.querySelector(`#devFileName_${sk}`),
      fileSizeEl: card.querySelector(`#devFileSize_${sk}`),
      inAiBtn: card.querySelector(`#devInAi_${sk}`),
      uploadBtn: card.querySelector(`#devUpload_${sk}`),
      pushBtn: card.querySelector(`#devPush_${sk}`),
      downloadBtn: card.querySelector(`#devDownload_${sk}`),
      backupBtn: card.querySelector(`#devBackup_${sk}`),
      deleteBtn: card.querySelector(`#devDelete_${sk}`),
      pushDetail: card.querySelector(`#devPushDetail_${sk}`)
    });

    devToolsDom = {
      card,
      accBtn: card.querySelector('#devAccordionBtn'),
      accCollapse: card.querySelector('#devAccordionCollapse'),
      toolsBody: card.querySelector('#devToolsBody'),
      hdrBadge: card.querySelector('#devHdrBadge'),
      toggleBtn: card.querySelector('#devPatchModeToggle'),
      previewLaunchBtn: card.querySelector('#devPreviewLaunchBtn'),
      previewKeysBtn: card.querySelector('#devPreviewKeysBtn'),
      domMapHint: card.querySelector('#devDomMapHint'),
      slots: {
        html: bindSlotDom('html'),
        js: bindSlotDom('js')
      },
      ghTrigger: card.querySelector('#devGhAccordionBtn'),
      ghCollapse: card.querySelector('#devGhAccordionCollapse'),
      ghStatusPill: card.querySelector('#devGhStatusPill'),
      ghTokenInput: card.querySelector('#devGhTokenInput'),
      ghTokenEyeBtn: card.querySelector('#devGhTokenEyeBtn'),
      ghRepoInput: card.querySelector('#devGhRepoInput'),
      ghBranchInput: card.querySelector('#devGhBranchInput'),
      backupsList: card.querySelector('#devBackupsList')
    };

    devToolsDom.accBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (e.target && e.target.closest && e.target.closest('#devPatchModeToggle')) return;
      state.devTools.accordionOpen = !state.devTools.accordionOpen;
      renderDevToolsUI();
    });

    devToolsDom.accBtn.addEventListener('keydown', (e) => {
      if (state.micState !== 'idle' || e.target !== devToolsDom.accBtn) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        state.devTools.accordionOpen = !state.devTools.accordionOpen;
        renderDevToolsUI();
      }
    });

    devToolsDom.ghTrigger.addEventListener('click', () => {
      if (state.micState !== 'idle' || !state.devTools.patchMode) return;
      state.devTools.ghAccordionOpen = !state.devTools.ghAccordionOpen;
      renderDevToolsUI();
    });

    devToolsDom.toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      state.devTools.patchMode = !state.devTools.patchMode;
      persistSettings(true);
      renderDevToolsUI();
      const ctx = getActiveDevContextState();
      if (state.devTools.patchMode && !ctx.enabled) {
        showToast('Dev Patch Mode ON · upload & enable a file');
      } else {
        showToast(state.devTools.patchMode ? 'Dev Patch Mode ON' : 'Dev Patch Mode OFF');
      }
    });

    devToolsDom.previewLaunchBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || !state.devTools.patchMode) return;
      openDevPreview();
    });

    devToolsDom.previewKeysBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || !state.devTools.patchMode) return;
      state.devTools.previewSyncKeys = !state.devTools.previewSyncKeys;
      persistSettings(true);
      renderDevToolsUI();
      showToast(state.devTools.previewSyncKeys ? 'API keys will sync to Preview DB' : 'Preview DB runs without API keys');
    });

    ['html', 'js'].forEach((sk) => {
      const sDom = devToolsDom.slots[sk];

      sDom.inAiBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        state.devTools.files[sk].inAi = !state.devTools.files[sk].inAi;
        await persistDevFiles();
        renderDevToolsUI();
      });

      sDom.uploadBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        devUploadTargetSlot = sk;
        devFileInput.accept = sk === 'html'
          ? '.html,.htm,text/html'
          : '.js,text/javascript,application/javascript';
        devFileInput.value = '';
        devFileInput.click();
      });

      sDom.pushBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        requestPushSlotToGithub(sk);
      });

      sDom.downloadBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        downloadDevSlotFile(sk);
      });

      sDom.backupBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        const af = state.devTools.files[sk].file;
        if (!af || typeof af.content !== 'string') return;
        const bkp = {
          id: 'bkp-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          slot: sk,
          name: af.name,
          content: af.content,
          time: formatHHMMSS(new Date())
        };
        state.devTools.backups.unshift(bkp);
        await persistDevBackups();
        renderDevToolsUI();
        showToast(`Backup ${sk.toUpperCase()} saved (${bkp.time})`);
      });

      sDom.deleteBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle' || !state.devTools.patchMode) return;
        const af = state.devTools.files[sk].file;
        if (!af) return;
        const oldName = af.name;
        state.devTools.files[sk].file = null;
        resetPushJobState(sk);
        await persistDevFiles();
        renderDevToolsUI();
        showToast(`Deleted: ${oldName}`);
      });
    });

    devToolsDom.ghTokenEyeBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      devToolsDom.ghTokenInput.type = devToolsDom.ghTokenInput.type === 'password' ? 'text' : 'password';
    });

    const bindGhField = (inputEl, fieldKey, fallback = '') => {
      inputEl.addEventListener('input', () => {
        state.devTools.github[fieldKey] = inputEl.value.trim() || fallback;
        persistDevGithub(false);
        const cfg = parseGithubRepoConfig();
        if (devToolsDom.ghStatusPill) {
          devToolsDom.ghStatusPill.textContent = cfg.error ? 'Setup' : cfg.fullRepo;
          devToolsDom.ghStatusPill.classList.toggle('is-ready', !cfg.error);
        }
      });
      inputEl.addEventListener('change', () => {
        state.devTools.github[fieldKey] = inputEl.value.trim() || fallback;
        persistDevGithub(true);
        renderDevToolsUI();
      });
      inputEl.addEventListener('blur', () => {
        state.devTools.github[fieldKey] = inputEl.value.trim() || fallback;
        persistDevGithub(true);
        renderDevToolsUI();
      });
    };

    bindGhField(devToolsDom.ghTokenInput, 'token', '');
    bindGhField(devToolsDom.ghRepoInput, 'repo', '');
    bindGhField(devToolsDom.ghBranchInput, 'branch', 'main');
  }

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
        .filter((m) => !isBatchModelMeta(m))
        .map((m) => {
          // Re-derive baseline thinking levels so improved rules apply immediately to cached models
          const derived = deriveThinkingLevels({
            id: m.id,
            name: m.fullName || m.label,
            supported_parameters: m.supportsReasoning ? ['reasoning'] : ['temperature']
          });
          m.supportsReasoning = derived.supportsReasoning;
          m.thinkingLevels = derived.thinkingLevels;
          return applyModelCapsOverride(m);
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
      const cleanedOv = Object.assign({}, ttsFmtOvRec.value);
      let cleanedAny = false;
      Object.keys(cleanedOv).forEach((k) => {
        if (isFishTtsModel(k) && cleanedOv[k] !== 'mp3' && cleanedOv[k] !== 'wav') {
          delete cleanedOv[k];
          cleanedAny = true;
        }
      });
      state.ttsFormatOverrides = cleanedOv;
      if (cleanedAny) {
        idbPut('kv', { key: 'ttsFormatOverrides', value: cleanedOv });
      }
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
      if (typeof s.devPatchMode === 'boolean') state.devTools.patchMode = s.devPatchMode;
      if (typeof s.devPreviewSyncKeys === 'boolean') state.devTools.previewSyncKeys = s.devPreviewSyncKeys;

      if (s.ttsId && TTS_MODELS.some((t) => t.id === s.ttsId)) state.ttsId = s.ttsId;
      if (s.sttId && STT_MODELS.some((st) => st.id === s.sttId)) state.sttId = s.sttId;
      state.morphId = 'off';

      if (Array.isArray(s.voicePresets) && s.voicePresets.length > 0) {
        state.voicePresets = s.voicePresets
          .filter((vp) => vp && typeof vp === 'object')
          .map((vp, idx) => {
            const pTtsId = (vp.ttsId && TTS_MODELS.some((t) => t.id === vp.ttsId)) ? vp.ttsId : '';
            const clampId = pTtsId || state.ttsId;
            const fishF = extractFishPresetFields(vp);
            fishF.fishVoiceId = sanitizeFishVoiceId(fishF.fishVoiceId);
            return Object.assign({
              id: typeof vp.id === 'string' && vp.id ? vp.id : `vp-saved-${idx + 1}`,
              name: typeof vp.name === 'string' && vp.name.trim() ? vp.name.trim() : `Voice ${idx + 1}`,
              ttsId: pTtsId,
              voice: vp.voice || 'Puck',
              speed: clampTtsSpeed(vp.speed),
              pitch: clampTtsPitch(vp.pitch),
              temperature: vp.temperature !== undefined ? clampTtsTemperature(vp.temperature, clampId) : getTtsModelCaps(clampId).temperature.default,
              topP: vp.topP !== undefined ? clampTtsTopP(vp.topP, clampId) : getTtsModelCaps(clampId).topP.default,
              topK: vp.topK !== undefined ? clampTtsTopK(vp.topK, clampId) : getTtsModelCaps(clampId).topK.default
            }, fishF);
          });
        if (s.activeVoicePresetId && state.voicePresets.some((p) => p.id === s.activeVoicePresetId)) {
          state.activeVoicePresetId = s.activeVoicePresetId;
        } else if (state.voicePresets.length > 0) {
          state.activeVoicePresetId = state.voicePresets[0].id;
        }
      } else if (s.voicePresets && typeof s.voicePresets === 'object') {
        // Migrate legacy 4-slot dictionary presets into dynamic list format
        const legacyKeys = Object.keys(s.voicePresets);
        if (legacyKeys.length > 0) {
          const migrated = legacyKeys.map((k, idx) => {
            const vp = s.voicePresets[k] || {};
            const fishF = extractFishPresetFields(vp);
            fishF.fishVoiceId = sanitizeFishVoiceId(fishF.fishVoiceId);
            return Object.assign({
              id: `vp-legacy-${idx + 1}`,
              name: String(k || `Voice ${idx + 1}`),
              ttsId: '',
              voice: vp.voice || 'Puck',
              speed: clampTtsSpeed(vp.speed),
              pitch: clampTtsPitch(vp.pitch),
              temperature: vp.temperature !== undefined ? clampTtsTemperature(vp.temperature, state.ttsId) : TTS_SAMPLING_DEFAULTS.temperature,
              topP: vp.topP !== undefined ? clampTtsTopP(vp.topP, state.ttsId) : TTS_SAMPLING_DEFAULTS.topP,
              topK: vp.topK !== undefined ? clampTtsTopK(vp.topK, state.ttsId) : TTS_SAMPLING_DEFAULTS.topK
            }, fishF);
          });
          state.voicePresets = migrated;
          const matchLegacy = migrated.find((p) => p.name === s.activeVoicePreset);
          state.activeVoicePresetId = matchLegacy ? matchLegacy.id : migrated[0].id;
        }
      }

      const activeVp = getActiveVoicePresetObj();
      if (activeVp) {
        state.voiceDraft = Object.assign({
          name: activeVp.name,
          voice: activeVp.voice,
          speed: clampTtsSpeed(activeVp.speed),
          pitch: clampTtsPitch(activeVp.pitch),
          temperature: clampTtsTemperature(activeVp.temperature, state.ttsId),
          topP: clampTtsTopP(activeVp.topP, state.ttsId),
          topK: clampTtsTopK(activeVp.topK, state.ttsId)
        }, extractFishPresetFields(activeVp));
        state.voiceDraft.fishVoiceId = sanitizeFishVoiceId(state.voiceDraft.fishVoiceId);
        if (state.voiceDraft.fishSampleId) {
          await loadFishSampleById(state.voiceDraft.fishSampleId);
        }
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
          applySelectedModel(foundModel, false);
        } else {
          state.modelId = s.modelId;
          state.modelLabel = s.modelLabel || s.modelId;
          applySelectedModel(getCurrentModelObj(), false);
        }
      } else {
        applySelectedModel(state.chatModels[0], false);
      }

      if (s.activeChatId) state.activeChatId = s.activeChatId;
    } else {
      applySelectedModel(state.chatModels[0], false);
    }

    // 3. Load chats (or seed INITIAL_CHATS on very first launch)
    const savedChats = await idbGetAll('chats');
    if (savedChats && savedChats.length > 0) {
      state.chats = savedChats;
      sortChatsPinnedFirst();
      if (!state.chats.some((c) => c.id === state.activeChatId)) {
        state.activeChatId = state.chats[0].id;
      }
    } else {
      state.chats = JSON.parse(JSON.stringify(INITIAL_CHATS));
      state.activeChatId = 'chat-1';
      persistAllChats();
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

    // 5. Load Developer Tools two-slot files, backups & GitHub settings strictly from IndexedDB
    const devFilesRec = await idbGet('kv', 'devFiles');
    if (devFilesRec && devFilesRec.value && typeof devFilesRec.value === 'object') {
      ['html', 'js'].forEach((sk) => {
        const savedSlot = devFilesRec.value[sk];
        if (savedSlot && typeof savedSlot === 'object') {
          state.devTools.files[sk].inAi = typeof savedSlot.inAi === 'boolean' ? savedSlot.inAi : true;
          if (savedSlot.file && typeof savedSlot.file.content === 'string') {
            state.devTools.files[sk].file = {
              name: String(savedSlot.file.name || state.devTools.files[sk].targetPath),
              content: savedSlot.file.content,
              updatedAt: Number(savedSlot.file.updatedAt) || Date.now()
            };
          } else {
            state.devTools.files[sk].file = null;
          }
        }
      });
    } else {
      // Seamless migration from single-slot devActiveFile
      const legacyFileRec = await idbGet('kv', 'devActiveFile');
      if (legacyFileRec && legacyFileRec.value && typeof legacyFileRec.value.content === 'string') {
        const legacyName = String(legacyFileRec.value.name || 'app.js');
        const targetSlot = inferDevSlotFromName(legacyName);
        state.devTools.files[targetSlot].file = {
          name: legacyName,
          content: legacyFileRec.value.content,
          updatedAt: Number(legacyFileRec.value.updatedAt) || Date.now()
        };
        state.devTools.files[targetSlot].inAi = true;
        await persistDevFiles();
      }
    }

    const devBackupsRec = await idbGet('kv', 'devBackups');
    if (devBackupsRec && Array.isArray(devBackupsRec.value)) {
      state.devTools.backups = devBackupsRec.value
        .filter((b) => b && typeof b.content === 'string')
        .map((b, idx) => {
          const bName = String(b.name || 'app.js');
          const bSlot = (b.slot === 'html' || b.slot === 'js') ? b.slot : inferDevSlotFromName(bName);
          return {
            id: String(b.id || `bkp-restored-${idx}`),
            slot: bSlot,
            name: bName,
            content: b.content,
            time: String(b.time || '00:00:00')
          };
        });
    } else {
      state.devTools.backups = [];
    }

    const devGhRec = await idbGet('kv', 'devGithub');
    if (devGhRec && devGhRec.value && typeof devGhRec.value === 'object') {
      state.devTools.github = {
        token: String(devGhRec.value.token || '').trim(),
        repo: String(devGhRec.value.repo || '').trim(),
        branch: String(devGhRec.value.branch || 'main').trim() || 'main'
      };
    }

    lastFetchedOrKey = state.apiKeys.openrouter || '';
  }

  async function initApp() {
    await hydrateFromIndexedDB();

    syncHeaderUI();
    syncBalanceButtonUI();
    syncAudioPanelUI();
    syncPersonaUI();
    syncDrawerSettingsUI();
    renderDevToolsUI();
    syncSendButton();
    updateComposerLayout();
    syncViewport();
    syncFloatingPanelsPosition();
    renderFeed();
    renderChatList();

    ensureValidVoiceForCurrentTts();
    syncAudioPanelUI();

    // Fetch live Gemini text models, TTS voices & account balance on startup
    fetchGeminiModelsFromOpenRouter(false);
    fetchOpenRouterBalance(false);
    fetchOpenRouterTtsModels();
    if ((state.apiKeys.elevenlabs || '').trim()) {
      fetchElevenLabsByokVoices();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        abortMicOnBackground();
      } else if (document.visibilityState === 'visible') {
        if (state.micState === 'idle' && !state.micStarting && (activeMicStreams.size > 0 || state.mediaStream)) {
          releaseMicStreamAndRestoreAudio(true);
        }
        const age = Date.now() - (state.creditsInfo.updatedAt || 0);
        if (age > 15000 && (state.apiKeys.openrouter || '').trim()) {
          fetchOpenRouterBalance(false);
        }
      }
    });

    window.addEventListener('pagehide', () => {
      abortMicOnBackground();
    });
  }

  initApp();
})();
