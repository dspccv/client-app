(function (APP) {
  'use strict';

  const { state, dom, cfg, core } = APP;
  const ui = (APP._ui = APP._ui || {});
  const {
    appShell, audioDockBtn, autoTtsBtn,
    audioPanel, ttsSelectLabel, voiceSelectLabel,
    speedSlider, pitchSlider, speedVal, pitchVal,
    personaSelectBtn
  } = dom;
  const {
    TTS_MODELS, ICONS,
    TAG_PACK_REACTIVITY_OPTIONS, TAG_PACK_TRANSITION_OPTIONS,
    TAG_PACK_FX_RATE_OPTIONS, TAG_PACK_STAGES, DSP_PRESETS, DSP_EQ_BANDS
  } = cfg;
  const {
    persistSettings,
    getTtsProfile, inferBasePresetTtsId, inferPresetTtsId, getTtsTagMode, ttsModelSupportsTagPack, ttsModelSupportsPrompt,
    normalizeTagPack, parseStageTagsInput,
    clampTtsTemperature, clampTtsTopP, clampTtsTopK,
    normalizeTtsSeed, sanitizeApiKey, normalizeEndpointUrl, normalizeSelfHostUrl, detectCustomApiProvider, getProviderDisplayLabel, findGlobalKeyForProvider, getVoiceEndpointConfig,
    getTtsVendorIcon,
    clampDspMacroPercent, clampDspEqDb, normalizeDspPreset, generateVoiceId, normalizeVoicePreset,
    resolveVoicePresetKey, getPersonasLinkedToVoice, ensureVoicePresetsNormalized, isVoiceDraftDirty,
    showToast, escapeHtml, isEditableTarget, clearWindowSelection
  } = core;
  const {
    PERSONA_HOLD_MS, audioPanelScrollEl, audioPanelFabCluster,
    setFabClusterExpanded, triggerFabMainRecoil, getTopSafeInsetPx,
    syncFloatingPanelsPosition, updateScrollBottomBtn, setBottomPanel,
    isVoicePickerOpen, closeVoicePicker, getTtsEngineShortName, formatShortVoiceId,
    openConfirmDialog, toggleAccordion, attachDoubleTapReset, createAudioSliderBlock,
    closePopover
  } = ui;

  /* =========================================================================
     1A-2. OLED MINIMALIST VOICE LIST PICKER ADAPTER (delegates to APP.spinner)
     - Short tap on #audioDockBtn -> Minimalist OLED Voice List via APP.spinner
     - Press-and-hold on #audioDockBtn -> Full-screen #audioPanel
     - Tap 3-dot button or press-and-hold any row -> #audioPanel
     - Header action buttons: Copy & Paste voice settings via clipboard
     ========================================================================= */
  const VOICE_CLIPBOARD_MARKER = 'bossbucket_voice_preset_v1';

  const VOICE_SORT_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<line x1="4" y1="7" x2="20" y2="7"></line>' +
      '<line x1="4" y1="12" x2="15" y2="12"></line>' +
      '<line x1="4" y1="17" x2="10" y2="17"></line>' +
    '</svg>';

  let voiceSortNextDesc = false;

  function sortVoicePresetsAlphabetically() {
    if (state.micState !== 'idle') return;
    ensureVoicePresetsNormalized(state.voicePresets);
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    if (keys.length <= 1) return;

    const desc = voiceSortNextDesc;
    voiceSortNextDesc = !voiceSortNextDesc;

    const sortedKeys = keys.slice().sort((a, b) => {
      const nameA = getPresetDisplayName(a);
      const nameB = getPresetDisplayName(b);
      const cmp = nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return desc ? -cmp : cmp;
      return desc ? b.localeCompare(a) : a.localeCompare(b);
    });

    const reordered = {};
    for (let i = 0; i < sortedKeys.length; i++) {
      reordered[sortedKeys[i]] = presets[sortedKeys[i]];
    }
    state.voicePresets = reordered;
    refreshVoicePickerIfOpen();
    persistSettings(true);
    showToast(desc ? 'Sorted Z–A' : 'Sorted A–Z');
  }

  async function writeTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  async function copyVoicePresetSettingsToClipboard(targetKey) {
    if (state.micState !== 'idle') return;
    const key = (targetKey && state.voicePresets && state.voicePresets[targetKey])
      ? targetKey
      : state.activeVoicePreset;
    const saved = key && state.voicePresets ? state.voicePresets[key] : null;
    if (!saved) {
      showToast('Voice preset not found');
      return;
    }

    const useLiveDraft = key === state.activeVoicePreset && state.voiceDraft && typeof state.voiceDraft === 'object';
    const sourceObj = useLiveDraft
      ? Object.assign({}, state.voiceDraft, { ttsId: state.ttsId })
      : Object.assign({}, saved, { ttsId: inferPresetTtsId(saved, state.ttsId) });
    const presetData = normalizeVoicePreset(sourceObj, saved);
    presetData.ttsId = inferPresetTtsId(presetData, state.ttsId);
    if (presetData.customModelEnabled) {
      if (presetData.selfHostEnabled && presetData.selfHostVoice) presetData.voice = presetData.selfHostVoice;
      else if (presetData.customApiEnabled && presetData.customApiVoice) presetData.voice = presetData.customApiVoice;
    }
    presetData.name = getPresetDisplayName(key);
    delete presetData.id;
    delete presetData.customModelEnabled;
    delete presetData.customApiEnabled;
    delete presetData.customApiUrl;
    delete presetData.customApiKey;
    delete presetData.customApiModel;
    delete presetData.customApiVoice;
    delete presetData.selfHostEnabled;
    delete presetData.selfHostUrl;
    delete presetData.selfHostApiKey;
    delete presetData.selfHostModel;
    delete presetData.selfHostVoice;
    const hadSamples = Array.isArray(presetData.samples) && presetData.samples.length > 0;
    delete presetData.samples;

    const payload = {
      type: VOICE_CLIPBOARD_MARKER,
      version: 1,
      preset: presetData
    };
    const ok = await writeTextToClipboard(JSON.stringify(payload, null, 2));
    if (ok) {
      showToast(hadSamples ? `Copied: ${getPresetDisplayName(key)} (without audio samples)` : `Copied: ${getPresetDisplayName(key)}`);
    } else {
      showToast('Clipboard copy failed');
    }
  }

  async function pasteVoicePresetSettingsFromClipboard(opts = null) {
    if (state.micState !== 'idle') return;
    const o = opts && typeof opts === 'object' ? opts : {};

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      showToast('Clipboard access unavailable');
      return;
    }

    let rawText = '';
    try {
      rawText = await navigator.clipboard.readText();
    } catch (_) {
      showToast('Clipboard access denied');
      return;
    }

    const trimmed = String(rawText || '').trim();
    if (!trimmed) {
      showToast('Clipboard is empty');
      return;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      showToast('Invalid voice settings in clipboard');
      return;
    }

    let incoming = null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (parsed.type === VOICE_CLIPBOARD_MARKER && parsed.preset && typeof parsed.preset === 'object' && !Array.isArray(parsed.preset)) {
        incoming = parsed.preset;
      } else if (
        'ttsId' in parsed || 'voice' in parsed || 'voiceId' in parsed ||
        'speed' in parsed || 'pitch' in parsed || 'dspFilter' in parsed ||
        'tagPack' in parsed || 'dspPreset' in parsed || 'dspWeight' in parsed || 'dspDeEss' in parsed || 'dspBreath' in parsed || 'dspEqBody' in parsed
      ) {
        incoming = parsed;
      }
    }

    if (!incoming) {
      showToast('Invalid voice settings in clipboard');
      return;
    }

    const safeIncoming = Object.assign({}, incoming);
    delete safeIncoming.customModelEnabled;
    delete safeIncoming.customApiEnabled;
    delete safeIncoming.customApiUrl;
    delete safeIncoming.customApiKey;
    delete safeIncoming.customApiModel;
    delete safeIncoming.customApiVoice;
    delete safeIncoming.selfHostEnabled;
    delete safeIncoming.selfHostUrl;
    delete safeIncoming.selfHostApiKey;
    delete safeIncoming.selfHostModel;
    delete safeIncoming.selfHostVoice;

    const pastedName = (typeof safeIncoming.name === 'string' && safeIncoming.name.trim())
      ? safeIncoming.name.trim().slice(0, 32)
      : 'Voice';
    const newVoiceId = generateVoiceId();
    const resolvedTtsId = inferPresetTtsId(safeIncoming, state.ttsId);
    const normalized = normalizeVoicePreset(
      Object.assign({}, safeIncoming, { id: newVoiceId, name: pastedName, ttsId: resolvedTtsId })
    );
    normalized.ttsId = resolvedTtsId;

    state.voicePresets[newVoiceId] = normalized;
    selectVoicePresetByKey(newVoiceId, { source: 'manual' });
    if (o.linkToPersonaDraft && state.personaDraft && typeof state.personaDraft === 'object') {
      state.personaDraft.linkedVoice = normalized.id;
    }
    if (ui.syncPersonaUI) ui.syncPersonaUI();
    refreshVoicePickerIfOpen();
    persistSettings(true);
    showToast(`Added voice: ${pastedName}`);
  }

  function buildVoiceLinkedBadgeText(voiceKey) {
    const linked = getPersonasLinkedToVoice(voiceKey);
    if (!linked || linked.length === 0) return null;
    const first = linked[0];
    const pName = ui.getPersonaDisplayName(first.index);
    const extra = linked.length > 1 ? ` +${linked.length - 1}` : '';
    // Check whether another persona shares the same UI label so we can show a mini avatar disambiguator
    const allPersonas = Array.isArray(state.personas) ? state.personas : [];
    const nameLower = pName.toLowerCase();
    let dupCount = 0;
    for (let i = 0; i < allPersonas.length; i++) {
      if (ui.getPersonaDisplayName(i).toLowerCase() === nameLower) dupCount += 1;
    }
    const avatarUrl = (dupCount > 1 && first.persona && first.persona.avatar && first.persona.avatar.dataUrl)
      ? first.persona.avatar.dataUrl
      : '';
    return { text: `${pName}${extra}`, avatarUrl };
  }

  function buildVoicePickerSubHtml(vp) {
    if (!vp || typeof vp !== 'object') return '';
    const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
    const prof = getTtsProfile(effectiveTtsId);
    const engineName = getTtsEngineShortName(effectiveTtsId);
    const isCustomOverride = Boolean(vp.customModelEnabled && (vp.selfHostEnabled || vp.customApiEnabled));
    const ep = isCustomOverride && typeof getVoiceEndpointConfig === 'function' ? getVoiceEndpointConfig(vp) : null;
    const isNonOrOverride = Boolean(ep && !ep.isOpenRouter);

    if (isNonOrOverride) {
      const customVoice = String(vp.selfHostEnabled ? (vp.selfHostVoice || '') : (vp.customApiVoice || '')).trim();
      const headLbl = vp.selfHostEnabled
        ? (vp.selfHostModel && vp.selfHostModel.trim() ? `Self-Host · ${vp.selfHostModel.trim()}` : 'Self-Host')
        : (engineName && engineName !== 'TTS' ? engineName : (ep.providerLabel || 'Custom API'));
      const parts = [headLbl];
      if (customVoice) {
        parts.push(prof && prof.provider === 'fish' ? (formatShortVoiceId(customVoice) || customVoice) : customVoice);
      } else if (prof && prof.provider === 'fish' && typeof vp.voiceId === 'string' && vp.voiceId.trim()) {
        const shortId = formatShortVoiceId(vp.voiceId);
        if (shortId) parts.push(shortId);
      }
      return `<span class="os-row-sub-text">${escapeHtml(parts.join(' · '))}</span>`;
    }

    const parts = [engineName];
    const samples = Array.isArray(vp.samples) ? vp.samples : [];
    const hasSamples = samples.length > 0;
    const customOrVoice = (vp.customModelEnabled && vp.customApiEnabled && typeof vp.customApiVoice === 'string')
      ? vp.customApiVoice.trim()
      : '';

    if (prof && prof.provider === 'fish') {
      if (hasSamples) {
        const firstName = (samples[0] && typeof samples[0].name === 'string' && samples[0].name.trim())
          ? samples[0].name.trim()
          : 'Sample';
        const suffix = samples.length > 1 ? ` +${samples.length - 1}` : '';
        parts.push(`${firstName}${suffix}`);
      } else if (customOrVoice || (typeof vp.voiceId === 'string' && vp.voiceId.trim())) {
        const shortId = formatShortVoiceId(customOrVoice || vp.voiceId);
        if (shortId) parts.push(shortId);
      }
    } else if (prof && prof.caps && prof.caps.samples && hasSamples) {
      const firstName = (samples[0] && typeof samples[0].name === 'string' && samples[0].name.trim())
        ? samples[0].name.trim()
        : 'Sample';
      const suffix = samples.length > 1 ? ` +${samples.length - 1}` : '';
      parts.push(`${firstName}${suffix}`);
    } else if (prof && prof.caps && prof.caps.voice) {
      const voiceName = customOrVoice || ((APP.tts && typeof APP.tts.resolveVoiceName === 'function')
        ? APP.tts.resolveVoiceName(effectiveTtsId, vp.voice)
        : (typeof vp.voice === 'string' ? vp.voice.trim() : ''));
      if (voiceName) parts.push(voiceName);
    }

    return `<span class="os-row-sub-text">${escapeHtml(parts.join(' · '))}</span>`;
  }

  function buildVoicePickerLinkTooltip(voiceKey) {
    const linked = getPersonasLinkedToVoice(voiceKey);
    if (!linked || linked.length === 0) return null;
    const names = linked.map((entry) => ui.getPersonaDisplayName(entry.index));
    return {
      title: 'Linked to:',
      iconHtml: ICONS.linkChain,
      ariaLabel: `Linked to ${names.length} ${names.length === 1 ? 'persona' : 'personas'}`,
      items: names
    };
  }

  function buildVoicePickerMetaHtml(vp) {
    const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
    const ttsSvg = getTtsVendorIcon(effectiveTtsId);
    if (!ttsSvg) return '';
    return `<span class="os-ico os-ico-vendor" aria-hidden="true">${ttsSvg}</span>`;
  }

  function buildVoiceSpinnerConfig() {
    ensureVoicePresetsNormalized(state.voicePresets);
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const activeKey = resolveVoicePresetKey(state.activeVoicePreset) || state.activeVoicePreset;
    const activeIdx = Math.max(0, keys.indexOf(activeKey));
    const items = keys.map((key) => {
      const vp = presets[key];
      return {
        id: key,
        label: getPresetDisplayName(key),
        isSelected: key === activeKey,
        subHtml: buildVoicePickerSubHtml(vp),
        linkTooltip: buildVoicePickerLinkTooltip(key),
        metaHtml: buildVoicePickerMetaHtml(vp)
      };
    });

    return {
      id: 'voice',
      title: 'Voices',
      ariaLabel: 'Select Voice',
      listAriaLabel: 'Voices',
      menuAriaLabel: 'Voice Settings',
      items,
      activeIndex: activeIdx,
      leftActions: [
        {
          id: 'sort',
          ariaLabel: 'Sort Voices',
          title: 'Sort A–Z / Z–A',
          iconHtml: VOICE_SORT_SVG,
          onClick: () => {
            sortVoicePresetsAlphabetically();
          }
        },
        {
          id: 'copy',
          ariaLabel: 'Copy Voice Settings',
          title: 'Copy Voice Settings',
          iconHtml: ICONS.copy,
          onClick: (idx, item) => {
            const targetKey = (item && item.id) || keys[idx] || state.activeVoicePreset;
            copyVoicePresetSettingsToClipboard(targetKey);
          }
        },
        {
          id: 'paste',
          ariaLabel: 'Paste Voice Settings',
          title: 'Paste Voice Settings',
          iconHtml: ICONS.paste,
          onClick: (idx, item) => {
            const targetKey = (item && item.id) || keys[idx] || state.activeVoicePreset;
            pasteVoicePresetSettingsFromClipboard(targetKey);
          }
        }
      ],
      onSelect: (idx, item) => {
        const targetKey = (item && item.id) || keys[idx];
        if (targetKey && targetKey !== state.activeVoicePreset) {
          selectVoicePresetByKey(targetKey, { source: 'manual' });
        }
      },
      onMenu: (idx, item) => {
        const targetKey = (item && item.id) || keys[idx];
        if (targetKey && targetKey !== state.activeVoicePreset) {
          selectVoicePresetByKey(targetKey, { source: 'manual' });
        }
        setBottomPanel('audio');
      },
      onHoldItem: (idx, item, rowEl) => {
        const targetKey = (item && item.id) || keys[idx];
        if (!targetKey || !rowEl) return;
        openVoicePresetContextMenu(rowEl, 'voice', { targetKey, fromHold: true });
      },
      onHoldActive: () => {
        setBottomPanel('audio');
      },
      onClose: () => {
        if (isVoicePresetContextMenuOpen()) {
          closeVoicePresetContextMenu();
        }
        if (audioDockBtn) {
          audioDockBtn.classList.toggle('is-active', state.activeBottomPanel === 'audio');
        }
        updateScrollBottomBtn();
      }
    };
  }

  function refreshVoicePickerIfOpen() {
    if (!APP.spinner || typeof APP.spinner.isOpen !== 'function') return;
    if (!APP.spinner.isOpen('voice') || APP.spinner.isDragging()) return;
    APP.spinner.refresh(buildVoiceSpinnerConfig());
  }

  function openVoicePicker() {
    if (state.micState !== 'idle' || !APP.spinner || typeof APP.spinner.open !== 'function') return;
    if (isVoicePresetContextMenuOpen()) closeVoicePresetContextMenu();
    if (state.openPopover) closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) APP.drawer.close();
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) APP.history.close();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    syncFloatingPanelsPosition();
    const opened = APP.spinner.open(buildVoiceSpinnerConfig());
    if (opened && audioDockBtn) {
      audioDockBtn.classList.add('is-active');
    }
    updateScrollBottomBtn();
  }

  function toggleVoicePicker() {
    if (state.micState !== 'idle') return;
    if (isVoicePickerOpen()) closeVoicePicker();
    else openVoicePicker();
  }

  function attachAudioDockGestures() {
    if (!audioDockBtn || audioDockBtn._audioDockGesturesBound) return;
    audioDockBtn._audioDockGesturesBound = true;

    let holdTimer = null;
    let activePtrId = null;
    let startX = 0;
    let startY = 0;
    let suppressClickUntil = 0;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      activePtrId = null;
    };

    audioDockBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      clearHold();
      activePtrId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePtrId === null || state.micState !== 'idle') return;
        suppressClickUntil = Date.now() + 900;
        clearHold();
        clearWindowSelection();
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
        closeVoicePicker();
        setBottomPanel('audio');
      }, PERSONA_HOLD_MS);
    }, { passive: true });

    audioDockBtn.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        clearHold();
      }
    }, { passive: true });

    audioDockBtn.addEventListener('pointerup', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('pointercancel', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') clearHold();
    }, { passive: true });

    audioDockBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    audioDockBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (state.activeBottomPanel === 'audio') {
        setBottomPanel(null);
      } else {
        toggleVoicePicker();
      }
    });
  }

  attachAudioDockGestures();

  /* =========================================================================
     4B. FULL-SCREEN AUDIO (PERSONA VOICE) PANEL
     ========================================================================= */
  let audioPanelBuilt = false;
  let audioPanelCloseBtn = null;
  let audioFabCancelBtn = null;
  let audioFabDoneBtn = null;
  let wasAudioDraftDirty = false;
  let voicePresetSelectBtn = null;
  let voicePresetSelectLabel = null;
  let voicePresetMoreBtn = null;
  let presetSettingsAccordionBtn = null;
  let presetSettingsCollapse = null;
  let audioBaseCardEl = null;
  let advancedSettingsAccordionEl = null;
  let advancedSettingsAccordionBtn = null;
  let advancedSettingsCollapse = null;
  let audioVoiceRowEl = null;
  let voiceSelectBtnEl = null;
  let audioProviderFieldsEl = null;
  let audioSlidersContainerEl = null;

  let ttsVoiceIdRow = null;
  let ttsVoiceIdInput = null;
  let customSampleAccordionEl = null;
  let customSampleAccordionBtn = null;
  let customSampleCollapseEl = null;
  let customSampleBadgeEl = null;
  let ttsSamplesListEl = null;
  let ttsSamplesAddBtn = null;
  let ttsSamplesFileInput = null;
  let ttsTranscriptWrap = null;
  let ttsSampleTranscriptInput = null;
  let ttsScriptClearBtn = null;
  let ttsScriptPasteBtn = null;
  let ttsSeedRow = null;
  let ttsSeedInput = null;

  let tagPackAccordionEl = null;
  let tagPackAccordionBtn = null;
  let tagPackAccordionCollapse = null;
  let tagPackEnabledToggleBtn = null;
  let tagPackEnabledValEl = null;
  let tagPackControlsWrapEl = null;
  let tagPackFishOverrideSectionEl = null;
  let tagPackFishOverrideToggleBtn = null;
  let tagPackFishOverrideToggleValEl = null;
  let tagPackFishOverrideRowEl = null;
  let tagPackFishOverrideBtnEl = null;
  let tagPackFishOverridePreviewEl = null;
  let tagPackDynamicsSectionEl = null;
  let tagPackReactivityRowEl = null;
  let tagPackReactivityBtnEl = null;
  let tagPackReactivityLabelEl = null;
  let tagPackTransitionRowEl = null;
  let tagPackTransitionBtnEl = null;
  let tagPackTransitionLabelEl = null;
  let tagPackFxRateRowEl = null;
  let tagPackFxRateBtnEl = null;
  let tagPackFxRateLabelEl = null;
  let tagPackStageEls = Object.create(null);
  let tagPackGeminiSectionEl = null;
  let tagPackTtsSystemPromptRowEl = null;
  let tagPackTtsSystemPromptBtnEl = null;
  let tagPackTtsSystemPromptPreviewEl = null;
  let tagPackVoiceDirectionRowEl = null;
  let tagPackVoiceDirectionBtnEl = null;
  let tagPackVoiceDirectionPreviewEl = null;

  let voicePresetCtxBackdropEl = null;
  let voicePresetCtxMenuEl = null;
  let voicePresetCtxAnchorEl = null;


  let ttsTempBlock = null;
  let ttsTempSlider = null;
  let ttsTempVal = null;
  let ttsTempMinEl = null;
  let ttsTempMaxEl = null;
  let ttsTopPBlock = null;
  let ttsTopPSlider = null;
  let ttsTopPVal = null;
  let ttsTopKBlock = null;
  let ttsTopKSlider = null;
  let ttsTopKVal = null;

  let dspAccordionBtn = null;
  let dspAccordionCollapse = null;
  let dspAccordionBody = null;
  let dspEnabledRowEl = null;
  let dspFilterToggleBtn = null;
  let dspFilterStateTextEl = null;
  let dspPresetsSectionEl = null;
  let dspPresetBtns = Object.create(null);
  let dspEqSectionEl = null;
  let dspEqResetBtn = null;
  let dspEqBandsUi = Object.create(null);
  let dspWeightBlock = null;
  let dspWeightSlider = null;
  let dspWeightVal = null;
  let dspPresenceBlock = null;
  let dspPresenceSlider = null;
  let dspPresenceVal = null;
  let dspSpaceBlock = null;
  let dspSpaceSlider = null;
  let dspSpaceVal = null;
  let dspDeEssBlock = null;
  let dspDeEssSlider = null;
  let dspDeEssVal = null;
  let dspBreathBlock = null;
  let dspBreathSlider = null;
  let dspBreathVal = null;

  const MAX_VOICE_SAMPLES = 3;
  const MAX_VOICE_SAMPLE_BYTES = 6 * 1024 * 1024;
  const VOICE_PRESET_HOLD_MS = 450;
  const VOICE_PRESET_MOVE_CANCEL_PX = 10;

  const CLEAR_X_ICON = '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

  function injectAudioPanelExtraStyles() {
    if (document.getElementById('audioPanelExtraStyles')) return;
    const st = document.createElement('style');
    st.id = 'audioPanelExtraStyles';
    st.textContent = `
      #audioPanel .tts-hidden {
        display: none !important;
      }
      #audioPanel .dsp-eq-section {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 13px 14px 12px;
        border-radius: 20px;
        background-color: var(--panel-plaque-bg, #2d2d2d);
        transition: opacity 0.16s ease;
      }
      #audioPanel .dsp-eq-section.is-disabled {
        opacity: 0.42;
        pointer-events: none;
      }
      #audioPanel .dsp-eq-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      #audioPanel .dsp-eq-title {
        font-size: 13px;
        font-weight: 500;
        color: var(--panel-param-color, #e2e2e5);
        letter-spacing: -0.01em;
      }
      #audioPanel .dsp-eq-reset-btn {
        height: 24px;
        padding: 0 10px;
        border-radius: 999px;
        background-color: var(--panel-btn-bg, rgba(255, 255, 255, 0.08));
        color: var(--panel-value-color, #a0a0a4);
        font-size: 11.5px;
        font-weight: 500;
        line-height: 1;
        transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
      }
      #audioPanel .dsp-eq-reset-btn.is-dirty {
        color: var(--panel-title-color, #ececef);
      }
      #audioPanel .dsp-eq-reset-btn:active:not(:disabled) {
        background-color: var(--panel-btn-active-bg, rgba(255, 255, 255, 0.14));
      }
      #audioPanel .dsp-eq-reset-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      #audioPanel .dsp-eq-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 6px;
        align-items: stretch;
      }
      #audioPanel .dsp-eq-col {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        min-width: 0;
        user-select: none;
        -webkit-user-select: none;
      }
      #audioPanel .dsp-eq-val {
        font-size: 11.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: var(--panel-value-color, #a0a0a4);
        line-height: 1.1;
        cursor: pointer;
        transition: color 0.14s ease;
      }
      #audioPanel .dsp-eq-col.is-active .dsp-eq-val {
        color: var(--panel-title-color, #ececef);
      }
      #audioPanel .dsp-eq-track-hit {
        position: relative;
        width: 44px;
        height: 108px;
        display: flex;
        align-items: center;
        justify-content: center;
        touch-action: none;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
      }
      #audioPanel .dsp-eq-track {
        position: relative;
        width: 6px;
        height: 92px;
        border-radius: 999px;
        background-color: rgba(255, 255, 255, 0.11);
      }
      #audioPanel .dsp-eq-zero {
        position: absolute;
        left: -4px;
        right: -4px;
        top: 50%;
        height: 1.5px;
        margin-top: -0.75px;
        border-radius: 1px;
        background-color: rgba(255, 255, 255, 0.24);
        pointer-events: none;
      }
      #audioPanel .dsp-eq-fill {
        position: absolute;
        left: 0;
        right: 0;
        border-radius: 999px;
        background-color: rgba(255, 255, 255, 0.78);
        pointer-events: none;
      }
      #audioPanel .dsp-eq-thumb {
        position: absolute;
        left: 50%;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background-color: #f2f2f5;
        transform: translate(-50%, -50%);
        pointer-events: none;
        transition: transform 0.1s ease;
      }
      #audioPanel .dsp-eq-track-hit.is-dragging .dsp-eq-thumb {
        transform: translate(-50%, -50%) scale(1.16);
      }
      #audioPanel .dsp-eq-meta {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 1px;
        cursor: pointer;
      }
      #audioPanel .dsp-eq-lbl {
        font-size: 12px;
        font-weight: 500;
        color: var(--panel-param-color, #e2e2e5);
        line-height: 1.15;
      }
      #audioPanel .dsp-eq-freq {
        font-size: 10.5px;
        color: var(--panel-value-color, #a0a0a4);
        line-height: 1.1;
      }
      #tagPackDynamicsSection {
        transition: opacity 0.16s ease;
      }
      #tagPackDynamicsSection.is-muted {
        opacity: 0.42;
        pointer-events: none;
      }
      #audioPanel .section-label {
        cursor: pointer;
      }
      #voicePresetSelectBtn,
      #personaSelectBtn {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      #audioPanel .audio-sample-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #audioPanel .audio-sample-rm {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background-color: var(--panel-btn-bg);
        color: var(--menu-active-text);
        font-size: 14px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      #audioPanel .audio-sample-rm:active {
        background-color: var(--panel-btn-active-bg);
      }
      #audioPanel .audio-script-row {
        display: flex;
        align-items: stretch;
        gap: 8px;
        width: 100%;
      }
      #audioPanel .audio-script-row .audio-textarea {
        flex: 1;
        min-width: 0;
      }
      #audioPanel .audio-script-actions {
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex-shrink: 0;
      }
      #audioPanel .audio-script-icon-btn {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background-color: var(--panel-btn-bg);
        color: var(--menu-active-text, #e3e3e3);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background-color 0.14s ease, opacity 0.14s ease, transform 0.1s ease;
      }
      #audioPanel .audio-script-icon-btn svg {
        width: 17px;
        height: 17px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      #audioPanel .audio-script-icon-btn:active:not(:disabled) {
        background-color: var(--panel-btn-active-bg);
        transform: scale(0.95);
      }
      #audioPanel .audio-script-icon-btn:disabled {
        opacity: 0.36;
        pointer-events: none;
      }
      #audioPanel .audio-nested-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      #audioPanel .audio-nested-hint {
        font-size: 12px;
        font-weight: 400;
        color: var(--text-meta);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ctx-backdrop.voice-preset-ctx-backdrop {
        position: absolute;
        inset: 0;
        z-index: 88;
        background: rgba(0, 0, 0, 0.44);
        backdrop-filter: blur(3px);
        -webkit-backdrop-filter: blur(3px);
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transition: opacity 0.16s ease, visibility 0s linear 0.18s;
      }
      .ctx-backdrop.voice-preset-ctx-backdrop.visible {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transition: opacity 0.16s ease, visibility 0s linear 0s;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu {
        position: absolute;
        z-index: 89;
        width: 224px;
        padding: 6px;
        border-radius: 23px;
        background-color: var(--panel-popover-bg);
        background-image: none;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        box-shadow: none;
        isolation: isolate;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 2px;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform-origin: top center;
        transform: scale(0.92);
        transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0.18s;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu.open {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: scale(1);
        transition: opacity 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item {
        width: 100%;
        min-height: 40px;
        padding: 0 14px;
        border-radius: 17px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-family: var(--font-sans);
        font-size: 14.5px;
        font-weight: 450;
        color: rgba(238, 240, 246, 0.92);
        text-align: left;
        background-color: transparent;
        transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item:active:not(:disabled) {
        background-color: var(--panel-plaque-active-bg);
        color: #ffffff;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-danger {
        color: var(--rec-red, #f05d62);
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-danger:active:not(:disabled) {
        background-color: rgba(240, 93, 98, 0.14);
        color: #ff7b80;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-stub {
        color: var(--text-level, #8e9196);
        opacity: 0.78;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item:disabled,
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-item.is-disabled {
        opacity: 0.34;
        pointer-events: none;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-icon {
        width: 16px;
        height: 16px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        opacity: 0.86;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .vp-ctx-icon svg {
        width: 16px;
        height: 16px;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.9;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .ctx-menu.ios-ctx-menu.voice-preset-ctx-menu .ctx-divider {
        height: 1px;
        margin: 4px 14px;
        background: linear-gradient(
          90deg,
          color-mix(in srgb, var(--panel-divider-color) 0%, transparent) 0%,
          var(--panel-divider-color) 14%,
          var(--panel-divider-color) 86%,
          color-mix(in srgb, var(--panel-divider-color) 0%, transparent) 100%
        );
      }
    `;
    document.head.appendChild(st);
  }

  function isVoiceSelectEnabledForModel(ttsId) {
    return Boolean(getTtsProfile(ttsId).caps.voice);
  }

  function setRowVisibilityAndLock(rowEl, controls, isSupported, isMicLocked) {
    if (rowEl) rowEl.classList.toggle('tts-hidden', !isSupported);
    const disabled = !isSupported || isMicLocked;
    controls.forEach((ctrl) => {
      if (!ctrl) return;
      ctrl.disabled = disabled;
      if (disabled) ctrl.setAttribute('aria-disabled', 'true');
      else ctrl.removeAttribute('aria-disabled');
    });
  }

  function getPresetDisplayName(key) {
    const p = state.voicePresets && state.voicePresets[key];
    return (p && p.name && p.name.trim()) ? p.name.trim() : key;
  }

  function getEffectiveVoiceTtsId(draftOverride = null) {
    const d = (draftOverride && typeof draftOverride === 'object') ? draftOverride : state.voiceDraft;
    return inferPresetTtsId(d, state.ttsId);
  }

  function captureLiveVoiceDraft(overrideName) {
    const rawSamples = Array.isArray(state.voiceDraft.samples)
      ? state.voiceDraft.samples.map((s) => Object.assign({}, s))
      : [];
    return normalizeVoicePreset(
      Object.assign({}, state.voiceDraft, {
        name: overrideName !== undefined
          ? overrideName
          : state.voiceDraft.name,
        ttsId: state.ttsId,
        voiceId: ttsVoiceIdInput ? ttsVoiceIdInput.value : state.voiceDraft.voiceId,
        samples: rawSamples,
        sampleTranscript: ttsSampleTranscriptInput ? ttsSampleTranscriptInput.value : state.voiceDraft.sampleTranscript,
        seed: ttsSeedInput ? ttsSeedInput.value : state.voiceDraft.seed,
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
        tagPackEnabled: state.voiceDraft.tagPackEnabled !== false,
        tagPack: normalizeTagPack(state.voiceDraft.tagPack),
        customModelEnabled: Boolean(state.voiceDraft && state.voiceDraft.customModelEnabled),
        customApiEnabled: Boolean(state.voiceDraft && state.voiceDraft.customApiEnabled),
        customApiUrl: normalizeEndpointUrl((state.voiceDraft && state.voiceDraft.customApiUrl) || '', { forNativeGemini: true }),
        customApiKey: sanitizeApiKey((state.voiceDraft && state.voiceDraft.customApiKey) || ''),
        customApiModel: String((state.voiceDraft && state.voiceDraft.customApiModel) || '').trim(),
        customApiVoice: String((state.voiceDraft && state.voiceDraft.customApiVoice) || '').trim(),
        selfHostEnabled: Boolean(state.voiceDraft && state.voiceDraft.selfHostEnabled),
        selfHostUrl: normalizeSelfHostUrl((state.voiceDraft && state.voiceDraft.selfHostUrl) || ''),
        selfHostApiKey: sanitizeApiKey((state.voiceDraft && state.voiceDraft.selfHostApiKey) || ''),
        selfHostModel: String((state.voiceDraft && state.voiceDraft.selfHostModel) || '').trim(),
        selfHostVoice: String((state.voiceDraft && state.voiceDraft.selfHostVoice) || '').trim()
      }),
      state.voiceDraft
    );
  }

  function scheduleLiveDspRepatch(immediate = false) {
    if (!state.ttsPlayingMsgId || !state.ttsCurrentChunk) return;
    if (state.ttsPaused) {
      state.ttsPitchChangedWhilePaused = true;
      return;
    }
    clearTimeout(state.ttsPitchRepatchTimer);
    if (immediate) {
      APP.tts.repatchPitch();
    } else {
      state.ttsPitchRepatchTimer = setTimeout(() => {
        APP.tts.repatchPitch();
      }, 360);
    }
  }

  function stopTtsOnManualVoiceChange(reason = 'manual_voice_change') {
    clearTimeout(state.ttsPitchRepatchTimer);
    state.ttsPitchRepatchTimer = null;
    if (APP.tts && typeof APP.tts.stop === 'function') {
      APP.tts.stop(reason);
    }
  }

  function hasVoiceSynthesisDiverged(aDraft, aTtsId, bDraft, bTtsId) {
    if (!aDraft || !bDraft) return true;
    const normTtsA = (aTtsId || aDraft.ttsId || '').trim();
    const normTtsB = (bTtsId || bDraft.ttsId || '').trim();
    if (normTtsA !== normTtsB) return true;
    if (String(aDraft.voice || '') !== String(bDraft.voice || '')) return true;
    if (String(aDraft.voiceId || '').trim() !== String(bDraft.voiceId || '').trim()) return true;
    if (String(aDraft.sampleTranscript || '').trim() !== String(bDraft.sampleTranscript || '').trim()) return true;
    const sA = Array.isArray(aDraft.samples) ? aDraft.samples : [];
    const sB = Array.isArray(bDraft.samples) ? bDraft.samples : [];
    if (sA.length !== sB.length) return true;
    for (let i = 0; i < sA.length; i++) {
      if (String((sA[i] && sA[i].id) || '') !== String((sB[i] && sB[i].id) || '')) return true;
      if ((Number(sA[i] && sA[i].size) || 0) !== (Number(sB[i] && sB[i].size) || 0)) return true;
    }
    if (Math.abs((Number(aDraft.temperature) || 0) - (Number(bDraft.temperature) || 0)) >= 0.005) return true;
    if (Math.abs((Number(aDraft.topP) || 0) - (Number(bDraft.topP) || 0)) >= 0.005) return true;
    if ((Number(aDraft.topK) || 0) !== (Number(bDraft.topK) || 0)) return true;
    if (normalizeTtsSeed(aDraft.seed) !== normalizeTtsSeed(bDraft.seed)) return true;
    if (Boolean(aDraft.tagPackEnabled !== false) !== Boolean(bDraft.tagPackEnabled !== false)) return true;
    if (core.getTagPackSignature && core.getTagPackSignature(aDraft.tagPack) !== core.getTagPackSignature(bDraft.tagPack)) return true;
    if (Boolean(aDraft.customModelEnabled) !== Boolean(bDraft.customModelEnabled)) return true;
    if (Boolean(aDraft.customApiEnabled) !== Boolean(bDraft.customApiEnabled)) return true;
    if (normalizeEndpointUrl(aDraft.customApiUrl || '', { forNativeGemini: true }) !== normalizeEndpointUrl(bDraft.customApiUrl || '', { forNativeGemini: true })) return true;
    if (sanitizeApiKey(aDraft.customApiKey || '') !== sanitizeApiKey(bDraft.customApiKey || '')) return true;
    if (String(aDraft.customApiModel || '').trim() !== String(bDraft.customApiModel || '').trim()) return true;
    if (String(aDraft.customApiVoice || '').trim() !== String(bDraft.customApiVoice || '').trim()) return true;
    if (Boolean(aDraft.selfHostEnabled) !== Boolean(bDraft.selfHostEnabled)) return true;
    if (normalizeSelfHostUrl(aDraft.selfHostUrl || '') !== normalizeSelfHostUrl(bDraft.selfHostUrl || '')) return true;
    if (sanitizeApiKey(aDraft.selfHostApiKey || '') !== sanitizeApiKey(bDraft.selfHostApiKey || '')) return true;
    if (String(aDraft.selfHostModel || '').trim() !== String(bDraft.selfHostModel || '').trim()) return true;
    if (String(aDraft.selfHostVoice || '').trim() !== String(bDraft.selfHostVoice || '').trim()) return true;
    return false;
  }

  function selectVoicePresetByKey(keyOrId, opts = null) {
    const key = resolveVoicePresetKey(keyOrId) || keyOrId;
    if (!key || !state.voicePresets[key]) return;
    const source = (opts && opts.source) ? String(opts.source) : 'manual';
    if (source === 'manual') {
      stopTtsOnManualVoiceChange('manual_voice_change');
    }
    state.activeVoicePreset = key;
    const saved = state.voicePresets[key];
    const resolvedTtsId = inferBasePresetTtsId(saved, state.ttsId);
    if (!saved.ttsId && resolvedTtsId) {
      saved.ttsId = resolvedTtsId;
    }
    state.ttsId = resolvedTtsId;
    state.voiceDraft = normalizeVoicePreset(Object.assign({}, saved, { ttsId: resolvedTtsId }), saved);
    state.voiceDraft.ttsId = state.ttsId;
    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    persistSettings(true);
  }

  function generateDuplicatePresetKeyAndName(baseName) {
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const existingNames = new Set(keys.map((k) => getPresetDisplayName(k).toLowerCase()));

    let keyIdx = keys.length + 1;
    let newKey = `Voice ${keyIdx}`;
    while (Object.prototype.hasOwnProperty.call(presets, newKey)) {
      keyIdx += 1;
      newKey = `Voice ${keyIdx}`;
    }

    const cleanBase = String(baseName || 'Voice')
      .trim()
      .replace(/\s+copy(?:\s+\d+)?$/i, '')
      .trim() || 'Voice';

    let suffix = ' Copy';
    let candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
    let n = 2;
    while (existingNames.has(candidate.toLowerCase())) {
      suffix = ` Copy ${n}`;
      candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
      n += 1;
    }

    return { key: newKey, name: candidate };
  }

  async function renameActiveVoicePreset(explicitKey = null) {
    if (state.micState !== 'idle') return;
    const targetKey = (explicitKey && state.voicePresets && state.voicePresets[explicitKey])
      ? explicitKey
      : state.activeVoicePreset;
    if (!targetKey || !state.voicePresets[targetKey]) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const currentName = getPresetDisplayName(targetKey);
    const nextName = await APP.modal.openTextEditor({
      fieldType: 'presetName',
      value: currentName,
      placeholder: 'Preset name',
      maxLength: 32,
      allowEmpty: false
    });

    if (nextName === null) return;
    if (!state.voicePresets[targetKey]) return;

    const trimmed = String(nextName).trim().slice(0, 32);
    if (!trimmed) return;

    state.voicePresets[targetKey].name = trimmed;
    if (state.activeVoicePreset === targetKey && state.voiceDraft) {
      state.voiceDraft.name = trimmed;
    }

    syncAudioPanelUI();
    if (ui.syncPersonaUI) ui.syncPersonaUI();
    persistSettings(true);
    showToast(`Renamed: ${trimmed}`);
  }

  function getTagPackOptionLabel(options, id, fallbackLabel) {
    const found = (options || []).find((o) => o.id === id);
    return found ? found.label : fallbackLabel;
  }

  async function openTagPackStageEditor(stageId) {
    if (state.micState !== 'idle') return;
    const effTtsId = getEffectiveVoiceTtsId();
    if (!ttsModelSupportsTagPack(effTtsId)) return;
    if (getTtsTagMode(effTtsId) === 'gemini') return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const stageMeta = (TAG_PACK_STAGES || []).find((s) => s.id === stageId);
    if (!stageMeta) return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    if (getTtsTagMode(effTtsId) === 'fish' && tp.fishOverrideEnabled) return;
    if (stageId === 'fx' && tp.fxRate === 'off') return;

    const currentVal = (tp.stages[stageId] && typeof tp.stages[stageId].tags === 'string')
      ? tp.stages[stageId].tags
      : '';

    const nextVal = await APP.modal.openTextEditor({
      title: stageMeta.title,
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Tags: [tag1], [tag2] or plain comma-separated\nEmpty = auto · "none" = off',
      maxLength: 500,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    const cleaned = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 500);
    const parsed = parseStageTagsInput(cleaned);
    nextTp.stages[stageId].tags = parsed.mode === 'auto' ? '' : (parsed.mode === 'none' ? 'none' : cleaned);
    if (parsed.mode !== 'custom') {
      nextTp.stages[stageId].only = false;
    }
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackTtsSystemPromptEditor() {
    if (state.micState !== 'idle') return;
    if (!ttsModelSupportsPrompt(getEffectiveVoiceTtsId())) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.ttsSystemPrompt === 'string' ? tp.ttsSystemPrompt : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Voice Direction',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Voice direction sent directly to TTS engine (optional {{lang}} macro)...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.ttsSystemPrompt = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackVoiceDirectionEditor() {
    if (state.micState !== 'idle') return;
    if (!ttsModelSupportsPrompt(getEffectiveVoiceTtsId())) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    const currentVal = typeof tp.voiceDirection === 'string' ? tp.voiceDirection : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Tagging Instructions',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Tagging instructions sent to the chat LLM...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.voiceDirection = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  async function openTagPackFishOverrideEditor() {
    if (state.micState !== 'idle') return;
    const effTtsId = getEffectiveVoiceTtsId();
    if (!ttsModelSupportsTagPack(effTtsId) || ttsModelSupportsPrompt(effTtsId)) return;
    if (!state.voiceDraft || state.voiceDraft.tagPackEnabled === false) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const tp = normalizeTagPack(state.voiceDraft.tagPack);
    if (!tp.fishOverrideEnabled) return;
    const currentVal = typeof tp.fishOverride === 'string' ? tp.fishOverride : '';

    const nextVal = await APP.modal.openTextEditor({
      title: 'Tagging Instructions',
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: 'Custom {{tag}} instructions sent to the chat LLM when Auto tagging is Off...',
      maxLength: 4000,
      trim: true,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
    nextTp.fishOverride = String(nextVal).replace(/\r\n/g, '\n').trim().slice(0, 4000);
    state.voiceDraft.tagPack = normalizeTagPack(nextTp);
    syncAudioPanelUI();
    persistSettings();
  }

  function pickDefaultAvailableTtsId() {
    const models = Array.isArray(TTS_MODELS) ? TTS_MODELS : [];
    const orMatch = typeof findGlobalKeyForProvider === 'function' ? findGlobalKeyForProvider('openrouter') : null;
    const elMatch = typeof findGlobalKeyForProvider === 'function' ? findGlobalKeyForProvider('elevenlabs') : null;
    const hasOrKey = Boolean((orMatch && orMatch.apiKey) || (state.apiKeys && state.apiKeys.openrouter || '').trim());
    const hasElevenKey = Boolean((elMatch && elMatch.apiKey) || (state.apiKeys && state.apiKeys.elevenlabs || '').trim());
    const geminiDefault = models.find((t) => t && t.id === 'google/gemini-3.8-flash-lite-tts')
      || models.find((t) => t && String(t.id || '').startsWith('google/gemini'));
    if (hasOrKey && geminiDefault) return geminiDefault.id;
    if (!hasOrKey && hasElevenKey && models.some((t) => t && t.id === 'elevenlabs-byok')) {
      return 'elevenlabs-byok';
    }
    if (geminiDefault) return geminiDefault.id;
    return (models[0] && models[0].id) ? models[0].id : 'google/gemini-3.8-flash-lite-tts';
  }

  function createNewDefaultVoicePreset(opts = null) {
    if (state.micState !== 'idle') return;
    const o = opts && typeof opts === 'object' ? opts : {};
    ensureVoicePresetsNormalized(state.voicePresets);
    const presets = state.voicePresets || {};
    const keys = Object.keys(presets);
    const existingNames = new Set(keys.map((k) => getPresetDisplayName(k).toLowerCase()));

    let idx = keys.length + 1;
    let newKey = `Voice ${idx}`;
    while (Object.prototype.hasOwnProperty.call(presets, newKey) || existingNames.has(newKey.toLowerCase())) {
      idx += 1;
      newKey = `Voice ${idx}`;
    }

    const defaultTtsId = pickDefaultAvailableTtsId();
    const voices = (APP.tts && typeof APP.tts.getVoices === 'function')
      ? APP.tts.getVoices(defaultTtsId)
      : [];
    const defaultVoice = (voices && voices[0] && voices[0].id) ? voices[0].id : 'Puck';

    const freshPreset = normalizeVoicePreset({
      id: generateVoiceId(),
      name: newKey,
      ttsId: defaultTtsId,
      voice: defaultVoice,
      speed: 1.00,
      pitch: 1.00,
      tagPackEnabled: true
    });
    freshPreset.ttsId = defaultTtsId;

    state.voicePresets[newKey] = freshPreset;
    selectVoicePresetByKey(newKey, { source: 'manual' });
    if (o.linkToPersonaDraft && state.personaDraft && typeof state.personaDraft === 'object') {
      state.personaDraft.linkedVoice = freshPreset.id;
    }
    if (ui.syncPersonaUI) ui.syncPersonaUI();
    persistSettings(true);
    showToast(`Created: ${newKey}`);
  }

  function duplicateActiveVoicePreset(explicitKey = null, opts = null) {
    if (state.micState !== 'idle') return;
    const o = opts && typeof opts === 'object' ? opts : {};
    const resolvedExplicit = explicitKey ? resolveVoicePresetKey(explicitKey) : '';
    const targetKey = (resolvedExplicit && state.voicePresets && state.voicePresets[resolvedExplicit])
      ? resolvedExplicit
      : (resolveVoicePresetKey(state.activeVoicePreset) || state.activeVoicePreset);
    if (!targetKey || !state.voicePresets || !state.voicePresets[targetKey]) return;

    const isAct = targetKey === state.activeVoicePreset;
    const savedSrc = state.voicePresets[targetKey];
    const resolvedTtsId = isAct ? state.ttsId : inferBasePresetTtsId(savedSrc, state.ttsId);
    const rawDraft = isAct
      ? captureLiveVoiceDraft()
      : normalizeVoicePreset(Object.assign({}, savedSrc, { ttsId: resolvedTtsId }), savedSrc);
    const baseName = (rawDraft.name && rawDraft.name.trim())
      ? rawDraft.name.trim()
      : getPresetDisplayName(targetKey);
    const { key: newKey, name: newName } = generateDuplicatePresetKeyAndName(baseName);

    const clonedSaved = normalizeVoicePreset(
      Object.assign({}, rawDraft, {
        id: generateVoiceId(),
        name: newName,
        ttsId: resolvedTtsId
      }),
      rawDraft
    );
    clonedSaved.ttsId = resolvedTtsId;

    const prevPresets = state.voicePresets || {};
    const nextPresets = {};
    let inserted = false;
    Object.keys(prevPresets).forEach((k) => {
      if (k === targetKey) {
        nextPresets[newKey] = clonedSaved;
        inserted = true;
      }
      nextPresets[k] = prevPresets[k];
    });
    if (!inserted) {
      nextPresets[newKey] = clonedSaved;
    }
    state.voicePresets = nextPresets;
    if (isAct) {
      state.activeVoicePreset = newKey;
      state.ttsId = resolvedTtsId;
      state.voiceDraft = normalizeVoicePreset(clonedSaved, clonedSaved);
      state.voiceDraft.ttsId = state.ttsId;
      APP.tts.ensureValidVoice();
      syncAudioPanelUI();
      APP.tts.applyLiveSpeed();
      scheduleLiveDspRepatch(true);
    } else {
      selectVoicePresetByKey(newKey, { source: 'manual' });
    }
    if (o.linkToPersonaDraft && state.personaDraft && typeof state.personaDraft === 'object') {
      state.personaDraft.linkedVoice = clonedSaved.id;
    }
    if (ui.syncPersonaUI) ui.syncPersonaUI();
    persistSettings(true);
    showToast(`Duplicated: ${newName}`);
  }

  function requestDeleteActiveVoicePreset(explicitKey = null) {
    if (state.micState !== 'idle') return;
    const keys = Object.keys(state.voicePresets || {});
    if (keys.length <= 1) return;

    const targetKey = (explicitKey && state.voicePresets && state.voicePresets[explicitKey])
      ? explicitKey
      : state.activeVoicePreset;
    if (!targetKey || !state.voicePresets[targetKey]) return;
    const displayName = getPresetDisplayName(targetKey);

    openConfirmDialog({
      title: `Delete "${displayName}"?`,
      subtitle: 'This voice preset will be permanently removed.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        const curKeys = Object.keys(state.voicePresets || {});
        if (curKeys.length <= 1 || !state.voicePresets[targetKey]) return;
        const wasActive = targetKey === state.activeVoicePreset;
        const idx = curKeys.indexOf(targetKey);
        const targetId = (state.voicePresets[targetKey] && state.voicePresets[targetKey].id) || '';
        delete state.voicePresets[targetKey];
        const matchesDeleted = (ref) => Boolean(ref && (ref === targetKey || (targetId && ref === targetId)));
        if (Array.isArray(state.personas)) {
          state.personas.forEach((p) => {
            if (p && matchesDeleted(p.linkedVoice)) p.linkedVoice = '';
          });
        }
        if (state.personaDraft && matchesDeleted(state.personaDraft.linkedVoice)) {
          state.personaDraft.linkedVoice = '';
        }
        const remaining = Object.keys(state.voicePresets || {});
        if (remaining.length === 0) return;
        if (wasActive) {
          const nextKey = remaining[Math.min(Math.max(0, idx), remaining.length - 1)];
          selectVoicePresetByKey(nextKey);
        } else {
          syncAudioPanelUI();
          persistSettings(true);
        }
        if (ui.syncPersonaUI) ui.syncPersonaUI();
        showToast(`Deleted: ${displayName}`);
      }
    });
  }

  function ensureVoicePresetContextMenu() {
    injectAudioPanelExtraStyles();
    if (voicePresetCtxMenuEl && voicePresetCtxBackdropEl) return;

    const releaseHoldGuard = () => {
      if (!ui.ctxHoldState.pointerDown) return;
      ui.ctxHoldState.pointerDown = false;
      ui.ctxHoldState.ignoreBackdropUntil = Date.now() + 280;
    };
    window.addEventListener('pointerup', releaseHoldGuard, { passive: true });
    window.addEventListener('pointercancel', releaseHoldGuard, { passive: true });
    window.addEventListener('touchend', releaseHoldGuard, { passive: true });
    window.addEventListener('touchcancel', releaseHoldGuard, { passive: true });

    voicePresetCtxBackdropEl = document.createElement('div');
    voicePresetCtxBackdropEl.id = 'voicePresetCtxBackdrop';
    voicePresetCtxBackdropEl.className = 'ctx-backdrop voice-preset-ctx-backdrop';
    voicePresetCtxBackdropEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (ui.ctxHoldState.pointerDown || Date.now() < ui.ctxHoldState.ignoreBackdropUntil) return;
      closeVoicePresetContextMenu();
    });
    voicePresetCtxBackdropEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    voicePresetCtxMenuEl = document.createElement('div');
    voicePresetCtxMenuEl.id = 'voicePresetCtxMenu';
    voicePresetCtxMenuEl.className = 'ctx-menu ios-ctx-menu voice-preset-ctx-menu';
    voicePresetCtxMenuEl.setAttribute('role', 'menu');
    voicePresetCtxMenuEl.setAttribute('aria-label', 'Preset actions');
    voicePresetCtxMenuEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    appShell.appendChild(voicePresetCtxBackdropEl);
    appShell.appendChild(voicePresetCtxMenuEl);
  }

  function isVoicePresetContextMenuOpen() {
    return Boolean(voicePresetCtxMenuEl && voicePresetCtxMenuEl.classList.contains('open'));
  }

  function closeVoicePresetContextMenu() {
    if (voicePresetCtxMenuEl) voicePresetCtxMenuEl.classList.remove('open');
    if (voicePresetCtxBackdropEl) voicePresetCtxBackdropEl.classList.remove('visible');
    if (voicePresetCtxAnchorEl) {
      voicePresetCtxAnchorEl.classList.remove('ctx-active');
      voicePresetCtxAnchorEl = null;
    }
    if (voicePresetSelectBtn) voicePresetSelectBtn.classList.remove('ctx-active');
    if (personaSelectBtn) personaSelectBtn.classList.remove('ctx-active');
  }

  function openVoicePresetContextMenu(anchorEl, kind = 'voice', opts = null) {
    if (state.micState !== 'idle' || !anchorEl) return;
    ensureVoicePresetContextMenu();
    closePopover();
    if (voicePresetCtxAnchorEl && voicePresetCtxAnchorEl !== anchorEl) {
      voicePresetCtxAnchorEl.classList.remove('ctx-active');
    }

    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    const cfgOpts = opts && typeof opts === 'object' ? opts : {};
    if (cfgOpts.fromHold) {
      ui.ctxHoldState.pointerDown = true;
      ui.ctxHoldState.ignoreBackdropUntil = Date.now() + 360;
    }

    const isPersonaCtx = kind === 'persona';
    const isLinkedVoiceCtx = kind === 'linkedVoice';
    const targetPersonaIdx = isPersonaCtx
      ? (Number.isInteger(cfgOpts.targetIdx) ? cfgOpts.targetIdx : state.activePersonaIndex)
      : null;
    const targetVoiceKey = isLinkedVoiceCtx
      ? ((cfgOpts.targetKey && state.voicePresets && state.voicePresets[cfgOpts.targetKey]) ? cfgOpts.targetKey : '')
      : (!isPersonaCtx
        ? ((cfgOpts.targetKey && state.voicePresets && state.voicePresets[cfgOpts.targetKey]) ? cfgOpts.targetKey : state.activeVoicePreset)
        : null);

    const lockNonNew = isLinkedVoiceCtx && !targetVoiceKey;
    const canDelete = isPersonaCtx
      ? (Array.isArray(state.personas) && state.personas.length > 1)
      : (!lockNonNew && Object.keys(state.voicePresets || {}).length > 1);
    const importDisabled = isPersonaCtx && Boolean(ui.isPersonaCardBusy && ui.isPersonaCardBusy());

    voicePresetCtxMenuEl.setAttribute(
      'aria-label',
      isPersonaCtx ? 'Persona actions' : (isLinkedVoiceCtx ? 'Linked voice actions' : 'Voice preset actions')
    );

    const lockCls = lockNonNew ? ' is-disabled' : '';
    const lockAttr = lockNonNew ? ' disabled aria-disabled="true"' : '';
    const editVoiceSvg = '<svg viewBox="0 0 24 24"><line x1="4" y1="7" x2="20" y2="7"></line><line x1="4" y1="17" x2="20" y2="17"></line><circle cx="9" cy="7" r="2.2"></circle><circle cx="15" cy="17" r="2.2"></circle></svg>';

    const editActionHtml = isLinkedVoiceCtx
      ? `
      <button type="button" class="vp-ctx-item${lockCls}" role="menuitem" data-vp-action="edit"${lockAttr}>
        <span>Edit</span>
        <span class="vp-ctx-icon" aria-hidden="true">${editVoiceSvg}</span>
      </button>`
      : '';

    const extraActionsHtml = isPersonaCtx
      ? `
        <button type="button" class="vp-ctx-item${importDisabled ? ' is-disabled' : ''}" role="menuitem" data-vp-action="import"${importDisabled ? ' disabled aria-disabled="true"' : ''}>
          <span>Import (PNG, JSON)</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.import}</span>
        </button>
        <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="share">
          <span>Share (PNG)</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.share}</span>
        </button>
      `
      : `
        <button type="button" class="vp-ctx-item${lockCls}" role="menuitem" data-vp-action="copy-settings"${lockAttr}>
          <span>Copy Settings</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.copy}</span>
        </button>
        <button type="button" class="vp-ctx-item${lockCls}" role="menuitem" data-vp-action="paste-settings"${lockAttr}>
          <span>Paste Settings</span>
          <span class="vp-ctx-icon" aria-hidden="true">${ICONS.paste}</span>
        </button>
      `;

    voicePresetCtxMenuEl.innerHTML = `
      <button type="button" class="vp-ctx-item" role="menuitem" data-vp-action="new">
        <span>New</span>
        <span class="vp-ctx-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg></span>
      </button>${editActionHtml}
      <button type="button" class="vp-ctx-item${lockCls}" role="menuitem" data-vp-action="rename"${lockAttr}>
        <span>Rename</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.editPencil}</span>
      </button>
      <button type="button" class="vp-ctx-item${lockCls}" role="menuitem" data-vp-action="duplicate"${lockAttr}>
        <span>Duplicate</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.copy}</span>
      </button>
      <button type="button" class="vp-ctx-item is-danger${canDelete ? '' : ' is-disabled'}" role="menuitem" data-vp-action="delete"${canDelete ? '' : ' disabled aria-disabled="true"'}>
        <span>Delete</span>
        <span class="vp-ctx-icon" aria-hidden="true">${ICONS.trash}</span>
      </button>
      <div class="ctx-divider" role="separator"></div>
      ${extraActionsHtml}
    `;

    voicePresetCtxMenuEl.querySelectorAll('[data-vp-action]').forEach((itemBtn) => {
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (itemBtn.disabled) return;
        const action = itemBtn.dataset.vpAction;
        closeVoicePresetContextMenu();
        if (action === 'new') {
          if (isPersonaCtx) { if (ui.createNewDefaultPersona) ui.createNewDefaultPersona(); }
          else createNewDefaultVoicePreset({ linkToPersonaDraft: isLinkedVoiceCtx });
        } else if (action === 'edit') {
          if (targetVoiceKey && state.voicePresets && state.voicePresets[targetVoiceKey]) {
            if (state.activeVoicePreset !== targetVoiceKey) {
              selectVoicePresetByKey(targetVoiceKey, { source: 'manual' });
            }
            setBottomPanel('audio');
          }
        } else if (action === 'rename') {
          if (isPersonaCtx) { if (ui.renameActivePersona) ui.renameActivePersona(targetPersonaIdx); }
          else renameActiveVoicePreset(targetVoiceKey);
        } else if (action === 'duplicate') {
          if (isPersonaCtx) { if (ui.duplicateActivePersona) ui.duplicateActivePersona(targetPersonaIdx); }
          else duplicateActiveVoicePreset(targetVoiceKey, { linkToPersonaDraft: isLinkedVoiceCtx });
        } else if (action === 'delete') {
          if (isPersonaCtx) { if (ui.requestDeleteActivePersona) ui.requestDeleteActivePersona(targetPersonaIdx); }
          else requestDeleteActiveVoicePreset(targetVoiceKey);
        } else if (action === 'import') {
          if (ui.openPersonaCardImportPicker) ui.openPersonaCardImportPicker(targetPersonaIdx);
        } else if (action === 'share') {
          if (ui.openCardExportModal) ui.openCardExportModal(targetPersonaIdx);
        } else if (action === 'copy-settings') {
          copyVoicePresetSettingsToClipboard(targetVoiceKey);
        } else if (action === 'paste-settings') {
          pasteVoicePresetSettingsFromClipboard({ linkToPersonaDraft: isLinkedVoiceCtx });
        }
      });
    });

    const shellRect = appShell.getBoundingClientRect();
    const rect = anchorEl.getBoundingClientRect();
    const menuW = voicePresetCtxMenuEl.offsetWidth || 224;
    const menuH = voicePresetCtxMenuEl.scrollHeight || voicePresetCtxMenuEl.offsetHeight || 220;
    const gap = 8;
    const topSafe = Math.max(12, Math.ceil(getTopSafeInsetPx()) + 8);
    const bottomSafe = 16;

    const spaceBelow = shellRect.bottom - rect.bottom - bottomSafe - gap;
    const spaceAbove = rect.top - shellRect.top - topSafe - gap;
    const openAbove = spaceBelow < menuH && spaceAbove > spaceBelow;

    let topPx;
    if (openAbove) {
      topPx = Math.max(topSafe, Math.round(rect.top - shellRect.top - menuH - gap));
      voicePresetCtxMenuEl.style.transformOrigin = 'bottom center';
    } else {
      const maxTop = Math.max(topSafe, Math.round(shellRect.height - menuH - bottomSafe));
      topPx = Math.min(maxTop, Math.max(topSafe, Math.round(rect.bottom - shellRect.top + gap)));
      voicePresetCtxMenuEl.style.transformOrigin = 'top center';
    }

    const anchorCenterX = (rect.left - shellRect.left) + (rect.width / 2);
    const rawLeft = rect.width <= 64
      ? ((rect.right - shellRect.left) - menuW)
      : (anchorCenterX - menuW / 2);
    const leftPx = Math.max(12, Math.min(Math.round(rawLeft), Math.round(shellRect.width - menuW - 12)));

    voicePresetCtxMenuEl.style.top = `${topPx}px`;
    voicePresetCtxMenuEl.style.left = `${leftPx}px`;

    voicePresetCtxAnchorEl = anchorEl;
    anchorEl.classList.add('ctx-active');
    voicePresetCtxBackdropEl.classList.add('visible');
    voicePresetCtxMenuEl.classList.add('open');
  }

  function attachVoicePresetLongPress(btnEl) {
    if (!btnEl || btnEl._voicePresetLongPressBound) return;
    btnEl._voicePresetLongPressBound = true;

    let holdTimer = null;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;

    const clearHoldTimer = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const endPointerTracking = () => {
      clearHoldTimer();
      activePointerId = null;
      if (ui.ctxHoldState.pointerDown) {
        ui.ctxHoldState.pointerDown = false;
        ui.ctxHoldState.ignoreBackdropUntil = Date.now() + 260;
      }
      if (longPressFired) {
        ui.suppressClickUntil.voicePreset = Date.now() + 450;
      }
    };

    btnEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearHoldTimer();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      longPressFired = false;
      ui.ctxHoldState.pointerDown = false;
      ui.suppressClickUntil.voicePreset = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        ui.ctxHoldState.pointerDown = true;
        ui.suppressClickUntil.voicePreset = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        openVoicePresetContextMenu(btnEl);
      }, VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > VOICE_PRESET_MOVE_CANCEL_PX) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('pointerup', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointercancel', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endPointerTracking();
    }, { passive: true });

    btnEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && holdTimer) {
        clearHoldTimer();
        activePointerId = null;
      }
    }, { passive: true });

    window.addEventListener('pointerup', () => {
      if (activePointerId !== null || ui.ctxHoldState.pointerDown) {
        endPointerTracking();
      }
    }, { passive: true });

    window.addEventListener('pointercancel', () => {
      if (activePointerId !== null || ui.ctxHoldState.pointerDown) {
        endPointerTracking();
      }
    }, { passive: true });

    if (audioPanelScrollEl) {
      audioPanelScrollEl.addEventListener('scroll', () => {
        if (holdTimer) {
          clearHoldTimer();
          activePointerId = null;
        }
      }, { passive: true });
    }

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Capture-phase guard guarantees normal dropdown never opens after hold-and-press
    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < ui.suppressClickUntil.voicePreset) {
        longPressFired = false;
        ui.suppressClickUntil.voicePreset = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function attachAudioCloseLongPress(btnEl) {
    if (!btnEl || btnEl._audioCloseLongPressBound) return;
    btnEl._audioCloseLongPressBound = true;

    let holdTimer = null;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;
    let suppressClickUntil = 0;

    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const endTracking = () => {
      clearHold();
      activePointerId = null;
      if (longPressFired) {
        suppressClickUntil = Date.now() + 450;
      }
    };

    btnEl.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      clearHold();
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      longPressFired = false;
      suppressClickUntil = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        suppressClickUntil = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        closePopover();
        closeVoicePresetContextMenu();
        if (APP.inspector && typeof APP.inspector.open === 'function') {
          APP.inspector.open();
        }
      }, VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > VOICE_PRESET_MOVE_CANCEL_PX) {
        clearHold();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('pointerup', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endTracking();
    }, { passive: true });

    btnEl.addEventListener('pointercancel', (e) => {
      if (activePointerId !== null && e.pointerId !== activePointerId) return;
      endTracking();
    }, { passive: true });

    btnEl.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && holdTimer) {
        clearHold();
        activePointerId = null;
      }
    }, { passive: true });

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < suppressClickUntil) {
        longPressFired = false;
        suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function readAudioFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read audio file'));
      reader.readAsDataURL(file);
    });
  }

  function renderVoiceSamplesList() {
    if (!ttsSamplesListEl) return;
    const samples = Array.isArray(state.voiceDraft.samples) ? state.voiceDraft.samples : [];
    ttsSamplesListEl.innerHTML = '';

    if (customSampleBadgeEl) {
      customSampleBadgeEl.textContent = samples.length > 0 ? `${samples.length}/${MAX_VOICE_SAMPLES}` : 'None';
    }

    samples.forEach((smp) => {
      const row = document.createElement('div');
      row.className = 'audio-sample-row';
      const kb = smp.size > 0 ? ` (${Math.max(1, Math.round(smp.size / 1024))} KB)` : '';
      const nameEl = document.createElement('span');
      nameEl.className = 'audio-sample-name';
      nameEl.textContent = `${smp.name || 'sample.mp3'}${kb}`;

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'audio-sample-rm';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', 'Remove sample');
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        state.voiceDraft.samples = (state.voiceDraft.samples || []).filter((x) => x.id !== smp.id);
        syncAudioPanelUI();
        persistSettings();
      });

      row.appendChild(nameEl);
      row.appendChild(rmBtn);
      ttsSamplesListEl.appendChild(row);
    });
  }

  async function handleVoiceSamplesPicked(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!Array.isArray(state.voiceDraft.samples)) state.voiceDraft.samples = [];
    const files = Array.from(fileList);
    let added = 0;

    for (let i = 0; i < files.length; i++) {
      if (state.voiceDraft.samples.length >= MAX_VOICE_SAMPLES) {
        showToast(`Maximum ${MAX_VOICE_SAMPLES} samples allowed`);
        break;
      }
      const f = files[i];
      if (!f) continue;
      if (f.size > MAX_VOICE_SAMPLE_BYTES) {
        showToast(`${f.name}: exceeds 6 MB limit`);
        continue;
      }
      const mime = (f.type || '').toLowerCase();
      const okAudio = mime.startsWith('audio/') || /\.(?:mp3|wav|m4a|ogg|aac)$/i.test(f.name || '');
      if (!okAudio) {
        showToast(`${f.name}: select an MP3 or WAV file`);
        continue;
      }
      try {
        const dataUrl = await readAudioFileAsDataUrl(f);
        if (!/^data:audio\//i.test(dataUrl)) {
          showToast(`${f.name}: invalid audio format`);
          continue;
        }
        state.voiceDraft.samples.push({
          id: 'smp-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
          name: f.name || `sample-${state.voiceDraft.samples.length + 1}.mp3`,
          size: f.size || 0,
          dataUrl
        });
        added += 1;
      } catch (_) {
        showToast(`Failed to read ${f.name}`);
      }
    }

    if (added > 0) {
      stopTtsOnManualVoiceChange('manual_voice_change');
      syncAudioPanelUI();
      persistSettings();
      showToast(`Loaded samples: ${state.voiceDraft.samples.length}`);
    }
  }

  function syncScriptActionButtons() {
    const effTtsId = getEffectiveVoiceTtsId();
    const ep = typeof getVoiceEndpointConfig === 'function' ? getVoiceEndpointConfig(state.voiceDraft) : null;
    const caps = getTtsProfile(effTtsId).caps;
    const isMicLocked = state.micState !== 'idle';
    const supported = Boolean(caps.sampleTranscript && (!ep || ep.isOpenRouter));
    const hasText = Boolean(ttsSampleTranscriptInput && ttsSampleTranscriptInput.value.length > 0);

    if (ttsScriptClearBtn) {
      const dis = !supported || isMicLocked || !hasText;
      ttsScriptClearBtn.disabled = dis;
      if (dis) ttsScriptClearBtn.setAttribute('aria-disabled', 'true');
      else ttsScriptClearBtn.removeAttribute('aria-disabled');
    }
    if (ttsScriptPasteBtn) {
      const dis = !supported || isMicLocked;
      ttsScriptPasteBtn.disabled = dis;
      if (dis) ttsScriptPasteBtn.setAttribute('aria-disabled', 'true');
      else ttsScriptPasteBtn.removeAttribute('aria-disabled');
    }
  }

  function cancelVoiceDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const saved = state.voicePresets && state.voicePresets[state.activeVoicePreset];
    if (!saved) return;
    const prevTtsId = state.ttsId;
    const prevDraft = state.voiceDraft;
    const nextTtsId = inferBasePresetTtsId(saved, state.ttsId);
    if (!saved.ttsId && nextTtsId) {
      saved.ttsId = nextTtsId;
    }
    const nextDraft = normalizeVoicePreset(Object.assign({}, saved, { ttsId: nextTtsId }), saved);
    nextDraft.ttsId = nextTtsId;
    const synthesisChanged = hasVoiceSynthesisDiverged(prevDraft, prevTtsId, nextDraft, nextTtsId);
    if (synthesisChanged) {
      stopTtsOnManualVoiceChange('manual_voice_change');
    }
    state.ttsId = nextTtsId;
    state.voiceDraft = nextDraft;
    APP.tts.ensureValidVoice();
    syncAudioPanelUI();
    if (!synthesisChanged) {
      APP.tts.applyLiveSpeed();
      scheduleLiveDspRepatch(true);
    }
    persistSettings(true);
    showToast('Changes canceled');
  }

  function saveVoiceDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    closeVoicePresetContextMenu();
    const normalized = captureLiveVoiceDraft();
    state.voiceDraft = normalized;
    state.voicePresets[state.activeVoicePreset] = normalizeVoicePreset(normalized, normalized);
    syncAudioPanelUI();
    persistSettings(true);

    const label = normalized.name || state.activeVoicePreset;
    showToast(`Saved: ${label}`);
  }

  function syncAudioDirtyBar() {
    const saved = state.voicePresets && state.voicePresets[state.activeVoicePreset];
    const dirty = isVoiceDraftDirty(state.voiceDraft, saved, state.ttsId);
    setFabClusterExpanded(audioPanelFabCluster, dirty);

    if (dirty && !wasAudioDraftDirty) {
      triggerFabMainRecoil(audioPanelCloseBtn, audioPanel);
    }
    wasAudioDraftDirty = dirty;
  }

  function ensureUnifiedAudioPanelFields() {
    if (audioPanelBuilt || !audioPanel) return;
    audioPanelBuilt = true;
    injectAudioPanelExtraStyles();

    audioPanelCloseBtn = document.getElementById('audioPanelCloseBtn');
    if (audioPanelCloseBtn) {
      attachAudioCloseLongPress(audioPanelCloseBtn);
      audioPanelCloseBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        setBottomPanel(null);
      });
    }
    audioFabCancelBtn = document.getElementById('audioFabCancelBtn');
    if (audioFabCancelBtn) {
      audioFabCancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelVoiceDraftChanges();
      });
    }
    audioFabDoneBtn = document.getElementById('audioFabDoneBtn');
    if (audioFabDoneBtn) {
      audioFabDoneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        saveVoiceDraftChanges();
      });
    }
    voicePresetSelectBtn = document.getElementById('voicePresetSelectBtn');
    voicePresetSelectLabel = document.getElementById('voicePresetSelectLabel');
    voicePresetMoreBtn = document.getElementById('voicePresetMoreBtn');
    if (voicePresetMoreBtn) {
      voicePresetMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (isVoicePresetContextMenuOpen() && voicePresetCtxAnchorEl === voicePresetMoreBtn) {
          closeVoicePresetContextMenu();
          return;
        }
        openVoicePresetContextMenu(voicePresetMoreBtn, 'voice');
      });
    }
    presetSettingsAccordionBtn = document.getElementById('presetSettingsAccordionBtn');
    presetSettingsCollapse = document.getElementById('presetSettingsCollapse');
    audioBaseCardEl = document.getElementById('audioBaseCard');
    advancedSettingsAccordionEl = document.getElementById('advancedSettingsAccordion');
    advancedSettingsAccordionBtn = document.getElementById('advancedSettingsAccordionBtn');
    advancedSettingsCollapse = document.getElementById('advancedSettingsCollapse');
    audioVoiceRowEl = document.getElementById('audioVoiceRow');
    voiceSelectBtnEl = document.getElementById('voiceSelectBtn');
    audioProviderFieldsEl = document.getElementById('audioProviderFields');
    audioSlidersContainerEl = document.getElementById('audioSlidersContainer');
    tagPackAccordionEl = document.getElementById('tagPackAccordion');
    tagPackAccordionBtn = document.getElementById('tagPackAccordionBtn');
    tagPackAccordionCollapse = document.getElementById('tagPackAccordionCollapse');
    tagPackEnabledToggleBtn = document.getElementById('tagPackEnabledToggle');
    tagPackEnabledValEl = document.getElementById('tagPackEnabledVal');
    tagPackControlsWrapEl = document.getElementById('tagPackControlsWrap');
    tagPackFishOverrideSectionEl = document.getElementById('tagPackFishOverrideSection');
    tagPackFishOverrideToggleBtn = document.getElementById('tagPackFishOverrideToggle');
    tagPackFishOverrideToggleValEl = document.getElementById('tagPackFishOverrideToggleVal');
    tagPackFishOverrideRowEl = document.getElementById('tagPackFishOverrideRow');
    tagPackFishOverrideBtnEl = document.getElementById('tagPackFishOverrideBtn');
    tagPackFishOverridePreviewEl = document.getElementById('tagPackFishOverridePreview');
    tagPackDynamicsSectionEl = document.getElementById('tagPackDynamicsSection');
    tagPackReactivityRowEl = document.getElementById('tagPackReactivityRow');
    tagPackReactivityBtnEl = document.getElementById('tagPackReactivityBtn');
    tagPackReactivityLabelEl = document.getElementById('tagPackReactivityLabel');
    tagPackTransitionRowEl = document.getElementById('tagPackTransitionRow');
    tagPackTransitionBtnEl = document.getElementById('tagPackTransitionBtn');
    tagPackTransitionLabelEl = document.getElementById('tagPackTransitionLabel');
    tagPackFxRateRowEl = document.getElementById('tagPackFxRateRow');
    tagPackFxRateBtnEl = document.getElementById('tagPackFxRateBtn');
    tagPackFxRateLabelEl = document.getElementById('tagPackFxRateLabel');
    tagPackStageEls = Object.create(null);
    (TAG_PACK_STAGES || []).forEach((st) => {
      tagPackStageEls[st.id] = {
        section: document.getElementById(`tagPackStageSection-${st.id}`),
        onlyRow: document.getElementById(`tagPackOnlyRow-${st.id}`),
        onlyToggle: document.getElementById(`tagPackOnlyToggle-${st.id}`),
        onlyVal: document.getElementById(`tagPackOnlyVal-${st.id}`),
        fieldWrap: document.getElementById(`tagPackStageFieldWrap-${st.id}`),
        preview: document.getElementById(`tagPackStagePreview-${st.id}`)
      };
    });
    tagPackGeminiSectionEl = document.getElementById('tagPackGeminiSection');
    tagPackTtsSystemPromptRowEl = document.getElementById('tagPackTtsSystemPromptRow');
    tagPackTtsSystemPromptBtnEl = document.getElementById('tagPackTtsSystemPromptBtn');
    tagPackTtsSystemPromptPreviewEl = document.getElementById('tagPackTtsSystemPromptPreview');
    tagPackVoiceDirectionRowEl = document.getElementById('tagPackVoiceDirectionRow');
    tagPackVoiceDirectionBtnEl = document.getElementById('tagPackVoiceDirectionBtn');
    tagPackVoiceDirectionPreviewEl = document.getElementById('tagPackVoiceDirectionPreview');
    dspAccordionBtn = document.getElementById('dspAccordionBtn');
    dspAccordionCollapse = document.getElementById('dspAccordionCollapse');
    dspAccordionBody = document.getElementById('dspAccordionBody');

    attachVoicePresetLongPress(voicePresetSelectBtn);

    if (presetSettingsAccordionBtn && presetSettingsCollapse) {
      presetSettingsAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(presetSettingsAccordionBtn, presetSettingsCollapse);
      });
    }

    if (advancedSettingsAccordionBtn && advancedSettingsCollapse) {
      advancedSettingsAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(advancedSettingsAccordionBtn, advancedSettingsCollapse);
      });
    }

    // Dynamic Tag Pack sub-accordion: Enabled switch + Dynamics + 5 Stage cards (Use these tags only + 3-line modal preview)
    if (tagPackAccordionBtn && tagPackAccordionCollapse) {
      tagPackAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(tagPackAccordionBtn, tagPackAccordionCollapse);
      });
    }

    if (tagPackEnabledToggleBtn) {
      tagPackEnabledToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || tagPackEnabledToggleBtn.disabled) return;
        state.voiceDraft.tagPackEnabled = !(state.voiceDraft.tagPackEnabled !== false);
        syncAudioPanelUI();
        persistSettings();
      });
    }

    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || tagPackFishOverrideToggleBtn.disabled) return;
        const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
        // Auto tagging On <-> fishOverrideEnabled=false; Auto tagging Off <-> fishOverrideEnabled=true (custom Tagging Instructions)
        nextTp.fishOverrideEnabled = !Boolean(nextTp.fishOverrideEnabled);
        state.voiceDraft.tagPack = normalizeTagPack(nextTp);
        syncAudioPanelUI();
        persistSettings();
      });
    }

    if (tagPackFishOverrideRowEl) {
      tagPackFishOverrideRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackFishOverrideBtn')) return;
        if (tagPackFishOverrideBtnEl && tagPackFishOverrideBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackFishOverrideEditor();
      });
    }

    if (tagPackFishOverrideBtnEl) {
      tagPackFishOverrideBtnEl.addEventListener('click', (e) => {
        if (tagPackFishOverrideBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackFishOverrideEditor();
      });
    }

    if (tagPackTtsSystemPromptRowEl) {
      tagPackTtsSystemPromptRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackTtsSystemPromptBtn')) return;
        if (tagPackTtsSystemPromptBtnEl && tagPackTtsSystemPromptBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackTtsSystemPromptEditor();
      });
    }

    if (tagPackTtsSystemPromptBtnEl) {
      tagPackTtsSystemPromptBtnEl.addEventListener('click', (e) => {
        if (tagPackTtsSystemPromptBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackTtsSystemPromptEditor();
      });
    }

    if (tagPackVoiceDirectionRowEl) {
      tagPackVoiceDirectionRowEl.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#tagPackVoiceDirectionBtn')) return;
        if (tagPackVoiceDirectionBtnEl && tagPackVoiceDirectionBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackVoiceDirectionEditor();
      });
    }

    if (tagPackVoiceDirectionBtnEl) {
      tagPackVoiceDirectionBtnEl.addEventListener('click', (e) => {
        if (tagPackVoiceDirectionBtnEl.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        openTagPackVoiceDirectionEditor();
      });
    }

    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (!els) return;

      if (els.onlyToggle) {
        els.onlyToggle.addEventListener('click', () => {
          if (state.micState !== 'idle' || els.onlyToggle.disabled) return;
          const nextTp = normalizeTagPack(state.voiceDraft.tagPack);
          const curStage = nextTp.stages[st.id];
          if (!curStage || parseStageTagsInput(curStage.tags).mode !== 'custom') return;
          curStage.only = !Boolean(curStage.only);
          state.voiceDraft.tagPack = normalizeTagPack(nextTp);
          syncAudioPanelUI();
          persistSettings();
        });
      }

      if (els.fieldWrap) {
        els.fieldWrap.addEventListener('click', (e) => {
          if (e.target === els.preview) return;
          e.preventDefault();
          e.stopPropagation();
          openTagPackStageEditor(st.id);
        });
      }

      if (els.preview) {
        let stDownX = 0;
        let stDownY = 0;
        let stScrollTop = 0;
        let stMoved = false;

        els.preview.addEventListener('pointerdown', (e) => {
          stDownX = e.clientX;
          stDownY = e.clientY;
          stScrollTop = els.preview.scrollTop;
          stMoved = false;
        }, { passive: true });

        els.preview.addEventListener('pointermove', (e) => {
          if (
            Math.hypot(e.clientX - stDownX, e.clientY - stDownY) > 8 ||
            Math.abs(els.preview.scrollTop - stScrollTop) > 2
          ) {
            stMoved = true;
          }
        }, { passive: true });

        els.preview.addEventListener('focus', () => {
          try { els.preview.blur(); } catch (_) {}
        });

        els.preview.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (stMoved) {
            stMoved = false;
            return;
          }
          openTagPackStageEditor(st.id);
        });
      }
    });

    // Touch-safe double-tap reset on Speed (autosaves to active preset) & Pitch (draft only)
    const speedHead = document.querySelector('#audioSpeedSection .section-label');
    if (speedSlider) {
      speedSlider._isResetLocked = attachDoubleTapReset(speedSlider, speedHead, () => {
        state.voiceDraft.speed = 1.00;
        if (state.voicePresets[state.activeVoicePreset]) {
          state.voicePresets[state.activeVoicePreset].speed = 1.00;
        }
        syncAudioPanelUI();
        APP.tts.applyLiveSpeed();
        persistSettings(true);
      });
    }

    const pitchHead = document.querySelector('#pitchSliderBlock .section-label');
    if (pitchSlider) {
      pitchSlider._isResetLocked = attachDoubleTapReset(pitchSlider, pitchHead, () => {
        state.voiceDraft.pitch = 1.00;
        syncAudioPanelUI();
        persistSettings();
        scheduleLiveDspRepatch(true);
      });
    }

    // Dynamic provider fields inside #audioProviderFields: Voice ID, Custom Sample nested accordion, Seed
    if (audioProviderFieldsEl) {
      // 1. Voice ID row
      ttsVoiceIdRow = document.createElement('div');
      ttsVoiceIdRow.className = 'audio-field-row';
      ttsVoiceIdRow.id = 'ttsVoiceIdRow';
      ttsVoiceIdRow.innerHTML = '<label class="audio-field-label" for="ttsVoiceIdInput">Voice ID</label>';
      ttsVoiceIdInput = document.createElement('input');
      ttsVoiceIdInput.type = 'text';
      ttsVoiceIdInput.id = 'ttsVoiceIdInput';
      ttsVoiceIdInput.className = 'audio-input';
      ttsVoiceIdInput.placeholder = 'Reference ID';
      ttsVoiceIdInput.autocomplete = 'off';
      ttsVoiceIdInput.spellcheck = false;
      ttsVoiceIdInput.addEventListener('input', () => {
        const nextVal = ttsVoiceIdInput.value.trim();
        if (nextVal !== state.voiceDraft.voiceId) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.voiceId = nextVal;
        syncAudioDirtyBar();
        persistSettings();
      });
      ttsVoiceIdRow.appendChild(ttsVoiceIdInput);

      // 2. Nested Custom Sample Accordion
      customSampleAccordionEl = document.createElement('div');
      customSampleAccordionEl.className = 'audio-nested-accordion';
      customSampleAccordionEl.id = 'customSampleAccordion';

      customSampleAccordionBtn = document.createElement('button');
      customSampleAccordionBtn.type = 'button';
      customSampleAccordionBtn.id = 'customSampleAccordionBtn';
      customSampleAccordionBtn.className = 'audio-nested-trigger';
      customSampleAccordionBtn.setAttribute('aria-expanded', 'false');
      customSampleAccordionBtn.setAttribute('aria-controls', 'customSampleCollapse');
      customSampleAccordionBtn.innerHTML = `
        <span class="audio-nested-title-wrap">
          <span>Custom Sample</span>
          <span class="audio-nested-hint" id="customSampleBadge">None</span>
        </span>
        <svg class="chev" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>
      `;
      customSampleBadgeEl = customSampleAccordionBtn.querySelector('#customSampleBadge');

      customSampleCollapseEl = document.createElement('div');
      customSampleCollapseEl.className = 'audio-nested-collapse';
      customSampleCollapseEl.id = 'customSampleCollapse';

      const customSampleInner = document.createElement('div');
      customSampleInner.className = 'audio-nested-inner';

      const customSampleBody = document.createElement('div');
      customSampleBody.className = 'audio-nested-body';
      customSampleBody.id = 'customSampleBody';

      const samplesRow = document.createElement('div');
      samplesRow.className = 'audio-field-row';
      samplesRow.innerHTML = '<span class="audio-field-label">Audio Files</span>';

      ttsSamplesAddBtn = document.createElement('button');
      ttsSamplesAddBtn.type = 'button';
      ttsSamplesAddBtn.id = 'ttsSamplesAddBtn';
      ttsSamplesAddBtn.className = 'audio-file-btn';
      ttsSamplesAddBtn.textContent = '+ Add Sample';
      ttsSamplesAddBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || ttsSamplesAddBtn.disabled) return;
        ttsSamplesFileInput.value = '';
        ttsSamplesFileInput.click();
      });

      ttsSamplesFileInput = document.createElement('input');
      ttsSamplesFileInput.type = 'file';
      ttsSamplesFileInput.id = 'ttsSamplesFileInput';
      ttsSamplesFileInput.accept = 'audio/mpeg,audio/mp3,audio/wav,.mp3,.wav';
      ttsSamplesFileInput.multiple = true;
      ttsSamplesFileInput.style.display = 'none';
      ttsSamplesFileInput.addEventListener('change', () => {
        if (ttsSamplesFileInput.files && ttsSamplesFileInput.files.length > 0) {
          handleVoiceSamplesPicked(ttsSamplesFileInput.files);
        }
        ttsSamplesFileInput.value = '';
      });

      samplesRow.appendChild(ttsSamplesAddBtn);
      samplesRow.appendChild(ttsSamplesFileInput);

      ttsSamplesListEl = document.createElement('div');
      ttsSamplesListEl.className = 'audio-samples-list';
      ttsSamplesListEl.id = 'ttsSamplesList';

      const overrideNote = document.createElement('div');
      overrideNote.className = 'audio-override-note';
      overrideNote.textContent = 'Loaded samples override Voice ID.';

      ttsTranscriptWrap = document.createElement('div');
      ttsTranscriptWrap.className = 'audio-field-stack';
      ttsTranscriptWrap.id = 'ttsTranscriptWrap';
      ttsTranscriptWrap.innerHTML = '<label class="audio-field-label" for="ttsSampleTranscriptInput">Script</label>';

      const scriptRow = document.createElement('div');
      scriptRow.className = 'audio-script-row';

      ttsSampleTranscriptInput = document.createElement('textarea');
      ttsSampleTranscriptInput.id = 'ttsSampleTranscriptInput';
      ttsSampleTranscriptInput.className = 'audio-textarea';
      ttsSampleTranscriptInput.rows = 3;
      ttsSampleTranscriptInput.placeholder = 'Sample transcript (optional)...';
      ttsSampleTranscriptInput.addEventListener('input', () => {
        if (ttsSampleTranscriptInput.value !== state.voiceDraft.sampleTranscript) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.sampleTranscript = ttsSampleTranscriptInput.value;
        syncScriptActionButtons();
        syncAudioDirtyBar();
        persistSettings();
      });

      const scriptActions = document.createElement('div');
      scriptActions.className = 'audio-script-actions';

      ttsScriptClearBtn = document.createElement('button');
      ttsScriptClearBtn.type = 'button';
      ttsScriptClearBtn.id = 'ttsScriptClearBtn';
      ttsScriptClearBtn.className = 'audio-script-icon-btn';
      ttsScriptClearBtn.setAttribute('aria-label', 'Clear script');
      ttsScriptClearBtn.title = 'Clear';
      ttsScriptClearBtn.innerHTML = CLEAR_X_ICON;
      ttsScriptClearBtn.addEventListener('pointerdown', (e) => {
        if (state.micState !== 'idle' || ttsScriptClearBtn.disabled) return;
        e.preventDefault();
      });
      ttsScriptClearBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || ttsScriptClearBtn.disabled) return;
        if (state.voiceDraft.sampleTranscript) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        ttsSampleTranscriptInput.value = '';
        state.voiceDraft.sampleTranscript = '';
        syncScriptActionButtons();
        syncAudioDirtyBar();
        persistSettings();
      });

      ttsScriptPasteBtn = document.createElement('button');
      ttsScriptPasteBtn.type = 'button';
      ttsScriptPasteBtn.id = 'ttsScriptPasteBtn';
      ttsScriptPasteBtn.className = 'audio-script-icon-btn';
      ttsScriptPasteBtn.setAttribute('aria-label', 'Paste script');
      ttsScriptPasteBtn.title = 'Paste';
      ttsScriptPasteBtn.innerHTML = ICONS.paste;
      ttsScriptPasteBtn.addEventListener('click', async () => {
        if (state.micState !== 'idle' || ttsScriptPasteBtn.disabled) return;
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          showToast('Clipboard access unavailable');
          return;
        }
        try {
          const clipText = await navigator.clipboard.readText();
          if (!clipText) {
            showToast('Clipboard is empty');
            return;
          }
          const nextVal = String(clipText).slice(0, 10000);
          if (nextVal !== state.voiceDraft.sampleTranscript) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          ttsSampleTranscriptInput.value = nextVal;
          state.voiceDraft.sampleTranscript = nextVal;
          syncScriptActionButtons();
          syncAudioDirtyBar();
          persistSettings();
          showToast('Script pasted');
        } catch (_) {
          showToast('Clipboard access denied');
        }
      });

      scriptActions.appendChild(ttsScriptClearBtn);
      scriptActions.appendChild(ttsScriptPasteBtn);
      scriptRow.appendChild(ttsSampleTranscriptInput);
      scriptRow.appendChild(scriptActions);
      ttsTranscriptWrap.appendChild(scriptRow);

      customSampleBody.appendChild(samplesRow);
      customSampleBody.appendChild(ttsSamplesListEl);
      customSampleBody.appendChild(overrideNote);
      customSampleBody.appendChild(ttsTranscriptWrap);

      customSampleInner.appendChild(customSampleBody);
      customSampleCollapseEl.appendChild(customSampleInner);
      customSampleAccordionEl.appendChild(customSampleAccordionBtn);
      customSampleAccordionEl.appendChild(customSampleCollapseEl);

      customSampleAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(customSampleAccordionBtn, customSampleCollapseEl);
      });

      // 3. Seed row (standalone 1st-level gray plaque matching TTS/Voice style, no light-gray pill under digits)
      ttsSeedRow = document.createElement('div');
      ttsSeedRow.className = 'audio-field-row audio-row-card';
      ttsSeedRow.id = 'ttsSeedRow';
      ttsSeedRow.innerHTML = '<label class="audio-field-label" for="ttsSeedInput">Seed</label>';
      ttsSeedInput = document.createElement('input');
      ttsSeedInput.type = 'text';
      ttsSeedInput.id = 'ttsSeedInput';
      ttsSeedInput.className = 'audio-input is-bare';
      ttsSeedInput.setAttribute('inputmode', 'numeric');
      ttsSeedInput.placeholder = 'Random';
      ttsSeedInput.autocomplete = 'off';
      ttsSeedInput.addEventListener('input', () => {
        const digits = ttsSeedInput.value.replace(/[^\d]/g, '').slice(0, 10);
        if (ttsSeedInput.value !== digits) ttsSeedInput.value = digits;
        const nextSeed = normalizeTtsSeed(digits);
        if (nextSeed !== state.voiceDraft.seed) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft.seed = nextSeed;
        syncAudioDirtyBar();
        persistSettings();
      });
      ttsSeedRow.appendChild(ttsSeedInput);

      // Voice ID belongs in the first gray card alongside TTS / Voice
      if (audioBaseCardEl) {
        audioBaseCardEl.appendChild(ttsVoiceIdRow);
      } else {
        audioProviderFieldsEl.appendChild(ttsVoiceIdRow);
      }
      // Seed sits directly below sampling sliders inside Advanced, followed by Custom Sample
      audioProviderFieldsEl.appendChild(ttsSeedRow);
      audioProviderFieldsEl.appendChild(customSampleAccordionEl);
    }

    // Dynamic sampling sliders inside #audioSlidersContainer (after Pitch)
    if (audioSlidersContainerEl) {
      /* ARCHIVED: Server speed slider
      const serverSpeedCtrl = createAudioSliderBlock({
        idPrefix: 'ttsServerSpeed', labelText: 'Server speed',
        min: 0.70, max: 1.30, step: 0.05, valText: '1.00x', minLabel: '0.70x', maxLabel: '1.30x',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.serverSpeed = clampTtsServerSpeed(val, state.ttsId);
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          state.voiceDraft.serverSpeed = getTtsProfile(state.ttsId).defaults.serverSpeed;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      */

      const tempCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTemp', labelText: 'Temperature',
        min: 0.00, max: 2.00, step: 0.05, valText: '1.00', minLabel: '0.00', maxLabel: '2.00',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTemp = clampTtsTemperature(val, getEffectiveVoiceTtsId());
          if (nextTemp !== state.voiceDraft.temperature) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.temperature = nextTemp;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTemp = getTtsProfile(getEffectiveVoiceTtsId()).defaults.temperature;
          if (defTemp !== state.voiceDraft.temperature) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.temperature = defTemp;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTempBlock = tempCtrl.block;
      ttsTempSlider = tempCtrl.input;
      ttsTempVal = tempCtrl.strong;
      ttsTempMinEl = tempCtrl.minSpan;
      ttsTempMaxEl = tempCtrl.maxSpan;

      const topPCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTopP', labelText: 'Top P',
        min: 0.01, max: 1.00, step: 0.01, valText: '0.95', minLabel: '0.01', maxLabel: '1.00',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTopP = clampTtsTopP(val, getEffectiveVoiceTtsId());
          if (nextTopP !== state.voiceDraft.topP) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topP = nextTopP;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTopP = getTtsProfile(getEffectiveVoiceTtsId()).defaults.topP;
          if (defTopP !== state.voiceDraft.topP) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topP = defTopP;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTopPBlock = topPCtrl.block;
      ttsTopPSlider = topPCtrl.input;
      ttsTopPVal = topPCtrl.strong;

      const topKCtrl = createAudioSliderBlock({
        idPrefix: 'ttsTopK', labelText: 'Top K',
        min: 1, max: 100, step: 1, valText: '40', minLabel: '1', maxLabel: '100',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          const nextTopK = clampTtsTopK(val, getEffectiveVoiceTtsId());
          if (nextTopK !== state.voiceDraft.topK) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topK = nextTopK;
          syncAudioPanelUI();
          persistSettings();
        },
        onReset: () => {
          const defTopK = getTtsProfile(getEffectiveVoiceTtsId()).defaults.topK;
          if (defTopK !== state.voiceDraft.topK) {
            stopTtsOnManualVoiceChange('manual_voice_change');
          }
          state.voiceDraft.topK = defTopK;
          syncAudioPanelUI();
          persistSettings();
        }
      });
      ttsTopKBlock = topKCtrl.block;
      ttsTopKSlider = topKCtrl.input;
      ttsTopKVal = topKCtrl.strong;

      audioSlidersContainerEl.appendChild(ttsTempBlock);
      audioSlidersContainerEl.appendChild(ttsTopPBlock);
      audioSlidersContainerEl.appendChild(ttsTopKBlock);
    }

    // Studio Preamp sub-accordion (Enabled switch + 4 vibe presets + 5 macro sliders with 2% precision)
    if (dspAccordionBtn && dspAccordionCollapse && dspAccordionBody) {
      dspAccordionBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(dspAccordionBtn, dspAccordionCollapse);
      });

      dspEnabledRowEl = document.createElement('div');
      dspEnabledRowEl.className = 'audio-field-row audio-row-card';
      dspEnabledRowEl.id = 'dspEnabledRow';
      dspEnabledRowEl.innerHTML = '<span class="audio-field-label">Enabled</span>';

      dspFilterToggleBtn = document.createElement('button');
      dspFilterToggleBtn.type = 'button';
      dspFilterToggleBtn.id = 'dspFilterToggleBtn';
      dspFilterToggleBtn.className = 'audio-switch-btn';
      dspFilterToggleBtn.setAttribute('role', 'switch');
      dspFilterToggleBtn.setAttribute('aria-checked', 'false');
      dspFilterToggleBtn.setAttribute('aria-label', 'Studio Preamp Enabled');
      dspFilterToggleBtn.innerHTML = `
        <span class="audio-switch-val" id="dspFilterStateText">Off</span>
        <span class="audio-toggle-btn" aria-hidden="true"></span>
      `;
      dspFilterStateTextEl = dspFilterToggleBtn.querySelector('#dspFilterStateText');

      dspFilterToggleBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || dspFilterToggleBtn.disabled) return;
        state.voiceDraft.dspFilter = !Boolean(state.voiceDraft.dspFilter);
        syncAudioPanelUI();
        persistSettings();
        scheduleLiveDspRepatch(true);
      });

      dspEnabledRowEl.appendChild(dspFilterToggleBtn);

      const ensureDraftDspMode = () => {
        state.voiceDraft.dspPreset = normalizeDspPreset(state.voiceDraft.dspPreset, 'studio');
        if ('dspComms' in state.voiceDraft) delete state.voiceDraft.dspComms;
      };

      const getActiveDspPresetObj = () => {
        const pid = normalizeDspPreset(state.voiceDraft && state.voiceDraft.dspPreset, '');
        if (!pid || !Array.isArray(DSP_PRESETS)) return null;
        return DSP_PRESETS.find((p) => p && p.id === pid) || null;
      };

      dspPresetsSectionEl = document.createElement('div');
      dspPresetsSectionEl.className = 'dsp-presets-section';
      dspPresetsSectionEl.id = 'dspPresetsSection';
      const presetsHead = document.createElement('div');
      presetsHead.className = 'section-label';
      presetsHead.textContent = 'Preamp Mode';
      const presetsGrid = document.createElement('div');
      presetsGrid.className = 'dsp-presets-grid';
      presetsGrid.id = 'dspPresetsGrid';
      dspPresetBtns = Object.create(null);

      (DSP_PRESETS || []).forEach((preset) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dsp-preset-btn';
        btn.id = `dspPresetBtn-${preset.id}`;
        btn.dataset.dspPreset = preset.id;
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = preset.label;
        btn.addEventListener('click', () => {
          if (state.micState !== 'idle' || btn.disabled) return;
          state.voiceDraft.dspPreset = preset.id;
          state.voiceDraft.dspWeight = preset.weight;
          state.voiceDraft.dspPresence = preset.presence;
          state.voiceDraft.dspSpace = preset.space;
          state.voiceDraft.dspDeEss = preset.deEss;
          state.voiceDraft.dspBreath = preset.breath;
          if ('dspComms' in state.voiceDraft) delete state.voiceDraft.dspComms;
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        });
        dspPresetBtns[preset.id] = btn;
        presetsGrid.appendChild(btn);
      });
      dspPresetsSectionEl.appendChild(presetsHead);
      dspPresetsSectionEl.appendChild(presetsGrid);

      // 4-Band Pre-Preamp Vocal EQ (compact vertical bar faders for voice/reference correction)
      const eqBandList = (Array.isArray(DSP_EQ_BANDS) && DSP_EQ_BANDS.length === 4)
        ? DSP_EQ_BANDS
        : [
            { id: 'body', key: 'dspEqBody', label: 'Body', freq: '120 Hz' },
            { id: 'mud', key: 'dspEqMud', label: 'Mud', freq: '320 Hz' },
            { id: 'focus', key: 'dspEqFocus', label: 'Focus', freq: '2.2 kHz' },
            { id: 'air', key: 'dspEqAir', label: 'Air', freq: '9 kHz' }
          ];
      dspEqSectionEl = document.createElement('div');
      dspEqSectionEl.className = 'dsp-eq-section';
      dspEqSectionEl.id = 'dspEqSection';

      const eqHead = document.createElement('div');
      eqHead.className = 'dsp-eq-head';
      const eqTitle = document.createElement('span');
      eqTitle.className = 'dsp-eq-title';
      eqTitle.textContent = 'Vocal EQ';
      dspEqResetBtn = document.createElement('button');
      dspEqResetBtn.type = 'button';
      dspEqResetBtn.id = 'dspEqResetBtn';
      dspEqResetBtn.className = 'dsp-eq-reset-btn';
      dspEqResetBtn.textContent = 'Flat';
      dspEqResetBtn.addEventListener('click', () => {
        if (state.micState !== 'idle' || dspEqResetBtn.disabled) return;
        let changed = false;
        eqBandList.forEach((b) => {
          if (clampDspEqDb(state.voiceDraft[b.key], 0) !== 0) {
            state.voiceDraft[b.key] = 0;
            changed = true;
          }
        });
        if (!changed) return;
        syncAudioPanelUI();
        persistSettings();
        scheduleLiveDspRepatch(true);
      });
      eqHead.appendChild(eqTitle);
      eqHead.appendChild(dspEqResetBtn);

      const eqGrid = document.createElement('div');
      eqGrid.className = 'dsp-eq-grid';
      eqGrid.id = 'dspEqGrid';
      dspEqBandsUi = Object.create(null);

      eqBandList.forEach((band) => {
        const col = document.createElement('div');
        col.className = 'dsp-eq-col';
        col.id = `dspEqCol-${band.id}`;

        const valEl = document.createElement('span');
        valEl.className = 'dsp-eq-val';
        valEl.id = `dspEqVal-${band.id}`;
        valEl.textContent = '0.0';

        const hitEl = document.createElement('div');
        hitEl.className = 'dsp-eq-track-hit';
        hitEl.id = `dspEqSlider-${band.id}`;
        hitEl.tabIndex = 0;
        hitEl.setAttribute('role', 'slider');
        hitEl.setAttribute('aria-label', `${band.label} EQ (${band.freq})`);
        hitEl.setAttribute('aria-orientation', 'vertical');
        hitEl.setAttribute('aria-valuemin', '-6');
        hitEl.setAttribute('aria-valuemax', '6');
        hitEl.setAttribute('aria-valuenow', '0');

        const trackEl = document.createElement('div');
        trackEl.className = 'dsp-eq-track';
        const zeroEl = document.createElement('div');
        zeroEl.className = 'dsp-eq-zero';
        const fillEl = document.createElement('div');
        fillEl.className = 'dsp-eq-fill';
        const thumbEl = document.createElement('div');
        thumbEl.className = 'dsp-eq-thumb';
        trackEl.appendChild(zeroEl);
        trackEl.appendChild(fillEl);
        trackEl.appendChild(thumbEl);
        hitEl.appendChild(trackEl);

        const metaEl = document.createElement('div');
        metaEl.className = 'dsp-eq-meta';
        metaEl.innerHTML = `<span class="dsp-eq-lbl">${band.label}</span><span class="dsp-eq-freq">${band.freq}</span>`;

        const resetBand = () => {
          if (state.micState !== 'idle' || !state.voiceDraft || !state.voiceDraft.dspFilter) return;
          if (clampDspEqDb(state.voiceDraft[band.key], 0) === 0) return;
          state.voiceDraft[band.key] = 0;
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        };

        const setBandFromClientY = (clientY) => {
          const rect = trackEl.getBoundingClientRect();
          if (!rect || rect.height <= 0) return false;
          const frac = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
          const db = clampDspEqDb(-6 + frac * 12, 0);
          const prev = clampDspEqDb(state.voiceDraft[band.key], 0);
          if (db === prev) return false;
          state.voiceDraft[band.key] = db;
          syncAudioPanelUI();
          persistSettings();
          return true;
        };

        let activePtrId = null;
        let ptrMoved = false;
        let startY = 0;
        let lastTapTs = 0;

        hitEl.addEventListener('pointerdown', (e) => {
          if (state.micState !== 'idle' || !state.voiceDraft || !state.voiceDraft.dspFilter) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          e.preventDefault();
          const now = Date.now();
          if (now - lastTapTs < 310) {
            lastTapTs = 0;
            activePtrId = null;
            resetBand();
            return;
          }
          lastTapTs = now;
          activePtrId = e.pointerId;
          ptrMoved = false;
          startY = e.clientY;
          hitEl.classList.add('is-dragging');
          try { hitEl.setPointerCapture(e.pointerId); } catch (_) {}
          setBandFromClientY(e.clientY);
        });

        hitEl.addEventListener('pointermove', (e) => {
          if (activePtrId === null || e.pointerId !== activePtrId) return;
          if (Math.abs(e.clientY - startY) > 3) ptrMoved = true;
          setBandFromClientY(e.clientY);
        });

        const endEqDrag = (e) => {
          if (activePtrId === null || (e && e.pointerId !== activePtrId)) return;
          const pid = activePtrId;
          activePtrId = null;
          hitEl.classList.remove('is-dragging');
          try {
            if (hitEl.hasPointerCapture && hitEl.hasPointerCapture(pid)) {
              hitEl.releasePointerCapture(pid);
            }
          } catch (_) {}
          if (ptrMoved) lastTapTs = 0;
          persistSettings();
          scheduleLiveDspRepatch(true);
        };
        hitEl.addEventListener('pointerup', endEqDrag);
        hitEl.addEventListener('pointercancel', endEqDrag);

        hitEl.addEventListener('keydown', (e) => {
          if (state.micState !== 'idle' || !state.voiceDraft || !state.voiceDraft.dspFilter) return;
          const cur = clampDspEqDb(state.voiceDraft[band.key], 0);
          let next = cur;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') next = clampDspEqDb(cur + 0.5, 0);
          else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') next = clampDspEqDb(cur - 0.5, 0);
          else if (e.key === 'PageUp') next = clampDspEqDb(cur + 1.5, 0);
          else if (e.key === 'PageDown') next = clampDspEqDb(cur - 1.5, 0);
          else if (e.key === 'Home') next = 0;
          else return;
          e.preventDefault();
          if (next === cur) return;
          state.voiceDraft[band.key] = next;
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        });

        const bindEqDoubleTap = (el) => {
          if (!el) return;
          let elLastTapTs = 0;
          el.addEventListener('pointerdown', (e) => {
            if (state.micState !== 'idle' || !state.voiceDraft || !state.voiceDraft.dspFilter) return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const now = Date.now();
            if (now - elLastTapTs < 320) {
              elLastTapTs = 0;
              e.preventDefault();
              resetBand();
            } else {
              elLastTapTs = now;
            }
          });
          el.addEventListener('dblclick', (e) => {
            e.preventDefault();
            resetBand();
          });
        };
        bindEqDoubleTap(valEl);
        bindEqDoubleTap(metaEl);

        col.appendChild(valEl);
        col.appendChild(hitEl);
        col.appendChild(metaEl);
        eqGrid.appendChild(col);
        dspEqBandsUi[band.id] = { band, col, valEl, hitEl, fillEl, thumbEl };
      });

      dspEqSectionEl.appendChild(eqHead);
      dspEqSectionEl.appendChild(eqGrid);

      const weightCtrl = createAudioSliderBlock({
        idPrefix: 'dspWeight', labelText: 'Weight / Sub',
        min: 0, max: 100, step: 2, valText: '56%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspWeight = clampDspMacroPercent(val, 56);
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspWeight = 0;
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspWeightBlock = weightCtrl.block;
      dspWeightSlider = weightCtrl.input;
      dspWeightVal = weightCtrl.strong;

      const presenceCtrl = createAudioSliderBlock({
        idPrefix: 'dspPresence', labelText: 'Presence / Upfront',
        min: 0, max: 100, step: 2, valText: '54%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspPresence = clampDspMacroPercent(val, 54);
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspPresence = 0;
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspPresenceBlock = presenceCtrl.block;
      dspPresenceSlider = presenceCtrl.input;
      dspPresenceVal = presenceCtrl.strong;

      const spaceCtrl = createAudioSliderBlock({
        idPrefix: 'dspSpace', labelText: 'Space / Air',
        min: 0, max: 100, step: 2, valText: '0%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspSpace = clampDspMacroPercent(val, 0);
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          state.voiceDraft.dspSpace = 0;
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspSpaceBlock = spaceCtrl.block;
      dspSpaceSlider = spaceCtrl.input;
      dspSpaceVal = spaceCtrl.strong;

      const deEssCtrl = createAudioSliderBlock({
        idPrefix: 'dspDeEss', labelText: 'De-Esser',
        min: 0, max: 100, step: 2, valText: '36%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspDeEss = clampDspMacroPercent(val, 36);
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          const activePreset = getActiveDspPresetObj();
          state.voiceDraft.dspDeEss = activePreset ? clampDspMacroPercent(activePreset.deEss, 36) : 36;
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspDeEssBlock = deEssCtrl.block;
      dspDeEssSlider = deEssCtrl.input;
      dspDeEssVal = deEssCtrl.strong;

      const breathCtrl = createAudioSliderBlock({
        idPrefix: 'dspBreath', labelText: 'Breath Control',
        min: 0, max: 100, step: 2, valText: '0%', minLabel: '0%', maxLabel: '100%',
        onInput: (val) => {
          if (state.micState !== 'idle') return;
          state.voiceDraft.dspBreath = clampDspMacroPercent(val, 0);
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
        },
        onChange: () => {
          persistSettings();
          scheduleLiveDspRepatch(true);
        },
        onReset: () => {
          const activePreset = getActiveDspPresetObj();
          state.voiceDraft.dspBreath = activePreset ? clampDspMacroPercent(activePreset.breath, 0) : 0;
          ensureDraftDspMode();
          syncAudioPanelUI();
          persistSettings();
          scheduleLiveDspRepatch(true);
        }
      });
      dspBreathBlock = breathCtrl.block;
      dspBreathSlider = breathCtrl.input;
      dspBreathVal = breathCtrl.strong;

      dspAccordionBody.innerHTML = '';
      dspAccordionBody.appendChild(dspEnabledRowEl);
      dspAccordionBody.appendChild(dspPresetsSectionEl);
      dspAccordionBody.appendChild(dspEqSectionEl);
      dspAccordionBody.appendChild(dspWeightBlock);
      dspAccordionBody.appendChild(dspPresenceBlock);
      dspAccordionBody.appendChild(dspSpaceBlock);
      dspAccordionBody.appendChild(dspDeEssBlock);
      dspAccordionBody.appendChild(dspBreathBlock);
    }

    // Per-Voice Model, API Key and Self-Host sub-accordion bindings
    const voiceModelApiBtn = document.getElementById('voiceModelApiAccordionBtn');
    const voiceModelApiCol = document.getElementById('voiceModelApiCollapse');
    if (voiceModelApiBtn && voiceModelApiCol) {
      voiceModelApiBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        toggleAccordion(voiceModelApiBtn, voiceModelApiCol);
      });
    }

    const vCustomModelToggle = document.getElementById('voiceCustomModelToggle');
    const vCustomApiToggle = document.getElementById('voiceCustomApiToggle');
    const vCustomApiUrlInput = document.getElementById('voiceCustomApiUrlInput');
    const vCustomApiKeyInput = document.getElementById('voiceCustomApiKeyInput');
    const vCustomApiModelInput = document.getElementById('voiceCustomApiModelInput');
    const vCustomApiVoiceInput = document.getElementById('voiceCustomApiVoiceInput');
    const vSelfHostToggle = document.getElementById('voiceSelfHostToggle');
    const vSelfHostUrlInput = document.getElementById('voiceSelfHostUrlInput');
    const vSelfHostRefreshBtn = document.getElementById('voiceSelfHostRefreshBtn');
    const vSelfHostKeyInput = document.getElementById('voiceSelfHostKeyInput');
    const vSelfHostModelInput = document.getElementById('voiceSelfHostModelInput');
    const vSelfHostVoiceInput = document.getElementById('voiceSelfHostVoiceInput');

    if (vCustomModelToggle) {
      vCustomModelToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        state.voiceDraft.customModelEnabled = !Boolean(state.voiceDraft.customModelEnabled);
        if (state.voiceDraft.customModelEnabled && !state.voiceDraft.customApiEnabled && !state.voiceDraft.selfHostEnabled) {
          state.voiceDraft.customApiEnabled = true;
        }
        syncAudioPanelUI();
        persistSettings();
      });
    }
    if (vCustomApiToggle) {
      vCustomApiToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.voiceDraft.customModelEnabled) return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        const nextOn = !Boolean(state.voiceDraft.customApiEnabled);
        state.voiceDraft.customApiEnabled = nextOn;
        if (nextOn) state.voiceDraft.selfHostEnabled = false;
        syncAudioPanelUI();
        persistSettings();
      });
    }
    if (vSelfHostToggle) {
      vSelfHostToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.voiceDraft.customModelEnabled) return;
        stopTtsOnManualVoiceChange('manual_voice_change');
        const nextOn = !Boolean(state.voiceDraft.selfHostEnabled);
        state.voiceDraft.selfHostEnabled = nextOn;
        if (nextOn) state.voiceDraft.customApiEnabled = false;
        syncAudioPanelUI();
        persistSettings();
        if (nextOn && state.voiceDraft.selfHostUrl && APP.tts && typeof APP.tts.fetchSelfHostVoices === 'function') {
          APP.tts.fetchSelfHostVoices(state.voiceDraft.selfHostUrl, state.voiceDraft.selfHostApiKey, { showFeedback: false });
        }
      });
    }

    const bindVoiceApiInput = (el, key, normFn, maxLen = 256) => {
      if (!el) return;
      el.addEventListener('input', () => {
        const val = normFn ? normFn(el.value) : String(el.value || '').trim().slice(0, maxLen);
        if (val !== state.voiceDraft[key]) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft[key] = val;
        if (key === 'customApiKey' || key === 'customApiUrl' || key === 'customApiModel' || key === 'selfHostModel') {
          syncTtsSamplingSlidersDisabledState();
        }
        syncAudioDirtyBar();
        persistSettings();
      });
      const commitVal = () => {
        const val = normFn ? normFn(el.value) : String(el.value || '').trim().slice(0, maxLen);
        if (val !== state.voiceDraft[key]) {
          stopTtsOnManualVoiceChange('manual_voice_change');
        }
        state.voiceDraft[key] = val;
        if (el.value !== val) el.value = val;
        syncAudioPanelUI();
        persistSettings();
      };
      el.addEventListener('change', commitVal);
      el.addEventListener('blur', commitVal);
    };

    bindVoiceApiInput(vCustomApiUrlInput, 'customApiUrl', (v) => normalizeEndpointUrl(v, { forNativeGemini: true }), 320);
    bindVoiceApiInput(vCustomApiKeyInput, 'customApiKey', (v) => sanitizeApiKey(v), 256);
    bindVoiceApiInput(vCustomApiModelInput, 'customApiModel', null, 160);
    bindVoiceApiInput(vCustomApiVoiceInput, 'customApiVoice', null, 128);
    bindVoiceApiInput(vSelfHostUrlInput, 'selfHostUrl', (v) => normalizeSelfHostUrl(v), 320);
    bindVoiceApiInput(vSelfHostKeyInput, 'selfHostApiKey', (v) => sanitizeApiKey(v), 256);
    bindVoiceApiInput(vSelfHostModelInput, 'selfHostModel', null, 160);
    bindVoiceApiInput(vSelfHostVoiceInput, 'selfHostVoice', null, 128);

    if (vSelfHostRefreshBtn) {
      vSelfHostRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || vSelfHostRefreshBtn.disabled) return;
        const cleanUrl = vSelfHostUrlInput
          ? normalizeSelfHostUrl(vSelfHostUrlInput.value)
          : normalizeSelfHostUrl((state.voiceDraft && state.voiceDraft.selfHostUrl) || '');
        const cleanKey = vSelfHostKeyInput
          ? sanitizeApiKey(vSelfHostKeyInput.value)
          : sanitizeApiKey((state.voiceDraft && state.voiceDraft.selfHostApiKey) || '');
        if (state.voiceDraft) {
          state.voiceDraft.selfHostUrl = cleanUrl;
          state.voiceDraft.selfHostApiKey = cleanKey;
        }
        if (vSelfHostUrlInput && vSelfHostUrlInput.value !== cleanUrl) vSelfHostUrlInput.value = cleanUrl;
        if (vSelfHostKeyInput && vSelfHostKeyInput.value !== cleanKey) vSelfHostKeyInput.value = cleanKey;
        if (APP.tts && typeof APP.tts.fetchSelfHostVoices === 'function') {
          APP.tts.fetchSelfHostVoices(cleanUrl, cleanKey, { showFeedback: true });
        }
      });
    }

  }

  function syncVoiceModelApiUI() {
    const d = state.voiceDraft || {};
    const isMicLocked = state.micState !== 'idle';
    const masterOn = Boolean(d.customModelEnabled);
    const apiOn = masterOn && Boolean(d.customApiEnabled);
    const shOn = masterOn && Boolean(d.selfHostEnabled) && !apiOn;
    const cleanVoiceKeyTop = sanitizeApiKey(d.customApiKey || '');
    const cleanVoiceUrlTop = normalizeEndpointUrl(d.customApiUrl || '', { forNativeGemini: true });
    const detProvTop = detectCustomApiProvider(cleanVoiceKeyTop, 'auto', cleanVoiceUrlTop);
    const isOrKeyUsingBaseModel = Boolean(apiOn && detProvTop === 'openrouter' && !String(d.customApiModel || '').trim());
    const overrideActive = shOn || (apiOn && !isOrKeyUsingBaseModel);

    if (audioBaseCardEl) {
      audioBaseCardEl.classList.toggle('is-muted-override', overrideActive);
    }

    const setSw = (btnId, valId, isOn, disabled) => {
      const btn = document.getElementById(btnId);
      const valEl = document.getElementById(valId);
      if (btn) {
        btn.setAttribute('aria-checked', String(Boolean(isOn)));
        btn.disabled = Boolean(disabled);
        const pill = btn.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', Boolean(isOn));
      }
      if (valEl) valEl.textContent = isOn ? 'On' : 'Off';
    };

    const setSubRow = (rowId, ctrlIds, enabled) => {
      const row = document.getElementById(rowId);
      const active = Boolean(enabled && !isMicLocked);
      if (row) row.classList.toggle('is-disabled', !active);
      ctrlIds.forEach((cid) => {
        const el = document.getElementById(cid);
        if (!el) return;
        el.disabled = !active;
        if (!active) el.setAttribute('aria-disabled', 'true');
        else el.removeAttribute('aria-disabled');
      });
    };

    setSw('voiceCustomModelToggle', 'voiceCustomModelVal', masterOn, isMicLocked);
    const wrapEl = document.getElementById('voiceModelApiWrap');
    if (wrapEl) wrapEl.classList.toggle('is-disabled', !masterOn || isMicLocked);

    setSw('voiceCustomApiToggle', 'voiceCustomApiVal', Boolean(d.customApiEnabled), !masterOn || isMicLocked);
    setSubRow('voiceCustomApiUrlRow', ['voiceCustomApiUrlInput', 'voiceCustomApiUrlPresetBtn'], apiOn);
    setSubRow('voiceCustomApiKeyRow', ['voiceCustomApiKeyInput'], apiOn);
    setSubRow('voiceCustomApiModelRow', ['voiceCustomApiModelInput'], apiOn);
    setSubRow('voiceCustomApiVoiceRow', ['voiceCustomApiVoiceInput'], apiOn);

    setSw('voiceSelfHostToggle', 'voiceSelfHostVal', Boolean(d.selfHostEnabled), !masterOn || isMicLocked);
    setSubRow('voiceSelfHostUrlRow', ['voiceSelfHostUrlInput', 'voiceSelfHostRefreshBtn'], shOn);
    setSubRow('voiceSelfHostKeyRow', ['voiceSelfHostKeyInput'], shOn);
    setSubRow('voiceSelfHostModelRow', ['voiceSelfHostModelInput'], shOn);
    setSubRow('voiceSelfHostVoiceRow', ['voiceSelfHostVoiceInput', 'voiceSelfHostVoicePickerBtn'], shOn);

    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && el !== document.activeElement) {
        const s = typeof v === 'string' ? v : '';
        if (el.value !== s) el.value = s;
      }
    };
    const vApiUrlEl = document.getElementById('voiceCustomApiUrlInput');
    const vApiKeyEl = document.getElementById('voiceCustomApiKeyInput');
    const vApiModelEl = document.getElementById('voiceCustomApiModelInput');
    const vApiVoiceEl = document.getElementById('voiceCustomApiVoiceInput');
    const hasCustomUrlOrKey = Boolean(cleanVoiceKeyTop || cleanVoiceUrlTop);
    if (vApiUrlEl) {
      if (!hasCustomUrlOrKey) {
        vApiUrlEl.placeholder = 'Auto (detect by key)';
      } else {
        vApiUrlEl.placeholder = (detProvTop === 'custom' && !cleanVoiceUrlTop && cleanVoiceKeyTop)
          ? 'Enter Endpoint URL'
          : `Auto (${getProviderDisplayLabel(detProvTop, cleanVoiceUrlTop)})`;
      }
    }
    if (vApiKeyEl) {
      let keyPh = 'API key...';
      if (!cleanVoiceKeyTop && detProvTop !== 'custom' && typeof findGlobalKeyForProvider === 'function') {
        const gMatch = findGlobalKeyForProvider(detProvTop);
        if (gMatch && gMatch.apiKey) {
          keyPh = `Using ${gMatch.source || 'AI Providers'}`;
        }
      }
      vApiKeyEl.placeholder = keyPh;
    }
    if (vApiModelEl) {
      const modelPhMap = {
        gemini: 'Default: gemini-3.8-flash-lite-tts',
        openai: 'Default: gpt-4o-mini-tts',
        xai: 'Default: grok-voice-tts-1.0',
        mistral: 'Default: voxtral-mini-tts-3-0',
        elevenlabs: 'Default: eleven_flash_v2_5',
        fish: 'Default: s2.1-pro',
        openrouter: 'Use TTS dropdown above',
        custom: 'e.g. tts-1'
      };
      vApiModelEl.placeholder = hasCustomUrlOrKey
        ? (modelPhMap[detProvTop] || 'e.g. tts-1, s2.1-pro')
        : 'e.g. gpt-4o-mini-tts, s2.1-pro';
    }
    if (vApiVoiceEl) {
      const voicePhMap = {
        gemini: 'Default: Puck',
        openai: 'Default: alloy',
        xai: 'Default: eve',
        mistral: 'Default: voice_3150',
        elevenlabs: 'Default: Rachel / voice_id',
        fish: 'Reference ID (optional)',
        openrouter: 'Optional override',
        custom: 'Optional override'
      };
      vApiVoiceEl.placeholder = hasCustomUrlOrKey
        ? (voicePhMap[detProvTop] || 'Optional override')
        : 'Optional override';
    }
    setVal('voiceCustomApiUrlInput', d.customApiUrl);
    setVal('voiceCustomApiKeyInput', d.customApiKey);
    setVal('voiceCustomApiModelInput', d.customApiModel);
    setVal('voiceCustomApiVoiceInput', d.customApiVoice);
    setVal('voiceSelfHostUrlInput', d.selfHostUrl);
    setVal('voiceSelfHostKeyInput', d.selfHostApiKey);
    setVal('voiceSelfHostModelInput', d.selfHostModel);
    setVal('voiceSelfHostVoiceInput', d.selfHostVoice);
  }

  function syncTtsSamplingSlidersDisabledState() {
    ensureUnifiedAudioPanelFields();
    const effTtsId = getEffectiveVoiceTtsId();
    const ep = typeof getVoiceEndpointConfig === 'function' ? getVoiceEndpointConfig(state.voiceDraft) : null;
    const isDirectNonOr = Boolean(ep && !ep.isOpenRouter && (ep.mode === 'custom_api' || ep.mode === 'self_host'));
    const baseCaps = getTtsProfile(state.ttsId).caps;
    const caps = getTtsProfile(effTtsId).caps;
    const isMicLocked = state.micState !== 'idle';
    const allowSamples = Boolean(caps.samples && (!ep || ep.isOpenRouter));
    const allowSampleTranscript = Boolean(caps.sampleTranscript && (!ep || ep.isOpenRouter));
    const allowSampling = !Boolean(ep && (ep.mode === 'self_host' || (ep.mode === 'custom_api' && ep.provider === 'openai')));

    setRowVisibilityAndLock(audioVoiceRowEl, [voiceSelectBtnEl], Boolean(baseCaps.voice), isMicLocked);
    setRowVisibilityAndLock(ttsVoiceIdRow, [ttsVoiceIdInput], Boolean(baseCaps.voiceId), isMicLocked);
    setRowVisibilityAndLock(customSampleAccordionEl, [ttsSamplesAddBtn], allowSamples, isMicLocked);
    setRowVisibilityAndLock(ttsTranscriptWrap, [ttsSampleTranscriptInput], allowSampleTranscript, isMicLocked);
    syncScriptActionButtons();
    setRowVisibilityAndLock(ttsSeedRow, [ttsSeedInput], Boolean(allowSampling && caps.seed), isMicLocked);
    setRowVisibilityAndLock(ttsTempBlock, [ttsTempSlider], Boolean(allowSampling && caps.temperature), isMicLocked);
    setRowVisibilityAndLock(ttsTopPBlock, [ttsTopPSlider], Boolean(allowSampling && caps.topP), isMicLocked);
    setRowVisibilityAndLock(ttsTopKBlock, [ttsTopKSlider], Boolean(allowSampling && caps.topK), isMicLocked);

    const hasAdvancedFields = Boolean((allowSampling && caps.seed) || allowSamples);
    if (audioSlidersContainerEl) audioSlidersContainerEl.classList.remove('tts-hidden');
    if (audioProviderFieldsEl) audioProviderFieldsEl.classList.toggle('tts-hidden', !hasAdvancedFields);
    if (advancedSettingsAccordionEl) advancedSettingsAccordionEl.classList.remove('tts-hidden');

    if (voicePresetMoreBtn) {
      voicePresetMoreBtn.disabled = isMicLocked;
      if (isMicLocked) voicePresetMoreBtn.setAttribute('aria-disabled', 'true');
      else voicePresetMoreBtn.removeAttribute('aria-disabled');
    }

    const tagMode = isDirectNonOr && ep.mode === 'self_host' ? 'none' : getTtsTagMode(effTtsId);
    const supportsTagPack = tagMode !== 'none';
    const isPromptedTts = supportsTagPack && ttsModelSupportsPrompt(effTtsId);
    const isNonPromptedTagTts = supportsTagPack && !isPromptedTts;
    const tpOn = Boolean(state.voiceDraft && state.voiceDraft.tagPackEnabled !== false);
    const tp = normalizeTagPack(state.voiceDraft && state.voiceDraft.tagPack);
    const autoTaggingOn = !Boolean(tp.fishOverrideEnabled);
    const tpInteractive = supportsTagPack && tpOn && !isMicLocked;
    const autoToggleInteractive = tpInteractive && isNonPromptedTagTts;
    const customTagInstrInteractive = autoToggleInteractive && !autoTaggingOn;
    const dirInteractive = tpInteractive && isPromptedTts;

    if (tagPackAccordionEl) {
      tagPackAccordionEl.classList.toggle('tts-hidden', !supportsTagPack);
    }
    if (tagPackEnabledToggleBtn) {
      const disToggle = !supportsTagPack || isMicLocked;
      tagPackEnabledToggleBtn.disabled = disToggle;
      if (disToggle) tagPackEnabledToggleBtn.setAttribute('aria-disabled', 'true');
      else tagPackEnabledToggleBtn.removeAttribute('aria-disabled');
    }
    if (tagPackControlsWrapEl) {
      tagPackControlsWrapEl.classList.toggle('is-disabled', !tpInteractive);
    }

    // Non-prompted engines (Fish Audio, Eleven v3+, Grok, Mistral): Auto tagging On/Off + Tagging Instructions
    if (tagPackFishOverrideSectionEl) {
      tagPackFishOverrideSectionEl.classList.toggle('tts-hidden', !isNonPromptedTagTts);
    }
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.disabled = !autoToggleInteractive;
      if (!autoToggleInteractive) tagPackFishOverrideToggleBtn.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideToggleBtn.removeAttribute('aria-disabled');
    }
    if (tagPackFishOverrideRowEl) {
      tagPackFishOverrideRowEl.classList.toggle('is-disabled', !customTagInstrInteractive);
    }
    if (tagPackFishOverrideBtnEl) {
      tagPackFishOverrideBtnEl.disabled = !customTagInstrInteractive;
      if (!customTagInstrInteractive) tagPackFishOverrideBtnEl.setAttribute('aria-disabled', 'true');
      else tagPackFishOverrideBtnEl.removeAttribute('aria-disabled');
    }

    // Voice Dynamics & 5 Stage sections stay hidden in UI (preserved in code for Auto tagging engine)
    if (tagPackDynamicsSectionEl) {
      tagPackDynamicsSectionEl.classList.add('tts-hidden');
    }
    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (els && els.section) {
        els.section.classList.add('tts-hidden');
      }
    });

    // Prompted engines (Gemini TTS & other prompted OpenRouter TTS): Tagging instructions + Voice Direction
    if (tagPackGeminiSectionEl) {
      tagPackGeminiSectionEl.classList.toggle('tts-hidden', !isPromptedTts);
      tagPackGeminiSectionEl.classList.toggle('is-disabled', !dirInteractive);
    }
    [tagPackTtsSystemPromptBtnEl, tagPackVoiceDirectionBtnEl].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !dirInteractive;
      if (!dirInteractive) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });

    if (dspFilterToggleBtn) {
      dspFilterToggleBtn.disabled = isMicLocked;
      if (isMicLocked) dspFilterToggleBtn.setAttribute('aria-disabled', 'true');
      else dspFilterToggleBtn.removeAttribute('aria-disabled');
    }

    const dspOn = Boolean(state.voiceDraft && state.voiceDraft.dspFilter);
    const dspDis = !dspOn || isMicLocked;
    if (dspPresetsSectionEl) {
      dspPresetsSectionEl.classList.toggle('is-disabled', dspDis);
    }
    Object.keys(dspPresetBtns).forEach((pid) => {
      const btn = dspPresetBtns[pid];
      if (!btn) return;
      btn.disabled = dspDis;
      if (dspDis) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
    if (dspEqSectionEl) {
      dspEqSectionEl.classList.toggle('is-disabled', dspDis);
    }
    Object.keys(dspEqBandsUi).forEach((bid) => {
      const uiBand = dspEqBandsUi[bid];
      if (!uiBand || !uiBand.hitEl) return;
      uiBand.hitEl.tabIndex = dspDis ? -1 : 0;
      if (dspDis) uiBand.hitEl.setAttribute('aria-disabled', 'true');
      else uiBand.hitEl.removeAttribute('aria-disabled');
    });
    [dspWeightBlock, dspPresenceBlock, dspSpaceBlock, dspDeEssBlock, dspBreathBlock].forEach((b) => {
      if (b) b.classList.toggle('is-disabled', dspDis);
    });
    [dspWeightSlider, dspPresenceSlider, dspSpaceSlider, dspDeEssSlider, dspBreathSlider].forEach((s) => {
      if (!s) return;
      s.disabled = dspDis;
      if (dspDis) s.setAttribute('aria-disabled', 'true');
      else s.removeAttribute('aria-disabled');
    });

    syncVoiceModelApiUI();
  }

  function syncAudioPanelUI() {
    ensureUnifiedAudioPanelFields();

    const d = state.voiceDraft;
    const effTtsId = getEffectiveVoiceTtsId(d);
    const baseProf = getTtsProfile(state.ttsId);
    const prof = getTtsProfile(effTtsId);
    const ttsObj = TTS_MODELS.find((t) => t.id === state.ttsId) || null;

    if (voicePresetSelectLabel) {
      voicePresetSelectLabel.textContent = getPresetDisplayName(state.activeVoicePreset);
    }

    ttsSelectLabel.textContent = ttsObj ? ttsObj.name : (state.ttsId || TTS_MODELS[0].name);
    const baseVoiceLabel = APP.tts.resolveVoiceName(state.ttsId, d.voice);
    const hasSampleOverride = Boolean(baseProf.caps.voice && baseProf.caps.samples && Array.isArray(d.samples) && d.samples.length > 0);
    voiceSelectLabel.textContent = hasSampleOverride ? `${baseVoiceLabel} · Sample` : baseVoiceLabel;

    /* ARCHIVED: STT & Morph labels
    const sttObj = STT_MODELS.find((s) => s.id === state.sttId) || STT_MODELS[0];
    const morphObj = MORPH_MODES.find((m) => m.id === state.morphId) || MORPH_MODES[0];
    if (sttSelectLabel) sttSelectLabel.textContent = sttObj.name;
    if (morphSelectLabel) morphSelectLabel.textContent = morphObj.name;
    */

    if (ttsVoiceIdInput && ttsVoiceIdInput !== document.activeElement) {
      ttsVoiceIdInput.value = d.voiceId || '';
    }
    if (ttsSampleTranscriptInput && ttsSampleTranscriptInput !== document.activeElement) {
      ttsSampleTranscriptInput.value = d.sampleTranscript || '';
    }
    renderVoiceSamplesList();

    speedSlider.value = d.speed.toFixed(2);
    pitchSlider.value = d.pitch.toFixed(2);
    speedVal.textContent = `${d.speed.toFixed(2)}x`;
    pitchVal.textContent = `${d.pitch.toFixed(2)}x`;

    const tempNum = clampTtsTemperature(d.temperature, effTtsId);
    const topPNum = clampTtsTopP(d.topP, effTtsId);
    const topKNum = clampTtsTopK(d.topK, effTtsId);

    if (ttsTempSlider) {
      ttsTempSlider.min = prof.ranges.tempMin.toFixed(2);
      ttsTempSlider.max = prof.ranges.tempMax.toFixed(2);
      ttsTempSlider.value = tempNum.toFixed(2);
    }
    if (ttsTempMinEl) ttsTempMinEl.textContent = prof.ranges.tempMin.toFixed(2);
    if (ttsTempMaxEl) ttsTempMaxEl.textContent = prof.ranges.tempMax.toFixed(2);
    if (ttsTempVal) ttsTempVal.textContent = tempNum.toFixed(2);
    if (ttsTopPSlider) ttsTopPSlider.value = topPNum.toFixed(2);
    if (ttsTopPVal) ttsTopPVal.textContent = topPNum.toFixed(2);
    if (ttsTopKSlider) ttsTopKSlider.value = String(topKNum);
    if (ttsTopKVal) ttsTopKVal.textContent = String(topKNum);
    if (ttsSeedInput && ttsSeedInput !== document.activeElement) {
      ttsSeedInput.value = d.seed !== null && d.seed !== undefined ? String(d.seed) : '';
    }

    const tpOn = d.tagPackEnabled !== false;
    const tp = normalizeTagPack(d.tagPack);
    if (tagPackEnabledToggleBtn) {
      tagPackEnabledToggleBtn.setAttribute('aria-checked', String(tpOn));
      const pill = tagPackEnabledToggleBtn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', tpOn);
    }
    if (tagPackEnabledValEl) {
      tagPackEnabledValEl.textContent = tpOn ? 'On' : 'Off';
    }
    const autoTagOn = !Boolean(tp.fishOverrideEnabled);
    if (tagPackFishOverrideToggleBtn) {
      tagPackFishOverrideToggleBtn.setAttribute('aria-checked', String(autoTagOn));
      const pill = tagPackFishOverrideToggleBtn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', autoTagOn);
    }
    if (tagPackFishOverrideToggleValEl) {
      tagPackFishOverrideToggleValEl.textContent = autoTagOn ? 'On' : 'Off';
    }
    if (tagPackFishOverridePreviewEl) {
      const foRaw = typeof tp.fishOverride === 'string' ? tp.fishOverride.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackFishOverridePreviewEl.textContent = foRaw || 'None';
      if (tagPackFishOverrideBtnEl) {
        tagPackFishOverrideBtnEl.classList.toggle('is-placeholder', !foRaw);
      }
    }
    if (tagPackReactivityLabelEl) {
      tagPackReactivityLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_REACTIVITY_OPTIONS, tp.reactivity, 'Natural');
    }
    if (tagPackTransitionLabelEl) {
      tagPackTransitionLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_TRANSITION_OPTIONS, tp.transition, 'Balanced');
    }
    if (tagPackFxRateLabelEl) {
      tagPackFxRateLabelEl.textContent = getTagPackOptionLabel(TAG_PACK_FX_RATE_OPTIONS, tp.fxRate, 'Natural');
    }
    (TAG_PACK_STAGES || []).forEach((st) => {
      const els = tagPackStageEls[st.id];
      if (!els) return;
      const stageData = tp.stages[st.id] || { tags: '', only: false };
      const hasCustom = parseStageTagsInput(stageData.tags).mode === 'custom';
      const onlyOn = hasCustom && Boolean(stageData.only);
      if (els.onlyToggle) {
        els.onlyToggle.setAttribute('aria-checked', String(onlyOn));
        const pill = els.onlyToggle.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', onlyOn);
      }
      if (els.onlyVal) {
        els.onlyVal.textContent = onlyOn ? 'On' : 'Off';
      }
      if (els.preview) {
        const nextVal = stageData.tags ? stageData.tags.replace(/\s*\n+\s*/g, ', ') : '';
        if (els.preview.value !== nextVal) {
          els.preview.value = nextVal;
        }
      }
    });

    if (tagPackTtsSystemPromptPreviewEl) {
      const tspRaw = typeof tp.ttsSystemPrompt === 'string' ? tp.ttsSystemPrompt.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackTtsSystemPromptPreviewEl.textContent = tspRaw || 'None';
      if (tagPackTtsSystemPromptBtnEl) {
        tagPackTtsSystemPromptBtnEl.classList.toggle('is-placeholder', !tspRaw);
      }
    }

    if (tagPackVoiceDirectionPreviewEl) {
      const vdRaw = typeof tp.voiceDirection === 'string' ? tp.voiceDirection.replace(/\s*\n+\s*/g, ' ').trim() : '';
      tagPackVoiceDirectionPreviewEl.textContent = vdRaw || 'None';
      if (tagPackVoiceDirectionBtnEl) {
        tagPackVoiceDirectionBtnEl.classList.toggle('is-placeholder', !vdRaw);
      }
    }

    const dspWeightPct = clampDspMacroPercent(d.dspWeight, 56);
    const dspPresencePct = clampDspMacroPercent(d.dspPresence, 54);
    const dspSpacePct = clampDspMacroPercent(d.dspSpace, 0);
    const dspDeEssPct = clampDspMacroPercent(d.dspDeEss, 36);
    const dspBreathPct = clampDspMacroPercent(d.dspBreath, 0);
    const activeDspPresetId = normalizeDspPreset(d.dspPreset, d.dspComms ? 'lofi' : 'studio');
    if (dspWeightSlider) dspWeightSlider.value = String(dspWeightPct);
    if (dspWeightVal) dspWeightVal.textContent = `${dspWeightPct}%`;
    if (dspPresenceSlider) dspPresenceSlider.value = String(dspPresencePct);
    if (dspPresenceVal) dspPresenceVal.textContent = `${dspPresencePct}%`;
    if (dspSpaceSlider) dspSpaceSlider.value = String(dspSpacePct);
    if (dspSpaceVal) dspSpaceVal.textContent = `${dspSpacePct}%`;
    if (dspDeEssSlider) dspDeEssSlider.value = String(dspDeEssPct);
    if (dspDeEssVal) dspDeEssVal.textContent = `${dspDeEssPct}%`;
    if (dspBreathSlider) dspBreathSlider.value = String(dspBreathPct);
    if (dspBreathVal) dspBreathVal.textContent = `${dspBreathPct}%`;
    Object.keys(dspPresetBtns).forEach((pid) => {
      const btn = dspPresetBtns[pid];
      if (!btn) return;
      const isAct = activeDspPresetId === pid;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-pressed', String(isAct));
    });

    let anyEqNonZero = false;
    Object.keys(dspEqBandsUi).forEach((bid) => {
      const uiBand = dspEqBandsUi[bid];
      if (!uiBand) return;
      const db = clampDspEqDb(d[uiBand.band.key], 0);
      if (Math.abs(db) >= 0.05) anyEqNonZero = true;
      const norm = (db + 6) / 12; // 0 = -6 dB (bottom), 0.5 = 0 dB (mid), 1 = +6 dB (top)
      const topPct = (1 - norm) * 100;
      if (uiBand.valEl) {
        uiBand.valEl.textContent = db > 0 ? `+${db.toFixed(1)}` : (db < 0 ? db.toFixed(1) : '0.0');
      }
      if (uiBand.col) {
        uiBand.col.classList.toggle('is-active', Math.abs(db) >= 0.05);
      }
      if (uiBand.hitEl) {
        uiBand.hitEl.setAttribute('aria-valuenow', db.toFixed(1));
      }
      if (uiBand.thumbEl) {
        uiBand.thumbEl.style.top = `${topPct.toFixed(2)}%`;
      }
      if (uiBand.fillEl) {
        if (db > 0) {
          uiBand.fillEl.style.top = `${topPct.toFixed(2)}%`;
          uiBand.fillEl.style.height = `${(50 - topPct).toFixed(2)}%`;
        } else if (db < 0) {
          uiBand.fillEl.style.top = '50%';
          uiBand.fillEl.style.height = `${(topPct - 50).toFixed(2)}%`;
        } else {
          uiBand.fillEl.style.top = '50%';
          uiBand.fillEl.style.height = '0%';
        }
      }
    });
    if (dspEqResetBtn) {
      const dspDisNow = !Boolean(d.dspFilter) || state.micState !== 'idle';
      dspEqResetBtn.disabled = dspDisNow || !anyEqNonZero;
      dspEqResetBtn.classList.toggle('is-dirty', anyEqNonZero);
    }

    if (dspFilterToggleBtn) {
      const on = Boolean(d.dspFilter);
      dspFilterToggleBtn.setAttribute('aria-checked', String(on));
      if (dspFilterStateTextEl) {
        dspFilterStateTextEl.textContent = on ? 'On' : 'Off';
      }
    }

    syncTtsSamplingSlidersDisabledState();
    syncAudioDirtyBar();
    refreshVoicePickerIfOpen();

    const hfOn = Boolean(state.handsFree);
    const displayAutoTts = (hfOn && APP.handsFree && typeof APP.handsFree.getDisplayAutoTts === 'function')
      ? Boolean(APP.handsFree.getDisplayAutoTts())
      : Boolean(state.autoTts);
    autoTtsBtn.classList.toggle('is-active', displayAutoTts);
    autoTtsBtn.setAttribute('aria-pressed', String(displayAutoTts));
    autoTtsBtn.disabled = hfOn || state.micState !== 'idle';
    if (hfOn) autoTtsBtn.setAttribute('aria-disabled', 'true');
    else if (state.micState === 'idle') autoTtsBtn.removeAttribute('aria-disabled');
    const hfBtn = document.getElementById('handsFreeBtn');
    if (hfBtn) {
      hfBtn.classList.toggle('is-active', hfOn);
      hfBtn.setAttribute('aria-pressed', String(hfOn));
    }
  }

  // Speed autosaves directly into active preset and does NOT trigger dirty state
  speedSlider.addEventListener('input', () => {
    if (speedSlider._isResetLocked && speedSlider._isResetLocked()) return;
    const nextSpeed = parseFloat(speedSlider.value);
    state.voiceDraft.speed = nextSpeed;
    if (state.voicePresets[state.activeVoicePreset]) {
      state.voicePresets[state.activeVoicePreset].speed = nextSpeed;
    }
    syncAudioPanelUI();
    APP.tts.applyLiveSpeed();
    persistSettings();
  });

  speedSlider.addEventListener('change', () => {
    persistSettings(true);
  });

  // Pitch is heard immediately but only saved to preset on Save
  pitchSlider.addEventListener('input', () => {
    if (pitchSlider._isResetLocked && pitchSlider._isResetLocked()) return;
    state.voiceDraft.pitch = parseFloat(pitchSlider.value);
    syncAudioPanelUI();
    persistSettings();
  });

  pitchSlider.addEventListener('change', () => {
    persistSettings();
    scheduleLiveDspRepatch(true);
  });


  Object.assign(ui, {
    VOICE_PRESET_HOLD_MS,
    VOICE_PRESET_MOVE_CANCEL_PX,
    MAX_VOICE_SAMPLES,
    MAX_VOICE_SAMPLE_BYTES,
    readAudioFileAsDataUrl,
    getPresetDisplayName,
    stopTtsOnManualVoiceChange,
    selectVoicePresetByKey,
    isVoiceSelectEnabledForModel,
    isVoicePresetContextMenuOpen,
    closeVoicePresetContextMenu,
    openVoicePresetContextMenu,
    getVoicePresetCtxAnchorEl: () => voicePresetCtxAnchorEl,
    syncAudioPanelUI,
    refreshVoicePickerIfOpen,
    getAudioPanelCloseBtn: () => audioPanelCloseBtn,
    wasAudioDraftDirty: () => wasAudioDraftDirty
  });

  APP.ui = Object.assign(APP.ui || {}, {
    syncAudioPanel: syncAudioPanelUI,
    syncTtsSamplingDisabled: syncTtsSamplingSlidersDisabledState,
    selectVoicePreset: selectVoicePresetByKey,
    openVoicePicker
  });
})(window.APP = window.APP || {});
/* ui-voice */
