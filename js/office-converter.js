/* AcroStudio Pro — Offline Office Converter Hub (Word ↔ PDF, Excel ↔ PDF, Excel → Word, PDF → Excel) */
(function (global) {
  'use strict';

  const { PDFDocument } = global.PDFLib;

  /* ===================== XML Helpers for Standards-Compliant .docx ===================== */
  function xmlEsc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
      // Strip invalid XML 1.0 control chars
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  }

  function docxParagraphXml(text, opts = {}) {
    const { bold = false, italic = false, sizeHalfPt = 22, color = '111827', spaceAfter = 120, spaceBefore = 0, heading = null } = opts;
    const pStyle = heading ? `<w:pStyle w:val="${heading}"/>` : '';
    const rPr = `<w:rPr>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/></w:rPr>`;
    return `<w:p><w:pPr>${pStyle}<w:spacing w:before="${spaceBefore}" w:after="${spaceAfter}"/></w:pPr><w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r></w:p>`;
  }

  function docxPageBreakXml() {
    return `<w:p><w:r><w:br w:type="page"/></w:r></w:p>`;
  }

  function docxTableXml(rows) {
    if (!rows || !rows.length) return '';
    const maxCols = Math.max(1, ...rows.map((r) => (r || []).length));
    const tblW = 9360; // ~6.5in in twips
    const colW = Math.floor(tblW / maxCols);
    const gridCols = Array.from({ length: maxCols }, () => `<w:gridCol w:w="${colW}"/>`).join('');

    const trXml = rows.map((row, rIdx) => {
      const isHeader = rIdx === 0;
      const cells = Array.from({ length: maxCols }, (_, cIdx) => {
        const val = row?.[cIdx] ?? '';
        const fill = isHeader ? '1E293B' : rIdx % 2 === 1 ? 'F8FAFC' : 'FFFFFF';
        const col = isHeader ? 'FFFFFF' : '0F172A';
        return `<w:tc>
          <w:tcPr>
            <w:tcW w:w="${colW}" w:type="dxa"/>
            <w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>
            <w:tcMar>
              <w:top w:w="70" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/>
              <w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/>
            </w:tcMar>
          </w:tcPr>
          <w:p>
            <w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>
            <w:r>
              <w:rPr>${isHeader ? '<w:b/>' : ''}<w:color w:val="${col}"/><w:sz w:val="${isHeader ? 18 : 17}"/><w:szCs w:val="${isHeader ? 18 : 17}"/></w:rPr>
              <w:t xml:space="preserve">${xmlEsc(String(val))}</w:t>
            </w:r>
          </w:p>
        </w:tc>`;
      }).join('');
      return `<w:tr>${cells}</w:tr>`;
    }).join('');

    return `<w:tbl>
      <w:tblPr>
        <w:tblW w:w="${tblW}" w:type="dxa"/>
        <w:tblBorders>
          <w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>
          <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
          <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        </w:tblBorders>
      </w:tblPr>
      <w:tblGrid>${gridCols}</w:tblGrid>
      ${trXml}
    </w:tbl>`;
  }

  async function buildDocxBlob(bodyXml, opts = {}) {
    const { title = 'Document', landscape = false } = opts;
    const pgSz = landscape
      ? `<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>`
      : `<w:pgSz w:w="11906" w:h="16838"/>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

    const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Nirmala UI"/><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:color w:val="0F172A"/><w:sz w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:basedOn w:val="Normal"/>
    <w:rPr><w:b/><w:color w:val="E1251B"/><w:sz w:val="26"/></w:rPr>
  </w:style>
</w:styles>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyXml}
    <w:sectPr>
      ${pgSz}
      <w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

    const zip = new global.JSZip();
    zip.file('[Content_Types].xml', contentTypes);
    zip.file('_rels/.rels', rels);
    zip.file('word/_rels/document.xml.rels', docRels);
    zip.file('word/styles.xml', styles);
    zip.file('word/document.xml', documentXml);
    return await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  /* ===================== Canvas Multi-Page Document Builder (Full Unicode / Hindi Support!) ===================== */
  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').split(/(\s+)/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const test = cur + w;
      if (cur && ctx.measureText(test).width > maxWidth) {
        lines.push(cur.trimEnd());
        cur = w.trimStart();
      } else {
        cur = test;
      }
    }
    if (cur.length) lines.push(cur.trimEnd());
    return lines.length ? lines : [''];
  }

  async function canvasesToPdfBytes(canvases, widthPt, heightPt, title = 'Converted Document') {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setCreator('AcroStudio Pro');
    doc.setProducer('AcroStudio Pro Office Converter');

    for (const c of canvases) {
      const dataUrl = c.toDataURL('image/jpeg', 0.92);
      const bin = atob(dataUrl.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const img = await doc.embedJpg(bytes);
      const page = doc.addPage([widthPt, heightPt]);
      page.drawImage(img, { x: 0, y: 0, width: widthPt, height: heightPt });
    }
    return await doc.save();
  }

  function makePageCanvas(pwPx, phPx) {
    const c = document.createElement('canvas');
    c.width = pwPx; c.height = phPx;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, pwPx, phPx);
    return { canvas: c, ctx };
  }

  function drawTableOnPages(pages, stateObj, rows, cfg) {
    const { pwPx, phPx, margin, fontScale, maxRowsPerSheet = 2000 } = cfg;
    const usableW = pwPx - margin * 2;
    const maxY = phPx - margin - 24 * fontScale;
    const limited = rows.slice(0, maxRowsPerSheet);
    if (!limited.length) return;

    const colCount = Math.max(1, ...limited.map((r) => (r || []).length));
    // Measure smart column weights
    const weights = new Array(colCount).fill(6);
    const sample = limited.slice(0, 60);
    for (const r of sample) {
      for (let c = 0; c < colCount; c++) {
        const len = String(r?.[c] ?? '').length;
        weights[c] = Math.max(weights[c], Math.min(36, len + 2));
      }
    }
    const wSum = weights.reduce((a, b) => a + b, 0) || colCount;
    const colWidths = weights.map((w) => (w / wSum) * usableW);

    const fontSize = Math.max(9, Math.min(18, (colCount > 10 ? 9.5 : colCount > 6 ? 11 : 12.5) * fontScale));
    const padX = 8 * fontScale;
    const padY = 6 * fontScale;
    const lineH = fontSize * 1.3;

    const drawRow = (row, isHeader) => {
      const ctx = stateObj.ctx;
      ctx.font = `${isHeader ? '700' : '400'} ${fontSize}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      const wrapped = colWidths.map((cw, cIdx) => wrapCanvasText(ctx, String(row?.[cIdx] ?? ''), Math.max(16, cw - padX * 2)));
      const maxLines = Math.max(1, ...wrapped.map((ls) => Math.min(6, ls.length)));
      const rowH = maxLines * lineH + padY * 2;

      if (stateObj.y + rowH > maxY && stateObj.y > margin + rowH) {
        const next = makePageCanvas(pwPx, phPx);
        pages.push(next.canvas);
        stateObj.ctx = next.ctx;
        stateObj.y = margin;
        if (!isHeader && limited[0]) drawRow(limited[0], true); // repeat header on new page!
      }

      const cctx = stateObj.ctx;
      cctx.font = `${isHeader ? '700' : '400'} ${fontSize}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      cctx.fillStyle = isHeader ? '#1e293b' : (stateObj.rowAlt++ % 2 === 1 ? '#f8fafc' : '#ffffff');
      cctx.fillRect(margin, stateObj.y, usableW, rowH);

      let cx = margin;
      for (let c = 0; c < colCount; c++) {
        cctx.strokeStyle = '#cbd5e1';
        cctx.lineWidth = Math.max(1, fontScale * 0.7);
        cctx.strokeRect(cx, stateObj.y, colWidths[c], rowH);
        cctx.fillStyle = isHeader ? '#ffffff' : '#0f172a';
        cctx.textBaseline = 'top';
        const lines = wrapped[c].slice(0, 6);
        lines.forEach((ln, li) => {
          cctx.fillText(ln, cx + padX, stateObj.y + padY + li * lineH, Math.max(8, colWidths[c] - padX * 2));
        });
        cx += colWidths[c];
      }
      stateObj.y += rowH;
    };

    stateObj.rowAlt = 0;
    limited.forEach((row, rIdx) => drawRow(row, rIdx === 0));
    stateObj.y += 16 * fontScale;
  }

  /* ===================== 1. WORD (.docx) → PDF ===================== */
  async function convertWordToPdfBytes(arrayBuffer, fileName = 'Document.docx') {
    await global.AcroLoader?.ensureMammoth();
    if (!global.mammoth) throw new Error('Mammoth Word library failed to load.');
    const res = await global.mammoth.convertToHtml({ arrayBuffer });
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<body>${res.value}</body>`, 'text/html');

    const widthPt = 595.28, heightPt = 841.89; // A4
    const dpiScale = 2.0;
    const pwPx = Math.round(widthPt * dpiScale);
    const phPx = Math.round(heightPt * dpiScale);
    const margin = Math.round(50 * dpiScale);
    const usableW = pwPx - margin * 2;
    const maxY = phPx - margin - 24 * dpiScale;

    const pages = [];
    const first = makePageCanvas(pwPx, phPx);
    pages.push(first.canvas);
    const stateObj = { ctx: first.ctx, y: margin, rowAlt: 0 };

    const newPage = () => {
      const n = makePageCanvas(pwPx, phPx);
      pages.push(n.canvas);
      stateObj.ctx = n.ctx;
      stateObj.y = margin;
    };

    const drawTextBlock = (text, fontSizePt, bold = false, italic = false, color = '#0f172a', extraGapPt = 8, indentPt = 0) => {
      const t = String(text || '').trim();
      if (!t) return;
      const fs = fontSizePt * dpiScale;
      const lineH = fs * 1.38;
      const indent = indentPt * dpiScale;
      stateObj.ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fs}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      const lines = wrapCanvasText(stateObj.ctx, t, usableW - indent);
      for (const ln of lines) {
        if (stateObj.y + lineH > maxY) newPage();
        stateObj.ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fs}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
        stateObj.ctx.fillStyle = color;
        stateObj.ctx.textBaseline = 'top';
        stateObj.ctx.fillText(ln, margin + indent, stateObj.y);
        stateObj.y += lineH;
      }
      stateObj.y += extraGapPt * dpiScale;
    };

    const walk = async (node) => {
      if (!node) return;
      for (const child of [...node.childNodes]) {
        if (child.nodeType === 3) {
          if (child.textContent.trim()) drawTextBlock(child.textContent, 11);
          continue;
        }
        if (child.nodeType !== 1) continue;
        const tag = child.tagName.toLowerCase();
        if (tag === 'h1') drawTextBlock(child.textContent, 20, true, false, '#0f172a', 10);
        else if (tag === 'h2') drawTextBlock(child.textContent, 15.5, true, false, '#b91c1c', 8);
        else if (tag === 'h3' || tag === 'h4') drawTextBlock(child.textContent, 13, true, false, '#1e293b', 6);
        else if (tag === 'p') {
          const imgs = child.querySelectorAll('img');
          if (imgs.length) {
            for (const im of imgs) await drawImageBlock(im.getAttribute('src'));
          }
          if (child.textContent.trim()) {
            const hasStrong = child.children.length === 1 && child.children[0].tagName === 'STRONG';
            drawTextBlock(child.textContent, 11, hasStrong, false, '#1e293b', 7);
          }
        } else if (tag === 'ul' || tag === 'ol') {
          let num = 1;
          for (const li of child.querySelectorAll(':scope > li')) {
            const prefix = tag === 'ol' ? `${num++}. ` : '• ';
            drawTextBlock(prefix + li.textContent.trim(), 11, false, false, '#1e293b', 4, 14);
          }
          stateObj.y += 4 * dpiScale;
        } else if (tag === 'table') {
          const rows = [...child.querySelectorAll('tr')].map((tr) =>
            [...tr.querySelectorAll('th,td')].map((cell) => cell.textContent.trim())
          );
          if (rows.length) {
            drawTableOnPages(pages, stateObj, rows, { pwPx, phPx, margin, fontScale: dpiScale * 0.78 });
          }
        } else if (tag === 'img') {
          await drawImageBlock(child.getAttribute('src'));
        } else {
          await walk(child);
        }
      }
    };

    const drawImageBlock = async (src) => {
      if (!src) return;
      await new Promise((resolve) => {
        const im = new Image();
        im.onload = () => {
          const maxImgW = usableW * 0.9;
          const maxImgH = (phPx - margin * 2) * 0.45;
          const sc = Math.min(1, maxImgW / im.width, maxImgH / im.height);
          const dw = im.width * sc, dh = im.height * sc;
          if (stateObj.y + dh > maxY) newPage();
          stateObj.ctx.drawImage(im, margin, stateObj.y, dw, dh);
          stateObj.y += dh + 10 * dpiScale;
          resolve();
        };
        im.onerror = resolve;
        im.src = src;
      });
    };

    await walk(doc.body);

    // Subtle page footer numbers
    pages.forEach((c, idx) => {
      const fctx = c.getContext('2d');
      fctx.font = `${9 * dpiScale}px "Segoe UI", Arial, sans-serif`;
      fctx.fillStyle = '#64748b';
      fctx.textAlign = 'center';
      fctx.fillText(`${fileName.replace(/\.docx?$/i, '')}  •  Page ${idx + 1} of ${pages.length}`, pwPx / 2, phPx - margin * 0.55);
    });

    return await canvasesToPdfBytes(pages, widthPt, heightPt, fileName.replace(/\.docx?$/i, ''));
  }

  /* ===================== 2. EXCEL (.xlsx/.xls/.csv) → PDF ===================== */
  async function readExcelWorkbook(arrayBuffer) {
    await global.AcroLoader?.ensureXlsx();
    if (!global.XLSX) throw new Error('SheetJS Excel library failed to load.');
    return global.XLSX.read(arrayBuffer, { type: 'array' });
  }

  async function convertExcelToPdfBytes(arrayBuffer, fileName = 'Spreadsheet.xlsx', opts = {}) {
    const { sheetName = '__ALL__', orientation = 'landscape', maxRowsPerSheet = 1000 } = opts;
    const wb = await readExcelWorkbook(arrayBuffer);
    const names = sheetName === '__ALL__' ? wb.SheetNames : [sheetName].filter((n) => wb.SheetNames.includes(n));
    if (!names.length) throw new Error('No worksheets found.');

    const widthPt = orientation === 'landscape' ? 841.89 : 595.28;
    const heightPt = orientation === 'landscape' ? 595.28 : 841.89;
    const dpiScale = 1.75;
    const pwPx = Math.round(widthPt * dpiScale);
    const phPx = Math.round(heightPt * dpiScale);
    const margin = Math.round(32 * dpiScale);

    const pages = [];
    for (let sIdx = 0; sIdx < names.length; sIdx++) {
      const sName = names[sIdx];
      const ws = wb.Sheets[sName];
      const rows = global.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
      const nonEmpty = rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));

      const pg = makePageCanvas(pwPx, phPx);
      pages.push(pg.canvas);
      const stateObj = { ctx: pg.ctx, y: margin, rowAlt: 0 };

      // Sheet Title Banner
      stateObj.ctx.fillStyle = '#0f172a';
      stateObj.ctx.font = `700 ${15 * dpiScale}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      stateObj.ctx.textBaseline = 'top';
      stateObj.ctx.fillText(`Sheet: ${sName}`, margin, stateObj.y);
      stateObj.y += 24 * dpiScale;

      if (nonEmpty.length) {
        drawTableOnPages(pages, stateObj, nonEmpty, { pwPx, phPx, margin, fontScale: dpiScale * 0.72, maxRowsPerSheet });
      } else {
        stateObj.ctx.fillStyle = '#64748b';
        stateObj.ctx.font = `${11 * dpiScale}px "Segoe UI", Arial, sans-serif`;
        stateObj.ctx.fillText('(Empty sheet)', margin, stateObj.y);
      }
    }

    pages.forEach((c, idx) => {
      const fctx = c.getContext('2d');
      fctx.font = `${8.5 * dpiScale}px "Segoe UI", Arial, sans-serif`;
      fctx.fillStyle = '#64748b';
      fctx.textAlign = 'right';
      fctx.fillText(`Page ${idx + 1} of ${pages.length}`, pwPx - margin, phPx - margin * 0.5);
    });

    return await canvasesToPdfBytes(pages, widthPt, heightPt, fileName.replace(/\.(xlsx?|csv)$/i, ''));
  }

  /* ===================== 3b. EXCEL (.xlsx/.xls/.csv) → IMAGES (PNG / JPG / WebP / ZIP) ===================== */
  async function convertExcelToImages(arrayBuffer, fileName = 'Spreadsheet.xlsx', opts = {}) {
    const {
      sheetName = '__ALL__',
      orientation = 'landscape',
      format = 'png',
      dpi = 180,
      quality = 0.92,
      maxRowsPerSheet = 1000,
    } = opts;
    const wb = await readExcelWorkbook(arrayBuffer);
    const names = sheetName === '__ALL__' ? wb.SheetNames : [sheetName].filter((n) => wb.SheetNames.includes(n));
    if (!names.length) throw new Error('No worksheets found.');

    const widthPt = orientation === 'landscape' ? 841.89 : 595.28;
    const heightPt = orientation === 'landscape' ? 595.28 : 841.89;
    const dpiScale = Math.max(1.2, Math.min(3.0, (Number(dpi) || 180) / 72));
    const pwPx = Math.round(widthPt * dpiScale);
    const phPx = Math.round(heightPt * dpiScale);
    const margin = Math.round(32 * dpiScale);

    const pages = [];
    for (let sIdx = 0; sIdx < names.length; sIdx++) {
      const sName = names[sIdx];
      const ws = wb.Sheets[sName];
      const rows = global.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
      const nonEmpty = rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));

      const pg = makePageCanvas(pwPx, phPx);
      pages.push({ canvas: pg.canvas, sheetName: sName });
      const stateObj = { ctx: pg.ctx, y: margin, rowAlt: 0 };

      stateObj.ctx.fillStyle = '#0f172a';
      stateObj.ctx.font = `700 ${15 * dpiScale}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      stateObj.ctx.textBaseline = 'top';
      stateObj.ctx.fillText(`Sheet: ${sName}`, margin, stateObj.y);
      stateObj.y += 24 * dpiScale;

      if (nonEmpty.length) {
        const subCanvases = [];
        drawTableOnPages(subCanvases, stateObj, nonEmpty, { pwPx, phPx, margin, fontScale: dpiScale * 0.72, maxRowsPerSheet });
        subCanvases.forEach((sc) => pages.push({ canvas: sc, sheetName: sName }));
      } else {
        stateObj.ctx.fillStyle = '#64748b';
        stateObj.ctx.font = `${11 * dpiScale}px "Segoe UI", Arial, sans-serif`;
        stateObj.ctx.fillText('(Empty sheet)', margin, stateObj.y);
      }
    }

    // Subtle footer with sheet name & page number on every exported image
    pages.forEach((p, idx) => {
      const fctx = p.canvas.getContext('2d');
      fctx.font = `${8.5 * dpiScale}px "Segoe UI", Arial, sans-serif`;
      fctx.fillStyle = '#64748b';
      fctx.textAlign = 'right';
      fctx.fillText(`${p.sheetName}  •  Image ${idx + 1} of ${pages.length}`, pwPx - margin, phPx - margin * 0.45);
    });

    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const ext = format === 'jpg' ? 'jpg' : format === 'webp' ? 'webp' : 'png';
    const baseName = fileName.replace(/\.(xlsx?|csv)$/i, '') || 'spreadsheet';

    if (pages.length === 1) {
      const blob = await new Promise((r) => pages[0].canvas.toBlob(r, mime, quality));
      global.PdfEngine.downloadBlob(blob, `${baseName}.${ext}`);
      return { count: 1, zip: false, filename: `${baseName}.${ext}` };
    }

    const zip = new global.JSZip();
    pages.forEach((p, idx) => {
      const safeSheet = String(p.sheetName || 'sheet').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 28);
      const dataUrl = p.canvas.toDataURL(mime, quality);
      zip.file(`${baseName}_${String(idx + 1).padStart(2, '0')}_${safeSheet}.${ext}`, dataUrl.split(',')[1], { base64: true });
    });
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    global.PdfEngine.downloadBlob(zipBlob, `${baseName}_images.zip`);
    return { count: pages.length, zip: true, filename: `${baseName}_images.zip` };
  }

  /* ===================== 3. EXCEL (.xlsx/.xls/.csv) → WORD (.docx) ===================== */
  async function convertExcelToWordBlob(arrayBuffer, fileName = 'Spreadsheet.xlsx', opts = {}) {
    const { sheetName = '__ALL__', maxRowsPerSheet = 1000 } = opts;
    const wb = await readExcelWorkbook(arrayBuffer);
    const names = sheetName === '__ALL__' ? wb.SheetNames : [sheetName].filter((n) => wb.SheetNames.includes(n));
    const parts = [];
    parts.push(docxParagraphXml(fileName.replace(/\.(xlsx?|csv)$/i, ''), { heading: 'Heading1', bold: true, sizeHalfPt: 34, spaceAfter: 160 }));

    names.forEach((sName, idx) => {
      if (idx > 0) parts.push(docxPageBreakXml());
      parts.push(docxParagraphXml(sName, { heading: 'Heading2', bold: true, sizeHalfPt: 26, color: 'E1251B', spaceAfter: 120 }));
      const rows = global.XLSX.utils.sheet_to_json(wb.Sheets[sName], { header: 1, defval: '', raw: false })
        .filter((r) => r.some((c) => String(c).trim() !== ''))
        .slice(0, maxRowsPerSheet);
      if (rows.length) {
        parts.push(docxTableXml(rows));
      } else {
        parts.push(docxParagraphXml('(Empty sheet)', { italic: true, color: '64748B' }));
      }
    });

    const maxCols = Math.max(1, ...names.map((n) => {
      const r = global.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 })[0] || [];
      return r.length;
    }));
    return await buildDocxBlob(parts.join('\n'), { title: fileName, landscape: maxCols > 6 });
  }

  /* ===================== 4. PDF → WORD (.docx) ===================== */
  async function convertCurrentPdfToWordBlob(pages, sources, title = 'Document') {
    const parts = [];
    for (let i = 0; i < pages.length; i++) {
      if (i > 0) parts.push(docxPageBreakXml());
      const pe = pages[i];
      const src = sources.get(pe.sourceId);
      const { runs } = await global.PdfEngine.getPageTextRunsWithOcr(pe, src);

      if (!runs || !runs.length) {
        parts.push(docxParagraphXml(`[Page ${i + 1}: No selectable text detected — run OCR first for scanned pages.]`, { italic: true, color: '64748B' }));
        continue;
      }

      // Group text runs into visual lines by Y proximity
      const sorted = [...runs].sort((a, b) => Math.abs(a.y - b.y) < 0.012 ? a.x - b.x : a.y - b.y);
      const lines = [];
      for (const r of sorted) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(r.y - last.y) < 0.012) {
          last.items.push(r);
          last.maxFs = Math.max(last.maxFs, r.fontSizePt || 11);
        } else {
          lines.push({ y: r.y, items: [r], maxFs: r.fontSizePt || 11 });
        }
      }

      for (const ln of lines) {
        ln.items.sort((a, b) => a.x - b.x);
        const text = ln.items.map((it) => it.str || it.text || '').join(' ').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const isBold = ln.items.some((it) => it.bold || /bold/i.test(it.fontName || ''));
        if (ln.maxFs >= 17) parts.push(docxParagraphXml(text, { heading: 'Heading1', bold: true, sizeHalfPt: Math.round(ln.maxFs * 2), spaceAfter: 100 }));
        else if (ln.maxFs >= 13.5 && text.length < 120) parts.push(docxParagraphXml(text, { heading: 'Heading2', bold: true, sizeHalfPt: Math.round(ln.maxFs * 2), color: '1E293B', spaceAfter: 80 }));
        else parts.push(docxParagraphXml(text, { bold: isBold, sizeHalfPt: 22, spaceAfter: 80 }));
      }
    }
    return await buildDocxBlob(parts.join('\n'), { title });
  }

  /* ===================== 5. PDF → EXCEL (.xlsx) ===================== */
  async function convertCurrentPdfToExcelBlob(pages, sources) {
    await global.AcroLoader?.ensureXlsx();
    if (!global.XLSX) throw new Error('SheetJS Excel library failed to load.');
    const wb = global.XLSX.utils.book_new();

    for (let i = 0; i < pages.length; i++) {
      const pe = pages[i];
      const src = sources.get(pe.sourceId);
      const { runs } = await global.PdfEngine.getPageTextRunsWithOcr(pe, src);

      if (!runs || !runs.length) {
        const ws = global.XLSX.utils.aoa_to_sheet([['No selectable text found on this page. Run OCR first for scanned PDFs.']]);
        global.XLSX.utils.book_append_sheet(wb, ws, `Page_${i + 1}`);
        continue;
      }

      // Group runs into rows by Y coordinate
      const sorted = [...runs].sort((a, b) => Math.abs(a.y - b.y) < 0.011 ? a.x - b.x : a.y - b.y);
      const rows = [];
      for (const r of sorted) {
        const last = rows[rows.length - 1];
        if (last && Math.abs(r.y - last.y) < 0.011) last.items.push(r);
        else rows.push({ y: r.y, items: [r] });
      }

      // Cluster into cells: merge runs separated by small horizontal gap; split on larger gaps
      const aoa = rows.map((row) => {
        row.items.sort((a, b) => a.x - b.x);
        const cells = [];
        for (const it of row.items) {
          const prev = cells[cells.length - 1];
          const txt = String(it.str || it.text || '').trim();
          if (!txt) continue;
          if (prev && (it.x - prev.endX) < 0.028) {
            prev.text += ' ' + txt;
            prev.endX = Math.max(prev.endX, it.x + (it.w || 0.03));
          } else {
            cells.push({ text: txt, x: it.x, endX: it.x + (it.w || 0.03) });
          }
        }
        return cells.map((c) => c.text);
      }).filter((r) => r.length > 0);

      const ws = global.XLSX.utils.aoa_to_sheet(aoa);
      global.XLSX.utils.book_append_sheet(wb, ws, `Page_${i + 1}`);
    }

    const out = global.XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ===================== 6. PDF → POWERPOINT (.pptx) — Real OpenXML Slides via JSZip ===================== */
  async function convertCurrentPdfToPptxBlob(pages, sources, title = 'Presentation') {
    if (!pages || !pages.length) throw new Error('Open a PDF first.');
    const zip = new global.JSZip();
    const first = pages[0];
    const ratio = (first.widthPt || 612) / (first.heightPt || 792);
    // Standard 10in wide slide in EMU (1in = 914400 EMU), height matched to PDF aspect ratio
    const cx = 9144000;
    const cy = Math.round(Math.max(4572000, Math.min(12000000, cx / Math.max(0.5, ratio))));
    const n = pages.length;

    // Minimal valid PPTX package structure compatible with PowerPoint, Google Slides & LibreOffice
    const slideOverrides = Array.from({ length: n }, (_, i) =>
      `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    ).join('\n  ');
    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="jpg" ContentType="image/jpeg"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideOverrides}
</Types>`);

    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`);

    const sldIds = Array.from({ length: n }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('');
    zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>${sldIds}</p:sldIdLst>
  <p:sldSz cx="${cx}" cy="${cy}"/>
  <p:notesSz cx="${cy}" cy="${cx}"/>
</p:presentation>`);

    const presRels = Array.from({ length: n }, (_, i) =>
      `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    ).join('\n  ');
    zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  ${presRels}
  <Relationship Id="rId${n + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`);

    zip.file('ppt/slideMasters/slideMaster1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`);
    zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`);
    zip.file('ppt/slideLayouts/slideLayout1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`);
    zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`);
    zip.file('ppt/theme/theme1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AcroStudio">
  <a:themeElements>
    <a:clrScheme name="AcroStudio"><a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1E293B"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="E1251B"/></a:accent1><a:accent2><a:srgbClr val="2F81F7"/></a:accent2><a:accent3><a:srgbClr val="16A34A"/></a:accent3><a:accent4><a:srgbClr val="D97706"/></a:accent4><a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="0EA5E9"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>
    <a:fontScheme name="Standard"><a:majorFont><a:latin typeface="Calibri"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="Basic"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`);

    for (let i = 0; i < n; i++) {
      const pe = pages[i];
      const src = sources.get(pe.sourceId);
      const canvas = await global.PdfEngine.renderPageOffscreenCanvas(src, pe, 1.8);
      const b64 = canvas.toDataURL('image/jpeg', 0.88).split(',')[1];
      zip.file(`ppt/media/slide${i + 1}.jpg`, b64, { base64: true });
      zip.file(`ppt/slides/_rels/slide${i + 1}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/slide${i + 1}.jpg"/>
</Relationships>`);
      zip.file(`ppt/slides/slide${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="2" name="Slide ${i + 1}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
</p:sld>`);
    }

    return await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
  }

  /* ===================== 7. HTML → PDF (Full Unicode / Hindi Support) ===================== */
  async function convertHtmlToPdfBytes(htmlText, title = 'HTML_Document') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<body>${htmlText || ''}</body>`, 'text/html');
    doc.querySelectorAll('script,style,iframe,noscript').forEach((n) => n.remove());

    const widthPt = 595.28, heightPt = 841.89;
    const dpiScale = 2.0;
    const pwPx = Math.round(widthPt * dpiScale);
    const phPx = Math.round(heightPt * dpiScale);
    const margin = Math.round(48 * dpiScale);
    const usableW = pwPx - margin * 2;
    const maxY = phPx - margin - 24 * dpiScale;

    const pages = [];
    const first = makePageCanvas(pwPx, phPx);
    pages.push(first.canvas);
    const stateObj = { ctx: first.ctx, y: margin, rowAlt: 0 };

    const newPage = () => {
      const p = makePageCanvas(pwPx, phPx);
      pages.push(p.canvas);
      stateObj.ctx = p.ctx;
      stateObj.y = margin;
    };

    const drawText = (txt, fsPt, bold = false, italic = false, color = '#0f172a', gapPt = 7, indentPt = 0) => {
      const clean = String(txt || '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const fs = fsPt * dpiScale;
      const lh = fs * 1.38;
      const ind = indentPt * dpiScale;
      stateObj.ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fs}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
      const lines = wrapCanvasText(stateObj.ctx, clean, Math.max(40, usableW - ind));
      for (const ln of lines) {
        if (stateObj.y + lh > maxY) newPage();
        stateObj.ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fs}px "Segoe UI", "Nirmala UI", Arial, sans-serif`;
        stateObj.ctx.fillStyle = color;
        stateObj.ctx.textBaseline = 'top';
        stateObj.ctx.fillText(ln, margin + ind, stateObj.y);
        stateObj.y += lh;
      }
      stateObj.y += gapPt * dpiScale;
    };

    const walk = (node) => {
      for (const ch of [...node.childNodes]) {
        if (ch.nodeType === 3) {
          if (ch.textContent.trim()) drawText(ch.textContent, 11);
          continue;
        }
        if (ch.nodeType !== 1) continue;
        const tag = ch.tagName.toLowerCase();
        if (tag === 'h1') drawText(ch.textContent, 20, true, false, '#0f172a', 10);
        else if (tag === 'h2') drawText(ch.textContent, 15.5, true, false, '#e1251b', 8);
        else if (tag === 'h3' || tag === 'h4') drawText(ch.textContent, 13, true, false, '#1e293b', 6);
        else if (tag === 'p' || tag === 'blockquote') drawText(ch.textContent, 11, false, tag === 'blockquote', '#1e293b', 7, tag === 'blockquote' ? 16 : 0);
        else if (tag === 'pre' || tag === 'code') drawText(ch.textContent, 9.5, false, false, '#334155', 7, 10);
        else if (tag === 'ul' || tag === 'ol') {
          let idx = 1;
          for (const li of ch.querySelectorAll(':scope > li')) {
            drawText(`${tag === 'ol' ? (idx++) + '.' : '•'} ${li.textContent.trim()}`, 11, false, false, '#1e293b', 4, 14);
          }
          stateObj.y += 4 * dpiScale;
        } else if (tag === 'table') {
          const rows = [...ch.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('th,td')].map((c) => c.textContent.trim()));
          if (rows.length) drawTableOnPages(pages, stateObj, rows, { pwPx, phPx, margin, fontScale: dpiScale * 0.78 });
        } else if (tag === 'hr') {
          stateObj.ctx.strokeStyle = '#cbd5e1';
          stateObj.ctx.lineWidth = 1.5;
          stateObj.ctx.beginPath();
          stateObj.ctx.moveTo(margin, stateObj.y + 4);
          stateObj.ctx.lineTo(pwPx - margin, stateObj.y + 4);
          stateObj.ctx.stroke();
          stateObj.y += 14 * dpiScale;
        } else {
          walk(ch);
        }
      }
    };
    walk(doc.body);
    return await canvasesToPdfBytes(pages, widthPt, heightPt, title);
  }

  /* ===================== 8. REPAIR PDF (Clean Rebuild + Raster Fallback) ===================== */
  async function repairPdfBytes(rawBytes, forceRaster = false) {
    if (!forceRaster) {
      try {
        const srcDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true, updateMetadata: false });
        const outDoc = await PDFDocument.create();
        const copied = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
        copied.forEach((p) => outDoc.addPage(p));
        outDoc.setCreator('AcroStudio Pro (Repaired)');
        const bytes = await outDoc.save({ useObjectStreams: true });
        return { bytes, pageCount: copied.length, method: 'Structural xref & object stream rebuild' };
      } catch {}
    }
    // Fallback: decode page-by-page with PDF.js and rebuild clean fresh PDF
    const pdfJsDoc = await global.PdfEngine.loadPdfJsDocument(rawBytes);
    const outDoc = await PDFDocument.create();
    outDoc.setCreator('AcroStudio Pro (Raster Repaired)');
    for (let i = 1; i <= pdfJsDoc.numPages; i++) {
      const page = await pdfJsDoc.getPage(i);
      const vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 1.8 });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const b64 = c.toDataURL('image/jpeg', 0.9).split(',')[1];
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
      const jpg = await outDoc.embedJpg(arr);
      const p = outDoc.addPage([vp1.width, vp1.height]);
      p.drawImage(jpg, { x: 0, y: 0, width: vp1.width, height: vp1.height });
    }
    return { bytes: await outDoc.save({ useObjectStreams: true }), pageCount: pdfJsDoc.numPages, method: 'Deep page-by-page raster recovery' };
  }

  global.OfficeConverter = {
    readExcelWorkbook,
    convertWordToPdfBytes,
    convertExcelToPdfBytes,
    convertExcelToImages,
    convertExcelToWordBlob,
    convertCurrentPdfToWordBlob,
    convertCurrentPdfToExcelBlob,
    convertCurrentPdfToPptxBlob,
    convertHtmlToPdfBytes,
    repairPdfBytes,
  };
})(window);
