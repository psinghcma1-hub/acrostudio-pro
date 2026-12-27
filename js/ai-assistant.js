/* AcroStudio Pro — Google Gemini AI PDF Assistant (powered by secure Supabase Edge Function) */
(function (global) {
  'use strict';

  const { state } = global.AcroState;
  const Modals = global.AcroModals;
  const Engine = global.PdfEngine;
  const EDGE_URL = 'https://mthxtynnuqojegpvyjce.supabase.co/functions/v1/gemini-assistant';

  async function extractActiveDocText() {
    const parts = [];
    for (let i = 0; i < state.pages.length; i++) {
      const pe = state.pages[i];
      const src = state.sources.get(pe.sourceId);
      const { runs } = await Engine.getPageTextRunsWithOcr(pe, src);
      if (runs?.length) parts.push(`--- Page ${i + 1} ---\n` + runs.map((r) => r.str || r.text || '').join(' '));
    }
    return parts.join('\n\n');
  }

  async function renderCurrentPagePngBase64() {
    const pe = state.pages[state.currentPageIndex];
    if (!pe) return null;
    const c = document.createElement('canvas');
    await Engine.renderPageToCanvas(state.sources.get(pe.sourceId), pe, 1.5, c);
    return c.toDataURL('image/png').split(',')[1];
  }

  async function openAiAssistantModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');

    const body = `
      <p style="margin:0;color:var(--text-secondary);font-size:12.2px">
        Powered by <strong>Google Gemini 2.5 Flash</strong>. Uses your secure Supabase Edge Function (<code>gemini-assistant</code>) when signed in via <strong>Cloud</strong>, <em>or</em> your own browser-only Gemini API key below.
      </p>
      <details style="background:var(--bg-surface-2);border:1px solid var(--border);border-radius:var(--radius-sm);padding:8px 10px">
        <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--text-secondary)">Optional: Use my own Gemini API key (stored only in this browser)</summary>
        <div style="display:flex;gap:6px;margin-top:8px">
          <input id="ai-byok-key" type="password" class="insp-input" placeholder="Paste Gemini API key (AIza...)" value="${(() => { try { return localStorage.getItem('acrostudio_gemini_key') || ''; } catch { return ''; } })()}" />
          <button class="mini-btn" id="ai-byok-clear">Clear</button>
        </div>
        <div class="form-hint" style="margin-top:4px">Get a free key at <a href="https://aistudio.google.com/apikey" target="_blank" style="color:var(--blue)">aistudio.google.com/apikey</a>. Saved only in your browser localStorage, never uploaded to GitHub.</div>
      </details>
      <div class="insp-grid-2">
        <div class="form-field">
          <label>AI Action</label>
          <select id="ai-mode" class="insp-select">
            <option value="summarize">Summarize PDF</option>
            <option value="ask">Ask a Question (Q&amp;A)</option>
            <option value="translate">Translate PDF</option>
            <option value="vision_ocr">Vision OCR (Handwriting / Current Page)</option>
          </select>
        </div>
        <div class="form-field">
          <label>Response Language</label>
          <select id="ai-lang" class="insp-select">
            <option value="Hindi">Hindi (हिन्दी)</option>
            <option value="English">English</option>
            <option value="Hindi + English (Hinglish)">Hinglish</option>
          </select>
        </div>
      </div>
      <div class="form-field" id="ai-q-wrap" hidden>
        <label>Your Question</label>
        <input id="ai-question" class="insp-input" placeholder="e.g. What is the total amount and due date?" />
      </div>
      <button class="mini-btn mini-btn-primary" id="ai-run"><i data-lucide="sparkles"></i> Run Gemini AI</button>
      <div id="ai-out-wrap" hidden>
        <div class="insp-row" style="margin:6px 0">
          <strong class="muted-sm">AI Response</strong>
          <button class="text-btn-sm" id="ai-copy">Copy</button>
        </div>
        <textarea id="ai-output" class="ocr-result-textarea" readonly></textarea>
      </div>
    `;
    const root = Modals.openModal('Google AI PDF Assistant', body, '<button class="mini-btn" id="ai-close">Close</button>', 'modal-lg');
    root.querySelector('#ai-close').onclick = Modals.closeModal;
    const modeSel = root.querySelector('#ai-mode');
    modeSel.onchange = () => { root.querySelector('#ai-q-wrap').hidden = modeSel.value !== 'ask'; };
    root.querySelector('#ai-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(root.querySelector('#ai-output').value); global.AcroApp?.toast('Copied!', 'success'); } catch {}
    };

    root.querySelector('#ai-byok-clear')?.addEventListener('click', () => {
      try { localStorage.removeItem('acrostudio_gemini_key'); } catch {}
      root.querySelector('#ai-byok-key').value = '';
      global.AcroApp?.toast('Cleared saved browser API key', 'info');
    });

    root.querySelector('#ai-run').onclick = async () => {
      const byokKey = (root.querySelector('#ai-byok-key')?.value || '').trim();
      if (byokKey) {
        try { localStorage.setItem('acrostudio_gemini_key', byokKey); } catch {}
      }

      const mode = modeSel.value;
      const targetLang = root.querySelector('#ai-lang').value;
      const question = root.querySelector('#ai-question').value.trim();
      const runBtn = root.querySelector('#ai-run');
      runBtn.disabled = true;
      runBtn.textContent = 'Thinking...';

      try {
        const reqBody = { mode, targetLang, question };
        if (mode === 'vision_ocr') {
          reqBody.imageBase64 = await renderCurrentPagePngBase64();
        } else {
          reqBody.text = await extractActiveDocText();
          if (!reqBody.text.trim()) throw new Error('No text found in PDF. Try "Vision OCR (Handwriting)" mode instead!');
        }

        // Option A: Browser-only personal Gemini API key (works immediately!)
        if (byokKey) {
          const parts = [];
          if (mode === 'vision_ocr' && reqBody.imageBase64) {
            parts.push({ text: 'Transcribe ALL printed and handwritten text from this document page accurately (preserve Hindi Devanagari, English, tables, numbers, dates, GSTIN, and amounts). Return only clean formatted text.' });
            parts.push({ inline_data: { mime_type: 'image/png', data: reqBody.imageBase64 } });
          } else if (mode === 'translate') {
            parts.push({ text: `Translate the following PDF content accurately into ${targetLang}:\n\n${reqBody.text.slice(0, 80000)}` });
          } else if (mode === 'ask') {
            parts.push({ text: `Answer the user's question based strictly on this PDF content. Answer concisely in the same language as the question.\n\nPDF CONTENT:\n${reqBody.text.slice(0, 80000)}\n\nQUESTION: ${question}` });
          } else {
            parts.push({ text: `Provide a crisp, structured summary (Key Points, Important Dates/Amounts, and Action Items) in ${targetLang} of this PDF:\n\n${reqBody.text.slice(0, 80000)}` });
          }
          const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(byokKey)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts }] }),
          });
          const gData = await gRes.json();
          if (!gRes.ok) throw new Error(gData?.error?.message || `Gemini HTTP ${gRes.status}`);
          const out = gData?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
          root.querySelector('#ai-out-wrap').hidden = false;
          root.querySelector('#ai-output').value = out || '(Empty response)';
          return;
        }

        // Option B: Secure Supabase Edge Function (requires Cloud sign-in + GEMINI_API_KEY secret in Supabase)
        const sb = global.supabase?.createClient?.(
          'https://mthxtynnuqojegpvyjce.supabase.co',
          'sb_publishable_HYLBA_TejQWkDndGY6OqqQ_-CWrPfpV'
        );
        const session = sb ? (await sb.auth.getSession()).data?.session : null;
        if (!session?.access_token) {
          throw new Error('Either enter your own Gemini API key above, OR sign in via Cloud to use the Supabase Edge Function.');
        }

        const res = await fetch(EDGE_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(reqBody),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.hint ? `${data.error}\n\n${data.hint}` : (data.error || `HTTP ${res.status}`));
        }
        root.querySelector('#ai-out-wrap').hidden = false;
        root.querySelector('#ai-output').value = data.output || '(Empty response)';
      } catch (err) {
        root.querySelector('#ai-out-wrap').hidden = false;
        root.querySelector('#ai-output').value = `Setup / Error:\n${err.message}`;
      } finally {
        runBtn.disabled = false;
        runBtn.innerHTML = '<i data-lucide="sparkles"></i> Run Gemini AI';
        global.lucide?.createIcons({ nodes: [runBtn] });
      }
    };
  }

  global.AcroAI = { openAiAssistantModal };
})(window);
