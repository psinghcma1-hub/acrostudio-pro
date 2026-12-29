/* AcroStudio Pro — Pro Tools: Batch Processing, Compare PDF (Visual + Text Diff), Deskew & Vector Template Library */
(function (global) {
  'use strict';

  const { PDFDocument, StandardFonts, rgb } = global.PDFLib;
  const { state, uid, pushHistory } = global.AcroState;
  const Engine = global.PdfEngine;
  const Modals = global.AcroModals;

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ===================== 1. BATCH PROCESSING MODAL ===================== */
  function openBatchModal() {
    const files = [];
    const body = `
      <div class="drop-zone-card" id="batch-drop" style="margin:0;padding:14px">
        <i data-lucide="files"></i>
        <div><strong id="batch-label">Click to select multiple PDF files (2–50+)</strong><span>Processed 100% locally and downloaded together in one ZIP</span></div>
      </div>
      <input id="batch-input" type="file" accept=".pdf,application/pdf" multiple hidden />
      <div id="batch-list" class="file-list" style="max-height:150px;overflow-y:auto"></div>
      <div class="insp-grid-2">
        <div class="form-field">
          <label>Batch Action</label>
          <select id="batch-action" class="insp-select">
            <option value="compress">Compress / Optimize PDFs</option>
            <option value="ocr">Run Offline OCR → Searchable PDF + .TXT</option>
            <option value="watermark">Add Watermark to All PDFs</option>
            <option value="grayscale">Convert All to Grayscale (B&amp;W)</option>
            <option value="sanitize">Strip All Metadata (Sanitize)</option>
            <option value="resize-a4">Resize All Pages to A4</option>
            <option value="to-docx">Convert All PDFs → Word (.docx)</option>
            <option value="to-xlsx">Convert All PDFs → Excel (.xlsx)</option>
          </select>
        </div>
        <div class="form-field" id="batch-ocr-wrap" hidden>
          <label>OCR Language (100% Offline)</label>
          <select id="batch-ocr-lang" class="insp-select">
            <option value="eng">English (Offline)</option>
            <option value="hin">Hindi / हिन्दी (Offline)</option>
            <option value="eng+hin" selected>Mixed: English + Hindi (Offline)</option>
          </select>
        </div>
        <div class="form-field" id="batch-wm-wrap" hidden>
          <label>Watermark Text</label>
          <input id="batch-wm-text" class="insp-input" value="CONFIDENTIAL" />
        </div>
        <div class="form-field" id="batch-comp-wrap">
          <label>Compression Quality</label>
          <select id="batch-comp-q" class="insp-select">
            <option value="high">High (180 DPI, 82%)</option>
            <option value="balanced" selected>Balanced (130 DPI, 68%)</option>
            <option value="small">Smallest (96 DPI, 48%)</option>
          </select>
        </div>
      </div>
      <div id="batch-prog-wrap" class="ocr-progress-wrap" hidden>
        <div class="ocr-meta-row"><strong id="batch-status">Starting...</strong><span id="batch-pct">0%</span></div>
        <div class="ocr-progress-bar"><div class="ocr-progress-fill" id="batch-fill"></div></div>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="batch-cancel">Close</button>
      <button class="mini-btn mini-btn-primary" id="batch-run" disabled><i data-lucide="zap"></i> Process &amp; Download ZIP</button>
    `;
    const root = Modals.openModal('Batch PDF Processor', body, footer, 'modal-lg');

    const renderList = () => {
      root.querySelector('#batch-run').disabled = files.length === 0;
      root.querySelector('#batch-label').textContent = files.length ? `${files.length} PDF file(s) queued (click to add more)` : 'Click to select multiple PDF files (2–50+)';
      const el = root.querySelector('#batch-list');
      el.innerHTML = files.map((f, i) => `
        <div class="file-list-item" style="cursor:default">
          <i data-lucide="file-text"></i>
          <div class="file-list-info"><strong>${esc(f.name)}</strong><span>${Engine.formatBytes(f.size)}</span></div>
          <button class="mini-icon-btn" data-bdel="${i}"><i data-lucide="x"></i></button>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [el] });
      el.querySelectorAll('[data-bdel]').forEach((b) => b.onclick = () => { files.splice(Number(b.dataset.bdel), 1); renderList(); });
    };

    const inp = root.querySelector('#batch-input');
    root.querySelector('#batch-drop').onclick = () => inp.click();
    inp.onchange = () => { files.push(...inp.files); renderList(); inp.value = ''; };

    const actSel = root.querySelector('#batch-action');
    actSel.onchange = () => {
      root.querySelector('#batch-wm-wrap').hidden = actSel.value !== 'watermark';
      root.querySelector('#batch-comp-wrap').hidden = actSel.value !== 'compress';
      root.querySelector('#batch-ocr-wrap').hidden = actSel.value !== 'ocr';
    };
    root.querySelector('#batch-cancel').onclick = Modals.closeModal;

    root.querySelector('#batch-run').onclick = async () => {
      const action = actSel.value;
      const runBtn = root.querySelector('#batch-run');
      runBtn.disabled = true;
      root.querySelector('#batch-prog-wrap').hidden = false;

      const zip = new global.JSZip();
      const compMap = { high: { dpi: 180, quality: 0.82 }, balanced: { dpi: 130, quality: 0.68 }, small: { dpi: 96, quality: 0.48 } };
      const ocrSummary = [];

      try {
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const pct = Math.round((i / files.length) * 100);
          root.querySelector('#batch-status').textContent = `Processing ${i + 1}/${files.length}: ${f.name}`;
          root.querySelector('#batch-pct').textContent = `${pct}%`;
          root.querySelector('#batch-fill').style.width = `${pct}%`;

          const bytes = new Uint8Array(await f.arrayBuffer());
          const pdfJsDoc = await Engine.loadPdfJsDocument(bytes);
          const srcId = uid('bsrc');
          const tmpSources = new Map([[srcId, { id: srcId, bytes, pdfJsDoc, name: f.name }]]);
          const tmpPages = [];
          for (let p = 0; p < pdfJsDoc.numPages; p++) {
            const pg = await pdfJsDoc.getPage(p + 1);
            const vp = pg.getViewport({ scale: 1 });
            tmpPages.push({ uid: uid('bpg'), sourceId: srcId, sourcePageIndex: p, rotation: pg.rotate || 0, cropBox: null, widthPt: vp.width, heightPt: vp.height, blank: false, annotations: [] });
          }

          const base = f.name.replace(/\.pdf$/i, '');
          if (action === 'compress') {
            const out = await Engine.exportPdf({ pages: tmpPages, sources: tmpSources, compress: compMap[root.querySelector('#batch-comp-q').value] });
            zip.file(`${base}_compressed.pdf`, out);
          } else if (action === 'ocr') {
            const lang = root.querySelector('#batch-ocr-lang').value || 'eng';
            const textParts = [];
            let fileWords = 0, confSum = 0;
            for (let pIdx = 0; pIdx < tmpPages.length; pIdx++) {
              root.querySelector('#batch-status').textContent = `OCR ${i + 1}/${files.length} (${f.name}) — Page ${pIdx + 1}/${tmpPages.length}...`;
              const pe = tmpPages[pIdx];
              const canvas = await Engine.renderPageOffscreenCanvas(tmpSources.get(srcId), pe, 2.2);
              const res = await global.AcroOcr.recognizeCanvas(canvas, lang);
              pe.ocrWords = res.words || [];
              fileWords += pe.ocrWords.length;
              confSum += res.confidence || 0;
              textParts.push(`--- Page ${pIdx + 1} (${res.confidence || 0}% conf) ---\n${res.text || ''}`);
            }
            const avgConf = tmpPages.length ? Math.round(confSum / tmpPages.length) : 0;
            const out = await Engine.exportPdf({ pages: tmpPages, sources: tmpSources });
            zip.file(`${base}_searchable.pdf`, out);
            zip.file(`${base}_ocr.txt`, textParts.join('\n\n'));
            ocrSummary.push(`${f.name}: ${tmpPages.length} page(s), ${fileWords} words, ${avgConf}% avg conf`);
          } else if (action === 'watermark') {
            const eff = global.AcroState.createDefaultEffects();
            eff.watermark.enabled = true;
            eff.watermark.text = root.querySelector('#batch-wm-text').value.trim() || 'CONFIDENTIAL';
            const out = await Engine.exportPdf({ pages: tmpPages, sources: tmpSources, effects: eff });
            zip.file(`${base}_watermarked.pdf`, out);
          } else if (action === 'grayscale') {
            const out = await Engine.convertPdfToGrayscaleBytes(tmpPages, tmpSources, 150, 0.85);
            zip.file(`${base}_grayscale.pdf`, out);
          } else if (action === 'sanitize') {
            const out = await Engine.exportPdf({ pages: tmpPages, sources: tmpSources, sanitizeMetadata: true });
            zip.file(`${base}_sanitized.pdf`, out);
          } else if (action === 'resize-a4') {
            const out = await Engine.resizePdfPagesBytes(bytes, 'A4', 'portrait');
            zip.file(`${base}_A4.pdf`, out);
          } else if (action === 'to-docx') {
            const blob = await global.OfficeConverter.convertCurrentPdfToWordBlob(tmpPages, tmpSources, f.name);
            zip.file(`${base}.docx`, blob);
          } else if (action === 'to-xlsx') {
            const blob = await global.OfficeConverter.convertCurrentPdfToExcelBlob(tmpPages, tmpSources);
            zip.file(`${base}.xlsx`, blob);
          }
          try { pdfJsDoc.destroy(); } catch {}
        }

        root.querySelector('#batch-status').textContent = 'Building ZIP archive...';
        root.querySelector('#batch-pct').textContent = '100%';
        root.querySelector('#batch-fill').style.width = '100%';

        if (action === 'ocr' && ocrSummary.length) {
          zip.file('OCR_Summary.txt', `AcroStudio Pro Batch OCR Report (${new Date().toLocaleString()})\n\n` + ocrSummary.join('\n'));
        }
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        Engine.downloadBlob(zipBlob, `AcroStudio_Batch_${action}.zip`);
        global.AcroApp?.toast(`Batch complete! Downloaded ${files.length} processed file(s).`, 'success');
        Modals.closeModal();
      } catch (err) {
        global.AcroApp?.toast('Batch error: ' + err.message, 'error');
        runBtn.disabled = false;
      }
    };
  }

  /* ===================== 2. COMPARE TWO PDFs (Visual Pixel Diff + Text Diff!) ===================== */
  function openCompareModal() {
    let docA = null, nameA = '', docB = null, nameB = '';
    const body = `
      <div class="insp-grid-2">
        <div class="drop-zone-card" id="cmp-drop-a" style="margin:0;padding:12px">
          <i data-lucide="file-text"></i>
          <div><strong id="cmp-label-a">${state.hasDoc ? `Using open PDF: ${esc(state.fileName)}` : 'Select PDF A (Original)'}</strong><span>${state.hasDoc ? 'Click to choose another file' : 'Base document'}</span></div>
        </div>
        <div class="drop-zone-card" id="cmp-drop-b" style="margin:0;padding:12px">
          <i data-lucide="file-diff"></i>
          <div><strong id="cmp-label-b">Select PDF B (Modified)</strong><span>Compare against PDF A</span></div>
        </div>
      </div>
      <input id="cmp-in-a" type="file" accept=".pdf,application/pdf" hidden />
      <input id="cmp-in-b" type="file" accept=".pdf,application/pdf" hidden />

      <div id="cmp-controls" hidden style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:6px">
          <button class="mini-btn" id="cmp-prev">Prev</button>
          <span id="cmp-page-label" class="muted-sm">Page 1</span>
          <button class="mini-btn" id="cmp-next">Next</button>
        </div>
        <span id="cmp-stats" class="ocr-conf-badge">Ready</span>
        <div class="seg-group" style="width:200px">
          <button class="seg-btn active" data-cmode="visual">Visual Diff</button>
          <button class="seg-btn" data-cmode="text">Text Diff</button>
        </div>
      </div>

      <div id="cmp-visual-wrap" hidden class="cmp-canvas-grid">
        <div><div class="muted-sm" style="margin-bottom:4px">Original (A)</div><canvas id="cmp-ca"></canvas></div>
        <div><div class="muted-sm" style="margin-bottom:4px">Diff Overlay (Magenta = Changed)</div><canvas id="cmp-cd"></canvas></div>
      </div>
      <div id="cmp-text-wrap" hidden class="cmp-text-diff"></div>
    `;
    const root = Modals.openModal('Compare Two PDFs', body, '<button class="mini-btn" id="cmp-close">Close</button>', 'modal-lg');
    root.querySelector('#cmp-close').onclick = () => {
      try { if (docA && !docA._isShared) docA.destroy(); if (docB) docB.destroy(); } catch {}
      Modals.closeModal();
    };

    if (state.hasDoc && state.pages[0]?.sourceId) {
      const src = state.sources.get(state.pages[0].sourceId);
      if (src?.pdfJsDoc) { docA = src.pdfJsDoc; docA._isShared = true; nameA = state.fileName; }
    }

    let curPage = 1, mode = 'visual';
    const inA = root.querySelector('#cmp-in-a'), inB = root.querySelector('#cmp-in-b');
    root.querySelector('#cmp-drop-a').onclick = () => inA.click();
    root.querySelector('#cmp-drop-b').onclick = () => inB.click();

    inA.onchange = async () => {
      const f = inA.files[0]; if (!f) return;
      docA = await Engine.loadPdfJsDocument(new Uint8Array(await f.arrayBuffer()));
      nameA = f.name;
      root.querySelector('#cmp-label-a').textContent = f.name;
      if (docA && docB) { curPage = 1; renderCompare(); }
    };
    inB.onchange = async () => {
      const f = inB.files[0]; if (!f) return;
      docB = await Engine.loadPdfJsDocument(new Uint8Array(await f.arrayBuffer()));
      nameB = f.name;
      root.querySelector('#cmp-label-b').textContent = f.name;
      if (docA && docB) { curPage = 1; renderCompare(); }
    };

    root.querySelector('#cmp-prev').onclick = () => { if (curPage > 1) { curPage--; renderCompare(); } };
    root.querySelector('#cmp-next').onclick = () => {
      const maxP = Math.max(docA?.numPages || 1, docB?.numPages || 1);
      if (curPage < maxP) { curPage++; renderCompare(); }
    };
    root.querySelectorAll('[data-cmode]').forEach((b) => b.onclick = () => {
      mode = b.dataset.cmode;
      root.querySelectorAll('[data-cmode]').forEach((x) => x.classList.toggle('active', x === b));
      renderCompare();
    });

    async function renderPageCanvas(doc, pNum, scale = 0.72) {
      const c = document.createElement('canvas');
      if (!doc || pNum > doc.numPages) { c.width = 400; c.height = 520; c.getContext('2d').fillStyle = '#fff'; c.getContext('2d').fillRect(0, 0, 400, 520); return c; }
      const pg = await doc.getPage(pNum);
      const vp = pg.getViewport({ scale });
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: ctx, viewport: vp }).promise;
      return c;
    }

    async function extractLines(doc, pNum) {
      if (!doc || pNum > doc.numPages) return [];
      const pg = await doc.getPage(pNum);
      const tc = await pg.getTextContent();
      const lines = [];
      let lastY = null, cur = '';
      for (const it of tc.items) {
        const y = Math.round(it.transform[5]);
        if (lastY !== null && Math.abs(y - lastY) > 6) { if (cur.trim()) lines.push(cur.trim()); cur = ''; }
        cur += (cur && !cur.endsWith(' ') ? ' ' : '') + it.str;
        lastY = y;
      }
      if (cur.trim()) lines.push(cur.trim());
      return lines;
    }

    async function renderCompare() {
      if (!docA || !docB) return;
      root.querySelector('#cmp-controls').hidden = false;
      const maxP = Math.max(docA.numPages, docB.numPages);
      root.querySelector('#cmp-page-label').textContent = `Page ${curPage} / ${maxP}`;
      root.querySelector('#cmp-visual-wrap').hidden = mode !== 'visual';
      root.querySelector('#cmp-text-wrap').hidden = mode !== 'text';

      if (mode === 'visual') {
        const caSrc = await renderPageCanvas(docA, curPage);
        const cbSrc = await renderPageCanvas(docB, curPage);
        const w = Math.max(caSrc.width, cbSrc.width), h = Math.max(caSrc.height, cbSrc.height);
        const ca = root.querySelector('#cmp-ca'), cd = root.querySelector('#cmp-cd');
        ca.width = cd.width = w; ca.height = cd.height = h;
        const ctxA = ca.getContext('2d'); ctxA.fillStyle = '#fff'; ctxA.fillRect(0, 0, w, h); ctxA.drawImage(caSrc, 0, 0);
        const tmpB = document.createElement('canvas'); tmpB.width = w; tmpB.height = h;
        const ctxB = tmpB.getContext('2d'); ctxB.fillStyle = '#fff'; ctxB.fillRect(0, 0, w, h); ctxB.drawImage(cbSrc, 0, 0);

        const dA = ctxA.getImageData(0, 0, w, h).data;
        const dB = ctxB.getImageData(0, 0, w, h).data;
        const ctxD = cd.getContext('2d');
        const out = ctxD.createImageData(w, h);
        let diffPx = 0;
        for (let i = 0; i < dA.length; i += 4) {
          const delta = Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]);
          if (delta > 36) {
            out.data[i] = 225; out.data[i + 1] = 37; out.data[i + 2] = 120; out.data[i + 3] = 255;
            diffPx++;
          } else {
            out.data[i] = Math.round(dB[i] * 0.85 + 38); out.data[i + 1] = Math.round(dB[i + 1] * 0.85 + 38); out.data[i + 2] = Math.round(dB[i + 2] * 0.85 + 38); out.data[i + 3] = 255;
          }
        }
        ctxD.putImageData(out, 0, 0);
        const pct = ((diffPx / (w * h)) * 100).toFixed(2);
        root.querySelector('#cmp-stats').textContent = diffPx === 0 ? 'Identical page' : `${pct}% pixels changed`;
      } else {
        const lA = await extractLines(docA, curPage);
        const lB = await extractLines(docB, curPage);
        const setA = new Set(lA), setB = new Set(lB);
        const html = [];
        let added = 0, removed = 0;
        for (const l of lA) { if (!setB.has(l)) { removed++; html.push(`<div class="diff-line diff-rem">− ${esc(l)}</div>`); } }
        for (const l of lB) { if (!setA.has(l)) { added++; html.push(`<div class="diff-line diff-add">+ ${esc(l)}</div>`); } else html.push(`<div class="diff-line diff-eq">&nbsp; ${esc(l)}</div>`); }
        root.querySelector('#cmp-text-wrap').innerHTML = html.join('') || '<div class="empty-hint">No text differences found.</div>';
        root.querySelector('#cmp-stats').textContent = `+${added} added / −${removed} removed`;
      }
    }
  }

  /* ===================== 3. PDF TEMPLATE LIBRARY + FINE DESKEW MODAL ===================== */
  const TEMPLATES = [
    { id: 'invoice', name: 'Business Invoice', desc: 'Clean invoice with item table & totals', icon: 'receipt' },
    { id: 'resume', name: 'Modern Resume / CV', desc: 'Two-section professional CV layout', icon: 'user-check' },
    { id: 'agenda', name: 'Meeting Agenda', desc: 'Date, attendees, topics & action items', icon: 'calendar-check' },
    { id: 'letter', name: 'Company Letterhead', desc: 'Executive header, body & signature line', icon: 'file-signature' },
    { id: 'lined', name: 'Lined Notebook', desc: 'Printable ruled writing paper', icon: 'align-justify' },
    { id: 'grid', name: 'Graph / Grid Paper', desc: 'Engineering & math 5mm grid sheet', icon: 'grid-3x3' },
  ];

  async function buildTemplatePdfBytes(id) {
    const doc = await PDFDocument.create();
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const helvB = await doc.embedFont(StandardFonts.HelveticaBold);
    const p = doc.addPage([595.28, 841.89]);
    const slate = rgb(0.09, 0.12, 0.18), red = rgb(0.88, 0.145, 0.105), muted = rgb(0.42, 0.48, 0.56), line = rgb(0.83, 0.86, 0.9);

    if (id === 'invoice') {
      p.drawRectangle({ x: 0, y: 742, width: 595.28, height: 100, color: slate });
      p.drawText('INVOICE', { x: 46, y: 790, size: 28, font: helvB, color: rgb(1, 1, 1) });
      p.drawText('YOUR COMPANY NAME', { x: 46, y: 766, size: 10, font: helv, color: rgb(0.75, 0.8, 0.88) });
      p.drawText('Invoice #: INV-2026-001', { x: 400, y: 796, size: 10, font: helvB, color: rgb(1, 1, 1) });
      p.drawText(`Date: ${new Date().toLocaleDateString()}`, { x: 400, y: 778, size: 10, font: helv, color: rgb(0.8, 0.84, 0.9) });
      p.drawText('BILL TO:', { x: 46, y: 700, size: 9, font: helvB, color: red });
      p.drawText('Client Name / Company\nStreet Address, City, PIN\nEmail: client@example.com', { x: 46, y: 682, size: 10, font: helv, color: slate, lineHeight: 15 });
      const rows = [['Description', 'Qty', 'Rate', 'Amount'], ['Consulting Services', '1', '$1,200.00', '$1,200.00'], ['Support Package', '1', '$300.00', '$300.00'], ['', '', '', '']];
      rows.forEach((r, i) => {
        const y = 580 - i * 32;
        p.drawRectangle({ x: 46, y, width: 503, height: 32, color: i === 0 ? slate : i % 2 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1), borderColor: line, borderWidth: 0.6 });
        [58, 320, 390, 470].forEach((x, c) => p.drawText(r[c], { x, y: y + 11, size: 10, font: i === 0 ? helvB : helv, color: i === 0 ? rgb(1, 1, 1) : slate }));
      });
      p.drawText('TOTAL DUE:  $1,500.00', { x: 396, y: 444, size: 13, font: helvB, color: red });
    } else if (id === 'resume') {
      p.drawRectangle({ x: 0, y: 730, width: 595.28, height: 112, color: slate });
      p.drawText('YOUR FULL NAME', { x: 48, y: 788, size: 26, font: helvB, color: rgb(1, 1, 1) });
      p.drawText('Job Title  •  email@example.com  •  +91 98765 43210  •  City', { x: 48, y: 760, size: 10, font: helv, color: rgb(0.78, 0.83, 0.9) });
      [['PROFESSIONAL SUMMARY', 688], ['WORK EXPERIENCE', 560], ['EDUCATION', 330], ['SKILLS', 210]].forEach(([t, y]) => {
        p.drawText(t, { x: 48, y, size: 12, font: helvB, color: red });
        p.drawLine({ start: { x: 48, y: y - 6 }, end: { x: 548, y: y - 6 }, thickness: 1, color: line });
      });
    } else if (id === 'agenda') {
      p.drawText('MEETING AGENDA', { x: 48, y: 778, size: 22, font: helvB, color: slate });
      p.drawRectangle({ x: 48, y: 766, width: 90, height: 4, color: red });
      ['Date / Time:', 'Location / Link:', 'Attendees:', 'Objective:'].forEach((lbl, i) => {
        const y = 720 - i * 30;
        p.drawText(lbl, { x: 48, y, size: 10.5, font: helvB, color: slate });
        p.drawLine({ start: { x: 150, y: y - 3 }, end: { x: 548, y: y - 3 }, thickness: 0.7, color: line });
      });
      p.drawText('DISCUSSION TOPICS', { x: 48, y: 560, size: 12, font: helvB, color: red });
      for (let i = 0; i < 6; i++) p.drawLine({ start: { x: 48, y: 520 - i * 44 }, end: { x: 548, y: 520 - i * 44 }, thickness: 0.6, color: line });
    } else if (id === 'letter') {
      p.drawRectangle({ x: 0, y: 760, width: 595.28, height: 82, color: rgb(0.96, 0.97, 0.99) });
      p.drawRectangle({ x: 0, y: 756, width: 595.28, height: 4, color: red });
      p.drawText('ORGANIZATION NAME', { x: 48, y: 798, size: 18, font: helvB, color: slate });
      p.drawText('Address  •  Phone  •  website.com', { x: 48, y: 778, size: 9.5, font: helv, color: muted });
      p.drawText(`Date: ${new Date().toLocaleDateString()}`, { x: 48, y: 710, size: 10.5, font: helv, color: slate });
      p.drawText('Dear Recipient,', { x: 48, y: 660, size: 11, font: helv, color: slate });
      p.drawText('Sincerely,', { x: 48, y: 200, size: 11, font: helv, color: slate });
      p.drawLine({ start: { x: 48, y: 140 }, end: { x: 240, y: 140 }, thickness: 0.8, color: slate });
      p.drawText('Authorized Signature', { x: 48, y: 125, size: 9, font: helv, color: muted });
    } else if (id === 'lined') {
      for (let y = 780; y >= 50; y -= 24) p.drawLine({ start: { x: 48, y }, end: { x: 548, y }, thickness: 0.6, color: rgb(0.75, 0.82, 0.92) });
      p.drawLine({ start: { x: 82, y: 800 }, end: { x: 82, y: 40 }, thickness: 0.9, color: rgb(0.94, 0.65, 0.65) });
    } else if (id === 'grid') {
      for (let x = 32; x <= 563; x += 18) p.drawLine({ start: { x, y: 32 }, end: { x, y: 810 }, thickness: 0.4, color: rgb(0.8, 0.86, 0.92) });
      for (let y = 32; y <= 810; y += 18) p.drawLine({ start: { x: 32, y }, end: { x: 563, y }, thickness: 0.4, color: rgb(0.8, 0.86, 0.92) });
    }
    return await doc.save();
  }

  function openTemplatesAndDeskewModal() {
    const body = `
      <div class="insp-title">Start from a Ready PDF Template</div>
      <div class="stamp-grid" style="grid-template-columns:repeat(auto-fill,minmax(165px,1fr))">
        ${TEMPLATES.map((t) => `
          <button class="tool-card" data-tpl="${t.id}" style="padding:12px">
            <i data-lucide="${t.icon}" style="color:var(--accent)"></i>
            <strong>${t.name}</strong>
            <span>${t.desc}</span>
          </button>
        `).join('')}
      </div>
      <div class="insp-section" style="border-top:1px solid var(--border);padding-top:12px;border-bottom:none">
        <div class="insp-title">Fine Deskew / Straighten Scanned Page</div>
        <p style="margin:0;color:var(--text-secondary);font-size:12px">Straighten tilted scanned pages by rotating from -15° to +15° (requires an open PDF).</p>
        <div class="insp-row">
          <label>Tilt Angle (<strong id="dsk-v">0°</strong>)</label>
          <input id="dsk-angle" type="range" min="-15" max="15" step="0.5" value="0" style="width:200px" />
        </div>
        <button class="mini-btn mini-btn-primary" id="dsk-apply" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="compass"></i> Straighten &amp; Download PDF</button>
      </div>
    `;
    const root = Modals.openModal('Templates & Deskew', body, '<button class="mini-btn" id="tpl-close">Close</button>', 'modal-lg');
    root.querySelector('#tpl-close').onclick = Modals.closeModal;
    root.querySelectorAll('[data-tpl]').forEach((btn) => btn.onclick = async () => {
      const id = btn.dataset.tpl;
      const bytes = await buildTemplatePdfBytes(id);
      Modals.closeModal();
      await global.AcroApp?.loadPdfBytes(bytes, `Template_${id}.pdf`);
      global.AcroApp?.toast('Template loaded — edit text, fill & sign!', 'success');
    });

    const ang = root.querySelector('#dsk-angle');
    ang.oninput = () => root.querySelector('#dsk-v').textContent = `${ang.value}°`;
    root.querySelector('#dsk-apply').onclick = async () => {
      const deg = parseFloat(ang.value) || 0;
      if (deg === 0) return global.AcroApp?.toast('Adjust the tilt slider first', 'warning');
      try {
        global.AcroApp?.setLoading(true, `Straightening pages by ${deg}°...`);
        const outDoc = await PDFDocument.create();
        const rad = (deg * Math.PI) / 180;
        for (const pe of state.pages) {
          const canvas = document.createElement('canvas');
          const scale = 150 / 72;
          let wPt = pe.widthPt || 595.28, hPt = pe.heightPt || 841.89;
          const srcC = document.createElement('canvas');
          if (!pe.blank) {
            const pg = await state.sources.get(pe.sourceId).pdfJsDoc.getPage(pe.sourcePageIndex + 1);
            const vp = pg.getViewport({ scale, rotation: pe.rotation });
            srcC.width = Math.round(vp.width); srcC.height = Math.round(vp.height);
            wPt = vp.width / scale; hPt = vp.height / scale;
            const sc = srcC.getContext('2d'); sc.fillStyle = '#fff'; sc.fillRect(0, 0, srcC.width, srcC.height);
            await pg.render({ canvasContext: sc, viewport: vp }).promise;
          } else {
            srcC.width = Math.round(wPt * scale); srcC.height = Math.round(hPt * scale);
            srcC.getContext('2d').fillStyle = '#fff'; srcC.getContext('2d').fillRect(0, 0, srcC.width, srcC.height);
          }
          canvas.width = srcC.width; canvas.height = srcC.height;
          const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(rad); ctx.drawImage(srcC, -srcC.width / 2, -srcC.height / 2);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          const bin = atob(dataUrl.split(',')[1]);
          const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const jpg = await outDoc.embedJpg(u8);
          const op = outDoc.addPage([wPt, hPt]); op.drawImage(jpg, { x: 0, y: 0, width: wPt, height: hPt });
        }
        const saved = await outDoc.save();
        Engine.downloadBlob(new Blob([saved], { type: 'application/pdf' }), state.fileName.replace(/\.pdf$/i, '') + '_deskewed.pdf');
        global.AcroApp?.toast('Deskewed PDF downloaded!', 'success');
      } catch (err) { global.AcroApp?.toast(err.message, 'error'); }
      finally { global.AcroApp?.setLoading(false); }
    };
  }

  global.AcroProTools = {
    openBatchModal,
    openCompareModal,
    openTemplatesAndDeskewModal,
  };
})(window);
