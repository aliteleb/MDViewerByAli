(function () {
  'use strict';

  const tabsList = document.getElementById('tabs-list');
  const btnTabsLeft = document.getElementById('btn-tabs-left');
  const btnTabsRight = document.getElementById('btn-tabs-right');
  const welcomeView = document.getElementById('welcome-view');
  const workspace = document.getElementById('workspace');
  const tocSidebar = document.getElementById('toc-sidebar');
  const tabOutline = document.getElementById('tab-outline');
  const tabFiles = document.getElementById('tab-files');
  const tabSearch = document.getElementById('tab-search');
  const searchPanel = document.getElementById('search-panel');
  const searchInput = document.getElementById('search-input');
  const searchStatus = document.getElementById('search-status');
  const searchResults = document.getElementById('search-results');
  const tocNav = document.getElementById('toc-nav');
  const filesPanel = document.getElementById('files-panel');
  const filesFolderName = document.getElementById('files-folder-name');
  const filesFilterWrap = document.getElementById('files-filter-wrap');
  const filesFilter = document.getElementById('files-filter');
  const filesTree = document.getElementById('files-tree');
  const btnFilesRefresh = document.getElementById('btn-files-refresh');
  const btnFilesOpen = document.getElementById('btn-files-open');
  const btnOpenFolder = document.getElementById('btn-open-folder');
  const docSplit = document.getElementById('doc-split');
  const editorPane = document.getElementById('editor-pane');
  const mdEditor = document.getElementById('md-editor');
  const splitResizer = document.getElementById('split-resizer');
  const editorStatus = document.getElementById('editor-status');
  const btnEditorSave = document.getElementById('btn-editor-save');
  const readerScroll = document.getElementById('reader-scroll');
  const mdBody = document.getElementById('markdown-body');
  const rawView = document.getElementById('raw-view');
  const rawMeta = document.getElementById('raw-meta');
  const rawCode = document.getElementById('raw-code');
  const btnCopyRaw = document.getElementById('btn-copy-raw');
  const docMeta = document.getElementById('doc-meta');
  const docStatsText = document.getElementById('doc-stats-text');
  const liveBadge = document.getElementById('live-badge');
  const liveText = document.getElementById('live-text');
  const btnToc = document.getElementById('btn-toc');
  const btnFind = document.getElementById('btn-find');
  const btnEdit = document.getElementById('btn-edit');
  const btnRaw = document.getElementById('btn-raw');
  const btnWide = document.getElementById('btn-wide');
  const btnFont = document.getElementById('btn-font');
  const btnFontLabel = document.getElementById('btn-font-label');
  const fontPopover = document.getElementById('font-popover');
  const btnZoomReset = document.getElementById('btn-zoom-reset');
  const iconSun = document.getElementById('icon-sun');
  const iconMoon = document.getElementById('icon-moon');
  const findBar = document.getElementById('find-bar');
  const findInput = document.getElementById('find-input');
  const findCount = document.getElementById('find-count');
  const dropOverlay = document.getElementById('drop-overlay');
  const startupLoader = document.getElementById('startup-loader');

  let loaderHidden = false;
  window.__MDV_HIDE_LOADER__ = function () {
    if (loaderHidden) return;
    loaderHidden = true;
    if (!startupLoader) return;
    requestAnimationFrame(() => {
      startupLoader.classList.add('fade-out');
      setTimeout(() => startupLoader.remove(), 200);
    });
  };
  setTimeout(() => window.__MDV_HIDE_LOADER__(), 2500);

  const state = {
    tabs: [], // { id, kind: 'new_tab' | 'doc', doc: RenderedDoc | null, scrollTop: number }
    activeTabId: null,
    tocVisible: true,
    sidebarTab: 'outline',
    folder: null,
    collapsedDirs: new Set(),
    dark: true,
    zoom: 100,
    editMode: false,
    rawMode: false,
    wideMode: false,
    fontFamily: 'system',
    lineHeight: 'normal',
    printPrefs: {
      destination: '__pdf__',
      theme_dark: false,
      paper_size: 'a4',
      landscape: false,
      margin_mm: 14,
      scale: 100,
    },
    hits: [],
    hitIdx: -1,
    restoring: false,
  };

  function nextId() {
    return 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
  }

  function postIpc(payload) {
    if (window.ipc && typeof window.ipc.postMessage === 'function') {
      window.ipc.postMessage(JSON.stringify(payload));
    }
  }

  // ── Session Persistence ────────────────────────────────────────
  function buildSessionPayload() {
    const cur = activeTab();
    if (cur && cur.kind === 'doc') {
      cur.scrollTop = readerScroll.scrollTop;
    }

    const activeIdx = Math.max(
      0,
      state.tabs.findIndex((t) => t.id === state.activeTabId)
    );

    const serializedTabs = state.tabs.map((t) => {
      if (t.kind === 'new_tab' || !t.doc) {
        return { kind: 'new_tab' };
      }
      if (t.doc.path === 'Welcome-Demo.md') {
        return { kind: 'demo', scroll_top: t.scrollTop || 0 };
      }
      return { kind: 'file', path: t.doc.path, scroll_top: t.scrollTop || 0 };
    });

    if (serializedTabs.length === 0) {
      serializedTabs.push({ kind: 'new_tab' });
    }

    return {
      tabs: serializedTabs,
      active_index: Math.min(activeIdx, serializedTabs.length - 1),
      dark: state.dark,
      toc_visible: state.tocVisible,
      zoom: state.zoom,
      open_folder: state.folder ? state.folder.root_path : null,
      sidebar_tab: state.sidebarTab,
      wide_mode: state.wideMode,
      print: state.printPrefs,
      font_family: state.fontFamily,
      line_height: state.lineHeight,
    };
  }

  let saveTimer = null;
  function saveSessionNow() {
    if (state.restoring) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    postIpc({ type: 'save_session', session: buildSessionPayload() });
  }

  function scheduleSaveSession() {
    if (state.restoring) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      postIpc({ type: 'save_session', session: buildSessionPayload() });
    }, 300);
  }

  // ── Theme & Zoom ───────────────────────────────────────────────
  function updatePrintPageTheme(bg, marginMm = 14) {
    let styleEl = document.getElementById('mdv-print-theme');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'mdv-print-theme';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@page { size: auto; margin: ${marginMm}mm ${marginMm}mm; background-color: ${bg}; }`;
  }

  let toastTimer = null;
  window.__MDV_TOAST__ = function (message, isError = false) {
    const toast = document.getElementById('mdv-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle('error', Boolean(isError));
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 2800);
  };

  // ── Branded Print & PDF Export Modal ───────────────────────────
  const printModal = document.getElementById('print-modal');
  const pmDocName = document.getElementById('pm-doc-name');
  const pmClose = document.getElementById('pm-close');
  const pmCancel = document.getElementById('pm-cancel');
  const pmSubmit = document.getElementById('pm-submit');
  const pmDestination = document.getElementById('pm-destination');
  const pmPaper = document.getElementById('pm-paper');
  const pmScale = document.getElementById('pm-scale');
  const pmScaleVal = document.getElementById('pm-scale-val');
  const pmPages = document.getElementById('pm-pages');
  const pmCopies = document.getElementById('pm-copies');
  const pmCopiesRow = document.getElementById('pm-copies-row');
  const pmPreviewScroll = document.getElementById('pm-preview-scroll');
  const pmPreviewInfo = document.getElementById('pm-preview-info');
  const pmSheet = document.getElementById('pm-sheet');
  const pmSheetContent = document.getElementById('pm-sheet-content');
  const pmThemeDarkBtn = document.getElementById('pm-theme-dark');
  const pmThemeLightBtn = document.getElementById('pm-theme-light');
  const pmOrientPortraitBtn = document.getElementById('pm-orient-portrait');
  const pmOrientLandscapeBtn = document.getElementById('pm-orient-landscape');
  const pmMarginNormalBtn = document.getElementById('pm-margin-normal');
  const pmMarginCompactBtn = document.getElementById('pm-margin-compact');
  const pmMarginNoneBtn = document.getElementById('pm-margin-none');

  const printState = {
    open: false,
    mermaidWasOverridden: false,
  };

  function persistPrintPrefsFromModal() {
    state.printPrefs = {
      destination: pmDestination.value || '__pdf__',
      theme_dark: Boolean(state.printPrefs.theme_dark),
      paper_size: pmPaper.value || 'a4',
      landscape: Boolean(state.printPrefs.landscape),
      margin_mm: state.printPrefs.margin_mm,
      scale: parseInt(pmScale.value, 10) || 100,
    };
    saveSessionNow();
  }

  function collectPrintOptions() {
    return {
      destination: state.printPrefs.destination || '__pdf__',
      paper_size: state.printPrefs.paper_size || 'a4',
      landscape: Boolean(state.printPrefs.landscape),
      scale: state.printPrefs.scale || 100,
      copies: Math.max(1, Math.min(99, parseInt(pmCopies.value, 10) || 1)),
      page_ranges: (pmPages.value || '').trim(),
    };
  }

  function syncPrintModalControls() {
    const p = state.printPrefs;
    pmThemeDarkBtn.classList.toggle('active', p.theme_dark);
    pmThemeLightBtn.classList.toggle('active', !p.theme_dark);
    pmOrientPortraitBtn.classList.toggle('active', !p.landscape);
    pmOrientLandscapeBtn.classList.toggle('active', p.landscape);
    pmMarginNormalBtn.classList.toggle('active', p.margin_mm === 14);
    pmMarginCompactBtn.classList.toggle('active', p.margin_mm === 7);
    pmMarginNoneBtn.classList.toggle('active', p.margin_mm === 0);
    pmPaper.value = p.paper_size || 'a4';
    pmScale.value = String(p.scale || 100);
    pmScaleVal.textContent = `${pmScale.value}%`;

    const isPdf = pmDestination.value === '__pdf__' || !pmDestination.value;
    pmCopiesRow.classList.toggle('hidden', isPdf);
    pmSubmit.textContent = isPdf ? 'Export PDF' : 'Print';
  }

  function applyPrintStylesForOutput() {
    const p = state.printPrefs;
    const bg = p.theme_dark ? '#0D1017' : '#FFFFFF';
    document.documentElement.setAttribute('data-print-theme', p.theme_dark ? 'dark' : 'light');
    updatePrintPageTheme(bg, p.margin_mm);
    if (p.theme_dark !== state.dark) {
      printState.mermaidWasOverridden = true;
      reRenderMermaidForTheme(p.theme_dark);
    } else if (printState.mermaidWasOverridden) {
      printState.mermaidWasOverridden = false;
      reRenderMermaidForTheme(state.dark);
    }
  }

  function paperSizePx(paper, landscape) {
    const map = {
      a4: [794, 1123],
      letter: [816, 1056],
      legal: [816, 1344],
      a3: [1123, 1587],
    };
    const dims = map[(paper || 'a4').toLowerCase()] || map.a4;
    return landscape ? [dims[1], dims[0]] : dims;
  }

  function renderNativePrintPreview() {
    if (!printState.open) return;
    const p = state.printPrefs;
    const [paperW, paperH] = paperSizePx(p.paper_size, p.landscape);
    const availW = Math.max(320, (pmPreviewScroll.clientWidth || 720) - 48);
    const fitRatio = Math.min(1, availW / paperW);
    const displayW = Math.round(paperW * fitRatio);
    const minDisplayH = Math.round(paperH * fitRatio);
    const padPx = Math.round(((p.margin_mm || 0) * 3.7795) * fitRatio);

    pmSheet.setAttribute('data-preview-theme', p.theme_dark ? 'dark' : 'light');
    pmSheet.style.width = `${displayW}px`;
    pmSheet.style.minHeight = `${minDisplayH}px`;
    pmSheet.style.padding = `${padPx}px`;

    const baseDocPx = (15.5 * state.zoom) / 100;
    const previewFontPx = baseDocPx * fitRatio * ((p.scale || 100) / 100);
    pmSheetContent.style.setProperty('--doc-font-size', `${previewFontPx.toFixed(2)}px`);

    pmSheetContent.innerHTML = '';
    if (state.rawMode) {
      const clone = rawView.cloneNode(true);
      clone.removeAttribute('id');
      clone.classList.remove('hidden', 'wide');
      clone.querySelectorAll('.copy-btn').forEach((el) => el.remove());
      pmSheetContent.appendChild(clone);
    } else {
      const frag = document.createDocumentFragment();
      for (const child of Array.from(mdBody.childNodes)) {
        frag.appendChild(child.cloneNode(true));
      }
      pmSheetContent.appendChild(frag);
      pmSheetContent.querySelectorAll('.copy-btn, .mdv-heading-anchor').forEach((el) => el.remove());
    }

    const estPages = Math.max(1, Math.ceil((pmSheet.scrollHeight || minDisplayH) / Math.max(1, minDisplayH)));
    const paperLabel = (p.paper_size || 'a4').toUpperCase();
    const orientLabel = p.landscape ? 'Landscape' : 'Portrait';
    pmPreviewInfo.textContent = `${paperLabel} · ${orientLabel} · ${p.scale}% · ~${estPages} page${estPages > 1 ? 's' : ''}`;
  }

  function closePrintModal() {
    if (!printState.open) return;
    printState.open = false;
    printModal.classList.add('hidden');
    pmSheetContent.innerHTML = '';
    pmSubmit.disabled = false;
    document.documentElement.removeAttribute('data-print-theme');
    updatePrintPageTheme(state.dark ? '#0D1017' : '#FFFFFF', 14);
    if (printState.mermaidWasOverridden) {
      printState.mermaidWasOverridden = false;
      reRenderMermaidForTheme(state.dark);
    }
  }

  function openPrintModal(forcePdf = false) {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) return;
    printState.open = true;
    printState.mermaidWasOverridden = false;

    if (forcePdf) {
      state.printPrefs.destination = '__pdf__';
      saveSessionNow();
    }

    pmPages.value = '';
    pmCopies.value = '1';
    pmSubmit.disabled = false;
    pmDocName.textContent = tab.doc.filename || '';

    if (pmDestination.options.length === 0) {
      const opt = document.createElement('option');
      opt.value = '__pdf__';
      opt.textContent = 'Save as PDF';
      pmDestination.appendChild(opt);
    }
    if (
      Array.from(pmDestination.options).some((o) => o.value === state.printPrefs.destination)
    ) {
      pmDestination.value = state.printPrefs.destination;
    } else {
      pmDestination.value = '__pdf__';
    }

    syncPrintModalControls();
    printModal.classList.remove('hidden');
    postIpc({ type: 'get_printers' });
    requestAnimationFrame(() => renderNativePrintPreview());
  }

  window.__MDV_SET_PRINTERS__ = function (info) {
    pmDestination.innerHTML = '';
    const pdfOpt = document.createElement('option');
    pdfOpt.value = '__pdf__';
    pdfOpt.textContent = 'Save as PDF';
    pmDestination.appendChild(pdfOpt);

    const printers = Array.isArray(info && info.printers) ? info.printers : [];
    const def = info && info.default_printer;
    for (const p of printers) {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p === def ? `${p} (Default)` : p;
      pmDestination.appendChild(opt);
    }

    const savedDest = state.printPrefs.destination || '__pdf__';
    if (savedDest === '__pdf__' || printers.includes(savedDest)) {
      pmDestination.value = savedDest;
    } else {
      pmDestination.value = '__pdf__';
      state.printPrefs.destination = '__pdf__';
    }
    syncPrintModalControls();
  };

  window.__MDV_PRINT_DONE__ = function (success, message) {
    pmSubmit.disabled = false;
    syncPrintModalControls();
    if (success) {
      closePrintModal();
    }
    if (message) {
      window.__MDV_TOAST__(message, !success);
    }
  };

  pmClose.addEventListener('click', closePrintModal);
  pmCancel.addEventListener('click', closePrintModal);
  printModal.addEventListener('click', (e) => {
    if (e.target === printModal) closePrintModal();
  });
  pmDestination.addEventListener('change', () => {
    persistPrintPrefsFromModal();
    syncPrintModalControls();
  });
  pmThemeDarkBtn.addEventListener('click', () => {
    state.printPrefs.theme_dark = true;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmThemeLightBtn.addEventListener('click', () => {
    state.printPrefs.theme_dark = false;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmOrientPortraitBtn.addEventListener('click', () => {
    state.printPrefs.landscape = false;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmOrientLandscapeBtn.addEventListener('click', () => {
    state.printPrefs.landscape = true;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmMarginNormalBtn.addEventListener('click', () => {
    state.printPrefs.margin_mm = 14;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmMarginCompactBtn.addEventListener('click', () => {
    state.printPrefs.margin_mm = 7;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmMarginNoneBtn.addEventListener('click', () => {
    state.printPrefs.margin_mm = 0;
    saveSessionNow();
    syncPrintModalControls();
    renderNativePrintPreview();
  });
  pmPaper.addEventListener('change', () => {
    persistPrintPrefsFromModal();
    renderNativePrintPreview();
  });
  pmScale.addEventListener('input', () => {
    state.printPrefs.scale = parseInt(pmScale.value, 10) || 100;
    pmScaleVal.textContent = `${state.printPrefs.scale}%`;
    renderNativePrintPreview();
  });
  pmScale.addEventListener('change', persistPrintPrefsFromModal);

  pmSubmit.addEventListener('click', () => {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) return;
    persistPrintPrefsFromModal();
    const options = collectPrintOptions();
    applyPrintStylesForOutput();
    if (options.destination === '__pdf__') {
      const baseName = (tab.doc.filename || 'document').replace(/\.[^.]+$/, '') + '.pdf';
      postIpc({
        type: 'export_pdf',
        suggested_name: baseName,
        current_path: tab.doc.path === 'Welcome-Demo.md' ? null : tab.doc.path,
        options,
      });
    } else {
      pmSubmit.disabled = true;
      pmSubmit.textContent = 'Printing...';
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          postIpc({ type: 'print_document', options });
        });
      });
    }
  });

  function applyTheme(dark, notifyHost = true) {
    state.dark = dark;
    const bg = dark ? '#0D1017' : '#FFFFFF';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
    updatePrintPageTheme(bg);
    iconSun.classList.toggle('hidden', !dark);
    iconMoon.classList.toggle('hidden', dark);
    if (notifyHost) {
      postIpc({ type: 'set_theme', dark });
      saveSessionNow();
    }
    reRenderMermaidForTheme();
  }

  function applyZoom(pct, persist = true) {
    state.zoom = Math.max(70, Math.min(200, pct));
    const pxSize = (15.5 * state.zoom) / 100;
    mdBody.style.setProperty('--doc-font-size', `${pxSize.toFixed(2)}px`);
    btnZoomReset.textContent = `${state.zoom}%`;
    if (persist) saveSessionNow();
  }

  const FONT_STACKS = {
    system: {
      css: '"Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
      label: 'Font',
      bundled: false,
    },
    'ibm-plex': {
      css: '"IBM Plex Sans Arabic", "Segoe UI", system-ui, sans-serif',
      label: 'IBM Plex',
      bundled: true,
    },
    cairo: {
      css: '"Cairo", "Segoe UI", system-ui, sans-serif',
      label: 'Cairo',
      bundled: true,
    },
    tajawal: {
      css: '"Tajawal", "Segoe UI", system-ui, sans-serif',
      label: 'Tajawal',
      bundled: true,
    },
    amiri: {
      css: '"Amiri", Georgia, "Times New Roman", serif',
      label: 'Amiri',
      bundled: true,
    },
    inter: {
      css: '"Inter", "Segoe UI", system-ui, sans-serif',
      label: 'Inter',
      bundled: true,
    },
    merriweather: {
      css: '"Merriweather", Georgia, "Times New Roman", serif',
      label: 'Serif',
      bundled: true,
    },
    mono: {
      css: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      label: 'Mono',
      bundled: false,
    },
  };

  const LINE_HEIGHTS = {
    compact: '1.52',
    normal: '1.72',
    relaxed: '1.94',
  };

  function applyTypography(fontKey, lineHeightKey, persist = true) {
    const fKey = FONT_STACKS[fontKey] ? fontKey : 'system';
    const lKey = LINE_HEIGHTS[lineHeightKey] ? lineHeightKey : 'normal';
    state.fontFamily = fKey;
    state.lineHeight = lKey;

    const spec = FONT_STACKS[fKey];
    if (spec.bundled) {
      loadCssOnce('/vendor/fonts/fonts.css').catch(() => {});
    }
    document.documentElement.style.setProperty('--doc-font-family', spec.css);
    document.documentElement.style.setProperty('--doc-line-height', LINE_HEIGHTS[lKey]);
    if (btnFontLabel) btnFontLabel.textContent = spec.label;

    if (fontPopover) {
      fontPopover.querySelectorAll('.font-opt').forEach((el) => {
        el.classList.toggle('active', el.dataset.font === fKey);
      });
      fontPopover.querySelectorAll('.lh-opt').forEach((el) => {
        el.classList.toggle('active', el.dataset.lh === lKey);
      });
    }
    if (printState.open) renderNativePrintPreview();
    if (persist) saveSessionNow();
  }

  // ── Tabs Management ────────────────────────────────────────────
  function findTabByPath(path) {
    return state.tabs.find((t) => t.kind === 'doc' && t.doc && t.doc.path === path) || null;
  }

  function activeTab() {
    return state.tabs.find((t) => t.id === state.activeTabId) || null;
  }

  function updateTabScrollButtons() {
    if (!btnTabsLeft || !btnTabsRight) return;
    const overflow = tabsList.scrollWidth > tabsList.clientWidth + 2;
    btnTabsLeft.classList.toggle('hidden', !overflow);
    btnTabsRight.classList.toggle('hidden', !overflow);
    if (overflow) {
      btnTabsLeft.classList.toggle('disabled', tabsList.scrollLeft <= 1);
      btnTabsRight.classList.toggle(
        'disabled',
        tabsList.scrollLeft + tabsList.clientWidth >= tabsList.scrollWidth - 2
      );
    }
  }

  function renderTabs() {
    tabsList.innerHTML = '';
    let activeBtn = null;
    for (const tab of state.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isActive = tab.id === state.activeTabId;
      btn.className = 'tab-item' + (isActive ? ' active' : '');
      btn.title = tab.kind === 'doc' && tab.doc ? tab.doc.path : 'New Tab';

      const icon = document.createElement('span');
      icon.className = 'tab-icon';
      icon.innerHTML = tab.kind === 'doc' && tab.doc && tab.doc.is_json
        ? '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M5.5 2.5c-1.5 0-2 .7-2 2v1.6c0 .9-.6 1.4-1.5 1.9.9.5 1.5 1 1.5 1.9v1.6c0 1.3.5 2 2 2M10.5 2.5c1.5 0 2 .7 2 2v1.6c0 .9.6 1.4 1.5 1.9-.9.5-1.5 1-1.5 1.9v1.6c0 1.3-.5 2-2 2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
        : tab.kind === 'doc' && tab.doc && tab.doc.is_mermaid
        ? '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><rect x="2" y="2.5" width="4.5" height="4" rx="1" stroke="currentColor" stroke-width="1.3"/><rect x="9.5" y="9.5" width="4.5" height="4" rx="1" stroke="currentColor" stroke-width="1.3"/><path d="M6.5 4.5h2a1.5 1.5 0 0 1 1.5 1.5v3.5" stroke="currentColor" stroke-width="1.3"/></svg>'
        : '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M4 2.2h5.2l3 3V13.8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      btn.appendChild(icon);

      if (tab.dirty) {
        const dot = document.createElement('span');
        dot.className = 'tab-dirty-dot';
        dot.title = 'Unsaved changes';
        btn.appendChild(dot);
      }

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.kind === 'doc' && tab.doc ? tab.doc.filename : 'New Tab';

      const close = document.createElement('span');
      close.className = 'tab-close';
      close.textContent = '×';
      close.title = 'Close tab (Ctrl+W)';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.id);
      });

      btn.addEventListener('click', () => activateTab(tab.id));
      btn.addEventListener('auxclick', (e) => {
        if (e.button === 1) closeTab(tab.id);
      });

      btn.appendChild(title);
      btn.appendChild(close);
      tabsList.appendChild(btn);
      if (isActive) activeBtn = btn;
    }

    requestAnimationFrame(() => {
      if (activeBtn) {
        activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
      }
      updateTabScrollButtons();
    });
  }

  function updateSidebarVisibility() {
    const tab = activeTab();
    const isDoc = Boolean(tab && tab.kind === 'doc' && tab.doc);
    const showSidebar =
      state.tocVisible &&
      ((isDoc && (!tab.doc.is_mermaid || state.sidebarTab !== 'outline')) || Boolean(state.folder));

    tocSidebar.classList.toggle('hidden', !showSidebar);
    btnToc.classList.toggle('active', state.tocVisible);

    const mode = state.sidebarTab;
    for (const [btn, name] of [[tabOutline, 'outline'], [tabFiles, 'files'], [tabSearch, 'search']]) {
      btn.classList.toggle('active', mode === name);
      btn.setAttribute('aria-selected', String(mode === name));
    }

    tocNav.classList.toggle('hidden', mode !== 'outline');
    filesPanel.classList.toggle('hidden', mode !== 'files');
    searchPanel.classList.toggle('hidden', mode !== 'search');
    docMeta.classList.toggle('hidden', !isDoc);
  }

  const SIDEBAR_MODES = ['outline', 'files', 'search'];

  function setSidebarTab(mode, persist = true) {
    state.sidebarTab = SIDEBAR_MODES.includes(mode) ? mode : 'outline';
    updateSidebarVisibility();
    if (state.sidebarTab === 'search') renderSearchPanel();
    if (persist) saveSessionNow();
  }

  function applyWideMode(wide, persist = true) {
    state.wideMode = Boolean(wide);
    mdBody.classList.toggle('wide', state.wideMode);
    rawView.classList.toggle('wide', state.wideMode);
    btnWide.classList.toggle('active', state.wideMode);
    if (persist) saveSessionNow();
  }

  function syncRawView(doc) {
    if (!doc) return;
    const raw = doc.raw_markdown || '';
    const lineCount = raw ? raw.split('\n').length : 0;
    rawMeta.textContent = `${doc.filename} · ${lineCount} lines`;
    rawCode.textContent = raw;
  }

  function updateEditorSaveState() {
    const tab = activeTab();
    const isDirty = Boolean(tab && tab.dirty);
    if (editorStatus) {
      editorStatus.textContent = isDirty ? 'Unsaved' : 'Saved';
      editorStatus.classList.toggle('dirty', isDirty);
    }
    if (btnEditorSave) {
      btnEditorSave.disabled = !isDirty;
    }
  }

  function syncEditorFromTab() {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) {
      mdEditor.value = '';
      updateEditorSaveState();
      return;
    }
    const text = typeof tab.draft === 'string' ? tab.draft : (tab.doc.raw_markdown || '');
    if (mdEditor.value !== text) {
      mdEditor.value = text;
    }
    updateEditorSaveState();
  }

  function applyEditMode(enabled) {
    const tab = activeTab();
    const hasDoc = Boolean(tab && tab.kind === 'doc' && tab.doc);
    state.editMode = Boolean(enabled) && hasDoc;
    btnEdit.classList.toggle('active', state.editMode);
    editorPane.classList.toggle('hidden', !state.editMode);
    splitResizer.classList.toggle('hidden', !state.editMode);

    if (state.editMode) {
      if (state.rawMode) applyRawMode(false);
      syncEditorFromTab();
      requestAnimationFrame(() => mdEditor.focus());
    }
  }

  function applyRawMode(raw) {
    const tab = activeTab();
    const hasDoc = Boolean(tab && tab.kind === 'doc' && tab.doc);
    state.rawMode = Boolean(raw) && hasDoc;
    btnRaw.classList.toggle('active', state.rawMode);
    if (!hasDoc) {
      mdBody.classList.remove('hidden');
      rawView.classList.add('hidden');
      return;
    }
    if (state.rawMode) {
      if (state.editMode) applyEditMode(false);
      syncRawView(tab.doc);
      mdBody.classList.add('hidden');
      rawView.classList.remove('hidden');
    } else {
      rawView.classList.add('hidden');
      mdBody.classList.remove('hidden');
    }
  }

  function activateTab(tabId, persist = true) {
    const prev = activeTab();
    if (prev && prev.kind === 'doc') {
      prev.scrollTop = readerScroll.scrollTop;
    }

    state.activeTabId = tabId;
    const next = activeTab();
    if (!next || next.kind === 'new_tab' || !next.doc) {
      welcomeView.classList.remove('hidden');
      docSplit.classList.add('hidden');
      document.title = 'MDViewerByAli';
      applyEditMode(false);
      applyRawMode(false);
      updateSidebarVisibility();
      renderFileTree();
      renderTabs();
      if (persist) saveSessionNow();
      return;
    }

    welcomeView.classList.add('hidden');
    docSplit.classList.remove('hidden');
    renderTabs();
    renderDocumentIntoWorkspace(next.doc, next.scrollTop);
    if (state.editMode) syncEditorFromTab();
    applyRawMode(state.rawMode);
    applyEditMode(state.editMode);
    renderFileTree();
    if (persist) saveSessionNow();
  }

  function createNewTab() {
    const tab = { id: nextId(), kind: 'new_tab', doc: null, scrollTop: 0 };
    state.tabs.push(tab);
    activateTab(tab.id);
  }

  function closeTab(tabId) {
    const idx = state.tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const [removed] = state.tabs.splice(idx, 1);
    if (removed.kind === 'doc' && removed.doc && removed.doc.path !== 'Welcome-Demo.md') {
      const stillOpen = state.tabs.some(
        (t) => t.kind === 'doc' && t.doc && t.doc.path === removed.doc.path
      );
      if (!stillOpen) {
        postIpc({ type: 'close_tab', path: removed.doc.path });
      }
    }

    if (state.tabs.length === 0) {
      const blank = { id: nextId(), kind: 'new_tab', doc: null, scrollTop: 0 };
      state.tabs.push(blank);
      activateTab(blank.id);
      return;
    }

    if (state.activeTabId === tabId) {
      const fallback = state.tabs[idx] || state.tabs[idx - 1];
      activateTab(fallback.id);
    } else {
      renderTabs();
      saveSessionNow();
    }
  }

  window.__MDV_OPEN_DOC__ = function (doc) {
    const existing = findTabByPath(doc.path);
    if (existing) {
      if (!existing.dirty) {
        existing.doc = doc;
        existing.draft = null;
      }
      activateTab(existing.id);
      return;
    }

    const current = activeTab();
    if (current && current.kind === 'new_tab') {
      current.kind = 'doc';
      current.doc = doc;
      current.scrollTop = 0;
      current.dirty = false;
      current.draft = null;
      activateTab(current.id);
      return;
    }

    const tab = { id: nextId(), kind: 'doc', doc, scrollTop: 0, dirty: false, draft: null };
    state.tabs.push(tab);
    activateTab(tab.id);
  };

  window.__MDV_UPDATE_DOC__ = function (doc) {
    const existing = findTabByPath(doc.path);
    if (!existing) return;
    if (existing.dirty) {
      if (existing.id === state.activeTabId) {
        window.__MDV_TOAST__('File modified externally (keeping unsaved edits)');
      }
      return;
    }
    existing.doc = doc;
    existing.draft = null;
    if (existing.id === state.activeTabId) {
      const keepScroll = readerScroll.scrollTop;
      renderDocumentIntoWorkspace(doc, keepScroll);
      if (state.editMode) syncEditorFromTab();
    }
  };

  window.__MDV_LIVE_PREVIEW__ = function (doc) {
    const cur = activeTab();
    if (!cur || cur.kind !== 'doc' || !cur.doc) return;
    if (cur.doc.path !== doc.path) return;
    const keepScroll = readerScroll.scrollTop;
    renderDocumentIntoWorkspace(doc, keepScroll);
  };

  /**
   * In-app confirmation dialog (instead of window.confirm, whose browser
   * dialog would show the page's address). Resolves true for the primary action.
   */
  function askConfirm({ title, message, okLabel, cancelLabel = 'Cancel', danger = false }) {
    return new Promise((resolve) => {
      const backdrop = el('div', 'mdv-dialog-backdrop');
      const dialog = el('div', 'mdv-dialog');
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.appendChild(el('div', 'mdv-dialog-title', title));
      dialog.appendChild(el('div', 'mdv-dialog-message', message));
      const actions = el('div', 'mdv-dialog-actions');
      const cancel = el('button', 'btn-secondary', cancelLabel);
      const ok = el('button', danger ? 'btn-primary danger' : 'btn-primary', okLabel);
      cancel.type = 'button';
      ok.type = 'button';
      actions.append(cancel, ok);
      dialog.appendChild(actions);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);

      const finish = (result) => {
        document.removeEventListener('keydown', onKey, true);
        backdrop.remove();
        resolve(result);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(document.activeElement !== cancel); }
      };
      document.addEventListener('keydown', onKey, true);
      cancel.addEventListener('click', () => finish(false));
      ok.addEventListener('click', () => finish(true));
      backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) finish(false); });
      cancel.focus();
    });
  }

  window.__MDV_FILE_SAVED__ = async function (oldPath, newDoc, ok, errMsg, conflict) {
    if (conflict) {
      const tab = findTabByPath(oldPath);
      const name = tab && tab.doc ? tab.doc.filename : 'This file';
      const overwrite = await askConfirm({
        title: 'File changed on disk',
        message: `${name} was changed by another program since you started editing. Overwrite it with your version?`,
        okLabel: 'Overwrite',
        cancelLabel: 'Keep editing',
        danger: true,
      });
      if (overwrite && tab && tab.id === state.activeTabId) {
        saveActiveTab(true);
      } else if (!overwrite) {
        window.__MDV_TOAST__('Not saved: file changed on disk', true);
      }
      return;
    }
    if (!ok || !newDoc) {
      window.__MDV_TOAST__(errMsg || 'Failed to save file', true);
      return;
    }
    const tab = findTabByPath(oldPath) || activeTab();
    if (tab) {
      tab.kind = 'doc';
      tab.doc = newDoc;
      tab.dirty = false;
      tab.draft = null;
      if (tab.id === state.activeTabId) {
        const keepScroll = readerScroll.scrollTop;
        renderDocumentIntoWorkspace(newDoc, keepScroll);
        syncEditorFromTab();
      }
      renderTabs();
      renderFileTree();
      saveSessionNow();
    }
    window.__MDV_TOAST__(`Saved ${newDoc.filename}`);
  };

  window.__MDV_RESTORE_SESSION__ = function (payload) {
    state.restoring = true;
    try {
      applyTheme(payload.dark !== false, false);
      state.tocVisible = payload.toc_visible !== false;
      state.sidebarTab = SIDEBAR_MODES.includes(payload.sidebar_tab) ? payload.sidebar_tab : 'outline';
      state.folder = payload.folder || null;
      applyZoom(payload.zoom || 100, false);
      applyWideMode(Boolean(payload.wide_mode), false);
      applyTypography(payload.font_family || 'system', payload.line_height || 'normal', false);
      if (payload.print) {
        state.printPrefs = {
          destination: payload.print.destination || '__pdf__',
          theme_dark: Boolean(payload.print.theme_dark),
          paper_size: payload.print.paper_size || 'a4',
          landscape: Boolean(payload.print.landscape),
          margin_mm: typeof payload.print.margin_mm === 'number' ? payload.print.margin_mm : 14,
          scale: payload.print.scale || 100,
        };
      }

      state.tabs = [];
      const incoming = Array.isArray(payload.tabs) ? payload.tabs : [];
      for (const item of incoming) {
        if (item.kind === 'doc' && item.doc) {
          state.tabs.push({
            id: nextId(),
            kind: 'doc',
            doc: item.doc,
            scrollTop: item.scroll_top || 0,
            dirty: false,
            draft: null,
          });
        } else {
          state.tabs.push({ id: nextId(), kind: 'new_tab', doc: null, scrollTop: 0, dirty: false, draft: null });
        }
      }

      if (state.tabs.length === 0) {
        state.tabs.push({ id: nextId(), kind: 'new_tab', doc: null, scrollTop: 0 });
      }

      const idx = Math.max(0, Math.min(payload.active_index || 0, state.tabs.length - 1));
      activateTab(state.tabs[idx].id, false);
      renderFileTree();
      updateSidebarVisibility();
    } finally {
      state.restoring = false;
    }
  };

  window.__MDV_SET_FOLDER__ = function (tree) {
    const prevRoot = state.folder ? state.folder.root_path : null;
    if (!tree || tree.root_path !== prevRoot) {
      state.collapsedDirs.clear();
    }
    const sameRoot = Boolean(tree) && tree.root_path === prevRoot;
    state.folder = tree || null;
    state.tocVisible = true;
    if (state.sidebarTab !== 'search' || !tree) state.sidebarTab = 'files';
    renderFileTree();
    if (sameRoot) {
      if (searchInput.value.trim()) startFolderSearch(); // refresh results
    } else {
      resetFolderSearch();
    }
    updateSidebarVisibility();
    saveSessionNow();
  };

  window.__MDV_DRAG__ = function (active) {
    dropOverlay.classList.toggle('hidden', !active);
  };

  // ── Text Direction (Arabic / English) ──────────────────────────
  // Each block's direction comes from the majority of its letters, leaning
  // towards the document's own direction. So in an Arabic document a line
  // that merely *starts* with an English term ("**Allow Over/Under:** يسمح …")
  // still reads right-to-left, while a fully English line stays left-to-right.
  // Code, math and diagrams are left out of the count (they are always LTR).
  const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
  const LETTER = /\p{L}/u;
  const DIR_SKIP = 'code, pre, kbd, .code-block, .katex, .mdv-math-inline, .mdv-math-display, .mermaid, svg, .mdv-heading-anchor';
  const DIR_BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, summary, figcaption, blockquote, ul, ol, table, details, .mdv-alert';

  function countLetters(root) {
    let rtl = 0;
    let ltr = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement && node.parentElement.closest(DIR_SKIP)
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const ch of node.nodeValue) {
        if (RTL_CHAR.test(ch)) rtl++;
        else if (LETTER.test(ch)) ltr++;
      }
    }
    return { rtl, ltr };
  }

  /** 'rtl' or 'ltr' for a letter count; `fallback` when there are no letters. */
  function directionFor({ rtl, ltr }, docRtl, fallback) {
    if (rtl === 0 && ltr === 0) return fallback;
    const share = rtl / (rtl + ltr);
    // Lean towards the document's direction for mixed lines.
    return share >= (docRtl ? 0.3 : 0.6) ? 'rtl' : 'ltr';
  }

  function applyTextDirection(root) {
    // Document direction: Arabic if most letters are Arabic, or if the
    // document *starts* in Arabic and Arabic is still a sizeable share.
    const docCount = countLetters(root);
    const total = docCount.rtl + docCount.ltr;
    const share = total ? docCount.rtl / total : 0;
    const firstBlock = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, td, th'))
      .find((el) => !el.closest(DIR_SKIP) && LETTER.test(el.textContent));
    const startsRtl = firstBlock ? directionFor(countLetters(firstBlock), false, 'ltr') === 'rtl' : false;
    const docRtl = share >= 0.5 || (startsRtl && share >= 0.3);
    const docDir = docRtl ? 'rtl' : 'ltr';
    root.dir = docDir;

    const blocks = Array.from(root.querySelectorAll(DIR_BLOCKS)).filter((el) => !el.closest(DIR_SKIP));
    for (const el of blocks) {
      if (el.matches('ul, ol, table')) continue; // decided below
      el.dir = directionFor(countLetters(el), docRtl, docDir);
    }
    // Tables keep the document's column order.
    root.querySelectorAll('table').forEach((t) => { if (!t.closest(DIR_SKIP)) t.dir = docDir; });
    // Lists follow the majority of their items, so bullets stay on one side;
    // an item going the other way keeps its bullet next to its own text.
    // Innermost lists first, so nested lists are settled before their parents.
    const lists = Array.from(root.querySelectorAll('ul, ol')).filter((l) => !l.closest(DIR_SKIP)).reverse();
    for (const list of lists) {
      const items = Array.from(list.children).filter((c) => c.tagName === 'LI');
      const rtlItems = items.filter((li) => li.dir === 'rtl').length;
      const ltrItems = items.length - rtlItems;
      list.dir = rtlItems > ltrItems ? 'rtl' : ltrItems > rtlItems ? 'ltr' : docDir;
      items.forEach((li) => li.classList.toggle('mdv-dir-against-list', li.dir !== list.dir));
    }
  }

  // ── HTML Sanitizing ────────────────────────────────────────────
  // Markdown may contain raw HTML. Parse it in a detached DOMParser document
  // (scripting disabled, no resource loads) and strip anything that could
  // execute code before it reaches the live DOM. The page CSP is the second layer.
  const BLOCKED_TAGS = new Set([
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
    'form', 'meta', 'base', 'link', 'style', 'noscript', 'template',
    'portal', 'set', 'animate', 'animatemotion', 'animatetransform', 'handler',
  ]);
  const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'background', 'data', 'cite', 'srcset']);
  const SAFE_SCHEMES = new Set(['http', 'https', 'mailto']);

  function isSafeUrl(value, attrName) {
    const compact = String(value).replace(/[\u0000-\u0020\u007f-\u009f]/g, '').toLowerCase();
    const m = /^([a-z][a-z0-9+.-]*):/.exec(compact);
    if (!m) return true; // relative URL or #anchor
    const scheme = m[1];
    if (SAFE_SCHEMES.has(scheme)) return true;
    if (scheme.length === 1) return true; // Windows drive letter, e.g. C:/docs/a.md
    if (scheme === 'data' && attrName === 'src') return /^data:image\/(png|jpe?g|gif|webp|bmp|avif|svg\+xml)[;,]/.test(compact);
    return false;
  }

  function sanitizeHtml(html) {
    const parsed = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, 'text/html');
    const walker = parsed.createTreeWalker(parsed.body, NodeFilter.SHOW_ELEMENT);
    const toRemove = [];
    for (let el = walker.nextNode(); el; el = walker.nextNode()) {
      if (BLOCKED_TAGS.has(el.localName)) {
        toRemove.push(el);
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
          el.removeAttribute(attr.name);
        } else if (URL_ATTRS.has(name) && !isSafeUrl(attr.value, name)) {
          el.removeAttribute(attr.name);
        }
      }
    }
    toRemove.forEach((el) => el.remove());
    const fragment = document.createDocumentFragment();
    for (const node of Array.from(parsed.body.childNodes)) {
      fragment.appendChild(document.adoptNode(node));
    }
    return fragment;
  }

  // ── Document Rendering ─────────────────────────────────────────
  function renderDocumentIntoWorkspace(doc, restoreScrollTop) {
    document.title = `${doc.filename} — MDViewerByAli`;
    mdBody.replaceChildren(sanitizeHtml(doc.html));
    const jsonToc = doc.is_json ? renderJsonDocument(mdBody, doc, activeTab()) : null;
    if (!doc.is_json) {
      jsonView = null;
      applyTextDirection(mdBody);
    }
    if (state.rawMode) syncRawView(doc);

    updateSidebarVisibility();

    const isDemo = doc.path === 'Welcome-Demo.md';
    liveBadge.classList.toggle('paused', isDemo);
    liveText.textContent = isDemo ? 'Demo' : 'Live';
    docStatsText.textContent = doc.is_json
      ? `JSON · ${(doc.stats.lines || 0).toLocaleString()} lines · ${doc.stats.size_label}`
      : `${doc.stats.words} words · ${doc.stats.read_minutes}m · ${doc.stats.size_label}`;

    buildToC(jsonToc || doc.toc);
    highlightCodeBlocks();
    initMath();
    initMermaid();

    requestAnimationFrame(() => {
      readerScroll.scrollTop = restoreScrollTop || 0;
      updateActiveToc();
    });

    if (state.pendingFind && state.pendingFind.path.toLowerCase() === doc.path.toLowerCase()) {
      const { query, occurrence } = state.pendingFind;
      state.pendingFind = null;
      // After the scroll restore above and async math/diagram layout.
      setTimeout(() => showFindResult(query, occurrence), 120);
    } else if (!findBar.classList.contains('hidden') && findInput.value.trim()) {
      runFind(findInput.value);
    }
  }

  const loadedScripts = new Map();
  function loadScriptOnce(src) {
    if (loadedScripts.has(src)) return loadedScripts.get(src);
    const promise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = (err) => {
        loadedScripts.delete(src);
        reject(err);
      };
      document.head.appendChild(s);
    });
    loadedScripts.set(src, promise);
    return promise;
  }

  const loadedStyles = new Map();
  function loadCssOnce(href) {
    if (loadedStyles.has(href)) return loadedStyles.get(href);
    const promise = new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      link.onerror = (err) => {
        loadedStyles.delete(href);
        reject(err);
      };
      document.head.appendChild(link);
    });
    loadedStyles.set(href, promise);
    return promise;
  }

  function initMath() {
    const els = Array.from(mdBody.querySelectorAll('.mdv-math-inline, .mdv-math-display'));
    if (els.length === 0) return;

    els.forEach((el) => {
      if (!el.dataset.tex) {
        el.dataset.tex = el.textContent;
      }
    });

    const renderNow = () => {
      if (typeof katex === 'undefined') return;
      for (const el of els) {
        if (!el.isConnected) continue;
        const tex = el.dataset.tex || el.textContent;
        const displayMode = el.classList.contains('mdv-math-display');
        try {
          katex.render(tex, el, {
            displayMode,
            throwOnError: false,
            strict: 'ignore',
          });
        } catch (_) {
          el.classList.add('mdv-math-error');
        }
      }
    };

    if (typeof katex !== 'undefined') {
      loadCssOnce('/vendor/katex/katex.min.css').catch(() => {});
      renderNow();
    } else {
      Promise.all([
        loadCssOnce('/vendor/katex/katex.min.css'),
        loadScriptOnce('/vendor/katex/katex.min.js'),
      ])
        .then(renderNow)
        .catch(() => {});
    }
  }

  function highlightCodeBlocks() {
    mdBody.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.closest('.code-block')?.querySelector('pre code')?.textContent || '';
        try {
          await navigator.clipboard.writeText(code);
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
        } catch (_) {}
      });
    });

    const blocks = Array.from(mdBody.querySelectorAll('pre code:not(.mdv-diff)'));
    if (blocks.length === 0) return;

    const runHighlight = () => {
      if (typeof hljs === 'undefined') return;
      for (const block of blocks) {
        if (!block.isConnected) continue;
        try {
          hljs.highlightElement(block);
        } catch (_) {}
      }
    };

    if (typeof hljs !== 'undefined') {
      runHighlight();
    } else {
      loadScriptOnce('/vendor/highlight.min.js').then(runHighlight).catch(() => {});
    }
  }

  // ── ToC & Scroll Sync ──────────────────────────────────────────
  let tocPairs = [];

  function buildToC(toc) {
    tocNav.innerHTML = '';
    tocPairs = [];

    if (!toc || toc.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'toc-empty';
      empty.textContent = 'No headings';
      tocNav.appendChild(empty);
      return;
    }

    for (const item of toc) {
      const a = document.createElement('a');
      a.className = `toc-item toc-h${item.level}`;
      a.href = '#' + item.id;
      a.title = item.text;
      a.style.paddingLeft = `${(item.level - 1) * 12 + 10}px`;

      const bullet = document.createElement('span');
      bullet.className = 'toc-bullet';
      bullet.textContent = '•';

      const label = document.createElement('span');
      label.className = 'toc-label';
      label.textContent = item.text;

      a.appendChild(bullet);
      a.appendChild(label);

      a.addEventListener('click', (e) => {
        e.preventDefault();
        const target = document.getElementById(item.id);
        if (target) {
          const top = target.offsetTop - 20;
          readerScroll.scrollTo({ top, behavior: 'smooth' });
        }
      });

      tocNav.appendChild(a);
      const headingEl = document.getElementById(item.id);
      if (headingEl) {
        tocPairs.push({ headingEl, link: a });
      }
    }
  }

  let activeTocLink = null;
  function updateActiveToc() {
    if (tocPairs.length === 0) return;

    const nearBottom =
      readerScroll.scrollTop + readerScroll.clientHeight >= readerScroll.scrollHeight - 6;

    let best = tocPairs[0].link;
    if (nearBottom) {
      best = tocPairs[tocPairs.length - 1].link;
    } else {
      const containerTop = readerScroll.getBoundingClientRect().top;
      for (const pair of tocPairs) {
        if (pair.headingEl.getBoundingClientRect().top - containerTop <= 72) {
          best = pair.link;
        }
      }
    }

    if (best !== activeTocLink) {
      if (activeTocLink) activeTocLink.classList.remove('toc-active');
      activeTocLink = best;
      if (activeTocLink) {
        activeTocLink.classList.add('toc-active');
        activeTocLink.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  let scrollTicking = false;
  readerScroll.addEventListener('scroll', () => {
    const cur = activeTab();
    if (cur && cur.kind === 'doc') {
      cur.scrollTop = readerScroll.scrollTop;
      scheduleSaveSession();
    }
    if (!scrollTicking) {
      scrollTicking = true;
      requestAnimationFrame(() => {
        updateActiveToc();
        scrollTicking = false;
      });
    }
  }, { passive: true });

  // ── Mermaid Diagrams & Lightbox ────────────────────────────────
  function initMermaid() {
    const els = Array.from(mdBody.querySelectorAll('.mermaid'));
    if (els.length === 0) return;

    els.forEach((el) => {
      if (!el.dataset.src) {
        el.dataset.src = el.textContent.trim();
      }
      el.removeAttribute('data-processed');
    });

    const renderNow = () => {
      if (typeof mermaid === 'undefined') return;
      const connected = els.filter((el) => el.isConnected);
      if (connected.length === 0) return;
      connected.forEach((el) => el.classList.remove('mermaid-loading'));
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: state.dark ? 'dark' : 'default',
      });
      mermaid.run({ nodes: connected });
    };

    if (typeof mermaid !== 'undefined') {
      renderNow();
    } else {
      els.forEach((el) => el.classList.add('mermaid-loading'));
      loadScriptOnce('/vendor/mermaid.min.js')
        .then(renderNow)
        .catch(() => {
          els.forEach((el) => el.classList.remove('mermaid-loading'));
        });
    }
  }

  function reRenderMermaidForTheme(overrideDark) {
    const useDark = typeof overrideDark === 'boolean' ? overrideDark : state.dark;
    const els = Array.from(mdBody.querySelectorAll('.mermaid'));
    if (els.length === 0) return;
    els.forEach((el) => {
      if (el.dataset.src) {
        el.removeAttribute('data-processed');
        el.textContent = el.dataset.src;
      }
    });

    const renderNow = () => {
      if (typeof mermaid === 'undefined') return;
      const connected = els.filter((el) => el.isConnected);
      if (connected.length === 0) return;
      connected.forEach((el) => el.classList.remove('mermaid-loading'));
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: useDark ? 'dark' : 'default',
      });
      mermaid.run({ nodes: connected });
    };

    if (typeof mermaid !== 'undefined') {
      renderNow();
    } else {
      els.forEach((el) => el.classList.add('mermaid-loading'));
      loadScriptOnce('/vendor/mermaid.min.js')
        .then(renderNow)
        .catch(() => {
          els.forEach((el) => el.classList.remove('mermaid-loading'));
        });
    }
  }

  // Interactive Lightbox
  (function setupLightbox() {
    const lb = document.getElementById('md-lightbox');
    const inner = document.getElementById('md-lightbox-inner');
    const closeBtn = document.getElementById('md-lightbox-close');

    let tx = 0, ty = 0, sc = 1;
    let dragging = false, dragX = 0, dragY = 0;
    let wheelTimer = null;

    function applyTransform() {
      inner.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
    }

    function fitToScreen() {
      const svgEl = inner.querySelector('svg');
      const imgEl = inner.querySelector('img');
      const vw = window.innerWidth, vh = window.innerHeight, pad = 64;
      let sw = 0, sh = 0;
      if (svgEl) {
        const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
        sw = (vb && vb.width > 0) ? vb.width : (parseFloat(svgEl.getAttribute('width')) || 800);
        sh = (vb && vb.height > 0) ? vb.height : (parseFloat(svgEl.getAttribute('height')) || 600);
      } else if (imgEl) {
        sw = imgEl.naturalWidth || imgEl.width || 800;
        sh = imgEl.naturalHeight || imgEl.height || 600;
      } else {
        return;
      }
      sc = Math.min((vw - pad * 2) / sw, (vh - pad * 2) / sh);
      if (imgEl) sc = Math.min(sc, 4);
      tx = (vw - sw * sc) / 2;
      ty = (vh - sh * sc) / 2;
      applyTransform();
    }

    function openLightbox(sourceEl) {
      inner.innerHTML = '';
      const clone = sourceEl.cloneNode(true);
      clone.style.maxWidth = 'none';
      clone.style.maxHeight = 'none';
      const isSvg = clone.tagName && clone.tagName.toLowerCase() === 'svg';
      if (isSvg) {
        const vb = clone.viewBox && clone.viewBox.baseVal;
        if (vb && vb.width > 0) {
          clone.setAttribute('width', vb.width);
          clone.setAttribute('height', vb.height);
        }
      } else if (clone.tagName && clone.tagName.toLowerCase() === 'img') {
        clone.removeAttribute('width');
        clone.removeAttribute('height');
        if (!clone.complete) {
          clone.addEventListener('load', fitToScreen, { once: true });
        }
      }
      inner.appendChild(clone);
      lb.classList.add('open');
      lb.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(fitToScreen);
    }

    function closeLightbox() {
      lb.classList.remove('open', 'dragging');
      lb.setAttribute('aria-hidden', 'true');
      dragging = false;
      inner.innerHTML = '';
    }

    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeLightbox();
    });
    lb.addEventListener('click', (e) => {
      if (e.target === lb) closeLightbox();
    });
    lb.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      fitToScreen();
    });

    lb.addEventListener('wheel', (e) => {
      e.preventDefault();
      inner.classList.remove('smooth');
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => inner.classList.add('smooth'), 80);
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      tx = e.clientX - (e.clientX - tx) * factor;
      ty = e.clientY - (e.clientY - ty) * factor;
      sc = Math.max(0.05, Math.min(sc * factor, 20));
      applyTransform();
    }, { passive: false });

    lb.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      inner.classList.remove('smooth');
      dragging = true;
      dragX = e.clientX;
      dragY = e.clientY;
      lb.classList.add('dragging');
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      tx += e.clientX - dragX;
      ty += e.clientY - dragY;
      dragX = e.clientX;
      dragY = e.clientY;
      applyTransform();
    });

    document.addEventListener('mouseup', () => {
      if (dragging) {
        dragging = false;
        lb.classList.remove('dragging');
        inner.classList.add('smooth');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && lb.classList.contains('open')) {
        e.stopPropagation();
        closeLightbox();
      }
    });

    mdBody.addEventListener('click', (e) => {
      if (lb.classList.contains('open')) return;
      const mermaidEl = e.target.closest && e.target.closest('.mermaid');
      if (mermaidEl) {
        const svgEl = mermaidEl.querySelector('svg');
        if (svgEl) openLightbox(svgEl);
        return;
      }
      const imgEl = e.target.closest && e.target.closest('img');
      if (imgEl && !imgEl.closest('a')) {
        openLightbox(imgEl);
      }
    });
  })();

  // ── Folder File Tree ───────────────────────────────────────────
  function filterTreeNodes(nodes, query) {
    if (!query) return nodes;
    const out = [];
    for (const node of nodes) {
      if (node.is_dir) {
        const filteredChildren = filterTreeNodes(node.children || [], query);
        if (filteredChildren.length > 0 || node.name.toLowerCase().includes(query)) {
          out.push({
            ...node,
            children: filteredChildren.length > 0 ? filteredChildren : node.children,
          });
        }
      } else if (node.name.toLowerCase().includes(query)) {
        out.push(node);
      }
    }
    return out;
  }

  function renderFileTree() {
    if (!filesTree) return;
    filesTree.innerHTML = '';

    const folder = state.folder;
    filesFolderName.textContent = folder ? folder.root_name : 'No folder open';
    filesFolderName.title = folder ? folder.root_path : '';
    btnFilesRefresh.classList.toggle('hidden', !folder);
    filesFilterWrap.classList.toggle('hidden', !folder);

    if (!folder) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      const p = document.createElement('span');
      p.textContent = 'Open a folder to browse Markdown & Mermaid files.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-secondary';
      btn.textContent = 'Open Folder';
      btn.addEventListener('click', () => postIpc({ type: 'open_folder_dialog' }));
      empty.appendChild(p);
      empty.appendChild(btn);
      filesTree.appendChild(empty);
      return;
    }

    const query = (filesFilter.value || '').trim().toLowerCase();
    const visibleNodes = filterTreeNodes(folder.nodes || [], query);
    if (visibleNodes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      empty.textContent = query ? 'No matching files' : 'No supported files found in this folder';
      filesTree.appendChild(empty);
      return;
    }

    const cur = activeTab();
    const activePath =
      cur && cur.kind === 'doc' && cur.doc && cur.doc.path
        ? cur.doc.path.toLowerCase()
        : null;

    function buildBranch(nodes, depth) {
      const frag = document.createDocumentFragment();
      for (const node of nodes) {
        if (node.is_dir) {
          const dirWrap = document.createElement('div');
          const collapsed = !query && state.collapsedDirs.has(node.path);
          dirWrap.className = 'tree-dir' + (collapsed ? ' collapsed' : '');

          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'tree-row tree-dir-row';
          row.style.paddingLeft = `${depth * 14 + 8}px`;
          row.title = node.path;

          const chevron = document.createElement('span');
          chevron.className = 'tree-chevron';
          chevron.textContent = '▾';

          const dirIcon = document.createElement('span');
          dirIcon.className = 'tree-icon';
          dirIcon.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.2 1.4h5.4A1.2 1.2 0 0 1 14 5.6v6.2a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>';

          const label = document.createElement('span');
          label.className = 'tree-label';
          label.textContent = node.name;

          row.appendChild(chevron);
          row.appendChild(dirIcon);
          row.appendChild(label);
          row.addEventListener('click', () => {
            if (state.collapsedDirs.has(node.path)) {
              state.collapsedDirs.delete(node.path);
              dirWrap.classList.remove('collapsed');
            } else {
              state.collapsedDirs.add(node.path);
              dirWrap.classList.add('collapsed');
            }
          });

          const childrenWrap = document.createElement('div');
          childrenWrap.className = 'tree-children';
          childrenWrap.appendChild(buildBranch(node.children || [], depth + 1));

          dirWrap.appendChild(row);
          dirWrap.appendChild(childrenWrap);
          frag.appendChild(dirWrap);
        } else {
          const row = document.createElement('button');
          row.type = 'button';
          const isCurrent = activePath !== null && node.path.toLowerCase() === activePath;
          row.className = 'tree-row' + (isCurrent ? ' active' : '');
          row.style.paddingLeft = `${depth * 14 + 22}px`;
          row.title = node.path;

          const fileIcon = document.createElement('span');
          fileIcon.className = 'tree-icon';
          fileIcon.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none"><path d="M4 2.2h5.2l3 3V13.8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';

          const label = document.createElement('span');
          label.className = 'tree-label';
          label.textContent = node.name;

          const dotIdx = node.name.lastIndexOf('.');
          const ext = dotIdx > 0 ? node.name.slice(dotIdx + 1) : '';
          row.appendChild(fileIcon);
          row.appendChild(label);
          if (ext) {
            const badge = document.createElement('span');
            badge.className = 'tree-ext';
            badge.textContent = ext;
            row.appendChild(badge);
          }

          row.addEventListener('click', () => {
            postIpc({ type: 'open_file_path', path: node.path });
          });
          frag.appendChild(row);
        }
      }
      return frag;
    }

    filesTree.appendChild(buildBranch(visibleNodes, 0));
    if (folder.truncated) {
      const note = document.createElement('div');
      note.className = 'tree-truncated';
      note.textContent = 'Showing first 2,000 files';
      filesTree.appendChild(note);
    }
  }

  // ── JSON Viewer ────────────────────────────────────────────────
  // .json files render as a collapsible tree. The parser below keeps key
  // order, duplicate keys and the exact source text of numbers (so values
  // beyond JavaScript's safe-integer range are shown as written), and
  // reports the line/column of syntax errors.
  const JSON_CHUNK = 500;           // children rendered per "show more" step
  const JSON_LONG_STRING = 5000;    // longer strings are shortened until clicked
  const JSON_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const JSON_ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
  const jsonStates = new Map();     // tab id -> { path, expanded, shown, selected }
  let jsonView = null;              // what is on screen: { root, st, tree, pathLabel, selectedNode }

  function parseJsonText(text) {
    const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const n = s.length;
    let i = 0;
    let count = 0;
    const fail = (message) => {
      const err = new Error(message);
      err.pos = i;
      throw err;
    };
    const skipWs = () => {
      while (i < n) {
        const c = s.charCodeAt(i);
        if (c === 32 || c === 10 || c === 13 || c === 9) i++;
        else break;
      }
    };
    const parseString = () => {
      i++; // opening quote
      let out = '';
      let start = i;
      for (;;) {
        if (i >= n) fail('Unterminated string');
        const c = s.charCodeAt(i);
        if (c === 34) {
          out += s.slice(start, i);
          i++;
          return out;
        }
        if (c === 92) {
          out += s.slice(start, i);
          const e = s[i + 1];
          if (e === 'u') {
            const hex = s.slice(i + 2, i + 6);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid \\u escape');
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
          } else if (Object.prototype.hasOwnProperty.call(JSON_ESCAPES, e)) {
            out += JSON_ESCAPES[e];
            i += 2;
          } else {
            fail('Invalid escape sequence in string');
          }
          start = i;
          continue;
        }
        if (c < 32) fail('Line break or control character inside a string');
        i++;
      }
    };
    const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    const parseValue = (depth) => {
      if (depth > 1500) fail('Nesting is too deep');
      skipWs();
      if (i >= n) fail('Unexpected end of file');
      count++;
      const c = s[i];
      if (c === '{') {
        i++;
        const entries = [];
        skipWs();
        if (s[i] === '}') { i++; return { t: 'object', entries }; }
        for (;;) {
          skipWs();
          if (s[i] !== '"') fail('Expected a "quoted" property name');
          const key = parseString();
          skipWs();
          if (s[i] !== ':') fail('Expected ":" after the property name');
          i++;
          entries.push([key, parseValue(depth + 1)]);
          skipWs();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === '}') { i++; return { t: 'object', entries }; }
          fail('Expected "," or "}"');
        }
      }
      if (c === '[') {
        i++;
        const items = [];
        skipWs();
        if (s[i] === ']') { i++; return { t: 'array', items }; }
        for (;;) {
          items.push(parseValue(depth + 1));
          skipWs();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === ']') { i++; return { t: 'array', items }; }
          fail('Expected "," or "]"');
        }
      }
      if (c === '"') return { t: 'string', v: parseString() };
      if (c === '-' || (c >= '0' && c <= '9')) {
        NUMBER.lastIndex = i;
        const m = NUMBER.exec(s);
        if (!m) fail('Invalid number');
        i += m[0].length;
        return { t: 'number', raw: m[0] };
      }
      if (s.startsWith('true', i)) { i += 4; return { t: 'bool', v: true }; }
      if (s.startsWith('false', i)) { i += 5; return { t: 'bool', v: false }; }
      if (s.startsWith('null', i)) { i += 4; return { t: 'null' }; }
      fail(`Unexpected character ${JSON.stringify(c)}`);
    };
    try {
      const root = parseValue(0);
      skipWs();
      if (i < n) fail('Unexpected content after the end of the JSON value');
      return { ok: true, root, count };
    } catch (err) {
      const pos = typeof err.pos === 'number' ? err.pos : i;
      const before = s.slice(0, pos);
      const line = before.split('\n').length;
      const col = pos - before.lastIndexOf('\n');
      const message = err instanceof RangeError ? 'Nesting is too deep' : err.message;
      return { ok: false, message, line, col, lineText: s.split('\n')[line - 1] || '' };
    }
  }

  const isJsonContainer = (node) => node.t === 'object' || node.t === 'array';
  const jsonChildCount = (node) => (node.t === 'object' ? node.entries.length : node.items.length);
  const jsonChildPath = (parent, key, isIndex) =>
    isIndex ? `${parent}[${key}]` : JSON_IDENT.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`;

  function jsonChildren(node, path) {
    return node.t === 'object'
      ? node.entries.map(([k, v]) => ({ key: k, isIndex: false, node: v, path: jsonChildPath(path, k, false) }))
      : node.items.map((v, idx) => ({ key: String(idx), isIndex: true, node: v, path: jsonChildPath(path, idx, true) }));
  }

  /** Pretty JSON text of a node, with numbers exactly as written in the file. */
  function jsonToText(node, indent = '') {
    const inner = indent + '  ';
    switch (node.t) {
      case 'object':
        return node.entries.length === 0 ? '{}'
          : `{\n${node.entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${jsonToText(v, inner)}`).join(',\n')}\n${indent}}`;
      case 'array':
        return node.items.length === 0 ? '[]'
          : `[\n${node.items.map((v) => inner + jsonToText(v, inner)).join(',\n')}\n${indent}]`;
      case 'string': return JSON.stringify(node.v);
      case 'number': return node.raw;
      case 'bool': return String(node.v);
      default: return 'null';
    }
  }

  /** Expansion state for this tab; reset when the tab shows another file. */
  function jsonStateFor(tab, doc, parsed) {
    const id = tab ? tab.id : 'none';
    let st = jsonStates.get(id);
    if (!st || st.path !== doc.path) {
      st = { path: doc.path, expanded: new Set(['$']), shown: new Map(), selected: '$' };
      if (parsed.ok) {
        if (parsed.count <= 400) {
          jsonCollectContainers(parsed.root, '$', Infinity).forEach((p) => st.expanded.add(p));
        } else if (isJsonContainer(parsed.root) && jsonChildCount(parsed.root) <= 50) {
          jsonCollectContainers(parsed.root, '$', 1).forEach((p) => st.expanded.add(p));
        }
      }
      jsonStates.set(id, st);
    }
    return st;
  }

  /** Paths of container nodes down to `maxDepth` levels below `path`. */
  function jsonCollectContainers(node, path, maxDepth, out = []) {
    if (!isJsonContainer(node)) return out;
    out.push(path);
    if (maxDepth <= 0) return out;
    for (const child of jsonChildren(node, path)) {
      jsonCollectContainers(child.node, child.path, maxDepth - 1, out);
    }
    return out;
  }

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function jsonPrimitive(node) {
    if (node.t === 'string') {
      const shown = JSON.stringify(node.v);
      if (/^https?:\/\/\S+$/i.test(node.v)) {
        const a = el('a', 'jn-val jn-string', shown);
        a.href = node.v; // opened externally by the shared link handler
        return a;
      }
      if (shown.length > JSON_LONG_STRING) {
        const span = el('span', 'jn-val jn-string', shown.slice(0, JSON_LONG_STRING));
        const more = el('span', 'jn-more', ` … +${(shown.length - JSON_LONG_STRING).toLocaleString()} chars`);
        more.title = 'Show the whole string';
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          span.textContent = shown;
        });
        span.appendChild(more);
        return span;
      }
      return el('span', 'jn-val jn-string', shown);
    }
    if (node.t === 'number') return el('span', 'jn-val jn-number', node.raw);
    if (node.t === 'bool') return el('span', 'jn-val jn-bool', String(node.v));
    return el('span', 'jn-val jn-null', 'null');
  }

  function renderJsonNode(node, path, key, isIndex, depth, last) {
    const st = jsonView.st;
    const wrap = el('div', 'jn');
    wrap.dataset.path = path;
    const line = el('div', 'jn-line');
    line.style.paddingLeft = `${depth * 18 + 6}px`;
    if (st.selected === path) line.classList.add('selected');
    const comma = last ? '' : ',';
    const container = isJsonContainer(node);
    const count = container ? jsonChildCount(node) : 0;
    const expanded = container && count > 0 && st.expanded.has(path);

    const toggle = el('span', 'jn-toggle', container && count > 0 ? (expanded ? '▾' : '▸') : '');
    line.appendChild(toggle);
    if (key !== null) {
      line.appendChild(el('span', isIndex ? 'jn-key jn-index' : 'jn-key', isIndex ? key : JSON.stringify(key)));
      line.appendChild(el('span', 'jn-punct', ': '));
    }

    const rerender = () => {
      const fresh = renderJsonNode(node, path, key, isIndex, depth, last);
      wrap.replaceWith(fresh);
    };
    // Click a row to select it (path / copy); clicking an object or array
    // row also expands or collapses it.
    line.addEventListener('click', (e) => {
      if (e.target.closest('a, .jn-more')) return;
      if (window.getSelection && String(window.getSelection()).length > 0) return; // selecting text
      selectJsonPath(path, node, line);
      if (container && count > 0) {
        if (st.expanded.has(path)) st.expanded.delete(path);
        else st.expanded.add(path);
        rerender();
      }
    });

    if (!container) {
      line.appendChild(jsonPrimitive(node));
      if (comma) line.appendChild(el('span', 'jn-punct', comma));
      wrap.appendChild(line);
      return wrap;
    }

    const [open, close] = node.t === 'object' ? ['{', '}'] : ['[', ']'];
    const noun = node.t === 'object' ? (count === 1 ? 'key' : 'keys') : (count === 1 ? 'item' : 'items');
    if (!expanded) {
      line.appendChild(el('span', 'jn-punct', open));
      if (count > 0) line.appendChild(el('span', 'jn-ellipsis', '…'));
      line.appendChild(el('span', 'jn-punct', close + comma));
      if (count > 0) line.appendChild(el('span', 'jn-count', `${count.toLocaleString()} ${noun}`));
      wrap.appendChild(line);
      return wrap;
    }

    line.appendChild(el('span', 'jn-punct', open));
    line.appendChild(el('span', 'jn-count', `${count.toLocaleString()} ${noun}`));
    wrap.appendChild(line);

    const children = el('div', 'jn-children');
    const limit = st.shown.get(path) || JSON_CHUNK;
    const list = jsonChildren(node, path);
    list.slice(0, limit).forEach((child, idx) => {
      children.appendChild(renderJsonNode(child.node, child.path, child.key, child.isIndex, depth + 1, idx === list.length - 1));
    });
    if (list.length > limit) {
      const more = el('div', 'jn-line jn-show-more');
      more.style.paddingLeft = `${(depth + 1) * 18 + 24}px`;
      const remaining = list.length - limit;
      more.textContent = `Show ${Math.min(JSON_CHUNK, remaining).toLocaleString()} more (${remaining.toLocaleString()} remaining)`;
      more.addEventListener('click', () => {
        st.shown.set(path, limit + JSON_CHUNK);
        rerender();
      });
      children.appendChild(more);
    }
    wrap.appendChild(children);

    const closing = el('div', 'jn-line');
    closing.style.paddingLeft = `${depth * 18 + 6}px`;
    closing.appendChild(el('span', 'jn-toggle', ''));
    closing.appendChild(el('span', 'jn-punct', close + comma));
    wrap.appendChild(closing);
    return wrap;
  }

  function selectJsonPath(path, node, line) {
    if (!jsonView) return;
    jsonView.st.selected = path;
    jsonView.selectedNode = node;
    jsonView.pathLabel.textContent = path;
    jsonView.pathLabel.title = path;
    jsonView.tree.querySelectorAll('.jn-line.selected').forEach((l) => l.classList.remove('selected'));
    if (line) line.classList.add('selected');
  }

  function rerenderJsonTree() {
    if (!jsonView) return;
    const keepScroll = readerScroll.scrollTop;
    jsonView.tree.replaceChildren(renderJsonNode(jsonView.root, '$', null, false, 0, true));
    tagJsonTopLevel();
    readerScroll.scrollTop = keepScroll;
  }

  /** Gives top-level rows ids so the Outline can jump to them. */
  function tagJsonTopLevel() {
    if (!jsonView || jsonView.root.t !== 'object') return;
    const top = jsonView.tree.querySelector('.jn > .jn-children');
    if (!top) return;
    Array.from(top.children).forEach((row, idx) => { if (row.classList.contains('jn')) row.id = `json-top-${idx}`; });
  }

  async function copyText(text, okMessage) {
    try {
      await navigator.clipboard.writeText(text);
      window.__MDV_TOAST__(okMessage);
      return;
    } catch (_) {
      // Falls through: the async API needs a focused window.
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    window.__MDV_TOAST__(ok ? okMessage : 'Could not copy to the clipboard', !ok);
  }

  /**
   * Renders a JSON document into `container` and returns Outline entries
   * (top-level keys of an object).
   */
  function renderJsonDocument(container, doc, tab) {
    const parsed = parseJsonText(doc.raw_markdown || '');
    container.replaceChildren();
    const view = el('div', 'json-view');
    container.appendChild(view);

    if (!parsed.ok) {
      jsonView = null;
      const box = el('div', 'json-error');
      box.appendChild(el('div', 'json-error-title', `Invalid JSON — line ${parsed.line}, column ${parsed.col}`));
      box.appendChild(el('div', 'json-error-msg', parsed.message));
      const code = el('pre', 'json-error-line');
      code.dir = 'ltr';
      code.textContent = `${parsed.lineText}\n${' '.repeat(Math.max(0, parsed.col - 1))}^`;
      box.appendChild(code);
      box.appendChild(el('div', 'json-error-hint', 'Fix it in the editor (Ctrl+E) or view the raw text (Ctrl+U).'));
      view.appendChild(box);
      return [];
    }

    const st = jsonStateFor(tab, doc, parsed);
    const bar = el('div', 'json-toolbar');
    const btn = (label, title, onClick) => {
      const b = el('button', 'json-btn', label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', onClick);
      bar.appendChild(b);
      return b;
    };
    btn('Expand all', 'Expand every level', () => {
      const tooBig = parsed.count > 50000;
      jsonCollectContainers(parsed.root, '$', tooBig ? 3 : Infinity).forEach((p) => st.expanded.add(p));
      if (tooBig) window.__MDV_TOAST__('Large file: expanded the first 3 levels');
      rerenderJsonTree();
    });
    btn('Collapse all', 'Collapse to the top level', () => {
      st.expanded = new Set(['$']);
      rerenderJsonTree();
    });
    const pathLabel = el('span', 'json-path', st.selected || '$');
    pathLabel.dir = 'ltr';
    bar.appendChild(pathLabel);
    btn('Copy path', 'Copy the path of the selected item', () => copyText(jsonView.st.selected || '$', 'Path copied'));
    btn('Copy value', 'Copy the selected item as JSON', () =>
      copyText(jsonToText(jsonView.selectedNode || parsed.root), 'Value copied'));
    const kinds = { object: 'Object', array: 'Array' };
    const summary = isJsonContainer(parsed.root)
      ? `${kinds[parsed.root.t]} · ${jsonChildCount(parsed.root).toLocaleString()} ${parsed.root.t === 'object' ? 'keys' : 'items'} · ${parsed.count.toLocaleString()} values`
      : 'Single value';
    bar.appendChild(el('span', 'json-summary', summary));
    view.appendChild(bar);

    const tree = el('div', 'json-tree');
    tree.dir = 'ltr';
    view.appendChild(tree);
    jsonView = { root: parsed.root, st, tree, pathLabel, selectedNode: parsed.root, count: parsed.count };
    tree.appendChild(renderJsonNode(parsed.root, '$', null, false, 0, true));
    tagJsonTopLevel();

    return parsed.root.t === 'object'
      ? parsed.root.entries.slice(0, 500).map(([k], idx) => ({ id: `json-top-${idx}`, level: 1, text: k }))
      : [];
  }

  /**
   * For Ctrl+F in a JSON document: expands every collapsed branch that holds
   * a matching key or value, so the in-page search can find it.
   */
  function revealJsonMatches(needle) {
    if (!jsonView || !needle || jsonView.count > 300000) return;
    const st = jsonView.st;
    let changed = false;
    let matches = 0;
    const walk = (node, path, ancestors) => {
      if (matches > 2000) return;
      if (!isJsonContainer(node)) {
        const text = node.t === 'string' ? node.v : node.t === 'number' ? node.raw : node.t === 'bool' ? String(node.v) : 'null';
        if (foldForSearch(text).folded.includes(needle)) reveal(ancestors);
        return;
      }
      const kids = jsonChildren(node, path);
      kids.forEach((child, idx) => {
        const chain = [...ancestors, { path, idx }];
        if (!child.isIndex && foldForSearch(child.key).folded.includes(needle)) reveal(chain);
        walk(child.node, child.path, chain);
      });
    };
    const reveal = (chain) => {
      matches++;
      for (const { path, idx } of chain) {
        if (!st.expanded.has(path)) { st.expanded.add(path); changed = true; }
        const limit = st.shown.get(path) || JSON_CHUNK;
        if (idx >= limit) { st.shown.set(path, Math.ceil((idx + 1) / JSON_CHUNK) * JSON_CHUNK); changed = true; }
      }
    };
    walk(jsonView.root, '$', []);
    if (changed) rerenderJsonTree();
  }

  // ── Search Text Folding (shared by Ctrl+F and folder search) ───
  // Case-insensitive and Arabic-aware, mirroring search.rs: tashkeel and
  // tatweel are ignored, أ إ آ ٱ → ا, ى → ي, ة → ه.
  const ARABIC_FOLD = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه' };
  const IGNORED_MARKS = /[ً-ٰٟـۖ-ۭ]/;

  /** Returns the folded text and, per folded char, its index in `text`. */
  function foldForSearch(text) {
    let folded = '';
    const map = [];
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (IGNORED_MARKS.test(ch)) continue;
      let f = ARABIC_FOLD[ch];
      if (!f) {
        const lower = ch.toLowerCase();
        f = lower.length === 1 ? lower : ch;
      }
      folded += f;
      map.push(i);
    }
    return { folded, map };
  }

  // ── Folder Search (Ctrl+Shift+F) ───────────────────────────────
  const search = { id: 0, timer: null, results: null, collapsed: new Set() };

  function openSearchPanel() {
    state.tocVisible = true;
    setSidebarTab('search');
    searchInput.focus();
    searchInput.select();
  }

  function resetFolderSearch() {
    search.id++;
    search.results = null;
    search.collapsed.clear();
    renderSearchPanel();
  }

  function startFolderSearch() {
    clearTimeout(search.timer);
    const query = searchInput.value.trim();
    search.id++;
    if (!state.folder || foldForSearch(query).folded.length < 2) {
      search.results = null;
      renderSearchPanel();
      return;
    }
    searchStatus.textContent = 'Searching…';
    postIpc({ type: 'search_folder', id: search.id, root: state.folder.root_path, query });
  }

  window.__MDV_SEARCH_RESULTS__ = function (results) {
    if (!results || results.id !== search.id) return; // a newer search is running
    search.results = results;
    search.collapsed.clear();
    renderSearchPanel();
  };

  function renderSearchPanel() {
    searchResults.replaceChildren();
    const query = searchInput.value.trim();

    if (!state.folder) {
      searchStatus.textContent = '';
      const empty = document.createElement('div');
      empty.className = 'tree-empty';
      const p = document.createElement('span');
      p.textContent = 'Open a folder to search all of its Markdown files.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-secondary';
      btn.textContent = 'Open Folder';
      btn.addEventListener('click', () => postIpc({ type: 'open_folder_dialog' }));
      empty.append(p, btn);
      searchResults.appendChild(empty);
      return;
    }

    const r = search.results;
    if (!query || foldForSearch(query).folded.length < 2) {
      searchStatus.textContent = query ? 'Type at least 2 characters' : `Search in ${state.folder.root_name}`;
      return;
    }
    if (!r || r.query !== query) return; // results for this text are on their way

    const fileWord = (n) => (n === 1 ? 'file' : 'files');
    searchStatus.textContent = r.total_hits
      ? `${r.total_hits} result${r.total_hits === 1 ? '' : 's'} in ${r.files.length} ${fileWord(r.files.length)}`
        + (r.truncated ? ' (showing the first ones)' : '')
      : `No results in ${r.files_searched} ${fileWord(r.files_searched)}`;

    for (const file of r.files) {
      const group = document.createElement('div');
      group.className = 'search-file';
      group.classList.toggle('collapsed', search.collapsed.has(file.path));

      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'search-file-row';
      head.title = file.path;
      const name = document.createElement('span');
      name.className = 'search-file-name';
      name.textContent = file.name;
      const dir = document.createElement('span');
      dir.className = 'search-file-dir';
      dir.textContent = file.rel_dir;
      const count = document.createElement('span');
      count.className = 'search-count';
      count.textContent = String(file.hit_count);
      head.append(name, dir, count);
      head.addEventListener('click', () => {
        const collapsed = group.classList.toggle('collapsed');
        if (collapsed) search.collapsed.add(file.path);
        else search.collapsed.delete(file.path);
      });

      const hits = document.createElement('div');
      hits.className = 'search-hits';
      for (const hit of file.hits) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'search-hit';
        const line = document.createElement('span');
        line.className = 'search-hit-line';
        line.textContent = String(hit.line);
        const text = document.createElement('span');
        text.className = 'search-hit-text';
        text.dir = 'auto';
        const mark = document.createElement('mark');
        mark.textContent = hit.matched;
        text.append(document.createTextNode(hit.before), mark, document.createTextNode(hit.after));
        row.append(line, text);
        row.addEventListener('click', () => openSearchHit(file.path, r.query, hit.occurrence));
        hits.appendChild(row);
      }
      if (file.hit_count > file.hits.length) {
        const more = document.createElement('div');
        more.className = 'search-more';
        more.textContent = `+${file.hit_count - file.hits.length} more in this file`;
        hits.appendChild(more);
      }
      group.append(head, hits);
      searchResults.appendChild(group);
    }
  }

  /** Opens (or switches to) the file and highlights the chosen match. */
  function openSearchHit(path, query, occurrence) {
    const key = (p) => p.toLowerCase();
    const open = state.tabs.find((t) => t.kind === 'doc' && t.doc && key(t.doc.path) === key(path));
    if (open) {
      if (open.id === state.activeTabId) {
        showFindResult(query, occurrence);
      } else {
        state.pendingFind = { path: open.doc.path, query, occurrence };
        activateTab(open.id);
      }
      return;
    }
    state.pendingFind = { path, query, occurrence };
    postIpc({ type: 'open_file_path', path });
  }

  /** Runs Ctrl+F for `query` and jumps to its n-th match (or the last one). */
  function showFindResult(query, occurrence) {
    findInput.value = query;
    openFindBar();
    runFind(query);
    if (state.hits.length > 0) {
      jumpToHit(Math.min(occurrence, state.hits.length - 1));
    }
  }

  searchInput.addEventListener('input', () => {
    clearTimeout(search.timer);
    search.timer = setTimeout(startFolderSearch, 250);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      startFolderSearch();
    } else if (e.key === 'Escape') {
      searchInput.value = '';
      resetFolderSearch();
    }
  });

  // ── In-Document Search (Ctrl+F) ────────────────────────────────
  function clearFindHighlights() {
    mdBody.querySelectorAll('mark.mdv-hit').forEach((mark) => {
      const parent = mark.parentNode;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
    state.hits = [];
    state.hitIdx = -1;
    findCount.textContent = '0 / 0';
  }

  function runFind(query) {
    clearFindHighlights();
    const q = query.trim();
    if (!q) return;

    const needle = foldForSearch(q).folded;
    if (!needle) return;
    const cur = activeTab();
    if (cur && cur.doc && cur.doc.is_json) revealJsonMatches(needle);
    const walker = document.createTreeWalker(mdBody, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && node.parentElement.closest('.mermaid, script, style, button')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      textNodes.push(current);
    }

    for (const node of textNodes) {
      const text = node.nodeValue;
      const { folded, map } = foldForSearch(text);
      let idx = folded.indexOf(needle);
      if (idx === -1) continue;

      const frag = document.createDocumentFragment();
      let lastIdx = 0;
      while (idx !== -1) {
        // Map the folded match back to the original text, keeping any
        // diacritics that trail its last letter.
        const start = map[idx];
        const endFolded = idx + needle.length;
        const end = endFolded < map.length ? map[endFolded] : text.length;
        if (start > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, start)));
        }
        const mark = document.createElement('mark');
        mark.className = 'mdv-hit';
        mark.textContent = text.slice(start, end);
        frag.appendChild(mark);
        state.hits.push(mark);
        lastIdx = end;
        idx = folded.indexOf(needle, endFolded);
      }
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      node.parentNode.replaceChild(frag, node);
    }

    if (state.hits.length > 0) {
      jumpToHit(0);
    }
  }

  function jumpToHit(index) {
    if (state.hits.length === 0) return;
    if (state.hitIdx >= 0 && state.hits[state.hitIdx]) {
      state.hits[state.hitIdx].classList.remove('active');
    }
    state.hitIdx = (index + state.hits.length) % state.hits.length;
    const hit = state.hits[state.hitIdx];
    hit.classList.add('active');
    hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
    findCount.textContent = `${state.hitIdx + 1} / ${state.hits.length}`;
  }

  function openFindBar() {
    const cur = activeTab();
    if (!cur || cur.kind !== 'doc') return;
    findBar.classList.remove('hidden');
    btnFind.classList.add('active');
    findInput.focus();
    findInput.select();
  }

  function closeFindBar() {
    findBar.classList.add('hidden');
    btnFind.classList.remove('active');
    clearFindHighlights();
  }

  // ── Links Handling (External, Anchors & Relative Docs) ───────────
  function slugifyHeading(text) {
    let out = '';
    let prevDash = false;
    for (const ch of (text || '').trim()) {
      if (/[\p{L}\p{N}]/u.test(ch)) {
        out += ch.toLowerCase();
        prevDash = false;
      } else if ((/\s|-|_/.test(ch)) && out.length > 0 && !prevDash) {
        out += '-';
        prevDash = true;
      }
    }
    return out.replace(/-+$/, '');
  }

  function findHeadingByAnchor(rawAnchor) {
    let decoded = rawAnchor;
    try {
      decoded = decodeURIComponent(rawAnchor);
    } catch (_) {}
    const direct = document.getElementById(decoded) || document.getElementById(rawAnchor);
    if (direct) return direct;
    const targetSlug = slugifyHeading(decoded);
    if (!targetSlug) return null;
    const headings = Array.from(mdBody.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    // Exact (de-duplicated) slug first, so `#intro-1` reaches the second "Intro".
    return headings.find((h) => h.dataset.slug === targetSlug)
      || headings.find((h) => slugifyHeading(h.textContent) === targetSlug)
      || null;
  }

  function handleLinkActivation(e) {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const link = e.target.closest && e.target.closest('a');
    if (!link) return;
    e.preventDefault();

    const href = (link.getAttribute('href') || '').trim();
    if (!href) return;
    const lower = href.toLowerCase();

    if (lower.startsWith('http://') || lower.startsWith('https://') || lower.startsWith('mailto:')) {
      postIpc({ type: 'open_external', url: href });
    } else if (lower.startsWith('www.')) {
      postIpc({ type: 'open_external', url: 'https://' + href });
    } else if (href.startsWith('#')) {
      const target = findHeadingByAnchor(href.slice(1));
      if (target) {
        const top = Math.max(0, target.offsetTop - 20);
        readerScroll.scrollTo({ top, behavior: 'smooth' });
      }
      if (link.classList.contains('mdv-heading-anchor') && navigator.clipboard) {
        navigator.clipboard.writeText(href).then(() => {
          link.textContent = '✓';
          setTimeout(() => { link.textContent = '#'; }, 1200);
        }).catch(() => {});
      }
    } else {
      const cur = activeTab();
      if (cur && cur.kind === 'doc' && cur.doc && cur.doc.path) {
        postIpc({ type: 'open_relative_link', current_path: cur.doc.path, href });
      }
    }
  }

  mdBody.addEventListener('click', handleLinkActivation);
  mdBody.addEventListener('auxclick', handleLinkActivation);

  // ── UI Button Bindings & Shortcuts ─────────────────────────────
  document.getElementById('btn-new-tab').addEventListener('click', createNewTab);
  if (btnTabsLeft && btnTabsRight) {
    btnTabsLeft.addEventListener('click', () => {
      tabsList.scrollBy({ left: -220, behavior: 'smooth' });
    });
    btnTabsRight.addEventListener('click', () => {
      tabsList.scrollBy({ left: 220, behavior: 'smooth' });
    });
  }
  tabsList.addEventListener(
    'wheel',
    (e) => {
      if (tabsList.scrollWidth > tabsList.clientWidth + 2) {
        e.preventDefault();
        tabsList.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        updateTabScrollButtons();
      }
    },
    { passive: false }
  );
  tabsList.addEventListener('scroll', updateTabScrollButtons, { passive: true });
  window.addEventListener('resize', updateTabScrollButtons, { passive: true });
  document.getElementById('btn-welcome-open').addEventListener('click', () => postIpc({ type: 'open_dialog' }));
  document.getElementById('btn-welcome-folder').addEventListener('click', () => postIpc({ type: 'open_folder_dialog' }));
  document.getElementById('btn-welcome-demo').addEventListener('click', () => postIpc({ type: 'open_demo' }));

  // ── Recent Files (new-tab page) ────────────────────────────────
  const welcomeRecent = document.getElementById('welcome-recent');
  const recentList = document.getElementById('recent-list');
  const RECENT_ICONS = {
    file: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M4 2.2h5.2l3 3V13.8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    folder: '<svg width="15" height="15" viewBox="0 0 16 16" fill="none"><path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3l1.2 1.4h5.4A1.2 1.2 0 0 1 14 5.6v6.2a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>',
  };

  function timeAgo(unixSecs) {
    const secs = Math.max(0, Date.now() / 1000 - unixSecs);
    if (secs < 60) return 'just now';
    if (secs < 3600) return `${Math.floor(secs / 60)} min ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)} h ago`;
    const days = Math.floor(secs / 86400);
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days} days ago`;
    return new Date(unixSecs * 1000).toLocaleDateString();
  }

  /** Last two folders of a path, e.g. `…\docs\guide`; the row tooltip has the full path. */
  function shortDir(dir) {
    const sep = dir.includes('\\') ? '\\' : '/';
    const parts = dir.split(sep).filter(Boolean);
    return parts.length > 2 ? `…${sep}${parts.slice(-2).join(sep)}` : dir;
  }

  window.__MDV_SET_RECENT__ = function (items) {
    const list = Array.isArray(items) ? items : [];
    recentList.replaceChildren();
    welcomeRecent.classList.toggle('hidden', list.length === 0);
    for (const item of list) {
      const wrap = document.createElement('div');
      wrap.className = 'recent-item';

      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'recent-row';
      row.dataset.kind = item.kind;
      row.title = item.path;
      const icon = document.createElement('span');
      icon.className = 'recent-icon';
      icon.innerHTML = RECENT_ICONS[item.kind] || RECENT_ICONS.file; // static markup only
      const name = document.createElement('span');
      name.className = 'recent-name';
      name.textContent = item.name;
      const dir = document.createElement('span');
      dir.className = 'recent-dir';
      dir.textContent = shortDir(item.dir);
      const when = document.createElement('span');
      when.className = 'recent-time';
      when.textContent = timeAgo(item.opened_at);
      row.append(icon, name, dir, when);
      row.addEventListener('click', () => postIpc({ type: 'open_recent', path: item.path }));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'recent-remove';
      remove.title = 'Remove from Recent';
      remove.setAttribute('aria-label', `Remove ${item.name} from Recent`);
      remove.textContent = '✕';
      remove.addEventListener('click', () => postIpc({ type: 'remove_recent', path: item.path }));

      wrap.append(row, remove);
      recentList.appendChild(wrap);
    }
  };

  document.getElementById('btn-recent-clear').addEventListener('click', () => postIpc({ type: 'clear_recent' }));
  btnOpenFolder.addEventListener('click', () => postIpc({ type: 'open_folder_dialog' }));
  btnFilesOpen.addEventListener('click', () => postIpc({ type: 'open_folder_dialog' }));
  btnFilesRefresh.addEventListener('click', () => {
    if (state.folder) postIpc({ type: 'refresh_folder', path: state.folder.root_path });
  });
  filesFilter.addEventListener('input', () => renderFileTree());
  tabOutline.addEventListener('click', () => setSidebarTab('outline'));
  tabFiles.addEventListener('click', () => setSidebarTab('files'));
  tabSearch.addEventListener('click', () => {
    setSidebarTab('search');
    searchInput.focus();
  });

  btnToc.addEventListener('click', () => {
    state.tocVisible = !state.tocVisible;
    updateSidebarVisibility();
    saveSessionNow();
  });

  btnFind.addEventListener('click', () => {
    if (findBar.classList.contains('hidden')) openFindBar();
    else closeFindBar();
  });
  document.getElementById('find-close').addEventListener('click', closeFindBar);
  document.getElementById('find-next').addEventListener('click', () => jumpToHit(state.hitIdx + 1));
  document.getElementById('find-prev').addEventListener('click', () => jumpToHit(state.hitIdx - 1));
  findInput.addEventListener('input', () => runFind(findInput.value));
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      jumpToHit(state.hitIdx + (e.shiftKey ? -1 : 1));
    } else if (e.key === 'Escape') {
      closeFindBar();
    }
  });

  document.getElementById('btn-theme').addEventListener('click', () => applyTheme(!state.dark));
  btnEdit.addEventListener('click', () => applyEditMode(!state.editMode));
  btnRaw.addEventListener('click', () => applyRawMode(!state.rawMode));
  btnWide.addEventListener('click', () => applyWideMode(!state.wideMode));

  // ── Typography Popover Bindings ────────────────────────────────
  function closeFontPopover() {
    if (!fontPopover) return;
    fontPopover.classList.add('hidden');
    btnFont.classList.remove('active');
    btnFont.setAttribute('aria-expanded', 'false');
  }

  btnFont.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = fontPopover.classList.contains('hidden');
    fontPopover.classList.toggle('hidden', !opening);
    btnFont.classList.toggle('active', opening);
    btnFont.setAttribute('aria-expanded', String(opening));
  });

  fontPopover.querySelectorAll('.font-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTypography(btn.dataset.font, state.lineHeight);
    });
  });

  fontPopover.querySelectorAll('.lh-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTypography(state.fontFamily, btn.dataset.lh);
    });
  });

  document.addEventListener('click', (e) => {
    if (
      fontPopover &&
      !fontPopover.classList.contains('hidden') &&
      !fontPopover.contains(e.target) &&
      !btnFont.contains(e.target)
    ) {
      closeFontPopover();
    }
  });

  // ── Split Editor Live Preview, Toolbar, Resizer & Save ─────────
  let livePreviewTimer = null;
  let tabsRenderTimer = null;

  function saveActiveTab(force = false) {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) return;
    const content = state.editMode
      ? mdEditor.value
      : typeof tab.draft === 'string'
        ? tab.draft
        : tab.doc.raw_markdown || '';
    postIpc({
      type: 'save_file',
      path: tab.doc.path,
      content,
      base_hash: tab.doc.content_hash || null,
      force: force === true,
    });
  }

  btnEditorSave.addEventListener('click', saveActiveTab);

  mdEditor.addEventListener('input', () => {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) return;
    const val = mdEditor.value;
    const wasDirty = Boolean(tab.dirty);
    tab.draft = val;
    tab.dirty = val !== (tab.doc.raw_markdown || '');
    updateEditorSaveState();
    if (wasDirty !== tab.dirty) {
      clearTimeout(tabsRenderTimer);
      tabsRenderTimer = setTimeout(renderTabs, 50);
    }
    clearTimeout(livePreviewTimer);
    livePreviewTimer = setTimeout(() => {
      postIpc({ type: 'render_live_preview', path: tab.doc.path, content: val });
    }, 120);
  });

  mdEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = mdEditor.selectionStart;
      const end = mdEditor.selectionEnd;
      mdEditor.setRangeText('  ', s, end, 'end');
      mdEditor.dispatchEvent(new Event('input'));
    }
  });

  let syncingScroll = false;
  mdEditor.addEventListener(
    'scroll',
    () => {
      if (!state.editMode || syncingScroll) return;
      const maxEd = mdEditor.scrollHeight - mdEditor.clientHeight;
      const maxPrev = readerScroll.scrollHeight - readerScroll.clientHeight;
      if (maxEd <= 0 || maxPrev <= 0) return;
      syncingScroll = true;
      readerScroll.scrollTop = (mdEditor.scrollTop / maxEd) * maxPrev;
      requestAnimationFrame(() => {
        syncingScroll = false;
      });
    },
    { passive: true }
  );

  function insertEditorFormat(fmt) {
    const start = mdEditor.selectionStart;
    const end = mdEditor.selectionEnd;
    const sel = mdEditor.value.slice(start, end);
    let rep = '';
    let selOffStart = 0;
    let selOffEnd = 0;
    switch (fmt) {
      case 'bold':
        rep = `**${sel || 'bold text'}**`;
        selOffStart = 2;
        selOffEnd = rep.length - 2;
        break;
      case 'italic':
        rep = `*${sel || 'italic text'}*`;
        selOffStart = 1;
        selOffEnd = rep.length - 1;
        break;
      case 'heading':
        rep = `\n## ${sel || 'Section Heading'}\n`;
        selOffStart = 4;
        selOffEnd = rep.length - 1;
        break;
      case 'code':
        if (sel.includes('\n')) {
          rep = `\n\`\`\`\n${sel}\n\`\`\`\n`;
          selOffStart = 5;
          selOffEnd = 5 + sel.length;
        } else {
          rep = `\`${sel || 'code'}\``;
          selOffStart = 1;
          selOffEnd = rep.length - 1;
        }
        break;
      case 'link':
        rep = `[${sel || 'link text'}](https://example.com)`;
        selOffStart = rep.indexOf('https://');
        selOffEnd = rep.length - 1;
        break;
      case 'table':
        rep = `\n| Column 1 | Column 2 |\n| :--- | :--- |\n| Value 1 | Value 2 |\n`;
        selOffStart = 3;
        selOffEnd = 11;
        break;
      case 'math':
        rep = `\n$$\n${sel || 'E = mc^2'}\n$$\n`;
        selOffStart = 4;
        selOffEnd = rep.length - 4;
        break;
      case 'mermaid':
        rep = `\n\`\`\`mermaid\nflowchart LR\n  A[Start] --> B[End]\n\`\`\`\n`;
        selOffStart = 12;
        selOffEnd = rep.length - 5;
        break;
      default:
        return;
    }
    mdEditor.focus();
    mdEditor.setRangeText(rep, start, end, 'end');
    if (!sel && selOffEnd > selOffStart) {
      mdEditor.setSelectionRange(start + selOffStart, start + selOffEnd);
    }
    mdEditor.dispatchEvent(new Event('input'));
  }

  document.querySelectorAll('.ed-btn[data-fmt]').forEach((btn) => {
    btn.addEventListener('click', () => insertEditorFormat(btn.dataset.fmt));
  });

  let resizingSplit = false;
  splitResizer.addEventListener('mousedown', (e) => {
    if (!state.editMode) return;
    e.preventDefault();
    resizingSplit = true;
    splitResizer.classList.add('dragging');
  });
  document.addEventListener('mousemove', (e) => {
    if (!resizingSplit) return;
    const rect = docSplit.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.max(25, Math.min(75, ((e.clientX - rect.left) / rect.width) * 100));
    editorPane.style.flex = `0 0 ${pct.toFixed(1)}%`;
  });
  document.addEventListener('mouseup', () => {
    if (resizingSplit) {
      resizingSplit = false;
      splitResizer.classList.remove('dragging');
    }
  });
  btnCopyRaw.addEventListener('click', async () => {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) return;
    try {
      await navigator.clipboard.writeText(tab.doc.raw_markdown || '');
      btnCopyRaw.textContent = 'Copied!';
      setTimeout(() => { btnCopyRaw.textContent = 'Copy Raw'; }, 1400);
    } catch (_) {}
  });
  document.getElementById('btn-zoom-in').addEventListener('click', () => applyZoom(state.zoom + 10));
  document.getElementById('btn-zoom-out').addEventListener('click', () => applyZoom(state.zoom - 10));
  btnZoomReset.addEventListener('click', () => applyZoom(100));
  document.getElementById('btn-print').addEventListener('click', () => openPrintModal(false));
  document.getElementById('btn-export-pdf').addEventListener('click', () => openPrintModal(true));

  // ── Standalone HTML Export ─────────────────────────────────────
  // Sends the document exactly as rendered (math, diagrams, highlighting
  // done); the backend embeds styles, fonts and local images into one file.
  function exportHtml() {
    const tab = activeTab();
    if (!tab || tab.kind !== 'doc' || !tab.doc) {
      window.__MDV_TOAST__('Open a document to export it', true);
      return;
    }
    if (tab.doc.is_json) {
      window.__MDV_TOAST__('HTML export is for Markdown documents — use Print / PDF for JSON', true);
      return;
    }
    const container = document.createElement('div');
    for (const child of Array.from(mdBody.childNodes)) {
      container.appendChild(child.cloneNode(true));
    }
    container.querySelectorAll('.copy-btn').forEach((el) => el.remove());
    container.querySelectorAll('mark.mdv-hit').forEach((m) => m.replaceWith(document.createTextNode(m.textContent)));
    // In the viewer, #anchors are resolved by script; in the file they need real ids.
    container.querySelectorAll('h1[data-slug], h2[data-slug], h3[data-slug], h4[data-slug], h5[data-slug], h6[data-slug]')
      .forEach((h) => { if (h.dataset.slug) h.id = h.dataset.slug; });

    const baseName = (tab.doc.filename || 'document').replace(/\.[^.]+$/, '');
    postIpc({
      type: 'export_html',
      suggested_name: `${baseName}.html`,
      current_path: tab.doc.path === 'Welcome-Demo.md' ? null : tab.doc.path,
      export: {
        title: baseName,
        body_html: container.innerHTML,
        body_class: mdBody.className,
        dark: state.dark,
        font_css: (FONT_STACKS[state.fontFamily] || FONT_STACKS.system).css,
        line_height: LINE_HEIGHTS[state.lineHeight] || LINE_HEIGHTS.normal,
      },
    });
  }

  document.getElementById('btn-export-html').addEventListener('click', exportHtml);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (fontPopover && !fontPopover.classList.contains('hidden')) {
        e.preventDefault();
        closeFontPopover();
        return;
      }
      if (printState.open) {
        e.preventDefault();
        closePrintModal();
        return;
      }
    }
    if (!e.ctrlKey && !e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === 't') {
      e.preventDefault();
      createNewTab();
    } else if (k === 'f' && e.shiftKey) {
      e.preventDefault();
      openSearchPanel();
    } else if (k === 'o' && e.shiftKey) {
      e.preventDefault();
      postIpc({ type: 'open_folder_dialog' });
    } else if (k === 'o') {
      e.preventDefault();
      postIpc({ type: 'open_dialog' });
    } else if (k === 'w') {
      const tab = activeTab();
      if (tab) {
        e.preventDefault();
        closeTab(tab.id);
      }
    } else if (k === 'b') {
      e.preventDefault();
      btnToc.click();
    } else if (k === 'e') {
      e.preventDefault();
      applyEditMode(!state.editMode);
    } else if (k === 's') {
      if (state.editMode || (activeTab() && activeTab().dirty)) {
        e.preventDefault();
        saveActiveTab();
      }
    } else if (k === 'u') {
      e.preventDefault();
      applyRawMode(!state.rawMode);
    } else if (k === 'f') {
      e.preventDefault();
      openFindBar();
    } else if (k === 'p' && e.shiftKey) {
      e.preventDefault();
      openPrintModal(true);
    } else if (k === 'p') {
      e.preventDefault();
      openPrintModal(false);
    } else if (k === '=' || k === '+') {
      e.preventDefault();
      applyZoom(state.zoom + 10);
    } else if (k === '-') {
      e.preventDefault();
      applyZoom(state.zoom - 10);
    } else if (k === '0') {
      e.preventDefault();
      applyZoom(100);
    }
  });

  window.addEventListener('beforeunload', saveSessionNow);

  // Notify Rust host that WebView2 DOM is ready to restore session & CLI files
  postIpc({ type: 'ready' });
})();
