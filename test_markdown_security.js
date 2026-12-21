var assert = require('assert');
var fs = require('fs');
var UglifyJS = require('uglify-js');
var CleanCSS = require('clean-css');
var markdown = require('./static/markdown.js');

console.log('1. Testing ES5 UglifyJS 2.6.0 & CleanCSS minification...');
['./static/markdown.js', './static/application.js'].forEach(function(file) {
  var minified = UglifyJS.minify(file);
  assert(minified && typeof minified.code === 'string' && minified.code.length > 100, 'Minification failed for ' + file);
  var dest = file.replace(/\.js$/, '.min.js');
  fs.writeFileSync(dest, minified.code, 'utf8');
  console.log('   Verified & wrote ' + dest + ' (' + minified.code.length + ' bytes)');
});

var cssSource = fs.readFileSync('./static/application.css', 'utf8');
var minifiedCss = new CleanCSS().minify(cssSource).styles;
assert(minifiedCss && minifiedCss.length > 100, 'CSS minification failed');
fs.writeFileSync('./static/application.min.css', minifiedCss, 'utf8');
console.log('   Verified & wrote ./static/application.min.css (' + minifiedCss.length + ' bytes)');

console.log('2. Testing Markdown heuristic detector...');
var samplePaste = [
  '# Optional Polish Idea for Future Revision: Lazy-Loaded Brand Icons for SSO Buttons',
  '',
  '## Overview',
  'Since `.well-known/openid-configuration` (OIDC Discovery 1.0 / RFC 8414) does not advertise an IdP logo or icon URL, `ProviderButtons` in `frontend/src/pages/Login/index.tsx` currently renders a generic `<IconKey />`.',
  '',
  '### Benefits',
  '- **Zero External Network Calls:** Avoids fetching external `/favicon.ico` or third-party image URLs.',
  '- **Zero Backend Changes:** Uses `provider.name` already returned by `/api/tokens/options`.',
  '',
  '---',
  '',
  '## 1. New File: `frontend/src/pages/Login/ProviderButtons.tsx`',
  '',
  '```tsx',
  'import { IconKey } from "@tabler/icons-react";',
  'export function getIcon() { return IconKey; }',
  '```'
].join('\n');

var sampleRes = markdown.detect(samplePaste);
assert.strictEqual(sampleRes.isMarkdown, true, 'Sample paste xVOvra0kGLqBmR3t must be detected as Markdown');

var readmeRes = markdown.detect(fs.readFileSync('./README.md', 'utf8'));
assert.strictEqual(readmeRes.isMarkdown, true, 'README.md must be detected as Markdown');

var tableMd = '| Header 1 | Header 2 |\n| --- | :---: |\n| Cell A | Cell B |\n';
assert.strictEqual(markdown.detect(tableMd).isMarkdown, true, 'GFM table must be detected as Markdown');

var taskMd = '## Tasks\n- [x] Implement parser\n- [ ] Verify security\n';
assert.strictEqual(markdown.detect(taskMd).isMarkdown, true, 'Task list must be detected as Markdown');

// Negative cases: source code, scripts, configs, JSON, diffs
var negativeFiles = [
  './server.js',
  './test_server.py',
  './documents/test.java',
  './init.d/pastebin',
  './config.js'
];
negativeFiles.forEach(function(f) {
  var content = fs.readFileSync(f, 'utf8');
  var res = markdown.detect(content);
  assert.strictEqual(res.isMarkdown, false, 'File ' + f + ' should NOT be detected as Markdown (got score ' + res.score + ')');
});

var cHeader = '#ifndef UTIL_H\n#define UTIL_H\n#include <stdio.h>\n// comment\nint compute(int **ptr, int n);\n#endif\n';
assert.strictEqual(markdown.detect(cHeader).isMarkdown, false, 'C header should NOT be detected as Markdown');

var yamlConfig = '---\nversion: "3.8"\nservices:\n  web:\n    image: nginx:latest\n    ports:\n      - "80:80"\n';
assert.strictEqual(markdown.detect(yamlConfig).isMarkdown, false, 'YAML config should NOT be detected as Markdown');

var gitDiff = 'diff --git a/server.js b/server.js\n--- a/server.js\n+++ b/server.js\n@@ -1,4 +1,4 @@\n-var a = 1;\n+var a = 2;\n';
assert.strictEqual(markdown.detect(gitDiff).isMarkdown, false, 'Git diff should NOT be detected as Markdown');

var multiDocYaml = '---\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cfg-a\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: svc-b\n';
assert.strictEqual(markdown.detect(multiDocYaml).isMarkdown, false, 'Multi-document pure YAML should NOT be detected as Markdown');

var emptyBodyFm = '---\ntitle: Metadata Only\nauthor: Adam\n---\n';
assert.strictEqual(markdown.detect(emptyBodyFm).isMarkdown, false, 'Closed front matter with empty body should NOT be detected as Markdown');

var yamlFmDoc = [
  '---',
  'title: "Hardened Front Matter Guide"',
  'author: Adam Outler',
  'date: 2026-12-20',
  'tags:',
  '  - security',
  '  - markdown',
  '---',
  '',
  '# Introduction',
  '',
  'Short note with front matter and a single heading.'
].join('\n');
assert.strictEqual(markdown.detect(yamlFmDoc).isMarkdown, true, 'Markdown with YAML front matter must be detected as Markdown');

var tomlFmDoc = '\uFEFF+++\r\ntitle = "TOML Post"\r\ntags = ["rust", "security"]\r\n+++\r\n\r\n## Overview\r\n\r\n- **Fast** parser\r\n';
assert.strictEqual(markdown.detect(tomlFmDoc).isMarkdown, true, 'Markdown with BOM + CRLF TOML front matter must be detected as Markdown');

console.log('3. Testing Token-to-DOM renderer & Zero-Execution security invariants...');

// Minimal spec-compliant Mock DOM to verify exact DOM node construction and attributes
function MockNode(nodeType, tagName) {
  this.nodeType = nodeType;
  this.tagName = tagName ? tagName.toUpperCase() : null;
  this.className = '';
  this.attributes = Object.create(null);
  this.childNodes = [];
  this._text = '';
  this.parentNode = null;
}
Object.defineProperty(MockNode.prototype, 'firstChild', {
  get: function() { return this.childNodes[0] || null; }
});
Object.defineProperty(MockNode.prototype, 'textContent', {
  get: function() {
    if (this.nodeType === 3) return this._text;
    return this.childNodes.map(function(c) { return c.textContent; }).join('');
  },
  set: function(val) {
    this.childNodes = [];
    if (this.nodeType === 3) {
      this._text = String(val);
    } else {
      var tn = new MockNode(3, null);
      tn._text = String(val);
      this.appendChild(tn);
    }
  }
});
Object.defineProperty(MockNode.prototype, 'innerHTML', {
  set: function() {
    throw new Error('SECURITY VIOLATION: innerHTML setter was invoked!');
  }
});
Object.defineProperty(MockNode.prototype, 'outerHTML', {
  set: function() {
    throw new Error('SECURITY VIOLATION: outerHTML setter was invoked!');
  }
});
MockNode.prototype.appendChild = function(child) {
  if (child.nodeType === 11) {
    var list = child.childNodes.slice();
    child.childNodes = [];
    for (var i = 0; i < list.length; i++) {
      this.appendChild(list[i]);
    }
    return child;
  }
  child.parentNode = this;
  this.childNodes.push(child);
  return child;
};
MockNode.prototype.removeChild = function(child) {
  var idx = this.childNodes.indexOf(child);
  if (idx !== -1) {
    this.childNodes.splice(idx, 1);
    child.parentNode = null;
  }
  return child;
};
MockNode.prototype.setAttribute = function(k, v) {
  this.attributes[String(k).toLowerCase()] = String(v);
};

global.window = { location: { origin: 'https://hackedyour.info' } };
global.document = {
  createElement: function(tag) { return new MockNode(1, tag); },
  createTextNode: function(text) {
    var n = new MockNode(3, null);
    n._text = String(text);
    return n;
  },
  createDocumentFragment: function() { return new MockNode(11, '#fragment'); }
};

// Re-require markdown with Mock DOM attached
delete require.cache[require.resolve('./static/markdown.js')];
var domMarkdown = require('./static/markdown.js');

var hostilePayload = [
  '# H1 Normalized Header',
  '## H2 Subheader',
  '### H3 Section',
  '',
  'Paragraph with **bold**, *italic*, ~~strike~~, `inline <script>alert(1)</script>`, and literal image ![my-alt](https://evil.example/track.png) plus ![ssrf](http://127.0.0.1:7777/raw/about).',
  '',
  '<script>window.__xss = 1;</script>',
  '<img src="x" onerror="window.__xss = 2">',
  '<svg onload="window.__xss = 3"></svg>',
  '<a id="location" name="doc" href="javascript:alert(1)" onclick="alert(1)">clobber</a>',
  '',
  '- [x] Safe task item',
  '- [ ] Unchecked task item',
  '- [Valid HTTPS Link](https://hackedyour.info/about)',
  '- [XSS JS Link](javascript:alert(document.domain))',
  '- [XSS Data Link](data:text/html,<script>alert(1)</script>)',
  '- [XSS VBScript Link](vbscript:msgbox(1))',
  '- [XSS Control Char Link](\u0001java\u0009script:alert(1))',
  '',
  '| Col 1 | Col 2 |',
  '| :--- | ---: |',
  '| val 1 | <img onerror=alert(1)> |',
  '',
  '```javascript',
  'const x = "<script>alert(1)</script>";',
  '```'
].join('\n');

var root = global.document.createElement('div');
domMarkdown.render(hostilePayload, root);

// Traverse all nodes in rendered tree and assert security invariants
var forbiddenTags = ['SCRIPT', 'SVG', 'IMG', 'IFRAME', 'OBJECT', 'EMBED', 'STYLE', 'LINK', 'META', 'BASE', 'FORM'];
var allElements = [];
function collectElements(node) {
  for (var i = 0; i < node.childNodes.length; i++) {
    var child = node.childNodes[i];
    if (child.nodeType === 1) {
      allElements.push(child);
      collectElements(child);
    }
  }
}
collectElements(root);

assert(allElements.length > 10, 'Expected rendered DOM elements');

var linksFound = [];
var headingsFound = [];
var tablesFound = 0;

allElements.forEach(function(el) {
  assert.strictEqual(forbiddenTags.indexOf(el.tagName), -1, 'Forbidden tag rendered: ' + el.tagName);

  var attrNames = Object.keys(el.attributes);
  attrNames.forEach(function(attr) {
    assert(!/^on/i.test(attr), 'Event handler attribute found: ' + attr);
    assert(attr !== 'id' && attr !== 'name' && attr !== 'style', 'Forbidden attribute found: ' + attr);
  });

  if (el.tagName === 'A') {
    var href = el.attributes['href'] || '';
    linksFound.push(href);
    assert(
      /^https:\/\/|^http:\/\/|^mailto:|^#[A-Za-z0-9_.:-]+$/.test(href),
      'Unsafe href rendered on <a>: ' + href
    );
    if (!/^#/.test(href)) {
      assert.strictEqual(el.attributes['rel'], 'noopener noreferrer nofollow');
      assert.strictEqual(el.attributes['target'], '_blank');
    }
  }

  if (/^H[1-6]$/.test(el.tagName)) {
    headingsFound.push(el.tagName);
  }
  if (el.tagName === 'TABLE') {
    tablesFound++;
  }
});

assert.deepStrictEqual(headingsFound, ['H1', 'H2', 'H3'], 'Expected H1, H2, H3 elements');
assert.strictEqual(tablesFound, 1, 'Expected 1 rendered GFM table');
assert.deepStrictEqual(linksFound, ['https://hackedyour.info/about'], 'Only the valid HTTPS link should render as <a>');

var fullRenderedText = root.textContent;
assert(fullRenderedText.indexOf('![my-alt](https://evil.example/track.png)') !== -1, 'Image syntax ![alt](url) must be preserved literally as plain text');
assert(fullRenderedText.indexOf('![ssrf](http://127.0.0.1:7777/raw/about)') !== -1, 'SSRF image syntax must be preserved literally as plain text');
assert(fullRenderedText.indexOf('<script>window.__xss = 1;</script>') !== -1, 'Raw <script> tag must be rendered as literal textContent');

console.log('4. Testing YAML/TOML Front Matter DOM rendering, Prototype Pollution, & ReDoS bounds...');
var hostileFmPayload = [
  '\uFEFF---',
  '__proto__: polluted_proto',
  'constructor: polluted_ctor',
  'prototype: polluted_prototype',
  'toString: overridden_tostring',
  'title: "<script>alert(1)</script>"',
  'bad_url: "javascript:alert(1)"',
  'safe_url: "https://hackedyour.info/about"',
  'summary: |',
  '  Line one of summary',
  '  Line two of summary',
  'tags:',
  '  - "<svg onload=alert(1)>"',
  '  - "![img](http://127.0.0.1:7777/raw/about)"',
  '---',
  '',
  '# Actual Document Title',
  '',
  '> ---',
  '> title: spoofed_inside_blockquote',
  '> ---'
].join('\r\n');

var fmRoot = global.document.createElement('div');
domMarkdown.render(hostileFmPayload, fmRoot);

assert.strictEqual(({}).polluted, undefined, 'Object.prototype must not be polluted');
assert.strictEqual(Object.prototype.polluted, undefined, 'Object.prototype must not be polluted');
assert.strictEqual(({}).toString, Object.prototype.toString, 'Object.prototype.toString must remain intact');

var fmElements = [];
function collectFmElements(node) {
  for (var i = 0; i < node.childNodes.length; i++) {
    var child = node.childNodes[i];
    if (child.nodeType === 1) {
      fmElements.push(child);
      collectFmElements(child);
    }
  }
}
collectFmElements(fmRoot);

var fmBoxes = fmElements.filter(function(el) { return el.className === 'md-frontmatter'; });
assert.strictEqual(fmBoxes.length, 1, 'Expected exactly 1 top-level .md-frontmatter block (none inside blockquote)');

var fmHeadings = fmElements.filter(function(el) { return /^H[1-6]$/.test(el.tagName); });
assert.strictEqual(fmHeadings.length, 2, 'Expected H1 document title + H2 Setext inside blockquote');
assert.strictEqual(fmHeadings[0].tagName, 'H1');
assert.strictEqual(fmHeadings[0].textContent, 'Actual Document Title');
assert.strictEqual(fmHeadings[1].tagName, 'H2');
assert.strictEqual(fmHeadings[1].textContent, 'title: spoofed_inside_blockquote');

var fmLinks = [];
fmElements.forEach(function(el) {
  assert.strictEqual(forbiddenTags.indexOf(el.tagName), -1, 'Forbidden tag rendered in front matter: ' + el.tagName);
  var attrs = Object.keys(el.attributes);
  attrs.forEach(function(attr) {
    assert(!/^on/i.test(attr), 'Event handler attribute in front matter: ' + attr);
    assert(attr !== 'id' && attr !== 'name' && attr !== 'style', 'Forbidden attribute in front matter: ' + attr);
  });
  if (el.tagName === 'A') {
    fmLinks.push(el.attributes['href']);
  }
});
assert.deepStrictEqual(fmLinks, ['https://hackedyour.info/about'], 'Only safe https URL in front matter should render as <a>');
assert(fmRoot.textContent.indexOf('<script>alert(1)</script>') !== -1, 'Hostile script in front matter must render as literal text');
assert(fmRoot.textContent.indexOf('javascript:alert(1)') !== -1, 'javascript: URL in front matter must degrade to literal text');

// Single-line front matter regression test (must not render Setext H2)
var singleLineFmRoot = global.document.createElement('div');
domMarkdown.render('---\ntitle: Single Line\n---\n\nParagraph body.', singleLineFmRoot);
var singleFmElements = [];
(function walkSingle(n) {
  for (var i = 0; i < n.childNodes.length; i++) {
    if (n.childNodes[i].nodeType === 1) {
      singleFmElements.push(n.childNodes[i]);
      walkSingle(n.childNodes[i]);
    }
  }
})(singleLineFmRoot);
assert.strictEqual(
  singleFmElements.filter(function(e) { return e.tagName === 'H2'; }).length,
  0,
  'Single-key front matter must render .md-frontmatter, not Setext H2'
);
assert.strictEqual(
  singleFmElements.filter(function(e) { return e.className === 'md-frontmatter'; }).length,
  1,
  'Single-key front matter must render .md-frontmatter'
);

// 500KB unclosed front matter anti-ReDoS / performance check
var hugeUnclosed = '---\ntitle: huge\n' + new Array(500001).join('a');
var t0 = Date.now();
var hugeDetect = domMarkdown.detect(hugeUnclosed);
var hugeRoot = global.document.createElement('div');
domMarkdown.render(hugeUnclosed, hugeRoot);
var elapsedMs = Date.now() - t0;
assert.strictEqual(hugeDetect.isMarkdown, false, '500KB unclosed --- payload must not detect as Markdown');
assert(elapsedMs < 300, '500KB unclosed --- payload took too long (' + elapsedMs + 'ms)');

console.log('5. Testing Dockerfile & CI workflow Node2Shell (CVE-2026-111497) mitigation...');
var dockerfileSource = fs.readFileSync('./Dockerfile', 'utf8');
assert(/^FROM\s+node:22-bookworm-slim/m.test(dockerfileSource), 'Dockerfile must use node:22-bookworm-slim to mitigate CVE-2026-111497 (Node2Shell)');
assert(!/node:20/i.test(dockerfileSource), 'Dockerfile must not use EOL unpatched Node 20');
var workflowSource = fs.readFileSync('./.github/workflows/build-and-publish.yml', 'utf8');
assert(/node-version:\s*['"]?22['"]?/i.test(workflowSource), 'CI workflow must use Node 22');

console.log('All Markdown heuristic, DOM rendering, and Zero-Execution security tests PASSED!');
