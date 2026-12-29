/* AcroStudio Pro — Main Application Controller */
(function (global) {
  'use strict';

  const {
    state, uid, pushHistory, resetHistory, undo, redo, canUndo, canRedo,
    on, emit, saveTheme, recordRecentFile, getPage, getCurrentPage, getAnnotation, countAllAnnotations,
  } = global.AcroState;
  const Engine = global.PdfEngine;
  const Editor = global.CanvasEditor;
  const Modals = global.AcroModals;

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const pageWrappers = new Map(); // pageUid -> wrapper DOM element
  let renderSeq = 0;

  /* ===================== UI Helpers: Toast & Loading ===================== */
  function toast(msg, type = 'info') {
    const c = $('#toast-container');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    const icon = type === 'success' ? 'check-circle-2' : type === 'error' ? 'alert-circle' : type === 'warning' ? 'alert-triangle' : 'info';
    el.innerHTML = `<i data-lucide="${icon}"></i><span></span>`;
    el.querySelector('span').textContent = msg;
    c.appendChild(el);
    global.lucide?.createIcons({ nodes: [el] });
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity 0.25s'; setTimeout(() => el.remove(), 260); }, 3400);
  }

  function setLoading(show, text = 'Processing PDF...') {
    $('#loading-text').textContent = text;
    $('#loading-overlay').hidden = !show;
  }

  function refreshIcons() {
    global.lucide?.createIcons();
  }

  /* ===================== Document Loading ===================== */
  async function loadPdfBytes(uint8Bytes, fileName = 'Document.pdf', password = undefined) {
    try {
      setLoading(true, `Opening ${fileName}...`);
      let pdfJsDoc;
      try {
        pdfJsDoc = await Engine.loadPdfJsDocument(uint8Bytes, password);
      } catch (err) {
        if (err.name === 'PasswordException') {
          setLoading(false);
          const pw = await Modals.openPasswordModal(fileName);
          if (pw === null) return;
          return await loadPdfBytes(uint8Bytes, fileName, pw);
        }
        throw err;
      }

      const sourceId = uid('src');
      state.sources.clear();
      state.sources.set(sourceId, { id: sourceId, bytes: uint8Bytes, pdfJsDoc, password, name: fileName });

      const pages = [];
      for (let i = 0; i < pdfJsDoc.numPages; i++) {
        const pg = await pdfJsDoc.getPage(i + 1);
        const vp = pg.getViewport({ scale: 1 });
        pages.push({
          uid: uid('pg'),
          sourceId,
          sourcePageIndex: i,
          rotation: pg.rotate || 0,
          cropBox: null,
          widthPt: vp.width,
          heightPt: vp.height,
          blank: false,
          annotations: [],
        });
      }

      state.hasDoc = true;
      state.fileName = fileName;
      state.fileSizeBytes = uint8Bytes.length;
      state.pages = pages;
      state.currentPageIndex = 0;
      state.selectedAnnot = null;
      state.editingAnnotId = null;
      state.formValues = {};
      state.orgSelected.clear();
      state.searchQuery = '';
      state.searchMatches = [];
      state.searchActiveIdx = -1;
      state.effects = global.AcroState.createDefaultEffects();
      state.metadata = await Engine.readPdfMetadata(pdfJsDoc);
      if (password) state.metadata.isEncrypted = true;

      Editor.clearPageCaches();
      resetHistory();
      recordRecentFile(fileName, pages.length, uint8Bytes.length);

      enterWorkspace();
      await loadOutline(pdfJsDoc);
      await renderAllPages();
      fitWidth();
      renderThumbnails();
      updateStatus();
      updateInspector();
      updateCommentsPanel();
      toast(`Opened ${fileName} (${pages.length} page${pages.length === 1 ? '' : 's'})`, 'success');
    } catch (err) {
      console.error(err);
      toast('Could not open PDF: ' + (err.message || err), 'error');
    } finally {
      setLoading(false);
    }
  }

  async function appendPdfBytes(uint8Bytes, fileName = 'Inserted.pdf', insertAfterIndex = state.pages.length - 1) {
    try {
      setLoading(true, `Inserting ${fileName}...`);
      const pdfJsDoc = await Engine.loadPdfJsDocument(uint8Bytes);
      const sourceId = uid('src');
      state.sources.set(sourceId, { id: sourceId, bytes: uint8Bytes, pdfJsDoc, name: fileName });
      const newPages = [];
      for (let i = 0; i < pdfJsDoc.numPages; i++) {
        const pg = await pdfJsDoc.getPage(i + 1);
        const vp = pg.getViewport({ scale: 1 });
        newPages.push({
          uid: uid('pg'),
          sourceId, sourcePageIndex: i, rotation: pg.rotate || 0,
          cropBox: null, widthPt: vp.width, heightPt: vp.height, blank: false, annotations: [],
        });
      }
      state.pages.splice(insertAfterIndex + 1, 0, ...newPages);
      pushHistory(`Insert ${newPages.length} page(s)`);
      await renderAllPages();
      renderThumbnails();
      if (!$('#organize-view').hidden) renderOrganizeGrid();
      updateStatus();
      toast(`Inserted ${newPages.length} page(s) from ${fileName}`, 'success');
    } catch (err) {
      toast('Insert failed: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  function enterWorkspace() {
    $('#home-screen').hidden = true;
    $('#workspace').hidden = false;
    $('#mode-bar').hidden = false;
    $('#sub-toolbar').hidden = false;
    $('#statusbar').hidden = false;
    $('#doc-pill').hidden = false;
    $('#btn-export-modal').disabled = false;
    $('#btn-save-pdf').disabled = false;
    $('#btn-print').disabled = false;
    $('#doc-filename').textContent = state.fileName;
    setMode(state.activeMode || 'comment');
  }

  function goHome() {
    $('#home-screen').hidden = false;
    $('#workspace').hidden = true;
    $('#mode-bar').hidden = true;
    $('#sub-toolbar').hidden = true;
    $('#statusbar').hidden = true;
    $('#organize-view').hidden = true;
    renderRecentFiles();
  }

  function renderRecentFiles() {
    const wrap = $('#recent-files-wrap');
    const list = $('#recent-files-list');
    if (!state.recentFiles.length) { wrap.hidden = true; return; }
    wrap.hidden = false;
    list.innerHTML = state.recentFiles.map((r) => `
      <div class="recent-chip"><i data-lucide="file-text"></i><strong>${r.name}</strong><span>${r.pages}p • ${Engine.formatBytes(r.sizeBytes)}</span></div>
    `).join('');
    global.lucide?.createIcons({ nodes: [list] });
  }

  async function loadOutline(pdfJsDoc) {
    const el = $('#outline-list');
    const items = await Engine.readPdfOutline(pdfJsDoc);
    if (!items.length) {
      el.innerHTML = '<div class="empty-hint">No bookmarks found in this PDF.</div>';
      return;
    }
    el.innerHTML = items.map((it) => `
      <div class="outline-item" data-pidx="${it.pageIndex ?? 0}" style="padding-left:${8 + it.depth * 14}px">
        <i data-lucide="bookmark"></i><span>${it.title}</span>
      </div>
    `).join('');
    global.lucide?.createIcons({ nodes: [el] });
    el.querySelectorAll('.outline-item').forEach((row) => row.onclick = () => goToPage(parseInt(row.dataset.pidx, 10)));
  }

  /* ===================== Mode Ribbon & Contextual Sub-Toolbar ===================== */
  const MODE_TOOLBARS = {
    comment: () => `
      <div class="st-group">
        ${tbtn('select', 'mouse-pointer-2', 'Select', 'V')}
        ${tbtn('hand', 'hand', 'Hand', 'H')}
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        ${tbtn('highlight', 'highlighter', 'Highlight', 'M')}
        ${tbtn('underline', 'underline', 'Underline')}
        ${tbtn('strike', 'strikethrough', 'Strikeout')}
        ${tbtn('note', 'message-square-plus', 'Sticky Note')}
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        ${tbtn('draw', 'pen', 'Freehand Draw', 'P')}
        ${tbtn('eraser', 'eraser', 'Eraser')}
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        ${tbtn('rect', 'square', 'Rectangle')}
        ${tbtn('ellipse', 'circle', 'Ellipse')}
        ${tbtn('line', 'minus', 'Line')}
        ${tbtn('arrow', 'arrow-up-right', 'Arrow')}
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        <button class="st-btn" id="st-open-stamps"><i data-lucide="stamp"></i><span>Stamp</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="color-dot-group" title="Quick Color">
        ${['#fde047', '#86efac', '#93c5fd', '#e1251b', '#2563eb', '#16a34a', '#111827'].map((c) => `
          <button class="color-swatch" data-quickcolor="${c}" style="background:${c}"></button>
        `).join('')}
      </div>
    `,
    edit: () => `
      <div class="st-group">
        ${tbtn('select', 'mouse-pointer-2', 'Select', 'V')}
        ${tbtn('edit-text', 'text-cursor-input', 'Edit PDF Text')}
        <button class="st-btn" id="st-find-replace"><i data-lucide="replace-all"></i><span>Find &amp; Replace</span></button>
        ${tbtn('text', 'type', 'Add Text Box', 'T')}
        <button class="st-btn" id="st-add-image"><i data-lucide="image-plus"></i><span>Add Image</span></button>
        <button class="st-btn" id="st-watermark-edit"><i data-lucide="droplets"></i><span>Watermark</span></button>
        ${tbtn('link', 'link-2', 'Add Link')}
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        ${tbtn('crop', 'crop', 'Crop Page')}
        <button class="st-btn" id="st-rotate-cur-l"><i data-lucide="rotate-ccw"></i><span>Rotate Left</span></button>
        <button class="st-btn" id="st-rotate-cur-r"><i data-lucide="rotate-cw"></i><span>Rotate Right</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        <button class="st-btn st-btn-action" id="st-ocr-edit"><i data-lucide="scan-text"></i><span>OCR Text</span></button>
        <button class="st-btn" id="st-qr-edit"><i data-lucide="qr-code"></i><span>QR Code</span></button>
        <button class="st-btn" id="st-edit-meta"><i data-lucide="info"></i><span>Properties</span></button>
      </div>
    `,
    sign: () => `
      <div class="st-group">
        ${tbtn('select', 'mouse-pointer-2', 'Fill / Select', 'V')}
        <button class="st-btn st-btn-action" id="st-create-sig"><i data-lucide="signature"></i><span>Sign / Create Signature</span></button>
        <button class="st-btn" id="st-open-stamps"><i data-lucide="stamp"></i><span>Stamp</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        ${tbtn('check', 'check', 'Checkmark')}
        ${tbtn('cross', 'x', 'Cross (X)')}
        ${tbtn('dot', 'circle-dot', 'Dot')}
        ${tbtn('text', 'calendar-plus', 'Add Text / Date')}
        <button class="st-btn st-btn-action" id="st-form-builder"><i data-lucide="text-cursor-input"></i><span>Build Form</span></button>
      </div>
      <div class="st-sep"></div>
      <label class="chk-sm" style="padding:0 6px"><input type="checkbox" id="st-flatten-forms" ${state.flattenFormsOnExport ? 'checked' : ''} /> Flatten form fields on Save</label>
    `,
    organize: () => `
      <div class="st-group">
        <button class="st-btn" id="st-org-blank"><i data-lucide="file-plus"></i><span>Insert Blank Page</span></button>
        <button class="st-btn" id="st-org-insert"><i data-lucide="file-input"></i><span>Insert PDF</span></button>
        <button class="st-btn st-btn-action" id="st-org-combine"><i data-lucide="layers"></i><span>Merge PDFs</span></button>
        <button class="st-btn" id="st-org-split"><i data-lucide="scissors"></i><span>Split / Extract</span></button>
        <button class="st-btn" id="st-org-reverse"><i data-lucide="arrow-up-down"></i><span>Reverse Order</span></button>
      </div>
    `,
    redact: () => `
      <div class="st-group">
        ${tbtn('select', 'mouse-pointer-2', 'Select', 'V')}
        ${tbtn('redact', 'square-dashed-bottom-code', 'Mark for Redaction', 'R')}
        <button class="st-btn st-btn-action" id="st-search-redact"><i data-lucide="scan-search"></i><span>Search &amp; Redact</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        <button class="st-btn st-btn-apply-red" id="st-apply-redact"><i data-lucide="shield-check"></i><span>Apply Redactions &amp; Save</span></button>
        <button class="st-btn st-btn-danger" id="st-clear-redacts"><i data-lucide="trash-2"></i><span>Clear Marks</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        <button class="st-btn st-btn-action" id="st-integrity"><i data-lucide="shield-check"></i><span>SHA-256 Seal</span></button>
        <button class="st-btn" id="st-preflight"><i data-lucide="clipboard-check"></i><span>Preflight</span></button>
        <button class="st-btn" id="st-edit-meta"><i data-lucide="file-key-2"></i><span>Metadata &amp; Sanitize</span></button>
      </div>
    `,
    enhance: () => `
      <div class="st-group">
        <button class="st-btn" id="st-watermark"><i data-lucide="droplets"></i><span>Watermark</span></button>
        <button class="st-btn" id="st-hf"><i data-lucide="panel-top"></i><span>Header &amp; Footer / Bates</span></button>
        <button class="st-btn" id="st-bg"><i data-lucide="palette"></i><span>Page Background</span></button>
      </div>
      <div class="st-sep"></div>
      <div class="st-group">
        <button class="st-btn st-btn-action" id="st-ai-assistant"><i data-lucide="sparkles"></i><span>AI</span></button>
        <button class="st-btn st-btn-action" id="st-ocr"><i data-lucide="scan-text"></i><span>OCR</span></button>
        <button class="st-btn" id="st-scanner"><i data-lucide="camera"></i><span>Scan</span></button>
        <button class="st-btn" id="st-invoice-ext"><i data-lucide="receipt"></i><span>GST/Bill</span></button>
        <button class="st-btn st-btn-action" id="st-converter"><i data-lucide="file-spreadsheet"></i><span>Convert</span></button>
        <button class="st-btn" id="st-print-tools"><i data-lucide="layout-template"></i><span>N-Up / B&amp;W</span></button>
        <button class="st-btn" id="st-batch"><i data-lucide="files"></i><span>Batch</span></button>
        <button class="st-btn" id="st-compare"><i data-lucide="git-compare-arrows"></i><span>Compare</span></button>
        <button class="st-btn" id="st-templates"><i data-lucide="file-badge"></i><span>Templates</span></button>
        <button class="st-btn" id="st-compress"><i data-lucide="minimize-2"></i><span>Compress</span></button>
        <button class="st-btn st-btn-action" id="st-merge"><i data-lucide="layers"></i><span>Merge</span></button>
        <button class="st-btn" id="st-split"><i data-lucide="scissors"></i><span>Split</span></button>
        <button class="st-btn" id="st-i2p"><i data-lucide="images"></i><span>Img→PDF</span></button>
        <button class="st-btn" id="st-export"><i data-lucide="share"></i><span>Export</span></button>
      </div>
    `,
  };

  function tbtn(tool, icon, label, shortcut = '') {
    return `<button class="st-btn ${state.activeTool === tool ? 'active' : ''}" data-tool="${tool}" title="${label}${shortcut ? ' (' + shortcut + ')' : ''}"><i data-lucide="${icon}"></i><span>${label}</span></button>`;
  }

  function setMode(mode) {
    state.activeMode = mode;
    $$('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
    $('#organize-view').hidden = mode !== 'organize';
    if (mode === 'organize') renderOrganizeGrid();
    else if (mode === 'edit') setTool('edit-text');
    else if (mode === 'redact') setTool('redact');
    else setTool('select');
    renderSubToolbar();
    updateBanner();
  }

  function renderSubToolbar() {
    const bar = $('#sub-toolbar');
    bar.innerHTML = (MODE_TOOLBARS[state.activeMode] || MODE_TOOLBARS.comment)();
    global.lucide?.createIcons({ nodes: [bar] });

    bar.querySelectorAll('[data-tool]').forEach((b) => {
      b.onclick = () => setTool(b.dataset.tool);
    });
    bar.querySelectorAll('[data-quickcolor]').forEach((sw) => {
      sw.onclick = () => {
        const c = sw.dataset.quickcolor;
        if (state.activeTool === 'highlight') state.toolProps.highlightColor = c;
        else if (state.activeTool === 'draw') state.toolProps.drawColor = c;
        else if (state.activeTool === 'text') state.toolProps.color = c;
        else { state.toolProps.strokeColor = c; state.toolProps.drawColor = c; state.toolProps.highlightColor = c; }
        const sel = state.selectedAnnot ? getAnnotation(state.selectedAnnot.pageUid, state.selectedAnnot.annotId) : null;
        if (sel) {
          if (sel.type === 'highlight' || sel.type === 'underline' || sel.type === 'strike' || sel.type === 'text' || sel.type === 'edit-text' || sel.type === 'stamp' || sel.type === 'check' || sel.type === 'cross' || sel.type === 'dot') sel.color = c;
          else sel.strokeColor = c;
          pushHistory('Change color');
          emit('render-all-annots');
        }
        updateInspector();
      };
    });

    $('#st-open-stamps')?.addEventListener('click', () => Modals.openStampModal());
    $('#st-add-image')?.addEventListener('click', () => $('#file-input-image').click());
    $('#st-rotate-cur-l')?.addEventListener('click', () => rotatePage(state.currentPageIndex, -90));
    $('#st-rotate-cur-r')?.addEventListener('click', () => rotatePage(state.currentPageIndex, 90));
    $('#st-edit-meta')?.addEventListener('click', () => Modals.openMetadataModal());
    $('#st-create-sig')?.addEventListener('click', () => Modals.openSignatureModal());
    $('#st-flatten-forms')?.addEventListener('change', (e) => { state.flattenFormsOnExport = e.target.checked; });
    $('#st-org-blank')?.addEventListener('click', () => insertBlankPage());
    $('#st-org-insert')?.addEventListener('click', () => $('#file-input-insert-pdf').click());
    $('#st-org-combine')?.addEventListener('click', () => Modals.openMergeModal());
    $('#st-org-split')?.addEventListener('click', () => Modals.openSplitModal());
    $('#st-org-reverse')?.addEventListener('click', () => reversePages());
    $('#st-search-redact')?.addEventListener('click', () => Modals.openSearchRedactModal());
    $('#st-apply-redact')?.addEventListener('click', () => savePdf({ applyRedactions: true }));
    $('#st-clear-redacts')?.addEventListener('click', () => {
      state.pages.forEach((p) => { p.annotations = p.annotations.filter((a) => a.type !== 'redact'); });
      pushHistory('Clear redaction marks');
      renderAllAnnotations();
      updateCommentsPanel();
      updateBanner();
      toast('Cleared all redaction marks', 'info');
    });
    $('#st-watermark')?.addEventListener('click', () => Modals.openWatermarkModal());
    $('#st-watermark-edit')?.addEventListener('click', () => Modals.openWatermarkModal());
    $('#st-hf')?.addEventListener('click', () => Modals.openHeaderFooterModal());
    $('#st-bg')?.addEventListener('click', () => Modals.openBackgroundModal());
    $('#st-ai-assistant')?.addEventListener('click', () => global.AcroAI?.openAiAssistantModal());
    $('#st-ocr')?.addEventListener('click', () => Modals.openOcrModal());
    $('#st-scanner')?.addEventListener('click', () => global.AcroScanner?.openCameraScannerModal());
    $('#st-invoice-ext')?.addEventListener('click', () => global.AcroScanner?.openInvoiceExtractorModal());
    $('#st-ocr-edit')?.addEventListener('click', () => Modals.openOcrModal());
    $('#st-find-replace')?.addEventListener('click', () => Modals.openFindReplaceModal());
    $('#st-qr-edit')?.addEventListener('click', () => global.AcroAdvanced?.openQrCodeModal());
    $('#st-form-builder')?.addEventListener('click', () => global.AcroAdvanced?.openFormBuilderModal());
    $('#st-integrity')?.addEventListener('click', () => global.AcroAdvanced?.openIntegrityModal());
    $('#st-preflight')?.addEventListener('click', () => global.AcroPreflight?.openPreflightModal());
    $('#st-converter')?.addEventListener('click', () => Modals.openConverterHubModal());
    $('#st-print-tools')?.addEventListener('click', () => Modals.openPrintToolsModal());
    $('#st-batch')?.addEventListener('click', () => global.AcroProTools?.openBatchModal());
    $('#st-compare')?.addEventListener('click', () => global.AcroProTools?.openCompareModal());
    $('#st-templates')?.addEventListener('click', () => global.AcroProTools?.openTemplatesAndDeskewModal());
    $('#st-compress')?.addEventListener('click', () => Modals.openCompressModal());
    global.AcroI18n?.applyLang();
    $('#st-merge')?.addEventListener('click', () => Modals.openMergeModal());
    $('#st-split')?.addEventListener('click', () => Modals.openSplitModal());
    $('#st-i2p')?.addEventListener('click', () => Modals.openImagesToPdfModal());
    $('#st-export')?.addEventListener('click', () => Modals.openExportModal());
  }

  function setTool(tool, keepEditing = false) {
    state.activeTool = tool;
    if (!keepEditing) state.editingAnnotId = null;
    const container = $('#pages-container');
    container.className = 'pages-container' + (state.viewMode === 'two' ? ' two-page' : '') + ` tool-${tool}`;
    $('#pdf-viewport').classList.toggle('hand-cursor', tool === 'hand');
    $$('#sub-toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
    $('#status-tool-label').textContent = ({
      select: 'Select Tool', hand: 'Hand / Pan', text: 'Add Text Box', 'edit-text': 'Edit PDF Text (click text to edit)',
      highlight: 'Highlight', underline: 'Underline', strike: 'Strikeout', draw: 'Freehand Draw',
      eraser: 'Eraser (click annotation to delete)', rect: 'Rectangle', ellipse: 'Ellipse',
      line: 'Line', arrow: 'Arrow', note: 'Sticky Note', stamp: 'Place Stamp', 'place-form': 'Click Page to Place Form Field',
      sign: 'Click Page to Place Signature', image: 'Click Page to Place Image',
      redact: 'Draw Redaction Box', check: 'Checkmark', cross: 'Cross (X)', dot: 'Dot',
      link: 'Draw Clickable Link', crop: 'Crop Page',
    })[tool] || tool;

    // Refresh edit-text detection, form interactivity, and crop overlay
    state.pages.forEach((pe) => {
      const w = pageWrappers.get(pe.uid);
      if (!w) return;
      const src = state.sources.get(pe.sourceId);
      Editor.populateEditTextLayer(w, pe, src);
      Editor.populateFormFieldsLayer(w, pe, src, parseFloat(w.style.width) || 600);
      Editor.renderCropOverlay(w, pe);
    });
    updateInspector();
    updateBanner();
  }

  function updateBanner() {
    const b = $('#context-banner');
    const rCount = countAllAnnotations('redact');
    if (state.activeTool === 'edit-text') {
      b.hidden = false;
      b.innerHTML = `<span><strong>Edit PDF Text:</strong> Click any blue dashed text box on the page to edit it inline.</span><button class="mini-btn" id="bn-done">Done</button>`;
      b.querySelector('#bn-done').onclick = () => setTool('select');
    } else if (rCount > 0) {
      b.hidden = false;
      b.innerHTML = `<span><strong>${rCount} pending redaction(s):</strong> Marked text will be permanently stripped when you save or apply.</span><button class="mini-btn mini-btn-apply-red" id="bn-apply-red">Apply Redactions &amp; Save</button>`;
      b.querySelector('#bn-apply-red').onclick = () => savePdf({ applyRedactions: true });
    } else {
      b.hidden = true;
    }
  }

  /* ===================== Page Rendering ===================== */
  async function renderAllPages() {
    const seq = ++renderSeq;
    const container = $('#pages-container');
    container.innerHTML = '';
    pageWrappers.clear();
    container.className = 'pages-container' + (state.viewMode === 'two' ? ' two-page' : '') + ` tool-${state.activeTool}`;
    container.classList.toggle('night-read', state.nightRead);

    const visibleIndices = state.viewMode === 'single' ? [state.currentPageIndex] : state.pages.map((_, i) => i);

    for (const idx of visibleIndices) {
      if (seq !== renderSeq) return;
      const pe = state.pages[idx];
      if (!pe) continue;
      const src = state.sources.get(pe.sourceId);

      const wrapper = document.createElement('div');
      wrapper.className = 'page-wrapper';
      wrapper.dataset.pageUid = pe.uid;
      wrapper.dataset.pageIndex = idx;
      wrapper.innerHTML = `
        <div class="page-label-pill">Page ${idx + 1}</div>
        <canvas class="pdf-canvas"></canvas>
        <div class="watermark-preview-layer"></div>
        <div class="hf-preview-layer"></div>
        <div class="search-highlight-layer"></div>
        <div class="edit-text-detect-layer"></div>
        <div class="form-fields-layer"></div>
        <div class="annot-layer"></div>
        <svg class="draw-preview-svg"></svg>
      `;
      container.appendChild(wrapper);
      pageWrappers.set(pe.uid, wrapper);

      const canvas = wrapper.querySelector('canvas.pdf-canvas');
      const { width, height } = await Engine.renderPageToCanvas(src, pe, state.zoom, canvas);
      if (seq !== renderSeq) return;
      wrapper.style.width = `${width}px`;
      wrapper.style.height = `${height}px`;

      Editor.renderEffectsPreview(wrapper, pe, idx, state.pages.length, width, height);
      Editor.renderAnnotationsOnPage(wrapper, pe, width, height);
      Editor.attachLayerInteractions(wrapper, pe, width, height);
      Editor.populateEditTextLayer(wrapper, pe, src);
      Editor.populateFormFieldsLayer(wrapper, pe, src, width);
      Editor.renderSearchHighlights(wrapper, pe.uid);
      Editor.renderCropOverlay(wrapper, pe);
    }
    updateStatus();
  }

  function renderAllAnnotations() {
    state.pages.forEach((pe) => {
      const w = pageWrappers.get(pe.uid);
      if (!w) return;
      Editor.renderAnnotationsOnPage(w, pe, parseFloat(w.style.width) || 600, parseFloat(w.style.height) || 800);
    });
    updateCommentsPanel();
    updateBanner();
  }

  /* ===================== Left Sidebar Thumbnails (Drag-to-Reorder!) ===================== */
  let thumbDragIdx = null;
  async function renderThumbnails() {
    const list = $('#thumbnails-list');
    list.innerHTML = '';
    for (let i = 0; i < state.pages.length; i++) {
      const pe = state.pages[i];
      const item = document.createElement('div');
      item.className = 'thumb-item' + (i === state.currentPageIndex ? ' active' : '');
      item.draggable = true;
      item.dataset.idx = i;
      const annCount = (pe.annotations || []).length;
      item.innerHTML = `
        ${annCount ? `<span class="thumb-badge">${annCount}</span>` : ''}
        <div class="thumb-actions">
          <button data-trot="${i}" title="Rotate 90°"><i data-lucide="rotate-cw"></i></button>
          <button data-tdel="${i}" title="Delete page"><i data-lucide="trash-2"></i></button>
        </div>
        <canvas></canvas>
        <div class="thumb-footer"><span>Page ${i + 1}</span><span>${pe.rotation ? pe.rotation + '°' : ''}</span></div>
      `;
      list.appendChild(item);
      const c = item.querySelector('canvas');
      Engine.renderPageToCanvas(state.sources.get(pe.sourceId), pe, 0.24, c).catch(() => {});

      item.onclick = (e) => {
        if (e.target.closest('button')) return;
        goToPage(i);
      };
      item.querySelector('[data-trot]').onclick = (e) => { e.stopPropagation(); rotatePage(i, 90); };
      item.querySelector('[data-tdel]').onclick = (e) => { e.stopPropagation(); deletePages([i]); };

      item.ondragstart = () => { thumbDragIdx = i; };
      item.ondragover = (e) => { e.preventDefault(); item.classList.add('drag-over'); };
      item.ondragleave = () => item.classList.remove('drag-over');
      item.ondrop = (e) => {
        e.preventDefault(); item.classList.remove('drag-over');
        if (thumbDragIdx !== null && thumbDragIdx !== i) reorderPage(thumbDragIdx, i);
        thumbDragIdx = null;
      };
    }
    global.lucide?.createIcons({ nodes: [list] });
  }

  /* ===================== Organize Pages Full Grid ===================== */
  let orgDragIdx = null;
  async function renderOrganizeGrid() {
    const grid = $('#organize-grid');
    grid.innerHTML = '';
    $('#org-selected-count').textContent = `${state.orgSelected.size} selected`;
    for (let i = 0; i < state.pages.length; i++) {
      const pe = state.pages[i];
      const sel = state.orgSelected.has(i);
      const card = document.createElement('div');
      card.className = 'org-card' + (sel ? ' selected' : '');
      card.draggable = true;
      card.innerHTML = `
        <div class="org-chk">${sel ? '<i data-lucide="check" style="width:12px;height:12px"></i>' : ''}</div>
        <div class="org-card-btns">
          <button data-orot="${i}" title="Rotate"><i data-lucide="rotate-cw"></i></button>
          <button data-odup="${i}" title="Duplicate"><i data-lucide="copy"></i></button>
          <button data-odel="${i}" title="Delete"><i data-lucide="trash-2"></i></button>
        </div>
        <canvas></canvas>
        <div class="org-card-meta"><span>Page ${i + 1}</span><span>${pe.rotation ? pe.rotation + '°' : ''}</span></div>
      `;
      grid.appendChild(card);
      Engine.renderPageToCanvas(state.sources.get(pe.sourceId), pe, 0.28, card.querySelector('canvas')).catch(() => {});

      card.onclick = (e) => {
        if (e.target.closest('button')) return;
        if (e.shiftKey && state.orgLastClicked !== null) {
          const [lo, hi] = [Math.min(state.orgLastClicked, i), Math.max(state.orgLastClicked, i)];
          for (let k = lo; k <= hi; k++) state.orgSelected.add(k);
        } else {
          if (state.orgSelected.has(i)) state.orgSelected.delete(i);
          else state.orgSelected.add(i);
        }
        state.orgLastClicked = i;
        renderOrganizeGrid();
      };
      card.ondblclick = () => { setMode('comment'); goToPage(i); };
      card.querySelector('[data-orot]').onclick = (e) => { e.stopPropagation(); rotatePage(i, 90); };
      card.querySelector('[data-odup]').onclick = (e) => { e.stopPropagation(); duplicatePages([i]); };
      card.querySelector('[data-odel]').onclick = (e) => { e.stopPropagation(); deletePages([i]); };

      card.ondragstart = () => { orgDragIdx = i; };
      card.ondragover = (e) => { e.preventDefault(); card.classList.add('drag-over'); };
      card.ondragleave = () => card.classList.remove('drag-over');
      card.ondrop = (e) => {
        e.preventDefault(); card.classList.remove('drag-over');
        if (orgDragIdx !== null && orgDragIdx !== i) reorderPage(orgDragIdx, i);
        orgDragIdx = null;
      };
    }
    global.lucide?.createIcons({ nodes: [grid] });
  }

  /* ===================== Page Operations ===================== */
  async function reorderPage(fromIdx, toIdx) {
    const [moved] = state.pages.splice(fromIdx, 1);
    state.pages.splice(toIdx, 0, moved);
    state.currentPageIndex = toIdx;
    state.orgSelected.clear();
    pushHistory('Reorder pages');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
  }

  async function rotatePage(idx, delta) {
    const pe = state.pages[idx];
    if (!pe) return;
    pe.rotation = ((pe.rotation + delta) % 360 + 360) % 360;
    pushHistory('Rotate page');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
  }

  async function duplicatePages(indices) {
    const sorted = [...indices].sort((a, b) => b - a);
    for (const idx of sorted) {
      const clone = global.AcroState.deepClone(state.pages[idx]);
      clone.uid = uid('pg');
      clone.annotations = (clone.annotations || []).map((a) => ({ ...a, id: uid(a.type) }));
      state.pages.splice(idx + 1, 0, clone);
    }
    state.orgSelected.clear();
    pushHistory('Duplicate page(s)');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
    toast('Page(s) duplicated', 'success');
  }

  async function deletePages(indices) {
    if (state.pages.length - indices.length < 1) return toast('A PDF must keep at least 1 page', 'warning');
    const set = new Set(indices);
    state.pages = state.pages.filter((_, i) => !set.has(i));
    state.currentPageIndex = Math.min(state.currentPageIndex, state.pages.length - 1);
    state.orgSelected.clear();
    pushHistory('Delete page(s)');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
    toast(`Deleted ${indices.length} page(s)`, 'info');
  }

  async function insertBlankPage(afterIdx = state.currentPageIndex) {
    const cur = state.pages[afterIdx];
    const blank = {
      uid: uid('pg'), sourceId: null, sourcePageIndex: -1, rotation: 0, cropBox: null,
      widthPt: cur ? cur.widthPt : 595.28, heightPt: cur ? cur.heightPt : 841.89,
      blank: true, annotations: [],
    };
    state.pages.splice(afterIdx + 1, 0, blank);
    pushHistory('Insert blank page');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
    toast('Blank page inserted', 'success');
  }

  async function reversePages() {
    state.pages.reverse();
    pushHistory('Reverse page order');
    await renderAllPages();
    renderThumbnails();
    if (!$('#organize-view').hidden) renderOrganizeGrid();
    toast('Page order reversed', 'success');
  }

  /* ===================== Navigation & Zoom ===================== */
  function goToPage(idx) {
    if (!state.pages.length) return;
    state.currentPageIndex = Math.max(0, Math.min(state.pages.length - 1, idx));
    if (state.viewMode === 'single') {
      renderAllPages();
    } else {
      const pe = state.pages[state.currentPageIndex];
      const w = pageWrappers.get(pe.uid);
      if (w) w.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    $$('.thumb-item').forEach((el, i) => el.classList.toggle('active', i === state.currentPageIndex));
    updateStatus();
    if (state.activeTool === 'crop') {
      state.pages.forEach((p) => { const ww = pageWrappers.get(p.uid); if (ww) Editor.renderCropOverlay(ww, p); });
    }
  }

  function setZoom(z) {
    state.zoom = Math.max(0.25, Math.min(3.5, Math.round(z * 100) / 100));
    $('#zoom-slider').value = Math.round(state.zoom * 100);
    const opts = [...$('#zoom-select').options];
    const match = opts.find((o) => Math.abs(parseFloat(o.value) - state.zoom) < 0.03);
    if (match) $('#zoom-select').value = match.value;
    renderAllPages();
  }

  function fitWidth() {
    const p = getCurrentPage();
    if (!p) return;
    const vw = $('#pdf-viewport').clientWidth - 72;
    const factor = state.viewMode === 'two' ? 0.48 : 0.98;
    setZoom(Math.max(0.4, Math.min(2.2, (vw * factor) / (p.widthPt || 612))));
  }

  function fitPage() {
    const p = getCurrentPage();
    if (!p) return;
    const vh = $('#pdf-viewport').clientHeight - 72;
    setZoom(Math.max(0.35, Math.min(2.2, vh / (p.heightPt || 792))));
  }

  function updateStatus() {
    const p = getCurrentPage();
    $('#page-num-input').value = state.currentPageIndex + 1;
    $('#page-count-label').textContent = state.pages.length;
    $('#btn-undo').disabled = !canUndo();
    $('#btn-redo').disabled = !canRedo();
    $('#doc-dirty-dot').hidden = !state.dirty;
    if (p) {
      const mmW = Math.round((p.widthPt || 612) * 0.3528);
      const mmH = Math.round((p.heightPt || 792) * 0.3528);
      $('#status-page-size').textContent = `${mmW} × ${mmH} mm`;
    }
    const effects = [];
    if (state.effects.watermark.enabled) effects.push('Watermark');
    if (state.effects.headerFooter.enabled) effects.push('Header/Footer');
    if (state.effects.background.enabled) effects.push('Background');
    const rc = countAllAnnotations('redact');
    if (rc) effects.push(`${rc} Redaction${rc > 1 ? 's' : ''}`);
    $('#status-effects-label').textContent = effects.join(' • ');
  }

  /* ===================== Comments Sidebar ===================== */
  function updateCommentsPanel() {
    const filter = $('#comment-filter').value;
    const total = countAllAnnotations();
    const badge = $('#comments-badge');
    badge.hidden = total === 0;
    badge.textContent = total;

    const list = $('#comments-list');
    const items = [];
    state.pages.forEach((pe, pIdx) => {
      (pe.annotations || []).forEach((a) => {
        if (filter === 'note' && a.type !== 'note') return;
        if (filter === 'redact' && a.type !== 'redact') return;
        if (filter === 'text' && !['text', 'edit-text'].includes(a.type)) return;
        if (filter === 'markup' && !['highlight', 'underline', 'strike', 'draw', 'rect', 'ellipse', 'line', 'arrow'].includes(a.type)) return;
        if (filter === 'sign' && !['signature', 'stamp', 'image'].includes(a.type)) return;
        items.push({ pIdx, pe, a });
      });
    });

    if (!items.length) {
      list.innerHTML = '<div class="empty-hint">No matching annotations yet.</div>';
      return;
    }

    list.innerHTML = items.map(({ pIdx, pe, a }) => {
      const active = state.selectedAnnot?.annotId === a.id;
      const col = a.color || a.strokeColor || '#2f81f7';
      const label = a.type.replace('-', ' ').toUpperCase();
      const bodyTxt = a.text || a.url || (a.type === 'signature' ? 'Electronic Signature' : a.type === 'image' ? 'Embedded Image' : 'Markup');
      return `
        <div class="comment-card ${active ? 'active' : ''}" data-cp="${pe.uid}" data-ca="${a.id}" data-pi="${pIdx}">
          <div class="cc-head">
            <span><span class="cc-type-dot" style="background:${col}"></span>${label} • p.${pIdx + 1}</span>
            <button class="mini-icon-btn" data-cdel="${pe.uid}|${a.id}" title="Delete"><i data-lucide="trash-2"></i></button>
          </div>
          <div class="cc-body">${bodyTxt.slice(0, 120)}</div>
        </div>
      `;
    }).join('');
    global.lucide?.createIcons({ nodes: [list] });

    list.querySelectorAll('.comment-card').forEach((card) => {
      card.onclick = (e) => {
        if (e.target.closest('button')) return;
        goToPage(parseInt(card.dataset.pi, 10));
        Editor.selectAnnot(card.dataset.cp, card.dataset.ca);
      };
    });
    list.querySelectorAll('[data-cdel]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const [puid, aid] = btn.dataset.cdel.split('|');
        const p = getPage(puid);
        if (p) p.annotations = p.annotations.filter((x) => x.id !== aid);
        pushHistory('Delete annotation');
        renderAllAnnotations();
        updateInspector();
      };
    });
  }

  /* ===================== Contextual Right Properties Inspector ===================== */
  function updateInspector() {
    const body = $('#inspector-body');
    const title = $('#inspector-title');
    const sel = state.selectedAnnot ? getAnnotation(state.selectedAnnot.pageUid, state.selectedAnnot.annotId) : null;
    const tp = state.toolProps;

    if (sel) {
      title.textContent = `Edit ${sel.type.replace('-', ' ')}`;
      const isText = ['text', 'edit-text'].includes(sel.type);
      const isShape = ['rect', 'ellipse', 'line', 'arrow', 'draw'].includes(sel.type);
      const isRedact = sel.type === 'redact';

      const isColorOnly = ['highlight', 'underline', 'strike', 'stamp', 'check', 'cross', 'dot'].includes(sel.type);

      body.innerHTML = `
        ${isColorOnly ? `
          <div class="insp-section">
            <div class="insp-title">Color &amp; Label</div>
            <div class="insp-row"><label>Color</label><input id="in-col-only" type="color" class="insp-color" value="${sel.color || '#fde047'}" /></div>
            ${sel.type === 'stamp' ? `<div class="form-field"><label>Stamp Text</label><input id="in-stamp-txt" class="insp-input" value="${sel.text || ''}" /></div>` : ''}
          </div>
        ` : ''}
        ${isText ? `
          <div class="insp-section">
            <div class="insp-title">Typography</div>
            <select id="in-font" class="insp-select">
              ${['Helvetica', 'Times Roman', 'Courier'].map((f) => `<option ${sel.fontFamily === f ? 'selected' : ''}>${f}</option>`).join('')}
            </select>
            <div class="insp-grid-2">
              <div class="insp-row"><label>Size</label><input id="in-fs" type="number" step="0.5" class="insp-input" style="width:64px" value="${sel.fontSize || 14}" min="6" max="96" /></div>
              <div class="insp-row"><label>Color</label><input id="in-col" type="color" class="insp-color" value="${sel.color || '#111827'}" /></div>
            </div>
            <div class="seg-group">
              <button class="seg-btn ${sel.bold ? 'active' : ''}" id="in-bold">B</button>
              <button class="seg-btn ${sel.italic ? 'active' : ''}" id="in-italic" style="font-style:italic">I</button>
              <button class="seg-btn ${sel.align === 'left' ? 'active' : ''}" data-al="left">L</button>
              <button class="seg-btn ${sel.align === 'center' ? 'active' : ''}" data-al="center">C</button>
              <button class="seg-btn ${sel.align === 'right' ? 'active' : ''}" data-al="right">R</button>
            </div>
            <div class="insp-row"><label>Background</label><input id="in-bg" type="color" class="insp-color" value="${sel.bgColor && sel.bgColor !== 'transparent' ? sel.bgColor : '#ffffff'}" /><button class="text-btn-sm" id="in-bg-clear">Clear</button></div>
          </div>
        ` : ''}
        ${isShape ? `
          <div class="insp-section">
            <div class="insp-title">Stroke &amp; Fill</div>
            <div class="insp-row"><label>Stroke</label><input id="in-sc" type="color" class="insp-color" value="${sel.strokeColor || '#e1251b'}" /></div>
            <div class="insp-row"><label>Width (${sel.strokeWidth || 2}px)</label><input id="in-sw" type="range" class="insp-range" style="width:110px" min="1" max="14" step="0.5" value="${sel.strokeWidth || 2}" /></div>
            ${['rect', 'ellipse'].includes(sel.type) ? `<div class="insp-row"><label>Fill</label><input id="in-fc" type="color" class="insp-color" value="${sel.fillColor && sel.fillColor !== 'transparent' ? sel.fillColor : '#ffffff'}" /><button class="text-btn-sm" id="in-fc-clear">None</button></div>` : ''}
          </div>
        ` : ''}
        ${isRedact ? `
          <div class="insp-section">
            <div class="insp-title">Redaction Overlay</div>
            <div class="form-field"><label>Label Code (optional)</label><input id="in-red-txt" class="insp-input" value="${sel.text || ''}" placeholder="e.g. (b)(6) or REDACTED" /></div>
            <div class="insp-row"><label>Fill Color</label><input id="in-red-col" type="color" class="insp-color" value="${sel.color || '#000000'}" /></div>
          </div>
        ` : ''}
        <div class="insp-section">
          <div class="insp-title">Appearance</div>
          <div class="insp-row"><label>Opacity (${Math.round((sel.opacity ?? 1) * 100)}%)</label><input id="in-op" type="range" class="insp-range" style="width:110px" min="0.1" max="1" step="0.05" value="${sel.opacity ?? 1}" /></div>
        </div>
        <div class="insp-section">
          <div class="insp-title">Arrange &amp; Actions</div>
          <div class="insp-grid-2">
            <button class="mini-btn" id="in-front"><i data-lucide="bring-to-front"></i> Front</button>
            <button class="mini-btn" id="in-back"><i data-lucide="send-to-back"></i> Back</button>
            <button class="mini-btn" id="in-dup"><i data-lucide="copy"></i> Duplicate</button>
            <button class="mini-btn mini-btn-danger" id="in-del"><i data-lucide="trash-2"></i> Delete</button>
          </div>
        </div>
      `;
      global.lucide?.createIcons({ nodes: [body] });
      const apply = (fn) => { fn(); pushHistory('Modify property'); renderAllAnnotations(); updateInspector(); };
      body.querySelector('#in-col-only')?.addEventListener('input', (e) => { sel.color = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-stamp-txt')?.addEventListener('input', (e) => { sel.text = e.target.value.toUpperCase(); renderAllAnnotations(); });
      body.querySelector('#in-font')?.addEventListener('change', (e) => apply(() => sel.fontFamily = e.target.value));
      body.querySelector('#in-fs')?.addEventListener('change', (e) => apply(() => sel.fontSize = Number(e.target.value) || 14));
      body.querySelector('#in-col')?.addEventListener('input', (e) => { sel.color = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-bold')?.addEventListener('click', () => apply(() => sel.bold = !sel.bold));
      body.querySelector('#in-italic')?.addEventListener('click', () => apply(() => sel.italic = !sel.italic));
      body.querySelectorAll('[data-al]').forEach((b) => b.onclick = () => apply(() => sel.align = b.dataset.al));
      body.querySelector('#in-bg')?.addEventListener('input', (e) => { sel.bgColor = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-bg-clear')?.addEventListener('click', () => apply(() => sel.bgColor = 'transparent'));
      body.querySelector('#in-sc')?.addEventListener('input', (e) => { sel.strokeColor = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-sw')?.addEventListener('input', (e) => { sel.strokeWidth = Number(e.target.value); renderAllAnnotations(); });
      body.querySelector('#in-fc')?.addEventListener('input', (e) => { sel.fillColor = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-fc-clear')?.addEventListener('click', () => apply(() => sel.fillColor = 'transparent'));
      body.querySelector('#in-red-txt')?.addEventListener('input', (e) => { sel.text = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-red-col')?.addEventListener('input', (e) => { sel.color = e.target.value; renderAllAnnotations(); });
      body.querySelector('#in-op')?.addEventListener('input', (e) => { sel.opacity = Number(e.target.value); renderAllAnnotations(); });
      body.querySelector('#in-front')?.addEventListener('click', () => {
        const p = getPage(state.selectedAnnot.pageUid);
        p.annotations = [...p.annotations.filter((x) => x.id !== sel.id), sel];
        apply(() => {});
      });
      body.querySelector('#in-back')?.addEventListener('click', () => {
        const p = getPage(state.selectedAnnot.pageUid);
        p.annotations = [sel, ...p.annotations.filter((x) => x.id !== sel.id)];
        apply(() => {});
      });
      body.querySelector('#in-dup')?.addEventListener('click', () => duplicateSelected());
      body.querySelector('#in-del')?.addEventListener('click', () => deleteSelected());
      return;
    }

    // No object selected: show tool defaults + active document summary
    title.textContent = 'Properties';
    const cur = getCurrentPage();
    body.innerHTML = `
      <div class="insp-section">
        <div class="insp-title">Tool Defaults</div>
        <div class="insp-row"><label>Text Color</label><input id="td-col" type="color" class="insp-color" value="${tp.color}" /></div>
        <div class="insp-row"><label>Text Size</label><input id="td-fs" type="number" class="insp-input" style="width:64px" value="${tp.fontSize}" min="6" max="72" /></div>
        <div class="insp-row"><label>Highlight</label><input id="td-hl" type="color" class="insp-color" value="${tp.highlightColor}" /></div>
        <div class="insp-row"><label>Pen / Stroke</label><input id="td-sc" type="color" class="insp-color" value="${tp.drawColor}" /></div>
        <div class="insp-row"><label>Stroke Width (${tp.drawWidth}px)</label><input id="td-dw" type="range" class="insp-range" style="width:95px" min="1" max="12" step="0.5" value="${tp.drawWidth}" /></div>
        <div class="insp-row"><label>Redact Overlay</label><input id="td-rt" class="insp-input" style="width:110px" value="${tp.redactText}" placeholder="e.g. REDACTED" /></div>
      </div>
      <div class="insp-section">
        <div class="insp-title">Document Info</div>
        <div class="insp-row"><label>Pages</label><span>${state.pages.length}</span></div>
        <div class="insp-row"><label>File Size</label><span>${Engine.formatBytes(state.fileSizeBytes)}</span></div>
        <div class="insp-row"><label>Annotations</label><span>${countAllAnnotations()}</span></div>
        <div class="insp-row"><label>Rotation</label><span>${cur ? cur.rotation + '°' : '—'}</span></div>
        <button class="mini-btn" id="td-meta"><i data-lucide="info"></i> Edit Metadata</button>
      </div>
      <div class="insp-section">
        <div class="insp-title">Author Name</div>
        <input id="td-author" class="insp-input" value="${state.author}" placeholder="Used on stamps & notes" />
      </div>
    `;
    global.lucide?.createIcons({ nodes: [body] });
    body.querySelector('#td-col').oninput = (e) => tp.color = e.target.value;
    body.querySelector('#td-fs').onchange = (e) => tp.fontSize = Number(e.target.value) || 14;
    body.querySelector('#td-hl').oninput = (e) => tp.highlightColor = e.target.value;
    body.querySelector('#td-sc').oninput = (e) => { tp.drawColor = e.target.value; tp.strokeColor = e.target.value; };
    body.querySelector('#td-dw').oninput = (e) => { tp.drawWidth = Number(e.target.value); tp.strokeWidth = Number(e.target.value); };
    body.querySelector('#td-rt').oninput = (e) => tp.redactText = e.target.value;
    body.querySelector('#td-meta').onclick = () => Modals.openMetadataModal();
    body.querySelector('#td-author').onchange = (e) => global.AcroState.setAuthor(e.target.value);
  }

  function deleteSelected() {
    if (!state.selectedAnnot) return;
    const p = getPage(state.selectedAnnot.pageUid);
    if (!p) return;
    p.annotations = p.annotations.filter((a) => a.id !== state.selectedAnnot.annotId);
    state.selectedAnnot = null;
    pushHistory('Delete object');
    renderAllAnnotations();
    updateInspector();
  }

  function duplicateSelected() {
    if (!state.selectedAnnot) return;
    const p = getPage(state.selectedAnnot.pageUid);
    const a = getAnnotation(state.selectedAnnot.pageUid, state.selectedAnnot.annotId);
    if (!p || !a) return;
    const copy = global.AcroState.deepClone(a);
    copy.id = uid(a.type);
    copy.x = Math.min(0.9, (copy.x || 0) + 0.025);
    copy.y = Math.min(0.9, (copy.y || 0) + 0.025);
    p.annotations.push(copy);
    state.selectedAnnot = { pageUid: p.uid, annotId: copy.id };
    pushHistory('Duplicate object');
    renderAllAnnotations();
    updateInspector();
  }

  /* ===================== Document Search ===================== */
  async function runSearch(query) {
    state.searchQuery = query;
    state.searchMatches = [];
    state.searchActiveIdx = -1;
    const q = query.trim();
    if (!q) {
      renderSearchUI();
      state.pages.forEach((p) => { const w = pageWrappers.get(p.uid); if (w) Editor.renderSearchHighlights(w, p.uid); });
      return;
    }
    const needle = state.searchCaseSensitive ? q : q.toLowerCase();
    for (let i = 0; i < state.pages.length; i++) {
      const pe = state.pages[i];
      if (pe.blank) continue;
      const src = state.sources.get(pe.sourceId);
      const { runs } = await Engine.getPageTextRunsWithOcr(pe, src);
      for (const r of runs) {
        const hay = state.searchCaseSensitive ? r.str : r.str.toLowerCase();
        if (hay.includes(needle)) {
          state.searchMatches.push({ pageIndex: i, pageUid: pe.uid, x: r.x, y: r.y, w: r.w, h: r.h, snippet: r.str });
        }
      }
    }
    if (state.searchMatches.length) state.searchActiveIdx = 0;
    renderSearchUI();
    state.pages.forEach((p) => { const w = pageWrappers.get(p.uid); if (w) Editor.renderSearchHighlights(w, p.uid); });
    if (state.searchActiveIdx >= 0) jumpToSearchMatch(0);
  }

  function jumpToSearchMatch(idx) {
    if (!state.searchMatches.length) return;
    state.searchActiveIdx = (idx + state.searchMatches.length) % state.searchMatches.length;
    const m = state.searchMatches[state.searchActiveIdx];
    goToPage(m.pageIndex);
    state.pages.forEach((p) => { const w = pageWrappers.get(p.uid); if (w) Editor.renderSearchHighlights(w, p.uid); });
    renderSearchUI();
  }

  function renderSearchUI() {
    const n = state.searchMatches.length;
    const txt = n ? `${state.searchActiveIdx + 1}/${n}` : '0/0';
    $('#search-count').textContent = state.searchQuery ? txt : '';
    $('#find-bar-count').textContent = txt;
    $('#search-prev').disabled = $('#search-next').disabled = $('#search-redact-all').disabled = n === 0;
    $('#search-clear').hidden = !state.searchQuery;
    const list = $('#search-results-list');
    if (!state.searchQuery) { list.innerHTML = '<div class="empty-hint">Enter text to search across all pages.</div>'; return; }
    if (!n) { list.innerHTML = '<div class="empty-hint">No matches found.</div>'; return; }
    list.innerHTML = state.searchMatches.slice(0, 120).map((m, i) => `
      <div class="search-result-item ${i === state.searchActiveIdx ? 'active' : ''}" data-sm="${i}">
        <div class="sr-page"><span>Page ${m.pageIndex + 1}</span></div>
        <div class="sr-snippet">${m.snippet}</div>
      </div>
    `).join('');
    list.querySelectorAll('[data-sm]').forEach((el) => el.onclick = () => jumpToSearchMatch(Number(el.dataset.sm)));
  }

  /* ===================== Save & Print ===================== */
  async function savePdf(opts = {}) {
    if (!state.hasDoc) return;
    try {
      const redactCount = countAllAnnotations('redact');
      setLoading(true, redactCount && opts.applyRedactions !== false ? 'Applying redactions & saving PDF...' : 'Saving PDF...');
      const bytes = await Engine.exportPdf({
        applyRedactions: opts.applyRedactions ?? true,
        flattenForms: opts.flattenForms ?? state.flattenFormsOnExport,
        sanitizeMetadata: opts.sanitizeMetadata ?? false,
        onProgress: (msg) => $('#loading-text').textContent = msg,
      });
      const outName = state.fileName.replace(/\.pdf$/i, '') + (state.dirty ? '_edited.pdf' : '.pdf');
      Engine.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName);
      state.dirty = false;
      updateStatus();
      toast(`Saved ${outName} (${Engine.formatBytes(bytes.length)})`, 'success');
    } catch (err) {
      console.error(err);
      toast('Save failed: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function printPdf() {
    if (!state.hasDoc) return;
    try {
      setLoading(true, 'Preparing PDF for printing...');
      const bytes = await Engine.exportPdf({ applyRedactions: true });
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const w = window.open(url, '_blank');
      if (w) { w.addEventListener('load', () => { try { w.print(); } catch {} }); }
      else toast('Allow pop-ups to open print preview, or Save PDF to print.', 'warning');
    } catch (err) {
      toast('Print failed: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  /* ===================== Command Palette Registry ===================== */
  function buildCommands() {
    return [
      { label: 'Open PDF File', group: 'File', hint: 'Ctrl+O', icon: 'folder-open', run: () => $('#file-input-pdf').click() },
      { label: 'New Blank PDF', group: 'File', icon: 'file-plus-2', run: async () => loadPdfBytes(await Engine.createBlankPdfBytes('A4'), 'Blank_Document.pdf') },
      { label: 'Try Sample Multi-Page PDF', group: 'File', icon: 'sparkles', run: async () => loadPdfBytes(await Engine.createSamplePdfBytes(), 'AcroStudio_Demo.pdf') },
      { label: 'Save / Download PDF', group: 'File', hint: 'Ctrl+S', icon: 'download', run: () => savePdf() },
      { label: 'Find & Replace Text Across Entire PDF', group: 'Edit', icon: 'replace-all', run: () => Modals.openFindReplaceModal() },
      { label: 'Split Half (Cut 2-up Book Scans) / Alternate & Mix', group: 'Pages', icon: 'scissors', run: () => Modals.openSplitModal() },
      { label: 'Edit Existing PDF Text', group: 'Edit', icon: 'text-cursor-input', run: () => { if (state.hasDoc) { setMode('edit'); setTool('edit-text'); } } },
      { label: 'Add Text Box', group: 'Edit', hint: 'T', icon: 'type', run: () => { if (state.hasDoc) { setMode('edit'); setTool('text'); } } },
      { label: 'Insert Image', group: 'Edit', icon: 'image-plus', run: () => $('#file-input-image').click() },
      { label: 'Crop Page', group: 'Edit', icon: 'crop', run: () => { if (state.hasDoc) { setMode('edit'); setTool('crop'); } } },
      { label: 'Create / Place Signature', group: 'Sign', icon: 'signature', run: () => Modals.openSignatureModal() },
      { label: 'Add Approval Stamp', group: 'Sign', icon: 'stamp', run: () => Modals.openStampModal() },
      { label: 'Merge / Combine PDFs', group: 'Tools', icon: 'layers', run: () => Modals.openMergeModal() },
      { label: 'Images to PDF', group: 'Tools', icon: 'images', run: () => Modals.openImagesToPdfModal() },
      { label: 'Split / Extract Pages', group: 'Tools', icon: 'scissors', run: () => Modals.openSplitModal() },
      { label: 'Organize Pages Grid', group: 'Pages', icon: 'layout-grid', run: () => { if (state.hasDoc) setMode('organize'); } },
      { label: 'Search & Redact Sensitive Data', group: 'Protect', icon: 'scan-search', run: () => Modals.openSearchRedactModal() },
      { label: 'Apply Watermark', group: 'Enhance', icon: 'droplets', run: () => Modals.openWatermarkModal() },
      { label: 'Headers, Footers & Bates Numbering', group: 'Enhance', icon: 'panel-top', run: () => Modals.openHeaderFooterModal() },
      { label: 'Page Background Color', group: 'Enhance', icon: 'palette', run: () => Modals.openBackgroundModal() },
      { label: 'Google AI PDF Assistant (Summarize / Q&A / Translate / Vision OCR)', group: 'AI', icon: 'sparkles', run: () => global.AcroAI?.openAiAssistantModal() },
      { label: 'Accessibility & Print Preflight Checker', group: 'Protect', icon: 'clipboard-check', run: () => global.AcroPreflight?.openPreflightModal() },
      { label: 'Camera Document Scanner (Scan → Magic B&W → PDF)', group: 'Scan', icon: 'camera', run: () => global.AcroScanner?.openCameraScannerModal() },
      { label: 'GST & Invoice Auto-Extractor (→ Excel)', group: 'Tools', icon: 'receipt', run: () => global.AcroScanner?.openInvoiceExtractorModal() },
      { label: 'Cloud Sync & Sign In (Supabase Storage)', group: 'Cloud', icon: 'cloud', run: () => global.AcroCloud?.openCloudModal() },
      { label: 'Native Form Builder (Add Text/Checkbox/Dropdown Fields)', group: 'Forms', icon: 'text-cursor-input', run: () => global.AcroAdvanced?.openFormBuilderModal() },
      { label: 'QR Code Generator (URL / UPI / Text)', group: 'Edit', icon: 'qr-code', run: () => global.AcroAdvanced?.openQrCodeModal() },
      { label: 'SHA-256 Digital Integrity Seal & Verify', group: 'Protect', icon: 'shield-check', run: () => global.AcroAdvanced?.openIntegrityModal() },
      { label: 'Bookmarks / Outline Editor', group: 'Pages', icon: 'bookmark-plus', run: () => global.AcroAdvanced?.openBookmarkEditorModal() },
      { label: 'Batch Process PDFs (OCR, Compress, Watermark, Convert → ZIP)', group: 'Tools', icon: 'files', run: () => global.AcroProTools?.openBatchModal() },
      { label: 'Compare Two PDFs (Visual & Text Diff)', group: 'Tools', icon: 'git-compare-arrows', run: () => global.AcroProTools?.openCompareModal() },
      { label: 'PDF Templates & Fine Deskew (Straighten Scan)', group: 'Tools', icon: 'file-badge', run: () => global.AcroProTools?.openTemplatesAndDeskewModal() },
      { label: 'Switch Language (English / हिन्दी)', group: 'View', icon: 'languages', run: () => global.AcroI18n?.toggleLang() },
      { label: 'Converter Hub (Word, Excel, PPT, HTML & Image ↔ PDF)', group: 'Convert', icon: 'file-spreadsheet', run: () => Modals.openConverterHubModal() },
      { label: 'Excel → Image (PNG / JPG / WebP / ZIP)', group: 'Convert', icon: 'image', run: () => Modals.openConverterHubModal('excel2img') },
      { label: 'PDF → PowerPoint (.pptx)', group: 'Convert', icon: 'presentation', run: () => Modals.openConverterHubModal('pdf2pptx') },
      { label: 'HTML → PDF', group: 'Convert', icon: 'code-2', run: () => Modals.openConverterHubModal('html2pdf') },
      { label: 'Repair Damaged PDF', group: 'Optimize', icon: 'wrench', run: () => Modals.openRepairPdfModal() },
      { label: 'Split by Text Match (Keyword → ZIP)', group: 'Pages', icon: 'scissors', run: () => Modals.openSplitModal() },
      { label: 'Flip, Flatten, Delete Annotations, N-Up, Resize & Grayscale', group: 'Layout', icon: 'layout-template', run: () => Modals.openPrintToolsModal() },
      { label: 'OCR Text Recognition (Scan & OCR)', group: 'Enhance', icon: 'scan-text', run: () => Modals.openOcrModal() },
      { label: 'Compress / Optimize PDF', group: 'Enhance', icon: 'minimize-2', run: () => Modals.openCompressModal() },
      { label: 'Export to PNG / JPG / Text / Markdown', group: 'Export', icon: 'share', run: () => Modals.openExportModal() },
      { label: 'Edit Metadata / Sanitize PDF', group: 'Protect', icon: 'info', run: () => Modals.openMetadataModal() },
      { label: 'Toggle Dark / Light Theme', group: 'View', icon: 'sun', run: () => saveTheme(state.theme === 'dark' ? 'light' : 'dark') },
    ];
  }

  /* ===================== Wire Global Events & Shortcuts ===================== */
  function bindEvents() {
    // Theme & Language
    saveTheme(state.theme);
    $('#btn-theme').onclick = () => saveTheme(state.theme === 'dark' ? 'light' : 'dark');
    $('#btn-cloud-sync')?.addEventListener('click', () => global.AcroCloud?.openCloudModal());
    $('#btn-lang-toggle')?.addEventListener('click', () => global.AcroI18n?.toggleLang());

    // Top bar
    $('#btn-home').onclick = goHome;
    $('#btn-open').onclick = () => $('#file-input-pdf').click();
    $('#home-btn-open').onclick = () => $('#file-input-pdf').click();
    $('#home-drop-zone').onclick = (e) => { if (e.target.closest('button')) return; $('#file-input-pdf').click(); };
    $('#btn-new-blank').onclick = async () => loadPdfBytes(await Engine.createBlankPdfBytes('A4'), 'Blank_Document.pdf');
    $('#home-btn-blank').onclick = async () => loadPdfBytes(await Engine.createBlankPdfBytes('A4'), 'Blank_Document.pdf');
    $('#home-btn-sample').onclick = async () => loadPdfBytes(await Engine.createSamplePdfBytes(), 'AcroStudio_Demo.pdf');
    $('#btn-merge-top').onclick = () => Modals.openMergeModal();
    $('#btn-cmd-palette').onclick = () => Modals.openCommandPalette(buildCommands());
    $('#btn-shortcuts').onclick = () => Modals.openShortcutsModal();
    $('#btn-save-pdf').onclick = () => savePdf();
    $('#btn-export-modal').onclick = () => Modals.openExportModal();
    $('#btn-print').onclick = () => printPdf();

    $('#btn-undo').onclick = () => { if (undo()) { renderAllPages(); renderThumbnails(); updateInspector(); updateCommentsPanel(); toast('Undone', 'info'); } };
    $('#btn-redo').onclick = () => { if (redo()) { renderAllPages(); renderThumbnails(); updateInspector(); updateCommentsPanel(); toast('Redone', 'info'); } };

    // Home Category Filter Pills (iLovePDF-style, clean & sober)
    const toolsGrid = $('#home-tools-grid');
    const moreBtn = $('#btn-toggle-more-tools');
    if (toolsGrid) {
      $$('#home-cat-bar .cat-pill').forEach((pill) => pill.onclick = () => {
        const cat = pill.dataset.cat;
        $$('#home-cat-bar .cat-pill').forEach((p) => p.classList.toggle('active', p === pill));
        if (cat === 'all') {
          toolsGrid.classList.remove('filtered');
          $$('#home-tools-grid .tool-card').forEach((c) => c.classList.remove('cat-hidden'));
          if (moreBtn) moreBtn.hidden = false;
        } else {
          toolsGrid.classList.add('filtered');
          $$('#home-tools-grid .tool-card').forEach((c) => c.classList.toggle('cat-hidden', c.dataset.cat !== cat));
          if (moreBtn) moreBtn.hidden = true;
        }
      });
      if (moreBtn) {
        moreBtn.onclick = () => {
          const open = toolsGrid.classList.toggle('expanded');
          moreBtn.classList.toggle('open', open);
          moreBtn.querySelector('span').textContent = open ? 'Show fewer tools' : 'Show all tools';
        };
      }
    }

    // Home Quick Tool Cards
    $$('[data-home-action]').forEach((card) => card.onclick = async () => {
      const act = card.dataset.homeAction;
      if (act === 'combine') return Modals.openMergeModal();
      if (act === 'images-to-pdf') return Modals.openImagesToPdfModal();
      if (act === 'converter') return Modals.openConverterHubModal();
      if (act === 'html2pdf') return Modals.openConverterHubModal('html2pdf');
      if (act === 'repair') return Modals.openRepairPdfModal();
      if (act === 'batch') return global.AcroProTools?.openBatchModal();
      if (act === 'compare') return global.AcroProTools?.openCompareModal();
      if (act === 'templates') return global.AcroProTools?.openTemplatesAndDeskewModal();
      if (act === 'scanner') return global.AcroScanner?.openCameraScannerModal();
      if (!state.hasDoc) {
        const openSample = confirm('Open the interactive Demo PDF to try this tool right away?\n(Click Cancel to select your own PDF file instead.)');
        if (openSample) await loadPdfBytes(await Engine.createSamplePdfBytes(), 'AcroStudio_Demo.pdf');
        else return $('#file-input-pdf').click();
      }
      enterWorkspace();
      if (act === 'edit') setMode('edit');
      else if (act === 'pdf2pptx') Modals.openConverterHubModal('pdf2pptx');
      else if (act === 'split') Modals.openSplitModal();
      else if (act === 'organize') setMode('organize');
      else if (act === 'sign') setMode('sign');
      else if (act === 'redact') setMode('redact');
      else if (act === 'compress') Modals.openCompressModal();
      else if (act === 'watermark') Modals.openWatermarkModal();
      else if (act === 'ocr') Modals.openOcrModal();
      else if (act === 'print-tools') Modals.openPrintToolsModal();
      else if (act === 'invoice-extract') global.AcroScanner?.openInvoiceExtractorModal();
      else if (act === 'preflight') global.AcroPreflight?.openPreflightModal();
      else if (act === 'ai-assistant') global.AcroAI?.openAiAssistantModal();
    });

    // Mode tabs
    $$('.mode-tab').forEach((tab) => tab.onclick = () => setMode(tab.dataset.mode));

    // View modes
    $('#btn-view-continuous').onclick = () => { state.viewMode = 'continuous'; syncViewButtons(); renderAllPages(); };
    $('#btn-view-single').onclick = () => { state.viewMode = 'single'; syncViewButtons(); renderAllPages(); };
    $('#btn-view-two').onclick = () => { state.viewMode = 'two'; syncViewButtons(); renderAllPages(); };
    const syncViewButtons = () => {
      $('#btn-view-continuous').classList.toggle('active', state.viewMode === 'continuous');
      $('#btn-view-single').classList.toggle('active', state.viewMode === 'single');
      $('#btn-view-two').classList.toggle('active', state.viewMode === 'two');
    };
    $('#btn-night-read').onclick = () => {
      state.nightRead = !state.nightRead;
      $('#btn-night-read').classList.toggle('active', state.nightRead);
      $('#pages-container').classList.toggle('night-read', state.nightRead);
    };
    $('#btn-toggle-right').onclick = () => $('#right-sidebar').classList.toggle('collapsed');
    $('#btn-close-right').onclick = () => $('#right-sidebar').classList.add('collapsed');

    // Left sidebar rail & collapse
    $$('[data-sidepanel]').forEach((btn) => btn.onclick = () => {
      const target = btn.dataset.sidepanel;
      $$('[data-sidepanel]').forEach((b) => b.classList.toggle('active', b === btn));
      $$('.sidepanel').forEach((p) => p.classList.toggle('active', p.id === `panel-${target}`));
      $('#sidebar-drawer').hidden = false;
    });
    $('#btn-collapse-left').onclick = () => { $('#left-sidebar').hidden = true; $('#btn-expand-left').hidden = false; };
    $('#btn-expand-left').onclick = () => { $('#left-sidebar').hidden = false; $('#btn-expand-left').hidden = true; };

    $('#thumb-add-blank').onclick = () => insertBlankPage();
    $('#thumb-insert-pdf').onclick = () => $('#file-input-insert-pdf').click();
    $('#thumb-open-grid').onclick = () => setMode('organize');
    $('#btn-edit-bookmarks')?.addEventListener('click', () => global.AcroAdvanced?.openBookmarkEditorModal());
    $('#comment-filter').onchange = updateCommentsPanel;
    $('#btn-clear-page-annots').onclick = () => {
      const p = getCurrentPage();
      if (!p || !p.annotations.length) return;
      p.annotations = [];
      pushHistory('Clear page annotations');
      renderAllAnnotations();
    };

    // Search sidebar & quick find bar
    $('#btn-find-toggle').onclick = () => { $('#find-bar').hidden = false; $('#find-bar-input').focus(); $('#find-bar-input').select(); };
    $('#find-bar-close').onclick = () => { $('#find-bar').hidden = true; runSearch(''); };
    $('#find-bar-input').oninput = (e) => { $('#search-input').value = e.target.value; runSearch(e.target.value); };
    $('#find-bar-input').onkeydown = (e) => { if (e.key === 'Enter') jumpToSearchMatch(state.searchActiveIdx + (e.shiftKey ? -1 : 1)); if (e.key === 'Escape') $('#find-bar-close').click(); };
    $('#find-bar-prev').onclick = () => jumpToSearchMatch(state.searchActiveIdx - 1);
    $('#find-bar-next').onclick = () => jumpToSearchMatch(state.searchActiveIdx + 1);
    $('#search-input').oninput = (e) => { $('#find-bar-input').value = e.target.value; runSearch(e.target.value); };
    $('#search-case').onchange = (e) => { state.searchCaseSensitive = e.target.checked; runSearch($('#search-input').value); };
    $('#search-clear').onclick = () => { $('#search-input').value = ''; $('#find-bar-input').value = ''; runSearch(''); };
    $('#search-prev').onclick = () => jumpToSearchMatch(state.searchActiveIdx - 1);
    $('#search-next').onclick = () => jumpToSearchMatch(state.searchActiveIdx + 1);
    $('#search-redact-all').onclick = () => {
      if (!state.searchMatches.length) return;
      state.searchMatches.forEach((m) => {
        const pe = getPage(m.pageUid);
        pe?.annotations.push({ id: uid('redact'), type: 'redact', x: m.x, y: m.y, w: m.w, h: m.h, color: '#000000', text: 'REDACTED', textColor: '#ffffff', opacity: 1 });
      });
      pushHistory(`Redact ${state.searchMatches.length} match(es)`);
      renderAllAnnotations();
      toast(`Marked ${state.searchMatches.length} match(es) for permanent redaction`, 'success');
    };

    // Organize grid toolbar
    $('#org-select-all').onclick = () => { state.orgSelected = new Set(state.pages.map((_, i) => i)); renderOrganizeGrid(); };
    $('#org-select-none').onclick = () => { state.orgSelected.clear(); renderOrganizeGrid(); };
    $('#org-select-odd').onclick = () => { state.orgSelected = new Set(state.pages.map((_, i) => i).filter((i) => (i + 1) % 2 === 1)); renderOrganizeGrid(); };
    $('#org-select-even').onclick = () => { state.orgSelected = new Set(state.pages.map((_, i) => i).filter((i) => (i + 1) % 2 === 0)); renderOrganizeGrid(); };
    $('#org-select-invert').onclick = () => { const n = new Set(); state.pages.forEach((_, i) => { if (!state.orgSelected.has(i)) n.add(i); }); state.orgSelected = n; renderOrganizeGrid(); };
    $('#org-rotate-left').onclick = async () => { if (!state.orgSelected.size) return; state.orgSelected.forEach((i) => state.pages[i].rotation = (state.pages[i].rotation + 270) % 360); pushHistory('Rotate pages'); await renderAllPages(); renderThumbnails(); renderOrganizeGrid(); };
    $('#org-rotate-right').onclick = async () => { if (!state.orgSelected.size) return; state.orgSelected.forEach((i) => state.pages[i].rotation = (state.pages[i].rotation + 90) % 360); pushHistory('Rotate pages'); await renderAllPages(); renderThumbnails(); renderOrganizeGrid(); };
    $('#org-duplicate').onclick = () => { if (state.orgSelected.size) duplicatePages([...state.orgSelected]); };
    $('#org-delete').onclick = () => { if (state.orgSelected.size) deletePages([...state.orgSelected]); };
    $('#org-extract').onclick = async () => {
      if (!state.orgSelected.size) return toast('Select pages to extract', 'warning');
      const sub = [...state.orgSelected].sort((a, b) => a - b).map((i) => state.pages[i]);
      const bytes = await Engine.exportPdf({ pages: sub });
      Engine.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), state.fileName.replace(/\.pdf$/i, '') + '_selected.pdf');
      toast(`Extracted ${sub.length} page(s)`, 'success');
    };
    $('#org-insert-blank').onclick = () => insertBlankPage();
    $('#org-insert-pdf').onclick = () => $('#file-input-insert-pdf').click();
    $('#org-reverse').onclick = () => reversePages();
    $('#org-split').onclick = () => Modals.openSplitModal();
    $('#org-done').onclick = () => setMode('comment');

    // Status bar navigation & zoom
    $('#btn-prev-page').onclick = () => goToPage(state.currentPageIndex - 1);
    $('#btn-next-page').onclick = () => goToPage(state.currentPageIndex + 1);
    $('#page-num-input').onchange = (e) => goToPage((parseInt(e.target.value, 10) || 1) - 1);
    $('#btn-fit-width').onclick = fitWidth;
    $('#btn-fit-page').onclick = fitPage;
    $('#btn-zoom-in').onclick = () => setZoom(state.zoom + 0.15);
    $('#btn-zoom-out').onclick = () => setZoom(state.zoom - 0.15);
    $('#zoom-slider').oninput = (e) => setZoom(parseInt(e.target.value, 10) / 100);
    $('#zoom-select').onchange = (e) => setZoom(parseFloat(e.target.value));

    // Hand tool panning
    const vp = $('#pdf-viewport');
    let panning = false, panX = 0, panY = 0, panSL = 0, panST = 0;
    vp.addEventListener('pointerdown', (e) => {
      if (state.activeTool !== 'hand') return;
      panning = true; panX = e.clientX; panY = e.clientY; panSL = vp.scrollLeft; panST = vp.scrollTop;
    });
    window.addEventListener('pointermove', (e) => {
      if (!panning) return;
      vp.scrollLeft = panSL - (e.clientX - panX);
      vp.scrollTop = panST - (e.clientY - panY);
    });
    window.addEventListener('pointerup', () => { panning = false; });

    // Touch Pinch-to-Zoom for Android / Mobile
    let pinchDist = null, pinchStartZoom = 1;
    vp.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        pinchStartZoom = state.zoom;
      }
    }, { passive: true });
    vp.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchDist) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        const factor = d / pinchDist;
        state.zoom = Math.max(0.35, Math.min(3.0, pinchStartZoom * factor));
      }
    }, { passive: true });
    vp.addEventListener('touchend', (e) => {
      if (pinchDist && e.touches.length < 2) {
        pinchDist = null;
        setZoom(state.zoom);
      }
    });

    // File inputs
    $('#file-input-pdf').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      await loadPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name);
      e.target.value = '';
    };
    $('#file-input-insert-pdf').onchange = async (e) => {
      for (const f of e.target.files) await appendPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name);
      e.target.value = '';
    };
    $('#file-input-image').onchange = (e) => {
      const f = e.target.files[0]; if (!f) return;
      placeImageFile(f);
      e.target.value = '';
    };

    // Global drag & drop
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      dragCounter++;
      $('#global-drop-overlay').hidden = false;
    });
    window.addEventListener('dragleave', () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (!dragCounter) $('#global-drop-overlay').hidden = true;
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragCounter = 0;
      $('#global-drop-overlay').hidden = true;
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      if (files.length > 1) return Modals.openMergeModal(files);
      const f = files[0];
      if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        await loadPdfBytes(new Uint8Array(await f.arrayBuffer()), f.name);
      } else if (/\.docx?$/i.test(f.name)) {
        Modals.openConverterHubModal('word2pdf', f);
      } else if (/\.(xlsx?|csv)$/i.test(f.name)) {
        Modals.openConverterHubModal('excel2pdf', f);
      } else if (/^image\//.test(f.type)) {
        if (state.hasDoc) placeImageFile(f);
        else {
          const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
          const bytes = await Engine.createPdfFromImages([{ dataUrl }]);
          await loadPdfBytes(bytes, f.name.replace(/\.[^.]+$/, '') + '.pdf');
        }
      }
    });

    // Clipboard Paste Image onto PDF (Ctrl+V)
    window.addEventListener('paste', (e) => {
      if (!state.hasDoc || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      const items = e.clipboardData?.items || [];
      for (const it of items) {
        if (it.type.startsWith('image/')) {
          placeImageFile(it.getAsFile());
          e.preventDefault();
          break;
        }
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const inInput = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); return Modals.openCommandPalette(buildCommands()); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); return $('#file-input-pdf').click(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); return savePdf(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); return printPdf(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); if (state.hasDoc) { $('#find-bar').hidden = false; $('#find-bar-input').focus(); } return; }
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) { e.preventDefault(); return setZoom(state.zoom + 0.15); }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') { e.preventDefault(); return setZoom(state.zoom - 0.15); }
      if (e.key === 'Escape') {
        if (!$('#modal-root').hidden) return Modals.closeModal();
        state.selectedAnnot = null;
        state.editingAnnotId = null;
        setTool('select');
        renderAllAnnotations();
        updateInspector();
        return;
      }
      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); return $('#btn-undo').click(); }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); return $('#btn-redo').click(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); return duplicateSelected(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (state.selectedAnnot) { e.preventDefault(); deleteSelected(); } return; }

      // Arrow nudge selected object
      if (state.selectedAnnot && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const a = getAnnotation(state.selectedAnnot.pageUid, state.selectedAnnot.annotId);
        if (a) {
          e.preventDefault();
          const step = e.shiftKey ? 0.015 : 0.003;
          if (e.key === 'ArrowLeft') a.x -= step;
          if (e.key === 'ArrowRight') a.x += step;
          if (e.key === 'ArrowUp') a.y -= step;
          if (e.key === 'ArrowDown') a.y += step;
          renderAllAnnotations();
        }
        return;
      }

      if (!state.hasDoc) return;
      const k = e.key.toLowerCase();
      if (k === 'v') setTool('select');
      else if (k === 'h') setTool('hand');
      else if (k === 't') setTool('text');
      else if (k === 'p') setTool('draw');
      else if (k === 'm') setTool('highlight');
      else if (k === 'r') setTool('redact');
      else if (k === '?') Modals.openShortcutsModal();
    });

    // State bus listeners
    on('tool-change', (opts) => setTool(state.activeTool, !!opts?.keepEditing));
    on('selection-change', () => { updateInspector(); updateCommentsPanel(); });
    on('render-all-annots', () => renderAllAnnotations());
    on('render-annots', ({ pageUid }) => {
      const pe = getPage(pageUid);
      const w = pageWrappers.get(pageUid);
      if (pe && w) Editor.renderAnnotationsOnPage(w, pe, parseFloat(w.style.width) || 600, parseFloat(w.style.height) || 800);
      updateCommentsPanel();
      updateBanner();
      renderThumbnails();
    });
    on('effects-change', () => {
      state.pages.forEach((pe, i) => {
        const w = pageWrappers.get(pe.uid);
        if (w) Editor.renderEffectsPreview(w, pe, i, state.pages.length, parseFloat(w.style.width) || 600, parseFloat(w.style.height) || 800);
      });
      updateStatus();
    });
    on('history', () => updateStatus());
  }

  function placeImageFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        state.pendingImageStamp = { dataUrl: reader.result, kind: 'image', w: img.naturalWidth, h: img.naturalHeight };
        setTool('image');
        toast('Click anywhere on the PDF page to place your image', 'info');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* ===================== PWA Install Prompt & Offline Service Worker ===================== */
  function initPwa() {
    let deferredPrompt = null;
    const installBtn = $('#btn-install-pwa');

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (installBtn) installBtn.hidden = false;
    });

    installBtn?.addEventListener('click', async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      installBtn.hidden = true;
      if (outcome === 'accepted') toast('AcroStudio Pro installed!', 'success');
    });

    window.addEventListener('appinstalled', () => {
      if (installBtn) installBtn.hidden = true;
      deferredPrompt = null;
    });

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    }
  }

  /* ===================== Boot ===================== */
  function init() {
    refreshIcons();
    bindEvents();
    renderRecentFiles();
    initPwa();
    global.AcroCloud?.initCloud();
    global.AcroI18n?.applyLang();
  }

  global.AcroApp = {
    loadPdfBytes,
    savePdf,
    toast,
    setLoading,
    setMode,
    setTool,
    goToPage,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
