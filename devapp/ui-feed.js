(function (APP) {
  'use strict';

  const { state, dom, cfg, core, bus } = APP;
  const { appShell, chatFeed, composerCapsule } = dom;
  const { ICONS } = cfg;
  const {
    persistChat, getChatScrollRecord, recordChatScrollPosition, showToast, getActiveChat, copyToClipboard, escapeHtml,
    formatCompactTimestamp, getActiveSpeechMode, extractDialogueOnlySpeech, stripWhitelistedTtsTags, stripTtsTagsOutsideCode,
    getChatUnloadedCount, getChatLoadedStartChunk, hasLoadedArchiveInRam,
    loadPreviousArchiveChunk, loadArchiveDownToChunk, trimChatToTail, trimAllChatsToTail,
    findMatchingArchiveChunkIndices, findArchiveChunkIndexForMessageId
  } = core;

  const THINKING_SPINNER_HTML =
    '<span class="thinking-ring-spinner" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24">' +
        '<circle class="thinking-ring-track" cx="12" cy="12" r="8.5"></circle>' +
        '<circle class="thinking-ring-arc" cx="12" cy="12" r="8.5"></circle>' +
      '</svg>' +
    '</span>';

  let appClipboardMirror = null;
  let previewClipboardKnownEmpty = false;
  let mainFeedSearch = null;
  let previewFeedSearch = null;
  let expandedMoreMsgId = null;
  let msgMoreAutoCloseTimer = null;

  function clearMsgMoreAutoCloseTimer() {
    if (msgMoreAutoCloseTimer) {
      clearTimeout(msgMoreAutoCloseTimer);
      msgMoreAutoCloseTimer = null;
    }
  }

  function scheduleMsgMoreAutoClose(msgId) {
    clearMsgMoreAutoCloseTimer();
    msgMoreAutoCloseTimer = setTimeout(() => {
      msgMoreAutoCloseTimer = null;
      if (expandedMoreMsgId === msgId) {
        collapseAllMsgMorePills(null);
      }
    }, 5000);
  }

  function collapseAllMsgMorePills(exceptMsgId = null) {
    if (!exceptMsgId) clearMsgMoreAutoCloseTimer();
    if (!chatFeed) return;
    chatFeed.querySelectorAll('.msg-more-pill.is-more-open').forEach((pillEl) => {
      const mId = pillEl.dataset.moreMsgId || '';
      if (exceptMsgId && mId === exceptMsgId) return;
      pillEl.classList.remove('is-more-open');
      const trig = pillEl.querySelector('.msg-more-trigger');
      if (trig) {
        trig.classList.remove('active');
        trig.setAttribute('aria-expanded', 'false');
      }
      const rev = pillEl.querySelector('.msg-more-reveal');
      if (rev) rev.setAttribute('aria-hidden', 'true');
      if (state.openInfoMsgId && state.openInfoMsgId === mId && APP.ui) {
        APP.ui.closePopover();
      }
    });
    if (!exceptMsgId) {
      expandedMoreMsgId = null;
    }
  }

  document.addEventListener('click', (e) => {
    if (!expandedMoreMsgId) return;
    const t = e.target;
    if (t && t.closest && (t.closest('.msg-more-pill') || t.closest('#popoverMenu'))) return;
    collapseAllMsgMorePills(null);
  });

  function isNoteMessage(msg) {
    return Boolean(msg && msg.role === 'user' && msg.kind === 'note');
  }

  function isDialogueOnlyDisplay() {
    return typeof getActiveSpeechMode === 'function' && getActiveSpeechMode() === 'dialogue_only';
  }

  function resolveAssistantDisplayText(rawText, isStreaming = false) {
    if (!rawText) return '';
    const raw = String(rawText);
    if (isDialogueOnlyDisplay()) {
      return typeof extractDialogueOnlySpeech === 'function'
        ? extractDialogueOnlySpeech(raw, { streaming: Boolean(isStreaming) })
        : raw;
    }
    return raw;
  }

  function copyWithTrack(text) {
    const str = String(text || '');
    copyToClipboard(str);
    if (str.length > 0) {
      appClipboardMirror = str;
      previewClipboardKnownEmpty = false;
      if (typeof syncPreviewPasteBtn === 'function') syncPreviewPasteBtn();
    }
  }

  /* =========================================================================
     DYNAMIC STYLES, ATTACHMENTS TRAY & IMAGE LIGHTBOX (NO index.html CHANGES)
     ========================================================================= */
  const MAX_PENDING_ATTACHMENTS = 6;
  const MAX_RAW_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_PDF_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_AUDIO_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_VIDEO_FILE_BYTES = 20 * 1024 * 1024;
  const MAX_TEXT_FILE_CHARS = 180000;

  (function injectDynamicFeatureStyles() {
    if (document.getElementById('appDynamicFeatureStyles')) return;
    const style = document.createElement('style');
    style.id = 'appDynamicFeatureStyles';
    style.textContent = `
      /* Keep Send button fully active & tappable while recording audio */
      body.mic-recording #btn-send {
        pointer-events: auto !important;
        opacity: 1 !important;
        filter: none !important;
      }

      /* Composer pending attachments tray */
      .attach-tray {
        display: none;
        align-items: center;
        gap: 8px;
        padding: 4px 12px 8px;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
        pointer-events: auto;
        scrollbar-width: none;
      }
      .attach-tray::-webkit-scrollbar { display: none; }
      .attach-tray.has-items { display: flex; }

      .attach-item {
        position: relative;
        flex-shrink: 0;
        border-radius: 12px;
        background: var(--menu-bg, #1e1f24);
        color: var(--menu-active-text, #f1f3f5);
        overflow: visible;
      }
      .attach-item.is-image {
        width: 58px;
        height: 58px;
      }
      .attach-item-thumb {
        width: 58px;
        height: 58px;
        border-radius: 12px;
        object-fit: cover;
        display: block;
        cursor: zoom-in;
      }
      .attach-item.is-file {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        max-width: 196px;
        height: 46px;
        padding: 0 28px 0 11px;
      }
      .attach-file-badge {
        flex-shrink: 0;
        font-size: 10px;
        font-weight: 600;
        text-transform: uppercase;
        padding: 3px 6px;
        border-radius: 6px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        letter-spacing: 0.03em;
      }
      .attach-file-meta {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .attach-file-name {
        font-size: 12.5px;
        color: var(--menu-active-text, #f1f3f5);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .attach-file-size {
        font-size: 11px;
        color: var(--text-meta, #8e919a);
      }
      .attach-remove-btn {
        position: absolute;
        top: -6px;
        right: -6px;
        width: 20px;
        height: 20px;
        border-radius: 9999px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        font-size: 13px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.55);
      }

      /* User message attachments inside chat bubble */
      .msg-attachments-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 8px;
      }
      .msg-attachments-row.only-attachments {
        margin-bottom: 0;
      }
      .msg-att-img {
        display: block;
        max-width: min(220px, 100%);
        max-height: 220px;
        border-radius: 12px;
        object-fit: cover;
        cursor: zoom-in;
        background: rgba(255, 255, 255, 0.04);
      }
      .msg-att-chip {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        max-width: 100%;
        padding: 6px 10px;
        border-radius: 10px;
        background: var(--menu-dark, #15161a);
        color: var(--menu-text, #d5d7dd);
        font-size: 12.5px;
      }
      .msg-att-chip-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 185px;
      }
      .msg-att-media-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-width: 100%;
        padding: 8px 10px;
        border-radius: 12px;
        background: var(--menu-dark, #15161a);
        color: var(--menu-text, #d5d7dd);
      }
      .msg-att-media-head {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        font-size: 12.5px;
      }
      .msg-att-media-size {
        flex-shrink: 0;
        font-size: 11px;
        color: var(--text-meta, #8e919a);
      }
      .msg-att-audio {
        display: block;
        width: min(260px, 100%);
        height: 36px;
      }
      .msg-att-video {
        display: block;
        max-width: min(280px, 100%);
        max-height: 240px;
        border-radius: 10px;
        background: #0d0e11;
      }

      /* AI links, markdown images, generated image gallery & citations */
      .ai-content a.md-link {
        color: #8ab4f8;
        text-decoration: underline;
        text-underline-offset: 2px;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .ai-content .md-img-wrap {
        display: block;
        margin: 10px 0;
      }
      .ai-content img.md-img,
      .ai-images-grid img.ai-img-el {
        display: block;
        max-width: 100%;
        max-height: 52dvh;
        width: auto;
        height: auto;
        border-radius: 14px;
        object-fit: contain;
        background: rgba(255, 255, 255, 0.04);
        cursor: zoom-in;
      }
      .ai-images-grid {
        display: flex;
        flex-direction: column;
        gap: 10px;
        margin-top: 10px;
      }
      .md-img-fallback {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 7px 11px;
        border-radius: 10px;
        background: var(--menu-bg, #1e1f24);
        color: #8ab4f8;
        font-size: 13px;
        text-decoration: none;
        margin: 6px 0;
      }
      .ai-citations-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .ai-citation-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        max-width: 100%;
        padding: 5px 10px;
        border-radius: 9999px;
        background: var(--menu-bg, #1e1f24);
        color: var(--menu-text, #cfd2da);
        font-size: 12px;
        text-decoration: none;
      }
      .ai-citation-chip span {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 210px;
      }

      /* Fullscreen image lightbox (iOS-safe for both https:// and data:image/...) */
      .img-lightbox {
        position: fixed;
        inset: 0;
        z-index: 220;
        background: rgba(0, 0, 0, 0.92);
        display: none;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: calc(env(safe-area-inset-top, 16px) + 52px) 14px calc(env(safe-area-inset-bottom, 16px) + 20px);
      }
      .img-lightbox.open { display: flex; }
      .img-lightbox-bar {
        position: absolute;
        top: calc(env(safe-area-inset-top, 12px) + 10px);
        left: 14px;
        right: 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .img-lightbox-title {
        font-size: 13px;
        color: var(--menu-text, #cfd2da);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .img-lightbox-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .img-lightbox-btn {
        height: 34px;
        padding: 0 13px;
        border-radius: 9999px;
        background: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f5);
        font-size: 13px;
        font-weight: 500;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .img-lightbox-body {
        width: 100%;
        height: 100%;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .img-lightbox-img {
        max-width: 100%;
        max-height: 100%;
        border-radius: 12px;
        object-fit: contain;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);
      }
      .img-lightbox-custom {
        width: 100%;
        height: 100%;
        min-height: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .img-lightbox-video {
        max-width: 100%;
        max-height: 100%;
        border-radius: 12px;
        background: #0d0e11;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.75);
      }
      .img-lightbox-card {
        width: min(100%, 340px);
        padding: 18px 16px;
        border-radius: 18px;
        background: var(--menu-bg, #1e1f24);
        color: var(--menu-active-text, #f1f3f5);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
        text-align: center;
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.75);
      }
      .img-lightbox-card-name {
        font-size: 15px;
        font-weight: 500;
        color: var(--menu-active-text, #f1f3f5);
        word-break: break-word;
        max-width: 100%;
      }
      .img-lightbox-card-meta {
        font-size: 12.5px;
        color: var(--text-meta, #8e919a);
      }
      .img-lightbox-audio {
        width: 100%;
        height: 40px;
      }
      .img-lightbox-text-wrap {
        width: min(100%, 680px);
        max-height: 100%;
        overflow: auto;
        -webkit-overflow-scrolling: touch;
        padding: 14px 16px;
        border-radius: 14px;
        background: var(--menu-dark, #15161a);
        color: var(--text-chat, #d3d5d9);
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.75);
      }
      .img-lightbox-text-pre {
        margin: 0;
        font-family: var(--font-mono, monospace);
        font-size: 13px;
        line-height: 1.5;
        white-space: pre-wrap;
        word-break: break-word;
        -webkit-user-select: text;
        user-select: text;
        -webkit-touch-callout: default;
      }
      .img-lightbox-status {
        font-size: 14px;
        color: var(--text-level, #8e9196);
      }

      /* Gemini TTS sampling sliders (Temperature / Top P / Top K) */
      .tts-sampling-row {
        transition: opacity 0.16s ease, filter 0.16s ease;
      }
      .tts-sampling-row.is-disabled {
        opacity: 0.36;
        filter: saturate(0.25);
        pointer-events: none;
      }
      .tts-sampling-row.is-disabled input[type="range"] {
        cursor: not-allowed;
      }
      .tts-sampling-stack {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      .tts-sampling-row.span-full {
        grid-column: 1 / -1;
      }
      .tts-sampling-fallback-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-top: 8px;
      }
      .tts-sampling-fallback-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 13px;
        color: var(--menu-text, #cfd2da);
      }
      .tts-sampling-fallback-val {
        color: var(--text-meta, #8e919a);
        font-variant-numeric: tabular-nums;
      }
      /* Collapsible Markdown code blocks (main feed & Note Mode) */
      .code-block-head {
        gap: 8px;
      }
      .code-block-lang {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .code-block-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .code-collapse-btn {
        font-size: 12px;
        color: var(--menu-text, #c4c7ce);
        padding: 3px 8px;
        border-radius: 7px;
        background-color: var(--menu-bg, #1e1f24);
      }
      .code-collapse-btn:active {
        background-color: var(--surface-composer, #2e3038);
        color: var(--menu-active-text, #f1f3f6);
      }
      .ai-content .code-block-wrap.is-collapsed pre,
      .code-block-wrap.is-collapsed pre {
        display: none;
      }

      #audioPanel,
      #personaPanel {
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
      }

      .archive-load-banner {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        padding: 10px 14px 12px;
        margin: 0 0 6px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.035);
        color: var(--text-meta, #8e919a);
        font-family: var(--font-sans);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        user-select: none;
        -webkit-user-select: none;
      }
      .archive-load-banner:active {
        background: rgba(255, 255, 255, 0.07);
        color: var(--menu-active-text, #f1f3f5);
      }
      .archive-load-banner.is-loading {
        opacity: 0.72;
        pointer-events: none;
      }
    `;
    document.head.appendChild(style);
  })();

  const attachFileInput = document.createElement('input');
  attachFileInput.type = 'file';
  attachFileInput.id = 'attachFileInput';
  attachFileInput.multiple = true;
  attachFileInput.style.display = 'none';
  appShell.appendChild(attachFileInput);

  const attachTrayEl = document.createElement('div');
  attachTrayEl.className = 'attach-tray';
  attachTrayEl.id = 'attachTray';
  if (composerCapsule && composerCapsule.parentNode) {
    composerCapsule.parentNode.insertBefore(attachTrayEl, composerCapsule);
  }

  const imgLightboxEl = document.createElement('div');
  imgLightboxEl.className = 'img-lightbox';
  imgLightboxEl.id = 'imgLightbox';
  imgLightboxEl.innerHTML = `
    <div class="img-lightbox-bar">
      <div class="img-lightbox-title" id="imgLightboxTitle"></div>
      <div class="img-lightbox-actions">
        <button class="img-lightbox-btn" id="imgLightboxCopyBtn" type="button" hidden>Copy</button>
        <a class="img-lightbox-btn" id="imgLightboxOpenBtn" target="_blank" rel="noopener noreferrer">Open</a>
        <button class="img-lightbox-btn" id="imgLightboxCloseBtn" type="button">Close</button>
      </div>
    </div>
    <div class="img-lightbox-body" id="imgLightboxBody">
      <img class="img-lightbox-img" id="imgLightboxImg" alt="">
      <div class="img-lightbox-custom" id="imgLightboxCustom" hidden></div>
    </div>
  `;
  document.body.appendChild(imgLightboxEl);

  const imgLightboxTitle = document.getElementById('imgLightboxTitle');
  const imgLightboxCopyBtn = document.getElementById('imgLightboxCopyBtn');
  const imgLightboxOpenBtn = document.getElementById('imgLightboxOpenBtn');
  const imgLightboxCloseBtn = document.getElementById('imgLightboxCloseBtn');
  const imgLightboxImg = document.getElementById('imgLightboxImg');
  const imgLightboxCustom = document.getElementById('imgLightboxCustom');

  let lightboxReqSeq = 0;
  let lightboxActiveMediaId = null;
  let lightboxRevokeOnClose = false;
  let lightboxTempBlobUrl = null;
  let lightboxCopyText = '';

  function cleanupLightboxResources() {
    if (lightboxCustomMediaPause()) {}
    if (lightboxActiveMediaId && APP.media) {
      const idToRelease = lightboxActiveMediaId;
      const shouldRevoke = lightboxRevokeOnClose;
      lightboxActiveMediaId = null;
      lightboxRevokeOnClose = false;
      if (shouldRevoke && typeof APP.media.revokeUrl === 'function') {
        APP.media.revokeUrl(idToRelease);
      } else if (typeof APP.media.unpinUrl === 'function') {
        APP.media.unpinUrl(idToRelease);
      }
    }
    if (lightboxTempBlobUrl) {
      try { URL.revokeObjectURL(lightboxTempBlobUrl); } catch (_) {}
      lightboxTempBlobUrl = null;
    }
    lightboxCopyText = '';
    if (imgLightboxCopyBtn) {
      imgLightboxCopyBtn.hidden = true;
      imgLightboxCopyBtn.textContent = 'Copy';
    }
    if (imgLightboxCustom) {
      imgLightboxCustom.innerHTML = '';
      imgLightboxCustom.hidden = true;
    }
    if (imgLightboxImg) {
      imgLightboxImg.removeAttribute('src');
      imgLightboxImg.hidden = false;
    }
  }

  function lightboxCustomMediaPause() {
    if (!imgLightboxCustom) return false;
    imgLightboxCustom.querySelectorAll('audio, video').forEach((el) => {
      try { el.pause(); } catch (_) {}
      try { el.removeAttribute('src'); el.load(); } catch (_) {}
    });
    return true;
  }

  function buildDownloadFilename(name, mimeType, fallbackExt) {
    const clean = String(name || 'file').replace(/[^\w.\-() ]+/g, '_').trim() || 'file';
    if (/\.[a-z0-9]{1,6}$/i.test(clean)) return clean;
    const extMap = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'application/pdf': 'pdf',
      'audio/mpeg': 'mp3',
      'audio/wav': 'wav',
      'audio/mp4': 'm4a',
      'video/mp4': 'mp4',
      'video/quicktime': 'mov',
      'text/plain': 'txt'
    };
    const ext = extMap[String(mimeType || '').toLowerCase().split(';')[0]] || fallbackExt || 'bin';
    return `${clean}.${ext}`;
  }

  function openImageLightbox(src, title = '', opts = null) {
    if (!src) return;
    lightboxReqSeq += 1;
    cleanupLightboxResources();
    imgLightboxImg.hidden = false;
    imgLightboxCustom.hidden = true;
    imgLightboxImg.src = src;
    imgLightboxImg.alt = title || 'Image';
    imgLightboxTitle.textContent = title || 'Image';
    if (/^https?:\/\//i.test(src)) {
      imgLightboxOpenBtn.href = src;
      imgLightboxOpenBtn.removeAttribute('download');
      imgLightboxOpenBtn.textContent = 'Open ↗';
      imgLightboxOpenBtn.style.display = 'inline-flex';
    } else if (/^(?:data:image\/|blob:)/i.test(src)) {
      imgLightboxOpenBtn.href = src;
      imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title || 'image', opts && opts.mimeType, 'png'));
      imgLightboxOpenBtn.textContent = 'Download';
      imgLightboxOpenBtn.style.display = 'inline-flex';
    } else {
      imgLightboxOpenBtn.style.display = 'none';
    }
    imgLightboxEl.classList.add('open');
  }

  async function openMediaViewer(item) {
    if (!item || typeof item !== 'object') return false;
    const kind = item.kind || 'image';
    const title = item.name || item.alt || (kind === 'image' ? 'Image' : 'File');
    const mimeType = item.mimeType || '';
    const size = Number(item.size) || 0;
    const mediaId = item.mediaId || '';

    // External URL or legacy inline image without mediaId
    if (!mediaId) {
      const directSrc = item.url || item.dataUrl || '';
      if (kind === 'image' && directSrc) {
        openImageLightbox(directSrc, title, { mimeType });
        return true;
      }
      if (kind === 'text' && typeof item.textContent === 'string') {
        lightboxReqSeq += 1;
        cleanupLightboxResources();
        imgLightboxTitle.textContent = title;
        imgLightboxImg.hidden = true;
        imgLightboxCustom.hidden = false;
        const wrap = document.createElement('div');
        wrap.className = 'img-lightbox-text-wrap';
        const pre = document.createElement('pre');
        pre.className = 'img-lightbox-text-pre';
        pre.textContent = item.textContent;
        wrap.appendChild(pre);
        imgLightboxCustom.appendChild(wrap);
        lightboxCopyText = item.textContent;
        imgLightboxCopyBtn.hidden = false;
        const blob = new Blob([item.textContent], { type: mimeType || 'text/plain;charset=utf-8' });
        lightboxTempBlobUrl = URL.createObjectURL(blob);
        imgLightboxOpenBtn.href = lightboxTempBlobUrl;
        imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, 'txt'));
        imgLightboxOpenBtn.textContent = 'Download';
        imgLightboxOpenBtn.style.display = 'inline-flex';
        imgLightboxEl.classList.add('open');
        return true;
      }
      if (directSrc) {
        openImageLightbox(directSrc, title, { mimeType });
        return true;
      }
      showToast('File is no longer available');
      return false;
    }

    if (!APP.media || (APP.media.isReady && APP.media.isReady() && !APP.media.has(mediaId))) {
      showToast('File was removed from storage');
      return false;
    }

    const reqId = ++lightboxReqSeq;
    cleanupLightboxResources();
    imgLightboxTitle.textContent = title;
    imgLightboxImg.hidden = true;
    imgLightboxCustom.hidden = false;
    imgLightboxCustom.innerHTML = '<div class="img-lightbox-status">Loading…</div>';
    imgLightboxOpenBtn.style.display = 'none';
    imgLightboxEl.classList.add('open');

    if (kind === 'text') {
      const textVal = await APP.media.getText(mediaId);
      if (reqId !== lightboxReqSeq || !imgLightboxEl.classList.contains('open')) return false;
      if (textVal === null) {
        closeImageLightbox();
        showToast('File was removed from storage');
        return false;
      }
      imgLightboxCustom.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'img-lightbox-text-wrap';
      const pre = document.createElement('pre');
      pre.className = 'img-lightbox-text-pre';
      pre.textContent = textVal;
      wrap.appendChild(pre);
      imgLightboxCustom.appendChild(wrap);
      lightboxCopyText = textVal;
      imgLightboxCopyBtn.hidden = false;
      const blob = new Blob([textVal], { type: mimeType || 'text/plain;charset=utf-8' });
      lightboxTempBlobUrl = URL.createObjectURL(blob);
      imgLightboxOpenBtn.href = lightboxTempBlobUrl;
      imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, 'txt'));
      imgLightboxOpenBtn.textContent = 'Download';
      imgLightboxOpenBtn.style.display = 'inline-flex';
      return true;
    }

    const objUrl = await APP.media.acquireUrl(mediaId, { pin: true });
    if (reqId !== lightboxReqSeq || !imgLightboxEl.classList.contains('open')) {
      if (APP.media && typeof APP.media.unpinUrl === 'function') APP.media.unpinUrl(mediaId);
      return false;
    }
    if (!objUrl) {
      closeImageLightbox();
      showToast('File was removed from storage');
      return false;
    }

    lightboxActiveMediaId = mediaId;
    lightboxRevokeOnClose = kind !== 'image';

    if (kind === 'image') {
      imgLightboxCustom.innerHTML = '';
      imgLightboxCustom.hidden = true;
      imgLightboxImg.hidden = false;
      imgLightboxImg.src = objUrl;
      imgLightboxImg.alt = title;
      imgLightboxOpenBtn.href = objUrl;
      imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, 'jpg'));
      imgLightboxOpenBtn.textContent = 'Download';
      imgLightboxOpenBtn.style.display = 'inline-flex';
      return true;
    }

    imgLightboxCustom.innerHTML = '';
    if (kind === 'video') {
      const videoEl = document.createElement('video');
      videoEl.className = 'img-lightbox-video';
      videoEl.controls = true;
      videoEl.playsInline = true;
      videoEl.preload = 'metadata';
      videoEl.src = objUrl;
      imgLightboxCustom.appendChild(videoEl);
      imgLightboxOpenBtn.href = objUrl;
      imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, 'mp4'));
      imgLightboxOpenBtn.textContent = 'Download';
      imgLightboxOpenBtn.style.display = 'inline-flex';
      return true;
    }

    if (kind === 'audio') {
      const card = document.createElement('div');
      card.className = 'img-lightbox-card';
      card.innerHTML = `
        <span class="attach-file-badge">${escapeHtml(getAttachmentBadgeLabel({ kind, name: title }))}</span>
        <div class="img-lightbox-card-name">${escapeHtml(title)}</div>
        ${size > 0 ? `<div class="img-lightbox-card-meta">${escapeHtml(formatFileSizeShort(size))}</div>` : ''}
      `;
      const audioEl = document.createElement('audio');
      audioEl.className = 'img-lightbox-audio';
      audioEl.controls = true;
      audioEl.preload = 'metadata';
      audioEl.src = objUrl;
      card.appendChild(audioEl);
      imgLightboxCustom.appendChild(card);
      imgLightboxOpenBtn.href = objUrl;
      imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, 'mp3'));
      imgLightboxOpenBtn.textContent = 'Download';
      imgLightboxOpenBtn.style.display = 'inline-flex';
      return true;
    }

    // PDF or generic document viewer card
    const card = document.createElement('div');
    card.className = 'img-lightbox-card';
    card.innerHTML = `
      <span class="attach-file-badge">${escapeHtml(getAttachmentBadgeLabel({ kind, name: title }))}</span>
      <div class="img-lightbox-card-name">${escapeHtml(title)}</div>
      ${size > 0 ? `<div class="img-lightbox-card-meta">${escapeHtml(formatFileSizeShort(size))}</div>` : ''}
    `;
    const openPdfLink = document.createElement('a');
    openPdfLink.className = 'img-lightbox-btn';
    openPdfLink.href = objUrl;
    openPdfLink.target = '_blank';
    openPdfLink.rel = 'noopener noreferrer';
    openPdfLink.textContent = kind === 'pdf' ? 'Open PDF ↗' : 'Open File ↗';
    card.appendChild(openPdfLink);
    imgLightboxCustom.appendChild(card);

    imgLightboxOpenBtn.href = objUrl;
    imgLightboxOpenBtn.setAttribute('download', buildDownloadFilename(title, mimeType, kind === 'pdf' ? 'pdf' : 'bin'));
    imgLightboxOpenBtn.textContent = 'Download';
    imgLightboxOpenBtn.style.display = 'inline-flex';
    return true;
  }

  function closeImageLightbox() {
    lightboxReqSeq += 1;
    imgLightboxEl.classList.remove('open');
    cleanupLightboxResources();
  }

  if (imgLightboxCopyBtn) {
    imgLightboxCopyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!lightboxCopyText) return;
      copyWithTrack(lightboxCopyText);
      imgLightboxCopyBtn.textContent = 'Copied';
      setTimeout(() => {
        if (imgLightboxCopyBtn && !imgLightboxCopyBtn.hidden) {
          imgLightboxCopyBtn.textContent = 'Copy';
        }
      }, 1100);
    });
  }

  imgLightboxCloseBtn.addEventListener('click', closeImageLightbox);
  imgLightboxEl.addEventListener('click', (e) => {
    if (e.target === imgLightboxEl || e.target === document.getElementById('imgLightboxBody')) {
      closeImageLightbox();
    }
  });

  function formatFileSizeShort(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|heic|heif|avif|svg)$/i;
  const AUDIO_EXT_MIME = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    wave: 'audio/wav',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    aiff: 'audio/aiff',
    aif: 'audio/aiff',
    weba: 'audio/webm'
  };
  const VIDEO_EXT_MIME = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    qt: 'video/quicktime',
    webm: 'video/webm',
    mpeg: 'video/mpeg',
    mpg: 'video/mpeg',
    avi: 'video/x-msvideo',
    mkv: 'video/x-matroska',
    '3gp': 'video/3gpp',
    '3gpp': 'video/3gpp',
    wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv'
  };
  const AUDIO_EXT_RE = /\.(?:mp3|wav|wave|m4a|aac|ogg|oga|opus|flac|aiff|aif|weba)$/i;
  const VIDEO_EXT_RE = /\.(?:mp4|m4v|mov|qt|webm|mpeg|mpg|avi|mkv|3gp|3gpp|wmv|flv)$/i;
  const TEXT_EXT_RE = /\.(?:txt|md|markdown|json|csv|tsv|xml|ya?ml|html?|css|scss|less|js|mjs|cjs|jsx|ts|tsx|py|sh|bash|zsh|sql|log|ini|cfg|conf|toml|env|c|cc|cpp|h|hpp|cs|java|kt|swift|go|rs|rb|php|lua|r|tex|gitignore|dockerfile|makefile)$/i;

  function resolveAudioMime(rawMime, fileName) {
    const m = String(rawMime || '').toLowerCase().split(';')[0].trim();
    if (m === 'audio/x-wav' || m === 'audio/wave') return 'audio/wav';
    if (m === 'audio/mp3') return 'audio/mpeg';
    if (m === 'audio/x-m4a' || m === 'audio/m4a') return 'audio/mp4';
    if (m === 'audio/x-flac') return 'audio/flac';
    if (m === 'audio/x-aac') return 'audio/aac';
    if (m === 'audio/x-aiff') return 'audio/aiff';
    if (m.startsWith('audio/')) return m;
    const extMatch = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return (extMatch && AUDIO_EXT_MIME[extMatch[1]]) || 'audio/mpeg';
  }

  function resolveVideoMime(rawMime, fileName) {
    const m = String(rawMime || '').toLowerCase().split(';')[0].trim();
    if (m === 'video/mov') return 'video/quicktime';
    if (m.startsWith('video/')) return m;
    const extMatch = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return (extMatch && VIDEO_EXT_MIME[extMatch[1]]) || 'video/mp4';
  }

  function compressImageFileToBlob(file, maxSide = 1536, quality = 0.84) {
    return new Promise((resolve, reject) => {
      const rawMime = (file.type || '').toLowerCase();
      if (rawMime === 'image/gif' || rawMime === 'image/svg+xml') {
        const measure = APP.media && typeof APP.media.measureImageDimensions === 'function'
          ? APP.media.measureImageDimensions(file)
          : Promise.resolve({ w: 0, h: 0 });
        measure.then((dims) => {
          resolve({
            blob: file,
            mimeType: rawMime || 'image/gif',
            w: dims.w || 0,
            h: dims.h || 0
          });
        }, reject);
        return;
      }

      const objUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const nw = img.naturalWidth || img.width || 1;
          const nh = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, maxSide / Math.max(nw, nh));
          const tw = Math.max(1, Math.round(nw * scale));
          const th = Math.max(1, Math.round(nh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, tw, th);
          URL.revokeObjectURL(objUrl);

          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob((outBlob) => {
              if (outBlob) {
                resolve({ blob: outBlob, mimeType: 'image/jpeg', w: tw, h: th });
              } else {
                const du = canvas.toDataURL('image/jpeg', quality);
                const parsed = APP.media ? APP.media.dataUrlToBlob(du, 'image/jpeg') : null;
                resolve({ blob: parsed ? parsed.blob : file, mimeType: 'image/jpeg', w: tw, h: th });
              }
            }, 'image/jpeg', quality);
          } else {
            const du = canvas.toDataURL('image/jpeg', quality);
            const parsed = APP.media ? APP.media.dataUrlToBlob(du, 'image/jpeg') : null;
            resolve({ blob: parsed ? parsed.blob : file, mimeType: 'image/jpeg', w: tw, h: th });
          }
        } catch (_) {
          try { URL.revokeObjectURL(objUrl); } catch (__) {}
          resolve({ blob: file, mimeType: rawMime || 'image/jpeg', w: 0, h: 0 });
        }
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
        resolve({ blob: file, mimeType: rawMime || 'image/jpeg', w: 0, h: 0 });
      };
      img.src = objUrl;
    });
  }

  function getAttachmentBadgeLabel(att) {
    if (att.kind === 'pdf') return 'PDF';
    const m = String(att.name || '').match(/\.([a-z0-9]{1,5})$/i);
    if (m) return m[1].toUpperCase();
    if (att.kind === 'image') return 'IMG';
    if (att.kind === 'audio') return 'AUD';
    if (att.kind === 'video') return 'VID';
    return 'TXT';
  }

  /* =========================================================================
     LAZY IMAGE OBSERVER & ASPECT-PRESERVING PLACEHOLDER BUILDERS
     ========================================================================= */
  let feedMediaObserver = null;
  let previewMediaObserver = null;

  function renderMissingImagePlaceholder(boxEl, info) {
    if (!boxEl) return;
    boxEl.classList.add('is-missing');
    boxEl.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'media-missing-inner';
    const ico = document.createElement('span');
    ico.className = 'media-missing-ico';
    ico.innerHTML = ICONS.mediaImage || '';
    const nameEl = document.createElement('div');
    nameEl.className = 'media-missing-name';
    nameEl.textContent = info.name || 'Image';
    const metaEl = document.createElement('div');
    metaEl.className = 'media-missing-meta';
    const parts = [getAttachmentBadgeLabel({ kind: 'image', name: info.name })];
    if (info.size > 0) parts.push(formatFileSizeShort(info.size));
    parts.push('Removed');
    metaEl.textContent = parts.join(' · ');
    inner.appendChild(ico);
    inner.appendChild(nameEl);
    inner.appendChild(metaEl);
    boxEl.appendChild(inner);
  }

  function loadLazyImageEl(imgEl) {
    if (!imgEl || !imgEl.isConnected) return;
    const mediaId = imgEl.dataset.lazyMediaId;
    if (!mediaId) return;
    imgEl.dataset.lazyVisible = '1';

    if (!APP.media || (APP.media.isReady && APP.media.isReady() && !APP.media.has(mediaId))) {
      const box = imgEl.closest('.msg-att-img-box, .ai-img-box');
      if (box) {
        renderMissingImagePlaceholder(box, {
          name: imgEl.dataset.mediaName || imgEl.alt || 'Image',
          size: Number(imgEl.dataset.mediaSize) || 0
        });
      }
      return;
    }

    if (imgEl.getAttribute('src')) return;
    const loadToken = String(Date.now() + Math.random());
    imgEl.dataset.lazyToken = loadToken;

    APP.media.acquireUrl(mediaId).then((url) => {
      if (!imgEl.isConnected || imgEl.dataset.lazyVisible !== '1' || imgEl.dataset.lazyToken !== loadToken) return;
      if (!url) {
        const box = imgEl.closest('.msg-att-img-box, .ai-img-box');
        if (box) {
          renderMissingImagePlaceholder(box, {
            name: imgEl.dataset.mediaName || imgEl.alt || 'Image',
            size: Number(imgEl.dataset.mediaSize) || 0
          });
        }
        return;
      }
      imgEl.src = url;
      if (typeof imgEl.decode === 'function') {
        imgEl.decode().catch(() => {});
      }
    }).catch(() => {});
  }

  function unloadLazyImageEl(imgEl) {
    if (!imgEl) return;
    imgEl.dataset.lazyVisible = '0';
    imgEl.dataset.lazyToken = '';
    if (imgEl.getAttribute('src')) {
      imgEl.removeAttribute('src');
    }
  }

  function createContainerMediaObserver(rootEl, rootMargin) {
    if (typeof IntersectionObserver !== 'function' || !rootEl) return null;
    return new IntersectionObserver((entries) => {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const imgEl = entry.target;
        if (entry.isIntersecting) {
          loadLazyImageEl(imgEl);
        } else {
          unloadLazyImageEl(imgEl);
        }
      }
    }, {
      root: rootEl,
      rootMargin: rootMargin || '400px 0px',
      threshold: 0.01
    });
  }

  function observeLazyImagesInContainer(containerEl, isPreview) {
    if (!containerEl) return;
    if (isPreview) {
      if (previewMediaObserver) previewMediaObserver.disconnect();
      previewMediaObserver = createContainerMediaObserver(containerEl, '300px 0px');
    } else {
      if (feedMediaObserver) feedMediaObserver.disconnect();
      feedMediaObserver = createContainerMediaObserver(containerEl, '400px 0px');
    }
    const obs = isPreview ? previewMediaObserver : feedMediaObserver;
    const imgs = containerEl.querySelectorAll('img[data-lazy-media-id]');
    imgs.forEach((imgEl) => {
      if (obs) {
        obs.observe(imgEl);
      } else {
        loadLazyImageEl(imgEl);
      }
    });
  }

  function unloadMediaInContainer(containerEl, isPreview) {
    if (isPreview && previewMediaObserver) {
      previewMediaObserver.disconnect();
    } else if (!isPreview && feedMediaObserver) {
      feedMediaObserver.disconnect();
    }
    if (!containerEl) return;
    containerEl.querySelectorAll('img[data-lazy-media-id]').forEach((imgEl) => {
      unloadLazyImageEl(imgEl);
    });
    containerEl.querySelectorAll('audio[data-lazy-media-id], video[data-lazy-media-id]').forEach((mediaEl) => {
      try { mediaEl.pause(); } catch (_) {}
      try { mediaEl.removeAttribute('src'); mediaEl.load(); } catch (_) {}
      const card = mediaEl.closest('.msg-att-media-card');
      const playBtn = card ? card.querySelector('.msg-att-lazy-btn') : null;
      mediaEl.remove();
      if (playBtn) playBtn.hidden = false;
    });
  }

  let pendingBackgroundScrollRestore = false;

  function unloadMediaForBackground() {
    if (imgLightboxEl && imgLightboxEl.classList.contains('open') && lightboxActiveMediaId) {
      closeImageLightbox();
    }
    clearTimeout(mainTailTrimTimer);
    mainTailTrimTimer = null;
    saveCurrentScrollPosition(true);
    savePreviewScrollSnapshot();
    unloadMediaInContainer(chatFeed, false);
    if (chatPreviewFeed) unloadMediaInContainer(chatPreviewFeed, true);

    if (typeof trimAllChatsToTail === 'function') {
      const activeChat = getActiveChat();
      const activeHadArchive = Boolean(activeChat && typeof hasLoadedArchiveInRam === 'function' && hasLoadedArchiveInRam(activeChat));
      const trimmedTotal = trimAllChatsToTail();
      if (trimmedTotal > 0 && activeHadArchive && activeChat && !hasLoadedArchiveInRam(activeChat)) {
        if (!state.editingMsgId && !(mainFeedSearch && mainFeedSearch.open)) {
          pendingBackgroundScrollRestore = true;
          renderFeed(false, { preserveScrollRecord: true });
        }
      }
      if (isPreviewOpen() && previewChatId) {
        const pChat = findChatForPreview(previewChatId);
        if (pChat && typeof hasLoadedArchiveInRam === 'function' && !hasLoadedArchiveInRam(pChat)) {
          const snap = previewSavedScroll && previewSavedScroll.chatId === pChat.id ? previewSavedScroll : null;
          renderPreviewMessages(pChat, {
            preserveScroll: true,
            keepAnchor: snap && snap.anchor ? snap.anchor : null,
            fallbackScrollTop: snap && typeof snap.scrollTop === 'number' ? snap.scrollTop : undefined,
            restoreAtBottom: Boolean(snap && snap.atBottom)
          });
        }
      }
    }
  }

  function rehydrateVisibleMedia() {
    if (pendingBackgroundScrollRestore) {
      pendingBackgroundScrollRestore = false;
      renderFeed(false, { restoreScroll: true });
    }
    if (chatFeed) observeLazyImagesInContainer(chatFeed, false);
    if (isPreviewOpen() && chatPreviewFeed) {
      observeLazyImagesInContainer(chatPreviewFeed, true);
    }
  }

  function computeImageBoxVars(w, h, isAiImage) {
    const nw = Number(w) || 0;
    const nh = Number(h) || 0;
    if (nw > 0 && nh > 0) {
      if (isAiImage) {
        return { ar: `${nw} / ${nh}`, widthPx: Math.min(nw, 358) };
      }
      const scale = Math.min(220 / nw, 220 / nh, 1);
      const dispW = Math.max(96, Math.min(220, Math.round(nw * scale)));
      return { ar: `${nw} / ${nh}`, widthPx: dispW };
    }
    return isAiImage ? { ar: '4 / 3', widthPx: 320 } : { ar: '4 / 3', widthPx: 196 };
  }

  function isMediaAvailable(mediaId, fallbackDirect) {
    if (mediaId) {
      if (APP.media && typeof APP.media.isReady === 'function' && APP.media.isReady()) {
        return APP.media.has(mediaId);
      }
      return true;
    }
    return Boolean(fallbackDirect);
  }

  function buildAttachmentElement(att) {
    if (!att) return null;
    const kind = att.kind || 'text';
    const name = att.name || (kind === 'image' ? 'Photo' : 'File');
    const size = Number(att.size) || 0;
    const mediaId = att.mediaId || '';
    const hasDirect = kind === 'text'
      ? (typeof att.textContent === 'string' && att.textContent.length > 0)
      : (typeof att.dataUrl === 'string' && att.dataUrl.length > 0);
    const available = isMediaAvailable(mediaId, hasDirect);

    if (kind === 'image') {
      const box = document.createElement('div');
      box.className = 'msg-att-img-box';
      const { ar, widthPx } = computeImageBoxVars(att.w, att.h, false);
      box.style.setProperty('--media-ar', ar);
      box.style.setProperty('--media-w', `${widthPx}px`);

      if (!available) {
        renderMissingImagePlaceholder(box, { name, size });
        return box;
      }

      const img = document.createElement('img');
      img.className = 'msg-att-img';
      img.alt = name;
      img.decoding = 'async';
      img.dataset.mediaName = name;
      img.dataset.mediaSize = String(size);
      img.dataset.mediaMime = att.mimeType || 'image/jpeg';

      if (mediaId) {
        img.dataset.lazyMediaId = mediaId;
        img.dataset.lightboxMediaId = mediaId;
        img.dataset.lightboxTitle = name;
      } else {
        img.src = att.dataUrl;
        img.loading = 'lazy';
        img.dataset.lightboxSrc = att.dataUrl;
        img.dataset.lightboxTitle = name;
      }
      box.appendChild(img);
      return box;
    }

    if (kind === 'audio' || kind === 'video') {
      const mediaCard = document.createElement('div');
      mediaCard.className = `msg-att-media-card${available ? '' : ' is-missing'}`;
      const sizeParts = [];
      if (size > 0) sizeParts.push(formatFileSizeShort(size));
      if (!available) sizeParts.push('Removed');
      const sizeHtml = sizeParts.length > 0
        ? `<span class="msg-att-media-size">${escapeHtml(sizeParts.join(' · '))}</span>`
        : '';
      mediaCard.innerHTML = `<div class="msg-att-media-head"><span class="attach-file-badge">${escapeHtml(getAttachmentBadgeLabel(att))}</span><span class="msg-att-chip-name">${escapeHtml(name)}</span>${sizeHtml}</div>`;

      if (available) {
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'msg-att-lazy-btn';
        playBtn.textContent = kind === 'video' ? '▶ Open video' : '▶ Load audio';
        playBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle') return;
          if (kind === 'video') {
            openMediaViewer(att);
            return;
          }
          let srcUrl = att.dataUrl || '';
          if (mediaId && APP.media) {
            playBtn.textContent = 'Loading…';
            playBtn.disabled = true;
            srcUrl = await APP.media.acquireUrl(mediaId);
            playBtn.disabled = false;
            if (!srcUrl) {
              playBtn.textContent = 'Removed';
              mediaCard.classList.add('is-missing');
              return;
            }
          }
          playBtn.hidden = true;
          const audioEl = document.createElement('audio');
          audioEl.className = 'msg-att-audio';
          audioEl.controls = true;
          audioEl.preload = 'metadata';
          if (mediaId) audioEl.dataset.lazyMediaId = mediaId;
          audioEl.src = srcUrl;
          mediaCard.appendChild(audioEl);
          try { audioEl.play(); } catch (_) {}
        });
        mediaCard.appendChild(playBtn);
      }
      return mediaCard;
    }

    // Documents (PDF, text, other)
    const chip = document.createElement('div');
    chip.className = `msg-att-chip${available ? ' is-clickable' : ' is-missing'}`;
    const metaParts = [];
    if (size > 0) metaParts.push(formatFileSizeShort(size));
    if (!available) metaParts.push('Removed');
    const metaHtml = metaParts.length > 0
      ? `<span class="msg-att-media-size">${escapeHtml(metaParts.join(' · '))}</span>`
      : '';
    chip.innerHTML = `<span class="attach-file-badge">${escapeHtml(getAttachmentBadgeLabel(att))}</span><span class="msg-att-chip-name">${escapeHtml(name)}</span>${metaHtml}`;
    if (available) {
      chip.setAttribute('role', 'button');
      chip.tabIndex = 0;
      chip.addEventListener('click', (e) => {
        if (state.micState !== 'idle' || chip.closest('.msg-collapsible.is-collapsed')) return;
        e.stopPropagation();
        openMediaViewer(att);
      });
    }
    return chip;
  }

  function buildAiImageElement(im) {
    if (!im) return null;
    const alt = im.alt || 'Image';
    const mediaId = im.mediaId || '';
    const size = Number(im.size) || 0;

    if (mediaId) {
      const box = document.createElement('div');
      box.className = 'ai-img-box';
      const { ar, widthPx } = computeImageBoxVars(im.w, im.h, true);
      box.style.setProperty('--media-ar', ar);
      box.style.setProperty('--media-w', `${widthPx}px`);

      if (!isMediaAvailable(mediaId, false)) {
        renderMissingImagePlaceholder(box, { name: alt, size });
        return box;
      }

      const imgEl = document.createElement('img');
      imgEl.className = 'ai-img-el';
      imgEl.alt = alt;
      imgEl.decoding = 'async';
      imgEl.dataset.lazyMediaId = mediaId;
      imgEl.dataset.lightboxMediaId = mediaId;
      imgEl.dataset.lightboxTitle = alt;
      imgEl.dataset.mediaName = alt;
      imgEl.dataset.mediaSize = String(size);
      imgEl.dataset.mediaMime = im.mimeType || 'image/png';
      box.appendChild(imgEl);
      return box;
    }

    if (!im.url || !isSafeRenderImageUrl(im.url)) return null;
    const imgEl = document.createElement('img');
    imgEl.className = 'ai-img-el';
    imgEl.src = im.url;
    imgEl.alt = alt;
    imgEl.loading = 'lazy';
    imgEl.decoding = 'async';
    imgEl.referrerPolicy = 'no-referrer';
    imgEl.dataset.lightboxSrc = im.url;
    imgEl.dataset.lightboxTitle = alt;
    imgEl.dataset.fallbackUrl = im.url;
    return imgEl;
  }

  function renderAttachTray() {
    const list = state.pendingAttachments || [];
    attachTrayEl.innerHTML = '';
    attachTrayEl.classList.toggle('has-items', list.length > 0);

    list.forEach((att) => {
      const card = document.createElement('div');
      card.className = `attach-item ${att.kind === 'image' ? 'is-image' : 'is-file'}`;

      if (att.kind === 'image') {
        const img = document.createElement('img');
        img.className = 'attach-item-thumb';
        img.alt = att.name || 'Photo';
        if (att.mediaId && APP.media) {
          APP.media.acquireUrl(att.mediaId).then((url) => {
            if (url && img.isConnected) img.src = url;
          }).catch(() => {});
        } else if (att.dataUrl) {
          img.src = att.dataUrl;
        }
        img.addEventListener('click', () => openMediaViewer(att));
        card.appendChild(img);
      } else {
        const badge = document.createElement('span');
        badge.className = 'attach-file-badge';
        badge.textContent = getAttachmentBadgeLabel(att);
        card.appendChild(badge);

        const meta = document.createElement('div');
        meta.className = 'attach-file-meta';
        meta.innerHTML = `<span class="attach-file-name">${escapeHtml(att.name || 'File')}</span><span class="attach-file-size">${escapeHtml(formatFileSizeShort(att.size))}</span>`;
        card.appendChild(meta);
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => openMediaViewer(att));
      }

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'attach-remove-btn';
      rmBtn.setAttribute('aria-label', 'Remove attachment');
      rmBtn.textContent = '×';
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        state.pendingAttachments = state.pendingAttachments.filter((item) => item.id !== att.id);
        renderAttachTray();
        if (APP.ui) APP.ui.syncSendButton();
        if (APP.ui) APP.ui.syncFloatingPanelsPosition();
        if (att.mediaId && APP.media && typeof APP.media.gcUnused === 'function') {
          APP.media.gcUnused({ silent: true });
        }
      });
      card.appendChild(rmBtn);
      attachTrayEl.appendChild(card);
    });

    if (APP.ui) APP.ui.syncFloatingPanelsPosition();
  }

  async function processSelectedFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    let added = 0;

    for (let i = 0; i < files.length; i++) {
      if (state.pendingAttachments.length >= MAX_PENDING_ATTACHMENTS) {
        showToast(`Maximum ${MAX_PENDING_ATTACHMENTS} files per message`);
        break;
      }

      const file = files[i];
      if (!file) continue;
      const name = file.name || `file-${Date.now()}`;
      const mime = (file.type || '').toLowerCase();

      if (file.size > MAX_RAW_FILE_BYTES) {
        showToast(`${name}: file exceeds 20 MB`);
        continue;
      }

      const isImage = mime.startsWith('image/') || IMAGE_EXT_RE.test(name);
      const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(name);
      const isAudio =
        mime.startsWith('audio/') ||
        (!mime.startsWith('video/') && AUDIO_EXT_RE.test(name));
      const isVideo =
        !isAudio && (mime.startsWith('video/') || VIDEO_EXT_RE.test(name));
      const isKnownText =
        mime.startsWith('text/') ||
        mime.includes('json') ||
        mime.includes('xml') ||
        mime.includes('javascript') ||
        mime.includes('ecmascript') ||
        mime.includes('yaml') ||
        mime.includes('csv') ||
        TEXT_EXT_RE.test(name);

      try {
        if (isImage) {
          const res = await compressImageFileToBlob(file);
          const saved = APP.media
            ? await APP.media.putBlob(res.blob, { mimeType: res.mimeType, w: res.w, h: res.h })
            : null;
          if (!saved || !saved.mediaId) {
            showToast(`Failed to store ${name}`);
            continue;
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            mediaId: saved.mediaId,
            kind: 'image',
            name,
            mimeType: saved.mimeType || res.mimeType,
            size: saved.size || res.blob.size || file.size,
            w: saved.w || res.w || undefined,
            h: saved.h || res.h || undefined
          });
          added += 1;
        } else if (isPdf) {
          if (file.size > MAX_PDF_FILE_BYTES) {
            showToast(`${name}: PDF exceeds 10 MB`);
            continue;
          }
          const saved = APP.media
            ? await APP.media.putBlob(file, { mimeType: 'application/pdf' })
            : null;
          if (!saved || !saved.mediaId) {
            showToast(`Failed to store ${name}`);
            continue;
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            mediaId: saved.mediaId,
            kind: 'pdf',
            name,
            mimeType: 'application/pdf',
            size: saved.size || file.size
          });
          added += 1;
        } else if (isAudio) {
          if (file.size > MAX_AUDIO_FILE_BYTES) {
            showToast(`${name}: audio exceeds 20 MB`);
            continue;
          }
          const resolvedMime = resolveAudioMime(mime, name);
          const saved = APP.media
            ? await APP.media.putBlob(file, { mimeType: resolvedMime })
            : null;
          if (!saved || !saved.mediaId) {
            showToast(`Failed to store ${name}`);
            continue;
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            mediaId: saved.mediaId,
            kind: 'audio',
            name,
            mimeType: resolvedMime,
            size: saved.size || file.size
          });
          added += 1;
        } else if (isVideo) {
          if (file.size > MAX_VIDEO_FILE_BYTES) {
            showToast(`${name}: video exceeds 20 MB`);
            continue;
          }
          const resolvedMime = resolveVideoMime(mime, name);
          const saved = APP.media
            ? await APP.media.putBlob(file, { mimeType: resolvedMime })
            : null;
          if (!saved || !saved.mediaId) {
            showToast(`Failed to store ${name}`);
            continue;
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            mediaId: saved.mediaId,
            kind: 'video',
            name,
            mimeType: resolvedMime,
            size: saved.size || file.size
          });
          added += 1;
        } else if (isKnownText || file.size <= 1.5 * 1024 * 1024) {
          const textRaw = await file.text();
          // Reject obvious binary files containing null bytes
          if (textRaw.includes('\u0000')) {
            showToast(`${name}: binary format is not supported`);
            continue;
          }
          let clipped = textRaw;
          if (clipped.length > MAX_TEXT_FILE_CHARS) {
            clipped = clipped.slice(0, MAX_TEXT_FILE_CHARS) + '\n\n[...file truncated at 180k character limit...]';
          }
          const textMime = mime || 'text/plain;charset=utf-8';
          const saved = APP.media
            ? await APP.media.putText(clipped, { mimeType: textMime })
            : null;
          if (!saved || !saved.mediaId) {
            showToast(`Failed to store ${name}`);
            continue;
          }
          state.pendingAttachments.push({
            id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 10000),
            mediaId: saved.mediaId,
            kind: 'text',
            name,
            mimeType: textMime,
            size: saved.size || file.size
          });
          added += 1;
        } else {
          showToast(`${name}: use photos, videos, audio, PDF, or text files`);
        }
      } catch (_) {
        showToast(`Failed to read ${name}`);
      }
    }

    if (added > 0) {
      renderAttachTray();
      if (APP.ui) APP.ui.syncSendButton();
      if (APP.ui) APP.ui.updateComposerLayout();
    }
  }

  attachFileInput.addEventListener('change', () => {
    const files = attachFileInput.files;
    if (files && files.length > 0) {
      processSelectedFiles(files);
    }
    attachFileInput.value = '';
  });

  /* =========================================================================
     MARKDOWN RENDERER & CODE BLOCK COPY DELEGATION
     ========================================================================= */
  function isSafeRenderImageUrl(url) {
    const u = String(url || '').trim();
    return /^https?:\/\//i.test(u) || /^data:image\/(?:png|jpe?g|webp|gif|svg\+xml|avif);base64,[A-Za-z0-9+/=]+$/i.test(u);
  }

  function buildRenderedImageHtml(src, alt) {
    const cleanAlt = String(alt || 'Image').trim();
    return (
      `<span class="md-img-wrap">` +
        `<img class="md-img" src="${src}" alt="${cleanAlt}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-lightbox-src="${src}" data-lightbox-title="${cleanAlt}" data-fallback-url="${src}">` +
      `</span>`
    );
  }

  function applyBasicEmphasis(str) {
    let out = str;
    out = out.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(^|[\s(>])__([^_]+?)__(?=[\s)<.,!?:;]|$)/g, '$1<strong>$2</strong>');
    out = out.replace(/(^|[\s(>])\*([^*\n]+?)\*(?=[\s)<.,!?:;]|$)/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+?)~~/g, '<del>$1</del>');
    return out;
  }

  function trimTrailingUrlPunctuation(rawUrl) {
    let url = rawUrl;
    let trailing = '';
    while (url.length > 0) {
      const last = url[url.length - 1];
      if (/[.,;:!?»”'"]/.test(last)) {
        trailing = last + trailing;
        url = url.slice(0, -1);
        continue;
      }
      if (last === ')') {
        const opens = (url.match(/\(/g) || []).length;
        const closes = (url.match(/\)/g) || []).length;
        if (closes > opens) {
          trailing = last + trailing;
          url = url.slice(0, -1);
          continue;
        }
      }
      if (last === ']') {
        const opens = (url.match(/\[/g) || []).length;
        const closes = (url.match(/\]/g) || []).length;
        if (closes > opens) {
          trailing = last + trailing;
          url = url.slice(0, -1);
          continue;
        }
      }
      break;
    }
    return { url, trailing };
  }

  function formatInlineMarkdown(raw, hideIncompleteTagTail = false) {
    const codeTokens = [];
    const mediaTokens = [];
    const pushMedia = (html) => {
      const idx = mediaTokens.length;
      mediaTokens.push(html);
      return `@@MDMEDIA_${idx}@@`;
    };

    let s = escapeHtml(raw);

    // 1. Protect inline code spans first
    s = s.replace(/`([^`\n]+)`/g, (_, inner) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${inner}</code>`);
      return `@@INLINECODE_${idx}@@`;
    });

    // 2. Always hide speech tags on screen (raw tags stay stored in IndexedDB for TTS)
    s = stripWhitelistedTtsTags(s, hideIncompleteTagTail);

    // 3. Linked Markdown Images: [![alt](imgUrl)](linkUrl)
    s = s.replace(
      /\[!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (full, alt, imgUrl, linkUrl) => {
        if (!isSafeRenderImageUrl(imgUrl)) return full;
        return pushMedia(
          `<a class="md-link" href="${linkUrl}" target="_blank" rel="noopener noreferrer">${buildRenderedImageHtml(imgUrl, alt)}</a>`
        );
      }
    );

    // 4. Markdown Images: ![alt](url) or ![alt](data:image/...;base64,...)
    s = s.replace(
      /!\[([^\]]*)\]\(((?:https?:\/\/|data:image\/)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (full, alt, imgUrl) => {
        if (!isSafeRenderImageUrl(imgUrl)) return full;
        return pushMedia(buildRenderedImageHtml(imgUrl, alt));
      }
    );

    // 5. Markdown Links: [label](https://...) (supports balanced parens in URLs & optional title)
    s = s.replace(
      /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)(?:\s+&quot;[^&]*&quot;)?\)/gi,
      (_, label, url) => {
        const styledLabel = applyBasicEmphasis(label);
        return pushMedia(
          `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${styledLabel}</a>`
        );
      }
    );

    // 6. Autolinks: <https://...> (escaped to &lt;https://...&gt;)
    s = s.replace(/&lt;(https?:\/\/[^\s<>]+)&gt;/gi, (_, url) => {
      return pushMedia(
        `<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
      );
    });

    // 7. Bare http/https URLs outside existing protected tokens
    s = s.replace(/(^|[\s(>«“])(https?:\/\/[^\s<>]+)/gi, (full, prefix, rawUrl) => {
      const { url, trailing } = trimTrailingUrlPunctuation(rawUrl);
      if (!url) return full;
      return (
        prefix +
        pushMedia(`<a class="md-link" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`) +
        trailing
      );
    });

    // 8. Bare www.example.com links
    s = s.replace(/(^|[\s(>«“])(www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>]*)?)/gi, (full, prefix, rawHost) => {
      const { url, trailing } = trimTrailingUrlPunctuation(rawHost);
      if (!url) return full;
      return (
        prefix +
        pushMedia(`<a class="md-link" href="https://${url}" target="_blank" rel="noopener noreferrer">${url}</a>`) +
        trailing
      );
    });

    // 9. Bold / Italic / Strikethrough (all URLs & image srcs are safely protected)
    s = applyBasicEmphasis(s);

    // 10. Restore protected links/images & inline code
    s = s.replace(/@@MDMEDIA_(\d+)@@/g, (_, idx) => mediaTokens[Number(idx)] || '');
    s = s.replace(/@@INLINECODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  }

  function renderTextSegmentToHtml(segment, isTrailingStream = false) {
    // Strip {{tag}} and legacy IR tokens outside inline code BEFORE block parsing so leading tags
    // never break Markdown headings (#), list items (- / 1.), or blockquotes (>).
    const cleanedSegment = stripTtsTagsOutsideCode(segment, isTrailingStream);
    if (!cleanedSegment) return '';
    const lines = cleanedSegment.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let paraLines = [];
    let listItems = [];

    const flushPara = () => {
      if (paraLines.length === 0) return;
      const rendered = paraLines
        .map((item) => formatInlineMarkdown(item.text, item.isLast).trim())
        .filter(Boolean);
      if (rendered.length > 0) {
        out.push(`<p>${rendered.join('<br>')}</p>`);
      }
      paraLines = [];
    };

    const flushList = () => {
      if (listItems.length === 0) return;
      const rendered = listItems
        .map((item) => formatInlineMarkdown(item.text, item.isLast).trim())
        .filter(Boolean);
      if (rendered.length > 0) {
        out.push(`<ul>${rendered.map((it) => `<li>${it}</li>`).join('')}</ul>`);
      }
      listItems = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const isLastLine = isTrailingStream && i === lines.length - 1;

      if (!trimmed) {
        flushPara();
        flushList();
        continue;
      }

      // Headings (# .. ######)
      const hMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
      if (hMatch) {
        flushPara();
        flushList();
        const hHtml = formatInlineMarkdown(hMatch[1], isLastLine).trim();
        if (hHtml) out.push(`<p><strong>${hHtml}</strong></p>`);
        continue;
      }

      // Unordered or ordered list items
      const ulMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        listItems.push({ text: ulMatch[1], isLast: isLastLine });
        continue;
      }

      // Blockquote
      const bqMatch = trimmed.match(/^>\s?(.*)$/);
      if (bqMatch) {
        flushPara();
        flushList();
        const bqHtml = formatInlineMarkdown(bqMatch[1], isLastLine).trim();
        if (bqHtml) out.push(`<p style="padding-left:10px;opacity:0.86;">${bqHtml}</p>`);
        continue;
      }

      // Horizontal rule
      if (/^([-*_]){3,}$/.test(trimmed)) {
        flushPara();
        flushList();
        continue;
      }

      flushList();
      paraLines.push({ text: line, isLast: isLastLine });
    }

    flushPara();
    flushList();
    return out.join('');
  }

  const collapsedCodeBlocks = new Set();
  const MAX_COLLAPSED_CODE_STATE = 200;

  function setCodeBlockCollapsedState(msgId, codeIdx, collapsed) {
    if (!msgId || codeIdx === undefined || codeIdx === null || codeIdx === '') return;
    const key = `${msgId}:${codeIdx}`;
    if (collapsed) {
      if (collapsedCodeBlocks.has(key)) collapsedCodeBlocks.delete(key);
      collapsedCodeBlocks.add(key);
      while (collapsedCodeBlocks.size > MAX_COLLAPSED_CODE_STATE) {
        collapsedCodeBlocks.delete(collapsedCodeBlocks.keys().next().value);
      }
    } else {
      collapsedCodeBlocks.delete(key);
    }
  }

  function handleCodeBlockCollapseClick(collapseBtn, isPreview = false) {
    const wrap = collapseBtn.closest('.code-block-wrap');
    if (!wrap) return;
    const collapsed = wrap.classList.toggle('is-collapsed');
    collapseBtn.textContent = collapsed ? 'Expand' : 'Collapse';
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));

    const msgBlock = wrap.closest('.msg-block');
    const msgId = msgBlock ? (msgBlock.dataset.msgId || msgBlock.dataset.previewMsgId || '') : '';
    const codeIdx = wrap.dataset.codeIdx;
    setCodeBlockCollapsedState(msgId, codeIdx, collapsed);

    if (isPreview) {
      if (isPreviewOpen() && !previewTouching) {
        alignPreviewTop({ animate: false, preferDown: false });
      }
    } else {
      syncMainFeedBottomSnap({ force: true, keepAtBottom: autoScrollEnabled });
      syncAutoScrollMetrics();
      saveCurrentScrollPosition(false);
      if (APP.ui) APP.ui.updateScrollBottomBtn();
    }
  }

  function buildCodeBlockHtml(lang, codeText, blockIdx = 0, isCollapsed = false) {
    const cleanLang = (lang || 'code').trim().slice(0, 24) || 'code';
    const trimmedCode = codeText.replace(/^\n/, '').replace(/\n$/, '');
    const collapsedClass = isCollapsed ? ' is-collapsed' : '';
    const toggleLabel = isCollapsed ? 'Expand' : 'Collapse';
    return (
      `<div class="code-block-wrap${collapsedClass}" data-code-idx="${blockIdx}">` +
        `<div class="code-block-head">` +
          `<span class="code-block-lang">${escapeHtml(cleanLang)}</span>` +
          `<div class="code-block-actions">` +
            `<button class="code-collapse-btn" type="button" data-code-collapse aria-expanded="${!isCollapsed}">${toggleLabel}</button>` +
            `<button class="code-copy-btn" type="button" data-code-copy>Copy</button>` +
          `</div>` +
        `</div>` +
        `<pre><code>${escapeHtml(trimmedCode)}</code></pre>` +
      `</div>`
    );
  }

  function renderMarkdownToHtml(md, isStreaming = false, msgId = null) {
    if (!md) {
      return isStreaming ? '<p><span class="stream-cursor"></span></p>' : '';
    }

    const src = String(md).replace(/\r\n/g, '\n');
    const parts = [];
    const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let codeBlockIdx = 0;
    let match;

    while ((match = fenceRe.exec(src)) !== null) {
      if (match.index > lastIdx) {
        const before = src.slice(lastIdx, match.index);
        if (before.trim()) parts.push(renderTextSegmentToHtml(before));
      }
      const isCollapsed = Boolean(msgId && collapsedCodeBlocks.has(`${msgId}:${codeBlockIdx}`));
      parts.push(buildCodeBlockHtml(match[1], match[2], codeBlockIdx, isCollapsed));
      codeBlockIdx += 1;
      lastIdx = fenceRe.lastIndex;
    }

    const tail = src.slice(lastIdx);
    if (tail) {
      // Handle an unclosed fenced code block while streaming
      const openFence = tail.match(/^([\s\S]*?)```([^\n`]*)\n([\s\S]*)$/);
      if (openFence) {
        if (openFence[1].trim()) {
          parts.push(renderTextSegmentToHtml(openFence[1]));
        }
        const isCollapsed = Boolean(msgId && collapsedCodeBlocks.has(`${msgId}:${codeBlockIdx}`));
        parts.push(buildCodeBlockHtml(openFence[2], openFence[3], codeBlockIdx, isCollapsed));
        codeBlockIdx += 1;
      } else if (tail.trim()) {
        parts.push(renderTextSegmentToHtml(tail, isStreaming));
      }
    }

    let html = parts.join('');
    if (!html && !isStreaming) {
      const fallbackText = stripTtsTagsOutsideCode(src, false);
      html = `<p>${escapeHtml(fallbackText)}</p>`;
    } else if (!html && isStreaming) {
      html = '<p></p>';
    }

    if (isStreaming) {
      const cursor = '<span class="stream-cursor"></span>';
      if (html.endsWith('</p>')) {
        html = html.slice(0, -4) + cursor + '</p>';
      } else if (html.endsWith('</li></ul>')) {
        html = html.slice(0, -10) + cursor + '</li></ul>';
      } else {
        html += cursor;
      }
    }

    return html;
  }

  // Event delegation for Copy buttons & fullscreen image Lightbox inside chatFeed
  chatFeed.addEventListener('click', (e) => {
    const lbMediaTarget = e.target && e.target.closest ? e.target.closest('[data-lightbox-media-id]') : null;
    if (lbMediaTarget && state.micState === 'idle' && !lbMediaTarget.closest('.msg-collapsible.is-collapsed')) {
      e.stopPropagation();
      openMediaViewer({
        mediaId: lbMediaTarget.dataset.lightboxMediaId,
        kind: 'image',
        name: lbMediaTarget.dataset.lightboxTitle || lbMediaTarget.getAttribute('alt') || 'Image',
        mimeType: lbMediaTarget.dataset.mediaMime || 'image/jpeg',
        size: Number(lbMediaTarget.dataset.mediaSize) || 0
      });
      return;
    }

    const lbTarget = e.target && e.target.closest ? e.target.closest('[data-lightbox-src]') : null;
    if (lbTarget && state.micState === 'idle' && !lbTarget.closest('.msg-collapsible.is-collapsed')) {
      // If wrapped inside an <a> link, let normal link navigation happen unless direct image
      if (!lbTarget.closest('a.md-link')) {
        e.stopPropagation();
        openImageLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxTitle || lbTarget.getAttribute('alt') || '');
        return;
      }
    }

    const collapseBtn = e.target && e.target.closest ? e.target.closest('[data-code-collapse]') : null;
    if (collapseBtn && state.micState === 'idle' && !collapseBtn.closest('.msg-collapsible.is-collapsed')) {
      e.stopPropagation();
      handleCodeBlockCollapseClick(collapseBtn, false);
      return;
    }

    const btn = e.target && e.target.closest ? e.target.closest('[data-code-copy]') : null;
    if (!btn || state.micState !== 'idle') return;
    e.stopPropagation();
    const wrap = btn.closest('.code-block-wrap');
    const codeEl = wrap ? wrap.querySelector('pre code') : null;
    if (!codeEl) return;
    copyWithTrack(codeEl.textContent || '');
    btn.textContent = 'Copied';
    setTimeout(() => {
      if (btn.isConnected) btn.textContent = 'Copy';
    }, 1100);
  });

  // Graceful fallback if a remote AI markdown image fails to load (hotlink block / 404)
  chatFeed.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.matches('img.md-img, img.ai-img-el')) return;
    const url = img.dataset.fallbackUrl || img.getAttribute('src') || '';
    if (!/^https?:\/\//i.test(url)) return;
    const alt = img.getAttribute('alt') || 'Open image';
    const link = document.createElement('a');
    link.className = 'md-img-fallback';
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `${alt} ↗`;
    const parentWrap = img.closest('.md-img-wrap');
    if (parentWrap) parentWrap.replaceWith(link);
    else img.replaceWith(link);
  }, true);

  /* =========================================================================
     SMOOTH GEMINI-STYLE MESSAGE COLLAPSE & TOP-ANCHORED SCROLL ENGINE
     ========================================================================= */
  const MSG_COLLAPSED_LINES = 3;
  const MSG_MIN_COLLAPSED_LINES = 2;
  const activeCollapseAnims = new WeakMap();
  const activeCollapseAnimSet = new Set();
  let collapseScrollInterrupted = false;

  // Material 3 / Gemini cubic-bezier(0.2, 0, 0, 1) solver
  function sampleCubicBezier(t, x1, y1, x2, y2) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;

    const sampleX = (u) => ((ax * u + bx) * u + cx) * u;
    const sampleY = (u) => ((ay * u + by) * u + cy) * u;
    const sampleDerivX = (u) => (3 * ax * u + 2 * bx) * u + cx;

    let u = t;
    for (let i = 0; i < 6; i++) {
      const dx = sampleX(u) - t;
      if (Math.abs(dx) < 1e-5) break;
      const d = sampleDerivX(u);
      if (Math.abs(d) < 1e-6) break;
      u -= dx / d;
    }
    if (u < 0 || u > 1 || Math.abs(sampleX(u) - t) > 1e-4) {
      let lo = 0;
      let hi = 1;
      u = t;
      for (let i = 0; i < 12; i++) {
        const x = sampleX(u);
        if (Math.abs(x - t) < 1e-5) break;
        if (x < t) lo = u;
        else hi = u;
        u = 0.5 * (lo + hi);
      }
    }
    return sampleY(Math.max(0, Math.min(1, u)));
  }

  const COLLAPSE_LOWER_SHIFT_THRESHOLD_RATIO = 0.15;
  const ATOMIC_COLLAPSE_SELECTOR = 'img, video, audio, .msg-att-img-box, .ai-img-box, .msg-att-chip, .msg-att-media-card, .ai-citation-chip, .md-img-fallback, .code-block-head';
  let sharedMeasureRange = null;

  function getMsgLineHeightPx(collapsible) {
    const body = collapsible ? collapsible.querySelector('.msg-body') : null;
    if (body) {
      const lh = parseFloat(window.getComputedStyle(body).lineHeight);
      if (Number.isFinite(lh) && lh > 0) return lh;
    }
    return 17 * 1.52;
  }

  function collectVisualRowsTopWindow(collapsible, maxInspectY) {
    const containerRect = collapsible.getBoundingClientRect();
    if (!containerRect || containerRect.width <= 0) return null;

    const containerTop = containerRect.top;
    const rawBands = [];
    if (!sharedMeasureRange) sharedMeasureRange = document.createRange();

    const walk = (node) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 1) {
          const el = child;
          const r = el.getBoundingClientRect();
          if (r.height <= 0 && r.width <= 0) continue;
          const relTop = r.top - containerTop;
          const relBottom = r.bottom - containerTop;
          if (relTop > maxInspectY) continue;

          if (el.matches && el.matches(ATOMIC_COLLAPSE_SELECTOR)) {
            if (relBottom > 0) {
              rawBands.push({ top: Math.max(0, relTop), bottom: relBottom });
            }
            continue;
          }

          if (el.tagName === 'CODE' && !el.closest('pre')) {
            const rects = el.getClientRects();
            for (let i = 0; i < rects.length; i++) {
              const cr = rects[i];
              if (cr.width < 1 || cr.height < 2) continue;
              const ct = cr.top - containerTop;
              const cb = cr.bottom - containerTop;
              if (ct > maxInspectY) continue;
              if (cb > 0) rawBands.push({ top: Math.max(0, ct), bottom: cb });
            }
            continue;
          }

          walk(el);
        } else if (child.nodeType === 3) {
          if (!child.nodeValue || !/\S/.test(child.nodeValue)) continue;
          sharedMeasureRange.selectNodeContents(child);
          const rects = sharedMeasureRange.getClientRects();
          for (let i = 0; i < rects.length; i++) {
            const cr = rects[i];
            if (cr.width < 1 || cr.height < 2) continue;
            const ct = cr.top - containerTop;
            const cb = cr.bottom - containerTop;
            if (ct > maxInspectY) continue;
            if (cb > 0) rawBands.push({ top: Math.max(0, ct), bottom: cb });
          }
        }
      }
    };

    walk(collapsible);
    if (rawBands.length === 0) return [];

    rawBands.sort((a, b) => (a.top - b.top) || (a.bottom - b.bottom));
    const merged = [rawBands[0]];
    for (let i = 1; i < rawBands.length; i++) {
      const cur = rawBands[i];
      const prev = merged[merged.length - 1];
      if (cur.top < prev.bottom - 2) {
        if (cur.bottom > prev.bottom) prev.bottom = cur.bottom;
      } else {
        merged.push(cur);
      }
    }
    return merged;
  }

  function computeCollapsedMetrics(collapsible, knownNaturalHeight) {
    const lh = getMsgLineHeightPx(collapsible);
    const nominalMax = lh * MSG_COLLAPSED_LINES;
    const budget = nominalMax + 4;
    const naturalH = Number.isFinite(knownNaturalHeight) && knownNaturalHeight > 0
      ? knownNaturalHeight
      : collapsible.scrollHeight;

    const defaultFadeH = Math.round(lh * 1.35);

    if (naturalH <= budget + 1) {
      return {
        height: naturalH,
        fadeHeight: defaultFadeH,
        willOverflow: false
      };
    }

    const rows = collectVisualRowsTopWindow(collapsible, budget + lh * 2.5);
    if (!rows || rows.length === 0) {
      const fallbackH = Math.round(nominalMax);
      return {
        height: fallbackH,
        fadeHeight: defaultFadeH,
        willOverflow: naturalH > fallbackH + 2
      };
    }

    let lastIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].bottom <= budget) {
        lastIdx = i;
      } else {
        break;
      }
    }

    // First atomic element itself (e.g. tall image) exceeds budget: crop cleanly at nominal height
    if (lastIdx === -1) {
      const fallbackH = Math.round(nominalMax);
      return {
        height: fallbackH,
        fadeHeight: Math.round(lh * 1.5),
        willOverflow: naturalH > fallbackH + 2
      };
    }

    // Guarantee at least MSG_MIN_COLLAPSED_LINES (2) visible rows when message has >= 2 text rows
    const minLastIdx = (
      rows.length >= MSG_MIN_COLLAPSED_LINES &&
      (rows[MSG_MIN_COLLAPSED_LINES - 1].bottom - rows[MSG_MIN_COLLAPSED_LINES - 1].top) <= lh * 2.4
    ) ? (MSG_MIN_COLLAPSED_LINES - 1) : 0;

    if (lastIdx < minLastIdx) {
      lastIdx = minLastIdx;
    }

    // Cut cleanly in the inter-line gap without collapsing multi-line messages below minLastIdx
    while (lastIdx >= minLastIdx) {
      const lastRow = rows[lastIdx];
      const nextRow = rows[lastIdx + 1] || null;

      if (!nextRow) {
        if (naturalH <= lastRow.bottom + 8) {
          return {
            height: naturalH,
            fadeHeight: defaultFadeH,
            willOverflow: false
          };
        }
        const cutY = Math.min(naturalH, Math.ceil(lastRow.bottom + Math.min(8, lh * 0.28)));
        const rowH = Math.max(lh * 0.75, lastRow.bottom - lastRow.top);
        const gapBelow = Math.max(0, cutY - lastRow.bottom);
        const fadeH = Math.round(Math.min(cutY, rowH * 1.15 + gapBelow));
        return {
          height: cutY,
          fadeHeight: fadeH,
          willOverflow: naturalH > cutY + 2
        };
      }

      const gap = nextRow.top - lastRow.bottom;
      if (gap >= -0.5 || lastIdx === minLastIdx) {
        let finalCutY;
        if (gap >= 3) {
          const safeMaxCut = Math.floor(nextRow.top - 1.5);
          const idealExtra = Math.min(8, Math.max(1.5, gap * 0.5));
          const cutY = Math.max(
            Math.ceil(lastRow.bottom),
            Math.min(safeMaxCut, Math.floor(lastRow.bottom + idealExtra))
          );
          finalCutY = Math.min(cutY, Math.floor(nextRow.top - 1));
        } else if (gap >= 0) {
          finalCutY = Math.max(
            Math.floor(lastRow.bottom),
            Math.min(Math.floor(nextRow.top), Math.round(lastRow.bottom + gap * 0.5))
          );
        } else {
          finalCutY = Math.floor(nextRow.top);
        }
        const rowH = Math.max(lh * 0.75, lastRow.bottom - lastRow.top);
        const gapBelow = Math.max(0, finalCutY - lastRow.bottom);
        const fadeH = Math.round(Math.min(finalCutY, rowH * 1.15 + gapBelow));
        return {
          height: Math.max(1, finalCutY),
          fadeHeight: Math.max(12, fadeH),
          willOverflow: true
        };
      }

      lastIdx -= 1;
    }

    const fallbackH = Math.round(nominalMax);
    return {
      height: fallbackH,
      fadeHeight: defaultFadeH,
      willOverflow: naturalH > fallbackH + 2
    };
  }

  function applyCollapsibleSnap(collapsible) {
    if (!collapsible || !collapsible.isConnected) return;
    if (!collapsible.classList.contains('is-collapsed')) {
      collapsible.classList.remove('has-fade');
      return;
    }
    const snap = computeCollapsedMetrics(collapsible);
    if (!snap.willOverflow && collapsible.classList.contains('user-collapsible')) {
      const hasPendingMedia = Array.from(collapsible.querySelectorAll('img')).some((im) => !im.complete || !im.naturalHeight);
      if (!hasPendingMedia && collapsible.scrollHeight > 0) {
        collapsible.classList.remove('is-collapsed', 'has-fade');
        collapsible.style.removeProperty('--msg-collapsed-h');
        collapsible.style.removeProperty('--msg-fade-h');
        const blk = collapsible.closest('.msg-block');
        if (blk) {
          const uc = blk.querySelector('.msg-user-card, .msg-note-card');
          if (uc) uc.classList.remove('collapsed');
          const fb = blk.querySelector('.collapse-btn');
          if (fb) {
            fb.classList.add('is-expanded');
            fb.setAttribute('aria-label', 'Collapse');
          }
          const isPreviewBlk = Boolean(chatPreviewFeed && chatPreviewFeed.contains(collapsible));
          const targetChat = isPreviewBlk ? findChatForPreview(previewChatId) : getActiveChat();
          const mId = isPreviewBlk ? blk.dataset.previewMsgId : blk.dataset.msgId;
          if (targetChat && mId) {
            const mObj = targetChat.messages.find((m) => m && m.id === mId);
            if (mObj) mObj.collapsed = false;
          }
        }
        return;
      }
    }
    collapsible.style.setProperty('--msg-collapsed-h', `${snap.height}px`);
    collapsible.style.setProperty('--msg-fade-h', `${snap.fadeHeight}px`);
    collapsible.classList.toggle('has-fade', snap.willOverflow);
  }

  function resyncCollapsedSnapsIn(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll('.msg-collapsible.is-collapsed').forEach((col) => {
      const blk = col.closest('.msg-block');
      if (blk && activeCollapseAnims.has(blk)) return;
      applyCollapsibleSnap(col);
    });
  }

  function resyncAllCollapsedSnaps() {
    resyncCollapsedSnapsIn(chatFeed);
    if (isPreviewOpen() && chatPreviewFeed) {
      resyncCollapsedSnapsIn(chatPreviewFeed);
    }
  }

  function hasActiveCollapseAnim(feedEl) {
    for (const rec of activeCollapseAnimSet) {
      if (!feedEl || rec.feedEl === feedEl) return true;
    }
    return false;
  }

  function interruptCollapseAnims(feedEl) {
    activeCollapseAnimSet.forEach((rec) => {
      if (!feedEl || rec.feedEl === feedEl) {
        rec.interrupted = true;
      }
    });
  }

  function cancelBlockCollapseAnim(block) {
    const rec = activeCollapseAnims.get(block);
    if (!rec) return;
    cancelAnimationFrame(rec.rafId);
    activeCollapseAnims.delete(block);
    activeCollapseAnimSet.delete(rec);
  }

  function cancelAllCollapseAnims(feedEl = null) {
    Array.from(activeCollapseAnimSet).forEach((rec) => {
      if (feedEl && rec.feedEl !== feedEl) return;
      cancelAnimationFrame(rec.rafId);
      if (rec.block) activeCollapseAnims.delete(rec.block);
      activeCollapseAnimSet.delete(rec);
    });
  }

  function toggleMessageCollapse(block, msg, chat, nextCollapsed, opts = null) {
    if (!block || !msg || !chat) return;
    if (state.micState !== 'idle') return;
    const isPreview = Boolean(opts && opts.isPreview);
    const feedEl = (opts && opts.feedEl) || (isPreview ? chatPreviewFeed : chatFeed);
    if (!feedEl) return;
    if (msg.role === 'user' && ((isPreview && previewEditingMsgId === msg.id) || (!isPreview && state.editingMsgId === msg.id))) return;

    const collapsed = Boolean(nextCollapsed);
    if (Boolean(msg.collapsed) === collapsed && !activeCollapseAnims.has(block)) return;

    msg.collapsed = collapsed;
    persistChat(chat);

    const foldBtn = block.querySelector('.collapse-btn');
    if (foldBtn) {
      foldBtn.classList.toggle('is-expanded', !collapsed);
      foldBtn.setAttribute('aria-label', collapsed ? 'Expand' : 'Collapse');
    }

    const userCard = block.querySelector('.msg-user-card, .msg-note-card');
    if (userCard) userCard.classList.toggle('collapsed', collapsed);

    const collapsible = block.querySelector('.msg-collapsible');
    if (!collapsible) return;

    cancelBlockCollapseAnim(block);
    if (isPreview) cancelPreviewSnap();

    const feedRect = feedEl.getBoundingClientRect();
    const blockRect = block.getBoundingClientRect();
    const blockTopInViewport = blockRect.top - feedRect.top;
    const startScrollTop = feedEl.scrollTop;
    const blockTopInFeed = startScrollTop + blockTopInViewport;
    const startHeight = collapsible.getBoundingClientRect().height;

    // Measure exact expanded height & clean inter-line snapped collapsed height without flicker
    collapsible.classList.remove('is-collapsed');
    collapsible.classList.add('is-animating');
    collapsible.style.height = 'auto';
    const naturalHeight = collapsible.getBoundingClientRect().height;
    const snap = computeCollapsedMetrics(collapsible, naturalHeight);
    collapsible.style.setProperty('--msg-collapsed-h', `${snap.height}px`);
    collapsible.style.setProperty('--msg-fade-h', `${snap.fadeHeight}px`);
    collapsible.style.height = `${startHeight.toFixed(2)}px`;
    if (Math.abs(feedEl.scrollTop - startScrollTop) > 0.5) {
      feedEl.scrollTop = startScrollTop;
    }

    const willOverflow = snap.willOverflow;
    const targetHeight = collapsed ? snap.height : naturalHeight;
    const delta = Math.abs(targetHeight - startHeight);

    if (delta < 1.5) {
      collapsible.classList.remove('is-animating');
      collapsible.style.height = '';
      collapsible.classList.toggle('is-collapsed', collapsed);
      collapsible.classList.toggle('has-fade', collapsed && willOverflow);
      if (isPreview) {
        if (chat.id === state.activeChatId) renderFeed(false);
      } else if (APP.ui) {
        APP.ui.updateScrollBottomBtn();
      }
      return;
    }

    // Scroll anchoring:
    // - Top edge visible: lock top edge on screen, pull lower posts up/down.
    // - Post scrolled off top & collapsing: if top-glide would shift lower posts by < 15% of screen height,
    //   lock lower posts & chevron in place and smoothly pull the post + upper posts down instead.
    // - Otherwise: glide smoothly to the top edge of the post.
    const topVisible = blockTopInViewport >= -2;
    const topGlideScroll = Math.max(0, blockTopInFeed - 8);
    let scrollMode = 'lock-top';

    if (!topVisible) {
      if (collapsed) {
        const curBottomOnScreen = blockTopInViewport + startHeight;
        const topGlideBottomOnScreen = (blockTopInFeed - topGlideScroll) + targetHeight;
        const lowerPostsShift = Math.abs(curBottomOnScreen - topGlideBottomOnScreen);
        const screenH = feedEl.clientHeight || window.innerHeight || 800;
        const shiftThreshold = screenH * COLLAPSE_LOWER_SHIFT_THRESHOLD_RATIO;
        scrollMode = lowerPostsShift < shiftThreshold ? 'lock-bottom' : 'glide-top';
      } else {
        scrollMode = 'glide-top';
      }
    }

    const duration = collapsed
      ? Math.round(Math.max(240, Math.min(380, 225 + Math.sqrt(delta) * 4.2)))
      : Math.round(Math.max(320, Math.min(500, 290 + Math.sqrt(delta) * 5.8)));

    if (!isPreview) {
      cancelPendingScrollRestore();
      collapseScrollInterrupted = false;
    }

    const animRec = { rafId: 0, block, feedEl, interrupted: false };
    activeCollapseAnims.set(block, animRec);
    activeCollapseAnimSet.add(animRec);

    let startTime = null;
    let fadeSynced = false;

    const applyFrameScroll = (curH, eased) => {
      if (animRec.interrupted || (!isPreview && collapseScrollInterrupted)) return;
      const maxScroll = Math.max(0, feedEl.scrollHeight - feedEl.clientHeight);
      let desired;
      if (scrollMode === 'lock-top') {
        desired = Math.min(startScrollTop, maxScroll);
      } else if (scrollMode === 'lock-bottom') {
        const shrunk = startHeight - curH;
        desired = Math.max(0, Math.min(startScrollTop - shrunk, maxScroll));
      } else {
        desired = Math.max(0, Math.min(startScrollTop + (topGlideScroll - startScrollTop) * eased, maxScroll));
      }
      if (Math.abs(feedEl.scrollTop - desired) > 0.05) {
        feedEl.scrollTop = desired;
      }
    };

    const finish = () => {
      if (activeCollapseAnims.get(block) === animRec) {
        activeCollapseAnims.delete(block);
      }
      activeCollapseAnimSet.delete(animRec);
      if (!collapsible.isConnected) return;

      collapsible.classList.remove('is-animating');
      collapsible.classList.toggle('is-collapsed', collapsed);
      collapsible.classList.toggle('has-fade', collapsed && willOverflow);
      collapsible.style.height = '';

      applyFrameScroll(targetHeight, 1);

      if (isPreview) {
        previewSnapSettleGuardUntil = Date.now() + 90;
        savePreviewScrollSnapshot();
        if (chat.id === state.activeChatId) {
          renderFeed(false);
        }
        return;
      }

      syncMainFeedBottomSnap({ force: true });
      syncAutoScrollMetrics();
      const { rawDist } = getFeedScrollMetrics();
      autoScrollEnabled = rawDist <= getAutoScrollThresholdPx();

      if (state.activeChatId === chat.id) {
        saveCurrentScrollPosition(true);
      }
      if (APP.ui) APP.ui.updateScrollBottomBtn();
    };

    const step = (now) => {
      if (!collapsible.isConnected || activeCollapseAnims.get(block) !== animRec) {
        activeCollapseAnimSet.delete(animRec);
        return;
      }
      if (startTime === null) {
        startTime = now;
        if (!fadeSynced) {
          fadeSynced = true;
          collapsible.classList.toggle('has-fade', collapsed && willOverflow);
        }
      }

      const rawT = duration > 0 ? Math.min(1, (now - startTime) / duration) : 1;
      const eased = rawT >= 1
        ? 1
        : collapsed
          ? sampleCubicBezier(rawT, 0.2, 0, 0, 1)
          : sampleCubicBezier(rawT, 0.28, 0.08, 0.12, 1);
      const curH = startHeight + (targetHeight - startHeight) * eased;
      collapsible.style.height = `${curH.toFixed(2)}px`;

      applyFrameScroll(curH, eased);

      if (rawT < 1) {
        animRec.rafId = requestAnimationFrame(step);
      } else {
        finish();
      }
    };

    animRec.rafId = requestAnimationFrame(step);
  }

  // Re-snap collapsed bounds once images load, web fonts settle, or viewport width changes
  chatFeed.addEventListener('load', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG') return;
    const col = el.closest ? el.closest('.msg-collapsible.is-collapsed') : null;
    if (col) {
      const blk = col.closest('.msg-block');
      if (!blk || !activeCollapseAnims.has(blk)) {
        applyCollapsibleSnap(col);
      }
    }
    if (!hasActiveCollapseAnim(chatFeed) && !isRenderingFeed) {
      syncMainFeedBottomSnap({ force: true });
    }
    if (autoScrollEnabled && !isUserTouchingFeed && !hasActiveCollapseAnim(chatFeed) && !isRenderingFeed) {
      const { rawDist } = getFeedScrollMetrics();
      if (rawDist > 1) {
        isRenderingFeed = true;
        setFeedScrollInstant(chatFeed.scrollHeight);
        isRenderingFeed = false;
        if (APP.ui) APP.ui.updateScrollBottomBtn();
      }
    }
  }, true);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      requestAnimationFrame(() => {
        resyncAllCollapsedSnaps();
        syncMainFeedBottomSnap({ force: true, keepAtBottom: autoScrollEnabled && !isUserTouchingFeed });
      });
    }).catch(() => {});
  }

  let collapseResizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(collapseResizeTimer);
    collapseResizeTimer = setTimeout(() => {
      resyncAllCollapsedSnaps();
      syncMainFeedBottomSnap({ force: true, keepAtBottom: autoScrollEnabled && !isUserTouchingFeed });
    }, 120);
  }, { passive: true });

  function patchStreamingMessageDOM(msg) {
    if (!msg) return;
    const block = chatFeed.querySelector(`.msg-block[data-msg-id="${msg.id}"]`);
    if (!block) return;

    const { rawDist: distBefore } = getFeedScrollMetrics();

    const footer = block.querySelector('.msg-footer');

    if (msg.liveThinking) {
      let liveRow = block.querySelector('.live-thinking-row');
      if (!liveRow) {
        const oldCol = block.querySelector('.ai-collapsible');
        if (oldCol) oldCol.remove();
        const oldAi = block.querySelector('.ai-content');
        if (oldAi) oldAi.remove();
        liveRow = document.createElement('div');
        liveRow.className = 'live-thinking-row';
        liveRow.innerHTML = `
          ${THINKING_SPINNER_HTML}
          <span class="live-thinking-text"></span>
        `;
        block.insertBefore(liveRow, footer || null);
      }
      const txtEl = liveRow.querySelector('.live-thinking-text');
      if (txtEl) txtEl.textContent = msg.liveThinking;
    } else {
      const liveRow = block.querySelector('.live-thinking-row');
      if (liveRow) liveRow.remove();

      const isMasterStream = Boolean(msg && msg.kind === 'master');
      let aiCollapsible = block.querySelector('.ai-collapsible');
      if (!aiCollapsible) {
        aiCollapsible = document.createElement('div');
        aiCollapsible.className = `msg-collapsible ai-collapsible${msg.collapsed ? ' is-collapsed' : ''}`;
        if (isMasterStream) {
          const masterAiBadge = document.createElement('span');
          masterAiBadge.className = 'msg-master-badge';
          masterAiBadge.setAttribute('aria-hidden', 'true');
          masterAiBadge.textContent = 'Master';
          aiCollapsible.appendChild(masterAiBadge);
        }
        aiCollapsible.addEventListener('click', (e) => {
          if (!msg.collapsed || state.micState !== 'idle') return;
          e.preventDefault();
          e.stopPropagation();
          const activeChat = getActiveChat();
          if (activeChat) toggleMessageCollapse(block, msg, activeChat, false);
        });
        block.insertBefore(aiCollapsible, footer || null);
      }

      let aiContent = aiCollapsible.querySelector('.ai-content');
      if (!aiContent) {
        aiContent = document.createElement('div');
        aiContent.className = 'msg-body ai-content';
        aiCollapsible.appendChild(aiContent);
      }
      if (msg.isError && msg.html) {
        aiContent.innerHTML = msg.html;
      } else {
        const displayText = resolveAssistantDisplayText(msg.plainText || '', Boolean(msg.streaming));
        aiContent.innerHTML = renderMarkdownToHtml(displayText, Boolean(msg.streaming), msg.id);
      }

      if (Array.isArray(msg.images) && msg.images.length > 0) {
        let imgGrid = aiCollapsible.querySelector('.ai-images-grid');
        if (!imgGrid) {
          imgGrid = document.createElement('div');
          imgGrid.className = 'ai-images-grid';
          aiCollapsible.appendChild(imgGrid);
        }
        if (imgGrid.childElementCount !== msg.images.length) {
          imgGrid.innerHTML = '';
          msg.images.forEach((im) => {
            const node = buildAiImageElement(im);
            if (node) imgGrid.appendChild(node);
          });
          observeLazyImagesInContainer(chatFeed, false);
        }
      }

      if (msg.collapsed && !activeCollapseAnims.has(block)) {
        applyCollapsibleSnap(aiCollapsible);
      }
    }

    syncMainFeedBottomSnap();

    const threshold = getAutoScrollThresholdPx();
    const recentUpScroll = (Date.now() - lastUserUpScrollAt) < 280;
    if (!isUserTouchingFeed && !hasActiveCollapseAnim(chatFeed) && !recentUpScroll) {
      if (!autoScrollEnabled && distBefore <= threshold) {
        autoScrollEnabled = true;
      }
      if (autoScrollEnabled) {
        const { rawDist } = getFeedScrollMetrics();
        if (rawDist > 0.5) {
          isRenderingFeed = true;
          setFeedScrollInstant(chatFeed.scrollHeight);
          isRenderingFeed = false;
        }
      }
    }
    if (APP.ui) APP.ui.updateScrollBottomBtn();
  }

  function scheduleStreamDOMUpdate(msg) {
    if (state.streamRafId) return;
    state.streamRafId = requestAnimationFrame(() => {
      state.streamRafId = null;
      if (state.generatingMsgId === msg.id) {
        patchStreamingMessageDOM(msg);
      }
    });
  }

  let isRenderingFeed = false;
  let lastRenderedChatId = null;
  let isUserTouchingFeed = false;
  let userTouchEndTimer = null;
  let restoreScrollTimer = null;

  const AUTO_SCROLL_VIEWPORT_RATIO = 0.2;
  let autoScrollEnabled = true;
  let lastKnownScrollTop = 0;
  let lastKnownMaxScroll = 0;
  let bottomBounceUntil = 0;
  let programmaticScrollUntil = 0;
  let lastUserUpScrollAt = 0;
  let feedTouchStartY = null;
  let feedTouchLastY = null;
  let feedTouchUpIntent = false;
  let feedTouchDownIntent = false;

  // Strict top-line alignment when main chat feed is scrolled all the way down:
  // keeps constant mic-recording bottom field (202px) + minimal extra pad (0..72px)
  // so the first visible line below .top-header is NEVER sliced mid-line.
  const FEED_MAX_TOP_SNAP_PAD = 72;
  let feedTopSnapPad = 0;
  let lastSnapBaseMax = -1;
  let lastSnapClientH = -1;
  let mainBottomSnapTimer = null;

  function setMainFeedTopSnapPad(extraPx) {
    if (!chatFeed) return false;
    const next = Math.max(0, Math.min(FEED_MAX_TOP_SNAP_PAD, Math.round(Number(extraPx) || 0)));
    if (next === feedTopSnapPad) return false;
    feedTopSnapPad = next;
    if (next > 0) {
      chatFeed.style.setProperty('--feed-top-snap-pad', `${next}px`);
    } else {
      chatFeed.style.removeProperty('--feed-top-snap-pad');
    }
    return true;
  }

  function resetMainFeedTopSnap() {
    if (mainBottomSnapTimer) {
      clearTimeout(mainBottomSnapTimer);
      mainBottomSnapTimer = null;
    }
    lastSnapBaseMax = -1;
    lastSnapClientH = -1;
    setMainFeedTopSnapPad(0);
  }

  function collectMainFeedTopBandsAt(targetY) {
    if (!chatFeed) return null;
    const clientH = chatFeed.clientHeight;
    if (clientH <= 0) return null;
    const feedRect = chatFeed.getBoundingClientRect();
    if (!feedRect || feedRect.width <= 0 || feedRect.height <= 0) return null;

    const scaleY = feedRect.height / clientH;
    const invScaleY = scaleY > 0.1 ? (1 / scaleY) : 1;
    const curTop = chatFeed.scrollTop;
    const winMin = targetY - 80;
    const winMax = targetY + 150;

    if (!sharedMeasureRange) sharedMeasureRange = document.createRange();

    const rawBands = [];
    const blocks = chatFeed.children;

    for (let bi = 0; bi < blocks.length; bi++) {
      const blk = blocks[bi];
      if (!blk || blk.nodeType !== 1 || !blk.classList.contains('msg-block')) continue;
      const br = blk.getBoundingClientRect();
      if (br.height <= 0 && br.width <= 0) continue;
      const bDocTop = curTop + (br.top - feedRect.top) * invScaleY;
      const bDocBottom = curTop + (br.bottom - feedRect.top) * invScaleY;
      if (bDocBottom < winMin) continue;
      if (bDocTop > winMax) break;

      const userCard = blk.querySelector(':scope > .msg-user-card, :scope > .msg-note-card');
      let cardBounds = null;
      if (userCard) {
        const cr = userCard.getBoundingClientRect();
        cardBounds = {
          top: curTop + (cr.top - feedRect.top) * invScaleY,
          bottom: curTop + (cr.bottom - feedRect.top) * invScaleY
        };
      }

      const walk = (node, cardRef, clipBottom) => {
        for (let child = node.firstChild; child; child = child.nextSibling) {
          if (child.nodeType === 1) {
            const el = child;
            const r = el.getBoundingClientRect();
            if (r.height <= 0 && r.width <= 0) continue;
            const docTop = curTop + (r.top - feedRect.top) * invScaleY;
            const rawDocBottom = curTop + (r.bottom - feedRect.top) * invScaleY;
            const docBottom = clipBottom !== null ? Math.min(rawDocBottom, clipBottom) : rawDocBottom;
            if (docBottom <= docTop + 0.5) continue;
            if (docBottom < winMin || docTop > winMax) continue;

            if (
              el.classList &&
              (el.classList.contains('msg-footer') || el.classList.contains('live-thinking-row'))
            ) {
              rawBands.push({
                top: docTop,
                bottom: docBottom,
                isAtomic: true,
                cardRef: null
              });
              continue;
            }

            if (el.matches && el.matches(ATOMIC_COLLAPSE_SELECTOR)) {
              rawBands.push({
                top: docTop,
                bottom: docBottom,
                isAtomic: true,
                cardRef
              });
              continue;
            }

            if (el.tagName === 'CODE' && !el.closest('pre')) {
              const rects = el.getClientRects();
              for (let i = 0; i < rects.length; i++) {
                const cr = rects[i];
                if (cr.width < 1 || cr.height < 2) continue;
                const ct = curTop + (cr.top - feedRect.top) * invScaleY;
                const rawCb = curTop + (cr.bottom - feedRect.top) * invScaleY;
                const cb = clipBottom !== null ? Math.min(rawCb, clipBottom) : rawCb;
                if (cb <= ct + 0.5 || cb < winMin || ct > winMax) continue;
                rawBands.push({
                  top: ct,
                  bottom: cb,
                  isAtomic: (cb - ct) > 64,
                  cardRef
                });
              }
              continue;
            }

            const nextClip = (el.classList && (el.classList.contains('is-collapsed') || el.classList.contains('is-animating')))
              ? (clipBottom !== null ? Math.min(clipBottom, docBottom) : docBottom)
              : clipBottom;
            walk(el, cardRef, nextClip);
          } else if (child.nodeType === 3) {
            if (!child.nodeValue || !/\S/.test(child.nodeValue)) continue;
            sharedMeasureRange.selectNodeContents(child);
            const rects = sharedMeasureRange.getClientRects();
            for (let i = 0; i < rects.length; i++) {
              const cr = rects[i];
              if (cr.width < 1 || cr.height < 2) continue;
              const ct = curTop + (cr.top - feedRect.top) * invScaleY;
              const rawCb = curTop + (cr.bottom - feedRect.top) * invScaleY;
              const cb = clipBottom !== null ? Math.min(rawCb, clipBottom) : rawCb;
              if (cb <= ct + 0.5 || cb < winMin || ct > winMax) continue;
              rawBands.push({
                top: ct,
                bottom: cb,
                isAtomic: (cb - ct) > 64,
                cardRef
              });
            }
          }
        }
      };

      walk(blk, cardBounds, null);
    }

    if (rawBands.length === 0) return null;

    rawBands.sort((a, b) => (a.top - b.top) || (a.bottom - b.bottom));
    const bands = [Object.assign({}, rawBands[0])];
    for (let i = 1; i < rawBands.length; i++) {
      const cur = rawBands[i];
      const prev = bands[bands.length - 1];
      if (cur.top < prev.bottom - 2) {
        if (cur.bottom > prev.bottom) prev.bottom = cur.bottom;
        prev.isAtomic = prev.isAtomic || cur.isAtomic;
        if (!prev.cardRef && cur.cardRef) prev.cardRef = cur.cardRef;
      } else {
        bands.push(Object.assign({}, cur));
      }
    }

    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      const prevCard = i > 0 ? bands[i - 1].cardRef : null;
      const nextCard = i + 1 < bands.length ? bands[i + 1].cardRef : null;
      b.visTop = (b.cardRef && b.cardRef !== prevCard) ? Math.min(b.top, b.cardRef.top) : b.top;
      b.visBottom = (b.cardRef && b.cardRef !== nextCard) ? Math.max(b.bottom, b.cardRef.bottom) : b.bottom;
    }

    return bands;
  }

  function computeMainSnapBeforeBand(bands, idx) {
    if (!bands || bands.length === 0) return 0;
    if (idx <= 0) {
      return bands[0].visTop <= 24 ? 0 : Math.max(0, Math.floor(bands[0].visTop - 8));
    }
    if (idx >= bands.length) {
      return Math.max(0, Math.ceil(bands[bands.length - 1].visBottom) + 2);
    }
    const prevBottom = bands[idx - 1].visBottom;
    const nextTop = bands[idx].visTop;
    const gap = nextTop - prevBottom;

    if (gap >= 12) {
      return Math.max(0, Math.max(Math.ceil(prevBottom) + 2, Math.floor(nextTop - 8)));
    }
    if (gap >= 3) {
      return Math.max(
        0,
        Math.min(Math.floor(nextTop - 1), Math.max(Math.ceil(prevBottom) + 1, Math.ceil(prevBottom + gap * 0.45)))
      );
    }
    if (gap >= 1) {
      return Math.max(0, Math.min(Math.floor(nextTop), Math.ceil(prevBottom)));
    }
    return Math.max(0, Math.floor(nextTop));
  }

  function syncMainFeedBottomSnap(opts = null) {
    if (!chatFeed) return false;
    if (!document.documentElement.classList.contains('t2-collapsed')) {
      lastSnapBaseMax = -1;
      lastSnapClientH = -1;
      return setMainFeedTopSnapPad(0);
    }
    const force = Boolean(opts && opts.force);
    const keepAtBottom = Boolean(opts && opts.keepAtBottom);

    if (
      state.editingMsgId ||
      hasActiveCollapseAnim(chatFeed) ||
      chatFeed.style.paddingBottom ||
      (APP.ui && APP.ui.isKbOpen && APP.ui.isKbOpen())
    ) {
      return false;
    }

    const clientH = chatFeed.clientHeight;
    if (clientH <= 0) return false;

    const baseMaxScroll = Math.max(0, (chatFeed.scrollHeight - feedTopSnapPad) - clientH);
    if (baseMaxScroll <= 0) {
      lastSnapBaseMax = 0;
      lastSnapClientH = clientH;
      return setMainFeedTopSnapPad(0);
    }

    if (!force && baseMaxScroll === lastSnapBaseMax && clientH === lastSnapClientH) {
      return false;
    }

    const bands = collectMainFeedTopBandsAt(baseMaxScroll);
    lastSnapBaseMax = baseMaxScroll;
    lastSnapClientH = clientH;

    if (!bands || bands.length === 0) {
      return setMainFeedTopSnapPad(0);
    }

    let firstIdx = -1;
    for (let i = 0; i < bands.length; i++) {
      if (bands[i].visBottom > baseMaxScroll + 0.5) {
        firstIdx = i;
        break;
      }
    }
    if (firstIdx === -1) {
      return setMainFeedTopSnapPad(0);
    }

    const b = bands[firstIdx];
    const prevGrazing = firstIdx > 0 && bands[firstIdx - 1].visBottom > baseMaxScroll - 1.0;
    // For lines inside a user/note bubble, only treat as clipped if the text line itself is cut
    // (or only a dangling bottom-padding edge of the bubble pokes below .top-header)
    const isCardTopPadOnly = Boolean(b.cardRef && b.top >= baseMaxScroll + 1.5 && b.bottom > baseMaxScroll + 1.5);
    const isClipped = !isCardTopPadOnly && (b.top < baseMaxScroll + 1.5 || b.visTop < baseMaxScroll + 0.5);

    let nextExtra = 0;
    if (!isClipped && prevGrazing) {
      const snapY = computeMainSnapBeforeBand(bands, firstIdx);
      const needed = Math.max(0, Math.ceil(snapY - baseMaxScroll));
      if (needed <= FEED_MAX_TOP_SNAP_PAD) {
        nextExtra = needed;
      }
    } else if (isClipped) {
      const tallAtomic = b.isAtomic && (b.visBottom - b.visTop) > FEED_MAX_TOP_SNAP_PAD;
      if (!tallAtomic && firstIdx + 1 < bands.length) {
        const downSnap = computeMainSnapBeforeBand(bands, firstIdx + 1);
        const needed = Math.max(0, Math.ceil(downSnap - baseMaxScroll));
        if (needed <= FEED_MAX_TOP_SNAP_PAD) {
          nextExtra = needed;
        } else {
          const fallbackClear = Math.max(0, Math.ceil(b.visBottom + 2 - baseMaxScroll));
          if (fallbackClear <= FEED_MAX_TOP_SNAP_PAD) {
            nextExtra = fallbackClear;
          }
        }
      }
    }

    const changed = setMainFeedTopSnapPad(nextExtra);
    if (changed && keepAtBottom && !isUserTouchingFeed) {
      const prevRenderFlag = isRenderingFeed;
      isRenderingFeed = true;
      setFeedScrollInstant(chatFeed.scrollHeight);
      isRenderingFeed = prevRenderFlag;
      saveCurrentScrollPosition(false);
      if (APP.ui) APP.ui.updateScrollBottomBtn();
    }
    return changed;
  }

  function scheduleMainBottomSnapVerify(delayMs = 120) {
    if (mainBottomSnapTimer) {
      clearTimeout(mainBottomSnapTimer);
      mainBottomSnapTimer = null;
    }
    mainBottomSnapTimer = setTimeout(() => {
      mainBottomSnapTimer = null;
      if (isUserTouchingFeed || isRenderingFeed || hasActiveCollapseAnim(chatFeed)) return;
      const { rawDist } = getFeedScrollMetrics();
      if (rawDist <= 3) {
        syncMainFeedBottomSnap({ force: true, keepAtBottom: true });
      }
    }, delayMs);
  }

  function getAutoScrollThresholdPx() {
    const screenH = window.innerHeight || chatFeed.clientHeight || 600;
    return Math.max(80, Math.round(screenH * AUTO_SCROLL_VIEWPORT_RATIO));
  }

  function getFeedScrollMetrics() {
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    const curTop = chatFeed.scrollTop;
    return {
      curTop,
      maxScroll,
      rawDist: maxScroll - curTop
    };
  }

  function syncAutoScrollMetrics() {
    const { curTop, maxScroll } = getFeedScrollMetrics();
    lastKnownScrollTop = curTop;
    lastKnownMaxScroll = maxScroll;
  }

  function isAutoScrollEnabled() {
    if (isUserTouchingFeed) return false;
    const { rawDist } = getFeedScrollMetrics();
    if (rawDist > getAutoScrollThresholdPx()) {
      return Boolean(autoScrollEnabled);
    }
    return (Date.now() - lastUserUpScrollAt) >= 280;
  }

  function setAutoScroll(enabled, opts = null) {
    autoScrollEnabled = Boolean(enabled);
    if (autoScrollEnabled) {
      feedTouchUpIntent = false;
      lastUserUpScrollAt = 0;
    }
    if (opts && Number(opts.programmaticMs) > 0) {
      programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + Number(opts.programmaticMs));
    }
  }

  /* =========================================================================
     ARCHIVE CHUNK WINDOWING (25-MSG TAIL IN RAM/DOM + LAZY UPWARD LOAD)
     ========================================================================= */
  let mainArchiveLoading = false;
  let mainArchiveCooldownUntil = 0;
  let mainTailTrimTimer = null;
  let previewArchiveLoading = false;
  let previewArchiveCooldownUntil = 0;

  function captureFirstVisibleAnchor(containerEl, attrName) {
    if (!containerEl) return null;
    const feedRect = containerEl.getBoundingClientRect();
    const blocks = containerEl.querySelectorAll(`.msg-block[${attrName}]`);
    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i];
      const r = el.getBoundingClientRect();
      if (r.bottom > feedRect.top + 4) {
        return {
          msgId: el.getAttribute(attrName),
          offset: r.top - feedRect.top
        };
      }
    }
    if (blocks.length > 0) {
      const el = blocks[0];
      return {
        msgId: el.getAttribute(attrName),
        offset: el.getBoundingClientRect().top - feedRect.top
      };
    }
    return null;
  }

  function restoreAnchorScroll(containerEl, attrName, anchor) {
    if (!containerEl || !anchor || !anchor.msgId) return false;
    const blocks = containerEl.querySelectorAll(`.msg-block[${attrName}]`);
    let targetEl = null;
    for (let i = 0; i < blocks.length; i++) {
      if (blocks[i].getAttribute(attrName) === anchor.msgId) {
        targetEl = blocks[i];
        break;
      }
    }
    if (!targetEl) return false;
    const feedRect = containerEl.getBoundingClientRect();
    const curOffset = targetEl.getBoundingClientRect().top - feedRect.top;
    const delta = curOffset - anchor.offset;
    if (Math.abs(delta) >= 0.5) {
      const maxS = Math.max(0, containerEl.scrollHeight - containerEl.clientHeight);
      containerEl.scrollTop = Math.max(0, Math.min(maxS, containerEl.scrollTop + delta));
    }
    return true;
  }

  let feedInteractionSeq = 0;
  let restoreArchiveReqSeq = 0;
  let wakeCompositorRaf1 = null;
  let wakeCompositorRaf2 = null;
  let wakeCompositorDelayTimer = null;

  function captureCurrentFeedScrollRecord() {
    if (!chatFeed || chatFeed.clientHeight <= 0) return null;
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    const scrollTop = Math.max(0, Math.min(Math.round(chatFeed.scrollTop), maxScroll));
    const atBottom = maxScroll <= 0 || (maxScroll - scrollTop) <= getAutoScrollThresholdPx();
    const anchor = captureFirstVisibleAnchor(chatFeed, 'data-msg-id');
    return {
      scrollTop,
      msgId: anchor && anchor.msgId ? anchor.msgId : '',
      offset: anchor && Number.isFinite(anchor.offset) ? Math.round(anchor.offset) : 0,
      atBottom
    };
  }

  function saveCurrentScrollPosition(immediate = false) {
    if (!state.activeChatId || !chatFeed) return;
    if (chatFeed.clientHeight <= 0) return;
    const activeChat = getActiveChat();
    const hasDomMsgs = Boolean(chatFeed.querySelector('.msg-block[data-msg-id]'));
    if (!hasDomMsgs && activeChat && ((activeChat.messages && activeChat.messages.length > 0) || (typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(activeChat) > 0))) {
      return;
    }
    const rec = captureCurrentFeedScrollRecord();
    if (!rec) return;
    recordChatScrollPosition(state.activeChatId, rec, Boolean(immediate));
  }

  function cancelWakeCompositor() {
    if (wakeCompositorRaf1) {
      cancelAnimationFrame(wakeCompositorRaf1);
      wakeCompositorRaf1 = null;
    }
    if (wakeCompositorRaf2) {
      cancelAnimationFrame(wakeCompositorRaf2);
      wakeCompositorRaf2 = null;
    }
    if (wakeCompositorDelayTimer) {
      clearTimeout(wakeCompositorDelayTimer);
      wakeCompositorDelayTimer = null;
    }
    if (chatFeed && chatFeed.style.transform) {
      chatFeed.style.transform = '';
    }
  }

  function runSingleCompositorWakePass(seqAtStart) {
    if (
      !chatFeed ||
      document.visibilityState !== 'visible' ||
      isRenderingFeed ||
      hasActiveCollapseAnim(chatFeed) ||
      isUserTouchingFeed ||
      seqAtStart !== feedInteractionSeq ||
      (APP.ui && APP.ui.isEditScrollAnimating && APP.ui.isEditScrollAnimating())
    ) {
      return;
    }

    wakeCompositorRaf1 = requestAnimationFrame(() => {
      wakeCompositorRaf1 = null;
      if (
        !chatFeed ||
        document.visibilityState !== 'visible' ||
        isRenderingFeed ||
        hasActiveCollapseAnim(chatFeed) ||
        isUserTouchingFeed ||
        seqAtStart !== feedInteractionSeq
      ) {
        return;
      }

      const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
      const cur = Math.max(0, Math.min(Math.round(chatFeed.scrollTop), maxScroll));
      const canNudge = maxScroll >= 1;
      const nudged = canNudge ? (cur > 0 ? cur - 1 : 1) : cur;

      // Two-frame non-destructive WebKit compositor kick: forces iOS Safari PWA to rasterize evicted scroll tiles
      isRenderingFeed = true;
      chatFeed.style.transform = 'translate3d(0, 0, 0.01px)';
      if (canNudge) {
        programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + 120);
        chatFeed.scrollTop = nudged;
      }
      isRenderingFeed = false;

      wakeCompositorRaf2 = requestAnimationFrame(() => {
        wakeCompositorRaf2 = null;
        if (!chatFeed) return;
        chatFeed.style.transform = '';
        if (
          document.visibilityState === 'visible' &&
          !isRenderingFeed &&
          !isUserTouchingFeed &&
          seqAtStart === feedInteractionSeq &&
          canNudge
        ) {
          isRenderingFeed = true;
          programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + 120);
          chatFeed.scrollTop = cur;
          isRenderingFeed = false;
        }
        if (APP.ui) APP.ui.updateScrollBottomBtn();
      });
    });
  }

  function wakeFeedCompositor(opts = null) {
    const o = opts && typeof opts === 'object' ? opts : {};
    cancelWakeCompositor();
    const seqAtStart = feedInteractionSeq;
    runSingleCompositorWakePass(seqAtStart);
    // Secondary pass after overlay close transitions (180ms) finish exposing #chatFeed
    if (o.withTransitionPass !== false) {
      wakeCompositorDelayTimer = setTimeout(() => {
        wakeCompositorDelayTimer = null;
        if (seqAtStart === feedInteractionSeq) {
          runSingleCompositorWakePass(seqAtStart);
        }
      }, 210);
    }
  }

  async function loadMoreArchiveForMainFeed() {
    if (mainArchiveLoading || isRenderingFeed || hasActiveCollapseAnim(chatFeed)) return false;
    const chat = getActiveChat();
    if (!chat || typeof getChatUnloadedCount !== 'function' || getChatUnloadedCount(chat) <= 0) return false;
    if (typeof loadPreviousArchiveChunk !== 'function') return false;

    const targetChatId = chat.id;
    mainArchiveLoading = true;
    clearTimeout(mainTailTrimTimer);
    mainTailTrimTimer = null;

    const bannerEl = chatFeed.querySelector('.archive-load-banner');
    if (bannerEl) {
      bannerEl.classList.add('is-loading');
      bannerEl.textContent = 'Loading earlier messages…';
    }

    try {
      const anchor = captureFirstVisibleAnchor(chatFeed, 'data-msg-id');
      const res = await loadPreviousArchiveChunk(chat);
      if (state.activeChatId !== targetChatId) return false;
      if (res && res.loadedCount > 0) {
        mainArchiveCooldownUntil = Date.now() + 260;
        renderFeed(false, { keepAnchor: anchor });
        return true;
      }
      if (bannerEl && bannerEl.isConnected) {
        const rem = getChatUnloadedCount(chat);
        if (rem <= 0) bannerEl.remove();
        else {
          bannerEl.classList.remove('is-loading');
          bannerEl.textContent = `Load earlier messages (${rem})`;
        }
      }
      return false;
    } catch (_) {
      return false;
    } finally {
      mainArchiveLoading = false;
    }
  }

  function scheduleMainTailTrimIfAtBottom(delayMs = 650) {
    clearTimeout(mainTailTrimTimer);
    mainTailTrimTimer = null;
    const chat = getActiveChat();
    if (!chat || typeof hasLoadedArchiveInRam !== 'function' || !hasLoadedArchiveInRam(chat)) return;
    if (state.editingMsgId || state.generatingMsgId || (mainFeedSearch && mainFeedSearch.open)) return;

    mainTailTrimTimer = setTimeout(() => {
      mainTailTrimTimer = null;
      if (
        isUserTouchingFeed ||
        isRenderingFeed ||
        mainArchiveLoading ||
        hasActiveCollapseAnim(chatFeed) ||
        state.editingMsgId ||
        state.generatingMsgId ||
        (mainFeedSearch && mainFeedSearch.open)
      ) {
        return;
      }
      const curChat = getActiveChat();
      if (!curChat || !hasLoadedArchiveInRam(curChat)) return;
      const { rawDist } = getFeedScrollMetrics();
      if (rawDist > 64) return;
      if (typeof trimChatToTail === 'function' && trimChatToTail(curChat) > 0) {
        renderFeed(true);
      }
    }, delayMs);
  }

  async function loadMoreArchiveForPreview() {
    if (previewArchiveLoading || !isPreviewOpen() || !previewChatId || !chatPreviewFeed) return false;
    if (hasActiveCollapseAnim(chatPreviewFeed)) return false;
    const chat = findChatForPreview(previewChatId);
    if (!chat || typeof getChatUnloadedCount !== 'function' || getChatUnloadedCount(chat) <= 0) return false;
    if (typeof loadPreviousArchiveChunk !== 'function') return false;

    const targetChatId = chat.id;
    previewArchiveLoading = true;
    const bannerEl = chatPreviewFeed.querySelector('.archive-load-banner');
    if (bannerEl) {
      bannerEl.classList.add('is-loading');
      bannerEl.textContent = 'Loading earlier messages…';
    }

    try {
      const anchor = captureFirstVisibleAnchor(chatPreviewFeed, 'data-preview-msg-id');
      const res = await loadPreviousArchiveChunk(chat);
      if (!isPreviewOpen() || previewChatId !== targetChatId) return false;
      if (res && res.loadedCount > 0) {
        previewArchiveCooldownUntil = Date.now() + 260;
        renderPreviewMessages(chat, { preserveScroll: true, keepAnchor: anchor });
        return true;
      }
      return false;
    } catch (_) {
      return false;
    } finally {
      previewArchiveLoading = false;
    }
  }

  function scrollToBottomSmooth() {
    cancelPendingScrollRestore();
    syncMainFeedBottomSnap({ force: true });
    setAutoScroll(true, { programmaticMs: 700 });
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    chatFeed.scrollTo({ top: maxScroll, behavior: 'smooth' });
    scheduleMainTailTrimIfAtBottom(800);
  }

  function cancelPendingScrollRestore() {
    if (restoreScrollTimer) {
      clearTimeout(restoreScrollTimer);
      restoreScrollTimer = null;
    }
  }

  function setFeedScrollInstant(targetTop) {
    const maxScroll = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
    const clamped = Math.max(0, Math.min(Math.round(Number(targetTop) || 0), maxScroll));
    programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + 160);
    chatFeed.scrollTop = clamped;
    lastKnownScrollTop = clamped;
    lastKnownMaxScroll = maxScroll;
    return clamped;
  }

  function markFeedTouchStart(e) {
    isUserTouchingFeed = true;
    collapseScrollInterrupted = true;
    if (mainBottomSnapTimer) {
      clearTimeout(mainBottomSnapTimer);
      mainBottomSnapTimer = null;
    }
    programmaticScrollUntil = 0;
    clearTimeout(userTouchEndTimer);
    cancelPendingScrollRestore();
    const t = e && e.touches && e.touches[0];
    feedTouchStartY = t ? t.clientY : null;
    feedTouchLastY = feedTouchStartY;
    feedTouchUpIntent = false;
    feedTouchDownIntent = false;
    syncAutoScrollMetrics();
  }

  function markFeedTouchMove(e) {
    const t = e && e.touches && e.touches[0];
    if (!t) return;
    const y = t.clientY;
    if (feedTouchStartY === null) {
      feedTouchStartY = y;
      feedTouchLastY = y;
      return;
    }
    const totalDy = y - feedTouchStartY;
    const stepDy = feedTouchLastY !== null ? (y - feedTouchLastY) : 0;
    feedTouchLastY = y;

    const { rawDist } = getFeedScrollMetrics();
    const threshold = getAutoScrollThresholdPx();
    if (totalDy > 10 || stepDy > 6) {
      feedTouchUpIntent = true;
      feedTouchDownIntent = false;
      lastUserUpScrollAt = Date.now();
      if (rawDist > threshold) {
        bottomBounceUntil = 0;
        autoScrollEnabled = false;
      }
    } else if (totalDy < -10 || stepDy < -6) {
      feedTouchDownIntent = true;
      feedTouchUpIntent = false;
      if (rawDist <= threshold) {
        lastUserUpScrollAt = 0;
        autoScrollEnabled = true;
      }
    }
  }

  function markFeedTouchEnd() {
    feedTouchStartY = null;
    feedTouchLastY = null;
    clearTimeout(userTouchEndTimer);
    userTouchEndTimer = setTimeout(() => {
      isUserTouchingFeed = false;
      const { rawDist } = getFeedScrollMetrics();
      const threshold = getAutoScrollThresholdPx();
      if (rawDist > threshold) {
        autoScrollEnabled = false;
      } else if (!feedTouchUpIntent) {
        lastUserUpScrollAt = 0;
        autoScrollEnabled = true;
      }
      if (rawDist <= 3 && !hasActiveCollapseAnim(chatFeed) && !isRenderingFeed) {
        syncMainFeedBottomSnap({ force: true, keepAtBottom: true });
      }
      if (rawDist <= 64 && !hasActiveCollapseAnim(chatFeed) && !isRenderingFeed) {
        scheduleMainTailTrimIfAtBottom(650);
      }
      if (
        autoScrollEnabled &&
        state.generatingMsgId &&
        rawDist > 2 &&
        (Date.now() - lastUserUpScrollAt) >= 280 &&
        !hasActiveCollapseAnim(chatFeed) &&
        !isRenderingFeed
      ) {
        syncMainFeedBottomSnap();
        isRenderingFeed = true;
        setFeedScrollInstant(chatFeed.scrollHeight);
        isRenderingFeed = false;
        if (APP.ui) APP.ui.updateScrollBottomBtn();
      }
      feedTouchUpIntent = false;
      feedTouchDownIntent = false;
    }, 180);
  }

  chatFeed.addEventListener('touchstart', markFeedTouchStart, { passive: true });
  chatFeed.addEventListener('touchmove', markFeedTouchMove, { passive: true });
  chatFeed.addEventListener('touchend', markFeedTouchEnd, { passive: true });
  chatFeed.addEventListener('touchcancel', markFeedTouchEnd, { passive: true });
  chatFeed.addEventListener('wheel', (e) => {
    collapseScrollInterrupted = true;
    programmaticScrollUntil = 0;
    cancelPendingScrollRestore();
    const { rawDist } = getFeedScrollMetrics();
    const threshold = getAutoScrollThresholdPx();
    if (e.deltaY < -2) {
      feedTouchUpIntent = true;
      feedTouchDownIntent = false;
      lastUserUpScrollAt = Date.now();
      if (rawDist > threshold) {
        bottomBounceUntil = 0;
        autoScrollEnabled = false;
      }
    } else if (e.deltaY > 2) {
      feedTouchDownIntent = true;
      feedTouchUpIntent = false;
      if (rawDist <= threshold) {
        lastUserUpScrollAt = 0;
        autoScrollEnabled = true;
      }
    }
  }, { passive: true });

  chatFeed.addEventListener('scroll', () => {
    if (
      isRenderingFeed ||
      hasActiveCollapseAnim(chatFeed) ||
      (APP.ui && APP.ui.isEditScrollAnimating && APP.ui.isEditScrollAnimating())
    ) {
      syncAutoScrollMetrics();
      return;
    }

    const { curTop, maxScroll, rawDist } = getFeedScrollMetrics();
    const deltaTop = curTop - lastKnownScrollTop;
    const now = Date.now();
    const inProgrammaticScroll = now < programmaticScrollUntil;
    const threshold = getAutoScrollThresholdPx();

    if (rawDist < -1) {
      // iOS rubber-band overscroll past bottom edge: keep auto-scroll active and ignore rebound
      bottomBounceUntil = now + 520;
      lastUserUpScrollAt = 0;
      autoScrollEnabled = true;
    } else if (!inProgrammaticScroll) {
      if (rawDist <= 2 && deltaTop > 4) {
        // Momentum arrival right at bottom edge: shield elastic bounce-back
        bottomBounceUntil = Math.max(bottomBounceUntil, now + 380);
        lastUserUpScrollAt = 0;
        autoScrollEnabled = true;
      }
      const inBottomBounce = now < bottomBounceUntil;

      if (inBottomBounce) {
        if ((feedTouchUpIntent && rawDist > threshold) || rawDist > Math.max(48, threshold)) {
          bottomBounceUntil = 0;
          lastUserUpScrollAt = now;
          autoScrollEnabled = false;
        }
      } else {
        const maxScrollStableOrGrew = maxScroll >= lastKnownMaxScroll - 2;
        if (deltaTop < -2 && maxScrollStableOrGrew) {
          lastUserUpScrollAt = now;
          if (rawDist > threshold) {
            autoScrollEnabled = false;
          }
        } else if (rawDist > threshold && feedTouchUpIntent) {
          lastUserUpScrollAt = now;
          autoScrollEnabled = false;
        } else if (rawDist <= threshold && (deltaTop > 1 || feedTouchDownIntent)) {
          lastUserUpScrollAt = 0;
          autoScrollEnabled = true;
        }
      }
    }

    lastKnownScrollTop = curTop;
    lastKnownMaxScroll = maxScroll;

    if (!isUserTouchingFeed && rawDist >= -0.5 && rawDist <= 2.5) {
      scheduleMainBottomSnapVerify(120);
    }

    // Auto-load previous 25-msg archive chunk when scrolling near the top of the feed
    if (
      !inProgrammaticScroll &&
      curTop <= 140 &&
      !mainArchiveLoading &&
      now >= mainArchiveCooldownUntil &&
      (deltaTop < 0 || feedTouchUpIntent || curTop <= 24)
    ) {
      const activeChat = getActiveChat();
      if (activeChat && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(activeChat) > 0) {
        loadMoreArchiveForMainFeed();
      }
    } else if (rawDist <= 64 && !isUserTouchingFeed) {
      scheduleMainTailTrimIfAtBottom(650);
    } else if (rawDist > 120 && mainTailTrimTimer) {
      clearTimeout(mainTailTrimTimer);
      mainTailTrimTimer = null;
    }

    if (state.activeChatId) {
      saveCurrentScrollPosition(false);
    }
  }, { passive: true });

  chatFeed.addEventListener('touchstart', () => {
    feedInteractionSeq += 1;
    cancelWakeCompositor();
  }, { passive: true });

  chatFeed.addEventListener('wheel', () => {
    feedInteractionSeq += 1;
    cancelWakeCompositor();
  }, { passive: true });

  /* Cancel message editing on any tap outside the edit card once keyboard is hidden */
  let outsideEditTap = null;
  let suppressNextFeedClickUntil = 0;

  document.addEventListener('pointerdown', (e) => {
    outsideEditTap = null;
    if (!state.editingMsgId || state.micState !== 'idle') return;
    if (e.button !== undefined && e.button !== 0) return;
    const t = e.target;
    if (!t || !t.closest) return;
    if (t.closest('.msg-user-card.is-editing, .msg-note-card.is-editing, #confirmModal, #imgLightbox')) return;
    if (t.closest(`[data-edit-toggle-msg="${state.editingMsgId}"]`)) return;

    const isKbOpenNow = Boolean(APP.ui && APP.ui.isKbOpen && APP.ui.isKbOpen());
    const ae = document.activeElement;
    const isEditTaFocused = Boolean(ae && ae.classList && ae.classList.contains('msg-edit-ta'));
    if (isKbOpenNow && isEditTaFocused) return;

    outsideEditTap = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ts: Date.now(),
      inFeed: Boolean(chatFeed && chatFeed.contains(t))
    };
  }, { capture: true, passive: true });

  document.addEventListener('pointermove', (e) => {
    if (!outsideEditTap || e.pointerId !== outsideEditTap.pointerId) return;
    if (Math.hypot(e.clientX - outsideEditTap.x, e.clientY - outsideEditTap.y) > 10) {
      outsideEditTap = null;
    }
  }, { capture: true, passive: true });

  document.addEventListener('pointercancel', () => {
    outsideEditTap = null;
  }, { capture: true, passive: true });

  document.addEventListener('pointerup', (e) => {
    if (!outsideEditTap || e.pointerId !== outsideEditTap.pointerId) return;
    const tap = outsideEditTap;
    outsideEditTap = null;
    if (!state.editingMsgId || state.micState !== 'idle') return;
    if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10) return;
    if (Date.now() - tap.ts > 700) return;
    if (tap.inFeed) {
      suppressNextFeedClickUntil = Date.now() + 420;
    }
    APP.chat.cancelEdit();
  }, { capture: true, passive: true });

  chatFeed.addEventListener('click', (e) => {
    if (Date.now() < suppressNextFeedClickUntil) {
      suppressNextFeedClickUntil = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // Wake evicted WebKit GPU tiles when returning to standalone PWA from background
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    wakeFeedCompositor();
  });

  function switchStarterGreeting(chat, msg, delta) {
    if (state.micState !== 'idle' || state.generatingMsgId) return;
    if (!chat || !msg || !msg.isGreeting || !Array.isArray(msg.greetings) || msg.greetings.length < 2) return;
    if (chat.messages.some((m) => m && m.role === 'user')) return;

    if (state.openInfoMsgId === msg.id && APP.ui) {
      APP.ui.closePopover();
    }
    if (state.ttsPlayingMsgId === msg.id && APP.tts && typeof APP.tts.stop === 'function') {
      APP.tts.stop('greeting_switch');
    }

    const total = msg.greetings.length;
    const curIdx = Math.max(0, Math.min(total - 1, Number(msg.greetingIndex) || 0));
    const nextIdx = (curIdx + delta + total) % total;
    const nextText = typeof msg.greetings[nextIdx] === 'string' ? msg.greetings[nextIdx] : '';
    if (!nextText) return;

    msg.greetingIndex = nextIdx;
    msg.plainText = nextText;
    msg.html = renderMarkdownToHtml(nextText, false, msg.id);
    msg.collapsed = false;
    chat.updatedAt = Date.now();
    persistChat(chat);

    renderFeed(false);
    if (chatFeed.scrollTop > 0) {
      setFeedScrollInstant(0);
      saveCurrentScrollPosition(false);
    }
    if (isPreviewOpen() && previewChatId === chat.id) {
      refreshPreview();
    }
  }

  function renderFeed(scrollToBottom = false, opts = null) {
    const chat = getActiveChat();
    if (
      chat &&
      Array.isArray(chat.messages) &&
      chat.messages.length === 0 &&
      !state.generatingMsgId &&
      APP.chat &&
      typeof APP.chat.ensureStarterGreeting === 'function'
    ) {
      APP.chat.ensureStarterGreeting(chat);
    }
    const restoreScroll = Boolean(opts && opts.restoreScroll);
    const preserveScrollRecord = Boolean(opts && opts.preserveScrollRecord);
    const archiveAlreadyRestored = Boolean(opts && opts._archiveRestored);
    const keepAnchor = opts && opts.keepAnchor ? opts.keepAnchor : null;
    const sameChat = Boolean(chat && lastRenderedChatId && lastRenderedChatId === chat.id);
    if (!sameChat && lastRenderedChatId) {
      restoreArchiveReqSeq += 1;
      clearTimeout(mainTailTrimTimer);
      mainTailTrimTimer = null;
      if (typeof trimChatToTail === 'function' && Array.isArray(state.chats)) {
        const prevChatObj = state.chats.find((c) => c && c.id === lastRenderedChatId);
        if (prevChatObj) trimChatToTail(prevChatObj);
      }
      if (mainFeedSearch && mainFeedSearch.open) {
        mainFeedSearch.close({ silent: true });
      }
      expandedMoreMsgId = null;
      resetMainFeedTopSnap();
      unloadMediaInContainer(chatFeed, false);
      if (APP.media && typeof APP.media.releaseAllUrls === 'function') {
        APP.media.releaseAllUrls({ keepPinned: true });
      }
    }
    const prevScrollTop = sameChat ? chatFeed.scrollTop : 0;
    const sameChatAnchor = (sameChat && !keepAnchor && !scrollToBottom && !restoreScroll && !preserveScrollRecord)
      ? captureFirstVisibleAnchor(chatFeed, 'data-msg-id')
      : null;

    // Snapshot saved scroll record BEFORE mutating DOM so intermediate events cannot corrupt it
    const frozenSavedRecord = (chat && typeof getChatScrollRecord === 'function')
      ? getChatScrollRecord(chat.id)
      : null;

    cancelPendingScrollRestore();
    cancelAllCollapseAnims(chatFeed);
    if (APP.ui && APP.ui.cancelEditScroll) {
      APP.ui.cancelEditScroll(!state.editingMsgId);
    }
    isRenderingFeed = true;

    const unloadedCount = chat && typeof getChatUnloadedCount === 'function' ? getChatUnloadedCount(chat) : 0;
    if (!chat || (chat.messages.length === 0 && unloadedCount === 0)) {
      resetMainFeedTopSnap();
      chatFeed.textContent = '';
      lastRenderedChatId = chat ? chat.id : null;
      const empty = document.createElement('div');
      empty.className = 'chat-empty';
      empty.innerHTML = `
        <div class="chat-empty-title">New conversation</div>
        <div style="font-size:14px;">Type a message or record voice</div>
      `;
      chatFeed.appendChild(empty);
      autoScrollEnabled = true;
      syncAutoScrollMetrics();
      isRenderingFeed = false;
      if (APP.ui) APP.ui.updateScrollBottomBtn();
      return;
    }

    const frag = document.createDocumentFragment();
    if (unloadedCount > 0) {
      const archBanner = document.createElement('button');
      archBanner.type = 'button';
      archBanner.className = `archive-load-banner${mainArchiveLoading ? ' is-loading' : ''}`;
      archBanner.textContent = mainArchiveLoading
        ? 'Loading earlier messages…'
        : `Load earlier messages (${unloadedCount})`;
      archBanner.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        loadMoreArchiveForMainFeed();
      });
      frag.appendChild(archBanner);
    }
    let pendingEditTa = null;
    let pendingEditAutoGrow = null;
    let hasSeenUserMsg = unloadedCount > 0;
    const hasAnyUserMsg = unloadedCount > 0 || chat.messages.some((m) => m && m.role === 'user');

    chat.messages.forEach((msg, msgIdx) => {
      const block = document.createElement('article');
      block.className = 'msg-block';
      block.dataset.msgId = msg.id;

      const isNote = isNoteMessage(msg);
      const isMasterMsg = Boolean(msg && msg.kind === 'master');

      if (msg.role === 'user') {
        const isEditingThis = state.editingMsgId === msg.id;
        const card = document.createElement('div');
        card.className = `${isNote ? 'msg-note-card' : 'msg-user-card'}${!isEditingThis && msg.collapsed ? ' collapsed' : ''}`;

        if (isEditingThis) {
          card.classList.add('is-editing');
          if (!isNote) {
            card.style.width = '100%';
            card.style.maxWidth = '100%';
          } else {
            const noteLbl = document.createElement('span');
            noteLbl.className = 'msg-note-label';
            noteLbl.setAttribute('aria-hidden', 'true');
            noteLbl.textContent = 'Note';
            card.appendChild(noteLbl);
          }

          const editTa = document.createElement('textarea');
          editTa.className = isNote ? 'msg-edit-ta msg-note-edit-ta' : 'msg-edit-ta';
          editTa.value = state.editingMsgDraft;
          editTa.rows = 2;
          editTa.setAttribute('aria-label', isNote ? 'Edit note' : 'Edit message');
          if (!isNote) {
            editTa.style.cssText = [
              'width:100%',
              'min-height:64px',
              'max-height:220px',
              'padding:9px 11px',
              'border-radius:12px',
              'background-color:var(--menu-dark)',
              'color:var(--text-input)',
              'caret-color:var(--text-input)',
              'font-family:var(--font-sans)',
              'font-size:16px',
              'line-height:1.45',
              'resize:none',
              'overflow-y:auto',
              '-webkit-overflow-scrolling:touch',
              'display:block'
            ].join(';');
          }

          editTa._userInteracted = false;
          let lastEditDraftLen = editTa.value.length;

          const markEditInteracted = () => {
            editTa._userInteracted = true;
          };
          editTa.addEventListener('pointerdown', markEditInteracted, { passive: true });
          editTa.addEventListener('touchstart', markEditInteracted, { passive: true });

          const minEditH = isNote ? 72 : 64;
          const autoGrowEditTa = () => {
            const maxH = parseFloat(editTa.style.maxHeight) || 220;
            const prevH = editTa.offsetHeight;
            const curLen = editTa.value.length;
            const shrinking = curLen < lastEditDraftLen;
            lastEditDraftLen = curLen;

            if (!shrinking && prevH >= maxH - 1 && editTa.scrollHeight > maxH + 1) {
              return false;
            }
            const prevScroll = editTa._userInteracted ? editTa.scrollTop : 0;
            editTa.style.height = 'auto';
            const nextH = Math.max(minEditH, Math.min(editTa.scrollHeight, maxH));
            editTa.style.height = `${nextH}px`;
            editTa.scrollTop = prevScroll;
            return Math.abs(nextH - prevH) >= 1;
          };

          editTa.addEventListener('input', () => {
            editTa._userInteracted = true;
            state.editingMsgDraft = editTa.value;
            const grew = autoGrowEditTa();
            if (grew && APP.ui) APP.ui.syncViewport();
          });

          editTa.addEventListener('keydown', (e) => {
            editTa._userInteracted = true;
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              APP.chat.cancelEdit();
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (isNote) submitMainNoteEdit(chat, msg.id);
              else APP.chat.submitEdit(msg.id);
            }
          });

          const btnBar = document.createElement('div');
          btnBar.className = isNote ? 'msg-edit-actions msg-note-edit-actions' : 'msg-edit-actions';
          if (!isNote) {
            btnBar.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:9px;';
          }

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.textContent = 'Cancel';
          if (isNote) {
            cancelBtn.className = 'msg-note-edit-btn is-cancel';
            cancelBtn.addEventListener('pointerdown', (e) => e.preventDefault());
          } else {
            cancelBtn.style.cssText = [
              'height:34px',
              'padding:0 13px',
              'border-radius:9999px',
              'background-color:var(--surface-composer)',
              'color:var(--menu-text)',
              'font-size:13px',
              'font-weight:500'
            ].join(';');
          }
          cancelBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            APP.chat.cancelEdit();
          });

          const submitBtn = document.createElement('button');
          submitBtn.type = 'button';
          submitBtn.textContent = isNote ? 'Save' : 'Send';
          if (isNote) {
            submitBtn.className = 'msg-note-edit-btn is-save';
            submitBtn.addEventListener('pointerdown', (e) => e.preventDefault());
          } else {
            submitBtn.style.cssText = [
              'height:34px',
              'padding:0 14px',
              'border-radius:9999px',
              'background-color:var(--save-bg)',
              'color:var(--save-fg)',
              'font-size:13px',
              'font-weight:500'
            ].join(';');
          }
          submitBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isNote) submitMainNoteEdit(chat, msg.id);
            else APP.chat.submitEdit(msg.id);
          });

          btnBar.appendChild(cancelBtn);
          btnBar.appendChild(submitBtn);
          card.appendChild(editTa);
          card.appendChild(btnBar);

          pendingEditTa = editTa;
          pendingEditAutoGrow = autoGrowEditTa;
        } else {
          if (isNote) {
            const noteLbl = document.createElement('span');
            noteLbl.className = 'msg-note-label';
            noteLbl.setAttribute('aria-hidden', 'true');
            noteLbl.textContent = 'Note';
            card.appendChild(noteLbl);
          }

          const hasAtts = Array.isArray(msg.attachments) && msg.attachments.length > 0;
          const hasText = Boolean(msg.text && msg.text.trim());
          const userCollapsible = document.createElement('div');
          userCollapsible.className = `msg-collapsible user-collapsible${msg.collapsed ? ' is-collapsed' : ''}`;

          if (hasAtts) {
            const attRow = document.createElement('div');
            attRow.className = `msg-attachments-row${!hasText ? ' only-attachments' : ''}`;
            msg.attachments.forEach((att) => {
              const node = buildAttachmentElement(att);
              if (node) attRow.appendChild(node);
            });
            if (attRow.childElementCount > 0) {
              userCollapsible.appendChild(attRow);
            }
          }

          if (hasText) {
            const textEl = document.createElement('div');
            textEl.className = 'msg-body';
            textEl.textContent = msg.text;
            userCollapsible.appendChild(textEl);
          }

          card.appendChild(userCollapsible);

          let cardTap = null;
          const hasActiveTextSelection = () => {
            try {
              const sel = window.getSelection ? window.getSelection() : null;
              return Boolean(sel && !sel.isCollapsed && String(sel).trim().length > 0);
            } catch (_) {
              return false;
            }
          };

          card.addEventListener('pointerdown', (e) => {
            if (state.micState !== 'idle' || state.editingMsgId === msg.id) {
              cardTap = null;
              return;
            }
            if (e.pointerType === 'mouse' && e.button !== 0) {
              cardTap = null;
              return;
            }
            cardTap = {
              id: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              ts: Date.now(),
              moved: false,
              hadSelection: hasActiveTextSelection()
            };
          }, { passive: true });

          card.addEventListener('pointermove', (e) => {
            if (!cardTap || e.pointerId !== cardTap.id) return;
            if (Math.hypot(e.clientX - cardTap.x, e.clientY - cardTap.y) > 10) {
              cardTap.moved = true;
            }
          }, { passive: true });

          card.addEventListener('pointercancel', () => {
            if (cardTap) cardTap.moved = true;
          }, { passive: true });

          card.addEventListener('click', (e) => {
            if (state.micState !== 'idle' || state.editingMsgId === msg.id) return;
            const tap = cardTap;
            cardTap = null;

            if (msg.collapsed) {
              e.preventDefault();
              e.stopPropagation();
              toggleMessageCollapse(block, msg, chat, false);
              return;
            }

            if (
              e.target &&
              e.target.closest &&
              e.target.closest('a, button, audio, video, input, textarea, [data-lightbox-src], [data-lightbox-media-id], .msg-att-chip.is-clickable')
            ) {
              return;
            }

            if (tap && (tap.moved || tap.hadSelection || (Date.now() - tap.ts) > 340)) {
              return;
            }
            if (hasActiveTextSelection()) return;

            const snap = computeCollapsedMetrics(userCollapsible);
            if (!snap.willOverflow) return;

            e.stopPropagation();
            toggleMessageCollapse(block, msg, chat, true);
          });
        }

        block.appendChild(card);
      } else {
        if (msg.liveThinking) {
          const liveRow = document.createElement('div');
          liveRow.className = 'live-thinking-row';
          liveRow.innerHTML = `
            ${THINKING_SPINNER_HTML}
            <span class="live-thinking-text">${escapeHtml(msg.liveThinking)}</span>
          `;
          block.appendChild(liveRow);
        } else {
          const aiCollapsible = document.createElement('div');
          aiCollapsible.className = `msg-collapsible ai-collapsible${msg.collapsed ? ' is-collapsed' : ''}`;
          if (isMasterMsg) {
            const masterAiBadge = document.createElement('span');
            masterAiBadge.className = 'msg-master-badge';
            masterAiBadge.setAttribute('aria-hidden', 'true');
            masterAiBadge.textContent = 'Master';
            aiCollapsible.appendChild(masterAiBadge);
          }

          const displayPlain = msg.isError ? (msg.plainText || '') : resolveAssistantDisplayText(msg.plainText || '', Boolean(msg.streaming));
          const useDialogueDisplay = !msg.isError && isDialogueOnlyDisplay();
          if (displayPlain || (!useDialogueDisplay && msg.html) || msg.streaming || (msg.isError && msg.html)) {
            const aiContent = document.createElement('div');
            aiContent.className = 'msg-body ai-content';
            if (msg.isError && msg.html) {
              aiContent.innerHTML = msg.html;
            } else if (msg.streaming) {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, true, msg.id);
            } else if (displayPlain && (useDialogueDisplay || String(msg.id || '').startsWith('a-') || !msg.html)) {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, false, msg.id);
            } else if (!useDialogueDisplay && msg.html) {
              aiContent.innerHTML = msg.html;
            } else {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, false, msg.id);
            }
            aiCollapsible.appendChild(aiContent);
          }

          if (Array.isArray(msg.images) && msg.images.length > 0) {
            const imgGrid = document.createElement('div');
            imgGrid.className = 'ai-images-grid';
            msg.images.forEach((im) => {
              const node = buildAiImageElement(im);
              if (node) imgGrid.appendChild(node);
            });
            if (imgGrid.childElementCount > 0) {
              aiCollapsible.appendChild(imgGrid);
            }
          }

          if (Array.isArray(msg.citations) && msg.citations.length > 0) {
            const citRow = document.createElement('div');
            citRow.className = 'ai-citations-row';
            msg.citations.forEach((c) => {
              if (!c || !c.url || !/^https?:\/\//i.test(c.url)) return;
              const a = document.createElement('a');
              a.className = 'ai-citation-chip';
              a.href = c.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              let label = c.title || '';
              if (!label) {
                try { label = new URL(c.url).hostname.replace(/^www\./, ''); } catch (_) { label = c.url; }
              }
              a.innerHTML = `<span>${escapeHtml(label)}</span><span style="opacity:0.65;flex-shrink:0;">↗</span>`;
              citRow.appendChild(a);
            });
            if (citRow.childElementCount > 0) {
              aiCollapsible.appendChild(citRow);
            }
          }

          if (aiCollapsible.childElementCount > 0) {
            aiCollapsible.addEventListener('click', (e) => {
              if (!msg.collapsed || state.micState !== 'idle') return;
              e.preventDefault();
              e.stopPropagation();
              toggleMessageCollapse(block, msg, chat, false);
            });
            block.appendChild(aiCollapsible);
          }
        }
      }

      const footer = document.createElement('div');
      footer.className = 'msg-footer';

      const actions = document.createElement('div');
      actions.className = 'msg-actions';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'msg-icon-btn';
      copyBtn.setAttribute('aria-label', 'Copy');
      copyBtn.innerHTML = ICONS.copy;
      copyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        let raw = msg.role === 'user' ? msg.text : (msg.plainText || '');
        if (msg.role === 'assistant') {
          raw = stripTtsTagsOutsideCode(resolveAssistantDisplayText(raw, false), false);
        }
        copyWithTrack(raw);
        copyBtn.innerHTML = ICONS.check;
        copyBtn.classList.add('active');
        setTimeout(() => {
          copyBtn.innerHTML = ICONS.copy;
          copyBtn.classList.remove('active');
        }, 1100);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'msg-icon-btn';
      delBtn.setAttribute('aria-label', 'Delete');
      delBtn.innerHTML = ICONS.trash;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        const doDelete = () => {
          if (state.micState !== 'idle') return;
          if (!chat.messages.some((m) => m.id === msg.id)) return;
          if (expandedMoreMsgId === msg.id) expandedMoreMsgId = null;
          if (state.openInfoMsgId === msg.id && APP.ui) APP.ui.closePopover();
          if (state.editingMsgId === msg.id) {
            state.editingMsgId = null;
            state.editingMsgDraft = '';
          }
          let aborted = false;
          if (state.generatingMsgId === msg.id) {
            state.generatingMsgId = null;
            state.generatingChatId = null;
            APP.chat.cancelStreamHandle();
            if (APP.ui) APP.ui.syncSendButton();
            aborted = true;
          }
          if (state.ttsPlayingMsgId === msg.id) {
            APP.tts.stop();
            aborted = true;
          }
          const hadMedia = Boolean(
            (Array.isArray(msg.attachments) && msg.attachments.some((a) => a && a.mediaId)) ||
            (Array.isArray(msg.images) && msg.images.some((im) => im && im.mediaId))
          );
          if (msg.isGreeting) {
            chat.meta = Object.assign({}, chat.meta, { greetingCleared: true });
          }
          chat.messages = chat.messages.filter((m) => m.id !== msg.id);
          persistChat(chat);
          if (hadMedia && APP.media && typeof APP.media.gcUnused === 'function') {
            APP.media.gcUnused();
          }
          renderFeed();
          if (aborted) showToast('Stopped · message deleted');
        };
        if (APP.ui && APP.ui.confirm) {
          APP.ui.confirm({
            title: 'Delete message?',
            confirmLabel: 'Delete',
            cancelLabel: 'Cancel',
            danger: true,
            onConfirm: doDelete
          });
        } else {
          doDelete();
        }
      });

      const ttsBtn = document.createElement('button');
      ttsBtn.type = 'button';
      ttsBtn.className = 'msg-icon-btn msg-tts-btn';
      ttsBtn.dataset.ttsBtn = msg.id;
      APP.tts.applyBtnState(ttsBtn, msg.id);
      ttsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        APP.tts.toggle(msg.id);
      });

      const foldBtn = document.createElement('button');
      foldBtn.type = 'button';
      foldBtn.className = `msg-icon-btn collapse-btn${msg.collapsed ? '' : ' is-expanded'}`;
      foldBtn.setAttribute('aria-label', msg.collapsed ? 'Expand' : 'Collapse');
      foldBtn.innerHTML = ICONS.chevron;
      foldBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        if (msg.role === 'user' && state.editingMsgId === msg.id) return;
        toggleMessageCollapse(block, msg, chat, !msg.collapsed);
      });

      let editBtn = null;
      if (msg.role === 'user') {
        editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = `msg-icon-btn${state.editingMsgId === msg.id ? ' active' : ''}`;
        editBtn.dataset.editToggleMsg = msg.id;
        editBtn.setAttribute('aria-label', isNote ? 'Edit note' : 'Edit message');
        editBtn.innerHTML = ICONS.editPencil;
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle') return;
          if (state.editingMsgId === msg.id) {
            APP.chat.cancelEdit();
            return;
          }
          if (isNote) {
            startMainNoteEdit(msg);
          } else {
            APP.chat.startEdit(msg.id);
          }
        });
      }

      let retryBtn = null;
      const canRetry = (!isNote && msg.role === 'user') || (msg.role !== 'user' && hasSeenUserMsg);
      if (canRetry) {
        retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'msg-icon-btn';
        retryBtn.setAttribute('aria-label', msg.role === 'user' ? 'Resend' : 'Regenerate');
        retryBtn.innerHTML = ICONS.retry;
        retryBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle') return;
          const isUserMsg = msg.role === 'user';
          const doRetry = () => {
            if (state.micState !== 'idle') return;
            if (isUserMsg) {
              APP.chat.retryUser(msg.id);
            } else {
              APP.chat.retryAssistant(msg.id);
            }
          };
          if (APP.ui && APP.ui.confirm) {
            APP.ui.confirm({
              title: isUserMsg ? 'Resend message?' : 'Regenerate response?',
              confirmLabel: isUserMsg ? 'Resend' : 'Regenerate',
              cancelLabel: 'Cancel',
              danger: false,
              onConfirm: doRetry
            });
          } else {
            doRetry();
          }
        });
      }

      // Spring-expanding ••• pill (matches Main Chat #t2PlaybackPill animation)
      const isMoreOpen = expandedMoreMsgId === msg.id;
      const morePill = document.createElement('div');
      morePill.className = `msg-more-pill${isMoreOpen ? ' is-more-open' : ''}`;
      morePill.dataset.moreMsgId = msg.id;

      const moreReveal = document.createElement('div');
      moreReveal.className = 'msg-more-reveal';
      moreReveal.setAttribute('aria-hidden', String(!isMoreOpen));

      if (msg.role === 'user') {
        moreReveal.appendChild(copyBtn);
        moreReveal.appendChild(delBtn);
        moreReveal.appendChild(ttsBtn);
      } else {
        const statsBtn = document.createElement('button');
        statsBtn.type = 'button';
        statsBtn.className = `msg-icon-btn msg-stats-btn${state.openInfoMsgId === msg.id ? ' info-open active' : ''}`;
        statsBtn.setAttribute('aria-label', 'Message stats');
        statsBtn.innerHTML = ICONS.statsBars || ICONS.moreDots;
        statsBtn.addEventListener('click', (e) => {
          if (state.micState !== 'idle') return;
          e.stopPropagation();
          APP.ui.openPopover('info', statsBtn, msg);
        });
        moreReveal.appendChild(delBtn);
        moreReveal.appendChild(ttsBtn);
        moreReveal.appendChild(statsBtn);
      }

      const moreTriggerBtn = document.createElement('button');
      moreTriggerBtn.type = 'button';
      moreTriggerBtn.className = `msg-icon-btn msg-more-trigger${isMoreOpen ? ' active' : ''}`;
      moreTriggerBtn.setAttribute('aria-label', 'More actions');
      moreTriggerBtn.setAttribute('aria-expanded', String(isMoreOpen));
      moreTriggerBtn.innerHTML = ICONS.chevronLeft || ICONS.moreDots;
      moreTriggerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        const willOpen = !morePill.classList.contains('is-more-open');
        collapseAllMsgMorePills(willOpen ? msg.id : null);
        if (willOpen) {
          expandedMoreMsgId = msg.id;
          morePill.classList.add('is-more-open');
          moreTriggerBtn.classList.add('active');
          moreTriggerBtn.setAttribute('aria-expanded', 'true');
          moreReveal.setAttribute('aria-hidden', 'false');
          scheduleMsgMoreAutoClose(msg.id);
        } else {
          clearMsgMoreAutoCloseTimer();
          expandedMoreMsgId = null;
          morePill.classList.remove('is-more-open');
          moreTriggerBtn.classList.remove('active');
          moreTriggerBtn.setAttribute('aria-expanded', 'false');
          moreReveal.setAttribute('aria-hidden', 'true');
          if (state.openInfoMsgId === msg.id && APP.ui) {
            APP.ui.closePopover();
          }
        }
      });

      morePill.appendChild(moreTriggerBtn);
      morePill.appendChild(moreReveal);

      if (
        msg.role === 'user' &&
        ((msg.text || '').trim() || (Array.isArray(msg.attachments) && msg.attachments.length > 0))
      ) {
        hasSeenUserMsg = true;
      }

      if (
        msgIdx === 0 &&
        msg.role === 'assistant' &&
        msg.isGreeting &&
        Array.isArray(msg.greetings) &&
        msg.greetings.length > 1 &&
        !hasAnyUserMsg
      ) {
        const totalGreetings = msg.greetings.length;
        const curGreetingIdx = Math.max(0, Math.min(totalGreetings - 1, Number(msg.greetingIndex) || 0));

        const greetNav = document.createElement('div');
        greetNav.className = 'greeting-nav';
        greetNav.setAttribute('role', 'group');
        greetNav.setAttribute('aria-label', 'Switch greeting');

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'greeting-nav-btn';
        prevBtn.setAttribute('aria-label', 'Previous greeting');
        prevBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 18 9 12 15 6"></polyline></svg>';
        prevBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          switchStarterGreeting(chat, msg, -1);
        });

        const countEl = document.createElement('span');
        countEl.className = 'greeting-nav-count';
        countEl.textContent = `${curGreetingIdx + 1} / ${totalGreetings}`;

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'greeting-nav-btn';
        nextBtn.setAttribute('aria-label', 'Next greeting');
        nextBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>';
        nextBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          switchStarterGreeting(chat, msg, 1);
        });

        greetNav.appendChild(prevBtn);
        greetNav.appendChild(countEl);
        greetNav.appendChild(nextBtn);
        footer.appendChild(greetNav);
      }

      // Main row order (right-to-left):
      // User:  chevron, resend, edit, •••   (DOM L->R: •••, edit, resend, chevron)
      // Model: chevron, regenerate, copy, ••• (DOM L->R: •••, copy, regenerate, chevron)
      actions.appendChild(morePill);
      if (msg.role === 'user') {
        if (editBtn) actions.appendChild(editBtn);
        if (retryBtn) actions.appendChild(retryBtn);
      } else {
        actions.appendChild(copyBtn);
        if (retryBtn) actions.appendChild(retryBtn);
      }
      actions.appendChild(foldBtn);
      footer.appendChild(actions);

      block.appendChild(footer);
      frag.appendChild(block);
    });

    chatFeed.textContent = '';
    chatFeed.appendChild(frag);
    observeLazyImagesInContainer(chatFeed, false);
    resyncCollapsedSnapsIn(chatFeed);
    if (mainFeedSearch && mainFeedSearch.open && mainFeedSearch.query) {
      mainFeedSearch.refreshAfterRender();
    }

    if (state.micState !== 'idle') {
      APP.stt.applyMicLock(state.micState);
    }

    lastRenderedChatId = chat.id;

    let needsArchiveRestoreForMsgId = '';

    const applyTargetScroll = () => {
      syncMainFeedBottomSnap({ force: true });
      const isOpeningGreetingOnly =
        unloadedCount === 0 &&
        chat.messages.length === 1 &&
        chat.messages[0] &&
        chat.messages[0].role === 'assistant' &&
        chat.messages[0].isGreeting &&
        !chat.messages[0].streaming &&
        !chat.messages[0].liveThinking;

      if (keepAnchor && restoreAnchorScroll(chatFeed, 'data-msg-id', keepAnchor)) {
        syncAutoScrollMetrics();
        const { rawDist } = getFeedScrollMetrics();
        autoScrollEnabled = rawDist <= getAutoScrollThresholdPx();
      } else if (scrollToBottom) {
        setFeedScrollInstant(isOpeningGreetingOnly ? 0 : chatFeed.scrollHeight);
        const maxS = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
        autoScrollEnabled = isOpeningGreetingOnly ? (maxS <= getAutoScrollThresholdPx()) : true;
        if (!preserveScrollRecord) saveCurrentScrollPosition(false);
      } else if (restoreScroll) {
        if (frozenSavedRecord) {
          if (frozenSavedRecord.atBottom) {
            setFeedScrollInstant(chatFeed.scrollHeight);
            autoScrollEnabled = true;
          } else if (frozenSavedRecord.msgId && restoreAnchorScroll(chatFeed, 'data-msg-id', frozenSavedRecord)) {
            syncAutoScrollMetrics();
            const { rawDist } = getFeedScrollMetrics();
            autoScrollEnabled = rawDist <= getAutoScrollThresholdPx();
          } else {
            if (frozenSavedRecord.msgId && unloadedCount > 0 && !archiveAlreadyRestored) {
              needsArchiveRestoreForMsgId = frozenSavedRecord.msgId;
            }
            const y = setFeedScrollInstant(frozenSavedRecord.scrollTop);
            const maxS = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
            autoScrollEnabled = (maxS - y) <= getAutoScrollThresholdPx();
          }
        } else {
          const isOpeningAssistantPost =
            unloadedCount === 0 &&
            chat.messages.length === 1 &&
            chat.messages[0] &&
            chat.messages[0].role === 'assistant' &&
            !chat.messages[0].streaming &&
            !chat.messages[0].liveThinking;
          setFeedScrollInstant(isOpeningAssistantPost ? 0 : chatFeed.scrollHeight);
          const maxS = Math.max(0, chatFeed.scrollHeight - chatFeed.clientHeight);
          autoScrollEnabled = isOpeningAssistantPost ? (maxS <= getAutoScrollThresholdPx()) : true;
          if (!preserveScrollRecord) saveCurrentScrollPosition(false);
        }
      } else if (sameChat) {
        if (sameChatAnchor && restoreAnchorScroll(chatFeed, 'data-msg-id', sameChatAnchor)) {
          syncAutoScrollMetrics();
        } else {
          setFeedScrollInstant(prevScrollTop);
        }
      }
    };

    applyTargetScroll();
    void chatFeed.offsetHeight;

    if (pendingEditTa && pendingEditTa.isConnected) {
      if (pendingEditAutoGrow) pendingEditAutoGrow();
      const lockedFeedScroll = chatFeed.scrollTop;
      const pinEditToStart = () => {
        if (!pendingEditTa.isConnected || pendingEditTa._userInteracted) return;
        if (document.activeElement !== pendingEditTa) return;
        if (pendingEditTa.selectionStart !== 0 || pendingEditTa.selectionEnd !== 0) {
          try { pendingEditTa.setSelectionRange(0, 0); } catch (_) {}
        }
        if (pendingEditTa.scrollTop !== 0) {
          pendingEditTa.scrollTop = 0;
        }
      };
      try { pendingEditTa.focus({ preventScroll: true }); } catch (_) { pendingEditTa.focus(); }
      if (Math.abs(chatFeed.scrollTop - lockedFeedScroll) > 0.5) {
        chatFeed.scrollTop = lockedFeedScroll;
      }
      pinEditToStart();
      requestAnimationFrame(() => {
        if (
          !isUserTouchingFeed &&
          (!APP.ui || !APP.ui.isEditScrollAnimating || !APP.ui.isEditScrollAnimating()) &&
          Math.abs(chatFeed.scrollTop - lockedFeedScroll) > 0.5
        ) {
          chatFeed.scrollTop = lockedFeedScroll;
        }
        pinEditToStart();
      });
      setTimeout(pinEditToStart, 140);
      setTimeout(pinEditToStart, 340);
      if (APP.ui) APP.ui.syncViewport();
    }

    requestAnimationFrame(() => {
      resyncCollapsedSnapsIn(chatFeed);
      const searchHoldingScroll = Boolean(mainFeedSearch && mainFeedSearch.open && mainFeedSearch.marks.length > 0);
      if (!isUserTouchingFeed && !searchHoldingScroll && state.activeChatId === chat.id && (restoreScroll || scrollToBottom)) {
        applyTargetScroll();
      } else if (!isUserTouchingFeed && searchHoldingScroll && state.activeChatId === chat.id && typeof mainFeedSearch.resyncActiveScroll === 'function') {
        mainFeedSearch.resyncActiveScroll();
      }
      isRenderingFeed = false;
      if (APP.ui) APP.ui.updateScrollBottomBtn();
      if (!preserveScrollRecord) {
        wakeFeedCompositor({ withTransitionPass: false });
      }
    });

    if (restoreScroll && needsArchiveRestoreForMsgId && typeof findArchiveChunkIndexForMessageId === 'function' && typeof loadArchiveDownToChunk === 'function') {
      const targetChatId = chat.id;
      const targetMsgId = needsArchiveRestoreForMsgId;
      const reqId = ++restoreArchiveReqSeq;
      const startSeq = feedInteractionSeq;
      findArchiveChunkIndexForMessageId(targetChatId, targetMsgId).then(async (chunkIdx) => {
        if (reqId !== restoreArchiveReqSeq || state.activeChatId !== targetChatId || startSeq !== feedInteractionSeq || isUserTouchingFeed) return;
        if (chunkIdx < 0) return;
        const loaded = await loadArchiveDownToChunk(chat, chunkIdx);
        if (reqId !== restoreArchiveReqSeq || state.activeChatId !== targetChatId || startSeq !== feedInteractionSeq || isUserTouchingFeed) return;
        if (loaded > 0) {
          renderFeed(false, { restoreScroll: true, _archiveRestored: true });
        }
      }).catch(() => {});
    } else if (restoreScroll) {
      restoreScrollTimer = setTimeout(() => {
        restoreScrollTimer = null;
        const searchHoldingScroll = Boolean(mainFeedSearch && mainFeedSearch.open && mainFeedSearch.marks.length > 0);
        if (!isUserTouchingFeed && !searchHoldingScroll && state.activeChatId === chat.id) {
          isRenderingFeed = true;
          applyTargetScroll();
          isRenderingFeed = false;
          if (APP.ui) APP.ui.updateScrollBottomBtn();
        }
      }, 80);
    }
  }

  /* =========================================================================
     NOTE MODE / CHAT PREVIEW OVERLAY (HOSTED INSIDE #historyDrawer)
     ========================================================================= */
  const chatPreviewBackdrop = document.getElementById('chatPreviewBackdrop');
  const chatPreviewPanel = document.getElementById('chatPreviewPanel');
  const chatPreviewTitle = document.getElementById('chatPreviewTitle');
  const chatPreviewFeed = document.getElementById('chatPreviewFeed');
  const chatPreviewInputRow = document.getElementById('chatPreviewInputRow');
  const chatPreviewInput = document.getElementById('chatPreviewInput');
  const chatPreviewClearBtn = document.getElementById('chatPreviewClearBtn');
  const chatPreviewSendBtn = document.getElementById('chatPreviewSendBtn');
  const chatPreviewCopyInputBtn = document.getElementById('chatPreviewCopyInputBtn');
  const chatPreviewPasteInputBtn = document.getElementById('chatPreviewPasteInputBtn');
  const chatPreviewExitBtn = document.getElementById('chatPreviewExitBtn');
  const chatPreviewCloseHistoryBtn = document.getElementById('chatPreviewCloseHistoryBtn');
  const chatPreviewActivateBtn = document.getElementById('chatPreviewActivateBtn');

  if (chatPreviewCopyInputBtn) chatPreviewCopyInputBtn.innerHTML = ICONS.copy;
  if (chatPreviewPasteInputBtn) chatPreviewPasteInputBtn.innerHTML = ICONS.paste;

  const PREVIEW_INPUT_MIN_H = 32;
  const PREVIEW_INPUT_MAX_H = 164; // 7 lines * 22px + 10px vertical padding

  let previewChatId = null;
  let previewEditingMsgId = null;
  let previewEditingDraft = '';
  let previewInputExpanded = false;
  let previewCopyFeedbackTimer = null;
  let previewBasePadBottom = 14;
  let previewExtraPadBottom = 0;
  let previewTouching = false;
  let previewSnapTimer = null;
  let previewSnapRaf = null;
  let previewOpenAlignRaf = null;
  let previewSnapAnimating = false;
  let previewSnapSettleGuardUntil = 0;
  let previewSavedScroll = null;
  let previewCloseGuardUntil = 0;

  function savePreviewScrollSnapshot() {
    if (!isPreviewOpen() || !previewChatId || !chatPreviewFeed) return previewSavedScroll;
    const hDrawer = document.getElementById('historyDrawer');
    if (hDrawer && !hDrawer.classList.contains('open')) return previewSavedScroll;
    if (chatPreviewFeed.clientHeight <= 0) return previewSavedScroll;
    if (!chatPreviewFeed.querySelector('.msg-block[data-preview-msg-id]')) return previewSavedScroll;
    const maxScroll = Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight);
    const scrollTop = Math.max(0, Math.min(Math.round(chatPreviewFeed.scrollTop), maxScroll));
    const atBottom = maxScroll <= 0 || (maxScroll - scrollTop) <= 8;
    const anchor = captureFirstVisibleAnchor(chatPreviewFeed, 'data-preview-msg-id');
    previewSavedScroll = {
      chatId: previewChatId,
      scrollTop,
      anchor,
      atBottom,
      extraPadBottom: previewExtraPadBottom
    };
    return previewSavedScroll;
  }

  function cancelPreviewSnap() {
    if (previewSnapTimer) {
      clearTimeout(previewSnapTimer);
      previewSnapTimer = null;
    }
    if (previewSnapRaf) {
      cancelAnimationFrame(previewSnapRaf);
      previewSnapRaf = null;
    }
    if (previewOpenAlignRaf) {
      cancelAnimationFrame(previewOpenAlignRaf);
      previewOpenAlignRaf = null;
    }
    previewSnapAnimating = false;
  }

  function resetPreviewBottomPad() {
    previewExtraPadBottom = 0;
    if (chatPreviewFeed) {
      chatPreviewFeed.style.paddingBottom = '';
      const pb = parseFloat(window.getComputedStyle(chatPreviewFeed).paddingBottom);
      if (Number.isFinite(pb) && pb > 0) {
        previewBasePadBottom = Math.round(pb);
      }
    }
  }

  function setPreviewExtraPadBottom(extraPx) {
    if (!chatPreviewFeed) return;
    const nextExtra = Math.max(0, Math.round(Number(extraPx) || 0));
    if (nextExtra === previewExtraPadBottom) return;
    previewExtraPadBottom = nextExtra;
    chatPreviewFeed.style.paddingBottom = nextExtra > 0
      ? `${previewBasePadBottom + nextExtra}px`
      : '';
  }

  function blurPreviewInput() {
    const ae = document.activeElement;
    if (ae && chatPreviewPanel && chatPreviewPanel.contains(ae) && typeof ae.blur === 'function') {
      try { ae.blur(); } catch (_) {}
    }
  }

  function getPreviewAvailSingleWidth() {
    if (!chatPreviewInputRow) return 180;
    const rowW = chatPreviewInputRow.clientWidth;
    if (!rowW) return 180;
    // Reserve width for send (32px) + col-gap (4px) + input padding (4px) + safety (4px)
    return Math.max(60, rowW - 44);
  }

  function measurePreviewTextSingleLine(text) {
    if (!text || !chatPreviewInput) return 0;
    const ctx = dom && dom.measureCtx;
    if (!ctx) return null;
    const cs = window.getComputedStyle(chatPreviewInput);
    const weight = cs.fontWeight || '400';
    const size = cs.fontSize || '16px';
    const family = cs.fontFamily || '"Google Sans", "Inter", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.font = `${weight} ${size} ${family}`;
    return ctx.measureText(text).width + 6;
  }

  function updatePreviewComposerLayout() {
    if (!chatPreviewInput || !chatPreviewInputRow) return;
    const val = chatPreviewInput.value;

    if (!val) {
      chatPreviewInputRow.classList.remove('is-expanded');
      previewInputExpanded = false;
      chatPreviewInput.style.height = '';
      chatPreviewInput.classList.remove('is-scrollable');
      return;
    }

    const hasNewline = val.includes('\n');
    const availSingleWidth = getPreviewAvailSingleWidth();
    const measuredWidth = hasNewline ? Infinity : measurePreviewTextSingleLine(val);
    const threshold = previewInputExpanded ? (availSingleWidth - 16) : (availSingleWidth - 4);
    const fitsSingleLine = !hasNewline && (
      measuredWidth !== null
        ? measuredWidth <= threshold
        : chatPreviewInput.scrollHeight <= PREVIEW_INPUT_MIN_H + 4
    );

    if (fitsSingleLine) {
      chatPreviewInputRow.classList.remove('is-expanded');
      previewInputExpanded = false;
      chatPreviewInput.style.height = '';
      chatPreviewInput.classList.remove('is-scrollable');
      return;
    }

    chatPreviewInputRow.classList.add('is-expanded');
    previewInputExpanded = true;
    const maxH = parseFloat(chatPreviewInput.style.maxHeight) || PREVIEW_INPUT_MAX_H;
    chatPreviewInput.style.height = 'auto';
    const nextH = Math.max(PREVIEW_INPUT_MIN_H, Math.min(chatPreviewInput.scrollHeight, maxH));
    chatPreviewInput.style.height = `${nextH}px`;
    chatPreviewInput.classList.toggle('is-scrollable', chatPreviewInput.scrollHeight > maxH + 1);
  }

  function syncPreviewPasteBtn() {
    if (!chatPreviewPasteInputBtn) return;
    const hasInternal = typeof appClipboardMirror === 'string' && appClipboardMirror.length > 0;
    const hasReadApi = Boolean(navigator.clipboard && typeof navigator.clipboard.readText === 'function');
    const canPaste = hasInternal || (hasReadApi && !previewClipboardKnownEmpty);
    chatPreviewPasteInputBtn.disabled = !canPaste;
  }

  function probeClipboardSilently() {
    if (typeof appClipboardMirror === 'string' && appClipboardMirror.length > 0) {
      previewClipboardKnownEmpty = false;
      syncPreviewPasteBtn();
      return;
    }
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
      previewClipboardKnownEmpty = true;
      syncPreviewPasteBtn();
      return;
    }
    // Only query clipboard silently when browser permission is already granted (never triggers iOS paste popup)
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions.query({ name: 'clipboard-read' }).then((status) => {
        if (status && status.state === 'granted') {
          return navigator.clipboard.readText().then((txt) => {
            const hasText = typeof txt === 'string' && txt.length > 0;
            previewClipboardKnownEmpty = !hasText;
            syncPreviewPasteBtn();
          });
        }
        if (status && status.state === 'denied') {
          previewClipboardKnownEmpty = true;
          syncPreviewPasteBtn();
        }
      }).catch(() => {});
    }
    syncPreviewPasteBtn();
  }

  function syncPreviewComposerUI() {
    const val = chatPreviewInput ? chatPreviewInput.value : '';
    const hasText = val.length > 0;
    const hasTrimmed = val.trim().length > 0;

    if (chatPreviewInputRow) {
      chatPreviewInputRow.classList.toggle('has-text', hasText);
    }
    if (chatPreviewSendBtn) {
      chatPreviewSendBtn.classList.toggle('ready', hasTrimmed);
    }
    if (chatPreviewClearBtn) {
      chatPreviewClearBtn.disabled = !hasText;
    }
    if (chatPreviewCopyInputBtn) {
      chatPreviewCopyInputBtn.disabled = !hasText;
    }
    syncPreviewPasteBtn();
  }

  function resetPreviewInput() {
    if (previewCopyFeedbackTimer) {
      clearTimeout(previewCopyFeedbackTimer);
      previewCopyFeedbackTimer = null;
    }
    if (chatPreviewCopyInputBtn) {
      chatPreviewCopyInputBtn.innerHTML = ICONS.copy;
    }
    previewInputExpanded = false;
    if (chatPreviewInputRow) {
      chatPreviewInputRow.classList.remove('is-expanded');
    }
    if (chatPreviewInput) {
      chatPreviewInput.value = '';
      chatPreviewInput.style.height = '';
      chatPreviewInput.style.maxHeight = '';
      chatPreviewInput.classList.remove('is-scrollable');
    }
    syncPreviewComposerUI();
  }

  function collectPreviewTopBands() {
    if (!chatPreviewFeed) return null;
    const clientH = chatPreviewFeed.clientHeight;
    if (clientH <= 0) return null;
    const feedRect = chatPreviewFeed.getBoundingClientRect();
    if (!feedRect || feedRect.width <= 0 || feedRect.height <= 0) return null;

    const scaleY = feedRect.height / clientH;
    const invScaleY = scaleY > 0.1 ? (1 / scaleY) : 1;
    const curTop = chatPreviewFeed.scrollTop;
    const winMin = -120;
    const winMax = Math.min(clientH + 40, 220);

    if (!sharedMeasureRange) sharedMeasureRange = document.createRange();

    const rawBands = [];
    const blocks = chatPreviewFeed.children;

    for (let bi = 0; bi < blocks.length; bi++) {
      const blk = blocks[bi];
      if (!blk || blk.nodeType !== 1) continue;
      const br = blk.getBoundingClientRect();
      if (br.height <= 0 && br.width <= 0) continue;
      const bRelTop = (br.top - feedRect.top) * invScaleY;
      const bRelBottom = (br.bottom - feedRect.top) * invScaleY;
      if (bRelBottom < winMin) continue;
      if (bRelTop > winMax) break;

      const userCard = blk.querySelector(':scope > .msg-user-card, :scope > .msg-note-card');
      let cardBounds = null;
      if (userCard) {
        const cr = userCard.getBoundingClientRect();
        cardBounds = {
          top: curTop + (cr.top - feedRect.top) * invScaleY,
          bottom: curTop + (cr.bottom - feedRect.top) * invScaleY
        };
      }

      const walk = (node, cardRef, clipBottom) => {
        for (let child = node.firstChild; child; child = child.nextSibling) {
          if (child.nodeType === 1) {
            const el = child;
            if (el.classList && el.classList.contains('preview-msg-footer')) continue;
            const r = el.getBoundingClientRect();
            if (r.height <= 0 && r.width <= 0) continue;
            const relTop = (r.top - feedRect.top) * invScaleY;
            const rawRelBottom = (r.bottom - feedRect.top) * invScaleY;
            const relBottom = clipBottom !== null ? Math.min(rawRelBottom, clipBottom) : rawRelBottom;
            if (relBottom <= relTop + 0.5) continue;
            if (relBottom < winMin || relTop > winMax) continue;

            if (el.matches && (el.matches(ATOMIC_COLLAPSE_SELECTOR) || el.classList.contains('live-thinking-row'))) {
              rawBands.push({
                top: curTop + relTop,
                bottom: curTop + relBottom,
                isAtomic: true,
                cardRef
              });
              continue;
            }

            if (el.tagName === 'CODE' && !el.closest('pre')) {
              const rects = el.getClientRects();
              for (let i = 0; i < rects.length; i++) {
                const cr = rects[i];
                if (cr.width < 1 || cr.height < 2) continue;
                const ct = (cr.top - feedRect.top) * invScaleY;
                const rawCb = (cr.bottom - feedRect.top) * invScaleY;
                const cb = clipBottom !== null ? Math.min(rawCb, clipBottom) : rawCb;
                if (cb <= ct + 0.5 || cb < winMin || ct > winMax) continue;
                rawBands.push({
                  top: curTop + ct,
                  bottom: curTop + cb,
                  isAtomic: (cb - ct) > 64,
                  cardRef
                });
              }
              continue;
            }

            const nextClip = (el.classList && (el.classList.contains('is-collapsed') || el.classList.contains('is-animating')))
              ? (clipBottom !== null ? Math.min(clipBottom, relBottom) : relBottom)
              : clipBottom;
            walk(el, cardRef, nextClip);
          } else if (child.nodeType === 3) {
            if (!child.nodeValue || !/\S/.test(child.nodeValue)) continue;
            sharedMeasureRange.selectNodeContents(child);
            const rects = sharedMeasureRange.getClientRects();
            for (let i = 0; i < rects.length; i++) {
              const cr = rects[i];
              if (cr.width < 1 || cr.height < 2) continue;
              const ct = (cr.top - feedRect.top) * invScaleY;
              const rawCb = (cr.bottom - feedRect.top) * invScaleY;
              const cb = clipBottom !== null ? Math.min(rawCb, clipBottom) : rawCb;
              if (cb <= ct + 0.5 || cb < winMin || ct > winMax) continue;
              rawBands.push({
                top: curTop + ct,
                bottom: curTop + cb,
                isAtomic: (cb - ct) > 64,
                cardRef
              });
            }
          }
        }
      };

      walk(blk, cardBounds, null);
    }

    if (rawBands.length === 0) return null;

    rawBands.sort((a, b) => (a.top - b.top) || (a.bottom - b.bottom));
    const bands = [Object.assign({}, rawBands[0])];
    for (let i = 1; i < rawBands.length; i++) {
      const cur = rawBands[i];
      const prev = bands[bands.length - 1];
      if (cur.top < prev.bottom - 2) {
        if (cur.bottom > prev.bottom) prev.bottom = cur.bottom;
        prev.isAtomic = prev.isAtomic || cur.isAtomic;
        if (!prev.cardRef && cur.cardRef) prev.cardRef = cur.cardRef;
      } else {
        bands.push(Object.assign({}, cur));
      }
    }

    // Mark first and last bands within each user bubble so snap aligns to clean bubble boundaries
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      const prevCard = i > 0 ? bands[i - 1].cardRef : null;
      const nextCard = i + 1 < bands.length ? bands[i + 1].cardRef : null;
      b.visTop = (b.cardRef && b.cardRef !== prevCard) ? Math.min(b.top, b.cardRef.top) : b.top;
      b.visBottom = (b.cardRef && b.cardRef !== nextCard) ? Math.max(b.bottom, b.cardRef.bottom) : b.bottom;
    }

    const baseMaxScroll = Math.max(0, (chatPreviewFeed.scrollHeight - previewExtraPadBottom) - clientH);
    return { bands, curTop, baseMaxScroll };
  }

  function computePreviewSnapBeforeBand(bands, idx) {
    if (!bands || bands.length === 0) return 0;
    if (idx <= 0) {
      return bands[0].visTop <= 24 ? 0 : Math.max(0, Math.floor(bands[0].visTop - 10));
    }
    if (idx >= bands.length) {
      return Math.max(0, Math.ceil(bands[bands.length - 1].visBottom) + 2);
    }
    const prevBottom = bands[idx - 1].visBottom;
    const nextTop = bands[idx].visTop;
    const gap = nextTop - prevBottom;

    if (gap >= 12) {
      return Math.max(0, Math.max(Math.ceil(prevBottom) + 2, Math.floor(nextTop - 10)));
    }
    if (gap >= 3) {
      return Math.max(0, Math.ceil(prevBottom + gap * 0.45));
    }
    return Math.max(0, Math.floor(nextTop));
  }

  function alignPreviewTop(opts = null) {
    if (!chatPreviewFeed || !isPreviewOpen() || previewTouching || previewEditingMsgId || hasActiveCollapseAnim(chatPreviewFeed)) return;
    if (previewFeedSearch && previewFeedSearch.open) return;
    const animate = Boolean(opts && opts.animate);
    const preferDown = Boolean(opts && opts.preferDown);

    const curMax = Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight);
    const curTopNow = chatPreviewFeed.scrollTop;

    // Never fight active iOS rubber-band overscroll; retry once settled
    if (curTopNow < -0.5 || curTopNow > curMax + 1) {
      schedulePreviewSnap(140);
      return;
    }

    const data = collectPreviewTopBands();
    if (!data || !data.bands || data.bands.length === 0) return;

    const { bands, curTop, baseMaxScroll } = data;
    if (!preferDown && curTop <= 1) {
      if (previewExtraPadBottom > 0 && baseMaxScroll > 24) {
        setPreviewExtraPadBottom(0);
      }
      return;
    }

    // Find first band whose visual bottom extends below the top edge of the preview feed
    let firstIdx = -1;
    for (let i = 0; i < bands.length; i++) {
      if (bands[i].visBottom > curTop + 0.5) {
        firstIdx = i;
        break;
      }
    }
    if (firstIdx === -1) return;

    const b = bands[firstIdx];
    const prevGrazing = firstIdx > 0 && bands[firstIdx - 1].visBottom > curTop - 0.5;
    const isClipped = b.visTop < curTop + 0.5;

    if (!isClipped && !prevGrazing) {
      if (previewExtraPadBottom > 0 && curTop < baseMaxScroll - 24) {
        setPreviewExtraPadBottom(0);
      }
      return;
    }

    let planTargetY = null;
    let planExtraPad = 0;

    if (!isClipped && prevGrazing) {
      planTargetY = computePreviewSnapBeforeBand(bands, firstIdx);
      const needed = Math.max(0, Math.ceil(planTargetY - baseMaxScroll));
      planExtraPad = needed <= 56 ? needed : 0;
      if (needed > 56) planTargetY = baseMaxScroll;
    } else {
      // Do not force huge jumps over tall images/videos
      if (b.isAtomic && (b.visBottom - b.visTop) > 64 && (b.visBottom - curTop) > 52) {
        return;
      }

      const upSnap = computePreviewSnapBeforeBand(bands, firstIdx);
      const downSnap = firstIdx + 1 < bands.length
        ? computePreviewSnapBeforeBand(bands, firstIdx + 1)
        : null;

      if (preferDown) {
        if (downSnap !== null) {
          const needed = Math.max(0, Math.ceil(downSnap - baseMaxScroll));
          if (needed <= 56) {
            planTargetY = downSnap;
            planExtraPad = needed;
          }
        }
        if (planTargetY === null && (curTop - upSnap) <= 36) {
          planTargetY = upSnap;
          planExtraPad = 0;
        }
      } else {
        const visibleH = b.visBottom - curTop;
        const totalH = Math.max(1, b.visBottom - b.visTop);
        const goDown = (visibleH / totalH) < 0.52;

        if (goDown && downSnap !== null) {
          const needed = Math.max(0, Math.ceil(downSnap - baseMaxScroll));
          if (needed <= 56) {
            planTargetY = downSnap;
            planExtraPad = needed;
          } else {
            planTargetY = Math.min(upSnap, baseMaxScroll);
            planExtraPad = 0;
          }
        } else {
          const needed = Math.max(0, Math.ceil(upSnap - baseMaxScroll));
          planExtraPad = needed <= 56 ? needed : 0;
          planTargetY = Math.min(upSnap, baseMaxScroll + planExtraPad);
        }
      }
    }

    if (planTargetY === null) return;

    if (planExtraPad > 0) {
      setPreviewExtraPadBottom(planExtraPad);
    } else if (previewExtraPadBottom > 0 && planTargetY <= baseMaxScroll - 2) {
      setPreviewExtraPadBottom(0);
    }

    const nextMax = Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight);
    const destY = Math.max(0, Math.min(Math.round(planTargetY), nextMax));
    const startY = chatPreviewFeed.scrollTop;
    if (Math.abs(destY - startY) < 0.75) return;

    if (previewSnapRaf) {
      cancelAnimationFrame(previewSnapRaf);
      previewSnapRaf = null;
    }

    if (!animate) {
      previewSnapAnimating = true;
      previewSnapSettleGuardUntil = Date.now() + 90;
      chatPreviewFeed.scrollTop = destY;
      previewSnapAnimating = false;
      savePreviewScrollSnapshot();
      return;
    }

    const duration = Math.round(Math.max(110, Math.min(180, 100 + Math.abs(destY - startY) * 1.4)));
    let startTime = null;
    previewSnapAnimating = true;

    const step = (now) => {
      if (!previewSnapAnimating || previewTouching || !isPreviewOpen()) {
        previewSnapRaf = null;
        previewSnapAnimating = false;
        return;
      }
      if (startTime === null) startTime = now;
      const t = duration > 0 ? Math.min(1, (now - startTime) / duration) : 1;
      const eased = 1 - Math.pow(1 - t, 3);
      chatPreviewFeed.scrollTop = startY + (destY - startY) * eased;
      if (t < 1) {
        previewSnapRaf = requestAnimationFrame(step);
      } else {
        chatPreviewFeed.scrollTop = destY;
        previewSnapRaf = null;
        previewSnapAnimating = false;
        previewSnapSettleGuardUntil = Date.now() + 90;
        savePreviewScrollSnapshot();
      }
    };

    previewSnapRaf = requestAnimationFrame(step);
  }

  function schedulePreviewSnap(delayMs = 140) {
    if (previewSnapTimer) {
      clearTimeout(previewSnapTimer);
      previewSnapTimer = null;
    }
    if (!isPreviewOpen() || previewTouching || previewEditingMsgId || hasActiveCollapseAnim(chatPreviewFeed)) return;
    previewSnapTimer = setTimeout(() => {
      previewSnapTimer = null;
      if (!isPreviewOpen() || previewTouching || previewSnapAnimating || previewEditingMsgId || hasActiveCollapseAnim(chatPreviewFeed)) return;
      alignPreviewTop({ animate: true, preferDown: false });
    }, delayMs);
  }

  function findChatForPreview(chatId) {
    if (!chatId || !Array.isArray(state.chats)) return null;
    return state.chats.find((c) => c && c.id === chatId) || null;
  }

  function startMainNoteEdit(msg) {
    if (state.micState !== 'idle' || !msg || !msg.id) return false;
    if (APP.ui) APP.ui.closePopover();
    state.editingMsgId = msg.id;
    state.editingMsgDraft = msg.text || '';
    renderFeed(false);
    return true;
  }

  function submitMainNoteEdit(chat, msgId) {
    if (state.micState !== 'idle' || !chat || !Array.isArray(chat.messages)) return false;
    const msg = chat.messages.find((m) => m && m.id === msgId);
    if (!msg) return false;
    const raw = typeof state.editingMsgDraft === 'string' ? state.editingMsgDraft : '';
    const nextText = raw.trim();
    if (!nextText) {
      showToast('Note cannot be empty');
      return false;
    }

    const changed = nextText !== (msg.text || '');
    state.editingMsgId = null;
    state.editingMsgDraft = '';
    if (document.activeElement && chatFeed && chatFeed.contains(document.activeElement)) {
      try { document.activeElement.blur(); } catch (_) {}
    }

    if (changed) {
      msg.text = nextText;
      chat.updatedAt = Date.now();
      persistChat(chat);
    }

    renderFeed(false);
    if (isPreviewOpen() && previewChatId === chat.id) {
      renderPreviewMessages(chat, { preserveScroll: true });
    }
    if (changed) {
      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      showToast('Note updated');
    }
    if (APP.ui && typeof APP.ui.syncViewport === 'function') {
      APP.ui.syncViewport();
    }
    return true;
  }

  function clearPreviewNoteEditState() {
    previewEditingMsgId = null;
    previewEditingDraft = '';
    if (chatPreviewPanel) {
      chatPreviewPanel.classList.remove('is-inline-editing');
    }
  }

  function startPreviewNoteEdit(msg) {
    if (state.micState !== 'idle' || !isPreviewOpen() || !previewChatId || !msg || !msg.id) return false;
    const chat = findChatForPreview(previewChatId);
    if (!chat) return false;
    blurPreviewInput();
    cancelPreviewSnap();
    previewEditingMsgId = msg.id;
    previewEditingDraft = msg.text || '';
    if (chatPreviewPanel) {
      chatPreviewPanel.classList.add('is-inline-editing');
    }
    renderPreviewMessages(chat, { preserveScroll: true });
    return true;
  }

  function cancelPreviewNoteEdit() {
    if (!previewEditingMsgId) return false;
    clearPreviewNoteEditState();
    blurPreviewInput();
    const chat = previewChatId ? findChatForPreview(previewChatId) : null;
    if (chat && isPreviewOpen()) {
      renderPreviewMessages(chat, { preserveScroll: true });
    }
    if (APP.ui && typeof APP.ui.syncViewport === 'function') {
      APP.ui.syncViewport();
    }
    return true;
  }

  function submitPreviewNoteEdit(msgId) {
    if (state.micState !== 'idle' || !isPreviewOpen() || !previewChatId) return false;
    const chat = findChatForPreview(previewChatId);
    if (!chat || !Array.isArray(chat.messages)) return false;
    const msg = chat.messages.find((m) => m && m.id === msgId);
    if (!msg) return false;

    const raw = typeof previewEditingDraft === 'string' ? previewEditingDraft : '';
    const nextText = raw.trim();
    if (!nextText) {
      showToast('Note cannot be empty');
      return false;
    }

    const changed = nextText !== (msg.text || '');
    clearPreviewNoteEditState();
    blurPreviewInput();

    if (changed) {
      msg.text = nextText;
      chat.updatedAt = Date.now();
      persistChat(chat);
    }

    renderPreviewMessages(chat, { preserveScroll: true });
    if (changed) {
      if (chat.id === state.activeChatId) {
        renderFeed(false);
      }
      if (APP.history && typeof APP.history.renderChatList === 'function') {
        APP.history.renderChatList();
      }
      showToast('Note updated');
    }
    if (APP.ui && typeof APP.ui.syncViewport === 'function') {
      APP.ui.syncViewport();
    }
    return true;
  }

  async function requestDeletePreviewMessage(msg, msgIdx) {
    if (state.micState !== 'idle' || !isPreviewOpen() || !previewChatId) return;
    const targetChatId = previewChatId;
    const isNote = isNoteMessage(msg);
    blurPreviewInput();

    let confirmed = true;
    if (APP.modal && typeof APP.modal.openConfirm === 'function') {
      confirmed = await APP.modal.openConfirm({
        title: isNote ? 'Delete note?' : 'Delete message?',
        message: isNote ? 'Delete this note from the chat?' : 'Delete this message from the chat?',
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
        danger: true
      });
    } else if (APP.ui && typeof APP.ui.confirm === 'function') {
      confirmed = await new Promise((resolve) => {
        APP.ui.confirm({
          title: isNote ? 'Delete note?' : 'Delete message?',
          confirmLabel: 'Delete',
          cancelLabel: 'Cancel',
          danger: true,
          onConfirm: () => resolve(true)
        });
      });
    }

    if (!confirmed || !isPreviewOpen() || previewChatId !== targetChatId) return;
    const chat = findChatForPreview(targetChatId);
    if (!chat || !Array.isArray(chat.messages)) return;

    let removedMsg = null;
    if (msg && msg.id) {
      const idx = chat.messages.findIndex((m) => m && m.id === msg.id);
      if (idx !== -1) {
        removedMsg = chat.messages.splice(idx, 1)[0];
      }
    }
    if (!removedMsg && msg) {
      const refIdx = chat.messages.indexOf(msg);
      if (refIdx !== -1) {
        removedMsg = chat.messages.splice(refIdx, 1)[0];
      }
    }
    if (!removedMsg && typeof msgIdx === 'number' && msgIdx >= 0 && msgIdx < chat.messages.length) {
      removedMsg = chat.messages.splice(msgIdx, 1)[0];
    }

    if (!removedMsg) return;

    const removedId = removedMsg.id;
    if (removedId && previewEditingMsgId === removedId) {
      clearPreviewNoteEditState();
    }
    if (state.activeChatId === chat.id && removedId) {
      if (state.openInfoMsgId === removedId && APP.ui) {
        APP.ui.closePopover();
      }
      if (state.editingMsgId === removedId) {
        state.editingMsgId = null;
        state.editingMsgDraft = '';
      }
      if (state.generatingMsgId === removedId && APP.chat) {
        state.generatingMsgId = null;
        state.generatingChatId = null;
        APP.chat.cancelStreamHandle();
        if (APP.ui) APP.ui.syncSendButton();
      }
      if (state.ttsPlayingMsgId === removedId && APP.tts) {
        APP.tts.stop();
      }
    }

    const hadMedia = Boolean(
      (Array.isArray(removedMsg.attachments) && removedMsg.attachments.some((a) => a && a.mediaId)) ||
      (Array.isArray(removedMsg.images) && removedMsg.images.some((im) => im && im.mediaId))
    );
    if (removedMsg.isGreeting) {
      chat.meta = Object.assign({}, chat.meta, { greetingCleared: true });
    }
    chat.updatedAt = Date.now();
    persistChat(chat);
    if (hadMedia && APP.media && typeof APP.media.gcUnused === 'function') {
      APP.media.gcUnused();
    }

    renderPreviewMessages(chat, { preserveScroll: true });
    if (isPreviewOpen() && !previewTouching) {
      alignPreviewTop({ animate: false, preferDown: false });
    }
    if (chat.id === state.activeChatId) {
      renderFeed(false);
    }
    if (APP.history && typeof APP.history.renderChatList === 'function') {
      APP.history.renderChatList();
    }
  }

  function submitPreviewNote() {
    if (state.micState !== 'idle' || !isPreviewOpen() || !previewChatId || !chatPreviewInput) return;
    const chat = findChatForPreview(previewChatId);
    if (!chat) return;

    const text = chatPreviewInput.value.trim();
    if (!text) return;

    if (previewEditingMsgId) {
      clearPreviewNoteEditState();
    }

    if (!Array.isArray(chat.messages)) {
      chat.messages = [];
    }

    const nowMs = Date.now();
    const ts = typeof formatCompactTimestamp === 'function'
      ? formatCompactTimestamp(new Date(nowMs))
      : '';

    chat.messages.push({
      id: `u-${nowMs}-${Math.floor(Math.random() * 1000)}`,
      role: 'user',
      kind: 'note',
      text,
      timestamp: ts,
      createdAt: nowMs,
      collapsed: false
    });
    chat.updatedAt = nowMs;
    persistChat(chat);

    resetPreviewInput();
    previewSavedScroll = null;
    renderPreviewMessages(chat, { preserveScroll: false, scrollToBottom: true });
    savePreviewScrollSnapshot();

    if (chat.id === state.activeChatId) {
      renderFeed(false);
    }
    if (APP.history && typeof APP.history.renderChatList === 'function') {
      APP.history.renderChatList();
    }
    if (APP.ui && typeof APP.ui.syncViewport === 'function') {
      APP.ui.syncViewport();
    }
  }

  function renderPreviewMessages(chat, opts = null) {
    if (!chatPreviewFeed || !chat) return;
    const preserveScroll = typeof opts === 'boolean' ? opts : Boolean(opts && opts.preserveScroll);
    const forceScrollBottom = Boolean(opts && typeof opts === 'object' && opts.scrollToBottom);
    const keepAnchor = opts && typeof opts === 'object' && opts.keepAnchor ? opts.keepAnchor : null;
    const fallbackScrollTop = (opts && typeof opts === 'object' && typeof opts.fallbackScrollTop === 'number')
      ? opts.fallbackScrollTop
      : null;
    const restoreAtBottom = Boolean(opts && typeof opts === 'object' && opts.restoreAtBottom);

    cancelPreviewSnap();
    cancelAllCollapseAnims(chatPreviewFeed);

    if (chatPreviewTitle) {
      const title = (chat.title || '').trim();
      chatPreviewTitle.textContent = title || 'New Chat';
    }

    const prevScrollTop = preserveScroll
      ? (fallbackScrollTop !== null ? fallbackScrollTop : chatPreviewFeed.scrollTop)
      : 0;
    const msgs = Array.isArray(chat.messages) ? chat.messages : [];
    const unloadedPreviewCount = typeof getChatUnloadedCount === 'function' ? getChatUnloadedCount(chat) : 0;

    if (!preserveScroll) {
      resetPreviewBottomPad();
    }

    if (msgs.length === 0 && unloadedPreviewCount === 0) {
      resetPreviewBottomPad();
      chatPreviewFeed.textContent = '';
      const empty = document.createElement('div');
      empty.className = 'chat-preview-empty';
      empty.textContent = 'No messages or notes yet';
      chatPreviewFeed.appendChild(empty);
      chatPreviewFeed.scrollTop = 0;
      return;
    }

    const frag = document.createDocumentFragment();
    if (unloadedPreviewCount > 0) {
      const pBanner = document.createElement('button');
      pBanner.type = 'button';
      pBanner.className = `archive-load-banner${previewArchiveLoading ? ' is-loading' : ''}`;
      pBanner.textContent = previewArchiveLoading
        ? 'Loading earlier messages…'
        : `Load earlier messages (${unloadedPreviewCount})`;
      pBanner.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.micState !== 'idle') return;
        loadMoreArchiveForPreview();
      });
      frag.appendChild(pBanner);
    }
    let pendingPreviewEditTa = null;
    let pendingPreviewEditAutoGrow = null;
    let pendingPreviewEditCard = null;

    msgs.forEach((msg, msgIdx) => {
      if (!msg) return;
      const block = document.createElement('article');
      block.className = 'msg-block';
      block.dataset.previewMsgId = msg.id || '';

      const isNote = isNoteMessage(msg);
      const isMasterMsg = Boolean(msg && msg.kind === 'master');
      const isEditingPreviewNote = Boolean(isNote && previewEditingMsgId && previewEditingMsgId === msg.id);

      if (msg.role === 'user') {
        const card = document.createElement('div');
        card.className = isNote
          ? `msg-note-card${isEditingPreviewNote ? ' is-editing' : (msg.collapsed ? ' collapsed' : '')}`
          : `msg-user-card${msg.collapsed ? ' collapsed' : ''}`;

        if (isEditingPreviewNote) {
          const noteLbl = document.createElement('span');
          noteLbl.className = 'msg-note-label';
          noteLbl.setAttribute('aria-hidden', 'true');
          noteLbl.textContent = 'Note';
          card.appendChild(noteLbl);

          const editTa = document.createElement('textarea');
          editTa.className = 'msg-note-edit-ta';
          editTa.value = previewEditingDraft;
          editTa.rows = 2;
          editTa.setAttribute('aria-label', 'Edit note');

          editTa._userInteracted = false;
          let lastDraftLen = editTa.value.length;

          const markInteracted = () => {
            editTa._userInteracted = true;
          };
          editTa.addEventListener('pointerdown', markInteracted, { passive: true });
          editTa.addEventListener('touchstart', markInteracted, { passive: true });

          const autoGrowNoteTa = () => {
            const maxH = parseFloat(editTa.style.maxHeight) || 220;
            const prevH = editTa.offsetHeight;
            const curLen = editTa.value.length;
            const shrinking = curLen < lastDraftLen;
            lastDraftLen = curLen;

            if (!shrinking && prevH >= maxH - 1 && editTa.scrollHeight > maxH + 1) {
              return false;
            }
            const prevScroll = editTa._userInteracted ? editTa.scrollTop : 0;
            editTa.style.height = 'auto';
            const nextH = Math.max(72, Math.min(editTa.scrollHeight, maxH));
            editTa.style.height = `${nextH}px`;
            editTa.scrollTop = prevScroll;
            return Math.abs(nextH - prevH) >= 1;
          };

          editTa.addEventListener('input', () => {
            editTa._userInteracted = true;
            previewEditingDraft = editTa.value;
            const grew = autoGrowNoteTa();
            if (grew && APP.ui && typeof APP.ui.syncViewport === 'function') {
              APP.ui.syncViewport();
            }
          });

          editTa.addEventListener('keydown', (e) => {
            editTa._userInteracted = true;
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              cancelPreviewNoteEdit();
            } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submitPreviewNoteEdit(msg.id);
            }
          });

          const btnBar = document.createElement('div');
          btnBar.className = 'msg-note-edit-actions';

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'msg-note-edit-btn is-cancel';
          cancelBtn.textContent = 'Cancel';
          cancelBtn.addEventListener('pointerdown', (e) => e.preventDefault());
          cancelBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            cancelPreviewNoteEdit();
          });

          const saveBtn = document.createElement('button');
          saveBtn.type = 'button';
          saveBtn.className = 'msg-note-edit-btn is-save';
          saveBtn.textContent = 'Save';
          saveBtn.addEventListener('pointerdown', (e) => e.preventDefault());
          saveBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            submitPreviewNoteEdit(msg.id);
          });

          btnBar.appendChild(cancelBtn);
          btnBar.appendChild(saveBtn);
          card.appendChild(editTa);
          card.appendChild(btnBar);
          block.appendChild(card);

          pendingPreviewEditTa = editTa;
          pendingPreviewEditAutoGrow = autoGrowNoteTa;
          pendingPreviewEditCard = card;
        } else {
          const hasAtts = Array.isArray(msg.attachments) && msg.attachments.length > 0;
          const hasText = Boolean(msg.text && msg.text.trim());
          const userCollapsible = document.createElement('div');
          userCollapsible.className = `msg-collapsible user-collapsible${msg.collapsed ? ' is-collapsed' : ''}`;

          if (isNote && (hasAtts || hasText)) {
            const noteLbl = document.createElement('span');
            noteLbl.className = 'msg-note-label';
            noteLbl.setAttribute('aria-hidden', 'true');
            noteLbl.textContent = 'Note';
            card.appendChild(noteLbl);
          }

          if (hasAtts) {
            const attRow = document.createElement('div');
            attRow.className = `msg-attachments-row${!hasText ? ' only-attachments' : ''}`;
            msg.attachments.forEach((att) => {
              const node = buildAttachmentElement(att);
              if (node) attRow.appendChild(node);
            });
            if (attRow.childElementCount > 0) {
              userCollapsible.appendChild(attRow);
            }
          }

          if (hasText) {
            const textEl = document.createElement('div');
            textEl.className = 'msg-body';
            textEl.textContent = msg.text;
            userCollapsible.appendChild(textEl);
          }

          if (userCollapsible.childElementCount > 0) {
            card.appendChild(userCollapsible);
          }

          if (card.childElementCount > 0) {
            let cardTap = null;
            const hasActiveTextSelection = () => {
              try {
                const sel = window.getSelection ? window.getSelection() : null;
                return Boolean(sel && !sel.isCollapsed && String(sel).trim().length > 0);
              } catch (_) {
                return false;
              }
            };

            card.addEventListener('pointerdown', (e) => {
              if (state.micState !== 'idle' || previewEditingMsgId === msg.id) {
                cardTap = null;
                return;
              }
              if (e.pointerType === 'mouse' && e.button !== 0) {
                cardTap = null;
                return;
              }
              cardTap = {
                id: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                ts: Date.now(),
                moved: false,
                hadSelection: hasActiveTextSelection()
              };
            }, { passive: true });

            card.addEventListener('pointermove', (e) => {
              if (!cardTap || e.pointerId !== cardTap.id) return;
              if (Math.hypot(e.clientX - cardTap.x, e.clientY - cardTap.y) > 10) {
                cardTap.moved = true;
              }
            }, { passive: true });

            card.addEventListener('pointercancel', () => {
              if (cardTap) cardTap.moved = true;
            }, { passive: true });

            card.addEventListener('click', (e) => {
              if (state.micState !== 'idle' || previewEditingMsgId === msg.id) return;
              const tap = cardTap;
              cardTap = null;

              if (msg.collapsed) {
                e.preventDefault();
                e.stopPropagation();
                toggleMessageCollapse(block, msg, chat, false, { feedEl: chatPreviewFeed, isPreview: true });
                return;
              }

              if (
                e.target &&
                e.target.closest &&
                e.target.closest('a, button, audio, video, input, textarea, [data-lightbox-src], [data-lightbox-media-id], .msg-att-chip.is-clickable')
              ) {
                return;
              }

              if (tap && (tap.moved || tap.hadSelection || (Date.now() - tap.ts) > 340)) {
                return;
              }
              if (hasActiveTextSelection()) return;

              const snap = computeCollapsedMetrics(userCollapsible);
              if (!snap.willOverflow) return;

              e.stopPropagation();
              toggleMessageCollapse(block, msg, chat, true, { feedEl: chatPreviewFeed, isPreview: true });
            });

            block.appendChild(card);
          }
        }
      } else {
        if (msg.liveThinking) {
          const liveRow = document.createElement('div');
          liveRow.className = 'live-thinking-row';
          liveRow.innerHTML = `
            ${THINKING_SPINNER_HTML}
            <span class="live-thinking-text">${escapeHtml(msg.liveThinking)}</span>
          `;
          block.appendChild(liveRow);
        } else {
          const aiCollapsible = document.createElement('div');
          aiCollapsible.className = `msg-collapsible ai-collapsible${msg.collapsed ? ' is-collapsed' : ''}`;
          if (isMasterMsg) {
            const masterAiBadge = document.createElement('span');
            masterAiBadge.className = 'msg-master-badge';
            masterAiBadge.setAttribute('aria-hidden', 'true');
            masterAiBadge.textContent = 'Master';
            aiCollapsible.appendChild(masterAiBadge);
          }

          const displayPlain = msg.isError ? (msg.plainText || '') : resolveAssistantDisplayText(msg.plainText || '', Boolean(msg.streaming));
          const useDialogueDisplay = !msg.isError && isDialogueOnlyDisplay();
          if (displayPlain || (!useDialogueDisplay && msg.html) || msg.streaming || (msg.isError && msg.html)) {
            const aiContent = document.createElement('div');
            aiContent.className = 'msg-body ai-content';
            if (msg.isError && msg.html) {
              aiContent.innerHTML = msg.html;
            } else if (msg.streaming) {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, true, msg.id);
            } else if (displayPlain && (useDialogueDisplay || String(msg.id || '').startsWith('a-') || !msg.html)) {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, false, msg.id);
            } else if (!useDialogueDisplay && msg.html) {
              aiContent.innerHTML = msg.html;
            } else {
              aiContent.innerHTML = renderMarkdownToHtml(displayPlain, false, msg.id);
            }
            aiCollapsible.appendChild(aiContent);
          }

          if (Array.isArray(msg.images) && msg.images.length > 0) {
            const imgGrid = document.createElement('div');
            imgGrid.className = 'ai-images-grid';
            msg.images.forEach((im) => {
              const node = buildAiImageElement(im);
              if (node) imgGrid.appendChild(node);
            });
            if (imgGrid.childElementCount > 0) {
              aiCollapsible.appendChild(imgGrid);
            }
          }

          if (Array.isArray(msg.citations) && msg.citations.length > 0) {
            const citRow = document.createElement('div');
            citRow.className = 'ai-citations-row';
            msg.citations.forEach((c) => {
              if (!c || !c.url || !/^https?:\/\//i.test(c.url)) return;
              const a = document.createElement('a');
              a.className = 'ai-citation-chip';
              a.href = c.url;
              a.target = '_blank';
              a.rel = 'noopener noreferrer';
              let label = c.title || '';
              if (!label) {
                try { label = new URL(c.url).hostname.replace(/^www\./, ''); } catch (_) { label = c.url; }
              }
              a.innerHTML = `<span>${escapeHtml(label)}</span><span style="opacity:0.65;flex-shrink:0;">↗</span>`;
              citRow.appendChild(a);
            });
            if (citRow.childElementCount > 0) {
              aiCollapsible.appendChild(citRow);
            }
          }

          if (aiCollapsible.childElementCount > 0) {
            aiCollapsible.addEventListener('click', (e) => {
              if (!msg.collapsed || state.micState !== 'idle') return;
              e.preventDefault();
              e.stopPropagation();
              toggleMessageCollapse(block, msg, chat, false, { feedEl: chatPreviewFeed, isPreview: true });
            });
            block.appendChild(aiCollapsible);
          }
        }
      }

      if (block.childElementCount > 0) {
        const footer = document.createElement('div');
        footer.className = 'preview-msg-footer';

        const actions = document.createElement('div');
        actions.className = 'preview-msg-actions';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'preview-msg-icon-btn';
        copyBtn.setAttribute('aria-label', 'Copy');
        copyBtn.innerHTML = ICONS.copy;
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle') return;
          let raw = msg.role === 'user' ? (msg.text || '') : (msg.plainText || '');
          if (msg.role === 'assistant') {
            raw = stripTtsTagsOutsideCode(resolveAssistantDisplayText(raw, false), false);
          }
          copyWithTrack(raw);
          copyBtn.innerHTML = ICONS.check;
          copyBtn.classList.add('active');
          setTimeout(() => {
            if (copyBtn.isConnected) {
              copyBtn.innerHTML = ICONS.copy;
              copyBtn.classList.remove('active');
            }
          }, 1100);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'preview-msg-icon-btn';
        delBtn.setAttribute('aria-label', 'Delete');
        delBtn.innerHTML = ICONS.trash;
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          requestDeletePreviewMessage(msg, msgIdx);
        });

        const foldBtn = document.createElement('button');
        foldBtn.type = 'button';
        foldBtn.className = `preview-msg-icon-btn collapse-btn${msg.collapsed ? '' : ' is-expanded'}`;
        foldBtn.setAttribute('aria-label', msg.collapsed ? 'Expand' : 'Collapse');
        foldBtn.innerHTML = ICONS.chevron;
        foldBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.micState !== 'idle' || isEditingPreviewNote) return;
          toggleMessageCollapse(block, msg, chat, !msg.collapsed, { feedEl: chatPreviewFeed, isPreview: true });
        });

        if (isNote) {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = `preview-msg-icon-btn${isEditingPreviewNote ? ' active' : ''}`;
          editBtn.setAttribute('aria-label', 'Edit note');
          editBtn.innerHTML = ICONS.editPencil;
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isEditingPreviewNote) cancelPreviewNoteEdit();
            else startPreviewNoteEdit(msg);
          });
          actions.appendChild(editBtn);
        }

        actions.appendChild(copyBtn);
        actions.appendChild(delBtn);
        actions.appendChild(foldBtn);
        footer.appendChild(actions);
        block.appendChild(footer);

        frag.appendChild(block);
      }
    });

    chatPreviewFeed.textContent = '';
    chatPreviewFeed.appendChild(frag);
    observeLazyImagesInContainer(chatPreviewFeed, true);
    resyncCollapsedSnapsIn(chatPreviewFeed);
    if (previewFeedSearch && previewFeedSearch.open && previewFeedSearch.query) {
      previewFeedSearch.refreshAfterRender();
    }

    const maxScroll = Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight);
    if (keepAnchor && restoreAnchorScroll(chatPreviewFeed, 'data-preview-msg-id', keepAnchor)) {
      previewSnapSettleGuardUntil = Date.now() + 180;
    } else if (forceScrollBottom) {
      chatPreviewFeed.scrollTop = maxScroll;
    } else if (preserveScroll) {
      chatPreviewFeed.scrollTop = restoreAtBottom
        ? maxScroll
        : Math.max(0, Math.min(prevScrollTop, maxScroll));
    } else {
      const isOpeningAssistantPost =
        unloadedPreviewCount === 0 &&
        msgs.length === 1 &&
        msgs[0] &&
        msgs[0].role === 'assistant' &&
        !msgs[0].streaming &&
        !msgs[0].liveThinking;
      chatPreviewFeed.scrollTop = isOpeningAssistantPost ? 0 : maxScroll;
    }

    if (pendingPreviewEditTa && pendingPreviewEditTa.isConnected) {
      if (pendingPreviewEditAutoGrow) pendingPreviewEditAutoGrow();
      try { pendingPreviewEditTa.focus({ preventScroll: true }); } catch (_) { pendingPreviewEditTa.focus(); }
      const overflows = pendingPreviewEditTa.scrollHeight > pendingPreviewEditTa.clientHeight + 2;
      const caretPos = overflows ? 0 : pendingPreviewEditTa.value.length;
      try { pendingPreviewEditTa.setSelectionRange(caretPos, caretPos); } catch (_) {}
      pendingPreviewEditTa.scrollTop = 0;

      if (pendingPreviewEditCard) {
        const feedRect = chatPreviewFeed.getBoundingClientRect();
        const cardRect = pendingPreviewEditCard.getBoundingClientRect();
        if (cardRect.bottom > feedRect.bottom - 8) {
          chatPreviewFeed.scrollTop += Math.ceil(cardRect.bottom - feedRect.bottom + 12);
        } else if (cardRect.top < feedRect.top + 8) {
          chatPreviewFeed.scrollTop -= Math.ceil(feedRect.top - cardRect.top + 12);
        }
      }
      if (APP.ui && typeof APP.ui.syncViewport === 'function') {
        APP.ui.syncViewport();
      }
    }
  }

  function closePreview(opts = null) {
    const force = Boolean(opts && typeof opts === 'object' && opts.force);
    if (!force && Date.now() < previewCloseGuardUntil) return;
    previewCloseGuardUntil = 0;
    const prevId = previewChatId;
    const wasOpen = Boolean(prevId || (chatPreviewPanel && chatPreviewPanel.classList.contains('open')));
    if (previewFeedSearch && previewFeedSearch.open) {
      previewFeedSearch.close({ silent: true });
    }
    clearPreviewNoteEditState();
    blurPreviewInput();
    previewChatId = null;
    previewSavedScroll = null;
    if (prevId && prevId !== state.activeChatId && typeof trimChatToTail === 'function') {
      const prevChat = findChatForPreview(prevId);
      if (prevChat) trimChatToTail(prevChat);
    }
    previewTouching = false;
    cancelPreviewSnap();
    cancelAllCollapseAnims(chatPreviewFeed);
    if (chatPreviewFeed) unloadMediaInContainer(chatPreviewFeed, true);
    resetPreviewBottomPad();
    resetPreviewInput();

    if (chatPreviewBackdrop) {
      chatPreviewBackdrop.classList.remove('visible');
      chatPreviewBackdrop.setAttribute('aria-hidden', 'true');
    }
    if (chatPreviewPanel) {
      chatPreviewPanel.classList.remove('open', 'is-kb-open');
      chatPreviewPanel.style.top = '';
      chatPreviewPanel.style.bottom = '';
      chatPreviewPanel.style.height = '';
      chatPreviewPanel.style.maxHeight = '';
      chatPreviewPanel.style.transform = '';
      chatPreviewPanel.style.zIndex = '';
      chatPreviewPanel.setAttribute('aria-hidden', 'true');
    }
    if (wasOpen && bus && typeof bus.emit === 'function') {
      bus.emit('preview:changed', { open: false, chatId: null });
    }
  }

  function openPreview(chatId, opts = null) {
    const chat = findChatForPreview(chatId);
    if (!chat || !chatPreviewPanel || !chatPreviewFeed) {
      closePreview({ force: true });
      return false;
    }

    const isSameChat = previewChatId === chat.id;
    const preserveScroll = Boolean(opts && opts.preserveScroll && isSameChat);
    previewChatId = chat.id;
    previewTouching = false;

    if (!isSameChat) {
      previewSavedScroll = null;
      if (previewFeedSearch && previewFeedSearch.open) {
        previewFeedSearch.close({ silent: true });
      }
      clearPreviewNoteEditState();
      blurPreviewInput();
      resetPreviewInput();
    } else {
      updatePreviewComposerLayout();
      syncPreviewComposerUI();
    }
    probeClipboardSilently();

    renderPreviewMessages(chat, { preserveScroll });

    if (chatPreviewBackdrop) {
      chatPreviewBackdrop.classList.add('visible');
      chatPreviewBackdrop.setAttribute('aria-hidden', 'false');
    }
    chatPreviewPanel.classList.add('open');
    chatPreviewPanel.setAttribute('aria-hidden', 'false');

    const msgs = Array.isArray(chat.messages) ? chat.messages : [];
    const isOpeningAssistantPost =
      msgs.length === 1 &&
      msgs[0] &&
      msgs[0].role === 'assistant' &&
      !msgs[0].streaming &&
      !msgs[0].liveThinking;
    const preferDown = !preserveScroll && !isOpeningAssistantPost;

    resyncCollapsedSnapsIn(chatPreviewFeed);
    alignPreviewTop({ animate: false, preferDown });
    savePreviewScrollSnapshot();
    previewOpenAlignRaf = requestAnimationFrame(() => {
      previewOpenAlignRaf = null;
      if (isPreviewOpen()) {
        resyncCollapsedSnapsIn(chatPreviewFeed);
        if (!previewTouching) {
          alignPreviewTop({ animate: false, preferDown });
        }
        savePreviewScrollSnapshot();
      }
    });

    if (bus && typeof bus.emit === 'function') {
      bus.emit('preview:changed', { open: true, chatId: chat.id });
    }
    return true;
  }

  function openPreviewedChat() {
    if (state.micState !== 'idle' || !previewChatId) return false;
    clearPreviewNoteEditState();
    blurPreviewInput();
    const targetId = previewChatId;
    if (targetId === state.activeChatId) {
      closePreview({ force: true });
      if (APP.history && typeof APP.history.close === 'function') {
        APP.history.close();
      }
      return true;
    }
    if (APP.history && typeof APP.history.activateChat === 'function') {
      previewCloseGuardUntil = 0;
      const ok = APP.history.activateChat(targetId);
      if (ok && typeof APP.history.close === 'function') {
        APP.history.close();
      }
      return ok;
    }
    closePreview({ force: true });
    const targetChat = findChatForPreview(targetId);
    if (!targetChat) return false;
    state.activeChatId = targetChat.id;
    if (core && core.saveNavState) core.saveNavState();
    renderFeed(false, { restoreScroll: true });
    if (APP.history && typeof APP.history.renderChatList === 'function') APP.history.renderChatList();
    if (APP.history && typeof APP.history.close === 'function') APP.history.close();
    return true;
  }

  function refreshPreview() {
    if (!previewChatId) return;
    const chat = findChatForPreview(previewChatId);
    if (!chat) {
      closePreview({ force: true });
      return;
    }
    const saved = previewSavedScroll && previewSavedScroll.chatId === chat.id ? previewSavedScroll : null;
    const liveSnap = (!saved && chatPreviewFeed && chatPreviewFeed.clientHeight > 0 && chatPreviewFeed.querySelector('.msg-block[data-preview-msg-id]'))
      ? {
          chatId: chat.id,
          scrollTop: Math.max(0, Math.round(chatPreviewFeed.scrollTop)),
          anchor: captureFirstVisibleAnchor(chatPreviewFeed, 'data-preview-msg-id'),
          atBottom: Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight) - chatPreviewFeed.scrollTop <= 8,
          extraPadBottom: previewExtraPadBottom
        }
      : null;
    const snap = saved || liveSnap;

    updatePreviewComposerLayout();
    syncPreviewComposerUI();
    if (snap && snap.extraPadBottom > 0) {
      setPreviewExtraPadBottom(snap.extraPadBottom);
    }

    renderPreviewMessages(chat, {
      preserveScroll: true,
      keepAnchor: snap && snap.anchor ? snap.anchor : null,
      fallbackScrollTop: snap && typeof snap.scrollTop === 'number' ? snap.scrollTop : undefined,
      restoreAtBottom: Boolean(snap && snap.atBottom)
    });

    if (snap) {
      previewSnapSettleGuardUntil = Date.now() + 220;
      previewOpenAlignRaf = requestAnimationFrame(() => {
        previewOpenAlignRaf = null;
        if (!isPreviewOpen() || previewChatId !== chat.id || previewTouching || !chatPreviewFeed) return;
        resyncCollapsedSnapsIn(chatPreviewFeed);
        if (snap.extraPadBottom > 0) {
          setPreviewExtraPadBottom(snap.extraPadBottom);
        }
        if (!(snap.anchor && restoreAnchorScroll(chatPreviewFeed, 'data-preview-msg-id', snap.anchor))) {
          const maxS = Math.max(0, chatPreviewFeed.scrollHeight - chatPreviewFeed.clientHeight);
          chatPreviewFeed.scrollTop = snap.atBottom
            ? maxS
            : Math.max(0, Math.min(snap.scrollTop, maxS));
        }
        savePreviewScrollSnapshot();
      });
    } else if (isPreviewOpen() && !previewTouching) {
      alignPreviewTop({ animate: false, preferDown: false });
      savePreviewScrollSnapshot();
    }
  }

  function isPreviewOpen() {
    return Boolean(previewChatId && chatPreviewPanel && chatPreviewPanel.classList.contains('open'));
  }

  function getPreviewChatId() {
    return previewChatId;
  }

  if (chatPreviewBackdrop) {
    chatPreviewBackdrop.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      closePreview();
    });
  }

  function insertTextIntoPreviewInput(text) {
    if (!chatPreviewInput || !text) return;
    const cur = chatPreviewInput.value;
    const isFocused = document.activeElement === chatPreviewInput;
    const start = isFocused && typeof chatPreviewInput.selectionStart === 'number'
      ? chatPreviewInput.selectionStart
      : cur.length;
    const end = isFocused && typeof chatPreviewInput.selectionEnd === 'number'
      ? chatPreviewInput.selectionEnd
      : cur.length;
    chatPreviewInput.value = cur.slice(0, start) + text + cur.slice(end);
    const caret = start + text.length;
    if (isFocused) {
      try { chatPreviewInput.setSelectionRange(caret, caret); } catch (_) {}
    }
    updatePreviewComposerLayout();
    syncPreviewComposerUI();
    chatPreviewInput.scrollTop = chatPreviewInput.scrollHeight;
    if (APP.ui && typeof APP.ui.syncViewport === 'function') {
      APP.ui.syncViewport();
    }
  }

  document.addEventListener('copy', () => {
    try {
      const sel = window.getSelection ? String(window.getSelection()) : '';
      if (sel) {
        appClipboardMirror = sel;
        previewClipboardKnownEmpty = false;
        syncPreviewPasteBtn();
      }
    } catch (_) {}
  }, true);

  document.addEventListener('cut', () => {
    try {
      const sel = window.getSelection ? String(window.getSelection()) : '';
      if (sel) {
        appClipboardMirror = sel;
        previewClipboardKnownEmpty = false;
        syncPreviewPasteBtn();
      }
    } catch (_) {}
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      appClipboardMirror = null;
      previewClipboardKnownEmpty = false;
      if (isPreviewOpen()) probeClipboardSilently();
    }
  });

  window.addEventListener('focus', () => {
    appClipboardMirror = null;
    previewClipboardKnownEmpty = false;
    if (isPreviewOpen()) probeClipboardSilently();
  });

  window.addEventListener('resize', () => {
    if (isPreviewOpen() && chatPreviewInput && chatPreviewInput.value) {
      updatePreviewComposerLayout();
    }
  }, { passive: true });

  if (chatPreviewInput) {
    chatPreviewInput.addEventListener('input', () => {
      updatePreviewComposerLayout();
      syncPreviewComposerUI();
      if (APP.ui && typeof APP.ui.syncViewport === 'function') {
        APP.ui.syncViewport();
      }
    });

    chatPreviewInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') {
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        blurPreviewInput();
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submitPreviewNote();
      }
    });
  }

  if (chatPreviewClearBtn) {
    chatPreviewClearBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle' || chatPreviewClearBtn.disabled) return;
      e.preventDefault();
    });
    chatPreviewClearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || !chatPreviewInput || chatPreviewClearBtn.disabled) return;
      const wasFocused = document.activeElement === chatPreviewInput;
      chatPreviewInput.value = '';
      updatePreviewComposerLayout();
      syncPreviewComposerUI();
      if (wasFocused) {
        try { chatPreviewInput.focus(); } catch (_) {}
      }
      if (APP.ui && typeof APP.ui.syncViewport === 'function') {
        APP.ui.syncViewport();
      }
    });
  }

  if (chatPreviewSendBtn) {
    chatPreviewSendBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      e.preventDefault();
    });
    chatPreviewSendBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      submitPreviewNote();
    });
  }

  if (chatPreviewCopyInputBtn) {
    chatPreviewCopyInputBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle') return;
      e.preventDefault();
    });
    chatPreviewCopyInputBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || !chatPreviewInput || !chatPreviewInput.value) return;
      copyWithTrack(chatPreviewInput.value);
      if (previewCopyFeedbackTimer) clearTimeout(previewCopyFeedbackTimer);
      chatPreviewCopyInputBtn.innerHTML = ICONS.check;
      previewCopyFeedbackTimer = setTimeout(() => {
        previewCopyFeedbackTimer = null;
        if (chatPreviewCopyInputBtn) chatPreviewCopyInputBtn.innerHTML = ICONS.copy;
      }, 950);
    });
  }

  if (chatPreviewPasteInputBtn) {
    chatPreviewPasteInputBtn.addEventListener('pointerdown', (e) => {
      if (state.micState !== 'idle' || chatPreviewPasteInputBtn.disabled) return;
      e.preventDefault();
    });
    chatPreviewPasteInputBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle' || !chatPreviewInput || chatPreviewPasteInputBtn.disabled) return;

      // Instant 1-tap paste without iOS callout when text was copied inside the app
      if (typeof appClipboardMirror === 'string' && appClipboardMirror.length > 0) {
        insertTextIntoPreviewInput(appClipboardMirror);
        return;
      }

      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        previewClipboardKnownEmpty = true;
        syncPreviewPasteBtn();
        return;
      }
      try {
        const clipText = await navigator.clipboard.readText();
        if (!clipText) {
          previewClipboardKnownEmpty = true;
          syncPreviewPasteBtn();
          return;
        }
        previewClipboardKnownEmpty = false;
        insertTextIntoPreviewInput(clipText);
      } catch (_) {
        previewClipboardKnownEmpty = true;
        syncPreviewPasteBtn();
      }
    });
  }

  if (chatPreviewExitBtn) {
    chatPreviewExitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      closePreview({ force: true });
    });
  }

  if (chatPreviewCloseHistoryBtn) {
    chatPreviewCloseHistoryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }
      if (state.micState !== 'idle') return;
      savePreviewScrollSnapshot();
      blurPreviewInput();
      previewCloseGuardUntil = Date.now() + 180;
      if (APP.history && typeof APP.history.close === 'function') {
        APP.history.close();
      }
    }, true);
  }

  if (chatPreviewActivateBtn) {
    chatPreviewActivateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.micState !== 'idle') return;
      openPreviewedChat();
    });
  }

  if (chatPreviewFeed) {
    chatPreviewFeed.addEventListener('touchstart', () => {
      previewTouching = true;
      interruptCollapseAnims(chatPreviewFeed);
      cancelPreviewSnap();
    }, { passive: true });

    const onPreviewTouchEnd = () => {
      previewTouching = false;
      schedulePreviewSnap(140);
    };
    chatPreviewFeed.addEventListener('touchend', onPreviewTouchEnd, { passive: true });
    chatPreviewFeed.addEventListener('touchcancel', onPreviewTouchEnd, { passive: true });

    chatPreviewFeed.addEventListener('wheel', () => {
      interruptCollapseAnims(chatPreviewFeed);
      if (previewSnapRaf) {
        cancelAnimationFrame(previewSnapRaf);
        previewSnapRaf = null;
        previewSnapAnimating = false;
      }
      schedulePreviewSnap(160);
    }, { passive: true });

    chatPreviewFeed.addEventListener('scroll', () => {
      if (previewSnapAnimating || hasActiveCollapseAnim(chatPreviewFeed) || Date.now() < previewSnapSettleGuardUntil) return;
      savePreviewScrollSnapshot();
      if (
        chatPreviewFeed.scrollTop <= 120 &&
        !previewArchiveLoading &&
        Date.now() >= previewArchiveCooldownUntil &&
        isPreviewOpen() &&
        previewChatId
      ) {
        const pChat = findChatForPreview(previewChatId);
        if (pChat && typeof getChatUnloadedCount === 'function' && getChatUnloadedCount(pChat) > 0) {
          loadMoreArchiveForPreview();
          return;
        }
      }
      if (!previewTouching) {
        schedulePreviewSnap(140);
      }
    }, { passive: true });

    chatPreviewFeed.addEventListener('load', (e) => {
      const el = e.target;
      if (!el || el.tagName !== 'IMG') return;
      const col = el.closest ? el.closest('.msg-collapsible.is-collapsed') : null;
      if (col) {
        const blk = col.closest('.msg-block');
        if (!blk || !activeCollapseAnims.has(blk)) {
          applyCollapsibleSnap(col);
        }
      }
      if (isPreviewOpen() && !previewTouching && !previewSnapAnimating && !hasActiveCollapseAnim(chatPreviewFeed)) {
        alignPreviewTop({ animate: false, preferDown: false });
      }
    }, true);
  }

  if (chatPreviewFeed) {
    chatPreviewFeed.addEventListener('click', (e) => {
      const lbMediaTarget = e.target && e.target.closest ? e.target.closest('[data-lightbox-media-id]') : null;
      if (lbMediaTarget && state.micState === 'idle' && !lbMediaTarget.closest('.msg-collapsible.is-collapsed')) {
        e.stopPropagation();
        openMediaViewer({
          mediaId: lbMediaTarget.dataset.lightboxMediaId,
          kind: 'image',
          name: lbMediaTarget.dataset.lightboxTitle || lbMediaTarget.getAttribute('alt') || 'Image',
          mimeType: lbMediaTarget.dataset.mediaMime || 'image/jpeg',
          size: Number(lbMediaTarget.dataset.mediaSize) || 0
        });
        return;
      }

      const lbTarget = e.target && e.target.closest ? e.target.closest('[data-lightbox-src]') : null;
      if (lbTarget && state.micState === 'idle' && !lbTarget.closest('.msg-collapsible.is-collapsed')) {
        if (!lbTarget.closest('a.md-link')) {
          e.stopPropagation();
          openImageLightbox(lbTarget.dataset.lightboxSrc, lbTarget.dataset.lightboxTitle || lbTarget.getAttribute('alt') || '');
          return;
        }
      }

      const collapseBtn = e.target && e.target.closest ? e.target.closest('[data-code-collapse]') : null;
      if (collapseBtn && state.micState === 'idle' && !collapseBtn.closest('.msg-collapsible.is-collapsed')) {
        e.stopPropagation();
        handleCodeBlockCollapseClick(collapseBtn, true);
        return;
      }

      const btn = e.target && e.target.closest ? e.target.closest('[data-code-copy]') : null;
      if (!btn || state.micState !== 'idle') return;
      e.stopPropagation();
      const wrap = btn.closest('.code-block-wrap');
      const codeEl = wrap ? wrap.querySelector('pre code') : null;
      if (!codeEl) return;
      copyWithTrack(codeEl.textContent || '');
      btn.textContent = 'Copied';
      setTimeout(() => {
        if (btn.isConnected) btn.textContent = 'Copy';
      }, 1100);
    });

    chatPreviewFeed.addEventListener('error', (e) => {
      const img = e.target;
      if (!img || img.tagName !== 'IMG' || !img.matches('img.md-img, img.ai-img-el')) return;
      const url = img.dataset.fallbackUrl || img.getAttribute('src') || '';
      if (!/^https?:\/\//i.test(url)) return;
      const alt = img.getAttribute('alt') || 'Open image';
      const link = document.createElement('a');
      link.className = 'md-img-fallback';
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `${alt} ↗`;
      const parentWrap = img.closest('.md-img-wrap');
      if (parentWrap) parentWrap.replaceWith(link);
      else img.replaceWith(link);
    }, true);
  }

  if (bus && typeof bus.on === 'function') {
    bus.on('mic:starting', () => {
      if (mainFeedSearch && mainFeedSearch.inputEl && document.activeElement === mainFeedSearch.inputEl) {
        try { mainFeedSearch.inputEl.blur(); } catch (_) {}
      }
      if (previewFeedSearch && previewFeedSearch.inputEl && document.activeElement === previewFeedSearch.inputEl) {
        try { previewFeedSearch.inputEl.blur(); } catch (_) {}
      }
    });

    bus.on('stt:state', (ev) => {
      if (!chatFeed || state.handsFree) return;
      const mode = ev && ev.mode ? ev.mode : state.micState;
      if (mode === 'idle') {
        syncAutoScrollMetrics();
        const { rawDist } = getFeedScrollMetrics();
        if (rawDist <= getAutoScrollThresholdPx() && (Date.now() - lastUserUpScrollAt) >= 280) {
          autoScrollEnabled = true;
        }
      }
    });

    bus.on('media:changed', (ev) => {
      if (!ev || !Array.isArray(ev.deletedIds) || ev.deletedIds.length === 0) return;
      if (lightboxActiveMediaId && ev.deletedIds.includes(lightboxActiveMediaId)) {
        closeImageLightbox();
      }
      renderFeed(false);
      if (isPreviewOpen()) {
        refreshPreview();
      }
    });
  }


  /* =========================================================================
     IN-CHAT & NOTE MODE TEXT SEARCH (MODAL TRIGGER + DROPDOWN NAV BAR)
     ========================================================================= */
  function clearSearchHighlightsIn(containerEl) {
    if (!containerEl) return;
    const marks = containerEl.querySelectorAll('mark.chat-search-mark');
    if (marks.length === 0) return;
    const parentsToNormalize = new Set();
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i];
      const p = m.parentNode;
      if (!p) continue;
      p.replaceChild(document.createTextNode(m.textContent || ''), m);
      parentsToNormalize.add(p);
    }
    parentsToNormalize.forEach((p) => {
      try { p.normalize(); } catch (_) {}
    });
  }

  function highlightSearchMatchesIn(containerEl, query) {
    clearSearchHighlightsIn(containerEl);
    const clean = String(query || '').trim();
    if (!containerEl || !clean) return [];

    const needle = clean.toLowerCase();
    const needleLen = needle.length;
    const marks = [];
    const bodies = containerEl.querySelectorAll('.msg-body');

    for (let bi = 0; bi < bodies.length; bi++) {
      const bodyEl = bodies[bi];
      if (!bodyEl || bodyEl.closest('.is-editing')) continue;

      const textNodes = [];
      const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue) continue;
        const parent = node.parentElement;
        if (!parent || parent.closest('button, textarea, input, script, style, .code-block-head')) continue;
        if (node.nodeValue.toLowerCase().includes(needle)) {
          textNodes.push(node);
        }
      }

      for (let ti = 0; ti < textNodes.length; ti++) {
        const textNode = textNodes[ti];
        const raw = textNode.nodeValue || '';
        const lower = raw.toLowerCase();
        let pos = 0;
        let hit = lower.indexOf(needle, pos);
        if (hit === -1) continue;

        const frag = document.createDocumentFragment();
        while (hit !== -1) {
          if (hit > pos) {
            frag.appendChild(document.createTextNode(raw.slice(pos, hit)));
          }
          const mark = document.createElement('mark');
          mark.className = 'chat-search-mark';
          mark.textContent = raw.slice(hit, hit + needleLen);
          frag.appendChild(mark);
          marks.push(mark);
          pos = hit + needleLen;
          hit = lower.indexOf(needle, pos);
        }
        if (pos < raw.length) {
          frag.appendChild(document.createTextNode(raw.slice(pos)));
        }
        if (textNode.parentNode) {
          textNode.parentNode.replaceChild(frag, textNode);
        }
      }
    }

    return marks;
  }

  function expandCollapsedAncestorsForMark(markEl, isPreview) {
    if (!markEl || !markEl.isConnected) return false;
    let expanded = false;

    const codeWrap = markEl.closest('.code-block-wrap.is-collapsed');
    if (codeWrap) {
      codeWrap.classList.remove('is-collapsed');
      const collapseBtn = codeWrap.querySelector('[data-code-collapse]');
      if (collapseBtn) {
        collapseBtn.textContent = 'Collapse';
        collapseBtn.setAttribute('aria-expanded', 'true');
      }
      const msgBlk = codeWrap.closest('.msg-block');
      const msgId = msgBlk ? (msgBlk.dataset.msgId || msgBlk.dataset.previewMsgId || '') : '';
      setCodeBlockCollapsedState(msgId, codeWrap.dataset.codeIdx, false);
      expanded = true;
    }

    const collapsible = markEl.closest('.msg-collapsible.is-collapsed');
    if (collapsible) {
      const blk = collapsible.closest('.msg-block');
      if (blk) cancelBlockCollapseAnim(blk);
      collapsible.classList.remove('is-collapsed', 'has-fade', 'is-animating');
      collapsible.style.height = '';
      collapsible.style.removeProperty('--msg-collapsed-h');
      collapsible.style.removeProperty('--msg-fade-h');

      if (blk) {
        const card = blk.querySelector('.msg-user-card, .msg-note-card');
        if (card) card.classList.remove('collapsed');
        const foldBtn = blk.querySelector('.collapse-btn');
        if (foldBtn) {
          foldBtn.classList.add('is-expanded');
          foldBtn.setAttribute('aria-label', 'Collapse');
        }
        const targetChat = isPreview ? findChatForPreview(previewChatId) : getActiveChat();
        const mId = isPreview ? blk.dataset.previewMsgId : blk.dataset.msgId;
        if (targetChat && mId) {
          const mObj = targetChat.messages.find((m) => m && m.id === mId);
          if (mObj && mObj.collapsed) {
            mObj.collapsed = false;
            persistChat(targetChat);
          }
        }
      }
      expanded = true;
    }

    return expanded;
  }

  function createFeedSearchController(cfgObj) {
    const {
      triggerBtn, barEl, inputEl, countEl, prevBtn, nextBtn, closeBtn, feedEl, isPreview
    } = cfgObj;

    const ctrl = {
      open: false,
      query: '',
      marks: [],
      activeIndex: -1,
      inputEl
    };

    const syncControls = () => {
      const total = ctrl.marks.length;
      const cur = (total > 0 && ctrl.activeIndex >= 0) ? (ctrl.activeIndex + 1) : 0;
      if (countEl) countEl.textContent = `${cur}/${total}`;
      if (prevBtn) prevBtn.disabled = total === 0;
      if (nextBtn) nextBtn.disabled = total === 0;
      if (triggerBtn) {
        triggerBtn.classList.toggle('is-active', ctrl.open);
        triggerBtn.setAttribute('aria-expanded', String(ctrl.open));
      }
    };

    const setBarVisible = (visible) => {
      ctrl.open = Boolean(visible);
      if (barEl) {
        barEl.hidden = !ctrl.open;
        barEl.setAttribute('aria-hidden', String(!ctrl.open));
      }
      syncControls();
    };

    let settleTimers = [];
    const clearSettleTimers = () => {
      for (let i = 0; i < settleTimers.length; i++) {
        clearTimeout(settleTimers[i]);
      }
      settleTimers = [];
    };

    const scrollToMark = (markEl, instant) => {
      if (!markEl || !markEl.isConnected || !feedEl) return;
      const expanded = expandCollapsedAncestorsForMark(markEl, isPreview);
      if (expanded) {
        void feedEl.offsetHeight;
      }

      const feedRect = feedEl.getBoundingClientRect();
      const barRect = (barEl && !barEl.hidden) ? barEl.getBoundingClientRect() : null;
      const markRect = markEl.getBoundingClientRect();
      if (!feedRect.height) return;

      const visibleTop = (barRect && barRect.height > 0)
        ? Math.max(feedRect.top, barRect.bottom)
        : feedRect.top;
      const topClearance = 24;
      const maxScroll = Math.max(0, feedEl.scrollHeight - feedEl.clientHeight);
      const rawTarget = feedEl.scrollTop + (markRect.top - visibleTop) - topClearance;
      const targetTop = Math.max(0, Math.min(Math.round(rawTarget), maxScroll));

      if (isPreview) {
        cancelPreviewSnap();
        previewSnapSettleGuardUntil = Date.now() + 550;
        if (instant || typeof feedEl.scrollTo !== 'function') {
          feedEl.scrollTop = targetTop;
        } else {
          try {
            feedEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          } catch (_) {
            feedEl.scrollTop = targetTop;
          }
        }
      } else {
        cancelPendingScrollRestore();
        autoScrollEnabled = false;
        programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + 550);
        if (instant || typeof feedEl.scrollTo !== 'function') {
          setFeedScrollInstant(targetTop);
        } else {
          try {
            feedEl.scrollTo({ top: targetTop, behavior: 'smooth' });
          } catch (_) {
            setFeedScrollInstant(targetTop);
          }
        }
        if (state.activeChatId) {
          saveCurrentScrollPosition(false);
        }
        if (APP.ui) APP.ui.updateScrollBottomBtn();
      }
    };

    ctrl.resyncActiveScroll = () => {
      if (!ctrl.open || ctrl.marks.length === 0 || ctrl.activeIndex < 0) return;
      if (isPreview ? previewTouching : isUserTouchingFeed) return;
      const el = ctrl.marks[ctrl.activeIndex];
      if (el && el.isConnected) {
        scrollToMark(el, true);
      }
    };

    const focusMatch = (index, opts = null) => {
      const total = ctrl.marks.length;
      if (total === 0) {
        ctrl.activeIndex = -1;
        syncControls();
        return;
      }
      const prevEl = ctrl.activeIndex >= 0 ? ctrl.marks[ctrl.activeIndex] : null;
      if (prevEl && prevEl.isConnected) prevEl.classList.remove('is-active');

      const nextIdx = ((index % total) + total) % total;
      ctrl.activeIndex = nextIdx;
      const activeEl = ctrl.marks[nextIdx];
      if (activeEl && activeEl.isConnected) {
        activeEl.classList.add('is-active');
        scrollToMark(activeEl, Boolean(opts && opts.instant));
      }
      syncControls();
    };

    ctrl.applyQuery = (rawQuery, opts = null) => {
      const o = opts && typeof opts === 'object' ? opts : {};
      const nextQ = String(rawQuery || '').trim();
      ctrl.query = nextQ;
      if (inputEl && o.syncInput !== false && inputEl.value !== nextQ) {
        inputEl.value = nextQ;
      }
      if (o.openBar) {
        setBarVisible(true);
      }
      ctrl.marks = nextQ ? highlightSearchMatchesIn(feedEl, nextQ) : (clearSearchHighlightsIn(feedEl), []);
      if (ctrl.marks.length > 0) {
        const targetIdx = typeof o.index === 'number' ? o.index : 0;
        ctrl.activeIndex = -1;
        focusMatch(targetIdx, { instant: Boolean(o.instant) });
      } else {
        ctrl.activeIndex = -1;
        syncControls();
      }
    };

    ctrl.refreshAfterRender = () => {
      if (!ctrl.open || !ctrl.query) return;
      const prevIdx = ctrl.activeIndex >= 0 ? ctrl.activeIndex : 0;
      ctrl.marks = highlightSearchMatchesIn(feedEl, ctrl.query);
      if (ctrl.marks.length > 0) {
        const clamped = Math.min(prevIdx, ctrl.marks.length - 1);
        ctrl.activeIndex = clamped;
        const el = ctrl.marks[clamped];
        if (el) el.classList.add('is-active');
      } else {
        ctrl.activeIndex = -1;
      }
      syncControls();
    };

    ctrl.step = (delta) => {
      if (state.micState !== 'idle' || ctrl.marks.length === 0) return;
      clearSettleTimers();
      const base = ctrl.activeIndex >= 0 ? ctrl.activeIndex : 0;
      focusMatch(base + delta, { instant: false });
    };

    let archiveSearchSeq = 0;
    let archiveSearchTimer = null;

    const loadArchiveMatchesForQuery = async (queryStr, focusFirst = false) => {
      const cleanQ = String(queryStr || '').trim();
      if (!cleanQ || typeof findMatchingArchiveChunkIndices !== 'function' || typeof loadArchiveDownToChunk !== 'function') return;
      const targetChat = isPreview ? findChatForPreview(previewChatId) : getActiveChat();
      if (!targetChat || typeof getChatUnloadedCount !== 'function' || getChatUnloadedCount(targetChat) <= 0) return;

      const mySeq = ++archiveSearchSeq;
      const targetChatId = targetChat.id;
      const hitChunks = await findMatchingArchiveChunkIndices(targetChatId, cleanQ);
      if (mySeq !== archiveSearchSeq || !ctrl.open || ctrl.query !== cleanQ) return;
      if (!Array.isArray(hitChunks) || hitChunks.length === 0) return;

      const curStart = typeof getChatLoadedStartChunk === 'function' ? getChatLoadedStartChunk(targetChat) : 0;
      if (hitChunks[0] >= curStart) return;

      const loaded = await loadArchiveDownToChunk(targetChat, hitChunks[0]);
      if (mySeq !== archiveSearchSeq || !ctrl.open || ctrl.query !== cleanQ) return;
      const curChatNow = isPreview ? findChatForPreview(previewChatId) : getActiveChat();
      if (!curChatNow || curChatNow.id !== targetChatId || loaded <= 0) return;

      if (isPreview) {
        renderPreviewMessages(curChatNow, { preserveScroll: true });
      } else {
        renderFeed(false);
      }
      ctrl.marks = highlightSearchMatchesIn(feedEl, cleanQ);
      if (ctrl.marks.length > 0) {
        const idxToFocus = focusFirst || ctrl.activeIndex < 0 ? 0 : Math.min(ctrl.activeIndex, ctrl.marks.length - 1);
        ctrl.activeIndex = -1;
        focusMatch(idxToFocus, { instant: true });
      } else {
        ctrl.activeIndex = -1;
        syncControls();
      }
    };

    ctrl.openWithQuery = (rawQuery) => {
      const nextQ = String(rawQuery || '').trim();
      if (!nextQ) return false;
      clearSettleTimers();
      clearTimeout(archiveSearchTimer);
      archiveSearchTimer = null;
      if (!isPreview && APP.ui) {
        APP.ui.closePopover();
        APP.ui.setBottomPanel(null);
      }
      setBarVisible(true);
      if (feedEl) void feedEl.offsetHeight;
      ctrl.applyQuery(nextQ, { openBar: true, index: 0, instant: true });
      loadArchiveMatchesForQuery(nextQ, true);
      requestAnimationFrame(() => {
        ctrl.resyncActiveScroll();
      });
      settleTimers.push(setTimeout(() => ctrl.resyncActiveScroll(), 120));
      settleTimers.push(setTimeout(() => ctrl.resyncActiveScroll(), 280));
      return true;
    };

    ctrl.openModal = async () => {
      if (state.micState !== 'idle') return;
      if (!isPreview && APP.ui) {
        APP.ui.closePopover();
        APP.ui.setBottomPanel(null);
      }
      if (isPreview) blurPreviewInput();

      if (!APP.modal || typeof APP.modal.openTextEditor !== 'function') {
        setBarVisible(true);
        if (inputEl) {
          try { inputEl.focus(); } catch (_) {}
        }
        return;
      }

      const result = await APP.modal.openTextEditor({
        fieldType: 'chatSearch',
        title: 'Find in Chat',
        value: ctrl.query,
        placeholder: 'Search in chat...',
        saveLabel: 'Find',
        multiline: false,
        confirmSave: true,
        confirmWhenValid: true,
        allowEmpty: false,
        trim: true,
        enterKeyHint: 'search'
      });

      if (result === null) return;
      const nextQ = String(result || '').trim();
      if (!nextQ) return;
      ctrl.openWithQuery(nextQ);
    };

    ctrl.close = (opts = null) => {
      clearSettleTimers();
      clearTimeout(archiveSearchTimer);
      archiveSearchTimer = null;
      archiveSearchSeq += 1;
      const wasOpen = ctrl.open || Boolean(ctrl.query) || ctrl.marks.length > 0;
      ctrl.query = '';
      ctrl.marks = [];
      ctrl.activeIndex = -1;
      clearSearchHighlightsIn(feedEl);
      if (inputEl) {
        if (document.activeElement === inputEl) {
          try { inputEl.blur(); } catch (_) {}
        }
        inputEl.value = '';
      }
      setBarVisible(false);
      if (wasOpen && !(opts && opts.silent) && !isPreview) {
        if (APP.ui) APP.ui.updateScrollBottomBtn();
        scheduleMainTailTrimIfAtBottom(500);
      }
    };

    if (triggerBtn) {
      triggerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ctrl.openModal();
      });
    }

    if (inputEl) {
      inputEl.addEventListener('input', () => {
        const val = inputEl.value || '';
        const trimmed = val.trim();
        ctrl.query = trimmed;
        clearTimeout(archiveSearchTimer);
        archiveSearchTimer = null;
        archiveSearchSeq += 1;
        ctrl.marks = trimmed ? highlightSearchMatchesIn(feedEl, trimmed) : (clearSearchHighlightsIn(feedEl), []);
        if (ctrl.marks.length > 0) {
          ctrl.activeIndex = -1;
          focusMatch(0, { instant: true });
        } else {
          ctrl.activeIndex = -1;
          syncControls();
        }
        if (trimmed) {
          archiveSearchTimer = setTimeout(() => {
            archiveSearchTimer = null;
            loadArchiveMatchesForQuery(trimmed, ctrl.marks.length === 0);
          }, 220);
        }
      });

      inputEl.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          ctrl.close();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (ctrl.marks.length > 0) {
            ctrl.step(e.shiftKey ? -1 : 1);
          }
        }
      });
    }

    if (prevBtn) {
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ctrl.step(-1);
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ctrl.step(1);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ctrl.close();
      });
    }

    syncControls();
    return ctrl;
  }

  mainFeedSearch = createFeedSearchController({
    triggerBtn: document.getElementById('btn-chat-search'),
    barEl: document.getElementById('chatSearchBar'),
    inputEl: document.getElementById('chatSearchInput'),
    countEl: document.getElementById('chatSearchCount'),
    prevBtn: document.getElementById('chatSearchPrevBtn'),
    nextBtn: document.getElementById('chatSearchNextBtn'),
    closeBtn: document.getElementById('chatSearchCloseBtn'),
    feedEl: chatFeed,
    isPreview: false
  });

  previewFeedSearch = createFeedSearchController({
    triggerBtn: document.getElementById('chatPreviewSearchBtn'),
    barEl: document.getElementById('chatPreviewSearchBar'),
    inputEl: document.getElementById('chatPreviewSearchInput'),
    countEl: document.getElementById('chatPreviewSearchCount'),
    prevBtn: document.getElementById('chatPreviewSearchPrevBtn'),
    nextBtn: document.getElementById('chatPreviewSearchNextBtn'),
    closeBtn: document.getElementById('chatPreviewSearchCloseBtn'),
    feedEl: chatPreviewFeed,
    isPreview: true
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (APP.modal && typeof APP.modal.isOpen === 'function' && APP.modal.isOpen()) return;
    if (APP.history && typeof APP.history.isChatPropsOpen === 'function' && APP.history.isChatPropsOpen()) return;
    if (previewFeedSearch && previewFeedSearch.open && isPreviewOpen()) {
      e.preventDefault();
      e.stopPropagation();
      previewFeedSearch.close();
      return;
    }
    if (
      mainFeedSearch &&
      mainFeedSearch.open &&
      !isPreviewOpen() &&
      !(APP.history && typeof APP.history.isOpen === 'function' && APP.history.isOpen()) &&
      !(APP.drawer && typeof APP.drawer.isOpen === 'function' && APP.drawer.isOpen()) &&
      !state.activeBottomPanel &&
      !state.openPopover
    ) {
      e.preventDefault();
      e.stopPropagation();
      mainFeedSearch.close();
    }
  }, true);

  APP.feed = {
    render: renderFeed,
    patchStreaming: patchStreamingMessageDOM,
    scheduleStreamUpdate: scheduleStreamDOMUpdate,
    isAutoScrollEnabled,
    setAutoScroll,
    scrollToBottomSmooth,
    syncBottomSnap: syncMainFeedBottomSnap,
    renderMarkdown: renderMarkdownToHtml,
    isSafeImageUrl: isSafeRenderImageUrl,
    openLightbox: openImageLightbox,
    openMediaViewer,
    closeLightbox: closeImageLightbox,
    isLightboxOpen: () => Boolean(imgLightboxEl && imgLightboxEl.classList.contains('open')),
    saveCurrentScrollPosition,
    wakeCompositor: wakeFeedCompositor,
    unloadMediaForBackground,
    rehydrateVisibleMedia,
    openFilePicker: () => {
      attachFileInput.value = '';
      attachFileInput.click();
    },
    renderAttachTray,
    processFiles: processSelectedFiles,
    openPreview,
    openPreviewedChat,
    closePreview,
    isPreviewOpen,
    isPreviewEditing: () => Boolean(previewEditingMsgId),
    cancelPreviewEdit: cancelPreviewNoteEdit,
    getPreviewChatId,
    refreshPreview,
    openSearch: (q) => mainFeedSearch && mainFeedSearch.openWithQuery(q),
    closeSearch: () => mainFeedSearch && mainFeedSearch.close(),
    isSearchOpen: () => Boolean(mainFeedSearch && mainFeedSearch.open),
    openPreviewSearch: (q) => previewFeedSearch && previewFeedSearch.openWithQuery(q),
    closePreviewSearch: () => previewFeedSearch && previewFeedSearch.close()
  };
})(window.APP = window.APP || {});
