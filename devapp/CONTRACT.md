# AI PROTOCOL (MANDATORY)
1. **Triage:** If asked to identify files for a task, do NOT write code. Return only the minimal list of files from the map below and briefly state what to change in each.
2. **Batched edits:** For cross-cutting tasks touching 3+ files, lock the spec first (function names, `state` keys, `bus` events) and work bottom-up: `core.js`/`vendor-icons.js`/`lore.js`/`card-codec.js`/`main.js`/`index.html`/`styles-*.css` → engines (`tts.js`/`stt.js`/`chat.js`/`chat-tools.js`/`backup.js`) → UI (`ui-*.js`).
3. **Keep map current:** After any code change, check whether files, `APP.*` exports, `state`/IndexedDB keys, DOM IDs, `bus` events, or invariants changed.
4. **Mandatory footer:** End every response with either `CONTRACT.md: no changes` or the complete updated `CONTRACT.md` (strictly in this concise format, limit ≤ 150 lines).

# PROJECT
All-in-one BYOK AI client (OpenRouter + Direct Cloud APIs [OpenAI, Google AI Studio, Anthropic Direct, xAI, DeepSeek, Groq, Custom URL] + Global & per-persona Self-Host + ElevenLabs/Fish Direct/Self-Host TTS + Custom/Self-Host STT): streaming AI chat across all text LLM models with lazy Blob-backed attachments (`Media & Docs` storage manager with on-demand viewing, multi-select deletion, and aspect-preserving missing-file placeholders), multi-backend `web_search` tool (auto-fallback to OpenRouter / Google AI Studio / OpenAI keys + optional Tavily/Serper BYOK & Custom SearXNG/Worker URL), multi-endpoint header LLM picker (collapsible `+` accordions when >1 endpoint is configured, cross-endpoint search & active-model auto-scroll), TTS voice playback (Gemini, Grok, ElevenLabs, Fish Audio, HeyGen, Mistral, plus per-voice `Model, API Key and Self-Host` overrides w/ Self-Host voice auto-fetch) via a unified canonical WAV pipeline with Studio Preamp DSP (4 vibe presets, 3 macro sliders 0–100% step 2%, stereo Haas/room render & linked BS.1770 mono/stereo leveling, stereo WAV/MP3 export), per-persona Speech Filter (`all`/`dialogue_only` via `[[say]]...[[/say]]`/`summary_only`), Dynamic TTS Tagging, blind-operation STT + `Microphone / STT` settings (`STT Model`, `Custom STT Provider` [Cloud API / Self-Host incl. `whisper.cpp` `/inference`], `Auto-send pause`, `Hands-free button` w/ headset tap detector), full Hands-Free voice loop (`hands-free.js`), voice presets & AI personas both with OLED minimalist popup list pickers (`ui-spinner.js` / `APP.spinner`) and shared context menu `#voicePresetCtxMenu`, global `AI Providers / API Keys` (`{ id, apiKey, url }` pairs w/ editable URL preset comboboxes + `Global Self-Host`), per-persona `Lock Model`/`Lock Reasoning`, `Master Mode` (isolated `kind: 'master'` turns, auto `read_write` persona access & sectioned low-token access to all memory/persona/voice fields), `Model, API Key and Self-Host` (URL combobox + Self-Host) & `Link Voice`, BOSSBUCKET Optical Passport v1 (`1280×1280` Dual-Carrier PNG, zero keys/endpoints exported, cross-endpoint portable model resolver) + V1/V2/V3 Character Card import/export via toggleable `Character Card Bridge` (`lore.js`), per-persona `Access to other personas` & `Access to chat history`, `Visuals` + `Color Scheme` override, `Billing & Balance` (OpenRouter balance/24h spend + conditional `Google AI Studio` RPM/TPM/RPD card calibrated from 429 on `America/Los_Angeles` PT day), minimalist OLED `•••` message stats popover (omits OpenRouter `Cost` and displays `Provider` for non-OpenRouter replies), chunked 25-msg tail chat history (`chatArchive` in IDB v5) + 3.5-block KV-cache memory (`Reference`, `Anchor`, live `Working Doc` w/ Undo & Freeze, `Directives & Examples`, append-only `Summary Episodes`) managed via redesigned `#chatPropsPanel` with live `ch · ~tok` counters, tree-structured chat & folder history in IndexedDB, Note Mode, and local auto-backups + gzip v2 export/import.
**Stack:** zero-build PWA (vanilla HTML/CSS/JS, 100% English UI, US date format) targeting iOS Safari Standalone and GitHub Pages / Cloudflare. Styles split into static `styles-core.css` + `styles-panels.css`; JS modules load via `<script async=false>` with `?v=1.10.14` and communicate via `window.APP` + `APP.bus`.

# LOAD ORDER (index.html)
CSS: inline critical pre-paint lock → `styles-core.css` → `styles-panels.css`
JS: `core.js` → `vendor-icons.js` → `lore.js` → `card-codec.js` → `ui-modal.js` → `tts.js` → `stt.js` → `chat.js` → `chat-tools.js` → `backup.js` → `ui-feed.js` → `ui-spinner.js` → `ui-controls.js` → `ui-popovers.js` → `ui-voice.js` → `ui-persona.js` → `hands-free.js` → `ui-inspector.js` → `ui-drawer.js` → `ui-history.js` → `main.js`

# FILE MAP & CONTRACTS

## index.html
Role: static markup (`lang="en"`), critical pre-paint lock (incl. `cs-override`, `cs-pill-light`, `cs-composer-light`, `cs-no-composer-rim`, `cs-collapsed-btn-light`, `cs-collapsed-mode-light`, `cs-bubble-light`, `cs-chat-light`, `cs-persona-picker-light`, `cs-voice-picker-light`), `#topHeader`, `#chatSearchBar`, `#chatFeed`, `#handsFreeOverlay`/`#handsFreeRingBtn`, `#bottomDock` (`#tier2Row` → `#t2PillShell`/`#t2PillClip` + G2 SVG rim `#t2PillRimSvg`/`#t2PillRimGrad`/`#t2PillRimClipPath`/`#t2PillRimStroke`), `#floatingPanelsLayer` (`#audioPanel` w/ `#voiceModelApiAccordion`, `#personaPanel` w/ `#personaMasterModeToggle`, `#personaCharCardToggle`/`#personaCharCardWrap`, `#personaCustomApiUrlInput`/`#personaCustomApiUrlPresetBtn`), `#drawer` (`#customProviderKeysList`, `#drawerSelfHost*`, `#webSearchAccordion`, `#micCustomStt*`, `#micSelfHostStt*`, `#colorSchemeAccordion` w/ `csChatBubbleBorder*`, `csPersonaPickerBg*`, `csVoicePickerBg*`, `#devToolsAccordion`/`#devShowChatPropsToggle`), `#historyDrawer` (w/ `#historyPropsBtn` left of Share & untouched Note Mode), `#chatPropsPanel`/`#chatPropsBackdrop` (5 cache-ordered Chat Properties slots w/ compact 2-line modal previews & `ch · ~tok` counters), `#pinLockOverlay`, popovers & iOS modals.

## styles-core.css
Role: borderless CSS tokens (`--panel-plaque-bg: #2d2d2d` formula tree; independent `--dock-pill-base: #181818` tree for `#tier2Row` w/ `html.cs-pill-light` & translucent dark/custom-bg active mode pill & scrub bar; `--dock-collapsed-btn-*` & `--dock-collapsed-mode-active-*` trees w/ `html.cs-collapsed-btn-light`/`html.cs-collapsed-mode-light`; independent `--dock-capsule-base` w/ opaque icon & disabled-send math (`--composer-icon-*`, `--composer-send-disabled`, `--composer-clear-color`), send arrow matched to mic, `html.cs-composer-light` & `html.cs-no-composer-rim`; `--chat-user-bubble-border` (`--cs-bubble-border`); independent `--persona-picker-bg` / `--voice-picker-bg`; unified Liquid Glass inner rim across `.t2-pill-shell::after`/synced `.t2-pill-rim-svg`, `.t2-persona::before`/`.t2-audio::before` & `.composer-capsule::before`; `--panel-divider-h: 1.25px`; unified `#ececef` `--panel-title-color`/`--panel-accordion-color`/`--panel-sub-accordion-color`; `#d1d1d1` `--chat-header-icon`), iOS PWA geometry, `.top-header`, popovers, `.chat-feed`, `.bottom-dock::after`, `.msg-note-card`, Note Mode `.chat-preview-panel`, `#tier2Row`, `#composerCapsule`, `#recDeck`, `#handsFreeOverlay`, `.fab-cluster`, base full-screen panel layout, `html.cs-override` bindings.

## styles-panels.css
Role: `#drawer` & `#historyDrawer` (incl. `.history-props-btn` & narrow/desktop 8-button header fit), context menus, iOS modals, `#pinLockOverlay`, Media & Docs manager, Data Backup stats, Layout Mode inspector, lore nodes, Studio Preamp presets, unified settings redesign, `.cs-preset-*`, `.url-combo-input`/`.url-combo-btn`, `.mdd-ep-*`, `.audio-base-card.is-muted-override`, `.stats-gstudio-*`, `#chatPropsPanel`/`.chat-props-*` (unified 28px OLED header, 23px matte plaques, compact 2-line `.chat-props-preview-plaque`, pill rim buttons, frameless Summary accordion, `.chat-props-item-stat`), `.msg-master-badge` (neutral grey ACTIVE style from `--panel-plaque-bg`, no left bar or user border override), `.chat-item-slot-dots`/`.chat-slot-tag`, and `html.cs-override` overrides.

## core.js
Role: catalogs (`CUSTOM_API_PROVIDERS`, `CUSTOM_API_PROVIDER_META`, `PROVIDER_URL_PRESETS`, `WEB_SEARCH_DEFAULTS`, `CHAT_MEMORY_LIMITS`, `HISTORY_COLOR_PRESETS`, `TTS_MODELS`, `TTS_PROFILES`, `STT_MODELS`, `DSP_PRESETS`, `TAG_PACK_*`, `ICONS`, etc.), `APP.state`, `APP.dom`, `APP.bus`, `APP.media`, IndexedDB (`OpenRouterPWA_DB` v5: `kv`, `chats`, `chatArchive`, `ttsCache`, `backups`, `media`), 25-msg tail persistence, SHA-256 hashing, DFS LLM history catalog w/ preset color labels (`resolveHistoryColor`, `formatHistoryColorForCatalog`, `ensureHistoryFolderPath`), `searchHistoryMessagesFull` & anchor scroll helpers (`getChatScrollRecord`, `findArchiveChunkIndexForMessageId`), chat memory slot normalizers (`normalizeChatReference`, `normalizeChatAnchor`, `normalizeChatWorkingDoc`, `normalizeChatDirectives`, `getChatDirectivesCharCount`, `normalizeChatSummary`), unified endpoint/key resolvers, Google AI Studio quota helpers, persona/voice normalization (incl. `masterMode`, `charCardEnabled`), Dynamic Tag Pack, Color Scheme OKLab engine (incl. `chatBubbleBorder`, `personaPickerBg`, `voicePickerBg` & `cs-persona-picker-light`/`cs-voice-picker-light`), audio session helpers, tag/dialogue strippers.
Exports (`APP.core`): IDB CRUD, hydration-locked persistence, archive helpers, chat memory slot normalizers, usage/quota helpers, endpoint/provider/web-search/portable-model resolvers, TTS/Tag Pack/DSP/voice/persona/color/history/formatting helpers.
State keys: `hydrated`, `provider`, `apiKeys`, `customProviderKeys` (`[{ id, apiKey, url }]`), `globalSelfHost`, `customStt`, `webSearch` (`{ enabled, apiKey, customUrl }`), `webSearchAccordionOpen`, `activeLlmEndpointKey`, `geminiQuotas`, `usageLog`, `rateLimitInfo`, `modelRateLimits`, `chatModels`, `endpointModelsCache`, `modelId`, `modelLabel`, `flexEnabled`, `thinking`, `ttsId`, `sttId`, `voicePresets`, `voiceDraft`, `personas`, `personaDraft`, `activeLoreTree`, `chatLoreStates`, `pinMode`, `pinHash`, `globalHistoryAccess`, `colorScheme`, `colorSchemePresets`, `activeColorSchemePreset`, `devShowChatPropsBtn`, backup/chat/folder keys.

## vendor-icons.js
Role: local inline vendor SVG registry with per-instance `<defs>` ID stamping.
Exports (`APP.vendorIcons`): `ICONS`, `stampVendorSvgIds`, `getVendorIconByKey`, `getLlmVendorKey`, `getTtsVendorKey`, `getLlmVendorIcon`, `getTtsVendorIcon`.

## lore.js
Role: Character Card (BOSSBUCKET Passport v1 / V1 / V2 / V3) & Dynamic Lore engine (`kv/lore:<personaId>`), macro resolution, V3 `@@` decorators, `::: ... :::` block compiler, Circuit 1 0ms matcher, `mes_example` parser, V2 JSON export.
Exports (`APP.lore`): tree CRUD, `parseImportFile`, `evaluateTurnLore`, `getLoreToolDefinition`, `executeReadLoreTool`, `runShadowPrefetch`, `exportPersonaAsV2Json`, etc. Bus out: `'lore:changed'`.

## card-codec.js
Role: BOSSBUCKET Optical Passport v1 (`1280×1280` Dual-Carrier PNG) encoder/decoder (`bbCk` + `ccv3` + left optical spine), strict zero-key/zero-endpoint export allowlist, 3-tier LLM matcher, TTS matcher.
Exports (`APP.cardCodec`): `FORMAT_VERSION`, `LAYOUT`, `buildCardPayload`, `encodePassportPng`, `decodePassportFile`, `matchLlmModel`, `matchTtsModel`, etc.

## ui-modal.js
Role: frameless iOS modals (`openTextEditor`, `openColorPicker`, `openSpectrumColorPicker`, `openConfirm`, `openDurationPicker`, `openPinSetup`, `openPinUnlock`, `close`, `isOpen`). Bus in: `'mic:starting'`.

## tts.js
Role: 5-layer TTS engine routed via `getVoiceEndpointConfig` (OpenRouter, ElevenLabs Direct/BYOK, Fish Audio Direct, OpenAI-compatible Custom API & Self-Host), Self-Host voice discovery, canonical WAV + `44100 Hz` Studio Preamp DSP + BS.1770 leveling, byte-budgeted RAM/IDB cache, single `<audio>` + `bgKeepaliveAudio`, WAV/MP3 export.
Exports (`APP.tts`): playback/stream controls, `getVoices`, `resolveVoiceName`, `resolveVoiceApiId`, `ensureValidVoice`, `downloadAudio`, `fetchModels`, `fetchElevenVoices`, `getSelfHostVoices`, `fetchSelfHostVoices`, etc. Bus out: `'usage:added'`, `'tts:*'`.

## stt.js
Role: `MediaRecorder` + live passive waveform/VAD + 16 kHz offline speech DSP + `POST` transcription routed via `getSttEndpointConfig` (OpenRouter default, Cloud API, or Self-Host incl. `whisper.cpp` `/inference`), JSON `text`/`transcription` parsing, OpenRouter-only cost logging, Cyrillic+Latin hallucination filter.
Exports (`APP.stt`): `start`, `stop`, `cancel`, `abortOnBackground`, `releaseStreams`, `hasActiveStreams`, `getActiveStream`, `applyMicLock`. Bus out: `'mic:starting'`, `'memory:pressure'`, `'stt:*'`, `'usage:added'`.

## chat.js
Role: OpenRouter/Gemini balance, quotas & 24h usage (`aggregateUsage24h`, `aggregateGeminiUsage`), multi-provider text LLM discovery & per-endpoint caching (`applyPersonaEndpoint`, `applySelectedModel(..., endpointOverride)`), Anthropic Direct & OpenAI-compat SSE streaming w/ `reasoning_effort` mapping, auto-fallback stripping `stream_options`/`reasoning_effort`/`tools` on 400/422, OpenRouter-only cost calculation & 429 Gemini quota capture, rolling summary on >5m cache expiry, 5m attachment TTL lifecycle, `[[HANDOFF]]`/`[[VOICE]]` directives, 3.5-block KV-cache context (`buildChatRequestMessages`), Master Mode turn isolation (`kind: 'master'`) & `[master_mem]` telemetry, multi-round tool loop (delegating to `APP.chatTools`), SSE → Streaming TTS, and shared `APP._chat` internal bridge.
Exports (`APP.chat`): `sendOrStop`, `abort`, `markInterruptedAudio`, `syncAutoTtsForActiveGeneration`, `ensureStarterGreeting`, `forkChatFromAnchor`, `undoWorkingDoc`, `freezeWorkingDocToRef`, `resetChatSummary`, `getCurrentModel`, `getActiveEndpointConfig`, `getModelsForEndpoint`, `getActiveModels`, `getEndpointCacheEntry`, `applySelectedModel`, `applyPersonaEndpoint`, `fetchModels`, `fetchModelsForEndpoint`, `fetchBalance`, `aggregateUsage24h`, `aggregateGeminiUsage`, etc. Bus out: `'balance:updated'`, `'models:updated'`, `'ai:done'`.

## chat-tools.js
Role: all AI tool schemas, predicates & executors (reads `APP._chat` bridge) — Google AI Studio schema-clean definitions (`web_search`, `switch_llm_model`, sectioned `chat_memory_tool` [w/ `overview`, `summary`, `offset`/`limit` pagination & cross-chat `chat` handle], sectioned `persona_tool` [`base|instructions|card|access`], sectioned `voice_tool` [`base|sampling|tagging|preamp`], history tools [`get_history_catalog`, `read_chat` w/ `around_msg`, client-side full-scan `search_history`, `append_chat_note`, `create_chat`, `create_folder`, `update_history_item`, `delete_history_item` w/ exact-name guard, `update_chat_anchor`]), multi-backend `web_search` executor (Custom URL / Tavily / Serper / OpenRouter / Gemini / OpenAI), and chat memory mutators (`forkChatFromAnchor`, `undoWorkingDoc`, `freezeWorkingDocToRef`, `resetChatSummary`, also attached onto `APP.chat`).
Exports (`APP.chatTools`): tool schema constants, `getHistoryToolsForAccess`, `getPersonaToolsForAccess`, `is*ToolName`, `getToolLiveStatusLabel`, `parseToolArgumentsSafe`, `preResolveBatchHandles`, `execute*ToolCall`, `forkChatFromAnchor`, `undoWorkingDoc`, `freezeWorkingDocToRef`, `resetChatSummary`. Bus out: `'chat:props-changed'`.

## backup.js
Role: storage breakdown, 40 MB safe cap, async v2 gzip `.bbk.gz` backup/restore (incl. `customProviderKeys`, `globalSelfHost`, `customStt`, `webSearch`, `loreTrees`, `media`, `chatArchive`).
Exports (`APP.backup`): `analyzeStorage`, `createManualBackupFile`, `runAutoBackup`, `restoreFromSnapshot`, `restoreFromFile`, `startScheduler`, etc. Bus out: `'backups:updated'`.

## ui-feed.js
Role: Blob-backed attachment intake, lazy image loader, Markdown renderer, 25-msg archive chunk windowing, Master Mode assistant-only badge (plain user styling w/ `kind: 'master'` preserved for context isolation; feed, streaming, Note Mode), Note Mode overlay, in-chat/Note Mode text search.
Exports (`APP.feed`): `render`, `patchStreaming`, `scheduleStreamUpdate`, `renderMarkdown`, `openMediaViewer`, `openPreview`, `openSearch`, `saveCurrentScrollPosition`, `wakeCompositor`, etc. Bus out: `'preview:changed'`.

## ui-spinner.js
Role: reusable OLED minimalist popup list picker for Personas & Voices (3-bar menu icon, independent `--picker-*` math derived from `--persona-picker-bg`/`--voice-picker-bg` w/ `cs-persona-picker-light`/`cs-voice-picker-light`, `.os-master-badge`, inline subtitle icons).
Exports (`APP.spinner`): `open`, `close`, `refresh`, `syncLayout`, `setBottomOffset`, `isOpen`, `isDragging`, `getActiveId`, `getCenteredIndex`.

## ui-controls.js
Role: core UI shell & dock runtime — iOS overlay keyboard/viewport positioning, scroll-to-bottom button, composer auto-expand/draft & send/stop flow, header sync, `#bottomDock` panels, `#tier2Row` swipe collapse + single-layer G2 capsule contour & signature-cached rAF-coalesced SVG rim sync, blind mic swipe-up, borderless confirm dialog, shared accordion/slider helpers, 5-bar voice dock equalizer, global `Escape`/bus routing, and shared `APP._ui` internal bridge.
Exports (`APP.ui`): `syncHeader`, `syncSendButton`, `updateComposerLayout`, `syncViewport`, `syncFloatingPanelsPosition`, `updateScrollBottomBtn`, `setBottomPanel`, `closePersonaPicker`, `isPersonaPickerOpen`, `closeVoicePicker`, `isVoicePickerOpen`, `setTier2Collapsed`, `isTier2Collapsed`, `confirm`, `isKbOpen`, `isEditScrollAnimating`, `cancelEditScroll`.

## ui-popovers.js
Role: all popovers (`openPopover`, `closePopover`, `positionPopover`): header multi-endpoint model accordion, Thinking/Flex, `urlPreset` combobox, `voiceSelfHostVoice`, persona/voice dropdowns & linked-pill layout, backup/media/PIN/STT/Hands-Free pickers, minimalist OLED `•••` message info popover.
Exports (`APP.ui`): `openPopover`, `closePopover`, `renderModelDropdown`.

## ui-voice.js
Role: `#audioPanel` (presets, Speed/Pitch, sampling sliders, Custom Samples, Dynamic TTS Tagging, Studio Preamp, per-voice `Model, API Key and Self-Host`), OLED Voice picker adapter (`APP.spinner`), key-stripped voice clipboard copy/paste, and shared flat shadowless `#voicePresetCtxMenu`.
Exports (`APP.ui`): `syncAudioPanel`, `syncTtsSamplingDisabled`, `selectVoicePreset`, `openVoicePicker`.

## ui-persona.js
Role: `#personaPanel` (`Link Voice`, `Lock Model`/`Lock Reasoning`, `Master Mode`, `Model, API Key and Self-Host`, `Speech Samples`, toggleable `Character Card Bridge` + Dynamic Lore UI, `Visuals` + lightweight OKLab pill contrast cache), OLED Persona picker adapter (`APP.spinner`, `MASTER` badge without vendor logos, chat/speaker subtitle icons), and Optical Passport / V2 Card export & unified import report modals.
Exports (`APP.ui`): `syncPersona`, `selectPersona`, `openPersonaPicker`.

## hands-free.js
Role: full Hands-Free voice loop (`#handsFreeOverlay`/`#handsFreeRingBtn`, `#hfMicScrim`, PCM16 chimes, passive adaptive VAD, ~55fps idle-settling audio-reactive canvas HUD, one-shot DOM control lock, `handsfree:changed` bus event, headset MediaSession/key routing, 10m timeout).
Exports (`APP.handsFree`): `enter`, `exit`, `toggle`, `isActive`, `getPhase`, `handleMediaAction`, `syncExternalState`, `syncPersonaTheme`.

## ui-inspector.js
Role: dev `Layout Mode` utility over `#audioPanel`.
Exports (`APP.inspector`): `open`, `close`, `isOpen`, `resetAll`, `applyPreset`, `buildExportReport`.

## ui-drawer.js
Role: full-screen settings drawer `#drawer`: OpenRouter Key, `Billing & Balance` (speaker icon for TTS), `AI Providers / API Keys` (dynamic `{ apiKey, url }` cards + `Global Self-Host`), `Web Search` (global toggle, active engine display, optional Tavily/Serper key & Custom SearXNG/Worker URL), `Microphone / STT`, `Privacy`, `Media & Docs`, `Data Backup`, `Color Scheme` (presets + overrides incl. bubble border & persona/voice picker bgs).
Exports (`APP.drawer`): `open`, `close`, `isOpen`, `syncSettings`, `syncBalanceBtn`, `syncWebSearch`, `syncMicStt`, `startHandsFreeButtonDetect`, `syncPrivacy`, `syncBackup`, `syncColorScheme`, `syncDevTools`, `renderStats`, `renderMediaManager`, etc.

## ui-history.js
Role: full-screen chat & folder history `#historyDrawer` w/ persistent archive-aware search, slot tags (`A`, `Ref`, `Doc`), sort, share, `#historyPropsBtn` (active strictly for 1 selected chat & 0 folders), swipe-to-Note-Mode, drag-and-drop, and redesigned `#chatPropsPanel` 5-slot Chat Properties manager w/ live `ch · ~tok` counters (live sync on `chat:props-changed`).
Exports (`APP.history`): `open`, `close`, `isOpen`, `openChatProps`, `closeChatProps`, `isChatPropsOpen`, `syncPropsVisibility`, `renderChatList`, `activateChat`, `locateActiveChat`.

## main.js
Role: retried strict IDB hydration (`settings` [incl. `customProviderKeys`, `globalSelfHost`, `customStt`, `webSearch`], `folders`, `chats`, `usageLog`, `modelRateLimits`, `geminiQuotas`, `creditsInfo`, `keyInfo`), migrations, `applyPersonaEndpoint`, startup PIN gate, background fetches, lifecycle memory reclamation.

# INVARIANTS (DO NOT BREAK)
1. **iOS Safari Audio Unlock:** `APP.tts.unlockSync(true)` and chime priming MUST run synchronously inside the tap handler before the first `await`.
2. **No-downsample TTS pipeline:** Server generates 1.0x audio; Studio Preamp DSP + BS.1770 leveling run at `44100 Hz` (stereo when `Space / Air > 0`); pitch baked before filters.
3. **Clean UI vs raw DB:** `msg.plainText` stores raw `{{tag}}`; feed/copy strip TTS tags outside code blocks.
4. **Persisting new settings:** Update 3 places: `APP.state` + `buildSettingsSnapshot` (`core.js`) and `hydrateFromIndexedDB` (`main.js`).
5. **iOS UI constraints & overlay keyboard:** Zero `border`/`outline`; inputs `>= 16px`; `#appShell` never shrinks for keyboard.
6. **Clean LLM history, 3.5-block KV-cache & AI access:** No binaries/audio; Block 1 + 1.5 (Frozen Reference) + 2 (Anchor & Append-Only Summary Episodes) cached; Block 3 ephemeral Working Doc/Directives/lore/Tag Pack; Master Mode turns (`kind: 'master'`) isolated; tool access strictly gated (sectioned reads for Master Mode); zero API keys/endpoints exported in cards or voice clipboard.
7. **Rolling Summary:** Active after >5 min idle on any endpoint/model; warm cache (<5 min) never mutates history/summary; raw messages never deleted.
8. **Lazy Blob Media, Lore & 25-Msg Chat Archive:** Blobs in IDB `media`; lore in `kv/lore:<personaId>`; older 25-msg chunks in `chatArchive`.
9. **Saved Persona Endpoint & Voice Bindings:** Switching/saving personas via `selectPersonaByIndex` / `applyPersonaEndpoint` ALWAYS restores that persona's canonical endpoint (`state.activeLlmEndpointKey`) and `linkedVoice`; manual header endpoint switches are session-only.
10. **Hydration Persistence Lock:** `persistSettings()` / `flushPendingPersistence()` are no-ops while `!state.hydrated`; background `fetchModelsForEndpoint()` never writes `kv/settings`.