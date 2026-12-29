/* AcroStudio Pro — Advanced Acrobat Features: Native Form Builder, QR Code Studio, SHA-256 Integrity Seal & Bookmark/Outline Editor */
(function (global) {
  'use strict';

  const { state, uid, pushHistory, emit } = global.AcroState;
  const Modals = global.AcroModals;
  const Engine = global.PdfEngine;

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ===================== 1. NATIVE ACROFORM BUILDER ===================== */
  function openFormBuilderModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    if (!Array.isArray(state.customFormFields)) state.customFormFields = [];

    const curPage = state.currentPageIndex + 1;
    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
        Add real, fillable <strong>native PDF AcroForm fields</strong> to any page. When you save the PDF, Adobe Acrobat, Chrome, and Preview will recognize them as interactive form fields!
      </p>
      <div class="insp-grid-3">
        <div class="form-field">
          <label>Field Type</label>
          <select id="fb-type" class="insp-select">
            <option value="text">Text Field</option>
            <option value="textarea">Multi-line Textarea</option>
            <option value="checkbox">Checkbox</option>
            <option value="dropdown">Dropdown Menu</option>
          </select>
        </div>
        <div class="form-field">
          <label>Field Name (ID)</label>
          <input id="fb-name" class="insp-input" value="field_${state.customFormFields.length + 1}" />
        </div>
        <div class="form-field">
          <label>Target Page</label>
          <input id="fb-page" type="number" class="insp-input" min="1" max="${state.pages.length}" value="${curPage}" />
        </div>
      </div>
      <div class="insp-grid-2">
        <div class="form-field">
          <label id="fb-val-label">Default Value (optional)</label>
          <input id="fb-val" class="insp-input" placeholder="e.g. Enter text..." />
        </div>
        <div class="form-field">
          <label>Position (% from Left / Top)</label>
          <div style="display:flex;gap:6px">
            <input id="fb-x" type="number" class="insp-input" value="12" min="2" max="90" title="X %" />
            <input id="fb-y" type="number" class="insp-input" value="${Math.min(82, 18 + (state.customFormFields.length % 8) * 8)}" min="2" max="92" title="Y %" />
          </div>
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="mini-btn mini-btn-primary" id="fb-add"><i data-lucide="plus"></i> Add at Coordinates</button>
        <button class="mini-btn" id="fb-place-on-page"><i data-lucide="mouse-pointer-click"></i> Click on Page to Place</button>
      </div>
      <div class="insp-title" id="fb-count-title" style="margin-top:6px">Added Custom Fields (${state.customFormFields.length})</div>
      <div id="fb-list" class="file-list" style="max-height:170px;overflow-y:auto"></div>
    `;
    const root = Modals.openModal('Native PDF Form Builder', body, '<button class="mini-btn" id="fb-close">Done</button>', 'modal-lg');
    root.querySelector('#fb-close').onclick = Modals.closeModal;

    const typeSel = root.querySelector('#fb-type');
    typeSel.onchange = () => {
      const t = typeSel.value;
      root.querySelector('#fb-val-label').textContent = t === 'dropdown' ? 'Options (comma-separated)' : t === 'checkbox' ? 'Checked by default? (yes/no)' : 'Default Value (optional)';
      root.querySelector('#fb-val').placeholder = t === 'dropdown' ? 'Option A, Option B, Option C' : t === 'checkbox' ? 'yes or no' : 'Enter default text...';
    };

    const renderList = () => {
      const cntEl = root.querySelector('#fb-count-title');
      if (cntEl) cntEl.textContent = `Added Custom Fields (${state.customFormFields.length})`;
      const el = root.querySelector('#fb-list');
      if (!state.customFormFields.length) {
        el.innerHTML = '<div class="empty-hint">No custom fields added yet.</div>';
        return;
      }
      el.innerHTML = state.customFormFields.map((f, i) => `
        <div class="file-list-item" style="cursor:default">
          <i data-lucide="${f.type === 'checkbox' ? 'check-square' : f.type === 'dropdown' ? 'list' : 'text-cursor-input'}"></i>
          <div class="file-list-info">
            <strong>${esc(f.fieldName)} (${f.type})</strong>
            <span>Page ${state.pages.findIndex((p) => p.uid === f.pageUid) + 1 || '?'} • Pos (${Math.round(f.x * 100)}%, ${Math.round(f.y * 100)}%)</span>
          </div>
          <button class="mini-icon-btn" data-fbdel="${i}"><i data-lucide="trash-2"></i></button>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [el] });
      el.querySelectorAll('[data-fbdel]').forEach((b) => b.onclick = () => {
        state.customFormFields.splice(Number(b.dataset.fbdel), 1);
        pushHistory('Remove form field');
        renderList();
        emit('tool-change');
      });
    };

    root.querySelector('#fb-add').onclick = () => {
      const t = typeSel.value;
      const pIdx = Math.max(0, Math.min(state.pages.length - 1, (parseInt(root.querySelector('#fb-page').value, 10) || 1) - 1));
      const pe = state.pages[pIdx];
      const name = root.querySelector('#fb-name').value.trim().replace(/[^a-zA-Z0-9_]/g, '_') || `field_${Date.now()}`;
      const rawVal = root.querySelector('#fb-val').value.trim();
      const x = Math.max(0.02, Math.min(0.88, (parseFloat(root.querySelector('#fb-x').value) || 12) / 100));
      const y = Math.max(0.02, Math.min(0.92, (parseFloat(root.querySelector('#fb-y').value) || 20) / 100));

      const field = {
        id: uid('cf'),
        pageUid: pe.uid,
        fieldName: name,
        type: t,
        x, y,
        w: t === 'checkbox' ? 0.032 : t === 'textarea' ? 0.5 : 0.34,
        h: t === 'checkbox' ? 0.024 : t === 'textarea' ? 0.11 : 0.038,
        defaultValue: t === 'checkbox' ? /^(y|true|1|checked)$/i.test(rawVal) : rawVal,
        options: t === 'dropdown' ? (rawVal ? rawVal.split(',').map((s) => s.trim()).filter(Boolean) : ['Option 1', 'Option 2']) : [],
      };
      state.customFormFields.push(field);
      pushHistory('Add native form field');
      global.AcroApp?.toast(`Added ${t} field "${name}" to Page ${pIdx + 1} (embedded on Save PDF)`, 'success');
      root.querySelector('#fb-name').value = `field_${state.customFormFields.length + 1}`;
      root.querySelector('#fb-y').value = Math.min(88, Math.round(y * 100) + 8);
      renderList();
      emit('tool-change');
    };
    root.querySelector('#fb-place-on-page')?.addEventListener('click', () => {
      const t = typeSel.value;
      const name = root.querySelector('#fb-name').value.trim().replace(/[^a-zA-Z0-9_]/g, '_') || `field_${state.customFormFields.length + 1}`;
      const rawVal = root.querySelector('#fb-val').value.trim();
      state.pendingFormField = {
        type: t,
        fieldName: name,
        defaultValue: t === 'checkbox' ? /^(y|true|1|checked)$/i.test(rawVal) : rawVal,
        options: t === 'dropdown' ? (rawVal ? rawVal.split(',').map((s) => s.trim()).filter(Boolean) : ['Option 1', 'Option 2']) : [],
      };
      state.activeTool = 'place-form';
      emit('tool-change');
      Modals.closeModal();
      global.AcroApp?.toast(`Click anywhere on any PDF page to place "${name}" (${t})!`, 'info');
    });
    renderList();
  }

  /* ===================== 2. QR CODE GENERATOR & EMBEDDER ===================== */
  async function openQrCodeModal() {
    await global.AcroLoader?.ensureQrious();
    if (!global.QRious) return global.AcroApp?.toast('QR library failed to load', 'error');
    const body = `
      <div class="form-field">
        <label>Content (URL, UPI Payment Link, Email, Phone, or Text)</label>
        <input id="qr-value" class="insp-input" value="https://github.com" placeholder="https://example.com  OR  upi://pay?pa=name@upi&pn=Store&am=500" />
      </div>
      <div class="insp-grid-3">
        <div class="form-field"><label>Foreground</label><input id="qr-fg" type="color" class="insp-input" style="height:31px;padding:2px" value="#0f172a" /></div>
        <div class="form-field"><label>Background</label><input id="qr-bg" type="color" class="insp-input" style="height:31px;padding:2px" value="#ffffff" /></div>
        <div class="form-field"><label>Quality Size</label><select id="qr-sz" class="insp-select"><option value="256">256 px</option><option value="400" selected>400 px</option><option value="600">600 px</option></select></div>
      </div>
      <div style="text-align:center;padding:14px;background:var(--bg-surface-2);border-radius:var(--radius-md);border:1px solid var(--border)">
        <canvas id="qr-canvas" style="border-radius:6px;max-width:220px"></canvas>
      </div>
    `;
    const footer = `
      <button class="mini-btn" id="qr-dl"><i data-lucide="download"></i> Download PNG</button>
      <button class="mini-btn mini-btn-primary" id="qr-place" ${state.hasDoc ? '' : 'disabled'}><i data-lucide="stamp"></i> Place on PDF Page</button>
    `;
    const root = Modals.openModal('QR Code Generator', body, footer);
    const canvas = root.querySelector('#qr-canvas');
    let qr;
    const render = () => {
      qr = new global.QRious({
        element: canvas,
        value: root.querySelector('#qr-value').value.trim() || 'https://github.com',
        size: parseInt(root.querySelector('#qr-sz').value, 10) || 400,
        foreground: root.querySelector('#qr-fg').value,
        background: root.querySelector('#qr-bg').value,
        level: 'M',
        padding: 12,
      });
    };
    ['#qr-value', '#qr-fg', '#qr-bg', '#qr-sz'].forEach((s) => root.querySelector(s).oninput = render);
    render();

    root.querySelector('#qr-dl').onclick = () => {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = 'qrcode.png';
      a.click();
    };
    root.querySelector('#qr-place').onclick = () => {
      const dataUrl = canvas.toDataURL('image/png');
      state.pendingImageStamp = { dataUrl, kind: 'image', w: 200, h: 200 };
      state.activeTool = 'image';
      emit('tool-change');
      Modals.closeModal();
      global.AcroApp?.toast('Click anywhere on the PDF page to place your QR Code!', 'info');
    };
  }

  /* ===================== 3. SHA-256 DIGITAL INTEGRITY SEAL & VERIFICATION ===================== */
  async function sha256Hex(uint8Bytes) {
    const hashBuf = await crypto.subtle.digest('SHA-256', uint8Bytes);
    return [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function openIntegrityModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    const src = state.sources.get(state.pages[0]?.sourceId);
    const currentHash = src?.bytes ? await sha256Hex(src.bytes) : 'N/A (blank document)';
    const nowStr = new Date().toLocaleString();

    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.2px">
        Computes a real cryptographic <strong>SHA-256 fingerprint</strong> of this PDF file to prove it has not been tampered with. <em>(Note: This is a local SHA-256 integrity seal, not a CA-issued X.509 PKCS#7 certificate.)</em>
      </p>
      <div class="form-field">
        <label>Active Document SHA-256 Fingerprint</label>
        <input id="int-hash" class="insp-input" style="font-family:var(--font-mono);font-size:11px" value="${currentHash}" readonly />
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">
        <button class="mini-btn" id="int-copy"><i data-lucide="copy"></i> Copy Hash</button>
        <button class="mini-btn" id="int-cert"><i data-lucide="file-badge"></i> Download Verification Receipt</button>
        <button class="mini-btn mini-btn-primary" id="int-stamp"><i data-lucide="shield-check"></i> Stamp Seal on Current Page</button>
      </div>
      <div class="insp-section" style="border-top:1px solid var(--border);padding-top:12px;border-bottom:none">
        <div class="insp-title">Verify Integrity Against Saved Hash</div>
        <div style="display:flex;gap:6px">
          <input id="int-check-input" class="insp-input" style="font-family:var(--font-mono);font-size:11px" placeholder="Paste saved SHA-256 hash here..." />
          <button class="mini-btn mini-btn-primary" id="int-verify-btn">Verify</button>
        </div>
        <div id="int-verify-result" class="muted-sm" style="margin-top:6px"></div>
      </div>
    `;
    const root = Modals.openModal('SHA-256 Digital Integrity Seal', body, '<button class="mini-btn" id="int-close">Close</button>', 'modal-lg');
    root.querySelector('#int-close').onclick = Modals.closeModal;
    root.querySelector('#int-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(currentHash); global.AcroApp?.toast('SHA-256 hash copied!', 'success'); } catch {}
    };
    root.querySelector('#int-cert').onclick = () => {
      const txt = [
        'ACROSTUDIO PRO — SHA-256 INTEGRITY RECEIPT',
        '===========================================',
        `File Name:  ${state.fileName}`,
        `File Size:  ${Engine.formatBytes(state.fileSizeBytes)}`,
        `Pages:      ${state.pages.length}`,
        `Verified:   ${nowStr}`,
        `SHA-256:    ${currentHash}`,
        '',
        'Any single-byte change to this PDF will produce a completely different SHA-256 hash.',
      ].join('\n');
      Engine.downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), state.fileName.replace(/\.pdf$/i, '') + '_SHA256.txt');
    };
    root.querySelector('#int-stamp').onclick = () => {
      const pe = state.pages[state.currentPageIndex];
      pe.annotations.push({
        id: uid('seal'), type: 'stamp',
        x: 0.58, y: 0.83, w: 0.36, h: 0.088,
        text: 'SHA-256 VERIFIED',
        color: '#0f766e',
        meta: `${currentHash.slice(0, 12)}… • ${new Date().toLocaleDateString()}`,
        opacity: 0.92, rotation: 0,
      });
      pushHistory('Stamp integrity seal');
      emit('render-annots', { pageUid: pe.uid });
      global.AcroApp?.toast('Integrity seal stamped on Page ' + (state.currentPageIndex + 1), 'success');
      Modals.closeModal();
    };
    root.querySelector('#int-verify-btn').onclick = () => {
      const pasted = root.querySelector('#int-check-input').value.trim().toLowerCase();
      const resEl = root.querySelector('#int-verify-result');
      if (!pasted) return;
      if (pasted === currentHash.toLowerCase()) {
        resEl.innerHTML = '<span style="color:#4ade80;font-weight:700">✓ MATCH — Document is 100% intact and unmodified!</span>';
      } else {
        resEl.innerHTML = '<span style="color:#f87171;font-weight:700">✕ MISMATCH — Hash differs! File has been altered.</span>';
      }
    };
  }

  /* ===================== 4. BOOKMARKS / TABLE OF CONTENTS EDITOR ===================== */
  function openBookmarkEditorModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    if (!Array.isArray(state.customBookmarks)) state.customBookmarks = [];

    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.2px">
        Create clickable <strong>PDF Bookmarks (Outline / Table of Contents)</strong>. Exported directly into the saved PDF's native bookmark panel!
      </p>
      <div class="insp-grid-3" style="grid-template-columns:1fr 90px auto">
        <input id="bm-title" class="insp-input" placeholder="Bookmark title (e.g. Chapter 1: Summary)" />
        <input id="bm-page" type="number" class="insp-input" min="1" max="${state.pages.length}" value="${state.currentPageIndex + 1}" />
        <button class="mini-btn mini-btn-primary" id="bm-add"><i data-lucide="plus"></i> Add</button>
      </div>
      <div id="bm-list" class="file-list" style="max-height:220px;overflow-y:auto"></div>
    `;
    const root = Modals.openModal('Bookmarks / Outline Editor', body, '<button class="mini-btn" id="bm-close">Done</button>', 'modal-lg');
    root.querySelector('#bm-close').onclick = Modals.closeModal;

    const syncSidebar = () => {
      const el = document.getElementById('outline-list');
      if (!el || !state.customBookmarks.length) return;
      el.innerHTML = state.customBookmarks.map((b) => `
        <div class="outline-item" data-pidx="${b.pageIndex}">
          <i data-lucide="bookmark"></i><span>${esc(b.title)} <small class="muted-sm">(p.${b.pageIndex + 1})</small></span>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [el] });
      el.querySelectorAll('.outline-item').forEach((row) => row.onclick = () => global.AcroApp?.goToPage(parseInt(row.dataset.pidx, 10)));
    };

    const renderList = () => {
      const list = root.querySelector('#bm-list');
      if (!state.customBookmarks.length) {
        list.innerHTML = '<div class="empty-hint">No custom bookmarks yet. Add one above!</div>';
        return;
      }
      list.innerHTML = state.customBookmarks.map((b, i) => `
        <div class="file-list-item" style="cursor:default">
          <i data-lucide="bookmark"></i>
          <div class="file-list-info"><strong>${esc(b.title)}</strong><span>Jumps to Page ${b.pageIndex + 1}</span></div>
          <button class="mini-icon-btn" data-bmgo="${i}" title="Jump to page"><i data-lucide="external-link"></i></button>
          <button class="mini-icon-btn" data-bmdel="${i}" title="Delete"><i data-lucide="trash-2"></i></button>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [list] });
      list.querySelectorAll('[data-bmgo]').forEach((b) => b.onclick = () => {
        global.AcroApp?.goToPage(state.customBookmarks[Number(b.dataset.bmgo)].pageIndex);
      });
      list.querySelectorAll('[data-bmdel]').forEach((b) => b.onclick = () => {
        state.customBookmarks.splice(Number(b.dataset.bmdel), 1);
        pushHistory('Remove bookmark');
        renderList(); syncSidebar();
      });
    };

    root.querySelector('#bm-add').onclick = () => {
      const title = root.querySelector('#bm-title').value.trim();
      if (!title) return;
      const pIdx = Math.max(0, Math.min(state.pages.length - 1, (parseInt(root.querySelector('#bm-page').value, 10) || 1) - 1));
      state.customBookmarks.push({ id: uid('bm'), title, pageIndex: pIdx });
      pushHistory('Add bookmark');
      root.querySelector('#bm-title').value = '';
      renderList(); syncSidebar();
      global.AcroApp?.toast(`Bookmark "${title}" added!`, 'success');
    };
    renderList();
  }

  global.AcroAdvanced = {
    openFormBuilderModal,
    openQrCodeModal,
    openIntegrityModal,
    openBookmarkEditorModal,
  };
})(window);
