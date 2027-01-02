var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var crypto = require('crypto');
var zlib = require('zlib');
var UglifyJS = require('uglify-js');
var CleanCSS = require('clean-css');
var markdown = require('./static/markdown.js');
var mermaidViewer = require('./static/mermaid-viewer.js');
var baseUrlUtil = require('./lib/base_url.js');
var tarGzUtil = require('./lib/tar_gz.js');
var llmsSkill = require('./lib/llms_skill.js');
var KeyGenerator = require('./lib/key_generator.js');
var ImageGenerator = require('./lib/image_generator.js');

console.log('1. Testing UglifyJS v3 (ES5/Qt5WebKit safe) & CleanCSS v5 minification of all static assets...');
var UGLIFY_ES5_OPTIONS = {
  webkit: true,
  compress: {
    arrows: false,
    templates: false,
    varify: true
  },
  output: {
    ascii_only: true,
    webkit: true
  }
};
var ES5_NO_ARROW_FILES = {
  'application.js': true,
  'markdown.js': true,
  'mermaid-viewer.js': true,
  'activate-power-mode.js': true
};
var staticDir = path.join(__dirname, 'static');
var staticEntries = fs.readdirSync(staticDir);

staticEntries.forEach(function(item) {
  if (item.slice(-3) === '.js' && item.slice(-7) !== '.min.js') {
    var srcPath = path.join(staticDir, item);
    var src = fs.readFileSync(srcPath, 'utf8');
    var minified = UglifyJS.minify(src, UGLIFY_ES5_OPTIONS);
    assert(!minified.error, 'JS minification failed for ' + item + ': ' + (minified.error && minified.error.message));
    assert(minified && typeof minified.code === 'string' && minified.code.length > 50, 'Empty JS minification for ' + item);
    if (ES5_NO_ARROW_FILES[item]) {
      assert(minified.code.indexOf('=>') === -1, 'Minified ' + item + ' must not contain ES6 arrow functions');
    }
    var dest = path.join(staticDir, item.slice(0, -3) + '.min.js');
    fs.writeFileSync(dest, minified.code, 'utf8');
    console.log('   Verified & wrote static/' + path.basename(dest) + ' (' + minified.code.length + ' bytes)');
  }
});

staticEntries.forEach(function(item) {
  if (item.slice(-4) === '.css' && item.slice(-8) !== '.min.css') {
    var srcPath = path.join(staticDir, item);
    var cssSource = fs.readFileSync(srcPath, 'utf8');
    var cssResult = new CleanCSS().minify(cssSource);
    assert(!cssResult.errors || cssResult.errors.length === 0, 'CSS minification failed for ' + item + ': ' + cssResult.errors.join('; '));
    assert(cssResult.styles && cssResult.styles.length > 50, 'Empty CSS minification for ' + item);
    var dest = path.join(staticDir, item.slice(0, -4) + '.min.css');
    fs.writeFileSync(dest, cssResult.styles, 'utf8');
    console.log('   Verified & wrote static/' + path.basename(dest) + ' (' + cssResult.styles.length + ' bytes)');
  }
});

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

var hugeUnclosed = '---\ntitle: huge\n' + new Array(500001).join('a');
var t0 = Date.now();
var hugeDetect = domMarkdown.detect(hugeUnclosed);
var hugeRoot = global.document.createElement('div');
domMarkdown.render(hugeUnclosed, hugeRoot);
var elapsedMs = Date.now() - t0;
assert.strictEqual(hugeDetect.isMarkdown, false, '500KB unclosed --- payload must not detect as Markdown');
assert(elapsedMs < 300, '500KB unclosed --- payload took too long (' + elapsedMs + 'ms)');

var deepQuote = new Array(2000).join('> ') + 'deep text';
var deepQuoteRoot = global.document.createElement('div');
domMarkdown.render(deepQuote, deepQuoteRoot);
assert(deepQuoteRoot.textContent.indexOf('deep text') !== -1, 'Deeply nested blockquote must render without stack overflow');

console.log('5. Testing Dockerfile, Dependabot, & CI supply-chain hardening (Node 26 LTS, SHA-pinned Actions, hash-pinned pip)...');
var dockerfileSource = fs.readFileSync('./Dockerfile', 'utf8');
assert(
  /^FROM\s+node:(?:2[6-9]|[3-9]\d)(?:\.\d+(?:\.\d+)?)?-bookworm-slim@sha256:[0-9a-f]{64}\b/m.test(dockerfileSource),
  'Dockerfile must use digest-pinned node:26+-bookworm-slim@sha256:...'
);
assert(!/node:20/i.test(dockerfileSource), 'Dockerfile must not use EOL unpatched Node 20');
assert(/npm\s+ci\s+--omit=dev\s+--ignore-scripts/.test(dockerfileSource), 'Dockerfile must run npm ci --omit=dev --ignore-scripts');
assert(/ENTRYPOINT\s+\["\/usr\/bin\/tini",\s*"--"\]/.test(dockerfileSource), 'Dockerfile must use tini as PID 1');

var workflowSource = fs.readFileSync('./.github/workflows/build-and-publish.yml', 'utf8');
assert(/node-version:\s*['"]?(?:2[6-9]|[3-9]\d)(?:\.\d+(?:\.\d+)?)?['"]?/i.test(workflowSource), 'CI workflow must use Node 26+ LTS');
assert(/^[ \t]*pull_request:[ \t]*(?:#.*)?$/m.test(workflowSource), 'CI workflow must trigger on pull_request for Dependabot verification');
assert(/npm\s+ci\s+--ignore-scripts/.test(workflowSource), 'CI workflow must run npm ci --ignore-scripts');
assert(/pip\s+install\s+--require-hashes\s+-r\s+requirements-dev\.txt/.test(workflowSource), 'CI workflow must enforce hash-pinned pip install');
var usesMatches = workflowSource.match(/^\s*-?\s*uses:\s*(\S+)/gm) || [];
assert(usesMatches.length >= 7, 'Expected uses: entries in CI workflow');
usesMatches.forEach(function(line) {
  var ref = line.replace(/^\s*-?\s*uses:\s*/, '').trim().replace(/^['"]|['"]$/g, '');
  assert(/^[^@\s]+@[0-9a-f]{40}$/.test(ref), 'Every GitHub Action uses: must be pinned to a 40-char commit SHA, got: ' + ref);
});

var dependabotSource = fs.readFileSync('./.github/dependabot.yml', 'utf8');
['npm', 'pip', 'docker', 'github-actions'].forEach(function(eco) {
  assert(
    new RegExp('package-ecosystem:\\s*["\']?' + eco + '["\']?').test(dependabotSource),
    'dependabot.yml must track ecosystem: ' + eco
  );
});
assert(fs.existsSync('./SECURITY.md'), 'SECURITY.md must exist');
assert(fs.existsSync('./.npmrc') && /ignore-scripts=true/.test(fs.readFileSync('./.npmrc', 'utf8')), '.npmrc must enforce ignore-scripts=true');
assert(fs.existsSync('./requirements-dev.txt') && /--hash=sha256:/.test(fs.readFileSync('./requirements-dev.txt', 'utf8')), 'requirements-dev.txt must contain sha256 hashes');
assert(
  !staticEntries.some(function(f) { return /^highlight\./i.test(f); }),
  'Dead legacy highlight.* files must not remain in static/'
);

console.log('6. Testing base_url.js strict host/proto validation and fallback invariants...');
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: 'hackedyour.info', 'x-forwarded-proto': 'https' } }, { port: 7777 }).baseUrl,
  'https://hackedyour.info'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: 'hackedyour.info:443', 'x-forwarded-proto': 'https' } }, { port: 7777 }).baseUrl,
  'https://hackedyour.info'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: '192.168.1.107:80' } }, { port: 7777 }).baseUrl,
  'http://192.168.1.107'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: '192.168.1.107:7777' } }, { port: 7777 }).baseUrl,
  'http://192.168.1.107:7777'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: '[::1]:7777' } }, { port: 7777 }).baseUrl,
  'http://[::1]:7777'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: 'localhost:7777', 'x-forwarded-host': 'evil.example' } }, { port: 7777 }).baseUrl,
  'http://localhost:7777'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: 'localhost:7777', 'x-forwarded-proto': 'javascript' } }, { port: 7777 }).baseUrl,
  'http://localhost:7777'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: { host: 'localhost:7777', 'x-forwarded-proto': 'https://evil.com' } }, { port: 7777 }).baseUrl,
  'http://localhost:7777'
);

var hostileHosts = [
  'evil.com;curl evil.sh|sh',
  '$(whoami).evil.com',
  '`id`.evil.com',
  "a.com'$(id)'",
  'a.com](https://evil.com)',
  'user:pass@evil.com',
  '0.0.0.0:7777',
  'host:99999',
  'host:0',
  'bad..host',
  '-leading.com',
  'a'.repeat(260),
  '999.999.999.999',
  '[::]:7777',
  '[::ffff:127.0.0.1]:7777',
  '[0:0:0:0:0:ffff:7f00:1]:7777'
];
hostileHosts.forEach(function(h) {
  var res = baseUrlUtil.resolveBaseUrl(
    { headers: { host: h }, socket: { localAddress: '192.168.1.107', localPort: 7777 } },
    { port: 7777 }
  );
  assert.strictEqual(res.baseUrl, 'http://<Domain or IP>:<port>', 'Hostile host was not rejected: ' + h + ' (got ' + res.baseUrl + ')');
  assert.strictEqual(res.isFallback, true);
  assert(res.baseUrl.indexOf('192.168.1.107') === -1, 'Internal localAddress leaked on hostile header: ' + h);
});

// Missing Host header uses non-loopback socket.localAddress, else fallback
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: {}, socket: { localAddress: '192.168.1.107', localPort: 7777 } }, { port: 7777 }).baseUrl,
  'http://192.168.1.107:7777'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: {}, socket: { localAddress: '::ffff:10.0.0.5', localPort: 8080 } }, { port: 7777 }).baseUrl,
  'http://10.0.0.5:8080'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: {}, socket: { localAddress: '127.0.0.1', localPort: 7777 } }, { port: 7777 }).baseUrl,
  'http://<Domain or IP>:<port>'
);
assert.strictEqual(
  baseUrlUtil.resolveBaseUrl({ headers: {}, socket: {} }, { port: 7777 }).baseUrl,
  'http://<Domain or IP>:<port>'
);

console.log('7. Testing tar_gz.js POSIX ustar archive and llms_skill.js v2.1 + integrity...');
var sampleSkill = llmsSkill.renderSkillMd('https://hackedyour.info', { maxLength: 5000000 });
var sampleLlms = llmsSkill.renderLlmsTxt('https://hackedyour.info', { maxLength: 5000000 });
var sampleLlmsFull = llmsSkill.renderLlmsFullTxt('https://hackedyour.info', { maxLength: 5000000 });
var sampleSha256 = llmsSkill.renderSkillSha256('https://hackedyour.info', { maxLength: 5000000 });
var fallbackLlms = llmsSkill.renderLlmsTxt('http://<Domain or IP>:<port>', { maxLength: 5000000 });

// Strict llmstxt.org v2.1 structural assertions
var llmsLines = sampleLlms.split('\n');
assert(/^# /.test(llmsLines[0]), 'llms.txt must start with a single H1 heading');
assert(llmsLines[1] === '' && /^> /.test(llmsLines[2]), 'llms.txt must follow H1 with blockquote summary');
assert(llmsLines.indexOf('Base URL: https://hackedyour.info/') !== -1, 'llms.txt missing v2.1 Base URL directive');
assert(sampleLlms.indexOf('\n### ') === -1, 'llms.txt v2.1 must not contain H3 headings');
var inH2Section = false;
var h2SectionsSeen = [];
llmsLines.forEach(function(line) {
  if (/^## /.test(line)) {
    inH2Section = true;
    h2SectionsSeen.push(line);
  } else if (inH2Section && line.trim() !== '') {
    assert(/^- \[[^\]]+\]\(https?:\/\/[^)]+\): .+/.test(line), 'Invalid v2.1 link list line under H2: ' + line);
  }
});
assert.deepStrictEqual(h2SectionsSeen, ['## Documentation', '## Agent Skill', '## API Endpoints']);

assert(sampleLlms.indexOf("'https://hackedyour.info/documents'") !== -1, 'llms.txt must single-quote URL');
assert(sampleLlms.indexOf('/skill.tar.gz') !== -1, 'llms.txt must reference skill.tar.gz');
assert(sampleLlms.indexOf('SKILL_DIR') !== -1, 'llms.txt must expose SKILL_DIR');
assert(sampleLlms.indexOf('~/.claude/skills') !== -1, 'llms.txt must include Claude Code install path');
assert(sampleLlms.indexOf('~/.agents/skills') !== -1, 'llms.txt must include .agents/skills install path');
assert(sampleLlms.indexOf('| tar') === -1, 'llms.txt must not pipe unverified curl output directly into tar');
assert(
  sampleLlms.indexOf('sha256sum -c') !== -1 &&
  sampleLlms.indexOf('tar -xzf') !== -1 &&
  sampleLlms.indexOf('sha256sum -c') < sampleLlms.indexOf('tar -xzf'),
  'llms.txt must verify SHA-256 before extracting archive'
);
assert(sampleLlms.indexOf('indefinitely') !== -1, 'llms.txt must document retention');
assert(sampleLlms.indexOf('DELETE') !== -1, 'llms.txt must document immutability / no DELETE');
assert(sampleLlms.indexOf('rate limit') !== -1, 'llms.txt must document rate limits');

assert(sampleLlmsFull.indexOf('~/.claude/skills') !== -1, 'llms-full.txt must include Claude Code install path');
assert(sampleLlmsFull.indexOf('~/.agents/skills') !== -1, 'llms-full.txt must include .agents/skills install path');
assert(sampleLlmsFull.indexOf('| tar') === -1, 'llms-full.txt must not pipe unverified curl output directly into tar');
assert(
  sampleLlmsFull.indexOf('sha256sum -c') !== -1 &&
  sampleLlmsFull.indexOf('tar -xzf') !== -1 &&
  sampleLlmsFull.indexOf('sha256sum -c') < sampleLlmsFull.indexOf('tar -xzf'),
  'llms-full.txt must verify SHA-256 before extracting archive'
);
assert(sampleLlmsFull.indexOf('sha256sum -c') !== -1, 'llms-full.txt must include sha256sum verification');
assert(sampleLlmsFull.indexOf('indefinitely') !== -1, 'llms-full.txt must document retention');

var readmeContent = fs.readFileSync('./README.md', 'utf8');
assert(readmeContent.indexOf('| tar') === -1, 'README.md must not pipe unverified curl output directly into tar');

assert(sampleSkill.indexOf('name: pastebin') !== -1, 'SKILL.md missing name frontmatter');
assert(sampleSkill.indexOf('description:') !== -1, 'SKILL.md missing description frontmatter');
assert(sampleSkill.indexOf('metadata:') !== -1 && sampleSkill.indexOf('version: "' + llmsSkill.SKILL_VERSION + '"') !== -1, 'SKILL.md missing version metadata');
assert(sampleSkill.indexOf('## Lifecycle & Limits') !== -1, 'SKILL.md missing lifecycle section');
assert(sampleSkill.indexOf("--data-binary") !== -1, 'SKILL.md must use --data-binary');
assert(sampleSkill.indexOf("'https://hackedyour.info/documents'") !== -1, 'SKILL.md must single-quote URL');
assert(fallbackLlms.indexOf("'http://<Domain or IP>:<port>/documents'") !== -1, 'llms.txt fallback missing placeholder');

var securityMdContent = fs.readFileSync('./SECURITY.md', 'utf8');
[sampleSkill, sampleLlms, sampleLlmsFull, readmeContent, securityMdContent].forEach(function(doc) {
  assert(doc.indexOf('\u2014') === -1 && doc.indexOf('\u2013') === -1, 'Public/generated docs must not contain em/en dashes');
});

var tarGzBuf = tarGzUtil.buildSkillTarGz(sampleSkill);
var expectedSkillSha = crypto.createHash('sha256').update(Buffer.from(sampleSkill, 'utf8')).digest('hex');
var expectedTarSha = crypto.createHash('sha256').update(tarGzBuf).digest('hex');
assert.strictEqual(
  sampleSha256,
  expectedSkillSha + '  SKILL.md\n' + expectedTarSha + '  pastebin-skill.tar.gz\n',
  'skill.sha256 output must match exact SHA-256 digests'
);
var tarBuf = zlib.gunzipSync(tarGzBuf);
assert.strictEqual(tarBuf.length % 512, 0, 'Tar buffer must be multiple of 512 bytes');
assert.strictEqual(tarBuf.slice(0, 9).toString('utf8'), 'pastebin/', 'First tar entry must be pastebin/');
assert.strictEqual(tarBuf.slice(156, 157).toString('ascii'), '5', 'First tar entry must be directory');
assert.strictEqual(tarBuf.slice(257, 263).toString('ascii'), 'ustar\0', 'Tar magic must be ustar');
var fileHeader = tarBuf.slice(512, 1024);
assert.strictEqual(fileHeader.slice(0, 17).toString('utf8'), 'pastebin/SKILL.md', 'Second tar entry must be pastebin/SKILL.md');
assert.strictEqual(fileHeader.slice(156, 157).toString('ascii'), '0', 'Second tar entry must be regular file');
var recordedSize = parseInt(fileHeader.slice(124, 135).toString('ascii').replace(/\0/g, ''), 8);
assert.strictEqual(recordedSize, Buffer.byteLength(sampleSkill, 'utf8'), 'Tar entry size must match UTF-8 byte length');
assert.strictEqual(tarBuf.slice(1024, 1024 + recordedSize).toString('utf8'), sampleSkill, 'Extracted SKILL.md must match byte-for-byte');

console.log('8. Testing key_generator.js CSPRNG & image_generator.js security invariants...');
var kgSource = fs.readFileSync('./lib/key_generator.js', 'utf8');
assert(kgSource.indexOf('Math.random') === -1, 'key_generator.js must not use Math.random');
assert(kgSource.indexOf('crypto.randomInt') !== -1, 'key_generator.js must use crypto.randomInt');
var kg = new KeyGenerator();
var seenKeys = Object.create(null);
for (var k = 0; k < 1000; k++) {
  var generated = kg.createKey(16);
  assert(/^[A-Za-z0-9]{16}$/.test(generated), 'Generated key format invalid: ' + generated);
  assert(!seenKeys[generated], 'Duplicate key generated');
  seenKeys[generated] = true;
}

var igSource = fs.readFileSync('./lib/image_generator.js', 'utf8');
var mpSource = fs.readFileSync('./lib/make_picture.js', 'utf8');
assert(!/\bexec\s*\(/.test(igSource) && !/\bexec\s*\(/.test(mpSource), 'Image generator must not use shell exec()');
assert(igSource.indexOf('shell: true') === -1 && mpSource.indexOf('shell: true') === -1, 'Image generator must not set shell: true');
assert(igSource.indexOf('--headless') !== -1, 'image_generator.js must run Chromium headless');
assert(igSource.indexOf('--js-flags=--jitless') !== -1, 'image_generator.js must disable V8 JIT (--js-flags=--jitless)');
assert(igSource.indexOf('--proxy-server=http://127.0.0.1:1') !== -1, 'image_generator.js must blackhole non-loopback sockets via proxy');
assert(igSource.indexOf('--proxy-bypass-list=<-loopback>;127.0.0.1:') !== -1, 'image_generator.js must restrict proxy bypass to 127.0.0.1:<port>');
assert(igSource.indexOf('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1') !== -1, 'image_generator.js must block external DNS');
assert(igSource.indexOf('--disable-dev-shm-usage') !== -1, 'image_generator.js must disable /dev/shm usage for Docker safety');
assert(igSource.indexOf('--user-data-dir=') !== -1, 'image_generator.js must use ephemeral per-render --user-data-dir');
assert(igSource.indexOf('65534') !== -1, 'image_generator.js must drop root privileges to nobody (65534) for Chromium');

var spawnCount = 0;
var fakeImagesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pastebin-img-test-'));
var fakeGen = new ImageGenerator({
  port: 7777,
  imagesDir: fakeImagesDir,
  enabled: true,
  maxConcurrency: 1,
  maxQueueSize: 2,
  logger: { info: function() {}, warn: function() {}, error: function() {} },
  spawnFn: function() {
    spawnCount++;
    return {
      pid: 99999,
      stdout: null,
      stderr: null,
      on: function() {},
      kill: function() {}
    };
  }
});
Promise.all([
  fakeGen.enqueue("'; touch /tmp/pwned; '"),
  fakeGen.enqueue('../evil'),
  fakeGen.enqueue('a/b')
]).then(function(invalidResults) {
  assert.deepStrictEqual(invalidResults, [false, false, false], 'Hostile keys must be rejected immediately');
  assert.strictEqual(spawnCount, 0, 'Hostile keys must not spawn child processes');
  assert(!fs.existsSync('/tmp/pwned'), 'Command injection marker must not exist');

  // Queue bound test (maxQueueSize = 2)
  fakeGen.enqueue('validKey1');
  fakeGen.enqueue('validKey2');
  return fakeGen.enqueue('validKey3').then(function(dropped) {
    assert.strictEqual(dropped, false, 'Overflow job exceeding maxQueueSize must be dropped');
    fakeGen.shutdown();
    try { fs.rmSync(fakeImagesDir, { recursive: true, force: true }); } catch (e) {}

    console.log('9. Testing zero-CDN frontend, robot llms button, robots.txt & CSP hygiene...');
    var indexHtml = fs.readFileSync('./static/index.html', 'utf8');
    var appJs = fs.readFileSync('./static/application.js', 'utf8');
    var robotsTxt = fs.readFileSync('./static/robots.txt', 'utf8');
    assert(indexHtml.indexOf('id="llms-btn"') !== -1, 'index.html missing id="llms-btn"');
    assert(indexHtml.indexOf('href="/llms.txt"') !== -1, 'index.html missing href="/llms.txt"');
    assert(indexHtml.indexOf('title="llms"') !== -1, 'index.html missing title="llms"');
    assert(indexHtml.indexOf('<svg class="llms-icon"') !== -1, 'index.html missing robot SVG icon');
    ['/llms.txt', '/llms-full.txt', '/skill.md', '/skill.tar.gz', '/skill.sha256'].forEach(function(p) {
      assert(robotsTxt.indexOf('Allow: ' + p + '\n') !== -1, 'robots.txt must allow ' + p + ' without $ anchor');
    });
    var assetAttrRe = /<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/gi;
    var aMatch;
    while ((aMatch = assetAttrRe.exec(indexHtml)) !== null) {
      var assetUrl = aMatch[1];
      if (assetUrl.indexOf('{{') === 0) continue;
      assert(!/^(?:https?:)?\/\//i.test(assetUrl), 'index.html must not load external CDN asset: ' + assetUrl);
    }
    var scriptTagRe = /<script\b([^>]*)>([\s\S]*?)<\/script[\s\S]*?>/gi;
    var sMatch;
    while ((sMatch = scriptTagRe.exec(indexHtml)) !== null) {
      assert(/\bsrc=/i.test(sMatch[1]), 'Every <script> tag in index.html must use src=');
      assert(sMatch[2].trim() === '', 'index.html must not contain inline script bodies');
    }
    assert(appJs.indexOf('.html(') === -1, 'application.js must not contain jQuery .html() sink');
    assert(appJs.indexOf('innerHTML') === -1, 'application.js must not contain innerHTML');

    console.log('10. Testing client-side Mermaid viewer supply-chain, XSS, sanitizer & DoS guardrails...');
    var vendorMermaidPath = path.join(staticDir, 'vendor', 'mermaid.min.js');
    assert(fs.existsSync(vendorMermaidPath), 'Vendored static/vendor/mermaid.min.js must exist');
    assert(!fs.existsSync(path.join(staticDir, 'mermaid.js')), 'Unminified mermaid.js must not sit in top-level static/');
    var mermaidBundleBuf = fs.readFileSync(vendorMermaidPath);
    var actualSha256 = crypto.createHash('sha256').update(mermaidBundleBuf).digest('hex');
    var expectedSha256 = 'bf855332d909c8a5ec994c173e012110dea009ff1fc5d562cd736a76d4971bc5';
    assert.strictEqual(actualSha256, expectedSha256, 'static/vendor/mermaid.min.js SHA-256 mismatch');
    var actualSri384 = 'sha384-' + crypto.createHash('sha384').update(mermaidBundleBuf).digest('base64');
    assert.strictEqual(actualSri384, mermaidViewer.CONSTANTS.BUNDLE_SRI, 'mermaid-viewer.js BUNDLE_SRI must match vendored bundle');

    assert(indexHtml.indexOf('mermaid-viewer.min.js') !== -1, 'index.html must include mermaid-viewer.min.js');
    assert(indexHtml.indexOf('vendor/mermaid.min.js') === -1, 'index.html must NOT eagerly load vendor/mermaid.min.js');
    var mermaidViewerSrc = fs.readFileSync('./static/mermaid-viewer.js', 'utf8');
    assert(mermaidViewerSrc.indexOf('innerHTML') === -1, 'mermaid-viewer.js must not use innerHTML');
    assert(mermaidViewerSrc.indexOf('outerHTML') === -1, 'mermaid-viewer.js must not use outerHTML');
    assert(!/https?:\/\//i.test(mermaidViewerSrc), 'mermaid-viewer.js must not reference external URLs');
    assert(appJs.indexOf('window.haste_mermaid.enhance(this.markdown, { preview: !!this.preview })') !== -1, 'application.js must pass preview flag to Mermaid viewer');

    // Single fenced mermaid paste must auto-detect as Markdown
    var singleMermaidPaste = '```mermaid\npie showData\n  "Critical" : 6\n  "High" : 32\n```\n';
    assert.strictEqual(markdown.detect(singleMermaidPaste).isMarkdown, true, 'Single fenced mermaid block must detect as Markdown');

    // Hostile mermaid block rendered by markdown.js must stay 100% pure Token-to-DOM with md-mermaid-block class
    var hostileMermaidMd = [
      '```mermaid',
      'graph TD',
      '  A["<script>window.__xss=1</script>"] --> B["<img src=x onerror=alert(1)>"]',
      '  click A "javascript:alert(1)"',
      '```',
      '',
      '```javascript',
      'console.log("not mermaid");',
      '```'
    ].join('\n');
    var mRoot = new MockNode(1, 'DIV');
    domMarkdown.render(hostileMermaidMd, mRoot);
    var forbiddenMermaidTags = { SCRIPT: true, SVG: true, STYLE: true, IFRAME: true, OBJECT: true, EMBED: true, IMG: true };
    var mermaidWrappers = [];
    var nonMermaidWrappers = [];
    (function walkMermaid(n) {
      assert(!forbiddenMermaidTags[n.tagName], 'Forbidden tag emitted by markdown.js: ' + n.tagName);
      if (n.className && n.className.indexOf('md-code-wrapper') !== -1) {
        if (n.className.indexOf('md-mermaid-block') !== -1) {
          mermaidWrappers.push(n);
        } else {
          nonMermaidWrappers.push(n);
        }
      }
      n.childNodes.forEach(walkMermaid);
    })(mRoot);
    assert.strictEqual(mermaidWrappers.length, 1, 'Expected exactly 1 md-mermaid-block wrapper');
    assert.strictEqual(nonMermaidWrappers.length, 1, 'Non-mermaid code block must not get md-mermaid-block class');

    // Directive stripping & prototype pollution resistance
    var hostileDirective = '%%{init: {"securityLevel": "loose", "__proto__": {"polluted": true}, "flowchart": {"htmlLabels": true}}}%%\ngraph TD\nA-->B';
    var strippedSrc = mermaidViewer.sanitizeMermaidSource(hostileDirective);
    assert(strippedSrc.indexOf('%%{') === -1, 'Directive block must be stripped');
    assert(strippedSrc.indexOf('securityLevel') === -1, 'Directive contents must be stripped');
    assert(strippedSrc.indexOf('graph TD') !== -1, 'Diagram body must remain intact');
    assert.strictEqual(({}).polluted, undefined, 'Object.prototype must not be polluted');

    // Guardrail bounds (interactive + tighter preview-mode bounds)
    assert.strictEqual(mermaidViewer.checkGuardrails('graph TD\nA-->B', 0).allowed, true);
    assert.strictEqual(mermaidViewer.checkGuardrails('graph TD\nA-->B', 10).allowed, false, '11th diagram must hit MAX_DIAGRAMS');
    assert.strictEqual(mermaidViewer.checkGuardrails('A'.repeat(16001), 0).allowed, false, '>16000 chars must be rejected');
    assert.strictEqual(mermaidViewer.checkGuardrails(new Array(305).join('A-->B\n'), 0).allowed, false, '>300 lines must be rejected');
    assert.strictEqual(mermaidViewer.checkGuardrails('graph TD\nA-->B', 1, { preview: true }).allowed, true);
    assert.strictEqual(mermaidViewer.checkGuardrails('graph TD\nA-->B', 2, { preview: true }).allowed, false, '3rd diagram must hit PREVIEW_MAX_DIAGRAMS');
    assert.strictEqual(mermaidViewer.checkGuardrails('A'.repeat(4001), 0, { preview: true }).allowed, false, '>4000 chars must be rejected in preview mode');
    assert.strictEqual(mermaidViewer.checkGuardrails(new Array(85).join('A-->B\n'), 0, { preview: true }).allowed, false, '>80 lines must be rejected in preview mode');

    // CSS sanitizer
    var hostileCss = '@import url("https://evil.example/x.css"); .a{fill:url(https://evil.example/b.png);marker-end:url(#arrow);width:expression(alert(1));}';
    var safeCss = mermaidViewer.sanitizeCssText(hostileCss);
    assert(safeCss.indexOf('@import') === -1, '@import must be stripped');
    assert(safeCss.indexOf('evil.example') === -1, 'External url() must be stripped');
    assert(safeCss.indexOf('expression(') === -1, 'expression() must be stripped');
    assert(safeCss.indexOf('url(#arrow)') !== -1, 'Internal #arrow marker ref must be preserved');

    // SVG element allowlist sanitizer (mock SVG DOM tree)
    function MockSvgNode(tag, attrs) {
      this.nodeType = 1;
      this.tagName = tag;
      this.localName = tag;
      this.attributes = [];
      this._attrMap = {};
      this.childNodes = [];
      this.textContent = '';
      var self = this;
      if (attrs) {
        Object.keys(attrs).forEach(function(k) {
          self.setAttribute(k, attrs[k]);
        });
      }
    }
    MockSvgNode.prototype.setAttribute = function(k, v) {
      this._attrMap[k] = String(v);
      this._syncAttrs();
    };
    MockSvgNode.prototype.removeAttribute = function(k) {
      delete this._attrMap[k];
      this._syncAttrs();
    };
    MockSvgNode.prototype._syncAttrs = function() {
      var self = this;
      this.attributes = Object.keys(this._attrMap).map(function(k) {
        return { name: k, value: self._attrMap[k] };
      });
    };
    MockSvgNode.prototype.appendChild = function(c) { this.childNodes.push(c); return c; };
    MockSvgNode.prototype.removeChild = function(c) {
      var idx = this.childNodes.indexOf(c);
      if (idx !== -1) this.childNodes.splice(idx, 1);
    };

    var svgRoot = new MockSvgNode('svg', { viewBox: '0 0 100 100', onload: 'alert(1)' });
    svgRoot.appendChild(new MockSvgNode('script', {}));
    svgRoot.appendChild(new MockSvgNode('foreignObject', {}));
    svgRoot.appendChild(new MockSvgNode('a', { href: 'javascript:alert(1)' }));
    svgRoot.appendChild(new MockSvgNode('image', { href: 'https://evil.example/x.png' }));
    svgRoot.appendChild(new MockSvgNode('use', { 'xlink:href': 'https://evil.example/x.svg#a' }));
    svgRoot.appendChild(new MockSvgNode('animate', { onbegin: 'alert(1)' }));
    var safeStyleNode = new MockSvgNode('style', {});
    safeStyleNode.textContent = '@import "https://evil.example/a.css"; #mmd .node{fill:#111;}';
    svgRoot.appendChild(safeStyleNode);
    var safePath = new MockSvgNode('path', { d: 'M0 0 L10 10', onclick: 'alert(2)', 'xlink:href': 'javascript:alert(3)', style: 'fill:url(https://evil.example/p)' });
    svgRoot.appendChild(safePath);

    assert.strictEqual(mermaidViewer.sanitizeSvgElement(svgRoot), true);
    assert.strictEqual(svgRoot._attrMap.onload, undefined, 'onload must be stripped from <svg>');
    var remainingTags = svgRoot.childNodes.map(function(c) { return c.tagName; });
    assert.deepStrictEqual(remainingTags, ['style', 'path'], 'Only allowlisted <style> and <path> should survive');
    assert.strictEqual(safePath._attrMap.onclick, undefined, 'onclick must be stripped');
    assert.strictEqual(safePath._attrMap['xlink:href'], undefined, 'javascript: xlink:href must be stripped');
    assert(safePath._attrMap.style.indexOf('evil.example') === -1, 'External url() in style attr must be stripped');
    assert(safeStyleNode.textContent.indexOf('@import') === -1, '@import in <style> must be stripped');
    assert(safeStyleNode.textContent.indexOf('#111') !== -1, 'Safe CSS rule must survive');

    console.log('All Markdown, security, base_url, tar_gz, llms_skill, key_generator, image_generator, frontend, and Mermaid tests PASSED!');
  });
}).catch(function(err) {
  console.error(err);
  process.exit(1);
});
