/*
 * Vanilla ES5 pastebin client (zero external CDN dependencies, Qt5WebKit-compatible).
 * Uses strict DOM creation (createElement + textContent) with zero HTML-parsing sinks.
 */
(function(window, document) {
  'use strict';

  var isValidDocKey = function(key) {
    return typeof key === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(key);
  };

  var buildRawUrl = function(key) {
    if (!isValidDocKey(key)) {
      return null;
    }
    return '/raw/' + encodeURIComponent(key);
  };

  var isPreviewMode = function() {
    var search = (window.location && window.location.search) ? window.location.search : '';
    return /(?:^|[?&])preview=1(?:&|$)/.test(search);
  };

  var hasClass = function(el, cls) {
    if (!el || !cls) {
      return false;
    }
    var padded = ' ' + (el.className || '') + ' ';
    return padded.indexOf(' ' + cls + ' ') !== -1;
  };

  var addClass = function(el, cls) {
    if (!el || !cls || hasClass(el, cls)) {
      return;
    }
    el.className = el.className ? (el.className + ' ' + cls) : cls;
  };

  var removeClass = function(el, cls) {
    if (!el || !cls || !hasClass(el, cls)) {
      return;
    }
    var parts = String(el.className || '').split(/\s+/);
    var kept = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) {
        kept.push(parts[i]);
      }
    }
    el.className = kept.join(' ');
  };

  var showEl = function(el) {
    if (el) {
      el.style.display = '';
    }
  };

  var hideEl = function(el) {
    if (el) {
      el.style.display = 'none';
    }
  };

  var focusEl = function(el) {
    if (el && typeof el.focus === 'function') {
      try {
        el.focus();
      } catch (e) {}
    }
  };

  var clearEl = function(el) {
    if (!el) {
      return;
    }
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  };

  var trimStr = function(s) {
    return String(s || '').replace(/^\s+|\s+$/g, '');
  };

  var renderPlainLines = function(codeEl, text) {
    if (!codeEl) {
      return;
    }
    clearEl(codeEl);
    var normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var lines = normalized.split('\n');
    var frag = document.createDocumentFragment();
    for (var i = 0; i < lines.length; i++) {
      var span = document.createElement('span');
      span.className = 'line';
      span.textContent = lines[i];
      frag.appendChild(span);
      if (i < lines.length - 1) {
        frag.appendChild(document.createTextNode('\n'));
      }
    }
    codeEl.appendChild(frag);
  };

  if (isPreviewMode() && document.documentElement) {
    addClass(document.documentElement, 'preview-mode');
  }

  ///// represents a single document
  var haste_document = function() {
    this.locked = false;
    this.isMarkdown = false;
    this.serverIsMarkdown = null;
  };

  // Get this document from the server and lock it here
  haste_document.prototype.load = function(key, callback) {
    if (!isValidDocKey(key)) {
      callback(false);
      return;
    }
    var _this = this;
    var url = '/documents/' + encodeURIComponent(key) + (isPreviewMode() ? '?preview=1' : '');
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== 4) {
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var res = JSON.parse(xhr.responseText);
          _this.locked = true;
          _this.key = key;
          _this.data = res.data;
          _this.serverIsMarkdown = (typeof res.isMarkdown === 'boolean') ? res.isMarkdown : null;
          callback({
            data: res.data,
            key: key
          });
          return;
        } catch (e) {}
      }
      callback(false);
    };
    xhr.send(null);
  };

  // Save this document to the server and lock it here
  haste_document.prototype.save = function(data, callback) {
    if (this.locked) {
      return false;
    }
    var trimmed = trimStr(data);
    this.data = trimmed;
    var _this = this;
    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/documents', true);
    xhr.setRequestHeader('Content-Type', 'text/plain; charset=utf-8');
    xhr.onreadystatechange = function() {
      if (xhr.readyState !== 4) {
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var res = JSON.parse(xhr.responseText);
          _this.locked = true;
          _this.key = res.key;
          callback(null, {
            data: trimmed,
            key: res.key
          });
          return;
        } catch (e) {
          callback({ message: 'Invalid server response.' });
          return;
        }
      }
      try {
        callback(JSON.parse(xhr.responseText));
      } catch (e) {
        callback({ message: 'Something went wrong!' });
      }
    };
    xhr.send(trimmed);
    return true;
  };

  ///// represents the paste application
  var haste = function() {
    this.appName = "AdamOutler's Pastebin";
    this.twitter = true;
    this.preview = isPreviewMode();
    this.textarea = document.querySelector('textarea');
    this.box = document.getElementById('code');
    this.code = this.box ? this.box.querySelector('code') : null;
    this.markdown = document.getElementById('markdown');
    this.mdRawBtn = document.getElementById('md-raw-btn');
    this.writeBar = document.getElementById('write-bar');
    this.btnWriteEdit = document.getElementById('btn-write-edit');
    this.btnWritePreview = document.getElementById('btn-write-preview');
    this.markdownTool = document.querySelector('#tools .function.markdown');
    this.twitterTool = document.querySelector('#tools .twitter');
    this.mode = 'writing';
    this.subMode = 'write';
    this.doc = new haste_document();
    this.configureShortcuts();
    this.configureButtons();
    this.configureWriteBar();
    this.configureTextareaTab();

    if (!this.twitter && this.twitterTool) {
      hideEl(this.twitterTool);
    }
  };

  // Set the page title - include the appName
  haste.prototype.setTitle = function(ext) {
    document.title = ext ? this.appName + ' - ' + ext : this.appName;
  };

  // Show the light key (Writing mode)
  haste.prototype.lightKey = function() {
    this.configureKey(['new', 'save', 'markdown']);
  };

  // Show the full key (Reading mode)
  haste.prototype.fullKey = function() {
    this.configureKey(['new', 'duplicate', 'raw', 'twitter', 'markdown']);
  };

  // Set the key up for certain things to be enabled
  haste.prototype.configureKey = function(enable) {
    var nodes = document.querySelectorAll('#tools .function');
    for (var n = 0; n < nodes.length; n++) {
      var el = nodes[n];
      var matched = false;
      for (var i = 0; i < enable.length; i++) {
        if (hasClass(el, enable[i])) {
          matched = true;
          break;
        }
      }
      if (matched) {
        addClass(el, 'enabled');
      } else {
        removeClass(el, 'enabled');
      }
    }
  };

  // Update visibility and safe href of the top-right RAW button
  haste.prototype.updateRawButton = function() {
    var rawUrl = (!this.preview && this.mode === 'reading' && this.subMode === 'markdown' && this.doc && this.doc.locked)
      ? buildRawUrl(this.doc.key)
      : null;
    if (this.mdRawBtn) {
      if (rawUrl) {
        this.mdRawBtn.setAttribute('href', rawUrl);
        showEl(this.mdRawBtn);
        addClass(this.markdown, 'has-raw-btn');
      } else {
        hideEl(this.mdRawBtn);
        this.mdRawBtn.setAttribute('href', '#');
        removeClass(this.markdown, 'has-raw-btn');
      }
    }
  };

  // Switch between 'write' and 'preview' inside Writing Mode
  haste.prototype.setWriteSubMode = function(subMode) {
    this.mode = 'writing';
    this.subMode = subMode;
    if (!this.preview) {
      showEl(this.writeBar);
    }
    this.updateRawButton();

    if (subMode === 'preview') {
      removeClass(this.btnWriteEdit, 'active');
      addClass(this.btnWritePreview, 'active');
      addClass(this.markdownTool, 'active-view');
      var rawText = this.textarea ? (this.textarea.value || '') : '';
      if (window.haste_markdown && this.markdown) {
        window.haste_markdown.render(rawText, this.markdown);
      }
      hideEl(this.textarea);
      hideEl(this.box);
      showEl(this.markdown);
      if (window.haste_mermaid && this.markdown) {
        window.haste_mermaid.enhance(this.markdown, { preview: !!this.preview });
      }
      focusEl(this.markdown);
    } else {
      if (window.haste_mermaid) {
        window.haste_mermaid.reset();
      }
      addClass(this.btnWriteEdit, 'active');
      removeClass(this.btnWritePreview, 'active');
      removeClass(this.markdownTool, 'active-view');
      hideEl(this.markdown);
      hideEl(this.box);
      showEl(this.textarea);
      focusEl(this.textarea);
    }
  };

  // Switch between 'markdown' and 'plain' on the Reading screen
  haste.prototype.setReadSubMode = function(subMode) {
    this.mode = 'reading';
    this.subMode = subMode;
    hideEl(this.writeBar);
    hideEl(this.textarea);
    this.updateRawButton();

    if (subMode === 'markdown') {
      addClass(this.markdownTool, 'active-view');
      if (window.haste_markdown && this.markdown && this.doc) {
        window.haste_markdown.render(this.doc.data || '', this.markdown);
      }
      hideEl(this.box);
      showEl(this.markdown);
      if (window.haste_mermaid && this.markdown) {
        window.haste_mermaid.enhance(this.markdown, { preview: !!this.preview });
      }
      focusEl(this.markdown);
    } else {
      if (window.haste_mermaid) {
        window.haste_mermaid.reset();
      }
      removeClass(this.markdownTool, 'active-view');
      hideEl(this.markdown);
      showEl(this.box);
      focusEl(this.box);
    }
  };

  // Enter Reading Mode after loading or saving a document
  haste.prototype.enterReadingMode = function(ret) {
    renderPlainLines(this.code, ret.data);
    this.setTitle(ret.key);
    this.fullKey();
    if (this.textarea) {
      this.textarea.value = '';
      hideEl(this.textarea);
    }
    hideEl(this.writeBar);

    var isMd = false;
    if (this.doc && typeof this.doc.serverIsMarkdown === 'boolean') {
      isMd = this.doc.serverIsMarkdown;
    } else if (window.haste_markdown && this.doc && this.doc.data) {
      isMd = !!window.haste_markdown.detect(this.doc.data).isMarkdown;
    }
    if (this.doc) {
      this.doc.isMarkdown = isMd;
    }

    if (isMd) {
      this.setReadSubMode('markdown');
    } else {
      this.setReadSubMode('plain');
    }
  };

  // Toggle between primary and secondary view in the current mode
  haste.prototype.toggleMarkdownView = function() {
    if (this.doc && this.doc.locked) {
      if (this.subMode === 'markdown') {
        this.setReadSubMode('plain');
      } else {
        this.setReadSubMode('markdown');
      }
    } else {
      if (this.subMode === 'preview') {
        this.setWriteSubMode('write');
      } else {
        this.setWriteSubMode('preview');
      }
    }
  };

  // Bind Write/Preview toggle in Writing Mode only
  haste.prototype.configureWriteBar = function() {
    var _this = this;

    if (this.btnWriteEdit) {
      this.btnWriteEdit.addEventListener('click', function(evt) {
        evt.preventDefault();
        if (!_this.doc || !_this.doc.locked) {
          _this.setWriteSubMode('write');
        }
      });
    }

    if (this.btnWritePreview) {
      this.btnWritePreview.addEventListener('click', function(evt) {
        evt.preventDefault();
        if (!_this.doc || !_this.doc.locked) {
          _this.setWriteSubMode('preview');
        }
      });
    }

    if (this.mdRawBtn) {
      this.mdRawBtn.addEventListener('click', function(evt) {
        var rawUrl = (_this.doc && _this.doc.locked) ? buildRawUrl(_this.doc.key) : null;
        if (!rawUrl) {
          evt.preventDefault();
        }
      });
    }
  };

  // Tab behavior in the textarea - 4 spaces per tab
  haste.prototype.configureTextareaTab = function() {
    if (!this.textarea) {
      return;
    }
    this.textarea.addEventListener('keydown', function(evt) {
      if (evt.keyCode === 9) {
        evt.preventDefault();
        var myValue = '    ';
        if (this.selectionStart || this.selectionStart === 0) {
          var startPos = this.selectionStart;
          var endPos = this.selectionEnd;
          var scrollTop = this.scrollTop;
          this.value = this.value.substring(0, startPos) + myValue + this.value.substring(endPos, this.value.length);
          focusEl(this);
          this.selectionStart = startPos + myValue.length;
          this.selectionEnd = startPos + myValue.length;
          this.scrollTop = scrollTop;
        } else {
          this.value += myValue;
          focusEl(this);
        }
      }
    });
  };

  // Remove the current document (if there is one) and set up for a new one
  haste.prototype.newDocument = function(hideHistory) {
    if (window.haste_mermaid) {
      window.haste_mermaid.reset();
    }
    hideEl(this.box);
    hideEl(this.markdown);
    this.doc = new haste_document();
    if (!hideHistory && window.history && typeof window.history.pushState === 'function') {
      window.history.pushState(null, this.appName, '/');
    }
    this.setTitle();
    this.lightKey();
    if (this.textarea) {
      this.textarea.value = this.defaultText || '';
    }
    this.setWriteSubMode('write');
  };

  // Load a document and show it
  haste.prototype.loadDocument = function(key) {
    if (window.haste_mermaid) {
      window.haste_mermaid.reset();
    }
    if (!isValidDocKey(key)) {
      this.newDocument();
      return;
    }
    var _this = this;
    _this.doc = new haste_document();
    _this.doc.load(key, function(ret) {
      if (ret) {
        _this.enterReadingMode(ret);
      } else {
        _this.newDocument();
      }
    });
  };

  // Duplicate the current document - only if locked
  haste.prototype.duplicateDocument = function() {
    if (this.doc && this.doc.locked) {
      var currentData = this.doc.data;
      this.newDocument();
      if (this.textarea) {
        this.textarea.value = currentData;
      }
    }
  };

  // Lock the current document
  haste.prototype.lockDocument = function() {
    var _this = this;
    if (!this.textarea) {
      return;
    }
    this.doc.save(this.textarea.value, function(err, ret) {
      if (!err && ret) {
        if (window.history && typeof window.history.pushState === 'function') {
          window.history.pushState(null, _this.appName + ' - ' + ret.key, '/' + ret.key);
        }
        _this.enterReadingMode(ret);
      }
    });
  };

  haste.prototype.configureButtons = function() {
    var _this = this;
    this.buttons = [
      {
        el: document.querySelector('#tools .save'),
        shortcut: function(evt) {
          return evt.ctrlKey && (evt.keyCode === 83);
        },
        action: function() {
          if (_this.textarea && trimStr(_this.textarea.value) !== '') {
            _this.lockDocument();
          }
        }
      },
      {
        el: document.querySelector('#tools .new'),
        shortcut: function(evt) {
          return evt.ctrlKey && evt.keyCode === 78;
        },
        action: function() {
          _this.newDocument(!(_this.doc && _this.doc.key));
        }
      },
      {
        el: document.querySelector('#tools .duplicate'),
        shortcut: function(evt) {
          return _this.doc && _this.doc.locked && evt.ctrlKey && evt.keyCode === 68;
        },
        action: function() {
          _this.duplicateDocument();
        }
      },
      {
        el: document.querySelector('#tools .raw'),
        shortcut: function(evt) {
          return evt.ctrlKey && evt.shiftKey && evt.keyCode === 82;
        },
        action: function() {
          var rawUrl = (_this.doc && _this.doc.locked) ? buildRawUrl(_this.doc.key) : null;
          if (rawUrl) {
            window.location.href = rawUrl;
          }
        }
      },
      {
        el: document.querySelector('#tools .twitter'),
        shortcut: function(evt) {
          return _this.twitter && _this.doc && _this.doc.locked && evt.shiftKey && evt.ctrlKey && evt.keyCode === 84;
        },
        action: function() {
          window.open(
            'https://twitter.com/share?url=' + encodeURIComponent(window.location.href),
            '_blank',
            'noopener,noreferrer'
          );
        }
      },
      {
        el: document.querySelector('#tools .markdown'),
        shortcut: function(evt) {
          return evt.ctrlKey && evt.shiftKey && evt.keyCode === 77;
        },
        action: function() {
          _this.toggleMarkdownView();
        }
      }
    ];
    for (var i = 0; i < this.buttons.length; i++) {
      this.configureButton(this.buttons[i]);
    }
  };

  haste.prototype.configureButton = function(options) {
    if (!options.el) {
      return;
    }
    options.el.addEventListener('click', function(evt) {
      evt.preventDefault();
      if (!options.clickDisabled && hasClass(options.el, 'enabled')) {
        options.action();
      }
    });
  };

  // Configure keyboard shortcuts for the body
  haste.prototype.configureShortcuts = function() {
    var _this = this;
    document.body.addEventListener('keydown', function(evt) {
      for (var i = 0; i < _this.buttons.length; i++) {
        var button = _this.buttons[i];
        if (button.shortcut && button.shortcut(evt)) {
          evt.preventDefault();
          button.action();
          return;
        }
      }
    });
  };

  var boot = function() {
    var app = new haste();
    window.app = app;

    var handlePop = function(evt) {
      var target = (evt && evt.target) ? evt.target : window;
      var path = (target.location && target.location.pathname) ? target.location.pathname : '/';
      if (path === '/') {
        app.newDocument(true);
      } else {
        app.loadDocument(path.substring(1, path.length));
      }
    };

    setTimeout(function() {
      window.onpopstate = function(evt) {
        try {
          handlePop(evt);
        } catch (err) {}
      };
    }, 1000);

    handlePop({ target: window });

    if (!isPreviewMode() && window.POWERMODE) {
      window.POWERMODE.colorful = true;
      document.body.addEventListener('input', window.POWERMODE);
    }
  };

  window.haste = haste;
  window.haste_document = haste_document;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window, document);
