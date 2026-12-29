/* AcroStudio Pro — Central State, Undo/Redo History & Persistence */
(function (global) {
  'use strict';

  const STORAGE_KEY_SIGS = 'acrostudio_signatures_v1';
  const STORAGE_KEY_THEME = 'acrostudio_theme_v1';
  const STORAGE_KEY_RECENT = 'acrostudio_recent_v1';
  const STORAGE_KEY_AUTHOR = 'acrostudio_author_v1';

  let _uidCounter = 1;
  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${(_uidCounter++).toString(36)}`;
  }

  function safeJsonParse(str, fallback) {
    try { return JSON.parse(str) ?? fallback; } catch { return fallback; }
  }

  function createDefaultEffects() {
    return {
      watermark: {
        enabled: false,
        type: 'text', // 'text' | 'image'
        text: 'CONFIDENTIAL',
        imageDataUrl: null,
        color: '#e1251b',
        opacity: 0.22,
        fontSize: 54,
        angle: -38,
        tile: false,
        layer: 'over', // 'over' | 'under'
        range: 'all', // 'all' | 'odd' | 'even' | custom
      },
      headerFooter: {
        enabled: false,
        topLeft: '',
        topCenter: '',
        topRight: '',
        bottomLeft: '{title}',
        bottomCenter: 'Page {page} of {total}',
        bottomRight: '{date}',
        fontSize: 9,
        color: '#334155',
        margin: 26,
        batesPrefix: 'DOC-',
        batesStart: 1,
        batesDigits: 6,
        range: 'all',
      },
      background: {
        enabled: false,
        color: '#fffef5',
        opacity: 1,
        range: 'all',
      },
    };
  }

  function createDefaultMetadata() {
    return {
      title: '',
      author: '',
      subject: '',
      keywords: '',
      creator: 'AcroStudio Pro',
      producer: 'AcroStudio Pro',
      creationDate: null,
      modDate: null,
      pdfVersion: '1.7',
      isEncrypted: false,
    };
  }

  function createDefaultToolProps() {
    return {
      fontFamily: 'Helvetica',
      fontSize: 14,
      color: '#111827',
      bgColor: 'transparent',
      borderColor: 'transparent',
      borderWidth: 0,
      bold: false,
      italic: false,
      align: 'left',
      opacity: 1,
      strokeColor: '#e1251b',
      fillColor: 'transparent',
      strokeWidth: 2.5,
      dash: false,
      highlightColor: '#fde047',
      highlightOpacity: 0.4,
      drawColor: '#e1251b',
      drawWidth: 3,
      drawOpacity: 1,
      redactColor: '#000000',
      redactText: '',
      redactTextColor: '#ffffff',
      stampText: 'APPROVED',
      stampColor: '#16a34a',
      stampIncludeMeta: true,
      noteColor: '#fde047',
    };
  }

  const state = {
    hasDoc: false,
    fileName: 'Untitled.pdf',
    fileSizeBytes: 0,
    dirty: false,

    // Multi-source PDF registry: sourceId -> { id, bytes: Uint8Array, pdfJsDoc, password, name }
    sources: new Map(),

    // Ordered logical pages
    // { uid, sourceId, sourcePageIndex (0-based), rotation (0/90/180/270), cropBox: null|{x,y,w,h}, widthPt, heightPt, blank, annotations: [] }
    pages: [],

    // Navigation & View
    currentPageIndex: 0,
    zoom: 1.0,
    viewMode: 'continuous', // 'continuous' | 'single' | 'two'
    nightRead: false,
    leftCollapsed: false,
    rightCollapsed: false,
    activeSidepanel: 'thumbnails',

    // Modes & Tools
    activeMode: 'comment', // 'comment'|'edit'|'sign'|'organize'|'redact'|'enhance'
    activeTool: 'select',
    toolProps: createDefaultToolProps(),
    selectedAnnot: null, // { pageUid, annotId }
    editingAnnotId: null,
    pendingImageStamp: null, // { dataUrl, kind: 'image'|'signature', w, h }
    pendingStampPreset: null,

    // AcroForm interactive values
    formValues: {},
    formFieldsMeta: [], // populated per source page
    customFormFields: [], // user-created native AcroForm fields from Form Builder
    customBookmarks: [],  // user-created PDF Outline bookmarks
    flattenFormsOnExport: false,

    // Document-wide effects & metadata
    effects: createDefaultEffects(),
    metadata: createDefaultMetadata(),

    // Organize Pages selection
    orgSelected: new Set(),
    orgLastClicked: null,

    // Search
    searchQuery: '',
    searchCaseSensitive: false,
    searchMatches: [], // { pageIndex, pageUid, x, y, w, h, snippet, text }
    searchActiveIdx: -1,

    // Undo / Redo
    history: [],
    historyIndex: -1,
    maxHistory: 50,

    // User preferences
    author: localStorage.getItem(STORAGE_KEY_AUTHOR) || 'User',
    theme: localStorage.getItem(STORAGE_KEY_THEME) || 'light',
    savedSignatures: safeJsonParse(localStorage.getItem(STORAGE_KEY_SIGS), []),
    recentFiles: safeJsonParse(localStorage.getItem(STORAGE_KEY_RECENT), []),
  };

  function deepClone(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(obj); } catch {}
    }
    return JSON.parse(JSON.stringify(obj));
  }

  function snapshot() {
    return {
      pages: deepClone(state.pages),
      effects: deepClone(state.effects),
      metadata: deepClone(state.metadata),
      formValues: deepClone(state.formValues),
      currentPageIndex: state.currentPageIndex,
    };
  }

  function pushHistory(label = 'Edit') {
    const snap = snapshot();
    snap._label = label;
    if (state.historyIndex < state.history.length - 1) {
      state.history = state.history.slice(0, state.historyIndex + 1);
    }
    state.history.push(snap);
    if (state.history.length > state.maxHistory) {
      state.history.shift();
    } else {
      state.historyIndex++;
    }
    state.dirty = true;
    emit('history');
  }

  function resetHistory() {
    state.history = [snapshot()];
    state.historyIndex = 0;
    state.dirty = false;
    emit('history');
  }

  function applySnapshot(snap) {
    state.pages = deepClone(snap.pages);
    state.effects = deepClone(snap.effects);
    state.metadata = deepClone(snap.metadata);
    state.formValues = deepClone(snap.formValues);
    state.currentPageIndex = Math.min(Math.max(0, snap.currentPageIndex), Math.max(0, state.pages.length - 1));
    state.selectedAnnot = null;
    state.editingAnnotId = null;
    state.dirty = true;
    emit('history');
  }

  function undo() {
    if (state.historyIndex <= 0) return false;
    state.historyIndex--;
    applySnapshot(state.history[state.historyIndex]);
    return true;
  }

  function redo() {
    if (state.historyIndex >= state.history.length - 1) return false;
    state.historyIndex++;
    applySnapshot(state.history[state.historyIndex]);
    return true;
  }

  function canUndo() { return state.historyIndex > 0; }
  function canRedo() { return state.historyIndex < state.history.length - 1; }

  // Event bus
  const _listeners = new Map();
  function on(evt, fn) {
    if (!_listeners.has(evt)) _listeners.set(evt, new Set());
    _listeners.get(evt).add(fn);
    return () => _listeners.get(evt)?.delete(fn);
  }
  function emit(evt, payload) {
    _listeners.get(evt)?.forEach((fn) => {
      try { fn(payload); } catch (e) { console.error(e); }
    });
  }

  // Persistence helpers
  function saveSignatures() {
    try { localStorage.setItem(STORAGE_KEY_SIGS, JSON.stringify(state.savedSignatures.slice(0, 12))); } catch {}
  }
  function addSavedSignature(dataUrl, label = 'Signature') {
    state.savedSignatures.unshift({ id: uid('sig'), dataUrl, label, createdAt: Date.now() });
    state.savedSignatures = state.savedSignatures.slice(0, 12);
    saveSignatures();
  }
  function deleteSavedSignature(id) {
    state.savedSignatures = state.savedSignatures.filter((s) => s.id !== id);
    saveSignatures();
  }

  function saveTheme(theme) {
    state.theme = theme;
    try { localStorage.setItem(STORAGE_KEY_THEME, theme); } catch {}
    document.documentElement.setAttribute('data-theme', theme);
  }

  function recordRecentFile(name, pages, sizeBytes) {
    state.recentFiles = state.recentFiles.filter((r) => r.name !== name);
    state.recentFiles.unshift({ name, pages, sizeBytes, at: Date.now() });
    state.recentFiles = state.recentFiles.slice(0, 6);
    try { localStorage.setItem(STORAGE_KEY_RECENT, JSON.stringify(state.recentFiles)); } catch {}
  }

  function setAuthor(name) {
    state.author = (name || 'User').trim() || 'User';
    try { localStorage.setItem(STORAGE_KEY_AUTHOR, state.author); } catch {}
  }

  function getPage(pageUid) {
    return state.pages.find((p) => p.uid === pageUid) || null;
  }
  function getCurrentPage() {
    return state.pages[state.currentPageIndex] || null;
  }
  function getAnnotation(pageUid, annotId) {
    const p = getPage(pageUid);
    if (!p) return null;
    return p.annotations.find((a) => a.id === annotId) || null;
  }
  function countAllAnnotations(filterType) {
    let n = 0;
    for (const p of state.pages) {
      for (const a of p.annotations) {
        if (!filterType || a.type === filterType) n++;
      }
    }
    return n;
  }

  // Shared on-demand script loader for heavy optional vendor libs (keeps initial mobile load fast!)
  const _loadedScripts = new Map();
  function loadScriptOnce(src) {
    if (_loadedScripts.has(src)) return _loadedScripts.get(src);
    const p = new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        _loadedScripts.delete(src);
        reject(new Error(`Failed to load ${src}`));
      };
      document.head.appendChild(s);
    });
    _loadedScripts.set(src, p);
    return p;
  }

  global.AcroLoader = {
    loadScriptOnce,
    ensureMammoth: () => global.mammoth ? Promise.resolve() : loadScriptOnce('vendor/mammoth.browser.min.js'),
    ensureXlsx: () => global.XLSX ? Promise.resolve() : loadScriptOnce('vendor/xlsx.full.min.js'),
    ensureQrious: () => global.QRious ? Promise.resolve() : loadScriptOnce('vendor/qrious.min.js'),
  };

  global.AcroState = {
    state,
    uid,
    deepClone,
    createDefaultEffects,
    createDefaultMetadata,
    createDefaultToolProps,
    pushHistory,
    resetHistory,
    undo,
    redo,
    canUndo,
    canRedo,
    on,
    emit,
    addSavedSignature,
    deleteSavedSignature,
    saveTheme,
    recordRecentFile,
    setAuthor,
    getPage,
    getCurrentPage,
    getAnnotation,
    countAllAnnotations,
  };
})(window);
