(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const { chatFeed } = dom;
  const chatListEl = dom.chatListEl || document.getElementById('chatList');
  const { ICONS, CHAT_MEMORY_LIMITS } = cfg;
  const {
    idbDeleteMany, persistSettings, saveNavState, recordChatScrollPosition,
    persistChat, persistFolders,
    normalizeChatReference, normalizeChatAnchor, normalizeChatWorkingDoc, normalizeChatDirectives,
    getChatDirectivesCharCount, normalizeChatSummary, rebuildHistoryCatalog, stripControlDirectives,
    formatChatDateLabel, showToast,
    createNewChatObject, createNewFolderObject,
    isDescendantFolder, getFolderDescendantIds, normalizeFoldersTree,
    escapeHtml, pluralChats, pluralFolders,
    sortChatsPinnedFirst, sortFoldersPinnedFirst, clearWindowSelection,
    stripTtsTagsOutsideCode, copyToClipboard,
    getChatTotalMessageCount, getChatUnloadedCount, loadFullChatMessages,
    deleteChatArchive, findChatIdsMatchingArchiveQuery
  } = core;

  const historyDrawer = document.getElementById('historyDrawer');
  const historyPanelHeader = document.getElementById('historyPanelHeader');
  const historyPanelScroll = document.getElementById('historyPanelScroll');

  const historyPinnedSection = document.getElementById('historyPinnedSection');
  const historyPinnedToggleBtn = document.getElementById('historyPinnedToggleBtn');
  const historyPinnedCountEl = document.getElementById('historyPinnedCount');
  const historyPinnedCollapse = document.getElementById('historyPinnedCollapse');
  const historyPinnedListEl = document.getElementById('historyPinnedList');
  const historyBottomDock = document.getElementById('historyBottomDock');
  const historyBottomDockBar = document.getElementById('historyBottomDockBar');
  const historyDockLeft = document.getElementById('historyDockLeft');
  const historyDockCenter = document.getElementById('historyDockCenter');
  const historySelCountBadge = document.getElementById('historySelCountBadge');

  const HISTORY_PINNED_OPEN_KEY = 'OpenRouterPWA_HistoryPinnedOpen_v1';
  let pinnedAccordionOpen = true;
  try {
    if (window.localStorage && window.localStorage.getItem(HISTORY_PINNED_OPEN_KEY) === '0') {
      pinnedAccordionOpen = false;
    }
  } catch (_) {}
  const pinnedLinkExpandedFolderIds = new Set();

  function syncPinnedAccordionUI() {
    if (historyPinnedToggleBtn) {
      historyPinnedToggleBtn.classList.toggle('open', pinnedAccordionOpen);
      historyPinnedToggleBtn.setAttribute('aria-expanded', String(pinnedAccordionOpen));
    }
    if (historyPinnedCollapse) {
      historyPinnedCollapse.classList.toggle('open', pinnedAccordionOpen);
    }
  }

  if (historyPinnedToggleBtn) {
    historyPinnedToggleBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
      clearPendingChatTap();
      pinnedAccordionOpen = !pinnedAccordionOpen;
      try {
        if (window.localStorage) {
          window.localStorage.setItem(HISTORY_PINNED_OPEN_KEY, pinnedAccordionOpen ? '1' : '0');
        }
      } catch (_) {}
      syncPinnedAccordionUI();
    });
  }
  syncPinnedAccordionUI();

  function queryAllHistoryRows(selector = '.chat-item') {
    const out = [];
    if (historyPinnedListEl) {
      historyPinnedListEl.querySelectorAll(selector).forEach((el) => out.push(el));
    }
    if (chatListEl) {
      chatListEl.querySelectorAll(selector).forEach((el) => out.push(el));
    }
    return out;
  }

  function getHistoryVisibleTopY() {
    if (historyPanelHeader) {
      const hRect = historyPanelHeader.getBoundingClientRect();
      if (hRect && hRect.bottom > 0) return Math.ceil(hRect.bottom);
    }
    return historyPanelScroll ? historyPanelScroll.getBoundingClientRect().top : 0;
  }

  function getHistoryVisibleBottomY() {
    if (historyBottomDock) {
      const dRect = historyBottomDock.getBoundingClientRect();
      if (dRect && dRect.top > 0) return Math.floor(dRect.top);
    }
    return historyPanelScroll ? historyPanelScroll.getBoundingClientRect().bottom : (window.innerHeight || 700);
  }

  const closeHistoryBtn = document.getElementById('closeHistoryBtn');
  const historyFabDuplicateBtn = document.getElementById('historyFabDuplicateBtn');
  const historyFabPinBtn = document.getElementById('historyFabPinBtn');
  const historyFabColorBtn = document.getElementById('historyFabColorBtn');
  const historyFabRenameBtn = document.getElementById('historyFabRenameBtn');
  const historyFabDeleteBtn = document.getElementById('historyFabDeleteBtn');
  const historyNewFolderBtn = document.getElementById('historyNewFolderBtn');
  const historyNewChatBtn = document.getElementById('historyNewChatBtn');
  const historyPropsBtn = document.getElementById('historyPropsBtn');
  const historyShareBtn = document.getElementById('historyShareBtn');
  const historyShareBackdrop = document.getElementById('historyShareBackdrop');
  const historyShareMenu = document.getElementById('historyShareMenu');
  const historyShareNotesBtn = document.getElementById('historyShareNotesBtn');
  const historyShareTxtBtn = document.getElementById('historyShareTxtBtn');
  const historyShareCopyBtn = document.getElementById('historyShareCopyBtn');
  let shareMenuOpen = false;
  const historyFindActiveBtn = document.getElementById('historyFindActiveBtn');
  const historyColorFilterBtn = document.getElementById('historyColorFilterBtn');
  const historyColorBackdrop = document.getElementById('historyColorBackdrop');
  const historyColorRibbon = document.getElementById('historyColorRibbon');
  const historyColorFilterGrid = document.getElementById('historyColorFilterGrid');
  const historyColorFilterEmpty = document.getElementById('historyColorFilterEmpty');
  const historyColorFilterNoneBtn = document.getElementById('historyColorFilterNoneBtn');
  const historySearchPill = document.getElementById('historySearchPill');
  const historySearchBtn = document.getElementById('historySearchBtn');
  const historySearchEditBtn = document.getElementById('historySearchEditBtn');
  const historySearchLabel = document.getElementById('historySearchLabel');
  const historySearchTitlesToggle = document.getElementById('historySearchTitlesToggle');
  const historySortBtn = document.getElementById('historySortBtn');
  const historySortBackdrop = document.getElementById('historySortBackdrop');
  const historySortMenu = document.getElementById('historySortMenu');
  const historySortAzBtn = document.getElementById('historySortAzBtn');
  const historySortDateBtn = document.getElementById('historySortDateBtn');

  const chatPropsBackdrop = document.getElementById('chatPropsBackdrop');
  const chatPropsPanel = document.getElementById('chatPropsPanel');
  const chatPropsChatName = document.getElementById('chatPropsChatName');
  const chatPropsCloseBtn = document.getElementById('chatPropsCloseBtn');
  const chatPropsAnchorWrap = document.getElementById('chatPropsAnchorWrap');
  const chatPropsAnchorPreview = document.getElementById('chatPropsAnchorPreview');
  const chatPropsAnchorCount = document.getElementById('chatPropsAnchorCount');
  const chatPropsForkBtn = document.getElementById('chatPropsForkBtn');
  const chatPropsWdWrap = document.getElementById('chatPropsWdWrap');
  const chatPropsWdPreview = document.getElementById('chatPropsWdPreview');
  const chatPropsWdCount = document.getElementById('chatPropsWdCount');
  const chatPropsWdUndoBtn = document.getElementById('chatPropsWdUndoBtn');
  const chatPropsWdUndoLabel = document.getElementById('chatPropsWdUndoLabel');
  const chatPropsWdFreezeBtn = document.getElementById('chatPropsWdFreezeBtn');
  const chatPropsDirCount = document.getElementById('chatPropsDirCount');
  const chatPropsDirectivesList = document.getElementById('chatPropsDirectivesList');
  const chatPropsAddRuleBtn = document.getElementById('chatPropsAddRuleBtn');
  const chatPropsPinTurnBtn = document.getElementById('chatPropsPinTurnBtn');
  const chatPropsRefWrap = document.getElementById('chatPropsRefWrap');
  const chatPropsRefPreview = document.getElementById('chatPropsRefPreview');
  const chatPropsRefCount = document.getElementById('chatPropsRefCount');
  const chatPropsRefImagesGrid = document.getElementById('chatPropsRefImagesGrid');
  const chatPropsAddRefImgBtn = document.getElementById('chatPropsAddRefImgBtn');
  const chatPropsAddRefImgLabel = document.getElementById('chatPropsAddRefImgLabel');
  const chatPropsRefImgInput = document.getElementById('chatPropsRefImgInput');
  const chatPropsSummaryAccordionBtn = document.getElementById('chatPropsSummaryAccordionBtn');
  const chatPropsSummaryCollapse = document.getElementById('chatPropsSummaryCollapse');
  const chatPropsSummaryCount = document.getElementById('chatPropsSummaryCount');
  const chatPropsSummaryList = document.getElementById('chatPropsSummaryList');
  const chatPropsSummaryResetBtn = document.getElementById('chatPropsSummaryResetBtn');

  let chatPropsChatId = null;

  const DEFAULT_FOLDER_COLOR = '#76bde9';
  const DEFAULT_CHAT_COLOR = String((APP.modal && APP.modal.DEFAULT_CHAT_COLOR) || '#000000').toLowerCase();
  const newChatBtn = document.getElementById('btn-new-chat');
  const historyBtn = document.getElementById('btn-history');

  /* 1:1 34x27 razor-sharp Apple iOS 26 Files folder:
     - Layer 1 (.folder-svg-back): back tab plate + stationary crisp white paper sheet
     - Layer 2 (.folder-svg-flap): front blue flap that smoothly hinges open in 3D via CSS */
  const SOLID_FOLDER_ICON =
    '<svg class="folder-svg-back" viewBox="0 0 34 27" shape-rendering="geometricPrecision" aria-hidden="true">' +
      '<path d="M0.5 3C0.5 1.62 1.62 0.5 3 0.5H10.6C11.65 0.5 12.35 0.92 13.05 1.82L13.75 2.7C14.25 3.28 14.92 3.5 15.75 3.5H31C32.38 3.5 33.5 4.62 33.5 6V24C33.5 25.38 32.38 26.5 31 26.5H3C1.62 26.5 0.5 25.38 0.5 24V3Z" fill="currentColor"/>' +
      '<path d="M0.5 3C0.5 1.62 1.62 0.5 3 0.5H10.6C11.65 0.5 12.35 0.92 13.05 1.82L13.75 2.7C14.25 3.28 14.92 3.5 15.75 3.5H31C32.38 3.5 33.5 4.62 33.5 6V24C33.5 25.38 32.38 26.5 31 26.5H3C1.62 26.5 0.5 25.38 0.5 24V3Z" fill="url(#folderBackShade)"/>' +
      '<path class="folder-rim-layer" d="M0.85 5.4V3C0.85 1.82 1.82 0.85 3 0.85H10.6C11.52 0.85 12.14 1.22 12.78 2.04L13.48 2.92C14.04 3.56 14.8 3.85 15.75 3.85H31C32.18 3.85 33.15 4.82 33.15 6" fill="none" stroke="url(#folderBackRim)" stroke-width="0.55"/>' +
      '<rect class="folder-paper-sheet folder-paper-back" x="2.6" y="4.1" width="28.4" height="19.6" rx="1.4" fill="#d7e4ef" stroke="rgba(0,0,0,0.16)" stroke-width="0.45"/>' +
      '<rect class="folder-paper-sheet folder-paper-front" x="2.2" y="5.0" width="27.0" height="19.4" rx="1.4" fill="url(#folderPaperGrad)" stroke="rgba(0,0,0,0.18)" stroke-width="0.45"/>' +
      '<line class="folder-paper-sheet" x1="3.4" y1="4.35" x2="29.8" y2="4.35" stroke="#ffffff" stroke-width="0.55" stroke-linecap="round"/>' +
    '</svg>' +
    '<svg class="folder-svg-flap" viewBox="0 0 34 27" shape-rendering="geometricPrecision" aria-hidden="true">' +
      '<line x1="1.6" y1="5.4" x2="32.4" y2="5.4" stroke="rgba(0,0,0,0.22)" stroke-width="0.65" stroke-linecap="round"/>' +
      '<rect x="0.5" y="5.5" width="33" height="21" rx="2.6" fill="currentColor"/>' +
      '<rect class="folder-front-light-layer" x="0.5" y="5.5" width="33" height="21" rx="2.6" fill="url(#folderFrontLight)"/>' +
      '<rect class="folder-rim-layer" x="0.78" y="5.78" width="32.44" height="20.44" rx="2.32" fill="none" stroke="url(#folderFrontRim)" stroke-width="0.55"/>' +
    '</svg>';

  if (!(state.selectedFolderIds instanceof Set)) {
    state.selectedFolderIds = new Set();
  }
  if (!(state.expandedFolderIds instanceof Set)) {
    state.expandedFolderIds = new Set();
  }

  /* =========================================================================
     UNIFIED TREE HELPERS (FOLDERS + CHATS SHARED ORDERING PER CONTAINER)
     ========================================================================= */
  function getItemKey(type, id) {
    return `${type}:${id}`;
  }

  function findFolderById(id) {
    if (!id) return null;
    return (state.folders || []).find((f) => f && f.id === id) || null;
  }

  function findChatById(id) {
    if (!id) return null;
    return (state.chats || []).find((c) => c && c.id === id) || null;
  }

  function getContainerChildren(parentId) {
    const pid = parentId || null;
    const out = [];
    (state.folders || []).forEach((f) => {
      if (f && (f.parentId || null) === pid) {
        out.push({ type: 'folder', id: f.id, item: f, pinned: Boolean(f.pinned), order: Number(f.order) || 0 });
      }
    });
    (state.chats || []).forEach((c) => {
      if (c && (c.folderId || null) === pid) {
        out.push({ type: 'chat', id: c.id, item: c, pinned: Boolean(c.pinned), order: Number(c.order) || 0 });
      }
    });
    out.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return String(a.id).localeCompare(String(b.id));
    });
    return out;
  }

  function buildFullTreeEntries(onlyExpanded) {
    const result = [];
    const visited = new Set();

    function walk(parentId, depth) {
      const children = getContainerChildren(parentId);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.type === 'folder') {
          if (visited.has(child.id)) continue;
          visited.add(child.id);
          const expanded = state.expandedFolderIds.has(child.id);
          result.push({
            type: 'folder',
            id: child.id,
            item: child.item,
            parentId: parentId || null,
            depth,
            pinned: child.pinned,
            expanded
          });
          if (!onlyExpanded || expanded) {
            walk(child.id, depth + 1);
          }
        } else {
          result.push({
            type: 'chat',
            id: child.id,
            item: child.item,
            parentId: parentId || null,
            depth,
            pinned: child.pinned,
            expanded: false
          });
        }
      }
    }

    walk(null, 0);
    return result;
  }

  /* =========================================================================
     CHAT HISTORY SEARCH & ACTIVE CHAT LOCATOR
     ========================================================================= */
  let searchQuery = '';
  let searchTitlesOnly = false;
  const searchCollapsedFolderIds = new Set();
  let searchArchiveMatchedChatIds = new Set();
  let searchArchiveReqSeq = 0;
  let activeLocatePulseTimer = null;

  function isSearchActive() {
    return searchQuery.length > 0;
  }

  function syncSearchUI() {
    const active = isSearchActive();
    if (historySearchPill) {
      historySearchPill.classList.toggle('has-query', active);
    }
    if (historySearchLabel) {
      historySearchLabel.textContent = active ? searchQuery : '';
    }
    if (historySearchTitlesToggle) {
      historySearchTitlesToggle.setAttribute('aria-checked', String(searchTitlesOnly));
    }
    syncHistoryDockState();
  }

  function clearSearchState(opts = {}) {
    const hadQuery = isSearchActive();
    searchQuery = '';
    searchCollapsedFolderIds.clear();
    searchArchiveMatchedChatIds = new Set();
    searchArchiveReqSeq += 1;
    syncSearchUI();
    if (!opts.skipRender && hadQuery) {
      renderChatList();
      if (historyPanelScroll) historyPanelScroll.scrollTop = 0;
    }
  }

  function runArchiveSearchForActiveQuery() {
    searchArchiveReqSeq += 1;
    searchArchiveMatchedChatIds = new Set();
    const q = searchQuery.trim();
    if (!q || searchTitlesOnly || typeof findChatIdsMatchingArchiveQuery !== 'function') return;
    const reqId = searchArchiveReqSeq;
    findChatIdsMatchingArchiveQuery(q).then((matchedSet) => {
      if (reqId !== searchArchiveReqSeq || searchTitlesOnly || searchQuery.trim() !== q) return;
      if (matchedSet && matchedSet.size > 0) {
        searchArchiveMatchedChatIds = matchedSet;
        renderChatList();
      }
    }).catch(() => {});
  }

  function getMessageSearchableText(msg) {
    if (!msg || typeof msg !== 'object') return '';
    let raw = '';
    if (typeof msg.plainText === 'string' && msg.plainText) raw = msg.plainText;
    else if (typeof msg.text === 'string' && msg.text) raw = msg.text;
    else if (typeof msg.content === 'string' && msg.content) raw = msg.content;
    if (!raw) return '';
    if (typeof stripTtsTagsOutsideCode === 'function') {
      raw = stripTtsTagsOutsideCode(raw);
    }
    return raw.toLowerCase();
  }

  function doesChatMatchSearch(chat, needleLower) {
    if (!chat || chat.hidden) return false;
    if (String(chat.title || '').toLowerCase().includes(needleLower)) return true;
    if (searchTitlesOnly) return false;
    if (searchArchiveMatchedChatIds.has(chat.id)) return true;
    const msgs = Array.isArray(chat.messages) ? chat.messages : [];
    for (let i = 0; i < msgs.length; i++) {
      if (getMessageSearchableText(msgs[i]).includes(needleLower)) {
        return true;
      }
    }
    return false;
  }

  function buildFilteredTreeEntries(query) {
    const needle = String(query || '').trim().toLowerCase();
    if (!needle) return buildFullTreeEntries(true);
    const visited = new Set();

    function walk(parentId, depth) {
      const children = getContainerChildren(parentId);
      const entries = [];
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.type === 'folder') {
          if (visited.has(child.id)) continue;
          visited.add(child.id);
          // Hidden folders and their entire nested subtrees are ignored in search
          if (child.item && child.item.hidden) continue;
          const nameMatch = String(child.item.name || '').toLowerCase().includes(needle);
          const matchedChildren = walk(child.id, depth + 1);
          const hasMatchedChildren = matchedChildren.length > 0;
          if (!nameMatch && !hasMatchedChildren) continue;
          const expanded = hasMatchedChildren && !searchCollapsedFolderIds.has(child.id);
          entries.push({
            type: 'folder',
            id: child.id,
            item: child.item,
            parentId: parentId || null,
            depth,
            pinned: child.pinned,
            expanded,
            searchHasChildren: hasMatchedChildren
          });
          if (expanded) {
            for (let j = 0; j < matchedChildren.length; j++) {
              entries.push(matchedChildren[j]);
            }
          }
        } else {
          if (!doesChatMatchSearch(child.item, needle)) continue;
          entries.push({
            type: 'chat',
            id: child.id,
            item: child.item,
            parentId: parentId || null,
            depth,
            pinned: child.pinned,
            expanded: false
          });
        }
      }
      return entries;
    }

    return walk(null, 0);
  }

  /* =========================================================================
     CHAT HISTORY COLOR FILTER
     ========================================================================= */
  let colorFilter = '';
  let colorFilterDisplay = '';
  let colorMenuOpen = false;
  const colorFilterExpandedFolderIds = new Set();

  function isColorFilterActive() {
    return colorFilter.length > 0;
  }

  function normalizeHistoryColorHex(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s) return '';
    const m6 = s.match(/^#([0-9a-f]{6})$/i);
    if (m6) return '#' + m6[1].toLowerCase();
    const m3 = s.match(/^#([0-9a-f]{3})$/i);
    if (m3) {
      const h = m3[1].toLowerCase();
      return '#' + h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    const m8 = s.match(/^#([0-9a-f]{8})$/i);
    if (m8) return '#' + m8[1].toLowerCase();
    return '';
  }

  function getEffectiveItemColor(type, item) {
    if (!item || item.hidden) return '';
    const norm = normalizeHistoryColorHex(item.color);
    if (!norm) return '';
    const def = type === 'folder' ? DEFAULT_FOLDER_COLOR : DEFAULT_CHAT_COLOR;
    if (norm === def) return '';
    return norm;
  }

  function collectHistoryColors() {
    const seen = new Map();
    const visited = new Set();
    const queue = [null];
    let head = 0;

    while (head < queue.length) {
      const parentId = queue[head++];
      const children = getContainerChildren(parentId);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.type === 'folder') {
          if (visited.has(child.id)) continue;
          visited.add(child.id);
          if (child.item && child.item.hidden) continue;
          const key = getEffectiveItemColor('folder', child.item);
          if (key && !seen.has(key)) {
            seen.set(key, key.toUpperCase());
          }
          queue.push(child.id);
        } else {
          const key = getEffectiveItemColor('chat', child.item);
          if (key && !seen.has(key)) {
            seen.set(key, key.toUpperCase());
          }
        }
      }
    }

    const out = [];
    seen.forEach((hex, key) => out.push({ key, hex }));
    return out;
  }

  function syncColorFilterUI() {
    const active = isColorFilterActive();
    const isDarkFilter = Boolean(
      active && colorFilterDisplay && APP.modal &&
      typeof APP.modal.isColorDark === 'function' && APP.modal.isColorDark(colorFilterDisplay)
    );
    if (historyColorFilterBtn) {
      historyColorFilterBtn.classList.toggle('is-filtered', active);
      historyColorFilterBtn.classList.toggle('is-dark-filter', isDarkFilter);
      if (active && colorFilterDisplay) {
        historyColorFilterBtn.style.setProperty('--history-filter-color', colorFilterDisplay);
      } else {
        historyColorFilterBtn.style.removeProperty('--history-filter-color');
      }
      historyColorFilterBtn.setAttribute('title', active ? 'Filtered by color' : 'Filter by color');
      historyColorFilterBtn.setAttribute('aria-label', active ? 'Filtered by color' : 'Filter by color');
    }
    if (historyColorFilterNoneBtn) {
      historyColorFilterNoneBtn.hidden = !active;
    }
  }

  function clearColorFilter(opts = {}) {
    const hadFilter = isColorFilterActive();
    colorFilter = '';
    colorFilterDisplay = '';
    colorFilterExpandedFolderIds.clear();
    syncColorFilterUI();
    if (!opts.skipRender && hadFilter) {
      renderChatList();
      if (historyPanelScroll) historyPanelScroll.scrollTop = 0;
    }
  }

  function applyColorFilter(hex) {
    closeColorMenu();
    if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
    clearPendingChatTap();
    const norm = normalizeHistoryColorHex(hex);
    if (!norm) {
      clearColorFilter();
      return;
    }
    if (isSearchActive()) {
      clearSearchState({ skipRender: true });
    }
    colorFilter = norm;
    colorFilterDisplay = norm.toUpperCase();
    colorFilterExpandedFolderIds.clear();
    syncColorFilterUI();
    renderChatList();
    if (historyPanelScroll) historyPanelScroll.scrollTop = 0;
  }

  function closeColorMenu() {
    if (!colorMenuOpen && (!historyColorRibbon || !historyColorRibbon.classList.contains('open'))) return;
    colorMenuOpen = false;
    if (historyColorFilterBtn) {
      historyColorFilterBtn.classList.remove('open');
      historyColorFilterBtn.setAttribute('aria-expanded', 'false');
    }
    if (historyBottomDock) {
      historyBottomDock.classList.remove('is-color-open');
    }
    if (historyColorBackdrop) {
      historyColorBackdrop.classList.remove('visible');
      historyColorBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (historyColorRibbon) {
      historyColorRibbon.classList.remove('open');
      historyColorRibbon.setAttribute('aria-hidden', 'true');
    }
  }

  function renderColorFilterMenuContents() {
    if (!historyColorFilterGrid) return;
    const colors = collectHistoryColors();
    historyColorFilterGrid.innerHTML = '';

    if (colors.length === 0) {
      historyColorFilterGrid.hidden = true;
      if (historyColorFilterEmpty) historyColorFilterEmpty.hidden = false;
    } else {
      historyColorFilterGrid.hidden = false;
      if (historyColorFilterEmpty) historyColorFilterEmpty.hidden = true;
      const frag = document.createDocumentFragment();
      colors.forEach(({ key, hex }) => {
        const isSel = colorFilter === key;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-color-dot-btn' + (isSel ? ' is-selected' : '');
        btn.setAttribute('role', 'menuitemradio');
        btn.setAttribute('aria-checked', String(isSel));
        btn.setAttribute('aria-label', isSel ? `Clear color filter ${hex}` : `Filter by color ${hex}`);
        btn.dataset.colorFilter = hex;
        const dot = document.createElement('span');
        dot.className = 'history-color-dot';
        dot.style.backgroundColor = hex;
        btn.appendChild(dot);
        frag.appendChild(btn);
      });
      historyColorFilterGrid.appendChild(frag);
    }

    if (historyColorFilterNoneBtn) {
      historyColorFilterNoneBtn.hidden = !isColorFilterActive();
    }
  }

  function openColorMenu() {
    if (state.micState !== 'idle' || dnd.active || dnd.settling || isSearchActive() || getTotalSelectedCount() > 0) return;
    if (!historyDrawer || !historyDrawer.classList.contains('open')) return;
    if (!historyColorRibbon || !historyColorFilterBtn) return;

    closeSortMenu();
    closeShareMenu();
    clearPendingChatTap();
    exitEyedropperMode();
    if (isChatPreviewOpen()) closeChatPreviewIfOpen();

    renderColorFilterMenuContents();

    colorMenuOpen = true;
    historyColorFilterBtn.classList.add('open');
    historyColorFilterBtn.setAttribute('aria-expanded', 'true');
    if (historyBottomDock) {
      historyBottomDock.classList.add('is-color-open');
    }
    if (historyColorBackdrop) {
      historyColorBackdrop.classList.add('visible');
      historyColorBackdrop.setAttribute('aria-hidden', 'false');
    }
    historyColorRibbon.classList.add('open');
    historyColorRibbon.setAttribute('aria-hidden', 'false');
  }

  function buildColorFilteredEntries(targetColorLower) {
    const needle = normalizeHistoryColorHex(targetColorLower);
    if (!needle) return buildFullTreeEntries(true);

    const matched = [];
    const scanVisited = new Set();
    const scanQueue = [null];
    let scanHead = 0;

    while (scanHead < scanQueue.length) {
      const parentId = scanQueue[scanHead++];
      const children = getContainerChildren(parentId);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.type === 'folder') {
          if (scanVisited.has(child.id)) continue;
          scanVisited.add(child.id);
          if (child.item && child.item.hidden) continue;
          if (getEffectiveItemColor('folder', child.item) === needle) {
            matched.push(child);
          }
          scanQueue.push(child.id);
        } else {
          if (getEffectiveItemColor('chat', child.item) === needle) {
            matched.push(child);
          }
        }
      }
    }

    const entries = [];
    const emittedKeys = new Set();
    const expandedVisited = new Set();

    function emitUnfilteredChildren(folderId, depth) {
      const children = getContainerChildren(folderId);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const key = getItemKey(child.type, child.id);
        if (child.type === 'folder') {
          if (expandedVisited.has(child.id)) continue;
          expandedVisited.add(child.id);
          const expanded = colorFilterExpandedFolderIds.has(child.id);
          emittedKeys.add(key);
          entries.push({
            type: 'folder',
            id: child.id,
            item: child.item,
            parentId: folderId,
            depth,
            pinned: child.pinned,
            expanded
          });
          if (expanded) {
            emitUnfilteredChildren(child.id, depth + 1);
          }
        } else {
          emittedKeys.add(key);
          entries.push({
            type: 'chat',
            id: child.id,
            item: child.item,
            parentId: folderId,
            depth,
            pinned: child.pinned,
            expanded: false
          });
        }
      }
    }

    for (let i = 0; i < matched.length; i++) {
      const m = matched[i];
      const key = getItemKey(m.type, m.id);
      if (emittedKeys.has(key)) continue;
      emittedKeys.add(key);

      if (m.type === 'folder') {
        if (expandedVisited.has(m.id)) continue;
        expandedVisited.add(m.id);
        const expanded = colorFilterExpandedFolderIds.has(m.id);
        entries.push({
          type: 'folder',
          id: m.id,
          item: m.item,
          parentId: null,
          depth: 0,
          pinned: m.pinned,
          expanded
        });
        if (expanded) {
          emitUnfilteredChildren(m.id, 1);
        }
      } else {
        entries.push({
          type: 'chat',
          id: m.id,
          item: m.item,
          parentId: null,
          depth: 0,
          pinned: m.pinned,
          expanded: false
        });
      }
    }

    return entries;
  }

  function locateActiveChat() {
    if (state.micState !== 'idle' || dnd.active || dnd.settling) return false;
    clearPendingChatTap();
    closeChatPreviewIfOpen();

    const activeChat = findChatById(state.activeChatId);
    if (!activeChat) {
      showToast('Active chat not found');
      return false;
    }

    if (isSearchActive()) {
      clearSearchState({ skipRender: true });
    }
    if (isColorFilterActive()) {
      clearColorFilter({ skipRender: true });
    }

    let curParentId = activeChat.folderId || null;
    let expandedAny = false;
    const visited = new Set();
    while (curParentId && !visited.has(curParentId)) {
      visited.add(curParentId);
      if (!state.expandedFolderIds.has(curParentId)) {
        state.expandedFolderIds.add(curParentId);
        expandedAny = true;
      }
      const parentFolder = findFolderById(curParentId);
      curParentId = parentFolder ? (parentFolder.parentId || null) : null;
    }

    if (expandedAny) {
      saveNavState();
    }

    renderChatList();

    if (chatListEl && historyPanelScroll) {
      const rowEl = chatListEl.querySelector(`.chat-item[data-item-type="chat"][data-item-id="${activeChat.id}"]`);
      if (rowEl) {
        const scrollRect = historyPanelScroll.getBoundingClientRect();
        const visibleTopY = Math.max(scrollRect.top, getHistoryVisibleTopY());
        const visibleBotY = Math.min(scrollRect.bottom, getHistoryVisibleBottomY());
        const visibleH = Math.max(80, visibleBotY - visibleTopY);
        const rowRect = rowEl.getBoundingClientRect();
        const targetScrollTop = Math.max(
          0,
          historyPanelScroll.scrollTop + (rowRect.top - visibleTopY) - (visibleH - rowRect.height) * 0.32
        );
        if (typeof historyPanelScroll.scrollTo === 'function') {
          try {
            historyPanelScroll.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
          } catch (_) {
            historyPanelScroll.scrollTop = targetScrollTop;
          }
        } else {
          historyPanelScroll.scrollTop = targetScrollTop;
        }

        clearTimeout(activeLocatePulseTimer);
        queryAllHistoryRows('.chat-item.is-active-locate-pulse').forEach((el) => {
          el.classList.remove('is-active-locate-pulse');
        });
        const matchedRows = queryAllHistoryRows(`.chat-item[data-item-type="chat"][data-item-id="${activeChat.id}"]`);
        matchedRows.forEach((el) => { void el.offsetWidth; });
        matchedRows.forEach((el) => el.classList.add('is-active-locate-pulse'));
        activeLocatePulseTimer = setTimeout(() => {
          activeLocatePulseTimer = null;
          matchedRows.forEach((el) => el.classList.remove('is-active-locate-pulse'));
        }, 2350);
      }
    }
    return true;
  }

  function reindexContainer(parentId, orderedEntries) {
    const pid = parentId || null;
    const pinnedList = orderedEntries.filter((e) => Boolean(e.item.pinned));
    const unpinnedList = orderedEntries.filter((e) => !e.item.pinned);
    const merged = pinnedList.concat(unpinnedList);

    let foldersChanged = false;
    for (let i = 0; i < merged.length; i++) {
      const entry = merged[i];
      const nextOrder = i;
      if (entry.type === 'folder') {
        const parentChanged = (entry.item.parentId || null) !== pid;
        const orderChanged = entry.item.order !== nextOrder;
        entry.item.parentId = pid;
        entry.item.order = nextOrder;
        if (parentChanged || orderChanged) foldersChanged = true;
      } else {
        const parentChanged = (entry.item.folderId || null) !== pid;
        const orderChanged = entry.item.order !== nextOrder;
        entry.item.folderId = pid;
        entry.item.order = nextOrder;
        if (parentChanged || orderChanged) persistChat(entry.item);
      }
    }

    sortChatsPinnedFirst();
    sortFoldersPinnedFirst();

    let minOrder = 0;
    (state.chats || []).forEach((c) => {
      if (c && typeof c.order === 'number' && c.order < minOrder) minOrder = c.order;
    });
    (state.folders || []).forEach((f) => {
      if (f && typeof f.order === 'number' && f.order < minOrder) minOrder = f.order;
    });
    state.nextOrder = Math.min(Number(state.nextOrder) || -1, minOrder - 1);

    if (foldersChanged) persistFolders();
    return foldersChanged;
  }

  function getTotalSelectedCount() {
    return (state.selectedChatIds ? state.selectedChatIds.size : 0) +
      (state.selectedFolderIds ? state.selectedFolderIds.size : 0);
  }

  function isItemSelected(type, id) {
    return type === 'folder'
      ? state.selectedFolderIds.has(id)
      : state.selectedChatIds.has(id);
  }

  function clearAllSelections() {
    state.selectedChatIds.clear();
    state.selectedFolderIds.clear();
  }

  function getSelectedEntriesInOrder() {
    if (getTotalSelectedCount() === 0) return [];
    const all = buildFullTreeEntries(false);
    const out = [];
    const seen = new Set();
    all.forEach((entry) => {
      if (isItemSelected(entry.type, entry.id)) {
        seen.add(getItemKey(entry.type, entry.id));
        out.push(entry);
      }
    });
    // Fallback for any item somehow not in tree walk
    (state.folders || []).forEach((f) => {
      if (f && state.selectedFolderIds.has(f.id) && !seen.has(getItemKey('folder', f.id))) {
        out.push({ type: 'folder', id: f.id, item: f, parentId: f.parentId || null, depth: 0, pinned: Boolean(f.pinned) });
      }
    });
    (state.chats || []).forEach((c) => {
      if (c && state.selectedChatIds.has(c.id) && !seen.has(getItemKey('chat', c.id))) {
        out.push({ type: 'chat', id: c.id, item: c, parentId: c.folderId || null, depth: 0, pinned: Boolean(c.pinned) });
      }
    });
    return out;
  }

  function filterTopLevelEntries(entries) {
    const selectedFolderSet = new Set(
      entries.filter((e) => e.type === 'folder').map((e) => e.id)
    );
    if (selectedFolderSet.size === 0) return entries.slice();
    return entries.filter((entry) => {
      let curParent = entry.type === 'folder' ? entry.item.parentId : entry.item.folderId;
      const visited = new Set();
      while (curParent && !visited.has(curParent)) {
        visited.add(curParent);
        if (selectedFolderSet.has(curParent)) return false;
        const pf = findFolderById(curParent);
        curParent = pf ? pf.parentId : null;
      }
      return true;
    });
  }

  function filterDragEntries(entries) {
    const selectedFolderSet = new Set(
      entries.filter((e) => e.type === 'folder').map((e) => e.id)
    );
    if (selectedFolderSet.size === 0) return entries.slice();
    return entries.filter((entry) => {
      const immediateParent = (entry.type === 'folder' ? entry.item.parentId : entry.item.folderId) || null;
      return !(immediateParent && selectedFolderSet.has(immediateParent));
    });
  }

  function canRenameSelected(selected) {
    return Array.isArray(selected) && selected.length > 0;
  }

  function getViewportTopInsertionPoint() {
    if (!chatListEl || !historyPanelScroll) {
      return { parentId: null, beforeKey: null, atEnd: false };
    }
    const scrollRect = historyPanelScroll.getBoundingClientRect();
    const visibleTopY = Math.max(scrollRect.top, getHistoryVisibleTopY());
    const rows = chatListEl.querySelectorAll('.chat-item');
    if (rows.length === 0) {
      return { parentId: null, beforeKey: null, atEnd: false };
    }
    for (let i = 0; i < rows.length; i++) {
      const el = rows[i];
      const rect = el.getBoundingClientRect();
      if (rect.top + rect.height * 0.45 >= visibleTopY) {
        const type = el.dataset.itemType || 'chat';
        const id = el.dataset.itemId || el.dataset.chatId;
        const parentId = el.dataset.parentId || null;
        return {
          parentId: parentId || null,
          beforeKey: id ? getItemKey(type, id) : null,
          atEnd: false
        };
      }
    }
    return { parentId: null, beforeKey: null, atEnd: true };
  }

  function getCreateTargetInsertionPoint(wasFiltered) {
    const selFolderCount = state.selectedFolderIds ? state.selectedFolderIds.size : 0;
    const selChatCount = state.selectedChatIds ? state.selectedChatIds.size : 0;
    if (selFolderCount === 1 && selChatCount === 0) {
      const selectedFolderId = Array.from(state.selectedFolderIds)[0];
      if (selectedFolderId && findFolderById(selectedFolderId)) {
        return { parentId: selectedFolderId, beforeKey: null, atEnd: false };
      }
    }
    if (!wasFiltered) {
      const vp = getViewportTopInsertionPoint();
      if (vp && !vp.parentId) return vp;
    }
    return { parentId: null, beforeKey: null, atEnd: false };
  }

  function expandFolderAndAncestors(folderId) {
    let cur = folderId || null;
    const visited = new Set();
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      state.expandedFolderIds.add(cur);
      const f = findFolderById(cur);
      cur = f ? (f.parentId || null) : null;
    }
  }

  function insertEntryAtViewportTop(type, item, target) {
    const pt = target || getViewportTopInsertionPoint();
    const targetParentId = pt.parentId || null;
    if (type === 'folder') {
      item.parentId = targetParentId;
      state.folders.unshift(item);
    } else {
      item.folderId = targetParentId;
      state.chats.unshift(item);
    }

    const existing = getContainerChildren(targetParentId).filter(
      (e) => !(e.type === type && e.id === item.id)
    );
    const newEntry = { type, id: item.id, item };
    let insertIdx = 0;
    if (pt.atEnd) {
      insertIdx = existing.length;
    } else if (pt.beforeKey) {
      const foundIdx = existing.findIndex((e) => getItemKey(e.type, e.id) === pt.beforeKey);
      insertIdx = foundIdx !== -1 ? foundIdx : 0;
    }

    const nextOrdered = existing.slice(0, insertIdx).concat([newEntry], existing.slice(insertIdx));
    reindexContainer(targetParentId, nextOrdered);

    if (targetParentId) {
      expandFolderAndAncestors(targetParentId);
      const parentFolder = findFolderById(targetParentId);
      if (parentFolder) parentFolder.updatedAt = Date.now();
    }
    return targetParentId;
  }

  function ensureCreatedRowVisible(type, id) {
    if (!chatListEl || !historyPanelScroll || !id) return;
    const rowEl = chatListEl.querySelector(`.chat-item[data-item-type="${type}"][data-item-id="${id}"]`);
    if (!rowEl) return;
    const scrollRect = historyPanelScroll.getBoundingClientRect();
    const visibleTopY = Math.max(scrollRect.top, getHistoryVisibleTopY());
    const visibleBotY = Math.min(scrollRect.bottom, getHistoryVisibleBottomY());
    const rowRect = rowEl.getBoundingClientRect();
    if (rowRect.top < visibleTopY || rowRect.bottom > visibleBotY) {
      historyPanelScroll.scrollTop = Math.max(0, historyPanelScroll.scrollTop + (rowRect.top - visibleTopY) - 8);
    }
  }

  /* =========================================================================
     FULL-SCREEN CHAT HISTORY PANEL: SELECTION & FAB ACTIONS
     ========================================================================= */
  let fabActionsExpanded = false;
  let fabPreviewMode = false;
  let suppressClickUntil = 0;
  const CHAT_DOUBLE_TAP_MS = 280;
  let pendingChatTap = null;

  const NOTE_SWIPE_PENCIL_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M16.5 3.8a2.12 2.12 0 0 1 3 3L8.2 18.1l-4.2 1.2 1.2-4.2L16.5 3.8z"></path>' +
      '<line x1="11.5" y1="19.5" x2="20.5" y2="19.5"></line>' +
    '</svg>';

  function ensureNoteSwipeStyles() {
    if (document.getElementById('historyNoteSwipeStyles')) return;
    const st = document.createElement('style');
    st.id = 'historyNoteSwipeStyles';
    st.textContent = `
      .note-swipe-underlay {
        position: absolute;
        z-index: 1;
        border-radius: 18px;
        overflow: hidden;
        pointer-events: none;
        display: flex;
        align-items: center;
        transition: opacity 0.2s ease;
      }
      .note-swipe-underlay.is-fading {
        opacity: 0 !important;
      }
      .note-swipe-underlay-badge {
        position: absolute;
        top: 0;
        bottom: 0;
        width: 56px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        color: color-mix(in srgb, var(--panel-plaque-bg) 64%, #ffffff);
        will-change: transform, opacity;
        transition: color 0.14s ease;
      }
      .note-swipe-underlay-badge[data-side="left"] {
        left: 0;
        right: auto;
      }
      .note-swipe-underlay-badge[data-side="right"] {
        right: 0;
        left: auto;
      }
      .note-swipe-underlay-badge.is-armed {
        color: color-mix(in srgb, var(--panel-plaque-bg) 48%, #ffffff);
      }
      .note-swipe-underlay-badge svg {
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        stroke: currentColor;
        fill: none;
        stroke-width: 1.55;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .note-swipe-underlay-lbl {
        font-family: var(--font-sans);
        font-size: 9.5px;
        font-weight: 500;
        line-height: 1.02;
        letter-spacing: 0.01em;
        text-align: center;
        color: currentColor;
        white-space: nowrap;
      }
      .chat-item.is-note-swiping {
        z-index: 2;
        will-change: transform;
        transform: translate3d(var(--note-swipe-x, 0px), var(--dnd-shift, 0px), 0);
        transition: background-color 0.14s ease, opacity 0.16s ease, box-shadow 0.14s ease;
      }
      .chat-item.is-note-swipe-armed {
        box-shadow: inset 0 0 0 0.75px rgba(255, 255, 255, 0.18);
      }
      .chat-item.is-note-swipe-commit {
        z-index: 2;
        will-change: transform;
        transform: translate3d(var(--note-swipe-x, 0px), var(--dnd-shift, 0px), 0);
        transition: transform 0.11s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.14s ease;
      }
      .chat-item.is-note-swipe-settling {
        z-index: 2;
        transform: translate3d(0px, var(--dnd-shift, 0px), 0);
        transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.18s ease;
      }
    `;
    document.head.appendChild(st);
  }
  ensureNoteSwipeStyles();

  function clearPendingChatTap() {
    if (pendingChatTap && pendingChatTap.timer) {
      clearTimeout(pendingChatTap.timer);
    }
    pendingChatTap = null;
  }

  let eyedropperActive = false;

  function exitEyedropperMode() {
    if (!eyedropperActive) return;
    eyedropperActive = false;
    if (historyDrawer) {
      historyDrawer.classList.remove('is-eyedropper-mode');
    }
  }

  function enterEyedropperMode() {
    if (state.micState !== 'idle' || getTotalSelectedCount() === 0) return;
    closeSortMenu();
    closeColorMenu();
    closeShareMenu();
    clearPendingChatTap();
    cancelNoteSwipe();
    clearDndPending();
    endDragSelect();
    eyedropperActive = true;
    if (historyDrawer) {
      historyDrawer.classList.add('is-eyedropper-mode');
    }
    showToast('Tap a colored item');
  }

  function isChatPreviewOpen() {
    return Boolean(APP.feed && typeof APP.feed.isPreviewOpen === 'function' && APP.feed.isPreviewOpen());
  }

  function closeChatPreviewIfOpen() {
    if (APP.feed && typeof APP.feed.closePreview === 'function') {
      APP.feed.closePreview();
    }
  }

  function syncHistoryFabMeta() {
    const selected = getSelectedEntriesInOrder();
    const totalSelected = selected.length;
    const allPinned = totalSelected > 0 && selected.every((e) => Boolean(e.item && e.item.pinned));
    if (historyFabPinBtn) {
      historyFabPinBtn.setAttribute('aria-label', allPinned ? 'Unpin selected items' : 'Pin selected items');
      historyFabPinBtn.setAttribute('title', allPinned ? 'Unpin selected' : 'Pin selected');
    }
    if (historyFabRenameBtn) {
      const canRename = canRenameSelected(selected);
      historyFabRenameBtn.disabled = !canRename;
      historyFabRenameBtn.setAttribute('aria-disabled', String(!canRename));
    }
    syncHistoryShareBtn();
    syncHistoryPropsBtn();
  }

  function setDockLayerInteractive(layerEl, active) {
    if (!layerEl) return;
    layerEl.setAttribute('aria-hidden', String(!active));
    layerEl.querySelectorAll('button').forEach((btn) => {
      const visible = Boolean(active && !btn.hidden);
      btn.setAttribute('aria-hidden', String(!visible));
      btn.tabIndex = visible ? 0 : -1;
    });
  }

  function syncHistoryDockState() {
    const isHistoryOpen = Boolean(historyDrawer && historyDrawer.classList.contains('open'));
    const isPreview = Boolean(isHistoryOpen && isChatPreviewOpen());
    const totalSelected = getTotalSelectedCount();
    const isSelecting = Boolean(isHistoryOpen && !isPreview && totalSelected > 0);
    const isSearching = Boolean(isSearchActive() && !isSelecting && !isPreview);
    const isIdle = Boolean(!isSelecting && !isSearching && !isPreview);

    fabPreviewMode = isPreview;
    fabActionsExpanded = isSelecting;

    if ((isSelecting || isSearching || isPreview) && colorMenuOpen) {
      closeColorMenu();
    }

    if (historyBottomDock) {
      historyBottomDock.classList.toggle('is-preview-mode', isPreview);
    }
    if (historyBottomDockBar) {
      historyBottomDockBar.classList.toggle('is-preview-mode', isPreview);
      historyBottomDockBar.classList.toggle('is-selecting', isSelecting);
      historyBottomDockBar.classList.toggle('is-searching', isSearching);
    }

    if (historyFabRenameBtn) historyFabRenameBtn.hidden = false;

    if (historyBottomDockBar) {
      historyBottomDockBar.querySelectorAll('.history-dock-layer.is-idle').forEach((el) => setDockLayerInteractive(el, isIdle));
      historyBottomDockBar.querySelectorAll('.history-dock-layer.is-search').forEach((el) => setDockLayerInteractive(el, isSearching));
      historyBottomDockBar.querySelectorAll('.history-dock-layer.is-selection').forEach((el) => setDockLayerInteractive(el, isSelecting));
    }

    if (historySelCountBadge) {
      historySelCountBadge.hidden = !isSelecting;
      if (isSelecting) {
        const nextTxt = String(totalSelected);
        if (historySelCountBadge.textContent !== nextTxt) {
          historySelCountBadge.textContent = nextTxt;
        }
      }
    }

    if (closeHistoryBtn) {
      const label = isPreview
        ? 'Close chat history'
        : (isSelecting ? 'Clear selection' : (isSearching ? 'Cancel search' : 'Close chat history'));
      closeHistoryBtn.setAttribute('aria-label', label);
      closeHistoryBtn.setAttribute('title', label);
    }

    syncHistoryFabMeta();
  }

  function syncHistoryFabPreviewMode() {
    syncHistoryDockState();
  }

  function setHistoryFabExpanded() {
    syncHistoryDockState();
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('preview:changed', () => {
      if (isChatPreviewOpen()) {
        closeSortMenu();
        closeColorMenu();
        closeShareMenu();
      }
      syncHistoryDockState();
    });
  }

  function activateChat(chatId) {
    if (state.micState !== 'idle') return false;
    const target = findChatById(chatId);
    if (!target) return false;
    if (APP.feed && typeof APP.feed.closePreview === 'function') {
      APP.feed.closePreview();
    }
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    APP.tts.stop();
    APP.chat.abort(false, true);
    if (state.activeChatId && chatFeed) {
      if (APP.feed && typeof APP.feed.saveCurrentScrollPosition === 'function') {
        APP.feed.saveCurrentScrollPosition(true);
      } else {
        recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
      }
    }
    state.activeChatId = target.id;
    saveNavState();
    persistSettings(true);
    APP.feed.render(false, { restoreScroll: true });
    renderChatList();
    return true;
  }

  if (newChatBtn) {
    newChatBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      APP.ui.closePopover();
      APP.ui.setBottomPanel(null);
      state.editingMsgId = null;
      state.editingMsgDraft = '';
      APP.tts.stop();
      APP.chat.abort(false, true);
      if (state.activeChatId && chatFeed) {
        if (APP.feed && typeof APP.feed.saveCurrentScrollPosition === 'function') {
          APP.feed.saveCurrentScrollPosition(true);
        } else {
          recordChatScrollPosition(state.activeChatId, chatFeed.scrollTop, true);
        }
      }
      const existingEmpty = state.chats.find((c) => (typeof getChatTotalMessageCount === 'function' ? getChatTotalMessageCount(c) : c.messages.length) === 0 && !c.folderId);
      if (existingEmpty) {
        state.activeChatId = existingEmpty.id;
      } else {
        const fresh = createNewChatObject({ folderId: null });
        state.chats.unshift(fresh);
        sortChatsPinnedFirst();
        state.activeChatId = fresh.id;
        persistChat(fresh);
      }
      saveNavState();
      persistSettings(true);
      APP.feed.render(false, { restoreScroll: true });
      showToast('New chat opened');
    });
  }

  function buildUniqueFolderName(parentId, baseName = 'New Folder') {
    const used = new Set(
      (state.folders || [])
        .filter((f) => f && (f.parentId || null) === (parentId || null))
        .map((f) => String(f.name || '').trim().toLowerCase())
    );
    if (!used.has(baseName.toLowerCase())) return baseName;
    let n = 2;
    while (used.has(`${baseName} ${n}`.toLowerCase())) n += 1;
    return `${baseName} ${n}`;
  }

  if (historyNewFolderBtn) {
    historyNewFolderBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
      closeSortMenu();
      closeColorMenu();
      closeShareMenu();
      clearPendingChatTap();
      const wasFiltered = isSearchActive() || isColorFilterActive();
      const target = getCreateTargetInsertionPoint(wasFiltered);
      if (isSearchActive()) clearSearchState({ skipRender: true });
      if (isColorFilterActive()) clearColorFilter({ skipRender: true });
      const targetParentId = target.parentId || null;
      const folder = createNewFolderObject({
        name: buildUniqueFolderName(targetParentId, 'New Folder'),
        parentId: targetParentId,
        pinned: false
      });

      insertEntryAtViewportTop('folder', folder, target);
      persistFolders();

      clearAllSelections();
      lastSelectorTap = null;
      state.selectedFolderIds.add(folder.id);

      saveNavState();
      persistSettings(true);
      renderChatList();
      setHistoryFabExpanded(true);
      ensureCreatedRowVisible('folder', folder.id);
      showToast(targetParentId ? 'Folder created inside folder' : 'Folder created');
    });
  }

  if (historyNewChatBtn) {
    historyNewChatBtn.addEventListener('click', () => {
      if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
      closeSortMenu();
      closeColorMenu();
      closeShareMenu();
      clearPendingChatTap();
      const wasFiltered = isSearchActive() || isColorFilterActive();
      const target = getCreateTargetInsertionPoint(wasFiltered);
      if (isSearchActive()) clearSearchState({ skipRender: true });
      if (isColorFilterActive()) clearColorFilter({ skipRender: true });
      const targetParentId = target.parentId || null;

      const fresh = createNewChatObject({
        folderId: targetParentId,
        pinned: false
      });

      insertEntryAtViewportTop('chat', fresh, target);
      persistChat(fresh);
      if (targetParentId) persistFolders();

      clearAllSelections();
      lastSelectorTap = null;
      state.selectedChatIds.add(fresh.id);

      saveNavState();
      persistSettings(true);
      renderChatList();
      setHistoryFabExpanded(true);
      ensureCreatedRowVisible('chat', fresh.id);
      showToast(targetParentId ? 'Chat created in folder' : 'New chat created');
    });
  }

  function openHistory() {
    if (state.micState !== 'idle' || state.micStarting) return;
    APP.ui.closePopover();
    APP.ui.setBottomPanel(null);
    if (APP.drawer && typeof APP.drawer.isOpen === 'function' && APP.drawer.isOpen()) {
      APP.drawer.close();
    }
    if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
    clearWindowSelection();

    if (typeof normalizeFoldersTree === 'function') {
      normalizeFoldersTree();
    }
    clearPendingChatTap();
    lastSelectorTap = null;
    closeSortMenu();
    closeColorMenu();
    closeShareMenu();
    exitEyedropperMode();
    const keepPreviewState = isChatPreviewOpen();
    if (!keepPreviewState) {
      clearAllSelections();
      clearColorFilter({ skipRender: true });
      fabActionsExpanded = false;
    } else {
      syncColorFilterUI();
    }
    syncSearchUI();
    syncHistoryPropsBtn();
    state.renamingChatId = null;

    document.body.classList.add('drawer-open');
    if (historyDrawer) {
      historyDrawer.classList.add('open');
      historyDrawer.setAttribute('aria-hidden', 'false');
    }
    setHistoryFabExpanded(keepPreviewState && fabActionsExpanded && getTotalSelectedCount() > 0, { silent: true });
    syncHistoryFabPreviewMode({ silent: true });

    renderChatList();
    if (keepPreviewState && APP.feed && typeof APP.feed.refreshPreview === 'function') {
      APP.feed.refreshPreview();
    }
    if (historyPanelScroll) {
      void historyPanelScroll.scrollHeight;
    }
  }

  function closeHistory() {
    clearPendingChatTap();
    clearTimeout(activeLocatePulseTimer);
    activeLocatePulseTimer = null;
    lastSelectorTap = null;
    closeSortMenu();
    closeColorMenu();
    closeShareMenu();
    closeChatProps();
    exitEyedropperMode();
    flushFolderAnim(true);
    cancelNoteSwipe();
    cancelDndSession();
    endDragSelect();
    const keepPreviewState = isChatPreviewOpen();
    if (!keepPreviewState) {
      clearAllSelections();
      clearColorFilter({ skipRender: true });
      setHistoryFabExpanded(false, { silent: true });
    }
    state.renamingChatId = null;
    if (historyDrawer) {
      historyDrawer.classList.remove('open');
      historyDrawer.setAttribute('aria-hidden', 'true');
    }
    syncHistoryFabPreviewMode({ silent: true });
    const settingsStillOpen = Boolean(APP.drawer && typeof APP.drawer.isOpen === 'function' && APP.drawer.isOpen());
    if (!settingsStillOpen) {
      document.body.classList.remove('drawer-open');
      if (APP.feed && typeof APP.feed.wakeCompositor === 'function') {
        APP.feed.wakeCompositor();
      }
    }
  }

  if (historyBtn) historyBtn.addEventListener('click', openHistory);
  function clearAllSelectionsUI() {
    lastSelectorTap = null;
    queryAllHistoryRows('.chat-item.selected').forEach((rowEl) => {
      rowEl.classList.remove('selected');
      const checkCol = rowEl.querySelector('.chat-check-col');
      if (checkCol) checkCol.setAttribute('aria-checked', 'false');
    });
    clearAllSelections();
    setHistoryFabExpanded(false);
  }

  if (closeHistoryBtn) {
    closeHistoryBtn.addEventListener('click', () => {
      if (dnd.active || dnd.settling) return;
      closeSortMenu();
      closeColorMenu();
      closeShareMenu();
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeHistory();
        return;
      }
      if (getTotalSelectedCount() > 0) {
        clearAllSelectionsUI();
        return;
      }
      if (isSearchActive()) {
        clearSearchState();
        return;
      }
      closeHistory();
    });
  }

  function applyItemSelection(type, id, shouldSelect) {
    if (!id) return;
    const set = type === 'folder' ? state.selectedFolderIds : state.selectedChatIds;
    const already = set.has(id);
    if (already !== shouldSelect) {
      if (shouldSelect) set.add(id);
      else set.delete(id);

      queryAllHistoryRows(`.chat-item[data-item-type="${type}"][data-item-id="${id}"]`).forEach((rowEl) => {
        rowEl.classList.toggle('selected', shouldSelect);
        const checkCol = rowEl.querySelector('.chat-check-col');
        if (checkCol) checkCol.setAttribute('aria-checked', String(shouldSelect));
      });
    }

    setHistoryFabExpanded(getTotalSelectedCount() > 0);
  }

  function applySelectionSetsToDom(chatIds, folderIds, expandFab, opts = {}) {
    const nextChats = new Set(chatIds || []);
    const nextFolders = new Set(folderIds || []);
    state.selectedChatIds.clear();
    nextChats.forEach((cid) => state.selectedChatIds.add(cid));
    state.selectedFolderIds.clear();
    nextFolders.forEach((fid) => state.selectedFolderIds.add(fid));

    queryAllHistoryRows('.chat-item').forEach((rowEl) => {
      const rType = rowEl.dataset.itemType || 'chat';
      const rId = rowEl.dataset.itemId || rowEl.dataset.chatId;
      const isSel = rType === 'folder' ? state.selectedFolderIds.has(rId) : state.selectedChatIds.has(rId);
      rowEl.classList.toggle('selected', isSel);
      const checkCol = rowEl.querySelector('.chat-check-col');
      if (checkCol) checkCol.setAttribute('aria-checked', String(isSel));
    });

    setHistoryFabExpanded(Boolean(expandFab && getTotalSelectedCount() > 0), opts);
  }

  function clearFolderSubtreeSelections(folderId) {
    if (!folderId) return false;
    const descFolders = getFolderDescendantIds(folderId);
    let changed = false;

    descFolders.forEach((fid) => {
      if (fid !== folderId && state.selectedFolderIds.delete(fid)) {
        changed = true;
      }
    });

    (state.chats || []).forEach((c) => {
      if (c && c.folderId && descFolders.has(c.folderId)) {
        if (state.selectedChatIds.delete(c.id)) {
          changed = true;
        }
      }
    });

    if (changed) {
      lastSelectorTap = null;
      queryAllHistoryRows('.chat-item.selected').forEach((rowEl) => {
        const rType = rowEl.dataset.itemType || 'chat';
        const rId = rowEl.dataset.itemId || rowEl.dataset.chatId;
        if (!isItemSelected(rType, rId)) {
          rowEl.classList.remove('selected');
          const checkCol = rowEl.querySelector('.chat-check-col');
          if (checkCol) checkCol.setAttribute('aria-checked', 'false');
        }
      });
      setHistoryFabExpanded(getTotalSelectedCount() > 0);
    }
    return changed;
  }

  function openChatFromHistoryTap(chatId) {
    if (state.micState !== 'idle' || dnd.active || dnd.settling || eyedropperActive) return;
    if (!historyDrawer || !historyDrawer.classList.contains('open')) return;
    const bodySearchQuery = (isSearchActive() && !searchTitlesOnly) ? searchQuery.trim() : '';
    if (chatId === state.activeChatId) {
      closeChatPreviewIfOpen();
      closeHistory();
      if (bodySearchQuery && APP.feed && typeof APP.feed.openSearch === 'function') {
        APP.feed.openSearch(bodySearchQuery);
      }
      return;
    }
    if (activateChat(chatId)) {
      closeHistory();
      if (bodySearchQuery && APP.feed && typeof APP.feed.openSearch === 'function') {
        APP.feed.openSearch(bodySearchQuery);
      }
    }
  }

  if (historyFindActiveBtn) {
    historyFindActiveBtn.addEventListener('click', () => {
      closeSortMenu();
      closeColorMenu();
      closeShareMenu();
      locateActiveChat();
    });
  }

  if (historyColorFilterBtn) {
    historyColorFilterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (colorMenuOpen) closeColorMenu();
      else openColorMenu();
    });
  }

  if (historyColorBackdrop) {
    historyColorBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeColorMenu();
    });
  }

  if (historyColorFilterGrid) {
    historyColorFilterGrid.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.history-color-dot-btn') : null;
      if (!btn || !historyColorFilterGrid.contains(btn)) return;
      e.stopPropagation();
      const rawHex = btn.dataset.colorFilter || '';
      const norm = normalizeHistoryColorHex(rawHex);
      applyColorFilter(norm && norm === colorFilter ? '' : rawHex);
    });
  }

  if (historyColorFilterNoneBtn) {
    historyColorFilterNoneBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      applyColorFilter('');
    });
  }

  async function openHistorySearchModal() {
    if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
    closeSortMenu();
    closeColorMenu();
    closeShareMenu();
    clearPendingChatTap();
    if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

    const result = await APP.modal.openTextEditor({
      fieldType: 'chatSearch',
      title: 'Find Chats',
      value: searchQuery,
      placeholder: 'Search chats...',
      saveLabel: 'Find',
      multiline: false,
      confirmSave: true,
      confirmWhenValid: true,
      allowEmpty: false,
      trim: true,
      enterKeyHint: 'search'
    });

    if (result === null) {
      return;
    }

    const nextQuery = String(result || '').trim();
    if (!nextQuery) {
      clearSearchState();
      return;
    }

    if (isColorFilterActive()) {
      clearColorFilter({ skipRender: true });
    }
    searchQuery = nextQuery;
    searchCollapsedFolderIds.clear();
    runArchiveSearchForActiveQuery();
    syncSearchUI();
    renderChatList();
    if (historyPanelScroll) historyPanelScroll.scrollTop = 0;
  }

  if (historySearchBtn) {
    historySearchBtn.addEventListener('click', openHistorySearchModal);
  }

  if (historySearchEditBtn) {
    historySearchEditBtn.addEventListener('click', openHistorySearchModal);
  }

  if (historySearchTitlesToggle) {
    historySearchTitlesToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
      clearPendingChatTap();
      searchTitlesOnly = !searchTitlesOnly;
      searchCollapsedFolderIds.clear();
      runArchiveSearchForActiveQuery();
      syncSearchUI();
      if (isSearchActive()) {
        renderChatList();
        if (historyPanelScroll) historyPanelScroll.scrollTop = 0;
      }
    });
  }

  syncSearchUI();
  syncColorFilterUI();

  /* =========================================================================
     SORT SELECTED ITEMS DROPDOWN & ENGINE (FOLDERS ALWAYS ON TOP)
     ========================================================================= */
  let sortMenuOpen = false;
  const historyNameCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
    : null;

  function compareHistoryNames(aName, bName) {
    const a = String(aName || '').trim();
    const b = String(bName || '').trim();
    if (historyNameCollator) return historyNameCollator.compare(a, b);
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  }

  const HISTORY_MONTH_MAP = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11
  };

  const HISTORY_WEEKDAY_MAP = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6
  };

  function isSameLocalCalendarDay(msA, msB) {
    if (!(msA > 0) || !(msB > 0)) return false;
    const da = new Date(msA);
    const db = new Date(msB);
    return (
      da.getFullYear() === db.getFullYear() &&
      da.getMonth() === db.getMonth() &&
      da.getDate() === db.getDate()
    );
  }

  function pickBetterDateInfo(a, b) {
    const aOk = Boolean(a && Number.isFinite(a.ms) && a.ms > 0);
    const bOk = Boolean(b && Number.isFinite(b.ms) && b.ms > 0);
    if (!aOk && !bOk) return { ms: 0, hasTime: false };
    if (!aOk) return b;
    if (!bOk) return a;
    if (isSameLocalCalendarDay(a.ms, b.ms)) {
      if (a.hasTime !== b.hasTime) return a.hasTime ? a : b;
      return b.ms > a.ms ? b : a;
    }
    return b.ms > a.ms ? b : a;
  }

  function extractEpochFromId(idStr) {
    if (typeof idStr !== 'string' || !idStr) return 0;
    const m = idStr.match(/(?:^|[-_])(1\d{12})(?:[-_]|$)/);
    if (!m) return 0;
    const ms = Number(m[1]);
    return (Number.isFinite(ms) && ms >= 1420070400000 && ms <= 4102444800000) ? ms : 0;
  }

  function parseTimeParts(rawStr) {
    if (typeof rawStr !== 'string') return null;
    const m = rawStr.match(/(?:^|[^\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?(?![a-z\d])/i);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2]);
    const sec = m[3] !== undefined ? Number(m[3]) : 0;
    const mer = m[4] ? m[4].toLowerCase() : '';
    if (mer) {
      if (h < 1 || h > 12) return null;
      if (mer === 'pm' && h < 12) h += 12;
      if (mer === 'am' && h === 12) h = 0;
    } else if (h < 0 || h > 23) {
      return null;
    }
    if (min < 0 || min > 59 || sec < 0 || sec > 59) return null;
    const tokenStart = m.index + (m[0].length - m[0].trimStart().length);
    const matchedLen = m[0].length;
    const stripped = `${rawStr.slice(0, m.index)} ${rawStr.slice(m.index + matchedLen)}`;
    return { h, min, sec, stripped, tokenStart };
  }

  function parseHistoryDateInfo(raw, nowMs) {
    if (raw === null || raw === undefined || raw === '') return { ms: 0, hasTime: false };
    const refNow = (typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0) ? nowMs : Date.now();

    if (raw instanceof Date) {
      const t = raw.getTime();
      return Number.isFinite(t) && t > 0 ? { ms: t, hasTime: true } : { ms: 0, hasTime: false };
    }
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw) || raw <= 0) return { ms: 0, hasTime: false };
      if (raw >= 1e11) return { ms: raw, hasTime: true };
      if (raw >= 1e9) return { ms: raw * 1000, hasTime: true };
      return { ms: 0, hasTime: false };
    }
    if (typeof raw !== 'string') return { ms: 0, hasTime: false };

    const s = raw.trim();
    if (!s) return { ms: 0, hasTime: false };

    if (/^\d{10,13}$/.test(s)) {
      const num = Number(s);
      if (Number.isFinite(num) && num > 0) {
        return { ms: s.length <= 10 ? num * 1000 : num, hasTime: true };
      }
    }

    // ISO-8601 date / datetime
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i);
    if (isoMatch) {
      if (isoMatch[7]) {
        const parsedIso = Date.parse(s);
        return Number.isFinite(parsedIso) && parsedIso > 0
          ? { ms: parsedIso, hasTime: true }
          : { ms: 0, hasTime: false };
      }
      const yr = Number(isoMatch[1]);
      const mo = Number(isoMatch[2]) - 1;
      const dy = Number(isoMatch[3]);
      const hasT = isoMatch[4] !== undefined;
      const hh = hasT ? Number(isoMatch[4]) : 0;
      const mm = hasT ? Number(isoMatch[5]) : 0;
      const ss = isoMatch[6] !== undefined ? Number(isoMatch[6]) : 0;
      const dt = new Date(yr, mo, dy, hh, mm, ss, 0);
      const t = dt.getTime();
      return Number.isFinite(t) && t > 0 ? { ms: t, hasTime: hasT } : { ms: 0, hasTime: false };
    }

    const nowDate = new Date(refNow);
    const todayYear = nowDate.getFullYear();
    const todayMonth = nowDate.getMonth();
    const todayDay = nowDate.getDate();
    const lower = s.toLowerCase();

    // Relative "just now" / "X ago"
    if (/^(?:just\s+now|now)$/i.test(lower)) {
      return { ms: refNow, hasTime: true };
    }
    const agoMatch = lower.match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)\.?\s*ago$/i);
    if (agoMatch) {
      const n = Number(agoMatch[1]);
      const u = agoMatch[2];
      if (Number.isFinite(n) && n >= 0) {
        if (/^(?:s|sec)/.test(u)) return { ms: refNow - n * 1000, hasTime: true };
        if (/^(?:m|min)/.test(u)) return { ms: refNow - n * 60000, hasTime: true };
        if (/^(?:h|hr)/.test(u)) return { ms: refNow - n * 3600000, hasTime: true };
        if (/^(?:d|day)/.test(u)) {
          return { ms: new Date(todayYear, todayMonth, todayDay - n, 0, 0, 0, 0).getTime(), hasTime: false };
        }
        if (/^(?:w|wk)/.test(u)) {
          return { ms: new Date(todayYear, todayMonth, todayDay - n * 7, 0, 0, 0, 0).getTime(), hasTime: false };
        }
      }
    }

    const timeInfo = parseTimeParts(s);
    const hasTime = Boolean(timeInfo);
    const hh = timeInfo ? timeInfo.h : 0;
    const mm = timeInfo ? timeInfo.min : 0;
    const ss = timeInfo ? timeInfo.sec : 0;
    const datePartRaw = (timeInfo ? timeInfo.stripped : s)
      .replace(/[·•|@—–]/g, ' ')
      .replace(/\bat\b/gi, ' ')
      .replace(/[,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!datePartRaw) {
      if (hasTime) {
        const dt = new Date(todayYear, todayMonth, todayDay, hh, mm, ss, 0);
        return { ms: dt.getTime(), hasTime: true };
      }
      return { ms: 0, hasTime: false };
    }

    const dateLower = datePartRaw.toLowerCase();

    // Relative calendar day keywords
    if (/\bday\s+before\s+yesterday\b/i.test(dateLower)) {
      return { ms: new Date(todayYear, todayMonth, todayDay - 2, hh, mm, ss, 0).getTime(), hasTime };
    }
    if (/\byesterday\b/i.test(dateLower)) {
      return { ms: new Date(todayYear, todayMonth, todayDay - 1, hh, mm, ss, 0).getTime(), hasTime };
    }
    if (/\btoday\b/i.test(dateLower)) {
      return { ms: new Date(todayYear, todayMonth, todayDay, hh, mm, ss, 0).getTime(), hasTime };
    }
    if (/\btomorrow\b/i.test(dateLower)) {
      return { ms: new Date(todayYear, todayMonth, todayDay + 1, hh, mm, ss, 0).getTime(), hasTime };
    }

    // Month-name formats: "Dec 9, 2026", "Dec 9", "9 Dec 2026", "9 Dec" (optionally prefixed by weekday)
    const tokens = dateLower.split(/\s+/).filter(Boolean);
    let monthIdx = -1;
    let monthTokPos = -1;
    for (let i = 0; i < tokens.length; i++) {
      const cleanTok = tokens[i].replace(/\.+$/, '');
      if (Object.prototype.hasOwnProperty.call(HISTORY_MONTH_MAP, cleanTok)) {
        monthIdx = HISTORY_MONTH_MAP[cleanTok];
        monthTokPos = i;
        break;
      }
    }
    if (monthIdx !== -1) {
      const numTokens = [];
      for (let i = 0; i < tokens.length; i++) {
        if (i === monthTokPos) continue;
        const dm = tokens[i].match(/^(\d{1,4})(?:st|nd|rd|th)?$/i);
        if (dm) numTokens.push(Number(dm[1]));
      }
      if (numTokens.length >= 1) {
        let dayNum = -1;
        let yearNum = -1;
        for (let i = 0; i < numTokens.length; i++) {
          const val = numTokens[i];
          if (val >= 1000 && val <= 2999 && yearNum === -1) {
            yearNum = val;
          } else if (val >= 1 && val <= 31 && dayNum === -1) {
            dayNum = val;
          }
        }
        if (dayNum >= 1 && dayNum <= 31) {
          let resolvedYear = yearNum !== -1 ? yearNum : todayYear;
          let dt = new Date(resolvedYear, monthIdx, dayNum, hh, mm, ss, 0);
          if (yearNum === -1 && dt.getTime() > refNow + 86400000) {
            resolvedYear = todayYear - 1;
            dt = new Date(resolvedYear, monthIdx, dayNum, hh, mm, ss, 0);
          }
          const t = dt.getTime();
          if (Number.isFinite(t) && t > 0) {
            return { ms: t, hasTime };
          }
        }
      }
    }

    // Numeric slash / dot / dash dates
    const numDateMatch = datePartRaw.match(/(\d{1,4})([/.\-])(\d{1,2})\2(\d{2,4})/);
    if (numDateMatch) {
      const p1 = Number(numDateMatch[1]);
      const sep = numDateMatch[2];
      const p2 = Number(numDateMatch[3]);
      const p3 = Number(numDateMatch[4]);
      let yr = 0;
      let mo = 0;
      let dy = 0;
      if (p1 >= 1000) {
        yr = p1;
        mo = p2 - 1;
        dy = p3;
      } else {
        yr = p3 < 100 ? (2000 + p3) : p3;
        if (sep === '.') {
          if (p2 > 12 && p1 <= 12) {
            mo = p1 - 1;
            dy = p2;
          } else {
            dy = p1;
            mo = p2 - 1;
          }
        } else {
          if (p1 > 12 && p2 <= 12) {
            dy = p1;
            mo = p2 - 1;
          } else {
            mo = p1 - 1;
            dy = p2;
          }
        }
      }
      if (yr >= 1970 && yr <= 2999 && mo >= 0 && mo <= 11 && dy >= 1 && dy <= 31) {
        const dt = new Date(yr, mo, dy, hh, mm, ss, 0);
        const t = dt.getTime();
        if (Number.isFinite(t) && t > 0) {
          return { ms: t, hasTime };
        }
      }
    }

    // Bare weekday names (e.g. "Mon", "Tuesday, 2:15 PM")
    for (let i = 0; i < tokens.length; i++) {
      const cleanTok = tokens[i].replace(/\.+$/, '');
      if (Object.prototype.hasOwnProperty.call(HISTORY_WEEKDAY_MAP, cleanTok)) {
        const targetDow = HISTORY_WEEKDAY_MAP[cleanTok];
        const todayDow = nowDate.getDay();
        let diffDays = (todayDow - targetDow + 7) % 7;
        let dt = new Date(todayYear, todayMonth, todayDay - diffDays, hh, mm, ss, 0);
        if (diffDays === 0 && hasTime && dt.getTime() > refNow + 300000) {
          dt = new Date(todayYear, todayMonth, todayDay - 7, hh, mm, ss, 0);
        }
        const t = dt.getTime();
        if (Number.isFinite(t) && t > 0) {
          return { ms: t, hasTime };
        }
        break;
      }
    }

    const fallbackParsed = Date.parse(s);
    if (Number.isFinite(fallbackParsed) && fallbackParsed > 0) {
      return { ms: fallbackParsed, hasTime };
    }
    return { ms: 0, hasTime: false };
  }

  function combineDayAndTimeInfo(dayInfo, timeStr, nowMs) {
    const parsedTime = parseTimeParts(timeStr);
    if (!parsedTime) return parseHistoryDateInfo(timeStr, nowMs);
    const cleanedRest = parsedTime.stripped
      .replace(/[·•|@—–,]/g, ' ')
      .replace(/\bat\b/gi, ' ')
      .trim();
    if (cleanedRest) {
      return parseHistoryDateInfo(timeStr, nowMs);
    }
    if (dayInfo && dayInfo.ms > 0) {
      const base = new Date(dayInfo.ms);
      const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), parsedTime.h, parsedTime.min, parsedTime.sec, 0);
      const t = dt.getTime();
      if (Number.isFinite(t) && t > 0) {
        return { ms: t, hasTime: true };
      }
    }
    return parseHistoryDateInfo(timeStr, nowMs);
  }

  function getChatLastUpdateMs(chat, nowMs) {
    if (!chat) return 0;
    const refNow = (typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0) ? nowMs : Date.now();

    let labelInfo = parseHistoryDateInfo(chat.date, refNow);
    if (typeof formatChatDateLabel === 'function') {
      labelInfo = pickBetterDateInfo(labelInfo, parseHistoryDateInfo(formatChatDateLabel(chat), refNow));
    }

    let bestExplicit = { ms: 0, hasTime: false };
    const chatUpdFields = [chat.updatedAt, chat.lastUpdated, chat.modifiedAt, chat.lastModified, chat.lastMessageAt];
    for (let i = 0; i < chatUpdFields.length; i++) {
      bestExplicit = pickBetterDateInfo(bestExplicit, parseHistoryDateInfo(chatUpdFields[i], refNow));
    }

    if (Array.isArray(chat.messages)) {
      for (let i = 0; i < chat.messages.length; i++) {
        const m = chat.messages[i];
        if (!m || typeof m !== 'object') continue;
        let msgInfo = { ms: 0, hasTime: false };
        const msgFields = [m.updatedAt, m.editedAt, m.modifiedAt, m.createdAt, m.timestamp, m.ts, m.date];
        for (let j = 0; j < msgFields.length; j++) {
          msgInfo = pickBetterDateInfo(msgInfo, parseHistoryDateInfo(msgFields[j], refNow));
        }
        if (m.time !== undefined && m.time !== null && m.time !== '') {
          const dayAnchor = msgInfo.ms > 0 ? msgInfo : labelInfo;
          msgInfo = pickBetterDateInfo(msgInfo, combineDayAndTimeInfo(dayAnchor, String(m.time), refNow));
        }
        bestExplicit = pickBetterDateInfo(bestExplicit, msgInfo);
      }
    }

    if (bestExplicit.ms > 0) {
      if (!bestExplicit.hasTime && labelInfo.ms > 0 && labelInfo.hasTime && isSameLocalCalendarDay(bestExplicit.ms, labelInfo.ms)) {
        return labelInfo.ms;
      }
      return bestExplicit.ms;
    }

    let createdInfo = { ms: 0, hasTime: false };
    const chatCreateFields = [chat.createdAt, chat.timestamp, chat.ts];
    for (let i = 0; i < chatCreateFields.length; i++) {
      createdInfo = pickBetterDateInfo(createdInfo, parseHistoryDateInfo(chatCreateFields[i], refNow));
    }

    const combinedFallback = pickBetterDateInfo(createdInfo, labelInfo);
    if (combinedFallback.ms > 0) return combinedFallback.ms;

    // Last-resort fallback: epoch timestamp embedded in message IDs or chat ID
    let idBest = 0;
    if (Array.isArray(chat.messages)) {
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        const m = chat.messages[i];
        const ms = m ? extractEpochFromId(m.id) : 0;
        if (ms > idBest) idBest = ms;
      }
    }
    const chatIdMs = extractEpochFromId(chat.id);
    if (chatIdMs > idBest) idBest = chatIdMs;
    return idBest;
  }

  function getFolderLastUpdateMs(folderId, nowMs, cache, getChatMsFn) {
    if (cache && cache.has(folderId)) return cache.get(folderId);
    const refNow = (typeof nowMs === 'number' && Number.isFinite(nowMs) && nowMs > 0) ? nowMs : Date.now();
    const descIds = getFolderDescendantIds(folderId);
    let latestChatMs = 0;
    (state.chats || []).forEach((c) => {
      if (!c || !c.folderId || !descIds.has(c.folderId)) return;
      const ms = getChatMsFn ? getChatMsFn(c) : getChatLastUpdateMs(c, refNow);
      if (ms > latestChatMs) latestChatMs = ms;
    });

    let fallbackMs = 0;
    if (latestChatMs <= 0) {
      descIds.forEach((fid) => {
        const folder = findFolderById(fid);
        if (!folder) return;
        let fInfo = { ms: 0, hasTime: false };
        const fields = [folder.updatedAt, folder.modifiedAt, folder.createdAt, folder.date];
        for (let i = 0; i < fields.length; i++) {
          fInfo = pickBetterDateInfo(fInfo, parseHistoryDateInfo(fields[i], refNow));
        }
        const fMs = fInfo.ms > 0 ? fInfo.ms : extractEpochFromId(folder.id);
        if (fMs > fallbackMs) fallbackMs = fMs;
      });
    }

    const effectiveMs = latestChatMs > 0 ? latestChatMs : fallbackMs;
    if (cache) cache.set(folderId, effectiveMs);
    return effectiveMs;
  }

  function closeSortMenu() {
    if (!sortMenuOpen && (!historySortMenu || !historySortMenu.classList.contains('open'))) return;
    sortMenuOpen = false;
    if (historySortBtn) {
      historySortBtn.classList.remove('open');
      historySortBtn.setAttribute('aria-expanded', 'false');
    }
    if (historySortBackdrop) {
      historySortBackdrop.classList.remove('visible');
      historySortBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (historySortMenu) {
      historySortMenu.classList.remove('open');
      historySortMenu.setAttribute('aria-hidden', 'true');
    }
  }

  function openSortMenu() {
    if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
    if (!historyDrawer || !historyDrawer.classList.contains('open')) return;
    if (!historySortMenu || !historySortBtn) return;

    closeColorMenu();
    closeShareMenu();
    clearPendingChatTap();
    exitEyedropperMode();
    if (isChatPreviewOpen()) closeChatPreviewIfOpen();

    const drawerRect = historyDrawer.getBoundingClientRect();
    const btnRect = historySortBtn.getBoundingClientRect();
    if (drawerRect.width > 0 && btnRect.height > 0) {
      const topPx = Math.max(8, Math.round(btnRect.bottom - drawerRect.top + 6));
      const rightPx = Math.max(12, Math.round(drawerRect.right - btnRect.right));
      historySortMenu.style.bottom = 'auto';
      historySortMenu.style.top = `${topPx}px`;
      historySortMenu.style.right = `${rightPx}px`;
    }

    sortMenuOpen = true;
    historySortBtn.classList.add('open');
    historySortBtn.setAttribute('aria-expanded', 'true');
    if (historySortBackdrop) {
      historySortBackdrop.classList.add('visible');
      historySortBackdrop.setAttribute('aria-hidden', 'false');
    }
    historySortMenu.classList.add('open');
    historySortMenu.setAttribute('aria-hidden', 'false');
  }

  function sortSelectedItems(mode) {
    closeSortMenu();
    if (state.micState !== 'idle' || dnd.active || dnd.settling) return;
    clearPendingChatTap();

    const totalSelected = getTotalSelectedCount();
    if (totalSelected === 0) {
      showToast('Select items to sort');
      return;
    }

    const selectedEntries = getSelectedEntriesInOrder();
    if (selectedEntries.length < 2) {
      showToast('Select at least 2 items');
      return;
    }

    const parentIds = new Set();
    selectedEntries.forEach((entry) => {
      const pid = (entry.type === 'folder' ? entry.item.parentId : entry.item.folderId) || null;
      parentIds.add(pid);
    });

    const nowMs = Date.now();
    const folderDateCache = mode === 'date' ? new Map() : null;
    const chatDateCache = mode === 'date' ? new Map() : null;
    const getCachedChatMs = (chat) => {
      if (!chat) return 0;
      if (chatDateCache.has(chat.id)) return chatDateCache.get(chat.id);
      const ms = getChatLastUpdateMs(chat, nowMs);
      chatDateCache.set(chat.id, ms);
      return ms;
    };

    const compareFoldersForward = (a, b) => {
      if (mode === 'date') {
        const da = getFolderLastUpdateMs(a.id, nowMs, folderDateCache, getCachedChatMs);
        const db = getFolderLastUpdateMs(b.id, nowMs, folderDateCache, getCachedChatMs);
        if (db !== da) return db - da;
      }
      const cmp = compareHistoryNames(a.item && a.item.name, b.item && b.item.name);
      if (cmp !== 0) return cmp;
      return String(a.id).localeCompare(String(b.id));
    };

    const compareChatsForward = (a, b) => {
      if (mode === 'date') {
        const da = getCachedChatMs(a.item);
        const db = getCachedChatMs(b.item);
        if (db !== da) return db - da;
      }
      const cmp = compareHistoryNames(a.item && a.item.title, b.item && b.item.title);
      if (cmp !== 0) return cmp;
      return String(a.id).localeCompare(String(b.id));
    };

    const planPartitionSort = (partition, reverse) => {
      const selIndices = [];
      const selFolders = [];
      const selChats = [];
      for (let i = 0; i < partition.length; i++) {
        const entry = partition[i];
        if (isItemSelected(entry.type, entry.id)) {
          selIndices.push(i);
          if (entry.type === 'folder') selFolders.push(entry);
          else selChats.push(entry);
        }
      }
      if (selIndices.length < 2) {
        return { list: partition, eligible: false, changed: false };
      }

      selFolders.sort((a, b) => (reverse ? compareFoldersForward(b, a) : compareFoldersForward(a, b)));
      selChats.sort((a, b) => (reverse ? compareChatsForward(b, a) : compareChatsForward(a, b)));

      // Folders ALWAYS stay on top of chats in every sort mode and direction
      const sortedSelected = selFolders.concat(selChats);
      const next = partition.slice();
      let changed = false;
      for (let k = 0; k < selIndices.length; k++) {
        const slot = selIndices[k];
        if (next[slot] !== sortedSelected[k]) changed = true;
        next[slot] = sortedSelected[k];
      }
      return { list: next, eligible: true, changed };
    };

    const containerGroups = [];
    parentIds.forEach((pid) => {
      const children = getContainerChildren(pid);
      containerGroups.push({
        pid,
        pinnedPart: children.filter((e) => Boolean(e.item && e.item.pinned)),
        unpinnedPart: children.filter((e) => !e.item || !e.item.pinned)
      });
    });

    const buildPlans = (reverse) => {
      let eligible = 0;
      let changed = false;
      const plans = containerGroups.map((grp) => {
        const pinnedRes = planPartitionSort(grp.pinnedPart, reverse);
        const unpinnedRes = planPartitionSort(grp.unpinnedPart, reverse);
        if (pinnedRes.eligible) eligible += 1;
        if (unpinnedRes.eligible) eligible += 1;
        if (pinnedRes.changed || unpinnedRes.changed) changed = true;
        return { pid: grp.pid, pinnedRes, unpinnedRes };
      });
      return { eligible, changed, plans };
    };

    const forwardRun = buildPlans(false);
    if (forwardRun.eligible === 0) {
      showToast('Select 2+ items in same group');
      return;
    }

    // If the forward sort matches current order 1-to-1, automatically apply reverse sort
    const useReverse = !forwardRun.changed;
    const chosenRun = useReverse ? buildPlans(true) : forwardRun;

    if (chosenRun.changed) {
      chosenRun.plans.forEach(({ pid, pinnedRes, unpinnedRes }) => {
        if (pinnedRes.changed || unpinnedRes.changed) {
          reindexContainer(pid, pinnedRes.list.concat(unpinnedRes.list));
        }
      });
      saveNavState();
      persistSettings(true);
      renderChatList();
    }

    if (mode === 'date') {
      showToast(useReverse ? 'Sorted: Oldest first' : 'Sorted: Newest first');
    } else {
      showToast(useReverse ? 'Sorted Z–A' : 'Sorted A–Z');
    }
  }

  if (historySortBtn) {
    historySortBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (sortMenuOpen) closeSortMenu();
      else openSortMenu();
    });
  }

  if (historySortBackdrop) {
    historySortBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeSortMenu();
    });
  }

  if (historySortAzBtn) {
    historySortAzBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sortSelectedItems('az');
    });
  }

  if (historySortDateBtn) {
    historySortDateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sortSelectedItems('date');
    });
  }

  /* =========================================================================
     SHARE SELECTED CHATS DROPDOWN & EXPORT (APPLE NOTES / .TXT / CLIPBOARD)
     ========================================================================= */
  function canShareSelectedChats() {
    const folderCount = state.selectedFolderIds ? state.selectedFolderIds.size : 0;
    const chatCount = state.selectedChatIds ? state.selectedChatIds.size : 0;
    return chatCount > 0 && folderCount === 0;
  }

  function closeShareMenu() {
    if (!shareMenuOpen && (!historyShareMenu || !historyShareMenu.classList.contains('open'))) return;
    shareMenuOpen = false;
    if (historyShareBtn) {
      historyShareBtn.classList.remove('open');
      historyShareBtn.setAttribute('aria-expanded', 'false');
    }
    if (historyShareBackdrop) {
      historyShareBackdrop.classList.remove('visible');
      historyShareBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (historyShareMenu) {
      historyShareMenu.classList.remove('open');
      historyShareMenu.setAttribute('aria-hidden', 'true');
    }
  }

  function syncHistoryShareBtn() {
    const eligible = canShareSelectedChats();
    if (historyShareBtn) {
      historyShareBtn.disabled = !eligible;
      historyShareBtn.setAttribute('aria-disabled', String(!eligible));
    }
    if (!eligible && shareMenuOpen) {
      closeShareMenu();
    }
  }

  function openShareMenu() {
    if (!canShareSelectedChats() || state.micState !== 'idle' || dnd.active || dnd.settling) return;
    if (!historyDrawer || !historyDrawer.classList.contains('open')) return;
    if (!historyShareMenu || !historyShareBtn) return;

    closeSortMenu();
    closeColorMenu();
    clearPendingChatTap();
    exitEyedropperMode();
    if (isChatPreviewOpen()) closeChatPreviewIfOpen();

    const drawerRect = historyDrawer.getBoundingClientRect();
    const btnRect = historyShareBtn.getBoundingClientRect();
    if (drawerRect.width > 0 && btnRect.height > 0) {
      const menuW = Math.max(historyShareMenu.offsetWidth || 188, 188);
      const topPx = Math.max(8, Math.round(btnRect.bottom - drawerRect.top + 6));
      const rawRight = Math.round(drawerRect.right - btnRect.right);
      const maxRight = Math.max(12, Math.round(drawerRect.width - menuW - 12));
      const rightPx = Math.max(12, Math.min(rawRight, maxRight));
      historyShareMenu.style.top = `${topPx}px`;
      historyShareMenu.style.right = `${rightPx}px`;
    }

    shareMenuOpen = true;
    historyShareBtn.classList.add('open');
    historyShareBtn.setAttribute('aria-expanded', 'true');
    if (historyShareBackdrop) {
      historyShareBackdrop.classList.add('visible');
      historyShareBackdrop.setAttribute('aria-hidden', 'false');
    }
    historyShareMenu.classList.add('open');
    historyShareMenu.setAttribute('aria-hidden', 'false');
  }

  function getSelectedChatsForShare() {
    if (!canShareSelectedChats()) return [];
    return getSelectedEntriesInOrder()
      .filter((e) => e && e.type === 'chat' && e.item)
      .map((e) => e.item);
  }

  function getExportMessageText(msg) {
    if (!msg || typeof msg !== 'object') return '';
    let raw = '';
    if (msg.role === 'assistant' && msg.kind !== 'note') {
      raw = (typeof msg.plainText === 'string' && msg.plainText)
        ? msg.plainText
        : (typeof msg.text === 'string' ? msg.text : '');
      if (raw && typeof stripTtsTagsOutsideCode === 'function') {
        raw = stripTtsTagsOutsideCode(raw, false);
      }
    } else {
      raw = (typeof msg.text === 'string' && msg.text)
        ? msg.text
        : (typeof msg.plainText === 'string' ? msg.plainText : '');
    }
    return String(raw || '').replace(/\r\n?/g, '\n').trim();
  }

  function getExportAttachmentLines(msg) {
    const lines = [];
    if (Array.isArray(msg.attachments)) {
      for (let i = 0; i < msg.attachments.length; i++) {
        const att = msg.attachments[i];
        if (!att) continue;
        const name = (typeof att.name === 'string' && att.name.trim()) ? att.name.trim() : 'file';
        lines.push(`[Attachment: ${name}]`);
      }
    }
    if (Array.isArray(msg.images)) {
      for (let i = 0; i < msg.images.length; i++) {
        const img = msg.images[i];
        if (!img) continue;
        const alt = (typeof img.alt === 'string' && img.alt.trim()) ? img.alt.trim() : `Image ${i + 1}`;
        lines.push(`[Attachment: ${alt}]`);
      }
    }
    return lines;
  }

  function formatSingleChatText(chat, opts = {}) {
    const title = (chat && typeof chat.title === 'string' && chat.title.trim()) ? chat.title.trim() : 'Untitled Chat';
    const msgs = Array.isArray(opts && opts.messagesOverride)
      ? opts.messagesOverride
      : (Array.isArray(chat && chat.messages) ? chat.messages : []);
    const blocks = [];

    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (!m) continue;
      const isNote = m.kind === 'note';
      const speaker = isNote
        ? 'Note'
        : (m.role === 'assistant'
          ? ((typeof m.personaName === 'string' && m.personaName.trim()) ? m.personaName.trim() : 'Assistant')
          : 'User');
      const body = getExportMessageText(m);
      const attLines = getExportAttachmentLines(m);
      const parts = [];
      if (body) parts.push(body);
      if (attLines.length > 0) parts.push(attLines.join('\n'));
      if (parts.length === 0) continue;
      blocks.push(`${speaker}:\n${parts.join('\n')}`);
    }

    const bodyText = blocks.length > 0 ? blocks.join('\n\n') : '(empty chat)';
    if (opts.bannerHeader) {
      return `=== ${title} ===\n\n${bodyText}`;
    }
    return `${title}\n\n${bodyText}`;
  }

  async function resolveChatMessagesForFullExport(chat) {
    if (!chat) return [];
    if (typeof loadFullChatMessages === 'function' && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(chat) > 0) {
      return await loadFullChatMessages(chat);
    }
    return Array.isArray(chat.messages) ? chat.messages : [];
  }

  async function buildCombinedChatsExport(chats) {
    if (!Array.isArray(chats) || chats.length === 0) return { title: '', text: '' };
    const firstTitle = (chats[0] && typeof chats[0].title === 'string' && chats[0].title.trim())
      ? chats[0].title.trim()
      : 'Untitled Chat';
    if (chats.length === 1) {
      const fullMsgs = await resolveChatMessagesForFullExport(chats[0]);
      return {
        title: firstTitle,
        text: formatSingleChatText(chats[0], { bannerHeader: false, messagesOverride: fullMsgs })
      };
    }
    const divider = '\n\n----------------------------------------\n\n';
    const parts = [];
    for (let i = 0; i < chats.length; i++) {
      const fullMsgs = await resolveChatMessagesForFullExport(chats[i]);
      parts.push(formatSingleChatText(chats[i], { bannerHeader: true, messagesOverride: fullMsgs }));
    }
    const text = parts.join(divider);
    return {
      title: `${firstTitle} (+${chats.length - 1})`,
      text
    };
  }

  function sanitizeShareFilename(rawTitle, usedLowerSet) {
    const base = String(rawTitle || 'chat')
      .replace(/[\\/:*?"<>|\x00-\x1F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 80) || 'chat';
    let candidate = base;
    let n = 2;
    while (usedLowerSet.has(candidate.toLowerCase())) {
      candidate = `${base.slice(0, 72)} (${n})`;
      n += 1;
    }
    usedLowerSet.add(candidate.toLowerCase());
    return `${candidate}.txt`;
  }

  async function writeShareClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
    }
    if (typeof copyToClipboard === 'function') {
      copyToClipboard(text);
      return true;
    }
    return false;
  }

  function triggerTxtFileDownload(blob, filename) {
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

  async function shareSelectedToAppleNotes() {
    closeShareMenu();
    const chats = getSelectedChatsForShare();
    if (chats.length === 0) return;

    const { title, text } = await buildCombinedChatsExport(chats);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    await writeShareClipboard(text);
    showToast('Copied for Notes (Share sheet unavailable)');
  }

  async function shareSelectedAsTxtFiles() {
    closeShareMenu();
    const chats = getSelectedChatsForShare();
    if (chats.length === 0) return;

    const usedNames = new Set();
    const items = [];
    for (let i = 0; i < chats.length; i++) {
      const chat = chats[i];
      const title = (chat && typeof chat.title === 'string' && chat.title.trim()) ? chat.title.trim() : 'Untitled Chat';
      const filename = sanitizeShareFilename(title, usedNames);
      const fullMsgs = await resolveChatMessagesForFullExport(chat);
      const content = formatSingleChatText(chat, { bannerHeader: false, messagesOverride: fullMsgs });
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      items.push({ filename, blob });
    }

    const ua = navigator.userAgent || '';
    const isMobileTouch = /iPad|iPhone|iPod|Android/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isMobileTouch && items.length >= 1 && typeof navigator.share === 'function' && typeof File !== 'undefined') {
      const files = items.map((it) => new File([it.blob], it.filename, { type: 'text/plain' }));
      try {
        if (typeof navigator.canShare !== 'function' || navigator.canShare({ files })) {
          await navigator.share({ files });
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }

    items.forEach((it, idx) => {
      if (idx === 0) {
        triggerTxtFileDownload(it.blob, it.filename);
      } else {
        setTimeout(() => triggerTxtFileDownload(it.blob, it.filename), idx * 260);
      }
    });
    showToast(items.length === 1 ? `Exported ${items[0].filename}` : `Exported ${items.length} .txt files`);
  }

  async function shareSelectedToClipboard() {
    closeShareMenu();
    const chats = getSelectedChatsForShare();
    if (chats.length === 0) return;

    const { text } = await buildCombinedChatsExport(chats);
    const ok = await writeShareClipboard(text);
    if (ok) {
      showToast(chats.length === 1 ? 'Chat copied' : `Copied ${pluralChats(chats.length)}`);
    } else {
      showToast('Copy failed');
    }
  }

  if (historyShareBtn) {
    historyShareBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (historyShareBtn.disabled) return;
      if (shareMenuOpen) closeShareMenu();
      else openShareMenu();
    });
  }

  if (historyShareBackdrop) {
    historyShareBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      closeShareMenu();
    });
  }

  if (historyShareNotesBtn) {
    historyShareNotesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      shareSelectedToAppleNotes();
    });
  }

  if (historyShareTxtBtn) {
    historyShareTxtBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      shareSelectedAsTxtFiles();
    });
  }

  if (historyShareCopyBtn) {
    historyShareCopyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      shareSelectedToClipboard();
    });
  }

  function canOpenSelectedChatProps() {
    const folderCount = state.selectedFolderIds ? state.selectedFolderIds.size : 0;
    const chatCount = state.selectedChatIds ? state.selectedChatIds.size : 0;
    return chatCount === 1 && folderCount === 0;
  }

  function syncHistoryPropsBtn() {
    if (!historyPropsBtn) return;
    const visible = Boolean(state.devShowChatPropsBtn);
    historyPropsBtn.hidden = !visible;
    if (!visible) {
      if (isChatPropsOpen()) closeChatProps();
      historyPropsBtn.disabled = true;
      historyPropsBtn.setAttribute('aria-disabled', 'true');
      historyPropsBtn.classList.remove('open');
      historyPropsBtn.setAttribute('aria-expanded', 'false');
      return;
    }
    const eligible = canOpenSelectedChatProps();
    const propsEl = document.getElementById('chatPropsPanel');
    const opened = Boolean(propsEl && propsEl.classList.contains('open'));
    historyPropsBtn.disabled = !eligible;
    historyPropsBtn.setAttribute('aria-disabled', String(!eligible));
    historyPropsBtn.classList.toggle('open', opened);
    historyPropsBtn.setAttribute('aria-expanded', String(opened));
  }

  if (historyPropsBtn) {
    historyPropsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (historyPropsBtn.disabled || state.micState !== 'idle' || dnd.active || dnd.settling) return;
      if (!canOpenSelectedChatProps()) return;
      closeSortMenu();
      closeColorMenu();
      closeShareMenu();
      clearPendingChatTap();
      exitEyedropperMode();
      if (isChatPreviewOpen()) closeChatPreviewIfOpen();
      const targetId = Array.from(state.selectedChatIds)[0];
      if (targetId) openChatProps(targetId);
    });
  }

  syncHistoryShareBtn();


  /* =========================================================================
     FAB SATELLITE ACTIONS (Delete | Duplicate | Rename | Pin | Color)
     ========================================================================= */
  function formatDeleteSummary(folderCount, chatCount) {
    const parts = [];
    if (folderCount > 0) parts.push(pluralFolders(folderCount));
    if (chatCount > 0) parts.push(pluralChats(chatCount));
    return parts.join(' and ');
  }

  if (historyFabDeleteBtn) {
    historyFabDeleteBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeChatPreviewIfOpen();
        return;
      }
      if (getTotalSelectedCount() === 0) return;

      const selectedFolders = Array.from(state.selectedFolderIds).map(findFolderById).filter(Boolean);
      const selectedChats = Array.from(state.selectedChatIds).map(findChatById).filter(Boolean);

      const folderIdsToDelete = new Set();
      selectedFolders.forEach((f) => {
        const desc = getFolderDescendantIds(f.id);
        desc.forEach((id) => folderIdsToDelete.add(id));
      });

      const chatIdsToDelete = new Set();
      selectedChats.forEach((c) => chatIdsToDelete.add(c.id));
      (state.chats || []).forEach((c) => {
        if (c && c.folderId && folderIdsToDelete.has(c.folderId)) {
          chatIdsToDelete.add(c.id);
        }
      });

      const totalFolders = folderIdsToDelete.size;
      const totalChats = chatIdsToDelete.size;
      if (totalFolders === 0 && totalChats === 0) return;

      let title = 'Delete selected?';
      let message = '';
      if (selectedFolders.length === 0 && selectedChats.length === 1) {
        title = 'Delete chat?';
        message = `Delete chat "${selectedChats[0].title}"? This action cannot be undone.`;
      } else if (selectedFolders.length === 1 && selectedChats.length === 0) {
        const f = selectedFolders[0];
        const innerFolders = Math.max(0, totalFolders - 1);
        title = 'Delete folder?';
        if (innerFolders > 0 || totalChats > 0) {
          message = `Delete folder "${f.name}" and its contents (${formatDeleteSummary(innerFolders, totalChats)})? This action cannot be undone.`;
        } else {
          message = `Delete empty folder "${f.name}"?`;
        }
      } else {
        message = `This will delete: ${formatDeleteSummary(totalFolders, totalChats)}. This action cannot be undone.`;
      }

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

      const activeWasDeleted = chatIdsToDelete.has(state.activeChatId);

      if (totalFolders > 0) {
        state.folders = (state.folders || []).filter((f) => !folderIdsToDelete.has(f.id));
        folderIdsToDelete.forEach((fid) => state.expandedFolderIds.delete(fid));
        persistFolders();
      }

      if (totalChats > 0) {
        const idsArr = Array.from(chatIdsToDelete);
        state.chats = (state.chats || []).filter((c) => !chatIdsToDelete.has(c.id));
        idsArr.forEach((delId) => {
          if (state.chatScrollPositions) delete state.chatScrollPositions[delId];
          if (APP.lore && typeof APP.lore.resetChatLoreState === 'function') {
            APP.lore.resetChatLoreState(delId);
          } else if (state.chatLoreStates) {
            delete state.chatLoreStates[delId];
          }
        });
        idbDeleteMany('chats', idsArr);
        if (typeof deleteChatArchive === 'function') {
          idsArr.forEach((delId) => {
            deleteChatArchive(delId).catch(() => {});
          });
        }
        if (APP.media && typeof APP.media.gcUnused === 'function') {
          APP.media.gcUnused().then((removed) => {
            if (!removed && bus && typeof bus.emit === 'function') {
              bus.emit('media:changed', { chatsDeleted: idsArr });
            }
          }).catch(() => {});
        } else if (bus && typeof bus.emit === 'function') {
          bus.emit('media:changed', { chatsDeleted: idsArr });
        }
      }

      clearAllSelections();
      lastSelectorTap = null;
      setHistoryFabExpanded(false);

      if (APP.feed && typeof APP.feed.getPreviewChatId === 'function') {
        const prevId = APP.feed.getPreviewChatId();
        if (prevId && chatIdsToDelete.has(prevId)) {
          APP.feed.closePreview();
        }
      }

      if (activeWasDeleted) {
        APP.tts.stop();
        APP.chat.abort(false, true);
        if (state.chats.length === 0) {
          const fresh = createNewChatObject();
          state.chats.push(fresh);
          state.activeChatId = fresh.id;
          persistChat(fresh);
        } else {
          state.activeChatId = state.chats[0].id;
        }
        saveNavState();
        persistSettings(true);
        APP.feed.render(false, { restoreScroll: true });
      } else {
        saveNavState();
      }

      renderChatList();
      showToast(`Deleted: ${formatDeleteSummary(totalFolders, totalChats)}`);
    });
  }

  if (historyFabRenameBtn) {
    historyFabRenameBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeChatPreviewIfOpen();
        return;
      }
      const selected = getSelectedEntriesInOrder();
      if (!canRenameSelected(selected) || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;

      const isMulti = selected.length > 1;
      const single = selected[0];
      const editorOpts = isMulti
        ? {
            title: `Batch Rename (${selected.length} items)`,
            value: '',
            placeholder: `Name: your input + 1–${selected.length}`,
            multiline: false,
            confirmSave: true
          }
        : (single.type === 'folder'
          ? {
              fieldType: 'folderName',
              title: 'Rename Folder',
              value: single.item.name || '',
              placeholder: 'Folder name',
              maxLength: 64,
              multiline: false,
              confirmSave: true
            }
          : {
              fieldType: 'chatTitle',
              title: 'Rename Chat',
              value: single.item.title || '',
              placeholder: 'Chat name',
              multiline: false,
              confirmSave: true
            });

      const result = await APP.modal.openTextEditor(editorOpts);
      if (typeof result !== 'string') return;

      const trimmed = result.trim();
      if (!trimmed) return;

      let foldersTouched = false;
      if (isMulti) {
        selected.forEach((entry, idx) => {
          const nextName = `${trimmed} ${idx + 1}`;
          if (entry.type === 'folder') {
            entry.item.name = nextName.slice(0, 64);
            entry.item.updatedAt = Date.now();
            foldersTouched = true;
          } else {
            entry.item.title = nextName;
            persistChat(entry.item);
          }
        });
      } else if (single.type === 'folder') {
        single.item.name = trimmed.slice(0, 64);
        single.item.updatedAt = Date.now();
        foldersTouched = true;
      } else {
        single.item.title = trimmed;
        persistChat(single.item);
      }

      if (foldersTouched) persistFolders();
      clearAllSelections();
      lastSelectorTap = null;
      setHistoryFabExpanded(false);
      if (APP.feed && typeof APP.feed.refreshPreview === 'function') {
        APP.feed.refreshPreview();
      }
      renderChatList();
      if (bus && typeof bus.emit === 'function') {
        bus.emit('media:changed', { renamed: true });
      }
    });
  }

  if (historyFabPinBtn) {
    historyFabPinBtn.addEventListener('click', () => {
      if (state.micState !== 'idle') return;
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeChatPreviewIfOpen();
        return;
      }
      const selected = getSelectedEntriesInOrder();
      if (selected.length === 0) return;

      const allPinned = selected.every((e) => Boolean(e.item && e.item.pinned));
      const nextPinned = !allPinned;

      let foldersTouched = false;
      selected.forEach((entry) => {
        if (Boolean(entry.item.pinned) !== nextPinned) {
          entry.item.pinned = nextPinned;
          if (entry.type === 'folder') {
            foldersTouched = true;
          } else {
            persistChat(entry.item);
          }
        }
      });

      if (foldersTouched) {
        sortFoldersPinnedFirst();
        persistFolders();
      }
      sortChatsPinnedFirst();
      clearAllSelections();
      lastSelectorTap = null;
      setHistoryFabExpanded(false);
      renderChatList();
    });
  }

  function applyColorToEntries(entries, pickedColor) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    const pickedTrim = String(pickedColor || '').trim();
    const pickedLower = pickedTrim.toLowerCase();
    let foldersTouched = false;
    entries.forEach((entry) => {
      const defaultHex = entry.type === 'folder' ? DEFAULT_FOLDER_COLOR : DEFAULT_CHAT_COLOR;
      const nextColor = (!pickedLower || pickedLower === defaultHex) ? null : pickedTrim;
      const colorChanged = (entry.item.color || null) !== nextColor;
      const hiddenChanged = Boolean(entry.item.hidden);
      if (colorChanged || hiddenChanged) {
        entry.item.color = nextColor;
        entry.item.hidden = false;
        if (entry.type === 'folder') {
          foldersTouched = true;
        } else {
          persistChat(entry.item);
        }
      }
    });
    if (foldersTouched) persistFolders();
    clearAllSelections();
    lastSelectorTap = null;
    setHistoryFabExpanded(false);
    renderChatList();
  }

  function handleEyedropperPick(targetEl) {
    exitEyedropperMode();
    const el = targetEl && targetEl.nodeType === 1 ? targetEl : (targetEl ? targetEl.parentElement : null);
    const rowEl = el && el.closest ? el.closest('.chat-item') : null;
    const inList = Boolean(
      (chatListEl && chatListEl.contains(rowEl)) ||
      (historyPinnedListEl && historyPinnedListEl.contains(rowEl))
    );
    if (!rowEl || !inList) return;

    const srcType = rowEl.dataset.itemType || 'chat';
    const srcId = rowEl.dataset.itemId || rowEl.dataset.chatId;
    const srcItem = srcType === 'folder' ? findFolderById(srcId) : findChatById(srcId);
    if (!srcItem || srcItem.hidden) return;

    const srcColor = typeof srcItem.color === 'string' ? srcItem.color.trim() : '';
    if (!srcColor) return;

    const selected = getSelectedEntriesInOrder();
    if (selected.length === 0) return;
    applyColorToEntries(selected, srcColor);
  }

  if (historyDrawer) {
    // Ensure iOS Safari synthesizes click events anywhere inside #historyDrawer for eyedropper cancellation
    historyDrawer.addEventListener('click', () => {});
  }

  document.addEventListener('click', (e) => {
    if (!eyedropperActive) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }
    handleEyedropperPick(e.target);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && shareMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeShareMenu();
      return;
    }
    if (e.key === 'Escape' && colorMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeColorMenu();
      return;
    }
    if (e.key === 'Escape' && sortMenuOpen) {
      e.preventDefault();
      e.stopPropagation();
      closeSortMenu();
      return;
    }
    if (e.key === 'Escape' && eyedropperActive) {
      e.preventDefault();
      e.stopPropagation();
      exitEyedropperMode();
    }
  }, true);

  if (historyFabColorBtn) {
    historyFabColorBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle') return;
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeChatPreviewIfOpen();
        return;
      }
      const selected = getSelectedEntriesInOrder();
      if (selected.length === 0 || !APP.modal || typeof APP.modal.openColorPicker !== 'function') return;

      const getEffectiveColor = (entry) => {
        const raw = typeof entry.item.color === 'string' ? entry.item.color.trim().toLowerCase() : '';
        const def = entry.type === 'folder' ? DEFAULT_FOLDER_COLOR : DEFAULT_CHAT_COLOR;
        if (!raw || raw === def) return '';
        return raw;
      };

      const hiddenCount = selected.filter((entry) => Boolean(entry.item && entry.item.hidden)).length;
      const hiddenState = hiddenCount === 0 ? 'none' : (hiddenCount === selected.length ? 'all' : 'mixed');
      const normalizedColors = selected.map(getEffectiveColor);
      const allSameColor = normalizedColors.every((col) => col === normalizedColors[0]);
      const pickerOpts = {
        title: selected.length > 1
          ? `Color ${selected.length} items`
          : (selected[0].type === 'folder' ? 'Folder Color' : 'Chat Color'),
        hiddenState
      };
      if (allSameColor && hiddenCount === 0) {
        pickerOpts.value = normalizedColors[0];
      }

      const picked = await APP.modal.openColorPicker(pickerOpts);
      if (typeof picked !== 'string') return;

      if (picked === APP.modal.COLOR_PICKER_ACTION_EYEDROPPER) {
        enterEyedropperMode();
        return;
      }

      if (
        picked === APP.modal.COLOR_PICKER_ACTION_HIDE ||
        picked === APP.modal.COLOR_PICKER_ACTION_UNHIDE
      ) {
        const nextHidden = picked === APP.modal.COLOR_PICKER_ACTION_HIDE;
        let foldersTouched = false;
        selected.forEach((entry) => {
          if (Boolean(entry.item.hidden) !== nextHidden) {
            entry.item.hidden = nextHidden;
            if (entry.type === 'folder') {
              foldersTouched = true;
            } else {
              persistChat(entry.item);
            }
          }
        });
        if (foldersTouched) persistFolders();
        clearAllSelections();
        lastSelectorTap = null;
        setHistoryFabExpanded(false);
        renderChatList();
        return;
      }

      applyColorToEntries(selected, picked);
    });
  }

  function buildUniqueCopyTitle(baseTitle, usedTitles, fallbackName = 'New Chat') {
    const clean = String(baseTitle || fallbackName)
      .trim()
      .replace(/\s+\(copy(?:\s+\d+)?\)$/i, '')
      .trim() || fallbackName;
    let candidate = `${clean} (copy)`;
    let n = 2;
    while (usedTitles.has(candidate.toLowerCase())) {
      candidate = `${clean} (copy ${n})`;
      n += 1;
    }
    usedTitles.add(candidate.toLowerCase());
    return candidate;
  }

  async function cloneChatForDuplicate(chat, usedTitles, seqIdx, overrides = null) {
    const ov = overrides && typeof overrides === 'object' ? overrides : {};
    const sourceMsgs = await resolveChatMessagesForFullExport(chat);
    const idMap = new Map();
    const baseNow = Date.now();
    const clonedMessages = sourceMsgs.map((m, idx) => {
      const copy = JSON.parse(JSON.stringify(m));
      const nextId = `${m.role === 'user' ? 'u' : 'a'}-${baseNow}-${seqIdx}-${idx}-${Math.floor(Math.random() * 1000)}`;
      if (m && m.id) idMap.set(m.id, nextId);
      copy.id = nextId;
      return copy;
    });
    const copy = createNewChatObject({
      title: ov.title !== undefined ? ov.title : buildUniqueCopyTitle(chat.title, usedTitles, 'New Chat'),
      date: chat.date,
      pinned: ov.pinned !== undefined ? Boolean(ov.pinned) : Boolean(chat.pinned),
      folderId: ov.folderId !== undefined ? ov.folderId : (chat.folderId || null),
      color: chat.color || null,
      hidden: Boolean(chat.hidden),
      order: ov.order !== undefined ? ov.order : undefined,
      messages: clonedMessages,
      meta: chat.meta ? JSON.parse(JSON.stringify(chat.meta)) : undefined
    });
    if (chat.summary && typeof chat.summary === 'object') {
      const sumCopy = JSON.parse(JSON.stringify(chat.summary));
      if (sumCopy.uptoMsgId && idMap.has(sumCopy.uptoMsgId)) {
        sumCopy.uptoMsgId = idMap.get(sumCopy.uptoMsgId);
      }
      copy.summary = sumCopy;
    }
    return copy;
  }

  async function cloneFolderSubtree(sourceFolder, usedFolderNames, seqCounter) {
    const clonedFolders = [];
    const clonedChats = [];

    async function cloneNode(folder, newParentId, isRoot) {
      const name = isRoot
        ? buildUniqueCopyTitle(folder.name, usedFolderNames, 'New Folder').slice(0, 64)
        : folder.name;
      const folderCopy = createNewFolderObject({
        name,
        parentId: newParentId,
        pinned: Boolean(folder.pinned),
        color: folder.color || null,
        hidden: Boolean(folder.hidden),
        order: folder.order,
        updatedAt: Date.now(),
        meta: folder.meta ? JSON.parse(JSON.stringify(folder.meta)) : undefined
      });
      clonedFolders.push(folderCopy);

      const children = getContainerChildren(folder.id);
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.type === 'folder') {
          await cloneNode(child.item, folderCopy.id, false);
        } else {
          seqCounter.n += 1;
          const chatCopy = await cloneChatForDuplicate(child.item, usedFolderNames, seqCounter.n, {
            title: child.item.title,
            folderId: folderCopy.id,
            pinned: Boolean(child.item.pinned),
            order: child.item.order
          });
          clonedChats.push(chatCopy);
        }
      }

      return folderCopy;
    }

    const rootCopy = await cloneNode(sourceFolder, sourceFolder.parentId || null, true);
    return { rootCopy, clonedFolders, clonedChats };
  }

  let duplicatingSelection = false;
  if (historyFabDuplicateBtn) {
    historyFabDuplicateBtn.addEventListener('click', async () => {
      if (state.micState !== 'idle' || duplicatingSelection) return;
      clearPendingChatTap();
      if (isChatPreviewOpen()) {
        closeChatPreviewIfOpen();
        return;
      }
      const isSingleSelection = getTotalSelectedCount() === 1;
      const selected = filterTopLevelEntries(getSelectedEntriesInOrder());
      if (selected.length === 0) return;
      const placeBelowOriginal = isSingleSelection && selected.length === 1;

      duplicatingSelection = true;
      try {
      const selectedKeySet = new Set(selected.map((e) => getItemKey(e.type, e.id)));
      const affectedParents = Array.from(new Set(selected.map((e) => e.parentId || null)));
      const usedChatTitles = new Set((state.chats || []).map((c) => String(c.title || '').trim().toLowerCase()));
      const usedFolderNames = new Set((state.folders || []).map((f) => String(f.name || '').trim().toLowerCase()));

      const newTopFolders = [];
      const newTopChats = [];
      const seqCounter = { n: 0 };
      let anyFoldersCreated = false;

      for (let pi = 0; pi < affectedParents.length; pi++) {
        const pid = affectedParents[pi];
        const siblings = getContainerChildren(pid);
        const pinnedSelected = [];
        const unpinnedSelected = [];

        siblings.forEach((entry) => {
          if (!selectedKeySet.has(getItemKey(entry.type, entry.id))) return;
          if (entry.item && entry.item.pinned) pinnedSelected.push(entry);
          else unpinnedSelected.push(entry);
        });

        const cloneSelectedEntry = async (entry) => {
          if (entry.type === 'folder') {
            const { rootCopy, clonedFolders, clonedChats } = await cloneFolderSubtree(entry.item, usedFolderNames, seqCounter);
            const filteringNow = isSearchActive();
            clonedFolders.forEach((f) => {
              state.folders.push(f);
              state.expandedFolderIds.delete(f.id);
              if (filteringNow) searchCollapsedFolderIds.add(f.id);
            });
            clonedChats.forEach((c) => {
              state.chats.push(c);
              persistChat(c);
            });
            anyFoldersCreated = true;
            newTopFolders.push(rootCopy);
            return { type: 'folder', id: rootCopy.id, item: rootCopy };
          }
          seqCounter.n += 1;
          const copy = await cloneChatForDuplicate(entry.item, usedChatTitles, seqCounter.n);
          state.chats.push(copy);
          persistChat(copy);
          newTopChats.push(copy);
          return { type: 'chat', id: copy.id, item: copy };
        };

        const pinnedClones = [];
        for (let i = 0; i < pinnedSelected.length; i++) {
          pinnedClones.push(await cloneSelectedEntry(pinnedSelected[i]));
        }
        const unpinnedClones = [];
        for (let i = 0; i < unpinnedSelected.length; i++) {
          unpinnedClones.push(await cloneSelectedEntry(unpinnedSelected[i]));
        }
        const firstPinnedKey = pinnedSelected.length > 0 ? getItemKey(pinnedSelected[0].type, pinnedSelected[0].id) : null;
        const firstUnpinnedKey = unpinnedSelected.length > 0 ? getItemKey(unpinnedSelected[0].type, unpinnedSelected[0].id) : null;

        const nextList = [];
        siblings.forEach((entry) => {
          const key = getItemKey(entry.type, entry.id);
          if (placeBelowOriginal) {
            nextList.push(entry);
            if (firstPinnedKey && key === firstPinnedKey) {
              pinnedClones.forEach((cloneEntry) => nextList.push(cloneEntry));
            }
            if (firstUnpinnedKey && key === firstUnpinnedKey) {
              unpinnedClones.forEach((cloneEntry) => nextList.push(cloneEntry));
            }
          } else {
            if (firstPinnedKey && key === firstPinnedKey) {
              pinnedClones.forEach((cloneEntry) => nextList.push(cloneEntry));
            }
            if (firstUnpinnedKey && key === firstUnpinnedKey) {
              unpinnedClones.forEach((cloneEntry) => nextList.push(cloneEntry));
            }
            nextList.push(entry);
          }
        });

        reindexContainer(pid, nextList);
        if (pid) {
          const parentFolder = findFolderById(pid);
          if (parentFolder) {
            parentFolder.updatedAt = Date.now();
            anyFoldersCreated = true;
          }
        }
      }

      if (anyFoldersCreated) persistFolders();

      clearAllSelections();
      lastSelectorTap = null;
      newTopFolders.forEach((f) => state.selectedFolderIds.add(f.id));
      newTopChats.forEach((c) => state.selectedChatIds.add(c.id));
      setHistoryFabExpanded(getTotalSelectedCount() > 0, { silent: true });

      persistSettings(true);
      renderChatList();
      if (bus && typeof bus.emit === 'function') {
        bus.emit('media:changed', { duplicated: true });
      }
      const totalCreated = newTopFolders.length + newTopChats.length;
      if (totalCreated === 1) {
        const label = newTopFolders[0] ? newTopFolders[0].name : newTopChats[0].title;
        showToast(`Duplicated: ${label}`);
      } else {
        showToast(`Duplicated: ${formatDeleteSummary(newTopFolders.length, newTopChats.length)}`);
      }
      } finally {
        duplicatingSelection = false;
      }
    });
  }

  /* =========================================================================
     SWIPE-SELECT ON RIGHT CHECKBOX COLUMN (iOS-STYLE REVERSIBLE RANGE SWIPE)
     ========================================================================= */
  const SELECTOR_DOUBLE_TAP_MS = 340;
  let lastSelectorTap = null;

  const dragSelect = {
    active: false,
    mode: true,
    anchorIndex: -1,
    lastIndex: -1,
    rows: [],
    usedTouch: false
  };

  function getItemParentId(type, id) {
    if (type === 'folder') {
      const folder = findFolderById(id);
      return folder ? (folder.parentId || null) : null;
    }
    const chat = findChatById(id);
    return chat ? (chat.folderId || null) : null;
  }

  function selectCatalogForItem(type, id, isPinnedLink = false) {
    const targetType = type === 'folder' ? 'folder' : 'chat';
    let targets = [];
    if (isPinnedLink && historyPinnedListEl) {
      const domRows = historyPinnedListEl.querySelectorAll('.chat-item[data-pinned-root="1"]');
      for (let i = 0; i < domRows.length; i++) {
        const el = domRows[i];
        const rType = el.dataset.itemType || 'chat';
        if (rType !== targetType) continue;
        const rId = el.dataset.itemId || el.dataset.chatId;
        if (rId) targets.push({ type: rType, id: rId });
      }
    } else {
      const parentId = getItemParentId(type, id);
      if ((isSearchActive() || isColorFilterActive()) && chatListEl) {
        const parentAttr = parentId || '';
        const domRows = chatListEl.querySelectorAll('.chat-item');
        for (let i = 0; i < domRows.length; i++) {
          const el = domRows[i];
          if ((el.dataset.parentId || '') !== parentAttr) continue;
          const rType = el.dataset.itemType || 'chat';
          if (rType !== targetType) continue;
          const rId = el.dataset.itemId || el.dataset.chatId;
          if (rId) targets.push({ type: rType, id: rId });
        }
      } else {
        targets = getContainerChildren(parentId).filter((entry) => entry.type === targetType);
      }
    }

    const nextChatIds = targetType === 'chat' ? targets.map((entry) => entry.id) : [];
    const nextFolderIds = targetType === 'folder' ? targets.map((entry) => entry.id) : [];
    applySelectionSetsToDom(nextChatIds, nextFolderIds, targets.length > 0);

    if (navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
  }

  function startDragSelect(type, id, sourceListEl = null) {
    clearPendingChatTap();
    clearWindowSelection();
    const isPinnedLink = Boolean(sourceListEl && historyPinnedListEl && sourceListEl === historyPinnedListEl);
    const anchorKey = getItemKey(type, id);
    const now = Date.now();

    if (
      lastSelectorTap &&
      lastSelectorTap.key === anchorKey &&
      !lastSelectorTap.dragged &&
      (now - lastSelectorTap.ts) <= SELECTOR_DOUBLE_TAP_MS
    ) {
      const wasSelectedBeforeFirstTap = Boolean(lastSelectorTap.wasSelectedBeforeFirstTap);
      lastSelectorTap = null;
      endDragSelect();
      if (wasSelectedBeforeFirstTap) {
        applySelectionSetsToDom([], [], false);
        if (navigator.vibrate) {
          try { navigator.vibrate(12); } catch (_) {}
        }
      } else {
        selectCatalogForItem(type, id, isPinnedLink);
      }
      return;
    }

    const wasSelectedBeforeFirstTap = isItemSelected(type, id);
    lastSelectorTap = { key: anchorKey, ts: now, dragged: false, wasSelectedBeforeFirstTap };

    const hostList = sourceListEl || chatListEl;
    const snapshot = [];
    let anchorIndex = -1;
    if (hostList) {
      const domRows = hostList.querySelectorAll('.chat-item');
      for (let i = 0; i < domRows.length; i++) {
        const el = domRows[i];
        const rType = el.dataset.itemType || 'chat';
        const rId = el.dataset.itemId || el.dataset.chatId;
        if (!rId) continue;
        const rKey = getItemKey(rType, rId);
        if (rKey === anchorKey && anchorIndex === -1) anchorIndex = snapshot.length;
        snapshot.push({
          el,
          type: rType,
          id: rId,
          key: rKey,
          initialSelected: isItemSelected(rType, rId)
        });
      }
    }
    dragSelect.active = true;
    dragSelect.mode = !isItemSelected(type, id);
    dragSelect.rows = snapshot;
    dragSelect.anchorIndex = anchorIndex;
    dragSelect.lastIndex = anchorIndex;
    applyItemSelection(type, id, dragSelect.mode);
  }

  function findDragSelectRowIndex(clientX, clientY) {
    const rows = dragSelect.rows;
    if (!rows || rows.length === 0) return -1;
    const hitEl = document.elementFromPoint(clientX, clientY);
    const hitRow = hitEl ? hitEl.closest('.chat-item') : null;
    if (hitRow) {
      const hitKey = getItemKey(hitRow.dataset.itemType || 'chat', hitRow.dataset.itemId || hitRow.dataset.chatId);
      const idx = rows.findIndex((r) => r.key === hitKey);
      if (idx !== -1) return idx;
    }
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].el.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return i;
      }
    }
    return -1;
  }

  function moveDragSelect(clientX, clientY) {
    if (!dragSelect.active || dragSelect.anchorIndex === -1) return;
    const curIndex = findDragSelectRowIndex(clientX, clientY);
    if (curIndex === -1 || curIndex === dragSelect.lastIndex) return;
    if (curIndex !== dragSelect.anchorIndex && lastSelectorTap) {
      lastSelectorTap.dragged = true;
    }
    dragSelect.lastIndex = curIndex;
    const minIdx = Math.min(dragSelect.anchorIndex, curIndex);
    const maxIdx = Math.max(dragSelect.anchorIndex, curIndex);
    for (let i = 0; i < dragSelect.rows.length; i++) {
      const row = dragSelect.rows[i];
      const nextSelected = (i >= minIdx && i <= maxIdx) ? dragSelect.mode : row.initialSelected;
      applyItemSelection(row.type, row.id, nextSelected);
    }
  }

  function endDragSelect() {
    dragSelect.active = false;
    dragSelect.anchorIndex = -1;
    dragSelect.lastIndex = -1;
    dragSelect.rows = [];
  }

  /* =========================================================================
     PRESS-AND-HOLD DRAG & DROP (WEIGHTED iOS SPRING PHYSICS + FOLDER OVERLAY)
     ========================================================================= */
  const DND_HOLD_MS = 330;
  const DND_PRIME_MS = 80;
  const DND_CANCEL_DIST = 9;
  const DND_ROW_GAP = 5;
  const DND_SPRING_OPEN_MS = 650;
  const DND_SETTLE_MS = 235;
  const DND_REJECT_SETTLE_MS = 470;
  const DND_INTO_ENTER_EDGE = 0.32;
  const DND_INTO_EXIT_EDGE = 0.27;

  const DND_SPRING_KY = 1800;
  const DND_SPRING_CY = 76;
  const DND_SPRING_KX = 900;
  const DND_SPRING_CX = 54;
  const DND_RAIL_MAX_X = 26;

  const dnd = {
    pending: false,
    active: false,
    settling: false,
    usedTouch: false,
    touchId: null,
    touchTarget: null,
    touchResetTimer: null,
    lastTouchEvent: null,
    parkedSourceEl: null,
    pointerId: null,
    holdTimer: null,
    primeTimer: null,
    springTimer: null,
    settleTimer: null,
    springFolderId: null,
    frameRaf: null,
    instantRaf: null,
    lastFrameTime: 0,
    startX: 0,
    startY: 0,
    clientX: 0,
    clientY: 0,
    grabOffsetX: 0,
    grabOffsetY: 0,
    listLeft: 0,
    listWidth: 0,
    originLeft: 0,
    railBaseX: 0,
    ghostX: 0,
    ghostY: 0,
    velX: 0,
    velY: 0,
    sourceEl: null,
    sourceType: null,
    sourceId: null,
    dragEntries: [],
    draggedKeys: new Set(),
    hiddenKeys: new Set(),
    autoExpandedFolderIds: new Set(),
    folderAnimTimer: null,
    folderAnimRaf: null,
    folderAnimEls: [],
    leavingClones: [],
    staticRows: [],
    ghostEl: null,
    ghostWidth: 0,
    ghostHeight: 52,
    initialGapIdx: 0,
    initialParentId: null,
    hasMovedFromOrigin: false,
    fullGapShift: 57,
    compressedGapShift: 42,
    gapShift: 57,
    currentTarget: null,
    pendingSettleTarget: null,
    pendingSettleIntoFolder: false,
    prevTargetFolderEl: null
  };

  function detachDndTouchListeners() {
    if (dnd.touchTarget) {
      dnd.touchTarget.removeEventListener('touchmove', onDndTouchMove, false);
      dnd.touchTarget.removeEventListener('touchend', onDndTouchEnd, false);
      dnd.touchTarget.removeEventListener('touchcancel', onDndTouchCancel, false);
      dnd.touchTarget = null;
    }
    dnd.touchId = null;
  }

  function attachDndTouchListeners(target) {
    detachDndTouchListeners();
    if (!target || typeof target.addEventListener !== 'function') return;
    dnd.touchTarget = target;
    target.addEventListener('touchmove', onDndTouchMove, { passive: false });
    target.addEventListener('touchend', onDndTouchEnd, { passive: false });
    target.addEventListener('touchcancel', onDndTouchCancel, { passive: true });
  }

  function clearDndTimers() {
    clearTimeout(dnd.holdTimer);
    clearTimeout(dnd.primeTimer);
    clearTimeout(dnd.springTimer);
    clearTimeout(dnd.settleTimer);
    dnd.holdTimer = null;
    dnd.primeTimer = null;
    dnd.springTimer = null;
    dnd.settleTimer = null;
    dnd.springFolderId = null;
    if (dnd.frameRaf) {
      cancelAnimationFrame(dnd.frameRaf);
      dnd.frameRaf = null;
    }
    if (dnd.instantRaf) {
      cancelAnimationFrame(dnd.instantRaf);
      dnd.instantRaf = null;
    }
  }

  function clearDndPending() {
    clearTimeout(dnd.holdTimer);
    clearTimeout(dnd.primeTimer);
    dnd.holdTimer = null;
    dnd.primeTimer = null;
    if (dnd.sourceEl) {
      dnd.sourceEl.classList.remove('is-hold-priming');
    }
    if (!dnd.active) {
      detachDndTouchListeners();
    }
    dnd.pending = false;
    dnd.pointerId = null;
    dnd.sourceEl = null;
    dnd.sourceType = null;
    dnd.sourceId = null;
  }

  function clearDndFolderAnim() {
    if (dnd.folderAnimTimer) {
      clearTimeout(dnd.folderAnimTimer);
      dnd.folderAnimTimer = null;
    }
    if (dnd.folderAnimRaf) {
      cancelAnimationFrame(dnd.folderAnimRaf);
      dnd.folderAnimRaf = null;
    }
    if (dnd.folderAnimEls.length > 0) {
      dnd.folderAnimEls.forEach((el) => {
        if (!el) return;
        el.classList.remove('is-folder-anim-anchor', 'is-folder-entering', 'is-folder-leaving', 'is-folder-shifting');
        el.style.transform = '';
        el.style.opacity = '';
        el.style.transition = '';
        el.style.transitionDelay = '';
      });
      dnd.folderAnimEls = [];
    }
    if (dnd.leavingClones.length > 0) {
      dnd.leavingClones.forEach((el) => {
        if (el && el.parentNode) el.parentNode.removeChild(el);
      });
      dnd.leavingClones = [];
    }
  }

  function resetDndVisuals() {
    clearDndFolderAnim();
    if (dnd.prevTargetFolderEl) {
      dnd.prevTargetFolderEl.classList.remove('is-drop-into');
      dnd.prevTargetFolderEl = null;
    }
    dnd.staticRows.forEach((r) => {
      if (r.el) {
        r.el.style.setProperty('--dnd-shift', '0px');
        r.el.classList.remove('is-pin-reject-shake');
      }
    });
    if (dnd.ghostEl && dnd.ghostEl.parentNode) {
      dnd.ghostEl.parentNode.removeChild(dnd.ghostEl);
    }
    dnd.ghostEl = null;
    if (dnd.parkedSourceEl && dnd.parkedSourceEl.parentNode) {
      dnd.parkedSourceEl.parentNode.removeChild(dnd.parkedSourceEl);
    }
    dnd.parkedSourceEl = null;
    if (chatListEl) {
      chatListEl.style.paddingBottom = '';
      chatListEl.querySelectorAll('.chat-item.is-drag-source').forEach((el) => {
        el.classList.remove('is-drag-source');
        el.style.display = '';
      });
      chatListEl.querySelectorAll('.chat-item.is-pin-reject-shake').forEach((el) => {
        el.classList.remove('is-pin-reject-shake');
      });
    }
    if (historyDrawer) {
      historyDrawer.classList.remove('is-dnd-instant');
      historyDrawer.classList.remove('is-dragging-items');
    }
  }

  function finalizeDndSettle(target, pulseFolder) {
    clearTimeout(dnd.settleTimer);
    dnd.settleTimer = null;
    dnd.settling = false;
    dnd.pendingSettleTarget = null;
    dnd.pendingSettleIntoFolder = false;

    const pulseFolderId = (pulseFolder && target && target.mode === 'into') ? target.folderId : null;

    if (dnd.autoExpandedFolderIds.size > 0) {
      const keepExpanded = new Set();
      if (target && target.mode === 'gap' && target.parentId) {
        let cur = target.parentId;
        const visited = new Set();
        while (cur && !visited.has(cur)) {
          visited.add(cur);
          keepExpanded.add(cur);
          const pf = findFolderById(cur);
          cur = pf ? pf.parentId : null;
        }
      }
      dnd.autoExpandedFolderIds.forEach((fid) => {
        if (!keepExpanded.has(fid)) {
          state.expandedFolderIds.delete(fid);
        }
      });
      dnd.autoExpandedFolderIds.clear();
    }

    resetDndVisuals();
    commitDropTarget(target);

    dnd.dragEntries = [];
    dnd.draggedKeys.clear();
    dnd.hiddenKeys.clear();
    dnd.staticRows = [];

    renderChatList();
    if (chatListEl) void chatListEl.offsetHeight;

    if (pulseFolderId && chatListEl) {
      const folderRow = chatListEl.querySelector(`.chat-item[data-item-type="folder"][data-item-id="${pulseFolderId}"]`);
      if (folderRow) {
        folderRow.classList.remove('is-folder-drop-pulse');
        void folderRow.offsetWidth;
        folderRow.classList.add('is-folder-drop-pulse');
        setTimeout(() => {
          folderRow.classList.remove('is-folder-drop-pulse');
        }, 320);
      }
    }
  }

  function flushDndSettleIfNeeded() {
    if (!dnd.settling) return;
    finalizeDndSettle(dnd.pendingSettleTarget, false);
  }

  function cancelDndSession() {
    if (dnd.settling) {
      flushDndSettleIfNeeded();
      return;
    }
    clearDndPending();
    clearDndTimers();
    detachDndTouchListeners();
    if (!dnd.active) return;
    let collapsedAuto = false;
    if (dnd.autoExpandedFolderIds.size > 0) {
      dnd.autoExpandedFolderIds.forEach((fid) => {
        if (state.expandedFolderIds.delete(fid)) collapsedAuto = true;
      });
      dnd.autoExpandedFolderIds.clear();
    }
    dnd.active = false;
    dnd.currentTarget = null;
    resetDndVisuals();
    dnd.dragEntries = [];
    dnd.draggedKeys.clear();
    dnd.hiddenKeys.clear();
    dnd.staticRows = [];
    if (collapsedAuto) {
      renderChatList();
    }
  }

  function measureStaticRows() {
    if (!chatListEl) return;
    dnd.staticRows = [];
    const rows = chatListEl.querySelectorAll('.chat-item');
    rows.forEach((el) => {
      const type = el.dataset.itemType || 'chat';
      const id = el.dataset.itemId || el.dataset.chatId;
      const key = getItemKey(type, id);
      if (dnd.hiddenKeys.has(key)) {
        el.classList.add('is-drag-source');
        el.style.display = 'none';
        return;
      }
      el.style.setProperty('--dnd-shift', '0px');
      el.classList.remove('is-drop-into');
      const baseTop = el.offsetTop;
      const height = el.offsetHeight || 50;
      dnd.staticRows.push({
        el,
        type,
        id,
        key,
        parentId: el.dataset.parentId || null,
        depth: Number(el.dataset.depth) || 0,
        pinned: el.dataset.pinned === '1',
        expanded: el.classList.contains('is-expanded'),
        hasVisibleChildren: el.dataset.hasVisibleChildren === '1',
        baseTop,
        height,
        baseBottom: baseTop + height
      });
    });
  }

  function getGhostTargetCoords() {
    const dRect = historyDrawer ? historyDrawer.getBoundingClientRect() : { left: 0, top: 0 };
    const rawDx = dnd.clientX - dnd.startX;
    const dampedDx = DND_RAIL_MAX_X * Math.tanh((rawDx * 0.28) / DND_RAIL_MAX_X);
    const targetRailX = (dnd.currentTarget && dnd.currentTarget.mode === 'gap')
      ? (dnd.listLeft + Math.min(dnd.currentTarget.depth || 0, 5) * 16)
      : dnd.originLeft;
    dnd.railBaseX = targetRailX;
    return {
      x: targetRailX + dampedDx,
      y: dnd.clientY - dRect.top - dnd.grabOffsetY,
      drawerTop: dRect.top
    };
  }

  function applyGhostTransform() {
    if (!dnd.ghostEl) return;
    const offsetFromRail = dnd.ghostX - dnd.railBaseX;
    const tilt = Math.max(-1.5, Math.min(1.5, offsetFromRail * 0.065 + dnd.velX * 0.0014));
    dnd.ghostEl.style.transform = `translate3d(${dnd.ghostX.toFixed(1)}px, ${dnd.ghostY.toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg)`;
  }

  function getGhostVisualCenterClientY() {
    const dTop = historyDrawer ? historyDrawer.getBoundingClientRect().top : 0;
    return dTop + dnd.ghostY + (dnd.ghostHeight * 0.5);
  }

  function canDropIntoFolder(folderId) {
    if (!folderId) return false;
    for (let i = 0; i < dnd.dragEntries.length; i++) {
      const entry = dnd.dragEntries[i];
      if (entry.type === 'folder' && isDescendantFolder(folderId, entry.id)) {
        return false;
      }
    }
    return true;
  }

  function getPinnedZoneBoundaryForContainer(parentId) {
    const rows = dnd.staticRows;
    const n = rows.length;
    if (n === 0) return null;

    const pid = parentId || null;
    let lastPinnedIdx = -1;
    const pinnedRowEls = [];
    for (let i = 0; i < n; i++) {
      if ((rows[i].parentId || null) === pid && rows[i].pinned) {
        lastPinnedIdx = i;
        if (rows[i].el) pinnedRowEls.push(rows[i].el);
      }
    }
    if (lastPinnedIdx === -1) return null;

    const pinnedDepth = rows[lastPinnedIdx].depth;
    let boundaryIdx = lastPinnedIdx + 1;
    while (boundaryIdx < n && rows[boundaryIdx].depth > pinnedDepth) {
      boundaryIdx += 1;
    }

    const boundaryGap = (boundaryIdx < n && (rows[boundaryIdx].parentId || null) === pid)
      ? {
          mode: 'gap',
          gapIndex: boundaryIdx,
          parentId: pid,
          depth: pinnedDepth,
          refType: rows[boundaryIdx].type,
          refId: rows[boundaryIdx].id,
          position: 'before'
        }
      : {
          mode: 'gap',
          gapIndex: boundaryIdx,
          parentId: pid,
          depth: pinnedDepth,
          refType: rows[lastPinnedIdx].type,
          refId: rows[lastPinnedIdx].id,
          position: 'after'
        };

    return { lastPinnedIdx, pinnedDepth, boundaryIdx, pinnedRowEls, boundaryGap };
  }

  function clampGapTargetForPinnedZone(target) {
    if (!target || target.mode !== 'gap' || dnd.dragEntries.length === 0) return target;
    // Allow unpinned items to part pinned rows during drag; rejection + bounce happens on drop
    const hasUnpinnedDragged = dnd.dragEntries.some((e) => !Boolean(e.item && e.item.pinned));
    if (hasUnpinnedDragged) return target;

    const info = getPinnedZoneBoundaryForContainer(target.parentId || null);
    if (!info) return target;

    // All dragged items are pinned: keep them within the pinned zone of this container
    if (target.gapIndex > info.boundaryIdx) {
      return info.boundaryGap;
    }
    return target;
  }

  function resolveDropTargetForPinnedZone(target) {
    if (!target || target.mode !== 'gap' || dnd.dragEntries.length === 0) {
      return { target, rejected: false, pinnedRowEls: [] };
    }
    const hasUnpinnedDragged = dnd.dragEntries.some((e) => !Boolean(e.item && e.item.pinned));
    if (!hasUnpinnedDragged) {
      return { target, rejected: false, pinnedRowEls: [] };
    }
    const info = getPinnedZoneBoundaryForContainer(target.parentId || null);
    if (!info || target.gapIndex >= info.boundaryIdx) {
      return { target, rejected: false, pinnedRowEls: [] };
    }
    return {
      target: info.boundaryGap,
      rejected: true,
      pinnedRowEls: info.pinnedRowEls
    };
  }

  function getTargetShiftFrom(target) {
    if (!target) return null;
    if (target.mode === 'gap') return target.gapIndex;
    if (target.mode === 'into') {
      return typeof target.shiftFrom === 'number' ? target.shiftFrom : null;
    }
    return null;
  }

  function isSameDropTarget(a, b) {
    if (a === b) return true;
    if (!a || !b || a.mode !== b.mode) return false;
    if (a.mode === 'into') {
      return a.folderId === b.folderId && a.rowIndex === b.rowIndex && a.shiftFrom === b.shiftFrom;
    }
    return (
      a.gapIndex === b.gapIndex &&
      a.parentId === b.parentId &&
      a.depth === b.depth &&
      a.refId === b.refId &&
      a.position === b.position
    );
  }

  function isTailBoundaryGap(gapIndex) {
    const rows = dnd.staticRows;
    const n = rows.length;
    if (gapIndex <= 0 || gapIndex > n || n === 0) return false;
    const prevRow = rows[gapIndex - 1];
    const nextDepth = gapIndex < n ? rows[gapIndex].depth : 0;
    return prevRow.depth > nextDepth;
  }

  function buildTailGapCandidates(gapIndex) {
    const rows = dnd.staticRows;
    const n = rows.length;
    const prevRow = rows[gapIndex - 1];
    const nextRow = gapIndex < n ? rows[gapIndex] : null;
    const minDepth = nextRow ? nextRow.depth : 0;
    const out = [];

    // 1. Innermost: directly below prevRow inside the same catalog
    if (!prevRow.parentId || canDropIntoFolder(prevRow.parentId)) {
      out.push({
        mode: 'gap',
        gapIndex,
        parentId: prevRow.parentId || null,
        depth: prevRow.depth,
        refType: prevRow.type,
        refId: prevRow.id,
        position: 'after'
      });
    }

    // 2. Intermediate enclosing folders if stepping out across multiple nesting depths
    let curFolderId = prevRow.parentId || null;
    let curDepth = prevRow.depth - 1;
    const visited = new Set();
    while (curFolderId && curDepth > minDepth && !visited.has(curFolderId)) {
      visited.add(curFolderId);
      const ancFolder = findFolderById(curFolderId);
      if (!ancFolder) break;
      const ancParentId = ancFolder.parentId || null;
      if (!ancParentId || canDropIntoFolder(ancParentId)) {
        out.push({
          mode: 'gap',
          gapIndex,
          parentId: ancParentId,
          depth: curDepth,
          refType: 'folder',
          refId: ancFolder.id,
          position: 'after'
        });
      }
      curFolderId = ancParentId;
      curDepth -= 1;
    }

    // 3. Outermost: outer catalog before nextRow, or end of root
    if (nextRow) {
      if (!nextRow.parentId || canDropIntoFolder(nextRow.parentId)) {
        out.push({
          mode: 'gap',
          gapIndex,
          parentId: nextRow.parentId || null,
          depth: nextRow.depth,
          refType: nextRow.type,
          refId: nextRow.id,
          position: 'before'
        });
      }
    } else {
      out.push({
        mode: 'gap',
        gapIndex: n,
        parentId: null,
        depth: 0,
        refType: null,
        refId: null,
        position: 'end'
      });
    }

    return out;
  }

  function buildInitialGapTarget(gapIndex, sourceParentId, sourceDepth) {
    const rows = dnd.staticRows;
    const n = rows.length;
    if (n === 0) return null;
    const idx = Math.max(0, Math.min(n, gapIndex));
    const pid = sourceParentId || null;

    if (isTailBoundaryGap(idx)) {
      const candidates = buildTailGapCandidates(idx);
      const exact = candidates.find((c) => (c.parentId || null) === pid);
      if (exact) return exact;
    }

    if (pid && canDropIntoFolder(pid)) {
      const nextParent = idx < n ? (rows[idx].parentId || null) : null;
      if (nextParent !== pid) {
        return {
          mode: 'gap',
          gapIndex: idx,
          parentId: pid,
          depth: Math.max(0, Number(sourceDepth) || 0),
          refType: null,
          refId: null,
          position: 'end'
        };
      }
    }

    return buildGapTarget(idx);
  }

  function buildGapTarget(gapIndex, localY = null, prevTarget = null) {
    const rows = dnd.staticRows;
    const n = rows.length;
    if (n === 0) return null;
    const idx = Math.max(0, Math.min(n, gapIndex));

    if (isTailBoundaryGap(idx) && typeof localY === 'number') {
      const candidates = buildTailGapCandidates(idx);
      if (candidates.length === 1) return candidates[0];
      if (candidates.length >= 2) {
        const prevRow = rows[idx - 1];
        const nextRow = idx < n ? rows[idx] : null;
        const prevIsSameGap = Boolean(prevTarget && prevTarget.mode === 'gap' && prevTarget.gapIndex === idx);
        const fromAbove = Boolean(
          !prevTarget ||
          (prevTarget.mode === 'into' && prevTarget.rowIndex < idx) ||
          (prevTarget.mode === 'gap' && prevTarget.gapIndex < idx)
        );

        if (nextRow) {
          const slotStart = prevRow.baseBottom;
          const slotEnd = nextRow.baseTop + dnd.gapShift;
          const slotH = Math.max(24, slotEnd - slotStart);
          const outerEdgePad = nextRow.type === 'folder' ? 14 : 8;
          const outerThresh = slotEnd - outerEdgePad;
          const innerThresh = slotStart + slotH * 0.45;

          if (candidates.length === 2) {
            if (prevIsSameGap) {
              const wasInner = prevTarget.depth === candidates[0].depth;
              if (wasInner) {
                return localY >= outerThresh ? candidates[1] : candidates[0];
              }
              return localY <= innerThresh ? candidates[0] : candidates[1];
            }
            if (fromAbove) {
              return localY >= outerThresh ? candidates[1] : candidates[0];
            }
            return localY < innerThresh ? candidates[0] : candidates[1];
          }

          // 3+ nesting levels closing at once
          if (fromAbove && !prevIsSameGap && localY < outerThresh) {
            return candidates[0];
          }
          if (prevIsSameGap) {
            const curIdx = candidates.findIndex((c) => c.depth === prevTarget.depth);
            if (curIdx !== -1) {
              const bandLow = slotStart + (curIdx / candidates.length) * slotH;
              const bandHigh = slotStart + ((curIdx + 1) / candidates.length) * slotH;
              if (localY >= bandLow - 6 && localY <= bandHigh + 6) {
                return candidates[curIdx];
              }
            }
          }
          const t = Math.max(0, Math.min(0.9999, (localY - slotStart) / slotH));
          return candidates[Math.floor(t * candidates.length)];
        }

        // Very end of list (idx === n) where the last item is nested inside a folder
        const baseBottom = prevRow.baseBottom;
        if (candidates.length === 2) {
          const outerThresh = baseBottom + dnd.gapShift * 0.85;
          const innerThresh = baseBottom + dnd.gapShift * 0.58;
          if (prevIsSameGap) {
            const wasInner = prevTarget.depth === candidates[0].depth;
            if (wasInner) {
              return localY >= outerThresh ? candidates[1] : candidates[0];
            }
            return localY <= innerThresh ? candidates[0] : candidates[1];
          }
          return localY >= outerThresh ? candidates[1] : candidates[0];
        }

        const bandStep = dnd.gapShift * 0.65;
        if (prevIsSameGap) {
          const curIdx = candidates.findIndex((c) => c.depth === prevTarget.depth);
          if (curIdx !== -1) {
            const bandLow = baseBottom + curIdx * bandStep;
            const bandHigh = baseBottom + (curIdx + 1) * bandStep;
            if (localY >= bandLow - 6 && localY <= bandHigh + 6) {
              return candidates[curIdx];
            }
          }
        }
        const rawIdx = Math.max(0, Math.min(candidates.length - 1, Math.floor(Math.max(0, localY - baseBottom) / bandStep)));
        return candidates[rawIdx];
      }
    }

    if (idx < n) {
      const r = rows[idx];
      return {
        mode: 'gap',
        gapIndex: idx,
        parentId: r.parentId || null,
        depth: r.depth,
        refType: r.type,
        refId: r.id,
        position: 'before'
      };
    }
    return {
      mode: 'gap',
      gapIndex: n,
      parentId: null,
      depth: 0,
      refType: null,
      refId: null,
      position: 'end'
    };
  }

  function computeDropTarget(probeClientY) {
    const rows = dnd.staticRows;
    const n = rows.length;
    if (!chatListEl || n === 0) return null;

    const listRect = chatListEl.getBoundingClientRect();
    const localY = probeClientY - listRect.top;
    const prevTarget = dnd.currentTarget;
    const shiftFrom = getTargetShiftFrom(prevTarget);

    const visTop = (i) => rows[i].baseTop + (shiftFrom !== null && i >= shiftFrom ? dnd.gapShift : 0);
    const visBottom = (i) => rows[i].baseBottom + (shiftFrom !== null && i >= shiftFrom ? dnd.gapShift : 0);

    // 1. Hysteresis when already hovering INTO a folder (folder stays anchored at its visual bounds)
    if (prevTarget && prevTarget.mode === 'into') {
      const fi = prevTarget.rowIndex;
      if (fi >= 0 && fi < n && rows[fi].id === prevTarget.folderId && canDropIntoFolder(rows[fi].id)) {
        const vt = visTop(fi);
        const vb = visBottom(fi);
        const pad = rows[fi].height * DND_INTO_EXIT_EDGE;
        if (localY >= vt + pad && localY <= vb - pad) {
          return prevTarget;
        }
      }
    }

    // 2. Hysteresis when comfortably inside the currently opened empty gap
    if (prevTarget && prevTarget.mode === 'gap') {
      const cg = prevTarget.gapIndex;
      if (cg === 0) {
        if (localY <= dnd.gapShift - DND_ROW_GAP + 2) return clampGapTargetForPinnedZone(prevTarget);
      } else if (cg === n) {
        if (localY >= rows[n - 1].baseBottom + 2) {
          const next = isTailBoundaryGap(n) ? buildGapTarget(n, localY, prevTarget) : prevTarget;
          return clampGapTargetForPinnedZone(next);
        }
      } else if (cg > 0 && cg < n) {
        if (isTailBoundaryGap(cg)) {
          const prevBottom = rows[cg - 1].baseBottom;
          const nextVisTop = rows[cg].baseTop + dnd.gapShift;
          if (localY >= prevBottom + 2 && localY <= nextVisTop - 2) {
            return clampGapTargetForPinnedZone(buildGapTarget(cg, localY, prevTarget));
          }
        } else {
          const slotTop = rows[cg].baseTop;
          const slotBottom = slotTop + dnd.gapShift - DND_ROW_GAP;
          if (localY >= slotTop - 2 && localY <= slotBottom + 2) {
            return clampGapTargetForPinnedZone(prevTarget);
          }
        }
      }
    }

    // 3. Above first item
    const firstThresh = visTop(0) + (rows[0].type === 'folder' ? rows[0].height * DND_INTO_ENTER_EDGE : rows[0].height * 0.5);
    if (localY < firstThresh) {
      return clampGapTargetForPinnedZone(buildGapTarget(0, localY, prevTarget));
    }

    // 4. Folder INTO zones (tight centered target so slight edge overlap keeps folder closed)
    for (let i = 0; i < n; i++) {
      const r = rows[i];
      if (r.type !== 'folder' || !canDropIntoFolder(r.id)) continue;
      const vt = visTop(i);
      const vb = visBottom(i);
      if (localY >= vt + r.height * DND_INTO_ENTER_EDGE && localY <= vb - r.height * DND_INTO_ENTER_EDGE) {
        const nextShiftFrom = shiftFrom !== null ? shiftFrom : null;
        return {
          mode: 'into',
          rowIndex: i,
          folderId: r.id,
          folderEl: r.el,
          folderExpanded: r.expanded,
          shiftFrom: nextShiftFrom
        };
      }
    }

    // 5. Gap insertion against current visual thresholds
    for (let i = 0; i < n; i++) {
      const r = rows[i];
      const vt = visTop(i);
      const thresh = vt + (r.type === 'folder' ? r.height * DND_INTO_ENTER_EDGE : r.height * 0.5);
      if (localY < thresh) {
        return clampGapTargetForPinnedZone(buildGapTarget(i, localY, prevTarget));
      }
    }

    return clampGapTargetForPinnedZone(buildGapTarget(n, localY, prevTarget));
  }

  function applyDropTargetVisuals(target, force = false, probeClientY = null) {
    if (!force && isSameDropTarget(dnd.currentTarget, target)) {
      return;
    }

    // Once dragged away from the initial origin slot, open new target slots to full tile height
    if (!dnd.hasMovedFromOrigin && target) {
      const leftOrigin =
        target.mode !== 'gap' ||
        target.gapIndex !== dnd.initialGapIdx ||
        (target.parentId || null) !== (dnd.initialParentId || null);
      if (leftOrigin) {
        dnd.hasMovedFromOrigin = true;
        dnd.gapShift = dnd.fullGapShift;
      }
    }

    // Keep auto-expanded folders open while dragging down through their items; collapse only when dragging above the folder
    if (dnd.autoExpandedFolderIds.size > 0) {
      const effProbeY = typeof probeClientY === 'number' ? probeClientY : getGhostVisualCenterClientY();
      const listRect = chatListEl ? chatListEl.getBoundingClientRect() : null;
      const probeLocalY = listRect ? (effProbeY - listRect.top) : null;
      const prevShiftFrom = getTargetShiftFrom(dnd.currentTarget);
      let collapsedAny = false;
      let collapsedAnchorId = null;
      let collapsedAnchorIdx = Infinity;

      Array.from(dnd.autoExpandedFolderIds).forEach((fid) => {
        const folderIdx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === fid);
        if (folderIdx === -1) {
          dnd.autoExpandedFolderIds.delete(fid);
          if (state.expandedFolderIds.delete(fid)) {
            collapsedAny = true;
          }
          return;
        }
        const isHoveringThisFolder = Boolean(target && target.mode === 'into' && target.folderId === fid);
        if (isHoveringThisFolder) return;

        const folderRow = dnd.staticRows[folderIdx];
        const folderVisTop = folderRow.baseTop + (prevShiftFrom !== null && folderIdx >= prevShiftFrom ? dnd.gapShift : 0);
        const movedAboveByTarget = Boolean(
          target && (
            (target.mode === 'gap' && target.gapIndex <= folderIdx) ||
            (target.mode === 'into' && target.rowIndex < folderIdx)
          )
        );
        const movedAboveByProbe = Boolean(
          typeof probeLocalY === 'number' &&
          probeLocalY < folderVisTop + folderRow.height * DND_INTO_EXIT_EDGE
        );

        if (movedAboveByTarget || movedAboveByProbe) {
          dnd.autoExpandedFolderIds.delete(fid);
          if (state.expandedFolderIds.delete(fid)) {
            collapsedAny = true;
            if (folderIdx < collapsedAnchorIdx) {
              collapsedAnchorIdx = folderIdx;
              collapsedAnchorId = fid;
            }
          }
        }
      });

      if (collapsedAny) {
        const prevTarget = dnd.currentTarget || null;
        rerenderWhileDragging({
          collapsedFolderId: collapsedAnchorId,
          prevTarget,
          probeClientY: effProbeY
        });
        return;
      }
    }

    dnd.currentTarget = target;

    // Manage spring-loaded auto-expand for collapsed folders that have visible children
    const hasSpringChildren = Boolean(
      target && target.mode === 'into' && !target.folderExpanded &&
      getContainerChildren(target.folderId).some((e) => !dnd.hiddenKeys.has(getItemKey(e.type, e.id)))
    );
    if (hasSpringChildren) {
      if (dnd.springFolderId !== target.folderId) {
        clearTimeout(dnd.springTimer);
        dnd.springFolderId = target.folderId;
        const fid = target.folderId;
        dnd.springTimer = setTimeout(() => {
          if (!dnd.active || !dnd.currentTarget || dnd.currentTarget.mode !== 'into' || dnd.currentTarget.folderId !== fid) return;
          if (!state.expandedFolderIds.has(fid)) {
            state.expandedFolderIds.add(fid);
            dnd.autoExpandedFolderIds.add(fid);
          }
          rerenderWhileDragging({ expandedFolderId: fid });
        }, DND_SPRING_OPEN_MS);
      }
    } else if (dnd.springTimer) {
      clearTimeout(dnd.springTimer);
      dnd.springTimer = null;
      dnd.springFolderId = null;
    }

    if (dnd.prevTargetFolderEl && (!target || target.mode !== 'into' || target.folderEl !== dnd.prevTargetFolderEl)) {
      dnd.prevTargetFolderEl.classList.remove('is-drop-into');
      dnd.prevTargetFolderEl = null;
    }

    const rows = dnd.staticRows;
    const shiftFrom = getTargetShiftFrom(target);

    for (let i = 0; i < rows.length; i++) {
      const shiftPx = (shiftFrom !== null && i >= shiftFrom) ? `${dnd.gapShift}px` : '0px';
      rows[i].el.style.setProperty('--dnd-shift', shiftPx);
    }

    if (dnd.ghostEl && dnd.listWidth > 0 && target && target.mode === 'gap') {
      const targetIndent = Math.min(target.depth || 0, 5) * 16;
      const nextWidth = Math.max(120, Math.round(dnd.listWidth - targetIndent));
      if (dnd.ghostWidth !== nextWidth) {
        dnd.ghostWidth = nextWidth;
        dnd.ghostEl.style.width = `${nextWidth}px`;
      }
    }

    if (target && target.mode === 'into' && target.folderEl) {
      target.folderEl.classList.add('is-drop-into');
      dnd.prevTargetFolderEl = target.folderEl;
    }
  }

  function rerenderWhileDragging(opts = {}) {
    if (!dnd.active) return;
    if (dnd.instantRaf) {
      cancelAnimationFrame(dnd.instantRaf);
      dnd.instantRaf = null;
    }
    clearDndFolderAnim();

    const prevTarget = dnd.currentTarget;
    const prevListRect = chatListEl ? chatListEl.getBoundingClientRect() : null;
    const prevVisualTops = new Map();
    const leavingSnapshots = [];

    if (chatListEl && prevListRect && (opts.expandedFolderId || opts.collapsedFolderId)) {
      const prevShiftFrom = getTargetShiftFrom(prevTarget);
      dnd.staticRows.forEach((r, idx) => {
        const visTop = r.baseTop + (prevShiftFrom !== null && idx >= prevShiftFrom ? dnd.gapShift : 0);
        prevVisualTops.set(r.key, visTop);
      });

      if (opts.collapsedFolderId) {
        const anchorIdx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === opts.collapsedFolderId);
        if (anchorIdx !== -1) {
          const anchorDepth = dnd.staticRows[anchorIdx].depth;
          for (let i = anchorIdx + 1; i < dnd.staticRows.length; i++) {
            const row = dnd.staticRows[i];
            if (row.depth <= anchorDepth) break;
            const visTop = prevVisualTops.get(row.key);
            const clone = row.el.cloneNode(true);
            clone.classList.remove('is-folder-anim-anchor', 'is-folder-entering', 'is-folder-leaving', 'is-folder-shifting', 'is-drop-into');
            clone.classList.add('is-dnd-leaving-clone');
            clone.style.left = `${row.el.offsetLeft}px`;
            clone.style.top = `${typeof visTop === 'number' ? visTop : row.baseTop}px`;
            clone.style.width = `${row.el.offsetWidth}px`;
            clone.style.transition = 'none';
            clone.style.opacity = '1';
            clone.style.transform = 'translate3d(0, 0, 0) scale(1)';
            leavingSnapshots.push({
              el: clone,
              startTop: typeof visTop === 'number' ? visTop : row.baseTop
            });
          }
        }
      }
    }

    if (dnd.prevTargetFolderEl) {
      dnd.prevTargetFolderEl.classList.remove('is-drop-into');
      dnd.prevTargetFolderEl = null;
    }
    // Keep original touch source node attached inside #historyDrawer so iOS Safari never drops touchmove/touchend
    if (historyDrawer && dnd.sourceEl && dnd.sourceEl.parentNode === chatListEl) {
      dnd.sourceEl.classList.add('is-drag-source');
      dnd.sourceEl.style.display = 'none';
      historyDrawer.appendChild(dnd.sourceEl);
      dnd.parkedSourceEl = dnd.sourceEl;
    }
    if (historyDrawer) historyDrawer.classList.add('is-dnd-instant');
    renderChatList({ preserveDrag: true });
    measureStaticRows();

    let nextTarget = null;
    if (opts.collapsedFolderId) {
      const probeY = typeof opts.probeClientY === 'number' ? opts.probeClientY : getGhostVisualCenterClientY();
      const folderIdx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === opts.collapsedFolderId);
      if (folderIdx !== -1 && chatListEl) {
        const listRect = chatListEl.getBoundingClientRect();
        const localY = probeY - listRect.top;
        const prevShiftFrom = opts.prevTarget ? getTargetShiftFrom(opts.prevTarget) : null;
        const folderRow = dnd.staticRows[folderIdx];
        const prevFolderTop = folderRow.baseTop + (prevShiftFrom !== null && folderIdx >= prevShiftFrom ? dnd.gapShift : 0);
        const prevFolderBottom = prevFolderTop + folderRow.height;
        const prevFolderCenter = prevFolderTop + folderRow.height * 0.5;
        if (localY >= prevFolderTop - 40 && localY <= prevFolderBottom + 40) {
          const targetGapIdx = localY < prevFolderCenter ? folderIdx : (folderIdx + 1);
          nextTarget = clampGapTargetForPinnedZone(buildGapTarget(targetGapIdx, localY, null));
        }
      }
      dnd.currentTarget = null;
      if (!nextTarget) {
        nextTarget = computeDropTarget(probeY);
      }
    } else if (prevTarget && prevTarget.mode === 'into') {
      const idx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === prevTarget.folderId);
      if (idx !== -1) {
        const nextShiftFrom = (
          typeof prevTarget.shiftFrom === 'number' &&
          prevTarget.shiftFrom <= idx
        ) ? prevTarget.shiftFrom : null;
        nextTarget = {
          mode: 'into',
          rowIndex: idx,
          folderId: prevTarget.folderId,
          folderEl: dnd.staticRows[idx].el,
          folderExpanded: true,
          shiftFrom: nextShiftFrom
        };
      }
    }
    if (!nextTarget) {
      dnd.currentTarget = null;
      nextTarget = computeDropTarget(getGhostVisualCenterClientY());
    }
    applyDropTargetVisuals(nextTarget, true);

    const nextShiftFrom = getTargetShiftFrom(dnd.currentTarget);

    // Smooth FLIP expand animation during drag
    if (opts.expandedFolderId && chatListEl) {
      const anchorIdx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === opts.expandedFolderId);
      if (anchorIdx !== -1) {
        const anchorRow = dnd.staticRows[anchorIdx];
        const anchorShift = (nextShiftFrom !== null && anchorIdx >= nextShiftFrom) ? dnd.gapShift : 0;
        const anchorVisTop = anchorRow.baseTop + anchorShift;
        const entering = [];
        const shifting = [];
        const activeEls = [anchorRow.el];
        anchorRow.el.classList.add('is-folder-anim-anchor');

        let i = anchorIdx + 1;
        while (i < dnd.staticRows.length && dnd.staticRows[i].depth > anchorRow.depth) {
          const r = dnd.staticRows[i];
          const rShift = (nextShiftFrom !== null && i >= nextShiftFrom) ? dnd.gapShift : 0;
          const startDy = Math.max(-220, anchorVisTop - r.baseTop);
          r.el.style.transition = 'none';
          r.el.style.opacity = '0';
          r.el.style.transform = `translate3d(0, ${startDy}px, 0) scale(0.96)`;
          entering.push({ el: r.el, endShift: rShift });
          activeEls.push(r.el);
          i += 1;
        }
        for (; i < dnd.staticRows.length; i++) {
          const r = dnd.staticRows[i];
          const oldTop = prevVisualTops.get(r.key);
          const endShift = (nextShiftFrom !== null && i >= nextShiftFrom) ? dnd.gapShift : 0;
          if (typeof oldTop === 'number') {
            const startDy = oldTop - r.baseTop;
            if (Math.abs(startDy - endShift) >= 1) {
              r.el.style.transition = 'none';
              r.el.style.transform = `translate3d(0, ${startDy}px, 0)`;
              shifting.push({ el: r.el, endShift });
              activeEls.push(r.el);
            }
          }
        }

        dnd.folderAnimEls = activeEls;
        void chatListEl.offsetHeight;
        dnd.folderAnimRaf = requestAnimationFrame(() => {
          dnd.folderAnimRaf = null;
          if (historyDrawer) historyDrawer.classList.remove('is-dnd-instant');
          if (!dnd.active) return;
          let maxDelay = 0;
          entering.forEach((item, idx) => {
            const delayMs = Math.min(idx, 7) * 18;
            if (delayMs > maxDelay) maxDelay = delayMs;
            item.el.style.transition = '';
            item.el.style.transitionDelay = `${delayMs}ms`;
            item.el.classList.add('is-folder-entering');
            item.el.style.opacity = '1';
            item.el.style.transform = `translate3d(0, ${item.endShift}px, 0) scale(1)`;
          });
          shifting.forEach((item) => {
            item.el.style.transition = '';
            item.el.classList.add('is-folder-shifting');
            item.el.style.transform = `translate3d(0, ${item.endShift}px, 0)`;
          });
          dnd.folderAnimTimer = setTimeout(() => {
            dnd.folderAnimTimer = null;
            clearDndFolderAnim();
          }, maxDelay + 310);
        });
        return;
      }
    }

    // Smooth FLIP collapse animation during drag
    if (opts.collapsedFolderId && chatListEl && leavingSnapshots.length > 0) {
      const anchorIdx = dnd.staticRows.findIndex((r) => r.type === 'folder' && r.id === opts.collapsedFolderId);
      if (anchorIdx !== -1) {
        const anchorRow = dnd.staticRows[anchorIdx];
        const anchorShift = (nextShiftFrom !== null && anchorIdx >= nextShiftFrom) ? dnd.gapShift : 0;
        const anchorVisTop = anchorRow.baseTop + anchorShift;
        const activeEls = [anchorRow.el];
        const shifting = [];

        anchorRow.el.classList.add('is-folder-anim-anchor');
        leavingSnapshots.forEach((snap) => {
          chatListEl.appendChild(snap.el);
          dnd.leavingClones.push(snap.el);
        });

        for (let i = anchorIdx + 1; i < dnd.staticRows.length; i++) {
          const r = dnd.staticRows[i];
          const oldTop = prevVisualTops.get(r.key);
          const endShift = (nextShiftFrom !== null && i >= nextShiftFrom) ? dnd.gapShift : 0;
          if (typeof oldTop === 'number') {
            const startDy = oldTop - r.baseTop;
            if (Math.abs(startDy - endShift) >= 1) {
              r.el.style.transition = 'none';
              r.el.style.transform = `translate3d(0, ${startDy}px, 0)`;
              shifting.push({ el: r.el, endShift });
              activeEls.push(r.el);
            }
          }
        }

        dnd.folderAnimEls = activeEls;
        void chatListEl.offsetHeight;
        dnd.folderAnimRaf = requestAnimationFrame(() => {
          dnd.folderAnimRaf = null;
          if (historyDrawer) historyDrawer.classList.remove('is-dnd-instant');
          if (!dnd.active) return;
          let maxDelay = 0;
          const totalLeaving = leavingSnapshots.length;
          leavingSnapshots.forEach((snap, idx) => {
            const revIdx = Math.min(totalLeaving - 1 - idx, 6);
            const delayMs = Math.max(0, revIdx) * 12;
            if (delayMs > maxDelay) maxDelay = delayMs;
            const targetDy = Math.max(-220, anchorVisTop - snap.startTop);
            snap.el.style.transition = '';
            snap.el.style.transitionDelay = `${delayMs}ms`;
            snap.el.style.transform = `translate3d(0, ${targetDy}px, 0) scale(0.96)`;
            snap.el.style.opacity = '0';
          });
          shifting.forEach((item) => {
            item.el.style.transition = '';
            item.el.classList.add('is-folder-shifting');
            item.el.style.transform = `translate3d(0, ${item.endShift}px, 0)`;
          });
          dnd.folderAnimTimer = setTimeout(() => {
            dnd.folderAnimTimer = null;
            clearDndFolderAnim();
          }, maxDelay + 230);
        });
        return;
      }
    }

    if (chatListEl) void chatListEl.offsetHeight;
    dnd.instantRaf = requestAnimationFrame(() => {
      dnd.instantRaf = null;
      if (historyDrawer) historyDrawer.classList.remove('is-dnd-instant');
    });
  }

  function tickDndFrame(now) {
    if (!dnd.active) {
      dnd.frameRaf = null;
      return;
    }

    const dt = dnd.lastFrameTime
      ? Math.min(0.032, Math.max(0.004, (now - dnd.lastFrameTime) / 1000))
      : 1 / 60;
    dnd.lastFrameTime = now;

    // 1. Weighted spring-damper integration (4 substeps for identical feel at 60Hz & 120Hz ProMotion)
    const targetCoords = getGhostTargetCoords();
    const subDt = dt / 4;
    for (let s = 0; s < 4; s++) {
      const ay = DND_SPRING_KY * (targetCoords.y - dnd.ghostY) - DND_SPRING_CY * dnd.velY;
      dnd.velY += ay * subDt;
      dnd.ghostY += dnd.velY * subDt;

      const ax = DND_SPRING_KX * (targetCoords.x - dnd.ghostX) - DND_SPRING_CX * dnd.velX;
      dnd.velX += ax * subDt;
      dnd.ghostX += dnd.velX * subDt;
    }

    applyGhostTransform();

    // 2. Smooth edge auto-scroll when near top/bottom of history scroll container
    if (historyPanelScroll) {
      const rect = historyPanelScroll.getBoundingClientRect();
      const topBound = Math.max(rect.top, getHistoryVisibleTopY());
      const edge = 64;
      let delta = 0;
      if (dnd.clientY < topBound + edge) {
        const ratio = Math.min(1, (topBound + edge - dnd.clientY) / edge);
        delta = -Math.ceil(ratio * 9);
      } else if (dnd.clientY > rect.bottom - edge) {
        const ratio = Math.min(1, (dnd.clientY - (rect.bottom - edge)) / edge);
        delta = Math.ceil(ratio * 9);
      }
      if (delta !== 0) {
        historyPanelScroll.scrollTop += delta;
      }
    }

    // 3. Evaluate drop target from the physical ghost center so gap parting stays locked to visual mass
    const probeClientY = targetCoords.drawerTop + dnd.ghostY + (dnd.ghostHeight * 0.5);
    applyDropTargetVisuals(computeDropTarget(probeClientY), false, probeClientY);

    dnd.frameRaf = requestAnimationFrame(tickDndFrame);
  }

  function activateDragSession() {
    if (!dnd.pending || !dnd.sourceEl || !chatListEl || !historyDrawer) return;
    clearPendingChatTap();
    cancelNoteSwipe();
    closeChatPreviewIfOpen();

    const sourceType = dnd.sourceType;
    const sourceId = dnd.sourceId;
    const sourceEl = dnd.sourceEl;
    clearDndTimers();
    dnd.pending = false;
    sourceEl.classList.remove('is-hold-priming');

    let entries = [];
    if (isItemSelected(sourceType, sourceId) && getTotalSelectedCount() > 1) {
      entries = filterDragEntries(getSelectedEntriesInOrder());
    } else {
      const item = sourceType === 'folder' ? findFolderById(sourceId) : findChatById(sourceId);
      if (!item) return;
      entries = [{
        type: sourceType,
        id: sourceId,
        item,
        parentId: sourceType === 'folder' ? (item.parentId || null) : (item.folderId || null),
        pinned: Boolean(item.pinned)
      }];
    }
    if (entries.length === 0) return;

    const draggedKeys = new Set();
    const hiddenKeys = new Set();
    entries.forEach((e) => {
      const key = getItemKey(e.type, e.id);
      draggedKeys.add(key);
      hiddenKeys.add(key);
      if (e.type === 'folder') {
        const descFolders = getFolderDescendantIds(e.id);
        descFolders.forEach((fid) => hiddenKeys.add(getItemKey('folder', fid)));
        (state.chats || []).forEach((c) => {
          if (c && c.folderId && descFolders.has(c.folderId)) {
            hiddenKeys.add(getItemKey('chat', c.id));
          }
        });
      }
    });

    // Determine exact initial gap index BEFORE hiding dragged items so the lower block never jumps on lift
    const allDomRows = Array.from(chatListEl.querySelectorAll('.chat-item'));
    let initialGapIdx = 0;
    for (let i = 0; i < allDomRows.length; i++) {
      const el = allDomRows[i];
      if (el === sourceEl) break;
      const key = getItemKey(el.dataset.itemType || 'chat', el.dataset.itemId || el.dataset.chatId);
      if (!hiddenKeys.has(key)) initialGapIdx += 1;
    }

    const sourceRect = sourceEl.getBoundingClientRect();
    const dRect = historyDrawer.getBoundingClientRect();
    const listRect = chatListEl.getBoundingClientRect();
    const itemH = Math.max(46, Math.round(sourceRect.height || 50));
    const isMulti = entries.length > 1;
    const sourceParentId = sourceEl.dataset.parentId || null;
    const sourceDepth = Number(sourceEl.dataset.depth) || 0;

    dnd.active = true;
    dnd.settling = false;
    dnd.dragEntries = entries;
    dnd.draggedKeys = draggedKeys;
    dnd.hiddenKeys = hiddenKeys;
    dnd.autoExpandedFolderIds.clear();
    dnd.ghostWidth = Math.round(sourceRect.width);
    dnd.ghostHeight = itemH;
    dnd.listLeft = listRect.left - dRect.left;
    dnd.listWidth = listRect.width;
    dnd.originLeft = sourceRect.left - dRect.left;
    dnd.railBaseX = dnd.originLeft;
    dnd.ghostX = dnd.originLeft;
    dnd.ghostY = sourceRect.top - dRect.top;
    dnd.velX = 0;
    dnd.velY = 0;
    dnd.grabOffsetX = dnd.clientX - sourceRect.left;
    dnd.grabOffsetY = dnd.clientY - sourceRect.top;
    dnd.initialGapIdx = initialGapIdx;
    dnd.initialParentId = sourceParentId;
    dnd.hasMovedFromOrigin = false;
    dnd.fullGapShift = (isMulti ? itemH + 8 : itemH) + DND_ROW_GAP;
    dnd.compressedGapShift = Math.round(itemH * 0.72) + DND_ROW_GAP;
    dnd.gapShift = dnd.fullGapShift;
    dnd.currentTarget = null;
    dnd.lastFrameTime = 0;

    if (navigator.vibrate) {
      try { navigator.vibrate(14); } catch (_) {}
    }
    clearWindowSelection();

    // Build floating ghost card
    const ghost = document.createElement('div');
    ghost.className = `dnd-drag-ghost${isMulti ? ' is-multi' : ''}${sourceType === 'folder' ? ' is-folder-ghost' : ''}`;
    ghost.style.width = `${dnd.ghostWidth}px`;
    const cardWrap = document.createElement('div');
    cardWrap.className = 'dnd-drag-ghost-card';
    const shadowEl = document.createElement('div');
    shadowEl.className = 'dnd-drag-ghost-shadow';
    shadowEl.setAttribute('aria-hidden', 'true');
    cardWrap.appendChild(shadowEl);
    const clonedRow = sourceEl.cloneNode(true);
    clonedRow.classList.remove('is-hold-priming', 'is-drag-source', 'is-drop-into', 'is-folder-tail');
    clonedRow.style.marginLeft = '0';
    cardWrap.appendChild(clonedRow);
    if (isMulti) {
      const badge = document.createElement('div');
      badge.className = 'dnd-ghost-badge';
      badge.textContent = String(entries.length);
      cardWrap.appendChild(badge);
    }
    ghost.appendChild(cardWrap);
    historyDrawer.appendChild(ghost);
    dnd.ghostEl = ghost;

    // Frame-0 instant layout lock: hide dragged items and hold exact 100% slot height with zero jump
    historyDrawer.classList.add('is-dnd-instant');
    historyDrawer.classList.add('is-dragging-items');
    chatListEl.style.paddingBottom = `${dnd.fullGapShift * 2 + 28}px`;

    measureStaticRows();
    applyGhostTransform();
    applyDropTargetVisuals(buildInitialGapTarget(initialGapIdx, sourceParentId, sourceDepth), true);
    void chatListEl.offsetHeight;

    // Frame 1: enable spring transitions and elastically tuck the vacated hole down to ~72%
    dnd.instantRaf = requestAnimationFrame(() => {
      dnd.instantRaf = null;
      if (!dnd.active || !historyDrawer) return;
      historyDrawer.classList.remove('is-dnd-instant');
      void chatListEl.offsetHeight;
      if (!dnd.hasMovedFromOrigin && dnd.currentTarget && dnd.currentTarget.mode === 'gap' && dnd.currentTarget.gapIndex === dnd.initialGapIdx) {
        dnd.gapShift = dnd.compressedGapShift;
        applyDropTargetVisuals(dnd.currentTarget, true);
      }
    });

    dnd.frameRaf = requestAnimationFrame(tickDndFrame);
  }

  function commitDropTarget(target) {
    if (!target || dnd.dragEntries.length === 0) return;

    const moving = dnd.dragEntries.slice();
    const movingKeySet = dnd.draggedKeys;
    const oldParents = new Set(moving.map((e) => e.parentId || null));
    let foldersTouched = false;

    if (target.mode === 'into') {
      const targetFolderId = target.folderId;
      if (!canDropIntoFolder(targetFolderId)) return;

      const remainingTarget = getContainerChildren(targetFolderId).filter(
        (e) => !movingKeySet.has(getItemKey(e.type, e.id))
      );
      const pinnedRem = remainingTarget.filter((e) => e.pinned);
      const unpinnedRem = remainingTarget.filter((e) => !e.pinned);
      const movingPinned = moving.filter((e) => Boolean(e.item.pinned));
      const movingUnpinned = moving.filter((e) => !e.item.pinned);

      moving.forEach((e) => {
        if (e.type === 'folder') {
          e.item.parentId = targetFolderId;
          foldersTouched = true;
        } else {
          e.item.folderId = targetFolderId;
          persistChat(e.item);
        }
      });

      const merged = movingPinned.concat(pinnedRem, movingUnpinned, unpinnedRem);
      if (reindexContainer(targetFolderId, merged)) foldersTouched = true;

      oldParents.forEach((pid) => {
        if (pid === targetFolderId) return;
        const rem = getContainerChildren(pid);
        if (reindexContainer(pid, rem)) foldersTouched = true;
      });

      const targetFolder = findFolderById(targetFolderId);
      if (targetFolder) {
        targetFolder.updatedAt = Date.now();
        foldersTouched = true;
      }

      if (foldersTouched) persistFolders();
      saveNavState();
      persistSettings(true);
      showToast(moving.length === 1 ? 'Moved to folder' : `Moved to folder: ${moving.length}`);
      return;
    }

    // Gap drop: insert cleanly at target.position in targetParentId without auto-changing pinned state
    const targetParentId = target.parentId || null;
    if (targetParentId && !canDropIntoFolder(targetParentId)) return;

    const remainingTarget = getContainerChildren(targetParentId).filter(
      (e) => !movingKeySet.has(getItemKey(e.type, e.id))
    );

    let insertIdx = remainingTarget.length;
    if (target.position !== 'end' && target.refId) {
      const refKey = getItemKey(target.refType, target.refId);
      const foundIdx = remainingTarget.findIndex((e) => getItemKey(e.type, e.id) === refKey);
      if (foundIdx !== -1) {
        insertIdx = target.position === 'before' ? foundIdx : foundIdx + 1;
      }
    }

    const pinnedCountInTarget = remainingTarget.filter((e) => Boolean(e.pinned)).length;
    const hasUnpinnedMoving = moving.some((e) => !Boolean(e.item && e.item.pinned));
    if (hasUnpinnedMoving && insertIdx < pinnedCountInTarget) {
      insertIdx = pinnedCountInTarget;
    }

    moving.forEach((e) => {
      if (e.type === 'folder') {
        if ((e.item.parentId || null) !== targetParentId) {
          e.item.parentId = targetParentId;
          foldersTouched = true;
        }
      } else {
        const changed = (e.item.folderId || null) !== targetParentId;
        e.item.folderId = targetParentId;
        if (changed) persistChat(e.item);
      }
    });

    const nextOrdered = remainingTarget.slice(0, insertIdx).concat(moving, remainingTarget.slice(insertIdx));
    if (reindexContainer(targetParentId, nextOrdered)) foldersTouched = true;

    oldParents.forEach((pid) => {
      if (pid === targetParentId) return;
      const rem = getContainerChildren(pid);
      if (reindexContainer(pid, rem)) foldersTouched = true;
    });

    if (foldersTouched) persistFolders();
    saveNavState();
    persistSettings(true);
  }

  function finishDragSession() {
    detachDndTouchListeners();
    if (!dnd.active) {
      clearDndPending();
      return;
    }
    const finalTarget = dnd.currentTarget;
    clearDndTimers();
    dnd.active = false;
    dnd.currentTarget = null;
    suppressClickUntil = Date.now() + 360;

    if (!finalTarget || !dnd.ghostEl || !historyDrawer || !chatListEl) {
      const fallbackRes = resolveDropTargetForPinnedZone(finalTarget);
      finalizeDndSettle(fallbackRes.target, false);
      return;
    }

    dnd.settling = true;
    const dRect = historyDrawer.getBoundingClientRect();

    if (finalTarget.mode === 'into' && finalTarget.folderEl) {
      dnd.pendingSettleTarget = finalTarget;
      dnd.pendingSettleIntoFolder = true;
      const fRect = finalTarget.folderEl.getBoundingClientRect();
      const curGhostW = dnd.ghostEl.offsetWidth || dnd.ghostWidth;
      const destX = fRect.left - dRect.left + (fRect.width - curGhostW) * 0.5;
      const destY = fRect.top - dRect.top + (fRect.height - dnd.ghostHeight) * 0.5;

      // Close any residual gap and release folder highlight as ghost pulls in
      dnd.staticRows.forEach((r) => {
        if (r.el) r.el.style.setProperty('--dnd-shift', '0px');
      });
      finalTarget.folderEl.classList.remove('is-drop-into');
      dnd.prevTargetFolderEl = null;

      void dnd.ghostEl.offsetWidth;
      dnd.ghostEl.classList.add('is-settling-into');
      dnd.ghostEl.style.transform = `translate3d(${destX.toFixed(1)}px, ${destY.toFixed(1)}px, 0) rotate(0deg)`;

      dnd.settleTimer = setTimeout(() => {
        finalizeDndSettle(finalTarget, true);
      }, DND_SETTLE_MS);
      return;
    }

    // Gap drop: check pinned-zone boundary for unpinned items (shake pinned rows & fall below pins)
    const pinRes = resolveDropTargetForPinnedZone(finalTarget);
    const settleTarget = pinRes.target || finalTarget;
    const isPinRejected = Boolean(pinRes.rejected);
    dnd.pendingSettleTarget = settleTarget;
    dnd.pendingSettleIntoFolder = false;

    const rows = dnd.staticRows;
    const gapIdx = settleTarget.gapIndex;

    if (isPinRejected || dnd.gapShift !== dnd.fullGapShift) {
      dnd.gapShift = dnd.fullGapShift;
      for (let i = 0; i < rows.length; i++) {
        rows[i].el.style.setProperty('--dnd-shift', i >= gapIdx ? `${dnd.fullGapShift}px` : '0px');
      }
    }

    if (isPinRejected) {
      if (pinRes.pinnedRowEls.length > 0) {
        pinRes.pinnedRowEls.forEach((el) => {
          el.classList.remove('is-pin-reject-shake');
        });
        void chatListEl.offsetWidth;
        pinRes.pinnedRowEls.forEach((el) => {
          el.classList.add('is-pin-reject-shake');
        });
      }
      if (navigator.vibrate) {
        try { navigator.vibrate([10, 32, 10]); } catch (_) {}
      }
    }

    const listRect = chatListEl.getBoundingClientRect();
    let slotBaseTop = 0;
    if (gapIdx === 0) {
      slotBaseTop = 0;
    } else if (gapIdx < rows.length) {
      if ((settleTarget.depth || 0) > rows[gapIdx].depth) {
        slotBaseTop = rows[gapIdx - 1].baseBottom + DND_ROW_GAP;
      } else {
        slotBaseTop = rows[gapIdx].baseTop;
      }
    } else if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      const tailExtra = (settleTarget.depth || 0) < lastRow.depth
        ? (lastRow.type === 'folder' ? 10 : 21)
        : 0;
      slotBaseTop = lastRow.baseBottom + DND_ROW_GAP + tailExtra;
    }

    const indentPx = Math.min(settleTarget.depth || 0, 5) * 16;
    const destWidth = Math.max(120, Math.round(listRect.width - indentPx));
    const destX = listRect.left - dRect.left + indentPx;
    const destY = listRect.top - dRect.top + slotBaseTop;

    void dnd.ghostEl.offsetWidth;
    dnd.ghostEl.classList.add('is-settling');
    if (isPinRejected) {
      dnd.ghostEl.classList.add('is-settling-rejected');
    }
    dnd.ghostEl.style.width = `${destWidth}px`;
    dnd.ghostEl.style.transform = `translate3d(${destX.toFixed(1)}px, ${destY.toFixed(1)}px, 0) rotate(0deg)`;

    dnd.settleTimer = setTimeout(() => {
      finalizeDndSettle(settleTarget, false);
    }, isPinRejected ? DND_REJECT_SETTLE_MS : DND_SETTLE_MS);
  }

  function findTrackedTouch(touchList) {
    if (!touchList || touchList.length === 0) return null;
    if (dnd.touchId === null) return touchList[0];
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i].identifier === dnd.touchId) return touchList[i];
    }
    return null;
  }

  function scheduleUsedTouchReset() {
    clearTimeout(dnd.touchResetTimer);
    dnd.touchResetTimer = setTimeout(() => {
      dnd.touchResetTimer = null;
      dnd.usedTouch = false;
    }, 350);
  }

  function onDndTouchMove(e) {
    if (noteSwipe.locked) return;
    if (e === dnd.lastTouchEvent) return;
    if (!dnd.pending && !dnd.active) return;
    const t = findTrackedTouch(e.touches);
    if (!t) return;
    dnd.lastTouchEvent = e;
    if (dnd.active) e.preventDefault();
    handleDndMove(t.clientX, t.clientY);
  }

  function onDndTouchEnd(e) {
    if (e === dnd.lastTouchEvent) return;
    if (!dnd.pending && !dnd.active) return;
    const ended = findTrackedTouch(e.changedTouches);
    if (!ended && e.touches && e.touches.length > 0) return;
    dnd.lastTouchEvent = e;
    if (dnd.active) e.preventDefault();
    finishDragSession();
    scheduleUsedTouchReset();
  }

  function onDndTouchCancel(e) {
    if (e === dnd.lastTouchEvent) return;
    if (!dnd.pending && !dnd.active) return;
    dnd.lastTouchEvent = e;
    cancelDndSession();
    clearTimeout(dnd.touchResetTimer);
    dnd.touchResetTimer = null;
    dnd.usedTouch = false;
  }

  function beginDndHold(rowEl, type, id, clientX, clientY, isTouch, pointerId, touchId = null, touchTarget = null) {
    if (state.micState !== 'idle' || dnd.active || dragSelect.active || isSearchActive() || isColorFilterActive()) return;
    if (folderAnim.pendingCollapseFolderId) flushFolderAnim(false);
    if (dnd.settling) flushDndSettleIfNeeded();
    clearDndPending();
    clearTimeout(dnd.touchResetTimer);
    dnd.touchResetTimer = null;
    dnd.pending = true;
    dnd.usedTouch = isTouch;
    dnd.pointerId = pointerId;
    dnd.startX = clientX;
    dnd.startY = clientY;
    dnd.clientX = clientX;
    dnd.clientY = clientY;
    dnd.sourceEl = rowEl;
    dnd.sourceType = type;
    dnd.sourceId = id;

    if (isTouch) {
      dnd.touchId = touchId;
      attachDndTouchListeners(touchTarget);
    }

    dnd.primeTimer = setTimeout(() => {
      if (dnd.pending && dnd.sourceEl) {
        dnd.sourceEl.classList.add('is-hold-priming');
      }
    }, DND_PRIME_MS);

    dnd.holdTimer = setTimeout(() => {
      if (dnd.pending) activateDragSession();
    }, DND_HOLD_MS);
  }

  function handleDndMove(clientX, clientY) {
    dnd.clientX = clientX;
    dnd.clientY = clientY;
    if (dnd.pending) {
      const dx = clientX - dnd.startX;
      const dy = clientY - dnd.startY;
      if (Math.hypot(dx, dy) > DND_CANCEL_DIST) {
        clearDndPending();
      }
    }
  }

  /* =========================================================================
     HORIZONTAL SWIPE ON CHAT ROW -> OPEN NOTE MODE (PRESERVES SELECTION)
     Zone: left edge of chat row up to pin indicator (incl. pin), strictly clear
     of right selector column; completely ignored during press-and-hold.
     ========================================================================= */
  const NOTE_SWIPE_LOCK_PX = 10;
  const NOTE_SWIPE_THRESHOLD_PX = 52;
  const NOTE_SWIPE_FLICK_MIN_PX = 30;
  const NOTE_SWIPE_FLICK_VELOCITY = 0.42;
  const NOTE_SWIPE_HOLD_CUTOFF_MS = 180;

  const noteSwipe = {
    tracking: false,
    locked: false,
    armed: false,
    hapticFired: false,
    usedTouch: false,
    touchId: null,
    pointerId: null,
    rowEl: null,
    chatId: null,
    startX: 0,
    startY: 0,
    startTime: 0,
    hadDndHold: false,
    lastX: 0,
    lastTime: 0,
    vx: 0,
    renderX: 0,
    underlayEl: null,
    underlayBadgeEl: null,
    commitTimer: null,
    settleTimer: null,
    touchResetTimer: null
  };

  function removeNoteSwipeUnderlay() {
    if (noteSwipe.underlayEl && noteSwipe.underlayEl.parentNode) {
      noteSwipe.underlayEl.parentNode.removeChild(noteSwipe.underlayEl);
    }
    noteSwipe.underlayEl = null;
    noteSwipe.underlayBadgeEl = null;
    [historyPinnedListEl, chatListEl].forEach((host) => {
      if (!host) return;
      host.querySelectorAll('.note-swipe-underlay').forEach((el) => {
        if (el.parentNode) el.parentNode.removeChild(el);
      });
    });
  }

  function mountNoteSwipeUnderlay(rowEl) {
    removeNoteSwipeUnderlay();
    const hostList = rowEl && rowEl.parentElement;
    if (!hostList || !rowEl || !rowEl.isConnected) return;
    const underlay = document.createElement('div');
    underlay.className = 'note-swipe-underlay';
    underlay.setAttribute('aria-hidden', 'true');
    underlay.style.left = `${rowEl.offsetLeft}px`;
    underlay.style.top = `${rowEl.offsetTop}px`;
    underlay.style.width = `${rowEl.offsetWidth}px`;
    underlay.style.height = `${rowEl.offsetHeight}px`;

    const badge = document.createElement('div');
    badge.className = 'note-swipe-underlay-badge';
    badge.dataset.side = 'left';
    badge.innerHTML = `${NOTE_SWIPE_PENCIL_ICON}<span class="note-swipe-underlay-lbl">Note<br>Mode</span>`;
    underlay.appendChild(badge);

    hostList.appendChild(underlay);
    noteSwipe.underlayEl = underlay;
    noteSwipe.underlayBadgeEl = badge;
  }

  function updateNoteSwipeUnderlay(renderX, armed) {
    const badge = noteSwipe.underlayBadgeEl;
    if (!badge) return;
    const absX = Math.abs(renderX);
    const side = renderX >= 0 ? 'left' : 'right';
    badge.dataset.side = side;
    badge.classList.toggle('is-armed', Boolean(armed));

    const progress = Math.max(0, Math.min(1, (absX - 6) / 42));
    const scale = armed ? 1.05 : (0.82 + 0.18 * progress);
    const extraDrift = absX > 56 ? (absX - 56) * 0.45 : 0;
    const driftX = side === 'left' ? extraDrift : -extraDrift;
    badge.style.opacity = progress.toFixed(3);
    badge.style.transform = `translate3d(${driftX.toFixed(1)}px, 0, 0) scale(${scale.toFixed(3)})`;
  }

  function isPointInNoteSwipeZone(rowEl, clientX) {
    if (!rowEl) return false;
    const rowRect = rowEl.getBoundingClientRect();
    if (!rowRect || rowRect.width <= 0) return false;
    if (clientX < rowRect.left) return false;

    const checkCol = rowEl.querySelector('.chat-check-col');
    const checkLeft = checkCol ? checkCol.getBoundingClientRect().left : (rowRect.right - 36);
    // Keep a safe buffer left of the 36px checkbox column so thumb swipes never hit the selector
    let maxX = checkLeft - 8;

    const activeBadge = rowEl.querySelector('.chat-active-badge');
    if (activeBadge) {
      const abRect = activeBadge.getBoundingClientRect();
      if (abRect.width > 0) maxX = Math.min(maxX, abRect.left);
    }

    const pinEl = rowEl.querySelector('.chat-pin-indicator');
    if (pinEl) {
      const pinRect = pinEl.getBoundingClientRect();
      if (pinRect.width > 0) {
        maxX = Math.min(checkLeft - 4, pinRect.right);
      }
    }

    return clientX <= maxX;
  }

  function clearNoteSwipeTimers() {
    if (noteSwipe.commitTimer) {
      clearTimeout(noteSwipe.commitTimer);
      noteSwipe.commitTimer = null;
    }
    if (noteSwipe.settleTimer) {
      clearTimeout(noteSwipe.settleTimer);
      noteSwipe.settleTimer = null;
    }
  }

  function clearNoteSwipeRowStyles(rowEl) {
    if (!rowEl) return;
    rowEl.classList.remove('is-note-swiping', 'is-note-swipe-armed', 'is-note-swipe-commit', 'is-note-swipe-settling');
    rowEl.style.removeProperty('--note-swipe-x');
  }

  function resetNoteSwipeTracking() {
    noteSwipe.tracking = false;
    noteSwipe.locked = false;
    noteSwipe.armed = false;
    noteSwipe.hapticFired = false;
    noteSwipe.touchId = null;
    noteSwipe.pointerId = null;
    noteSwipe.rowEl = null;
    noteSwipe.chatId = null;
    noteSwipe.startX = 0;
    noteSwipe.startY = 0;
    noteSwipe.startTime = 0;
    noteSwipe.hadDndHold = false;
    noteSwipe.lastX = 0;
    noteSwipe.lastTime = 0;
    noteSwipe.vx = 0;
    noteSwipe.renderX = 0;
  }

  function cancelNoteSwipe() {
    clearNoteSwipeTimers();
    if (noteSwipe.rowEl) {
      clearNoteSwipeRowStyles(noteSwipe.rowEl);
    }
    queryAllHistoryRows('.chat-item.is-note-swiping, .chat-item.is-note-swipe-commit, .chat-item.is-note-swipe-settling').forEach((el) => {
      clearNoteSwipeRowStyles(el);
    });
    removeNoteSwipeUnderlay();
    resetNoteSwipeTracking();
  }

  function scheduleNoteSwipeTouchReset() {
    clearTimeout(noteSwipe.touchResetTimer);
    noteSwipe.touchResetTimer = setTimeout(() => {
      noteSwipe.touchResetTimer = null;
      noteSwipe.usedTouch = false;
    }, 350);
  }

  function findNoteSwipeTouch(touchList) {
    if (!touchList || touchList.length === 0) return null;
    if (noteSwipe.touchId === null) return touchList[0];
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i].identifier === noteSwipe.touchId) return touchList[i];
    }
    return null;
  }

  function beginNoteSwipe(rowEl, chatId, clientX, clientY, isTouch, pointerId, touchId = null) {
    if (
      state.micState !== 'idle' ||
      eyedropperActive ||
      isChatPreviewOpen() ||
      dnd.active ||
      dnd.settling ||
      dragSelect.active
    ) {
      return;
    }
    if (!isPointInNoteSwipeZone(rowEl, clientX)) return;

    cancelNoteSwipe();
    clearTimeout(noteSwipe.touchResetTimer);
    noteSwipe.touchResetTimer = null;
    const now = Date.now();
    noteSwipe.tracking = true;
    noteSwipe.locked = false;
    noteSwipe.armed = false;
    noteSwipe.hapticFired = false;
    noteSwipe.usedTouch = isTouch;
    noteSwipe.touchId = touchId;
    noteSwipe.pointerId = pointerId;
    noteSwipe.rowEl = rowEl;
    noteSwipe.chatId = chatId;
    noteSwipe.startX = clientX;
    noteSwipe.startY = clientY;
    noteSwipe.startTime = now;
    noteSwipe.hadDndHold = Boolean(dnd.pending);
    noteSwipe.lastX = clientX;
    noteSwipe.lastTime = now;
    noteSwipe.vx = 0;
    noteSwipe.renderX = 0;
  }

  function moveNoteSwipe(clientX, clientY, ev) {
    if (!noteSwipe.tracking || !noteSwipe.rowEl) return false;
    if (dnd.active || dnd.settling || dragSelect.active || eyedropperActive || isChatPreviewOpen()) {
      cancelNoteSwipe();
      return false;
    }

    const dx = clientX - noteSwipe.startX;
    const dy = clientY - noteSwipe.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (!noteSwipe.locked) {
      // Once press-and-hold has held past cutoff, DnD owns the gesture — never listen for swipe
      if ((dnd.pending || noteSwipe.hadDndHold) && (Date.now() - noteSwipe.startTime) >= NOTE_SWIPE_HOLD_CUTOFF_MS) {
        resetNoteSwipeTracking();
        return false;
      }
      if (absY >= NOTE_SWIPE_LOCK_PX && absY >= absX) {
        resetNoteSwipeTracking();
        return false;
      }
      if (absX < NOTE_SWIPE_LOCK_PX || absX <= absY * 1.25) {
        return false;
      }
      noteSwipe.locked = true;
      clearDndPending();
      clearPendingChatTap();
      clearWindowSelection();
      noteSwipe.rowEl.classList.remove('is-note-swipe-settling', 'is-note-swipe-commit');
      noteSwipe.rowEl.classList.add('is-note-swiping');
      mountNoteSwipeUnderlay(noteSwipe.rowEl);
    }

    if (ev && ev.cancelable) {
      ev.preventDefault();
    }

    const now = Date.now();
    const dt = Math.max(1, now - noteSwipe.lastTime);
    noteSwipe.vx = (clientX - noteSwipe.lastX) / dt;
    noteSwipe.lastX = clientX;
    noteSwipe.lastTime = now;

    const sign = dx >= 0 ? 1 : -1;
    let renderAbs;
    if (absX <= NOTE_SWIPE_THRESHOLD_PX) {
      renderAbs = absX * 0.94;
    } else {
      renderAbs = NOTE_SWIPE_THRESHOLD_PX * 0.94 + (absX - NOTE_SWIPE_THRESHOLD_PX) * 0.28;
    }
    renderAbs = Math.min(92, renderAbs);
    noteSwipe.renderX = sign * renderAbs;
    noteSwipe.rowEl.style.setProperty('--note-swipe-x', `${noteSwipe.renderX.toFixed(1)}px`);

    if (!noteSwipe.armed && absX >= NOTE_SWIPE_THRESHOLD_PX) {
      noteSwipe.armed = true;
      noteSwipe.rowEl.classList.add('is-note-swipe-armed');
      if (!noteSwipe.hapticFired) {
        noteSwipe.hapticFired = true;
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      }
    } else if (noteSwipe.armed && absX < NOTE_SWIPE_THRESHOLD_PX - 12) {
      noteSwipe.armed = false;
      noteSwipe.rowEl.classList.remove('is-note-swipe-armed');
    }

    updateNoteSwipeUnderlay(noteSwipe.renderX, noteSwipe.armed);

    return true;
  }

  function endNoteSwipe(ev) {
    if (!noteSwipe.tracking) return false;
    const wasLocked = noteSwipe.locked;
    const rowEl = noteSwipe.rowEl;
    const targetChatId = noteSwipe.chatId;
    const dx = noteSwipe.lastX - noteSwipe.startX;
    const sign = dx >= 0 ? 1 : -1;
    const renderX = noteSwipe.renderX;
    const isFlick = Math.abs(dx) >= NOTE_SWIPE_FLICK_MIN_PX && Math.abs(noteSwipe.vx) >= NOTE_SWIPE_FLICK_VELOCITY;
    const shouldOpen = wasLocked && Boolean(targetChatId) && (noteSwipe.armed || isFlick);
    const hapticAlreadyFired = noteSwipe.hapticFired;

    resetNoteSwipeTracking();

    if (!wasLocked) return false;

    suppressClickUntil = Date.now() + 450;
    if (ev && ev.cancelable) {
      ev.preventDefault();
    }

    if (!rowEl || !rowEl.isConnected) return true;

    if (shouldOpen) {
      if (!hapticAlreadyFired) {
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (_) {}
      }
      const kickAbs = Math.min(96, Math.max(66, Math.abs(renderX) + 14));
      const kickX = sign * kickAbs;
      rowEl.classList.remove('is-note-swiping');
      rowEl.classList.add('is-note-swipe-commit', 'is-note-swipe-armed');
      rowEl.style.setProperty('--note-swipe-x', `${kickX.toFixed(1)}px`);
      updateNoteSwipeUnderlay(kickX, true);

      clearNoteSwipeTimers();
      noteSwipe.commitTimer = setTimeout(() => {
        noteSwipe.commitTimer = null;
        if (noteSwipe.underlayEl) {
          noteSwipe.underlayEl.classList.add('is-fading');
        }
        if (rowEl && rowEl.isConnected) {
          rowEl.classList.remove('is-note-swipe-commit', 'is-note-swipe-armed');
          rowEl.classList.add('is-note-swipe-settling');
          rowEl.style.setProperty('--note-swipe-x', '0px');
          noteSwipe.settleTimer = setTimeout(() => {
            noteSwipe.settleTimer = null;
            clearNoteSwipeRowStyles(rowEl);
            removeNoteSwipeUnderlay();
          }, 270);
        } else {
          removeNoteSwipeUnderlay();
        }
        if (
          state.micState === 'idle' &&
          !dnd.active &&
          !dnd.settling &&
          historyDrawer &&
          historyDrawer.classList.contains('open') &&
          APP.feed &&
          typeof APP.feed.openPreview === 'function'
        ) {
          APP.feed.openPreview(targetChatId);
        }
      }, 95);
    } else {
      if (noteSwipe.underlayEl) {
        noteSwipe.underlayEl.classList.add('is-fading');
      }
      rowEl.classList.remove('is-note-swiping', 'is-note-swipe-armed');
      rowEl.classList.add('is-note-swipe-settling');
      rowEl.style.setProperty('--note-swipe-x', '0px');
      clearNoteSwipeTimers();
      noteSwipe.settleTimer = setTimeout(() => {
        noteSwipe.settleTimer = null;
        clearNoteSwipeRowStyles(rowEl);
        removeNoteSwipeUnderlay();
      }, 270);
    }

    return true;
  }

  /* Global listeners for Swipe-Select, Horizontal Note-Swipe, and Press-and-Hold Drag-and-Drop */
  window.addEventListener('pointermove', (e) => {
    if (dragSelect.active && !dragSelect.usedTouch) {
      moveDragSelect(e.clientX, e.clientY);
      return;
    }
    if (noteSwipe.tracking && !noteSwipe.usedTouch && !dnd.active) {
      if (noteSwipe.pointerId === null || e.pointerId === noteSwipe.pointerId) {
        if (moveNoteSwipe(e.clientX, e.clientY, e)) return;
      }
    }
    if ((dnd.pending || dnd.active) && !dnd.usedTouch) {
      if (dnd.pointerId !== null && e.pointerId !== dnd.pointerId) return;
      if (dnd.active) e.preventDefault();
      handleDndMove(e.clientX, e.clientY);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (dragSelect.active && !dragSelect.usedTouch) {
      endDragSelect();
    }
    if (noteSwipe.tracking && !noteSwipe.usedTouch) {
      if (noteSwipe.pointerId === null || e.pointerId === noteSwipe.pointerId) {
        endNoteSwipe(e);
      }
    }
    if ((dnd.pending || dnd.active) && !dnd.usedTouch) {
      if (dnd.pointerId !== null && e.pointerId !== dnd.pointerId) return;
      finishDragSession();
    }
  });

  window.addEventListener('pointercancel', () => {
    if (dragSelect.active) endDragSelect();
    if (noteSwipe.tracking) cancelNoteSwipe();
    if (dnd.pending || dnd.active) cancelDndSession();
  });

  if (historyPanelScroll) {
    historyPanelScroll.addEventListener('scroll', () => {
      if (dnd.pending) clearDndPending();
      if (noteSwipe.tracking && !noteSwipe.locked) resetNoteSwipeTracking();
      if (pendingChatTap) clearPendingChatTap();
      lastSelectorTap = null;
    }, { passive: true });
  }

  if (historyDrawer) {
    historyDrawer.addEventListener('touchmove', (e) => {
      if (dragSelect.active) {
        e.preventDefault();
        const t = e.touches[0];
        if (t) moveDragSelect(t.clientX, t.clientY);
        return;
      }
      if (noteSwipe.tracking && noteSwipe.usedTouch && !dnd.active) {
        const t = findNoteSwipeTouch(e.touches);
        if (t && moveNoteSwipe(t.clientX, t.clientY, e)) {
          return;
        }
      }
      onDndTouchMove(e);
    }, { passive: false });
  }

  window.addEventListener('touchend', (e) => {
    if (dragSelect.active) {
      endDragSelect();
      setTimeout(() => { dragSelect.usedTouch = false; }, 350);
    }
    if (noteSwipe.tracking && noteSwipe.usedTouch) {
      const ended = findNoteSwipeTouch(e.changedTouches);
      if (ended || !e.touches || e.touches.length === 0) {
        endNoteSwipe(e);
        scheduleNoteSwipeTouchReset();
      }
    }
    onDndTouchEnd(e);
  }, { passive: false });

  window.addEventListener('touchcancel', (e) => {
    if (dragSelect.active) {
      endDragSelect();
      dragSelect.usedTouch = false;
    }
    if (noteSwipe.tracking) {
      cancelNoteSwipe();
      clearTimeout(noteSwipe.touchResetTimer);
      noteSwipe.touchResetTimer = null;
      noteSwipe.usedTouch = false;
    }
    onDndTouchCancel(e);
  }, { passive: true });

  /* =========================================================================
     FOLDER EXPAND / COLLAPSE CASCADE ANIMATION (FLAT-TREE FLIP)
     ========================================================================= */
  const folderAnim = {
    timer: null,
    rafId: null,
    pendingCollapseFolderId: null,
    activeEls: []
  };

  function clearFolderAnimStyles() {
    folderAnim.activeEls.forEach((el) => {
      if (!el) return;
      el.classList.remove('is-folder-anim-anchor', 'is-folder-entering', 'is-folder-leaving', 'is-folder-shifting');
      el.style.transform = '';
      el.style.opacity = '';
      el.style.transition = '';
      el.style.transitionDelay = '';
    });
    folderAnim.activeEls = [];
  }

  function flushFolderAnim(skipRender = false) {
    if (folderAnim.timer) {
      clearTimeout(folderAnim.timer);
      folderAnim.timer = null;
    }
    if (folderAnim.rafId) {
      cancelAnimationFrame(folderAnim.rafId);
      folderAnim.rafId = null;
    }
    clearFolderAnimStyles();
    if (folderAnim.pendingCollapseFolderId) {
      const pendingId = folderAnim.pendingCollapseFolderId;
      folderAnim.pendingCollapseFolderId = null;
      state.expandedFolderIds.delete(pendingId);
      clearFolderSubtreeSelections(pendingId);
      saveNavState();
      if (!skipRender) {
        renderChatList();
      }
    }
  }

  function getVisibleSubtreePartition(folderId) {
    if (!chatListEl) return { anchorEl: null, subtreeRows: [], belowRows: [] };
    const rows = Array.from(chatListEl.querySelectorAll('.chat-item'));
    const anchorIdx = rows.findIndex(
      (el) => el.dataset.itemType === 'folder' && el.dataset.itemId === folderId
    );
    if (anchorIdx === -1) return { anchorEl: null, subtreeRows: [], belowRows: [] };

    const anchorEl = rows[anchorIdx];
    const anchorDepth = Number(anchorEl.dataset.depth) || 0;
    const subtreeRows = [];
    let i = anchorIdx + 1;
    while (i < rows.length && (Number(rows[i].dataset.depth) || 0) > anchorDepth) {
      subtreeRows.push(rows[i]);
      i += 1;
    }
    const belowRows = rows.slice(i);
    return { anchorEl, subtreeRows, belowRows };
  }

  function toggleFolderAnimated(folderId) {
    if (!folderId) return;
    if (!chatListEl || dnd.active || dnd.settling) {
      flushFolderAnim(true);
      if (state.expandedFolderIds.has(folderId)) {
        state.expandedFolderIds.delete(folderId);
        clearFolderSubtreeSelections(folderId);
      } else {
        state.expandedFolderIds.add(folderId);
      }
      saveNavState();
      renderChatList();
      return;
    }

    // Rapid tap on the same folder while it is mid-collapse: cancel collapse and snap cleanly open
    if (folderAnim.pendingCollapseFolderId === folderId) {
      if (folderAnim.timer) {
        clearTimeout(folderAnim.timer);
        folderAnim.timer = null;
      }
      if (folderAnim.rafId) {
        cancelAnimationFrame(folderAnim.rafId);
        folderAnim.rafId = null;
      }
      folderAnim.pendingCollapseFolderId = null;
      clearFolderAnimStyles();
      renderChatList();
      return;
    }

    if (folderAnim.timer || folderAnim.rafId || folderAnim.pendingCollapseFolderId) {
      flushFolderAnim(false);
    }

    const wasExpanded = state.expandedFolderIds.has(folderId);

    if (!wasExpanded) {
      const prevTops = new Map();
      chatListEl.querySelectorAll('.chat-item').forEach((el) => {
        const key = getItemKey(el.dataset.itemType || 'chat', el.dataset.itemId || el.dataset.chatId);
        prevTops.set(key, el.offsetTop);
      });

      state.expandedFolderIds.add(folderId);
      saveNavState();
      renderChatList();

      const { anchorEl, subtreeRows, belowRows } = getVisibleSubtreePartition(folderId);
      if (!anchorEl) return;

      // Start the 3D blue flap closed on frame 0 so it smoothly hinges open over the white paper sheet
      anchorEl.classList.add('is-flap-closed');

      if (subtreeRows.length === 0) {
        void anchorEl.offsetWidth;
        folderAnim.rafId = requestAnimationFrame(() => {
          folderAnim.rafId = null;
          anchorEl.classList.remove('is-flap-closed');
        });
        return;
      }

      const anchorTop = anchorEl.offsetTop;
      const activeEls = [anchorEl];
      const shiftedBelow = [];

      anchorEl.classList.add('is-folder-anim-anchor');

      subtreeRows.forEach((el) => {
        const startDy = Math.max(-220, anchorTop - el.offsetTop);
        el.style.transition = 'none';
        el.style.opacity = '0';
        el.style.transform = `translate3d(0, ${startDy}px, 0) scale(0.96)`;
        activeEls.push(el);
      });

      belowRows.forEach((el) => {
        const key = getItemKey(el.dataset.itemType || 'chat', el.dataset.itemId || el.dataset.chatId);
        const oldTop = prevTops.get(key);
        if (typeof oldTop === 'number') {
          const dy = oldTop - el.offsetTop;
          if (Math.abs(dy) >= 1) {
            el.style.transition = 'none';
            el.style.transform = `translate3d(0, ${dy}px, 0)`;
            shiftedBelow.push(el);
            activeEls.push(el);
          }
        }
      });

      folderAnim.activeEls = activeEls;
      void chatListEl.offsetHeight;

      folderAnim.rafId = requestAnimationFrame(() => {
        folderAnim.rafId = null;
        anchorEl.classList.remove('is-flap-closed');
        let maxDelay = 0;
        subtreeRows.forEach((el, idx) => {
          const delayMs = Math.min(idx, 7) * 18;
          if (delayMs > maxDelay) maxDelay = delayMs;
          el.style.transition = '';
          el.style.transitionDelay = `${delayMs}ms`;
          el.classList.add('is-folder-entering');
          el.style.opacity = '1';
          el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        });

        shiftedBelow.forEach((el) => {
          el.style.transition = '';
          el.classList.add('is-folder-shifting');
          el.style.transform = 'translate3d(0, 0, 0)';
        });

        folderAnim.timer = setTimeout(() => {
          folderAnim.timer = null;
          clearFolderAnimStyles();
        }, maxDelay + 310);
      });
      return;
    }

    // Collapsing an expanded folder: clear any selections inside this folder and nested subfolders
    clearFolderSubtreeSelections(folderId);
    const { anchorEl, subtreeRows, belowRows } = getVisibleSubtreePartition(folderId);
    if (!anchorEl) {
      state.expandedFolderIds.delete(folderId);
      saveNavState();
      renderChatList();
      return;
    }
    if (subtreeRows.length === 0) {
      state.expandedFolderIds.delete(folderId);
      saveNavState();
      anchorEl.classList.remove('is-expanded');
      return;
    }

    const anchorTop = anchorEl.offsetTop;
    const anchorDepth = Number(anchorEl.dataset.depth) || 0;
    let collapseShift = 0;
    if (belowRows.length > 0) {
      const firstBelow = belowRows[0];
      const firstBelowDepth = Number(firstBelow.dataset.depth) || 0;
      const becomesTail = anchorDepth > 0 && firstBelowDepth < anchorDepth;
      const gapAfterAnchor = DND_ROW_GAP + (becomesTail ? 16 : 0);
      const targetFirstBelowTop = anchorTop + anchorEl.offsetHeight + gapAfterAnchor;
      collapseShift = Math.max(0, firstBelow.offsetTop - targetFirstBelowTop);
    }

    // Smooth 3D flap close (CSS transition on .folder-svg-flap)
    anchorEl.classList.remove('is-expanded');
    anchorEl.classList.add('is-folder-anim-anchor');

    folderAnim.pendingCollapseFolderId = folderId;
    folderAnim.activeEls = [anchorEl].concat(subtreeRows, belowRows);

    let maxDelay = 0;
    const totalLeaving = subtreeRows.length;
    subtreeRows.forEach((el, idx) => {
      const revIdx = Math.min(totalLeaving - 1 - idx, 6);
      const delayMs = Math.max(0, revIdx) * 12;
      if (delayMs > maxDelay) maxDelay = delayMs;
      const targetDy = Math.max(-220, anchorTop - el.offsetTop);
      el.classList.add('is-folder-leaving');
      el.style.transitionDelay = `${delayMs}ms`;
      el.style.transform = `translate3d(0, ${targetDy}px, 0) scale(0.96)`;
      el.style.opacity = '0';
    });

    if (collapseShift > 0) {
      belowRows.forEach((el) => {
        el.classList.add('is-folder-shifting');
        el.style.transform = `translate3d(0, ${-collapseShift}px, 0)`;
      });
    }

    folderAnim.timer = setTimeout(() => {
      folderAnim.timer = null;
      folderAnim.pendingCollapseFolderId = null;
      folderAnim.activeEls = [];
      state.expandedFolderIds.delete(folderId);
      saveNavState();
      renderChatList();
    }, maxDelay + 225);
  }

  /* =========================================================================
     FLAT TREE RENDERER (GLOBAL PINNED LIVE LINKS + FOLDERS & CHATS)
     ========================================================================= */
  function buildGlobalPinnedEntries() {
    const allEntries = buildFullTreeEntries(false);
    const pinnedRoots = [];
    const seenRootKeys = new Set();

    for (let i = 0; i < allEntries.length; i++) {
      const e = allEntries[i];
      if (!e || !e.item || !e.item.pinned) continue;
      const key = getItemKey(e.type, e.id);
      if (seenRootKeys.has(key)) continue;
      seenRootKeys.add(key);
      pinnedRoots.push(e);
    }

    const validPinnedFolderIds = new Set(
      (state.folders || []).filter((f) => Boolean(f)).map((f) => f.id)
    );
    Array.from(pinnedLinkExpandedFolderIds).forEach((fid) => {
      if (!validPinnedFolderIds.has(fid)) pinnedLinkExpandedFolderIds.delete(fid);
    });

    const rows = [];
    function emitLinkSubtree(folderId, depth, trailSet) {
      const children = getContainerChildren(folderId);
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (ch.type === 'folder') {
          if (trailSet.has(ch.id)) continue;
          const expanded = pinnedLinkExpandedFolderIds.has(ch.id);
          rows.push({
            type: 'folder',
            id: ch.id,
            item: ch.item,
            parentId: folderId,
            depth,
            pinned: Boolean(ch.item.pinned),
            expanded,
            isPinnedLink: true,
            isPinnedRoot: false
          });
          if (expanded) {
            const nextTrail = new Set(trailSet);
            nextTrail.add(ch.id);
            emitLinkSubtree(ch.id, depth + 1, nextTrail);
          }
        } else {
          rows.push({
            type: 'chat',
            id: ch.id,
            item: ch.item,
            parentId: folderId,
            depth,
            pinned: Boolean(ch.item.pinned),
            expanded: false,
            isPinnedLink: true,
            isPinnedRoot: false
          });
        }
      }
    }

    for (let i = 0; i < pinnedRoots.length; i++) {
      const root = pinnedRoots[i];
      const isFolder = root.type === 'folder';
      const expanded = isFolder && pinnedLinkExpandedFolderIds.has(root.id);
      rows.push({
        type: root.type,
        id: root.id,
        item: root.item,
        parentId: null,
        depth: 1,
        pinned: true,
        expanded,
        isPinnedLink: true,
        isPinnedRoot: true
      });
      if (expanded) {
        emitLinkSubtree(root.id, 2, new Set([root.id]));
      }
    }

    return { rootCount: pinnedRoots.length, entries: rows };
  }

  function attachRowInteractions(row, mainArea, checkCol, type, id, onMainClick, opts = {}) {
    const isPinnedLink = Boolean(opts && opts.isPinnedLink);
    const hostListEl = (opts && opts.hostListEl) || chatListEl;

    mainArea.addEventListener('click', (e) => {
      if (Date.now() < suppressClickUntil || dnd.active || noteSwipe.locked) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      onMainClick();
    });

    if (type === 'chat') {
      row.addEventListener('touchstart', (e) => {
        if (eyedropperActive) return;
        if (e.target && e.target.closest && e.target.closest('.chat-check-col')) return;
        if (e.touches.length !== 1) {
          cancelNoteSwipe();
          return;
        }
        const t = e.touches[0];
        beginNoteSwipe(row, id, t.clientX, t.clientY, true, null, t.identifier);
      }, { passive: true });

      row.addEventListener('pointerdown', (e) => {
        if (eyedropperActive) return;
        if (e.target && e.target.closest && e.target.closest('.chat-check-col')) return;
        if (e.pointerType === 'touch' || noteSwipe.usedTouch || e.button !== 0) return;
        beginNoteSwipe(row, id, e.clientX, e.clientY, false, e.pointerId);
      });
    }

    if (!isPinnedLink) {
      mainArea.addEventListener('touchstart', (e) => {
        if (eyedropperActive) return;
        if (e.touches.length !== 1) {
          clearDndPending();
          return;
        }
        const t = e.touches[0];
        beginDndHold(row, type, id, t.clientX, t.clientY, true, null, t.identifier, e.target);
      }, { passive: true });

      mainArea.addEventListener('pointerdown', (e) => {
        if (eyedropperActive) return;
        if (e.pointerType === 'touch' || dnd.usedTouch || e.button !== 0) return;
        beginDndHold(row, type, id, e.clientX, e.clientY, false, e.pointerId);
      });
    }

    checkCol.addEventListener('touchstart', (e) => {
      if (eyedropperActive) return;
      e.preventDefault();
      e.stopPropagation();
      clearDndPending();
      dragSelect.usedTouch = true;
      startDragSelect(type, id, hostListEl);
    }, { passive: false });

    checkCol.addEventListener('pointerdown', (e) => {
      if (eyedropperActive) return;
      if (e.pointerType === 'touch' || dragSelect.usedTouch) return;
      e.preventDefault();
      e.stopPropagation();
      clearDndPending();
      startDragSelect(type, id, hostListEl);
    });
  }

  function buildHistoryRowElement(entry, nextEntry, hostListEl) {
    const isFolder = entry.type === 'folder';
    const isPinnedLink = Boolean(entry.isPinnedLink);
    const item = entry.item;
    const isActive = !isFolder && item.id === state.activeChatId;
    const isSelected = isItemSelected(entry.type, entry.id);
    const isExpanded = isFolder && entry.expanded;
    const hasVisibleChildren = Boolean(isFolder && isExpanded && nextEntry && nextEntry.parentId === item.id);
    const isFolderTail = Boolean(entry.depth > 0 && nextEntry && nextEntry.depth < entry.depth);
    const isFolderGroupEnd = Boolean(entry.depth > 0 && (!nextEntry || nextEntry.depth < entry.depth));

    const effectiveColor = getEffectiveItemColor(entry.type, item);
    const rawColor = effectiveColor ? effectiveColor.toUpperCase() : '';
    const isDarkColor = Boolean(rawColor && APP.modal && typeof APP.modal.isColorDark === 'function' && APP.modal.isColorDark(rawColor));

    const row = document.createElement('div');
    row.className =
      `chat-item${isFolder ? ' is-folder' : ''}${isExpanded ? ' is-expanded' : ''}` +
      `${isFolderTail ? ' is-folder-tail' : ''}` +
      `${item.pinned ? ' is-pinned' : ''}` +
      `${isPinnedLink ? ' is-pinned-link' : ''}` +
      `${isActive ? ' active' : ''}${isSelected ? ' selected' : ''}` +
      `${rawColor ? ' has-color' : ''}${isDarkColor ? ' is-dark-color' : ''}` +
      `${item.hidden ? ' is-hidden' : ''}`;
    row.dataset.itemType = entry.type;
    row.dataset.itemId = entry.id;
    if (!isFolder) row.dataset.chatId = entry.id;
    row.dataset.parentId = entry.parentId || '';
    row.dataset.depth = String(entry.depth);
    row.dataset.pinned = entry.pinned ? '1' : '0';
    if (isPinnedLink) row.dataset.pinnedLink = '1';
    if (entry.isPinnedRoot) row.dataset.pinnedRoot = '1';
    if (hasVisibleChildren) row.dataset.hasVisibleChildren = '1';
    row.style.setProperty('--tree-depth', String(entry.depth));
    if (rawColor) {
      row.style.setProperty('--chat-color', rawColor);
    }

    const mainArea = document.createElement('div');
    mainArea.className = 'chat-item-main';

    if (isFolder) {
      mainArea.innerHTML = `
        <div class="chat-folder-icon" aria-hidden="true">${SOLID_FOLDER_ICON}</div>
        <div class="chat-item-text">
          <div class="chat-title">${escapeHtml(item.name)}</div>
        </div>
      `;
    } else {
      const dateLabel = formatChatDateLabel(item);
      const msgCount = typeof getChatTotalMessageCount === 'function' ? getChatTotalMessageCount(item) : item.messages.length;
      const slotTags = [];
      if (typeof item.anchor === 'string' && item.anchor.trim()) slotTags.push('<span class="chat-slot-tag">A</span>');
      if (item.reference && ((typeof item.reference.text === 'string' && item.reference.text.trim()) || (Array.isArray(item.reference.images) && item.reference.images.length > 0))) slotTags.push('<span class="chat-slot-tag">Ref</span>');
      if (item.workingDoc && typeof item.workingDoc.text === 'string' && item.workingDoc.text.trim()) slotTags.push('<span class="chat-slot-tag">Doc</span>');
      const slotHtml = slotTags.length > 0 ? `<span class="chat-item-slot-dots">${slotTags.join('')}</span>` : '';
      mainArea.innerHTML = `
        <div class="chat-title">${escapeHtml(item.title)}${slotHtml}</div>
        <div class="chat-item-meta">${escapeHtml(dateLabel)} · ${msgCount} ${msgCount === 1 ? 'msg' : 'msgs'}</div>
      `;
    }

    const sepEl = document.createElement('div');
    sepEl.className = 'chat-item-sep';
    sepEl.setAttribute('aria-hidden', 'true');
    row.appendChild(sepEl);

    if (isFolderGroupEnd) {
      const sepEndEl = document.createElement('div');
      sepEndEl.className = 'chat-item-sep-end';
      sepEndEl.setAttribute('aria-hidden', 'true');
      row.appendChild(sepEndEl);
    }

    row.appendChild(mainArea);

    if (item.pinned && !entry.isPinnedRoot) {
      const pinEl = document.createElement('div');
      pinEl.className = 'chat-pin-indicator';
      pinEl.setAttribute('aria-label', isFolder ? 'Pinned folder' : 'Pinned chat');
      pinEl.innerHTML = ICONS.pushpin;
      row.appendChild(pinEl);
    }

    if (isActive) {
      const activeBadge = document.createElement('span');
      activeBadge.className = 'chat-active-badge';
      activeBadge.textContent = 'ACTIVE';
      row.appendChild(activeBadge);
    }

    const checkCol = document.createElement('div');
    checkCol.className = 'chat-check-col';
    checkCol.dataset.itemType = entry.type;
    checkCol.dataset.itemId = entry.id;
    if (!isFolder) checkCol.dataset.chatId = entry.id;
    checkCol.setAttribute('role', 'checkbox');
    checkCol.setAttribute('aria-checked', String(isSelected));
    checkCol.setAttribute('aria-label', isFolder ? `Select folder ${item.name}` : `Select chat ${item.title}`);
    checkCol.innerHTML = `
      <div class="ios-checkbox">
        <svg viewBox="0 0 24 24"><polyline points="5 13 10 18 19 7"></polyline></svg>
      </div>
    `;

    attachRowInteractions(row, mainArea, checkCol, entry.type, entry.id, () => {
      if (state.micState !== 'idle') return;
      if (isFolder) {
        clearPendingChatTap();
        const animateFlapSnap = (listHost, fid, opening) => {
          if (!listHost) return;
          const targetRow = listHost.querySelector(`.chat-item[data-item-type="folder"][data-item-id="${fid}"]`);
          if (!targetRow) return;
          const snapCls = opening ? 'is-flap-closed' : 'is-flap-open-snap';
          targetRow.classList.add(snapCls);
          void targetRow.offsetWidth;
          requestAnimationFrame(() => targetRow.classList.remove(snapCls));
        };
        if (isPinnedLink) {
          const opening = !pinnedLinkExpandedFolderIds.has(item.id);
          if (!opening) {
            pinnedLinkExpandedFolderIds.delete(item.id);
            clearFolderSubtreeSelections(item.id);
          } else {
            pinnedLinkExpandedFolderIds.add(item.id);
          }
          renderChatList();
          animateFlapSnap(historyPinnedListEl, item.id, opening);
          return;
        }
        if (isSearchActive()) {
          if (entry.searchHasChildren) {
            const opening = searchCollapsedFolderIds.has(item.id);
            if (opening) {
              searchCollapsedFolderIds.delete(item.id);
            } else {
              searchCollapsedFolderIds.add(item.id);
              clearFolderSubtreeSelections(item.id);
            }
            renderChatList();
            animateFlapSnap(chatListEl, item.id, opening);
          }
          return;
        }
        if (isColorFilterActive()) {
          const opening = !colorFilterExpandedFolderIds.has(item.id);
          if (!opening) {
            colorFilterExpandedFolderIds.delete(item.id);
            clearFolderSubtreeSelections(item.id);
          } else {
            colorFilterExpandedFolderIds.add(item.id);
          }
          renderChatList();
          animateFlapSnap(chatListEl, item.id, opening);
          return;
        }
        toggleFolderAnimated(item.id);
        return;
      }

      const now = Date.now();
      if (pendingChatTap && pendingChatTap.id === item.id && (now - pendingChatTap.ts) <= CHAT_DOUBLE_TAP_MS) {
        clearPendingChatTap();
        const wasSelected = isItemSelected('chat', item.id);
        lastSelectorTap = null;
        if (wasSelected) {
          applySelectionSetsToDom([], [], false);
        } else {
          applySelectionSetsToDom([item.id], [], true);
        }
        return;
      }

      clearPendingChatTap();
      const chatId = item.id;
      pendingChatTap = {
        id: chatId,
        ts: now,
        timer: setTimeout(() => {
          pendingChatTap = null;
          openChatFromHistoryTap(chatId);
        }, CHAT_DOUBLE_TAP_MS)
      };
    }, { isPinnedLink, hostListEl });

    row.appendChild(checkCol);
    return row;
  }

  function renderGlobalPinnedSection(hidePinned) {
    if (!historyPinnedSection || !historyPinnedListEl) return;
    if (hidePinned) {
      historyPinnedSection.hidden = true;
      historyPinnedListEl.textContent = '';
      return;
    }

    const { rootCount, entries } = buildGlobalPinnedEntries();
    if (rootCount === 0 || entries.length === 0) {
      historyPinnedSection.hidden = true;
      historyPinnedListEl.textContent = '';
      return;
    }

    historyPinnedSection.hidden = false;
    if (historyPinnedCountEl) {
      historyPinnedCountEl.textContent = String(rootCount);
    }
    syncPinnedAccordionUI();

    const frag = document.createDocumentFragment();
    entries.forEach((entry, idx) => {
      const nextEntry = entries[idx + 1] || null;
      frag.appendChild(buildHistoryRowElement(entry, nextEntry, historyPinnedListEl));
    });
    historyPinnedListEl.textContent = '';
    historyPinnedListEl.appendChild(frag);
  }

  function renderChatList(opts = {}) {
    if (!chatListEl) return;
    cancelNoteSwipe();
    flushFolderAnim(true);
    const prevScroll = historyPanelScroll ? historyPanelScroll.scrollTop : 0;

    // Prune stale IDs from selections
    const validChatIds = new Set((state.chats || []).map((c) => c.id));
    Array.from(state.selectedChatIds).forEach((id) => {
      if (!validChatIds.has(id)) state.selectedChatIds.delete(id);
    });
    const validFolderIds = new Set((state.folders || []).map((f) => f.id));
    Array.from(state.selectedFolderIds).forEach((id) => {
      if (!validFolderIds.has(id)) state.selectedFolderIds.delete(id);
    });

    const textSearching = isSearchActive();
    const colorFiltering = !textSearching && isColorFilterActive();

    // Render global Pinned live-link accordion above the main list (hidden if no pins or during search/color filter)
    if (!opts.preserveDrag) {
      renderGlobalPinnedSection(textSearching || colorFiltering);
    }

    const visibleEntries = textSearching
      ? buildFilteredTreeEntries(searchQuery)
      : (colorFiltering ? buildColorFilteredEntries(colorFilter) : buildFullTreeEntries(true));

    if (visibleEntries.length === 0) {
      chatListEl.innerHTML = textSearching
        ? '<div class="chat-list-empty">No matching chats found</div>'
        : (colorFiltering
          ? '<div class="chat-list-empty">No items with this color</div>'
          : '<div class="chat-list-empty">Chat history is empty</div>');
      if (!opts.preserveDrag) setHistoryFabExpanded(false, { silent: true });
      return;
    }

    const frag = document.createDocumentFragment();
    visibleEntries.forEach((entry, idx) => {
      const nextEntry = visibleEntries[idx + 1] || null;
      frag.appendChild(buildHistoryRowElement(entry, nextEntry, chatListEl));
    });

    chatListEl.textContent = '';
    chatListEl.appendChild(frag);
    if (historyPanelScroll) historyPanelScroll.scrollTop = prevScroll;

    if (!opts.preserveDrag) {
      setHistoryFabExpanded(fabActionsExpanded && getTotalSelectedCount() > 0, { silent: true });
      syncHistoryFabPreviewMode({ silent: true });
    }
  }

  /* =========================================================================
     CHAT PROPERTIES OVERLAY (3.5-BLOCK MEMORY MANAGER UI)
     ========================================================================= */
  function getChatForProps() {
    const id = chatPropsChatId || state.activeChatId;
    if (!id) return null;
    return (state.chats || []).find((c) => c && c.id === id) || null;
  }

  function isChatPropsOpen() {
    return Boolean(chatPropsPanel && chatPropsPanel.classList.contains('open'));
  }

  function estimateApproxTokens(text) {
    const s = typeof text === 'string' ? text : '';
    if (!s.length) return 0;
    let nonAscii = 0;
    for (let i = 0; i < s.length; i++) {
      if (s.charCodeAt(i) > 127) nonAscii += 1;
    }
    const ascii = s.length - nonAscii;
    return Math.max(1, Math.round(ascii / 4 + nonAscii / 2.6));
  }

  function formatCompactCount(n) {
    const num = Math.max(0, Math.round(Number(n) || 0));
    if (num < 1000) return String(num);
    const k = num / 1000;
    const rounded = Math.round(k * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}k`;
  }

  function formatPropsSlotCounter(textOrChars, maxChars, explicitTokens = null) {
    const isStr = typeof textOrChars === 'string';
    const chars = isStr ? textOrChars.length : Math.max(0, Math.round(Number(textOrChars) || 0));
    const tok = explicitTokens !== null
      ? Math.max(0, Math.round(Number(explicitTokens) || 0))
      : (isStr ? estimateApproxTokens(textOrChars) : (chars > 0 ? Math.max(1, Math.round(chars / 3.5)) : 0));
    return `${formatCompactCount(chars)} / ${formatCompactCount(maxChars)} ch · ~${formatCompactCount(tok)} tok`;
  }

  function renderChatProps() {
    const chat = getChatForProps();
    if (!chat) return;
    const limits = CHAT_MEMORY_LIMITS || {
      referenceTextMax: 60000,
      referenceImagesMax: 8,
      anchorMax: 2500,
      workingDocMax: 40000,
      workingDocUndoMax: 5,
      directivesMaxChars: 3000
    };

    if (chatPropsChatName) chatPropsChatName.textContent = chat.title || 'New Chat';

    // 1. Anchor
    const anchor = normalizeChatAnchor(chat.anchor);
    if (chatPropsAnchorPreview) chatPropsAnchorPreview.value = anchor;
    if (chatPropsAnchorCount) chatPropsAnchorCount.textContent = formatPropsSlotCounter(anchor, limits.anchorMax);

    // 2. Working Doc
    const wd = normalizeChatWorkingDoc(chat.workingDoc) || { text: '', undo: [], updatedAt: 0 };
    if (chatPropsWdPreview) chatPropsWdPreview.value = wd.text;
    if (chatPropsWdCount) chatPropsWdCount.textContent = formatPropsSlotCounter(wd.text, limits.workingDocMax);
    if (chatPropsWdUndoBtn) chatPropsWdUndoBtn.disabled = wd.undo.length === 0;
    if (chatPropsWdUndoLabel) chatPropsWdUndoLabel.textContent = wd.undo.length > 0 ? `Undo (${wd.undo.length})` : 'Undo';
    if (chatPropsWdFreezeBtn) chatPropsWdFreezeBtn.disabled = !wd.text;

    // 3. Directives
    const dirs = normalizeChatDirectives(chat.directives);
    const dirChars = getChatDirectivesCharCount(dirs);
    const dirTokens = dirs.reduce((acc, d) => acc + estimateApproxTokens(d && d.text ? d.text : ''), 0);
    if (chatPropsDirCount) chatPropsDirCount.textContent = formatPropsSlotCounter(dirChars, limits.directivesMaxChars, dirTokens);
    if (chatPropsDirectivesList) {
      if (dirs.length === 0) {
        chatPropsDirectivesList.innerHTML = '<div class="chat-props-empty">No pinned directives or examples yet</div>';
      } else {
        const frag = document.createDocumentFragment();
        dirs.forEach((d) => {
          const item = document.createElement('div');
          item.className = 'chat-props-dir-item';
          const main = document.createElement('div');
          main.className = 'chat-props-dir-main';
          const dTok = estimateApproxTokens(d.text);
          main.innerHTML = `
            <div class="chat-props-dir-head">
              <span class="chat-props-dir-kind${d.kind === 'example' ? ' is-example' : ''}">${d.kind === 'example' ? 'Example' : 'Rule'}</span>
              <span class="chat-props-item-stat">${formatCompactCount(d.text.length)} ch · ~${formatCompactCount(dTok)} tok</span>
            </div>
            <div class="chat-props-dir-text">${escapeHtml(d.text)}</div>
          `;
          main.addEventListener('click', async () => {
            if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
            const edited = await APP.modal.openTextEditor({
              title: d.kind === 'example' ? 'Edit Style Example' : 'Edit Directive',
              fieldType: 'instructions',
              multiline: true,
              value: d.text,
              maxLength: limits.directivesMaxChars,
              allowEmpty: true
            });
            if (edited === null) return;
            const trimmed = String(edited).trim();
            const cur = normalizeChatDirectives(chat.directives);
            const next = trimmed
              ? cur.map((x) => (x.id === d.id ? Object.assign({}, x, { text: trimmed }) : x))
              : cur.filter((x) => x.id !== d.id);
            chat.directives = normalizeChatDirectives(next);
            if (chat.directives.length === 0) delete chat.directives;
            chat.updatedAt = Date.now();
            persistChat(chat);
            renderChatProps();
          });

          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'chat-props-item-rm';
          rmBtn.setAttribute('aria-label', 'Remove directive');
          rmBtn.innerHTML = '<svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
          rmBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const cur = normalizeChatDirectives(chat.directives).filter((x) => x.id !== d.id);
            if (cur.length > 0) chat.directives = cur;
            else delete chat.directives;
            chat.updatedAt = Date.now();
            persistChat(chat);
            renderChatProps();
          });

          item.appendChild(main);
          item.appendChild(rmBtn);
          frag.appendChild(item);
        });
        chatPropsDirectivesList.textContent = '';
        chatPropsDirectivesList.appendChild(frag);
      }
    }

    // 4. Reference (text + images)
    const ref = normalizeChatReference(chat.reference) || { text: '', images: [] };
    if (chatPropsRefPreview) chatPropsRefPreview.value = ref.text;
    if (chatPropsRefCount) chatPropsRefCount.textContent = formatPropsSlotCounter(ref.text, limits.referenceTextMax);
    if (chatPropsAddRefImgLabel) chatPropsAddRefImgLabel.textContent = `+ Reference Image (${ref.images.length}/${limits.referenceImagesMax})`;
    if (chatPropsAddRefImgBtn) chatPropsAddRefImgBtn.disabled = ref.images.length >= limits.referenceImagesMax;

    if (chatPropsRefImagesGrid) {
      chatPropsRefImagesGrid.textContent = '';
      ref.images.forEach((rim) => {
        const tile = document.createElement('div');
        tile.className = 'chat-props-ref-thumb';
        const img = document.createElement('img');
        img.alt = rim.name || 'Reference';
        tile.appendChild(img);
        if (APP.media && typeof APP.media.acquireUrl === 'function' && rim.mediaId) {
          APP.media.acquireUrl(rim.mediaId).then((url) => {
            if (url) img.src = url;
          }).catch(() => {});
        }
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'chat-props-ref-thumb-rm';
        rm.setAttribute('aria-label', 'Remove image');
        rm.textContent = '×';
        rm.addEventListener('click', (e) => {
          e.stopPropagation();
          const curRef = normalizeChatReference(chat.reference) || { text: '', images: [] };
          const nextImgs = curRef.images.filter((x) => x.mediaId !== rim.mediaId);
          chat.reference = normalizeChatReference({ text: curRef.text, images: nextImgs });
          chat.updatedAt = Date.now();
          persistChat(chat);
          rebuildHistoryCatalog();
          renderChatProps();
          renderChatList();
        });
        tile.appendChild(rm);
        chatPropsRefImagesGrid.appendChild(tile);
      });
    }

    // 5. Summary Episodes
    const sum = normalizeChatSummary(chat.summary);
    const eps = sum && Array.isArray(sum.episodes) ? sum.episodes : [];
    const sumTokens = eps.reduce((acc, ep) => acc + estimateApproxTokens(ep && ep.text ? ep.text : ''), 0);
    if (chatPropsSummaryCount) chatPropsSummaryCount.textContent = `${eps.length} ep · ~${formatCompactCount(sumTokens)} tok`;
    if (chatPropsSummaryResetBtn) chatPropsSummaryResetBtn.disabled = eps.length === 0;
    if (chatPropsSummaryList) {
      if (eps.length === 0) {
        chatPropsSummaryList.innerHTML = '<div class="chat-props-empty">No compressed episodes yet (auto-created after 16+ msgs)</div>';
      } else {
        const frag = document.createDocumentFragment();
        eps.forEach((ep, idx) => {
          const item = document.createElement('div');
          item.className = 'chat-props-ep-item';
          const main = document.createElement('div');
          main.className = 'chat-props-ep-main';
          const epTok = estimateApproxTokens(ep.text);
          main.innerHTML = `
            <div class="chat-props-ep-head">
              <span class="chat-props-dir-kind">Episode ${idx + 1}</span>
              <span class="chat-props-item-stat">${formatCompactCount(ep.text.length)} ch · ~${formatCompactCount(epTok)} tok</span>
            </div>
            <div class="chat-props-ep-text">${escapeHtml(ep.text)}</div>
          `;
          main.addEventListener('click', async () => {
            if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
            const edited = await APP.modal.openTextEditor({
              title: `Edit Episode ${idx + 1}`,
              fieldType: 'instructions',
              multiline: true,
              value: ep.text,
              maxLength: 8000,
              allowEmpty: false
            });
            if (edited === null) return;
            const trimmed = String(edited).trim();
            if (!trimmed) return;
            const curSum = normalizeChatSummary(chat.summary);
            if (!curSum || !curSum.episodes[idx]) return;
            curSum.episodes[idx].text = trimmed;
            curSum.updatedAt = Date.now();
            chat.summary = curSum;
            persistChat(chat);
            renderChatProps();
            showToast(`Episode ${idx + 1} updated`);
          });
          item.appendChild(main);
          frag.appendChild(item);
        });
        chatPropsSummaryList.textContent = '';
        chatPropsSummaryList.appendChild(frag);
      }
    }
  }

  function openChatProps(targetChatId = null) {
    if (!chatPropsPanel) return false;
    const chat = targetChatId
      ? (state.chats || []).find((c) => c && c.id === targetChatId)
      : (state.chats || []).find((c) => c && c.id === state.activeChatId);
    if (!chat) return false;
    chatPropsChatId = chat.id;
    renderChatProps();
    if (chatPropsBackdrop) {
      chatPropsBackdrop.classList.add('open');
      chatPropsBackdrop.setAttribute('aria-hidden', 'false');
    }
    chatPropsPanel.classList.add('open');
    chatPropsPanel.setAttribute('aria-hidden', 'false');
    syncHistoryPropsBtn();
    return true;
  }

  function closeChatProps() {
    if (!chatPropsPanel) return;
    chatPropsPanel.classList.remove('open');
    chatPropsPanel.setAttribute('aria-hidden', 'true');
    if (chatPropsBackdrop) {
      chatPropsBackdrop.classList.remove('open');
      chatPropsBackdrop.setAttribute('aria-hidden', 'true');
    }
    chatPropsChatId = null;
    syncHistoryPropsBtn();
  }

  if (chatPropsCloseBtn) chatPropsCloseBtn.addEventListener('click', closeChatProps);
  if (chatPropsBackdrop) chatPropsBackdrop.addEventListener('click', closeChatProps);

  if (chatPropsAnchorWrap) {
    chatPropsAnchorWrap.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
      const next = await APP.modal.openTextEditor({
        title: 'Chat Anchor',
        fieldType: 'instructions',
        multiline: true,
        value: normalizeChatAnchor(chat.anchor),
        placeholder: 'Project premise, goals, or key facts...',
        maxLength: (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.anchorMax) || 2500,
        allowEmpty: true
      });
      if (next === null) return;
      const clean = normalizeChatAnchor(next);
      chat.anchor = clean || undefined;
      chat.updatedAt = Date.now();
      persistChat(chat);
      rebuildHistoryCatalog();
      renderChatProps();
      renderChatList();
    });
  }

  if (chatPropsForkBtn) {
    chatPropsForkBtn.addEventListener('click', () => {
      const chat = getChatForProps();
      if (!chat || !APP.chat || typeof APP.chat.forkChatFromAnchor !== 'function') return;
      const forked = APP.chat.forkChatFromAnchor(chat.id);
      if (forked) {
        closeChatProps();
        if (APP.feed && typeof APP.feed.closePreview === 'function') APP.feed.closePreview();
        activateChat(forked.id);
        closeHistory();
        showToast(`Forked: ${forked.title}`);
      }
    });
  }

  if (chatPropsWdWrap) {
    chatPropsWdWrap.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
      const curWd = normalizeChatWorkingDoc(chat.workingDoc) || { text: '', undo: [], updatedAt: 0 };
      const next = await APP.modal.openTextEditor({
        title: 'Working Doc',
        fieldType: 'instructions',
        multiline: true,
        value: curWd.text,
        placeholder: 'Live draft, code, or active plan...',
        maxLength: (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.workingDocMax) || 40000,
        allowEmpty: true
      });
      if (next === null) return;
      const trimmed = String(next).replace(/\r\n/g, '\n').trim();
      if (trimmed === curWd.text) return;
      const nextUndo = curWd.undo.slice();
      if (curWd.text) {
        nextUndo.push(curWd.text);
        const maxU = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.workingDocUndoMax) || 5;
        while (nextUndo.length > maxU) nextUndo.shift();
      }
      chat.workingDoc = normalizeChatWorkingDoc({ text: trimmed, undo: nextUndo, updatedAt: Date.now() });
      chat.updatedAt = Date.now();
      persistChat(chat);
      rebuildHistoryCatalog();
      renderChatProps();
      renderChatList();
    });
  }

  if (chatPropsWdUndoBtn) {
    chatPropsWdUndoBtn.addEventListener('click', () => {
      const chat = getChatForProps();
      if (!chat || !APP.chat || typeof APP.chat.undoWorkingDoc !== 'function') return;
      const res = APP.chat.undoWorkingDoc(chat.id);
      if (res && res.ok) {
        renderChatProps();
        renderChatList();
        showToast('Working Doc reverted');
      }
    });
  }

  if (chatPropsWdFreezeBtn) {
    chatPropsWdFreezeBtn.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.chat || typeof APP.chat.freezeWorkingDocToRef !== 'function') return;
      if (APP.modal && typeof APP.modal.openConfirm === 'function') {
        const ok = await APP.modal.openConfirm({
          title: 'Freeze to Reference?',
          message: 'Move the current Working Doc text into the read-only Reference slot (cached across turns)?',
          confirmLabel: 'Freeze',
          cancelLabel: 'Cancel',
          danger: false
        });
        if (!ok) return;
      }
      const res = APP.chat.freezeWorkingDocToRef(chat.id);
      if (res && res.ok) {
        renderChatProps();
        renderChatList();
        showToast('Moved to Reference');
      }
    });
  }

  if (chatPropsAddRuleBtn) {
    chatPropsAddRuleBtn.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
      const dirs = normalizeChatDirectives(chat.directives);
      const maxC = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.directivesMaxChars) || 3000;
      const rem = maxC - getChatDirectivesCharCount(dirs);
      if (rem < 20) {
        showToast(`Directives limit reached (${maxC} chars)`);
        return;
      }
      const val = await APP.modal.openTextEditor({
        title: 'Add Directive',
        fieldType: 'instructions',
        multiline: true,
        value: '',
        placeholder: 'Priority rule or focus instruction...',
        maxLength: rem,
        allowEmpty: false
      });
      if (val === null || !String(val).trim()) return;
      dirs.push({
        id: `d-${dirs.length + 1}-${Date.now().toString(36).slice(-3)}`,
        kind: 'rule',
        text: String(val).trim()
      });
      chat.directives = normalizeChatDirectives(dirs);
      chat.updatedAt = Date.now();
      persistChat(chat);
      renderChatProps();
      showToast('Directive added');
    });
  }

  if (chatPropsPinTurnBtn) {
    chatPropsPinTurnBtn.addEventListener('click', () => {
      const chat = getChatForProps();
      if (!chat) return;
      const dirs = normalizeChatDirectives(chat.directives);
      const maxC = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.directivesMaxChars) || 3000;
      const rem = maxC - getChatDirectivesCharCount(dirs);
      if (rem < 60) {
        showToast(`Directives limit reached (${maxC} chars)`);
        return;
      }
      const msgs = (chat.messages || []).filter((m) => m && !m.isError && m.kind !== 'master' && m.kind !== 'note');
      let picked = '';
      for (let i = msgs.length - 1; i >= 1; i--) {
        if (msgs[i].role === 'assistant' && msgs[i].plainText && msgs[i - 1].role === 'user' && msgs[i - 1].text) {
          const uT = String(msgs[i - 1].text).trim();
          const aT = stripTtsTagsOutsideCode(stripControlDirectives(String(msgs[i].plainText), false), false).trim();
          if (uT && aT) {
            picked = `User: ${uT.slice(0, 400)}\nAssistant: ${aT.slice(0, 900)}`;
            break;
          }
        }
      }
      if (!picked) {
        showToast('No completed turn to pin');
        return;
      }
      dirs.push({
        id: `ex-${Date.now().toString(36).slice(-4)}`,
        kind: 'example',
        text: picked.slice(0, rem)
      });
      chat.directives = normalizeChatDirectives(dirs);
      chat.updatedAt = Date.now();
      persistChat(chat);
      renderChatProps();
      showToast('Last turn pinned as example');
    });
  }

  if (chatPropsRefWrap) {
    chatPropsRefWrap.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.modal || typeof APP.modal.openTextEditor !== 'function') return;
      const curRef = normalizeChatReference(chat.reference) || { text: '', images: [] };
      const next = await APP.modal.openTextEditor({
        title: 'Chat Reference',
        fieldType: 'instructions',
        multiline: true,
        value: curRef.text,
        placeholder: 'Specs, docs, or files (read-only)...',
        maxLength: (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.referenceTextMax) || 60000,
        allowEmpty: true
      });
      if (next === null) return;
      chat.reference = normalizeChatReference({ text: String(next), images: curRef.images });
      chat.updatedAt = Date.now();
      persistChat(chat);
      rebuildHistoryCatalog();
      renderChatProps();
      renderChatList();
    });
  }

  if (chatPropsAddRefImgBtn && chatPropsRefImgInput) {
    chatPropsAddRefImgBtn.addEventListener('click', () => {
      chatPropsRefImgInput.value = '';
      chatPropsRefImgInput.click();
    });
    chatPropsRefImgInput.addEventListener('change', async () => {
      const chat = getChatForProps();
      const files = Array.from(chatPropsRefImgInput.files || []);
      if (!chat || files.length === 0 || !APP.media || typeof APP.media.putBlob !== 'function') return;
      const curRef = normalizeChatReference(chat.reference) || { text: '', images: [] };
      const maxImgs = (CHAT_MEMORY_LIMITS && CHAT_MEMORY_LIMITS.referenceImagesMax) || 8;
      let added = 0;
      for (let i = 0; i < files.length && curRef.images.length < maxImgs; i++) {
        const f = files[i];
        if (!f || !/^image\//i.test(f.type || '')) continue;
        try {
          const dims = typeof APP.media.measureImageDimensions === 'function'
            ? await APP.media.measureImageDimensions(f)
            : { w: 0, h: 0 };
          const saved = await APP.media.putBlob(f, { mimeType: f.type || 'image/jpeg', w: dims.w, h: dims.h });
          if (saved && saved.mediaId && !curRef.images.some((x) => x.mediaId === saved.mediaId)) {
            curRef.images.push({
              id: `refimg-${Date.now().toString(36)}-${i}`,
              mediaId: saved.mediaId,
              name: String(f.name || `Image ${curRef.images.length + 1}`).slice(0, 80),
              mimeType: saved.mimeType || f.type || 'image/jpeg',
              size: saved.size || f.size || 0,
              w: saved.w || dims.w || undefined,
              h: saved.h || dims.h || undefined
            });
            added += 1;
          }
        } catch (_) {}
      }
      if (added > 0) {
        chat.reference = normalizeChatReference(curRef);
        chat.updatedAt = Date.now();
        persistChat(chat);
        rebuildHistoryCatalog();
        renderChatProps();
        renderChatList();
        showToast(`Added ${added} reference ${added === 1 ? 'image' : 'images'}`);
      }
    });
  }

  if (chatPropsSummaryAccordionBtn && chatPropsSummaryCollapse) {
    chatPropsSummaryAccordionBtn.addEventListener('click', () => {
      const open = chatPropsSummaryCollapse.classList.toggle('open');
      chatPropsSummaryAccordionBtn.classList.toggle('open', open);
      chatPropsSummaryAccordionBtn.setAttribute('aria-expanded', String(open));
    });
  }

  if (chatPropsSummaryResetBtn) {
    chatPropsSummaryResetBtn.addEventListener('click', async () => {
      const chat = getChatForProps();
      if (!chat || !APP.chat || typeof APP.chat.resetChatSummary !== 'function') return;
      if (APP.modal && typeof APP.modal.openConfirm === 'function') {
        const ok = await APP.modal.openConfirm({
          title: 'Reset Summary?',
          message: 'Clear all compressed history episodes for this chat? Raw messages remain untouched.',
          confirmLabel: 'Reset',
          cancelLabel: 'Cancel',
          danger: true
        });
        if (!ok) return;
      }
      APP.chat.resetChatSummary(chat.id);
      renderChatProps();
      showToast('Summary cleared');
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isChatPropsOpen()) {
      if (APP.modal && typeof APP.modal.isOpen === 'function' && APP.modal.isOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      closeChatProps();
    }
  }, true);

  bus.on('chat:props-changed', (ev) => {
    if (isChatPropsOpen() && (!ev || !ev.chatId || ev.chatId === chatPropsChatId)) {
      renderChatProps();
    }
    renderChatList();
  });

  syncHistoryPropsBtn();

  APP.history = {
    open: openHistory,
    close: closeHistory,
    isOpen: () => Boolean(historyDrawer && historyDrawer.classList.contains('open')),
    openChatProps,
    closeChatProps,
    isChatPropsOpen,
    syncPropsVisibility: syncHistoryPropsBtn,
    renderChatList,
    activateChat,
    locateActiveChat
  };
})(window.APP = window.APP || {});
