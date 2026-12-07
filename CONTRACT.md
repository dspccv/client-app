# AI PROTOCOL (ОБЯЗАТЕЛЬНО)
1. **Триаж:** если просят определить файлы под задачу — код НЕ пиши. Верни только минимальный список файлов из карты ниже и кратко укажи, что менять в каждом.
2. **Правки по пачкам:** для сквозных задач на 3+ файла сначала зафиксируй спеку (имена функций, ключей `state`, событий `bus`) и двигайся снизу вверх: `core.js`/`main.js`/`index.html` → движки (`tts.js`/`stt.js`/`chat.js`) → UI (`ui-*.js`).
3. **Актуальность карты:** после любой правки кода проверь, изменились ли файлы, экспорты `APP.*`, ключи `state`/IndexedDB, DOM ID, события `bus` или инварианты.
4. **Обязательный итог:** в конце ответа напиши либо `CONTRACT.md: без изменений`, либо выдай обновлённый `CONTRACT.md` целиком (строго в этом же сжатом формате, лимит ≤ 150 строк).

# ПРОЕКТ
Комбайн-клиент для ИИ на пользовательских API-ключах (OpenRouter + Direct/Custom + ElevenLabs BYOK): текстовый AI-чат со стримингом и вложениями, озвучка сообщений (TTS: Gemini, Grok, ElevenLabs, Fish Audio, HeyGen, Mistral) с единым каноническим WAV-конвейером, Dynamic Tag Pack (динамика `Reactivity`/`Transition`/`Vocal FX` + 5 стадий `DROP`/`BASE`/`DRIVE`/`PEAK`/`FX` с per-stage `Use these tags only` и `auto`/`none`, компиляция в `{{tag}}` для LLM → `[tag]` для TTS с сохранением регистра под Fish ICL), настройками скорости/питча/семплинга/seed/DSP, Fish Audio Voice ID и MP3-сэмплов с транскриптом, голосовой ввод (STT), сохранение пресетов голоса, AI-персоны (с привязкой `Link Voice` и per-persona `Access to chat history`) и древовидная история чатов и папок локально в IndexedDB.
**Стек:** zero-build PWA (vanilla HTML/CSS/JS) под iOS Safari Standalone и GitHub Pages. Модули грузятся через `<script async=false>` с общим `?v=Date.now()` и общаются через глобальный неймспейс `window.APP` + шину `APP.bus`.

# ПОРЯДОК ЗАГРУЗКИ (index.html)
`core.js` → `ui-modal.js` → `tts.js` → `stt.js` → `chat.js` → `ui-feed.js` → `ui-controls.js` → `ui-inspector.js` → `ui-drawer.js` → `main.js`

# КАРТА ФАЙЛОВ И КОНТРАКТЫ

## index.html
Role: статическая разметка, все базовые CSS-токены (`:root`), z-index слои, frame-0 iOS standalone height lock, шрифт `Chakra Petch` (700) для заголовка `bossbucket`, общие стили полноэкранных `#audioPanel`, `#personaPanel` и `#drawer` (единая высота контролов `--voice-ctrl-h: 46px`, левая направляющая `18px`, прозрачные аккордеоны, серые карточки `#1e1f24` с iOS-разделителями `#2e3038`, вложенные `#15161a`, инпуты `#2e3038`/`.is-bare`, 3-строчные превью `69px`, микро-панель `#layoutInspectorBar`, сдвиг шторки `#drawer` и списка чатов на `--drawer-x-half: 7px`, приподнятый крест шторки `+25px`, окрашенные плашки `.chat-item.has-color`, вложенные папки `.chat-item.is-folder` с `--tree-depth` и iOS drag-and-drop: `.dnd-drop-slot`, `.is-drop-into`, `.dnd-drag-ghost`/`.dnd-ghost-badge`), переиспользуемый `.fab-cluster` (`1|2|3|top|bottom`), стили iOS-меню, текстового редактора (`.ios-text-modal`), пикера цвета (`.ios-color-modal`) и подтверждения удаления (`.ios-confirm-modal`), кэш-бастинг загрузчик.
Static DOM: `#appShell`, `#topHeader` (`#btn-menu`, `#btn-new-chat`), `#chatFeed`, `#dockScrim`, `#bottomDock`, `#scrollBottomBtn`, `#tier2Row`, `#ttsScrubBar`, `#composerCapsule`, `#floatingPanelsLayer`, `#audioPanel`, `#personaPanel`, `#drawer` (`#drawerPanelHeader`, `#drawerPanelTitle`, `#drawerPanelScroll`, `#apiKeysAccordion`, `#balanceBillingAccordion`, `#balanceBtnVal`, `#statsPanel`, `#drawerNewFolderBtn`, `#drawerNewChatBtn`, `#selectAllBtn`, `#deselectAllBtn`, `#chatList`, `#drawerFabCluster`, `#drawerFabPinBtn`, `#drawerFabColorBtn`, `#drawerFabRenameBtn`, `#drawerFabDuplicateBtn`, `#drawerFabDeleteBtn`, `#closeDrawerBtn`), `#popoverMenu`, `#textEditorBackdrop`, `#textEditorModal`, `#textEditorFabCluster`, `#colorPickerBackdrop`, `#colorPickerModal`, `#colorPickerFabCluster`, `#confirmDialogBackdrop`, `#confirmDialogModal`, `#toast`.

## core.js
Role: каталоги (`TTS_MODELS`, `TTS_PROFILES`, `ELEVEN_BYOK_MODEL_ID`, `STT_MODELS`, `AI_HISTORY_ACCESS_OPTIONS`, `ICONS` вкл. `folder`/`folderOpen`/`paste`/`share`/`import`, `FISH_S2_TAG_POOL`, `TAG_PACK_*`), `APP.state`, `APP.dom`, `APP.bus`, IndexedDB (`OpenRouterPWA_DB` v2: `kv`, `chats`, `ttsCache`), персистенция (вкл. `kv.folders`, `voiceDraft`/`personaDraft`, `expandedFolderIds` в `OpenRouterPWA_NavState_v1`), утилиты дерева папок (`createNewFolderObject`, `sanitizeFolderForDB`, `persistFolders`, `isDescendantFolder`, `getFolderDescendantIds`, `getFolderSubtreeStats`, `normalizeFoldersTree`, `sortFoldersPinnedFirst`), нормализация/dirty-проверка voice-пресетов и персон, Dynamic Tag Pack компилятор, общий iOS `audioSession` + `AudioContext`, форматирование дат, утилиты.
Exports (`APP.core`): `openDB`, `idbGet`, `idbGetAll`, `idbPut`, `idbDeleteMany`, `buildSettingsSnapshot`, `persistSettings(imm?)`, `readNavState`, `saveNavState`, `recordChatScrollPosition(id,y,imm?)`, `flushPendingPersistence`, `sanitizeChatForDB`, `persistChat(chat)`, `sanitizeFolderForDB`, `persistFolders()`, `pruneUsageLog24h`, `recordUsageEntry`, `normalizeResetTimestampMs`, `captureRateLimitHeaders`, `getTtsProfile(ttsId)`, `isElevenTtsTagsSupported`, `getTtsTagMode`, `ttsModelSupportsTagPack`, `createDefaultTagPack`, `normalizeTagPack`, `parseStageTagsInput`, `getTagPackSignature`, `getDefaultTagPackForTts`, `isBuiltinDefaultTagPack`, `parseTagPack`, `formatTagPackForLlm(raw, ttsId?)`, `clampTtsTemperature/TopP/TopK(v, ttsId?)`, `normalizeTtsSeed`, `normalizeAiHistoryAccess`, `normalizePersona(raw,fb?)`, `isPersonaDraftDirty(draft,saved)`, `getActivePersona`, `getEffectiveAiHistoryAccess`, `clampDspBipolar20`, `clampDspCompressorPercent`, `normalizeVoiceSamples`, `normalizeVoicePreset`, `isVoiceDraftDirty(draft,saved,activeTtsId?)`, `ttsModelSupportsSamplingParams`, `getActiveTtsSamplingParams`, `formatTtsSamplingKey`, `formatUsd3`, `formatCompactInt`, `clearWindowSelection`, `isEditableTarget`, `showToast`, `formatCompactTimestamp`, `formatAbsoluteChatDate`, `getChatLastPostMs`, `formatTimestampLabel(ms,fb?,now?)`, `formatChatDateLabel`, `formatMMSS`, `getActiveChat`, `createNewChatObject(opts?)`, `createNewFolderObject(opts?)`, `isDescendantFolder(fId,ancId)`, `getFolderDescendantIds(fId)`, `getFolderSubtreeStats(fId)`, `normalizeFoldersTree()`, `copyToClipboard`, `escapeHtml`, `pluralChats`, `pluralFolders`, `sortChatsPinnedFirst`, `sortFoldersPinnedFirst`, `setAudioSessionType`, `setPreservesPitch`, `getDecodeAudioContext`, `closeDecodeAudioContext`, `getSharedDecodeAudioCtx`, `isVoiceTagPackActive`, `isPersonaTtsTagsActive`, `stripWhitelistedTtsTags`, `stripTtsTagsOutsideCode`, `sanitizeTextForLlmHistory`, `parseResponseErrorText`.
Exports (`APP.bus`): `on(ev, fn)`, `off(ev, fn)`, `emit(ev, payload)`.
State keys (`kv.settings` + `kv.folders` + `chats` с полями `folderId,color,pinned,meta,lastApiAt,summary` + `localStorage` `OpenRouterPWA_NavState_v1` `{activeChatId,scrollByChatId,expandedFolderIds}` + `OpenRouterPWA_LayoutPresets_v1`): `provider`, `apiKeys`, `activeChatId`, `nextOrder`, `folders[{id,name,parentId,pinned,color,order,updatedAt,meta}]`, `selectedChatIds`, `selectedFolderIds`, `expandedFolderIds`, `modelId`, `modelLabel`, `flexEnabled`, `thinking`, `ttsId`, `sttId`, `morphId`, `dsp*`, `autoTts`, `aiHistoryAccess`, `activeVoicePreset`, `voicePresets`, `voiceDraft`, `activePersonaIndex`, `personas`, `personaDraft`.

## ui-modal.js
Role: общие iOS-стилизованные бескаркасные модалки поверх затемнённого бэкдропа с `inert` на `#appShell`: текстовый редактор `openTextEditor`, колор-пикер `openColorPicker` (4×3 `CHAT_COLOR_PALETTE` с дефолтным цветом первым) и диалог подтверждения `openConfirm` (для удаления чатов и каталогов).
Exports (`APP.modal`): `DEFAULT_TITLE`, `FIELD_TITLES`, `CHAT_COLOR_PALETTE`, `isColorDark(hex)`, `resolveTitle(opts?)`, `openTextEditor(opts?)` → `Promise<string|null>`, `openColorPicker(opts?)` → `Promise<string|null>`, `openConfirm(opts?)` → `Promise<boolean>`, `close()`, `isOpen()`.
DOM owned: `#textEditorBackdrop`, `#textEditorModal`, `#textEditorTitle`, `#textEditorFieldWrap`, `#textEditorInput`, `#textEditorTextarea`, `#textEditorClearBtn`, `#textEditorCopyBtn`, `#textEditorPasteBtn`, `#textEditorFabCluster`, `#textEditorSaveBtn`, `#textEditorCloseBtn`, `#colorPickerBackdrop`, `#colorPickerModal`, `#colorPickerTitle`, `#colorPickerGrid`, `#colorPickerFabCluster`, `#colorPickerCloseBtn`, `#confirmDialogBackdrop`, `#confirmDialogModal`, `#confirmDialogTitle`, `#confirmDialogMessage`, `#confirmDialogCancelBtn`, `#confirmDialogConfirmBtn`.
Bus in: `'mic:starting'` → `close()`.

## tts.js
Role: 5-слойный TTS-движок (компилятор `{{tag}}` Dynamic Tag Pack + legacy IR, per-model чанкер, адаптеры OpenRouter и ElevenLabs BYOK, `ingestToCanonicalWav`, `buildPatchedPlaybackSource` на `44100 Hz`, единый `<audio>`-плеер с 1-chunk lookahead и скраб-баром, экспорт MP3 `lamejs` + WSOLA).
Exports (`APP.tts`): `toggle(msgId, fromUserGesture?)`, `stop()`, `releaseIdleAudio()`, `unlockSync(forcePrime?)`, `applyLiveSpeed()`, `repatchPitch(forcePlay?)`, `seekPercent(pct)`, `updateIcons()`, `applyBtnState(btn, msgId)`, `getVoices(ttsId)`, `resolveVoiceName(ttsId, id)`, `resolveVoiceApiId(ttsId, id)`, `ensureValidVoice()`, `downloadAudio(msgId)`, `getBufferedStatus(msgId)`, `preloadMp3Encoder()`, `fetchModels()`, `fetchElevenVoices()`.
DOM owned: `#ttsScrubBar`, `#scrubPlayBtn`, `[data-tts-btn]`.
Bus in: `'mic:starting'` → `stop()`, `'ai:done'` → авто-старт если `state.autoTts && state.micState === 'idle'`.
Bus out: `'usage:added'`.

## stt.js
Role: `MediaRecorder`, реестр `activeMicStreams`, авто-сброс при уходе в фон и возврат `AVAudioSession` в `'ambient'`, `POST /audio/transcriptions`, полный UI-лок (`applyAppMicLock`), record-to-send.
Exports (`APP.stt`): `start()`, `stop(autoSend?)`, `abortOnBackground()`, `releaseStreams(restorePlayback?)`, `hasActiveStreams()`, `applyMicLock(mode)`.
DOM owned: `#btn-mic`, `#micStatusBar`, `#micStatusTimer`, `#micStatusHint`, `#recDot`.
Bus out: `'mic:starting'`, `'usage:added'`.

## chat.js
Role: загрузка моделей Gemini, баланс, 24ч-агрегация трат, сборка `messages` (персона + права `getEffectiveAiHistoryAccess()`, очистка прошлых TTS-тегов, эфемерный хвост `[client_note]` + `Tag Pack`, explicit `cache_control: ephemeral`), Rolling Summary строго для платных флагманов, 5-мин TTL-выгрузка вложений, AI tool `create_chat`, SSE-стриминг, edit/retry/abort.
Exports (`APP.chat`): `sendOrStop()`, `abort(notify?, removeIfEmpty?)`, `cancelStreamHandle()`, `startEdit(msgId)`, `cancelEdit()`, `submitEdit(msgId)`, `retryUser(msgId)`, `retryAssistant(msgId)`, `getCurrentModel()`, `getAvailableThinkingLevels(m?)`, `coerceThinking(m?)`, `applySelectedModel(m, persist?)`, `deriveThinkingLevels(raw)`, `applyModelCapsOverride(m)`, `isBatchModelMeta(raw)`, `fetchModels(fb?)`, `fetchBalance(fb?)`, `scheduleBalanceRefresh()`, `getDisplayBalance()`, `getDailyFreeQuotaLimit()`, `getResetCountdownHHMM(ms?)`, `aggregateUsage24h()`.
Bus in: `'usage:added'` → `scheduleBalanceRefresh()`.
Bus out: `'balance:updated'`, `'models:updated'`, `'ai:done'` (`{msgId}`).

## ui-feed.js
Role: стили вложений/лайтбокса, скрытый file input + сжатие фото + `#attachTray`, лайтбокс `#imgLightbox`, Markdown-рендерер (со стрипом `{{...}}`/legacy тегов), рендер ленты и rAF-патчинг стрима.
Exports (`APP.feed`): `render(scroll?, opts?)`, `patchStreaming(msg)`, `scheduleStreamUpdate(msg)`, `renderMarkdown(md, streaming?)`, `isSafeImageUrl(url)`, `openLightbox(src, title?)`, `closeLightbox()`, `isLightboxOpen()`, `openFilePicker()`, `renderAttachTray()`, `processFiles(fileList)`.
DOM owned: `#chatFeed`, `#attachFileInput`, `#attachTray`, `#imgLightbox`.

## ui-controls.js
Role: хедер, оверлей-клавиатура iOS (`syncViewport`), scroll-to-bottom, авто-расширение композера, поповеры, общий хелпер `.fab-cluster`, полноэкранные `#audioPanel` и `#personaPanel`, `Escape`.
Exports (`APP.ui`): `syncHeader()`, `syncAudioPanel()`, `syncTtsSamplingDisabled()`, `syncPersona()`, `syncSendButton()`, `updateComposerLayout()`, `syncViewport()`, `syncFloatingPanelsPosition()`, `updateScrollBottomBtn()`, `setBottomPanel(name|null)`, `openPopover(type, anchor, payload?)`, `closePopover()`, `confirm(opts)`, `isKbOpen()`, `isEditScrollAnimating()`, `cancelEditScroll(clearPad?)`, `renderModelDropdown()`.
Bus in: `'models:updated'`, `'mic:starting'`.

## ui-inspector.js
Role: dev-утилита `Layout Mode` поверх `#audioPanel` (hold-and-press по `#audioPanelCloseBtn`), пресеты в `localStorage`, live-правки шрифта/размера/цвета/позиции и экспорт.
Exports (`APP.inspector`): `open()`, `close()`, `isOpen()`, `resetAll()`, `applyPreset(id, opts?)`, `buildExportReport()`.
Bus in: `'mic:starting'` → `close()`.

## ui-drawer.js
Role: полноэкранное меню `#drawer` (`bossbucket`, аккордеоны API Keys и Billing & Balance), плоское дерево папок и чатов (иконка папки, дата последнего изменения и счётчик чатов в поддереве, окраска `.has-color`/`.is-dark-color`, раскрытие по клику), кнопки `#drawerNewFolderBtn`/`#drawerNewChatBtn` (создают внутри одиночно выделенной папки или в корне), свайп-выделение для папок и чатов, `#drawerFabCluster` (`fan-left`: `Delete`/`Duplicate`/`Rename` влево, `Pin` вверх, `Color` вниз; двухшаговый клик по `#closeDrawerBtn`; `Delete` с обязательным `APP.modal.openConfirm` и каскадным удалением каталога; `Duplicate` с глубоким клонированием ветки строго над исходником), press-and-hold drag-and-drop (iOS-раздвигание на 25%-краях, подсветка папки на центральных 50% с авто-раскрытием, мульти-стек и авто-скролл).
Exports (`APP.drawer`): `open()`, `close()`, `isOpen()`, `renderChatList()`, `syncSettings()`, `syncBalanceBtn()`, `renderStats()`, `closeContextMenu()`, `setLastFetchedOrKey(k)`.
DOM owned: `#drawer`, `#drawerPanelScroll`, `#apiAccordionBtn`, `#apiAccordionCollapse`, `#balanceAccordionBtn`, `#balanceAccordionCollapse`, `#balanceBtnVal`, `#statsPanel`, `#drawerNewFolderBtn`, `#drawerNewChatBtn`, `#selectAllBtn`, `#deselectAllBtn`, `#chatList`, `#drawerFabCluster`, `#drawerFabPinBtn`, `#drawerFabColorBtn`, `#drawerFabRenameBtn`, `#drawerFabDuplicateBtn`, `#drawerFabDeleteBtn`, `#closeDrawerBtn`, `#orKeyInput`, `#customUrlInput`, `#elevenKeyInput`, `#btn-new-chat`, `#btn-menu`.
Bus in: `'balance:updated'`, `'models:updated'`.

## main.js
Role: гидрация `IndexedDB` (вкл. `folders`, `expandedFolderIds` из `navState` и `normalizeFoldersTree()`, динамические `voicePresets`/`personas` и черновики), первичная синхронизация UI, установка `AVAudioSession` в `'ambient'`, фоновый фетч моделей/баланса/голосов, хуки `visibilitychange` и `pagehide`.
Exports: нет (точка входа).

# ИНВАРИАНТЫ (НЕ ЛОМАТЬ)
1. **iOS Safari Audio Unlock:** `APP.tts.unlockSync(true)` вызывается СИНХРОННО внутри обработчика клика до первого `await`.
2. **Аудио-тракт TTS без даунсемплинга:** сервер ВСЕГДА генерирует 1.0x звук (для Fish `speed` не отправляется); выравнивание RMS + soft limiter всегда на `44100 Hz`, при `DSP Filtering`/`pitch!=1` питч запекается до фильтров в `OfflineAudioContext`.
3. **Чистый UI vs сырая БД:** в `msg.plainText` хранится сырой ответ с `{{tag}}`; в ленте и при копировании `{{...}}` и legacy теги всегда вырезаются вне кода.
4. **Персистенция новых настроек:** обновлять 3 места: `APP.state` + `buildSettingsSnapshot` (`core.js`) и `hydrateFromIndexedDB` (`main.js`).
5. **iOS UI-ограничения и клавиатура-оверлей:** ноль `border`/`outline`; `<input>`/`<textarea>` строго `>= 16px`; `#appShell` никогда не сжимается под клавиатуру.
6. **Чистота истории LLM и доступ ИИ:** без бинарников/аудио STT/TTS; исторические ответы ассистента очищаются от TTS-тегов; `Tag Pack` летит только эфемерно в хвосте последнего user-сообщения; операции ИИ над историей/папками проверяют `getEffectiveAiHistoryAccess()` до мутации IndexedDB.
7. **Rolling Summary (стрип истории):** активен строго для платных флагманов Argon, Neon, Hydrogen, Carbon и Pro; в живом окне кэша (<5 мин) история и сводка не мутируются; сырые сообщения в IndexedDB никогда не удаляются.