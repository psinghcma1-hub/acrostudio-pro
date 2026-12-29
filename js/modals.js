/* AcroStudio Pro — Rich Modals: Signature, Stamps, Merge, Split, Watermark, Headers/Footers, Compress, Export, Metadata, Search & Redact, Command Palette */
(function (global) {
  'use strict';

  const { state, uid, pushHistory, getPage, getAnnotation, emit, addSavedSignature, deleteSavedSignature } = global.AcroState;
  const { formatBytes, downloadBlob } = global.PdfEngine;

  const modalRoot = () => document.getElementById('modal-root');

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function closeModal() {
    const root = modalRoot();
    root.hidden = true;
    root.innerHTML = '';
  }

  function openModal(title, bodyHtml, footerHtml = '', sizeClass = '') {
    const root = modalRoot();
    root.innerHTML = `
      <div class="modal-card ${sizeClass}" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${title}</h3>
          <button class="mini-icon-btn" id="modal-close-x" title="Close (Esc)"><i data-lucide="x"></i></button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>
    `;
    root.hidden = false;
    root.querySelector('#modal-close-x')?.addEventListener('click', closeModal);
    root.onclick = (e) => { if (e.target === root) closeModal(); };
    global.lucide?.createIcons({ nodes: [root] });
    return root;
  }

  /* ===================== 1. Signature Studio Modal ===================== */
  function openSignatureModal(onPlaced) {
    let tab = 'draw';
    let penColor = '#111827';
    let penWidth = 2.6;
    let sigFont = "'Segoe Script', 'Brush Script MT', 'Comic Sans MS', cursive";
    let typedText = state.author || 'Your Name';
    let uploadedDataUrl = null;
    let hasDrawn = false;

    const renderSaved = () => {
      if (!state.savedSignatures.length) return '';
      return `
        <div class="form-field">
          <label>Saved Signatures (click to place)</label>
          <div class="sig-gallery">
            ${state.savedSignatures.map((s) => `
              <div class="sig-saved-item" data-use-sig="${s.id}">
                <img src="${s.dataUrl}" alt="${esc(s.label)}" />
                <button class="sig-saved-del" data-del-sig="${s.id}" title="Delete">&times;</button>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    };

    const body = `
      <div class="modal-tabs">
        <button class="modal-tab active" data-sigtab="draw">Draw</button>
        <button class="modal-tab" data-sigtab="type">Type</button>
        <button class="modal-tab" data-sigtab="upload">Upload Image</button>
      </div>

      <div id="sig-pane-draw">
        <div class="sig-pad-wrap">
          <canvas id="sig-canvas" width="600" height="220"></canvas>
          <div class="sig-baseline"></div>
        </div>
        <div class="insp-row" style="margin-top:8px">
          <div class="color-dot-group">
            ${['#111827', '#1d4ed8', '#b91c1c', '#0f766e'].map((c) => `<button class="color-swatch ${c === penColor ? 'active' : ''}" data-sigcol="${c}" style="background:${c}"></button>`).join('')}
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <label class="muted-sm">Stroke</label>
            <input type="range" id="sig-width" min="1.5" max="6" step="0.5" value="${penWidth}" style="width:80px" />
            <button class="mini-btn" id="sig-clear">Clear</button>
          </div>
        </div>
      </div>

      <div id="sig-pane-type" hidden>
        <div class="form-field">
          <label>Type your full name or initials</label>
          <input id="sig-type-input" class="insp-input" value="${esc(typedText)}" placeholder="Full Name" />
        </div>
        <div class="sig-type-preview" id="sig-type-preview" style="font-family:${sigFont};color:${penColor}">${esc(typedText)}</div>
        <div class="insp-grid-2">
          <div class="form-field">
            <label>Style</label>
            <select id="sig-font-select" class="insp-select">
              <option value="'Segoe Script', 'Brush Script MT', cursive">Script Elegant</option>
              <option value="'Brush Script MT', 'Segoe Script', cursive">Classic Brush</option>
              <option value="'Georgia', serif;font-style:italic">Formal Serif Italic</option>
              <option value="'Lucida Handwriting', 'Segoe Script', cursive">Handwritten</option>
            </select>
          </div>
          <div class="form-field">
            <label>Ink Color</label>
            <div class="color-dot-group" style="height:28px">
              ${['#111827', '#1d4ed8', '#b91c1c', '#0f766e'].map((c) => `<button class="color-swatch ${c === penColor ? 'active' : ''}" data-sigcol="${c}" style="background:${c}"></button>`).join('')}
            </div>
          </div>
        </div>
      </div>

      <div id="sig-pane-upload" hidden>
        <div class="drop-zone-card" id="sig-upload-zone" style="margin:0">
          <i data-lucide="image-plus"></i>
          <div><strong>Click to upload signature image</strong><span>PNG, JPG, or WebP (white background auto-removed)</span></div>
        </div>
        <input id="sig-file-input" type="file" accept="image/*" hidden />
        <label class="chk-sm" style="margin-top:8px"><input type="checkbox" id="sig-remove-bg" checked /> Automatically remove white background</label>
        <div id="sig-upload-preview" style="margin-top:8px;text-align:center"></div>
      </div>

      ${renderSaved()}
      <label class="chk-sm"><input type="checkbox" id="sig-save-gallery" checked /> Save to my browser signature gallery</label>
    `;

    const footer = `
      <button class="mini-btn" id="sig-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="sig-apply">Place Signature</button>
    `;
    const root = openModal('Create Signature', body, footer);

    // Canvas drawing
    const canvas = root.querySelector('#sig-canvas');
    const ctx = canvas.getContext('2d');
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    let drawing = false, lastX = 0, lastY = 0;

    const getPos = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (canvas.width / r.width), y: (e.clientY - r.top) * (canvas.height / r.height) };
    };
    canvas.onpointerdown = (e) => { drawing = true; hasDrawn = true; const p = getPos(e); lastX = p.x; lastY = p.y; canvas.setPointerCapture(e.pointerId); };
    canvas.onpointermove = (e) => {
      if (!drawing) return;
      const p = getPos(e);
      ctx.strokeStyle = penColor; ctx.lineWidth = penWidth;
      ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(p.x, p.y); ctx.stroke();
      lastX = p.x; lastY = p.y;
    };
    canvas.onpointerup = () => { drawing = false; };
    root.querySelector('#sig-clear').onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); hasDrawn = false; };
    root.querySelector('#sig-width').oninput = (e) => { penWidth = parseFloat(e.target.value); };

    // Tabs
    root.querySelectorAll('[data-sigtab]').forEach((btn) => {
      btn.onclick = () => {
        tab = btn.dataset.sigtab;
        root.querySelectorAll('[data-sigtab]').forEach((b) => b.classList.toggle('active', b === btn));
        root.querySelector('#sig-pane-draw').hidden = tab !== 'draw';
        root.querySelector('#sig-pane-type').hidden = tab !== 'type';
        root.querySelector('#sig-pane-upload').hidden = tab !== 'upload';
      };
    });

    // Color swatches
    root.querySelectorAll('[data-sigcol]').forEach((sw) => {
      sw.onclick = () => {
        penColor = sw.dataset.sigcol;
        root.querySelectorAll('[data-sigcol]').forEach((s) => s.classList.toggle('active', s.dataset.sigcol === penColor));
        root.querySelector('#sig-type-preview').style.color = penColor;
      };
    });

    // Type preview
    const typeInput = root.querySelector('#sig-type-input');
    const typePreview = root.querySelector('#sig-type-preview');
    typeInput.oninput = () => { typedText = typeInput.value; typePreview.textContent = typedText; };
    root.querySelector('#sig-font-select').onchange = (e) => {
      const val = e.target.value;
      sigFont = val.split(';')[0];
      typePreview.style.fontFamily = sigFont;
      typePreview.style.fontStyle = val.includes('italic') ? 'italic' : 'normal';
    };

    // Upload image
    const fileInput = root.querySelector('#sig-file-input');
    root.querySelector('#sig-upload-zone').onclick = () => fileInput.click();
    fileInput.onchange = () => {
      const file = fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          const maxW = 500;
          const sc = Math.min(1, maxW / img.width);
          c.width = img.width * sc; c.height = img.height * sc;
          const ictx = c.getContext('2d');
          ictx.drawImage(img, 0, 0, c.width, c.height);
          if (root.querySelector('#sig-remove-bg').checked) {
            const id = ictx.getImageData(0, 0, c.width, c.height);
            const d = id.data;
            for (let i = 0; i < d.length; i += 4) {
              if (d[i] > 215 && d[i + 1] > 215 && d[i + 2] > 215) d[i + 3] = 0;
            }
            ictx.putImageData(id, 0, 0);
          }
          uploadedDataUrl = c.toDataURL('image/png');
          root.querySelector('#sig-upload-preview').innerHTML = `<img src="${uploadedDataUrl}" style="max-height:90px;background:#fff;padding:8px;border-radius:6px" />`;
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };

    // Saved gallery actions
    root.querySelectorAll('[data-use-sig]').forEach((el) => {
      el.onclick = (e) => {
        if (e.target.dataset.delSig) return;
        const found = state.savedSignatures.find((s) => s.id === el.dataset.useSig);
        if (found) {
          finishPlace(found.dataUrl, 240, 86, false);
        }
      };
    });
    root.querySelectorAll('[data-del-sig]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        deleteSavedSignature(btn.dataset.delSig);
        btn.closest('.sig-saved-item').remove();
      };
    });

    const trimCanvas = (srcCanvas) => {
      const sctx = srcCanvas.getContext('2d');
      const { width, height } = srcCanvas;
      const data = sctx.getImageData(0, 0, width, height).data;
      let minX = width, minY = height, maxX = 0, maxY = 0, found = false;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (data[(y * width + x) * 4 + 3] > 10) {
            found = true;
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (!found) return null;
      const pad = 10;
      const tw = Math.min(width, maxX - minX + pad * 2);
      const th = Math.min(height, maxY - minY + pad * 2);
      const out = document.createElement('canvas');
      out.width = tw; out.height = th;
      out.getContext('2d').drawImage(srcCanvas, Math.max(0, minX - pad), Math.max(0, minY - pad), tw, th, 0, 0, tw, th);
      return { dataUrl: out.toDataURL('image/png'), w: tw, h: th };
    };

    const finishPlace = (dataUrl, w, h, shouldSave) => {
      if (shouldSave) addSavedSignature(dataUrl, typedText || 'Signature');
      state.pendingImageStamp = { dataUrl, kind: 'signature', w, h };
      state.activeTool = 'sign';
      emit('tool-change');
      closeModal();
      global.AcroApp?.toast('Click anywhere on the PDF page to place your signature', 'info');
      onPlaced?.();
    };

    root.querySelector('#sig-cancel').onclick = closeModal;
    root.querySelector('#sig-apply').onclick = () => {
      const save = root.querySelector('#sig-save-gallery').checked;
      if (tab === 'draw') {
        if (!hasDrawn) return global.AcroApp?.toast('Please draw your signature first', 'warning');
        const trimmed = trimCanvas(canvas);
        if (!trimmed) return global.AcroApp?.toast('Canvas is empty', 'warning');
        finishPlace(trimmed.dataUrl, trimmed.w, trimmed.h, save);
      } else if (tab === 'type') {
        const txt = (typeInput.value || '').trim();
        if (!txt) return global.AcroApp?.toast('Please type your name', 'warning');
        const c = document.createElement('canvas');
        c.width = 560; c.height = 140;
        const cctx = c.getContext('2d');
        cctx.fillStyle = penColor;
        cctx.font = `${typePreview.style.fontStyle === 'italic' ? 'italic ' : ''}62px ${sigFont}`;
        cctx.textBaseline = 'middle';
        cctx.fillText(txt, 16, 72);
        const trimmed = trimCanvas(c) || { dataUrl: c.toDataURL('image/png'), w: 300, h: 80 };
        finishPlace(trimmed.dataUrl, trimmed.w, trimmed.h, save);
      } else {
        if (!uploadedDataUrl) return global.AcroApp?.toast('Please upload an image first', 'warning');
        finishPlace(uploadedDataUrl, 240, 90, save);
      }
    };
  }

  /* ===================== 2. Stamp Picker Modal ===================== */
  const STAMP_PRESETS = [
    ['APPROVED', '#16a34a'], ['CONFIDENTIAL', '#dc2626'], ['DRAFT', '#2563eb'],
    ['FINAL', '#0f766e'], ['PAID', '#15803d'], ['VOID', '#b91c1c'],
    ['REVIEWED', '#7c3aed'], ['TOP SECRET', '#991b1b'], ['COPY', '#475569'],
    ['NOT APPROVED', '#ea580c'],
  ];

  function openStampModal() {
    const body = `
      <div class="stamp-grid">
        ${STAMP_PRESETS.map(([txt, col]) => `
          <button class="stamp-choice" data-st="${txt}" data-sc="${col}">
            <span class="stamp-preview-pill" style="color:${col}">${txt}</span>
          </button>
        `).join('')}
      </div>
      <div style="border-top:1px solid var(--border);padding-top:12px">
        <div class="insp-title" style="margin-bottom:8px">Custom Stamp</div>
        <div class="insp-grid-2">
          <div class="form-field"><label>Text</label><input id="custom-stamp-text" class="insp-input" value="SIGNED & VERIFIED" /></div>
          <div class="form-field"><label>Color</label><input id="custom-stamp-color" type="color" class="insp-input" style="height:32px;padding:2px" value="#16a34a" /></div>
        </div>
        <label class="chk-sm" style="margin-top:8px"><input type="checkbox" id="stamp-include-meta" checked /> Include author &amp; date below stamp</label>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="st-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="st-use-custom">Use Custom Stamp</button>
    `;
    const root = openModal('Choose or Create Stamp', body, footer);
    const pick = (text, color) => {
      const meta = root.querySelector('#stamp-include-meta').checked;
      state.pendingStampPreset = { text, color, meta };
      state.toolProps.stampText = text;
      state.toolProps.stampColor = color;
      state.toolProps.stampIncludeMeta = meta;
      state.activeTool = 'stamp';
      emit('tool-change');
      closeModal();
      global.AcroApp?.toast(`Click on any page to place "${text}" stamp`, 'info');
    };
    root.querySelectorAll('[data-st]').forEach((b) => { b.onclick = () => pick(b.dataset.st, b.dataset.sc); });
    root.querySelector('#st-cancel').onclick = closeModal;
    root.querySelector('#st-use-custom').onclick = () => {
      const t = root.querySelector('#custom-stamp-text').value.trim();
      if (!t) return;
      pick(t.toUpperCase(), root.querySelector('#custom-stamp-color').value);
    };
  }

  /* ===================== 3. Note & Link Editors ===================== */
  function openNoteEditor(pageUid, annotId) {
    const a = getAnnotation(pageUid, annotId);
    if (!a) return;
    const body = `
      <div class="form-field">
        <label>Author</label>
        <input id="note-author" class="insp-input" value="${esc(a.author || state.author)}" />
      </div>
      <div class="form-field">
        <label>Comment</label>
        <textarea id="note-text" class="insp-textarea" rows="5" placeholder="Write your review note...">${esc(a.text)}</textarea>
      </div>
      <div class="insp-row">
        <label>Marker Color</label>
        <div class="color-dot-group">
          ${['#fde047', '#86efac', '#93c5fd', '#fca5a5', '#f9a8d4'].map((c) => `<button class="color-swatch ${c === a.color ? 'active' : ''}" data-nc="${c}" style="background:${c}"></button>`).join('')}
        </div>
      </div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="note-del">Delete</button>
      <button class="mini-btn" id="note-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="note-save">Save Note</button>
    `;
    const root = openModal('Sticky Note Comment', body, footer, 'modal-sm');
    let col = a.color || '#fde047';
    root.querySelectorAll('[data-nc]').forEach((sw) => {
      sw.onclick = () => { col = sw.dataset.nc; root.querySelectorAll('[data-nc]').forEach((x) => x.classList.toggle('active', x === sw)); };
    });
    root.querySelector('#note-cancel').onclick = closeModal;
    root.querySelector('#note-del').onclick = () => {
      const p = getPage(pageUid);
      if (p) p.annotations = p.annotations.filter((x) => x.id !== annotId);
      pushHistory('Delete note');
      closeModal();
      emit('render-annots', { pageUid });
      emit('selection-change');
    };
    root.querySelector('#note-save').onclick = () => {
      a.author = root.querySelector('#note-author').value.trim() || 'User';
      a.text = root.querySelector('#note-text').value;
      a.color = col;
      pushHistory('Update sticky note');
      closeModal();
      emit('render-annots', { pageUid });
      emit('selection-change');
    };
    setTimeout(() => root.querySelector('#note-text')?.focus(), 20);
  }

  function openLinkEditor(pageUid, annotId) {
    const a = getAnnotation(pageUid, annotId);
    if (!a) return;
    const body = `
      <div class="form-field">
        <label>Destination URL or Page Number</label>
        <input id="link-url" class="insp-input" value="${esc(a.url)}" placeholder="https://example.com  OR  mailto:hi@site.com  OR  3" />
        <span class="form-hint">Enter a web URL (https://...), email (mailto:...), or a page number (e.g. 2) to jump inside the PDF.</span>
      </div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="link-del">Remove</button>
      <button class="mini-btn mini-btn-primary" id="link-save">Save Link</button>
    `;
    const root = openModal('Edit PDF Link', body, footer, 'modal-sm');
    root.querySelector('#link-del').onclick = () => {
      const p = getPage(pageUid);
      if (p) p.annotations = p.annotations.filter((x) => x.id !== annotId);
      pushHistory('Remove link');
      closeModal();
      emit('render-annots', { pageUid });
    };
    root.querySelector('#link-save').onclick = () => {
      a.url = root.querySelector('#link-url').value.trim();
      pushHistory('Update link');
      closeModal();
      emit('render-annots', { pageUid });
      global.AcroApp?.toast('Clickable link saved (active in exported PDF)', 'success');
    };
  }

  /* ===================== 4. Merge / Combine PDFs Modal ===================== */
  function openMergeModal(initialFiles = []) {
    const items = [];
    const addFiles = async (fileList) => {
      for (const file of fileList) {
        if (/^image\//.test(file.type)) {
          const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
          items.push({ id: uid('mf'), kind: 'image', name: file.name, size: file.size, pages: 1, dataUrl });
        } else if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          let pages = '?';
          try {
            const pdf = await global.PdfEngine.loadPdfJsDocument(buf);
            pages = pdf.numPages;
            pdf.destroy();
          } catch {}
          items.push({ id: uid('mf'), kind: 'pdf', name: file.name, size: file.size, pages, bytes: buf });
        }
      }
      renderList();
    };

    const body = `
      <div class="drop-zone-card" id="merge-add-zone" style="margin:0;padding:14px">
        <i data-lucide="plus-circle"></i>
        <div><strong>Click to add PDF files or images</strong><span>Drag rows to reorder before merging</span></div>
      </div>
      ${state.hasDoc ? `<button class="mini-btn" id="merge-add-current"><i data-lucide="file-plus"></i> Add Currently Open PDF (${esc(state.fileName)})</button>` : ''}
      <div id="merge-file-list" class="file-list"></div>
      <input id="merge-hidden-input" type="file" accept=".pdf,application/pdf,image/png,image/jpeg,image/webp" multiple hidden />
    `;
    const footer = `
      <button class="mini-btn" id="merge-cancel">Cancel</button>
      <button class="mini-btn" id="merge-download" disabled>Merge &amp; Download</button>
      <button class="mini-btn mini-btn-primary" id="merge-open" disabled>Merge &amp; Open in Editor</button>
    `;
    const root = openModal('Merge / Combine PDFs & Images', body, footer, 'modal-lg');

    const listEl = root.querySelector('#merge-file-list');
    let dragIdx = null;
    const renderList = () => {
      root.querySelector('#merge-download').disabled = items.length === 0;
      root.querySelector('#merge-open').disabled = items.length === 0;
      if (!items.length) {
        listEl.innerHTML = `<div class="empty-hint">No files added yet. Add 2 or more PDFs or images to combine them.</div>`;
        return;
      }
      listEl.innerHTML = items.map((it, idx) => `
        <div class="file-list-item" draggable="true" data-midx="${idx}">
          <i data-lucide="${it.kind === 'image' ? 'image' : 'file-text'}"></i>
          <div class="file-list-info"><strong>${esc(it.name)}</strong><span>${it.pages} page(s) • ${formatBytes(it.size)}</span></div>
          <button class="mini-icon-btn" data-mup="${idx}" title="Move Up"><i data-lucide="arrow-up"></i></button>
          <button class="mini-icon-btn" data-mdown="${idx}" title="Move Down"><i data-lucide="arrow-down"></i></button>
          <button class="mini-icon-btn" data-mdel="${idx}" title="Remove"><i data-lucide="trash-2"></i></button>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [listEl] });
      listEl.querySelectorAll('[data-mup]').forEach((b) => b.onclick = () => {
        const i = Number(b.dataset.mup); if (i > 0) { [items[i - 1], items[i]] = [items[i], items[i - 1]]; renderList(); }
      });
      listEl.querySelectorAll('[data-mdown]').forEach((b) => b.onclick = () => {
        const i = Number(b.dataset.mdown); if (i < items.length - 1) { [items[i + 1], items[i]] = [items[i], items[i + 1]]; renderList(); }
      });
      listEl.querySelectorAll('[data-mdel]').forEach((b) => b.onclick = () => { items.splice(Number(b.dataset.mdel), 1); renderList(); });
      listEl.querySelectorAll('.file-list-item').forEach((row) => {
        row.ondragstart = () => { dragIdx = Number(row.dataset.midx); };
        row.ondragover = (e) => { e.preventDefault(); row.classList.add('drag-over'); };
        row.ondragleave = () => row.classList.remove('drag-over');
        row.ondrop = (e) => {
          e.preventDefault(); row.classList.remove('drag-over');
          const to = Number(row.dataset.midx);
          if (dragIdx !== null && dragIdx !== to) {
            const [moved] = items.splice(dragIdx, 1);
            items.splice(to, 0, moved);
            renderList();
          }
          dragIdx = null;
        };
      });
    };

    const hidden = root.querySelector('#merge-hidden-input');
    root.querySelector('#merge-add-zone').onclick = () => hidden.click();
    root.querySelector('#merge-add-current')?.addEventListener('click', async () => {
      try {
        global.AcroApp?.setLoading(true, 'Adding current PDF...');
        const bytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
        items.push({ id: uid('mf'), kind: 'pdf', name: state.fileName, size: bytes.length, pages: state.pages.length, bytes });
        renderList();
      } catch (err) {
        global.AcroApp?.toast('Could not add current PDF: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    });
    hidden.onchange = () => { addFiles(hidden.files); hidden.value = ''; };
    root.querySelector('#merge-cancel').onclick = closeModal;

    const runMerge = async (openInEditor) => {
      try {
        global.AcroApp?.setLoading(true, 'Combining files...');
        const bytes = await global.PdfEngine.mergeFilesToPdfBytes(items);
        if (openInEditor) {
          closeModal();
          await global.AcroApp?.loadPdfBytes(bytes, 'Combined_Document.pdf');
          global.AcroApp?.toast('Files combined successfully!', 'success');
        } else {
          downloadBlob(new Blob([bytes], { type: 'application/pdf' }), 'Combined_Document.pdf');
          global.AcroApp?.toast(`Downloaded Combined_Document.pdf (${formatBytes(bytes.length)})`, 'success');
          closeModal();
        }
      } catch (err) {
        global.AcroApp?.toast('Failed to combine files: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };
    root.querySelector('#merge-open').onclick = () => runMerge(true);
    root.querySelector('#merge-download').onclick = () => runMerge(false);
    renderList();
    if (initialFiles.length) addFiles(initialFiles);
  }

  /* ===================== 5. Images to PDF Modal ===================== */
  function openImagesToPdfModal() {
    const items = [];
    const body = `
      <div class="drop-zone-card" id="i2p-add" style="margin:0;padding:14px">
        <i data-lucide="images"></i>
        <div><strong>Select JPG, PNG, or WebP images</strong><span>Converts into a multi-page PDF</span></div>
      </div>
      <div id="i2p-list" class="file-list"></div>
      <div class="insp-grid-3">
        <div class="form-field"><label>Page Size</label><select id="i2p-size" class="insp-select"><option value="A4">A4</option><option value="Letter">Letter</option><option value="Legal">Legal</option><option value="fit">Fit to Image</option></select></div>
        <div class="form-field"><label>Orientation</label><select id="i2p-orient" class="insp-select"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></div>
        <div class="form-field"><label>Margin (pt)</label><input id="i2p-margin" type="number" class="insp-input" value="24" min="0" max="100" /></div>
      </div>
      <input id="i2p-input" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden />
    `;
    const footer = `
      <button class="mini-btn" id="i2p-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="i2p-create" disabled>Create &amp; Open PDF</button>
    `;
    const root = openModal('Convert Images to PDF', body, footer);
    const list = root.querySelector('#i2p-list');
    const render = () => {
      root.querySelector('#i2p-create').disabled = items.length === 0;
      list.innerHTML = items.length
        ? items.map((it, i) => `<div class="file-list-item"><img src="${it.dataUrl}" style="width:32px;height:32px;object-fit:cover;border-radius:4px"/><div class="file-list-info"><strong>${esc(it.name)}</strong><span>${formatBytes(it.size)}</span></div><button class="mini-icon-btn" data-idel="${i}"><i data-lucide="x"></i></button></div>`).join('')
        : '<div class="empty-hint">No images selected yet.</div>';
      global.lucide?.createIcons({ nodes: [list] });
      list.querySelectorAll('[data-idel]').forEach((b) => b.onclick = () => { items.splice(Number(b.dataset.idel), 1); render(); });
    };
    const inp = root.querySelector('#i2p-input');
    root.querySelector('#i2p-add').onclick = () => inp.click();
    inp.onchange = async () => {
      for (const f of inp.files) {
        const dataUrl = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
        items.push({ name: f.name, size: f.size, dataUrl });
      }
      render();
      inp.value = '';
    };
    root.querySelector('#i2p-cancel').onclick = closeModal;
    root.querySelector('#i2p-create').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Creating PDF from images...');
        const bytes = await global.PdfEngine.createPdfFromImages(items, {
          pageSize: root.querySelector('#i2p-size').value,
          orientation: root.querySelector('#i2p-orient').value,
          margin: Number(root.querySelector('#i2p-margin').value) || 0,
        });
        closeModal();
        await global.AcroApp?.loadPdfBytes(bytes, 'Images_Document.pdf');
        global.AcroApp?.toast('PDF created from images!', 'success');
      } catch (err) {
        global.AcroApp?.toast('Error: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };
    render();
  }

  /* ===================== 6. Split & Extract Pages Modal ===================== */
  function openSplitModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const total = state.pages.length;
    const body = `
      <div class="form-field">
        <label>Split Mode</label>
        <select id="split-mode" class="insp-select">
          <option value="range">Custom page range (e.g. 1-2, 4)</option>
          <option value="every">Split every N pages (into ZIP)</option>
          <option value="each">Each page as its own PDF (ZIP)</option>
          <option value="odd">Extract Odd pages only</option>
          <option value="even">Extract Even pages only</option>
          <option value="size">Split by Max File Size (MB → ZIP)</option>
          <option value="text">Split by Text Match (Keyword → ZIP)</option>
          <option value="bookmarks">Split by Bookmarks (→ ZIP)</option>
          <option value="half-v">Split Half Vertically (2-up Book Scans)</option>
          <option value="half-h">Split Half Horizontally (Top / Bottom)</option>
          <option value="alternate">Alternate &amp; Mix (Odd + Reversed Even)</option>
        </select>
      </div>
      <div class="form-field" id="split-range-wrap">
        <label>Pages (1–${total})</label>
        <input id="split-range" class="insp-input" value="1-${Math.min(2, total)}" placeholder="e.g. 1-3, 5" />
      </div>
      <div class="form-field" id="split-every-wrap" hidden>
        <label>Pages per split file</label>
        <input id="split-every" type="number" class="insp-input" value="2" min="1" max="${total}" />
      </div>
      <div class="form-field" id="split-size-wrap" hidden>
        <label>Target Max Size per PDF (MB)</label>
        <input id="split-size-mb" type="number" class="insp-input" value="2" min="0.2" step="0.5" max="100" />
      </div>
      <div class="form-field" id="split-text-wrap" hidden>
        <label>Start new PDF whenever a page contains this text</label>
        <input id="split-text-query" class="insp-input" placeholder="e.g. Invoice # or CONFIDENTIAL or Chapter" />
      </div>
      <div id="split-alt-wrap" hidden style="display:flex;flex-direction:column;gap:8px">
        <div class="form-field">
          <label>Back-side / Even PDF to interleave with active PDF</label>
          <input id="split-alt-file" type="file" accept=".pdf,application/pdf" class="insp-input" />
        </div>
        <label class="chk-sm"><input type="checkbox" id="split-alt-rev" checked /> Reverse back-side pages (standard duplex stack)</label>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="split-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="split-go">Split &amp; Download</button>
    `;
    const root = openModal('Split, Half-Cut & Alternate Mix', body, footer, 'modal-sm');
    const modeSel = root.querySelector('#split-mode');
    modeSel.onchange = () => {
      root.querySelector('#split-range-wrap').hidden = modeSel.value !== 'range';
      root.querySelector('#split-every-wrap').hidden = modeSel.value !== 'every';
      root.querySelector('#split-size-wrap').hidden = modeSel.value !== 'size';
      root.querySelector('#split-text-wrap').hidden = modeSel.value !== 'text';
      root.querySelector('#split-alt-wrap').hidden = modeSel.value !== 'alternate';
    };
    root.querySelector('#split-cancel').onclick = closeModal;
    root.querySelector('#split-go').onclick = async () => {
      const mode = modeSel.value;
      const base = state.fileName.replace(/\.pdf$/i, '');
      try {
        global.AcroApp?.setLoading(true, 'Processing PDF split...');
        if (mode === 'range' || mode === 'odd' || mode === 'even') {
          const rStr = mode === 'range' ? root.querySelector('#split-range').value : mode;
          const idxs = [...global.PdfEngine.parsePageRanges(rStr, total)].sort((a, b) => a - b);
          if (!idxs.length) throw new Error('No valid pages matched');
          const subPages = idxs.map((i) => state.pages[i]);
          const bytes = await global.PdfEngine.exportPdf({ pages: subPages });
          downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_extracted.pdf`);
          global.AcroApp?.toast(`Extracted ${idxs.length} page(s)!`, 'success');
        } else if (mode === 'half-v' || mode === 'half-h') {
          const curBytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
          const bytes = await global.PdfEngine.splitPagesInHalfBytes(curBytes, mode === 'half-h' ? 'horizontal' : 'vertical');
          downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_halves.pdf`);
          global.AcroApp?.toast('Split pages in half successfully!', 'success');
        } else if (mode === 'alternate') {
          const f = root.querySelector('#split-alt-file').files?.[0];
          if (!f) throw new Error('Select a second PDF to interleave with.');
          const curBytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
          const backBytes = new Uint8Array(await f.arrayBuffer());
          const rev = root.querySelector('#split-alt-rev').checked;
          const bytes = await global.PdfEngine.alternateMixPdfsBytes(curBytes, backBytes, rev);
          downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_mixed.pdf`);
          global.AcroApp?.toast('Alternated & mixed PDFs successfully!', 'success');
        } else if (mode === 'text') {
          const kw = root.querySelector('#split-text-query').value.trim().toLowerCase();
          if (!kw) throw new Error('Enter a keyword or phrase to split by.');
          const groups = [];
          let cur = [];
          for (let i = 0; i < total; i++) {
            const pe = state.pages[i];
            const src = state.sources.get(pe.sourceId);
            const { runs } = await global.PdfEngine.getPageTextRunsWithOcr(pe, src);
            const txt = (runs || []).map((r) => r.str || r.text || '').join(' ').toLowerCase();
            if (txt.includes(kw) && cur.length > 0) {
              groups.push(cur);
              cur = [pe];
            } else {
              cur.push(pe);
            }
          }
          if (cur.length) groups.push(cur);
          if (groups.length === 1) throw new Error(`Only 1 group found for "${kw}". Try a different keyword.`);
          const zip = new global.JSZip();
          for (let g = 0; g < groups.length; g++) {
            const b = await global.PdfEngine.exportPdf({ pages: groups[g] });
            zip.file(`${base}_sec${String(g + 1).padStart(2, '0')}.pdf`, b);
          }
          downloadBlob(await zip.generateAsync({ type: 'blob' }), `${base}_split_by_text.zip`);
          global.AcroApp?.toast(`Split into ${groups.length} PDF(s) by "${kw}"!`, 'success');
        } else if (mode === 'size') {
          const maxBytes = Math.max(100000, (parseFloat(root.querySelector('#split-size-mb').value) || 2) * 1024 * 1024);
          const zip = new global.JSZip();
          let chunk = [], part = 1;
          for (let i = 0; i < total; i++) {
            const candidate = [...chunk, state.pages[i]];
            const bytes = await global.PdfEngine.exportPdf({ pages: candidate });
            if (chunk.length > 0 && bytes.length > maxBytes) {
              const prevBytes = await global.PdfEngine.exportPdf({ pages: chunk });
              zip.file(`${base}_part${String(part++).padStart(2, '0')}.pdf`, prevBytes);
              chunk = [state.pages[i]];
            } else {
              chunk = candidate;
            }
          }
          if (chunk.length) {
            const finalBytes = await global.PdfEngine.exportPdf({ pages: chunk });
            zip.file(`${base}_part${String(part++).padStart(2, '0')}.pdf`, finalBytes);
          }
          const blob = await zip.generateAsync({ type: 'blob' });
          downloadBlob(blob, `${base}_by_size.zip`);
          global.AcroApp?.toast(`Created ZIP with ${part - 1} size-limited PDF(s)!`, 'success');
        } else if (mode === 'bookmarks') {
          const bms = (state.customBookmarks || []).slice().sort((a, b) => a.pageIndex - b.pageIndex);
          if (!bms.length) throw new Error('No bookmarks found. Add bookmarks first via the Bookmarks panel (+ button).');
          const starts = [...new Set([0, ...bms.map((b) => Math.max(0, Math.min(total - 1, b.pageIndex)))])].sort((a, b) => a - b);
          const zip = new global.JSZip();
          for (let s = 0; s < starts.length; s++) {
            const lo = starts[s];
            const hi = s + 1 < starts.length ? starts[s + 1] : total;
            const label = (bms.find((b) => b.pageIndex === lo)?.title || `Section_${s + 1}`).replace(/[^\w\-]+/g, '_').slice(0, 40);
            const bytes = await global.PdfEngine.exportPdf({ pages: state.pages.slice(lo, hi) });
            zip.file(`${String(s + 1).padStart(2, '0')}_${label}.pdf`, bytes);
          }
          const blob = await zip.generateAsync({ type: 'blob' });
          downloadBlob(blob, `${base}_by_bookmarks.zip`);
          global.AcroApp?.toast(`Split into ${starts.length} PDF(s) by bookmarks!`, 'success');
        } else {
          const step = mode === 'each' ? 1 : Math.max(1, parseInt(root.querySelector('#split-every').value, 10) || 1);
          const zip = new global.JSZip();
          let part = 1;
          for (let i = 0; i < total; i += step) {
            const chunk = state.pages.slice(i, i + step);
            const bytes = await global.PdfEngine.exportPdf({ pages: chunk });
            zip.file(`${base}_part${String(part++).padStart(2, '0')}.pdf`, bytes);
          }
          const blob = await zip.generateAsync({ type: 'blob' });
          downloadBlob(blob, `${base}_split.zip`);
          global.AcroApp?.toast(`Created ZIP with ${part - 1} PDF files!`, 'success');
        }
        closeModal();
      } catch (err) {
        global.AcroApp?.toast(err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };
  }

  /* ===================== 7. Watermark Modal ===================== */
  function openWatermarkModal() {
    const wm = state.effects.watermark;
    const body = `
      <div class="wm-preview-box" id="wm-prev">
        <div class="wm-fake-lines"><div style="width:70%"></div><div style="width:92%"></div><div style="width:84%"></div><div style="width:60%"></div><div style="width:88%"></div><div style="width:78%"></div></div>
        <span id="wm-prev-text" style="font-weight:900;white-space:nowrap;pointer-events:none">${esc(wm.text)}</span>
      </div>
      <div class="insp-row"><label class="chk-sm"><input type="checkbox" id="wm-enable" ${wm.enabled ? 'checked' : ''} /> Enable watermark on document</label></div>
      <div class="insp-grid-2">
        <div class="form-field"><label>Text</label><input id="wm-text" class="insp-input" value="${esc(wm.text)}" /></div>
        <div class="form-field"><label>Color</label><input id="wm-color" type="color" class="insp-input" style="height:31px;padding:2px" value="${wm.color}" /></div>
      </div>
      <div class="insp-grid-3">
        <div class="form-field"><label>Opacity (<span id="wm-op-v">${Math.round(wm.opacity * 100)}</span>%)</label><input id="wm-op" type="range" min="0.05" max="0.9" step="0.05" value="${wm.opacity}" /></div>
        <div class="form-field"><label>Angle (<span id="wm-ang-v">${wm.angle}</span>&deg;)</label><input id="wm-ang" type="range" min="-90" max="90" step="1" value="${wm.angle}" /></div>
        <div class="form-field"><label>Size (<span id="wm-sz-v">${wm.fontSize}</span>pt)</label><input id="wm-sz" type="range" min="18" max="120" step="2" value="${wm.fontSize}" /></div>
      </div>
      <div class="insp-grid-2">
        <div class="form-field"><label>Pages</label><input id="wm-range" class="insp-input" value="${esc(wm.range)}" placeholder="all, odd, even, or 1-3" /></div>
        <div class="form-field" style="justify-content:flex-end"><label class="chk-sm"><input type="checkbox" id="wm-tile" ${wm.tile ? 'checked' : ''} /> Tile across entire page</label></div>
      </div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="wm-remove">Remove</button>
      <button class="mini-btn" id="wm-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="wm-apply">Apply Watermark</button>
    `;
    const root = openModal('Watermark Settings', body, footer);
    const updatePrev = () => {
      const el = root.querySelector('#wm-prev-text');
      el.textContent = root.querySelector('#wm-text').value || 'WATERMARK';
      el.style.color = root.querySelector('#wm-color').value;
      const op = root.querySelector('#wm-op').value;
      const ang = root.querySelector('#wm-ang').value;
      const sz = root.querySelector('#wm-sz').value;
      el.style.opacity = op;
      el.style.transform = `rotate(${ang}deg)`;
      el.style.fontSize = `${Math.round(sz * 0.55)}px`;
      root.querySelector('#wm-op-v').textContent = Math.round(op * 100);
      root.querySelector('#wm-ang-v').textContent = ang;
      root.querySelector('#wm-sz-v').textContent = sz;
    };
    ['#wm-text', '#wm-color', '#wm-op', '#wm-ang', '#wm-sz'].forEach((sel) => root.querySelector(sel).oninput = updatePrev);
    updatePrev();

    root.querySelector('#wm-cancel').onclick = closeModal;
    root.querySelector('#wm-remove').onclick = () => {
      wm.enabled = false;
      pushHistory('Remove watermark');
      emit('effects-change');
      closeModal();
    };
    root.querySelector('#wm-apply').onclick = () => {
      wm.enabled = true;
      wm.type = 'text';
      wm.text = root.querySelector('#wm-text').value.trim() || 'CONFIDENTIAL';
      wm.color = root.querySelector('#wm-color').value;
      wm.opacity = parseFloat(root.querySelector('#wm-op').value);
      wm.angle = parseInt(root.querySelector('#wm-ang').value, 10);
      wm.fontSize = parseInt(root.querySelector('#wm-sz').value, 10);
      wm.range = root.querySelector('#wm-range').value.trim() || 'all';
      wm.tile = root.querySelector('#wm-tile').checked;
      pushHistory('Apply watermark');
      emit('effects-change');
      closeModal();
      global.AcroApp?.toast('Watermark applied! Visible live & in saved PDF.', 'success');
    };
  }

  /* ===================== 8. Headers, Footers & Bates Modal ===================== */
  function openHeaderFooterModal() {
    const hf = state.effects.headerFooter;
    const body = `
      <div class="form-field">
        <label>Click any token pill to insert into the last focused box</label>
        <div class="token-pills">
          ${['{page}', '{total}', '{date}', '{title}', '{bates}'].map((t) => `<span class="token-pill" data-tok="${t}">${t}</span>`).join('')}
        </div>
      </div>
      <div class="insp-title">Header</div>
      <div class="hf-grid">
        <input id="hf-tl" class="insp-input" placeholder="Top Left" value="${esc(hf.topLeft)}" />
        <input id="hf-tc" class="insp-input" placeholder="Top Center" value="${esc(hf.topCenter)}" />
        <input id="hf-tr" class="insp-input" placeholder="Top Right" value="${esc(hf.topRight)}" />
      </div>
      <div class="insp-title">Footer</div>
      <div class="hf-grid">
        <input id="hf-bl" class="insp-input" placeholder="Bottom Left" value="${esc(hf.bottomLeft)}" />
        <input id="hf-bc" class="insp-input" placeholder="Bottom Center" value="${esc(hf.bottomCenter)}" />
        <input id="hf-br" class="insp-input" placeholder="Bottom Right" value="${esc(hf.bottomRight)}" />
      </div>
      <div class="insp-grid-3">
        <div class="form-field"><label>Font Size</label><input id="hf-fs" type="number" class="insp-input" value="${hf.fontSize}" min="6" max="24" /></div>
        <div class="form-field"><label>Color</label><input id="hf-col" type="color" class="insp-input" style="height:31px;padding:2px" value="${hf.color}" /></div>
        <div class="form-field"><label>Margin (pt)</label><input id="hf-m" type="number" class="insp-input" value="${hf.margin}" min="8" max="90" /></div>
      </div>
      <div class="insp-title">Bates Numbering (used by {bates})</div>
      <div class="insp-grid-3">
        <div class="form-field"><label>Prefix</label><input id="hf-bp" class="insp-input" value="${esc(hf.batesPrefix)}" /></div>
        <div class="form-field"><label>Start #</label><input id="hf-bs" type="number" class="insp-input" value="${hf.batesStart}" min="0" /></div>
        <div class="form-field"><label>Digits</label><input id="hf-bd" type="number" class="insp-input" value="${hf.batesDigits}" min="1" max="10" /></div>
      </div>
      <div class="form-field"><label>Page Range</label><input id="hf-range" class="insp-input" value="${esc(hf.range)}" placeholder="all, odd, even, or 1-5" /></div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="hf-remove">Remove</button>
      <button class="mini-btn" id="hf-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="hf-apply">Apply Headers / Footers</button>
    `;
    const root = openModal('Headers, Footers & Bates Numbering', body, footer, 'modal-lg');
    let lastInput = root.querySelector('#hf-bc');
    root.querySelectorAll('.hf-grid input').forEach((inp) => inp.onfocus = () => { lastInput = inp; });
    root.querySelectorAll('[data-tok]').forEach((p) => p.onclick = () => {
      if (!lastInput) return;
      lastInput.value += p.dataset.tok;
      lastInput.focus();
    });
    root.querySelector('#hf-cancel').onclick = closeModal;
    root.querySelector('#hf-remove').onclick = () => { hf.enabled = false; pushHistory('Remove header/footer'); emit('effects-change'); closeModal(); };
    root.querySelector('#hf-apply').onclick = () => {
      Object.assign(hf, {
        enabled: true,
        topLeft: root.querySelector('#hf-tl').value,
        topCenter: root.querySelector('#hf-tc').value,
        topRight: root.querySelector('#hf-tr').value,
        bottomLeft: root.querySelector('#hf-bl').value,
        bottomCenter: root.querySelector('#hf-bc').value,
        bottomRight: root.querySelector('#hf-br').value,
        fontSize: parseInt(root.querySelector('#hf-fs').value, 10) || 9,
        color: root.querySelector('#hf-col').value,
        margin: parseInt(root.querySelector('#hf-m').value, 10) || 26,
        batesPrefix: root.querySelector('#hf-bp').value,
        batesStart: parseInt(root.querySelector('#hf-bs').value, 10) || 1,
        batesDigits: parseInt(root.querySelector('#hf-bd').value, 10) || 6,
        range: root.querySelector('#hf-range').value.trim() || 'all',
      });
      pushHistory('Apply header & footer');
      emit('effects-change');
      closeModal();
      global.AcroApp?.toast('Headers & footers applied!', 'success');
    };
  }

  /* ===================== 9. Page Background Modal ===================== */
  function openBackgroundModal() {
    const bg = state.effects.background;
    const body = `
      <div class="insp-row">
        <label>Background Color</label>
        <input id="bg-color" type="color" class="insp-color" value="${bg.color}" />
      </div>
      <div class="color-dot-group">
        ${['#ffffff', '#fffef5', '#f5f0e1', '#eff6ff', '#f0fdf4', '#fdf2f8', '#f1f5f9'].map((c) => `<button class="color-swatch" data-bgsw="${c}" style="background:${c};border-color:#94a3b8"></button>`).join('')}
      </div>
      <div class="form-field"><label>Page Range</label><input id="bg-range" class="insp-input" value="${esc(bg.range)}" placeholder="all" /></div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="bg-remove">Reset</button>
      <button class="mini-btn mini-btn-primary" id="bg-apply">Apply Background</button>
    `;
    const root = openModal('Page Background', body, footer, 'modal-sm');
    root.querySelectorAll('[data-bgsw]').forEach((b) => b.onclick = () => { root.querySelector('#bg-color').value = b.dataset.bgsw; });
    root.querySelector('#bg-remove').onclick = () => { bg.enabled = false; pushHistory('Reset background'); emit('effects-change'); closeModal(); };
    root.querySelector('#bg-apply').onclick = () => {
      bg.enabled = true;
      bg.color = root.querySelector('#bg-color').value;
      bg.range = root.querySelector('#bg-range').value.trim() || 'all';
      pushHistory('Set page background');
      emit('effects-change');
      closeModal();
    };
  }

  /* ===================== 10. Compress / Optimize PDF Modal ===================== */
  function openCompressModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">Re-encodes pages at your selected DPI and JPEG quality to reduce PDF file size (note: rasterizes text on compressed pages).</p>
      <div class="insp-grid-3">
        <button class="mini-btn" data-cp="high">High Quality</button>
        <button class="mini-btn mini-btn-primary" data-cp="balanced">Balanced</button>
        <button class="mini-btn" data-cp="small">Smallest Size</button>
      </div>
      <div class="insp-grid-2">
        <div class="form-field"><label>DPI (<span id="cp-dpi-v">130</span>)</label><input id="cp-dpi" type="range" min="72" max="220" step="2" value="130" /></div>
        <div class="form-field"><label>JPEG Quality (<span id="cp-q-v">68</span>%)</label><input id="cp-q" type="range" min="25" max="95" step="1" value="68" /></div>
      </div>
      <div id="cp-result"></div>
    `;
    const footer = `
      <button class="mini-btn" id="cp-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="cp-run">Compress &amp; Download</button>
    `;
    const root = openModal('Compress / Optimize PDF', body, footer);
    const dpiEl = root.querySelector('#cp-dpi'), qEl = root.querySelector('#cp-q');
    dpiEl.oninput = () => root.querySelector('#cp-dpi-v').textContent = dpiEl.value;
    qEl.oninput = () => root.querySelector('#cp-q-v').textContent = qEl.value;
    const presets = { high: [180, 82], balanced: [130, 68], small: [96, 48] };
    root.querySelectorAll('[data-cp]').forEach((b) => b.onclick = () => {
      const [d, q] = presets[b.dataset.cp];
      dpiEl.value = d; qEl.value = q;
      dpiEl.oninput(); qEl.oninput();
    });
    root.querySelector('#cp-cancel').onclick = closeModal;
    root.querySelector('#cp-run').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Compressing PDF pages...');
        const bytes = await global.PdfEngine.exportPdf({
          compress: { dpi: parseInt(dpiEl.value, 10), quality: parseInt(qEl.value, 10) / 100 },
        });
        const orig = state.fileSizeBytes || bytes.length;
        const pct = Math.round((1 - bytes.length / orig) * 100);
        root.querySelector('#cp-result').innerHTML = `
          <div class="stats-compare">
            <div><span class="muted-sm">Original</span><strong>${formatBytes(orig)}</strong></div>
            <i data-lucide="arrow-right"></i>
            <div><span class="muted-sm">Compressed</span><strong>${formatBytes(bytes.length)}</strong></div>
          </div>
          <div class="stats-saved" style="margin-top:8px">${pct > 0 ? `Saved ${pct}%!` : 'File is already well-optimized.'}</div>
        `;
        global.lucide?.createIcons({ nodes: [root] });
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), state.fileName.replace(/\.pdf$/i, '') + '_compressed.pdf');
        global.AcroApp?.toast('Compressed PDF downloaded!', 'success');
      } catch (err) {
        global.AcroApp?.toast('Compression failed: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };
  }

  /* ===================== 11. Export & Convert Modal ===================== */
  function openExportModal() {
    if (!state.hasDoc) return;
    const redactCount = global.AcroState.countAllAnnotations('redact');
    const body = `
      <div class="modal-tabs">
        <button class="modal-tab active" data-etab="pdf">PDF Options</button>
        <button class="modal-tab" data-etab="img">Images (PNG/JPG)</button>
        <button class="modal-tab" data-etab="txt">Text / Markdown</button>
      </div>
      <div id="exp-pane-pdf" style="display:flex;flex-direction:column;gap:10px">
        <label class="chk-sm"><input type="checkbox" id="exp-flatten" ${state.flattenFormsOnExport ? 'checked' : ''} /> Flatten interactive form fields (make permanent)</label>
        <label class="chk-sm"><input type="checkbox" id="exp-redact" ${redactCount > 0 ? 'checked' : ''} /> Permanently apply ${redactCount} redaction mark(s) (strips underlying text)</label>
        <label class="chk-sm"><input type="checkbox" id="exp-sanitize" /> Strip all PDF metadata (Author, Title, Creator, Keywords)</label>
        <button class="mini-btn mini-btn-primary" id="exp-go-pdf"><i data-lucide="download"></i> Download Exported PDF</button>
      </div>
      <div id="exp-pane-img" hidden style="display:flex;flex-direction:column;gap:10px">
        <div class="insp-grid-3">
          <div class="form-field"><label>Format</label><select id="exp-img-fmt" class="insp-select"><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WebP</option></select></div>
          <div class="form-field"><label>DPI</label><select id="exp-img-dpi" class="insp-select"><option value="96">96 DPI</option><option value="150" selected>150 DPI</option><option value="220">220 DPI</option></select></div>
          <div class="form-field"><label>Scope</label><select id="exp-img-scope" class="insp-select"><option value="all">All Pages (ZIP)</option><option value="cur">Current Page Only</option></select></div>
        </div>
        <button class="mini-btn mini-btn-primary" id="exp-go-img"><i data-lucide="images"></i> Export Images</button>
      </div>
      <div id="exp-pane-txt" hidden style="display:flex;flex-direction:column;gap:10px">
        <p style="margin:0;color:var(--text-secondary);font-size:12px">Export this PDF into editable Office formats or plain text (uses OCR data if available).</p>
        <div class="insp-grid-2">
          <button class="mini-btn mini-btn-primary" id="exp-go-docx"><i data-lucide="file-text"></i> Download Word (.DOCX)</button>
          <button class="mini-btn mini-btn-primary" id="exp-go-xlsx"><i data-lucide="file-spreadsheet"></i> Download Excel (.XLSX)</button>
        </div>
        <div class="insp-grid-2">
          <button class="mini-btn" id="exp-go-txt"><i data-lucide="file-type"></i> Download .TXT</button>
          <button class="mini-btn" id="exp-go-md"><i data-lucide="file-code"></i> Download .MD (Markdown)</button>
        </div>
      </div>
    `;
    const root = openModal('Export & Convert', body);
    root.querySelectorAll('[data-etab]').forEach((b) => b.onclick = () => {
      root.querySelectorAll('[data-etab]').forEach((x) => x.classList.toggle('active', x === b));
      root.querySelector('#exp-pane-pdf').hidden = b.dataset.etab !== 'pdf';
      root.querySelector('#exp-pane-img').hidden = b.dataset.etab !== 'img';
      root.querySelector('#exp-pane-txt').hidden = b.dataset.etab !== 'txt';
    });
    root.querySelector('#exp-go-pdf').onclick = async () => {
      closeModal();
      await global.AcroApp?.savePdf({
        flattenForms: root.querySelector('#exp-flatten').checked,
        applyRedactions: root.querySelector('#exp-redact').checked,
        sanitizeMetadata: root.querySelector('#exp-sanitize').checked,
      });
    };
    root.querySelector('#exp-go-img').onclick = async () => {
      const scope = root.querySelector('#exp-img-scope').value;
      try {
        global.AcroApp?.setLoading(true, 'Rendering images...');
        await global.PdfEngine.exportPagesAsImages(state.pages, state.sources, {
          format: root.querySelector('#exp-img-fmt').value,
          dpi: parseInt(root.querySelector('#exp-img-dpi').value, 10),
          pageIndices: scope === 'cur' ? [state.currentPageIndex] : null,
        });
        global.AcroApp?.toast('Images exported!', 'success');
        closeModal();
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    const doText = async (md) => {
      global.AcroApp?.setLoading(true, 'Extracting text...');
      const text = await global.PdfEngine.extractFullText(state.pages, state.sources, md);
      global.AcroApp?.setLoading(false);
      downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), state.fileName.replace(/\.pdf$/i, '') + (md ? '.md' : '.txt'));
      global.AcroApp?.toast(`Exported ${md ? 'Markdown' : 'Text'} file!`, 'success');
      closeModal();
    };
    root.querySelector('#exp-go-txt').onclick = () => doText(false);
    root.querySelector('#exp-go-md').onclick = () => doText(true);
    root.querySelector('#exp-go-docx').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Converting PDF to Word (.docx)...');
        const blob = await global.OfficeConverter.convertCurrentPdfToWordBlob(state.pages, state.sources, state.fileName);
        downloadBlob(blob, state.fileName.replace(/\.pdf$/i, '') + '.docx');
        global.AcroApp?.toast('Exported Word (.docx) file!', 'success');
        closeModal();
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#exp-go-xlsx').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Converting PDF to Excel (.xlsx)...');
        const blob = await global.OfficeConverter.convertCurrentPdfToExcelBlob(state.pages, state.sources);
        downloadBlob(blob, state.fileName.replace(/\.pdf$/i, '') + '.xlsx');
        global.AcroApp?.toast('Exported Excel (.xlsx) workbook!', 'success');
        closeModal();
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
  }

  /* ===================== 12. Metadata & Properties Modal ===================== */
  function openMetadataModal() {
    const m = state.metadata;
    const p = state.pages[state.currentPageIndex];
    const body = `
      <div class="stats-compare" style="grid-template-columns:repeat(3,1fr)">
        <div><span class="muted-sm">Pages</span><strong>${state.pages.length}</strong></div>
        <div><span class="muted-sm">File Size</span><strong>${formatBytes(state.fileSizeBytes)}</strong></div>
        <div><span class="muted-sm">Page Size</span><strong>${p ? `${Math.round(p.widthPt)}×${Math.round(p.heightPt)} pt` : '—'}</strong></div>
      </div>
      <div class="form-field"><label>Title</label><input id="md-title" class="insp-input" value="${esc(m.title)}" /></div>
      <div class="insp-grid-2">
        <div class="form-field"><label>Author</label><input id="md-author" class="insp-input" value="${esc(m.author)}" /></div>
        <div class="form-field"><label>Subject</label><input id="md-subject" class="insp-input" value="${esc(m.subject)}" /></div>
      </div>
      <div class="form-field"><label>Keywords (comma-separated)</label><input id="md-kw" class="insp-input" value="${esc(m.keywords)}" /></div>
      <div class="insp-grid-2">
        <div class="form-field"><label>Creator</label><input id="md-creator" class="insp-input" value="${esc(m.creator)}" /></div>
        <div class="form-field"><label>Producer</label><input id="md-producer" class="insp-input" value="${esc(m.producer)}" /></div>
      </div>
    `;
    const footer = `
      <button class="mini-btn mini-btn-danger" id="md-strip">Sanitize / Strip All</button>
      <button class="mini-btn" id="md-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="md-save">Save Properties</button>
    `;
    const root = openModal('PDF Properties & Metadata', body, footer);
    root.querySelector('#md-cancel').onclick = closeModal;
    root.querySelector('#md-strip').onclick = () => {
      Object.assign(m, { title: '', author: '', subject: '', keywords: '', creator: '', producer: '' });
      pushHistory('Sanitize metadata');
      global.AcroApp?.toast('All metadata cleared!', 'success');
      closeModal();
    };
    root.querySelector('#md-save').onclick = () => {
      Object.assign(m, {
        title: root.querySelector('#md-title').value.trim(),
        author: root.querySelector('#md-author').value.trim(),
        subject: root.querySelector('#md-subject').value.trim(),
        keywords: root.querySelector('#md-kw').value.trim(),
        creator: root.querySelector('#md-creator').value.trim(),
        producer: root.querySelector('#md-producer').value.trim(),
      });
      pushHistory('Edit metadata');
      emit('effects-change');
      global.AcroApp?.toast('Metadata updated', 'success');
      closeModal();
    };
  }

  /* ===================== 13. Search & Redact (Smart Patterns!) ===================== */
  function openSearchRedactModal() {
    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">Automatically find and mark sensitive words or patterns across every page for permanent redaction.</p>
      <div class="form-field">
        <label>Quick Pattern Presets</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button class="mini-btn" data-pat="email">Email Addresses</button>
          <button class="mini-btn" data-pat="phone">Phone Numbers</button>
          <button class="mini-btn" data-pat="ssn">SSN / ID (###-##-####)</button>
          <button class="mini-btn" data-pat="card">Credit Cards</button>
        </div>
      </div>
      <div class="form-field">
        <label>Text or Regex Pattern</label>
        <input id="sr-pattern" class="insp-input" placeholder="e.g. confidential  or  \\b\\d{3}-\\d{2}-\\d{4}\\b" />
        <label class="chk-sm"><input type="checkbox" id="sr-isregex" /> Treat as Regular Expression</label>
      </div>
      <div class="insp-grid-2">
        <div class="form-field"><label>Overlay Label (optional)</label><input id="sr-label" class="insp-input" value="REDACTED" placeholder="e.g. (b)(6)" /></div>
        <div class="form-field"><label>Box Color</label><input id="sr-col" type="color" class="insp-input" style="height:31px;padding:2px" value="#000000" /></div>
      </div>
      <div id="sr-status" class="muted-sm"></div>
    `;
    const footer = `
      <button class="mini-btn" id="sr-cancel">Cancel</button>
      <button class="mini-btn mini-btn-apply-red" id="sr-run"><i data-lucide="shield-alert"></i> Mark All Matches</button>
    `;
    const root = openModal('Search & Redact', body, footer);
    const pats = {
      email: '[\\w.+-]+@[\\w-]+\\.[\\w.-]+',
      phone: '\\(?\\d{3}\\)?[-.\\s]?\\d{3}[-.\\s]?\\d{4}',
      ssn: '\\b\\d{3}-\\d{2}-\\d{4}\\b',
      card: '\\b(?:\\d[ -]*?){13,16}\\b',
    };
    root.querySelectorAll('[data-pat]').forEach((b) => b.onclick = () => {
      root.querySelector('#sr-pattern').value = pats[b.dataset.pat];
      root.querySelector('#sr-isregex').checked = true;
    });
    root.querySelector('#sr-cancel').onclick = closeModal;
    root.querySelector('#sr-run').onclick = async () => {
      const pat = root.querySelector('#sr-pattern').value.trim();
      if (!pat) return;
      const isRe = root.querySelector('#sr-isregex').checked;
      let regex;
      try {
        regex = new RegExp(isRe ? pat : pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      } catch (e) {
        return global.AcroApp?.toast('Invalid regex: ' + e.message, 'error');
      }
      const label = root.querySelector('#sr-label').value.trim();
      const color = root.querySelector('#sr-col').value;
      let count = 0;

      for (const pe of state.pages) {
        if (pe.blank) continue;
        const src = state.sources.get(pe.sourceId);
        const { runs } = await global.PdfEngine.getPageTextRunsWithOcr(pe, src);
        for (const r of runs) {
          regex.lastIndex = 0;
          if (regex.test(r.str)) {
            pe.annotations.push({
              id: uid('redact'), type: 'redact',
              x: r.x, y: r.y, w: r.w, h: r.h,
              color, text: label, textColor: '#ffffff', opacity: 1,
            });
            count++;
          }
        }
      }
      if (count > 0) {
        pushHistory(`Mark ${count} redaction(s)`);
        emit('render-all-annots');
        emit('selection-change');
        global.AcroApp?.toast(`Marked ${count} redaction box(es). Click "Apply Redactions & Save" to permanently strip text!`, 'success');
        closeModal();
      } else {
        root.querySelector('#sr-status').textContent = 'No matches found for that pattern.';
      }
    };
  }

  /* ===================== 14. Password Unlock Modal ===================== */
  function openPasswordModal(fileName) {
    return new Promise((resolve) => {
      const body = `
        <p style="margin:0;color:var(--text-secondary)"><strong>${esc(fileName)}</strong> is password-protected. Enter the password to unlock and open it locally.</p>
        <div class="form-field"><label>Password</label><input id="pw-input" type="password" class="insp-input" placeholder="Enter PDF password" /></div>
      `;
      const footer = `
        <button class="mini-btn" id="pw-cancel">Cancel</button>
        <button class="mini-btn mini-btn-primary" id="pw-ok">Unlock PDF</button>
      `;
      const root = openModal('Password Required', body, footer, 'modal-sm');
      const done = (val) => { closeModal(); resolve(val); };
      root.querySelector('#pw-cancel').onclick = () => done(null);
      root.querySelector('#pw-ok').onclick = () => done(root.querySelector('#pw-input').value);
      root.querySelector('#pw-input').onkeydown = (e) => { if (e.key === 'Enter') done(e.target.value); };
      setTimeout(() => root.querySelector('#pw-input').focus(), 20);
    });
  }

  /* ===================== 15. Command Palette (Ctrl+K) ===================== */
  function openCommandPalette(commands) {
    const body = `
      <input id="cmd-filter" class="insp-input" placeholder="Type a command or tool (e.g. sign, merge, watermark, redact)..." style="height:36px;font-size:13.5px" />
      <div class="cmd-list" id="cmd-list"></div>
    `;
    const root = openModal('Quick Actions', body);
    const input = root.querySelector('#cmd-filter');
    const list = root.querySelector('#cmd-list');
    const render = (q = '') => {
      const ql = q.toLowerCase();
      const filtered = commands.filter((c) => !ql || c.label.toLowerCase().includes(ql) || (c.group || '').toLowerCase().includes(ql));
      list.innerHTML = filtered.map((c, idx) => `
        <button class="cmd-item" data-cidx="${idx}">
          <i data-lucide="${c.icon || 'zap'}"></i>
          <span>${esc(c.label)}</span>
          <small>${esc(c.hint || c.group || '')}</small>
        </button>
      `).join('') || '<div class="empty-hint">No matching commands.</div>';
      global.lucide?.createIcons({ nodes: [list] });
      list.querySelectorAll('.cmd-item').forEach((btn) => btn.onclick = () => {
        closeModal();
        filtered[Number(btn.dataset.cidx)].run();
      });
    };
    input.oninput = () => render(input.value);
    render('');
    setTimeout(() => input.focus(), 20);
  }

  /* ===================== 16. Keyboard Shortcuts Modal ===================== */
  function openShortcutsModal() {
    const rows = [
      ['Open PDF', 'Ctrl + O'], ['Save / Export PDF', 'Ctrl + S'],
      ['Undo', 'Ctrl + Z'], ['Redo', 'Ctrl + Y'],
      ['Find in PDF', 'Ctrl + F'], ['Command Palette', 'Ctrl + K'],
      ['Print', 'Ctrl + P'], ['Zoom In / Out', 'Ctrl + / -'],
      ['Select Tool', 'V'], ['Hand / Pan Tool', 'H'],
      ['Add Text Box', 'T'], ['Freehand Pen', 'P'],
      ['Highlight', 'M'], ['Redact Box', 'R'],
      ['Delete Selected', 'Delete'], ['Duplicate Selected', 'Ctrl + D'],
      ['Paste Image', 'Ctrl + V'], ['Nudge Selected', 'Arrow keys'],
    ];
    openModal('Keyboard Shortcuts', `<div class="shortcuts-grid">${rows.map(([k, v]) => `<div class="sc-row"><span>${k}</span><kbd>${v}</kbd></div>`).join('')}</div>`, '', 'modal-lg');
  }

  /* ===================== 17. OCR Text Recognition Modal ===================== */
  function openOcrModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const total = state.pages.length;
    const cur = state.currentPageIndex + 1;
    const existingCount = state.pages.filter((p) => p.ocrWords && p.ocrWords.length > 0).length;

    const langOptions = (global.AcroOcr?.OCR_LANGUAGES || [{ code: 'eng', label: 'English (Offline Ready)' }])
      .map((l) => `<option value="${l.code}">${esc(l.label)}</option>`).join('');

    const body = `
      <div id="ocr-setup">
        <p style="margin:0 0 10px;color:var(--text-secondary);font-size:12.5px">
          Run optical character recognition (OCR) directly in your browser using Tesseract.js. Recognized words are indexed for <strong>Search (Ctrl+F)</strong>, <strong>Search &amp; Redact</strong>, <strong>Edit PDF Text</strong>, and embedded as an <strong>invisible searchable text layer</strong> when saving the PDF.
        </p>
        <div class="insp-grid-3">
          <div class="form-field">
            <label>Pages</label>
            <select id="ocr-scope" class="insp-select">
              <option value="current">Current Page (${cur})</option>
              <option value="all" ${total <= 5 ? 'selected' : ''}>All Pages (${total})</option>
              <option value="range">Custom Range</option>
            </select>
          </div>
          <div class="form-field">
            <label>Language</label>
            <select id="ocr-lang" class="insp-select">${langOptions}</select>
          </div>
          <div class="form-field">
            <label>Quality / DPI</label>
            <select id="ocr-dpi" class="insp-select">
              <option value="150">Fast (150 DPI)</option>
              <option value="220" selected>Balanced (220 DPI)</option>
              <option value="300">High (300 DPI)</option>
            </select>
          </div>
        </div>
        <div class="form-field" id="ocr-range-wrap" hidden>
          <label>Custom Page Range (1–${total})</label>
          <input id="ocr-range" class="insp-input" value="1-${Math.min(3, total)}" placeholder="e.g. 1-3, 5" />
        </div>
        <div class="form-hint" id="ocr-lang-note">English, Hindi (हिन्दी), and Mixed (English+Hindi) run 100% offline with zero downloads. Other languages download on demand from tessdata CDN.</div>
        ${existingCount ? `<div class="ocr-meta-row" style="margin-top:8px"><span>${existingCount} page(s) already have an OCR text layer.</span><button class="text-btn-sm" id="ocr-clear-existing">Clear OCR data</button></div>` : ''}
      </div>

      <div id="ocr-progress-box" class="ocr-progress-wrap" hidden>
        <div class="ocr-meta-row">
          <strong id="ocr-status-text">Initializing OCR engine...</strong>
          <span id="ocr-pct">0%</span>
        </div>
        <div class="ocr-progress-bar"><div class="ocr-progress-fill" id="ocr-progress-fill"></div></div>
      </div>

      <div id="ocr-results" hidden>
        <div class="ocr-meta-row" style="margin-bottom:8px">
          <div><strong id="ocr-res-summary">Recognized text</strong></div>
          <span class="ocr-conf-badge" id="ocr-res-conf">0% confidence</span>
        </div>
        <textarea id="ocr-res-text" class="ocr-result-textarea" readonly></textarea>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
          <button class="mini-btn" id="ocr-copy"><i data-lucide="copy"></i> Copy Text</button>
          <button class="mini-btn" id="ocr-dl-txt"><i data-lucide="file-text"></i> Download .TXT</button>
          <button class="mini-btn" id="ocr-dl-md"><i data-lucide="file-code"></i> Download .MD</button>
          <button class="mini-btn" id="ocr-insert-box"><i data-lucide="type"></i> Add as Text Box</button>
          <button class="mini-btn mini-btn-primary" id="ocr-save-pdf"><i data-lucide="download"></i> Save Searchable PDF</button>
        </div>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="ocr-cancel">Close</button>
      <button class="mini-btn mini-btn-primary" id="ocr-run"><i data-lucide="scan-text"></i> Start OCR Recognition</button>
    `;
    const root = openModal('OCR Text Recognition (Scan & OCR)', body, footer, 'modal-lg');

    const scopeSel = root.querySelector('#ocr-scope');
    scopeSel.onchange = () => { root.querySelector('#ocr-range-wrap').hidden = scopeSel.value !== 'range'; };

    const langSel = root.querySelector('#ocr-lang');
    langSel.onchange = () => {
      const isOff = ['eng', 'hin', 'eng+hin'].includes(langSel.value);
      root.querySelector('#ocr-lang-note').textContent = isOff
        ? 'Runs 100% offline with zero downloads (English, Hindi & Mixed).'
        : `Selected language (${langSel.value}) will download its fast traineddata model from tessdata.projectnaptha.com on first use.`;
    };

    root.querySelector('#ocr-clear-existing')?.addEventListener('click', () => {
      state.pages.forEach((p) => { delete p.ocrWords; delete p.ocrText; delete p.ocrConfidence; });
      global.CanvasEditor?.clearPageCaches();
      pushHistory('Clear OCR data');
      global.AcroApp?.toast('Cleared OCR text layers from document', 'info');
      closeModal();
    });

    let cancelled = false;
    let lastResult = null;
    root.querySelector('#ocr-cancel').onclick = () => { cancelled = true; closeModal(); };

    root.querySelector('#ocr-run').onclick = async () => {
      const scope = scopeSel.value;
      let idxs = [];
      if (scope === 'current') idxs = [state.currentPageIndex];
      else if (scope === 'all') idxs = state.pages.map((_, i) => i);
      else idxs = [...global.PdfEngine.parsePageRanges(root.querySelector('#ocr-range').value, total)].sort((a, b) => a - b);

      if (!idxs.length) return global.AcroApp?.toast('No valid pages selected', 'warning');

      cancelled = false;
      const runBtn = root.querySelector('#ocr-run');
      runBtn.disabled = true;
      root.querySelector('#ocr-progress-box').hidden = false;
      root.querySelector('#ocr-results').hidden = true;
      root.querySelector('#ocr-cancel').textContent = 'Cancel';

      try {
        lastResult = await global.AcroOcr.recognizePages(idxs, {
          lang: langSel.value,
          dpi: parseInt(root.querySelector('#ocr-dpi').value, 10) || 220,
          shouldCancel: () => cancelled,
          onProgress: ({ phase, overall }) => {
            const pct = Math.round((overall || 0) * 100);
            const st = root.querySelector('#ocr-status-text');
            if (st) st.textContent = phase;
            const pEl = root.querySelector('#ocr-pct');
            if (pEl) pEl.textContent = `${pct}%`;
            const bar = root.querySelector('#ocr-progress-fill');
            if (bar) bar.style.width = `${pct}%`;
          },
        });
        if (cancelled) return;

        global.CanvasEditor?.clearPageCaches();
        state.dirty = true;
        emit('history');
        emit('tool-change'); // refresh Edit PDF Text layer if open

        root.querySelector('#ocr-res-summary').textContent = `${lastResult.totalWords} words recognized across ${lastResult.pages.length} page(s)`;
        root.querySelector('#ocr-res-conf').textContent = `${lastResult.avgConfidence}% avg confidence`;
        root.querySelector('#ocr-res-text').value = lastResult.combinedText || '(No text detected on selected page(s))';
        root.querySelector('#ocr-results').hidden = false;
        root.querySelector('#ocr-cancel').textContent = 'Done';
        runBtn.textContent = 'Re-run OCR';
        runBtn.disabled = false;
        global.lucide?.createIcons({ nodes: [root] });
        global.AcroApp?.toast(`OCR complete! ${lastResult.totalWords} words indexed for Search, Redact & Save.`, 'success');
      } catch (err) {
        console.error(err);
        global.AcroApp?.toast('OCR failed: ' + (err.message || err), 'error');
        runBtn.disabled = false;
      }
    };

    root.querySelector('#ocr-copy').onclick = async () => {
      if (!lastResult) return;
      try {
        await navigator.clipboard.writeText(lastResult.combinedText);
        global.AcroApp?.toast('Recognized text copied to clipboard!', 'success');
      } catch {
        root.querySelector('#ocr-res-text').select();
        document.execCommand('copy');
        global.AcroApp?.toast('Copied!', 'success');
      }
    };
    const baseName = state.fileName.replace(/\.pdf$/i, '');
    root.querySelector('#ocr-dl-txt').onclick = () => {
      if (!lastResult) return;
      downloadBlob(new Blob([lastResult.combinedText], { type: 'text/plain;charset=utf-8' }), `${baseName}_ocr.txt`);
    };
    root.querySelector('#ocr-dl-md').onclick = () => {
      if (!lastResult) return;
      downloadBlob(new Blob([lastResult.markdownText], { type: 'text/markdown;charset=utf-8' }), `${baseName}_ocr.md`);
    };
    root.querySelector('#ocr-insert-box').onclick = () => {
      if (!lastResult?.pages?.length) return;
      const first = lastResult.pages[0];
      const pe = state.pages[first.pageIndex];
      if (!pe) return;
      pe.annotations.push({
        id: uid('txt'), type: 'text',
        x: 0.06, y: 0.06, w: 0.88, h: 0.35,
        text: first.text || '(No text)',
        fontFamily: 'Helvetica', fontSize: 11, color: '#111827',
        bgColor: '#ffffff', borderColor: '#cbd5e1', borderWidth: 1,
        bold: false, italic: false, align: 'left', opacity: 0.96, rotation: 0,
      });
      pushHistory('Insert OCR text box');
      emit('render-all-annots');
      global.AcroApp?.toast('OCR text inserted onto Page ' + (first.pageIndex + 1), 'success');
      closeModal();
    };
    root.querySelector('#ocr-save-pdf').onclick = async () => {
      closeModal();
      await global.AcroApp?.savePdf({ applyRedactions: true });
    };
  }

  /* ===================== 18. All-in-One Office & Image Converter Hub ===================== */
  function openConverterHubModal(initialTab = 'word2pdf', initialFile = null) {
    let activeTab = initialTab;
    let wordFile = null;
    let excelFile = null;
    let excelSheets = [];
    let hubImages = []; // [{ name, dataUrl }]

    const body = `
      <div class="modal-tabs" style="flex-wrap:wrap;gap:4px">
        <button class="modal-tab" data-ctab="img2pdf">Image → PDF</button>
        <button class="modal-tab" data-ctab="pdf2img">PDF → Image</button>
        <button class="modal-tab" data-ctab="excel2img">Excel → Image</button>
        <button class="modal-tab" data-ctab="excel2pdf">Excel → PDF</button>
        <button class="modal-tab" data-ctab="excel2word">Excel → Word</button>
        <button class="modal-tab" data-ctab="pdf2excel">PDF → Excel</button>
        <button class="modal-tab" data-ctab="pdf2pptx">PDF → PPT</button>
        <button class="modal-tab" data-ctab="html2pdf">HTML → PDF</button>
        <button class="modal-tab" data-ctab="word2pdf">Word → PDF</button>
        <button class="modal-tab" data-ctab="pdf2word">PDF → Word</button>
      </div>

      <!-- Image to PDF -->
      <div id="conv-pane-img2pdf" class="conv-pane" hidden>
        <div class="drop-zone-card" id="ci-drop" style="margin:0;padding:16px">
          <i data-lucide="image"></i>
          <div><strong id="ci-file-label">Select one or more images (JPG, PNG, WebP)</strong><span>Combine photos or scanned pages into a clean multi-page PDF — then edit or run OCR</span></div>
        </div>
        <input id="ci-input" type="file" accept="image/*" multiple hidden />
        <div id="ci-preview-list" class="muted-sm" style="margin-top:8px">No images selected yet.</div>
        <div class="insp-grid-2" style="margin-top:10px">
          <div class="form-field"><label>Page Size</label><select id="ci-size" class="insp-select"><option value="A4" selected>A4</option><option value="Letter">US Letter</option><option value="fit">Fit to Image</option></select></div>
          <div class="form-field"><label>Orientation</label><select id="ci-orient" class="insp-select"><option value="portrait" selected>Portrait</option><option value="landscape">Landscape</option></select></div>
        </div>
        <div class="insp-grid-2" style="margin-top:8px">
          <button class="mini-btn" id="ci-dl" disabled><i data-lucide="download"></i> Convert &amp; Download PDF</button>
          <button class="mini-btn mini-btn-primary" id="ci-open" disabled><i data-lucide="folder-open"></i> Convert &amp; Open in Editor</button>
        </div>
      </div>

      <!-- PDF to Image -->
      <div id="conv-pane-pdf2img" class="conv-pane" hidden>
        <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
          Exports pages of the active PDF (including all your edits, text, signatures &amp; highlights) as crisp <strong>PNG, JPG, or WebP</strong> images. Multiple pages download automatically as a <strong>.ZIP</strong>.
        </p>
        <div class="muted-sm">${state.hasDoc ? `Active PDF: <strong>${esc(state.fileName)}</strong> (${state.pages.length} page(s))` : 'No PDF open yet — open a PDF first (or click Try Sample PDF).'}</div>
        <div class="insp-grid-3" style="margin-top:10px">
          <div class="form-field"><label>Format</label><select id="cp2i-fmt" class="insp-select"><option value="png" selected>PNG (Lossless)</option><option value="jpg">JPG (Smaller)</option><option value="webp">WebP (Modern)</option></select></div>
          <div class="form-field"><label>Quality (DPI)</label><select id="cp2i-dpi" class="insp-select"><option value="120">120 DPI (Web)</option><option value="180" selected>180 DPI (Sharp)</option><option value="300">300 DPI (Print)</option></select></div>
          <div class="form-field"><label>Pages</label><select id="cp2i-scope" class="insp-select"><option value="all" selected>All Pages</option><option value="current">Current Page (${state.currentPageIndex + 1})</option></select></div>
        </div>
        <button class="mini-btn mini-btn-primary" id="cp2i-go" style="margin-top:8px" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="image"></i> Export PDF to Image(s)</button>
      </div>

      <!-- Excel to Image -->
      <div id="conv-pane-excel2img" class="conv-pane" hidden>
        <div class="drop-zone-card" id="cei-drop" style="margin:0;padding:16px">
          <i data-lucide="image"></i>
          <div><strong id="cei-file-label">Select an Excel (.xlsx, .xls) or .CSV file</strong><span>Renders crisp styled worksheet tables directly to PNG/JPG/WebP images (multi-sheet → ZIP, Hindi/Unicode ready)</span></div>
        </div>
        <div class="insp-grid-2" style="margin-top:10px">
          <div class="form-field"><label>Worksheet</label><select id="cei-sheet" class="insp-select"><option value="__ALL__">All Sheets</option></select></div>
          <div class="form-field"><label>Orientation</label><select id="cei-orient" class="insp-select"><option value="landscape" selected>Landscape (Best for tables)</option><option value="portrait">Portrait</option></select></div>
        </div>
        <div class="insp-grid-2" style="margin-top:8px">
          <div class="form-field"><label>Image Format</label><select id="cei-fmt" class="insp-select"><option value="png" selected>PNG (Crisp Text)</option><option value="jpg">JPG (Smaller)</option><option value="webp">WebP</option></select></div>
          <div class="form-field"><label>Resolution</label><select id="cei-dpi" class="insp-select"><option value="144">144 DPI (Standard)</option><option value="180" selected>180 DPI (High)</option><option value="240">240 DPI (Ultra Sharp)</option></select></div>
        </div>
        <button class="mini-btn mini-btn-primary" id="cei-go" style="margin-top:10px" disabled><i data-lucide="download"></i> Convert Excel to Image(s)</button>
      </div>

      <!-- Word to PDF -->
      <div id="conv-pane-word2pdf" class="conv-pane" hidden>
        <div class="drop-zone-card" id="cw-drop" style="margin:0;padding:16px">
          <i data-lucide="file-text"></i>
          <div><strong id="cw-file-label">Select a Word (.docx) file</strong><span>Preserves headings, paragraphs, bold/italic, lists, tables &amp; embedded images (supports Hindi/Unicode)</span></div>
        </div>
        <input id="cw-input" type="file" accept=".docx" hidden />
        <div class="insp-grid-2" style="margin-top:10px">
          <button class="mini-btn" id="cw-dl" disabled><i data-lucide="download"></i> Convert &amp; Download PDF</button>
          <button class="mini-btn mini-btn-primary" id="cw-open" disabled><i data-lucide="folder-open"></i> Convert &amp; Open in Editor</button>
        </div>
      </div>

      <!-- PDF to Word -->
      <div id="conv-pane-pdf2word" class="conv-pane" hidden>
        <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
          Converts the currently open PDF into an editable Microsoft Word (<strong>.docx</strong>) file with detected headings, paragraphs, and page breaks. Automatically uses OCR text if you ran OCR!
        </p>
        <div class="muted-sm">${state.hasDoc ? `Active PDF: <strong>${esc(state.fileName)}</strong> (${state.pages.length} page(s))` : 'No PDF open yet — open a PDF first (or click Try Sample PDF).'}</div>
        <button class="mini-btn mini-btn-primary" id="cp2w-go" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="file-text"></i> Convert Active PDF to Word (.DOCX)</button>
      </div>

      <!-- Excel to PDF -->
      <div id="conv-pane-excel2pdf" class="conv-pane" hidden>
        <div class="drop-zone-card" id="ce-drop" style="margin:0;padding:16px">
          <i data-lucide="file-spreadsheet"></i>
          <div><strong id="ce-file-label">Select an Excel (.xlsx, .xls) or .CSV file</strong><span>Renders crisp styled tables with repeating header rows and full Unicode/Hindi support</span></div>
        </div>
        <input id="ce-input" type="file" accept=".xlsx,.xls,.csv" hidden />
        <div class="insp-grid-2" style="margin-top:10px">
          <div class="form-field"><label>Worksheet</label><select id="ce-sheet" class="insp-select"><option value="__ALL__">All Sheets</option></select></div>
          <div class="form-field"><label>Orientation</label><select id="ce-orient" class="insp-select"><option value="landscape" selected>Landscape (Best for tables)</option><option value="portrait">Portrait</option></select></div>
        </div>
        <div class="insp-grid-2" style="margin-top:8px">
          <button class="mini-btn" id="ce-dl" disabled><i data-lucide="download"></i> Convert &amp; Download PDF</button>
          <button class="mini-btn mini-btn-primary" id="ce-open" disabled><i data-lucide="folder-open"></i> Convert &amp; Open in Editor</button>
        </div>
      </div>

      <!-- Excel to Word -->
      <div id="conv-pane-excel2word" class="conv-pane" hidden>
        <div class="drop-zone-card" id="cew-drop" style="margin:0;padding:16px">
          <i data-lucide="table"></i>
          <div><strong id="cew-file-label">Select an Excel (.xlsx, .xls) or .CSV file</strong><span>Creates a real Microsoft Word (.docx) document with formatted bordered tables</span></div>
        </div>
        <div class="form-field" style="margin-top:10px"><label>Worksheet</label><select id="cew-sheet" class="insp-select"><option value="__ALL__">All Sheets</option></select></div>
        <button class="mini-btn mini-btn-primary" id="cew-go" style="margin-top:8px" disabled><i data-lucide="file-text"></i> Convert Excel to Word (.DOCX)</button>
      </div>

      <!-- PDF to Excel -->
      <div id="conv-pane-pdf2excel" class="conv-pane" hidden>
        <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
          Extracts rows and aligned columns from every page of the active PDF into a real Excel (<strong>.xlsx</strong>) workbook (one worksheet per page). Run OCR first for scanned PDFs!
        </p>
        <div class="muted-sm">${state.hasDoc ? `Active PDF: <strong>${esc(state.fileName)}</strong> (${state.pages.length} page(s))` : 'No PDF open yet — open a PDF first.'}</div>
        <button class="mini-btn mini-btn-primary" id="cp2e-go" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="file-spreadsheet"></i> Convert Active PDF to Excel (.XLSX)</button>
      </div>

      <!-- PDF to PowerPoint -->
      <div id="conv-pane-pdf2pptx" class="conv-pane" hidden>
        <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
          Converts every page of the active PDF into a real Microsoft PowerPoint (<strong>.pptx</strong>) slide deck (compatible with PowerPoint, Google Slides &amp; LibreOffice).
        </p>
        <div class="muted-sm">${state.hasDoc ? `Active PDF: <strong>${esc(state.fileName)}</strong> (${state.pages.length} slide(s))` : 'No PDF open yet — open a PDF first (or click Try Sample PDF).'}</div>
        <button class="mini-btn mini-btn-primary" id="cp2p-go" style="margin-top:8px" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="presentation"></i> Convert Active PDF to PowerPoint (.PPTX)</button>
      </div>

      <!-- HTML to PDF -->
      <div id="conv-pane-html2pdf" class="conv-pane" hidden>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <label class="muted-sm">Paste HTML snippet or upload an <strong>.html</strong> file</label>
          <button class="mini-btn" id="ch-upload-btn"><i data-lucide="upload"></i> Upload .HTML</button>
          <input id="ch-input" type="file" accept=".html,.htm,.txt" hidden />
        </div>
        <textarea id="ch-html" class="ocr-result-textarea" style="min-height:130px;margin-top:6px" placeholder="<h1>Quarterly Report</h1>&#10;<p>Paste any HTML headings, tables, lists or Hindi text here...</p>"></textarea>
        <div class="insp-grid-2" style="margin-top:8px">
          <button class="mini-btn" id="ch-dl"><i data-lucide="download"></i> Convert &amp; Download PDF</button>
          <button class="mini-btn mini-btn-primary" id="ch-open"><i data-lucide="folder-open"></i> Convert &amp; Open in Editor</button>
        </div>
      </div>

      <div class="form-hint" style="border-top:1px solid var(--border);padding-top:8px">
        100% private client-side conversion — files never leave your browser. Ultra-complex Word/PDF graphics may vary slightly vs desktop Office.
      </div>
    `;

    const root = openModal('Office & PDF Converter Hub', body, '<button class="mini-btn" id="conv-close">Close</button>', 'modal-lg');
    root.querySelector('#conv-close').onclick = closeModal;

    const showTab = (t) => {
      activeTab = t;
      root.querySelectorAll('[data-ctab]').forEach((b) => b.classList.toggle('active', b.dataset.ctab === t));
      root.querySelectorAll('.conv-pane').forEach((p) => p.hidden = p.id !== `conv-pane-${t}`);
    };
    root.querySelectorAll('[data-ctab]').forEach((b) => b.onclick = () => showTab(b.dataset.ctab));
    showTab(activeTab);

    // Load Word file
    const setWordFile = (f) => {
      wordFile = f;
      root.querySelector('#cw-file-label').textContent = `${f.name} (${formatBytes(f.size)})`;
      root.querySelector('#cw-dl').disabled = false;
      root.querySelector('#cw-open').disabled = false;
    };
    const cwInput = root.querySelector('#cw-input');
    root.querySelector('#cw-drop').onclick = () => cwInput.click();
    cwInput.onchange = () => { if (cwInput.files[0]) setWordFile(cwInput.files[0]); };

    const runWord2Pdf = async (openInEditor) => {
      if (!wordFile) return;
      try {
        global.AcroApp?.setLoading(true, `Converting ${wordFile.name} to PDF...`);
        const bytes = await global.OfficeConverter.convertWordToPdfBytes(await wordFile.arrayBuffer(), wordFile.name);
        const outName = wordFile.name.replace(/\.docx?$/i, '') + '.pdf';
        if (openInEditor) { closeModal(); await global.AcroApp?.loadPdfBytes(bytes, outName); }
        else { downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName); global.AcroApp?.toast(`Saved ${outName}`, 'success'); }
      } catch (err) { global.AcroApp?.toast('Word conversion failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#cw-dl').onclick = () => runWord2Pdf(false);
    root.querySelector('#cw-open').onclick = () => runWord2Pdf(true);

    // Load Images (Image → PDF)
    const ciInput = root.querySelector('#ci-input');
    root.querySelector('#ci-drop').onclick = () => ciInput.click();
    ciInput.onchange = async () => {
      const files = [...(ciInput.files || [])].filter((f) => /^image\//i.test(f.type));
      if (!files.length) return;
      for (const f of files) {
        const dataUrl = await new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(fr.result);
          fr.onerror = rej;
          fr.readAsDataURL(f);
        });
        hubImages.push({ name: f.name, dataUrl });
      }
      root.querySelector('#ci-file-label').textContent = `${hubImages.length} image(s) selected`;
      root.querySelector('#ci-preview-list').textContent = hubImages.map((im) => im.name).slice(0, 6).join(', ') + (hubImages.length > 6 ? ` +${hubImages.length - 6} more` : '');
      root.querySelector('#ci-dl').disabled = false;
      root.querySelector('#ci-open').disabled = false;
    };
    const runImg2Pdf = async (openInEditor) => {
      if (!hubImages.length) return;
      try {
        global.AcroApp?.setLoading(true, `Building PDF from ${hubImages.length} image(s)...`);
        const bytes = await global.PdfEngine.createPdfFromImages(hubImages, {
          pageSize: root.querySelector('#ci-size').value,
          orientation: root.querySelector('#ci-orient').value,
          margin: 18,
        });
        const outName = (hubImages[0].name.replace(/\.[^.]+$/, '') || 'images') + '.pdf';
        if (openInEditor) { closeModal(); await global.AcroApp?.loadPdfBytes(bytes, outName); }
        else { downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName); global.AcroApp?.toast(`Saved ${outName}`, 'success'); }
      } catch (err) { global.AcroApp?.toast('Image→PDF failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#ci-dl').onclick = () => runImg2Pdf(false);
    root.querySelector('#ci-open').onclick = () => runImg2Pdf(true);

    // PDF → Image
    root.querySelector('#cp2i-go').onclick = async () => {
      try {
        const fmt = root.querySelector('#cp2i-fmt').value;
        const dpi = parseInt(root.querySelector('#cp2i-dpi').value, 10) || 180;
        const scope = root.querySelector('#cp2i-scope').value;
        const idxs = scope === 'current' ? [state.currentPageIndex] : state.pages.map((_, i) => i);
        global.AcroApp?.setLoading(true, `Rendering ${idxs.length} page(s) to ${fmt.toUpperCase()}...`);
        await global.PdfEngine.exportPagesAsImages(state.pages, state.sources, { format: fmt, dpi, quality: 0.92, pageIndices: idxs });
        global.AcroApp?.toast(`Exported ${idxs.length} ${fmt.toUpperCase()} image(s)!`, 'success');
      } catch (err) { global.AcroApp?.toast('PDF→Image failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };

    // Load Excel file (shared between Excel→PDF, Excel→Image, and Excel→Word!)
    const setExcelFile = async (f) => {
      excelFile = f;
      try {
        const wb = await global.OfficeConverter.readExcelWorkbook(await f.arrayBuffer());
        excelSheets = wb.SheetNames || [];
        const optHtml = `<option value="__ALL__">All Sheets (${excelSheets.length})</option>` +
          excelSheets.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
        root.querySelector('#ce-sheet').innerHTML = optHtml;
        root.querySelector('#cei-sheet').innerHTML = optHtml;
        root.querySelector('#cew-sheet').innerHTML = optHtml;
        const label = `${f.name} (${excelSheets.length} sheet(s), ${formatBytes(f.size)})`;
        root.querySelector('#ce-file-label').textContent = label;
        root.querySelector('#cei-file-label').textContent = label;
        root.querySelector('#cew-file-label').textContent = label;
        root.querySelector('#ce-dl').disabled = false;
        root.querySelector('#ce-open').disabled = false;
        root.querySelector('#cei-go').disabled = false;
        root.querySelector('#cew-go').disabled = false;
      } catch (err) { global.AcroApp?.toast('Could not read Excel file: ' + err.message, 'error'); }
    };
    const ceInput = root.querySelector('#ce-input');
    root.querySelector('#ce-drop').onclick = () => ceInput.click();
    root.querySelector('#cei-drop').onclick = () => ceInput.click();
    root.querySelector('#cew-drop').onclick = () => ceInput.click();
    ceInput.onchange = () => { if (ceInput.files[0]) setExcelFile(ceInput.files[0]); };

    root.querySelector('#cei-go').onclick = async () => {
      if (!excelFile) return;
      try {
        const fmt = root.querySelector('#cei-fmt').value;
        global.AcroApp?.setLoading(true, `Rendering ${excelFile.name} to ${fmt.toUpperCase()} image(s)...`);
        const res = await global.OfficeConverter.convertExcelToImages(await excelFile.arrayBuffer(), excelFile.name, {
          sheetName: root.querySelector('#cei-sheet').value,
          orientation: root.querySelector('#cei-orient').value,
          format: fmt,
          dpi: parseInt(root.querySelector('#cei-dpi').value, 10) || 180,
          quality: 0.92,
        });
        global.AcroApp?.toast(`Saved ${res.filename} (${res.count} image${res.count > 1 ? 's' : ''})!`, 'success');
      } catch (err) { global.AcroApp?.toast('Excel→Image failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };

    const runExcel2Pdf = async (openInEditor) => {
      if (!excelFile) return;
      try {
        global.AcroApp?.setLoading(true, `Converting ${excelFile.name} to PDF...`);
        const bytes = await global.OfficeConverter.convertExcelToPdfBytes(await excelFile.arrayBuffer(), excelFile.name, {
          sheetName: root.querySelector('#ce-sheet').value,
          orientation: root.querySelector('#ce-orient').value,
        });
        const outName = excelFile.name.replace(/\.(xlsx?|csv)$/i, '') + '.pdf';
        if (openInEditor) { closeModal(); await global.AcroApp?.loadPdfBytes(bytes, outName); }
        else { downloadBlob(new Blob([bytes], { type: 'application/pdf' }), outName); global.AcroApp?.toast(`Saved ${outName}`, 'success'); }
      } catch (err) { global.AcroApp?.toast('Excel conversion failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#ce-dl').onclick = () => runExcel2Pdf(false);
    root.querySelector('#ce-open').onclick = () => runExcel2Pdf(true);

    root.querySelector('#cew-go').onclick = async () => {
      if (!excelFile) return;
      try {
        global.AcroApp?.setLoading(true, `Converting ${excelFile.name} to Word (.docx)...`);
        const blob = await global.OfficeConverter.convertExcelToWordBlob(await excelFile.arrayBuffer(), excelFile.name, {
          sheetName: root.querySelector('#cew-sheet').value,
        });
        const outName = excelFile.name.replace(/\.(xlsx?|csv)$/i, '') + '.docx';
        downloadBlob(blob, outName);
        global.AcroApp?.toast(`Saved ${outName}`, 'success');
      } catch (err) { global.AcroApp?.toast('Excel→Word failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };

    // PDF → Word & PDF → Excel
    root.querySelector('#cp2w-go').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Converting PDF to Word (.docx)...');
        const blob = await global.OfficeConverter.convertCurrentPdfToWordBlob(state.pages, state.sources, state.fileName);
        const outName = state.fileName.replace(/\.pdf$/i, '') + '.docx';
        downloadBlob(blob, outName);
        global.AcroApp?.toast(`Saved ${outName}`, 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#cp2e-go').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Converting PDF to Excel (.xlsx)...');
        const blob = await global.OfficeConverter.convertCurrentPdfToExcelBlob(state.pages, state.sources);
        const outName = state.fileName.replace(/\.pdf$/i, '') + '.xlsx';
        downloadBlob(blob, outName);
        global.AcroApp?.toast(`Saved ${outName}`, 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };

    // PDF → PowerPoint (.pptx) & HTML → PDF
    root.querySelector('#cp2p-go').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Building PowerPoint (.pptx) slides...');
        const blob = await global.OfficeConverter.convertCurrentPdfToPptxBlob(state.pages, state.sources, state.fileName);
        const outName = state.fileName.replace(/\.pdf$/i, '') + '.pptx';
        downloadBlob(blob, outName);
        global.AcroApp?.toast(`Saved ${outName}`, 'success');
      } catch (err) { global.AcroApp?.toast('PDF→PPT failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    const chInput = root.querySelector('#ch-input');
    root.querySelector('#ch-upload-btn').onclick = () => chInput.click();
    chInput.onchange = async () => {
      if (!chInput.files[0]) return;
      root.querySelector('#ch-html').value = await chInput.files[0].text();
    };
    const runHtml2Pdf = async (openInEditor) => {
      const html = root.querySelector('#ch-html').value.trim();
      if (!html) return global.AcroApp?.toast('Paste HTML or upload an .html file first', 'warning');
      try {
        global.AcroApp?.setLoading(true, 'Rendering HTML to PDF...');
        const bytes = await global.OfficeConverter.convertHtmlToPdfBytes(html, 'HTML_Document');
        if (openInEditor) { closeModal(); await global.AcroApp?.loadPdfBytes(bytes, 'HTML_Document.pdf'); }
        else { downloadBlob(new Blob([bytes], { type: 'application/pdf' }), 'HTML_Document.pdf'); global.AcroApp?.toast('Saved HTML_Document.pdf', 'success'); }
      } catch (err) { global.AcroApp?.toast('HTML→PDF failed: ' + err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#ch-dl').onclick = () => runHtml2Pdf(false);
    root.querySelector('#ch-open').onclick = () => runHtml2Pdf(true);

    if (initialFile) {
      if (/\.docx?$/i.test(initialFile.name)) { showTab('word2pdf'); setWordFile(initialFile); }
      else if (/\.(xlsx?|csv)$/i.test(initialFile.name)) { showTab(initialTab || 'excel2pdf'); setExcelFile(initialFile); }
    }
  }

  /* ===================== 19. Sejda-Style Print & Layout Tools (Grayscale, Resize, N-Up) ===================== */
  function openPrintToolsModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const body = `
      <div class="insp-section">
        <div class="insp-title">Grayscale / Black &amp; White PDF</div>
        <p style="margin:0;color:var(--text-secondary);font-size:12px">Converts all pages to clean black &amp; white to save printer toner and shrink color scans.</p>
        <button class="mini-btn mini-btn-primary" id="pt-gray"><i data-lucide="contrast"></i> Convert to Grayscale &amp; Download</button>
      </div>
      <div class="insp-section">
        <div class="insp-title">Resize / Standardize Page Size</div>
        <div class="insp-grid-2">
          <div class="form-field"><label>Target Size</label><select id="pt-sz" class="insp-select"><option value="A4">A4</option><option value="Letter">US Letter</option><option value="Legal">Legal</option><option value="A3">A3</option></select></div>
          <div class="form-field"><label>Orientation</label><select id="pt-or" class="insp-select"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></div>
        </div>
        <button class="mini-btn mini-btn-primary" id="pt-resize"><i data-lucide="maximize"></i> Resize All Pages &amp; Download</button>
      </div>
      <div class="insp-section">
        <div class="insp-title">N-Up / Multiple Pages per Sheet</div>
        <div class="insp-grid-2">
          <div class="form-field"><label>Layout</label><select id="pt-nup-cnt" class="insp-select"><option value="2">2 Pages per Sheet (Landscape)</option><option value="4">4 Pages per Sheet (2×2 Grid)</option></select></div>
          <div class="form-field"><label>Sheet Size</label><select id="pt-nup-sz" class="insp-select"><option value="A4">A4</option><option value="Letter">US Letter</option></select></div>
        </div>
        <button class="mini-btn mini-btn-primary" id="pt-nup"><i data-lucide="layout-template"></i> Create N-Up PDF &amp; Download</button>
      </div>
      <div class="insp-section" style="border-bottom:none">
        <div class="insp-title">Flip, Flatten &amp; Clean Annotations (Sejda Tools)</div>
        <div class="insp-grid-2">
          <button class="mini-btn" id="pt-flip-h"><i data-lucide="flip-horizontal"></i> Flip Horizontal</button>
          <button class="mini-btn" id="pt-flip-v"><i data-lucide="flip-vertical"></i> Flip Vertical</button>
          <button class="mini-btn" id="pt-flatten"><i data-lucide="layers"></i> Flatten All Pages</button>
          <button class="mini-btn mini-btn-danger" id="pt-clear-annots"><i data-lucide="trash-2"></i> Delete Annotations</button>
        </div>
      </div>
    `;
    const root = openModal('Page Layout & Print Tools', body, '<button class="mini-btn" id="pt-close">Close</button>');
    root.querySelector('#pt-close').onclick = closeModal;
    const base = state.fileName.replace(/\.pdf$/i, '');

    root.querySelector('#pt-gray').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Converting PDF to grayscale...');
        const bytes = await global.PdfEngine.convertPdfToGrayscaleBytes(state.pages, state.sources, 150, 0.85);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_grayscale.pdf`);
        global.AcroApp?.toast('Grayscale PDF downloaded!', 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#pt-resize').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Resizing pages...');
        const currentBytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
        const bytes = await global.PdfEngine.resizePdfPagesBytes(currentBytes, root.querySelector('#pt-sz').value, root.querySelector('#pt-or').value);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_resized.pdf`);
        global.AcroApp?.toast('Resized PDF downloaded!', 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#pt-nup').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Building N-Up handout PDF...');
        const currentBytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
        const bytes = await global.PdfEngine.createNUpPdfBytes(currentBytes, parseInt(root.querySelector('#pt-nup-cnt').value, 10), root.querySelector('#pt-nup-sz').value);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_nup.pdf`);
        global.AcroApp?.toast('N-Up PDF downloaded!', 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    const runFlip = async (axis) => {
      try {
        global.AcroApp?.setLoading(true, `Flipping pages ${axis}ly...`);
        const bytes = await global.PdfEngine.flipPdfPagesBytes(state.pages, state.sources, axis, 160);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_flipped_${axis}.pdf`);
        global.AcroApp?.toast(`Flipped PDF (${axis}) downloaded!`, 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#pt-flip-h').onclick = () => runFlip('horizontal');
    root.querySelector('#pt-flip-v').onclick = () => runFlip('vertical');
    root.querySelector('#pt-flatten').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Flattening all annotations & forms permanently...');
        const bytes = await global.PdfEngine.flattenAllToPdfBytes(state.pages, state.sources, 160);
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${base}_flattened.pdf`);
        global.AcroApp?.toast('Flattened PDF downloaded!', 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#pt-clear-annots').onclick = () => {
      let removed = 0;
      state.pages.forEach((p) => { removed += (p.annotations || []).length; p.annotations = []; });
      if (removed === 0) return global.AcroApp?.toast('No annotations to delete.', 'info');
      pushHistory(`Delete all annotations (${removed})`);
      state.selectedAnnot = null;
      emit('render-all-annots');
      emit('selection-change');
      global.AcroApp?.toast(`Deleted ${removed} annotation(s)!`, 'success');
      closeModal();
    };
  }

  /* ===================== 20. Global Find & Replace Across Entire PDF (Sejda Signature Feature!) ===================== */
  function openFindReplaceModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
        Replace every occurrence of a word or phrase across all pages in one click (covers original text cleanly and places styled replacement text; works with OCR text too!).
      </p>
      <div class="insp-grid-2">
        <div class="form-field"><label>Find Text</label><input id="fr-find" class="insp-input" placeholder="e.g. 2025" /></div>
        <div class="form-field"><label>Replace With</label><input id="fr-replace" class="insp-input" placeholder="e.g. 2026" /></div>
      </div>
      <div class="insp-row">
        <label class="chk-sm"><input type="checkbox" id="fr-case" /> Match case</label>
        <label class="chk-sm"><input type="checkbox" id="fr-auto" checked /> Auto-match colors &amp; font</label>
      </div>
      <div class="insp-row" id="fr-manual-bg-row" style="opacity:0.55">
        <label class="muted-sm">Fallback Cover Color</label>
        <input id="fr-bg" type="color" class="insp-color" value="#ffffff" />
      </div>
      <div id="fr-status" class="muted-sm"></div>
    `;
    const footer = `
      <button class="mini-btn" id="fr-cancel">Cancel</button>
      <button class="mini-btn mini-btn-primary" id="fr-go"><i data-lucide="replace-all"></i> Replace All</button>
    `;
    const root = openModal('Find & Replace Text', body, footer, 'modal-sm');
    root.querySelector('#fr-cancel').onclick = closeModal;
    const autoChk = root.querySelector('#fr-auto');
    const manualRow = root.querySelector('#fr-manual-bg-row');
    autoChk.onchange = () => { manualRow.style.opacity = autoChk.checked ? '0.55' : '1'; };

    root.querySelector('#fr-go').onclick = async () => {
      const findStr = root.querySelector('#fr-find').value;
      const repStr = root.querySelector('#fr-replace').value;
      if (!findStr) return global.AcroApp?.toast('Enter text to find', 'warning');
      const matchCase = root.querySelector('#fr-case').checked;
      const autoMatch = autoChk.checked;
      const manualBg = root.querySelector('#fr-bg').value;
      const re = new RegExp(findStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
      let count = 0;

      for (const pe of state.pages) {
        if (pe.blank && !pe.ocrWords?.length) continue;
        const src = state.sources.get(pe.sourceId);
        const data = await global.PdfEngine.getPageTextRunsWithOcr(pe, src);
        const runs = data.runs || [];
        const matches = runs.filter((r) => {
          re.lastIndex = 0;
          return re.test(r.str || r.text || '');
        });
        if (!matches.length) continue;

        // Reuse rendered DOM canvas if visible, otherwise render offscreen once for this page
        let pageCanvas = null;
        if (autoMatch) {
          pageCanvas = document.querySelector(`.page-wrapper[data-page-uid="${pe.uid}"] canvas.pdf-canvas`);
          if (!pageCanvas && global.PdfEngine.renderPageOffscreenCanvas) {
            try { pageCanvas = await global.PdfEngine.renderPageOffscreenCanvas(src, pe, 1.0); } catch {}
          }
        }
        const widthPt = data.widthPt || pe.widthPt || 612;
        const heightPt = data.heightPt || pe.heightPt || 792;
        const padXPt = 0.8;
        const padYPt = 0.3;

        for (const r of matches) {
          const orig = r.str || r.text || '';
          re.lastIndex = 0;
          const replaced = orig.replace(re, repStr);
          const sampled = autoMatch && pageCanvas && global.PdfEngine.sampleRunColors
            ? global.PdfEngine.sampleRunColors(pageCanvas, r)
            : { bgColor: manualBg, color: '#111827' };
          const padX = padXPt / widthPt;
          const padY = padYPt / heightPt;
          const ax = Math.max(0, r.x - padX);
          const ay = Math.max(0, r.y - padY);
          const aw = Math.min(1 - ax, r.w + padX * 2);
          const ah = Math.min(1 - ay, r.h + padY * 2);
          pe.annotations.push({
            id: uid('et'),
            type: 'edit-text',
            x: ax,
            y: ay,
            w: aw,
            origW: aw,
            h: ah,
            padX: padXPt,
            padY: padYPt,
            lineHeight: 1.04,
            text: replaced,
            fontFamily: (autoMatch && r.family) ? r.family : (state.toolProps.fontFamily || 'Helvetica'),
            fontSize: Math.max(6, Math.min(72, Math.round((r.fontSizePt || 12) * 10) / 10)),
            color: autoMatch ? sampled.color : '#111827',
            bgColor: autoMatch ? sampled.bgColor : manualBg,
            borderColor: 'transparent',
            borderWidth: 0,
            bold: typeof r.bold === 'boolean' ? r.bold : /bold/i.test(r.fontName || ''),
            italic: typeof r.italic === 'boolean' ? r.italic : /italic|oblique/i.test(r.fontName || ''),
            align: 'left',
            opacity: 1,
            rotation: 0,
          });
          count++;
        }
      }

      if (count > 0) {
        pushHistory(`Replace "${findStr}" (${count})`);
        emit('render-all-annots');
        emit('selection-change');
        global.AcroApp?.toast(`Replaced ${count} occurrence(s) across PDF!`, 'success');
        closeModal();
      } else {
        root.querySelector('#fr-status').textContent = `No matches found for "${findStr}".`;
      }
    };
    setTimeout(() => root.querySelector('#fr-find')?.focus(), 20);
  }

  /* ===================== 21. Repair Damaged PDF (iLovePDF Parity!) ===================== */
  function openRepairPdfModal() {
    let repairFile = null;
    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
        Rebuilds broken xref tables, cleans malformed object streams, and recovers readable pages from damaged PDFs. Runs 100% locally.
      </p>
      <div class="drop-zone-card" id="rp-drop" style="margin:0;padding:16px">
        <i data-lucide="wrench"></i>
        <div><strong id="rp-label">Select a damaged or buggy PDF file</strong><span>Structural rebuild first, with optional deep raster recovery</span></div>
      </div>
      <input id="rp-input" type="file" accept="application/pdf,.pdf" hidden />
      <label class="chk-sm" style="margin-top:8px"><input type="checkbox" id="rp-deep" /> Force deep page-by-page raster recovery (best for severely broken PDFs)</label>
      <div id="rp-status" class="muted-sm"></div>
      <div class="insp-grid-2" style="margin-top:8px">
        <button class="mini-btn" id="rp-dl" disabled><i data-lucide="download"></i> Repair &amp; Download</button>
        <button class="mini-btn mini-btn-primary" id="rp-open" disabled><i data-lucide="folder-open"></i> Repair &amp; Open</button>
      </div>
    `;
    const root = openModal('Repair PDF', body, '<button class="mini-btn" id="rp-close">Close</button>', 'modal-sm');
    root.querySelector('#rp-close').onclick = closeModal;
    const inp = root.querySelector('#rp-input');
    root.querySelector('#rp-drop').onclick = () => inp.click();
    inp.onchange = () => {
      if (!inp.files[0]) return;
      repairFile = inp.files[0];
      root.querySelector('#rp-label').textContent = `${repairFile.name} (${formatBytes(repairFile.size)})`;
      root.querySelector('#rp-dl').disabled = false;
      root.querySelector('#rp-open').disabled = false;
    };
    const run = async (openInEditor) => {
      if (!repairFile) return;
      try {
        global.AcroApp?.setLoading(true, 'Repairing PDF structure...');
        const raw = new Uint8Array(await repairFile.arrayBuffer());
        const res = await global.OfficeConverter.repairPdfBytes(raw, root.querySelector('#rp-deep').checked);
        const outName = repairFile.name.replace(/\.pdf$/i, '') + '_repaired.pdf';
        root.querySelector('#rp-status').textContent = `Recovered ${res.pageCount} page(s) via ${res.method}.`;
        if (openInEditor) { closeModal(); await global.AcroApp?.loadPdfBytes(res.bytes, outName); }
        else { downloadBlob(new Blob([res.bytes], { type: 'application/pdf' }), outName); global.AcroApp?.toast(`Repaired ${res.pageCount} page(s)!`, 'success'); }
      } catch (err) {
        global.AcroApp?.toast('Repair failed: ' + err.message, 'error');
      } finally { global.AcroApp?.setLoading(false); }
    };
    root.querySelector('#rp-dl').onclick = () => run(false);
    root.querySelector('#rp-open').onclick = () => run(true);
  }

  global.AcroModals = {
    openModal,
    closeModal,
    openSignatureModal,
    openStampModal,
    openNoteEditor,
    openLinkEditor,
    openMergeModal,
    openImagesToPdfModal,
    openSplitModal,
    openWatermarkModal,
    openHeaderFooterModal,
    openBackgroundModal,
    openCompressModal,
    openExportModal,
    openMetadataModal,
    openSearchRedactModal,
    openPasswordModal,
    openCommandPalette,
    openShortcutsModal,
    openOcrModal,
    openConverterHubModal,
    openPrintToolsModal,
    openFindReplaceModal,
    openRepairPdfModal,
  };
})(window);
