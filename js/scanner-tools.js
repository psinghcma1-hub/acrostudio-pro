/* AcroStudio Pro — Camera Document Scanner & Offline GST / Invoice Auto-Extractor */
(function (global) {
  'use strict';

  const { state } = global.AcroState;
  const Modals = global.AcroModals;
  const Engine = global.PdfEngine;

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ===================== 1. CAMERA DOCUMENT SCANNER ===================== */
  function applyScanFilter(canvas, filter) {
    if (!filter || filter === 'orig') return canvas;
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (filter === 'bright') {
        d[i] = Math.min(255, Math.round(d[i] * 1.15 + 14));
        d[i + 1] = Math.min(255, Math.round(d[i + 1] * 1.15 + 14));
        d[i + 2] = Math.min(255, Math.round(d[i + 2] * 1.15 + 14));
      } else {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = filter === 'bw'
          ? (lum > 148 ? 255 : Math.max(0, Math.round((lum - 80) * 1.8)))
          : Math.max(0, Math.min(255, Math.round((lum - 128) * 1.32 + 136)));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function openCameraScannerModal() {
    let stream = null;
    const scans = []; // { dataUrl, filter }

    const body = `
      <div style="display:flex;flex-direction:column;gap:10px">
        <div style="position:relative;background:#0f1115;border-radius:var(--radius-md);overflow:hidden;border:1px solid var(--border);min-height:180px;display:grid;place-items:center">
          <video id="sc-video" autoplay playsinline muted style="width:100%;max-height:280px;object-fit:contain;display:none"></video>
          <div id="sc-placeholder" class="muted-sm" style="padding:20px;text-align:center">
            Start your camera (rear camera on Android) OR pick a document photo below.
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:space-between">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="mini-btn" id="sc-start-cam"><i data-lucide="camera"></i> Start Camera</button>
            <button class="mini-btn mini-btn-primary" id="sc-snap" disabled><i data-lucide="aperture"></i> Capture Page</button>
            <button class="mini-btn" id="sc-upload"><i data-lucide="image-plus"></i> Photo / Gallery</button>
          </div>
          <select id="sc-filter" class="insp-select" style="width:165px">
            <option value="gray" selected>Crisp Document (Gray)</option>
            <option value="bw">Magic B&amp;W (Clean Scan)</option>
            <option value="bright">Bright Color</option>
            <option value="orig">Original Photo</option>
          </select>
        </div>
        <input id="sc-file" type="file" accept="image/*" capture="environment" multiple hidden />
        <div class="insp-title" id="sc-count">Scanned Pages (0)</div>
        <div id="sc-thumbs" style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px"></div>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="sc-cancel">Cancel</button>
      <button class="mini-btn" id="sc-build-ocr" disabled><i data-lucide="scan-text"></i> Create PDF &amp; Run OCR</button>
      <button class="mini-btn mini-btn-primary" id="sc-build" disabled><i data-lucide="file-plus"></i> Create PDF</button>
    `;
    const root = Modals.openModal('Camera Document Scanner', body, footer, 'modal-lg');

    const stopCam = () => {
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    };
    const cleanupAndClose = () => { stopCam(); Modals.closeModal(); };
    root.querySelector('#sc-cancel').onclick = cleanupAndClose;
    root.querySelector('#modal-close-x').onclick = cleanupAndClose;

    const renderScans = () => {
      root.querySelector('#sc-count').textContent = `Scanned Pages (${scans.length})`;
      root.querySelector('#sc-build').disabled = scans.length === 0;
      root.querySelector('#sc-build-ocr').disabled = scans.length === 0;
      const box = root.querySelector('#sc-thumbs');
      box.innerHTML = scans.map((s, i) => `
        <div style="position:relative;flex-shrink:0;border:1px solid var(--border-strong);border-radius:6px;overflow:hidden;background:#fff">
          <img src="${s.dataUrl}" style="height:88px;display:block" />
          <button data-scdel="${i}" style="position:absolute;top:2px;right:2px;background:#ef4444;color:#fff;width:18px;height:18px;border-radius:50%;font-size:11px;display:grid;place-items:center">&times;</button>
        </div>
      `).join('');
      box.querySelectorAll('[data-scdel]').forEach((b) => b.onclick = () => { scans.splice(Number(b.dataset.scdel), 1); renderScans(); });
    };

    const addCanvas = (rawCanvas) => {
      applyScanFilter(rawCanvas, root.querySelector('#sc-filter').value);
      scans.push({ dataUrl: rawCanvas.toDataURL('image/jpeg', 0.9) });
      renderScans();
    };

    const video = root.querySelector('#sc-video');
    root.querySelector('#sc-start-cam').onclick = async () => {
      try {
        stopCam();
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false });
        video.srcObject = stream;
        video.style.display = 'block';
        root.querySelector('#sc-placeholder').style.display = 'none';
        root.querySelector('#sc-snap').disabled = false;
      } catch (err) {
        global.AcroApp?.toast('Camera unavailable: ' + err.message + ' — use Photo / Gallery button instead.', 'warning');
      }
    };

    root.querySelector('#sc-snap').onclick = () => {
      if (!video.videoWidth) return;
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d').drawImage(video, 0, 0);
      addCanvas(c);
      global.AcroApp?.toast(`Captured page ${scans.length}!`, 'success');
    };

    const fileIn = root.querySelector('#sc-file');
    root.querySelector('#sc-upload').onclick = () => fileIn.click();
    fileIn.onchange = async () => {
      for (const f of fileIn.files) {
        await new Promise((resolve) => {
          const fr = new FileReader();
          fr.onload = () => {
            const img = new Image();
            img.onload = () => {
              const c = document.createElement('canvas');
              const sc = Math.min(1, 1800 / Math.max(img.width, img.height));
              c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
              c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
              addCanvas(c);
              resolve();
            };
            img.onerror = resolve;
            img.src = fr.result;
          };
          fr.readAsDataURL(f);
        });
      }
      fileIn.value = '';
    };

    const buildPdf = async (runOcrAfter) => {
      if (!scans.length) return;
      try {
        stopCam();
        global.AcroApp?.setLoading(true, 'Building scanned PDF...');
        const bytes = await Engine.createPdfFromImages(scans, { pageSize: 'A4', orientation: 'portrait', margin: 16 });
        Modals.closeModal();
        await global.AcroApp?.loadPdfBytes(bytes, `Scan_${new Date().toISOString().slice(0, 10)}.pdf`);
        if (runOcrAfter) Modals.openOcrModal();
      } catch (err) {
        global.AcroApp?.toast('Scan PDF failed: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };
    root.querySelector('#sc-build').onclick = () => buildPdf(false);
    root.querySelector('#sc-build-ocr').onclick = () => buildPdf(true);
  }

  /* ===================== 2. OFFLINE INVOICE / GST AUTO-EXTRACTOR ===================== */
  function parseInvoiceFields(rawText) {
    const t = String(rawText || '');
    const pick = (re) => { const m = t.match(re); return m ? (m[1] || m[0]).trim() : ''; };
    const all = (re) => [...new Set([...t.matchAll(re)].map((m) => m[0].trim()))];

    return {
      invoice_no: pick(/(?:invoice|inv|bill|challan|receipt)\s*(?:no\.?|num\.?|number|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,24})/i),
      date: pick(/\b(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2})\b/),
      gstin: all(/\b\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/g).join(', '),
      pan: all(/\b[A-Z]{5}\d{4}[A-Z]\b/g).join(', '),
      emails: all(/[\w.+-]+@[\w-]+\.[\w.-]+/g).join(', '),
      phones: all(/(?:\+91[\s-]?)?(?:\(?0?\d{3,4}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,5}/g).filter((x) => x.replace(/\D/g, '').length >= 10).slice(0, 3).join(', '),
      amounts: all(/(?:₹|Rs\.?|INR|\$)\s?[\d,]+(?:\.\d{1,2})?/gi).slice(-5).join(', '),
      total_amount: pick(/(?:grand\s*total|total\s*due|total\s*amount|net\s*payable|total)\s*[:\-]?\s*((?:₹|Rs\.?|INR|\$)?\s?[\d,]+(?:\.\d{1,2})?)/i),
    };
  }

  async function openInvoiceExtractorModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open an invoice/bill PDF first', 'warning');
    global.AcroApp?.setLoading(true, 'Extracting invoice & GST fields...');
    let fullText = '';
    try {
      const parts = [];
      for (let i = 0; i < state.pages.length; i++) {
        const pe = state.pages[i];
        const src = state.sources.get(pe.sourceId);
        const { runs } = await Engine.getPageTextRunsWithOcr(pe, src);
        parts.push((runs || []).map((r) => r.str || r.text || '').join(' '));
      }
      fullText = parts.join('\n');
    } finally {
      global.AcroApp?.setLoading(false);
    }

    const fields = parseInvoiceFields(fullText);
    const labels = [
      ['invoice_no', 'Invoice / Bill #'],
      ['date', 'Date'],
      ['gstin', 'GSTIN (India)'],
      ['pan', 'PAN Number'],
      ['total_amount', 'Total / Payable'],
      ['amounts', 'Detected Amounts'],
      ['emails', 'Email(s)'],
      ['phones', 'Phone(s)'],
    ];

    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.2px">
        Automatically extracts key invoice &amp; GST fields offline (uses OCR text if you ran OCR on scanned bills). Edit any value before exporting!
      </p>
      <div style="display:flex;flex-direction:column;gap:8px">
        ${labels.map(([k, lbl]) => `
          <div class="insp-row">
            <label style="width:130px;font-weight:600">${lbl}</label>
            <input class="insp-input" data-invf="${k}" value="${esc(fields[k])}" placeholder="Not detected" />
          </div>
        `).join('')}
      </div>
      <div class="form-hint">Tip: For scanned/image invoices, run <strong>OCR (Hindi+English)</strong> first, then reopen this extractor!</div>
    `;
    const footer = `
      <button class="mini-btn" id="inv-copy-json"><i data-lucide="copy"></i> Copy JSON</button>
      <button class="mini-btn mini-btn-primary" id="inv-dl-xlsx"><i data-lucide="file-spreadsheet"></i> Export to Excel (.XLSX)</button>
    `;
    const root = Modals.openModal('GST & Invoice Auto-Extractor', body, footer, 'modal-lg');

    const collect = () => {
      const out = { file_name: state.fileName };
      root.querySelectorAll('[data-invf]').forEach((inp) => out[inp.dataset.invf] = inp.value.trim());
      return out;
    };
    root.querySelector('#inv-copy-json').onclick = async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify(collect(), null, 2));
        global.AcroApp?.toast('Invoice JSON copied!', 'success');
      } catch {}
    };
    root.querySelector('#inv-dl-xlsx').onclick = async () => {
      await global.AcroLoader?.ensureXlsx();
      if (!global.XLSX) return global.AcroApp?.toast('SheetJS failed to load', 'error');
      const row = collect();
      const ws = global.XLSX.utils.json_to_sheet([row]);
      const wb = global.XLSX.utils.book_new();
      global.XLSX.utils.book_append_sheet(wb, ws, 'Invoice');
      const buf = global.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      Engine.downloadBlob(
        new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        state.fileName.replace(/\.pdf$/i, '') + '_invoice.xlsx'
      );
      global.AcroApp?.toast('Exported invoice fields to Excel!', 'success');
    };
  }

  global.AcroScanner = {
    openCameraScannerModal,
    openInvoiceExtractorModal,
  };
})(window);
