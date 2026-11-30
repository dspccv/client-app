{"response":"Доработки для Fish Audio TTS и общие исправления Pitch / Speed
внесены в app.js:\n\n1. Очистка тегов (cleanTextForTts): для моделей
isFishTtsModel(ttsId) выделена отдельная ветка, полностью удаляющая все речевые
теги TTS_ALL_TAGS_RE (включая [pause] и закрывающие [/tag]) независимо от
чекбокса персоны. Остальные TTS-движки не затронуты.\n2. Плоский чанкер по
предложениям (chunkTextForFishAudio / chunkTextForTts): для Fish Audio добавлена
ранняя отдельная ветка с автодобавлением точки в конце абзацев без финальной
пунктуации, аккуратным разбиением на предложения (без разрыва 1.25, 3.8, ...,
т.д., т.е., т.п., нумерованных списков), жадной упаковкой (170 / 220 символов,
склейка хвоста < 50 при сумме <= 260), вставкой [pause] строго внутри чанков на
месте бывших абзацев и финальной зачисткой от \\n, двойных пробелов и
граничных/дублирующихся [pause].\n3. Качество звука при pitch !== 1.00 и speed
!== 1.00:\n - В fetchTtsChunkCanonicalWav всегда передаётся needPitchWav =
false, в кэш RAM/IndexedDB пишется оригинальный MP3/WAV без перекодирования.\n -
ensureCanonicalPatchableWav не перезаписывает originalWav/mimeType, а хранит
декодированный WAV в runtime-полях decodedWav + decodedMeta; при pitch === 1.00
buildPatchedPlaybackSource всегда отдаёт исходный originalWav.\n - В
decodeAudioBufferDisposable частота OfflineAudioContext поднята до 44100 Гц, а в
ensureCanonicalPatchableWav encodeAudioBufferToMonoWav вызывается с
maxTargetRate = 48000 (даунсемплинг 16000 Гц остался только в
resampleAudioBufferToMono16kWav).\n - В unlockAudioSyncInUserGesture,
applyLiveSpeedToPlayingAudio, repatchPlayingChunkWithCurrentPitch и
playCanonicalChunkOnSingleAudio синхронно выставляются defaultPlaybackRate и
playbackRate до load()/play(), в onloadedmetadata, onplaying и
play().then(...).\n\n\nПолный код app.js (развернуть /
скопировать)\n\njavascript\n(function () {\n 'use strict';\n\n /*
=========================================================================\n
CONSTANTS & CATALOGS (STEP 4.9: FILE UPLOADS + RECORD-TO-SEND + AI IMAGES &
LINKS)\n
========================================================================= */\n
const DB_NAME = 'OpenRouterPWA_DB';\n const DB_VERSION = 2;\n const
OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';\n\n const
ALL_THINKING_LEVELS = [\n { id: 'none', label: 'None' },\n { id: 'minimal',
label: 'Minimal' },\n { id: 'low', label: 'Low' },\n { id: 'medium', label:
'Medium' },\n { id: 'high', label: 'High' }\n ];\n\n // Fallback Gemini list
used only before first successful GET /api/v1/models\n const
FALLBACK_GEMINI_MODELS = [\n {\n id: 'google/gemini-2.5-pro',\n label: '2.5
Pro',\n fullName: 'Google: Gemini 2.5 Pro',\n supportsFlex: true,\n
supportsReasoning: true,\n thinkingLevels: ['low', 'medium', 'high'],\n isFree:
false,\n pricing: { prompt: 0, completion: 0 }\n },\n {\n id:
'google/gemini-2.5-flash',\n label: '2.5 Flash',\n fullName: 'Google: Gemini 2.5
Flash',\n supportsFlex: true,\n supportsReasoning: true,\n thinkingLevels:
['none', 'low', 'medium', 'high'],\n isFree: false,\n pricing: { prompt: 0,
completion: 0 }\n },\n {\n id: 'google/gemini-2.5-flash-lite',\n label: '2.5
Flash-Lite',\n fullName: 'Google: Gemini 2.5 Flash-Lite',\n supportsFlex:
true,\n supportsReasoning: true,\n thinkingLevels: ['none', 'low', 'medium',
'high'],\n isFree: false,\n pricing: { prompt: 0, completion: 0 }\n }\n ];\n\n
const TTS_MODELS = [\n { id: 'google/gemini-3.8-flash-lite-tts', name:
'Gemini 3.8 Flash Lite TTS', usdPer1MChars: 9 },\n { id:
'google/gemini-3.8-flash-tts', name: 'Gemini 3.8 Flash TTS', usdPer1MChars: 13
},\n { id: 'x-ai/grok-voice-tts-1.0', name: 'Grok Voice TTS 1.0',
usdPer1MChars: 15 },\n { id: 'fish-audio/drama-3', name: 'Fish Audio Drama 3',
usdPer1MUtf8Bytes: 10 },\n { id: 'fish-audio/s2.1-pro', name: 'Fish Audio S2.1
Pro', usdPer1MUtf8Bytes: 15 },\n { id: 'fish-audio/s2.1-pro-free:free', name:
'Fish Audio S2.1 Pro (:free)', usdPer1MUtf8Bytes: 0, isFree: true },\n { id:
'elevenlabs/eleven-v4-turbo', name: 'Eleven v4 Turbo', usdPer1MChars: 40 },\n {
id: 'elevenlabs-byok', name: 'ElevenLabs BYOK', usdPer1MChars: 0 }\n ];\n\n
function isFishTtsModel(ttsId) {\n return String(ttsId ||
'').toLowerCase().startsWith('fish-audio/');\n }\n\n function
sanitizeFishVoiceId(raw) {\n let s = String(raw || '')\n
.replace(/[\\u200B-\\u200D\\uFEFF\\u00A0]/g, '')\n .trim();\n if (!s) return
'';\n // Support pasting full fish.audio URLs like https://fish.audio/m/<id>/ or
/model/<id>\n const urlMatch =
s.match(/fish\\.audio\\/(?:[a-z]{2}(?:-[a-z]{2})?\\/)?(?:m|model|models|voice|voices)\\/([a-zA-Z0-9_-]{8,})/i);\n
if (urlMatch && urlMatch[1]) {\n return urlMatch[1].trim();\n }\n return
s.replace(/\\s+/g, '');\n }\n\n const utf8TextEncoder = typeof TextEncoder !==
'undefined' ? new TextEncoder() : null;\n\n function getUtf8ByteLength(str) {\n
const s = String(str || '');\n if (utf8TextEncoder) return
utf8TextEncoder.encode(s).length;\n try {\n return
unescape(encodeURIComponent(s)).length;\n } catch (_) {\n return s.length;\n }\n
}\n\n function computeSimpleHash(str) {\n const s = String(str || '');\n let h
= 2166136261;\n for (let i = 0; i < s.length; i++) {\n h ^= s.charCodeAt(i);\n h
= Math.imul(h, 16777619);\n }\n return `${(h
>>> 0).toString(36)}_${s.length}`;\n }\n\n function
arrayBufferToBase64(arrayBuf) {\n const bytes = new Uint8Array(arrayBuf);\n
const chunkSize = 0x8000;\n const parts = [];\n for (let i = 0; i <
bytes.length; i += chunkSize) {\n parts.push(String.fromCharCode.apply(null,
bytes.subarray(i, i + chunkSize)));\n }\n return btoa(parts.join(''));\n }\n\n
function base64ToUint8Array(b64) {\n const bin = atob(String(b64 || ''));\n
const len = bin.length;\n const bytes = new Uint8Array(len);\n for (let i = 0; i
< len; i++) {\n bytes[i] = bin.charCodeAt(i);\n }\n return bytes;\n }\n\n
function extractFishPresetFields(src) {\n const o = src && typeof src ===
'object' ? src : {};\n return {\n fishVoiceId: typeof o.fishVoiceId === 'string'
? o.fishVoiceId : '',\n fishSampleId: typeof o.fishSampleId === 'string' ?
o.fishSampleId : '',\n fishSampleName: typeof o.fishSampleName === 'string' ?
o.fishSampleName : '',\n fishSampleFormat: o.fishSampleFormat === 'wav' ? 'wav'
: (o.fishSampleFormat === 'mp3' ? 'mp3' : ''),\n fishSampleSize:
Number.isFinite(Number(o.fishSampleSize)) ? Math.max(0,
Number(o.fishSampleSize)) : 0,\n fishSampleHash: typeof o.fishSampleHash ===
'string' ? o.fishSampleHash : '',\n fishSampleTranscript: typeof
o.fishSampleTranscript === 'string' ? o.fishSampleTranscript : ''\n };\n }\n\n
const TTS_SAMPLING_DEFAULTS = {\n temperature: 1.00,\n topP: 0.95,\n topK: 40\n
};\n\n function getTtsModelCaps(ttsId) {\n const id = String(ttsId ||
'').toLowerCase();\n if (id.startsWith('google/gemini-')) {\n return {\n
supportsVoiceId: false,\n temperature: { supported: true, min: 0.00, max: 2.00,
step: 0.05, default: 1.00, decimals: 2 },\n topP: { supported: true, min: 0.01,
max: 1.00, step: 0.01, default: 0.95, decimals: 2 },\n topK: { supported: true,
min: 1, max: 100, step: 1, default: 40, decimals: 0 }\n };\n }\n if
(id.startsWith('fish-audio/')) {\n return {\n supportsVoiceId: true,\n
temperature: { supported: true, min: 0.00, max: 1.00, step: 0.05, default: 0.50,
decimals: 2 },\n topP: { supported: true, min: 0.10, max: 1.00, step: 0.01,
default: 0.60, decimals: 2 },\n topK: { supported: false, min: 1, max: 100,
step: 1, default: 40, decimals: 0 }\n };\n }\n return {\n supportsVoiceId:
false,\n temperature: { supported: false, min: 0.00, max: 2.00, step: 0.05,
default: 1.00, decimals: 2 },\n topP: { supported: false, min: 0.01, max: 1.00,
step: 0.01, default: 0.95, decimals: 2 },\n topK: { supported: false, min: 1,
max: 100, step: 1, default: 40, decimals: 0 }\n };\n }\n\n function
ttsModelSupportsVoiceId(ttsId) {\n return
Boolean(getTtsModelCaps(ttsId).supportsVoiceId);\n }\n\n function
ttsModelSupportsSamplingParam(ttsId, key) {\n const caps =
getTtsModelCaps(ttsId);\n return Boolean(caps && caps[key] &&
caps[key].supported);\n }\n\n function ttsModelSupportsSamplingParams(ttsId) {\n
const caps = getTtsModelCaps(ttsId);\n return Boolean(caps.temperature.supported
|| caps.topP.supported || caps.topK.supported);\n }\n\n function
clampTtsSpeed(v) {\n const n = Number(v);\n if (!Number.isFinite(n))
return 1.15;\n return Math.round(Math.max(0.70, Math.min(1.60, n)) * 100)
/ 100;\n }\n\n function clampTtsPitch(v) {\n const n = Number(v);\n if
(!Number.isFinite(n)) return 1.00;\n return Math.round(Math.max(0.75,
Math.min(1.25, n)) * 100) / 100;\n }\n\n function clampTtsSamplingValue(key, v,
ttsId = null) {\n const caps = getTtsModelCaps(ttsId || (typeof state !==
'undefined' ? state.ttsId : 'google/gemini-3.8-flash-lite-tts'));\n const spec =
caps[key] || { min: 0, max: 1, default: TTS_SAMPLING_DEFAULTS[key], decimals: 2
};\n const n = Number(v);\n if (!Number.isFinite(n)) return spec.default;\n
const clamped = Math.max(spec.min, Math.min(spec.max, n));\n if (spec.decimals
=== 0) return Math.round(clamped);\n const factor = Math.pow(10,
spec.decimals);\n return Math.round(clamped * factor) / factor;\n }\n\n function
clampTtsTemperature(v, ttsId = null) {\n return
clampTtsSamplingValue('temperature', v, ttsId);\n }\n\n function clampTtsTopP(v,
ttsId = null) {\n return clampTtsSamplingValue('topP', v, ttsId);\n }\n\n
function clampTtsTopK(v, ttsId = null) {\n return clampTtsSamplingValue('topK',
v, ttsId);\n }\n\n function getActiveTtsSamplingParams(ttsId) {\n const caps =
getTtsModelCaps(ttsId);\n const d = state.voiceDraft || {};\n const out = {};\n
let hasAny = false;\n if (caps.temperature.supported) {\n out.temperature =
clampTtsTemperature(d.temperature, ttsId);\n hasAny = true;\n }\n if
(caps.topP.supported) {\n out.topP = clampTtsTopP(d.topP, ttsId);\n hasAny =
true;\n }\n if (caps.topK.supported) {\n out.topK = clampTtsTopK(d.topK,
ttsId);\n hasAny = true;\n }\n return hasAny ? out : null;\n }\n\n function
formatTtsSamplingKey(params) {\n if (!params) return '';\n const parts = [];\n
if (typeof params.temperature === 'number')
parts.push(`t=${params.temperature.toFixed(2)}`);\n if (typeof params.topP ===
'number') parts.push(`p=${params.topP.toFixed(2)}`);\n if (typeof params.topK
=== 'number') parts.push(`k=${Math.round(params.topK)}`);\n return
parts.join(',');\n }\n\n const STT_MODELS = [\n { id: 'openai/whisper-large-v3',
name: 'Whisper Large v3', usdPerMin: 0.0015 },\n { id: 'x-ai/grok-stt-2.0',
name: 'Grok STT 2.0', usdPerMin: 0.00168 },\n { id:
'google/gemini-3.5-transcribe', name: 'Gemini 3.5 Transcribe', usdPerMin: 0.005
}\n ];\n\n // Morph is fixed to Off at this stage\n const MORPH_MODES = [\n {
id: 'off', name: 'Off' }\n ];\n\n const GEMINI_VOICES = [\n 'Puck', 'Zephyr',
'Aoede', 'Charon',\n 'Fenrir', 'Kore', 'Leda', 'Orus',\n 'Perseus',
'Callirrhoe', 'Autonoe', 'Enceladus',\n 'Iapetus', 'Umbriel', 'Algieba',
'Despina',\n 'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia',\n 'Achernar',
'Alnilam', 'Schedar', 'Gacrux',\n 'Pulcherrima', 'Achird', 'Zubenelgenubi',
'Vindemiatrix',\n 'Sadachbia', 'Sadaltager', 'Sulafat'\n ];\n\n const
GROK_FALLBACK_VOICES = ['Ara', 'Rex', 'Sal', 'Eve', 'Leo'];\n\n const
ELEVENLABS_OPENROUTER_FALLBACK_VOICES = [\n 'Rachel', 'Aria', 'Roger', 'Sarah',
'Charlie',\n 'George', 'Callum', 'Liam', 'Charlotte', 'Alice'\n ];\n\n const
ELEVENLABS_BYOK_FALLBACK_VOICES = [\n { id: '21m00Tcm4TlvDq8ikWAM', name:
'Rachel' },\n { id: '9BWtsMINqrJLrRacOk9x', name: 'Aria' },\n { id:
'CwhRBWXzGAHq8TQ4Fs17', name: 'Roger' },\n { id: 'EXAVITQu4vr4xnSDxMaL', name:
'Sarah' },\n { id: 'IKne3meq5aSn9XLyUdCD', name: 'Charlie' },\n { id:
'JBFqnCBsd6RMkjVDRZzb', name: 'George' },\n { id: 'N2lVS1w4EtoT3dr4eOWO', name:
'Callum' },\n { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam' }\n ];\n\n const
INITIAL_CHATS = [\n {\n id: 'chat-1',\n title: 'Фиксы Thinking, Tier-2 и
карточки',\n date: 'Сегодня · 16:12',\n pinned: false,\n order: 0,\n messages:
[\n {\n id: 'm1',\n role: 'user',\n timestamp: '16:08 • 25/11/26',\n collapsed:
false,\n text: 'Поправь три момента: при раскрытии Thinking кнопка Flex не
должна пропадать, а заголовок Thinking должен быть на том же тёмном фоне
#15161a. Второй ряд кнопок над вводом в отжатом виде сделай цвета поля ввода, в
нажатом — цвета кнопки Save. И плашку моего сообщения подними до #1e1f24.'\n
},\n {\n id: 'm2',\n role: 'assistant',\n model: '4 Argon',\n timestamp: '16:09
• 25/11/26',\n collapsed: false,\n html: '<p>Все три правки применены строго по
спецификации без лишних обводок и рамок:</p><ul><li><strong>Меню моделей и
Thinking:</strong> ограничение высоты <code>.gemini-model-menu</code> привязано
к <code>calc(100dvh - env(safe-area-inset-top) - 96px)</code>, а заголовок
<code>Thinking level</code> и его опции объединены в единую тёмную капсулу
<code>#15161a</code> — строка <code>Flex : On / Off</code> остаётся полностью
видимой под ним при раскрытом списке.</li><li><strong>Кнопки Tier-2 и
Save:</strong> отжатые пиллы используют <code>#2e3038</code> (в тон полю ввода),
а нажатые — ровно цвета кнопки <code>Save</code> (<code>#cfd2da</code> /
<code>#121316</code>).</li><li><strong>Карточка пользователя:</strong> фон
<code>.msg-user-card</code> переведён на <code>#1e1f24</code> с плавным
градиентом сворачивания в тот же оттенок.</li></ul>',\n plainText: 'Меню моделей
расширено до calc(100dvh - env(safe-area-inset-top) - 96px), Thinking level и
уровни объединены в единый блок #15161a с видимым Flex снизу; отжатые кнопки
Tier-2 используют #2e3038, нажатые — цвета Save (#cfd2da / #121316); карточка
пользователя переведена на #1e1f24.'\n },\n {\n id: 'm3',\n role: 'user',\n
timestamp: '16:10 • 25/11/26',\n collapsed: false,\n text: 'Проверь сворачивание
длинных сообщений, кнопку «•••» справа внизу для метаданных и блокировку всего
интерфейса при записи с микрофона.'\n },\n {\n id: 'm4',\n role: 'assistant',\n
model: '4 Hydrogen',\n timestamp: '16:11 • 25/11/26',\n collapsed: false,\n
html: '<p>Нажмите стрелку справа под любым сообщением для сворачивания до 3
строк или <code>•••</code>, чтобы увидеть время и модель генерации без
загромождения ленты. При прокрутке вверх по центру над доком появляется кнопка
быстрого возврата вниз.</p><p>Тап по <code>#btn-mic</code> закрывает открытые
панели, блокирует весь интерфейс кроме кнопки остановки, а после остановки
включает фазу <code>mic-transcribing</code> на 1.6 сек со спиннером до вставки
текста.</p>',\n plainText: 'Сворачивание до 3 строк и поповер ••• работают под
каждым сообщением; кнопка возврата вниз появляется при скролле вверх; микрофон
полностью блокирует интерфейс на время записи и транскрибации.'\n }\n ]\n },\n
{\n id: 'chat-2',\n title: 'Разбор уровней H4 EUR/JPY',\n date: 'Вчера
· 22:14',\n pinned: false,\n order: 1,\n messages: [\n {\n id: 'c2-m1',\n role:
'user',\n timestamp: '22:13 • 24/11/26',\n collapsed: false,\n text: 'Где
ближайший пул ликвидности по EUR/JPY на H4 и стоит ли ждать слом на M15?'\n },\n
{\n id: 'c2-m2',\n role: 'assistant',\n model: '4 Argon',\n timestamp: '22:14
• 24/11/26',\n collapsed: false,\n html: '<p>Сверху основной пул стопов лежит за
<code>164.85</code>, ближайшая зона спроса на H4 — <code>162.40–162.75</code>.
До чёткого слома структуры на M15 контртрендовый вход даёт лишний риск.</p>',\n
plainText: 'Сверху пул стопов лежит за 164.85, зона спроса H4 — 162.40–162.75.
Лучше ждать слом структуры на M15.'\n }\n ]\n },\n {\n id: 'chat-3',\n title:
'Сброс audioSession в iOS Safari',\n date: '24/11/26 · 18:05',\n pinned:
false,\n order: 2,\n messages: [\n {\n id: 'c3-m1',\n role: 'user',\n timestamp:
'18:04 • 24/11/26',\n collapsed: false,\n text: 'Как гарантированно вернуть
вывод с разговорного динамика после MediaRecorder?'\n },\n {\n id: 'c3-m2',\n
role: 'assistant',\n model: '3.8 Flash',\n timestamp: '18:05 • 24/11/26',\n
collapsed: false,\n html: '<p>Сразу после остановки записи закрываем треки через
<code>stream.getTracks().forEach(t =&gt; t.stop())</code> и перед стартом
озвучки выставляем <code>navigator.audioSession.type =
\"playback\"</code>.</p>',\n plainText: 'Закрываем все треки микрофона и перед
запуском TTS выставляем navigator.audioSession.type = \"playback\".'\n }\n ]\n
},\n {\n id: 'chat-4',\n title: 'Сравнение Gemini 3.8 TTS и Grok',\n date:
'23/11/26 · 15:40',\n pinned: false,\n order: 3,\n messages: [\n {\n id:
'c4-m1',\n role: 'user',\n timestamp: '15:39 • 23/11/26',\n collapsed: false,\n
text: 'Какая модель стабильнее держит русский темп на 1.20x без артефактов?'\n
},\n {\n id: 'c4-m2',\n role: 'assistant',\n model: '4 Hydrogen',\n timestamp:
'15:40 • 23/11/26',\n collapsed: false,\n html: '<p>На длинных ответах
<code>gemini-3.8-flash-lite-tts</code> держит ровный уровень без клиентского
DSP. Первый абзац до 600 знаков откусываем на быстрый старт.</p>',\n plainText:
'На длинных ответах gemini-3.8-flash-lite-tts держит ровный уровень без
клиентского DSP.'\n }\n ]\n },\n {\n id: 'chat-5',\n title: '12V PWM охлаждение
и Bluetti',\n date: '22/11/26 · 11:20',\n pinned: false,\n order: 4,\n messages:
[\n {\n id: 'c5-m1',\n role: 'user',\n timestamp: '11:19 • 22/11/26',\n
collapsed: false,\n text: 'Сколько тянут два Arctic P9 PST на 60% оборотов через
ручной ШИМ?'\n },\n {\n id: 'c5-m2',\n role: 'assistant',\n model: '3.5
Flash-Lite',\n timestamp: '11:20 • 22/11/26',\n collapsed: false,\n html:
'<p>Около <code>0.8–1.1 Вт</code> суммарно с потерями на контроллере — за ночь
разряд минимальный.</p>',\n plainText: 'Около 0.8–1.1 Вт суммарно с потерями на
контроллере.'\n }\n ]\n },\n {\n id: 'chat-6',\n title: 'Курица и брокколи в
Instant Pot',\n date: '21/11/26 · 19:30',\n pinned: false,\n order: 5,\n
messages: [\n {\n id: 'c6-m1',\n role: 'user',\n timestamp: '19:29
• 21/11/26',\n collapsed: false,\n text: 'Если закинуть замороженную брокколи
сразу с голенями на 10 минут, развалится?'\n },\n {\n id: 'c6-m2',\n role:
'assistant',\n model: '2.5 Flash-Lite',\n timestamp: '19:30 • 21/11/26',\n
collapsed: false,\n html: '<p>Да, превратится в пюре. Голени держи 10 минут на
<code>High Pressure</code>, затем быстрый сброс пара и брокколи на 2–3 минуты на
остаточном тепле.</p>',\n plainText: 'Да, превратится в пюре. Голени 10 минут на
High Pressure, брокколи на 2–3 минуты под крышку после сброса пара.'\n }\n ]\n
},\n {\n id: 'chat-7',\n title: 'Замена тормозного бустера Prius',\n date:
'20/11/26 · 16:12',\n pinned: false,\n order: 6,\n messages: [\n {\n id:
'c7-m1',\n role: 'user',\n timestamp: '16:11 • 20/11/26',\n collapsed: false,\n
text: 'Номер оригинального узла 47050-47180 точно идёт на рестайлинг 2015?'\n
},\n {\n id: 'c7-m2',\n role: 'assistant',\n model: '4 Argon',\n timestamp:
'16:12 • 20/11/26',\n collapsed: false,\n html: '<p>Да, <code>47050-47180</code>
покрывает 2012–2015 Prius Gen 3. После установки обязательна линейная калибровка
клапанов через Techstream.</p>',\n plainText: 'Да, 47050-47180
покрывает 2012–2015 Prius Gen 3. После замены нужна калибровка через
Techstream.'\n }\n ]\n },\n {\n id: 'chat-8',\n title: 'Сценарий WAV патча
sampleRate',\n date: '19/11/26 · 23:45',\n pinned: false,\n order: 7,\n
messages: [\n {\n id: 'c8-m1',\n role: 'user',\n timestamp: '23:44
• 19/11/26',\n collapsed: false,\n text: 'Какие байты в заголовке RIFF WAV нужно
переписать при сдвиге питча?'\n },\n {\n id: 'c8-m2',\n role: 'assistant',\n
model: '4 Argon',\n timestamp: '23:45 • 19/11/26',\n collapsed: false,\n html:
'<p>Перезаписываем <code>sampleRate</code> по смещению <code>24</code> и
<code>byteRate</code> по смещению <code>28</code> (little-endian uint32), затем
компенсируем <code>playbackRate = speed / pitch</code>.</p>',\n plainText:
'Перезаписываем sampleRate на смещении 24 и byteRate на смещении 28 (uint32 LE),
затем playbackRate = speed / pitch.'\n }\n ]\n },\n {\n id: 'chat-9',\n title:
'Фонетика и редукция в английском',\n date: '18/11/26 · 13:08',\n pinned:
false,\n order: 8,\n messages: [\n {\n id: 'c9-m1',\n role: 'user',\n timestamp:
'13:07 • 18/11/26',\n collapsed: false,\n text: 'Как естественно звучит \"going
to have to\" в беглой американской речи?'\n },\n {\n id: 'c9-m2',\n role:
'assistant',\n model: '4 Hydrogen',\n timestamp: '13:08 • 18/11/26',\n
collapsed: false,\n html: '<p>В разговорном потоке связка схлопывается до
<code>gonna hafta</code> с безударной швой на конце и мягким переходом без
паузы.</p>',\n plainText: 'В беглой речи связка редуцируется до gonna hafta с
безударной швой без паузы.'\n }\n ]\n },\n {\n id: 'chat-10',\n title: 'Морфинг
голоса LPC для STT',\n date: '17/11/26 · 10:50',\n pinned: false,\n order: 9,\n
messages: [\n {\n id: 'c10-m1',\n role: 'user',\n timestamp: '10:49
• 17/11/26',\n collapsed: false,\n text: 'Какой коэффициент МакАдамса не
просаживает точность Whisper?'\n },\n {\n id: 'c10-m2',\n role: 'assistant',\n
model: '3.8 Flash',\n timestamp: '10:50 • 17/11/26',\n collapsed: false,\n html:
'<p>Рабочий коридор — <code>0.82–0.88</code> или <code>1.12–1.16</code> с
рандомизацией на каждую запись: форманты разъезжаются нелинейно, а разборчивость
речи сохраняется.</p>',\n plainText: 'Рабочий коридор — 0.82–0.88 или 1.12–1.16
с рандомизацией на каждую запись.'\n }\n ]\n },\n {\n id: 'chat-11',\n title:
'Сравнение USD/CHF и CAD/JPY на D1',\n date: '16/11/26 · 20:15',\n pinned:
false,\n order: 10,\n messages: [\n {\n id: 'c11-m1',\n role: 'user',\n
timestamp: '20:14 • 16/11/26',\n collapsed: false,\n text: 'Есть ли рассинхрон
по корреляции между USD/CHF и DXY на дневке?'\n },\n {\n id: 'c11-m2',\n role:
'assistant',\n model: '4 Argon',\n timestamp: '20:15 • 16/11/26',\n collapsed:
false,\n html: '<p>На D1 франк отрабатывает защитный спрос чуть быстрее индекса
доллара — перед входом сверь реакцию на дневной зоне предложения.</p>',\n
plainText: 'На D1 франк отрабатывает защитный спрос быстрее индекса доллара.'\n
}\n ]\n },\n {\n id: 'chat-12',\n title: 'Схема IndexedDB для локальных
чатов',\n date: '15/11/26 · 09:42',\n pinned: false,\n order: 11,\n messages:
[\n {\n id: 'c12-m1',\n role: 'user',\n timestamp: '09:41 • 15/11/26',\n
collapsed: false,\n text: 'Какие object stores заложить на старте, чтобы не
переписывать миграции?'\n },\n {\n id: 'c12-m2',\n role: 'assistant',\n model:
'4 Argon',\n timestamp: '09:42 • 15/11/26',\n collapsed: false,\n html: '<p>Три
стора: <code>chats</code> (мета + updatedAt), <code>messages</code> (индекс по
<code>chatId</code>) и <code>settings</code> (ключи, пресеты голоса, персоны,
дневные траты).</p>',\n plainText: 'Три стора: chats, messages с индексом по
chatId и settings.'\n }\n ]\n },\n {\n id: 'chat-13',\n title: 'Модульный
органайзер в багажник',\n date: '14/11/26 · 17:28',\n pinned: false,\n
order: 12,\n messages: [\n {\n id: 'c13-m1',\n role: 'user',\n timestamp: '17:27
• 14/11/26',\n collapsed: false,\n text: 'Какую толщину берёзовой фанеры брать
под складную спальную полку?'\n },\n {\n id: 'c13-m2',\n role: 'assistant',\n
model: '3.5 Flash-Lite',\n timestamp: '17:28 • 14/11/26',\n collapsed: false,\n
html: '<p>Оптимальный баланс веса и жёсткости — <code>12 мм</code> с продольным
ребром жёсткости; <code>15 мм</code> выдержит без ребра, но заметно тяжелее при
сборке.</p>',\n plainText: 'Оптимально 12 мм с продольным ребром жёсткости
либо 15 мм без ребра.'\n }\n ]\n },\n {\n id: 'chat-14',\n title: 'Полифенолы в
оливковом масле',\n date: '12/11/26 · 12:04',\n pinned: false,\n order: 13,\n
messages: [\n {\n id: 'c14-m1',\n role: 'user',\n timestamp: '12:03
• 12/11/26',\n collapsed: false,\n text: 'Почему горечь в горле считается
маркером высокого олеокантала?'\n },\n {\n id: 'c14-m2',\n role: 'assistant',\n
model: '4 Hydrogen',\n timestamp: '12:04 • 12/11/26',\n collapsed: false,\n
html: '<p>Олеокантал напрямую активирует рецепторы <code>TRPA1</code> в задней
части глотки — именно они дают характерное першение свежего раннего
отжима.</p>',\n plainText: 'Олеокантал напрямую активирует рецепторы TRPA1 в
глотке, давая характерное першение свежего масла.'\n }\n ]\n }\n ];\n\n /*
=========================================================================\n
INDEXEDDB STORAGE LAYER\n
========================================================================= */\n
let dbPromise = null;\n\n function openDB() {\n if (dbPromise) return
dbPromise;\n dbPromise = new Promise((resolve, reject) => {\n if
(!window.indexedDB) {\n reject(new Error('IndexedDB unavailable'));\n return;\n
}\n const req = indexedDB.open(DB_NAME, DB_VERSION);\n req.onupgradeneeded = (e)
=> {\n const db = e.target.result;\n if (!db.objectStoreNames.contains('kv'))
{\n db.createObjectStore('kv', { keyPath: 'key' });\n }\n if
(!db.objectStoreNames.contains('chats')) {\n db.createObjectStore('chats', {
keyPath: 'id' });\n }\n if (!db.objectStoreNames.contains('ttsCache')) {\n
db.createObjectStore('ttsCache', { keyPath: 'key' });\n }\n };\n req.onsuccess =
() => resolve(req.result);\n req.onerror = () => reject(req.error || new
Error('IndexedDB open error'));\n });\n return dbPromise;\n }\n\n async function
idbGet(storeName, key) {\n try {\n const db = await openDB();\n return await new
Promise((resolve, reject) => {\n const tx = db.transaction(storeName,
'readonly');\n const req = tx.objectStore(storeName).get(key);\n req.onsuccess =
() => resolve(req.result);\n req.onerror = () => reject(req.error);\n });\n }
catch (_) {\n return undefined;\n }\n }\n\n async function idbGetAll(storeName)
{\n try {\n const db = await openDB();\n return await new Promise((resolve,
reject) => {\n const tx = db.transaction(storeName, 'readonly');\n const req =
tx.objectStore(storeName).getAll();\n req.onsuccess = () => resolve(req.result
|| []);\n req.onerror = () => reject(req.error);\n });\n } catch (_) {\n return
[];\n }\n }\n\n async function idbPut(storeName, value) {\n try {\n const db =
await openDB();\n return await new Promise((resolve, reject) => {\n const tx =
db.transaction(storeName, 'readwrite');\n
tx.objectStore(storeName).put(value);\n tx.oncomplete = () => resolve(true);\n
tx.onerror = () => reject(tx.error);\n });\n } catch (_) {\n return false;\n }\n
}\n\n async function idbDeleteMany(storeName, keys) {\n if (!keys || keys.length
=== 0) return true;\n try {\n const db = await openDB();\n return await new
Promise((resolve, reject) => {\n const tx = db.transaction(storeName,
'readwrite');\n const store = tx.objectStore(storeName);\n keys.forEach((k) =>
store.delete(k));\n tx.oncomplete = () => resolve(true);\n tx.onerror = () =>
reject(tx.error);\n });\n } catch (_) {\n return false;\n }\n }\n\n /*
=========================================================================\n
APPLICATION STATE\n
========================================================================= */\n
const state = {\n chats: JSON.parse(JSON.stringify(INITIAL_CHATS)),\n nextOrder:
-1,\n activeChatId: 'chat-1',\n selectedChatIds: new Set(),\n renamingChatId:
null,\n contextMenuChatId: null,\n provider: 'openrouter',\n\n apiKeys: {\n
openrouter: '',\n customUrl: '',\n elevenlabs: ''\n },\n\n chatModels:
JSON.parse(JSON.stringify(FALLBACK_GEMINI_MODELS)),\n modelCapsOverrides: {},\n
endpointProbedAt: {},\n modelsLoading: false,\n modelsLoadedFromApi: false,\n
modelsError: '',\n\n modelId: FALLBACK_GEMINI_MODELS[0].id,\n modelLabel:
FALLBACK_GEMINI_MODELS[0].label,\n modelSupportsFlex:
FALLBACK_GEMINI_MODELS[0].supportsFlex,\n flexEnabled: false,\n\n thinking:
'high',\n modelThinkingExpanded: false,\n\n ttsId:
'google/gemini-3.8-flash-lite-tts',\n sttId: 'openai/whisper-large-v3',\n
morphId: 'off',\n\n autoTts: false,\n activeBottomPanel: null,\n\n
activeVoicePresetId: 'vp-default-1',\n voicePresets: [\n Object.assign({ id:
'vp-default-1', name: 'Voice 1', ttsId: 'google/gemini-3.8-flash-lite-tts',
voice: 'Puck', speed: 1.15, pitch: 1.00, temperature: 1.00, topP: 0.95, topK: 40
}, extractFishPresetFields()),\n Object.assign({ id: 'vp-default-2', name:
'Voice 2', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Zephyr',
speed: 1.25, pitch: 0.96, temperature: 1.00, topP: 0.95, topK: 40 },
extractFishPresetFields()),\n Object.assign({ id: 'vp-default-3', name:
'Voice 3', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Charon',
speed: 1.00, pitch: 0.92, temperature: 1.00, topP: 0.95, topK: 40 },
extractFishPresetFields()),\n Object.assign({ id: 'vp-default-4', name:
'Voice 4', ttsId: 'google/gemini-3.8-flash-lite-tts', voice: 'Fenrir',
speed: 1.10, pitch: 0.88, temperature: 1.00, topP: 0.95, topK: 40 },
extractFishPresetFields())\n ],\n voiceDraft: Object.assign({ name: 'Voice 1',
voice: 'Puck', speed: 1.15, pitch: 1.00, temperature: 1.00, topP: 0.95, topK: 40
}, extractFishPresetFields()),\n fishSamplesById: {},\n fishSampleLoading:
false,\n fishSampleSttBusy: false,\n\n activePersonaIndex: 0,\n personas: [\n {
name: '', instructions: '', ttsTags: false },\n { name: '', instructions: '',
ttsTags: false },\n { name: '', instructions: '', ttsTags: false },\n { name:
'', instructions: '', ttsTags: false }\n ],\n personaDraft: { name: '',
instructions: '', ttsTags: false },\n\n usageLog: [],\n rateLimitInfo: null,\n
modelRateLimits: {},\n\n creditsInfo: {\n totalCredits: null,\n totalUsage:
null,\n remaining: null,\n updatedAt: 0\n },\n keyInfo: {\n limit: null,\n
limitRemaining: null,\n usageDaily: null,\n usageTotal: null,\n isFreeTier:
null,\n updatedAt: 0\n },\n balanceLoading: false,\n balanceError: '',\n
balanceAccordionOpen: false,\n statsTickTimer: null,\n\n ttsVoicesByModel: {},\n
ttsFormatsByModel: {},\n ttsFormatOverrides: {},\n elevenByokVoices:
ELEVENLABS_BYOK_FALLBACK_VOICES.slice(),\n\n openPopover: null,\n openInfoMsgId:
null,\n editingMsgId: null,\n editingMsgDraft: '',\n ttsPlayingMsgId: null,\n
ttsPaused: false,\n ttsActiveModelId: null,\n ttsActiveVoiceApiId: null,\n
ttsActiveSamplingKey: '',\n ttsPausedTime: 0,\n ttsPausedDuration: 0,\n
ttsPitchChangedWhilePaused: false,\n ttsSessionId: 0,\n ttsAbortController:
null,\n ttsResolveCurrentPlay: null,\n ttsCurrentChunk: null,\n
ttsAppliedPitch: 1.0,\n ttsActiveBlobUrl: null,\n ttsPitchRepatchTimer: null,\n
ttsChunkWeights: [],\n ttsChunkActualSec: [],\n ttsChunkLoaded: [],\n
ttsCanonicalChunks: [],\n ttsActiveChunkIndex: -1,\n ttsLastChunkFrac: 0,\n
ttsRepatching: false,\n ttsSeekInterrupt: null,\n ttsPendingSeek: null,\n
ttsOnResumePrefetch: null,\n ttsScrubDragging: false,\n ttsScrubDragPct: 0,\n\n
generatingMsgId: null,\n generatingChatId: null,\n abortController: null,\n
streamRafId: null,\n\n isExpanded: false,\n pendingAttachments: [],\n\n
micState: 'idle',\n micStarting: false,\n micCancelPending: false,\n
autoSendAfterTranscribe: false,\n audioSessionRestoreTimer: null,\n
recSeconds: 0,\n recStartedAt: 0,\n recInterval: null,\n mediaStream: null,\n
mediaRecorder: null,\n recordedChunks: [],\n recordedMimeType: '',\n\n devTools:
{\n patchMode: false,\n accordionOpen: false,\n ghAccordionOpen: false,\n files:
{\n html: { slot: 'html', targetPath: 'index.html', inAi: true, file: null },\n
js: { slot: 'js', targetPath: 'app.js', inAi: true, file: null }\n },\n backups:
[],\n github: {\n token: '',\n repo: '',\n branch: 'main'\n },\n pushJobs: {\n
html: { phase: 'idle', label: '', detail: '', commitSha: '', startedAt: 0,
pollTimer: null, tickTimer: null },\n js: { phase: 'idle', label: '', detail:
'', commitSha: '', startedAt: 0, pollTimer: null, tickTimer: null }\n },\n
backupPushJob: { id: null, slot: null },\n previewSyncKeys: true,\n preview: {\n
open: false,\n errorsOpen: false,\n token: '',\n jsBlobUrl: null,\n errors:
[],\n liveHtmlCache: null,\n liveJsCache: null\n }\n }\n };\n\n /*
=========================================================================\n
STATE PERSISTENCE HELPERS (INDEXEDDB)\n
========================================================================= */\n
let persistSettingsTimer = null;\n\n function buildSettingsSnapshot() {\n return
{\n provider: state.provider,\n apiKeys: {\n openrouter:
state.apiKeys.openrouter || '',\n customUrl: state.apiKeys.customUrl || '',\n
elevenlabs: state.apiKeys.elevenlabs || ''\n },\n activeChatId:
state.activeChatId,\n nextOrder: state.nextOrder,\n modelId: state.modelId,\n
modelLabel: state.modelLabel,\n flexEnabled: Boolean(state.flexEnabled),\n
thinking: state.thinking,\n ttsId: state.ttsId,\n sttId: state.sttId,\n morphId:
'off',\n autoTts: Boolean(state.autoTts),\n activeVoicePresetId:
state.activeVoicePresetId,\n voicePresets: state.voicePresets,\n
activePersonaIndex: state.activePersonaIndex,\n personas: state.personas,\n
devPatchMode: Boolean(state.devTools && state.devTools.patchMode),\n
devPreviewSyncKeys: Boolean(state.devTools && state.devTools.previewSyncKeys)\n
};\n }\n\n function persistSettings(immediate = false) {\n const saveNow = () =>
{\n idbPut('kv', { key: 'settings', value: buildSettingsSnapshot() });\n };\n if
(immediate) {\n clearTimeout(persistSettingsTimer);\n persistSettingsTimer =
null;\n saveNow();\n return;\n }\n clearTimeout(persistSettingsTimer);\n
persistSettingsTimer = setTimeout(() => {\n persistSettingsTimer = null;\n
saveNow();\n }, 180);\n }\n\n function sanitizeChatForDB(chat) {\n return {\n
id: chat.id,\n title: chat.title,\n date: chat.date,\n pinned:
Boolean(chat.pinned),\n order: typeof chat.order === 'number' ? chat.order
: 0,\n messages: (chat.messages || []).map((m) => ({\n id: m.id,\n role:
m.role,\n model: m.model || undefined,\n timestamp: m.timestamp,\n collapsed:
Boolean(m.collapsed),\n isError: m.isError ? true : undefined,\n text: m.text
!== undefined ? m.text : undefined,\n html: m.html !== undefined ? m.html :
undefined,\n plainText: m.plainText !== undefined ? m.plainText : undefined,\n
attachments: Array.isArray(m.attachments) && m.attachments.length > 0 ?
m.attachments : undefined,\n images: Array.isArray(m.images) && m.images.length
> 0 ? m.images : undefined,\n citations: Array.isArray(m.citations) &&
m.citations.length > 0 ? m.citations : undefined,\n usage: m.usage ||
undefined,\n devPatch: m.devPatch || undefined\n }))\n };\n }\n\n function
persistChat(chat) {\n if (!chat || !chat.id) return;\n idbPut('chats',
sanitizeChatForDB(chat));\n }\n\n function persistAllChats() {\n
state.chats.forEach((c) => persistChat(c));\n }\n function pruneUsageLog24h()
{\n const cutoff = Date.now() - 24 * 60 * 60 * 1000;\n state.usageLog =
(state.usageLog || []).filter((e) => e && typeof e.ts === 'number' && e.ts >=
cutoff);\n }\n\n function recordUsageEntry(entry) {\n if (!entry) return;\n
pruneUsageLog24h();\n state.usageLog.push(Object.assign({ ts: Date.now() },
entry));\n idbPut('kv', { key: 'usageLog', value: state.usageLog });\n }\n\n
function normalizeResetTimestampMs(rawReset) {\n if (rawReset === null ||
rawReset === undefined || rawReset === '') return null;\n const n =
Number(rawReset);\n if (!Number.isFinite(n) || n <= 0) return null;\n //
OpenRouter may send epoch seconds (< 1e12) or epoch milliseconds (>= 1e12)\n
return n < 1e12 ? Math.round(n * 1000) : Math.round(n);\n }\n\n function
captureRateLimitHeaders(headers, modelId = null) {\n if (!headers ||
!headers.get) return;\n const limit = headers.get('x-ratelimit-limit');\n const
remaining = headers.get('x-ratelimit-remaining');\n const reset =
headers.get('x-ratelimit-reset');\n if (limit !== null || remaining !== null ||
reset !== null) {\n const info = {\n limit: limit !== null && limit !== '' &&
Number.isFinite(Number(limit)) ? Number(limit) : null,\n remaining: remaining
!== null && remaining !== '' && Number.isFinite(Number(remaining)) ?
Number(remaining) : null,\n resetMs: normalizeResetTimestampMs(reset),\n
updatedAt: Date.now()\n };\n state.rateLimitInfo = info;\n idbPut('kv', { key:
'rateLimitInfo', value: state.rateLimitInfo });\n\n if (modelId) {\n
state.modelRateLimits[modelId] = info;\n idbPut('kv', { key: 'modelRateLimits',
value: state.modelRateLimits });\n }\n }\n }\n\n /*
=========================================================================\n
OPENROUTER REAL-TIME BALANCE (/credits & /key) & 24H STATS ENGINE\n
========================================================================= */\n
let balanceFollowupTimer = null;\n\n function formatUsd3(val) {\n const num =
Number(val);\n if (!Number.isFinite(num)) return '0.000';\n return Math.max(0,
num).toFixed(3);\n }\n\n function formatCompactInt(n) {\n const num =
Math.round(Number(n) || 0);\n return
num.toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g, ' ');\n }\n\n function
getAccountDisplayBalance() {\n if (typeof state.creditsInfo.remaining ===
'number' && Number.isFinite(state.creditsInfo.remaining)) {\n return
state.creditsInfo.remaining;\n }\n if (typeof state.keyInfo.limitRemaining ===
'number' && Number.isFinite(state.keyInfo.limitRemaining)) {\n return
state.keyInfo.limitRemaining;\n }\n return null;\n }\n\n function
syncBalanceButtonUI() {\n if (!balanceBtnVal) return;\n const bal =
getAccountDisplayBalance();\n const text = bal !== null ? `$${formatUsd3(bal)}`
: '$0.000';\n balanceBtnVal.textContent = text;\n balanceBtnVal.dataset.label =
text;\n }\n\n function isBalanceAccordionVisible() {\n return
Boolean(state.balanceAccordionOpen && drawer &&
drawer.classList.contains('open'));\n }\n\n function stopStatsTickTimer() {\n if
(state.statsTickTimer) {\n clearInterval(state.statsTickTimer);\n
state.statsTickTimer = null;\n }\n }\n\n function startStatsTickTimer() {\n
stopStatsTickTimer();\n if (!state.balanceAccordionOpen) return;\n
state.statsTickTimer = setInterval(() => {\n if (isBalanceAccordionVisible())
{\n renderStatsPanelContent();\n } else {\n stopStatsTickTimer();\n }\n
}, 30000);\n }\n\n function getDailyFreeQuotaLimit() {\n if (\n
state.rateLimitInfo &&\n typeof state.rateLimitInfo.limit === 'number' &&\n
state.rateLimitInfo.limit > 0 &&\n (Date.now() - (state.rateLimitInfo.updatedAt
|| 0)) < 24 * 60 * 60 * 1000\n ) {\n return state.rateLimitInfo.limit;\n }\n if
(typeof state.creditsInfo.totalCredits === 'number' &&
state.creditsInfo.totalCredits >= 10) {\n return 1000;\n }\n if
(state.keyInfo.isFreeTier === false) {\n return 1000;\n }\n return 50;\n }\n\n
function getNextUtcMidnightMs() {\n const now = new Date();\n return
Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()
+ 1, 0, 0, 0, 0);\n }\n\n function getResetCountdownHHMM(customResetMs = null)
{\n const now = Date.now();\n let targetMs = null;\n\n if (typeof customResetMs
=== 'number' && customResetMs > now + 1000) {\n targetMs = customResetMs;\n }
else if (\n state.rateLimitInfo &&\n typeof state.rateLimitInfo.resetMs ===
'number' &&\n state.rateLimitInfo.resetMs > now + 1000\n ) {\n targetMs =
state.rateLimitInfo.resetMs;\n } else {\n targetMs = getNextUtcMidnightMs();\n
}\n\n const diffMs = Math.max(0, targetMs - now);\n const totalMinutes =
Math.ceil(diffMs / 60000);\n const hours = Math.floor(totalMinutes / 60);\n
const mins = totalMinutes % 60;\n return `${String(hours).padStart(2,
'0')}:${String(mins).padStart(2, '0')}`;\n }\n\n async function
fetchOpenRouterBalance(showFeedback = false) {\n const key =
(state.apiKeys.openrouter || '').trim();\n if (!key) {\n state.creditsInfo = {
totalCredits: null, totalUsage: null, remaining: null, updatedAt: 0 };\n
state.keyInfo = { limit: null, limitRemaining: null, usageDaily: null,
usageTotal: null, isFreeTier: null, updatedAt: 0 };\n state.balanceError = '';\n
syncBalanceButtonUI();\n if (state.balanceAccordionOpen)
renderStatsPanelContent();\n return;\n }\n\n if (state.balanceLoading) return;\n
state.balanceLoading = true;\n state.balanceError = '';\n\n if
(state.balanceAccordionOpen) {\n renderStatsPanelContent();\n }\n\n const
headers = {\n Accept: 'application/json',\n Authorization: `Bearer ${key}`\n
};\n\n try {\n const [creditsRes, keyRes] = await Promise.allSettled([\n
fetch(`${OPENROUTER_API_BASE}/credits`, { method: 'GET', headers }),\n
fetch(`${OPENROUTER_API_BASE}/key`, { method: 'GET', headers })\n ]);\n\n let
gotAnyData = false;\n\n if (creditsRes.status === 'fulfilled' &&
creditsRes.value && creditsRes.value.ok) {\n const json = await
creditsRes.value.json();\n const d = (json && json.data) || {};\n const
totalCredits = Number(d.total_credits);\n const totalUsage =
Number(d.total_usage);\n if (Number.isFinite(totalCredits) &&
Number.isFinite(totalUsage)) {\n state.creditsInfo = {\n totalCredits,\n
totalUsage,\n remaining: Math.max(0, totalCredits - totalUsage),\n updatedAt:
Date.now()\n };\n idbPut('kv', { key: 'creditsInfo', value: state.creditsInfo
});\n gotAnyData = true;\n }\n }\n\n if (keyRes.status === 'fulfilled' &&
keyRes.value && keyRes.value.ok) {\n const json = await keyRes.value.json();\n
const d = (json && json.data) || {};\n const limit = d.limit !== null && d.limit
!== undefined && Number.isFinite(Number(d.limit)) ? Number(d.limit) : null;\n
const limitRemaining = d.limit_remaining !== null && d.limit_remaining !==
undefined && Number.isFinite(Number(d.limit_remaining))\n ? Math.max(0,
Number(d.limit_remaining))\n : null;\n const usageDaily = d.usage_daily !== null
&& d.usage_daily !== undefined && Number.isFinite(Number(d.usage_daily))\n ?
Math.max(0, Number(d.usage_daily))\n : null;\n const usageTotal = d.usage !==
null && d.usage !== undefined && Number.isFinite(Number(d.usage))\n ?
Math.max(0, Number(d.usage))\n : null;\n\n state.keyInfo = {\n limit,\n
limitRemaining,\n usageDaily,\n usageTotal,\n isFreeTier: typeof d.is_free_tier
=== 'boolean' ? d.is_free_tier : null,\n updatedAt: Date.now()\n };\n
idbPut('kv', { key: 'keyInfo', value: state.keyInfo });\n gotAnyData = true;\n
}\n\n if (!gotAnyData) {\n const creditsStatus = creditsRes.status ===
'fulfilled' && creditsRes.value ? creditsRes.value.status : 0;\n const keyStatus
= keyRes.status === 'fulfilled' && keyRes.value ? keyRes.value.status : 0;\n
const status = creditsStatus || keyStatus;\n state.balanceError = status === 401
? 'Неверный API ключ' : `Ошибка баланса${status ? ` (${status})` : ''}`;\n if
(showFeedback) showToast(state.balanceError);\n } else if (showFeedback) {\n
const bal = getAccountDisplayBalance();\n showToast(bal !== null ? `Баланс:
$${formatUsd3(bal)}` : 'Баланс обновлён');\n }\n } catch (err) {\n
state.balanceError = 'Ошибка сети при загрузке баланса';\n if (showFeedback)
showToast(state.balanceError);\n } finally {\n state.balanceLoading = false;\n
syncBalanceButtonUI();\n if (state.balanceAccordionOpen) {\n
renderStatsPanelContent();\n }\n }\n }\n\n function
scheduleBalanceRefreshAfterRequest() {\n if (state.provider !== 'openrouter' ||
!(state.apiKeys.openrouter || '').trim()) return;\n
fetchOpenRouterBalance(false);\n clearTimeout(balanceFollowupTimer);\n
balanceFollowupTimer = setTimeout(() => {\n balanceFollowupTimer = null;\n
fetchOpenRouterBalance(false);\n }, 1800);\n }\n\n\n /*
=========================================================================\n
OPENROUTER GEMINI MODELS DISCOVERY & CAPABILITIES\n
========================================================================= */\n
const EXCLUDED_MODEL_SUBSTRINGS = [\n '-tts',\n 'tts-',\n '-transcribe',\n
'-image',\n 'image-preview',\n 'imagen',\n 'embedding',\n 'live-',\n '-live',\n
'-audio',\n 'lyria',\n 'veo',\n ':batch',\n '-batch',\n '/batch'\n ];\n\n
function isBatchModelMeta(raw) {\n if (!raw) return false;\n const id =
String(raw.id || '').toLowerCase();\n const name = String(raw.name ||
raw.fullName || raw.label || '').toLowerCase();\n if (id.includes(':batch') ||
id.includes('-batch') || id.includes('/batch')) return true;\n if
(/\\bbatch\\b/.test(name)) return true;\n return false;\n }\n\n function
isTextGeminiModel(raw) {\n if (!raw || typeof raw.id !== 'string') return
false;\n if (isBatchModelMeta(raw)) return false;\n const id =
raw.id.toLowerCase();\n if (!id.startsWith('google/gemini-')) return false;\n if
(EXCLUDED_MODEL_SUBSTRINGS.some((sub) => id.includes(sub))) return false;\n\n
const arch = raw.architecture || {};\n if (Array.isArray(arch.output_modalities)
&& arch.output_modalities.length > 0) {\n if
(!arch.output_modalities.includes('text')) return false;\n }\n return true;\n
}\n\n function formatGeminiShortLabel(raw) {\n const id = raw.id || '';\n const
isFree = id.endsWith(':free');\n const cleanId =
id.replace(/^google\\/gemini-/i, '').replace(/:free$/i, '');\n\n // Prefer clean
name from OpenRouter title if concise, otherwise build from slug\n let base =
'';\n if (raw.name && typeof raw.name === 'string') {\n base = raw.name\n
.replace(/^Google:\\s*/i, '')\n .replace(/^Gemini\\s+/i, '')\n
.replace(/\\s*\\(free\\)\\s*$/i, '')\n .trim();\n }\n if (!base) {\n base =
cleanId\n .split('-')\n .map((part) => (/^\\d/.test(part) ? part :
part.charAt(0).toUpperCase() + part.slice(1)))\n .join(' ');\n }\n return isFree
? `${base} (:free)` : base;\n }\n\n function parseGeminiVersionScore(id) {\n
const m = id.toLowerCase().match(/google\\/gemini-(\\d+(?:\\.\\d+)?)/);\n return
m ? parseFloat(m[1]) : 0;\n }\n\n const VALID_EFFORT_ORDER = ['none', 'minimal',
'low', 'medium', 'high'];\n\n function normalizeEffortList(arr) {\n if
(!Array.isArray(arr)) return [];\n const set = new Set(arr.map((x) => String(x
|| '').toLowerCase().trim()));\n return VALID_EFFORT_ORDER.filter((lvl) =>
set.has(lvl));\n }\n\n function extractExplicitEffortsFromMeta(raw) {\n if (!raw
|| typeof raw !== 'object') return [];\n const candidates = [\n
raw.supported_reasoning_efforts,\n raw.reasoning_efforts,\n raw.reasoning &&
raw.reasoning.supported_efforts,\n raw.reasoning && raw.reasoning.efforts,\n
raw.architecture && raw.architecture.supported_reasoning_efforts,\n
raw.architecture && raw.architecture.reasoning_efforts\n ];\n for (let i = 0; i
< candidates.length; i++) {\n const normalized =
normalizeEffortList(candidates[i]);\n if (normalized.length > 0) return
normalized;\n }\n return [];\n }\n\n function deriveThinkingLevels(raw) {\n
const id = (raw.id || '').toLowerCase();\n const params =
Array.isArray(raw.supported_parameters)\n ? raw.supported_parameters.map((p) =>
String(p).toLowerCase())\n : [];\n\n const hasReasoningParam =\n
params.includes('reasoning') ||\n params.includes('include_reasoning') ||\n
params.includes('reasoning_effort');\n\n const isKnownThinkingId =\n
id.includes('thinking') ||\n /gemini-(2\\.5|3|4)/.test(id);\n\n // If API
explicitly gave supported_parameters, trust it strictly\n const
supportsReasoning = params.length > 0 ? hasReasoningParam :
isKnownThinkingId;\n\n if (!supportsReasoning) {\n return { supportsReasoning:
false, thinkingLevels: ['none'] };\n }\n\n // Trust explicit effort enum from
API metadata if present\n const explicit =
extractExplicitEffortsFromMeta(raw);\n if (explicit.length > 0) {\n return {
supportsReasoning: true, thinkingLevels: explicit };\n }\n\n const ver =
parseGeminiVersionScore(id);\n const isFlashOrLite = id.includes('flash') ||
id.includes('lite');\n const isProOrUltra = (id.includes('pro') ||
id.includes('ultra')) && !isFlashOrLite;\n\n // Gemini 2.5 Pro, 3.x Pro, and
dedicated *-thinking models require low..high\n if (id.includes('thinking') ||
(/gemini-2\\.5-pro/.test(id) && !isFlashOrLite) || (ver >= 3 && ver < 4 &&
isProOrUltra)) {\n return { supportsReasoning: true, thinkingLevels: ['low',
'medium', 'high'] };\n }\n\n // Gemini 4.x flagship / non-flash models (e.g. 4
Argon, 4 Hydrogen): reasoning is mandatory (no 'none'), minimal..high allowed\n
if (ver >= 4 && !isFlashOrLite) {\n return { supportsReasoning: true,
thinkingLevels: ['minimal', 'low', 'medium', 'high'] };\n }\n\n // Gemini 3.x
/ 4.x Flash & Flash-Lite: toggleable including minimal\n if (ver >= 3 &&
isFlashOrLite) {\n return { supportsReasoning: true, thinkingLevels: ['none',
'minimal', 'low', 'medium', 'high'] };\n }\n\n // Gemini 2.5 Flash / Flash-Lite:
toggleable without minimal\n if (ver >= 2.5 && isFlashOrLite) {\n return {
supportsReasoning: true, thinkingLevels: ['none', 'low', 'medium', 'high'] };\n
}\n\n return { supportsReasoning: true, thinkingLevels: ['low', 'medium',
'high'] };\n }\n\n function applyModelCapsOverride(modelObj) {\n if (!modelObj
|| !modelObj.id) return modelObj;\n const ov = state.modelCapsOverrides &&
state.modelCapsOverrides[modelObj.id];\n if (!ov || typeof ov !== 'object')
return modelObj;\n if (typeof ov.supportsReasoning === 'boolean') {\n
modelObj.supportsReasoning = ov.supportsReasoning;\n }\n if
(Array.isArray(ov.thinkingLevels) && ov.thinkingLevels.length > 0) {\n const
cleaned = normalizeEffortList(ov.thinkingLevels);\n if (cleaned.length > 0) {\n
modelObj.thinkingLevels = cleaned;\n }\n }\n if (typeof ov.supportsFlex ===
'boolean') {\n modelObj.supportsFlex = ov.supportsFlex;\n }\n if (typeof
ov.supportsPromptCaching === 'boolean') {\n modelObj.supportsPromptCaching =
ov.supportsPromptCaching;\n }\n return modelObj;\n }\n\n function
saveModelCapsOverride(modelId, patch) {\n if (!modelId || !patch) return;\n
const prev = state.modelCapsOverrides[modelId] || {};\n
state.modelCapsOverrides[modelId] = Object.assign({}, prev, patch, { updatedAt:
Date.now() });\n idbPut('kv', { key: 'modelCapsOverrides', value:
state.modelCapsOverrides });\n\n const m = state.chatModels.find((item) =>
item.id === modelId);\n if (m) {\n applyModelCapsOverride(m);\n if
(state.modelId === modelId) {\n coerceThinkingForModel(m);\n
state.modelSupportsFlex = Boolean(m.supportsFlex);\n syncHeaderUI();\n
persistSettings();\n }\n }\n if (state.openPopover === 'model') {\n
renderModelDropdownContent();\n }\n }\n\n async function
fetchModelEndpointsCapabilities(modelId) {\n if (!modelId || state.provider !==
'openrouter') return;\n const cleanId = String(modelId).split(':')[0];\n const
parts = cleanId.split('/');\n if (parts.length !== 2) return;\n\n const
lastProbed = state.endpointProbedAt[modelId] || 0;\n if (Date.now() - lastProbed
< 6 * 60 * 60 * 1000) return;\n state.endpointProbedAt[modelId] =
Date.now();\n\n try {\n const headers = { Accept: 'application/json' };\n const
key = (state.apiKeys.openrouter || '').trim();\n if (key) headers.Authorization
= `Bearer ${key}`;\n\n const url =
`${OPENROUTER_API_BASE}/models/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/endpoints`;\n
const resp = await fetch(url, { method: 'GET', headers });\n if (!resp.ok)
return;\n const json = await resp.json();\n const data = (json && json.data) ||
{};\n const endpoints = Array.isArray(data.endpoints) ? data.endpoints : [];\n
if (endpoints.length === 0) return;\n\n const paramSet = new Set();\n let
explicitEfforts = [];\n let mandatoryReasoning = false;\n\n
endpoints.forEach((ep) => {\n if (!ep || typeof ep !== 'object') return;\n if
(Array.isArray(ep.supported_parameters)) {\n ep.supported_parameters.forEach((p)
=> paramSet.add(String(p).toLowerCase()));\n }\n const epEfforts =
extractExplicitEffortsFromMeta(ep);\n if (epEfforts.length > 0 &&
explicitEfforts.length === 0) {\n explicitEfforts = epEfforts;\n }\n if
(ep.reasoning_required === true || ep.mandatory_reasoning === true) {\n
mandatoryReasoning = true;\n }\n });\n\n const hasReasoning =\n
paramSet.has('reasoning') ||\n paramSet.has('include_reasoning') ||\n
paramSet.has('reasoning_effort');\n\n const patch = {};\n if (paramSet.size > 0
&& !hasReasoning) {\n patch.supportsReasoning = false;\n patch.thinkingLevels =
['none'];\n } else if (explicitEfforts.length > 0) {\n patch.supportsReasoning =
true;\n patch.thinkingLevels = explicitEfforts;\n } else if (mandatoryReasoning)
{\n const cur = state.chatModels.find((m) => m.id === modelId);\n const
curLevels = (cur && cur.thinkingLevels) || ['minimal', 'low', 'medium',
'high'];\n const withoutNone = curLevels.filter((l) => l !== 'none');\n if
(withoutNone.length > 0) {\n patch.supportsReasoning = true;\n
patch.thinkingLevels = withoutNone;\n }\n }\n\n if (Object.keys(patch).length
> 0) {\n saveModelCapsOverride(modelId, patch);\n }\n } catch (_) {}\n }\n\n
function deriveFlexSupport(raw) {\n const id = (raw.id || '').toLowerCase();\n
if (id.endsWith(':free')) return false;\n const ver =
parseGeminiVersionScore(id);\n // Paid Gemini 2.5+ / 3.x / 4.x can attempt Flex
(Step 2 shows explicit chat error if model rejects it)\n return ver >= 2.5;\n
}\n\n function normalizeOpenRouterGeminiModels(rawList) {\n const seen = new
Set();\n const mapped = [];\n\n (rawList || []).forEach((raw) => {\n if
(!isTextGeminiModel(raw)) return;\n if (seen.has(raw.id)) return;\n
seen.add(raw.id);\n\n const id = raw.id;\n const isFree =
id.endsWith(':free');\n const { supportsReasoning, thinkingLevels } =
deriveThinkingLevels(raw);\n const supportsFlex = deriveFlexSupport(raw);\n
const promptPrice = parseFloat(raw.pricing && raw.pricing.prompt) || 0;\n const
completionPrice = parseFloat(raw.pricing && raw.pricing.completion) || 0;\n
const cacheReadPrice = parseFloat(raw.pricing &&
raw.pricing.input_cache_read);\n const cacheWritePrice = parseFloat(raw.pricing
&& raw.pricing.input_cache_write);\n\n mapped.push(applyModelCapsOverride({\n
id,\n label: formatGeminiShortLabel(raw),\n fullName: raw.name || id,\n
supportsFlex,\n supportsReasoning,\n supportsPromptCaching: true,\n
thinkingLevels,\n isFree,\n contextLength: raw.context_length || 0,\n pricing:
{\n prompt: promptPrice,\n completion: completionPrice,\n cacheRead:
Number.isFinite(cacheReadPrice) ? cacheReadPrice : null,\n cacheWrite:
Number.isFinite(cacheWritePrice) ? cacheWritePrice : null\n }\n }));\n });\n\n
// Sort: newest version first, paid before :free, Pro/Flagship -> Flash ->
Lite\n mapped.sort((a, b) => {\n const va = parseGeminiVersionScore(a.id);\n
const vb = parseGeminiVersionScore(b.id);\n if (vb !== va) return vb - va;\n\n
if (a.isFree !== b.isFree) return a.isFree ? 1 : -1;\n\n const tierRank = (m) =>
{\n const l = m.id.toLowerCase();\n if (l.includes('pro') || l.includes('ultra')
|| l.includes('argon')) return 0;\n if (l.includes('flash-lite') ||
l.includes('lite')) return 2;\n if (l.includes('flash')) return 1;\n return 3;\n
};\n const ra = tierRank(a);\n const rb = tierRank(b);\n if (ra !== rb) return
ra - rb;\n\n return a.label.localeCompare(b.label);\n });\n\n return mapped;\n
}\n\n function getCurrentModelObj() {\n return (\n state.chatModels.find((m) =>
m.id === state.modelId) ||\n state.chatModels[0] ||\n
FALLBACK_GEMINI_MODELS[0]\n );\n }\n\n function
getAvailableThinkingLevels(modelObj) {\n const m = modelObj ||
getCurrentModelObj();\n const allowedIds = Array.isArray(m && m.thinkingLevels)
&& m.thinkingLevels.length > 0\n ? m.thinkingLevels\n : ['none'];\n return
ALL_THINKING_LEVELS.filter((t) => allowedIds.includes(t.id));\n }\n\n function
coerceThinkingForModel(modelObj) {\n const available =
getAvailableThinkingLevels(modelObj);\n const ids = available.map((t) =>
t.id);\n if (ids.includes(state.thinking)) return;\n\n if (state.thinking !==
'none') {\n if (ids.includes('high')) state.thinking = 'high';\n else if
(ids.includes('medium')) state.thinking = 'medium';\n else state.thinking =
ids[ids.length - 1];\n } else {\n state.thinking = ids[0];\n }\n }\n\n function
applySelectedModel(modelObj, shouldPersist = true) {\n const target = modelObj
|| getCurrentModelObj();\n if (!target) return;\n
applyModelCapsOverride(target);\n state.modelId = target.id;\n state.modelLabel
= target.label;\n state.modelSupportsFlex = Boolean(target.supportsFlex);\n
coerceThinkingForModel(target);\n syncHeaderUI();\n if (shouldPersist)
persistSettings();\n fetchModelEndpointsCapabilities(target.id);\n }\n\n async
function fetchGeminiModelsFromOpenRouter(showFeedback = false) {\n if
(state.modelsLoading) return;\n state.modelsLoading = true;\n state.modelsError
= '';\n\n if (state.openPopover === 'model') {\n renderModelDropdownContent();\n
}\n\n try {\n const headers = { Accept: 'application/json' };\n const key =
(state.apiKeys.openrouter || '').trim();\n if (key) {\n headers.Authorization =
`Bearer ${key}`;\n }\n\n const resp = await
fetch(`${OPENROUTER_API_BASE}/models`, {\n method: 'GET',\n headers\n });\n\n if
(!resp.ok) {\n throw new Error(`HTTP ${resp.status}`);\n }\n\n const payload =
await resp.json();\n const rawList = Array.isArray(payload && payload.data) ?
payload.data : [];\n const geminiModels =
normalizeOpenRouterGeminiModels(rawList);\n\n if (geminiModels.length > 0) {\n
state.chatModels = geminiModels;\n state.modelsLoadedFromApi = true;\n\n //
Re-bind current model if it exists in fresh list, else keep first available\n
const existing = geminiModels.find((m) => m.id === state.modelId);\n
applySelectedModel(existing || geminiModels[0], true);\n\n idbPut('kv', {\n key:
'cachedGeminiModels',\n value: {\n models: geminiModels,\n updatedAt:
Date.now()\n }\n });\n\n if (showFeedback) {\n showToast(`Загружено моделей
Gemini: ${geminiModels.length}`);\n }\n } else {\n state.modelsError = 'Нет
текстовых моделей Gemini';\n }\n } catch (err) {\n state.modelsError = `Ошибка
загрузки моделей (${err.message || 'сеть'})`;\n if (showFeedback) {\n
showToast(state.modelsError);\n }\n } finally {\n state.modelsLoading = false;\n
if (state.openPopover === 'model') {\n renderModelDropdownContent();\n }\n if
(state.balanceAccordionOpen) {\n renderStatsPanelContent();\n }\n }\n }\n\n /*
=========================================================================\n SVG
ICONS\n
========================================================================= */\n
const ICONS = {\n copy: '<svg viewBox=\"0 0 24 24\"><rect x=\"9\" y=\"9\"
width=\"13\" height=\"13\" rx=\"2.5\"></rect><path
d=\"M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1\"></path></svg>',\n
check: '<svg viewBox=\"0 0 24 24\"><polyline
points=\"20 6 9 17 4 12\"></polyline></svg>',\n trash: '<svg
viewBox=\"0 0 24 24\"><polyline points=\"3 6 5 6 21 6\"></polyline><path
d=\"M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6\"></path><path
d=\"M10 11v6\"></path><path d=\"M14 11v6\"></path><path
d=\"M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2\"></path></svg>',\n speaker: '<svg
viewBox=\"0 0 24 24\"><polygon
points=\"11 5 6 9 2 9 2 15 6 15 11 19 11 5\"></polygon><path
d=\"M15.54 8.46a5 5 0 0 1 0 7.07\"></path><path
d=\"M19.07 4.93a10 10 0 0 1 0 14.14\"></path></svg>',\n stopAudio: '<svg
viewBox=\"0 0 24 24\"><rect x=\"6\" y=\"6\" width=\"12\" height=\"12\"
rx=\"2.5\" fill=\"currentColor\" stroke=\"none\"></rect></svg>',\n pauseAudio:
'<svg viewBox=\"0 0 24 24\"><rect x=\"6\" y=\"5\" width=\"4\" height=\"14\"
rx=\"1.2\" fill=\"currentColor\" stroke=\"none\"></rect><rect x=\"14\" y=\"5\"
width=\"4\" height=\"14\" rx=\"1.2\" fill=\"currentColor\"
stroke=\"none\"></rect></svg>',\n playAudio: '<svg
viewBox=\"0 0 24 24\"><polygon points=\"6 4 20 12 6 20 6 4\"
fill=\"currentColor\" stroke=\"none\"></polygon></svg>',\n moreDots: '<svg
viewBox=\"0 0 24 24\"><circle cx=\"5\" cy=\"12\" r=\"1.5\" fill=\"currentColor\"
stroke=\"none\"></circle><circle cx=\"12\" cy=\"12\" r=\"1.5\"
fill=\"currentColor\" stroke=\"none\"></circle><circle cx=\"19\" cy=\"12\"
r=\"1.5\" fill=\"currentColor\" stroke=\"none\"></circle></svg>',\n chevron:
'<svg viewBox=\"0 0 24 24\"><polyline
points=\"6 9 12 15 18 9\"></polyline></svg>',\n chevronRight: '<svg
viewBox=\"0 0 24 24\"><polyline points=\"9 6 15 12 9 18\"></polyline></svg>',\n
flexBolt: '<svg viewBox=\"0 0 24 24\"><polygon
points=\"13 2 4 14 12 14 11 22 20 10 12 10 13 2\"></polygon></svg>',\n mddCheck:
'<svg class=\"mdd-check\" viewBox=\"0 0 24 24\" fill=\"none\"
stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"
stroke-linejoin=\"round\"><polyline
points=\"20 6 9 17 4 12\"></polyline></svg>',\n editPencil: '<svg
viewBox=\"0 0 24 24\"><path d=\"M12 20h9\"></path><path
d=\"M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z\"></path></svg>',\n
retry: '<svg viewBox=\"0 0 24 24\"><polyline
points=\"23 4 23 10 17 10\"></polyline><path
d=\"M20.49 15a9 9 0 1 1-2.12-9.36L23 10\"></path></svg>',\n pushpin: '<svg
viewBox=\"0 0 24 24\"><path d=\"M12 17v5\"></path><path
d=\"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z\"></path></svg>',\n
micIdle: '<rect x=\"9\" y=\"2\" width=\"6\" height=\"12\" rx=\"3\"></rect><path
d=\"M5 10a7 7 0 0 0 14 0\"></path><line x1=\"12\" y1=\"19\" x2=\"12\"
y2=\"22\"></line>',\n micStop: '<rect x=\"7\" y=\"7\" width=\"10\" height=\"10\"
rx=\"2.4\" fill=\"currentColor\" stroke=\"none\"></rect>',\n micSpinner:
'<circle cx=\"12\" cy=\"12\" r=\"8.5\" stroke=\"currentColor\"
stroke-width=\"2.3\" stroke-opacity=\"0.22\" fill=\"none\"></circle><path
d=\"M12 3.5a8.5 8.5 0 0 1 8.5 8.5\" stroke=\"currentColor\" stroke-width=\"2.3\"
stroke-linecap=\"round\" fill=\"none\"></path>'\n };\n\n /*
=========================================================================\n DOM
REFERENCES\n
========================================================================= */\n
const appShell = document.getElementById('appShell');\n const chatFeed =
document.getElementById('chatFeed');\n const dockScrim =
document.getElementById('dockScrim');\n const bottomDock =
document.getElementById('bottomDock');\n const tier2Row =
document.getElementById('tier2Row');\n const floatingPanelsLayer =
document.getElementById('floatingPanelsLayer');\n const scrollBottomBtn =
document.getElementById('scrollBottomBtn');\n\n const composerCapsule =
document.getElementById('composerCapsule');\n const composerInputWrap =
document.getElementById('composerInputWrap');\n const chatInput =
document.getElementById('chatInput');\n const clearInputBtn =
document.getElementById('btn-clear-input');\n const sendBtn =
document.getElementById('btn-send');\n const sendIconSvg =
document.getElementById('sendIconSvg');\n const micBtn =
document.getElementById('btn-mic');\n const micIconSvg =
document.getElementById('micIconSvg');\n const micStatusBar =
document.getElementById('micStatusBar');\n const recDot =
document.getElementById('recDot');\n const micStatusTimer =
document.getElementById('micStatusTimer');\n const micStatusHint =
document.getElementById('micStatusHint');\n\n const modelBtnLabel =
document.getElementById('modelBtnLabel');\n const thinkingBtnLabel =
document.getElementById('thinkingBtnLabel');\n\n const balanceAccordionBtn =
document.getElementById('balanceAccordionBtn');\n const balanceAccordionCollapse
= document.getElementById('balanceAccordionCollapse');\n const balanceBtnVal =
document.getElementById('balanceBtnVal');\n const personaDockBtn =
document.getElementById('personaDockBtn');\n const personaDockLabel =
document.getElementById('personaDockLabel');\n const audioDockBtn =
document.getElementById('audioDockBtn');\n const ttsScrubBar =
document.getElementById('ttsScrubBar');\n const scrubPlayBtn =
document.getElementById('scrubPlayBtn');\n const autoTtsBtn =
document.getElementById('autoTtsBtn');\n\n const statsPanel =
document.getElementById('statsPanel');\n const audioPanel =
document.getElementById('audioPanel');\n const saveVoicePresetBtn =
document.getElementById('saveVoicePresetBtn');\n const ttsSelectLabel =
document.getElementById('ttsSelectLabel');\n const voiceSelectLabel =
document.getElementById('voiceSelectLabel');\n const sttSelectLabel =
document.getElementById('sttSelectLabel');\n const morphSelectLabel =
document.getElementById('morphSelectLabel');\n const speedSlider =
document.getElementById('speedSlider');\n const pitchSlider =
document.getElementById('pitchSlider');\n const speedVal =
document.getElementById('speedVal');\n const pitchVal =
document.getElementById('pitchVal');\n\n const personaPanel =
document.getElementById('personaPanel');\n const savePersonaPresetBtn =
document.getElementById('savePersonaPresetBtn');\n const personaNameInput =
document.getElementById('personaNameInput');\n const personaTextareaWrap =
document.getElementById('personaTextareaWrap');\n const personaInstructionsInput
= document.getElementById('personaInstructionsInput');\n const clearPersonaBtn =
document.getElementById('btn-clear-persona');\n\n const orKeyInput =
document.getElementById('orKeyInput');\n const customUrlInput =
document.getElementById('customUrlInput');\n const elevenKeyInput =
document.getElementById('elevenKeyInput');\n\n const popoverBackdrop =
document.getElementById('popoverBackdrop');\n const popoverMenu =
document.getElementById('popoverMenu');\n\n const ctxBackdrop =
document.getElementById('ctxBackdrop');\n const ctxMenu =
document.getElementById('ctxMenu');\n\n const drawer =
document.getElementById('drawer');\n const drawerBackdrop =
document.getElementById('drawerBackdrop');\n const chatListEl =
document.getElementById('chatList');\n const selCountBadge =
document.getElementById('selCountBadge');\n const bulkDeleteBtn =
document.getElementById('bulkDeleteBtn');\n\n const toastEl =
document.getElementById('toast');\n let toastTimer = null;\n\n const
measureCanvas = document.createElement('canvas');\n const measureCtx =
measureCanvas.getContext('2d');\n\n /*
=========================================================================\n
DYNAMIC STYLES, ATTACHMENTS TRAY & IMAGE LIGHTBOX (NO index.html CHANGES)\n
========================================================================= */\n
const MAX_PENDING_ATTACHMENTS = 6;\n const MAX_RAW_FILE_BYTES = 20 * 1024
* 1024;\n const MAX_PDF_FILE_BYTES = 10 * 1024 * 1024;\n const
MAX_TEXT_FILE_CHARS = 180000;\n\n (function injectDynamicFeatureStyles() {\n if
(document.getElementById('appDynamicFeatureStyles')) return;\n const style =
document.createElement('style');\n style.id = 'appDynamicFeatureStyles';\n
style.textContent = `\n /* Keep Send button fully active & tappable while
recording audio */\n body.mic-recording #btn-send {\n pointer-events: auto
!important;\n opacity: 1 !important;\n filter: none !important;\n }\n\n /*
Composer pending attachments tray */\n .attach-tray {\n display: none;\n
align-items: center;\n gap: 8px;\n padding: 4px 12px 8px;\n overflow-x: auto;\n
-webkit-overflow-scrolling: touch;\n pointer-events: auto;\n scrollbar-width:
none;\n }\n .attach-tray::-webkit-scrollbar { display: none; }\n
.attach-tray.has-items { display: flex; }\n\n .attach-item {\n position:
relative;\n flex-shrink: 0;\n border-radius: 12px;\n background: var(--menu-bg,
#1e1f24);\n color: var(--menu-active-text, #f1f3f5);\n overflow: visible;\n }\n
.attach-item.is-image {\n width: 58px;\n height: 58px;\n }\n .attach-item-thumb
{\n width: 58px;\n height: 58px;\n border-radius: 12px;\n object-fit: cover;\n
display: block;\n cursor: zoom-in;\n }\n .attach-item.is-file {\n display:
inline-flex;\n align-items: center;\n gap: 8px;\n max-width: 196px;\n
height: 46px;\n padding: 0 28px 0 11px;\n }\n .attach-file-badge {\n
flex-shrink: 0;\n font-size: 10px;\n font-weight: 600;\n text-transform:
uppercase;\n padding: 3px 6px;\n border-radius: 6px;\n background:
var(--surface-composer, #2e3038);\n color: var(--menu-active-text, #f1f3f5);\n
letter-spacing: 0.03em;\n }\n .attach-file-meta {\n min-width: 0;\n display:
flex;\n flex-direction: column;\n gap: 1px;\n }\n .attach-file-name {\n
font-size: 12.5px;\n color: var(--menu-active-text, #f1f3f5);\n white-space:
nowrap;\n overflow: hidden;\n text-overflow: ellipsis;\n }\n .attach-file-size
{\n font-size: 11px;\n color: var(--text-meta, #8e919a);\n }\n
.attach-remove-btn {\n position: absolute;\n top: -6px;\n right: -6px;\n
width: 20px;\n height: 20px;\n border-radius: 9999px;\n background:
var(--surface-composer, #2e3038);\n color: var(--menu-active-text, #f1f3f5);\n
font-size: 13px;\n line-height: 1;\n display: inline-flex;\n align-items:
center;\n justify-content: center;\n box-shadow: 0 2px 6px
rgba(0, 0, 0, 0.55);\n }\n\n /* User message attachments inside chat bubble */\n
.msg-attachments-row {\n display: flex;\n flex-wrap: wrap;\n gap: 8px;\n
margin-bottom: 8px;\n }\n .msg-attachments-row.only-attachments {\n
margin-bottom: 0;\n }\n .msg-att-img {\n display: block;\n max-width:
min(220px, 100%);\n max-height: 220px;\n border-radius: 12px;\n object-fit:
cover;\n cursor: zoom-in;\n background: rgba(255, 255, 255, 0.04);\n }\n
.msg-att-chip {\n display: inline-flex;\n align-items: center;\n gap: 7px;\n
max-width: 100%;\n padding: 6px 10px;\n border-radius: 10px;\n background:
var(--menu-dark, #15161a);\n color: var(--menu-text, #d5d7dd);\n
font-size: 12.5px;\n }\n .msg-att-chip-name {\n overflow: hidden;\n
text-overflow: ellipsis;\n white-space: nowrap;\n max-width: 185px;\n }\n\n /*
AI links, markdown images, generated image gallery & citations */\n .ai-content
a.md-link {\n color: #8ab4f8;\n text-decoration: underline;\n
text-underline-offset: 2px;\n overflow-wrap: anywhere;\n word-break:
break-word;\n }\n .ai-content .md-img-wrap {\n display: block;\n
margin: 10px 0;\n }\n .ai-content img.md-img,\n .ai-images-grid img.ai-img-el
{\n display: block;\n max-width: 100%;\n max-height: 52dvh;\n width: auto;\n
height: auto;\n border-radius: 14px;\n object-fit: contain;\n background:
rgba(255, 255, 255, 0.04);\n cursor: zoom-in;\n }\n .ai-images-grid {\n display:
flex;\n flex-direction: column;\n gap: 10px;\n margin-top: 10px;\n }\n
.md-img-fallback {\n display: inline-flex;\n align-items: center;\n gap: 6px;\n
padding: 7px 11px;\n border-radius: 10px;\n background: var(--menu-bg,
#1e1f24);\n color: #8ab4f8;\n font-size: 13px;\n text-decoration: none;\n
margin: 6px 0;\n }\n .ai-citations-row {\n display: flex;\n flex-wrap: wrap;\n
gap: 6px;\n margin-top: 10px;\n }\n .ai-citation-chip {\n display:
inline-flex;\n align-items: center;\n gap: 5px;\n max-width: 100%;\n
padding: 5px 10px;\n border-radius: 9999px;\n background: var(--menu-bg,
#1e1f24);\n color: var(--menu-text, #cfd2da);\n font-size: 12px;\n
text-decoration: none;\n }\n .ai-citation-chip span {\n overflow: hidden;\n
text-overflow: ellipsis;\n white-space: nowrap;\n max-width: 210px;\n }\n\n /*
Fullscreen image lightbox (iOS-safe for both https:// and data:image/...) */\n
.img-lightbox {\n position: fixed;\n inset: 0;\n z-index: 220;\n background:
rgba(0, 0, 0, 0.92);\n display: none;\n flex-direction: column;\n align-items:
center;\n justify-content: center;\n padding:
calc(env(safe-area-inset-top, 16px) + 52px) 14px
calc(env(safe-area-inset-bottom, 16px) + 20px);\n }\n .img-lightbox.open {
display: flex; }\n .img-lightbox-bar {\n position: absolute;\n top:
calc(env(safe-area-inset-top, 12px) + 10px);\n left: 14px;\n right: 14px;\n
display: flex;\n align-items: center;\n justify-content: space-between;\n
gap: 10px;\n }\n .img-lightbox-title {\n font-size: 13px;\n color:
var(--menu-text, #cfd2da);\n overflow: hidden;\n text-overflow: ellipsis;\n
white-space: nowrap;\n min-width: 0;\n }\n .img-lightbox-actions {\n display:
flex;\n align-items: center;\n gap: 8px;\n flex-shrink: 0;\n }\n
.img-lightbox-btn {\n height: 34px;\n padding: 0 13px;\n
border-radius: 9999px;\n background: var(--surface-composer, #2e3038);\n color:
var(--menu-active-text, #f1f3f5);\n font-size: 13px;\n font-weight: 500;\n
text-decoration: none;\n display: inline-flex;\n align-items: center;\n
justify-content: center;\n }\n .img-lightbox-img {\n max-width: 100%;\n
max-height: 100%;\n border-radius: 12px;\n object-fit: contain;\n
box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);\n }\n\n /* Gemini TTS sampling
sliders (Temperature / Top P / Top K) */\n .tts-sampling-row {\n transition:
opacity 0.16s ease, filter 0.16s ease;\n }\n .tts-sampling-row.is-disabled {\n
opacity: 0.36;\n filter: saturate(0.25);\n pointer-events: none;\n }\n
.tts-sampling-row.is-disabled input[type=\"range\"] {\n cursor: not-allowed;\n
}\n .tts-sampling-stack {\n display: grid;\n grid-template-columns: repeat(2,
minmax(0, 1fr));\n gap: 10px;\n }\n .tts-sampling-row.span-full {\n
grid-column: 1 / -1;\n }\n .tts-sampling-fallback-row {\n display: flex;\n
flex-direction: column;\n gap: 6px;\n margin-top: 8px;\n }\n
.tts-sampling-fallback-head {\n display: flex;\n align-items: center;\n
justify-content: space-between;\n font-size: 13px;\n color: var(--menu-text,
#cfd2da);\n }\n .tts-sampling-fallback-val {\n color: var(--text-meta,
#8e919a);\n font-variant-numeric: tabular-nums;\n }\n #audioPanel,\n
#personaPanel {\n max-height: var(--panel-max-h, calc(100% -
var(--panels-bottom, 110px) - env(safe-area-inset-top, 12px) - 8px));\n
overflow-y: auto;\n -webkit-overflow-scrolling: touch;\n overscroll-behavior-y:
contain;\n }\n\n /* Fish Audio Voice ID & Custom Clone Sample controls */\n
.fish-audio-controls {\n display: none;\n flex-direction: column;\n gap: 8px;\n
width: 100%;\n }\n .fish-audio-controls.visible {\n display: flex;\n }\n
.fish-id-row {\n transition: opacity 0.16s ease;\n }\n
.fish-id-row.sample-overrides {\n opacity: 0.45;\n }\n .fish-input-wrap {\n
flex: 1;\n min-width: 0;\n height: 38px;\n border-radius: 11px;\n
background-color: var(--menu-dark, #15161a);\n display: flex;\n align-items:
center;\n padding: 0 6px 0 11px;\n gap: 4px;\n }\n .fish-text-input {\n
flex: 1;\n min-width: 0;\n width: 100%;\n height: 100%;\n background:
transparent;\n color: var(--text-input, #c8cbd0);\n caret-color:
var(--text-input, #c8cbd0);\n font-size: 16px !important;\n line-height: 1.25;\n
}\n .fish-text-input::placeholder {\n color: var(--text-placeholder, #7a7e86);\n
}\n .fish-clear-x {\n width: 24px;\n height: 24px;\n flex-shrink: 0;\n
border-radius: 50%;\n color: var(--text-clear-x, #848891);\n display: none;\n
align-items: center;\n justify-content: center;\n }\n .fish-clear-x.visible {\n
display: inline-flex;\n }\n .fish-clear-x:active {\n color:
var(--menu-active-text, #f1f3f6);\n }\n .fish-clear-x svg {\n width: 13px;\n
height: 13px;\n stroke: currentColor;\n fill: none;\n stroke-width: 2.1;\n
stroke-linecap: round;\n stroke-linejoin: round;\n }\n .fish-load-btn {\n
flex: 1;\n min-width: 0;\n height: 38px;\n padding: 0 12px;\n
border-radius: 11px;\n background-color: var(--surface-composer, #2e3038);\n
color: var(--menu-active-text, #f1f3f6);\n font-size: 14px;\n
font-weight: 500;\n display: inline-flex;\n align-items: center;\n
justify-content: center;\n gap: 7px;\n transition: background-color 0.14s ease,
transform 0.1s ease;\n }\n .fish-load-btn:active {\n background-color:
var(--composer-btn, #3e414c);\n transform: scale(0.98);\n }\n .fish-load-btn svg
{\n width: 15px;\n height: 15px;\n stroke: currentColor;\n fill: none;\n
stroke-width: 2;\n stroke-linecap: round;\n stroke-linejoin: round;\n
flex-shrink: 0;\n }\n .fish-sample-pill {\n flex: 1;\n min-width: 0;\n
min-height: 38px;\n padding: 5px 6px 5px 10px;\n border-radius: 11px;\n
background-color: var(--menu-dark, #15161a);\n display: flex;\n align-items:
center;\n gap: 7px;\n }\n .fish-sample-badge {\n flex-shrink: 0;\n
font-size: 10px;\n font-weight: 600;\n text-transform: uppercase;\n
padding: 3px 6px;\n border-radius: 6px;\n background-color: var(--save-bg,
#cfd2da);\n color: var(--save-fg, #121316);\n letter-spacing: 0.03em;\n }\n
.fish-sample-meta {\n flex: 1;\n min-width: 0;\n display: flex;\n
flex-direction: column;\n gap: 1px;\n }\n .fish-sample-name {\n
font-size: 13px;\n font-weight: 500;\n color: var(--menu-active-text,
#f1f3f6);\n white-space: nowrap;\n overflow: hidden;\n text-overflow:
ellipsis;\n line-height: 1.2;\n }\n .fish-sample-sub {\n font-size: 11px;\n
color: var(--text-meta, #6e717a);\n line-height: 1.15;\n }\n .fish-mini-btn {\n
height: 28px;\n padding: 0 9px;\n flex-shrink: 0;\n border-radius: 8px;\n
background-color: var(--surface-composer, #2e3038);\n color:
var(--menu-active-text, #f1f3f6);\n font-size: 12px;\n font-weight: 500;\n
display: inline-flex;\n align-items: center;\n justify-content: center;\n
transition: background-color 0.12s ease, opacity 0.12s ease;\n }\n
.fish-mini-btn:active {\n background-color: var(--composer-btn, #3e414c);\n }\n
.fish-mini-btn:disabled {\n opacity: 0.45;\n pointer-events: none;\n }\n
.fish-mini-btn.is-icon {\n width: 28px;\n padding: 0;\n color: var(--text-level,
#8e9196);\n }\n .fish-mini-btn.is-icon svg {\n width: 13px;\n height: 13px;\n
stroke: currentColor;\n fill: none;\n stroke-width: 2.1;\n stroke-linecap:
round;\n stroke-linejoin: round;\n }\n .fish-transcript-row {\n display: none;\n
align-items: center;\n gap: 8px;\n width: 100%;\n }\n
.fish-transcript-row.visible {\n display: flex;\n }\n .fish-stt-btn {\n
height: 38px;\n padding: 0 11px;\n flex-shrink: 0;\n border-radius: 11px;\n
background-color: var(--surface-composer, #2e3038);\n color:
var(--menu-active-text, #f1f3f6);\n font-size: 12.5px;\n font-weight: 500;\n
white-space: nowrap;\n transition: background-color 0.12s ease, opacity 0.12s
ease;\n }\n .fish-stt-btn:active {\n background-color: var(--composer-btn,
#3e414c);\n }\n .fish-stt-btn:disabled {\n opacity: 0.45;\n pointer-events:
none;\n }\n .fish-status-hint {\n font-size: 11.5px;\n line-height: 1.25;\n
color: var(--text-meta, #6e717a);\n padding-left: 64px;\n margin-top: -3px;\n
}\n\n /* Voice Presets Dropdown Toolbar + Name row */\n .voice-preset-toolbar
{\n display: flex;\n align-items: center;\n gap: 6px;\n width: 100%;\n }\n
.voice-preset-select-btn {\n flex: 1;\n min-width: 0;\n height: 36px;\n
padding: 0 11px;\n border-radius: 11px;\n background-color: var(--menu-dark,
#15161a);\n color: var(--menu-active-text, #f1f3f6);\n font-size: 14px;\n
font-weight: 500;\n display: flex;\n align-items: center;\n justify-content:
space-between;\n gap: 6px;\n transition: background-color 0.14s ease;\n }\n
.voice-preset-select-btn span {\n min-width: 0;\n overflow: hidden;\n
text-overflow: ellipsis;\n white-space: nowrap;\n }\n
.voice-preset-select-btn:active,\n .voice-preset-select-btn.open {\n
background-color: var(--surface-composer, #2e3038);\n }\n
.voice-preset-select-btn .chev {\n width: 14px;\n height: 14px;\n
flex-shrink: 0;\n stroke: var(--text-chevron, #c4c7c5);\n fill: none;\n
stroke-width: 2.1;\n stroke-linecap: round;\n stroke-linejoin: round;\n
transition: transform 0.16s ease;\n }\n .voice-preset-select-btn.open .chev {\n
transform: rotate(180deg);\n }\n .vp-act-btn {\n width: 36px;\n height: 36px;\n
flex-shrink: 0;\n border-radius: 11px;\n background-color:
var(--surface-composer, #2e3038);\n color: var(--menu-active-text, #f1f3f6);\n
display: inline-flex;\n align-items: center;\n justify-content: center;\n
transition: background-color 0.12s ease, color 0.12s ease, transform 0.1s ease,
opacity 0.14s ease;\n }\n .vp-act-btn:active {\n background-color:
var(--composer-btn, #3e414c);\n transform: scale(0.95);\n }\n
.vp-act-btn:disabled {\n opacity: 0.35;\n pointer-events: none;\n }\n
.vp-act-btn.is-danger {\n color: #e4a3a7;\n }\n .vp-act-btn.is-danger:active {\n
background-color: #4a2327;\n color: #ffd5d8;\n }\n .vp-act-btn svg {\n
width: 16px;\n height: 16px;\n stroke: currentColor;\n fill: none;\n
stroke-width: 1.95;\n stroke-linecap: round;\n stroke-linejoin: round;\n }\n
#voicePresetGroup .save-btn {\n height: 36px;\n padding: 0 12px;\n
border-radius: 11px;\n }\n .voice-name-input {\n height: 38px !important;\n
}\n\n /* Developer Tools Drawer Accordion, Two-Slot, GitHub Push & Modal UI */\n
.dev-hdr-badge {\n font-size: 11px;\n font-weight: 600;\n
letter-spacing: 0.03em;\n padding: 2px 7px;\n border-radius: 9999px;\n
background-color: var(--bg-drawer-tab-active, #2d3036);\n color:
var(--text-level, #8e9196);\n display: none;\n }\n .dev-hdr-badge.visible {\n
display: inline-flex;\n align-items: center;\n }\n .dev-hdr-badge.is-live {\n
background-color: #1f3a29;\n color: #8be0a9;\n }\n .dev-acc-head {\n cursor:
pointer;\n }\n .dev-acc-title-wrap {\n display: inline-flex;\n align-items:
center;\n gap: 6px;\n min-width: 0;\n }\n .dev-acc-title-text {\n transition:
color 0.16s ease;\n }\n .dev-acc-head.is-dev-off .dev-acc-title-text,\n
.dev-acc-head.is-dev-off .chev {\n color: var(--text-disabled, #5a5d66);\n }\n
.dev-hdr-check-btn {\n width: 26px;\n height: 26px;\n margin: -4px -2px
-4px 0;\n flex-shrink: 0;\n display: inline-flex;\n align-items: center;\n
justify-content: center;\n border-radius: 7px;\n }\n .dev-hdr-check-btn:active
.dev-hdr-check-box {\n transform: scale(0.9);\n }\n .dev-hdr-check-box {\n
width: 18px;\n height: 18px;\n border-radius: 5px;\n background-color:
var(--bg-checkbox-off, #2a2c32);\n display: inline-flex;\n align-items:
center;\n justify-content: center;\n transition: background-color 0.14s ease,
transform 0.12s ease;\n }\n .dev-hdr-check-box svg {\n width: 11px;\n
height: 11px;\n stroke: var(--pill-light-text, #111215);\n fill: none;\n
stroke-width: 2.8;\n stroke-linecap: round;\n stroke-linejoin: round;\n
opacity: 0;\n transform: scale(0.6);\n transition: opacity 0.14s ease,
transform 0.14s ease;\n }\n .dev-hdr-check-btn.is-on .dev-hdr-check-box {\n
background-color: var(--pill-light-bg, #e3e3e3);\n }\n .dev-hdr-check-btn.is-on
.dev-hdr-check-box svg {\n opacity: 1;\n transform: scale(1);\n }\n
.dev-tools-body {\n padding: 2px 11px 12px;\n display: flex;\n flex-direction:
column;\n gap: 10px;\n transition: opacity 0.16s ease, filter 0.16s ease;\n }\n
.dev-tools-body.is-dev-disabled {\n opacity: 0.36;\n filter: grayscale(1);\n
pointer-events: none;\n }\n .dev-file-card {\n display: flex;\n flex-direction:
column;\n gap: 7px;\n padding: 9px 10px;\n border-radius: 12px;\n
background-color: var(--bg-drawer-input, #111113);\n }\n .dev-slot-head {\n
display: flex;\n align-items: center;\n justify-content: space-between;\n
gap: 6px;\n min-width: 0;\n }\n .dev-slot-title-wrap {\n display: flex;\n
align-items: center;\n gap: 6px;\n min-width: 0;\n flex: 1;\n }\n
.dev-slot-badge {\n flex-shrink: 0;\n font-size: 10px;\n font-weight: 600;\n
letter-spacing: 0.04em;\n padding: 2px 6px;\n border-radius: 6px;\n
background-color: var(--bg-drawer-tab-active, #2d3036);\n color:
var(--menu-active-text, #f1f3f6);\n }\n .dev-file-meta {\n display: flex;\n
flex-direction: column;\n min-width: 0;\n flex: 1;\n }\n .dev-file-name {\n
font-family: var(--font-mono, monospace);\n font-size: 12.5px;\n
font-weight: 500;\n color: var(--menu-active-text, #f1f3f6);\n overflow:
hidden;\n text-overflow: ellipsis;\n white-space: nowrap;\n line-height: 1.25;\n
}\n .dev-file-name.is-empty {\n font-family: var(--font-sans, sans-serif);\n
font-weight: 400;\n color: var(--text-meta, #6e717a);\n }\n .dev-file-size {\n
font-size: 11px;\n color: var(--text-meta, #6e717a);\n font-variant-numeric:
tabular-nums;\n line-height: 1.2;\n }\n .dev-inai-pill {\n flex-shrink: 0;\n
height: 24px;\n padding: 0 8px;\n border-radius: 9999px;\n background-color:
var(--bg-checkbox-off, #2a2c32);\n color: var(--text-level, #8e9196);\n
font-size: 11px;\n font-weight: 600;\n display: inline-flex;\n align-items:
center;\n gap: 4px;\n transition: background-color 0.14s ease, color 0.14s ease,
transform 0.1s ease;\n }\n .dev-inai-pill:active {\n transform: scale(0.95);\n
}\n .dev-inai-pill.is-on {\n background-color: var(--save-bg, #cfd2da);\n color:
var(--save-fg, #121316);\n }\n .dev-dommap-hint {\n font-size: 11px;\n color:
var(--text-level, #8e9196);\n background-color: var(--bg-drawer-plaque,
#1a1b1f);\n padding: 4px 8px;\n border-radius: 8px;\n display: none;\n }\n
.dev-dommap-hint.visible {\n display: block;\n }\n .dev-btn-row-2 {\n display:
grid;\n grid-template-columns: repeat(2, minmax(0, 1fr));\n gap: 5px;\n }\n
.dev-btn-row-3 {\n display: grid;\n grid-template-columns: repeat(3,
minmax(0, 1fr));\n gap: 5px;\n }\n .dev-btn {\n height: 30px;\n
padding: 0 8px;\n border-radius: 9px;\n background-color:
var(--bg-drawer-tab-active, #2d3036);\n color: var(--menu-active-text,
#f1f3f6);\n font-size: 12px;\n font-weight: 500;\n display: inline-flex;\n
align-items: center;\n justify-content: center;\n white-space: nowrap;\n
overflow: hidden;\n text-overflow: ellipsis;\n transition:
background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease,
transform 0.1s ease;\n }\n .dev-btn:active {\n background-color:
var(--composer-btn, #3e414c);\n transform: scale(0.97);\n }\n .dev-btn:disabled
{\n opacity: 0.36;\n pointer-events: none;\n }\n .dev-btn.is-primary {\n
background-color: var(--save-bg, #cfd2da);\n color: var(--save-fg, #121316);\n
}\n .dev-btn.is-danger {\n color: #f0a7ac;\n }\n .dev-btn.is-push-busy,\n
.dev-patch-push-btn.is-push-busy,\n .dev-mini-btn.is-push-busy {\n
background-color: #2f2c1c;\n color: #f0d788;\n }\n .dev-btn.is-push-live,\n
.dev-patch-push-btn.is-push-live,\n .dev-mini-btn.is-push-live {\n
background-color: #1c3827;\n color: #9be7b5;\n }\n .dev-btn.is-push-err,\n
.dev-patch-push-btn.is-push-err,\n .dev-mini-btn.is-push-err {\n
background-color: #3a1d21;\n color: #f4b2b7;\n }\n .dev-push-detail {\n
font-size: 11px;\n line-height: 1.3;\n color: var(--text-level, #8e9196);\n
padding: 4px 8px;\n border-radius: 8px;\n background-color:
var(--bg-drawer-plaque, #1a1b1f);\n display: none;\n word-break: break-word;\n
}\n .dev-push-detail.visible {\n display: block;\n }\n .dev-push-detail.is-live
{\n color: #9be7b5;\n background-color: #15261c;\n }\n .dev-push-detail.is-err
{\n color: #f4b2b7;\n background-color: #291619;\n }\n\n /* Collapsible GitHub
Settings Sub-card inside Developer Tools */\n .dev-gh-card {\n
border-radius: 12px;\n background-color: var(--bg-drawer-input, #111113);\n
overflow: hidden;\n }\n .dev-gh-trigger {\n width: 100%;\n padding: 9px 10px;\n
display: flex;\n align-items: center;\n justify-content: space-between;\n
font-size: 13px;\n font-weight: 500;\n color: var(--text-header, #e3e3e3);\n }\n
.dev-gh-trigger .chev {\n width: 13px;\n height: 13px;\n color:
var(--text-level, #8e9196);\n transition: transform 0.2s ease;\n }\n
.dev-gh-trigger.open .chev {\n transform: rotate(180deg);\n }\n
.dev-gh-status-pill {\n font-size: 11px;\n font-weight: 500;\n color:
var(--text-meta, #6e717a);\n }\n .dev-gh-status-pill.is-ready {\n color:
#8be0a9;\n }\n .dev-gh-body {\n padding: 0 10px 10px;\n display: flex;\n
flex-direction: column;\n gap: 8px;\n }\n .dev-gh-card .input-wrap {\n
background-color: var(--bg-drawer-plaque, #1a1b1f);\n height: 36px;\n }\n\n /*
Backups list */\n .dev-backups-wrap {\n display: flex;\n flex-direction:
column;\n gap: 6px;\n }\n .dev-backups-title {\n font-size: 11px;\n
font-weight: 500;\n letter-spacing: 0.04em;\n text-transform: uppercase;\n
color: var(--text-meta, #6e717a);\n padding: 0 2px;\n }\n .dev-backups-list {\n
display: flex;\n flex-direction: column;\n gap: 5px;\n max-height: 210px;\n
overflow-y: auto;\n -webkit-overflow-scrolling: touch;\n }\n .dev-backups-empty
{\n font-size: 12px;\n color: var(--text-dim, #58585e);\n padding: 6px 8px;\n
border-radius: 10px;\n background-color: var(--bg-drawer-input, #111113);\n
text-align: center;\n }\n .dev-backup-row {\n display: flex;\n flex-direction:
column;\n gap: 6px;\n padding: 8px;\n border-radius: 10px;\n background-color:
var(--bg-drawer-input, #111113);\n }\n .dev-backup-top {\n display: flex;\n
align-items: center;\n gap: 6px;\n min-width: 0;\n }\n .dev-backup-meta {\n
min-width: 0;\n flex: 1;\n display: flex;\n align-items: baseline;\n
justify-content: space-between;\n gap: 6px;\n }\n .dev-backup-name {\n
font-family: var(--font-mono, monospace);\n font-size: 12px;\n color:
var(--text-header, #e3e3e3);\n overflow: hidden;\n text-overflow: ellipsis;\n
white-space: nowrap;\n min-width: 0;\n }\n .dev-backup-time {\n
font-size: 11px;\n color: var(--text-meta, #6e717a);\n font-variant-numeric:
tabular-nums;\n white-space: nowrap;\n flex-shrink: 0;\n }\n .dev-backup-actions
{\n display: grid;\n grid-template-columns: repeat(3, minmax(0, 1fr));\n
gap: 5px;\n }\n .dev-mini-btn {\n height: 26px;\n padding: 0 6px;\n
border-radius: 7px;\n background-color: var(--bg-drawer-tab-active, #2d3036);\n
color: var(--menu-active-text, #f1f3f6);\n font-size: 11.5px;\n
font-weight: 500;\n white-space: nowrap;\n overflow: hidden;\n text-overflow:
ellipsis;\n transition: background-color 0.12s ease, transform 0.1s ease;\n }\n
.dev-mini-btn:active {\n background-color: var(--composer-btn, #3e414c);\n
transform: scale(0.95);\n }\n .dev-mini-btn:disabled {\n opacity: 0.36;\n
pointer-events: none;\n }\n .dev-mini-btn.is-danger {\n color: #f0a7ac;\n }\n\n
/* Chat Feed: Collapsed Patches Spoiler & Patch Status Plaque */\n
.dev-patch-spoiler {\n margin-top: 8px;\n border-radius: 12px;\n
background-color: #16171a;\n overflow: hidden;\n }\n .dev-patch-spoiler summary
{\n list-style: none;\n cursor: pointer;\n padding: 8px 12px;\n
font-size: 13px;\n font-weight: 500;\n color: var(--text-level, #8e9196);\n
display: flex;\n align-items: center;\n justify-content: space-between;\n
gap: 8px;\n -webkit-user-select: none;\n user-select: none;\n }\n
.dev-patch-spoiler summary::-webkit-details-marker {\n display: none;\n }\n
.dev-patch-spoiler[open] summary {\n color: var(--menu-active-text, #f1f3f6);\n
}\n .dev-patch-spoiler-body {\n padding: 0 10px 10px;\n }\n .dev-patch-spoiler
pre {\n margin: 0;\n padding: 9px 10px;\n border-radius: 9px;\n
background-color: #111113;\n overflow-x: auto;\n -webkit-overflow-scrolling:
touch;\n max-height: 280px;\n overflow-y: auto;\n }\n .dev-patch-spoiler pre
code {\n font-family: var(--font-mono, monospace);\n font-size: 12px;\n
line-height: 1.45;\n color: var(--text-code, #c4c7c5);\n white-space: pre;\n
background: transparent;\n padding: 0;\n }\n .dev-patch-streaming-pill {\n
margin-top: 8px;\n display: inline-flex;\n align-items: center;\n gap: 8px;\n
padding: 6px 11px;\n border-radius: 10px;\n background-color: #1a1b1f;\n color:
var(--text-level, #8e9196);\n font-size: 12.5px;\n }\n .dev-patch-bar {\n
margin-top: 9px;\n padding: 10px 12px;\n border-radius: 13px;\n display: flex;\n
flex-direction: column;\n gap: 8px;\n font-size: 13px;\n line-height: 1.35;\n
}\n .dev-patch-bar.is-ok {\n background-color: #15261c;\n color: #9be7b5;\n }\n
.dev-patch-bar.is-err {\n background-color: #291619;\n color: #f4b2b7;\n }\n
.dev-patch-status-text {\n font-weight: 500;\n word-break: break-word;\n }\n
.dev-patch-actions {\n display: flex;\n flex-wrap: wrap;\n gap: 6px;\n }\n
.dev-patch-dl-btn,\n .dev-patch-push-btn {\n height: 30px;\n padding: 0 11px;\n
border-radius: 9999px;\n font-size: 12px;\n font-weight: 500;\n white-space:
nowrap;\n display: inline-flex;\n align-items: center;\n justify-content:
center;\n transition: background-color 0.12s ease, transform 0.1s ease;\n }\n
.dev-patch-dl-btn {\n background-color: #234430;\n color: #d6fbe2;\n }\n
.dev-patch-dl-btn:active {\n background-color: #2e593f;\n transform:
scale(0.96);\n }\n .dev-patch-push-btn {\n background-color: var(--save-bg,
#cfd2da);\n color: var(--save-fg, #121316);\n }\n .dev-patch-push-btn:active {\n
opacity: 0.85;\n transform: scale(0.96);\n }\n\n /* Borderless Confirmation
Modal for GitHub Push */\n .dev-modal-backdrop {\n position: fixed;\n
inset: 0;\n z-index: 240;\n background: rgba(0, 0, 0, 0.72);\n backdrop-filter:
blur(5px);\n -webkit-backdrop-filter: blur(5px);\n display: none;\n align-items:
center;\n justify-content: center;\n padding: 20px;\n }\n
.dev-modal-backdrop.open {\n display: flex;\n }\n .dev-modal-card {\n
width: 100%;\n max-width: 320px;\n background-color: var(--menu-bg, #1e1f24);\n
border-radius: 20px;\n padding: 18px 16px 14px;\n box-shadow: 0 20px 52px
rgba(0, 0, 0, 0.88);\n display: flex;\n flex-direction: column;\n gap: 10px;\n
}\n .dev-modal-title {\n font-size: 16px;\n font-weight: 600;\n color:
var(--text-bright, #ffffff);\n line-height: 1.3;\n }\n .dev-modal-desc {\n
font-size: 13.5px;\n line-height: 1.45;\n color: var(--menu-text, #c4c7ce);\n
word-break: break-word;\n }\n .dev-modal-desc code {\n font-family:
var(--font-mono, monospace);\n font-size: 12.5px;\n background-color:
var(--menu-dark, #15161a);\n color: var(--menu-active-text, #f1f3f6);\n
padding: 1px 5px;\n border-radius: 5px;\n }\n .dev-modal-actions {\n display:
grid;\n grid-template-columns: 1fr 1fr;\n gap: 8px;\n margin-top: 4px;\n }\n
.dev-modal-btn {\n height: 40px;\n border-radius: 12px;\n font-size: 14px;\n
font-weight: 500;\n display: inline-flex;\n align-items: center;\n
justify-content: center;\n transition: background-color 0.12s ease,
opacity 0.12s ease, transform 0.1s ease;\n }\n .dev-modal-btn:active {\n
transform: scale(0.97);\n }\n .dev-modal-btn.is-cancel {\n background-color:
var(--surface-composer, #2e3038);\n color: var(--menu-active-text, #f1f3f6);\n
}\n .dev-modal-btn.is-confirm {\n background-color: var(--save-bg, #cfd2da);\n
color: var(--save-fg, #121316);\n }\n .dev-modal-actions.is-stacked {\n
grid-template-columns: 1fr;\n }\n\n /* Keep toast visible above Preview overlay
and confirmation modal */\n .toast {\n z-index: 250 !important;\n }\n\n /*
Developer Tools: Preview Launch Row & Chat Preview Button */\n
.dev-preview-launch-row {\n display: flex;\n align-items: center;\n gap: 6px;\n
}\n .dev-preview-launch-btn {\n flex: 1;\n height: 34px;\n padding: 0 12px;\n
border-radius: 10px;\n background-color: #1f3528;\n color: #a9efc0;\n
font-size: 13px;\n font-weight: 600;\n display: inline-flex;\n align-items:
center;\n justify-content: center;\n gap: 6px;\n transition:
background-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;\n }\n
.dev-preview-launch-btn:active {\n background-color: #294635;\n transform:
scale(0.97);\n }\n .dev-preview-launch-btn:disabled {\n opacity: 0.36;\n
pointer-events: none;\n }\n .dev-preview-launch-btn svg {\n width: 13px;\n
height: 13px;\n fill: currentColor;\n stroke: none;\n flex-shrink: 0;\n }\n
.dev-keys-pill {\n flex-shrink: 0;\n height: 34px;\n padding: 0 10px;\n
border-radius: 10px;\n background-color: var(--bg-drawer-input, #111113);\n
color: var(--text-level, #8e9196);\n font-size: 11.5px;\n font-weight: 500;\n
display: inline-flex;\n align-items: center;\n justify-content: center;\n
white-space: nowrap;\n transition: background-color 0.14s ease, color 0.14s
ease, transform 0.1s ease;\n }\n .dev-keys-pill:active {\n transform:
scale(0.96);\n }\n .dev-keys-pill.is-on {\n background-color:
var(--bg-drawer-tab-active, #2d3036);\n color: var(--menu-active-text,
#f1f3f6);\n }\n .dev-patch-preview-btn {\n height: 30px;\n padding: 0 11px;\n
border-radius: 9999px;\n background-color: #26364a;\n color: #b7d7ff;\n
font-size: 12px;\n font-weight: 500;\n white-space: nowrap;\n display:
inline-flex;\n align-items: center;\n justify-content: center;\n gap: 5px;\n
transition: background-color 0.12s ease, transform 0.1s ease;\n }\n
.dev-patch-preview-btn:active {\n background-color: #324863;\n transform:
scale(0.96);\n }\n\n /* Fullscreen Live Local Preview Sandbox Overlay
(z-index 230, below modal 240) */\n .dev-preview-overlay {\n position: fixed;\n
inset: 0;\n z-index: 230;\n background-color: #000000;\n display: none;\n
flex-direction: column;\n overflow: hidden;\n }\n .dev-preview-overlay.open {\n
display: flex;\n }\n .dev-preview-bar {\n flex-shrink: 0;\n background-color:
#15161a;\n padding: max(8px, env(safe-area-inset-top, 0px)) 10px 8px;\n display:
flex;\n align-items: center;\n justify-content: space-between;\n gap: 6px;\n
box-shadow: 0 2px 12px rgba(0, 0, 0, 0.72);\n z-index: 3;\n }\n
.dev-preview-bar-left,\n .dev-preview-bar-right {\n display: flex;\n
align-items: center;\n gap: 5px;\n min-width: 0;\n }\n .dev-pv-btn {\n
height: 32px;\n padding: 0 10px;\n border-radius: 10px;\n background-color:
#262830;\n color: #e6e8ec;\n font-size: 12.5px;\n font-weight: 500;\n display:
inline-flex;\n align-items: center;\n justify-content: center;\n gap: 4px;\n
white-space: nowrap;\n flex-shrink: 0;\n transition: background-color 0.12s
ease, color 0.12s ease, transform 0.1s ease;\n }\n .dev-pv-btn:active {\n
background-color: #363945;\n transform: scale(0.95);\n }\n .dev-pv-btn.is-icon
{\n width: 32px;\n padding: 0;\n }\n .dev-pv-btn.is-primary {\n
background-color: var(--save-bg, #cfd2da);\n color: var(--save-fg, #121316);\n
}\n .dev-pv-btn.has-errors {\n background-color: #4a1e23;\n color: #ffb8be;\n
}\n .dev-pv-tag {\n font-size: 11px;\n font-weight: 600;\n
letter-spacing: 0.03em;\n color: #8e9196;\n padding: 3px 7px;\n
border-radius: 8px;\n background-color: #1e1f24;\n white-space: nowrap;\n
overflow: hidden;\n text-overflow: ellipsis;\n }\n .dev-preview-stage {\n
position: relative;\n flex: 1;\n min-height: 0;\n width: 100%;\n
background-color: #000000;\n display: flex;\n flex-direction: column;\n }\n
.dev-preview-iframe {\n width: 100%;\n height: 100%;\n flex: 1;\n border: 0;\n
background-color: #000000;\n display: block;\n }\n .dev-preview-console {\n
position: absolute;\n top: 0;\n left: 0;\n right: 0;\n max-height: 54%;\n
z-index: 4;\n background-color: #16171c;\n box-shadow: 0 14px 36px
rgba(0, 0, 0, 0.85);\n border-bottom-left-radius: 16px;\n
border-bottom-right-radius: 16px;\n display: none;\n flex-direction: column;\n
overflow: hidden;\n }\n .dev-preview-console.open {\n display: flex;\n }\n
.dev-pv-console-head {\n flex-shrink: 0;\n padding: 9px 11px;\n
background-color: #1e1f24;\n display: flex;\n align-items: center;\n
justify-content: space-between;\n gap: 6px;\n }\n .dev-pv-console-title {\n
font-size: 12.5px;\n font-weight: 600;\n color: #f1f3f6;\n }\n
.dev-pv-console-actions {\n display: flex;\n align-items: center;\n gap: 5px;\n
}\n .dev-pv-console-btn {\n height: 28px;\n padding: 0 9px;\n
border-radius: 8px;\n background-color: #2e3038;\n color: #f1f3f6;\n
font-size: 11.5px;\n font-weight: 500;\n white-space: nowrap;\n }\n
.dev-pv-console-btn:active {\n background-color: #3e414c;\n }\n
.dev-pv-console-btn.is-send {\n background-color: var(--save-bg, #cfd2da);\n
color: var(--save-fg, #121316);\n }\n .dev-pv-console-btn:disabled {\n
opacity: 0.36;\n pointer-events: none;\n }\n .dev-pv-console-list {\n flex: 1;\n
min-height: 0;\n overflow-y: auto;\n -webkit-overflow-scrolling: touch;\n
padding: 8px 10px 10px;\n display: flex;\n flex-direction: column;\n gap: 6px;\n
}\n .dev-pv-console-empty {\n font-size: 12.5px;\n color: #7a7e86;\n
padding: 12px 6px;\n text-align: center;\n }\n .dev-pv-err-item {\n
padding: 8px 10px;\n border-radius: 10px;\n background-color: #261619;\n color:
#f5bfc4;\n display: flex;\n flex-direction: column;\n gap: 3px;\n
-webkit-user-select: text;\n user-select: text;\n }\n .dev-pv-err-meta {\n
display: flex;\n align-items: center;\n justify-content: space-between;\n
gap: 8px;\n font-family: var(--font-mono, monospace);\n font-size: 11px;\n
color: #d98d94;\n }\n .dev-pv-err-msg {\n font-family: var(--font-mono,
monospace);\n font-size: 12px;\n line-height: 1.38;\n color: #ffd7da;\n
word-break: break-word;\n white-space: pre-wrap;\n }\n .dev-pv-err-stack {\n
font-family: var(--font-mono, monospace);\n font-size: 11px;\n
line-height: 1.35;\n color: #c7989d;\n white-space: pre-wrap;\n word-break:
break-word;\n opacity: 0.85;\n }\n `;\n document.head.appendChild(style);\n
})();\n\n const attachFileInput = document.createElement('input');\n
attachFileInput.type = 'file';\n attachFileInput.id = 'attachFileInput';\n
attachFileInput.multiple = true;\n attachFileInput.style.display = 'none';\n
appShell.appendChild(attachFileInput);\n\n const attachTrayEl =
document.createElement('div');\n attachTrayEl.className = 'attach-tray';\n
attachTrayEl.id = 'attachTray';\n if (composerCapsule &&
composerCapsule.parentNode) {\n
composerCapsule.parentNode.insertBefore(attachTrayEl, composerCapsule);\n }\n\n
const imgLightboxEl = document.createElement('div');\n imgLightboxEl.className =
'img-lightbox';\n imgLightboxEl.id = 'imgLightbox';\n imgLightboxEl.innerHTML =
`\n <div class=\"img-lightbox-bar\">\n <div class=\"img-lightbox-title\"
id=\"imgLightboxTitle\"></div>\n <div class=\"img-lightbox-actions\">\n <a
class=\"img-lightbox-btn\" id=\"imgLightboxOpenBtn\" target=\"_blank\"
rel=\"noopener noreferrer\">Открыть</a>\n <button class=\"img-lightbox-btn\"
id=\"imgLightboxCloseBtn\" type=\"button\">Закрыть</button>\n </div>\n </div>\n
<img class=\"img-lightbox-img\" id=\"imgLightboxImg\" alt=\"\">\n `;\n
document.body.appendChild(imgLightboxEl);\n\n const imgLightboxTitle =
document.getElementById('imgLightboxTitle');\n const imgLightboxOpenBtn =
document.getElementById('imgLightboxOpenBtn');\n const imgLightboxCloseBtn =
document.getElementById('imgLightboxCloseBtn');\n const imgLightboxImg =
document.getElementById('imgLightboxImg');\n\n function openImageLightbox(src,
title = '') {\n if (!src) return;\n imgLightboxImg.src = src;\n
imgLightboxImg.alt = title || 'Изображение';\n imgLightboxTitle.textContent =
title || 'Изображение';\n if (/^https?:\\/\\//i.test(src)) {\n
imgLightboxOpenBtn.href = src;\n
imgLightboxOpenBtn.removeAttribute('download');\n imgLightboxOpenBtn.textContent
= 'Открыть ↗';\n imgLightboxOpenBtn.style.display = 'inline-flex';\n } else if
(/^data:image\\//i.test(src)) {\n imgLightboxOpenBtn.href = src;\n
imgLightboxOpenBtn.setAttribute('download', (title ||
'image').replace(/[^\\w.-]+/g, '_') + '.png');\n imgLightboxOpenBtn.textContent
= 'Скачать';\n imgLightboxOpenBtn.style.display = 'inline-flex';\n } else {\n
imgLightboxOpenBtn.style.display = 'none';\n }\n
imgLightboxEl.classList.add('open');\n }\n\n function closeImageLightbox() {\n
imgLightboxEl.classList.remove('open');\n
imgLightboxImg.removeAttribute('src');\n }\n\n
imgLightboxCloseBtn.addEventListener('click', closeImageLightbox);\n
imgLightboxEl.addEventListener('click', (e) => {\n if (e.target ===
imgLightboxEl) closeImageLightbox();\n });\n\n function
formatFileSizeShort(bytes) {\n const b = Number(bytes) || 0;\n if (b < 1024)
return `${b} Б`;\n if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240
? 1 : 0)} КБ`;\n return `${(b / (1024 * 1024)).toFixed(1)} МБ`;\n }\n\n const
IMAGE_EXT_RE = /\\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif|svg)$/i;\n const
TEXT_EXT_RE =
/\\.(?:txt|md|markdown|json|csv|tsv|xml|ya?ml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|sh|bash|zsh|sql|log|ini|cfg|conf|toml|env|c|cc|cpp|h|hpp|cs|java|kt|swift|go|rs|rb|php|lua|r|tex|gitignore|dockerfile|makefile)$/i;\n\n
function readFileAsDataUrl(file) {\n return new Promise((resolve, reject) => {\n
const reader = new FileReader();\n reader.onload = () =>
resolve(String(reader.result || ''));\n reader.onerror = () => reject(new
Error('Ошибка чтения файла'));\n reader.readAsDataURL(file);\n });\n }\n\n
function compressImageFileToDataUrl(file, maxSide = 1536, quality = 0.84) {\n
return new Promise((resolve, reject) => {\n if (file.type === 'image/gif' ||
file.type === 'image/svg+xml') {\n readFileAsDataUrl(file).then(resolve,
reject);\n return;\n }\n const objUrl = URL.createObjectURL(file);\n const img =
new Image();\n img.onload = () => {\n try {\n let w = img.naturalWidth ||
img.width || 1;\n let h = img.naturalHeight || img.height || 1;\n const scale =
Math.min(1, maxSide / Math.max(w, h));\n const tw = Math.max(1, Math.round(w *
scale));\n const th = Math.max(1, Math.round(h * scale));\n const canvas =
document.createElement('canvas');\n canvas.width = tw;\n canvas.height = th;\n
const ctx = canvas.getContext('2d');\n ctx.drawImage(img, 0, 0, tw, th);\n const
dataUrl = canvas.toDataURL('image/jpeg', quality);\n
URL.revokeObjectURL(objUrl);\n resolve({ dataUrl, mimeType: 'image/jpeg' });\n }
catch (_) {\n URL.revokeObjectURL(objUrl);\n readFileAsDataUrl(file).then((du)
=> resolve({ dataUrl: du, mimeType: file.type || 'image/jpeg' }), reject);\n }\n
};\n img.onerror = () => {\n URL.revokeObjectURL(objUrl);\n
readFileAsDataUrl(file).then((du) => resolve({ dataUrl: du, mimeType: file.type
|| 'image/jpeg' }), reject);\n };\n img.src = objUrl;\n });\n }\n\n function
getAttachmentBadgeLabel(att) {\n if (att.kind === 'pdf') return 'PDF';\n const m
= String(att.name || '').match(/\\.([a-z0-9]{1,5})$/i);\n return m ?
m[1].toUpperCase() : 'TXT';\n }\n\n function renderAttachTray() {\n const list =
state.pendingAttachments || [];\n attachTrayEl.innerHTML = '';\n
attachTrayEl.classList.toggle('has-items', list.length > 0);\n\n
list.forEach((att) => {\n const card = document.createElement('div');\n
card.className = `attach-item ${att.kind === 'image' ? 'is-image' :
'is-file'}`;\n\n if (att.kind === 'image') {\n const img =
document.createElement('img');\n img.className = 'attach-item-thumb';\n img.src
= att.dataUrl;\n img.alt = att.name || 'Фото';\n img.addEventListener('click',
() => openImageLightbox(att.dataUrl, att.name || 'Фото'));\n
card.appendChild(img);\n } else {\n const badge =
document.createElement('span');\n badge.className = 'attach-file-badge';\n
badge.textContent = getAttachmentBadgeLabel(att);\n card.appendChild(badge);\n\n
const meta = document.createElement('div');\n meta.className =
'attach-file-meta';\n meta.innerHTML = `<span
class=\"attach-file-name\">${escapeHtml(att.name || 'Файл')}</span><span
class=\"attach-file-size\">${escapeHtml(formatFileSizeShort(att.size))}</span>`;\n
card.appendChild(meta);\n }\n\n const rmBtn =
document.createElement('button');\n rmBtn.type = 'button';\n rmBtn.className =
'attach-remove-btn';\n rmBtn.setAttribute('aria-label', 'Удалить вложение');\n
rmBtn.textContent = '×';\n rmBtn.addEventListener('click', (e) => {\n
e.stopPropagation();\n if (state.micState !== 'idle') return;\n
state.pendingAttachments = state.pendingAttachments.filter((item) => item.id !==
att.id);\n renderAttachTray();\n syncSendButton();\n
syncFloatingPanelsPosition();\n });\n card.appendChild(rmBtn);\n
attachTrayEl.appendChild(card);\n });\n\n syncFloatingPanelsPosition();\n }\n\n
async function processSelectedFiles(fileList) {\n if (!fileList ||
fileList.length === 0) return;\n const files = Array.from(fileList);\n let added
= 0;\n\n for (let i = 0; i < files.length; i++) {\n if
(state.pendingAttachments.length >= MAX_PENDING_ATTACHMENTS) {\n
showToast(`Максимум ${MAX_PENDING_ATTACHMENTS} файлов за сообщение`);\n break;\n
}\n\n const file = files[i];\n if (!file) continue;\n const name = file.name ||
`file-${Date.now()}`;\n const mime = (file.type || '').toLowerCase();\n\n if
(file.size > MAX_RAW_FILE_BYTES) {\n showToast(`${name}: файл больше 20 МБ`);\n
continue;\n }\n\n const isImage = mime.startsWith('image/') ||
IMAGE_EXT_RE.test(name);\n const isPdf = mime === 'application/pdf' ||
/\\.pdf$/i.test(name);\n const isKnownText =\n mime.startsWith('text/') ||\n
mime.includes('json') ||\n mime.includes('xml') ||\n mime.includes('javascript')
||\n mime.includes('ecmascript') ||\n mime.includes('yaml') ||\n
mime.includes('csv') ||\n TEXT_EXT_RE.test(name);\n\n try {\n if (isImage) {\n
const res = await compressImageFileToDataUrl(file);\n const dataUrl = typeof res
=== 'string' ? res : res.dataUrl;\n const outMime = typeof res === 'string' ?
(mime || 'image/jpeg') : res.mimeType;\n state.pendingAttachments.push({\n id:
'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),\n kind:
'image',\n name,\n mimeType: outMime,\n size: file.size,\n dataUrl\n });\n added
+= 1;\n } else if (isPdf) {\n if (file.size > MAX_PDF_FILE_BYTES) {\n
showToast(`${name}: PDF больше 10 МБ`);\n continue;\n }\n const dataUrl = await
readFileAsDataUrl(file);\n state.pendingAttachments.push({\n id: 'att-' +
Date.now() + '-' + Math.floor(Math.random() * 10000),\n kind: 'pdf',\n name,\n
mimeType: 'application/pdf',\n size: file.size,\n dataUrl\n });\n added += 1;\n
} else if (isKnownText || file.size <= 1.5 * 1024 * 1024) {\n const textRaw =
await file.text();\n // Reject obvious binary files containing null bytes\n if
(textRaw.includes('\\u0000')) {\n showToast(`${name}: бинарный формат не
поддерживается`);\n continue;\n }\n let clipped = textRaw;\n if (clipped.length
> MAX_TEXT_FILE_CHARS) {\n clipped = clipped.slice(0, MAX_TEXT_FILE_CHARS) +
'\\n\\n[...файл обрезан по лимиту 180k символов...]';\n }\n
state.pendingAttachments.push({\n id: 'att-' + Date.now() + '-' +
Math.floor(Math.random() * 10000),\n kind: 'text',\n name,\n mimeType: mime ||
'text/plain',\n size: file.size,\n textContent: clipped\n });\n added += 1;\n }
else {\n showToast(`${name}: используйте фото, PDF или текстовые файлы`);\n }\n
} catch (_) {\n showToast(`Не удалось прочитать ${name}`);\n }\n }\n\n if (added
> 0) {\n renderAttachTray();\n syncSendButton();\n updateComposerLayout();\n }\n
}\n\n attachFileInput.addEventListener('change', () => {\n const files =
attachFileInput.files;\n if (files && files.length > 0) {\n
processSelectedFiles(files);\n }\n attachFileInput.value = '';\n });\n\n /*
=========================================================================\n
GLOBAL iOS SELECTION & CALLOUT LOCK\n
========================================================================= */\n
function clearWindowSelection() {\n try {\n const sel = window.getSelection ?
window.getSelection() : null;\n if (sel && sel.rangeCount > 0)
sel.removeAllRanges();\n } catch (_) {}\n }\n\n function isEditableTarget(el)
{\n if (!el) return false;\n const node = el.nodeType === 1 ? el :
el.parentElement;\n if (!node) return false;\n return node.tagName === 'INPUT'
|| node.tagName === 'TEXTAREA' || Boolean(node.isContentEditable);\n }\n\n
document.addEventListener('selectstart', (e) => {\n if
(isEditableTarget(e.target)) return;\n const el = e.target && e.target.nodeType
=== 1 ? e.target : (e.target ? e.target.parentElement : null);\n if
(document.body.classList.contains('drawer-open') || !el ||
!el.closest('.msg-body')) {\n e.preventDefault();\n clearWindowSelection();\n
}\n }, true);\n\n document.addEventListener('contextmenu', (e) => {\n if
(isEditableTarget(e.target)) return;\n const el = e.target && e.target.nodeType
=== 1 ? e.target : (e.target ? e.target.parentElement : null);\n if (\n
document.body.classList.contains('drawer-open') ||\n !el ||\n
el.closest('.drawer, .drawer-backdrop, .chat-item, .top-header, .bottom-dock,
.floating-panels-layer, .dock-scrim, .popover-menu, .popover-backdrop,
.ctx-menu, .ctx-backdrop')\n ) {\n e.preventDefault();\n }\n }, true);\n\n
document.addEventListener('selectionchange', () => {\n const active =
document.activeElement;\n const activeEditable = active && (active.tagName ===
'INPUT' || active.tagName === 'TEXTAREA');\n if
(document.body.classList.contains('drawer-open') && !activeEditable) {\n
clearWindowSelection();\n }\n });\n\n
drawerBackdrop.addEventListener('touchstart', clearWindowSelection, { passive:
true });\n\n /*
=========================================================================\n
UTILITIES\n
========================================================================= */\n
function showToast(msg) {\n toastEl.textContent = msg;\n
toastEl.classList.add('show');\n clearTimeout(toastTimer);\n toastTimer =
setTimeout(() => {\n toastEl.classList.remove('show');\n }, 2000);\n }\n\n
function formatCompactTimestamp(date) {\n const hh =
String(date.getHours()).padStart(2, '0');\n const mm =
String(date.getMinutes()).padStart(2, '0');\n const dd =
String(date.getDate()).padStart(2, '0');\n const mo = String(date.getMonth()
+ 1).padStart(2, '0');\n const yy = String(date.getFullYear()).slice(-2);\n
return `${hh}:${mm} • ${dd}/${mo}/${yy}`;\n }\n\n function formatMMSS(sec) {\n
const m = Math.floor(sec / 60);\n const s = String(sec % 60).padStart(2, '0');\n
return `${m}:${s}`;\n }\n\n function getActiveChat() {\n return
state.chats.find((c) => c.id === state.activeChatId) || state.chats[0] ||
null;\n }\n\n function copyToClipboard(text) {\n try {\n const ta =
document.createElement('textarea');\n ta.value = text;\n
ta.setAttribute('readonly', '');\n ta.style.position = 'fixed';\n ta.style.top =
'-9999px';\n ta.style.opacity = '0';\n document.body.appendChild(ta);\n
ta.focus();\n ta.select();\n document.execCommand('copy');\n
document.body.removeChild(ta);\n } catch (_) {}\n }\n\n function escapeHtml(str)
{\n return String(str)\n .replace(/&/g, '&amp;')\n .replace(/</g, '&lt;')\n
.replace(/>/g, '&gt;')\n .replace(/\"/g, '&quot;');\n }\n\n function
pluralChats(n) {\n const mod10 = n % 10;\n const mod100 = n % 100;\n if (mod10
=== 1 && mod100 !== 11) return `${n} чат`;\n if (mod10 >= 2 && mod10 <= 4 &&
(mod100 < 12 || mod100 > 14)) return `${n} чата`;\n return `${n} чатов`;\n }\n\n
function sortChatsPinnedFirst() {\n state.chats.sort((a, b) => {\n if
(Boolean(a.pinned) !== Boolean(b.pinned)) {\n return a.pinned ? -1 : 1;\n }\n
return a.order - b.order;\n });\n }\n\n function scrollFocusedInputInsidePanel()
{\n const active = document.activeElement;\n if (!active ||
!isEditableTarget(active) || !active.closest) return;\n const panel =
active.closest('.slide-panel.open');\n if (!panel) return;\n const pRect =
panel.getBoundingClientRect();\n const aRect = active.getBoundingClientRect();\n
if (!pRect.height || !aRect.height) return;\n const pad = 12;\n if (aRect.top <
pRect.top + pad) {\n panel.scrollTop = Math.max(0, panel.scrollTop - (pRect.top
+ pad - aRect.top));\n } else if (aRect.bottom > pRect.bottom - pad) {\n
panel.scrollTop += (aRect.bottom - (pRect.bottom - pad));\n }\n }\n\n function
syncFloatingPanelsPosition() {\n const rect =
tier2Row.getBoundingClientRect();\n if (!rect.height) return;\n const shellRect
= appShell.getBoundingClientRect();\n const shellH = shellRect.height > 0 ?
shellRect.height : window.innerHeight;\n const refBottom = shellRect.height > 0
? shellRect.bottom : window.innerHeight;\n const bottomOffset = Math.max(76,
Math.round(refBottom - rect.top + 10));\n
floatingPanelsLayer.style.setProperty('--panels-bottom',
`${bottomOffset}px`);\n\n let safeTop = 0;\n try { safeTop = getSafeAreaTopPx();
} catch (_) {}\n const topMargin = Math.max(safeTop, 12) + 8;\n const maxPanelH
= Math.max(110, Math.floor(shellH - bottomOffset - topMargin));\n
floatingPanelsLayer.style.setProperty('--panel-max-h', `${maxPanelH}px`);\n\n
const rowAnchor = ttsScrubBar || audioDockBtn || tier2Row;\n const rowTop =
rowAnchor ? rowAnchor.getBoundingClientRect().top : rect.top;\n const feedBottom
= Math.max(0, Math.round(refBottom - rowTop));\n if (feedBottom > 0) {\n const
nextFeedBottom = `${feedBottom}px`;\n if
(chatFeed.style.getPropertyValue('--feed-bottom') !== nextFeedBottom) {\n const
wasNearBottom = (chatFeed.scrollHeight - chatFeed.scrollTop -
chatFeed.clientHeight) < 40;\n chatFeed.style.setProperty('--feed-bottom',
nextFeedBottom);\n if (wasNearBottom) {\n chatFeed.scrollTop =
chatFeed.scrollHeight;\n }\n }\n }\n }\n\n /*
=========================================================================\n
FULL-APP UI LOCK DURING MIC RECORDING & TRANSCRIPTION\n
========================================================================= */\n
function applyAppMicLock(mode) {\n state.micState = mode;\n const isRecording =
mode === 'recording';\n const isTranscribing = mode === 'transcribing';\n const
isLocked = isRecording || isTranscribing;\n\n
document.body.classList.toggle('mic-recording', isRecording);\n
document.body.classList.toggle('mic-transcribing', isTranscribing);\n\n
appShell.querySelectorAll('button, input, textarea').forEach((el) => {\n if (el
=== micBtn) {\n el.disabled = isTranscribing;\n if (isTranscribing)
el.setAttribute('aria-disabled', 'true');\n else
el.removeAttribute('aria-disabled');\n return;\n }\n if (el === sendBtn &&
isRecording) {\n el.disabled = false;\n el.removeAttribute('aria-disabled');\n
return;\n }\n el.disabled = isLocked;\n if (isLocked)
el.setAttribute('aria-disabled', 'true');\n else
el.removeAttribute('aria-disabled');\n });\n\n
micBtn.classList.toggle('recording', isRecording);\n
micBtn.classList.toggle('transcribing', isTranscribing);\n\n if (isRecording)
{\n micIconSvg.classList.remove('mic-spinner-svg');\n micIconSvg.innerHTML =
ICONS.micStop;\n micBtn.setAttribute('aria-label', 'Остановить запись');\n
chatInput.style.display = 'none';\n micStatusBar.classList.add('active');\n
recDot.classList.remove('hidden');\n micStatusTimer.style.display = 'inline';\n
micStatusHint.textContent = 'Запись…';\n } else if (isTranscribing) {\n
micIconSvg.classList.add('mic-spinner-svg');\n micIconSvg.innerHTML =
ICONS.micSpinner;\n micBtn.setAttribute('aria-label', 'Транскрибация…');\n
chatInput.style.display = 'none';\n micStatusBar.classList.add('active');\n
recDot.classList.add('hidden');\n micStatusTimer.style.display = 'none';\n
micStatusHint.textContent = state.autoSendAfterTranscribe ? 'Транскрибация и
отправка…' : 'Транскрибация…';\n } else {\n
micIconSvg.classList.remove('mic-spinner-svg');\n micIconSvg.innerHTML =
ICONS.micIdle;\n micBtn.setAttribute('aria-label', 'Микрофон');\n
micStatusBar.classList.remove('active');\n chatInput.style.display = 'block';\n
}\n\n syncTtsSamplingSlidersDisabledState();\n
syncFishControlsDisabledState();\n if (typeof syncDevToolsDisabledState ===
'function') syncDevToolsDisabledState();\n if (typeof deleteVoicePresetBtn !==
'undefined' && deleteVoicePresetBtn) {\n deleteVoicePresetBtn.disabled =
isLocked || !Array.isArray(state.voicePresets) || state.voicePresets.length
<= 1;\n }\n updateComposerLayout();\n syncSendButton();\n }\n\n /*
=========================================================================\n iOS
VISUAL VIEWPORT KEYBOARD ANCHORING\n Anchor bottomDock & floatingPanelsLayer
strictly inside appShell (position: absolute)\n so iOS Safari PWA keyboard
animations can never hide the composer behind the keyboard.\n
========================================================================= */\n
bottomDock.style.position = 'absolute';\n bottomDock.style.left = '0px';\n
bottomDock.style.right = '0px';\n bottomDock.style.bottom = '0px';\n
floatingPanelsLayer.style.position = 'absolute';\n
floatingPanelsLayer.style.inset = '0px';\n\n const safeTopProbe =
document.createElement('div');\n safeTopProbe.style.cssText =
'position:fixed;top:0;left:0;width:0;height:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none;';\n
document.body.appendChild(safeTopProbe);\n\n function getSafeAreaTopPx() {\n
const pt = parseFloat(window.getComputedStyle(safeTopProbe).paddingTop);\n
return Number.isFinite(pt) ? Math.round(pt) : 0;\n }\n\n function
isStandalonePwa() {\n return Boolean(\n window.navigator.standalone === true
||\n (window.matchMedia && window.matchMedia('(display-mode:
standalone)').matches)\n );\n }\n\n let baseViewportHeight = Math.max(\n
window.innerHeight || 0,\n window.visualViewport ?
Math.round(window.visualViewport.height) : 0\n );\n let viewportSyncTimers =
[];\n let lastViewportLayoutKey = '';\n\n function syncViewport() {\n const vv =
window.visualViewport;\n const vh = vv ? Math.round(vv.height) :
window.innerHeight;\n const vTop = vv ? Math.max(0, Math.round(vv.offsetTop))
: 0;\n\n if (!isEditableTarget(document.activeElement) && vh >
baseViewportHeight) {\n baseViewportHeight = vh;\n }\n\n const kbDelta =
Math.max(window.innerHeight - vh, baseViewportHeight - vh);\n const isKbOpen =
kbDelta > 120;\n document.documentElement.classList.toggle('kb-open',
isKbOpen);\n\n if (isKbOpen) {\n const nextKey = `kb:${vTop}:${vh}`;\n if
(lastViewportLayoutKey !== nextKey) {\n lastViewportLayoutKey = nextKey;\n
document.documentElement.style.height = '';\n document.body.style.height = '';\n
appShell.style.position = 'fixed';\n appShell.style.bottom = 'auto';\n
appShell.style.top = `${vTop}px`;\n appShell.style.height = `${vh}px`;\n
bottomDock.style.bottom = '0px';\n bottomDock.style.paddingBottom = '8px';\n }\n
} else {\n const sw = window.screen ? Math.round(window.screen.width) : 0;\n
const sh = window.screen ? Math.round(window.screen.height) : 0;\n const
isLandscape = window.innerWidth > window.innerHeight;\n const screenW =
isLandscape ? Math.max(sw, sh) : Math.min(sw, sh);\n const screenH = isLandscape
? Math.min(sw, sh) : Math.max(sw, sh);\n const widthMatchesScreen = screenW > 0
&& Math.abs(window.innerWidth - screenW) <= 4;\n const safeTop =
getSafeAreaTopPx();\n const deficit = screenH - vh;\n\n // Non-oscillating
full-screen lock for iOS Standalone PWA (black-translucent +
viewport-fit=cover):\n // Keeps screenH both when deficit === safeTop (cold
launch) and when deficit === 0 (after expansion).\n const shouldFillStandalone
=\n isStandalonePwa() &&\n widthMatchesScreen &&\n safeTop >= 20 &&\n screenH
> 0 &&\n deficit >= 0 &&\n deficit <= safeTop + 20;\n\n if
(shouldFillStandalone) {\n const nextKey = `standalone:${screenH}`;\n if
(lastViewportLayoutKey !== nextKey) {\n lastViewportLayoutKey = nextKey;\n
document.documentElement.style.height = `${screenH}px`;\n
document.body.style.height = `${screenH}px`;\n appShell.style.position =
'fixed';\n appShell.style.top = '0px';\n appShell.style.bottom = 'auto';\n
appShell.style.height = `${screenH}px`;\n bottomDock.style.bottom = '0px';\n
bottomDock.style.paddingBottom = '';\n }\n } else {\n const nextKey =
'full:auto';\n if (lastViewportLayoutKey !== nextKey) {\n lastViewportLayoutKey
= nextKey;\n document.documentElement.style.height = '';\n
document.body.style.height = '';\n appShell.style.position = 'fixed';\n
appShell.style.top = '0px';\n appShell.style.bottom = '0px';\n
appShell.style.height = 'auto';\n bottomDock.style.bottom = '0px';\n
bottomDock.style.paddingBottom = '';\n }\n }\n }\n\n
syncFloatingPanelsPosition();\n scrollFocusedInputInsidePanel();\n
updateScrollBottomBtn();\n }\n\n function scheduleViewportSync() {\n
viewportSyncTimers.forEach((t) => clearTimeout(t));\n viewportSyncTimers = [];\n
syncViewport();\n requestAnimationFrame(syncViewport);\n
[60, 180, 340, 520].forEach((ms) => {\n
viewportSyncTimers.push(setTimeout(syncViewport, ms));\n });\n }\n\n if
(window.visualViewport) {\n window.visualViewport.addEventListener('resize',
syncViewport);\n window.visualViewport.addEventListener('scroll',
syncViewport);\n }\n\n document.addEventListener('focusin', (e) => {\n if
(!isEditableTarget(e.target)) return;\n scheduleViewportSync();\n const
inSlidePanel = Boolean(e.target && e.target.closest &&
e.target.closest('.slide-panel'));\n if (e.target === chatInput || inSlidePanel)
{\n setTimeout(() => {\n if (window.scrollY !== 0) {\n try {
window.scrollTo(0, 0); } catch (_) {}\n }\n syncViewport();\n
scrollFocusedInputInsidePanel();\n }, 120);\n }\n });\n\n
document.addEventListener('focusout', (e) => {\n if
(!isEditableTarget(e.target)) return;\n setTimeout(() => {\n if
(!isEditableTarget(document.activeElement)) {\n try { window.scrollTo(0, 0); }
catch (_) {}\n }\n scheduleViewportSync();\n }, 80);\n });\n\n
window.addEventListener('orientationchange', () => {\n baseViewportHeight = 0;\n
lastViewportLayoutKey = '';\n scheduleViewportSync();\n });\n\n /*
=========================================================================\n
SCROLL-TO-BOTTOM FLOATING BUTTON VISIBILITY\n
========================================================================= */\n
function updateScrollBottomBtn() {\n const distFromBottom =
chatFeed.scrollHeight - chatFeed.scrollTop - chatFeed.clientHeight;\n const
shouldShow =\n distFromBottom > 70 &&\n !state.activeBottomPanel &&\n
state.micState === 'idle';\n scrollBottomBtn.classList.toggle('visible',
shouldShow);\n }\n\n chatFeed.addEventListener('scroll', updateScrollBottomBtn,
{ passive: true });\n scrollBottomBtn.addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n chatFeed.scrollTo({ top:
chatFeed.scrollHeight, behavior: 'smooth' });\n });\n\n /*
=========================================================================\n
COMPOSER AUTO-EXPAND / AUTO-COLLAPSE + CLEAR (×) BUTTON\n
========================================================================= */\n
function getAvailSingleWidth() {\n const capW = composerCapsule.clientWidth;\n
if (!capW) return 100;\n const btnW = (sendBtn && sendBtn.offsetWidth) || 59;\n
return Math.max(44, capW - 24 - (btnW * 3) - 24 - 28);\n }\n\n function
measureTextSingleLine(text) {\n if (!measureCtx || !text) return 0;\n const cs =
window.getComputedStyle(chatInput);\n const weight = cs.fontWeight || '400';\n
const size = cs.fontSize || '18px';\n const family = cs.fontFamily || '\"Google
Sans\", \"Inter\", -apple-system, BlinkMacSystemFont, sans-serif';\n
measureCtx.font = `${weight} ${size} ${family}`;\n return
measureCtx.measureText(text).width + 6;\n }\n\n function updateComposerLayout()
{\n const isMicActive = state.micState !== 'idle';\n const hasAnyText =
!isMicActive && chatInput.value.length > 0;\n
composerInputWrap.classList.toggle('has-text', hasAnyText);\n\n if (!hasAnyText)
{\n composerCapsule.classList.remove('is-expanded');\n state.isExpanded =
false;\n chatInput.style.height = '';\n syncFloatingPanelsPosition();\n
return;\n }\n\n const val = chatInput.value;\n const hasNewline =
val.includes('\\n');\n const availSingleWidth = getAvailSingleWidth();\n const
measuredWidth = hasNewline ? Infinity : measureTextSingleLine(val);\n const
threshold = state.isExpanded ? (availSingleWidth - 18) : (availSingleWidth
- 4);\n\n if (!hasNewline && measuredWidth <= threshold) {\n
composerCapsule.classList.remove('is-expanded');\n state.isExpanded = false;\n
chatInput.style.height = '';\n syncFloatingPanelsPosition();\n return;\n }\n\n
composerCapsule.classList.add('is-expanded');\n state.isExpanded = true;\n
chatInput.style.height = 'auto';\n const targetHeight =
Math.min(chatInput.scrollHeight, 156);\n chatInput.style.height =
`${Math.max(25, targetHeight)}px`;\n syncFloatingPanelsPosition();\n }\n\n
clearInputBtn.addEventListener('pointerdown', (e) => {\n if (state.micState !==
'idle') return;\n e.preventDefault();\n });\n\n
clearInputBtn.addEventListener('click', () => {\n if (state.micState !== 'idle')
return;\n chatInput.value = '';\n updateComposerLayout();\n syncSendButton();\n
chatInput.focus();\n });\n\n window.addEventListener('resize', () => {\n
updateComposerLayout();\n syncFloatingPanelsPosition();\n
updateScrollBottomBtn();\n });\n if (document.fonts && document.fonts.ready) {\n
document.fonts.ready.then(() => {\n updateComposerLayout();\n
syncFloatingPanelsPosition();\n });\n }\n\n /*
=========================================================================\n 1.
HEADER SYNC (OMITS REASONING LEVEL WHEN \"None\")\n
========================================================================= */\n
function syncHeaderUI() {\n const curModel = getCurrentModelObj();\n
modelBtnLabel.textContent = curModel ? curModel.label : state.modelLabel;\n\n
const availableLevels = getAvailableThinkingLevels(curModel);\n if
(state.thinking === 'none' || availableLevels.length <= 1 &&
availableLevels[0].id === 'none') {\n thinkingBtnLabel.textContent = '';\n
thinkingBtnLabel.classList.add('hidden');\n } else {\n const thinkObj =
availableLevels.find((t) => t.id === state.thinking) ||
availableLevels[availableLevels.length - 1];\n thinkingBtnLabel.textContent =
thinkObj ? thinkObj.label : '';\n thinkingBtnLabel.classList.toggle('hidden',
!thinkObj || thinkObj.id === 'none');\n }\n }\n\n /*
=========================================================================\n 4.
DECOUPLED BOTTOM OVERLAY PANELS — SINGLE-PASS ZERO FLICKER\n
========================================================================= */\n
function aggregateUsage24h() {\n pruneUsageLog24h();\n const byKey =
Object.create(null);\n let totalCost24h = 0;\n let totalFreeReqs24h = 0;\n\n
(state.usageLog || []).forEach((e) => {\n if (!e || !e.modelId) return;\n const
type = e.type || 'chat';\n const k = `${type}:${e.modelId}`;\n if (!byKey[k])
{\n byKey[k] = {\n type,\n modelId: e.modelId,\n modelLabel: e.modelLabel ||
e.modelId,\n requests: 0,\n tokens: 0,\n promptTokens: 0,\n cachedTokens: 0,\n
chars: 0,\n seconds: 0,\n cost: 0,\n isFree: Boolean(e.isFree ||
String(e.modelId).endsWith(':free'))\n };\n }\n const bucket = byKey[k];\n
bucket.requests += 1;\n bucket.tokens += Number(e.tokens) || 0;\n
bucket.promptTokens += Number(e.promptTokens) || 0;\n bucket.cachedTokens +=
Number(e.cachedTokens) || 0;\n bucket.chars += Number(e.chars) || 0;\n
bucket.seconds += Number(e.seconds) || 0;\n bucket.cost += Number(e.cost)
|| 0;\n totalCost24h += Number(e.cost) || 0;\n if (bucket.isFree)
totalFreeReqs24h += 1;\n });\n\n return { byKey, totalCost24h, totalFreeReqs24h
};\n }\n\n function renderStatsPanelContent() {\n if (!statsPanel) return;\n
const { byKey, totalCost24h, totalFreeReqs24h } = aggregateUsage24h();\n const
hasOrKey = Boolean((state.apiKeys.openrouter || '').trim());\n const accBal =
getAccountDisplayBalance();\n const freeLimit = getDailyFreeQuotaLimit();\n
const globalRst = getResetCountdownHHMM();\n\n // Key spend limit sub-line (only
if limited key like $4)\n let keyLimitSubHtml = '';\n if (state.keyInfo.limit
!== null && state.keyInfo.limitRemaining !== null) {\n keyLimitSubHtml = `<div
class=\"stats-balance-lbl\" style=\"margin-top:2px;\">Лимит ключа:
$${formatUsd3(state.keyInfo.limitRemaining)} /
$${formatUsd3(state.keyInfo.limit)}</div>`;\n } else if (!hasOrKey) {\n
keyLimitSubHtml = '<div class=\"stats-balance-lbl\"
style=\"margin-top:2px;\">Вставьте OpenRouter Key</div>';\n } else if
(state.balanceError) {\n keyLimitSubHtml = `<div class=\"stats-balance-lbl\"
style=\"margin-top:2px;color:#f2b8bc;\">${escapeHtml(state.balanceError)}</div>`;\n
}\n\n // 24h spend: prefer real local sum; if OpenRouter reports higher daily
usage on the key, show it as subtle hint\n const dailySpendText =
`$${formatUsd3(totalCost24h)}`;\n const apiDailyHint =\n typeof
state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h
+ 0.0005\n ? `<div class=\"stats-balance-lbl\" style=\"font-size:11px;\">API
день: $${formatUsd3(state.keyInfo.usageDaily)}</div>`\n : '';\n\n // Build full
list of ALL models in selectors (Chat Gemini, TTS, STT)\n const chatRows = [];\n
const seenChatIds = new Set();\n (state.chatModels || []).forEach((m) => {\n
seenChatIds.add(m.id);\n const u = byKey[`chat:${m.id}`] || { requests: 0,
tokens: 0, promptTokens: 0, cachedTokens: 0, cost: 0, isFree: Boolean(m.isFree)
};\n chatRows.push({\n id: m.id,\n label: m.label,\n isFree: Boolean(m.isFree ||
m.id.endsWith(':free')),\n requests: u.requests,\n tokens: u.tokens,\n
promptTokens: u.promptTokens || 0,\n cachedTokens: u.cachedTokens || 0,\n cost:
u.cost\n });\n });\n // Include any chat model used in last 24h that isn't
currently in chatModels\n Object.values(byKey).forEach((u) => {\n if (u.type ===
'chat' && !seenChatIds.has(u.modelId)) {\n chatRows.push({\n id: u.modelId,\n
label: u.modelLabel || u.modelId,\n isFree: u.isFree,\n requests: u.requests,\n
tokens: u.tokens,\n promptTokens: u.promptTokens || 0,\n cachedTokens:
u.cachedTokens || 0,\n cost: u.cost\n });\n }\n });\n\n // Sort active (used
in 24h) models to top of Chat list, preserving selector order within each
group\n chatRows.sort((a, b) => {\n const aUsed = a.requests > 0 || a.tokens > 0
|| a.cost > 0 ? 1 : 0;\n const bUsed = b.requests > 0 || b.tokens > 0 || b.cost
> 0 ? 1 : 0;\n return bUsed - aUsed;\n });\n\n const ttsRows =
TTS_MODELS.map((t) => {\n const u = byKey[`tts:${t.id}`] || { requests: 0,
chars: 0, cost: 0 };\n return {\n id: t.id,\n label: t.name,\n isFree:
Boolean(t.isFree || String(t.id).endsWith(':free')),\n requests: u.requests,\n
chars: u.chars,\n cost: u.cost\n };\n });\n\n const sttRows = STT_MODELS.map((s)
=> {\n const u = byKey[`stt:${s.id}`] || { requests: 0, seconds: 0, cost: 0 };\n
return {\n id: s.id,\n label: s.name,\n requests: u.requests,\n seconds:
u.seconds,\n cost: u.cost\n };\n });\n\n const sectionHead = (title) =>\n `<div
style=\"font-size:11px;font-weight:500;letter-spacing:0.04em;text-transform:uppercase;color:var(--text-meta);padding-top:4px;\">${title}</div>`;\n\n
let tableHtml = '';\n\n tableHtml += sectionHead('Chat · Gemini (24ч)');\n
chatRows.forEach((r) => {\n const isUsed = r.requests > 0 || r.tokens > 0 ||
r.cost > 0;\n const dimStyle = isUsed ? '' : 'opacity:0.55;';\n let subText =
'';\n let valText = '';\n\n if (r.isFree) {\n const mRl = state.modelRateLimits
&& state.modelRateLimits[r.id];\n const mLimit = mRl && typeof mRl.limit ===
'number' && mRl.limit > 0 ? mRl.limit : freeLimit;\n const mUsed =\n mRl &&
typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit
>= mRl.remaining\n ? Math.max(r.requests, mRl.limit - mRl.remaining)\n :
r.requests;\n const mRst = getResetCountdownHHMM(mRl ? mRl.resetMs : null);\n
subText = `Q ${mUsed}/${mLimit}, RST in ${mRst}`;\n valText = r.tokens > 0 ?
`${formatCompactInt(r.tokens)} tok` : '0';\n } else {\n if (r.tokens > 0 &&
r.cachedTokens > 0 && r.promptTokens > 0) {\n const hitPct = Math.min(100,
Math.round((r.cachedTokens / r.promptTokens) * 100));\n subText =
`${formatCompactInt(r.tokens)} tok · кэш ${hitPct}%`;\n } else {\n subText =
r.tokens > 0 ? `${formatCompactInt(r.tokens)} tok` : '0 tok';\n }\n valText =
r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000';\n }\n\n tableHtml += `\n <div
class=\"stats-row\" style=\"${dimStyle}\">\n <div style=\"min-width:0;\">\n <div
class=\"stats-row-name\">${escapeHtml(r.label)}</div>\n <div
class=\"stats-row-sub\">${escapeHtml(subText)}</div>\n </div>\n <div
class=\"stats-row-val\">${escapeHtml(valText)}</div>\n </div>`;\n });\n\n
tableHtml += sectionHead('TTS · Озвучка (24ч)');\n ttsRows.forEach((r) => {\n
const isUsed = r.requests > 0 || r.chars > 0 || r.cost > 0;\n const dimStyle =
isUsed ? '' : 'opacity:0.55;';\n const subText = r.isFree\n ? (r.requests > 0 ?
`${formatCompactInt(r.chars)} симв · ${r.requests} зап.` : '0 зап.')\n :
(r.chars > 0 ? `${formatCompactInt(r.chars)} симв` : '0 симв');\n const valText
= r.isFree\n ? 'Free'\n : (r.cost > 0 ? `$${formatUsd3(r.cost)}` : '$0.000');\n
tableHtml += `\n <div class=\"stats-row\" style=\"${dimStyle}\">\n <div
style=\"min-width:0;\">\n <div
class=\"stats-row-name\">${escapeHtml(r.label)}</div>\n <div
class=\"stats-row-sub\">${escapeHtml(subText)}</div>\n </div>\n <div
class=\"stats-row-val\">${escapeHtml(valText)}</div>\n </div>`;\n });\n\n
tableHtml += sectionHead('STT · Микрофон (24ч)');\n sttRows.forEach((r) => {\n
const isUsed = r.requests > 0 || r.seconds > 0 || r.cost > 0;\n const dimStyle =
isUsed ? '' : 'opacity:0.55;';\n const subText = r.seconds > 0 ?
`${formatCompactInt(r.seconds)} сек` : '0 сек';\n const valText = r.cost > 0 ?
`$${formatUsd3(r.cost)}` : '$0.000';\n tableHtml += `\n <div class=\"stats-row\"
style=\"${dimStyle}\">\n <div style=\"min-width:0;\">\n <div
class=\"stats-row-name\">${escapeHtml(r.label)}</div>\n <div
class=\"stats-row-sub\">${escapeHtml(subText)}</div>\n </div>\n <div
class=\"stats-row-val\">${escapeHtml(valText)}</div>\n </div>`;\n });\n\n
statsPanel.innerHTML = `\n <div class=\"stats-card\">\n <div
class=\"stats-top-row\">\n <div style=\"min-width:0;\">\n <div
class=\"stats-balance-lbl\">Баланс OpenRouter</div>\n <div
class=\"stats-balance-val\">${accBal !== null ? `$${formatUsd3(accBal)}` :
'$0.000'}</div>\n ${keyLimitSubHtml}\n </div>\n <div
style=\"text-align:right;flex-shrink:0;\">\n <div
style=\"display:flex;align-items:center;justify-content:flex-end;gap:6px;\">\n
<span class=\"stats-balance-lbl\">За 24ч</span>\n <button
class=\"mdd-refresh-btn\" id=\"statsRefreshBtn\" type=\"button\"
${state.balanceLoading ? 'disabled' : ''}>${state.balanceLoading ? '…' :
'↻'}</button>\n </div>\n <div
style=\"font-size:15px;font-weight:500;color:var(--menu-active-text);margin-top:2px;\">${dailySpendText}</div>\n
${apiDailyHint}\n </div>\n </div>\n\n <div class=\"stats-quota-box\">\n <span
style=\"color:var(--text-level);\">Free (:free)</span>\n <span
style=\"color:var(--menu-active-text);font-weight:500;\">Q
${totalFreeReqs24h}/${freeLimit}, RST in ${globalRst}</span>\n </div>\n\n <div
class=\"stats-table stats-table-scroll\">\n ${tableHtml}\n </div>\n </div>`;\n\n
const refreshBtn = document.getElementById('statsRefreshBtn');\n if (refreshBtn)
{\n refreshBtn.addEventListener('click', (e) => {\n e.stopPropagation();\n
fetchOpenRouterBalance(true);\n });\n }\n }\n\n function
setBottomPanel(nextPanel) {\n if (state.micState !== 'idle' && nextPanel !==
null) return;\n\n if (state.openPopover) {\n closePopover();\n }\n\n
state.activeBottomPanel = nextPanel;\n\n if (nextPanel !== null) {\n
syncFloatingPanelsPosition();\n }\n\n const isAudio = nextPanel === 'audio';\n
const isPersona = nextPanel === 'persona';\n\n
audioPanel.classList.toggle('open', isAudio);\n
personaPanel.classList.toggle('open', isPersona);\n
dockScrim.classList.toggle('visible', nextPanel !== null);\n\n
audioDockBtn.classList.toggle('is-active', isAudio);\n
personaDockBtn.classList.toggle('is-active', isPersona);\n\n
updateScrollBottomBtn();\n }\n\n function toggleBottomPanel(panelName) {\n if
(state.micState !== 'idle') return;\n const wasOpen = state.activeBottomPanel
=== panelName;\n setBottomPanel(wasOpen ? null : panelName);\n }\n\n
audioDockBtn.addEventListener('click', () => toggleBottomPanel('audio'));\n
personaDockBtn.addEventListener('click', () => toggleBottomPanel('persona'));\n
dockScrim.addEventListener('click', () => setBottomPanel(null));\n\n /*
=========================================================================\n 2.
POPOVERS: DYNAMIC GEMINI MODELS, PER-MODEL THINKING, FLEX, AUDIO, •••\n
========================================================================= */\n
function getTopSafeInsetPx() {\n const hdr =
document.getElementById('topHeader');\n if (hdr) {\n const pt =
parseFloat(window.getComputedStyle(hdr).paddingTop);\n if (Number.isFinite(pt)
&& pt > 0) return pt;\n }\n return 12;\n }\n\n function closePopover() {\n
state.openPopover = null;\n state.openInfoMsgId = null;\n
popoverMenu.style.maxHeight = '';\n popoverMenu.classList.remove('open',
'drop-up', 'gemini-model-menu', 'selector-menu', 'info-popover');\n
popoverBackdrop.classList.remove('visible');\n
document.querySelectorAll('.gemini-model-trigger.open, .panel-select-btn.open,
.voice-preset-select-btn.open, .msg-icon-btn.info-open').forEach((el) => {\n
el.classList.remove('open', 'info-open');\n });\n }\n\n function
positionPopover(anchorEl, opts = {}) {\n const {\n align = 'left',\n dropUp =
false,\n autoFlip = false,\n matchWidth = false,\n fixedWidth = null\n } =
opts;\n\n const shellRect = appShell.getBoundingClientRect();\n const rect =
anchorEl.getBoundingClientRect();\n\n const gap = 8;\n const topSafe =
Math.max(12, Math.ceil(getTopSafeInsetPx()) + 6);\n const bottomSafe = 16;\n\n
const spaceAbove = Math.max(96, Math.floor(rect.top - shellRect.top - topSafe -
gap));\n const spaceBelow = Math.max(96, Math.floor(shellRect.bottom -
rect.bottom - bottomSafe - gap));\n\n popoverMenu.style.top = 'auto';\n
popoverMenu.style.bottom = 'auto';\n popoverMenu.style.left = 'auto';\n
popoverMenu.style.right = 'auto';\n popoverMenu.style.maxHeight = '';\n
popoverMenu.style.overscrollBehavior = 'contain';\n popoverMenu.style.width =
fixedWidth ? `${fixedWidth}px` : (matchWidth ? `${Math.max(rect.width, 210)}px`
: 'auto');\n\n const naturalH = popoverMenu.scrollHeight ||
popoverMenu.offsetHeight || 160;\n const measuredW = fixedWidth ||
popoverMenu.offsetWidth || 240;\n\n let shouldDropUp = dropUp;\n if (autoFlip)
{\n if (spaceBelow < naturalH + 10 && spaceAbove > spaceBelow) {\n shouldDropUp
= true;\n }\n } else if (shouldDropUp && spaceAbove < 140 && spaceBelow >
spaceAbove) {\n shouldDropUp = false;\n }\n\n const availH = shouldDropUp ?
spaceAbove : spaceBelow;\n popoverMenu.style.maxHeight = `${availH}px`;\n\n if
(shouldDropUp) {\n popoverMenu.classList.add('drop-up');\n const bottomOffset =
Math.round(shellRect.bottom - rect.top + gap);\n popoverMenu.style.bottom =
`${bottomOffset}px`;\n } else {\n popoverMenu.classList.remove('drop-up');\n
popoverMenu.style.top = `${Math.round(rect.bottom - shellRect.top + gap)}px`;\n
}\n\n if (align === 'center') {\n const leftOffset = Math.max(10,
Math.round((shellRect.width - measuredW) / 2));\n popoverMenu.style.left =
`${leftOffset}px`;\n } else if (align === 'right') {\n const rightOffset =
Math.max(10, Math.round(shellRect.right - rect.right));\n
popoverMenu.style.right = `${rightOffset}px`;\n } else {\n let leftOffset =
rect.left - shellRect.left;\n const maxLeft = shellRect.width - measuredW
- 10;\n leftOffset = Math.max(10, Math.min(Math.round(leftOffset), Math.max(10,
Math.round(maxLeft))));\n popoverMenu.style.left = `${leftOffset}px`;\n }\n
}\n\n function renderModelDropdownContent() {\n const curModel =
getCurrentModelObj();\n const availableLevels =
getAvailableThinkingLevels(curModel);\n const hasThinkingControl =
availableLevels.length > 1;\n const thinkObj = availableLevels.find((t) => t.id
=== state.thinking) || availableLevels[0];\n\n const flexAvailable =
Boolean(curModel && curModel.supportsFlex);\n const flexOn = flexAvailable &&
state.flexEnabled;\n const flexClass = !flexAvailable ? 'is-disabled' : (flexOn
? 'is-on' : '');\n const flexText = !flexAvailable ? 'Flex : N/A' : (flexOn ?
'Flex : On' : 'Flex : Off');\n\n let statusText = '';\n if (state.modelsLoading)
{\n statusText = 'Загрузка Gemini…';\n } else if (state.modelsError) {\n
statusText = state.modelsError;\n } else {\n statusText = `Gemini ·
${state.chatModels.length}`;\n }\n\n let html = '<div class=\"mdd-list\">';\n\n
html += `\n <div class=\"mdd-status-row\">\n
<span>${escapeHtml(statusText)}</span>\n <button class=\"mdd-refresh-btn\"
id=\"mddRefreshModelsBtn\" type=\"button\" ${state.modelsLoading ? 'disabled' :
''}>Обновить</button>\n </div>`;\n\n state.chatModels.forEach((m) => {\n const
sel = state.modelId === m.id ? 'selected' : '';\n html += `\n <button
class=\"model-opt ${sel}\" data-select-model=\"${escapeHtml(m.id)}\"
title=\"${escapeHtml(m.id)}\">\n <span>${escapeHtml(m.label)}</span>\n
${ICONS.mddCheck}\n </button>`;\n });\n\n /* Unified #15161a container for
Thinking header AND model-specific options */\n const thinkExpanded =
hasThinkingControl && state.modelThinkingExpanded;\n html += `\n <div
class=\"mdd-thinking-group\">\n <button class=\"mdd-thinking-btn ${thinkExpanded
? 'expanded' : ''} ${!hasThinkingControl ? 'is-disabled' : ''}\"
id=\"mddThinkingToggle\" aria-expanded=\"${thinkExpanded}\"
${!hasThinkingControl ? 'aria-disabled=\"true\"' : ''}>\n <span
class=\"mdd-thinking-chev\">${ICONS.chevronRight}</span>\n <span>Thinking
level</span>\n <span
class=\"mdd-thinking-current\">${escapeHtml(hasThinkingControl ? thinkObj.label
: 'Off')}</span>\n </button>\n <div class=\"mdd-thinking-panel ${thinkExpanded ?
'expanded' : ''}\" id=\"mddThinkingPanel\">\n <div
class=\"mdd-thinking-inner\">\n <div class=\"mdd-thinking-list\">`;\n\n
availableLevels.forEach((t) => {\n const sel = state.thinking === t.id ?
'selected' : '';\n html += `\n <button class=\"mdd-think-opt ${sel}\"
data-select-think=\"${t.id}\">\n <span>${t.label}</span>\n ${ICONS.mddCheck}\n
</button>`;\n });\n\n html += `\n </div>\n </div>\n </div>\n </div>`;\n\n /*
Flat Flex row directly on #1e1f24 below Thinking container */\n html += `\n
<button class=\"mdd-flex-item ${flexClass}\" id=\"mddFlexToggle\"
role=\"switch\" aria-checked=\"${flexOn}\" ${!flexAvailable ?
'aria-disabled=\"true\"' : ''}>\n <span class=\"mdd-flex-left\">\n <span
class=\"mdd-flex-icon\" aria-hidden=\"true\">${ICONS.flexBolt}</span>\n
<span>${flexText}</span>\n </span>\n ${flexOn ? ICONS.mddCheck : ''}\n
</button>`;\n\n html += '</div>';\n popoverMenu.innerHTML = html;\n\n const
refreshBtn = document.getElementById('mddRefreshModelsBtn');\n if (refreshBtn)
{\n refreshBtn.addEventListener('click', (e) => {\n e.stopPropagation();\n
fetchGeminiModelsFromOpenRouter(true);\n });\n }\n\n
popoverMenu.querySelectorAll('[data-select-model]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n const found = state.chatModels.find((m)
=> m.id === btn.dataset.selectModel);\n if (!found) return;\n
applySelectedModel(found, true);\n closePopover();\n });\n });\n\n const
thinkBtn = document.getElementById('mddThinkingToggle');\n const thinkPanel =
document.getElementById('mddThinkingPanel');\n if (thinkBtn &&
hasThinkingControl) {\n thinkBtn.addEventListener('click', () => {\n
state.modelThinkingExpanded = !state.modelThinkingExpanded;\n
thinkBtn.classList.toggle('expanded', state.modelThinkingExpanded);\n
thinkBtn.setAttribute('aria-expanded', String(state.modelThinkingExpanded));\n
thinkPanel.classList.toggle('expanded', state.modelThinkingExpanded);\n });\n
}\n\n popoverMenu.querySelectorAll('[data-select-think]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n state.thinking =
btn.dataset.selectThink;\n syncHeaderUI();\n persistSettings();\n
renderModelDropdownContent();\n });\n });\n\n const flexBtn =
document.getElementById('mddFlexToggle');\n if (flexBtn) {\n
flexBtn.addEventListener('click', () => {\n if (!flexAvailable) return;\n
state.flexEnabled = !state.flexEnabled;\n persistSettings();\n
renderModelDropdownContent();\n });\n }\n }\n\n function openPopover(type,
anchorEl, payload = null) {\n if (state.micState !== 'idle') return;\n\n if
(type === 'info' && state.openPopover === 'info' && state.openInfoMsgId ===
payload.id) {\n closePopover();\n return;\n }\n if (type !== 'info' &&
state.openPopover === type) {\n closePopover();\n return;\n }\n\n if (type ===
'model' || type === 'info') {\n setBottomPanel(null);\n }\n\n closePopover();\n
state.openPopover = type;\n\n if (type === 'model') {\n
state.modelThinkingExpanded = false;\n anchorEl.classList.add('open');\n
popoverMenu.classList.add('gemini-model-menu');\n
renderModelDropdownContent();\n positionPopover(anchorEl, { align: 'center',
fixedWidth: 268 });\n }\n\n if (type === 'voicePreset') {\n
anchorEl.classList.add('open');\n popoverMenu.classList.add('selector-menu');\n
const list = Array.isArray(state.voicePresets) ? state.voicePresets : [];\n let
html = '<div class=\"mdd-list\">';\n list.forEach((p) => {\n const sel = p.id
=== state.activeVoicePresetId ? 'selected' : '';\n html += `\n <button
class=\"model-opt ${sel}\" data-select-vpreset=\"${escapeHtml(p.id)}\">\n
<span>${escapeHtml(p.name || 'Voice')}</span>\n ${ICONS.mddCheck}\n
</button>`;\n });\n html += '</div>';\n popoverMenu.innerHTML = html;\n
positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true
});\n\n popoverMenu.querySelectorAll('[data-select-vpreset]').forEach((btn) =>
{\n btn.addEventListener('click', () => {\n
selectVoicePresetById(btn.dataset.selectVpreset);\n closePopover();\n });\n
});\n }\n\n if (type === 'tts') {\n anchorEl.classList.add('open');\n
popoverMenu.classList.add('selector-menu');\n let html = '<div
class=\"mdd-list\">';\n TTS_MODELS.forEach((t) => {\n const sel = state.ttsId
=== t.id ? 'selected' : '';\n html += `\n <button class=\"model-opt ${sel}\"
data-select-tts=\"${escapeHtml(t.id)}\">\n <span>${escapeHtml(t.name)}</span>\n
${ICONS.mddCheck}\n </button>`;\n });\n html += '</div>';\n
popoverMenu.innerHTML = html;\n positionPopover(anchorEl, { align: 'left',
dropUp: true, matchWidth: true });\n\n
popoverMenu.querySelectorAll('[data-select-tts]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n const prevTts = state.ttsId;\n
state.ttsId = btn.dataset.selectTts;\n if (prevTts !== state.ttsId) {\n const
prevCaps = getTtsModelCaps(prevTts);\n const caps =
getTtsModelCaps(state.ttsId);\n if (caps.temperature.supported) {\n const curT =
Number(state.voiceDraft.temperature);\n const useDefaultT =
!prevCaps.temperature.supported || !Number.isFinite(curT) || Math.abs(curT -
prevCaps.temperature.default) < 0.001;\n state.voiceDraft.temperature =
useDefaultT ? caps.temperature.default : clampTtsTemperature(curT,
state.ttsId);\n }\n if (caps.topP.supported) {\n const curP =
Number(state.voiceDraft.topP);\n const useDefaultP = !prevCaps.topP.supported ||
!Number.isFinite(curP) || Math.abs(curP - prevCaps.topP.default) < 0.001;\n
state.voiceDraft.topP = useDefaultP ? caps.topP.default : clampTtsTopP(curP,
state.ttsId);\n }\n if (caps.topK.supported) {\n const curK =
Number(state.voiceDraft.topK);\n const useDefaultK = !prevCaps.topK.supported ||
!Number.isFinite(curK) || Math.abs(curK - prevCaps.topK.default) < 0.001;\n
state.voiceDraft.topK = useDefaultK ? caps.topK.default : clampTtsTopK(curK,
state.ttsId);\n }\n }\n ensureValidVoiceForCurrentTts();\n syncAudioPanelUI();\n
syncFloatingPanelsPosition();\n persistSettings();\n closePopover();\n });\n
});\n }\n\n if (type === 'voice') {\n anchorEl.classList.add('open');\n
popoverMenu.classList.add('selector-menu');\n const voices =
getVoicesForTtsModel(state.ttsId);\n const currentVoice =
state.voiceDraft.voice;\n let html = '<div class=\"mdd-list\">';\n
voices.forEach((v) => {\n const sel = currentVoice === v.id || currentVoice ===
v.name ? 'selected' : '';\n html += `\n <button class=\"model-opt ${sel}\"
data-select-voice=\"${escapeHtml(v.id)}\">\n
<span>${escapeHtml(v.name)}</span>\n ${ICONS.mddCheck}\n </button>`;\n });\n
html += '</div>';\n popoverMenu.innerHTML = html;\n positionPopover(anchorEl, {
align: 'left', dropUp: true, matchWidth: true });\n\n
popoverMenu.querySelectorAll('[data-select-voice]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n state.voiceDraft.voice =
btn.dataset.selectVoice;\n syncAudioPanelUI();\n closePopover();\n });\n });\n
}\n\n if (type === 'stt') {\n anchorEl.classList.add('open');\n
popoverMenu.classList.add('selector-menu');\n let html = '<div
class=\"mdd-list\">';\n STT_MODELS.forEach((s) => {\n const sel = state.sttId
=== s.id ? 'selected' : '';\n html += `\n <button class=\"model-opt ${sel}\"
data-select-stt=\"${escapeHtml(s.id)}\">\n <span>${escapeHtml(s.name)}</span>\n
${ICONS.mddCheck}\n </button>`;\n });\n html += '</div>';\n
popoverMenu.innerHTML = html;\n positionPopover(anchorEl, { align: 'left',
dropUp: true, matchWidth: true });\n\n
popoverMenu.querySelectorAll('[data-select-stt]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n state.sttId = btn.dataset.selectStt;\n
syncAudioPanelUI();\n persistSettings();\n closePopover();\n });\n });\n }\n\n
if (type === 'morph') {\n anchorEl.classList.add('open');\n
popoverMenu.classList.add('selector-menu');\n let html = '<div
class=\"mdd-list\">';\n MORPH_MODES.forEach((m) => {\n const sel = state.morphId
=== m.id ? 'selected' : '';\n html += `\n <button class=\"model-opt ${sel}\"
data-select-morph=\"${m.id}\">\n <span>${m.name}</span>\n ${ICONS.mddCheck}\n
</button>`;\n });\n html += '</div>';\n popoverMenu.innerHTML = html;\n
positionPopover(anchorEl, { align: 'left', dropUp: true, matchWidth: true
});\n\n popoverMenu.querySelectorAll('[data-select-morph]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n state.morphId = 'off';\n
syncAudioPanelUI();\n persistSettings();\n closePopover();\n });\n });\n }\n\n
if (type === 'info' && payload) {\n state.openInfoMsgId = payload.id;\n
anchorEl.classList.add('info-open', 'active');\n
popoverMenu.classList.add('info-popover');\n\n let html = '<div
class=\"info-pop-stack\">';\n html += `<div
class=\"info-pop-time\">${escapeHtml(payload.timestamp)}</div>`;\n if
(payload.role === 'assistant') {\n const modelName = payload.model ||
state.modelLabel;\n html += `<div class=\"info-pop-model\">Модель:
<strong>${escapeHtml(modelName)}</strong></div>`;\n if (payload.usage &&
(payload.usage.promptTokens > 0 || payload.usage.completionTokens > 0)) {\n
const pTok = Number(payload.usage.promptTokens) || 0;\n const cTok =
Math.min(pTok, Number(payload.usage.cachedTokens) || 0);\n const outTok =
Number(payload.usage.completionTokens) || 0;\n const rTok =
Number(payload.usage.reasoningTokens) || 0;\n const pct = pTok > 0 ?
Math.min(100, Math.round((cTok / pTok) * 100)) : 0;\n html += `<div
class=\"info-pop-model\">Вход: <strong>${formatCompactInt(pTok)}</strong> (кэш
${formatCompactInt(cTok)} · ${pct}%)</div>`;\n html += `<div
class=\"info-pop-model\">Выход:
<strong>${formatCompactInt(outTok)}</strong>${rTok > 0 ? ` (think
${formatCompactInt(rTok)})` : ''}</div>`;\n if (payload.usage.sentChars > 0) {\n
html += `<div class=\"info-pop-model\">Текст в запросе:
<strong>${formatCompactInt(payload.usage.sentChars)}</strong> симв.</div>`;\n
}\n }\n }\n html += '</div>';\n\n popoverMenu.innerHTML = html;\n
positionPopover(anchorEl, { align: 'right', autoFlip: true });\n }\n\n
popoverBackdrop.classList.add('visible');\n
popoverMenu.classList.add('open');\n\n popoverMenu.scrollTop = 0;\n const
selectedEl = popoverMenu.querySelector('.selected');\n if (selectedEl &&
popoverMenu.scrollHeight > popoverMenu.clientHeight) {\n const targetTop =
selectedEl.offsetTop - Math.floor((popoverMenu.clientHeight -
selectedEl.offsetHeight) / 2);\n popoverMenu.scrollTop = Math.max(0,
targetTop);\n }\n }\n\n
document.querySelectorAll('[data-popover]').forEach((btn) => {\n
btn.addEventListener('click', (e) => {\n if (state.micState !== 'idle')
return;\n e.stopPropagation();\n openPopover(btn.dataset.popover, btn);\n });\n
});\n\n popoverBackdrop.addEventListener('click', closePopover);\n
document.addEventListener('keydown', (e) => {\n if (state.micState !== 'idle')
return;\n if (e.key === 'Escape') {\n if (typeof isDevConfirmModalOpen ===
'function' && isDevConfirmModalOpen()) {\n closeDevConfirmModal();\n } else if
(typeof isDevPreviewOpen === 'function' && isDevPreviewOpen()) {\n
closeDevPreview();\n } else if (imgLightboxEl &&
imgLightboxEl.classList.contains('open')) {\n closeImageLightbox();\n } else if
(state.contextMenuChatId) {\n closeContextMenu();\n } else if
(state.openPopover) {\n closePopover();\n } else if (state.activeBottomPanel)
{\n setBottomPanel(null);\n } else if (state.editingMsgId) {\n
cancelInlineUserEdit();\n } else if (!state.renamingChatId) {\n closeDrawer();\n
}\n }\n });\n\n /*
=========================================================================\n 3.
CHAT FEED, LIVE-ONLY THINKING & 5-ICON MESSAGE FOOTER\n
========================================================================= */\n
/* =========================================================================\n
iOS SAFARI / WEBKIT TTS ENGINE:\n - Single <audio> + SILENT_WAV_URL sync unlock
inside user tap\n - Dynamic voices via GET /api/v1/audio/speech/models +
ElevenLabs BYOK\n - Pristine original WAV cache (API always at 1.0x/1.0x)\n -
Non-destructive RIFF WAV sampleRate/byteRate patch + playbackRate comp\n -
Markdown cleanup + first-paragraph fast-start chunking + prefetch\n
========================================================================= */\n
function createSilentWavDataUrl() {\n const sampleRate = 8000;\n const
numSamples = 400; // 50ms silence\n const dataSize = numSamples * 2;\n const buf
= new ArrayBuffer(44 + dataSize);\n const v = new DataView(buf);\n const
writeStr = (off, s) => {\n for (let i = 0; i < s.length; i++) v.setUint8(off +
i, s.charCodeAt(i));\n };\n writeStr(0, 'RIFF');\n v.setUint32(4, 36 + dataSize,
true);\n writeStr(8, 'WAVE');\n writeStr(12, 'fmt ');\n v.setUint32(16, 16,
true);\n v.setUint16(20, 1, true); // PCM\n v.setUint16(22, 1, true); // mono\n
v.setUint32(24, sampleRate, true);\n v.setUint32(28, sampleRate * 2, true);\n
v.setUint16(32, 2, true);\n v.setUint16(34, 16, true);\n writeStr(36, 'data');\n
v.setUint32(40, dataSize, true);\n const bytes = new Uint8Array(buf);\n let bin
= '';\n for (let i = 0; i < bytes.length; i++) bin +=
String.fromCharCode(bytes[i]);\n return 'data:audio/wav;base64,' + btoa(bin);\n
}\n\n const SILENT_WAV_URL = createSilentWavDataUrl();\n\n const ttsAudio = new
Audio();\n ttsAudio.playsInline = true;\n ttsAudio.setAttribute('playsinline',
'');\n ttsAudio.preload = 'auto';\n\n ttsAudio.addEventListener('timeupdate', ()
=> {\n if (!state.ttsPlayingMsgId || state.ttsPaused || state.ttsRepatching)
return;\n if (!state.ttsCurrentChunk || !ttsAudio.src || ttsAudio.src ===
SILENT_WAV_URL) return;\n updateScrubBarUI();\n });\n\n
ttsAudio.addEventListener('loadedmetadata', () => {\n if (!state.ttsPlayingMsgId
|| !state.ttsCurrentChunk || !ttsAudio.src || ttsAudio.src === SILENT_WAV_URL)
return;\n const idx = state.ttsActiveChunkIndex;\n if (idx >= 0 &&
!state.ttsChunkActualSec[idx] && Number.isFinite(ttsAudio.duration) &&
ttsAudio.duration > 0) {\n state.ttsChunkActualSec[idx] = ttsAudio.duration *
(state.ttsAppliedPitch || 1.0);\n }\n updateScrubBarUI();\n });\n\n const
IS_LITTLE_ENDIAN = (function () {\n const b = new ArrayBuffer(2);\n new
DataView(b).setInt16(0, 256, true);\n return new Int16Array(b)[0] === 256;\n
})();\n const ttsOriginalWavCache = new Map();\n const MAX_TTS_CACHE_ITEMS
= 40;\n\n function setAudioSessionType(type) {\n try {\n if
(navigator.audioSession && typeof navigator.audioSession.type === 'string') {\n
navigator.audioSession.type = type;\n }\n } catch (_) {}\n }\n\n function
setPreservesPitch(audioEl, enabled) {\n try { audioEl.preservesPitch = enabled;
} catch (_) {}\n try { audioEl.webkitPreservesPitch = enabled; } catch (_) {}\n
try { audioEl.mozPreservesPitch = enabled; } catch (_) {}\n }\n\n // Zero-leak
audio decoder: prefers OfflineAudioContext (never wakes CoreAudio hardware
thread),\n // and if falling back to AudioContext, always closes it immediately
in finally.\n async function decodeAudioBufferDisposable(rawArrayBuf) {\n if
(!rawArrayBuf || rawArrayBuf.byteLength < 64) return null;\n\n const OAC =
window.OfflineAudioContext || window.webkitOfflineAudioContext;\n if (OAC) {\n
try {\n const offlineCtx = new OAC(1, 1, 44100);\n const decoded = await new
Promise((resolve, reject) => {\n const p =
offlineCtx.decodeAudioData(rawArrayBuf.slice(0), resolve, reject);\n if (p &&
typeof p.then === 'function') {\n p.then(resolve, reject);\n }\n });\n if
(decoded) return decoded;\n } catch (_) {}\n }\n\n const AC =
window.AudioContext || window.webkitAudioContext;\n if (!AC) return null;\n let
tempCtx = null;\n try {\n tempCtx = new AC();\n return await new
Promise((resolve, reject) => {\n const p =
tempCtx.decodeAudioData(rawArrayBuf.slice(0), resolve, reject);\n if (p &&
typeof p.then === 'function') {\n p.then(resolve, reject);\n }\n });\n } catch
(_) {\n return null;\n } finally {\n if (tempCtx && tempCtx.state !== 'closed'
&& typeof tempCtx.close === 'function') {\n try { tempCtx.close().catch(() =>
{}); } catch (_) {}\n }\n }\n }\n\n function closeDecodeAudioContext() {\n // No
persistent AudioContext is kept alive; decoding uses disposable
OfflineAudioContext.\n }\n\n // Must be called synchronously inside a user tap
handler on iOS Safari\n function unlockAudioSyncInUserGesture(forceSilentPrime =
false) {\n if (state.micState === 'idle' && !state.micStarting &&
(activeMicStreams.size > 0 || state.mediaStream)) {\n
releaseMicStreamAndRestoreAudio(false);\n }\n
setAudioSessionType('playback');\n\n if (forceSilentPrime ||
!state.ttsPlayingMsgId) {\n try {\n ttsAudio.pause();\n ttsAudio.src =
SILENT_WAV_URL;\n ttsAudio.currentTime = 0;\n setPreservesPitch(ttsAudio,
true);\n ttsAudio.defaultPlaybackRate = 1.0;\n ttsAudio.playbackRate = 1.0;\n
const p = ttsAudio.play();\n if (p && typeof p.catch === 'function') p.catch(()
=> {});\n } catch (_) {}\n }\n }\n\n function getVoicesForTtsModel(ttsId) {\n if
(ttsId === 'elevenlabs-byok') {\n return state.elevenByokVoices &&
state.elevenByokVoices.length > 0\n ? state.elevenByokVoices\n :
ELEVENLABS_BYOK_FALLBACK_VOICES;\n }\n\n const dynamic = state.ttsVoicesByModel
&& state.ttsVoicesByModel[ttsId];\n if (Array.isArray(dynamic) && dynamic.length
> 0) {\n return dynamic;\n }\n\n if (ttsId.includes('grok')) {\n return
GROK_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));\n }\n if
(ttsId.startsWith('elevenlabs/')) {\n return
ELEVENLABS_OPENROUTER_FALLBACK_VOICES.map((v) => ({ id: v, name: v }));\n }\n
return GEMINI_VOICES.map((v) => ({ id: v, name: v }));\n }\n\n function
resolveVoiceDisplayName(ttsId, voiceIdOrName) {\n const list =
getVoicesForTtsModel(ttsId);\n const found = list.find((v) => v.id ===
voiceIdOrName || v.name === voiceIdOrName);\n if (found) return found.name;\n
return voiceIdOrName || (list[0] ? list[0].name : 'Puck');\n }\n\n function
resolveVoiceApiId(ttsId, voiceIdOrName) {\n const list =
getVoicesForTtsModel(ttsId);\n const found = list.find((v) => v.id ===
voiceIdOrName || v.name === voiceIdOrName);\n if (found) return found.id;\n
return list[0] ? list[0].id : (voiceIdOrName || 'Puck');\n }\n\n function
ensureValidVoiceForCurrentTts() {\n if (isFishTtsModel(state.ttsId)) return;\n
const list = getVoicesForTtsModel(state.ttsId);\n if (!list || list.length
=== 0) return;\n const cur = state.voiceDraft.voice;\n const match =
list.find((v) => v.id === cur || v.name === cur);\n if (match) {\n
state.voiceDraft.voice = match.id;\n } else {\n state.voiceDraft.voice =
list[0].id;\n }\n }\n\n function normalizeVoiceList(rawVoices) {\n if
(!Array.isArray(rawVoices)) return [];\n const out = [];\n const seen = new
Set();\n rawVoices.forEach((v) => {\n if (!v) return;\n let id = '';\n let name
= '';\n if (typeof v === 'string') {\n id = v.trim();\n name = id;\n } else if
(typeof v === 'object') {\n id = String(v.id || v.voice_id || v.slug || v.name
|| '').trim();\n name = String(v.name || v.label || id).trim();\n }\n if (!id ||
seen.has(id)) return;\n seen.add(id);\n out.push({ id, name });\n });\n return
out;\n }\n\n const TTS_FORMAT_PRIORITY = ['wav', 'pcm', 'mp3', 'ogg', 'opus',
'aac', 'flac'];\n\n function normalizeTtsFormatList(rawFormats) {\n if
(!Array.isArray(rawFormats)) return [];\n const out = [];\n const seen = new
Set();\n rawFormats.forEach((f) => {\n let val = '';\n if (typeof f ===
'string') val = f;\n else if (f && typeof f === 'object') val = f.id || f.format
|| f.name || '';\n val = String(val ||
'').toLowerCase().trim().replace(/^audio\\//, '');\n if (val === 'mpeg') val =
'mp3';\n if (!val || seen.has(val)) return;\n seen.add(val);\n out.push(val);\n
});\n return out;\n }\n\n function resolvePreferredTtsFormat(ttsId) {\n const
lower = String(ttsId || '').toLowerCase();\n const isFish =
lower.startsWith('fish-audio/');\n\n if (state.ttsFormatOverrides &&
Object.prototype.hasOwnProperty.call(state.ttsFormatOverrides, ttsId)) {\n const
ov = state.ttsFormatOverrides[ttsId];\n // Guard against stale poisoned 'pcm' /
empty overrides for Fish Audio\n if (!isFish || ov === 'mp3' || ov === 'wav')
{\n return ov;\n }\n }\n\n if (isFish) {\n return 'mp3';\n }\n\n const
advertised = state.ttsFormatsByModel && state.ttsFormatsByModel[ttsId];\n if
(Array.isArray(advertised) && advertised.length > 0) {\n for (let i = 0; i <
TTS_FORMAT_PRIORITY.length; i++) {\n if
(advertised.includes(TTS_FORMAT_PRIORITY[i])) {\n return
TTS_FORMAT_PRIORITY[i];\n }\n }\n return advertised[0];\n }\n\n // Grok Voice
TTS and ElevenLabs on OpenRouter reliably output MP3\n if
(lower.includes('grok') || lower.startsWith('x-ai/')) return 'mp3';\n if
(lower.startsWith('elevenlabs/')) return 'mp3';\n // Gemini TTS natively
supports WAV (zero decode overhead for Pitch/Speed patch)\n if
(lower.startsWith('google/')) return 'wav';\n return 'mp3';\n }\n\n function
saveTtsFormatOverride(ttsId, fmt) {\n if (!ttsId) return;\n
state.ttsFormatOverrides[ttsId] = fmt;\n idbPut('kv', { key:
'ttsFormatOverrides', value: state.ttsFormatOverrides });\n }\n\n async function
fetchOpenRouterTtsModels() {\n const headers = { Accept: 'application/json' };\n
const key = (state.apiKeys.openrouter || '').trim();\n if (key)
headers.Authorization = `Bearer ${key}`;\n\n try {\n const resp = await
fetch(`${OPENROUTER_API_BASE}/audio/speech/models`, {\n method: 'GET',\n
headers\n });\n if (!resp.ok) return;\n const json = await resp.json();\n const
list = Array.isArray(json && json.data) ? json.data : (Array.isArray(json) ?
json : []);\n if (!list.length) return;\n\n const updatedVoices =
Object.assign({}, state.ttsVoicesByModel);\n const updatedFormats =
Object.assign({}, state.ttsFormatsByModel);\n\n list.forEach((item) => {\n if
(!item || !item.id) return;\n const voices = normalizeVoiceList(\n item.voices
||\n item.supported_voices ||\n (item.architecture &&
item.architecture.voices)\n );\n if (voices.length > 0) {\n
updatedVoices[item.id] = voices;\n }\n const formats = normalizeTtsFormatList(\n
item.supported_formats ||\n item.output_formats ||\n item.response_formats ||\n
item.audio_formats ||\n item.formats ||\n (item.architecture &&
(item.architecture.output_formats || item.architecture.supported_formats))\n
);\n if (formats.length > 0) {\n updatedFormats[item.id] = formats;\n }\n
});\n\n state.ttsVoicesByModel = updatedVoices;\n state.ttsFormatsByModel =
updatedFormats;\n idbPut('kv', { key: 'cachedTtsVoices', value: updatedVoices
});\n idbPut('kv', { key: 'cachedTtsFormats', value: updatedFormats });\n
ensureValidVoiceForCurrentTts();\n syncAudioPanelUI();\n } catch (_) {}\n }\n\n
async function fetchElevenLabsByokVoices() {\n const elKey =
(state.apiKeys.elevenlabs || '').trim();\n if (!elKey) {\n
state.elevenByokVoices = ELEVENLABS_BYOK_FALLBACK_VOICES.slice();\n return;\n
}\n try {\n const resp = await fetch('https://api.elevenlabs.io/v1/voices', {\n
method: 'GET',\n headers: {\n Accept: 'application/json',\n 'xi-api-key':
elKey\n }\n });\n if (!resp.ok) return;\n const json = await resp.json();\n
const voices = normalizeVoiceList(json && json.voices);\n if (voices.length > 0)
{\n state.elevenByokVoices = voices;\n idbPut('kv', { key: 'cachedElevenVoices',
value: voices });\n if (state.ttsId === 'elevenlabs-byok') {\n
ensureValidVoiceForCurrentTts();\n syncAudioPanelUI();\n }\n }\n } catch (_)
{}\n }\n\n /* ---- WAV Parsing, Encoding & Non-Destructive Pitch/Speed Patching
---- */\n function parseWavHeaderMetadata(arrayBuf) {\n if (!arrayBuf ||
arrayBuf.byteLength < 44) return null;\n const view = new DataView(arrayBuf);\n
const read4 = (off) =>\n String.fromCharCode(\n view.getUint8(off),\n
view.getUint8(off + 1),\n view.getUint8(off + 2),\n view.getUint8(off + 3)\n
);\n if (read4(0) !== 'RIFF' || read4(8) !== 'WAVE') return null;\n\n let offset
= 12;\n while (offset + 8 <= arrayBuf.byteLength) {\n const chunkId =
read4(offset);\n const chunkSize = view.getUint32(offset + 4, true);\n if
(chunkId === 'fmt ' && offset + 8 + 16 <= arrayBuf.byteLength) {\n const
fmtStart = offset + 8;\n const audioFormat = view.getUint16(fmtStart, true);\n
const numChannels = view.getUint16(fmtStart + 2, true);\n const sampleRate =
view.getUint32(fmtStart + 4, true);\n const blockAlign = view.getUint16(fmtStart
+ 12, true);\n const bitsPerSample = view.getUint16(fmtStart + 14, true);\n if
(audioFormat !== 1 && audioFormat !== 3) return null; // PCM or IEEE float
only\n if (!sampleRate || !blockAlign) return null;\n return {\n
sampleRateOffset: fmtStart + 4,\n byteRateOffset: fmtStart + 8,\n
origSampleRate: sampleRate,\n blockAlign,\n numChannels,\n bitsPerSample\n };\n
}\n offset += 8 + chunkSize + (chunkSize % 2);\n }\n return null;\n }\n\n
function wrapPcm16ToWav(pcmBytes, sampleRate = 24000, numChannels = 1) {\n const
bitsPerSample = 16;\n const blockAlign = numChannels * (bitsPerSample / 8);\n
const byteRate = sampleRate * blockAlign;\n const dataSize =
pcmBytes.byteLength;\n const wavBuf = new ArrayBuffer(44 + dataSize);\n const
view = new DataView(wavBuf);\n const writeStr = (off, s) => {\n for (let i = 0;
i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));\n };\n writeStr(0,
'RIFF');\n view.setUint32(4, 36 + dataSize, true);\n writeStr(8, 'WAVE');\n
writeStr(12, 'fmt ');\n view.setUint32(16, 16, true);\n view.setUint16(20, 1,
true);\n view.setUint16(22, numChannels, true);\n view.setUint32(24, sampleRate,
true);\n view.setUint32(28, byteRate, true);\n view.setUint16(32, blockAlign,
true);\n view.setUint16(34, bitsPerSample, true);\n writeStr(36, 'data');\n
view.setUint32(40, dataSize, true);\n new Uint8Array(wavBuf, 44).set(new
Uint8Array(pcmBytes));\n return wavBuf;\n }\n\n function
encodeAudioBufferToMonoWav(audioBuffer, maxTargetRate = 24000, maxSeconds = 0)
{\n const srcRate = audioBuffer.sampleRate || 24000;\n const targetRate =
srcRate > maxTargetRate ? maxTargetRate : srcRate;\n const srcFrames =
maxSeconds > 0\n ? Math.min(audioBuffer.length, Math.floor(srcRate *
maxSeconds))\n : audioBuffer.length;\n const numCh = Math.max(1,
audioBuffer.numberOfChannels || 1);\n const ch0 =
audioBuffer.getChannelData(0);\n const ch1 = numCh > 1 ?
audioBuffer.getChannelData(1) : null;\n\n const outLen = targetRate ===
srcRate\n ? srcFrames\n : Math.max(1, Math.round((srcFrames / srcRate) *
targetRate));\n const dataSize = outLen * 2;\n const wavBuf = new ArrayBuffer(44
+ dataSize);\n const view = new DataView(wavBuf);\n const writeStr = (off, s) =>
{\n for (let i = 0; i < s.length; i++) view.setUint8(off + i,
s.charCodeAt(i));\n };\n writeStr(0, 'RIFF');\n view.setUint32(4, 36 + dataSize,
true);\n writeStr(8, 'WAVE');\n writeStr(12, 'fmt ');\n view.setUint32(16, 16,
true);\n view.setUint16(20, 1, true);\n view.setUint16(22, 1, true); // mono\n
view.setUint32(24, targetRate, true);\n view.setUint32(28, targetRate * 2,
true);\n view.setUint16(32, 2, true);\n view.setUint16(34, 16, true);\n
writeStr(36, 'data');\n view.setUint32(40, dataSize, true);\n\n const outI16 =
IS_LITTLE_ENDIAN ? new Int16Array(wavBuf, 44, outLen) : null;\n if (targetRate
=== srcRate) {\n for (let i = 0; i < outLen; i++) {\n let s = ch1 ? (ch0[i] +
ch1[i]) * 0.5 : ch0[i];\n if (s > 1) s = 1;\n else if (s < -1) s = -1;\n const v
= s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;\n if (outI16) outI16[i] = v;\n
else view.setInt16(44 + i * 2, v, true);\n }\n } else {\n const ratio = srcRate
/ targetRate;\n const lastSrcIdx = Math.max(0, srcFrames - 1);\n for (let i = 0;
i < outLen; i++) {\n const srcPos = i * ratio;\n const idx = srcPos | 0;\n const
frac = srcPos - idx;\n const idxNext = idx < lastSrcIdx ? idx + 1 :
lastSrcIdx;\n const s0 = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];\n const
s1 = ch1 ? (ch0[idxNext] + ch1[idxNext]) * 0.5 : ch0[idxNext];\n let s = s0 +
(s1 - s0) * frac;\n if (s > 1) s = 1;\n else if (s < -1) s = -1;\n const v = s
< 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;\n if (outI16) outI16[i] = v;\n else
view.setInt16(44 + i * 2, v, true);\n }\n }\n return wavBuf;\n }\n\n async
function ensureCanonicalPatchableWav(canonical) {\n if (!canonical ||
canonical.isPatchableWav || (canonical.decodedWav && canonical.decodedMeta) ||
!canonical.originalWav) {\n return canonical;\n }\n if
(canonical._decodePromise) {\n return canonical._decodePromise;\n }\n
canonical._decodePromise = (async () => {\n try {\n const decoded = await
decodeAudioBufferDisposable(canonical.originalWav);\n if (decoded) {\n const
wavBuf = encodeAudioBufferToMonoWav(decoded, 48000, 0);\n const meta =
parseWavHeaderMetadata(wavBuf);\n if (meta) {\n canonical.decodedWav = wavBuf;\n
canonical.decodedMeta = meta;\n }\n }\n } catch (_) {}\n
canonical._decodePromise = null;\n return canonical;\n })();\n return
canonical._decodePromise;\n }\n\n function detectAudioContainerKind(arrayBuf)
{\n if (!arrayBuf || arrayBuf.byteLength < 12) return 'empty';\n const b = new
Uint8Array(arrayBuf, 0, Math.min(32, arrayBuf.byteLength));\n // Detect
JSON/HTML/XML text payloads mistakenly delivered with HTTP 200\n let firstNonWs
= 0;\n while (firstNonWs < b.length && (b[firstNonWs] === 0x20 || b[firstNonWs]
=== 0x09 || b[firstNonWs] === 0x0A || b[firstNonWs] === 0x0D)) {\n firstNonWs
+= 1;\n }\n if (firstNonWs < b.length && (b[firstNonWs] === 0x7B ||
b[firstNonWs] === 0x5B || b[firstNonWs] === 0x3C)) {\n return 'text_error';\n
}\n // RIFF....WAVE\n if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 &&
b[3] === 0x46 &&\n b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11]
=== 0x45) {\n return 'wav';\n }\n // ID3 tag (MP3) or raw MPEG frame sync
(0xFF 0xE0..0xFF)\n if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return
'mp3';\n if (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0) return 'mp3';\n // OggS\n
if (b[0] === 0x4F && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return
'ogg';\n // fLaC\n if (b[0] === 0x66 && b[1] === 0x4C && b[2] === 0x61 && b[3]
=== 0x43) return 'flac';\n // MP4 / M4A (....ftyp)\n if (b[4] === 0x66 && b[5]
=== 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4';\n return 'unknown';\n
}\n\n function repairStreamingWavHeader(arrayBuf) {\n if (!arrayBuf ||
arrayBuf.byteLength < 44) return arrayBuf;\n const view = new
DataView(arrayBuf);\n const read4 = (off) =>\n String.fromCharCode(\n
view.getUint8(off),\n view.getUint8(off + 1),\n view.getUint8(off + 2),\n
view.getUint8(off + 3)\n );\n if (read4(0) !== 'RIFF' || read4(8) !== 'WAVE')
return arrayBuf;\n\n let needsFix = false;\n const riffSize = view.getUint32(4,
true);\n const expectedRiff = arrayBuf.byteLength - 8;\n if (riffSize === 0 ||
riffSize === 0xFFFFFFFF || riffSize > expectedRiff) {\n needsFix = true;\n }\n\n
let dataOffset = -1;\n let offset = 12;\n while (offset + 8 <=
arrayBuf.byteLength) {\n const id = read4(offset);\n const size =
view.getUint32(offset + 4, true);\n if (id === 'data') {\n dataOffset =
offset;\n const maxData = arrayBuf.byteLength - (offset + 8);\n if (size === 0
|| size === 0xFFFFFFFF || size > maxData) {\n needsFix = true;\n }\n break;\n
}\n if (size === 0xFFFFFFFF || offset + 8 + size > arrayBuf.byteLength) break;\n
offset += 8 + size + (size % 2);\n }\n\n if (!needsFix) return arrayBuf;\n const
fixed = arrayBuf.slice(0);\n const fv = new DataView(fixed);\n fv.setUint32(4,
expectedRiff, true);\n if (dataOffset >= 12) {\n fv.setUint32(dataOffset + 4,
Math.max(0, fixed.byteLength - (dataOffset + 8)), true);\n }\n return fixed;\n
}\n\n function normalizeAudioBlobMime(contentType, containerKind) {\n let ct =
String(contentType || '').split(';')[0].trim().toLowerCase();\n if (ct ===
'audio/mp3' || ct === 'audio/x-mpeg' || ct === 'audio/mpeg3') ct =
'audio/mpeg';\n if (ct === 'audio/x-wav' || ct === 'audio/wave') ct =
'audio/wav';\n if (containerKind === 'wav') return 'audio/wav';\n if
(containerKind === 'mp3') return 'audio/mpeg';\n if (containerKind === 'ogg')
return 'audio/ogg';\n if (containerKind === 'flac') return 'audio/flac';\n if
(containerKind === 'mp4') return 'audio/mp4';\n return ct &&
ct.startsWith('audio/') ? ct : 'audio/mpeg';\n }\n\n async function
normalizeToCanonicalWav(rawArrayBuf, contentType = '', fallbackPcmRate = 0,
needPitchWav = false) {\n const containerKind =
detectAudioContainerKind(rawArrayBuf);\n\n if (containerKind === 'wav') {\n
const repaired = repairStreamingWavHeader(rawArrayBuf);\n const existingMeta =
parseWavHeaderMetadata(repaired);\n if (existingMeta) {\n return Object.assign({
originalWav: repaired, isPatchableWav: true, needsDecodeForPitch: false,
mimeType: 'audio/wav' }, existingMeta);\n }\n }\n\n // Only wrap raw PCM when we
explicitly requested PCM AND bytes are NOT already a compressed audio
container\n if (fallbackPcmRate > 0 && containerKind === 'unknown' &&
(!contentType || contentType.includes('pcm') ||
contentType.includes('octet-stream'))) {\n const wrapped =
wrapPcm16ToWav(rawArrayBuf, fallbackPcmRate, 1);\n const meta =
parseWavHeaderMetadata(wrapped);\n if (meta) {\n return Object.assign({
originalWav: wrapped, isPatchableWav: true, needsDecodeForPitch: false,
mimeType: 'audio/wav' }, meta);\n }\n }\n\n const mimeType =
normalizeAudioBlobMime(contentType, containerKind);\n const canonical = {\n
originalWav: rawArrayBuf,\n isPatchableWav: false,\n needsDecodeForPitch:
true,\n mimeType,\n origSampleRate: 24000,\n blockAlign: 2,\n
sampleRateOffset: 24,\n byteRateOffset: 28\n };\n\n // Always keep originalWav
untouched for caching & pitch === 1.00x playback;\n // runtime decoded WAV (if
needed) is stored separately in canonical.decodedWav / decodedMeta.\n if
(needPitchWav) {\n await ensureCanonicalPatchableWav(canonical);\n }\n\n return
canonical;\n }\n\n // Always derives a fresh Blob from the untouched originalWav
/ runtime decodedWav so returning to 1.00/1.00 = 100% original audio\n function
buildPatchedPlaybackSource(canonical, speed, pitch) {\n const safeSpeed =
Math.max(0.70, Math.min(1.60, Number(speed) || 1.0));\n const safePitch =
Math.max(0.75, Math.min(1.25, Number(pitch) || 1.0));\n\n if (Math.abs(safePitch
- 1.0) < 0.001 && !canonical.forceDecodedFallback) {\n return {\n blob: new
Blob([canonical.originalWav], {\n type: canonical.mimeType ||
(canonical.isPatchableWav ? 'audio/wav' : 'audio/mpeg')\n }),\n
appliedPitch: 1.0,\n playbackRate: safeSpeed\n };\n }\n\n const wavSource =
canonical.isPatchableWav ? canonical.originalWav : (canonical.decodedWav ||
null);\n const wavMeta = canonical.isPatchableWav ? canonical :
(canonical.decodedMeta || null);\n\n if (!wavSource || !wavMeta) {\n return {\n
blob: new Blob([canonical.originalWav], { type: canonical.mimeType ||
'audio/mpeg' }),\n appliedPitch: 1.0,\n playbackRate: safeSpeed\n };\n }\n\n if
(Math.abs(safePitch - 1.0) < 0.001) {\n return {\n blob: new Blob([wavSource], {
type: 'audio/wav' }),\n appliedPitch: 1.0,\n playbackRate: safeSpeed\n };\n
}\n\n // Clone pristine buffer so cached originalWav / decodedWav is NEVER
mutated\n const patchedBuf = wavSource.slice(0);\n const view = new
DataView(patchedBuf);\n const patchedRate = Math.max(8000, Math.min(192000,
Math.round(wavMeta.origSampleRate * safePitch)));\n const patchedByteRate =
patchedRate * wavMeta.blockAlign;\n view.setUint32(wavMeta.sampleRateOffset,
patchedRate, true);\n view.setUint32(wavMeta.byteRateOffset, patchedByteRate,
true);\n\n const actualPitchRatio = patchedRate / wavMeta.origSampleRate;\n
const compensatedRate = Math.max(0.5, Math.min(4.0, safeSpeed /
actualPitchRatio));\n\n return {\n blob: new Blob([patchedBuf], { type:
'audio/wav' }),\n appliedPitch: actualPitchRatio,\n playbackRate:
compensatedRate\n };\n }\n\n /* ---- Flat Speech / TTS Tag Engine (Fish Audio &
Gemini native single [tag] syntax) ---- */\n const TTS_EVENT_TAGS = [\n 'pause',
'chuckle', 'breath', 'sigh',\n 'giggle', 'laugh', 'cry', 'tsk'\n ];\n\n const
TTS_STYLE_TAGS = [\n 'whisper', 'soft', 'loud',\n 'fast', 'slow', 'emphasis',
'singing'\n ];\n\n // Legacy paired/Grok tags kept in whitelist so older chat
messages always stay clean on screen & audio\n const TTS_LEGACY_TAGS = [\n
'build-intensity', 'decrease-intensity',\n 'lower-pitch', 'higher-pitch',\n
'laugh-speak', 'sing-song'\n ];\n\n const TTS_ALL_TAGS =
TTS_EVENT_TAGS.concat(TTS_STYLE_TAGS, TTS_LEGACY_TAGS);\n const TTS_ALL_TAGS_RE
= new RegExp(`\\\\[\\\\/?(?:${TTS_ALL_TAGS.join('|')})\\\\]`, 'gi');\n const
TTS_ANY_TOKEN_RE = new RegExp(`(\\\\[\\\\/?(?:${TTS_ALL_TAGS.join('|')})\\\\])`,
'gi');\n const TTS_TRAILING_SINGLE_TAG_RE = new
RegExp(`(?:\\\\s*\\\\[(?:${TTS_EVENT_TAGS.concat(TTS_STYLE_TAGS).join('|')})\\\\])+$`,
'i');\n const TTS_LEADING_STYLE_TAGS_RE = new
RegExp(`^(?:\\\\s*\\\\[(?:${TTS_STYLE_TAGS.join('|')})\\\\]\\\\s*)+`, 'i');\n\n
const TTS_FLAT_TAG_MAP = {\n pause: '[pause]',\n chuckle: '[chuckle]',\n breath:
'[breath]',\n sigh: '[sigh]',\n giggle: '[giggle]',\n laugh: '[laugh]',\n cry:
'[cry]',\n tsk: '[tsk]',\n whisper: '[whisper]',\n soft: '[soft]',\n loud:
'[loud]',\n fast: '[fast]',\n slow: '[slow]',\n emphasis: '[emphasis]',\n
singing: '[singing]',\n 'sing-song': '[singing]',\n 'laugh-speak': '[chuckle]'\n
};\n\n const TTS_EVENT_TAG_SET = new Set(TTS_EVENT_TAGS);\n\n // Auto-injected
into system prompt ONLY when the active persona's \"Генерить теги речи\"
checkbox is ON\n const TTS_SPEECH_MARKUP_SYSTEM_BLOCK = [\n
'<speech_tts_markup>',\n 'Ответ озвучивается вживую (Fish Audio / Gemini TTS).
Клиент автоматически скрывает речевые теги на экране и передаёт их только в
движок озвучки.',\n 'Правила устного ритма и тегов:',\n '- Пиши под ухо, а не
под глаз: живая разговорная речь, без длинных причастных паровозов и без ролевых
действий в звёздочках (*улыбнулась* и т.п.). 70% выразительности задаёт сам
текст и ритм фраз, и только 30% — теги.',\n '- ВСЕ теги пиши СТРОГО одиночными
маркерами в квадратных скобках в нижнем регистре латиницей: `[tag]`. НИКОГДА не
используй закрывающие теги `[/tag]`, НИКОГДА не используй угловые скобки
`<...>`, не оборачивай теги в Markdown и не ставь их внутри кода или ссылок.',\n
'- КРИТИЧЕСКИ ВАЖНО для стабильности голоса: НЕ ставь теги смены подачи
(`[whisper]`, `[soft]`, `[loud]`, `[fast]`, `[slow]`, `[singing]`) самым первым
словом ответа или нового абзаца — сначала дай 1–2 обычных слова или предложение,
чтобы голос зафиксировался, и ставь тег перед целой фразой/предложением до
точки.',\n '- Допустимая палитра тегов (другие теги выдумывать запрещено):',\n '
Звуки и паузы: [pause], [sigh], [breath], [chuckle], [giggle], [laugh], [tsk],
[cry].',\n ' Подача фразы: [whisper], [soft], [loud], [fast], [slow],
[emphasis], [singing].',\n '- Не спамь тегами в каждом предложении — ставь их
точечно на эмоциональных акцентах, паузах и смене интонации. После удаления
тегов текст должен читаться грамматически и пунктуационно идеально.',\n
'</speech_tts_markup>'\n ].join('\\n');\n\n function isPersonaTtsTagsActive()
{\n const active = state.personas && state.personas[state.activePersonaIndex];\n
if (active && typeof active.ttsTags === 'boolean') return active.ttsTags;\n
return Boolean(state.personaDraft && state.personaDraft.ttsTags);\n }\n\n
function hasWhitelistedTtsTag(text) {\n if (!text) return false;\n
TTS_ALL_TAGS_RE.lastIndex = 0;\n return TTS_ALL_TAGS_RE.test(String(text));\n
}\n\n function cleanSpacingAfterTagRemoval(s) {\n let out = String(s || '');\n
out = out.replace(/[ \\t]{2,}/g, ' ');\n out = out.replace(/[
\\t]+([.,!?;:…])/g, '$1');\n out = out.replace(/([(\\[«“])[ \\t]+/g, '$1');\n
out = out.replace(/^[ \\t]+/gm, (m, offset, full) => {\n // Preserve leading
spaces only for indented markdown list bullets\n const after = full.slice(offset
+ m.length);\n return /^(?:[-*•]|\\d+\\.)\\s/.test(after) ? m : '';\n });\n
return out;\n }\n\n function stripWhitelistedTtsTags(text, hideIncompleteTail =
false) {\n if (!text) return '';\n let s = String(text);\n\n // Strip
whitelisted complete [tag] and legacy [/tag] tokens\n s =
s.replace(TTS_ALL_TAGS_RE, '');\n\n // During SSE streaming, hide an unfinished
trailing \"[...\" only if it matches a known tag prefix\n if
(hideIncompleteTail) {\n const tailMatch = s.match(/(\\[\\/?[a-z-]*)$/i);\n if
(tailMatch) {\n const rawTail = tailMatch[1].toLowerCase();\n const isClosing =
rawTail.startsWith('[/');\n const body = rawTail.slice(isClosing ? 2 : 1);\n if
(body.length === 0 || TTS_ALL_TAGS.some((t) => t.startsWith(body))) {\n s =
s.slice(0, s.length - tailMatch[1].length);\n }\n }\n }\n\n return
cleanSpacingAfterTagRemoval(s);\n }\n\n function stripTtsTagsOutsideCode(raw,
hideIncompleteTail = false) {\n if (!raw) return '';\n const src =
String(raw);\n const segments = [];\n const fenceRe = /[\s\S]?/g;\n let last
= 0;\n let m;\n\n const cleanNonFenced = (part, isLast) => {\n // Protect inline
code spans `...`\n const inlineTokens = [];\n let protectedPart =
part.replace(/`([^`\\n]+)`/g, (full) => {\n const idx = inlineTokens.length;\n
inlineTokens.push(full);\n return `@@TTSCODE_${idx}@@`;\n });\n protectedPart =
stripWhitelistedTtsTags(protectedPart, hideIncompleteTail && isLast);\n return
protectedPart.replace(/@@TTSCODE_(\\d+)@@/g, (_, idx) =>
inlineTokens[Number(idx)] || '');\n };\n\n while ((m = fenceRe.exec(src)) !==
null) {\n if (m.index > last) {\n segments.push(cleanNonFenced(src.slice(last,
m.index), false));\n }\n segments.push(m[0]);\n last = fenceRe.lastIndex;\n
}\n\n if (last < src.length) {\n segments.push(cleanNonFenced(src.slice(last),
true));\n }\n return segments.join('').trim();\n }\n\n function
normalizeTtsTagsForFishOrGemini(text) {\n if (!text) return '';\n let s =
String(text);\n // Strip any legacy closing [/tag] tokens and map valid
single-marker tags to lowercase [tag]\n s = s.replace(TTS_ALL_TAGS_RE, (full) =>
{\n if (full.startsWith('[/')) return '';\n const name = full.slice(1,
-1).toLowerCase();\n return
Object.prototype.hasOwnProperty.call(TTS_FLAT_TAG_MAP, name)\n ?
TTS_FLAT_TAG_MAP[name]\n : '';\n });\n return cleanSpacingAfterTagRemoval(s);\n
}\n\n function normalizeTtsTagsForGrokEventsOnly(text) {\n if (!text) return
'';\n // Grok paired <...> markup is intentionally unsupported; keep only point
sound events in [brackets]\n let s = String(text).replace(TTS_ALL_TAGS_RE,
(full) => {\n if (full.startsWith('[/')) return '';\n const name = full.slice(1,
-1).toLowerCase();\n return TTS_EVENT_TAG_SET.has(name) ? `[${name}]` : '';\n
});\n return cleanSpacingAfterTagRemoval(s);\n }\n\n function
isGrokTtsModel(ttsId) {\n const lower = String(ttsId || '').toLowerCase();\n
return lower.includes('grok') || lower.startsWith('x-ai/');\n }\n\n function
isGeminiTtsModel(ttsId) {\n return String(ttsId ||
'').toLowerCase().startsWith('google/');\n }\n\n /* ---- Markdown Cleanup &
First-Paragraph Fast-Start Chunking ---- */\n function cleanTextForTts(raw,
ttsId = state.ttsId) {\n if (!raw) return '';\n const strippedPatch = typeof
extractDevPatchDisplayParts === 'function'\n ?
extractDevPatchDisplayParts(String(raw), false).cleanComment\n : String(raw);\n
let s = String(strippedPatch).replace(/\\r\\n/g, '\\n');\n\n // Remove fenced
code blocks completely\n s = s.replace(/[\s\S]?/g, ' ');\n // Strip markdown
images ![alt](url) completely so TTS does not read image URLs/alt\n s =
s.replace(/!\\[[^\\]]*\\]\\((?:https?:\\/\\/|data:image\\/)[^)\\s]+(?:\\s+\"[^\"]*\")?\\)/gi,
' ');\n // Convert markdown links [label](url) -> label\n s =
s.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+(?:\\s+\"[^\"]*\")?)\\)/gi,
'$1');\n // Strip raw URLs\n s = s.replace(/https?:\\/\\/\\S+/g, ' ');\n //
Unwrap inline code\n s = s.replace(/`([^`\\n]+)`/g, '$1');\n // Strip raw HTML
tags\n s = s.replace(/<[^>]+>/g, ' ');\n // Strip markdown heading/quote/list
prefixes\n s = s.replace(/^[ \\t]*(?:#{1,6}\\s+|>\\s?|[-*•]\\s+)/gm, '');\n //
Strip bold/italic/strikethrough markers\n s = s.replace(/(\\*\\*|__|~~)/g,
'');\n s = s.replace(/(^|[\\s(])\\*([^*\\n]+)\\*(?=[\\s).,!?:;]|$)/g,
'$1$2');\n\n // Always normalize/strip stored speech tags based on the active
TTS engine (even if checkbox is off)\n if (isFishTtsModel(ttsId)) {\n // Fish
Audio: strip ALL speech tags from input text; only chunker-inserted [pause]
reaches Fish API\n s = stripWhitelistedTtsTags(s, false);\n } else if
(isGeminiTtsModel(ttsId)) {\n s = normalizeTtsTagsForFishOrGemini(s);\n } else
if (isGrokTtsModel(ttsId)) {\n s = normalizeTtsTagsForGrokEventsOnly(s);\n }
else {\n // ElevenLabs and other engines: strip speech tags so they are never
read aloud\n s = stripWhitelistedTtsTags(s, false);\n }\n\n // Normalize spaces
while keeping paragraph breaks\n s = s.replace(/[ \\t]+/g, ' ');\n s =
s.replace(/\\n{3,}/g, '\\n\\n');\n return s.trim();\n }\n\n function
findSafeTagSplitPoint(text, cutIndex) {\n let safeCut = cutIndex;\n
TTS_ANY_TOKEN_RE.lastIndex = 0;\n let m;\n\n while ((m =
TTS_ANY_TOKEN_RE.exec(text)) !== null) {\n const start = m.index;\n const end =
start + m[0].length;\n // Never slice through the middle of a [tag] token\n if
(start < safeCut && safeCut < end) {\n safeCut = start;\n break;\n }\n if (start
>= safeCut) break;\n }\n\n return safeCut;\n }\n\n function
splitTextByLimit(text, maxLen) {\n const out = [];\n let rest = text.trim();\n
while (rest.length > maxLen) {\n let cut = -1;\n const slice = rest.slice(0,
maxLen + 1);\n const sentRe = /[.!?…](?:\\s|$)/g;\n let m;\n while ((m =
sentRe.exec(slice)) !== null) {\n if (m.index >= Math.floor(maxLen * 0.4)) {\n
cut = m.index + 1;\n }\n }\n if (cut === -1) {\n const commaIdx =
slice.lastIndexOf(', ');\n if (commaIdx >= Math.floor(maxLen * 0.5)) cut =
commaIdx + 1;\n }\n if (cut === -1) {\n const spaceIdx = slice.lastIndexOf('
');\n cut = spaceIdx >= Math.floor(maxLen * 0.4) ? spaceIdx : maxLen;\n }\n\n //
Guard standalone [tag] tokens from being sliced mid-token or left orphaned at
end of chunk\n let safeCut = findSafeTagSplitPoint(rest, cut);\n if (safeCut
<= 0) safeCut = Math.min(maxLen, rest.length);\n\n let head = rest.slice(0,
safeCut).trim();\n let tail = rest.slice(safeCut).trim();\n\n const dangling =
head.match(TTS_TRAILING_SINGLE_TAG_RE);\n if (dangling && dangling[0].length <
head.length) {\n const movedTag = dangling[0].trim();\n head = head.slice(0,
head.length - dangling[0].length).trim();\n tail = tail ? `${movedTag} ${tail}`
: movedTag;\n }\n\n if (head) out.push(head);\n rest = tail;\n }\n if (rest)
out.push(rest);\n return out;\n }\n\n const FISH_ABBREV_RE =
/(?:^|[\\s(«\"'—–-])(?:т\\.?\\s*[дпекно]|др|пр|см|стр|рис|табл|руб|коп|тыс|млн|млрд|ул|кв|гг|mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\\.g|i\\.e|fig|no)\\.$/i;\n
const FISH_SINGLE_LOWER_ABBREV_RE = /(?:^|[\\s(«\"'—–-])[a-zа-яё]\\.$/;\n\n
function splitParagraphIntoSentencesForFish(paragraph) {\n const text =
String(paragraph || '').replace(/\\s+/g, ' ').trim();\n if (!text) return
[];\n\n const out = [];\n const boundaryRe =
/([.!?…]+)([»\"”')\\]]*)(\\s+)(?=\\S)/g;\n let segStart = 0;\n let m;\n\n while
((m = boundaryRe.exec(text)) !== null) {\n const punct = m[1];\n const closers =
m[2] || '';\n const endOfToken = m.index + punct.length + closers.length;\n
const nextStart = m.index + m[0].length;\n const nextChar = text[nextStart] ||
'';\n const beforeChunk = text.slice(segStart, endOfToken);\n\n // Keep ellipses
intact and don't split mid-sentence when lowercase follows ellipsis\n if ((punct
=== '…' || /^\\.{2,}$/.test(punct)) && !closers && /[a-zа-яё]/.test(nextChar))
{\n continue;\n }\n\n if (punct === '.' && !closers) {\n // Don't split leading
numbered list marker like \"1. First item\"\n if
(/^\\d{1,3}\\.$/.test(beforeChunk.trim())) {\n continue;\n }\n // Don't split
abbreviations (т.д., т.е., т.п., др., Mr., etc.) or single-letter abbreviations
(т. д., г. Москва)\n if (FISH_ABBREV_RE.test(beforeChunk) ||
FISH_SINGLE_LOWER_ABBREV_RE.test(beforeChunk)) {\n continue;\n }\n }\n\n const
sentence = beforeChunk.trim();\n if (sentence) out.push(sentence);\n segStart =
nextStart;\n }\n\n const tail = text.slice(segStart).trim();\n if (tail)
out.push(tail);\n return out;\n }\n\n function
chunkTextForFishAudio(cleanedText) {\n const paragraphs = String(cleanedText ||
'')\n .split(/\\n+/)\n .map((p) => p.replace(/\\s+/g, ' ').trim())\n
.filter(Boolean);\n if (paragraphs.length === 0) return [];\n\n const queue =
[];\n paragraphs.forEach((rawPara, pIdx) => {\n const normalizedPara =
/[.!?…:;][»\"”')\\]]*$/.test(rawPara) ? rawPara : `${rawPara}.`;\n const
sentences = splitParagraphIntoSentencesForFish(normalizedPara);\n
sentences.forEach((sent, sIdx) => {\n if (!sent) return;\n queue.push({\n text:
sent,\n afterParagraphBreak: pIdx > 0 && sIdx === 0\n });\n });\n });\n\n if
(queue.length === 0) return [];\n\n const FIRST_CHUNK_MAX = 170;\n const
NEXT_CHUNK_MAX = 220;\n const MIN_TAIL_LEN = 50;\n const MERGE_TAIL_MAX
= 260;\n\n const chunkMeta = [];\n let current = '';\n let
currentStartsAfterPara = false;\n let i = 0;\n\n while (i < queue.length) {\n
const item = queue[i];\n const activeMax = chunkMeta.length === 0 ?
FIRST_CHUNK_MAX : NEXT_CHUNK_MAX;\n\n if (!current) {\n if (item.text.length >
activeMax) {\n const parts = splitTextByLimit(item.text, activeMax);\n current =
parts[0] || '';\n currentStartsAfterPara = item.afterParagraphBreak;\n if
(parts.length > 1) {\n const tailItems = parts.slice(1).map((part) => ({ text:
part, afterParagraphBreak: false }));\n queue.splice(i + 1, 0, ...tailItems);\n
}\n } else {\n current = item.text;\n currentStartsAfterPara =
item.afterParagraphBreak;\n }\n i += 1;\n continue;\n }\n\n const sep =
item.afterParagraphBreak ? ' [pause] ' : ' ';\n if (current.length + sep.length
+ item.text.length <= activeMax) {\n current += sep + item.text;\n i += 1;\n }
else {\n chunkMeta.push({ text: current, startsAfterPara: currentStartsAfterPara
});\n current = '';\n currentStartsAfterPara = false;\n // Re-process item as
start of the next chunk (no [pause] at chunk boundary)\n }\n }\n\n if (current)
{\n chunkMeta.push({ text: current, startsAfterPara: currentStartsAfterPara
});\n }\n\n // Protect against an overly short trailing tail chunk (< 50 chars)
if merged length <= 260\n if (chunkMeta.length >= 2) {\n const last =
chunkMeta[chunkMeta.length - 1];\n const prev = chunkMeta[chunkMeta.length
- 2];\n const mergeSep = last.startsAfterPara ? ' [pause] ' : ' ';\n if
(last.text.length < MIN_TAIL_LEN && prev.text.length + mergeSep.length +
last.text.length <= MERGE_TAIL_MAX) {\n prev.text += mergeSep + last.text;\n
chunkMeta.pop();\n }\n }\n\n return chunkMeta\n .map((c) =>\n c.text\n
.replace(/[\\r\\n]+/g, ' ')\n .replace(/(?:\\s*\\[pause\\]\\s*){2,}/gi, '
[pause] ')\n .replace(/^(?:\\s*\\[pause\\]\\s*)+/i, '')\n
.replace(/(?:\\s*\\[pause\\]\\s*)+$/i, '')\n .replace(/[ \\t]{2,}/g, ' ')\n
.trim()\n )\n .filter(Boolean);\n }\n\n function chunkTextForTts(cleanedText,
ttsId = state.ttsId) {\n if (!cleanedText) return [];\n if
(isFishTtsModel(ttsId)) {\n return chunkTextForFishAudio(cleanedText);\n }\n\n
const isFish = isFishTtsModel(ttsId);\n const paragraphs = cleanedText\n
.split(/\\n+/)\n .map((p) => p.trim())\n .filter(Boolean);\n if
(paragraphs.length === 0) return [];\n\n // Fish Audio drifts in timbre on long
segments (>25s), so keep chunks compact (300–400 chars).\n const FIRST_CHUNK_MAX
= isFish ? 320 : 690;\n const FIRST_CHUNK_MIN = isFish ? 180 : 360;\n const
MAX_CHUNK = isFish ? 400 : 950;\n const MIN_SPLIT_ROOM = isFish ? 80 : 120;\n\n
const chunks = [];\n let remainingPieces = [];\n\n if (paragraphs[0].length >
FIRST_CHUNK_MAX) {\n const firstParts = splitTextByLimit(paragraphs[0],
FIRST_CHUNK_MAX);\n chunks.push(firstParts[0]);\n remainingPieces =
firstParts.slice(1).concat(paragraphs.slice(1));\n } else {\n let chunk0 =
paragraphs[0];\n let idx = 1;\n while (idx < paragraphs.length) {\n const
nextPara = paragraphs[idx];\n if (chunk0.length + 2 + nextPara.length <=
FIRST_CHUNK_MAX) {\n chunk0 += '\\n\\n' + nextPara;\n idx += 1;\n } else if
(chunk0.length < FIRST_CHUNK_MIN) {\n const room = FIRST_CHUNK_MAX -
chunk0.length - 2;\n if (room >= MIN_SPLIT_ROOM) {\n const sp =
splitTextByLimit(nextPara, room);\n chunk0 += '\\n\\n' + sp[0];\n
remainingPieces = sp.slice(1).concat(paragraphs.slice(idx + 1));\n idx =
paragraphs.length;\n } else {\n break;\n }\n } else {\n break;\n }\n }\n
chunks.push(chunk0);\n if (remainingPieces.length === 0 && idx <
paragraphs.length) {\n remainingPieces = paragraphs.slice(idx);\n }\n }\n\n let
current = '';\n remainingPieces.forEach((piece) => {\n if (piece.length >
MAX_CHUNK) {\n if (current) {\n chunks.push(current);\n current = '';\n }\n
splitTextByLimit(piece, MAX_CHUNK).forEach((sub) => chunks.push(sub));\n
return;\n }\n if (!current) {\n current = piece;\n } else if (current.length + 2
+ piece.length <= MAX_CHUNK) {\n current += '\\n\\n' + piece;\n } else {\n
chunks.push(current);\n current = piece;\n }\n });\n\n if (current)
chunks.push(current);\n\n // For Fish Audio, strip leading style-shift tags at
char 0 of a chunk so zero-shot speaker timbre locks cleanly\n if (isFish) {\n
return chunks\n .map((c) => c.replace(TTS_LEADING_STYLE_TAGS_RE, '').trim())\n
.filter(Boolean);\n }\n\n return chunks;\n }\n\n const MAX_TTS_IDB_ITEMS
= 25;\n\n function putTtsCacheRam(key, canonical) {\n if
(ttsOriginalWavCache.has(key)) {\n ttsOriginalWavCache.delete(key);\n }\n
ttsOriginalWavCache.set(key, canonical);\n while (ttsOriginalWavCache.size >
MAX_TTS_CACHE_ITEMS) {\n const oldestKey =
ttsOriginalWavCache.keys().next().value;\n
ttsOriginalWavCache.delete(oldestKey);\n }\n }\n\n async function
pruneTtsCacheIdb() {\n try {\n const all = await idbGetAll('ttsCache');\n if
(!all || all.length <= MAX_TTS_IDB_ITEMS) return;\n all.sort((a, b) =>
(a.lastUsedAt || 0) - (b.lastUsedAt || 0));\n const excessCount = all.length -
MAX_TTS_IDB_ITEMS;\n const keysToDelete = all.slice(0, excessCount).map((r) =>
r.key).filter(Boolean);\n await idbDeleteMany('ttsCache', keysToDelete);\n }
catch (_) {}\n }\n\n async function getTtsCachePersistent(key) {\n if
(ttsOriginalWavCache.has(key)) {\n const cached =
ttsOriginalWavCache.get(key);\n ttsOriginalWavCache.delete(key);\n
ttsOriginalWavCache.set(key, cached);\n return cached;\n }\n\n const rec = await
idbGet('ttsCache', key);\n if (!rec || !rec.wav) return null;\n\n let wavBuf =
null;\n if (rec.wav instanceof ArrayBuffer) {\n wavBuf = rec.wav;\n } else if
(ArrayBuffer.isView(rec.wav)) {\n wavBuf =
rec.wav.buffer.slice(rec.wav.byteOffset, rec.wav.byteOffset +
rec.wav.byteLength);\n }\n if (!wavBuf || wavBuf.byteLength < 64) return
null;\n\n const canonical = {\n cacheKey: key,\n originalWav: wavBuf,\n
isPatchableWav: Boolean(rec.isPatchableWav),\n needsDecodeForPitch:
!Boolean(rec.isPatchableWav),\n mimeType: rec.mimeType || 'audio/wav',\n
origSampleRate: Number(rec.origSampleRate) || 24000,\n blockAlign:
Number(rec.blockAlign) || 2,\n sampleRateOffset: Number(rec.sampleRateOffset)
|| 24,\n byteRateOffset: Number(rec.byteRateOffset) || 28,\n numChannels:
Number(rec.numChannels) || 1,\n bitsPerSample: Number(rec.bitsPerSample) || 16\n
};\n\n putTtsCacheRam(key, canonical);\n // Refresh LRU timestamp in IndexedDB
asynchronously\n idbPut('ttsCache', Object.assign({}, rec, { lastUsedAt:
Date.now() }));\n return canonical;\n }\n\n function putTtsCache(key, canonical)
{\n if (canonical) canonical.cacheKey = key;\n putTtsCacheRam(key, canonical);\n
if (!canonical || !canonical.originalWav) return;\n const record = {\n key,\n
wav: canonical.originalWav,\n isPatchableWav:
Boolean(canonical.isPatchableWav),\n mimeType: canonical.mimeType ||
'audio/wav',\n origSampleRate: canonical.origSampleRate || 24000,\n blockAlign:
canonical.blockAlign || 2,\n sampleRateOffset: canonical.sampleRateOffset
|| 24,\n byteRateOffset: canonical.byteRateOffset || 28,\n numChannels:
canonical.numChannels || 1,\n bitsPerSample: canonical.bitsPerSample || 16,\n
lastUsedAt: Date.now()\n };\n idbPut('ttsCache', record).then(() =>
pruneTtsCacheIdb());\n }\n\n function deleteTtsCache(key) {\n if (!key)
return;\n ttsOriginalWavCache.delete(key);\n idbDeleteMany('ttsCache', [key]);\n
}\n\n function getEffectiveTtsVoiceKey(ttsId) {\n if (!isFishTtsModel(ttsId))
{\n return resolveVoiceApiId(ttsId, state.voiceDraft.voice);\n }\n const d =
state.voiceDraft || {};\n const sampleId = String(d.fishSampleId ||
'').trim();\n if (sampleId) {\n const sampleHash = d.fishSampleHash ||
sampleId;\n const trHash = computeSimpleHash(String(d.fishSampleTranscript ||
'').trim());\n return `fish-sample:${sampleHash}:${trHash}`;\n }\n const
customId = sanitizeFishVoiceId(d.fishVoiceId);\n return customId ?
`fish-id:${customId}` : 'fish-default';\n }\n\n async function
loadFishSampleById(sampleId) {\n const id = String(sampleId || '').trim();\n if
(!id) return null;\n if (state.fishSamplesById[id] &&
state.fishSamplesById[id].base64) {\n return state.fishSamplesById[id];\n }\n
const rec = await idbGet('kv', `fishSample:${id}`);\n if (rec && rec.value &&
rec.value.base64) {\n state.fishSamplesById[id] = rec.value;\n return
rec.value;\n }\n return null;\n }\n\n async function
resolveActiveFishVoiceSpec(ttsId) {\n if (!isFishTtsModel(ttsId)) return null;\n
const d = state.voiceDraft || {};\n const sampleId = String(d.fishSampleId ||
'').trim();\n if (sampleId) {\n const sample = await
loadFishSampleById(sampleId);\n if (sample && sample.base64) {\n return {\n
mode: 'sample',\n sampleId,\n sampleHash: sample.hash || d.fishSampleHash ||
computeSimpleHash(sample.base64),\n format: sample.format === 'wav' ? 'wav' :
'mp3',\n base64: sample.base64,\n transcript: String(d.fishSampleTranscript ||
'').trim()\n };\n }\n }\n const customId = sanitizeFishVoiceId(d.fishVoiceId);\n
if (customId) {\n return { mode: 'id', voiceId: customId };\n }\n return { mode:
'default' };\n }\n\n async function fetchTtsChunkCanonicalWav(chunkText, ttsId,
voiceApiId, signal, samplingParams = null, fishSpec = null) {\n const
activeSampling = ttsModelSupportsSamplingParams(ttsId) ? samplingParams :
null;\n const samplingKey = formatTtsSamplingKey(activeSampling);\n const
cacheKey = samplingKey\n ?
`${ttsId}::${voiceApiId}::${samplingKey}::${chunkText}`\n :
`${ttsId}::${voiceApiId}::${chunkText}`;\n const cached = await
getTtsCachePersistent(cacheKey);\n if (cached) {\n return cached;\n }\n if
(signal && signal.aborted) {\n const abortErr = new Error('Aborted');\n
abortErr.name = 'AbortError';\n throw abortErr;\n }\n\n const ttsModelMeta =
TTS_MODELS.find((t) => t.id === ttsId) || TTS_MODELS[0];\n let resp;\n let
fallbackPcmRate = 0;\n\n if (ttsId === 'elevenlabs-byok') {\n const elKey =
(state.apiKeys.elevenlabs || '').trim();\n if (!elKey) {\n throw new Error('Не
задан ElevenLabs Key. Откройте меню слева → «API ключи».');\n }\n const url =
`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceApiId)}?output_format=pcm_24000`;\n
fallbackPcmRate = 24000;\n resp = await fetch(url, {\n method: 'POST',\n
headers: {\n 'Content-Type': 'application/json',\n Accept: 'audio/pcm,
audio/mpeg',\n 'xi-api-key': elKey\n },\n body: JSON.stringify({\n text:
chunkText,\n model_id: 'eleven_flash_v2_5'\n }),\n signal\n });\n } else {\n let
url = `${OPENROUTER_API_BASE}/audio/speech`;\n let apiKey =
(state.apiKeys.openrouter || '').trim();\n let isOpenRouter = true;\n\n if
(state.provider === 'direct') {\n const base = (state.apiKeys.customUrl ||
'').trim().replace(/\\/+$/, '');\n if (!base) {\n throw new Error('Не указан
Custom Endpoint URL в меню «API ключи».');\n }\n url =
/\\/audio\\/speech$/i.test(base) ? base : `${base}/audio/speech`;\n isOpenRouter
= false;\n } else if (!apiKey) {\n throw new Error('Не задан OpenRouter Key.
Откройте меню слева → «API ключи».');\n }\n\n const headers = {\n
'Content-Type': 'application/json',\n Accept: 'audio/wav, audio/mpeg, */*'\n
};\n if (apiKey) headers.Authorization = `Bearer ${apiKey}`;\n if (isOpenRouter)
{\n headers['HTTP-Referer'] = window.location.origin || 'https://localhost';\n
headers['X-Title'] = 'OpenRouter PWA';\n }\n\n const isFishModel =
isFishTtsModel(ttsId);\n const attemptOrder = [];\n const primaryFmt =
resolvePreferredTtsFormat(ttsId);\n attemptOrder.push(primaryFmt);\n const
fallbackCandidates = isFishModel ? ['mp3', 'wav'] : ['mp3', 'pcm', 'wav', ''];\n
fallbackCandidates.forEach((cand) => {\n if (!attemptOrder.includes(cand))
attemptOrder.push(cand);\n });\n\n let lastErrDetail = '';\n let lastErrStatus
= 0;\n const droppedSamplingFields = new Set();\n\n for (let aIdx = 0; aIdx <
attemptOrder.length; aIdx++) {\n if (signal && signal.aborted) {\n const
abortErr = new Error('Aborted');\n abortErr.name = 'AbortError';\n throw
abortErr;\n }\n\n const chosenFmt = attemptOrder[aIdx];\n fallbackPcmRate =
chosenFmt === 'pcm' ? 24000 : 0;\n\n // Always generate at speed 1.0 so the
cached WAV is pristine original audio\n const payload = {\n model: ttsId,\n
input: chunkText\n };\n if (isFishModel) {\n if (fishSpec && fishSpec.mode ===
'sample' && fishSpec.base64) {\n const refItem = {\n type: 'input_audio',\n
input_audio: {\n data: fishSpec.base64,\n format: fishSpec.format === 'wav' ?
'wav' : 'mp3'\n }\n };\n if (fishSpec.transcript) {\n refItem.text =
fishSpec.transcript.slice(0, 10000);\n }\n payload.input_references =
[refItem];\n } else if (fishSpec && fishSpec.mode === 'id' && fishSpec.voiceId)
{\n payload.voice = fishSpec.voiceId;\n }\n } else {\n payload.voice =
voiceApiId;\n payload.speed = 1.0;\n }\n if (chosenFmt) {\n
payload.response_format = chosenFmt;\n }\n if (activeSampling) {\n if (typeof
activeSampling.temperature === 'number' &&
!droppedSamplingFields.has('temperature')) {\n payload.temperature =
activeSampling.temperature;\n }\n if (typeof activeSampling.topP === 'number' &&
!droppedSamplingFields.has('top_p')) {\n payload.top_p = activeSampling.topP;\n
}\n if (typeof activeSampling.topK === 'number' &&
!droppedSamplingFields.has('top_k')) {\n payload.top_k = activeSampling.topK;\n
}\n }\n\n resp = await fetch(url, {\n method: 'POST',\n headers,\n body:
JSON.stringify(payload),\n signal\n });\n\n
captureRateLimitHeaders(resp.headers, ttsId);\n\n if (resp.ok) {\n if (aIdx > 0
&& (!isFishModel || chosenFmt === 'mp3' || chosenFmt === 'wav')) {\n
saveTtsFormatOverride(ttsId, chosenFmt);\n }\n break;\n }\n\n lastErrStatus =
resp.status;\n lastErrDetail = await parseResponseErrorText(resp);\n const
lowerErr = String(lastErrDetail || '').toLowerCase();\n\n // If upstream rejects
a sampling param (e.g. top_k/top_p/temperature), drop it and retry same format\n
if (\n activeSampling &&\n droppedSamplingFields.size < 3 &&\n (resp.status
=== 400 || resp.status === 422)\n ) {\n let droppedAny = false;\n if (typeof
activeSampling.topK === 'number' && (lowerErr.includes('top_k') ||
lowerErr.includes('topk'))) {\n if (!droppedSamplingFields.has('top_k')) {
droppedSamplingFields.add('top_k'); droppedAny = true; }\n }\n if (typeof
activeSampling.topP === 'number' && (lowerErr.includes('top_p') ||
lowerErr.includes('topp'))) {\n if (!droppedSamplingFields.has('top_p')) {
droppedSamplingFields.add('top_p'); droppedAny = true; }\n }\n if (typeof
activeSampling.temperature === 'number' && lowerErr.includes('temperature')) {\n
if (!droppedSamplingFields.has('temperature')) {
droppedSamplingFields.add('temperature'); droppedAny = true; }\n }\n if (\n
!droppedAny &&\n (lowerErr.includes('unrecognized') ||
lowerErr.includes('unknown field') || lowerErr.includes('extra_forbidden') ||
lowerErr.includes('additional properties'))\n ) {\n ['temperature', 'top_p',
'top_k'].forEach((k) => {\n if (!droppedSamplingFields.has(k)) {
droppedSamplingFields.add(k); droppedAny = true; }\n });\n }\n if (droppedAny)
{\n aIdx -= 1;\n continue;\n }\n }\n\n const mentionsNonFormatIssue =\n
lowerErr.includes('voice') ||\n lowerErr.includes('reference') ||\n
lowerErr.includes('speaker') ||\n lowerErr.includes('model') ||\n
lowerErr.includes('credit') ||\n lowerErr.includes('quota') ||\n
lowerErr.includes('rate limit');\n\n const isFormatRejection =\n
!mentionsNonFormatIssue &&\n (resp.status === 400 || resp.status === 415 ||
resp.status === 422) &&\n (\n lowerErr.includes('response_format') ||\n
lowerErr.includes('audio format') ||\n lowerErr.includes('output_format') ||\n
lowerErr.includes('unsupported format') ||\n lowerErr.includes('invalid format')
||\n lowerErr.includes('codec') ||\n lowerErr.includes('mime') ||\n
/\\b(?:wav|pcm|mp3|opus|aac|flac)\\b/.test(lowerErr)\n );\n\n if
(!isFormatRejection || aIdx === attemptOrder.length - 1) {\n throw new
Error(`TTS ошибка (${lastErrStatus}): ${lastErrDetail || 'сбой озвучки'}`);\n
}\n }\n }\n\n if (!resp.ok) {\n const detail = await
parseResponseErrorText(resp);\n throw new Error(`TTS ошибка (${resp.status}):
${detail || 'сбой озвучки'}`);\n }\n\n const contentType =
(resp.headers.get('content-type') || '').toLowerCase();\n if
(contentType.includes('application/json') || contentType.startsWith('text/'))
{\n const detail = await parseResponseErrorText(resp);\n throw new Error(`TTS
вернул ошибку вместо аудио: ${detail || contentType}`);\n }\n\n const rawBuf =
await resp.arrayBuffer();\n if (!rawBuf || rawBuf.byteLength < 256) {\n throw
new Error('TTS вернул пустое аудио (проверь Voice ID)');\n }\n\n const
containerKind = detectAudioContainerKind(rawBuf);\n if (containerKind ===
'text_error') {\n let errText = '';\n try {\n const txt = new
TextDecoder('utf-8').decode(rawBuf.slice(0, 1024));\n try {\n const j =
JSON.parse(txt);\n errText = (j && j.error && j.error.message) || (j &&
j.message) || txt;\n } catch (_) {\n errText = txt;\n }\n } catch (_) {}\n throw
new Error(`TTS ошибка: ${String(errText || 'некорректный ответ
сервера').slice(0, 220)}`);\n }\n\n // Always cache the untouched original audio
stream regardless of current pitch slider\n const canonical = await
normalizeToCanonicalWav(rawBuf, contentType, fallbackPcmRate, false);\n\n if
(canonical.isPatchableWav) {\n const durSec =
getCanonicalWavDurationSec(canonical);\n if (durSec !== null && durSec < 0.08 &&
chunkText.trim().length > 2) {\n throw new Error('TTS вернул пустое аудио (0
сек) — проверь Voice ID');\n }\n }\n\n canonical.cacheKey = cacheKey;\n
putTtsCache(cacheKey, canonical);\n\n let estCost = 0;\n if (ttsModelMeta) {\n
if (typeof ttsModelMeta.usdPer1MUtf8Bytes === 'number') {\n const utf8Bytes =
getUtf8ByteLength(chunkText);\n estCost = (utf8Bytes / 1000000) *
ttsModelMeta.usdPer1MUtf8Bytes;\n } else if (ttsModelMeta.usdPer1MChars) {\n
estCost = (chunkText.length / 1000000) * ttsModelMeta.usdPer1MChars;\n }\n }\n
recordUsageEntry({\n type: 'tts',\n modelId: ttsId,\n modelLabel: ttsModelMeta ?
ttsModelMeta.name : ttsId,\n chars: chunkText.length,\n cost: estCost,\n isFree:
Boolean(ttsModelMeta && ttsModelMeta.isFree)\n });\n
scheduleBalanceRefreshAfterRequest();\n\n return canonical;\n }\n\n function
revokeActiveTtsBlobUrl() {\n if (state.ttsActiveBlobUrl) {\n try {
URL.revokeObjectURL(state.ttsActiveBlobUrl); } catch (_) {}\n
state.ttsActiveBlobUrl = null;\n }\n }\n\n function stopActivePlayback() {\n
state.ttsSessionId += 1;\n clearTimeout(state.ttsPitchRepatchTimer);\n
state.ttsPitchRepatchTimer = null;\n\n if (state.ttsAbortController) {\n const
ctrl = state.ttsAbortController;\n state.ttsAbortController = null;\n try {
ctrl.abort(); } catch (_) {}\n }\n\n state.ttsPendingSeek = null;\n
state.ttsSeekInterrupt = null;\n state.ttsOnResumePrefetch = null;\n\n if
(state.ttsResolveCurrentPlay) {\n const resolvePrev =
state.ttsResolveCurrentPlay;\n state.ttsResolveCurrentPlay = null;\n try {
resolvePrev(); } catch (_) {}\n }\n\n ttsAudio.onended = null;\n
ttsAudio.onerror = null;\n ttsAudio.onloadedmetadata = null;\n
ttsAudio.onplaying = null;\n try { ttsAudio.pause(); } catch (_) {}\n
revokeActiveTtsBlobUrl();\n\n state.ttsCurrentChunk = null;\n
state.ttsAppliedPitch = 1.0;\n state.ttsPlayingMsgId = null;\n state.ttsPaused =
false;\n state.ttsActiveModelId = null;\n state.ttsActiveVoiceApiId = null;\n
state.ttsActiveSamplingKey = '';\n state.ttsPausedTime = 0;\n
state.ttsPausedDuration = 0;\n state.ttsPitchChangedWhilePaused = false;\n
resetTtsScrubState();\n updateTtsIcons();\n }\n\n function
applyLiveSpeedToPlayingAudio() {\n if (!state.ttsPlayingMsgId ||
!state.ttsCurrentChunk) return;\n const safeSpeed = Math.max(0.70,
Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));\n const appliedPitch =
state.ttsAppliedPitch || 1.0;\n const rate = Math.max(0.5, Math.min(4.0,
safeSpeed / appliedPitch));\n setPreservesPitch(ttsAudio, true);\n try {\n
ttsAudio.defaultPlaybackRate = rate;\n ttsAudio.playbackRate = rate;\n } catch
(_) {}\n }\n\n function repatchPlayingChunkWithCurrentPitch(forcePlay = false)
{\n if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;\n const chunk
= state.ttsCurrentChunk;\n const desiredPitch = Math.max(0.75, Math.min(1.25,
Number(state.voiceDraft.pitch) || 1.0));\n const needsPitchPatch =
Math.abs(desiredPitch - 1.0) >= 0.001;\n const hasPatchableWav =
Boolean(chunk.isPatchableWav || (chunk.decodedWav && chunk.decodedMeta));\n\n if
(!hasPatchableWav && !chunk.needsDecodeForPitch) return;\n if (state.ttsPaused
&& !forcePlay) {\n state.ttsPitchChangedWhilePaused = true;\n return;\n }\n\n
const sessionId = state.ttsSessionId;\n if (!hasPatchableWav && needsPitchPatch)
{\n ensureCanonicalPatchableWav(chunk).then(() => {\n if (state.ttsSessionId !==
sessionId || state.ttsCurrentChunk !== chunk) return;\n if (chunk.isPatchableWav
|| (chunk.decodedWav && chunk.decodedMeta)) {\n
repatchPlayingChunkWithCurrentPitch(forcePlay);\n }\n });\n return;\n }\n\n
const rawTime = Number.isFinite(ttsAudio.currentTime) && ttsAudio.currentTime
> 0\n ? ttsAudio.currentTime\n : (state.ttsPausedTime || 0);\n const rawDur =
Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0\n ?
ttsAudio.duration\n : (state.ttsPausedDuration || 0);\n const progress = rawDur
> 0 ? Math.max(0, Math.min(0.98, rawTime / rawDur)) : 0;\n\n const { blob,
appliedPitch, playbackRate } = buildPatchedPlaybackSource(\n chunk,\n
state.voiceDraft.speed,\n state.voiceDraft.pitch\n );\n state.ttsAppliedPitch =
appliedPitch;\n state.ttsPitchChangedWhilePaused = false;\n\n const oldOnEnded =
ttsAudio.onended;\n const oldOnError = ttsAudio.onerror;\n const oldOnPlaying =
ttsAudio.onplaying;\n const nextUrl = URL.createObjectURL(blob);\n
revokeActiveTtsBlobUrl();\n state.ttsActiveBlobUrl = nextUrl;\n\n const
enforceRepatchRate = () => {\n if (state.ttsSessionId !== sessionId) return;\n
const curSpeed = Math.max(0.70, Math.min(1.60, Number(state.voiceDraft.speed)
|| 1.0));\n const curRate = Math.max(0.5, Math.min(4.0, curSpeed /
(state.ttsAppliedPitch || 1.0)));\n setPreservesPitch(ttsAudio, true);\n try {\n
ttsAudio.defaultPlaybackRate = curRate;\n ttsAudio.playbackRate = curRate;\n }
catch (_) {}\n };\n\n state.ttsRepatching = true;\n ttsAudio.onloadedmetadata =
() => {\n if (state.ttsSessionId !== sessionId) return;\n if (progress > 0 &&
Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {\n try {
ttsAudio.currentTime = Math.min(ttsAudio.duration - 0.05, progress *
ttsAudio.duration); } catch (_) {}\n }\n state.ttsRepatching = false;\n
enforceRepatchRate();\n updateScrubBarUI();\n };\n ttsAudio.onplaying = () =>
{\n enforceRepatchRate();\n if (typeof oldOnPlaying === 'function') {\n try {
oldOnPlaying(); } catch (_) {}\n }\n };\n ttsAudio.onended = oldOnEnded;\n
ttsAudio.onerror = oldOnError;\n try {\n ttsAudio.defaultPlaybackRate =
playbackRate;\n ttsAudio.playbackRate = playbackRate;\n } catch (_) {}\n
ttsAudio.src = nextUrl;\n enforceRepatchRate();\n const p = ttsAudio.play();\n
if (p && typeof p.then === 'function') {\n p.then(() => {\n
enforceRepatchRate();\n }).catch(() => {});\n }\n }\n\n function
pauseActivePlayback() {\n if (!state.ttsPlayingMsgId || state.ttsPaused)
return;\n state.ttsPausedTime = Number.isFinite(ttsAudio.currentTime) ?
ttsAudio.currentTime : 0;\n state.ttsPausedDuration =
Number.isFinite(ttsAudio.duration) ? ttsAudio.duration : 0;\n try {
ttsAudio.pause(); } catch (_) {}\n state.ttsPaused = true;\n updateTtsIcons();\n
}\n\n function resumeActivePlaybackIfCompatible() {\n if (!state.ttsPlayingMsgId
|| !state.ttsPaused || !state.ttsCurrentChunk) return false;\n\n const
currentVoiceApiId = getEffectiveTtsVoiceKey(state.ttsId);\n const
currentSamplingKey =
formatTtsSamplingKey(getActiveTtsSamplingParams(state.ttsId));\n // Restart from
beginning ONLY if model, voice, or Gemini sampling params changed (requiring a
new TTS request)\n if (\n state.ttsActiveModelId !== state.ttsId ||\n
state.ttsActiveVoiceApiId !== currentVoiceApiId ||\n state.ttsActiveSamplingKey
!== currentSamplingKey\n ) {\n return false;\n }\n\n state.ttsPaused = false;\n
updateTtsIcons();\n setAudioSessionType('playback');\n if (typeof
state.ttsOnResumePrefetch === 'function') {\n const fn =
state.ttsOnResumePrefetch;\n state.ttsOnResumePrefetch = null;\n try { fn(); }
catch (_) {}\n }\n\n const desiredPitch = Math.max(0.75, Math.min(1.25,
Number(state.voiceDraft.pitch) || 1.0));\n const pitchDiff =
Math.abs(desiredPitch - (state.ttsAppliedPitch || 1.0));\n const canPitchRepatch
= Boolean(\n state.ttsCurrentChunk.isPatchableWav ||\n
(state.ttsCurrentChunk.decodedWav && state.ttsCurrentChunk.decodedMeta) ||\n
state.ttsCurrentChunk.needsDecodeForPitch\n );\n\n if (canPitchRepatch &&
(state.ttsPitchChangedWhilePaused || pitchDiff > 0.006)) {\n
repatchPlayingChunkWithCurrentPitch(true);\n return true;\n }\n\n
applyLiveSpeedToPlayingAudio();\n const p = ttsAudio.play();\n if (p && typeof
p.catch === 'function') {\n p.catch(() => {\n // Fallback if iOS released audio
buffer during long pause: rebuild Blob at saved time\n if (state.ttsPlayingMsgId
&& !state.ttsPaused && state.ttsCurrentChunk) {\n
repatchPlayingChunkWithCurrentPitch(true);\n }\n });\n }\n return true;\n }\n\n
function playCanonicalChunkOnSingleAudio(canonical, sessionId, onPlaybackStarted
= null, startFrac = 0, startPaused = false) {\n return new Promise((resolve,
reject) => {\n if (state.ttsSessionId !== sessionId) {\n resolve('aborted');\n
return;\n }\n\n setAudioSessionType('playback');\n state.ttsCurrentChunk =
canonical;\n const { blob, appliedPitch, playbackRate } =
buildPatchedPlaybackSource(\n canonical,\n state.voiceDraft.speed,\n
state.voiceDraft.pitch\n );\n state.ttsAppliedPitch = appliedPitch;\n\n const
blobUrl = URL.createObjectURL(blob);\n revokeActiveTtsBlobUrl();\n
state.ttsActiveBlobUrl = blobUrl;\n\n let settled = false;\n let startedNotified
= false;\n const safeStartFrac = Math.max(0, Math.min(0.99, Number(startFrac)
|| 0));\n let startOffsetApplied = safeStartFrac <= 0;\n\n const notifyStarted =
() => {\n if (startedNotified || state.ttsSessionId !== sessionId) return;\n
startedNotified = true;\n if (typeof onPlaybackStarted === 'function') {\n try {
onPlaybackStarted(); } catch (_) {}\n }\n };\n\n let cancelHandle = null;\n let
seekHandle = null;\n const finish = (err, reason = 'ended') => {\n if (settled)
return;\n settled = true;\n if (state.ttsResolveCurrentPlay === cancelHandle)
{\n state.ttsResolveCurrentPlay = null;\n }\n if (state.ttsSeekInterrupt ===
seekHandle) {\n state.ttsSeekInterrupt = null;\n }\n if
(state.ttsOnResumePrefetch) {\n state.ttsOnResumePrefetch = null;\n }\n
state.ttsRepatching = false;\n ttsAudio.onended = null;\n ttsAudio.onerror =
null;\n ttsAudio.onloadedmetadata = null;\n ttsAudio.onplaying = null;\n if
(err) reject(err);\n else resolve(reason);\n };\n cancelHandle = () =>
finish(null, 'aborted');\n seekHandle = () => {\n try { ttsAudio.pause(); }
catch (_) {}\n finish(null, 'seek');\n };\n state.ttsResolveCurrentPlay =
cancelHandle;\n state.ttsSeekInterrupt = seekHandle;\n\n const enforceRate = ()
=> {\n if (state.ttsSessionId !== sessionId) return;\n
setPreservesPitch(ttsAudio, true);\n const curSpeed = Math.max(0.70,
Math.min(1.60, Number(state.voiceDraft.speed) || 1.0));\n const curRate =
Math.max(0.5, Math.min(4.0, curSpeed / (state.ttsAppliedPitch || 1.0)));\n try
{\n ttsAudio.defaultPlaybackRate = curRate;\n ttsAudio.playbackRate = curRate;\n
} catch (_) {}\n };\n\n const applyStartOffsetIfReady = () => {\n if
(state.ttsSessionId !== sessionId) return;\n if (!startOffsetApplied &&
Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {\n const
targetTime = Math.max(0, Math.min(ttsAudio.duration - 0.05, safeStartFrac *
ttsAudio.duration));\n try { ttsAudio.currentTime = targetTime; } catch (_) {}\n
startOffsetApplied = true;\n if (state.ttsPaused) {\n state.ttsPausedTime =
targetTime;\n state.ttsPausedDuration = ttsAudio.duration;\n }\n
state.ttsRepatching = false;\n } else if (startPaused &&
Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {\n
state.ttsPausedTime = Number.isFinite(ttsAudio.currentTime) ?
ttsAudio.currentTime : 0;\n state.ttsPausedDuration = ttsAudio.duration;\n
state.ttsRepatching = false;\n }\n enforceRate();\n updateScrubBarUI();\n };\n\n
if (!startOffsetApplied) {\n state.ttsRepatching = true;\n }\n\n // Reset prior
SILENT_WAV_URL / previous chunk state cleanly before attaching handlers (iOS
WebKit fix)\n ttsAudio.onloadedmetadata = null;\n ttsAudio.onplaying = null;\n
ttsAudio.onended = null;\n ttsAudio.onerror = null;\n try { ttsAudio.pause(); }
catch (_) {}\n\n try {\n ttsAudio.defaultPlaybackRate = playbackRate;\n
ttsAudio.playbackRate = playbackRate;\n } catch (_) {}\n ttsAudio.src =
blobUrl;\n try { ttsAudio.load(); } catch (_) {}\n enforceRate();\n\n let
playStartedAt = 0;\n\n ttsAudio.onloadedmetadata = applyStartOffsetIfReady;\n
ttsAudio.onplaying = () => {\n enforceRate();\n };\n ttsAudio.onended = () =>
{\n const elapsedMs = playStartedAt ? (Date.now() - playStartedAt) : 0;\n const
dur = ttsAudio.duration;\n const cur = ttsAudio.currentTime;\n const
looksBrokenInstantEnd =\n !startPaused &&\n safeStartFrac < 0.85 &&\n elapsedMs
< 180 &&\n (!Number.isFinite(dur) || dur < 0.12 || cur < 0.05);\n if
(looksBrokenInstantEnd) {\n finish(null, 'instant_ended');\n return;\n }\n
finish(null, 'ended');\n };\n ttsAudio.onerror = () => finish(new Error('Ошибка
воспроизведения аудио'));\n\n if (startPaused) {\n state.ttsPaused = true;\n
state.ttsOnResumePrefetch = notifyStarted;\n try { ttsAudio.pause(); } catch (_)
{}\n if (ttsAudio.readyState >= 1) {\n applyStartOffsetIfReady();\n }\n
updateTtsIcons();\n return;\n }\n\n enforceRate();\n playStartedAt =
Date.now();\n const playPromise = ttsAudio.play();\n if (playPromise && typeof
playPromise.then === 'function') {\n playPromise\n .then(() => {\n playStartedAt
= Date.now();\n applyStartOffsetIfReady();\n notifyStarted();\n })\n
.catch((err) => {\n if (state.ttsSessionId !== sessionId) {\n finish(null,
'aborted');\n } else {\n finish(err || new Error('Автовоспроизведение
заблокировано iOS'));\n }\n });\n } else {\n applyStartOffsetIfReady();\n
notifyStarted();\n }\n });\n }\n\n function findMessageById(msgId) {\n const
chat = getActiveChat();\n if (chat) {\n const found = chat.messages.find((m) =>
m.id === msgId);\n if (found) return found;\n }\n for (let i = 0; i <
state.chats.length; i++) {\n const found = state.chats[i].messages.find((m) =>
m.id === msgId);\n if (found) return found;\n }\n return null;\n }\n\n async
function togglePlayback(msgId, fromUserGesture = true) {\n if (state.micState
!== 'idle') return;\n\n if (state.ttsPlayingMsgId === msgId) {\n if
(!state.ttsPaused) {\n if (state.ttsCurrentChunk && ttsAudio.src && ttsAudio.src
!== SILENT_WAV_URL) {\n pauseActivePlayback();\n } else {\n // Still fetching
first chunk before audio began -> cancel cleanly\n stopActivePlayback();\n }\n
return;\n }\n // Currently paused on the same message: resume unless voice or
TTS model changed\n if (resumeActivePlaybackIfCompatible()) {\n return;\n }\n
}\n\n stopActivePlayback();\n\n const msg = findMessageById(msgId);\n if (!msg)
return;\n\n const rawText = msg.role === 'user' ? (msg.text || '') :
(msg.plainText || '');\n const cleaned = cleanTextForTts(rawText,
state.ttsId);\n const chunks = chunkTextForTts(cleaned, state.ttsId);\n\n if
(chunks.length === 0) {\n showToast('Нет текста для озвучки');\n return;\n }\n\n
// Synchronous silent WAV prime inside tap gesture for iOS Safari autoplay &
background retention\n if (fromUserGesture) {\n
unlockAudioSyncInUserGesture(true);\n } else {\n
setAudioSessionType('playback');\n }\n\n const ttsId = state.ttsId;\n const
voiceApiId = getEffectiveTtsVoiceKey(ttsId);\n const samplingParams =
getActiveTtsSamplingParams(ttsId);\n const samplingKey =
formatTtsSamplingKey(samplingParams);\n\n const sessionId =
++state.ttsSessionId;\n const controller = new AbortController();\n
state.ttsAbortController = controller;\n state.ttsPlayingMsgId = msgId;\n
state.ttsPaused = false;\n state.ttsActiveModelId = ttsId;\n
state.ttsActiveVoiceApiId = voiceApiId;\n state.ttsActiveSamplingKey =
samplingKey;\n state.ttsPausedTime = 0;\n state.ttsPausedDuration = 0;\n
state.ttsPitchChangedWhilePaused = false;\n state.ttsChunkWeights =
chunks.map(getSpeakableCharWeight);\n state.ttsChunkActualSec = new
Array(chunks.length).fill(null);\n state.ttsChunkLoaded = new
Array(chunks.length).fill(false);\n state.ttsCanonicalChunks = new
Array(chunks.length).fill(null);\n state.ttsActiveChunkIndex = -1;\n
state.ttsLastChunkFrac = 0;\n state.ttsRepatching = false;\n
state.ttsPendingSeek = null;\n state.ttsSeekInterrupt = null;\n
state.ttsOnResumePrefetch = null;\n state.ttsScrubDragging = false;\n
state.ttsScrubDragPct = 0;\n updateTtsIcons();\n\n try {\n const fishSpec =
isFishTtsModel(ttsId) ? await resolveActiveFishVoiceSpec(ttsId) : null;\n if
(state.ttsSessionId !== sessionId) return;\n if (isFishTtsModel(ttsId) &&
state.voiceDraft.fishSampleId && (!fishSpec || fishSpec.mode !== 'sample')) {\n
showToast('Сэмпл не найден в памяти — используется ID / дефолт');\n }\n\n //
Hold at most 1 lookahead chunk (i + 1) buffered ahead of currently playing chunk
i.\n // Once chunk (i + 1) is ready in memory/cache, no further chunk (i + 2) is
requested\n // until chunk (i + 1) actually starts playing.\n const chunkBuffer
= new Array(chunks.length).fill(null);\n\n const ensureChunkRequested = (idx) =>
{\n if (idx < 0 || idx >= chunks.length) return null;\n if (state.ttsSessionId
!== sessionId) return null;\n if (!chunkBuffer[idx]) {\n const p =
fetchTtsChunkCanonicalWav(chunks[idx], ttsId, voiceApiId, controller.signal,
samplingParams, fishSpec)\n .then((canonical) => {\n if (state.ttsSessionId ===
sessionId) {\n state.ttsCanonicalChunks[idx] = canonical;\n
state.ttsChunkLoaded[idx] = true;\n const durSec =
getCanonicalWavDurationSec(canonical);\n if (durSec)
state.ttsChunkActualSec[idx] = durSec;\n updateScrubBarUI();\n }\n return
canonical;\n });\n p.catch(() => {});\n chunkBuffer[idx] = p;\n }\n return
chunkBuffer[idx];\n };\n\n ensureChunkRequested(0);\n\n let i = 0;\n let
startFrac = 0;\n let startPaused = false;\n\n while (i < chunks.length) {\n if
(state.ttsSessionId !== sessionId) return;\n\n const canonical =
state.ttsCanonicalChunks[i] || (await ensureChunkRequested(i));\n if
(state.ttsSessionId !== sessionId) return;\n\n if (state.ttsPendingSeek) {\n
const req = state.ttsPendingSeek;\n state.ttsPendingSeek = null;\n i =
req.chunkIndex;\n startFrac = req.chunkFrac;\n startPaused =
Boolean(req.paused);\n continue;\n }\n\n const hasPatchableWav =
Boolean(canonical.isPatchableWav || (canonical.decodedWav &&
canonical.decodedMeta));\n if (Math.abs((Number(state.voiceDraft.pitch) || 1.0)
- 1.0) >= 0.001 && !hasPatchableWav && canonical.needsDecodeForPitch) {\n await
ensureCanonicalPatchableWav(canonical);\n if (state.ttsSessionId !== sessionId)
return;\n }\n\n state.ttsActiveChunkIndex = i;\n state.ttsLastChunkFrac =
startFrac;\n updateScrubBarUI();\n\n // Trigger download ONLY for the single
immediate next chunk (i + 1) once chunk i starts playing\n let playResult;\n try
{\n playResult = await playCanonicalChunkOnSingleAudio(\n canonical,\n
sessionId,\n () => {\n if (i + 1 < chunks.length && !chunkBuffer[i + 1]) {\n
ensureChunkRequested(i + 1);\n }\n },\n startFrac,\n startPaused\n );\n } catch
(playErr) {\n if (state.ttsSessionId !== sessionId) return;\n if
(!canonical._decodedRetryDone && !canonical.isPatchableWav &&
canonical.originalWav) {\n canonical._decodedRetryDone = true;\n await
ensureCanonicalPatchableWav(canonical);\n if (state.ttsSessionId !== sessionId)
return;\n const decodedDur = getCanonicalWavDurationSec(canonical);\n if
((canonical.isPatchableWav || (canonical.decodedWav && canonical.decodedMeta))
&& decodedDur && decodedDur >= 0.12) {\n canonical.forceDecodedFallback =
true;\n state.ttsChunkActualSec[i] = decodedDur;\n updateScrubBarUI();\n
continue;\n }\n }\n if (canonical.cacheKey)
deleteTtsCache(canonical.cacheKey);\n throw playErr;\n }\n\n if
(state.ttsSessionId !== sessionId) return;\n\n if (playResult ===
'instant_ended') {\n if (!canonical._decodedRetryDone &&
!canonical.isPatchableWav && canonical.originalWav) {\n
canonical._decodedRetryDone = true;\n await
ensureCanonicalPatchableWav(canonical);\n if (state.ttsSessionId !== sessionId)
return;\n const decodedDur = getCanonicalWavDurationSec(canonical);\n if
((canonical.isPatchableWav || (canonical.decodedWav && canonical.decodedMeta))
&& decodedDur && decodedDur >= 0.12) {\n canonical.forceDecodedFallback =
true;\n state.ttsChunkActualSec[i] = decodedDur;\n updateScrubBarUI();\n
continue;\n }\n }\n if (canonical.cacheKey)
deleteTtsCache(canonical.cacheKey);\n throw new Error('Озвучка вернула пустое
или битое аудио — проверь Voice ID и попробуй снова');\n }\n\n if (playResult
=== 'seek' && state.ttsPendingSeek) {\n const req = state.ttsPendingSeek;\n
state.ttsPendingSeek = null;\n i = req.chunkIndex;\n startFrac =
req.chunkFrac;\n startPaused = Boolean(req.paused);\n continue;\n }\n\n
state.ttsLastChunkFrac = 1;\n updateScrubBarUI();\n i += 1;\n startFrac = 0;\n
startPaused = false;\n }\n } catch (err) {\n if (state.ttsSessionId !==
sessionId || (err && err.name === 'AbortError')) {\n return;\n }\n showToast(err
&& err.message ? err.message : 'Ошибка озвучки TTS');\n } finally {\n if
(state.ttsSessionId === sessionId) {\n state.ttsAbortController = null;\n
state.ttsCurrentChunk = null;\n state.ttsAppliedPitch = 1.0;\n
revokeActiveTtsBlobUrl();\n state.ttsPlayingMsgId = null;\n state.ttsPaused =
false;\n state.ttsActiveModelId = null;\n state.ttsActiveVoiceApiId = null;\n
state.ttsActiveSamplingKey = '';\n state.ttsPausedTime = 0;\n
state.ttsPausedDuration = 0;\n state.ttsPitchChangedWhilePaused = false;\n
resetTtsScrubState();\n updateTtsIcons();\n }\n }\n }\n\n function
applyTtsButtonState(btn, msgId) {\n const isTarget = msgId ===
state.ttsPlayingMsgId;\n const isPlaying = isTarget && !state.ttsPaused;\n const
isPaused = isTarget && state.ttsPaused;\n btn.innerHTML = isPlaying ?
ICONS.pauseAudio : ICONS.speaker;\n btn.classList.toggle('speaking',
isPlaying);\n btn.classList.toggle('active', isPaused);\n
btn.setAttribute('aria-label', isPlaying ? 'Пауза' : (isPaused ? 'Продолжить
озвучку' : 'Озвучить'));\n }\n\n function getCanonicalWavDurationSec(canonical)
{\n if (!canonical) return null;\n const buf = canonical.isPatchableWav ?
canonical.originalWav : (canonical.decodedWav || null);\n const meta =
canonical.isPatchableWav ? canonical : (canonical.decodedMeta || null);\n if
(!buf || !meta) return null;\n const byteRate = (meta.origSampleRate || 0) *
(meta.blockAlign || 0);\n if (!byteRate) return null;\n let dataBytes =
Math.max(0, buf.byteLength - 44);\n if (buf.byteLength >= 44) {\n const view =
new DataView(buf);\n let off = 12;\n while (off + 8 <= buf.byteLength) {\n const
id = String.fromCharCode(\n view.getUint8(off),\n view.getUint8(off + 1),\n
view.getUint8(off + 2),\n view.getUint8(off + 3)\n );\n const size =
view.getUint32(off + 4, true);\n if (id === 'data') {\n dataBytes =
Math.min(size, Math.max(0, buf.byteLength - (off + 8)));\n break;\n }\n off += 8
+ size + (size % 2);\n }\n }\n const sec = dataBytes / byteRate;\n return
Number.isFinite(sec) && sec > 0 ? sec : null;\n }\n\n function
getSpeakableCharWeight(chunkText) {\n if (!chunkText) return 1;\n const stripped
= String(chunkText)\n .replace(TTS_ANY_TOKEN_RE, ' ')\n .replace(/\\s+/g, ' ')\n
.trim();\n return Math.max(1, stripped.length);\n }\n\n function
resetTtsScrubState() {\n state.ttsChunkWeights = [];\n state.ttsChunkActualSec =
[];\n state.ttsChunkLoaded = [];\n state.ttsCanonicalChunks = [];\n
state.ttsActiveChunkIndex = -1;\n state.ttsLastChunkFrac = 0;\n
state.ttsRepatching = false;\n state.ttsSeekInterrupt = null;\n
state.ttsPendingSeek = null;\n state.ttsOnResumePrefetch = null;\n
state.ttsScrubDragging = false;\n state.ttsScrubDragPct = 0;\n if (ttsScrubBar)
{\n ttsScrubBar.classList.remove('is-scrubbing');\n }\n }\n\n function
computeTtsDurationModel() {\n const weights = state.ttsChunkWeights;\n if
(!state.ttsPlayingMsgId || !Array.isArray(weights) || weights.length === 0) {\n
return { durs: [], totalDur: 0, loadedDur: 0, maxLoadedChunkIdx: -1,
bufferedPct: 0 };\n }\n\n let sumActualSec = 0;\n let sumActualWeight = 0;\n for
(let k = 0; k < weights.length; k++) {\n const sec =
state.ttsChunkActualSec[k];\n if (typeof sec === 'number' && sec > 0) {\n
sumActualSec += sec;\n sumActualWeight += weights[k];\n }\n }\n const secPerChar
= sumActualWeight > 0 ? (sumActualSec / sumActualWeight) : 0.068;\n\n const durs
= new Array(weights.length);\n let totalDur = 0;\n for (let k = 0; k <
weights.length; k++) {\n const actual = state.ttsChunkActualSec[k];\n const d =
(typeof actual === 'number' && actual > 0) ? actual : (weights[k] *
secPerChar);\n durs[k] = d;\n totalDur += d;\n }\n\n let maxLoadedChunkIdx =
-1;\n let loadedDur = 0;\n for (let k = 0; k < weights.length; k++) {\n if
(state.ttsChunkLoaded[k] && state.ttsCanonicalChunks[k]) {\n maxLoadedChunkIdx =
k;\n loadedDur += durs[k];\n } else {\n break;\n }\n }\n\n const bufferedPct =
totalDur > 0 ? Math.max(0, Math.min(100, (loadedDur / totalDur) * 100)) : 0;\n
return { durs, totalDur, loadedDur, maxLoadedChunkIdx, bufferedPct };\n }\n\n
function computeTtsScrubMetrics() {\n const model = computeTtsDurationModel();\n
if (model.totalDur <= 0) {\n return { bufferedPct: 0, playedPct: 0 };\n }\n\n
const bufferedPct = model.bufferedPct;\n\n if (state.ttsScrubDragging) {\n const
clampedDrag = Math.max(0, Math.min(bufferedPct, state.ttsScrubDragPct));\n
state.ttsScrubDragPct = clampedDrag;\n return { bufferedPct, playedPct:
clampedDrag };\n }\n\n let playedPct = 0;\n const activeIdx =
state.ttsActiveChunkIndex;\n if (activeIdx >= 0 && activeIdx <
model.durs.length) {\n let completedDur = 0;\n for (let k = 0; k < activeIdx;
k++) {\n completedDur += model.durs[k];\n }\n\n let frac =
state.ttsLastChunkFrac || 0;\n if (state.ttsPaused) {\n if
(state.ttsPausedDuration > 0) {\n frac = Math.max(0, Math.min(1,
(state.ttsPausedTime || 0) / state.ttsPausedDuration));\n }\n } else if
(!state.ttsRepatching && ttsAudio.src && ttsAudio.src !== SILENT_WAV_URL &&
Number.isFinite(ttsAudio.duration) && ttsAudio.duration > 0) {\n frac =
Math.max(0, Math.min(1, (ttsAudio.currentTime || 0) / ttsAudio.duration));\n
state.ttsLastChunkFrac = frac;\n }\n\n const playedDur = completedDur +
(model.durs[activeIdx] * frac);\n playedPct = Math.max(0, Math.min(bufferedPct,
(playedDur / model.totalDur) * 100));\n }\n\n return { bufferedPct, playedPct
};\n }\n\n function mapPercentToChunkTarget(rawPct) {\n const model =
computeTtsDurationModel();\n if (model.maxLoadedChunkIdx < 0 || model.totalDur
<= 0 || model.loadedDur <= 0) {\n return null;\n }\n\n const clampedPct =
Math.max(0, Math.min(model.bufferedPct, Number(rawPct) || 0));\n const maxSec =
Math.max(0, model.loadedDur - 0.05);\n const targetSec = Math.max(0,
Math.min(maxSec, (clampedPct / 100) * model.totalDur));\n\n let acc = 0;\n for
(let k = 0; k <= model.maxLoadedChunkIdx; k++) {\n const segDur =
model.durs[k];\n if (targetSec < acc + segDur || k === model.maxLoadedChunkIdx)
{\n const localSec = Math.max(0, targetSec - acc);\n const chunkFrac = segDur
> 0 ? Math.max(0, Math.min(0.99, localSec / segDur)) : 0;\n return { chunkIndex:
k, chunkFrac, clampedPct };\n }\n acc += segDur;\n }\n return null;\n }\n\n
function seekActiveTtsToPercent(rawPct) {\n if (!state.ttsPlayingMsgId)
return;\n const target = mapPercentToChunkTarget(rawPct);\n if (!target) {\n
updateScrubBarUI();\n return;\n }\n\n if (\n target.chunkIndex ===
state.ttsActiveChunkIndex &&\n state.ttsCurrentChunk &&\n ttsAudio.src &&\n
ttsAudio.src !== SILENT_WAV_URL &&\n Number.isFinite(ttsAudio.duration) &&\n
ttsAudio.duration > 0\n ) {\n const newTime = Math.max(0,
Math.min(ttsAudio.duration - 0.05, target.chunkFrac * ttsAudio.duration));\n try
{ ttsAudio.currentTime = newTime; } catch (_) {}\n state.ttsLastChunkFrac =
target.chunkFrac;\n if (state.ttsPaused) {\n state.ttsPausedTime = newTime;\n
state.ttsPausedDuration = ttsAudio.duration;\n }\n updateScrubBarUI();\n
return;\n }\n\n state.ttsPendingSeek = {\n chunkIndex: target.chunkIndex,\n
chunkFrac: target.chunkFrac,\n paused: state.ttsPaused\n };\n
state.ttsLastChunkFrac = target.chunkFrac;\n if (typeof state.ttsSeekInterrupt
=== 'function') {\n state.ttsSeekInterrupt();\n } else {\n updateScrubBarUI();\n
}\n }\n\n function updateScrubBarUI() {\n const isPlaying =
Boolean(state.ttsPlayingMsgId && !state.ttsPaused);\n const isPaused =
Boolean(state.ttsPlayingMsgId && state.ttsPaused);\n\n if (scrubPlayBtn) {\n
scrubPlayBtn.innerHTML = isPlaying ? ICONS.pauseAudio : ICONS.playAudio;\n
scrubPlayBtn.classList.toggle('is-playing', isPlaying);\n
scrubPlayBtn.setAttribute('aria-label', isPlaying ? 'Пауза' : (isPaused ?
'Продолжить озвучку' : 'Озвучить последнее сообщение'));\n }\n\n if
(ttsScrubBar) {\n const { bufferedPct, playedPct } = computeTtsScrubMetrics();\n
ttsScrubBar.style.setProperty('--scrub-buffered',
`${bufferedPct.toFixed(2)}%`);\n
ttsScrubBar.style.setProperty('--scrub-progress', `${playedPct.toFixed(2)}%`);\n
}\n }\n\n function getLastPlayableAssistantMessage() {\n const chat =
getActiveChat();\n if (!chat || !Array.isArray(chat.messages)) return null;\n
for (let i = chat.messages.length - 1; i >= 0; i--) {\n const m =
chat.messages[i];\n if (m && m.role === 'assistant' && !m.isError &&
!m.liveThinking && (m.plainText || '').trim()) {\n return m;\n }\n }\n return
null;\n }\n\n const scrubDrag = {\n pointerId: null,\n startX: 0,\n dragging:
false,\n suppressClickUntil: 0\n };\n\n function
getScrubClampedPctForClientX(clientX) {\n if (!ttsScrubBar) return 0;\n const
rect = ttsScrubBar.getBoundingClientRect();\n if (!rect || rect.width <= 0)
return 0;\n const rawPct = ((clientX - rect.left) / rect.width) * 100;\n const {
bufferedPct } = computeTtsDurationModel();\n return Math.max(0,
Math.min(bufferedPct, rawPct));\n }\n\n function finishScrubDrag(commitSeek) {\n
if (scrubDrag.pointerId === null) return;\n const wasDragging =
scrubDrag.dragging;\n const pid = scrubDrag.pointerId;\n scrubDrag.pointerId =
null;\n scrubDrag.dragging = false;\n\n if (ttsScrubBar) {\n
ttsScrubBar.classList.remove('is-scrubbing');\n try {\n if
(ttsScrubBar.hasPointerCapture && ttsScrubBar.hasPointerCapture(pid)) {\n
ttsScrubBar.releasePointerCapture(pid);\n }\n } catch (_) {}\n }\n\n if
(wasDragging) {\n scrubDrag.suppressClickUntil = Date.now() + 400;\n const
finalPct = state.ttsScrubDragPct;\n state.ttsScrubDragging = false;\n if
(commitSeek) {\n seekActiveTtsToPercent(finalPct);\n } else {\n
updateScrubBarUI();\n }\n } else {\n state.ttsScrubDragging = false;\n }\n }\n\n
if (ttsScrubBar) {\n ttsScrubBar.addEventListener('pointerdown', (e) => {\n if
(state.micState !== 'idle') return;\n if (e.pointerType === 'mouse' && e.button
!== 0) return;\n if (!state.ttsPlayingMsgId) return;\n const model =
computeTtsDurationModel();\n if (model.bufferedPct <= 0) return;\n\n
scrubDrag.pointerId = e.pointerId;\n scrubDrag.startX = e.clientX;\n
scrubDrag.dragging = false;\n });\n\n window.addEventListener('pointermove', (e)
=> {\n if (scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId)
return;\n if (!state.ttsPlayingMsgId) {\n finishScrubDrag(false);\n return;\n
}\n\n if (!scrubDrag.dragging) {\n if (Math.abs(e.clientX - scrubDrag.startX)
< 6) return;\n scrubDrag.dragging = true;\n state.ttsScrubDragging = true;\n
ttsScrubBar.classList.add('is-scrubbing');\n try {
ttsScrubBar.setPointerCapture(e.pointerId); } catch (_) {}\n }\n\n const
clampedPct = getScrubClampedPctForClientX(e.clientX);\n state.ttsScrubDragPct =
clampedPct;\n updateScrubBarUI();\n });\n\n window.addEventListener('pointerup',
(e) => {\n if (scrubDrag.pointerId === null || e.pointerId !==
scrubDrag.pointerId) return;\n if (scrubDrag.dragging) {\n state.ttsScrubDragPct
= getScrubClampedPctForClientX(e.clientX);\n }\n finishScrubDrag(true);\n
});\n\n window.addEventListener('pointercancel', (e) => {\n if
(scrubDrag.pointerId === null || e.pointerId !== scrubDrag.pointerId) return;\n
finishScrubDrag(false);\n });\n\n ttsScrubBar.addEventListener('click', (e) =>
{\n if (Date.now() < scrubDrag.suppressClickUntil) {\n e.preventDefault();\n
e.stopPropagation();\n }\n }, true);\n }\n\n if (scrubPlayBtn) {\n
scrubPlayBtn.addEventListener('click', () => {\n if (state.micState !== 'idle')
return;\n if (Date.now() < scrubDrag.suppressClickUntil) return;\n if
(state.ttsPlayingMsgId) {\n togglePlayback(state.ttsPlayingMsgId, true);\n
return;\n }\n const lastAi = getLastPlayableAssistantMessage();\n if (!lastAi)
{\n showToast('Нет ответа ИИ для озвучки');\n return;\n }\n
togglePlayback(lastAi.id, true);\n });\n }\n\n function updateTtsIcons() {\n
document.querySelectorAll('[data-tts-btn]').forEach((btn) => {\n
applyTtsButtonState(btn, btn.dataset.ttsBtn);\n });\n updateScrubBarUI();\n
}\n\n /*
=========================================================================\n
MARKDOWN RENDERER & CODE BLOCK COPY DELEGATION\n
========================================================================= */\n
function isSafeRenderImageUrl(url) {\n const u = String(url || '').trim();\n
return /^https?:\\/\\//i.test(u) ||
/^data:image\\/(?:png|jpe?g|webp|gif|svg\\+xml|avif);base64,[A-Za-z0-9+/=]+$/i.test(u);\n
}\n\n function buildRenderedImageHtml(src, alt) {\n const cleanAlt = String(alt
|| 'Изображение').trim();\n return (\n `<span class=\"md-img-wrap\">` +\n `<img
class=\"md-img\" src=\"${src}\" alt=\"${cleanAlt}\" loading=\"lazy\"
decoding=\"async\" referrerpolicy=\"no-referrer\" data-lightbox-src=\"${src}\"
data-lightbox-title=\"${cleanAlt}\" data-fallback-url=\"${src}\">` +\n
`</span>`\n );\n }\n\n function applyBasicEmphasis(str) {\n let out = str;\n out
= out.replace(/\\*\\*([^*]+?)\\*\\*/g, '<strong>$1</strong>');\n out =
out.replace(/(^|[\\s(>])__([^_]+?)__(?=[\\s)<.,!?:;]|$)/g,
'$1<strong>$2</strong>');\n out =
out.replace(/(^|[\\s(>])\\*([^*\\n]+?)\\*(?=[\\s)<.,!?:;]|$)/g,
'$1<em>$2</em>');\n out = out.replace(/~~([^~]+?)~~/g, '<del>$1</del>');\n
return out;\n }\n\n function trimTrailingUrlPunctuation(rawUrl) {\n let url =
rawUrl;\n let trailing = '';\n while (url.length > 0) {\n const last =
url[url.length - 1];\n if (/[.,;:!?»”'\"]/.test(last)) {\n trailing = last +
trailing;\n url = url.slice(0, -1);\n continue;\n }\n if (last === ')') {\n
const opens = (url.match(/\\(/g) || []).length;\n const closes =
(url.match(/\\)/g) || []).length;\n if (closes > opens) {\n trailing = last +
trailing;\n url = url.slice(0, -1);\n continue;\n }\n }\n if (last === ']') {\n
const opens = (url.match(/\\[/g) || []).length;\n const closes =
(url.match(/\\]/g) || []).length;\n if (closes > opens) {\n trailing = last +
trailing;\n url = url.slice(0, -1);\n continue;\n }\n }\n break;\n }\n return {
url, trailing };\n }\n\n function formatInlineMarkdown(raw,
hideIncompleteTagTail = false) {\n const codeTokens = [];\n const mediaTokens =
[];\n const pushMedia = (html) => {\n const idx = mediaTokens.length;\n
mediaTokens.push(html);\n return `@@MDMEDIA_${idx}@@`;\n };\n\n let s =
escapeHtml(raw);\n\n // 1. Protect inline code spans first\n s =
s.replace(/`([^`\\n]+)`/g, (_, inner) => {\n const idx = codeTokens.length;\n
codeTokens.push(`<code>${inner}</code>`);\n return `@@INLINECODE_${idx}@@`;\n
});\n\n // 2. Always hide whitelisted TTS tags on screen (outside inline code)\n
s = stripWhitelistedTtsTags(s, hideIncompleteTagTail);\n\n // 3. Linked Markdown
Images: [![alt](imgUrl)](linkUrl)\n s = s.replace(\n
/\\[!\\[([^\\]]*)\\]\\(((?:https?:\\/\\/|data:image\\/)[^\\s()]+(?:\\([^\\s()]*\\)[^\\s()]*)*)(?:\\s+&quot;[^&]*&quot;)?\\)\\]\\((https?:\\/\\/[^\\s()]+(?:\\([^\\s()]*\\)[^\\s()]*)*)(?:\\s+&quot;[^&]*&quot;)?\\)/gi,\n
(full, alt, imgUrl, linkUrl) => {\n if (!isSafeRenderImageUrl(imgUrl)) return
full;\n return pushMedia(\n `<a class=\"md-link\" href=\"${linkUrl}\"
target=\"_blank\" rel=\"noopener noreferrer\">${buildRenderedImageHtml(imgUrl,
alt)}</a>`\n );\n }\n );\n\n // 4. Markdown Images: ![alt](url) or
![alt](data:image/...;base64,...)\n s = s.replace(\n
/!\\[([^\\]]*)\\]\\(((?:https?:\\/\\/|data:image\\/)[^\\s()]+(?:\\([^\\s()]*\\)[^\\s()]*)*)(?:\\s+&quot;[^&]*&quot;)?\\)/gi,\n
(full, alt, imgUrl) => {\n if (!isSafeRenderImageUrl(imgUrl)) return full;\n
return pushMedia(buildRenderedImageHtml(imgUrl, alt));\n }\n );\n\n // 5.
Markdown Links: [label](https://...) (supports balanced parens in URLs &
optional title)\n s = s.replace(\n
/\\[([^\\]]+)\\]\\(((?:https?:\\/\\/|mailto:)[^\\s()]+(?:\\([^\\s()]*\\)[^\\s()]*)*)(?:\\s+&quot;[^&]*&quot;)?\\)/gi,\n
(_, label, url) => {\n const styledLabel = applyBasicEmphasis(label);\n return
pushMedia(\n `<a class=\"md-link\" href=\"${url}\" target=\"_blank\"
rel=\"noopener noreferrer\">${styledLabel}</a>`\n );\n }\n );\n\n // 6.
Autolinks: <https://...> (escaped to &lt;https://...&gt;)\n s =
s.replace(/&lt;(https?:\\/\\/[^\\s<>]+)&gt;/gi, (_, url) => {\n return
pushMedia(\n `<a class=\"md-link\" href=\"${url}\" target=\"_blank\"
rel=\"noopener noreferrer\">${url}</a>`\n );\n });\n\n // 7. Bare http/https
URLs outside existing protected tokens\n s =
s.replace(/(^|[\\s(>«“])(https?:\\/\\/[^\\s<>]+)/gi, (full, prefix, rawUrl) =>
{\n const { url, trailing } = trimTrailingUrlPunctuation(rawUrl);\n if (!url)
return full;\n return (\n prefix +\n pushMedia(`<a class=\"md-link\"
href=\"${url}\" target=\"_blank\" rel=\"noopener noreferrer\">${url}</a>`) +\n
trailing\n );\n });\n\n // 8. Bare www.example.com links\n s =
s.replace(/(^|[\\s(>«“])(www\\.[a-z0-9-]+(?:\\.[a-z0-9-]+)+(?:\\/[^\\s<>]*)?)/gi,
(full, prefix, rawHost) => {\n const { url, trailing } =
trimTrailingUrlPunctuation(rawHost);\n if (!url) return full;\n return (\n
prefix +\n pushMedia(`<a class=\"md-link\" href=\"https://${url}\"
target=\"_blank\" rel=\"noopener noreferrer\">${url}</a>`) +\n trailing\n );\n
});\n\n // 9. Bold / Italic / Strikethrough (all URLs & image srcs are safely
protected)\n s = applyBasicEmphasis(s);\n\n // 10. Restore protected
links/images & inline code\n s = s.replace(/@@MDMEDIA_(\\d+)@@/g, (_, idx) =>
mediaTokens[Number(idx)] || '');\n s = s.replace(/@@INLINECODE_(\\d+)@@/g, (_,
idx) => codeTokens[Number(idx)] || '');\n return s;\n }\n\n function
renderTextSegmentToHtml(segment, isTrailingStream = false) {\n const lines =
segment.replace(/\\r\\n/g, '\\n').split('\\n');\n const out = [];\n let
paraLines = [];\n let listItems = [];\n\n const flushPara = () => {\n if
(paraLines.length === 0) return;\n const rendered = paraLines\n .map((item) =>
formatInlineMarkdown(item.text, item.isLast).trim())\n .filter(Boolean);\n if
(rendered.length > 0) {\n out.push(`<p>${rendered.join('<br>')}</p>`);\n }\n
paraLines = [];\n };\n\n const flushList = () => {\n if (listItems.length === 0)
return;\n const rendered = listItems\n .map((item) =>
formatInlineMarkdown(item.text, item.isLast).trim())\n .filter(Boolean);\n if
(rendered.length > 0) {\n out.push(`<ul>${rendered.map((it) =>
`<li>${it}</li>`).join('')}</ul>`);\n }\n listItems = [];\n };\n\n for (let i
= 0; i < lines.length; i++) {\n const line = lines[i];\n const trimmed =
line.trim();\n const isLastLine = isTrailingStream && i === lines.length
- 1;\n\n if (!trimmed) {\n flushPara();\n flushList();\n continue;\n }\n\n //
Headings (# .. ######)\n const hMatch = trimmed.match(/^#{1,6}\\s+(.+)$/);\n if
(hMatch) {\n flushPara();\n flushList();\n const hHtml =
formatInlineMarkdown(hMatch[1], isLastLine).trim();\n if (hHtml)
out.push(`<p><strong>${hHtml}</strong></p>`);\n continue;\n }\n\n // Unordered
or ordered list items\n const ulMatch =
trimmed.match(/^(?:[-*•]|\\d+\\.)\\s+(.+)$/);\n if (ulMatch) {\n flushPara();\n
listItems.push({ text: ulMatch[1], isLast: isLastLine });\n continue;\n }\n\n //
Blockquote\n const bqMatch = trimmed.match(/^>\\s?(.*)$/);\n if (bqMatch) {\n
flushPara();\n flushList();\n const bqHtml = formatInlineMarkdown(bqMatch[1],
isLastLine).trim();\n if (bqHtml) out.push(`<p
style=\"padding-left:10px;opacity:0.86;\">${bqHtml}</p>`);\n continue;\n }\n\n
// Horizontal rule\n if (/^([-*_]){3,}$/.test(trimmed)) {\n flushPara();\n
flushList();\n continue;\n }\n\n flushList();\n paraLines.push({ text: line,
isLast: isLastLine });\n }\n\n flushPara();\n flushList();\n return
out.join('');\n }\n\n function buildCodeBlockHtml(lang, codeText) {\n const
cleanLang = (lang || 'code').trim().slice(0, 24) || 'code';\n const trimmedCode
= codeText.replace(/^\\n/, '').replace(/\\n$/, '');\n return (\n `<div
class=\"code-block-wrap\">` +\n `<div class=\"code-block-head\">` +\n
`<span>${escapeHtml(cleanLang)}</span>` +\n `<button class=\"code-copy-btn\"
type=\"button\" data-code-copy>Копировать</button>` +\n `</div>` +\n
`<pre><code>${escapeHtml(trimmedCode)}</code></pre>` +\n `</div>`\n );\n }\n\n
function renderMarkdownToHtml(md, isStreaming = false) {\n if (!md) {\n return
isStreaming ? '<p><span class=\"stream-cursor\"></span></p>' : '';\n }\n\n const
src = String(md).replace(/\\r\\n/g, '\\n');\n const parts = [];\n const fenceRe
= /([^\\n`]*)\\n([\\s\\S]*?)```/g;\n let lastIdx = 0;\n let match;\n\n while
((match = fenceRe.exec(src)) !== null) {\n if (match.index > lastIdx) {\n const
before = src.slice(lastIdx, match.index);\n if (before.trim())
parts.push(renderTextSegmentToHtml(before));\n }\n
parts.push(buildCodeBlockHtml(match[1], match[2]));\n lastIdx =
fenceRe.lastIndex;\n }\n\n const tail = src.slice(lastIdx);\n if (tail) {\n //
Handle an unclosed fenced code block while streaming\n const openFence =
tail.match(/^([\\s\\S]*?)```([^\\n`])\n([\s\S])/);\n      if (openFence) {\n        if (openFence[1].trim()) {\n          parts.push(renderTextSegmentToHtml(openFence[1]));\n        }\n        parts.push(buildCodeBlockHtml(openFence[2], openFence[3]));\n      } else if (tail.trim()) {\n        parts.push(renderTextSegmentToHtml(tail, isStreaming));\n      }\n    }\n\n    let html = parts.join('');\n    if (!html && !isStreaming) {\n      const fallbackText = stripWhitelistedTtsTags(src, false);\n      html = `<p>{escapeHtml(fallbackText)};\n
} else if (!html && isStreaming) {\n html = '<p></p>';\n }\n\n if (isStreaming)
{\n const cursor = '<span class=\"stream-cursor\"></span>';\n if
(html.endsWith('</p>')) {\n html = html.slice(0, -4) + cursor + '</p>';\n } else
if (html.endsWith('</li></ul>')) {\n html = html.slice(0, -10) + cursor +
'</li></ul>';\n } else {\n html += cursor;\n }\n }\n\n return html;\n }\n\n //
Event delegation for Copy buttons & fullscreen image Lightbox inside chatFeed\n
chatFeed.addEventListener('click', (e) => {\n const lbTarget = e.target &&
e.target.closest ? e.target.closest('[data-lightbox-src]') : null;\n if
(lbTarget && state.micState === 'idle') {\n // If wrapped inside an <a> link,
let normal link navigation happen unless direct image\n if
(!lbTarget.closest('a.md-link')) {\n e.stopPropagation();\n
openImageLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxTitle
|| lbTarget.getAttribute('alt') || '');\n return;\n }\n }\n\n const btn =
e.target && e.target.closest ? e.target.closest('[data-code-copy]') : null;\n if
(!btn || state.micState !== 'idle') return;\n e.stopPropagation();\n const wrap
= btn.closest('.code-block-wrap');\n const codeEl = wrap ?
wrap.querySelector('pre code') : null;\n if (!codeEl) return;\n
copyToClipboard(codeEl.textContent || '');\n btn.textContent = 'Скопировано';\n
setTimeout(() => {\n if (btn.isConnected) btn.textContent = 'Копировать';\n
}, 1100);\n });\n\n // Graceful fallback if a remote AI markdown image fails to
load (hotlink block / 404)\n chatFeed.addEventListener('error', (e) => {\n const
img = e.target;\n if (!img || img.tagName !== 'IMG' || !img.matches('img.md-img,
img.ai-img-el')) return;\n const url = img.dataset.fallbackUrl ||
img.getAttribute('src') || '';\n if (!/^https?:\\/\\//i.test(url)) return;\n
const alt = img.getAttribute('alt') || 'Открыть изображение';\n const link =
document.createElement('a');\n link.className = 'md-img-fallback';\n link.href =
url;\n link.target = '_blank';\n link.rel = 'noopener noreferrer';\n
link.textContent =
{alt} ↗`;\n    const parentWrap = img.closest('.md-img-wrap');\n    if (parentWrap) parentWrap.replaceWith(link);\n    else img.replaceWith(link);\n  }, true);\n\n  function cancelActiveStreamHandle() {\n    if (state.streamRafId) {\n      cancelAnimationFrame(state.streamRafId);\n      state.streamRafId = null;\n    }\n    if (state.abortController) {\n      const ctrl = state.abortController;\n      state.abortController = null;\n      try { ctrl.abort(); } catch (_) {}\n    }\n  }\n\n  function abortGeneration(notify = true, removeIfEmpty = true) {\n    if (!state.generatingMsgId) return false;\n    const msgId = state.generatingMsgId;\n    const targetChatId = state.generatingChatId || state.activeChatId;\n    state.generatingMsgId = null;\n    state.generatingChatId = null;\n    cancelActiveStreamHandle();\n\n    const chat = state.chats.find((c) => c.id === targetChatId) || getActiveChat();\n    if (chat) {\n      const idx = chat.messages.findIndex((m) => m.id === msgId);\n      if (idx !== -1) {\n        const msg = chat.messages[idx];\n        const hasContent = Boolean(msg.plainText && msg.plainText.trim().length > 0);\n        msg.liveThinking = null;\n        msg.streaming = false;\n        if (hasContent) {\n          msg.html = renderMarkdownToHtml(msg.plainText, false);\n        } else if (removeIfEmpty) {\n          chat.messages.splice(idx, 1);\n        }\n        persistChat(chat);\n      }\n    }\n    syncSendButton();\n    renderFeed();\n    if (notify) showToast('Генерация прервана');\n    return true;\n  }\n\n  function patchStreamingMessageDOM(msg) {\n    if (!msg) return;\n    const block = chatFeed.querySelector(`.msg-block[data-msg-id=\"{msg.id}"]);\n
if (!block) return;\n\n const isNearBottom = (chatFeed.scrollHeight -
chatFeed.scrollTop - chatFeed.clientHeight) < 110;\n const footer =
block.querySelector('.msg-footer');\n\n if (msg.liveThinking) {\n let liveRow =
block.querySelector('.live-thinking-row');\n if (!liveRow) {\n const oldAi =
block.querySelector('.ai-content');\n if (oldAi) oldAi.remove();\n liveRow =
document.createElement('div');\n liveRow.className = 'live-thinking-row';\n
liveRow.innerHTML = \n <div class="gemini-dot-spinner" aria-hidden="true">\n \n
\n <span class="live-thinking-text">\n ;\n block.insertBefore(liveRow, footer ||
null);\n }\n const txtEl = liveRow.querySelector('.live-thinking-text');\n if
(txtEl) txtEl.textContent = msg.liveThinking;\n } else {\n const liveRow =
block.querySelector('.live-thinking-row');\n if (liveRow) liveRow.remove();\n\n
let aiContent = block.querySelector('.ai-content');\n if (!aiContent) {\n
aiContent = document.createElement('div');\n aiContent.className = msg-body
ai-content{msg.collapsed ? ' clamped' : ''}`;\n        block.insertBefore(aiContent, footer || null);\n      }\n      if (msg.isError && msg.html) {\n        aiContent.innerHTML = msg.html;\n      } else {\n        const dpView = extractDevPatchDisplayParts(msg.plainText || '', Boolean(msg.streaming));\n        const visibleMd = dpView.hasAnyMarker ? dpView.cleanComment : (msg.plainText || '');\n        aiContent.innerHTML = renderMarkdownToHtml(visibleMd, Boolean(msg.streaming) && !dpView.isStreamingPatch);\n        let streamPill = block.querySelector('.dev-patch-streaming-pill');\n        if (dpView.isStreamingPatch && msg.streaming) {\n          if (!streamPill) {\n            streamPill = document.createElement('div');\n            streamPill.className = 'dev-patch-streaming-pill';\n            block.insertBefore(streamPill, footer || null);\n          }\n          const bCount = dpView.blockCount + 1;\n          streamPill.textContent = `Receiving patch block #{bCount}…;\n
} else if (streamPill) {\n streamPill.remove();\n }\n }\n\n if
(Array.isArray(msg.images) && msg.images.length > 0) {\n let imgGrid =
block.querySelector('.ai-images-grid');\n if (!imgGrid) {\n imgGrid =
document.createElement('div');\n imgGrid.className = 'ai-images-grid';\n
block.insertBefore(imgGrid, footer || null);\n }\n if (imgGrid.childElementCount
!== msg.images.length) {\n imgGrid.innerHTML = '';\n msg.images.forEach((im) =>
{\n if (!im || !im.url || !isSafeRenderImageUrl(im.url)) return;\n const imgEl =
document.createElement('img');\n imgEl.className = 'ai-img-el';\n imgEl.src =
im.url;\n imgEl.alt = im.alt || 'Изображение';\n imgEl.loading = 'lazy';\n
imgEl.decoding = 'async';\n imgEl.referrerPolicy = 'no-referrer';\n
imgEl.dataset.lightboxSrc = im.url;\n imgEl.dataset.lightboxTitle = im.alt ||
'Изображение';\n imgEl.dataset.fallbackUrl = im.url;\n
imgGrid.appendChild(imgEl);\n });\n }\n }\n }\n\n if (isNearBottom) {\n
chatFeed.scrollTop = chatFeed.scrollHeight;\n }\n updateScrollBottomBtn();\n
}\n\n function scheduleStreamDOMUpdate(msg) {\n if (state.streamRafId) return;\n
state.streamRafId = requestAnimationFrame(() => {\n state.streamRafId = null;\n
if (state.generatingMsgId === msg.id) {\n patchStreamingMessageDOM(msg);\n }\n
});\n }\n\n function renderFeed(scrollToBottom = false) {\n const chat =
getActiveChat();\n chatFeed.innerHTML = '';\n\n if (!chat ||
chat.messages.length === 0) {\n const empty = document.createElement('div');\n
empty.className = 'chat-empty';\n empty.innerHTML = \n <div
class="chat-empty-title">Новый диалог\n <div style="font-size:14px;">Напишите
сообщение или запишите голос\n ;\n chatFeed.appendChild(empty);\n
updateScrollBottomBtn();\n return;\n }\n\n chat.messages.forEach((msg) => {\n
const block = document.createElement('article');\n block.className =
'msg-block';\n block.dataset.msgId = msg.id;\n\n if (msg.role === 'user') {\n
const isEditingThis = state.editingMsgId === msg.id;\n const card =
document.createElement('div');\n card.className =
msg-user-card{!isEditingThis && msg.collapsed ? ' collapsed' : ''}`;\n\n        if (isEditingThis) {\n          card.style.width = '100%';\n          card.style.maxWidth = '100%';\n\n          const editTa = document.createElement('textarea');\n          editTa.value = state.editingMsgDraft;\n          editTa.rows = 2;\n          editTa.setAttribute('aria-label', 'Редактировать сообщение');\n          editTa.style.cssText = [\n            'width:100%',\n            'min-height:64px',\n            'max-height:220px',\n            'padding:9px 11px',\n            'border-radius:12px',\n            'background-color:var(--menu-dark)',\n            'color:var(--text-input)',\n            'caret-color:var(--text-input)',\n            'font-family:var(--font-sans)',\n            'font-size:16px',\n            'line-height:1.45',\n            'resize:none',\n            'overflow-y:auto',\n            '-webkit-overflow-scrolling:touch',\n            'display:block'\n          ].join(';');\n\n          const autoGrowEditTa = () => {\n            editTa.style.height = 'auto';\n            editTa.style.height = `{Math.max(64,
Math.min(editTa.scrollHeight, 220))}px;\n };\n\n
editTa.addEventListener('input', () => {\n state.editingMsgDraft =
editTa.value;\n autoGrowEditTa();\n });\n\n editTa.addEventListener('keydown',
(e) => {\n e.stopPropagation();\n if (e.key === 'Escape') {\n
e.preventDefault();\n cancelInlineUserEdit();\n } else if (e.key === 'Enter' &&
(e.metaKey || e.ctrlKey)) {\n e.preventDefault();\n
submitInlineUserEdit(msg.id);\n }\n });\n\n const btnBar =
document.createElement('div');\n btnBar.style.cssText =
'display:flex;justify-content:flex-end;gap:8px;margin-top:9px;';\n\n const
cancelBtn = document.createElement('button');\n cancelBtn.type = 'button';\n
cancelBtn.textContent = 'Отмена';\n cancelBtn.style.cssText = [\n
'height:34px',\n 'padding:0 13px',\n 'border-radius:9999px',\n
'background-color:var(--surface-composer)',\n 'color:var(--menu-text)',\n
'font-size:13px',\n 'font-weight:500'\n ].join(';');\n
cancelBtn.addEventListener('click', () => cancelInlineUserEdit());\n\n const
submitBtn = document.createElement('button');\n submitBtn.type = 'button';\n
submitBtn.textContent = 'Отправить';\n submitBtn.style.cssText = [\n
'height:34px',\n 'padding:0 14px',\n 'border-radius:9999px',\n
'background-color:var(--save-bg)',\n 'color:var(--save-fg)',\n
'font-size:13px',\n 'font-weight:500'\n ].join(';');\n
submitBtn.addEventListener('click', () => submitInlineUserEdit(msg.id));\n\n
btnBar.appendChild(cancelBtn);\n btnBar.appendChild(submitBtn);\n
card.appendChild(editTa);\n card.appendChild(btnBar);\n\n
requestAnimationFrame(() => {\n if (!editTa.isConnected) return;\n
autoGrowEditTa();\n editTa.focus();\n try {
editTa.setSelectionRange(editTa.value.length, editTa.value.length); } catch (_)
{}\n try { card.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch
(_) {}\n });\n } else {\n const hasAtts = Array.isArray(msg.attachments) &&
msg.attachments.length > 0;\n const hasText = Boolean(msg.text &&
msg.text.trim());\n\n if (hasAtts) {\n const attRow =
document.createElement('div');\n attRow.className =
msg-attachments-row{!hasText ? ' only-attachments' : ''}`;\n            msg.attachments.forEach((att) => {\n              if (!att) return;\n              if (att.kind === 'image' && att.dataUrl) {\n                const img = document.createElement('img');\n                img.className = 'msg-att-img';\n                img.src = att.dataUrl;\n                img.alt = att.name || 'Фото';\n                img.loading = 'lazy';\n                img.dataset.lightboxSrc = att.dataUrl;\n                img.dataset.lightboxTitle = att.name || 'Фото';\n                attRow.appendChild(img);\n              } else {\n                const chip = document.createElement('div');\n                chip.className = 'msg-att-chip';\n                chip.innerHTML = `<span class=\"attach-file-badge\">{escapeHtml(getAttachmentBadgeLabel(att))}<span
class="msg-att-chip-name">{escapeHtml(att.name || 'Файл')}</span>`;\n                attRow.appendChild(chip);\n              }\n            });\n            card.appendChild(attRow);\n          }\n\n          if (hasText) {\n            const textEl = document.createElement('div');\n            textEl.className = `msg-body{msg.collapsed
? ' clamped' : ''};\n textEl.textContent = msg.text;\n
card.appendChild(textEl);\n }\n\n if (msg.collapsed) {\n
card.addEventListener('click', () => {\n if (state.micState !== 'idle')
return;\n msg.collapsed = false;\n persistChat(chat);\n renderFeed();\n });\n
}\n }\n\n block.appendChild(card);\n } else {\n if (msg.liveThinking) {\n const
liveRow = document.createElement('div');\n liveRow.className =
'live-thinking-row';\n liveRow.innerHTML = \n <div class="gemini-dot-spinner"
aria-hidden="true">\n \n \n <span
class="live-thinking-text">{escapeHtml(msg.liveThinking)}</span>\n          `;\n          block.appendChild(liveRow);\n        } else {\n          const dpView = (!msg.isError && msg.plainText)\n            ? extractDevPatchDisplayParts(msg.plainText, Boolean(msg.streaming))\n            : { cleanComment: msg.plainText || '', rawPatches: '', blockCount: 0, hasAnyMarker: false, isStreamingPatch: false };\n          const hasDevDisplay = Boolean(dpView.hasAnyMarker || msg.devPatch);\n\n          const aiContent = document.createElement('div');\n          aiContent.className = `msg-body ai-content{msg.collapsed
? ' clamped' : ''};\n if (msg.isError && msg.html) {\n aiContent.innerHTML =
msg.html;\n } else if (msg.streaming) {\n const streamMd = dpView.hasAnyMarker ?
dpView.cleanComment : (msg.plainText || '');\n aiContent.innerHTML =
renderMarkdownToHtml(streamMd, !dpView.isStreamingPatch);\n } else if
(hasDevDisplay) {\n aiContent.innerHTML = dpView.cleanComment\n ?
renderMarkdownToHtml(dpView.cleanComment, false)\n : '';\n } else if
(msg.plainText && (String(msg.id || '').startsWith('a-') ||
hasWhitelistedTtsTag(msg.plainText) || !msg.html)) {\n // Re-render real AI
replies dynamically so images, links & TTS-tag toggle always render up-to-date\n
aiContent.innerHTML = renderMarkdownToHtml(msg.plainText, false);\n } else if
(msg.html) {\n aiContent.innerHTML = msg.html;\n } else {\n aiContent.innerHTML
= renderMarkdownToHtml(msg.plainText || '', false);\n }\n if (msg.collapsed) {\n
aiContent.style.cursor = 'pointer';\n aiContent.addEventListener('click', () =>
{\n if (state.micState !== 'idle') return;\n msg.collapsed = false;\n
persistChat(chat);\n renderFeed();\n });\n }\n if (aiContent.innerHTML ||
msg.streaming) {\n block.appendChild(aiContent);\n }\n\n if
(dpView.isStreamingPatch && msg.streaming) {\n const streamPill =
document.createElement('div');\n streamPill.className =
'dev-patch-streaming-pill';\n streamPill.textContent = Receiving patch block
#{dpView.blockCount + 1}…`;\n            block.appendChild(streamPill);\n          }\n\n          if (!msg.streaming && !msg.collapsed && dpView.rawPatches) {\n            const spoiler = document.createElement('details');\n            spoiler.className = 'dev-patch-spoiler';\n            const sum = document.createElement('summary');\n            const labelCount = dpView.blockCount > 0 ? ` ({dpView.blockCount}):
'';\n sum.innerHTML =Show patches${labelCount}<span
style="font-size:11px;opacity:0.7;">▼;\n const body =
document.createElement('div');\n body.className = 'dev-patch-spoiler-body';\n
const pre = document.createElement('pre');\n const code =
document.createElement('code');\n code.textContent = dpView.rawPatches;\n
pre.appendChild(code);\n body.appendChild(pre);\n spoiler.appendChild(sum);\n
spoiler.appendChild(body);\n block.appendChild(spoiler);\n }\n\n if
(!msg.streaming && msg.devPatch) {\n const dp = msg.devPatch;\n const bar =
document.createElement('div');\n bar.className = dev-patch-bar
{dp.status === 'ok' ? 'is-ok' : 'is-err'}`;\n            const statusSpan = document.createElement('span');\n            statusSpan.className = 'dev-patch-status-text';\n\n            const modifiedSlots = Array.isArray(dp.slots) && dp.slots.length > 0\n              ? dp.slots\n              : (dp.status === 'ok'\n                ? [{\n                    slot: inferDevSlotFromName(dp.fileName || ''),\n                    fileName: dp.fileName || 'file.js',\n                    applied: dp.applied || 0\n                  }]\n                : []);\n\n            if (dp.status === 'ok') {\n              if (modifiedSlots.length > 1) {\n                const summary = modifiedSlots\n                  .map((s) => `{s.fileName}
(${s.applied}))\n .join(', ');\n statusSpan.textContent = Patched:
{dp.applied}/{dp.total} · ${summary};\n } else {\n const only =
modifiedSlots[0];\n statusSpan.textContent = Patched: {dp.applied}/{dp.total}
blocks applied{only && only.fileName ? ` ({only.fileName}) : ''};\n }\n } else
{\n statusSpan.textContent = dp.error || 'Patch failed (files unchanged)';\n }\n
bar.appendChild(statusSpan);\n\n if (dp.status === 'ok' && modifiedSlots.length
> 0) {\n const acts = document.createElement('div');\n acts.className =
'dev-patch-actions';\n modifiedSlots.forEach((item) => {\n const slotKey =
item.slot === 'html' ? 'html' : 'js';\n const slotObj =
state.devTools.files[slotKey];\n const dlName = (slotObj && slotObj.file &&
slotObj.file.name) || item.fileName || slotObj.targetPath;\n const targetPath =
(slotObj && slotObj.targetPath) || (slotKey === 'html' ? 'index.html' :
'app.js');\n\n const dlBtn = document.createElement('button');\n dlBtn.type =
'button';\n dlBtn.className = 'dev-patch-dl-btn';\n dlBtn.textContent = Download
${dlName};\n dlBtn.addEventListener('click', (e) => {\n e.stopPropagation();\n
if (state.micState !== 'idle') return;\n downloadDevSlotFile(slotKey);\n });\n
acts.appendChild(dlBtn);\n\n const pushBtn = document.createElement('button');\n
pushBtn.type = 'button';\n pushBtn.className = 'dev-patch-push-btn';\n
pushBtn.dataset.devPushSlot = slotKey;\n pushBtn.dataset.devPushDefault = Push
${targetPath};\n applyPushButtonAppearance(pushBtn, slotKey, Push
${targetPath});\n pushBtn.addEventListener('click', (e) => {\n
e.stopPropagation();\n if (state.micState !== 'idle') return;\n
requestPushSlotToGithub(slotKey);\n });\n acts.appendChild(pushBtn);\n });\n
const pvBtn = document.createElement('button');\n pvBtn.type = 'button';\n
pvBtn.className = 'dev-patch-preview-btn';\n pvBtn.textContent = '▶ Preview';\n
pvBtn.addEventListener('click', (e) => {\n e.stopPropagation();\n if
(state.micState !== 'idle') return;\n openDevPreview();\n });\n
acts.appendChild(pvBtn);\n\n bar.appendChild(acts);\n }\n\n
block.appendChild(bar);\n }\n\n if (Array.isArray(msg.images) &&
msg.images.length > 0 && !msg.collapsed) {\n const imgGrid =
document.createElement('div');\n imgGrid.className = 'ai-images-grid';\n
msg.images.forEach((im) => {\n if (!im || !im.url ||
!isSafeRenderImageUrl(im.url)) return;\n const imgEl =
document.createElement('img');\n imgEl.className = 'ai-img-el';\n imgEl.src =
im.url;\n imgEl.alt = im.alt || 'Изображение';\n imgEl.loading = 'lazy';\n
imgEl.decoding = 'async';\n imgEl.referrerPolicy = 'no-referrer';\n
imgEl.dataset.lightboxSrc = im.url;\n imgEl.dataset.lightboxTitle = im.alt ||
'Изображение';\n imgEl.dataset.fallbackUrl = im.url;\n
imgGrid.appendChild(imgEl);\n });\n if (imgGrid.childElementCount > 0) {\n
block.appendChild(imgGrid);\n }\n }\n\n if (Array.isArray(msg.citations) &&
msg.citations.length > 0 && !msg.collapsed) {\n const citRow =
document.createElement('div');\n citRow.className = 'ai-citations-row';\n
msg.citations.forEach((c) => {\n if (!c || !c.url ||
!/^https?:\/\//i.test(c.url)) return;\n const a = document.createElement('a');\n
a.className = 'ai-citation-chip';\n a.href = c.url;\n a.target = 'blank';\n
a.rel = 'noopener noreferrer';\n let label = c.title || '';\n if (!label) {\n
try { label = new URL(c.url).hostname.replace(/^www\./, ''); } catch () { label
= c.url; }\n }\n a.innerHTML = <span>${escapeHtml(label)}</span><span
style=\"opacity:0.65;flex-shrink:0;\">↗</span>;\n citRow.appendChild(a);\n });\n
if (citRow.childElementCount > 0) {\n block.appendChild(citRow);\n }\n }\n }\n
}\n\n const footer = document.createElement('div');\n footer.className =
'msg-footer';\n\n const actions = document.createElement('div');\n
actions.className = 'msg-actions';\n\n const copyBtn =
document.createElement('button');\n copyBtn.className = 'msg-icon-btn';\n
copyBtn.setAttribute('aria-label', 'Копировать');\n copyBtn.innerHTML =
ICONS.copy;\n copyBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n let raw = msg.role === 'user' ? msg.text : (msg.plainText ||
'');\n if (msg.role === 'assistant') {\n const dpCopy =
extractDevPatchDisplayParts(raw, false);\n if (dpCopy.hasAnyMarker &&
dpCopy.cleanComment) {\n raw = dpCopy.cleanComment;\n }\n raw =
stripTtsTagsOutsideCode(raw, false);\n }\n copyToClipboard(raw);\n
copyBtn.innerHTML = ICONS.check;\n copyBtn.classList.add('active');\n
setTimeout(() => {\n copyBtn.innerHTML = ICONS.copy;\n
copyBtn.classList.remove('active');\n }, 1100);\n });\n\n const delBtn =
document.createElement('button');\n delBtn.className = 'msg-icon-btn';\n
delBtn.setAttribute('aria-label', 'Удалить');\n delBtn.innerHTML =
ICONS.trash;\n delBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n if (state.openInfoMsgId === msg.id) closePopover();\n let
aborted = false;\n if (state.generatingMsgId === msg.id) {\n
state.generatingMsgId = null;\n state.generatingChatId = null;\n
cancelActiveStreamHandle();\n syncSendButton();\n aborted = true;\n }\n if
(state.ttsPlayingMsgId === msg.id) {\n stopActivePlayback();\n aborted = true;\n
}\n chat.messages = chat.messages.filter((m) => m.id !== msg.id);\n
persistChat(chat);\n renderFeed();\n if (aborted) showToast('Процесс прерван ·
сообщение удалено');\n });\n\n const ttsBtn =
document.createElement('button');\n ttsBtn.className = 'msg-icon-btn';\n
ttsBtn.dataset.ttsBtn = msg.id;\n applyTtsButtonState(ttsBtn, msg.id);\n
ttsBtn.addEventListener('click', () => togglePlayback(msg.id));\n\n const
infoBtn = document.createElement('button');\n infoBtn.className =
'msg-icon-btn';\n infoBtn.setAttribute('aria-label', 'Информация о
сообщении');\n infoBtn.innerHTML = ICONS.moreDots;\n
infoBtn.addEventListener('click', (e) => {\n if (state.micState !== 'idle')
return;\n e.stopPropagation();\n openPopover('info', infoBtn, msg);\n });\n\n
const foldBtn = document.createElement('button');\n foldBtn.className =
msg-icon-btn collapse-btn${msg.collapsed ? '' : ' is-expanded'};\n
foldBtn.setAttribute('aria-label', msg.collapsed ? 'Развернуть' : 'Свернуть');\n
foldBtn.innerHTML = ICONS.chevron;\n foldBtn.addEventListener('click', () => {\n
if (state.micState !== 'idle') return;\n msg.collapsed = !msg.collapsed;\n
persistChat(chat);\n renderFeed();\n });\n\n if (msg.role === 'user') {\n const
editBtn = document.createElement('button');\n editBtn.className =
msg-icon-btn${state.editingMsgId === msg.id ? ' active' : ''};\n
editBtn.setAttribute('aria-label', 'Редактировать сообщение');\n
editBtn.innerHTML = ICONS.editPencil;\n editBtn.addEventListener('click', () =>
{\n if (state.micState !== 'idle') return;\n if (state.editingMsgId === msg.id)
{\n cancelInlineUserEdit();\n } else {\n startInlineUserEdit(msg.id);\n }\n
});\n actions.appendChild(editBtn);\n }\n\n const retryBtn =
document.createElement('button');\n retryBtn.className = 'msg-icon-btn';\n
retryBtn.setAttribute('aria-label', 'Повторить запрос');\n retryBtn.innerHTML =
ICONS.retry;\n retryBtn.addEventListener('click', () => {\n if (state.micState
!== 'idle') return;\n if (msg.role === 'user') {\n
retryFromUserMessage(msg.id);\n } else {\n retryAssistantMessage(msg.id);\n }\n
});\n actions.appendChild(retryBtn);\n\n actions.appendChild(copyBtn);\n
actions.appendChild(delBtn);\n actions.appendChild(ttsBtn);\n
actions.appendChild(infoBtn);\n actions.appendChild(foldBtn);\n
footer.appendChild(actions);\n\n block.appendChild(footer);\n
chatFeed.appendChild(block);\n });\n\n if (state.micState !== 'idle') {\n
applyAppMicLock(state.micState);\n }\n\n if (scrollToBottom) {\n
chatFeed.scrollTop = chatFeed.scrollHeight;\n }\n
requestAnimationFrame(updateScrollBottomBtn);\n }\n\n /*
=========================================================================\n 4B.
AUDIO (VOICE & MIC) PANEL LOGIC (+ GEMINI TEMPERATURE / TOP P / TOP K)\n
========================================================================= /\n
let ttsTempSlider = null;\n let ttsTopPSlider = null;\n let ttsTopKSlider =
null;\n let ttsTempVal = null;\n let ttsTopPVal = null;\n let ttsTopKVal =
null;\n let ttsSamplingEntries = [];\n\n function
findSliderBlockContainer(sliderEl, valEl, siblingSliderEl) {\n if (!sliderEl ||
!audioPanel) return null;\n let node = sliderEl.parentElement;\n while (node &&
node !== audioPanel) {\n const hasVal = !valEl || node.contains(valEl);\n const
hasSibling = siblingSliderEl && node.contains(siblingSliderEl);\n if (hasVal &&
!hasSibling) return node;\n if (hasSibling) break;\n node =
node.parentElement;\n }\n return null;\n }\n\n function
updateClonedSliderLabel(clone, newLabel, newSliderId) {\n const lbl =
clone.querySelector('label');\n if (lbl) {\n if (lbl.htmlFor === 'pitchSlider')
lbl.htmlFor = newSliderId;\n let updated = false;\n lbl.childNodes.forEach((n)
=> {\n if (n.nodeType === 3 && n.textContent.trim()) {\n n.textContent =
newLabel;\n updated = true;\n }\n });\n if (!updated) {\n const innerSpan =
Array.from(lbl.querySelectorAll('span')).find(\n (sp) =>
sp.dataset.ttsSamplingVal !== '1' && sp.id !== newSliderId\n );\n if (innerSpan)
{\n innerSpan.textContent = newLabel;\n updated = true;\n }\n }\n if (updated)
return;\n }\n\n const walker = document.createTreeWalker(clone,
NodeFilter.SHOW_TEXT, null);\n let textNode;\n while ((textNode =
walker.nextNode())) {\n const txt = (textNode.textContent || '').trim();\n if
(!txt) continue;\n const p = textNode.parentElement;\n if (p &&
(p.dataset.ttsSamplingVal === '1' || p.id === 'pitchVal')) continue;\n if
(/pitch|питч|тон/i.test(txt)) {\n textNode.textContent = newLabel;\n return;\n
}\n }\n\n const fallbackEl = Array.from(clone.querySelectorAll('span, div,
p')).find(\n (el) => el.children.length === 0 && el.dataset.ttsSamplingVal !==
'1' && el.textContent.trim().length > 0\n );\n if (fallbackEl) {\n
fallbackEl.textContent = newLabel;\n }\n }\n\n function
attachSliderDoubleTapReset(rowEl, sliderEl, spec) {\n let lastTapAt = 0;\n let
lastTapX = 0;\n let lastTapY = 0;\n let downX = 0;\n let downY = 0;\n let downAt
= 0;\n let lastResetAt = 0;\n\n const triggerReset = (e) => {\n const now =
Date.now();\n if (now - lastResetAt < 400) return;\n if (state.micState !==
'idle') return;\n const allowed = typeof spec.isEnabled === 'function'\n ?
spec.isEnabled()\n : ttsModelSupportsSamplingParam(state.ttsId, spec.key);\n if
(!allowed) return;\n\n lastResetAt = now;\n sliderEl.resetLockUntil = now
+ 180;\n const defVal = typeof spec.getDefault === 'function'\n ?
spec.getDefault()\n : getTtsModelCaps(state.ttsId)[spec.key].default;\n
spec.setVal(defVal);\n syncAudioPanelUI();\n if (typeof spec.onAfterReset ===
'function') {\n spec.onAfterReset(defVal);\n }\n\n // Re-assert default after
iOS Safari finishes synthetic range input/change on 2nd tap\n
requestAnimationFrame(() => {\n spec.setVal(defVal);\n syncAudioPanelUI();\n
});\n setTimeout(() => {\n spec.setVal(defVal);\n syncAudioPanelUI();\n
}, 45);\n\n if (e && typeof e.preventDefault === 'function' && e.cancelable) {\n
try { e.preventDefault(); } catch () {}\n }\n const suffix = spec.toastSuffix
!== undefined ? spec.toastSuffix : ' (дефолт модели)';\n showToast(${spec.label}
→ ${spec.format(defVal)}${suffix});\n };\n\n const handlePointerDown = (e) =>
{\n if (e.pointerType === 'mouse' && e.button !== 0) return;\n downX =
e.clientX;\n downY = e.clientY;\n downAt = Date.now();\n };\n\n const
handlePointerUp = (e) => {\n if (e.pointerType === 'mouse' && e.button !== 0)
return;\n const now = Date.now();\n const moveFromDown = Math.hypot(e.clientX -
downX, e.clientY - downY);\n if (now - downAt > 320 || moveFromDown > 14) {\n
lastTapAt = 0;\n return;\n }\n const dt = now - lastTapAt;\n const distPrev =
Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);\n if (dt > 0 && dt
<= 350 && distPrev <= 36) {\n lastTapAt = 0;\n triggerReset(e);\n } else {\n
lastTapAt = now;\n lastTapX = e.clientX;\n lastTapY = e.clientY;\n }\n };\n\n
const targets = rowEl && rowEl !== sliderEl ? [rowEl] : [sliderEl];\n
targets.forEach((t) => {\n t.addEventListener('pointerdown',
handlePointerDown);\n t.addEventListener('pointerup', handlePointerUp);\n
t.addEventListener('dblclick', (e) => {\n triggerReset(e);\n });\n });\n }\n\n
function ensureTtsSamplingSliders() {\n if (ttsTempSlider || !audioPanel ||
!pitchSlider) return;\n\n const specs = [\n {\n key: 'temperature',\n sliderId:
'ttsTempSlider',\n valId: 'ttsTempVal',\n label: 'Temperature',\n min: '0.00',\n
max: '2.00',\n step: '0.05',\n getVal: () =>
clampTtsTemperature(state.voiceDraft.temperature, state.ttsId),\n setVal: (raw)
=> { state.voiceDraft.temperature = clampTtsTemperature(raw, state.ttsId); },\n
format: (v) => clampTtsTemperature(v, state.ttsId).toFixed(2)\n },\n {\n key:
'topP',\n sliderId: 'ttsTopPSlider',\n valId: 'ttsTopPVal',\n label: 'Top P',\n
min: '0.01',\n max: '1.00',\n step: '0.01',\n getVal: () =>
clampTtsTopP(state.voiceDraft.topP, state.ttsId),\n setVal: (raw) => {
state.voiceDraft.topP = clampTtsTopP(raw, state.ttsId); },\n format: (v) =>
clampTtsTopP(v, state.ttsId).toFixed(2)\n },\n {\n key: 'topK',\n sliderId:
'ttsTopKSlider',\n valId: 'ttsTopKVal',\n label: 'Top K',\n min: '1',\n max:
'100',\n step: '1',\n getVal: () => clampTtsTopK(state.voiceDraft.topK,
state.ttsId),\n setVal: (raw) => { state.voiceDraft.topK = clampTtsTopK(raw,
state.ttsId); },\n format: (v) => String(clampTtsTopK(v, state.ttsId))\n }\n
];\n\n const pitchBlock = findSliderBlockContainer(pitchSlider, pitchVal,
speedSlider);\n const parentEl = pitchBlock ? pitchBlock.parentElement : null;\n
const parentCS = parentEl ? window.getComputedStyle(parentEl) : null;\n const
gtc = parentCS ? String(parentCS.gridTemplateColumns || '').trim() : '';\n const
gridColCount = gtc && gtc !== 'none'\n ? (gtc.includes('repeat(2') ? 2 :
gtc.split(/\s+/).length)\n : 1;\n const isTwoColGrid =\n Boolean(parentCS) &&\n
(parentCS.display === 'grid' || parentCS.display === 'inline-grid') &&\n
gridColCount === 2;\n const isFlexRowNoWrap =\n Boolean(parentCS) &&\n
(parentCS.display === 'flex' || parentCS.display === 'inline-flex') &&\n
parentCS.flexDirection.startsWith('row') &&\n parentCS.flexWrap ===
'nowrap';\n\n const buildRowFromSpec = (spec) => {\n let rowEl;\n let
sliderEl;\n let valEl;\n\n if (pitchBlock) {\n rowEl =
pitchBlock.cloneNode(true);\n rowEl.classList.add('tts-sampling-row');\n
rowEl.dataset.ttsSamplingRow = spec.key;\n\n valEl =
rowEl.querySelector('#pitchVal');\n if (valEl) {\n valEl.id = spec.valId;\n
valEl.dataset.ttsSamplingVal = '1';\n valEl.textContent =
spec.format(spec.getVal());\n }\n\n sliderEl =
rowEl.querySelector('#pitchSlider') ||
rowEl.querySelector('input[type="range"]');\n if (sliderEl) {\n sliderEl.id =
spec.sliderId;\n sliderEl.min = spec.min;\n sliderEl.max = spec.max;\n
sliderEl.step = spec.step;\n sliderEl.value = spec.format(spec.getVal());\n
sliderEl.setAttribute('aria-label', spec.label);\n }\n\n
updateClonedSliderLabel(rowEl, spec.label, spec.sliderId);\n } else {\n rowEl =
document.createElement('div');\n rowEl.className = 'tts-sampling-row
tts-sampling-fallback-row';\n rowEl.dataset.ttsSamplingRow = spec.key;\n\n const
head = document.createElement('div');\n head.className =
'tts-sampling-fallback-head';\n const lbl = document.createElement('label');\n
lbl.htmlFor = spec.sliderId;\n lbl.textContent = spec.label;\n valEl =
document.createElement('span');\n valEl.id = spec.valId;\n valEl.className =
'tts-sampling-fallback-val';\n valEl.dataset.ttsSamplingVal = '1';\n
valEl.textContent = spec.format(spec.getVal());\n head.appendChild(lbl);\n
head.appendChild(valEl);\n\n sliderEl = document.createElement('input');\n
sliderEl.type = 'range';\n sliderEl.id = spec.sliderId;\n if
(pitchSlider.className) sliderEl.className = pitchSlider.className;\n
sliderEl.min = spec.min;\n sliderEl.max = spec.max;\n sliderEl.step =
spec.step;\n sliderEl.value = spec.format(spec.getVal());\n
sliderEl.setAttribute('aria-label', spec.label);\n\n rowEl.appendChild(head);\n
rowEl.appendChild(sliderEl);\n }\n\n if (sliderEl) {\n
sliderEl.addEventListener('input', () => {\n if (sliderEl._resetLockUntil &&
Date.now() < sliderEl._resetLockUntil) {\n syncAudioPanelUI();\n return;\n }\n
if (state.micState !== 'idle' || !ttsModelSupportsSamplingParam(state.ttsId,
spec.key)) return;\n spec.setVal(parseFloat(sliderEl.value));\n
syncAudioPanelUI();\n });\n attachSliderDoubleTapReset(rowEl, sliderEl, spec);\n
}\n\n return { spec, rowEl, sliderEl, valEl };\n };\n\n const created =
specs.map(buildRowFromSpec);\n ttsSamplingEntries = created;\n\n if (pitchBlock
&& isFlexRowNoWrap && parentEl) {\n const stack =
document.createElement('div');\n stack.className = 'tts-sampling-stack';\n
stack.id = 'ttsSamplingStack';\n created.forEach((entry, i) => {\n if (i === 2)
entry.rowEl.classList.add('span-full');\n stack.appendChild(entry.rowEl);\n
});\n parentEl.insertAdjacentElement('afterend', stack);\n } else if
(pitchBlock) {\n let anchor = pitchBlock;\n created.forEach((entry, i) => {\n if
(isTwoColGrid && i === 2) entry.rowEl.classList.add('span-full');\n
anchor.insertAdjacentElement('afterend', entry.rowEl);\n anchor = entry.rowEl;\n
});\n } else {\n let anchor = pitchSlider.parentElement || audioPanel;\n
created.forEach((entry) => {\n if (anchor === audioPanel) {\n
audioPanel.appendChild(entry.rowEl);\n } else {\n
anchor.insertAdjacentElement('afterend', entry.rowEl);\n anchor = entry.rowEl;\n
}\n });\n }\n\n ttsTempSlider = created[0].sliderEl;\n ttsTempVal =
created[0].valEl;\n ttsTopPSlider = created[1].sliderEl;\n ttsTopPVal =
created[1].valEl;\n ttsTopKSlider = created[2].sliderEl;\n ttsTopKVal =
created[2].valEl;\n }\n\n function syncTtsSamplingSlidersDisabledState() {\n if
(!ttsSamplingEntries || ttsSamplingEntries.length === 0) return;\n const caps =
getTtsModelCaps(state.ttsId);\n const isLocked = state.micState !== 'idle';\n\n
ttsSamplingEntries.forEach(({ spec, rowEl, sliderEl }) => {\n const paramCaps =
caps[spec.key] || { supported: false, min: spec.min, max: spec.max, step:
spec.step };\n const supported = Boolean(paramCaps.supported);\n const disabled
= !supported || isLocked;\n\n if (rowEl) {\n
rowEl.classList.toggle('is-disabled', !supported);\n }\n if (sliderEl) {\n const
minStr = paramCaps.decimals === 0 ? String(paramCaps.min) :
Number(paramCaps.min).toFixed(paramCaps.decimals || 2);\n const maxStr =
paramCaps.decimals === 0 ? String(paramCaps.max) :
Number(paramCaps.max).toFixed(paramCaps.decimals || 2);\n const stepStr =
paramCaps.decimals === 0 ? String(paramCaps.step) :
Number(paramCaps.step).toFixed(paramCaps.decimals || 2);\n if (sliderEl.min !==
minStr) sliderEl.min = minStr;\n if (sliderEl.max !== maxStr) sliderEl.max =
maxStr;\n if (sliderEl.step !== stepStr) sliderEl.step = stepStr;\n
sliderEl.disabled = disabled;\n if (disabled)
sliderEl.setAttribute('aria-disabled', 'true');\n else
sliderEl.removeAttribute('aria-disabled');\n }\n });\n }\n\n / ---- Fish Audio
Voice ID & Custom Clone Sample Controls ---- /\n const MAX_FISH_RAW_FILE_BYTES
= 15 * 1024 * 1024;\n const MAX_FISH_DIRECT_BYTES = 640 * 1024; // 640 KB direct
passthrough; heavier files resample to <=20s 16k mono WAV\n const
MAX_FISH_FALLBACK_BYTES = 2 * 1024 * 1024;\n const MAX_FISH_CLONE_SECONDS
= 20;\n\n let fishControlsRoot = null;\n let fishVoiceRowRef = null;\n let
fishIdRowEl = null;\n let fishVoiceIdInput = null;\n let fishVoiceIdClearBtn =
null;\n let fishLoadCustomBtn = null;\n let fishSamplePillEl = null;\n let
fishSampleBadgeEl = null;\n let fishSampleNameEl = null;\n let fishSampleSubEl =
null;\n let fishSampleReplaceBtn = null;\n let fishSampleClearBtn = null;\n let
fishTranscriptRowEl = null;\n let fishTranscriptInput = null;\n let
fishSampleSttBtn = null;\n let fishStatusHintEl = null;\n let
fishSampleFileInput = null;\n\n function
resampleAudioBufferToMono16kWav(audioBuffer) {\n return
encodeAudioBufferToMonoWav(audioBuffer, 16000, MAX_FISH_CLONE_SECONDS);\n }\n\n
async function processFishSampleFile(file) {\n if (!file) return;\n if
(file.size > MAX_FISH_RAW_FILE_BYTES) {\n showToast('Файл больше 15 МБ —
возьмите короткий клип 10–20 сек');\n return;\n }\n\n const name = file.name ||
sample-${Date.now()}.mp3;\n const mime = (file.type || '').toLowerCase();\n
const isMp3 = mime === 'audio/mpeg' || mime === 'audio/mp3' ||
/\.mp3/i.test(name);\n    const isWav = mime === 'audio/wav' || mime === 'audio/wave' || mime === 'audio/x-wav' || /\\.wav/i.test(name);\n\n
state.fishSampleLoading = true;\n syncFishControlsUI();\n\n try {\n const rawBuf
= await file.arrayBuffer();\n if (!rawBuf || rawBuf.byteLength < 256) {\n
showToast('Аудиофайл пустой или повреждён');\n return;\n }\n\n let finalBuf =
null;\n let finalFormat = '';\n\n if (isMp3 && rawBuf.byteLength <=
MAX_FISH_DIRECT_BYTES) {\n finalBuf = rawBuf;\n finalFormat = 'mp3';\n } else if
(isWav && rawBuf.byteLength <= MAX_FISH_DIRECT_BYTES &&
parseWavHeaderMetadata(rawBuf)) {\n finalBuf = rawBuf;\n finalFormat = 'wav';\n
} else {\n const decoded = await decodeAudioBufferDisposable(rawBuf);\n\n if
(decoded) {\n finalBuf = resampleAudioBufferToMono16kWav(decoded);\n finalFormat
= 'wav';\n } else if ((isMp3 || isWav) && rawBuf.byteLength <=
MAX_FISH_FALLBACK_BYTES) {\n finalBuf = rawBuf;\n finalFormat = isMp3 ? 'mp3' :
'wav';\n } else {\n showToast('Не удалось декодировать аудио — используйте MP3
или WAV (10–20 сек)');\n return;\n }\n }\n\n if (!finalBuf ||
finalBuf.byteLength > MAX_FISH_FALLBACK_BYTES) {\n showToast('Сэмпл слишком
тяжёлый — обрежьте до 10–20 сек речи');\n return;\n }\n\n const base64 =
arrayBufferToBase64(finalBuf);\n const hash = computeSimpleHash(base64);\n const
sampleId = 'fs-' + Date.now() + '-' + Math.floor(Math.random() * 10000);\n const
record = {\n id: sampleId,\n name,\n format: finalFormat,\n base64,\n size:
finalBuf.byteLength,\n hash,\n updatedAt: Date.now()\n };\n\n
state.fishSamplesById[sampleId] = record;\n await idbPut('kv', { key:
fishSample:${sampleId}, value: record });\n\n state.voiceDraft.fishSampleId =
sampleId;\n state.voiceDraft.fishSampleName = name;\n
state.voiceDraft.fishSampleFormat = finalFormat;\n
state.voiceDraft.fishSampleSize = finalBuf.byteLength;\n
state.voiceDraft.fishSampleHash = hash;\n state.voiceDraft.fishSampleTranscript
= '';\n\n syncAudioPanelUI();\n showToast(Сэмпл: ${name}
(${formatFileSizeShort(finalBuf.byteLength)}));\n } catch (err) {\n
showToast(err && err.message ? err.message : 'Ошибка загрузки аудиосэмпла');\n }
finally {\n state.fishSampleLoading = false;\n syncFishControlsUI();\n }\n }\n\n
async function transcribeCurrentFishSample() {\n if (state.micState !== 'idle'
|| state.fishSampleSttBusy || state.fishSampleLoading) return;\n const sampleId
= String(state.voiceDraft.fishSampleId || '').trim();\n if (!sampleId)
return;\n\n const endpoint = buildSttEndpoint();\n if (endpoint.error) {\n
showToast(endpoint.error);\n return;\n }\n\n state.fishSampleSttBusy = true;\n
syncFishControlsUI();\n\n try {\n const sample = await
loadFishSampleById(sampleId);\n if (!sample || !sample.base64) {\n
showToast('Сэмпл не найден в локальной памяти');\n return;\n }\n\n const bytes =
base64ToUint8Array(sample.base64);\n const mimeType = sample.format === 'wav' ?
'audio/wav' : 'audio/mpeg';\n const ext = sample.format === 'wav' ? '.wav' :
'.mp3';\n const blob = new Blob([bytes], { type: mimeType });\n\n const sttId =
state.sttId;\n const sttMeta = STT_MODELS.find((s) => s.id === sttId) ||
STT_MODELS[0];\n const fd = new FormData();\n fd.append('file', blob,
fish_sample${ext});\n fd.append('model', sttId);\n\n const headers = {};\n if
(endpoint.apiKey) headers.Authorization = Bearer ${endpoint.apiKey};\n if
(endpoint.isOpenRouter) {\n headers['HTTP-Referer'] = window.location.origin ||
'https://localhost';\n headers['X-Title'] = 'OpenRouter PWA';\n }\n\n const resp
= await fetch(endpoint.url, {\n method: 'POST',\n headers,\n body: fd\n });\n\n
captureRateLimitHeaders(resp.headers, sttId);\n\n if (!resp.ok) {\n const detail
= await parseResponseErrorText(resp);\n throw new Error(STT ошибка
(${resp.status}): ${detail || 'сбой распознавания'});\n }\n\n const ct =
(resp.headers.get('content-type') || '').toLowerCase();\n let transcript = '';\n
if (ct.includes('application/json')) {\n const json = await resp.json();\n
transcript = String((json && (json.text || (json.data && json.data.text))) ||
'').trim();\n } else {\n transcript = String(await resp.text()).trim();\n }\n
transcript = sanitizeTextForLlmHistory(transcript);\n\n const estSec =
Math.max(5, Math.min(60, Math.round((sample.size || 160000) / 16000)));\n const
estCost = sttMeta && sttMeta.usdPerMin ? (estSec / 60) * sttMeta.usdPerMin
: 0;\n recordUsageEntry({\n type: 'stt',\n modelId: sttId,\n modelLabel: sttMeta
? sttMeta.name : sttId,\n seconds: estSec,\n cost: estCost,\n isFree: false\n
});\n scheduleBalanceRefreshAfterRequest();\n\n if (!transcript) {\n
showToast('Речь в сэмпле не распознана');\n return;\n }\n\n
state.voiceDraft.fishSampleTranscript = transcript;\n syncFishControlsUI();\n
showToast('Транскрипт сэмпла заполнен');\n } catch (err) {\n showToast(err &&
err.message ? err.message : 'Ошибка транскрибации сэмпла');\n } finally {\n
state.fishSampleSttBusy = false;\n syncFishControlsUI();\n }\n }\n\n function
clearDraftFishSample() {\n state.voiceDraft.fishSampleId = '';\n
state.voiceDraft.fishSampleName = '';\n state.voiceDraft.fishSampleFormat =
'';\n state.voiceDraft.fishSampleSize = 0;\n state.voiceDraft.fishSampleHash =
'';\n state.voiceDraft.fishSampleTranscript = '';\n syncAudioPanelUI();\n }\n\n
function ensureFishAudioControls() {\n if (fishControlsRoot || !audioPanel ||
!voiceSelectLabel) return;\n\n fishVoiceRowRef =
voiceSelectLabel.closest('.panel-field-row');\n if (!fishVoiceRowRef)
return;\n\n fishSampleFileInput = document.createElement('input');\n
fishSampleFileInput.type = 'file';\n fishSampleFileInput.id =
'fishSampleFileInput';\n fishSampleFileInput.accept =
'audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a,.ogg,.aac';\n
fishSampleFileInput.style.display = 'none';\n
appShell.appendChild(fishSampleFileInput);\n\n
fishSampleFileInput.addEventListener('change', () => {\n const f =
fishSampleFileInput.files && fishSampleFileInput.files[0];\n if (f)
processFishSampleFile(f);\n fishSampleFileInput.value = '';\n });\n\n const root
= document.createElement('div');\n root.className = 'fish-audio-controls';\n
root.id = 'fishAudioControls';\n root.innerHTML = \n <div
class=\"panel-field-row fish-id-row\" id=\"fishIdRow\">\n <label
class=\"panel-field-label\" for=\"fishVoiceIdInput\">Voice ID:</label>\n <div
class=\"fish-input-wrap\">\n <input\n type=\"text\"\n
class=\"fish-text-input\"\n id=\"fishVoiceIdInput\"\n placeholder=\"Fish Audio
ID (пусто = дефолт)\"\n autocomplete=\"off\"\n autocorrect=\"off\"\n
autocapitalize=\"off\"\n spellcheck=\"false\"\n enterkeyhint=\"done\"\n >\n
<button class=\"fish-clear-x\" id=\"fishVoiceIdClearBtn\" type=\"button\"
aria-label=\"Очистить Voice ID\">\n <svg viewBox=\"0 0 24 24\"><line x1=\"18\"
y1=\"6\" x2=\"6\" y2=\"18\"></line><line x1=\"6\" y1=\"6\" x2=\"18\"
y2=\"18\"></line></svg>\n </button>\n </div>\n </div>\n\n <div
class=\"panel-field-row\">\n <span class=\"panel-field-label\">Clone:</span>\n
<button class=\"fish-load-btn\" id=\"fishLoadCustomBtn\" type=\"button\">\n <svg
viewBox=\"0 0 24 24\"><path
d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"></path><polyline
points=\"17 8 12 3 7 8\"></polyline><line x1=\"12\" y1=\"3\" x2=\"12\"
y2=\"15\"></line></svg>\n <span>Load Custom (MP3 / WAV)</span>\n </button>\n
<div class=\"fish-sample-pill\" id=\"fishSamplePill\" style=\"display:none;\">\n
<span class=\"fish-sample-badge\" id=\"fishSampleBadge\">MP3</span>\n <div
class=\"fish-sample-meta\">\n <span class=\"fish-sample-name\"
id=\"fishSampleName\">sample.mp3</span>\n <span class=\"fish-sample-sub\"
id=\"fishSampleSub\">0 КБ · приоритет над ID</span>\n </div>\n <button
class=\"fish-mini-btn\" id=\"fishSampleReplaceBtn\"
type=\"button\">Файл</button>\n <button class=\"fish-mini-btn is-icon\"
id=\"fishSampleClearBtn\" type=\"button\" aria-label=\"Убрать сэмпл\">\n <svg
viewBox=\"0 0 24 24\"><line x1=\"18\" y1=\"6\" x2=\"6\" y2=\"18\"></line><line
x1=\"6\" y1=\"6\" x2=\"18\" y2=\"18\"></line></svg>\n </button>\n </div>\n
</div>\n\n <div class=\"fish-transcript-row\" id=\"fishTranscriptRow\">\n <label
class=\"panel-field-label\" for=\"fishTranscriptInput\">Text:</label>\n <div
class=\"fish-input-wrap\">\n <input\n type=\"text\"\n
class=\"fish-text-input\"\n id=\"fishTranscriptInput\"\n
placeholder=\"Транскрипт сэмпла (опц.)\"\n autocomplete=\"off\"\n
enterkeyhint=\"done\"\n >\n </div>\n <button class=\"fish-stt-btn\"
id=\"fishSampleSttBtn\" type=\"button\" title=\"Распознать текст сэмпла через
STT\">STT</button>\n </div>\n\n <div class=\"fish-status-hint\"
id=\"fishStatusHint\"></div>\n ;\n\n
fishVoiceRowRef.insertAdjacentElement('afterend', root);\n\n fishControlsRoot =
root;\n fishIdRowEl = root.querySelector('#fishIdRow');\n fishVoiceIdInput =
root.querySelector('#fishVoiceIdInput');\n fishVoiceIdClearBtn =
root.querySelector('#fishVoiceIdClearBtn');\n fishLoadCustomBtn =
root.querySelector('#fishLoadCustomBtn');\n fishSamplePillEl =
root.querySelector('#fishSamplePill');\n fishSampleBadgeEl =
root.querySelector('#fishSampleBadge');\n fishSampleNameEl =
root.querySelector('#fishSampleName');\n fishSampleSubEl =
root.querySelector('#fishSampleSub');\n fishSampleReplaceBtn =
root.querySelector('#fishSampleReplaceBtn');\n fishSampleClearBtn =
root.querySelector('#fishSampleClearBtn');\n fishTranscriptRowEl =
root.querySelector('#fishTranscriptRow');\n fishTranscriptInput =
root.querySelector('#fishTranscriptInput');\n fishSampleSttBtn =
root.querySelector('#fishSampleSttBtn');\n fishStatusHintEl =
root.querySelector('#fishStatusHint');\n\n
fishVoiceIdInput.addEventListener('input', () => {\n const cleaned =
sanitizeFishVoiceId(fishVoiceIdInput.value);\n state.voiceDraft.fishVoiceId =
cleaned;\n if (fishVoiceIdInput.value !== cleaned &&
/fish\.audio\//i.test(fishVoiceIdInput.value)) {\n fishVoiceIdInput.value =
cleaned;\n }\n syncFishControlsUI();\n });\n
fishVoiceIdInput.addEventListener('blur', () => {\n const cleaned =
sanitizeFishVoiceId(fishVoiceIdInput.value);\n state.voiceDraft.fishVoiceId =
cleaned;\n if (fishVoiceIdInput.value !== cleaned) fishVoiceIdInput.value =
cleaned;\n syncFishControlsUI();\n });\n
fishVoiceIdInput.addEventListener('keydown', (e) => {\n if (e.key === 'Enter')
{\n e.preventDefault();\n fishVoiceIdInput.blur();\n }\n });\n\n
fishVoiceIdClearBtn.addEventListener('pointerdown', (e) => {\n if
(state.micState !== 'idle') return;\n e.preventDefault();\n });\n
fishVoiceIdClearBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n state.voiceDraft.fishVoiceId = '';\n fishVoiceIdInput.value =
'';\n syncFishControlsUI();\n fishVoiceIdInput.focus();\n });\n\n const
openPicker = () => {\n if (state.micState !== 'idle' || state.fishSampleLoading)
return;\n fishSampleFileInput.value = '';\n fishSampleFileInput.click();\n };\n
fishLoadCustomBtn.addEventListener('click', openPicker);\n
fishSampleReplaceBtn.addEventListener('click', openPicker);\n\n
fishSampleClearBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n clearDraftFishSample();\n });\n\n
fishTranscriptInput.addEventListener('input', () => {\n
state.voiceDraft.fishSampleTranscript = fishTranscriptInput.value;\n });\n
fishTranscriptInput.addEventListener('keydown', (e) => {\n if (e.key ===
'Enter') {\n e.preventDefault();\n fishTranscriptInput.blur();\n }\n });\n\n
fishSampleSttBtn.addEventListener('click', () => {\n
transcribeCurrentFishSample();\n });\n }\n\n function
syncFishControlsDisabledState() {\n if (!fishControlsRoot) return;\n const
locked = state.micState !== 'idle';\n if (fishLoadCustomBtn)
fishLoadCustomBtn.disabled = locked || state.fishSampleLoading;\n if
(fishSampleReplaceBtn) fishSampleReplaceBtn.disabled = locked ||
state.fishSampleLoading;\n if (fishSampleClearBtn) fishSampleClearBtn.disabled =
locked || state.fishSampleLoading;\n if (fishSampleSttBtn) {\n
fishSampleSttBtn.disabled = locked || state.fishSampleSttBusy ||
state.fishSampleLoading || !state.voiceDraft.fishSampleId;\n
fishSampleSttBtn.textContent = state.fishSampleSttBusy ? '…' : 'STT';\n }\n
}\n\n function syncFishControlsUI() {\n ensureFishAudioControls();\n if
(!fishControlsRoot) return;\n\n const isFish =
ttsModelSupportsVoiceId(state.ttsId);\n if (fishVoiceRowRef) {\n
fishVoiceRowRef.style.display = isFish ? 'none' : '';\n }\n
fishControlsRoot.classList.toggle('visible', isFish);\n if (!isFish) return;\n\n
const d = state.voiceDraft || {};\n const voiceId = String(d.fishVoiceId ||
'');\n const hasSample = Boolean(d.fishSampleId);\n\n if (fishVoiceIdInput &&
fishVoiceIdInput.value !== voiceId) {\n fishVoiceIdInput.value = voiceId;\n }\n
if (fishVoiceIdClearBtn) {\n fishVoiceIdClearBtn.classList.toggle('visible',
voiceId.length > 0);\n }\n if (fishIdRowEl) {\n
fishIdRowEl.classList.toggle('sample-overrides', hasSample);\n }\n\n if
(fishLoadCustomBtn) {\n fishLoadCustomBtn.style.display = hasSample ? 'none' :
'inline-flex';\n const lbl = fishLoadCustomBtn.querySelector('span');\n if (lbl)
{\n lbl.textContent = state.fishSampleLoading ? 'Обработка файла…' : 'Load
Custom (MP3 / WAV)';\n }\n }\n\n if (fishSamplePillEl) {\n
fishSamplePillEl.style.display = hasSample ? 'flex' : 'none';\n if (hasSample)
{\n if (fishSampleBadgeEl) fishSampleBadgeEl.textContent = (d.fishSampleFormat
|| 'MP3').toUpperCase();\n if (fishSampleNameEl) fishSampleNameEl.textContent =
d.fishSampleName || 'custom_sample';\n if (fishSampleSubEl) {\n
fishSampleSubEl.textContent = ${formatFileSizeShort(d.fishSampleSize || 0)} ·
приоритет над ID;\n }\n }\n }\n\n if (fishTranscriptRowEl) {\n
fishTranscriptRowEl.classList.toggle('visible', hasSample);\n }\n if
(fishTranscriptInput && fishTranscriptInput.value !== (d.fishSampleTranscript ||
'')) {\n fishTranscriptInput.value = d.fishSampleTranscript || '';\n }\n\n if
(fishStatusHintEl) {\n if (hasSample) {\n fishStatusHintEl.textContent = 'Режим:
клон из сэмпла (до 20 сек речи, текст улучшает точность)';\n } else if
(voiceId.trim()) {\n fishStatusHintEl.textContent = 'Режим: голос из библиотеки
Fish Audio по ID';\n } else {\n fishStatusHintEl.textContent = 'Вставь ID с
fish.audio или загрузи MP3/WAV (пусто = дефолт)';\n }\n }\n\n
syncFishControlsDisabledState();\n }\n\n / ---- Voice Presets Dropdown Toolbar +
Delete / New / Save + Name Field ---- /\n let voicePresetControlsReady =
false;\n let voicePresetSelectBtn = null;\n let voicePresetSelectLabel = null;\n
let deleteVoicePresetBtn = null;\n let newVoicePresetBtn = null;\n let
voicePresetNameInput = null;\n\n function getActiveVoicePresetObj() {\n const
list = Array.isArray(state.voicePresets) ? state.voicePresets : [];\n if
(list.length === 0) return null;\n const found = list.find((p) => p && p.id ===
state.activeVoicePresetId);\n if (found) return found;\n
state.activeVoicePresetId = list[0].id;\n return list[0];\n }\n\n function
makeIncrementedVoicePresetName(currentName) {\n const raw = String(currentName
|| 'Voice').trim() || 'Voice';\n const m =
raw.match(/^(.?)\s*(\\d+)/);\n    const base = (m ? m[1].trim() : raw) || 'Voice';\n    let num = m ? (parseInt(m[2], 10) + 1) : 1;\n    const existing = new Set((state.voicePresets || []).map((p) => String((p && p.name) || '').trim().toLowerCase()));\n    let candidate = `{base}
({num})`;\n    while (existing.has(candidate.toLowerCase())) {\n      num += 1;\n      candidate = `{base}
(${num});\n }\n return candidate;\n }\n\n function
loadVoicePresetIntoDraft(preset) {\n if (!preset) return;\n if (preset.ttsId &&
TTS_MODELS.some((t) => t.id === preset.ttsId)) {\n state.ttsId = preset.ttsId;\n
}\n state.voiceDraft = Object.assign({\n name: preset.name || 'Voice',\n voice:
preset.voice || 'Puck',\n speed: clampTtsSpeed(preset.speed),\n pitch:
clampTtsPitch(preset.pitch),\n temperature:
clampTtsTemperature(preset.temperature, state.ttsId),\n topP:
clampTtsTopP(preset.topP, state.ttsId),\n topK: clampTtsTopK(preset.topK,
state.ttsId)\n }, extractFishPresetFields(preset));\n
state.voiceDraft.fishVoiceId =
sanitizeFishVoiceId(state.voiceDraft.fishVoiceId);\n
ensureValidVoiceForCurrentTts();\n if (state.voiceDraft.fishSampleId) {\n
loadFishSampleById(state.voiceDraft.fishSampleId);\n }\n }\n\n function
selectVoicePresetById(presetId) {\n if (state.micState !== 'idle') return;\n
const list = Array.isArray(state.voicePresets) ? state.voicePresets : [];\n
const target = list.find((p) => p && p.id === presetId);\n if (!target)
return;\n state.activeVoicePresetId = target.id;\n
loadVoicePresetIntoDraft(target);\n syncAudioPanelUI();\n
syncFloatingPanelsPosition();\n applyLiveSpeedToPlayingAudio();\n if
(state.ttsPlayingMsgId && state.ttsCurrentChunk) {\n if (state.ttsPaused)
state.ttsPitchChangedWhilePaused = true;\n else
repatchPlayingChunkWithCurrentPitch();\n }\n persistSettings();\n }\n\n function
createNewVoicePresetFromCurrent() {\n if (state.micState !== 'idle') return;\n
const active = getActiveVoicePresetObj();\n const currentName =
(state.voiceDraft.name || (active && active.name) || 'Voice').trim();\n const
nextName = makeIncrementedVoicePresetName(currentName);\n\n const fishFields =
extractFishPresetFields(state.voiceDraft);\n fishFields.fishVoiceId =
sanitizeFishVoiceId(fishFields.fishVoiceId);\n fishFields.fishSampleTranscript =
fishFields.fishSampleTranscript.trim();\n\n const fresh = Object.assign({\n id:
'vp-' + Date.now() + '-' + Math.floor(Math.random() * 100000),\n name:
nextName,\n ttsId: state.ttsId,\n voice: state.voiceDraft.voice,\n speed:
clampTtsSpeed(state.voiceDraft.speed),\n pitch:
clampTtsPitch(state.voiceDraft.pitch),\n temperature:
clampTtsTemperature(state.voiceDraft.temperature, state.ttsId),\n topP:
clampTtsTopP(state.voiceDraft.topP, state.ttsId),\n topK:
clampTtsTopK(state.voiceDraft.topK, state.ttsId)\n }, fishFields);\n\n
state.voicePresets.push(fresh);\n state.activeVoicePresetId = fresh.id;\n
state.voiceDraft.name = fresh.name;\n syncAudioPanelUI();\n
persistSettings(true);\n showToast(Создан пресет: ${fresh.name});\n }\n\n
function deleteActiveVoicePreset() {\n if (state.micState !== 'idle') return;\n
if (!Array.isArray(state.voicePresets) || state.voicePresets.length <= 1) {\n
showToast('Нельзя удалить последний пресет');\n return;\n }\n const idx =
state.voicePresets.findIndex((p) => p && p.id === state.activeVoicePresetId);\n
if (idx === -1) return;\n const removed = state.voicePresets[idx];\n
state.voicePresets.splice(idx, 1);\n const nextIdx = Math.min(idx,
state.voicePresets.length - 1);\n const nextPreset =
state.voicePresets[nextIdx];\n state.activeVoicePresetId = nextPreset.id;\n
loadVoicePresetIntoDraft(nextPreset);\n syncAudioPanelUI();\n
syncFloatingPanelsPosition();\n persistSettings(true);\n showToast(Удалён
пресет:
{removed.name || 'Voice'}`);\n  }\n\n  function ensureVoicePresetControls() {\n    if (voicePresetControlsReady || !audioPanel) return;\n    const group = document.getElementById('voicePresetGroup');\n    if (!group) return;\n\n    voicePresetControlsReady = true;\n    group.classList.add('voice-preset-toolbar');\n    group.innerHTML = '';\n\n    voicePresetSelectBtn = document.createElement('button');\n    voicePresetSelectBtn.type = 'button';\n    voicePresetSelectBtn.id = 'voicePresetSelectBtn';\n    voicePresetSelectBtn.className = 'voice-preset-select-btn';\n    voicePresetSelectBtn.setAttribute('aria-label', 'Выбрать пресет голоса');\n    voicePresetSelectBtn.innerHTML = '<span id=\"voicePresetSelectLabel\">Voice 1</span><svg class=\"chev\" viewBox=\"0 0 24 24\"><polyline points=\"6 9 12 15 18 9\"></polyline></svg>';\n    voicePresetSelectLabel = voicePresetSelectBtn.querySelector('#voicePresetSelectLabel');\n\n    deleteVoicePresetBtn = document.createElement('button');\n    deleteVoicePresetBtn.type = 'button';\n    deleteVoicePresetBtn.id = 'deleteVoicePresetBtn';\n    deleteVoicePresetBtn.className = 'vp-act-btn is-danger';\n    deleteVoicePresetBtn.setAttribute('aria-label', 'Удалить пресет');\n    deleteVoicePresetBtn.title = 'Удалить пресет';\n    deleteVoicePresetBtn.innerHTML = ICONS.trash;\n\n    newVoicePresetBtn = document.createElement('button');\n    newVoicePresetBtn.type = 'button';\n    newVoicePresetBtn.id = 'newVoicePresetBtn';\n    newVoicePresetBtn.className = 'vp-act-btn';\n    newVoicePresetBtn.setAttribute('aria-label', 'Создать новый пресет');\n    newVoicePresetBtn.title = 'Создать новый пресет';\n    newVoicePresetBtn.innerHTML = '<svg viewBox=\"0 0 24 24\"><line x1=\"12\" y1=\"5\" x2=\"12\" y2=\"19\"></line><line x1=\"5\" y1=\"12\" x2=\"19\" y2=\"12\"></line></svg>';\n\n    group.appendChild(voicePresetSelectBtn);\n    group.appendChild(deleteVoicePresetBtn);\n    group.appendChild(newVoicePresetBtn);\n    if (saveVoicePresetBtn) {\n      group.appendChild(saveVoicePresetBtn);\n    }\n\n    const nameRow = document.createElement('div');\n    nameRow.className = 'panel-field-row voice-name-row';\n    nameRow.id = 'voicePresetNameRow';\n    nameRow.innerHTML = `\n      <label class=\"panel-field-label\" for=\"voicePresetNameInput\">Name:</label>\n      <input\n        type=\"text\"\n        class=\"persona-name-input voice-name-input\"\n        id=\"voicePresetNameInput\"\n        placeholder=\"Название пресета\"\n        enterkeyhint=\"done\"\n        autocomplete=\"off\"\n      >\n    `;\n    group.insertAdjacentElement('afterend', nameRow);\n    voicePresetNameInput = nameRow.querySelector('#voicePresetNameInput');\n\n    voicePresetSelectBtn.addEventListener('click', (e) => {\n      if (state.micState !== 'idle') return;\n      e.stopPropagation();\n      openPopover('voicePreset', voicePresetSelectBtn);\n    });\n\n    deleteVoicePresetBtn.addEventListener('click', () => {\n      deleteActiveVoicePreset();\n    });\n\n    newVoicePresetBtn.addEventListener('click', () => {\n      createNewVoicePresetFromCurrent();\n    });\n\n    voicePresetNameInput.addEventListener('input', () => {\n      state.voiceDraft.name = voicePresetNameInput.value;\n    });\n\n    voicePresetNameInput.addEventListener('keydown', (e) => {\n      if (e.key === 'Enter') {\n        e.preventDefault();\n        const active = getActiveVoicePresetObj();\n        const trimmed = voicePresetNameInput.value.trim();\n        if (active && trimmed) {\n          active.name = trimmed;\n          state.voiceDraft.name = trimmed;\n          syncAudioPanelUI();\n          persistSettings(true);\n        }\n        voicePresetNameInput.blur();\n      }\n    });\n  }\n\n  function syncAudioPanelUI() {\n    ensureVoicePresetControls();\n    ensureTtsSamplingSliders();\n    ensureFishAudioControls();\n\n    const activePreset = getActiveVoicePresetObj();\n    const d = state.voiceDraft;\n    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || TTS_MODELS[0];\n    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];\n    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];\n\n    if (voicePresetSelectLabel) {\n      voicePresetSelectLabel.textContent = (activePreset && activePreset.name) || 'Voice 1';\n    }\n    if (voicePresetNameInput && document.activeElement !== voicePresetNameInput) {\n      const displayName = d.name !== undefined ? d.name : ((activePreset && activePreset.name) || '');\n      if (voicePresetNameInput.value !== displayName) {\n        voicePresetNameInput.value = displayName;\n      }\n    }\n    if (deleteVoicePresetBtn) {\n      const canDelete = Array.isArray(state.voicePresets) && state.voicePresets.length > 1 && state.micState === 'idle';\n      deleteVoicePresetBtn.disabled = !canDelete;\n    }\n\n    ttsSelectLabel.textContent = ttsObj.name;\n    voiceSelectLabel.textContent = resolveVoiceDisplayName(state.ttsId, d.voice);\n    sttSelectLabel.textContent = sttObj.name;\n    morphSelectLabel.textContent = morphObj.name;\n\n    speedSlider.value = d.speed.toFixed(2);\n    pitchSlider.value = d.pitch.toFixed(2);\n    speedVal.textContent = `{d.speed.toFixed(2)}x;\n
pitchVal.textContent =
{d.pitch.toFixed(2)}x`;\n\n    // Sync min/max/step before setting range slider values so browser never mis-clamps\n    syncTtsSamplingSlidersDisabledState();\n\n    const tempNum = clampTtsTemperature(d.temperature, state.ttsId);\n    const topPNum = clampTtsTopP(d.topP, state.ttsId);\n    const topKNum = clampTtsTopK(d.topK, state.ttsId);\n\n    if (ttsTempSlider) ttsTempSlider.value = tempNum.toFixed(2);\n    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);\n    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);\n    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);\n    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);\n    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);\n\n    syncFishControlsUI();\n\n    autoTtsBtn.classList.toggle('is-active', Boolean(state.autoTts));\n    autoTtsBtn.setAttribute('aria-pressed', String(Boolean(state.autoTts)));\n  }\n\n  speedSlider.addEventListener('input', () => {\n    if (speedSlider._resetLockUntil && Date.now() < speedSlider._resetLockUntil) {\n      syncAudioPanelUI();\n      return;\n    }\n    state.voiceDraft.speed = clampTtsSpeed(parseFloat(speedSlider.value));\n    syncAudioPanelUI();\n    applyLiveSpeedToPlayingAudio();\n  });\n\n  attachSliderDoubleTapReset(\n    findSliderBlockContainer(speedSlider, speedVal, pitchSlider),\n    speedSlider,\n    {\n      key: 'speed',\n      label: 'Speed',\n      isEnabled: () => true,\n      getDefault: () => 1.00,\n      setVal: (v) => { state.voiceDraft.speed = clampTtsSpeed(v); },\n      format: (v) => `{clampTtsSpeed(v).toFixed(2)}x,\n
toastSuffix: '',\n onAfterReset: () => {\n applyLiveSpeedToPlayingAudio();\n }\n
}\n );\n\n pitchSlider.addEventListener('input', () => {\n if
(pitchSlider._resetLockUntil && Date.now() < pitchSlider._resetLockUntil) {\n
syncAudioPanelUI();\n return;\n }\n state.voiceDraft.pitch =
clampTtsPitch(parseFloat(pitchSlider.value));\n syncAudioPanelUI();\n if
(state.ttsPlayingMsgId && state.ttsCurrentChunk) {\n if (state.ttsPaused) {\n
state.ttsPitchChangedWhilePaused = true;\n return;\n }\n
clearTimeout(state.ttsPitchRepatchTimer);\n state.ttsPitchRepatchTimer =
setTimeout(() => {\n repatchPlayingChunkWithCurrentPitch();\n }, 140);\n }\n
});\n\n pitchSlider.addEventListener('change', () => {\n if
(pitchSlider._resetLockUntil && Date.now() < pitchSlider._resetLockUntil) {\n
syncAudioPanelUI();\n return;\n }\n clearTimeout(state.ttsPitchRepatchTimer);\n
if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {\n if (state.ttsPaused) {\n
state.ttsPitchChangedWhilePaused = true;\n return;\n }\n
repatchPlayingChunkWithCurrentPitch();\n }\n });\n\n
attachSliderDoubleTapReset(\n findSliderBlockContainer(pitchSlider, pitchVal,
speedSlider),\n pitchSlider,\n {\n key: 'pitch',\n label: 'Pitch',\n isEnabled:
() => true,\n getDefault: () => 1.00,\n setVal: (v) => { state.voiceDraft.pitch
= clampTtsPitch(v); },\n format: (v) =>
{clampTtsPitch(v).toFixed(2)}x`,\n      toastSuffix: '',\n      onAfterReset: () => {\n        clearTimeout(state.ttsPitchRepatchTimer);\n        if (state.ttsPlayingMsgId && state.ttsCurrentChunk) {\n          if (state.ttsPaused) {\n            state.ttsPitchChangedWhilePaused = true;\n          } else {\n            repatchPlayingChunkWithCurrentPitch();\n          }\n        }\n      }\n    }\n  );\n\n  let voiceSaveFlashTimer = null;\n  saveVoicePresetBtn.addEventListener('click', () => {\n    if (state.micState !== 'idle') return;\n    const active = getActiveVoicePresetObj();\n    if (!active) return;\n\n    const trimmedName = String(\n      (voicePresetNameInput ? voicePresetNameInput.value : state.voiceDraft.name) || active.name || 'Voice'\n    ).trim() || active.name || 'Voice';\n\n    const tempNum = clampTtsTemperature(state.voiceDraft.temperature, state.ttsId);\n    const topPNum = clampTtsTopP(state.voiceDraft.topP, state.ttsId);\n    const topKNum = clampTtsTopK(state.voiceDraft.topK, state.ttsId);\n    state.voiceDraft.name = trimmedName;\n    state.voiceDraft.temperature = tempNum;\n    state.voiceDraft.topP = topPNum;\n    state.voiceDraft.topK = topKNum;\n\n    const fishFields = extractFishPresetFields(state.voiceDraft);\n    fishFields.fishVoiceId = sanitizeFishVoiceId(fishFields.fishVoiceId);\n    fishFields.fishSampleTranscript = fishFields.fishSampleTranscript.trim();\n    Object.assign(state.voiceDraft, fishFields);\n\n    Object.assign(active, {\n      name: trimmedName,\n      ttsId: state.ttsId,\n      voice: state.voiceDraft.voice,\n      speed: clampTtsSpeed(state.voiceDraft.speed),\n      pitch: clampTtsPitch(state.voiceDraft.pitch),\n      temperature: tempNum,\n      topP: topPNum,\n      topK: topKNum\n    }, fishFields);\n\n    syncAudioPanelUI();\n    persistSettings(true);\n    saveVoicePresetBtn.textContent = 'Saved';\n    saveVoicePresetBtn.classList.add('saved');\n    clearTimeout(voiceSaveFlashTimer);\n    voiceSaveFlashTimer = setTimeout(() => {\n      saveVoicePresetBtn.textContent = 'Save';\n      saveVoicePresetBtn.classList.remove('saved');\n    }, 1200);\n\n    let vName = resolveVoiceDisplayName(state.ttsId, state.voiceDraft.voice);\n    if (ttsModelSupportsVoiceId(state.ttsId)) {\n      if (fishFields.fishSampleId) vName = `Clone ({fishFields.fishSampleName
|| 'sample'});\n else if (fishFields.fishVoiceId) vName = ID
${fishFields.fishVoiceId.slice(0, 10)}…;\n else vName = 'Fish Default';\n }\n
const activeParams = getActiveTtsSamplingParams(state.ttsId);\n const extraParts
= [];\n if (activeParams) {\n if (typeof activeParams.temperature === 'number')
extraParts.push(T ${activeParams.temperature.toFixed(2)});\n if (typeof
activeParams.topP === 'number') extraParts.push(P
${activeParams.topP.toFixed(2)});\n if (typeof activeParams.topK === 'number')
extraParts.push(K ${activeParams.topK});\n }\n const extra = extraParts.length ?
 · {extraParts.join(' / ')}` : '';\n    showToast(`{trimmedName}: ${vName} ·
{state.voiceDraft.speed.toFixed(2)}x{extra});\n });\n\n /*
=========================================================================\n 4C.
AI PERSONA PANEL LOGIC (+ DYNAMIC PER-PERSONA \"TTS ТЕГИ\" CHECKBOX)\n
========================================================================= */\n
let personaTtsTagsToggleBtn = null;\n let personaTtsTagsHintEl = null;\n let
personaTtsTagsBoxEl = null;\n\n function ensurePersonaTtsTagsCheckbox() {\n if
(personaTtsTagsToggleBtn || !personaPanel) return;\n\n const btn =
document.createElement('button');\n btn.type = 'button';\n btn.id =
'personaTtsTagsToggleBtn';\n btn.setAttribute('role', 'checkbox');\n
btn.setAttribute('aria-checked', 'false');\n btn.style.cssText = [\n
'width:100%',\n 'height:38px',\n 'padding:0 12px',\n 'border-radius:11px',\n
'background-color:var(--menu-dark)',\n 'display:flex',\n 'align-items:center',\n
'justify-content:space-between',\n 'gap:10px',\n 'font-size:14px',\n
'color:var(--menu-text)',\n 'text-align:left',\n
'transition:background-color 0.14s ease, color 0.14s ease'\n ].join(';');\n\n
const left = document.createElement('span');\n left.style.cssText =
'display:inline-flex;align-items:center;gap:8px;min-width:0;';\n\n const title =
document.createElement('span');\n title.textContent = 'Генерить теги речи';\n
title.style.cssText =
'color:var(--menu-active-text);font-weight:400;white-space:nowrap;';\n\n const
hint = document.createElement('span');\n hint.textContent = 'Выкл';\n
hint.style.cssText =
'font-size:12px;color:var(--text-meta);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';\n\n
left.appendChild(title);\n left.appendChild(hint);\n\n const box =
document.createElement('span');\n box.style.cssText = [\n 'width:18px',\n
'height:18px',\n 'flex-shrink:0',\n 'border-radius:5px',\n
'background-color:var(--bg-checkbox-off)',\n 'display:inline-flex',\n
'align-items:center',\n 'justify-content:center',\n
'transition:background-color 0.14s ease'\n ].join(';');\n box.innerHTML = '<svg
width=\"11\" height=\"11\" viewBox=\"0 0 24 24\" fill=\"none\"
stroke=\"var(--pill-light-text)\" stroke-width=\"2.8\" stroke-linecap=\"round\"
stroke-linejoin=\"round\" style=\"opacity:0;transition:opacity 0.14s
ease;\"><polyline points=\"20 6 9 17 4 12\"></polyline></svg>';\n\n
btn.appendChild(left);\n btn.appendChild(box);\n
personaPanel.appendChild(btn);\n\n btn.addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n const nextVal =
!Boolean(state.personaDraft.ttsTags);\n state.personaDraft.ttsTags = nextVal;\n
if (state.personas[state.activePersonaIndex]) {\n
state.personas[state.activePersonaIndex].ttsTags = nextVal;\n }\n
syncPersonaUI();\n persistSettings(true);\n });\n\n personaTtsTagsToggleBtn =
btn;\n personaTtsTagsHintEl = hint;\n personaTtsTagsBoxEl = box;\n }\n\n
function syncPersonaClearBtn() {\n
personaTextareaWrap.classList.toggle('has-text',
personaInstructionsInput.value.length > 0);\n }\n\n function syncPersonaUI() {\n
ensurePersonaTtsTagsCheckbox();\n const idx = state.activePersonaIndex;\n const
activeSaved = state.personas[idx] || { name: '', instructions: '', ttsTags:
false };\n\n document.querySelectorAll('#personaPresetGroup
.panel-preset-btn').forEach((btn) => {\n const i =
Number(btn.dataset.personaPreset);\n const p = state.personas[i] || { name: '',
instructions: '', ttsTags: false };\n btn.textContent = p.name.trim() ?
p.name.trim() : Persona ${i + 1};\n btn.classList.toggle('active', i === idx);\n
});\n\n const dockLabel = activeSaved.name.trim() ? activeSaved.name.trim() :
'AI Persona';\n if (personaDockBtn) {\n
personaDockBtn.setAttribute('aria-label', dockLabel);\n personaDockBtn.title =
dockLabel;\n }\n if (personaDockLabel) {\n personaDockLabel.textContent =
dockLabel;\n personaDockLabel.dataset.label = dockLabel;\n }\n\n
personaNameInput.value = state.personaDraft.name;\n
personaInstructionsInput.value = state.personaDraft.instructions;\n
syncPersonaClearBtn();\n\n if (personaTtsTagsToggleBtn && personaTtsTagsHintEl
&& personaTtsTagsBoxEl) {\n const on = Boolean(state.personaDraft.ttsTags);\n
personaTtsTagsToggleBtn.setAttribute('aria-checked', String(on));\n
personaTtsTagsHintEl.textContent = on ? 'Вкл · Fish / Gemini []' : 'Выкл';\n
personaTtsTagsHintEl.style.color = on ? 'var(--text-level)' :
'var(--text-meta)';\n personaTtsTagsBoxEl.style.backgroundColor = on ?
'var(--pill-light-bg)' : 'var(--bg-checkbox-off)';\n const svg =
personaTtsTagsBoxEl.querySelector('svg');\n if (svg) svg.style.opacity = on ?
'1' : '0';\n }\n }\n\n document.querySelectorAll('#personaPresetGroup
.panel-preset-btn').forEach((btn) => {\n btn.addEventListener('click', () => {\n
if (state.micState !== 'idle') return;\n const idx =
Number(btn.dataset.personaPreset);\n state.activePersonaIndex = idx;\n const p =
state.personas[idx] || { name: '', instructions: '', ttsTags: false };\n
state.personaDraft = { name: p.name, instructions: p.instructions, ttsTags:
Boolean(p.ttsTags) };\n syncPersonaUI();\n persistSettings();\n renderFeed();\n
});\n });\n\n personaNameInput.addEventListener('input', () => {\n
state.personaDraft.name = personaNameInput.value;\n });\n\n
personaNameInput.addEventListener('keydown', (e) => {\n if (e.key === 'Enter')
{\n e.preventDefault();\n const trimmed = personaNameInput.value.trim();\n
state.personaDraft.name = trimmed;\n
state.personas[state.activePersonaIndex].name = trimmed;\n syncPersonaUI();\n
persistSettings(true);\n personaNameInput.blur();\n }\n });\n\n
personaInstructionsInput.addEventListener('input', () => {\n
state.personaDraft.instructions = personaInstructionsInput.value;\n
syncPersonaClearBtn();\n });\n\n clearPersonaBtn.addEventListener('pointerdown',
(e) => {\n if (state.micState !== 'idle') return;\n e.preventDefault();\n
});\n\n clearPersonaBtn.addEventListener('click', () => {\n if (state.micState
!== 'idle') return;\n personaInstructionsInput.value = '';\n
state.personaDraft.instructions = '';\n syncPersonaClearBtn();\n
personaInstructionsInput.focus();\n });\n\n let personaSaveFlashTimer = null;\n
savePersonaPresetBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n const idx = state.activePersonaIndex;\n const trimmedName =
personaNameInput.value.trim();\n state.personaDraft.name = trimmedName;\n
state.personaDraft.instructions = personaInstructionsInput.value;\n
state.personas[idx] = {\n name: trimmedName,\n instructions:
state.personaDraft.instructions,\n ttsTags:
Boolean(state.personaDraft.ttsTags)\n };\n syncPersonaUI();\n
persistSettings(true);\n\n savePersonaPresetBtn.textContent = 'Saved';\n
savePersonaPresetBtn.classList.add('saved');\n
clearTimeout(personaSaveFlashTimer);\n personaSaveFlashTimer = setTimeout(() =>
{\n savePersonaPresetBtn.textContent = 'Save';\n
savePersonaPresetBtn.classList.remove('saved');\n }, 1200);\n
showToast(Сохранено: ${trimmedName || Persona ${idx + 1}});\n });\n\n
autoTtsBtn.addEventListener('click', () => {\n if (state.micState !== 'idle')
return;\n state.autoTts = !state.autoTts;\n
autoTtsBtn.classList.toggle('is-active', state.autoTts);\n
autoTtsBtn.setAttribute('aria-pressed', String(state.autoTts));\n
persistSettings();\n });\n\n
document.getElementById('attachBtn').addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n closePopover();\n setBottomPanel(null);\n
attachFileInput.value = '';\n attachFileInput.click();\n });\n\n /*
=========================================================================\n 4D.
COMPOSER SEND / STOP & MIC RECORDING LOCK FLOW\n
========================================================================= */\n
function syncSendButton() {\n if (state.generatingMsgId) {\n
sendBtn.classList.remove('ready');\n sendBtn.classList.add('streaming');\n
sendBtn.setAttribute('aria-label', 'Остановить');\n sendIconSvg.innerHTML =
'<rect x=\"7\" y=\"7\" width=\"10\" height=\"10\" rx=\"2.2\"
fill=\"currentColor\" stroke=\"none\"></rect>';\n return;\n }\n
sendBtn.classList.remove('streaming');\n\n if (state.micState === 'recording')
{\n sendBtn.disabled = false;\n sendBtn.removeAttribute('aria-disabled');\n
sendBtn.classList.add('ready');\n sendBtn.setAttribute('aria-label', 'Остановить
запись и отправить');\n sendIconSvg.innerHTML = '<line x1=\"12\" y1=\"19\"
x2=\"12\" y2=\"5\"></line><polyline points=\"6 11 12 5 18 11\"></polyline>';\n
return;\n }\n\n const hasPayload =\n state.micState === 'idle' &&\n
(chatInput.value.trim().length > 0 || (state.pendingAttachments &&
state.pendingAttachments.length > 0));\n sendBtn.classList.toggle('ready',
hasPayload);\n sendBtn.setAttribute('aria-label', 'Отправить');\n
sendIconSvg.innerHTML = '<line x1=\"12\" y1=\"19\" x2=\"12\"
y2=\"5\"></line><polyline points=\"6 11 12 5 18 11\"></polyline>';\n }\n\n
['input', 'keyup', 'change'].forEach((evt) => {\n
chatInput.addEventListener(evt, () => {\n if (state.micState !== 'idle')
return;\n updateComposerLayout();\n syncSendButton();\n });\n });\n\n
chatInput.addEventListener('paste', (e) => {\n if (state.micState !== 'idle')
return;\n const cd = e.clipboardData;\n if (cd && cd.items && cd.items.length
> 0) {\n const pastedFiles = [];\n for (let i = 0; i < cd.items.length; i++) {\n
const it = cd.items[i];\n if (it && it.kind === 'file') {\n const f =
it.getAsFile();\n if (f) pastedFiles.push(f);\n }\n }\n if (pastedFiles.length
> 0) {\n processSelectedFiles(pastedFiles);\n }\n }\n requestAnimationFrame(()
=> {\n updateComposerLayout();\n syncSendButton();\n });\n });\n\n
chatInput.addEventListener('keydown', (e) => {\n if (state.micState !== 'idle')
{\n e.preventDefault();\n return;\n }\n if (e.key === 'Enter' && !e.shiftKey &&
window.innerWidth >= 520) {\n e.preventDefault();\n handleSendOrStop();\n }\n
});\n\n /*
=========================================================================\n REAL
STT ENGINE: MediaRecorder -> /api/v1/audio/transcriptions\n + LEAK-PROOF STREAM
REGISTRY, RE-ENTRANCY LOCK & iOS AUDIO SESSION RESET\n
========================================================================= */\n
const activeMicStreams = new Set();\n\n function hardStopSingleStream(stream)
{\n if (!stream) return;\n try {\n const tracks = typeof stream.getTracks ===
'function' ? stream.getTracks().slice() : [];\n tracks.forEach((track) => {\n
try { track.onended = null; } catch (_) {}\n try { track.enabled = false; }
catch (_) {}\n try { track.stop(); } catch (_) {}\n try {\n if (typeof
stream.removeTrack === 'function') {\n stream.removeTrack(track);\n }\n } catch
(_) {}\n });\n } catch (_) {}\n }\n\n function
releaseMicStreamAndRestoreAudio(restorePlaybackSession = true) {\n
clearTimeout(state.audioSessionRestoreTimer);\n state.audioSessionRestoreTimer =
null;\n\n if (state.mediaRecorder) {\n const rec = state.mediaRecorder;\n
state.mediaRecorder = null;\n try { rec.ondataavailable = null; } catch (_) {}\n
try { rec.onstop = null; } catch (_) {}\n try { rec.onerror = null; } catch (_)
{}\n try {\n if (rec.state && rec.state !== 'inactive') {\n rec.stop();\n }\n }
catch (_) {}\n }\n\n if (state.mediaStream) {\n
activeMicStreams.add(state.mediaStream);\n state.mediaStream = null;\n }\n\n
activeMicStreams.forEach((s) => hardStopSingleStream(s));\n
activeMicStreams.clear();\n\n // Close WebAudio decode context so CoreAudio
never keeps VoiceProcessingIO / PlayAndRecord alive\n
closeDecodeAudioContext();\n\n if (restorePlaybackSession) {\n // Two-step iOS
WebKit audioSession reset:\n // 1) 'auto' immediately releases the hardware mic
indicator (orange pill/dot)\n // 2) delayed 'playback' re-routes output cleanly
to the main bottom loudspeaker\n setAudioSessionType('auto');\n
state.audioSessionRestoreTimer = setTimeout(() => {\n
state.audioSessionRestoreTimer = null;\n if (state.micState === 'idle' &&
!state.micStarting && activeMicStreams.size === 0) {\n
setAudioSessionType('playback');\n }\n }, 220);\n }\n }\n\n function
abortMicOnBackground() {\n if (state.micStarting) {\n state.micCancelPending =
true;\n }\n if (state.micState === 'recording') {\n
clearInterval(state.recInterval);\n state.recInterval = null;\n
state.recordedChunks = [];\n releaseMicStreamAndRestoreAudio(true);\n
applyAppMicLock('idle');\n updateComposerLayout();\n syncSendButton();\n
updateScrollBottomBtn();\n } else if (activeMicStreams.size > 0 ||
state.mediaStream) {\n releaseMicStreamAndRestoreAudio(true);\n }\n }\n\n
function pickSupportedRecorderMimeType() {\n if (typeof MediaRecorder ===
'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {\n return
'';\n }\n const candidates = [\n 'audio/mp4',\n 'audio/webm;codecs=opus',\n
'audio/webm',\n 'audio/ogg;codecs=opus',\n 'audio/aac'\n ];\n for (let i = 0; i
< candidates.length; i++) {\n try {\n if
(MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];\n } catch
(_) {}\n }\n return '';\n }\n\n function getFileExtForAudioMime(mime) {\n const
m = String(mime || '').toLowerCase();\n if (m.includes('mp4') ||
m.includes('m4a') || m.includes('aac')) return '.m4a';\n if (m.includes('webm'))
return '.webm';\n if (m.includes('ogg')) return '.ogg';\n if (m.includes('wav'))
return '.wav';\n return '.m4a';\n }\n\n function buildSttEndpoint() {\n if
(state.provider === 'direct') {\n const base = (state.apiKeys.customUrl ||
'').trim().replace(/\\/+$/, '');\n if (!base) {\n return { error: 'Не указан
Custom Endpoint URL в меню «API ключи».' };\n }\n const url =
/\\/audio\\/transcriptions$/i.test(base) ? base :
{base}/audio/transcriptions`;\n      return { url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };\n    }\n\n    const key = (state.apiKeys.openrouter || '').trim();\n    if (!key) {\n      return { error: 'Не задан OpenRouter Key. Откройте меню слева → «API ключи».' };\n    }\n    return {\n      url: `{OPENROUTER_API_BASE}/audio/transcriptions,\n
apiKey: key,\n isOpenRouter: true\n };\n }\n\n async function
startMicRecording() {\n // Re-entrancy guard: prevents double-tap from opening a
second leaked getUserMedia stream\n if (state.micStarting || state.micState !==
'idle') return;\n\n closePopover();\n closeContextMenu();\n
setBottomPanel(null);\n closeDrawer();\n stopActivePlayback();\n if
(document.activeElement && document.activeElement.blur) {\n
document.activeElement.blur();\n }\n\n const endpoint = buildSttEndpoint();\n if
(endpoint.error) {\n showToast(endpoint.error);\n return;\n }\n\n if
(!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !==
'function') {\n showToast('Микрофон недоступен в этом браузере');\n return;\n
}\n if (typeof MediaRecorder === 'undefined') {\n showToast('MediaRecorder не
поддерживается');\n return;\n }\n\n state.micStarting = true;\n
state.micCancelPending = false;\n micBtn.disabled = true;\n\n // Clean any
leftover stream & close WebAudio context before requesting hardware mic\n
releaseMicStreamAndRestoreAudio(false);\n // Keep audioSession in 'auto' so iOS
ties mic hardware lifetime strictly to MediaStreamTrack\n
setAudioSessionType('auto');\n\n let stream = null;\n try {\n try {\n stream =
await navigator.mediaDevices.getUserMedia({\n audio: {\n echoCancellation:
true,\n noiseSuppression: true,\n autoGainControl: true\n }\n });\n } catch (_)
{\n stream = await navigator.mediaDevices.getUserMedia({ audio: true });\n }\n }
catch (err) {\n state.micStarting = false;\n micBtn.disabled = false;\n
releaseMicStreamAndRestoreAudio(true);\n const name = err && err.name ? err.name
: '';\n if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {\n
showToast('Нет доступа к микрофону в настройках Safari');\n } else {\n
showToast('Не удалось включить микрофон');\n }\n return;\n }\n\n // Immediately
register every acquired MediaStream so it can never be orphaned\n
activeMicStreams.add(stream);\n\n if (state.micCancelPending ||
document.visibilityState === 'hidden') {\n state.micStarting = false;\n
state.micCancelPending = false;\n micBtn.disabled = false;\n
releaseMicStreamAndRestoreAudio(true);\n return;\n }\n\n const mimeType =
pickSupportedRecorderMimeType();\n let recorder;\n try {\n recorder = mimeType ?
new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);\n } catch
(_) {\n try {\n recorder = new MediaRecorder(stream);\n } catch (err2) {\n
state.micStarting = false;\n micBtn.disabled = false;\n
releaseMicStreamAndRestoreAudio(true);\n showToast('Ошибка инициализации
записи');\n return;\n }\n }\n\n state.mediaStream = stream;\n
state.mediaRecorder = recorder;\n state.recordedChunks = [];\n
state.recordedMimeType = recorder.mimeType || mimeType || 'audio/mp4';\n\n
recorder.ondataavailable = (e) => {\n if (e.data && e.data.size > 0) {\n
state.recordedChunks.push(e.data);\n }\n };\n\n // If iOS forcibly interrupts
the mic (incoming call / Siri), clean up immediately\n
stream.getAudioTracks().forEach((track) => {\n track.onended = () => {\n if
(state.micState === 'recording' && state.mediaStream === stream) {\n
stopMicAndTranscribe();\n }\n };\n });\n\n state.micStarting = false;\n
state.recSeconds = 0;\n state.recStartedAt = Date.now();\n
micStatusTimer.textContent = '0:00';\n applyAppMicLock('recording');\n\n
clearInterval(state.recInterval);\n state.recInterval = setInterval(() => {\n
state.recSeconds += 1;\n micStatusTimer.textContent =
formatMMSS(state.recSeconds);\n }, 1000);\n\n try {\n recorder.start(250);\n }
catch (_) {\n clearInterval(state.recInterval);\n state.recInterval = null;\n
releaseMicStreamAndRestoreAudio(true);\n applyAppMicLock('idle');\n
showToast('Не удалось начать запись');\n }\n }\n\n async function
stopMicAndTranscribe(autoSend = false) {\n if (state.micState !== 'recording')
return;\n\n clearInterval(state.recInterval);\n state.recInterval = null;\n\n
const shouldAutoSend = Boolean(autoSend);\n state.autoSendAfterTranscribe =
shouldAutoSend;\n\n const recorder = state.mediaRecorder;\n const elapsedSec =
Math.max(1, Math.round((Date.now() - (state.recStartedAt || Date.now()))
/ 1000));\n\n applyAppMicLock('transcribing');\n\n let readyForAutoSend =
false;\n\n try {\n if (recorder && recorder.state !== 'inactive') {\n await new
Promise((resolve) => {\n let done = false;\n let timerId = null;\n const finish
= () => {\n if (done) return;\n done = true;\n if (timerId)
clearTimeout(timerId);\n resolve();\n };\n recorder.onstop = finish;\n
recorder.onerror = finish;\n try {\n recorder.stop();\n } catch (_) {\n
finish();\n }\n timerId = setTimeout(finish, 1200);\n });\n }\n\n // Immediately
release all hardware mic tracks, clear registry & reset iOS audioSession\n
releaseMicStreamAndRestoreAudio(true);\n\n const mimeType =
state.recordedMimeType || (state.recordedChunks[0] &&
state.recordedChunks[0].type) || 'audio/mp4';\n const audioBlob = new
Blob(state.recordedChunks, { type: mimeType });\n state.recordedChunks = [];\n\n
if (!audioBlob || audioBlob.size < 256) {\n showToast('Запись слишком
короткая');\n return;\n }\n\n const endpoint = buildSttEndpoint();\n if
(endpoint.error) {\n showToast(endpoint.error);\n return;\n }\n\n const sttId =
state.sttId;\n const sttMeta = STT_MODELS.find((s) => s.id === sttId) ||
STT_MODELS[0];\n const ext = getFileExtForAudioMime(mimeType);\n const fd = new
FormData();\n fd.append('file', audioBlob, voice${ext});\n fd.append('model',
sttId);\n\n const headers = {};\n if (endpoint.apiKey) headers.Authorization =
Bearer
{endpoint.apiKey}`;\n      if (endpoint.isOpenRouter) {\n        headers['HTTP-Referer'] = window.location.origin || 'https://localhost';\n        headers['X-Title'] = 'OpenRouter PWA';\n      }\n\n      const resp = await fetch(endpoint.url, {\n        method: 'POST',\n        headers,\n        body: fd\n      });\n\n      captureRateLimitHeaders(resp.headers, sttId);\n\n      if (!resp.ok) {\n        const detail = await parseResponseErrorText(resp);\n        throw new Error(`STT ошибка ({resp.status}):
{detail || 'сбой распознавания'}`);\n      }\n\n      const ct = (resp.headers.get('content-type') || '').toLowerCase();\n      let transcript = '';\n      if (ct.includes('application/json')) {\n        const json = await resp.json();\n        transcript = String((json && (json.text || (json.data && json.data.text))) || '').trim();\n      } else if (ct.startsWith('text/plain') || !ct) {\n        const rawTxt = String(await resp.text()).trim();\n        if (!/^<(?:!doctype|html|head|body)\\b/i.test(rawTxt)) {\n          transcript = rawTxt;\n        }\n      } else {\n        throw new Error(`STT вернул нетекстовый ответ ({ct.split(';')[0]}));\n
}\n transcript = sanitizeTextForLlmHistory(transcript);\n\n const estCost =
sttMeta && sttMeta.usdPerMin\n ? (elapsedSec / 60) * sttMeta.usdPerMin\n : 0;\n
recordUsageEntry({\n type: 'stt',\n modelId: sttId,\n modelLabel: sttMeta ?
sttMeta.name : sttId,\n seconds: elapsedSec,\n cost: estCost,\n isFree: false\n
});\n scheduleBalanceRefreshAfterRequest();\n\n if (!transcript) {\n
showToast('Речь не распознана');\n return;\n }\n\n // Insert into input field;
auto-send immediately if user tapped Send while recording\n const existing =
chatInput.value.trim();\n chatInput.value = existing ? ${existing}
{transcript}` : transcript;\n      if (shouldAutoSend) {\n        readyForAutoSend = true;\n      }\n    } catch (err) {\n      releaseMicStreamAndRestoreAudio(true);\n      showToast(err && err.message ? err.message : 'Ошибка транскрибации');\n    } finally {\n      state.autoSendAfterTranscribe = false;\n      releaseMicStreamAndRestoreAudio(true);\n      applyAppMicLock('idle');\n      updateComposerLayout();\n      syncSendButton();\n      updateScrollBottomBtn();\n    }\n\n    if (readyForAutoSend && state.micState === 'idle') {\n      handleSendOrStop();\n    }\n  }\n\n  micBtn.addEventListener('click', () => {\n    if (state.micStarting || state.micState === 'transcribing') return;\n    if (state.micState === 'recording') {\n      stopMicAndTranscribe();\n    } else {\n      startMicRecording();\n    }\n  });\n\n  /* =========================================================================\n     OPENROUTER / DIRECT CHAT COMPLETIONS SSE STREAMING ENGINE\n     ========================================================================= */\n  function extractReasoningDelta(delta) {\n    if (!delta || typeof delta !== 'object') return '';\n    let out = '';\n    if (typeof delta.reasoning === 'string') out += delta.reasoning;\n    if (typeof delta.reasoning_content === 'string') out += delta.reasoning_content;\n    if (Array.isArray(delta.reasoning_details)) {\n      delta.reasoning_details.forEach((item) => {\n        if (!item) return;\n        if (typeof item.text === 'string') out += item.text;\n        else if (typeof item.summary === 'string') out += item.summary;\n      });\n    }\n    return out;\n  }\n\n  function formatLiveThinkingSnippet(reasoningBuf) {\n    if (!reasoningBuf) return 'Размышляю…';\n    const cleaned = reasoningBuf\n      .replace(/```[\\s\\S]*?```/g, ' ')\n      .replace(/[*#_`>]/g, '')\n      .trim();\n    if (!cleaned) return 'Размышляю…';\n    const lines = cleaned.split(/\\n+/).map((l) => l.trim()).filter(Boolean);\n    const last = lines[lines.length - 1] || cleaned;\n    if (last.length <= 86) return last;\n    return '…' + last.slice(-85).trim();\n  }\n\n  function buildChatApiEndpoint() {\n    if (state.provider === 'direct') {\n      const base = (state.apiKeys.customUrl || '').trim().replace(/\\/+/,
'');\n if (!base) {\n return { error: 'Не указан Custom Endpoint URL. Откройте
меню слева → «API ключи».' };\n }\n const url =
/\/chat\/completions/i.test(base) ? base : `{base}/chat/completions;\n return {
url, apiKey: (state.apiKeys.openrouter || '').trim(), isOpenRouter: false };\n
}\n\n const key = (state.apiKeys.openrouter || '').trim();\n if (!key) {\n
return { error: 'Не задан OpenRouter Key. Откройте меню слева → «API ключи» и
вставьте ключ.' };\n }\n return {\n url:
{OPENROUTER_API_BASE}/chat/completions`,\n      apiKey: key,\n      isOpenRouter: true\n    };\n  }\n\n  function sanitizeTextForLlmHistory(raw) {\n    if (typeof raw !== 'string') return '';\n    let s = raw;\n\n    // 1. Strip any embedded data: URI with base64 payload (audio/wav, audio/mp3, image/*, application/*, etc.)\n    s = s.replace(/data:[a-z0-9.+-]+\\/[a-z0-9.+-]+(?:;[^,\\s]*)?;base64,[A-Za-z0-9+/=_\\-\\r\\n]+/gi, '');\n\n    // 2. Strip standalone raw Base64 blobs (>= 512 chars) outside normal URLs\n    s = s.replace(/\\S{512,}/g, (token) => {\n      if (/^https?:\\/\\//i.test(token)) return token;\n      const compact = token.replace(/[\\r\\n]/g, '');\n      if (compact.length >= 512 && /^[A-Za-z0-9+/=_-]+/.test(compact))
{\n return '';\n }\n return token;\n });\n\n // 3. Strip null/control binary
characters & replacement-char garbage runs\n s =
s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, '');\n s =
s.replace(/\uFFFD{3,}/g, '');\n\n return s.trim();\n }\n\n function
extractStrictPlainText(val) {\n if (typeof val === 'string') return
sanitizeTextForLlmHistory(val);\n if (Array.isArray(val)) {\n return
sanitizeTextForLlmHistory(\n val\n .filter((p) => p && p.type === 'text' &&
typeof p.text === 'string')\n .map((p) => p.text)\n .join('\n')\n );\n }\n
return '';\n }\n\n function toCachedMultipartContent(text, skipSanitize = false)
{\n return [\n {\n type: 'text',\n text: skipSanitize ? String(text) :
sanitizeTextForLlmHistory(String(text)),\n cache_control: { type: 'ephemeral'
}\n }\n ];\n }\n\n function countRequestMessagesChars(messages) {\n if
(!Array.isArray(messages)) return 0;\n let total = 0;\n for (let i = 0; i <
messages.length; i++) {\n const c = messages[i] && messages[i].content;\n if
(typeof c === 'string') {\n total += c.length;\n } else if (Array.isArray(c))
{\n for (let j = 0; j < c.length; j++) {\n if (c[j] && c[j].type === 'text' &&
typeof c[j].text === 'string') {\n total += c[j].text.length;\n }\n }\n }\n }\n
return total;\n }\n\n function buildChatRequestMessages(chat, excludeMsgId,
enablePromptCaching = false) {\n const out = [];\n const devContextState =
getActiveDevContextState();\n const hasDevContext = devContextState.enabled;\n\n
// In Dev Patch Mode with at least one active In-AI file, bypass Persona & TTS
speech tags\n // completely so patching instructions stay conflict-free and
Prompt Caching prefix never invalidates.\n const generateSpeechTags =
hasDevContext ? false : isPersonaTtsTagsActive();\n\n if (hasDevContext) {\n
const devSysContent = buildDevPatchSystemContent(devContextState,
enablePromptCaching);\n if (devSysContent) {\n out.push({ role: 'system',
content: devSysContent });\n }\n } else {\n const activePersona =
state.personas[state.activePersonaIndex];\n const baseInstructions =
activePersona && typeof activePersona.instructions === 'string'\n ?
sanitizeTextForLlmHistory(activePersona.instructions)\n : '';\n const
sysInstructions = generateSpeechTags\n ? (baseInstructions ?
${baseInstructions}\\n\\n${TTS_SPEECH_MARKUP_SYSTEM_BLOCK} :
TTS_SPEECH_MARKUP_SYSTEM_BLOCK)\n : baseInstructions;\n if (sysInstructions) {\n
out.push({ role: 'system', content: sysInstructions });\n }\n }\n\n // Strict
allowlist: pure text + explicit user-uploaded attachments (image/pdf/text); zero
STT/TTS audio blobs\n (chat.messages || []).forEach((m) => {\n if (!m || m.id
=== excludeMsgId || m.isError) return;\n if (m.role === 'user') {\n const txt =
extractStrictPlainText(m.text);\n const atts = Array.isArray(m.attachments) ?
m.attachments : [];\n if (atts.length === 0) {\n if (txt) out.push({ role:
'user', content: txt });\n return;\n }\n\n const parts = [];\n
atts.forEach((att) => {\n if (!att) return;\n if (att.kind === 'text' && typeof
att.textContent === 'string' && att.textContent.trim()) {\n const safeName =
String(att.name || 'file.txt').replace(/[\r\n]/g, ' ');\n parts.push({\n type:
'text',\n text: [Прикреплённый файл: ${safeName}]\\n${att.textContent}\n });\n
}\n });\n if (txt) {\n parts.push({ type: 'text', text: txt });\n }\n
atts.forEach((att) => {\n if (!att) return;\n if (att.kind === 'image' && typeof
att.dataUrl === 'string' && /^data:image\//i.test(att.dataUrl)) {\n
parts.push({\n type: 'image_url',\n image_url: { url: att.dataUrl }\n });\n }
else if (att.kind === 'pdf' && typeof att.dataUrl === 'string' &&
/^data:application\/pdf/i.test(att.dataUrl)) {\n parts.push({\n type: 'file',\n
file: {\n filename: String(att.name || 'document.pdf'),\n file_data:
att.dataUrl\n }\n });\n }\n });\n\n if (parts.length > 0) {\n // If only text
parts exist, collapse to a single string when possible\n const allText =
parts.every((p) => p.type === 'text');\n if (allText) {\n out.push({ role:
'user', content: parts.map((p) => p.text).join('\n\n') });\n } else {\n
out.push({ role: 'user', content: parts });\n }\n }\n } else if (m.role ===
'assistant') {\n let rawAssistant = typeof m.plainText === 'string' ?
m.plainText : '';\n if (rawAssistant && (m.devPatch ||
rawAssistant.includes('<<<SEARCH') || rawAssistant.includes('<<<FILE:'))) {\n
const dpHist = extractDevPatchDisplayParts(rawAssistant, false);\n if
(dpHist.hasAnyMarker) {\n const fileDesc = m.devPatch &&
Array.isArray(m.devPatch.slots) && m.devPatch.slots.length > 0\n ?
m.devPatch.slots.map((s) => s.fileName).join(', ')\n : (m.devPatch &&
m.devPatch.fileName) || 'file';\n const summaryLine = m.devPatch\n ?
(m.devPatch.status === 'ok'\n ? [Patch applied:
${m.devPatch.applied}/${m.devPatch.total} blocks on ${fileDesc}]\n : [Patch
failed: ${m.devPatch.error || 'error'}])\n : '[Patch blocks omitted; latest
file(s) are in system context]';\n rawAssistant = dpHist.cleanComment ?
${dpHist.cleanComment}\\n\\n${summaryLine} : summaryLine;\n }\n }\n let txt =
extractStrictPlainText(rawAssistant);\n // When tag generation is OFF, strip
tags from assistant history to prevent few-shot inertia\n if (txt &&
!generateSpeechTags) {\n txt = stripTtsTagsOutsideCode(txt, false);\n }\n if
(txt) out.push({ role: 'assistant', content: txt });\n }\n });\n\n // OpenRouter
Prompt Caching (Anthropic / Google Gemini explicit breakpoints):\n //
Breakpoint 1: static system prompt (keeps persona cached across turns & edits)\n
// Breakpoint 2: rolling last historical message right before the new user
turn\n if (enablePromptCaching && out.length > 0) {\n if (out[0].role ===
'system' && typeof out[0].content === 'string' && out[0].content.length >= 256)
{\n out[0] = {\n role: 'system',\n content:
toCachedMultipartContent(out[0].content, hasDevContext)\n };\n }\n\n // Place
rolling cache breakpoint on the message immediately preceding the latest user
turn\n const lastIdx = out.length - 1;\n const historyIdx = lastIdx >= 1 &&
out[lastIdx].role === 'user' ? lastIdx - 1 : -1;\n if (historyIdx >= 0 &&
out[historyIdx].role !== 'system') {\n if (typeof out[historyIdx].content ===
'string') {\n out[historyIdx] = {\n role: out[historyIdx].role,\n content:
toCachedMultipartContent(out[historyIdx].content)\n };\n } else if
(Array.isArray(out[historyIdx].content) && out[historyIdx].content.length > 0)
{\n const clonedParts = out[historyIdx].content.map((p) => Object.assign({},
p));\n let targetPartIdx = -1;\n for (let k = clonedParts.length - 1; k >= 0;
k--) {\n if (clonedParts[k].type === 'text') {\n targetPartIdx = k;\n break;\n
}\n }\n if (targetPartIdx === -1) targetPartIdx = clonedParts.length - 1;\n
clonedParts[targetPartIdx].cache_control = { type: 'ephemeral' };\n
out[historyIdx] = {\n role: out[historyIdx].role,\n content: clonedParts\n };\n
}\n }\n }\n\n return out;\n }\n\n function mergeStreamUsage(prev, next) {\n if
(!next || typeof next !== 'object') return prev;\n if (!prev) return
Object.assign({}, next);\n const merged = Object.assign({}, prev, next);\n if
(prev.prompt_tokens_details || next.prompt_tokens_details) {\n
merged.prompt_tokens_details = Object.assign(\n {},\n prev.prompt_tokens_details
|| {},\n next.prompt_tokens_details || {}\n );\n }\n if
(prev.input_tokens_details || next.input_tokens_details) {\n
merged.input_tokens_details = Object.assign(\n {},\n prev.input_tokens_details
|| {},\n next.input_tokens_details || {}\n );\n }\n if
(prev.completion_tokens_details || next.completion_tokens_details) {\n
merged.completion_tokens_details = Object.assign(\n {},\n
prev.completion_tokens_details || {},\n next.completion_tokens_details || {}\n
);\n }\n return merged;\n }\n\n function extractCachedTokensFromUsage(usage) {\n
if (!usage || typeof usage !== 'object') {\n return { cachedTokens: 0,
cacheWriteTokens: 0, reasoningTokens: 0 };\n }\n const details =
usage.prompt_tokens_details || usage.input_tokens_details || {};\n const
compDetails = usage.completion_tokens_details || usage.output_tokens_details ||
{};\n const rawCached =\n details.cached_tokens !== undefined ?
details.cached_tokens :\n (usage.cache_read_input_tokens !== undefined ?
usage.cache_read_input_tokens : usage.cached_tokens);\n const rawWrite =\n
details.cache_write_tokens !== undefined ? details.cache_write_tokens :\n
usage.cache_creation_input_tokens;\n const rawReasoning =\n
compDetails.reasoning_tokens !== undefined ? compDetails.reasoning_tokens :\n
usage.reasoning_tokens;\n\n return {\n cachedTokens: Math.max(0,
Number(rawCached) || 0),\n cacheWriteTokens: Math.max(0, Number(rawWrite)
|| 0),\n reasoningTokens: Math.max(0, Number(rawReasoning) || 0)\n };\n }\n\n
function isCacheControlRejectionError(status, detail) {\n if (status !== 400 &&
status !== 422) return false;\n const lower = String(detail ||
'').toLowerCase();\n return (\n lower.includes('cache_control') ||\n
lower.includes('cache control') ||\n lower.includes('ephemeral') ||\n
(lower.includes('content') && lower.includes('must be a string'))\n );\n }\n\n
function learnFromReasoningApiError(modelObj, sentThinking, rawDetail) {\n if
(!modelObj || !modelObj.id || !rawDetail) return null;\n const lower =
String(rawDetail).toLowerCase();\n\n const isMandatoryErr =\n
(lower.includes('reasoning') && (lower.includes('mandatory') ||
lower.includes('cannot be disabled') || lower.includes('required'))) ||\n
(lower.includes('thinking') && (lower.includes('mandatory') ||
lower.includes('cannot be disabled')));\n\n if (isMandatoryErr) {\n const
curLevels = Array.isArray(modelObj.thinkingLevels) ?
modelObj.thinkingLevels.slice() : ['minimal', 'low', 'medium', 'high'];\n let
nextLevels = curLevels.filter((l) => l !== 'none');\n if (sentThinking ===
'minimal') {\n nextLevels = nextLevels.filter((l) => l !== 'minimal');\n }\n if
(nextLevels.length === 0) nextLevels = ['low', 'medium', 'high'];\n
saveModelCapsOverride(modelObj.id, { supportsReasoning: true, thinkingLevels:
nextLevels });\n const newObj = ALL_THINKING_LEVELS.find((t) => t.id ===
state.thinking) || { label: state.thinking };\n return Для модели
${modelObj.label} Thinking обязателен — недоступная опция скрыта из списка,
уровень переключён на ${newObj.label}. Повторите запрос.\\n(${rawDetail});\n
}\n\n const isUnsupportedReasoningErr =\n (lower.includes('reasoning') &&
(lower.includes('not supported') || lower.includes('does not support') ||
lower.includes('unsupported'))) &&\n !lower.includes('effort');\n\n if
(isUnsupportedReasoningErr) {\n saveModelCapsOverride(modelObj.id, {
supportsReasoning: false, thinkingLevels: ['none'] });\n return Модель
${modelObj.label} не поддерживает Thinking — опция отключена автоматически.
Повторите запрос.\\n(${rawDetail});\n }\n\n const isEffortErr =\n
(lower.includes('reasoning') || lower.includes('effort') ||
lower.includes('thinking')) &&\n (lower.includes('invalid') ||
lower.includes('unsupported') || lower.includes('not supported') ||
lower.includes('must be') || lower.includes('allowed') ||
lower.includes('expected'));\n\n if (isEffortErr && sentThinking) {\n // Try
extracting explicit allowed effort names if error lists them\n let nextLevels =
[];\n const enumTailMatch = lower.match(/(?:expected|one
of|allowed|supported|valid)[^.\\n]/);\n if (enumTailMatch) {\n const segment =
enumTailMatch[0];\n nextLevels = VALID_EFFORT_ORDER.filter((lvl) => new
RegExp(\\\\b${lvl}\\\\b).test(segment));\n }\n if (nextLevels.length === 0) {\n
const curLevels = Array.isArray(modelObj.thinkingLevels) ?
modelObj.thinkingLevels.slice() : ['low', 'medium', 'high'];\n nextLevels =
curLevels.filter((l) => l !== sentThinking);\n }\n if (nextLevels.length === 0)
nextLevels = ['low', 'medium', 'high'];\n saveModelCapsOverride(modelObj.id, {
supportsReasoning: true, thinkingLevels: nextLevels });\n const newObj =
ALL_THINKING_LEVELS.find((t) => t.id === state.thinking) || { label:
state.thinking };\n return Уровень Thinking «${sentThinking}» недоступен для
модели ${modelObj.label} — опция скрыта, переключено на ${newObj.label}.
Повторите запрос.\\n(${rawDetail});\n }\n\n return null;\n }\n\n function
formatApiErrorForChat(status, rawDetail, usingFlex, modelLabel) {\n const detail
= String(rawDetail || '').trim();\n const lower = detail.toLowerCase();\n\n if
(usingFlex) {\n const looksLikeFlexRejection =\n status === 400 ||\n status
=== 404 ||\n status === 422 ||\n lower.includes('flex') ||\n
lower.includes('service_tier') ||\n lower.includes('service tier') ||\n
lower.includes('tier') ||\n lower.includes('no endpoints found') ||\n
lower.includes('no allowed providers') ||\n lower.includes('unsupported') ||\n
lower.includes('not supported');\n\n if (looksLikeFlexRejection) {\n const
suffix = detail ? \\n(${detail}) : '';\n return Режим Flex недоступен для модели
${modelLabel}. Отключите Flex в меню модели и повторите запрос.${suffix};\n }\n
}\n\n if (status === 401) {\n return 'Неверный API ключ (401). Проверьте
OpenRouter Key в меню слева.';\n }\n if (status === 402) {\n return
'Недостаточно средств на балансе OpenRouter (402).';\n }\n if (status === 429)
{\n return Превышен лимит запросов (429).${detail ? ' ' + detail : ''};\n }\n\n
return Ошибка API${status ?  (${status}) : ''}: ${detail || 'не удалось получить
ответ.'};\n }\n\n function setAssistantError(chat, aiMsg, errorText) {\n
aiMsg.liveThinking = null;\n aiMsg.streaming = false;\n aiMsg.isError = true;\n
aiMsg.plainText = errorText;\n aiMsg.html = <div
class=\"msg-error-card\">${escapeHtml(errorText).replace(/\\n/g,
'<br>')}</div>;\n persistChat(chat);\n }\n\n async function
parseResponseErrorText(resp) {\n try {\n const raw = await resp.text();\n if
(!raw) return resp.statusText || '';\n try {\n const j = JSON.parse(raw);\n if
(j && j.error) {\n const msg = j.error.message || '';\n const metaRaw =
j.error.metadata && j.error.metadata.raw ? String(j.error.metadata.raw) : '';\n
if (metaRaw && metaRaw !== msg) {\n return msg ? ${msg} — ${metaRaw} :
metaRaw;\n }\n if (msg) return msg;\n }\n if (j && j.message) return
String(j.message);\n } catch () {}\n return raw.slice(0, 320);\n } catch () {\n
return resp.statusText || '';\n }\n }\n\n function startInlineUserEdit(msgId)
{\n if (state.micState !== 'idle') return;\n const chat = getActiveChat();\n if
(!chat) return;\n const msg = chat.messages.find((m) => m.id === msgId && m.role
=== 'user');\n if (!msg) return;\n closePopover();\n setBottomPanel(null);\n
msg.collapsed = false;\n state.editingMsgId = msg.id;\n state.editingMsgDraft =
msg.text || '';\n renderFeed();\n }\n\n function cancelInlineUserEdit() {\n if
(!state.editingMsgId) return;\n state.editingMsgId = null;\n
state.editingMsgDraft = '';\n renderFeed();\n }\n\n async function
submitInlineUserEdit(msgId) {\n if (state.micState !== 'idle') return;\n const
chat = getActiveChat();\n if (!chat) return;\n const idx =
chat.messages.findIndex((m) => m.id === msgId && m.role === 'user');\n if (idx
=== -1) {\n cancelInlineUserEdit();\n return;\n }\n\n const newText =
String(state.editingMsgDraft || '').trim();\n if (!newText) {\n
showToast('Сообщение не может быть пустым');\n return;\n }\n\n if
(state.autoTts) {\n unlockAudioSyncInUserGesture(true);\n }\n\n
closePopover();\n setBottomPanel(null);\n stopActivePlayback();\n
abortGeneration(false, true);\n\n const now = new Date();\n const targetMsg =
chat.messages[idx];\n targetMsg.text = newText;\n targetMsg.timestamp =
formatCompactTimestamp(now);\n targetMsg.collapsed = false;\n\n if (idx === 0)
{\n chat.title = newText.slice(0, 32) + (newText.length > 32 ? '…' : '');\n }\n
chat.date = Сегодня · ${String(now.getHours()).padStart(2,
'0')}:${String(now.getMinutes()).padStart(2, '0')};\n chat.messages =
chat.messages.slice(0, idx + 1);\n\n state.editingMsgId = null;\n
state.editingMsgDraft = '';\n persistChat(chat);\n\n await
runAssistantCompletion(chat);\n }\n\n async function retryFromUserMessage(msgId)
{\n if (state.micState !== 'idle') return;\n const chat = getActiveChat();\n if
(!chat) return;\n const idx = chat.messages.findIndex((m) => m.id === msgId &&
m.role === 'user');\n if (idx === -1) return;\n\n if (state.autoTts) {\n
unlockAudioSyncInUserGesture(true);\n }\n\n closePopover();\n
setBottomPanel(null);\n state.editingMsgId = null;\n state.editingMsgDraft =
'';\n stopActivePlayback();\n abortGeneration(false, true);\n\n const now = new
Date();\n chat.date = Сегодня · ${String(now.getHours()).padStart(2,
'0')}:${String(now.getMinutes()).padStart(2, '0')};\n chat.messages =
chat.messages.slice(0, idx + 1);\n persistChat(chat);\n\n await
runAssistantCompletion(chat);\n }\n\n async function
retryAssistantMessage(msgId) {\n if (state.micState !== 'idle') return;\n const
chat = getActiveChat();\n if (!chat) return;\n const idx =
chat.messages.findIndex((m) => m.id === msgId && m.role === 'assistant');\n if
(idx === -1) return;\n\n const hasUserBefore = chat.messages.slice(0,
idx).some(\n (m) => m && m.role === 'user' && ((m.text || '').trim() ||
(Array.isArray(m.attachments) && m.attachments.length > 0))\n );\n if
(!hasUserBefore) {\n showToast('Нет исходного сообщения пользователя');\n
return;\n }\n\n if (state.autoTts) {\n unlockAudioSyncInUserGesture(true);\n
}\n\n closePopover();\n setBottomPanel(null);\n state.editingMsgId = null;\n
state.editingMsgDraft = '';\n stopActivePlayback();\n abortGeneration(false,
true);\n\n const now = new Date();\n chat.date = Сегодня ·
${String(now.getHours()).padStart(2,
'0')}:${String(now.getMinutes()).padStart(2, '0')};\n chat.messages =
chat.messages.slice(0, idx);\n persistChat(chat);\n\n await
runAssistantCompletion(chat);\n }\n\n async function handleSendOrStop() {\n //
Tapping Send during audio recording stops recording, runs STT, and immediately
sends the result\n if (state.micState === 'recording') {\n
stopMicAndTranscribe(true);\n return;\n }\n if (state.micState !== 'idle')
return;\n if (state.generatingMsgId) {\n abortGeneration(true, true);\n
return;\n }\n\n const text = chatInput.value.trim();\n const attachments =
state.pendingAttachments.slice();\n if (!text && attachments.length === 0)
return;\n\n // Unlock iOS Safari single  synchronously inside Send tap when Auto
TTS is enabled\n if (state.autoTts) {\n unlockAudioSyncInUserGesture(true);\n
}\n\n setBottomPanel(null);\n closePopover();\n state.editingMsgId = null;\n
state.editingMsgDraft = '';\n\n let chat = getActiveChat();\n if (!chat) {\n
chat = createNewChatObject();\n state.chats.unshift(chat);\n
sortChatsPinnedFirst();\n state.activeChatId = chat.id;\n persistSettings();\n
}\n\n const now = new Date();\n if (chat.messages.length === 0) {\n if (text)
{\n chat.title = text.slice(0, 32) + (text.length > 32 ? '…' : '');\n } else if
(attachments.length > 0) {\n const firstAtt = attachments[0];\n const
fallbackTitle = firstAtt.kind === 'image' ? Фото: ${firstAtt.name} : Файл:
${firstAtt.name};\n chat.title = fallbackTitle.slice(0, 32) +
(fallbackTitle.length > 32 ? '…' : '');\n }\n }\n chat.date = Сегодня ·
${String(now.getHours()).padStart(2,
'0')}:${String(now.getMinutes()).padStart(2, '0')};\n\n chat.messages.push({\n
id: 'u-' + Date.now(),\n role: 'user',\n timestamp:
formatCompactTimestamp(now),\n collapsed: false,\n text,\n attachments:
attachments.length > 0 ? attachments : undefined\n });\n persistChat(chat);\n\n
chatInput.value = '';\n state.pendingAttachments = [];\n renderAttachTray();\n
updateComposerLayout();\n\n await runAssistantCompletion(chat);\n }\n\n async
function runAssistantCompletion(chat) {\n if (!chat) return;\n const curModel =
getCurrentModelObj();\n const capturedModelId = curModel ? curModel.id :
state.modelId;\n const capturedModelLabel = curModel ? curModel.label :
state.modelLabel;\n const availableLevels =
getAvailableThinkingLevels(curModel);\n const capturedThinking =
state.thinking;\n const usingFlex = state.provider === 'openrouter' &&
Boolean(curModel && curModel.supportsFlex) && Boolean(state.flexEnabled);\n
const devPatchArmed = getActiveDevContextState().enabled;\n\n const aiId = 'a-'
+ (Date.now() + 1);\n const aiMsg = {\n id: aiId,\n role: 'assistant',\n model:
capturedModelLabel,\n timestamp: formatCompactTimestamp(new Date()),\n
collapsed: false,\n liveThinking: state.thinking !== 'none' ? 'Размышляю…' :
'Подключение…',\n streaming: false,\n isError: false,\n plainText: '',\n html:
'',\n images: [],\n citations: []\n };\n\n const appendUniqueAiImage = (url, alt
= '') => {\n const cleanUrl = String(url || '').trim();\n if (!cleanUrl ||
!isSafeRenderImageUrl(cleanUrl)) return false;\n if (aiMsg.images.some((im) =>
im.url === cleanUrl)) return false;\n aiMsg.images.push({ url: cleanUrl, alt:
String(alt || 'Изображение') });\n return true;\n };\n\n const
appendUniqueCitation = (url, title = '') => {\n const cleanUrl = String(url ||
'').trim();\n if (!/^https?:\/\//i.test(cleanUrl)) return;\n if
(aiMsg.citations.some((c) => c.url === cleanUrl)) return;\n
aiMsg.citations.push({ url: cleanUrl, title: String(title || '').trim() });\n
};\n\n const collectMultimodalFromObj = (obj) => {\n let textOut = '';\n let
addedImg = false;\n if (!obj || typeof obj !== 'object') return { textOut,
addedImg };\n\n if (typeof obj.content === 'string') {\n textOut +=
obj.content;\n } else if (Array.isArray(obj.content)) {\n
obj.content.forEach((part) => {\n if (!part) return;\n if (typeof part ===
'string') {\n textOut += part;\n } else if (part.type === 'text' && typeof
part.text === 'string') {\n textOut += part.text;\n } else if (part.type ===
'image_url' && part.image_url && part.image_url.url) {\n if
(appendUniqueAiImage(part.image_url.url, part.alt || '')) addedImg = true;\n }
else if (part.type === 'image' && (part.url || part.data)) {\n const u =
part.url || data:${part.mime_type || 'image/png'};base64,${part.data};\n if
(appendUniqueAiImage(u, part.alt || '')) addedImg = true;\n }\n });\n }\n\n if
(Array.isArray(obj.images)) {\n obj.images.forEach((item) => {\n if (!item)
return;\n if (typeof item === 'string') {\n if (appendUniqueAiImage(item, ''))
addedImg = true;\n } else if (item.image_url && item.image_url.url) {\n if
(appendUniqueAiImage(item.image_url.url, item.alt || '')) addedImg = true;\n }
else if (item.url) {\n if (appendUniqueAiImage(item.url, item.alt || ''))
addedImg = true;\n } else if (item.b64_json) {\n const mime = item.mime_type ||
'image/png';\n if (appendUniqueAiImage(data:${mime};base64,${item.b64_json},
item.alt || '')) addedImg = true;\n }\n });\n }\n\n if
(Array.isArray(obj.annotations)) {\n obj.annotations.forEach((ann) => {\n if
(!ann) return;\n if (ann.type === 'url_citation' && ann.url_citation &&
ann.url_citation.url) {\n appendUniqueCitation(ann.url_citation.url,
ann.url_citation.title || '');\n } else if (ann.url) {\n
appendUniqueCitation(ann.url, ann.title || '');\n }\n });\n }\n\n return {
textOut, addedImg };\n };\n\n const collectTopLevelCitations = (payloadObj) =>
{\n if (!payloadObj || typeof payloadObj !== 'object') return;\n if
(Array.isArray(payloadObj.citations)) {\n payloadObj.citations.forEach((cit) =>
{\n if (typeof cit === 'string') appendUniqueCitation(cit, '');\n else if (cit
&& cit.url) appendUniqueCitation(cit.url, cit.title || '');\n });\n }\n };\n\n
chat.messages.push(aiMsg);\n\n const endpoint = buildChatApiEndpoint();\n if
(endpoint.error) {\n setAssistantError(chat, aiMsg, endpoint.error);\n
syncSendButton();\n renderFeed(true);\n return;\n }\n\n const controller = new
AbortController();\n state.abortController = controller;\n state.generatingMsgId
= aiId;\n state.generatingChatId = chat.id;\n syncSendButton();\n
renderFeed(true);\n\n const usePromptCaching = Boolean(endpoint.isOpenRouter) &&
(!curModel || curModel.supportsPromptCaching !== false);\n\n const
outgoingMessages = buildChatRequestMessages(chat, aiId, usePromptCaching);\n
const sentPayloadChars = countRequestMessagesChars(outgoingMessages);\n\n const
requestBody = {\n model: capturedModelId,\n messages: outgoingMessages,\n
stream: true,\n stream_options: { include_usage: true }\n };\n\n if
(endpoint.isOpenRouter) {\n // OpenRouter native flag to always include
cached_tokens + exact discounted cost in SSE usage\n requestBody.usage = {
include: true };\n // Stable per-chat identifier helps OpenRouter sticky-route
to the same provider/replica for cache hits\n if (chat && chat.id) {\n
requestBody.user = String(chat.id).slice(0, 128);\n }\n }\n\n if (curModel &&
curModel.supportsReasoning) {\n if (state.thinking === 'none' &&
availableLevels.some((l) => l.id === 'none')) {\n requestBody.reasoning = {
enabled: false };\n } else if (state.thinking !== 'none') {\n
requestBody.reasoning = { effort: state.thinking };\n }\n }\n\n if (usingFlex)
{\n requestBody.service_tier = 'flex';\n }\n\n const headers = {\n
'Content-Type': 'application/json',\n Accept: 'text/event-stream'\n };\n if
(endpoint.apiKey) {\n headers.Authorization = Bearer ${endpoint.apiKey};\n }\n
if (endpoint.isOpenRouter) {\n headers['HTTP-Referer'] = window.location.origin
|| 'https://localhost';\n headers['X-Title'] = 'OpenRouter PWA';\n }\n\n let
reasoningBuffer = '';\n let finalUsage = null;\n let streamError = null;\n\n try
{\n let resp = await fetch(endpoint.url, {\n method: 'POST',\n headers,\n body:
JSON.stringify(requestBody),\n signal: controller.signal\n });\n\n
captureRateLimitHeaders(resp.headers, capturedModelId);\n\n if (!resp.ok) {\n
let detail = await parseResponseErrorText(resp);\n if (state.generatingMsgId !==
aiId) return;\n\n // Safe auto-fallback if a specific model/endpoint rejects
explicit cache_control blocks\n if (usePromptCaching &&
isCacheControlRejectionError(resp.status, detail)) {\n
saveModelCapsOverride(capturedModelId, { supportsPromptCaching: false });\n
requestBody.messages = buildChatRequestMessages(chat, aiId, false);\n resp =
await fetch(endpoint.url, {\n method: 'POST',\n headers,\n body:
JSON.stringify(requestBody),\n signal: controller.signal\n });\n
captureRateLimitHeaders(resp.headers, capturedModelId);\n if (!resp.ok) {\n
detail = await parseResponseErrorText(resp);\n if (state.generatingMsgId !==
aiId) return;\n }\n }\n\n if (!resp.ok) {\n const learnedMsg = (resp.status
=== 400 || resp.status === 422)\n ? learnFromReasoningApiError(curModel,
capturedThinking, detail)\n : null;\n setAssistantError(chat, aiMsg, learnedMsg
|| formatApiErrorForChat(resp.status, detail, usingFlex, capturedModelLabel));\n
return;\n }\n }\n\n const contentType = (resp.headers.get('content-type') ||
'').toLowerCase();\n\n // Fallback if provider returned non-streaming JSON
response\n if (contentType.includes('application/json') || !resp.body ||
!resp.body.getReader) {\n const data = await resp.json();\n if
(state.generatingMsgId !== aiId) return;\n if (data && data.error) {\n const msg
= data.error.message || JSON.stringify(data.error);\n setAssistantError(chat,
aiMsg, formatApiErrorForChat(data.error.code || 0, msg, usingFlex,
capturedModelLabel));\n return;\n }\n collectTopLevelCitations(data);\n const
choice = data && data.choices && data.choices[0];\n const extracted =
collectMultimodalFromObj(choice && choice.message);\n const content =
extracted.textOut;\n if (data && data.usage) finalUsage =
mergeStreamUsage(finalUsage, data.usage);\n aiMsg.liveThinking = null;\n
aiMsg.streaming = false;\n aiMsg.plainText = content;\n if (devPatchArmed) {\n
await processDevPatchResponse(aiMsg, true);\n }\n const dpFinalJson =
extractDevPatchDisplayParts(aiMsg.plainText, false);\n aiMsg.html =
renderMarkdownToHtml(dpFinalJson.hasAnyMarker ? dpFinalJson.cleanComment :
aiMsg.plainText, false);\n persistChat(chat);\n } else {\n const reader =
resp.body.getReader();\n const decoder = new TextDecoder('utf-8');\n let
sseBuffer = '';\n\n const processSseLine = (rawLine) => {\n const line =
rawLine.trim();\n if (!line || line.startsWith(':')) return;\n if
(!line.startsWith('data:')) return;\n const dataStr = line.slice(5).trim();\n if
(!dataStr || dataStr === '[DONE]') return;\n\n let parsed;\n try {\n parsed =
JSON.parse(dataStr);\n } catch () {\n return;\n }\n\n if (parsed &&
parsed.error) {\n const errMsg = parsed.error.message || (parsed.error.metadata
&& parsed.error.metadata.raw) || 'Ошибка потока';\n streamError = { code:
parsed.error.code || 0, message: errMsg };\n return;\n }\n\n if (parsed &&
parsed.usage) {\n finalUsage = mergeStreamUsage(finalUsage, parsed.usage);\n }\n
collectTopLevelCitations(parsed);\n\n const choice = parsed && parsed.choices &&
parsed.choices[0];\n if (!choice) return;\n const delta = choice.delta ||
choice.message || {};\n\n const reasoningChunk = extractReasoningDelta(delta);\n
if (reasoningChunk && !aiMsg.plainText && aiMsg.images.length === 0) {\n
reasoningBuffer += reasoningChunk;\n aiMsg.liveThinking =
formatLiveThinkingSnippet(reasoningBuffer);\n scheduleStreamDOMUpdate(aiMsg);\n
}\n\n const { textOut: contentChunk, addedImg } =
collectMultimodalFromObj(delta);\n if (contentChunk || addedImg) {\n if
(aiMsg.liveThinking !== null) {\n aiMsg.liveThinking = null;\n }\n
aiMsg.streaming = true;\n if (contentChunk) aiMsg.plainText += contentChunk;\n
scheduleStreamDOMUpdate(aiMsg);\n }\n };\n\n while (true) {\n const { value,
done } = await reader.read();\n if (state.generatingMsgId !== aiId) {\n try {
await reader.cancel(); } catch () {}\n return;\n }\n if (done) break;\n\n
sseBuffer += decoder.decode(value, { stream: true });\n const lines =
sseBuffer.split('\n');\n sseBuffer = lines.pop() || '';\n\n for (let i = 0; i <
lines.length; i++) {\n processSseLine(lines[i]);\n if (streamError) break;\n }\n
if (streamError) {\n try { await reader.cancel(); } catch (_) {}\n break;\n }\n
}\n\n if (!streamError && sseBuffer.trim()) {\n processSseLine(sseBuffer);\n
}\n\n if (state.generatingMsgId !== aiId) return;\n\n if (streamError) {\n if
(aiMsg.plainText.trim()) {\n aiMsg.plainText +=
\\n\\n[${formatApiErrorForChat(streamError.code, streamError.message, usingFlex,
capturedModelLabel)}];\n aiMsg.liveThinking = null;\n aiMsg.streaming = false;\n
aiMsg.html = renderMarkdownToHtml(aiMsg.plainText, false);\n
persistChat(chat);\n } else {\n setAssistantError(chat, aiMsg,
formatApiErrorForChat(streamError.code, streamError.message, usingFlex,
capturedModelLabel));\n }\n } else {\n aiMsg.liveThinking = null;\n
aiMsg.streaming = false;\n if (!aiMsg.plainText.trim() && aiMsg.images.length
=== 0) {\n setAssistantError(chat, aiMsg, 'Модель вернула пустой ответ.');\n }
else {\n if (devPatchArmed) {\n await processDevPatchResponse(aiMsg, true);\n
}\n const dpFinalSse = extractDevPatchDisplayParts(aiMsg.plainText, false);\n
aiMsg.html = renderMarkdownToHtml(dpFinalSse.hasAnyMarker ?
dpFinalSse.cleanComment : aiMsg.plainText, false);\n persistChat(chat);\n }\n
}\n }\n\n // Log usage (including cached_tokens & discounted cost) into 24h
IndexedDB store + message metadata\n if (!aiMsg.isError && curModel) {\n const
promptTok = Number(finalUsage && finalUsage.prompt_tokens) || 0;\n const compTok
= Number(finalUsage && finalUsage.completion_tokens) || 0;\n const totalTok =
Number(finalUsage && finalUsage.total_tokens) || (promptTok + compTok);\n const
{ cachedTokens, cacheWriteTokens, reasoningTokens } =
extractCachedTokensFromUsage(finalUsage);\n const uncachedPromptTok =
Math.max(0, promptTok - cachedTokens);\n\n let costUsd = 0;\n if (finalUsage &&
typeof finalUsage.cost === 'number') {\n costUsd = finalUsage.cost;\n } else if
(curModel.pricing) {\n const pPrice = curModel.pricing.prompt || 0;\n const
cPrice = curModel.pricing.completion || 0;\n const readPrice = typeof
curModel.pricing.cacheRead === 'number' && curModel.pricing.cacheRead >= 0\n ?
curModel.pricing.cacheRead\n : pPrice * 0.1;\n const writePrice = typeof
curModel.pricing.cacheWrite === 'number' && curModel.pricing.cacheWrite > 0\n ?
curModel.pricing.cacheWrite\n : 0;\n costUsd =\n uncachedPromptTok * pPrice +\n
cachedTokens * readPrice +\n cacheWriteTokens * writePrice +\n compTok *
cPrice;\n }\n\n if (promptTok > 0 || compTok > 0) {\n aiMsg.usage = {\n
promptTokens: promptTok,\n completionTokens: compTok,\n reasoningTokens,\n
cachedTokens,\n cacheWriteTokens,\n sentChars: sentPayloadChars,\n cost:
costUsd\n };\n persistChat(chat);\n }\n\n recordUsageEntry({\n type: 'chat',\n
modelId: capturedModelId,\n modelLabel: capturedModelLabel,\n tokens:
totalTok,\n promptTokens: promptTok,\n completionTokens: compTok,\n
cachedTokens,\n cacheWriteTokens,\n cost: costUsd,\n isFree:
Boolean(curModel.isFree)\n });\n scheduleBalanceRefreshAfterRequest();\n }\n }
catch (err) {\n if (state.generatingMsgId !== aiId || (err && err.name ===
'AbortError')) {\n return;\n }\n const errMsg = err && err.message ? err.message
: 'Сбой сети';\n if (aiMsg.plainText.trim()) {\n aiMsg.liveThinking = null;\n
aiMsg.streaming = false;\n aiMsg.plainText += \\n\\n[Соединение прервано:
${errMsg}];\n aiMsg.html = renderMarkdownToHtml(aiMsg.plainText, false);\n
persistChat(chat);\n } else {\n setAssistantError(chat, aiMsg, Ошибка
соединения: ${errMsg});\n }\n } finally {\n if (state.generatingMsgId === aiId)
{\n if (state.streamRafId) {\n cancelAnimationFrame(state.streamRafId);\n
state.streamRafId = null;\n }\n state.abortController = null;\n
state.generatingMsgId = null;\n state.generatingChatId = null;\n
syncSendButton();\n\n const isNearBottom = (chatFeed.scrollHeight -
chatFeed.scrollTop - chatFeed.clientHeight) < 120;\n if (state.activeChatId ===
chat.id) {\n renderFeed(isNearBottom);\n }\n\n if (!aiMsg.isError &&
aiMsg.plainText && state.autoTts && state.micState === 'idle') {\n
togglePlayback(aiId, false);\n }\n }\n }\n }\n\n
sendBtn.addEventListener('click', handleSendOrStop);\n\n /
=========================================================================\n 5.
LEFT DRAWER: API KEYS PERSISTENCE, SILENT SWITCH, SWIPE-SELECT, PIN\n
========================================================================= /\n
let keyReloadTimer = null;\n let lastFetchedOrKey = '';\n\n function
syncDrawerSettingsUI() {\n document.querySelectorAll('#providerSwitch
.seg-btn').forEach((b) => {\n b.classList.toggle('active', b.dataset.provider
=== state.provider);\n });\n if (orKeyInput && orKeyInput.value !==
state.apiKeys.openrouter) {\n orKeyInput.value = state.apiKeys.openrouter ||
'';\n }\n if (customUrlInput && customUrlInput.value !==
state.apiKeys.customUrl) {\n customUrlInput.value = state.apiKeys.customUrl ||
'';\n }\n if (elevenKeyInput && elevenKeyInput.value !==
state.apiKeys.elevenlabs) {\n elevenKeyInput.value = state.apiKeys.elevenlabs ||
'';\n }\n }\n\n function handleOrKeyChange(immediateFetch = false) {\n const val
= (orKeyInput.value || '').trim();\n state.apiKeys.openrouter = val;\n
persistSettings(immediateFetch);\n\n clearTimeout(keyReloadTimer);\n if (val ===
lastFetchedOrKey) return;\n\n const triggerFetch = () => {\n lastFetchedOrKey =
state.apiKeys.openrouter;\n fetchGeminiModelsFromOpenRouter(false);\n
fetchOpenRouterBalance(false);\n fetchOpenRouterTtsModels();\n };\n\n if
(immediateFetch) {\n triggerFetch();\n } else {\n keyReloadTimer =
setTimeout(triggerFetch, 700);\n }\n }\n\n if (orKeyInput) {\n
orKeyInput.addEventListener('input', () => handleOrKeyChange(false));\n
orKeyInput.addEventListener('change', () => handleOrKeyChange(true));\n
orKeyInput.addEventListener('blur', () => handleOrKeyChange(true));\n }\n\n if
(customUrlInput) {\n customUrlInput.addEventListener('input', () => {\n
state.apiKeys.customUrl = (customUrlInput.value || '').trim();\n
persistSettings(false);\n });\n customUrlInput.addEventListener('change', () =>
{\n state.apiKeys.customUrl = (customUrlInput.value || '').trim();\n
persistSettings(true);\n });\n }\n\n if (elevenKeyInput) {\n
elevenKeyInput.addEventListener('input', () => {\n state.apiKeys.elevenlabs =
(elevenKeyInput.value || '').trim();\n persistSettings(false);\n });\n
elevenKeyInput.addEventListener('change', () => {\n state.apiKeys.elevenlabs =
(elevenKeyInput.value || '').trim();\n persistSettings(true);\n
fetchElevenLabsByokVoices();\n });\n elevenKeyInput.addEventListener('blur', ()
=> {\n state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();\n
persistSettings(true);\n fetchElevenLabsByokVoices();\n });\n }\n\n function
createNewChatObject() {\n return {\n id: 'chat-' + Date.now() + '-' +
Math.floor(Math.random() * 1000),\n title: 'Новый чат',\n date: 'Только что',\n
pinned: false,\n order: state.nextOrder--,\n messages: []\n };\n }\n\n
document.getElementById('btn-new-chat').addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n closePopover();\n closeContextMenu();\n
setBottomPanel(null);\n state.editingMsgId = null;\n state.editingMsgDraft =
'';\n stopActivePlayback();\n abortGeneration(false, true);\n const
existingEmpty = state.chats.find((c) => c.messages.length === 0);\n if
(existingEmpty) {\n state.activeChatId = existingEmpty.id;\n } else {\n const
fresh = createNewChatObject();\n state.chats.unshift(fresh);\n
sortChatsPinnedFirst();\n state.activeChatId = fresh.id;\n persistChat(fresh);\n
}\n persistSettings();\n renderFeed();\n showToast('Открыт новый чат');\n
});\n\n function openDrawer() {\n if (state.micState !== 'idle') return;\n
closePopover();\n closeContextMenu();\n setBottomPanel(null);\n if
(document.activeElement && document.activeElement.blur) {\n
document.activeElement.blur();\n }\n clearWindowSelection();\n
document.body.classList.add('drawer-open');\n drawer.classList.add('open');\n
drawerBackdrop.classList.add('open');\n drawer.setAttribute('aria-hidden',
'false');\n syncDrawerSettingsUI();\n syncBalanceButtonUI();\n
renderDevToolsUI();\n if (state.balanceAccordionOpen) {\n
renderStatsPanelContent();\n fetchOpenRouterBalance(false);\n
startStatsTickTimer();\n }\n renderChatList();\n }\n\n function closeDrawer()
{\n stopStatsTickTimer();\n endDragSelect();\n closeContextMenu();\n
state.renamingChatId = null;\n document.body.classList.remove('drawer-open');\n
drawer.classList.remove('open');\n drawerBackdrop.classList.remove('open');\n
drawer.setAttribute('aria-hidden', 'true');\n }\n\n
document.getElementById('btn-menu').addEventListener('click', openDrawer);\n
document.getElementById('closeDrawerBtn').addEventListener('click',
closeDrawer);\n drawerBackdrop.addEventListener('click', closeDrawer);\n\n
document.querySelectorAll('#providerSwitch .seg-btn').forEach((btn) => {\n
btn.addEventListener('click', () => {\n if (state.micState !== 'idle') return;\n
document.querySelectorAll('#providerSwitch .seg-btn').forEach((b) =>
b.classList.remove('active'));\n btn.classList.add('active');\n state.provider =
btn.dataset.provider;\n persistSettings(true);\n });\n });\n\n const
apiAccordionBtn = document.getElementById('apiAccordionBtn');\n const
apiAccordionCollapse = document.getElementById('apiAccordionCollapse');\n
apiAccordionBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n const isOpen = apiAccordionBtn.classList.toggle('open');\n
apiAccordionCollapse.classList.toggle('open', isOpen);\n
apiAccordionBtn.setAttribute('aria-expanded', String(isOpen));\n });\n\n if
(balanceAccordionBtn && balanceAccordionCollapse) {\n
balanceAccordionBtn.addEventListener('click', () => {\n if (state.micState !==
'idle') return;\n const isOpen = balanceAccordionBtn.classList.toggle('open');\n
balanceAccordionCollapse.classList.toggle('open', isOpen);\n
balanceAccordionBtn.setAttribute('aria-expanded', String(isOpen));\n
state.balanceAccordionOpen = isOpen;\n if (isOpen) {\n
renderStatsPanelContent();\n fetchOpenRouterBalance(false);\n
startStatsTickTimer();\n } else {\n stopStatsTickTimer();\n }\n });\n }\n\n
document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {\n
btn.addEventListener('click', () => {\n if (state.micState !== 'idle') return;\n
const inp = document.getElementById(btn.dataset.togglePw);\n if (inp) inp.type =
inp.type === 'password' ? 'text' : 'password';\n });\n });\n\n function
syncBulkToolbarUI() {\n const count = state.selectedChatIds.size;\n
selCountBadge.textContent = String(count);\n
selCountBadge.classList.toggle('visible', count > 0);\n
bulkDeleteBtn.classList.toggle('has-selection', count > 0);\n }\n\n function
applyChatSelection(chatId, shouldSelect) {\n if (!chatId) return;\n const
already = state.selectedChatIds.has(chatId);\n if (already === shouldSelect)
return;\n\n if (shouldSelect) state.selectedChatIds.add(chatId);\n else
state.selectedChatIds.delete(chatId);\n\n const rowEl =
chatListEl.querySelector(.chat-item[data-chat-id=\"${chatId}\"]);\n if (rowEl)
{\n rowEl.classList.toggle('selected', shouldSelect);\n const checkCol =
rowEl.querySelector('.chat-check-col');\n if (checkCol)
checkCol.setAttribute('aria-checked', String(shouldSelect));\n }\n
syncBulkToolbarUI();\n }\n\n bulkDeleteBtn.addEventListener('click', () => {\n
if (state.micState !== 'idle' || state.selectedChatIds.size === 0) return;\n\n
closeContextMenu();\n const idsToDelete = Array.from(state.selectedChatIds);\n
const removedCount = idsToDelete.length;\n const activeWasDeleted =
state.selectedChatIds.has(state.activeChatId);\n\n state.chats =
state.chats.filter((c) => !state.selectedChatIds.has(c.id));\n
state.selectedChatIds.clear();\n idbDeleteMany('chats', idsToDelete);\n\n if
(activeWasDeleted) {\n stopActivePlayback();\n abortGeneration(false, true);\n
if (state.chats.length === 0) {\n const fresh = createNewChatObject();\n
state.chats.push(fresh);\n state.activeChatId = fresh.id;\n
persistChat(fresh);\n } else {\n state.activeChatId = state.chats[0].id;\n }\n
persistSettings();\n renderFeed();\n }\n\n renderChatList();\n
showToast(Удалено: ${pluralChats(removedCount)});\n });\n\n
document.getElementById('selectAllBtn').addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n state.chats.forEach((c) =>
applyChatSelection(c.id, true));\n });\n\n
document.getElementById('deselectAllBtn').addEventListener('click', () => {\n if
(state.micState !== 'idle') return;\n
Array.from(state.selectedChatIds).forEach((id) => applyChatSelection(id,
false));\n });\n\n function closeContextMenu() {\n state.contextMenuChatId =
null;\n ctxMenu.classList.remove('open', 'drop-up');\n
ctxBackdrop.classList.remove('visible');\n
chatListEl.querySelectorAll('.chat-item.context-highlight').forEach((el) => {\n
el.classList.remove('context-highlight');\n });\n }\n\n function
renderContextMenuContent(chat) {\n const isPinned = Boolean(chat.pinned);\n
ctxMenu.innerHTML = \n <button class=\"ctx-item\" id=\"ctxRenameBtn\"
role=\"menuitem\">\n <span class=\"ctx-item-left\">\n ${ICONS.editPencil}\n
<span>Переименовать</span>\n </span>\n </button>\n <button class=\"ctx-item
${isPinned ? 'is-pinned' : ''}\" id=\"ctxPinBtn\" role=\"menuitemcheckbox\"
aria-checked=\"${isPinned}\">\n <span class=\"ctx-item-left\">\n
${ICONS.pushpin}\n <span>Pin</span>\n </span>\n <span
class=\"ctx-pin-box\">${ICONS.check}</span>\n </button>\n ;\n\n
document.getElementById('ctxRenameBtn').addEventListener('click', () => {\n
const targetId = chat.id;\n closeContextMenu();\n startInlineRename(targetId);\n
});\n\n document.getElementById('ctxPinBtn').addEventListener('click', () => {\n
chat.pinned = !chat.pinned;\n sortChatsPinnedFirst();\n persistChat(chat);\n
renderContextMenuContent(chat);\n renderChatList();\n const rowEl =
chatListEl.querySelector(.chat-item[data-chat-id=\"${chat.id}\"]);\n if (rowEl)
rowEl.classList.add('context-highlight');\n });\n }\n\n function
openContextMenu(chatId, rowEl) {\n const chat = state.chats.find((c) => c.id ===
chatId);\n if (!chat || !rowEl) return;\n\n clearWindowSelection();\n
closeContextMenu();\n state.contextMenuChatId = chatId;\n
rowEl.classList.add('context-highlight');\n renderContextMenuContent(chat);\n\n
const shellRect = appShell.getBoundingClientRect();\n const rowRect =
rowEl.getBoundingClientRect();\n const menuW = 198;\n const menuH = 104;\n\n
ctxMenu.style.top = 'auto';\n ctxMenu.style.bottom = 'auto';\n
ctxMenu.style.left = 'auto';\n ctxMenu.style.right = 'auto';\n\n const
spaceBelow = shellRect.bottom - rowRect.bottom - 14;\n const spaceAbove =
rowRect.top - shellRect.top - 14;\n if (spaceBelow < menuH && spaceAbove >
spaceBelow) {\n ctxMenu.classList.add('drop-up');\n ctxMenu.style.bottom =
${shellRect.bottom - rowRect.top + 6}px;\n } else {\n
ctxMenu.classList.remove('drop-up');\n ctxMenu.style.top = ${rowRect.bottom -
shellRect.top + 6}px;\n }\n\n const desiredLeft = Math.min(rowRect.left -
shellRect.left + 16, shellRect.width - menuW - 12);\n ctxMenu.style.left =
${Math.max(12, desiredLeft)}px;\n\n ctxBackdrop.classList.add('visible');\n
ctxMenu.classList.add('open');\n\n if (navigator.vibrate) {\n try {
navigator.vibrate(12); } catch (_) {}\n }\n }\n\n
ctxBackdrop.addEventListener('click', closeContextMenu);\n\n function
startInlineRename(chatId) {\n state.renamingChatId = chatId;\n
renderChatList();\n requestAnimationFrame(() => {\n const inp =
chatListEl.querySelector('.chat-rename-input');\n if (inp) {\n inp.focus();\n
inp.select();\n }\n });\n }\n\n const dragSelect = {\n active: false,\n mode:
true,\n lastChatId: null,\n usedTouch: false\n };\n\n function
startDragSelect(chatId) {\n clearWindowSelection();\n dragSelect.active =
true;\n dragSelect.mode = !state.selectedChatIds.has(chatId);\n
dragSelect.lastChatId = chatId;\n applyChatSelection(chatId, dragSelect.mode);\n
}\n\n function moveDragSelect(clientX, clientY) {\n if (!dragSelect.active)
return;\n const el = document.elementFromPoint(clientX, clientY);\n if (!el)
return;\n const col = el.closest('.chat-check-col');\n if (!col) return;\n const
chatId = col.dataset.chatId;\n if (chatId && chatId !== dragSelect.lastChatId)
{\n dragSelect.lastChatId = chatId;\n applyChatSelection(chatId,
dragSelect.mode);\n }\n }\n\n function endDragSelect() {\n dragSelect.active =
false;\n dragSelect.lastChatId = null;\n }\n\n
window.addEventListener('pointermove', (e) => {\n if (!dragSelect.active ||
dragSelect.usedTouch) return;\n moveDragSelect(e.clientX, e.clientY);\n });\n\n
window.addEventListener('pointerup', () => {\n if (dragSelect.active &&
!dragSelect.usedTouch) endDragSelect();\n });\n\n
window.addEventListener('pointercancel', () => {\n if (dragSelect.active)
endDragSelect();\n });\n\n chatListEl.addEventListener('touchmove', (e) => {\n
if (!dragSelect.active) return;\n e.preventDefault();\n const t =
e.touches[0];\n if (t) moveDragSelect(t.clientX, t.clientY);\n }, { passive:
false });\n\n window.addEventListener('touchend', () => {\n if
(dragSelect.active) {\n endDragSelect();\n setTimeout(() => {
dragSelect.usedTouch = false; }, 350);\n }\n }, { passive: true });\n\n
window.addEventListener('touchcancel', () => {\n if (dragSelect.active) {\n
endDragSelect();\n dragSelect.usedTouch = false;\n }\n }, { passive: true
});\n\n let drawerSwipeStartX = 0;\n let drawerSwipeStartY = 0;\n let
drawerSwipeBlocked = false;\n\n drawer.addEventListener('touchstart', (e) => {\n
drawerSwipeBlocked = Boolean(e.target.closest('.chat-check-col')) ||
Boolean(state.contextMenuChatId) || Boolean(state.renamingChatId);\n
drawerSwipeStartX = e.touches[0].clientX;\n drawerSwipeStartY =
e.touches[0].clientY;\n }, { passive: true });\n\n
drawer.addEventListener('touchend', (e) => {\n if (drawerSwipeBlocked ||
dragSelect.active) return;\n const dx = drawerSwipeStartX -
e.changedTouches[0].clientX;\n const dy = Math.abs(drawerSwipeStartY -
e.changedTouches[0].clientY);\n if (dx > 64 && dx > dy * 1.5) closeDrawer();\n
}, { passive: true });\n\n function renderChatList() {\n chatListEl.innerHTML =
'';\n\n if (state.chats.length === 0) {\n chatListEl.innerHTML = '<div
class="chat-list-empty">История чатов пуста';\n syncBulkToolbarUI();\n return;\n
}\n\n state.chats.forEach((chat) => {\n const isActive = chat.id ===
state.activeChatId;\n const isSelected = state.selectedChatIds.has(chat.id);\n
const isRenaming = state.renamingChatId === chat.id;\n\n const row =
document.createElement('div');\n row.className = chat-item${isActive ? ' active'
: ''}${isSelected ? ' selected' : ''};\n row.dataset.chatId = chat.id;\n\n const
mainArea = document.createElement('div');\n mainArea.className =
'chat-item-main';\n\n if (isRenaming) {\n const oldTitle = chat.title;\n let
settled = false;\n\n const renameInput = document.createElement('input');\n
renameInput.type = 'text';\n renameInput.className = 'chat-rename-input';\n
renameInput.value = oldTitle;\n renameInput.setAttribute('aria-label', 'Новое
название чата');\n\n const commitRename = (save) => {\n if (settled) return;\n
settled = true;\n if (save) {\n const trimmed = renameInput.value.trim();\n
chat.title = trimmed.length > 0 ? trimmed : oldTitle;\n persistChat(chat);\n }
else {\n chat.title = oldTitle;\n }\n state.renamingChatId = null;\n
renderChatList();\n };\n\n renameInput.addEventListener('keydown', (e) => {\n
e.stopPropagation();\n if (e.key === 'Enter') {\n e.preventDefault();\n
commitRename(true);\n } else if (e.key === 'Escape') {\n e.preventDefault();\n
commitRename(false);\n }\n });\n\n renameInput.addEventListener('blur', () =>
commitRename(true));\n renameInput.addEventListener('click', (e) =>
e.stopPropagation());\n\n mainArea.appendChild(renameInput);\n\n const metaEl =
document.createElement('div');\n metaEl.className = 'chat-item-meta';\n
metaEl.textContent = ${chat.date} · ${chat.messages.length} сообщ.;\n
mainArea.appendChild(metaEl);\n } else {\n mainArea.innerHTML = \n <div
class=\"chat-title\">${escapeHtml(chat.title)}</div>\n <div
class=\"chat-item-meta\">${escapeHtml(chat.date)} · ${chat.messages.length}
сообщ.</div>\n ;\n\n let lpTimer = null;\n let lpStartX = 0;\n let lpStartY
= 0;\n let lpTriggered = false;\n\n const cancelLongPress = () => {\n if
(lpTimer) {\n clearTimeout(lpTimer);\n lpTimer = null;\n }\n };\n\n const
armLongPress = (x, y) => {\n clearWindowSelection();\n cancelLongPress();\n
lpTriggered = false;\n lpStartX = x;\n lpStartY = y;\n lpTimer = setTimeout(()
=> {\n lpTimer = null;\n lpTriggered = true;\n clearWindowSelection();\n
openContextMenu(chat.id, row);\n }, 450);\n };\n\n
mainArea.addEventListener('touchstart', (e) => {\n clearWindowSelection();\n
const t = e.touches[0];\n if (t) armLongPress(t.clientX, t.clientY);\n }, {
passive: true });\n\n mainArea.addEventListener('touchmove', (e) => {\n if
(!lpTimer) return;\n const t = e.touches[0];\n if (!t) return;\n if
(Math.hypot(t.clientX - lpStartX, t.clientY - lpStartY) > 10) {\n
cancelLongPress();\n }\n }, { passive: true });\n\n
mainArea.addEventListener('touchend', () => {\n cancelLongPress();\n if
(lpTriggered) clearWindowSelection();\n }, { passive: true });\n\n
mainArea.addEventListener('touchcancel', cancelLongPress, { passive: true
});\n\n mainArea.addEventListener('pointerdown', (e) => {\n
clearWindowSelection();\n if (e.pointerType === 'touch' || e.button !== 0)
return;\n armLongPress(e.clientX, e.clientY);\n });\n\n
mainArea.addEventListener('pointermove', (e) => {\n if (!lpTimer ||
e.pointerType === 'touch') return;\n if (Math.hypot(e.clientX - lpStartX,
e.clientY - lpStartY) > 10) {\n cancelLongPress();\n }\n });\n\n
mainArea.addEventListener('pointerup', cancelLongPress);\n
mainArea.addEventListener('pointerleave', cancelLongPress);\n\n
mainArea.addEventListener('contextmenu', (e) => {\n e.preventDefault();\n
e.stopPropagation();\n cancelLongPress();\n clearWindowSelection();\n
openContextMenu(chat.id, row);\n });\n\n mainArea.addEventListener('click', ()
=> {\n if (lpTriggered) {\n lpTriggered = false;\n return;\n }\n if
(state.contextMenuChatId || state.micState !== 'idle') return;\n
state.editingMsgId = null;\n state.editingMsgDraft = '';\n
stopActivePlayback();\n abortGeneration(false, true);\n state.activeChatId =
chat.id;\n persistSettings();\n renderFeed();\n closeDrawer();\n });\n }\n\n
row.appendChild(mainArea);\n\n if (chat.pinned) {\n const pinEl =
document.createElement('div');\n pinEl.className = 'chat-pin-indicator';\n
pinEl.setAttribute('aria-label', 'Закреплённый чат');\n pinEl.innerHTML =
ICONS.pushpin;\n row.appendChild(pinEl);\n }\n\n const checkCol =
document.createElement('div');\n checkCol.className = 'chat-check-col';\n
checkCol.dataset.chatId = chat.id;\n checkCol.setAttribute('role',
'checkbox');\n checkCol.setAttribute('aria-checked', String(isSelected));\n
checkCol.setAttribute('aria-label', Выбрать чат ${chat.title});\n
checkCol.innerHTML = \n <div class=\"ios-checkbox\">\n <svg
viewBox=\"0 0 24 24\"><polyline points=\"5 13 10 18 19 7\"></polyline></svg>\n
</div>\n ;\n\n checkCol.addEventListener('touchstart', (e) => {\n
e.preventDefault();\n e.stopPropagation();\n dragSelect.usedTouch = true;\n
startDragSelect(chat.id);\n }, { passive: false });\n\n
checkCol.addEventListener('pointerdown', (e) => {\n if (e.pointerType ===
'touch' || dragSelect.usedTouch) return;\n e.preventDefault();\n
e.stopPropagation();\n startDragSelect(chat.id);\n });\n\n
row.appendChild(checkCol);\n chatListEl.appendChild(row);\n });\n\n
syncBulkToolbarUI();\n }\n\n /
=========================================================================\n
DEVELOPER TOOLS V2: TWO-SLOT LOCAL PATCHING + DOM MAP + GITHUB DEPLOY\n
========================================================================= /\n
let devToolsDom = null;\n let devFileInput = null;\n let devUploadTargetSlot =
'js';\n let devConfirmModalEl = null;\n let devConfirmPendingCb = null;\n\n
function formatHHMMSS(date) {\n const d = date instanceof Date ? date : new
Date();\n const hh = String(d.getHours()).padStart(2, '0');\n const mm =
String(d.getMinutes()).padStart(2, '0');\n const ss =
String(d.getSeconds()).padStart(2, '0');\n return ${hh}:${mm}:${ss};\n }\n\n
function formatDevFileSizeKB(content) {\n const bytes =
getUtf8ByteLength(String(content || ''));\n const kb = bytes / 1024;\n return
${kb < 10 ? kb.toFixed(2) : kb.toFixed(1)} KB;\n }\n\n function
inferDevSlotFromName(fileName) {\n return
/\.html?/i.test(String(fileName || '').trim()) ? 'html' : 'js';\n  }\n\n  function getActiveDevContextState() {\n    const dt = state.devTools;\n    if (!dt || !dt.patchMode) {\n      return { enabled: false, htmlFile: null, jsFile: null, includeDomMap: false, htmlSourceForMap: null };\n    }\n    const htmlSlot = dt.files && dt.files.html;\n    const jsSlot = dt.files && dt.files.js;\n    const htmlLoaded = Boolean(htmlSlot && htmlSlot.file && typeof htmlSlot.file.content === 'string');\n    const jsLoaded = Boolean(jsSlot && jsSlot.file && typeof jsSlot.file.content === 'string');\n    const htmlFile = htmlLoaded && htmlSlot.inAi ? htmlSlot.file : null;\n    const jsFile = jsLoaded && jsSlot.inAi ? jsSlot.file : null;\n    const includeDomMap = Boolean(!htmlFile && htmlLoaded && jsFile);\n\n    return {\n      enabled: Boolean(htmlFile || jsFile),\n      htmlFile,\n      jsFile,\n      includeDomMap,\n      htmlSourceForMap: includeDomMap ? htmlSlot.file : null\n    };\n  }\n\n  async function persistDevFiles() {\n    const files = state.devTools.files;\n    const pack = (slotObj) => ({\n      inAi: Boolean(slotObj && slotObj.inAi),\n      file: slotObj && slotObj.file && typeof slotObj.file.content === 'string'\n        ? {\n            name: String(slotObj.file.name || slotObj.targetPath),\n            content: String(slotObj.file.content),\n            updatedAt: Number(slotObj.file.updatedAt) || Date.now()\n          }\n        : null\n    });\n    await idbPut('kv', {\n      key: 'devFiles',\n      value: {\n        html: pack(files.html),\n        js: pack(files.js)\n      }\n    });\n  }\n\n  async function persistDevBackups() {\n    const list = Array.isArray(state.devTools.backups) ? state.devTools.backups : [];\n    await idbPut('kv', {\n      key: 'devBackups',\n      value: list.map((b) => ({\n        id: String(b.id),\n        slot: b.slot === 'html' ? 'html' : 'js',\n        name: String(b.name || (b.slot === 'html' ? 'index.html' : 'app.js')),\n        content: String(b.content || ''),\n        time: String(b.time || '00:00:00')\n      }))\n    });\n  }\n\n  let persistGithubTimer = null;\n  function persistDevGithub(immediate = false) {\n    const saveNow = () => {\n      const gh = state.devTools.github || {};\n      idbPut('kv', {\n        key: 'devGithub',\n        value: {\n          token: String(gh.token || '').trim(),\n          repo: String(gh.repo || '').trim(),\n          branch: String(gh.branch || 'main').trim() || 'main'\n        }\n      });\n    };\n    if (immediate) {\n      clearTimeout(persistGithubTimer);\n      persistGithubTimer = null;\n      saveNow();\n      return;\n    }\n    clearTimeout(persistGithubTimer);\n    persistGithubTimer = setTimeout(() => {\n      persistGithubTimer = null;\n      saveNow();\n    }, 220);\n  }\n\n  /* ---- Lightweight Auto DOM Map when index.html is loaded but excluded from AI ---- */\n  function buildHtmlDomMap(htmlContent) {\n    const raw = String(htmlContent || '');\n    if (!raw.trim()) return '';\n\n    const outLines = [];\n    const allIds = [];\n    const cssVars = [];\n\n    try {\n      const varRe = /--([a-zA-Z0-9_-]+)\\s*:/g;\n      const seenVars = new Set();\n      let vm;\n      while ((vm = varRe.exec(raw)) !== null && cssVars.length < 40) {\n        const name = '--' + vm[1];\n        if (!seenVars.has(name)) {\n          seenVars.add(name);\n          cssVars.push(name);\n        }\n      }\n    } catch (_) {}\n\n    try {\n      const parser = new DOMParser();\n      const doc = parser.parseFromString(raw, 'text/html');\n      const seenIds = new Set();\n\n      const walk = (el, depth) => {\n        if (!el || el.nodeType !== 1 || depth > 6 || outLines.length >= 110) return;\n        const tag = el.tagName.toLowerCase();\n        if (tag === 'svg' || tag === 'script' || tag === 'style' || tag === 'path' || tag === 'line' || tag === 'polyline' || tag === 'circle' || tag === 'rect' || tag === 'polygon') {\n          return;\n        }\n        const id = el.getAttribute('id') || '';\n        if (id && !seenIds.has(id)) {\n          seenIds.add(id);\n          allIds.push(id);\n        }\n        const clsList = (el.getAttribute('class') || '').trim().split(/\\s+/).filter(Boolean).slice(0, 3);\n        const dataAttrs = [];\n        for (let a = 0; a < el.attributes.length; a++) {\n          const attr = el.attributes[a];\n          if (attr.name.startsWith('data-') && dataAttrs.length < 2) {\n            dataAttrs.push(`{attr.name}="{attr.value.slice(0, 24)}\"`);\n          }\n        }\n        const isInteresting = Boolean(\n          id ||\n          dataAttrs.length > 0 ||\n          tag === 'header' || tag === 'main' || tag === 'section' || tag === 'aside' ||\n          tag === 'button' || tag === 'input' || tag === 'textarea' || tag === 'select' ||\n          clsList.length > 0\n        );\n        if (isInteresting) {\n          const indent = '  '.repeat(depth);\n          const idPart = id ? `#{id}:
'';\n const clsPart = clsList.length ? '.' + clsList.join('.') : '';\n const
dataPart = dataAttrs.length ?
[{dataAttrs.join(' ')}]` : '';\n          outLines.push(`{indent}<{tag}{idPart}{clsPart}{dataPart}>);\n
}\n const children = el.children;\n for (let i = 0; i < children.length; i++)
{\n walk(children[i], isInteresting ? depth + 1 : depth);\n }\n };\n\n if (doc
&& doc.body) {\n for (let i = 0; i < doc.body.children.length; i++) {\n
walk(doc.body.children[i], 0);\n }\n }\n } catch (_) {\n // Fallback regex scan
for IDs if DOMParser is unavailable\n const idRe =
/\\bid\\s*=\\s*[\"']([^\"']+)[\"']/gi;\n const seen = new Set();\n let m;\n
while ((m = idRe.exec(raw)) !== null && allIds.length < 120) {\n if
(!seen.has(m[1])) {\n seen.add(m[1]);\n allIds.push(m[1]);\n }\n }\n }\n\n const
parts = [];\n if (allIds.length > 0) {\n parts.push(IDs (${allIds.length}):
${allIds.join(', ')});\n }\n if (cssVars.length > 0) {\n parts.push(CSS vars:
{cssVars.join(', ')}`);\n    }\n    if (outLines.length > 0) {\n      parts.push(`DOM tree:\\n{outLines.join('\n')});\n
}\n const body = parts.join('\\n\\n').slice(0, 3200);\n if (!body) return
'';\n\n return [\n '<html_dom_map source=\"index.html\" editable=\"false\">',\n
'NOTE: index.html is loaded locally but currently excluded from AI context (In
AI = OFF).',\n 'Do NOT emit <<<FILE: index.html patches. If edits to
index.html/CSS are needed, tell the user to enable \"In AI\" on the index.html
slot.',\n body,\n '</html_dom_map>'\n ].join('\\n');\n }\n\n function
buildDevPatchInstructionsText(ctx) {\n const editableList = [];\n if
(ctx.htmlFile) editableList.push(index.html (uploaded as
"{ctx.htmlFile.name}\")`);\n    if (ctx.jsFile) editableList.push(`app.js (uploaded as \"{ctx.jsFile.name}"));\n\n
const fileTags = [];\n if (ctx.htmlFile) fileTags.push('index.html');\n if
(ctx.jsFile) fileTags.push('app.js');\n const exampleTarget =
fileTags[fileTags.length - 1] || 'app.js';\n\n return [\n '<dev_patch_mode>',\n
Editable local file(s) attached below: ${editableList.join(', ')}.,\n 'STRICT
RULES:',\n '1. Modify ONLY the exact parts of the code relevant to the user
request. NEVER output entire files and NEVER use placeholders like \"// rest of
code\", \"// ...\", or \"/* unchanged */\".',\n '2. First write a brief textual
explanation/comment for the user describing what you changed.',\n '3. Format ALL
code modifications strictly as sequential blocks using this exact delimiter
syntax (each delimiter on its own line, NOT wrapped inside markdown ```
fences):',\n <<<FILE: ${exampleTarget},\n '<<<SEARCH',\n '[exact existing code
snippet + 2-3 lines of surrounding context above and below]',\n '===',\n '[new
replacement code]',\n '>>>REPLACE',\n 4. Always put <<<FILE:
{fileTags.join(' or <<<FILE: ')} directly above each <<<SEARCH block to specify which file it patches.`,\n      '5. If multiple changes are required (in one or both files), output multiple blocks one after another in exact application order. All blocks execute as a single atomic transaction.',\n      '6. Every SEARCH block must match a unique location in its target file (include enough surrounding lines so it appears exactly once).',\n      '7. If the user is only asking a question and no code changes are needed, reply normally without any <<<FILE / <<<SEARCH blocks.',\n      '</dev_patch_mode>'\n    ].join('\\n');\n  }\n\n  function buildDevPatchSystemContent(ctx, enablePromptCaching = false) {\n    const instrText = buildDevPatchInstructionsText(ctx);\n    const htmlBlock = ctx.htmlFile\n      ? `<active_file slot=\"html\" target=\"index.html\" name=\"{String(ctx.htmlFile.name
|| 'index.html').replace(/["\r\n]/g,
'')}">\n{ctx.htmlFile.content}\\n</active_file>`\n      : '';\n    const domMapBlock = ctx.includeDomMap && ctx.htmlSourceForMap\n      ? buildHtmlDomMap(ctx.htmlSourceForMap.content)\n      : '';\n    const jsBlock = ctx.jsFile\n      ? `<active_file slot=\"js\" target=\"app.js\" name=\"{String(ctx.jsFile.name
|| 'app.js').replace(/["\r\n]/g,
'')}">\n{ctx.jsFile.content}\\n</active_file>`\n      : '';\n\n    // Double Prompt Caching order:\n    // Part 1: instructions + index.html (changes rarely -> stays 100% cache hit while iterating on app.js)\n    // Part 2: app.js with its own cache breakpoint\n    if (!enablePromptCaching) {\n      return [instrText, htmlBlock, domMapBlock, jsBlock].filter(Boolean).join('\\n\\n');\n    }\n\n    const parts = [];\n    if (htmlBlock && jsBlock) {\n      parts.push({\n        type: 'text',\n        text: `{instrText}\n\n{htmlBlock}`,\n        cache_control: { type: 'ephemeral' }\n      });\n      parts.push({\n        type: 'text',\n        text: jsBlock,\n        cache_control: { type: 'ephemeral' }\n      });\n    } else if (htmlBlock) {\n      parts.push({\n        type: 'text',\n        text: `{instrText}\n\n{htmlBlock}`,\n        cache_control: { type: 'ephemeral' }\n      });\n    } else if (jsBlock) {\n      const prefix = domMapBlock ? `{instrText}\n\n{domMapBlock}` : instrText;\n      parts.push({\n        type: 'text',\n        text: `{prefix}\n\n{jsBlock}`,\n        cache_control: { type: 'ephemeral' }\n      });\n    } else {\n      return instrText;\n    }\n\n    return parts;\n  }\n\n  function downloadTextFile(filename, content) {\n    const name = String(filename || 'file.txt').trim() || 'file.txt';\n    const isHtml = /\\.html?/i.test(name);\n
const mime = isHtml ? 'text/html;charset=utf-8' :
'application/javascript;charset=utf-8';\n const blob = new Blob([String(content
|| '')], { type: mime });\n const url = URL.createObjectURL(blob);\n const a =
document.createElement('a');\n a.href = url;\n a.download = name;\n a.rel =
'noopener';\n a.style.display = 'none';\n document.body.appendChild(a);\n try
{\n a.click();\n } catch (_) {\n window.open(url, 'blank');\n }\n setTimeout(()
=> {\n if (a.parentNode) a.parentNode.removeChild(a);\n try {
URL.revokeObjectURL(url); } catch () {}\n }, 4000);\n }\n\n function
downloadDevSlotFile(slotKey) {\n const slotObj = state.devTools &&
state.devTools.files && state.devTools.files[slotKey];\n const af = slotObj &&
slotObj.file;\n if (!af || typeof af.content !== 'string') {\n showToast('No
file loaded');\n return;\n }\n downloadTextFile(af.name || slotObj.targetPath,
af.content);\n showToast(Downloaded: ${af.name || slotObj.targetPath});\n }\n\n
/ ---- Patch Parser & Display Splitter (Supports <<<FILE: index.html / app.js)
---- /\n function parseFileHeaderLine(trimmedLine) {\n const m =
String(trimmedLine ||
'').match(/^<<<FILE\s:?\s*(.+?)\s*/i);\n    if (!m) return null;\n    return m[1].replace(/^[\"'`]+|[\"'`]+/g,
'').trim();\n }\n\n function parseDevPatchBlocks(rawText) {\n const src =
String(rawText || '').replace(/\r\n/g, '\n');\n const lines = src.split('\n');\n
const blocks = [];\n const rawChunks = [];\n\n let mode = 'OUTSIDE'; //
'OUTSIDE' | 'SEARCH' | 'REPLACE'\n let curSearch = [];\n let curReplace = [];\n
let curRaw = [];\n let pendingFileHint = '';\n let pendingFileLine = '';\n let
activeFileHint = '';\n let hasAnyMarker = false;\n\n for (let i = 0; i <
lines.length; i++) {\n const line = lines[i];\n const trimmed = line.trim();\n\n
if (mode === 'OUTSIDE') {\n const fh = parseFileHeaderLine(trimmed);\n if (fh
!== null) {\n pendingFileHint = fh;\n pendingFileLine = line;\n continue;\n }\n
if (trimmed === '<<<SEARCH') {\n hasAnyMarker = true;\n mode = 'SEARCH';\n
curSearch = [];\n curReplace = [];\n activeFileHint = pendingFileHint;\n curRaw
= pendingFileLine ? [pendingFileLine, line] : [line];\n pendingFileHint = '';\n
pendingFileLine = '';\n } else if (trimmed !== '' &&
!/^[a-zA-Z0-9_-]*$/.test(trimmed)) {\n // Clear stray file hint if non-empty
prose appeared before <<<SEARCH\n pendingFileHint = '';\n pendingFileLine =
'';\n }\n } else if (mode === 'SEARCH') {\n if (trimmed === '===') {\n mode =
'REPLACE';\n curRaw.push(line);\n } else if (trimmed === '<<<SEARCH' || trimmed
=== '>>>REPLACE' || parseFileHeaderLine(trimmed) !== null) {\n return {\n
hasBlocks: true,\n blocks,\n rawPatches:
rawChunks.concat([curRaw.join('\\n')]).join('\\n\\n'),\n parseError: `Patch
failed on block #${blocks.length + 1}: missing === separator`\n };\n } else {\n
curSearch.push(line);\n curRaw.push(line);\n }\n } else if (mode === 'REPLACE')
{\n if (trimmed === '>>>REPLACE') {\n curRaw.push(line);\n const rawBlock =
curRaw.join('\\n');\n blocks.push({\n fileHint: activeFileHint,\n search:
curSearch.join('\\n'),\n replace: curReplace.join('\\n'),\n raw: rawBlock\n
});\n rawChunks.push(rawBlock);\n mode = 'OUTSIDE';\n curSearch = [];\n
curReplace = [];\n curRaw = [];\n activeFileHint = '';\n } else if (trimmed ===
'<<<SEARCH' || parseFileHeaderLine(trimmed) !== null) {\n return {\n hasBlocks:
true,\n blocks,\n rawPatches:
rawChunks.concat([curRaw.join('\\n')]).join('\\n\\n'),\n parseError: `Patch
failed on block #${blocks.length + 1}: missing >>>REPLACE closing marker`\n };\n
} else {\n curReplace.push(line);\n curRaw.push(line);\n }\n }\n }\n\n if (mode
!== 'OUTSIDE') {\n return {\n hasBlocks: true,\n blocks,\n rawPatches:
rawChunks.concat([curRaw.join('\\n')]).join('\\n\\n'),\n parseError: `Patch
failed on block #${blocks.length + 1}: incomplete block (missing ${mode ===
'SEARCH' ? '=== and >>>REPLACE' : '>>>REPLACE'})`\n };\n }\n\n return {\n
hasBlocks: hasAnyMarker,\n blocks,\n rawPatches: rawChunks.join('\\n\\n'),\n
parseError: null\n };\n }\n\n function extractDevPatchDisplayParts(rawText,
isStreaming = false) {\n const src = String(rawText || '').replace(/\\r\\n/g,
'\\n');\n if (!src.includes('<<<SEARCH') && !src.includes('<<<FILE:')) {\n
return {\n cleanComment: src,\n rawPatches: '',\n blockCount: 0,\n hasAnyMarker:
false,\n isStreamingPatch: false\n };\n }\n\n const lines = src.split('\\n');\n
const cleanLines = [];\n const rawChunks = [];\n let mode = 'OUTSIDE';\n let
curRaw = [];\n let blockCount = 0;\n let openFenceIdx = -1;\n let
pendingFileLine = '';\n\n for (let i = 0; i < lines.length; i++) {\n const line
= lines[i];\n const trimmed = line.trim();\n\n if (mode === 'OUTSIDE') {\n if
(parseFileHeaderLine(trimmed) !== null) {\n if (cleanLines.length > 0 &&
/^[a-zA-Z0-9_-]*/.test(cleanLines[cleanLines.length - 1].trim())) {\n            openFenceIdx = cleanLines.length - 1;\n            cleanLines.pop();\n          }\n          pendingFileLine = line;\n          continue;\n        }\n        if (trimmed === '<<<SEARCH') {\n          if (!pendingFileLine && cleanLines.length > 0 && /^```[a-zA-Z0-9_-]*/.test(cleanLines[cleanLines.length
- 1].trim())) {\n openFenceIdx = cleanLines.length - 1;\n cleanLines.pop();\n
}\n mode = 'IN_BLOCK';\n curRaw = pendingFileLine ? [pendingFileLine, line] :
[line];\n pendingFileLine = '';\n } else {\n if (pendingFileLine && trimmed !==
'') {\n if (!isStreaming) cleanLines.push(pendingFileLine);\n pendingFileLine =
'';\n }\n cleanLines.push(line);\n }\n } else {\n curRaw.push(line);\n if
(trimmed === '>>>REPLACE') {\n rawChunks.push(curRaw.join('\n'));\n curRaw =
[];\n blockCount += 1;\n mode = 'OUTSIDE';\n if (openFenceIdx !== -1 && i + 1 <
lines.length && lines[i + 1].trim() === '') {\n i += 1;\n openFenceIdx = -1;\n
}\n }\n }\n }\n\n const isStreamingPatch = Boolean(isStreaming && (mode !==
'OUTSIDE' || pendingFileLine));\n if (!isStreaming && mode !== 'OUTSIDE' &&
curRaw.length > 0) {\n rawChunks.push(curRaw.join('\\n'));\n }\n\n const
cleanComment = cleanLines\n .join('\\n')\n .replace(/\\n{3,}/g, '\\n\\n')\n
.trim();\n\n return {\n cleanComment,\n rawPatches: rawChunks.join('\\n\\n'),\n
blockCount,\n hasAnyMarker: true,\n isStreamingPatch\n };\n }\n\n function
buildLineIndex(content) {\n const lines = [];\n const len = content.length;\n
let pos = 0;\n while (pos <= len) {\n let nlIdx = content.indexOf('\\n', pos);\n
if (nlIdx === -1) {\n const text = content.slice(pos).replace(/\\r$/, '');\n
lines.push({ start: pos, end: pos + text.length, text });\n break;\n }\n const
hasCr = nlIdx > pos && content.charCodeAt(nlIdx - 1) === 13;\n const end = hasCr
? nlIdx - 1 : nlIdx;\n lines.push({ start: pos, end, text: content.slice(pos,
end) });\n pos = nlIdx + 1;\n }\n return lines;\n }\n\n function
hasTopLevelEsModuleSyntax(code) {\n const s = String(code || '');\n const len =
s.length;\n let i = 0;\n let braceDepth = 0;\n let parenDepth = 0;\n let
bracketDepth = 0;\n let atStatementStart = true;\n\n const isIdentChar = (c) =>
/[A-Za-z0-9_$]/.test(c);\n\n while (i < len) {\n const ch = s[i];\n const next =
i + 1 < len ? s[i + 1] : '';\n\n if (ch === ' ' || ch === '\\t' || ch === '\\r'
|| ch === '\\n') {\n if (ch === '\\n' && parenDepth === 0 && bracketDepth === 0)
{\n atStatementStart = true;\n }\n i += 1;\n continue;\n }\n if (ch === '/' &&
next === '/') {\n i += 2;\n while (i < len && s[i] !== '\\n') i += 1;\n
continue;\n }\n if (ch === '/' && next === '*') {\n i += 2;\n while (i + 1 < len
&& !(s[i] === '*' && s[i + 1] === '/')) i += 1;\n i = Math.min(len, i + 2);\n
continue;\n }\n if (ch === '\\'' || ch === '\"') {\n const quote = ch;\n i
+= 1;\n while (i < len) {\n if (s[i] === '\\\\') { i += 2; continue; }\n if
(s[i] === quote) { i += 1; break; }\n i += 1;\n }\n atStatementStart = false;\n
continue;\n }\n if (ch === '`') {\n i += 1;\n let tplDepth = 0;\n while (i <
len) {\n if (s[i] === '\\\\') { i += 2; continue; }\n if (s[i] === '$' && s[i
+ 1] === '{') { tplDepth += 1; i += 2; continue; }\n if (s[i] === '}' &&
tplDepth > 0) { tplDepth -= 1; i += 1; continue; }\n if (s[i] === '`' &&
tplDepth === 0) { i += 1; break; }\n i += 1;\n }\n atStatementStart = false;\n
continue;\n }\n\n if (ch === '{') { braceDepth += 1; atStatementStart = true; i
+= 1; continue; }\n if (ch === '}') { braceDepth = Math.max(0, braceDepth - 1);
atStatementStart = true; i += 1; continue; }\n if (ch === '(') { parenDepth
+= 1; atStatementStart = false; i += 1; continue; }\n if (ch === ')') {
parenDepth = Math.max(0, parenDepth - 1); atStatementStart = false; i += 1;
continue; }\n if (ch === '[') { bracketDepth += 1; atStatementStart = false; i
+= 1; continue; }\n if (ch === ']') { bracketDepth = Math.max(0, bracketDepth
- 1); atStatementStart = false; i += 1; continue; }\n if (ch === ';') {
atStatementStart = true; i += 1; continue; }\n\n if (braceDepth === 0 &&
parenDepth === 0 && bracketDepth === 0 && atStatementStart) {\n if
(s.startsWith('import', i) && !isIdentChar(s[i + 6] || '')) {\n let j = i + 6;\n
while (j < len && (s[j] === ' ' || s[j] === '\\t' || s[j] === '\\r' || s[j] ===
'\\n')) j += 1;\n const after = s[j] || '';\n if (after && after !== '(' &&
after !== '.') return true;\n }\n if (s.startsWith('export', i) &&
!isIdentChar(s[i + 6] || '')) {\n let j = i + 6;\n while (j < len && (s[j] === '
' || s[j] === '\\t' || s[j] === '\\r' || s[j] === '\\n')) j += 1;\n const after
= s[j] || '';\n if (after && after !== '(' && after !== '.' && after !== '=' &&
after !== ':') return true;\n }\n }\n\n if (isIdentChar(ch)) {\n while (i < len
&& isIdentChar(s[i])) i += 1;\n atStatementStart = false;\n continue;\n }\n\n
atStatementStart = false;\n i += 1;\n }\n\n return false;\n }\n\n function
findUniqueBlockMatchInText(working, searchStr) {\n // 1) Exact substring
search\n const exactMatches = [];\n let searchPos = 0;\n while (searchPos <=
working.length) {\n const foundIdx = working.indexOf(searchStr, searchPos);\n if
(foundIdx === -1) break;\n exactMatches.push(foundIdx);\n searchPos = foundIdx
+ 1;\n }\n if (exactMatches.length === 1) {\n return { ok: true, start:
exactMatches[0], end: exactMatches[0] + searchStr.length, mode: 'exact' };\n }\n
if (exactMatches.length > 1) {\n return { ok: false, count: exactMatches.length,
reason: `multiple exact matches (${exactMatches.length})` };\n }\n\n // 2)
Fallback line-by-line trimmed search (ignores leading/trailing spaces/tabs &
\\r\\n vs \\n)\n const searchLines = searchStr.split(/\\r?\\n/).map((l) =>
l.trim());\n const fileLines = buildLineIndex(working);\n const fuzzyMatches =
[];\n const maxStart = fileLines.length - searchLines.length;\n\n for (let
startIdx = 0; startIdx <= maxStart; startIdx++) {\n let allEq = true;\n for (let
k = 0; k < searchLines.length; k++) {\n if (fileLines[startIdx + k].text.trim()
!== searchLines[k]) {\n allEq = false;\n break;\n }\n }\n if (allEq) {\n
fuzzyMatches.push(startIdx);\n }\n }\n\n if (fuzzyMatches.length === 0) {\n
return { ok: false, count: 0, reason: 'no exact or trimmed match' };\n }\n if
(fuzzyMatches.length > 1) {\n return { ok: false, count: fuzzyMatches.length,
reason: `multiple matches (${fuzzyMatches.length}) — add context` };\n }\n\n
const matchStartLine = fuzzyMatches[0];\n const matchEndLine = matchStartLine +
searchLines.length - 1;\n return {\n ok: true,\n start:
fileLines[matchStartLine].start,\n end: fileLines[matchEndLine].end,\n mode:
'trimmed'\n };\n }\n\n function mapFileHintToSlot(fileHint) {\n const raw =
String(fileHint || '').trim().toLowerCase();\n if (!raw) return null;\n const
htmlFile = state.devTools.files.html && state.devTools.files.html.file;\n const
jsFile = state.devTools.files.js && state.devTools.files.js.file;\n const
htmlName = htmlFile ? String(htmlFile.name || '').toLowerCase() : '';\n const
jsName = jsFile ? String(jsFile.name || '').toLowerCase() : '';\n\n if (raw ===
'html' || raw === 'index.html' || raw.endsWith('.html') || raw.endsWith('.htm')
|| (htmlName && raw === htmlName)) {\n return 'html';\n }\n if (raw === 'js' ||
raw === 'app.js' || raw.endsWith('.js') || raw.endsWith('.mjs') || (jsName &&
raw === jsName)) {\n return 'js';\n }\n return 'unknown';\n }\n\n function
applyDevPatchMultiFile(rawResponseText) {\n const parsed =
parseDevPatchBlocks(rawResponseText);\n if (!parsed.hasBlocks) {\n return {
hasBlocks: false, ok: true, applied: 0, total: 0 };\n }\n if (parsed.parseError)
{\n return {\n hasBlocks: true,\n ok: false,\n applied: 0,\n total:
parsed.blocks.length + 1,\n error: parsed.parseError\n };\n }\n if
(parsed.blocks.length === 0) {\n return { hasBlocks: false, ok: true,
applied: 0, total: 0 };\n }\n\n const ctx = getActiveDevContextState();\n const
activeSlotKeys = [];\n if (ctx.htmlFile) activeSlotKeys.push('html');\n if
(ctx.jsFile) activeSlotKeys.push('js');\n\n if (activeSlotKeys.length === 0) {\n
return {\n hasBlocks: true,\n ok: false,\n applied: 0,\n total:
parsed.blocks.length,\n error: 'Patch failed: no active files enabled in AI'\n
};\n }\n\n const working = {};\n const eolBySlot = {};\n const appliedBySlot = {
html: 0, js: 0 };\n\n ['html', 'js'].forEach((sk) => {\n const f =
state.devTools.files[sk] && state.devTools.files[sk].file;\n if (f && typeof
f.content === 'string') {\n working[sk] = f.content;\n eolBySlot[sk] =
f.content.includes('\\r\\n') ? '\\r\\n' : '\\n';\n }\n });\n\n const total =
parsed.blocks.length;\n\n for (let i = 0; i < total; i++) {\n const blockNum = i
+ 1;\n const blk = parsed.blocks[i];\n const searchStr = blk.search;\n const
replaceStr = blk.replace;\n\n if (!searchStr || !searchStr.trim()) {\n return
{\n hasBlocks: true,\n ok: false,\n applied: 0,\n total,\n error: `Patch failed
on block #${blockNum}: empty SEARCH block`\n };\n }\n\n let targetSlot =
mapFileHintToSlot(blk.fileHint);\n if (targetSlot === 'unknown') {\n return {\n
hasBlocks: true,\n ok: false,\n applied: 0,\n total,\n error: `Patch failed on
block #${blockNum}: unknown target file \"${blk.fileHint}\"`\n };\n }\n\n if
(!targetSlot) {\n if (activeSlotKeys.length === 1) {\n targetSlot =
activeSlotKeys[0];\n } else {\n // Try unambiguous auto-detection when both
files are in AI and <<<FILE was omitted\n const hits = [];\n
activeSlotKeys.forEach((sk) => {\n const probe =
findUniqueBlockMatchInText(working[sk], searchStr);\n if (probe.ok) hits.push({
sk, probe });\n });\n if (hits.length === 1) {\n targetSlot = hits[0].sk;\n }
else {\n return {\n hasBlocks: true,\n ok: false,\n applied: 0,\n total,\n
error: `Patch failed on block #${blockNum}: missing <<<FILE: index.html or
app.js header`\n };\n }\n }\n }\n\n const slotMeta =
state.devTools.files[targetSlot];\n if (!slotMeta || !slotMeta.file || typeof
working[targetSlot] !== 'string') {\n return {\n hasBlocks: true,\n ok: false,\n
applied: 0,\n total,\n error: `Patch failed on block #${blockNum}: target
${targetSlot === 'html' ? 'index.html' : 'app.js'} is not loaded`\n };\n }\n if
(!slotMeta.inAi) {\n return {\n hasBlocks: true,\n ok: false,\n applied: 0,\n
total,\n error: `Patch failed on block #${blockNum}: ${slotMeta.targetPath} has
\"In AI\" disabled`\n };\n }\n\n const match =
findUniqueBlockMatchInText(working[targetSlot], searchStr);\n if (!match.ok) {\n
return {\n hasBlocks: true,\n ok: false,\n applied: 0,\n total,\n error: `Patch
failed on ${slotMeta.file.name} block #${blockNum}: ${match.reason}`\n };\n
}\n\n const normalizedReplace = eolBySlot[targetSlot] === '\\r\\n'\n ?
replaceStr.replace(/\\r?\\n/g, '\\r\\n')\n : replaceStr.replace(/\\r\\n/g,
'\\n');\n\n working[targetSlot] =\n working[targetSlot].slice(0, match.start)
+\n normalizedReplace +\n working[targetSlot].slice(match.end);\n
appliedBySlot[targetSlot] += 1;\n }\n\n // JS syntax validation if app.js was
modified (and does not use top-level ES modules)\n if (appliedBySlot.js > 0 &&
typeof working.js === 'string') {\n const jsName =
String((state.devTools.files.js.file && state.devTools.files.js.file.name) ||
'app.js');\n if (jsName.toLowerCase().endsWith('.js') &&
!hasTopLevelEsModuleSyntax(working.js)) {\n try {\n // eslint-disable-next-line
no-new-func\n new Function(working.js);\n } catch (synErr) {\n const errMsg =
synErr && synErr.message ? synErr.message : String(synErr);\n return {\n
hasBlocks: true,\n ok: false,\n applied: 0,\n total,\n error: `JS SyntaxError
(${jsName}): ${errMsg}`\n };\n }\n }\n }\n\n const modifiedSlots = [];\n
['html', 'js'].forEach((sk) => {\n if (appliedBySlot[sk] > 0) {\n
modifiedSlots.push({\n slot: sk,\n fileName:
state.devTools.files[sk].file.name,\n applied: appliedBySlot[sk],\n
patchedContent: working[sk]\n });\n }\n });\n\n return {\n hasBlocks: true,\n
ok: true,\n applied: total,\n total,\n modifiedSlots\n };\n }\n\n async function
processDevPatchResponse(aiMsg, devPatchArmed) {\n if (!devPatchArmed || !aiMsg
|| aiMsg.isError || !aiMsg.plainText) return;\n const result =
applyDevPatchMultiFile(aiMsg.plainText);\n if (!result.hasBlocks) return;\n\n if
(result.ok) {\n const now = Date.now();\n const summarySlots = [];\n
result.modifiedSlots.forEach((ms) => {\n state.devTools.files[ms.slot].file =
{\n name: ms.fileName,\n content: ms.patchedContent,\n updatedAt: now\n };\n //
Reset previous \"Live ✓\" badge on modified slot since local code is now newer
than GitHub\n if (state.devTools.pushJobs[ms.slot].phase === 'live' ||
state.devTools.pushJobs[ms.slot].phase === 'error') {\n
resetPushJobState(ms.slot);\n }\n summarySlots.push({\n slot: ms.slot,\n
fileName: ms.fileName,\n applied: ms.applied\n });\n });\n\n await
persistDevFiles();\n aiMsg.devPatch = {\n status: 'ok',\n applied:
result.applied,\n total: result.total,\n fileName: summarySlots.map((s) =>
s.fileName).join(', '),\n slots: summarySlots\n };\n renderDevToolsUI();\n const
toastFiles = summarySlots.map((s) => s.fileName).join(' + ');\n
showToast(`Patched: ${result.applied}/${result.total} (${toastFiles})`);\n }
else {\n aiMsg.devPatch = {\n status: 'error',\n applied: 0,\n total:
result.total || 0,\n error: result.error || 'Patch failed'\n };\n
showToast(result.error || 'Patch failed');\n }\n }\n\n /* ---- Confirmation
Modal (No timer, two explicit buttons: Cancel / Push) ---- */\n function
ensureDevConfirmModal() {\n if (devConfirmModalEl) return;\n const overlay =
document.createElement('div');\n overlay.className = 'dev-modal-backdrop';\n
overlay.id = 'devConfirmModal';\n overlay.setAttribute('role', 'dialog');\n
overlay.setAttribute('aria-modal', 'true');\n overlay.innerHTML = `\n <div
class=\"dev-modal-card\">\n <div class=\"dev-modal-title\"
id=\"devModalTitle\">Push to GitHub?</div>\n <div class=\"dev-modal-desc\"
id=\"devModalDesc\"></div>\n <div class=\"dev-modal-actions\">\n <button
type=\"button\" class=\"dev-modal-btn is-cancel\"
id=\"devModalCancelBtn\">Cancel</button>\n <button type=\"button\"
class=\"dev-modal-btn is-confirm\" id=\"devModalConfirmBtn\">Push</button>\n
</div>\n </div>\n `;\n document.body.appendChild(overlay);\n devConfirmModalEl =
overlay;\n\n overlay.addEventListener('click', (e) => {\n if (e.target ===
overlay) closeDevConfirmModal();\n });\n
overlay.querySelector('#devModalCancelBtn').addEventListener('click', () => {\n
closeDevConfirmModal();\n });\n
overlay.querySelector('#devModalConfirmBtn').addEventListener('click', () => {\n
const cb = devConfirmPendingCb;\n closeDevConfirmModal();\n if (typeof cb ===
'function') cb();\n });\n }\n\n function isDevConfirmModalOpen() {\n return
Boolean(devConfirmModalEl && devConfirmModalEl.classList.contains('open'));\n
}\n\n function closeDevConfirmModal() {\n devConfirmPendingCb = null;\n if
(devConfirmModalEl) {\n devConfirmModalEl.classList.remove('open');\n }\n }\n\n
function resetDevConfirmModalFooter() {\n if (!devConfirmModalEl) return;\n
const actionsEl = devConfirmModalEl.querySelector('.dev-modal-actions');\n if
(!actionsEl) return;\n actionsEl.classList.remove('is-stacked');\n
actionsEl.innerHTML = `\n <button type=\"button\" class=\"dev-modal-btn
is-cancel\" id=\"devModalCancelBtn\">Cancel</button>\n <button type=\"button\"
class=\"dev-modal-btn is-confirm\" id=\"devModalConfirmBtn\">Push</button>\n
`;\n actionsEl.querySelector('#devModalCancelBtn').addEventListener('click', ()
=> {\n closeDevConfirmModal();\n });\n
actionsEl.querySelector('#devModalConfirmBtn').addEventListener('click', () =>
{\n const cb = devConfirmPendingCb;\n closeDevConfirmModal();\n if (typeof cb
=== 'function') cb();\n });\n }\n\n function openDevConfirmModal({ title,
descHtml, confirmLabel = 'Push', onConfirm }) {\n ensureDevConfirmModal();\n
resetDevConfirmModalFooter();\n devConfirmPendingCb = onConfirm || null;\n
devConfirmModalEl.querySelector('#devModalTitle').textContent = title || 'Push
to GitHub?';\n devConfirmModalEl.querySelector('#devModalDesc').innerHTML =
descHtml || '';\n
devConfirmModalEl.querySelector('#devModalConfirmBtn').textContent =
confirmLabel;\n devConfirmModalEl.classList.add('open');\n }\n\n /* ---- GitHub
Contents API Push + Pages Actions Deployment Polling ---- */\n function
utf8ToBase64(str) {\n const text = String(str || '');\n if (utf8TextEncoder) {\n
const bytes = utf8TextEncoder.encode(text);\n return
arrayBufferToBase64(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset +
bytes.byteLength));\n }\n return btoa(unescape(encodeURIComponent(text)));\n
}\n\n function parseGithubRepoConfig() {\n const gh = state.devTools.github ||
{};\n const token = String(gh.token || '').trim();\n const rawRepo =
String(gh.repo || '').trim()\n .replace(/^https?:\\/\\/github\\.com\\//i, '')\n
.replace(/\\.git$/i, '')\n .replace(/^\\/+|\\/+$/g, '');\n const parts =
rawRepo.split('/').filter(Boolean);\n const branch = String(gh.branch ||
'main').trim() || 'main';\n if (!token) return { error: 'Set GitHub Fine-grained
Token in Developer Tools → GitHub Deploy' };\n if (parts.length !== 2) return {
error: 'Set Repository as owner/repo in Developer Tools → GitHub Deploy' };\n
return { token, owner: parts[0], repo: parts[1], fullRepo:
`${parts[0]}/${parts[1]}`, branch };\n }\n\n function
clearPushJobTimers(slotKey) {\n const job = state.devTools.pushJobs[slotKey];\n
if (!job) return;\n if (job.pollTimer) { clearTimeout(job.pollTimer);
job.pollTimer = null; }\n if (job.tickTimer) { clearInterval(job.tickTimer);
job.tickTimer = null; }\n }\n\n function resetPushJobState(slotKey) {\n
clearPushJobTimers(slotKey);\n state.devTools.pushJobs[slotKey] = {\n phase:
'idle',\n label: '',\n detail: '',\n commitSha: '',\n startedAt: 0,\n pollTimer:
null,\n tickTimer: null\n };\n if (state.devTools.backupPushJob.slot ===
slotKey) {\n state.devTools.backupPushJob = { id: null, slot: null };\n }\n
syncAllPushStatusUI();\n }\n\n function applyPushButtonAppearance(btn, slotKey,
defaultLabel) {\n if (!btn) return;\n const job =
state.devTools.pushJobs[slotKey];\n btn.classList.remove('is-push-busy',
'is-push-live', 'is-push-err');\n if (!job || job.phase === 'idle') {\n
btn.textContent = defaultLabel;\n return;\n }\n if (job.phase === 'uploading' ||
job.phase === 'queued' || job.phase === 'building') {\n
btn.classList.add('is-push-busy');\n btn.textContent = job.label ||
'Uploading…';\n } else if (job.phase === 'live') {\n
btn.classList.add('is-push-live');\n btn.textContent = job.label || 'Live ✓';\n
} else if (job.phase === 'error') {\n btn.classList.add('is-push-err');\n
btn.textContent = job.label || 'Failed';\n } else {\n btn.textContent =
defaultLabel;\n }\n }\n\n function syncAllPushStatusUI() {\n ['html',
'js'].forEach((sk) => {\n const job = state.devTools.pushJobs[sk];\n if
(devToolsDom && devToolsDom.slots && devToolsDom.slots[sk]) {\n const sDom =
devToolsDom.slots[sk];\n applyPushButtonAppearance(sDom.pushBtn, sk, 'Push');\n
const isBusy = job.phase === 'uploading' || job.phase === 'queued' || job.phase
=== 'building';\n const hasFile = Boolean(state.devTools.files[sk].file);\n if
(sDom.pushBtn) {\n sDom.pushBtn.disabled = state.micState !== 'idle' ||
!state.devTools.patchMode || !hasFile || isBusy;\n }\n if (sDom.pushDetail) {\n
const show = Boolean(job.detail && job.phase !== 'idle');\n
sDom.pushDetail.textContent = show ? job.detail : '';\n
sDom.pushDetail.classList.toggle('visible', show);\n
sDom.pushDetail.classList.toggle('is-live', job.phase === 'live');\n
sDom.pushDetail.classList.toggle('is-err', job.phase === 'error');\n }\n }\n //
Update any Push buttons attached to chat message plaques\n
document.querySelectorAll(`.dev-patch-push-btn[data-dev-push-slot=\"${sk}\"]`).forEach((btn)
=> {\n const defLbl = btn.dataset.devPushDefault || 'Push';\n
applyPushButtonAppearance(btn, sk, defLbl);\n const isBusy = job.phase ===
'uploading' || job.phase === 'queued' || job.phase === 'building';\n
btn.disabled = state.micState !== 'idle' || isBusy;\n });\n });\n\n // Update
backup row Push button if a backup triggered the active push\n if (devToolsDom
&& devToolsDom.backupsList) {\n const bp = state.devTools.backupPushJob;\n
devToolsDom.backupsList.querySelectorAll('[data-bkp-push-id]').forEach((btn) =>
{\n const bid = btn.dataset.bkpPushId;\n const bSlot =
btn.dataset.bkpPushSlot;\n const job = state.devTools.pushJobs[bSlot];\n const
isThisBackup = bp.id === bid && bp.slot === bSlot;\n if (isThisBackup && job &&
job.phase !== 'idle') {\n applyPushButtonAppearance(btn, bSlot, 'Push');\n }
else {\n btn.classList.remove('is-push-busy', 'is-push-live', 'is-push-err');\n
btn.textContent = 'Push';\n }\n const slotBusy = job && (job.phase ===
'uploading' || job.phase === 'queued' || job.phase === 'building');\n
btn.disabled = state.micState !== 'idle' || !state.devTools.patchMode ||
Boolean(slotBusy);\n });\n }\n }\n\n function startGithubDeployPolling(slotKey,
cfg, targetPath, commitSha) {\n const job = state.devTools.pushJobs[slotKey];\n
const startedAt = Date.now();\n const shortSha = String(commitSha ||
'').slice(0, 7);\n let pollCount = 0;\n const MAX_POLLS = 45; // ~3 min at 4s
intervals\n\n job.phase = 'queued';\n job.commitSha = commitSha;\n job.startedAt
= startedAt;\n job.label = 'Building 0s';\n job.detail = `Committed ${shortSha}
→ waiting for GitHub Pages…`;\n syncAllPushStatusUI();\n\n job.tickTimer =
setInterval(() => {\n const cur = state.devTools.pushJobs[slotKey];\n if (!cur
|| cur.commitSha !== commitSha || (cur.phase !== 'queued' && cur.phase !==
'building')) {\n clearPushJobTimers(slotKey);\n return;\n }\n const sec =
Math.max(1, Math.floor((Date.now() - startedAt) / 1000));\n cur.label =
cur.phase === 'building' ? `Building ${sec}s` : `Queued ${sec}s`;\n
syncAllPushStatusUI();\n }, 1000);\n\n const pollOnce = async () => {\n const
cur = state.devTools.pushJobs[slotKey];\n if (!cur || cur.commitSha !==
commitSha) return;\n pollCount += 1;\n\n try {\n const url =
`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/actions/runs?head_sha=${encodeURIComponent(commitSha)}&per_page=10`;\n
const resp = await fetch(url, {\n method: 'GET',\n cache: 'no-store',\n headers:
{\n Accept: 'application/vnd.github+json',\n Authorization: `Bearer
${cfg.token}`,\n 'X-GitHub-Api-Version': '2022-11-28'\n }\n });\n\n if
(resp.status === 403 || resp.status === 404) {\n clearPushJobTimers(slotKey);\n
cur.phase = 'live';\n cur.label = 'Pushed ✓';\n cur.detail = `Committed
${shortSha} (add Actions: Read-only to track Pages build)`;\n
syncAllPushStatusUI();\n showToast(`Pushed ${targetPath} (${shortSha})`);\n
return;\n }\n\n if (resp.ok) {\n const json = await resp.json();\n const runs =
Array.isArray(json && json.workflow_runs) ? json.workflow_runs : [];\n const
pagesRun = runs.find((r) => {\n const n = String((r && r.name) ||
'').toLowerCase();\n const p = String((r && r.path) || '').toLowerCase();\n
return n.includes('pages') || p.includes('pages');\n }) || runs[0] || null;\n\n
if (pagesRun) {\n const st = String(pagesRun.status || '').toLowerCase();\n
const conc = String(pagesRun.conclusion || '').toLowerCase();\n const sec =
Math.max(1, Math.floor((Date.now() - startedAt) / 1000));\n\n if (st ===
'completed') {\n clearPushJobTimers(slotKey);\n if (conc === 'success') {\n
cur.phase = 'live';\n cur.label = 'Live ✓';\n cur.detail = `${targetPath} is
live on GitHub Pages (${sec}s · ${shortSha}) — reload to apply`;\n
syncAllPushStatusUI();\n showToast(`${targetPath} is Live ✓`);\n } else {\n
cur.phase = 'error';\n cur.label = 'Build failed';\n cur.detail = `GitHub Pages
build ${conc || 'failed'} (${shortSha})`;\n syncAllPushStatusUI();\n
showToast(`Pages build ${conc || 'failed'}`);\n }\n return;\n } else if (st ===
'in_progress') {\n cur.phase = 'building';\n cur.label = `Building ${sec}s`;\n
cur.detail = `GitHub Pages building ${targetPath} (${shortSha})…`;\n
syncAllPushStatusUI();\n } else {\n cur.phase = 'queued';\n cur.label = `Queued
${sec}s`;\n cur.detail = `GitHub Pages queued (${shortSha})…`;\n
syncAllPushStatusUI();\n }\n }\n }\n } catch (_) {}\n\n if (pollCount >=
MAX_POLLS) {\n clearPushJobTimers(slotKey);\n cur.phase = 'live';\n cur.label =
'Pushed ✓';\n cur.detail = `Committed ${shortSha} (Pages status timed out —
check repo)`;\n syncAllPushStatusUI();\n return;\n }\n\n cur.pollTimer =
setTimeout(pollOnce, 4000);\n };\n\n job.pollTimer =
setTimeout(pollOnce, 3000);\n }\n\n async function executeGithubPush({ slotKey,
targetPath, content, sourceLabel, backupId = null }) {\n const cfg =
parseGithubRepoConfig();\n if (cfg.error) {\n showToast(cfg.error);\n if
(devToolsDom && !state.devTools.ghAccordionOpen) {\n
state.devTools.ghAccordionOpen = true;\n renderDevToolsUI();\n }\n return;\n
}\n\n const prevJob = state.devTools.pushJobs[slotKey];\n if (prevJob &&
(prevJob.phase === 'uploading' || prevJob.phase === 'queued' || prevJob.phase
=== 'building')) {\n showToast(`Push for ${targetPath} is already in
progress`);\n return;\n }\n\n clearPushJobTimers(slotKey);\n
state.devTools.backupPushJob = backupId ? { id: backupId, slot: slotKey } : {
id: null, slot: null };\n state.devTools.pushJobs[slotKey] = {\n phase:
'uploading',\n label: 'Uploading…',\n detail: `Uploading ${targetPath} to
${cfg.fullRepo} (${cfg.branch})…`,\n commitSha: '',\n startedAt: Date.now(),\n
pollTimer: null,\n tickTimer: null\n };\n syncAllPushStatusUI();\n\n const
ghHeaders = {\n Accept: 'application/vnd.github+json',\n Authorization: `Bearer
${cfg.token}`,\n 'X-GitHub-Api-Version': '2022-11-28'\n };\n const encodedPath =
targetPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');\n const
contentsUrl =
`https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;\n\n
try {\n // 1) Fetch current file SHA (needed to overwrite existing file)\n let
existingSha = null;\n const getResp = await
fetch(`${contentsUrl}?ref=${encodeURIComponent(cfg.branch)}`, {\n method:
'GET',\n cache: 'no-store',\n headers: ghHeaders\n });\n\n if (getResp.ok) {\n
const getJson = await getResp.json();\n if (getJson && typeof getJson.sha ===
'string') {\n existingSha = getJson.sha;\n }\n } else if (getResp.status
!== 404) {\n const errDetail = await parseResponseErrorText(getResp);\n throw
new Error(`GitHub GET ${getResp.status}: ${errDetail || 'check token/repo'}`);\n
}\n\n // 2) Commit UTF-8 Base64 content\n const b64 = utf8ToBase64(content);\n
const putBody = {\n message: `Update ${targetPath} (${sourceLabel})`,\n content:
b64,\n branch: cfg.branch\n };\n if (existingSha) putBody.sha = existingSha;\n\n
const putResp = await fetch(contentsUrl, {\n method: 'PUT',\n headers:
Object.assign({ 'Content-Type': 'application/json' }, ghHeaders),\n body:
JSON.stringify(putBody)\n });\n\n if (!putResp.ok) {\n const errDetail = await
parseResponseErrorText(putResp);\n throw new Error(`GitHub PUT
${putResp.status}: ${errDetail || 'push rejected'}`);\n }\n\n const putJson =
await putResp.json();\n const commitSha = (putJson && putJson.commit &&
putJson.commit.sha) || '';\n if (!commitSha) {\n
state.devTools.pushJobs[slotKey].phase = 'live';\n
state.devTools.pushJobs[slotKey].label = 'Pushed ✓';\n
state.devTools.pushJobs[slotKey].detail = `Committed ${targetPath} to
${cfg.branch}`;\n syncAllPushStatusUI();\n showToast(`Pushed: ${targetPath}`);\n
return;\n }\n\n startGithubDeployPolling(slotKey, cfg, targetPath, commitSha);\n
} catch (err) {\n clearPushJobTimers(slotKey);\n const msg = err && err.message
? err.message : 'GitHub push failed';\n state.devTools.pushJobs[slotKey].phase =
'error';\n state.devTools.pushJobs[slotKey].label = 'Push failed';\n
state.devTools.pushJobs[slotKey].detail = msg;\n syncAllPushStatusUI();\n
showToast(msg);\n }\n }\n\n function requestPushSlotToGithub(slotKey) {\n const
slotObj = state.devTools.files[slotKey];\n if (!slotObj || !slotObj.file ||
typeof slotObj.file.content !== 'string') {\n showToast('No file loaded');\n
return;\n }\n const cfg = parseGithubRepoConfig();\n if (cfg.error) {\n
showToast(cfg.error);\n if (!drawer.classList.contains('open')) openDrawer();\n
state.devTools.accordionOpen = true;\n state.devTools.ghAccordionOpen = true;\n
renderDevToolsUI();\n return;\n }\n const f = slotObj.file;\n const sizeStr =
formatDevFileSizeKB(f.content);\n openDevConfirmModal({\n title: `Push
${slotObj.targetPath}?`,\n descHtml: `Загрузить
<code>${escapeHtml(f.name)}</code> (${escapeHtml(sizeStr)}) в
<code>${escapeHtml(cfg.fullRepo)}</code> (ветка
<code>${escapeHtml(cfg.branch)}</code>) как
<code>${escapeHtml(slotObj.targetPath)}</code>?`,\n confirmLabel: 'Push',\n
onConfirm: () => {\n executeGithubPush({\n slotKey,\n targetPath:
slotObj.targetPath,\n content: f.content,\n sourceLabel: `via PWA ·
${formatHHMMSS(new Date())}`\n });\n }\n });\n }\n\n function
requestPushBackupToGithub(bkp) {\n if (!bkp || typeof bkp.content !== 'string')
return;\n const slotKey = bkp.slot === 'html' ? 'html' : 'js';\n const
targetPath = state.devTools.files[slotKey].targetPath;\n const cfg =
parseGithubRepoConfig();\n if (cfg.error) {\n showToast(cfg.error);\n
state.devTools.ghAccordionOpen = true;\n renderDevToolsUI();\n return;\n }\n
const sizeStr = formatDevFileSizeKB(bkp.content);\n openDevConfirmModal({\n
title: `Push backup → ${targetPath}?`,\n descHtml: `Перезаписать
<code>${escapeHtml(targetPath)}</code> в
<code>${escapeHtml(cfg.fullRepo)}</code>
(<code>${escapeHtml(cfg.branch)}</code>) бэкапом
<code>${escapeHtml(bkp.name)}</code> от <strong>${escapeHtml(bkp.time)}</strong>
(${escapeHtml(sizeStr)})?`,\n confirmLabel: 'Push',\n onConfirm: () => {\n
executeGithubPush({\n slotKey,\n targetPath,\n content: bkp.content,\n
sourceLabel: `backup ${bkp.time}`,\n backupId: bkp.id\n });\n }\n });\n }\n\n /*
---- Live Local Preview Sandbox (Isolated Preview_DB + Error Bridge) ---- */\n
const PREVIEW_DB_NAME = 'OpenRouterPWA_Preview_DB';\n let devPreviewDom =
null;\n let devPreviewMsgListenerBound = false;\n\n function openPreviewDB() {\n
return new Promise((resolve, reject) => {\n if (!window.indexedDB) {\n
reject(new Error('IndexedDB unavailable'));\n return;\n }\n const req =
indexedDB.open(PREVIEW_DB_NAME, DB_VERSION);\n req.onupgradeneeded = (e) => {\n
const db = e.target.result;\n if (!db.objectStoreNames.contains('kv'))
db.createObjectStore('kv', { keyPath: 'key' });\n if
(!db.objectStoreNames.contains('chats')) db.createObjectStore('chats', {
keyPath: 'id' });\n if (!db.objectStoreNames.contains('ttsCache'))
db.createObjectStore('ttsCache', { keyPath: 'key' });\n };\n req.onsuccess = ()
=> resolve(req.result);\n req.onerror = () => reject(req.error || new
Error('Preview DB open error'));\n });\n }\n\n async function
syncApiKeysToPreviewDB() {\n if (!state.devTools.previewSyncKeys) return;\n let
db = null;\n try {\n db = await openPreviewDB();\n const existing = await new
Promise((resolve) => {\n const tx = db.transaction('kv', 'readonly');\n const
req = tx.objectStore('kv').get('settings');\n req.onsuccess = () =>
resolve(req.result && req.result.value ? req.result.value : null);\n req.onerror
= () => resolve(null);\n });\n const nextSettings = Object.assign({}, existing
|| {}, {\n provider: state.provider,\n apiKeys: {\n openrouter:
state.apiKeys.openrouter || '',\n customUrl: state.apiKeys.customUrl || '',\n
elevenlabs: state.apiKeys.elevenlabs || ''\n }\n });\n await new
Promise((resolve) => {\n const tx = db.transaction('kv', 'readwrite');\n
tx.objectStore('kv').put({ key: 'settings', value: nextSettings });\n
tx.oncomplete = () => resolve(true);\n tx.onerror = () => resolve(false);\n
});\n } catch (_) {\n } finally {\n if (db) {\n try { db.close(); } catch (_)
{}\n }\n }\n }\n\n function deletePreviewDB() {\n return new Promise((resolve)
=> {\n if (!window.indexedDB) { resolve(false); return; }\n try {\n const req =
indexedDB.deleteDatabase(PREVIEW_DB_NAME);\n req.onsuccess = () =>
resolve(true);\n req.onerror = () => resolve(false);\n req.onblocked = () =>
resolve(true);\n } catch (_) {\n resolve(false);\n }\n });\n }\n\n function
revokePreviewBlobUrl() {\n const pv = state.devTools.preview;\n if (pv &&
pv.jsBlobUrl) {\n try { URL.revokeObjectURL(pv.jsBlobUrl); } catch (_) {}\n
pv.jsBlobUrl = null;\n }\n }\n\n function isolatePreviewJsCode(rawJs) {\n //
Redirect production IndexedDB name to isolated Preview DB so sandbox never
touches live data\n let code = String(rawJs || '');\n code = code.replace(\n
/(const|let|var)\\s+DB_NAME\\s*=\\s*(['\"])OpenRouterPWA_DB\\2/g,\n `$1 DB_NAME
= '${PREVIEW_DB_NAME}'`\n );\n return code;\n }\n\n function
buildPreviewBootstrapSnippet(token, jsBlobUrl) {\n const safeToken =
JSON.stringify(String(token || ''));\n const safeBlobUrl =
JSON.stringify(String(jsBlobUrl || ''));\n const bootstrapJs = [\n
'(function(){',\n ' window.__IS_DEV_PREVIEW__ = true;',\n ` var TOKEN =
${safeToken};`,\n ` var BLOB_URL = ${safeBlobUrl};`,\n ' try {',\n '
Object.defineProperty(window.navigator, \"standalone\", { configurable: true,
get: function(){ return false; } });',\n ' } catch(_) {}',\n ' function
cleanSrc(s){',\n ' if (!s) return \"\";',\n ' var str = String(s);',\n ' if
(BLOB_URL && str.indexOf(BLOB_URL) !== -1) return
str.split(BLOB_URL).join(\"app.js\");',\n ' return
str.replace(/blob:https?:\\\\/\\\\/[^\\\\s:)]+/g, \"app.js\");',\n ' }',\n '
function send(kind, message, line, col, stack){',\n ' try {',\n '
window.parent.postMessage({',\n ' type: \"__DEV_PREVIEW_ERR__\",',\n ' token:
TOKEN,',\n ' kind: kind || \"Error\",',\n ' message: cleanSrc(message ||
\"Unknown error\").slice(0, 1200),',\n ' line: Number(line) || 0,',\n ' col:
Number(col) || 0,',\n ' stack: cleanSrc(stack || \"\").slice(0, 1400)',\n ' },
\"*\");',\n ' } catch(_) {}',\n ' }',\n ' window.addEventListener(\"error\",
function(ev){',\n ' var msg = (ev && ev.message) || (ev && ev.error &&
ev.error.message) || \"Runtime Error\";',\n ' var st = (ev && ev.error &&
ev.error.stack) ? String(ev.error.stack) : \"\";',\n ' send(\"Error\", msg, ev
&& ev.lineno, ev && ev.colno, st);',\n ' });',\n '
window.addEventListener(\"unhandledrejection\", function(ev){',\n ' var r = ev
&& ev.reason;',\n ' var msg = (r && r.message) ? r.message : String(r ||
\"Unhandled Promise Rejection\");',\n ' var st = (r && r.stack) ?
String(r.stack) : \"\";',\n ' send(\"Promise\", msg, 0, 0, st);',\n ' });',\n '
var origErr = console.error;',\n ' console.error = function(){',\n ' try {',\n '
var parts = [];',\n ' for (var i = 0; i < arguments.length; i++) {',\n ' var a =
arguments[i];',\n ' if (a && a.stack) parts.push(String(a.stack));',\n ' else if
(typeof a === \"object\") { try { parts.push(JSON.stringify(a)); } catch(_) {
parts.push(String(a)); } }',\n ' else parts.push(String(a));',\n ' }',\n '
send(\"console.error\", parts.join(\" \"), 0, 0, \"\");',\n ' } catch(_) {}',\n
' if (typeof origErr === \"function\") return origErr.apply(console,
arguments);',\n ' };',\n '})();'\n ].join('\\n');\n\n const previewFixCss = [\n
'<style id=\"__devPreviewFixStyles\">',\n ' :root { --safe-top: 0px !important;
--safe-bottom: 0px !important; }',\n ' html, body { height: 100% !important;
min-height: 100% !important; }',\n ' .app-shell { top: 0 !important; bottom: 0
!important; height: 100% !important; }',\n ' .bottom-dock { padding-bottom: 14px
!important; }',\n '</style>'\n ].join('\\n');\n\n return
`<script>${bootstrapJs}<\\/script>\\n${previewFixCss}`;\n }\n\n function
assemblePreviewSrcdoc(rawHtml, rawJs, token) {\n const isolatedJs =
isolatePreviewJsCode(rawJs);\n const jsBlob = new Blob([isolatedJs], { type:
'application/javascript;charset=utf-8' });\n const jsBlobUrl =
URL.createObjectURL(jsBlob);\n revokePreviewBlobUrl();\n
state.devTools.preview.jsBlobUrl = jsBlobUrl;\n\n let html = String(rawHtml ||
'');\n\n // 1) Neutralize iOS pre-body standalone height-lock script so iframe
fits cleanly\n html = html.replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi,
(tag) => {\n if (tag.includes('ios-standalone') &&
tag.includes('--pwa-screen-h')) {\n return '<!-- ios-standalone lock disabled in
Live Preview -->';\n }\n return tag;\n });\n\n // 2) Replace the ./app.js loader
script (either dynamic inline or <script src=\"./app.js...\">) with our Blob
URL\n let replacedLoader = false;\n html =
html.replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, (tag) => {\n if
(/(?:\\.\\/)?app[0-9a-zA-Z_-]*\\.js\\b/i.test(tag)) {\n replacedLoader = true;\n
return `<script src=\"${jsBlobUrl}\"><\\/script>`;\n }\n return tag;\n });\n\n
if (!replacedLoader) {\n if (/<\\/body>/i.test(html)) {\n html =
html.replace(/<\\/body>/i, `<script
src=\"${jsBlobUrl}\"><\\/script>\\n</body>`);\n } else {\n html += `\\n<script
src=\"${jsBlobUrl}\"><\\/script>`;\n }\n }\n\n // 3) Inject <base> (if missing)
+ error bridge + viewport fix CSS right after <head>\n const hasBase =
/<base\\b/i.test(html);\n const baseHref =
escapeHtml(window.location.href.split('#')[0].split('?')[0]);\n const baseTag =
hasBase ? '' : `<base href=\"${baseHref}\">\\n`;\n const headInject =
`${baseTag}${buildPreviewBootstrapSnippet(token, jsBlobUrl)}\\n`;\n\n if
(/<head\\b[^>]*>/i.test(html)) {\n html = html.replace(/<head\\b[^>]*>/i, (m) =>
`${m}\\n${headInject}`);\n } else {\n html = `${headInject}${html}`;\n }\n\n
return html;\n }\n\n async function resolvePreviewSources() {\n const dt =
state.devTools;\n const htmlSlotFile = dt.files.html && dt.files.html.file;\n
const jsSlotFile = dt.files.js && dt.files.js.file;\n\n let htmlText =
htmlSlotFile && typeof htmlSlotFile.content === 'string' ? htmlSlotFile.content
: '';\n let jsText = jsSlotFile && typeof jsSlotFile.content === 'string' ?
jsSlotFile.content : '';\n\n if (!htmlText) {\n if (dt.preview.liveHtmlCache)
{\n htmlText = dt.preview.liveHtmlCache;\n } else {\n try {\n const resp = await
fetch(`./index.html?preview_src=${Date.now()}`, { cache: 'no-store' });\n if
(resp.ok) {\n htmlText = await resp.text();\n dt.preview.liveHtmlCache =
htmlText;\n }\n } catch (_) {}\n }\n }\n\n if (!jsText) {\n if
(dt.preview.liveJsCache) {\n jsText = dt.preview.liveJsCache;\n } else {\n try
{\n const resp = await fetch(`./app.js?preview_src=${Date.now()}`, { cache:
'no-store' });\n if (resp.ok) {\n jsText = await resp.text();\n
dt.preview.liveJsCache = jsText;\n }\n } catch (_) {}\n }\n }\n\n if (!htmlText)
{\n throw new Error('Could not load index.html — upload index.html in Developer
Tools');\n }\n if (!jsText) {\n throw new Error('Could not load app.js — upload
app.js in Developer Tools');\n }\n\n const badgeParts = [];\n if (htmlSlotFile)
badgeParts.push('HTML*');\n else badgeParts.push('HTML');\n if (jsSlotFile)
badgeParts.push('JS*');\n else badgeParts.push('JS');\n\n return {\n htmlText,\n
jsText,\n tagLabel: badgeParts.join(' + ')\n };\n }\n\n function
renderPreviewErrorsUI() {\n if (!devPreviewDom) return;\n const pv =
state.devTools.preview;\n const count = pv.errors.length;\n\n
devPreviewDom.errorsBtn.textContent = `Errors (${count})`;\n
devPreviewDom.errorsBtn.classList.toggle('has-errors', count > 0);\n
devPreviewDom.consoleEl.classList.toggle('open', Boolean(pv.errorsOpen));\n
devPreviewDom.sendErrBtn.disabled = count === 0;\n
devPreviewDom.clearErrBtn.disabled = count === 0;\n\n
devPreviewDom.consoleList.innerHTML = '';\n if (count === 0) {\n
devPreviewDom.consoleList.innerHTML = '<div class=\"dev-pv-console-empty\">No
runtime errors captured</div>';\n return;\n }\n\n pv.errors.forEach((err, idx)
=> {\n const item = document.createElement('div');\n item.className =
'dev-pv-err-item';\n const loc = err.line ? `app.js:${err.line}${err.col ?
`:${err.col}` : ''}` : err.kind;\n item.innerHTML = `\n <div
class=\"dev-pv-err-meta\">\n <span>#${idx + 1} · ${escapeHtml(err.kind)} ·
${escapeHtml(loc)}</span>\n <span>${escapeHtml(err.time)}</span>\n </div>\n <div
class=\"dev-pv-err-msg\">${escapeHtml(err.message)}</div>\n ${err.stack ? `<div
class=\"dev-pv-err-stack\">${escapeHtml(err.stack)}</div>` : ''}\n `;\n
devPreviewDom.consoleList.appendChild(item);\n });\n }\n\n function
sendPreviewErrorsToAI() {\n const errs = state.devTools.preview.errors || [];\n
if (errs.length === 0) return;\n\n const lines = [\n 'Runtime errors captured in
Live Preview sandbox (fix these in the active file):',\n ''\n ];\n
errs.slice(0, 12).forEach((e, idx) => {\n const loc = e.line ? ` (line
${e.line}${e.col ? `:${e.col}` : ''})` : '';\n lines.push(`${idx + 1}.
[${e.kind}]${loc}: ${e.message}`);\n if (e.stack) {\n const shortStack =
e.stack.split('\\n').slice(0, 4).join('\\n');\n lines.push(shortStack);\n }\n
});\n\n closeDevPreview();\n closeDrawer();\n const report =
lines.join('\\n').trim();\n const existing = chatInput.value.trim();\n
chatInput.value = existing ? `${existing}\\n\\n${report}` : report;\n
updateComposerLayout();\n syncSendButton();\n chatInput.focus();\n
showToast(`Added ${errs.length} preview error(s) to input`);\n }\n\n function
openPreviewPushPicker() {\n const hasHtml = Boolean(state.devTools.files.html &&
state.devTools.files.html.file);\n const hasJs = Boolean(state.devTools.files.js
&& state.devTools.files.js.file);\n if (!hasHtml && !hasJs) {\n showToast('No
local files loaded to push');\n return;\n }\n if (hasHtml && !hasJs) {\n
requestPushSlotToGithub('html');\n return;\n }\n if (hasJs && !hasHtml) {\n
requestPushSlotToGithub('js');\n return;\n }\n\n // Both slots loaded: show
clean stacked chooser modal\n ensureDevConfirmModal();\n devConfirmPendingCb =
null;\n const card = devConfirmModalEl.querySelector('.dev-modal-card');\n const
titleEl = card.querySelector('#devModalTitle');\n const descEl =
card.querySelector('#devModalDesc');\n const actionsEl =
card.querySelector('.dev-modal-actions');\n\n titleEl.textContent = 'Push to
GitHub';\n descEl.innerHTML = 'Выбери, какой файл запушить в репозиторий:';\n
actionsEl.classList.add('is-stacked');\n actionsEl.innerHTML = `\n <button
type=\"button\" class=\"dev-modal-btn is-confirm\" id=\"devPickPushJsBtn\">Push
app.js (${escapeHtml(state.devTools.files.js.file.name)})</button>\n <button
type=\"button\" class=\"dev-modal-btn is-confirm\"
id=\"devPickPushHtmlBtn\">Push index.html
(${escapeHtml(state.devTools.files.html.file.name)})</button>\n <button
type=\"button\" class=\"dev-modal-btn is-cancel\"
id=\"devPickCancelBtn\">Cancel</button>\n `;\n\n
actionsEl.querySelector('#devPickPushJsBtn').addEventListener('click', () => {\n
closeDevConfirmModal();\n requestPushSlotToGithub('js');\n });\n
actionsEl.querySelector('#devPickPushHtmlBtn').addEventListener('click', () =>
{\n closeDevConfirmModal();\n requestPushSlotToGithub('html');\n });\n
actionsEl.querySelector('#devPickCancelBtn').addEventListener('click', () => {\n
closeDevConfirmModal();\n });\n\n devConfirmModalEl.classList.add('open');\n
}\n\n function ensureDevPreviewOverlay() {\n if (devPreviewDom) return;\n\n
const el = document.createElement('div');\n el.className =
'dev-preview-overlay';\n el.id = 'devPreviewOverlay';\n el.setAttribute('role',
'dialog');\n el.setAttribute('aria-label', 'Live Preview Sandbox');\n
el.innerHTML = `\n <div class=\"dev-preview-bar\">\n <div
class=\"dev-preview-bar-left\">\n <button type=\"button\" class=\"dev-pv-btn\"
id=\"devPvCloseBtn\">Close</button>\n <span class=\"dev-pv-tag\"
id=\"devPvTag\">Preview</span>\n </div>\n <div
class=\"dev-preview-bar-right\">\n <button type=\"button\" class=\"dev-pv-btn\"
id=\"devPvErrorsBtn\">Errors (0)</button>\n <button type=\"button\"
class=\"dev-pv-btn is-icon\" id=\"devPvReloadBtn\" aria-label=\"Reload Preview\"
title=\"Reload\">↻</button>\n <button type=\"button\" class=\"dev-pv-btn
is-primary\" id=\"devPvPushBtn\">Push</button>\n </div>\n </div>\n <div
class=\"dev-preview-stage\">\n <div class=\"dev-preview-console\"
id=\"devPvConsole\">\n <div class=\"dev-pv-console-head\">\n <span
class=\"dev-pv-console-title\">Preview Console · Isolated DB</span>\n <div
class=\"dev-pv-console-actions\">\n <button type=\"button\"
class=\"dev-pv-console-btn is-send\" id=\"devPvSendErrBtn\" disabled>Send to
AI</button>\n <button type=\"button\" class=\"dev-pv-console-btn\"
id=\"devPvClearErrBtn\" disabled>Clear</button>\n <button type=\"button\"
class=\"dev-pv-console-btn\" id=\"devPvResetDbBtn\">Reset DB</button>\n </div>\n
</div>\n <div class=\"dev-pv-console-list\" id=\"devPvConsoleList\"></div>\n
</div>\n <iframe\n class=\"dev-preview-iframe\"\n id=\"devPvIframe\"\n
title=\"Live Local Preview\"\n allow=\"microphone; autoplay; clipboard-write\"\n
></iframe>\n </div>\n `;\n document.body.appendChild(el);\n\n devPreviewDom =
{\n overlay: el,\n closeBtn: el.querySelector('#devPvCloseBtn'),\n tagEl:
el.querySelector('#devPvTag'),\n errorsBtn:
el.querySelector('#devPvErrorsBtn'),\n reloadBtn:
el.querySelector('#devPvReloadBtn'),\n pushBtn:
el.querySelector('#devPvPushBtn'),\n consoleEl:
el.querySelector('#devPvConsole'),\n consoleList:
el.querySelector('#devPvConsoleList'),\n sendErrBtn:
el.querySelector('#devPvSendErrBtn'),\n clearErrBtn:
el.querySelector('#devPvClearErrBtn'),\n resetDbBtn:
el.querySelector('#devPvResetDbBtn'),\n iframe:
el.querySelector('#devPvIframe')\n };\n\n
devPreviewDom.closeBtn.addEventListener('click', () => closeDevPreview());\n
devPreviewDom.errorsBtn.addEventListener('click', () => {\n
state.devTools.preview.errorsOpen = !state.devTools.preview.errorsOpen;\n
renderPreviewErrorsUI();\n });\n
devPreviewDom.reloadBtn.addEventListener('click', () => {\n
reloadDevPreviewIframe();\n });\n
devPreviewDom.pushBtn.addEventListener('click', () => {\n
openPreviewPushPicker();\n });\n
devPreviewDom.sendErrBtn.addEventListener('click', () => {\n
sendPreviewErrorsToAI();\n });\n
devPreviewDom.clearErrBtn.addEventListener('click', () => {\n
state.devTools.preview.errors = [];\n renderPreviewErrorsUI();\n });\n
devPreviewDom.resetDbBtn.addEventListener('click', async () => {\n
devPreviewDom.iframe.removeAttribute('srcdoc');\n revokePreviewBlobUrl();\n
await deletePreviewDB();\n showToast('Preview DB cleared');\n
reloadDevPreviewIframe();\n });\n\n if (!devPreviewMsgListenerBound) {\n
devPreviewMsgListenerBound = true;\n window.addEventListener('message', (ev) =>
{\n const data = ev && ev.data;\n if (!data || data.type !==
'__DEV_PREVIEW_ERR__') return;\n const pv = state.devTools.preview;\n if
(!pv.open || !pv.token || data.token !== pv.token) return;\n pv.errors.push({\n
kind: String(data.kind || 'Error'),\n message: String(data.message || 'Unknown
error'),\n line: Number(data.line) || 0,\n col: Number(data.col) || 0,\n stack:
String(data.stack || ''),\n time: formatHHMMSS(new Date())\n });\n if
(pv.errors.length > 50) pv.errors.shift();\n renderPreviewErrorsUI();\n });\n
}\n }\n\n function isDevPreviewOpen() {\n return Boolean(state.devTools.preview
&& state.devTools.preview.open);\n }\n\n async function reloadDevPreviewIframe()
{\n ensureDevPreviewOverlay();\n const pv = state.devTools.preview;\n pv.errors
= [];\n pv.errorsOpen = false;\n pv.token = 'pv-' + Date.now() + '-' +
Math.floor(Math.random() * 100000);\n renderPreviewErrorsUI();\n\n try {\n const
{ htmlText, jsText, tagLabel } = await resolvePreviewSources();\n if (!pv.open)
return;\n devPreviewDom.tagEl.textContent = tagLabel;\n\n await
syncApiKeysToPreviewDB();\n if (!pv.open) return;\n\n const srcdoc =
assemblePreviewSrcdoc(htmlText, jsText, pv.token);\n
devPreviewDom.iframe.removeAttribute('src');\n devPreviewDom.iframe.srcdoc =
srcdoc;\n } catch (err) {\n const msg = err && err.message ? err.message :
'Failed to launch Preview';\n pv.errors.push({\n kind: 'Preview',\n message:
msg,\n line: 0,\n col: 0,\n stack: '',\n time: formatHHMMSS(new Date())\n });\n
pv.errorsOpen = true;\n renderPreviewErrorsUI();\n showToast(msg);\n }\n }\n\n
async function openDevPreview() {\n if (window.__IS_DEV_PREVIEW__) {\n
showToast('Already running inside Live Preview');\n return;\n }\n if
(state.micState !== 'idle') return;\n\n closePopover();\n closeContextMenu();\n
setBottomPanel(null);\n stopActivePlayback();\n if (document.activeElement &&
document.activeElement.blur) {\n document.activeElement.blur();\n }\n\n
ensureDevPreviewOverlay();\n state.devTools.preview.open = true;\n
devPreviewDom.overlay.classList.add('open');\n await reloadDevPreviewIframe();\n
}\n\n function closeDevPreview() {\n const pv = state.devTools.preview;\n
pv.open = false;\n pv.errorsOpen = false;\n pv.token = '';\n if (devPreviewDom)
{\n devPreviewDom.overlay.classList.remove('open');\n
devPreviewDom.consoleEl.classList.remove('open');\n
devPreviewDom.iframe.removeAttribute('srcdoc');\n devPreviewDom.iframe.src =
'about:blank';\n }\n revokePreviewBlobUrl();\n }\n\n /* ---- Drawer UI Sync &
Construction ---- */\n function syncDevToolsDisabledState() {\n if
(!devToolsDom) return;\n const locked = state.micState !== 'idle';\n const
devOff = !state.devTools.patchMode;\n const bodyLocked = locked || devOff;\n\n
if (devToolsDom.toggleBtn) devToolsDom.toggleBtn.disabled = locked;\n if
(devToolsDom.accBtn) devToolsDom.accBtn.classList.toggle('is-dev-off',
devOff);\n if (devToolsDom.toolsBody)
devToolsDom.toolsBody.classList.toggle('is-dev-disabled', devOff);\n\n const
anySlotLoaded = Boolean(\n (state.devTools.files.html &&
state.devTools.files.html.file) ||\n (state.devTools.files.js &&
state.devTools.files.js.file)\n );\n if (devToolsDom.previewLaunchBtn)
devToolsDom.previewLaunchBtn.disabled = bodyLocked || !anySlotLoaded;\n if
(devToolsDom.previewKeysBtn) devToolsDom.previewKeysBtn.disabled = bodyLocked;\n
['html', 'js'].forEach((sk) => {\n const sDom = devToolsDom.slots[sk];\n const
hasFile = Boolean(state.devTools.files[sk].file);\n const job =
state.devTools.pushJobs[sk];\n const busy = job && (job.phase === 'uploading' ||
job.phase === 'queued' || job.phase === 'building');\n if (sDom.inAiBtn)
sDom.inAiBtn.disabled = bodyLocked;\n if (sDom.uploadBtn)
sDom.uploadBtn.disabled = bodyLocked;\n if (sDom.downloadBtn)
sDom.downloadBtn.disabled = bodyLocked || !hasFile;\n if (sDom.backupBtn)
sDom.backupBtn.disabled = bodyLocked || !hasFile;\n if (sDom.deleteBtn)
sDom.deleteBtn.disabled = bodyLocked || !hasFile;\n if (sDom.pushBtn)
sDom.pushBtn.disabled = bodyLocked || !hasFile || busy;\n });\n\n if
(devToolsDom.ghTrigger) devToolsDom.ghTrigger.disabled = bodyLocked;\n if
(devToolsDom.ghTokenInput) devToolsDom.ghTokenInput.disabled = bodyLocked;\n if
(devToolsDom.ghTokenEyeBtn) devToolsDom.ghTokenEyeBtn.disabled = bodyLocked;\n
if (devToolsDom.ghRepoInput) devToolsDom.ghRepoInput.disabled = bodyLocked;\n if
(devToolsDom.ghBranchInput) devToolsDom.ghBranchInput.disabled = bodyLocked;\n\n
if (devToolsDom.backupsList) {\n
devToolsDom.backupsList.querySelectorAll('button').forEach((b) => {\n if
(b.dataset.bkpPushSlot) {\n const j =
state.devTools.pushJobs[b.dataset.bkpPushSlot];\n const busy = j && (j.phase ===
'uploading' || j.phase === 'queued' || j.phase === 'building');\n b.disabled =
bodyLocked || Boolean(busy);\n } else {\n b.disabled = bodyLocked;\n }\n });\n
}\n }\n\n function renderDevToolsUI() {\n ensureDevToolsAccordion();\n if
(!devToolsDom) return;\n\n const dt = state.devTools;\n const ctx =
getActiveDevContextState();\n\n // Sync accordion open states\n
devToolsDom.accBtn.classList.toggle('open', Boolean(dt.accordionOpen));\n
devToolsDom.accCollapse.classList.toggle('open', Boolean(dt.accordionOpen));\n
devToolsDom.accBtn.setAttribute('aria-expanded',
String(Boolean(dt.accordionOpen)));\n\n
devToolsDom.ghTrigger.classList.toggle('open', Boolean(dt.ghAccordionOpen));\n
devToolsDom.ghCollapse.classList.toggle('open', Boolean(dt.ghAccordionOpen));\n
devToolsDom.ghTrigger.setAttribute('aria-expanded',
String(Boolean(dt.ghAccordionOpen)));\n\n if (devToolsDom.hdrBadge) {\n let
badgeText = '';\n if (dt.patchMode) {\n if (ctx.htmlFile && ctx.jsFile)
badgeText = 'HTML+JS';\n else if (ctx.jsFile) badgeText = 'JS';\n else if
(ctx.htmlFile) badgeText = 'HTML';\n else badgeText = 'NO FILES';\n }\n
devToolsDom.hdrBadge.textContent = badgeText;\n
devToolsDom.hdrBadge.classList.toggle('visible', Boolean(dt.patchMode));\n
devToolsDom.hdrBadge.classList.toggle('is-live', ctx.enabled);\n }\n\n if
(devToolsDom.toggleBtn) {\n devToolsDom.toggleBtn.classList.toggle('is-on',
Boolean(dt.patchMode));\n devToolsDom.toggleBtn.setAttribute('aria-checked',
String(Boolean(dt.patchMode)));\n }\n\n if (devToolsDom.previewKeysBtn) {\n
const skOn = Boolean(dt.previewSyncKeys);\n
devToolsDom.previewKeysBtn.classList.toggle('is-on', skOn);\n
devToolsDom.previewKeysBtn.setAttribute('aria-pressed', String(skOn));\n
devToolsDom.previewKeysBtn.textContent = skOn ? 'Keys ✓' : 'Keys';\n }\n\n //
Render both slots (index.html & app.js)\n ['html', 'js'].forEach((sk) => {\n
const slotObj = dt.files[sk];\n const sDom = devToolsDom.slots[sk];\n const af =
slotObj && slotObj.file;\n const hasFile = Boolean(af && typeof af.content ===
'string');\n\n if (hasFile) {\n sDom.fileNameEl.textContent = af.name;\n
sDom.fileNameEl.classList.remove('is-empty');\n sDom.fileSizeEl.textContent =
`${formatDevFileSizeKB(af.content)} → ${slotObj.targetPath}`;\n } else {\n
sDom.fileNameEl.textContent = 'No file loaded';\n
sDom.fileNameEl.classList.add('is-empty');\n sDom.fileSizeEl.textContent =
`target: ${slotObj.targetPath}`;\n }\n\n sDom.inAiBtn.classList.toggle('is-on',
Boolean(slotObj.inAi));\n sDom.inAiBtn.setAttribute('aria-pressed',
String(Boolean(slotObj.inAi)));\n sDom.inAiBtn.textContent = slotObj.inAi ? 'In
AI ✓' : 'In AI';\n });\n\n if (devToolsDom.domMapHint) {\n
devToolsDom.domMapHint.classList.toggle('visible',
Boolean(ctx.includeDomMap));\n }\n\n // GitHub fields sync\n const ghCfg =
parseGithubRepoConfig();\n const ghReady = !ghCfg.error;\n if
(devToolsDom.ghStatusPill) {\n devToolsDom.ghStatusPill.textContent = ghReady ?
ghCfg.fullRepo : 'Setup';\n
devToolsDom.ghStatusPill.classList.toggle('is-ready', ghReady);\n }\n if
(devToolsDom.ghTokenInput && document.activeElement !==
devToolsDom.ghTokenInput) {\n devToolsDom.ghTokenInput.value = dt.github.token
|| '';\n }\n if (devToolsDom.ghRepoInput && document.activeElement !==
devToolsDom.ghRepoInput) {\n devToolsDom.ghRepoInput.value = dt.github.repo ||
'';\n }\n if (devToolsDom.ghBranchInput && document.activeElement !==
devToolsDom.ghBranchInput) {\n devToolsDom.ghBranchInput.value =
dt.github.branch || 'main';\n }\n\n // Backups list\n if
(devToolsDom.backupsList) {\n devToolsDom.backupsList.innerHTML = '';\n const
backups = Array.isArray(dt.backups) ? dt.backups : [];\n if (backups.length
=== 0) {\n devToolsDom.backupsList.innerHTML = '<div
class=\"dev-backups-empty\">No backups</div>';\n } else {\n
backups.forEach((bkp) => {\n const bSlot = bkp.slot === 'html' ? 'html' :
'js';\n const row = document.createElement('div');\n row.className =
'dev-backup-row';\n\n const top = document.createElement('div');\n top.className
= 'dev-backup-top';\n top.innerHTML = `\n <span class=\"dev-slot-badge\">${bSlot
=== 'html' ? 'HTML' : 'JS'}</span>\n <div class=\"dev-backup-meta\">\n <span
class=\"dev-backup-name\">${escapeHtml(bkp.name)}</span>\n <span
class=\"dev-backup-time\">${escapeHtml(bkp.time)} ·
${escapeHtml(formatDevFileSizeKB(bkp.content))}</span>\n </div>\n `;\n\n const
acts = document.createElement('div');\n acts.className =
'dev-backup-actions';\n\n const restoreBtn = document.createElement('button');\n
restoreBtn.type = 'button';\n restoreBtn.className = 'dev-mini-btn';\n
restoreBtn.textContent = 'Restore';\n restoreBtn.addEventListener('click', async
() => {\n if (state.micState !== 'idle' || !state.devTools.patchMode) return;\n
state.devTools.files[bSlot].file = {\n name: bkp.name,\n content: bkp.content,\n
updatedAt: Date.now()\n };\n if (state.devTools.pushJobs[bSlot].phase === 'live'
|| state.devTools.pushJobs[bSlot].phase === 'error') {\n
resetPushJobState(bSlot);\n }\n await persistDevFiles();\n renderDevToolsUI();\n
showToast(`Restored ${bSlot.toUpperCase()}: ${bkp.name} (${bkp.time})`);\n
});\n\n const pushBkpBtn = document.createElement('button');\n pushBkpBtn.type =
'button';\n pushBkpBtn.className = 'dev-mini-btn';\n
pushBkpBtn.dataset.bkpPushId = bkp.id;\n pushBkpBtn.dataset.bkpPushSlot =
bSlot;\n pushBkpBtn.textContent = 'Push';\n pushBkpBtn.addEventListener('click',
() => {\n if (state.micState !== 'idle' || !state.devTools.patchMode) return;\n
requestPushBackupToGithub(bkp);\n });\n\n const delBtn =
document.createElement('button');\n delBtn.type = 'button';\n delBtn.className =
'dev-mini-btn is-danger';\n delBtn.textContent = 'Delete';\n
delBtn.addEventListener('click', async () => {\n if (state.micState !== 'idle'
|| !state.devTools.patchMode) return;\n state.devTools.backups =
(state.devTools.backups || []).filter((item) => item.id !== bkp.id);\n await
persistDevBackups();\n renderDevToolsUI();\n showToast('Backup deleted');\n
});\n\n acts.appendChild(restoreBtn);\n acts.appendChild(pushBkpBtn);\n
acts.appendChild(delBtn);\n row.appendChild(top);\n row.appendChild(acts);\n
devToolsDom.backupsList.appendChild(row);\n });\n }\n }\n\n
syncAllPushStatusUI();\n syncDevToolsDisabledState();\n }\n\n function
buildDevSlotCardHtml(slotKey, badgeText) {\n return `\n <div
class=\"dev-file-card\" data-dev-slot-card=\"${slotKey}\">\n <div
class=\"dev-slot-head\">\n <div class=\"dev-slot-title-wrap\">\n <span
class=\"dev-slot-badge\">${badgeText}</span>\n <div class=\"dev-file-meta\">\n
<span class=\"dev-file-name is-empty\" id=\"devFileName_${slotKey}\">No file
loaded</span>\n <span class=\"dev-file-size\"
id=\"devFileSize_${slotKey}\"></span>\n </div>\n </div>\n <button
class=\"dev-inai-pill is-on\" id=\"devInAi_${slotKey}\" type=\"button\"
aria-pressed=\"true\">In AI ✓</button>\n </div>\n ${slotKey === 'html' ? '<div
class=\"dev-dommap-hint\" id=\"devDomMapHint\">HTML excluded · lightweight DOM
map auto-sent to AI</div>' : ''}\n <div class=\"dev-btn-row-2\">\n <button
class=\"dev-btn is-primary\" id=\"devUpload_${slotKey}\"
type=\"button\">Upload</button>\n <button class=\"dev-btn\"
id=\"devPush_${slotKey}\" type=\"button\">Push</button>\n </div>\n <div
class=\"dev-btn-row-3\">\n <button class=\"dev-btn\"
id=\"devDownload_${slotKey}\" type=\"button\">Download</button>\n <button
class=\"dev-btn\" id=\"devBackup_${slotKey}\" type=\"button\">Backup</button>\n
<button class=\"dev-btn is-danger\" id=\"devDelete_${slotKey}\"
type=\"button\">Delete</button>\n </div>\n <div class=\"dev-push-detail\"
id=\"devPushDetail_${slotKey}\"></div>\n </div>\n `;\n }\n\n function
ensureDevToolsAccordion() {\n if (devToolsDom) return;\n const balanceCard =
balanceAccordionBtn ? balanceAccordionBtn.closest('.drawer-section-card') :
null;\n const drawerContent = drawer ? drawer.querySelector('.drawer-content') :
null;\n if (!drawerContent) return;\n\n devFileInput =
document.createElement('input');\n devFileInput.type = 'file';\n devFileInput.id
= 'devToolsFileInput';\n devFileInput.accept =
'.js,.html,text/javascript,application/javascript,text/html';\n
devFileInput.style.display = 'none';\n appShell.appendChild(devFileInput);\n\n
devFileInput.addEventListener('change', async () => {\n const file =
devFileInput.files && devFileInput.files[0];\n devFileInput.value = '';\n if
(!file) return;\n const fname = String(file.name || '').trim();\n const
targetSlot = devUploadTargetSlot === 'html' ? 'html' : 'js';\n\n if (targetSlot
=== 'html' && !/\\.html?$/i.test(fname)) {\n showToast('HTML slot accepts .html
files');\n return;\n }\n if (targetSlot === 'js' && !/\\.js$/i.test(fname)) {\n
showToast('JS slot accepts .js files');\n return;\n }\n try {\n const content =
await file.text();\n state.devTools.files[targetSlot].file = {\n name: fname,\n
content,\n updatedAt: Date.now()\n };\n if
(state.devTools.pushJobs[targetSlot].phase === 'live' ||
state.devTools.pushJobs[targetSlot].phase === 'error') {\n
resetPushJobState(targetSlot);\n }\n await persistDevFiles();\n
renderDevToolsUI();\n showToast(`Loaded ${targetSlot.toUpperCase()}: ${fname}
(${formatDevFileSizeKB(content)})`);\n } catch (_) {\n showToast(`Failed to read
${fname}`);\n }\n });\n\n const card = document.createElement('div');\n
card.className = 'drawer-section-card';\n card.id = 'devToolsSectionCard';\n
card.innerHTML = `\n <div class=\"accordion-trigger dev-acc-head\"
id=\"devAccordionBtn\" role=\"button\" tabindex=\"0\" aria-expanded=\"false\">\n
<span class=\"dev-acc-title-wrap\">\n <span
class=\"dev-acc-title-text\">Developer Tools</span>\n <span
class=\"dev-hdr-badge\" id=\"devHdrBadge\"></span>\n </span>\n <span
class=\"accordion-trigger-right\">\n <button class=\"dev-hdr-check-btn\"
id=\"devPatchModeToggle\" type=\"button\" role=\"checkbox\"
aria-checked=\"false\" aria-label=\"Dev Patch Mode\">\n <span
class=\"dev-hdr-check-box\">\n <svg viewBox=\"0 0 24 24\"><polyline
points=\"20 6 9 17 4 12\"></polyline></svg>\n </span>\n </button>\n <svg
class=\"chev\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\"
stroke-width=\"2.1\" stroke-linecap=\"round\"
stroke-linejoin=\"round\"><polyline
points=\"6 9 12 15 18 9\"></polyline></svg>\n </span>\n </div>\n <div
class=\"accordion-collapse\" id=\"devAccordionCollapse\">\n <div
class=\"accordion-inner\">\n <div class=\"dev-tools-body\"
id=\"devToolsBody\">\n\n <div class=\"dev-preview-launch-row\">\n <button
class=\"dev-preview-launch-btn\" id=\"devPreviewLaunchBtn\" type=\"button\">\n
<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><polygon
points=\"6 4 20 12 6 20 6 4\"></polygon></svg>\n <span>Live Preview</span>\n
</button>\n <button class=\"dev-keys-pill is-on\" id=\"devPreviewKeysBtn\"
type=\"button\" aria-pressed=\"true\" title=\"Копировать API ключи в
изолированную базу превью\">Keys ✓</button>\n </div>\n\n
${buildDevSlotCardHtml('html', 'HTML')}\n ${buildDevSlotCardHtml('js',
'JS')}\n\n <div class=\"dev-gh-card\">\n <button class=\"dev-gh-trigger\"
id=\"devGhAccordionBtn\" type=\"button\" aria-expanded=\"false\">\n <span>GitHub
Deploy</span>\n <span class=\"accordion-trigger-right\">\n <span
class=\"dev-gh-status-pill\" id=\"devGhStatusPill\">Setup</span>\n <svg
class=\"chev\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\"
stroke-width=\"2.1\" stroke-linecap=\"round\"
stroke-linejoin=\"round\"><polyline
points=\"6 9 12 15 18 9\"></polyline></svg>\n </span>\n </button>\n <div
class=\"accordion-collapse\" id=\"devGhAccordionCollapse\">\n <div
class=\"accordion-inner\">\n <div class=\"dev-gh-body\">\n <div
class=\"field-group\">\n <label class=\"field-label\"
for=\"devGhTokenInput\">Fine-grained Token</label>\n <div
class=\"input-wrap\">\n <input type=\"password\" id=\"devGhTokenInput\"
placeholder=\"github_pat_...\" autocomplete=\"off\">\n <button class=\"eye-btn\"
id=\"devGhTokenEyeBtn\" type=\"button\" aria-label=\"Показать GitHub Token\">\n
<svg width=\"16\" height=\"16\" viewBox=\"0 0 24 24\" fill=\"none\"
stroke=\"currentColor\" stroke-width=\"1.8\"><path
d=\"M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z\"></path><circle cx=\"12\"
cy=\"12\" r=\"3\"></circle></svg>\n </button>\n </div>\n </div>\n <div
class=\"field-group\">\n <label class=\"field-label\"
for=\"devGhRepoInput\">Repository (owner/repo)</label>\n <div
class=\"input-wrap\">\n <input type=\"text\" id=\"devGhRepoInput\"
placeholder=\"username/my-repo\" autocomplete=\"off\" autocorrect=\"off\"
autocapitalize=\"off\" spellcheck=\"false\">\n </div>\n </div>\n <div
class=\"field-group\">\n <label class=\"field-label\"
for=\"devGhBranchInput\">Branch</label>\n <div class=\"input-wrap\">\n <input
type=\"text\" id=\"devGhBranchInput\" placeholder=\"main\" autocomplete=\"off\"
autocorrect=\"off\" autocapitalize=\"off\" spellcheck=\"false\">\n </div>\n
</div>\n </div>\n </div>\n </div>\n </div>\n\n <div
class=\"dev-backups-wrap\">\n <div class=\"dev-backups-title\">Backups</div>\n
<div class=\"dev-backups-list\" id=\"devBackupsList\"></div>\n </div>\n </div>\n
</div>\n </div>\n `;\n\n if (balanceCard && balanceCard.parentNode ===
drawerContent) {\n balanceCard.insertAdjacentElement('afterend', card);\n } else
{\n const chatSec = drawerContent.querySelector('.chat-list-section');\n if
(chatSec) drawerContent.insertBefore(card, chatSec);\n else
drawerContent.appendChild(card);\n }\n\n const bindSlotDom = (sk) => ({\n
fileNameEl: card.querySelector(`#devFileName_${sk}`),\n fileSizeEl:
card.querySelector(`#devFileSize_${sk}`),\n inAiBtn:
card.querySelector(`#devInAi_${sk}`),\n uploadBtn:
card.querySelector(`#devUpload_${sk}`),\n pushBtn:
card.querySelector(`#devPush_${sk}`),\n downloadBtn:
card.querySelector(`#devDownload_${sk}`),\n backupBtn:
card.querySelector(`#devBackup_${sk}`),\n deleteBtn:
card.querySelector(`#devDelete_${sk}`),\n pushDetail:
card.querySelector(`#devPushDetail_${sk}`)\n });\n\n devToolsDom = {\n card,\n
accBtn: card.querySelector('#devAccordionBtn'),\n accCollapse:
card.querySelector('#devAccordionCollapse'),\n toolsBody:
card.querySelector('#devToolsBody'),\n hdrBadge:
card.querySelector('#devHdrBadge'),\n toggleBtn:
card.querySelector('#devPatchModeToggle'),\n previewLaunchBtn:
card.querySelector('#devPreviewLaunchBtn'),\n previewKeysBtn:
card.querySelector('#devPreviewKeysBtn'),\n domMapHint:
card.querySelector('#devDomMapHint'),\n slots: {\n html: bindSlotDom('html'),\n
js: bindSlotDom('js')\n },\n ghTrigger:
card.querySelector('#devGhAccordionBtn'),\n ghCollapse:
card.querySelector('#devGhAccordionCollapse'),\n ghStatusPill:
card.querySelector('#devGhStatusPill'),\n ghTokenInput:
card.querySelector('#devGhTokenInput'),\n ghTokenEyeBtn:
card.querySelector('#devGhTokenEyeBtn'),\n ghRepoInput:
card.querySelector('#devGhRepoInput'),\n ghBranchInput:
card.querySelector('#devGhBranchInput'),\n backupsList:
card.querySelector('#devBackupsList')\n };\n\n
devToolsDom.accBtn.addEventListener('click', (e) => {\n if (state.micState !==
'idle') return;\n if (e.target && e.target.closest &&
e.target.closest('#devPatchModeToggle')) return;\n state.devTools.accordionOpen
= !state.devTools.accordionOpen;\n renderDevToolsUI();\n });\n\n
devToolsDom.accBtn.addEventListener('keydown', (e) => {\n if (state.micState !==
'idle' || e.target !== devToolsDom.accBtn) return;\n if (e.key === 'Enter' ||
e.key === ' ') {\n e.preventDefault();\n state.devTools.accordionOpen =
!state.devTools.accordionOpen;\n renderDevToolsUI();\n }\n });\n\n
devToolsDom.ghTrigger.addEventListener('click', () => {\n if (state.micState !==
'idle' || !state.devTools.patchMode) return;\n state.devTools.ghAccordionOpen =
!state.devTools.ghAccordionOpen;\n renderDevToolsUI();\n });\n\n
devToolsDom.toggleBtn.addEventListener('click', (e) => {\n
e.stopPropagation();\n if (state.micState !== 'idle') return;\n
state.devTools.patchMode = !state.devTools.patchMode;\n persistSettings(true);\n
renderDevToolsUI();\n const ctx = getActiveDevContextState();\n if
(state.devTools.patchMode && !ctx.enabled) {\n showToast('Dev Patch Mode ON ·
upload & enable a file');\n } else {\n showToast(state.devTools.patchMode ? 'Dev
Patch Mode ON' : 'Dev Patch Mode OFF');\n }\n });\n\n
devToolsDom.previewLaunchBtn.addEventListener('click', () => {\n if
(state.micState !== 'idle' || !state.devTools.patchMode) return;\n
openDevPreview();\n });\n\n devToolsDom.previewKeysBtn.addEventListener('click',
() => {\n if (state.micState !== 'idle' || !state.devTools.patchMode) return;\n
state.devTools.previewSyncKeys = !state.devTools.previewSyncKeys;\n
persistSettings(true);\n renderDevToolsUI();\n
showToast(state.devTools.previewSyncKeys ? 'API keys will sync to Preview DB' :
'Preview DB runs without API keys');\n });\n\n ['html', 'js'].forEach((sk) =>
{\n const sDom = devToolsDom.slots[sk];\n\n
sDom.inAiBtn.addEventListener('click', async () => {\n if (state.micState !==
'idle' || !state.devTools.patchMode) return;\n state.devTools.files[sk].inAi =
!state.devTools.files[sk].inAi;\n await persistDevFiles();\n
renderDevToolsUI();\n });\n\n sDom.uploadBtn.addEventListener('click', () => {\n
if (state.micState !== 'idle' || !state.devTools.patchMode) return;\n
devUploadTargetSlot = sk;\n devFileInput.accept = sk === 'html'\n ?
'.html,.htm,text/html'\n : '.js,text/javascript,application/javascript';\n
devFileInput.value = '';\n devFileInput.click();\n });\n\n
sDom.pushBtn.addEventListener('click', () => {\n if (state.micState !== 'idle'
|| !state.devTools.patchMode) return;\n requestPushSlotToGithub(sk);\n });\n\n
sDom.downloadBtn.addEventListener('click', () => {\n if (state.micState !==
'idle' || !state.devTools.patchMode) return;\n downloadDevSlotFile(sk);\n
});\n\n sDom.backupBtn.addEventListener('click', async () => {\n if
(state.micState !== 'idle' || !state.devTools.patchMode) return;\n const af =
state.devTools.files[sk].file;\n if (!af || typeof af.content !== 'string')
return;\n const bkp = {\n id: 'bkp-' + Date.now() + '-' +
Math.floor(Math.random() * 10000),\n slot: sk,\n name: af.name,\n content:
af.content,\n time: formatHHMMSS(new Date())\n };\n
state.devTools.backups.unshift(bkp);\n await persistDevBackups();\n
renderDevToolsUI();\n showToast(`Backup ${sk.toUpperCase()} saved
(${bkp.time})`);\n });\n\n sDom.deleteBtn.addEventListener('click', async () =>
{\n if (state.micState !== 'idle' || !state.devTools.patchMode) return;\n const
af = state.devTools.files[sk].file;\n if (!af) return;\n const oldName =
af.name;\n state.devTools.files[sk].file = null;\n resetPushJobState(sk);\n
await persistDevFiles();\n renderDevToolsUI();\n showToast(`Deleted:
${oldName}`);\n });\n });\n\n
devToolsDom.ghTokenEyeBtn.addEventListener('click', () => {\n if (state.micState
!== 'idle') return;\n devToolsDom.ghTokenInput.type =
devToolsDom.ghTokenInput.type === 'password' ? 'text' : 'password';\n });\n\n
const bindGhField = (inputEl, fieldKey, fallback = '') => {\n
inputEl.addEventListener('input', () => {\n state.devTools.github[fieldKey] =
inputEl.value.trim() || fallback;\n persistDevGithub(false);\n const cfg =
parseGithubRepoConfig();\n if (devToolsDom.ghStatusPill) {\n
devToolsDom.ghStatusPill.textContent = cfg.error ? 'Setup' : cfg.fullRepo;\n
devToolsDom.ghStatusPill.classList.toggle('is-ready', !cfg.error);\n }\n });\n
inputEl.addEventListener('change', () => {\n state.devTools.github[fieldKey] =
inputEl.value.trim() || fallback;\n persistDevGithub(true);\n
renderDevToolsUI();\n });\n inputEl.addEventListener('blur', () => {\n
state.devTools.github[fieldKey] = inputEl.value.trim() || fallback;\n
persistDevGithub(true);\n renderDevToolsUI();\n });\n };\n\n
bindGhField(devToolsDom.ghTokenInput, 'token', '');\n
bindGhField(devToolsDom.ghRepoInput, 'repo', '');\n
bindGhField(devToolsDom.ghBranchInput, 'branch', 'main');\n }\n\n /*
=========================================================================\n
ASYNC INITIALIZATION (HYDRATE INDEXEDDB -> RENDER -> FETCH MODELS)\n
========================================================================= */\n
async function hydrateFromIndexedDB() {\n // 1. Load per-model capability
overrides & cached Gemini models (fast boot)\n const capsOvRec = await
idbGet('kv', 'modelCapsOverrides');\n if (capsOvRec && capsOvRec.value && typeof
capsOvRec.value === 'object') {\n state.modelCapsOverrides = capsOvRec.value;\n
}\n const cachedModelsRec = await idbGet('kv', 'cachedGeminiModels');\n if
(cachedModelsRec && cachedModelsRec.value &&
Array.isArray(cachedModelsRec.value.models) &&
cachedModelsRec.value.models.length > 0) {\n const filteredCached =
cachedModelsRec.value.models\n .filter((m) => !isBatchModelMeta(m))\n .map((m)
=> {\n // Re-derive baseline thinking levels so improved rules apply immediately
to cached models\n const derived = deriveThinkingLevels({\n id: m.id,\n name:
m.fullName || m.label,\n supported_parameters: m.supportsReasoning ?
['reasoning'] : ['temperature']\n });\n m.supportsReasoning =
derived.supportsReasoning;\n m.thinkingLevels = derived.thinkingLevels;\n return
applyModelCapsOverride(m);\n });\n if (filteredCached.length > 0) {\n
state.chatModels = filteredCached;\n }\n }\n const cachedTtsVoicesRec = await
idbGet('kv', 'cachedTtsVoices');\n if (cachedTtsVoicesRec &&
cachedTtsVoicesRec.value && typeof cachedTtsVoicesRec.value === 'object') {\n
state.ttsVoicesByModel = cachedTtsVoicesRec.value;\n }\n const
cachedTtsFormatsRec = await idbGet('kv', 'cachedTtsFormats');\n if
(cachedTtsFormatsRec && cachedTtsFormatsRec.value && typeof
cachedTtsFormatsRec.value === 'object') {\n state.ttsFormatsByModel =
cachedTtsFormatsRec.value;\n }\n const ttsFmtOvRec = await idbGet('kv',
'ttsFormatOverrides');\n if (ttsFmtOvRec && ttsFmtOvRec.value && typeof
ttsFmtOvRec.value === 'object') {\n const cleanedOv = Object.assign({},
ttsFmtOvRec.value);\n let cleanedAny = false;\n
Object.keys(cleanedOv).forEach((k) => {\n if (isFishTtsModel(k) && cleanedOv[k]
!== 'mp3' && cleanedOv[k] !== 'wav') {\n delete cleanedOv[k];\n cleanedAny =
true;\n }\n });\n state.ttsFormatOverrides = cleanedOv;\n if (cleanedAny) {\n
idbPut('kv', { key: 'ttsFormatOverrides', value: cleanedOv });\n }\n }\n const
cachedElevenRec = await idbGet('kv', 'cachedElevenVoices');\n if
(cachedElevenRec && Array.isArray(cachedElevenRec.value) &&
cachedElevenRec.value.length > 0) {\n state.elevenByokVoices =
cachedElevenRec.value;\n }\n\n // 2. Load settings\n const settingsRec = await
idbGet('kv', 'settings');\n if (settingsRec && settingsRec.value) {\n const s =
settingsRec.value;\n if (s.provider === 'openrouter' || s.provider === 'direct')
state.provider = s.provider;\n if (s.apiKeys) {\n state.apiKeys.openrouter =
s.apiKeys.openrouter || '';\n state.apiKeys.customUrl = s.apiKeys.customUrl ||
'';\n state.apiKeys.elevenlabs = s.apiKeys.elevenlabs || '';\n }\n if (typeof
s.nextOrder === 'number') state.nextOrder = s.nextOrder;\n if (typeof
s.flexEnabled === 'boolean') state.flexEnabled = s.flexEnabled;\n if (typeof
s.thinking === 'string') state.thinking = s.thinking;\n if (typeof s.autoTts ===
'boolean') state.autoTts = s.autoTts;\n if (typeof s.devPatchMode === 'boolean')
state.devTools.patchMode = s.devPatchMode;\n if (typeof s.devPreviewSyncKeys ===
'boolean') state.devTools.previewSyncKeys = s.devPreviewSyncKeys;\n\n if
(s.ttsId && TTS_MODELS.some((t) => t.id === s.ttsId)) state.ttsId = s.ttsId;\n
if (s.sttId && STT_MODELS.some((st) => st.id === s.sttId)) state.sttId =
s.sttId;\n state.morphId = 'off';\n\n if (Array.isArray(s.voicePresets) &&
s.voicePresets.length > 0) {\n state.voicePresets = s.voicePresets\n
.filter((vp) => vp && typeof vp === 'object')\n .map((vp, idx) => {\n const
pTtsId = (vp.ttsId && TTS_MODELS.some((t) => t.id === vp.ttsId)) ? vp.ttsId :
'';\n const clampId = pTtsId || state.ttsId;\n const fishF =
extractFishPresetFields(vp);\n fishF.fishVoiceId =
sanitizeFishVoiceId(fishF.fishVoiceId);\n return Object.assign({\n id: typeof
vp.id === 'string' && vp.id ? vp.id : `vp-saved-${idx + 1}`,\n name: typeof
vp.name === 'string' && vp.name.trim() ? vp.name.trim() : `Voice ${idx + 1}`,\n
ttsId: pTtsId,\n voice: vp.voice || 'Puck',\n speed: clampTtsSpeed(vp.speed),\n
pitch: clampTtsPitch(vp.pitch),\n temperature: vp.temperature !== undefined ?
clampTtsTemperature(vp.temperature, clampId) :
getTtsModelCaps(clampId).temperature.default,\n topP: vp.topP !== undefined ?
clampTtsTopP(vp.topP, clampId) : getTtsModelCaps(clampId).topP.default,\n topK:
vp.topK !== undefined ? clampTtsTopK(vp.topK, clampId) :
getTtsModelCaps(clampId).topK.default\n }, fishF);\n });\n if
(s.activeVoicePresetId && state.voicePresets.some((p) => p.id ===
s.activeVoicePresetId)) {\n state.activeVoicePresetId = s.activeVoicePresetId;\n
} else if (state.voicePresets.length > 0) {\n state.activeVoicePresetId =
state.voicePresets[0].id;\n }\n } else if (s.voicePresets && typeof
s.voicePresets === 'object') {\n // Migrate legacy 4-slot dictionary presets
into dynamic list format\n const legacyKeys = Object.keys(s.voicePresets);\n if
(legacyKeys.length > 0) {\n const migrated = legacyKeys.map((k, idx) => {\n
const vp = s.voicePresets[k] || {};\n const fishF =
extractFishPresetFields(vp);\n fishF.fishVoiceId =
sanitizeFishVoiceId(fishF.fishVoiceId);\n return Object.assign({\n id:
`vp-legacy-${idx + 1}`,\n name: String(k || `Voice ${idx + 1}`),\n ttsId: '',\n
voice: vp.voice || 'Puck',\n speed: clampTtsSpeed(vp.speed),\n pitch:
clampTtsPitch(vp.pitch),\n temperature: vp.temperature !== undefined ?
clampTtsTemperature(vp.temperature, state.ttsId) :
TTS_SAMPLING_DEFAULTS.temperature,\n topP: vp.topP !== undefined ?
clampTtsTopP(vp.topP, state.ttsId) : TTS_SAMPLING_DEFAULTS.topP,\n topK: vp.topK
!== undefined ? clampTtsTopK(vp.topK, state.ttsId) :
TTS_SAMPLING_DEFAULTS.topK\n }, fishF);\n });\n state.voicePresets = migrated;\n
const matchLegacy = migrated.find((p) => p.name === s.activeVoicePreset);\n
state.activeVoicePresetId = matchLegacy ? matchLegacy.id : migrated[0].id;\n }\n
}\n\n const activeVp = getActiveVoicePresetObj();\n if (activeVp) {\n
state.voiceDraft = Object.assign({\n name: activeVp.name,\n voice:
activeVp.voice,\n speed: clampTtsSpeed(activeVp.speed),\n pitch:
clampTtsPitch(activeVp.pitch),\n temperature:
clampTtsTemperature(activeVp.temperature, state.ttsId),\n topP:
clampTtsTopP(activeVp.topP, state.ttsId),\n topK: clampTtsTopK(activeVp.topK,
state.ttsId)\n }, extractFishPresetFields(activeVp));\n
state.voiceDraft.fishVoiceId =
sanitizeFishVoiceId(state.voiceDraft.fishVoiceId);\n if
(state.voiceDraft.fishSampleId) {\n await
loadFishSampleById(state.voiceDraft.fishSampleId);\n }\n }\n\n if
(Array.isArray(s.personas) && s.personas.length === 4) {\n state.personas =
s.personas.map((p) => ({\n name: (p && p.name) || '',\n instructions: (p &&
p.instructions) || '',\n ttsTags: Boolean(p && p.ttsTags)\n }));\n }\n if
(typeof s.activePersonaIndex === 'number' && s.activePersonaIndex >= 0 &&
s.activePersonaIndex < 4) {\n state.activePersonaIndex = s.activePersonaIndex;\n
}\n const activePer = state.personas[state.activePersonaIndex];\n if (activePer)
{\n state.personaDraft = {\n name: activePer.name,\n instructions:
activePer.instructions,\n ttsTags: Boolean(activePer.ttsTags)\n };\n }\n\n if
(s.modelId) {\n const foundModel = state.chatModels.find((m) => m.id ===
s.modelId);\n if (foundModel) {\n applySelectedModel(foundModel, false);\n }
else {\n state.modelId = s.modelId;\n state.modelLabel = s.modelLabel ||
s.modelId;\n applySelectedModel(getCurrentModelObj(), false);\n }\n } else {\n
applySelectedModel(state.chatModels[0], false);\n }\n\n if (s.activeChatId)
state.activeChatId = s.activeChatId;\n } else {\n
applySelectedModel(state.chatModels[0], false);\n }\n\n // 3. Load chats (or
seed INITIAL_CHATS on very first launch)\n const savedChats = await
idbGetAll('chats');\n if (savedChats && savedChats.length > 0) {\n state.chats =
savedChats;\n sortChatsPinnedFirst();\n if (!state.chats.some((c) => c.id ===
state.activeChatId)) {\n state.activeChatId = state.chats[0].id;\n }\n } else
{\n state.chats = JSON.parse(JSON.stringify(INITIAL_CHATS));\n
state.activeChatId = 'chat-1';\n persistAllChats();\n persistSettings(true);\n
}\n\n // 4. Load 24h usage log & rate limit metadata\n const usageRec = await
idbGet('kv', 'usageLog');\n if (usageRec && Array.isArray(usageRec.value)) {\n
state.usageLog = usageRec.value;\n pruneUsageLog24h();\n }\n const rlRec = await
idbGet('kv', 'rateLimitInfo');\n if (rlRec && rlRec.value) {\n const rl =
rlRec.value;\n state.rateLimitInfo = {\n limit: rl.limit !== undefined ?
rl.limit : null,\n remaining: rl.remaining !== undefined ? rl.remaining :
null,\n resetMs: rl.resetMs !== undefined ? rl.resetMs :
normalizeResetTimestampMs(rl.reset),\n updatedAt: rl.updatedAt || 0\n };\n }\n
const mRlRec = await idbGet('kv', 'modelRateLimits');\n if (mRlRec &&
mRlRec.value && typeof mRlRec.value === 'object') {\n state.modelRateLimits =
mRlRec.value;\n }\n const credRec = await idbGet('kv', 'creditsInfo');\n if
(credRec && credRec.value) {\n state.creditsInfo =
Object.assign(state.creditsInfo, credRec.value);\n }\n const keyInfoRec = await
idbGet('kv', 'keyInfo');\n if (keyInfoRec && keyInfoRec.value) {\n state.keyInfo
= Object.assign(state.keyInfo, keyInfoRec.value);\n }\n\n // 5. Load Developer
Tools two-slot files, backups & GitHub settings strictly from IndexedDB\n const
devFilesRec = await idbGet('kv', 'devFiles');\n if (devFilesRec &&
devFilesRec.value && typeof devFilesRec.value === 'object') {\n ['html',
'js'].forEach((sk) => {\n const savedSlot = devFilesRec.value[sk];\n if
(savedSlot && typeof savedSlot === 'object') {\n state.devTools.files[sk].inAi =
typeof savedSlot.inAi === 'boolean' ? savedSlot.inAi : true;\n if
(savedSlot.file && typeof savedSlot.file.content === 'string') {\n
state.devTools.files[sk].file = {\n name: String(savedSlot.file.name ||
state.devTools.files[sk].targetPath),\n content: savedSlot.file.content,\n
updatedAt: Number(savedSlot.file.updatedAt) || Date.now()\n };\n } else {\n
state.devTools.files[sk].file = null;\n }\n }\n });\n } else {\n // Seamless
migration from single-slot devActiveFile\n const legacyFileRec = await
idbGet('kv', 'devActiveFile');\n if (legacyFileRec && legacyFileRec.value &&
typeof legacyFileRec.value.content === 'string') {\n const legacyName =
String(legacyFileRec.value.name || 'app.js');\n const targetSlot =
inferDevSlotFromName(legacyName);\n state.devTools.files[targetSlot].file = {\n
name: legacyName,\n content: legacyFileRec.value.content,\n updatedAt:
Number(legacyFileRec.value.updatedAt) || Date.now()\n };\n
state.devTools.files[targetSlot].inAi = true;\n await persistDevFiles();\n }\n
}\n\n const devBackupsRec = await idbGet('kv', 'devBackups');\n if
(devBackupsRec && Array.isArray(devBackupsRec.value)) {\n state.devTools.backups
= devBackupsRec.value\n .filter((b) => b && typeof b.content === 'string')\n
.map((b, idx) => {\n const bName = String(b.name || 'app.js');\n const bSlot =
(b.slot === 'html' || b.slot === 'js') ? b.slot : inferDevSlotFromName(bName);\n
return {\n id: String(b.id || `bkp-restored-${idx}`),\n slot: bSlot,\n name:
bName,\n content: b.content,\n time: String(b.time || '00:00:00')\n };\n });\n }
else {\n state.devTools.backups = [];\n }\n\n const devGhRec = await
idbGet('kv', 'devGithub');\n if (devGhRec && devGhRec.value && typeof
devGhRec.value === 'object') {\n state.devTools.github = {\n token:
String(devGhRec.value.token || '').trim(),\n repo: String(devGhRec.value.repo ||
'').trim(),\n branch: String(devGhRec.value.branch || 'main').trim() || 'main'\n
};\n }\n\n lastFetchedOrKey = state.apiKeys.openrouter || '';\n }\n\n async
function initApp() {\n await hydrateFromIndexedDB();\n\n syncHeaderUI();\n
syncBalanceButtonUI();\n syncAudioPanelUI();\n syncPersonaUI();\n
syncDrawerSettingsUI();\n renderDevToolsUI();\n syncSendButton();\n
updateComposerLayout();\n syncViewport();\n syncFloatingPanelsPosition();\n
renderFeed();\n renderChatList();\n\n ensureValidVoiceForCurrentTts();\n
syncAudioPanelUI();\n\n // Fetch live Gemini text models, TTS voices & account
balance on startup\n fetchGeminiModelsFromOpenRouter(false);\n
fetchOpenRouterBalance(false);\n fetchOpenRouterTtsModels();\n if
((state.apiKeys.elevenlabs || '').trim()) {\n fetchElevenLabsByokVoices();\n
}\n\n document.addEventListener('visibilitychange', () => {\n if
(document.visibilityState === 'hidden') {\n abortMicOnBackground();\n } else if
(document.visibilityState === 'visible') {\n if (state.micState === 'idle' &&
!state.micStarting && (activeMicStreams.size > 0 || state.mediaStream)) {\n
releaseMicStreamAndRestoreAudio(true);\n }\n const age = Date.now() -
(state.creditsInfo.updatedAt || 0);\n if (age > 15000 &&
(state.apiKeys.openrouter || '').trim()) {\n fetchOpenRouterBalance(false);\n
}\n }\n });\n\n window.addEventListener('pagehide', () => {\n
abortMicOnBackground();\n });\n }\n\n initApp();\n})();\n\n\n"}
