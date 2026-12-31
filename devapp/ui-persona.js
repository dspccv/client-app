(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const ui = (APP._ui = APP._ui || {});
  const {
    tier2Row, personaDockBtn,
    personaPanel, personaSelectBtn, personaSelectLabel,
    personaInstructionsFieldWrap, personaInstructionsPreviewInput,
    personaLinkVoiceLabel,
    personaLockModelLabel, personaLockReasoningLabel,
    personaOtherAccessLabel, personaHistoryAccessLabel,
    personaAvatarLabel, personaAvatarFileInput,
    personaBgLabel, personaBgFileInput,
    personaRingColorBtn, personaRingColorLabel, personaRingColorSwatch,
    personaDockAvatarImg,
    personaPanelCloseBtn, personaFabCancelBtn, personaFabDoneBtn
  } = dom;
  const {
    HANDS_FREE_DEFAULT_RING_COLOR,
    AI_HISTORY_ACCESS_OPTIONS, AI_PERSONA_ACCESS_OPTIONS, ICONS,
    PERSONA_MODES, TTS_SPEECH_MODES
  } = cfg;
  const {
    persistSettings, getTtsProfile, inferPresetTtsId,
    normalizeAiHistoryAccess, normalizeAiPersonaAccess,
    sanitizeApiKey, normalizeEndpointUrl, detectCustomApiProvider, getProviderDisplayLabel,
    normalizeLockReasoning, normalizeSelfHostUrl, getPersonaLockedModelId, getPersonaEndpointConfig,
    normalizeHexColor, normalizePersonaVisual, normalizePersona, normalizeCardMeta, isPersonaDraftDirty,
    generatePersonaId, normalizePersonaMode, normalizeTtsSpeechMode,
    normalizeUserProfile,
    getActivePersona, getPersonaAiHistoryAccess, getPersonaAiPersonaAccess, isPersonaNameTaken, makeUniquePersonaName,
    findVoicePresetEntry, resolveVoicePresetKey,
    ensureVoicePresetsNormalized, computeVoiceSampleRefs, resolveImportedVoicePreset,
    showToast, escapeHtml, isEditableTarget, clearWindowSelection
  } = core;
  const {
    PERSONA_HOLD_MS, personaPanelScrollEl, personaPanelFabCluster,
    setFabClusterExpanded, triggerFabMainRecoil,
    syncFloatingPanelsPosition, updateScrollBottomBtn, setBottomPanel,
    isPersonaPickerOpen, closePersonaPicker, getTtsEngineShortName,
    syncT2PillG2Contour, syncT2PillRimStyle,
    openConfirmDialog, toggleAccordion,
    openPopover, closePopover,
    getDraftEndpointConfigForBlock, getLockReasoningLabel, getReasoningOptionsForLockedModel
  } = ui;

  const PERSONA_SUB_CHAT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
  const PERSONA_SUB_SPEAKER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11.2 5.4L6.6 9.1H3.6a1.1 1.1 0 0 0-1.1 1.1v3.6a1.1 1.1 0 0 0 1.1 1.1h3l4.6 3.7V5.4z"></path><path d="M15.3 8.8a4.6 4.6 0 0 1 0 6.4"></path><path d="M18.4 5.7a8.9 8.9 0 0 1 0 12.6"></path></svg>';

  function buildPersonaPickerMetaHtml(p) {
    if (!p || !p.masterMode) return '';
    return '<span class="os-master-badge">Master</span>';
  }

  function buildPersonaPickerSubHtml(p) {
    if (!p || typeof p !== 'object') return '';
    const segments = [];
    const explicitModelId = getPersonaLockedModelId(p);
    if (explicitModelId) {
      const epCfg = getPersonaEndpointConfig(p);
      const modelLbl = getModelDisplayLabel(explicitModelId, epCfg);
      if (modelLbl && modelLbl !== 'None') {
        segments.push(
          '<span class="os-row-sub-part is-model">' +
            `<span class="os-row-sub-ico" aria-hidden="true">${PERSONA_SUB_CHAT_SVG}</span>` +
            `<span class="os-row-sub-text">${escapeHtml(modelLbl)}</span>` +
          '</span>'
        );
      }
    }
    const linkedEntry = (typeof p.linkedVoice === 'string' && p.linkedVoice.trim())
      ? findVoicePresetEntry(p.linkedVoice.trim())
      : null;
    if (linkedEntry && linkedEntry.preset) {
      const vp = linkedEntry.preset;
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const prof = getTtsProfile(effectiveTtsId);
      const engineName = getTtsEngineShortName(effectiveTtsId);
      let voiceLabel = engineName;
      if (prof && prof.provider === 'fish') {
        const hasSamples = Array.isArray(vp.samples) && vp.samples.length > 0;
        const hasVoiceId = Boolean(typeof vp.voiceId === 'string' && vp.voiceId.trim());
        if (hasSamples) {
          voiceLabel = `${engineName} · Sample`;
        } else if (hasVoiceId) {
          voiceLabel = `${engineName} · ID`;
        }
      }
      if (voiceLabel) {
        segments.push(
          '<span class="os-row-sub-part is-voice">' +
            `<span class="os-row-sub-ico" aria-hidden="true">${PERSONA_SUB_SPEAKER_SVG}</span>` +
            `<span class="os-row-sub-text">${escapeHtml(voiceLabel)}</span>` +
          '</span>'
        );
      }
    }
    if (segments.length === 0) return '';
    return segments.join('<span class="os-row-sub-sep" aria-hidden="true">·</span>');
  }

  function buildPersonaSetupMetaHtml(p, linkedEntry) {
    if (!p || typeof p !== 'object') return '';
    const rows = [];

    const explicitModelId = getPersonaLockedModelId(p);
    if (explicitModelId) {
      const epCfg = getPersonaEndpointConfig(p);
      const modelLbl = getModelDisplayLabel(explicitModelId, epCfg);
      if (modelLbl && modelLbl !== 'None') {
        const rawReason = p.customModelEnabled
          ? (p.customApiEnabled ? p.customApiReasoning : (p.selfHostEnabled ? p.selfHostReasoning : ''))
          : p.linkedReasoning;
        const normReason = normalizeLockReasoning(rawReason);
        const reasonLbl = normReason ? getLockReasoningLabel(normReason) : '';
        const epLbl = (epCfg && epCfg.mode !== 'app' && epCfg.shortLabel) ? epCfg.shortLabel : '';
        const parts = [modelLbl];
        if (reasonLbl && reasonLbl !== 'None') parts.push(reasonLbl);
        if (epLbl) parts.push(epLbl);
        rows.push(
          '<div class="persona-setup-meta-row">' +
            `<span class="persona-setup-meta-ico" aria-hidden="true">${PERSONA_SUB_CHAT_SVG}</span>` +
            `<span class="persona-setup-meta-text">${escapeHtml(parts.join(' · '))}</span>` +
          '</div>'
        );
      }
    }

    if (linkedEntry && linkedEntry.preset) {
      const vp = (linkedEntry.key === state.activeVoicePreset && state.voiceDraft)
        ? state.voiceDraft
        : linkedEntry.preset;
      const effectiveTtsId = inferPresetTtsId(vp, state.ttsId);
      const prof = getTtsProfile(effectiveTtsId);
      const engineName = getTtsEngineShortName(effectiveTtsId);
      let voiceLabel = engineName;

      if (vp.customModelEnabled && (vp.selfHostEnabled || vp.customApiEnabled)) {
        const customVoice = String(vp.selfHostEnabled ? (vp.selfHostVoice || '') : (vp.customApiVoice || '')).trim();
        const epTag = vp.selfHostEnabled ? 'Self-Host' : 'Custom API';
        const parts = [engineName || epTag];
        if (customVoice) parts.push(customVoice);
        voiceLabel = parts.join(' · ');
      } else if (prof && prof.provider === 'fish') {
        const samples = Array.isArray(vp.samples) ? vp.samples : [];
        if (samples.length > 0) {
          const firstName = (samples[0] && typeof samples[0].name === 'string' && samples[0].name.trim())
            ? samples[0].name.trim()
            : 'Sample';
          const suffix = samples.length > 1 ? ` +${samples.length - 1}` : '';
          voiceLabel = `${engineName} · ${firstName}${suffix}`;
        } else if (typeof vp.voiceId === 'string' && vp.voiceId.trim()) {
          voiceLabel = `${engineName} · ID`;
        }
      } else if (prof && prof.caps && prof.caps.voice && vp.voice) {
        const friendlyVoice = (APP.tts && typeof APP.tts.resolveVoiceName === 'function')
          ? APP.tts.resolveVoiceName(effectiveTtsId, vp.voice)
          : String(vp.voice || '').trim();
        if (friendlyVoice) {
          voiceLabel = engineName ? `${engineName} · ${friendlyVoice}` : friendlyVoice;
        }
      }

      if (voiceLabel) {
        rows.push(
          '<div class="persona-setup-meta-row">' +
            `<span class="persona-setup-meta-ico" aria-hidden="true">${PERSONA_SUB_SPEAKER_SVG}</span>` +
            `<span class="persona-setup-meta-text">${escapeHtml(voiceLabel)}</span>` +
          '</div>'
        );
      }
    }

    if (rows.length === 0) return '';
    return '<div class="persona-setup-meta-title">Built on:</div>' + rows.join('');
  }

  const PERSONA_SORT_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<line x1="4" y1="7" x2="20" y2="7"></line>' +
      '<line x1="4" y1="12" x2="15" y2="12"></line>' +
      '<line x1="4" y1="17" x2="10" y2="17"></line>' +
    '</svg>';
  const PERSONA_CARD_IMPORT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';
  const PERSONA_CARD_EXPORT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"></path><polyline points="16 6 12 2 8 6"></polyline><line x1="12" y1="2" x2="12" y2="15"></line></svg>';

  let personaSortNextDesc = false;

  function sortPersonasAlphabetically() {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length <= 1) return;

    const desc = personaSortNextDesc;
    personaSortNextDesc = !personaSortNextDesc;

    const activeIdx = Math.max(0, Math.min(list.length - 1, Number(state.activePersonaIndex) || 0));
    const activeRef = list[activeIdx];
    const entries = list.map((persona, idx) => ({
      persona,
      label: getPersonaDisplayName(idx),
      idx
    }));

    entries.sort((a, b) => {
      const cmp = a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
      if (cmp !== 0) return desc ? -cmp : cmp;
      return a.idx - b.idx;
    });

    state.personas = entries.map((e) => e.persona);
    const nextActiveIdx = state.personas.indexOf(activeRef);
    state.activePersonaIndex = nextActiveIdx !== -1 ? nextActiveIdx : 0;

    syncPersonaUI();
    persistSettings(true);
    showToast(desc ? 'Sorted Z–A' : 'Sorted A–Z');
  }

  function buildPersonaSpinnerConfig() {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), Number(state.activePersonaIndex) || 0));
    const items = list.map((p, idx) => {
      const avatarUrl = (p && p.avatar && typeof p.avatar.dataUrl === 'string') ? p.avatar.dataUrl : '';
      return {
        id: (p && p.id) || String(idx),
        label: getPersonaDisplayName(idx),
        isSelected: idx === activeIdx,
        showAvatar: true,
        avatarUrl,
        subHtml: buildPersonaPickerSubHtml(p),
        metaHtml: buildPersonaPickerMetaHtml(p)
      };
    });

    return {
      id: 'persona',
      title: 'Personas',
      ariaLabel: 'Select Persona',
      listAriaLabel: 'Personas',
      menuAriaLabel: 'Persona Settings',
      items,
      activeIndex: activeIdx,
      leftActions: [
        {
          id: 'sort',
          ariaLabel: 'Sort Personas',
          title: 'Sort A–Z / Z–A',
          iconHtml: PERSONA_SORT_SVG,
          onClick: () => {
            sortPersonasAlphabetically();
          }
        },
        {
          id: 'import',
          ariaLabel: 'Import (PNG, JSON)',
          title: 'Import (PNG, JSON)',
          iconHtml: PERSONA_CARD_IMPORT_SVG,
          disabled: Boolean(personaCardBusy),
          onClick: (idx) => {
            openPersonaCardImportPicker(idx);
          }
        },
        {
          id: 'export',
          ariaLabel: 'Share (PNG)',
          title: 'Share (PNG)',
          iconHtml: PERSONA_CARD_EXPORT_SVG,
          onClick: (idx) => {
            openCardExportModal(idx);
          }
        }
      ],
      onSelect: (idx) => {
        if (idx !== state.activePersonaIndex) {
          selectPersonaByIndex(idx, { source: 'manual' });
        }
      },
      onMenu: (idx) => {
        if (Number.isInteger(idx) && idx !== state.activePersonaIndex) {
          selectPersonaByIndex(idx, { source: 'manual' });
        }
        setBottomPanel('persona');
      },
      onHoldItem: (idx, item, rowEl) => {
        if (!Number.isInteger(idx) || !rowEl) return;
        ui.openVoicePresetContextMenu(rowEl, 'persona', { targetIdx: idx, fromHold: true });
      },
      onHoldActive: () => {
        setBottomPanel('persona');
      },
      onClose: () => {
        if (ui.isVoicePresetContextMenuOpen()) {
          ui.closeVoicePresetContextMenu();
        }
        if (personaDockBtn) {
          personaDockBtn.classList.toggle('is-active', state.activeBottomPanel === 'persona');
        }
        updateScrollBottomBtn();
      }
    };
  }

  function refreshPersonaPickerIfOpen() {
    if (!APP.spinner || typeof APP.spinner.isOpen !== 'function') return;
    if (!APP.spinner.isOpen('persona') || APP.spinner.isDragging()) return;
    APP.spinner.refresh(buildPersonaSpinnerConfig());
  }

  function openPersonaPicker() {
    if (state.micState !== 'idle' || !APP.spinner || typeof APP.spinner.open !== 'function') return;
    if (ui.isVoicePresetContextMenuOpen()) ui.closeVoicePresetContextMenu();
    if (state.openPopover) closePopover();
    if (state.activeBottomPanel) setBottomPanel(null);
    if (APP.drawer && APP.drawer.isOpen && APP.drawer.isOpen()) APP.drawer.close();
    if (APP.history && APP.history.isOpen && APP.history.isOpen()) APP.history.close();
    if (isEditableTarget(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    syncFloatingPanelsPosition();
    const opened = APP.spinner.open(buildPersonaSpinnerConfig());
    if (opened && personaDockBtn) {
      personaDockBtn.classList.add('is-active');
    }
    updateScrollBottomBtn();
  }

  function togglePersonaPicker() {
    if (state.micState !== 'idle') return;
    if (isPersonaPickerOpen()) closePersonaPicker();
    else openPersonaPicker();
  }

  function attachPersonaDockGestures() {
    if (!personaDockBtn || personaDockBtn._personaDockGesturesBound) return;
    personaDockBtn._personaDockGesturesBound = true;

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

    personaDockBtn.addEventListener('pointerdown', (e) => {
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
        closePersonaPicker();
        setBottomPanel('persona');
      }, PERSONA_HOLD_MS);
    }, { passive: true });

    personaDockBtn.addEventListener('pointermove', (e) => {
      if (activePtrId === null || e.pointerId !== activePtrId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 8) {
        clearHold();
      }
    }, { passive: true });

    personaDockBtn.addEventListener('pointerup', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('pointercancel', (e) => {
      if (activePtrId !== null && e.pointerId !== activePtrId) return;
      clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') clearHold();
    }, { passive: true });

    personaDockBtn.addEventListener('contextmenu', (e) => e.preventDefault());

    personaDockBtn.addEventListener('click', (e) => {
      if (state.micState !== 'idle') return;
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (state.activeBottomPanel === 'persona') {
        setBottomPanel(null);
      } else {
        togglePersonaPicker();
      }
    });
  }

  attachPersonaDockGestures();

  /* =========================================================================
     4C. FULL-SCREEN PERSONA SETTINGS PANEL LOGIC
     ========================================================================= */
  let personaPanelBound = false;
  let personaMoreBtn = null;
  let personaLinkVoiceMoreBtn = null;
  let wasPersonaDraftDirty = false;
  let lastAppliedSpeechMode = null;
  let lastAppliedSpeechPersonaId = null;

  function getPersonaDisplayName(idx) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const p = list[idx];
    return (p && p.name && p.name.trim()) ? p.name.trim() : `Persona ${idx + 1}`;
  }

  function getHistoryAccessLabel(val) {
    const norm = normalizeAiHistoryAccess(val);
    const opts = Array.isArray(AI_HISTORY_ACCESS_OPTIONS) ? AI_HISTORY_ACCESS_OPTIONS : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'off') return 'Never';
    if (norm === 'read') return 'Read only';
    return 'Write and read';
  }

  function getPersonaAccessLabel(val) {
    const norm = normalizeAiPersonaAccess(val);
    const opts = Array.isArray(AI_PERSONA_ACCESS_OPTIONS) ? AI_PERSONA_ACCESS_OPTIONS : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'off') return 'None';
    if (norm === 'read_write') return 'Write and read';
    return 'Read only';
  }

  function syncPersonaDirtyBar() {
    const saved = getActivePersona();
    const dirty = isPersonaDraftDirty(state.personaDraft, saved);
    setFabClusterExpanded(personaPanelFabCluster, dirty);

    if (dirty && !wasPersonaDraftDirty) {
      triggerFabMainRecoil(personaPanelCloseBtn, personaPanel);
    }
    wasPersonaDraftDirty = dirty;
  }

  function getModelDisplayLabel(modelId, epCfg = null) {
    const id = typeof modelId === 'string' ? modelId.trim() : '';
    if (!id) return 'None';
    if (epCfg && APP.chat && typeof APP.chat.getModelsForEndpoint === 'function') {
      const epList = APP.chat.getModelsForEndpoint(epCfg);
      const hitEp = epList.find((m) => m && m.id === id);
      if (hitEp && hitEp.label) return hitEp.label;
    }
    const list = Array.isArray(state.chatModels) ? state.chatModels : [];
    const found = list.find((m) => m && m.id === id);
    if (found && found.label) return found.label;
    if (APP.chat && typeof APP.chat.formatShortModelLabel === 'function') {
      return APP.chat.formatShortModelLabel({ id });
    }
    const tail = id.includes('/') ? id.split('/').pop() : id;
    return tail || id;
  }

  function selectPersonaByIndex(idx, opts = null) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length === 0) return;
    const source = (opts && opts.source) ? String(opts.source) : 'manual';
    const clamped = Math.max(0, Math.min(list.length - 1, Number(idx) || 0));
    if (source === 'manual') {
      ui.stopTtsOnManualVoiceChange('manual_persona_change');
    }
    state.activePersonaIndex = clamped;
    const saved = normalizePersona(list[clamped], list[clamped] && list[clamped].aiHistoryAccess);
    list[clamped] = saved;
    state.personaDraft = normalizePersona(saved, saved.aiHistoryAccess, saved.aiPersonaAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    // Auto-apply persona endpoint, locked model, and locked reasoning
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(saved, { persist: false });
    }

    // Auto-apply linked voice preset (always restores saved persona binding & resets voiceDraft)
    const linkedVoiceKey = saved.linkedVoice ? resolveVoicePresetKey(saved.linkedVoice) : '';
    if (linkedVoiceKey && state.voicePresets && state.voicePresets[linkedVoiceKey]) {
      ui.selectVoicePresetByKey(linkedVoiceKey, { source });
    }

    if (APP.lore && typeof APP.lore.syncActivePersonaLore === 'function') {
      const targetId = saved.id;
      APP.lore.syncActivePersonaLore().then(() => {
        const cur = getActivePersona();
        if (cur && cur.id === targetId) {
          renderPersonaLoreList();
        }
      }).catch(() => {});
    }

    syncPersonaUI();
    persistSettings(true);
  }

  async function renameActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    const idx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
    if (!list[idx]) return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const currentName = getPersonaDisplayName(idx);
    const nextName = await APP.modal.openTextEditor({
      title: 'Rename Persona',
      value: currentName,
      placeholder: 'Persona name',
      maxLength: 32,
      allowEmpty: false
    });

    if (nextName === null) return;
    if (!state.personas[idx]) return;

    const trimmed = String(nextName).trim().slice(0, 32);
    if (!trimmed) return;

    if (typeof isPersonaNameTaken === 'function' && isPersonaNameTaken(trimmed, idx)) {
      showToast(`Persona "${trimmed}" already exists`);
      return;
    }

    state.personas[idx].name = trimmed;
    if (state.activePersonaIndex === idx && state.personaDraft) {
      state.personaDraft.name = trimmed;
    }

    syncPersonaUI();
    persistSettings(true);
    showToast(`Renamed: ${trimmed}`);
  }

  function generateDuplicatePersonaName(baseName) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const existingNames = new Set(list.map((_, i) => getPersonaDisplayName(i).toLowerCase()));
    const cleanBase = String(baseName || 'Persona')
      .trim()
      .replace(/\s+copy(?:\s+\d+)?$/i, '')
      .trim() || 'Persona';

    let suffix = ' Copy';
    let candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
    let n = 2;
    while (existingNames.has(candidate.toLowerCase())) {
      suffix = ` Copy ${n}`;
      candidate = `${cleanBase.slice(0, Math.max(1, 32 - suffix.length)).trim()}${suffix}`;
      n += 1;
    }
    return candidate;
  }

  function pickDefaultAvailableLlmModelId() {
    const activeModels = (APP.chat && typeof APP.chat.getActiveModels === 'function')
      ? APP.chat.getActiveModels()
      : [];
    const globalModels = Array.isArray(state.chatModels) ? state.chatModels : [];
    const pool = (Array.isArray(activeModels) && activeModels.length > 0) ? activeModels : globalModels;

    if (Array.isArray(pool) && pool.length > 0) {
      const isArgon = (m) => {
        if (!m || !m.id) return false;
        const hay = `${m.id} ${m.label || ''} ${m.fullName || ''}`.toLowerCase();
        return hay.includes('argon');
      };
      const isGemini = (m) => {
        if (!m || !m.id) return false;
        const idL = String(m.id).toLowerCase();
        return idL.startsWith('google/gemini') || idL.includes('gemini');
      };
      const paidArgon = pool.find((m) => isArgon(m) && !m.isFree && !String(m.id).endsWith(':free'));
      if (paidArgon) return paidArgon.id;
      const anyArgon = pool.find(isArgon);
      if (anyArgon) return anyArgon.id;
      const paidGemini = pool.find((m) => isGemini(m) && !m.isFree && !String(m.id).endsWith(':free'));
      if (paidGemini) return paidGemini.id;
      const anyGemini = pool.find(isGemini);
      if (anyGemini) return anyGemini.id;
      if (pool[0] && pool[0].id) return pool[0].id;
    }

    return (typeof state.modelId === 'string' && state.modelId.trim()) ? state.modelId.trim() : '';
  }

  function createNewDefaultPersona() {
    if (state.micState !== 'idle') return;
    if (!Array.isArray(state.personas)) state.personas = [];
    const existingNames = new Set(state.personas.map((_, i) => getPersonaDisplayName(i).toLowerCase()));

    let num = state.personas.length + 1;
    let newName = `Persona ${num}`;
    while (existingNames.has(newName.toLowerCase())) {
      num += 1;
      newName = `Persona ${num}`;
    }

    const defaultModelId = pickDefaultAvailableLlmModelId();
    const freshPersona = normalizePersona({
      id: typeof generatePersonaId === 'function' ? generatePersonaId() : ('p-' + Date.now().toString(36)),
      name: newName,
      instructions: '',
      linkedModel: defaultModelId,
      linkedReasoning: '',
      linkedVoice: '',
      aiHistoryAccess: 'read_write',
      aiPersonaAccess: 'read',
      ttsSpeechMode: 'all',
      loreEnabled: true
    }, 'read_write');

    state.personas.push(freshPersona);
    selectPersonaByIndex(state.personas.length - 1, { source: 'manual' });
    showToast(`Created: ${newName}`);
  }

  function duplicateActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    const idx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
    if (!list[idx]) return;
    const isAct = idx === state.activePersonaIndex;
    const sourceObj = isAct ? (state.personaDraft || list[idx]) : list[idx];
    const sourceId = (sourceObj && sourceObj.id) || (list[idx] && list[idx].id) || '';
    const baseName = getPersonaDisplayName(idx);
    const newName = generateDuplicatePersonaName(baseName);
    const newId = typeof generatePersonaId === 'function' ? generatePersonaId() : ('p-' + Date.now().toString(36));
    const cloned = normalizePersona(
      Object.assign({}, sourceObj, { id: newId, name: newName }),
      (sourceObj && sourceObj.aiHistoryAccess) || getPersonaAiHistoryAccess()
    );
    state.personas.splice(idx, 0, cloned);
    state.activePersonaIndex = idx;
    state.personaDraft = normalizePersona(cloned, cloned.aiHistoryAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();
    if (!isAct && APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(cloned, { persist: false });
    }
    if (!isAct && cloned.linkedVoice) {
      const linkedVoiceKey = resolveVoicePresetKey(cloned.linkedVoice);
      if (linkedVoiceKey && state.voicePresets && state.voicePresets[linkedVoiceKey]) {
        ui.selectVoicePresetByKey(linkedVoiceKey, { source: 'manual' });
      }
    }

    if (sourceId && APP.lore && typeof APP.lore.loadTree === 'function' && typeof APP.lore.saveTree === 'function') {
      APP.lore.loadTree(sourceId).then((srcTree) => {
        const hasNodes = Boolean(srcTree && Array.isArray(srcTree.nodes) && srcTree.nodes.length > 0);
        const hasSrc = Boolean(srcTree && typeof srcTree.rawSource === 'string' && srcTree.rawSource.trim());
        if (hasNodes || hasSrc) {
          return APP.lore.saveTree(cloned.id, {
            nodes: hasNodes ? JSON.parse(JSON.stringify(srcTree.nodes)) : [],
            rawSource: hasSrc ? srcTree.rawSource : '',
            bookMeta: srcTree.bookMeta ? Object.assign({}, srcTree.bookMeta) : undefined
          });
        }
        return APP.lore.syncActivePersonaLore();
      }).then(() => {
        renderPersonaLoreList();
      }).catch(() => {});
    }

    syncPersonaUI();
    persistSettings(true);
    showToast(`Duplicated: ${newName}`);
  }

  function requestDeleteActivePersona(explicitIdx = null) {
    if (state.micState !== 'idle') return;
    const list = Array.isArray(state.personas) ? state.personas : [];
    if (list.length <= 1) return;

    const targetIdx = (Number.isInteger(explicitIdx) && explicitIdx >= 0 && explicitIdx < list.length)
      ? explicitIdx
      : state.activePersonaIndex;
    if (!list[targetIdx]) return;
    const removedId = list[targetIdx].id || '';
    const displayName = getPersonaDisplayName(targetIdx);

    openConfirmDialog({
      title: `Delete "${displayName}"?`,
      subtitle: 'This persona and its lore graph will be permanently removed.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: () => {
        if (!Array.isArray(state.personas) || state.personas.length <= 1 || !state.personas[targetIdx]) return;
        const wasActive = targetIdx === state.activePersonaIndex;
        state.personas.splice(targetIdx, 1);
        if (removedId && APP.lore && typeof APP.lore.deleteTree === 'function') {
          APP.lore.deleteTree(removedId);
        }
        schedulePruneOrphanBannerCache();
        if (wasActive) {
          const nextIdx = Math.min(Math.max(0, targetIdx), state.personas.length - 1);
          selectPersonaByIndex(nextIdx);
        } else {
          if (targetIdx < state.activePersonaIndex) {
            state.activePersonaIndex = Math.max(0, state.activePersonaIndex - 1);
          }
          syncPersonaUI();
          persistSettings(true);
        }
        showToast(`Deleted: ${displayName}`);
      }
    });
  }

  const PERSONA_MODE_SKINS = {
    roleplay: {
      instructionsLabel: 'System instructions',
      instructionsPlaceholder: 'System instructions...',
      instructionsModalTitle: 'System Instructions',
      knowledgeTrigger: 'Knowledge / Lore',
      staticLoreLabel: 'Static Core Lore (always in context)',
      staticLorePlaceholder: 'Optional always-on lore...',
      nodesLabel: 'Indexed Nodes',
      samplesTrigger: 'Speech Samples / Behaviour Matrix',
      scenarioLabel: 'Scenario',
      scenarioPlaceholder: 'Setting or session context...',
      firstMesLabel: 'First Message / Greeting',
      firstMesPlaceholder: 'Opening message on new chat...',
      mesExampleLabel: 'Examples of Dialogue (max 3 exchanges / 6 msgs)',
      mesExamplePlaceholder: 'Few-shot dialogue examples (<START>, {{char}}:, or quotes)...',
      postHistoryLabel: 'Post-History Instructions',
      postHistoryPlaceholder: 'Ephemeral tail reminder before Tag Pack...'
    },
    workspace: {
      instructionsLabel: 'Core Mandate',
      instructionsPlaceholder: 'Role, decision criteria, scope & constraints...',
      instructionsModalTitle: 'Core Mandate',
      knowledgeTrigger: 'Knowledge Graph',
      staticLoreLabel: 'Core Reference (always in context)',
      staticLorePlaceholder: 'Always-on core invariants & specs...',
      nodesLabel: 'Graph Nodes',
      samplesTrigger: 'Protocols & Output Calibration',
      scenarioLabel: 'Operating Context',
      scenarioPlaceholder: 'Project context or environment...',
      firstMesLabel: 'Session Starters',
      firstMesPlaceholder: 'Opening prompt on new session...',
      mesExampleLabel: 'Reference Output Formats',
      mesExamplePlaceholder: 'Few-shot output examples (tickets, reviews, pitches)...',
      postHistoryLabel: 'Output Linter',
      postHistoryPlaceholder: 'Pre-reply compliance & formatting check...'
    }
  };

  function getActivePersonaSkin() {
    const mode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
    return PERSONA_MODE_SKINS[mode] || PERSONA_MODE_SKINS.roleplay;
  }

  function getModeLabel(val) {
    const norm = normalizePersonaMode(val);
    const opts = Array.isArray(PERSONA_MODES) ? PERSONA_MODES : [];
    const found = opts.find((o) => o.id === norm);
    return found ? found.label : (norm === 'workspace' ? 'Workspace' : 'Roleplay');
  }

  function getTtsSpeechModeLabel(val) {
    const norm = normalizeTtsSpeechMode(val);
    const opts = Array.isArray(TTS_SPEECH_MODES) ? TTS_SPEECH_MODES : [];
    const found = opts.find((o) => o.id === norm);
    if (found) return found.label;
    if (norm === 'dialogue_only') return 'Dialogue only';
    if (norm === 'summary_only') return 'Summary only';
    return 'All text';
  }

  function getActivePersonaId() {
    if (state.personaDraft && typeof state.personaDraft.id === 'string' && state.personaDraft.id.trim()) {
      return state.personaDraft.id.trim();
    }
    const active = getActivePersona();
    return active && typeof active.id === 'string' ? active.id.trim() : '';
  }

  function getActiveLoreTreeSync() {
    const pid = getActivePersonaId();
    if (!pid) return { version: 1, personaId: '', updatedAt: 0, nodes: [] };
    if (APP.lore && typeof APP.lore.getCachedTree === 'function') {
      const cached = APP.lore.getCachedTree(pid);
      if (cached) return cached;
    }
    if (state.activeLoreTree && state.activeLoreTree.personaId === pid) {
      return state.activeLoreTree;
    }
    return { version: 1, personaId: pid, updatedAt: 0, nodes: [] };
  }

  function findLoreNodeInActiveTree(nodeId) {
    const tree = getActiveLoreTreeSync();
    if (!tree || !Array.isArray(tree.nodes)) return null;
    return tree.nodes.find((n) => n && n.id === nodeId) || null;
  }

  async function openPersonaInstructionsEditor() {
    if (state.micState !== 'idle') return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const skin = getActivePersonaSkin();
    const currentVal = (state.personaDraft && typeof state.personaDraft.instructions === 'string')
      ? state.personaDraft.instructions
      : '';

    const nextVal = await APP.modal.openTextEditor({
      title: skin.instructionsModalTitle,
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: skin.instructionsPlaceholder,
      trim: false,
      allowEmpty: true
    });

    if (nextVal === null) return;
    state.personaDraft.instructions = String(nextVal);
    syncPersonaUI();
    persistSettings();
  }

  async function openPersonaFieldEditor(fieldKey, getTitle, getPlaceholder, opts = null) {
    if (state.micState !== 'idle') return;
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const o = opts && typeof opts === 'object' ? opts : {};
    const isUserBio = fieldKey === '__userBio__';
    const currentVal = isUserBio
      ? ((state.userProfile && typeof state.userProfile.bio === 'string') ? state.userProfile.bio : '')
      : ((state.personaDraft && typeof state.personaDraft[fieldKey] === 'string') ? state.personaDraft[fieldKey] : '');

    const nextVal = await APP.modal.openTextEditor({
      title: typeof getTitle === 'function' ? getTitle() : String(getTitle || 'Edit'),
      fieldType: 'instructions',
      multiline: true,
      value: currentVal,
      placeholder: typeof getPlaceholder === 'function' ? getPlaceholder() : String(getPlaceholder || ''),
      maxLength: o.maxLength || undefined,
      showCharCount: Boolean(o.showCharCount),
      trim: Boolean(o.trim),
      allowEmpty: true
    });

    if (nextVal === null) return;
    if (isUserBio) {
      state.userProfile = normalizeUserProfile({
        name: (state.userProfile && state.userProfile.name) || '',
        bio: String(nextVal)
      });
      syncPersonaUI();
      persistSettings(true);
      return;
    }

    state.personaDraft[fieldKey] = String(nextVal);
    syncPersonaUI();
    persistSettings();
  }

  function bindPreviewModalField(wrapEl, taEl, onActivate) {
    if (wrapEl) {
      wrapEl.addEventListener('click', (e) => {
        if (e.target === taEl) return;
        e.preventDefault();
        e.stopPropagation();
        onActivate();
      });
    }
    if (taEl) {
      let downX = 0;
      let downY = 0;
      let downScroll = 0;
      let moved = false;
      taEl.addEventListener('pointerdown', (e) => {
        downX = e.clientX;
        downY = e.clientY;
        downScroll = taEl.scrollTop;
        moved = false;
      }, { passive: true });
      taEl.addEventListener('pointermove', (e) => {
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8 || Math.abs(taEl.scrollTop - downScroll) > 2) {
          moved = true;
        }
      }, { passive: true });
      taEl.addEventListener('focus', () => {
        try { taEl.blur(); } catch (_) {}
      });
      taEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (moved) {
          moved = false;
          return;
        }
        onActivate();
      });
    }
  }

  let personaCardBusy = false;
  let pendingPersonaImportIdx = null;

  function openPersonaCardImportPicker(targetIdx = null) {
    if (state.micState !== 'idle' || personaCardBusy) return;
    ensurePersonaPanelBindings();
    const cardFileInput = document.getElementById('personaCardFileInput');
    if (!cardFileInput) return;
    pendingPersonaImportIdx = Number.isInteger(targetIdx) ? targetIdx : null;
    cardFileInput.value = '';
    cardFileInput.click();
  }

  /* =========================================================================
     BOSSBUCKET OPTICAL PASSPORT EXPORT PREVIEW & UNIFIED IMPORT REPORT MODALS
     ========================================================================= */
  let cardExportState = null;
  let cardExportModalBound = false;
  let cardImportReportState = null;
  let cardImportReportBound = false;

  function isCardExportModalOpen() {
    const modal = document.getElementById('cardExportModal');
    return Boolean(modal && modal.classList.contains('open'));
  }

  function closeCardExportModal() {
    const backdrop = document.getElementById('cardExportBackdrop');
    const modal = document.getElementById('cardExportModal');
    if (backdrop) {
      backdrop.classList.remove('visible');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    const canvas = document.getElementById('cardExportCanvas');
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    cardExportState = null;
  }

  function isCardImportReportOpen() {
    const modal = document.getElementById('cardImportReportModal');
    return Boolean(modal && modal.classList.contains('open'));
  }

  function closeCardImportReportModal() {
    const backdrop = document.getElementById('cardImportReportBackdrop');
    const modal = document.getElementById('cardImportReportModal');
    if (backdrop) {
      backdrop.classList.remove('visible');
      backdrop.setAttribute('aria-hidden', 'true');
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
    cardImportReportState = null;
  }

  function triggerBlobDownload(blob, filename) {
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
    }, 4500);
  }

  async function renderCardExportPreview() {
    if (!cardExportState || !APP.cardCodec) return;
    const canvas = document.getElementById('cardExportCanvas');
    const pngStatusEl = document.getElementById('cardExportPngStatus');
    const barStatusEl = document.getElementById('cardExportBarStatus');
    const sampleRowEl = document.getElementById('cardExportSampleRow');
    const sampleStatusEl = document.getElementById('cardExportSampleStatus');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    const pngBtn = document.getElementById('cardExportPngBtn');
    if (!canvas) return;

    const st = cardExportState;
    const hasAvatarSlot = Boolean(st.avatarImg);
    const hasPillSlot = Boolean(st.pillImg);

    const payload = await APP.cardCodec.buildCardPayload(st.persona, {
      loreTree: st.loreTree,
      voicePreset: st.voicePreset,
      sampleRefs: st.sampleRefs,
      hasAvatarSlot,
      hasPillSlot
    });
    st.payload = payload;

    const { budget } = await APP.cardCodec.renderPassportToCanvas(canvas, payload, {
      coverImg: st.customCoverImg || st.avatarImg || null,
      avatarImg: st.avatarImg || null,
      pillImg: st.pillImg || null,
      hasAvatarSlot,
      hasPillSlot,
      pillInCover: Boolean(st.pillInCover),
      pillCoverMode: st.pillCoverMode || null,
      pillCrop: st.pillCrop || null
    });
    st.budget = budget;

    if (pngStatusEl) {
      const nodeCount = st.loreTree && Array.isArray(st.loreTree.nodes) ? st.loreTree.nodes.length : 0;
      pngStatusEl.textContent = nodeCount > 0 ? `100% · ${nodeCount} lore nodes` : '100% · Full card';
    }
    if (barStatusEl) {
      barStatusEl.classList.toggle('is-warn', Boolean(budget.loreTruncated || budget.opticalOverflow));
      if (budget.opticalOverflow) {
        barStatusEl.textContent = `Overflow (${budget.fillPercent}%) · Send as File`;
      } else if (budget.loreTruncated) {
        barStatusEl.textContent = `${budget.fillPercent}% · ${budget.keptLoreBlocks}/${budget.totalLoreBlocks} blocks`;
      } else {
        barStatusEl.textContent = `${budget.fillPercent}% · TG / Photos OK`;
      }
    }

    const sampleCount = Array.isArray(st.voiceSamples) ? st.voiceSamples.length : 0;
    if (sampleRowEl) sampleRowEl.hidden = sampleCount === 0;
    if (sampleStatusEl && sampleCount > 0) {
      sampleStatusEl.textContent = sampleCount === 1
        ? (st.voiceSamples[0].name || '1 MP3 file')
        : `${sampleCount} audio files`;
    }
    if (bundleBtn) {
      bundleBtn.hidden = sampleCount === 0;
      bundleBtn.textContent = sampleCount > 1 ? `Export PNG + ${sampleCount} MP3` : 'Export PNG + MP3';
    }
    if (pngBtn) {
      pngBtn.classList.toggle('is-primary', sampleCount === 0);
      pngBtn.textContent = sampleCount > 0 ? 'PNG Only' : 'Export PNG';
    }
  }

  async function executeCardPassportExport(includeSamples) {
    if (!cardExportState || !APP.cardCodec || cardExportState.exporting) return;
    const st = cardExportState;
    st.exporting = true;
    const pngBtn = document.getElementById('cardExportPngBtn');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    if (pngBtn) pngBtn.disabled = true;
    if (bundleBtn) bundleBtn.disabled = true;

    try {
      const canvas = document.getElementById('cardExportCanvas');
      const hasAvatarSlot = Boolean(st.avatarImg);
      const hasPillSlot = Boolean(st.pillImg);

      const encoded = await APP.cardCodec.encodePassportPng(st.payload, {
        canvas,
        coverImg: st.customCoverImg || st.avatarImg || null,
        avatarImg: st.avatarImg || null,
        pillImg: st.pillImg || null,
        hasAvatarSlot,
        hasPillSlot,
        pillInCover: Boolean(st.pillInCover),
        pillCoverMode: st.pillCoverMode || null,
        pillCrop: st.pillCrop || null,
        sourcePersona: st.persona,
        loreTree: st.loreTree,
        includeCcv3: true
      });

      const slug = (APP.lore && typeof APP.lore.slugifyId === 'function')
        ? APP.lore.slugifyId(st.persona && st.persona.name, 'persona')
        : 'persona';
      const pngName = `${slug}-card.png`;

      const filesToShare = [];
      const downloadItems = [{ blob: encoded.blob, name: pngName }];

      if (typeof File !== 'undefined') {
        filesToShare.push(new File([encoded.blob], pngName, { type: 'image/png' }));
      }

      if (includeSamples && Array.isArray(st.voiceSamples) && st.voiceSamples.length > 0 && APP.media && typeof APP.media.dataUrlToBlob === 'function') {
        for (let i = 0; i < st.voiceSamples.length; i++) {
          const smp = st.voiceSamples[i];
          if (!smp || !smp.dataUrl) continue;
          const parsed = APP.media.dataUrlToBlob(smp.dataUrl, 'audio/mpeg');
          if (!parsed || !parsed.blob) continue;
          const ext = parsed.mimeType.includes('wav') ? 'wav' : 'mp3';
          const rawSmpName = (smp.name && smp.name.trim()) ? smp.name.trim() : `${slug}-voice-${i + 1}.${ext}`;
          downloadItems.push({ blob: parsed.blob, name: rawSmpName });
          if (typeof File !== 'undefined') {
            filesToShare.push(new File([parsed.blob], rawSmpName, { type: parsed.mimeType || 'audio/mpeg' }));
          }
        }
      }

      const ua = navigator.userAgent || '';
      const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      let shared = false;

      if (isMobileTouch && typeof navigator.share === 'function' && filesToShare.length > 0) {
        try {
          if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: filesToShare })) {
            await navigator.share({ files: filesToShare });
            shared = true;
          }
        } catch (err) {
          if (err && err.name === 'AbortError') {
            return;
          }
        }
      }

      if (!shared) {
        for (let i = 0; i < downloadItems.length; i++) {
          const item = downloadItems[i];
          setTimeout(() => triggerBlobDownload(item.blob, item.name), i * 260);
        }
      }

      closeCardExportModal();
      showToast(downloadItems.length > 1 ? `Exported PNG + ${downloadItems.length - 1} MP3` : `Exported ${pngName}`);
    } catch (err) {
      showToast(err && err.message ? err.message : 'Export failed');
    } finally {
      if (cardExportState) cardExportState.exporting = false;
      if (pngBtn) pngBtn.disabled = false;
      if (bundleBtn) bundleBtn.disabled = false;
    }
  }

  function ensureCardExportModalBindings() {
    if (cardExportModalBound) return;
    cardExportModalBound = true;

    const backdrop = document.getElementById('cardExportBackdrop');
    const cancelBtn = document.getElementById('cardExportCancelBtn');
    const pngBtn = document.getElementById('cardExportPngBtn');
    const bundleBtn = document.getElementById('cardExportBundleBtn');
    const coverBtn = document.getElementById('cardExportCoverBtn');
    const coverInput = document.getElementById('cardExportCoverInput');

    if (backdrop) backdrop.addEventListener('click', closeCardExportModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeCardExportModal);
    if (pngBtn) pngBtn.addEventListener('click', () => executeCardPassportExport(false));
    if (bundleBtn) bundleBtn.addEventListener('click', () => executeCardPassportExport(true));

    if (coverBtn && coverInput) {
      coverBtn.addEventListener('click', () => {
        if (!cardExportState || cardExportState.exporting) return;
        coverInput.value = '';
        coverInput.click();
      });
      coverInput.addEventListener('change', async () => {
        const file = coverInput.files && coverInput.files[0];
        coverInput.value = '';
        if (!file || !cardExportState || !APP.cardCodec) return;
        try {
          const img = await APP.cardCodec.loadImageFromBlob(file);
          if (!cardExportState) return;
          cardExportState.customCoverImg = img;
          cardExportState.pillInCover = false;
          cardExportState.pillCoverMode = null;
          cardExportState.pillCrop = null;
          await renderCardExportPreview();

          if (cardExportState && cardExportState.pillImg && typeof APP.cardCodec.matchPillInCover === 'function') {
            const match = APP.cardCodec.matchPillInCover(img, cardExportState.pillImg);
            if (match && (match.kind === 'crop' || match.kind === 'exact')) {
              let shouldHide = false;
              if (APP.modal && typeof APP.modal.openConfirm === 'function') {
                const cBg = document.getElementById('confirmDialogBackdrop');
                const cMd = document.getElementById('confirmDialogModal');
                if (cBg) cBg.style.zIndex = '120';
                if (cMd) cMd.style.zIndex = '121';
                try {
                  shouldHide = await APP.modal.openConfirm(
                    match.kind === 'exact'
                      ? {
                          title: 'Same Image as Banner',
                          message: 'This image matches your banner. Use it as the cover and hide the duplicate strip below?',
                          confirmLabel: 'Use as Cover',
                          cancelLabel: 'Keep Both',
                          danger: false
                        }
                      : {
                          title: 'Banner Found in Cover',
                          message: 'This cover already includes your banner. Hide the bottom strip and extract the banner from the cover on import?',
                          confirmLabel: 'Hide Banner',
                          cancelLabel: 'Keep Both',
                          danger: false
                        }
                  );
                } finally {
                  if (cBg) cBg.style.zIndex = '';
                  if (cMd) cMd.style.zIndex = '';
                }
              }
              if (cardExportState && cardExportState.customCoverImg === img && shouldHide) {
                cardExportState.pillInCover = true;
                cardExportState.pillCoverMode = match.kind;
                cardExportState.pillCrop = match.cropRect || null;
                await renderCardExportPreview();
              }
            }
          }
          showToast('Cover updated');
        } catch (_) {
          showToast('Failed to load cover image');
        }
      });
    }
  }

  async function openCardExportModal(targetIdx = null) {
    if (state.micState !== 'idle') return;
    if (!APP.cardCodec || typeof APP.cardCodec.encodePassportPng !== 'function') {
      exportActivePersonaV2Json(targetIdx);
      return;
    }

    ensureCardExportModalBindings();
    closePopover();
    ui.closeVoicePresetContextMenu();
    closePersonaPicker();

    const list = Array.isArray(state.personas) ? state.personas : [];
    const useIndexed = Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex;
    const rawPersona = useIndexed ? list[targetIdx] : (state.personaDraft || getActivePersona());
    if (!rawPersona) return;

    const persona = normalizePersona(rawPersona, rawPersona.aiHistoryAccess, rawPersona.aiPersonaAccess);
    const pid = persona.id || getActivePersonaId();
    const loreTree = (pid && APP.lore && typeof APP.lore.loadTree === 'function')
      ? await APP.lore.loadTree(pid)
      : (useIndexed ? null : getActiveLoreTreeSync());

    ensureVoicePresetsNormalized(state.voicePresets);
    let voicePreset = null;
    let voiceSamples = [];
    if (persona.linkedVoice) {
      const entry = findVoicePresetEntry(persona.linkedVoice);
      if (entry && entry.preset) {
        const srcVoice = (!useIndexed && entry.key === state.activeVoicePreset && state.voiceDraft)
          ? state.voiceDraft
          : entry.preset;
        voicePreset = Object.assign({}, srcVoice, {
          name: ui.getPresetDisplayName(entry.key)
        });
        voiceSamples = Array.isArray(srcVoice.samples) ? srcVoice.samples.slice() : [];
      }
    }
    const sampleRefs = voiceSamples.length > 0 ? await computeVoiceSampleRefs(voiceSamples) : [];

    const avatarImg = (persona.avatar && persona.avatar.dataUrl)
      ? await APP.cardCodec.loadImageFromDataUrl(persona.avatar.dataUrl)
      : null;
    const pillImg = (persona.pillBg && persona.pillBg.dataUrl)
      ? await APP.cardCodec.loadImageFromDataUrl(persona.pillBg.dataUrl)
      : null;

    cardExportState = {
      persona,
      loreTree,
      voicePreset,
      voiceSamples,
      sampleRefs,
      avatarImg,
      pillImg,
      customCoverImg: null,
      pillInCover: false,
      pillCoverMode: null,
      pillCrop: null,
      payload: null,
      budget: null,
      exporting: false
    };

    const titleEl = document.getElementById('cardExportTitle');
    if (titleEl) {
      titleEl.textContent = `Export · ${persona.name || 'Character'}`;
    }

    const backdrop = document.getElementById('cardExportBackdrop');
    const modal = document.getElementById('cardExportModal');
    if (backdrop) {
      backdrop.classList.add('visible');
      backdrop.setAttribute('aria-hidden', 'false');
    }
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }

    try {
      await renderCardExportPreview();
    } catch (err) {
      showToast(err && err.message ? err.message : 'Preview render failed');
    }
  }

  function renderCardImportReportList() {
    const listEl = document.getElementById('cardImportReportList');
    const attachBtn = document.getElementById('cardImportAttachMp3Btn');
    if (!listEl || !cardImportReportState) return;

    const items = cardImportReportState.items || [];
    listEl.innerHTML = '';
    items.forEach((it) => {
      const row = document.createElement('div');
      row.className = `card-import-report-row${it.kind === 'warn' ? ' is-warn' : (it.kind === 'ok' ? ' is-ok' : '')}`;
      row.innerHTML = `
        <span class="card-import-report-k">${escapeHtml(it.label || '')}</span>
        <span class="card-import-report-v">${escapeHtml(it.value || '')}</span>
        ${it.sub ? `<span class="card-import-report-sub">${escapeHtml(it.sub)}</span>` : ''}
      `;
      listEl.appendChild(row);
    });

    const hasMissing = Boolean(cardImportReportState.voiceKey && Array.isArray(cardImportReportState.missingSamples) && cardImportReportState.missingSamples.length > 0);
    if (attachBtn) {
      attachBtn.hidden = !hasMissing;
      if (hasMissing) {
        const cnt = cardImportReportState.missingSamples.length;
        attachBtn.textContent = cnt > 1 ? `Attach MP3 Samples (${cnt})` : 'Attach MP3 Sample';
      }
    }
  }

  function ensureCardImportReportBindings() {
    if (cardImportReportBound) return;
    cardImportReportBound = true;

    const backdrop = document.getElementById('cardImportReportBackdrop');
    const doneBtn = document.getElementById('cardImportReportDoneBtn');
    const attachBtn = document.getElementById('cardImportAttachMp3Btn');
    const sampleInput = document.getElementById('cardImportSampleInput');

    if (backdrop) backdrop.addEventListener('click', closeCardImportReportModal);
    if (doneBtn) doneBtn.addEventListener('click', closeCardImportReportModal);

    if (attachBtn && sampleInput) {
      attachBtn.addEventListener('click', () => {
        if (!cardImportReportState || !cardImportReportState.voiceKey) return;
        sampleInput.value = '';
        // Synchronous click inside live tap gesture (iOS Safari compliant)
        sampleInput.click();
      });

      sampleInput.addEventListener('change', async () => {
        const files = sampleInput.files ? Array.from(sampleInput.files) : [];
        sampleInput.value = '';
        if (!files.length || !cardImportReportState || !cardImportReportState.voiceKey) return;

        const vKey = cardImportReportState.voiceKey;
        const vp = state.voicePresets && state.voicePresets[vKey];
        if (!vp) return;

        if (!Array.isArray(vp.samples)) vp.samples = [];
        let attachedCount = 0;

        for (let i = 0; i < files.length && vp.samples.length < ui.MAX_VOICE_SAMPLES; i++) {
          const f = files[i];
          if (!f || f.size > ui.MAX_VOICE_SAMPLE_BYTES) continue;
          const mime = (f.type || '').toLowerCase();
          if (!mime.startsWith('audio/') && !/\.(?:mp3|wav|m4a|ogg|aac)$/i.test(f.name || '')) continue;
          try {
            const dataUrl = await ui.readAudioFileAsDataUrl(f);
            if (!/^data:audio\//i.test(dataUrl)) continue;
            vp.samples.push({
              id: 'smp-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
              name: f.name || `sample-${vp.samples.length + 1}.mp3`,
              size: f.size || 0,
              dataUrl
            });
            attachedCount += 1;
          } catch (_) {}
        }

        if (attachedCount > 0) {
          if (state.activeVoicePreset === vKey && state.voiceDraft) {
            state.voiceDraft.samples = vp.samples.map((s) => Object.assign({}, s));
          }
          cardImportReportState.missingSamples = [];
          cardImportReportState.items = cardImportReportState.items.map((it) => {
            if (it.id === 'sample') {
              return {
                id: 'sample',
                kind: 'ok',
                label: 'Voice Sample',
                value: `Attached ${attachedCount} audio ${attachedCount === 1 ? 'file' : 'files'}`,
                sub: 'Saved to linked voice preset.'
              };
            }
            return it;
          });
          ui.syncAudioPanelUI();
          persistSettings(true);
          renderCardImportReportList();
          showToast(`Attached ${attachedCount} audio ${attachedCount === 1 ? 'sample' : 'samples'}`);
        } else {
          showToast('Select a valid MP3/WAV file (max 6 MB)');
        }
      });
    }
  }

  function openCardImportReportModal(opts) {
    ensureCardImportReportBindings();
    cardImportReportState = {
      title: (opts && opts.title) || 'Import Report',
      items: (opts && Array.isArray(opts.items)) ? opts.items.slice() : [],
      voiceKey: (opts && opts.voiceKey) || '',
      missingSamples: (opts && Array.isArray(opts.missingSamples)) ? opts.missingSamples.slice() : []
    };

    const titleEl = document.getElementById('cardImportReportTitle');
    if (titleEl) titleEl.textContent = cardImportReportState.title;
    renderCardImportReportList();

    const backdrop = document.getElementById('cardImportReportBackdrop');
    const modal = document.getElementById('cardImportReportModal');
    if (backdrop) {
      backdrop.classList.add('visible');
      backdrop.setAttribute('aria-hidden', 'false');
    }
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }
  }

  async function applyBbckPassportImport(res) {
    const list = Array.isArray(state.personas) ? state.personas : [];
    const incomingId = typeof res.personaId === 'string' ? res.personaId.trim() : '';
    const existingIdx = incomingId ? list.findIndex((p) => p && p.id === incomingId) : -1;

    let targetIdx = -1;
    let mode = 'new'; // 'update' | 'new' | 'reuse_empty'
    let preservedTransport = null;

    if (existingIdx !== -1) {
      const existingName = getPersonaDisplayName(existingIdx);
      let shouldUpdate = false;
      if (APP.modal && typeof APP.modal.openConfirm === 'function') {
        shouldUpdate = await APP.modal.openConfirm({
          title: 'Persona Already Exists',
          message: `"${existingName}" matches this card ID. Update it in place (keeps local API/Self-Host settings) or import as a separate copy?`,
          confirmLabel: 'Update',
          cancelLabel: 'Import as Copy',
          danger: false
        });
      }
      if (shouldUpdate) {
        mode = 'update';
        targetIdx = existingIdx;
        const ex = list[existingIdx];
        preservedTransport = {
          linkedModel: ex.linkedModel || '',
          linkedReasoning: ex.linkedReasoning || '',
          customModelEnabled: Boolean(ex.customModelEnabled),
          customApiEnabled: Boolean(ex.customApiEnabled),
          customApiProvider: ex.customApiProvider || 'auto',
          customApiUrl: ex.customApiUrl || '',
          customApiKey: ex.customApiKey || '',
          customApiModel: ex.customApiModel || '',
          customApiReasoning: ex.customApiReasoning || '',
          selfHostEnabled: Boolean(ex.selfHostEnabled),
          selfHostUrl: ex.selfHostUrl || '',
          selfHostApiKey: ex.selfHostApiKey || '',
          selfHostModel: ex.selfHostModel || '',
          selfHostManualModel: ex.selfHostManualModel || '',
          selfHostReasoning: ex.selfHostReasoning || '',
          aiHistoryAccess: ex.aiHistoryAccess,
          aiPersonaAccess: ex.aiPersonaAccess
        };
      } else {
        mode = 'new';
      }
    } else {
      // Reuse active slot only if it is completely untouched/empty
      const curActive = list[state.activePersonaIndex];
      const isBlankSlot = Boolean(
        curActive &&
        !String(curActive.name || '').trim() &&
        !String(curActive.instructions || '').trim() &&
        !String(curActive.firstMes || '').trim() &&
        !curActive.avatar &&
        !curActive.pillBg
      );
      if (isBlankSlot) {
        mode = 'reuse_empty';
        targetIdx = state.activePersonaIndex;
      }
    }

    const reportItems = [];
    let resolvedLinkedModel = preservedTransport ? preservedTransport.linkedModel : '';
    let resolvedLinkedReasoning = preservedTransport ? preservedTransport.linkedReasoning : '';

    // 1. Match locked LLM model against receiver's current active API key catalog (strictly name-only, zero endpoints/keys)
    if (res.lockedModel && res.lockedModel.name) {
      const activeModels = (APP.chat && typeof APP.chat.getActiveModels === 'function')
        ? APP.chat.getActiveModels()
        : (Array.isArray(state.chatModels) ? state.chatModels : []);
      const match = (APP.cardCodec && typeof APP.cardCodec.matchLlmModel === 'function')
        ? APP.cardCodec.matchLlmModel(res.lockedModel.name, activeModels)
        : { status: 'miss', matchedId: null, matchedModel: null };

      if (match.matchedId) {
        resolvedLinkedModel = match.matchedId;
        const rawReason = normalizeLockReasoning(res.lockedModel.reasoning);
        if (rawReason && match.matchedModel && APP.chat && typeof APP.chat.coerceThinking === 'function') {
          resolvedLinkedReasoning = APP.chat.coerceThinking(match.matchedModel, rawReason);
        } else {
          resolvedLinkedReasoning = rawReason;
        }
        if (match.status === 'family') {
          reportItems.push({
            id: 'llm',
            kind: 'info',
            label: 'LLM Substituted',
            value: `${res.lockedModel.name} → ${match.matchedId}`,
            sub: 'Exact model unavailable on current API key; matched closest model in same family.'
          });
        }
      } else {
        if (!preservedTransport) {
          resolvedLinkedModel = '';
          resolvedLinkedReasoning = '';
        }
        reportItems.push({
          id: 'llm',
          kind: 'warn',
          label: 'Recommended LLM',
          value: res.lockedModel.name,
          sub: 'Not found on your current API key. Using your active chat model instead.'
        });
      }
    }

    // 2. Import / link voice preset by voice.id + check TTS availability & missing MP3 samples
    let resolvedLinkedVoiceId = '';
    let importedVoiceKey = '';
    let missingSamples = [];

    if (res.voiceData && typeof res.voiceData === 'object') {
      const voiceRes = await resolveImportedVoicePreset(res.voiceData);
      if (voiceRes) {
        resolvedLinkedVoiceId = voiceRes.id;
        importedVoiceKey = voiceRes.key;
        missingSamples = Array.isArray(voiceRes.missingSamples) ? voiceRes.missingSamples : [];

        if (voiceRes.ttsRecommended && APP.cardCodec && typeof APP.cardCodec.matchTtsModel === 'function') {
          const ttsCheck = APP.cardCodec.matchTtsModel(voiceRes.ttsRecommended);
          if (!ttsCheck.available) {
            reportItems.push({
              id: 'tts',
              kind: 'warn',
              label: 'Recommended TTS',
              value: ttsCheck.modelName || voiceRes.ttsRecommended,
              sub: ttsCheck.reason || 'Voice preset saved & linked, but this TTS engine requires an API key.'
            });
          }
        }

        if (missingSamples.length > 0) {
          const names = missingSamples.map((s) => s.name).join(', ');
          reportItems.push({
            id: 'sample',
            kind: 'warn',
            label: 'Voice Sample Needed',
            value: names,
            sub: 'Tap below to attach the exported MP3 file for this voice.'
          });
        }
      }
    }

    if (res.stats && res.stats.loreTruncated) {
      reportItems.push({
        id: 'optical',
        kind: 'warn',
        label: 'Optical Photo Transfer',
        value: 'Lore was trimmed to fit compressed photo bar',
        sub: 'Send the PNG as a File (uncompressed) for 100% full lore transfer.'
      });
    }

    // 3. Assemble & save persona
    const finalId = mode === 'update'
      ? incomingId
      : (mode === 'reuse_empty' ? (incomingId || list[targetIdx].id || generatePersonaId()) : ((incomingId && existingIdx === -1) ? incomingId : generatePersonaId()));

    const mergedRaw = Object.assign(
      {},
      res.personaPatch,
      preservedTransport || {},
      {
        id: finalId,
        linkedModel: resolvedLinkedModel,
        linkedReasoning: resolvedLinkedReasoning,
        linkedVoice: resolvedLinkedVoiceId
      }
    );

    const excludeForName = mode === 'new' ? -1 : targetIdx;
    if (typeof makeUniquePersonaName === 'function') {
      mergedRaw.name = makeUniquePersonaName(
        mergedRaw.name || (res.personaPatch && res.personaPatch.name) || 'Persona',
        excludeForName,
        state.personas,
        64
      );
    }

    const normalized = normalizePersona(mergedRaw, mergedRaw.aiHistoryAccess, mergedRaw.aiPersonaAccess);
    if (mode === 'new') {
      state.personas.push(normalized);
      targetIdx = state.personas.length - 1;
    } else {
      state.personas[targetIdx] = normalized;
    }

    state.activePersonaIndex = targetIdx;
    state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess, normalized.aiPersonaAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    // 4. Save Lore Tree (and reset stale chatLoreStates on update)
    const nodes = Array.isArray(res.nodes) ? res.nodes : [];
    const rawSource = typeof res.rawSource === 'string' ? res.rawSource : '';
    if (nodes.length > 0 || rawSource.trim()) {
      await APP.lore.saveTree(normalized.id, {
        nodes,
        rawSource,
        bookMeta: res.bookMeta || undefined
      });
    } else {
      await APP.lore.deleteTree(normalized.id);
    }
    if (mode === 'update') {
      state.chatLoreStates = {};
    }

    // 5. Apply endpoint & linked voice immediately
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(normalized, { persist: false });
    }
    if (importedVoiceKey && state.voicePresets && state.voicePresets[importedVoiceKey]) {
      ui.selectVoicePresetByKey(importedVoiceKey, { source: 'manual' });
    }

    syncPersonaUI();
    ui.syncAudioPanelUI();
    persistSettings(true);

    // If active chat is empty, render starter greeting right away
    const activeChat = core.getActiveChat ? core.getActiveChat() : null;
    if (activeChat && Array.isArray(activeChat.messages) && activeChat.messages.length === 0 && APP.feed && typeof APP.feed.render === 'function') {
      if (activeChat.meta && activeChat.meta.greetingCleared) {
        delete activeChat.meta.greetingCleared;
      }
      APP.feed.render(false);
    }

    if (reportItems.length > 0) {
      openCardImportReportModal({
        title: `Imported · ${normalized.name || 'Character'}`,
        items: reportItems,
        voiceKey: importedVoiceKey,
        missingSamples
      });
    } else {
      const parts = [mode === 'update' ? `Updated ${normalized.name}` : `Imported ${normalized.name}`];
      if (res.source === 'optical') {
        parts.push('optical');
      }
      if (nodes.length > 0) parts.push(`${nodes.length} lore`);
      if (importedVoiceKey) parts.push(`voice: ${ui.getPresetDisplayName(importedVoiceKey)}`);
      showToast(parts.join(' · '));
    }
  }

  async function handlePersonaCardFilePicked(file, targetIdx = null) {
    if (!file || state.micState !== 'idle' || personaCardBusy) return;
    if (!APP.lore || typeof APP.lore.parseImportFile !== 'function') {
      showToast('Card importer unavailable');
      return;
    }

    const list = Array.isArray(state.personas) ? state.personas : [];
    if (Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex) {
      selectPersonaByIndex(targetIdx, { source: 'manual' });
    }

    personaCardBusy = true;
    const spinnerImportBtn = document.getElementById('oledSpinnerLeftBtn-import');
    if (spinnerImportBtn) {
      spinnerImportBtn.disabled = true;
      spinnerImportBtn.setAttribute('aria-disabled', 'true');
    }

    try {
      const pid = getActivePersonaId();
      const curMode = normalizePersonaMode(state.personaDraft && state.personaDraft.mode);
      const res = await APP.lore.parseImportFile(file, {
        charName: (state.personaDraft && (state.personaDraft.nickname || state.personaDraft.name)) || '',
        mode: curMode
      });

      if (res.kind === 'bbck' && res.personaPatch) {
        await applyBbckPassportImport(res);
      } else if (res.kind === 'card' && res.personaPatch) {
        const idx = state.activePersonaIndex;
        const base = state.personaDraft || getActivePersona() || normalizePersona(null);
        const mergedRaw = Object.assign({}, base, res.personaPatch, {
          id: pid || base.id,
          linkedVoice: base.linkedVoice || '',
          aiHistoryAccess: getPersonaAiHistoryAccess(),
          aiPersonaAccess: getPersonaAiPersonaAccess()
        });
        if (!res.personaPatch.avatar && base.avatar) mergedRaw.avatar = base.avatar;
        if (!res.personaPatch.pillBg && base.pillBg) mergedRaw.pillBg = base.pillBg;
        if (typeof makeUniquePersonaName === 'function') {
          mergedRaw.name = makeUniquePersonaName(
            mergedRaw.name || getPersonaDisplayName(idx),
            idx,
            state.personas,
            64
          );
        }

        const normalized = normalizePersona(mergedRaw, mergedRaw.aiHistoryAccess, mergedRaw.aiPersonaAccess);
        state.personas[idx] = normalized;
        state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess, normalized.aiPersonaAccess);
        state.aiHistoryAccess = getPersonaAiHistoryAccess();

        const nodes = Array.isArray(res.nodes) ? res.nodes : [];
        const rawSource = typeof res.rawSource === 'string'
          ? res.rawSource
          : (nodes.length > 0 && typeof APP.lore.serializeNodesToSource === 'function'
            ? APP.lore.serializeNodesToSource(nodes)
            : '');
        if (nodes.length > 0 || rawSource.trim()) {
          await APP.lore.saveTree(normalized.id, {
            nodes,
            rawSource,
            bookMeta: res.bookMeta || undefined
          });
        } else {
          await APP.lore.deleteTree(normalized.id);
        }

        syncPersonaUI();
        persistSettings(true);

        const activeChat = core.getActiveChat ? core.getActiveChat() : null;
        if (activeChat && Array.isArray(activeChat.messages) && activeChat.messages.length === 0 && APP.feed && typeof APP.feed.render === 'function') {
          if (activeChat.meta && activeChat.meta.greetingCleared) {
            delete activeChat.meta.greetingCleared;
          }
          APP.feed.render(false);
        }

        const parts = [`Imported ${normalized.name || 'Card'}`];
        if (nodes.length > 0) parts.push(`${nodes.length} nodes`);
        if (res.stats && res.stats.splitApplied) parts.push('auto-split');
        if (res.stats && res.stats.greetingCount > 1) parts.push(`${res.stats.greetingCount} greetings`);
        showToast(parts.join(' · '));
      } else {
        const newNodes = Array.isArray(res.nodes) ? res.nodes : [];
        const incomingSource = typeof res.rawSource === 'string' && res.rawSource.trim()
          ? res.rawSource.trim()
          : (typeof APP.lore.serializeNodesToSource === 'function' ? APP.lore.serializeNodesToSource(newNodes) : '');
        if (newNodes.length === 0 && !incomingSource) {
          showToast('No lore entries found in file');
          return;
        }
        const existingTree = await APP.lore.loadTree(pid);
        const existingNodes = existingTree && Array.isArray(existingTree.nodes) ? existingTree.nodes : [];
        const existingSource = existingTree && typeof existingTree.rawSource === 'string' && existingTree.rawSource.trim()
          ? existingTree.rawSource.trim()
          : (existingNodes.length > 0 && typeof APP.lore.serializeNodesToSource === 'function'
            ? APP.lore.serializeNodesToSource(existingNodes)
            : '');
        const combinedNodes = existingNodes.concat(newNodes);
        const combinedSource = [existingSource, incomingSource].filter(Boolean).join('\n\n');
        await APP.lore.saveTree(pid, {
          nodes: combinedNodes,
          rawSource: combinedSource,
          bookMeta: res.bookMeta || (existingTree && existingTree.bookMeta) || undefined
        });
        renderPersonaLoreList();
        showToast(`Added ${newNodes.length} ${newNodes.length === 1 ? 'node' : 'nodes'}`);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : 'Import failed');
    } finally {
      personaCardBusy = false;
      if (spinnerImportBtn) {
        spinnerImportBtn.disabled = false;
        spinnerImportBtn.removeAttribute('aria-disabled');
      }
    }
  }

  async function exportActivePersonaV2Json(targetIdx = null) {
    if (state.micState !== 'idle') return;
    if (!APP.lore || typeof APP.lore.exportPersonaAsV2Json !== 'function') return;

    const list = Array.isArray(state.personas) ? state.personas : [];
    const useIndexed = Number.isInteger(targetIdx) && targetIdx >= 0 && targetIdx < list.length && targetIdx !== state.activePersonaIndex;
    const targetPersona = useIndexed ? list[targetIdx] : state.personaDraft;
    const pid = useIndexed
      ? ((targetPersona && typeof targetPersona.id === 'string') ? targetPersona.id.trim() : '')
      : getActivePersonaId();
    const tree = (pid && typeof APP.lore.loadTree === 'function')
      ? await APP.lore.loadTree(pid)
      : (useIndexed ? { version: 1, personaId: pid, updatedAt: 0, nodes: [] } : getActiveLoreTreeSync());
    const v2 = APP.lore.exportPersonaAsV2Json(targetPersona, tree);
    if (!v2) return;

    const jsonStr = JSON.stringify(v2, null, 2);
    const slug = (typeof APP.lore.slugifyId === 'function'
      ? APP.lore.slugifyId(targetPersona && targetPersona.name, 'persona')
      : 'persona');
    const filename = `${slug}-card-v2.json`;
    const blob = new Blob([jsonStr], { type: 'application/json' });

    const ua = navigator.userAgent || '';
    const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isMobileTouch && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      try {
        const fileObj = new File([blob], filename, { type: 'application/json' });
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [fileObj] })) {
          await navigator.share({ files: [fileObj] });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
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
    showToast(`Exported ${filename}`);
  }

  function getEffectiveLoreSourceText(tree) {
    if (!tree || typeof tree !== 'object') return '';
    if (typeof tree.rawSource === 'string' && tree.rawSource.trim()) {
      return tree.rawSource;
    }
    if (Array.isArray(tree.nodes) && tree.nodes.length > 0 && APP.lore && typeof APP.lore.serializeNodesToSource === 'function') {
      return APP.lore.serializeNodesToSource(tree.nodes);
    }
    return '';
  }

  async function openPersonaLoreSourceEditor() {
    if (state.micState !== 'idle' || !APP.lore || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const tree = await APP.lore.loadTree(pid);
    const currentSource = getEffectiveLoreSourceText(tree);

    const nextVal = await APP.modal.openTextEditor({
      title: 'Lore Source',
      fieldType: 'instructions',
      multiline: true,
      value: currentSource,
      placeholder: 'Paste raw lore or ::: Title | key1, key2 ::: blocks...\nNever sent raw to LLM — tap "Turn to Dynamic Lore" to build nodes.',
      trim: false,
      allowEmpty: true
    });

    if (nextVal === null) return;
    const cleaned = String(nextVal).replace(/\r\n/g, '\n');
    const nodes = tree && Array.isArray(tree.nodes) ? tree.nodes : [];
    await APP.lore.saveTree(pid, {
      nodes,
      rawSource: cleaned,
      bookMeta: tree && tree.bookMeta ? tree.bookMeta : undefined
    });
    renderPersonaLoreList();
    showToast(cleaned.trim() ? 'Lore source saved' : 'Lore source cleared');
  }

  async function handleBuildDynamicLoreFromSource() {
    if (state.micState !== 'idle' || personaCardBusy || !APP.lore) return;
    if (typeof APP.lore.compileSourceToNodes !== 'function') return;
    const pid = getActivePersonaId();
    if (!pid) return;

    const tree = await APP.lore.loadTree(pid);
    const rawSource = getEffectiveLoreSourceText(tree).trim();
    if (!rawSource) {
      showToast('Lore source is empty');
      return;
    }

    const charName = (state.personaDraft && (state.personaDraft.nickname || state.personaDraft.name)) || '';
    const compiled = APP.lore.compileSourceToNodes(rawSource, { charName });
    if (!Array.isArray(compiled) || compiled.length === 0) {
      showToast('No lore blocks found');
      return;
    }

    const canonicalSource = typeof APP.lore.serializeNodesToSource === 'function'
      ? APP.lore.serializeNodesToSource(compiled)
      : rawSource;

    await APP.lore.saveTree(pid, {
      nodes: compiled,
      rawSource: canonicalSource,
      bookMeta: tree && tree.bookMeta ? tree.bookMeta : undefined
    });
    if (state.personaDraft && state.personaDraft.loreEnabled === false) {
      state.personaDraft.loreEnabled = true;
      syncPersonaUI();
      persistSettings();
    } else {
      renderPersonaLoreList();
    }
    showToast(`Built ${compiled.length} dynamic ${compiled.length === 1 ? 'node' : 'nodes'}`);
  }

  function handleClearLoreTree() {
    if (state.micState !== 'idle' || !APP.lore) return;
    const pid = getActivePersonaId();
    const tree = getActiveLoreTreeSync();
    const nodeCount = tree && Array.isArray(tree.nodes) ? tree.nodes.length : 0;
    const hasSource = Boolean(getEffectiveLoreSourceText(tree).trim());
    if (!pid || (nodeCount === 0 && !hasSource)) {
      showToast('Lore is already empty');
      return;
    }
    openConfirmDialog({
      title: nodeCount > 0 ? `Clear ${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'}?` : 'Clear Lore Source?',
      subtitle: 'Lore source and all dynamic nodes for this persona will be deleted.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Clear',
      danger: true,
      onConfirm: async () => {
        await APP.lore.deleteTree(pid);
        renderPersonaLoreList();
        showToast('Lore cleared');
      }
    });
  }

  async function handleLoreNodeMenuAction(nodeId, action) {
    if (state.micState !== 'idle' || !APP.lore || !nodeId) return;
    const pid = getActivePersonaId();
    if (!pid) return;
    const tree = await APP.lore.loadTree(pid);
    if (!tree || !Array.isArray(tree.nodes)) return;
    const idx = tree.nodes.findIndex((n) => n && n.id === nodeId);
    if (idx === -1) return;
    const node = tree.nodes[idx];

    if (action === 'toggle-enabled') {
      node.enabled = node.enabled === false;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-constant') {
      node.constant = !node.constant;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-hidden') {
      node.hidden = !node.hidden;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'toggle-selective') {
      if (!node.selective && (!Array.isArray(node.secondaryKeys) || node.secondaryKeys.length === 0)) {
        if (APP.modal && typeof APP.modal.openTextEditor === 'function') {
          const secVal = await APP.modal.openTextEditor({
            title: 'Secondary Keys (for Selective)',
            value: '',
            placeholder: 'secondary1, secondary2',
            maxLength: 300,
            allowEmpty: false
          });
          if (secVal === null || !String(secVal).trim()) return;
          node.secondaryKeys = String(secVal).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
          node.selective = node.secondaryKeys.length > 0;
        }
      } else {
        node.selective = !node.selective;
      }
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }
    if (action === 'cycle-logic') {
      const order = ['and_any', 'and_all', 'not_any', 'not_all'];
      const curI = order.indexOf(node.selectiveLogic);
      node.selectiveLogic = order[(curI + 1) % order.length];
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      showToast(`Selective logic: ${node.selectiveLogic.toUpperCase().replace('_', ' ')}`);
      return;
    }
    if (action === 'toggle-regex') {
      node.useRegex = !node.useRegex;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    if (action === 'edit-content') {
      const next = await APP.modal.openTextEditor({
        title: node.title || 'Node Content',
        fieldType: 'instructions',
        multiline: true,
        value: node.content || '',
        placeholder: 'Node content...',
        trim: true,
        allowEmpty: false
      });
      if (next === null) return;
      node.content = String(next).trim();
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-title') {
      const next = await APP.modal.openTextEditor({
        title: 'Node Title',
        value: node.title || '',
        placeholder: 'Title...',
        maxLength: 100,
        allowEmpty: false
      });
      if (next === null || !String(next).trim()) return;
      node.title = String(next).trim();
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-keys') {
      const next = await APP.modal.openTextEditor({
        title: 'Trigger Keys',
        value: (node.keys || []).join(', '),
        placeholder: 'key1, key2, key3',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.keys = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-sec-keys') {
      const next = await APP.modal.openTextEditor({
        title: 'Secondary Keys',
        value: (node.secondaryKeys || []).join(', '),
        placeholder: 'secondary1, secondary2',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.secondaryKeys = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      node.selective = node.secondaryKeys.length > 0 ? Boolean(node.selective || true) : false;
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-links') {
      const otherIds = tree.nodes.filter((n) => n && n.id !== node.id).map((n) => n.id).slice(0, 12).join(', ');
      const next = await APP.modal.openTextEditor({
        title: 'Linked Node IDs (1-hop)',
        value: (node.links || []).join(', '),
        placeholder: otherIds ? `e.g. ${otherIds}` : 'node_id_1, node_id_2',
        maxLength: 400,
        allowEmpty: true
      });
      if (next === null) return;
      node.links = String(next).split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
      return;
    }

    if (action === 'edit-summary') {
      const next = await APP.modal.openTextEditor({
        title: 'Node Summary (1 line)',
        value: node.summary || '',
        placeholder: 'Brief 1-line summary for index...',
        maxLength: 180,
        allowEmpty: true
      });
      if (next === null) return;
      node.summary = String(next).trim();
      if (typeof APP.lore.serializeNodesToSource === 'function') tree.rawSource = APP.lore.serializeNodesToSource(tree.nodes);
      await APP.lore.saveTree(pid, tree);
      renderPersonaLoreList();
    }
  }

  function requestDeleteLoreNode(nodeId) {
    if (state.micState !== 'idle' || !APP.lore || !nodeId) return;
    const pid = getActivePersonaId();
    const node = findLoreNodeInActiveTree(nodeId);
    if (!pid || !node) return;
    openConfirmDialog({
      title: `Delete "${node.title}"?`,
      subtitle: 'This lore node will be removed from the graph.',
      cancelLabel: 'Cancel',
      confirmLabel: 'Delete',
      danger: true,
      onConfirm: async () => {
        const tree = await APP.lore.loadTree(pid);
        if (!tree || !Array.isArray(tree.nodes)) return;
        const nextNodes = tree.nodes.filter((n) => n && n.id !== nodeId);
        const nextSource = typeof APP.lore.serializeNodesToSource === 'function'
          ? APP.lore.serializeNodesToSource(nextNodes)
          : (tree.rawSource || '');
        await APP.lore.saveTree(pid, { nodes: nextNodes, rawSource: nextSource, bookMeta: tree.bookMeta });
        renderPersonaLoreList();
        showToast(`Deleted: ${node.title}`);
      }
    });
  }

  function renderPersonaLoreList() {
    const listEl = document.getElementById('personaLoreNodesList');
    const nodesCountEl = document.getElementById('personaLoreNodesCount');
    const clearBtn = document.getElementById('personaLoreClearBtn');
    const buildBtn = document.getElementById('personaLoreBuildBtn');
    const sourceBtn = document.getElementById('personaLoreSourceBtn');
    const sourcePreviewEl = document.getElementById('personaLoreSourcePreview');
    const tree = getActiveLoreTreeSync();
    const nodes = tree && Array.isArray(tree.nodes) ? tree.nodes : [];
    const rawSource = getEffectiveLoreSourceText(tree);
    const hasSource = Boolean(rawSource && rawSource.trim());

    if (nodesCountEl) {
      nodesCountEl.textContent = String(nodes.length);
    }
    if (sourcePreviewEl) {
      const oneLine = hasSource ? rawSource.replace(/\s*\n+\s*/g, ' ').trim().slice(0, 120) : '';
      sourcePreviewEl.textContent = oneLine || 'None';
      if (sourceBtn) {
        sourceBtn.classList.toggle('is-placeholder', !oneLine);
      }
    }
    if (buildBtn) {
      buildBtn.disabled = !hasSource;
    }
    if (clearBtn) {
      clearBtn.disabled = nodes.length === 0 && !hasSource;
    }
    if (!listEl) return;

    listEl.innerHTML = '';
    if (nodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lore-node-empty';
      empty.textContent = 'No active nodes yet. Import a card or edit Lore Source and tap Turn to Dynamic Lore.';
      listEl.appendChild(empty);
      return;
    }

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const frag = document.createDocumentFragment();

    nodes.forEach((node) => {
      const item = document.createElement('div');
      item.className = `lore-node-item${node.enabled === false ? ' is-disabled' : ''}`;

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'lore-node-main';

      const head = document.createElement('div');
      head.className = 'lore-node-head';

      const titleEl = document.createElement('span');
      titleEl.className = 'lore-node-title';
      const parent = node.parentId ? byId.get(node.parentId) : null;
      titleEl.textContent = parent ? `${parent.title} › ${node.title}` : node.title;
      head.appendChild(titleEl);

      const badges = document.createElement('span');
      badges.className = 'lore-node-badges';
      if (node.constant) {
        badges.innerHTML += '<span class="lore-badge is-const">Const</span>';
      }
      if (node.hidden) {
        badges.innerHTML += '<span class="lore-badge is-hidden">Hidden</span>';
      }
      if (node.selective) {
        badges.innerHTML += '<span class="lore-badge">Sel</span>';
      }
      if (node.useRegex) {
        badges.innerHTML += '<span class="lore-badge">Rx</span>';
      }
      if (node.enabled === false) {
        badges.innerHTML += '<span class="lore-badge">Off</span>';
      }
      if (badges.childElementCount > 0) {
        head.appendChild(badges);
      }
      mainBtn.appendChild(head);

      if (node.summary) {
        const sumEl = document.createElement('div');
        sumEl.className = 'lore-node-summary';
        sumEl.textContent = node.summary;
        mainBtn.appendChild(sumEl);
      }

      const metaParts = [];
      if (Array.isArray(node.keys) && node.keys.length > 0) {
        metaParts.push(`Keys: ${node.keys.slice(0, 5).join(', ')}${node.keys.length > 5 ? '…' : ''}`);
      } else if (node.constant) {
        metaParts.push('Always active in Zone 1');
      }
      if (Array.isArray(node.links) && node.links.length > 0) {
        metaParts.push(`Links: ${node.links.length}`);
      }
      if (metaParts.length > 0) {
        const keysEl = document.createElement('div');
        keysEl.className = 'lore-node-keys';
        keysEl.textContent = metaParts.join(' · ');
        mainBtn.appendChild(keysEl);
      }

      mainBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleLoreNodeMenuAction(node.id, 'edit-content');
      });

      const actionsEl = document.createElement('div');
      actionsEl.className = 'lore-node-actions';

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'lore-node-ico-btn';
      moreBtn.setAttribute('aria-label', 'Node options');
      moreBtn.innerHTML = ICONS.moreDots;
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openPopover('loreNodeMenu', moreBtn, { nodeId: node.id });
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'lore-node-ico-btn is-danger';
      delBtn.setAttribute('aria-label', 'Delete node');
      delBtn.innerHTML = ICONS.trash;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        requestDeleteLoreNode(node.id);
      });

      actionsEl.appendChild(moreBtn);
      actionsEl.appendChild(delBtn);
      item.appendChild(mainBtn);
      item.appendChild(actionsEl);
      frag.appendChild(item);
    });

    listEl.appendChild(frag);
  }

  function cancelPersonaDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    ui.closeVoicePresetContextMenu();
    const saved = getActivePersona();
    if (!saved) return;
    state.personaDraft = normalizePersona(saved, saved.aiHistoryAccess, saved.aiPersonaAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();
    if (APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(saved, { persist: false });
    }
    syncPersonaUI();
    persistSettings(true);
    showToast('Changes canceled');
  }

  function savePersonaDraftChanges() {
    if (state.micState !== 'idle') return;
    closePopover();
    ui.closeVoicePresetContextMenu();
    const idx = state.activePersonaIndex;
    const prevSaved = state.personas && state.personas[idx] ? state.personas[idx] : null;
    const prevEp = getPersonaEndpointConfig(prevSaved);
    const prevLinked = prevSaved && typeof prevSaved.linkedVoice === 'string' ? prevSaved.linkedVoice : '';
    const normalized = normalizePersona(state.personaDraft, getPersonaAiHistoryAccess(), getPersonaAiPersonaAccess());
    state.personas[idx] = normalized;
    state.personaDraft = normalizePersona(normalized, normalized.aiHistoryAccess, normalized.aiPersonaAccess);
    state.aiHistoryAccess = getPersonaAiHistoryAccess();

    const nextEp = getPersonaEndpointConfig(normalized);
    const endpointChanged =
      prevEp.cacheKey !== nextEp.cacheKey ||
      prevEp.lockedModel !== nextEp.lockedModel ||
      prevEp.lockedReasoning !== nextEp.lockedReasoning ||
      (nextEp.lockedModel && state.modelId !== nextEp.lockedModel) ||
      (nextEp.lockedReasoning && state.thinking !== nextEp.lockedReasoning);
    if (endpointChanged && APP.chat && typeof APP.chat.applyPersonaEndpoint === 'function') {
      APP.chat.applyPersonaEndpoint(normalized, { persist: false });
    }

    const nextLinkedKey = normalized.linkedVoice ? resolveVoicePresetKey(normalized.linkedVoice) : '';
    const prevLinkedKey = prevLinked ? resolveVoicePresetKey(prevLinked) : '';
    if (nextLinkedKey && state.voicePresets && state.voicePresets[nextLinkedKey]) {
      const linkChanged = prevLinkedKey !== nextLinkedKey || state.activeVoicePreset !== nextLinkedKey;
      if (linkChanged) {
        ui.selectVoicePresetByKey(nextLinkedKey, { source: 'manual' });
      }
    }

    syncPersonaUI();
    persistSettings(true);
    schedulePruneOrphanBannerCache();
    showToast(`Saved: ${getPersonaDisplayName(idx)}`);
  }

  function attachPersonaPresetLongPress(btnEl) {
    if (!btnEl || btnEl._personaPresetLongPressBound) return;
    btnEl._personaPresetLongPressBound = true;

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
        ui.suppressClickUntil.personaPreset = Date.now() + 450;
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
      ui.suppressClickUntil.personaPreset = 0;

      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (activePointerId === null || state.micState !== 'idle') return;
        longPressFired = true;
        ui.ctxHoldState.pointerDown = true;
        ui.suppressClickUntil.personaPreset = Date.now() + 1200;
        clearWindowSelection();
        try {
          if (navigator.vibrate) navigator.vibrate(10);
        } catch (_) {}
        ui.openVoicePresetContextMenu(btnEl, 'persona');
      }, ui.VOICE_PRESET_HOLD_MS);
    }, { passive: true });

    btnEl.addEventListener('pointermove', (e) => {
      if (activePointerId === null || e.pointerId !== activePointerId || !holdTimer) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > ui.VOICE_PRESET_MOVE_CANCEL_PX) {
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

    if (personaPanelScrollEl) {
      personaPanelScrollEl.addEventListener('scroll', () => {
        if (holdTimer) {
          clearHoldTimer();
          activePointerId = null;
        }
      }, { passive: true });
    }

    btnEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    btnEl.addEventListener('click', (e) => {
      if (longPressFired || Date.now() < ui.suppressClickUntil.personaPreset) {
        longPressFired = false;
        ui.suppressClickUntil.personaPreset = 0;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    }, true);
  }

  function ensurePersonaPanelBindings() {
    if (personaPanelBound || !personaPanel) return;
    personaPanelBound = true;

    attachPersonaPresetLongPress(personaSelectBtn);

    personaMoreBtn = document.getElementById('personaMoreBtn');
    if (personaMoreBtn) {
      personaMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (ui.isVoicePresetContextMenuOpen() && ui.getVoicePresetCtxAnchorEl() === personaMoreBtn) {
          ui.closeVoicePresetContextMenu();
          return;
        }
        ui.openVoicePresetContextMenu(personaMoreBtn, 'persona');
      });
    }

    personaLinkVoiceMoreBtn = document.getElementById('personaLinkVoiceMoreBtn');
    if (personaLinkVoiceMoreBtn) {
      personaLinkVoiceMoreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (ui.isVoicePresetContextMenuOpen() && ui.getVoicePresetCtxAnchorEl() === personaLinkVoiceMoreBtn) {
          ui.closeVoicePresetContextMenu();
          return;
        }
        const linkedRef = (state.personaDraft && typeof state.personaDraft.linkedVoice === 'string')
          ? state.personaDraft.linkedVoice.trim()
          : '';
        const linkedEntry = linkedRef ? findVoicePresetEntry(linkedRef) : null;
        ui.openVoicePresetContextMenu(personaLinkVoiceMoreBtn, 'linkedVoice', {
          targetKey: linkedEntry ? linkedEntry.key : ''
        });
      });
    }

    [
      ['personaSettingsAccordionBtn', 'personaSettingsCollapse'],
      ['personaKnowledgeAccordionBtn', 'personaKnowledgeCollapse'],
      ['personaLoreNodesAccordionBtn', 'personaLoreNodesCollapse'],
      ['personaVisualsAccordionBtn', 'personaVisualsCollapse'],
      ['personaModelApiAccordionBtn', 'personaModelApiCollapse']
    ].forEach(([btnId, colId]) => {
      const btnEl = document.getElementById(btnId);
      const colEl = document.getElementById(colId);
      if (btnEl && colEl) {
        btnEl.addEventListener('click', () => {
          if (state.micState !== 'idle') return;
          toggleAccordion(btnEl, colEl);
        });
      }
    });

    if (personaInstructionsFieldWrap) {
      personaInstructionsFieldWrap.addEventListener('click', (e) => {
        if (e.target === personaInstructionsPreviewInput) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaInstructionsEditor();
      });
    }

    if (personaInstructionsPreviewInput) {
      let piDownX = 0;
      let piDownY = 0;
      let piScrollTop = 0;
      let piMoved = false;

      personaInstructionsPreviewInput.addEventListener('pointerdown', (e) => {
        piDownX = e.clientX;
        piDownY = e.clientY;
        piScrollTop = personaInstructionsPreviewInput.scrollTop;
        piMoved = false;
      }, { passive: true });

      personaInstructionsPreviewInput.addEventListener('pointermove', (e) => {
        if (
          Math.hypot(e.clientX - piDownX, e.clientY - piDownY) > 8 ||
          Math.abs(personaInstructionsPreviewInput.scrollTop - piScrollTop) > 2
        ) {
          piMoved = true;
        }
      }, { passive: true });

      personaInstructionsPreviewInput.addEventListener('focus', () => {
        try { personaInstructionsPreviewInput.blur(); } catch (_) {}
      });

      personaInstructionsPreviewInput.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (piMoved) {
          piMoved = false;
          return;
        }
        openPersonaInstructionsEditor();
      });
    }

    if (personaPanelCloseBtn) {
      personaPanelCloseBtn.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        setBottomPanel(null);
      });
    }

    if (personaFabCancelBtn) {
      personaFabCancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        cancelPersonaDraftChanges();
      });
    }

    if (personaFabDoneBtn) {
      personaFabDoneBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        savePersonaDraftChanges();
      });
    }

    const bindVisualInput = (inputEl, kind) => {
      if (!inputEl) return;
      inputEl.addEventListener('change', () => {
        const file = inputEl.files && inputEl.files[0];
        inputEl.value = '';
        if (file) {
          handlePersonaVisualFilePicked(file, kind);
        }
      });
    };
    bindVisualInput(personaAvatarFileInput, 'avatar');
    bindVisualInput(personaBgFileInput, 'pillBg');



    const openPersonaRingColorPicker = async () => {
      if (state.micState !== 'idle') return;
      if (!APP.modal || typeof APP.modal.openSpectrumColorPicker !== 'function') return;
      const defHex = HANDS_FREE_DEFAULT_RING_COLOR || '#B8ECFF';
      const curHex = normalizeHexColor(state.personaDraft && state.personaDraft.hfRingColor) || defHex;
      const picked = await APP.modal.openSpectrumColorPicker({
        title: 'Hands-Free Ring',
        value: curHex,
        defaultValue: defHex
      });
      if (picked === null) return;
      const norm = normalizeHexColor(picked);
      state.personaDraft.hfRingColor = (!norm || norm === defHex) ? '' : norm;
      syncPersonaUI();
      persistSettings();
    };

    const ringColorRow = document.getElementById('personaRingColorRow');
    const ringColorBtn = personaRingColorBtn || document.getElementById('personaRingColorBtn');
    if (ringColorRow) {
      ringColorRow.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#personaRingColorBtn')) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaRingColorPicker();
      });
    }
    if (ringColorBtn) {
      ringColorBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPersonaRingColorPicker();
      });
    }

    // Card / Document Import file input (triggered from context menu & OLED Persona Picker)
    const cardFileInput = document.getElementById('personaCardFileInput');
    if (cardFileInput) {
      cardFileInput.addEventListener('change', () => {
        const f = cardFileInput.files && cardFileInput.files[0];
        const targetIdx = pendingPersonaImportIdx;
        pendingPersonaImportIdx = null;
        cardFileInput.value = '';
        if (f) handlePersonaCardFilePicked(f, targetIdx);
      });
    }

    // Card Bridge: Canonical Character Name ({{char}}) decoupled from UI label persona.name
    const charNameInput = document.getElementById('personaCharNameInput');
    if (charNameInput) {
      charNameInput.addEventListener('input', () => {
        const cleanVal = charNameInput.value.slice(0, 64);
        const curMeta = (state.personaDraft && state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta === 'object')
          ? Object.assign({}, state.personaDraft.cardMeta)
          : {};
        curMeta.charName = cleanVal;
        state.personaDraft.cardMeta = normalizeCardMeta(curMeta);
        syncPersonaDirtyBar();
        persistSettings();
      });
      charNameInput.addEventListener('blur', () => {
        const cleanVal = charNameInput.value.trim().slice(0, 64);
        if (charNameInput.value !== cleanVal) charNameInput.value = cleanVal;
        const curMeta = (state.personaDraft && state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta === 'object')
          ? Object.assign({}, state.personaDraft.cardMeta)
          : {};
        curMeta.charName = cleanVal;
        state.personaDraft.cardMeta = normalizeCardMeta(curMeta);
        syncPersonaDirtyBar();
        persistSettings();
      });
    }

    // Master Mode & Character Card Bridge master switches
    const masterModeToggle = document.getElementById('personaMasterModeToggle');
    if (masterModeToggle) {
      masterModeToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        const nextVal = !Boolean(state.personaDraft.masterMode);
        state.personaDraft.masterMode = nextVal;
        if (nextVal && state.personaDraft.aiPersonaAccess !== 'read_write') {
          state.personaDraft.aiPersonaAccess = 'read_write';
        }
        syncPersonaUI();
        persistSettings();
      });
    }

    const syncUntouchedActiveGreeting = () => {
      const activeChat = core && typeof core.getActiveChat === 'function' ? core.getActiveChat() : null;
      if (!activeChat || !Array.isArray(activeChat.messages) || state.generatingMsgId) return;
      const d = state.personaDraft;
      const allowGreeting = Boolean(d && d.charCardEnabled !== false && d.firstMesEnabled !== false);
      const isUntouchedGreeting = activeChat.messages.length === 1 && Boolean(activeChat.messages[0] && activeChat.messages[0].isGreeting);
      if (!allowGreeting && isUntouchedGreeting) {
        const gMsg = activeChat.messages[0];
        if (gMsg && state.ttsPlayingMsgId === gMsg.id && APP.tts && typeof APP.tts.stop === 'function') {
          APP.tts.stop('greeting_disabled');
        }
        activeChat.messages = [];
        if (core && typeof core.persistChat === 'function') core.persistChat(activeChat);
        if (APP.feed && typeof APP.feed.render === 'function') APP.feed.render(false);
      } else if (allowGreeting && activeChat.messages.length === 0) {
        if (activeChat.meta && activeChat.meta.greetingCleared) {
          delete activeChat.meta.greetingCleared;
        }
        if (APP.feed && typeof APP.feed.render === 'function') APP.feed.render(false);
      }
    };

    const charCardToggle = document.getElementById('personaCharCardToggle');
    if (charCardToggle) {
      charCardToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.charCardEnabled = state.personaDraft.charCardEnabled === false;
        syncPersonaUI();
        syncUntouchedActiveGreeting();
        persistSettings();
      });
    }

    const firstMesToggle = document.getElementById('personaFirstMesToggle');
    if (firstMesToggle) {
      firstMesToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.firstMesEnabled = state.personaDraft.firstMesEnabled === false;
        syncPersonaUI();
        syncUntouchedActiveGreeting();
        persistSettings();
      });
    }

    // Card Bridge: Dynamic Lore toggle, Lore Source modal row, Turn to Dynamic Lore & Clear buttons
    const loreEnabledToggle = document.getElementById('personaLoreEnabledToggle');
    if (loreEnabledToggle) {
      loreEnabledToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.loreEnabled = state.personaDraft.loreEnabled === false;
        syncPersonaUI();
        persistSettings();
      });
    }

    const loreSourceRow = document.getElementById('personaLoreSourceRow');
    const loreSourceBtn = document.getElementById('personaLoreSourceBtn');
    if (loreSourceRow) {
      loreSourceRow.addEventListener('click', (e) => {
        if (e.target && e.target.closest && e.target.closest('#personaLoreSourceBtn')) return;
        e.preventDefault();
        e.stopPropagation();
        openPersonaLoreSourceEditor();
      });
    }
    if (loreSourceBtn) {
      loreSourceBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPersonaLoreSourceEditor();
      });
    }

    const loreBuildBtn = document.getElementById('personaLoreBuildBtn');
    if (loreBuildBtn) loreBuildBtn.addEventListener('click', handleBuildDynamicLoreFromSource);

    const clearTreeBtn = document.getElementById('personaLoreClearBtn');
    if (clearTreeBtn) clearTreeBtn.addEventListener('click', handleClearLoreTree);

    // Hard Rules (Block 3 persistent persona rules with live 1,200 char counter)
    bindPreviewModalField(
      document.getElementById('personaHardRulesFieldWrap'),
      document.getElementById('personaHardRulesPreview'),
      () => {
        const hrMax = (cfg.CHAT_MEMORY_LIMITS && cfg.CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
        return openPersonaFieldEditor(
          'hardRules',
          'Hard Rules',
          'Strict persistent rules (always enforced)...',
          { maxLength: hrMax, showCharCount: true }
        );
      }
    );

    // Show Avatar & Banner switch (2-way synced with bottom pill expanded/collapsed state)
    const bannerBarToggle = document.getElementById('personaBannerBarToggle');
    if (bannerBarToggle) {
      bannerBarToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || state.micStarting) return;
        const isCollapsed = (APP.ui && typeof APP.ui.isTier2Collapsed === 'function')
          ? APP.ui.isTier2Collapsed()
          : document.documentElement.classList.contains('t2-collapsed');
        if (APP.ui && typeof APP.ui.setTier2Collapsed === 'function') {
          APP.ui.setTier2Collapsed(!isCollapsed);
        }
        syncPersonaBannerBarSwitch();
      });
    }
    if (bus && typeof bus.on === 'function') {
      bus.on('tier2:collapsed', () => syncPersonaBannerBarSwitch());
    }

    // Modal preview fields (Scenario, First Message, Dialogue Examples, Post-History, User Bio)
    bindPreviewModalField(
      document.getElementById('personaScenarioWrap'),
      document.getElementById('personaScenarioPreview'),
      () => openPersonaFieldEditor('scenario', 'Scenario', 'Setting or scene context...')
    );
    bindPreviewModalField(
      document.getElementById('personaFirstMesWrap'),
      document.getElementById('personaFirstMesPreview'),
      () => openPersonaFieldEditor('firstMes', 'First Message / Greeting', 'Opening message on new chat...')
    );
    bindPreviewModalField(
      document.getElementById('personaMesExampleWrap'),
      document.getElementById('personaMesExamplePreview'),
      () => openPersonaFieldEditor('mesExample', 'Examples of Dialogue (max 3 exchanges / 6 msgs)', 'Few-shot dialogue examples (<START>, {{char}}:, or quotes)...')
    );
    bindPreviewModalField(
      document.getElementById('personaPostHistoryWrap'),
      document.getElementById('personaPostHistoryPreview'),
      () => openPersonaFieldEditor('postHistoryInstructions', 'Post-History Instructions', 'Ephemeral tail reminder before Tag Pack...')
    );
    bindPreviewModalField(
      document.getElementById('personaUserBioWrap'),
      document.getElementById('personaUserBioPreview'),
      () => openPersonaFieldEditor('__userBio__', 'User Bio ({{user}})', 'Short user bio (optional)...', { maxLength: 2000, trim: true })
    );

    const userNameInput = document.getElementById('personaUserNameInput');
    if (userNameInput) {
      userNameInput.addEventListener('input', () => {
        const cleanName = userNameInput.value.slice(0, 48);
        state.userProfile = normalizeUserProfile({
          name: cleanName,
          bio: (state.userProfile && state.userProfile.bio) || ''
        });
        persistSettings();
      });
      userNameInput.addEventListener('blur', () => {
        const norm = normalizeUserProfile(state.userProfile);
        state.userProfile = norm;
        if (userNameInput.value !== norm.name) userNameInput.value = norm.name;
        persistSettings(true);
      });
    }

    // Model, API Key and Self-Host bindings
    let customApiKeyFetchTimer = null;
    const customModelToggle = document.getElementById('personaCustomModelToggle');
    const customApiToggle = document.getElementById('personaCustomApiToggle');
    const customApiUrlInput = document.getElementById('personaCustomApiUrlInput');
    const customApiKeyInput = document.getElementById('personaCustomApiKeyInput');
    const customApiRefreshBtn = document.getElementById('personaCustomApiRefreshBtn');
    const selfHostToggle = document.getElementById('personaSelfHostToggle');
    const selfHostUrlInput = document.getElementById('personaSelfHostUrlInput');
    const selfHostKeyInput = document.getElementById('personaSelfHostKeyInput');
    const selfHostRefreshBtn = document.getElementById('personaSelfHostRefreshBtn');
    const selfHostManualModelInput = document.getElementById('personaSelfHostManualModelInput');

    if (customModelToggle) {
      customModelToggle.addEventListener('click', () => {
        if (state.micState !== 'idle') return;
        state.personaDraft.customModelEnabled = !Boolean(state.personaDraft.customModelEnabled);
        syncPersonaUI();
        persistSettings();
      });
    }

    if (customApiToggle) {
      customApiToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.personaDraft.customModelEnabled) return;
        const nextOn = !Boolean(state.personaDraft.customApiEnabled);
        state.personaDraft.customApiEnabled = nextOn;
        if (nextOn) {
          state.personaDraft.selfHostEnabled = false;
        }
        syncPersonaUI();
        persistSettings();
        if (nextOn && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          const ep = getDraftEndpointConfigForBlock('custom_api');
          if (ep.isOpenRouter || ep.apiKey || (ep.provider === 'custom' && ep.baseUrl)) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        }
      });
    }

    if (selfHostToggle) {
      selfHostToggle.addEventListener('click', () => {
        if (state.micState !== 'idle' || !state.personaDraft.customModelEnabled) return;
        const nextOn = !Boolean(state.personaDraft.selfHostEnabled);
        state.personaDraft.selfHostEnabled = nextOn;
        if (nextOn) {
          state.personaDraft.customApiEnabled = false;
        }
        syncPersonaUI();
        persistSettings();
        if (nextOn && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          const ep = getDraftEndpointConfigForBlock('self_host');
          if (ep.baseUrl) {
            APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
          }
        }
      });
    }

    if (customApiUrlInput) {
      customApiUrlInput.addEventListener('input', () => {
        state.personaDraft.customApiUrl = normalizeEndpointUrl(customApiUrlInput.value, { forOpenAiCompat: true });
        state.personaDraft.customApiProvider = 'auto';
        syncPersonaUI();
        persistSettings();
      });
      customApiUrlInput.addEventListener('change', () => {
        const clean = normalizeEndpointUrl(customApiUrlInput.value, { forOpenAiCompat: true });
        state.personaDraft.customApiUrl = clean;
        state.personaDraft.customApiProvider = 'auto';
        if (customApiUrlInput.value !== clean) customApiUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
        const ep = getDraftEndpointConfigForBlock('custom_api');
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.apiKey || (ep.provider === 'custom' && ep.baseUrl))) {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      });
      customApiUrlInput.addEventListener('blur', () => {
        const clean = normalizeEndpointUrl(customApiUrlInput.value, { forOpenAiCompat: true });
        state.personaDraft.customApiUrl = clean;
        if (customApiUrlInput.value !== clean) customApiUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
      });
    }

    if (customApiKeyInput) {
      customApiKeyInput.addEventListener('input', () => {
        state.personaDraft.customApiKey = sanitizeApiKey(customApiKeyInput.value);
        syncPersonaUI();
        persistSettings();
        clearTimeout(customApiKeyFetchTimer);
        if (state.personaDraft.customApiKey.length >= 12) {
          customApiKeyFetchTimer = setTimeout(() => {
            customApiKeyFetchTimer = null;
            const ep = getDraftEndpointConfigForBlock('custom_api');
            if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || ep.baseUrl)) {
              APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
            }
          }, 700);
        }
      });
      const commitPersonaApiKey = () => {
        clearTimeout(customApiKeyFetchTimer);
        customApiKeyFetchTimer = null;
        const clean = sanitizeApiKey(customApiKeyInput.value);
        state.personaDraft.customApiKey = clean;
        if (customApiKeyInput.value !== clean) customApiKeyInput.value = clean;
        syncPersonaUI();
        persistSettings();
        const ep = getDraftEndpointConfigForBlock('custom_api');
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function' && (ep.isOpenRouter || (ep.apiKey && ep.baseUrl) || (ep.provider === 'custom' && ep.baseUrl))) {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      };
      customApiKeyInput.addEventListener('change', commitPersonaApiKey);
      customApiKeyInput.addEventListener('blur', commitPersonaApiKey);
    }

    if (customApiRefreshBtn) {
      customApiRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || customApiRefreshBtn.disabled) return;
        if (customApiUrlInput) {
          const cleanU = normalizeEndpointUrl(customApiUrlInput.value, { forOpenAiCompat: true });
          state.personaDraft.customApiUrl = cleanU;
          state.personaDraft.customApiProvider = 'auto';
          if (customApiUrlInput.value !== cleanU) customApiUrlInput.value = cleanU;
        }
        if (customApiKeyInput) {
          const cleanK = sanitizeApiKey(customApiKeyInput.value);
          state.personaDraft.customApiKey = cleanK;
          if (customApiKeyInput.value !== cleanK) customApiKeyInput.value = cleanK;
        }
        syncPersonaUI();
        persistSettings();
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('custom_api'), { showFeedback: true, force: true });
        }
      });
    }

    if (selfHostUrlInput) {
      selfHostUrlInput.addEventListener('input', () => {
        state.personaDraft.selfHostUrl = normalizeSelfHostUrl(selfHostUrlInput.value);
        syncPersonaDirtyBar();
        persistSettings();
      });
      selfHostUrlInput.addEventListener('blur', () => {
        const clean = normalizeSelfHostUrl(selfHostUrlInput.value);
        state.personaDraft.selfHostUrl = clean;
        if (selfHostUrlInput.value !== clean) selfHostUrlInput.value = clean;
        syncPersonaUI();
        persistSettings();
        if (/^https?:\/\//i.test(clean) && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('self_host'), { showFeedback: false, force: false });
        }
      });
    }

    if (selfHostKeyInput) {
      selfHostKeyInput.addEventListener('input', () => {
        state.personaDraft.selfHostApiKey = sanitizeApiKey(selfHostKeyInput.value);
        syncPersonaDirtyBar();
        persistSettings();
      });
      const commitPersonaShKey = () => {
        const clean = sanitizeApiKey(selfHostKeyInput.value);
        state.personaDraft.selfHostApiKey = clean;
        if (selfHostKeyInput.value !== clean) selfHostKeyInput.value = clean;
        syncPersonaDirtyBar();
        persistSettings();
        const ep = getDraftEndpointConfigForBlock('self_host');
        if (/^https?:\/\//i.test(ep.baseUrl) && APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(ep, { showFeedback: false, force: false });
        }
      };
      selfHostKeyInput.addEventListener('change', commitPersonaShKey);
      selfHostKeyInput.addEventListener('blur', commitPersonaShKey);
    }

    if (selfHostRefreshBtn) {
      selfHostRefreshBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle' || selfHostRefreshBtn.disabled) return;
        if (APP.chat && typeof APP.chat.fetchModelsForEndpoint === 'function') {
          APP.chat.fetchModelsForEndpoint(getDraftEndpointConfigForBlock('self_host'), { showFeedback: true, force: true });
        }
      });
    }

    if (selfHostManualModelInput) {
      selfHostManualModelInput.addEventListener('input', () => {
        state.personaDraft.selfHostManualModel = selfHostManualModelInput.value.trim().slice(0, 160);
        syncPersonaModelApiUI();
        syncPersonaDirtyBar();
        persistSettings();
      });
    }
  }

  const MAX_PERSONA_VISUAL_BYTES = 12 * 1024 * 1024;
  const MAX_PERSONA_GIF_BYTES = 4 * 1024 * 1024;

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(file);
    });
  }

  function optimizePersonaVisualImage(file, kind) {
    const mime = (file.type || '').toLowerCase();
    if (mime === 'image/gif' && file.size <= MAX_PERSONA_GIF_BYTES) {
      return readFileAsDataUrl(file);
    }

    return new Promise((resolve, reject) => {
      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          let tw = nw;
          let th = nh;

          if (kind === 'avatar') {
            // Preserve full portrait/square source (clamped gently to 2:3..3:2) up to 864x1024;
            // UI dock circle crops live via CSS object-fit:cover, while Passport export uses full portrait as cover.
            const minRatio = 2 / 3;
            const maxRatio = 3 / 2;
            const srcRatio = nw / nh;
            if (srcRatio < minRatio) {
              sh = nw / minRatio;
              sy = (nh - sh) * 0.5;
            } else if (srcRatio > maxRatio) {
              sw = nh * maxRatio;
              sx = (nw - sw) * 0.5;
            }
            const scale = Math.min(1, 864 / sw, 1024 / sh);
            tw = Math.max(1, Math.round(sw * scale));
            th = Math.max(1, Math.round(sh * scale));
          } else {
            // Preserve natural framing for full-bleed dock banner (gently clamp extreme aspect ratios, max 1200px)
            const minRatio = 2 / 3;
            const maxRatio = 16 / 9;
            const srcRatio = nw / nh;
            if (srcRatio < minRatio) {
              sh = nw / minRatio;
              sy = (nh - sh) * 0.25;
            } else if (srcRatio > maxRatio) {
              sw = nh * maxRatio;
              sx = (nw - sw) * 0.5;
            }
            const scale = Math.min(1, 1200 / sw, 1200 / sh);
            tw = Math.max(1, Math.round(sw * scale));
            th = Math.max(1, Math.round(sh * scale));
          }

          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);

          const hasAlphaCandidate = mime === 'image/png' || mime === 'image/webp' || mime === 'image/avif';
          let dataUrl = '';
          try {
            const webpUrl = canvas.toDataURL('image/webp', 0.92);
            if (webpUrl && webpUrl.startsWith('data:image/webp;base64,')) {
              dataUrl = webpUrl;
            }
          } catch (_) {}

          if (!dataUrl) {
            if (hasAlphaCandidate) {
              dataUrl = canvas.toDataURL('image/png');
              if (dataUrl.length > 680000) {
                dataUrl = canvas.toDataURL('image/jpeg', 0.92);
              }
            } else {
              dataUrl = canvas.toDataURL('image/jpeg', 0.92);
            }
          }

          canvas.width = 0;
          canvas.height = 0;
          URL.revokeObjectURL(objUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        readFileAsDataUrl(file).then(resolve, reject);
      };
      img.src = objUrl;
    });
  }


  const MAX_PILL_BG_LIGHT_CACHE = 16;
  const BANNER_CACHE_VER = 9;
  const BANNER_CACHE_PREFIX = 'bannerCache:';
  const BANNER_CACHE_INDEX_KEY = 'bannerCache:index';
  const BANNER_TAME_MAX_DIM = 960;
  const BANNER_TAME_JPEG_Q = 0.94;
  const pillBgLightCache = new Map();
  const bannerToneCache = new Map();
  const bannerInflight = new Map();
  let pillBgLightnessReqId = 0;
  let bannerToneReqId = 0;
  let activeBannerDataUrl = '';
  let bannerIndexWriteChain = Promise.resolve();
  let bannerPruneTimer = null;
  let bannerFallbackDbPromise = null;

  function openBannerFallbackDb() {
    if (bannerFallbackDbPromise) return bannerFallbackDbPromise;
    bannerFallbackDbPromise = new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') {
          resolve(null);
          return;
        }
        const req = indexedDB.open('OpenRouterPWA_DB');
        req.onsuccess = () => {
          const db = req.result;
          if (!db || !db.objectStoreNames || !db.objectStoreNames.contains('kv')) {
            try { if (db) db.close(); } catch (_) {}
            resolve(null);
            return;
          }
          db.onversionchange = () => {
            try { db.close(); } catch (_) {}
            bannerFallbackDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          bannerFallbackDbPromise = null;
          resolve(null);
        };
      } catch (_) {
        bannerFallbackDbPromise = null;
        resolve(null);
      }
    });
    return bannerFallbackDbPromise;
  }

  async function bannerKvGet(key) {
    try {
      if (core && typeof core.idbGet === 'function') {
        const rec = await core.idbGet('kv', key);
        return rec && typeof rec === 'object' && 'value' in rec ? rec.value : (rec || null);
      }
    } catch (_) {}
    try {
      const db = await openBannerFallbackDb();
      if (!db) return null;
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('kv', 'readonly');
          const req = tx.objectStore('kv').get(key);
          req.onsuccess = () => {
            const rec = req.result;
            resolve(rec && typeof rec === 'object' && 'value' in rec ? rec.value : (rec || null));
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    } catch (_) {
      return null;
    }
  }

  async function bannerKvPut(key, value) {
    try {
      if (core && typeof core.idbPut === 'function') {
        await core.idbPut('kv', { key, value });
        return true;
      }
    } catch (_) {}
    try {
      const db = await openBannerFallbackDb();
      if (!db) return false;
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put({ key, value });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    } catch (_) {
      return false;
    }
  }

  async function bannerKvDelete(key) {
    try {
      if (core && typeof core.idbDelete === 'function') {
        await core.idbDelete('kv', key);
        return true;
      }
      if (core && typeof core.idbDel === 'function') {
        await core.idbDel('kv', key);
        return true;
      }
    } catch (_) {}
    try {
      const db = await openBannerFallbackDb();
      if (!db) return false;
      return await new Promise((resolve) => {
        try {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').delete(key);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (_) {
          resolve(false);
        }
      });
    } catch (_) {
      return false;
    }
  }

  function computeBannerFingerprint(dataUrl) {
    const str = typeof dataUrl === 'string' ? dataUrl : '';
    const len = str.length;
    if (!len) return '';
    let h1 = 0x811c9dc5 ^ len;
    let h2 = 0x01000193 ^ (len >>> 1);
    const step = Math.max(1, Math.floor(len / 512));
    for (let i = 0; i < len; i += step) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ ((c + i) & 0xffff), 0x85ebca6b);
    }
    const tailStart = Math.max(0, len - 64);
    for (let i = tailStart; i < len; i++) {
      const c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0xc2b2ae35);
    }
    return `${len.toString(36)}-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  }

  function revokeBannerCacheEntry(entry) {
    if (entry && entry.objectUrl) {
      try { URL.revokeObjectURL(entry.objectUrl); } catch (_) {}
      entry.objectUrl = '';
    }
  }

  function putBannerRamCache(dataUrl, entry) {
    if (!dataUrl || !entry) return;
    const prev = bannerToneCache.get(dataUrl);
    if (prev && prev !== entry && prev.objectUrl && prev.objectUrl !== entry.objectUrl) {
      revokeBannerCacheEntry(prev);
    }
    bannerToneCache.set(dataUrl, entry);
    if (bannerToneCache.size > MAX_PILL_BG_LIGHT_CACHE) {
      for (const [k, v] of bannerToneCache.entries()) {
        if (bannerToneCache.size <= MAX_PILL_BG_LIGHT_CACHE) break;
        if (k === activeBannerDataUrl || k === dataUrl) continue;
        revokeBannerCacheEntry(v);
        bannerToneCache.delete(k);
      }
    }
  }

  function registerBannerCacheKey(fp) {
    if (!fp) return;
    bannerIndexWriteChain = bannerIndexWriteChain.then(async () => {
      const existing = await bannerKvGet(BANNER_CACHE_INDEX_KEY);
      const list = Array.isArray(existing) ? existing.filter((k) => typeof k === 'string' && k) : [];
      if (!list.includes(fp)) {
        list.push(fp);
        await bannerKvPut(BANNER_CACHE_INDEX_KEY, list);
      }
    }).catch(() => {});
  }

  function schedulePruneOrphanBannerCache() {
    if (bannerPruneTimer) clearTimeout(bannerPruneTimer);
    bannerPruneTimer = setTimeout(() => {
      bannerPruneTimer = null;
      bannerIndexWriteChain = bannerIndexWriteChain.then(async () => {
        const liveFps = new Set();
        const list = Array.isArray(state.personas) ? state.personas : [];
        for (let i = 0; i < list.length; i++) {
          const bg = list[i] && list[i].pillBg;
          if (bg && typeof bg.dataUrl === 'string' && bg.dataUrl) {
            const fp = computeBannerFingerprint(bg.dataUrl);
            if (fp) liveFps.add(fp);
          }
        }
        if (state.personaDraft && state.personaDraft.pillBg && typeof state.personaDraft.pillBg.dataUrl === 'string' && state.personaDraft.pillBg.dataUrl) {
          const fp = computeBannerFingerprint(state.personaDraft.pillBg.dataUrl);
          if (fp) liveFps.add(fp);
        }
        if (activeBannerDataUrl) {
          const fp = computeBannerFingerprint(activeBannerDataUrl);
          if (fp) liveFps.add(fp);
        }
        const existing = await bannerKvGet(BANNER_CACHE_INDEX_KEY);
        if (!Array.isArray(existing) || existing.length === 0) return;
        const kept = [];
        let removedAny = false;
        for (let i = 0; i < existing.length; i++) {
          const fp = existing[i];
          if (typeof fp !== 'string' || !fp) continue;
          if (liveFps.has(fp)) {
            kept.push(fp);
          } else {
            removedAny = true;
            await bannerKvDelete(BANNER_CACHE_PREFIX + fp);
          }
        }
        if (removedAny || kept.length !== existing.length) {
          await bannerKvPut(BANNER_CACHE_INDEX_KEY, kept);
        }
      }).catch(() => {});
    }, 1200);
  }

  function trimPillBgCachesForBackground() {
    if (pillBgLightCache.size > 4) {
      pillBgLightCache.clear();
    }
    if (bannerToneCache.size > 4) {
      for (const [k, v] of bannerToneCache.entries()) {
        if (k === activeBannerDataUrl) continue;
        revokeBannerCacheEntry(v);
        bannerToneCache.delete(k);
      }
    }
  }

  function rgbToOklabTriple(r, g, b) {
    const toLin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rl = toLin(r);
    const gl = toLin(g);
    const bl = toLin(b);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }

  function oklabTripleToSrgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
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

  let activeBannerChatHex = '';

  function oklabToLinearRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    return [
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  function maxSrgbChromaAt(L, hueRad) {
    const ca = Math.cos(hueRad);
    const cb = Math.sin(hueRad);
    let lo = 0;
    let hi = 0.25;
    for (let i = 0; i < 14; i++) {
      const mid = 0.5 * (lo + hi);
      const lin = oklabToLinearRgb(L, ca * mid, cb * mid);
      if (Math.min(lin[0], lin[1], lin[2]) >= 0 && Math.max(lin[0], lin[1], lin[2]) <= 1) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  function bannerHueSplitAndMonoRatio(hueDeg) {
    const norm = (deg) => {
      let x = (deg + 180) % 360;
      if (x < 0) x += 360;
      return x - 180;
    };
    const angDist = (a, b) => Math.abs(norm(a - b));
    const h = norm(hueDeg);

    // Split-complementary / multi-hue scenes (low chromatic coherence R <= 0.48):
    // earthy matte reading tint so background doesn't overpower warm skin/shadows
    let splitRel = 0.35;
    splitRel += 0.08 * Math.exp(-0.5 * Math.pow(angDist(h, -78) / 34, 2));
    splitRel -= 0.19 * Math.exp(-0.5 * Math.pow(angDist(h, 106) / 32, 2));
    splitRel -= 0.065 * Math.exp(-0.5 * Math.pow(angDist(h, -162) / 24, 2));
    splitRel -= 0.08 * Math.exp(-0.5 * Math.pow(angDist(h, 54) / 22, 2));
    splitRel = Math.max(0.155, Math.min(0.44, splitRel));

    // Coherent monochromatic color-bath scenes (R -> 1.0):
    // compensates for von Kries simultaneous contrast (prevents glowing cyan/blue scenes from turning B&W),
    // while keeping toxic yellow/lime pinned to dusty graphite
    let monoBoost = 0.14;
    monoBoost += 0.22 * Math.exp(-0.5 * Math.pow(angDist(h, -142) / 38, 2));
    monoBoost -= 0.14 * Math.exp(-0.5 * Math.pow(angDist(h, 108) / 32, 2));
    monoBoost -= 0.09 * Math.exp(-0.5 * Math.pow(angDist(h, 54) / 24, 2));
    monoBoost = Math.max(0, monoBoost);

    return [splitRel, Math.min(0.66, splitRel + monoBoost)];
  }

  function rgbTupleToHexStr(rgb) {
    const toH = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return `#${toH(rgb[0])}${toH(rgb[1])}${toH(rgb[2])}`;
  }

  function syncBannerThemeColor() {
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (!themeMeta) return;
    const root = document.documentElement;
    const bannerActive = Boolean(
      activeBannerChatHex &&
      root &&
      root.classList.contains('has-dock-banner-bg') &&
      !root.classList.contains('t2-collapsed')
    );
    if (bannerActive) {
      themeMeta.setAttribute('content', activeBannerChatHex);
      return;
    }
    const csChatBg = (state.colorScheme && state.colorScheme.override && state.colorScheme.chatBg)
      ? state.colorScheme.chatBg
      : '#000000';
    themeMeta.setAttribute('content', csChatBg);
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('tier2:collapsed', () => syncBannerThemeColor());
  }

  function bannerSmoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function extractBannerToneFromImage(img, nw, nh, acidStrength = 0) {
    const srcAr = nw / Math.max(1, nh);
    const posY = srcAr < 0.85 ? 0.06 : 0;
    const pos = srcAr < 0.85 ? 'center 6%' : 'center top';
    // Sample strictly the visible 34.5dvh hero banner crop (~390x308 => AR ~1.27) so framing, header glass & lower seam match
    const targetAr = 390 / 308;
    let sx = 0;
    let sy = 0;
    let sw = nw;
    let sh = nh;
    if (srcAr > targetAr) {
      sw = nh * targetAr;
      sx = (nw - sw) * 0.5;
    } else {
      sh = nw / targetAr;
      sy = Math.max(0, (nh - sh) * posY);
    }

    const cw = 36;
    const ch = 36;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#141519';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch).data;
    canvas.width = 0;
    canvas.height = 0;

    // Apple Music perimeter background sampler:
    // Side strips (outer ~17% left & right) isolate true backdrop behind centered portrait subject;
    // Lower ~28% band matches the progressive blur melt seam into the full-screen chat canvas.
    const sideLs = [];
    const botLs = [];
    const topBtnLs = [];
    const samples = [];
    const N_BINS = 24;
    const hBins = new Float64Array(N_BINS);
    let wSum = 0;
    let aSum = 0;
    let bSum = 0;
    let cSum = 0;

    for (let y = 0; y < ch; y++) {
      const inBot = y >= 26;
      const inTopBtnY = y >= 5 && y <= 13;
      for (let x = 0; x < cw; x++) {
        const inSide = x < 6 || x >= cw - 6;
        const inTopBtn = inTopBtnY && (x < 10 || x >= 27);
        if (!inSide && !inBot && !inTopBtn) continue;
        const w = (inSide && inBot) ? 2.6 : (inSide ? 1.8 : 1.5);
        const idx = (y * cw + x) * 4;
        const lab = rgbToOklabTriple(data[idx], data[idx + 1], data[idx + 2]);
        const L = lab[0];
        const a = lab[1];
        const b = lab[2];
        const C = Math.hypot(a, b);
        const H = Math.atan2(b, a);
        if (inTopBtn) topBtnLs.push(L);
        if (!inSide && !inBot) continue;
        if (inSide) sideLs.push(L);
        if (inBot) botLs.push(L);
        samples.push(L, a, b, C, H, w);
        wSum += w;
        aSum += a * w;
        bSum += b * w;
        cSum += C * w;
        if (C >= 0.012) {
          const bi = Math.floor(((H + Math.PI) / (2 * Math.PI)) * N_BINS) % N_BINS;
          hBins[(bi + N_BINS) % N_BINS] += w * Math.pow(C, 0.9);
        }
      }
    }

    sideLs.sort((u, v) => u - v);
    botLs.sort((u, v) => u - v);
    const sideMedL = sideLs.length ? sideLs[sideLs.length >> 1] : 0.16;
    const botMedL = botLs.length ? botLs[botLs.length >> 1] : sideMedL;

    const rawL = sideMedL < 0.18
      ? (0.80 * sideMedL + 0.20 * Math.min(sideMedL + 0.08, botMedL))
      : (0.45 * sideMedL + 0.55 * botMedL);

    let botL;
    if (rawL <= 0.12) {
      botL = Math.max(0.025, rawL * 0.72);
    } else if (rawL <= 0.46) {
      botL = rawL;
    } else {
      botL = 0.46 + 0.032 * (1 - Math.exp(-(rawL - 0.46) / 0.16));
    }
    botL = Math.max(0.025, Math.min(0.492, botL));

    const meanA = wSum > 1e-6 ? aSum / wSum : 0;
    const meanB = wSum > 1e-6 ? bSum / wSum : 0;
    const meanC = wSum > 1e-6 ? cSum / wSum : 0;

    let peakBin = 0;
    let peakVal = -1;
    for (let i = 0; i < N_BINS; i++) {
      const sm = 0.22 * hBins[(i - 1 + N_BINS) % N_BINS] + 0.56 * hBins[i] + 0.22 * hBins[(i + 1) % N_BINS];
      if (sm > peakVal) {
        peakVal = sm;
        peakBin = i;
      }
    }
    const peakAngle = ((peakBin + 0.5) / N_BINS) * 2 * Math.PI - Math.PI;

    let haTot = 0;
    let hbTot = 0;
    let hwTot = 0;
    for (let i = 0; i < samples.length; i += 6) {
      const a = samples[i + 1];
      const b = samples[i + 2];
      const C = samples[i + 3];
      const H = samples[i + 4];
      const w = samples[i + 5];
      if (C < 0.010) continue;
      const d = Math.abs(Math.atan2(Math.sin(H - peakAngle), Math.cos(H - peakAngle)));
      if (d <= 0.96) {
        const ww = w * (0.25 + 4.5 * C) * Math.cos(d * 1.5);
        haTot += a * ww;
        hbTot += b * ww;
        hwTot += ww;
      }
    }

    let hue = 0;
    let domC = 0;
    if (hwTot > 1e-6) {
      const domA = haTot / hwTot;
      const domB = hbTot / hwTot;
      hue = Math.atan2(domB, domA);
      domC = Math.hypot(domA, domB);
    } else {
      hue = Math.atan2(meanB, meanA);
      domC = Math.hypot(meanA, meanB);
    }

    const neutralGate = Math.max(0, Math.min(1, (meanC - 0.007) / 0.014));
    let rawC = Math.min(0.095, 0.45 * Math.hypot(meanA, meanB) + 0.55 * domC);

    // Yellow/olive chroma control: preserve warm golden-yellow (~94.5 deg) without brown/ochre shift or khaki flatness
    const acidStr = Math.max(0, Math.min(1, Number(acidStrength) || 0));
    const hueDeg0 = ((hue * 180) / Math.PI + 360) % 360;
    const angYellow = ((hueDeg0 - 106 + 540) % 360) - 180;
    const yellowBell = Math.exp(-0.5 * (angYellow / 21) * (angYellow / 21));
    const yellowW = yellowBell * neutralGate;
    if (yellowW > 0.01) {
      const shiftedDeg = hueDeg0 - (7.5 + 2.0 * acidStr) * yellowW;
      hue = (shiftedDeg * Math.PI) / 180;
      const targetC = 0.043 - 0.002 * acidStr;
      rawC = rawC * (1 - yellowW) + Math.min(rawC, targetC) * yellowW;
      botL = Math.max(0.025, botL - (0.012 + 0.006 * acidStr) * yellowW);
    }

    // Dark hyper-saturated micro-softening: gentle gamma lift & chroma trim for comfortable reading on vivid dark art
    const preCMax = maxSrgbChromaAt(botL, hue);
    const preLScale = Math.min(1, Math.max(0, (botL - 0.04) / 0.18));
    const preBotC = Math.min(rawC * neutralGate * preLScale, preCMax * 0.94);
    const relSat = preBotC / Math.max(1e-4, preCMax);
    const darkMask = (1 - bannerSmoothstep(0.24, 0.38, botL)) * bannerSmoothstep(0.06, 0.14, botL);
    const satMask = bannerSmoothstep(0.30, 0.72, relSat);
    const softW = darkMask * satMask;
    botL = Math.min(0.492, botL + 0.024 * softW);

    const lChromaScale = Math.min(1, Math.max(0, (botL - 0.04) / 0.18));
    const cMaxBot = maxSrgbChromaAt(botL, hue);
    const botC = Math.min(
      rawC * neutralGate * lChromaScale * (1 - 0.18 * softW),
      cMaxBot * (0.94 - 0.16 * softW)
    );
    const botRgb = oklabTripleToSrgb(botL, Math.cos(hue) * botC, Math.sin(hue) * botC);

    const toneL = Math.min(0.51, botL + 0.02);
    const toneMax = maxSrgbChromaAt(toneL, hue);
    const toneC = Math.min(0.096, toneMax * 0.94, botC * 1.03);
    const toneRgb = oklabTripleToSrgb(toneL, Math.cos(hue) * toneC, Math.sin(hue) * toneC);

    const scrubL = Math.min(0.62, Math.max(0.36, botL + 0.11));
    const scrubMax = maxSrgbChromaAt(scrubL, hue);
    const scrubC = Math.min(0.085, scrubMax * 0.85, botC * 0.95);
    const scrubRgb = oklabTripleToSrgb(scrubL, Math.cos(hue) * scrubC, Math.sin(hue) * scrubC);

    // Harmonized matte composer surface & border (0.22 floor on OLED obsidian matches strict-mode graphite; deepens cleanly on mid-tone backdrops)
    const compL = botL < 0.27 ? Math.min(0.32, Math.max(0.22, botL + 0.068)) : Math.max(0.20, botL - 0.062);
    const compC = Math.min(maxSrgbChromaAt(compL, hue) * 0.92, botC * 0.88);
    const compRgb = oklabTripleToSrgb(compL, Math.cos(hue) * compC, Math.sin(hue) * compC);
    const borderL = Math.min(0.64, compL + (botL < 0.27 ? 0.078 : 0.095));
    const borderC = Math.min(maxSrgbChromaAt(borderL, hue) * 0.85, botC * 0.72);
    const borderRgb = oklabTripleToSrgb(borderL, Math.cos(hue) * borderC, Math.sin(hue) * borderC);

    // Hue-harmonized dark ink palette for bright/pastel hero titles & light chat canvases
    const heroInkL = 0.19;
    const heroInkC = Math.min(0.028, maxSrgbChromaAt(heroInkL, hue) * 0.70, botC * 0.55);
    const heroInkRgb = oklabTripleToSrgb(heroInkL, Math.cos(hue) * heroInkC, Math.sin(hue) * heroInkC);
    const chatInkL = 0.22;
    const chatInkC = Math.min(0.024, maxSrgbChromaAt(chatInkL, hue) * 0.65, botC * 0.50);
    const chatInkRgb = oklabTripleToSrgb(chatInkL, Math.cos(hue) * chatInkC, Math.sin(hue) * chatInkC);
    const chatInkStrongL = 0.15;
    const chatInkStrongC = Math.min(0.022, maxSrgbChromaAt(chatInkStrongL, hue) * 0.65, botC * 0.45);
    const chatInkStrongRgb = oklabTripleToSrgb(chatInkStrongL, Math.cos(hue) * chatInkStrongC, Math.sin(hue) * chatInkStrongC);

    // Measure effective OKLab lightness behind persona title & model band (matching flat-arch radial melt)
    let ovLSum = 0;
    let ovCnt = 0;
    for (let y = 18; y < 25; y++) {
      const yp = ((y + 0.5) / ch) * 100;
      for (let x = 7; x < 29; x++) {
        const xp = ((x + 0.5) / cw) * 100;
        const d = Math.hypot((xp - 50) / 175, (yp + 50.5) / 151) * 100;
        const fadeT = Math.max(0, Math.min(1, (d - 64.5) / 34.7));
        const fadeA = fadeT * fadeT * (3 - 2 * fadeT);
        const idx = (y * cw + x) * 4;
        const pxL = rgbToOklabTriple(data[idx], data[idx + 1], data[idx + 2])[0];
        ovLSum += pxL * (1 - fadeA) + botL * fadeA;
        ovCnt += 1;
      }
    }
    const effOverlayL = ovCnt > 0 ? (ovLSum / ovCnt) : botL;
    const heroLight = effOverlayL > 0.69;

    // Trigger lightening glass strictly on near-pitch-black zones so dark-tinted artwork keeps sleek dark smoked glass
    topBtnLs.sort((u, v) => u - v);
    const topMedL = topBtnLs.length ? topBtnLs[topBtnLs.length >> 1] : sideMedL;
    const heroTopDark = topMedL < 0.145;
    const heroChatDark = botL < 0.155;
    const heroChatLight = botL >= 0.62;

    return {
      toneRgb: `${toneRgb[0]}, ${toneRgb[1]}, ${toneRgb[2]}`,
      botRgb: `${botRgb[0]}, ${botRgb[1]}, ${botRgb[2]}`,
      chatHex: rgbTupleToHexStr(botRgb),
      scrubRgb: `${scrubRgb[0]}, ${scrubRgb[1]}, ${scrubRgb[2]}`,
      composerBg: rgbTupleToHexStr(compRgb),
      composerBorder: rgbTupleToHexStr(borderRgb),
      heroInk: rgbTupleToHexStr(heroInkRgb),
      heroInkSub: `rgba(${heroInkRgb[0]}, ${heroInkRgb[1]}, ${heroInkRgb[2]}, 0.72)`,
      chatInk: rgbTupleToHexStr(chatInkRgb),
      chatInkStrong: rgbTupleToHexStr(chatInkStrongRgb),
      chatInkSub: `rgba(${chatInkRgb[0]}, ${chatInkRgb[1]}, ${chatInkRgb[2]}, 0.64)`,
      heroLight,
      heroTopDark,
      heroChatDark,
      heroChatLight,
      pos
    };
  }

  function measureBannerAcidArea(img, nw, nh) {
    const srcAr = nw / Math.max(1, nh);
    const posY = srcAr < 0.85 ? 0.06 : 0;
    const targetAr = 390 / 308;
    let sx = 0;
    let sy = 0;
    let sw = nw;
    let sh = nh;
    if (srcAr > targetAr) {
      sw = nh * targetAr;
      sx = (nw - sw) * 0.5;
    } else {
      sh = nw / targetAr;
      sy = (nh - sh) * posY;
    }
    const cw = 48;
    const ch = 38;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#141519';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch).data;
    canvas.width = 0;
    canvas.height = 0;

    let acidCount = 0;
    const total = cw * ch;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const cRel = (maxC - minC) / 255;
      if (cRel <= 0.32) continue;
      const L = rgbToOklabTriple(r, g, b)[0];
      if (L <= 0.60) continue;
      const E = Math.pow(L, 1.4) * cRel;
      if (E > 0.46) acidCount += 1;
    }
    return total > 0 ? acidCount / total : 0;
  }

  function buildBannerAcidLut(strength) {
    const N = 17;
    const lut = new Float32Array(N * N * N * 3);
    const inv16 = 255 / 16;
    for (let ri = 0; ri < N; ri++) {
      const r8 = ri * inv16;
      for (let gi = 0; gi < N; gi++) {
        const g8 = gi * inv16;
        for (let bi = 0; bi < N; bi++) {
          const b8 = bi * inv16;
          const base = ((ri * N + gi) * N + bi) * 3;
          const lab = rgbToOklabTriple(r8, g8, b8);
          const L = lab[0];
          const a = lab[1];
          const b = lab[2];
          const C = Math.hypot(a, b);
          if (L <= 0.35 && C <= 1e-5) {
            lut[base] = r8;
            lut[base + 1] = g8;
            lut[base + 2] = b8;
            continue;
          }
          // 1. Strictly monotonic filmic highlight shoulder on L alone (zero cRel cliff -> zero halo on color seams)
          let L2 = L;
          if (L > 0.35) {
            const tL = Math.min(1, (L - 0.35) / 0.65);
            L2 = L - strength * 0.172 * Math.pow(tL, 1.55);
          }
          // 2. Smooth filmic chroma compression (strictly monotonic in C, stronger in highlights, preserves shadows)
          const brightW = bannerSmoothstep(0.42, 0.92, L);
          const cTrim = strength * (0.06 + 0.22 * brightW) * (C / (C + 0.075));
          const C2 = C * (1 - cTrim);
          // 3. Wide-sigma hue warmth (acid yellow -> golden ochre, radioactive lime -> grassy green)
          const hDeg = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
          const hueW = strength * bannerSmoothstep(0.50, 0.86, L) * (C / (C + 0.055));
          const angY = ((hDeg - 104 + 540) % 360) - 180;
          const dhY = -8.0 * Math.exp(-0.5 * (angY / 24) * (angY / 24));
          const angG = ((hDeg - 144 + 540) % 360) - 180;
          const dhG = 4.0 * Math.exp(-0.5 * (angG / 18) * (angG / 18));
          const h2Rad = ((hDeg + (dhY + dhG) * hueW) * Math.PI) / 180;
          const out = oklabTripleToSrgb(L2, Math.cos(h2Rad) * C2, Math.sin(h2Rad) * C2);
          lut[base] = out[0];
          lut[base + 1] = out[1];
          lut[base + 2] = out[2];
        }
      }
    }
    return lut;
  }

  function renderTamedBannerDataUrl(img, nw, nh, strength) {
    try {
      const scale = Math.min(1, BANNER_TAME_MAX_DIM / Math.max(nw, nh));
      const tw = Math.max(1, Math.round(nw * scale));
      const th = Math.max(1, Math.round(nh * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, nw, nh, 0, 0, tw, th);

      const imgData = ctx.getImageData(0, 0, tw, th);
      const px = imgData.data;
      const lut = buildBannerAcidLut(strength);
      const N = 17;
      const strideG = N * 3;
      const strideR = N * N * 3;
      const kScale = 16 / 255;

      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        const rf = px[i] * kScale;
        const gf = px[i + 1] * kScale;
        const bf = px[i + 2] * kScale;
        const r0 = rf >= 15 ? 15 : (rf | 0);
        const g0 = gf >= 15 ? 15 : (gf | 0);
        const b0 = bf >= 15 ? 15 : (bf | 0);
        const dr = rf - r0;
        const dg = gf - g0;
        const db = bf - b0;
        const idr = 1 - dr;
        const idg = 1 - dg;
        const idb = 1 - db;

        const i000 = r0 * strideR + g0 * strideG + b0 * 3;
        const i100 = i000 + strideR;
        const i010 = i000 + strideG;
        const i110 = i100 + strideG;
        const i001 = i000 + 3;
        const i101 = i100 + 3;
        const i011 = i010 + 3;
        const i111 = i110 + 3;

        const w000 = idr * idg * idb;
        const w100 = dr * idg * idb;
        const w010 = idr * dg * idb;
        const w110 = dr * dg * idb;
        const w001 = idr * idg * db;
        const w101 = dr * idg * db;
        const w011 = idr * dg * db;
        const w111 = dr * dg * db;

        px[i] = Math.round(
          lut[i000] * w000 + lut[i100] * w100 + lut[i010] * w010 + lut[i110] * w110 +
          lut[i001] * w001 + lut[i101] * w101 + lut[i011] * w011 + lut[i111] * w111
        );
        px[i + 1] = Math.round(
          lut[i000 + 1] * w000 + lut[i100 + 1] * w100 + lut[i010 + 1] * w010 + lut[i110 + 1] * w110 +
          lut[i001 + 1] * w001 + lut[i101 + 1] * w101 + lut[i011 + 1] * w011 + lut[i111 + 1] * w111
        );
        px[i + 2] = Math.round(
          lut[i000 + 2] * w000 + lut[i100 + 2] * w100 + lut[i010 + 2] * w010 + lut[i110 + 2] * w110 +
          lut[i001 + 2] * w001 + lut[i101 + 2] * w101 + lut[i011 + 2] * w011 + lut[i111 + 2] * w111
        );
      }

      ctx.putImageData(imgData, 0, 0);
      const url = canvas.toDataURL('image/jpeg', BANNER_TAME_JPEG_Q);
      canvas.width = 0;
      canvas.height = 0;
      return (typeof url === 'string' && /^data:image\/jpeg;base64,/i.test(url) && url.length > 1024) ? url : '';
    } catch (_) {
      return '';
    }
  }

  function loadImageElement(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function resolveBannerAsset(dataUrl) {
    if (!dataUrl) return Promise.resolve(null);
    if (bannerToneCache.has(dataUrl)) {
      return Promise.resolve(bannerToneCache.get(dataUrl));
    }
    const fp = computeBannerFingerprint(dataUrl);
    if (fp && bannerInflight.has(fp)) {
      return bannerInflight.get(fp);
    }
    const work = (async () => {
      try {
        if (fp) {
          const cached = await bannerKvGet(BANNER_CACHE_PREFIX + fp);
          if (cached && cached.ver === BANNER_CACHE_VER && cached.tone && cached.tone.botRgb) {
            const hasTamedUrl = Boolean(
              cached.tamed &&
              typeof cached.tamedUrl === 'string' &&
              /^data:image\/[a-z0-9.+-]+;base64,/i.test(cached.tamedUrl) &&
              cached.tamedUrl.length > 1024
            );
            const renderUrl = hasTamedUrl ? cached.tamedUrl : dataUrl;
            const entry = { tone: cached.tone, renderUrl, objectUrl: '', tamed: hasTamedUrl, fp };
            putBannerRamCache(dataUrl, entry);
            return entry;
          }
        }

        const img = await loadImageElement(dataUrl);
        if (!img) return null;
        const nw = img.naturalWidth || img.width || 1;
        const nh = img.naturalHeight || img.height || 1;

        // 1. Measure acid coverage strictly on visible banner crop; skip animated GIFs
        const isGif = /^data:image\/gif/i.test(dataUrl);
        const acidArea = isGif ? 0 : measureBannerAcidArea(img, nw, nh);
        const strength = isGif ? 0 : bannerSmoothstep(0.25, 0.48, acidArea);

        // 2. Extract ambient tone from untouched original (with warm-ochre & dark-vivid refinements)
        const tone = extractBannerToneFromImage(img, nw, nh, strength);

        let renderUrl = dataUrl;
        let tamed = false;

        if (strength > 0) {
          const tamedDataUrl = renderTamedBannerDataUrl(img, nw, nh, strength);
          if (tamedDataUrl) {
            tamed = true;
            renderUrl = tamedDataUrl;
          }
        }

        const entry = { tone, renderUrl, objectUrl: '', tamed, fp };
        putBannerRamCache(dataUrl, entry);

        if (fp) {
          bannerKvPut(BANNER_CACHE_PREFIX + fp, {
            ver: BANNER_CACHE_VER,
            tone,
            tamed,
            acidArea: Number(acidArea.toFixed(4)),
            tamedUrl: tamed ? renderUrl : ''
          }).then((ok) => {
            if (ok) registerBannerCacheKey(fp);
          }).catch(() => {});
        }
        return entry;
      } catch (_) {
        return null;
      } finally {
        if (fp) bannerInflight.delete(fp);
      }
    })();

    if (fp) bannerInflight.set(fp, work);
    return work;
  }

  function applyDockBannerVisual(dataUrl) {
    const dockBannerEl = document.getElementById('dockBanner');
    const heroBannerEl = document.getElementById('heroBanner');
    const bottomDockEl = document.getElementById('bottomDock');
    const root = document.documentElement;
    if (!dockBannerEl && !heroBannerEl) return;
    bannerToneReqId += 1;
    const reqId = bannerToneReqId;
    activeBannerDataUrl = dataUrl || '';
    const targets = [dockBannerEl, heroBannerEl].filter(Boolean);
    if (!dataUrl) {
      activeBannerChatHex = '';
      for (let i = 0; i < targets.length; i++) {
        targets[i].classList.remove('has-banner-img', 'is-hero-light');
        targets[i].style.removeProperty('--dock-banner-img');
        targets[i].style.removeProperty('--dock-banner-tone-rgb');
        targets[i].style.removeProperty('--dock-banner-tone-bot-rgb');
        targets[i].style.removeProperty('--dock-banner-pos');
      }
      if (bottomDockEl) {
        bottomDockEl.classList.remove('has-banner-img');
        bottomDockEl.style.removeProperty('--dock-banner-scrub-rgb');
      }
      if (root) {
        root.classList.remove('has-dock-banner-bg', 'hero-top-dark', 'hero-chat-dark', 'hero-chat-light');
        root.style.removeProperty('--dock-banner-chat-bg');
        root.style.removeProperty('--dock-banner-chat-bg-rgb');
        root.style.removeProperty('--dock-banner-composer-bg');
        root.style.removeProperty('--dock-banner-composer-border');
        root.style.removeProperty('--dock-banner-hero-ink');
        root.style.removeProperty('--dock-banner-hero-ink-sub');
        root.style.removeProperty('--dock-banner-chat-ink');
        root.style.removeProperty('--dock-banner-chat-ink-strong');
        root.style.removeProperty('--dock-banner-chat-ink-sub');
      }
      syncBannerThemeColor();
      return;
    }

    const applyBannerEntry = (entry) => {
      const targetUrl = (entry && entry.renderUrl) ? entry.renderUrl : dataUrl;
      const safeUrl = `url("${targetUrl.replace(/"/g, '\\"')}")`;
      for (let i = 0; i < targets.length; i++) {
        if (targets[i].style.getPropertyValue('--dock-banner-img') !== safeUrl) {
          targets[i].style.setProperty('--dock-banner-img', safeUrl);
        }
        targets[i].classList.add('has-banner-img');
      }
      if (bottomDockEl) bottomDockEl.classList.add('has-banner-img');

      const tone = entry && entry.tone;
      if (!tone) return;
      for (let i = 0; i < targets.length; i++) {
        targets[i].style.setProperty('--dock-banner-tone-rgb', tone.toneRgb);
        targets[i].style.setProperty('--dock-banner-tone-bot-rgb', tone.botRgb);
        targets[i].style.setProperty('--dock-banner-pos', tone.pos);
      }
      if (heroBannerEl) {
        heroBannerEl.classList.toggle('is-hero-light', Boolean(tone.heroLight));
      }
      if (bottomDockEl && tone.scrubRgb) {
        bottomDockEl.style.setProperty('--dock-banner-scrub-rgb', tone.scrubRgb);
      }
      if (root) {
        root.style.setProperty('--dock-banner-chat-bg', `rgb(${tone.botRgb})`);
        root.style.setProperty('--dock-banner-chat-bg-rgb', tone.botRgb);
        if (tone.composerBg) {
          root.style.setProperty('--dock-banner-composer-bg', tone.composerBg);
        } else {
          root.style.removeProperty('--dock-banner-composer-bg');
        }
        if (tone.composerBorder) {
          root.style.setProperty('--dock-banner-composer-border', tone.composerBorder);
        } else {
          root.style.removeProperty('--dock-banner-composer-border');
        }
        const setOptProp = (name, val) => {
          if (val) root.style.setProperty(name, val);
          else root.style.removeProperty(name);
        };
        setOptProp('--dock-banner-hero-ink', tone.heroInk);
        setOptProp('--dock-banner-hero-ink-sub', tone.heroInkSub);
        setOptProp('--dock-banner-chat-ink', tone.chatInk);
        setOptProp('--dock-banner-chat-ink-strong', tone.chatInkStrong);
        setOptProp('--dock-banner-chat-ink-sub', tone.chatInkSub);
        root.classList.toggle('hero-top-dark', Boolean(tone.heroTopDark));
        root.classList.toggle('hero-chat-dark', Boolean(tone.heroChatDark));
        root.classList.toggle('hero-chat-light', Boolean(tone.heroChatLight));
        root.classList.add('has-dock-banner-bg');
      }
      activeBannerChatHex = tone.chatHex || '';
      syncBannerThemeColor();
    };

    if (bannerToneCache.has(dataUrl)) {
      applyBannerEntry(bannerToneCache.get(dataUrl));
      return;
    }

    resolveBannerAsset(dataUrl).then((entry) => {
      if (reqId !== bannerToneReqId) return;
      applyBannerEntry(entry);
    });
  }

  function rgbToOkLabL(r, g, b) {
    const toLin = (c) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const rl = toLin(r);
    const gl = toLin(g);
    const bl = toLin(b);
    const l = Math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl);
    return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  }

  function detectPillBgIsLight(dataUrl) {
    if (!dataUrl) return Promise.resolve(false);
    if (pillBgLightCache.has(dataUrl)) {
      return Promise.resolve(Boolean(pillBgLightCache.get(dataUrl)));
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const pillW = (tier2Row && tier2Row.clientWidth > 120) ? tier2Row.clientWidth : 358;
          const pillBgEl = document.getElementById('t2PillBg');
          const pillH = (pillBgEl && pillBgEl.clientHeight >= 60) ? pillBgEl.clientHeight : (pillW * 88 / 358);
          const pillAspect = pillW / pillH;
          const imgAspect = nw / nh;

          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (imgAspect > pillAspect) {
            sw = nh * pillAspect;
            sx = (nw - sw) / 2;
          } else {
            sh = nw / pillAspect;
            sy = (nh - sh) / 2;
          }

          const cw = 64;
          const ch = 16;
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.fillStyle = '#141414';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);

          const data = ctx.getImageData(0, 0, cw, ch).data;
          canvas.width = 0;
          canvas.height = 0;
          const xStart = 12;
          const xEnd = cw - 2;
          const yStart = 2;
          const yEnd = ch - 2;
          let sumL = 0;
          let count = 0;
          for (let y = yStart; y < yEnd; y++) {
            for (let x = xStart; x < xEnd; x++) {
              const idx = (y * cw + x) * 4;
              sumL += rgbToOkLabL(data[idx], data[idx + 1], data[idx + 2]);
              count += 1;
            }
          }
          const isLight = (count > 0 ? (sumL / count) : 0) > 0.54;
          while (pillBgLightCache.size >= MAX_PILL_BG_LIGHT_CACHE) {
            const firstKey = pillBgLightCache.keys().next().value;
            if (firstKey === undefined) break;
            pillBgLightCache.delete(firstKey);
          }
          pillBgLightCache.set(dataUrl, isLight);
          resolve(isLight);
        } catch (_) {
          resolve(false);
        }
      };
      img.onerror = () => resolve(false);
      img.src = dataUrl;
    });
  }

  function applyTier2BgContrast(dataUrl) {
    if (!tier2Row) return;
    pillBgLightnessReqId += 1;
    const reqId = pillBgLightnessReqId;
    if (!dataUrl) {
      tier2Row.classList.remove('is-light-bg');
      return;
    }
    if (pillBgLightCache.has(dataUrl)) {
      tier2Row.classList.toggle('is-light-bg', Boolean(pillBgLightCache.get(dataUrl)));
      return;
    }
    detectPillBgIsLight(dataUrl).then((isLight) => {
      if (reqId !== pillBgLightnessReqId || !tier2Row) return;
      tier2Row.classList.toggle('is-light-bg', Boolean(isLight));
    });
  }

  async function handlePersonaVisualFilePicked(file, kind) {
    if (!file || state.micState !== 'idle') return;
    const isAvatar = kind === 'avatar';
    const mime = (file.type || '').toLowerCase();
    const okImg = mime.startsWith('image/') || /\.(?:png|jpe?g|webp|gif|avif)$/i.test(file.name || '');
    if (!okImg) {
      showToast('Select an image file');
      return;
    }
    if (file.size > MAX_PERSONA_VISUAL_BYTES) {
      showToast('Image exceeds 12 MB limit');
      return;
    }

    try {
      const dataUrl = await optimizePersonaVisualImage(file, kind);
      const normalized = normalizePersonaVisual({
        name: (file.name || (isAvatar ? 'Avatar' : 'Background')).trim().slice(0, 80),
        dataUrl
      });
      if (!normalized) {
        showToast('Unsupported image format');
        return;
      }
      state.personaDraft[isAvatar ? 'avatar' : 'pillBg'] = normalized;
      syncPersonaUI();
      persistSettings();
      if (!isAvatar) schedulePruneOrphanBannerCache();
      showToast(isAvatar ? 'Avatar loaded' : 'Background image loaded');
    } catch (_) {
      showToast('Failed to load image');
    }
  }

  function syncPersonaModelApiUI() {
    const d = state.personaDraft || getActivePersona() || {};
    const isMicLocked = state.micState !== 'idle';
    if (personaMoreBtn) {
      personaMoreBtn.disabled = isMicLocked;
      if (isMicLocked) personaMoreBtn.setAttribute('aria-disabled', 'true');
      else personaMoreBtn.removeAttribute('aria-disabled');
    }
    if (personaLinkVoiceMoreBtn) {
      personaLinkVoiceMoreBtn.disabled = isMicLocked;
      if (isMicLocked) personaLinkVoiceMoreBtn.setAttribute('aria-disabled', 'true');
      else personaLinkVoiceMoreBtn.removeAttribute('aria-disabled');
    }
    const animBgBtn = document.getElementById('personaAnimatedBgToggle');
    if (animBgBtn) {
      animBgBtn.disabled = isMicLocked;
      if (isMicLocked) animBgBtn.setAttribute('aria-disabled', 'true');
      else animBgBtn.removeAttribute('aria-disabled');
    }
    const masterOn = Boolean(d.customModelEnabled);
    const apiOn = masterOn && Boolean(d.customApiEnabled);
    const shOn = masterOn && Boolean(d.selfHostEnabled) && !apiOn;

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

    // Global App Key Lock Model & Lock Reasoning (under Link Voice)
    const globalEp = getDraftEndpointConfigForBlock('global');
    const globalModelId = typeof d.linkedModel === 'string' ? d.linkedModel.trim() : '';
    const globalModelLbl = personaLockModelLabel || document.getElementById('personaLockModelLabel');
    if (globalModelLbl) {
      globalModelLbl.textContent = globalModelId ? getModelDisplayLabel(globalModelId, globalEp) : 'None';
    }
    const globalReasonInfo = globalModelId
      ? getReasoningOptionsForLockedModel(globalModelId, globalEp)
      : { available: false, levels: [] };
    const globalReasonLbl = personaLockReasoningLabel || document.getElementById('personaLockReasoningLabel');
    if (globalReasonLbl) {
      globalReasonLbl.textContent = (globalModelId && globalReasonInfo.available)
        ? getLockReasoningLabel(d.linkedReasoning)
        : 'None';
    }
    setSubRow('personaLockModelRow', ['personaLockModelBtn'], true);
    setSubRow('personaLockReasoningRow', ['personaLockReasoningBtn'], Boolean(globalModelId) && globalReasonInfo.available);

    setSw('personaCustomModelToggle', 'personaCustomModelVal', masterOn, isMicLocked);
    const wrapEl = document.getElementById('personaModelApiWrap');
    if (wrapEl) wrapEl.classList.toggle('is-disabled', !masterOn || isMicLocked);

    // Block 1: Custom API Key
    setSw('personaCustomApiToggle', 'personaCustomApiVal', Boolean(d.customApiEnabled), !masterOn || isMicLocked);
    const apiEp = getDraftEndpointConfigForBlock('custom_api');
    const apiCache = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(apiEp)
      : null;

    const apiUrlInput = document.getElementById('personaCustomApiUrlInput');
    if (apiUrlInput) {
      const detectedProv = detectCustomApiProvider(d.customApiKey, 'auto', d.customApiUrl);
      apiUrlInput.placeholder = (detectedProv === 'custom' && !d.customApiUrl && d.customApiKey)
        ? 'Enter Endpoint URL'
        : `Auto (${getProviderDisplayLabel(detectedProv, d.customApiUrl)})`;
      if (apiUrlInput !== document.activeElement) {
        const nextUrl = typeof d.customApiUrl === 'string' ? d.customApiUrl : '';
        if (apiUrlInput.value !== nextUrl) apiUrlInput.value = nextUrl;
      }
    }

    const apiKeyInput = document.getElementById('personaCustomApiKeyInput');
    if (apiKeyInput && apiKeyInput !== document.activeElement) {
      const nextVal = typeof d.customApiKey === 'string' ? d.customApiKey : '';
      if (apiKeyInput.value !== nextVal) apiKeyInput.value = nextVal;
    }

    const apiRefreshBtn = document.getElementById('personaCustomApiRefreshBtn');
    if (apiRefreshBtn) {
      apiRefreshBtn.classList.toggle('is-loading', Boolean(apiCache && apiCache.loading));
    }

    const apiModelId = typeof d.customApiModel === 'string' ? d.customApiModel.trim() : '';
    const apiModelLbl = document.getElementById('personaCustomApiModelLabel');
    if (apiModelLbl) {
      apiModelLbl.textContent = apiModelId ? getModelDisplayLabel(apiModelId, apiEp) : 'None';
    }

    const apiReasonInfo = getReasoningOptionsForLockedModel(apiModelId, apiEp);
    const apiReasonLbl = document.getElementById('personaCustomApiReasoningLabel');
    if (apiReasonLbl) {
      apiReasonLbl.textContent = apiReasonInfo.available ? getLockReasoningLabel(d.customApiReasoning) : 'None';
    }

    setSubRow('personaCustomApiUrlRow', ['personaCustomApiUrlInput', 'personaCustomApiUrlPresetBtn'], apiOn);
    setSubRow('personaCustomApiKeyRow', ['personaCustomApiKeyInput', 'personaCustomApiRefreshBtn'], apiOn);
    setSubRow('personaCustomApiModelRow', ['personaCustomApiModelBtn'], apiOn);
    setSubRow('personaCustomApiReasoningRow', ['personaCustomApiReasoningBtn'], apiOn && apiReasonInfo.available);

    // Block 2: Self-Host
    setSw('personaSelfHostToggle', 'personaSelfHostVal', Boolean(d.selfHostEnabled), !masterOn || isMicLocked);
    const shEp = getDraftEndpointConfigForBlock('self_host');
    const shCache = APP.chat && typeof APP.chat.getEndpointCacheEntry === 'function'
      ? APP.chat.getEndpointCacheEntry(shEp)
      : null;

    const shUrlInput = document.getElementById('personaSelfHostUrlInput');
    if (shUrlInput && shUrlInput !== document.activeElement) {
      const nextUrl = typeof d.selfHostUrl === 'string' ? d.selfHostUrl : '';
      if (shUrlInput.value !== nextUrl) shUrlInput.value = nextUrl;
    }

    const shKeyInput = document.getElementById('personaSelfHostKeyInput');
    if (shKeyInput && shKeyInput !== document.activeElement) {
      const nextK = typeof d.selfHostApiKey === 'string' ? d.selfHostApiKey : '';
      if (shKeyInput.value !== nextK) shKeyInput.value = nextK;
    }

    const shRefreshBtn = document.getElementById('personaSelfHostRefreshBtn');
    if (shRefreshBtn) {
      shRefreshBtn.classList.toggle('is-loading', Boolean(shCache && shCache.loading));
    }

    const shModelId = typeof d.selfHostModel === 'string' ? d.selfHostModel.trim() : '';
    const shManualId = typeof d.selfHostManualModel === 'string' ? d.selfHostManualModel.trim() : '';
    const shModelLbl = document.getElementById('personaSelfHostModelLabel');
    if (shModelLbl) {
      shModelLbl.textContent = shModelId ? getModelDisplayLabel(shModelId, shEp) : 'None';
    }

    const shManualInput = document.getElementById('personaSelfHostManualModelInput');
    if (shManualInput && shManualInput !== document.activeElement) {
      if (shManualInput.value !== shManualId) shManualInput.value = shManualId;
    }

    const shEffectiveModelId = shManualId || shModelId;
    const shReasonInfo = getReasoningOptionsForLockedModel(shEffectiveModelId, shEp);
    const shReasonLbl = document.getElementById('personaSelfHostReasoningLabel');
    if (shReasonLbl) {
      shReasonLbl.textContent = shReasonInfo.available ? getLockReasoningLabel(d.selfHostReasoning) : 'None';
    }

    setSubRow('personaSelfHostUrlRow', ['personaSelfHostUrlInput', 'personaSelfHostRefreshBtn'], shOn);
    setSubRow('personaSelfHostKeyRow', ['personaSelfHostKeyInput'], shOn);
    setSubRow('personaSelfHostModelRow', ['personaSelfHostModelBtn'], shOn);
    setSubRow('personaSelfHostManualModelRow', ['personaSelfHostManualModelInput'], shOn);
    setSubRow('personaSelfHostReasoningRow', ['personaSelfHostReasoningBtn'], shOn && shReasonInfo.available);
  }

  function syncPersonaBannerBarSwitch() {
    const isCollapsed = (APP.ui && typeof APP.ui.isTier2Collapsed === 'function')
      ? APP.ui.isTier2Collapsed()
      : document.documentElement.classList.contains('t2-collapsed');
    const isOn = !isCollapsed;
    const btn = document.getElementById('personaBannerBarToggle');
    const valEl = document.getElementById('personaBannerBarVal');
    if (btn) {
      btn.setAttribute('aria-checked', String(isOn));
      const pill = btn.querySelector('.audio-toggle-btn');
      if (pill) pill.classList.toggle('is-on', isOn);
    }
    if (valEl) valEl.textContent = isOn ? 'On' : 'Off';
  }

  function syncPersonaUI() {
    ensurePersonaPanelBindings();
    const idx = state.activePersonaIndex;
    const activeSaved = getActivePersona() || normalizePersona(null);
    if (!state.personaDraft || typeof state.personaDraft !== 'object') {
      state.personaDraft = normalizePersona(activeSaved, activeSaved.aiHistoryAccess);
    }

    const displayName = getPersonaDisplayName(idx);
    if (personaSelectLabel) {
      personaSelectLabel.textContent = displayName;
    }
    const heroPersonaNameEl = document.getElementById('heroPersonaName');
    if (heroPersonaNameEl && heroPersonaNameEl.textContent !== displayName) {
      heroPersonaNameEl.textContent = displayName;
    }

    if (personaDockBtn) {
      const dockLabel = activeSaved.name && activeSaved.name.trim() ? activeSaved.name.trim() : 'AI Persona';
      personaDockBtn.setAttribute('aria-label', dockLabel);
      personaDockBtn.title = dockLabel;
    }

    if (personaInstructionsPreviewInput) {
      const nextInstr = typeof state.personaDraft.instructions === 'string' ? state.personaDraft.instructions : '';
      if (personaInstructionsPreviewInput.value !== nextInstr) {
        personaInstructionsPreviewInput.value = nextInstr;
      }
    }

    const linkedEntry = state.personaDraft.linkedVoice ? findVoicePresetEntry(state.personaDraft.linkedVoice) : null;
    if (state.personaDraft.linkedVoice && !linkedEntry) {
      state.personaDraft.linkedVoice = '';
    } else if (linkedEntry && state.personaDraft.linkedVoice !== linkedEntry.id) {
      state.personaDraft.linkedVoice = linkedEntry.id;
    }
    if (personaLinkVoiceLabel) {
      personaLinkVoiceLabel.textContent = linkedEntry ? ui.getPresetDisplayName(linkedEntry.key) : 'None';
    }

    const setupMetaEl = document.getElementById('personaSetupMeta');
    if (setupMetaEl) {
      const nextMetaHtml = buildPersonaSetupMetaHtml(state.personaDraft, linkedEntry);
      if (nextMetaHtml) {
        if (setupMetaEl.dataset.lastHtml !== nextMetaHtml) {
          setupMetaEl.innerHTML = nextMetaHtml;
          setupMetaEl.dataset.lastHtml = nextMetaHtml;
        }
        setupMetaEl.hidden = false;
      } else {
        if (setupMetaEl.dataset.lastHtml) {
          setupMetaEl.innerHTML = '';
          setupMetaEl.dataset.lastHtml = '';
        }
        setupMetaEl.hidden = true;
      }
    }

    const otherPersonaAccess = getPersonaAiPersonaAccess();
    if (personaOtherAccessLabel) {
      personaOtherAccessLabel.textContent = getPersonaAccessLabel(otherPersonaAccess);
    }

    const personaAccess = getPersonaAiHistoryAccess();
    state.aiHistoryAccess = personaAccess;
    if (personaHistoryAccessLabel) {
      personaHistoryAccessLabel.textContent = getHistoryAccessLabel(personaAccess);
    }

    const curAvatar = normalizePersonaVisual(state.personaDraft.avatar);
    const curBg = normalizePersonaVisual(state.personaDraft.pillBg);
    if (personaAvatarLabel) {
      personaAvatarLabel.textContent = curAvatar ? curAvatar.name : 'None';
    }
    if (personaBgLabel) {
      personaBgLabel.textContent = curBg ? curBg.name : 'None';
    }

    const defRingHex = HANDS_FREE_DEFAULT_RING_COLOR || '#B8ECFF';
    const curRingHex = normalizeHexColor(state.personaDraft && state.personaDraft.hfRingColor) || defRingHex;
    const ringColorLbl = personaRingColorLabel || document.getElementById('personaRingColorLabel');
    if (ringColorLbl) {
      ringColorLbl.textContent = curRingHex;
    }
    const rr = parseInt(curRingHex.slice(1, 3), 16);
    const rg = parseInt(curRingHex.slice(3, 5), 16);
    const rb = parseInt(curRingHex.slice(5, 7), 16);
    const ringRgbStr = (Number.isFinite(rr) && Number.isFinite(rg) && Number.isFinite(rb))
      ? `${rr}, ${rg}, ${rb}`
      : '184, 236, 255';
    const ringColorDot = personaRingColorSwatch || document.getElementById('personaRingColorSwatch');
    if (ringColorDot) {
      ringColorDot.style.backgroundColor = curRingHex;
      ringColorDot.style.boxShadow = `0 0 8px rgba(${ringRgbStr}, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.28)`;
    }


    if (personaDockBtn && personaDockAvatarImg) {
      if (curAvatar && curAvatar.dataUrl) {
        if (personaDockAvatarImg.getAttribute('src') !== curAvatar.dataUrl) {
          personaDockAvatarImg.src = curAvatar.dataUrl;
        }
        personaDockAvatarImg.hidden = false;
        personaDockBtn.classList.add('has-avatar');
      } else {
        personaDockBtn.classList.remove('has-avatar');
        personaDockAvatarImg.hidden = true;
        personaDockAvatarImg.removeAttribute('src');
      }
    }

    if (tier2Row) {
      const hadCustomBg = tier2Row.classList.contains('has-custom-bg');
      if (curBg && curBg.dataUrl) {
        const safeBgUrl = `url("${curBg.dataUrl.replace(/"/g, '\\"')}")`;
        if (tier2Row.style.getPropertyValue('--t2-bg-img') !== safeBgUrl) {
          tier2Row.style.setProperty('--t2-bg-img', safeBgUrl);
        }
        tier2Row.classList.add('has-custom-bg');
        applyTier2BgContrast(curBg.dataUrl);
        applyDockBannerVisual(curBg.dataUrl);
      } else {
        tier2Row.classList.remove('has-custom-bg', 'is-light-bg');
        tier2Row.style.removeProperty('--t2-bg-img');
        applyTier2BgContrast('');
        applyDockBannerVisual('');
        if (hadCustomBg || !ui.getT2PillG2LastW()) {
          syncT2PillG2Contour(true);
        } else {
          syncT2PillRimStyle();
        }
      }
    }

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== val) el.textContent = val;
    };
    const setField = (id, val, ph) => {
      const el = document.getElementById(id);
      if (!el) return;
      const str = typeof val === 'string' ? val : '';
      if (el.value !== str) el.value = str;
      if (ph !== undefined && el.placeholder !== ph) el.placeholder = ph;
    };
    const setSwitch = (btnId, valId, isOn) => {
      const btn = document.getElementById(btnId);
      const valEl = document.getElementById(valId);
      if (btn) {
        btn.setAttribute('aria-checked', String(Boolean(isOn)));
        const pill = btn.querySelector('.audio-toggle-btn');
        if (pill) pill.classList.toggle('is-on', Boolean(isOn));
      }
      if (valEl) valEl.textContent = isOn ? 'On' : 'Off';
    };

    setText('personaTtsSpeechLabel', getTtsSpeechModeLabel(state.personaDraft.ttsSpeechMode));
    setSwitch('personaMasterModeToggle', 'personaMasterModeVal', Boolean(state.personaDraft.masterMode));
    syncPersonaBannerBarSwitch();
    const charCardOn = state.personaDraft.charCardEnabled !== false;
    setSwitch('personaCharCardToggle', 'personaCharCardVal', charCardOn);
    const charCardWrap = document.getElementById('personaCharCardWrap');
    if (charCardWrap) charCardWrap.classList.toggle('is-disabled', !charCardOn);
    setSwitch('personaLoreEnabledToggle', 'personaLoreEnabledVal', state.personaDraft.loreEnabled !== false);


    const charNameEl = document.getElementById('personaCharNameInput');
    if (charNameEl && charNameEl !== document.activeElement) {
      const nextCharName = (state.personaDraft.cardMeta && typeof state.personaDraft.cardMeta.charName === 'string')
        ? state.personaDraft.cardMeta.charName
        : '';
      if (charNameEl.value !== nextCharName) charNameEl.value = nextCharName;
    }

    const hrMax = (cfg.CHAT_MEMORY_LIMITS && cfg.CHAT_MEMORY_LIMITS.personaHardRulesMax) || 1200;
    const hrVal = typeof state.personaDraft.hardRules === 'string' ? state.personaDraft.hardRules : '';
    setField('personaHardRulesPreview', hrVal, 'Strict persistent rules (always enforced)...');
    const hrLimitEl = document.getElementById('personaHardRulesLimit');
    if (hrLimitEl) {
      const hrLen = hrVal.length;
      const nextLimitTxt = `(${hrLen.toLocaleString('en-US')} / ${hrMax.toLocaleString('en-US')})`;
      if (hrLimitEl.textContent !== nextLimitTxt) hrLimitEl.textContent = nextLimitTxt;
      hrLimitEl.classList.toggle('is-at-limit', hrLen >= hrMax);
      hrLimitEl.classList.toggle('is-near-limit', hrLen < hrMax && hrLen >= Math.round(hrMax * 0.9));
    }

    setField('personaScenarioPreview', state.personaDraft.scenario, 'Setting or scene context...');
    const firstMesOn = state.personaDraft.firstMesEnabled !== false;
    setSwitch('personaFirstMesToggle', 'personaFirstMesVal', firstMesOn);
    const firstMesWrap = document.getElementById('personaFirstMesWrap');
    if (firstMesWrap) firstMesWrap.classList.toggle('is-disabled', !firstMesOn);
    setField('personaFirstMesPreview', state.personaDraft.firstMes, 'Opening message on new chat...');
    setField('personaMesExamplePreview', state.personaDraft.mesExample, 'Few-shot dialogue examples (<START>, {{char}}:, or quotes)...');
    setField('personaPostHistoryPreview', state.personaDraft.postHistoryInstructions, 'Ephemeral tail reminder before Tag Pack...');

    const up = normalizeUserProfile(state.userProfile);
    const userNameEl = document.getElementById('personaUserNameInput');
    if (userNameEl && userNameEl !== document.activeElement && userNameEl.value !== up.name) {
      userNameEl.value = up.name;
    }
    const userBioEl = document.getElementById('personaUserBioPreview');
    if (userBioEl) {
      const bioOneLine = up.bio ? up.bio.replace(/\s*\n+\s*/g, ' ') : '';
      if (userBioEl.value !== bioOneLine) userBioEl.value = bioOneLine;
    }

    syncPersonaModelApiUI();
    renderPersonaLoreList();
    syncPersonaDirtyBar();
    refreshPersonaPickerIfOpen();
    if (ui.refreshVoicePickerIfOpen) ui.refreshVoicePickerIfOpen();
    if (APP.handsFree && typeof APP.handsFree.syncPersonaTheme === 'function') {
      APP.handsFree.syncPersonaTheme();
    }

    const nextSpeechMode = (core && typeof core.getActiveSpeechMode === 'function')
      ? core.getActiveSpeechMode()
      : normalizeTtsSpeechMode(state.personaDraft && state.personaDraft.ttsSpeechMode);
    const nextSpeechPersonaId = (state.personaDraft && state.personaDraft.id) || '';
    if (lastAppliedSpeechMode !== null) {
      const toggledDialogueDisplay =
        ((lastAppliedSpeechMode === 'dialogue_only') !== (nextSpeechMode === 'dialogue_only')) ||
        (nextSpeechMode === 'dialogue_only' && lastAppliedSpeechPersonaId !== nextSpeechPersonaId);
      lastAppliedSpeechMode = nextSpeechMode;
      lastAppliedSpeechPersonaId = nextSpeechPersonaId;
      if (toggledDialogueDisplay) {
        if (APP.feed && typeof APP.feed.render === 'function') {
          APP.feed.render(false);
        }
        if (APP.feed && typeof APP.feed.isPreviewOpen === 'function' && APP.feed.isPreviewOpen() && typeof APP.feed.refreshPreview === 'function') {
          APP.feed.refreshPreview();
        }
      }
    } else {
      lastAppliedSpeechMode = nextSpeechMode;
      lastAppliedSpeechPersonaId = nextSpeechPersonaId;
    }
  }

  Object.assign(ui, {
    getPersonaDisplayName,
    getModelDisplayLabel,
    selectPersonaByIndex,
    renameActivePersona,
    createNewDefaultPersona,
    duplicateActivePersona,
    requestDeleteActivePersona,
    findLoreNodeInActiveTree,
    handleLoreNodeMenuAction,
    renderPersonaLoreList,
    openPersonaCardImportPicker,
    openCardExportModal,
    isCardExportModalOpen,
    closeCardExportModal,
    isCardImportReportOpen,
    closeCardImportReportModal,
    isPersonaCardBusy: () => personaCardBusy,
    syncPersonaModelApiUI,
    syncPersonaUI,
    refreshPersonaPickerIfOpen,
    trimPillBgCachesForBackground,
    wasPersonaDraftDirty: () => wasPersonaDraftDirty
  });

  APP.ui = Object.assign(APP.ui || {}, {
    syncPersona: syncPersonaUI,
    selectPersona: selectPersonaByIndex,
    openPersonaPicker
  });
})(window.APP = window.APP || {});
/* ui-persona */
