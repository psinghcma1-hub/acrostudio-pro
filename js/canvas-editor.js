/* AcroStudio Pro — Interactive On-Page Annotation, Edit-Text, Forms & Crop Canvas Engine */
(function (global) {
  'use strict';

  const { state, uid, pushHistory, getPage, getAnnotation, emit } = global.AcroState;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const textRunsCache = new Map(); // `${sourceId}:${pageIdx}:${rot}` -> runs
  const formFieldsCache = new Map();

  function clearPageCaches() {
    textRunsCache.clear();
    formFieldsCache.clear();
  }

  function makeSvgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getPointerNorm(ev, layerEl) {
    const rect = layerEl.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)),
      w: rect.width,
      h: rect.height,
    };
  }

  /* ===================== Live Watermark / Header-Footer / Background Previews ===================== */
  function renderEffectsPreview(wrapper, pageEntry, pageIndex, totalPages, widthPx, heightPx) {
    // Background tint
    const bg = state.effects.background;
    if (bg.enabled && global.PdfEngine.parsePageRanges(bg.range, totalPages).has(pageIndex)) {
      wrapper.style.background = bg.color;
    } else {
      wrapper.style.background = '#ffffff';
    }

    // Watermark preview
    let wmLayer = wrapper.querySelector('.watermark-preview-layer');
    if (wmLayer) wmLayer.innerHTML = '';
    const wm = state.effects.watermark;
    if (wm.enabled && wmLayer && global.PdfEngine.parsePageRanges(wm.range, totalPages).has(pageIndex)) {
      const renderOne = (leftPct, topPct) => {
        if (wm.type === 'image' && wm.imageDataUrl) {
          const img = document.createElement('img');
          img.src = wm.imageDataUrl;
          Object.assign(img.style, {
            position: 'absolute', left: `${leftPct}%`, top: `${topPct}%`,
            maxWidth: '50%', maxHeight: '50%',
            opacity: wm.opacity,
            transform: `translate(-50%, -50%) rotate(${wm.angle}deg)`,
            pointerEvents: 'none',
          });
          wmLayer.appendChild(img);
        } else {
          const d = document.createElement('div');
          d.textContent = wm.text || 'CONFIDENTIAL';
          Object.assign(d.style, {
            position: 'absolute', left: `${leftPct}%`, top: `${topPct}%`,
            transform: `translate(-50%, -50%) rotate(${wm.angle}deg)`,
            color: wm.color || '#e1251b',
            opacity: wm.opacity,
            fontWeight: '800',
            fontSize: `${(wm.fontSize || 54) * (widthPx / (pageEntry.widthPt || 612))}px`,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
          });
          wmLayer.appendChild(d);
        }
      };
      if (wm.tile) {
        for (const gx of [20, 55, 90]) for (const gy of [20, 52, 84]) renderOne(gx, gy);
      } else {
        renderOne(50, 50);
      }
    }

    // Header / Footer preview
    let hfLayer = wrapper.querySelector('.hf-preview-layer');
    if (hfLayer) hfLayer.innerHTML = '';
    const hf = state.effects.headerFooter;
    if (hf.enabled && hfLayer && global.PdfEngine.parsePageRanges(hf.range, totalPages).has(pageIndex)) {
      const scale = widthPx / (pageEntry.widthPt || 612);
      const m = (hf.margin || 26) * scale;
      const fs = Math.max(7, (hf.fontSize || 9) * scale);
      const ctx = {
        page: pageIndex + 1,
        total: totalPages,
        date: new Date().toLocaleDateString(),
        title: state.metadata.title || state.fileName.replace(/\.pdf$/i, ''),
        bates: `${hf.batesPrefix || ''}${String((Number(hf.batesStart) || 1) + pageIndex).padStart(Number(hf.batesDigits) || 6, '0')}`,
      };
      const fmt = (t) => String(t || '')
        .replace(/\{page\}/gi, ctx.page)
        .replace(/\{total\}/gi, ctx.total)
        .replace(/\{date\}/gi, ctx.date)
        .replace(/\{title\}/gi, ctx.title)
        .replace(/\{bates\}/gi, ctx.bates);

      const addSlot = (txt, styles) => {
        if (!txt) return;
        const el = document.createElement('div');
        el.textContent = fmt(txt);
        Object.assign(el.style, {
          position: 'absolute', fontSize: `${fs}px`, color: hf.color || '#334155',
          whiteSpace: 'nowrap', pointerEvents: 'none', ...styles,
        });
        hfLayer.appendChild(el);
      };
      addSlot(hf.topLeft, { top: `${m}px`, left: `${m}px` });
      addSlot(hf.topCenter, { top: `${m}px`, left: '50%', transform: 'translateX(-50%)' });
      addSlot(hf.topRight, { top: `${m}px`, right: `${m}px` });
      addSlot(hf.bottomLeft, { bottom: `${m}px`, left: `${m}px` });
      addSlot(hf.bottomCenter, { bottom: `${m}px`, left: '50%', transform: 'translateX(-50%)' });
      addSlot(hf.bottomRight, { bottom: `${m}px`, right: `${m}px` });
    }
  }

  /* ===================== Detected Text Layer (Edit Existing PDF Text) ===================== */
  async function populateEditTextLayer(wrapper, pageEntry, source) {
    const layer = wrapper.querySelector('.edit-text-detect-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const isActive = state.activeTool === 'edit-text' && (!pageEntry.blank || (pageEntry.ocrWords && pageEntry.ocrWords.length > 0)) && (source || pageEntry.ocrWords?.length);
    layer.classList.toggle('active', !!isActive);
    if (!isActive) return;

    const cacheKey = `${pageEntry.uid}:${pageEntry.sourceId}:${pageEntry.sourcePageIndex}:${pageEntry.rotation}:${pageEntry.ocrWords?.length || 0}`;
    let data = textRunsCache.get(cacheKey);
    if (!data) {
      data = await global.PdfEngine.getPageTextRunsWithOcr(pageEntry, source);
      textRunsCache.set(cacheKey, data);
    }

    const pdfCanvas = wrapper.querySelector('canvas.pdf-canvas');
    const widthPt = data.widthPt || pageEntry.widthPt || 612;
    const heightPt = data.heightPt || pageEntry.heightPt || 792;
    const padXPt = 0.8;
    const padYPt = 0.3;

    for (const run of data.runs) {
      const box = document.createElement('div');
      box.className = 'detected-text-box';
      box.title = `Click to edit: "${run.str}"`;
      Object.assign(box.style, {
        left: `${run.x * 100}%`,
        top: `${run.y * 100}%`,
        width: `${Math.max(run.w * 100, 1.2)}%`,
        height: `${Math.max(run.h * 100, 1.0)}%`,
      });
      box.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const sampled = pdfCanvas && global.PdfEngine.sampleRunColors
          ? global.PdfEngine.sampleRunColors(pdfCanvas, run)
          : { bgColor: '#ffffff', color: '#111827' };
        const padX = padXPt / widthPt;
        const padY = padYPt / heightPt;
        const ax = Math.max(0, run.x - padX);
        const ay = Math.max(0, run.y - padY);
        const aw = Math.min(1 - ax, run.w + padX * 2);
        const ah = Math.min(1 - ay, run.h + padY * 2);
        const isBold = typeof run.bold === 'boolean' ? run.bold : /bold/i.test(run.fontName || '');
        const isItalic = typeof run.italic === 'boolean' ? run.italic : /italic|oblique/i.test(run.fontName || '');
        const annot = {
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
          text: run.str,
          fontFamily: run.family || state.toolProps.fontFamily || 'Helvetica',
          fontSize: Math.max(6, Math.min(72, Math.round((run.fontSizePt || 12) * 10) / 10)),
          color: sampled.color,
          bgColor: sampled.bgColor,
          borderColor: 'transparent',
          borderWidth: 0,
          bold: isBold,
          italic: isItalic,
          align: 'left',
          opacity: 1,
          rotation: 0,
        };
        pageEntry.annotations.push(annot);
        pushHistory('Edit PDF text');
        state.selectedAnnot = { pageUid: pageEntry.uid, annotId: annot.id };
        state.editingAnnotId = annot.id;
        state.activeTool = 'select';
        emit('tool-change', { keepEditing: true });
        emit('render-annots', { pageUid: pageEntry.uid });
        emit('selection-change');
      });
      layer.appendChild(box);
    }
  }

  /* ===================== Native AcroForm Fields Layer ===================== */
  async function populateFormFieldsLayer(wrapper, pageEntry, source, widthPx) {
    const layer = wrapper.querySelector('.form-fields-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const canInteract = ['select', 'sign', 'fill'].includes(state.activeTool) || state.activeMode === 'sign';
    const customForPage = (state.customFormFields || []).filter((cf) => cf.pageUid === pageEntry.uid);
    layer.classList.toggle('active', canInteract && ((!pageEntry.blank && !!source) || customForPage.length > 0));

    let fields = [];
    if (!pageEntry.blank && source) {
      const cacheKey = `${pageEntry.sourceId}:${pageEntry.sourcePageIndex}:${pageEntry.rotation}`;
      fields = formFieldsCache.get(cacheKey);
      if (!fields) {
        fields = await global.PdfEngine.extractPageFormFields(source.pdfJsDoc, pageEntry.sourcePageIndex, pageEntry.rotation);
        formFieldsCache.set(cacheKey, fields);
      }
    }

    // Merge user-created native Form Builder fields into live preview
    const customMapped = customForPage.map((cf) => ({
      id: cf.id,
      fieldName: cf.fieldName,
      fieldType: cf.type === 'checkbox' ? 'Btn' : cf.type === 'dropdown' ? 'Ch' : 'Tx',
      checkBox: cf.type === 'checkbox',
      multiLine: cf.type === 'textarea',
      options: cf.options || [],
      defaultValue: cf.defaultValue,
      readOnly: false,
      x: cf.x, y: cf.y, w: cf.w, h: cf.h,
      fontSize: 11,
    }));
    fields = [...fields, ...customMapped];

    const scale = widthPx / (pageEntry.widthPt || 612);
    for (const f of fields) {
      const val = Object.prototype.hasOwnProperty.call(state.formValues, f.fieldName)
        ? state.formValues[f.fieldName]
        : f.checkBox ? (f.defaultValue === 'Yes' || f.defaultValue === true) : (f.defaultValue || '');

      let el;
      if (f.fieldType === 'Btn' && f.checkBox) {
        el = document.createElement('input');
        el.type = 'checkbox';
        el.checked = !!val && val !== 'Off';
        el.addEventListener('change', () => {
          state.formValues[f.fieldName] = el.checked;
          pushHistory('Fill checkbox');
        });
      } else if (f.fieldType === 'Ch' && f.options?.length) {
        el = document.createElement('select');
        for (const opt of f.options) {
          const o = document.createElement('option');
          const txt = typeof opt === 'object' ? (opt.displayValue || opt.exportValue) : opt;
          o.value = typeof opt === 'object' ? opt.exportValue : opt;
          o.textContent = txt;
          if (String(val) === String(o.value)) o.selected = true;
          el.appendChild(o);
        }
        el.addEventListener('change', () => {
          state.formValues[f.fieldName] = el.value;
          pushHistory('Select form option');
        });
      } else if (f.fieldType === 'Tx') {
        el = document.createElement(f.multiLine ? 'textarea' : 'input');
        if (!f.multiLine) el.type = 'text';
        el.value = String(val || '');
        if (f.multiLine) el.style.resize = 'none';
        el.addEventListener('input', () => {
          state.formValues[f.fieldName] = el.value;
          state.dirty = true;
          emit('history');
        });
        el.addEventListener('change', () => pushHistory('Fill form field'));
      } else {
        continue;
      }

      el.className = 'acro-field';
      el.title = `Form field: ${f.fieldName}`;
      el.disabled = f.readOnly;
      Object.assign(el.style, {
        left: `${f.x * 100}%`,
        top: `${f.y * 100}%`,
        width: `${f.w * 100}%`,
        height: `${f.h * 100}%`,
        fontSize: `${Math.max(8, (f.fontSize || 11) * scale)}px`,
      });
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      layer.appendChild(el);
    }
  }

  /* ===================== Render Annotations Layer ===================== */
  function renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx) {
    const layer = wrapper.querySelector('.annot-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const scale = widthPx / (pageEntry.widthPt || 612);

    // SVG backdrop for vector shapes (lines, arrows, freehand draw)
    const svg = makeSvgEl('svg', { viewBox: `0 0 ${widthPx} ${heightPx}`, class: 'annot-svg-layer' });
    Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' });
    layer.appendChild(svg);

    for (const a of pageEntry.annotations || []) {
      const isSelected = state.selectedAnnot && state.selectedAnnot.pageUid === pageEntry.uid && state.selectedAnnot.annotId === a.id;
      const isEditing = state.editingAnnotId === a.id;

      // Render vector element into SVG for draw/line/arrow
      if (a.type === 'draw' || a.type === 'line' || a.type === 'arrow') {
        const g = makeSvgEl('g', { style: 'pointer-events: stroke; cursor: move;' });
        if (a.type === 'draw' && (a.points || []).length > 1) {
          const d = a.points.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x * widthPx} ${pt.y * heightPx}`).join(' ');
          g.appendChild(makeSvgEl('path', {
            d, fill: 'none', stroke: a.strokeColor || '#e1251b',
            'stroke-width': Math.max(1.5, (a.strokeWidth || 3) * scale),
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            opacity: a.opacity ?? 1,
          }));
          // wider invisible hit target
          g.appendChild(makeSvgEl('path', {
            d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(14, (a.strokeWidth || 3) * scale + 10),
          }));
        } else if (a.type === 'line' || a.type === 'arrow') {
          const x1 = (a.x1 ?? a.x) * widthPx, y1 = (a.y1 ?? a.y) * heightPx;
          const x2 = (a.x2 ?? a.x + a.w) * widthPx, y2 = (a.y2 ?? a.y + a.h) * heightPx;
          const sw = Math.max(1.5, (a.strokeWidth || 2.5) * scale);
          const col = a.strokeColor || '#e1251b';
          g.appendChild(makeSvgEl('line', {
            x1, y1, x2, y2, stroke: col, 'stroke-width': sw,
            'stroke-dasharray': a.dash ? `${6 * scale},${3 * scale}` : '',
            'stroke-linecap': 'round', opacity: a.opacity ?? 1,
          }));
          g.appendChild(makeSvgEl('line', { x1, y1, x2, y2, stroke: 'transparent', 'stroke-width': Math.max(14, sw + 10) }));
          if (a.type === 'arrow') {
            const ang = Math.atan2(y2 - y1, x2 - x1);
            const hl = Math.max(10, sw * 4);
            const a1x = x2 - hl * Math.cos(ang - Math.PI / 6), a1y = y2 - hl * Math.sin(ang - Math.PI / 6);
            const a2x = x2 - hl * Math.cos(ang + Math.PI / 6), a2y = y2 - hl * Math.sin(ang + Math.PI / 6);
            g.appendChild(makeSvgEl('polyline', {
              points: `${a1x},${a1y} ${x2},${y2} ${a2x},${a2y}`,
              fill: 'none', stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: a.opacity ?? 1,
            }));
          }
        }
        g.addEventListener('pointerdown', (e) => {
          if (state.activeTool === 'eraser') {
            e.stopPropagation();
            pageEntry.annotations = pageEntry.annotations.filter((item) => item.id !== a.id);
            pushHistory('Erase annotation');
            renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
            emit('selection-change');
            return;
          }
          if (state.activeTool !== 'select') return;
          e.stopPropagation();
          selectAnnot(pageEntry.uid, a.id);
          startDragMove(e, layer, pageEntry, a, widthPx, heightPx);
        });
        if (isSelected) {
          svg.appendChild(makeSvgEl('rect', {
            x: a.x * widthPx - 3, y: a.y * heightPx - 3,
            width: Math.max(12, a.w * widthPx + 6), height: Math.max(12, a.h * heightPx + 6),
            fill: 'none', stroke: '#2f81f7', 'stroke-width': 1.5, 'stroke-dasharray': '4,3',
          }));
        }
        svg.appendChild(g);
        continue;
      }

      // DOM-based annotation object
      const el = document.createElement('div');
      el.className = 'annot-obj' + (isSelected ? ' selected' : '') + (a.locked ? ' locked' : '');
      el.dataset.annotId = a.id;
      Object.assign(el.style, {
        left: `${a.x * 100}%`,
        top: `${a.y * 100}%`,
        width: `${(a.w || 0.1) * 100}%`,
        height: `${(a.h || 0.04) * 100}%`,
        opacity: a.opacity ?? 1,
        transform: a.rotation ? `rotate(${a.rotation}deg)` : '',
      });

      switch (a.type) {
        case 'highlight':
          Object.assign(el.style, { background: a.color || '#fde047', opacity: a.opacity ?? 0.38, mixBlendMode: 'multiply', borderRadius: '2px' });
          break;
        case 'underline':
          Object.assign(el.style, { borderBottom: `${Math.max(2, (a.strokeWidth || 2) * scale)}px solid ${a.color || '#2563eb'}`, background: 'transparent' });
          break;
        case 'strike': {
          const ln = document.createElement('div');
          Object.assign(ln.style, {
            position: 'absolute', left: 0, right: 0, top: '50%',
            borderTop: `${Math.max(2, (a.strokeWidth || 2) * scale)}px solid ${a.color || '#ef4444'}`,
          });
          el.appendChild(ln);
          break;
        }
        case 'rect':
          Object.assign(el.style, {
            background: a.fillColor && a.fillColor !== 'transparent' ? a.fillColor : 'transparent',
            border: `${Math.max(1, (a.strokeWidth || 2) * scale)}px ${a.dash ? 'dashed' : 'solid'} ${a.strokeColor || '#e1251b'}`,
            borderRadius: '2px',
          });
          break;
        case 'ellipse':
          Object.assign(el.style, {
            background: a.fillColor && a.fillColor !== 'transparent' ? a.fillColor : 'transparent',
            border: `${Math.max(1, (a.strokeWidth || 2) * scale)}px ${a.dash ? 'dashed' : 'solid'} ${a.strokeColor || '#e1251b'}`,
            borderRadius: '50%',
          });
          break;
        case 'text':
        case 'edit-text': {
          const isEdit = a.type === 'edit-text';
          el.classList.add('annot-obj-text');
          if (isEdit) el.classList.add('annot-obj-edit-text');
          if (isEditing) el.classList.add('editing');
          const bg = a.bgColor || (isEdit ? '#ffffff' : 'transparent');
          const padX = isEdit ? (typeof a.padX === 'number' ? a.padX : 0.8) * scale : 4;
          const padY = isEdit ? (typeof a.padY === 'number' ? a.padY : 0.3) * scale : 2;
          const cssFont = a.fontFamily === 'Times Roman' ? '"Times New Roman", Times, Georgia, serif'
            : a.fontFamily === 'Courier' ? '"Courier New", Courier, monospace'
            : 'Helvetica, Arial, "Noto Sans Devanagari", "Nirmala UI", sans-serif';
          const singleLineEdit = isEdit && !String(a.text || '').includes('\n');
          Object.assign(el.style, {
            fontFamily: cssFont,
            fontSize: `${(a.fontSize || 14) * scale}px`,
            color: a.color || '#111827',
            fontWeight: a.bold ? '700' : '400',
            fontStyle: a.italic ? 'italic' : 'normal',
            textAlign: a.align || 'left',
            background: bg,
            padding: `${padY}px ${padX}px`,
            lineHeight: isEdit ? String(a.lineHeight || 1.04) : '1.25',
            whiteSpace: singleLineEdit ? 'pre' : 'pre-wrap',
            border: a.borderColor && a.borderColor !== 'transparent' && a.borderWidth ? `${a.borderWidth * scale}px solid ${a.borderColor}` : 'none',
          });
          if (singleLineEdit) {
            el.style.width = 'auto';
            el.style.minWidth = `${(a.origW || a.w || 0.04) * 100}%`;
          }
          el.textContent = a.text || '';
          if (isEditing) {
            el.contentEditable = 'true';
            setTimeout(() => {
              el.focus();
              try {
                const range = document.createRange();
                range.selectNodeContents(el);
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
              } catch {}
            }, 10);
            el.addEventListener('blur', () => {
              // Trim accidental leading/trailing empty newlines added by contentEditable
              a.text = el.innerText.replace(/^\r?\n+|\r?\n+$/g, '');
              if (isEdit && el.offsetWidth > 0) {
                const baseW = a.origW || a.w || 0.04;
                a.w = Math.min(1 - a.x, Math.max(baseW, el.offsetWidth / widthPx));
              }
              if (state.editingAnnotId === a.id) state.editingAnnotId = null;
              // Auto-deselect edit-text after finishing inline typing so white handles & outline vanish cleanly!
              if (isEdit && state.selectedAnnot?.annotId === a.id) state.selectedAnnot = null;
              pushHistory('Edit text');
              renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
              emit('selection-change');
            });
            el.addEventListener('keydown', (ke) => {
              ke.stopPropagation();
              if (ke.key === 'Escape') el.blur();
            });
          }
          break;
        }
        case 'image':
        case 'signature': {
          el.classList.add('annot-obj-image');
          const img = document.createElement('img');
          img.src = a.dataUrl;
          img.draggable = false;
          el.appendChild(img);
          break;
        }
        case 'check':
          el.innerHTML = `<svg viewBox="0 0 24 24" style="width:100%;height:100%;stroke:${a.color || '#16a34a'};fill:none;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round"><polyline points="4 13 10 19 20 5"/></svg>`;
          break;
        case 'cross':
          el.innerHTML = `<svg viewBox="0 0 24 24" style="width:100%;height:100%;stroke:${a.color || '#e1251b'};fill:none;stroke-width:3.2;stroke-linecap:round"><line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/></svg>`;
          break;
        case 'dot':
          el.innerHTML = `<svg viewBox="0 0 24 24" style="width:100%;height:100%;fill:${a.color || '#111827'}"><circle cx="12" cy="12" r="8"/></svg>`;
          break;
        case 'stamp': {
          el.classList.add('annot-obj-stamp');
          el.style.color = a.color || '#16a34a';
          const fs = Math.max(8, Math.min(22 * scale, a.h * heightPx * 0.42));
          el.innerHTML = `<div style="font-size:${fs}px;line-height:1.1">${escHtml(a.text || 'APPROVED')}</div>` +
            (a.meta ? `<div style="font-size:${Math.max(6, fs * 0.42)}px;font-weight:600;letter-spacing:0.03em;margin-top:2px;opacity:0.9">${escHtml(a.meta)}</div>` : '');
          break;
        }
        case 'redact': {
          el.classList.add('annot-obj-redact');
          el.style.background = a.color || '#000000';
          el.style.color = a.textColor || '#ffffff';
          el.style.fontSize = `${Math.max(8, Math.min(13 * scale, a.h * heightPx * 0.45))}px`;
          el.textContent = a.text || '';
          el.title = 'Marked for permanent redaction (click "Apply Redactions" or Save PDF to burn permanently)';
          break;
        }
        case 'note': {
          el.classList.add('annot-obj-note');
          el.style.width = `${24}px`;
          el.style.height = `${24}px`;
          el.style.background = a.color || '#fde047';
          el.title = `${a.author || 'User'}: ${a.text || '(empty note)'}`;
          el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
          break;
        }
        case 'link': {
          el.classList.add('annot-obj-link');
          el.title = `Link → ${a.url || '(no URL set)'}`;
          break;
        }
      }

      // Click / drag handlers
      el.addEventListener('pointerdown', (e) => {
        if (state.editingAnnotId === a.id) { e.stopPropagation(); return; }
        if (state.activeTool === 'eraser') {
          e.stopPropagation();
          pageEntry.annotations = pageEntry.annotations.filter((item) => item.id !== a.id);
          pushHistory('Erase annotation');
          renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
          emit('selection-change');
          return;
        }
        if (state.activeTool !== 'select' && a.type !== 'note') return;
        e.stopPropagation();
        const alreadySelected = state.selectedAnnot && state.selectedAnnot.pageUid === pageEntry.uid && state.selectedAnnot.annotId === a.id;
        if (!alreadySelected) selectAnnot(pageEntry.uid, a.id);
        if (!a.locked) startDragMove(e, layer, pageEntry, a, widthPx, heightPx);
      });

      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (a.type === 'text' || a.type === 'edit-text') {
          state.editingAnnotId = a.id;
          state.selectedAnnot = { pageUid: pageEntry.uid, annotId: a.id };
          renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        } else if (a.type === 'note') {
          global.AcroModals?.openNoteEditor(pageEntry.uid, a.id);
        } else if (a.type === 'link') {
          global.AcroModals?.openLinkEditor(pageEntry.uid, a.id);
        }
      });

      // Selection handles
      if (isSelected && !isEditing && !a.locked && a.type !== 'note') {
        const dirs = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
        for (const dir of dirs) {
          const h = document.createElement('div');
          h.className = `handle handle-${dir}`;
          h.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            e.preventDefault();
            startResize(e, layer, pageEntry, a, dir, widthPx, heightPx);
          });
          el.appendChild(h);
        }
        if (['text', 'edit-text', 'image', 'signature', 'stamp'].includes(a.type)) {
          const rh = document.createElement('div');
          rh.className = 'handle handle-rot';
          rh.title = 'Rotate';
          rh.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            e.preventDefault();
            startRotate(e, el, pageEntry, a, widthPx, heightPx);
          });
          el.appendChild(rh);
        }
      }

      layer.appendChild(el);
    }
  }

  function selectAnnot(pageUid, annotId) {
    state.selectedAnnot = annotId ? { pageUid, annotId } : null;
    emit('selection-change');
    emit('render-all-annots');
  }

  function startDragMove(ev, layer, pageEntry, annot, widthPx, heightPx) {
    const startPt = getPointerNorm(ev, layer);
    const origX = annot.x, origY = annot.y;
    const origX1 = annot.x1, origY1 = annot.y1, origX2 = annot.x2, origY2 = annot.y2;
    const origPts = annot.points ? annot.points.map((p) => ({ ...p })) : null;
    let moved = false;

    const onMove = (me) => {
      const pt = getPointerNorm(me, layer);
      const dx = pt.x - startPt.x;
      const dy = pt.y - startPt.y;
      if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) moved = true;
      annot.x = Math.max(-0.2, Math.min(0.98, origX + dx));
      annot.y = Math.max(-0.2, Math.min(0.98, origY + dy));
      if (origPts) {
        annot.points = origPts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
      if (typeof origX1 === 'number') {
        annot.x1 = origX1 + dx; annot.y1 = origY1 + dy;
        annot.x2 = origX2 + dx; annot.y2 = origY2 + dy;
      }
      renderAnnotationsOnPage(layer.closest('.page-wrapper'), pageEntry, widthPx, heightPx);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) pushHistory('Move object');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startResize(ev, layer, pageEntry, annot, dir, widthPx, heightPx) {
    const startPt = getPointerNorm(ev, layer);
    const ox = annot.x, oy = annot.y, ow = annot.w || 0.1, oh = annot.h || 0.04;
    const lockAspect = (annot.type === 'image' || annot.type === 'signature') && !ev.shiftKey;
    const aspect = ow / Math.max(0.001, oh);

    const onMove = (me) => {
      const pt = getPointerNorm(me, layer);
      const dx = pt.x - startPt.x;
      const dy = pt.y - startPt.y;
      let nx = ox, ny = oy, nw = ow, nh = oh;
      if (dir.includes('e')) nw = Math.max(0.015, ow + dx);
      if (dir.includes('s')) nh = Math.max(0.012, oh + dy);
      if (dir.includes('w')) { nw = Math.max(0.015, ow - dx); nx = ox + (ow - nw); }
      if (dir.includes('n')) { nh = Math.max(0.012, oh - dy); ny = oy + (oh - nh); }
      if (lockAspect && (dir.length === 2)) {
        const pxRatio = widthPx / heightPx;
        nh = (nw * pxRatio) / (aspect * pxRatio);
        if (dir.includes('n')) ny = oy + (oh - nh);
      }
      annot.x = nx; annot.y = ny; annot.w = nw; annot.h = nh;
      renderAnnotationsOnPage(layer.closest('.page-wrapper'), pageEntry, widthPx, heightPx);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      pushHistory('Resize object');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function startRotate(ev, el, pageEntry, annot, widthPx, heightPx) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const startAng = Math.atan2(ev.clientY - cy, ev.clientX - cx);
    const origRot = annot.rotation || 0;
    const onMove = (me) => {
      const ang = Math.atan2(me.clientY - cy, me.clientX - cx);
      let deg = origRot + ((ang - startAng) * 180) / Math.PI;
      if (me.shiftKey) deg = Math.round(deg / 15) * 15;
      annot.rotation = Math.round(deg);
      el.style.transform = `rotate(${annot.rotation}deg)`;
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      pushHistory('Rotate object');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  /* ===================== Bind Drawing / Placement Tool Handlers on Page ===================== */
  function attachLayerInteractions(wrapper, pageEntry, widthPx, heightPx) {
    const layer = wrapper.querySelector('.annot-layer');
    const previewSvg = wrapper.querySelector('.draw-preview-svg');
    if (!layer) return;

    layer.onpointerdown = (ev) => {
      const tool = state.activeTool;
      if (tool === 'hand') return;
      if (tool === 'select') {
        if (ev.target === layer) {
          state.selectedAnnot = null;
          state.editingAnnotId = null;
          emit('selection-change');
          emit('render-all-annots');
        }
        return;
      }

      ev.stopPropagation();
      const pt = getPointerNorm(ev, layer);
      const tp = state.toolProps;

      // Single-click placement tools
      if (tool === 'text') {
        const annot = {
          id: uid('txt'), type: 'text',
          x: pt.x, y: pt.y, w: 0.28, h: 0.05,
          text: 'Type text here',
          fontFamily: tp.fontFamily, fontSize: tp.fontSize, color: tp.color,
          bgColor: tp.bgColor, borderColor: tp.borderColor, borderWidth: tp.borderWidth,
          bold: tp.bold, italic: tp.italic, align: tp.align, opacity: tp.opacity, rotation: 0,
        };
        pageEntry.annotations.push(annot);
        pushHistory('Add text');
        state.selectedAnnot = { pageUid: pageEntry.uid, annotId: annot.id };
        state.editingAnnotId = annot.id;
        state.activeTool = 'select';
        emit('tool-change', { keepEditing: true });
        renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        emit('selection-change');
        return;
      }

      if (tool === 'place-form' && state.pendingFormField) {
        const pf = state.pendingFormField;
        const w = pf.type === 'checkbox' ? 0.032 : pf.type === 'textarea' ? 0.45 : 0.32;
        const h = pf.type === 'checkbox' ? 0.024 : pf.type === 'textarea' ? 0.11 : 0.038;
        if (!Array.isArray(state.customFormFields)) state.customFormFields = [];
        state.customFormFields.push({
          id: uid('cf'),
          pageUid: pageEntry.uid,
          fieldName: pf.fieldName,
          type: pf.type,
          x: Math.max(0.01, Math.min(1 - w - 0.01, pt.x - w / 2)),
          y: Math.max(0.01, Math.min(1 - h - 0.01, pt.y - h / 2)),
          w, h,
          defaultValue: pf.defaultValue,
          options: pf.options || [],
        });
        pushHistory(`Place form field (${pf.fieldName})`);
        state.pendingFormField = null;
        state.activeTool = 'select';
        emit('tool-change');
        global.AcroApp?.toast(`Placed native ${pf.type} field "${pf.fieldName}"!`, 'success');
        return;
      }

      if (tool === 'note') {
        const annot = {
          id: uid('note'), type: 'note',
          x: pt.x, y: pt.y, w: 24 / widthPx, h: 24 / heightPx,
          color: tp.noteColor, author: state.author, text: '',
          createdAt: new Date().toLocaleString(),
        };
        pageEntry.annotations.push(annot);
        pushHistory('Add sticky note');
        renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        emit('selection-change');
        global.AcroModals?.openNoteEditor(pageEntry.uid, annot.id);
        return;
      }

      if (['check', 'cross', 'dot'].includes(tool)) {
        const sz = 0.032;
        const annot = {
          id: uid(tool), type: tool,
          x: pt.x - sz / 2, y: pt.y - (sz * widthPx) / (2 * heightPx),
          w: sz, h: (sz * widthPx) / heightPx,
          color: tool === 'check' ? '#16a34a' : tool === 'cross' ? '#e1251b' : '#111827',
          opacity: 1,
        };
        pageEntry.annotations.push(annot);
        pushHistory(`Add ${tool}`);
        renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        return;
      }

      if (tool === 'stamp') {
        const preset = state.pendingStampPreset || { text: tp.stampText || 'APPROVED', color: tp.stampColor || '#16a34a', meta: tp.stampIncludeMeta };
        const metaStr = preset.meta ? `${state.author} • ${new Date().toLocaleDateString()}` : '';
        const w = 0.24, h = metaStr ? 0.072 : 0.056;
        const annot = {
          id: uid('stamp'), type: 'stamp',
          x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
          y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
          w, h,
          text: preset.text, color: preset.color, meta: metaStr,
          opacity: 0.92, rotation: -8,
        };
        pageEntry.annotations.push(annot);
        pushHistory('Place stamp');
        state.selectedAnnot = { pageUid: pageEntry.uid, annotId: annot.id };
        state.activeTool = 'select';
        emit('tool-change');
        renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        emit('selection-change');
        return;
      }

      if ((tool === 'sign' || tool === 'image') && state.pendingImageStamp) {
        const img = state.pendingImageStamp;
        const aspect = (img.w || 220) / (img.h || 80);
        const w = tool === 'sign' ? 0.24 : 0.28;
        const h = Math.min(0.5, (w * widthPx) / (aspect * heightPx));
        const annot = {
          id: uid(tool), type: tool === 'sign' ? 'signature' : 'image',
          x: Math.max(0, Math.min(1 - w, pt.x - w / 2)),
          y: Math.max(0, Math.min(1 - h, pt.y - h / 2)),
          w, h, dataUrl: img.dataUrl, opacity: 1, rotation: 0,
        };
        pageEntry.annotations.push(annot);
        pushHistory(tool === 'sign' ? 'Place signature' : 'Insert image');
        state.pendingImageStamp = null;
        state.selectedAnnot = { pageUid: pageEntry.uid, annotId: annot.id };
        state.activeTool = 'select';
        emit('tool-change');
        renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
        emit('selection-change');
        return;
      }

      // Freehand Draw tool
      if (tool === 'draw') {
        const points = [{ x: pt.x, y: pt.y }];
        previewSvg.setAttribute('viewBox', `0 0 ${widthPx} ${heightPx}`);
        const pEl = makeSvgEl('path', {
          fill: 'none', stroke: tp.drawColor, 'stroke-width': tp.drawWidth,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: tp.drawOpacity,
        });
        previewSvg.innerHTML = '';
        previewSvg.appendChild(pEl);

        const onMove = (me) => {
          const mp = getPointerNorm(me, layer);
          points.push({ x: mp.x, y: mp.y });
          pEl.setAttribute('d', points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * widthPx} ${p.y * heightPx}`).join(' '));
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          previewSvg.innerHTML = '';
          if (points.length > 1) {
            const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
            const annot = {
              id: uid('draw'), type: 'draw',
              x: Math.min(...xs), y: Math.min(...ys),
              w: Math.max(0.01, Math.max(...xs) - Math.min(...xs)),
              h: Math.max(0.01, Math.max(...ys) - Math.min(...ys)),
              points, strokeColor: tp.drawColor, strokeWidth: tp.drawWidth, opacity: tp.drawOpacity,
            };
            pageEntry.annotations.push(annot);
            pushHistory('Freehand draw');
            renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        return;
      }

      // Drag-box tools: highlight, underline, strike, rect, ellipse, line, arrow, redact, link
      const dragTools = ['highlight', 'underline', 'strike', 'rect', 'ellipse', 'line', 'arrow', 'redact', 'link'];
      if (dragTools.includes(tool)) {
        previewSvg.setAttribute('viewBox', `0 0 ${widthPx} ${heightPx}`);
        previewSvg.innerHTML = '';
        let prevEl;
        if (tool === 'line' || tool === 'arrow') {
          prevEl = makeSvgEl('line', { x1: pt.x * widthPx, y1: pt.y * heightPx, x2: pt.x * widthPx, y2: pt.y * heightPx, stroke: tp.strokeColor, 'stroke-width': tp.strokeWidth });
        } else if (tool === 'ellipse') {
          prevEl = makeSvgEl('ellipse', { cx: pt.x * widthPx, cy: pt.y * heightPx, rx: 1, ry: 1, fill: tp.fillColor === 'transparent' ? 'none' : tp.fillColor, stroke: tp.strokeColor, 'stroke-width': tp.strokeWidth });
        } else {
          const fill = tool === 'highlight' ? tp.highlightColor : tool === 'redact' ? tp.redactColor : tool === 'link' ? 'rgba(47,129,247,0.18)' : (tp.fillColor === 'transparent' ? 'none' : tp.fillColor);
          const stroke = tool === 'redact' ? '#ef4444' : tool === 'link' ? '#2f81f7' : tool === 'highlight' ? 'none' : tp.strokeColor;
          prevEl = makeSvgEl('rect', {
            x: pt.x * widthPx, y: pt.y * heightPx, width: 1, height: 1,
            fill, 'fill-opacity': tool === 'highlight' ? tp.highlightOpacity : tool === 'redact' ? 0.88 : 1,
            stroke, 'stroke-width': tool === 'redact' || tool === 'link' ? 1.5 : tp.strokeWidth,
            'stroke-dasharray': tool === 'redact' || tool === 'link' ? '4,3' : '',
          });
        }
        previewSvg.appendChild(prevEl);
        let curPt = pt;

        const onMove = (me) => {
          curPt = getPointerNorm(me, layer);
          if (tool === 'line' || tool === 'arrow') {
            prevEl.setAttribute('x2', curPt.x * widthPx);
            prevEl.setAttribute('y2', curPt.y * heightPx);
          } else {
            const rx = Math.min(pt.x, curPt.x) * widthPx;
            const ry = Math.min(pt.y, curPt.y) * heightPx;
            const rw = Math.max(2, Math.abs(curPt.x - pt.x) * widthPx);
            const rh = Math.max(2, Math.abs(curPt.y - pt.y) * heightPx);
            if (tool === 'ellipse') {
              prevEl.setAttribute('cx', rx + rw / 2); prevEl.setAttribute('cy', ry + rh / 2);
              prevEl.setAttribute('rx', rw / 2); prevEl.setAttribute('ry', rh / 2);
            } else {
              prevEl.setAttribute('x', rx); prevEl.setAttribute('y', ry);
              prevEl.setAttribute('width', rw); prevEl.setAttribute('height', rh);
            }
          }
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          previewSvg.innerHTML = '';
          const x = Math.min(pt.x, curPt.x);
          const y = Math.min(pt.y, curPt.y);
          const w = Math.abs(curPt.x - pt.x);
          const h = Math.abs(curPt.y - pt.y);
          if (w < 0.008 && h < 0.008) return;

          const annot = { id: uid(tool), type: tool, x, y, w, h, opacity: tp.opacity };
          if (tool === 'highlight') { annot.color = tp.highlightColor; annot.opacity = tp.highlightOpacity; }
          else if (tool === 'underline') { annot.color = '#2563eb'; annot.strokeWidth = 2; }
          else if (tool === 'strike') { annot.color = '#ef4444'; annot.strokeWidth = 2; }
          else if (tool === 'rect' || tool === 'ellipse') { annot.strokeColor = tp.strokeColor; annot.fillColor = tp.fillColor; annot.strokeWidth = tp.strokeWidth; annot.dash = tp.dash; }
          else if (tool === 'line' || tool === 'arrow') {
            annot.x1 = pt.x; annot.y1 = pt.y; annot.x2 = curPt.x; annot.y2 = curPt.y;
            annot.strokeColor = tp.strokeColor; annot.strokeWidth = tp.strokeWidth; annot.dash = tp.dash;
          } else if (tool === 'redact') {
            annot.color = tp.redactColor; annot.text = tp.redactText; annot.textColor = tp.redactTextColor; annot.opacity = 1;
          } else if (tool === 'link') {
            annot.url = '';
          }

          pageEntry.annotations.push(annot);
          pushHistory(`Add ${tool}`);
          renderAnnotationsOnPage(wrapper, pageEntry, widthPx, heightPx);
          emit('selection-change');
          if (tool === 'link') global.AcroModals?.openLinkEditor(pageEntry.uid, annot.id);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      }
    };
  }

  /* ===================== Interactive Crop Box Overlay ===================== */
  function renderCropOverlay(wrapper, pageEntry) {
    let existing = wrapper.querySelector('.crop-overlay');
    if (existing) existing.remove();
    if (state.activeTool !== 'crop' || pageEntry.uid !== state.pages[state.currentPageIndex]?.uid) return;

    const overlay = document.createElement('div');
    overlay.className = 'crop-overlay';
    const box = pageEntry.cropBox ? { ...pageEntry.cropBox } : { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };

    const cropEl = document.createElement('div');
    cropEl.className = 'crop-box';
    const syncBox = () => {
      cropEl.style.left = `${box.x * 100}%`;
      cropEl.style.top = `${box.y * 100}%`;
      cropEl.style.width = `${box.w * 100}%`;
      cropEl.style.height = `${box.h * 100}%`;
    };
    syncBox();

    // Corner handles for crop
    for (const dir of ['nw', 'ne', 'sw', 'se']) {
      const h = document.createElement('div');
      h.className = `handle handle-${dir}`;
      h.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        const st = getPointerNorm(e, overlay);
        const ob = { ...box };
        const om = (me) => {
          const mp = getPointerNorm(me, overlay);
          const dx = mp.x - st.x, dy = mp.y - st.y;
          if (dir.includes('e')) box.w = Math.max(0.1, Math.min(1 - ob.x, ob.w + dx));
          if (dir.includes('s')) box.h = Math.max(0.1, Math.min(1 - ob.y, ob.h + dy));
          if (dir.includes('w')) { const nw = Math.max(0.1, ob.w - dx); box.x = Math.max(0, ob.x + ob.w - nw); box.w = ob.x + ob.w - box.x; }
          if (dir.includes('n')) { const nh = Math.max(0.1, ob.h - dy); box.y = Math.max(0, ob.y + ob.h - nh); box.h = ob.y + ob.h - box.y; }
          syncBox();
        };
        const ou = () => { window.removeEventListener('pointermove', om); window.removeEventListener('pointerup', ou); };
        window.addEventListener('pointermove', om);
        window.addEventListener('pointerup', ou);
      });
      cropEl.appendChild(h);
    }

    const bar = document.createElement('div');
    bar.className = 'crop-actions-bar';
    bar.innerHTML = `
      <button class="mini-btn mini-btn-primary" data-crop="page">Apply to Page</button>
      <button class="mini-btn" data-crop="all">Apply to All</button>
      <button class="mini-btn" data-crop="reset">Reset</button>
      <button class="mini-btn" data-crop="cancel">Cancel</button>
    `;
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('click', (e) => {
      const action = e.target.closest('button')?.dataset.crop;
      if (!action) return;
      if (action === 'page') { pageEntry.cropBox = { ...box }; pushHistory('Crop page'); global.AcroApp?.toast('Crop applied — will take effect in saved PDF', 'success'); }
      else if (action === 'all') { state.pages.forEach((p) => { p.cropBox = { ...box }; }); pushHistory('Crop all pages'); global.AcroApp?.toast('Crop applied to all pages', 'success'); }
      else if (action === 'reset') { pageEntry.cropBox = null; pushHistory('Reset crop'); global.AcroApp?.toast('Crop reset', 'info'); }
      state.activeTool = 'select';
      emit('tool-change');
      overlay.remove();
    });
    cropEl.appendChild(bar);
    overlay.appendChild(cropEl);
    wrapper.appendChild(overlay);
  }

  /* ===================== Search Highlight Layer ===================== */
  function renderSearchHighlights(wrapper, pageUid) {
    const layer = wrapper.querySelector('.search-highlight-layer');
    if (!layer) return;
    layer.innerHTML = '';
    if (!state.searchQuery) return;
    state.searchMatches.forEach((m, idx) => {
      if (m.pageUid !== pageUid) return;
      const d = document.createElement('div');
      d.className = 'search-hl' + (idx === state.searchActiveIdx ? ' active' : '');
      Object.assign(d.style, {
        left: `${m.x * 100}%`, top: `${m.y * 100}%`,
        width: `${Math.max(m.w * 100, 1)}%`, height: `${Math.max(m.h * 100, 1.2)}%`,
      });
      layer.appendChild(d);
    });
  }

  global.CanvasEditor = {
    clearPageCaches,
    renderEffectsPreview,
    populateEditTextLayer,
    populateFormFieldsLayer,
    renderAnnotationsOnPage,
    attachLayerInteractions,
    renderCropOverlay,
    renderSearchHighlights,
    selectAnnot,
  };
})(window);
