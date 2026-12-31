/*
 * Hardened, lazy-loaded client-side Mermaid diagram viewer (strict ES5).
 *
 * Security invariants:
 * - Zero external CDN calls; loads self-hosted /vendor/mermaid.min.js with SRI on demand.
 * - Never executes in ?preview=1 (cutycapt / Qt5WebKit) mode.
 * - Strips %%{...}%% directive blocks before rendering (blocks securityLevel/htmlLabels overrides
 *   and prototype pollution vectors).
 * - Initializes Mermaid with securityLevel:'strict', htmlLabels:false, suppressErrorRendering:true.
 * - Never calls bindFunctions (blocks click callback execution).
 * - Parses returned SVG in a detached DOMParser('image/svg+xml') document, walks and strips any
 *   non-allowlisted elements, on* attributes, external href/xlink:href, and unsafe CSS rules,
 *   then mounts via document.importNode (zero raw HTML string sinks).
 * - Enforces diagram count, character, line, per-diagram timeout, and paste-wide time budgets.
 */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(null, null);
  } else {
    root.haste_mermaid = factory(root, root.document);
  }
})(typeof self !== 'undefined' ? self : this, function(window, document) {
  'use strict';

  var BUNDLE_PATH = '/vendor/mermaid.min.js?v=7';
  var BUNDLE_SRI = 'sha384-TxQHtmX41zT7+Usuq2Lc2q3Scx8O5jnvSSzQp9Gc4i6ikEsihcZ8gi3eLehP3b5F';
  var MAX_DIAGRAMS = 10;
  var MAX_CHARS = 16000;
  var MAX_LINES = 300;
  var PER_DIAGRAM_TIMEOUT_MS = 3000;
  var PASTE_BUDGET_MS = 5000;

  var PREVIEW_MAX_DIAGRAMS = 2;
  var PREVIEW_MAX_CHARS = 4000;
  var PREVIEW_MAX_LINES = 80;
  var PREVIEW_MAX_EDGES = 60;
  var PREVIEW_PER_DIAGRAM_TIMEOUT_MS = 1500;
  var PREVIEW_PASTE_BUDGET_MS = 2500;

  var ALLOWED_SVG_TAGS = {
    svg: true,
    g: true,
    path: true,
    rect: true,
    circle: true,
    ellipse: true,
    line: true,
    polyline: true,
    polygon: true,
    text: true,
    tspan: true,
    defs: true,
    marker: true,
    clippath: true,
    mask: true,
    pattern: true,
    lineargradient: true,
    radialgradient: true,
    stop: true,
    style: true,
    title: true,
    desc: true,
    symbol: true,
    filter: true,
    fegaussianblur: true,
    feoffset: true,
    feblend: true,
    fecolormatrix: true,
    fecomponenttransfer: true,
    fefunca: true,
    fefuncr: true,
    fefuncg: true,
    fefuncb: true,
    fedropshadow: true,
    feflood: true,
    fecomposite: true,
    femerge: true,
    femergenode: true
  };

  var MERMAID_CONFIG = {
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    maxTextSize: MAX_CHARS,
    maxEdges: 150,
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: 'monospace',
    secure: [
      'secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges',
      'htmlLabels', 'suppressErrorRendering', 'dompurifyConfig'
    ],
    dompurifyConfig: {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: [
        'script', 'iframe', 'object', 'embed', 'foreignObject',
        'a', 'image', 'use', 'animate', 'animateTransform', 'animateMotion', 'set'
      ],
      FORBID_ATTR: [
        'onload', 'onerror', 'onclick', 'onmouseover', 'onfocus', 'onbegin',
        'href', 'xlink:href'
      ]
    },
    flowchart: {
      htmlLabels: false,
      curve: 'basis',
      padding: 12
    },
    'class': {
      htmlLabels: false
    },
    state: {
      htmlLabels: false
    },
    sequence: {
      mirrorActors: false,
      messageMargin: 32,
      boxMargin: 8,
      useMaxWidth: true
    },
    pie: {
      textPosition: 0.72,
      useMaxWidth: true
    },
    er: {
      useMaxWidth: true
    },
    themeVariables: {
      darkMode: true,
      background: '#0c0c0c',
      fontFamily: 'monospace',
      fontSize: '13px',

      mainBkg: '#111616',
      primaryColor: '#111616',
      primaryTextColor: '#b0b8b8',
      primaryBorderColor: '#3a4f54',

      secondaryColor: '#0a180a',
      secondaryTextColor: '#9ea9a9',
      secondaryBorderColor: '#006600',

      tertiaryColor: '#080808',
      tertiaryTextColor: '#839496',
      tertiaryBorderColor: '#222222',

      lineColor: '#586e75',
      textColor: '#839496',
      edgeLabelBackground: '#0c0c0c',
      clusterBkg: '#080808',
      clusterBorder: '#2a3436',
      titleColor: '#b0b8b8',

      actorBkg: '#111616',
      actorBorder: '#3a4f54',
      actorTextColor: '#b0b8b8',
      actorLineColor: '#333333',
      signalColor: '#839496',
      signalTextColor: '#9ea9a9',
      labelBoxBkgColor: '#0a0a0a',
      labelBoxBorderColor: '#222222',
      labelTextColor: '#93a1a1',
      loopTextColor: '#93a1a1',
      activationBorderColor: '#006600',
      activationBkgColor: '#0a180a',
      sequenceNumberColor: '#000000',
      noteBkgColor: '#0a140a',
      noteBorderColor: '#004400',
      noteTextColor: '#9ea9a9',

      labelColor: '#b0b8b8',
      altBackground: '#070707',
      attributeBackgroundColorOdd: '#0c0c0c',
      attributeBackgroundColorEven: '#070707',

      pie1: '#1d5e3a',
      pie2: '#2b5876',
      pie3: '#7c4d1e',
      pie4: '#7a2828',
      pie5: '#3b4d54',
      pie6: '#553c6b',
      pie7: '#24665c',
      pie8: '#665c1e',
      pie9: '#6b384a',
      pie10: '#355c35',
      pie11: '#3a4664',
      pie12: '#4d4d4d',
      pieTitleTextSize: '14px',
      pieTitleTextColor: '#b0b8b8',
      pieSectionTextSize: '12px',
      pieSectionTextColor: '#e6ecec',
      pieLegendTextSize: '12px',
      pieLegendTextColor: '#839496',
      pieStrokeColor: '#0c0c0c',
      pieStrokeWidth: '1.5px',
      pieOuterStrokeWidth: '1px',
      pieOuterStrokeColor: '#222222',
      pieOpacity: '1'
    }
  };

  // Strip %%{...}%% directive blocks (prevents securityLevel/htmlLabels overrides & prototype pollution)
  var sanitizeMermaidSource = function(src) {
    var text = String(src || '');
    return text.replace(/%%\{[\s\S]*?\}%%/g, '');
  };

  // Enforce per-paste diagram count, character length, and line count bounds
  var checkGuardrails = function(src, index, opts) {
    var text = String(src || '');
    var isPreview = !!(opts && opts.preview);
    var maxDiagrams = isPreview ? PREVIEW_MAX_DIAGRAMS : MAX_DIAGRAMS;
    var maxChars = isPreview ? PREVIEW_MAX_CHARS : MAX_CHARS;
    var maxLines = isPreview ? PREVIEW_MAX_LINES : MAX_LINES;

    if (typeof index === 'number' && index >= maxDiagrams) {
      return {
        allowed: false,
        reason: 'Diagram limit reached (' + maxDiagrams + ' auto-rendered per paste)',
        deferrable: !isPreview
      };
    }
    if (text.length > maxChars) {
      return {
        allowed: false,
        reason: 'Diagram exceeds size limit (' + text.length + ' / ' + maxChars + ' chars)',
        deferrable: false
      };
    }
    var lines = text.split(/\r?\n/);
    if (lines.length > maxLines) {
      return {
        allowed: false,
        reason: 'Diagram exceeds line limit (' + lines.length + ' / ' + maxLines + ' lines)',
        deferrable: false
      };
    }
    return { allowed: true };
  };

  // Remove dangerous CSS constructs from SVG <style> or inline style attributes
  var sanitizeCssText = function(css) {
    var cleaned = String(css || '');
    cleaned = cleaned.replace(/@import\b[^;]*;?/gi, '');
    cleaned = cleaned.replace(/expression\s*\([^)]*\)/gi, '');
    cleaned = cleaned.replace(/javascript\s*:/gi, '');
    cleaned = cleaned.replace(/behavior\s*:\s*[^;]+;?/gi, '');
    // Allow internal url(#id) references (markers/clips/gradients) but strip external/data URLs
    cleaned = cleaned.replace(/url\s*\(\s*(['"]?)\s*(?!#)[^)]*\1\s*\)/gi, 'none');
    return cleaned;
  };

  // Recursively sanitize an SVG DOM node in-place (works in browser DOMParser or mock DOM)
  var sanitizeSvgElement = function(node) {
    if (!node) {
      return false;
    }
    if (node.nodeType === 3) {
      return true;
    }
    if (node.nodeType !== 1) {
      return false;
    }
    var tag = String(node.localName || node.tagName || '').toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_SVG_TAGS, tag)) {
      return false;
    }

    if (tag === 'style') {
      node.textContent = sanitizeCssText(node.textContent || '');
    }

    if (node.attributes && node.attributes.length) {
      var toRemove = [];
      var i, attr, name, lowerName, val;
      for (i = 0; i < node.attributes.length; i++) {
        attr = node.attributes[i];
        name = attr.name;
        lowerName = String(name || '').toLowerCase();
        val = String(attr.value || '');
        if (lowerName.indexOf('on') === 0) {
          toRemove.push(name);
        } else if (lowerName === 'href' || lowerName === 'xlink:href') {
          if (!/^#[A-Za-z0-9_.:-]+$/.test(val.replace(/^\s+|\s+$/g, ''))) {
            toRemove.push(name);
          }
        } else if (lowerName === 'style') {
          var safeStyle = sanitizeCssText(val);
          if (safeStyle !== val) {
            node.setAttribute(name, safeStyle);
          }
        } else if (/^\s*(?:javascript|vbscript|data)\s*:/i.test(val)) {
          toRemove.push(name);
        }
      }
      for (i = 0; i < toRemove.length; i++) {
        node.removeAttribute(toRemove[i]);
      }
    }

    if (node.childNodes && node.childNodes.length) {
      var c = node.childNodes.length - 1;
      while (c >= 0) {
        var child = node.childNodes[c];
        if (!sanitizeSvgElement(child)) {
          node.removeChild(child);
        }
        c -= 1;
      }
    }
    return true;
  };

  var sanitizeSvgString = function(svgStr, ParserCtor) {
    var Ctor = ParserCtor || (window && window.DOMParser);
    if (typeof Ctor !== 'function') {
      return null;
    }
    var parser = new Ctor();
    var doc = parser.parseFromString(String(svgStr || ''), 'image/svg+xml');
    if (!doc || !doc.documentElement) {
      return null;
    }
    if (typeof doc.getElementsByTagName === 'function') {
      var errs = doc.getElementsByTagName('parsererror');
      if (errs && errs.length > 0) {
        return null;
      }
    }
    var rootEl = doc.documentElement;
    var rootTag = String(rootEl.localName || rootEl.tagName || '').toLowerCase();
    if (rootTag !== 'svg') {
      return null;
    }
    if (!sanitizeSvgElement(rootEl)) {
      return null;
    }
    return rootEl;
  };

  // --- Browser runtime state ---
  var loaderState = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
  var loaderCallbacks = [];
  var mermaidInitialized = false;
  var renderSeq = 0;
  var modalState = {
    el: null,
    canvas: null,
    stage: null,
    zoomReadout: null,
    currentSvgText: '',
    currentSource: '',
    zoom: 1,
    baseWidth: 0,
    baseHeight: 0,
    triggerEl: null,
    panning: false,
    panStartX: 0,
    panStartY: 0,
    scrollStartX: 0,
    scrollStartY: 0
  };

  var addClass = function(el, cls) {
    if (!el || !cls) return;
    var padded = ' ' + (el.className || '') + ' ';
    if (padded.indexOf(' ' + cls + ' ') === -1) {
      el.className = el.className ? (el.className + ' ' + cls) : cls;
    }
  };

  var removeClass = function(el, cls) {
    if (!el || !cls) return;
    var parts = String(el.className || '').split(/\s+/);
    var kept = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) kept.push(parts[i]);
    }
    el.className = kept.join(' ');
  };

  var clearEl = function(el) {
    if (!el) return;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  };

  var copyTextWithFeedback = function(text, btn, defaultLabel) {
    var onCopied = function() {
      if (!btn) return;
      btn.textContent = 'Copied';
      addClass(btn, 'is-copied');
      window.setTimeout(function() {
        btn.textContent = defaultLabel;
        removeClass(btn, 'is-copied');
      }, 1500);
    };
    if (window.navigator && window.navigator.clipboard && typeof window.navigator.clipboard.writeText === 'function') {
      window.navigator.clipboard.writeText(text).then(onCopied, function() {
        fallbackCopy(text, onCopied);
      });
    } else {
      fallbackCopy(text, onCopied);
    }
  };

  var fallbackCopy = function(text, done) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'readonly');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      if (done) done();
    } catch (e) {}
  };

  var serializeSvg = function(svgEl) {
    if (!svgEl || !window || typeof window.XMLSerializer !== 'function') {
      return '';
    }
    try {
      return new window.XMLSerializer().serializeToString(svgEl);
    } catch (e) {
      return '';
    }
  };

  var getSvgIntrinsicSize = function(svgEl) {
    var w = 0;
    var h = 0;
    if (!svgEl) return { width: 0, height: 0 };
    var vb = svgEl.getAttribute('viewBox');
    if (vb) {
      var parts = vb.replace(/^\s+|\s+$/g, '').split(/[\s,]+/);
      if (parts.length === 4) {
        w = parseFloat(parts[2]) || 0;
        h = parseFloat(parts[3]) || 0;
      }
    }
    if (!w) w = parseFloat(svgEl.getAttribute('width')) || 0;
    if (!h) h = parseFloat(svgEl.getAttribute('height')) || 0;
    if ((!w || !h) && typeof svgEl.getBoundingClientRect === 'function') {
      var rect = svgEl.getBoundingClientRect();
      if (!w) w = rect.width || 0;
      if (!h) h = rect.height || 0;
    }
    return { width: w, height: h };
  };

  var ensureMermaidLoaded = function(callback, opts) {
    var isPreview = !!(opts && opts.preview);
    if (!window || !document || typeof window.Promise !== 'function') {
      callback(new Error('Browser does not support Mermaid'));
      return;
    }
    if (loaderState === 'ready' && window.mermaid) {
      callback(null, window.mermaid);
      return;
    }
    if (loaderState === 'error') {
      callback(new Error('Mermaid bundle unavailable'));
      return;
    }
    loaderCallbacks.push(callback);
    if (loaderState === 'loading') {
      return;
    }
    loaderState = 'loading';

    var flush = function(err, lib) {
      var list = loaderCallbacks.slice();
      loaderCallbacks = [];
      for (var i = 0; i < list.length; i++) {
        list[i](err, lib);
      }
    };

    var script = document.createElement('script');
    script.src = BUNDLE_PATH;
    script.async = true;
    if (BUNDLE_SRI) {
      script.integrity = BUNDLE_SRI;
    }
    script.onload = function() {
      if (window.mermaid && typeof window.mermaid.render === 'function') {
        if (!mermaidInitialized) {
          try {
            var initCfg = MERMAID_CONFIG;
            if (isPreview) {
              initCfg = {};
              var cfgKeys = Object.keys(MERMAID_CONFIG);
              for (var ci = 0; ci < cfgKeys.length; ci++) {
                initCfg[cfgKeys[ci]] = MERMAID_CONFIG[cfgKeys[ci]];
              }
              initCfg.maxTextSize = PREVIEW_MAX_CHARS;
              initCfg.maxEdges = PREVIEW_MAX_EDGES;
            }
            window.mermaid.initialize(initCfg);
            mermaidInitialized = true;
          } catch (initErr) {
            loaderState = 'error';
            flush(initErr, null);
            return;
          }
        }
        loaderState = 'ready';
        flush(null, window.mermaid);
      } else {
        loaderState = 'error';
        flush(new Error('Mermaid global missing after load'), null);
      }
    };
    script.onerror = function() {
      loaderState = 'error';
      flush(new Error('Failed to load Mermaid bundle'), null);
    };
    (document.head || document.documentElement).appendChild(script);
  };

  // --- Fullscreen Modal ---
  var applyModalZoom = function(newZoom) {
    if (!modalState.canvas || !modalState.stage) return;
    var clamped = Math.max(0.25, Math.min(4, Math.round(newZoom * 100) / 100));
    modalState.zoom = clamped;
    var svg = modalState.canvas.querySelector('svg');
    if (svg && modalState.baseWidth > 0) {
      svg.style.width = Math.round(modalState.baseWidth * clamped) + 'px';
      svg.style.height = 'auto';
    } else {
      modalState.canvas.style.transform = 'scale(' + clamped + ')';
    }
    if (modalState.zoomReadout) {
      modalState.zoomReadout.textContent = Math.round(clamped * 100) + '%';
    }
    var stageW = modalState.stage.clientWidth - 48;
    var stageH = modalState.stage.clientHeight - 48;
    var scaledW = modalState.baseWidth * clamped;
    var scaledH = modalState.baseHeight * clamped;
    if (scaledW > stageW || scaledH > stageH) {
      addClass(modalState.stage, 'is-pannable');
    } else {
      removeClass(modalState.stage, 'is-pannable');
    }
  };

  var fitModalZoom = function() {
    if (!modalState.stage || !modalState.baseWidth || !modalState.baseHeight) {
      applyModalZoom(1);
      return;
    }
    var stageW = Math.max(100, modalState.stage.clientWidth - 48);
    var stageH = Math.max(100, modalState.stage.clientHeight - 48);
    var ratio = Math.min(stageW / modalState.baseWidth, stageH / modalState.baseHeight, 1);
    applyModalZoom(ratio);
  };

  var closeModal = function() {
    if (!modalState.el || modalState.el.style.display === 'none') {
      return;
    }
    modalState.el.style.display = 'none';
    removeClass(document.body, 'md-mermaid-modal-open');
    clearEl(modalState.canvas);
    modalState.currentSvgText = '';
    modalState.currentSource = '';
    var trigger = modalState.triggerEl;
    modalState.triggerEl = null;
    if (trigger && typeof trigger.focus === 'function') {
      try { trigger.focus(); } catch (e) {}
    }
  };

  var onModalKeydown = function(evt) {
    if (!modalState.el || modalState.el.style.display === 'none') {
      return;
    }
    var key = evt.key || '';
    var code = evt.keyCode;
    if (key === 'Escape' || code === 27) {
      evt.preventDefault();
      closeModal();
    } else if (key === '+' || key === '=' || code === 187 || code === 107) {
      evt.preventDefault();
      applyModalZoom(modalState.zoom + 0.25);
    } else if (key === '-' || key === '_' || code === 189 || code === 109) {
      evt.preventDefault();
      applyModalZoom(modalState.zoom - 0.25);
    } else if (key === '0' || code === 48 || code === 96) {
      evt.preventDefault();
      fitModalZoom();
    }
  };

  var ensureModal = function() {
    if (modalState.el) {
      return modalState.el;
    }
    var modal = document.createElement('div');
    modal.id = 'md-mermaid-modal';
    modal.className = 'md-mermaid-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Diagram viewer');
    modal.style.display = 'none';

    var bar = document.createElement('div');
    bar.className = 'md-mermaid-modal-bar';

    var title = document.createElement('span');
    title.className = 'md-mermaid-modal-title';
    title.textContent = 'mermaid';
    bar.appendChild(title);

    var controls = document.createElement('div');
    controls.className = 'md-mermaid-modal-controls';

    var makeBtn = function(label, aria, titleAttr, cls, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = cls ? ('md-mermaid-btn ' + cls) : 'md-mermaid-btn';
      b.textContent = label;
      if (aria) b.setAttribute('aria-label', aria);
      if (titleAttr) b.title = titleAttr;
      b.addEventListener('click', onClick);
      return b;
    };

    var readout = document.createElement('span');
    readout.className = 'md-mermaid-zoom-readout';
    readout.setAttribute('aria-live', 'polite');
    readout.textContent = '100%';

    controls.appendChild(makeBtn('-', 'Zoom out', 'Zoom out [-]', '', function() {
      applyModalZoom(modalState.zoom - 0.25);
    }));
    controls.appendChild(readout);
    controls.appendChild(makeBtn('+', 'Zoom in', 'Zoom in [+]', '', function() {
      applyModalZoom(modalState.zoom + 0.25);
    }));
    controls.appendChild(makeBtn('Fit', 'Fit to screen', 'Fit to screen [0]', '', function() {
      fitModalZoom();
    }));

    var copySvgBtn = makeBtn('Copy SVG', '', 'Copy rendered SVG', '', function() {
      if (modalState.currentSvgText) {
        copyTextWithFeedback(modalState.currentSvgText, copySvgBtn, 'Copy SVG');
      }
    });
    var copyCodeBtn = makeBtn('Copy Code', '', 'Copy Mermaid source', '', function() {
      if (modalState.currentSource) {
        copyTextWithFeedback(modalState.currentSource, copyCodeBtn, 'Copy Code');
      }
    });
    var closeBtn = makeBtn('Close [Esc]', 'Close fullscreen', 'Close fullscreen [Esc]', 'md-mermaid-close', closeModal);

    controls.appendChild(copySvgBtn);
    controls.appendChild(copyCodeBtn);
    controls.appendChild(closeBtn);
    bar.appendChild(controls);

    var stage = document.createElement('div');
    stage.className = 'md-mermaid-modal-stage';
    stage.setAttribute('tabindex', '0');

    var canvas = document.createElement('div');
    canvas.className = 'md-mermaid-modal-canvas';
    stage.appendChild(canvas);

    stage.addEventListener('mousedown', function(evt) {
      if (evt.button !== 0) return;
      modalState.panning = true;
      modalState.panStartX = evt.clientX;
      modalState.panStartY = evt.clientY;
      modalState.scrollStartX = stage.scrollLeft;
      modalState.scrollStartY = stage.scrollTop;
      addClass(stage, 'is-panning');
    });
    window.addEventListener('mousemove', function(evt) {
      if (!modalState.panning) return;
      stage.scrollLeft = modalState.scrollStartX - (evt.clientX - modalState.panStartX);
      stage.scrollTop = modalState.scrollStartY - (evt.clientY - modalState.panStartY);
    });
    window.addEventListener('mouseup', function() {
      if (!modalState.panning) return;
      modalState.panning = false;
      removeClass(stage, 'is-panning');
    });

    modal.appendChild(bar);
    modal.appendChild(stage);
    document.body.appendChild(modal);
    window.addEventListener('keydown', onModalKeydown);

    modalState.el = modal;
    modalState.canvas = canvas;
    modalState.stage = stage;
    modalState.zoomReadout = readout;
    return modal;
  };

  var openModal = function(svgEl, source, triggerEl) {
    ensureModal();
    clearEl(modalState.canvas);
    var cloned = svgEl.cloneNode(true);
    // Preserve Mermaid v13 CSS custom properties (--_*) on svg.style while clearing maxWidth
    cloned.style.maxWidth = 'none';
    modalState.canvas.appendChild(cloned);
    modalState.currentSvgText = serializeSvg(svgEl);
    modalState.currentSource = source;
    modalState.triggerEl = triggerEl || null;

    var sz = getSvgIntrinsicSize(svgEl);
    modalState.baseWidth = sz.width || 600;
    modalState.baseHeight = sz.height || 400;

    modalState.el.style.display = 'flex';
    addClass(document.body, 'md-mermaid-modal-open');
    fitModalZoom();
    if (typeof modalState.stage.focus === 'function') {
      try { modalState.stage.focus(); } catch (e) {}
    }
  };

  // --- Per-block UI builder & rendering ---
  var buildBlockUi = function(wrapper, source) {
    var preEl = wrapper.querySelector('pre.md-fenced');
    var oldLang = wrapper.querySelector('.md-code-lang');
    if (oldLang && oldLang.parentNode) {
      oldLang.parentNode.removeChild(oldLang);
    }
    if (preEl) {
      addClass(preEl, 'md-mermaid-source');
    }

    var toolbar = document.createElement('div');
    toolbar.className = 'md-mermaid-toolbar';
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', 'Mermaid diagram controls');

    var left = document.createElement('div');
    left.className = 'md-mermaid-toolbar-left';

    var label = document.createElement('span');
    label.className = 'md-mermaid-label';
    label.textContent = 'mermaid';
    left.appendChild(label);

    var toggleGroup = document.createElement('div');
    toggleGroup.className = 'md-mermaid-toggle';
    toggleGroup.setAttribute('role', 'group');
    toggleGroup.setAttribute('aria-label', 'View mode');

    var btnDiagram = document.createElement('button');
    btnDiagram.type = 'button';
    btnDiagram.className = 'md-mermaid-btn md-mermaid-tab active';
    btnDiagram.textContent = 'Diagram';
    btnDiagram.setAttribute('aria-pressed', 'true');

    var btnSource = document.createElement('button');
    btnSource.type = 'button';
    btnSource.className = 'md-mermaid-btn md-mermaid-tab';
    btnSource.textContent = 'Source';
    btnSource.setAttribute('aria-pressed', 'false');

    toggleGroup.appendChild(btnDiagram);
    toggleGroup.appendChild(btnSource);
    left.appendChild(toggleGroup);

    var right = document.createElement('div');
    right.className = 'md-mermaid-toolbar-right';

    var btnCopyCode = document.createElement('button');
    btnCopyCode.type = 'button';
    btnCopyCode.className = 'md-mermaid-btn';
    btnCopyCode.textContent = 'Copy Code';
    btnCopyCode.title = 'Copy Mermaid source';

    var btnCopySvg = document.createElement('button');
    btnCopySvg.type = 'button';
    btnCopySvg.className = 'md-mermaid-btn';
    btnCopySvg.textContent = 'Copy SVG';
    btnCopySvg.title = 'Copy rendered SVG';
    btnCopySvg.disabled = true;

    var btnExpand = document.createElement('button');
    btnExpand.type = 'button';
    btnExpand.className = 'md-mermaid-btn';
    btnExpand.textContent = 'Expand';
    btnExpand.title = 'Open fullscreen zoom view';
    btnExpand.disabled = true;

    right.appendChild(btnCopyCode);
    right.appendChild(btnCopySvg);
    right.appendChild(btnExpand);

    toolbar.appendChild(left);
    toolbar.appendChild(right);

    var banner = document.createElement('div');
    banner.className = 'md-mermaid-banner';
    banner.setAttribute('role', 'alert');
    banner.style.display = 'none';

    var viewport = document.createElement('div');
    viewport.className = 'md-mermaid-viewport';
    viewport.setAttribute('tabindex', '0');
    viewport.setAttribute('aria-label', 'Rendered Mermaid diagram');

    var statusEl = document.createElement('div');
    statusEl.className = 'md-mermaid-status';
    statusEl.textContent = 'Rendering diagram...';
    viewport.appendChild(statusEl);

    if (preEl) {
      wrapper.insertBefore(toolbar, preEl);
      wrapper.insertBefore(banner, preEl);
      wrapper.insertBefore(viewport, preEl);
      preEl.style.display = 'none';
    } else {
      wrapper.appendChild(toolbar);
      wrapper.appendChild(banner);
      wrapper.appendChild(viewport);
    }

    var ui = {
      wrapper: wrapper,
      preEl: preEl,
      banner: banner,
      viewport: viewport,
      btnDiagram: btnDiagram,
      btnSource: btnSource,
      btnCopyCode: btnCopyCode,
      btnCopySvg: btnCopySvg,
      btnExpand: btnExpand,
      svgEl: null,
      source: source
    };

    var setView = function(mode) {
      if (mode === 'source') {
        removeClass(btnDiagram, 'active');
        btnDiagram.setAttribute('aria-pressed', 'false');
        addClass(btnSource, 'active');
        btnSource.setAttribute('aria-pressed', 'true');
        viewport.style.display = 'none';
        if (preEl) preEl.style.display = '';
      } else {
        addClass(btnDiagram, 'active');
        btnDiagram.setAttribute('aria-pressed', 'true');
        removeClass(btnSource, 'active');
        btnSource.setAttribute('aria-pressed', 'false');
        viewport.style.display = '';
        if (preEl) preEl.style.display = 'none';
      }
    };
    ui.setView = setView;

    btnDiagram.addEventListener('click', function() {
      if (!btnDiagram.disabled) setView('diagram');
    });
    btnSource.addEventListener('click', function() {
      setView('source');
    });
    btnCopyCode.addEventListener('click', function() {
      copyTextWithFeedback(source, btnCopyCode, 'Copy Code');
    });
    btnCopySvg.addEventListener('click', function() {
      if (ui.svgEl) {
        copyTextWithFeedback(serializeSvg(ui.svgEl), btnCopySvg, 'Copy SVG');
      }
    });
    btnExpand.addEventListener('click', function() {
      if (ui.svgEl) {
        openModal(ui.svgEl, source, btnExpand);
      }
    });

    wrapper.setAttribute('data-mermaid-state', 'loading');
    return ui;
  };

  var setBlockFallback = function(ui, state, message, onRetry, silentPreview) {
    ui.wrapper.setAttribute('data-mermaid-state', state);
    clearEl(ui.banner);
    if (silentPreview) {
      ui.banner.style.display = 'none';
    } else {
      var msgSpan = document.createElement('span');
      msgSpan.textContent = message;
      ui.banner.appendChild(msgSpan);
      if (typeof onRetry === 'function') {
        var retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'md-mermaid-btn';
        retryBtn.textContent = 'Render anyway';
        retryBtn.addEventListener('click', onRetry);
        ui.banner.appendChild(retryBtn);
      }
      ui.banner.style.display = 'flex';
    }
    ui.btnDiagram.disabled = true;
    ui.btnCopySvg.disabled = true;
    ui.btnExpand.disabled = true;
    ui.setView('source');
  };

  var cleanupOrphanMermaidNode = function(id) {
    if (!document) return;
    var orphan = document.getElementById('d' + id);
    if (orphan && orphan.parentNode) {
      orphan.parentNode.removeChild(orphan);
    }
  };

  var renderSingleBlock = function(mermaidLib, ui, mySeq, idx, done, isPreview) {
    if (mySeq !== renderSeq) {
      done();
      return;
    }
    var cleanedSource = sanitizeMermaidSource(ui.source);
    var diagramId = 'mmd-' + mySeq + '-' + idx;
    var settled = false;
    var timeoutMs = isPreview ? PREVIEW_PER_DIAGRAM_TIMEOUT_MS : PER_DIAGRAM_TIMEOUT_MS;

    var timer = window.setTimeout(function() {
      if (settled) return;
      settled = true;
      cleanupOrphanMermaidNode(diagramId);
      if (mySeq === renderSeq) {
        setBlockFallback(ui, 'error', 'Mermaid render timed out (' + timeoutMs + 'ms) — showing source', null, isPreview);
      }
      done();
    }, timeoutMs);

    try {
      var promise = mermaidLib.render(diagramId, cleanedSource);
      promise.then(function(result) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanupOrphanMermaidNode(diagramId);
        if (mySeq !== renderSeq) {
          done();
          return;
        }
        var svgStr = result && typeof result.svg === 'string' ? result.svg : '';
        // Intentionally discard result.bindFunctions to block click callbacks
        var sanitizedRoot = sanitizeSvgString(svgStr);
        if (!sanitizedRoot) {
          setBlockFallback(ui, 'error', 'Diagram rejected by SVG sanitizer — showing source', null, isPreview);
          done();
          return;
        }
        var imported = document.importNode(sanitizedRoot, true);
        clearEl(ui.viewport);
        ui.viewport.appendChild(imported);
        ui.svgEl = imported;
        ui.banner.style.display = 'none';
        ui.wrapper.setAttribute('data-mermaid-state', 'ready');
        ui.btnDiagram.disabled = false;
        ui.btnCopySvg.disabled = false;
        ui.btnExpand.disabled = false;

        // Enable horizontal scrolling for wide diagrams so text stays readable
        var sz = getSvgIntrinsicSize(imported);
        var vpWidth = ui.viewport.clientWidth || 0;
        if (!isPreview && sz.width > 0 && vpWidth > 0 && sz.width > vpWidth - 24) {
          addClass(ui.viewport, 'is-wide');
        } else {
          removeClass(ui.viewport, 'is-wide');
        }

        // Only flip to diagram view if user didn't already switch to Source while loading
        if (ui.btnDiagram.getAttribute('aria-pressed') === 'true') {
          ui.setView('diagram');
        }
        done();
      }, function(err) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanupOrphanMermaidNode(diagramId);
        if (mySeq === renderSeq) {
          var msg = (err && err.message) ? String(err.message).split(/\r?\n/)[0].slice(0, 140) : 'Invalid Mermaid syntax';
          setBlockFallback(ui, 'error', 'Mermaid render error: ' + msg, null, isPreview);
        }
        done();
      });
    } catch (syncErr) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanupOrphanMermaidNode(diagramId);
        if (mySeq === renderSeq) {
          setBlockFallback(ui, 'error', 'Mermaid render error — showing source', null, isPreview);
        }
        done();
      }
    }
  };

  var reset = function() {
    renderSeq += 1;
    closeModal();
  };

  var enhance = function(container, opts) {
    if (!window || !document || !container) {
      return;
    }
    var isPreview = !!(opts && opts.preview);
    renderSeq += 1;
    var mySeq = renderSeq;
    var blocks = container.querySelectorAll('.md-mermaid-block');
    if (!blocks || blocks.length === 0) {
      return;
    }
    if (typeof window.Promise !== 'function') {
      return;
    }

    var queue = [];
    for (var i = 0; i < blocks.length; i++) {
      var wrapper = blocks[i];
      if (wrapper.getAttribute('data-mermaid-enhanced') === '1') {
        continue;
      }
      wrapper.setAttribute('data-mermaid-enhanced', '1');
      var codeEl = wrapper.querySelector('pre.md-fenced code');
      var source = codeEl ? (codeEl.textContent || '') : '';
      var ui = buildBlockUi(wrapper, source);
      var guard = checkGuardrails(source, i, { preview: isPreview });
      if (!guard.allowed) {
        if (guard.deferrable && !isPreview) {
          (function(deferredUi, deferredIdx) {
            setBlockFallback(deferredUi, 'deferred', guard.reason, function() {
              deferredUi.banner.style.display = 'none';
              deferredUi.wrapper.setAttribute('data-mermaid-state', 'loading');
              deferredUi.btnDiagram.disabled = false;
              deferredUi.setView('diagram');
              ensureMermaidLoaded(function(loadErr, lib) {
                if (loadErr || !lib) {
                  setBlockFallback(deferredUi, 'error', 'Diagram renderer unavailable — showing source', null, false);
                  return;
                }
                renderSingleBlock(lib, deferredUi, renderSeq, deferredIdx, function() {}, false);
              }, { preview: false });
            }, false);
          })(ui, i);
        } else {
          setBlockFallback(ui, 'deferred', guard.reason, null, isPreview);
        }
      } else {
        queue.push({ ui: ui, idx: i });
      }
    }

    if (queue.length === 0) {
      return;
    }

    ensureMermaidLoaded(function(loadErr, mermaidLib) {
      if (mySeq !== renderSeq) {
        return;
      }
      if (loadErr || !mermaidLib) {
        for (var j = 0; j < queue.length; j++) {
          setBlockFallback(queue[j].ui, 'error', 'Diagram renderer unavailable — showing source', null, isPreview);
        }
        return;
      }

      var budgetMs = isPreview ? PREVIEW_PASTE_BUDGET_MS : PASTE_BUDGET_MS;
      var startTime = Date.now();
      var cursor = 0;

      var processNext = function() {
        if (mySeq !== renderSeq || cursor >= queue.length) {
          return;
        }
        if (Date.now() - startTime > budgetMs) {
          for (var rem = cursor; rem < queue.length; rem++) {
            setBlockFallback(queue[rem].ui, 'deferred', 'Render time budget exceeded — showing source', null, isPreview);
          }
          return;
        }
        var item = queue[cursor];
        cursor += 1;
        renderSingleBlock(mermaidLib, item.ui, mySeq, item.idx, function() {
          window.setTimeout(processNext, 0);
        }, isPreview);
      };

      processNext();
    }, { preview: isPreview });
  };

  return {
    enhance: enhance,
    reset: reset,
    sanitizeMermaidSource: sanitizeMermaidSource,
    sanitizeCssText: sanitizeCssText,
    sanitizeSvgElement: sanitizeSvgElement,
    sanitizeSvgString: sanitizeSvgString,
    checkGuardrails: checkGuardrails,
    CONSTANTS: {
      BUNDLE_PATH: BUNDLE_PATH,
      BUNDLE_SRI: BUNDLE_SRI,
      MAX_DIAGRAMS: MAX_DIAGRAMS,
      MAX_CHARS: MAX_CHARS,
      MAX_LINES: MAX_LINES,
      PER_DIAGRAM_TIMEOUT_MS: PER_DIAGRAM_TIMEOUT_MS,
      PASTE_BUDGET_MS: PASTE_BUDGET_MS,
      PREVIEW_MAX_DIAGRAMS: PREVIEW_MAX_DIAGRAMS,
      PREVIEW_MAX_CHARS: PREVIEW_MAX_CHARS,
      PREVIEW_MAX_LINES: PREVIEW_MAX_LINES,
      PREVIEW_MAX_EDGES: PREVIEW_MAX_EDGES,
      PREVIEW_PER_DIAGRAM_TIMEOUT_MS: PREVIEW_PER_DIAGRAM_TIMEOUT_MS,
      PREVIEW_PASTE_BUDGET_MS: PREVIEW_PASTE_BUDGET_MS
    }
  };
});
