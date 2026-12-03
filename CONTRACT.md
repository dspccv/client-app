# AI PROTOCOL (ОБЯЗАТЕЛЬНО)
1. **Триаж:** если просят определить файлы под задачу — код НЕ пиши. Верни только минимальный список файлов из карты ниже и кратко укажи, что менять в каждом.
2. **Правки по пачкам:** для сквозных задач на 3+ файла сначала зафиксируй спеку (имена функций, ключей `state`, событий `bus`) и двигайся снизу вверх: `core.js`/`main.js`/`index.html` → движки (`tts.js`/`stt.js`/`chat.js`) → UI (`ui-*.js`).
3. **Актуальность карты:** после любой правки кода проверь, изменились ли файлы, экспорты `APP.*`, ключи `state`/IndexedDB, DOM ID, события `bus` или инварианты.
4. **Обязательный итог:** в конце ответа напиши либо `CONTRACT.md: без изменений`, либо выдай обновлённый `CONTRACT.md` целиком (строго в этом же сжатом формате, лимит ≤ 150 строк).

# ПРОЕКТ
Комбайн-клиент для ИИ на пользовательских API-ключах (OpenRouter + Direct/Custom + ElevenLabs BYOK): текстовый AI-чат со стримингом и вложениями, озвучка сообщений (TTS: Gemini, Grok, ElevenLabs, Fish Audio) с единым каноническим WAV-конвейером, настройками скорости/питча/семплинга/seed, импортом голосов, Fish Audio Voice ID и MP3-сэмплов с транскриптом, голосовой ввод (STT), сохранение пресетов голоса, AI-персоны и истории чатов локально в IndexedDB.
**Стек:** zero-build PWA (vanilla HTML/CSS/JS) под iOS Safari Standalone и GitHub Pages. Модули грузятся через `<script async=false>` с общим `?v=Date.now()` и общаются через глобальный неймспейс `window.APP` + шину `APP.bus`.

# ПОРЯДОК ЗАГРУЗКИ (index.html)
`core.js` → `tts.js` → `stt.js` → `chat.js` → `ui-feed.js` → `ui-controls.js` → `ui-drawer.js` → `main.js`

# КАРТА ФАЙЛОВ И КОНТРАКТЫ

## index.html
Role: статическая разметка, все базовые CSS-токены (`:root`), z-index слои, frame-0 iOS standalone height lock, кэш-бастинг загрузчик модулей.
Static DOM: `#appShell`, `#topHeader`, `#chatFeed`, `#dockScrim`, `#bottomDock`, `#scrollBottomBtn`, `#tier2Row`, `#ttsScrubBar`, `#composerCapsule`, `#floatingPanelsLayer`, `#audioPanel`, `#personaPanel`, `#drawer`, `#popoverMenu`, `#ctxMenu`, `#toast`.

## core.js
Role: каталоги (`TTS_MODELS` вкл. `heygen/heygen-voice-1`, `heygen-voice-1-turbo`, `heygen-voice-1-turbo:free`, `mistralai/voxtral-mini-tts-3-0`, `voxtral-mini-tts-2603`, `fish-audio/drama-3`, `s2.1-pro`, `s2.1-pro-free:free`, `s2-pro`, `s1`; `TTS_PROFILES` с per-provider caps/chunk/format/pcmRate; `ELEVEN_BYOK_MODEL_ID`; `STT_MODELS`; `ICONS`), `APP.state`, `APP.dom`, `APP.bus`, IndexedDB (`OpenRouterPWA_DB` v2: `kv`, `chats`, `ttsCache`), персистенция (вкл. `lastApiAt` и `summary` на объекте чата в `sanitizeChatForDB`), нормализация voice-пресетов и `aiHistoryAccess`, IR-константы и вырезание TTS-тегов, общий iOS `audioSession` + `AudioContext`, форматирование дат последнего поста, утилиты.
Exports (`APP.core`): `openDB`, `idbGet`, `idbGetAll`, `idbPut`, `idbDeleteMany`, `buildSettingsSnapshot`, `persistSettings(imm?)`, `readNavState`, `saveNavState`, `recordChatScrollPosition(id,y,imm?)`, `flushPendingPersistence`, `sanitizeChatForDB`, `persistChat(chat)`, `pruneUsageLog24h`, `recordUsageEntry`, `normalizeResetTimestampMs`, `captureRateLimitHeaders`, `getTtsProfile(ttsId)`, `clampTtsTemperature/TopP/TopK(v, ttsId?)`, `normalizeTtsSeed`, `normalizeAiHistoryAccess`, `clampDspBipolar20`, `clampDspCompressorPercent`, `normalizeVoiceSamples`, `normalizeVoicePreset`, `ttsModelSupportsSamplingParams`, `getActiveTtsSamplingParams`, `formatTtsSamplingKey`, `formatUsd3`, `formatCompactInt`, `clearWindowSelection`, `isEditableTarget`, `showToast`, `formatCompactTimestamp`, `formatAbsoluteChatDate`, `getChatLastPostMs`, `formatChatDateLabel`, `formatMMSS`, `getActiveChat`, `createNewChatObject(opts?)`, `copyToClipboard`, `escapeHtml`, `pluralChats`, `sortChatsPinnedFirst`, `setAudioSessionType`, `setPreservesPitch`, `getDecodeAudioContext`, `closeDecodeAudioContext`, `getSharedDecodeAudioCtx`, `isPersonaTtsTagsActive`, `stripWhitelistedTtsTags`, `stripTtsTagsOutsideCode`, `sanitizeTextForLlmHistory`, `parseResponseErrorText`.
Exports (`APP.bus`): `on(ev, fn)`, `off(ev, fn)`, `emit(ev, payload)`.
State keys (`kv.settings` + `kv.folders` + `chats` с полями `folderId,color,pinned,meta,lastApiAt,summary{text,uptoMsgId,sourceChars,updatedAt}` + sync `localStorage` `OpenRouterPWA_NavState_v1` `{activeChatId,scrollByChatId}`): `provider`, `apiKeys{openrouter,customUrl,elevenlabs}`, `activeChatId`, `nextOrder`, `folders[{id,name,parentId,pinned,color,order,meta}]`, `modelId`, `modelLabel`, `flexEnabled`, `thinking`, `ttsId`, `sttId`, `morphId`, `dspFilter`, `dspReverb`, `dspEcho`, `dspCompressor`, `autoTts`, `aiHistoryAccess` (`'off'|'read'|'read_write'`, скрытый рубильник доступа ИИ к истории/папкам/атрибутам — пока без UI в Settings, дефолт `'read_write'`), `activeVoicePreset`, `voicePresets[k]{name,ttsId,voice,speed,pitch,voiceId,samples,sampleTranscript,temperature,topP,topK,seed,morphId,dspFilter,dspReverb,dspEcho,dspCompressor}`, `activePersonaIndex`, `personas[{name,instructions,ttsTags}]`.

## tts.js
Role: 5-слойный TTS-движок: (1) IR-компилятор тегов (`grok`, `gemini`, `eleven` v3+, `mistral` `[pace=*]`, `fish`→чистый текст), per-model чанкер (`fish` 155/175, `heygen` 420/680, `mistral` 450/650, `gemini` 690/950), провайдерские адаптеры OpenRouter (`/audio/speech`, top-level `temperature`/`top_p`/`top_k`/`seed` с авто-откатом, Fish/HeyGen `input_references`, HeyGen `pcm` 44.1 kHz mono) и ElevenLabs BYOK; (2) `ingestToCanonicalWav` (WAV чинит `RIFF`/`data`; MP3 хранится нетронутым в кэше `v5::` без даунсемплинга (для Fish всегда `mp3`, склейка 2–3 сэмплов через `OfflineAudioContext.startRendering` на `44100 Hz`), а при `pitch!=1.0` лениво декодится через `OfflineAudioContext` на родных `44100 Hz`); (3) `buildPatchedPlaybackSource` (всегда прогоняет чанки через активное выравнивание громкости RMS + soft limiter вне зависимости от галки `dspFilter`; при `dspFilter`/`morph`/`pitch!=1` запекает `pitch` на входе офлайн `OfflineAudioContext` `44100 Hz` ДО EQ/Morph/Reverb(-20..+20)/Deep Echo(-20..+20)/Compressor(0..100)); (4) единый `<audio>`-плеер с 1-chunk lookahead, скраб-баром и отпусканием `AVAudioSession` в `'ambient'` в простое/паузе; (5) экспорт буферизированных чанков сообщения в MP3 (`lamejs` + WSOLA speed compensation) через меню `•••`.
Exports (`APP.tts`): `toggle(msgId, fromUserGesture?)`, `stop()`, `releaseIdleAudio()`, `unlockSync(forcePrime?)`, `applyLiveSpeed()`, `repatchPitch(forcePlay?)`, `seekPercent(pct)`, `updateIcons()`, `applyBtnState(btn, msgId)`, `getVoices(ttsId)`, `resolveVoiceName(ttsId, id)`, `resolveVoiceApiId(ttsId, id)`, `ensureValidVoice()`, `downloadAudio(msgId)`, `getBufferedStatus(msgId)`, `preloadMp3Encoder()`, `fetchModels()`, `fetchElevenVoices()`.
DOM owned: `#ttsScrubBar`, `#scrubPlayBtn`, `[data-tts-btn]`.
Bus in: `'mic:starting'` → `stop()`, `'ai:done'` → авто-старт если `state.autoTts && state.micState === 'idle'`.
Bus out: `'usage:added'`.

## stt.js
Role: `MediaRecorder`, реестр `activeMicStreams` без утечек, авто-сброс при уходе в фон и возврат `AVAudioSession` в `'ambient'`, `POST /audio/transcriptions`, полный UI-лок (`applyAppMicLock`), record-to-send.
Exports (`APP.stt`): `start()`, `stop(autoSend?)`, `abortOnBackground()`, `releaseStreams(restorePlayback?)`, `hasActiveStreams()`, `applyMicLock(mode)`.
DOM owned: `#btn-mic`, `#micStatusBar`, `#micStatusTimer`, `#micStatusHint`, `#recDot`.
Bus out: `'mic:starting'`, `'usage:added'`.

## chat.js
Role: загрузка моделей Gemini (`/models`, `/endpoints`, overrides v3 вкл. `supportsTools` и `supportsPromptCaching`), баланс (`/credits`, `/key`), 24ч-агрегация трат, сборка `messages` (персона + авто-подклейка `TTS_TAGS_SYSTEM_PROMPT` при `ttsTags=true` + клиентский протокол вложений/прав доступа + explicit `cache_control: ephemeral` в 2 точках `system` + хвост истории / тяжёлый 1-й ход без `[client_note]` для всех OpenRouter-моделей вкл. `google/*` с авто-откатом), Rolling Summary при протухании кэша (`>5 мин`) жёстко только для платных моделей Argon, Neon, Hydrogen, Carbon и Pro (все остальные — без стрипа; сжатие старой истории кроме последних 6 сообщений через дешёвую Flash-модель с динамическим бюджетом 12–15%, потолок 6000 симв., сброс при edit/retry затронутой ветки), 5-мин TTL-выгрузка вложений в текстовые заглушки (с авто-выгрузкой legacy-вложений старых чатов) с переспросом через 1 ход и скрытыми тегами `[att:keep]`/`[att:offload]`, AI workspace tool `create_chat` под гейтом `state.aiHistoryAccess`, SSE-стриминг с `delta.tool_calls`, edit/retry/abort.
Exports (`APP.chat`): `sendOrStop()`, `abort(notify?, removeIfEmpty?)`, `cancelStreamHandle()`, `startEdit(msgId)`, `cancelEdit()`, `submitEdit(msgId)`, `retryUser(msgId)`, `retryAssistant(msgId)`, `getCurrentModel()`, `getAvailableThinkingLevels(m?)`, `coerceThinking(m?)`, `applySelectedModel(m, persist?)`, `deriveThinkingLevels(raw)`, `applyModelCapsOverride(m)`, `isBatchModelMeta(raw)`, `fetchModels(fb?)`, `fetchBalance(fb?)`, `scheduleBalanceRefresh()`, `getDisplayBalance()`, `getDailyFreeQuotaLimit()`, `getResetCountdownHHMM(ms?)`, `aggregateUsage24h()`.
Bus in: `'usage:added'` → `scheduleBalanceRefresh()`.
Bus out: `'balance:updated'`, `'models:updated'`, `'ai:done'` (`{msgId}`).

## ui-feed.js
Role: стили вложений/лайтбокса, скрытый file input + сжатие фото + `#attachTray`, лайтбокс `#imgLightbox`, Markdown-рендерер, рендер ленты и rAF-патчинг стрима.
Exports (`APP.feed`): `render(scroll?, opts?)`, `patchStreaming(msg)`, `scheduleStreamUpdate(msg)`, `renderMarkdown(md, streaming?)`, `isSafeImageUrl(url)`, `openLightbox(src, title?)`, `closeLightbox()`, `isLightboxOpen()`, `openFilePicker()`, `renderAttachTray()`, `processFiles(fileList)`.
DOM owned: `#chatFeed`, `#attachFileInput`, `#attachTray`, `#imgLightbox`.

## ui-controls.js
Role: хедер, оверлей-клавиатура iOS (`syncViewport`), scroll-to-bottom, авто-расширение композера, поповеры (`model`, `thinking`, `voicePreset`, `tts`, `voice`, `stt`, `morph`, `info`), панель Audio: верхняя панель `[Preset v][Trash][Copy (i+1)][Save]`, поля сверху (`Name`, `TTS`, динамические `Voice`/`Voice ID`/`Samples [+]`/`Script`/`Seed`), единый блок слайдеров (`Speed`, `Pitch`, динамические `Temperature`/`Top P`/`Top K` с double-tap сбросом) с полным скрытием неподдерживаемых контролов по `TTS_PROFILES.caps`, панель Persona + `Auto TTS Tags`, `Escape`.
Exports (`APP.ui`): `syncHeader()`, `syncAudioPanel()`, `syncTtsSamplingDisabled()`, `syncPersona()`, `syncSendButton()`, `updateComposerLayout()`, `syncViewport()`, `syncFloatingPanelsPosition()`, `updateScrollBottomBtn()`, `setBottomPanel(name|null)`, `openPopover(type, anchor, payload?)`, `closePopover()`, `confirm(opts)`, `isKbOpen()`, `isEditScrollAnimating()`, `cancelEditScroll(clearPad?)`, `renderModelDropdown()`.
DOM owned: `#modelBtnLabel`, `#thinkingBtnLabel`, `#audioPanel`, `#voicePresetSelectBtn`, `#deleteVoicePresetBtn`, `#copyVoicePresetBtn`, `#voicePresetNameInput`, `#ttsVoiceIdInput`, `#ttsSamplesList`, `#ttsSamplesAddBtn`, `#ttsSamplesFileInput`, `#ttsSampleTranscriptInput`, `#ttsSeedInput`, `#ttsTempSlider`, `#ttsTopPSlider`, `#ttsTopKSlider`, `#dspControlsGroup`, `#dspFilterToggleBtn`, `#dspEffectsSliders`, `#dspReverbSlider`, `#dspEchoSlider`, `#dspCompSlider`, `#infoDownloadAudioBtn`, `#personaPanel`, `#personaTtsTagsToggleBtn`, `#popoverMenu`, `#confirmModal`, `#composerCapsule`.
Bus in: `'models:updated'`, `'mic:starting'`.

## ui-drawer.js
Role: боковая шторка `#drawer`, провайдер/API-ключи, аккордеон `Balance & Billing`, список чатов (с динамической датой последнего поста через `formatChatDateLabel`), свайп-выделение, массовое удаление, long-press контекстное меню (Rename + Pin), New Chat.
Exports (`APP.drawer`): `open()`, `close()`, `isOpen()`, `renderChatList()`, `syncSettings()`, `syncBalanceBtn()`, `renderStats()`, `closeContextMenu()`, `setLastFetchedOrKey(k)`.
DOM owned: `#drawer`, `#statsPanel`, `#chatList`, `#ctxMenu`, `#orKeyInput`, `#customUrlInput`, `#elevenKeyInput`, `#btn-new-chat`, `#btn-menu`.
Bus in: `'balance:updated'`, `'models:updated'`.

## main.js
Role: гидрация `IndexedDB` (вкл. динамические `voicePresets`, `aiHistoryAccess`, `folders`), первичная синхронизация UI, установка `AVAudioSession` в `'ambient'` на старте, фоновый фетч моделей/баланса/голосов, хуки `visibilitychange` и `pagehide`.
Exports: нет (точка входа).

# ИНВАРИАНТЫ (НЕ ЛОМАТЬ)
1. **iOS Safari Audio Unlock:** `APP.tts.unlockSync(true)` вызывается СИНХРОННО внутри обработчика клика до первого `await`.
2. **Аудио-тракт TTS без даунсемплинга:** сервер ВСЕГДА генерирует 1.0x звук (для Fish `speed` не отправляется); активное выравнивание громкости RMS + soft limiter выполняется всегда по умолчанию на родных `44100 Hz` (без живого `AudioContext`), а при включённом `DSP Filtering` / `Morph` / `pitch!=1` питч запекается до фильтров в `OfflineAudioContext`.
3. **Чистый UI vs сырая БД:** в `msg.plainText` хранится сырой ответ с IR-тегами (скрытые теги `[att:keep]`/`[att:offload]` вырезаются до записи); в ленте и при копировании теги всегда вырезаются.
4. **Персистенция новых настроек:** обновлять 3 места: `APP.state` + `buildSettingsSnapshot` (`core.js`) и `hydrateFromIndexedDB` (`main.js`).
5. **iOS UI-ограничения и клавиатура-оверлей:** ноль `border`/`outline`; `<input>`/`<textarea>` строго `>= 16px`; `#appShell` никогда не сжимается под клавиатуру (`#bottomDock` поднимается только для `#chatInput`, остальные панели/шторка/лента скроллятся или сдвигаются лишь при реальном перекрытии с потолком ниже safe-area).
6. **Чистота истории LLM и доступ ИИ:** без бинарников/аудио STT/TTS; при `ttsTags=false` вырезать теги из прошлых ответов ассистента; любые операции ИИ над историей/папками/атрибутами обязаны проверять `state.aiHistoryAccess` на клиенте до мутации IndexedDB.
7. **Rolling Summary (стрип истории):** активен строго для платных флагманов Argon, Neon, Hydrogen, Carbon и Pro (все остальные модели, вкл. Flash/Lite/`:free`, работают без стрипа); в живом окне кэша (<5 мин) история и сводка не мутируются; сырые сообщения в IndexedDB никогда не удаляются.