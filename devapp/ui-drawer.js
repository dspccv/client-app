(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const {
    balanceAccordionBtn, balanceAccordionCollapse, balanceBtnVal,
    privacyAccordionBtn, privacyAccordionCollapse, privacyBtnVal, privacyPinLabel,
    privacyHistoryAccessToggle, privacyHistoryAccessVal,
    statsPanel, orKeyInput, customUrlInput, elevenKeyInput,
    drawer
  } = dom;
  const { TTS_MODELS, STT_MODELS, PIN_LOCK_MODES, COLOR_SCHEME_BG_EDGE_MODES, COLOR_SCHEME_DEFAULTS, MIC_SENSITIVITY_DEFAULT, ICONS } = cfg;
  const {
    idbGet, idbPut, persistSettings, clampAutoBackupIntervalMin, clampAutoBackupMaxFiles,
    normalizePinMode, getPinDigitLength, normalizePinHash, hashPinCode, isPinLockActive, syncPinLockCacheFlag,
    clampColorSchemeAxis, clampColorSchemeRimWidth, clampColorSchemePercent, normalizeColorSchemeBgEdgeMode, computeDerivedChatBubbleBorder, normalizeColorScheme, applyColorScheme, normalizeHexColor,
    normalizeColorSchemePreset, normalizeColorSchemePresets, buildColorSchemePresetExportPayload, parseColorSchemePresetFile,
    sanitizeApiKey, normalizeEndpointUrl, normalizeSelfHostUrl, detectCustomApiProvider, getProviderDisplayLabel,
    normalizeCustomProviderEntries, normalizeGlobalSelfHost, normalizeCustomStt,
    normalizeWebSearchUrl, normalizeWebSearch, resolveWebSearchBackend,
    getGlobalLlmEndpoints, findGlobalKeyForProvider, getActivePersona,
    hasGeminiAiStudioKey, getLlmVendorIcon,
    clampHandsFreePauseSec, clampMicSensitivity, getMicSensitivityLabel, normalizeHandsFreeButton, normalizeHandsFreeSecondaryButton, getHandsFreeButtonLabel,
    ERROR_LOG_MAX_ENTRIES, loadErrorLog, clearErrorLog, formatErrorLogText,
    formatUsd3, formatCompactInt, formatTimestampLabel, showToast, copyToClipboard, escapeHtml, clearWindowSelection
  } = core;

  const drawerPanelScroll = document.getElementById('drawerPanelScroll');
  const drawerFabCluster = document.getElementById('drawerFabCluster');
  const drawerFabDeleteMediaBtn = document.getElementById('drawerFabDeleteMediaBtn');
  const drawerFabSelectAllBtn = document.getElementById('drawerFabSelectAllBtn');
  const closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const quickStartAccordionBtn = document.getElementById('quickStartAccordionBtn');
  const quickStartAccordionCollapse = document.getElementById('quickStartAccordionCollapse');
  const drawerAdvancedAccordionBtn = document.getElementById('drawerAdvancedAccordionBtn');
  const drawerAdvancedAccordionCollapse = document.getElementById('drawerAdvancedAccordionCollapse');
  const apiAccordionBtn = document.getElementById('apiAccordionBtn');
  const apiAccordionCollapse = document.getElementById('apiAccordionCollapse');
  const webSearchAccordionBtn = document.getElementById('webSearchAccordionBtn');
  const webSearchAccordionCollapse = document.getElementById('webSearchAccordionCollapse');
  const webSearchBtnVal = document.getElementById('webSearchBtnVal');
  const webSearchEnabledToggle = document.getElementById('webSearchEnabledToggle');
  const webSearchEnabledVal = document.getElementById('webSearchEnabledVal');
  const webSearchEngineVal = document.getElementById('webSearchEngineVal');
  const webSearchControlsWrap = document.getElementById('webSearchControlsWrap');
  const webSearchApiKeyInput = document.getElementById('webSearchApiKeyInput');
  const webSearchCustomUrlInput = document.getElementById('webSearchCustomUrlInput');
  const micAccordionBtn = document.getElementById('micAccordionBtn');
  const micAccordionCollapse = document.getElementById('micAccordionCollapse');
  const micSttLabel = document.getElementById('micSttLabel');
  const micAutoSendPauseInput = document.getElementById('micAutoSendPauseInput');
  const micHandsFreeBtnLabel = document.getElementById('micHandsFreeBtnLabel');
  const micHandsFreeSecBtnLabel = document.getElementById('micHandsFreeSecBtnLabel');
  const micSensitivityBlock = document.getElementById('micSensitivityBlock');
  const micSensitivitySlider = document.getElementById('micSensitivitySlider');
  const micSensitivityVal = document.getElementById('micSensitivityVal');
  const addCustomProviderKeyBtn = document.getElementById('addCustomProviderKeyBtn');
  const customProviderKeysList = document.getElementById('customProviderKeysList');
  const menuBtn = document.getElementById('btn-menu');

  const mediaAccordionBtn = document.getElementById('mediaAccordionBtn');
  const mediaAccordionCollapse = document.getElementById('mediaAccordionCollapse');
  const mediaBtnVal = document.getElementById('mediaBtnVal');
  const mediaTabMediaBtn = document.getElementById('mediaTabMediaBtn');
  const mediaTabMediaCount = document.getElementById('mediaTabMediaCount');
  const mediaTabDocsBtn = document.getElementById('mediaTabDocsBtn');
  const mediaTabDocsCount = document.getElementById('mediaTabDocsCount');
  const mediaSortLabel = document.getElementById('mediaSortLabel');
  const mediaSelBar = document.getElementById('mediaSelBar');
  const mediaSelSummary = document.getElementById('mediaSelSummary');
  const mediaSelClearBtn = document.getElementById('mediaSelClearBtn');
  const mediaMgrList = document.getElementById('mediaMgrList');

  const backupAccordionBtn = document.getElementById('backupAccordionBtn');
  const backupAccordionCollapse = document.getElementById('backupAccordionCollapse');
  const backupBtnVal = document.getElementById('backupBtnVal');
  const backupAutoToggle = document.getElementById('backupAutoToggle');
  const backupAutoVal = document.getElementById('backupAutoVal');
  const backupIntervalBtn = document.getElementById('backupIntervalBtn');
  const backupIntervalLabel = document.getElementById('backupIntervalLabel');
  const backupMaxFilesInput = document.getElementById('backupMaxFilesInput');
  const backupIncludeKeysToggle = document.getElementById('backupIncludeKeysToggle');
  const backupIncludeKeysVal = document.getElementById('backupIncludeKeysVal');
  const backupRestoreLabel = document.getElementById('backupRestoreLabel');
  const backupFileInput = document.getElementById('backupFileInput');
  const backupStatsPanel = document.getElementById('backupStatsPanel');
  const backupCreateBtn = document.getElementById('backupCreateBtn');

  const colorSchemeAccordionBtn = document.getElementById('colorSchemeAccordionBtn');
  const colorSchemeAccordionCollapse = document.getElementById('colorSchemeAccordionCollapse');
  const colorSchemeBtnVal = document.getElementById('colorSchemeBtnVal');
  const colorSchemeOverrideToggle = document.getElementById('colorSchemeOverrideToggle');
  const colorSchemeOverrideVal = document.getElementById('colorSchemeOverrideVal');
  const colorSchemeControlsWrap = document.getElementById('colorSchemeControlsWrap');
  const csWarmthBlock = document.getElementById('csWarmthBlock');
  const csWarmthSlider = document.getElementById('csWarmthSlider');
  const csWarmthVal = document.getElementById('csWarmthVal');
  const csTintBlock = document.getElementById('csTintBlock');
  const csTintSlider = document.getElementById('csTintSlider');
  const csTintVal = document.getElementById('csTintVal');
  const csMainChatBgRow = document.getElementById('csMainChatBgRow');
  const csMainChatBgBtn = document.getElementById('csMainChatBgBtn');
  const csMainChatBgSwatch = document.getElementById('csMainChatBgSwatch');
  const csMainChatBgLabel = document.getElementById('csMainChatBgLabel');
  const csMenuBgRow = document.getElementById('csMenuBgRow');
  const csMenuBgBtn = document.getElementById('csMenuBgBtn');
  const csMenuBgSwatch = document.getElementById('csMenuBgSwatch');
  const csMenuBgLabel = document.getElementById('csMenuBgLabel');
  const csPanelBgRow = document.getElementById('csPanelBgRow');
  const csPanelBgBtn = document.getElementById('csPanelBgBtn');
  const csPanelBgSwatch = document.getElementById('csPanelBgSwatch');
  const csPanelBgLabel = document.getElementById('csPanelBgLabel');
  const csPillBgRow = document.getElementById('csPillBgRow');
  const csPillBgBtn = document.getElementById('csPillBgBtn');
  const csPillBgSwatch = document.getElementById('csPillBgSwatch');
  const csPillBgLabel = document.getElementById('csPillBgLabel');
  const csCollapsedBtnBgRow = document.getElementById('csCollapsedBtnBgRow');
  const csCollapsedBtnBgBtn = document.getElementById('csCollapsedBtnBgBtn');
  const csCollapsedBtnBgSwatch = document.getElementById('csCollapsedBtnBgSwatch');
  const csCollapsedBtnBgLabel = document.getElementById('csCollapsedBtnBgLabel');
  const csComposerBgRow = document.getElementById('csComposerBgRow');
  const csComposerBgBtn = document.getElementById('csComposerBgBtn');
  const csComposerBgSwatch = document.getElementById('csComposerBgSwatch');
  const csComposerBgLabel = document.getElementById('csComposerBgLabel');
  const csChatBubbleBgRow = document.getElementById('csChatBubbleBgRow');
  const csChatBubbleBgBtn = document.getElementById('csChatBubbleBgBtn');
  const csChatBubbleBgSwatch = document.getElementById('csChatBubbleBgSwatch');
  const csChatBubbleBgLabel = document.getElementById('csChatBubbleBgLabel');
  const csChatBubbleBorderRow = document.getElementById('csChatBubbleBorderRow');
  const csChatBubbleBorderBtn = document.getElementById('csChatBubbleBorderBtn');
  const csChatBubbleBorderSwatch = document.getElementById('csChatBubbleBorderSwatch');
  const csChatBubbleBorderLabel = document.getElementById('csChatBubbleBorderLabel');
  const csPersonaPickerBgRow = document.getElementById('csPersonaPickerBgRow');
  const csPersonaPickerBgBtn = document.getElementById('csPersonaPickerBgBtn');
  const csPersonaPickerBgSwatch = document.getElementById('csPersonaPickerBgSwatch');
  const csPersonaPickerBgLabel = document.getElementById('csPersonaPickerBgLabel');
  const csVoicePickerBgRow = document.getElementById('csVoicePickerBgRow');
  const csVoicePickerBgBtn = document.getElementById('csVoicePickerBgBtn');
  const csVoicePickerBgSwatch = document.getElementById('csVoicePickerBgSwatch');
  const csVoicePickerBgLabel = document.getElementById('csVoicePickerBgLabel');
  const csNoteBgRow = document.getElementById('csNoteBgRow');
  const csNoteBgBtn = document.getElementById('csNoteBgBtn');
  const csNoteBgSwatch = document.getElementById('csNoteBgSwatch');
  const csNoteBgLabel = document.getElementById('csNoteBgLabel');
  const csNoteBubbleBgRow = document.getElementById('csNoteBubbleBgRow');
  const csNoteBubbleBgBtn = document.getElementById('csNoteBubbleBgBtn');
  const csNoteBubbleBgSwatch = document.getElementById('csNoteBubbleBgSwatch');
  const csNoteBubbleBgLabel = document.getElementById('csNoteBubbleBgLabel');
  const csNoteBubbleBorderRow = document.getElementById('csNoteBubbleBorderRow');
  const csNoteBubbleBorderBtn = document.getElementById('csNoteBubbleBorderBtn');
  const csNoteBubbleBorderSwatch = document.getElementById('csNoteBubbleBorderSwatch');
  const csNoteBubbleBorderLabel = document.getElementById('csNoteBubbleBorderLabel');
  const csNoteInputBgRow = document.getElementById('csNoteInputBgRow');
  const csNoteInputBgBtn = document.getElementById('csNoteInputBgBtn');
  const csNoteInputBgSwatch = document.getElementById('csNoteInputBgSwatch');
  const csNoteInputBgLabel = document.getElementById('csNoteInputBgLabel');
  const csNoteBtnBgRow = document.getElementById('csNoteBtnBgRow');
  const csNoteBtnBgBtn = document.getElementById('csNoteBtnBgBtn');
  const csNoteBtnBgSwatch = document.getElementById('csNoteBtnBgSwatch');
  const csNoteBtnBgLabel = document.getElementById('csNoteBtnBgLabel');
  const csComposerRimRow = document.getElementById('csComposerRimRow');
  const csComposerRimToggle = document.getElementById('csComposerRimToggle');
  const csComposerRimVal = document.getElementById('csComposerRimVal');
  const csCollapsedEffectRow = document.getElementById('csCollapsedEffectRow');
  const csCollapsedEffectToggle = document.getElementById('csCollapsedEffectToggle');
  const csCollapsedEffectVal = document.getElementById('csCollapsedEffectVal');
  const csChatGradientToggle = document.getElementById('csChatGradientToggle');
  const csChatGradientVal = document.getElementById('csChatGradientVal');
  const csChatGradientColorRow = document.getElementById('csChatGradientColorRow');
  const csChatGradientColorBtn = document.getElementById('csChatGradientColorBtn');
  const csChatGradientColorSwatch = document.getElementById('csChatGradientColorSwatch');
  const csChatGradientColorLabel = document.getElementById('csChatGradientColorLabel');
  const csRimEffectToggle = document.getElementById('csRimEffectToggle');
  const csRimEffectVal = document.getElementById('csRimEffectVal');
  const csRimControlsWrap = document.getElementById('csRimControlsWrap');
  const csRimWidthBlock = document.getElementById('csRimWidthBlock');
  const csRimWidthSlider = document.getElementById('csRimWidthSlider');
  const csRimWidthVal = document.getElementById('csRimWidthVal');
  const csRimGammaBlock = document.getElementById('csRimGammaBlock');
  const csRimGammaSlider = document.getElementById('csRimGammaSlider');
  const csRimGammaVal = document.getElementById('csRimGammaVal');
  const csRimBrightnessBlock = document.getElementById('csRimBrightnessBlock');
  const csRimBrightnessSlider = document.getElementById('csRimBrightnessSlider');
  const csRimBrightnessVal = document.getElementById('csRimBrightnessVal');
  const csGlassEffectToggle = document.getElementById('csGlassEffectToggle');
  const csGlassEffectVal = document.getElementById('csGlassEffectVal');
  const csGlassControlsWrap = document.getElementById('csGlassControlsWrap');
  const csGlassWidthBlock = document.getElementById('csGlassWidthBlock');
  const csGlassWidthSlider = document.getElementById('csGlassWidthSlider');
  const csGlassWidthVal = document.getElementById('csGlassWidthVal');
  const csGlassHighlightBlock = document.getElementById('csGlassHighlightBlock');
  const csGlassHighlightSlider = document.getElementById('csGlassHighlightSlider');
  const csGlassHighlightVal = document.getElementById('csGlassHighlightVal');
  const csGlassBaseEdgeBlock = document.getElementById('csGlassBaseEdgeBlock');
  const csGlassBaseEdgeSlider = document.getElementById('csGlassBaseEdgeSlider');
  const csGlassBaseEdgeVal = document.getElementById('csGlassBaseEdgeVal');
  const csGlassSpreadBlock = document.getElementById('csGlassSpreadBlock');
  const csGlassSpreadSlider = document.getElementById('csGlassSpreadSlider');
  const csGlassSpreadVal = document.getElementById('csGlassSpreadVal');
  const csGlassInnerGlowBlock = document.getElementById('csGlassInnerGlowBlock');
  const csGlassInnerGlowSlider = document.getElementById('csGlassInnerGlowSlider');
  const csGlassInnerGlowVal = document.getElementById('csGlassInnerGlowVal');
  const csBgGlassEffectToggle = document.getElementById('csBgGlassEffectToggle');
  const csBgGlassEffectVal = document.getElementById('csBgGlassEffectVal');
  const csBgGlassControlsWrap = document.getElementById('csBgGlassControlsWrap');
  const csBgGlassWidthBlock = document.getElementById('csBgGlassWidthBlock');
  const csBgGlassWidthSlider = document.getElementById('csBgGlassWidthSlider');
  const csBgGlassWidthVal = document.getElementById('csBgGlassWidthVal');
  const csBgGlassHighlightBlock = document.getElementById('csBgGlassHighlightBlock');
  const csBgGlassHighlightSlider = document.getElementById('csBgGlassHighlightSlider');
  const csBgGlassHighlightVal = document.getElementById('csBgGlassHighlightVal');
  const csBgGlassBaseEdgeBlock = document.getElementById('csBgGlassBaseEdgeBlock');
  const csBgGlassBaseEdgeSlider = document.getElementById('csBgGlassBaseEdgeSlider');
  const csBgGlassBaseEdgeVal = document.getElementById('csBgGlassBaseEdgeVal');
  const csBgGlassSpreadBlock = document.getElementById('csBgGlassSpreadBlock');
  const csBgGlassSpreadSlider = document.getElementById('csBgGlassSpreadSlider');
  const csBgGlassSpreadVal = document.getElementById('csBgGlassSpreadVal');
  const csBgGlassInnerGlowBlock = document.getElementById('csBgGlassInnerGlowBlock');
  const csBgGlassInnerGlowSlider = document.getElementById('csBgGlassInnerGlowSlider');
  const csBgGlassInnerGlowVal = document.getElementById('csBgGlassInnerGlowVal');
  const csBgGlassOpacityBlock = document.getElementById('csBgGlassOpacityBlock');
  const csBgGlassOpacitySlider = document.getElementById('csBgGlassOpacitySlider');
  const csBgGlassOpacityVal = document.getElementById('csBgGlassOpacityVal');
  const csBgEdgeModeCard = document.getElementById('csBgEdgeModeCard');
  const csBgEdgeModeBtn = document.getElementById('csBgEdgeModeBtn');
  const csBgEdgeModeLabel = document.getElementById('csBgEdgeModeLabel');
  const csBgEdgeControlsWrap = document.getElementById('csBgEdgeControlsWrap');
  const csBgEdgeFeatherBlock = document.getElementById('csBgEdgeFeatherBlock');
  const csBgEdgeFeatherSlider = document.getElementById('csBgEdgeFeatherSlider');
  const csBgEdgeFeatherVal = document.getElementById('csBgEdgeFeatherVal');
  const csBgEdgeVignetteBlock = document.getElementById('csBgEdgeVignetteBlock');
  const csBgEdgeVignetteSlider = document.getElementById('csBgEdgeVignetteSlider');
  const csBgEdgeVignetteVal = document.getElementById('csBgEdgeVignetteVal');
  const csBgEdgeHairlineBlock = document.getElementById('csBgEdgeHairlineBlock');
  const csBgEdgeHairlineSlider = document.getElementById('csBgEdgeHairlineSlider');
  const csBgEdgeHairlineVal = document.getElementById('csBgEdgeHairlineVal');
  const csBgEdgeOpacityBlock = document.getElementById('csBgEdgeOpacityBlock');
  const csBgEdgeOpacitySlider = document.getElementById('csBgEdgeOpacitySlider');
  const csBgEdgeOpacityVal = document.getElementById('csBgEdgeOpacityVal');
  const csChatTextBrightBlock = document.getElementById('csChatTextBrightBlock');
  const csChatTextBrightSlider = document.getElementById('csChatTextBrightSlider');
  const csChatTextBrightVal = document.getElementById('csChatTextBrightVal');
  const csPresetRow = document.getElementById('csPresetRow');
  const csPresetBtn = document.getElementById('csPresetBtn');
  const csPresetLabel = document.getElementById('csPresetLabel');
  const csPresetMoreBtn = document.getElementById('csPresetMoreBtn');
  const csPresetSaveBtn = document.getElementById('csPresetSaveBtn');
  const csPresetFileInput = document.getElementById('csPresetFileInput');
  const csPresetBackdrop = document.getElementById('csPresetBackdrop');
  const csPresetMenu = document.getElementById('csPresetMenu');
  const csPresetCtxBackdrop = document.getElementById('csPresetCtxBackdrop');
  const csPresetCtxMenu = document.getElementById('csPresetCtxMenu');
  const csHistoryTitleBrightBlock = document.getElementById('csHistoryTitleBrightBlock');
  const csHistoryTitleBrightSlider = document.getElementById('csHistoryTitleBrightSlider');
  const csHistoryTitleBrightVal = document.getElementById('csHistoryTitleBrightVal');
  const csHeaderIconBrightBlock = document.getElementById('csHeaderIconBrightBlock');
  const csHeaderIconBrightSlider = document.getElementById('csHeaderIconBrightSlider');
  const csHeaderIconBrightVal = document.getElementById('csHeaderIconBrightVal');
  const csFolderIconBrightBlock = document.getElementById('csFolderIconBrightBlock');
  const csFolderIconBrightSlider = document.getElementById('csFolderIconBrightSlider');
  const csFolderIconBrightVal = document.getElementById('csFolderIconBrightVal');
  const csBrandLogoBrightBlock = document.getElementById('csBrandLogoBrightBlock');
  const csBrandLogoBrightSlider = document.getElementById('csBrandLogoBrightSlider');
  const csBrandLogoBrightVal = document.getElementById('csBrandLogoBrightVal');
  const csAccordionBrightBlock = document.getElementById('csAccordionBrightBlock');
  const csAccordionBrightSlider = document.getElementById('csAccordionBrightSlider');
  const csAccordionBrightVal = document.getElementById('csAccordionBrightVal');
  const csResetBtn = document.getElementById('csResetBtn');

  const errorLogAccordionBtn = document.getElementById('errorLogAccordionBtn');
  const errorLogAccordionCollapse = document.getElementById('errorLogAccordionCollapse');
  const errorLogBtnVal = document.getElementById('errorLogBtnVal');
  const errorLogMeta = document.getElementById('errorLogMeta');
  const errorLogOutput = document.getElementById('errorLogOutput');
  const errorLogSaveBtn = document.getElementById('errorLogSaveBtn');
  const errorLogClearBtn = document.getElementById('errorLogClearBtn');

  const drawerVersionBadge = document.getElementById('drawerVersionBadge');
  const devToolsAccordionBtn = document.getElementById('devToolsAccordionBtn');
  const devToolsAccordionCollapse = document.getElementById('devToolsAccordionCollapse');
  const devShowChatPropsToggle = document.getElementById('devShowChatPropsToggle');
  const devShowChatPropsVal = document.getElementById('devShowChatPropsVal');
  const devDemoTouchToggle = document.getElementById('devDemoTouchToggle');
  const devDemoTouchVal = document.getElementById('devDemoTouchVal');

  let keyReloadTimer = null;
  let lastFetchedOrKey = '';

  /* =========================================================================
     MEDIA & DOCS MANAGER STATE & HELPERS
     ========================================================================= */
  let mediaActiveTab = 'media'; // 'media' | 'docs'
  let mediaSortMode = 'newest'; // 'newest' | 'oldest' | 'largest'
  const selectedMediaIds = new Set();
  let drawerFabExpanded = false;
  let drawerFabRecoilTimer = null;
  let lastMediaCatalog = { items: [], mediaBytes: 0, docsBytes: 0, totalBytes: 0, mediaCount: 0, docsCount: 0, totalCount: 0 };

  function formatStorageBytes(bytes) {
    if (APP.backup && typeof APP.backup.formatBytes === 'function') {
      return APP.backup.formatBytes(bytes);
    }
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${Math.round(b)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function getMediaTypeBadge(item) {
    if (!item) return 'FILE';
    if (item.kind === 'pdf') return 'PDF';
    const m = String(item.name || '').match(/\.([a-z0-9]{1,5})$/i);
    if (m) return m[1].toUpperCase();
    if (item.kind === 'image') return 'IMG';
    if (item.kind === 'audio') return 'AUD';
    if (item.kind === 'video') return 'VID';
    return 'TXT';
  }

  function getMediaSortLabel(mode) {
    if (mode === 'oldest') return 'Oldest';
    if (mode === 'largest') return 'Largest';
    return 'Newest';
  }

  function getFreshMediaCatalog() {
    if (APP.media && typeof APP.media.buildCatalog === 'function') {
      lastMediaCatalog = APP.media.buildCatalog();
    } else {
      lastMediaCatalog = { items: [], mediaBytes: 0, docsBytes: 0, totalBytes: 0, mediaCount: 0, docsCount: 0, totalCount: 0 };
    }
    return lastMediaCatalog;
  }

  function getVisibleMediaItems(catalog) {
    const cat = catalog || lastMediaCatalog;
    const list = (cat.items || []).filter((it) => it && it.category === mediaActiveTab);
    list.sort((a, b) => {
      if (mediaSortMode === 'oldest') {
        const diff = (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
        if (diff !== 0) return diff;
        return (Number(b.size) || 0) - (Number(a.size) || 0);
      }
      if (mediaSortMode === 'largest') {
        const diff = (Number(b.size) || 0) - (Number(a.size) || 0);
        if (diff !== 0) return diff;
        return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      }
      const diff = (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
      if (diff !== 0) return diff;
      return (Number(b.size) || 0) - (Number(a.size) || 0);
    });
    return list;
  }

  function triggerDrawerFabRecoil() {
    if (!closeDrawerBtn) return;
    closeDrawerBtn.classList.remove('is-launching');
    void closeDrawerBtn.offsetWidth;
    closeDrawerBtn.classList.add('is-launching');
    clearTimeout(drawerFabRecoilTimer);
    drawerFabRecoilTimer = setTimeout(() => {
      closeDrawerBtn.classList.remove('is-launching');
    }, 420);
  }

  let drawerAdvancedOpen = false;

  function syncDrawerFabCluster(opts = {}) {
    const isOpen = Boolean(drawer && drawer.classList.contains('open'));
    const nextExpanded = Boolean(isOpen && drawerAdvancedOpen && state.mediaAccordionOpen && selectedMediaIds.size > 0);
    const wasExpanded = drawerFabExpanded;
    drawerFabExpanded = nextExpanded;

    if (drawerFabCluster) {
      drawerFabCluster.classList.toggle('is-expanded', nextExpanded);
    }

    [drawerFabDeleteMediaBtn, drawerFabSelectAllBtn].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-hidden', String(!nextExpanded));
      btn.tabIndex = nextExpanded ? 0 : -1;
    });

    if (drawerFabSelectAllBtn) {
      const visible = getVisibleMediaItems();
      const allSelected = visible.length > 0 && visible.every((it) => selectedMediaIds.has(it.mediaId));
      const lblEl = drawerFabSelectAllBtn.querySelector('.fab-sat-label');
      if (lblEl) lblEl.textContent = allSelected ? 'None' : 'All';
      drawerFabSelectAllBtn.setAttribute('aria-label', allSelected ? 'Clear selection' : 'Select all visible files');
    }

    if (nextExpanded && !wasExpanded && !opts.silent) {
      triggerDrawerFabRecoil();
    } else if (!nextExpanded && closeDrawerBtn) {
      clearTimeout(drawerFabRecoilTimer);
      drawerFabRecoilTimer = null;
      closeDrawerBtn.classList.remove('is-launching');
    }
  }

  function syncMediaSelectionBar() {
    const visible = getVisibleMediaItems();
    const visibleMap = new Map();
    visible.forEach((it) => visibleMap.set(it.mediaId, it));

    // Prune any selection IDs no longer in the visible tab
    Array.from(selectedMediaIds).forEach((id) => {
      if (!visibleMap.has(id)) selectedMediaIds.delete(id);
    });

    const count = selectedMediaIds.size;
    let totalBytes = 0;
    selectedMediaIds.forEach((id) => {
      const item = visibleMap.get(id);
      if (item) totalBytes += Number(item.size) || 0;
    });

    if (mediaSelBar) {
      mediaSelBar.hidden = count === 0;
    }
    if (mediaSelSummary && count > 0) {
      mediaSelSummary.textContent = `${count} selected · ${formatStorageBytes(totalBytes)}`;
    }
    syncDrawerFabCluster();
  }

  function clearMediaSelection(opts = {}) {
    if (selectedMediaIds.size === 0) {
      syncDrawerFabCluster({ silent: true });
      return;
    }
    selectedMediaIds.clear();
    if (mediaMgrList) {
      mediaMgrList.querySelectorAll('.media-mgr-card.selected').forEach((card) => {
        card.classList.remove('selected');
        const chk = card.querySelector('.media-mgr-check-col');
        if (chk) chk.setAttribute('aria-checked', 'false');
      });
    }
    if (mediaSelBar) mediaSelBar.hidden = true;
    syncDrawerFabCluster({ silent: Boolean(opts && opts.silent) });
  }

  function toggleMediaItemSelection(mediaId, cardEl, checkEl) {
    if (!mediaId) return;
    const willSelect = !selectedMediaIds.has(mediaId);
    if (willSelect) selectedMediaIds.add(mediaId);
    else selectedMediaIds.delete(mediaId);

    if (cardEl) cardEl.classList.toggle('selected', willSelect);
    if (checkEl) checkEl.setAttribute('aria-checked', String(willSelect));
    syncMediaSelectionBar();
  }

  function syncMediaHeaderUI() {
    const catalog = getFreshMediaCatalog();
    if (mediaBtnVal) {
      mediaBtnVal.textContent = formatStorageBytes(catalog.totalBytes);
    }
    if (mediaTabMediaCount) {
      mediaTabMediaCount.textContent = String(catalog.mediaCount);
    }
    if (mediaTabDocsCount) {
      mediaTabDocsCount.textContent = String(catalog.docsCount);
    }
    if (mediaTabMediaBtn) {
      const isMedia = mediaActiveTab === 'media';
      mediaTabMediaBtn.classList.toggle('is-active', isMedia);
      mediaTabMediaBtn.setAttribute('aria-selected', String(isMedia));
    }
    if (mediaTabDocsBtn) {
      const isDocs = mediaActiveTab === 'docs';
      mediaTabDocsBtn.classList.toggle('is-active', isDocs);
      mediaTabDocsBtn.setAttribute('aria-selected', String(isDocs));
    }
    if (mediaSortLabel) {
      mediaSortLabel.textContent = getMediaSortLabel(mediaSortMode);
    }
    return catalog;
  }

  function renderMediaManagerList() {
    const catalog = syncMediaHeaderUI();
    if (!mediaMgrList) return;

    const visible = getVisibleMediaItems(catalog);
    const validVisible = new Set(visible.map((it) => it.mediaId));
    Array.from(selectedMediaIds).forEach((id) => {
      if (!validVisible.has(id)) selectedMediaIds.delete(id);
    });

    if (visible.length === 0) {
      mediaMgrList.innerHTML = mediaActiveTab === 'media'
        ? '<div class="media-mgr-empty">No stored media files</div>'
        : '<div class="media-mgr-empty">No stored documents</div>';
      syncMediaSelectionBar();
      return;
    }

    const nowDate = new Date();
    const frag = document.createDocumentFragment();

    visible.forEach((item) => {
      const isSel = selectedMediaIds.has(item.mediaId);
      const card = document.createElement('div');
      card.className = `media-mgr-card${isSel ? ' selected' : ''}`;
      card.dataset.mediaId = item.mediaId;

      const main = document.createElement('div');
      main.className = 'media-mgr-card-main';

      // Context snippet from the message (or start of next assistant reply)
      const ctxEl = document.createElement('div');
      if (item.contextText) {
        ctxEl.className = `media-mgr-context${item.contextIsReply ? ' is-reply' : ''}`;
        ctxEl.textContent = item.contextIsReply ? `↳ ${item.contextText}` : item.contextText;
      } else {
        ctxEl.className = 'media-mgr-context is-empty';
        ctxEl.textContent = 'No message text';
      }
      main.appendChild(ctxEl);

      // Interactive file frame button -> loads full file on demand from IDB
      const fileBtn = document.createElement('button');
      fileBtn.type = 'button';
      fileBtn.className = 'media-mgr-file-btn';
      fileBtn.setAttribute('aria-label', `Open ${item.name}`);

      const subParts = [formatStorageBytes(item.size)];
      if (item.w > 0 && item.h > 0) {
        subParts.push(`${item.w}×${item.h}`);
      }
      const refHtml = item.refCount > 1
        ? `<span class="media-mgr-ref-pill" title="Referenced in ${item.refCount} posts">×${item.refCount}</span>`
        : '';

      fileBtn.innerHTML = `
        <span class="media-mgr-type-badge">${escapeHtml(getMediaTypeBadge(item))}</span>
        <span class="media-mgr-file-info">
          <span class="media-mgr-file-name">${escapeHtml(item.name || 'File')}</span>
          <span class="media-mgr-file-sub">${escapeHtml(subParts.join(' · '))}</span>
        </span>
        ${refHtml}
      `;
      fileBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (APP.feed && typeof APP.feed.openMediaViewer === 'function') {
          APP.feed.openMediaViewer(item);
        }
      });
      main.appendChild(fileBtn);

      // Post date & chat title
      const metaEl = document.createElement('div');
      metaEl.className = 'media-mgr-meta';
      const dateLabel = formatTimestampLabel(item.createdAt, 'Unknown date', nowDate);
      const hiddenIcoHtml = item.chatHidden && ICONS.eyeOff
        ? `<span class="media-mgr-hidden-ico" title="Hidden chat" aria-hidden="true">${ICONS.eyeOff}</span>`
        : '';
      metaEl.innerHTML = `
        <span class="media-mgr-meta-date">${escapeHtml(dateLabel)}</span>
        <span class="media-mgr-meta-sep" aria-hidden="true">·</span>
        ${hiddenIcoHtml}
        <span class="media-mgr-meta-chat">${escapeHtml(item.chatTitle || 'New Chat')}</span>
      `;
      main.appendChild(metaEl);

      // Right selection checkbox column
      const checkCol = document.createElement('div');
      checkCol.className = 'media-mgr-check-col';
      checkCol.setAttribute('role', 'checkbox');
      checkCol.setAttribute('aria-checked', String(isSel));
      checkCol.setAttribute('aria-label', `Select ${item.name || 'file'}`);
      checkCol.innerHTML = `
        <div class="ios-checkbox">
          <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
        </div>
      `;
      checkCol.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        toggleMediaItemSelection(item.mediaId, card, checkCol);
      });

      card.appendChild(main);
      card.appendChild(checkCol);
      frag.appendChild(card);
    });

    mediaMgrList.textContent = '';
    mediaMgrList.appendChild(frag);
    syncMediaSelectionBar();
  }

  function getMediaSelectPresets() {
    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    if (visible.length === 0) return [];
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const defs = [
      { id: 'older_30d', label: 'Older than 30 days', match: (it) => it.createdAt > 0 && (now - it.createdAt) >= 30 * DAY_MS },
      { id: 'older_7d', label: 'Older than 7 days', match: (it) => it.createdAt > 0 && (now - it.createdAt) >= 7 * DAY_MS },
      { id: 'larger_1m', label: 'Larger than 1 MB', match: (it) => (Number(it.size) || 0) >= 1024 * 1024 },
      { id: 'all', label: mediaActiveTab === 'media' ? 'All media' : 'All docs', match: () => true }
    ];
    return defs.map((d) => {
      let count = 0;
      let bytes = 0;
      for (let i = 0; i < visible.length; i++) {
        if (d.match(visible[i])) {
          count += 1;
          bytes += Number(visible[i].size) || 0;
        }
      }
      return { id: d.id, label: d.label, count, bytes };
    });
  }

  function applyMediaSelectPreset(presetId) {
    if (presetId === 'clear') {
      clearMediaSelection();
      return;
    }
    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    selectedMediaIds.clear();

    visible.forEach((it) => {
      let ok = false;
      if (presetId === 'older_30d') ok = it.createdAt > 0 && (now - it.createdAt) >= 30 * DAY_MS;
      else if (presetId === 'older_7d') ok = it.createdAt > 0 && (now - it.createdAt) >= 7 * DAY_MS;
      else if (presetId === 'larger_1m') ok = (Number(it.size) || 0) >= 1024 * 1024;
      else if (presetId === 'all') ok = true;
      if (ok) selectedMediaIds.add(it.mediaId);
    });

    if (mediaMgrList) {
      mediaMgrList.querySelectorAll('.media-mgr-card').forEach((card) => {
        const isSel = selectedMediaIds.has(card.dataset.mediaId);
        card.classList.toggle('selected', isSel);
        const chk = card.querySelector('.media-mgr-check-col');
        if (chk) chk.setAttribute('aria-checked', String(isSel));
      });
    }
    syncMediaSelectionBar();
  }

  function setMediaSort(nextMode) {
    if (nextMode !== 'newest' && nextMode !== 'oldest' && nextMode !== 'largest') return;
    mediaSortMode = nextMode;
    renderMediaManagerList();
  }

  async function confirmAndDeleteSelectedMedia() {
    if (state.micState !== 'idle' || selectedMediaIds.size === 0) return;
    if (!APP.media || typeof APP.media.deleteMany !== 'function') return;

    const visible = getVisibleMediaItems(getFreshMediaCatalog());
    const visibleMap = new Map();
    visible.forEach((it) => visibleMap.set(it.mediaId, it));

    const idsToDelete = Array.from(selectedMediaIds).filter((id) => visibleMap.has(id));
    if (idsToDelete.length === 0) {
      clearMediaSelection();
      return;
    }

    let freedBytes = 0;
    idsToDelete.forEach((id) => {
      const it = visibleMap.get(id);
      if (it) freedBytes += Number(it.size) || 0;
    });

    const count = idsToDelete.length;
    const sizeText = formatStorageBytes(freedBytes);
    const title = count === 1 ? 'Delete file?' : `Delete ${count} files?`;
    const message = `Delete ${count === 1 ? 'this file' : `${count} files`} (${sizeText}) from local storage? Chat posts will stay intact with file placeholders. This cannot be undone.`;

    if (APP.modal && typeof APP.modal.openConfirm === 'function') {
      const confirmed = await APP.modal.openConfirm({
        title,
        message,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!confirmed) return;
    }

    selectedMediaIds.clear();
    await APP.media.deleteMany(idsToDelete);
    renderMediaManagerList();
    if (state.backupAccordionOpen) {
      renderBackupStatsPanel();
    }
    showToast(`Deleted ${count} ${count === 1 ? 'file' : 'files'} · ${sizeText} freed`);
  }

  /* =========================================================================
     CUSTOM AI PROVIDER KEYS (DYNAMIC ADD / DELETE, PERSISTED IN IDB KV)
     ========================================================================= */
  const CUSTOM_KEYS_KV_ID = 'customProviderKeys';
  const PASTE_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>';
  const EYE_ICON_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';

  async function readClipboardKeyText() {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      showToast('Clipboard access unavailable');
      return null;
    }
    try {
      const txt = await navigator.clipboard.readText();
      const cleaned = String(txt || '').trim();
      if (!cleaned) {
        showToast('Clipboard is empty');
        return null;
      }
      return cleaned;
    } catch (_) {
      showToast('Clipboard access denied');
      return null;
    }
  }
  const TRASH_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path></svg>';

  const REFRESH_ICON_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>';
  const CHEV_ICON_SVG = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';

  let customProviderEntries = [{ id: 'cpk-0', apiKey: '', url: '', visible: false }];
  let customKeysLoaded = false;
  let customKeysLoading = false;
  let customKeysSaveTimer = null;
  let customKeySeq = 1;

  function computeCustomEntryBadge(entry) {
    const key = sanitizeApiKey((entry && entry.apiKey) || '');
    const url = normalizeEndpointUrl((entry && entry.url) || '');
    if (!key && !url) return 'Auto';
    const prov = detectCustomApiProvider(key, 'auto', url);
    if (prov === 'custom' && !url) return 'Set URL';
    return getProviderDisplayLabel(prov, url);
  }

  function syncLegacyElevenKeyFromCustomEntries() {
    const matchedEntry = customProviderEntries.find((e) => {
      const k = sanitizeApiKey((e && e.apiKey) || '');
      if (!k) return false;
      return detectCustomApiProvider(k, 'auto', e.url) === 'elevenlabs';
    });
    const nextEleven = matchedEntry ? sanitizeApiKey(matchedEntry.apiKey) : '';
    if (nextEleven !== (state.apiKeys.elevenlabs || '')) {
      state.apiKeys.elevenlabs = nextEleven;
      if (elevenKeyInput) elevenKeyInput.value = nextEleven;
      persistSettings(true);
      if (nextEleven && APP.tts && typeof APP.tts.fetchElevenVoices === 'function') {
        APP.tts.fetchElevenVoices();
      }
    }
  }

  function fetchModelsForCustomKeyEntry(entry, showFeedback = false) {
    if (!entry) return;
    const key = sanitizeApiKey(entry.apiKey || '');
    const url = normalizeEndpointUrl(entry.url || '', { forOpenAiCompat: true });
    if (!key && !url) {
      if (showFeedback) showToast('Enter an API key or Endpoint URL first');
      return;
    }
    const prov = detectCustomApiProvider(key, 'auto', url);
    if (prov === 'elevenlabs') {
      syncLegacyElevenKeyFromCustomEntries();
      if (APP.tts && typeof APP.tts.fetchElevenVoices === 'function') {
        APP.tts.fetchElevenVoices();
        if (showFeedback) showToast('Refreshing ElevenLabs voices…');
      }
      return;
    }
    if (prov === 'fish') {
      if (showFeedback) showToast('Fish Audio key saved (use in Persona Voice)');
      return;
    }
    if (prov === 'custom' && !url) {
      if (showFeedback) showToast('Select a provider preset or enter Endpoint URL for this key');
      return;
    }
    const globals = typeof getGlobalLlmEndpoints === 'function' ? getGlobalLlmEndpoints() : [];
    const targetEp = globals.find((ep) => ep && ep.apiKey === key && (!url || ep.explicitUrl === url || ep.baseUrl === url));
    if (targetEp && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
      APP.chat.fetchModelsForEndpoint(targetEp, { showFeedback, force: true });
    } else if (APP.chat && typeof APP.chat.fetchModels === 'function') {
      APP.chat.fetchModels(showFeedback);
    }
  }

  function persistCustomProviderKeys(immediate = false, triggerFetchEntry = null) {
    const normalized = normalizeCustomProviderEntries(
      customProviderEntries.map((e) => ({
        id: e.id,
        apiKey: sanitizeApiKey((e && e.apiKey) || ''),
        url: normalizeEndpointUrl((e && e.url) || '', { forOpenAiCompat: true })
      }))
    );
    state.customProviderKeys = normalized;
    syncWebSearchUI();

    const saveNow = () => {
      if (typeof idbPut === 'function') {
        idbPut('kv', { key: CUSTOM_KEYS_KV_ID, value: normalized });
      }
      persistSettings(immediate);
      syncLegacyElevenKeyFromCustomEntries();
      if (triggerFetchEntry) {
        fetchModelsForCustomKeyEntry(triggerFetchEntry, false);
      }
    };

    if (immediate) {
      clearTimeout(customKeysSaveTimer);
      customKeysSaveTimer = null;
      saveNow();
      return;
    }
    clearTimeout(customKeysSaveTimer);
    customKeysSaveTimer = setTimeout(() => {
      customKeysSaveTimer = null;
      saveNow();
    }, 260);
  }

  function syncCustomProviderEntriesFromState() {
    const src = normalizeCustomProviderEntries(state.customProviderKeys);
    const prevVis = new Map(customProviderEntries.map((e) => [e.id, Boolean(e.visible)]));
    customProviderEntries = src.map((e) => ({
      id: e.id || `cpk-${customKeySeq++}`,
      apiKey: e.apiKey || '',
      url: e.url || '',
      visible: prevVis.get(e.id) || false
    }));
    const activeEl = document.activeElement;
    if (!customProviderKeysList || !activeEl || !customProviderKeysList.contains(activeEl)) {
      renderCustomProviderKeys();
    }
  }

  function renderCustomProviderKeys(focusIdx = -1) {
    if (!customProviderKeysList) return;
    if (!Array.isArray(customProviderEntries) || customProviderEntries.length === 0) {
      customProviderEntries = [{ id: `cpk-${customKeySeq++}`, apiKey: '', url: '', visible: false }];
    }

    const frag = document.createDocumentFragment();
    let inputToFocus = null;

    customProviderEntries.forEach((entry, idx) => {
      const keyInputId = `customProviderKeyInput_${entry.id}`;
      const urlInputId = `customProviderUrlInput_${entry.id}`;
      const item = document.createElement('div');
      item.className = 'field-group drawer-custom-key-item';
      item.dataset.customKeyIdx = String(idx);

      const head = document.createElement('div');
      head.className = 'drawer-custom-key-head';

      const label = document.createElement('label');
      label.className = 'field-label';
      label.setAttribute('for', keyInputId);
      label.textContent = customProviderEntries.length > 1 ? `AI Provider #${idx + 1}` : 'Custom AI Provider';

      const badge = document.createElement('span');
      badge.className = 'drawer-custom-key-badge';
      badge.textContent = computeCustomEntryBadge(entry);

      head.appendChild(label);
      head.appendChild(badge);

      const row = document.createElement('div');
      row.className = 'drawer-custom-key-row';

      const wrap = document.createElement('div');
      wrap.className = 'input-wrap';

      const inp = document.createElement('input');
      inp.type = entry.visible ? 'text' : 'password';
      inp.id = keyInputId;
      inp.className = 'drawer-custom-key-input';
      inp.placeholder = 'API key...';
      inp.autocomplete = 'new-password';
      inp.setAttribute('autocorrect', 'off');
      inp.setAttribute('autocapitalize', 'off');
      inp.setAttribute('data-lpignore', 'true');
      inp.setAttribute('data-1p-ignore', '');
      inp.spellcheck = false;
      inp.value = entry.apiKey || '';

      const updateBadge = () => {
        badge.textContent = computeCustomEntryBadge(entry);
      };

      inp.addEventListener('input', () => {
        entry.apiKey = sanitizeApiKey(inp.value || '');
        updateBadge();
        persistCustomProviderKeys(false);
      });
      inp.addEventListener('change', () => {
        const clean = sanitizeApiKey(inp.value || '');
        entry.apiKey = clean;
        if (inp.value !== clean) inp.value = clean;
        updateBadge();
        persistCustomProviderKeys(true, clean ? entry : null);
      });
      inp.addEventListener('blur', () => {
        const clean = sanitizeApiKey(inp.value || '');
        entry.apiKey = clean;
        if (inp.value !== clean) inp.value = clean;
        updateBadge();
        persistCustomProviderKeys(true, clean ? entry : null);
      });

      const pasteBtn = document.createElement('button');
      pasteBtn.type = 'button';
      pasteBtn.className = 'paste-key-btn';
      pasteBtn.setAttribute('aria-label', 'Paste API Key');
      pasteBtn.title = 'Paste';
      pasteBtn.innerHTML = PASTE_ICON_SVG;
      pasteBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle') return;
        const pasted = await readClipboardKeyText();
        if (!pasted) return;
        const clean = sanitizeApiKey(pasted);
        if (!clean) {
          showToast('Clipboard has no valid API key');
          return;
        }
        entry.apiKey = clean;
        inp.value = clean;
        updateBadge();
        persistCustomProviderKeys(true, entry);
        showToast('API key pasted');
      });

      const eyeBtn = document.createElement('button');
      eyeBtn.type = 'button';
      eyeBtn.className = 'eye-btn';
      eyeBtn.setAttribute('aria-label', 'Show API Key');
      eyeBtn.innerHTML = EYE_ICON_SVG;
      eyeBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        entry.visible = !entry.visible;
        inp.type = entry.visible ? 'text' : 'password';
      });

      wrap.appendChild(inp);
      wrap.appendChild(pasteBtn);
      wrap.appendChild(eyeBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'drawer-key-del-btn';
      delBtn.setAttribute('aria-label', 'Delete API Key');
      delBtn.innerHTML = TRASH_ICON_SVG;
      delBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        if (customProviderEntries.length > 1) {
          customProviderEntries.splice(idx, 1);
          persistCustomProviderKeys(true);
          renderCustomProviderKeys();
        } else {
          entry.apiKey = '';
          entry.url = '';
          inp.value = '';
          urlInp.value = '';
          updateBadge();
          persistCustomProviderKeys(true);
        }
      });

      row.appendChild(wrap);
      row.appendChild(delBtn);

      // Editable Endpoint URL combobox row (Auto + presets popover + refresh models)
      const urlRow = document.createElement('div');
      urlRow.className = 'drawer-custom-url-row';

      const urlWrap = document.createElement('div');
      urlWrap.className = 'input-wrap';

      const urlInp = document.createElement('input');
      urlInp.type = 'url';
      urlInp.id = urlInputId;
      urlInp.className = 'url-combo-input';
      urlInp.placeholder = 'Auto (detect by key)';
      urlInp.autocomplete = 'off';
      urlInp.setAttribute('autocorrect', 'off');
      urlInp.setAttribute('autocapitalize', 'off');
      urlInp.spellcheck = false;
      urlInp.value = entry.url || '';

      urlInp.addEventListener('input', () => {
        entry.url = normalizeEndpointUrl(urlInp.value || '', { forOpenAiCompat: true });
        updateBadge();
        persistCustomProviderKeys(false);
      });
      urlInp.addEventListener('change', () => {
        const clean = normalizeEndpointUrl(urlInp.value || '', { forOpenAiCompat: true });
        entry.url = clean;
        if (urlInp.value !== clean) urlInp.value = clean;
        updateBadge();
        const shouldFetch = Boolean(entry.apiKey || (clean && detectCustomApiProvider(entry.apiKey, 'auto', clean) === 'custom'));
        persistCustomProviderKeys(true, shouldFetch ? entry : null);
      });
      urlInp.addEventListener('blur', () => {
        const clean = normalizeEndpointUrl(urlInp.value || '', { forOpenAiCompat: true });
        entry.url = clean;
        if (urlInp.value !== clean) urlInp.value = clean;
        updateBadge();
        persistCustomProviderKeys(true);
      });

      const urlPresetBtn = document.createElement('button');
      urlPresetBtn.type = 'button';
      urlPresetBtn.className = 'url-combo-btn';
      urlPresetBtn.dataset.urlTarget = urlInputId;
      urlPresetBtn.dataset.urlKind = 'all';
      urlPresetBtn.setAttribute('aria-label', 'Choose provider URL');
      urlPresetBtn.innerHTML = CHEV_ICON_SVG;
      urlPresetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (APP.ui && typeof APP.ui.openPopover === 'function') {
          APP.ui.openPopover('urlPreset', urlPresetBtn);
        }
      });

      urlWrap.appendChild(urlInp);
      urlWrap.appendChild(urlPresetBtn);

      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'drawer-key-refresh-btn';
      refreshBtn.setAttribute('aria-label', 'Fetch models for this key');
      refreshBtn.title = 'Fetch models';
      refreshBtn.innerHTML = REFRESH_ICON_SVG;
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        const cleanK = sanitizeApiKey(inp.value || '');
        const cleanU = normalizeEndpointUrl(urlInp.value || '', { forOpenAiCompat: true });
        entry.apiKey = cleanK;
        entry.url = cleanU;
        if (inp.value !== cleanK) inp.value = cleanK;
        if (urlInp.value !== cleanU) urlInp.value = cleanU;
        updateBadge();
        persistCustomProviderKeys(true);
        fetchModelsForCustomKeyEntry(entry, true);
      });

      urlRow.appendChild(urlWrap);
      urlRow.appendChild(refreshBtn);

      item.appendChild(head);
      item.appendChild(row);
      item.appendChild(urlRow);
      frag.appendChild(item);

      if (idx === focusIdx) {
        inputToFocus = inp;
      }
    });

    customProviderKeysList.textContent = '';
    customProviderKeysList.appendChild(frag);

    if (inputToFocus) {
      requestAnimationFrame(() => {
        try { inputToFocus.focus(); } catch (_) {}
      });
    }
  }

  async function loadCustomProviderKeys() {
    if (customKeysLoaded) {
      syncCustomProviderEntriesFromState();
      return;
    }
    if (customKeysLoading) return;
    customKeysLoading = true;
    try {
      const fromState = normalizeCustomProviderEntries(state.customProviderKeys);
      const hasStateData = fromState.some((e) => e && (e.apiKey || e.url));
      if (hasStateData) {
        customProviderEntries = fromState.map((e) => ({
          id: e.id || `cpk-${customKeySeq++}`,
          apiKey: e.apiKey || '',
          url: e.url || '',
          visible: false
        }));
      } else if (!state.hydrated) {
        const rec = typeof idbGet === 'function' ? await idbGet('kv', CUSTOM_KEYS_KV_ID) : null;
        const savedList = rec && Array.isArray(rec.value) ? rec.value : null;
        if (savedList && savedList.length > 0) {
          const migrated = normalizeCustomProviderEntries(savedList);
          customProviderEntries = migrated.map((e) => ({
            id: e.id || `cpk-${customKeySeq++}`,
            apiKey: e.apiKey || '',
            url: e.url || '',
            visible: false
          }));
        } else {
          const legacyEleven = String((state.apiKeys && state.apiKeys.elevenlabs) || '').trim();
          if (legacyEleven && customProviderEntries.length === 1 && !customProviderEntries[0].apiKey) {
            customProviderEntries[0].apiKey = legacyEleven;
          }
        }
      }
      state.customProviderKeys = normalizeCustomProviderEntries(customProviderEntries);
      customKeysLoaded = true;
      renderCustomProviderKeys();
    } catch (_) {
      customKeysLoaded = false;
    } finally {
      customKeysLoading = false;
    }
  }

  if (addCustomProviderKeyBtn) {
    addCustomProviderKeyBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      customProviderEntries.push({
        id: `cpk-${customKeySeq++}`,
        apiKey: '',
        url: '',
        visible: false
      });
      persistCustomProviderKeys(true);
      renderCustomProviderKeys(customProviderEntries.length - 1);
    });
  }

  renderCustomProviderKeys();
  loadCustomProviderKeys();

  /* =========================================================================
     GLOBAL SELF-HOST (SETTINGS -> AI PROVIDERS / API KEYS)
     ========================================================================= */
  const drawerSelfHostToggle = document.getElementById('drawerSelfHostToggle');
  const drawerSelfHostVal = document.getElementById('drawerSelfHostVal');
  const drawerSelfHostUrlRow = document.getElementById('drawerSelfHostUrlRow');
  const drawerSelfHostUrlInput = document.getElementById('drawerSelfHostUrlInput');
  const drawerSelfHostRefreshBtn = document.getElementById('drawerSelfHostRefreshBtn');
  const drawerSelfHostKeyRow = document.getElementById('drawerSelfHostKeyRow');
  const drawerSelfHostKeyInput = document.getElementById('drawerSelfHostKeyInput');
  const drawerSelfHostManualModelRow = document.getElementById('drawerSelfHostManualModelRow');
  const drawerSelfHostManualModelInput = document.getElementById('drawerSelfHostManualModelInput');

  function syncGlobalSelfHostUI() {
    const gsh = normalizeGlobalSelfHost(state.globalSelfHost);
    state.globalSelfHost = gsh;
    const isMicLocked = state.micState !== 'idle';
    const on = Boolean(gsh.enabled);

    if (drawerSelfHostToggle) {
      drawerSelfHostToggle.setAttribute('aria-checked', String(on));
      const pill = drawerSelfHostToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', on);
      drawerSelfHostToggle.disabled = isMicLocked;
    }
    if (drawerSelfHostVal) drawerSelfHostVal.textContent = on ? 'On' : 'Off';

    const subDis = !on || isMicLocked;
    [drawerSelfHostUrlRow, drawerSelfHostKeyRow, drawerSelfHostManualModelRow].forEach((r) => {
      if (r) r.classList.toggle('is-disabled', subDis);
    });
    [drawerSelfHostUrlInput, drawerSelfHostRefreshBtn, drawerSelfHostKeyInput, drawerSelfHostManualModelInput].forEach((el) => {
      if (!el) return;
      el.disabled = subDis;
      if (subDis) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    if (drawerSelfHostUrlInput && drawerSelfHostUrlInput !== document.activeElement) {
      drawerSelfHostUrlInput.value = gsh.url || '';
    }
    if (drawerSelfHostKeyInput && drawerSelfHostKeyInput !== document.activeElement) {
      drawerSelfHostKeyInput.value = gsh.apiKey || '';
    }
    if (drawerSelfHostManualModelInput && drawerSelfHostManualModelInput !== document.activeElement) {
      drawerSelfHostManualModelInput.value = gsh.manualModel || '';
    }
  }

  function applyGlobalSelfHostUpdate(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    syncGlobalSelfHostUI();
    persistSettings(Boolean(o.immediate));
    const activePer = typeof getActivePersona === 'function' ? getActivePersona() : null;
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function' && !(activePer && activePer.customModelEnabled)) {
      APP.chat.applyPersonaEndpoint(activePer, { persist: false, skipFetch: !o.fetch });
    }
    if (o.fetch && state.globalSelfHost && state.globalSelfHost.enabled && state.globalSelfHost.url) {
      const globals = typeof getGlobalLlmEndpoints === 'function' ? getGlobalLlmEndpoints() : [];
      const shEp = globals.find((ep) => ep && ep.scope === 'global_self_host');
      if (shEp && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
        APP.chat.fetchModelsForEndpoint(shEp, { showFeedback: Boolean(o.showFeedback), force: Boolean(o.force) });
      }
    }
  }

  if (drawerSelfHostToggle) {
    drawerSelfHostToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const gsh = normalizeGlobalSelfHost(state.globalSelfHost);
      gsh.enabled = !gsh.enabled;
      state.globalSelfHost = gsh;
      applyGlobalSelfHostUpdate({ immediate: true, fetch: gsh.enabled && Boolean(gsh.url), force: false });
    });
  }
  if (drawerSelfHostUrlInput) {
    drawerSelfHostUrlInput.addEventListener('input', () => {
      state.globalSelfHost = normalizeGlobalSelfHost(Object.assign({}, state.globalSelfHost, { url: drawerSelfHostUrlInput.value }));
      persistSettings(false);
    });
    drawerSelfHostUrlInput.addEventListener('blur', () => {
      const clean = normalizeSelfHostUrl(drawerSelfHostUrlInput.value);
      state.globalSelfHost = normalizeGlobalSelfHost(Object.assign({}, state.globalSelfHost, { url: clean }));
      if (drawerSelfHostUrlInput.value !== clean) drawerSelfHostUrlInput.value = clean;
      applyGlobalSelfHostUpdate({ immediate: true, fetch: Boolean(clean), force: false });
    });
  }
  if (drawerSelfHostKeyInput) {
    drawerSelfHostKeyInput.addEventListener('input', () => {
      state.globalSelfHost = normalizeGlobalSelfHost(Object.assign({}, state.globalSelfHost, { apiKey: sanitizeApiKey(drawerSelfHostKeyInput.value) }));
      persistSettings(false);
    });
    const commitDrawerShKey = () => {
      const clean = sanitizeApiKey(drawerSelfHostKeyInput.value || '');
      state.globalSelfHost = normalizeGlobalSelfHost(Object.assign({}, state.globalSelfHost, { apiKey: clean }));
      if (drawerSelfHostKeyInput.value !== clean) drawerSelfHostKeyInput.value = clean;
      applyGlobalSelfHostUpdate({ immediate: true, fetch: Boolean(state.globalSelfHost.url), force: false });
    };
    drawerSelfHostKeyInput.addEventListener('change', commitDrawerShKey);
    drawerSelfHostKeyInput.addEventListener('blur', commitDrawerShKey);
  }
  if (drawerSelfHostManualModelInput) {
    drawerSelfHostManualModelInput.addEventListener('input', () => {
      state.globalSelfHost = normalizeGlobalSelfHost(Object.assign({}, state.globalSelfHost, { manualModel: drawerSelfHostManualModelInput.value }));
      persistSettings(false);
    });
    drawerSelfHostManualModelInput.addEventListener('blur', () => {
      applyGlobalSelfHostUpdate({ immediate: true, fetch: false });
    });
  }
  if (drawerSelfHostRefreshBtn) {
    drawerSelfHostRefreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || drawerSelfHostRefreshBtn.disabled) return;
      applyGlobalSelfHostUpdate({ immediate: true, fetch: true, showFeedback: true, force: true });
    });
  }

  /* =========================================================================
     WEB SEARCH ACCORDION (GLOBAL TOGGLE + AUTO FALLBACK + OPTIONAL BYOK/URL)
     ========================================================================= */
  function syncWebSearchUI() {
    const ws = normalizeWebSearch(state.webSearch);
    state.webSearch = ws;
    const isMicLocked = state.micState !== 'idle';
    const on = Boolean(ws.enabled);
    const backend = typeof resolveWebSearchBackend === 'function'
      ? resolveWebSearchBackend()
      : { available: false, label: on ? 'Auto' : 'Off' };

    if (webSearchBtnVal) {
      webSearchBtnVal.textContent = on ? (backend.label || 'Auto') : 'Off';
    }
    if (webSearchEnabledToggle) {
      webSearchEnabledToggle.setAttribute('aria-checked', String(on));
      const pill = webSearchEnabledToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', on);
      webSearchEnabledToggle.disabled = isMicLocked;
      if (isMicLocked) webSearchEnabledToggle.setAttribute('aria-disabled', 'true');
      else webSearchEnabledToggle.removeAttribute('aria-disabled');
    }
    if (webSearchEnabledVal) {
      webSearchEnabledVal.textContent = on ? 'On' : 'Off';
    }
    if (webSearchEngineVal) {
      webSearchEngineVal.textContent = on ? (backend.label || 'Auto') : 'Off';
    }

    const subDis = !on || isMicLocked;
    if (webSearchControlsWrap) {
      webSearchControlsWrap.classList.toggle('is-disabled', subDis);
    }
    [webSearchApiKeyInput, webSearchCustomUrlInput].forEach((el) => {
      if (!el) return;
      el.disabled = subDis;
      if (subDis) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    if (webSearchApiKeyInput && webSearchApiKeyInput !== document.activeElement) {
      webSearchApiKeyInput.value = ws.apiKey || '';
    }
    if (webSearchCustomUrlInput && webSearchCustomUrlInput !== document.activeElement) {
      webSearchCustomUrlInput.value = ws.customUrl || '';
    }
  }

  if (webSearchAccordionBtn && webSearchAccordionCollapse) {
    webSearchAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = webSearchAccordionBtn.classList.toggle('open');
      webSearchAccordionCollapse.classList.toggle('open', isOpen);
      webSearchAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.webSearchAccordionOpen = isOpen;
      if (isOpen) {
        syncWebSearchUI();
      }
    });
  }

  if (webSearchEnabledToggle) {
    webSearchEnabledToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const ws = normalizeWebSearch(state.webSearch);
      ws.enabled = !ws.enabled;
      state.webSearch = ws;
      syncWebSearchUI();
      persistSettings(true);
    });
  }

  if (webSearchApiKeyInput) {
    webSearchApiKeyInput.addEventListener('input', () => {
      state.webSearch = normalizeWebSearch(Object.assign({}, state.webSearch, { apiKey: sanitizeApiKey(webSearchApiKeyInput.value) }));
      syncWebSearchUI();
      persistSettings(false);
    });
    const commitWsKey = () => {
      const clean = sanitizeApiKey(webSearchApiKeyInput.value || '');
      state.webSearch = normalizeWebSearch(Object.assign({}, state.webSearch, { apiKey: clean }));
      if (webSearchApiKeyInput.value !== clean) webSearchApiKeyInput.value = clean;
      syncWebSearchUI();
      persistSettings(true);
    };
    webSearchApiKeyInput.addEventListener('change', commitWsKey);
    webSearchApiKeyInput.addEventListener('blur', commitWsKey);
  }

  if (webSearchCustomUrlInput) {
    webSearchCustomUrlInput.addEventListener('input', () => {
      state.webSearch = normalizeWebSearch(Object.assign({}, state.webSearch, { customUrl: normalizeWebSearchUrl(webSearchCustomUrlInput.value) }));
      syncWebSearchUI();
      persistSettings(false);
    });
    const commitWsUrl = () => {
      const clean = normalizeWebSearchUrl(webSearchCustomUrlInput.value);
      state.webSearch = normalizeWebSearch(Object.assign({}, state.webSearch, { customUrl: clean }));
      if (webSearchCustomUrlInput.value !== clean) webSearchCustomUrlInput.value = clean;
      syncWebSearchUI();
      persistSettings(true);
    };
    webSearchCustomUrlInput.addEventListener('change', commitWsUrl);
    webSearchCustomUrlInput.addEventListener('blur', commitWsUrl);
  }

  /* =========================================================================
     BALANCE & STATS ACCORDION
     ========================================================================= */
  let freeQuotaAccordionOpen = false;
  const STATS_TYPE_ICONS = {
    chat: '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>',
    tts: '<svg viewBox="0 0 24 24"><path d="M11.2 5.4L6.6 9.1H3.6a1.1 1.1 0 0 0-1.1 1.1v3.6a1.1 1.1 0 0 0 1.1 1.1h3l4.6 3.7V5.4z"></path><path d="M15.3 8.8a4.6 4.6 0 0 1 0 6.4"></path><path d="M18.4 5.7a8.9 8.9 0 0 1 0 12.6"></path></svg>',
    stt: '<svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="12" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><line x1="12" y1="19" x2="12" y2="22"></line></svg>'
  };
  function syncBalanceButtonUI() {
    if (!balanceBtnVal) return;
    const bal = APP.chat.getDisplayBalance();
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
    const tickMs = (typeof hasGeminiAiStudioKey === 'function' && hasGeminiAiStudioKey()) ? 15000 : 30000;
    state.statsTickTimer = setInterval(() => {
      if (isBalanceAccordionVisible()) {
        renderStatsPanelContent();
      } else {
        stopStatsTickTimer();
      }
    }, tickMs);
  }

  function buildGeminiAiStudioStatsHtml() {
    const hasKey = typeof hasGeminiAiStudioKey === 'function' && hasGeminiAiStudioKey();
    const gAgg = (APP.chat && typeof APP.chat.aggregateGeminiUsage === 'function')
      ? APP.chat.aggregateGeminiUsage()
      : null;
    if (!hasKey && (!gAgg || !Array.isArray(gAgg.models) || gAgg.models.length === 0)) {
      return '';
    }

    const models = (gAgg && Array.isArray(gAgg.models)) ? gAgg.models : [];
    const resetIn = (gAgg && gAgg.resetIn) ? gAgg.resetIn : '00:00';
    const totalReqDay = (gAgg && gAgg.totalReqDay) || 0;
    const totalTokDay = (gAgg && gAgg.totalTokDay) || 0;
    const hasLearned = Boolean(gAgg && gAgg.hasLearnedLimits);
    const geminiIco = typeof getLlmVendorIcon === 'function' ? getLlmVendorIcon('google/gemini-2.5-flash') : '';

    const buildMetricPill = (kLabel, used, limit, fallbackUnit, isCompact) => {
      const usedStr = isCompact ? formatCompactInt(used) : String(used);
      let valStr = `${usedStr} ${fallbackUnit}`;
      let barHtml = '';
      if (typeof limit === 'number' && limit > 0) {
        const limStr = isCompact ? formatCompactInt(limit) : String(limit);
        valStr = `${usedStr} / ${limStr}`;
        const pct = Math.min(100, Math.max(used > 0 ? 4 : 0, Math.round((used / limit) * 100)));
        const cls = pct >= 95 ? ' is-over' : (pct >= 75 ? ' is-warn' : '');
        barHtml = `<div class="stats-gstudio-bar-track"><div class="stats-gstudio-bar-fill${cls}" style="width:${pct}%;"></div></div>`;
      } else if (limit === 0) {
        valStr = `${usedStr} / 0`;
        barHtml = '<div class="stats-gstudio-bar-track"><div class="stats-gstudio-bar-fill is-over" style="width:100%;"></div></div>';
      }
      return `
        <div class="stats-gstudio-pill">
          <span class="stats-gstudio-pill-k">${escapeHtml(kLabel)}</span>
          <span class="stats-gstudio-pill-v">${escapeHtml(valStr)}</span>
          ${barHtml}
        </div>`;
    };

    let rowsHtml = '';
    if (models.length === 0) {
      rowsHtml = '<div class="stats-quota-empty">No AI Studio requests today (PT day). Usage &amp; 429 limits appear automatically.</div>';
    } else {
      models.forEach((m) => {
        const lim = m.limits || {};
        const retryRemain = lim.retryAfterMs && lim.retryAfterMs > Date.now()
          ? Math.ceil((lim.retryAfterMs - Date.now()) / 1000)
          : 0;
        const rightMeta = retryRemain > 0
          ? `Retry ${retryRemain}s`
          : (m.totalTokensDay > 0 ? `${formatCompactInt(m.totalTokensDay)} tok` : '0 tok');
        rowsHtml += `
          <div class="stats-gstudio-row">
            <div class="stats-gstudio-row-head">
              <div class="stats-row-name">${escapeHtml(m.label)}</div>
              <div class="stats-row-sub">${escapeHtml(rightMeta)}</div>
            </div>
            <div class="stats-gstudio-metrics">
              ${buildMetricPill('RPM', m.rpm60s, lim.rpmLimit, '/ min', false)}
              ${buildMetricPill('TPM', m.tpm60s, lim.tpmLimit, '/ min', true)}
              ${buildMetricPill('RPD', m.rpdDay, lim.rpdLimit, 'today', false)}
            </div>
          </div>`;
      });
    }

    const summarySub = totalReqDay > 0
      ? `Resets in ${resetIn} PT · ${totalReqDay} req · ${formatCompactInt(totalTokDay)} tok`
      : `Resets in ${resetIn} PT (00:00 Pacific)`;
    const hintText = hasLearned
      ? 'Limits calibrated from Google 429 · Local device counter (cached input counts toward TPM).'
      : 'Limits auto-calibrate on first 429 · Local device counter (Google shares quota per GCP project).';

    return `
      <div class="stats-card stats-gstudio-card">
        <div class="stats-gstudio-head">
          <div style="min-width:0;">
            <div class="stats-gstudio-title-wrap">
              ${geminiIco ? `<span class="stats-gstudio-ico" aria-hidden="true">${geminiIco}</span>` : ''}
              <span class="stats-gstudio-title">Google AI Studio</span>
            </div>
            <div class="stats-gstudio-sub">${escapeHtml(summarySub)}</div>
          </div>
          <a class="stats-gstudio-link" href="https://aistudio.google.com/usage?tab=rate-limit" target="_blank" rel="noopener noreferrer">Usage ↗</a>
        </div>
        <div class="stats-table">
          ${rowsHtml}
        </div>
        <div class="stats-gstudio-hint">${escapeHtml(hintText)}</div>
      </div>`;
  }

  function renderStatsPanelContent() {
    if (!statsPanel) return;
    const { byKey, totalCost24h, totalFreeReqs24h } = APP.chat.aggregateUsage24h();
    const hasOrKey = Boolean((state.apiKeys.openrouter || '').trim());
    const accBal = APP.chat.getDisplayBalance();
    const freeLimit = APP.chat.getDailyFreeQuotaLimit();
    const globalRst = APP.chat.getResetCountdownHHMM();

    let keyLimitSubHtml = '';
    if (state.keyInfo.limit !== null && state.keyInfo.limitRemaining !== null) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;">Key limit: $${formatUsd3(state.keyInfo.limitRemaining)} / $${formatUsd3(state.keyInfo.limit)}</div>`;
    } else if (!hasOrKey) {
      keyLimitSubHtml = '<div class="stats-balance-lbl" style="margin-top:2px;">Add OpenRouter Key</div>';
    } else if (state.balanceError) {
      keyLimitSubHtml = `<div class="stats-balance-lbl" style="margin-top:2px;color:#f2b8bc;">${escapeHtml(state.balanceError)}</div>`;
    }

    const dailySpendText = `$${formatUsd3(totalCost24h)}`;
    const apiDailyHint =
      typeof state.keyInfo.usageDaily === 'number' && state.keyInfo.usageDaily > totalCost24h + 0.0005
        ? `<div class="stats-balance-lbl" style="font-size:11px;">API today: $${formatUsd3(state.keyInfo.usageDaily)}</div>`
        : '';

    const allRows = [];
    const seenChatIds = new Set();
    const seenTtsIds = new Set();
    const seenSttIds = new Set();

    const pushChatRow = (id, label, isFreeFlag, u) => {
      const requests = Number(u.requests) || 0;
      const tokens = Number(u.tokens) || 0;
      const promptTokens = Number(u.promptTokens) || 0;
      const cachedTokens = Number(u.cachedTokens) || 0;
      const cost = Number(u.cost) || 0;
      const isFree = Boolean(isFreeFlag || String(id).endsWith(':free'));
      let subText = '';
      let valText = '';

      if (isFree) {
        const mRl = state.modelRateLimits && state.modelRateLimits[id];
        const mLimit = mRl && typeof mRl.limit === 'number' && mRl.limit > 0 ? mRl.limit : freeLimit;
        const mUsed =
          mRl && typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit >= mRl.remaining
            ? Math.max(requests, mRl.limit - mRl.remaining)
            : requests;
        subText = `${mUsed}/${mLimit} req${tokens > 0 ? ` · ${formatCompactInt(tokens)} tok` : ''}`;
        valText = '$0.000';
      } else {
        if (tokens > 0 && cachedTokens > 0 && promptTokens > 0) {
          const hitPct = Math.min(100, Math.round((cachedTokens / promptTokens) * 100));
          subText = `${formatCompactInt(tokens)} tok · ${hitPct}% cached`;
        } else {
          subText = tokens > 0 ? `${formatCompactInt(tokens)} tok` : '0 tok';
        }
        valText = cost > 0 ? `$${formatUsd3(cost)}` : '$0.000';
      }

      allRows.push({
        kind: 'chat',
        id,
        label,
        isFree,
        requests,
        activity: requests + tokens,
        isUsed: requests > 0 || tokens > 0 || cost > 0,
        cost,
        subText,
        valText
      });
    };

    (state.chatModels || []).forEach((m) => {
      if (!m || !m.id || seenChatIds.has(m.id)) return;
      seenChatIds.add(m.id);
      const u = byKey[`chat:${m.id}`] || { requests: 0, tokens: 0, promptTokens: 0, cachedTokens: 0, cost: 0, isFree: Boolean(m.isFree) };
      pushChatRow(m.id, m.label || m.id, Boolean(m.isFree), u);
    });

    Object.values(byKey).forEach((u) => {
      if (u && u.type === 'chat' && u.modelId && !seenChatIds.has(u.modelId)) {
        seenChatIds.add(u.modelId);
        pushChatRow(u.modelId, u.modelLabel || u.modelId, Boolean(u.isFree), u);
      }
    });

    const pushTtsRow = (id, label, isFreeFlag, u) => {
      const requests = Number(u.requests) || 0;
      const chars = Number(u.chars) || 0;
      const cost = Number(u.cost) || 0;
      allRows.push({
        kind: 'tts',
        id,
        label,
        isFree: Boolean(isFreeFlag),
        requests,
        activity: requests + chars,
        isUsed: requests > 0 || chars > 0 || cost > 0,
        cost,
        subText: chars > 0 ? `${formatCompactInt(chars)} chars` : '0 chars',
        valText: cost > 0 ? `$${formatUsd3(cost)}` : '$0.000'
      });
    };

    TTS_MODELS.forEach((t) => {
      if (!t || !t.id || seenTtsIds.has(t.id)) return;
      seenTtsIds.add(t.id);
      const u = byKey[`tts:${t.id}`] || { requests: 0, chars: 0, cost: 0 };
      const isFree = Boolean(t.id.endsWith(':free') || (t.usdPer1MChars === 0 && t.id !== 'elevenlabs-byok'));
      pushTtsRow(t.id, t.name || t.id, isFree, u);
    });

    Object.values(byKey).forEach((u) => {
      if (u && u.type === 'tts' && u.modelId && !seenTtsIds.has(u.modelId)) {
        seenTtsIds.add(u.modelId);
        pushTtsRow(u.modelId, u.modelLabel || u.modelId, Boolean(u.isFree || String(u.modelId).endsWith(':free')), u);
      }
    });

    const pushSttRow = (id, label, isFreeFlag, u) => {
      const requests = Number(u.requests) || 0;
      const seconds = Number(u.seconds) || 0;
      const cost = Number(u.cost) || 0;
      allRows.push({
        kind: 'stt',
        id,
        label,
        isFree: Boolean(isFreeFlag),
        requests,
        activity: requests + seconds,
        isUsed: requests > 0 || seconds > 0 || cost > 0,
        cost,
        subText: seconds > 0 ? `${formatCompactInt(seconds)} sec` : '0 sec',
        valText: cost > 0 ? `$${formatUsd3(cost)}` : '$0.000'
      });
    };

    STT_MODELS.forEach((s) => {
      if (!s || !s.id || seenSttIds.has(s.id)) return;
      seenSttIds.add(s.id);
      const u = byKey[`stt:${s.id}`] || { requests: 0, seconds: 0, cost: 0 };
      pushSttRow(s.id, s.name || s.id, Boolean(s.id.endsWith(':free')), u);
    });

    Object.values(byKey).forEach((u) => {
      if (u && u.type === 'stt' && u.modelId && !seenSttIds.has(u.modelId)) {
        seenSttIds.add(u.modelId);
        pushSttRow(u.modelId, u.modelLabel || u.modelId, Boolean(u.isFree || String(u.modelId).endsWith(':free')), u);
      }
    });

    // Unified spend-first sort across ALL models (LLM + TTS + STT): highest spend at top, zero-spend rows after
    allRows.sort((a, b) => {
      const aCost = Number(a.cost) || 0;
      const bCost = Number(b.cost) || 0;
      const costDiff = bCost - aCost;
      if (Math.abs(costDiff) > 1e-9) return costDiff;
      const aPaid = aCost > 0 ? 1 : 0;
      const bPaid = bCost > 0 ? 1 : 0;
      if (bPaid !== aPaid) return bPaid - aPaid;
      const aUsed = a.isUsed ? 1 : 0;
      const bUsed = b.isUsed ? 1 : 0;
      if (bUsed !== aUsed) return bUsed - aUsed;
      if (b.requests !== a.requests) return b.requests - a.requests;
      if (b.activity !== a.activity) return b.activity - a.activity;
      return String(a.label || '').localeCompare(String(b.label || ''));
    });

    // Build Free Quota breakdown across all models offering a free tier
    const freeQuotaEntries = [];
    const seenFreeIds = new Set();
    allRows.forEach((item) => {
      if (!item || !item.isFree || seenFreeIds.has(item.id)) return;
      seenFreeIds.add(item.id);
      const mRl = state.modelRateLimits && state.modelRateLimits[item.id];
      const limit = mRl && typeof mRl.limit === 'number' && mRl.limit > 0 ? mRl.limit : freeLimit;
      const used =
        mRl && typeof mRl.limit === 'number' && typeof mRl.remaining === 'number' && mRl.limit >= mRl.remaining
          ? Math.max(item.requests || 0, mRl.limit - mRl.remaining)
          : (item.requests || 0);
      const resetIn = APP.chat.getResetCountdownHHMM(mRl ? mRl.resetMs : null);
      freeQuotaEntries.push({
        id: item.id,
        label: item.label,
        used,
        limit,
        resetIn
      });
    });

    let freeQuotaHtml = '';
    if (freeQuotaEntries.length === 0) {
      freeQuotaHtml = `<div class="stats-quota-empty">No free-tier models loaded (${totalFreeReqs24h}/${freeLimit} req)</div>`;
    } else {
      freeQuotaHtml = '<div class="stats-quota-list">';
      freeQuotaEntries.forEach((fq) => {
        const cleanName = String(fq.label || fq.id).replace(/\s*\(:?free\)\s*$/i, '').trim() || fq.id;
        freeQuotaHtml += `
          <div class="stats-quota-row">
            <span class="stats-quota-model">${escapeHtml(cleanName)}</span>
            <span class="stats-quota-val">${fq.used} / ${fq.limit} req · ${escapeHtml(fq.resetIn)}</span>
          </div>`;
      });
      freeQuotaHtml += '</div>';
    }

    let tableHtml = '';
    allRows.forEach((r) => {
      const dimStyle = r.isUsed ? '' : 'opacity:0.55;';
      const typeIcon = STATS_TYPE_ICONS[r.kind] || STATS_TYPE_ICONS.chat;
      tableHtml += `
        <div class="stats-row" style="${dimStyle}">
          <div class="stats-row-main">
            <div class="stats-row-name">${escapeHtml(r.label)}</div>
            <div class="stats-row-sub">${escapeHtml(r.subText)}</div>
          </div>
          <div class="stats-row-right">
            <span class="stats-row-type-ico" aria-hidden="true">${typeIcon}</span>
            <div class="stats-row-val">${escapeHtml(r.valText)}</div>
          </div>
        </div>`;
    });

    const quotaOpenClass = freeQuotaAccordionOpen ? ' open' : '';

    statsPanel.innerHTML = `
      <div class="stats-card">
        <div class="stats-top-row">
          <div style="min-width:0;">
            <div class="stats-balance-lbl">OpenRouter Balance</div>
            <div class="stats-balance-val">${accBal !== null ? `$${formatUsd3(accBal)}` : '$0.000'}</div>
            ${keyLimitSubHtml}
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px;">
              <span class="stats-balance-lbl">Last 24h</span>
              <button class="mdd-refresh-btn" id="statsRefreshBtn" type="button" ${state.balanceLoading ? 'disabled' : ''}>${state.balanceLoading ? '…' : '↻'}</button>
            </div>
            <div style="font-size:15px;font-weight:500;color:var(--menu-active-text);margin-top:2px;">${dailySpendText}</div>
            ${apiDailyHint}
          </div>
        </div>

        <div class="stats-quota-accordion" id="statsQuotaAccordion">
          <button class="stats-quota-trigger${quotaOpenClass}" id="statsQuotaAccordionBtn" type="button" aria-expanded="${freeQuotaAccordionOpen}" aria-controls="statsQuotaAccordionCollapse">
            <span>Free Quota (24h)</span>
            <span class="stats-quota-trigger-right">
              <span class="stats-quota-reset">Resets in ${escapeHtml(globalRst)}</span>
              <svg class="chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>
            </span>
          </button>
          <div class="stats-quota-collapse${quotaOpenClass}" id="statsQuotaAccordionCollapse">
            <div class="stats-quota-inner">
              <div class="stats-quota-body">
                ${freeQuotaHtml}
              </div>
            </div>
          </div>
        </div>

        <div class="stats-table stats-table-scroll">
          ${tableHtml}
        </div>
      </div>
      ${buildGeminiAiStudioStatsHtml()}`;

    const refreshBtn = document.getElementById('statsRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        APP.chat.fetchBalance(true);
      });
    }

    const quotaBtn = document.getElementById('statsQuotaAccordionBtn');
    const quotaCollapse = document.getElementById('statsQuotaAccordionCollapse');
    if (quotaBtn && quotaCollapse) {
      quotaBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        freeQuotaAccordionOpen = !freeQuotaAccordionOpen;
        quotaBtn.classList.toggle('open', freeQuotaAccordionOpen);
        quotaCollapse.classList.toggle('open', freeQuotaAccordionOpen);
        quotaBtn.setAttribute('aria-expanded', String(freeQuotaAccordionOpen));
      });
    }
  }

  /* =========================================================================
     DATA BACKUP ACCORDION UI, STORAGE STATS & CONTROLS
     ========================================================================= */
  function formatBackupIntervalFallback(totalMinutes) {
    if (APP.backup && typeof APP.backup.formatIntervalLabel === 'function') {
      return APP.backup.formatIntervalLabel(totalMinutes);
    }
    const clamped = clampAutoBackupIntervalMin(totalMinutes);
    const d = Math.floor(clamped / 1440);
    const h = Math.floor((clamped % 1440) / 60);
    const m = clamped % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  }

  function syncBackupRestoreLabel() {
    if (!backupRestoreLabel) return;
    if (!APP.backup || typeof APP.backup.listSnapshots !== 'function') {
      backupRestoreLabel.textContent = 'Load…';
      return;
    }
    APP.backup.listSnapshots().then((snaps) => {
      if (!backupRestoreLabel) return;
      const count = Array.isArray(snaps) ? snaps.length : 0;
      backupRestoreLabel.textContent = count > 0 ? `${count} saved` : 'Load…';
    }).catch(() => {
      if (backupRestoreLabel) backupRestoreLabel.textContent = 'Load…';
    });
  }

  function renderBackupStatsPanel() {
    if (!backupStatsPanel || !APP.backup || typeof APP.backup.analyzeStorage !== 'function') return;
    const stats = APP.backup.analyzeStorage();
    const fmt = APP.backup.formatBytes;
    const capText = fmt(stats.safeCapBytes);
    const activeBytes = Number.isFinite(stats.activeBytes) ? stats.activeBytes : stats.totalBytes;
    const activeText = fmt(activeBytes);
    const pct = stats.safeCapBytes > 0
      ? Math.min(100, Math.max(activeBytes > 0 ? 2 : 0, Math.round((activeBytes / stats.safeCapBytes) * 100)))
      : 0;

    const incDocs = state.backupIncludeDocs !== false;
    const incMedia = state.backupIncludeMedia !== false;
    const incSamples = state.backupIncludeVoiceSamples !== false;
    const checkSvg = ICONS && ICONS.check
      ? ICONS.check
      : '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"></polyline></svg>';

    let noteHtml = '';
    if (stats.overCap && stats.trimEstimate && stats.trimEstimate.trimmedTotalCount > 0) {
      const cutCount = stats.trimEstimate.trimmedTotalCount;
      const cutSize = fmt(stats.trimEstimate.trimmedBytes);
      noteHtml = `<div class="backup-stats-note is-warn">Exceeds ${escapeHtml(capText)} safe limit: ${cutCount} heaviest ${cutCount === 1 ? 'item' : 'items'} (−${escapeHtml(cutSize)}) will be skipped. Text &amp; settings stay intact.</div>`;
    } else {
      noteHtml = `<div class="backup-stats-note">Safe Safari limit is ${escapeHtml(capText)} (uncompressed). Anything above is skipped, trimming heaviest media first.</div>`;
    }

    backupStatsPanel.innerHTML = `
      <div class="backup-stats-head">
        <span class="backup-stats-title">Backup Size (raw)</span>
        <span class="backup-stats-total${stats.overCap ? ' is-over' : ''}">${escapeHtml(activeText)} / ${escapeHtml(capText)}</span>
      </div>
      <div class="backup-stats-bar-track">
        <div class="backup-stats-bar-fill${stats.overCap ? ' is-over' : ''}" style="width:${pct}%;"></div>
      </div>
      <div class="backup-stats-table">
        <div class="backup-stats-row">
          <span class="backup-stats-lbl">Text, chats &amp; settings</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.textBytes))}</span>
            <span class="backup-cat-spacer" aria-hidden="true"></span>
          </span>
        </div>
        <div class="backup-stats-row${incDocs ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Documents</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.docsBytes))}</span>
            <button class="backup-cat-check${incDocs ? ' is-checked' : ''}" type="button" data-backup-cat="docs" role="checkbox" aria-checked="${incDocs}" aria-label="Include documents">${checkSvg}</button>
          </span>
        </div>
        <div class="backup-stats-row${incMedia ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Chat media</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.mediaBytes))}</span>
            <button class="backup-cat-check${incMedia ? ' is-checked' : ''}" type="button" data-backup-cat="media" role="checkbox" aria-checked="${incMedia}" aria-label="Include chat media">${checkSvg}</button>
          </span>
        </div>
        <div class="backup-stats-row${incSamples ? '' : ' is-excluded'}">
          <span class="backup-stats-lbl">Voice samples</span>
          <span class="backup-stats-right">
            <span class="backup-stats-val">${escapeHtml(fmt(stats.voiceSamplesBytes))}</span>
            <button class="backup-cat-check${incSamples ? ' is-checked' : ''}" type="button" data-backup-cat="samples" role="checkbox" aria-checked="${incSamples}" aria-label="Include voice samples">${checkSvg}</button>
          </span>
        </div>
      </div>
      ${noteHtml}`;

    backupStatsPanel.querySelectorAll('[data-backup-cat]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        const cat = btn.dataset.backupCat;
        if (cat === 'docs') {
          state.backupIncludeDocs = !(state.backupIncludeDocs !== false);
        } else if (cat === 'media') {
          state.backupIncludeMedia = !(state.backupIncludeMedia !== false);
        } else if (cat === 'samples') {
          state.backupIncludeVoiceSamples = !(state.backupIncludeVoiceSamples !== false);
        }
        persistSettings(true);
        renderBackupStatsPanel();
      });
    });
  }

  function syncBackupUI() {
    const autoOn = Boolean(state.autoBackupEnabled);
    const intervalMin = clampAutoBackupIntervalMin(state.autoBackupIntervalMin);
    const intervalText = formatBackupIntervalFallback(intervalMin);
    const maxFiles = clampAutoBackupMaxFiles(state.autoBackupMaxFiles);
    const includeKeys = state.backupIncludeApiKeys !== false;

    if (backupBtnVal) {
      backupBtnVal.textContent = autoOn ? intervalText : 'Off';
    }
    if (backupAutoToggle) {
      backupAutoToggle.setAttribute('aria-checked', String(autoOn));
      const pill = backupAutoToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', autoOn);
    }
    if (backupAutoVal) {
      backupAutoVal.textContent = autoOn ? 'On' : 'Off';
    }
    if (backupIntervalLabel) {
      backupIntervalLabel.textContent = intervalText;
    }
    if (backupMaxFilesInput && backupMaxFilesInput !== document.activeElement) {
      backupMaxFilesInput.value = String(maxFiles);
    }
    if (backupIncludeKeysToggle) {
      backupIncludeKeysToggle.setAttribute('aria-checked', String(includeKeys));
      const pill = backupIncludeKeysToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', includeKeys);
    }
    if (backupIncludeKeysVal) {
      backupIncludeKeysVal.textContent = includeKeys ? 'On' : 'Off';
    }

    syncBackupRestoreLabel();
  }

  /* =========================================================================
     PRIVACY ACCORDION UI & PIN LOCK FLOW
     ========================================================================= */
  let pinFlowBusy = false;

  function getPinModeLabel(mode) {
    const norm = normalizePinMode(mode);
    const list = Array.isArray(PIN_LOCK_MODES) ? PIN_LOCK_MODES : [];
    const found = list.find((m) => m.id === norm);
    if (found) return found.label;
    if (norm === '4') return '4-Digit';
    if (norm === '6') return '6-Digit';
    return 'None';
  }

  function syncPrivacyUI() {
    const activeMode = isPinLockActive() ? normalizePinMode(state.pinMode) : 'none';
    const pinLabel = getPinModeLabel(activeMode);
    const historyAllowed = state.globalHistoryAccess !== false;

    if (privacyBtnVal) {
      if (historyAllowed) {
        privacyBtnVal.textContent = pinLabel;
      } else {
        privacyBtnVal.textContent = activeMode === 'none' ? 'History Off' : `${pinLabel} · History Off`;
      }
    }
    if (privacyPinLabel) {
      privacyPinLabel.textContent = pinLabel;
    }
    if (privacyHistoryAccessToggle) {
      privacyHistoryAccessToggle.setAttribute('aria-checked', String(historyAllowed));
      const pill = privacyHistoryAccessToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', historyAllowed);
    }
    if (privacyHistoryAccessVal) {
      privacyHistoryAccessVal.textContent = historyAllowed ? 'On' : 'Off';
    }
  }

  async function handlePinModeSelect(nextModeRaw) {
    if (state.micState !== 'idle' || pinFlowBusy) return;
    const nextMode = normalizePinMode(nextModeRaw);
    const hasActivePin = isPinLockActive();
    const curMode = hasActivePin ? normalizePinMode(state.pinMode) : 'none';

    if (nextMode === curMode) {
      syncPrivacyUI();
      return;
    }

    if (!APP.modal || typeof APP.modal.openPinSetup !== 'function' || typeof APP.modal.openPinUnlock !== 'function') {
      syncPrivacyUI();
      return;
    }

    pinFlowBusy = true;
    try {
      if (hasActivePin) {
        const curDigits = getPinDigitLength(curMode);
        const verified = await APP.modal.openPinUnlock({
          digits: curDigits,
          expectedHash: state.pinHash,
          allowCancel: true,
          prompt: 'Enter current PIN code'
        });
        if (!verified) {
          syncPrivacyUI();
          return;
        }
      }

      if (nextMode === 'none') {
        state.pinMode = 'none';
        state.pinHash = '';
        syncPinLockCacheFlag('none', '');
        persistSettings(true);
        syncPrivacyUI();
        showToast('PIN lock disabled');
        return;
      }

      const nextDigits = getPinDigitLength(nextMode);
      const createdPin = await APP.modal.openPinSetup({ digits: nextDigits });
      if (!createdPin) {
        syncPrivacyUI();
        return;
      }

      const nextHash = normalizePinHash(await hashPinCode(createdPin));
      if (!nextHash) {
        syncPrivacyUI();
        return;
      }

      state.pinMode = nextMode;
      state.pinHash = nextHash;
      syncPinLockCacheFlag(nextMode, nextHash);
      persistSettings(true);
      syncPrivacyUI();
      showToast(hasActivePin ? 'PIN lock updated' : 'PIN lock enabled');
    } finally {
      pinFlowBusy = false;
    }
  }

  /* =========================================================================
     MICROPHONE / STT SETTINGS & HEADSET TAP DETECTOR
     ========================================================================= */
  let hfDetectBackdropEl = null;
  let hfDetectModalEl = null;
  let hfDetectActive = false;
  let hfDetectKeyHandler = null;
  let hfDetectTimeout = null;

  const micSttModelRow = document.getElementById('micSttModelRow');
  const micSttBtn = document.getElementById('micSttBtn');
  const micCustomSttToggle = document.getElementById('micCustomSttToggle');
  const micCustomSttVal = document.getElementById('micCustomSttVal');
  const micCustomSttWrap = document.getElementById('micCustomSttWrap');
  const micCustomSttApiToggle = document.getElementById('micCustomSttApiToggle');
  const micCustomSttApiVal = document.getElementById('micCustomSttApiVal');
  const micCustomSttUrlRow = document.getElementById('micCustomSttUrlRow');
  const micCustomSttUrlInput = document.getElementById('micCustomSttUrlInput');
  const micCustomSttUrlPresetBtn = document.getElementById('micCustomSttUrlPresetBtn');
  const micCustomSttKeyRow = document.getElementById('micCustomSttKeyRow');
  const micCustomSttKeyInput = document.getElementById('micCustomSttKeyInput');
  const micCustomSttModelRow = document.getElementById('micCustomSttModelRow');
  const micCustomSttModelInput = document.getElementById('micCustomSttModelInput');
  const micSelfHostSttToggle = document.getElementById('micSelfHostSttToggle');
  const micSelfHostSttVal = document.getElementById('micSelfHostSttVal');
  const micSelfHostSttUrlRow = document.getElementById('micSelfHostSttUrlRow');
  const micSelfHostSttUrlInput = document.getElementById('micSelfHostSttUrlInput');
  const micSelfHostSttKeyRow = document.getElementById('micSelfHostSttKeyRow');
  const micSelfHostSttKeyInput = document.getElementById('micSelfHostSttKeyInput');
  const micSelfHostSttModelRow = document.getElementById('micSelfHostSttModelRow');
  const micSelfHostSttModelInput = document.getElementById('micSelfHostSttModelInput');

  function syncMicSttUI() {
    const models = Array.isArray(STT_MODELS) ? STT_MODELS : [];
    const sttObj = models.find((s) => s && s.id === state.sttId) || models[0];
    if (micSttLabel) {
      micSttLabel.textContent = sttObj ? sttObj.name : (state.sttId || 'Whisper Large v3');
    }

    const pauseSec = clampHandsFreePauseSec(state.handsFreePauseSec);
    state.handsFreePauseSec = pauseSec;
    if (micAutoSendPauseInput && micAutoSendPauseInput !== document.activeElement) {
      if (micAutoSendPauseInput.value !== String(pauseSec)) {
        micAutoSendPauseInput.value = String(pauseSec);
      }
    }

    const btnNorm = normalizeHandsFreeButton(state.handsFreeButton);
    state.handsFreeButton = btnNorm;
    if (micHandsFreeBtnLabel) {
      micHandsFreeBtnLabel.textContent = getHandsFreeButtonLabel(btnNorm);
    }

    const secNorm = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, btnNorm);
    state.handsFreeSecondaryButton = secNorm;
    if (micHandsFreeSecBtnLabel) {
      micHandsFreeSecBtnLabel.textContent = getHandsFreeButtonLabel(secNorm, 'Double tap');
    }

    const cs = normalizeCustomStt(state.customStt);
    state.customStt = cs;
    const isMicLocked = state.micState !== 'idle';

    const micSens = typeof clampMicSensitivity === 'function'
      ? clampMicSensitivity(state.micSensitivity)
      : 50;
    state.micSensitivity = micSens;
    if (micSensitivityVal) {
      micSensitivityVal.textContent = typeof getMicSensitivityLabel === 'function'
        ? getMicSensitivityLabel(micSens)
        : `${micSens}%`;
    }
    if (micSensitivitySlider) {
      if (Number(micSensitivitySlider.value) !== micSens) {
        micSensitivitySlider.value = String(micSens);
      }
      micSensitivitySlider.disabled = isMicLocked;
      if (isMicLocked) micSensitivitySlider.setAttribute('aria-disabled', 'true');
      else micSensitivitySlider.removeAttribute('aria-disabled');
    }
    if (micSensitivityBlock) {
      micSensitivityBlock.classList.toggle('is-disabled', isMicLocked);
    }
    const customOn = Boolean(cs.enabled);
    const apiOn = customOn && cs.mode !== 'self_host';
    const shOn = customOn && cs.mode === 'self_host';

    if (micSttModelRow) micSttModelRow.classList.toggle('is-disabled', customOn);
    if (micSttBtn) {
      const disDefault = customOn || isMicLocked;
      micSttBtn.disabled = disDefault;
      if (disDefault) micSttBtn.setAttribute('aria-disabled', 'true');
      else micSttBtn.removeAttribute('aria-disabled');
    }

    const setSw = (btn, valEl, on, dis) => {
      if (btn) {
        btn.setAttribute('aria-checked', String(Boolean(on)));
        const pill = btn.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', Boolean(on));
        btn.disabled = Boolean(dis);
        if (dis) btn.setAttribute('aria-disabled', 'true');
        else btn.removeAttribute('aria-disabled');
      }
      if (valEl) valEl.textContent = on ? 'On' : 'Off';
    };

    setSw(micCustomSttToggle, micCustomSttVal, customOn, isMicLocked);
    if (micCustomSttWrap) micCustomSttWrap.classList.toggle('is-disabled', !customOn || isMicLocked);
    setSw(micCustomSttApiToggle, micCustomSttApiVal, cs.mode !== 'self_host', !customOn || isMicLocked);
    setSw(micSelfHostSttToggle, micSelfHostSttVal, cs.mode === 'self_host', !customOn || isMicLocked);

    const apiSubDis = !apiOn || isMicLocked;
    [micCustomSttUrlRow, micCustomSttKeyRow, micCustomSttModelRow].forEach((r) => {
      if (r) r.classList.toggle('is-disabled', apiSubDis);
    });
    [micCustomSttUrlInput, micCustomSttUrlPresetBtn, micCustomSttKeyInput, micCustomSttModelInput].forEach((el) => {
      if (!el) return;
      el.disabled = apiSubDis;
      if (apiSubDis) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    const shSubDis = !shOn || isMicLocked;
    [micSelfHostSttUrlRow, micSelfHostSttKeyRow, micSelfHostSttModelRow].forEach((r) => {
      if (r) r.classList.toggle('is-disabled', shSubDis);
    });
    [micSelfHostSttUrlInput, micSelfHostSttKeyInput, micSelfHostSttModelInput].forEach((el) => {
      if (!el) return;
      el.disabled = shSubDis;
      if (shSubDis) el.setAttribute('aria-disabled', 'true');
      else el.removeAttribute('aria-disabled');
    });

    if (micCustomSttUrlInput && micCustomSttUrlInput !== document.activeElement) micCustomSttUrlInput.value = cs.apiUrl || '';
    if (micCustomSttKeyInput && micCustomSttKeyInput !== document.activeElement) micCustomSttKeyInput.value = cs.apiKey || '';
    if (micCustomSttModelInput && micCustomSttModelInput !== document.activeElement) micCustomSttModelInput.value = cs.apiModel || '';
    if (micSelfHostSttUrlInput && micSelfHostSttUrlInput !== document.activeElement) micSelfHostSttUrlInput.value = cs.selfHostUrl || '';
    if (micSelfHostSttKeyInput && micSelfHostSttKeyInput !== document.activeElement) micSelfHostSttKeyInput.value = cs.selfHostApiKey || '';
    if (micSelfHostSttModelInput && micSelfHostSttModelInput !== document.activeElement) micSelfHostSttModelInput.value = cs.selfHostModel || '';
  }

  if (micCustomSttToggle) {
    micCustomSttToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const cs = normalizeCustomStt(state.customStt);
      cs.enabled = !cs.enabled;
      state.customStt = cs;
      syncMicSttUI();
      persistSettings(true);
    });
  }
  if (micCustomSttApiToggle) {
    micCustomSttApiToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || !state.customStt || !state.customStt.enabled) return;
      state.customStt = normalizeCustomStt(Object.assign({}, state.customStt, { mode: 'api' }));
      syncMicSttUI();
      persistSettings(true);
    });
  }
  if (micSelfHostSttToggle) {
    micSelfHostSttToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || !state.customStt || !state.customStt.enabled) return;
      state.customStt = normalizeCustomStt(Object.assign({}, state.customStt, { mode: 'self_host' }));
      syncMicSttUI();
      persistSettings(true);
    });
  }
  const bindSttInput = (el, key, normFn) => {
    if (!el) return;
    el.addEventListener('input', () => {
      const next = Object.assign({}, state.customStt);
      next[key] = normFn ? normFn(el.value) : el.value;
      state.customStt = normalizeCustomStt(next);
      persistSettings(false);
    });
    el.addEventListener('change', () => {
      const next = Object.assign({}, state.customStt);
      const val = normFn ? normFn(el.value) : String(el.value || '').trim();
      next[key] = val;
      state.customStt = normalizeCustomStt(next);
      if (el.value !== val) el.value = val;
      persistSettings(true);
    });
    el.addEventListener('blur', () => {
      const next = Object.assign({}, state.customStt);
      const val = normFn ? normFn(el.value) : String(el.value || '').trim();
      next[key] = val;
      state.customStt = normalizeCustomStt(next);
      if (el.value !== val) el.value = val;
      persistSettings(true);
    });
  };
  bindSttInput(micCustomSttUrlInput, 'apiUrl', (v) => normalizeEndpointUrl(v));
  bindSttInput(micCustomSttKeyInput, 'apiKey', (v) => sanitizeApiKey(v));
  bindSttInput(micCustomSttModelInput, 'apiModel', null);
  bindSttInput(micSelfHostSttUrlInput, 'selfHostUrl', (v) => normalizeSelfHostUrl(v));
  bindSttInput(micSelfHostSttKeyInput, 'selfHostApiKey', (v) => sanitizeApiKey(v));
  bindSttInput(micSelfHostSttModelInput, 'selfHostModel', null);

  function ensureHandsFreeDetectModal() {
    if (hfDetectBackdropEl && hfDetectModalEl) return;
    const host = dom.appShell || document.body;

    hfDetectBackdropEl = document.createElement('div');
    hfDetectBackdropEl.id = 'hfDetectBackdrop';
    hfDetectBackdropEl.className = 'ios-text-modal-backdrop';
    hfDetectBackdropEl.setAttribute('aria-hidden', 'true');

    hfDetectModalEl = document.createElement('div');
    hfDetectModalEl.id = 'hfDetectModal';
    hfDetectModalEl.className = 'ios-text-modal hf-detect-modal';
    hfDetectModalEl.setAttribute('role', 'dialog');
    hfDetectModalEl.setAttribute('aria-modal', 'true');
    hfDetectModalEl.setAttribute('aria-labelledby', 'hfDetectTitle');
    hfDetectModalEl.setAttribute('aria-hidden', 'true');
    hfDetectModalEl.innerHTML = `
      <div class="ios-text-modal-body">
        <div class="ios-text-modal-title" id="hfDetectTitle">Tap your headset</div>
        <div class="ios-confirm-modal-card">
          <div class="hf-detect-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M4.5 13v-1.8a7.5 7.5 0 0 1 15 0V13"></path>
              <rect x="3" y="12" width="3.4" height="5.4" rx="1.6"></rect>
              <rect x="17.6" y="12" width="3.4" height="5.4" rx="1.6"></rect>
              <path d="M19.3 17.4v.6a2.8 2.8 0 0 1-2.8 2.8h-2.8"></path>
              <circle cx="12.5" cy="20.8" r="0.95" fill="currentColor" stroke="none"></circle>
            </svg>
          </div>
          <div class="ios-confirm-modal-msg">Press your headphone or Bluetooth button now to assign it for Hands-free control.</div>
          <button type="button" class="ios-confirm-btn" id="hfDetectCancelBtn">Cancel</button>
        </div>
      </div>
    `;

    host.appendChild(hfDetectBackdropEl);
    host.appendChild(hfDetectModalEl);

    hfDetectBackdropEl.addEventListener('click', () => stopHandsFreeButtonDetect(true));
    const cancelBtn = hfDetectModalEl.querySelector('#hfDetectCancelBtn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHandsFreeButtonDetect(true);
      });
    }
  }

  function clearHandsFreeDetectMediaHandlers() {
    try {
      if (typeof navigator !== 'undefined' && navigator.mediaSession && typeof navigator.mediaSession.setActionHandler === 'function') {
        ['play', 'pause', 'stop', 'nexttrack', 'previoustrack'].forEach((act) => {
          try { navigator.mediaSession.setActionHandler(act, null); } catch (_) {}
        });
        navigator.mediaSession.playbackState = 'none';
      }
    } catch (_) {}
    if (APP.tts && typeof APP.tts.releaseIdleAudio === 'function') {
      APP.tts.releaseIdleAudio();
    }
  }

  function stopHandsFreeButtonDetect(releaseAudio = true) {
    if (!hfDetectActive) return;
    hfDetectActive = false;

    if (hfDetectTimeout) {
      clearTimeout(hfDetectTimeout);
      hfDetectTimeout = null;
    }
    if (hfDetectKeyHandler) {
      window.removeEventListener('keydown', hfDetectKeyHandler, true);
      hfDetectKeyHandler = null;
    }
    if (releaseAudio) {
      clearHandsFreeDetectMediaHandlers();
    }
    if (hfDetectBackdropEl) {
      hfDetectBackdropEl.classList.remove('visible');
      hfDetectBackdropEl.setAttribute('aria-hidden', 'true');
    }
    if (hfDetectModalEl) {
      hfDetectModalEl.classList.remove('open');
      hfDetectModalEl.setAttribute('aria-hidden', 'true');
    }
  }

  let hfDetectTargetSlot = 'primary';

  function commitDetectedHandsFreeButton(bindingId) {
    if (!hfDetectActive) return;
    const targetSlot = hfDetectTargetSlot;
    stopHandsFreeButtonDetect(true);

    let assignedLabel = '';
    if (targetSlot === 'secondary') {
      const prevSec = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, state.handsFreeButton);
      const curPrim = normalizeHandsFreeButton(state.handsFreeButton);
      const norm = normalizeHandsFreeSecondaryButton(bindingId);
      if (norm !== 'off' && norm === curPrim) {
        state.handsFreeButton = (prevSec !== 'off' && prevSec !== norm)
          ? prevSec
          : (norm !== 'single_tap' ? 'single_tap' : 'double_tap');
      }
      state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton(norm, state.handsFreeButton);
      assignedLabel = getHandsFreeButtonLabel(state.handsFreeSecondaryButton, 'Double tap');
    } else {
      const prevPrim = normalizeHandsFreeButton(state.handsFreeButton);
      const curSec = normalizeHandsFreeSecondaryButton(state.handsFreeSecondaryButton, prevPrim);
      const norm = normalizeHandsFreeButton(bindingId);
      state.handsFreeButton = norm;
      if (norm !== 'off' && curSec === norm) {
        state.handsFreeSecondaryButton = normalizeHandsFreeSecondaryButton(
          (prevPrim !== 'off' && prevPrim !== norm)
            ? prevPrim
            : (norm !== 'double_tap' ? 'double_tap' : 'triple_tap'),
          norm
        );
      }
      assignedLabel = getHandsFreeButtonLabel(norm);
    }

    syncMicSttUI();
    if (APP.handsFree && typeof APP.handsFree.syncExternalState === 'function') {
      APP.handsFree.syncExternalState();
    }
    persistSettings(true);
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
    showToast(`Assigned: ${assignedLabel}`);
  }

  function startHandsFreeButtonDetect(slot = 'primary') {
    if (state.micState !== 'idle') return;
    hfDetectTargetSlot = slot === 'secondary' ? 'secondary' : 'primary';
    ensureHandsFreeDetectModal();
    stopHandsFreeButtonDetect(false);

    // Synchronously arm iOS <audio> + MediaSession inside the tap gesture so headset taps route here
    if (APP.tts && typeof APP.tts.unlockSync === 'function') {
      APP.tts.unlockSync(true);
    }

    hfDetectActive = true;
    if (hfDetectBackdropEl) {
      hfDetectBackdropEl.classList.add('visible');
      hfDetectBackdropEl.setAttribute('aria-hidden', 'false');
    }
    if (hfDetectModalEl) {
      hfDetectModalEl.classList.add('open');
      hfDetectModalEl.setAttribute('aria-hidden', 'false');
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.mediaSession && typeof navigator.mediaSession.setActionHandler === 'function') {
        const ms = navigator.mediaSession;
        if (typeof MediaMetadata === 'function') {
          ms.metadata = new MediaMetadata({
            title: 'Tap headset to assign',
            artist: 'bossbucket'
          });
        }
        ms.playbackState = 'playing';
        const bindAction = (act, targetId) => {
          try {
            ms.setActionHandler(act, () => commitDetectedHandsFreeButton(targetId));
          } catch (_) {}
        };
        bindAction('play', 'single_tap');
        bindAction('pause', 'single_tap');
        bindAction('stop', 'single_tap');
        bindAction('nexttrack', 'double_tap');
        bindAction('previoustrack', 'triple_tap');
      }
    } catch (_) {}

    hfDetectKeyHandler = (e) => {
      if (!hfDetectActive) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        stopHandsFreeButtonDetect(true);
        return;
      }
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      e.preventDefault();
      e.stopPropagation();
      const rawKey = String(e.code || e.key || '').trim();
      if (rawKey === 'MediaPlayPause') {
        commitDetectedHandsFreeButton('single_tap');
      } else if (rawKey === 'MediaTrackNext') {
        commitDetectedHandsFreeButton('double_tap');
      } else if (rawKey === 'MediaTrackPrevious') {
        commitDetectedHandsFreeButton('triple_tap');
      } else if (rawKey) {
        const safeCode = rawKey.replace(/[^A-Za-z0-9_.\-+]/g, '').slice(0, 40);
        if (safeCode) commitDetectedHandsFreeButton(`key:${safeCode}`);
      }
    };
    window.addEventListener('keydown', hfDetectKeyHandler, true);

    hfDetectTimeout = setTimeout(() => {
      if (!hfDetectActive) return;
      stopHandsFreeButtonDetect(true);
      showToast('No headset tap detected');
    }, 15000);
  }


  /* =========================================================================
     COLOR SCHEME OVERRIDE ACCORDION & SPECTRUM PICKER BINDINGS
     ========================================================================= */
  const CS_CHAT_BG_QUICK_SWATCHES = Object.freeze([
    '#0B0B0E', '#000000', '#06070A', '#0D0E12',
    '#101014', '#141312', '#0B1114', '#120D14'
  ]);
  const CS_MENU_BG_QUICK_SWATCHES = Object.freeze([
    '#000000', '#0C0C10', '#0B0B0B', '#111113',
    '#141312', '#0D1116', '#101412', '#151016'
  ]);
  const CS_PANEL_BG_QUICK_SWATCHES = Object.freeze([
    '#2D2D2D', '#1E1E24', '#242428', '#333338',
    '#2C2A28', '#222D33', '#28302A', '#302833'
  ]);
  const CS_PILL_BG_QUICK_SWATCHES = Object.freeze([
    '#14141A', '#181818', '#2D2D2D', '#1E1E24',
    '#222D33', '#28302A', '#D6D8DE', '#EAE4D8'
  ]);
  const CS_COMPOSER_BG_QUICK_SWATCHES = Object.freeze([
    '#1A1A22', '#2D2D2D', '#181818', '#1E1E24',
    '#222D33', '#28302A', '#D6D8DE', '#EAE4D8'
  ]);
  const CS_BUBBLE_BG_QUICK_SWATCHES = Object.freeze([
    '#191920', '#1F1F1F', '#262830', '#2C2A28',
    '#1D272E', '#222C24', '#D8DCE4', '#ECE6DA'
  ]);
  const CS_BUBBLE_BORDER_QUICK_SWATCHES = Object.freeze([
    '#30303B', '#2D2D2D', '#3A3A3F', '#4A4D56',
    '#3B3834', '#2E3D47', '#354238', '#C6CAD2'
  ]);
  const CS_PICKER_BG_QUICK_SWATCHES = Object.freeze([
    '#292929', '#181818', '#1E1E24', '#2C2A28',
    '#222D33', '#28302A', '#D6D8DE', '#EAE4D8'
  ]);
  const CS_GRADIENT_COLOR_QUICK_SWATCHES = Object.freeze([
    '#121217', '#1E1E1E', '#1E1F23', '#15161B',
    '#182026', '#1B221D', '#261C26', '#000000'
  ]);
  const CS_NOTE_BG_QUICK_SWATCHES = Object.freeze([
    '#151515', '#000000', '#121318', '#1A1816',
    '#12191E', '#141B16', '#ECEEF2', '#F4EFE4'
  ]);
  const CS_NOTE_INPUT_QUICK_SWATCHES = Object.freeze([
    '#252525', '#1C1C1C', '#20222A', '#2B2825',
    '#1E2930', '#212B24', '#DCE0E8', '#E9E2D3'
  ]);
  const CS_NOTE_BTN_QUICK_SWATCHES = Object.freeze([
    '#212121', '#181818', '#252730', '#2A2724',
    '#1D272E', '#202923', '#D6DAE3', '#E4DDD0'
  ]);

  const CS_COLOR_FIELDS = {
    chat: {
      schemeKey: 'chatBg',
      title: 'Main chat background',
      row: csMainChatBgRow,
      btn: csMainChatBgBtn,
      swatch: csMainChatBgSwatch,
      label: csMainChatBgLabel,
      quickSwatches: CS_CHAT_BG_QUICK_SWATCHES
    },
    menu: {
      schemeKey: 'menuBg',
      title: 'Menu background',
      row: csMenuBgRow,
      btn: csMenuBgBtn,
      swatch: csMenuBgSwatch,
      label: csMenuBgLabel,
      quickSwatches: CS_MENU_BG_QUICK_SWATCHES
    },
    panel: {
      schemeKey: 'panelBg',
      title: 'Base panel color',
      row: csPanelBgRow,
      btn: csPanelBgBtn,
      swatch: csPanelBgSwatch,
      label: csPanelBgLabel,
      quickSwatches: CS_PANEL_BG_QUICK_SWATCHES
    },
    pill: {
      schemeKey: 'pillBg',
      title: 'Pill & avatar color',
      row: csPillBgRow,
      btn: csPillBgBtn,
      swatch: csPillBgSwatch,
      label: csPillBgLabel,
      quickSwatches: CS_PILL_BG_QUICK_SWATCHES
    },
    collapsedBtn: {
      schemeKey: 'collapsedBtnBg',
      title: 'Collapsed persona & voice',
      row: csCollapsedBtnBgRow,
      btn: csCollapsedBtnBgBtn,
      swatch: csCollapsedBtnBgSwatch,
      label: csCollapsedBtnBgLabel,
      quickSwatches: CS_PILL_BG_QUICK_SWATCHES
    },
    composer: {
      schemeKey: 'composerBg',
      title: 'Chat input background',
      row: csComposerBgRow,
      btn: csComposerBgBtn,
      swatch: csComposerBgSwatch,
      label: csComposerBgLabel,
      quickSwatches: CS_COMPOSER_BG_QUICK_SWATCHES
    },
    bubble: {
      schemeKey: 'chatBubbleBg',
      title: 'Chat bubbles & notes',
      row: csChatBubbleBgRow,
      btn: csChatBubbleBgBtn,
      swatch: csChatBubbleBgSwatch,
      label: csChatBubbleBgLabel,
      quickSwatches: CS_BUBBLE_BG_QUICK_SWATCHES
    },
    bubbleBorder: {
      schemeKey: 'chatBubbleBorder',
      title: 'Chat bubble border',
      row: csChatBubbleBorderRow,
      btn: csChatBubbleBorderBtn,
      swatch: csChatBubbleBorderSwatch,
      label: csChatBubbleBorderLabel,
      quickSwatches: CS_BUBBLE_BORDER_QUICK_SWATCHES
    },
    personaPicker: {
      schemeKey: 'personaPickerBg',
      title: 'Persona picker',
      row: csPersonaPickerBgRow,
      btn: csPersonaPickerBgBtn,
      swatch: csPersonaPickerBgSwatch,
      label: csPersonaPickerBgLabel,
      quickSwatches: CS_PICKER_BG_QUICK_SWATCHES
    },
    voicePicker: {
      schemeKey: 'voicePickerBg',
      title: 'Voice picker',
      row: csVoicePickerBgRow,
      btn: csVoicePickerBgBtn,
      swatch: csVoicePickerBgSwatch,
      label: csVoicePickerBgLabel,
      quickSwatches: CS_PICKER_BG_QUICK_SWATCHES
    },
    chatGradientColor: {
      schemeKey: 'chatGradientColor',
      title: 'Chat gradient color',
      row: csChatGradientColorRow,
      btn: csChatGradientColorBtn,
      swatch: csChatGradientColorSwatch,
      label: csChatGradientColorLabel,
      quickSwatches: CS_GRADIENT_COLOR_QUICK_SWATCHES,
      requiresGradient: true
    },
    noteBg: {
      schemeKey: 'noteBg',
      title: 'Note Mode background',
      row: csNoteBgRow,
      btn: csNoteBgBtn,
      swatch: csNoteBgSwatch,
      label: csNoteBgLabel,
      quickSwatches: CS_NOTE_BG_QUICK_SWATCHES
    },
    noteBubbleBg: {
      schemeKey: 'noteBubbleBg',
      title: 'Note Mode bubbles',
      row: csNoteBubbleBgRow,
      btn: csNoteBubbleBgBtn,
      swatch: csNoteBubbleBgSwatch,
      label: csNoteBubbleBgLabel,
      quickSwatches: CS_BUBBLE_BG_QUICK_SWATCHES
    },
    noteBubbleBorder: {
      schemeKey: 'noteBubbleBorder',
      title: 'Note Mode bubble border',
      row: csNoteBubbleBorderRow,
      btn: csNoteBubbleBorderBtn,
      swatch: csNoteBubbleBorderSwatch,
      label: csNoteBubbleBorderLabel,
      quickSwatches: CS_BUBBLE_BORDER_QUICK_SWATCHES
    },
    noteInputBg: {
      schemeKey: 'noteInputBg',
      title: 'Note Mode input & icons',
      row: csNoteInputBgRow,
      btn: csNoteInputBgBtn,
      swatch: csNoteInputBgSwatch,
      label: csNoteInputBgLabel,
      quickSwatches: CS_NOTE_INPUT_QUICK_SWATCHES
    },
    noteBtnBg: {
      schemeKey: 'noteBtnBg',
      title: 'Note Mode buttons',
      row: csNoteBtnBgRow,
      btn: csNoteBtnBgBtn,
      swatch: csNoteBtnBgSwatch,
      label: csNoteBtnBgLabel,
      quickSwatches: CS_NOTE_BTN_QUICK_SWATCHES
    }
  };

  function formatColorSchemeSignedAxis(v) {
    const n = clampColorSchemeAxis(v);
    return n > 0 ? `+${n}` : String(n);
  }

  function attachDrawerDoubleTapReset(sliderEl, headEl, onReset) {
    let lastTapTs = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let downX = 0;
    let downY = 0;
    let downTs = 0;
    let ignoreNextInputUntil = 0;

    const triggerReset = () => {
      if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
      ignoreNextInputUntil = Date.now() + 180;
      onReset();
      requestAnimationFrame(() => onReset());
      setTimeout(() => onReset(), 40);
    };

    const bindTarget = (el) => {
      if (!el) return;
      el.addEventListener('pointerdown', (e) => {
        if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
        downX = e.clientX;
        downY = e.clientY;
        downTs = Date.now();
      }, { passive: true });

      el.addEventListener('pointerup', (e) => {
        if (state.micState !== 'idle' || (sliderEl && sliderEl.disabled)) return;
        const now = Date.now();
        const moveDist = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (moveDist > 14 || (now - downTs) > 260) {
          lastTapTs = 0;
          return;
        }
        const tapDist = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY);
        if (lastTapTs > 0 && (now - lastTapTs) <= 340 && tapDist <= 36) {
          lastTapTs = 0;
          triggerReset();
        } else {
          lastTapTs = now;
          lastTapX = e.clientX;
          lastTapY = e.clientY;
        }
      }, { passive: true });
    };

    bindTarget(sliderEl);
    bindTarget(headEl);
    return () => Date.now() < ignoreNextInputUntil;
  }

  function getActiveColorSchemePresetEntry() {
    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    state.colorSchemePresets = list;
    const activeId = typeof state.activeColorSchemePreset === 'string' ? state.activeColorSchemePreset.trim() : 'default';
    if (!activeId || activeId === 'default') return null;
    return list.find((p) => p && p.id === activeId) || null;
  }

  function syncColorSchemeUI() {
    const scheme = normalizeColorScheme(state.colorScheme);
    state.colorScheme = scheme;
    const activePreset = getActiveColorSchemePresetEntry();
    if (!activePreset && state.activeColorSchemePreset !== 'default') {
      state.activeColorSchemePreset = 'default';
    }
    const on = Boolean(scheme.override && activePreset);
    const isMicLocked = state.micState !== 'idle';
    const interactive = on && !isMicLocked;

    if (csPresetLabel) {
      csPresetLabel.textContent = (on && activePreset) ? activePreset.name : 'Default';
    }
    if (csPresetBtn) {
      csPresetBtn.disabled = isMicLocked;
      if (isMicLocked) csPresetBtn.setAttribute('aria-disabled', 'true');
      else csPresetBtn.removeAttribute('aria-disabled');
    }
    if (csPresetMoreBtn) {
      csPresetMoreBtn.disabled = isMicLocked;
      if (isMicLocked) csPresetMoreBtn.setAttribute('aria-disabled', 'true');
      else csPresetMoreBtn.removeAttribute('aria-disabled');
    }
    if (csPresetSaveBtn) {
      csPresetSaveBtn.disabled = !interactive;
      if (!interactive) csPresetSaveBtn.setAttribute('aria-disabled', 'true');
      else csPresetSaveBtn.removeAttribute('aria-disabled');
    }

    if (colorSchemeBtnVal) {
      colorSchemeBtnVal.textContent = on ? 'Custom' : 'Default';
    }
    if (colorSchemeOverrideToggle) {
      colorSchemeOverrideToggle.setAttribute('aria-checked', String(on));
      const pill = colorSchemeOverrideToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', on);
    }
    if (colorSchemeOverrideVal) {
      colorSchemeOverrideVal.textContent = on ? 'On' : 'Off';
    }
    if (colorSchemeControlsWrap) {
      colorSchemeControlsWrap.classList.toggle('is-disabled', !interactive);
    }

    if (csWarmthSlider) {
      if (Number(csWarmthSlider.value) !== scheme.warmth) {
        csWarmthSlider.value = String(scheme.warmth);
      }
      csWarmthSlider.disabled = !interactive;
      if (!interactive) csWarmthSlider.setAttribute('aria-disabled', 'true');
      else csWarmthSlider.removeAttribute('aria-disabled');
    }
    if (csWarmthVal) {
      csWarmthVal.textContent = formatColorSchemeSignedAxis(scheme.warmth);
    }

    if (csTintSlider) {
      if (Number(csTintSlider.value) !== scheme.tint) {
        csTintSlider.value = String(scheme.tint);
      }
      csTintSlider.disabled = !interactive;
      if (!interactive) csTintSlider.setAttribute('aria-disabled', 'true');
      else csTintSlider.removeAttribute('aria-disabled');
    }
    if (csTintVal) {
      csTintVal.textContent = formatColorSchemeSignedAxis(scheme.tint);
    }

    const gradOn = scheme.chatGradient !== false;
    Object.keys(CS_COLOR_FIELDS).forEach((kind) => {
      const f = CS_COLOR_FIELDS[kind];
      const hex = scheme[f.schemeKey] || COLOR_SCHEME_DEFAULTS[f.schemeKey];
      const fieldInteractive = interactive && (!f.requiresGradient || gradOn);
      if (f.swatch) f.swatch.style.backgroundColor = hex;
      if (f.label) f.label.textContent = hex;
      if (f.row && f.requiresGradient) {
        f.row.classList.toggle('is-disabled', !fieldInteractive);
      }
      if (f.btn) {
        f.btn.disabled = !fieldInteractive;
        if (!fieldInteractive) f.btn.setAttribute('aria-disabled', 'true');
        else f.btn.removeAttribute('aria-disabled');
      }
      if (f.row) {
        f.row.querySelectorAll('.cs-color-clip-btn').forEach((clipBtn) => {
          clipBtn.disabled = !fieldInteractive;
          if (!fieldInteractive) clipBtn.setAttribute('aria-disabled', 'true');
          else clipBtn.removeAttribute('aria-disabled');
        });
      }
    });

    const rimStyle = scheme.rimStyle || 'rim';
    const isRimActive = rimStyle === 'rim';
    const isGlassActive = rimStyle === 'glass';
    const hasAnyDockEffect = isRimActive || isGlassActive;
    const composerEffectInteractive = interactive && hasAnyDockEffect;
    const rimSlidersInteractive = interactive && isRimActive;
    const glassSlidersInteractive = interactive && isGlassActive;

    if (csComposerRimRow) {
      csComposerRimRow.classList.toggle('is-disabled', !composerEffectInteractive);
    }
    if (csComposerRimToggle) {
      const rimOn = scheme.composerRim !== false;
      csComposerRimToggle.setAttribute('aria-checked', String(rimOn));
      const rimPill = csComposerRimToggle.querySelector('.audio-toggle-btn');
      if (rimPill) rimPill.classList.toggle('is-on', rimOn);
      csComposerRimToggle.disabled = !composerEffectInteractive;
      if (!composerEffectInteractive) csComposerRimToggle.setAttribute('aria-disabled', 'true');
      else csComposerRimToggle.removeAttribute('aria-disabled');
    }
    if (csComposerRimVal) {
      csComposerRimVal.textContent = scheme.composerRim !== false ? 'On' : 'Off';
    }

    if (csCollapsedEffectRow) {
      csCollapsedEffectRow.classList.toggle('is-disabled', !composerEffectInteractive);
    }
    if (csCollapsedEffectToggle) {
      const colOn = scheme.collapsedBtnEffect !== false;
      csCollapsedEffectToggle.setAttribute('aria-checked', String(colOn));
      const colPill = csCollapsedEffectToggle.querySelector('.audio-toggle-btn');
      if (colPill) colPill.classList.toggle('is-on', colOn);
      csCollapsedEffectToggle.disabled = !composerEffectInteractive;
      if (!composerEffectInteractive) csCollapsedEffectToggle.setAttribute('aria-disabled', 'true');
      else csCollapsedEffectToggle.removeAttribute('aria-disabled');
    }
    if (csCollapsedEffectVal) {
      csCollapsedEffectVal.textContent = scheme.collapsedBtnEffect !== false ? 'On' : 'Off';
    }

    if (csChatGradientToggle) {
      csChatGradientToggle.setAttribute('aria-checked', String(gradOn));
      const gradPill = csChatGradientToggle.querySelector('.audio-toggle-btn');
      if (gradPill) gradPill.classList.toggle('is-on', gradOn);
      csChatGradientToggle.disabled = !interactive;
      if (!interactive) csChatGradientToggle.setAttribute('aria-disabled', 'true');
      else csChatGradientToggle.removeAttribute('aria-disabled');
    }
    if (csChatGradientVal) {
      csChatGradientVal.textContent = gradOn ? 'On' : 'Off';
    }

    if (csRimEffectToggle) {
      csRimEffectToggle.setAttribute('aria-checked', String(isRimActive));
      const p = csRimEffectToggle.querySelector('.audio-toggle-btn');
      if (p) p.classList.toggle('is-on', isRimActive);
      csRimEffectToggle.disabled = !interactive;
      if (!interactive) csRimEffectToggle.setAttribute('aria-disabled', 'true');
      else csRimEffectToggle.removeAttribute('aria-disabled');
    }
    if (csRimEffectVal) {
      csRimEffectVal.textContent = isRimActive ? 'On' : 'Off';
    }
    if (csRimControlsWrap) {
      csRimControlsWrap.classList.toggle('is-disabled', !rimSlidersInteractive);
    }

    if (csRimWidthSlider) {
      if (Math.abs(Number(csRimWidthSlider.value) - scheme.rimWidth) > 0.01) {
        csRimWidthSlider.value = scheme.rimWidth.toFixed(1);
      }
      csRimWidthSlider.disabled = !rimSlidersInteractive;
      if (!rimSlidersInteractive) csRimWidthSlider.setAttribute('aria-disabled', 'true');
      else csRimWidthSlider.removeAttribute('aria-disabled');
    }
    if (csRimWidthVal) {
      csRimWidthVal.textContent = `${scheme.rimWidth.toFixed(1)}px`;
    }

    if (csRimGammaSlider) {
      if (Number(csRimGammaSlider.value) !== scheme.rimGamma) {
        csRimGammaSlider.value = String(scheme.rimGamma);
      }
      csRimGammaSlider.disabled = !rimSlidersInteractive;
      if (!rimSlidersInteractive) csRimGammaSlider.setAttribute('aria-disabled', 'true');
      else csRimGammaSlider.removeAttribute('aria-disabled');
    }
    if (csRimGammaVal) {
      csRimGammaVal.textContent = formatColorSchemeSignedAxis(scheme.rimGamma);
    }

    if (csRimBrightnessSlider) {
      if (Number(csRimBrightnessSlider.value) !== scheme.rimBrightness) {
        csRimBrightnessSlider.value = String(scheme.rimBrightness);
      }
      csRimBrightnessSlider.disabled = !rimSlidersInteractive;
      if (!rimSlidersInteractive) csRimBrightnessSlider.setAttribute('aria-disabled', 'true');
      else csRimBrightnessSlider.removeAttribute('aria-disabled');
    }
    if (csRimBrightnessVal) {
      csRimBrightnessVal.textContent = formatColorSchemeSignedAxis(scheme.rimBrightness);
    }

    if (csGlassEffectToggle) {
      csGlassEffectToggle.setAttribute('aria-checked', String(isGlassActive));
      const p = csGlassEffectToggle.querySelector('.audio-toggle-btn');
      if (p) p.classList.toggle('is-on', isGlassActive);
      csGlassEffectToggle.disabled = !interactive;
      if (!interactive) csGlassEffectToggle.setAttribute('aria-disabled', 'true');
      else csGlassEffectToggle.removeAttribute('aria-disabled');
    }
    if (csGlassEffectVal) {
      csGlassEffectVal.textContent = isGlassActive ? 'On' : 'Off';
    }
    if (csGlassControlsWrap) {
      csGlassControlsWrap.classList.toggle('is-disabled', !glassSlidersInteractive);
    }

    if (csGlassWidthSlider) {
      if (Math.abs(Number(csGlassWidthSlider.value) - scheme.glassWidth) > 0.01) {
        csGlassWidthSlider.value = scheme.glassWidth.toFixed(1);
      }
      csGlassWidthSlider.disabled = !glassSlidersInteractive;
      if (!glassSlidersInteractive) csGlassWidthSlider.setAttribute('aria-disabled', 'true');
      else csGlassWidthSlider.removeAttribute('aria-disabled');
    }
    if (csGlassWidthVal) {
      csGlassWidthVal.textContent = `${scheme.glassWidth.toFixed(1)}px`;
    }

    if (csGlassHighlightSlider) {
      if (Number(csGlassHighlightSlider.value) !== scheme.glassHighlight) {
        csGlassHighlightSlider.value = String(scheme.glassHighlight);
      }
      csGlassHighlightSlider.disabled = !glassSlidersInteractive;
      if (!glassSlidersInteractive) csGlassHighlightSlider.setAttribute('aria-disabled', 'true');
      else csGlassHighlightSlider.removeAttribute('aria-disabled');
    }
    if (csGlassHighlightVal) {
      csGlassHighlightVal.textContent = formatColorSchemeSignedAxis(scheme.glassHighlight);
    }

    if (csGlassBaseEdgeSlider) {
      if (Number(csGlassBaseEdgeSlider.value) !== scheme.glassBaseEdge) {
        csGlassBaseEdgeSlider.value = String(scheme.glassBaseEdge);
      }
      csGlassBaseEdgeSlider.disabled = !glassSlidersInteractive;
      if (!glassSlidersInteractive) csGlassBaseEdgeSlider.setAttribute('aria-disabled', 'true');
      else csGlassBaseEdgeSlider.removeAttribute('aria-disabled');
    }
    if (csGlassBaseEdgeVal) {
      csGlassBaseEdgeVal.textContent = formatColorSchemeSignedAxis(scheme.glassBaseEdge);
    }

    if (csGlassSpreadSlider) {
      if (Number(csGlassSpreadSlider.value) !== scheme.glassSpread) {
        csGlassSpreadSlider.value = String(scheme.glassSpread);
      }
      csGlassSpreadSlider.disabled = !glassSlidersInteractive;
      if (!glassSlidersInteractive) csGlassSpreadSlider.setAttribute('aria-disabled', 'true');
      else csGlassSpreadSlider.removeAttribute('aria-disabled');
    }
    if (csGlassSpreadVal) {
      csGlassSpreadVal.textContent = formatColorSchemeSignedAxis(scheme.glassSpread);
    }

    if (csGlassInnerGlowSlider) {
      if (Number(csGlassInnerGlowSlider.value) !== scheme.glassInnerGlow) {
        csGlassInnerGlowSlider.value = String(scheme.glassInnerGlow);
      }
      csGlassInnerGlowSlider.disabled = !glassSlidersInteractive;
      if (!glassSlidersInteractive) csGlassInnerGlowSlider.setAttribute('aria-disabled', 'true');
      else csGlassInnerGlowSlider.removeAttribute('aria-disabled');
    }
    if (csGlassInnerGlowVal) {
      csGlassInnerGlowVal.textContent = `${scheme.glassInnerGlow}%`;
    }

    const isBgGlassActive = Boolean(scheme.bgGlassEnabled);
    const bgGlassSlidersInteractive = interactive && isBgGlassActive;
    if (csBgGlassEffectToggle) {
      csBgGlassEffectToggle.setAttribute('aria-checked', String(isBgGlassActive));
      const p = csBgGlassEffectToggle.querySelector('.audio-toggle-btn');
      if (p) p.classList.toggle('is-on', isBgGlassActive);
      csBgGlassEffectToggle.disabled = !interactive;
      if (!interactive) csBgGlassEffectToggle.setAttribute('aria-disabled', 'true');
      else csBgGlassEffectToggle.removeAttribute('aria-disabled');
    }
    if (csBgGlassEffectVal) {
      csBgGlassEffectVal.textContent = isBgGlassActive ? 'On' : 'Off';
    }
    if (csBgGlassControlsWrap) {
      csBgGlassControlsWrap.classList.toggle('is-disabled', !bgGlassSlidersInteractive);
    }
    if (csBgGlassWidthSlider) {
      if (Math.abs(Number(csBgGlassWidthSlider.value) - scheme.bgGlassWidth) > 0.01) {
        csBgGlassWidthSlider.value = scheme.bgGlassWidth.toFixed(1);
      }
      csBgGlassWidthSlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassWidthSlider.setAttribute('aria-disabled', 'true');
      else csBgGlassWidthSlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassWidthVal) csBgGlassWidthVal.textContent = `${scheme.bgGlassWidth.toFixed(1)}px`;

    if (csBgGlassHighlightSlider) {
      if (Number(csBgGlassHighlightSlider.value) !== scheme.bgGlassHighlight) {
        csBgGlassHighlightSlider.value = String(scheme.bgGlassHighlight);
      }
      csBgGlassHighlightSlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassHighlightSlider.setAttribute('aria-disabled', 'true');
      else csBgGlassHighlightSlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassHighlightVal) csBgGlassHighlightVal.textContent = formatColorSchemeSignedAxis(scheme.bgGlassHighlight);

    if (csBgGlassBaseEdgeSlider) {
      if (Number(csBgGlassBaseEdgeSlider.value) !== scheme.bgGlassBaseEdge) {
        csBgGlassBaseEdgeSlider.value = String(scheme.bgGlassBaseEdge);
      }
      csBgGlassBaseEdgeSlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassBaseEdgeSlider.setAttribute('aria-disabled', 'true');
      else csBgGlassBaseEdgeSlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassBaseEdgeVal) csBgGlassBaseEdgeVal.textContent = formatColorSchemeSignedAxis(scheme.bgGlassBaseEdge);

    if (csBgGlassSpreadSlider) {
      if (Number(csBgGlassSpreadSlider.value) !== scheme.bgGlassSpread) {
        csBgGlassSpreadSlider.value = String(scheme.bgGlassSpread);
      }
      csBgGlassSpreadSlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassSpreadSlider.setAttribute('aria-disabled', 'true');
      else csBgGlassSpreadSlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassSpreadVal) csBgGlassSpreadVal.textContent = formatColorSchemeSignedAxis(scheme.bgGlassSpread);

    if (csBgGlassInnerGlowSlider) {
      if (Number(csBgGlassInnerGlowSlider.value) !== scheme.bgGlassInnerGlow) {
        csBgGlassInnerGlowSlider.value = String(scheme.bgGlassInnerGlow);
      }
      csBgGlassInnerGlowSlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassInnerGlowSlider.setAttribute('aria-disabled', 'true');
      else csBgGlassInnerGlowSlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassInnerGlowVal) csBgGlassInnerGlowVal.textContent = `${scheme.bgGlassInnerGlow}%`;

    if (csBgGlassOpacitySlider) {
      if (Number(csBgGlassOpacitySlider.value) !== scheme.bgGlassOpacity) {
        csBgGlassOpacitySlider.value = String(scheme.bgGlassOpacity);
      }
      csBgGlassOpacitySlider.disabled = !bgGlassSlidersInteractive;
      if (!bgGlassSlidersInteractive) csBgGlassOpacitySlider.setAttribute('aria-disabled', 'true');
      else csBgGlassOpacitySlider.removeAttribute('aria-disabled');
    }
    if (csBgGlassOpacityVal) csBgGlassOpacityVal.textContent = `${scheme.bgGlassOpacity}%`;

    const bgEdgeMode = normalizeColorSchemeBgEdgeMode(scheme.bgEdgeMode, 'off');
    const bgEdgeModeObj = (Array.isArray(COLOR_SCHEME_BG_EDGE_MODES) ? COLOR_SCHEME_BG_EDGE_MODES : [])
      .find((m) => m && m.id === bgEdgeMode);
    const bgEdgeSlidersInteractive = interactive && bgEdgeMode === 'custom';
    if (csBgEdgeModeBtn) {
      csBgEdgeModeBtn.disabled = !interactive;
      if (!interactive) csBgEdgeModeBtn.setAttribute('aria-disabled', 'true');
      else csBgEdgeModeBtn.removeAttribute('aria-disabled');
    }
    if (csBgEdgeModeLabel) {
      csBgEdgeModeLabel.textContent = bgEdgeModeObj ? bgEdgeModeObj.label : 'Off';
    }
    if (csBgEdgeControlsWrap) {
      csBgEdgeControlsWrap.classList.toggle('is-disabled', !bgEdgeSlidersInteractive);
    }
    if (csBgEdgeFeatherSlider) {
      if (Number(csBgEdgeFeatherSlider.value) !== scheme.bgEdgeFeather) {
        csBgEdgeFeatherSlider.value = String(scheme.bgEdgeFeather);
      }
      csBgEdgeFeatherSlider.disabled = !bgEdgeSlidersInteractive;
      if (!bgEdgeSlidersInteractive) csBgEdgeFeatherSlider.setAttribute('aria-disabled', 'true');
      else csBgEdgeFeatherSlider.removeAttribute('aria-disabled');
    }
    if (csBgEdgeFeatherVal) csBgEdgeFeatherVal.textContent = `${scheme.bgEdgeFeather}%`;

    if (csBgEdgeVignetteSlider) {
      if (Number(csBgEdgeVignetteSlider.value) !== scheme.bgEdgeVignette) {
        csBgEdgeVignetteSlider.value = String(scheme.bgEdgeVignette);
      }
      csBgEdgeVignetteSlider.disabled = !bgEdgeSlidersInteractive;
      if (!bgEdgeSlidersInteractive) csBgEdgeVignetteSlider.setAttribute('aria-disabled', 'true');
      else csBgEdgeVignetteSlider.removeAttribute('aria-disabled');
    }
    if (csBgEdgeVignetteVal) csBgEdgeVignetteVal.textContent = `${scheme.bgEdgeVignette}%`;

    if (csBgEdgeHairlineSlider) {
      if (Number(csBgEdgeHairlineSlider.value) !== scheme.bgEdgeHairline) {
        csBgEdgeHairlineSlider.value = String(scheme.bgEdgeHairline);
      }
      csBgEdgeHairlineSlider.disabled = !bgEdgeSlidersInteractive;
      if (!bgEdgeSlidersInteractive) csBgEdgeHairlineSlider.setAttribute('aria-disabled', 'true');
      else csBgEdgeHairlineSlider.removeAttribute('aria-disabled');
    }
    if (csBgEdgeHairlineVal) csBgEdgeHairlineVal.textContent = `${scheme.bgEdgeHairline}%`;

    if (csBgEdgeOpacitySlider) {
      if (Number(csBgEdgeOpacitySlider.value) !== scheme.bgEdgeOpacity) {
        csBgEdgeOpacitySlider.value = String(scheme.bgEdgeOpacity);
      }
      csBgEdgeOpacitySlider.disabled = !bgEdgeSlidersInteractive;
      if (!bgEdgeSlidersInteractive) csBgEdgeOpacitySlider.setAttribute('aria-disabled', 'true');
      else csBgEdgeOpacitySlider.removeAttribute('aria-disabled');
    }
    if (csBgEdgeOpacityVal) csBgEdgeOpacityVal.textContent = `${scheme.bgEdgeOpacity}%`;

    if (csChatTextBrightSlider) {
      if (Number(csChatTextBrightSlider.value) !== scheme.chatTextBright) {
        csChatTextBrightSlider.value = String(scheme.chatTextBright);
      }
      csChatTextBrightSlider.disabled = !interactive;
      if (!interactive) csChatTextBrightSlider.setAttribute('aria-disabled', 'true');
      else csChatTextBrightSlider.removeAttribute('aria-disabled');
    }
    if (csChatTextBrightVal) {
      csChatTextBrightVal.textContent = formatColorSchemeSignedAxis(scheme.chatTextBright);
    }

    if (csHistoryTitleBrightSlider) {
      if (Number(csHistoryTitleBrightSlider.value) !== scheme.historyTitleBright) {
        csHistoryTitleBrightSlider.value = String(scheme.historyTitleBright);
      }
      csHistoryTitleBrightSlider.disabled = !interactive;
      if (!interactive) csHistoryTitleBrightSlider.setAttribute('aria-disabled', 'true');
      else csHistoryTitleBrightSlider.removeAttribute('aria-disabled');
    }
    if (csHistoryTitleBrightVal) {
      csHistoryTitleBrightVal.textContent = formatColorSchemeSignedAxis(scheme.historyTitleBright);
    }

    if (csHeaderIconBrightSlider) {
      if (Number(csHeaderIconBrightSlider.value) !== scheme.headerIconBright) {
        csHeaderIconBrightSlider.value = String(scheme.headerIconBright);
      }
      csHeaderIconBrightSlider.disabled = !interactive;
      if (!interactive) csHeaderIconBrightSlider.setAttribute('aria-disabled', 'true');
      else csHeaderIconBrightSlider.removeAttribute('aria-disabled');
    }
    if (csHeaderIconBrightVal) {
      csHeaderIconBrightVal.textContent = formatColorSchemeSignedAxis(scheme.headerIconBright);
    }

    if (csFolderIconBrightSlider) {
      if (Number(csFolderIconBrightSlider.value) !== scheme.folderIconBright) {
        csFolderIconBrightSlider.value = String(scheme.folderIconBright);
      }
      csFolderIconBrightSlider.disabled = !interactive;
      if (!interactive) csFolderIconBrightSlider.setAttribute('aria-disabled', 'true');
      else csFolderIconBrightSlider.removeAttribute('aria-disabled');
    }
    if (csFolderIconBrightVal) {
      csFolderIconBrightVal.textContent = formatColorSchemeSignedAxis(scheme.folderIconBright);
    }

    if (csBrandLogoBrightSlider) {
      if (Number(csBrandLogoBrightSlider.value) !== scheme.brandLogoBright) {
        csBrandLogoBrightSlider.value = String(scheme.brandLogoBright);
      }
      csBrandLogoBrightSlider.disabled = !interactive;
      if (!interactive) csBrandLogoBrightSlider.setAttribute('aria-disabled', 'true');
      else csBrandLogoBrightSlider.removeAttribute('aria-disabled');
    }
    if (csBrandLogoBrightVal) {
      csBrandLogoBrightVal.textContent = formatColorSchemeSignedAxis(scheme.brandLogoBright);
    }

    if (csAccordionBrightSlider) {
      if (Number(csAccordionBrightSlider.value) !== scheme.accordionBright) {
        csAccordionBrightSlider.value = String(scheme.accordionBright);
      }
      csAccordionBrightSlider.disabled = !interactive;
      if (!interactive) csAccordionBrightSlider.setAttribute('aria-disabled', 'true');
      else csAccordionBrightSlider.removeAttribute('aria-disabled');
    }
    if (csAccordionBrightVal) {
      csAccordionBrightVal.textContent = formatColorSchemeSignedAxis(scheme.accordionBright);
    }

    if (csResetBtn) {
      csResetBtn.disabled = !interactive;
      if (!interactive) csResetBtn.setAttribute('aria-disabled', 'true');
      else csResetBtn.removeAttribute('aria-disabled');
    }
  }

  function parseHexFromClipboard(rawText) {
    const clean = String(rawText || '').trim();
    if (!clean) return '';
    const direct = normalizeHexColor(clean);
    if (direct) return direct;
    const m6 = clean.match(/#?([0-9a-f]{6})(?![0-9a-f])/i);
    if (m6) return normalizeHexColor(m6[1]);
    const m3 = clean.match(/#?([0-9a-f]{3})(?![0-9a-f])/i);
    if (m3) return normalizeHexColor(m3[1]);
    return '';
  }

  async function copyColorSchemeFieldHex(kind, btnEl) {
    if (state.micState !== 'idle') return;
    const field = CS_COLOR_FIELDS[kind];
    if (!field) return;
    const scheme = normalizeColorScheme(state.colorScheme);
    if (!scheme.override || (field.requiresGradient && scheme.chatGradient === false)) return;
    const hex = scheme[field.schemeKey] || COLOR_SCHEME_DEFAULTS[field.schemeKey];
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(hex);
        copied = true;
      }
    } catch (_) {}
    if (!copied && typeof copyToClipboard === 'function') {
      copyToClipboard(hex);
    }
    if (btnEl) {
      const origHtml = btnEl.dataset.origSvg || btnEl.innerHTML;
      btnEl.dataset.origSvg = origHtml;
      if (ICONS && ICONS.check) btnEl.innerHTML = ICONS.check;
      btnEl.classList.add('is-done');
      clearTimeout(btnEl._copyResetTimer);
      btnEl._copyResetTimer = setTimeout(() => {
        btnEl.innerHTML = origHtml;
        btnEl.classList.remove('is-done');
      }, 950);
    }
    showToast(`Copied ${hex}`);
  }

  async function pasteColorSchemeFieldHex(kind) {
    if (state.micState !== 'idle') return;
    const field = CS_COLOR_FIELDS[kind];
    if (!field) return;
    const scheme = normalizeColorScheme(state.colorScheme);
    if (!scheme.override || (field.requiresGradient && scheme.chatGradient === false)) return;
    const pasted = await readClipboardKeyText();
    if (!pasted) return;
    const norm = parseHexFromClipboard(pasted);
    if (!norm) {
      showToast('Invalid hex color in clipboard');
      return;
    }
    const next = normalizeColorScheme(state.colorScheme);
    next[field.schemeKey] = norm;
    if (kind === 'bubble' && typeof computeDerivedChatBubbleBorder === 'function') {
      next.chatBubbleBorder = computeDerivedChatBubbleBorder(norm);
    }
    applyColorScheme(next);
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Pasted ${norm}`);
  }

  async function openColorSchemeBgPicker(kind) {
    if (state.micState !== 'idle') return;
    const field = CS_COLOR_FIELDS[kind];
    if (!field) return;
    const scheme = normalizeColorScheme(state.colorScheme);
    if (!scheme.override || (field.requiresGradient && scheme.chatGradient === false)) return;
    if (!APP.modal || typeof APP.modal.openSpectrumColorPicker !== 'function') return;

    const defHex = (kind === 'bubbleBorder' && typeof computeDerivedChatBubbleBorder === 'function')
      ? computeDerivedChatBubbleBorder(scheme.chatBubbleBg)
      : COLOR_SCHEME_DEFAULTS[field.schemeKey];
    const curHex = scheme[field.schemeKey] || defHex;
    const picked = await APP.modal.openSpectrumColorPicker({
      title: field.title,
      value: curHex,
      defaultValue: defHex,
      previewMode: 'swatch',
      quickSwatches: field.quickSwatches
    });
    if (picked === null) return;
    const norm = normalizeHexColor(picked) || defHex;
    const next = normalizeColorScheme(state.colorScheme);
    next[field.schemeKey] = norm;
    if (kind === 'bubble' && typeof computeDerivedChatBubbleBorder === 'function') {
      next.chatBubbleBorder = computeDerivedChatBubbleBorder(norm);
    }
    applyColorScheme(next);
    syncColorSchemeUI();
    persistSettings(true);
  }

  let csMenuMode = '';
  let csPresetCtxAnchorEl = null;
  let csPresetLongPressPointerDown = false;
  let csPresetCtxIgnoreBackdropUntil = 0;
  let csPresetSuppressClickUntil = 0;

  function isCsPresetMenuOpen() {
    return Boolean(csPresetMenu && csPresetMenu.classList.contains('open'));
  }

  function isCsPresetCtxMenuOpen() {
    return Boolean(csPresetCtxMenu && csPresetCtxMenu.classList.contains('open'));
  }

  function closeCsPresetCtxMenu() {
    if (csPresetCtxMenu) {
      csPresetCtxMenu.classList.remove('open');
      csPresetCtxMenu.setAttribute('aria-hidden', 'true');
    }
    if (csPresetCtxBackdrop) {
      csPresetCtxBackdrop.classList.remove('visible');
      csPresetCtxBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (csPresetCtxAnchorEl) {
      csPresetCtxAnchorEl.classList.remove('ctx-active');
      csPresetCtxAnchorEl = null;
    }
    if (csPresetBtn) csPresetBtn.classList.remove('ctx-active');
    if (csPresetMoreBtn) csPresetMoreBtn.classList.remove('ctx-active');
  }

  function closeCsPresetMenu() {
    closeCsPresetCtxMenu();
    csMenuMode = '';
    if (csPresetMenu) {
      csPresetMenu.classList.remove('open', 'drop-up');
      csPresetMenu.setAttribute('aria-hidden', 'true');
    }
    if (csPresetBackdrop) {
      csPresetBackdrop.classList.remove('visible');
      csPresetBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (csPresetBtn) {
      csPresetBtn.classList.remove('open');
      csPresetBtn.setAttribute('aria-expanded', 'false');
    }
    if (csBgEdgeModeBtn) {
      csBgEdgeModeBtn.classList.remove('open');
      csBgEdgeModeBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function slugifyColorSchemeName(name) {
    const base = String(name || 'color-scheme')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    return base || 'color-scheme';
  }

  function exportColorSchemePresetFile(name, scheme) {
    const payload = buildColorSchemePresetExportPayload(name, scheme);
    const jsonText = JSON.stringify(payload, null, 2);
    const filename = `${slugifyColorSchemeName(payload.name)}-scheme.json`;
    const blob = new Blob([jsonText], { type: 'application/json' });

    const ua = navigator.userAgent || '';
    const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isMobileTouch && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const fileObj = new File([blob], filename, { type: 'application/json' });
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [fileObj] })) {
          navigator.share({ files: [fileObj] }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 4000);
  }

  function applyColorSchemePresetById(presetId) {
    if (presetId === 'default') {
      const defScheme = normalizeColorScheme(Object.assign({}, COLOR_SCHEME_DEFAULTS, { override: false }));
      state.activeColorSchemePreset = 'default';
      applyColorScheme(defScheme);
      syncColorSchemeUI();
      persistSettings(true);
      showToast('Default color scheme');
      return;
    }
    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    state.colorSchemePresets = list;
    const hit = list.find((p) => p && p.id === presetId);
    if (!hit) return;
    const next = normalizeColorScheme(Object.assign({}, hit.scheme, { override: true }));
    state.activeColorSchemePreset = hit.id;
    applyColorScheme(next);
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Loaded: ${hit.name}`);
  }

  async function renameActiveColorSchemePreset() {
    if (state.micState !== 'idle') return;
    const activePreset = getActiveColorSchemePresetEntry();
    if (!activePreset) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const entered = await APP.modal.openTextEditor({
      title: 'Rename Color Scheme',
      value: activePreset.name,
      placeholder: 'Preset name',
      maxLength: 40,
      allowEmpty: false
    });
    if (entered === null) return;
    const trimmed = String(entered).trim().slice(0, 40);
    if (!trimmed) return;

    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    const idx = list.findIndex((p) => p && p.id === activePreset.id);
    if (idx === -1) return;
    list[idx] = Object.assign({}, list[idx], { name: trimmed });
    state.colorSchemePresets = list;
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Renamed: ${trimmed}`);
  }

  async function deleteColorSchemePresetById(presetId) {
    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    const target = list.find((p) => p && p.id === presetId);
    if (!target) return;
    if (APP.modal && typeof APP.modal.openConfirm === 'function') {
      const ok = await APP.modal.openConfirm({
        title: `Delete "${target.name}"?`,
        message: 'This saved color scheme preset will be removed.',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        danger: true
      });
      if (!ok) return;
    }
    state.colorSchemePresets = list.filter((p) => p && p.id !== presetId);
    if (state.activeColorSchemePreset === presetId) {
      state.activeColorSchemePreset = 'default';
      const defScheme = normalizeColorScheme(Object.assign({}, COLOR_SCHEME_DEFAULTS, { override: false }));
      applyColorScheme(defScheme);
    }
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Deleted: ${target.name}`);
  }

  function areColorSchemesEqual(a, b) {
    const sa = normalizeColorScheme(Object.assign({}, a || {}, { override: true }));
    const sb = normalizeColorScheme(Object.assign({}, b || {}, { override: true }));
    const keys = Object.keys(COLOR_SCHEME_DEFAULTS);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === 'override') continue;
      if (sa[k] !== sb[k]) return false;
    }
    return true;
  }

  function updateActiveColorSchemePreset() {
    if (state.micState !== 'idle') return;
    const curScheme = normalizeColorScheme(state.colorScheme);
    if (!curScheme.override) return;
    const activePreset = getActiveColorSchemePresetEntry();
    if (!activePreset) return;

    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    const idx = list.findIndex((p) => p && p.id === activePreset.id);
    if (idx === -1) return;

    const cleanScheme = normalizeColorScheme(Object.assign({}, curScheme, { override: true }));
    list[idx] = Object.assign({}, list[idx], { scheme: cleanScheme });
    state.colorSchemePresets = list;
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Saved: ${list[idx].name}`);
  }

  async function duplicateCurrentColorSchemePreset() {
    if (state.micState !== 'idle') return;
    const curScheme = normalizeColorScheme(state.colorScheme);
    closeCsPresetMenu();

    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    const activePreset = getActiveColorSchemePresetEntry();
    const baseName = activePreset ? `${activePreset.name} (copy)`.slice(0, 40) : `Scheme ${list.length + 1}`;
    let chosenName = baseName;

    if (APP.modal && typeof APP.modal.openTextEditor === 'function') {
      const entered = await APP.modal.openTextEditor({
        title: activePreset ? 'Duplicate Color Scheme' : 'New Color Scheme',
        value: baseName,
        placeholder: 'Preset name',
        maxLength: 40,
        allowEmpty: false
      });
      if (entered === null) return;
      const trimmed = String(entered).trim().slice(0, 40);
      if (!trimmed) return;
      chosenName = trimmed;
    }

    const cleanScheme = normalizeColorScheme(Object.assign({}, curScheme, { override: true }));
    const lowerName = chosenName.toLowerCase();
    const existingIdx = list.findIndex((p) => p && p.name.toLowerCase() === lowerName);
    let savedEntry;
    if (existingIdx !== -1) {
      savedEntry = Object.assign({}, list[existingIdx], { name: chosenName, scheme: cleanScheme });
      list[existingIdx] = savedEntry;
    } else {
      savedEntry = normalizeColorSchemePreset({ name: chosenName, scheme: cleanScheme }, list.length);
      list.unshift(savedEntry);
      if (list.length > 30) list.length = 30;
    }

    state.colorSchemePresets = list;
    state.activeColorSchemePreset = savedEntry.id;
    applyColorScheme(cleanScheme);
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Saved: ${savedEntry.name}`);
  }

  function exportActiveColorSchemePreset() {
    if (state.micState !== 'idle') return;
    const curScheme = normalizeColorScheme(state.colorScheme);
    const activePreset = curScheme.override ? getActiveColorSchemePresetEntry() : null;
    const exportName = activePreset ? activePreset.name : 'Default';
    const exportScheme = normalizeColorScheme(Object.assign({}, curScheme, { override: true }));
    exportColorSchemePresetFile(exportName, exportScheme);
    showToast(`Exported: ${exportName}`);
  }

  async function handleCsPresetFilePicked(file) {
    if (!file) return;
    let rawText = '';
    try {
      if (typeof file.text === 'function') {
        rawText = await file.text();
      } else {
        rawText = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Read error'));
          reader.readAsText(file, 'utf-8');
        });
      }
    } catch (_) {
      showToast('Failed to read file');
      return;
    }

    const parsed = parseColorSchemePresetFile(rawText);
    if (!parsed) {
      showToast('Invalid color scheme file');
      return;
    }

    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    const fallbackName = String(file.name || '').replace(/\.(?:json|txt)$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 40);
    const finalName = (parsed.name && parsed.name !== 'Imported Scheme') ? parsed.name : (fallbackName || 'Imported Scheme');
    const lowerName = finalName.toLowerCase();
    const existingIdx = list.findIndex((p) => p && p.name.toLowerCase() === lowerName);
    let savedEntry;
    if (existingIdx !== -1) {
      savedEntry = Object.assign({}, list[existingIdx], { name: finalName, scheme: parsed.scheme });
      list[existingIdx] = savedEntry;
    } else {
      savedEntry = normalizeColorSchemePreset({ name: finalName, scheme: parsed.scheme }, list.length);
      list.unshift(savedEntry);
      if (list.length > 30) list.length = 30;
    }

    state.colorSchemePresets = list;
    state.activeColorSchemePreset = savedEntry.id;
    applyColorScheme(parsed.scheme);
    syncColorSchemeUI();
    persistSettings(true);
    showToast(`Loaded: ${savedEntry.name}`);
  }

  function renderCsPresetMenu() {
    if (!csPresetMenu) return;
    const list = normalizeColorSchemePresets(state.colorSchemePresets);
    state.colorSchemePresets = list;
    const isOverride = Boolean(state.colorScheme && state.colorScheme.override);
    const activeId = isOverride ? (state.activeColorSchemePreset || 'default') : 'default';
    const checkHtml = (ICONS && ICONS.mddCheck) || '';

    let html = '<div class="mdd-list">';
    html += `
      <button class="model-opt${activeId === 'default' ? ' selected' : ''}" type="button" role="option" aria-selected="${activeId === 'default'}" data-cs-preset-pick="default">
        <span>Default</span>
        ${checkHtml}
      </button>`;

    list.forEach((p) => {
      const isSel = activeId === p.id;
      html += `
        <button class="model-opt${isSel ? ' selected' : ''}" type="button" role="option" aria-selected="${isSel}" data-cs-preset-pick="${escapeHtml(p.id)}">
          <span>${escapeHtml(p.name)}</span>
          ${checkHtml}
        </button>`;
    });
    html += '</div>';

    csPresetMenu.innerHTML = html;

    csPresetMenu.querySelectorAll('[data-cs-preset-pick]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.dataset.csPresetPick;
        closeCsPresetMenu();
        if (pid) applyColorSchemePresetById(pid);
      });
    });
  }

  function positionAndShowCsDropdown(anchorEl, widthRefEl, modeName, ariaLabel) {
    if (!anchorEl || !csPresetMenu || !drawer) return;
    const drawerRect = drawer.getBoundingClientRect();
    const rowRect = (widthRefEl || anchorEl).getBoundingClientRect();
    const btnRect = anchorEl.getBoundingClientRect();
    const gap = 8;
    const menuW = Math.max(220, Math.min(Math.round(rowRect.width), Math.round(drawerRect.width - 20)));
    const leftPx = Math.max(10, Math.min(Math.round(rowRect.left - drawerRect.left), Math.round(drawerRect.width - menuW - 10)));
    const spaceBelow = Math.max(96, Math.floor(drawerRect.bottom - btnRect.bottom - 16 - gap));
    const spaceAbove = Math.max(96, Math.floor(btnRect.top - drawerRect.top - 24 - gap));
    const natH = csPresetMenu.scrollHeight || 160;
    const openAbove = spaceBelow < natH + 10 && spaceAbove > spaceBelow;

    csPresetMenu.setAttribute('aria-label', ariaLabel || 'Options');
    csPresetMenu.style.width = `${menuW}px`;
    csPresetMenu.style.left = `${leftPx}px`;
    csPresetMenu.style.right = 'auto';
    if (openAbove) {
      csPresetMenu.classList.add('drop-up');
      csPresetMenu.style.top = 'auto';
      csPresetMenu.style.bottom = `${Math.round(drawerRect.bottom - btnRect.top + gap)}px`;
      csPresetMenu.style.maxHeight = `${Math.min(340, spaceAbove)}px`;
    } else {
      csPresetMenu.classList.remove('drop-up');
      csPresetMenu.style.bottom = 'auto';
      csPresetMenu.style.top = `${Math.round(btnRect.bottom - drawerRect.top + gap)}px`;
      csPresetMenu.style.maxHeight = `${Math.min(340, spaceBelow)}px`;
    }

    csMenuMode = modeName;
    anchorEl.classList.add('open');
    anchorEl.setAttribute('aria-expanded', 'true');
    if (csPresetBackdrop) {
      csPresetBackdrop.classList.add('visible');
      csPresetBackdrop.setAttribute('aria-hidden', 'false');
    }
    csPresetMenu.classList.add('open');
    csPresetMenu.setAttribute('aria-hidden', 'false');

    csPresetMenu.scrollTop = 0;
    const selEl = csPresetMenu.querySelector('.selected');
    if (selEl && csPresetMenu.scrollHeight > csPresetMenu.clientHeight) {
      const targetTop = selEl.offsetTop - Math.floor((csPresetMenu.clientHeight - selEl.offsetHeight) / 2);
      csPresetMenu.scrollTop = Math.max(0, targetTop);
    }
  }

  function openCsPresetMenu() {
    if (state.micState !== 'idle' || !csPresetBtn || !csPresetMenu || !drawer) return;
    if (isCsPresetMenuOpen() && csMenuMode === 'preset') {
      closeCsPresetMenu();
      return;
    }
    closeCsPresetMenu();
    if (APP.ui && typeof APP.ui.closePopover === 'function') {
      APP.ui.closePopover();
    }
    renderCsPresetMenu();
    positionAndShowCsDropdown(csPresetBtn, csPresetRow || csPresetBtn, 'preset', 'Color Scheme Presets');
  }

  function openCsBgEdgeModeMenu() {
    if (state.micState !== 'idle' || !csBgEdgeModeBtn || csBgEdgeModeBtn.disabled || !csPresetMenu || !drawer) return;
    const curScheme = normalizeColorScheme(state.colorScheme);
    if (!curScheme.override) return;
    if (isCsPresetMenuOpen() && csMenuMode === 'bgEdge') {
      closeCsPresetMenu();
      return;
    }
    closeCsPresetMenu();
    if (APP.ui && typeof APP.ui.closePopover === 'function') {
      APP.ui.closePopover();
    }

    const activeMode = normalizeColorSchemeBgEdgeMode(curScheme.bgEdgeMode, 'off');
    const modes = Array.isArray(COLOR_SCHEME_BG_EDGE_MODES) ? COLOR_SCHEME_BG_EDGE_MODES : [];
    const checkHtml = (ICONS && ICONS.mddCheck) || '';
    let html = '<div class="mdd-list">';
    modes.forEach((m) => {
      const isSel = activeMode === m.id;
      html += `
        <button class="model-opt${isSel ? ' selected' : ''}" type="button" role="option" aria-selected="${isSel}" data-cs-edge-mode-pick="${escapeHtml(m.id)}">
          <span>${escapeHtml(m.label)}</span>
          ${checkHtml}
        </button>`;
    });
    html += '</div>';
    csPresetMenu.innerHTML = html;

    csPresetMenu.querySelectorAll('[data-cs-edge-mode-pick]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const picked = normalizeColorSchemeBgEdgeMode(btn.dataset.csEdgeModePick, 'off');
        closeCsPresetMenu();
        const next = normalizeColorScheme(state.colorScheme);
        if (!next.override) return;
        next.bgEdgeMode = picked;
        applyColorScheme(next);
        syncColorSchemeUI();
        persistSettings(true);
      });
    });

    positionAndShowCsDropdown(csBgEdgeModeBtn, csBgEdgeModeCard || csBgEdgeModeBtn, 'bgEdge', 'Edge effect');
  }

  function openCsPresetCtxMenu(anchorEl, opts = null) {
    if (state.micState !== 'idle' || !anchorEl || !csPresetCtxMenu || !csPresetCtxBackdrop || !drawer) return;
    closeCsPresetMenu();
    if (APP.ui && typeof APP.ui.closePopover === 'function') {
      APP.ui.closePopover();
    }

    const cfgOpts = opts && typeof opts === 'object' ? opts : {};
    if (cfgOpts.fromHold) {
      csPresetLongPressPointerDown = true;
      csPresetCtxIgnoreBackdropUntil = Date.now() + 360;
    }

    const isOverride = Boolean(state.colorScheme && state.colorScheme.override);
    const activePreset = isOverride ? getActiveColorSchemePresetEntry() : null;
    const canModify = Boolean(activePreset);
    const canSave = Boolean(isOverride && activePreset);
    const saveIcon = (ICONS && ICONS.check) || '';
    const dupIcon = (ICONS && ICONS.copy) || '';
    const editIcon = (ICONS && ICONS.editPencil) || '';
    const trashIcon = (ICONS && ICONS.trash) || TRASH_ICON_SVG;
    const exportIcon = (ICONS && ICONS.share) || '';
    const importIcon = (ICONS && ICONS.import) || '';

    csPresetCtxMenu.innerHTML = `
      <button type="button" class="vp-ctx-item${canSave ? '' : ' is-disabled'}" role="menuitem" data-cs-ctx-action="save"${canSave ? '' : ' disabled aria-disabled="true"'}>
        <span>Save</span>
        <span class="vp-ctx-icon" aria-hidden="true">${saveIcon}</span>
      </button>
      <button type="button" class="vp-ctx-item" role="menuitem" data-cs-ctx-action="duplicate">
        <span>Duplicate</span>
        <span class="vp-ctx-icon" aria-hidden="true">${dupIcon}</span>
      </button>
      <button type="button" class="vp-ctx-item${canModify ? '' : ' is-disabled'}" role="menuitem" data-cs-ctx-action="rename"${canModify ? '' : ' disabled aria-disabled="true"'}>
        <span>Rename</span>
        <span class="vp-ctx-icon" aria-hidden="true">${editIcon}</span>
      </button>
      <button type="button" class="vp-ctx-item is-danger${canModify ? '' : ' is-disabled'}" role="menuitem" data-cs-ctx-action="delete"${canModify ? '' : ' disabled aria-disabled="true"'}>
        <span>Delete</span>
        <span class="vp-ctx-icon" aria-hidden="true">${trashIcon}</span>
      </button>
      <div class="ctx-divider" role="separator"></div>
      <button type="button" class="vp-ctx-item" role="menuitem" data-cs-ctx-action="export">
        <span>Export</span>
        <span class="vp-ctx-icon" aria-hidden="true">${exportIcon}</span>
      </button>
      <button type="button" class="vp-ctx-item" role="menuitem" data-cs-ctx-action="load">
        <span>Load from file</span>
        <span class="vp-ctx-icon" aria-hidden="true">${importIcon}</span>
      </button>
    `;

    csPresetCtxMenu.querySelectorAll('[data-cs-ctx-action]').forEach((itemBtn) => {
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (itemBtn.disabled) return;
        const action = itemBtn.dataset.csCtxAction;
        closeCsPresetCtxMenu();
        if (action === 'save') {
          updateActiveColorSchemePreset();
        } else if (action === 'duplicate') {
          duplicateCurrentColorSchemePreset();
        } else if (action === 'rename') {
          renameActiveColorSchemePreset();
        } else if (action === 'delete') {
          if (activePreset) deleteColorSchemePresetById(activePreset.id);
        } else if (action === 'export') {
          exportActiveColorSchemePreset();
        } else if (action === 'load') {
          if (csPresetFileInput) {
            csPresetFileInput.value = '';
            csPresetFileInput.click();
          }
        }
      });
    });

    const drawerRect = drawer.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();
    const menuW = csPresetCtxMenu.offsetWidth || 224;
    const menuH = csPresetCtxMenu.scrollHeight || csPresetCtxMenu.offsetHeight || 152;
    const gap = 8;
    const topSafe = 16;
    const bottomSafe = 16;

    const spaceBelow = drawerRect.bottom - rect.bottom - bottomSafe - gap;
    const spaceAbove = rect.top - drawerRect.top - topSafe - gap;
    const openAbove = spaceBelow < menuH && spaceAbove > spaceBelow;

    let topPx;
    if (openAbove) {
      topPx = Math.max(topSafe, Math.round(rect.top - drawerRect.top - menuH - gap));
      csPresetCtxMenu.style.transformOrigin = 'bottom center';
    } else {
      const maxTop = Math.max(topSafe, Math.round(drawerRect.height - menuH - bottomSafe));
      topPx = Math.min(maxTop, Math.max(topSafe, Math.round(rect.bottom - drawerRect.top + gap)));
      csPresetCtxMenu.style.transformOrigin = 'top center';
    }

    const anchorCenterX = (rect.left - drawerRect.left) + (rect.width / 2);
    const rawLeft = rect.width <= 64
      ? ((rect.right - drawerRect.left) - menuW)
      : (anchorCenterX - menuW / 2);
    const leftPx = Math.max(12, Math.min(Math.round(rawLeft), Math.round(drawerRect.width - menuW - 12)));

    csPresetCtxMenu.style.top = `${topPx}px`;
    csPresetCtxMenu.style.left = `${leftPx}px`;

    csPresetCtxAnchorEl = anchorEl;
    anchorEl.classList.add('ctx-active');
    csPresetCtxBackdrop.classList.add('visible');
    csPresetCtxBackdrop.setAttribute('aria-hidden', 'false');
    csPresetCtxMenu.classList.add('open');
    csPresetCtxMenu.setAttribute('aria-hidden', 'false');
  }

  function syncDrawerSettingsUI() {
    if (orKeyInput && orKeyInput !== document.activeElement && orKeyInput.value !== (state.apiKeys.openrouter || '')) {
      orKeyInput.value = state.apiKeys.openrouter || '';
    }
    if (customUrlInput && customUrlInput.value !== state.apiKeys.customUrl) {
      customUrlInput.value = state.apiKeys.customUrl || '';
    }
    if (elevenKeyInput && elevenKeyInput.value !== state.apiKeys.elevenlabs) {
      elevenKeyInput.value = state.apiKeys.elevenlabs || '';
    }
    loadCustomProviderKeys();
    syncGlobalSelfHostUI();
    syncWebSearchUI();
    syncMicSttUI();
    syncPrivacyUI();
    syncMediaHeaderUI();
    syncBackupUI();
    syncColorSchemeUI();
    syncErrorLogUI();
    syncDevToolsUI();
  }

  function formatErrorLogLine(entry) {
    if (!entry || !entry.message) return '';
    const d = new Date(Number(entry.ts) || Date.now());
    const pad2 = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    const src = entry.source || 'App';
    const det = entry.detail ? ` | ${entry.detail}` : '';
    return `[${stamp}] [${src}] ${entry.message}${det}`;
  }

  function syncErrorLogUI() {
    const list = Array.isArray(state.errorLog) ? state.errorLog : [];
    const maxEntries = Number(ERROR_LOG_MAX_ENTRIES) || 80;
    const count = list.length;
    const dis = count === 0 || state.micState !== 'idle';

    if (errorLogBtnVal) {
      errorLogBtnVal.textContent = String(count);
    }
    if (errorLogMeta) {
      errorLogMeta.textContent = `${count} / ${maxEntries} ${count === 1 ? 'entry' : 'entries'}`;
    }
    if (errorLogOutput) {
      const nextText = count > 0
        ? list.slice().reverse().map(formatErrorLogLine).filter(Boolean).join('\n')
        : '';
      if (errorLogOutput.value !== nextText) {
        errorLogOutput.value = nextText;
      }
    }
    [errorLogSaveBtn, errorLogClearBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = dis;
      if (dis) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
  }

  function exportErrorLogTxtFile() {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.errorLog) ? state.errorLog : [];
    if (list.length === 0) return;

    const text = typeof formatErrorLogText === 'function'
      ? formatErrorLogText()
      : list.map(formatErrorLogLine).filter(Boolean).join('\n') + '\n';
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const filename = `bossbucket-errors-${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}.txt`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });

    const ua = navigator.userAgent || '';
    const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isMobileTouch && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const fileObj = new File([blob], filename, { type: 'text/plain' });
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [fileObj] })) {
          navigator.share({ files: [fileObj] }).catch(() => {});
          return;
        }
      } catch (_) {}
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 4000);
    showToast('Error log saved');
  }

  function syncDevToolsUI() {
    const on = Boolean(state.devShowChatPropsBtn);
    if (devShowChatPropsToggle) {
      devShowChatPropsToggle.setAttribute('aria-checked', String(on));
      const pill = devShowChatPropsToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', on);
    }
    if (devShowChatPropsVal) {
      devShowChatPropsVal.textContent = on ? 'On' : 'Off';
    }
    const demoOn = (APP.ui && typeof APP.ui.isDemoTouchEnabled === 'function')
      ? Boolean(APP.ui.isDemoTouchEnabled())
      : Boolean(state.devDemoTouch);
    if (devDemoTouchToggle) {
      devDemoTouchToggle.setAttribute('aria-checked', String(demoOn));
      const pill = devDemoTouchToggle.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', demoOn);
    }
    if (devDemoTouchVal) {
      devDemoTouchVal.textContent = demoOn ? 'On' : 'Off';
    }
  }

  function handleOrKeyChange(immediateFetch = false) {
    const val = sanitizeApiKey(orKeyInput.value || '');
    state.apiKeys.openrouter = val;
    if (immediateFetch && orKeyInput.value !== val) {
      orKeyInput.value = val;
    }
    syncWebSearchUI();
    persistSettings(immediateFetch);

    clearTimeout(keyReloadTimer);
    if (val === lastFetchedOrKey) return;

    const triggerFetch = () => {
      lastFetchedOrKey = state.apiKeys.openrouter;
      APP.chat.fetchModels(false);
      APP.chat.fetchBalance(false);
      APP.tts.fetchModels();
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
      APP.tts.fetchElevenVoices();
    });
    elevenKeyInput.addEventListener('blur', () => {
      state.apiKeys.elevenlabs = (elevenKeyInput.value || '').trim();
      persistSettings(true);
      APP.tts.fetchElevenVoices();
    });
  }

  function openDrawer() {
    if (state.micState !== 'idle') return;
    APP.ui.closePopover();
    APP.ui.setBottomPanel(null);
    if (APP.history && typeof APP.history.isOpen === 'function' && APP.history.isOpen()) {
      APP.history.close();
    }
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();
    clearMediaSelection({ silent: true });

    document.body.classList.add('drawer-open');
    if (drawer) {
      drawer.classList.add('open');
      drawer.setAttribute('aria-hidden', 'false');
    }

    syncDrawerSettingsUI();
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) {
      renderStatsPanelContent();
      APP.chat.fetchBalance(false);
      startStatsTickTimer();
    }
    if (state.mediaAccordionOpen) {
      renderMediaManagerList();
    }
    if (state.backupAccordionOpen) {
      renderBackupStatsPanel();
    }
    if (typeof loadErrorLog === 'function') {
      loadErrorLog().then(() => syncErrorLogUI()).catch(() => {});
    }
    syncDrawerFabCluster({ silent: true });
    if (drawerPanelScroll) {
      void drawerPanelScroll.scrollHeight;
    }
  }

  function closeDrawer() {
    closeCsPresetMenu();
    stopHandsFreeButtonDetect(true);
    stopStatsTickTimer();
    clearMediaSelection({ silent: true });
    if (APP.ui && typeof APP.ui.closePopover === 'function') {
      APP.ui.closePopover();
    }
    if (drawer) {
      drawer.classList.remove('open');
      drawer.setAttribute('aria-hidden', 'true');
    }
    const historyStillOpen = Boolean(APP.history && typeof APP.history.isOpen === 'function' && APP.history.isOpen());
    if (!historyStillOpen) {
      document.body.classList.remove('drawer-open');
      if (APP.feed && typeof APP.feed.wakeCompositor === 'function') {
        APP.feed.wakeCompositor();
      }
    }
  }

  if (menuBtn) menuBtn.addEventListener('click', openDrawer);
  if (closeDrawerBtn) {
    closeDrawerBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      if (selectedMediaIds.size > 0 || drawerFabExpanded) {
        clearMediaSelection();
        return;
      }
      closeDrawer();
    });
  }

  if (drawerFabDeleteMediaBtn) {
    drawerFabDeleteMediaBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmAndDeleteSelectedMedia();
    });
  }

  if (drawerFabSelectAllBtn) {
    drawerFabSelectAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      const visible = getVisibleMediaItems();
      const allSelected = visible.length > 0 && visible.every((it) => selectedMediaIds.has(it.mediaId));
      applyMediaSelectPreset(allSelected ? 'clear' : 'all');
    });
  }

  if (mediaAccordionBtn && mediaAccordionCollapse) {
    mediaAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = mediaAccordionBtn.classList.toggle('open');
      mediaAccordionCollapse.classList.toggle('open', isOpen);
      mediaAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.mediaAccordionOpen = isOpen;
      if (isOpen) {
        renderMediaManagerList();
      } else {
        clearMediaSelection();
      }
    });
  }

  [mediaTabMediaBtn, mediaTabDocsBtn].forEach((tabBtn) => {
    if (!tabBtn) return;
    tabBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const nextTab = tabBtn.dataset.mediaTab === 'docs' ? 'docs' : 'media';
      if (nextTab === mediaActiveTab) return;
      mediaActiveTab = nextTab;
      clearMediaSelection({ silent: true });
      renderMediaManagerList();
    });
  });

  if (mediaSelClearBtn) {
    mediaSelClearBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      clearMediaSelection();
    });
  }

  if (quickStartAccordionBtn && quickStartAccordionCollapse) {
    quickStartAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = quickStartAccordionBtn.classList.toggle('open');
      quickStartAccordionCollapse.classList.toggle('open', isOpen);
      quickStartAccordionBtn.setAttribute('aria-expanded', String(isOpen));
    });
  }

  if (drawerAdvancedAccordionBtn && drawerAdvancedAccordionCollapse) {
    drawerAdvancedAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = drawerAdvancedAccordionBtn.classList.toggle('open');
      drawerAdvancedAccordionCollapse.classList.toggle('open', isOpen);
      drawerAdvancedAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      drawerAdvancedOpen = isOpen;
      if (isOpen) {
        if (state.mediaAccordionOpen) renderMediaManagerList();
        if (state.backupAccordionOpen) renderBackupStatsPanel();
        syncDrawerFabCluster();
      } else {
        stopHandsFreeButtonDetect(true);
        clearMediaSelection();
      }
    });
  }

  if (apiAccordionBtn && apiAccordionCollapse) {
    apiAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = apiAccordionBtn.classList.toggle('open');
      apiAccordionCollapse.classList.toggle('open', isOpen);
      apiAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) {
        loadCustomProviderKeys();
      }
    });
  }

  if (balanceAccordionBtn && balanceAccordionCollapse) {
    balanceAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = balanceAccordionBtn.classList.toggle('open');
      balanceAccordionCollapse.classList.toggle('open', isOpen);
      balanceAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.balanceAccordionOpen = isOpen;
      if (isOpen) {
        renderStatsPanelContent();
        APP.chat.fetchBalance(false);
        startStatsTickTimer();
      } else {
        stopStatsTickTimer();
      }
    });
  }

  if (micAccordionBtn && micAccordionCollapse) {
    micAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = micAccordionBtn.classList.toggle('open');
      micAccordionCollapse.classList.toggle('open', isOpen);
      micAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.micAccordionOpen = isOpen;
      if (isOpen) {
        syncMicSttUI();
      }
    });
  }

  if (micAutoSendPauseInput) {
    micAutoSendPauseInput.addEventListener('input', () => {
      const digits = micAutoSendPauseInput.value.replace(/[^\d]/g, '').slice(0, 3);
      if (micAutoSendPauseInput.value !== digits) micAutoSendPauseInput.value = digits;
      if (digits) {
        const num = Number(digits);
        if (num >= 2 && num <= 120) {
          state.handsFreePauseSec = num;
          persistSettings(false);
        }
      }
    });

    const commitAutoSendPause = () => {
      const clamped = clampHandsFreePauseSec(micAutoSendPauseInput.value);
      state.handsFreePauseSec = clamped;
      micAutoSendPauseInput.value = String(clamped);
      persistSettings(true);
    };

    micAutoSendPauseInput.addEventListener('change', commitAutoSendPause);
    micAutoSendPauseInput.addEventListener('blur', commitAutoSendPause);
  }

  if (micSensitivitySlider) {
    const applyMicSensitivity = (rawVal, immediatePersist) => {
      const nextVal = typeof clampMicSensitivity === 'function'
        ? clampMicSensitivity(rawVal)
        : 50;
      state.micSensitivity = nextVal;
      if (Number(micSensitivitySlider.value) !== nextVal) {
        micSensitivitySlider.value = String(nextVal);
      }
      if (micSensitivityVal) {
        micSensitivityVal.textContent = typeof getMicSensitivityLabel === 'function'
          ? getMicSensitivityLabel(nextVal)
          : `${nextVal}%`;
      }
      persistSettings(Boolean(immediatePersist));
    };
    const sensHead = micSensitivityBlock ? micSensitivityBlock.querySelector('.section-label') : null;
    const isSensResetLocked = attachDrawerDoubleTapReset(micSensitivitySlider, sensHead, () => {
      applyMicSensitivity(MIC_SENSITIVITY_DEFAULT !== undefined ? MIC_SENSITIVITY_DEFAULT : 50, true);
    });
    micSensitivitySlider.addEventListener('input', () => {
      if (state.micState !== 'idle' || isSensResetLocked()) return;
      applyMicSensitivity(micSensitivitySlider.value, false);
    });
    micSensitivitySlider.addEventListener('change', () => {
      if (state.micState !== 'idle' || isSensResetLocked()) return;
      applyMicSensitivity(micSensitivitySlider.value, true);
    });
  }

  if (privacyAccordionBtn && privacyAccordionCollapse) {
    privacyAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = privacyAccordionBtn.classList.toggle('open');
      privacyAccordionCollapse.classList.toggle('open', isOpen);
      privacyAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.privacyAccordionOpen = isOpen;
      if (isOpen) {
        syncPrivacyUI();
      }
    });
  }

  if (privacyHistoryAccessToggle) {
    privacyHistoryAccessToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.globalHistoryAccess = !(state.globalHistoryAccess !== false);
      persistSettings(true);
      syncPrivacyUI();
    });
  }

  if (backupAccordionBtn && backupAccordionCollapse) {
    backupAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = backupAccordionBtn.classList.toggle('open');
      backupAccordionCollapse.classList.toggle('open', isOpen);
      backupAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.backupAccordionOpen = isOpen;
      if (isOpen) {
        syncBackupUI();
        renderBackupStatsPanel();
      }
    });
  }

  if (backupAutoToggle) {
    backupAutoToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.autoBackupEnabled = !Boolean(state.autoBackupEnabled);
      persistSettings(true);
      syncBackupUI();
      if (state.autoBackupEnabled && APP.backup && typeof APP.backup.maybeRunAutoBackup === 'function') {
        APP.backup.maybeRunAutoBackup();
      }
    });
  }

  if (backupIntervalBtn) {
    backupIntervalBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      if (!APP.modal || typeof APP.modal.openDurationPicker !== 'function') return;
      const pickedMin = await APP.modal.openDurationPicker({
        title: 'Backup Interval',
        value: clampAutoBackupIntervalMin(state.autoBackupIntervalMin),
        maxDays: 14,
        minMinutes: 5
      });
      if (typeof pickedMin !== 'number' || !Number.isFinite(pickedMin)) return;
      state.autoBackupIntervalMin = clampAutoBackupIntervalMin(pickedMin);
      persistSettings(true);
      syncBackupUI();
      if (state.autoBackupEnabled && APP.backup && typeof APP.backup.maybeRunAutoBackup === 'function') {
        APP.backup.maybeRunAutoBackup();
      }
    });
  }

  if (backupMaxFilesInput) {
    backupMaxFilesInput.addEventListener('input', () => {
      const digits = backupMaxFilesInput.value.replace(/[^\d]/g, '').slice(0, 2);
      if (backupMaxFilesInput.value !== digits) backupMaxFilesInput.value = digits;
      if (digits) {
        state.autoBackupMaxFiles = clampAutoBackupMaxFiles(Number(digits));
        persistSettings(false);
      }
    });

    const commitMaxFiles = () => {
      const clamped = clampAutoBackupMaxFiles(backupMaxFilesInput.value);
      state.autoBackupMaxFiles = clamped;
      backupMaxFilesInput.value = String(clamped);
      persistSettings(true);
      if (APP.backup && typeof APP.backup.pruneSnapshotsToLimit === 'function') {
        APP.backup.pruneSnapshotsToLimit(clamped);
      }
    };

    backupMaxFilesInput.addEventListener('change', commitMaxFiles);
    backupMaxFilesInput.addEventListener('blur', commitMaxFiles);
  }

  if (backupIncludeKeysToggle) {
    backupIncludeKeysToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.backupIncludeApiKeys = !(state.backupIncludeApiKeys !== false);
      persistSettings(true);
      syncBackupUI();
      if (state.backupAccordionOpen) {
        renderBackupStatsPanel();
      }
    });
  }

  if (backupFileInput) {
    backupFileInput.addEventListener('change', () => {
      const file = backupFileInput.files && backupFileInput.files[0];
      backupFileInput.value = '';
      if (!file) return;
      if (APP.backup && typeof APP.backup.restoreFromFile === 'function') {
        APP.backup.restoreFromFile(file);
      }
    });
  }

  if (backupCreateBtn) {
    backupCreateBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      if (!APP.backup || typeof APP.backup.createManualBackupFile !== 'function') return;
      if (APP.backup.isBusy && APP.backup.isBusy()) return;

      const prevLabel = backupCreateBtn.textContent;
      backupCreateBtn.disabled = true;
      backupCreateBtn.textContent = 'Creating Backup…';
      try {
        await APP.backup.createManualBackupFile();
      } finally {
        backupCreateBtn.disabled = false;
        backupCreateBtn.textContent = prevLabel;
      }
    });
  }


  if (colorSchemeAccordionBtn && colorSchemeAccordionCollapse) {
    colorSchemeAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = colorSchemeAccordionBtn.classList.toggle('open');
      colorSchemeAccordionCollapse.classList.toggle('open', isOpen);
      colorSchemeAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.colorSchemeAccordionOpen = isOpen;
      if (isOpen) {
        syncColorSchemeUI();
      }
    });
  }

  if (colorSchemeOverrideToggle) {
    colorSchemeOverrideToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const activePreset = getActiveColorSchemePresetEntry();
      const next = normalizeColorScheme(state.colorScheme);
      if (next.override && activePreset) {
        next.override = false;
        applyColorScheme(next);
        syncColorSchemeUI();
        persistSettings(true);
        return;
      }
      if (activePreset) {
        next.override = true;
        applyColorScheme(next);
        syncColorSchemeUI();
        persistSettings(true);
        return;
      }
      const savedList = normalizeColorSchemePresets(state.colorSchemePresets);
      if (savedList.length > 0) {
        applyColorSchemePresetById(savedList[0].id);
      } else {
        duplicateCurrentColorSchemePreset();
      }
    });
  }

  const bindColorSchemeAxisSlider = (sliderEl, blockEl, axisKey, clampFn = clampColorSchemeAxis) => {
    if (!sliderEl) return;
    const headEl = blockEl ? blockEl.querySelector('.section-label') : null;
    const applyAxis = (rawVal, immediate) => {
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next[axisKey] = clampFn(rawVal);
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(Boolean(immediate));
    };
    const isResetLocked = attachDrawerDoubleTapReset(sliderEl, headEl, () => {
      applyAxis(COLOR_SCHEME_DEFAULTS[axisKey], true);
    });
    sliderEl.addEventListener('input', () => {
      if (state.micState !== 'idle' || isResetLocked()) return;
      applyAxis(sliderEl.value, false);
    });
    sliderEl.addEventListener('change', () => {
      if (state.micState !== 'idle' || isResetLocked()) return;
      applyAxis(sliderEl.value, true);
    });
  };

  bindColorSchemeAxisSlider(csWarmthSlider, csWarmthBlock, 'warmth');
  bindColorSchemeAxisSlider(csTintSlider, csTintBlock, 'tint');
  bindColorSchemeAxisSlider(csRimWidthSlider, csRimWidthBlock, 'rimWidth', clampColorSchemeRimWidth);
  bindColorSchemeAxisSlider(csRimGammaSlider, csRimGammaBlock, 'rimGamma');
  bindColorSchemeAxisSlider(csRimBrightnessSlider, csRimBrightnessBlock, 'rimBrightness');
  bindColorSchemeAxisSlider(csGlassWidthSlider, csGlassWidthBlock, 'glassWidth', clampColorSchemeRimWidth);
  bindColorSchemeAxisSlider(csGlassHighlightSlider, csGlassHighlightBlock, 'glassHighlight');
  bindColorSchemeAxisSlider(csGlassBaseEdgeSlider, csGlassBaseEdgeBlock, 'glassBaseEdge');
  bindColorSchemeAxisSlider(csGlassSpreadSlider, csGlassSpreadBlock, 'glassSpread');
  bindColorSchemeAxisSlider(csGlassInnerGlowSlider, csGlassInnerGlowBlock, 'glassInnerGlow', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgGlassWidthSlider, csBgGlassWidthBlock, 'bgGlassWidth', clampColorSchemeRimWidth);
  bindColorSchemeAxisSlider(csBgGlassHighlightSlider, csBgGlassHighlightBlock, 'bgGlassHighlight');
  bindColorSchemeAxisSlider(csBgGlassBaseEdgeSlider, csBgGlassBaseEdgeBlock, 'bgGlassBaseEdge');
  bindColorSchemeAxisSlider(csBgGlassSpreadSlider, csBgGlassSpreadBlock, 'bgGlassSpread');
  bindColorSchemeAxisSlider(csBgGlassInnerGlowSlider, csBgGlassInnerGlowBlock, 'bgGlassInnerGlow', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgGlassOpacitySlider, csBgGlassOpacityBlock, 'bgGlassOpacity', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgEdgeFeatherSlider, csBgEdgeFeatherBlock, 'bgEdgeFeather', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgEdgeVignetteSlider, csBgEdgeVignetteBlock, 'bgEdgeVignette', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgEdgeHairlineSlider, csBgEdgeHairlineBlock, 'bgEdgeHairline', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csBgEdgeOpacitySlider, csBgEdgeOpacityBlock, 'bgEdgeOpacity', clampColorSchemePercent);
  bindColorSchemeAxisSlider(csChatTextBrightSlider, csChatTextBrightBlock, 'chatTextBright');
  bindColorSchemeAxisSlider(csHistoryTitleBrightSlider, csHistoryTitleBrightBlock, 'historyTitleBright');
  bindColorSchemeAxisSlider(csHeaderIconBrightSlider, csHeaderIconBrightBlock, 'headerIconBright');
  bindColorSchemeAxisSlider(csFolderIconBrightSlider, csFolderIconBrightBlock, 'folderIconBright');
  bindColorSchemeAxisSlider(csBrandLogoBrightSlider, csBrandLogoBrightBlock, 'brandLogoBright');
  bindColorSchemeAxisSlider(csAccordionBrightSlider, csAccordionBrightBlock, 'accordionBright');

  if (csPresetBtn) {
    let csHoldTimer = null;
    let csActivePtrId = null;
    let csStartX = 0;
    let csStartY = 0;
    let csLongPressFired = false;

    const clearCsHold = () => {
      if (csHoldTimer) {
        clearTimeout(csHoldTimer);
        csHoldTimer = null;
      }
    };

    const endCsPtr = () => {
      clearCsHold();
      csActivePtrId = null;
      if (csPresetLongPressPointerDown) {
        csPresetLongPressPointerDown = false;
        csPresetCtxIgnoreBackdropUntil = Date.now() + 260;
      }
      if (csLongPressFired) {
        csPresetSuppressClickUntil = Date.now() + 450;
      }
    };

    csPresetBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle' || csPresetBtn.disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearCsHold();
      csActivePtrId = e.pointerId;
      csStartX = e.clientX;
      csStartY = e.clientY;
      csLongPressFired = false;
      csPresetLongPressPointerDown = false;
      csPresetSuppressClickUntil = 0;
      csHoldTimer = setTimeout(() => {
        csHoldTimer = null;
        if (csActivePtrId === null || state.micState !== 'idle') return;
        csLongPressFired = true;
        csPresetSuppressClickUntil = Date.now() + 1200;
        clearWindowSelection();
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
        openCsPresetCtxMenu(csPresetBtn, { fromHold: true });
      }, 450);
    }, { passive: true });

    csPresetBtn.addEventListener('pointermove', (e) => {
      if (csActivePtrId === null || e.pointerId !== csActivePtrId || !csHoldTimer) return;
      if (Math.hypot(e.clientX - csStartX, e.clientY - csStartY) > 10) {
        clearCsHold();
        csActivePtrId = null;
      }
    }, { passive: true });

    csPresetBtn.addEventListener('pointerup', (e) => {
      if (csActivePtrId !== null && e.pointerId !== csActivePtrId) return;
      endCsPtr();
    }, { passive: true });

    csPresetBtn.addEventListener('pointercancel', (e) => {
      if (csActivePtrId !== null && e.pointerId !== csActivePtrId) return;
      endCsPtr();
    }, { passive: true });

    csPresetBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && csHoldTimer) {
        clearCsHold();
        csActivePtrId = null;
      }
    }, { passive: true });

    window.addEventListener('pointerup', () => {
      if (csActivePtrId !== null || csPresetLongPressPointerDown) endCsPtr();
    }, { passive: true });

    window.addEventListener('pointercancel', () => {
      if (csActivePtrId !== null || csPresetLongPressPointerDown) endCsPtr();
    }, { passive: true });

    if (drawerPanelScroll) {
      drawerPanelScroll.addEventListener('scroll', () => {
        if (csHoldTimer) {
          clearCsHold();
          csActivePtrId = null;
        }
      }, { passive: true });
    }

    csPresetBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    csPresetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (csLongPressFired || Date.now() < csPresetSuppressClickUntil) {
        csLongPressFired = false;
        csPresetSuppressClickUntil = 0;
        e.preventDefault();
        return;
      }
      if (state.micState !== 'idle' || csPresetBtn.disabled) return;
      openCsPresetMenu();
    });
  }

  if (csPresetMoreBtn) {
    csPresetMoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || csPresetMoreBtn.disabled) return;
      if (isCsPresetCtxMenuOpen() && csPresetCtxAnchorEl === csPresetMoreBtn) {
        closeCsPresetCtxMenu();
        return;
      }
      openCsPresetCtxMenu(csPresetMoreBtn);
    });
  }

  if (csPresetBackdrop) {
    csPresetBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeCsPresetMenu();
    });
  }

  if (csPresetCtxBackdrop) {
    csPresetCtxBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (csPresetLongPressPointerDown || Date.now() < csPresetCtxIgnoreBackdropUntil) return;
      closeCsPresetCtxMenu();
    });
    csPresetCtxBackdrop.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  if (csPresetCtxMenu) {
    csPresetCtxMenu.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  if (csPresetSaveBtn) {
    csPresetSaveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || csPresetSaveBtn.disabled) return;
      updateActiveColorSchemePreset();
    });
  }

  if (csPresetFileInput) {
    csPresetFileInput.addEventListener('change', () => {
      const f = csPresetFileInput.files && csPresetFileInput.files[0];
      csPresetFileInput.value = '';
      if (f) handleCsPresetFilePicked(f);
    });
  }

  Object.keys(CS_COLOR_FIELDS).forEach((kind) => {
    const f = CS_COLOR_FIELDS[kind];
    if (f.row) {
      f.row.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('.cs-color-clip-actions, .cs-color-pick-btn')) return;
        if (f.btn && f.btn.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openColorSchemeBgPicker(kind);
      });
    }
    if (f.btn) {
      f.btn.addEventListener('click', (e) => {
        if (f.btn.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openColorSchemeBgPicker(kind);
      });
    }
  });

  document.querySelectorAll('[data-cs-paste]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled) return;
      pasteColorSchemeFieldHex(btn.dataset.csPaste);
    });
  });

  document.querySelectorAll('[data-cs-copy]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled) return;
      copyColorSchemeFieldHex(btn.dataset.csCopy, btn);
    });
  });

  if (csComposerRimToggle) {
    csComposerRimToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csComposerRimToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.composerRim = !next.composerRim;
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csCollapsedEffectToggle) {
    csCollapsedEffectToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csCollapsedEffectToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.collapsedBtnEffect = !next.collapsedBtnEffect;
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csChatGradientToggle) {
    csChatGradientToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csChatGradientToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.chatGradient = !next.chatGradient;
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csRimEffectToggle) {
    csRimEffectToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csRimEffectToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.rimStyle = next.rimStyle === 'rim' ? 'none' : 'rim';
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csGlassEffectToggle) {
    csGlassEffectToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csGlassEffectToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.rimStyle = next.rimStyle === 'glass' ? 'none' : 'glass';
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csBgGlassEffectToggle) {
    csBgGlassEffectToggle.addEventListener('click', () => {
      if (state.micState !== 'idle' || csBgGlassEffectToggle.disabled) return;
      const next = normalizeColorScheme(state.colorScheme);
      if (!next.override) return;
      next.bgGlassEnabled = !next.bgGlassEnabled;
      applyColorScheme(next);
      syncColorSchemeUI();
      persistSettings(true);
    });
  }

  if (csBgEdgeModeBtn) {
    csBgEdgeModeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || csBgEdgeModeBtn.disabled) return;
      openCsBgEdgeModeMenu();
    });
  }

  if (csResetBtn) {
    csResetBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || csResetBtn.disabled) return;
      const activePreset = getActiveColorSchemePresetEntry();
      if (activePreset) {
        if (!areColorSchemesEqual(state.colorScheme, activePreset.scheme)) {
          const reverted = normalizeColorScheme(Object.assign({}, activePreset.scheme, { override: true }));
          applyColorScheme(reverted);
          syncColorSchemeUI();
          persistSettings(true);
          showToast(`Reset: ${activePreset.name}`);
          return;
        }
        const resetToDef = normalizeColorScheme(Object.assign({}, COLOR_SCHEME_DEFAULTS, { override: true }));
        applyColorScheme(resetToDef);
        syncColorSchemeUI();
        persistSettings(true);
        showToast('Reset to default values');
        return;
      }
      const resetScheme = normalizeColorScheme(Object.assign({}, COLOR_SCHEME_DEFAULTS, { override: true }));
      state.activeColorSchemePreset = 'default';
      applyColorScheme(resetScheme);
      syncColorSchemeUI();
      persistSettings(true);
      showToast('Color scheme reset');
    });
  }

  if (errorLogAccordionBtn && errorLogAccordionCollapse) {
    errorLogAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = errorLogAccordionBtn.classList.toggle('open');
      errorLogAccordionCollapse.classList.toggle('open', isOpen);
      errorLogAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.errorLogAccordionOpen = isOpen;
      if (isOpen) {
        if (typeof loadErrorLog === 'function') {
          loadErrorLog().then(() => syncErrorLogUI()).catch(() => syncErrorLogUI());
        } else {
          syncErrorLogUI();
        }
      }
    });
  }

  if (errorLogSaveBtn) {
    errorLogSaveBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || errorLogSaveBtn.disabled) return;
      exportErrorLogTxtFile();
    });
  }

  if (errorLogClearBtn) {
    errorLogClearBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || errorLogClearBtn.disabled) return;
      if (typeof clearErrorLog === 'function') clearErrorLog();
      syncErrorLogUI();
      showToast('Error log cleared');
    });
  }

  if (devToolsAccordionBtn && devToolsAccordionCollapse) {
    devToolsAccordionBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const isOpen = devToolsAccordionBtn.classList.toggle('open');
      devToolsAccordionCollapse.classList.toggle('open', isOpen);
      devToolsAccordionBtn.setAttribute('aria-expanded', String(isOpen));
      state.devToolsAccordionOpen = isOpen;
      if (isOpen) {
        syncDevToolsUI();
      }
    });
  }

  if (devShowChatPropsToggle) {
    devShowChatPropsToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      state.devShowChatPropsBtn = !Boolean(state.devShowChatPropsBtn);
      persistSettings(true);
      syncDevToolsUI();
      if (APP.history && typeof APP.history.syncPropsVisibility === 'function') {
        APP.history.syncPropsVisibility();
      }
    });
  }

  if (devDemoTouchToggle) {
    devDemoTouchToggle.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      const cur = (APP.ui && typeof APP.ui.isDemoTouchEnabled === 'function')
        ? Boolean(APP.ui.isDemoTouchEnabled())
        : Boolean(state.devDemoTouch);
      if (APP.ui && typeof APP.ui.setDemoTouchEnabled === 'function') {
        APP.ui.setDemoTouchEnabled(!cur, { persist: true });
      } else {
        state.devDemoTouch = !cur;
      }
      syncDevToolsUI();
    });
  }

  if (drawerVersionBadge) {
    let verTapCount = 0;
    let verLastTapTs = 0;
    drawerVersionBadge.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      const now = Date.now();
      if (now - verLastTapTs > 700) {
        verTapCount = 0;
      }
      verLastTapTs = now;
      verTapCount += 1;
      if (verTapCount >= 5) {
        verTapCount = 0;
        verLastTapTs = 0;
        const cur = (APP.ui && typeof APP.ui.isDemoTouchEnabled === 'function')
          ? Boolean(APP.ui.isDemoTouchEnabled())
          : Boolean(state.devDemoTouch);
        const next = !cur;
        if (APP.ui && typeof APP.ui.setDemoTouchEnabled === 'function') {
          APP.ui.setDemoTouchEnabled(next, { persist: true });
        } else {
          state.devDemoTouch = next;
        }
        syncDevToolsUI();
        try { if (navigator.vibrate) navigator.vibrate(14); } catch (_) {}
        showToast(next ? 'Demo Touch Indicator: On' : 'Demo Touch Indicator: Off');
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

  document.querySelectorAll('[data-paste-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      const targetId = btn.dataset.pasteTarget;
      const inp = targetId ? document.getElementById(targetId) : null;
      if (!inp) return;
      const pasted = await readClipboardKeyText();
      if (!pasted) return;
      const clean = sanitizeApiKey(pasted);
      if (!clean) {
        showToast('Clipboard has no valid API key');
        return;
      }
      inp.value = clean;
      if (inp === orKeyInput) {
        handleOrKeyChange(true);
      } else {
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      }
      showToast('API key pasted');
    });
  });

  bus.on('mic:starting', () => {
    closeCsPresetMenu();
    stopHandsFreeButtonDetect(true);
  });

  bus.on('balance:updated', () => {
    syncBalanceButtonUI();
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  bus.on('models:updated', () => {
    syncWebSearchUI();
    if (state.balanceAccordionOpen) renderStatsPanelContent();
  });

  bus.on('backups:updated', () => {
    syncBackupUI();
    if (state.backupAccordionOpen) renderBackupStatsPanel();
  });

  bus.on('media:changed', () => {
    syncMediaHeaderUI();
    if (state.mediaAccordionOpen) renderMediaManagerList();
    if (state.backupAccordionOpen) renderBackupStatsPanel();
  });

  bus.on('errorlog:updated', () => {
    syncErrorLogUI();
  });

  bus.on('demoTouch:changed', () => {
    syncDevToolsUI();
  });

  APP.drawer = {
    open: openDrawer,
    close: closeDrawer,
    isOpen: () => Boolean(drawer && drawer.classList.contains('open')),
    syncSettings: syncDrawerSettingsUI,
    syncBalanceBtn: syncBalanceButtonUI,
    syncWebSearch: syncWebSearchUI,
    syncMicStt: syncMicSttUI,
    startHandsFreeButtonDetect,
    syncPrivacy: syncPrivacyUI,
    handlePinModeSelect,
    syncBackup: syncBackupUI,
    syncColorScheme: syncColorSchemeUI,
    syncErrorLog: syncErrorLogUI,
    syncDevTools: syncDevToolsUI,
    renderStats: renderStatsPanelContent,
    renderBackupStats: renderBackupStatsPanel,
    renderMediaManager: renderMediaManagerList,
    getMediaSort: () => mediaSortMode,
    setMediaSort,
    getMediaSelectPresets,
    applyMediaSelectPreset,
    hasMediaSelection: () => selectedMediaIds.size > 0,
    clearMediaSelection,
    setLastFetchedOrKey: (k) => { lastFetchedOrKey = k || ''; }
  };
})(window.APP = window.APP || {});