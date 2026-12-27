/* AcroStudio Pro — Client-Side OCR Engine (Tesseract.js v5, offline English + on-demand multi-language) */
(function (global) {
  'use strict';

  const OCR_LANGUAGES = [
    { code: 'eng', label: 'English (Offline Ready)', offline: true },
    { code: 'hin', label: 'Hindi — हिन्दी (Offline Ready)', offline: true },
    { code: 'eng+hin', label: 'Hindi + English Mixed (Offline Ready)', offline: true },
    { code: 'spa', label: 'Spanish (Español)' },
    { code: 'fra', label: 'French (Français)' },
    { code: 'deu', label: 'German (Deutsch)' },
    { code: 'por', label: 'Portuguese (Português)' },
    { code: 'ita', label: 'Italian (Italiano)' },
    { code: 'nld', label: 'Dutch (Nederlands)' },
    { code: 'rus', label: 'Russian (Русский)' },
    { code: 'ara', label: 'Arabic (العربية)' },
    { code: 'chi_sim', label: 'Chinese — Simplified' },
    { code: 'jpn', label: 'Japanese (日本語)' },
    { code: 'kor', label: 'Korean (한국어)' },
  ];

  const OFFLINE_LANGS = new Set(['eng', 'hin', 'eng+hin']);

  let activeWorker = null;
  let activeLang = null;

  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      if (global.Tesseract) return resolve();
      const existing = document.querySelector(`script[data-ocr-src="${src}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => reject(new Error('Failed to load Tesseract.js')), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.dataset.ocrSrc = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Could not load local OCR engine (' + src + ')'));
      document.head.appendChild(s);
    });
  }

  async function ensureWorker(lang = 'eng', onStatus = null) {
    if (!global.Tesseract) {
      onStatus?.('Loading OCR engine...', 0.05);
      await loadScriptOnce('vendor/tesseract/tesseract.min.js');
    }

    if (activeWorker && activeLang === lang) {
      return activeWorker;
    }

    if (activeWorker) {
      try { await activeWorker.terminate(); } catch {}
      activeWorker = null;
      activeLang = null;
    }

    const dirHref = global.location.origin + global.location.pathname.replace(/\/[^/]*$/, '/');
    const base = new URL('vendor/tesseract/', dirHref).href;
    const isOfflineLang = OFFLINE_LANGS.has(lang);
    const langPath = isOfflineLang
      ? (base + 'lang')
      : 'https://tessdata.projectnaptha.com/4.0.0_fast';

    onStatus?.(
      isOfflineLang
        ? `Initializing offline OCR (${lang === 'eng+hin' ? 'English + हिन्दी' : lang === 'hin' ? 'हिन्दी' : 'English'})...`
        : `Downloading ${lang} language model...`,
      0.1
    );

    const worker = await global.Tesseract.createWorker(lang, 1, {
      workerPath: base + 'worker.min.js',
      corePath: base,
      langPath,
      gzip: true,
      workerBlobURL: false,
      logger: (m) => {
        if (!m || !onStatus) return;
        const label = m.status ? m.status.replace(/_/g, ' ') : 'Processing...';
        onStatus(label.charAt(0).toUpperCase() + label.slice(1), typeof m.progress === 'number' ? m.progress : 0);
      },
    });

    // Better accuracy for mixed paragraphs, invoices & Hindi Devanagari blocks
    try {
      await worker.setParameters({
        preserve_interword_spaces: '1',
      });
    } catch {}

    activeWorker = worker;
    activeLang = lang;
    return worker;
  }

  async function renderPageForOcr(source, pageEntry, dpi = 220) {
    const scale = Math.max(1, dpi / 72);
    const canvas = document.createElement('canvas');
    let widthPt = pageEntry.widthPt || 595.28;
    let heightPt = pageEntry.heightPt || 841.89;

    if (pageEntry.blank) {
      canvas.width = Math.round(widthPt * scale);
      canvas.height = Math.round(heightPt * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      const pdfPage = await source.pdfJsDoc.getPage(pageEntry.sourcePageIndex + 1);
      const vp1 = pdfPage.getViewport({ scale: 1, rotation: pageEntry.rotation });
      widthPt = vp1.width;
      heightPt = vp1.height;
      const vp = pdfPage.getViewport({ scale, rotation: pageEntry.rotation });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({
        canvasContext: ctx,
        viewport: vp,
        annotationMode: global.pdfjsLib?.AnnotationMode?.ENABLE ?? 1,
      }).promise;
    }

    // Contrast enhancement & grayscale normalization for cleaner scans and Devanagari matras
    try {
      const ctx = canvas.getContext('2d');
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      const contrast = 1.28;
      for (let i = 0; i < d.length; i += 4) {
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = Math.max(0, Math.min(255, Math.round((lum - 128) * contrast + 132)));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
    } catch {}
    return { canvas, widthPt, heightPt };
  }

  async function recognizeCanvas(canvas, lang = 'eng', onStatus = null) {
    const worker = await ensureWorker(lang, onStatus);
    const result = await worker.recognize(canvas);
    const data = result?.data || {};
    const cw = canvas.width || 1;
    const ch = canvas.height || 1;

    const words = [];
    for (const w of data.words || []) {
      const txt = (w.text || '').trim();
      if (!txt || !w.bbox) continue;
      const x = Math.max(0, w.bbox.x0 / cw);
      const y = Math.max(0, w.bbox.y0 / ch);
      const width = Math.min(1 - x, Math.max(0.005, (w.bbox.x1 - w.bbox.x0) / cw));
      const height = Math.min(1 - y, Math.max(0.008, (w.bbox.y1 - w.bbox.y0) / ch));
      words.push({
        text: txt,
        str: txt,
        x, y, w: width, h: height,
        confidence: Math.round(w.confidence || 0),
      });
    }

    return {
      text: (data.text || '').trim(),
      confidence: Math.round(data.confidence || 0),
      words,
      lines: (data.lines || []).map((l) => (l.text || '').trim()).filter(Boolean),
    };
  }

  async function createDedicatedWorker(lang = 'eng', onStatus = null) {
    if (!global.Tesseract) {
      onStatus?.('Loading OCR engine...', 0.05);
      await loadScriptOnce('vendor/tesseract/tesseract.min.js');
    }
    const dirHref = global.location.origin + global.location.pathname.replace(/\/[^/]*$/, '/');
    const base = new URL('vendor/tesseract/', dirHref).href;
    const isOfflineLang = OFFLINE_LANGS.has(lang);
    const langPath = isOfflineLang ? (base + 'lang') : 'https://tessdata.projectnaptha.com/4.0.0_fast';

    const worker = await global.Tesseract.createWorker(lang, 1, {
      workerPath: base + 'worker.min.js',
      corePath: base,
      langPath,
      gzip: true,
      workerBlobURL: false,
      logger: (m) => {
        if (!m || !onStatus) return;
        const label = m.status ? m.status.replace(/_/g, ' ') : 'Processing...';
        onStatus(label.charAt(0).toUpperCase() + label.slice(1), typeof m.progress === 'number' ? m.progress : 0);
      },
    });
    try { await worker.setParameters({ preserve_interword_spaces: '1' }); } catch {}
    return worker;
  }

  async function recognizePages(pageIndices, opts = {}) {
    const { lang = 'eng', dpi = 220, onProgress = null, shouldCancel = null } = opts;
    const state = global.AcroState.state;
    const total = pageIndices.length;
    const results = new Array(total);
    const concurrency = total >= 2 ? 2 : 1;

    // Spin up 1 or 2 parallel Tesseract workers for faster multi-page OCR
    onProgress?.({ phase: `Starting ${concurrency} parallel OCR worker(s)...`, overall: 0.04 });
    const primary = await ensureWorker(lang, (st, p) => onProgress?.({ phase: st, overall: Math.min(0.12, p * 0.12) }));
    const workers = [primary];
    if (concurrency > 1) {
      try {
        workers.push(await createDedicatedWorker(lang, null));
      } catch {
        // Gracefully stay single-worker on low-memory devices
      }
    }

    let nextIdx = 0;
    let completed = 0;

    async function runWorker(worker) {
      while (true) {
        if (shouldCancel?.()) break;
        const slot = nextIdx++;
        if (slot >= total) break;
        const pageIdx = pageIndices[slot];
        const pe = state.pages[pageIdx];
        if (!pe) { completed++; continue; }
        const src = state.sources.get(pe.sourceId);

        onProgress?.({
          phase: `Processing page ${pageIdx + 1} (${completed + 1}/${total}) [${workers.length}w]...`,
          overall: 0.12 + (completed / total) * 0.85,
          pageIndex: pageIdx,
        });

        const { canvas, heightPt } = await renderPageForOcr(src, pe, dpi);
        if (shouldCancel?.()) break;

        const res = await worker.recognize(canvas);
        const data = res?.data || {};
        const cw = canvas.width || 1, ch = canvas.height || 1;
        const words = [];
        for (const w of data.words || []) {
          const txt = (w.text || '').trim();
          if (!txt || !w.bbox) continue;
          const x = Math.max(0, w.bbox.x0 / cw);
          const y = Math.max(0, w.bbox.y0 / ch);
          const width = Math.min(1 - x, Math.max(0.005, (w.bbox.x1 - w.bbox.x0) / cw));
          const height = Math.min(1 - y, Math.max(0.008, (w.bbox.y1 - w.bbox.y0) / ch));
          words.push({
            text: txt, str: txt, x, y, w: width, h: height,
            confidence: Math.round(w.confidence || 0),
            fontSizePt: Math.max(6, Math.min(72, height * heightPt * 0.85)),
            fontName: 'Helvetica',
          });
        }
        const ocrText = (data.text || '').trim();
        const ocrConf = Math.round(data.confidence || 0);
        pe.ocrWords = words;
        pe.ocrText = ocrText;
        pe.ocrConfidence = ocrConf;

        results[slot] = {
          pageIndex: pageIdx, pageUid: pe.uid,
          text: ocrText, confidence: ocrConf,
          wordCount: words.length, words,
        };
        completed++;
        onProgress?.({
          phase: `Completed page ${pageIdx + 1} (${completed}/${total})`,
          overall: 0.12 + (completed / total) * 0.86,
          pageIndex: pageIdx,
        });
      }
    }

    await Promise.all(workers.map((w) => runWorker(w)));

    // Clean up extra parallel worker (keep primary cached for instant next run)
    for (let i = 1; i < workers.length; i++) {
      try { await workers[i].terminate(); } catch {}
    }

    const valid = results.filter(Boolean);
    const totalWords = valid.reduce((s, r) => s + r.wordCount, 0);
    const avgConfidence = valid.length ? Math.round(valid.reduce((s, r) => s + r.confidence, 0) / valid.length) : 0;

    onProgress?.({ phase: 'OCR complete!', overall: 1 });
    return {
      pages: valid,
      avgConfidence,
      totalWords,
      workersUsed: workers.length,
      combinedText: valid.map((r) => `--- Page ${r.pageIndex + 1} (${r.confidence}% conf) ---\n${r.text}`).join('\n\n'),
      markdownText: valid.map((r) => `## Page ${r.pageIndex + 1}\n\n${r.text}`).join('\n\n'),
    };
  }

  async function terminateWorker() {
    if (activeWorker) {
      try { await activeWorker.terminate(); } catch {}
      activeWorker = null;
      activeLang = null;
    }
  }

  global.AcroOcr = {
    OCR_LANGUAGES,
    recognizeCanvas,
    recognizePages,
    terminateWorker,
  };
})(window);
