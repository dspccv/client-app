(function (APP) {
  'use strict';

  const { state, cfg, core, bus } = APP;
  const _chat = APP._chat || {};
  const {
    OPENROUTER_API_BASE, TTS_MODELS, DSP_PRESETS, CHAT_MEMORY_LIMITS, HISTORY_COLOR_PRESETS
  } = cfg;
  const {
    idbDeleteMany, persistSettings, saveNavState, persistChat, persistFolders, normalizeAiHistoryAccess, normalizeAiPersonaAccess,
    normalizeChatReference, normalizeChatAnchor, normalizeChatWorkingDoc, normalizeChatDirectives,
    getChatDirectivesCharCount, normalizeChatSummary, formatChatAnchorForRead,
    getChatTotalMessageCount, getChatUnloadedCount, loadFullChatMessages, loadChatMessagesSlice,
    sanitizeApiKey, getAvailableLlmEndpoints, resolveWebSearchBackend, resolvePortableModelId, normalizeLockReasoning,
    normalizeTtsSpeechMode, recordUsageEntry, captureRateLimitHeaders, parseGeminiQuotaError,
    getTtsProfile, inferPresetTtsId, normalizeTagPack,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK, normalizeTtsSeed,
    generatePersonaId, normalizePersona, makeUniquePersonaName, ensureUniquePersonaNames,
    clampDspMacroPercent, clampDspEqDb, normalizeDspPreset, generateVoiceId, normalizeVoicePreset, findVoicePresetEntry, resolveVoicePresetKey, ensureVoicePresetsNormalized,
    showToast, formatCompactTimestamp, formatAbsoluteChatDate, getActiveChat,
    createNewChatObject, sortChatsPinnedFirst, sortFoldersPinnedFirst,
    isDescendantFolder, getFolderDescendantIds,
    resolveHistoryColor, formatHistoryColorForCatalog, ensureHistoryFolderPath,
    rebuildHistoryCatalog, getHistoryCatalog, resolveHistoryHandle, getHistoryHandleById, getFolderPathLabels, formatChatForLlmRead, searchHistoryCatalog, searchHistoryMessagesFull,
    stripControlDirectives, stripTtsTagsOutsideCode, sanitizeTextForLlmHistory, parseResponseErrorText
  } = core;
  const {
    applySelectedModel,
    estimateApproxTokens,
    extractCachedTokensFromUsage,
    extractStrictPlainText,
    formatShortModelLabel,
    getActiveEndpointConfig,
    getAiHistoryAccessLevel,
    getAvailableThinkingLevels,
    getModelsForEndpoint,
    getPersonaDisplayNameByIndex,
    getVoicePresetDisplayName,
    normalizeDirectiveTarget,
    pickFirstMatchingModel,
    resolveVoicePresetKeyByDirective,
    scheduleBalanceRefreshAfterRequest,
    stripAttControlTags
  } = _chat;

  const HISTORY_COLOR_PARAM_DESC = 'Preset name, #RRGGBB, or "default".';

  const AI_HISTORY_READ_TOOLS = [
    {
      type: 'function',
      function: {
        name: 'get_history_catalog',
        description: 'List chat & folder tree with F#/C# handles, flags (ACTIVE/pin/color/anchor/ref/doc), and msg counts. Call before writes to reuse folders/pins/colors.',
        parameters: {
          type: 'object',
          properties: {
            folder: { type: 'string', description: 'Folder handle (e.g. "F2" or "root").' },
            full: { type: 'boolean', description: 'Full list if compacted (>140 items).' }
          }
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'read_chat',
        description: 'Read a chat by handle (e.g. "C3"). Pass around_msg=N to jump directly to a matched #N post from search_history and read it in full.',
        parameters: {
          type: 'object',
          properties: {
            chat: { type: 'string', description: 'Chat handle (e.g. "C3").' },
            anchor_only: { type: 'boolean', description: 'Return only Anchor & slot sizes.' },
            around_msg: { type: 'integer', description: '1-based message #N to jump to (e.g. from search_history); reads surrounding posts with full text.' },
            limit: { type: 'integer', description: 'Max msgs (default 24, or 7 with around_msg; max 80).' },
            offset: { type: 'integer', description: 'Skip count (default 0).' },
            from_end: { type: 'boolean', description: 'True=recent (default), false=from start.' }
          },
          required: ['chat']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'search_history',
        description: 'Client-side full-text search across folders, chat titles, and all messages (including archived history). Returns chat handles, exact #N message indices, and snippets.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query (keyword or phrase).' },
            include_messages: { type: 'boolean', description: 'Search all message text + archive (default true).' },
            max_results: { type: 'integer', description: 'Max matched chats/folders (default 20, max 50).' }
          },
          required: ['query']
        }
      }
    }
  ];

  const AI_HISTORY_WRITE_TOOLS = [
    {
      type: 'function',
      function: {
        name: 'append_chat_note',
        description: 'Append a Note Mode card to a chat (C#).',
        parameters: {
          type: 'object',
          properties: {
            chat: { type: 'string', description: 'Target handle (e.g. "C4").' },
            content: { type: 'string', description: 'Markdown note text.' }
          },
          required: ['chat', 'content']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_chat',
        description: 'Create a chat (empty, content, messages, copy_current_chat, or fork_from). Reuse existing folder handle or pass folder_path to auto-create.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Chat title.' },
            folder: { type: 'string', description: 'Existing folder handle ("F2" or "root").' },
            folder_path: { type: 'string', description: 'Path to auto-create/reuse (e.g. "Work/Trading").' },
            folder_color: { type: 'string', description: 'Folder color: ' + HISTORY_COLOR_PARAM_DESC },
            folder_pinned: { type: 'boolean', description: 'Pin/unpin target folder.' },
            color: { type: 'string', description: 'Chat color: ' + HISTORY_COLOR_PARAM_DESC },
            pinned: { type: 'boolean', description: 'Pin chat.' },
            content: { type: 'string', description: 'Initial body text.' },
            as_note: { type: 'boolean', description: 'True=Note card, false=assistant post (default).' },
            messages: {
              type: 'array',
              description: 'Optional [{role, content}] messages.',
              items: {
                type: 'object',
                properties: {
                  role: { type: 'string', enum: ['user', 'assistant'] },
                  content: { type: 'string' }
                },
                required: ['role', 'content']
              }
            },
            copy_current_chat: { type: 'boolean', description: 'Copy current chat verbatim.' },
            anchor: { type: 'string', description: 'Initial Anchor text.' },
            fork_from: { type: 'string', description: 'Chat handle to fork Anchor (0 msgs).' },
            reply: { type: 'string', description: 'Fallback confirmation text.' }
          },
          required: ['title']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'create_folder',
        description: 'Create standalone folder or nested path.',
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Name or path (e.g. "Work/Trading").' },
            parent_folder: { type: 'string', description: 'Parent handle ("F2" or "root").' },
            color: { type: 'string', description: HISTORY_COLOR_PARAM_DESC },
            pinned: { type: 'boolean', description: 'Pin folder.' }
          },
          required: ['name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'update_history_item',
        description: 'Rename, recolor, pin/unpin, or move a chat (C#) or folder (F#).',
        parameters: {
          type: 'object',
          properties: {
            target: { type: 'string', description: 'Handle ("C5"/"F2") or "current".' },
            title: { type: 'string', description: 'New title/name.' },
            color: { type: 'string', description: HISTORY_COLOR_PARAM_DESC },
            pinned: { type: 'boolean', description: 'Pin/unpin.' },
            parent_folder: { type: 'string', description: 'Destination handle ("F2" or "root").' },
            parent_folder_path: { type: 'string', description: 'Destination path (auto-created if missing).' }
          },
          required: ['target']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'delete_history_item',
        description: 'Delete chat (C#) or folder subtree (F#). Pass user_requested_name verbatim; non-100% match blocks deletion until user confirms exact name (confirmed=true).',
        parameters: {
          type: 'object',
          properties: {
            target: { type: 'string', description: 'Handle ("C5"/"F2") or "current".' },
            user_requested_name: { type: 'string', description: 'Exact name as spoken/typed by user (verbatim).' },
            confirmed: { type: 'boolean', description: 'True ONLY after user confirmed exact existing name.' }
          },
          required: ['target', 'user_requested_name']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'update_chat_anchor',
        description: 'Replace or append Anchor of a chat (C# or "current").',
        parameters: {
          type: 'object',
          properties: {
            chat: { type: 'string', description: 'Handle ("C3") or "current".' },
            content: { type: 'string', description: 'Anchor text.' },
            mode: { type: 'string', enum: ['replace', 'append'], description: 'Default "replace".' }
          },
          required: ['chat', 'content']
        }
      }
    }
  ];

  function getHistoryToolsForAccess(accessLevel) {
    if (state.globalHistoryAccess === false) return [];
    if (accessLevel === 'read_write') return AI_HISTORY_READ_TOOLS.concat(AI_HISTORY_WRITE_TOOLS);
    if (accessLevel === 'read') return AI_HISTORY_READ_TOOLS.slice();
    return [];
  }

  const AI_SWITCH_LLM_TOOL = {
    type: 'function',
    function: {
      name: 'switch_llm_model',
      description: 'Switch active header LLM model (& optional thinking) by fuzzy query.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Model name/ID.' },
          endpoint: { type: 'string', description: 'Provider hint (openrouter/gemini/openai/anthropic/self-host).' },
          reasoning: { type: 'string', enum: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'], description: 'Thinking level.' }
        },
        required: ['query']
      }
    }
  };

  const AI_CHAT_MEMORY_TOOL_STANDARD = {
    type: 'function',
    function: {
      name: 'chat_memory_tool',
      description: 'Read/edit current chat slots: overview, anchor, working_doc (w/ undo), directives (max 3000ch; pin_exchange saves last pair). Paginate reads via offset/limit (default 6000ch). Writes directive-only.',
      parameters: {
        type: 'object',
        properties: {
          slot: { type: 'string', enum: ['overview', 'anchor', 'working_doc', 'directives'] },
          action: { type: 'string', enum: ['read', 'overwrite', 'append', 'replace_block', 'undo', 'add', 'replace', 'remove', 'pin_exchange', 'clear'] },
          content: { type: 'string' },
          old_text: { type: 'string', description: 'Exact substring (replace_block).' },
          new_text: { type: 'string' },
          id: { type: 'string', description: 'Directive ID.' },
          kind: { type: 'string', enum: ['rule', 'example'] },
          turns_ago: { type: 'integer', description: 'pin_exchange: 1=last pair.' },
          offset: { type: 'integer', description: 'Read char offset (0).' },
          limit: { type: 'integer', description: 'Max read chars (6000, max 16000).' }
        },
        required: ['slot', 'action']
      }
    }
  };

  const AI_CHAT_MEMORY_TOOL_MASTER = {
    type: 'function',
    function: {
      name: 'chat_memory_tool',
      description: 'Master: read/edit all memory slots by section (overview, persona_instructions, reference, anchor, working_doc, directives, summary). Paginate reads via offset/limit (6000ch); summary read w/o id lists episodes. Optional chat handle. Writes directive-only.',
      parameters: {
        type: 'object',
        properties: {
          slot: { type: 'string', enum: ['overview', 'persona_instructions', 'reference', 'anchor', 'working_doc', 'directives', 'summary'] },
          action: { type: 'string', enum: ['read', 'overwrite', 'append', 'replace_block', 'undo', 'freeze_to_ref', 'route_blocks', 'add', 'replace', 'remove', 'pin_exchange', 'clear'] },
          chat: { type: 'string', description: 'Handle ("C3") or "current".' },
          content: { type: 'string' },
          old_text: { type: 'string' },
          new_text: { type: 'string' },
          id: { type: 'string', description: 'Directive or episode ID/1-based index.' },
          kind: { type: 'string', enum: ['rule', 'example'] },
          turns_ago: { type: 'integer' },
          offset: { type: 'integer' },
          limit: { type: 'integer' },
          routes_json: { type: 'string', description: 'JSON map of slot->[B###] IDs (route_blocks).' }
        },
        required: ['slot', 'action']
      }
    }
  };

  const AI_PERSONA_TOOL_READ = {
    type: 'function',
    function: {
      name: 'persona_tool',
      description: 'List personas or read instructions by name/"self".',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'read'] },
          persona: { type: 'string', description: 'Persona name or "self".' }
        },
        required: ['action']
      }
    }
  };

  const AI_PERSONA_TOOL_MASTER = {
    type: 'function',
    function: {
      name: 'persona_tool',
      description: 'Master: list, read by section (base/instructions/card/access), or create/update/delete personas via patch_json. Writes directive-only.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'read', 'create', 'update', 'delete'] },
          persona: { type: 'string', description: 'Persona name or "self".' },
          section: { type: 'string', enum: ['base', 'instructions', 'card', 'access'] },
          field: { type: 'string', enum: ['lore', 'scenario', 'first_mes', 'mes_example', 'post_history', 'user_profile'] },
          offset: { type: 'integer' },
          limit: { type: 'integer' },
          patch_json: { type: 'string', description: 'JSON fields: name/new_name, instructions, append_instructions, hard_rules, linked_voice, tts_speech_mode, char_card_enabled, master_mode, ai_history_access, ai_persona_access, char_name, lore_enabled, lore, scenario, first_mes, mes_example, post_history_instructions, user_name, user_bio, activate.' }
        },
        required: ['action']
      }
    }
  };

  const AI_VOICE_TOOL_MASTER = {
    type: 'function',
    function: {
      name: 'voice_tool',
      description: 'Master: list, read by section (base/sampling/tagging/preamp), or create/update/delete voice presets via patch_json. Writes directive-only.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'read', 'create', 'update', 'delete'] },
          voice_preset: { type: 'string', description: 'Preset name or "current".' },
          persona: { type: 'string', description: 'Target persona\'s linked voice.' },
          section: { type: 'string', enum: ['base', 'sampling', 'tagging', 'preamp'] },
          patch_json: { type: 'string', description: 'JSON keys — base: new_name, tts_id, voice, voice_id, speed (0.70-1.60), pitch (0.75-1.25); sampling: temperature, top_p, top_k, seed (int|null); tagging: dynamic_tts_enabled, auto_tagging, tagging_instructions, voice_direction, tts_system_prompt; preamp: studio_preamp_enabled, studio_preamp_preset (studio|asmr|room|lofi), dsp_weight/dsp_presence/dsp_space/dsp_deess/dsp_breath (0-100), dsp_eq_body/dsp_eq_mud/dsp_eq_focus/dsp_eq_air (-6..6 dB); create: name, copy_from, activate.' }
        },
        required: ['action']
      }
    }
  };

  function getPersonaToolsForAccess(accessLevel, isMaster = false) {
    if (isMaster && accessLevel === 'read_write') {
      return [AI_PERSONA_TOOL_MASTER, AI_VOICE_TOOL_MASTER];
    }
    if (accessLevel === 'read' || accessLevel === 'read_write') {
      return [AI_PERSONA_TOOL_READ];
    }
    return [];
  }

  function isHistoryReadToolName(name) {
    return name === 'get_history_catalog' || name === 'read_chat' || name === 'search_history';
  }

  function isHistoryWriteToolName(name) {
    return (
      name === 'create_chat' ||
      name === 'create_folder' ||
      name === 'update_history_item' ||
      name === 'delete_history_item' ||
      name === 'append_chat_note' ||
      name === 'update_chat_anchor'
    );
  }

  function isSwitchLlmToolName(name) {
    return name === 'switch_llm_model';
  }

  function isChatMemoryToolName(name) {
    return name === 'chat_memory_tool';
  }

  function isUnifiedPersonaToolName(name) {
    return name === 'persona_tool';
  }

  function isUnifiedVoiceToolName(name) {
    return name === 'voice_tool';
  }

  function isPersonaReadToolName(name) {
    return name === 'list_personas' || name === 'read_persona' || name === 'read_voice_preset';
  }

  const AI_WEB_SEARCH_TOOL = {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the live web for recent facts, news, prices, releases, or docs. Returns concise findings and URLs.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Focused search query.' },
          max_results: { type: 'integer', description: 'Default 5, max 8.' },
          topic: { type: 'string', enum: ['general', 'news'] }
        },
        required: ['query']
      }
    }
  };

  function isWebSearchToolName(name) {
    return name === 'web_search';
  }

  function isPersonaWriteToolName(name) {
    return (
      name === 'update_persona' ||
      name === 'update_voice_preset' ||
      name === 'create_persona' ||
      name === 'delete_persona' ||
      name === 'create_voice_preset' ||
      name === 'delete_voice_preset'
    );
  }

  function getToolLiveStatusLabel(callsList) {
    if (!Array.isArray(callsList) || callsList.length === 0) return 'Working…';
    const names = callsList.map((tc) => tc && tc.name).filter(Boolean);
    if (names.includes('web_search')) return 'Searching web…';
    if (names.includes('switch_llm_model')) return 'Switching model…';
    if (names.includes('chat_memory_tool')) return 'Updating chat memory…';
    if (names.includes('persona_tool')) return 'Checking personas…';
    if (names.includes('voice_tool')) return 'Adjusting voice…';
    if (names.includes('read_lore_nodes')) return 'Reading knowledge…';
    if (names.includes('create_persona')) return 'Creating persona…';
    if (names.includes('delete_persona')) return 'Deleting persona…';
    if (names.includes('create_voice_preset')) return 'Creating voice…';
    if (names.includes('delete_voice_preset')) return 'Deleting voice…';
    if (names.includes('update_voice_preset')) return 'Adjusting voice…';
    if (names.includes('update_persona')) return 'Updating persona…';
    if (names.includes('read_voice_preset')) return 'Checking voice settings…';
    if (names.includes('read_persona')) return 'Reading persona…';
    if (names.includes('list_personas')) return 'Checking personas…';
    if (names.includes('get_history_catalog')) return 'Checking chat history…';
    if (names.includes('search_history')) return 'Searching history…';
    if (names.includes('read_chat')) return 'Reading chat…';
    if (names.includes('update_chat_anchor')) return 'Updating anchor…';
    if (names.includes('append_chat_note')) return 'Saving note…';
    if (names.includes('delete_history_item')) return 'Deleting item…';
    if (names.includes('update_history_item')) return 'Updating history…';
    if (names.includes('create_folder')) return 'Creating folder…';
    if (names.includes('create_chat')) return 'Creating chat…';
    return 'Working…';
  }


  function parseToolArgumentsSafe(rawArgs) {
    if (rawArgs && typeof rawArgs === 'object') return rawArgs;
    const s = String(rawArgs || '').trim();
    if (!s) return null;
    try {
      return JSON.parse(s);
    } catch (_) {}

    // Tolerant fallback for slightly truncated JSON strings (e.g. long OCR hit token limit)
    const decodeJsonEscaped = (raw) => {
      try {
        return JSON.parse(`"${raw}"`);
      } catch (_) {
        return raw.replace(/\\n/g, '\n').replace(/\\"/g, '"');
      }
    };
    const extractJsonStrField = (key) => {
      const m = s.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)(?:"|$)`));
      return m ? decodeJsonEscaped(m[1]) : '';
    };
    const title = extractJsonStrField('title');
    const content = extractJsonStrField('content');
    const reply = extractJsonStrField('reply');
    const copyCurrentChat = /"copy_current_chat"\s*:\s*true\b/i.test(s);
    const messages = [];
    const msgPairRe = /\{\s*"role"\s*:\s*"(user|assistant)"\s*,\s*"content"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
    let mm;
    while ((mm = msgPairRe.exec(s)) !== null) {
      messages.push({ role: mm[1], content: decodeJsonEscaped(mm[2]) });
    }
    const chatRef = extractJsonStrField('chat');
    const folderRef = extractJsonStrField('folder');
    const folderPathStr = extractJsonStrField('folder_path');
    const targetRef = extractJsonStrField('target');
    const parentFolderRef = extractJsonStrField('parent_folder');
    const nameStr = extractJsonStrField('name');
    const colorStr = extractJsonStrField('color');
    const folderColorStr = extractJsonStrField('folder_color');
    const userReqNameStr = extractJsonStrField('user_requested_name');
    const queryStr = extractJsonStrField('query');
    const actionStr = extractJsonStrField('action');
    const slotStr = extractJsonStrField('slot');
    const sectionStr = extractJsonStrField('section');
    const fieldStr = extractJsonStrField('field');
    const personaStr = extractJsonStrField('persona');
    const voicePresetStr = extractJsonStrField('voice_preset');
    const newNameStr = extractJsonStrField('new_name');
    const linkedVoiceStr = extractJsonStrField('linked_voice');
    const oldTextStr = extractJsonStrField('old_text');
    const newTextStr = extractJsonStrField('new_text');
    const idStr = extractJsonStrField('id');
    const kindStr = extractJsonStrField('kind');
    const modeStr = extractJsonStrField('mode');
    const endpointStr = extractJsonStrField('endpoint');
    const reasoningStr = extractJsonStrField('reasoning');
    const patchJsonStr = extractJsonStrField('patch_json');
    if (
      title || content || copyCurrentChat || messages.length > 0 ||
      chatRef || folderRef || folderPathStr || targetRef || nameStr || queryStr ||
      actionStr || slotStr || personaStr || voicePresetStr || patchJsonStr
    ) {
      const out = {};
      if (title) out.title = title;
      if (content) out.content = content;
      if (reply) out.reply = reply;
      if (chatRef) out.chat = chatRef;
      if (folderRef) out.folder = folderRef;
      if (folderPathStr) out.folder_path = folderPathStr;
      if (targetRef) out.target = targetRef;
      if (parentFolderRef) out.parent_folder = parentFolderRef;
      if (nameStr) out.name = nameStr;
      if (colorStr) out.color = colorStr;
      if (folderColorStr) out.folder_color = folderColorStr;
      if (userReqNameStr) out.user_requested_name = userReqNameStr;
      if (queryStr) out.query = queryStr;
      if (actionStr) out.action = actionStr;
      if (slotStr) out.slot = slotStr;
      if (sectionStr) out.section = sectionStr;
      if (fieldStr) out.field = fieldStr;
      if (personaStr) out.persona = personaStr;
      if (voicePresetStr) out.voice_preset = voicePresetStr;
      if (newNameStr) out.new_name = newNameStr;
      if (linkedVoiceStr) out.linked_voice = linkedVoiceStr;
      if (oldTextStr) out.old_text = oldTextStr;
      if (newTextStr) out.new_text = newTextStr;
      if (idStr) out.id = idStr;
      if (kindStr) out.kind = kindStr;
      if (modeStr) out.mode = modeStr;
      if (endpointStr) out.endpoint = endpointStr;
      if (reasoningStr) out.reasoning = reasoningStr;
      if (patchJsonStr) out.patch_json = patchJsonStr;
      if (copyCurrentChat) out.copy_current_chat = true;
      if (messages.length > 0) out.messages = messages;
      return out;
    }
    return null;
  }

  function extractUnifiedPatch(args, reservedKeys) {
    const out = {};
    if (!args || typeof args !== 'object') return out;
    const skip = new Set(reservedKeys || []);
    Object.keys(args).forEach((k) => {
      if (!skip.has(k) && args[k] !== undefined) {
        out[k] = args[k];
      }
    });
    if (args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch)) {
      Object.assign(out, args.patch);
    }
    if (typeof args.patch_json === 'string' && args.patch_json.trim()) {
      const parsed = parseToolArgumentsSafe(args.patch_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        Object.assign(out, parsed);
      }
    } else if (args.patch_json && typeof args.patch_json === 'object' && !Array.isArray(args.patch_json)) {
      Object.assign(out, args.patch_json);
    }
    return out;
  }

  function buildSavedChatMessage(role, rawText, modelLabel, now, idx, baseTs) {
    const cleanText = stripAttControlTags(sanitizeTextForLlmHistory(String(rawText || '')), false);
    if (!cleanText) return null;
    const ts = formatCompactTimestamp(now);
    const rand = Math.floor(Math.random() * 1000);
    if (role === 'user') {
      return {
        id: `u-${baseTs + idx}-${rand}`,
        role: 'user',
        timestamp: ts,
        collapsed: false,
        text: cleanText
      };
    }
    const html = APP.feed && typeof APP.feed.renderMarkdown === 'function'
      ? APP.feed.renderMarkdown(cleanText, false)
      : '';
    return {
      id: `a-${baseTs + idx}-${rand}`,
      role: 'assistant',
      model: modelLabel || state.modelLabel || undefined,
      timestamp: ts,
      collapsed: false,
      isError: false,
      plainText: cleanText,
      html,
      images: [],
      citations: []
    };
  }

  async function cloneMessagesFromSourceChat(sourceChat, sourceExcludeMsgId, baseTs) {
    if (!sourceChat) return [];
    const allSourceMsgs = (typeof loadFullChatMessages === 'function' && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(sourceChat) > 0)
      ? await loadFullChatMessages(sourceChat)
      : (Array.isArray(sourceChat.messages) ? sourceChat.messages : []);
    if (allSourceMsgs.length === 0) return [];
    const eligible = allSourceMsgs.filter((m) => m && m.id !== sourceExcludeMsgId && !m.isError);
    if (eligible.length === 0) return [];

    // Exclude the trailing user message that just asked to save the chat when prior history exists
    const sliced = eligible.length > 1 && eligible[eligible.length - 1].role === 'user'
      ? eligible.slice(0, -1)
      : eligible.slice();

    const cloned = [];
    for (let i = 0; i < sliced.length; i++) {
      const m = sliced[i];
      const rand = Math.floor(Math.random() * 1000);
      if (m.role === 'user') {
        const atts = Array.isArray(m.attachments) && m.attachments.length > 0
          ? JSON.parse(JSON.stringify(m.attachments))
          : undefined;
        const txt = typeof m.text === 'string' ? m.text : '';
        if (!txt.trim() && !atts) continue;
        cloned.push({
          id: `u-${baseTs + i}-${rand}`,
          role: 'user',
          timestamp: m.timestamp || formatCompactTimestamp(new Date()),
          collapsed: false,
          text: txt,
          attachments: atts
        });
      } else if (m.role === 'assistant') {
        const cleanPlain = stripAttControlTags(String(m.plainText || ''), false);
        const imgs = Array.isArray(m.images) && m.images.length > 0
          ? JSON.parse(JSON.stringify(m.images))
          : [];
        const cits = Array.isArray(m.citations) && m.citations.length > 0
          ? JSON.parse(JSON.stringify(m.citations))
          : [];
        if (!cleanPlain && imgs.length === 0) continue;
        const html = APP.feed && typeof APP.feed.renderMarkdown === 'function'
          ? APP.feed.renderMarkdown(cleanPlain, false)
          : (typeof m.html === 'string' ? m.html : '');
        cloned.push({
          id: `a-${baseTs + i}-${rand}`,
          role: 'assistant',
          model: m.model || state.modelLabel || undefined,
          personaName: typeof m.personaName === 'string' && m.personaName.trim() ? m.personaName.trim() : undefined,
          timestamp: m.timestamp || formatCompactTimestamp(new Date()),
          collapsed: false,
          isError: false,
          plainText: cleanPlain,
          html,
          images: imgs,
          citations: cits
        });
      }
    }
    return cloned;
  }

  function preResolveBatchHandles(callsList) {
    const resolvedByIdx = new Map();
    if (!Array.isArray(callsList) || callsList.length === 0) return resolvedByIdx;

    for (let i = 0; i < callsList.length; i++) {
      const tc = callsList[i];
      if (!tc || !tc.name) continue;
      const args = parseToolArgumentsSafe(tc.arguments) || {};
      const entry = {};

      if (typeof args.chat === 'string' && args.chat.trim()) {
        const resChat = resolveHistoryHandle(args.chat, 'chat');
        entry.chatResolved = resChat || null;
      }
      if (typeof args.folder === 'string' && args.folder.trim()) {
        const resFolder = resolveHistoryHandle(args.folder, 'folder');
        entry.folderResolved = resFolder || null;
      }
      if (typeof args.target === 'string' && args.target.trim()) {
        const tLow = args.target.trim().toLowerCase();
        if (tLow !== 'current' && tLow !== 'active' && tLow !== 'root') {
          const resTarget = resolveHistoryHandle(args.target);
          if (resTarget && (resTarget.kind === 'chat' || resTarget.kind === 'folder')) {
            entry.targetResolved = resTarget;
          }
        }
      }
      if (typeof args.parent_folder === 'string' && args.parent_folder.trim()) {
        const resParent = resolveHistoryHandle(args.parent_folder, 'folder');
        entry.parentFolderResolved = resParent || null;
      }
      if (typeof args.fork_from === 'string' && args.fork_from.trim()) {
        const fLow = args.fork_from.trim().toLowerCase();
        if (fLow !== 'current' && fLow !== 'active') {
          const resFork = resolveHistoryHandle(args.fork_from, 'chat');
          entry.forkFromResolved = resFork || null;
        }
      }
      resolvedByIdx.set(i, entry);
    }
    return resolvedByIdx;
  }

  async function executeHistoryReadToolCall(tc, preResolved = null, effHistoryAccess = null, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const fnName = tc && tc.name ? String(tc.name).trim() : '';
    const access = effHistoryAccess || getAiHistoryAccessLevel();
    if (state.globalHistoryAccess === false || (access !== 'read' && access !== 'read_write')) {
      return {
        ok: false,
        denied: true,
        error: state.globalHistoryAccess === false
          ? 'LLM History Access is disabled globally in Settings -> Privacy.'
          : 'History access is disabled for this persona in Persona Settings.'
      };
    }

    const args = parseToolArgumentsSafe(tc.arguments) || {};

    if (fnName === 'get_history_catalog') {
      const folderArg = preResolved && preResolved.folderResolved
        ? (preResolved.folderResolved.kind === 'root' ? 'root' : preResolved.folderResolved.id)
        : (typeof args.folder === 'string' && args.folder.trim() ? args.folder.trim() : null);
      const res = getHistoryCatalog({
        folder: folderArg,
        full: Boolean(args.full)
      });
      if (!res || !res.ok) {
        return { ok: false, error: (res && res.error) || 'Failed to read history catalog.' };
      }
      return {
        ok: true,
        version: res.version,
        folderCount: res.folderCount,
        chatCount: res.chatCount,
        activeHandle: res.activeHandle,
        compacted: Boolean(res.compacted),
        catalog: res.text
      };
    }

    if (fnName === 'read_chat') {
      const rawChatRef = typeof args.chat === 'string' ? args.chat.trim() : '';
      const resolved = (preResolved && preResolved.chatResolved)
        ? preResolved.chatResolved
        : resolveHistoryHandle(rawChatRef, 'chat');
      if (!resolved || resolved.kind !== 'chat' || !resolved.item) {
        return { ok: false, error: `Chat not found: ${rawChatRef || '(empty)'}. Call get_history_catalog to refresh handles.` };
      }
      if (args.anchor_only === true) {
        return {
          ok: true,
          handle: resolved.handle,
          title: resolved.item.title || 'New Chat',
          anchor_only: true,
          content: formatChatAnchorForRead(resolved.item)
        };
      }
      let readOpts = {
        aroundMsg: args.around_msg !== undefined ? args.around_msg : args.msg_index,
        limit: args.limit,
        offset: args.offset,
        fromEnd: args.from_end !== false,
        excludeMaster: Boolean(o && o.excludeMaster),
        keepRawTags: Boolean(o && o.keepRawTags)
      };
      if (typeof loadChatMessagesSlice === 'function' && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(resolved.item) > 0) {
        const slice = await loadChatMessagesSlice(resolved.item, readOpts);
        readOpts = Object.assign({}, readOpts, {
          messagesSlice: slice.messages,
          totalMessages: slice.total,
          startIdx: slice.startIdx,
          endIdx: slice.endIdx
        });
      }
      const formatted = formatChatForLlmRead(resolved.item, readOpts);
      return {
        ok: true,
        handle: resolved.handle,
        title: resolved.item.title || 'New Chat',
        content: formatted
      };
    }

    if (fnName === 'search_history') {
      const q = typeof args.query === 'string' ? args.query.trim() : '';
      const includeMessages = args.include_messages !== false;
      const excludeMaster = Boolean(o && o.excludeMaster);
      const res = typeof searchHistoryMessagesFull === 'function'
        ? await searchHistoryMessagesFull(q, {
            includeMessages,
            excludeMaster,
            maxResults: args.max_results
          })
        : searchHistoryCatalog(q, {
            includeMessages,
            excludeMaster,
            maxResults: args.max_results
          });
      if (!res || !res.ok) {
        return { ok: false, error: (res && res.error) || 'Search failed.' };
      }
      return {
        ok: true,
        version: res.version,
        matchMode: res.matchMode || 'exact',
        chatHitsCount: res.chatHitsCount || 0,
        totalMessageHits: res.totalMessageHits || 0,
        results: res.text
      };
    }

    return { ok: false, error: `Unknown history read tool: ${fnName}` };
  }

  async function executeWorkspaceToolCall(tc, sourceChat = null, sourceExcludeMsgId = null, capturedModelLabel = '', opts = null) {
    const fnName = tc && tc.name ? String(tc.name).trim() : '';
    const o = opts && typeof opts === 'object' ? opts : {};
    const access = o.effHistoryAccess || getAiHistoryAccessLevel();
    const canWrite = state.globalHistoryAccess !== false && access === 'read_write';

    if (!canWrite) {
      return {
        ok: false,
        denied: true,
        message: state.globalHistoryAccess === false
          ? 'No permission to modify chat history — LLM History Access is disabled globally in Settings -> Privacy.'
          : 'No permission to modify chat history — enable Write and read chat history access in Persona Settings.'
      };
    }

    const args = parseToolArgumentsSafe(tc.arguments);
    if (!args) {
      return {
        ok: false,
        message: `Empty or invalid parameters for ${fnName || 'tool'}. Explain briefly what could not be completed or ask the user to clarify.`
      };
    }

    const preResolved = o.preResolved || null;

    if (fnName === 'append_chat_note') {
      const rawChatRef = typeof args.chat === 'string' ? args.chat.trim() : '';
      const resolved = (preResolved && preResolved.chatResolved)
        ? preResolved.chatResolved
        : resolveHistoryHandle(rawChatRef, 'chat');
      if (!resolved || resolved.kind !== 'chat' || !resolved.item) {
        return {
          ok: false,
          message: `Target chat not found: ${rawChatRef || '(empty)'}. Call get_history_catalog to get current handles.`
        };
      }

      const targetChat = state.chats.find((c) => c && c.id === resolved.id) || resolved.item;
      const cleanNote = stripAttControlTags(sanitizeTextForLlmHistory(String(args.content || '')), false).trim();
      if (!cleanNote) {
        return { ok: false, message: 'Empty note content — nothing was appended.' };
      }

      const now = new Date();
      const ts = now.getTime();
      const noteMsg = {
        id: `u-${ts}-${Math.floor(Math.random() * 1000)}`,
        role: 'user',
        kind: 'note',
        timestamp: formatCompactTimestamp(now),
        createdAt: ts,
        collapsed: false,
        text: cleanNote
      };

      if (!Array.isArray(targetChat.messages)) targetChat.messages = [];
      targetChat.messages.push(noteMsg);
      targetChat.date = formatAbsoluteChatDate(now);
      targetChat.updatedAt = ts;
      persistChat(targetChat);

      const catInfo = rebuildHistoryCatalog();
      const newHandle = getHistoryHandleById(targetChat.id, 'chat') || resolved.handle;
      const folderPathStr = getFolderPathLabels(targetChat.folderId);

      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      if (targetChat.id === state.activeChatId && APP.feed && typeof APP.feed.render === 'function') {
        APP.feed.render(false);
      }
      if (APP.feed && typeof APP.feed.isPreviewOpen === 'function' && APP.feed.isPreviewOpen() &&
          typeof APP.feed.getPreviewChatId === 'function' && APP.feed.getPreviewChatId() === targetChat.id &&
          typeof APP.feed.refreshPreview === 'function') {
        APP.feed.refreshPreview();
      }
      showToast(`Note added: ${targetChat.title || 'Chat'}`);

      return {
        ok: true,
        mutated: true,
        chatId: targetChat.id,
        handle: newHandle,
        title: targetChat.title || 'New Chat',
        folder: folderPathStr,
        messageCount: typeof getChatTotalMessageCount === 'function' ? getChatTotalMessageCount(targetChat) : targetChat.messages.length,
        catalogVersion: catInfo.version,
        reply: `Added note to "${targetChat.title || 'New Chat'}" (${folderPathStr}).`
      };
    }

    if (fnName === 'update_chat_anchor') {
      const rawChatRef = typeof args.chat === 'string' ? args.chat.trim() : '';
      let targetChat = null;
      let targetHandle = '';
      if (!rawChatRef || rawChatRef.toLowerCase() === 'current' || rawChatRef.toLowerCase() === 'active') {
        targetChat = sourceChat || getActiveChat();
        targetHandle = targetChat ? (getHistoryHandleById(targetChat.id, 'chat') || 'current') : '';
      } else {
        const resolved = (preResolved && preResolved.chatResolved)
          ? preResolved.chatResolved
          : resolveHistoryHandle(rawChatRef, 'chat');
        if (resolved && resolved.kind === 'chat' && resolved.item) {
          targetChat = state.chats.find((c) => c && c.id === resolved.id) || resolved.item;
          targetHandle = resolved.handle;
        }
      }
      if (!targetChat) {
        return { ok: false, message: `Target chat not found: ${rawChatRef || '(empty)'}.` };
      }
      const mode = String(args.mode || 'replace').toLowerCase() === 'append' ? 'append' : 'replace';
      const incoming = sanitizeTextForLlmHistory(String(args.content || '')).trim();
      const prevAnchor = normalizeChatAnchor(targetChat.anchor);
      const nextAnchor = mode === 'append'
        ? normalizeChatAnchor(prevAnchor ? `${prevAnchor}\n\n${incoming}` : incoming)
        : normalizeChatAnchor(incoming);
      targetChat.anchor = nextAnchor || undefined;
      targetChat.updatedAt = Date.now();
      persistChat(targetChat);
      rebuildHistoryCatalog();
      bus.emit('chat:props-changed', { chatId: targetChat.id });
      showToast(`Anchor updated: ${targetChat.title || 'Chat'}`);
      return {
        ok: true,
        mutated: true,
        chatId: targetChat.id,
        handle: targetHandle,
        title: targetChat.title || 'New Chat',
        anchorChars: nextAnchor.length
      };
    }

    const resolveTargetHistoryItem = (rawTarget) => {
      const ref = typeof rawTarget === 'string' ? rawTarget.trim() : '';
      if (!ref) return null;
      const lower = ref.toLowerCase();
      if (lower === 'current' || lower === 'active') {
        const cur = sourceChat || getActiveChat();
        if (!cur) return null;
        return {
          kind: 'chat',
          id: cur.id,
          handle: getHistoryHandleById(cur.id, 'chat') || 'current',
          item: cur
        };
      }
      if (preResolved && preResolved.targetResolved && preResolved.targetResolved.item) {
        const pr = preResolved.targetResolved;
        const liveItem = pr.kind === 'folder'
          ? (state.folders || []).find((f) => f && f.id === pr.id)
          : (state.chats || []).find((c) => c && c.id === pr.id);
        if (liveItem) {
          return { kind: pr.kind, id: pr.id, handle: pr.handle, item: liveItem };
        }
      }
      const res = resolveHistoryHandle(ref);
      if (!res || (res.kind !== 'chat' && res.kind !== 'folder') || !res.item) return null;
      const liveItem = res.kind === 'folder'
        ? (state.folders || []).find((f) => f && f.id === res.id)
        : (state.chats || []).find((c) => c && c.id === res.id);
      if (!liveItem) return null;
      return { kind: res.kind, id: res.id, handle: res.handle, item: liveItem };
    };

    const ensureActiveChatAfterDeletion = (deletedChatIdSet) => {
      if (!deletedChatIdSet || !deletedChatIdSet.has(state.activeChatId)) return false;
      let nextActive = (state.chats || []).find((c) => c && c.id && !deletedChatIdSet.has(c.id)) || null;
      if (!nextActive) {
        nextActive = createNewChatObject();
        state.chats.unshift(nextActive);
        persistChat(nextActive);
      }
      state.activeChatId = nextActive.id;
      saveNavState();
      persistSettings(true);
      if (APP.feed && typeof APP.feed.render === 'function') {
        APP.feed.render(true);
      }
      return true;
    };

    if (fnName === 'create_folder') {
      const rawName = String(args.name || args.title || args.folder_path || '').trim();
      if (!rawName) {
        return { ok: false, message: 'Folder name is required.' };
      }

      let parentId = null;
      if (preResolved && preResolved.parentFolderResolved) {
        parentId = preResolved.parentFolderResolved.kind === 'folder' ? preResolved.parentFolderResolved.id : null;
      } else if (typeof args.parent_folder === 'string' && args.parent_folder.trim()) {
        const resParent = resolveHistoryHandle(args.parent_folder, 'folder');
        if (!resParent) {
          return { ok: false, message: `Parent folder not found: ${args.parent_folder.trim()}. Call get_history_catalog to get valid folder handles.` };
        }
        parentId = resParent.kind === 'folder' ? resParent.id : null;
      }

      const ensured = ensureHistoryFolderPath(rawName, {
        parentId,
        color: args.color,
        pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
        applyStyleToExisting: true
      });
      if (!ensured || !ensured.ok) {
        return { ok: false, message: (ensured && ensured.error) || 'Failed to create folder.' };
      }
      if (ensured.isRoot || !ensured.folder) {
        return { ok: false, message: 'Folder name cannot be empty or "root".' };
      }

      const catInfo = rebuildHistoryCatalog();
      const finalHandle = getHistoryHandleById(ensured.id, 'folder') || ensured.handle;
      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      showToast(ensured.createdCount > 0 ? `Folder created: ${ensured.folder.name}` : `Folder updated: ${ensured.folder.name}`);

      return {
        ok: true,
        mutated: Boolean(ensured.changed),
        folderId: ensured.id,
        handle: finalHandle,
        name: ensured.folder.name,
        path: ensured.path,
        color: formatHistoryColorForCatalog(ensured.folder.color) || 'default',
        pinned: Boolean(ensured.folder.pinned),
        createdCount: ensured.createdCount,
        catalogVersion: catInfo.version,
        reindexed: Boolean(ensured.changed),
        reply: ensured.createdCount > 0
          ? `Created folder "${ensured.path}".`
          : `Updated existing folder "${ensured.path}".`
      };
    }

    if (fnName === 'update_history_item') {
      const target = resolveTargetHistoryItem(args.target);
      if (!target) {
        return {
          ok: false,
          message: `Item not found: ${String(args.target || '(empty)')}. Call get_history_catalog to get current F#/C# handles.`
        };
      }

      const colorRes = resolveHistoryColor(args.color);
      if (!colorRes.valid) {
        const presetNames = HISTORY_COLOR_PRESETS ? Object.keys(HISTORY_COLOR_PRESETS).join(', ') : 'yellow, orange, pink, green, blue, light_green, purple, dark_purple, red';
        return {
          ok: false,
          message: `Invalid color "${String(args.color)}". Use one of (${presetNames}), a #RRGGBB hex code, or "default".`
        };
      }

      const hasParentMove =
        (typeof args.parent_folder === 'string' && args.parent_folder.trim() !== '') ||
        (typeof args.parent_folder_path === 'string' && args.parent_folder_path.trim() !== '');
      let destFolderId = null;

      if (hasParentMove) {
        if (typeof args.parent_folder === 'string' && args.parent_folder.trim() !== '') {
          const resParent = (preResolved && preResolved.parentFolderResolved)
            ? preResolved.parentFolderResolved
            : resolveHistoryHandle(args.parent_folder, 'folder');
          if (!resParent) {
            return { ok: false, message: `Destination folder not found: ${args.parent_folder.trim()}. Call get_history_catalog to get valid folder handles.` };
          }
          destFolderId = resParent.kind === 'folder' ? resParent.id : null;
        }
        if (typeof args.parent_folder_path === 'string' && args.parent_folder_path.trim() !== '') {
          const ensuredDest = ensureHistoryFolderPath(args.parent_folder_path, {
            parentId: destFolderId,
            applyStyleToExisting: false
          });
          if (!ensuredDest || !ensuredDest.ok) {
            return { ok: false, message: (ensuredDest && ensuredDest.error) || 'Failed to resolve destination folder path.' };
          }
          destFolderId = ensuredDest.isRoot ? null : ensuredDest.id;
        }
        if (target.kind === 'folder' && destFolderId && isDescendantFolder(destFolderId, target.id)) {
          return { ok: false, message: 'Cannot move a folder into itself or one of its subfolders.' };
        }
      }

      const changed = [];
      const item = target.item;
      const nowMs = Date.now();

      if (typeof args.title === 'string' && args.title.trim()) {
        const cleanName = args.title.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["«“']+|["»”']+$/g, '').trim();
        if (cleanName) {
          if (target.kind === 'folder') {
            item.name = cleanName.slice(0, 64);
          } else {
            item.title = cleanName.slice(0, 80);
          }
          changed.push('title');
        }
      }

      if (colorRes.provided) {
        item.color = colorRes.value;
        changed.push(`color=${formatHistoryColorForCatalog(colorRes.value) || 'default'}`);
      }

      if (typeof args.pinned === 'boolean') {
        item.pinned = args.pinned;
        changed.push(args.pinned ? 'pinned=true' : 'pinned=false');
      }

      if (hasParentMove) {
        if (target.kind === 'folder') {
          item.parentId = destFolderId;
        } else {
          item.folderId = destFolderId;
        }
        changed.push(`folder=${getFolderPathLabels(destFolderId)}`);
      }

      if (changed.length === 0) {
        return { ok: false, message: 'No valid update fields provided (specify title, color, pinned, or parent_folder).' };
      }

      item.updatedAt = nowMs;
      if (target.kind === 'folder') {
        sortFoldersPinnedFirst();
        persistFolders();
      } else {
        sortChatsPinnedFirst();
        persistChat(item);
        bus.emit('chat:props-changed', { chatId: item.id });
      }
      persistSettings(true);

      const catInfo = rebuildHistoryCatalog();
      const newHandle = getHistoryHandleById(item.id, target.kind) || target.handle;
      const displayTitle = target.kind === 'folder' ? (item.name || 'Folder') : (item.title || 'New Chat');
      const locationStr = target.kind === 'folder'
        ? getFolderPathLabels(item.id)
        : getFolderPathLabels(item.folderId);

      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      showToast(`Updated ${target.kind}: ${displayTitle}`);

      return {
        ok: true,
        mutated: true,
        kind: target.kind,
        handle: newHandle,
        title: displayTitle,
        color: formatHistoryColorForCatalog(item.color) || 'default',
        pinned: Boolean(item.pinned),
        folder: locationStr,
        changed,
        catalogVersion: catInfo.version,
        reindexed: true,
        reply: `Updated ${target.kind} "${displayTitle}".`
      };
    }

    if (fnName === 'delete_history_item') {
      const target = resolveTargetHistoryItem(args.target);
      if (!target) {
        return {
          ok: false,
          message: `Item not found: ${String(args.target || '(empty)')}. Call get_history_catalog to get current F#/C# handles.`
        };
      }

      const item = target.item;
      const actualName = target.kind === 'folder'
        ? String(item.name || 'New Folder').trim()
        : String(item.title || 'New Chat').trim();
      const reqName = String(args.user_requested_name || '').trim();
      const exactMatch = Boolean(reqName && actualName && reqName.toLowerCase() === actualName.toLowerCase());

      if (!exactMatch && args.confirmed !== true) {
        const pathInfo = target.kind === 'folder'
          ? getFolderPathLabels(item.id)
          : getFolderPathLabels(item.folderId);
        return {
          ok: false,
          needs_confirmation: true,
          kind: target.kind,
          handle: target.handle,
          actual_name: actualName,
          user_requested_name: reqName,
          path: pathInfo,
          instruction: `The requested name "${reqName}" does not 100% match the existing ${target.kind} "${actualName}". Do NOT delete yet. Naturally confirm deletion with the user while stating the exact existing ${target.kind} name (e.g. "Delete ${target.kind} \"${actualName}\", right?"), and call delete_history_item again with confirmed=true only after the user confirms.`
        };
      }

      let deletedChatsCount = 0;
      let deletedFoldersCount = 0;

      if (target.kind === 'folder') {
        const descIds = getFolderDescendantIds(item.id);
        const chatsToDelete = (state.chats || []).filter((c) => c && c.folderId && descIds.has(c.folderId));
        const deletedChatIds = chatsToDelete.map((c) => c.id);
        const deletedChatIdSet = new Set(deletedChatIds);

        chatsToDelete.forEach((c) => {
          c._deleted = true;
          if (state.selectedChatIds) state.selectedChatIds.delete(c.id);
        });
        if (deletedChatIds.length > 0) {
          state.chats = (state.chats || []).filter((c) => !c || !deletedChatIdSet.has(c.id));
          await idbDeleteMany('chats', deletedChatIds);
          deletedChatsCount = deletedChatIds.length;
        }

        state.folders = (state.folders || []).filter((f) => !f || !descIds.has(f.id));
        descIds.forEach((fid) => {
          if (state.selectedFolderIds) state.selectedFolderIds.delete(fid);
          if (state.expandedFolderIds) state.expandedFolderIds.delete(fid);
        });
        deletedFoldersCount = descIds.size;
        persistFolders();
        ensureActiveChatAfterDeletion(deletedChatIdSet);
      } else {
        item._deleted = true;
        const deletedChatIdSet = new Set([item.id]);
        if (state.selectedChatIds) state.selectedChatIds.delete(item.id);
        state.chats = (state.chats || []).filter((c) => !c || c.id !== item.id);
        await idbDeleteMany('chats', [item.id]);
        deletedChatsCount = 1;
        ensureActiveChatAfterDeletion(deletedChatIdSet);
      }

      if (deletedChatsCount > 0 && APP.media && typeof APP.media.gcUnused === 'function') {
        APP.media.gcUnused().catch(() => {});
      }

      persistSettings(true);
      const catInfo = rebuildHistoryCatalog();
      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      showToast(`Deleted ${target.kind}: ${actualName}`);

      return {
        ok: true,
        mutated: true,
        deleted: true,
        kind: target.kind,
        handle: target.handle,
        title: actualName,
        deletedChatsCount,
        deletedFoldersCount,
        catalogVersion: catInfo.version,
        reindexed: true,
        reply: `Deleted ${target.kind} "${actualName}".`
      };
    }

    if (fnName !== 'create_chat') {
      return { ok: false, message: `Unknown command: ${fnName || 'tool'}` };
    }

    const rawTitle = String(args.title || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    const cleanTitle = rawTitle.replace(/^["«“']+|["»”']+$/g, '').trim().slice(0, 80) || 'New Chat';

    const chatColorRes = resolveHistoryColor(args.color);
    if (!chatColorRes.valid) {
      const presetNames = HISTORY_COLOR_PRESETS ? Object.keys(HISTORY_COLOR_PRESETS).join(', ') : 'yellow, orange, pink, green, blue, light_green, purple, dark_purple, red';
      return {
        ok: false,
        message: `Invalid chat color "${String(args.color)}". Use one of (${presetNames}), a #RRGGBB hex code, or "default".`
      };
    }
    const folderColorRes = resolveHistoryColor(args.folder_color);
    if (!folderColorRes.valid) {
      const presetNames = HISTORY_COLOR_PRESETS ? Object.keys(HISTORY_COLOR_PRESETS).join(', ') : 'yellow, orange, pink, green, blue, light_green, purple, dark_purple, red';
      return {
        ok: false,
        message: `Invalid folder_color "${String(args.folder_color)}". Use one of (${presetNames}), a #RRGGBB hex code, or "default".`
      };
    }

    const now = new Date();
    const baseTs = now.getTime();
    const modelLabel = capturedModelLabel || state.modelLabel || '';
    let builtMessages = [];

    if (args.copy_current_chat === true && sourceChat) {
      builtMessages = await cloneMessagesFromSourceChat(sourceChat, sourceExcludeMsgId, baseTs);
    }

    if (builtMessages.length === 0 && Array.isArray(args.messages) && args.messages.length > 0) {
      for (let i = 0; i < args.messages.length; i++) {
        const item = args.messages[i];
        if (!item || typeof item !== 'object') continue;
        const rawRole = String(item.role || '').toLowerCase().trim();
        const normRole = rawRole === 'user' ? 'user' : 'assistant';
        const rawBody = item.content !== undefined ? item.content : item.text;
        const built = buildSavedChatMessage(normRole, rawBody, modelLabel, now, i, baseTs);
        if (built) builtMessages.push(built);
      }
    }

    if (builtMessages.length === 0 && typeof args.content === 'string' && args.content.trim()) {
      if (args.as_note === true) {
        const cleanNote = stripAttControlTags(sanitizeTextForLlmHistory(args.content), false).trim();
        if (cleanNote) {
          builtMessages.push({
            id: `u-${baseTs}-${Math.floor(Math.random() * 1000)}`,
            role: 'user',
            kind: 'note',
            timestamp: formatCompactTimestamp(now),
            createdAt: baseTs,
            collapsed: false,
            text: cleanNote
          });
        }
      } else {
        const singlePost = buildSavedChatMessage('assistant', args.content, modelLabel, now, 0, baseTs);
        if (singlePost) builtMessages.push(singlePost);
      }
    }

    let initialAnchor = typeof args.anchor === 'string' ? normalizeChatAnchor(args.anchor) : '';
    let forkedFromId = null;
    if (typeof args.fork_from === 'string' && args.fork_from.trim()) {
      const fRef = args.fork_from.trim();
      const fChat = (fRef.toLowerCase() === 'current' || fRef.toLowerCase() === 'active')
        ? (sourceChat || getActiveChat())
        : ((preResolved && preResolved.forkFromResolved && preResolved.forkFromResolved.item) || (resolveHistoryHandle(fRef, 'chat') || {}).item || null);
      if (fChat) {
        forkedFromId = fChat.id;
        if (!initialAnchor && typeof fChat.anchor === 'string') {
          initialAnchor = normalizeChatAnchor(fChat.anchor);
        }
      }
    }

    let targetFolderId = null;
    let folderCreatedCount = 0;
    let existingFolderObj = null;

    if (preResolved && preResolved.folderResolved) {
      targetFolderId = preResolved.folderResolved.kind === 'folder' ? preResolved.folderResolved.id : null;
      existingFolderObj = preResolved.folderResolved.kind === 'folder' ? preResolved.folderResolved.item : null;
    } else if (typeof args.folder === 'string' && args.folder.trim()) {
      const resFolder = resolveHistoryHandle(args.folder, 'folder');
      if (!resFolder) {
        return { ok: false, message: `Folder not found: ${args.folder.trim()}. Call get_history_catalog to get valid folder handles, or pass folder_path to create a new folder.` };
      }
      targetFolderId = resFolder.kind === 'folder' ? resFolder.id : null;
      existingFolderObj = resFolder.kind === 'folder' ? resFolder.item : null;
    }

    const folderPath = typeof args.folder_path === 'string' && args.folder_path.trim() ? args.folder_path.trim().slice(0, 120) : '';
    if (folderPath) {
      const ensured = ensureHistoryFolderPath(folderPath, {
        parentId: targetFolderId,
        color: args.folder_color,
        pinned: typeof args.folder_pinned === 'boolean' ? args.folder_pinned : undefined,
        applyStyleToExisting: true
      });
      if (!ensured || !ensured.ok) {
        return { ok: false, message: (ensured && ensured.error) || 'Failed to create folder path.' };
      }
      targetFolderId = ensured.isRoot ? null : ensured.id;
      folderCreatedCount = ensured.createdCount || 0;
    } else if (existingFolderObj && (folderColorRes.provided || typeof args.folder_pinned === 'boolean')) {
      const liveFolder = (state.folders || []).find((f) => f && f.id === existingFolderObj.id) || existingFolderObj;
      let folderDirty = false;
      if (folderColorRes.provided && (liveFolder.color || null) !== folderColorRes.value) {
        liveFolder.color = folderColorRes.value;
        folderDirty = true;
      }
      if (typeof args.folder_pinned === 'boolean' && Boolean(liveFolder.pinned) !== args.folder_pinned) {
        liveFolder.pinned = args.folder_pinned;
        folderDirty = true;
      }
      if (folderDirty) {
        liveFolder.updatedAt = Date.now();
        sortFoldersPinnedFirst();
        persistFolders();
      }
    }

    const dateLabel = formatAbsoluteChatDate(now);

    const newChat = createNewChatObject({
      title: cleanTitle,
      date: dateLabel,
      pinned: Boolean(args.pinned),
      color: chatColorRes.provided ? chatColorRes.value : null,
      folderId: targetFolderId,
      anchor: initialAnchor || undefined,
      forkedFrom: forkedFromId || undefined,
      messages: builtMessages
    });

    state.chats.unshift(newChat);
    sortChatsPinnedFirst();
    persistChat(newChat);
    persistSettings(true);

    const catInfo = rebuildHistoryCatalog();
    const newHandle = getHistoryHandleById(newChat.id, 'chat') || newChat.id;
    const folderHandle = targetFolderId ? (getHistoryHandleById(targetFolderId, 'folder') || null) : 'root';
    const folderLabel = getFolderPathLabels(targetFolderId);

    if (APP.history && typeof APP.history.renderChatList === 'function') {
      APP.history.renderChatList();
    }
    showToast(`Chat created: ${cleanTitle}`);

    const modelReply = typeof args.reply === 'string' ? stripAttControlTags(args.reply, false).trim() : '';
    return {
      ok: true,
      mutated: true,
      chatId: newChat.id,
      handle: newHandle,
      folder: folderLabel,
      folderHandle,
      folderCreatedCount,
      color: formatHistoryColorForCatalog(newChat.color) || 'default',
      pinned: Boolean(newChat.pinned),
      catalogVersion: catInfo.version,
      reindexed: true,
      title: cleanTitle,
      reply: modelReply || `Created chat "${cleanTitle}" (${folderLabel}).`
    };
  }

  /* =========================================================================
     AI PERSONA & VOICE SETTINGS TOOLS (GATED BY persona.aiPersonaAccess)
     - read: list_personas + read_persona (instructions only)
     - read_write: + read_voice_preset, update_persona, update_voice_preset (self & others, zero API key exposure)
     ========================================================================= */
  function resolvePersonaTargetForTool(rawRef, activeIdx) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const curIdx = (typeof activeIdx === 'number' && activeIdx >= 0 && activeIdx < list.length)
      ? activeIdx
      : (Number(state.activePersonaIndex) || 0);
    const clean = normalizeDirectiveTarget(rawRef);
    const lower = clean.toLowerCase();
    if (!clean || lower === 'self' || lower === 'active' || lower === 'current' || lower === 'me') {
      return { ok: true, idx: curIdx, isSelf: true, persona: list[curIdx] || null };
    }
    const exactMatches = [];
    const partialMatches = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p) continue;
      const disp = getPersonaDisplayNameByIndex(i);
      const dispL = disp.toLowerCase();
      const rawL = (typeof p.name === 'string' ? p.name.trim().toLowerCase() : '');
      const nickL = (typeof p.nickname === 'string' ? p.nickname.trim().toLowerCase() : '');
      const slotL = `persona ${i + 1}`;
      if (dispL === lower || (rawL && rawL === lower) || (nickL && nickL === lower) || slotL === lower || String(i + 1) === lower || p.id === clean) {
        exactMatches.push(i);
      } else if (dispL.includes(lower) || lower.includes(dispL) || (nickL && nickL.includes(lower))) {
        partialMatches.push(i);
      }
    }
    if (exactMatches.length === 1) {
      const idx = exactMatches[0];
      return { ok: true, idx, isSelf: idx === curIdx, persona: list[idx] };
    }
    if (exactMatches.length > 1) {
      return { ok: false, error: `Multiple personas match "${clean}": ${exactMatches.map((i) => getPersonaDisplayNameByIndex(i)).join(', ')}.` };
    }
    if (partialMatches.length === 1) {
      const idx = partialMatches[0];
      return { ok: true, idx, isSelf: idx === curIdx, persona: list[idx] };
    }
    if (partialMatches.length > 1) {
      return { ok: false, error: `Ambiguous persona "${clean}". Matching personas: ${partialMatches.map((i) => getPersonaDisplayNameByIndex(i)).join(', ')}.` };
    }
    return {
      ok: false,
      error: `Persona "${clean}" not found. Available: ${list.map((_, i) => getPersonaDisplayNameByIndex(i)).join(', ')}.`
    };
  }

  function resolveVoicePresetTargetForTool(args, activeIdx) {
    const presets = state.voicePresets && typeof state.voicePresets === 'object' ? state.voicePresets : null;
    if (!presets || Object.keys(presets).length === 0) {
      return { ok: false, error: 'No voice presets available.' };
    }
    const rawVoice = typeof (args && (args.voice_preset || args.voice)) === 'string'
      ? String(args.voice_preset || args.voice).trim()
      : '';
    const rawPersona = typeof (args && args.persona) === 'string' ? args.persona.trim() : '';

    if (rawVoice) {
      const lower = normalizeDirectiveTarget(rawVoice).toLowerCase();
      if (lower === 'current' || lower === 'active' || lower === 'self') {
        const key = state.activeVoicePreset;
        if (key && presets[key]) return { ok: true, key, isActive: true, preset: presets[key] };
      }
      const directKey = typeof resolveVoicePresetKey === 'function' ? resolveVoicePresetKey(rawVoice, presets) : '';
      if (directKey && presets[directKey]) {
        return { ok: true, key: directKey, isActive: directKey === state.activeVoicePreset, preset: presets[directKey] };
      }
      const byNameKey = resolveVoicePresetKeyByDirective(rawVoice);
      if (byNameKey && presets[byNameKey]) {
        return { ok: true, key: byNameKey, isActive: byNameKey === state.activeVoicePreset, preset: presets[byNameKey] };
      }
      return {
        ok: false,
        error: `Voice preset "${rawVoice}" not found. Available: ${Object.keys(presets).map((k) => getVoicePresetDisplayName(k)).join(', ')}.`
      };
    }

    if (rawPersona) {
      const pRes = resolvePersonaTargetForTool(rawPersona, activeIdx);
      if (!pRes.ok) return { ok: false, error: pRes.error };
      const pObj = pRes.isSelf && state.personaDraft ? state.personaDraft : pRes.persona;
      const linked = pObj && typeof pObj.linkedVoice === 'string' ? pObj.linkedVoice.trim() : '';
      if (linked) {
        const key = typeof resolveVoicePresetKey === 'function' ? resolveVoicePresetKey(linked, presets) : (presets[linked] ? linked : '');
        if (key && presets[key]) {
          return { ok: true, key, isActive: key === state.activeVoicePreset, preset: presets[key] };
        }
      }
      if (pRes.isSelf && state.activeVoicePreset && presets[state.activeVoicePreset]) {
        return { ok: true, key: state.activeVoicePreset, isActive: true, preset: presets[state.activeVoicePreset] };
      }
      return {
        ok: false,
        error: `Persona "${getPersonaDisplayNameByIndex(pRes.idx)}" has no linked voice preset. Pass voice_preset explicitly or link one first.`
      };
    }

    const activeKey = state.activeVoicePreset;
    if (activeKey && presets[activeKey]) {
      return { ok: true, key: activeKey, isActive: true, preset: presets[activeKey] };
    }
    const firstKey = Object.keys(presets)[0];
    return { ok: true, key: firstKey, isActive: firstKey === state.activeVoicePreset, preset: presets[firstKey] };
  }

  function resolveTtsModelIdForTool(rawModel) {
    const clean = String(rawModel || '').trim();
    if (!clean || !Array.isArray(TTS_MODELS)) return '';
    const lower = clean.toLowerCase();
    let hit = TTS_MODELS.find((m) => m && (m.id.toLowerCase() === lower || m.name.toLowerCase() === lower));
    if (hit) return hit.id;
    hit = TTS_MODELS.find((m) => m && (m.id.toLowerCase().includes(lower) || m.name.toLowerCase().includes(lower)));
    return hit ? hit.id : '';
  }

  function serializeVoicePresetForLlm(key, isActive) {
    const presets = state.voicePresets || {};
    const raw = isActive && state.voiceDraft ? state.voiceDraft : presets[key];
    if (!raw) return null;
    const effTtsId = inferPresetTtsId(raw, isActive ? state.ttsId : TTS_MODELS[0].id);
    const norm = normalizeVoicePreset(Object.assign({}, raw, { ttsId: effTtsId }), raw);
    const prof = getTtsProfile(effTtsId);
    const tp = normalizeTagPack(norm.tagPack);
    const availVoices = (APP.tts && typeof APP.tts.getVoicesForModel === 'function')
      ? APP.tts.getVoicesForModel(effTtsId).map((v) => v && (v.name || v.id)).filter(Boolean).slice(0, 40)
      : [];
    return {
      name: getVoicePresetDisplayName(key),
      is_active: Boolean(isActive),
      tts_id: effTtsId,
      tts_provider: prof.provider,
      voice: prof.caps.voice ? norm.voice : null,
      available_voices: prof.caps.voice ? availVoices : [],
      voice_id: prof.caps.voiceId ? (norm.voiceId || '') : null,
      has_samples: Array.isArray(norm.samples) ? norm.samples.length : 0,
      speed: norm.speed,
      pitch: norm.pitch,
      temperature: prof.caps.temperature ? norm.temperature : null,
      top_p: prof.caps.topP ? norm.topP : null,
      top_k: prof.caps.topK ? norm.topK : null,
      seed: prof.caps.seed ? norm.seed : null,
      dynamic_tts_enabled: norm.tagPackEnabled !== false,
      auto_tagging: !tp.fishOverrideEnabled,
      tagging_instructions: tp.fishOverride || '',
      voice_direction: tp.voiceDirection || '',
      tts_system_prompt: tp.ttsSystemPrompt || '',
      studio_preamp: {
        enabled: Boolean(norm.dspFilter),
        preset: norm.dspPreset || 'studio',
        weight: norm.dspWeight,
        presence: norm.dspPresence,
        space: norm.dspSpace,
        deess: norm.dspDeEss,
        breath: norm.dspBreath,
        eq_body: norm.dspEqBody,
        eq_mud: norm.dspEqMud,
        eq_focus: norm.dspEqFocus,
        eq_air: norm.dspEqAir
      },
      available_tts_models: (TTS_MODELS || []).map((m) => ({ id: m.id, name: m.name }))
    };
  }

  function serializeVoicePresetSectionForLlm(key, isActive, section = 'base') {
    const presets = state.voicePresets || {};
    const raw = isActive && state.voiceDraft ? state.voiceDraft : presets[key];
    if (!raw) return null;
    const effTtsId = inferPresetTtsId(raw, isActive ? state.ttsId : TTS_MODELS[0].id);
    const norm = normalizeVoicePreset(Object.assign({}, raw, { ttsId: effTtsId }), raw);
    const prof = getTtsProfile(effTtsId);
    const sec = String(section || 'base').toLowerCase().trim();
    const baseHeader = {
      name: getVoicePresetDisplayName(key),
      is_active: Boolean(isActive),
      section: sec,
      tts_id: effTtsId,
      tts_provider: prof.provider
    };

    if (sec === 'sampling') {
      return Object.assign(baseHeader, {
        caps: { temperature: prof.caps.temperature, top_p: prof.caps.topP, top_k: prof.caps.topK, seed: prof.caps.seed },
        ranges: prof.ranges,
        temperature: prof.caps.temperature ? norm.temperature : null,
        top_p: prof.caps.topP ? norm.topP : null,
        top_k: prof.caps.topK ? norm.topK : null,
        seed: prof.caps.seed ? norm.seed : null
      });
    }
    if (sec === 'tagging') {
      const tp = normalizeTagPack(norm.tagPack);
      return Object.assign(baseHeader, {
        dynamic_tts_enabled: norm.tagPackEnabled !== false,
        auto_tagging: !tp.fishOverrideEnabled,
        tagging_instructions: tp.fishOverride || '',
        voice_direction: tp.voiceDirection || '',
        tts_system_prompt: tp.ttsSystemPrompt || ''
      });
    }
    if (sec === 'preamp') {
      return Object.assign(baseHeader, {
        studio_preamp_enabled: Boolean(norm.dspFilter),
        studio_preamp_preset: norm.dspPreset || 'studio',
        available_presets: ['studio', 'asmr', 'room', 'lofi'],
        dsp_weight: norm.dspWeight,
        dsp_presence: norm.dspPresence,
        dsp_space: norm.dspSpace,
        dsp_deess: norm.dspDeEss,
        dsp_breath: norm.dspBreath,
        dsp_eq_body: norm.dspEqBody,
        dsp_eq_mud: norm.dspEqMud,
        dsp_eq_focus: norm.dspEqFocus,
        dsp_eq_air: norm.dspEqAir
      });
    }
    const availVoices = (APP.tts && typeof APP.tts.getVoicesForModel === 'function')
      ? APP.tts.getVoicesForModel(effTtsId).map((v) => v && (v.name || v.id)).filter(Boolean).slice(0, 32)
      : [];
    return Object.assign(baseHeader, {
      voice: prof.caps.voice ? norm.voice : null,
      available_voices: prof.caps.voice ? availVoices : [],
      voice_id: prof.caps.voiceId ? (norm.voiceId || '') : null,
      has_samples: Array.isArray(norm.samples) ? norm.samples.length : 0,
      speed: norm.speed,
      pitch: norm.pitch,
      available_tts_models: (TTS_MODELS || []).map((m) => m.id)
    });
  }

  function executeSwitchLlmModelTool(tc) {
    const args = parseToolArgumentsSafe(tc && tc.arguments) || {};
    const rawQuery = String(args.query || '').trim();
    const epHint = String(args.endpoint || '').trim().toLowerCase();
    const reqReasoning = normalizeLockReasoning(args.reasoning);
    if (!rawQuery) {
      return { ok: false, error: 'Model query is empty. Ask the user which model they want.' };
    }

    const endpoints = typeof getAvailableLlmEndpoints === 'function' ? getAvailableLlmEndpoints() : [getActiveEndpointConfig()];
    const activeEp = getActiveEndpointConfig();
    const filteredEps = epHint
      ? endpoints.filter((ep) => ep && (
          String(ep.provider || '').toLowerCase().includes(epHint) ||
          String(ep.providerLabel || '').toLowerCase().includes(epHint) ||
          String(ep.shortLabel || '').toLowerCase().includes(epHint)
        ))
      : endpoints;
    const searchEps = filteredEps.length > 0 ? filteredEps : endpoints;

    const qLower = rawQuery.toLowerCase();
    const qTokens = qLower.split(/[^a-z0-9.]+/).filter((t) => t.length >= 1);
    const scored = [];
    const seen = new Set();

    for (let ei = 0; ei < searchEps.length; ei++) {
      const ep = searchEps[ei];
      if (!ep) continue;
      const models = getModelsForEndpoint(ep);
      if (!Array.isArray(models) || models.length === 0) continue;

      const isActiveEp = Boolean(activeEp && ep.cacheKey === activeEp.cacheKey);
      const portable = typeof resolvePortableModelId === 'function' ? resolvePortableModelId(rawQuery, models) : null;

      for (let mi = 0; mi < models.length; mi++) {
        const m = models[mi];
        if (!m || !m.id) continue;
        const dedupeKey = `${ep.cacheKey}:${m.id}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        const idL = String(m.id || '').toLowerCase();
        const lblL = String(m.label || '').toLowerCase();
        const fullL = String(m.fullName || '').toLowerCase();
        let score = 0;

        if (idL === qLower || lblL === qLower || fullL === qLower) {
          score = 1000;
        } else if (portable && portable.matchedId === m.id) {
          score = portable.status === 'exact' ? 980 : (portable.status === 'slug' ? 920 : 720);
        } else {
          const hay = `${idL} ${lblL} ${fullL}`;
          if (hay.includes(qLower)) {
            score = 800;
          } else if (qTokens.length > 0) {
            let hits = 0;
            for (let ti = 0; ti < qTokens.length; ti++) {
              if (hay.includes(qTokens[ti])) hits += 1;
            }
            if (hits === qTokens.length) {
              score = 650 + Math.min(80, qTokens.length * 15);
            } else if (hits > 0 && hits >= Math.ceil(qTokens.length * 0.6)) {
              score = 350 + hits * 40;
            }
          }
        }

        if (score > 0) {
          if (isActiveEp) score += 25;
          if (!m.isFree && !idL.endsWith(':free')) score += 10;
          scored.push({ score, model: m, ep });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);

    const applyHit = (hit) => {
      applySelectedModel(hit.model, true, hit.ep);
      if (reqReasoning) {
        const avail = getAvailableThinkingLevels(hit.model).map((t) => t.id);
        if (avail.includes(reqReasoning)) {
          state.thinking = reqReasoning;
          if (APP.ui) APP.ui.syncHeader();
          persistSettings(true);
        }
      }
      showToast(`Model: ${hit.model.label || hit.model.id}`);
      return {
        ok: true,
        switched: true,
        model_id: hit.model.id,
        label: hit.model.label || hit.model.id,
        endpoint: hit.ep.shortLabel || hit.ep.providerLabel || '',
        thinking: state.thinking,
        note: 'Header model switched; next user turn will use this model.'
      };
    };

    if (scored.length === 0) {
      return {
        ok: false,
        switched: false,
        candidates: [],
        note: `No model matched "${rawQuery}". Ask the user to clarify the model or vendor name.`
      };
    }

    const top = scored[0];
    const second = scored[1] || null;
    const isClearWinner = top.score >= 900 || !second || (top.score >= 650 && (top.score - second.score) >= 80);

    if (isClearWinner) {
      return applyHit(top);
    }

    // Ambiguous: return strictly 3-4 closest candidates for natural user clarification
    const topCandidates = scored.slice(0, 4).map((s) => ({
      id: s.model.id,
      label: s.model.label || s.model.id,
      endpoint: s.ep.shortLabel || s.ep.providerLabel || ''
    }));
    return {
      ok: false,
      switched: false,
      ambiguous: true,
      candidates: topCandidates,
      note: 'Multiple models match. Present these 3-4 options concisely and ask the user which one they want.'
    };
  }

  function makeShortTextPreview(text, maxLen = 100) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1).trimEnd()}…` : clean;
  }

  function sliceSlotTextForRead(text, rawOffset = 0, rawLimit = 6000) {
    const s = typeof text === 'string' ? text : '';
    const offset = Math.max(0, Math.min(s.length, Math.floor(Number(rawOffset) || 0)));
    const limit = Math.max(200, Math.min(16000, Math.floor(Number(rawLimit) || 6000)));
    const slice = s.slice(offset, offset + limit);
    const hasMore = (offset + slice.length) < s.length;
    return {
      chars: s.length,
      approx_tokens: estimateApproxTokens(s),
      offset,
      returned_chars: slice.length,
      has_more: hasMore,
      next_offset: hasMore ? (offset + slice.length) : null,
      content: slice
    };
  }

  function executeChatMemoryToolCall(tc, chat, isMaster, activePersona, capturedPersonaIdx, effHistoryAccess = null) {
    if (!chat) return { ok: false, error: 'No active chat.' };
    const args = parseToolArgumentsSafe(tc && tc.arguments) || {};
    const slot = String(args.slot || '').toLowerCase().trim();
    const action = String(args.action || '').toLowerCase().trim();
    if (!slot || (!action && slot !== 'overview')) {
      return { ok: false, error: 'Missing required "slot" or "action" parameter for chat_memory_tool. Explain briefly or ask the user to clarify.' };
    }

    const masterOnlySlots = slot === 'persona_instructions' || slot === 'reference' || slot === 'summary';
    if (masterOnlySlots && !isMaster) {
      return { ok: false, denied: true, error: `Accessing "${slot}" requires a Master Mode persona.` };
    }

    // Optional cross-chat target for Master Mode (defaults to active chat)
    let targetChat = chat;
    const rawChatRef = typeof args.chat === 'string' ? args.chat.trim() : '';
    const isTargetingOtherChat = Boolean(
      rawChatRef &&
      rawChatRef.toLowerCase() !== 'current' &&
      rawChatRef.toLowerCase() !== 'active' &&
      rawChatRef !== chat.id
    );
    if (isTargetingOtherChat) {
      if (!isMaster) {
        return { ok: false, denied: true, error: 'Targeting another chat via chat_memory_tool requires Master Mode.' };
      }
      const hAccess = effHistoryAccess || getAiHistoryAccessLevel();
      const isReadOnlyOp = slot === 'overview' || action === 'read';
      if (state.globalHistoryAccess === false || (isReadOnlyOp ? (hAccess !== 'read' && hAccess !== 'read_write') : hAccess !== 'read_write')) {
        return { ok: false, denied: true, error: 'Insufficient chat history permission to access another chat.' };
      }
      const resolved = resolveHistoryHandle(rawChatRef, 'chat');
      const found = (resolved && resolved.kind === 'chat' && resolved.item)
        ? (state.chats.find((c) => c && c.id === resolved.id) || resolved.item)
        : (state.chats || []).find((c) => c && c.id === rawChatRef);
      if (!found) {
        return { ok: false, error: `Chat not found: ${rawChatRef}. Call get_history_catalog to refresh handles.` };
      }
      targetChat = found;
    }

    // Compact zero-bloat section overview across all slots
    if (slot === 'overview') {
      const refObj = normalizeChatReference(targetChat.reference) || { text: '', images: [] };
      const anchorStr = normalizeChatAnchor(targetChat.anchor);
      const wdObj = normalizeChatWorkingDoc(targetChat.workingDoc) || { text: '', undo: [], updatedAt: 0 };
      const dirsList = normalizeChatDirectives(targetChat.directives);
      const dirChars = getChatDirectivesCharCount(dirsList);
      const dirTok = dirsList.reduce((acc, d) => acc + estimateApproxTokens(d.text), 0);
      const sumObj = normalizeChatSummary(targetChat.summary);
      const epsList = sumObj && Array.isArray(sumObj.episodes) ? sumObj.episodes : [];
      const sumChars = epsList.reduce((acc, ep) => acc + (ep && ep.text ? ep.text.length : 0), 0);
      const sumTok = epsList.reduce((acc, ep) => acc + estimateApproxTokens(ep && ep.text ? ep.text : ''), 0);

      const slotsSummary = {};
      if (isMaster) {
        const pSaved = state.personas && state.personas[capturedPersonaIdx];
        const pInstr = (pSaved && pSaved.instructions) || '';
        slotsSummary.persona_instructions = {
          chars: pInstr.length,
          approx_tokens: estimateApproxTokens(pInstr),
          limit: 24000,
          preview: makeShortTextPreview(pInstr, 90)
        };
        slotsSummary.reference = {
          chars: refObj.text.length,
          approx_tokens: estimateApproxTokens(refObj.text),
          limit: CHAT_MEMORY_LIMITS.referenceTextMax,
          images: refObj.images.length,
          image_names: refObj.images.map((im) => im.name || 'image').slice(0, 8),
          preview: makeShortTextPreview(refObj.text, 90)
        };
      }
      slotsSummary.anchor = {
        chars: anchorStr.length,
        approx_tokens: estimateApproxTokens(anchorStr),
        limit: CHAT_MEMORY_LIMITS.anchorMax,
        preview: makeShortTextPreview(anchorStr, 90)
      };
      slotsSummary.working_doc = {
        chars: wdObj.text.length,
        approx_tokens: estimateApproxTokens(wdObj.text),
        limit: CHAT_MEMORY_LIMITS.workingDocMax,
        undo_count: wdObj.undo.length,
        preview: makeShortTextPreview(wdObj.text, 90)
      };
      slotsSummary.directives = {
        count: dirsList.length,
        chars: dirChars,
        approx_tokens: dirTok,
        limit: CHAT_MEMORY_LIMITS.directivesMaxChars,
        items: dirsList.map((d) => ({ id: d.id, kind: d.kind, chars: d.text.length, approx_tokens: estimateApproxTokens(d.text) }))
      };
      if (isMaster) {
        slotsSummary.summary = {
          episodes: epsList.length,
          chars: sumChars,
          approx_tokens: sumTok,
          items: epsList.map((ep, idx) => ({ id: ep.id, index: idx + 1, chars: ep.text.length, approx_tokens: estimateApproxTokens(ep.text) }))
        };
      }
      return {
        ok: true,
        slot: 'overview',
        chat: getHistoryHandleById(targetChat.id, 'chat') || 'current',
        title: targetChat.title || 'New Chat',
        slots: slotsSummary
      };
    }

    const applyTextOp = (curText, maxLen) => {
      const cur = typeof curText === 'string' ? curText : '';
      if (action === 'overwrite') {
        return { ok: true, next: sanitizeTextForLlmHistory(String(args.content || '')).slice(0, maxLen) };
      }
      if (action === 'append') {
        const add = sanitizeTextForLlmHistory(String(args.content || '')).trim();
        if (!add) return { ok: false, error: 'Empty content to append.' };
        return { ok: true, next: (cur ? `${cur}\n\n${add}` : add).slice(0, maxLen) };
      }
      if (action === 'replace_block') {
        const oldT = String(args.old_text || '');
        const newT = String(args.new_text || '');
        if (!oldT) return { ok: false, error: 'old_text is required for replace_block.' };
        if (!cur.includes(oldT)) return { ok: false, error: 'old_text not found in slot. Read the slot first to match exact text.' };
        return { ok: true, next: cur.replace(oldT, newT).slice(0, maxLen) };
      }
      if (action === 'clear') {
        return { ok: true, next: '' };
      }
      return { ok: false, error: `Unsupported action "${action}" for slot "${slot}".` };
    };

    if (slot === 'persona_instructions') {
      const pSaved = state.personas && state.personas[capturedPersonaIdx];
      if (!pSaved) return { ok: false, error: 'Active persona not found.' };
      if (action === 'read') {
        return Object.assign({ ok: true, slot, limit: 24000 }, sliceSlotTextForRead(pSaved.instructions || '', args.offset, args.limit));
      }
      const res = applyTextOp(pSaved.instructions || '', 24000);
      if (!res.ok) return res;
      pSaved.instructions = res.next;
      if (state.personaDraft) state.personaDraft.instructions = res.next;
      if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
      persistSettings(true);
      showToast('Updated persona instructions');
      return { ok: true, mutated: true, slot, chars: res.next.length, approx_tokens: estimateApproxTokens(res.next) };
    }

    if (slot === 'reference') {
      const curRef = normalizeChatReference(targetChat.reference) || { text: '', images: [] };
      if (action === 'read') {
        return Object.assign(
          {
            ok: true,
            slot,
            limit: CHAT_MEMORY_LIMITS.referenceTextMax,
            imagesCount: curRef.images.length,
            imageNames: curRef.images.map((im) => im.name || 'image').slice(0, 8)
          },
          sliceSlotTextForRead(curRef.text, args.offset, args.limit)
        );
      }
      if (action === 'route_blocks') {
        return executeMasterRouteBlocks(args.routes_json, targetChat, capturedPersonaIdx);
      }
      const res = applyTextOp(curRef.text, CHAT_MEMORY_LIMITS.referenceTextMax);
      if (!res.ok) return res;
      const nextRef = normalizeChatReference({ text: res.next, images: curRef.images });
      targetChat.reference = nextRef;
      targetChat.updatedAt = Date.now();
      persistChat(targetChat);
      rebuildHistoryCatalog();
      bus.emit('chat:props-changed', { chatId: targetChat.id });
      showToast('Reference updated');
      const nextTxt = nextRef ? nextRef.text : '';
      return { ok: true, mutated: true, slot, chars: nextTxt.length, approx_tokens: estimateApproxTokens(nextTxt) };
    }

    if (slot === 'anchor') {
      const curAnchor = normalizeChatAnchor(targetChat.anchor);
      if (action === 'read') {
        return Object.assign({ ok: true, slot, limit: CHAT_MEMORY_LIMITS.anchorMax }, sliceSlotTextForRead(curAnchor, args.offset, args.limit));
      }
      if (action === 'route_blocks' && isMaster) {
        return executeMasterRouteBlocks(args.routes_json, targetChat, capturedPersonaIdx);
      }
      const res = applyTextOp(curAnchor, CHAT_MEMORY_LIMITS.anchorMax);
      if (!res.ok) return res;
      targetChat.anchor = normalizeChatAnchor(res.next) || undefined;
      targetChat.updatedAt = Date.now();
      persistChat(targetChat);
      rebuildHistoryCatalog();
      bus.emit('chat:props-changed', { chatId: targetChat.id });
      showToast('Anchor updated');
      const nextA = targetChat.anchor || '';
      return { ok: true, mutated: true, slot, chars: nextA.length, approx_tokens: estimateApproxTokens(nextA), limit: CHAT_MEMORY_LIMITS.anchorMax };
    }

    if (slot === 'working_doc') {
      const curWd = normalizeChatWorkingDoc(targetChat.workingDoc) || { text: '', undo: [], updatedAt: 0 };
      if (action === 'read') {
        return Object.assign(
          {
            ok: true,
            slot,
            limit: CHAT_MEMORY_LIMITS.workingDocMax,
            undoCount: curWd.undo.length
          },
          sliceSlotTextForRead(curWd.text, args.offset, args.limit)
        );
      }
      if (action === 'undo') {
        const resUndo = undoWorkingDoc(targetChat.id);
        return resUndo.ok
          ? { ok: true, mutated: true, slot, chars: resUndo.chars, undoCount: resUndo.undoCount }
          : { ok: false, error: resUndo.error || 'Nothing to undo.' };
      }
      if (action === 'freeze_to_ref') {
        if (!isMaster) return { ok: false, denied: true, error: 'freeze_to_ref requires Master Mode.' };
        const resFrz = freezeWorkingDocToRef(targetChat.id);
        return resFrz.ok
          ? { ok: true, mutated: true, slot, movedChars: resFrz.movedChars }
          : { ok: false, error: resFrz.error || 'Working Doc is empty.' };
      }
      const res = applyTextOp(curWd.text, CHAT_MEMORY_LIMITS.workingDocMax);
      if (!res.ok) return res;
      const nextUndo = curWd.undo.slice();
      if (curWd.text && curWd.text !== res.next) {
        nextUndo.push(curWd.text);
        while (nextUndo.length > CHAT_MEMORY_LIMITS.workingDocUndoMax) nextUndo.shift();
      }
      targetChat.workingDoc = normalizeChatWorkingDoc({ text: res.next, undo: nextUndo, updatedAt: Date.now() });
      targetChat.updatedAt = Date.now();
      persistChat(targetChat);
      rebuildHistoryCatalog();
      bus.emit('chat:props-changed', { chatId: targetChat.id });
      showToast('Working Doc updated');
      const nextW = targetChat.workingDoc ? targetChat.workingDoc.text : '';
      return {
        ok: true,
        mutated: true,
        slot,
        chars: nextW.length,
        approx_tokens: estimateApproxTokens(nextW),
        undoCount: targetChat.workingDoc ? targetChat.workingDoc.undo.length : 0
      };
    }

    if (slot === 'directives') {
      const dirs = normalizeChatDirectives(targetChat.directives);
      if (action === 'read') {
        const usedChars = getChatDirectivesCharCount(dirs);
        return {
          ok: true,
          slot,
          usedChars,
          approx_tokens: dirs.reduce((acc, d) => acc + estimateApproxTokens(d.text), 0),
          limitChars: CHAT_MEMORY_LIMITS.directivesMaxChars,
          items: dirs
        };
      }
      if (action === 'clear') {
        delete targetChat.directives;
        targetChat.updatedAt = Date.now();
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        showToast('Directives cleared');
        return { ok: true, mutated: true, slot, usedChars: 0, count: 0 };
      }
      if (action === 'remove') {
        const targetId = String(args.id || '').trim();
        const nextDirs = dirs.filter((d) => d.id !== targetId);
        if (nextDirs.length === dirs.length) {
          return { ok: false, error: `Directive "${targetId}" not found.` };
        }
        targetChat.directives = nextDirs.length > 0 ? nextDirs : undefined;
        targetChat.updatedAt = Date.now();
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        return { ok: true, mutated: true, slot, count: nextDirs.length, usedChars: getChatDirectivesCharCount(nextDirs) };
      }
      if (action === 'replace') {
        const targetId = String(args.id || '').trim();
        const text = sanitizeTextForLlmHistory(String(args.content || '')).trim();
        if (!text) return { ok: false, error: 'Empty content.' };
        const idx = dirs.findIndex((d) => d.id === targetId);
        if (idx === -1) return { ok: false, error: `Directive "${targetId}" not found.` };
        dirs[idx] = { id: dirs[idx].id, kind: args.kind === 'example' ? 'example' : dirs[idx].kind, text };
        targetChat.directives = normalizeChatDirectives(dirs);
        targetChat.updatedAt = Date.now();
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        return { ok: true, mutated: true, slot, id: targetId, usedChars: getChatDirectivesCharCount(targetChat.directives), limitChars: CHAT_MEMORY_LIMITS.directivesMaxChars };
      }
      if (action === 'pin_exchange') {
        const turnsAgo = Math.max(1, Math.min(10, Math.round(Number(args.turns_ago) || 1)));
        const msgs = (targetChat.messages || []).filter((m) => m && !m.isError && m.kind !== 'master' && m.kind !== 'note');
        const pairs = [];
        for (let i = 0; i < msgs.length - 1; i++) {
          if (msgs[i].role === 'user' && msgs[i + 1].role === 'assistant' && msgs[i + 1].plainText) {
            const uTxt = extractStrictPlainText(msgs[i].text).trim();
            const aTxt = stripTtsTagsOutsideCode(stripControlDirectives(stripAttControlTags(extractStrictPlainText(msgs[i + 1].plainText), false), false), false).trim();
            if (uTxt && aTxt) {
              pairs.push(`User: ${uTxt.slice(0, 400)}\nAssistant: ${aTxt.slice(0, 900)}`);
            }
          }
        }
        const picked = pairs[pairs.length - turnsAgo];
        if (!picked) {
          return { ok: false, error: 'No completed user+assistant exchange found to pin.' };
        }
        const remBudget = CHAT_MEMORY_LIMITS.directivesMaxChars - getChatDirectivesCharCount(dirs);
        if (remBudget < 60) {
          return { ok: false, error: `Directives limit reached (${getChatDirectivesCharCount(dirs)}/${CHAT_MEMORY_LIMITS.directivesMaxChars} chars). Remove an item first.` };
        }
        const nextId = `ex-${Date.now().toString(36).slice(-4)}`;
        dirs.push({ id: nextId, kind: 'example', text: picked.slice(0, remBudget) });
        targetChat.directives = normalizeChatDirectives(dirs);
        targetChat.updatedAt = Date.now();
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        showToast('Exchange pinned to Directives');
        return { ok: true, mutated: true, slot, id: nextId, usedChars: getChatDirectivesCharCount(targetChat.directives), limitChars: CHAT_MEMORY_LIMITS.directivesMaxChars };
      }
      if (action === 'add' || action === 'append' || action === 'overwrite') {
        const text = sanitizeTextForLlmHistory(String(args.content || '')).trim();
        if (!text) return { ok: false, error: 'Empty directive content.' };
        const baseList = action === 'overwrite' ? [] : dirs;
        const remBudget = CHAT_MEMORY_LIMITS.directivesMaxChars - getChatDirectivesCharCount(baseList);
        if (remBudget < 20) {
          return { ok: false, error: `Directives limit reached (${getChatDirectivesCharCount(baseList)}/${CHAT_MEMORY_LIMITS.directivesMaxChars} chars). Remove or replace an item first.` };
        }
        const nextId = `d-${baseList.length + 1}-${Date.now().toString(36).slice(-3)}`;
        baseList.push({ id: nextId, kind: args.kind === 'example' ? 'example' : 'rule', text: text.slice(0, remBudget) });
        targetChat.directives = normalizeChatDirectives(baseList);
        targetChat.updatedAt = Date.now();
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        showToast('Directive pinned');
        return { ok: true, mutated: true, slot, id: nextId, usedChars: getChatDirectivesCharCount(targetChat.directives), limitChars: CHAT_MEMORY_LIMITS.directivesMaxChars };
      }
      return { ok: false, error: `Unsupported action "${action}" for directives.` };
    }

    if (slot === 'summary') {
      const curSum = normalizeChatSummary(targetChat.summary);
      const eps = curSum && Array.isArray(curSum.episodes) ? curSum.episodes : [];
      const resolveEpIdx = (rawId) => {
        const key = String(rawId || '').trim();
        if (!key) return -1;
        const byId = eps.findIndex((e) => e && e.id === key);
        if (byId !== -1) return byId;
        const num = Number(key);
        if (Number.isInteger(num) && num >= 1 && num <= eps.length) return num - 1;
        return -1;
      };

      if (action === 'read') {
        const rawId = args.id !== undefined ? String(args.id).trim() : '';
        if (!rawId) {
          const totalChars = eps.reduce((acc, e) => acc + (e && e.text ? e.text.length : 0), 0);
          const totalTok = eps.reduce((acc, e) => acc + estimateApproxTokens(e && e.text ? e.text : ''), 0);
          return {
            ok: true,
            slot,
            total_episodes: eps.length,
            total_chars: totalChars,
            approx_tokens: totalTok,
            episodes: eps.map((ep, idx) => ({
              id: ep.id,
              index: idx + 1,
              chars: ep.text.length,
              approx_tokens: estimateApproxTokens(ep.text),
              preview: makeShortTextPreview(ep.text, 120)
            }))
          };
        }
        const epIdx = resolveEpIdx(rawId);
        if (epIdx === -1) return { ok: false, error: `Summary episode "${rawId}" not found.` };
        const ep = eps[epIdx];
        return Object.assign(
          { ok: true, slot, id: ep.id, index: epIdx + 1, total_episodes: eps.length },
          sliceSlotTextForRead(ep.text, args.offset, args.limit)
        );
      }

      if (action === 'clear') {
        resetChatSummary(targetChat.id);
        showToast('Summary cleared');
        return { ok: true, mutated: true, slot, total_episodes: 0 };
      }

      if (action === 'replace') {
        const epIdx = resolveEpIdx(args.id);
        if (epIdx === -1) return { ok: false, error: `Summary episode "${args.id || ''}" not found.` };
        const text = sanitizeTextForLlmHistory(String(args.content || '')).trim().slice(0, 8000);
        if (!text) return { ok: false, error: 'Empty episode content.' };
        curSum.episodes[epIdx].text = text;
        curSum.updatedAt = Date.now();
        targetChat.summary = curSum;
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        showToast(`Episode ${epIdx + 1} updated`);
        return { ok: true, mutated: true, slot, id: curSum.episodes[epIdx].id, index: epIdx + 1, chars: text.length, approx_tokens: estimateApproxTokens(text) };
      }

      if (action === 'remove') {
        const epIdx = resolveEpIdx(args.id);
        if (epIdx === -1) return { ok: false, error: `Summary episode "${args.id || ''}" not found.` };
        const nextEps = eps.filter((_, i) => i !== epIdx);
        if (nextEps.length === 0) {
          targetChat.summary = null;
        } else {
          targetChat.summary = {
            version: 2,
            uptoMsgId: nextEps[nextEps.length - 1].uptoMsgId,
            sourceChars: nextEps.reduce((acc, e) => acc + (Number(e.sourceChars) || 0), 0),
            updatedAt: Date.now(),
            episodes: nextEps
          };
        }
        persistChat(targetChat);
        bus.emit('chat:props-changed', { chatId: targetChat.id });
        showToast('Summary episode removed');
        return { ok: true, mutated: true, slot, total_episodes: nextEps.length };
      }

      return { ok: false, error: `Unsupported action "${action}" for summary. Use read, replace, remove, or clear.` };
    }

    return { ok: false, error: `Unknown memory slot: ${slot}` };
  }

  function executeMasterRouteBlocks(routesJsonRaw, chat, capturedPersonaIdx) {
    if (!APP.lore || typeof APP.lore.sliceRawTextIntoBlocks !== 'function') {
      return { ok: false, error: 'Block slicer unavailable.' };
    }
    let routes = null;
    try {
      routes = typeof routesJsonRaw === 'string' ? JSON.parse(routesJsonRaw) : routesJsonRaw;
    } catch (_) {
      return { ok: false, error: 'Invalid routes_json.' };
    }
    if (!routes || typeof routes !== 'object') {
      return { ok: false, error: 'routes_json must be an object mapping slot names to block ID arrays.' };
    }

    // Find latest substantial user message in chat to slice verbatim
    const msgs = Array.isArray(chat.messages) ? chat.messages : [];
    let sourceText = '';
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === 'user' && typeof m.text === 'string' && m.text.trim().length >= 80) {
        sourceText = m.text;
        break;
      }
    }
    if (!sourceText) {
      return { ok: false, error: 'No source text found in recent user messages to route.' };
    }

    const blocks = APP.lore.sliceRawTextIntoBlocks(sourceText, 900);
    const blockMap = new Map(blocks.map((b) => [b.id, b.text]));
    const applied = {};

    const collectText = (ids) => {
      if (!Array.isArray(ids)) return '';
      const out = [];
      ids.forEach((id) => {
        const key = String(id || '').trim().toUpperCase();
        if (blockMap.has(key)) out.push(blockMap.get(key));
      });
      return out.join('\n\n').trim();
    };

    if (routes.persona_instructions) {
      const t = collectText(routes.persona_instructions);
      const pSaved = state.personas && state.personas[capturedPersonaIdx];
      if (t && pSaved) {
        pSaved.instructions = t.slice(0, 24000);
        if (state.personaDraft) state.personaDraft.instructions = pSaved.instructions;
        applied.persona_instructions = pSaved.instructions.length;
        if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
        persistSettings(true);
      }
    }
    if (routes.reference) {
      const t = collectText(routes.reference);
      if (t) {
        const curRef = normalizeChatReference(chat.reference) || { text: '', images: [] };
        chat.reference = normalizeChatReference({ text: t, images: curRef.images });
        applied.reference = chat.reference ? chat.reference.text.length : 0;
      }
    }
    if (routes.anchor) {
      const t = collectText(routes.anchor);
      if (t) {
        chat.anchor = normalizeChatAnchor(t) || undefined;
        applied.anchor = (chat.anchor || '').length;
      }
    }
    if (routes.working_doc) {
      const t = collectText(routes.working_doc);
      if (t) {
        chat.workingDoc = normalizeChatWorkingDoc({ text: t, undo: [], updatedAt: Date.now() });
        applied.working_doc = chat.workingDoc ? chat.workingDoc.text.length : 0;
      }
    }
    if (routes.directives) {
      const t = collectText(routes.directives);
      if (t) {
        chat.directives = normalizeChatDirectives([{ id: 'd-1', kind: 'rule', text: t }]);
        applied.directives = getChatDirectivesCharCount(chat.directives);
      }
    }

    chat.updatedAt = Date.now();
    persistChat(chat);
    rebuildHistoryCatalog();
    bus.emit('chat:props-changed', { chatId: chat.id });
    showToast('Blocks routed to memory slots');
    return { ok: true, mutated: true, totalSourceBlocks: blocks.length, applied };
  }

  function serializePersonaSectionForLlm(target, section = 'base', field = '', offset = 0, limit = 6000) {
    const pObj = target.isSelf && state.personaDraft ? state.personaDraft : target.persona;
    const sec = String(section || 'base').toLowerCase().trim();
    const lv = typeof pObj.linkedVoice === 'string' && pObj.linkedVoice.trim()
      ? getVoicePresetDisplayName(resolveVoicePresetKey(pObj.linkedVoice) || pObj.linkedVoice)
      : '';
    const instr = String(pObj.instructions || '');
    const hardRules = String(pObj.hardRules || '');
    const hardRulesCap = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
    const header = {
      ok: true,
      name: getPersonaDisplayNameByIndex(target.idx),
      is_active: Boolean(target.isSelf),
      section: sec
    };

    if (sec === 'instructions') {
      return Object.assign(
        header,
        { limit: 24000, hard_rules: hardRules, hard_rules_limit: hardRulesCap },
        sliceSlotTextForRead(instr, offset, limit)
      );
    }

    if (sec === 'access') {
      return Object.assign(header, {
        ai_history_access: normalizeAiHistoryAccess(pObj.aiHistoryAccess),
        ai_persona_access: normalizeAiPersonaAccess(pObj.aiPersonaAccess),
        char_card_enabled: pObj.charCardEnabled !== false,
        master_mode: Boolean(pObj.masterMode),
        lock_model: (typeof pObj.lockModel === 'string' ? pObj.lockModel : '') || null,
        lock_reasoning: normalizeLockReasoning(pObj.lockReasoning) || null,
        linked_voice: lv || null,
        tts_speech_mode: normalizeTtsSpeechMode(pObj.ttsSpeechMode)
      });
    }

    if (sec === 'card') {
      const f = String(field || '').toLowerCase().trim();
      const charName = (pObj.cardMeta && typeof pObj.cardMeta.charName === 'string') ? pObj.cardMeta.charName : '';
      const uName = typeof pObj.userName === 'string' ? pObj.userName : '';
      const uBio = typeof pObj.userBio === 'string' ? pObj.userBio : '';
      if (f === 'lore') return Object.assign(header, { field: f }, sliceSlotTextForRead(pObj.lore || '', offset, limit));
      if (f === 'scenario') return Object.assign(header, { field: f }, sliceSlotTextForRead(pObj.scenario || '', offset, limit));
      if (f === 'first_mes') return Object.assign(header, { field: f }, sliceSlotTextForRead(pObj.firstMes || '', offset, limit));
      if (f === 'mes_example') return Object.assign(header, { field: f }, sliceSlotTextForRead(pObj.mesExample || '', offset, limit));
      if (f === 'post_history') return Object.assign(header, { field: f }, sliceSlotTextForRead(pObj.postHistoryInstructions || '', offset, limit));
      if (f === 'user_profile') return Object.assign(header, { field: f, user_name: uName, user_bio: uBio });

      const stat = (val) => {
        const s = String(val || '');
        return { chars: s.length, approx_tokens: estimateApproxTokens(s), preview: makeShortTextPreview(s, 80) };
      };
      return Object.assign(header, {
        char_card_enabled: pObj.charCardEnabled !== false,
        char_name: charName || null,
        lore_enabled: pObj.loreEnabled !== false,
        user_name: uName || null,
        user_bio: makeShortTextPreview(uBio, 90) || null,
        fields: {
          lore: stat(pObj.lore),
          scenario: stat(pObj.scenario),
          first_mes: stat(pObj.firstMes),
          mes_example: stat(pObj.mesExample),
          post_history: stat(pObj.postHistoryInstructions)
        }
      });
    }

    // Default 'base': lightweight overview without dumping giant instructions/lore
    return Object.assign(header, {
      linked_voice: lv || null,
      tts_speech_mode: normalizeTtsSpeechMode(pObj.ttsSpeechMode),
      char_card_enabled: pObj.charCardEnabled !== false,
      master_mode: Boolean(pObj.masterMode),
      instructions_chars: instr.length,
      instructions_approx_tokens: estimateApproxTokens(instr),
      instructions_preview: makeShortTextPreview(instr, 140),
      hard_rules_chars: hardRules.length,
      hard_rules_limit: hardRulesCap,
      hard_rules_preview: makeShortTextPreview(hardRules, 100),
      card_chars: {
        lore: String(pObj.lore || '').length,
        scenario: String(pObj.scenario || '').length,
        first_mes: String(pObj.firstMes || '').length,
        mes_example: String(pObj.mesExample || '').length,
        post_history: String(pObj.postHistoryInstructions || '').length
      }
    });
  }

  function applyExtendedMasterPersonaPatch(targetIdx, isSelf, patch) {
    const pSaved = state.personas && state.personas[targetIdx];
    if (!pSaved || !patch || typeof patch !== 'object') return [];
    const pDraft = isSelf && state.personaDraft ? state.personaDraft : null;
    const changed = [];
    const setBoth = (prop, val, label) => {
      pSaved[prop] = val;
      if (pDraft) pDraft[prop] = val;
      changed.push(label);
    };

    if (typeof patch.char_card_enabled === 'boolean') setBoth('charCardEnabled', patch.char_card_enabled, `char_card=${patch.char_card_enabled ? 'on' : 'off'}`);
    if (typeof patch.master_mode === 'boolean') setBoth('masterMode', patch.master_mode, `master_mode=${patch.master_mode ? 'on' : 'off'}`);
    if (typeof patch.lore_enabled === 'boolean') setBoth('loreEnabled', patch.lore_enabled, `lore_enabled=${patch.lore_enabled ? 'on' : 'off'}`);
    if (typeof patch.ai_history_access === 'string') setBoth('aiHistoryAccess', normalizeAiHistoryAccess(patch.ai_history_access), `history_access=${normalizeAiHistoryAccess(patch.ai_history_access)}`);
    if (typeof patch.ai_persona_access === 'string') setBoth('aiPersonaAccess', normalizeAiPersonaAccess(patch.ai_persona_access), `persona_access=${normalizeAiPersonaAccess(patch.ai_persona_access)}`);
    if (typeof patch.char_name === 'string') {
      const cn = patch.char_name.replace(/[\r\n]+/g, ' ').trim().slice(0, 64);
      pSaved.cardMeta = Object.assign({}, pSaved.cardMeta, { charName: cn });
      if (pDraft) pDraft.cardMeta = Object.assign({}, pDraft.cardMeta, { charName: cn });
      changed.push('char_name');
    }
    if (typeof patch.hard_rules === 'string') {
      const hrCap = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
      setBoth('hardRules', patch.hard_rules.replace(/\r\n/g, '\n').slice(0, hrCap), 'hard_rules');
    }
    if (typeof patch.lore === 'string') setBoth('lore', patch.lore.replace(/\r\n/g, '\n').slice(0, 60000), 'lore');
    if (typeof patch.scenario === 'string') setBoth('scenario', patch.scenario.replace(/\r\n/g, '\n').slice(0, 8000), 'scenario');
    if (typeof patch.first_mes === 'string') setBoth('firstMes', patch.first_mes.replace(/\r\n/g, '\n').slice(0, 8000), 'first_mes');
    if (typeof patch.mes_example === 'string') setBoth('mesExample', patch.mes_example.replace(/\r\n/g, '\n').slice(0, 12000), 'mes_example');
    if (typeof patch.post_history_instructions === 'string') setBoth('postHistoryInstructions', patch.post_history_instructions.replace(/\r\n/g, '\n').slice(0, 6000), 'post_history');
    if (typeof patch.user_name === 'string') setBoth('userName', patch.user_name.replace(/[\r\n]+/g, ' ').trim().slice(0, 64), 'user_name');
    if (typeof patch.user_bio === 'string') setBoth('userBio', patch.user_bio.replace(/\r\n/g, '\n').trim().slice(0, 2000), 'user_bio');
    if (typeof patch.lock_reasoning === 'string') setBoth('lockReasoning', normalizeLockReasoning(patch.lock_reasoning), `lock_reasoning=${normalizeLockReasoning(patch.lock_reasoning) || 'none'}`);
    return changed;
  }

  function executeUnifiedPersonaToolCall(tc, effPersonaAccess, capturedPersonaIdx, isMaster) {
    const args = parseToolArgumentsSafe(tc && tc.arguments) || {};
    const action = String(args.action || '').toLowerCase().trim();
    if (!action) {
      return { ok: false, error: 'Missing required "action" parameter for persona_tool (use list, read, create, update, or delete). If unsure what to change, ask the user.' };
    }
    const patch = extractUnifiedPatch(args, ['action', 'persona', 'section', 'field', 'offset', 'limit', 'patch_json', 'patch']);

    if (action === 'list') {
      return executePersonaReadToolCall({ name: 'list_personas', arguments: JSON.stringify(args) }, isMaster ? effPersonaAccess : (effPersonaAccess === 'off' ? 'off' : 'read'), capturedPersonaIdx);
    }
    if (action === 'read') {
      if (isMaster) {
        if (normalizeAiPersonaAccess(effPersonaAccess) === 'off') {
          return { ok: false, denied: true, error: 'Access to other personas is disabled in Persona Settings.' };
        }
        const target = resolvePersonaTargetForTool(args.persona || 'self', capturedPersonaIdx);
        if (!target.ok || !target.persona) return { ok: false, error: target.error || 'Persona not found.' };
        return serializePersonaSectionForLlm(target, args.section || 'base', args.field || '', args.offset, args.limit);
      }
      return executePersonaReadToolCall({ name: 'read_persona', arguments: JSON.stringify({ persona: args.persona || 'self' }) }, effPersonaAccess === 'off' ? 'off' : 'read', capturedPersonaIdx);
    }
    if (!isMaster) {
      return { ok: false, denied: true, error: 'Modifying personas requires a Master Mode persona.' };
    }
    const mergedArgs = Object.assign({}, patch, { persona: args.persona || patch.persona || 'self' });
    if (action === 'create') {
      const res = executePersonaWriteToolCall({ name: 'create_persona', arguments: JSON.stringify(mergedArgs) }, effPersonaAccess, capturedPersonaIdx);
      if (res && res.ok && typeof res.index === 'number' && state.personas[res.index]) {
        const ext = applyExtendedMasterPersonaPatch(res.index, res.index === state.activePersonaIndex, patch);
        if (ext.length > 0) {
          if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
          persistSettings(true);
        }
      }
      return res;
    }
    if (action === 'update') {
      const target = resolvePersonaTargetForTool(mergedArgs.persona, capturedPersonaIdx);
      let extraChanged = [];
      if (target && target.ok && state.personas[target.idx]) {
        extraChanged = applyExtendedMasterPersonaPatch(target.idx, target.isSelf, patch);
      }
      const res = executePersonaWriteToolCall({ name: 'update_persona', arguments: JSON.stringify(mergedArgs) }, effPersonaAccess, capturedPersonaIdx);
      if (extraChanged.length > 0) {
        if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
        persistSettings(true);
        if (res && res.ok && Array.isArray(res.changed)) {
          res.changed = res.changed.concat(extraChanged);
          return res;
        }
        if (!res.ok && res.error && res.error.includes('No valid persona fields')) {
          showToast(`Updated persona: ${getPersonaDisplayNameByIndex(target.idx)}`);
          return { ok: true, mutated: true, persona: getPersonaDisplayNameByIndex(target.idx), changed: extraChanged };
        }
      }
      return res;
    }
    if (action === 'delete') {
      return executePersonaWriteToolCall({ name: 'delete_persona', arguments: JSON.stringify({ persona: args.persona }) }, effPersonaAccess, capturedPersonaIdx);
    }
    return { ok: false, error: `Unknown persona_tool action: ${action}` };
  }

  function executeUnifiedVoiceToolCall(tc, effPersonaAccess, capturedPersonaIdx, isMaster) {
    if (!isMaster) {
      return { ok: false, denied: true, error: 'Voice settings management requires a Master Mode persona.' };
    }
    if (normalizeAiPersonaAccess(effPersonaAccess) !== 'read_write') {
      return { ok: false, denied: true, error: 'Requires Write and read access in Persona Settings -> Access to other personas.' };
    }
    const args = parseToolArgumentsSafe(tc && tc.arguments) || {};
    const action = String(args.action || '').toLowerCase().trim();
    if (!action) {
      return { ok: false, error: 'Missing required "action" parameter for voice_tool (use list, read, create, update, or delete). If unsure what to adjust, ask the user.' };
    }
    const section = String(args.section || 'base').toLowerCase().trim();
    const patch = extractUnifiedPatch(args, ['action', 'voice_preset', 'persona', 'section', 'patch_json', 'patch']);

    if (action === 'list') {
      return {
        ok: true,
        active_voice_preset: getVoicePresetDisplayName(state.activeVoicePreset),
        voice_presets: Object.keys(state.voicePresets || {}).map((k) => ({
          name: getVoicePresetDisplayName(k),
          is_active: k === state.activeVoicePreset,
          tts_id: inferPresetTtsId(state.voicePresets[k], state.ttsId)
        }))
      };
    }
    if (action === 'read') {
      const vTarget = resolveVoicePresetTargetForTool({ voice_preset: args.voice_preset, persona: args.persona }, capturedPersonaIdx);
      if (!vTarget.ok) return { ok: false, error: vTarget.error };
      return {
        ok: true,
        voice_preset: serializeVoicePresetSectionForLlm(vTarget.key, vTarget.isActive, section)
      };
    }
    if (action === 'create') {
      const merged = Object.assign({}, patch);
      if (!merged.name && args.voice_preset) merged.name = args.voice_preset;
      return executePersonaWriteToolCall({ name: 'create_voice_preset', arguments: JSON.stringify(merged) }, effPersonaAccess, capturedPersonaIdx);
    }
    if (action === 'delete') {
      return executePersonaWriteToolCall({ name: 'delete_voice_preset', arguments: JSON.stringify({ voice_preset: args.voice_preset || patch.voice_preset }) }, effPersonaAccess, capturedPersonaIdx);
    }
    if (action === 'update') {
      const merged = Object.assign({}, patch, {
        voice_preset: args.voice_preset || patch.voice_preset,
        persona: args.persona || patch.persona
      });
      const res = executePersonaWriteToolCall({ name: 'update_voice_preset', arguments: JSON.stringify(merged) }, effPersonaAccess, capturedPersonaIdx);
      if (res && res.ok) {
        // Strip heavy full dump — return only the compact diff
        delete res.current;
      }
      return res;
    }
    return { ok: false, error: `Unknown voice_tool action: ${action}` };
  }

  function forkChatFromAnchor(chatId, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const srcChat = (state.chats || []).find((c) => c && c.id === chatId);
    if (!srcChat) return null;
    const baseTitle = (srcChat.title || 'Chat').replace(/\s*\(fork(?:\s+\d+)?\)$/i, '').trim();
    const newTitle = (typeof o.title === 'string' && o.title.trim()) ? o.title.trim().slice(0, 80) : `${baseTitle} (fork)`;
    const forkChat = createNewChatObject({
      title: newTitle,
      folderId: srcChat.folderId || null,
      color: srcChat.color || null,
      anchor: normalizeChatAnchor(srcChat.anchor) || undefined,
      reference: o.includeReference ? normalizeChatReference(srcChat.reference) : undefined,
      directives: o.includeDirectives ? normalizeChatDirectives(srcChat.directives) : undefined,
      forkedFrom: srcChat.id,
      messages: []
    });
    state.chats.unshift(forkChat);
    sortChatsPinnedFirst();
    persistChat(forkChat);
    rebuildHistoryCatalog();
    if (APP.history && typeof APP.history.renderChatList === 'function') {
      APP.history.renderChatList();
    }
    return forkChat;
  }

  function undoWorkingDoc(chatId) {
    const chat = (state.chats || []).find((c) => c && c.id === chatId);
    if (!chat) return { ok: false, error: 'Chat not found.' };
    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    if (!wd || !Array.isArray(wd.undo) || wd.undo.length === 0) {
      return { ok: false, error: 'No undo history.' };
    }
    const prev = wd.undo.pop();
    chat.workingDoc = normalizeChatWorkingDoc({ text: prev, undo: wd.undo, updatedAt: Date.now() });
    chat.updatedAt = Date.now();
    persistChat(chat);
    bus.emit('chat:props-changed', { chatId: chat.id });
    return { ok: true, chars: chat.workingDoc ? chat.workingDoc.text.length : 0, undoCount: chat.workingDoc ? chat.workingDoc.undo.length : 0 };
  }

  function freezeWorkingDocToRef(chatId) {
    const chat = (state.chats || []).find((c) => c && c.id === chatId);
    if (!chat) return { ok: false, error: 'Chat not found.' };
    const wd = normalizeChatWorkingDoc(chat.workingDoc);
    if (!wd || !wd.text) return { ok: false, error: 'Working Doc is empty.' };
    const curRef = normalizeChatReference(chat.reference) || { text: '', images: [] };
    const mergedRefText = curRef.text ? `${curRef.text}\n\n---\n\n${wd.text}` : wd.text;
    const movedChars = wd.text.length;
    chat.reference = normalizeChatReference({ text: mergedRefText, images: curRef.images });
    const nextUndo = wd.undo.slice();
    nextUndo.push(wd.text);
    while (nextUndo.length > CHAT_MEMORY_LIMITS.workingDocUndoMax) nextUndo.shift();
    chat.workingDoc = normalizeChatWorkingDoc({ text: '', undo: nextUndo, updatedAt: Date.now() });
    chat.updatedAt = Date.now();
    persistChat(chat);
    rebuildHistoryCatalog();
    bus.emit('chat:props-changed', { chatId: chat.id });
    return { ok: true, movedChars };
  }

  function resetChatSummary(chatId) {
    const chat = (state.chats || []).find((c) => c && c.id === chatId);
    if (!chat) return false;
    chat.summary = null;
    persistChat(chat);
    bus.emit('chat:props-changed', { chatId: chat.id });
    return true;
  }

  function executePersonaReadToolCall(tc, effPersonaAccess, capturedPersonaIdx) {
    const fnName = tc && tc.name ? String(tc.name).trim() : '';
    const access = normalizeAiPersonaAccess(effPersonaAccess);
    if (access === 'off') {
      return {
        ok: false,
        denied: true,
        error: 'Access to other personas is disabled in Persona Settings -> Access to other personas.'
      };
    }

    const args = parseToolArgumentsSafe(tc.arguments) || {};
    const list = Array.isArray(state.personas) ? state.personas : [];

    if (fnName === 'list_personas') {
      const items = list.map((p, idx) => {
        const src = (idx === capturedPersonaIdx && state.personaDraft) ? state.personaDraft : p;
        const rawInstr = String((src && src.instructions) || '').replace(/\s+/g, ' ').trim();
        const brief = rawInstr ? (rawInstr.length > 90 ? rawInstr.slice(0, 89).trimEnd() + '…' : rawInstr) : '(empty)';
        const entry = {
          name: getPersonaDisplayNameByIndex(idx),
          is_active: idx === capturedPersonaIdx,
          brief
        };
        if (access === 'read_write') {
          const lv = src && typeof src.linkedVoice === 'string' && src.linkedVoice.trim()
            ? getVoicePresetDisplayName(resolveVoicePresetKey(src.linkedVoice) || src.linkedVoice)
            : '';
          entry.linked_voice = lv || null;
          entry.tts_speech_mode = normalizeTtsSpeechMode(src && src.ttsSpeechMode);
        }
        return entry;
      });
      const res = {
        ok: true,
        access,
        active_persona: getPersonaDisplayNameByIndex(capturedPersonaIdx),
        personas: items
      };
      if (access === 'read_write') {
        res.active_voice_preset = getVoicePresetDisplayName(state.activeVoicePreset);
        res.voice_presets = Object.keys(state.voicePresets || {}).map((k) => ({
          name: getVoicePresetDisplayName(k),
          is_active: k === state.activeVoicePreset,
          tts_id: inferPresetTtsId(state.voicePresets[k], state.ttsId)
        }));
      }
      return res;
    }

    if (fnName === 'read_persona') {
      const target = resolvePersonaTargetForTool(args.persona, capturedPersonaIdx);
      if (!target.ok || !target.persona) {
        return { ok: false, error: target.error || 'Persona not found.' };
      }
      const pObj = target.isSelf && state.personaDraft ? state.personaDraft : target.persona;
      const out = {
        ok: true,
        name: getPersonaDisplayNameByIndex(target.idx),
        is_active: target.isSelf,
        instructions: String(pObj.instructions || '').slice(0, 12000)
      };
      if (typeof pObj.hardRules === 'string' && pObj.hardRules.trim()) {
        out.hard_rules = pObj.hardRules.trim();
      }
      if (access === 'read_write') {
        const lv = typeof pObj.linkedVoice === 'string' && pObj.linkedVoice.trim()
          ? getVoicePresetDisplayName(resolveVoicePresetKey(pObj.linkedVoice) || pObj.linkedVoice)
          : '';
        out.linked_voice = lv || null;
        out.tts_speech_mode = normalizeTtsSpeechMode(pObj.ttsSpeechMode);
      }
      return out;
    }

    if (fnName === 'read_voice_preset') {
      if (access !== 'read_write') {
        return {
          ok: false,
          denied: true,
          error: 'Reading voice parameters requires Write and read access in Persona Settings -> Access to other personas.'
        };
      }
      const vTarget = resolveVoicePresetTargetForTool(args, capturedPersonaIdx);
      if (!vTarget.ok) return { ok: false, error: vTarget.error };
      return {
        ok: true,
        voice_preset: serializeVoicePresetForLlm(vTarget.key, vTarget.isActive)
      };
    }

    return { ok: false, error: `Unknown persona read tool: ${fnName}` };
  }

  function makeUniqueVoicePresetName(baseName, excludeKey = '') {
    const presets = state.voicePresets && typeof state.voicePresets === 'object' ? state.voicePresets : {};
    const keys = Object.keys(presets);
    const taken = new Set();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === excludeKey) continue;
      taken.add(getVoicePresetDisplayName(k).toLowerCase());
    }
    const clean = String(baseName || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 48) || `Voice ${keys.length + 1}`;
    if (!taken.has(clean.toLowerCase())) return clean;
    const stem = clean.replace(/\s*\(\d+\)$/, '').trim() || clean;
    for (let n = 2; n < 999; n++) {
      const suffix = ` (${n})`;
      const cand = `${stem.slice(0, Math.max(1, 48 - suffix.length)).trim()}${suffix}`;
      if (!taken.has(cand.toLowerCase())) return cand;
    }
    return `${stem.slice(0, 42)} (${Date.now().toString(36).slice(-2)})`;
  }

  function executePersonaWriteToolCall(tc, effPersonaAccess, capturedPersonaIdx) {
    const fnName = tc && tc.name ? String(tc.name).trim() : '';
    const access = normalizeAiPersonaAccess(effPersonaAccess);
    if (access !== 'read_write') {
      return {
        ok: false,
        denied: true,
        error: 'Modifying personas or voice settings requires Write and read access in Persona Settings -> Access to other personas.'
      };
    }

    const args = parseToolArgumentsSafe(tc.arguments);
    if (!args || typeof args !== 'object') {
      return { ok: false, error: `Empty or invalid parameters for ${fnName || 'tool'}. Explain briefly or ask the user to clarify.` };
    }

    if (fnName === 'create_persona') {
      const rawName = String(args.name || '').replace(/[\r\n]+/g, ' ').trim();
      if (!rawName) {
        return { ok: false, error: 'Persona name is required.' };
      }
      const uniqueName = typeof makeUniquePersonaName === 'function'
        ? makeUniquePersonaName(rawName, -1, state.personas, 64)
        : rawName.slice(0, 64);

      let linkedVoiceId = '';
      if (typeof args.linked_voice === 'string' && args.linked_voice.trim() && args.linked_voice.trim().toLowerCase() !== 'none') {
        const rawLv = args.linked_voice.trim();
        const found = typeof findVoicePresetEntry === 'function' ? findVoicePresetEntry(rawLv, state.voicePresets) : null;
        const vKey = found ? found.key : resolveVoicePresetKeyByDirective(rawLv);
        if (!vKey || !state.voicePresets || !state.voicePresets[vKey]) {
          return {
            ok: false,
            error: `Voice preset "${rawLv}" not found. Available: ${Object.keys(state.voicePresets || {}).map((k) => getVoicePresetDisplayName(k)).join(', ')}.`
          };
        }
        linkedVoiceId = (state.voicePresets[vKey] && state.voicePresets[vKey].id) || vKey;
      }

      const newPersona = normalizePersona({
        id: typeof generatePersonaId === 'function' ? generatePersonaId() : `p-${Date.now().toString(36)}`,
        name: uniqueName,
        instructions: typeof args.instructions === 'string' ? args.instructions.replace(/\r\n/g, '\n').slice(0, 24000) : '',
        hardRules: typeof args.hard_rules === 'string'
          ? args.hard_rules.replace(/\r\n/g, '\n').slice(0, (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200)
          : '',
        linkedVoice: linkedVoiceId,
        ttsSpeechMode: typeof args.tts_speech_mode === 'string' ? normalizeTtsSpeechMode(args.tts_speech_mode) : 'all',
        aiHistoryAccess: 'read_write',
        aiPersonaAccess: 'read'
      });

      if (!Array.isArray(state.personas)) state.personas = [];
      state.personas.push(newPersona);
      if (typeof ensureUniquePersonaNames === 'function') ensureUniquePersonaNames(state.personas);
      const newIdx = state.personas.length - 1;
      const finalName = getPersonaDisplayNameByIndex(newIdx);

      let activated = false;
      if (args.activate === true && APP.ui && typeof APP.ui.selectPersona === 'function') {
        APP.ui.selectPersona(newIdx, { source: 'handoff' });
        activated = true;
      }
      if (APP.ui && typeof APP.ui.syncPersona === 'function') {
        APP.ui.syncPersona();
      }
      persistSettings(true);
      showToast(`Created persona: ${finalName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice: activated && Boolean(linkedVoiceId),
        persona: finalName,
        index: newIdx,
        total_personas: state.personas.length,
        activated,
        linked_voice: linkedVoiceId ? getVoicePresetDisplayName(resolveVoicePresetKey(linkedVoiceId) || linkedVoiceId) : null
      };
    }

    if (fnName === 'delete_persona') {
      const list = Array.isArray(state.personas) ? state.personas : [];
      if (list.length <= 1) {
        return { ok: false, error: 'Cannot delete the last remaining persona.' };
      }
      const target = resolvePersonaTargetForTool(args.persona, capturedPersonaIdx);
      if (!target.ok || !target.persona) {
        return { ok: false, error: target.error || 'Persona not found.' };
      }

      const delIdx = target.idx;
      const deletedName = getPersonaDisplayNameByIndex(delIdx);
      const removed = list.splice(delIdx, 1)[0];

      if (removed && removed.id && APP.lore && typeof APP.lore.deleteTree === 'function') {
        try { APP.lore.deleteTree(removed.id); } catch (_) {}
      }

      let affectsActiveVoice = false;
      if (delIdx === state.activePersonaIndex) {
        const nextIdx = Math.max(0, Math.min(list.length - 1, delIdx - 1));
        state.activePersonaIndex = nextIdx;
        if (APP.ui && typeof APP.ui.selectPersona === 'function') {
          APP.ui.selectPersona(nextIdx, { source: 'handoff' });
        } else if (list[nextIdx]) {
          state.personaDraft = normalizePersona(list[nextIdx], list[nextIdx].aiHistoryAccess, list[nextIdx].aiPersonaAccess);
        }
        affectsActiveVoice = true;
      } else if (delIdx < state.activePersonaIndex) {
        state.activePersonaIndex = Math.max(0, state.activePersonaIndex - 1);
      }

      if (APP.ui && typeof APP.ui.syncPersona === 'function') {
        APP.ui.syncPersona();
      }
      persistSettings(true);
      showToast(`Deleted persona: ${deletedName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice,
        deleted_persona: deletedName,
        active_persona: getPersonaDisplayNameByIndex(state.activePersonaIndex),
        total_personas: list.length
      };
    }

    if (fnName === 'create_voice_preset') {
      const rawName = String(args.name || '').replace(/[\r\n]+/g, ' ').trim();
      if (!rawName) {
        return { ok: false, error: 'Voice preset name is required.' };
      }
      if (!state.voicePresets || typeof state.voicePresets !== 'object') state.voicePresets = {};
      ensureVoicePresetsNormalized(state.voicePresets);

      let baseSeed = null;
      if (typeof args.copy_from === 'string' && args.copy_from.trim()) {
        const srcTarget = resolveVoicePresetTargetForTool({ voice_preset: args.copy_from.trim() }, capturedPersonaIdx);
        if (!srcTarget.ok || !srcTarget.preset) {
          return { ok: false, error: srcTarget.error || `Source voice preset "${args.copy_from}" not found.` };
        }
        baseSeed = srcTarget.isActive && state.voiceDraft ? state.voiceDraft : srcTarget.preset;
      } else {
        baseSeed = state.voiceDraft || state.voicePresets[state.activeVoicePreset] || {};
      }

      const uniqueName = makeUniqueVoicePresetName(rawName, '');
      const newKey = `vp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const working = normalizeVoicePreset(Object.assign({}, baseSeed, {
        id: typeof generateVoiceId === 'function' ? generateVoiceId() : newKey,
        name: uniqueName
      }), baseSeed);

      let effTtsId = inferPresetTtsId(working, state.ttsId || TTS_MODELS[0].id);

      if (typeof args.tts_id === 'string' && args.tts_id.trim()) {
        const resolvedTts = resolveTtsModelIdForTool(args.tts_id);
        if (!resolvedTts) {
          return {
            ok: false,
            error: `Unknown TTS engine "${args.tts_id}". Available: ${(TTS_MODELS || []).map((m) => m.id).join(', ')}.`
          };
        }
        effTtsId = resolvedTts;
        working.ttsId = resolvedTts;
      } else {
        working.ttsId = effTtsId;
      }

      if (typeof args.voice === 'string' && args.voice.trim()) {
        working.voice = args.voice.trim();
      }
      if (args.voice_id !== undefined) {
        working.voiceId = String(args.voice_id || '').trim().slice(0, 128);
      }
      if (args.speed !== undefined && Number.isFinite(Number(args.speed))) {
        working.speed = Math.round(Math.max(0.70, Math.min(1.60, Number(args.speed))) * 100) / 100;
      }
      if (args.pitch !== undefined && Number.isFinite(Number(args.pitch))) {
        working.pitch = Math.round(Math.max(0.75, Math.min(1.25, Number(args.pitch))) * 100) / 100;
      }
      if (typeof args.studio_preamp_preset === 'string' && args.studio_preamp_preset.trim()) {
        const pid = normalizeDspPreset(args.studio_preamp_preset, '');
        const foundPre = pid && Array.isArray(DSP_PRESETS) ? DSP_PRESETS.find((p) => p && p.id === pid) : null;
        if (foundPre) {
          working.dspFilter = true;
          working.dspPreset = foundPre.id;
          working.dspWeight = foundPre.weight;
          working.dspPresence = foundPre.presence;
          working.dspSpace = foundPre.space;
          working.dspDeEss = foundPre.deEss;
          working.dspBreath = foundPre.breath;
          if ('dspComms' in working) delete working.dspComms;
        }
      }
      if (args.dsp_eq_body !== undefined && Number.isFinite(Number(args.dsp_eq_body))) {
        working.dspEqBody = clampDspEqDb(args.dsp_eq_body, 0);
      }
      if (args.dsp_eq_mud !== undefined && Number.isFinite(Number(args.dsp_eq_mud))) {
        working.dspEqMud = clampDspEqDb(args.dsp_eq_mud, 0);
      }
      if (args.dsp_eq_focus !== undefined && Number.isFinite(Number(args.dsp_eq_focus))) {
        working.dspEqFocus = clampDspEqDb(args.dsp_eq_focus, 0);
      }
      if (args.dsp_eq_air !== undefined && Number.isFinite(Number(args.dsp_eq_air))) {
        working.dspEqAir = clampDspEqDb(args.dsp_eq_air, 0);
      }

      state.voicePresets[newKey] = normalizeVoicePreset(working, working);
      ensureVoicePresetsNormalized(state.voicePresets);

      let activated = false;
      if (args.activate === true && APP.ui && typeof APP.ui.selectVoicePreset === 'function') {
        APP.ui.selectVoicePreset(newKey, { source: 'handoff' });
        activated = true;
      }
      if (APP.ui && typeof APP.ui.syncAudioPanel === 'function') APP.ui.syncAudioPanel();
      if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
      persistSettings(true);
      showToast(`Created voice: ${uniqueName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice: activated,
        voice_preset: uniqueName,
        activated,
        total_voice_presets: Object.keys(state.voicePresets).length
      };
    }

    if (fnName === 'delete_voice_preset') {
      const presets = state.voicePresets && typeof state.voicePresets === 'object' ? state.voicePresets : {};
      const keys = Object.keys(presets);
      if (keys.length <= 1) {
        return { ok: false, error: 'Cannot delete the last remaining voice preset.' };
      }
      const vTarget = resolveVoicePresetTargetForTool({ voice_preset: args.voice_preset }, capturedPersonaIdx);
      if (!vTarget.ok || !vTarget.key || !presets[vTarget.key]) {
        return { ok: false, error: vTarget.error || 'Voice preset not found.' };
      }

      const delKey = vTarget.key;
      const delPreset = presets[delKey];
      const delId = (delPreset && delPreset.id) || delKey;
      const deletedName = getVoicePresetDisplayName(delKey);
      delete presets[delKey];

      // Unlink from any persona referencing this voice preset
      (state.personas || []).forEach((p) => {
        if (p && (p.linkedVoice === delId || p.linkedVoice === delKey)) {
          p.linkedVoice = '';
        }
      });
      if (state.personaDraft && (state.personaDraft.linkedVoice === delId || state.personaDraft.linkedVoice === delKey)) {
        state.personaDraft.linkedVoice = '';
      }

      let affectsActiveVoice = false;
      if (state.activeVoicePreset === delKey) {
        const nextKey = Object.keys(presets)[0];
        if (nextKey) {
          if (APP.ui && typeof APP.ui.selectVoicePreset === 'function') {
            APP.ui.selectVoicePreset(nextKey, { source: 'handoff' });
          } else {
            state.activeVoicePreset = nextKey;
            state.voiceDraft = normalizeVoicePreset(presets[nextKey], presets[nextKey]);
          }
          affectsActiveVoice = true;
        }
      }

      if (APP.ui && typeof APP.ui.syncAudioPanel === 'function') APP.ui.syncAudioPanel();
      if (APP.ui && typeof APP.ui.syncPersona === 'function') APP.ui.syncPersona();
      persistSettings(true);
      showToast(`Deleted voice: ${deletedName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice,
        deleted_voice_preset: deletedName,
        active_voice_preset: getVoicePresetDisplayName(state.activeVoicePreset),
        total_voice_presets: Object.keys(presets).length
      };
    }

    if (fnName === 'update_persona') {
      const target = resolvePersonaTargetForTool(args.persona, capturedPersonaIdx);
      if (!target.ok || !target.persona) {
        return { ok: false, error: target.error || 'Persona not found.' };
      }
      const pSaved = state.personas[target.idx];
      const pDraft = target.isSelf && state.personaDraft ? state.personaDraft : null;
      const changed = [];

      if (typeof args.new_name === 'string' && args.new_name.trim()) {
        const rawNewName = args.new_name.replace(/[\r\n]+/g, ' ').trim();
        const uniqueName = typeof makeUniquePersonaName === 'function'
          ? makeUniquePersonaName(rawNewName, target.idx, state.personas, 64)
          : rawNewName.slice(0, 64);
        pSaved.name = uniqueName;
        if (pDraft) pDraft.name = uniqueName;
        if (typeof ensureUniquePersonaNames === 'function') ensureUniquePersonaNames(state.personas);
        changed.push(`name=${uniqueName}`);
      }

      if (typeof args.instructions === 'string') {
        const nextInstr = args.instructions.replace(/\r\n/g, '\n').slice(0, 24000);
        pSaved.instructions = nextInstr;
        if (pDraft) pDraft.instructions = nextInstr;
        changed.push('instructions');
      } else if (typeof args.append_instructions === 'string' && args.append_instructions.trim()) {
        const base = String((pDraft ? pDraft.instructions : pSaved.instructions) || '').trimEnd();
        const add = args.append_instructions.replace(/\r\n/g, '\n').trim();
        const nextInstr = (base ? `${base}\n\n${add}` : add).slice(0, 24000);
        pSaved.instructions = nextInstr;
        if (pDraft) pDraft.instructions = nextInstr;
        changed.push('instructions');
      }

      if (typeof args.tts_speech_mode === 'string') {
        const nextMode = normalizeTtsSpeechMode(args.tts_speech_mode);
        pSaved.ttsSpeechMode = nextMode;
        if (pDraft) pDraft.ttsSpeechMode = nextMode;
        changed.push(`tts_speech_mode=${nextMode}`);
      }

      let switchedVoiceKey = '';
      if (args.linked_voice !== undefined) {
        const rawLv = String(args.linked_voice || '').trim();
        if (!rawLv || rawLv.toLowerCase() === 'none') {
          pSaved.linkedVoice = '';
          if (pDraft) pDraft.linkedVoice = '';
          changed.push('linked_voice=none');
        } else {
          const found = typeof findVoicePresetEntry === 'function'
            ? findVoicePresetEntry(rawLv, state.voicePresets)
            : null;
          const key = found ? found.key : resolveVoicePresetKeyByDirective(rawLv);
          if (!key || !state.voicePresets || !state.voicePresets[key]) {
            return {
              ok: false,
              error: `Voice preset "${rawLv}" not found. Available: ${Object.keys(state.voicePresets || {}).map((k) => getVoicePresetDisplayName(k)).join(', ')}.`
            };
          }
          const stableVoiceId = (state.voicePresets[key] && state.voicePresets[key].id) || key;
          pSaved.linkedVoice = stableVoiceId;
          if (pDraft) pDraft.linkedVoice = stableVoiceId;
          changed.push(`linked_voice=${getVoicePresetDisplayName(key)}`);
          if (target.isSelf && key !== state.activeVoicePreset) {
            switchedVoiceKey = key;
          }
        }
      }

      if (changed.length === 0) {
        return { ok: false, error: 'No valid persona fields provided to update.' };
      }

      if (switchedVoiceKey && APP.ui && typeof APP.ui.selectVoicePreset === 'function') {
        APP.ui.selectVoicePreset(switchedVoiceKey, { source: 'handoff' });
      }
      if (APP.ui && typeof APP.ui.syncPersona === 'function') {
        APP.ui.syncPersona();
      }
      persistSettings(true);
      const dispName = getPersonaDisplayNameByIndex(target.idx);
      showToast(`Updated persona: ${dispName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice: Boolean(switchedVoiceKey),
        persona: dispName,
        is_active: target.isSelf,
        changed
      };
    }

    if (fnName === 'update_voice_preset') {
      const vTarget = resolveVoicePresetTargetForTool({
        voice_preset: args.voice_preset,
        persona: args.persona
      }, capturedPersonaIdx);
      if (!vTarget.ok || !vTarget.key || !state.voicePresets[vTarget.key]) {
        return { ok: false, error: vTarget.error || 'Voice preset not found.' };
      }

      const key = vTarget.key;
      const isActive = Boolean(vTarget.isActive);
      const baseRaw = isActive && state.voiceDraft ? state.voiceDraft : state.voicePresets[key];
      const working = normalizeVoicePreset(Object.assign({}, baseRaw), baseRaw);
      let effTtsId = inferPresetTtsId(working, isActive ? state.ttsId : TTS_MODELS[0].id);
      const changed = [];

      if (typeof args.new_name === 'string' && args.new_name.trim()) {
        const uniqueVoiceName = makeUniqueVoicePresetName(args.new_name, key);
        working.name = uniqueVoiceName;
        changed.push(`name=${uniqueVoiceName}`);
      }

      if (typeof args.tts_id === 'string' && args.tts_id.trim()) {
        const resolvedTts = resolveTtsModelIdForTool(args.tts_id);
        if (!resolvedTts) {
          return {
            ok: false,
            error: `Unknown TTS engine "${args.tts_id}". Available: ${(TTS_MODELS || []).map((m) => m.id).join(', ')}.`
          };
        }
        effTtsId = resolvedTts;
        working.ttsId = resolvedTts;
        changed.push(`tts_id=${resolvedTts}`);
      } else if (!working.ttsId) {
        working.ttsId = effTtsId;
      }

      const prof = getTtsProfile(effTtsId);

      if (typeof args.voice === 'string' && args.voice.trim()) {
        const rawV = args.voice.trim();
        if (APP.tts && typeof APP.tts.getVoicesForModel === 'function') {
          const vList = APP.tts.getVoicesForModel(effTtsId) || [];
          const match = vList.find((v) =>
            v && (
              String(v.id || '').toLowerCase() === rawV.toLowerCase() ||
              String(v.name || '').toLowerCase() === rawV.toLowerCase()
            )
          );
          working.voice = match ? match.id : rawV;
        } else {
          working.voice = rawV;
        }
        changed.push(`voice=${working.voice}`);
      }

      if (args.voice_id !== undefined) {
        working.voiceId = String(args.voice_id || '').trim().slice(0, 128);
        changed.push(`voice_id=${working.voiceId || 'cleared'}`);
      }

      if (args.speed !== undefined && Number.isFinite(Number(args.speed))) {
        const sp = Math.round(Math.max(0.70, Math.min(1.60, Number(args.speed))) * 100) / 100;
        working.speed = sp;
        changed.push(`speed=${sp.toFixed(2)}x`);
      }

      if (args.pitch !== undefined && Number.isFinite(Number(args.pitch))) {
        const pi = Math.round(Math.max(0.75, Math.min(1.25, Number(args.pitch))) * 100) / 100;
        working.pitch = pi;
        changed.push(`pitch=${pi.toFixed(2)}x`);
      }

      if (args.temperature !== undefined && Number.isFinite(Number(args.temperature))) {
        working.temperature = clampTtsTemperature(args.temperature, effTtsId);
        changed.push(`temperature=${working.temperature}`);
      }

      if (args.top_p !== undefined && Number.isFinite(Number(args.top_p))) {
        working.topP = clampTtsTopP(args.top_p, effTtsId);
        changed.push(`top_p=${working.topP}`);
      }

      if (args.top_k !== undefined && Number.isFinite(Number(args.top_k))) {
        working.topK = clampTtsTopK(args.top_k, effTtsId);
        changed.push(`top_k=${working.topK}`);
      }

      if (args.seed !== undefined) {
        working.seed = (args.seed === null || Number(args.seed) < 0) ? null : normalizeTtsSeed(args.seed);
        changed.push(`seed=${working.seed === null ? 'random' : working.seed}`);
      }

      if (typeof args.dynamic_tts_enabled === 'boolean') {
        working.tagPackEnabled = args.dynamic_tts_enabled;
        changed.push(`dynamic_tts=${working.tagPackEnabled ? 'on' : 'off'}`);
      }

      const tp = normalizeTagPack(working.tagPack);
      let tpChanged = false;
      if (typeof args.auto_tagging === 'boolean') {
        tp.fishOverrideEnabled = !args.auto_tagging;
        tpChanged = true;
        changed.push(`auto_tagging=${args.auto_tagging ? 'on' : 'off'}`);
      }
      if (typeof args.tagging_instructions === 'string') {
        tp.fishOverride = args.tagging_instructions.replace(/\r\n/g, '\n').trim().slice(0, 4000);
        tpChanged = true;
        changed.push('tagging_instructions');
      }
      if (typeof args.voice_direction === 'string') {
        tp.voiceDirection = args.voice_direction.replace(/\r\n/g, '\n').trim().slice(0, 4000);
        tpChanged = true;
        changed.push('voice_direction');
      }
      if (typeof args.tts_system_prompt === 'string') {
        tp.ttsSystemPrompt = args.tts_system_prompt.replace(/\r\n/g, '\n').trim().slice(0, 4000);
        tpChanged = true;
        changed.push('tts_system_prompt');
      }
      if (tpChanged) {
        working.tagPack = normalizeTagPack(tp);
      }

      if (typeof args.studio_preamp_enabled === 'boolean') {
        working.dspFilter = args.studio_preamp_enabled;
        changed.push(`studio_preamp=${working.dspFilter ? 'on' : 'off'}`);
      }

      if (typeof args.studio_preamp_preset === 'string' && args.studio_preamp_preset.trim()) {
        const pid = normalizeDspPreset(args.studio_preamp_preset, '');
        const foundPre = pid && Array.isArray(DSP_PRESETS) ? DSP_PRESETS.find((p) => p && p.id === pid) : null;
        if (foundPre) {
          working.dspFilter = true;
          working.dspPreset = foundPre.id;
          working.dspWeight = foundPre.weight;
          working.dspPresence = foundPre.presence;
          working.dspSpace = foundPre.space;
          working.dspDeEss = foundPre.deEss;
          working.dspBreath = foundPre.breath;
          if ('dspComms' in working) delete working.dspComms;
          changed.push(`studio_preamp_preset=${foundPre.id}`);
        }
      }

      if (args.dsp_weight !== undefined && Number.isFinite(Number(args.dsp_weight))) {
        working.dspWeight = clampDspMacroPercent(args.dsp_weight, working.dspWeight);
        changed.push(`dsp_weight=${working.dspWeight}`);
      }
      if (args.dsp_presence !== undefined && Number.isFinite(Number(args.dsp_presence))) {
        working.dspPresence = clampDspMacroPercent(args.dsp_presence, working.dspPresence);
        changed.push(`dsp_presence=${working.dspPresence}`);
      }
      if (args.dsp_space !== undefined && Number.isFinite(Number(args.dsp_space))) {
        working.dspSpace = clampDspMacroPercent(args.dsp_space, working.dspSpace);
        changed.push(`dsp_space=${working.dspSpace}`);
      }
      const rawDeEss = args.dsp_deess !== undefined ? args.dsp_deess : args.dsp_de_ess;
      if (rawDeEss !== undefined && Number.isFinite(Number(rawDeEss))) {
        working.dspDeEss = clampDspMacroPercent(rawDeEss, working.dspDeEss);
        changed.push(`dsp_deess=${working.dspDeEss}`);
      }
      if (args.dsp_breath !== undefined && Number.isFinite(Number(args.dsp_breath))) {
        working.dspBreath = clampDspMacroPercent(args.dsp_breath, working.dspBreath);
        changed.push(`dsp_breath=${working.dspBreath}`);
      }
      if (typeof args.dsp_comms === 'boolean') {
        if (args.dsp_comms) {
          working.dspPreset = 'lofi';
          changed.push('studio_preamp_preset=lofi');
        } else if (working.dspPreset === 'lofi') {
          working.dspPreset = 'studio';
          changed.push('studio_preamp_preset=studio');
        }
        if ('dspComms' in working) delete working.dspComms;
      }
      if (args.dsp_eq_body !== undefined && Number.isFinite(Number(args.dsp_eq_body))) {
        working.dspEqBody = clampDspEqDb(args.dsp_eq_body, working.dspEqBody);
        changed.push(`dsp_eq_body=${working.dspEqBody}`);
      }
      if (args.dsp_eq_mud !== undefined && Number.isFinite(Number(args.dsp_eq_mud))) {
        working.dspEqMud = clampDspEqDb(args.dsp_eq_mud, working.dspEqMud);
        changed.push(`dsp_eq_mud=${working.dspEqMud}`);
      }
      if (args.dsp_eq_focus !== undefined && Number.isFinite(Number(args.dsp_eq_focus))) {
        working.dspEqFocus = clampDspEqDb(args.dsp_eq_focus, working.dspEqFocus);
        changed.push(`dsp_eq_focus=${working.dspEqFocus}`);
      }
      if (args.dsp_eq_air !== undefined && Number.isFinite(Number(args.dsp_eq_air))) {
        working.dspEqAir = clampDspEqDb(args.dsp_eq_air, working.dspEqAir);
        changed.push(`dsp_eq_air=${working.dspEqAir}`);
      }
      working.dspPreset = normalizeDspPreset(working.dspPreset, 'studio');

      if (changed.length === 0) {
        return { ok: false, error: 'No valid voice parameters provided to update.' };
      }

      const finalPreset = normalizeVoicePreset(working, working);
      state.voicePresets[key] = finalPreset;

      if (isActive) {
        state.ttsId = effTtsId;
        state.voiceDraft = normalizeVoicePreset(finalPreset, finalPreset);
        if (APP.tts && typeof APP.tts.ensureValidVoice === 'function') {
          APP.tts.ensureValidVoice();
          state.voicePresets[key].voice = state.voiceDraft.voice;
        }
      }

      if (APP.ui && typeof APP.ui.syncAudioPanel === 'function') {
        APP.ui.syncAudioPanel();
      }
      if (APP.ui && typeof APP.ui.syncPersona === 'function') {
        APP.ui.syncPersona();
      }
      persistSettings(true);

      const dispName = getVoicePresetDisplayName(key);
      showToast(`Updated voice: ${dispName}`);

      return {
        ok: true,
        mutated: true,
        affectsActiveVoice: isActive,
        voice_preset: dispName,
        is_active: isActive,
        tts_provider: prof.provider,
        changed,
        current: serializeVoicePresetForLlm(key, isActive)
      };
    }

    return { ok: false, error: `Unknown persona write tool: ${fnName}` };
  }

  /* =========================================================================
     MULTI-BACKEND WEB SEARCH TOOL EXECUTOR
     Priority: Custom URL (SearXNG/Worker) -> Tavily/Serper BYOK -> Active/Fallback LLM Key (OpenRouter / Gemini / OpenAI)
     ========================================================================= */
  const WEB_SEARCH_TIMEOUT_MS = 25000;

  function resolveWebSearchOpenRouterModel() {
    const orEp = {
      isOpenRouter: true,
      provider: 'openrouter',
      cacheKey: 'app:openrouter'
    };
    const list = getModelsForEndpoint(orEp);
    const pool = Array.isArray(list) ? list.filter((m) => m && typeof m.id === 'string' && m.id.trim()) : [];
    const idLow = (m) => String(m.id || '').toLowerCase();
    const paid = pool.filter((m) => !m.isFree && !idLow(m).endsWith(':free'));
    const candPool = paid.length > 0 ? paid : pool;
    const picked = pickFirstMatchingModel(candPool, [
      (m) => idLow(m) === 'google/gemini-2.5-flash-lite',
      (m) => idLow(m).includes('flash-lite') && !idLow(m).includes('thinking'),
      (m) => idLow(m) === 'google/gemini-2.5-flash',
      (m) => idLow(m) === 'openai/gpt-4.1-mini',
      (m) => idLow(m) === 'openai/gpt-4o-mini'
    ]);
    if (picked) return picked;
    return {
      id: 'google/gemini-2.5-flash-lite',
      label: '2.5 Flash-Lite',
      isFree: false,
      supportsReasoning: true,
      thinkingLevels: ['none', 'low', 'medium', 'high'],
      pricing: { prompt: 0, completion: 0 }
    };
  }

  function normalizeWebSearchSourceList(rawItems, maxResults) {
    const out = [];
    const seen = new Set();
    const limit = Math.max(1, Math.min(8, Number(maxResults) || 5));
    const list = Array.isArray(rawItems) ? rawItems : [];
    for (let i = 0; i < list.length && out.length < limit; i++) {
      const it = list[i];
      if (!it || typeof it !== 'object') continue;
      const url = String(it.url || it.link || it.href || it.uri || '').trim();
      const title = String(it.title || it.name || '').replace(/\s+/g, ' ').trim().slice(0, 180);
      const rawSnippet = it.snippet || it.content || it.description || it.body || it.text || '';
      const snippet = sanitizeTextForLlmHistory(String(rawSnippet)).replace(/\s+/g, ' ').trim().slice(0, 650);
      const date = String(it.date || it.published_date || it.publishedDate || '').trim().slice(0, 48);
      if (!url && !snippet && !title) continue;
      const dedupeKey = url ? url.toLowerCase() : `${title.toLowerCase()}:${snippet.slice(0, 60).toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const entry = {};
      if (title) entry.title = title;
      if (/^https?:\/\//i.test(url)) entry.url = url;
      if (date) entry.date = date;
      if (snippet) entry.snippet = snippet;
      out.push(entry);
    }
    return out;
  }

  async function executeWebSearchToolCall(tc, opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const backend = (o.backend && typeof o.backend === 'object')
      ? o.backend
      : (typeof resolveWebSearchBackend === 'function' ? resolveWebSearchBackend(o.endpoint || null) : null);

    if (!backend || !backend.available) {
      return {
        ok: false,
        error: backend && backend.id === 'off'
          ? 'Web Search is turned off in Settings -> Advanced Settings -> Web Search.'
          : 'No search backend is configured. Add an OpenRouter, Google AI Studio, OpenAI, Tavily, or Serper key in Settings.'
      };
    }

    const args = parseToolArgumentsSafe(tc && tc.arguments) || {};
    const query = String(args.query || args.q || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 400);
    if (!query) {
      return { ok: false, error: 'Empty search query.' };
    }
    const maxResults = Math.max(1, Math.min(8, Math.round(Number(args.max_results) || 5)));
    const topic = String(args.topic || '').toLowerCase() === 'news' ? 'news' : 'general';

    const mainController = o.mainController || null;
    const wsCtrl = new AbortController();
    const onMainAbort = () => {
      try { wsCtrl.abort(); } catch (_) {}
    };
    if (mainController && mainController.signal) {
      if (mainController.signal.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      mainController.signal.addEventListener('abort', onMainAbort, { once: true });
    }
    const timeoutId = setTimeout(() => {
      try { wsCtrl.abort(); } catch (_) {}
    }, WEB_SEARCH_TIMEOUT_MS);

    const cleanWsKey = typeof sanitizeApiKey === 'function'
      ? sanitizeApiKey(backend.apiKey || '')
      : String(backend.apiKey || '').trim();
    const formatWsHttpError = (engineName, status, detail) => {
      const srcPart = backend.keySource ? ` [${backend.keySource}]` : '';
      const suffix = detail ? `: ${detail}` : '';
      if (status === 401 || status === 403) {
        return `${engineName} unauthorized (${status})${srcPart}${suffix || ': check API key'}`;
      }
      return `${engineName} HTTP ${status}${suffix}`;
    };

    try {
      // 1. Custom URL (SearXNG JSON or custom Cloudflare Worker)
      if (backend.id === 'custom_url') {
        const rawUrl = String(backend.url || '').trim();
        if (!/^https?:\/\//i.test(rawUrl)) {
          return { ok: false, engine: backend.label, error: 'Custom search URL must start with http:// or https://.' };
        }
        if (/^http:\/\//i.test(rawUrl) && window.location && window.location.protocol === 'https:') {
          return { ok: false, engine: backend.label, error: 'Custom search URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.' };
        }
        const reqHeaders = { Accept: 'application/json' };
        if (cleanWsKey) reqHeaders.Authorization = `Bearer ${cleanWsKey}`;

        let resp;
        if (/\{query\}/i.test(rawUrl)) {
          const targetUrl = rawUrl.replace(/\{query\}/gi, encodeURIComponent(query));
          resp = await fetch(targetUrl, { method: 'GET', headers: reqHeaders, signal: wsCtrl.signal });
        } else {
          let getUrl;
          if (rawUrl.includes('?')) {
            getUrl = `${rawUrl}&q=${encodeURIComponent(query)}&format=json`;
          } else {
            const base = rawUrl.replace(/\/+$/, '');
            const searchPath = /\/search$/i.test(base) ? base : `${base}/search`;
            getUrl = `${searchPath}?q=${encodeURIComponent(query)}&format=json`;
          }
          resp = await fetch(getUrl, { method: 'GET', headers: reqHeaders, signal: wsCtrl.signal });
          if (resp.status === 405 || resp.status === 404) {
            const postHeaders = Object.assign({ 'Content-Type': 'application/json' }, reqHeaders);
            resp = await fetch(rawUrl, {
              method: 'POST',
              headers: postHeaders,
              body: JSON.stringify({ query, q: query, max_results: maxResults, topic }),
              signal: wsCtrl.signal
            });
          }
        }

        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          return { ok: false, engine: backend.label, error: formatWsHttpError(backend.label || 'Custom search', resp.status, detail) };
        }
        const data = await resp.json();
        const rawItems = Array.isArray(data && data.results)
          ? data.results
          : (Array.isArray(data && data.organic)
            ? data.organic
            : (Array.isArray(data && data.items) ? data.items : (Array.isArray(data) ? data : [])));
        const results = normalizeWebSearchSourceList(rawItems, maxResults);
        const answer = sanitizeTextForLlmHistory(String((data && (data.answer || data.summary || data.text)) || '')).slice(0, 4000);
        return {
          ok: true,
          engine: backend.label,
          query,
          answer: answer || undefined,
          results
        };
      }

      // 2. Tavily Direct BYOK (browser CORS-enabled)
      if (backend.id === 'tavily') {
        if (!/^tvly-/i.test(cleanWsKey) || cleanWsKey.length < 12) {
          return { ok: false, engine: 'Tavily', error: 'Invalid Tavily API key format (must start with tvly-).' };
        }
        const resp = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            api_key: cleanWsKey,
            query,
            search_depth: 'basic',
            topic,
            max_results: maxResults,
            include_answer: true
          }),
          signal: wsCtrl.signal
        });
        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          return { ok: false, engine: 'Tavily', error: formatWsHttpError('Tavily', resp.status, detail) };
        }
        const data = await resp.json();
        const results = normalizeWebSearchSourceList(data && data.results, maxResults);
        const answer = sanitizeTextForLlmHistory(String((data && data.answer) || '')).slice(0, 4000);
        return {
          ok: true,
          engine: 'Tavily',
          query,
          answer: answer || undefined,
          results
        };
      }

      // 3. Serper Direct BYOK (browser CORS-enabled)
      if (backend.id === 'serper') {
        const serperUrl = topic === 'news' ? 'https://google.serper.dev/news' : 'https://google.serper.dev/search';
        const resp = await fetch(serperUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-API-KEY': cleanWsKey
          },
          body: JSON.stringify({ q: query, num: maxResults }),
          signal: wsCtrl.signal
        });
        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          return { ok: false, engine: 'Serper', error: formatWsHttpError('Serper', resp.status, detail) };
        }
        const data = await resp.json();
        const rawList = topic === 'news' ? (data && data.news) : (data && data.organic);
        const results = normalizeWebSearchSourceList(rawList, maxResults);
        const ansParts = [];
        if (data && data.answerBox) {
          const ab = data.answerBox;
          const abTxt = ab.answer || ab.snippet || (Array.isArray(ab.snippetHighlighted) ? ab.snippetHighlighted.join(' ') : '');
          if (abTxt) ansParts.push(String(abTxt));
        }
        if (data && data.knowledgeGraph && data.knowledgeGraph.description) {
          ansParts.push(String(data.knowledgeGraph.description));
        }
        const answer = sanitizeTextForLlmHistory(ansParts.join('\n')).slice(0, 4000);
        return {
          ok: true,
          engine: 'Serper',
          query,
          answer: answer || undefined,
          results
        };
      }

      // 4. OpenRouter default fallback (fast cheap sub-model + web plugin, zero extra keys)
      if (backend.id === 'openrouter') {
        const searchModel = resolveWebSearchOpenRouterModel();
        const orHeaders = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${cleanWsKey}`,
          'HTTP-Referer': window.location.origin || 'https://localhost',
          'X-Title': 'Bossbucket'
        };
        const orBody = {
          model: searchModel.id,
          messages: [
            {
              role: 'system',
              content: 'You are a raw web-search extractor. Using the attached web search results, output concise, factual, unfiltered findings for the query: exact numbers, dates, specs, quotes, and source URLs. No intro, no filler, no speculation.'
            },
            { role: 'user', content: query }
          ],
          plugins: [{ id: 'web', max_results: maxResults }],
          temperature: 0.1,
          max_tokens: 1400,
          stream: false,
          usage: { include: true }
        };
        if (searchModel.supportsReasoning && Array.isArray(searchModel.thinkingLevels) && searchModel.thinkingLevels.includes('none')) {
          orBody.reasoning = { enabled: false };
        }

        const resp = await fetch(`${OPENROUTER_API_BASE}/chat/completions`, {
          method: 'POST',
          headers: orHeaders,
          body: JSON.stringify(orBody),
          signal: wsCtrl.signal
        });
        captureRateLimitHeaders(resp.headers, searchModel.id);
        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          return { ok: false, engine: 'OpenRouter Web', error: formatWsHttpError('OpenRouter Web', resp.status, detail) };
        }
        const data = await resp.json();
        const choice = data && data.choices && data.choices[0];
        const msgObj = choice && choice.message;
        let rawAnswer = '';
        if (msgObj && typeof msgObj.content === 'string') {
          rawAnswer = msgObj.content;
        } else if (msgObj && Array.isArray(msgObj.content)) {
          rawAnswer = msgObj.content
            .filter((p) => p && p.type === 'text' && typeof p.text === 'string')
            .map((p) => p.text)
            .join('\n');
        }

        const rawSources = [];
        if (msgObj && Array.isArray(msgObj.annotations)) {
          msgObj.annotations.forEach((ann) => {
            if (!ann) return;
            if (ann.type === 'url_citation' && ann.url_citation && ann.url_citation.url) {
              rawSources.push({
                url: ann.url_citation.url,
                title: ann.url_citation.title || '',
                snippet: ann.url_citation.content || ''
              });
            } else if (ann.url) {
              rawSources.push({ url: ann.url, title: ann.title || '', snippet: ann.content || '' });
            }
          });
        }
        if (Array.isArray(data && data.citations)) {
          data.citations.forEach((c) => {
            if (typeof c === 'string') rawSources.push({ url: c });
            else if (c && c.url) rawSources.push({ url: c.url, title: c.title || '', snippet: c.snippet || '' });
          });
        }
        const results = normalizeWebSearchSourceList(rawSources, maxResults);

        if (data && data.usage) {
          const u = data.usage;
          const pTok = Number(u.prompt_tokens) || 0;
          const cTok = Number(u.completion_tokens) || 0;
          const totTok = Number(u.total_tokens) || (pTok + cTok);
          const { cachedTokens, cacheWriteTokens } = extractCachedTokensFromUsage(u);
          let wsCost = 0;
          if (typeof u.cost === 'number') {
            wsCost = u.cost;
          } else if (searchModel.pricing) {
            wsCost = pTok * (searchModel.pricing.prompt || 0) + cTok * (searchModel.pricing.completion || 0);
          }
          recordUsageEntry({
            type: 'chat',
            provider: 'openrouter',
            providerLabel: 'OpenRouter',
            isOpenRouter: true,
            modelId: searchModel.id,
            modelLabel: `${searchModel.label || searchModel.id} (web search)`,
            tokens: totTok,
            promptTokens: pTok,
            completionTokens: cTok,
            cachedTokens,
            cacheWriteTokens,
            cost: wsCost,
            isFree: Boolean(searchModel.isFree)
          });
          scheduleBalanceRefreshAfterRequest();
        }

        const cleanAnswer = sanitizeTextForLlmHistory(rawAnswer).slice(0, 6000);
        return {
          ok: true,
          engine: 'OpenRouter Web',
          query,
          answer: cleanAnswer || undefined,
          results
        };
      }

      // 5. Google AI Studio native Gemini Google Search grounding (CORS-enabled)
      if (backend.id === 'gemini') {
        const gemModels = ['gemini-2.5-flash-lite', 'gemini-2.5-flash'];
        let resp = null;
        let usedGemModel = gemModels[0];
        let lastErrDetail = '';

        for (let gi = 0; gi < gemModels.length; gi++) {
          usedGemModel = gemModels[gi];
          const gemUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(usedGemModel)}:generateContent?key=${encodeURIComponent(cleanWsKey)}`;
          resp = await fetch(gemUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              systemInstruction: {
                parts: [{
                  text: 'You are a raw web-search extractor. Search Google and return concise, objective factual findings for the query: exact numbers, dates, names, specs, and details. No intro or conversational filler.'
                }]
              },
              contents: [{ role: 'user', parts: [{ text: query }] }],
              tools: [{ google_search: {} }],
              generationConfig: { temperature: 0.1, maxOutputTokens: 1400 }
            }),
            signal: wsCtrl.signal
          });
          if (resp.ok) break;
          lastErrDetail = await parseResponseErrorText(resp);
          if (resp.status === 429 && typeof parseGeminiQuotaError === 'function') {
            parseGeminiQuotaError(lastErrDetail, usedGemModel);
            bus.emit('balance:updated');
          }
          if (resp.status !== 404 && resp.status !== 400) break;
        }

        if (!resp || !resp.ok) {
          return {
            ok: false,
            engine: 'Google Search (Gemini)',
            error: formatWsHttpError('Gemini Search', resp ? resp.status : 0, lastErrDetail)
          };
        }

        const data = await resp.json();
        const cand = data && Array.isArray(data.candidates) ? data.candidates[0] : null;
        const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
        const rawAnswer = parts
          .filter((p) => p && typeof p.text === 'string')
          .map((p) => p.text)
          .join('\n');

        const rawSources = [];
        const gMeta = cand && cand.groundingMetadata;
        if (gMeta && Array.isArray(gMeta.groundingChunks)) {
          gMeta.groundingChunks.forEach((ch) => {
            if (ch && ch.web && ch.web.uri) {
              rawSources.push({ url: ch.web.uri, title: ch.web.title || '' });
            }
          });
        }
        const results = normalizeWebSearchSourceList(rawSources, maxResults);

        const um = data && data.usageMetadata;
        if (um) {
          const pTok = Number(um.promptTokenCount) || 0;
          const cTok = Number(um.candidatesTokenCount) || 0;
          const totTok = Number(um.totalTokenCount) || (pTok + cTok);
          const cachedTokens = Number(um.cachedContentTokenCount) || 0;
          recordUsageEntry({
            type: 'chat',
            provider: 'gemini',
            providerLabel: 'Google AI Studio',
            isOpenRouter: false,
            modelId: usedGemModel,
            modelLabel: `${formatShortModelLabel({ id: usedGemModel }, 'gemini')} (web search)`,
            tokens: totTok,
            promptTokens: pTok,
            completionTokens: cTok,
            cachedTokens,
            cacheWriteTokens: 0,
            cost: 0,
            isFree: true
          });
          bus.emit('balance:updated');
        }

        return {
          ok: true,
          engine: 'Google Search (Gemini)',
          query,
          answer: sanitizeTextForLlmHistory(rawAnswer).slice(0, 6000) || undefined,
          results
        };
      }

      // 6. OpenAI Direct Responses API web_search fallback
      if (backend.id === 'openai') {
        const oaiBase = String(backend.url || 'https://api.openai.com/v1')
          .replace(/\/+$/, '')
          .replace(/\/chat\/completions$/i, '');
        if (/^http:\/\//i.test(oaiBase) && window.location && window.location.protocol === 'https:') {
          return { ok: false, engine: 'OpenAI Web', error: 'OpenAI Web URL uses http:// from an HTTPS page (blocked by Mixed Content). Use https://.' };
        }
        const oaiHeaders = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${cleanWsKey}`
        };
        const resp = await fetch(`${oaiBase}/responses`, {
          method: 'POST',
          headers: oaiHeaders,
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            instructions: 'Search the web and return concise raw factual findings for the query: key facts, numbers, dates, specs, and URLs. No filler.',
            input: query,
            tools: [{ type: 'web_search_preview' }],
            max_output_tokens: 1400
          }),
          signal: wsCtrl.signal
        });
        if (!resp.ok) {
          const detail = await parseResponseErrorText(resp);
          return { ok: false, engine: 'OpenAI Web', error: formatWsHttpError('OpenAI Web', resp.status, detail) };
        }
        const data = await resp.json();
        let rawAnswer = typeof (data && data.output_text) === 'string' ? data.output_text : '';
        const rawSources = [];
        if (Array.isArray(data && data.output)) {
          data.output.forEach((item) => {
            if (!item || !Array.isArray(item.content)) return;
            item.content.forEach((blk) => {
              if (!blk) return;
              if (!rawAnswer && typeof blk.text === 'string') rawAnswer += (rawAnswer ? '\n' : '') + blk.text;
              if (Array.isArray(blk.annotations)) {
                blk.annotations.forEach((ann) => {
                  if (ann && ann.url) rawSources.push({ url: ann.url, title: ann.title || '' });
                });
              }
            });
          });
        }
        const results = normalizeWebSearchSourceList(rawSources, maxResults);
        return {
          ok: true,
          engine: 'OpenAI Web',
          query,
          answer: sanitizeTextForLlmHistory(rawAnswer).slice(0, 6000) || undefined,
          results
        };
      }

      return { ok: false, error: `Unsupported web search backend: ${backend.id}` };
    } catch (err) {
      if (mainController && mainController.signal && mainController.signal.aborted) {
        throw err;
      }
      if (err && err.name === 'AbortError') {
        return { ok: false, engine: backend.label, error: 'Web search timed out.' };
      }
      return { ok: false, engine: backend.label, error: `Web search failed (${(err && err.message) || 'network/CORS'})` };
    } finally {
      clearTimeout(timeoutId);
      if (mainController && mainController.signal) {
        mainController.signal.removeEventListener('abort', onMainAbort);
      }
    }
  }

  APP.chatTools = {
    AI_HISTORY_READ_TOOLS,
    AI_HISTORY_WRITE_TOOLS,
    AI_SWITCH_LLM_TOOL,
    AI_CHAT_MEMORY_TOOL_STANDARD,
    AI_CHAT_MEMORY_TOOL_MASTER,
    AI_PERSONA_TOOL_READ,
    AI_PERSONA_TOOL_MASTER,
    AI_VOICE_TOOL_MASTER,
    AI_WEB_SEARCH_TOOL,
    getHistoryToolsForAccess,
    getPersonaToolsForAccess,
    isHistoryReadToolName,
    isHistoryWriteToolName,
    isSwitchLlmToolName,
    isChatMemoryToolName,
    isUnifiedPersonaToolName,
    isUnifiedVoiceToolName,
    isPersonaReadToolName,
    isPersonaWriteToolName,
    isWebSearchToolName,
    getToolLiveStatusLabel,
    parseToolArgumentsSafe,
    preResolveBatchHandles,
    executeHistoryReadToolCall,
    executeWorkspaceToolCall,
    executeSwitchLlmModelTool,
    executeChatMemoryToolCall,
    executeMasterRouteBlocks,
    executeUnifiedPersonaToolCall,
    executeUnifiedVoiceToolCall,
    executePersonaReadToolCall,
    executePersonaWriteToolCall,
    executeWebSearchToolCall,
    forkChatFromAnchor,
    undoWorkingDoc,
    freezeWorkingDocToRef,
    resetChatSummary
  };

  if (APP.chat) {
    Object.assign(APP.chat, {
      forkChatFromAnchor,
      undoWorkingDoc,
      freezeWorkingDocToRef,
      resetChatSummary
    });
  }
})(window.APP = window.APP || {});
