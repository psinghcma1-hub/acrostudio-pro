/* AcroStudio Pro — Supabase Auth & Private PDF Cloud Sync */
(function (global) {
  'use strict';

  const SUPABASE_URL = 'https://mthxtynnuqojegpvyjce.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_HYLBA_TejQWkDndGY6OqqQ_-CWrPfpV';
  const BUCKET = 'user-pdfs';

  let client = null;
  let currentUser = null;

  function getClient() {
    if (client) return client;
    if (!global.supabase?.createClient) return null;
    client = global.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    return client;
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function updateCloudButton() {
    const btn = document.getElementById('btn-cloud-sync');
    if (!btn) return;
    const label = btn.querySelector('span');
    if (label) label.textContent = currentUser ? 'Cloud ✓' : 'Cloud';
    btn.title = currentUser ? `Cloud Sync (${currentUser.email})` : 'Sign in for Cloud Sync (Supabase)';
    btn.classList.toggle('active', !!currentUser);
  }

  async function initCloud() {
    const sb = getClient();
    if (!sb) return;
    try {
      const { data } = await sb.auth.getSession();
      currentUser = data?.session?.user || null;
      updateCloudButton();
      sb.auth.onAuthStateChange((_evt, session) => {
        currentUser = session?.user || null;
        updateCloudButton();
      });
    } catch (e) {
      console.warn('Supabase init skipped:', e.message);
    }
  }

  async function sha256Hex(uint8Bytes) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', uint8Bytes);
      return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return null;
    }
  }

  async function openCloudModal() {
    const sb = getClient();
    const Modals = global.AcroModals;
    if (!sb) return global.AcroApp?.toast('Supabase client library failed to load', 'error');

    const { data: sessionData } = await sb.auth.getSession();
    currentUser = sessionData?.session?.user || null;
    updateCloudButton();

    if (!currentUser) {
      const body = `
        <p style="margin:0;color:var(--text-secondary);font-size:12.5px">
          Sign in to sync your PDFs privately in <strong>Supabase Cloud Storage</strong> (Mumbai region <code>ap-south-1</code>) with Row-Level Security — only you can access your files.
        </p>
        <div class="form-field"><label>Email</label><input id="cl-email" type="email" class="insp-input" placeholder="you@example.com" /></div>
        <div class="form-field"><label>Password (min 6 chars)</label><input id="cl-pass" type="password" class="insp-input" placeholder="••••••••" /></div>
        <div id="cl-msg" class="muted-sm"></div>
        <div class="insp-grid-2">
          <button class="mini-btn mini-btn-primary" id="cl-signin"><i data-lucide="log-in"></i> Sign In</button>
          <button class="mini-btn" id="cl-signup"><i data-lucide="user-plus"></i> Create Account</button>
        </div>
      `;
      const root = Modals.openModal('Cloud Sync Sign In', body, '<button class="mini-btn" id="cl-close">Close</button>', 'modal-sm');
      root.querySelector('#cl-close').onclick = Modals.closeModal;

      const msgEl = root.querySelector('#cl-msg');
      const runAuth = async (isSignup) => {
        const email = root.querySelector('#cl-email').value.trim();
        const password = root.querySelector('#cl-pass').value;
        if (!email || password.length < 6) {
          msgEl.innerHTML = '<span style="color:#f87171">Enter a valid email and password (6+ characters).</span>';
          return;
        }
        msgEl.textContent = isSignup ? 'Creating account...' : 'Signing in...';
        try {
          const res = isSignup
            ? await sb.auth.signUp({ email, password })
            : await sb.auth.signInWithPassword({ email, password });
          if (res.error) throw res.error;
          if (isSignup && !res.data?.session) {
            msgEl.innerHTML = '<span style="color:#4ade80">Account created! Please check your email to confirm, then sign in.</span>';
            return;
          }
          currentUser = res.data.user;
          updateCloudButton();
          global.AcroApp?.toast(`Signed in as ${currentUser.email}`, 'success');
          openCloudModal();
        } catch (err) {
          msgEl.innerHTML = `<span style="color:#f87171">${esc(err.message)}</span>`;
        }
      };
      root.querySelector('#cl-signin').onclick = () => runAuth(false);
      root.querySelector('#cl-signup').onclick = () => runAuth(true);
      return;
    }

    // Signed-in Cloud Library view
    const state = global.AcroState.state;
    const body = `
      <div class="insp-row" style="padding:8px 10px;background:var(--bg-surface-2);border-radius:var(--radius-sm);border:1px solid var(--border)">
        <div style="font-size:12px">Signed in as <strong>${esc(currentUser.email)}</strong></div>
        <button class="text-btn-sm" id="cl-signout">Sign Out</button>
      </div>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <button class="mini-btn mini-btn-primary" id="cl-upload" ${state.hasDoc ? '' : 'disabled'}>
          <i data-lucide="cloud-upload"></i> Save Active PDF
        </button>
        <button class="mini-btn" id="cl-batch-up"><i data-lucide="folder-up"></i> Upload PDF(s)</button>
        <input id="cl-batch-input" type="file" accept=".pdf,application/pdf" multiple hidden />
        <button class="mini-btn" id="cl-refresh" title="Refresh list"><i data-lucide="refresh-cw"></i></button>
        <input id="cl-search" class="insp-input" style="flex:1;min-width:120px" placeholder="Search cloud PDFs..." />
        <select id="cl-sort" class="insp-select" style="width:120px">
          <option value="newest">Newest</option>
          <option value="name">Name A–Z</option>
          <option value="size">Largest</option>
        </select>
      </div>
      <div class="insp-row" style="font-size:11.5px;color:var(--text-secondary)">
        <span id="cl-sync-time">Ready</span>
        <span class="muted-sm">Row-Level Security • Private Bucket</span>
      </div>
      <div class="ocr-progress-wrap" style="padding:8px 10px">
        <div class="ocr-meta-row"><span>Cloud Storage Used</span><strong id="cl-quota-txt">Calculating...</strong></div>
        <div class="ocr-progress-bar" style="height:6px"><div class="ocr-progress-fill" id="cl-quota-bar" style="width:0%"></div></div>
      </div>
      <div class="insp-title">My Cloud PDFs</div>
      <div id="cl-list" class="file-list" style="max-height:260px;overflow-y:auto">
        <div class="empty-hint">Loading your cloud documents...</div>
      </div>
    `;
    const root = Modals.openModal('Supabase Cloud Sync', body, '<button class="mini-btn" id="cl-close">Close</button>', 'modal-lg');
    root.querySelector('#cl-close').onclick = Modals.closeModal;
    root.querySelector('#cl-signout').onclick = async () => {
      await sb.auth.signOut();
      currentUser = null;
      updateCloudButton();
      global.AcroApp?.toast('Signed out of Cloud Sync', 'info');
      Modals.closeModal();
    };

    let cachedDocs = [];
    const renderRows = () => {
      const listEl = root.querySelector('#cl-list');
      const q = (root.querySelector('#cl-search')?.value || '').trim().toLowerCase();
      const sortMode = root.querySelector('#cl-sort')?.value || 'newest';
      const filtered = cachedDocs
        .filter((d) => !q || String(d.name || '').toLowerCase().includes(q))
        .sort((a, b) => {
          if (sortMode === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
          if (sortMode === 'size') return Number(b.size_bytes || 0) - Number(a.size_bytes || 0);
          return new Date(b.updated_at) - new Date(a.updated_at);
        });
      if (!filtered.length) {
        listEl.innerHTML = `<div class="empty-hint">${cachedDocs.length ? 'No matching PDFs.' : 'No cloud PDFs saved yet. Click "Save Active PDF" or "Upload PDF(s)" above!'}</div>`;
        return;
      }
      listEl.innerHTML = filtered.map((d) => `
        <div class="file-list-item" style="cursor:default">
          <i data-lucide="file-text"></i>
          <div class="file-list-info">
            <strong>${esc(d.name)}</strong>
            <span>${d.page_count}p • ${global.PdfEngine.formatBytes(d.size_bytes)} • ${new Date(d.updated_at).toLocaleDateString()}${d.sha256_hash ? ` • <code>${esc(String(d.sha256_hash).slice(0, 8))}</code>` : ''}</span>
          </div>
          <button class="mini-btn" data-clopen="${esc(d.id)}" title="Open in Editor">Open</button>
          <button class="mini-icon-btn" data-cldl="${esc(d.id)}" title="Download PDF"><i data-lucide="download"></i></button>
          <button class="mini-icon-btn" data-clshare="${esc(d.id)}" title="Copy 24h Share Link"><i data-lucide="share-2"></i></button>
          <button class="mini-icon-btn" data-clren="${esc(d.id)}" title="Rename"><i data-lucide="pencil"></i></button>
          <button class="mini-icon-btn" data-cldel="${esc(d.id)}" title="Delete from Cloud"><i data-lucide="trash-2"></i></button>
        </div>
      `).join('');
      global.lucide?.createIcons({ nodes: [listEl] });

      listEl.querySelectorAll('[data-cldl]').forEach((b) => b.onclick = async () => {
        const doc = cachedDocs.find((x) => x.id === b.dataset.cldl);
        if (!doc) return;
        try {
          const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(doc.storage_path);
          if (dlErr) throw dlErr;
          global.PdfEngine.downloadBlob(blob, doc.name);
          global.AcroApp?.toast(`Downloaded ${doc.name}`, 'success');
        } catch (err) {
          global.AcroApp?.toast('Download failed: ' + err.message, 'error');
        }
      });

      listEl.querySelectorAll('[data-clopen]').forEach((b) => b.onclick = async () => {
        const doc = cachedDocs.find((x) => x.id === b.dataset.clopen);
        if (!doc) return;
        try {
          global.AcroApp?.setLoading(true, `Downloading ${doc.name} from cloud...`);
          const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(doc.storage_path);
          if (dlErr) throw dlErr;
          const bytes = new Uint8Array(await blob.arrayBuffer());
          Modals.closeModal();
          await global.AcroApp?.loadPdfBytes(bytes, doc.name);
        } catch (err) {
          global.AcroApp?.toast('Download failed: ' + err.message, 'error');
        } finally {
          global.AcroApp?.setLoading(false);
        }
      });

      listEl.querySelectorAll('[data-clshare]').forEach((b) => b.onclick = async () => {
        const doc = cachedDocs.find((x) => x.id === b.dataset.clshare);
        if (!doc) return;
        try {
          const { data: signed, error: sErr } = await sb.storage.from(BUCKET).createSignedUrl(doc.storage_path, 86400);
          if (sErr) throw sErr;
          await navigator.clipboard.writeText(signed.signedUrl);
          global.AcroApp?.toast('24-hour secure share link copied to clipboard!', 'success');
        } catch (err) {
          global.AcroApp?.toast('Share link error: ' + err.message, 'error');
        }
      });

      listEl.querySelectorAll('[data-clren]').forEach((b) => b.onclick = async () => {
        const doc = cachedDocs.find((x) => x.id === b.dataset.clren);
        if (!doc) return;
        const next = prompt('Rename cloud PDF:', doc.name);
        if (!next || !next.trim() || next.trim() === doc.name) return;
        const { error: rErr } = await sb.from('documents').update({ name: next.trim() }).eq('id', doc.id);
        if (rErr) return global.AcroApp?.toast('Rename failed: ' + rErr.message, 'error');
        global.AcroApp?.toast('Renamed!', 'success');
        loadList();
      });

      listEl.querySelectorAll('[data-cldel]').forEach((b) => b.onclick = async () => {
        const doc = cachedDocs.find((x) => x.id === b.dataset.cldel);
        if (!doc || !confirm(`Delete "${doc.name}" from Cloud Storage?`)) return;
        await sb.storage.from(BUCKET).remove([doc.storage_path]);
        await sb.from('documents').delete().eq('id', doc.id);
        global.AcroApp?.toast('Deleted from cloud', 'info');
        loadList();
      });
    };

    const loadList = async () => {
      const listEl = root.querySelector('#cl-list');
      const { data, error } = await sb.from('documents').select('*').order('updated_at', { ascending: false }).limit(100);
      if (error) {
        listEl.innerHTML = `<div class="empty-hint" style="color:#f87171">${esc(error.message)}</div>`;
        return;
      }
      cachedDocs = data || [];
      const totalBytes = cachedDocs.reduce((s, d) => s + Number(d.size_bytes || 0), 0);
      const quotaBytes = 1024 * 1024 * 1024; // 1 GB Supabase free storage tier
      const pct = Math.min(100, (totalBytes / quotaBytes) * 100);
      const qt = root.querySelector('#cl-quota-txt');
      const qb = root.querySelector('#cl-quota-bar');
      if (qt) qt.textContent = `${global.PdfEngine.formatBytes(totalBytes)} / 1 GB (${cachedDocs.length} file${cachedDocs.length === 1 ? '' : 's'})`;
      if (qb) qb.style.width = `${Math.max(cachedDocs.length ? 1 : 0, pct)}%`;
      const stEl = root.querySelector('#cl-sync-time');
      if (stEl) stEl.textContent = `Last synced: ${new Date().toLocaleTimeString()}`;
      renderRows();
    };
    root.querySelector('#cl-search')?.addEventListener('input', renderRows);
    root.querySelector('#cl-sort')?.addEventListener('change', renderRows);

    // Multi-file direct upload straight into Supabase Cloud Storage
    const batchInp = root.querySelector('#cl-batch-input');
    root.querySelector('#cl-batch-up').onclick = () => batchInp.click();
    batchInp.onchange = async () => {
      const files = [...(batchInp.files || [])].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      if (!files.length) return;
      try {
        let done = 0;
        for (const f of files) {
          global.AcroApp?.setLoading(true, `Uploading ${done + 1}/${files.length}: ${f.name}...`);
          const bytes = new Uint8Array(await f.arrayBuffer());
          const hash = await sha256Hex(bytes);
          let pageCount = 1;
          try {
            const pDoc = await global.PdfEngine.loadPdfJsDocument(bytes);
            pageCount = pDoc.numPages || 1;
            pDoc.destroy();
          } catch {}
          const safeName = f.name.replace(/[^\w.\-() ]+/g, '_') || 'document.pdf';
          const storagePath = `${currentUser.id}/${Date.now()}_${done}_${safeName}`;
          const { error: upErr } = await sb.storage.from(BUCKET).upload(storagePath, f, { contentType: 'application/pdf', upsert: true });
          if (upErr) throw upErr;
          const { error: dbErr } = await sb.from('documents').insert({
            user_id: currentUser.id, name: f.name, storage_path: storagePath,
            size_bytes: bytes.length, page_count: pageCount, sha256_hash: hash,
          });
          if (dbErr) throw dbErr;
          done++;
        }
        global.AcroApp?.toast(`Uploaded ${done} PDF(s) to Supabase Cloud!`, 'success');
        loadList();
      } catch (err) {
        global.AcroApp?.toast('Batch upload failed: ' + err.message, 'error');
      } finally {
        batchInp.value = '';
        global.AcroApp?.setLoading(false);
      }
    };

    root.querySelector('#cl-refresh').onclick = loadList;
    root.querySelector('#cl-upload').onclick = async () => {
      try {
        global.AcroApp?.setLoading(true, 'Compiling & uploading PDF to Supabase...');
        const bytes = await global.PdfEngine.exportPdf({ applyRedactions: true });
        const hash = await sha256Hex(bytes);
        const safeName = state.fileName.replace(/[^\w.\-() ]+/g, '_') || 'document.pdf';
        const storagePath = `${currentUser.id}/${Date.now()}_${safeName}`;
        const blob = new Blob([bytes], { type: 'application/pdf' });

        const { error: upErr } = await sb.storage.from(BUCKET).upload(storagePath, blob, {
          contentType: 'application/pdf', upsert: true,
        });
        if (upErr) throw upErr;

        const { error: dbErr } = await sb.from('documents').insert({
          user_id: currentUser.id,
          name: state.fileName,
          storage_path: storagePath,
          size_bytes: bytes.length,
          page_count: state.pages.length,
          sha256_hash: hash,
        });
        if (dbErr) throw dbErr;

        global.AcroApp?.toast(`Saved "${state.fileName}" to Supabase Cloud!`, 'success');
        loadList();
      } catch (err) {
        global.AcroApp?.toast('Upload failed: ' + err.message, 'error');
      } finally {
        global.AcroApp?.setLoading(false);
      }
    };

    loadList();
  }

  global.AcroCloud = {
    initCloud,
    openCloudModal,
    isSignedIn: () => !!currentUser,
  };
})(window);
