# AI PROTOCOL (MANDATORY)
1. **Triage:** If asked to identify files for a task, do NOT write code. Return only the minimal list of files from the map below and briefly state what to change in each.
2. **Batched edits:** For cross-cutting tasks touching 3+ files, lock the spec first (function names, `state` keys, `bus` events) and work bottom-up: `core.js`/`vendor-icons.js`/`lore.js`/`card-codec.js`/`main.js`/`index.html`/`styles-*.css` → engines (`tts.js`/`stt.js`/`chat.js`/`backup.js`) → UI (`ui-*.js`).
3. **Keep map current:** After any code change, check whether files, `APP.*` exports, `state`/IndexedDB keys, DOM IDs, `bus` events, or invariants changed.
4. **Mandatory footer:** End every response with either `CONTRACT.md: no changes` or the complete updated `CONTRACT.md` (strictly in this concise format, limit ≤ 150 lines).

# PROJECT
All-in-one BYOK AI client (OpenRouter + Direct Cloud APIs [OpenAI, Google AI Studio, Anthropic Direct, xAI, DeepSeek, Groq, Custom URL] + Global & per-persona Self-Host + ElevenLabs/Fish Direct/Self-Host TTS + Custom/Self-Host STT): streaming AI chat across all text LLM models with lazy Blob-backed attachments (`Media & Docs` storage manager with on-demand viewing, multi-select deletion, and aspect-preserving missing-file placeholders), multi-endpoint header LLM picker (collapsible `+` accordions when >1 endpoint is configured, cross-endpoint search & active-model auto-scroll), TTS voice playback (Gemini, Grok, ElevenLabs, Fish Audio, HeyGen, Mistral, plus per-voice `Model, API Key and Self-Host` overrides w/ Self-Host voice auto-fetch) via a unified canonical WAV pipeline with Studio Preamp DSP (4 vibe presets, 3 macro sliders 0–100% step 2%, stereo Haas/room render & linked BS.1770 mono/stereo leveling, stereo WAV/MP3 export), per-persona Speech Filter (`all`/`dialogue_only` via `[[say]]...[[/say]]`/`summary_only`), Dynamic TTS Tagging, blind-operation STT + `Microphone / STT` settings (`STT Model`, `Custom STT Provider` [Cloud API / Self-Host incl. `whisper.cpp` `/inference`], `Auto-send pause`, `Hands-free button` + `Cancel / interrupt button` w/ headset tap detector), full Hands-Free voice loop (`hands-free.js` w/ elastic vertical ring swipes, symmetrical action pills, pre-fire audio hold, `audio_paused` & heard-offset interrupt marker), voice presets & AI personas both with OLED minimalist popup list pickers (`ui-spinner.js` / `APP.spinner`) and shared context menu `#voicePresetCtxMenu`, global `AI Providers / API Keys` (`{ id, apiKey, url }` pairs w/ editable URL preset comboboxes + `Global Self-Host`), per-persona `Lock Model`/`Lock Reasoning` + `Model, API Key and Self-Host` (URL combobox + Self-Host) & `Link Voice`, BOSSBUCKET Optical Passport v1 (`1280×1280` Dual-Carrier PNG, zero keys/endpoints exported, cross-endpoint portable model resolver) + V1/V2/V3 Character Card import/export via `Character Card Bridge` (`lore.js`), per-persona `Access to other personas` & `Access to chat history`, `Visuals` + `Color Scheme` override, `Billing & Balance` (OpenRouter balance/24h spend + conditional `Google AI Studio` RPM/TPM/RPD card calibrated from 429 on `America/Los_Angeles` PT day), minimalist OLED `•••` message stats popover (omits OpenRouter `Cost` and displays `Provider` for non-OpenRouter replies), chunked 25-msg tail chat history (`chatArchive` in IDB v5) + multi-provider Rolling Summary compressor, tree-structured chat & folder history in IndexedDB, Note Mode, and local auto-backups + gzip v2 export/import.
**Stack:** zero-build PWA (vanilla HTML/CSS/JS, 100% English UI, US date format) targeting iOS Safari Standalone and GitHub Pages / Cloudflare. Styles split into static `styles-core.css` + `styles-panels.css`; JS modules load via `<script async=false>` with `?v=1.10.11` and communicate via `window.APP` + `APP.bus`.

# LOAD ORDER (index.html)
CSS: inline critical pre-paint lock → `styles-core.css` → `styles-panels.css`
JS: `core.js` → `vendor-icons.js` → `lore.js` → `card-codec.js` → `ui-modal.js` → `tts.js` → `stt.js` → `chat.js` → `backup.js` → `ui-feed.js` → `ui-spinner.js` → `ui-controls.js` → `ui-popovers.js` → `ui-voice.js` → `ui-persona.js` → `hands-free.js` → `ui-inspector.js` → `ui-drawer.js` → `ui-history.js` → `main.js`

# FILE MAP & CONTRACTS

## index.html
Role: static markup (`lang="en"`), critical pre-paint lock (incl. `cs-override`, `cs-pill-light`, `cs-composer-light`, `cs-no-composer-rim`, `cs-collapsed-btn-light`, `cs-collapsed-mode-light`, `cs-bubble-light`), `#topHeader`, `#chatSearchBar`, `#chatFeed`, `#handsFreeOverlay`/`#handsFreeRingBtn` + `#hfTopPill`/`#hfBottomPill`, `#bottomDock` (`#tier2Row` → `#t2PillShell`/`#t2PillClip` + G2 SVG rim `#t2PillRimSvg`/`#t2PillRimGrad`/`#t2PillRimClipPath`/`#t2PillRimStroke` w/ `358×88` default), `#floatingPanelsLayer` (`#audioPanel` w/ `#voiceModelApiAccordion`, `#personaPanel` w/ `#personaCustomApiUrlInput`/`#personaCustomApiUrlPresetBtn`), `#drawer` (`#customProviderKeysList`, `#drawerSelfHost*`, `#micHandsFreeBtn*`, `#micHandsFreeSecBtn*`, `#micCustomStt*`, `#micSelfHostStt*`, `#colorSchemeAccordion` w/ `0/0` & `#181818` pill defaults, `#csPresetRow`/`#csPresetMenu`/`#csPresetFileInput`, `#csPanelBg*`, `#csPillBg*`, `#csCollapsedBtnBg*`, `#csComposerBg*`, `#csChatBubbleBg*`, `#csComposerRimToggle`, `#csChatGradientColor*`, `#colorSchemeRimSection` (`#csRimWidth*`, `#csRimGamma*`, `#csRimBrightness*`), `#colorSchemeTextSection` brightness sliders incl. `#csHeaderIconBright*`, `#csFolderIconBright*`), `#historyDrawer`, `#pinLockOverlay`, popovers & iOS modals.

## styles-core.css
Role: borderless CSS tokens (`--panel-plaque-bg: #2d2d2d` formula tree; independent `--dock-pill-base: #181818` tree for `#tier2Row` w/ `html.cs-pill-light` & translucent dark/custom-bg active mode pill & scrub bar; `--dock-collapsed-btn-*` & `--dock-collapsed-mode-active-*` trees w/ `html.cs-collapsed-btn-light`/`html.cs-collapsed-mode-light`; independent `--dock-capsule-base` w/ `html.cs-composer-light` & `html.cs-no-composer-rim`; `--chat-user-bubble-bg` w/ `html.cs-bubble-light`; unified Liquid Glass inner rim (`--dock-rim-width`, `--dock-rim-gradient`/`-pill`/`-circle` w/ geometry-matched stop remap, hidden on `.has-custom-bg`/`.has-avatar`, bare icon only w/ no ring when open pill has bg without avatar) across `.t2-pill-shell::after`/synced `.t2-pill-rim-svg`, `.t2-persona::before`/`.t2-audio::before` & `.composer-capsule::before`; `--panel-divider-h: 1.25px`; unified `#ececef` `--panel-title-color`/`--panel-accordion-color`/`--panel-sub-accordion-color`; `#d1d1d1` `--chat-header-icon`), iOS PWA geometry, `.top-header`, popovers (incl. shadowless `.info-popover`), `.chat-feed` (open `+150.5px` / collapsed `+118.5px`), `.bottom-dock::after` (open `top:-30px; height:50.5px` / collapsed `-28px`/`48.5px`), `.msg-note-card`, shadowless Note Mode `.chat-preview-panel`, `#tier2Row` (`88px` open / `56px` collapsed, `76px`/`44px` circular `50%` avatar, G2-continuous capsule `R=46/47·halfH, θ=26°` `clip-path: var(--t2-g2-clip)` on `.t2-pill-clip`/`.t2-pill-bg` [backdrop-filter disabled on open G2 pill] + synced `.t2-pill-rim-svg` when open & not `.is-t2-morphing`, `44px` fallback radius), `#composerCapsule` (shadowless), `#recDeck`, `#handsFreeOverlay` (`--hf-dock-clearance: 194px`/`162px` & `audio_paused`), `.fab-cluster`, base full-screen panel layout, `html.cs-override` bindings.

## styles-panels.css
Role: `#drawer` & `#historyDrawer` (Voice-style `Chat History` header w/ single compact 52px scroll-cutoff divider (`--panel-sep-subtle`) under lifted icon bar, `--chat-header-icon` on `.history-ico-btn`/menu titles/`.drawer-brand-name`, shadowless info-popover-matched sort/color/share/preset menus & flat settings action buttons, panel-derived dividers & inverted `.ios-checkbox`, pure grayscale `.chat-item-meta`, color-independent default folder selection plaques), context menus, iOS modals, `#pinLockOverlay`, Media & Docs manager, Data Backup stats, Layout Mode inspector, lore nodes, Studio Preamp presets, unified settings redesign (unified `#ececef` accordions/chevrons across `#drawer`/`#audioPanel`/`#personaPanel`, open-accordion dividers in `#drawer` only, `.cs-preset-*` Color Scheme preset bar & menu), `.url-combo-input`/`.url-combo-btn`, `.mdd-ep-*` multi-endpoint header accordions, `.audio-base-card.is-muted-override`, `.stats-gstudio-*` Google AI Studio billing card, and `html.cs-override` (incl. `--cs-history-title`/`--cs-history-title-sel` & `--cs-folder-icon-filter` on `.chat-folder-icon svg`) overrides.

## core.js
Role: catalogs (`CUSTOM_API_PROVIDERS`, `CUSTOM_API_PROVIDER_META`, `PROVIDER_URL_PRESETS`, `TTS_MODELS`, `TTS_PROFILES` w/ custom OpenAI-compatible fallback, `STT_MODELS`, `DSP_PRESETS`, `TAG_PACK_*`, `ICONS`, etc.), `APP.state`, `APP.dom`, `APP.bus`, `APP.media`, IndexedDB (`OpenRouterPWA_DB` v5: `kv`, `chats`, `chatArchive`, `ttsCache`, `backups`, `media`), 25-msg tail persistence, SHA-256 hashing, DFS LLM history catalog, unified endpoint/key resolvers, Google AI Studio quota helpers, persona/voice normalization, Dynamic Tag Pack, Color Scheme OKLab engine (`--cs-plaque`/`--cs-pill-bg`/`--cs-collapsed-btn-bg`/`--cs-composer-bg`/`--cs-bubble-bg`/`--cs-rim-*`/`--cs-chat-*`/`--cs-note-*`/`--cs-history-title*`/`--cs-header-icon`/`--cs-folder-icon-filter`, `isHexColorLight` flags), audio session helpers, tag/dialogue strippers.
Exports (`APP.core`): IDB CRUD (incl. `msg.heardOffset` in `sanitizeMessageForDB`), hydration-locked persistence, archive helpers, `pruneUsageLog24h` (25h window), `recordUsageEntry`, `normalizeResetTimestampMs`, `captureRateLimitHeaders`, `hasGeminiAiStudioKey`, `getPacificMidnightResetInfo`, `recordGeminiQuotaLimit`, `parseGeminiQuotaError`, `clampHandsFreePauseSec`, `normalizeHandsFreeButton`, `normalizeHandsFreeSecondaryButton`, `getHandsFreeButtonLabel`, endpoint/provider/portable-model resolvers, TTS/Tag Pack/DSP/voice/persona/color/history/formatting helpers.
State keys: `hydrated`, `provider`, `apiKeys`, `customProviderKeys` (`[{ id, apiKey, url }]`), `globalSelfHost`, `customStt`, `activeLlmEndpointKey`, `geminiQuotas`, `usageLog`, `rateLimitInfo`, `modelRateLimits`, `chatModels`, `endpointModelsCache`, `modelId`, `modelLabel`, `flexEnabled`, `thinking`, `ttsId`, `sttId`, `handsFreePauseSec`, `handsFreeButton`, `handsFreeSecondaryButton`, `voicePresets`, `voiceDraft`, `personas`, `personaDraft`, `activeLoreTree`, `chatLoreStates`, `pinMode`, `pinHash`, `globalHistoryAccess`, `colorScheme` (`{ override, warmth, tint, chatBg, menuBg, panelBg, pillBg, collapsedBtnBg, composerBg, chatBubbleBg, composerRim, rimWidth, rimGamma, rimBrightness, chatGradient, chatGradientColor, chatTextBright, historyTitleBright, headerIconBright, folderIconBright }`), `colorSchemePresets`, `activeColorSchemePreset`, backup/chat/folder keys.

## vendor-icons.js
Role: local inline vendor SVG registry with per-instance `<defs>` ID stamping.
Exports (`APP.vendorIcons`): `ICONS`, `stampVendorSvgIds`, `getVendorIconByKey`, `getLlmVendorKey`, `getTtsVendorKey`, `getLlmVendorIcon`, `getTtsVendorIcon`.

## lore.js
Role: Character Card (BOSSBUCKET Passport v1 / V1 / V2 / V3) & Dynamic Lore engine (`kv/lore:<personaId>`), macro resolution, V3 `@@` decorators, `::: ... :::` block compiler, Circuit 1 0ms matcher, `mes_example` parser, V2 JSON export.
Exports (`APP.lore`): tree CRUD, `parseImportFile`, `evaluateTurnLore`, `getLoreToolDefinition`, `executeReadLoreTool`, `runShadowPrefetch`, `exportPersonaAsV2Json`, etc. Bus out: `'lore:changed'`.

## card-codec.js
Role: BOSSBUCKET Optical Passport v1 (`1280×1280` Dual-Carrier PNG) encoder/decoder (`bbCk` + `ccv3` + left optical spine), strict zero-key/zero-endpoint export allowlist (incl. stripping per-voice `customApi*`/`selfHost*`), 3-tier LLM matcher (`exact`/`slug`/`family`), TTS matcher.
Exports (`APP.cardCodec`): `FORMAT_VERSION`, `LAYOUT`, `buildCardPayload`, `encodePassportPng`, `decodePassportFile`, `matchLlmModel`, `matchTtsModel`, etc.

## ui-modal.js
Role: frameless iOS modals (`openTextEditor`, `openColorPicker`, `openSpectrumColorPicker`, `openConfirm`, `openDurationPicker`, `openPinSetup`, `openPinUnlock`, `close`, `isOpen`). Bus in: `'mic:starting'`.

## tts.js
Role: 5-layer TTS engine routed via `getVoiceEndpointConfig` (OpenRouter, ElevenLabs Direct/BYOK w/ global key lookup, Fish Audio Direct `/v1/tts`, OpenAI-compatible Custom API & Self-Host `/v1/audio/speech` w/ `wav→mp3` fallback & endpoint-isolated cache signatures), Self-Host voice discovery (`fetchSelfHostVoices`/`getSelfHostVoices`), canonical WAV + `44100 Hz` Studio Preamp DSP + BS.1770 leveling, byte-budgeted RAM/IDB cache, single `<audio>` + `bgKeepaliveAudio` (kept alive on Hands-Free pause/hold so iOS Now Playing stays bound to headset taps), pre-fire hold-before-play (`setHoldBeforePlay`), heard-progress tracking (`getHeardProgress`), WAV/MP3 export.
Exports (`APP.tts`): `toggle`, `pause`, `resume`, `stop`, `setHoldBeforePlay`, `isHoldBeforePlay`, `isPaused`, `getHeardProgress`, stream controls, `getVoices`, `resolveVoiceName`, `resolveVoiceApiId`, `ensureValidVoice`, `downloadAudio`, `fetchModels`, `fetchElevenVoices`, `getSelfHostVoices`, `fetchSelfHostVoices`, etc. Bus out: `'usage:added'`, `'tts:*'` (incl. `'tts:held'`).

## stt.js
Role: `MediaRecorder` + live passive waveform/VAD + 16 kHz offline speech DSP + `POST` transcription routed via `getSttEndpointConfig` (OpenRouter default, Cloud API, or Self-Host incl. `whisper.cpp` `/inference` w/ `response_format=json`), JSON `text`/`transcription` parsing, OpenRouter-only cost logging, Cyrillic+Latin hallucination filter.
Exports (`APP.stt`): `start`, `stop`, `cancel`, `abortOnBackground`, `releaseStreams`, `hasActiveStreams`, `getActiveStream`, `applyMicLock`. Bus out: `'mic:starting'`, `'memory:pressure'`, `'stt:*'`, `'usage:added'`.

## chat.js
Role: multi-provider text LLM discovery & per-endpoint caching (`getActiveSessionLlmEndpoint`, `models/` strip for Gemini Direct, `resolvePortableModelId`), `applyPersonaEndpoint`, `applySelectedModel(..., endpointOverride)`, Google AI Studio schema-clean tool definitions & `reasoning_effort` mapping, auto-fallback stripping `stream_options`/`reasoning_effort`/`tools` on 400/422 for Direct/Self-Host, OpenRouter-only cost calculation (`cost = 0` & `isOpenRouter: false` for non-OpenRouter), 429 Gemini `parseGeminiQuotaError` capture, `aggregateUsage24h` & `aggregateGeminiUsage`, 3-zone KV-cache context + `msg.heardOffset` interrupt marker injection in LLM history & Rolling Summary without mutating UI, 5-round tool loop, SSE → Streaming TTS.
Exports (`APP.chat`): `sendOrStop`, `abort`, `markInterruptedAudio`, `syncAutoTtsForActiveGeneration`, `getCurrentModel`, `getActiveEndpointConfig`, `getModelsForEndpoint`, `getActiveModels`, `getEndpointCacheEntry`, `applySelectedModel`, `applyPersonaEndpoint`, `fetchModels`, `fetchModelsForEndpoint`, `fetchBalance`, `aggregateUsage24h`, `aggregateGeminiUsage`, etc. Bus out: `'balance:updated'`, `'models:updated'`, `'ai:done'`.

## backup.js
Role: storage breakdown, 40 MB safe cap, async v2 gzip `.bbk.gz` backup/restore (incl. `customProviderKeys`, `globalSelfHost`, `customStt`, `loreTrees`, `media`, `chatArchive`).
Exports (`APP.backup`): `analyzeStorage`, `createManualBackupFile`, `runAutoBackup`, `restoreFromSnapshot`, `restoreFromFile`, `startScheduler`, etc. Bus out: `'backups:updated'`.

## ui-feed.js
Role: Blob-backed attachment intake, lazy image loader, Markdown renderer, 25-msg archive chunk windowing, Note Mode overlay, in-chat/Note Mode text search.
Exports (`APP.feed`): `render`, `patchStreaming`, `scheduleStreamUpdate`, `renderMarkdown`, `openMediaViewer`, `openPreview`, `openSearch`, etc. Bus out: `'preview:changed'`.

## ui-spinner.js
Role: reusable OLED minimalist popup list picker for Personas & Voices.
Exports (`APP.spinner`): `open`, `close`, `refresh`, `syncLayout`, `setBottomOffset`, `isOpen`, `isDragging`, `getActiveId`, `getCenteredIndex`.

## ui-controls.js
Role: core UI shell & dock runtime — iOS overlay keyboard/viewport positioning, scroll-to-bottom button, composer auto-expand/draft & send/stop flow, header sync, `#bottomDock` panels, `#tier2Row` swipe collapse + single-layer G2 capsule contour (`88px` height, `R=46/47·halfH, θ=26°`) & signature-cached rAF-coalesced SVG rim sync (`buildT2PillG2Path`, `syncT2PillG2Contour`, `syncT2PillRimStyle`), blind mic swipe-up, borderless confirm dialog, shared accordion/slider helpers, 5-bar voice dock equalizer (auto-paused in Hands-Free via `handsfree:changed`), global `Escape`/bus routing, and shared `APP._ui` internal bridge.
Exports (`APP.ui`): `syncHeader`, `syncSendButton`, `updateComposerLayout`, `syncViewport`, `syncFloatingPanelsPosition`, `updateScrollBottomBtn`, `setBottomPanel`, `closePersonaPicker`, `isPersonaPickerOpen`, `closeVoicePicker`, `isVoicePickerOpen`, `setTier2Collapsed`, `isTier2Collapsed`, `confirm`, `isKbOpen`, `isEditScrollAnimating`, `cancelEditScroll`.

## ui-popovers.js
Role: all popovers (`openPopover`, `closePopover`, `positionPopover`): header multi-endpoint model accordion (`+` expand, cross-endpoint search, active-model auto-scroll), Thinking/Flex, `urlPreset` combobox, `voiceSelfHostVoice`, persona/voice dropdowns & linked-pill layout, backup/media/PIN/STT/Hands-Free primary & secondary button pickers (w/ collision auto-swap), minimalist OLED `•••` message info popover (shows `Provider`, hides `Cost` when `usage.isOpenRouter === false`).
Exports (`APP.ui`): `openPopover`, `closePopover`, `renderModelDropdown`.

## ui-voice.js
Role: `#audioPanel` (presets, Speed/Pitch, sampling sliders, Custom Samples, Dynamic TTS Tagging, Studio Preamp, per-voice `Model, API Key and Self-Host`), OLED Voice picker adapter (`APP.spinner`), key-stripped voice clipboard copy/paste, and shared flat shadowless `#voicePresetCtxMenu`.
Exports (`APP.ui`): `syncAudioPanel`, `syncTtsSamplingDisabled`, `selectVoicePreset`, `openVoicePicker`.

## ui-persona.js
Role: `#personaPanel` (`Link Voice`, `Lock Model`/`Lock Reasoning`, `Model, API Key and Self-Host`, `Speech Samples`, `Character Card Bridge` + Dynamic Lore UI, `Visuals` + lightweight OKLab pill contrast cache), OLED Persona picker adapter (`APP.spinner`), and Optical Passport / V2 Card export & unified import report modals.
Exports (`APP.ui`): `syncPersona`, `selectPersona`, `openPersonaPicker`.

## hands-free.js
Role: full Hands-Free voice loop (`#handsFreeOverlay`/`#handsFreeRingBtn` w/ compositor-only rubber-band vertical swipes + symmetrical flat zero-blur `#hfTopPill`/`#hfBottomPill`, `#hfMicScrim`, PCM16 chimes, passive adaptive VAD, ~55fps idle-settling audio-reactive canvas HUD settling to 0fps in `idle` & `audio_paused`, tap/1× pause-resume & pre-fire audio hold in `thinking`/`generating`, swipe-down/2× cancel-or-interrupt w/ `markInterruptedAudio` → immediate mic restart, one-shot DOM control lock, `handsfree:changed` bus event, primary+secondary headset MediaSession/key routing, 10m timeout).
Exports (`APP.handsFree`): `enter`, `exit`, `toggle`, `isActive`, `getPhase`, `handleMediaAction`, `syncExternalState`, `syncPersonaTheme`.

## ui-inspector.js
Role: dev `Layout Mode` utility over `#audioPanel`.
Exports (`APP.inspector`): `open`, `close`, `isOpen`, `resetAll`, `applyPreset`, `buildExportReport`.

## ui-drawer.js
Role: full-screen settings drawer `#drawer`: OpenRouter Key, `Billing & Balance` (OpenRouter spend + conditional `Google AI Studio` RPM/TPM/RPD quota card w/ PT reset & 15s tick), `AI Providers / API Keys` (dynamic `{ apiKey, url }` cards w/ URL preset combobox & per-key refresh + `Global Self-Host`), `Microphone / STT` (default STT + `Custom STT Provider` API/Self-Host + `Hands-free button` & `Cancel / interrupt button` w/ dual-slot tap detector), `Privacy`, `Media & Docs`, `Data Backup`, `Color Scheme` (warmth/tint sliders, color pickers w/ copy/paste, gradient toggle & color, `Rim Effect`, `Text Brightness`, preset dropdown & `Save` export).
Exports (`APP.drawer`): `open`, `close`, `isOpen`, `syncSettings`, `syncBalanceBtn`, `syncMicStt`, `startHandsFreeButtonDetect`, `syncPrivacy`, `syncBackup`, `syncColorScheme`, `renderStats`, `renderMediaManager`, etc.

## ui-history.js
Role: full-screen chat & folder history `#historyDrawer` w/ persistent archive-aware search, sort, share, swipe-to-Note-Mode (panel-formula underlay badge), drag-and-drop.
Exports (`APP.history`): `open`, `close`, `isOpen`, `renderChatList`, `activateChat`, `locateActiveChat`.

## main.js
Role: retried strict IDB hydration (`settings` [incl. `customProviderKeys`, `globalSelfHost`, `customStt`, `handsFreeSecondaryButton`], `folders`, `chats`, `usageLog`, `modelRateLimits`, `geminiQuotas`, `creditsInfo`, `keyInfo`), migrations, `applyPersonaEndpoint`, startup PIN gate, background fetches, lifecycle memory reclamation.

# INVARIANTS (DO NOT BREAK)
1. **iOS Safari Audio Unlock:** `APP.tts.unlockSync(true)` and chime priming MUST run synchronously inside the tap handler before the first `await`.
2. **No-downsample TTS pipeline:** Server generates 1.0x audio; Studio Preamp DSP + BS.1770 leveling run at `44100 Hz` (stereo when `Space / Air > 0`); pitch baked before filters.
3. **Clean UI vs raw DB:** `msg.plainText` stores raw `{{tag}}`; feed/copy strip TTS tags outside code blocks.
4. **Persisting new settings:** Update 3 places: `APP.state` + `buildSettingsSnapshot` (`core.js`) and `hydrateFromIndexedDB` (`main.js`).
5. **iOS UI constraints & overlay keyboard:** Zero `border`/`outline`; inputs `>= 16px`; `#appShell` never shrinks for keyboard.
6. **Clean LLM history, 3-zone KV-cache & AI access:** No binaries/audio; Zone 1 frozen; Zone 2 history; Zone 3 ephemeral lore/directives/Tag Pack; tool access strictly gated; zero API keys/endpoints exported in cards or voice clipboard.
7. **Rolling Summary:** Active after >5 min idle on any endpoint/model; warm cache (<5 min) never mutates history/summary; raw messages never deleted.
8. **Lazy Blob Media, Lore & 25-Msg Chat Archive:** Blobs in IDB `media`; lore in `kv/lore:<personaId>`; older 25-msg chunks in `chatArchive`.
9. **Saved Persona Endpoint & Voice Bindings:** Switching/saving personas via `selectPersonaByIndex` / `applyPersonaEndpoint` ALWAYS restores that persona's canonical endpoint (`state.activeLlmEndpointKey`) and `linkedVoice`; manual header endpoint switches are session-only.
10. **Hydration Persistence Lock:** `persistSettings()` / `flushPendingPersistence()` are no-ops while `!state.hydrated`; background `fetchModelsForEndpoint()` never writes `kv/settings`.