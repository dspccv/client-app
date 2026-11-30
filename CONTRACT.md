# AI PROTOCOL (ОБЯЗАТЕЛЬНО)
1. **Триаж:** если просят определить файлы под задачу — код НЕ пиши. Верни только минимальный список файлов из карты ниже и кратко укажи, что менять в каждом.
2. **Правки по пачкам:** для сквозных задач на 3+ файла сначала зафиксируй спеку (имена функций, ключей `state`, событий `bus`) и двигайся снизу вверх: `core.js`/`main.js`/`index.html` → движки (`tts.js`/`stt.js`/`chat.js`) → UI (`ui-*.js`).
3. **Актуальность карты:** после любой правки кода проверь, изменились ли файлы, экспорты `APP.*`, ключи `state`/IndexedDB, DOM ID, события `bus` или инварианты.
4. **Обязательный итог:** в конце ответа напиши либо `CONTRACT.md: без изменений`, либо выдай обновлённый `CONTRACT.md` целиком (строго в этом же сжатом формате, лимит ≤ 150 строк).

# ПРОЕКТ
Комбайн-клиент для ИИ на пользовательских API-ключах (в базовой версии OpenRouter + Direct/Custom + ElevenLabs BYOK): текстовый AI-чат со стримингом и вложениями, озвучка сообщений (TTS) от разных провайдеров с настройками скорости/питча/семплинга, импортом голосов и кастомных аудио-семплов, голосовой ввод (STT), сохранение пресетов AI-персоны, настроек голоса и истории чатов локально в IndexedDB.
**Стек:** zero-build PWA (vanilla HTML/CSS/JS) под iOS Safari Standalone и GitHub Pages. Модули грузятся через `<script async=false>` с общим `?v=Date.now()` и общаются через глобальный неймспейс `window.APP` + шину `APP.bus`.

# ПОРЯДОК ЗАГРУЗКИ (index.html)
`core.js` → `tts.js` → `stt.js` → `chat.js` → `ui-feed.js` → `ui-controls.js` → `ui-drawer.js` → `main.js`

# КАРТА ФАЙЛОВ И КОНТРАКТЫ

## index.html
Role: статическая разметка, все базовые CSS-токены (`:root`), z-index слои, frame-0 iOS standalone height lock, кэш-бастинг загрузчик модулей.
Static DOM: `#appShell`, `#topHeader`, `#chatFeed`, `#dockScrim`, `#bottomDock`, `#scrollBottomBtn`, `#tier2Row`, `#ttsScrubBar`, `#composerCapsule`, `#floatingPanelsLayer`, `#audioPanel`, `#personaPanel`, `#drawer`, `#popoverMenu`, `#ctxMenu`, `#toast`.

## core.js
Role: каталоги (`TTS_MODELS`, `ELEVEN_BYOK_MODEL_ID`, `STT_MODELS`, `FALLBACK_GEMINI_MODELS`, `ICONS`), `APP.state`, `APP.dom` (60 DOM-ссылок), `APP.bus`, IndexedDB (`OpenRouterPWA_DB` v2: сторы `kv`, `chats`, `ttsCache`), персистенция настроек/чатов/usage, IR-константы и вырезание TTS-тегов, общий iOS `audioSession` + `AudioContext`, утилиты, глобальный lock выделения iOS.
Exports (`APP.core`): `openDB`, `idbGet`, `idbGetAll`, `idbPut`, `idbDeleteMany`, `buildSettingsSnapshot`, `persistSettings(imm?)`, `sanitizeChatForDB`, `persistChat(chat)`, `pruneUsageLog24h`, `recordUsageEntry`, `normalizeResetTimestampMs`, `captureRateLimitHeaders`, `clampTtsTemperature/TopP/TopK`, `ttsModelSupportsSamplingParams`, `getActiveTtsSamplingParams`, `formatTtsSamplingKey`, `formatUsd3`, `formatCompactInt`, `clearWindowSelection`, `isEditableTarget`, `showToast`, `formatCompactTimestamp`, `formatMMSS`, `getActiveChat`, `createNewChatObject`, `copyToClipboard`, `escapeHtml`, `pluralChats`, `sortChatsPinnedFirst`, `setAudioSessionType`, `setPreservesPitch`, `getDecodeAudioContext`, `closeDecodeAudioContext`, `getSharedDecodeAudioCtx`, `isPersonaTtsTagsActive`, `stripWhitelistedTtsTags`, `stripTtsTagsOutsideCode`, `sanitizeTextForLlmHistory`, `parseResponseErrorText`.
Exports (`APP.bus`): `on(ev, fn)`, `off(ev, fn)`, `emit(ev, payload)`.
State keys (persisted in `kv.settings`): `provider`, `apiKeys{openrouter,customUrl,elevenlabs}`, `activeChatId`, `nextOrder`, `modelId`, `modelLabel`, `flexEnabled`, `thinking`, `ttsId`, `sttId`, `morphId`, `autoTts`, `activeVoicePreset`, `voicePresets`, `activePersonaIndex`, `personas[{name,instructions,ttsTags}]`.

## tts.js
Role: компилятор канонического IR тегов под провайдеров (`grok` `[ev]`+`<paired>`, `gemini` inline, `elevenlabs` v3+ inline, остальные → чистый текст), чанкинг с fast-start и защитой тегов, WAV-парсер/энкодер и неразрушающий RIFF pitch/speed-патч, кэш `ttsCache` (RAM + IDB LRU), загрузка голосов/форматов, одиночный `<audio>`-плеер с 1-chunk lookahead и скраб-бар.
Exports (`APP.tts`): `toggle(msgId, fromUserGesture?)`, `stop()`, `unlockSync(forcePrime?)`, `applyLiveSpeed()`, `repatchPitch(forcePlay?)`, `seekPercent(pct)`, `updateIcons()`, `applyBtnState(btn, msgId)`, `getVoices(ttsId)`, `resolveVoiceName(ttsId, id)`, `resolveVoiceApiId(ttsId, id)`, `ensureValidVoice()`, `fetchModels()`, `fetchElevenVoices()`.
DOM owned: `#ttsScrubBar`, `#scrubPlayBtn`, `[data-tts-btn]`.
Bus in: `'mic:starting'` → `stop()`, `'ai:done'` → авто-старт если `state.autoTts && state.micState === 'idle'`.
Bus out: `'usage:added'`.

## stt.js
Role: `MediaRecorder`, реестр `activeMicStreams` без утечек, авто-сброс при уходе в фон, `POST /audio/transcriptions`, полный UI-лок приложения (`applyAppMicLock`), record-to-send (тап Send во время записи).
Exports (`APP.stt`): `start()`, `stop(autoSend?)`, `abortOnBackground()`, `releaseStreams(restorePlayback?)`, `hasActiveStreams()`, `applyMicLock(mode)`.
DOM owned: `#btn-mic`, `#micStatusBar`, `#micStatusTimer`, `#micStatusHint`, `#recDot`.
Bus out: `'mic:starting'`, `'usage:added'`.

## chat.js
Role: загрузка и кэш моделей Gemini (`/models`, `/endpoints`, overrides), баланс (`/credits`, `/key`), 24ч-агрегация трат, сборка `messages` (персона + авто-подклейка `TTS_TAGS_SYSTEM_PROMPT` при `ttsTags=true` + prompt caching `ephemeral` + вложения image/pdf/text), SSE-стриминг, edit/retry/abort.
Exports (`APP.chat`): `sendOrStop()`, `abort(notify?, removeIfEmpty?)`, `cancelStreamHandle()`, `startEdit(msgId)`, `cancelEdit()`, `submitEdit(msgId)`, `retryUser(msgId)`, `retryAssistant(msgId)`, `getCurrentModel()`, `getAvailableThinkingLevels(m?)`, `coerceThinking(m?)`, `applySelectedModel(m, persist?)`, `deriveThinkingLevels(raw)`, `applyModelCapsOverride(m)`, `isBatchModelMeta(raw)`, `fetchModels(fb?)`, `fetchBalance(fb?)`, `scheduleBalanceRefresh()`, `getDisplayBalance()`, `getDailyFreeQuotaLimit()`, `getResetCountdownHHMM(ms?)`, `aggregateUsage24h()`.
Bus in: `'usage:added'` → `scheduleBalanceRefresh()`.
Bus out: `'balance:updated'`, `'models:updated'`, `'ai:done'` (`{msgId}`).

## ui-feed.js
Role: динамические стили вложений/лайтбокса/семплинг-слайдеров (`#appDynamicFeatureStyles`), скрытый file input + сжатие фото + трей `#attachTray`, полноэкранный лайтбокс `#imgLightbox`, Markdown-рендерер (код, ссылки, картинки, цитаты), рендер ленты и rAF-патчинг стрима.
Exports (`APP.feed`): `render(scroll?)`, `patchStreaming(msg)`, `scheduleStreamUpdate(msg)`, `renderMarkdown(md, streaming?)`, `isSafeImageUrl(url)`, `openLightbox(src, title?)`, `closeLightbox()`, `isLightboxOpen()`, `openFilePicker()`, `renderAttachTray()`, `processFiles(fileList)`.
DOM owned: `#chatFeed`, `#attachFileInput`, `#attachTray`, `#imgLightbox`.

## ui-controls.js
Role: синхронизация хедера, `visualViewport` якорение клавиатуры iOS, кнопка scroll-to-bottom, авто-расширение композера, поповеры (модели/Thinking/Flex/TTS/Voice/STT/Morph/•••), панель Audio + динамические слайдеры Gemini (`Temperature`, `Top P`, `Top K`), панель Persona + чекбокс `Auto TTS Tags`, обработчик `Escape`.
Exports (`APP.ui`): `syncHeader()`, `syncAudioPanel()`, `syncTtsSamplingDisabled()`, `syncPersona()`, `syncSendButton()`, `updateComposerLayout()`, `syncViewport()`, `syncFloatingPanelsPosition()`, `updateScrollBottomBtn()`, `setBottomPanel(name|null)`, `openPopover(type, anchor, payload?)`, `closePopover()`, `renderModelDropdown()`.
DOM owned: `#modelBtnLabel`, `#thinkingBtnLabel`, `#audioPanel`, `#personaPanel`, `#personaTtsTagsToggleBtn`, `#ttsTempSlider`, `#ttsTopPSlider`, `#ttsTopKSlider`, `#popoverMenu`, `#composerCapsule`.
Bus in: `'models:updated'` → перерисовка открытого дропдауна моделей.

## ui-drawer.js
Role: боковая шторка `#drawer`, выбор провайдера и поля API-ключей, аккордеон `Balance & Billing` (`#statsPanel`), список чатов, свайп-выделение, массовое удаление, long-press контекстное меню (Rename + Pin), кнопка New Chat.
Exports (`APP.drawer`): `open()`, `close()`, `isOpen()`, `renderChatList()`, `syncSettings()`, `syncBalanceBtn()`, `renderStats()`, `closeContextMenu()`, `setLastFetchedOrKey(k)`.
DOM owned: `#drawer`, `#statsPanel`, `#chatList`, `#ctxMenu`, `#orKeyInput`, `#customUrlInput`, `#elevenKeyInput`, `#btn-new-chat`, `#btn-menu`.
Bus in: `'balance:updated'`, `'models:updated'`.

## main.js
Role: гидрация `IndexedDB` (`hydrateFromIndexedDB`), первичная синхронизация UI, фоновый фетч моделей/баланса/голосов, хуки `visibilitychange` и `pagehide`.
Exports: нет (точка входа).

# ИНВАРИАНТЫ (НЕ ЛОМАТЬ)
1. **iOS Safari Audio Unlock:** `APP.tts.unlockSync(true)` обязан вызываться СИНХРОННО внутри обработчика клика до первого `await` (иначе iOS заблокирует Auto TTS и фоновое воспроизведение).
2. **Чистый UI vs сырая БД:** в `msg.plainText` (IndexedDB) хранится сырой ответ с каноническими IR-тегами; в ленте и при копировании теги всегда вырезаются независимо от активной персоны.
3. **Персистенция новых настроек:** при добавлении любого сохраняемого поля обновить 3 места: `APP.state` + `buildSettingsSnapshot` (`core.js`) и чтение в `hydrateFromIndexedDB` (`main.js`).
4. **iOS UI-ограничения:** ноль `border`/`outline` во всём интерфейсе; все `<input>`/`<textarea>` строго `>= 16px` (анти-зум iOS); не кэшировать `ttsOriginalWavCache` уже пропатченным WAV (патч питча всегда строится из оригинального буфера).
5. **Чистота истории LLM:** в `buildChatRequestMessages` никогда не протаскивать бинарники/аудио STT/TTS; при `ttsTags=false` вырезать теги из прошлых ответов ассистента.
