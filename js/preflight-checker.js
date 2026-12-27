/* AcroStudio Pro — Accessibility (PDF/UA Basics) & Print Preflight Checker */
(function (global) {
  'use strict';

  const { state } = global.AcroState;
  const Modals = global.AcroModals;
  const Engine = global.PdfEngine;

  async function runPreflightAudit() {
    const checks = [];
    const total = state.pages.length;

    // 1. Document Title (Accessibility / PDF/UA)
    const hasTitle = !!(state.metadata?.title && state.metadata.title.trim());
    checks.push({
      id: 'title',
      status: hasTitle ? 'pass' : 'warn',
      title: 'Document Title Metadata',
      detail: hasTitle ? `Title set: "${state.metadata.title}"` : 'Missing PDF title — screen readers rely on a clear document title.',
      fixLabel: hasTitle ? null : 'Edit Metadata',
      fix: () => { Modals.closeModal(); Modals.openMetadataModal(); },
    });

    // 2. Searchable Text / Scanned Pages Check
    let unsearchable = [];
    for (let i = 0; i < total; i++) {
      const pe = state.pages[i];
      if (pe.blank) continue;
      const src = state.sources.get(pe.sourceId);
      const { runs } = await Engine.getPageTextRunsWithOcr(pe, src);
      if (!runs || runs.length === 0) unsearchable.push(i + 1);
    }
    checks.push({
      id: 'ocr',
      status: unsearchable.length === 0 ? 'pass' : 'fail',
      title: 'Searchable & Screen-Readable Text',
      detail: unsearchable.length === 0
        ? `All ${total} page(s) contain selectable/OCR text.`
        : `Page(s) ${unsearchable.slice(0, 8).join(', ')} appear image-only (no selectable text). Run OCR!`,
      fixLabel: unsearchable.length ? 'Run OCR' : null,
      fix: () => { Modals.closeModal(); Modals.openOcrModal(); },
    });

    // 3. Bookmarks / Navigation Outline (for 3+ page PDFs)
    const hasCustomBm = (state.customBookmarks || []).length > 0;
    const hasOutline = document.querySelectorAll('#outline-list .outline-item').length > 0;
    if (total >= 3) {
      checks.push({
        id: 'bookmarks',
        status: (hasCustomBm || hasOutline) ? 'pass' : 'warn',
        title: 'Navigation Bookmarks / Outline',
        detail: (hasCustomBm || hasOutline)
          ? 'Navigation bookmarks are present for multi-page PDF.'
          : `${total}-page PDF has no bookmarks — adding bookmarks improves accessibility & navigation.`,
        fixLabel: (hasCustomBm || hasOutline) ? null : 'Add Bookmarks',
        fix: () => { Modals.closeModal(); global.AcroAdvanced?.openBookmarkEditorModal(); },
      });
    }

    // 4. Consistent Page Sizes & Orientation
    const dims = state.pages.map((p) => `${Math.round(p.widthPt || 0)}×${Math.round(p.heightPt || 0)}`);
    const uniqDims = [...new Set(dims)];
    checks.push({
      id: 'dims',
      status: uniqDims.length === 1 ? 'pass' : 'warn',
      title: 'Consistent Page Dimensions',
      detail: uniqDims.length === 1
        ? `All pages match (${Math.round((state.pages[0].widthPt || 0) * 0.3528)} × ${Math.round((state.pages[0].heightPt || 0) * 0.3528)} mm).`
        : `Mixed page sizes detected: ${uniqDims.slice(0, 4).join(', ')} pt.`,
      fixLabel: uniqDims.length > 1 ? 'Resize to A4' : null,
      fix: () => { Modals.closeModal(); Modals.openPrintToolsModal(); },
    });

    // 5. Pending Unapplied Redactions Check
    const pendingRedacts = global.AcroState.countAllAnnotations('redact');
    checks.push({
      id: 'redact',
      status: pendingRedacts === 0 ? 'pass' : 'warn',
      title: 'Unapplied Redaction Marks',
      detail: pendingRedacts === 0
        ? 'No pending unapplied redaction boxes.'
        : `${pendingRedacts} redaction mark(s) pending — click "Apply Redactions & Save" to permanently strip text.`,
      fixLabel: pendingRedacts ? 'Apply & Save' : null,
      fix: () => { Modals.closeModal(); global.AcroApp?.savePdf({ applyRedactions: true }); },
    });

    // 6. Privacy Metadata Check
    const leakyMeta = [state.metadata?.author, state.metadata?.subject, state.metadata?.keywords].filter(Boolean).length;
    checks.push({
      id: 'privacy',
      status: leakyMeta === 0 ? 'pass' : 'info',
      title: 'Privacy & Hidden Metadata',
      detail: leakyMeta === 0
        ? 'No Author, Subject, or Keyword metadata detected.'
        : `Contains ${leakyMeta} metadata field(s) (Author/Subject/Keywords). Consider sanitizing before public sharing.`,
      fixLabel: leakyMeta ? 'Sanitize' : null,
      fix: () => { Modals.closeModal(); Modals.openMetadataModal(); },
    });

    const passCount = checks.filter((c) => c.status === 'pass').length;
    const score = Math.round((passCount / checks.length) * 100);
    return { checks, score };
  }

  async function openPreflightModal() {
    if (!state.hasDoc) return global.AcroApp?.toast('Open a PDF first', 'warning');
    global.AcroApp?.setLoading(true, 'Running Accessibility & Print Preflight audit...');
    let audit;
    try {
      audit = await runPreflightAudit();
    } finally {
      global.AcroApp?.setLoading(false);
    }

    const iconFor = (s) => s === 'pass' ? 'check-circle-2' : s === 'fail' ? 'x-circle' : s === 'warn' ? 'alert-triangle' : 'info';
    const colorFor = (s) => s === 'pass' ? '#4ade80' : s === 'fail' ? '#f87171' : s === 'warn' ? '#fbbf24' : '#60a5fa';

    const body = `
      <div class="stats-compare" style="grid-template-columns:1fr auto">
        <div style="text-align:left">
          <div class="muted-sm">Accessibility &amp; Print Readiness Score</div>
          <strong style="font-size:24px;color:${audit.score >= 80 ? '#4ade80' : audit.score >= 55 ? '#fbbf24' : '#f87171'}">${audit.score} / 100</strong>
        </div>
        <span class="muted-sm">${state.pages.length} page(s) • ${Engine.formatBytes(state.fileSizeBytes)}</span>
      </div>
      <div class="file-list">
        ${audit.checks.map((c, idx) => `
          <div class="file-list-item" style="cursor:default">
            <i data-lucide="${iconFor(c.status)}" style="color:${colorFor(c.status)}"></i>
            <div class="file-list-info">
              <strong>${c.title}</strong>
              <span>${c.detail}</span>
            </div>
            ${c.fixLabel ? `<button class="mini-btn" data-pfix="${idx}">${c.fixLabel}</button>` : ''}
          </div>
        `).join('')}
      </div>
      <div class="form-hint">Basic offline PDF/UA &amp; print readiness audit. For certified PDF/UA compliance, validate with PAC or Adobe Acrobat Pro desktop.</div>
    `;
    const root = Modals.openModal('Accessibility & Print Preflight Check', body, '<button class="mini-btn" id="pf-close">Close</button>', 'modal-lg');
    root.querySelector('#pf-close').onclick = Modals.closeModal;
    root.querySelectorAll('[data-pfix]').forEach((btn) => {
      btn.onclick = () => audit.checks[Number(btn.dataset.pfix)].fix?.();
    });
  }

  global.AcroPreflight = { openPreflightModal };
})(window);
