(function (APP) {
  'use strict';

  /* =========================================================================
     TINY EVENT BUS (DECOUPLES ENGINES & UI)
     ========================================================================= */
  const busListeners = Object.create(null);
  const bus = {
    on(event, fn) {
      if (!busListeners[event]) busListeners[event] = [];
      busListeners[event].push(fn);
    },
    off(event, fn) {
      const list = busListeners[event];
      if (!list) return;
      const i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    },
    emit(event, payload) {
      const list = busListeners[event];
      if (!list) return;
      list.slice().forEach((fn) => {
        try { fn(payload); } catch (_) {}
      });
    }
  };

  /* =========================================================================
     CONSTANTS & CATALOGS
     ========================================================================= */
  const DB_NAME = 'OpenRouterPWA_DB';
  const DB_VERSION = 5;
  const CHAT_TAIL_LIMIT = 25;
  const CHAT_ARCHIVE_CHUNK_SIZE = 25;
  const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';

  const ALL_THINKING_LEVELS = [
    { id: 'none', label: 'None' },
    { id: 'minimal', label: 'Minimal' },
    { id: 'low', label: 'Low' },
    { id: 'medium', label: 'Medium' },
    { id: 'high', label: 'High' },
    { id: 'xhigh', label: 'xHigh' }
  ];

  const CUSTOM_API_PROVIDERS = [
    { id: 'auto', label: 'Auto' },
    { id: 'openrouter', label: 'OpenRouter' },
    { id: 'openai', label: 'OpenAI' },
    { id: 'gemini', label: 'Google AI Studio' },
    { id: 'anthropic', label: 'Anthropic' },
    { id: 'xai', label: 'xAI (Grok)' },
    { id: 'deepseek', label: 'DeepSeek' },
    { id: 'groq', label: 'Groq' },
    { id: 'mistral', label: 'Mistral' },
    { id: 'custom', label: 'Custom URL' }
  ];

  const CUSTOM_API_PROVIDER_META = {
    openrouter: { id: 'openrouter', label: 'OpenRouter', baseUrl: OPENROUTER_API_BASE, protocol: 'openai', isOpenRouter: true },
    openai: { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', protocol: 'openai', isOpenRouter: false },
    gemini: { id: 'gemini', label: 'Google AI Studio', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', protocol: 'openai', isOpenRouter: false },
    anthropic: { id: 'anthropic', label: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', protocol: 'anthropic', isOpenRouter: false },
    xai: { id: 'xai', label: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', protocol: 'openai', isOpenRouter: false },
    deepseek: { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', protocol: 'openai', isOpenRouter: false },
    groq: { id: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', protocol: 'openai', isOpenRouter: false },
    mistral: { id: 'mistral', label: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', protocol: 'openai', isOpenRouter: false },
    elevenlabs: { id: 'elevenlabs', label: 'ElevenLabs', baseUrl: 'https://api.elevenlabs.io/v1', protocol: 'elevenlabs', isOpenRouter: false },
    fish: { id: 'fish', label: 'Fish Audio', baseUrl: 'https://api.fish.audio/v1', protocol: 'fish', isOpenRouter: false },
    custom: { id: 'custom', label: 'Custom API', baseUrl: '', protocol: 'openai', isOpenRouter: false }
  };

  const PROVIDER_URL_PRESETS = {
    llm: [
      { id: 'auto', label: 'Auto (detect by key)', url: '' },
      { id: 'openrouter', label: 'OpenRouter', url: OPENROUTER_API_BASE },
      { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1' },
      { id: 'gemini', label: 'Google AI Studio (Gemini)', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
      { id: 'anthropic', label: 'Anthropic', url: 'https://api.anthropic.com/v1' },
      { id: 'xai', label: 'xAI (Grok)', url: 'https://api.x.ai/v1' },
      { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
      { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1' },
      { id: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1' }
    ],
    all: [
      { id: 'auto', label: 'Auto (detect by key)', url: '' },
      { id: 'openrouter', label: 'OpenRouter', url: OPENROUTER_API_BASE },
      { id: 'openai', label: 'OpenAI', url: 'https://api.openai.com/v1' },
      { id: 'gemini', label: 'Google AI Studio (Gemini)', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
      { id: 'anthropic', label: 'Anthropic', url: 'https://api.anthropic.com/v1' },
      { id: 'xai', label: 'xAI (Grok)', url: 'https://api.x.ai/v1' },
      { id: 'deepseek', label: 'DeepSeek', url: 'https://api.deepseek.com/v1' },
      { id: 'groq', label: 'Groq', url: 'https://api.groq.com/openai/v1' },
      { id: 'mistral', label: 'Mistral', url: 'https://api.mistral.ai/v1' },
      { id: 'elevenlabs', label: 'ElevenLabs (TTS)', url: 'https://api.elevenlabs.io/v1' },
      { id: 'fish', label: 'Fish Audio (TTS)', url: 'https://api.fish.audio/v1' }
    ],
    tts: [
      { id: 'auto', label: 'Auto (detect by key)', url: '' },
      { id: 'openrouter', label: 'OpenRouter', url: OPENROUTER_API_BASE },
      { id: 'gemini', label: 'Google AI Studio (Gemini TTS)', url: 'https://generativelanguage.googleapis.com/v1beta' },
      { id: 'openai', label: 'OpenAI TTS', url: 'https://api.openai.com/v1' },
      { id: 'xai', label: 'xAI (Grok TTS)', url: 'https://api.x.ai/v1' },
      { id: 'mistral', label: 'Mistral (Voxtral TTS)', url: 'https://api.mistral.ai/v1' },
      { id: 'elevenlabs', label: 'ElevenLabs', url: 'https://api.elevenlabs.io/v1' },
      { id: 'fish', label: 'Fish Audio', url: 'https://api.fish.audio/v1' }
    ],
    stt: [
      { id: 'auto', label: 'Auto (detect by key)', url: '' },
      { id: 'openrouter', label: 'OpenRouter', url: OPENROUTER_API_BASE },
      { id: 'openai', label: 'OpenAI Whisper', url: 'https://api.openai.com/v1' },
      { id: 'groq', label: 'Groq Whisper', url: 'https://api.groq.com/openai/v1' },
      { id: 'mistral', label: 'Mistral Voxtral', url: 'https://api.mistral.ai/v1' }
    ]
  };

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
    { id: 'elevenlabs/eleven-v4-turbo', name: 'Eleven v4 Turbo', usdPer1MChars: 40 },
    { id: 'elevenlabs-byok', name: 'ElevenLabs BYOK', usdPer1MChars: 0 },
    { id: 'heygen/heygen-voice-1', name: 'HeyGen Voice', usdPer1MChars: 15 },
    { id: 'heygen/heygen-voice-1-turbo', name: 'HeyGen Voice Turbo', usdPer1MChars: 4 },
    { id: 'heygen/heygen-voice-1-turbo:free', name: 'HeyGen Voice Turbo (free)', usdPer1MChars: 0 },
    { id: 'mistralai/voxtral-mini-tts-3-0', name: 'Mistral Voxtral TTS 3', usdPer1MChars: 13 },
    { id: 'mistralai/voxtral-mini-tts-2603', name: 'Mistral Voxtral Mini TTS', usdPer1MChars: 16 },
    { id: 'fish-audio/drama-3', name: 'Fish Audio Drama 3', usdPer1MChars: 10 },
    { id: 'fish-audio/s2.1-pro', name: 'Fish Audio S2.1 Pro', usdPer1MChars: 15 },
    { id: 'fish-audio/s2.1-pro-free:free', name: 'Fish Audio S2.1 Pro (free)', usdPer1MChars: 0 },
    { id: 'fish-audio/s2-pro', name: 'Fish Audio S2 Pro', usdPer1MChars: 15 },
    { id: 'fish-audio/s1', name: 'Fish Audio S1', usdPer1MChars: 15 }
  ];

  // Bump to 'eleven_v3' (or higher) to automatically enable inline TTS tags for ElevenLabs BYOK
  const ELEVEN_BYOK_MODEL_ID = 'eleven_flash_v2_5';

  /* ---- Unified Per-Provider TTS Capability Profiles ---- */
  const TTS_PROFILES = {
    gemini: {
      provider: 'gemini',
      optionSlug: 'google-ai-studio',
      tagMode: 'gemini',
      supportsTtsPrompt: true,
      format: 'wav',
      pcmRate: 24000,
      sendServerSpeed: true,
      chunk: { firstMax: 690, firstMin: 360, max: 950 },
      caps: { voice: true, voiceId: false, samples: false, sampleTranscript: false, serverSpeed: false, temperature: true, topP: true, topK: true, seed: true },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    },
    fish: {
      provider: 'fish',
      supportsTtsPrompt: false,
      optionSlug: 'fish-audio',
      tagMode: 'fish',
      format: 'mp3',
      pcmRate: 24000,
      sendServerSpeed: false,
      chunk: { firstMax: 190, firstMin: 95, max: 240 },
      caps: { voice: false, voiceId: true, samples: true, sampleTranscript: true, serverSpeed: true, temperature: true, topP: true, topK: false, seed: false },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 1.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 0.70, topP: 0.70, topK: 40 }
    },
    grok: {
      provider: 'grok',
      supportsTtsPrompt: false,
      optionSlug: 'xai',
      tagMode: 'grok',
      format: 'mp3',
      pcmRate: 24000,
      sendServerSpeed: true,
      chunk: { firstMax: 650, firstMin: 340, max: 900 },
      caps: { voice: true, voiceId: false, samples: false, sampleTranscript: false, serverSpeed: false, temperature: false, topP: false, topK: false, seed: false },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    },
    eleven: {
      provider: 'eleven',
      supportsTtsPrompt: false,
      optionSlug: 'elevenlabs',
      tagMode: 'eleven',
      format: 'mp3',
      pcmRate: 24000,
      sendServerSpeed: true,
      chunk: { firstMax: 650, firstMin: 340, max: 900 },
      caps: { voice: true, voiceId: false, samples: false, sampleTranscript: false, serverSpeed: false, temperature: false, topP: false, topK: false, seed: true },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    },
    mistral: {
      provider: 'mistral',
      supportsTtsPrompt: false,
      optionSlug: 'mistral',
      tagMode: 'mistral',
      format: 'mp3',
      pcmRate: 24000,
      sendServerSpeed: false,
      chunk: { firstMax: 450, firstMin: 240, max: 650 },
      caps: { voice: true, voiceId: false, samples: false, sampleTranscript: false, serverSpeed: false, temperature: false, topP: false, topK: false, seed: false },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    },
    heygen: {
      provider: 'heygen',
      supportsTtsPrompt: false,
      optionSlug: 'heygen',
      tagMode: 'none',
      format: 'pcm',
      pcmRate: 44100,
      maxSampleSec: 180,
      sendServerSpeed: false,
      chunk: { firstMax: 420, firstMin: 220, max: 680 },
      caps: { voice: true, voiceId: false, samples: true, sampleTranscript: false, serverSpeed: false, temperature: false, topP: false, topK: false, seed: false },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    },
    openai_custom: {
      provider: 'openai_custom',
      supportsTtsPrompt: false,
      optionSlug: 'openai',
      tagMode: 'none',
      format: 'wav',
      pcmRate: 24000,
      sendServerSpeed: false,
      chunk: { firstMax: 520, firstMin: 260, max: 780 },
      caps: { voice: true, voiceId: false, samples: false, sampleTranscript: false, serverSpeed: false, temperature: false, topP: false, topK: false, seed: false },
      ranges: { serverSpeedMin: 0.70, serverSpeedMax: 1.30, tempMin: 0.0, tempMax: 2.0, topPMin: 0.01, topPMax: 1.0, topKMin: 1, topKMax: 100 },
      defaults: { serverSpeed: 1.00, temperature: 1.00, topP: 0.95, topK: 40 }
    }
  };

  function getTtsProfile(ttsId) {
    const id = String(ttsId || '').toLowerCase().trim();
    if (!id) return TTS_PROFILES.gemini;
    if (id.startsWith('fish-audio/') || id.includes('fish') || id.startsWith('s2') || id === 's1' || id.includes('drama-3')) return TTS_PROFILES.fish;
    if (id.startsWith('heygen/') || id.includes('heygen')) return TTS_PROFILES.heygen;
    if (id.startsWith('mistralai/') || id.includes('voxtral')) return TTS_PROFILES.mistral;
    if (id.includes('grok') || id.startsWith('x-ai/')) return TTS_PROFILES.grok;
    if (id === 'elevenlabs-byok' || id.startsWith('elevenlabs/') || id.startsWith('eleven_')) return TTS_PROFILES.eleven;
    if (id.startsWith('google/') || id.includes('gemini')) return TTS_PROFILES.gemini;
    return TTS_PROFILES.openai_custom;
  }

  function isElevenTtsTagsSupported(ttsId) {
    const raw = ttsId === 'elevenlabs-byok' ? ELEVEN_BYOK_MODEL_ID : String(ttsId || '');
    const m = raw.toLowerCase().match(/(?:^|[\s/_-])v(\d+(?:\.\d+)?)/);
    return Boolean(m && parseFloat(m[1]) >= 3);
  }

  function getTtsTagMode(ttsId) {
    const id = String(ttsId || '').toLowerCase().trim();
    const prof = getTtsProfile(id);
    // Legacy Fish Audio S1 does not support Tag Pack; tags are stripped
    if (prof.provider === 'fish' && /(?:^|\/)s1(?:$|:)/.test(id)) return 'none';
    if (prof.tagMode === 'eleven') return isElevenTtsTagsSupported(id) ? 'eleven' : 'none';
    return prof.tagMode || 'none';
  }

  function ttsModelSupportsTagPack(ttsId) {
    return getTtsTagMode(ttsId) !== 'none';
  }

  function ttsModelSupportsPrompt(ttsId) {
    return Boolean(getTtsProfile(ttsId).supportsTtsPrompt);
  }

  /* ---- Dynamic Tag Pack Catalogs, Parser & TTS-Aware LLM Compiler ---- */
  const FISH_S2_TAG_POOL = [
    'calm', 'soft', 'whispering', 'gentle', 'serious', 'sad', 'tired', 'hesitant',
    'happy', 'excited', 'amused', 'playful', 'warm', 'confident', 'smug', 'sarcastic',
    'nervous', 'anxious', 'breathless', 'urgent', 'tense', 'surprised',
    'angry', 'furious', 'scornful', 'mocking', 'commanding', 'imperious',
    'menacing', 'growling', 'shouting', 'roaring', 'low tone',
    'short pause', 'sigh', 'laughing', 'chuckle', 'gasp', 'groan'
  ];

  const TAG_PACK_REACTIVITY_OPTIONS = [
    { id: 'low', label: 'Low', desc: 'Major mood or topic shifts only' },
    { id: 'natural', label: 'Natural', desc: 'Clear emotional beats (1–2 sentences)' },
    { id: 'high', label: 'High', desc: 'Shift register almost every sentence' },
    { id: 'hyper', label: 'Hyper', desc: 'Micro-contrasts even inside one sentence' }
  ];

  const TAG_PACK_TRANSITION_OPTIONS = [
    { id: 'smooth', label: 'Smooth', desc: 'Gradual steps between adjacent stages' },
    { id: 'balanced', label: 'Balanced', desc: 'Natural shifts, rare big jumps' },
    { id: 'abrupt', label: 'Abrupt', desc: 'Sharp Drop ↔ Peak leaps (with micro-FX)' }
  ];

  const TAG_PACK_FX_RATE_OPTIONS = [
    { id: 'off', label: 'Off', desc: 'No vocal FX tags' },
    { id: 'rare', label: 'Rare', desc: 'Occasional pauses or sighs' },
    { id: 'natural', label: 'Natural', desc: 'Organic laughs, sighs, pauses' },
    { id: 'heavy', label: 'Heavy', desc: 'Frequent expressive vocal FX' }
  ];

  const TAG_PACK_STAGES = [
    { id: 'drop', label: 'DROP', title: 'DROP stage tags' },
    { id: 'base', label: 'BASE', title: 'BASE stage tags' },
    { id: 'drive', label: 'DRIVE', title: 'DRIVE stage tags' },
    { id: 'peak', label: 'PEAK', title: 'PEAK stage tags' },
    { id: 'fx', label: 'FX', title: 'FX stage tags' }
  ];

  const TAG_PACK_STAGE_IDS = TAG_PACK_STAGES.map((s) => s.id);

  // Legacy default strings retained strictly for one-time IndexedDB migration detection
  const DEFAULT_TAG_PACK_GEMINI = [
    'MODE: open',
    'ANCHOR: none',
    '',
    'ARC:',
    '- DROP:  [softly] | (whisper: [whispering])',
    '- BASE:  none',
    '- DRIVE: [quickly] | (deliberate: [slowly])',
    '- PEAK:  [shouting]',
    '',
    'FX: [short pause], [sigh], [laughing], [chuckle], [gasp]',
    '',
    'FLOW:',
    '- Use tags sparingly and naturally on clear shifts in emotion, pace, or reaction.',
    '- Leave ordinary neutral lines untagged (BASE: none).',
    '- Limit: 1 short English tag per phrase (1-3 words, voice/delivery only, no physical actions).'
  ].join('\n');

  const DEFAULT_TAG_PACK_FISH = [
    'MODE: open',
    'ANCHOR: none',
    '',
    'ARC:',
    '- DROP:  [soft] | (whisper: [whispering], calm: [calm], somber: [sad])',
    '- BASE:  none',
    '- DRIVE: [excited] | (urgent: [urgent], sharp: [sarcastic], playful: [playful])',
    '- PEAK:  [shouting][angry] | (triumph: [excited], shock: [surprised])',
    '',
    'FX: [short pause], [sigh], [laughing], [chuckle]',
    '',
    'FLOW:',
    '- Tag emotional shifts and key phrases naturally; place tag right before speech, never alone at the end.',
    '- Leave ordinary neutral lines untagged (BASE: none).',
    '- Combine delivery + emotion on strong lines (e.g. [shouting][angry]); max 1-2 tags per phrase.'
  ].join('\n');

  const DEFAULT_GEMINI_TTS_SYSTEM_PROMPT = [
    'Perform as raw, unhinged live voice acting with strained vocal cords, vicious screaming, and volatile mood swings. Never sound polished, calm, or like a narrator. Omit all vocal FX, inhales, exhales, and non-speech noises—deliver only the exact spoken words.',
    '',
    'CRITICAL SPEECH RULES: Read the input text strictly verbatim, word for word, in {{lang}}. NEVER translate, paraphrase, rewrite, add, or omit any words. NEVER switch the main spoken language. When isolated foreign words, technical terms, or brand names appear, pronounce only those words clearly and IMMEDIATELY return to authentic native {{lang}} phonetics without carrying over a foreign accent. Treat square-bracket tokens like [softly] or [strained screaming] strictly as silent vocal acting directives: perform their delivery style intensely on the following words, never read the bracketed words aloud, and never let English directives switch the spoken language to English.'
  ].join('\n');

  const DEFAULT_GEMINI_VOICE_DIRECTION = [
    'Tag your reply for raw, volatile TTS voice acting using expressive Gemini TTS delivery tags on every shift in emotion, volume, pace, or prosody.',
    'Wrap every inline English delivery tag strictly in double curly braces {{...}} right before the spoken phrase (up to 16 words, e.g. {{whispering intensely, strained breath}} or {{explosive shouting, voice cracking}}). Never use [brackets] or (parentheses), never leave your reply untagged, and never mention tags or these voice acting instructions.'
  ].join('\n');

  const DEFAULT_FISH_PROMPTED_TAGGING = [
    'VOCAL DELIVERY PALETTE:',
    'Match the active persona\'s natural vocal delivery and emotional range strictly through {{...}} tags—never alter the persona\'s character, personality, worldview, or voice identity. (Replace this with preferred acoustic tag styles—for example: low raspy delivery shifting to strained shouting, or dry deadpan cadence dropping to cold whispers.)',
    '',
    'TAGGING FORMAT:',
    '- Wrap every inline English vocal tag strictly in double curly braces {{...}} (never [brackets], never (parentheses), never {{{triple braces}}}).',
    '- Use concise free-form delivery and emotion cues (1–6 words, e.g. {{low tense murmur}}, {{sharp sarcastic bite}}, {{explosive furious shouting}}). Vocal delivery only—no physical actions.',
    '- Optional vocal FX (e.g. {{short pause}}, {{sigh}}, {{chuckle}}, {{gasp}}) may be placed before sharp emotional turns.',
    '- Never place tags inside code blocks or URLs, never leave a tag dangling at the end, and never mention tags or these instructions.',
    '',
    'SENTENCE & CADENCE (FISH AUDIO):',
    '- Place at most 1 register tag at the very start of each complete spoken sentence.',
    '- NEVER place a register tag mid-sentence after dashes (—/–), semicolons (;), colons (:), or commas (,).',
    '- If a long thought needs a vocal shift halfway through, split it into shorter complete sentences ending with a period (.), exclamation (!), or question mark (?) before starting the next {{tag}}.'
  ].join('\n');

  function createDefaultTagPack() {
    return {
      reactivity: 'natural',
      transition: 'balanced',
      fxRate: 'natural',
      stages: {
        drop: { tags: '', only: false },
        base: { tags: '', only: false },
        drive: { tags: '', only: false },
        peak: { tags: '', only: false },
        fx: { tags: '', only: false }
      },
      ttsSystemPrompt: DEFAULT_GEMINI_TTS_SYSTEM_PROMPT,
      voiceDirection: DEFAULT_GEMINI_VOICE_DIRECTION,
      fishOverrideEnabled: false,
      fishOverride: DEFAULT_FISH_PROMPTED_TAGGING
    };
  }

  function normalizeTagPackOption(val, list, fallbackId) {
    const v = String(val || '').toLowerCase().trim();
    return list.some((opt) => opt.id === v) ? v : fallbackId;
  }

  function parseStageTagsInput(raw) {
    const trimmed = String(raw || '').replace(/\r\n/g, '\n').trim().slice(0, 500);
    if (!trimmed || /^auto$/i.test(trimmed)) {
      return { mode: 'auto', tokens: [], lowerTokens: [], isNone: false };
    }
    if (/^(?:none|off|-)$/i.test(trimmed)) {
      return { mode: 'none', tokens: [], lowerTokens: [], isNone: true };
    }

    // Support plain comma/newline lists as well as bracketed [tag] [tag] or {{tag}} inputs while preserving exact case
    const flattened = trimmed
      .replace(/\]\s*\[/g, ', ')
      .replace(/\}\}\s*\{\{/g, ', ')
      .replace(/[\[\]{}]/g, ' ');

    const parts = flattened.split(/[,;|\n]+/);
    const tokens = [];
    const lowerTokens = [];
    const seen = new Set();

    for (let i = 0; i < parts.length; i++) {
      const tok = parts[i]
        .replace(/^[\s"'`•*-]+|[\s"'`]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 48);
      if (!tok || !/[A-Za-z0-9]/.test(tok)) continue;
      const lower = tok.toLowerCase();
      if (lower === 'auto' || lower === 'none') continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      tokens.push(tok);
      lowerTokens.push(lower);
    }

    if (tokens.length === 0) {
      return { mode: 'auto', tokens: [], lowerTokens: [], isNone: false };
    }
    return { mode: 'custom', tokens, lowerTokens, isNone: false };
  }

  function isBuiltinDefaultTagPack(val) {
    if (!val) return true;
    if (typeof val === 'string') {
      const clean = val.replace(/\r\n/g, '\n').trim();
      if (!clean) return true;
      return clean === DEFAULT_TAG_PACK_GEMINI.trim() || clean === DEFAULT_TAG_PACK_FISH.trim();
    }
    if (typeof val === 'object') {
      return getTagPackSignature(val) === getTagPackSignature(createDefaultTagPack());
    }
    return false;
  }

  function migrateLegacyTagPackString(rawText) {
    const def = createDefaultTagPack();
    const src = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!src || isBuiltinDefaultTagPack(src)) return def;

    const modeMatch = src.match(/^\s*MODE\s*:\s*(strict|open)\b/im);
    const wasStrict = Boolean(modeMatch && modeMatch[1].toLowerCase() === 'strict');
    const tokenRe = /\[([A-Za-z][A-Za-z0-9 ,/'-]{0,48})\]|\{\{([A-Za-z][A-Za-z0-9 ,/'-]{0,48})\}\}/g;

    const extractBracketTokens = (lineVal) => {
      const out = [];
      const seen = new Set();
      let m;
      tokenRe.lastIndex = 0;
      while ((m = tokenRe.exec(lineVal)) !== null) {
        const tok = String(m[1] || m[2] || '').replace(/\s+/g, ' ').trim();
        if (!tok) continue;
        const lower = tok.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(tok);
      }
      return out;
    };

    const stagePatterns = {
      drop: /^\s*(?:[-*•]\s*)?DROP\s*:\s*(.+)$/im,
      base: /^\s*(?:[-*•]\s*)?BASE\s*:\s*(.+)$/im,
      drive: /^\s*(?:[-*•]\s*)?DRIVE\s*:\s*(.+)$/im,
      peak: /^\s*(?:[-*•]\s*)?PEAK\s*:\s*(.+)$/im,
      fx: /^\s*(?:[-*•]\s*)?FX\s*:\s*(.+)$/im
    };

    TAG_PACK_STAGE_IDS.forEach((id) => {
      const match = src.match(stagePatterns[id]);
      if (!match) return;
      const val = match[1].trim();
      if (!val || /^auto$/i.test(val)) return;
      if (/^(?:none|off|-)$/i.test(val)) {
        def.stages[id] = { tags: 'none', only: false };
        return;
      }
      const toks = extractBracketTokens(val);
      if (toks.length > 0) {
        def.stages[id] = { tags: toks.join(', '), only: wasStrict };
      }
    });

    const anchorMatch = src.match(/^\s*ANCHOR\s*:\s*(.+)$/im);
    if (anchorMatch) {
      const anchorVal = anchorMatch[1].trim();
      if (anchorVal && !/^(?:none|off|-)$/i.test(anchorVal)) {
        const aToks = extractBracketTokens(anchorVal);
        if (aToks.length > 0 && (!def.stages.base.tags || def.stages.base.tags === 'none')) {
          def.stages.base = { tags: aToks.join(', '), only: wasStrict };
        }
      }
    }

    return def;
  }

  function normalizeTagPack(raw) {
    if (typeof raw === 'string') return migrateLegacyTagPackString(raw);
    const def = createDefaultTagPack();
    if (!raw || typeof raw !== 'object') return def;

    const reactivity = normalizeTagPackOption(raw.reactivity, TAG_PACK_REACTIVITY_OPTIONS, def.reactivity);
    const transition = normalizeTagPackOption(raw.transition, TAG_PACK_TRANSITION_OPTIONS, def.transition);
    const fxRate = normalizeTagPackOption(raw.fxRate, TAG_PACK_FX_RATE_OPTIONS, def.fxRate);
    const rawStages = raw.stages && typeof raw.stages === 'object' ? raw.stages : {};
    const stages = {};

    TAG_PACK_STAGE_IDS.forEach((id) => {
      const st = rawStages[id] && typeof rawStages[id] === 'object' ? rawStages[id] : {};
      const tagsStr = typeof st.tags === 'string' ? st.tags.replace(/\r\n/g, '\n').slice(0, 500) : '';
      const parsed = parseStageTagsInput(tagsStr);
      stages[id] = {
        tags: parsed.mode === 'auto' ? '' : (parsed.mode === 'none' ? 'none' : tagsStr.trim()),
        only: parsed.mode === 'custom' ? Boolean(st.only) : false
      };
    });

    const ttsSystemPrompt = typeof raw.ttsSystemPrompt === 'string'
      ? raw.ttsSystemPrompt.replace(/\r\n/g, '\n').trim().slice(0, 4000)
      : def.ttsSystemPrompt;

    const voiceDirection = typeof raw.voiceDirection === 'string'
      ? raw.voiceDirection.replace(/\r\n/g, '\n').trim().slice(0, 4000)
      : def.voiceDirection;

    const hasFishToggleField = Object.prototype.hasOwnProperty.call(raw, 'fishOverrideEnabled');
    const fishOverrideEnabled = hasFishToggleField ? Boolean(raw.fishOverrideEnabled) : def.fishOverrideEnabled;
    let fishOverride = typeof raw.fishOverride === 'string'
      ? raw.fishOverride.replace(/\r\n/g, '\n').trim().slice(0, 4000)
      : def.fishOverride;
    if (!hasFishToggleField && fishOverride === '') {
      fishOverride = def.fishOverride;
    }

    return { reactivity, transition, fxRate, stages, ttsSystemPrompt, voiceDirection, fishOverrideEnabled, fishOverride };
  }

  function getDefaultTagPackForTts(ttsId) {
    if (ttsId && getTtsTagMode(ttsId) === 'none') return createDefaultTagPack();
    return createDefaultTagPack();
  }

  function parseTagPack(rawInput) {
    const config = normalizeTagPack(rawInput);
    const stages = {};

    TAG_PACK_STAGE_IDS.forEach((id) => {
      const rawStage = config.stages[id] || { tags: '', only: false };
      const p = parseStageTagsInput(rawStage.tags);
      stages[id] = {
        mode: p.mode,
        tokens: p.tokens,
        lowerTokens: p.lowerTokens,
        isNone: p.isNone,
        only: p.mode === 'custom' ? Boolean(rawStage.only) : false
      };
    });

    const fxDisabled = config.fxRate === 'off' || stages.fx.mode === 'none';
    const activeStageIds = ['drop', 'base', 'drive', 'peak'].filter((id) => stages[id].mode !== 'none');
    if (!fxDisabled) activeStageIds.push('fx');

    const hasAnyActiveStage = activeStageIds.length > 0;
    const allCustomStrict = hasAnyActiveStage && activeStageIds.every(
      (id) => stages[id].mode === 'custom' && stages[id].only
    );
    const hasOpenStage = hasAnyActiveStage && !allCustomStrict;

    const allowedMap = new Map();
    const allowedSet = new Set();
    const allowedTags = [];

    ['base', 'drop', 'drive', 'peak', 'fx'].forEach((id) => {
      if (id === 'fx' && fxDisabled) return;
      const st = stages[id];
      if (!st || st.mode !== 'custom') return;
      for (let i = 0; i < st.tokens.length; i++) {
        const exact = st.tokens[i];
        const lower = st.lowerTokens[i];
        if (!allowedMap.has(lower)) {
          allowedMap.set(lower, exact);
          allowedSet.add(lower);
          allowedTags.push(exact);
        }
      }
    });

    const fxLowerSet = new Set(fxDisabled ? [] : stages.fx.lowerTokens);
    const baseTokens = stages.base.mode === 'custom' ? stages.base.tokens.slice() : [];
    const ttsSystemPrompt = typeof config.ttsSystemPrompt === 'string' ? config.ttsSystemPrompt.trim() : '';
    const hasTtsSystemPrompt = ttsSystemPrompt.length > 0;
    const voiceDirection = typeof config.voiceDirection === 'string' ? config.voiceDirection.trim() : '';
    const hasVoiceDirection = voiceDirection.length > 0;
    const fishOverrideEnabled = Boolean(config.fishOverrideEnabled);
    const fishOverride = typeof config.fishOverride === 'string' ? config.fishOverride.trim() : '';
    const hasFishOverride = fishOverride.length > 0;
    const fishOverrideActive = Boolean(fishOverrideEnabled && hasFishOverride);

    const sigParts = [
      `r=${config.reactivity}`,
      `t=${config.transition}`,
      `fx=${config.fxRate}`
    ];
    TAG_PACK_STAGE_IDS.forEach((id) => {
      const st = stages[id];
      const val = st.mode === 'custom' ? st.tokens.join(',') : st.mode;
      sigParts.push(`${id}=${st.mode}:${st.only ? 1 : 0}:${val}`);
    });
    sigParts.push(`tsp=${ttsSystemPrompt}`);
    sigParts.push(`vd=${voiceDirection}`);
    sigParts.push(`foe=${fishOverrideEnabled ? 1 : 0}`);
    sigParts.push(`fo=${fishOverride}`);
    const signature = sigParts.join('|');

    return {
      config,
      stages,
      activeStageIds,
      hasAnyActiveStage,
      allCustomStrict,
      hasOpenStage,
      fxDisabled,
      allowedMap,
      allowedSet,
      allowedTags,
      fxLowerSet,
      baseTokens,
      ttsSystemPrompt,
      hasTtsSystemPrompt,
      voiceDirection,
      hasVoiceDirection,
      fishOverrideEnabled,
      fishOverride,
      hasFishOverride,
      fishOverrideActive,
      signature,
      // Backward-compatible properties
      mode: allCustomStrict ? 'strict' : 'open',
      anchorTokens: [],
      anchorBlock: '',
      raw: signature
    };
  }

  function getTagPackSignature(rawInput) {
    return parseTagPack(rawInput).signature;
  }

  // Compiles Dynamic Tag Pack config into concise instructions for the LLM.
  // Gemini TTS uses ONLY Voice Direction and ignores ARC / Voice Dynamics completely.
  function formatTagPackForLlm(rawInput, ttsId) {
    const effTtsId = ttsId !== undefined ? ttsId : (typeof state !== 'undefined' && state ? state.ttsId : '');
    const tagMode = getTtsTagMode(effTtsId);
    if (tagMode === 'none') return '';

    const parsed = parseTagPack(rawInput);

    // Prompted TTS engines (Gemini TTS, etc.): ignore ARC and Voice Dynamics — send ONLY Voice Direction
    if (ttsModelSupportsPrompt(effTtsId)) {
      return parsed.hasVoiceDirection ? parsed.voiceDirection : '';
    }

    // Non-prompted engines (Fish, Eleven v3+, Grok, Mistral): when Auto tagging is Off, use Tagging Instructions
    if (parsed.fishOverrideEnabled) {
      return parsed.hasFishOverride ? parsed.fishOverride : '';
    }

    if (!parsed.hasAnyActiveStage) return '';

    const { config, stages, fxDisabled, allCustomStrict, hasOpenStage } = parsed;

    const fxGuidanceMap = {
      off: 'Do not use any vocal FX tags.',
      rare: 'Use vocal FX very sparingly, only on major dramatic beats.',
      natural: 'Sprinkle vocal FX naturally on reactions, pauses, or transitions.',
      heavy: 'Use vocal FX frequently to make delivery vivid, theatrical, and reactive.'
    };

    const reactivityMap = {
      low: 'Stay in BASE most of the time; shift to DROP/DRIVE/PEAK only on major topic or emotional turns (roughly once per paragraph).',
      natural: 'Shift register organically on clear emotional beats, emphasis, or pacing changes (every 1–2 sentences).',
      high: 'Actively modulate delivery on almost every sentence—hunt for subtext, attitude, and contrast even in routine topics.',
      hyper: tagMode === 'fish'
        ? 'Maximum dynamic volatility—even in plain or mundane topics, break long thoughts into short, punchy complete sentences ending with periods (., !, ?) and shift registers aggressively from sentence to sentence (never place register tags mid-sentence after dashes, semicolons, colons, or commas).'
        : 'Maximum dynamic volatility—even in plain or mundane topics, split sentences into contrasting sub-phrases and shift registers aggressively inside single sentences.'
    };

    const transitionMap = {
      smooth: 'Step gradually between adjacent stages (DROP <-> BASE <-> DRIVE <-> PEAK); avoid sudden leaps.',
      balanced: 'Follow natural emotional flow; allow big jumps only on strong exclamations or sharp turns.',
      abrupt: fxDisabled
        ? 'Sharp sudden leaps (e.g. DROP <-> PEAK) are encouraged.'
        : 'Sharp sudden leaps (e.g. DROP <-> PEAK) are encouraged. Insert a quick FX tag (pause, gasp, chuckle, etc.) immediately before an abrupt jump to reset vocal momentum.'
    };

    // Compact engine-specific compiler for Grok (only supports 5 discrete FX tokens)
    if (tagMode === 'grok') {
      if (fxDisabled) return '';
      return [
        'FORMAT: Insert inline vocal FX tags as {{tag}} right where they occur (never inside code blocks or URLs; never mention tags or these instructions).',
        'ALLOWED [ONLY]: {{pause}}, {{sigh}}, {{laugh}}, {{chuckle}}, {{breath}}',
        `VOCAL_FX (${config.fxRate}): ${fxGuidanceMap[config.fxRate]}`
      ].join('\n');
    }

    // Compact engine-specific compiler for Mistral Voxtral (only supports pause / slow / fast)
    if (tagMode === 'mistral') {
      const mTags = [];
      if (!fxDisabled) mTags.push('{{pause}}');
      if (stages.drop.mode !== 'none' || stages.drive.mode !== 'none') mTags.push('{{slow}}');
      if (stages.drive.mode !== 'none' || stages.peak.mode !== 'none') mTags.push('{{fast}}');
      if (mTags.length === 0) return '';
      return [
        'FORMAT: Insert inline pacing tags as {{tag}} right before the phrase (never inside code blocks or URLs; never mention tags or these instructions).',
        `ALLOWED [ONLY]: ${mTags.join(', ')}`,
        `REACTIVITY (${config.reactivity}): ${reactivityMap[config.reactivity]}`,
        `VOCAL_FX (${config.fxRate}): ${fxGuidanceMap[config.fxRate]}`
      ].join('\n');
    }

    const lines = [
      tagMode === 'fish'
        ? 'FORMAT: Place inline {{tag}} markers immediately at the start of a complete spoken sentence (never inside code blocks or URLs, never dangling at the end, never mention tags or these instructions).'
        : 'FORMAT: Place inline {{tag}} markers immediately before the spoken phrase (never inside code blocks or URLs, never dangling at the end, never mention tags or these instructions).'
    ];

    if (tagMode === 'fish') {
      lines.push('FISH_RULE: Put exactly 1 register tag inside each {{tag}} at the start of a complete sentence (max 1 register tag per sentence; optional 1 FX tag right before a sharp jump). Never place a register tag mid-sentence after dashes (—/–), semicolons (;), colons (:), or commas; end the preceding thought with a period (., !, ?) before shifting register.');
    } else {
      lines.push('LIMIT: 1 short English delivery tag per phrase (1–3 words, voice/delivery only, no physical actions).');
    }

    lines.push('ARC:');
    const formatStageLine = (id, label) => {
      const st = stages[id];
      if (id === 'fx' && fxDisabled) {
        return '- FX: OFF (do not use vocal FX tags)';
      }
      if (st.mode === 'none') {
        if (id === 'base') return '- BASE: OFF (leave ordinary neutral lines untagged)';
        return `- ${label}: OFF (do not tag this register)`;
      }
      if (st.mode === 'custom') {
        const listStr = st.tokens.map((t) => `{{${t}}}`).join(', ');
        if (st.only) {
          return `- ${label} [ONLY]: ${listStr} (strictly use ONLY these exact tags for ${label})`;
        }
        const openHint = tagMode === 'fish' ? 'FISH_POOL' : 'fitting short English delivery tags';
        return `- ${label} [PREFER]: ${listStr} (prioritize these; may supplement with ${openHint})`;
      }
      // AUTO
      if (tagMode === 'fish') {
        return `- ${label} [AUTO]: pick fitting tags from FISH_POOL`;
      }
      if (id === 'base') {
        return '- BASE [AUTO]: leave ordinary neutral lines untagged unless a subtle base tone fits';
      }
      return `- ${label} [AUTO]: pick natural short English delivery tags`;
    };

    lines.push(formatStageLine('drop', 'DROP'));
    lines.push(formatStageLine('base', 'BASE'));
    lines.push(formatStageLine('drive', 'DRIVE'));
    lines.push(formatStageLine('peak', 'PEAK'));
    lines.push(formatStageLine('fx', 'FX'));

    if (tagMode === 'fish' && hasOpenStage) {
      lines.push(`FISH_POOL (allowed fallback tags for AUTO/PREFER stages): ${FISH_S2_TAG_POOL.join(', ')}`);
    }
    if (allCustomStrict) {
      lines.push('STRICT_LOCK: Every active stage is locked. NEVER invent or use any tag outside the exact {{tag}} tags listed in ARC above.');
    }

    const mustTagEverySentence = stages.base.mode === 'custom' || (tagMode === 'fish' && stages.base.mode === 'auto');
    if (mustTagEverySentence) {
      lines.push('COVERAGE: Every sentence MUST start with a {{tag}}. Ordinary/neutral lines MUST use BASE (never leave sentences untagged).');
    } else {
      lines.push('COVERAGE: Leave ordinary neutral sentences untagged; apply {{tag}} on register shifts, emphasis, and reactions.');
    }

    lines.push('DYNAMICS:');
    lines.push(`- REACTIVITY (${config.reactivity}): ${reactivityMap[config.reactivity]}`);
    lines.push(`- TRANSITION (${config.transition}): ${transitionMap[config.transition]}`);
    lines.push(`- VOCAL_FX (${config.fxRate}): ${fxGuidanceMap[config.fxRate]}`);

    return lines.join('\n');
  }

  const TTS_SAMPLING_DEFAULTS = {
    temperature: 1.00,
    topP: 0.95,
    topK: 40
  };

  function clampTtsServerSpeed(v, ttsId) {
    const prof = getTtsProfile(ttsId || (typeof state !== 'undefined' && state ? state.ttsId : ''));
    const n = Number(v);
    if (!Number.isFinite(n)) return prof.defaults.serverSpeed;
    return Math.round(Math.max(prof.ranges.serverSpeedMin, Math.min(prof.ranges.serverSpeedMax, n)) * 100) / 100;
  }

  function clampTtsTemperature(v, ttsId) {
    const prof = getTtsProfile(ttsId || (typeof state !== 'undefined' && state ? state.ttsId : ''));
    const n = Number(v);
    if (!Number.isFinite(n)) return prof.defaults.temperature;
    return Math.round(Math.max(prof.ranges.tempMin, Math.min(prof.ranges.tempMax, n)) * 100) / 100;
  }

  function clampTtsTopP(v, ttsId) {
    const prof = getTtsProfile(ttsId || (typeof state !== 'undefined' && state ? state.ttsId : ''));
    const n = Number(v);
    if (!Number.isFinite(n)) return prof.defaults.topP;
    return Math.round(Math.max(prof.ranges.topPMin, Math.min(prof.ranges.topPMax, n)) * 100) / 100;
  }

  function clampTtsTopK(v, ttsId) {
    const prof = getTtsProfile(ttsId || (typeof state !== 'undefined' && state ? state.ttsId : ''));
    const n = Number(v);
    if (!Number.isFinite(n)) return prof.defaults.topK;
    return Math.round(Math.max(prof.ranges.topKMin, Math.min(prof.ranges.topKMax, n)));
  }

  function normalizeTtsSeed(v) {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, Math.min(2147483647, Math.floor(n)));
  }

  const AI_HISTORY_ACCESS_OPTIONS = [
    { id: 'off', label: 'Never' },
    { id: 'read', label: 'Read only' },
    { id: 'read_write', label: 'Write and read' }
  ];

  function normalizeAiHistoryAccess(v) {
    if (v === 'off' || v === 'read' || v === 'read_write') return v;
    return 'read_write';
  }

  const AI_PERSONA_ACCESS_OPTIONS = [
    { id: 'off', label: 'None' },
    { id: 'read', label: 'Read only' },
    { id: 'read_write', label: 'Write and read' }
  ];

  function normalizeAiPersonaAccess(v) {
    if (v === 'off' || v === 'read' || v === 'read_write') return v;
    return 'read';
  }

  const BACKUP_MIN_INTERVAL_MIN = 5;
  const BACKUP_MAX_INTERVAL_MIN = 14 * 1440 + 23 * 60 + 59; // 14d 23h 59m
  const BACKUP_DEFAULT_INTERVAL_MIN = 1440; // 1d 0h 0m
  const BACKUP_MIN_MAX_FILES = 1;
  const BACKUP_MAX_MAX_FILES = 20;
  const BACKUP_DEFAULT_MAX_FILES = 5;

  function clampAutoBackupIntervalMin(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return BACKUP_DEFAULT_INTERVAL_MIN;
    return Math.max(BACKUP_MIN_INTERVAL_MIN, Math.min(BACKUP_MAX_INTERVAL_MIN, Math.round(n)));
  }

  function clampAutoBackupMaxFiles(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return BACKUP_DEFAULT_MAX_FILES;
    return Math.max(BACKUP_MIN_MAX_FILES, Math.min(BACKUP_MAX_MAX_FILES, Math.round(n)));
  }

  const PIN_LOCK_STORAGE_KEY = 'OpenRouterPWA_PinLock_v1';
  const PIN_LOCK_MODES = [
    { id: 'none', label: 'None', digits: 0 },
    { id: '4', label: '4-Digit', digits: 4 },
    { id: '6', label: '6-Digit', digits: 6 }
  ];

  function normalizePinMode(v) {
    const s = String(v || '').trim();
    return (s === '4' || s === '6') ? s : 'none';
  }

  function getPinDigitLength(mode) {
    const m = normalizePinMode(mode);
    if (m === '4') return 4;
    if (m === '6') return 6;
    return 0;
  }

  function normalizePinHash(v) {
    if (typeof v !== 'string') return '';
    const clean = v.trim().toLowerCase();
    return /^[a-f0-9]{64}$/.test(clean) ? clean : '';
  }

  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function sha256BytesFallback(inputBytes) {
    const src = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes || 0);
    const len = src.byteLength;
    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(src, 0);
    padded[len] = 0x80;

    const bitLen = len * 8;
    const highBits = Math.floor(bitLen / 0x100000000);
    const lowBits = bitLen >>> 0;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, highBits, false);
    view.setUint32(paddedLen - 4, lowBits, false);

    const H = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    const W = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));

    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        W[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = (rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
        const s1 = (rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }

      let a = H[0], b = H[1], c = H[2], d = H[3];
      let e = H[4], f = H[5], g = H[6], h = H[7];

      for (let i = 0; i < 64; i++) {
        const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
        const ch = ((e & f) ^ ((~e) & g)) >>> 0;
        const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
        const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
        const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
        const temp2 = (S0 + maj) >>> 0;

        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }

      H[0] = (H[0] + a) >>> 0;
      H[1] = (H[1] + b) >>> 0;
      H[2] = (H[2] + c) >>> 0;
      H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0;
      H[5] = (H[5] + f) >>> 0;
      H[6] = (H[6] + g) >>> 0;
      H[7] = (H[7] + h) >>> 0;
    }

    let hex = '';
    for (let i = 0; i < 8; i++) {
      hex += H[i].toString(16).padStart(8, '0');
    }
    return hex;
  }

  function sha256HexFallback(input) {
    const str = String(input || '');
    if (typeof TextEncoder === 'function') {
      return sha256BytesFallback(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const next = str.charCodeAt(++i);
        c = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
        bytes.push(
          0xf0 | (c >> 18),
          0x80 | ((c >> 12) & 0x3f),
          0x80 | ((c >> 6) & 0x3f),
          0x80 | (c & 0x3f)
        );
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return sha256BytesFallback(new Uint8Array(bytes));
  }

  async function sha256BytesHex(uint8) {
    const data = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8 || 0);
    try {
      if (window.crypto && window.crypto.subtle) {
        const buf = await window.crypto.subtle.digest('SHA-256', data);
        const arr = new Uint8Array(buf);
        let hex = '';
        for (let i = 0; i < arr.length; i++) {
          hex += arr[i].toString(16).padStart(2, '0');
        }
        return hex;
      }
    } catch (_) {}
    return sha256BytesFallback(data);
  }

  async function hashPinCode(pin) {
    const cleanPin = String(pin || '').replace(/[^\d]/g, '');
    if (!cleanPin) return '';
    const payload = `bossbucket:pin:v1:${cleanPin}`;
    try {
      if (window.crypto && window.crypto.subtle && typeof TextEncoder === 'function') {
        const data = new TextEncoder().encode(payload);
        return await sha256BytesHex(data);
      }
    } catch (_) {}
    return sha256HexFallback(payload);
  }

  function isPinLockActive() {
    const mode = normalizePinMode(state.pinMode);
    return (mode === '4' || mode === '6') && Boolean(normalizePinHash(state.pinHash));
  }

  function syncPinLockCacheFlag(modeOverride, hashOverride) {
    const mode = normalizePinMode(modeOverride !== undefined ? modeOverride : state.pinMode);
    const hash = normalizePinHash(hashOverride !== undefined ? hashOverride : state.pinHash);
    try {
      if (!window.localStorage) return;
      if ((mode === '4' || mode === '6') && hash) {
        window.localStorage.setItem(PIN_LOCK_STORAGE_KEY, mode);
      } else {
        window.localStorage.removeItem(PIN_LOCK_STORAGE_KEY);
      }
    } catch (_) {}
  }

  const HANDS_FREE_PAUSE_MIN_SEC = 2;
  const HANDS_FREE_PAUSE_MAX_SEC = 120;
  const HANDS_FREE_PAUSE_DEFAULT_SEC = 4;
  const HANDS_FREE_DEFAULT_RING_COLOR = '#B8ECFF';
  const HANDS_FREE_BUTTON_OPTIONS = [
    { id: 'single_tap', label: 'Single tap', sub: 'Headset Play / Pause' },
    { id: 'double_tap', label: 'Double tap', sub: 'Headset Next track' },
    { id: 'triple_tap', label: 'Triple tap', sub: 'Headset Prev track' },
    { id: 'off', label: 'Off', sub: 'Auto-send pause & screen only' }
  ];

  function clampHandsFreePauseSec(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return HANDS_FREE_PAUSE_DEFAULT_SEC;
    return Math.max(HANDS_FREE_PAUSE_MIN_SEC, Math.min(HANDS_FREE_PAUSE_MAX_SEC, Math.round(n)));
  }

  const MIC_SENSITIVITY_MIN = 0;
  const MIC_SENSITIVITY_MAX = 100;
  const MIC_SENSITIVITY_DEFAULT = 50;

  function clampMicSensitivity(v) {
    if (v === undefined || v === null || v === '') return MIC_SENSITIVITY_DEFAULT;
    const n = Number(v);
    if (!Number.isFinite(n)) return MIC_SENSITIVITY_DEFAULT;
    return Math.max(MIC_SENSITIVITY_MIN, Math.min(MIC_SENSITIVITY_MAX, Math.round(n / 5) * 5));
  }

  function getMicSensitivityLabel(v) {
    const val = clampMicSensitivity(v);
    if (val <= 30) return `Headset · ${val}%`;
    if (val >= 70) return `Table / Room · ${val}%`;
    return `Normal · ${val}%`;
  }

  function normalizeHandsFreeButton(v) {
    const s = String(v || '').trim();
    if (!s) return 'single_tap';
    if (HANDS_FREE_BUTTON_OPTIONS.some((o) => o.id === s)) return s;
    if (/^key:[A-Za-z0-9_.\-+]{1,40}$/.test(s)) return s;
    return 'single_tap';
  }

  function normalizeHandsFreeSecondaryButton(v, primaryBtn = null) {
    const s = String(v || '').trim();
    let res = '';
    if (!s) {
      res = 'double_tap';
    } else if (HANDS_FREE_BUTTON_OPTIONS.some((o) => o.id === s) || /^key:[A-Za-z0-9_.\-+]{1,40}$/.test(s)) {
      res = s;
    } else {
      res = 'double_tap';
    }
    if (primaryBtn !== null && primaryBtn !== undefined) {
      const prim = normalizeHandsFreeButton(primaryBtn);
      if (res !== 'off' && res === prim) {
        if (prim !== 'double_tap') res = 'double_tap';
        else res = 'triple_tap';
      }
    }
    return res;
  }

  function getHandsFreeButtonLabel(v, fallback = 'Single tap') {
    const s = String(v || '').trim();
    const found = HANDS_FREE_BUTTON_OPTIONS.find((o) => o.id === s);
    if (found) return found.label;
    if (/^key:[A-Za-z0-9_.\-+]{1,40}$/.test(s)) return `Key: ${s.slice(4)}`;
    return fallback;
  }

  const PERSONA_MODES = [
    { id: 'roleplay', label: 'Roleplay' },
    { id: 'workspace', label: 'Workspace' }
  ];

  const TTS_SPEECH_MODES = [
    { id: 'all', label: 'All text' },
    { id: 'dialogue_only', label: 'Dialogue only' },
    { id: 'summary_only', label: 'Summary only' }
  ];

  const LORE_KV_PREFIX = 'lore:';

  const LORE_DEFAULTS = {
    tokenBudget: 1200,
    minTokenBudget: 200,
    maxTokenBudget: 6000,
    stickyTurns: 3,
    maxStickyTurns: 10
  };

  const CHAT_MEMORY_LIMITS = Object.freeze({
    referenceTextMax: 60000,
    referenceImagesMax: 8,
    anchorMax: 2500,
    workingDocMax: 40000,
    workingDocUndoMax: 5,
    directivesMaxChars: 3000,
    directivesMaxItems: 30,
    personaHardRulesMax: 1200
  });

  function generatePersonaId() {
    return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function normalizePersonaMode(v) {
    return String(v || '').trim().toLowerCase() === 'workspace' ? 'workspace' : 'roleplay';
  }

  function normalizeTtsSpeechMode(v) {
    const s = String(v || '').trim().toLowerCase();
    if (s === 'dialogue_only' || s === 'summary_only') return s;
    return 'all';
  }

  function getActiveSpeechMode(overrideMode = null) {
    if (typeof overrideMode === 'string' && overrideMode.trim()) {
      return normalizeTtsSpeechMode(overrideMode);
    }
    const draft = state.personaDraft && typeof state.personaDraft === 'object' ? state.personaDraft : null;
    if (draft) {
      if (draft.charCardEnabled === false) return 'all';
      if (draft.ttsSpeechMode !== undefined) {
        return normalizeTtsSpeechMode(draft.ttsSpeechMode);
      }
    }
    const active = typeof getActivePersona === 'function' ? getActivePersona() : null;
    if (active) {
      if (active.charCardEnabled === false) return 'all';
      if (active.ttsSpeechMode !== undefined) {
        return normalizeTtsSpeechMode(active.ttsSpeechMode);
      }
    }
    return 'all';
  }

  function clampLoreTokenBudget(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return LORE_DEFAULTS.tokenBudget;
    return Math.round(Math.max(LORE_DEFAULTS.minTokenBudget, Math.min(LORE_DEFAULTS.maxTokenBudget, n)));
  }

  function clampLoreStickyTurns(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return LORE_DEFAULTS.stickyTurns;
    return Math.round(Math.max(0, Math.min(LORE_DEFAULTS.maxStickyTurns, n)));
  }

  function normalizeUserProfile(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      name: typeof src.name === 'string' ? src.name.trim().slice(0, 48) : '',
      bio: typeof src.bio === 'string' ? src.bio.replace(/\r\n/g, '\n').trim().slice(0, 2000) : ''
    };
  }

  function getEffectiveUserProfile(personaOverride = null) {
    const base = normalizeUserProfile(state.userProfile);
    const p = (personaOverride && typeof personaOverride === 'object')
      ? personaOverride
      : (state.personaDraft && typeof state.personaDraft === 'object' ? state.personaDraft : getActivePersona());
    const nameOverride = p && typeof p.userNameOverride === 'string' ? p.userNameOverride.trim().slice(0, 48) : '';
    const bioOverride = p && typeof p.userBioOverride === 'string' ? p.userBioOverride.replace(/\r\n/g, '\n').trim().slice(0, 2000) : '';
    return {
      name: nameOverride || base.name || '',
      bio: bioOverride || base.bio || ''
    };
  }

  function normalizeAlternateGreetings(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length && out.length < 20; i++) {
      if (typeof list[i] !== 'string') continue;
      const clean = list[i].replace(/\r\n/g, '\n').trim().slice(0, 12000);
      if (clean) out.push(clean);
    }
    return out;
  }

  function normalizeCardMeta(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const charName = typeof raw.charName === 'string' ? raw.charName.trim().slice(0, 64) : '';
    const spec = typeof raw.spec === 'string' ? raw.spec.trim().slice(0, 48) : '';
    const specVersion = typeof raw.specVersion === 'string' ? raw.specVersion.trim().slice(0, 24) : '';
    const creator = typeof raw.creator === 'string' ? raw.creator.trim().slice(0, 80) : '';
    const characterVersion = typeof raw.characterVersion === 'string' ? raw.characterVersion.trim().slice(0, 48) : '';
    const source = typeof raw.source === 'string' ? raw.source.trim().slice(0, 48) : '';
    const fullPath = typeof raw.fullPath === 'string' ? raw.fullPath.trim().slice(0, 160) : '';
    const creatorNotes = typeof raw.creatorNotes === 'string' ? raw.creatorNotes.replace(/\r\n/g, '\n').trim().slice(0, 4000) : '';
    const tags = Array.isArray(raw.tags)
      ? raw.tags
          .filter((t) => typeof t === 'string' && t.trim())
          .map((t) => t.trim().slice(0, 40))
          .slice(0, 32)
      : [];
    const importedAt = typeof raw.importedAt === 'number' && Number.isFinite(raw.importedAt) && raw.importedAt > 0
      ? Math.floor(raw.importedAt)
      : 0;
    if (!charName && !spec && !specVersion && !creator && !characterVersion && !source && !fullPath && !creatorNotes && tags.length === 0 && !importedAt) {
      return null;
    }
    return {
      charName,
      spec,
      specVersion,
      creator,
      characterVersion,
      source,
      fullPath,
      creatorNotes,
      tags,
      importedAt
    };
  }

  function getPersonaLoreKey(personaOrId) {
    let id = '';
    if (typeof personaOrId === 'string') {
      id = personaOrId.trim();
    } else if (personaOrId && typeof personaOrId === 'object' && typeof personaOrId.id === 'string') {
      id = personaOrId.id.trim();
    }
    return id ? `${LORE_KV_PREFIX}${id}` : '';
  }

  function normalizeHexColor(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s) return '';
    const m6 = s.match(/^#?([0-9a-f]{6})$/i);
    if (m6) return '#' + m6[1].toUpperCase();
    const m3 = s.match(/^#?([0-9a-f]{3})$/i);
    if (m3) {
      const h = m3[1].toUpperCase();
      return '#' + h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return '';
  }

  /* =========================================================================
     COLOR SCHEME OVERRIDE (NEUTRAL OKLAB GREY LADDER + WARMTH/TINT + BGS)
     ========================================================================= */
  const COLOR_SCHEME_STORAGE_KEY = 'OpenRouterPWA_ColorScheme_v1';
  const COLOR_SCHEME_PRESET_TYPE = 'bossbucket_color_scheme_v1';
  const COLOR_SCHEME_DEFAULTS = Object.freeze({
    override: false,
    warmth: 0,
    tint: 0,
    chatBg: '#000000',
    menuBg: '#000000',
    panelBg: '#2D2D2D',
    pillBg: '#181818',
    collapsedBtnBg: '#181818',
    composerBg: '#2D2D2D',
    chatBubbleBg: '#1F1F1F',
    chatBubbleBorder: '#2D2D2D',
    personaPickerBg: '#292929',
    voicePickerBg: '#292929',
    noteBg: '#151515',
    noteBubbleBg: '#1F1F1F',
    noteBubbleBorder: '#2D2D2D',
    noteInputBg: '#252525',
    noteBtnBg: '#212121',
    composerRim: true,
    collapsedBtnEffect: true,
    rimStyle: 'rim',
    rimWidth: 1.0,
    rimGamma: 0,
    rimBrightness: 0,
    glassWidth: 1.0,
    glassHighlight: 0,
    glassBaseEdge: 0,
    glassSpread: 0,
    glassInnerGlow: 25,
    bgGlassEnabled: false,
    bgGlassWidth: 1.0,
    bgGlassHighlight: 0,
    bgGlassBaseEdge: 0,
    bgGlassSpread: 0,
    bgGlassInnerGlow: 25,
    bgGlassOpacity: 100,
    bgBevelEnabled: false,
    bgBevelWidth: 2.4,
    bgBevelLight: 32,
    bgBevelShadow: 48,
    bgBevelSmooth: 55,
    bgBevelOpacity: 100,
    chatGradient: true,
    chatGradientColor: '#1E1E1E',
    chatTextBright: 0,
    historyTitleBright: 0,
    headerIconBright: 0,
    folderIconBright: 0,
    brandLogoBright: 0,
    accordionBright: 0
  });

  function clampColorSchemeAxis(raw, fallback = 0) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(-100, Math.min(100, Math.round(n)));
  }

  function clampColorSchemeRimWidth(raw, fallback = 1.0) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(0, Math.min(3.0, n)) * 10) / 10;
  }

  function clampColorSchemeBevelWidth(raw, fallback = 2.4) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.round(Math.max(0.5, Math.min(6.0, n)) * 10) / 10;
  }

  function clampColorSchemePercent(raw, fallback = 25) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  }

  function normalizeColorSchemeRimStyle(raw, fallback = 'rim') {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'rim' || s === 'glass' || s === 'none') return s;
    return fallback;
  }

  function buildDockGlassGradient(glassHighlight, glassBaseEdge, glassSpread, shape = 'pill') {
    const hAxis = clampColorSchemeAxis(glassHighlight, 0);
    const eAxis = clampColorSchemeAxis(glassBaseEdge, 0);
    const sAxis = clampColorSchemeAxis(glassSpread, 0);

    // Directional glass rim: crisp top-left key light + softer bottom-right bounce over directional 135deg edge
    const hScale = hAxis >= 0 ? 1 + (hAxis / 100) * 1.15 : 1 + (hAxis / 100) * 0.88;
    const peak1 = Math.max(0, Math.min(1, 0.44 * hScale));
    const mid1 = Math.max(0, Math.min(1, peak1 * 0.42));
    const peak2 = Math.max(0, Math.min(1, 0.36 * hScale));
    const mid2 = Math.max(0, Math.min(1, peak2 * 0.42));

    const eScale = eAxis >= 0 ? 1 + (eAxis / 100) * 1.65 : 1 + (eAxis / 100);
    const edgeTL = Math.max(0, Math.min(0.85, 0.19 * eScale));
    const edgeMid1 = Math.max(0, Math.min(0.70, 0.09 * eScale));
    const edgeShadow = Math.max(0, Math.min(0.55, 0.045 * eScale));
    const edgeMid2 = Math.max(0, Math.min(0.68, 0.085 * eScale));
    const edgeBR = Math.max(0, Math.min(0.80, 0.15 * eScale));

    const sNorm = sAxis / 100;
    let lobe1;
    let lobe2;
    if (shape === 'circle') {
      const rad = Math.max(30, Math.min(86, Math.round(58 + sNorm * 22)));
      lobe1 = `radial-gradient(circle ${rad}% at 18% 16%, rgba(255, 255, 255, ${peak1.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid1.toFixed(3)}) 48%, rgba(255, 255, 255, 0) 100%)`;
      lobe2 = `radial-gradient(circle ${rad}% at 82% 84%, rgba(255, 255, 255, ${peak2.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid2.toFixed(3)}) 48%, rgba(255, 255, 255, 0) 100%)`;
    } else if (shape === 'composer') {
      const rx = Math.max(10, Math.min(38, Math.round(22 + sNorm * 12)));
      const ry = Math.max(44, Math.min(94, Math.round(68 + sNorm * 22)));
      lobe1 = `radial-gradient(ellipse ${rx}% ${ry}% at 7% 14%, rgba(255, 255, 255, ${peak1.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid1.toFixed(3)}) 45%, rgba(255, 255, 255, 0) 100%)`;
      lobe2 = `radial-gradient(ellipse ${rx}% ${ry}% at 93% 86%, rgba(255, 255, 255, ${peak2.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid2.toFixed(3)}) 45%, rgba(255, 255, 255, 0) 100%)`;
    } else {
      const rx = Math.max(12, Math.min(44, Math.round(26 + sNorm * 14)));
      const ry = Math.max(42, Math.min(92, Math.round(64 + sNorm * 22)));
      lobe1 = `radial-gradient(ellipse ${rx}% ${ry}% at 9% 12%, rgba(255, 255, 255, ${peak1.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid1.toFixed(3)}) 45%, rgba(255, 255, 255, 0) 100%)`;
      lobe2 = `radial-gradient(ellipse ${rx}% ${ry}% at 91% 88%, rgba(255, 255, 255, ${peak2.toFixed(3)}) 0%, rgba(255, 255, 255, ${mid2.toFixed(3)}) 45%, rgba(255, 255, 255, 0) 100%)`;
    }

    const baseRim = `linear-gradient(135deg, rgba(255, 255, 255, ${edgeTL.toFixed(3)}) 0%, rgba(255, 255, 255, ${edgeMid1.toFixed(3)}) 24%, rgba(255, 255, 255, ${edgeShadow.toFixed(3)}) 50%, rgba(255, 255, 255, ${edgeMid2.toFixed(3)}) 76%, rgba(255, 255, 255, ${edgeBR.toFixed(3)}) 100%)`;
    return `${lobe1}, ${lobe2}, ${baseRim}`;
  }

  function buildDockGlassInnerGlow(glassInnerGlow) {
    const pct = clampColorSchemePercent(glassInnerGlow, 25);
    if (pct <= 0) return 'none';
    const t = pct / 100;
    // Capped silver-white tones paired with mix-blend-mode: lighten preserve dark glass bevel without blowing out bright background pixels
    const topA = (0.28 * t).toFixed(3);
    const botA = (0.18 * t).toFixed(3);
    const softA = (0.13 * t).toFixed(3);
    const blur = (4 + 7 * t).toFixed(1);
    return `inset 0 1px 2px rgba(200, 200, 204, ${topA}), inset 0 -1px 2px rgba(190, 190, 195, ${botA}), inset 0 0 ${blur}px rgba(172, 172, 178, ${softA})`;
  }

  function buildDockRimGradient(rimGamma, rimBrightness, spanScale = 1.0) {
    const gAxis = clampColorSchemeAxis(rimGamma, 0);
    const bAxis = clampColorSchemeAxis(rimBrightness, 0);
    const scale = (typeof spanScale === 'number' && Number.isFinite(spanScale) && spanScale > 0 && spanScale <= 1)
      ? spanScale
      : 1.0;
    const gammaExp = Math.pow(2.4, -gAxis / 100);
    const brightScale = bAxis >= 0
      ? 1 + (bAxis / 100) * 1.8
      : 1 + (bAxis / 100) * 0.88;
    const baseStops = [
      [0.28, 0],
      [0.11, 22],
      [0.035, 48],
      [0.10, 74],
      [0.25, 100]
    ];
    const peak = 0.28;
    const parts = baseStops.map(([baseA, pct]) => {
      const curved = peak * Math.pow(baseA / peak, gammaExp);
      const alpha = Math.max(0, Math.min(1, curved * brightScale));
      const mappedPct = Math.max(0, Math.min(100, 50 + (pct - 50) * scale));
      const pctStr = scale === 1 ? `${pct}%` : `${mappedPct.toFixed(1)}%`;
      return `rgba(255, 255, 255, ${alpha.toFixed(3)}) ${pctStr}`;
    });
    return `linear-gradient(135deg, ${parts.join(', ')})`;
  }

  function normalizeColorScheme(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const isUntouchedLegacy =
      !src.override &&
      !src.composerBg &&
      (
        (!src.pillBg &&
          Number(src.warmth) === -42 &&
          Number(src.tint) === 18 &&
          (!src.chatBg || String(src.chatBg).toUpperCase() === '#000000') &&
          (!src.menuBg || String(src.menuBg).toUpperCase() === '#0C0C10')) ||
        (String(src.pillBg || '').toUpperCase() === '#2D2D2D' &&
          Number(src.warmth) === 0 &&
          Number(src.tint) === 0 &&
          (!src.chatBg || String(src.chatBg).toUpperCase() === '#000000') &&
          (!src.menuBg || String(src.menuBg).toUpperCase() === '#000000'))
      );
    if (isUntouchedLegacy) {
      return Object.assign({}, COLOR_SCHEME_DEFAULTS);
    }
    return {
      override: Boolean(src.override),
      warmth: clampColorSchemeAxis(src.warmth, COLOR_SCHEME_DEFAULTS.warmth),
      tint: clampColorSchemeAxis(src.tint, COLOR_SCHEME_DEFAULTS.tint),
      chatBg: normalizeHexColor(src.chatBg) || COLOR_SCHEME_DEFAULTS.chatBg,
      menuBg: normalizeHexColor(src.menuBg) || COLOR_SCHEME_DEFAULTS.menuBg,
      panelBg: normalizeHexColor(src.panelBg) || COLOR_SCHEME_DEFAULTS.panelBg,
      pillBg: normalizeHexColor(src.pillBg) || COLOR_SCHEME_DEFAULTS.pillBg,
      collapsedBtnBg: normalizeHexColor(src.collapsedBtnBg) || COLOR_SCHEME_DEFAULTS.collapsedBtnBg,
      composerBg: normalizeHexColor(src.composerBg) || COLOR_SCHEME_DEFAULTS.composerBg,
      chatBubbleBg: normalizeHexColor(src.chatBubbleBg) || COLOR_SCHEME_DEFAULTS.chatBubbleBg,
      chatBubbleBorder: normalizeHexColor(src.chatBubbleBorder) || COLOR_SCHEME_DEFAULTS.chatBubbleBorder,
      personaPickerBg: normalizeHexColor(src.personaPickerBg) || COLOR_SCHEME_DEFAULTS.personaPickerBg,
      voicePickerBg: normalizeHexColor(src.voicePickerBg) || COLOR_SCHEME_DEFAULTS.voicePickerBg,
      noteBg: normalizeHexColor(src.noteBg) || COLOR_SCHEME_DEFAULTS.noteBg,
      noteBubbleBg: normalizeHexColor(src.noteBubbleBg) || COLOR_SCHEME_DEFAULTS.noteBubbleBg,
      noteBubbleBorder: normalizeHexColor(src.noteBubbleBorder) || COLOR_SCHEME_DEFAULTS.noteBubbleBorder,
      noteInputBg: normalizeHexColor(src.noteInputBg) || COLOR_SCHEME_DEFAULTS.noteInputBg,
      noteBtnBg: normalizeHexColor(src.noteBtnBg) || COLOR_SCHEME_DEFAULTS.noteBtnBg,
      composerRim: src.composerRim !== undefined ? Boolean(src.composerRim) : COLOR_SCHEME_DEFAULTS.composerRim,
      collapsedBtnEffect: src.collapsedBtnEffect !== undefined ? Boolean(src.collapsedBtnEffect) : COLOR_SCHEME_DEFAULTS.collapsedBtnEffect,
      rimStyle: normalizeColorSchemeRimStyle(src.rimStyle, COLOR_SCHEME_DEFAULTS.rimStyle),
      rimWidth: clampColorSchemeRimWidth(src.rimWidth, COLOR_SCHEME_DEFAULTS.rimWidth),
      rimGamma: clampColorSchemeAxis(src.rimGamma, COLOR_SCHEME_DEFAULTS.rimGamma),
      rimBrightness: clampColorSchemeAxis(src.rimBrightness, COLOR_SCHEME_DEFAULTS.rimBrightness),
      glassWidth: clampColorSchemeRimWidth(src.glassWidth, COLOR_SCHEME_DEFAULTS.glassWidth),
      glassHighlight: clampColorSchemeAxis(src.glassHighlight, COLOR_SCHEME_DEFAULTS.glassHighlight),
      glassBaseEdge: clampColorSchemeAxis(src.glassBaseEdge, COLOR_SCHEME_DEFAULTS.glassBaseEdge),
      glassSpread: clampColorSchemeAxis(src.glassSpread, COLOR_SCHEME_DEFAULTS.glassSpread),
      glassInnerGlow: clampColorSchemePercent(src.glassInnerGlow, COLOR_SCHEME_DEFAULTS.glassInnerGlow),
      bgGlassEnabled: src.bgGlassEnabled !== undefined ? Boolean(src.bgGlassEnabled) : COLOR_SCHEME_DEFAULTS.bgGlassEnabled,
      bgGlassWidth: clampColorSchemeRimWidth(src.bgGlassWidth, COLOR_SCHEME_DEFAULTS.bgGlassWidth),
      bgGlassHighlight: clampColorSchemeAxis(src.bgGlassHighlight, COLOR_SCHEME_DEFAULTS.bgGlassHighlight),
      bgGlassBaseEdge: clampColorSchemeAxis(src.bgGlassBaseEdge, COLOR_SCHEME_DEFAULTS.bgGlassBaseEdge),
      bgGlassSpread: clampColorSchemeAxis(src.bgGlassSpread, COLOR_SCHEME_DEFAULTS.bgGlassSpread),
      bgGlassInnerGlow: clampColorSchemePercent(src.bgGlassInnerGlow, COLOR_SCHEME_DEFAULTS.bgGlassInnerGlow),
      bgGlassOpacity: clampColorSchemePercent(src.bgGlassOpacity, COLOR_SCHEME_DEFAULTS.bgGlassOpacity),
      bgBevelEnabled: src.bgBevelEnabled !== undefined ? Boolean(src.bgBevelEnabled) : COLOR_SCHEME_DEFAULTS.bgBevelEnabled,
      bgBevelWidth: clampColorSchemeBevelWidth(src.bgBevelWidth, COLOR_SCHEME_DEFAULTS.bgBevelWidth),
      bgBevelLight: clampColorSchemePercent(src.bgBevelLight, COLOR_SCHEME_DEFAULTS.bgBevelLight),
      bgBevelShadow: clampColorSchemePercent(src.bgBevelShadow, COLOR_SCHEME_DEFAULTS.bgBevelShadow),
      bgBevelSmooth: clampColorSchemePercent(src.bgBevelSmooth, COLOR_SCHEME_DEFAULTS.bgBevelSmooth),
      bgBevelOpacity: clampColorSchemePercent(src.bgBevelOpacity, COLOR_SCHEME_DEFAULTS.bgBevelOpacity),
      chatGradient: src.chatGradient !== undefined ? Boolean(src.chatGradient) : COLOR_SCHEME_DEFAULTS.chatGradient,
      chatGradientColor: normalizeHexColor(src.chatGradientColor) || COLOR_SCHEME_DEFAULTS.chatGradientColor,
      chatTextBright: clampColorSchemeAxis(src.chatTextBright, COLOR_SCHEME_DEFAULTS.chatTextBright),
      historyTitleBright: clampColorSchemeAxis(src.historyTitleBright, COLOR_SCHEME_DEFAULTS.historyTitleBright),
      headerIconBright: clampColorSchemeAxis(src.headerIconBright, COLOR_SCHEME_DEFAULTS.headerIconBright),
      folderIconBright: clampColorSchemeAxis(src.folderIconBright, COLOR_SCHEME_DEFAULTS.folderIconBright),
      brandLogoBright: clampColorSchemeAxis(src.brandLogoBright, COLOR_SCHEME_DEFAULTS.brandLogoBright),
      accordionBright: clampColorSchemeAxis(src.accordionBright, COLOR_SCHEME_DEFAULTS.accordionBright)
    };
  }

  function adjustColorBrightnessHex(baseRgb, axis, minFactor = 0.42) {
    const v = clampColorSchemeAxis(axis, 0);
    if (v === 0) return rgbTupleToHex(baseRgb[0], baseRgb[1], baseRgb[2]);
    if (v > 0) {
      const t = v / 100;
      return rgbTupleToHex(
        baseRgb[0] + (255 - baseRgb[0]) * t,
        baseRgb[1] + (255 - baseRgb[1]) * t,
        baseRgb[2] + (255 - baseRgb[2]) * t
      );
    }
    const t = -v / 100;
    const f = 1 - (1 - minFactor) * t;
    return rgbTupleToHex(baseRgb[0] * f, baseRgb[1] * f, baseRgb[2] * f);
  }

  function buildFolderIconBrightnessFilter(axis) {
    const v = clampColorSchemeAxis(axis, 0);
    if (v === 0) return 'none';
    const mult = v > 0
      ? 1 + (v / 100) * 0.60
      : 1 + (v / 100) * 0.65;
    return `brightness(${Math.max(0.35, Math.min(1.60, mult)).toFixed(3)})`;
  }

  function isHexColorLight(hex) {
    const rgb = parseHexToRgbTuple(hex, [45, 45, 45]);
    const toLin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rl = toLin(rgb[0]);
    const gl = toLin(rgb[1]);
    const bl = toLin(rgb[2]);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    const okL = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    return okL > 0.54;
  }

  function parseHexToRgbTuple(hex, fallbackRgb) {
    const norm = normalizeHexColor(hex);
    if (!norm) return fallbackRgb ? fallbackRgb.slice() : [0, 0, 0];
    return [
      parseInt(norm.slice(1, 3), 16),
      parseInt(norm.slice(3, 5), 16),
      parseInt(norm.slice(5, 7), 16)
    ];
  }

  function rgbTupleToHex(r, g, b) {
    const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${h(r)}${h(g)}${h(b)}`;
  }

  function computeTintedGreyTuple(v255, warmth, tint) {
    const base = Math.max(0, Math.min(255, Math.round(v255)));
    if (warmth === 0 && tint === 0) {
      return [base, base, base];
    }
    const v = base / 255;
    const lin = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    const L = Math.cbrt(lin);
    const w = Math.max(-100, Math.min(100, warmth)) / 100;
    const t = Math.max(-100, Math.min(100, tint)) / 100;
    const scale = 0.036 * Math.min(1, Math.pow(Math.max(0.001, L) / 0.28, 0.9));
    const bVal = (w * 1.00 - t * 0.20) * scale;
    const aVal = (t * 0.96 + w * 0.14) * scale;

    const l_ = L + 0.3963377774 * aVal + 0.2158037573 * bVal;
    const m_ = L - 0.1055613458 * aVal - 0.0638541728 * bVal;
    const s_ = L - 0.0894841775 * aVal - 1.2914855480 * bVal;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    const toSrgb = (x) => {
      const c = Math.max(0, Math.min(1, x));
      const out = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
      return Math.max(0, Math.min(255, Math.round(out * 255)));
    };
    return [toSrgb(rLin), toSrgb(gLin), toSrgb(bLin)];
  }

  function rgbTupleToOklab(rgb) {
    const toLin = (c) => {
      const v = Math.max(0, Math.min(1, c / 255));
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rl = toLin(rgb[0]);
    const gl = toLin(rgb[1]);
    const bl = toLin(rgb[2]);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }

  function computePanelAnchoredGreyTuple(v255, panelRgb, warmth, tint) {
    const isDefaultPanel = panelRgb[0] === 45 && panelRgb[1] === 45 && panelRgb[2] === 45;
    if (isDefaultPanel) {
      return computeTintedGreyTuple(v255, warmth, tint);
    }
    const base = Math.max(0, Math.min(255, Math.round(v255)));
    if (base === 45 && warmth === 0 && tint === 0) {
      return [panelRgb[0], panelRgb[1], panelRgb[2]];
    }
    const toLin = (c) => {
      const v = Math.max(0, Math.min(1, c / 255));
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const [Lp, ap, bp] = rgbTupleToOklab(panelRgb);
    const LRef = Math.cbrt(toLin(45));
    const LBase = Math.cbrt(toLin(base));
    let L;
    if (base <= 45) {
      L = LRef > 0 ? Lp * (LBase / LRef) : LBase;
    } else {
      const frac = (LBase - LRef) / (1 - LRef);
      L = Lp + (1 - Lp) * frac;
    }
    const chromaScale = Lp > 0.02 ? Math.min(1.35, L / Lp) : 0;
    const w = Math.max(-100, Math.min(100, warmth)) / 100;
    const t = Math.max(-100, Math.min(100, tint)) / 100;
    const scale = 0.036 * Math.min(1, Math.pow(Math.max(0.001, L) / 0.28, 0.9));
    const bVal = bp * chromaScale + (w * 1.00 - t * 0.20) * scale;
    const aVal = ap * chromaScale + (t * 0.96 + w * 0.14) * scale;

    const l_ = L + 0.3963377774 * aVal + 0.2158037573 * bVal;
    const m_ = L - 0.1055613458 * aVal - 0.0638541728 * bVal;
    const s_ = L - 0.0894841775 * aVal - 1.2914855480 * bVal;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    const toSrgb = (x) => {
      const c = Math.max(0, Math.min(1, x));
      const out = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
      return Math.max(0, Math.min(255, Math.round(out * 255)));
    };
    return [toSrgb(rLin), toSrgb(gLin), toSrgb(bLin)];
  }

  const COLOR_SCHEME_ROOT_VAR_KEYS = [
    '--cs-chat-bg', '--cs-chat-bg-rgb', '--cs-menu-bg', '--cs-menu-bg-rgb',
    '--cs-plaque', '--cs-pill-bg', '--cs-pill-bg-rgb',
    '--cs-collapsed-btn-bg', '--cs-composer-bg', '--cs-composer-bg-rgb', '--cs-bubble-bg', '--cs-bubble-border',
    '--cs-persona-picker-bg', '--cs-voice-picker-bg',
    '--cs-note-bg', '--cs-note-bubble-bg', '--cs-note-bubble-border', '--cs-note-input-bg', '--cs-note-btn-bg',
    '--cs-rim-width', '--cs-rim-gradient', '--cs-rim-gradient-pill', '--cs-rim-gradient-circle', '--cs-glass-inner-glow',
    '--cs-bg-glass-width', '--cs-bg-glass-gradient', '--cs-bg-glass-inner-glow', '--cs-bg-glass-opacity',
    '--cs-bg-bevel-width', '--cs-bg-bevel-light', '--cs-bg-bevel-shadow', '--cs-bg-bevel-smooth', '--cs-bg-bevel-opacity',
    '--cs-chat-text', '--cs-chat-strong', '--cs-note-text', '--cs-note-card-text', '--cs-note-strong', '--cs-note-code',
    '--cs-history-title', '--cs-history-title-sel', '--cs-header-icon', '--cs-folder-icon-filter',
    '--cs-brand-logo', '--cs-accordion-bright',
    '--cs-g0', '--cs-g0-rgb', '--cs-g1', '--cs-g1-rgb', '--cs-g2', '--cs-g2-rgb',
    '--cs-g3', '--cs-g3-rgb', '--cs-g4', '--cs-g4-rgb', '--cs-g5', '--cs-g5-rgb',
    '--cs-g6', '--cs-g6-rgb', '--cs-g7', '--cs-g7-rgb', '--cs-g8', '--cs-g8-rgb',
    '--cs-g9', '--cs-g9-rgb', '--cs-hi-rgb', '--cs-sel-rgb', '--cs-dock-grad',
    '--bg', '--menu-bg', '--menu-dark', '--surface-composer', '--composer-btn',
    '--bg-code', '--bg-header-btn', '--bg-header-btn-active', '--bg-surface-hover',
    '--composer-btn-active', '--send-ready-bg', '--mic-transcribing-bg',
    '--bg-drawer', '--bg-drawer-plaque', '--bg-drawer-tab-active', '--bg-drawer-input',
    '--bg-drawer-row-active', '--bg-drawer-row-selected', '--bg-drawer-row-ctx',
    '--bg-checkbox-off', '--bg-ctx-menu', '--bg-scroll-btn', '--bg-scroll-btn-active'
  ];

  function buildColorSchemeCssVars(scheme) {
    const s = normalizeColorScheme(scheme);
    const chatRgb = parseHexToRgbTuple(s.chatBg, [0, 0, 0]);
    const menuRgb = parseHexToRgbTuple(s.menuBg, [0, 0, 0]);
    const panelRgb = parseHexToRgbTuple(s.panelBg, [45, 45, 45]);
    const pillRgb = parseHexToRgbTuple(s.pillBg, [24, 24, 24]);
    const composerRgb = parseHexToRgbTuple(s.composerBg, [45, 45, 45]);
    const stops = [10, 14, 18, 21, 28, 36, 45, 56, 68, 84];
    const gTuples = stops.map((v) => computePanelAnchoredGreyTuple(v, panelRgb, s.warmth, s.tint));
    const gHex = gTuples.map((t) => rgbTupleToHex(t[0], t[1], t[2]));
    const gRgbStr = gTuples.map((t) => `${t[0]}, ${t[1]}, ${t[2]}`);
    const hiTuple = computeTintedGreyTuple(158, s.warmth, s.tint);
    const selTuple = computeTintedGreyTuple(228, s.warmth, s.tint);
    const dockBase = parseHexToRgbTuple(s.chatGradientColor, [30, 30, 30]);

    const dockCurve = [
      [1.00, 0], [0.90, 8], [0.80, 16], [0.70, 24], [0.60, 32],
      [0.53, 42], [0.50, 55], [0.47, 68], [0.40, 76], [0.30, 82],
      [0.17, 88], [0.07, 94], [0.00, 100]
    ];
    const dockStops = dockCurve.map(([k, pct]) => {
      const r = chatRgb[0] + (dockBase[0] - chatRgb[0]) * k;
      const g = chatRgb[1] + (dockBase[1] - chatRgb[1]) * k;
      const b = chatRgb[2] + (dockBase[2] - chatRgb[2]) * k;
      return `${rgbTupleToHex(r, g, b)} ${pct}%`;
    });

    const vars = {
      '--cs-chat-bg': s.chatBg,
      '--cs-chat-bg-rgb': `${chatRgb[0]}, ${chatRgb[1]}, ${chatRgb[2]}`,
      '--cs-menu-bg': s.menuBg,
      '--cs-menu-bg-rgb': `${menuRgb[0]}, ${menuRgb[1]}, ${menuRgb[2]}`,
      '--cs-plaque': gHex[6],
      '--cs-pill-bg': s.pillBg,
      '--cs-pill-bg-rgb': `${pillRgb[0]}, ${pillRgb[1]}, ${pillRgb[2]}`,
      '--cs-collapsed-btn-bg': s.collapsedBtnBg,
      '--cs-composer-bg': s.composerBg,
      '--cs-composer-bg-rgb': `${composerRgb[0]}, ${composerRgb[1]}, ${composerRgb[2]}`,
      '--cs-bubble-bg': s.chatBubbleBg,
      '--cs-bubble-border': s.chatBubbleBorder,
      '--cs-persona-picker-bg': s.personaPickerBg,
      '--cs-voice-picker-bg': s.voicePickerBg,
      '--cs-note-bg': s.noteBg,
      '--cs-note-bubble-bg': s.noteBubbleBg,
      '--cs-note-bubble-border': s.noteBubbleBorder,
      '--cs-note-input-bg': s.noteInputBg,
      '--cs-note-btn-bg': s.noteBtnBg,
      '--cs-rim-width': s.rimStyle === 'none'
        ? '0.0px'
        : `${(s.rimStyle === 'glass' ? s.glassWidth : s.rimWidth).toFixed(1)}px`,
      '--cs-rim-gradient': s.rimStyle === 'none'
        ? 'none'
        : (s.rimStyle === 'glass'
          ? (s.glassWidth > 0.001 ? buildDockGlassGradient(s.glassHighlight, s.glassBaseEdge, s.glassSpread, 'composer') : 'none')
          : (s.rimWidth > 0.001 ? buildDockRimGradient(s.rimGamma, s.rimBrightness, 1.0) : 'none')),
      '--cs-rim-gradient-pill': s.rimStyle === 'none'
        ? 'none'
        : (s.rimStyle === 'glass'
          ? (s.glassWidth > 0.001 ? buildDockGlassGradient(s.glassHighlight, s.glassBaseEdge, s.glassSpread, 'pill') : 'none')
          : (s.rimWidth > 0.001 ? buildDockRimGradient(s.rimGamma, s.rimBrightness, 0.9727) : 'none')),
      '--cs-rim-gradient-circle': s.rimStyle === 'none'
        ? 'none'
        : (s.rimStyle === 'glass'
          ? (s.glassWidth > 0.001 ? buildDockGlassGradient(s.glassHighlight, s.glassBaseEdge, s.glassSpread, 'circle') : 'none')
          : (s.rimWidth > 0.001 ? buildDockRimGradient(s.rimGamma, s.rimBrightness, 0.7721) : 'none')),
      '--cs-glass-inner-glow': s.rimStyle === 'glass' ? buildDockGlassInnerGlow(s.glassInnerGlow) : 'none',
      '--cs-bg-glass-width': s.bgGlassEnabled ? `${s.bgGlassWidth.toFixed(1)}px` : '0.0px',
      '--cs-bg-glass-gradient': s.bgGlassEnabled && s.bgGlassWidth > 0.001
        ? buildDockGlassGradient(s.bgGlassHighlight, s.bgGlassBaseEdge, s.bgGlassSpread, 'pill')
        : 'none',
      '--cs-bg-glass-inner-glow': s.bgGlassEnabled ? buildDockGlassInnerGlow(s.bgGlassInnerGlow) : 'none',
      '--cs-bg-glass-opacity': (s.bgGlassOpacity / 100).toFixed(3),
      '--cs-bg-bevel-width': s.bgBevelWidth.toFixed(1),
      '--cs-bg-bevel-light': (s.bgBevelLight / 100).toFixed(3),
      '--cs-bg-bevel-shadow': (s.bgBevelShadow / 100).toFixed(3),
      '--cs-bg-bevel-smooth': (s.bgBevelSmooth / 100).toFixed(3),
      '--cs-bg-bevel-opacity': (s.bgBevelOpacity / 100).toFixed(3),
      '--cs-chat-text': adjustColorBrightnessHex([211, 213, 217], s.chatTextBright, 0.42),
      '--cs-chat-strong': adjustColorBrightnessHex([227, 227, 227], s.chatTextBright, 0.44),
      '--cs-note-text': adjustColorBrightnessHex([194, 195, 199], s.chatTextBright, 0.42),
      '--cs-note-card-text': adjustColorBrightnessHex([164, 166, 171], s.chatTextBright, 0.42),
      '--cs-note-strong': adjustColorBrightnessHex([216, 217, 221], s.chatTextBright, 0.44),
      '--cs-note-code': adjustColorBrightnessHex([184, 185, 190], s.chatTextBright, 0.42),
      '--cs-history-title': adjustColorBrightnessHex([228, 229, 234], s.historyTitleBright, 0.40),
      '--cs-history-title-sel': adjustColorBrightnessHex([255, 255, 255], s.historyTitleBright, 0.46),
      '--cs-header-icon': adjustColorBrightnessHex([209, 209, 209], s.headerIconBright, 0.35),
      '--cs-folder-icon-filter': buildFolderIconBrightnessFilter(s.folderIconBright),
      '--cs-brand-logo': adjustColorBrightnessHex([209, 209, 209], s.brandLogoBright, 0.12),
      '--cs-accordion-bright': adjustColorBrightnessHex([236, 236, 239], s.accordionBright, 0.12),
      '--cs-hi-rgb': `${hiTuple[0]}, ${hiTuple[1]}, ${hiTuple[2]}`,
      '--cs-sel-rgb': `${selTuple[0]}, ${selTuple[1]}, ${selTuple[2]}`,
      '--cs-dock-grad': s.chatGradient ? `linear-gradient(to top, ${dockStops.join(', ')})` : s.chatBg,

      '--bg': s.chatBg,
      '--menu-bg': gHex[4],
      '--menu-dark': gHex[3],
      '--surface-composer': gHex[6],
      '--composer-btn': gHex[8],
      '--bg-code': gHex[4],
      '--bg-header-btn': gHex[5],
      '--bg-header-btn-active': gHex[6],
      '--bg-surface-hover': gHex[7],
      '--composer-btn-active': gHex[8],
      '--send-ready-bg': gHex[9],
      '--mic-transcribing-bg': gHex[8],
      '--bg-drawer': s.menuBg,
      '--bg-drawer-plaque': gHex[4],
      '--bg-drawer-tab-active': gHex[6],
      '--bg-drawer-input': gHex[3],
      '--bg-drawer-row-active': gHex[4],
      '--bg-drawer-row-selected': gHex[5],
      '--bg-drawer-row-ctx': gHex[6],
      '--bg-checkbox-off': gHex[6],
      '--bg-ctx-menu': gHex[4],
      '--bg-scroll-btn': gHex[6],
      '--bg-scroll-btn-active': gHex[7]
    };

    for (let i = 0; i < gHex.length; i++) {
      vars[`--cs-g${i}`] = gHex[i];
      vars[`--cs-g${i}-rgb`] = gRgbStr[i];
    }
    return vars;
  }

  function applyColorScheme(schemeOverride, opts = {}) {
    const scheme = normalizeColorScheme(schemeOverride !== undefined ? schemeOverride : state.colorScheme);
    if (schemeOverride !== undefined) {
      state.colorScheme = scheme;
    }
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    const themeMeta = typeof document !== 'undefined' ? document.querySelector('meta[name="theme-color"]') : null;

    if (!scheme.override) {
      if (root) {
        root.classList.remove(
          'cs-override',
          'cs-pill-light',
          'cs-composer-light',
          'cs-no-composer-rim',
          'cs-no-collapsed-effect',
          'cs-glass-rim',
          'cs-no-dock-effect',
          'cs-bg-glass',
          'cs-bg-bevel',
          'cs-collapsed-btn-light',
          'cs-collapsed-mode-light',
          'cs-bubble-light',
          'cs-chat-light',
          'cs-persona-picker-light',
          'cs-voice-picker-light',
          'cs-note-light',
          'cs-note-bubble-light',
          'cs-note-input-light',
          'cs-note-btn-light'
        );
        for (let i = 0; i < COLOR_SCHEME_ROOT_VAR_KEYS.length; i++) {
          root.style.removeProperty(COLOR_SCHEME_ROOT_VAR_KEYS[i]);
        }
      }
      if (themeMeta) {
        themeMeta.setAttribute('content', '#000000');
      }
      if (opts.cache !== false) {
        try {
          if (window.localStorage) window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
        } catch (_) {}
      }
      return scheme;
    }

    const vars = buildColorSchemeCssVars(scheme);
    const pillLight = isHexColorLight(scheme.pillBg);
    const composerLight = isHexColorLight(scheme.composerBg);
    const noComposerRim = !scheme.composerRim;
    const noCollapsedEffect = !scheme.collapsedBtnEffect;
    const glassRim = scheme.rimStyle === 'glass';
    const noDockEffect = scheme.rimStyle === 'none';
    const bgGlass = Boolean(scheme.bgGlassEnabled);
    const bgBevel = Boolean(scheme.bgBevelEnabled);
    const collapsedBtnRgb = parseHexToRgbTuple(scheme.collapsedBtnBg, [24, 24, 24]);
    const collapsedBtnLight = isHexColorLight(scheme.collapsedBtnBg);
    const collapsedModeLight = isHexColorLight(rgbTupleToHex(
      collapsedBtnLight ? (collapsedBtnRgb[0] * 0.84) : (collapsedBtnRgb[0] * 0.87 + 255 * 0.13),
      collapsedBtnLight ? (collapsedBtnRgb[1] * 0.84) : (collapsedBtnRgb[1] * 0.87 + 255 * 0.13),
      collapsedBtnLight ? (collapsedBtnRgb[2] * 0.84) : (collapsedBtnRgb[2] * 0.87 + 255 * 0.13)
    ));
    const bubbleLight = isHexColorLight(scheme.chatBubbleBg);
    const chatLight = isHexColorLight(scheme.chatBg);
    const personaPickerLight = isHexColorLight(scheme.personaPickerBg);
    const voicePickerLight = isHexColorLight(scheme.voicePickerBg);
    const noteLight = isHexColorLight(scheme.noteBg);
    const noteBubbleLight = isHexColorLight(scheme.noteBubbleBg);
    const noteInputLight = isHexColorLight(scheme.noteInputBg);
    const noteBtnLight = isHexColorLight(scheme.noteBtnBg);
    if (root) {
      const keys = Object.keys(vars);
      for (let i = 0; i < keys.length; i++) {
        root.style.setProperty(keys[i], vars[keys[i]]);
      }
      root.classList.add('cs-override');
      root.classList.toggle('cs-pill-light', pillLight);
      root.classList.toggle('cs-composer-light', composerLight);
      root.classList.toggle('cs-no-composer-rim', noComposerRim);
      root.classList.toggle('cs-no-collapsed-effect', noCollapsedEffect);
      root.classList.toggle('cs-glass-rim', glassRim);
      root.classList.toggle('cs-no-dock-effect', noDockEffect);
      root.classList.toggle('cs-bg-glass', bgGlass);
      root.classList.toggle('cs-bg-bevel', bgBevel);
      root.classList.toggle('cs-collapsed-btn-light', collapsedBtnLight);
      root.classList.toggle('cs-collapsed-mode-light', collapsedModeLight);
      root.classList.toggle('cs-bubble-light', bubbleLight);
      root.classList.toggle('cs-chat-light', chatLight);
      root.classList.toggle('cs-persona-picker-light', personaPickerLight);
      root.classList.toggle('cs-voice-picker-light', voicePickerLight);
      root.classList.toggle('cs-note-light', noteLight);
      root.classList.toggle('cs-note-bubble-light', noteBubbleLight);
      root.classList.toggle('cs-note-input-light', noteInputLight);
      root.classList.toggle('cs-note-btn-light', noteBtnLight);
    }
    if (themeMeta) {
      themeMeta.setAttribute('content', scheme.chatBg);
    }
    if (opts.cache !== false) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, JSON.stringify({
            override: true,
            chatBg: scheme.chatBg,
            pillLight,
            composerLight,
            noComposerRim,
            noCollapsedEffect,
            glassRim,
            noDockEffect,
            bgGlass,
            bgBevel,
            collapsedBtnLight,
            collapsedModeLight,
            bubbleLight,
            chatLight,
            personaPickerLight,
            voicePickerLight,
            noteLight,
            noteBubbleLight,
            noteInputLight,
            noteBtnLight,
            vars
          }));
        }
      } catch (_) {}
    }
    return scheme;
  }

  function normalizeColorSchemePreset(raw, idx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const rawScheme = (raw.scheme && typeof raw.scheme === 'object') ? raw.scheme : raw;
    const scheme = normalizeColorScheme(Object.assign({}, rawScheme, { override: true }));
    const rawId = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
    const id = rawId && rawId.toLowerCase() !== 'default'
      ? rawId
      : `cs-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
    const rawName = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    const name = rawName || `Preset ${idx + 1}`;
    return { id, name, scheme };
  }

  function normalizeColorSchemePresets(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length && out.length < 30; i++) {
      const item = normalizeColorSchemePreset(list[i], i);
      if (!item) continue;
      if (seen.has(item.id)) {
        item.id = `cs-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      }
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }

  function buildColorSchemePresetExportPayload(name, scheme) {
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : 'Custom Scheme';
    const normScheme = normalizeColorScheme(Object.assign({}, scheme || state.colorScheme, { override: true }));
    return {
      type: COLOR_SCHEME_PRESET_TYPE,
      version: 1,
      name: cleanName,
      scheme: normScheme
    };
  }

  function parseColorSchemePresetFile(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) return null;
    let parsed = null;
    try {
      parsed = JSON.parse(rawText.trim());
    } catch (_) {
      return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

    const knownKeys = [
      'warmth', 'tint', 'chatBg', 'menuBg', 'panelBg', 'pillBg', 'collapsedBtnBg', 'composerBg', 'chatBubbleBg',
      'chatBubbleBorder', 'personaPickerBg', 'voicePickerBg',
      'noteBg', 'noteBubbleBg', 'noteBubbleBorder', 'noteInputBg', 'noteBtnBg',
      'composerRim', 'collapsedBtnEffect', 'rimStyle', 'rimWidth', 'rimGamma', 'rimBrightness',
      'glassWidth', 'glassHighlight', 'glassBaseEdge', 'glassSpread', 'glassInnerGlow',
      'bgGlassEnabled', 'bgGlassWidth', 'bgGlassHighlight', 'bgGlassBaseEdge', 'bgGlassSpread', 'bgGlassInnerGlow', 'bgGlassOpacity',
      'bgBevelEnabled', 'bgBevelWidth', 'bgBevelLight', 'bgBevelShadow', 'bgBevelSmooth', 'bgBevelOpacity',
      'chatGradient', 'chatGradientColor', 'chatTextBright', 'historyTitleBright', 'headerIconBright', 'folderIconBright',
      'brandLogoBright', 'accordionBright'
    ];
    let candidate = null;
    let name = '';

    if (parsed.type === COLOR_SCHEME_PRESET_TYPE && parsed.scheme && typeof parsed.scheme === 'object' && !Array.isArray(parsed.scheme)) {
      candidate = parsed.scheme;
      name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 40) : '';
    } else if (parsed.scheme && typeof parsed.scheme === 'object' && !Array.isArray(parsed.scheme) && knownKeys.some((k) => k in parsed.scheme)) {
      candidate = parsed.scheme;
      name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 40) : '';
    } else if (knownKeys.some((k) => k in parsed)) {
      candidate = parsed;
      name = typeof parsed.name === 'string' ? parsed.name.trim().slice(0, 40) : '';
    }

    if (!candidate) return null;
    const scheme = normalizeColorScheme(Object.assign({}, candidate, { override: true }));
    return { name: name || 'Imported Scheme', scheme };
  }

  function normalizePersonaVisual(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl.trim() : '';
    if (!/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,/i.test(dataUrl)) return null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
    return {
      name: name || 'Image',
      dataUrl
    };
  }

  function sanitizeApiKey(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00A0\x00-\x1F\x7F]/g, '')
      .trim()
      .replace(/^["'«»“”`]+|["'«»“”`]+$/g, '')
      .trim()
      .replace(/^(?:authorization\s*:\s*)?bearer\s+/i, '')
      .replace(/\s+/g, '')
      .replace(/[^\x21-\x7E]/g, '');
    return s.slice(0, 256);
  }

  function hashKeyShort(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${(h >>> 0).toString(36)}_${s.length}`;
  }

  function prependDefaultUrlScheme(raw) {
    const s = String(raw || '');
    if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
    const isLocalHost = /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}|[a-z0-9-]+\.local)(?::\d+)?(?:\/|$)/i.test(s);
    if (isLocalHost) return `http://${s}`;
    if (/^[^\/\s]+\.[^\/\s]+|^[^\/\s]+:\d+/.test(s)) return `https://${s}`;
    return s;
  }

  function normalizeEndpointUrl(v, opts = null) {
    if (typeof v !== 'string') return '';
    let s = v
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00A0\x00-\x1F\x7F]/g, '')
      .trim()
      .replace(/\s+/g, '')
      .slice(0, 320);
    if (!s || /^auto$/i.test(s)) return '';
    s = prependDefaultUrlScheme(s).replace(/\/+$/, '');
    const hadExplicitEndpoint = /\/(?:chat\/completions|audio\/speech|audio\/transcriptions|inference|models|messages|tts)$/i.test(s);
    const keepEndpointSuffix = Boolean(opts && opts.keepEndpointSuffix);
    if (!keepEndpointSuffix) {
      s = s
        .replace(/\/chat\/completions$/i, '')
        .replace(/\/audio\/speech$/i, '')
        .replace(/\/audio\/transcriptions$/i, '')
        .replace(/\/models$/i, '')
        .replace(/\/messages$/i, '')
        .replace(/\/tts$/i, '')
        .replace(/\/+$/, '');
    }
    if (opts && opts.forNativeGemini && /^https?:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?\/openai$/i.test(s)) {
      s = s.replace(/\/openai$/i, '');
    }
    if (opts && opts.forOpenAiCompat && /^https?:\/\/generativelanguage\.googleapis\.com\/v1(?:beta)?$/i.test(s)) {
      s += '/openai';
    }
    if (opts && opts.ensureV1 && !hadExplicitEndpoint && /^https?:\/\/[^\/]+$/i.test(s)) {
      s += '/v1';
    }
    return s;
  }

  function normalizeSelfHostUrl(v) {
    return normalizeEndpointUrl(v, { keepEndpointSuffix: true });
  }

  function detectProviderFromUrl(rawUrl) {
    const s = String(rawUrl || '').trim().toLowerCase();
    if (!s) return '';
    if (s.includes('openrouter.ai')) return 'openrouter';
    if (s.includes('generativelanguage.googleapis.com')) return 'gemini';
    if (s.includes('api.anthropic.com')) return 'anthropic';
    if (s.includes('api.openai.com')) return 'openai';
    if (s.includes('api.x.ai')) return 'xai';
    if (s.includes('api.deepseek.com')) return 'deepseek';
    if (s.includes('api.groq.com')) return 'groq';
    if (s.includes('api.mistral.ai')) return 'mistral';
    if (s.includes('api.elevenlabs.io')) return 'elevenlabs';
    if (s.includes('api.fish.audio')) return 'fish';
    return '';
  }

  function normalizeCustomApiProvider(v) {
    const s = String(v || '').trim().toLowerCase();
    return CUSTOM_API_PROVIDERS.some((p) => p.id === s) ? s : 'auto';
  }

  function detectCustomApiProvider(apiKey, explicitProvider = 'auto', explicitUrl = '') {
    const cleanUrl = normalizeEndpointUrl(explicitUrl);
    if (cleanUrl) {
      const fromUrl = detectProviderFromUrl(cleanUrl);
      if (fromUrl) return fromUrl;
      return 'custom';
    }
    const exp = normalizeCustomApiProvider(explicitProvider);
    if (exp !== 'auto') return exp;
    const k = sanitizeApiKey(apiKey);
    if (!k) return 'openrouter';
    if (/^sk-or-/i.test(k)) return 'openrouter';
    if (/^AIza/i.test(k)) return 'gemini';
    if (/^sk-ant-/i.test(k)) return 'anthropic';
    if (/^xai-/i.test(k)) return 'xai';
    if (/^gsk_/i.test(k)) return 'groq';
    if (/^sk_[A-Za-z0-9]{16,}$/.test(k)) return 'elevenlabs';
    if (/^sk-[a-f0-9]{32}$/.test(k)) return 'deepseek';
    if (/^sk-/i.test(k)) return 'openai';
    return 'custom';
  }

  function getProviderDisplayLabel(providerId, rawUrl = '') {
    const meta = CUSTOM_API_PROVIDER_META[providerId];
    if (meta && providerId !== 'custom') return meta.label;
    const cleanUrl = normalizeEndpointUrl(rawUrl);
    if (cleanUrl) {
      try {
        const u = new URL(cleanUrl);
        if (u.hostname) return u.hostname;
      } catch (_) {}
    }
    return (meta && meta.label) || 'Custom API';
  }

  function normalizeLockReasoning(v) {
    const s = String(v || '').trim().toLowerCase();
    if (s === 'none' || s === 'minimal' || s === 'low' || s === 'medium' || s === 'high' || s === 'xhigh') {
      return s;
    }
    return '';
  }

  function normalizePortableModelSlug(modelId) {
    let s = String(modelId || '').trim().toLowerCase();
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

  function extractPortableModelFamily(slug) {
    const s = String(slug || '').trim().toLowerCase();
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

  function resolvePortableModelId(targetModelId, catalogModels) {
    const target = String(targetModelId || '').trim();
    if (!target || !Array.isArray(catalogModels) || catalogModels.length === 0) {
      return { status: 'miss', matchedId: null, matchedModel: null };
    }
    const getId = (m) => (typeof m === 'string' ? m.trim() : String((m && m.id) || '').trim());
    const targetLower = target.toLowerCase();

    for (let i = 0; i < catalogModels.length; i++) {
      const id = getId(catalogModels[i]);
      if (id && id.toLowerCase() === targetLower) {
        return { status: 'exact', matchedId: id, matchedModel: catalogModels[i] };
      }
    }

    const targetSlug = normalizePortableModelSlug(target);
    if (targetSlug) {
      for (let i = 0; i < catalogModels.length; i++) {
        const id = getId(catalogModels[i]);
        if (id && normalizePortableModelSlug(id) === targetSlug) {
          return { status: 'slug', matchedId: id, matchedModel: catalogModels[i] };
        }
      }
    }

    const targetFamily = extractPortableModelFamily(targetSlug);
    if (targetFamily && targetFamily !== targetSlug) {
      for (let i = 0; i < catalogModels.length; i++) {
        const id = getId(catalogModels[i]);
        if (id && extractPortableModelFamily(normalizePortableModelSlug(id)) === targetFamily) {
          return { status: 'family', matchedId: id, matchedModel: catalogModels[i] };
        }
      }
    }

    return { status: 'miss', matchedId: null, matchedModel: null };
  }

  function normalizeCustomProviderEntry(raw, idx = 0) {
    if (typeof raw === 'string') {
      return {
        id: `cpk-${idx}`,
        apiKey: sanitizeApiKey(raw),
        url: ''
      };
    }
    const src = raw && typeof raw === 'object' ? raw : {};
    const id = typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 48)
      : `cpk-${idx}`;
    const apiKey = typeof src.apiKey === 'string'
      ? sanitizeApiKey(src.apiKey)
      : (typeof src.value === 'string' ? sanitizeApiKey(src.value) : '');
    const url = normalizeEndpointUrl(src.url || '');
    return { id, apiKey, url };
  }

  function normalizeCustomProviderEntries(list) {
    if (!Array.isArray(list) || list.length === 0) {
      return [{ id: 'cpk-0', apiKey: '', url: '' }];
    }
    const seen = new Set();
    const out = [];
    for (let i = 0; i < list.length && out.length < 24; i++) {
      const entry = normalizeCustomProviderEntry(list[i], i);
      if (seen.has(entry.id)) {
        entry.id = `cpk-${i}-${Math.random().toString(36).slice(2, 6)}`;
      }
      seen.add(entry.id);
      out.push(entry);
    }
    return out.length > 0 ? out : [{ id: 'cpk-0', apiKey: '', url: '' }];
  }

  function normalizeGlobalSelfHost(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: Boolean(src.enabled),
      url: normalizeSelfHostUrl(src.url || ''),
      apiKey: sanitizeApiKey(src.apiKey || ''),
      manualModel: typeof src.manualModel === 'string' ? src.manualModel.trim().slice(0, 160) : ''
    };
  }

  function normalizeCustomStt(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const mode = src.mode === 'self_host' ? 'self_host' : 'api';
    return {
      enabled: Boolean(src.enabled),
      mode,
      apiUrl: normalizeEndpointUrl(src.apiUrl || ''),
      apiKey: sanitizeApiKey(src.apiKey || ''),
      apiModel: typeof src.apiModel === 'string' ? src.apiModel.trim().slice(0, 160) : '',
      selfHostUrl: normalizeSelfHostUrl(src.selfHostUrl || ''),
      selfHostApiKey: sanitizeApiKey(src.selfHostApiKey || ''),
      selfHostModel: typeof src.selfHostModel === 'string' ? src.selfHostModel.trim().slice(0, 160) : ''
    };
  }

  const WEB_SEARCH_DEFAULTS = Object.freeze({
    enabled: true,
    apiKey: '',
    customUrl: ''
  });

  function normalizeWebSearchUrl(v) {
    if (typeof v !== 'string') return '';
    let s = v
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00A0\x00-\x1F\x7F]/g, '')
      .trim()
      .slice(0, 360);
    if (!s) return '';
    s = prependDefaultUrlScheme(s);
    if (!s.includes('?')) {
      s = s.replace(/\/+$/, '');
    }
    return s;
  }

  function normalizeWebSearch(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: src.enabled !== undefined ? Boolean(src.enabled) : WEB_SEARCH_DEFAULTS.enabled,
      apiKey: sanitizeApiKey(src.apiKey || ''),
      customUrl: normalizeWebSearchUrl(src.customUrl || '')
    };
  }

  function normalizePersona(raw, fallbackAccess = 'read_write', fallbackPersonaAccess = 'read') {
    const src = raw && typeof raw === 'object' ? raw : {};
    const fbAccess = normalizeAiHistoryAccess(fallbackAccess);
    const fbPersonaAccess = normalizeAiPersonaAccess(fallbackPersonaAccess);
    const mode = normalizePersonaMode(src.mode);
    const id = typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 64)
      : generatePersonaId();

    const hasEndpointFields =
      src.customModelEnabled !== undefined ||
      src.customApiEnabled !== undefined ||
      src.selfHostEnabled !== undefined;
    const rawLinkedModel = typeof src.linkedModel === 'string' ? src.linkedModel.trim().slice(0, 160) : '';

    let customModelEnabled = hasEndpointFields ? Boolean(src.customModelEnabled) : false;
    let customApiEnabled = hasEndpointFields ? Boolean(src.customApiEnabled) : false;
    let selfHostEnabled = hasEndpointFields ? Boolean(src.selfHostEnabled) : false;
    if (customApiEnabled && selfHostEnabled) {
      selfHostEnabled = false;
    }

    const customApiProvider = normalizeCustomApiProvider(src.customApiProvider);
    let customApiUrl = normalizeEndpointUrl(src.customApiUrl || '');
    if (!customApiUrl && src.customApiUrl === undefined && customApiProvider !== 'auto' && CUSTOM_API_PROVIDER_META[customApiProvider]) {
      customApiUrl = CUSTOM_API_PROVIDER_META[customApiProvider].baseUrl || '';
    }
    const customApiKey = sanitizeApiKey(src.customApiKey || '');
    const customApiModel = typeof src.customApiModel === 'string' ? src.customApiModel.trim().slice(0, 160) : '';
    const customApiReasoning = normalizeLockReasoning(src.customApiReasoning);

    const selfHostUrl = normalizeSelfHostUrl(src.selfHostUrl);
    const selfHostApiKey = sanitizeApiKey(src.selfHostApiKey || '');
    const selfHostModel = typeof src.selfHostModel === 'string' ? src.selfHostModel.trim().slice(0, 160) : '';
    const selfHostManualModel = typeof src.selfHostManualModel === 'string' ? src.selfHostManualModel.trim().slice(0, 160) : '';
    const selfHostReasoning = normalizeLockReasoning(src.selfHostReasoning);

    const customLockedModel = customModelEnabled
      ? (customApiEnabled ? customApiModel : (selfHostEnabled ? (selfHostManualModel || selfHostModel) : ''))
      : '';
    const isMirroredLegacyCustom =
      src.linkedReasoning === undefined &&
      customModelEnabled &&
      rawLinkedModel &&
      rawLinkedModel === customLockedModel;
    const linkedModel = isMirroredLegacyCustom ? '' : rawLinkedModel;
    const linkedReasoning = linkedModel ? normalizeLockReasoning(src.linkedReasoning) : '';

    return {
      id,
      name: typeof src.name === 'string' ? src.name.trim().slice(0, 64) : '',
      nickname: typeof src.nickname === 'string' ? src.nickname.trim().slice(0, 64) : '',
      mode,
      instructions: typeof src.instructions === 'string' ? src.instructions : '',
      hardRules: typeof src.hardRules === 'string'
        ? src.hardRules.replace(/\r\n/g, '\n').slice(0, CHAT_MEMORY_LIMITS.personaHardRulesMax)
        : '',
      lore: typeof src.lore === 'string' ? src.lore : '',
      scenario: typeof src.scenario === 'string' ? src.scenario : '',
      mesExample: typeof src.mesExample === 'string' ? src.mesExample : '',
      firstMes: typeof src.firstMes === 'string' ? src.firstMes : '',
      firstMesEnabled: src.firstMesEnabled !== undefined ? Boolean(src.firstMesEnabled) : true,
      alternateGreetings: normalizeAlternateGreetings(src.alternateGreetings),
      postHistoryInstructions: typeof src.postHistoryInstructions === 'string' ? src.postHistoryInstructions : '',
      linkedModel,
      linkedReasoning,
      customModelEnabled,
      customApiEnabled,
      customApiProvider,
      customApiUrl,
      customApiKey,
      customApiModel,
      customApiReasoning,
      selfHostEnabled,
      selfHostUrl,
      selfHostApiKey,
      selfHostModel,
      selfHostManualModel,
      selfHostReasoning,
      linkedVoice: typeof src.linkedVoice === 'string' ? src.linkedVoice.trim().slice(0, 64) : '',
      aiHistoryAccess: src.aiHistoryAccess !== undefined
        ? normalizeAiHistoryAccess(src.aiHistoryAccess)
        : fbAccess,
      aiPersonaAccess: src.aiPersonaAccess !== undefined
        ? normalizeAiPersonaAccess(src.aiPersonaAccess)
        : fbPersonaAccess,
      ttsSpeechMode: normalizeTtsSpeechMode(src.ttsSpeechMode),
      charCardEnabled: src.charCardEnabled !== undefined ? Boolean(src.charCardEnabled) : true,
      masterMode: Boolean(src.masterMode),
      loreEnabled: src.loreEnabled !== undefined ? Boolean(src.loreEnabled) : true,
      loreTokenBudget: clampLoreTokenBudget(src.loreTokenBudget),
      loreStickyTurns: clampLoreStickyTurns(src.loreStickyTurns),
      loreToolEnabled: src.loreToolEnabled !== undefined ? Boolean(src.loreToolEnabled) : (mode === 'workspace'),
      loreShadowPrefetch: Boolean(src.loreShadowPrefetch),
      userNameOverride: typeof src.userNameOverride === 'string' ? src.userNameOverride.trim().slice(0, 48) : '',
      userBioOverride: typeof src.userBioOverride === 'string' ? src.userBioOverride.replace(/\r\n/g, '\n').trim().slice(0, 2000) : '',
      cardMeta: normalizeCardMeta(src.cardMeta),
      avatar: normalizePersonaVisual(src.avatar),
      pillBg: normalizePersonaVisual(src.pillBg),
      hfRingColor: normalizeHexColor(src.hfRingColor)
    };
  }

  function getPersonaLockedModelId(persona) {
    if (!persona || typeof persona !== 'object') return '';
    if (persona.customModelEnabled) {
      if (persona.customApiEnabled) {
        return typeof persona.customApiModel === 'string' ? persona.customApiModel.trim() : '';
      }
      if (persona.selfHostEnabled) {
        const man = typeof persona.selfHostManualModel === 'string' ? persona.selfHostManualModel.trim() : '';
        const sel = typeof persona.selfHostModel === 'string' ? persona.selfHostModel.trim() : '';
        return man || sel;
      }
    }
    return typeof persona.linkedModel === 'string' ? persona.linkedModel.trim() : '';
  }

  function findGlobalKeyForProvider(providerId) {
    const want = String(providerId || '').toLowerCase();
    if (!want) return null;
    if (want === 'openrouter') {
      const mainOr = sanitizeApiKey(state.apiKeys && state.apiKeys.openrouter);
      if (mainOr) {
        return { apiKey: mainOr, url: OPENROUTER_API_BASE, source: 'Main OpenRouter Key' };
      }
    }
    const entries = Array.isArray(state.customProviderKeys) ? state.customProviderKeys : [];
    for (let i = 0; i < entries.length; i++) {
      const e = normalizeCustomProviderEntry(entries[i], i);
      if (!e.apiKey) continue;
      if (detectCustomApiProvider(e.apiKey, 'auto', e.url) === want) {
        return {
          apiKey: e.apiKey,
          url: e.url || (CUSTOM_API_PROVIDER_META[want] && CUSTOM_API_PROVIDER_META[want].baseUrl) || '',
          source: `AI Providers #${i + 1}`
        };
      }
    }
    if (want === 'elevenlabs') {
      const legacyEl = sanitizeApiKey(state.apiKeys && state.apiKeys.elevenlabs);
      if (legacyEl) {
        return { apiKey: legacyEl, url: CUSTOM_API_PROVIDER_META.elevenlabs.baseUrl, source: 'ElevenLabs Key' };
      }
    }
    return null;
  }

  function buildCustomApiEndpointObject(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const ownKey = sanitizeApiKey(o.apiKey || '');
    const rawExplicitUrl = typeof o.url === 'string' ? normalizeSelfHostUrl(o.url) : '';
    const explicitUrl = normalizeEndpointUrl(rawExplicitUrl, { forOpenAiCompat: true });
    const explicitProvider = normalizeCustomApiProvider(o.explicitProvider);
    const provider = detectCustomApiProvider(ownKey, explicitProvider, explicitUrl);
    const meta = CUSTOM_API_PROVIDER_META[provider] || CUSTOM_API_PROVIDER_META.custom;
    const baseUrl = explicitUrl || meta.baseUrl || '';
    const isOpenRouter = Boolean(provider === 'openrouter' || baseUrl.toLowerCase().includes('openrouter.ai'));
    const protocol = provider === 'anthropic' ? 'anthropic' : 'openai';
    const chatUrl = /\/chat\/completions$/i.test(rawExplicitUrl) ? rawExplicitUrl : '';

    let apiKey = ownKey;
    let usesGlobalKey = false;
    let keySource = o.keySource || (o.scope === 'persona' ? 'Persona Custom API Key' : 'Custom API Key');

    if (!ownKey && (isOpenRouter || provider !== 'custom')) {
      const globalMatch = findGlobalKeyForProvider(isOpenRouter ? 'openrouter' : provider);
      if (globalMatch && globalMatch.apiKey) {
        apiKey = globalMatch.apiKey;
        usesGlobalKey = true;
        keySource = globalMatch.source || (isOpenRouter ? 'Main OpenRouter Key' : 'AI Providers');
      } else if (isOpenRouter) {
        usesGlobalKey = true;
        keySource = 'Main OpenRouter Key';
      }
    }

    const keySig = apiKey ? hashKeyShort(apiKey) : 'nokey';
    const baseLabel = getProviderDisplayLabel(provider, explicitUrl || baseUrl);
    const sharesAppOr = Boolean(usesGlobalKey && isOpenRouter && (!explicitUrl || baseUrl === OPENROUTER_API_BASE) && keySource === 'Main OpenRouter Key');
    const cacheKey = sharesAppOr
      ? 'app:openrouter'
      : `api:${provider}:${baseUrl || 'nourl'}:${keySig}`;
    return {
      mode: o.mode || 'custom_api',
      scope: o.scope || 'custom_api',
      protocol,
      provider,
      explicitProvider,
      explicitUrl,
      chatUrl,
      providerLabel: o.labelPrefix ? `${o.labelPrefix} · ${baseLabel}` : baseLabel,
      shortLabel: baseLabel,
      keySource,
      isOpenRouter,
      baseUrl,
      apiKey,
      usesGlobalKey,
      lockedModel: typeof o.lockedModel === 'string' ? o.lockedModel.trim() : '',
      lockedReasoning: normalizeLockReasoning(o.lockedReasoning),
      cacheKey
    };
  }

  function buildSelfHostEndpointObject(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const rawUrl = normalizeSelfHostUrl(o.url || '');
    const explicitChatPath = /\/chat\/completions$/i.test(rawUrl) ? rawUrl : '';
    const baseUrl = normalizeEndpointUrl(rawUrl, { ensureV1: !explicitChatPath });
    const apiKey = sanitizeApiKey(o.apiKey || '');
    const keySig = apiKey ? hashKeyShort(apiKey) : 'nokey';
    let hostLabel = 'Self-Host';
    if (baseUrl) {
      try {
        const u = new URL(baseUrl);
        if (u.host) hostLabel = `Self-Host (${u.host})`;
      } catch (_) {}
    }
    return {
      mode: 'self_host',
      scope: o.scope || 'self_host',
      protocol: 'openai',
      provider: 'self_host',
      explicitProvider: 'self_host',
      explicitUrl: rawUrl,
      chatUrl: explicitChatPath,
      providerLabel: o.labelPrefix ? `${o.labelPrefix} · Self-Host` : hostLabel,
      shortLabel: 'Self-Host',
      keySource: o.keySource || (o.scope === 'persona' ? 'Persona Self-Host' : 'Global Self-Host'),
      isOpenRouter: false,
      baseUrl,
      apiKey,
      usesGlobalKey: false,
      lockedModel: typeof o.lockedModel === 'string' ? o.lockedModel.trim() : '',
      lockedReasoning: normalizeLockReasoning(o.lockedReasoning),
      cacheKey: `sh:${baseUrl || 'empty'}:${keySig}`
    };
  }

  function buildGlobalOpenRouterEndpoint(lockedModel = '', lockedReasoning = '') {
    return {
      mode: 'app',
      scope: 'app',
      protocol: 'openai',
      provider: 'openrouter',
      explicitProvider: 'openrouter',
      explicitUrl: '',
      chatUrl: '',
      providerLabel: 'OpenRouter',
      shortLabel: 'OpenRouter',
      keySource: 'Main OpenRouter Key',
      isOpenRouter: true,
      baseUrl: OPENROUTER_API_BASE,
      apiKey: sanitizeApiKey(state.apiKeys && state.apiKeys.openrouter),
      usesGlobalKey: true,
      lockedModel: typeof lockedModel === 'string' ? lockedModel.trim() : '',
      lockedReasoning: lockedModel ? normalizeLockReasoning(lockedReasoning) : '',
      cacheKey: 'app:openrouter'
    };
  }

  function getGlobalLlmEndpoints() {
    const out = [];
    const seenKeys = new Set();
    const seenCreds = new Set();
    const labelCounts = Object.create(null);

    const pushUnique = (ep) => {
      if (!ep || !ep.cacheKey || seenKeys.has(ep.cacheKey)) return;
      const credSig = `${ep.provider}|${String(ep.baseUrl || '').toLowerCase()}|${ep.apiKey || ''}`;
      if (seenCreds.has(credSig)) return;
      seenKeys.add(ep.cacheKey);
      seenCreds.add(credSig);
      const baseLbl = ep.providerLabel || ep.shortLabel || 'Endpoint';
      labelCounts[baseLbl] = (labelCounts[baseLbl] || 0) + 1;
      if (labelCounts[baseLbl] > 1 && ep.keySource) {
        ep.providerLabel = `${baseLbl} (${ep.keySource})`;
      }
      out.push(ep);
    };

    const gsh = normalizeGlobalSelfHost(state.globalSelfHost);
    if (gsh.enabled && gsh.url) {
      pushUnique(buildSelfHostEndpointObject({
        url: gsh.url,
        apiKey: gsh.apiKey,
        lockedModel: gsh.manualModel || '',
        scope: 'global_self_host',
        keySource: 'Global Self-Host'
      }));
    }

    const orKey = sanitizeApiKey(state.apiKeys && state.apiKeys.openrouter);
    if (orKey) {
      pushUnique(buildGlobalOpenRouterEndpoint('', ''));
    }

    const customEntries = Array.isArray(state.customProviderKeys) ? state.customProviderKeys : [];
    for (let i = 0; i < customEntries.length; i++) {
      const entry = normalizeCustomProviderEntry(customEntries[i], i);
      if (!entry.apiKey && !entry.url) continue;
      const prov = detectCustomApiProvider(entry.apiKey, 'auto', entry.url);
      if (prov === 'elevenlabs' || prov === 'fish') continue;
      if (prov === 'custom' && !entry.url) continue;
      if (!entry.apiKey && prov !== 'custom') continue;
      pushUnique(buildCustomApiEndpointObject({
        apiKey: entry.apiKey,
        url: entry.url,
        explicitProvider: 'auto',
        mode: 'custom_api',
        scope: 'global_api',
        keySource: `AI Providers #${i + 1}`
      }));
    }

    if (out.length === 0) {
      pushUnique(buildGlobalOpenRouterEndpoint('', ''));
    }
    return out;
  }

  function getPersonaEndpointConfig(personaOverride = null) {
    const p = (personaOverride && typeof personaOverride === 'object')
      ? personaOverride
      : (state.personaDraft && typeof state.personaDraft === 'object' ? state.personaDraft : getActivePersona());

    if (p && p.customModelEnabled) {
      if (p.customApiEnabled) {
        return buildCustomApiEndpointObject({
          apiKey: p.customApiKey,
          url: p.customApiUrl,
          explicitProvider: p.customApiProvider,
          lockedModel: p.customApiModel,
          lockedReasoning: p.customApiReasoning,
          mode: 'custom_api',
          scope: 'persona',
          labelPrefix: 'Persona',
          keySource: 'Persona Custom API Key'
        });
      }
      if (p.selfHostEnabled) {
        const manualModel = typeof p.selfHostManualModel === 'string' ? p.selfHostManualModel.trim() : '';
        const pickedModel = typeof p.selfHostModel === 'string' ? p.selfHostModel.trim() : '';
        return buildSelfHostEndpointObject({
          url: p.selfHostUrl,
          apiKey: p.selfHostApiKey,
          lockedModel: manualModel || pickedModel,
          lockedReasoning: p.selfHostReasoning,
          scope: 'persona',
          labelPrefix: 'Persona',
          keySource: 'Persona Self-Host'
        });
      }
    }

    const globalLockedModel = (p && typeof p.linkedModel === 'string') ? p.linkedModel.trim() : '';
    const globalLockedReasoning = globalLockedModel ? normalizeLockReasoning(p && p.linkedReasoning) : '';

    const gsh = normalizeGlobalSelfHost(state.globalSelfHost);
    if (gsh.enabled && gsh.url) {
      return buildSelfHostEndpointObject({
        url: gsh.url,
        apiKey: gsh.apiKey,
        lockedModel: globalLockedModel || gsh.manualModel || '',
        lockedReasoning: globalLockedReasoning,
        scope: 'global_self_host',
        keySource: 'Global Self-Host'
      });
    }

    const orKey = sanitizeApiKey(state.apiKeys && state.apiKeys.openrouter);
    if (orKey) {
      return buildGlobalOpenRouterEndpoint(globalLockedModel, globalLockedReasoning);
    }

    const globals = getGlobalLlmEndpoints();
    if (globals.length > 0) {
      const first = Object.assign({}, globals[0]);
      if (globalLockedModel) {
        first.lockedModel = globalLockedModel;
        first.lockedReasoning = globalLockedReasoning;
      }
      return first;
    }

    return buildGlobalOpenRouterEndpoint(globalLockedModel, globalLockedReasoning);
  }

  function getAvailableLlmEndpoints(personaOverride = null) {
    const p = (personaOverride && typeof personaOverride === 'object')
      ? personaOverride
      : (state.personaDraft && typeof state.personaDraft === 'object' ? state.personaDraft : getActivePersona());
    const out = [];
    const seen = new Set();
    const pushUnique = (ep) => {
      if (!ep || !ep.cacheKey || seen.has(ep.cacheKey)) return;
      seen.add(ep.cacheKey);
      out.push(ep);
    };

    if (p && p.customModelEnabled && (p.customApiEnabled || p.selfHostEnabled)) {
      pushUnique(getPersonaEndpointConfig(p));
    }

    const globals = getGlobalLlmEndpoints();
    for (let i = 0; i < globals.length; i++) {
      pushUnique(globals[i]);
    }
    return out;
  }

  function resolveLlmEndpointByKey(cacheKey, personaOverride = null) {
    const key = typeof cacheKey === 'string' ? cacheKey.trim() : '';
    if (!key) return null;
    const all = getAvailableLlmEndpoints(personaOverride);
    return all.find((ep) => ep && ep.cacheKey === key) || null;
  }

  function getActiveSessionLlmEndpoint(personaOverride = null) {
    if (personaOverride && typeof personaOverride === 'object') {
      return getPersonaEndpointConfig(personaOverride);
    }
    if (state.activeLlmEndpointKey) {
      const hit = resolveLlmEndpointByKey(state.activeLlmEndpointKey, null);
      if (hit) return hit;
    }
    return getPersonaEndpointConfig(null);
  }

  function getVoiceEndpointConfig(voicePresetOverride = null) {
    const vp = (voicePresetOverride && typeof voicePresetOverride === 'object')
      ? voicePresetOverride
      : (state.voiceDraft && typeof state.voiceDraft === 'object' ? state.voiceDraft : null);

    if (vp && vp.customModelEnabled) {
      if (vp.selfHostEnabled) {
        const rawUrl = normalizeSelfHostUrl(vp.selfHostUrl || '');
        const speechUrl = /\/audio\/speech$/i.test(rawUrl) ? rawUrl : '';
        const baseUrl = normalizeEndpointUrl(rawUrl, { ensureV1: !speechUrl });
        return {
          mode: 'self_host',
          protocol: 'openai',
          provider: 'self_host',
          providerLabel: 'Self-Host',
          keySource: 'Voice Self-Host',
          isOpenRouter: false,
          baseUrl,
          speechUrl,
          explicitUrl: rawUrl,
          apiKey: sanitizeApiKey(vp.selfHostApiKey || ''),
          model: typeof vp.selfHostModel === 'string' ? vp.selfHostModel.trim() : '',
          voice: typeof vp.selfHostVoice === 'string' ? vp.selfHostVoice.trim() : ''
        };
      }
      if (vp.customApiEnabled) {
        const ownKey = sanitizeApiKey(vp.customApiKey || '');
        const rawUrl = normalizeSelfHostUrl(vp.customApiUrl || '');
        const speechUrl = /\/(?:audio\/speech|tts)$/i.test(rawUrl) ? rawUrl : '';
        const explicitUrl = normalizeEndpointUrl(rawUrl, { forNativeGemini: true });
        const provider = detectCustomApiProvider(ownKey, 'auto', explicitUrl);
        const meta = CUSTOM_API_PROVIDER_META[provider] || CUSTOM_API_PROVIDER_META.custom;
        const defaultBase = provider === 'gemini'
          ? normalizeEndpointUrl(meta.baseUrl || '', { forNativeGemini: true })
          : (meta.baseUrl || '');
        const baseUrl = explicitUrl || defaultBase;
        const isOpenRouter = Boolean(provider === 'openrouter' || baseUrl.toLowerCase().includes('openrouter.ai'));
        let apiKey = ownKey;
        let keySource = 'Voice Custom API Key';
        if (!ownKey && (isOpenRouter || provider !== 'custom')) {
          const globalMatch = findGlobalKeyForProvider(isOpenRouter ? 'openrouter' : provider);
          if (globalMatch && globalMatch.apiKey) {
            apiKey = globalMatch.apiKey;
            keySource = globalMatch.source || 'AI Providers';
          }
        }
        const voiceProtocol = isOpenRouter
          ? 'openai'
          : (provider === 'elevenlabs' || provider === 'fish' || provider === 'gemini' || provider === 'xai' || provider === 'mistral'
            ? provider
            : 'openai');
        return {
          mode: 'custom_api',
          protocol: voiceProtocol,
          provider,
          providerLabel: getProviderDisplayLabel(provider, explicitUrl || baseUrl),
          keySource,
          isOpenRouter,
          baseUrl,
          speechUrl,
          explicitUrl,
          apiKey,
          model: typeof vp.customApiModel === 'string' ? vp.customApiModel.trim() : '',
          voice: typeof vp.customApiVoice === 'string' ? vp.customApiVoice.trim() : ''
        };
      }
    }

    const effTtsId = vp && typeof vp.ttsId === 'string' && vp.ttsId.trim()
      ? vp.ttsId.trim()
      : (state.ttsId || TTS_MODELS[0].id);
    if (effTtsId === 'elevenlabs-byok') {
      const el = findGlobalKeyForProvider('elevenlabs');
      return {
        mode: 'app',
        protocol: 'elevenlabs',
        provider: 'elevenlabs',
        providerLabel: 'ElevenLabs BYOK',
        keySource: (el && el.source) || 'ElevenLabs Key',
        isOpenRouter: false,
        baseUrl: (el && el.url) || 'https://api.elevenlabs.io/v1',
        speechUrl: '',
        explicitUrl: '',
        apiKey: (el && el.apiKey) || sanitizeApiKey(state.apiKeys && state.apiKeys.elevenlabs),
        model: ELEVEN_BYOK_MODEL_ID,
        voice: (vp && vp.voice) || ''
      };
    }

    const orMatch = findGlobalKeyForProvider('openrouter');
    return {
      mode: 'app',
      protocol: 'openai',
      provider: 'openrouter',
      providerLabel: 'OpenRouter',
      keySource: (orMatch && orMatch.source) || 'Main OpenRouter Key',
      isOpenRouter: true,
      baseUrl: OPENROUTER_API_BASE,
      speechUrl: '',
      explicitUrl: '',
      apiKey: (orMatch && orMatch.apiKey) || '',
      model: effTtsId,
      voice: (vp && vp.voice) || ''
    };
  }

  function getSttEndpointConfig() {
    const cs = normalizeCustomStt(state.customStt);
    const isHttpsPage = typeof window !== 'undefined' && window.location && window.location.protocol === 'https:';
    if (cs.enabled) {
      if (cs.mode === 'self_host') {
        const rawUrl = normalizeSelfHostUrl(cs.selfHostUrl);
        if (!rawUrl) {
          return { error: 'Self-Host STT URL is not set. Open Settings → Microphone / STT.' };
        }
        if (/^http:\/\//i.test(rawUrl) && isHttpsPage) {
          return { error: 'Self-Host STT URL uses http:// from an HTTPS page (blocked by Mixed Content). Use an https:// proxy/tunnel.' };
        }
        let url;
        if (/\/(?:audio\/transcriptions|inference)$/i.test(rawUrl)) {
          url = rawUrl;
        } else {
          const base = normalizeEndpointUrl(rawUrl, { ensureV1: true });
          url = `${base}/audio/transcriptions`;
        }
        return {
          mode: 'self_host',
          url,
          apiKey: cs.selfHostApiKey,
          model: cs.selfHostModel || 'whisper-1',
          isOpenRouter: false,
          providerLabel: 'Self-Host',
          keySource: 'Self-Host STT'
        };
      }

      const ownKey = cs.apiKey;
      const explicitUrl = cs.apiUrl;
      let provider = detectCustomApiProvider(ownKey, 'auto', explicitUrl);
      if (!explicitUrl && !ownKey) provider = 'openai';
      const meta = CUSTOM_API_PROVIDER_META[provider] || CUSTOM_API_PROVIDER_META.custom;
      const baseUrl = explicitUrl || meta.baseUrl || '';
      if (!baseUrl) {
        return { error: 'STT Endpoint URL is required for this API key. Pick a provider preset or enter a URL in Settings → Microphone / STT.' };
      }
      if (/^http:\/\//i.test(baseUrl) && isHttpsPage) {
        return { error: 'Custom STT URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.' };
      }
      const isOpenRouter = Boolean(provider === 'openrouter' || baseUrl.toLowerCase().includes('openrouter.ai'));
      let apiKey = ownKey;
      let keySource = 'Custom STT Key';
      if (!ownKey && (isOpenRouter || provider !== 'custom')) {
        const globalMatch = findGlobalKeyForProvider(isOpenRouter ? 'openrouter' : provider);
        if (globalMatch && globalMatch.apiKey) {
          apiKey = globalMatch.apiKey;
          keySource = globalMatch.source || 'AI Providers';
        }
      }
      if (!apiKey && provider !== 'custom') {
        return { error: `${getProviderDisplayLabel(provider, baseUrl)} STT API key is not set. Open Settings → Microphone / STT.` };
      }
      const cleanBase = baseUrl.replace(/\/+$/, '');
      const url = /\/audio\/transcriptions$/i.test(cleanBase) ? cleanBase : `${cleanBase}/audio/transcriptions`;
      const defaultModel = provider === 'groq'
        ? 'whisper-large-v3-turbo'
        : (provider === 'openai' ? 'whisper-1' : (provider === 'mistral' ? 'voxtral-mini-latest' : state.sttId));
      return {
        mode: 'custom_api',
        url,
        apiKey,
        model: cs.apiModel || defaultModel,
        isOpenRouter,
        providerLabel: getProviderDisplayLabel(provider, baseUrl),
        keySource
      };
    }

    const orMatch = findGlobalKeyForProvider('openrouter');
    if (!orMatch || !orMatch.apiKey) {
      return { error: 'OpenRouter Key is not set. Open Settings and enter your OpenRouter Key (or enable Custom STT Provider).' };
    }
    return {
      mode: 'app',
      url: `${OPENROUTER_API_BASE}/audio/transcriptions`,
      apiKey: orMatch.apiKey,
      model: state.sttId,
      isOpenRouter: true,
      providerLabel: 'OpenRouter',
      keySource: orMatch.source || 'Main OpenRouter Key'
    };
  }

  function resolveWebSearchBackend(activeEndpointOverride = null) {
    const ws = normalizeWebSearch(state.webSearch);
    if (!ws.enabled) {
      return {
        available: false,
        id: 'off',
        label: 'Off',
        source: 'off',
        keySource: 'Off',
        apiKey: '',
        url: '',
        isOpenRouter: false,
        provider: 'off'
      };
    }

    if (ws.customUrl) {
      let hostLabel = 'Custom URL';
      try {
        const u = new URL(ws.customUrl.replace(/\{query\}/gi, 'test'));
        if (u.hostname) hostLabel = u.hostname;
      } catch (_) {}
      return {
        available: true,
        id: 'custom_url',
        label: hostLabel,
        source: 'custom',
        keySource: 'Web Search Custom URL',
        apiKey: ws.apiKey,
        url: ws.customUrl,
        isOpenRouter: false,
        provider: 'custom_url'
      };
    }

    if (ws.apiKey) {
      if (/^tvly-/i.test(ws.apiKey)) {
        return {
          available: true,
          id: 'tavily',
          label: 'Tavily',
          source: 'byok',
          keySource: 'Web Search Key (Tavily)',
          apiKey: ws.apiKey,
          url: 'https://api.tavily.com/search',
          isOpenRouter: false,
          provider: 'tavily'
        };
      }
      return {
        available: true,
        id: 'serper',
        label: 'Serper',
        source: 'byok',
        keySource: 'Web Search Key (Serper)',
        apiKey: ws.apiKey,
        url: 'https://google.serper.dev/search',
        isOpenRouter: false,
        provider: 'serper'
      };
    }

    const activeEp = (activeEndpointOverride && typeof activeEndpointOverride === 'object')
      ? activeEndpointOverride
      : getActiveSessionLlmEndpoint();
    const activeKey = sanitizeApiKey(activeEp && activeEp.apiKey);

    if (activeEp && activeEp.isOpenRouter && activeKey) {
      return {
        available: true,
        id: 'openrouter',
        label: 'OpenRouter',
        source: 'active',
        keySource: activeEp.keySource || 'Active OpenRouter Key',
        apiKey: activeKey,
        url: OPENROUTER_API_BASE,
        isOpenRouter: true,
        provider: 'openrouter'
      };
    }
    if (activeEp && activeEp.provider === 'gemini' && activeKey) {
      return {
        available: true,
        id: 'gemini',
        label: 'Google AI Studio',
        source: 'active',
        keySource: activeEp.keySource || 'Active Gemini Key',
        apiKey: activeKey,
        url: 'https://generativelanguage.googleapis.com/v1beta',
        isOpenRouter: false,
        provider: 'gemini'
      };
    }
    if (activeEp && activeEp.provider === 'openai' && activeKey) {
      return {
        available: true,
        id: 'openai',
        label: 'OpenAI',
        source: 'active',
        keySource: activeEp.keySource || 'Active OpenAI Key',
        apiKey: activeKey,
        url: activeEp.baseUrl || 'https://api.openai.com/v1',
        isOpenRouter: false,
        provider: 'openai'
      };
    }

    const globalOr = findGlobalKeyForProvider('openrouter');
    if (globalOr && globalOr.apiKey) {
      return {
        available: true,
        id: 'openrouter',
        label: 'OpenRouter',
        source: 'fallback',
        keySource: globalOr.source || 'Main OpenRouter Key',
        apiKey: globalOr.apiKey,
        url: OPENROUTER_API_BASE,
        isOpenRouter: true,
        provider: 'openrouter'
      };
    }

    const globalGem = findGlobalKeyForProvider('gemini');
    if (globalGem && globalGem.apiKey) {
      return {
        available: true,
        id: 'gemini',
        label: 'Google AI Studio',
        source: 'fallback',
        keySource: globalGem.source || 'AI Providers',
        apiKey: globalGem.apiKey,
        url: 'https://generativelanguage.googleapis.com/v1beta',
        isOpenRouter: false,
        provider: 'gemini'
      };
    }

    const globalOai = findGlobalKeyForProvider('openai');
    if (globalOai && globalOai.apiKey) {
      return {
        available: true,
        id: 'openai',
        label: 'OpenAI',
        source: 'fallback',
        keySource: globalOai.source || 'AI Providers',
        apiKey: globalOai.apiKey,
        url: globalOai.url || 'https://api.openai.com/v1',
        isOpenRouter: false,
        provider: 'openai'
      };
    }

    return {
      available: false,
      id: 'none',
      label: 'No API key',
      source: 'none',
      keySource: 'None',
      apiKey: '',
      url: '',
      isOpenRouter: false,
      provider: 'none'
    };
  }

  function isPersonaDraftDirty(draft, saved) {
    if (!draft || !saved) return false;

    const normLine = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const normBody = (v) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n') : '');

    if (normLine(draft.name, 64) !== normLine(saved.name, 64)) return true;
    if (normLine(draft.nickname, 64) !== normLine(saved.nickname, 64)) return true;
    const dCharName = draft.cardMeta && typeof draft.cardMeta.charName === 'string' ? normLine(draft.cardMeta.charName, 64) : '';
    const sCharName = saved.cardMeta && typeof saved.cardMeta.charName === 'string' ? normLine(saved.cardMeta.charName, 64) : '';
    if (dCharName !== sCharName) return true;

    const dMode = normalizePersonaMode(draft.mode);
    const sMode = normalizePersonaMode(saved.mode);
    if (dMode !== sMode) return true;

    if (normBody(draft.instructions) !== normBody(saved.instructions)) return true;
    if (
      normBody(draft.hardRules).slice(0, CHAT_MEMORY_LIMITS.personaHardRulesMax) !==
      normBody(saved.hardRules).slice(0, CHAT_MEMORY_LIMITS.personaHardRulesMax)
    ) return true;
    if (normBody(draft.lore) !== normBody(saved.lore)) return true;
    if (normBody(draft.scenario) !== normBody(saved.scenario)) return true;
    if (normBody(draft.mesExample) !== normBody(saved.mesExample)) return true;
    if (normBody(draft.firstMes) !== normBody(saved.firstMes)) return true;
    if (Boolean(draft.firstMesEnabled !== false) !== Boolean(saved.firstMesEnabled !== false)) return true;
    if (normBody(draft.postHistoryInstructions) !== normBody(saved.postHistoryInstructions)) return true;

    const dAlts = normalizeAlternateGreetings(draft.alternateGreetings);
    const sAlts = normalizeAlternateGreetings(saved.alternateGreetings);
    if (dAlts.length !== sAlts.length) return true;
    for (let i = 0; i < dAlts.length; i++) {
      if (dAlts[i] !== sAlts[i]) return true;
    }

    const dLinkedModel = normLine(draft.linkedModel, 160);
    const sLinkedModel = normLine(saved.linkedModel, 160);
    if (dLinkedModel !== sLinkedModel) return true;
    const dLinkedReason = dLinkedModel ? normalizeLockReasoning(draft.linkedReasoning) : '';
    const sLinkedReason = sLinkedModel ? normalizeLockReasoning(saved.linkedReasoning) : '';
    if (dLinkedReason !== sLinkedReason) return true;

    if (Boolean(draft.customModelEnabled) !== Boolean(saved.customModelEnabled)) return true;
    if (Boolean(draft.customApiEnabled) !== Boolean(saved.customApiEnabled)) return true;
    if (normalizeCustomApiProvider(draft.customApiProvider) !== normalizeCustomApiProvider(saved.customApiProvider)) return true;
    if (normalizeEndpointUrl(draft.customApiUrl || '') !== normalizeEndpointUrl(saved.customApiUrl || '')) return true;
    if (sanitizeApiKey(draft.customApiKey || '') !== sanitizeApiKey(saved.customApiKey || '')) return true;
    if (normLine(draft.customApiModel, 160) !== normLine(saved.customApiModel, 160)) return true;
    if (normalizeLockReasoning(draft.customApiReasoning) !== normalizeLockReasoning(saved.customApiReasoning)) return true;

    if (Boolean(draft.selfHostEnabled) !== Boolean(saved.selfHostEnabled)) return true;
    if (normalizeSelfHostUrl(draft.selfHostUrl) !== normalizeSelfHostUrl(saved.selfHostUrl)) return true;
    if (sanitizeApiKey(draft.selfHostApiKey || '') !== sanitizeApiKey(saved.selfHostApiKey || '')) return true;
    if (normLine(draft.selfHostModel, 160) !== normLine(saved.selfHostModel, 160)) return true;
    if (normLine(draft.selfHostManualModel, 160) !== normLine(saved.selfHostManualModel, 160)) return true;
    if (normalizeLockReasoning(draft.selfHostReasoning) !== normalizeLockReasoning(saved.selfHostReasoning)) return true;

    if (normLine(draft.linkedVoice, 64) !== normLine(saved.linkedVoice, 64)) return true;

    if (normalizeAiHistoryAccess(draft.aiHistoryAccess) !== normalizeAiHistoryAccess(saved.aiHistoryAccess)) {
      return true;
    }

    if (normalizeAiPersonaAccess(draft.aiPersonaAccess) !== normalizeAiPersonaAccess(saved.aiPersonaAccess)) {
      return true;
    }

    if (normalizeTtsSpeechMode(draft.ttsSpeechMode) !== normalizeTtsSpeechMode(saved.ttsSpeechMode)) {
      return true;
    }

    if (Boolean(draft.charCardEnabled !== false) !== Boolean(saved.charCardEnabled !== false)) return true;
    if (Boolean(draft.masterMode) !== Boolean(saved.masterMode)) return true;
    if (Boolean(draft.loreEnabled !== false) !== Boolean(saved.loreEnabled !== false)) return true;
    if (clampLoreTokenBudget(draft.loreTokenBudget) !== clampLoreTokenBudget(saved.loreTokenBudget)) return true;
    if (clampLoreStickyTurns(draft.loreStickyTurns) !== clampLoreStickyTurns(saved.loreStickyTurns)) return true;

    const dTool = draft.loreToolEnabled !== undefined ? Boolean(draft.loreToolEnabled) : (dMode === 'workspace');
    const sTool = saved.loreToolEnabled !== undefined ? Boolean(saved.loreToolEnabled) : (sMode === 'workspace');
    if (dTool !== sTool) return true;

    if (Boolean(draft.loreShadowPrefetch) !== Boolean(saved.loreShadowPrefetch)) return true;

    if (normLine(draft.userNameOverride, 48) !== normLine(saved.userNameOverride, 48)) return true;
    if (normBody(draft.userBioOverride).trim().slice(0, 2000) !== normBody(saved.userBioOverride).trim().slice(0, 2000)) return true;

    const dAv = normalizePersonaVisual(draft.avatar);
    const sAv = normalizePersonaVisual(saved.avatar);
    if ((dAv ? dAv.dataUrl : '') !== (sAv ? sAv.dataUrl : '') || (dAv ? dAv.name : '') !== (sAv ? sAv.name : '')) {
      return true;
    }

    const dBg = normalizePersonaVisual(draft.pillBg);
    const sBg = normalizePersonaVisual(saved.pillBg);
    if ((dBg ? dBg.dataUrl : '') !== (sBg ? sBg.dataUrl : '') || (dBg ? dBg.name : '') !== (sBg ? sBg.name : '')) {
      return true;
    }

    if (normalizeHexColor(draft.hfRingColor) !== normalizeHexColor(saved.hfRingColor)) {
      return true;
    }

    return false;
  }

  function getActivePersona() {
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length === 0) return null;
    const idx = Math.max(0, Math.min(list.length - 1, Number(state.activePersonaIndex) || 0));
    return list[idx] || list[0] || null;
  }

  function getPersonaAiHistoryAccess() {
    const draft = state.personaDraft;
    if (draft && typeof draft === 'object' && draft.aiHistoryAccess !== undefined) {
      return normalizeAiHistoryAccess(draft.aiHistoryAccess);
    }
    const active = getActivePersona();
    if (active && active.aiHistoryAccess !== undefined) {
      return normalizeAiHistoryAccess(active.aiHistoryAccess);
    }
    return normalizeAiHistoryAccess(state.aiHistoryAccess);
  }

  function getEffectiveAiHistoryAccess() {
    if (state.globalHistoryAccess === false) return 'off';
    return getPersonaAiHistoryAccess();
  }

  function getPersonaAiPersonaAccess(personaOverride = null) {
    if (personaOverride && typeof personaOverride === 'object' && personaOverride.aiPersonaAccess !== undefined) {
      return normalizeAiPersonaAccess(personaOverride.aiPersonaAccess);
    }
    const draft = state.personaDraft;
    if (draft && typeof draft === 'object' && draft.aiPersonaAccess !== undefined) {
      return normalizeAiPersonaAccess(draft.aiPersonaAccess);
    }
    const active = getActivePersona();
    if (active && active.aiPersonaAccess !== undefined) {
      return normalizeAiPersonaAccess(active.aiPersonaAccess);
    }
    return 'read';
  }

  function getPersonaResolvedDisplayName(persona, idx = 0) {
    if (persona && typeof persona.name === 'string' && persona.name.trim()) {
      return persona.name.trim().slice(0, 64);
    }
    return `Persona ${Number(idx) + 1}`;
  }

  function isPersonaNameTaken(candidateName, excludeIdx = -1, personasList = null) {
    const clean = String(candidateName || '').trim().toLowerCase();
    if (!clean) return false;
    const list = Array.isArray(personasList) ? personasList : (Array.isArray(state.personas) ? state.personas : []);
    for (let i = 0; i < list.length; i++) {
      if (i === excludeIdx) continue;
      if (getPersonaResolvedDisplayName(list[i], i).toLowerCase() === clean) {
        return true;
      }
    }
    return false;
  }

  function makeUniquePersonaName(baseName, excludeIdx = -1, personasList = null, maxLen = 32) {
    const limit = Math.max(8, Number(maxLen) || 32);
    const list = Array.isArray(personasList) ? personasList : (Array.isArray(state.personas) ? state.personas : []);
    const fallback = `Persona ${excludeIdx >= 0 ? (excludeIdx + 1) : (list.length + 1)}`;
    const rawTrim = String(baseName || '').trim().slice(0, limit) || fallback;
    if (!isPersonaNameTaken(rawTrim, excludeIdx, list)) {
      return rawTrim;
    }
    const stem = rawTrim.replace(/\s*\(\d+\)$/, '').trim() || rawTrim;
    let n = 2;
    while (n < 999) {
      const suffix = ` (${n})`;
      const cand = `${stem.slice(0, Math.max(1, limit - suffix.length)).trim()}${suffix}`;
      if (!isPersonaNameTaken(cand, excludeIdx, list)) {
        return cand;
      }
      n += 1;
    }
    return `${stem.slice(0, Math.max(1, limit - 5)).trim()} (${Date.now().toString(36).slice(-2)})`;
  }

  function ensureUniquePersonaNames(personasList = null) {
    const list = Array.isArray(personasList) ? personasList : (Array.isArray(state.personas) ? state.personas : []);
    const seen = new Set();
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || typeof p !== 'object') continue;
      const disp = getPersonaResolvedDisplayName(p, i);
      const lower = disp.toLowerCase();
      if (seen.has(lower)) {
        const stem = disp.replace(/\s*\(\d+\)$/, '').trim() || disp;
        let n = 2;
        let nextName = `${stem} (2)`;
        while (seen.has(nextName.toLowerCase()) || isPersonaNameTaken(nextName, i, list)) {
          n += 1;
          const suffix = ` (${n})`;
          nextName = `${stem.slice(0, Math.max(1, 64 - suffix.length)).trim()}${suffix}`;
        }
        p.name = nextName;
        seen.add(nextName.toLowerCase());
        changed = true;
      } else {
        seen.add(lower);
      }
    }
    return changed;
  }

  const DSP_PRESETS = [
    { id: 'studio', label: 'Podcast', weight: 56, presence: 54, space: 0, deEss: 36, breath: 20 },
    { id: 'asmr', label: 'ASMR', weight: 60, presence: 74, space: 36, deEss: 44, breath: 0 },
    { id: 'room', label: 'Live Room', weight: 42, presence: 34, space: 64, deEss: 28, breath: 14 },
    { id: 'lofi', label: 'Lo-Fi', weight: 54, presence: 48, space: 34, deEss: 20, breath: 0 }
  ];

  const DSP_EQ_BANDS = [
    { id: 'body', key: 'dspEqBody', label: 'Body', freq: '120 Hz', hz: 120, type: 'lowshelf', q: 0.71 },
    { id: 'mud', key: 'dspEqMud', label: 'Mud', freq: '320 Hz', hz: 320, type: 'peaking', q: 1.15 },
    { id: 'focus', key: 'dspEqFocus', label: 'Focus', freq: '2.2 kHz', hz: 2200, type: 'peaking', q: 1.10 },
    { id: 'air', key: 'dspEqAir', label: 'Air', freq: '9 kHz', hz: 9000, type: 'highshelf', q: 0.71 }
  ];

  function clampDspMacroPercent(v, fallback = 0) {
    if (v === undefined || v === null || v === '') return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(0, Math.min(100, n));
    return Math.round(clamped / 2) * 2;
  }

  function clampDspEqDb(v, fallback = 0) {
    if (v === undefined || v === null || v === '') return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(-6, Math.min(6, n));
    return Math.round(clamped * 2) / 2;
  }

  function normalizeDspPreset(v, fallback = 'studio') {
    const s = String(v || '').trim().toLowerCase();
    if (s === 'comms' || s === 'radio' || s === 'lofi' || s === 'lo-fi') return 'lofi';
    if (s === 'podcast' || s === 'broadcast' || s === 'studio') return 'studio';
    if (s === 'live' || s === 'room') return 'room';
    if (s === 'asmr' || s === 'close') return 'asmr';
    return fallback;
  }

  function matchDspPresetId(weight, presence, space, modeOrComms, deEss, breath) {
    if (typeof modeOrComms === 'string') {
      const explicit = normalizeDspPreset(modeOrComms, '');
      if (explicit) return explicit;
    }
    if (modeOrComms === true) return 'lofi';
    const w = clampDspMacroPercent(weight, 0);
    const pr = clampDspMacroPercent(presence, 0);
    const sp = clampDspMacroPercent(space, 0);
    const hasDe = deEss !== undefined;
    const hasBr = breath !== undefined;
    const de = hasDe ? clampDspMacroPercent(deEss, 36) : null;
    const br = hasBr ? clampDspMacroPercent(breath, 0) : null;
    for (let i = 0; i < DSP_PRESETS.length; i++) {
      const p = DSP_PRESETS[i];
      if (
        p.weight === w &&
        p.presence === pr &&
        p.space === sp &&
        (!hasDe || p.deEss === de) &&
        (!hasBr || p.breath === br)
      ) {
        return p.id;
      }
    }
    return 'studio';
  }

  function clampDspBipolar20(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(Math.max(-20, Math.min(20, n)));
  }

  function clampDspCompressorPercent(v) {
    if (v === undefined || v === null || v === '') return 50;
    const n = Number(v);
    if (!Number.isFinite(n)) return 50;
    return Math.round(Math.max(0, Math.min(100, n)));
  }

  function normalizeVoiceSamples(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length && out.length < 3; i++) {
      const s = list[i];
      if (!s || typeof s.dataUrl !== 'string' || !/^data:audio\//i.test(s.dataUrl)) continue;
      out.push({
        id: String(s.id || ('smp-' + i)),
        name: String(s.name || `sample-${i + 1}.mp3`).slice(0, 80),
        size: Math.max(0, Number(s.size) || 0),
        dataUrl: s.dataUrl
      });
    }
    return out;
  }

  function generateVoiceId() {
    return 'v-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function normalizeVoicePreset(vp, fallback) {
    const fb = fallback || { voice: 'Puck', speed: 1.00, pitch: 1.00 };
    const src = vp && typeof vp === 'object' ? vp : {};
    const id = typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 64)
      : (fb && typeof fb.id === 'string' && fb.id.trim() ? fb.id.trim().slice(0, 64) : generateVoiceId());
    const targetTtsId = typeof src.ttsId === 'string' && src.ttsId.trim() ? src.ttsId.trim().slice(0, 160) : '';
    const sp = Number(src.speed);
    const pi = Number(src.pitch);
    const tagPack = normalizeTagPack(
      src.tagPack !== undefined ? src.tagPack : (fb && fb.tagPack !== undefined ? fb.tagPack : undefined)
    );
    let tagPackEnabled = src.tagPackEnabled !== undefined
      ? Boolean(src.tagPackEnabled)
      : (fb && fb.tagPackEnabled !== undefined ? Boolean(fb.tagPackEnabled) : true);

    const hasEpFields =
      src.customModelEnabled !== undefined ||
      src.customApiEnabled !== undefined ||
      src.selfHostEnabled !== undefined;
    let customModelEnabled = hasEpFields ? Boolean(src.customModelEnabled) : false;
    let customApiEnabled = hasEpFields ? Boolean(src.customApiEnabled) : false;
    let selfHostEnabled = hasEpFields ? Boolean(src.selfHostEnabled) : false;
    if (customApiEnabled && selfHostEnabled) selfHostEnabled = false;

    const customApiUrl = normalizeEndpointUrl(src.customApiUrl || '', { forNativeGemini: true });
    const customApiKey = sanitizeApiKey(src.customApiKey || '');
    const customApiModel = typeof src.customApiModel === 'string' ? src.customApiModel.trim().slice(0, 160) : '';
    const customApiVoice = typeof src.customApiVoice === 'string' ? src.customApiVoice.trim().slice(0, 128) : '';

    const selfHostUrl = normalizeSelfHostUrl(src.selfHostUrl || '');
    const selfHostApiKey = sanitizeApiKey(src.selfHostApiKey || '');
    const selfHostModel = typeof src.selfHostModel === 'string' ? src.selfHostModel.trim().slice(0, 160) : '';
    const selfHostVoice = typeof src.selfHostVoice === 'string' ? src.selfHostVoice.trim().slice(0, 128) : '';

    return {
      id,
      name: typeof src.name === 'string' ? src.name.trim().slice(0, 32) : '',
      ttsId: targetTtsId,
      voice: src.voice || fb.voice || 'Puck',
      speed: Number.isFinite(sp) ? Math.round(Math.max(0.70, Math.min(1.60, sp)) * 100) / 100 : (fb.speed || 1.00),
      pitch: Number.isFinite(pi) ? Math.round(Math.max(0.75, Math.min(1.25, pi)) * 100) / 100 : (fb.pitch || 1.00),
      serverSpeed: src.serverSpeed !== undefined
        ? clampTtsServerSpeed(src.serverSpeed, targetTtsId || 'fish-audio/s2.1-pro')
        : (fb && fb.serverSpeed !== undefined ? clampTtsServerSpeed(fb.serverSpeed, targetTtsId || 'fish-audio/s2.1-pro') : 1.00),
      voiceId: typeof src.voiceId === 'string' ? src.voiceId.trim().slice(0, 128) : '',
      samples: normalizeVoiceSamples(src.samples),
      sampleTranscript: typeof src.sampleTranscript === 'string' ? src.sampleTranscript.slice(0, 10000) : '',
      temperature: src.temperature !== undefined ? clampTtsTemperature(src.temperature, targetTtsId || 'google/gemini-3.8-flash-lite-tts') : TTS_SAMPLING_DEFAULTS.temperature,
      topP: src.topP !== undefined ? clampTtsTopP(src.topP, targetTtsId || 'google/gemini-3.8-flash-lite-tts') : TTS_SAMPLING_DEFAULTS.topP,
      topK: src.topK !== undefined ? clampTtsTopK(src.topK, targetTtsId || 'google/gemini-3.8-flash-lite-tts') : TTS_SAMPLING_DEFAULTS.topK,
      seed: normalizeTtsSeed(src.seed),
      morphId: (src.morphId === 'wraith' || src.morphId === 'wraith_heavy') ? src.morphId : 'off',
      dspFilter: Boolean(src.dspFilter !== undefined ? src.dspFilter : (fb && fb.dspFilter)),
      ...(() => {
        const legacyComms = Boolean(src.dspComms !== undefined ? src.dspComms : (fb && fb.dspComms));
        let presetId = normalizeDspPreset(src.dspPreset, '');
        if (!presetId && legacyComms) presetId = 'lofi';
        if (!presetId && fb && fb.dspPreset) presetId = normalizeDspPreset(fb.dspPreset, '');
        const w = clampDspMacroPercent(src.dspWeight !== undefined ? src.dspWeight : (fb && fb.dspWeight !== undefined ? fb.dspWeight : 56), 56);
        const pr = clampDspMacroPercent(src.dspPresence !== undefined ? src.dspPresence : (fb && fb.dspPresence !== undefined ? fb.dspPresence : 54), 54);
        const sp = clampDspMacroPercent(src.dspSpace !== undefined ? src.dspSpace : (fb && fb.dspSpace !== undefined ? fb.dspSpace : 0), 0);
        if (!presetId) {
          if (sp >= 46) presetId = 'room';
          else if (pr >= 80 && sp > 0) presetId = 'asmr';
          else presetId = 'studio';
        }
        const preObj = DSP_PRESETS.find((p) => p.id === presetId) || DSP_PRESETS[0];
        const fbDe = (fb && fb.dspDeEss !== undefined) ? fb.dspDeEss : (preObj ? preObj.deEss : 36);
        const fbBr = (fb && fb.dspBreath !== undefined) ? fb.dspBreath : 0;
        const de = clampDspMacroPercent(src.dspDeEss !== undefined ? src.dspDeEss : fbDe, 36);
        const br = clampDspMacroPercent(src.dspBreath !== undefined ? src.dspBreath : fbBr, 0);
        const eqBody = clampDspEqDb(src.dspEqBody !== undefined ? src.dspEqBody : (fb && fb.dspEqBody !== undefined ? fb.dspEqBody : 0), 0);
        const eqMud = clampDspEqDb(src.dspEqMud !== undefined ? src.dspEqMud : (fb && fb.dspEqMud !== undefined ? fb.dspEqMud : 0), 0);
        const eqFocus = clampDspEqDb(src.dspEqFocus !== undefined ? src.dspEqFocus : (fb && fb.dspEqFocus !== undefined ? fb.dspEqFocus : 0), 0);
        const eqAir = clampDspEqDb(src.dspEqAir !== undefined ? src.dspEqAir : (fb && fb.dspEqAir !== undefined ? fb.dspEqAir : 0), 0);
        return {
          dspPreset: presetId,
          dspWeight: w,
          dspPresence: pr,
          dspSpace: sp,
          dspDeEss: de,
          dspBreath: br,
          dspEqBody: eqBody,
          dspEqMud: eqMud,
          dspEqFocus: eqFocus,
          dspEqAir: eqAir
        };
      })(),
      tagPackEnabled,
      tagPack,
      customModelEnabled,
      customApiEnabled,
      customApiUrl,
      customApiKey,
      customApiModel,
      customApiVoice,
      selfHostEnabled,
      selfHostUrl,
      selfHostApiKey,
      selfHostModel,
      selfHostVoice
    };
  }

  function findVoicePresetEntry(ref, presetsObj = null) {
    const map = (presetsObj && typeof presetsObj === 'object') ? presetsObj : state.voicePresets;
    const q = typeof ref === 'string' ? ref.trim() : '';
    if (!q || !map || typeof map !== 'object') return null;
    if (Object.prototype.hasOwnProperty.call(map, q) && map[q]) {
      const p = map[q];
      return { key: q, id: (p && typeof p.id === 'string' && p.id.trim()) ? p.id.trim() : q, preset: p };
    }
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const p = map[k];
      if (p && typeof p.id === 'string' && p.id.trim() === q) {
        return { key: k, id: p.id.trim(), preset: p };
      }
    }
    return null;
  }

  function resolveVoicePresetKey(ref, presetsObj = null) {
    const found = findVoicePresetEntry(ref, presetsObj);
    return found ? found.key : '';
  }

  function getVoicePresetDisplayName(ref, presetsObj = null) {
    const found = findVoicePresetEntry(ref, presetsObj);
    if (!found) return typeof ref === 'string' ? ref.trim() : '';
    const n = found.preset && typeof found.preset.name === 'string' ? found.preset.name.trim() : '';
    return n || found.key;
  }

  function getPersonasLinkedToVoice(voiceKeyOrId) {
    const target = findVoicePresetEntry(voiceKeyOrId);
    if (!target) return [];
    const list = Array.isArray(state.personas) ? state.personas : [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.linkedVoice) continue;
      const linked = findVoicePresetEntry(p.linkedVoice);
      if (linked && linked.key === target.key) {
        out.push({ index: i, persona: p });
      }
    }
    return out;
  }

  function ensureVoicePresetsNormalized(presetsObj = null) {
    const map = (presetsObj && typeof presetsObj === 'object') ? presetsObj : state.voicePresets;
    if (!map || typeof map !== 'object') return {};
    const usedIds = new Set();
    const keys = Object.keys(map);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const raw = map[k];
      if (!raw || typeof raw !== 'object') continue;
      let stableId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : '';
      if (!stableId) {
        const slotM = k.match(/^Voice\s+(\d+)$/i);
        stableId = slotM ? `v-slot-${slotM[1]}` : (k.startsWith('v-') ? k.slice(0, 64) : generateVoiceId());
      }
      while (usedIds.has(stableId)) {
        stableId = generateVoiceId();
      }
      usedIds.add(stableId);
      map[k] = normalizeVoicePreset(Object.assign({}, raw, { id: stableId }), raw);
    }
    return map;
  }

  async function computeVoiceSampleRefs(samples) {
    if (!Array.isArray(samples) || samples.length === 0) return [];
    const refs = [];
    for (let i = 0; i < samples.length && refs.length < 3; i++) {
      const s = samples[i];
      if (!s || typeof s.dataUrl !== 'string' || !/^data:audio\//i.test(s.dataUrl)) continue;
      const parsed = dataUrlToBlob(s.dataUrl, 'audio/mpeg');
      if (!parsed || !parsed.blob) continue;
      const ab = await parsed.blob.arrayBuffer();
      const sha256 = await sha256BytesHex(new Uint8Array(ab));
      refs.push({
        name: String(s.name || `sample-${i + 1}.mp3`).slice(0, 80),
        size: parsed.blob.size || Math.max(0, Number(s.size) || 0),
        mime: parsed.mimeType || 'audio/mpeg',
        sha256
      });
    }
    return refs;
  }

  async function findExistingVoiceSampleBySha256(targetSha256) {
    const want = typeof targetSha256 === 'string' ? targetSha256.trim().toLowerCase() : '';
    if (!want || !state.voicePresets || typeof state.voicePresets !== 'object') return null;
    const keys = Object.keys(state.voicePresets);
    for (let ki = 0; ki < keys.length; ki++) {
      const vp = state.voicePresets[keys[ki]];
      if (!vp || !Array.isArray(vp.samples) || vp.samples.length === 0) continue;
      for (let si = 0; si < vp.samples.length; si++) {
        const s = vp.samples[si];
        if (!s || typeof s.dataUrl !== 'string') continue;
        const parsed = dataUrlToBlob(s.dataUrl, 'audio/mpeg');
        if (!parsed || !parsed.blob) continue;
        const ab = await parsed.blob.arrayBuffer();
        const hex = await sha256BytesHex(new Uint8Array(ab));
        if (hex === want) {
          return Object.assign({}, s);
        }
      }
    }
    return null;
  }

  function getVoicePresetFingerprint(preset, sampleShas = null) {
    const norm = normalizeVoicePreset(preset || {}, preset || {});
    const effTts = inferPresetTtsId(norm, '');
    const shas = Array.isArray(sampleShas)
      ? sampleShas.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean).sort()
      : [];
    return JSON.stringify({
      ttsId: effTts,
      voice: norm.voice,
      speed: norm.speed,
      pitch: norm.pitch,
      serverSpeed: norm.serverSpeed,
      voiceId: norm.voiceId,
      sampleTranscript: norm.sampleTranscript.trim(),
      temperature: norm.temperature,
      topP: norm.topP,
      topK: norm.topK,
      seed: norm.seed,
      morphId: norm.morphId,
      dspFilter: norm.dspFilter,
      dspPreset: norm.dspPreset,
      dspWeight: norm.dspWeight,
      dspPresence: norm.dspPresence,
      dspSpace: norm.dspSpace,
      dspDeEss: norm.dspDeEss,
      dspBreath: norm.dspBreath,
      dspEqBody: norm.dspEqBody,
      dspEqMud: norm.dspEqMud,
      dspEqFocus: norm.dspEqFocus,
      dspEqAir: norm.dspEqAir,
      tagPackEnabled: norm.tagPackEnabled,
      tagPackSig: getTagPackSignature(norm.tagPack),
      sampleShas: shas
    });
  }

  async function resolveImportedVoicePreset(incomingVoice, opts = null) {
    if (!incomingVoice || typeof incomingVoice !== 'object') return null;
    ensureVoicePresetsNormalized(state.voicePresets);

    const o = opts && typeof opts === 'object' ? opts : {};
    const rawSettings = (incomingVoice.settings && typeof incomingVoice.settings === 'object')
      ? Object.assign({}, incomingVoice.settings)
      : Object.assign({}, incomingVoice);

    const incName = typeof incomingVoice.name === 'string' && incomingVoice.name.trim()
      ? incomingVoice.name.trim().slice(0, 32)
      : (typeof rawSettings.name === 'string' && rawSettings.name.trim() ? rawSettings.name.trim().slice(0, 32) : 'Voice');

    const incTts = typeof (incomingVoice.ttsId || incomingVoice.ttsModel || rawSettings.ttsId) === 'string'
      ? String(incomingVoice.ttsId || incomingVoice.ttsModel || rawSettings.ttsId).trim()
      : '';

    const rawRefs = Array.isArray(incomingVoice.sampleRefs)
      ? incomingVoice.sampleRefs
      : (incomingVoice.sampleRef ? [incomingVoice.sampleRef] : []);
    const incSampleShas = rawRefs
      .map((r) => (r && typeof r.sha256 === 'string' ? r.sha256.trim().toLowerCase() : ''))
      .filter(Boolean);

    const candidateNorm = normalizeVoicePreset(Object.assign({}, rawSettings, {
      name: incName,
      ttsId: incTts,
      samples: []
    }));
    const incFp = getVoicePresetFingerprint(candidateNorm, incSampleShas);

    const existingFpFor = async (vp) => {
      const refs = await computeVoiceSampleRefs(vp.samples);
      return getVoicePresetFingerprint(vp, refs.map((r) => r.sha256));
    };

    const incId = typeof incomingVoice.id === 'string' ? incomingVoice.id.trim().slice(0, 64) : '';
    const byId = incId ? findVoicePresetEntry(incId) : null;

    // 1. Exact ID + name + settings match -> link directly without duplicating
    if (byId && byId.preset) {
      const exName = getVoicePresetDisplayName(byId.key);
      if (exName === incName && (await existingFpFor(byId.preset)) === incFp) {
        return {
          action: 'link',
          key: byId.key,
          id: byId.id,
          preset: byId.preset,
          ttsRecommended: incTts || candidateNorm.ttsId || '',
          missingSamples: []
        };
      }
    }

    // 2. Any existing preset with identical name + identical settings -> link directly
    const keys = Object.keys(state.voicePresets || {});
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const vp = state.voicePresets[k];
      if (!vp) continue;
      const exName = getVoicePresetDisplayName(k);
      if (exName !== incName) continue;
      if ((await existingFpFor(vp)) === incFp) {
        return {
          action: 'link',
          key: k,
          id: vp.id || k,
          preset: vp,
          ttsRecommended: incTts || candidateNorm.ttsId || '',
          missingSamples: []
        };
      }
    }

    // 3. Create new preset (reuse incoming ID if unused, otherwise mint fresh ID; keep visible name clean)
    const newId = (incId && !byId && !Object.prototype.hasOwnProperty.call(state.voicePresets, incId))
      ? incId
      : generateVoiceId();

    // Auto-reattach any local voice sample whose SHA-256 already exists on this device
    const attachedSamples = [];
    const missingSamples = [];
    for (let i = 0; i < rawRefs.length && i < 3; i++) {
      const ref = rawRefs[i];
      if (!ref || !ref.sha256) continue;
      const found = await findExistingVoiceSampleBySha256(ref.sha256);
      if (found) {
        attachedSamples.push(found);
      } else {
        missingSamples.push({
          name: String(ref.name || `sample-${i + 1}.mp3`).slice(0, 80),
          size: Math.max(0, Number(ref.size) || 0),
          mime: String(ref.mime || 'audio/mpeg'),
          sha256: String(ref.sha256).trim().toLowerCase()
        });
      }
    }

    const created = normalizeVoicePreset(Object.assign({}, candidateNorm, {
      id: newId,
      name: incName,
      samples: attachedSamples
    }));

    if (!o.dryRun) {
      state.voicePresets[newId] = created;
    }

    return {
      action: 'create',
      key: newId,
      id: newId,
      preset: created,
      ttsRecommended: incTts || created.ttsId || '',
      missingSamples
    };
  }

  function isVoiceDraftDirty(draft, saved, activeTtsId) {
    if (!draft || !saved) return false;

    const dTts = typeof draft.ttsId === 'string' && draft.ttsId.trim() ? draft.ttsId.trim() : '';
    const sTts = typeof saved.ttsId === 'string' && saved.ttsId.trim() ? saved.ttsId.trim() : '';
    const effDraftTts = (typeof activeTtsId === 'string' && activeTtsId.trim())
      ? activeTtsId.trim()
      : dTts;

    if (sTts && effDraftTts && effDraftTts !== sTts) return true;
    if (!sTts && dTts) return true;

    const ttsForClamp = effDraftTts || sTts || state.ttsId || '';

    const dName = typeof draft.name === 'string' ? draft.name.trim().slice(0, 32) : '';
    const sName = typeof saved.name === 'string' ? saved.name.trim().slice(0, 32) : '';
    if (dName !== sName) return true;

    const dVoice = String(draft.voice || 'Puck');
    const sVoice = String(saved.voice || 'Puck');
    if (dVoice !== sVoice) return true;

    const dPitchRaw = Number(draft.pitch);
    const sPitchRaw = Number(saved.pitch);
    const dPitch = Number.isFinite(dPitchRaw) ? Math.round(Math.max(0.75, Math.min(1.25, dPitchRaw)) * 100) / 100 : 1.00;
    const sPitch = Number.isFinite(sPitchRaw) ? Math.round(Math.max(0.75, Math.min(1.25, sPitchRaw)) * 100) / 100 : 1.00;
    if (Math.abs(dPitch - sPitch) >= 0.005) return true;

    const dVoiceId = typeof draft.voiceId === 'string' ? draft.voiceId.trim().slice(0, 128) : '';
    const sVoiceId = typeof saved.voiceId === 'string' ? saved.voiceId.trim().slice(0, 128) : '';
    if (dVoiceId !== sVoiceId) return true;

    const dTranscript = typeof draft.sampleTranscript === 'string' ? draft.sampleTranscript.slice(0, 10000).trim() : '';
    const sTranscript = typeof saved.sampleTranscript === 'string' ? saved.sampleTranscript.slice(0, 10000).trim() : '';
    if (dTranscript !== sTranscript) return true;

    const dSamples = Array.isArray(draft.samples) ? draft.samples : [];
    const sSamples = Array.isArray(saved.samples) ? saved.samples : [];
    if (dSamples.length !== sSamples.length) return true;
    for (let i = 0; i < dSamples.length; i++) {
      const a = dSamples[i] || {};
      const b = sSamples[i] || {};
      if (String(a.id || '') !== String(b.id || '')) return true;
      if ((Number(a.size) || 0) !== (Number(b.size) || 0)) return true;
    }

    const dTemp = draft.temperature !== undefined ? clampTtsTemperature(draft.temperature, ttsForClamp) : TTS_SAMPLING_DEFAULTS.temperature;
    const sTemp = saved.temperature !== undefined ? clampTtsTemperature(saved.temperature, ttsForClamp) : TTS_SAMPLING_DEFAULTS.temperature;
    if (Math.abs(dTemp - sTemp) >= 0.005) return true;

    const dTopP = draft.topP !== undefined ? clampTtsTopP(draft.topP, ttsForClamp) : TTS_SAMPLING_DEFAULTS.topP;
    const sTopP = saved.topP !== undefined ? clampTtsTopP(saved.topP, ttsForClamp) : TTS_SAMPLING_DEFAULTS.topP;
    if (Math.abs(dTopP - sTopP) >= 0.005) return true;

    const dTopK = draft.topK !== undefined ? clampTtsTopK(draft.topK, ttsForClamp) : TTS_SAMPLING_DEFAULTS.topK;
    const sTopK = saved.topK !== undefined ? clampTtsTopK(saved.topK, ttsForClamp) : TTS_SAMPLING_DEFAULTS.topK;
    if (dTopK !== sTopK) return true;

    if (normalizeTtsSeed(draft.seed) !== normalizeTtsSeed(saved.seed)) return true;

    if (Boolean(draft.dspFilter) !== Boolean(saved.dspFilter)) return true;
    if (normalizeDspPreset(draft.dspPreset, 'studio') !== normalizeDspPreset(saved.dspPreset, 'studio')) return true;
    if (clampDspMacroPercent(draft.dspWeight, 56) !== clampDspMacroPercent(saved.dspWeight, 56)) return true;
    if (clampDspMacroPercent(draft.dspPresence, 54) !== clampDspMacroPercent(saved.dspPresence, 54)) return true;
    if (clampDspMacroPercent(draft.dspSpace, 0) !== clampDspMacroPercent(saved.dspSpace, 0)) return true;
    if (clampDspMacroPercent(draft.dspDeEss, 36) !== clampDspMacroPercent(saved.dspDeEss, 36)) return true;
    if (clampDspMacroPercent(draft.dspBreath, 0) !== clampDspMacroPercent(saved.dspBreath, 0)) return true;
    if (clampDspEqDb(draft.dspEqBody, 0) !== clampDspEqDb(saved.dspEqBody, 0)) return true;
    if (clampDspEqDb(draft.dspEqMud, 0) !== clampDspEqDb(saved.dspEqMud, 0)) return true;
    if (clampDspEqDb(draft.dspEqFocus, 0) !== clampDspEqDb(saved.dspEqFocus, 0)) return true;
    if (clampDspEqDb(draft.dspEqAir, 0) !== clampDspEqDb(saved.dspEqAir, 0)) return true;

    if (Boolean(draft.tagPackEnabled !== false) !== Boolean(saved.tagPackEnabled !== false)) return true;
    if (getTagPackSignature(draft.tagPack) !== getTagPackSignature(saved.tagPack)) return true;

    if (Boolean(draft.customModelEnabled) !== Boolean(saved.customModelEnabled)) return true;
    if (Boolean(draft.customApiEnabled) !== Boolean(saved.customApiEnabled)) return true;
    if (normalizeEndpointUrl(draft.customApiUrl || '', { forNativeGemini: true }) !== normalizeEndpointUrl(saved.customApiUrl || '', { forNativeGemini: true })) return true;
    if (sanitizeApiKey(draft.customApiKey || '') !== sanitizeApiKey(saved.customApiKey || '')) return true;
    if (String(draft.customApiModel || '').trim() !== String(saved.customApiModel || '').trim()) return true;
    if (String(draft.customApiVoice || '').trim() !== String(saved.customApiVoice || '').trim()) return true;
    if (Boolean(draft.selfHostEnabled) !== Boolean(saved.selfHostEnabled)) return true;
    if (normalizeSelfHostUrl(draft.selfHostUrl || '') !== normalizeSelfHostUrl(saved.selfHostUrl || '')) return true;
    if (sanitizeApiKey(draft.selfHostApiKey || '') !== sanitizeApiKey(saved.selfHostApiKey || '')) return true;
    if (String(draft.selfHostModel || '').trim() !== String(saved.selfHostModel || '').trim()) return true;
    if (String(draft.selfHostVoice || '').trim() !== String(saved.selfHostVoice || '').trim()) return true;

    return false;
  }

  function ttsModelSupportsSamplingParams(ttsId) {
    const c = getTtsProfile(ttsId).caps;
    return Boolean(c.temperature || c.topP || c.topK || c.seed);
  }

  function getActiveTtsSamplingParams(ttsId, draftOverride = null) {
    const prof = getTtsProfile(ttsId);
    const c = prof.caps;
    const d = (draftOverride && typeof draftOverride === 'object') ? draftOverride : (state.voiceDraft || {});
    const out = {};
    let hasAny = false;
    if (c.temperature) { out.temperature = clampTtsTemperature(d.temperature, ttsId); hasAny = true; }
    if (c.topP) { out.topP = clampTtsTopP(d.topP, ttsId); hasAny = true; }
    if (c.topK) { out.topK = clampTtsTopK(d.topK, ttsId); hasAny = true; }
    if (c.seed) {
      const seed = normalizeTtsSeed(d.seed);
      if (seed !== null) { out.seed = seed; hasAny = true; }
    }
    return hasAny ? out : null;
  }

  function formatTtsSamplingKey(params) {
    if (!params) return '';
    const parts = [];
    if (typeof params.temperature === 'number') parts.push(`t=${params.temperature.toFixed(2)}`);
    if (typeof params.topP === 'number') parts.push(`p=${params.topP.toFixed(2)}`);
    if (typeof params.topK === 'number') parts.push(`k=${params.topK}`);
    if (typeof params.seed === 'number') parts.push(`s=${params.seed}`);
    return parts.join(',');
  }

  // Immutable client-side snapshot of active voice/TTS settings (isolates playback & prefetch sessions from live UI edits)
  function buildVoiceSnapshot(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const rawPresetRef = typeof o.presetKey === 'string' && o.presetKey.trim()
      ? o.presetKey.trim()
      : (typeof state.activeVoicePreset === 'string' ? state.activeVoicePreset : '');
    const presetKey = resolveVoicePresetKey(rawPresetRef) || rawPresetRef;
    let rawDraft = o.voiceDraft && typeof o.voiceDraft === 'object' ? o.voiceDraft : null;
    if (!rawDraft && o.presetKey && state.voicePresets && state.voicePresets[presetKey]) {
      rawDraft = state.voicePresets[presetKey];
    }
    if (!rawDraft) {
      rawDraft = state.voiceDraft || {};
    }
    const fallbackTts = o.presetKey ? TTS_MODELS[0].id : state.ttsId;
    const candidateTtsId = typeof o.ttsId === 'string' && o.ttsId.trim()
      ? o.ttsId.trim()
      : inferPresetTtsId(rawDraft, fallbackTts);
    const ttsId = (typeof candidateTtsId === 'string' && candidateTtsId.trim())
      ? candidateTtsId.trim()
      : state.ttsId;

    const norm = normalizeVoicePreset(Object.assign({}, rawDraft, { ttsId }), rawDraft);
    const voiceEndpoint = Object.freeze(getVoiceEndpointConfig(norm));
    const samples = Array.isArray(norm.samples)
      ? Object.freeze(norm.samples.map((s) => Object.freeze(Object.assign({}, s))))
      : Object.freeze([]);
    const samplingParams = getActiveTtsSamplingParams(ttsId, norm);
    const samplingKey = formatTtsSamplingKey(samplingParams);
    const tagMode = getTtsTagMode(ttsId);
    const tagPackActive = isVoiceTagPackActive(ttsId, norm);

    const frozenStages = {};
    TAG_PACK_STAGE_IDS.forEach((id) => {
      const st = (norm.tagPack && norm.tagPack.stages && norm.tagPack.stages[id]) || { tags: '', only: false };
      frozenStages[id] = Object.freeze({ tags: st.tags, only: Boolean(st.only) });
    });
    const frozenTagPack = Object.freeze({
      reactivity: norm.tagPack.reactivity,
      transition: norm.tagPack.transition,
      fxRate: norm.tagPack.fxRate,
      stages: Object.freeze(frozenStages),
      ttsSystemPrompt: norm.tagPack.ttsSystemPrompt,
      voiceDirection: norm.tagPack.voiceDirection,
      fishOverrideEnabled: Boolean(norm.tagPack.fishOverrideEnabled),
      fishOverride: norm.tagPack.fishOverride
    });

    return Object.freeze({
      id: norm.id,
      presetKey,
      name: norm.name,
      ttsId,
      voice: norm.voice,
      speed: norm.speed,
      pitch: norm.pitch,
      voiceId: norm.voiceId,
      samples,
      sampleTranscript: norm.sampleTranscript,
      samplingParams: samplingParams ? Object.freeze(Object.assign({}, samplingParams)) : null,
      samplingKey,
      dspFilter: Boolean(norm.dspFilter),
      dspPreset: norm.dspPreset,
      dspWeight: norm.dspWeight,
      dspPresence: norm.dspPresence,
      dspSpace: norm.dspSpace,
      dspDeEss: norm.dspDeEss,
      dspBreath: norm.dspBreath,
      dspEqBody: norm.dspEqBody,
      dspEqMud: norm.dspEqMud,
      dspEqFocus: norm.dspEqFocus,
      dspEqAir: norm.dspEqAir,
      tagPackEnabled: norm.tagPackEnabled !== false,
      tagPack: frozenTagPack,
      tagMode,
      tagPackActive,
      endpoint: voiceEndpoint
    });
  }

  const STT_MODELS = [
    { id: 'google/gemini-3.5-transcribe', name: 'Gemini 3.5 Transcribe', usdPerMin: 0.005 },
    { id: 'openai/whisper-large-v3', name: 'Whisper Large v3', usdPerMin: 0.0015 },
    { id: 'x-ai/grok-stt-2.0', name: 'Grok STT 2.0', usdPerMin: 0.00168 }
  ];

  const MORPH_MODES = [
    { id: 'off', name: 'Off' },
    { id: 'wraith', name: 'Wraith King' },
    { id: 'wraith_heavy', name: 'Wraith Heavy' }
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

  const MISTRAL_VOXTRAL3_FALLBACK_VOICES = ['voice_3150', 'voice_478', 'voice_447'];
  const MISTRAL_MINI_FALLBACK_VOICES = ['en_paul_neutral'];
  const HEYGEN_FALLBACK_VOICES = ['nadine'];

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

  function inferBasePresetTtsId(preset, fallbackTtsId) {
    const p = preset && typeof preset === 'object' ? preset : null;
    if (p && typeof p.ttsId === 'string' && p.ttsId.trim()) {
      return p.ttsId.trim();
    }
    if (p && typeof p.voiceId === 'string' && p.voiceId.trim()) {
      return 'fish-audio/s2.1-pro';
    }
    const v = p && typeof p.voice === 'string' ? p.voice.trim() : '';
    if (v) {
      if (GEMINI_VOICES.includes(v)) return 'google/gemini-3.8-flash-lite-tts';
      if (GROK_FALLBACK_VOICES.includes(v)) return 'x-ai/grok-voice-tts-1.0';
      if (MISTRAL_VOXTRAL3_FALLBACK_VOICES.includes(v)) return 'mistralai/voxtral-mini-tts-3-0';
      if (MISTRAL_MINI_FALLBACK_VOICES.includes(v)) return 'mistralai/voxtral-mini-tts-2603';
      if (HEYGEN_FALLBACK_VOICES.includes(v)) return 'heygen/heygen-voice-1';
      if (ELEVENLABS_BYOK_FALLBACK_VOICES.some((ev) => ev.id === v)) return 'elevenlabs-byok';
      if (ELEVENLABS_OPENROUTER_FALLBACK_VOICES.includes(v)) return 'elevenlabs/eleven-v4-turbo';
    }
    if (typeof fallbackTtsId === 'string' && fallbackTtsId.trim()) {
      return fallbackTtsId.trim();
    }
    return TTS_MODELS[0].id;
  }

  function inferPresetTtsId(preset, fallbackTtsId) {
    const p = preset && typeof preset === 'object' ? preset : null;
    if (p && p.customModelEnabled) {
      if (p.selfHostEnabled) {
        if (typeof p.selfHostModel === 'string' && p.selfHostModel.trim()) {
          return p.selfHostModel.trim();
        }
        return 'self-host';
      }
      if (p.customApiEnabled) {
        if (typeof p.customApiModel === 'string' && p.customApiModel.trim()) {
          return p.customApiModel.trim();
        }
        const ownKey = sanitizeApiKey(p.customApiKey || '');
        const explicitUrl = normalizeEndpointUrl(p.customApiUrl || '', { forNativeGemini: true });
        if (ownKey || explicitUrl) {
          const prov = detectCustomApiProvider(ownKey, 'auto', explicitUrl);
          if (prov === 'gemini') return 'google/gemini-3.8-flash-lite-tts';
          if (prov === 'openai') return 'openai/gpt-4o-mini-tts';
          if (prov === 'xai') return 'x-ai/grok-voice-tts-1.0';
          if (prov === 'mistral') return 'mistralai/voxtral-mini-tts-3-0';
          if (prov === 'elevenlabs') return 'elevenlabs-byok';
          if (prov === 'fish') return 'fish-audio/s2.1-pro';
          if (prov === 'custom') return 'custom-tts';
        }
      }
    }
    return inferBasePresetTtsId(preset, fallbackTtsId);
  }


  /* =========================================================================
     INDEXEDDB STORAGE LAYER (v4: kv, chats, ttsCache, backups, media)
     ========================================================================= */
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        dbPromise = null;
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
        if (!db.objectStoreNames.contains('backups')) {
          db.createObjectStore('backups', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('media')) {
          db.createObjectStore('media', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('chatArchive')) {
          const archStore = db.createObjectStore('chatArchive', { keyPath: 'key' });
          archStore.createIndex('byChatId', 'chatId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('IndexedDB open error'));
      };
      req.onblocked = () => {
        dbPromise = null;
        reject(new Error('IndexedDB open blocked'));
      };
    });
    return dbPromise;
  }

  async function idbGetStrict(storeName, key) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        fn(val);
      };
      const tx = db.transaction(storeName, 'readonly');
      tx.onabort = () => done(reject, tx.error || new Error('IndexedDB transaction aborted'));
      tx.onerror = () => done(reject, tx.error || new Error('IndexedDB transaction error'));
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => done(resolve, req.result);
      req.onerror = () => done(reject, req.error || new Error('IndexedDB get error'));
    });
  }

  async function idbGet(storeName, key) {
    try {
      return await idbGetStrict(storeName, key);
    } catch (_) {
      return undefined;
    }
  }

  async function idbGetAllStrict(storeName) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        fn(val);
      };
      const tx = db.transaction(storeName, 'readonly');
      tx.onabort = () => done(reject, tx.error || new Error('IndexedDB transaction aborted'));
      tx.onerror = () => done(reject, tx.error || new Error('IndexedDB transaction error'));
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => done(resolve, req.result || []);
      req.onerror = () => done(reject, req.error || new Error('IndexedDB getAll error'));
    });
  }

  async function idbGetAll(storeName) {
    try {
      return await idbGetAllStrict(storeName);
    } catch (_) {
      return [];
    }
  }

  async function idbGetAllKeys(storeName) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        if (typeof store.getAllKeys === 'function') {
          const req = store.getAllKeys();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
          return;
        }
        const keys = [];
        const curReq = store.openKeyCursor ? store.openKeyCursor() : store.openCursor();
        curReq.onsuccess = (ev) => {
          const cur = ev.target.result;
          if (cur) {
            keys.push(cur.key);
            cur.continue();
          } else {
            resolve(keys);
          }
        };
        curReq.onerror = () => reject(curReq.error);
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
    if (storeName === 'chats') invalidateHistoryCatalog();
    try {
      const db = await openDB();
      if (storeName === 'chats' && db.objectStoreNames.contains('chatArchive')) {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
          const chatStore = tx.objectStore('chats');
          const archStore = tx.objectStore('chatArchive');
          const byChatIdx = archStore.indexNames.contains('byChatId') ? archStore.index('byChatId') : null;
          keys.forEach((k) => {
            chatStore.delete(k);
            if (byChatIdx && typeof IDBKeyRange !== 'undefined') {
              const curReq = byChatIdx.openKeyCursor(IDBKeyRange.only(k));
              curReq.onsuccess = (ev) => {
                const cur = ev.target && ev.target.result;
                if (cur) {
                  archStore.delete(cur.primaryKey);
                  cur.continue();
                }
              };
            }
          });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      }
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

  async function idbClear(storeName) {
    if (storeName === 'chats' || storeName === 'kv') invalidateHistoryCatalog();
    try {
      const db = await openDB();
      if (storeName === 'chats' && db.objectStoreNames.contains('chatArchive')) {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
          tx.objectStore('chats').clear();
          tx.objectStore('chatArchive').clear();
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      }
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).clear();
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
    hydrated: false,
    chats: [],
    folders: [],
    nextOrder: -1,
    activeChatId: null,
    chatScrollPositions: {},
    selectedChatIds: new Set(),
    selectedFolderIds: new Set(),
    expandedFolderIds: new Set(),
    renamingChatId: null,
    contextMenuChatId: null,
    provider: 'openrouter',

    apiKeys: {
      openrouter: '',
      customUrl: '',
      elevenlabs: ''
    },
    customProviderKeys: [{ id: 'cpk-0', apiKey: '', url: '' }],
    globalSelfHost: {
      enabled: false,
      url: '',
      apiKey: '',
      manualModel: ''
    },
    customStt: {
      enabled: false,
      mode: 'api',
      apiUrl: '',
      apiKey: '',
      apiModel: '',
      selfHostUrl: '',
      selfHostApiKey: '',
      selfHostModel: ''
    },
    webSearch: {
      enabled: true,
      apiKey: '',
      customUrl: ''
    },
    webSearchAccordionOpen: false,
    activeLlmEndpointKey: '',

    chatModels: JSON.parse(JSON.stringify(FALLBACK_GEMINI_MODELS)),
    endpointModelsCache: {},
    modelCapsOverrides: {},
    endpointProbedAt: {},
    modelsLoading: false,
    modelsError: '',

    modelId: FALLBACK_GEMINI_MODELS[0].id,
    modelLabel: FALLBACK_GEMINI_MODELS[0].label,
    flexEnabled: false,

    thinking: 'high',
    modelThinkingExpanded: false,

    ttsId: 'google/gemini-3.8-flash-lite-tts',
    sttId: 'google/gemini-3.5-transcribe',
    handsFreePauseSec: HANDS_FREE_PAUSE_DEFAULT_SEC,
    micSensitivity: MIC_SENSITIVITY_DEFAULT,
    handsFreeButton: 'single_tap',
    handsFreeSecondaryButton: 'double_tap',
    micAccordionOpen: false,
    morphId: 'off',

    autoTts: false,
    aiHistoryAccess: 'read_write',
    activeBottomPanel: null,

    activeVoicePreset: 'Voice 1',
    voicePresets: {
      'Voice 1': normalizeVoicePreset({ id: 'v-slot-1', voice: 'Puck', speed: 1.15, pitch: 1.00 }),
      'Voice 2': normalizeVoicePreset({ id: 'v-slot-2', voice: 'Zephyr', speed: 1.25, pitch: 0.96 }),
      'Voice 3': normalizeVoicePreset({ id: 'v-slot-3', voice: 'Charon', speed: 1.00, pitch: 0.92 }),
      'Voice 4': normalizeVoicePreset({ id: 'v-slot-4', voice: 'Fenrir', speed: 1.10, pitch: 0.88 })
    },
    voiceDraft: normalizeVoicePreset({ id: 'v-slot-1', voice: 'Puck', speed: 1.15, pitch: 1.00 }),

    userProfile: normalizeUserProfile({ name: '', bio: '' }),

    activePersonaIndex: 0,
    personas: [
      normalizePersona({ id: 'p-slot-1', name: '', instructions: '', linkedVoice: '', aiHistoryAccess: 'read_write' }, 'read_write'),
      normalizePersona({ id: 'p-slot-2', name: '', instructions: '', linkedVoice: '', aiHistoryAccess: 'read_write' }, 'read_write'),
      normalizePersona({ id: 'p-slot-3', name: '', instructions: '', linkedVoice: '', aiHistoryAccess: 'read_write' }, 'read_write'),
      normalizePersona({ id: 'p-slot-4', name: '', instructions: '', linkedVoice: '', aiHistoryAccess: 'read_write' }, 'read_write')
    ],
    personaDraft: normalizePersona({ id: 'p-slot-1', name: '', instructions: '', linkedVoice: '', aiHistoryAccess: 'read_write' }, 'read_write'),

    activeLoreTree: null,
    chatLoreStates: {},

    usageLog: [],
    rateLimitInfo: null,
    modelRateLimits: {},
    geminiQuotas: {},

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

    autoBackupEnabled: false,
    autoBackupIntervalMin: BACKUP_DEFAULT_INTERVAL_MIN,
    autoBackupMaxFiles: BACKUP_DEFAULT_MAX_FILES,
    backupIncludeApiKeys: true,
    backupIncludeDocs: true,
    backupIncludeMedia: true,
    backupIncludeVoiceSamples: true,
    lastAutoBackupAt: 0,
    backupAccordionOpen: false,
    mediaAccordionOpen: false,

    pinMode: 'none',
    pinHash: '',
    globalHistoryAccess: true,
    privacyAccordionOpen: false,

    colorScheme: {
      override: false,
      warmth: 0,
      tint: 0,
      chatBg: '#000000',
      menuBg: '#000000',
      panelBg: '#2D2D2D',
      pillBg: '#181818',
      collapsedBtnBg: '#181818',
      composerBg: '#2D2D2D',
      chatBubbleBg: '#1F1F1F',
      chatBubbleBorder: '#2D2D2D',
      personaPickerBg: '#292929',
      voicePickerBg: '#292929',
      noteBg: '#151515',
      noteBubbleBg: '#1F1F1F',
      noteBubbleBorder: '#2D2D2D',
      noteInputBg: '#252525',
      noteBtnBg: '#212121',
      composerRim: true,
      collapsedBtnEffect: true,
      rimStyle: 'rim',
      rimWidth: 1.0,
      rimGamma: 0,
      rimBrightness: 0,
      glassWidth: 1.0,
      glassHighlight: 0,
      glassBaseEdge: 0,
      glassSpread: 0,
      glassInnerGlow: 25,
      bgGlassEnabled: false,
      bgGlassWidth: 1.0,
      bgGlassHighlight: 0,
      bgGlassBaseEdge: 0,
      bgGlassSpread: 0,
      bgGlassInnerGlow: 25,
      bgGlassOpacity: 100,
      bgBevelEnabled: false,
      bgBevelWidth: 2.4,
      bgBevelLight: 32,
      bgBevelShadow: 48,
      bgBevelSmooth: 55,
      bgBevelOpacity: 100,
      chatGradient: true,
      chatGradientColor: '#1E1E1E',
      chatTextBright: 0,
      historyTitleBright: 0,
      headerIconBright: 0,
      folderIconBright: 0,
      brandLogoBright: 0,
      accordionBright: 0
    },
    colorSchemePresets: [],
    activeColorSchemePreset: 'default',
    colorSchemeAccordionOpen: false,
    errorLog: [],
    errorLogAccordionOpen: false,
    devShowChatPropsBtn: false,
    devToolsAccordionOpen: false,

    ttsVoicesByModel: {},
    ttsFormatsByModel: {},
    ttsFormatOverrides: {},
    elevenByokVoices: ELEVENLABS_BYOK_FALLBACK_VOICES.slice(),

    openPopover: null,
    openInfoMsgId: null,
    editingMsgId: null,
    editingMsgDraft: '',
    ttsPlayingMsgId: null,
    ttsStreamingMsgId: null,
    ttsPaused: false,
    ttsActiveModelId: null,
    ttsActiveVoiceApiId: null,
    ttsActiveSamplingKey: '',
    ttsActiveSignature: '',
    ttsActiveVoiceSnapshot: null,
    ttsPausedTime: 0,
    ttsPausedDuration: 0,
    ttsPitchChangedWhilePaused: false,
    ttsSessionId: 0,
    ttsAbortController: null,
    ttsResolveCurrentPlay: null,
    ttsCurrentChunk: null,
    ttsAppliedPitch: 1.0,
    ttsAppliedDspKey: '',
    ttsMessageGainAnchor: null,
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
    micSessionDirty: false,
    recSeconds: 0,
    recStartedAt: 0,
    recInterval: null,
    mediaStream: null,
    mediaRecorder: null,
    recordedChunks: [],
    recordedMimeType: ''
  };

  /* =========================================================================
     STATE PERSISTENCE HELPERS (INDEXEDDB)
     ========================================================================= */
  let persistSettingsTimer = null;

  function buildSettingsSnapshot() {
    return {
      provider: state.provider,
      apiKeys: {
        openrouter: sanitizeApiKey(state.apiKeys.openrouter || ''),
        customUrl: normalizeEndpointUrl(state.apiKeys.customUrl || ''),
        elevenlabs: sanitizeApiKey(state.apiKeys.elevenlabs || '')
      },
      customProviderKeys: normalizeCustomProviderEntries(state.customProviderKeys),
      globalSelfHost: normalizeGlobalSelfHost(state.globalSelfHost),
      customStt: normalizeCustomStt(state.customStt),
      webSearch: normalizeWebSearch(state.webSearch),
      activeChatId: state.activeChatId,
      nextOrder: state.nextOrder,
      modelId: state.modelId,
      modelLabel: state.modelLabel,
      flexEnabled: Boolean(state.flexEnabled),
      thinking: state.thinking,
      ttsId: state.ttsId,
      sttId: state.sttId,
      handsFreePauseSec: clampHandsFreePauseSec(state.handsFreePauseSec),
      micSensitivity: clampMicSensitivity(state.micSensitivity),
      handsFreeButton: normalizeHandsFreeButton(state.handsFreeButton),
      handsFreeSecondaryButton: normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, state.handsFreeButton),
      morphId: (state.morphId === 'wraith' || state.morphId === 'wraith_heavy') ? state.morphId : 'off',
      dspFilter: Boolean(state.voiceDraft && state.voiceDraft.dspFilter),
      dspPreset: normalizeDspPreset(state.voiceDraft && state.voiceDraft.dspPreset, 'studio'),
      dspWeight: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspWeight, 56),
      dspPresence: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspPresence, 54),
      dspSpace: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspSpace, 0),
      dspDeEss: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspDeEss, 36),
      dspBreath: clampDspMacroPercent(state.voiceDraft && state.voiceDraft.dspBreath, 0),
      dspEqBody: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqBody, 0),
      dspEqMud: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqMud, 0),
      dspEqFocus: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqFocus, 0),
      dspEqAir: clampDspEqDb(state.voiceDraft && state.voiceDraft.dspEqAir, 0),
      autoTts: Boolean(state.autoTts),
      aiHistoryAccess: getPersonaAiHistoryAccess(),
      activeVoicePreset: state.activeVoicePreset,
      voicePresets: state.voicePresets,
      voiceDraft: state.voiceDraft,
      userProfile: normalizeUserProfile(state.userProfile),
      activePersonaIndex: state.activePersonaIndex,
      personas: state.personas,
      personaDraft: state.personaDraft,
      autoBackupEnabled: Boolean(state.autoBackupEnabled),
      autoBackupIntervalMin: clampAutoBackupIntervalMin(state.autoBackupIntervalMin),
      autoBackupMaxFiles: clampAutoBackupMaxFiles(state.autoBackupMaxFiles),
      backupIncludeApiKeys: state.backupIncludeApiKeys !== false,
      backupIncludeDocs: state.backupIncludeDocs !== false,
      backupIncludeMedia: state.backupIncludeMedia !== false,
      backupIncludeVoiceSamples: state.backupIncludeVoiceSamples !== false,
      lastAutoBackupAt: typeof state.lastAutoBackupAt === 'number' && Number.isFinite(state.lastAutoBackupAt) && state.lastAutoBackupAt > 0
        ? Math.floor(state.lastAutoBackupAt)
        : 0,
      pinMode: normalizePinMode(state.pinMode),
      pinHash: normalizePinHash(state.pinHash),
      globalHistoryAccess: state.globalHistoryAccess !== false,
      colorScheme: normalizeColorScheme(state.colorScheme),
      colorSchemePresets: normalizeColorSchemePresets(state.colorSchemePresets),
      activeColorSchemePreset: typeof state.activeColorSchemePreset === 'string' && state.activeColorSchemePreset.trim()
        ? state.activeColorSchemePreset.trim().slice(0, 64)
        : 'default',
      devShowChatPropsBtn: Boolean(state.devShowChatPropsBtn)
    };
  }

  const NAV_STORAGE_KEY = 'OpenRouterPWA_NavState_v1';
  let navScrollSaveTimer = null;

  function normalizeChatScrollRecord(raw) {
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw < 0) return null;
      return { scrollTop: Math.round(raw), msgId: '', offset: 0, atBottom: false };
    }
    if (raw && typeof raw === 'object') {
      const topNum = Number(raw.scrollTop);
      const scrollTop = Number.isFinite(topNum) && topNum >= 0 ? Math.round(topNum) : 0;
      const msgId = typeof raw.msgId === 'string' ? raw.msgId.trim().slice(0, 80) : '';
      const offNum = Number(raw.offset);
      const offset = Number.isFinite(offNum) ? Math.round(offNum) : 0;
      const atBottom = Boolean(raw.atBottom);
      return { scrollTop, msgId, offset, atBottom };
    }
    return null;
  }

  function getChatScrollRecord(chatId) {
    if (!chatId || !state.chatScrollPositions || typeof state.chatScrollPositions !== 'object') return null;
    if (!Object.prototype.hasOwnProperty.call(state.chatScrollPositions, chatId)) return null;
    return normalizeChatScrollRecord(state.chatScrollPositions[chatId]);
  }

  function readNavState() {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(NAV_STORAGE_KEY) : null;
      if (!raw) return { activeChatId: null, scrollByChatId: {}, expandedFolderIds: [] };
      const parsed = JSON.parse(raw);
      const activeChatId = parsed && typeof parsed.activeChatId === 'string' && parsed.activeChatId ? parsed.activeChatId : null;
      const scrollByChatId = {};
      if (parsed && parsed.scrollByChatId && typeof parsed.scrollByChatId === 'object') {
        Object.keys(parsed.scrollByChatId).forEach((k) => {
          if (!k) return;
          const rec = normalizeChatScrollRecord(parsed.scrollByChatId[k]);
          if (rec) scrollByChatId[k] = rec;
        });
      }
      const expandedFolderIds = Array.isArray(parsed && parsed.expandedFolderIds)
        ? parsed.expandedFolderIds.filter((id) => typeof id === 'string' && id.trim())
        : [];
      return { activeChatId, scrollByChatId, expandedFolderIds };
    } catch (_) {
      return { activeChatId: null, scrollByChatId: {}, expandedFolderIds: [] };
    }
  }

  function saveNavState() {
    clearTimeout(navScrollSaveTimer);
    navScrollSaveTimer = null;
    try {
      if (!window.localStorage) return;
      const map = state.chatScrollPositions || {};
      const validIds = Array.isArray(state.chats) && state.chats.length > 0
        ? new Set(state.chats.map((c) => c.id))
        : null;
      const cleanMap = {};
      const keys = Object.keys(map);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (validIds && !validIds.has(k)) continue;
        const rec = normalizeChatScrollRecord(map[k]);
        if (rec) cleanMap[k] = rec;
      }
      state.chatScrollPositions = cleanMap;

      const validFolderIds = Array.isArray(state.folders)
        ? new Set(state.folders.map((f) => f && f.id).filter(Boolean))
        : null;
      const expandedList = [];
      if (state.expandedFolderIds && typeof state.expandedFolderIds.forEach === 'function') {
        state.expandedFolderIds.forEach((fid) => {
          if (typeof fid === 'string' && fid && (!validFolderIds || validFolderIds.has(fid))) {
            expandedList.push(fid);
          }
        });
      }

      window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify({
        activeChatId: state.activeChatId || null,
        scrollByChatId: cleanMap,
        expandedFolderIds: expandedList
      }));
    } catch (_) {}
  }

  function recordChatScrollPosition(chatId, scrollTopOrRecord, immediate = false) {
    if (!chatId) return;
    const prev = getChatScrollRecord(chatId);
    let next;
    if (scrollTopOrRecord && typeof scrollTopOrRecord === 'object') {
      next = normalizeChatScrollRecord(scrollTopOrRecord);
    } else {
      const val = Math.max(0, Math.round(Number(scrollTopOrRecord) || 0));
      next = {
        scrollTop: val,
        msgId: prev ? prev.msgId : '',
        offset: prev ? prev.offset : 0,
        atBottom: prev ? prev.atBottom : false
      };
    }
    if (!next) return;
    const changed = !prev ||
      prev.scrollTop !== next.scrollTop ||
      prev.msgId !== next.msgId ||
      prev.offset !== next.offset ||
      prev.atBottom !== next.atBottom;
    state.chatScrollPositions[chatId] = next;
    if (immediate) {
      saveNavState();
      return;
    }
    if (!changed) return;
    clearTimeout(navScrollSaveTimer);
    navScrollSaveTimer = setTimeout(() => {
      navScrollSaveTimer = null;
      saveNavState();
    }, 350);
  }

  function persistSettings(immediate = false) {
    if (!state.hydrated) {
      clearTimeout(persistSettingsTimer);
      persistSettingsTimer = null;
      return;
    }
    const saveNow = () => {
      if (!state.hydrated) return;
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

  function flushPendingPersistence() {
    if (!state.hydrated) return;
    saveNavState();
    if (persistSettingsTimer) {
      persistSettings(true);
    }
  }

  function sanitizeAttachmentForDB(att) {
    if (!att || typeof att !== 'object') return null;
    const out = {
      id: att.id,
      kind: att.kind,
      name: att.name,
      mimeType: att.mimeType,
      size: typeof att.size === 'number' && Number.isFinite(att.size) ? Math.max(0, Math.round(att.size)) : 0
    };
    if (typeof att.mediaId === 'string' && att.mediaId.trim()) {
      out.mediaId = att.mediaId.trim();
    } else {
      // Legacy fallback only when not yet migrated into `media` store
      if (typeof att.dataUrl === 'string' && att.dataUrl) out.dataUrl = att.dataUrl;
      if (typeof att.thumbUrl === 'string' && att.thumbUrl) out.thumbUrl = att.thumbUrl;
      if (typeof att.textContent === 'string') out.textContent = att.textContent;
    }
    if (typeof att.w === 'number' && Number.isFinite(att.w) && att.w > 0) out.w = Math.round(att.w);
    if (typeof att.h === 'number' && Number.isFinite(att.h) && att.h > 0) out.h = Math.round(att.h);
    if (att.offloaded) out.offloaded = true;
    if (typeof att.lastSentAt === 'number' && Number.isFinite(att.lastSentAt) && att.lastSentAt > 0) out.lastSentAt = att.lastSentAt;
    if (att.awaitingConfirm) out.awaitingConfirm = true;
    if (typeof att.turnsUntilAsk === 'number' && Number.isFinite(att.turnsUntilAsk) && att.turnsUntilAsk > 0) out.turnsUntilAsk = att.turnsUntilAsk;
    if (att.backupTrimmed) out.backupTrimmed = true;
    return out;
  }

  function sanitizeImageForDB(img) {
    if (!img || typeof img !== 'object') return null;
    const out = {
      alt: typeof img.alt === 'string' ? img.alt : 'Image'
    };
    if (typeof img.mediaId === 'string' && img.mediaId.trim()) {
      out.mediaId = img.mediaId.trim();
      if (typeof img.mimeType === 'string' && img.mimeType) out.mimeType = img.mimeType;
      if (typeof img.size === 'number' && Number.isFinite(img.size) && img.size > 0) out.size = Math.round(img.size);
    } else if (typeof img.url === 'string' && img.url) {
      out.url = img.url;
    } else {
      return null;
    }
    if (typeof img.w === 'number' && Number.isFinite(img.w) && img.w > 0) out.w = Math.round(img.w);
    if (typeof img.h === 'number' && Number.isFinite(img.h) && img.h > 0) out.h = Math.round(img.h);
    return out;
  }

  /* =========================================================================
     CHAT ARCHIVE CHUNKING (LAST 25 MESSAGES IN RAM/TAIL, OLDER CHUNKS IN IDB)
     ========================================================================= */
  const chatDbQueues = new Map();

  function enqueueChatDbOp(chatId, taskFn) {
    const key = String(chatId || '');
    const prev = chatDbQueues.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => taskFn());
    chatDbQueues.set(key, next);
    next.finally(() => {
      if (chatDbQueues.get(key) === next) chatDbQueues.delete(key);
    });
    return next;
  }

  function waitForChatPersistence(chatId = null) {
    if (!chatId) {
      return Promise.all(Array.from(chatDbQueues.values()).map((p) => p.catch(() => {})));
    }
    return (chatDbQueues.get(String(chatId)) || Promise.resolve()).catch(() => {});
  }

  function makeArchiveChunkKey(chatId, chunkIndex) {
    const idx = Math.max(0, Math.floor(Number(chunkIndex) || 0));
    return `${chatId}:${String(idx).padStart(6, '0')}`;
  }

  function sanitizeMessageForDB(m) {
    if (!m || typeof m !== 'object') return null;
    const cleanAtts = Array.isArray(m.attachments) && m.attachments.length > 0
      ? m.attachments.map(sanitizeAttachmentForDB).filter(Boolean)
      : undefined;
    const cleanImgs = Array.isArray(m.images) && m.images.length > 0
      ? m.images.map(sanitizeImageForDB).filter(Boolean)
      : undefined;
    return {
      id: m.id,
      role: m.role,
      kind: (m.kind === 'note' || m.kind === 'master') ? m.kind : undefined,
      model: m.model || undefined,
      endpointLabel: typeof m.endpointLabel === 'string' && m.endpointLabel.trim() ? m.endpointLabel.trim().slice(0, 96) : undefined,
      isOpenRouter: typeof m.isOpenRouter === 'boolean' ? m.isOpenRouter : undefined,
      personaName: typeof m.personaName === 'string' && m.personaName.trim() ? m.personaName.trim().slice(0, 64) : undefined,
      timestamp: m.timestamp,
      createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) && m.createdAt > 0 ? m.createdAt : undefined,
      collapsed: Boolean(m.collapsed),
      isError: m.isError ? true : undefined,
      text: m.text !== undefined ? m.text : undefined,
      html: m.html !== undefined ? m.html : undefined,
      plainText: m.plainText !== undefined ? m.plainText : undefined,
      heardOffset: typeof m.heardOffset === 'number' && Number.isFinite(m.heardOffset) && m.heardOffset >= 0
        ? Math.floor(m.heardOffset)
        : undefined,
      isGreeting: m.isGreeting ? true : undefined,
      greetings: Array.isArray(m.greetings) && m.greetings.length > 0
        ? m.greetings.filter((g) => typeof g === 'string' && g.trim()).slice(0, 20)
        : undefined,
      greetingIndex: typeof m.greetingIndex === 'number' && Number.isFinite(m.greetingIndex) && m.greetingIndex >= 0
        ? Math.floor(m.greetingIndex)
        : undefined,
      attachments: cleanAtts && cleanAtts.length > 0 ? cleanAtts : undefined,
      images: cleanImgs && cleanImgs.length > 0 ? cleanImgs : undefined,
      citations: Array.isArray(m.citations) && m.citations.length > 0 ? m.citations : undefined,
      usage: m.usage || undefined
    };
  }

  function estimateArchiveMessageBytes(m) {
    if (!m || typeof m !== 'object') return 0;
    let bytes = 140;
    if (typeof m.id === 'string') bytes += m.id.length;
    if (typeof m.text === 'string') bytes += m.text.length * 1.4;
    if (typeof m.plainText === 'string') bytes += m.plainText.length * 1.4;
    if (typeof m.html === 'string') bytes += m.html.length * 1.2;
    if (Array.isArray(m.attachments)) bytes += m.attachments.length * 140;
    if (Array.isArray(m.images)) bytes += m.images.length * 110;
    if (Array.isArray(m.citations)) bytes += m.citations.length * 120;
    return Math.round(bytes);
  }

  function extractMediaRefsFromMessages(msgs, chat = null) {
    const byId = new Map();
    const list = Array.isArray(msgs) ? msgs : [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== 'object') continue;
      const msgTs = getMessageTimestampMs(m, chat);
      if (Array.isArray(m.attachments)) {
        for (let ai = 0; ai < m.attachments.length; ai++) {
          const att = m.attachments[ai];
          if (!att || typeof att.mediaId !== 'string' || !att.mediaId.trim()) continue;
          const id = att.mediaId.trim();
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              kind: String(att.kind || 'text'),
              name: String(att.name || 'File').slice(0, 80),
              mimeType: String(att.mimeType || '').slice(0, 64),
              size: Math.max(0, Math.round(Number(att.size) || 0)),
              w: Number(att.w) > 0 ? Math.round(Number(att.w)) : 0,
              h: Number(att.h) > 0 ? Math.round(Number(att.h)) : 0,
              createdAt: msgTs,
              msgId: m.id || ''
            });
          }
        }
      }
      if (Array.isArray(m.images)) {
        for (let ii = 0; ii < m.images.length; ii++) {
          const img = m.images[ii];
          if (!img || typeof img.mediaId !== 'string' || !img.mediaId.trim()) continue;
          const id = img.mediaId.trim();
          if (!byId.has(id)) {
            byId.set(id, {
              id,
              kind: 'image',
              name: (img.alt && img.alt.trim() && img.alt.trim() !== 'Image') ? img.alt.trim().slice(0, 80) : 'AI Image',
              mimeType: String(img.mimeType || 'image/png').slice(0, 64),
              size: Math.max(0, Math.round(Number(img.size) || 0)),
              w: Number(img.w) > 0 ? Math.round(Number(img.w)) : 0,
              h: Number(img.h) > 0 ? Math.round(Number(img.h)) : 0,
              createdAt: msgTs,
              msgId: m.id || ''
            });
          }
        }
      }
    }
    return Array.from(byId.values());
  }

  function mergeMediaRefsLists(listA, listB) {
    const byId = new Map();
    const pushAll = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        if (!r || typeof r.id !== 'string' || !r.id) continue;
        if (!byId.has(r.id)) byId.set(r.id, r);
      }
    };
    pushAll(listA);
    pushAll(listB);
    return Array.from(byId.values());
  }

  function buildArchiveMetaEntry(msgs, chat = null) {
    const list = Array.isArray(msgs) ? msgs : [];
    let bytes = 0;
    for (let i = 0; i < list.length; i++) bytes += estimateArchiveMessageBytes(list[i]);
    return {
      count: list.length,
      bytes,
      mediaRefs: extractMediaRefsFromMessages(list, chat)
    };
  }

  function normalizeArchiveMeta(rawMeta) {
    if (!Array.isArray(rawMeta) || rawMeta.length === 0) return [];
    const out = [];
    for (let i = 0; i < rawMeta.length; i++) {
      const e = rawMeta[i];
      if (!e || typeof e !== 'object') continue;
      const count = Math.max(0, Math.floor(Number(e.count) || 0));
      const bytes = Math.max(0, Math.round(Number(e.bytes) || 0));
      const mediaRefs = Array.isArray(e.mediaRefs)
        ? e.mediaRefs
            .filter((r) => r && typeof r.id === 'string' && r.id.trim())
            .map((r) => ({
              id: r.id.trim(),
              kind: String(r.kind || 'text'),
              name: String(r.name || 'File').slice(0, 80),
              mimeType: String(r.mimeType || '').slice(0, 64),
              size: Math.max(0, Math.round(Number(r.size) || 0)),
              w: Number(r.w) > 0 ? Math.round(Number(r.w)) : 0,
              h: Number(r.h) > 0 ? Math.round(Number(r.h)) : 0,
              createdAt: Number(r.createdAt) > 0 ? Math.floor(Number(r.createdAt)) : 0,
              msgId: typeof r.msgId === 'string' ? r.msgId : ''
            }))
        : [];
      out.push({ count, bytes, mediaRefs });
    }
    return out;
  }

  function getChatArchiveMeta(chat) {
    if (!chat || typeof chat !== 'object') return [];
    if (!Array.isArray(chat.archiveMeta)) return [];
    return chat.archiveMeta;
  }

  function syncChatArchiveFields(chat) {
    if (!chat || typeof chat !== 'object') return;
    const meta = normalizeArchiveMeta(chat.archiveMeta);
    chat.archiveMeta = meta;
    let totalCount = 0;
    let totalBytes = 0;
    for (let i = 0; i < meta.length; i++) {
      totalCount += meta[i].count;
      totalBytes += meta[i].bytes;
    }
    chat.archivedCount = totalCount;
    chat.archiveChunkCount = meta.length;
    chat.archivedTextBytes = totalBytes;
    if (
      typeof chat._loadedArchiveStartChunk !== 'number' ||
      chat._loadedArchiveStartChunk < 0 ||
      chat._loadedArchiveStartChunk > meta.length
    ) {
      chat._loadedArchiveStartChunk = meta.length;
    }
  }

  function getChatLoadedStartChunk(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const metaLen = Array.isArray(chat.archiveMeta) ? chat.archiveMeta.length : 0;
    if (
      typeof chat._loadedArchiveStartChunk === 'number' &&
      chat._loadedArchiveStartChunk >= 0 &&
      chat._loadedArchiveStartChunk <= metaLen
    ) {
      return chat._loadedArchiveStartChunk;
    }
    return metaLen;
  }

  function hasLoadedArchiveInRam(chat) {
    if (!chat || typeof chat !== 'object') return false;
    const metaLen = Array.isArray(chat.archiveMeta) ? chat.archiveMeta.length : 0;
    return metaLen > 0 && getChatLoadedStartChunk(chat) < metaLen;
  }

  function getChatUnloadedArchiveMeta(chat) {
    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    return startChunk > 0 ? meta.slice(0, startChunk) : [];
  }

  function getChatUnloadedCount(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const meta = getChatArchiveMeta(chat);
    if (meta.length === 0) return Math.max(0, Number(chat.archivedCount) || 0);
    const startChunk = getChatLoadedStartChunk(chat);
    let total = 0;
    for (let i = 0; i < startChunk; i++) {
      total += Number(meta[i] && meta[i].count) || 0;
    }
    return total;
  }

  function getChatTotalMessageCount(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const loadedLen = Array.isArray(chat.messages) ? chat.messages.length : 0;
    return getChatUnloadedCount(chat) + loadedLen;
  }

  function getChatArchivedTextBytes(chat) {
    const unloaded = getChatUnloadedArchiveMeta(chat);
    let bytes = 0;
    for (let i = 0; i < unloaded.length; i++) {
      bytes += Number(unloaded[i] && unloaded[i].bytes) || 0;
    }
    return bytes;
  }

  function normalizeChatReference(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const text = typeof raw.text === 'string'
      ? raw.text.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.referenceTextMax)
      : '';
    const rawImgs = Array.isArray(raw.images) ? raw.images : [];
    const images = [];
    const seen = new Set();
    for (let i = 0; i < rawImgs.length && images.length < CHAT_MEMORY_LIMITS.referenceImagesMax; i++) {
      const im = rawImgs[i];
      if (!im || typeof im !== 'object') continue;
      const mediaId = typeof im.mediaId === 'string' ? im.mediaId.trim() : '';
      if (!mediaId || seen.has(mediaId)) continue;
      seen.add(mediaId);
      const entry = {
        id: typeof im.id === 'string' && im.id.trim() ? im.id.trim().slice(0, 64) : `refimg-${i}-${mediaId.slice(0, 10)}`,
        mediaId,
        name: typeof im.name === 'string' && im.name.trim() ? im.name.trim().slice(0, 80) : `Image ${images.length + 1}`,
        mimeType: typeof im.mimeType === 'string' && im.mimeType.trim() ? im.mimeType.trim().slice(0, 64) : 'image/jpeg',
        size: typeof im.size === 'number' && Number.isFinite(im.size) && im.size > 0 ? Math.round(im.size) : 0
      };
      if (typeof im.w === 'number' && Number.isFinite(im.w) && im.w > 0) entry.w = Math.round(im.w);
      if (typeof im.h === 'number' && Number.isFinite(im.h) && im.h > 0) entry.h = Math.round(im.h);
      images.push(entry);
    }
    if (!text && images.length === 0) return undefined;
    return { text, images };
  }

  function normalizeChatAnchor(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.anchorMax);
  }

  function normalizeChatWorkingDoc(raw) {
    if (typeof raw === 'string') {
      const text = raw.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.workingDocMax);
      return text ? { text, undo: [], updatedAt: Date.now() } : undefined;
    }
    if (!raw || typeof raw !== 'object') return undefined;
    const text = typeof raw.text === 'string'
      ? raw.text.replace(/\r\n/g, '\n').trim().slice(0, CHAT_MEMORY_LIMITS.workingDocMax)
      : '';
    const rawUndo = Array.isArray(raw.undo) ? raw.undo : [];
    const undo = [];
    for (let i = Math.max(0, rawUndo.length - CHAT_MEMORY_LIMITS.workingDocUndoMax); i < rawUndo.length; i++) {
      if (typeof rawUndo[i] === 'string') {
        undo.push(rawUndo[i].replace(/\r\n/g, '\n').slice(0, CHAT_MEMORY_LIMITS.workingDocMax));
      }
    }
    const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.floor(raw.updatedAt)
      : 0;
    if (!text && undo.length === 0) return undefined;
    return { text, undo, updatedAt };
  }

  function normalizeChatDirectives(raw) {
    if (!raw) return [];
    const srcArr = Array.isArray(raw)
      ? raw
      : (typeof raw === 'string' && raw.trim()
          ? [{ id: 'd-1', kind: 'rule', text: raw }]
          : []);
    const out = [];
    let totalChars = 0;
    const usedIds = new Set();
    for (let i = 0; i < srcArr.length && out.length < CHAT_MEMORY_LIMITS.directivesMaxItems; i++) {
      const item = srcArr[i];
      if (!item) continue;
      const rawText = typeof item === 'string' ? item : (typeof item.text === 'string' ? item.text : '');
      const cleanText = rawText.replace(/\r\n/g, '\n').trim();
      if (!cleanText) continue;
      const remaining = CHAT_MEMORY_LIMITS.directivesMaxChars - totalChars;
      if (remaining <= 0) break;
      const clipped = cleanText.length > remaining ? cleanText.slice(0, remaining).trim() : cleanText;
      if (!clipped) continue;
      const kind = (typeof item === 'object' && item.kind === 'example') ? 'example' : 'rule';
      let id = (typeof item === 'object' && typeof item.id === 'string' && item.id.trim())
        ? item.id.trim().slice(0, 32)
        : `d-${out.length + 1}`;
      if (usedIds.has(id)) id = `d-${out.length + 1}-${Math.random().toString(36).slice(2, 5)}`;
      usedIds.add(id);
      out.push({ id, kind, text: clipped });
      totalChars += clipped.length;
    }
    return out;
  }

  function getChatDirectivesCharCount(chatOrList) {
    const list = Array.isArray(chatOrList)
      ? chatOrList
      : (chatOrList && Array.isArray(chatOrList.directives) ? chatOrList.directives : []);
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i] && typeof list[i].text === 'string') total += list[i].text.length;
    }
    return total;
  }

  function normalizeChatSummary(raw) {
    if (!raw || typeof raw !== 'object') return undefined;
    const rawEpisodes = Array.isArray(raw.episodes) ? raw.episodes : null;
    if (rawEpisodes && rawEpisodes.length > 0) {
      const episodes = [];
      for (let i = 0; i < rawEpisodes.length; i++) {
        const ep = rawEpisodes[i];
        if (!ep || typeof ep !== 'object') continue;
        const text = typeof ep.text === 'string' ? ep.text.replace(/\r\n/g, '\n').trim() : '';
        const uptoMsgId = typeof ep.uptoMsgId === 'string' ? ep.uptoMsgId.trim() : '';
        if (!text || !uptoMsgId) continue;
        episodes.push({
          id: typeof ep.id === 'string' && ep.id.trim() ? ep.id.trim().slice(0, 48) : `ep-${episodes.length + 1}`,
          uptoMsgId,
          text,
          sourceChars: Math.max(0, Number(ep.sourceChars) || 0),
          createdAt: Math.max(0, Number(ep.createdAt) || 0)
        });
      }
      if (episodes.length === 0) return undefined;
      const lastEp = episodes[episodes.length - 1];
      const uptoMsgId = (typeof raw.uptoMsgId === 'string' && raw.uptoMsgId.trim()) ? raw.uptoMsgId.trim() : lastEp.uptoMsgId;
      const totalSourceChars = Math.max(
        0,
        Number(raw.sourceChars) || episodes.reduce((acc, e) => acc + (Number(e.sourceChars) || 0), 0)
      );
      return {
        version: 2,
        uptoMsgId,
        sourceChars: totalSourceChars,
        updatedAt: Math.max(0, Number(raw.updatedAt) || lastEp.createdAt || 0),
        episodes
      };
    }

    // Legacy v1 single-text summary -> seamlessly represented as 1 episode in v2
    const legacyText = typeof raw.text === 'string' ? raw.text.replace(/\r\n/g, '\n').trim() : '';
    const legacyUpto = typeof raw.uptoMsgId === 'string' ? raw.uptoMsgId.trim() : '';
    if (!legacyText || !legacyUpto) return undefined;
    const srcChars = Math.max(0, Number(raw.sourceChars) || 0);
    const updAt = Math.max(0, Number(raw.updatedAt) || 0);
    return {
      version: 2,
      uptoMsgId: legacyUpto,
      sourceChars: srcChars,
      updatedAt: updAt,
      episodes: [{
        id: 'ep-1',
        uptoMsgId: legacyUpto,
        text: legacyText,
        sourceChars: srcChars,
        createdAt: updAt
      }]
    };
  }

  function getChatSummaryPlainText(summary) {
    const norm = normalizeChatSummary(summary);
    if (!norm || !Array.isArray(norm.episodes) || norm.episodes.length === 0) return '';
    if (norm.episodes.length === 1) return norm.episodes[0].text;
    return norm.episodes
      .map((ep, idx) => `— Episode ${idx + 1} —\n${ep.text}`)
      .join('\n\n');
  }

  function normalizeChatMemoryFields(chat) {
    if (!chat || typeof chat !== 'object') return chat;
    const ref = normalizeChatReference(chat.reference);
    if (ref) chat.reference = ref;
    else delete chat.reference;

    const anchor = normalizeChatAnchor(chat.anchor);
    if (anchor) chat.anchor = anchor;
    else delete chat.anchor;

    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    if (wd) chat.workingDoc = wd;
    else delete chat.workingDoc;

    const dirs = normalizeChatDirectives(chat.directives);
    if (dirs.length > 0) chat.directives = dirs;
    else delete chat.directives;

    const sum = normalizeChatSummary(chat.summary);
    if (sum) chat.summary = sum;
    else if (chat.summary) delete chat.summary;

    const forkedFrom = typeof chat.forkedFrom === 'string' && chat.forkedFrom.trim()
      ? chat.forkedFrom.trim().slice(0, 64)
      : '';
    if (forkedFrom) chat.forkedFrom = forkedFrom;
    else delete chat.forkedFrom;

    return chat;
  }

  function sanitizeChatForDB(chat, messagesOverride = null) {
    const cleanSummary = normalizeChatSummary(chat.summary);
    const cleanReference = normalizeChatReference(chat.reference);
    const cleanAnchor = normalizeChatAnchor(chat.anchor);
    const cleanWorkingDoc = normalizeChatWorkingDoc(chat.workingDoc);
    const cleanDirectives = normalizeChatDirectives(chat.directives);
    const cleanForkedFrom = typeof chat.forkedFrom === 'string' && chat.forkedFrom.trim()
      ? chat.forkedFrom.trim().slice(0, 64)
      : undefined;

    const cleanArchiveMeta = normalizeArchiveMeta(chat.archiveMeta);
    let archivedCount = 0;
    let archivedTextBytes = 0;
    for (let i = 0; i < cleanArchiveMeta.length; i++) {
      archivedCount += cleanArchiveMeta[i].count;
      archivedTextBytes += cleanArchiveMeta[i].bytes;
    }

    const srcMsgs = Array.isArray(messagesOverride) ? messagesOverride : (chat.messages || []);

    return {
      id: chat.id,
      title: chat.title,
      date: chat.date,
      pinned: Boolean(chat.pinned),
      folderId: typeof chat.folderId === 'string' && chat.folderId.trim() ? chat.folderId.trim() : null,
      color: typeof chat.color === 'string' && chat.color.trim() ? chat.color.trim().slice(0, 32) : null,
      hidden: Boolean(chat.hidden),
      meta: chat.meta && typeof chat.meta === 'object' ? chat.meta : undefined,
      updatedAt: typeof chat.updatedAt === 'number' && Number.isFinite(chat.updatedAt) && chat.updatedAt > 0 ? chat.updatedAt : undefined,
      lastApiAt: typeof chat.lastApiAt === 'number' && Number.isFinite(chat.lastApiAt) && chat.lastApiAt > 0 ? chat.lastApiAt : undefined,
      reference: cleanReference,
      anchor: cleanAnchor || undefined,
      workingDoc: cleanWorkingDoc,
      directives: cleanDirectives.length > 0 ? cleanDirectives : undefined,
      forkedFrom: cleanForkedFrom,
      summary: cleanSummary,
      order: typeof chat.order === 'number' ? chat.order : 0,
      archivedCount: archivedCount > 0 ? archivedCount : undefined,
      archiveChunkCount: cleanArchiveMeta.length > 0 ? cleanArchiveMeta.length : undefined,
      archivedTextBytes: archivedTextBytes > 0 ? archivedTextBytes : undefined,
      archiveMeta: cleanArchiveMeta.length > 0 ? cleanArchiveMeta : undefined,
      messages: srcMsgs.map(sanitizeMessageForDB).filter(Boolean)
    };
  }

  function hasActiveStreamingMsgInChat(chat) {
    if (!chat || !Array.isArray(chat.messages)) return false;
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      const m = chat.messages[i];
      if (m && (m.streaming || m.liveThinking)) return true;
    }
    return false;
  }

  function persistChat(chat) {
    if (!chat || !chat.id) return Promise.resolve(false);
    invalidateHistoryCatalog();
    const chatId = chat.id;
    const prevMeta = normalizeArchiveMeta(chat.archiveMeta);
    const oldChunkCount = prevMeta.length;
    const startChunk = getChatLoadedStartChunk(chat);
    const rawMsgs = Array.isArray(chat.messages) ? chat.messages : [];

    // Case 1: Archive chunks [startChunk .. oldChunkCount-1] are currently loaded in RAM inside chat.messages
    if (startChunk < oldChunkCount) {
      const allClean = rawMsgs.map(sanitizeMessageForDB).filter(Boolean);
      const tailClean = allClean.length > CHAT_TAIL_LIMIT
        ? allClean.slice(allClean.length - CHAT_TAIL_LIMIT)
        : allClean;
      const toArchive = allClean.length > CHAT_TAIL_LIMIT
        ? allClean.slice(0, allClean.length - CHAT_TAIL_LIMIT)
        : [];

      const nextMeta = prevMeta.slice(0, startChunk);
      const putChunks = [];
      for (let off = 0; off < toArchive.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
        const slice = toArchive.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
        const chunkIdx = nextMeta.length;
        nextMeta.push(buildArchiveMetaEntry(slice, chat));
        putChunks.push({
          key: makeArchiveChunkKey(chatId, chunkIdx),
          chatId,
          chunkIndex: chunkIdx,
          messages: slice
        });
      }

      const deleteKeys = [];
      for (let k = nextMeta.length; k < oldChunkCount; k++) {
        deleteKeys.push(makeArchiveChunkKey(chatId, k));
      }

      chat.archiveMeta = nextMeta;
      syncChatArchiveFields(chat);
      chat._loadedArchiveStartChunk = Math.min(startChunk, nextMeta.length);

      const chatRecord = sanitizeChatForDB(chat, tailClean);
      return enqueueChatDbOp(chatId, async () => {
        try {
          const db = await openDB();
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
            const archStore = tx.objectStore('chatArchive');
            const chatStore = tx.objectStore('chats');
            for (let i = 0; i < putChunks.length; i++) archStore.put(putChunks[i]);
            for (let i = 0; i < deleteKeys.length; i++) archStore.delete(deleteKeys[i]);
            chatStore.put(chatRecord);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
          });
        } catch (_) {
          return false;
        }
      });
    }

    // Case 2: At-rest tail overflow (> 25 msgs) -> atomically append overflow to chatArchive and trim RAM tail to 25
    const editingInChat = Boolean(state.editingMsgId && rawMsgs.some((m) => m && m.id === state.editingMsgId));
    if (rawMsgs.length > CHAT_TAIL_LIMIT && !hasActiveStreamingMsgInChat(chat) && !editingInChat) {
      const cut = rawMsgs.length - CHAT_TAIL_LIMIT;
      const overflowClean = rawMsgs.slice(0, cut).map(sanitizeMessageForDB).filter(Boolean);
      const tailLive = rawMsgs.slice(cut);
      const nextMeta = prevMeta.slice();

      let appendChunkIdx = -1;
      let appendMsgs = [];
      let rest = overflowClean;

      if (nextMeta.length > 0 && nextMeta[nextMeta.length - 1].count < CHAT_ARCHIVE_CHUNK_SIZE) {
        const lastIdx = nextMeta.length - 1;
        const room = CHAT_ARCHIVE_CHUNK_SIZE - nextMeta[lastIdx].count;
        appendMsgs = overflowClean.slice(0, room);
        rest = overflowClean.slice(room);
        appendChunkIdx = lastIdx;
        const addEntry = buildArchiveMetaEntry(appendMsgs, chat);
        nextMeta[lastIdx] = {
          count: nextMeta[lastIdx].count + addEntry.count,
          bytes: nextMeta[lastIdx].bytes + addEntry.bytes,
          mediaRefs: mergeMediaRefsLists(nextMeta[lastIdx].mediaRefs, addEntry.mediaRefs)
        };
      }

      const freshChunks = [];
      for (let off = 0; off < rest.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
        const slice = rest.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
        const chunkIdx = nextMeta.length;
        nextMeta.push(buildArchiveMetaEntry(slice, chat));
        freshChunks.push({
          key: makeArchiveChunkKey(chatId, chunkIdx),
          chatId,
          chunkIndex: chunkIdx,
          messages: slice
        });
      }

      chat.messages = tailLive;
      chat.archiveMeta = nextMeta;
      syncChatArchiveFields(chat);
      chat._loadedArchiveStartChunk = nextMeta.length;

      const chatRecord = sanitizeChatForDB(chat, tailLive);
      return enqueueChatDbOp(chatId, async () => {
        try {
          const db = await openDB();
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(['chats', 'chatArchive'], 'readwrite');
            const archStore = tx.objectStore('chatArchive');
            const chatStore = tx.objectStore('chats');

            const writeFreshAndChat = () => {
              for (let i = 0; i < freshChunks.length; i++) archStore.put(freshChunks[i]);
              chatStore.put(chatRecord);
            };

            if (appendChunkIdx >= 0 && appendMsgs.length > 0) {
              const targetKey = makeArchiveChunkKey(chatId, appendChunkIdx);
              const getReq = archStore.get(targetKey);
              getReq.onsuccess = () => {
                const existing = getReq.result;
                const mergedMsgs = (existing && Array.isArray(existing.messages) ? existing.messages : []).concat(appendMsgs);
                archStore.put({
                  key: targetKey,
                  chatId,
                  chunkIndex: appendChunkIdx,
                  messages: mergedMsgs
                });
                writeFreshAndChat();
              };
              getReq.onerror = () => reject(getReq.error);
            } else {
              writeFreshAndChat();
            }

            tx.oncomplete = () => resolve(true);
            tx.onerror = () => reject(tx.error);
          });
        } catch (_) {
          return false;
        }
      });
    }

    // Case 3: Standard tail save (<= 25 messages or mid-stream)
    chat.archiveMeta = prevMeta;
    syncChatArchiveFields(chat);
    const chatRecord = sanitizeChatForDB(chat);
    return enqueueChatDbOp(chatId, () => idbPut('chats', chatRecord));
  }

  function buildChatArchiveRecordsFromMessages(chatId, fullMessages, chatMetaHint = null) {
    const cleanAll = (Array.isArray(fullMessages) ? fullMessages : [])
      .map(sanitizeMessageForDB)
      .filter(Boolean);
    const tailMessages = cleanAll.length > CHAT_TAIL_LIMIT
      ? cleanAll.slice(cleanAll.length - CHAT_TAIL_LIMIT)
      : cleanAll;
    const toArchive = cleanAll.length > CHAT_TAIL_LIMIT
      ? cleanAll.slice(0, cleanAll.length - CHAT_TAIL_LIMIT)
      : [];

    const archiveMeta = [];
    const archiveRecords = [];
    let archivedCount = 0;
    let archivedTextBytes = 0;

    for (let off = 0; off < toArchive.length; off += CHAT_ARCHIVE_CHUNK_SIZE) {
      const slice = toArchive.slice(off, off + CHAT_ARCHIVE_CHUNK_SIZE);
      const chunkIdx = archiveMeta.length;
      const metaEntry = buildArchiveMetaEntry(slice, chatMetaHint);
      archiveMeta.push(metaEntry);
      archivedCount += metaEntry.count;
      archivedTextBytes += metaEntry.bytes;
      archiveRecords.push({
        key: makeArchiveChunkKey(chatId, chunkIdx),
        chatId,
        chunkIndex: chunkIdx,
        messages: slice
      });
    }

    return {
      tailMessages,
      archiveMeta,
      archiveRecords,
      archivedCount,
      archiveChunkCount: archiveMeta.length,
      archivedTextBytes
    };
  }

  async function loadChatArchiveChunk(chatId, chunkIndex) {
    if (!chatId || chunkIndex < 0) return [];
    await waitForChatPersistence(chatId);
    const rec = await idbGet('chatArchive', makeArchiveChunkKey(chatId, chunkIndex));
    return rec && Array.isArray(rec.messages) ? rec.messages : [];
  }

  async function loadPreviousArchiveChunk(chat) {
    if (!chat || !chat.id) return { loadedCount: 0, messages: [], remainingCount: 0, chunkIndex: -1 };
    await waitForChatPersistence(chat.id);
    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    if (startChunk <= 0 || meta.length === 0) {
      return { loadedCount: 0, messages: [], remainingCount: 0, chunkIndex: -1 };
    }
    const targetChunk = startChunk - 1;
    const rec = await idbGet('chatArchive', makeArchiveChunkKey(chat.id, targetChunk));
    const chunkMsgs = rec && Array.isArray(rec.messages) ? rec.messages : [];

    if (getChatLoadedStartChunk(chat) !== startChunk) {
      return { loadedCount: 0, messages: [], remainingCount: getChatUnloadedCount(chat), chunkIndex: targetChunk };
    }

    const existingIds = new Set((chat.messages || []).map((m) => m && m.id).filter(Boolean));
    const fresh = chunkMsgs.filter((m) => m && (!m.id || !existingIds.has(m.id)));
    chat.messages = fresh.concat(chat.messages || []);
    chat._loadedArchiveStartChunk = targetChunk;

    return {
      loadedCount: fresh.length,
      messages: fresh,
      remainingCount: getChatUnloadedCount(chat),
      chunkIndex: targetChunk
    };
  }

  async function loadArchiveDownToChunk(chat, targetChunkIdx) {
    if (!chat || !chat.id) return 0;
    const want = Math.max(0, Math.floor(Number(targetChunkIdx) || 0));
    let totalLoaded = 0;
    while (getChatLoadedStartChunk(chat) > want) {
      const res = await loadPreviousArchiveChunk(chat);
      if (!res || res.chunkIndex < 0) break;
      totalLoaded += res.loadedCount;
    }
    return totalLoaded;
  }

  async function readArchiveChunkRange(chatId, fromChunk, toChunk) {
    if (!chatId || toChunk < fromChunk) return [];
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return [];
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const range = typeof IDBKeyRange !== 'undefined'
          ? IDBKeyRange.bound(makeArchiveChunkKey(chatId, fromChunk), makeArchiveChunkKey(chatId, toChunk))
          : null;
        const out = [];
        const req = range ? store.openCursor(range) : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && val.chunkIndex >= fromChunk && val.chunkIndex <= toChunk && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) out.push(val.messages[i]);
            }
            cur.continue();
          } else {
            resolve(out);
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return [];
    }
  }

  async function loadFullChatMessages(chat) {
    if (!chat || !chat.id) return [];
    await waitForChatPersistence(chat.id);
    const startChunk = getChatLoadedStartChunk(chat);
    const tailMsgs = Array.isArray(chat.messages) ? chat.messages.slice() : [];
    if (startChunk <= 0) return tailMsgs;
    const unloadedMsgs = await readArchiveChunkRange(chat.id, 0, startChunk - 1);
    return unloadedMsgs.concat(tailMsgs);
  }

  async function loadChatMessagesSlice(chat, opts = null) {
    if (!chat || !chat.id) return { total: 0, startIdx: 0, endIdx: 0, messages: [] };
    await waitForChatPersistence(chat.id);
    const o = opts && typeof opts === 'object' ? opts : {};
    const hasAround = Number.isFinite(Number(o.aroundMsg)) && Number(o.aroundMsg) >= 1;
    const defaultLimit = hasAround ? 7 : 24;
    const limit = Math.max(1, Math.min(80, Math.round(Number(o.limit) || defaultLimit)));
    const offset = Math.max(0, Math.round(Number(o.offset) || 0));
    const fromEnd = o.fromEnd !== false;

    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    const loadedMsgs = Array.isArray(chat.messages) ? chat.messages : [];
    const unloadedCount = getChatUnloadedCount(chat);
    const total = unloadedCount + loadedMsgs.length;
    if (total === 0) return { total: 0, startIdx: 0, endIdx: 0, messages: [] };

    let startIdx = 0;
    let endIdx = 0;
    if (hasAround) {
      const targetIdx = Math.max(0, Math.min(total - 1, Math.round(Number(o.aroundMsg)) - 1));
      const halfBefore = Math.floor((limit - 1) / 2);
      startIdx = Math.max(0, Math.min(Math.max(0, total - limit), targetIdx - halfBefore));
      endIdx = Math.min(total, startIdx + limit);
    } else if (fromEnd) {
      endIdx = Math.max(0, total - offset);
      startIdx = Math.max(0, endIdx - limit);
    } else {
      startIdx = Math.min(total, offset);
      endIdx = Math.min(total, startIdx + limit);
    }

    if (endIdx <= startIdx) return { total, startIdx, endIdx, messages: [] };

    if (startIdx >= unloadedCount) {
      return {
        total,
        startIdx,
        endIdx,
        messages: loadedMsgs.slice(startIdx - unloadedCount, endIdx - unloadedCount)
      };
    }

    const archEnd = Math.min(endIdx, unloadedCount);
    let cursor = 0;
    let firstChunk = -1;
    let lastChunk = -1;
    let firstChunkOffset = 0;
    for (let i = 0; i < startChunk; i++) {
      const cnt = Number(meta[i] && meta[i].count) || 0;
      const chunkEnd = cursor + cnt;
      if (chunkEnd > startIdx && cursor < archEnd) {
        if (firstChunk === -1) {
          firstChunk = i;
          firstChunkOffset = cursor;
        }
        lastChunk = i;
      }
      cursor = chunkEnd;
    }

    const combined = [];
    if (firstChunk !== -1 && lastChunk >= firstChunk) {
      const archMsgs = await readArchiveChunkRange(chat.id, firstChunk, lastChunk);
      const localStart = Math.max(0, startIdx - firstChunkOffset);
      const localEnd = Math.min(archMsgs.length, archEnd - firstChunkOffset);
      for (let i = localStart; i < localEnd; i++) combined.push(archMsgs[i]);
    }
    if (endIdx > unloadedCount) {
      const tailSlice = loadedMsgs.slice(0, endIdx - unloadedCount);
      for (let i = 0; i < tailSlice.length; i++) combined.push(tailSlice[i]);
    }

    return { total, startIdx, endIdx, messages: combined };
  }

  function trimChatToTail(chat) {
    if (!chat || !Array.isArray(chat.messages)) return 0;
    if (chat.id === state.generatingChatId && state.generatingMsgId) return 0;
    if (state.editingMsgId && chat.messages.some((m) => m && m.id === state.editingMsgId)) return 0;

    const meta = getChatArchiveMeta(chat);
    const startChunk = getChatLoadedStartChunk(chat);
    if (startChunk >= meta.length) return 0;

    let loadedArchiveCount = 0;
    for (let i = startChunk; i < meta.length; i++) {
      loadedArchiveCount += Number(meta[i] && meta[i].count) || 0;
    }

    let trimmed = 0;
    if (loadedArchiveCount > 0 && chat.messages.length >= loadedArchiveCount) {
      chat.messages = chat.messages.slice(loadedArchiveCount);
      trimmed = loadedArchiveCount;
    } else if (chat.messages.length > CHAT_TAIL_LIMIT) {
      trimmed = chat.messages.length - CHAT_TAIL_LIMIT;
      chat.messages = chat.messages.slice(-CHAT_TAIL_LIMIT);
    }
    chat._loadedArchiveStartChunk = meta.length;
    return trimmed;
  }

  function trimAllChatsToTail(excludeChatId = null) {
    let totalTrimmed = 0;
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || (excludeChatId && c.id === excludeChatId)) continue;
      totalTrimmed += trimChatToTail(c);
    }
    return totalTrimmed;
  }

  async function deleteChatArchive(chatId) {
    if (!chatId) return true;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return true;
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('chatArchive', 'readwrite');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        if (idx && typeof IDBKeyRange !== 'undefined') {
          const req = idx.openKeyCursor(IDBKeyRange.only(chatId));
          req.onsuccess = (ev) => {
            const cur = ev.target && ev.target.result;
            if (cur) {
              store.delete(cur.primaryKey);
              cur.continue();
            }
          };
        }
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      return false;
    }
  }

  async function migrateLongChatsToArchive() {
    if (!state.hydrated) return { migratedChats: 0, archivedMessages: 0 };
    const chats = Array.isArray(state.chats) ? state.chats : [];
    let migratedChats = 0;
    let archivedMessages = 0;
    for (let i = 0; i < chats.length; i++) {
      const chat = chats[i];
      if (!chat || !chat.id || !Array.isArray(chat.messages)) continue;
      syncChatArchiveFields(chat);
      if (chat.messages.length > CHAT_TAIL_LIMIT && !hasLoadedArchiveInRam(chat)) {
        const overflow = chat.messages.length - CHAT_TAIL_LIMIT;
        await persistChat(chat);
        migratedChats += 1;
        archivedMessages += overflow;
      }
    }
    return { migratedChats, archivedMessages };
  }

  function messageMatchesArchiveQuery(m, needleLower) {
    if (!m || typeof m !== 'object') return false;
    let raw = '';
    if (typeof m.plainText === 'string' && m.plainText) raw = m.plainText;
    else if (typeof m.text === 'string' && m.text) raw = m.text;
    if (!raw) return false;
    if (m.role === 'assistant' && m.kind !== 'note') {
      raw = stripTtsTagsOutsideCode(raw, false);
    }
    return raw.toLowerCase().includes(needleLower);
  }

  async function findChatIdsMatchingArchiveQuery(query) {
    const needle = String(query || '').trim().toLowerCase();
    const matched = new Set();
    if (!needle) return matched;
    await waitForChatPersistence();
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return matched;
      return await new Promise((resolve) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const req = tx.objectStore('chatArchive').openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId && !matched.has(val.chatId) && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (messageMatchesArchiveQuery(val.messages[i], needle)) {
                  matched.add(val.chatId);
                  break;
                }
              }
            }
            cur.continue();
          } else {
            resolve(matched);
          }
        };
        req.onerror = () => resolve(matched);
      });
    } catch (_) {
      return matched;
    }
  }

  async function findMatchingArchiveChunkIndices(chatId, query) {
    const needle = String(query || '').trim().toLowerCase();
    const hits = [];
    if (!chatId || !needle) return hits;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return hits;
      return await new Promise((resolve) => {
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        const req = (idx && typeof IDBKeyRange !== 'undefined')
          ? idx.openCursor(IDBKeyRange.only(chatId))
          : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (messageMatchesArchiveQuery(val.messages[i], needle)) {
                  hits.push(Number(val.chunkIndex) || 0);
                  break;
                }
              }
            }
            cur.continue();
          } else {
            hits.sort((a, b) => a - b);
            resolve(hits);
          }
        };
        req.onerror = () => resolve(hits);
      });
    } catch (_) {
      return hits;
    }
  }

  async function findArchiveChunkIndexForMessageId(chatId, msgId) {
    if (!chatId || !msgId) return -1;
    await waitForChatPersistence(chatId);
    try {
      const db = await openDB();
      if (!db.objectStoreNames.contains('chatArchive')) return -1;
      return await new Promise((resolve) => {
        let foundChunk = -1;
        const tx = db.transaction('chatArchive', 'readonly');
        const store = tx.objectStore('chatArchive');
        const idx = store.indexNames.contains('byChatId') ? store.index('byChatId') : null;
        const req = (idx && typeof IDBKeyRange !== 'undefined')
          ? idx.openCursor(IDBKeyRange.only(chatId))
          : store.openCursor();
        req.onsuccess = (ev) => {
          const cur = ev.target && ev.target.result;
          if (cur) {
            const val = cur.value;
            if (val && val.chatId === chatId && Array.isArray(val.messages)) {
              for (let i = 0; i < val.messages.length; i++) {
                if (val.messages[i] && val.messages[i].id === msgId) {
                  foundChunk = Number(val.chunkIndex) || 0;
                  resolve(foundChunk);
                  return;
                }
              }
            }
            cur.continue();
          } else {
            resolve(foundChunk);
          }
        };
        req.onerror = () => resolve(-1);
      });
    } catch (_) {
      return -1;
    }
  }

  function sanitizeFolderForDB(folder) {
    if (!folder || typeof folder !== 'object' || !folder.id) return null;
    const id = String(folder.id).trim();
    if (!id) return null;
    const name = typeof folder.name === 'string' && folder.name.trim()
      ? folder.name.trim().slice(0, 64)
      : 'New Folder';
    const rawParent = typeof folder.parentId === 'string' ? folder.parentId.trim() : '';
    const parentId = rawParent && rawParent !== id ? rawParent : null;
    return {
      id,
      name,
      parentId,
      pinned: Boolean(folder.pinned),
      color: typeof folder.color === 'string' && folder.color.trim() ? folder.color.trim().slice(0, 32) : null,
      hidden: Boolean(folder.hidden),
      order: typeof folder.order === 'number' && Number.isFinite(folder.order) ? folder.order : 0,
      updatedAt: typeof folder.updatedAt === 'number' && Number.isFinite(folder.updatedAt) && folder.updatedAt > 0
        ? folder.updatedAt
        : undefined,
      meta: folder.meta && typeof folder.meta === 'object' ? folder.meta : undefined
    };
  }

  function persistFolders() {
    invalidateHistoryCatalog();
    const clean = (Array.isArray(state.folders) ? state.folders : [])
      .map(sanitizeFolderForDB)
      .filter(Boolean);
    idbPut('kv', { key: 'folders', value: clean });
  }

  function pruneUsageLog24h() {
    const cutoff = Date.now() - 25 * 60 * 60 * 1000;
    state.usageLog = (state.usageLog || []).filter((e) => e && typeof e.ts === 'number' && e.ts >= cutoff);
  }

  function hasGeminiAiStudioKey() {
    const entries = normalizeCustomProviderEntries(state.customProviderKeys);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || !e.apiKey) continue;
      if (detectCustomApiProvider(e.apiKey, 'auto', e.url) === 'gemini') return true;
    }
    const personas = Array.isArray(state.personas) ? state.personas : [];
    for (let i = 0; i < personas.length; i++) {
      const p = personas[i];
      if (!p || !p.customModelEnabled || !p.customApiEnabled) continue;
      const key = String(p.customApiKey || '').trim();
      const url = normalizeEndpointUrl(p.customApiUrl || '');
      if (key && detectCustomApiProvider(key, p.customApiProvider || 'auto', url) === 'gemini') return true;
    }
    return false;
  }

  function getPacificMidnightResetInfo(nowMs = Date.now()) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    try {
      const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
      });
      const getParts = (ms) => {
        const out = {};
        dtf.formatToParts(new Date(ms)).forEach((p) => {
          if (p.type !== 'literal') out[p.type] = Number(p.value);
        });
        return out;
      };
      const cur = getParts(now);
      const elapsedSec = (cur.hour % 24) * 3600 + cur.minute * 60 + cur.second;
      let dayStartMs = now - elapsedSec * 1000;
      dayStartMs -= (dayStartMs % 1000);
      // Re-align across DST transition hours if needed
      const checkStart = getParts(dayStartMs);
      if (checkStart.hour === 1) dayStartMs -= 3600 * 1000;
      else if (checkStart.hour === 23) dayStartMs += 3600 * 1000;

      // Find next PT midnight (23h, 24h, or 25h away on DST days)
      let nextResetMs = dayStartMs + 24 * 3600 * 1000;
      const checkNext = getParts(nextResetMs);
      if (checkNext.hour === 1) nextResetMs -= 3600 * 1000;
      else if (checkNext.hour === 23) nextResetMs += 3600 * 1000;

      const diffMs = Math.max(0, nextResetMs - now);
      const totalMinutes = Math.ceil(diffMs / 60000);
      const hours = Math.floor(totalMinutes / 60);
      const mins = totalMinutes % 60;
      return {
        dayStartMs,
        nextResetMs,
        countdownHHMM: `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`
      };
    } catch (_) {
      const offsetMs = 8 * 3600 * 1000;
      const shifted = now - offsetMs;
      const dayStartMs = shifted - (shifted % (24 * 3600 * 1000)) + offsetMs;
      const nextResetMs = dayStartMs + 24 * 3600 * 1000;
      const totalMinutes = Math.ceil(Math.max(0, nextResetMs - now) / 60000);
      return {
        dayStartMs,
        nextResetMs,
        countdownHHMM: `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`
      };
    }
  }

  function recordGeminiQuotaLimit(modelId, patch) {
    const cleanId = String(modelId || '').trim().replace(/^models\//i, '');
    if (!cleanId || !patch || typeof patch !== 'object') return null;
    if (!state.geminiQuotas || typeof state.geminiQuotas !== 'object') {
      state.geminiQuotas = {};
    }
    const prev = state.geminiQuotas[cleanId] || {};
    const next = Object.assign({}, prev, { updatedAt: Date.now() });
    if (typeof patch.rpmLimit === 'number' && Number.isFinite(patch.rpmLimit) && patch.rpmLimit >= 0) {
      next.rpmLimit = Math.round(patch.rpmLimit);
    }
    if (typeof patch.tpmLimit === 'number' && Number.isFinite(patch.tpmLimit) && patch.tpmLimit >= 0) {
      next.tpmLimit = Math.round(patch.tpmLimit);
    }
    if (typeof patch.rpdLimit === 'number' && Number.isFinite(patch.rpdLimit) && patch.rpdLimit >= 0) {
      next.rpdLimit = Math.round(patch.rpdLimit);
    }
    if (typeof patch.retryAfterMs === 'number' && Number.isFinite(patch.retryAfterMs) && patch.retryAfterMs > Date.now()) {
      next.retryAfterMs = Math.round(patch.retryAfterMs);
    }
    state.geminiQuotas[cleanId] = next;
    idbPut('kv', { key: 'geminiQuotas', value: state.geminiQuotas });
    return next;
  }

  function parseGeminiQuotaError(rawDetail, fallbackModelId = '') {
    const text = String(rawDetail || '').trim();
    if (!text) return null;

    let detectedModel = String(fallbackModelId || '').trim().replace(/^models\//i, '');
    let rpmLimit = null;
    let tpmLimit = null;
    let rpdLimit = null;
    let retryAfterSec = null;

    const classifyViolation = (quotaId, quotaMetric, rawVal) => {
      const n = Number(rawVal);
      if (!Number.isFinite(n) || n < 0) return;
      const sig = `${String(quotaId || '')} ${String(quotaMetric || '')}`.toLowerCase();
      if (sig.includes('perday') || sig.includes('per_day') || sig.includes('daily')) {
        rpdLimit = n;
      } else if (sig.includes('token') || sig.includes('tpm')) {
        tpmLimit = n;
      } else if (sig.includes('request') || sig.includes('perminute') || sig.includes('per_minute') || sig.includes('rpm')) {
        rpmLimit = n;
      }
    };

    // 1. Try structured JSON details (QuotaFailure / RetryInfo) if raw JSON was preserved
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        const errObj = Array.isArray(parsed) ? (parsed[0] && parsed[0].error) : (parsed && parsed.error) || parsed;
        const details = errObj && Array.isArray(errObj.details) ? errObj.details : [];
        details.forEach((d) => {
          if (!d || typeof d !== 'object') return;
          if (Array.isArray(d.violations)) {
            d.violations.forEach((v) => {
              if (!v || typeof v !== 'object') return;
              if (v.quotaDimensions && v.quotaDimensions.model && !detectedModel) {
                detectedModel = String(v.quotaDimensions.model).trim().replace(/^models\//i, '');
              }
              classifyViolation(v.quotaId, v.quotaMetric, v.quotaValue);
            });
          }
          if (typeof d.retryDelay === 'string') {
            const rm = d.retryDelay.match(/(\d+(?:\.\d+)?)/);
            if (rm) retryAfterSec = parseFloat(rm[1]);
          }
        });
      } catch (_) {}
    }

    // 2. Plain-text regex extraction (Google's standard human-readable 429 message format)
    const modelM = text.match(/\bmodel:\s*([A-Za-z0-9._:/-]+)/i);
    if (modelM && modelM[1]) {
      detectedModel = modelM[1].trim().replace(/^models\//i, '').replace(/[.,;)]+$/, '');
    }
    const retryM = text.match(/(?:retry\s+in|retryDelay["']?\s*[:=]\s*["']?)\s*(\d+(?:\.\d+)?)\s*s\b/i);
    if (retryM && retryM[1]) {
      const sec = parseFloat(retryM[1]);
      if (Number.isFinite(sec) && sec > 0) retryAfterSec = sec;
    }

    const lineMatches = text.match(/Quota exceeded for metric:[^\n]+/gi) || [];
    lineMatches.forEach((line) => {
      const limM = line.match(/\blimit:\s*([\d,]+)/i);
      if (!limM) return;
      const val = Number(limM[1].replace(/,/g, ''));
      const lowerLine = line.toLowerCase();
      if (lowerLine.includes('per_day') || lowerLine.includes('perday') || lowerLine.includes('daily')) {
        rpdLimit = val;
      } else if (lowerLine.includes('token')) {
        tpmLimit = val;
      } else if (lowerLine.includes('request')) {
        rpmLimit = val;
      }
    });

    if (rpmLimit === null && tpmLimit === null && rpdLimit === null) {
      const genericLimM = text.match(/\blimit:\s*([\d,]+)/i);
      if (genericLimM) {
        classifyViolation('', text, genericLimM[1].replace(/,/g, ''));
      }
    }

    if (!detectedModel || (rpmLimit === null && tpmLimit === null && rpdLimit === null && retryAfterSec === null)) {
      return null;
    }

    const patch = {};
    if (rpmLimit !== null) patch.rpmLimit = rpmLimit;
    if (tpmLimit !== null) patch.tpmLimit = tpmLimit;
    if (rpdLimit !== null) patch.rpdLimit = rpdLimit;
    if (retryAfterSec !== null) patch.retryAfterMs = Date.now() + Math.round(retryAfterSec * 1000);
    recordGeminiQuotaLimit(detectedModel, patch);
    return Object.assign({ modelId: detectedModel, retryAfterSec }, patch);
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

  function formatUsd3(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return '0.000';
    return Math.max(0, num).toFixed(3);
  }

  function formatCompactInt(n) {
    const num = Math.round(Number(n) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }


  /* =========================================================================
     SVG ICONS
     ========================================================================= */
  const ICONS = {
    copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2.5"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
    paste: '<svg viewBox="0 0 24 24"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line></svg>',
    import: '<svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>',
    check: '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    trash: '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>',
    speaker: '<svg viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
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
    folder: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.5.68L12.1 7H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path></svg>',
    folderOpen: '<svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4.2a2 2 0 0 1 1.5.68L12.1 7H19a2 2 0 0 1 2 2v1.5H7.2a2 2 0 0 0-1.92 1.44L3.5 18"></path><path d="M3.4 18.2A1.5 1.5 0 0 0 4.85 20h13.5a2 2 0 0 0 1.93-1.48l1.62-6A1.5 1.5 0 0 0 20.45 10.5H7.2a2 2 0 0 0-1.92 1.44l-1.88 6.26z"></path></svg>',
    eyedropper: '<svg viewBox="0 0 24 24"><path d="M2 22l1-1h3l9-9"></path><path d="M3 21v-3l9-9"></path><path d="M15 6l3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4z"></path></svg>',
    eye: '<svg viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>',
    eyeOff: '<svg viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"></path><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"></path><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>',
    mediaImage: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2.5"></rect><circle cx="8.5" cy="9.5" r="1.5"></circle><path d="M21 15l-4.5-4.5a1.4 1.4 0 0 0-2 0L6 19"></path></svg>',
    fileDoc: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="8" y1="13" x2="16" y2="13"></line><line x1="8" y1="17" x2="13" y2="17"></line></svg>',
    videoFilm: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="14" height="14" rx="2.5"></rect><polygon points="16.5 10 21.5 7 21.5 17 16.5 14 16.5 10"></polygon></svg>',
    audioWave: '<svg viewBox="0 0 24 24"><line x1="4" y1="10" x2="4" y2="14"></line><line x1="8" y1="6" x2="8" y2="18"></line><line x1="12" y1="3" x2="12" y2="21"></line><line x1="16" y1="7" x2="16" y2="17"></line><line x1="20" y1="10" x2="20" y2="14"></line></svg>',
    book: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>',
    sparkles: '<svg viewBox="0 0 24 24"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"></path><path d="M19 3l.7 1.8L21.5 5.5l-1.8.7L19 8l-.7-1.8-1.8-.7 1.8-.7L19 3z"></path><path d="M5 16l.7 1.8L7.5 18.5l-1.8.7L5 21l-.7-1.8-1.8-.7 1.8-.7L5 16z"></path></svg>',
    personaSmall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.5" r="4"></circle><path d="M4.5 20c1.2-3.6 4.1-5.5 7.5-5.5s6.3 1.9 7.5 5.5"></path></svg>',
    linkChain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a4.5 4.5 0 0 0 6.8.5l2.6-2.6a4.5 4.5 0 0 0-6.36-6.36l-1.5 1.5"></path><path d="M14 11a4.5 4.5 0 0 0-6.8-.5l-2.6 2.6a4.5 4.5 0 0 0 6.36 6.36l1.5-1.5"></path></svg>',
    voiceWaveSmall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="10.2" x2="5" y2="13.8"></line><line x1="7.8" y1="6.8" x2="7.8" y2="17.2"></line><line x1="10.6" y1="3.6" x2="10.6" y2="20.4"></line><line x1="13.4" y1="8" x2="13.4" y2="16"></line><line x1="16.2" y1="5.4" x2="16.2" y2="18.6"></line><line x1="19" y1="9.6" x2="19" y2="14.4"></line></svg>',
    micIdle: '<rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><line x1="12" y1="19" x2="12" y2="22"></line>',
    micStop: '<rect x="7" y="7" width="10" height="10" rx="2.4" fill="currentColor" stroke="none"></rect>',
    micSpinner: '<circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2.3" stroke-opacity="0.22" fill="none"></circle><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" fill="none"></path>'
  };

  /* Vendor SVG registry & helpers are provided by vendor-icons.js (loaded right after core.js) */
  const VENDOR_ICONS = {};

  function getLlmVendorKey(modelId) {
    return (APP.vendorIcons && typeof APP.vendorIcons.getLlmVendorKey === 'function')
      ? APP.vendorIcons.getLlmVendorKey(modelId)
      : 'genericLlm';
  }

  function getTtsVendorKey(ttsId) {
    return (APP.vendorIcons && typeof APP.vendorIcons.getTtsVendorKey === 'function')
      ? APP.vendorIcons.getTtsVendorKey(ttsId)
      : 'genericTts';
  }

  function getLlmVendorIcon(modelId) {
    return (APP.vendorIcons && typeof APP.vendorIcons.getLlmVendorIcon === 'function')
      ? APP.vendorIcons.getLlmVendorIcon(modelId)
      : '';
  }

  function getTtsVendorIcon(ttsId) {
    return (APP.vendorIcons && typeof APP.vendorIcons.getTtsVendorIcon === 'function')
      ? APP.vendorIcons.getTtsVendorIcon(ttsId)
      : '';
  }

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

  const modelBtnIcon = document.getElementById('modelBtnIcon');
  const modelBtnLabel = document.getElementById('modelBtnLabel');
  const thinkingBtnLabel = document.getElementById('thinkingBtnLabel');

  const balanceAccordionBtn = document.getElementById('balanceAccordionBtn');
  const balanceAccordionCollapse = document.getElementById('balanceAccordionCollapse');
  const balanceBtnVal = document.getElementById('balanceBtnVal');
  const privacyAccordionBtn = document.getElementById('privacyAccordionBtn');
  const privacyAccordionCollapse = document.getElementById('privacyAccordionCollapse');
  const privacyBtnVal = document.getElementById('privacyBtnVal');
  const privacyPinBtn = document.getElementById('privacyPinBtn');
  const privacyPinLabel = document.getElementById('privacyPinLabel');
  const privacyHistoryAccessToggle = document.getElementById('privacyHistoryAccessToggle');
  const privacyHistoryAccessVal = document.getElementById('privacyHistoryAccessVal');
  const pinLockOverlay = document.getElementById('pinLockOverlay');
  const micAccordionBtn = document.getElementById('micAccordionBtn');
  const micAccordionCollapse = document.getElementById('micAccordionCollapse');
  const micSttBtn = document.getElementById('micSttBtn');
  const micSttLabel = document.getElementById('micSttLabel');
  const micAutoSendPauseInput = document.getElementById('micAutoSendPauseInput');
  const micHandsFreeBtn = document.getElementById('micHandsFreeBtn');
  const micHandsFreeBtnLabel = document.getElementById('micHandsFreeBtnLabel');
  const personaDockBtn = document.getElementById('personaDockBtn');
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
  const personaSelectBtn = document.getElementById('personaSelectBtn');
  const personaSelectLabel = document.getElementById('personaSelectLabel');
  const personaInstructionsFieldWrap = document.getElementById('personaInstructionsFieldWrap');
  const personaInstructionsPreviewInput = document.getElementById('personaInstructionsPreviewInput');
  const personaLinkModelBtn = document.getElementById('personaLinkModelBtn');
  const personaLinkModelLabel = document.getElementById('personaLinkModelLabel');
  const personaLinkVoiceBtn = document.getElementById('personaLinkVoiceBtn');
  const personaLinkVoiceLabel = document.getElementById('personaLinkVoiceLabel');
  const personaLockModelBtn = document.getElementById('personaLockModelBtn');
  const personaLockModelLabel = document.getElementById('personaLockModelLabel');
  const personaLockReasoningBtn = document.getElementById('personaLockReasoningBtn');
  const personaLockReasoningLabel = document.getElementById('personaLockReasoningLabel');
  const personaPickerBackdrop = document.getElementById('personaPickerBackdrop');
  const personaPickerPanel = document.getElementById('personaPickerPanel');
  const personaPickerList = document.getElementById('personaPickerList');
  const personaOtherAccessBtn = document.getElementById('personaOtherAccessBtn');
  const personaOtherAccessLabel = document.getElementById('personaOtherAccessLabel');
  const personaHistoryAccessBtn = document.getElementById('personaHistoryAccessBtn');
  const personaHistoryAccessLabel = document.getElementById('personaHistoryAccessLabel');
  const personaAvatarBtn = document.getElementById('personaAvatarBtn');
  const personaAvatarLabel = document.getElementById('personaAvatarLabel');
  const personaAvatarFileInput = document.getElementById('personaAvatarFileInput');
  const personaBgBtn = document.getElementById('personaBgBtn');
  const personaBgLabel = document.getElementById('personaBgLabel');
  const personaBgFileInput = document.getElementById('personaBgFileInput');
  const personaRingColorBtn = document.getElementById('personaRingColorBtn');
  const personaRingColorLabel = document.getElementById('personaRingColorLabel');
  const personaRingColorSwatch = document.getElementById('personaRingColorSwatch');
  const personaDockAvatarImg = document.getElementById('personaDockAvatarImg');
  const personaPanelCloseBtn = document.getElementById('personaPanelCloseBtn');
  const personaFabCancelBtn = document.getElementById('personaFabCancelBtn');
  const personaFabDoneBtn = document.getElementById('personaFabDoneBtn');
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

  if (drawerBackdrop) drawerBackdrop.addEventListener('touchstart', clearWindowSelection, { passive: true });

  /* =========================================================================
     UTILITIES
     ========================================================================= */
  const ERROR_LOG_KV_KEY = 'errorLog';
  const ERROR_LOG_MAX_ENTRIES = 80;
  const ERROR_LOG_MAX_MSG_CHARS = 500;
  const ERROR_LOG_MAX_DETAIL_CHARS = 320;
  const ERROR_TOAST_RE = /\b(?:error|failed|failure|invalid|empty|denied|blocked|timed out|timeout|unavailable|exceeded|insufficient|interrupted|cannot|not found|not set|missing|rejected|mixed content|network)\b/i;
  const BENIGN_TOAST_RE = /^(?:clipboard is empty|lore is already empty|no colors|no items|no headset tap detected)$/i;
  let errorLogLoaded = false;
  let errorLogLoadPromise = null;

  function normalizeErrorLogEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const msg = String(raw.message || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_MSG_CHARS);
    if (!msg) return null;
    const ts = Number(raw.ts);
    const src = String(raw.source || 'App').replace(/[^A-Za-z0-9_\- ]/g, '').trim().slice(0, 24) || 'App';
    const detail = String(raw.detail || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_DETAIL_CHARS);
    return {
      ts: Number.isFinite(ts) && ts > 0 ? Math.round(ts) : Date.now(),
      source: src,
      message: msg,
      detail
    };
  }

  function normalizeErrorLog(rawList) {
    if (!Array.isArray(rawList)) return [];
    const out = [];
    for (let i = 0; i < rawList.length; i++) {
      const entry = normalizeErrorLogEntry(rawList[i]);
      if (entry) out.push(entry);
    }
    if (out.length > ERROR_LOG_MAX_ENTRIES) {
      return out.slice(out.length - ERROR_LOG_MAX_ENTRIES);
    }
    return out;
  }

  function persistErrorLog() {
    if (!Array.isArray(state.errorLog)) state.errorLog = [];
    if (state.errorLog.length > ERROR_LOG_MAX_ENTRIES) {
      state.errorLog = state.errorLog.slice(state.errorLog.length - ERROR_LOG_MAX_ENTRIES);
    }
    idbPut('kv', { key: ERROR_LOG_KV_KEY, value: state.errorLog });
  }

  async function loadErrorLog() {
    if (errorLogLoaded) return state.errorLog || [];
    if (errorLogLoadPromise) return errorLogLoadPromise;
    errorLogLoadPromise = (async () => {
      try {
        const rec = await idbGet('kv', ERROR_LOG_KV_KEY);
        const stored = normalizeErrorLog(rec && rec.value);
        const current = normalizeErrorLog(state.errorLog);
        if (stored.length > 0 || current.length > 0) {
          const merged = stored.slice();
          const seen = new Set(merged.map((e) => `${e.ts}|${e.source}|${e.message}`));
          current.forEach((e) => {
            const sig = `${e.ts}|${e.source}|${e.message}`;
            if (!seen.has(sig)) {
              seen.add(sig);
              merged.push(e);
            }
          });
          merged.sort((a, b) => a.ts - b.ts);
          state.errorLog = merged.slice(-ERROR_LOG_MAX_ENTRIES);
        } else {
          state.errorLog = [];
        }
        errorLogLoaded = true;
        bus.emit('errorlog:updated');
        return state.errorLog;
      } catch (_) {
        errorLogLoaded = true;
        return state.errorLog || [];
      } finally {
        errorLogLoadPromise = null;
      }
    })();
    return errorLogLoadPromise;
  }

  function logError(source, message, detail = '') {
    const cleanMsg = String(message || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_MSG_CHARS);
    if (!cleanMsg) return null;
    const cleanSrc = String(source || 'App').replace(/[^A-Za-z0-9_\- ]/g, '').trim().slice(0, 24) || 'App';
    const cleanDetail = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, ERROR_LOG_MAX_DETAIL_CHARS);
    if (!Array.isArray(state.errorLog)) state.errorLog = [];

    const now = Date.now();
    const last = state.errorLog.length > 0 ? state.errorLog[state.errorLog.length - 1] : null;
    if (last && (now - last.ts) <= 2000) {
      const lastLow = last.message.toLowerCase();
      const curLow = cleanMsg.toLowerCase();
      if (lastLow === curLow || lastLow.startsWith(curLow) || curLow.startsWith(lastLow)) {
        return last;
      }
    }

    const entry = {
      ts: now,
      source: cleanSrc,
      message: cleanMsg,
      detail: cleanDetail
    };
    state.errorLog.push(entry);
    if (state.errorLog.length > ERROR_LOG_MAX_ENTRIES) {
      state.errorLog = state.errorLog.slice(state.errorLog.length - ERROR_LOG_MAX_ENTRIES);
    }
    if (errorLogLoaded) {
      persistErrorLog();
    } else {
      loadErrorLog().then(() => persistErrorLog()).catch(() => {});
    }
    bus.emit('errorlog:updated');
    return entry;
  }

  function clearErrorLog() {
    state.errorLog = [];
    errorLogLoaded = true;
    persistErrorLog();
    bus.emit('errorlog:updated');
  }

  function formatErrorLogTimestamp(ts) {
    const d = new Date(Number(ts) || Date.now());
    const pad2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatErrorLogText() {
    const list = Array.isArray(state.errorLog) ? state.errorLog : [];
    const ver = (typeof window !== 'undefined' && window.APP_VERSION) ? window.APP_VERSION : 'unknown';
    const lines = [
      `Bossbucket v${ver} — Error Log`,
      `Exported: ${formatErrorLogTimestamp(Date.now())}`,
      `Entries: ${list.length} / ${ERROR_LOG_MAX_ENTRIES}`,
      ''
    ];
    if (list.length === 0) {
      lines.push('(No errors recorded)');
    } else {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e) continue;
        const det = e.detail ? ` | ${e.detail}` : '';
        lines.push(`[${formatErrorLogTimestamp(e.ts)}] [${e.source || 'App'}] ${e.message}${det}`);
      }
    }
    return lines.join('\n') + '\n';
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('error', (ev) => {
      if (!ev) return;
      const msg = (ev.error && ev.error.message) || ev.message || 'Unhandled runtime error';
      const loc = ev.filename ? `${String(ev.filename).split('/').pop()}:${ev.lineno || 0}` : '';
      logError('Runtime', msg, loc);
    });
    window.addEventListener('unhandledrejection', (ev) => {
      if (!ev) return;
      const reason = ev.reason;
      if (reason && reason.name === 'AbortError') return;
      const msg = (reason && typeof reason === 'object' && reason.message)
        ? reason.message
        : String(reason || 'Unhandled promise rejection');
      logError('Promise', msg);
    });
    setTimeout(() => {
      loadErrorLog().catch(() => {});
    }, 0);
  }

  function showToast(msg) {
    const text = String(msg === undefined || msg === null ? '' : msg);
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 2000);
    const trimmed = text.trim();
    if (trimmed && ERROR_TOAST_RE.test(trimmed) && !BENIGN_TOAST_RE.test(trimmed)) {
      logError('App', trimmed);
    }
  }

  const MONTHS_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function formatUsDate(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return `${MONTHS_SHORT_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  }

  function formatCompactTimestamp(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}  •  ${formatUsDate(d)}`;
  }

  function formatAbsoluteChatDate(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${formatUsDate(d)} · ${hh}:${mm}`;
  }

  function parseCompactTimestampMs(rawTs) {
    if (typeof rawTs !== 'string') return 0;
    const s = rawTs.trim();
    if (!s) return 0;

    // New US format: "HH:MM  •  Dec 9, 2026"
    let m = s.match(/^(\d{1,2}):(\d{2})\s*[•·]\s*([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})$/);
    if (m) {
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      const moIdx = MONTHS_SHORT_EN.findIndex((mon) => mon.toLowerCase() === m[3].toLowerCase());
      const dd = Number(m[4]);
      const yr = Number(m[5]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && moIdx !== -1 && dd >= 1 && dd <= 31) {
        const ms = new Date(yr, moIdx, dd, hh, mm, 0, 0).getTime();
        if (Number.isFinite(ms)) return ms;
      }
    }

    // New US format: "Dec 9, 2026 · HH:MM"
    m = s.match(/^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})\s*[•·]\s*(\d{1,2}):(\d{2})$/);
    if (m) {
      const moIdx = MONTHS_SHORT_EN.findIndex((mon) => mon.toLowerCase() === m[1].toLowerCase());
      const dd = Number(m[2]);
      const yr = Number(m[3]);
      const hh = Number(m[4]);
      const mm = Number(m[5]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && moIdx !== -1 && dd >= 1 && dd <= 31) {
        const ms = new Date(yr, moIdx, dd, hh, mm, 0, 0).getTime();
        if (Number.isFinite(ms)) return ms;
      }
    }

    // Legacy format: "HH:MM  •  DD/MM/YY"
    m = s.match(/^(\d{1,2}):(\d{2})\s*[•·]\s*(\d{2})\/(\d{2})\/(\d{2,4})$/);
    if (m) {
      const hh = Number(m[1]);
      const mm = Number(m[2]);
      const dd = Number(m[3]);
      const mo = Number(m[4]);
      const yr = m[5].length === 2 ? 2000 + Number(m[5]) : Number(m[5]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) {
        const ms = new Date(yr, mo - 1, dd, hh, mm, 0, 0).getTime();
        if (Number.isFinite(ms)) return ms;
      }
    }

    // Legacy format: "DD/MM/YY · HH:MM"
    m = s.match(/^(\d{2})\/(\d{2})\/(\d{2,4})\s*[•·]\s*(\d{1,2}):(\d{2})$/);
    if (m) {
      const dd = Number(m[1]);
      const mo = Number(m[2]);
      const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      const hh = Number(m[4]);
      const mm = Number(m[5]);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) {
        const ms = new Date(yr, mo - 1, dd, hh, mm, 0, 0).getTime();
        if (Number.isFinite(ms)) return ms;
      }
    }

    return 0;
  }

  function parseEntityIdTimestampMs(idStr) {
    const m = String(idStr || '').match(/^(?:[ua]|chat|folder)-(\d{13})(?:$|-)/);
    if (!m) return 0;
    const ts = Number(m[1]);
    return Number.isFinite(ts) && ts > 1577836800000 ? ts : 0;
  }

  function getMessageTimestampMs(msg, chat) {
    if (msg && typeof msg.createdAt === 'number' && Number.isFinite(msg.createdAt) && msg.createdAt > 1577836800000) {
      return msg.createdAt;
    }
    const fromTs = msg ? parseCompactTimestampMs(msg.timestamp) : 0;
    if (fromTs > 0) return fromTs;
    const fromId = msg ? parseEntityIdTimestampMs(msg.id) : 0;
    if (fromId > 0) return fromId;
    if (chat) {
      if (typeof chat.updatedAt === 'number' && Number.isFinite(chat.updatedAt) && chat.updatedAt > 1577836800000) {
        return chat.updatedAt;
      }
      const fromChatDate = parseCompactTimestampMs(chat.date);
      if (fromChatDate > 0) return fromChatDate;
      const fromChatId = parseEntityIdTimestampMs(chat.id);
      if (fromChatId > 0) return fromChatId;
    }
    return 0;
  }

  function getChatLastPostMs(chat) {
    if (!chat || typeof chat !== 'object') return 0;
    const msgs = Array.isArray(chat.messages) ? chat.messages : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (!m) continue;
      if (typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) && m.createdAt > 1577836800000) {
        return m.createdAt;
      }
      const fromTs = parseCompactTimestampMs(m.timestamp);
      if (fromTs > 0) return fromTs;
      const fromId = parseEntityIdTimestampMs(m.id);
      if (fromId > 0) return fromId;
    }
    if (typeof chat.updatedAt === 'number' && Number.isFinite(chat.updatedAt) && chat.updatedAt > 1577836800000) {
      return chat.updatedAt;
    }
    return parseEntityIdTimestampMs(chat.id);
  }

  function formatTimestampLabel(tsMs, fallback = '', nowDate = null) {
    if (typeof tsMs === 'number' && Number.isFinite(tsMs) && tsMs > 0) {
      const d = new Date(tsMs);
      const now = nowDate instanceof Date ? nowDate : new Date();
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');

      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const targetDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const dayDiff = Math.round((todayStart - targetDayStart) / 86400000);

      if (dayDiff === 0) return `Today · ${hh}:${mm}`;
      if (dayDiff === 1) return `Yesterday · ${hh}:${mm}`;
      return `${formatUsDate(d)} · ${hh}:${mm}`;
    }
    return fallback;
  }

  function formatChatDateLabel(chat, nowDate = null) {
    const rawDate = (chat && typeof chat.date === 'string' && chat.date) ? chat.date : '';
    const lastMs = getChatLastPostMs(chat) || parseCompactTimestampMs(rawDate);
    const fallback = rawDate || 'New chat';
    return formatTimestampLabel(lastMs, fallback, nowDate);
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
    return n === 1 ? '1 chat' : `${n} chats`;
  }

  function pluralFolders(n) {
    return n === 1 ? '1 folder' : `${n} folders`;
  }

  function sortChatsPinnedFirst() {
    state.chats.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
  }

  function sortFoldersPinnedFirst() {
    if (!Array.isArray(state.folders)) {
      state.folders = [];
      return;
    }
    state.folders.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
  }

  function createNewChatObject(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const title = typeof o.title === 'string' && o.title.trim() ? o.title.trim() : 'New Chat';
    const order = typeof o.order === 'number' && Number.isFinite(o.order) ? o.order : state.nextOrder--;
    const chat = {
      id: 'chat-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      title,
      date: typeof o.date === 'string' && o.date ? o.date : formatAbsoluteChatDate(new Date()),
      pinned: Boolean(o.pinned),
      folderId: typeof o.folderId === 'string' && o.folderId.trim() ? o.folderId.trim() : null,
      color: typeof o.color === 'string' && o.color.trim() ? o.color.trim().slice(0, 32) : null,
      hidden: Boolean(o.hidden),
      order,
      messages: Array.isArray(o.messages) ? o.messages : []
    };
    if (o.meta && typeof o.meta === 'object') {
      chat.meta = o.meta;
    }
    if (typeof o.anchor === 'string' && o.anchor.trim()) {
      chat.anchor = normalizeChatAnchor(o.anchor);
    }
    if (o.reference && typeof o.reference === 'object') {
      const ref = normalizeChatReference(o.reference);
      if (ref) chat.reference = ref;
    }
    if (o.workingDoc) {
      const wd = normalizeChatWorkingDoc(o.workingDoc);
      if (wd) chat.workingDoc = wd;
    }
    if (o.directives) {
      const dirs = normalizeChatDirectives(o.directives);
      if (dirs.length > 0) chat.directives = dirs;
    }
    if (typeof o.forkedFrom === 'string' && o.forkedFrom.trim()) {
      chat.forkedFrom = o.forkedFrom.trim().slice(0, 64);
    }
    return chat;
  }

  function createNewFolderObject(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 64) : 'New Folder';
    const now = Date.now();
    const order = typeof o.order === 'number' && Number.isFinite(o.order) ? o.order : state.nextOrder--;
    const folder = {
      id: 'folder-' + now + '-' + Math.floor(Math.random() * 1000),
      name,
      parentId: typeof o.parentId === 'string' && o.parentId.trim() ? o.parentId.trim() : null,
      pinned: Boolean(o.pinned),
      color: typeof o.color === 'string' && o.color.trim() ? o.color.trim().slice(0, 32) : null,
      hidden: Boolean(o.hidden),
      order,
      updatedAt: typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) && o.updatedAt > 0 ? o.updatedAt : now
    };
    if (o.meta && typeof o.meta === 'object') {
      folder.meta = o.meta;
    }
    return folder;
  }

  function isDescendantFolder(folderId, possibleAncestorId) {
    if (!folderId || !possibleAncestorId) return false;
    if (folderId === possibleAncestorId) return true;
    const map = new Map();
    (state.folders || []).forEach((f) => {
      if (f && f.id) map.set(f.id, f);
    });
    const visited = new Set();
    let cur = folderId;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const node = map.get(cur);
      if (!node || !node.parentId) return false;
      if (node.parentId === possibleAncestorId) return true;
      cur = node.parentId;
    }
    return false;
  }

  function getFolderDescendantIds(folderId) {
    const result = new Set();
    if (!folderId) return result;
    const folders = Array.isArray(state.folders) ? state.folders : [];
    const byParent = new Map();
    folders.forEach((f) => {
      if (!f || !f.id) return;
      const pid = f.parentId || null;
      if (!byParent.has(pid)) byParent.set(pid, []);
      byParent.get(pid).push(f.id);
    });
    const queue = [folderId];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur || result.has(cur)) continue;
      result.add(cur);
      const children = byParent.get(cur);
      if (children) {
        for (let i = 0; i < children.length; i++) {
          if (!result.has(children[i])) queue.push(children[i]);
        }
      }
    }
    return result;
  }

  function getFolderSubtreeStats(folderId) {
    const descIds = getFolderDescendantIds(folderId);
    let chatCount = 0;
    let lastChatMs = 0;
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || !c.folderId || !descIds.has(c.folderId)) continue;
      chatCount += 1;
      const ms = getChatLastPostMs(c);
      if (ms > lastChatMs) lastChatMs = ms;
    }

    let lastFolderMs = 0;
    const folders = Array.isArray(state.folders) ? state.folders : [];
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (!f || !descIds.has(f.id)) continue;
      const ts = (typeof f.updatedAt === 'number' && Number.isFinite(f.updatedAt) && f.updatedAt > 0)
        ? f.updatedAt
        : parseEntityIdTimestampMs(f.id);
      if (ts > lastFolderMs) lastFolderMs = ts;
    }

    return {
      chatCount,
      folderCount: Math.max(0, descIds.size - 1),
      lastPostMs: lastChatMs > 0 ? lastChatMs : lastFolderMs
    };
  }

  function normalizeFoldersTree() {
    const rawList = Array.isArray(state.folders) ? state.folders : [];
    const seenIds = new Set();
    const clean = [];
    let foldersDirty = false;

    for (let i = 0; i < rawList.length; i++) {
      const item = sanitizeFolderForDB(rawList[i]);
      if (!item || seenIds.has(item.id)) {
        foldersDirty = true;
        continue;
      }
      seenIds.add(item.id);
      clean.push(item);
    }

    const folderMap = new Map();
    clean.forEach((f) => folderMap.set(f.id, f));

    // Drop invalid parentId references and break any cycles
    clean.forEach((f) => {
      if (f.parentId && !folderMap.has(f.parentId)) {
        f.parentId = null;
        foldersDirty = true;
        return;
      }
      const visited = new Set([f.id]);
      let cur = f.parentId;
      while (cur) {
        if (visited.has(cur)) {
          f.parentId = null;
          foldersDirty = true;
          break;
        }
        visited.add(cur);
        const parent = folderMap.get(cur);
        cur = parent ? parent.parentId : null;
      }
    });

    state.folders = clean;
    sortFoldersPinnedFirst();

    // Clean orphan folderId on chats
    const chats = Array.isArray(state.chats) ? state.chats : [];
    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (c && c.folderId && !folderMap.has(c.folderId)) {
        c.folderId = null;
        persistChat(c);
      }
    }

    // Ensure nextOrder stays strictly below every existing order
    let minOrder = 0;
    for (let i = 0; i < chats.length; i++) {
      const ord = Number(chats[i] && chats[i].order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    }
    for (let i = 0; i < clean.length; i++) {
      const ord = Number(clean[i].order);
      if (Number.isFinite(ord) && ord < minOrder) minOrder = ord;
    }
    if (!Number.isFinite(state.nextOrder) || state.nextOrder >= minOrder) {
      state.nextOrder = minOrder - 1;
    }

    if (state.expandedFolderIds && typeof state.expandedFolderIds.forEach === 'function') {
      Array.from(state.expandedFolderIds).forEach((fid) => {
        if (!folderMap.has(fid)) state.expandedFolderIds.delete(fid);
      });
    }
    if (state.selectedFolderIds && typeof state.selectedFolderIds.forEach === 'function') {
      Array.from(state.selectedFolderIds).forEach((fid) => {
        if (!folderMap.has(fid)) state.selectedFolderIds.delete(fid);
      });
    }

    if (foldersDirty) {
      persistFolders();
    } else {
      invalidateHistoryCatalog();
    }
  }

  /* =========================================================================
     LLM HISTORY CATALOG & EPHEMERAL HANDLE INDEX (DFS, COLOR & PIN, NO HIDDEN FILTER)
     - Visual hidden curtain is intentionally ignored here: all folders/chats are visible
     - Sequential ephemeral handles F1..Fn / C1..Cm rebuild cleanly on any tree mutation
     ========================================================================= */
  const HISTORY_CATALOG_FULL_LIMIT = 140;
  const historyCatalogCache = {
    dirty: true,
    version: 0,
    activeChatId: null,
    folderCount: 0,
    chatCount: 0,
    activeHandle: null,
    handleToEntry: new Map(),
    idToHandle: new Map(),
    folderChildren: new Map(),
    folderMap: new Map(),
    chatMap: new Map(),
    fullText: ''
  };

  function invalidateHistoryCatalog() {
    if (typeof historyCatalogCache === 'object' && historyCatalogCache) {
      historyCatalogCache.dirty = true;
    }
  }

  function sanitizeCatalogLabel(raw, fallback) {
    const s = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return s || fallback;
  }

  function getFolderPathLabels(folderId) {
    if (!folderId) return 'Root';
    const fMap = new Map();
    const folders = Array.isArray(state.folders) ? state.folders : [];
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (f && f.id) fMap.set(f.id, f);
    }
    const parts = [];
    const visited = new Set();
    let cur = folderId;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      const node = fMap.get(cur);
      if (!node) break;
      parts.unshift(sanitizeCatalogLabel(node.name, 'Untitled Folder'));
      cur = node.parentId || null;
    }
    return parts.length > 0 ? parts.join(' / ') : 'Root';
  }

  const HISTORY_COLOR_PRESETS = Object.freeze({
    yellow: '#E8BA4C',
    orange: '#EC8B57',
    pink: '#E580A4',
    green: '#3EA054',
    blue: '#318EDC',
    light_green: '#75CA8E',
    purple: '#9D70D0',
    dark_purple: '#542F7A',
    red: '#810E28'
  });

  const HISTORY_COLOR_HEX_TO_PRESET = Object.freeze(
    Object.keys(HISTORY_COLOR_PRESETS).reduce((acc, key) => {
      acc[HISTORY_COLOR_PRESETS[key].toUpperCase()] = key;
      return acc;
    }, Object.create(null))
  );

  function resolveHistoryColor(raw) {
    if (raw === undefined) {
      return { provided: false, valid: true, value: null, kind: 'omitted', preset: null };
    }
    if (raw === null) {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    if (typeof raw !== 'string') {
      return { provided: true, valid: false, value: null, kind: 'invalid', preset: null };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    const normKey = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
    if (normKey === 'default' || normKey === 'none' || normKey === 'reset' || normKey === 'clear') {
      return { provided: true, valid: true, value: null, kind: 'default', preset: null };
    }
    if (Object.prototype.hasOwnProperty.call(HISTORY_COLOR_PRESETS, normKey)) {
      return {
        provided: true,
        valid: true,
        value: HISTORY_COLOR_PRESETS[normKey],
        kind: 'preset',
        preset: normKey
      };
    }
    const hex = normalizeHexColor(trimmed);
    if (hex) {
      const matchedPreset = HISTORY_COLOR_HEX_TO_PRESET[hex] || null;
      return {
        provided: true,
        valid: true,
        value: hex,
        kind: matchedPreset ? 'preset' : 'hex',
        preset: matchedPreset
      };
    }
    return { provided: true, valid: false, value: null, kind: 'invalid', preset: null };
  }

  function formatHistoryColorForCatalog(rawColor) {
    if (typeof rawColor !== 'string') return '';
    const trimmed = rawColor.trim();
    if (!trimmed) return '';
    const hex = normalizeHexColor(trimmed);
    if (!hex) return trimmed;
    return HISTORY_COLOR_HEX_TO_PRESET[hex] || hex;
  }

  function ensureHistoryFolderPath(rawPath, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const colorRes = resolveHistoryColor(o.color);
    if (!colorRes.valid) {
      return {
        ok: false,
        error: `Invalid folder color "${String(o.color)}". Use one of (${Object.keys(HISTORY_COLOR_PRESETS).join(', ')}), a #RRGGBB hex code, or "default".`
      };
    }
    const hasPinned = typeof o.pinned === 'boolean';
    const applyStyleToExisting = o.applyStyleToExisting !== false;

    let parts = String(rawPath || '')
      .split(/[\/\\]+/)
      .map((s) => sanitizeCatalogLabel(s, ''))
      .filter(Boolean);

    if (parts.length > 1 && parts[0].toLowerCase() === 'root') {
      parts = parts.slice(1);
    }
    if (parts.length === 0 || (parts.length === 1 && parts[0].toLowerCase() === 'root')) {
      return {
        ok: true,
        isRoot: true,
        folder: null,
        id: null,
        handle: 'root',
        path: 'Root',
        createdCount: 0,
        createdHandles: [],
        changed: false
      };
    }

    if (!Array.isArray(state.folders)) state.folders = [];
    let curParentId = typeof o.parentId === 'string' && o.parentId.trim() ? o.parentId.trim() : null;
    if (curParentId && !state.folders.some((f) => f && f.id === curParentId)) {
      curParentId = null;
    }

    const createdFolders = [];
    let curFolder = null;
    let changed = false;

    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i].slice(0, 64);
      const segLower = seg.toLowerCase();
      const isLast = i === parts.length - 1;

      let existing = null;
      for (let j = 0; j < state.folders.length; j++) {
        const f = state.folders[j];
        if (!f || !f.id) continue;
        if ((f.parentId || null) !== curParentId) continue;
        if (sanitizeCatalogLabel(f.name, '').toLowerCase() === segLower) {
          existing = f;
          break;
        }
      }

      if (existing) {
        curFolder = existing;
        if (isLast && applyStyleToExisting) {
          if (colorRes.provided && (curFolder.color || null) !== colorRes.value) {
            curFolder.color = colorRes.value;
            curFolder.updatedAt = Date.now();
            changed = true;
          }
          if (hasPinned && Boolean(curFolder.pinned) !== o.pinned) {
            curFolder.pinned = o.pinned;
            curFolder.updatedAt = Date.now();
            changed = true;
          }
        }
      } else {
        curFolder = createNewFolderObject({
          name: seg,
          parentId: curParentId,
          color: isLast && colorRes.provided ? colorRes.value : null,
          pinned: isLast && hasPinned ? o.pinned : false
        });
        state.folders.push(curFolder);
        createdFolders.push(curFolder);
        changed = true;
      }
      curParentId = curFolder.id;
    }

    if (changed) {
      sortFoldersPinnedFirst();
      persistFolders();
      persistSettings();
      ensureHistoryCatalogIndex(true);
    } else {
      ensureHistoryCatalogIndex(false);
    }

    return {
      ok: true,
      isRoot: false,
      folder: curFolder,
      id: curFolder.id,
      handle: getHistoryHandleById(curFolder.id, 'folder'),
      path: getFolderPathLabels(curFolder.id),
      createdCount: createdFolders.length,
      createdHandles: createdFolders.map((f) => getHistoryHandleById(f.id, 'folder')).filter(Boolean),
      changed
    };
  }

  function formatCatalogFolderFlags(folder, extraCountText) {
    const flags = [];
    if (folder.pinned) flags.push('pin');
    const colorLabel = formatHistoryColorForCatalog(folder.color);
    if (colorLabel) flags.push(`color:${colorLabel}`);
    if (extraCountText) flags.push(extraCountText);
    return flags.length > 0 ? ` (${flags.join(', ')})` : '';
  }

  function formatCatalogChatFlags(chat, isActive) {
    const flags = [];
    if (isActive) flags.push('ACTIVE');
    if (chat.pinned) flags.push('pin');
    const colorLabel = formatHistoryColorForCatalog(chat.color);
    if (colorLabel) flags.push(`color:${colorLabel}`);
    if (typeof chat.anchor === 'string' && chat.anchor.trim()) flags.push('anchor');
    if (chat.reference && ((typeof chat.reference.text === 'string' && chat.reference.text.trim()) || (Array.isArray(chat.reference.images) && chat.reference.images.length > 0))) flags.push('ref');
    if (chat.workingDoc && typeof chat.workingDoc.text === 'string' && chat.workingDoc.text.trim()) flags.push('doc');
    const msgCount = getChatTotalMessageCount(chat);
    flags.push(`${msgCount}m`);
    return ` (${flags.join(', ')})`;
  }

  function compareTreeSiblings(a, b) {
    const aPin = Boolean(a.item && a.item.pinned);
    const bPin = Boolean(b.item && b.item.pinned);
    if (aPin !== bPin) return aPin ? -1 : 1;
    const aOrd = Number(a.item && a.item.order);
    const bOrd = Number(b.item && b.item.order);
    const ao = Number.isFinite(aOrd) ? aOrd : 0;
    const bo = Number.isFinite(bOrd) ? bOrd : 0;
    if (ao !== bo) return ao - bo;
    return String(a.id || '').localeCompare(String(b.id || ''));
  }

  function buildHistoryCatalogGraph() {
    const folders = Array.isArray(state.folders) ? state.folders : [];
    const chats = Array.isArray(state.chats) ? state.chats : [];
    const folderMap = new Map();
    const chatMap = new Map();
    const childrenByParent = new Map();

    const addChild = (pid, entry) => {
      const key = pid || null;
      if (!childrenByParent.has(key)) childrenByParent.set(key, []);
      childrenByParent.get(key).push(entry);
    };

    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (!f || !f.id || folderMap.has(f.id)) continue;
      folderMap.set(f.id, f);
    }

    folderMap.forEach((f, fid) => {
      let pid = (typeof f.parentId === 'string' && folderMap.has(f.parentId)) ? f.parentId : null;
      if (pid) {
        const seen = new Set([fid]);
        let cur = pid;
        while (cur) {
          if (seen.has(cur)) {
            pid = null;
            break;
          }
          seen.add(cur);
          const parent = folderMap.get(cur);
          cur = parent && parent.parentId && folderMap.has(parent.parentId) ? parent.parentId : null;
        }
      }
      addChild(pid, { kind: 'folder', id: fid, item: f });
    });

    for (let i = 0; i < chats.length; i++) {
      const c = chats[i];
      if (!c || !c.id || chatMap.has(c.id)) continue;
      chatMap.set(c.id, c);
      const pid = (typeof c.folderId === 'string' && folderMap.has(c.folderId)) ? c.folderId : null;
      addChild(pid, { kind: 'chat', id: c.id, item: c });
    }

    childrenByParent.forEach((arr) => arr.sort(compareTreeSiblings));

    const handleToEntry = new Map();
    const idToHandle = new Map();
    let fSeq = 0;
    let cSeq = 0;
    let activeHandle = null;
    const visitedFolders = new Set();

    const assignDfs = (pid) => {
      const kids = childrenByParent.get(pid) || [];
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.kind === 'folder') {
          if (visitedFolders.has(k.id)) continue;
          visitedFolders.add(k.id);
          fSeq += 1;
          const h = `F${fSeq}`;
          handleToEntry.set(h, { kind: 'folder', id: k.id });
          idToHandle.set(`folder:${k.id}`, h);
          assignDfs(k.id);
        } else {
          cSeq += 1;
          const h = `C${cSeq}`;
          handleToEntry.set(h, { kind: 'chat', id: k.id });
          idToHandle.set(`chat:${k.id}`, h);
          if (k.id === state.activeChatId) activeHandle = h;
        }
      }
    };

    assignDfs(null);

    historyCatalogCache.dirty = false;
    historyCatalogCache.version += 1;
    historyCatalogCache.activeChatId = state.activeChatId || null;
    historyCatalogCache.folderCount = fSeq;
    historyCatalogCache.chatCount = cSeq;
    historyCatalogCache.activeHandle = activeHandle;
    historyCatalogCache.handleToEntry = handleToEntry;
    historyCatalogCache.idToHandle = idToHandle;
    historyCatalogCache.folderChildren = childrenByParent;
    historyCatalogCache.folderMap = folderMap;
    historyCatalogCache.chatMap = chatMap;
    historyCatalogCache.fullText = '';
  }

  function ensureHistoryCatalogIndex(force = false) {
    if (force || historyCatalogCache.dirty || historyCatalogCache.activeChatId !== (state.activeChatId || null)) {
      buildHistoryCatalogGraph();
    }
  }

  function renderCatalogSubtreeLines(parentId, startDepth, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const compact = Boolean(o.compact);
    const keepChatIds = o.keepChatIds || null;
    const lines = [];
    const visited = new Set();

    const walk = (pid, depth) => {
      const kids = historyCatalogCache.folderChildren.get(pid) || [];
      const indent = depth > 0 ? '  '.repeat(depth) : '';
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        if (k.kind === 'folder') {
          if (visited.has(k.id)) continue;
          visited.add(k.id);
          const h = historyCatalogCache.idToHandle.get(`folder:${k.id}`) || k.id;
          const name = sanitizeCatalogLabel(k.item.name, 'Untitled Folder');
          let extra = '';
          if (compact) {
            const st = getFolderSubtreeStats(k.id);
            const parts = [];
            if (st.folderCount > 0) parts.push(`${st.folderCount}f`);
            parts.push(`${st.chatCount}c`);
            extra = parts.join('/');
          }
          lines.push(`${indent}[${h}/] ${name}${formatCatalogFolderFlags(k.item, extra)}`);
          walk(k.id, depth + 1);
        } else {
          if (compact && depth > 0 && keepChatIds && !keepChatIds.has(k.id)) continue;
          const h = historyCatalogCache.idToHandle.get(`chat:${k.id}`) || k.id;
          const title = sanitizeCatalogLabel(k.item.title, 'New Chat');
          const isActive = k.id === state.activeChatId;
          lines.push(`${indent}[${h}] ${title}${formatCatalogChatFlags(k.item, isActive)}`);
        }
      }
    };

    walk(parentId, startDepth);
    return lines;
  }

  function rebuildHistoryCatalog(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    ensureHistoryCatalogIndex(true);
    return getHistoryCatalog(Object.assign({}, o, { force: false }));
  }

  function normalizeHandleToken(raw) {
    if (typeof raw !== 'string') return '';
    return raw.trim().replace(/^\[|\]$/g, '').replace(/\/+$/, '').trim();
  }

  function resolveHistoryHandle(ref, expectedKind = null) {
    ensureHistoryCatalogIndex(false);
    if (ref === null || ref === undefined || ref === '') {
      if (expectedKind === 'folder' || expectedKind === null) {
        return { kind: 'root', id: null, handle: 'root', item: null };
      }
      return null;
    }

    const token = normalizeHandleToken(String(ref));
    if (!token || token.toLowerCase() === 'root' || token === '/') {
      if (expectedKind === 'folder' || expectedKind === null) {
        return { kind: 'root', id: null, handle: 'root', item: null };
      }
      return null;
    }

    const upper = token.toUpperCase();
    const mapped = historyCatalogCache.handleToEntry.get(upper);
    if (mapped) {
      if (expectedKind && mapped.kind !== expectedKind) return null;
      const item = mapped.kind === 'folder'
        ? historyCatalogCache.folderMap.get(mapped.id)
        : historyCatalogCache.chatMap.get(mapped.id);
      if (!item) return null;
      return { kind: mapped.kind, id: mapped.id, handle: upper, item };
    }

    if ((!expectedKind || expectedKind === 'folder') && historyCatalogCache.folderMap.has(token)) {
      const f = historyCatalogCache.folderMap.get(token);
      const h = historyCatalogCache.idToHandle.get(`folder:${token}`) || token;
      return { kind: 'folder', id: token, handle: h, item: f };
    }
    if ((!expectedKind || expectedKind === 'chat') && historyCatalogCache.chatMap.has(token)) {
      const c = historyCatalogCache.chatMap.get(token);
      const h = historyCatalogCache.idToHandle.get(`chat:${token}`) || token;
      return { kind: 'chat', id: token, handle: h, item: c };
    }

    return null;
  }

  function getHistoryHandleById(id, kind = null) {
    if (!id) return null;
    ensureHistoryCatalogIndex(false);
    if (kind === 'folder' || !kind) {
      const fh = historyCatalogCache.idToHandle.get(`folder:${id}`);
      if (fh) return fh;
    }
    if (kind === 'chat' || !kind) {
      const ch = historyCatalogCache.idToHandle.get(`chat:${id}`);
      if (ch) return ch;
    }
    return null;
  }

  function getHistoryCatalog(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    ensureHistoryCatalogIndex(Boolean(o.force));

    const folderRef = o.folder !== undefined && o.folder !== null && String(o.folder).trim() !== ''
      ? String(o.folder).trim()
      : null;

    if (folderRef) {
      const resolved = resolveHistoryHandle(folderRef, 'folder');
      if (!resolved) {
        return {
          ok: false,
          error: `Folder not found: ${folderRef}`,
          version: historyCatalogCache.version,
          folderCount: historyCatalogCache.folderCount,
          chatCount: historyCatalogCache.chatCount,
          activeHandle: historyCatalogCache.activeHandle,
          text: ''
        };
      }
      const targetId = resolved.kind === 'root' ? null : resolved.id;
      const pathStr = targetId ? getFolderPathLabels(targetId) : 'Root';
      const header = targetId
        ? `Catalog v${historyCatalogCache.version} · Folder [${resolved.handle}/] ${pathStr}${formatCatalogFolderFlags(resolved.item, '')}:`
        : `Catalog v${historyCatalogCache.version} · Root (${historyCatalogCache.folderCount} folders, ${historyCatalogCache.chatCount} chats, active=${historyCatalogCache.activeHandle || 'none'}):`;
      const lines = renderCatalogSubtreeLines(targetId, 0, { compact: false });
      const text = lines.length > 0 ? `${header}\n${lines.join('\n')}` : `${header}\n(empty)`;
      return {
        ok: true,
        version: historyCatalogCache.version,
        folderCount: historyCatalogCache.folderCount,
        chatCount: historyCatalogCache.chatCount,
        activeHandle: historyCatalogCache.activeHandle,
        compacted: false,
        text
      };
    }

    const totalItems = historyCatalogCache.folderCount + historyCatalogCache.chatCount;
    const shouldCompact = !o.full && totalItems > HISTORY_CATALOG_FULL_LIMIT;

    if (!shouldCompact && historyCatalogCache.fullText) {
      return {
        ok: true,
        version: historyCatalogCache.version,
        folderCount: historyCatalogCache.folderCount,
        chatCount: historyCatalogCache.chatCount,
        activeHandle: historyCatalogCache.activeHandle,
        compacted: false,
        text: historyCatalogCache.fullText
      };
    }

    const header = `Catalog v${historyCatalogCache.version} (${historyCatalogCache.folderCount} folders, ${historyCatalogCache.chatCount} chats, active=${historyCatalogCache.activeHandle || 'none'}):`;
    let lines;
    if (shouldCompact) {
      const keepChatIds = new Set();
      if (state.activeChatId) keepChatIds.add(state.activeChatId);
      const recent = [];
      historyCatalogCache.chatMap.forEach((c) => {
        if (c.pinned) keepChatIds.add(c.id);
        recent.push({ id: c.id, ts: getChatLastPostMs(c) });
      });
      recent.sort((a, b) => b.ts - a.ts);
      for (let i = 0; i < Math.min(15, recent.length); i++) {
        keepChatIds.add(recent[i].id);
      }
      lines = renderCatalogSubtreeLines(null, 0, { compact: true, keepChatIds });
      lines.push(`(Compacted: >${HISTORY_CATALOG_FULL_LIMIT} items. Pass folder="F#" to list all chats inside a folder.)`);
    } else {
      lines = renderCatalogSubtreeLines(null, 0, { compact: false });
    }

    const text = lines.length > 0 ? `${header}\n${lines.join('\n')}` : `${header}\n(empty)`;
    if (!shouldCompact) {
      historyCatalogCache.fullText = text;
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      folderCount: historyCatalogCache.folderCount,
      chatCount: historyCatalogCache.chatCount,
      activeHandle: historyCatalogCache.activeHandle,
      compacted: shouldCompact,
      text
    };
  }

  function formatChatAnchorForRead(chat) {
    if (!chat || typeof chat !== 'object') return '';
    ensureHistoryCatalogIndex(false);
    const handle = historyCatalogCache.idToHandle.get(`chat:${chat.id}`) || chat.id;
    const title = sanitizeCatalogLabel(chat.title, 'New Chat');
    const pathStr = getFolderPathLabels(chat.folderId);
    const folderHandle = chat.folderId ? (historyCatalogCache.idToHandle.get(`folder:${chat.folderId}`) || '') : 'root';
    const total = getChatTotalMessageCount(chat);
    const anchor = normalizeChatAnchor(chat.anchor);
    const ref = normalizeChatReference(chat.reference);
    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    const dirs = normalizeChatDirectives(chat.directives);
    const sum = normalizeChatSummary(chat.summary);

    const header = [
      `[${handle}] ${title}`,
      `folder: ${folderHandle && folderHandle !== 'root' ? `[${folderHandle}/] ` : ''}${pathStr}`,
      chat.id === state.activeChatId ? 'ACTIVE' : null,
      `messages: ${total}`,
      ref ? `ref: ${ref.text.length}ch/${ref.images.length}img` : null,
      wd && wd.text ? `working_doc: ${wd.text.length}ch` : null,
      dirs.length > 0 ? `directives: ${dirs.length}` : null,
      sum && sum.episodes ? `summary_episodes: ${sum.episodes.length}` : null
    ].filter(Boolean).join(' | ');

    const out = [header];
    if (anchor) {
      out.push(`[Anchor]\n${anchor}`);
    } else {
      out.push('[Anchor]\n(empty)');
    }
    return out.join('\n');
  }

  function formatChatForLlmRead(chat, opts = null) {
    if (!chat || typeof chat !== 'object') return '';
    ensureHistoryCatalogIndex(false);
    const o = opts && typeof opts === 'object' ? opts : {};
    if (o.anchorOnly) {
      return formatChatAnchorForRead(chat);
    }
    const hasAround = Number.isFinite(Number(o.aroundMsg)) && Number(o.aroundMsg) >= 1;
    const defaultLimit = hasAround ? 7 : 24;
    const limit = Math.max(1, Math.min(80, Math.round(Number(o.limit) || defaultLimit)));
    const offset = Math.max(0, Math.round(Number(o.offset) || 0));
    const fromEnd = o.fromEnd !== false;
    const isTargeted = hasAround || limit <= 5;
    const defaultMaxChars = isTargeted ? 22000 : 14000;
    const maxChars = Math.max(1000, Math.min(28000, Math.round(Number(o.maxChars) || defaultMaxChars)));
    const perMsgMax = isTargeted ? 14000 : 3200;

    const handle = historyCatalogCache.idToHandle.get(`chat:${chat.id}`) || chat.id;
    const title = sanitizeCatalogLabel(chat.title, 'New Chat');
    const pathStr = getFolderPathLabels(chat.folderId);
    const folderHandle = chat.folderId ? (historyCatalogCache.idToHandle.get(`folder:${chat.folderId}`) || '') : 'root';
    const hasSliceOverride = Array.isArray(o.messagesSlice);
    const msgs = hasSliceOverride ? o.messagesSlice : (Array.isArray(chat.messages) ? chat.messages : []);
    const total = hasSliceOverride ? Math.max(msgs.length, Number(o.totalMessages) || msgs.length) : getChatTotalMessageCount(chat);

    let startIdx = 0;
    let endIdx = 0;
    let localBase = 0;
    if (hasSliceOverride) {
      startIdx = Math.max(0, Number(o.startIdx) || 0);
      endIdx = Math.max(startIdx, Number(o.endIdx) || (startIdx + msgs.length));
      localBase = startIdx;
    } else if (total > 0) {
      if (hasAround) {
        const targetIdx = Math.max(0, Math.min(total - 1, Math.round(Number(o.aroundMsg)) - 1));
        const halfBefore = Math.floor((limit - 1) / 2);
        startIdx = Math.max(0, Math.min(Math.max(0, total - limit), targetIdx - halfBefore));
        endIdx = Math.min(total, startIdx + limit);
      } else if (fromEnd) {
        endIdx = Math.max(0, total - offset);
        startIdx = Math.max(0, endIdx - limit);
      } else {
        startIdx = Math.min(total, offset);
        endIdx = Math.min(total, startIdx + limit);
      }
    }

    const headerParts = [
      `[${handle}] ${title}`,
      `folder: ${folderHandle && folderHandle !== 'root' ? `[${folderHandle}/] ` : ''}${pathStr}`,
      `pin: ${chat.pinned ? 'yes' : 'no'}`,
      `color: ${formatHistoryColorForCatalog(chat.color) || 'default'}`,
      chat.id === state.activeChatId ? 'ACTIVE' : null,
      `messages: ${total}`
    ].filter(Boolean);

    if (total > 0) {
      headerParts.push(`showing: ${startIdx + 1}..${endIdx}`);
    }

    const out = [headerParts.join(' | ')];
    const chatAnchor = normalizeChatAnchor(chat.anchor);
    if (chatAnchor) {
      out.push(`[Anchor]: ${chatAnchor}`);
    }
    if (total === 0) {
      out.push('(no messages)');
      return out.join('\n');
    }

    let usedChars = out[0].length;
    let truncated = false;

    for (let i = startIdx; i < endIdx; i++) {
      const m = msgs[i - localBase];
      if (!m) continue;
      if (o.excludeMaster && m.kind === 'master') continue;
      const isNote = m.kind === 'note';
      const roleTag = isNote ? 'NOTE' : (m.kind === 'master' ? (m.role === 'assistant' ? 'MASTER' : 'MASTER_USER') : (m.role === 'assistant' ? 'ASSISTANT' : 'USER'));
      let body = (m.role === 'assistant' && !isNote)
        ? (typeof m.plainText === 'string' ? m.plainText : (typeof m.text === 'string' ? m.text : ''))
        : (typeof m.text === 'string' ? m.text : (typeof m.plainText === 'string' ? m.plainText : ''));
      if (m.role === 'assistant' && !isNote) {
        body = sanitizeTextForLlmHistory(body);
        if (!o.keepRawTags) {
          body = stripTtsTagsOutsideCode(body, false);
        }
      }
      body = body.trim();

      const extras = [];
      if (Array.isArray(m.attachments) && m.attachments.length > 0) {
        m.attachments.forEach((a) => {
          if (a && a.name) extras.push(`[att: ${sanitizeCatalogLabel(a.name, 'file')}]`);
        });
      }
      if (Array.isArray(m.images) && m.images.length > 0) {
        extras.push(`[${m.images.length} img]`);
      }
      if (extras.length > 0) {
        body = body ? `${body}\n${extras.join(' ')}` : extras.join(' ');
      }
      if (!body) body = '(empty)';
      if (body.length > perMsgMax) {
        body = body.slice(0, perMsgMax).trimEnd() + '… [clipped]';
      }

      const line = `#${i + 1} [${roleTag}]: ${body}`;
      if (usedChars + line.length + 2 > maxChars) {
        const remain = maxChars - usedChars - 40;
        if (remain > 120) {
          out.push(line.slice(0, remain).trimEnd() + '… [budget limit]');
        }
        truncated = true;
        break;
      }
      out.push(line);
      usedChars += line.length + 1;
    }

    if (truncated || startIdx > 0 || endIdx < total) {
      out.push(`(Range ${startIdx + 1}..${endIdx} of ${total}. Use around_msg=N or offset/limit/from_end to read more.)`);
    }

    return out.join('\n');
  }

  function getCleanSearchableMessageText(m) {
    if (!m || typeof m !== 'object') return '';
    const isNote = m.kind === 'note';
    let raw = (m.role === 'assistant' && !isNote)
      ? (typeof m.plainText === 'string' ? m.plainText : (typeof m.text === 'string' ? m.text : ''))
      : (typeof m.text === 'string' ? m.text : (typeof m.plainText === 'string' ? m.plainText : ''));
    if (!raw) return '';
    if (m.role === 'assistant' && !isNote) {
      raw = stripTtsTagsOutsideCode(sanitizeTextForLlmHistory(raw), false);
    }
    return raw;
  }

  function buildSearchSnippetAround(cleanText, matchIdx, matchLen) {
    const s = Math.max(0, matchIdx - 56);
    const e = Math.min(cleanText.length, matchIdx + Math.max(1, matchLen) + 104);
    let snippet = cleanText.slice(s, e).replace(/\s+/g, ' ').trim();
    if (s > 0) snippet = '…' + snippet;
    if (e < cleanText.length) snippet += '…';
    return snippet;
  }

  function formatSearchRoleTag(m) {
    if (!m) return 'MSG';
    if (m.kind === 'note') return 'NOTE';
    if (m.kind === 'master') return m.role === 'assistant' ? 'MASTER' : 'MASTER_USER';
    return m.role === 'assistant' ? 'ASSISTANT' : 'USER';
  }

  function tokenizeSearchQuery(qLower) {
    const parts = String(qLower || '').split(/[\s,.;:!?()\[\]{}"'«»—–\-\/\\]+/).filter((t) => t.length >= 2);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < parts.length && out.length < 8; i++) {
      if (!seen.has(parts[i])) {
        seen.add(parts[i]);
        out.push(parts[i]);
      }
    }
    return out;
  }

  function matchMessageByQuery(cleanText, qLower, tokens, tokenMode) {
    if (!cleanText) return null;
    const lower = cleanText.toLowerCase();
    if (!tokenMode) {
      const idx = lower.indexOf(qLower);
      if (idx === -1) return null;
      return { idx, len: qLower.length };
    }
    if (!tokens || tokens.length < 2) return null;
    let firstIdx = -1;
    let firstLen = 0;
    for (let i = 0; i < tokens.length; i++) {
      const pos = lower.indexOf(tokens[i]);
      if (pos === -1) return null;
      if (firstIdx === -1 || pos < firstIdx) {
        firstIdx = pos;
        firstLen = tokens[i].length;
      }
    }
    return firstIdx !== -1 ? { idx: firstIdx, len: firstLen } : null;
  }

  function searchHistoryCatalog(query, opts = null) {
    ensureHistoryCatalogIndex(false);
    const q = String(query || '').trim().toLowerCase();
    const o = opts && typeof opts === 'object' ? opts : {};
    const includeMessages = o.includeMessages !== false;
    const excludeMaster = Boolean(o.excludeMaster);
    const maxResults = Math.max(1, Math.min(50, Math.round(Number(o.maxResults) || 20)));
    const maxSnippetsPerChat = Math.max(1, Math.min(5, Math.round(Number(o.maxSnippetsPerChat) || 3)));

    if (!q) {
      return { ok: false, error: 'Empty search query', version: historyCatalogCache.version, text: '' };
    }

    const folderHits = [];
    const chatHits = [];

    historyCatalogCache.folderMap.forEach((f, fid) => {
      const name = sanitizeCatalogLabel(f.name, 'Untitled Folder');
      if (name.toLowerCase().includes(q)) {
        const h = historyCatalogCache.idToHandle.get(`folder:${fid}`) || fid;
        folderHits.push(`[${h}/] ${getFolderPathLabels(fid)}${formatCatalogFolderFlags(f, '')}`);
      }
    });

    historyCatalogCache.chatMap.forEach((c, cid) => {
      if (chatHits.length >= maxResults) return;
      const title = sanitizeCatalogLabel(c.title, 'New Chat');
      const h = historyCatalogCache.idToHandle.get(`chat:${cid}`) || cid;
      const pathStr = getFolderPathLabels(c.folderId);
      const titleMatched = title.toLowerCase().includes(q);
      const msgMatches = [];

      if (includeMessages && Array.isArray(c.messages)) {
        const unloadedOffset = getChatUnloadedCount(c);
        for (let i = c.messages.length - 1; i >= 0; i--) {
          const m = c.messages[i];
          if (!m || (excludeMaster && m.kind === 'master')) continue;
          const clean = getCleanSearchableMessageText(m);
          if (!clean) continue;
          const idx = clean.toLowerCase().indexOf(q);
          if (idx !== -1) {
            msgMatches.push({
              msgNum: unloadedOffset + i + 1,
              role: formatSearchRoleTag(m),
              snippet: buildSearchSnippetAround(clean, idx, q.length)
            });
            if (msgMatches.length >= maxSnippetsPerChat) break;
          }
        }
      }

      if (titleMatched || msgMatches.length > 0) {
        const isActive = cid === state.activeChatId;
        const headLine = `[${h}] ${title} (${pathStr})${formatCatalogChatFlags(c, isActive)}`;
        if (msgMatches.length > 0) {
          const detailLines = msgMatches.map((hm) => `  #${hm.msgNum} [${hm.role}]: "${hm.snippet}"`);
          chatHits.push(`${headLine}\n${detailLines.join('\n')}`);
        } else {
          chatHits.push(headLine);
        }
      }
    });

    const parts = [`Search "${query}" (Catalog v${historyCatalogCache.version}):`];
    if (folderHits.length > 0) {
      parts.push('Folders:\n' + folderHits.slice(0, maxResults).join('\n'));
    }
    if (chatHits.length > 0) {
      parts.push('Chats:\n' + chatHits.join('\n'));
    }
    if (folderHits.length === 0 && chatHits.length === 0) {
      parts.push('(no matches)');
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      folderHitsCount: folderHits.length,
      chatHitsCount: chatHits.length,
      text: parts.join('\n')
    };
  }

  async function searchHistoryMessagesFull(query, opts = null) {
    ensureHistoryCatalogIndex(false);
    const rawQ = String(query || '').trim();
    const qLower = rawQ.toLowerCase();
    const o = opts && typeof opts === 'object' ? opts : {};
    const includeMessages = o.includeMessages !== false;
    const excludeMaster = Boolean(o.excludeMaster);
    const maxResults = Math.max(1, Math.min(50, Math.round(Number(o.maxResults) || 20)));
    const maxHitsPerChat = Math.max(1, Math.min(5, Math.round(Number(o.maxHitsPerChat) || 3)));

    if (!qLower) {
      return { ok: false, error: 'Empty search query', version: historyCatalogCache.version, text: '' };
    }

    const folderHits = [];
    historyCatalogCache.folderMap.forEach((f, fid) => {
      const name = sanitizeCatalogLabel(f.name, 'Untitled Folder');
      if (name.toLowerCase().includes(qLower)) {
        const h = historyCatalogCache.idToHandle.get(`folder:${fid}`) || fid;
        folderHits.push(`[${h}/] ${getFolderPathLabels(fid)}${formatCatalogFolderFlags(f, '')}`);
      }
    });

    // Precompute unloaded chunk base offsets per chat so archived message indices map 1:1 to global #msgNum
    const chatChunkOffsets = new Map();
    const chatLoadedStart = new Map();
    historyCatalogCache.chatMap.forEach((c, cid) => {
      const meta = getChatArchiveMeta(c);
      const startChunk = getChatLoadedStartChunk(c);
      chatLoadedStart.set(cid, startChunk);
      const offsets = [];
      let cursor = 0;
      for (let i = 0; i < meta.length; i++) {
        offsets.push(cursor);
        cursor += Number(meta[i] && meta[i].count) || 0;
      }
      chatChunkOffsets.set(cid, offsets);
    });

    // Single pass scan of unloaded chatArchive chunks in IndexedDB when includeMessages is enabled
    const archiveChunks = [];
    if (includeMessages) {
      await waitForChatPersistence();
      try {
        const db = await openDB();
        if (db.objectStoreNames.contains('chatArchive')) {
          await new Promise((resolve) => {
            const tx = db.transaction('chatArchive', 'readonly');
            const req = tx.objectStore('chatArchive').openCursor();
            req.onsuccess = (ev) => {
              const cur = ev.target && ev.target.result;
              if (cur) {
                const val = cur.value;
                if (val && val.chatId && historyCatalogCache.chatMap.has(val.chatId) && Array.isArray(val.messages)) {
                  const loadedStart = chatLoadedStart.get(val.chatId) || 0;
                  const chunkIdx = Number(val.chunkIndex) || 0;
                  if (chunkIdx < loadedStart) {
                    archiveChunks.push({ chatId: val.chatId, chunkIndex: chunkIdx, messages: val.messages });
                  }
                }
                cur.continue();
              } else {
                resolve();
              }
            };
            req.onerror = () => resolve();
          });
        }
      } catch (_) {}
    }

    const tokens = tokenizeSearchQuery(qLower);

    const runMessageScan = (tokenMode) => {
      const perChat = new Map();
      const ensureRec = (cid) => {
        if (!perChat.has(cid)) {
          perChat.set(cid, { titleMatched: false, totalMsgHits: 0, hits: [] });
        }
        return perChat.get(cid);
      };

      historyCatalogCache.chatMap.forEach((c, cid) => {
        const title = sanitizeCatalogLabel(c.title, 'New Chat');
        const tMatch = !tokenMode
          ? title.toLowerCase().includes(qLower)
          : (tokens.length >= 2 && tokens.every((tk) => title.toLowerCase().includes(tk)));
        if (tMatch) {
          ensureRec(cid).titleMatched = true;
        }
        if (!includeMessages || !Array.isArray(c.messages)) return;
        const unloadedOffset = getChatUnloadedCount(c);
        for (let i = c.messages.length - 1; i >= 0; i--) {
          const m = c.messages[i];
          if (!m || (excludeMaster && m.kind === 'master')) continue;
          const clean = getCleanSearchableMessageText(m);
          const hit = matchMessageByQuery(clean, qLower, tokens, tokenMode);
          if (!hit) continue;
          const rec = ensureRec(cid);
          rec.totalMsgHits += 1;
          if (rec.hits.length < maxHitsPerChat) {
            rec.hits.push({
              msgNum: unloadedOffset + i + 1,
              role: formatSearchRoleTag(m),
              snippet: buildSearchSnippetAround(clean, hit.idx, hit.len)
            });
          }
        }
      });

      if (includeMessages && archiveChunks.length > 0) {
        // Scan newest archive chunks first so recent matches appear first
        archiveChunks.sort((a, b) => b.chunkIndex - a.chunkIndex);
        for (let ci = 0; ci < archiveChunks.length; ci++) {
          const ch = archiveChunks[ci];
          const offsets = chatChunkOffsets.get(ch.chatId) || [];
          const baseOffset = offsets[ch.chunkIndex] !== undefined ? offsets[ch.chunkIndex] : (ch.chunkIndex * CHAT_ARCHIVE_CHUNK_SIZE);
          const msgs = ch.messages;
          for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (!m || (excludeMaster && m.kind === 'master')) continue;
            const clean = getCleanSearchableMessageText(m);
            const hit = matchMessageByQuery(clean, qLower, tokens, tokenMode);
            if (!hit) continue;
            const rec = ensureRec(ch.chatId);
            rec.totalMsgHits += 1;
            if (rec.hits.length < maxHitsPerChat) {
              rec.hits.push({
                msgNum: baseOffset + i + 1,
                role: formatSearchRoleTag(m),
                snippet: buildSearchSnippetAround(clean, hit.idx, hit.len)
              });
            }
          }
        }
      }

      return perChat;
    };

    let matchMode = 'exact';
    let perChatMatches = runMessageScan(false);
    let totalMessageHits = 0;
    perChatMatches.forEach((rec) => { totalMessageHits += rec.totalMsgHits; });

    if (includeMessages && totalMessageHits === 0 && perChatMatches.size === 0 && tokens.length >= 2) {
      const tokenMatches = runMessageScan(true);
      let tokenMsgHits = 0;
      tokenMatches.forEach((rec) => { tokenMsgHits += rec.totalMsgHits; });
      if (tokenMsgHits > 0 || tokenMatches.size > 0) {
        matchMode = 'all_words';
        perChatMatches = tokenMatches;
        totalMessageHits = tokenMsgHits;
      }
    }

    const chatHits = [];
    let totalMatchedChats = 0;
    historyCatalogCache.chatMap.forEach((c, cid) => {
      const rec = perChatMatches.get(cid);
      if (!rec || (!rec.titleMatched && rec.totalMsgHits === 0)) return;
      totalMatchedChats += 1;
      if (chatHits.length >= maxResults) return;
      const title = sanitizeCatalogLabel(c.title, 'New Chat');
      const h = historyCatalogCache.idToHandle.get(`chat:${cid}`) || cid;
      const pathStr = getFolderPathLabels(c.folderId);
      const isActive = cid === state.activeChatId;
      const headLine = `[${h}] ${title} (${pathStr})${formatCatalogChatFlags(c, isActive)}${rec.totalMsgHits > 0 ? ` [${rec.totalMsgHits} ${rec.totalMsgHits === 1 ? 'hit' : 'hits'}]` : ''}`;
      if (rec.hits.length > 0) {
        rec.hits.sort((a, b) => b.msgNum - a.msgNum);
        const detailLines = rec.hits.map((hm) => `  #${hm.msgNum} [${hm.role}]: "${hm.snippet}"`);
        if (rec.totalMsgHits > rec.hits.length) {
          detailLines.push(`  (+${rec.totalMsgHits - rec.hits.length} more matching messages in this chat)`);
        }
        chatHits.push(`${headLine}\n${detailLines.join('\n')}`);
      } else {
        chatHits.push(headLine);
      }
    });

    const modeNote = matchMode === 'all_words' ? ' [all-words fallback]' : '';
    const parts = [`Search "${rawQ}"${modeNote} (Catalog v${historyCatalogCache.version}, client-scanned full history + archive):`];
    if (folderHits.length > 0) {
      parts.push('Folders:\n' + folderHits.slice(0, maxResults).join('\n'));
    }
    if (chatHits.length > 0) {
      parts.push('Chats:\n' + chatHits.join('\n'));
      if (totalMatchedChats > chatHits.length) {
        parts.push(`(Showing ${chatHits.length} of ${totalMatchedChats} matching chats; increase max_results or refine query.)`);
      }
      if (totalMessageHits > 0) {
        parts.push('(To read any matched post in full, call read_chat with chat="C#" and around_msg=N.)');
      }
    }
    if (folderHits.length === 0 && chatHits.length === 0) {
      parts.push('(no matches)');
    }

    return {
      ok: true,
      version: historyCatalogCache.version,
      matchMode,
      folderHitsCount: folderHits.length,
      chatHitsCount: totalMatchedChats,
      totalMessageHits,
      text: parts.join('\n')
    };
  }

  /* =========================================================================
     SHARED iOS AUDIO SESSION & DECODE AUDIO CONTEXT
     ========================================================================= */
  let sharedDecodeAudioCtx = null;

  const AUDIO_CONTROL_GUARD_MS = 500;
  let audioControlLockUntil = 0;

  function lockAudioControls(ms = AUDIO_CONTROL_GUARD_MS) {
    const dur = Math.max(0, Math.round(Number(ms) || AUDIO_CONTROL_GUARD_MS));
    if (dur <= 0) return audioControlLockUntil;
    const until = Date.now() + dur;
    if (until > audioControlLockUntil) {
      audioControlLockUntil = until;
    }
    return audioControlLockUntil;
  }

  function isAudioControlLocked() {
    return Date.now() < audioControlLockUntil;
  }

  function setAudioSessionType(type, force = false) {
    try {
      if (navigator.audioSession && typeof navigator.audioSession.type === 'string') {
        if (!force && navigator.audioSession.type === type) {
          return false;
        }
        navigator.audioSession.type = type;
        return true;
      }
    } catch (_) {}
    return false;
  }

  function setPreservesPitch(audioEl, enabled) {
    try { audioEl.preservesPitch = enabled; } catch (_) {}
    try { audioEl.webkitPreservesPitch = enabled; } catch (_) {}
    try { audioEl.mozPreservesPitch = enabled; } catch (_) {}
  }

  function getDecodeAudioContext() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!sharedDecodeAudioCtx || sharedDecodeAudioCtx.state === 'closed') {
      sharedDecodeAudioCtx = new AC();
    }
    return sharedDecodeAudioCtx;
  }

  function closeDecodeAudioContext() {
    if (!sharedDecodeAudioCtx) return;
    const ctx = sharedDecodeAudioCtx;
    sharedDecodeAudioCtx = null;
    try {
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        ctx.close().catch(() => {});
      }
    } catch (_) {}
  }


  /* =========================================================================
     TTS TAG PACK CONTAINER ({{tag}}) & LEGACY IR STRIP HELPERS
     ========================================================================= */
  const TTS_IR_EVENTS = ['pause', 'sigh', 'laugh', 'chuckle', 'breath'];
  const TTS_IR_PAIRED = ['whisper', 'soft', 'loud', 'slow', 'fast', 'emphasis'];
  const TTS_IR_ALL = TTS_IR_EVENTS.concat(TTS_IR_PAIRED);
  // Also strip legacy tags from older chats so they never leak into UI or unsupported TTS engines
  const TTS_LEGACY_TAGS = ['giggle', 'cry', 'tsk', 'build-intensity', 'lower-pitch', 'decrease-intensity', 'laugh-speak', 'higher-pitch', 'sing-song', 'singing'];
  const TTS_IR_RE = new RegExp(`\\[(\\/?)(${TTS_IR_ALL.join('|')})\\]`, 'gi');
  const TTS_STRIP_RE = new RegExp(`\\[\\/?(?:${TTS_IR_ALL.concat(TTS_LEGACY_TAGS).join('|')})\\]`, 'gi');
  const TTS_CONTAINER_RE = /\{\{([^{}\r\n]{1,140})\}\}/g;
  const TTS_ANY_TOKEN_RE = new RegExp(
    `(\\{\\{[^{}\\r\\n]{1,140}\\}\\}|\\[(?:\\/?(?:${TTS_IR_ALL.join('|')})|[A-Za-z][A-Za-z0-9 ,./:;!?()'_-]{0,139})\\]|<\\/?(?:${TTS_IR_PAIRED.join('|')})>)`,
    'gi'
  );

  // Legacy prompt constant kept only for backward compatibility until chat.js migrates to Tag Pack
  const TTS_TAGS_SYSTEM_PROMPT = [
    '[TTS Speech Markup — Active]',
    'Insert inline speech tags sparingly and naturally for voice synthesis (never inside code blocks or URLs):',
    '- Events (standalone): [pause], [sigh], [laugh], [chuckle], [breath]',
    '- Prosody (paired wrappers): [whisper]...[/whisper], [soft]...[/soft], [loud]...[/loud], [slow]...[/slow], [fast]...[/fast], [emphasis]...[/emphasis]',
    'Use ONLY these exact lowercase tags in square brackets. Never explain or mention the tags.'
  ].join('\n');

  const CONTROL_DIRECTIVE_RE = /\[\[\s*(?:VOICE|HANDOFF)\s*:[^\]\r\n]{1,160}\]\]/gi;
  const TTS_SAY_WRAPPER_RE = /\[\[\s*\/?\s*say\s*\]\]/gi;

  function stripControlDirectives(text, hideIncompleteTail = false) {
    if (!text) return '';
    let s = String(text).replace(CONTROL_DIRECTIVE_RE, (match, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      const needsSpace =
        prev && next &&
        !/[\s(\[«“"'*_~]/.test(prev) &&
        !/[\s.,!?;:…)\]"'»”*_~]/.test(next);
      return needsSpace ? ' ' : '';
    });
    if (hideIncompleteTail) {
      const dirTail = s.match(/(\[\[(?:[^\]\r\n]{0,160}\]?)|\[)$/);
      if (dirTail) {
        const tail = dirTail[1];
        if (
          tail === '[' ||
          tail === '[[' ||
          /^\[\[\s*(?:v(?:o(?:i(?:c(?:e(?::.*)?)?)?)?)?|h(?:a(?:n(?:d(?:o(?:f(?:f(?::.*)?)?)?)?)?)?)?)?$/i.test(tail)
        ) {
          s = s.slice(0, s.length - tail.length);
        }
      }
    }
    return s;
  }

  function isVoiceTagPackActive(ttsId = state.ttsId, draftOverride = null) {
    if (!ttsModelSupportsTagPack(ttsId)) return false;
    const d = (draftOverride && typeof draftOverride === 'object') ? draftOverride : state.voiceDraft;
    if (!d || d.tagPackEnabled === false) return false;
    const parsed = parseTagPack(d.tagPack);
    if (ttsModelSupportsPrompt(ttsId)) {
      return Boolean(parsed.hasVoiceDirection || parsed.hasTtsSystemPrompt);
    }
    if (parsed.fishOverrideEnabled) {
      return Boolean(parsed.hasFishOverride);
    }
    return parsed.hasAnyActiveStage;
  }

  // Compatibility alias (persona.ttsTags removed; Tag Pack lives in voice presets)
  function isPersonaTtsTagsActive() {
    return isVoiceTagPackActive(state.ttsId);
  }

  const SPEAKABLE_CHAR_RE = /[A-Za-z0-9\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0600-\u06FF\u0590-\u05FF]/;
  const SAY_OPEN_TAG_RE = /((?:\{\{[^{}\r\n]{1,140}\}\}[ \t]*){0,3})\[\[\s*say\s*\]\]/i;
  const SAY_CLOSE_TAG_RE = /\[\[\s*\/\s*say\s*\]\]/i;
  const SAY_BLOCK_EXTRACT_RE = /((?:\{\{[^{}\r\n]{1,140}\}\}[ \t]*){0,3})\[\[\s*say\s*\]\]([\s\S]*?)(?:\[\[\s*\/\s*say\s*\]\]|(?=\[\[\s*say\s*\]\])|$)/gi;

  function hasSayOpenTag(raw) {
    return Boolean(raw && SAY_OPEN_TAG_RE.test(String(raw)));
  }

  function stripSayWrappers(text, hideIncompleteTail = false) {
    if (!text) return '';
    let s = String(text).replace(TTS_SAY_WRAPPER_RE, (match, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      const needsSpace =
        prev && next &&
        !/[\s(\[«“"'*_~]/.test(prev) &&
        !/[\s.,!?;:…)\]"'»”*_~]/.test(next);
      return needsSpace ? ' ' : '';
    });
    if (hideIncompleteTail) {
      const sayTail = s.match(/(\[\[(?:\s*\/?\s*(?:s(?:a(?:y(?:\s*\]?)?)?)?)?)?|\[)$/i);
      if (sayTail) {
        s = s.slice(0, s.length - sayTail[1].length);
      }
    }
    return s;
  }

  function unwrapOuterSpeechQuotes(segment) {
    const s = String(segment || '').trim();
    if (!s) return '';
    const m = s.match(/^((?:\{\{[^{}\r\n]{1,140}\}\}[ \t]*)+)([\s\S]*)$/);
    const prefix = m ? m[1] : '';
    let body = (m ? m[2] : s).trim();
    const pairs = [
      ['"', '"'],
      ['«', '»'],
      ['“', '”'],
      ['„', '“'],
      ['„', '”']
    ];
    for (let i = 0; i < pairs.length; i++) {
      const op = pairs[i][0];
      const cl = pairs[i][1];
      if (body.length >= 2 && body.startsWith(op) && body.endsWith(cl)) {
        const inner = body.slice(1, -1).trim();
        if (op === cl) {
          const innerCount = (inner.match(/"/g) || []).length;
          if (innerCount % 2 === 0 && !/["«“”»]\s+\S/.test(inner)) {
            body = inner;
            break;
          }
        } else if (!inner.includes(cl)) {
          body = inner;
          break;
        }
      }
    }
    return `${prefix}${body}`.trim();
  }

  function stripInlineDashAttribution(lineBody) {
    const segs = String(lineBody || '').split(/[ \t]+[—–][ \t]+/);
    if (segs.length <= 1) return String(lineBody || '').trim();
    const spoken = [];
    for (let i = 0; i < segs.length; i += 2) {
      let part = segs[i].trim();
      if (!part) continue;
      const nextSpoken = (i + 2 < segs.length) ? segs[i + 2].trim() : '';
      if (/[,;]$/.test(part)) {
        if (!nextSpoken || /^(?:\{\{[^{}\r\n]{1,140}\}\}\s*)*[A-ZА-ЯЁ0-9]/.test(nextSpoken)) {
          part = part.replace(/[,;]+$/, '.');
        }
      }
      spoken.push(part);
    }
    return spoken.join(' ').trim();
  }

  function extractSayBlocks(raw, streaming = false) {
    if (!raw) return '';
    const src = String(raw);
    const parts = [];
    SAY_BLOCK_EXTRACT_RE.lastIndex = 0;
    let m;
    while ((m = SAY_BLOCK_EXTRACT_RE.exec(src)) !== null) {
      const prefix = (m[1] || '').trim();
      let inner = String(m[2] || '').replace(TTS_SAY_WRAPPER_RE, '');
      if (streaming) {
        inner = inner.replace(/(\[\[(?:\s*\/?\s*(?:s(?:a(?:y(?:\s*\]?)?)?)?)?)?|\[)$/i, '');
      }
      inner = unwrapOuterSpeechQuotes(inner.trim());
      if (!inner) continue;
      parts.push(prefix ? `${prefix} ${inner}` : inner);
    }
    return parts.join('\n\n');
  }

  function extractQuotedOrDashDialogue(raw) {
    if (!raw) return null;
    const s = String(raw);
    const quoteRe = /((?:\{\{[^{}\r\n]{1,140}\}\}[ \t]*){0,3})(?:"([^"\n]{1,1200})"|«([^»\n]{1,1200})»|“([^”\n]{1,1200})”|„([^“”\n]{1,1200})[“”])/g;
    const hits = [];
    let hasStrongQuote = false;
    let m;
    while ((m = quoteRe.exec(s)) !== null) {
      const tagPref = (m[1] || '').trim();
      let inner = (m[2] || m[3] || m[4] || m[5] || '').trim();
      if (!inner || !SPEAKABLE_CHAR_RE.test(inner)) continue;
      if (/[ \t]+[—–][ \t]+/.test(inner)) {
        inner = stripInlineDashAttribution(inner);
      }
      if (!inner || !SPEAKABLE_CHAR_RE.test(inner)) continue;
      const plainInner = inner.replace(TTS_CONTAINER_RE, '').trim();
      const words = plainInner ? plainInner.split(/\s+/).filter(Boolean) : [];
      const endsPunct = /[.!?…,;:—–]$/.test(plainInner);
      const startsCapMulti = words.length >= 2 && /^[A-ZА-ЯЁ0-9—–…]/.test(plainInner);
      if (endsPunct || startsCapMulti || words.length >= 4) {
        hasStrongQuote = true;
      }
      hits.push({
        pos: m.index,
        kind: 'quote',
        text: tagPref ? `${tagPref} ${inner}` : inner
      });
    }

    const dashHits = [];
    const lines = s.split('\n');
    let linePos = 0;
    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const t = rawLine.trim();
      const dm = t.match(/^((?:\{\{[^{}\r\n]{1,140}\}\}[ \t]*){0,3})[—–][ \t]+(.+)$/);
      if (dm) {
        const pref = (dm[1] || '').trim();
        const spoken = stripInlineDashAttribution(dm[2]);
        if (spoken && SPEAKABLE_CHAR_RE.test(spoken)) {
          dashHits.push({
            pos: linePos,
            kind: 'dash',
            text: pref ? `${pref} ${spoken}` : spoken
          });
        }
      }
      linePos += rawLine.length + 1;
    }

    const useQuotes = hasStrongQuote && hits.length > 0 && (() => {
      const outside = s.replace(quoteRe, ' ').replace(/\s+/g, ' ').trim();
      return outside.length >= 6 || !outside;
    })();
    const useDashes = dashHits.length > 0;

    if (!useQuotes && !useDashes) return null;
    const combined = (useQuotes ? hits : []).concat(useDashes ? dashHits : []);
    combined.sort((a, b) => a.pos - b.pos);
    return combined.map((item) => item.text).join('\n\n');
  }

  function extractDialogueOnlySpeech(raw, opts = null) {
    if (!raw) return '';
    const streaming = Boolean(opts && opts.streaming);
    let s = String(raw).replace(/\r\n/g, '\n');

    // Priority 1: Ironclad [[say]]...[[/say]] whitelist — zero narration leakage
    if (hasSayOpenTag(s)) {
      return extractSayBlocks(s, streaming);
    }

    // Priority 2: Fallback cleaner for legacy messages, imported cards, or untagged replies
    s = stripSayWrappers(s, streaming);

    // 1. Remove bolded RP speaker prefixes at start of lines or directly before quoted speech
    s = s.replace(/^[ \t]*\*\*[^*\n]{1,48}:\*\*[ \t]*/gm, '');
    s = s.replace(/^[ \t]*\*\*[^*\n]{1,48}\*\*:[ \t]*/gm, '');
    s = s.replace(/\*\*[^*\n]{1,48}:\*\*[ \t]*(?=["«“])/g, '');
    s = s.replace(/\*\*[^*\n]{1,48}\*\*:[ \t]*(?=["«“])/g, '');

    // 2. Protect **bold** and __bold__ spans so italic action stripping never breaks emphasized dialogue
    const boldTokens = [];
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, (full) => {
      const idx = boldTokens.length;
      boldTokens.push(full);
      return `@@DIALBOLD_${idx}@@`;
    });
    s = s.replace(/(^|[^A-Za-z0-9\u0400-\u04FF_])(__([^_\n]+?)__)(?=$|[^A-Za-z0-9\u0400-\u04FF_])/g, (_, pre, full) => {
      const idx = boldTokens.length;
      boldTokens.push(full);
      return `${pre}@@DIALBOLD_${idx}@@`;
    });

    // 3. Strip single-asterisk (*action narration*, incl. multi-line inside one paragraph) and standalone underscore (_action narration_) blocks
    s = s.replace(/\*([^\s*\n](?:(?!\n\n)[^*])*[^\s*\n]|[^\s*\n])\*/g, ' ');
    s = s.replace(/(^|[^A-Za-z0-9\u0400-\u04FF_])_([^\s_\n](?:[^_\n]*[^\s_\n])?)_(?=$|[^A-Za-z0-9\u0400-\u04FF_])/g, '$1 ');

    // 4. While streaming, hide any trailing unclosed *narration or _narration on the active paragraph so it never flickers on screen
    if (streaming) {
      const lastPara = s.lastIndexOf('\n\n');
      const tailOff = lastPara !== -1 ? lastPara + 2 : 0;
      let tail = s.slice(tailOff);
      let openStar = -1;
      for (let i = 0; i < tail.length; i++) {
        if (tail[i] === '*') {
          if (tail[i + 1] === '*') {
            i += 1;
            continue;
          }
          const lineStart = tail.lastIndexOf('\n', i) + 1;
          const prefix = tail.slice(lineStart, i);
          if (/^\s*$/.test(prefix) && tail[i + 1] === ' ') continue;
          if (tail[i + 1] && !/\s/.test(tail[i + 1])) {
            openStar = i;
            break;
          }
        }
      }
      if (openStar !== -1 && (tail.length - openStar) < 900) {
        s = s.slice(0, tailOff + openStar);
      }

      tail = s.slice(tailOff);
      const uMatch = tail.match(/(?:^|[^A-Za-z0-9\u0400-\u04FF_])_(?=[^\s_])/);
      if (uMatch && uMatch.index !== undefined) {
        const cutPos = uMatch.index + (tail[uMatch.index] === '_' ? 0 : 1);
        if ((tail.length - cutPos) < 900) {
          s = s.slice(0, tailOff + cutPos);
        }
      }
    }

    // 5. Restore protected **bold** / __bold__ spans
    s = s.replace(/@@DIALBOLD_(\d+)@@/g, (_, idx) => boldTokens[Number(idx)] || '');

    // 6. If unasterisked narration wraps quoted or dash dialogue, extract strictly the spoken lines
    const extracted = extractQuotedOrDashDialogue(s);
    if (extracted !== null) {
      return extracted;
    }

    // 7. Clean residual punctuation-only lines and unwrap outer matching quotes on pure speech lines
    const paras = s.split(/\n{2,}/);
    const outParas = [];
    for (let pi = 0; pi < paras.length; pi++) {
      const lines = paras[pi].split('\n');
      const keptLines = [];
      for (let li = 0; li < lines.length; li++) {
        const trimmed = lines[li].replace(/[ \t]{2,}/g, ' ').trim();
        if (!trimmed) continue;
        const plainCheck = trimmed.replace(TTS_CONTAINER_RE, '').trim();
        if (!SPEAKABLE_CHAR_RE.test(plainCheck)) continue;
        keptLines.push(unwrapOuterSpeechQuotes(trimmed));
      }
      if (keptLines.length > 0) {
        outParas.push(keptLines.join('\n'));
      }
    }
    return outParas.join('\n\n');
  }

  const TTS_BRACKET_CONNECTORS = new Set([
    'with', 'in', 'a', 'an', 'and', 'or', 'the', 'of', 'to', 'into', 'on', 'at',
    'but', 'then', 'as', 'by', 'for', 'from', 'out', 'up', 'down', 'off', 'over',
    'very', 'so', 'too', 'more', 'less', 'slightly', 'barely', 'almost', 'half',
    'quite', 'rather', 'just', 'super', 'ultra', 'extra', 'increasingly', 'mildly',
    'faintly', 'really', 'bit', 'little', 'getting', 'becoming', 'turning', 'dropping'
  ]);

  const TTS_BRACKET_LEXICON = new Set(
    FISH_S2_TAG_POOL.join(' ').toLowerCase().split(/\s+/)
      .concat(TTS_IR_ALL)
      .concat(TTS_LEGACY_TAGS)
      .concat([
        'rapid', 'rapidly', 'rapid-fire', 'excited', 'excitedly', 'softly', 'slowly', 'quickly',
        'loudly', 'quiet', 'quietly', 'calmly', 'gently', 'warmly', 'cold', 'coldly', 'sharp',
        'sharply', 'dry', 'dryly', 'deadpan', 'raspy', 'rasp', 'hoarse', 'husky', 'gravelly',
        'velvety', 'strained', 'scream', 'screams', 'screaming', 'yell', 'yells', 'yelling',
        'murmur', 'murmurs', 'murmuring', 'mutter', 'mutters', 'muttering', 'mumble', 'mumbling',
        'snarl', 'snarls', 'snarling', 'hiss', 'hisses', 'hissing', 'pant', 'pants', 'panting',
        'sob', 'sobs', 'sobbing', 'crying', 'weep', 'weeps', 'weeping', 'giggles', 'giggling',
        'snicker', 'snickering', 'scoff', 'scoffs', 'scoffing', 'snort', 'snorts', 'snorting',
        'inhale', 'inhales', 'inhaling', 'exhale', 'exhales', 'exhaling', 'beat', 'hesitation',
        'hesitantly', 'stammer', 'stammers', 'stammering', 'stutter', 'stutters', 'stuttering',
        'trembling', 'shaky', 'shaking', 'cracking', 'intense', 'intensely', 'explosive',
        'furiously', 'menacingly', 'playfully', 'sarcastically', 'mockingly', 'teasing',
        'teasingly', 'seductive', 'flirty', 'whispered', 'whispers', 'whispering', 'shout',
        'shouts', 'shouting', 'roar', 'roars', 'roaring', 'growl', 'growls', 'growling',
        'hushed', 'low', 'high', 'fast', 'slow', 'urgently', 'frantic', 'frantically',
        'panicked', 'anxiously', 'nervously', 'exhausted', 'bored', 'annoyed', 'irritated',
        'exasperated', 'impatient', 'dismissive', 'smugly', 'confidently', 'proud', 'cheerful',
        'happily', 'joyful', 'sadly', 'somber', 'melancholy', 'mournful', 'bitter', 'bitterly',
        'grim', 'seriously', 'stern', 'dramatic', 'theatrical', 'breathy', 'airy', 'intimate',
        'monotone', 'flat', 'flatly', 'robotic', 'energetic', 'enthusiastic', 'curious',
        'confused', 'skeptical', 'doubtful', 'relieved', 'shocked', 'gasp', 'gasps', 'gasping',
        'groan', 'groans', 'groaning', 'moan', 'moaning', 'yawn', 'yawning', 'cough', 'coughing',
        'sneeze', 'sneezing', 'whistle', 'whistling', 'hum', 'humming', 'chanting', 'staccato',
        'clipped', 'abrupt', 'sudden', 'suddenly', 'rising', 'falling', 'tone', 'voice', 'pace',
        'delivery', 'register', 'pitch', 'volume', 'speed', 'tempo', 'cadence', 'intensity',
        'emotion', 'throat', 'clearing', 'deep', 'short', 'long', 'slight', 'angrily', 'icy',
        'fiery', 'booming', 'muffled', 'choked', 'cackle', 'cackling', 'chuckles', 'chuckling',
        'sighs', 'sighing', 'laughs', 'laughing', 'breaths', 'pauses', 'brisk', 'briskly',
        'crisp', 'hurried', 'hurriedly', 'rushed', 'measured', 'deliberate', 'deliberately',
        'emphatic', 'emphatically', 'pointed', 'pointedly', 'bluntly', 'curtly', 'wry', 'wryly',
        'ironic', 'ironically', 'cynical', 'cynically', 'venomous', 'vicious', 'viciously',
        'fierce', 'fiercely', 'wild', 'wildly', 'manic', 'unhinged', 'tensely', 'tight',
        'tightly', 'relaxed', 'casual', 'casually', 'tender', 'tenderly', 'affectionate',
        'shyly', 'timid', 'timidly', 'meek', 'meekly', 'bold', 'boldly', 'firm', 'firmly',
        'bright', 'brightly', 'dark', 'darkly', 'heavy', 'heavily', 'light', 'lightly',
        'drawl', 'drawling', 'purr', 'purring', 'cooing', 'fast-paced', 'slow-paced',
        'drawn-out', 'matter-of-fact', 'dead-serious', 'half-whisper', 'sotto', 'voce'
      ])
  );

  const TTS_BRACKET_CANDIDATE_RE = /\[([^[\]\r\n]{2,140})\]/g;

  function isLikelySquareBracketTtsTag(rawInner) {
    const inner = String(rawInner || '').trim();
    if (inner.length < 2 || inner.length > 140) return false;
    // Reject client/system tags, citations, URLs, code syntax, non-ASCII, and ALL-CAPS labels
    if (/[^A-Za-z ,;.'’!?&-]/.test(inner)) return false;
    if (inner === inner.toUpperCase() && /[A-Z]/.test(inner)) return false;

    const lower = inner.toLowerCase();
    // Match exact custom stage tags configured in the active voice preset
    if (typeof state === 'object' && state && state.voiceDraft && state.voiceDraft.tagPack) {
      const parsedPack = parseTagPack(state.voiceDraft.tagPack);
      if (parsedPack && parsedPack.allowedSet && parsedPack.allowedSet.has(lower)) {
        return true;
      }
    }

    const words = lower.replace(/[^a-z'-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 16) return false;

    let contentCount = 0;
    let lexHits = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i].replace(/^'+|'+$/g, '');
      if (!w) continue;
      if (TTS_BRACKET_CONNECTORS.has(w)) continue;
      contentCount += 1;
      if (TTS_BRACKET_LEXICON.has(w)) {
        lexHits += 1;
      } else if (w.includes('-')) {
        const subParts = w.split('-').filter(Boolean);
        if (subParts.length > 0 && subParts.some((sp) => TTS_BRACKET_LEXICON.has(sp))) {
          lexHits += 1;
        }
      }
    }

    if (contentCount === 0) return false;
    if (contentCount === 1) return lexHits === 1;
    return (lexHits / contentCount) >= 0.5;
  }

  function stripWhitelistedTtsTags(text, hideIncompleteTail = false) {
    if (!text) return '';
    // 0. Strip hidden client control directives ([[VOICE:...]], [[HANDOFF:...]]) and ironclad [[say]] wrappers
    let s = stripControlDirectives(String(text), hideIncompleteTail);
    s = stripSayWrappers(s, hideIncompleteTail);
    // 1. Strip {{...}} Tag Pack containers without gluing adjacent words or breaking markdown emphasis
    s = s.replace(TTS_CONTAINER_RE, (match, _inner, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      const needsSpace =
        prev && next &&
        !/[\s(\[«“"'*_~]/.test(prev) &&
        !/[\s.,!?;:…)\]"'»”*_~]/.test(next);
      return needsSpace ? ' ' : '';
    });

    // 2. Strip legacy [tag] IR tokens and leaked square-bracket TTS delivery tags (e.g. [excited, rapid])
    //    Strictly preserves Markdown links [label](url) / [label][ref], checkboxes, citations, client notes & non-ASCII
    s = s.replace(TTS_STRIP_RE, '');
    s = s.replace(TTS_BRACKET_CANDIDATE_RE, (match, inner, offset, full) => {
      const prev = offset > 0 ? full[offset - 1] : '';
      const next = offset + match.length < full.length ? full[offset + match.length] : '';
      if (prev === '[' || next === ']' || next === '(' || next === '[') {
        return match;
      }
      if (!isLikelySquareBracketTtsTag(inner)) {
        return match;
      }
      const needsSpace =
        prev && next &&
        !/[\s(\[«“"'*_~]/.test(prev) &&
        !/[\s.,!?;:…)\]"'»”*_~]/.test(next);
      return needsSpace ? ' ' : '';
    });

    // 3. Hide partial streaming tag tails so {{...}} or leaked [...] never flicker in chat bubbles
    if (hideIncompleteTail) {
      const braceTail = s.match(/(\{\{[^{}\r\n]{0,140}\}?|\{)$/);
      if (braceTail) {
        s = s.slice(0, s.length - braceTail[1].length);
      } else {
        const tailMatch = s.match(/(\[\/?[a-z][a-z ,'-]{0,46}|\[\/?)$/);
        if (tailMatch) {
          const rawTail = tailMatch[1];
          const prevChar = s.length > rawTail.length ? s[s.length - rawTail.length - 1] : '';
          if (prevChar !== '[') {
            s = s.slice(0, s.length - rawTail.length);
          }
        }
      }
    }

    s = s.replace(/[ \t]{2,}/g, ' ');
    s = s.replace(/[ \t]+([.,!?;:…])/g, '$1');
    s = s.replace(/([(\[«“])[ \t]+/g, '$1');
    s = s.replace(/^[ \t]+/gm, (m, offset, full) => {
      const after = full.slice(offset + m.length);
      return /^(?:[-*•]|\d+\.)\s/.test(after) ? m : '';
    });
    s = s.replace(/\n{3,}/g, '\n\n');
    return s;
  }

  function stripTtsTagsOutsideCode(raw, hideIncompleteTail = false) {
    if (!raw) return '';
    const src = String(raw);
    const segments = [];
    const fenceRe = /```[\s\S]*?```/g;
    let last = 0;
    let m;

    const cleanNonFenced = (part, isLast) => {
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
      if (m.index > last) segments.push(cleanNonFenced(src.slice(last, m.index), false));
      segments.push(m[0]);
      last = fenceRe.lastIndex;
    }
    if (last < src.length) segments.push(cleanNonFenced(src.slice(last), true));
    return segments.join('').trim();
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

  async function parseResponseErrorText(resp) {
    try {
      const raw = await resp.text();
      if (!raw) return resp.statusText || '';
      try {
        const j = JSON.parse(raw);
        const errObj = Array.isArray(j) ? (j[0] && j[0].error) : (j && j.error);
        if (errObj) {
          if (resp.status === 429 && (Array.isArray(errObj.details) || /generativelanguage|quota/i.test(raw))) {
            parseGeminiQuotaError(raw, '');
          }
          const msg = errObj.message || '';
          const metaRaw = errObj.metadata && errObj.metadata.raw ? String(errObj.metadata.raw) : '';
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

  /* =========================================================================
     LAZY BLOB MEDIA STORE & LRU OBJECT-URL MANAGER (APP.media)
     - Native Blobs stored in IDB `media` keyed by SHA-256 content hash (`m-...`)
     - Synchronous `liveKeys` Set for O(1) existence checks without IDB reads
     - Bounded LRU ObjectURL cache with automatic revokeObjectURL on eviction / background
     - Zero chat mutation on media deletion: missing blobs render as placeholders
     ========================================================================= */
  const MEDIA_MAX_OBJECT_URLS = 16;
  const MEDIA_CATEGORY_KINDS = new Set(['image', 'audio', 'video']);

  const mediaLiveKeys = new Set();
  const mediaUrlCache = new Map(); // mediaId -> { url, mimeType, size }
  const mediaPinnedIds = new Set();
  const mediaPendingUrlLoads = new Map();
  let mediaIndexReady = false;

  function base64ToUint8Array(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  function base64ToBlob(b64, mimeType = 'application/octet-stream') {
    const bytes = base64ToUint8Array(b64);
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  function dataUrlToBlob(dataUrl, fallbackMime = 'application/octet-stream') {
    const raw = String(dataUrl || '');
    const commaIdx = raw.indexOf(',');
    if (commaIdx === -1) return null;
    const header = raw.slice(0, commaIdx);
    const body = raw.slice(commaIdx + 1);
    const mimeMatch = header.match(/^data:([^;,]+)/i);
    const parsedMime = (mimeMatch && mimeMatch[1] ? mimeMatch[1].trim().toLowerCase() : '') || fallbackMime || 'application/octet-stream';
    const isBase64 = /;base64$/i.test(header);
    try {
      if (isBase64) {
        const bytes = base64ToUint8Array(body);
        return { blob: new Blob([bytes], { type: parsedMime }), mimeType: parsedMime };
      }
      const decoded = decodeURIComponent(body);
      return { blob: new Blob([decoded], { type: parsedMime }), mimeType: parsedMime };
    } catch (_) {
      return null;
    }
  }

  function blobToDataUrl(blob, mimeOverride = '') {
    if (!blob) return Promise.resolve('');
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        let res = String(reader.result || '');
        const cleanMime = String(mimeOverride || '').trim();
        if (cleanMime && res.startsWith('data:')) {
          const commaIdx = res.indexOf(',');
          if (commaIdx !== -1) {
            res = `data:${cleanMime};base64,${res.slice(commaIdx + 1)}`;
          }
        }
        resolve(res);
      };
      reader.onerror = () => reject(new Error('Failed to encode blob as data URL'));
      reader.readAsDataURL(blob);
    });
  }

  async function blobToBase64(blob) {
    const du = await blobToDataUrl(blob);
    const idx = du.indexOf(',');
    return idx !== -1 ? du.slice(idx + 1) : '';
  }

  async function blobToText(blob) {
    if (!blob) return '';
    if (typeof blob.text === 'function') {
      return await blob.text();
    }
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read text blob'));
      reader.readAsText(blob, 'utf-8');
    });
  }

  function measureImageBlobDimensions(blob) {
    if (!blob) return Promise.resolve({ w: 0, h: 0 });
    return new Promise((resolve) => {
      let settled = false;
      let tmpUrl = '';
      const finish = (w, h) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (tmpUrl) {
          try { URL.revokeObjectURL(tmpUrl); } catch (_) {}
          tmpUrl = '';
        }
        resolve({
          w: Number.isFinite(w) && w > 0 ? Math.round(w) : 0,
          h: Number.isFinite(h) && h > 0 ? Math.round(h) : 0
        });
      };
      const timer = setTimeout(() => finish(0, 0), 4000);
      try {
        tmpUrl = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => finish(img.naturalWidth || img.width || 0, img.naturalHeight || img.height || 0);
        img.onerror = () => finish(0, 0);
        img.src = tmpUrl;
      } catch (_) {
        finish(0, 0);
      }
    });
  }

  async function hashBlobToMediaId(blob) {
    const ab = typeof blob.arrayBuffer === 'function'
      ? await blob.arrayBuffer()
      : await new Response(blob).arrayBuffer();
    const hex = await sha256BytesHex(new Uint8Array(ab));
    return `m-${hex.slice(0, 40)}`;
  }

  function evictLruUrlsIfNeeded() {
    if (mediaUrlCache.size <= MEDIA_MAX_OBJECT_URLS) return;
    for (const [key, entry] of mediaUrlCache.entries()) {
      if (mediaUrlCache.size <= MEDIA_MAX_OBJECT_URLS) break;
      if (mediaPinnedIds.has(key)) continue;
      mediaUrlCache.delete(key);
      if (entry && entry.url) {
        try { URL.revokeObjectURL(entry.url); } catch (_) {}
      }
    }
  }

  async function initMediaIndex() {
    const keys = await idbGetAllKeys('media');
    mediaLiveKeys.clear();
    if (Array.isArray(keys)) {
      for (let i = 0; i < keys.length; i++) {
        if (typeof keys[i] === 'string' && keys[i]) {
          mediaLiveKeys.add(keys[i]);
        }
      }
    }
    mediaIndexReady = true;
    return mediaLiveKeys.size;
  }

  function hasMedia(mediaId) {
    return Boolean(mediaId && mediaLiveKeys.has(mediaId));
  }

  async function putMediaBlob(blob, meta = {}) {
    if (!blob) return null;
    const mimeType = String(meta.mimeType || blob.type || 'application/octet-stream').trim();
    const typedBlob = (blob.type === mimeType || !mimeType) ? blob : new Blob([blob], { type: mimeType });
    const mediaId = await hashBlobToMediaId(typedBlob);
    const size = Math.max(0, Number(typedBlob.size) || 0);
    const w = typeof meta.w === 'number' && Number.isFinite(meta.w) && meta.w > 0 ? Math.round(meta.w) : undefined;
    const h = typeof meta.h === 'number' && Number.isFinite(meta.h) && meta.h > 0 ? Math.round(meta.h) : undefined;

    if (!mediaLiveKeys.has(mediaId)) {
      const record = {
        id: mediaId,
        blob: typedBlob,
        mimeType,
        size,
        w,
        h,
        createdAt: Date.now()
      };
      const ok = await idbPut('media', record);
      if (!ok) return null;
      mediaLiveKeys.add(mediaId);
      if (!meta.silent) {
        bus.emit('media:changed', { addedIds: [mediaId] });
      }
    }
    return { mediaId, mimeType, size, w, h };
  }

  async function putMediaBlobWithId(mediaId, blob, meta = {}) {
    const cleanId = String(mediaId || '').trim();
    if (!cleanId || !blob) return false;
    const mimeType = String(meta.mimeType || blob.type || 'application/octet-stream').trim();
    const typedBlob = (blob.type === mimeType || !mimeType) ? blob : new Blob([blob], { type: mimeType });
    const record = {
      id: cleanId,
      blob: typedBlob,
      mimeType,
      size: Math.max(0, Number(typedBlob.size) || 0),
      w: typeof meta.w === 'number' && Number.isFinite(meta.w) && meta.w > 0 ? Math.round(meta.w) : undefined,
      h: typeof meta.h === 'number' && Number.isFinite(meta.h) && meta.h > 0 ? Math.round(meta.h) : undefined,
      createdAt: typeof meta.createdAt === 'number' && meta.createdAt > 0 ? meta.createdAt : Date.now()
    };
    const ok = await idbPut('media', record);
    if (ok) mediaLiveKeys.add(cleanId);
    return ok;
  }

  async function putMediaDataUrl(dataUrl, meta = {}) {
    const parsed = dataUrlToBlob(dataUrl, meta.mimeType);
    if (!parsed || !parsed.blob) return null;
    let w = meta.w;
    let h = meta.h;
    const effMime = meta.mimeType || parsed.mimeType;
    if ((!w || !h) && /^image\//i.test(effMime)) {
      const dims = await measureImageBlobDimensions(parsed.blob);
      if (dims.w > 0 && dims.h > 0) {
        w = dims.w;
        h = dims.h;
      }
    }
    return await putMediaBlob(parsed.blob, Object.assign({}, meta, { mimeType: effMime, w, h }));
  }

  async function putMediaText(text, meta = {}) {
    const mimeType = String(meta.mimeType || 'text/plain;charset=utf-8').trim();
    const blob = new Blob([String(text || '')], { type: mimeType });
    return await putMediaBlob(blob, Object.assign({}, meta, { mimeType }));
  }

  async function getMediaRecord(mediaId) {
    if (!mediaId) return null;
    const rec = await idbGet('media', mediaId);
    if (!rec || !rec.blob) {
      if (mediaLiveKeys.delete(mediaId)) {
        bus.emit('media:changed', { missingId: mediaId });
      }
      return null;
    }
    mediaLiveKeys.add(mediaId);
    return rec;
  }

  async function getMediaBlob(mediaId) {
    const rec = await getMediaRecord(mediaId);
    return rec && rec.blob ? rec.blob : null;
  }

  async function getMediaDataUrl(mediaId, mimeOverride = '') {
    const rec = await getMediaRecord(mediaId);
    if (!rec || !rec.blob) return '';
    const effMime = String(mimeOverride || rec.mimeType || rec.blob.type || '').trim();
    return await blobToDataUrl(rec.blob, effMime);
  }

  async function getMediaText(mediaId) {
    const rec = await getMediaRecord(mediaId);
    if (!rec || !rec.blob) return null;
    return await blobToText(rec.blob);
  }

  async function acquireMediaUrl(mediaId, opts = {}) {
    if (!mediaId || !mediaLiveKeys.has(mediaId)) return null;
    if (opts && opts.pin) {
      mediaPinnedIds.add(mediaId);
    }

    if (mediaUrlCache.has(mediaId)) {
      const existing = mediaUrlCache.get(mediaId);
      // Refresh LRU position
      mediaUrlCache.delete(mediaId);
      mediaUrlCache.set(mediaId, existing);
      return existing.url;
    }

    if (mediaPendingUrlLoads.has(mediaId)) {
      return await mediaPendingUrlLoads.get(mediaId);
    }

    const loadPromise = (async () => {
      try {
        const rec = await getMediaRecord(mediaId);
        if (!rec || !rec.blob) return null;
        if (!mediaLiveKeys.has(mediaId)) return null;
        const url = URL.createObjectURL(rec.blob);
        mediaUrlCache.set(mediaId, {
          url,
          mimeType: rec.mimeType || rec.blob.type || '',
          size: Number(rec.size) || rec.blob.size || 0
        });
        evictLruUrlsIfNeeded();
        return url;
      } catch (_) {
        return null;
      } finally {
        mediaPendingUrlLoads.delete(mediaId);
      }
    })();

    mediaPendingUrlLoads.set(mediaId, loadPromise);
    return await loadPromise;
  }

  function unpinMediaUrl(mediaId) {
    if (!mediaId) return;
    mediaPinnedIds.delete(mediaId);
    evictLruUrlsIfNeeded();
  }

  function revokeMediaUrl(mediaId) {
    if (!mediaId) return;
    mediaPinnedIds.delete(mediaId);
    const entry = mediaUrlCache.get(mediaId);
    if (!entry) return;
    mediaUrlCache.delete(mediaId);
    if (entry.url) {
      try { URL.revokeObjectURL(entry.url); } catch (_) {}
    }
  }

  function releaseAllMediaUrls(opts = {}) {
    const keepPinned = Boolean(opts && opts.keepPinned);
    for (const [key, entry] of Array.from(mediaUrlCache.entries())) {
      if (keepPinned && mediaPinnedIds.has(key)) continue;
      mediaUrlCache.delete(key);
      if (!keepPinned) mediaPinnedIds.delete(key);
      if (entry && entry.url) {
        try { URL.revokeObjectURL(entry.url); } catch (_) {}
      }
    }
  }

  async function deleteMediaMany(mediaIds, opts = {}) {
    const ids = Array.from(new Set((mediaIds || []).filter((id) => typeof id === 'string' && id.trim())));
    if (ids.length === 0) return 0;
    ids.forEach((id) => {
      revokeMediaUrl(id);
      mediaLiveKeys.delete(id);
    });
    await idbDeleteMany('media', ids);
    if (!opts.silent) {
      bus.emit('media:changed', { deletedIds: ids });
    }
    return ids.length;
  }

  function collectReferencedMediaIds(chatsList) {
    const used = new Set();
    const chats = Array.isArray(chatsList) ? chatsList : (Array.isArray(state.chats) ? state.chats : []);
    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat) continue;
      if (chat.reference && Array.isArray(chat.reference.images)) {
        for (let ri = 0; ri < chat.reference.images.length; ri++) {
          const rim = chat.reference.images[ri];
          if (rim && typeof rim.mediaId === 'string' && rim.mediaId) {
            used.add(rim.mediaId);
          }
        }
      }
      if (Array.isArray(chat.archiveMeta)) {
        for (let ai = 0; ai < chat.archiveMeta.length; ai++) {
          const refs = chat.archiveMeta[ai] && chat.archiveMeta[ai].mediaRefs;
          if (!Array.isArray(refs)) continue;
          for (let ri = 0; ri < refs.length; ri++) {
            if (refs[ri] && typeof refs[ri].id === 'string' && refs[ri].id) {
              used.add(refs[ri].id);
            }
          }
        }
      }
      if (!Array.isArray(chat.messages)) continue;
      const msgs = chat.messages;
      for (let mi = 0; mi < msgs.length; mi++) {
        const m = msgs[mi];
        if (!m) continue;
        if (Array.isArray(m.attachments)) {
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (att && typeof att.mediaId === 'string' && att.mediaId) {
              used.add(att.mediaId);
            }
          }
        }
        if (Array.isArray(m.images)) {
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (img && typeof img.mediaId === 'string' && img.mediaId) {
              used.add(img.mediaId);
            }
          }
        }
      }
    }
    return used;
  }

  async function gcUnusedMedia(opts = {}) {
    if (!mediaIndexReady) await initMediaIndex();
    const referenced = collectReferencedMediaIds();
    const pendingAtts = Array.isArray(state.pendingAttachments) ? state.pendingAttachments : [];
    for (let i = 0; i < pendingAtts.length; i++) {
      if (pendingAtts[i] && typeof pendingAtts[i].mediaId === 'string' && pendingAtts[i].mediaId) {
        referenced.add(pendingAtts[i].mediaId);
      }
    }
    const orphans = [];
    mediaLiveKeys.forEach((id) => {
      if (!referenced.has(id)) orphans.push(id);
    });
    if (orphans.length === 0) return 0;
    return await deleteMediaMany(orphans, opts);
  }

  async function migrateLegacyChatsMedia() {
    if (!mediaIndexReady) await initMediaIndex();
    const chats = Array.isArray(state.chats) ? state.chats : [];
    let migratedFiles = 0;
    let migratedChats = 0;

    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !Array.isArray(chat.messages)) continue;
      let chatDirty = false;

      for (let mi = 0; mi < chat.messages.length; mi++) {
        const m = chat.messages[mi];
        if (!m) continue;

        if (Array.isArray(m.attachments)) {
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (!att) continue;

            if (typeof att.dataUrl === 'string' && att.dataUrl.startsWith('data:')) {
              const saved = await putMediaDataUrl(att.dataUrl, {
                mimeType: att.mimeType || '',
                w: att.w,
                h: att.h,
                silent: true
              });
              if (saved && saved.mediaId) {
                att.mediaId = saved.mediaId;
                att.mimeType = saved.mimeType || att.mimeType;
                att.size = saved.size || att.size || 0;
                if (saved.w) att.w = saved.w;
                if (saved.h) att.h = saved.h;
                delete att.dataUrl;
                delete att.thumbUrl;
                chatDirty = true;
                migratedFiles += 1;
              }
            } else if (att.kind === 'text' && typeof att.textContent === 'string' && !att.mediaId) {
              const saved = await putMediaText(att.textContent, {
                mimeType: att.mimeType || 'text/plain;charset=utf-8',
                silent: true
              });
              if (saved && saved.mediaId) {
                att.mediaId = saved.mediaId;
                att.size = saved.size || att.size || 0;
                delete att.textContent;
                chatDirty = true;
                migratedFiles += 1;
              }
            } else if (att.mediaId && (att.dataUrl || att.thumbUrl || att.textContent !== undefined)) {
              delete att.dataUrl;
              delete att.thumbUrl;
              delete att.textContent;
              chatDirty = true;
            }
          }
        }

        if (Array.isArray(m.images)) {
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img) continue;
            if (typeof img.url === 'string' && /^data:image\//i.test(img.url)) {
              const saved = await putMediaDataUrl(img.url, {
                mimeType: img.mimeType || '',
                w: img.w,
                h: img.h,
                silent: true
              });
              if (saved && saved.mediaId) {
                img.mediaId = saved.mediaId;
                img.mimeType = saved.mimeType || 'image/png';
                img.size = saved.size || 0;
                if (saved.w) img.w = saved.w;
                if (saved.h) img.h = saved.h;
                delete img.url;
                chatDirty = true;
                migratedFiles += 1;
              }
            }
          }
        }
      }

      if (chatDirty) {
        await idbPut('chats', sanitizeChatForDB(chat));
        migratedChats += 1;
      }
    }

    if (migratedFiles > 0) {
      bus.emit('media:changed', { migratedFiles, migratedChats });
    }
    return { migratedFiles, migratedChats };
  }

  function extractSnippetClean(rawText, maxChars = 150) {
    if (typeof rawText !== 'string' || !rawText.trim()) return '';
    const cleaned = stripTtsTagsOutsideCode(rawText, false)
      .replace(/```[\s\S]*?```/g, ' [code] ')
      .replace(/[#*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return '';
    return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars - 1).trim()}…` : cleaned;
  }

  function buildMediaCatalog(chatsList) {
    const chats = Array.isArray(chatsList) ? chatsList : (Array.isArray(state.chats) ? state.chats : []);
    const byId = new Map();

    const registerRef = (entryData) => {
      const id = entryData.mediaId;
      if (!id || !mediaLiveKeys.has(id)) return;
      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, {
          mediaId: id,
          category: entryData.category,
          kind: entryData.kind,
          name: entryData.name,
          mimeType: entryData.mimeType,
          size: entryData.size,
          w: entryData.w || 0,
          h: entryData.h || 0,
          createdAt: entryData.createdAt,
          oldestAt: entryData.createdAt,
          chatId: entryData.chatId,
          chatTitle: entryData.chatTitle,
          chatHidden: entryData.chatHidden,
          msgId: entryData.msgId,
          contextText: entryData.contextText,
          contextIsReply: entryData.contextIsReply,
          refCount: 1,
          refs: [{
            chatId: entryData.chatId,
            chatTitle: entryData.chatTitle,
            msgId: entryData.msgId,
            createdAt: entryData.createdAt,
            chatHidden: entryData.chatHidden
          }]
        });
      } else {
        existing.refCount += 1;
        existing.refs.push({
          chatId: entryData.chatId,
          chatTitle: entryData.chatTitle,
          msgId: entryData.msgId,
          createdAt: entryData.createdAt,
          chatHidden: entryData.chatHidden
        });
        if (entryData.size > existing.size) existing.size = entryData.size;
        if (!existing.w && entryData.w) existing.w = entryData.w;
        if (!existing.h && entryData.h) existing.h = entryData.h;
        if (entryData.createdAt > 0 && (existing.oldestAt === 0 || entryData.createdAt < existing.oldestAt)) {
          existing.oldestAt = entryData.createdAt;
        }
        // Keep metadata from the newest non-empty context reference
        if (entryData.createdAt >= existing.createdAt) {
          existing.createdAt = entryData.createdAt;
          existing.chatId = entryData.chatId;
          existing.chatTitle = entryData.chatTitle;
          existing.chatHidden = entryData.chatHidden;
          existing.msgId = entryData.msgId;
          if (entryData.contextText || !existing.contextText) {
            existing.contextText = entryData.contextText;
            existing.contextIsReply = entryData.contextIsReply;
          }
        }
      }
    };

    for (let ci = 0; ci < chats.length; ci++) {
      const chat = chats[ci];
      if (!chat || !chat.id || !Array.isArray(chat.messages)) continue;
      const chatTitle = (chat.title && chat.title.trim()) ? chat.title.trim() : 'New Chat';
      const chatHidden = Boolean(chat.hidden);

      if (chat.reference && Array.isArray(chat.reference.images)) {
        const refTs = (typeof chat.updatedAt === 'number' && chat.updatedAt > 0) ? chat.updatedAt : getChatLastPostMs(chat);
        for (let ri = 0; ri < chat.reference.images.length; ri++) {
          const rim = chat.reference.images[ri];
          if (!rim || !rim.mediaId || !mediaLiveKeys.has(rim.mediaId)) continue;
          registerRef({
            mediaId: rim.mediaId,
            category: 'media',
            kind: 'image',
            name: String(rim.name || 'Reference Image'),
            mimeType: String(rim.mimeType || 'image/jpeg'),
            size: Math.max(0, Number(rim.size) || 0),
            w: Number(rim.w) || 0,
            h: Number(rim.h) || 0,
            createdAt: refTs,
            chatId: chat.id,
            chatTitle,
            chatHidden,
            msgId: '',
            contextText: 'Reference image (Chat Properties)',
            contextIsReply: false
          });
        }
      }

      const unloadedMeta = getChatUnloadedArchiveMeta(chat);
      for (let ui = 0; ui < unloadedMeta.length; ui++) {
        const refs = unloadedMeta[ui] && unloadedMeta[ui].mediaRefs;
        if (!Array.isArray(refs)) continue;
        for (let ri = 0; ri < refs.length; ri++) {
          const ref = refs[ri];
          if (!ref || !ref.id || !mediaLiveKeys.has(ref.id)) continue;
          const isMedia = MEDIA_CATEGORY_KINDS.has(ref.kind);
          registerRef({
            mediaId: ref.id,
            category: isMedia ? 'media' : 'docs',
            kind: ref.kind || (isMedia ? 'image' : 'text'),
            name: String(ref.name || 'File'),
            mimeType: String(ref.mimeType || ''),
            size: Math.max(0, Number(ref.size) || 0),
            w: Number(ref.w) || 0,
            h: Number(ref.h) || 0,
            createdAt: Number(ref.createdAt) || 0,
            chatId: chat.id,
            chatTitle,
            chatHidden,
            msgId: ref.msgId || '',
            contextText: '',
            contextIsReply: false
          });
        }
      }

      const msgs = chat.messages;

      for (let mi = 0; mi < msgs.length; mi++) {
        const m = msgs[mi];
        if (!m) continue;
        const msgTs = getMessageTimestampMs(m, chat);

        const resolveMsgContext = () => {
          const ownRaw = m.role === 'user' ? (m.text || '') : (m.plainText || '');
          const ownClean = extractSnippetClean(ownRaw, 150);
          if (ownClean.length >= 25) {
            return { contextText: ownClean, contextIsReply: false };
          }
          // When user post has no/very short caption, pull start of next assistant reply as context
          if (m.role === 'user') {
            for (let ni = mi + 1; ni < msgs.length && ni <= mi + 2; ni++) {
              const nm = msgs[ni];
              if (nm && nm.role === 'assistant' && !nm.isError && nm.plainText) {
                const replyClean = extractSnippetClean(nm.plainText, 140);
                if (replyClean) {
                  return {
                    contextText: ownClean ? `${ownClean} · ↳ ${replyClean}` : replyClean,
                    contextIsReply: !ownClean
                  };
                }
                break;
              }
            }
          }
          return { contextText: ownClean, contextIsReply: false };
        };

        if (Array.isArray(m.attachments) && m.attachments.length > 0) {
          let cachedCtx = null;
          for (let ai = 0; ai < m.attachments.length; ai++) {
            const att = m.attachments[ai];
            if (!att || !att.mediaId || !mediaLiveKeys.has(att.mediaId)) continue;
            if (!cachedCtx) cachedCtx = resolveMsgContext();
            const isMedia = MEDIA_CATEGORY_KINDS.has(att.kind);
            registerRef({
              mediaId: att.mediaId,
              category: isMedia ? 'media' : 'docs',
              kind: att.kind || (isMedia ? 'image' : 'text'),
              name: String(att.name || 'File'),
              mimeType: String(att.mimeType || ''),
              size: Math.max(0, Number(att.size) || 0),
              w: Number(att.w) || 0,
              h: Number(att.h) || 0,
              createdAt: msgTs,
              chatId: chat.id,
              chatTitle,
              chatHidden,
              msgId: m.id || '',
              contextText: cachedCtx.contextText,
              contextIsReply: cachedCtx.contextIsReply
            });
          }
        }

        if (Array.isArray(m.images) && m.images.length > 0) {
          let cachedCtx = null;
          for (let ii = 0; ii < m.images.length; ii++) {
            const img = m.images[ii];
            if (!img || !img.mediaId || !mediaLiveKeys.has(img.mediaId)) continue;
            if (!cachedCtx) cachedCtx = resolveMsgContext();
            registerRef({
              mediaId: img.mediaId,
              category: 'media',
              kind: 'image',
              name: (img.alt && img.alt.trim() && img.alt.trim() !== 'Image') ? img.alt.trim() : 'AI Image',
              mimeType: String(img.mimeType || 'image/png'),
              size: Math.max(0, Number(img.size) || 0),
              w: Number(img.w) || 0,
              h: Number(img.h) || 0,
              createdAt: msgTs,
              chatId: chat.id,
              chatTitle,
              chatHidden,
              msgId: m.id || '',
              contextText: cachedCtx.contextText,
              contextIsReply: false
            });
          }
        }
      }
    }

    const items = Array.from(byId.values());
    let mediaBytes = 0;
    let docsBytes = 0;
    let mediaCount = 0;
    let docsCount = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.category === 'media') {
        mediaBytes += it.size;
        mediaCount += 1;
      } else {
        docsBytes += it.size;
        docsCount += 1;
      }
    }

    return {
      items,
      mediaBytes,
      docsBytes,
      totalBytes: mediaBytes + docsBytes,
      mediaCount,
      docsCount,
      totalCount: items.length
    };
  }

  const media = {
    MAX_OBJECT_URLS: MEDIA_MAX_OBJECT_URLS,
    initIndex: initMediaIndex,
    isReady: () => mediaIndexReady,
    has: hasMedia,
    getLiveCount: () => mediaLiveKeys.size,
    getAllLiveIds: () => Array.from(mediaLiveKeys),
    dataUrlToBlob,
    blobToDataUrl,
    blobToBase64,
    base64ToBlob,
    blobToText,
    measureImageDimensions: measureImageBlobDimensions,
    putBlob: putMediaBlob,
    putBlobWithId: putMediaBlobWithId,
    putDataUrl: putMediaDataUrl,
    putText: putMediaText,
    getRecord: getMediaRecord,
    getBlob: getMediaBlob,
    getDataUrl: getMediaDataUrl,
    getText: getMediaText,
    acquireUrl: acquireMediaUrl,
    unpinUrl: unpinMediaUrl,
    revokeUrl: revokeMediaUrl,
    releaseAllUrls: releaseAllMediaUrls,
    deleteMany: deleteMediaMany,
    collectReferencedIds: collectReferencedMediaIds,
    gcUnused: gcUnusedMedia,
    migrateLegacyChats: migrateLegacyChatsMedia,
    buildCatalog: buildMediaCatalog
  };

  const dom = {
    appShell, chatFeed, dockScrim, bottomDock, tier2Row, floatingPanelsLayer, scrollBottomBtn,
    composerCapsule, composerInputWrap, chatInput, clearInputBtn, sendBtn, sendIconSvg,
    micBtn, micIconSvg, micStatusBar, recDot, micStatusTimer, micStatusHint,
    modelBtnIcon, modelBtnLabel, thinkingBtnLabel,
    balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    privacyAccordionBtn, privacyAccordionCollapse, privacyBtnVal, privacyPinBtn, privacyPinLabel, privacyHistoryAccessToggle, privacyHistoryAccessVal, pinLockOverlay,
    micAccordionBtn, micAccordionCollapse, micSttBtn, micSttLabel, micAutoSendPauseInput, micHandsFreeBtn, micHandsFreeBtnLabel,
    personaDockBtn, audioDockBtn, ttsScrubBar, scrubPlayBtn, autoTtsBtn,
    statsPanel, audioPanel, saveVoicePresetBtn,
    ttsSelectLabel, voiceSelectLabel, sttSelectLabel, morphSelectLabel,
    speedSlider, pitchSlider, speedVal, pitchVal,
    personaPanel, personaSelectBtn, personaSelectLabel,
    personaInstructionsFieldWrap, personaInstructionsPreviewInput,
    personaLinkModelBtn, personaLinkModelLabel,
    personaLinkVoiceBtn, personaLinkVoiceLabel,
    personaLockModelBtn, personaLockModelLabel,
    personaLockReasoningBtn, personaLockReasoningLabel,
    personaPickerBackdrop, personaPickerPanel, personaPickerList,
    personaOtherAccessBtn, personaOtherAccessLabel,
    personaHistoryAccessBtn, personaHistoryAccessLabel,
    personaAvatarBtn, personaAvatarLabel, personaAvatarFileInput,
    personaBgBtn, personaBgLabel, personaBgFileInput,
    personaRingColorBtn, personaRingColorLabel, personaRingColorSwatch,
    personaDockAvatarImg,
    personaPanelCloseBtn, personaFabCancelBtn, personaFabDoneBtn,
    savePersonaPresetBtn, personaNameInput, personaTextareaWrap,
    personaInstructionsInput, clearPersonaBtn,
    orKeyInput, customUrlInput, elevenKeyInput,
    popoverBackdrop, popoverMenu, ctxBackdrop, ctxMenu,
    drawer, drawerBackdrop, chatListEl, selCountBadge, bulkDeleteBtn,
    toastEl, measureCtx
  };

  const cfg = {
    DB_NAME, DB_VERSION, CHAT_TAIL_LIMIT, CHAT_ARCHIVE_CHUNK_SIZE, OPENROUTER_API_BASE,
    BACKUP_MIN_INTERVAL_MIN, BACKUP_MAX_INTERVAL_MIN, BACKUP_DEFAULT_INTERVAL_MIN,
    BACKUP_MIN_MAX_FILES, BACKUP_MAX_MAX_FILES, BACKUP_DEFAULT_MAX_FILES,
    PIN_LOCK_STORAGE_KEY, PIN_LOCK_MODES, COLOR_SCHEME_STORAGE_KEY, COLOR_SCHEME_PRESET_TYPE, COLOR_SCHEME_DEFAULTS, WEB_SEARCH_DEFAULTS,
    HANDS_FREE_PAUSE_MIN_SEC, HANDS_FREE_PAUSE_MAX_SEC, HANDS_FREE_PAUSE_DEFAULT_SEC, HANDS_FREE_DEFAULT_RING_COLOR, HANDS_FREE_BUTTON_OPTIONS,
    MIC_SENSITIVITY_MIN, MIC_SENSITIVITY_MAX, MIC_SENSITIVITY_DEFAULT,
    PERSONA_MODES, TTS_SPEECH_MODES, LORE_DEFAULTS, LORE_KV_PREFIX, CHAT_MEMORY_LIMITS, HISTORY_COLOR_PRESETS,
    ALL_THINKING_LEVELS, CUSTOM_API_PROVIDERS, CUSTOM_API_PROVIDER_META, PROVIDER_URL_PRESETS, FALLBACK_GEMINI_MODELS, AI_HISTORY_ACCESS_OPTIONS, AI_PERSONA_ACCESS_OPTIONS,
    TTS_MODELS, TTS_PROFILES, ELEVEN_BYOK_MODEL_ID, TTS_SAMPLING_DEFAULTS, DSP_PRESETS, DSP_EQ_BANDS,
    STT_MODELS, MORPH_MODES,
    GEMINI_VOICES, GROK_FALLBACK_VOICES, MISTRAL_VOXTRAL3_FALLBACK_VOICES, MISTRAL_MINI_FALLBACK_VOICES, HEYGEN_FALLBACK_VOICES,
    ELEVENLABS_OPENROUTER_FALLBACK_VOICES, ELEVENLABS_BYOK_FALLBACK_VOICES,
    ICONS, VENDOR_ICONS,
    FISH_S2_TAG_POOL, TAG_PACK_REACTIVITY_OPTIONS, TAG_PACK_TRANSITION_OPTIONS,
    TAG_PACK_FX_RATE_OPTIONS, TAG_PACK_STAGES, DEFAULT_TAG_PACK_GEMINI, DEFAULT_TAG_PACK_FISH, DEFAULT_GEMINI_TTS_SYSTEM_PROMPT, DEFAULT_GEMINI_VOICE_DIRECTION, DEFAULT_FISH_PROMPTED_TAGGING,
    TTS_IR_EVENTS, TTS_IR_PAIRED, TTS_IR_ALL, TTS_LEGACY_TAGS,
    TTS_IR_RE, TTS_STRIP_RE, TTS_CONTAINER_RE, TTS_ANY_TOKEN_RE, TTS_TAGS_SYSTEM_PROMPT, CONTROL_DIRECTIVE_RE, TTS_SAY_WRAPPER_RE,
    SPEAKABLE_CHAR_RE, SAY_OPEN_TAG_RE, SAY_CLOSE_TAG_RE
  };

  APP.bus = bus;
  APP.state = state;
  APP.dom = dom;
  APP.cfg = cfg;
  APP.media = media;
  APP.core = {
    openDB, idbGet, idbGetStrict, idbGetAll, idbGetAllStrict, idbGetAllKeys, idbPut, idbDeleteMany, idbClear,
    buildSettingsSnapshot, persistSettings, normalizeChatScrollRecord, getChatScrollRecord, readNavState, saveNavState, recordChatScrollPosition, flushPendingPersistence, normalizeChatReference, normalizeChatAnchor, normalizeChatWorkingDoc, normalizeChatDirectives, getChatDirectivesCharCount, normalizeChatSummary, getChatSummaryPlainText, normalizeChatMemoryFields, formatChatAnchorForRead, sanitizeMessageForDB, sanitizeChatForDB, persistChat, sanitizeFolderForDB, persistFolders, waitForChatPersistence, syncChatArchiveFields, getChatArchiveMeta, getChatLoadedStartChunk, hasLoadedArchiveInRam, getChatUnloadedArchiveMeta, getChatUnloadedCount, getChatTotalMessageCount, getChatArchivedTextBytes, buildChatArchiveRecordsFromMessages, loadChatArchiveChunk, loadPreviousArchiveChunk, loadArchiveDownToChunk, loadFullChatMessages, loadChatMessagesSlice, trimChatToTail, trimAllChatsToTail, deleteChatArchive, migrateLongChatsToArchive, findChatIdsMatchingArchiveQuery, findMatchingArchiveChunkIndices, findArchiveChunkIndexForMessageId,
    pruneUsageLog24h, recordUsageEntry, normalizeResetTimestampMs, captureRateLimitHeaders,
    hasGeminiAiStudioKey, getPacificMidnightResetInfo, recordGeminiQuotaLimit, parseGeminiQuotaError,
    getTtsProfile, inferBasePresetTtsId, inferPresetTtsId, isElevenTtsTagsSupported, getTtsTagMode, ttsModelSupportsTagPack, ttsModelSupportsPrompt,
    createDefaultTagPack, normalizeTagPack, parseStageTagsInput, getTagPackSignature,
    getDefaultTagPackForTts, isBuiltinDefaultTagPack, parseTagPack, formatTagPackForLlm,
    clampTtsServerSpeed, clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, normalizeAiHistoryAccess, normalizeAiPersonaAccess, clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    normalizePinMode, getPinDigitLength, normalizePinHash, hashPinCode, sha256BytesHex, isPinLockActive, syncPinLockCacheFlag,
    clampColorSchemeAxis, clampColorSchemeRimWidth, clampColorSchemeBevelWidth, clampColorSchemePercent, normalizeColorSchemeRimStyle, normalizeColorScheme, buildColorSchemeCssVars, applyColorScheme,
    normalizeColorSchemePreset, normalizeColorSchemePresets, buildColorSchemePresetExportPayload, parseColorSchemePresetFile,
    clampHandsFreePauseSec, clampMicSensitivity, getMicSensitivityLabel, normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton, getHandsFreeButtonLabel,
    generatePersonaId, normalizePersonaMode, normalizeTtsSpeechMode, getActiveSpeechMode, clampLoreTokenBudget, clampLoreStickyTurns,
    normalizeUserProfile, getEffectiveUserProfile, normalizeAlternateGreetings, normalizeCardMeta, getPersonaLoreKey,
    sanitizeApiKey, hashKeyShort, normalizeEndpointUrl, detectProviderFromUrl, normalizeCustomApiProvider, detectCustomApiProvider, getProviderDisplayLabel, normalizeLockReasoning, normalizeSelfHostUrl, normalizePortableModelSlug, extractPortableModelFamily, resolvePortableModelId, normalizeCustomProviderEntry, normalizeCustomProviderEntries, normalizeGlobalSelfHost, normalizeCustomStt, normalizeWebSearchUrl, normalizeWebSearch, resolveWebSearchBackend, getGlobalLlmEndpoints, getAvailableLlmEndpoints, resolveLlmEndpointByKey, getActiveSessionLlmEndpoint, findGlobalKeyForProvider, getVoiceEndpointConfig, getSttEndpointConfig, getPersonaLockedModelId, getPersonaEndpointConfig, normalizeHexColor, normalizePersonaVisual, normalizePersona, isPersonaDraftDirty,
    getLlmVendorKey, getTtsVendorKey, getLlmVendorIcon, getTtsVendorIcon, getActivePersona, getPersonaAiHistoryAccess, getEffectiveAiHistoryAccess, getPersonaAiPersonaAccess, getPersonaResolvedDisplayName, isPersonaNameTaken, makeUniquePersonaName, ensureUniquePersonaNames, clampDspMacroPercent, clampDspEqDb, normalizeDspPreset, matchDspPresetId, clampDspBipolar20, clampDspCompressorPercent, normalizeVoiceSamples, generateVoiceId, normalizeVoicePreset, findVoicePresetEntry, resolveVoicePresetKey, getVoicePresetDisplayName, getPersonasLinkedToVoice, ensureVoicePresetsNormalized, computeVoiceSampleRefs, findExistingVoiceSampleBySha256, getVoicePresetFingerprint, resolveImportedVoicePreset, isVoiceDraftDirty,
    ttsModelSupportsSamplingParams, getActiveTtsSamplingParams, formatTtsSamplingKey, buildVoiceSnapshot,
    formatUsd3, formatCompactInt,
    clearWindowSelection, isEditableTarget,
    showToast, formatCompactTimestamp, formatAbsoluteChatDate, parseCompactTimestampMs, parseEntityIdTimestampMs, getMessageTimestampMs, getChatLastPostMs, formatTimestampLabel, formatChatDateLabel, formatMMSS, getActiveChat, createNewChatObject, createNewFolderObject,
    isDescendantFolder, getFolderDescendantIds, getFolderSubtreeStats, normalizeFoldersTree,
    resolveHistoryColor, formatHistoryColorForCatalog, ensureHistoryFolderPath, invalidateHistoryCatalog, rebuildHistoryCatalog, getHistoryCatalog, resolveHistoryHandle, getHistoryHandleById, getFolderPathLabels, formatChatForLlmRead, searchHistoryCatalog, searchHistoryMessagesFull,
    copyToClipboard, escapeHtml, pluralChats, pluralFolders, sortChatsPinnedFirst, sortFoldersPinnedFirst,
    AUDIO_CONTROL_GUARD_MS, lockAudioControls, isAudioControlLocked,
    setAudioSessionType, setPreservesPitch, getDecodeAudioContext, closeDecodeAudioContext,
    getSharedDecodeAudioCtx: () => sharedDecodeAudioCtx,
    isVoiceTagPackActive, isPersonaTtsTagsActive, stripControlDirectives, hasSayOpenTag, stripSayWrappers, unwrapOuterSpeechQuotes, stripInlineDashAttribution, extractSayBlocks, extractQuotedOrDashDialogue, extractDialogueOnlySpeech, stripWhitelistedTtsTags, stripTtsTagsOutsideCode,
    ERROR_LOG_MAX_ENTRIES, logError, loadErrorLog, clearErrorLog, formatErrorLogText,
    sanitizeTextForLlmHistory, parseResponseErrorText
  };
})(window.APP = window.APP || {});
