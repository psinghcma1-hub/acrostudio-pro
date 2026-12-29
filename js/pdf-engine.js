/* AcroStudio Pro — Core PDF Rendering, Editing, Redaction, Forms & Export Engine */
(function (global) {
  'use strict';

  const {
    PDFDocument, StandardFonts, rgb, degrees,
    PDFName, PDFArray, PDFString, PDFDict, PDFNumber,
    PDFOperator, pushGraphicsState, popGraphicsState,
  } = global.PDFLib;

  // Configure PDF.js worker
  if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  }

  /* ===================== Helpers ===================== */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function hexToRgb01(hex) {
    if (!hex || hex === 'transparent') return null;
    let h = String(hex).replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (h.length !== 6) return { r: 0, g: 0, b: 0 };
    const n = parseInt(h, 16);
    if (Number.isNaN(n)) return { r: 0, g: 0, b: 0 };
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }

  function toPdfColor(hex) {
    const c = hexToRgb01(hex);
    return c ? rgb(c.r, c.g, c.b) : undefined;
  }

  function parsePageRanges(rangeStr, totalPages) {
    const s = String(rangeStr || 'all').trim().toLowerCase();
    const out = new Set();
    if (!s || s === 'all') {
      for (let i = 0; i < totalPages; i++) out.add(i);
      return out;
    }
    if (s === 'odd') {
      for (let i = 0; i < totalPages; i++) if ((i + 1) % 2 === 1) out.add(i);
      return out;
    }
    if (s === 'even') {
      for (let i = 0; i < totalPages; i++) if ((i + 1) % 2 === 0) out.add(i);
      return out;
    }
    const parts = s.split(',');
    for (const part of parts) {
      const p = part.trim();
      if (!p) continue;
      if (p.includes('-')) {
        const [a, b] = p.split('-').map((x) => parseInt(x.trim(), 10));
        if (!Number.isNaN(a) && !Number.isNaN(b)) {
          const lo = Math.max(1, Math.min(a, b));
          const hi = Math.min(totalPages, Math.max(a, b));
          for (let i = lo; i <= hi; i++) out.add(i - 1);
        }
      } else {
        const idx = parseInt(p, 10);
        if (!Number.isNaN(idx) && idx >= 1 && idx <= totalPages) out.add(idx - 1);
      }
    }
    return out;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function dataUrlToUint8Array(dataUrl) {
    const [meta, b64] = dataUrl.split(',');
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return { bytes: arr, isPng: /image\/png/i.test(meta) };
  }

  // Convert image data URL (including webp/svg/gif) to PNG bytes via canvas
  function ensurePngBytes(dataUrl) {
    return new Promise((resolve, reject) => {
      if (/^data:image\/png;base64,/i.test(dataUrl)) {
        return resolve(dataUrlToUint8Array(dataUrl).bytes);
      }
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 400;
        c.height = img.naturalHeight || 200;
        c.getContext('2d').drawImage(img, 0, 0);
        resolve(dataUrlToUint8Array(c.toDataURL('image/png')).bytes);
      };
      img.onerror = () => reject(new Error('Could not decode image'));
      img.src = dataUrl;
    });
  }

  async function embedAnyImage(pdfDoc, dataUrl) {
    if (/^data:image\/jpe?g;base64,/i.test(dataUrl)) {
      return pdfDoc.embedJpg(dataUrlToUint8Array(dataUrl).bytes);
    }
    const pngBytes = await ensurePngBytes(dataUrl);
    return pdfDoc.embedPng(pngBytes);
  }

  function pickStandardFont(family, bold, italic) {
    const f = String(family || 'Helvetica').toLowerCase();
    if (f.includes('times') || f.includes('serif') || f.includes('georgia')) {
      if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
      if (bold) return StandardFonts.TimesRomanBold;
      if (italic) return StandardFonts.TimesRomanItalic;
      return StandardFonts.TimesRoman;
    }
    if (f.includes('courier') || f.includes('mono') || f.includes('consolas')) {
      if (bold && italic) return StandardFonts.CourierBoldOblique;
      if (bold) return StandardFonts.CourierBold;
      if (italic) return StandardFonts.CourierOblique;
      return StandardFonts.Courier;
    }
    if (bold && italic) return StandardFonts.HelveticaBoldOblique;
    if (bold) return StandardFonts.HelveticaBold;
    if (italic) return StandardFonts.HelveticaOblique;
    return StandardFonts.Helvetica;
  }

  /* Sanitize text for WinAnsi encoding in pdf-lib standard fonts */
  function safeWinAnsi(str) {
    return String(str || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2013/g, '-')
      .replace(/\u2014/g, '--')
      .replace(/\u2026/g, '...')
      .replace(/\u2022/g, '*')
      .replace(/\u00A0/g, ' ')
      .replace(/[^\x09\x0A\x20-\xFF]/g, '?');
  }

  function formatTokenText(template, ctx) {
    return String(template || '')
      .replace(/\{page\}/gi, String(ctx.page))
      .replace(/\{total\}/gi, String(ctx.total))
      .replace(/\{date\}/gi, ctx.date)
      .replace(/\{title\}/gi, ctx.title)
      .replace(/\{bates\}/gi, ctx.bates);
  }

  function formatBates(prefix, start, digits, offset) {
    const num = String((Number(start) || 1) + offset).padStart(Number(digits) || 6, '0');
    return `${prefix || ''}${num}`;
  }

  /* ===================== Load PDF with pdf.js ===================== */
  async function loadPdfJsDocument(bytes, password) {
    const copy = bytes.slice();
    const loadingTask = global.pdfjsLib.getDocument({
      data: copy,
      password: password || undefined,
      cMapPacked: true,
    });
    return await loadingTask.promise;
  }

  async function readPdfMetadata(pdfJsDoc) {
    try {
      const meta = await pdfJsDoc.getMetadata();
      const info = meta?.info || {};
      return {
        title: info.Title || '',
        author: info.Author || '',
        subject: info.Subject || '',
        keywords: info.Keywords || '',
        creator: info.Creator || 'AcroStudio Pro',
        producer: info.Producer || 'AcroStudio Pro',
        creationDate: info.CreationDate || null,
        modDate: info.ModDate || null,
        pdfVersion: info.PDFFormatVersion || '1.7',
        isEncrypted: !!info.IsAcroFormPresent && false,
      };
    } catch {
      return AcroState.createDefaultMetadata();
    }
  }

  async function readPdfOutline(pdfJsDoc) {
    try {
      const outline = await pdfJsDoc.getOutline();
      if (!outline || !outline.length) return [];
      const flatten = async (items, depth = 0) => {
        const res = [];
        for (const item of items) {
          let pageIndex = null;
          if (item.dest) {
            try {
              const dest = typeof item.dest === 'string' ? await pdfJsDoc.getDestination(item.dest) : item.dest;
              if (dest && dest[0]) {
                pageIndex = await pdfJsDoc.getPageIndex(dest[0]);
              }
            } catch {}
          }
          res.push({ title: item.title || 'Untitled', pageIndex, depth });
          if (item.items && item.items.length) {
            res.push(...(await flatten(item.items, depth + 1)));
          }
        }
        return res;
      };
      return await flatten(outline);
    } catch {
      return [];
    }
  }

  function rgbToHex(r, g, b) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return '#' + [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  /* Sample dominant background & highest-contrast ink color directly from the rendered PDF canvas */
  function sampleRunColors(canvas, run) {
    const fallback = { bgColor: '#ffffff', color: '#111827', bgLuminance: 255 };
    if (!canvas || !canvas.width || !canvas.height || !run) return fallback;
    try {
      const cw = canvas.width;
      const ch = canvas.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return fallback;

      const x0 = Math.max(0, Math.floor(run.x * cw));
      const y0 = Math.max(0, Math.floor(run.y * ch));
      const x1 = Math.min(cw - 1, Math.ceil((run.x + (run.w || 0.02)) * cw));
      const y1 = Math.min(ch - 1, Math.ceil((run.y + (run.h || 0.015)) * ch));
      const bw = Math.max(2, x1 - x0);
      const bh = Math.max(2, y1 - y0);

      // Expand read region slightly so we can inspect a perimeter ring right outside the text glyphs
      const ring = Math.max(2, Math.min(8, Math.round(bh * 0.22)));
      const rx0 = Math.max(0, x0 - ring);
      const ry0 = Math.max(0, y0 - ring);
      const rx1 = Math.min(cw - 1, x1 + ring);
      const ry1 = Math.min(ch - 1, y1 + ring);
      const rw = Math.max(1, rx1 - rx0 + 1);
      const rh = Math.max(1, ry1 - ry0 + 1);

      const data = ctx.getImageData(rx0, ry0, rw, rh).data;
      const pxAt = (gx, gy) => {
        const lx = gx - rx0;
        const ly = gy - ry0;
        const off = (ly * rw + lx) * 4;
        return [data[off], data[off + 1], data[off + 2], data[off + 3]];
      };

      // Quantized mode clustering (immune to thin borders/anti-aliasing fringes)
      const pickDominant = (pixels, step = 12) => {
        if (!pixels.length) return null;
        const buckets = new Map();
        for (const p of pixels) {
          const key = `${Math.floor(p[0] / step)},${Math.floor(p[1] / step)},${Math.floor(p[2] / step)}`;
          let b = buckets.get(key);
          if (!b) { b = { count: 0, r: 0, g: 0, b: 0 }; buckets.set(key, b); }
          b.count++;
          b.r += p[0];
          b.g += p[1];
          b.b += p[2];
        }
        let best = null;
        for (const b of buckets.values()) {
          if (!best || b.count > best.count) best = b;
        }
        return [best.r / best.count, best.g / best.count, best.b / best.count];
      };

      // 1. Sample background directly from the interior + 1px inner edge of the text bbox
      // (dominant flat color behind glyphs covers 60-85% of pixels — immune to nearby white margins or lines!)
      const bgSamples = [];
      const bgStepX = Math.max(1, Math.floor(bw / 60));
      const bgStepY = Math.max(1, Math.floor(bh / 24));
      for (let gy = y0; gy <= y1; gy += bgStepY) {
        for (let gx = x0; gx <= x1; gx += bgStepX) {
          bgSamples.push(pxAt(gx, gy));
        }
      }
      // Also include 1px top/bottom edges strictly right next to glyphs
      for (let gx = x0; gx <= x1; gx += bgStepX) {
        if (y0 - 1 >= ry0) bgSamples.push(pxAt(gx, y0 - 1));
        if (y1 + 1 <= ry1) bgSamples.push(pxAt(gx, y1 + 1));
      }
      const bgRgb = pickDominant(bgSamples.length ? bgSamples : [pxAt(x0, y0)], 10) || [255, 255, 255];
      const bgLum = 0.299 * bgRgb[0] + 0.587 * bgRgb[1] + 0.114 * bgRgb[2];

      // 2. Sample interior pixels and cluster the strongest-contrast ink color
      const fgCandidates = [];
      const fxStep = Math.max(1, Math.floor(bw / 80));
      const fyStep = Math.max(1, Math.floor(bh / 36));
      for (let gy = y0; gy <= y1; gy += fyStep) {
        for (let gx = x0; gx <= x1; gx += fxStep) {
          const p = pxAt(gx, gy);
          const dist = Math.hypot(p[0] - bgRgb[0], p[1] - bgRgb[1], p[2] - bgRgb[2]);
          if (dist >= 36) fgCandidates.push({ p, dist });
        }
      }

      let fgRgb;
      if (fgCandidates.length >= 3) {
        fgCandidates.sort((a, b) => b.dist - a.dist);
        const topSlice = fgCandidates.slice(0, Math.max(3, Math.ceil(fgCandidates.length * 0.35))).map((x) => x.p);
        fgRgb = pickDominant(topSlice, 14) || topSlice[0];
      } else {
        fgRgb = bgLum > 140 ? [17, 24, 39] : [255, 255, 255];
      }

      return {
        bgColor: rgbToHex(bgRgb[0], bgRgb[1], bgRgb[2]),
        color: rgbToHex(fgRgb[0], fgRgb[1], fgRgb[2]),
        bgLuminance: Math.round(bgLum),
      };
    } catch {
      return fallback;
    }
  }

  /* Render a PDF page onto an offscreen canvas (used by Find & Replace auto-color sampling) */
  async function renderPageOffscreenCanvas(source, pageEntry, scale = 1.0) {
    const canvas = document.createElement('canvas');
    if (pageEntry.blank || !source) {
      canvas.width = Math.round((pageEntry.widthPt || 595.28) * scale);
      canvas.height = Math.round((pageEntry.heightPt || 841.89) * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas;
    }
    const pdfPage = await source.pdfJsDoc.getPage(pageEntry.sourcePageIndex + 1);
    const vp = pdfPage.getViewport({ scale, rotation: pageEntry.rotation });
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({
      canvasContext: ctx,
      viewport: vp,
      annotationMode: global.pdfjsLib?.AnnotationMode?.DISABLE ?? 0,
    }).promise;
    return canvas;
  }

  function mapPdfFontMeta(rawName, styleFamily) {
    const combined = `${rawName || ''} ${styleFamily || ''}`.toLowerCase();
    let family = 'Helvetica';
    if (/times|georgia|cambria|garamond|palatino|baskerville|minion|serif/.test(combined) && !/sans/.test(combined)) {
      family = 'Times Roman';
    } else if (/courier|consolas|menlo|monaco|lucida console|mono/.test(combined)) {
      family = 'Courier';
    }
    const n = String(rawName || '');
    const bold = /bold|black|heavy|semibold|demi|extrabold|[-+_,](b|bd)\b/i.test(n) || /\b700\b|\b800\b|\b900\b/.test(combined);
    const italic = /italic|oblique|slanted|[-+_,](i|it|ob)\b/i.test(n);
    return { family, bold, italic };
  }

  /* ===================== Text & Form Extraction ===================== */
  async function extractPageTextRuns(pdfJsDoc, pageIndex, rotationOverride, opts = {}) {
    const mergeSameLine = opts.mergeSameLine !== false;
    const page = await pdfJsDoc.getPage(pageIndex + 1);
    const vp = page.getViewport({ scale: 1, rotation: rotationOverride ?? page.rotate });
    const content = await page.getTextContent();
    const styles = content.styles || {};
    const rawRuns = [];

    for (const item of content.items) {
      if (!item.str || !item.str.trim()) continue;
      const tx = global.pdfjsLib.Util.transform(vp.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 12;
      const width = Math.max(0, (item.width || 0) * (vp.scale || 1));
      const xPt = tx[4];
      const baselineY = tx[5];
      const yPt = baselineY - fontHeight * 0.85;
      const hPt = fontHeight * 1.15;

      // Resolve real font name from pdf.js commonObjs when available (fallback to styles[fontName].fontFamily)
      let realFontName = item.fontName || '';
      try {
        if (page.commonObjs && item.fontName && page.commonObjs.has(item.fontName)) {
          const obj = page.commonObjs.get(item.fontName);
          if (obj && obj.name) realFontName = obj.name;
        }
      } catch {}
      const styleFamily = styles[item.fontName]?.fontFamily || '';
      const meta = mapPdfFontMeta(realFontName, styleFamily);

      rawRuns.push({
        str: item.str,
        xPt,
        yPt,
        wPt: width,
        hPt,
        baselineY,
        fontSizePt: Math.round(fontHeight * 10) / 10,
        fontName: realFontName,
        family: meta.family,
        bold: meta.bold,
        italic: meta.italic,
      });
    }

    // Group fragmented kerning/word runs on the same baseline into natural editable phrases
    // while keeping separate table columns strictly split.
    let merged = rawRuns;
    if (mergeSameLine && rawRuns.length > 1) {
      merged = [];
      for (const cur of rawRuns) {
        const prev = merged[merged.length - 1];
        if (prev) {
          const maxFs = Math.max(prev.fontSizePt, cur.fontSizePt);
          const sameLine = Math.abs(cur.baselineY - prev.baselineY) <= maxFs * 0.25;
          const sameStyle = Math.abs(cur.fontSizePt - prev.fontSizePt) <= 1.2 &&
            cur.family === prev.family && cur.bold === prev.bold && cur.italic === prev.italic;
          const gapPt = cur.xPt - (prev.xPt + prev.wPt);
          const closeGap = gapPt >= -maxFs * 0.5 && gapPt <= Math.max(maxFs * 0.55, 6);
          if (sameLine && sameStyle && closeGap) {
            const needSpace = gapPt > maxFs * 0.14 && !/\s$/.test(prev.str) && !/^\s/.test(cur.str);
            prev.str = prev.str + (needSpace ? ' ' : '') + cur.str;
            const rightPt = Math.max(prev.xPt + prev.wPt, cur.xPt + cur.wPt);
            prev.xPt = Math.min(prev.xPt, cur.xPt);
            prev.wPt = rightPt - prev.xPt;
            prev.yPt = Math.min(prev.yPt, cur.yPt);
            prev.hPt = Math.max(prev.hPt, cur.hPt);
            continue;
          }
        }
        merged.push({ ...cur });
      }
    }

    const runs = merged.map((r) => ({
      str: r.str,
      x: Math.max(0, r.xPt / vp.width),
      y: Math.max(0, r.yPt / vp.height),
      w: Math.min(1, Math.max(0.008, r.wPt / vp.width)),
      h: Math.min(1, Math.max(0.008, r.hPt / vp.height)),
      fontSizePt: r.fontSizePt,
      fontName: r.fontName,
      family: r.family,
      bold: r.bold,
      italic: r.italic,
    }));
    return { runs, widthPt: vp.width, heightPt: vp.height };
  }

  async function extractPageFormFields(pdfJsDoc, pageIndex, rotationOverride) {
    try {
      const page = await pdfJsDoc.getPage(pageIndex + 1);
      const vp = page.getViewport({ scale: 1, rotation: rotationOverride ?? page.rotate });
      const annots = await page.getAnnotations({ intent: 'display' });
      const fields = [];
      for (const a of annots) {
        if (a.subtype !== 'Widget') continue;
        if (!a.fieldName) continue;
        const rect = vp.convertToViewportRectangle(a.rect);
        const minX = Math.min(rect[0], rect[2]);
        const minY = Math.min(rect[1], rect[3]);
        const maxX = Math.max(rect[0], rect[2]);
        const maxY = Math.max(rect[1], rect[3]);
        fields.push({
          id: a.id,
          fieldName: a.fieldName,
          fieldType: a.fieldType, // 'Tx', 'Btn', 'Ch'
          checkBox: !!a.checkBox,
          radioButton: !!a.radioButton,
          multiLine: !!a.multiLine,
          options: a.options || [],
          readOnly: !!a.readOnly,
          defaultValue: a.fieldValue,
          buttonValue: a.buttonValue,
          x: minX / vp.width,
          y: minY / vp.height,
          w: (maxX - minX) / vp.width,
          h: (maxY - minY) / vp.height,
          fontSize: Math.max(8, Math.min(16, (maxY - minY) * 0.62)),
        });
      }
      return fields;
    } catch {
      return [];
    }
  }

  /* ===================== Render Single Page to Canvas ===================== */
  async function renderPageToCanvas(source, pageEntry, scale, canvas) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (pageEntry.blank) {
      const w = pageEntry.widthPt * scale;
      const h = pageEntry.heightPt * scale;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      return { width: w, height: h };
    }

    const pdfPage = await source.pdfJsDoc.getPage(pageEntry.sourcePageIndex + 1);
    const vp = pdfPage.getViewport({ scale, rotation: pageEntry.rotation });
    const vpDpr = pdfPage.getViewport({ scale: scale * dpr, rotation: pageEntry.rotation });
    canvas.width = Math.round(vpDpr.width);
    canvas.height = Math.round(vpDpr.height);
    canvas.style.width = `${vp.width}px`;
    canvas.style.height = `${vp.height}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfPage.render({
      canvasContext: ctx,
      viewport: vpDpr,
      annotationMode: global.pdfjsLib?.AnnotationMode?.DISABLE ?? 0,
    }).promise;

    return { width: vp.width, height: vp.height };
  }

  /* ===================== Create Blank PDF ===================== */
  async function createBlankPdfBytes(pageSize = 'A4', orientation = 'portrait', count = 1) {
    const sizes = {
      A4: [595.28, 841.89],
      Letter: [612, 792],
      Legal: [612, 1008],
      A3: [841.89, 1190.55],
    };
    let [w, h] = sizes[pageSize] || sizes.A4;
    if (orientation === 'landscape') [w, h] = [h, w];
    const doc = await PDFDocument.create();
    for (let i = 0; i < Math.max(1, count); i++) {
      doc.addPage([w, h]);
    }
    doc.setCreator('AcroStudio Pro');
    doc.setProducer('AcroStudio Pro');
    return await doc.save();
  }

  /* ===================== Create Rich Sample Multi-Page PDF ===================== */
  async function createSamplePdfBytes() {
    const doc = await PDFDocument.create();
    doc.setTitle('AcroStudio Pro — Executive Demo Packet');
    doc.setAuthor('AcroStudio Pro Studio');
    doc.setSubject('Interactive Demo: Edit, Annotate, Fill Forms, Sign & Redact');
    doc.setKeywords(['demo', 'acrobat', 'pdf', 'forms', 'signature', 'redaction']);
    doc.setCreator('AcroStudio Pro');
    doc.setProducer('AcroStudio Pro');

    const helv = await doc.embedFont(StandardFonts.Helvetica);
    const helvB = await doc.embedFont(StandardFonts.HelveticaBold);
    const helvI = await doc.embedFont(StandardFonts.HelveticaOblique);
    const times = await doc.embedFont(StandardFonts.TimesRoman);

    const crimson = rgb(0.88, 0.145, 0.105);
    const slate = rgb(0.11, 0.14, 0.2);
    const muted = rgb(0.42, 0.47, 0.55);
    const border = rgb(0.84, 0.87, 0.91);
    const softBg = rgb(0.955, 0.965, 0.98);
    const blue = rgb(0.18, 0.49, 0.95);
    const green = rgb(0.09, 0.62, 0.29);

    // PAGE 1 — Cover
    const p1 = doc.addPage([612, 792]);
    p1.drawRectangle({ x: 0, y: 540, width: 612, height: 252, color: slate });
    p1.drawRectangle({ x: 0, y: 534, width: 612, height: 6, color: crimson });
    p1.drawRectangle({ x: 54, y: 716, width: 42, height: 42, color: crimson });
    p1.drawText('A', { x: 65, y: 726, size: 28, font: helvB, color: rgb(1, 1, 1) });
    p1.drawText('ACROSTUDIO PRO', { x: 108, y: 734, size: 13, font: helvB, color: rgb(0.92, 0.94, 0.97) });
    p1.drawText('COMPLETE IN-BROWSER PDF SUITE', { x: 108, y: 719, size: 8.5, font: helv, color: rgb(0.65, 0.72, 0.82) });

    p1.drawText('2026 Annual Operations', { x: 54, y: 650, size: 34, font: helvB, color: rgb(1, 1, 1) });
    p1.drawText('& Compliance Packet', { x: 54, y: 610, size: 34, font: helvB, color: rgb(1, 1, 1) });
    p1.drawText('Prepared for demonstration of text editing, annotations, native forms, e-signatures & true redaction.', {
      x: 54, y: 572, size: 11.5, font: helv, color: rgb(0.76, 0.81, 0.88),
    });

    p1.drawText('Document Quick-Test Guide', { x: 54, y: 486, size: 16, font: helvB, color: slate });
    p1.drawLine({ start: { x: 54, y: 478 }, end: { x: 558, y: 478 }, thickness: 1, color: border });

    const tips = [
      ['Page 1 (This Page)', 'Try Highlight, Sticky Note, Shapes, Freehand Ink, or Watermark.'],
      ['Page 2 (Report)', 'Click "Edit PDF Text" to modify headings, table values, or add images.'],
      ['Page 3 (Fillable Form)', 'Fill real native AcroForm text inputs, checkboxes, and dropdowns.'],
      ['Page 4 (Agreement)', 'Sign on the signature line & test Search & Redact on sensitive fields.'],
    ];
    tips.forEach(([title, desc], i) => {
      const yy = 434 - i * 62;
      p1.drawRectangle({ x: 54, y: yy - 12, width: 504, height: 48, color: softBg, borderColor: border, borderWidth: 0.75 });
      p1.drawRectangle({ x: 54, y: yy - 12, width: 5, height: 48, color: i === 0 ? crimson : i === 1 ? blue : i === 2 ? green : slate });
      p1.drawText(title, { x: 74, y: yy + 16, size: 12, font: helvB, color: slate });
      p1.drawText(desc, { x: 74, y: yy - 1, size: 10, font: helv, color: muted });
    });

    p1.drawRectangle({ x: 54, y: 80, width: 504, height: 84, color: rgb(0.99, 0.96, 0.96), borderColor: rgb(0.95, 0.78, 0.76), borderWidth: 1 });
    p1.drawText('INTERNAL DISTRIBUTION NOTICE', { x: 72, y: 140, size: 10, font: helvB, color: crimson });
    p1.drawText('This sample PDF is generated 100% locally in your browser using pdf-lib. Feel free to edit,', { x: 72, y: 121, size: 10, font: helv, color: slate });
    p1.drawText('rearrange, crop, redact, watermark, sign, split, or export this document in any way you like.', { x: 72, y: 105, size: 10, font: helv, color: slate });

    p1.drawText('Document ID: ASP-2026-0042  |  Classification: Demo Sample', { x: 54, y: 36, size: 9, font: helv, color: muted });
    p1.drawText('Page 1', { x: 522, y: 36, size: 9, font: helvB, color: muted });

    // PAGE 2 — Quarterly Report & Vector Chart
    const p2 = doc.addPage([612, 792]);
    p2.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: softBg });
    p2.drawText('QUARTERLY PERFORMANCE SUMMARY', { x: 54, y: 762, size: 13, font: helvB, color: slate });
    p2.drawText('FY 2026  •  Editable Report Page', { x: 422, y: 762, size: 9.5, font: helv, color: muted });
    p2.drawLine({ start: { x: 0, y: 742 }, end: { x: 612, y: 742 }, thickness: 1, color: border });

    const kpis = [
      ['Total Revenue', '$4.82M', '+18.4% YoY'],
      ['Active Clients', '1,248', '+12.1% QoQ'],
      ['Net Retention', '114%', '+3.2 pts'],
    ];
    kpis.forEach(([label, val, delta], i) => {
      const xx = 54 + i * 172;
      p2.drawRectangle({ x: xx, y: 632, width: 160, height: 84, color: softBg, borderColor: border, borderWidth: 0.75 });
      p2.drawText(label, { x: xx + 14, y: 694, size: 9.5, font: helv, color: muted });
      p2.drawText(val, { x: xx + 14, y: 664, size: 22, font: helvB, color: slate });
      p2.drawText(delta, { x: xx + 14, y: 644, size: 9.5, font: helvB, color: green });
    });

    p2.drawText('Quarterly Revenue Breakdown (USD Millions)', { x: 54, y: 594, size: 12.5, font: helvB, color: slate });
    p2.drawRectangle({ x: 54, y: 400, width: 504, height: 180, color: rgb(0.99, 0.995, 1), borderColor: border, borderWidth: 0.75 });
    const bars = [
      ['Q1 2026', 0.95],
      ['Q2 2026', 1.18],
      ['Q3 2026', 1.29],
      ['Q4 2026', 1.40],
    ];
    for (let g = 0; g <= 4; g++) {
      const gy = 432 + g * 32;
      p2.drawLine({ start: { x: 86, y: gy }, end: { x: 534, y: gy }, thickness: 0.5, color: border });
    }
    bars.forEach(([q, val], i) => {
      const bx = 114 + i * 108;
      const bh = val * 85;
      p2.drawRectangle({ x: bx, y: 432, width: 54, height: bh, color: i === 3 ? crimson : blue });
      p2.drawText(`$${val.toFixed(2)}M`, { x: bx + 6, y: 438 + bh, size: 9, font: helvB, color: slate });
      p2.drawText(q, { x: bx + 6, y: 414, size: 9.5, font: helv, color: muted });
    });

    p2.drawText('Regional Breakdown', { x: 54, y: 364, size: 12.5, font: helvB, color: slate });
    const rows = [
      ['Region', 'Accounts', 'Revenue', 'Growth', 'Status'],
      ['North America', '540', '$2.14M', '+19.2%', 'On Track'],
      ['Europe (EMEA)', '382', '$1.48M', '+16.5%', 'On Track'],
      ['Asia-Pacific', '244', '$0.89M', '+22.8%', 'Exceeding'],
      ['Latin America', '82', '$0.31M', '+11.4%', 'Growing'],
    ];
    rows.forEach((cols, r) => {
      const ry = 328 - r * 30;
      p2.drawRectangle({ x: 54, y: ry, width: 504, height: 30, color: r === 0 ? slate : r % 2 === 1 ? softBg : rgb(1, 1, 1), borderColor: border, borderWidth: 0.5 });
      const colX = [66, 224, 304, 392, 476];
      cols.forEach((txt, c) => {
        p2.drawText(txt, {
          x: colX[c], y: ry + 10,
          size: 9.8,
          font: r === 0 || c === 0 ? helvB : helv,
          color: r === 0 ? rgb(1, 1, 1) : slate,
        });
      });
    });

    p2.drawText('Executive Note:', { x: 54, y: 158, size: 11, font: helvB, color: slate });
    p2.drawText('All figures above are illustrative sample data. Select the Edit PDF Text tool in the ribbon to click', { x: 54, y: 138, size: 10.5, font: times, color: slate });
    p2.drawText('any heading, figure, or sentence on this page and modify it directly inline.', { x: 54, y: 122, size: 10.5, font: times, color: slate });
    p2.drawText('AcroStudio Pro Demo Report', { x: 54, y: 36, size: 9, font: helv, color: muted });
    p2.drawText('Page 2', { x: 522, y: 36, size: 9, font: helvB, color: muted });

    // PAGE 3 — REAL Interactive Native AcroForm
    const p3 = doc.addPage([612, 792]);
    p3.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: softBg });
    p3.drawText('CLIENT ONBOARDING & REQUEST FORM', { x: 54, y: 762, size: 13, font: helvB, color: slate });
    p3.drawText('Interactive Native AcroForm Fields', { x: 414, y: 762, size: 9.5, font: helv, color: blue });
    p3.drawLine({ start: { x: 0, y: 742 }, end: { x: 612, y: 742 }, thickness: 1, color: border });

    const form = doc.getForm();
    p3.drawText('Complete the fillable PDF fields below (switch to Fill & Sign mode or click directly):', { x: 54, y: 708, size: 10, font: helvI, color: muted });

    const addFieldLabel = (txt, x, y) => p3.drawText(txt, { x, y, size: 9.5, font: helvB, color: slate });

    addFieldLabel('Full Name', 54, 672);
    const fName = form.createTextField('full_name');
    fName.setText('Alex Morgan');
    fName.addToPage(p3, { x: 54, y: 642, width: 242, height: 24, borderWidth: 1, borderColor: border, backgroundColor: rgb(0.97, 0.985, 1) });

    addFieldLabel('Work Email', 316, 672);
    const fEmail = form.createTextField('work_email');
    fEmail.setText('alex.morgan@example.com');
    fEmail.addToPage(p3, { x: 316, y: 642, width: 242, height: 24, borderWidth: 1, borderColor: border, backgroundColor: rgb(0.97, 0.985, 1) });

    addFieldLabel('Company / Organization', 54, 610);
    const fComp = form.createTextField('company');
    fComp.addToPage(p3, { x: 54, y: 580, width: 242, height: 24, borderWidth: 1, borderColor: border, backgroundColor: rgb(0.97, 0.985, 1) });

    addFieldLabel('Department', 316, 610);
    const fDept = form.createDropdown('department');
    fDept.addOptions(['Engineering', 'Operations', 'Finance', 'Legal', 'Sales & Marketing']);
    fDept.select('Operations');
    fDept.addToPage(p3, { x: 316, y: 580, width: 242, height: 24, borderWidth: 1, borderColor: border, backgroundColor: rgb(0.97, 0.985, 1) });

    addFieldLabel('Project Summary / Notes', 54, 544);
    const fNotes = form.createTextField('project_notes');
    fNotes.enableMultiline();
    fNotes.setText('Need approval for Q1 document workflow rollout and automated compliance review.');
    fNotes.addToPage(p3, { x: 54, y: 446, width: 504, height: 92, borderWidth: 1, borderColor: border, backgroundColor: rgb(0.97, 0.985, 1) });

    addFieldLabel('Requested Features', 54, 412);
    const opts = [
      ['chk_edit', 'PDF Text Editing & Redaction', 54, 384],
      ['chk_sign', 'E-Signatures & Approval Stamps', 54, 354],
      ['chk_ocr', 'Archival Compliance & Watermarking', 54, 324],
    ];
    opts.forEach(([id, label, cx, cy]) => {
      const cb = form.createCheckBox(id);
      if (id !== 'chk_ocr') cb.check();
      cb.addToPage(p3, { x: cx, y: cy, width: 16, height: 16, borderWidth: 1, borderColor: slate });
      p3.drawText(label, { x: cx + 26, y: cy + 3, size: 10.5, font: helv, color: slate });
    });

    p3.drawRectangle({ x: 54, y: 210, width: 504, height: 78, color: softBg, borderColor: border, borderWidth: 0.75 });
    p3.drawText('Export Tip:', { x: 70, y: 262, size: 10.5, font: helvB, color: blue });
    p3.drawText('When saving your PDF, you can choose to keep these native form fields editable OR check', { x: 70, y: 244, size: 9.8, font: helv, color: slate });
    p3.drawText('"Flatten form fields" to permanently bake your answers into the PDF page.', { x: 70, y: 228, size: 9.8, font: helv, color: slate });

    p3.drawText('AcroStudio Pro Interactive Form', { x: 54, y: 36, size: 9, font: helv, color: muted });
    p3.drawText('Page 3', { x: 522, y: 36, size: 9, font: helvB, color: muted });

    // PAGE 4 — Confidentiality, Sensitive Test Data (for Redact) & Signature Block
    const p4 = doc.addPage([612, 792]);
    p4.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: softBg });
    p4.drawText('CONFIDENTIALITY AGREEMENT & SIGN-OFF', { x: 54, y: 762, size: 13, font: helvB, color: slate });
    p4.drawText('Test Redaction & E-Signature Here', { x: 416, y: 762, size: 9.5, font: helv, color: crimson });
    p4.drawLine({ start: { x: 0, y: 742 }, end: { x: 612, y: 742 }, thickness: 1, color: border });

    p4.drawText('1. Purpose & Scope', { x: 54, y: 702, size: 12, font: helvB, color: slate });
    p4.drawText('This agreement governs the handling of confidential records, client contact information, and financial', { x: 54, y: 682, size: 10.5, font: times, color: slate });
    p4.drawText('schedules exchanged during the 2026 review period. Recipients must sanitize restricted entries prior', { x: 54, y: 666, size: 10.5, font: times, color: slate });
    p4.drawText('to external publication using permanent redaction tools.', { x: 54, y: 650, size: 10.5, font: times, color: slate });

    p4.drawText('2. Sample Sensitive Fields (Try "Search & Redact" in Redact & Protect!)', { x: 54, y: 612, size: 11.5, font: helvB, color: crimson });
    p4.drawRectangle({ x: 54, y: 492, width: 504, height: 108, color: rgb(1, 0.985, 0.985), borderColor: rgb(0.95, 0.78, 0.78), borderWidth: 1 });
    p4.drawText('Primary Contact Email:   jane.doe@confidential-corp.com', { x: 74, y: 572, size: 10.5, font: helv, color: slate });
    p4.drawText('Direct Phone Number:     (555) 234-8910', { x: 74, y: 548, size: 10.5, font: helv, color: slate });
    p4.drawText('Reference SSN (Fake):    123-45-6789', { x: 74, y: 524, size: 10.5, font: helv, color: slate });
    p4.drawText('Internal Account Ref:    ACCT-987654-DEMO', { x: 74, y: 504, size: 10.5, font: helv, color: slate });

    p4.drawText('3. Authorization & Electronic Signature', { x: 54, y: 446, size: 12, font: helvB, color: slate });
    p4.drawText('By signing below, the authorized representative confirms receipt and approval of this packet.', { x: 54, y: 426, size: 10.5, font: times, color: slate });

    // Signature lines
    p4.drawLine({ start: { x: 54, y: 310 }, end: { x: 304, y: 310 }, thickness: 1, color: slate });
    p4.drawText('Authorized Signature (Use Fill & Sign > Sign)', { x: 54, y: 294, size: 9, font: helv, color: muted });
    p4.drawLine({ start: { x: 354, y: 310 }, end: { x: 558, y: 310 }, thickness: 1, color: slate });
    p4.drawText('Date Signed', { x: 354, y: 294, size: 9, font: helv, color: muted });

    p4.drawLine({ start: { x: 54, y: 222 }, end: { x: 304, y: 222 }, thickness: 1, color: slate });
    p4.drawText('Printed Name & Title', { x: 54, y: 206, size: 9, font: helv, color: muted });
    p4.drawRectangle({ x: 354, y: 184, width: 204, height: 68, borderColor: border, borderWidth: 1, color: softBg });
    p4.drawText('OFFICIAL STAMP AREA', { x: 398, y: 214, size: 9, font: helvB, color: muted });

    p4.drawText('AcroStudio Pro Confidentiality Packet', { x: 54, y: 36, size: 9, font: helv, color: muted });
    p4.drawText('Page 4', { x: 522, y: 36, size: 9, font: helvB, color: muted });

    return await doc.save();
  }

  /* ===================== Visual-to-PDF Coordinate Helper ===================== */
  /* Maps normalized top-left visual point (nx, ny) onto a pdf-lib page respecting its MediaBox & rotation */
  function visualToPdfRect(page, nx, ny, nw, nh) {
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const mb = page.getMediaBox();
    const mw = mb.width;
    const mh = mb.height;

    const toPdf = (vx, vy) => {
      if (rot === 90) {
        return { x: mb.x + vy * mw, y: mb.y + vx * mh };
      }
      if (rot === 180) {
        return { x: mb.x + (1 - vx) * mw, y: mb.y + vy * mh };
      }
      if (rot === 270) {
        return { x: mb.x + (1 - vy) * mw, y: mb.y + (1 - vx) * mh };
      }
      return { x: mb.x + vx * mw, y: mb.y + (1 - vy) * mh };
    };

    const visW = rot === 90 || rot === 270 ? mh : mw;
    const visH = rot === 90 || rot === 270 ? mw : mh;

    const pTL = toPdf(nx, ny);
    const pTR = toPdf(nx + nw, ny);
    const pBL = toPdf(nx, ny + nh);
    const pBR = toPdf(nx + nw, ny + nh);

    return {
      rot,
      visW,
      visH,
      w: nw * visW,
      h: nh * visH,
      originBL: pBL,
      originTL: pTL,
      center: { x: (pTL.x + pBR.x) / 2, y: (pTL.y + pBR.y) / 2 },
      pdfMinX: Math.min(pTL.x, pTR.x, pBL.x, pBR.x),
      pdfMinY: Math.min(pTL.y, pTR.y, pBL.y, pBR.y),
      pdfMaxX: Math.max(pTL.x, pTR.x, pBL.x, pBR.x),
      pdfMaxY: Math.max(pTL.y, pTR.y, pBL.y, pBR.y),
      toPdf,
    };
  }

  /* Add clickable PDF link annotation */
  function addPdfLinkAnnotation(pdfDoc, page, rect, target) {
    const isUrl = /^https?:\/\/|^mailto:/i.test(target);
    const annotObj = {
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [rect.pdfMinX, rect.pdfMinY, rect.pdfMaxX, rect.pdfMaxY],
      Border: [0, 0, 0],
    };
    if (isUrl) {
      annotObj.A = {
        Type: 'Action',
        S: 'URI',
        URI: PDFString.of(target),
      };
    } else if (/^\d+$/.test(String(target).trim())) {
      const targetIdx = Math.max(0, Math.min(pdfDoc.getPageCount() - 1, parseInt(target, 10) - 1));
      const targetPage = pdfDoc.getPage(targetIdx);
      annotObj.Dest = [targetPage.ref, PDFName.of('Fit')];
    } else {
      annotObj.A = {
        Type: 'Action',
        S: 'URI',
        URI: PDFString.of('https://' + target.trim()),
      };
    }
    const ref = pdfDoc.context.register(pdfDoc.context.obj(annotObj));
    let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) {
      annots = pdfDoc.context.obj([]);
      page.node.set(PDFName.of('Annots'), annots);
    }
    annots.push(ref);
  }

  /* Wrap text lines to fit boxWidth */
  function wrapTextLines(text, font, fontSize, maxWidth) {
    const rawLines = safeWinAnsi(text).split('\n');
    if (!maxWidth || maxWidth <= fontSize) return rawLines;
    const out = [];
    for (const raw of rawLines) {
      if (!raw) { out.push(''); continue; }
      const words = raw.split(/(\s+)/);
      let cur = '';
      for (const word of words) {
        const test = cur + word;
        if (cur && font.widthOfTextAtSize(test, fontSize) > maxWidth) {
          out.push(cur.trimEnd());
          cur = word.trimStart();
        } else {
          cur = test;
        }
      }
      out.push(cur);
    }
    return out;
  }

  /* Draw a single annotation onto a pdf-lib page */
  async function drawAnnotationOnPdfPage(pdfDoc, page, annot, fontCache, imageCache, opts = {}) {
    const box = visualToPdfRect(page, annot.x, annot.y, annot.w || 0.01, annot.h || 0.01);
    const visualRot = annot.rotation || 0;
    const rotDeg = degrees(-visualRot - box.rot); // counter-rotate for page rotation

    const getFont = async (family, bold, italic) => {
      const key = pickStandardFont(family, bold, italic);
      if (!fontCache.has(key)) fontCache.set(key, await pdfDoc.embedFont(key));
      return fontCache.get(key);
    };

    const opacity = typeof annot.opacity === 'number' ? Math.max(0, Math.min(1, annot.opacity)) : 1;

    switch (annot.type) {
      case 'highlight': {
        page.drawRectangle({
          x: box.originBL.x, y: box.originBL.y,
          width: box.w, height: box.h,
          rotate: degrees(-box.rot),
          color: toPdfColor(annot.color || '#fde047'),
          opacity: annot.opacity ?? 0.36,
          borderWidth: 0,
        });
        break;
      }
      case 'underline': {
        const p1 = box.toPdf(annot.x, annot.y + annot.h);
        const p2 = box.toPdf(annot.x + annot.w, annot.y + annot.h);
        page.drawLine({
          start: p1, end: p2,
          thickness: Math.max(1, annot.strokeWidth || 2),
          color: toPdfColor(annot.color || '#2563eb'),
          opacity,
        });
        break;
      }
      case 'strike': {
        const p1 = box.toPdf(annot.x, annot.y + annot.h / 2);
        const p2 = box.toPdf(annot.x + annot.w, annot.y + annot.h / 2);
        page.drawLine({
          start: p1, end: p2,
          thickness: Math.max(1, annot.strokeWidth || 2),
          color: toPdfColor(annot.color || '#ef4444'),
          opacity,
        });
        break;
      }
      case 'rect': {
        page.drawRectangle({
          x: box.originBL.x, y: box.originBL.y,
          width: box.w, height: box.h,
          rotate: degrees(-box.rot),
          color: annot.fillColor && annot.fillColor !== 'transparent' ? toPdfColor(annot.fillColor) : undefined,
          borderColor: annot.strokeColor && annot.strokeColor !== 'transparent' ? toPdfColor(annot.strokeColor) : undefined,
          borderWidth: annot.strokeWidth ?? 2,
          borderDashArray: annot.dash ? [5, 3] : undefined,
          opacity,
          borderOpacity: opacity,
        });
        break;
      }
      case 'ellipse': {
        page.drawEllipse({
          x: box.center.x, y: box.center.y,
          xScale: box.w / 2, yScale: box.h / 2,
          color: annot.fillColor && annot.fillColor !== 'transparent' ? toPdfColor(annot.fillColor) : undefined,
          borderColor: annot.strokeColor && annot.strokeColor !== 'transparent' ? toPdfColor(annot.strokeColor) : undefined,
          borderWidth: annot.strokeWidth ?? 2,
          opacity,
          borderOpacity: opacity,
        });
        break;
      }
      case 'line':
      case 'arrow': {
        const x1 = annot.x1 ?? annot.x;
        const y1 = annot.y1 ?? annot.y;
        const x2 = annot.x2 ?? (annot.x + annot.w);
        const y2 = annot.y2 ?? (annot.y + annot.h);
        const p1 = box.toPdf(x1, y1);
        const p2 = box.toPdf(x2, y2);
        const c = toPdfColor(annot.strokeColor || '#e1251b');
        const sw = annot.strokeWidth || 2.5;
        page.drawLine({
          start: p1, end: p2,
          thickness: sw, color: c, opacity,
          dashArray: annot.dash ? [6, 3] : undefined,
        });
        if (annot.type === 'arrow') {
          const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          const headLen = Math.max(10, sw * 4);
          const a1 = { x: p2.x - headLen * Math.cos(ang - Math.PI / 6), y: p2.y - headLen * Math.sin(ang - Math.PI / 6) };
          const a2 = { x: p2.x - headLen * Math.cos(ang + Math.PI / 6), y: p2.y - headLen * Math.sin(ang + Math.PI / 6) };
          page.drawLine({ start: p2, end: a1, thickness: sw, color: c, opacity });
          page.drawLine({ start: p2, end: a2, thickness: sw, color: c, opacity });
        }
        break;
      }
      case 'draw': {
        const pts = annot.points || [];
        if (pts.length < 2) break;
        const c = toPdfColor(annot.strokeColor || '#e1251b');
        const sw = annot.strokeWidth || 3;
        for (let i = 1; i < pts.length; i++) {
          const a = box.toPdf(pts[i - 1].x, pts[i - 1].y);
          const b = box.toPdf(pts[i].x, pts[i].y);
          page.drawLine({ start: a, end: b, thickness: sw, color: c, opacity });
        }
        break;
      }
      case 'text':
      case 'edit-text': {
        const isEdit = annot.type === 'edit-text';
        const bg = annot.bgColor || (isEdit ? '#ffffff' : 'transparent');
        const rawText = String(annot.text || '');
        const needsUnicodeCanvas = /[^\x09\x0A\x20-\xFF]/.test(rawText);
        const padX = isEdit ? (typeof annot.padX === 'number' ? annot.padX : 1.5) : 3;
        const padY = isEdit ? (typeof annot.padY === 'number' ? annot.padY : 1.0) : 3;
        const lineHeightMult = isEdit ? (annot.lineHeight || 1.15) : 1.25;

        // Full Unicode / Hindi Devanagari shaper via high-DPI Canvas (prevents '?' from pdf-lib WinAnsi limit!)
        if (needsUnicodeCanvas) {
          const scale = 2.5;
          const cw = Math.max(40, Math.round(box.w * scale));
          const ch = Math.max(20, Math.round(box.h * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (bg && bg !== 'transparent') {
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, cw, ch);
          }
          if (annot.borderColor && annot.borderColor !== 'transparent' && annot.borderWidth > 0) {
            ctx.strokeStyle = annot.borderColor;
            ctx.lineWidth = annot.borderWidth * scale;
            ctx.strokeRect(0, 0, cw, ch);
          }
          const fs = (annot.fontSize || 14) * scale;
          const lh = fs * (isEdit ? 1.18 : 1.32);
          ctx.font = `${annot.italic ? 'italic ' : ''}${annot.bold ? '700 ' : '400 '}${fs}px "Noto Sans Devanagari", "Nirmala UI", "Mangal", "Kohinoor Devanagari", "Segoe UI", sans-serif`;
          ctx.fillStyle = annot.color || '#111827';
          ctx.textBaseline = 'top';
          const pxPad = padX * scale;
          const pyPad = padY * scale;
          const maxW = Math.max(10, cw - pxPad * 2);
          const wrappedLines = [];
          for (const para of rawText.replace(/\r/g, '').split('\n')) {
            if (!para) { wrappedLines.push(''); continue; }
            if (isEdit && !rawText.includes('\n') && box.h < (annot.fontSize || 14) * 1.9) {
              wrappedLines.push(para);
              continue;
            }
            const words = para.split(/(\s+)/);
            let cur = '';
            for (const w of words) {
              const test = cur + w;
              if (cur && ctx.measureText(test).width > maxW) {
                wrappedLines.push(cur.trimEnd());
                cur = w.trimStart();
              } else {
                cur = test;
              }
            }
            if (cur) wrappedLines.push(cur);
          }
          wrappedLines.forEach((ln, idx) => {
            let tx = pxPad;
            if (annot.align === 'center') tx = Math.max(pxPad, (cw - ctx.measureText(ln).width) / 2);
            else if (annot.align === 'right') tx = Math.max(pxPad, cw - ctx.measureText(ln).width - pxPad);
            ctx.fillText(ln, tx, pyPad + idx * lh);
          });
          const pngBytes = dataUrlToUint8Array(canvas.toDataURL('image/png')).bytes;
          const img = await pdfDoc.embedPng(pngBytes);
          page.drawImage(img, {
            x: box.originBL.x, y: box.originBL.y,
            width: box.w, height: box.h,
            rotate: rotDeg,
            opacity,
          });
          break;
        }

        const font = await getFont(annot.fontFamily, annot.bold, annot.italic);
        const fontSize = annot.fontSize || 14;
        const singleLineEdit = isEdit && !rawText.includes('\n') && box.h < fontSize * 1.9;
        const lines = singleLineEdit ? [safeWinAnsi(rawText)] : wrapTextLines(rawText, font, fontSize, box.w - padX * 2);
        const lineHeight = fontSize * lineHeightMult;
        const txtColor = toPdfColor(annot.color || '#111827');

        // Auto-expand cover rectangle width for single-line edited text that grew longer
        let coverW = box.w;
        if (singleLineEdit && lines[0]) {
          const neededW = font.widthOfTextAtSize(lines[0], fontSize) + padX * 2;
          if (neededW > coverW) coverW = Math.min(box.visW - annot.x * box.visW, neededW);
        }

        if (bg && bg !== 'transparent') {
          page.drawRectangle({
            x: box.originBL.x, y: box.originBL.y,
            width: coverW, height: box.h,
            rotate: rotDeg,
            color: toPdfColor(bg),
            borderColor: annot.borderColor && annot.borderColor !== 'transparent' ? toPdfColor(annot.borderColor) : undefined,
            borderWidth: annot.borderWidth || 0,
            opacity,
          });
        } else if (annot.borderColor && annot.borderColor !== 'transparent' && annot.borderWidth > 0) {
          page.drawRectangle({
            x: box.originBL.x, y: box.originBL.y,
            width: coverW, height: box.h,
            rotate: rotDeg,
            borderColor: toPdfColor(annot.borderColor),
            borderWidth: annot.borderWidth,
            opacity,
          });
        }

        lines.forEach((line, idx) => {
          const lw = font.widthOfTextAtSize(line, fontSize);
          let localX = padX;
          if (annot.align === 'center') localX = Math.max(padX, (coverW - lw) / 2);
          else if (annot.align === 'right') localX = Math.max(padX, coverW - lw - padX);
          const localTop = padY + fontSize * (isEdit ? 0.85 : 0.9) + idx * lineHeight;
          const pt = box.toPdf(annot.x + localX / box.visW, annot.y + localTop / box.visH);
          page.drawText(line, {
            x: pt.x, y: pt.y,
            size: fontSize, font, color: txtColor,
            rotate: degrees(-box.rot - visualRot),
            opacity,
          });
        });
        break;
      }
      case 'image':
      case 'signature': {
        if (!annot.dataUrl) break;
        let img = imageCache.get(annot.dataUrl);
        if (!img) {
          img = await embedAnyImage(pdfDoc, annot.dataUrl);
          imageCache.set(annot.dataUrl, img);
        }
        page.drawImage(img, {
          x: box.originBL.x, y: box.originBL.y,
          width: box.w, height: box.h,
          rotate: rotDeg,
          opacity,
        });
        break;
      }
      case 'check': {
        const c = toPdfColor(annot.color || '#16a34a');
        const sw = Math.max(2, Math.min(box.w, box.h) * 0.14);
        const p1 = box.toPdf(annot.x + annot.w * 0.15, annot.y + annot.h * 0.55);
        const p2 = box.toPdf(annot.x + annot.w * 0.42, annot.y + annot.h * 0.82);
        const p3 = box.toPdf(annot.x + annot.w * 0.88, annot.y + annot.h * 0.2);
        page.drawLine({ start: p1, end: p2, thickness: sw, color: c, opacity });
        page.drawLine({ start: p2, end: p3, thickness: sw, color: c, opacity });
        break;
      }
      case 'cross': {
        const c = toPdfColor(annot.color || '#e1251b');
        const sw = Math.max(2, Math.min(box.w, box.h) * 0.14);
        page.drawLine({ start: box.toPdf(annot.x + annot.w * 0.2, annot.y + annot.h * 0.2), end: box.toPdf(annot.x + annot.w * 0.8, annot.y + annot.h * 0.8), thickness: sw, color: c, opacity });
        page.drawLine({ start: box.toPdf(annot.x + annot.w * 0.8, annot.y + annot.h * 0.2), end: box.toPdf(annot.x + annot.w * 0.2, annot.y + annot.h * 0.8), thickness: sw, color: c, opacity });
        break;
      }
      case 'dot': {
        page.drawEllipse({
          x: box.center.x, y: box.center.y,
          xScale: box.w * 0.35, yScale: box.h * 0.35,
          color: toPdfColor(annot.color || '#111827'), opacity,
        });
        break;
      }
      case 'stamp': {
        const color = toPdfColor(annot.color || '#16a34a');
        const fontB = await getFont('Helvetica', true, false);
        const fontR = await getFont('Helvetica', false, false);
        const label = safeWinAnsi((annot.text || 'APPROVED').toUpperCase());
        page.drawRectangle({
          x: box.originBL.x, y: box.originBL.y,
          width: box.w, height: box.h,
          rotate: rotDeg,
          borderColor: color, borderWidth: 3,
          color: rgb(1, 1, 1), opacity: opacity * 0.18,
          borderOpacity: opacity,
        });
        page.drawRectangle({
          x: box.originBL.x + (box.rot === 0 ? 3.5 : 0),
          y: box.originBL.y + (box.rot === 0 ? 3.5 : 0),
          width: Math.max(8, box.w - 7),
          height: Math.max(8, box.h - 7),
          rotate: rotDeg,
          borderColor: color, borderWidth: 1,
          borderOpacity: opacity * 0.85,
        });
        let fSize = Math.min(22, box.h * 0.44);
        while (fSize > 7 && fontB.widthOfTextAtSize(label, fSize) > box.w - 14) fSize -= 0.5;
        const tw = fontB.widthOfTextAtSize(label, fSize);
        const textPos = box.toPdf(
          annot.x + ((box.w - tw) / 2) / box.visW,
          annot.y + (box.h * (annot.meta ? 0.50 : 0.62)) / box.visH
        );
        page.drawText(label, { x: textPos.x, y: textPos.y, size: fSize, font: fontB, color, opacity, rotate: rotDeg });
        if (annot.meta) {
          const metaStr = safeWinAnsi(annot.meta);
          const ms = Math.max(6, Math.min(8.5, fSize * 0.46));
          const mw = fontR.widthOfTextAtSize(metaStr, ms);
          const metaPos = box.toPdf(
            annot.x + ((box.w - mw) / 2) / box.visW,
            annot.y + (box.h * 0.78) / box.visH
          );
          page.drawText(metaStr, { x: metaPos.x, y: metaPos.y, size: ms, font: fontR, color, opacity: opacity * 0.9, rotate: rotDeg });
        }
        break;
      }
      case 'redact': {
        if (opts.skipRedacts) break;
        page.drawRectangle({
          x: box.originBL.x, y: box.originBL.y,
          width: box.w, height: box.h,
          rotate: degrees(-box.rot),
          color: toPdfColor(annot.color || '#000000'),
          opacity: 1,
        });
        if (annot.text) {
          const fontB = await getFont('Courier', true, false);
          const txt = safeWinAnsi(annot.text);
          let fSize = Math.min(12, box.h * 0.55);
          while (fSize > 6 && fontB.widthOfTextAtSize(txt, fSize) > box.w - 6) fSize -= 0.5;
          const tw = fontB.widthOfTextAtSize(txt, fSize);
          const pos = box.toPdf(annot.x + ((box.w - tw) / 2) / box.visW, annot.y + (box.h * 0.65) / box.visH);
          page.drawText(txt, { x: pos.x, y: pos.y, size: fSize, font: fontB, color: toPdfColor(annot.textColor || '#ffffff'), rotate: degrees(-box.rot) });
        }
        break;
      }
      case 'note': {
        // Real PDF sticky note popup annotation
        const noteRef = pdfDoc.context.register(pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Text',
          Rect: [box.pdfMinX, box.pdfMinY, box.pdfMinX + 20, box.pdfMinY + 20],
          Contents: PDFString.of(safeWinAnsi(annot.text || '')),
          T: PDFString.of(safeWinAnsi(annot.author || 'User')),
          C: [1, 0.88, 0.25],
          Name: 'Comment',
        }));
        let annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
        if (!annots) {
          annots = pdfDoc.context.obj([]);
          page.node.set(PDFName.of('Annots'), annots);
        }
        annots.push(noteRef);
        break;
      }
      case 'link': {
        if (annot.url) {
          addPdfLinkAnnotation(pdfDoc, page, box, annot.url);
        }
        break;
      }
    }
  }

  /* ===================== Rasterize Page (for True Redaction or Compression) ===================== */
  async function rasterizePageToJpg(source, pageEntry, dpi = 160, jpegQuality = 0.85, burnRedacts = false) {
    const scale = dpi / 72;
    const canvas = document.createElement('canvas');
    let wPt = pageEntry.widthPt;
    let hPt = pageEntry.heightPt;
    if (pageEntry.blank) {
      canvas.width = Math.round(wPt * scale);
      canvas.height = Math.round(hPt * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      const pdfPage = await source.pdfJsDoc.getPage(pageEntry.sourcePageIndex + 1);
      const vp1 = pdfPage.getViewport({ scale: 1, rotation: pageEntry.rotation });
      wPt = vp1.width;
      hPt = vp1.height;
      const vp = pdfPage.getViewport({ scale, rotation: pageEntry.rotation });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }

    if (burnRedacts) {
      const ctx = canvas.getContext('2d');
      const redacts = (pageEntry.annotations || []).filter((a) => a.type === 'redact');
      for (const r of redacts) {
        const rx = r.x * canvas.width;
        const ry = r.y * canvas.height;
        const rw = r.w * canvas.width;
        const rh = r.h * canvas.height;
        ctx.fillStyle = r.color || '#000000';
        ctx.fillRect(rx, ry, rw, rh);
        if (r.text) {
          let fs = Math.min(28, rh * 0.5);
          ctx.font = `bold ${fs}px monospace`;
          while (fs > 8 && ctx.measureText(r.text).width > rw - 8) {
            fs -= 1;
            ctx.font = `bold ${fs}px monospace`;
          }
          ctx.fillStyle = r.textColor || '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(r.text, rx + rw / 2, ry + rh / 2);
        }
      }
    }

    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    return { bytes: dataUrlToUint8Array(dataUrl).bytes, wPt, hPt };
  }

  /* ===================== MASTER EXPORT PDF ===================== */
  async function exportPdf(options = {}) {
    const {
      pages = AcroState.state.pages,
      sources = AcroState.state.sources,
      effects = AcroState.state.effects,
      metadata = AcroState.state.metadata,
      formValues = AcroState.state.formValues,
      applyRedactions = true,
      flattenForms = AcroState.state.flattenFormsOnExport,
      compress = null, // { dpi: 150, quality: 0.75 }
      sanitizeMetadata = false,
      onProgress = null,
    } = options;

    const outDoc = await PDFDocument.create();
    const srcDocCache = new Map();
    const fontCache = new Map();
    const imageCache = new Map();

    // Load each needed source PDF with pdf-lib
    const getSrcDoc = async (sourceId) => {
      if (srcDocCache.has(sourceId)) return srcDocCache.get(sourceId);
      const src = sources.get(sourceId);
      if (!src) return null;
      const loadOpts = { ignoreEncryption: true };
      if (src.password) loadOpts.password = src.password;
      const doc = await PDFDocument.load(src.bytes, loadOpts);
      // Apply user's native AcroForm values before copying pages
      if (Object.keys(formValues || {}).length > 0) {
        try {
          const form = doc.getForm();
          for (const [fieldName, val] of Object.entries(formValues)) {
            try {
              const field = form.getField(fieldName);
              if (!field) continue;
              const ctor = field.constructor?.name || '';
              if (typeof field.setText === 'function') field.setText(safeWinAnsi(val));
              else if (typeof field.check === 'function' && !ctor.includes('Radio')) {
                if (val) field.check(); else field.uncheck();
              } else if (typeof field.select === 'function' && val) {
                field.select(String(val));
              }
            } catch {}
          }
          if (flattenForms) {
            try { form.flatten(); } catch {}
          }
        } catch {}
      }
      srcDocCache.set(sourceId, doc);
      return doc;
    };

    const total = pages.length;
    const wmSet = effects?.watermark?.enabled ? parsePageRanges(effects.watermark.range, total) : new Set();
    const hfSet = effects?.headerFooter?.enabled ? parsePageRanges(effects.headerFooter.range, total) : new Set();
    const bgSet = effects?.background?.enabled ? parsePageRanges(effects.background.range, total) : new Set();
    const helv = await outDoc.embedFont(StandardFonts.Helvetica);
    const helvB = await outDoc.embedFont(StandardFonts.HelveticaBold);
    fontCache.set(StandardFonts.Helvetica, helv);
    fontCache.set(StandardFonts.HelveticaBold, helvB);

    const todayStr = new Date().toLocaleDateString();

    for (let i = 0; i < total; i++) {
      if (onProgress) onProgress(`Building page ${i + 1} of ${total}...`, (i + 1) / total);
      const pe = pages[i];
      const hasRedacts = (pe.annotations || []).some((a) => a.type === 'redact');
      const shouldRasterize = !!compress || (applyRedactions && hasRedacts);

      let outPage;
      let rasterized = false;

      if (pe.blank) {
        outPage = outDoc.addPage([pe.widthPt || 595.28, pe.heightPt || 841.89]);
        if (pe.rotation) outPage.setRotation(degrees(pe.rotation));
      } else if (shouldRasterize) {
        const dpi = compress ? compress.dpi : 175;
        const qual = compress ? compress.quality : 0.9;
        const { bytes, wPt, hPt } = await rasterizePageToJpg(sources.get(pe.sourceId), pe, dpi, qual, applyRedactions && hasRedacts);
        const jpg = await outDoc.embedJpg(bytes);
        outPage = outDoc.addPage([wPt, hPt]);
        outPage.drawImage(jpg, { x: 0, y: 0, width: wPt, height: hPt });
        rasterized = true;
      } else {
        const srcDoc = await getSrcDoc(pe.sourceId);
        const [copied] = await outDoc.copyPages(srcDoc, [pe.sourcePageIndex]);
        copied.setRotation(degrees(pe.rotation || 0));
        outPage = outDoc.addPage(copied);
      }

      // Page background color (drawn under content if possible or translucent)
      if (bgSet.has(i) && effects.background.color) {
        const mb = outPage.getMediaBox();
        const op = effects.background.opacity ?? 1;
        outPage.drawRectangle({
          x: mb.x, y: mb.y, width: mb.width, height: mb.height,
          color: toPdfColor(effects.background.color),
          opacity: op < 1 ? op : 0.18,
          borderWidth: 0,
        });
      }

      // Watermark
      if (wmSet.has(i)) {
        const wm = effects.watermark;
        const box = visualToPdfRect(outPage, 0, 0, 1, 1);
        const rad = ((wm.angle ?? -38) * Math.PI) / 180;
        const opacity = wm.opacity ?? 0.22;

        if (wm.type === 'image' && wm.imageDataUrl) {
          let img = imageCache.get(wm.imageDataUrl);
          if (!img) { img = await embedAnyImage(outDoc, wm.imageDataUrl); imageCache.set(wm.imageDataUrl, img); }
          const scale = Math.min((box.visW * 0.5) / img.width, (box.visH * 0.5) / img.height);
          const iw = img.width * scale;
          const ih = img.height * scale;
          outPage.drawImage(img, {
            x: box.center.x - iw / 2, y: box.center.y - ih / 2,
            width: iw, height: ih, opacity, rotate: degrees(-(wm.angle || 0) - box.rot),
          });
        } else {
          const text = safeWinAnsi(wm.text || 'CONFIDENTIAL');
          const fSize = wm.fontSize || 54;
          const tw = helvB.widthOfTextAtSize(text, fSize);
          const col = toPdfColor(wm.color || '#e1251b');
          const drawOne = (cx, cy) => {
            const dx = (-tw / 2) * Math.cos(rad) + (fSize * 0.35) * Math.sin(rad);
            const dy = (-tw / 2) * Math.sin(rad) - (fSize * 0.35) * Math.cos(rad);
            outPage.drawText(text, {
              x: cx + dx, y: cy + dy,
              size: fSize, font: helvB, color: col, opacity,
              rotate: degrees(wm.angle ?? -38),
            });
          };
          if (wm.tile) {
            for (let gx = 0.2; gx <= 0.9; gx += 0.35) {
              for (let gy = 0.2; gy <= 0.9; gy += 0.32) {
                const pt = box.toPdf(gx, gy);
                drawOne(pt.x, pt.y);
              }
            }
          } else {
            drawOne(box.center.x, box.center.y);
          }
        }
      }

      // Embed real invisible searchable OCR text layer (PDF text rendering mode 3 Tr) for WinAnsi-compatible words
      if (pe.ocrWords && pe.ocrWords.length > 0) {
        const box = visualToPdfRect(outPage, 0, 0, 1, 1);
        outPage.pushOperators(pushGraphicsState(), PDFOperator.of('Tr', [PDFNumber.of(3)]));
        for (const w of pe.ocrWords) {
          const raw = (w.text || w.str || '').trim();
          if (!raw || !/[\x20-\xFF]/.test(raw) || /[^\x09\x0A\x20-\xFF]/.test(raw)) continue;
          const txt = safeWinAnsi(raw);
          if (!txt.trim()) continue;
          const fs = Math.max(4, Math.min(72, (w.h || 0.016) * box.visH * 0.85));
          const pt = box.toPdf(w.x, w.y + (w.h || 0.016) * 0.88);
          outPage.drawText(txt, {
            x: pt.x,
            y: pt.y,
            size: fs,
            font: helv,
            color: rgb(0, 0, 0),
            rotate: degrees(-box.rot),
          });
        }
        outPage.pushOperators(popGraphicsState());
      }

      // Draw all annotations on page
      for (const annot of pe.annotations || []) {
        await drawAnnotationOnPdfPage(outDoc, outPage, annot, fontCache, imageCache, {
          skipRedacts: rasterized && applyRedactions,
        });
      }

      // Headers, Footers & Bates
      if (hfSet.has(i)) {
        const hf = effects.headerFooter;
        const box = visualToPdfRect(outPage, 0, 0, 1, 1);
        const fs = hf.fontSize || 9;
        const m = hf.margin || 24;
        const col = toPdfColor(hf.color || '#334155');
        const ctx = {
          page: i + 1,
          total,
          date: todayStr,
          title: metadata.title || AcroState.state.fileName.replace(/\.pdf$/i, ''),
          bates: formatBates(hf.batesPrefix, hf.batesStart, hf.batesDigits, i),
        };
        const slots = [
          [hf.topLeft, 'left', 'top'],
          [hf.topCenter, 'center', 'top'],
          [hf.topRight, 'right', 'top'],
          [hf.bottomLeft, 'left', 'bottom'],
          [hf.bottomCenter, 'center', 'bottom'],
          [hf.bottomRight, 'right', 'bottom'],
        ];
        for (const [tmpl, align, vpos] of slots) {
          if (!tmpl) continue;
          const str = safeWinAnsi(formatTokenText(tmpl, ctx));
          if (!str) continue;
          const tw = helv.widthOfTextAtSize(str, fs);
          const vx = align === 'left' ? m : align === 'center' ? (box.visW - tw) / 2 : box.visW - m - tw;
          const vy = vpos === 'top' ? m + fs : box.visH - m;
          const pt = box.toPdf(vx / box.visW, vy / box.visH);
          outPage.drawText(str, { x: pt.x, y: pt.y, size: fs, font: helv, color: col, rotate: degrees(-box.rot) });
        }
      }

      // Crop Box
      if (pe.cropBox) {
        const cb = pe.cropBox;
        const cr = visualToPdfRect(outPage, cb.x, cb.y, cb.w, cb.h);
        outPage.setCropBox(cr.pdfMinX, cr.pdfMinY, cr.pdfMaxX - cr.pdfMinX, cr.pdfMaxY - cr.pdfMinY);
      }
    }

    // Metadata
    if (sanitizeMetadata) {
      outDoc.setTitle('');
      outDoc.setAuthor('');
      outDoc.setSubject('');
      outDoc.setKeywords([]);
      outDoc.setCreator('');
      outDoc.setProducer('');
    } else if (metadata) {
      if (metadata.title) outDoc.setTitle(safeWinAnsi(metadata.title));
      if (metadata.author) outDoc.setAuthor(safeWinAnsi(metadata.author));
      if (metadata.subject) outDoc.setSubject(safeWinAnsi(metadata.subject));
      if (metadata.keywords) {
        const kws = String(metadata.keywords).split(',').map((k) => k.trim()).filter(Boolean);
        outDoc.setKeywords(kws);
      }
      outDoc.setCreator(safeWinAnsi(metadata.creator || 'AcroStudio Pro'));
      outDoc.setProducer(safeWinAnsi(metadata.producer || 'AcroStudio Pro'));
    }

    // Compile user-created native AcroForm fields from Form Builder
    const customFields = AcroState.state.customFormFields || [];
    if (customFields.length > 0) {
      const form = outDoc.getForm();
      for (const cf of customFields) {
        const pIdx = pages.findIndex((p) => p.uid === cf.pageUid);
        if (pIdx < 0) continue;
        const page = outDoc.getPage(pIdx);
        const box = visualToPdfRect(page, cf.x, cf.y, cf.w, cf.h);
        const safeName = `${cf.fieldName}_${pIdx + 1}`;
        try {
          if (cf.type === 'checkbox') {
            const cb = form.createCheckBox(safeName);
            if (cf.defaultValue) cb.check();
            cb.addToPage(page, { x: box.pdfMinX, y: box.pdfMinY, width: box.w, height: box.h, borderWidth: 1, borderColor: rgb(0.25, 0.3, 0.4) });
          } else if (cf.type === 'dropdown') {
            const dd = form.createDropdown(safeName);
            dd.addOptions((cf.options && cf.options.length ? cf.options : ['Option 1', 'Option 2']).map(safeWinAnsi));
            dd.addToPage(page, { x: box.pdfMinX, y: box.pdfMinY, width: box.w, height: box.h, borderWidth: 1, borderColor: rgb(0.6, 0.65, 0.72), backgroundColor: rgb(0.97, 0.985, 1) });
          } else {
            const tf = form.createTextField(safeName);
            if (cf.type === 'textarea') tf.enableMultiline();
            if (cf.defaultValue) tf.setText(safeWinAnsi(cf.defaultValue));
            tf.addToPage(page, { x: box.pdfMinX, y: box.pdfMinY, width: box.w, height: box.h, borderWidth: 1, borderColor: rgb(0.6, 0.65, 0.72), backgroundColor: rgb(0.97, 0.985, 1) });
          }
        } catch {}
      }
      if (flattenForms) {
        try { form.flatten(); } catch {}
      }
    }

    // Compile custom PDF Bookmarks / Outlines tree
    const customBms = (AcroState.state.customBookmarks || []).filter((b) => b.pageIndex >= 0 && b.pageIndex < outDoc.getPageCount());
    if (customBms.length > 0) {
      try {
        const ctx = outDoc.context;
        const outlinesRef = ctx.nextRef();
        const itemRefs = customBms.map(() => ctx.nextRef());
        customBms.forEach((bm, i) => {
          const targetPage = outDoc.getPage(bm.pageIndex);
          const itemDict = ctx.obj({
            Title: PDFString.of(safeWinAnsi(bm.title)),
            Parent: outlinesRef,
            Dest: [targetPage.ref, PDFName.of('Fit')],
            ...(i > 0 ? { Prev: itemRefs[i - 1] } : {}),
            ...(i < customBms.length - 1 ? { Next: itemRefs[i + 1] } : {}),
          });
          ctx.assign(itemRefs[i], itemDict);
        });
        const outlinesDict = ctx.obj({
          Type: PDFName.of('Outlines'),
          First: itemRefs[0],
          Last: itemRefs[itemRefs.length - 1],
          Count: PDFNumber.of(customBms.length),
        });
        ctx.assign(outlinesRef, outlinesDict);
        outDoc.catalog.set(PDFName.of('Outlines'), outlinesRef);
      } catch {}
    }

    return await outDoc.save({ useObjectStreams: true });
  }

  /* ===================== Create PDF from Images ===================== */
  async function createPdfFromImages(imageItems, opts = {}) {
    const { pageSize = 'A4', orientation = 'portrait', margin = 24 } = opts;
    const sizes = { A4: [595.28, 841.89], Letter: [612, 792], Legal: [612, 1008] };
    const doc = await PDFDocument.create();
    doc.setCreator('AcroStudio Pro');

    for (const item of imageItems) {
      const img = await embedAnyImage(doc, item.dataUrl);
      let pw, ph;
      if (pageSize === 'fit') {
        pw = img.width + margin * 2;
        ph = img.height + margin * 2;
      } else {
        [pw, ph] = sizes[pageSize] || sizes.A4;
        if (orientation === 'landscape') [pw, ph] = [ph, pw];
      }
      const page = doc.addPage([pw, ph]);
      const maxW = Math.max(10, pw - margin * 2);
      const maxH = Math.max(10, ph - margin * 2);
      const scale = Math.min(maxW / img.width, maxH / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    }
    return await doc.save();
  }

  /* ===================== Merge Multiple PDFs / Images ===================== */
  async function mergeFilesToPdfBytes(items) {
    const out = await PDFDocument.create();
    out.setCreator('AcroStudio Pro');
    for (const item of items) {
      if (item.kind === 'image') {
        const img = await embedAnyImage(out, item.dataUrl);
        const pw = 595.28, ph = 841.89, m = 28;
        const page = out.addPage([pw, ph]);
        const s = Math.min((pw - m * 2) / img.width, (ph - m * 2) / img.height);
        const dw = img.width * s, dh = img.height * s;
        page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
      } else {
        const doc = await PDFDocument.load(item.bytes, { ignoreEncryption: true, password: item.password || undefined });
        const copied = await out.copyPages(doc, doc.getPageIndices());
        copied.forEach((p) => out.addPage(p));
      }
    }
    return await out.save();
  }

  /* ===================== Export Pages as Images (PNG/JPG/WebP/ZIP) ===================== */
  async function exportPagesAsImages(pages, sources, opts = {}) {
    const { format = 'png', dpi = 150, quality = 0.92, pageIndices = null } = opts;
    const indices = pageIndices && pageIndices.length ? pageIndices : pages.map((_, i) => i);
    const scale = dpi / 72;
    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const ext = format === 'jpg' ? 'jpg' : format === 'webp' ? 'webp' : 'png';
    const baseName = AcroState.state.fileName.replace(/\.pdf$/i, '') || 'document';

    if (indices.length === 1) {
      const idx = indices[0];
      const canvas = document.createElement('canvas');
      await renderPageWithOverlayToCanvas(sources.get(pages[idx].sourceId), pages[idx], scale, canvas);
      const blob = await new Promise((r) => canvas.toBlob(r, mime, quality));
      downloadBlob(blob, `${baseName}_page_${idx + 1}.${ext}`);
      return;
    }

    const zip = new global.JSZip();
    for (const idx of indices) {
      const canvas = document.createElement('canvas');
      await renderPageWithOverlayToCanvas(sources.get(pages[idx].sourceId), pages[idx], scale, canvas);
      const dataUrl = canvas.toDataURL(mime, quality);
      zip.file(`${baseName}_page_${String(idx + 1).padStart(3, '0')}.${ext}`, dataUrl.split(',')[1], { base64: true });
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(zipBlob, `${baseName}_images.zip`);
  }

  async function renderPageWithOverlayToCanvas(source, pageEntry, scale, canvas) {
    const wPt = pageEntry.widthPt || 595.28;
    const hPt = pageEntry.heightPt || 841.89;
    if (pageEntry.blank) {
      canvas.width = Math.round(wPt * scale);
      canvas.height = Math.round(hPt * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      const pdfPage = await source.pdfJsDoc.getPage(pageEntry.sourcePageIndex + 1);
      const vp = pdfPage.getViewport({ scale, rotation: pageEntry.rotation });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
    }
    // Paint visual annotations onto canvas too (for faithful PNG/JPG exports!)
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    for (const a of pageEntry.annotations || []) {
      ctx.save();
      ctx.globalAlpha = a.opacity ?? 1;
      if (a.type === 'highlight') {
        ctx.fillStyle = a.color || '#fde047';
        ctx.globalAlpha = a.opacity ?? 0.36;
        ctx.fillRect(a.x * W, a.y * H, a.w * W, a.h * H);
      } else if (a.type === 'redact') {
        ctx.globalAlpha = 1;
        ctx.fillStyle = a.color || '#000000';
        ctx.fillRect(a.x * W, a.y * H, a.w * W, a.h * H);
        if (a.text) {
          ctx.fillStyle = a.textColor || '#ffffff';
          ctx.font = `bold ${Math.max(10, a.h * H * 0.45)}px monospace`;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(a.text, (a.x + a.w / 2) * W, (a.y + a.h / 2) * H);
        }
      } else if (a.type === 'rect') {
        if (a.fillColor && a.fillColor !== 'transparent') { ctx.fillStyle = a.fillColor; ctx.fillRect(a.x * W, a.y * H, a.w * W, a.h * H); }
        if (a.strokeColor && a.strokeColor !== 'transparent') { ctx.strokeStyle = a.strokeColor; ctx.lineWidth = (a.strokeWidth || 2) * scale; ctx.strokeRect(a.x * W, a.y * H, a.w * W, a.h * H); }
      } else if (a.type === 'draw' && (a.points || []).length > 1) {
        ctx.strokeStyle = a.strokeColor || '#e1251b';
        ctx.lineWidth = (a.strokeWidth || 3) * scale;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(a.points[0].x * W, a.points[0].y * H);
        for (let i = 1; i < a.points.length; i++) ctx.lineTo(a.points[i].x * W, a.points[i].y * H);
        ctx.stroke();
      } else if ((a.type === 'text' || a.type === 'edit-text') && a.text) {
        const isEdit = a.type === 'edit-text';
        const bg = a.bgColor || (isEdit ? '#ffffff' : 'transparent');
        const pxPad = (isEdit ? (typeof a.padX === 'number' ? a.padX : 1.5) : 3) * scale;
        const pyPad = (isEdit ? (typeof a.padY === 'number' ? a.padY : 1.0) : 3) * scale;
        const fs = (a.fontSize || 14) * scale;
        const lh = fs * (isEdit ? (a.lineHeight || 1.15) : 1.25);
        const fontStack = a.fontFamily === 'Times Roman' ? '"Times New Roman", Times, serif'
          : a.fontFamily === 'Courier' ? '"Courier New", Courier, monospace'
          : 'Helvetica, Arial, "Noto Sans Devanagari", "Nirmala UI", sans-serif';
        ctx.font = `${a.italic ? 'italic ' : ''}${a.bold ? '700 ' : '400 '}${fs}px ${fontStack}`;
        const lines = String(a.text).split('\n');
        let bw = a.w * W;
        if (isEdit && lines.length === 1) {
          bw = Math.max(bw, ctx.measureText(lines[0]).width + pxPad * 2);
        }
        if (bg !== 'transparent') { ctx.fillStyle = bg; ctx.fillRect(a.x * W, a.y * H, bw, a.h * H); }
        ctx.fillStyle = a.color || '#111827';
        ctx.textBaseline = 'top';
        lines.forEach((ln, idx) => {
          let tx = a.x * W + pxPad;
          if (a.align === 'center') tx = a.x * W + Math.max(pxPad, (bw - ctx.measureText(ln).width) / 2);
          else if (a.align === 'right') tx = a.x * W + Math.max(pxPad, bw - ctx.measureText(ln).width - pxPad);
          ctx.fillText(ln, tx, a.y * H + pyPad + idx * lh);
        });
      } else if ((a.type === 'image' || a.type === 'signature') && a.dataUrl) {
        await new Promise((res) => {
          const im = new Image();
          im.onload = () => { ctx.drawImage(im, a.x * W, a.y * H, a.w * W, a.h * H); res(); };
          im.onerror = res;
          im.src = a.dataUrl;
        });
      }
      ctx.restore();
    }
  }

  /* ===================== Extract Full Text / Markdown ===================== */
  async function extractFullText(pages, sources, asMarkdown = false) {
    const chunks = [];
    for (let i = 0; i < pages.length; i++) {
      const pe = pages[i];
      if (pe.blank) continue;
      const src = sources.get(pe.sourceId);
      const page = await src.pdfJsDoc.getPage(pe.sourcePageIndex + 1);
      const content = await page.getTextContent();
      const lines = [];
      let lastY = null;
      let cur = '';
      for (const item of content.items) {
        const y = Math.round(item.transform[5]);
        if (lastY !== null && Math.abs(y - lastY) > 6) {
          lines.push(cur.trim());
          cur = '';
        }
        cur += (cur && !cur.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '') + item.str;
        lastY = y;
      }
      if (cur.trim()) lines.push(cur.trim());
      if (asMarkdown) chunks.push(`## Page ${i + 1}\n\n${lines.join('\n')}\n`);
      else chunks.push(`--- Page ${i + 1} ---\n${lines.join('\n')}\n`);
    }
    return chunks.join('\n');
  }

  /* Helper: returns native PDF text runs, automatically falling back to / augmenting with OCR words */
  async function getPageTextRunsWithOcr(pageEntry, source) {
    if (pageEntry.ocrWords && pageEntry.ocrWords.length > 0) {
      return { runs: pageEntry.ocrWords, widthPt: pageEntry.widthPt, heightPt: pageEntry.heightPt, fromOcr: true };
    }
    if (pageEntry.blank || !source) {
      return { runs: [], widthPt: pageEntry.widthPt, heightPt: pageEntry.heightPt, fromOcr: false };
    }
    return await extractPageTextRuns(source.pdfJsDoc, pageEntry.sourcePageIndex, pageEntry.rotation);
  }

  /* ===================== Sejda-Style Utilities: Grayscale, Resize Pages, N-Up ===================== */
  async function convertPdfToGrayscaleBytes(pages, sources, dpi = 150, quality = 0.85) {
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');
    const scale = dpi / 72;
    for (const pe of pages) {
      const canvas = document.createElement('canvas');
      let wPt = pe.widthPt || 595.28, hPt = pe.heightPt || 841.89;
      if (pe.blank) {
        canvas.width = Math.round(wPt * scale); canvas.height = Math.round(hPt * scale);
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      } else {
        const pdfPage = await sources.get(pe.sourceId).pdfJsDoc.getPage(pe.sourcePageIndex + 1);
        const vp1 = pdfPage.getViewport({ scale: 1, rotation: pe.rotation });
        wPt = vp1.width; hPt = vp1.height;
        const vp = pdfPage.getViewport({ scale, rotation: pe.rotation });
        canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pdfPage.render({ canvasContext: ctx, viewport: vp }).promise;
      }
      const ctx = canvas.getContext('2d');
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const gray = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        d[i] = d[i + 1] = d[i + 2] = gray;
      }
      ctx.putImageData(imgData, 0, 0);
      const bytes = dataUrlToUint8Array(canvas.toDataURL('image/jpeg', quality)).bytes;
      const jpg = await outDoc.embedJpg(bytes);
      const p = outDoc.addPage([wPt, hPt]);
      p.drawImage(jpg, { x: 0, y: 0, width: wPt, height: hPt });
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  async function resizePdfPagesBytes(basePdfBytes, targetSize = 'A4', orientation = 'portrait') {
    const sizes = { A4: [595.28, 841.89], Letter: [612, 792], Legal: [612, 1008], A3: [841.89, 1190.55] };
    let [tw, th] = sizes[targetSize] || sizes.A4;
    if (orientation === 'landscape') [tw, th] = [th, tw];
    const srcDoc = await PDFDocument.load(basePdfBytes, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');
    const embedded = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());
    for (const ep of embedded) {
      const page = outDoc.addPage([tw, th]);
      const sc = Math.min(tw / ep.width, th / ep.height);
      const dw = ep.width * sc, dh = ep.height * sc;
      page.drawPage(ep, { x: (tw - dw) / 2, y: (th - dh) / 2, width: dw, height: dh });
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  async function createNUpPdfBytes(basePdfBytes, perSheet = 2, targetSize = 'A4') {
    const sizes = { A4: [595.28, 841.89], Letter: [612, 792] };
    let [sw, sh] = sizes[targetSize] || sizes.A4;
    const cols = perSheet === 4 ? 2 : 2;
    const rows = perSheet === 4 ? 2 : 1;
    if (perSheet === 2) [sw, sh] = [sh, sw]; // landscape for 2-up!

    const srcDoc = await PDFDocument.load(basePdfBytes, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');
    const embedded = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());

    const pad = 16;
    const cellW = (sw - pad * (cols + 1)) / cols;
    const cellH = (sh - pad * (rows + 1)) / rows;

    for (let i = 0; i < embedded.length; i += perSheet) {
      const sheet = outDoc.addPage([sw, sh]);
      for (let slot = 0; slot < perSheet && i + slot < embedded.length; slot++) {
        const ep = embedded[i + slot];
        const c = slot % cols;
        const r = Math.floor(slot / cols);
        const cx = pad + c * (cellW + pad);
        const cy = sh - pad - (r + 1) * cellH - r * pad;
        const sc = Math.min(cellW / ep.width, cellH / ep.height);
        const dw = ep.width * sc, dh = ep.height * sc;
        const dx = cx + (cellW - dw) / 2;
        const dy = cy + (cellH - dh) / 2;
        sheet.drawRectangle({ x: dx, y: dy, width: dw, height: dh, borderColor: rgb(0.82, 0.84, 0.88), borderWidth: 0.6 });
        sheet.drawPage(ep, { x: dx, y: dy, width: dw, height: dh });
      }
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  /* ===================== Sejda-Style: Split Half (2-up scan cutter) & Alternate/Mix ===================== */
  async function splitPagesInHalfBytes(basePdfBytes, axis = 'vertical') {
    const srcDoc = await PDFDocument.load(basePdfBytes, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');
    const embedded = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());

    for (const ep of embedded) {
      const w = ep.width, h = ep.height;
      if (axis === 'horizontal') {
        const halfH = h / 2;
        const pTop = outDoc.addPage([w, halfH]);
        pTop.drawPage(ep, { x: 0, y: -halfH, width: w, height: h });
        const pBot = outDoc.addPage([w, halfH]);
        pBot.drawPage(ep, { x: 0, y: 0, width: w, height: h });
      } else {
        const halfW = w / 2;
        const pLeft = outDoc.addPage([halfW, h]);
        pLeft.drawPage(ep, { x: 0, y: 0, width: w, height: h });
        const pRight = outDoc.addPage([halfW, h]);
        pRight.drawPage(ep, { x: -halfW, y: 0, width: w, height: h });
      }
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  async function alternateMixPdfsBytes(bytesA, bytesB, reverseB = true) {
    const docA = await PDFDocument.load(bytesA, { ignoreEncryption: true });
    const docB = await PDFDocument.load(bytesB, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');

    const idxA = docA.getPageIndices();
    const idxB = docB.getPageIndices();
    if (reverseB) idxB.reverse();

    const maxLen = Math.max(idxA.length, idxB.length);
    for (let i = 0; i < maxLen; i++) {
      if (i < idxA.length) {
        const [pA] = await outDoc.copyPages(docA, [idxA[i]]);
        outDoc.addPage(pA);
      }
      if (i < idxB.length) {
        const [pB] = await outDoc.copyPages(docB, [idxB[i]]);
        outDoc.addPage(pB);
      }
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  /* ===================== Sejda-Style: Flip / Mirror PDF & Full Flatten ===================== */
  async function flipPdfPagesBytes(pages, sources, axis = 'horizontal', dpi = 160) {
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro');
    const scale = dpi / 72;
    for (const pe of pages) {
      const srcCanvas = document.createElement('canvas');
      await renderPageWithOverlayToCanvas(sources.get(pe.sourceId), pe, scale, srcCanvas);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = srcCanvas.width; outCanvas.height = srcCanvas.height;
      const ctx = outCanvas.getContext('2d');
      ctx.save();
      if (axis === 'vertical') { ctx.translate(0, outCanvas.height); ctx.scale(1, -1); }
      else { ctx.translate(outCanvas.width, 0); ctx.scale(-1, 1); }
      ctx.drawImage(srcCanvas, 0, 0);
      ctx.restore();
      const bytes = dataUrlToUint8Array(outCanvas.toDataURL('image/jpeg', 0.9)).bytes;
      const jpg = await outDoc.embedJpg(bytes);
      const wPt = pe.widthPt || 595.28, hPt = pe.heightPt || 841.89;
      const p = outDoc.addPage([wPt, hPt]);
      p.drawImage(jpg, { x: 0, y: 0, width: wPt, height: hPt });
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  async function flattenAllToPdfBytes(pages, sources, dpi = 160) {
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro (Flattened)');
    const scale = dpi / 72;
    for (const pe of pages) {
      const c = document.createElement('canvas');
      await renderPageWithOverlayToCanvas(sources.get(pe.sourceId), pe, scale, c);
      const bytes = dataUrlToUint8Array(c.toDataURL('image/jpeg', 0.9)).bytes;
      const jpg = await outDoc.embedJpg(bytes);
      const wPt = pe.widthPt || 595.28, hPt = pe.heightPt || 841.89;
      const p = outDoc.addPage([wPt, hPt]);
      p.drawImage(jpg, { x: 0, y: 0, width: wPt, height: hPt });
    }
    return await outDoc.save({ useObjectStreams: true });
  }

  global.PdfEngine = {
    formatBytes,
    hexToRgb01,
    parsePageRanges,
    downloadBlob,
    loadPdfJsDocument,
    readPdfMetadata,
    readPdfOutline,
    extractPageTextRuns,
    getPageTextRunsWithOcr,
    sampleRunColors,
    renderPageOffscreenCanvas,
    extractPageFormFields,
    renderPageToCanvas,
    createBlankPdfBytes,
    createSamplePdfBytes,
    exportPdf,
    createPdfFromImages,
    mergeFilesToPdfBytes,
    exportPagesAsImages,
    extractFullText,
    convertPdfToGrayscaleBytes,
    resizePdfPagesBytes,
    createNUpPdfBytes,
    splitPagesInHalfBytes,
    alternateMixPdfsBytes,
    flipPdfPagesBytes,
    flattenAllToPdfBytes,
  };
})(window);
