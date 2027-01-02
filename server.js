'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');

var winston = require('winston');
var connect = require('connect');
var connectRoute = require('connect-route');
var serveStatic = require('serve-static');

var DocumentHandler = require('./lib/document_handler.js');
var Store = require('./lib/store_file.js');
var RandomKeyGenerator = require('./lib/key_generator.js');
var ImageGenerator = require('./lib/image_generator.js');
var baseUrlUtil = require('./lib/base_url.js');
var llmsSkill = require('./lib/llms_skill.js');
var markdown = require('./static/markdown.js');

// Load configuration and apply environment overrides
var config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8'));
config.port = Number(process.env.PORT) || config.port || 8080;
config.host = process.env.HOST || config.host || 'localhost';

var staticDir = path.join(__dirname, 'static');
var imagesDir = process.env.IMAGES_DIR ? path.resolve(process.env.IMAGES_DIR) : path.join(staticDir, 'images');
var fallbackImagePath = path.join(staticDir, 'codeicon.png');

// Set up the logger
winston.configure({
  transports: [
    new winston.transports.Console({
      level: 'verbose',
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      )
    })
  ]
});
winston.info("Welcome to Adam Outler's Pastebin!");

// Build the file store (md5-hashed filenames for compatibility with existing volumes)
var preferredStore = new Store(config.dataPath);
winston.info('Path to data: ' + config.dataPath);

// Compress static assets using CleanCSS v5 and UglifyJS v3
if (config.compressStaticAssets) {
  var CleanCSS = require('clean-css');
  var UglifyJS = require('uglify-js');
  var list = fs.readdirSync(staticDir);
  var i, item, dest, sourceCode;

  for (i = 0; i < list.length; i++) {
    item = list[i];
    if (item.slice(-4) === '.css' && item.slice(-8) !== '.min.css') {
      dest = item.slice(0, -4) + '.min.css';
      sourceCode = fs.readFileSync(path.join(staticDir, item), 'utf8');
      var cssResult = new CleanCSS().minify(sourceCode);
      if (cssResult.errors && cssResult.errors.length > 0) {
        throw new Error('CSS minification failed for ' + item + ': ' + cssResult.errors.join('; '));
      }
      fs.writeFileSync(path.join(staticDir, dest), cssResult.styles, 'utf8');
      winston.info('Compressed: ' + item + ' ==> ' + dest);
    }
  }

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

  for (i = 0; i < list.length; i++) {
    item = list[i];
    if (item.slice(-3) === '.js' && item.slice(-7) !== '.min.js') {
      dest = item.slice(0, -3) + '.min.js';
      sourceCode = fs.readFileSync(path.join(staticDir, item), 'utf8');
      var jsResult = UglifyJS.minify(sourceCode, UGLIFY_ES5_OPTIONS);
      if (jsResult.error) {
        throw new Error('JS minification failed for ' + item + ': ' + jsResult.error.message);
      }
      fs.writeFileSync(path.join(staticDir, dest), jsResult.code, 'utf8');
      winston.info('Compressed: ' + item + ' ==> ' + dest);
    }
  }
}

// Cache index.html template once at startup
var indexHtmlTemplate = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8');

// Set up queued, atomic preview image generator
var imageGenerator = new ImageGenerator({
  port: config.port,
  imagesDir: imagesDir,
  logger: winston
});
imageGenerator.prepare();

// Key generator and document handler
var keyGenerator = new RandomKeyGenerator();
var documentHandler = new DocumentHandler({
  store: preferredStore,
  maxLength: config.maxLength,
  keyLength: config.keyLength,
  keyGenerator: keyGenerator,
  imageGenerator: imageGenerator,
  markdown: markdown
});

var app = connect();

var escapeHtmlAttr = function(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

var parsePathname = function(rawUrl) {
  var raw = String(rawUrl || '/');
  var cut = raw.search(/[?#]/);
  var pathOnly = cut === -1 ? raw : raw.slice(0, cut);
  try {
    pathOnly = decodeURIComponent(pathOnly);
  } catch (err) {
    return null;
  }
  return pathOnly.replace(/^\/+/, '/');
};

var hasStaticDoc = function(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(config.documents, id);
};

var parsePreviewFlag = function(rawUrl) {
  try {
    return new URL(rawUrl || '/', 'http://localhost').searchParams.get('preview') === '1';
  } catch (err) {
    return false;
  }
};

// Security headers middleware (strict script-src 'self', zero external CDNs)
app.use(function(request, response, next) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
  );
  next();
});

// Convert HEAD requests to GET so routes match, preserving request.isHead
app.use(function(request, response, next) {
  if (request.method === 'HEAD') {
    request.method = 'GET';
    request.isHead = true;
  }
  next();
});

// Hardened /images/:id.png middleware (prevents traversal, query/encoding/double-slash bypass, and fallback cache poisoning)
app.use(function(request, response, next) {
  var pathname = parsePathname(request.url);
  if (pathname === null) {
    response.writeHead(400, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Bad request');
    }
    response.end();
    return;
  }
  if (pathname !== '/images' && pathname.indexOf('/images/') !== 0) {
    next();
    return;
  }

  if (request.method !== 'GET') {
    response.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Allow': 'GET, HEAD',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Method not allowed');
    }
    response.end();
    return;
  }

  var match = /^\/images\/([A-Za-z0-9_-]{1,64})\.png$/.exec(pathname);
  if (!match) {
    response.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Not found');
    }
    response.end();
    return;
  }

  var key = match[1];
  var finalPath = imageGenerator.resolveImagePath(key);
  if (!finalPath) {
    response.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Not found');
    }
    response.end();
    return;
  }

  var sendImageFile = function(filePath, extraHeaders) {
    fs.lstat(filePath, function(statErr, stat) {
      if (statErr || !stat.isFile()) {
        response.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        if (!request.isHead) {
          response.write('Not found');
        }
        response.end();
        return;
      }
      var headers = {
        'Content-Type': 'image/png',
        'Content-Length': stat.size
      };
      if (extraHeaders) {
        var keys = Object.keys(extraHeaders);
        for (var i = 0; i < keys.length; i++) {
          headers[keys[i]] = extraHeaders[keys[i]];
        }
      }
      response.writeHead(200, headers);
      if (request.isHead) {
        response.end();
      } else {
        var stream = fs.createReadStream(filePath);
        stream.on('error', function() {
          response.destroy();
        });
        stream.pipe(response);
      }
    });
  };

  var serveFallback = function() {
    sendImageFile(fallbackImagePath, {
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0',
      'X-Image-Fallback': '1'
    });
  };

  imageGenerator.isValidImageFile(finalPath).then(function(valid) {
    if (valid) {
      sendImageFile(finalPath, {
        'Cache-Control': 'public, max-age=86400'
      });
      return;
    }

    preferredStore.exists(key, function(exists) {
      if (!exists || !imageGenerator.enabled) {
        serveFallback();
        return;
      }
      imageGenerator.ensureImage(key, { timeoutMs: 6000 }).then(function() {
        imageGenerator.isValidImageFile(finalPath).then(function(nowValid) {
          if (nowValid) {
            sendImageFile(finalPath, {
              'Cache-Control': 'public, max-age=86400'
            });
          } else {
            serveFallback();
          }
        });
      });
    });
  });
});

// Dynamic agent docs, skill downloads, and document API routes
app.use(connectRoute(function(router) {
  router.get('/llms.txt', function(request, response) {
    llmsSkill.handleLlmsTxt(request, response, config);
  });
  router.get('/llms-full.txt', function(request, response) {
    llmsSkill.handleLlmsFullTxt(request, response, config);
  });
  router.get('/skill.md', function(request, response) {
    llmsSkill.handleSkillMd(request, response, config);
  });
  router.get('/SKILL.md', function(request, response) {
    llmsSkill.handleSkillMd(request, response, config);
  });
  router.get('/skill/SKILL.md', function(request, response) {
    llmsSkill.handleSkillMd(request, response, config);
  });
  router.get('/skill.tar.gz', function(request, response) {
    llmsSkill.handleSkillTarGz(request, response, config);
  });
  router.get('/skill/pastebin.tar.gz', function(request, response) {
    llmsSkill.handleSkillTarGz(request, response, config);
  });
  router.get('/skill.sha256', function(request, response) {
    llmsSkill.handleSkillSha256(request, response, config);
  });
  router.get('/skill/SHA256SUMS', function(request, response) {
    llmsSkill.handleSkillSha256(request, response, config);
  });

  // get raw documents
  router.get('/raw/:id', function(request, response) {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return documentHandler.handleRawGet(request.params.id, response, hasStaticDoc(request.params.id));
  });
  // add documents
  router.post('/documents', function(request, response) {
    return documentHandler.handlePost(request, response);
  });
  // get documents
  router.get('/documents/:id', function(request, response) {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    var skipExpire = hasStaticDoc(request.params.id);
    var isPreview = parsePreviewFlag(request.url);
    return documentHandler.handleGet(request.params.id, response, skipExpire, isPreview);
  });
  // Hardened oEmbed 1.0 JSON endpoint (declared title + preview thumbnail only; never exposes body)
  router.get('/oembed.json', function(request, response) {
    var resolved = baseUrlUtil.resolveBaseUrl(request, {
      defaultProto: 'https',
      port: config.port
    });
    var resolvedBase = resolved.baseUrl;
    var parsedReq;
    try {
      parsedReq = new URL(request.url || '/oembed.json', resolvedBase);
    } catch (e) {
      response.writeHead(400, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive'
      });
      if (!request.isHead) response.write(JSON.stringify({ error: 'Invalid request URL' }));
      response.end();
      return;
    }
    var targetUrlStr = parsedReq.searchParams.get('url') || '';
    var targetParsed;
    var expectedHost = '';
    try {
      targetParsed = new URL(targetUrlStr);
      expectedHost = new URL(resolvedBase).host.toLowerCase();
    } catch (e) {
      response.writeHead(400, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive'
      });
      if (!request.isHead) response.write(JSON.stringify({ error: 'Missing or invalid url parameter' }));
      response.end();
      return;
    }
    if ((targetParsed.protocol !== 'http:' && targetParsed.protocol !== 'https:') ||
        targetParsed.host.toLowerCase() !== expectedHost) {
      response.writeHead(400, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive'
      });
      if (!request.isHead) response.write(JSON.stringify({ error: 'URL host does not match this service' }));
      response.end();
      return;
    }
    var keyMatch = /^\/([A-Za-z0-9_-]{1,64})$/.exec(targetParsed.pathname || '');
    if (!keyMatch || !DocumentHandler.KEY_RE.test(keyMatch[1])) {
      response.writeHead(404, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive'
      });
      if (!request.isHead) response.write(JSON.stringify({ error: 'Paste not found' }));
      response.end();
      return;
    }
    var key = keyMatch[1];
    preferredStore.get(key, function(data) {
      if (!data || typeof data !== 'string') {
        response.writeHead(404, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow, noarchive'
        });
        if (!request.isHead) response.write(JSON.stringify({ error: 'Paste not found' }));
        response.end();
        return;
      }
      var meta = extractPasteMetadata(key, data);
      var safeKey = encodeURIComponent(key);
      var payload = JSON.stringify({
        version: '1.0',
        type: 'link',
        title: meta.fullTitle,
        provider_name: 'HackedYour.info',
        provider_url: resolvedBase + '/',
        thumbnail_url: resolvedBase + '/images/' + safeKey + '.png',
        thumbnail_width: 780,
        thumbnail_height: 600
      });
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
        'Vary': 'Host, X-Forwarded-Proto',
        'X-Robots-Tag': 'noindex, nofollow, noarchive'
      });
      if (!request.isHead) response.write(payload);
      response.end();
    });
  });
}));

// Hardened /vendor/mermaid.min.js explicit route (immutable cache, blocks traversal/sibling probes)
var vendorMermaidPath = path.join(staticDir, 'vendor', 'mermaid.min.js');
app.use(function(request, response, next) {
  var pathname = parsePathname(request.url);
  if (pathname === null) {
    response.writeHead(400, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Bad request');
    }
    response.end();
    return;
  }
  if (pathname !== '/vendor' && pathname.indexOf('/vendor/') !== 0) {
    next();
    return;
  }
  if (request.method !== 'GET') {
    response.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Allow': 'GET, HEAD',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Method not allowed');
    }
    response.end();
    return;
  }
  if (pathname !== '/vendor/mermaid.min.js') {
    response.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    if (!request.isHead) {
      response.write('Not found');
    }
    response.end();
    return;
  }
  fs.lstat(vendorMermaidPath, function(statErr, stat) {
    if (statErr || !stat.isFile()) {
      response.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store'
      });
      if (!request.isHead) {
        response.write('Not found');
      }
      response.end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Content-Length': stat.size,
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    if (request.isHead) {
      response.end();
    } else {
      var stream = fs.createReadStream(vendorMermaidPath);
      stream.on('error', function() {
        response.destroy();
      });
      stream.pipe(response);
    }
  });
});

// Static assets (dotfiles ignored, index disabled so / and /index.html render dynamic metadata)
app.use(serveStatic(staticDir, {
  maxAge: config.staticMaxAge,
  dotfiles: 'ignore',
  index: false
}));

// Extract clean declared metadata (title, Markdown-stripped description, format, size) for social unfurls & oEmbed
var formatByteSize = function(byteLen) {
  if (byteLen >= 1024 * 1024) {
    return (byteLen / (1024 * 1024)).toFixed(1) + ' MB';
  }
  if (byteLen >= 1024) {
    return (byteLen / 1024).toFixed(1) + ' KB';
  }
  return byteLen + ' B';
};

var stripHtmlTagsPlain = function(raw) {
  var cur = String(raw || '');
  var prev;
  do {
    prev = cur;
    cur = cur.replace(/<[^>]*>?/g, '');
  } while (cur !== prev);
  return cur.replace(/[<>]/g, '');
};

var stripMarkdownForExcerpt = function(raw) {
  var lines = String(raw || '').split(/\r?\n/);
  var kept = [];
  var inFence = false;
  for (var i = 0; i < lines.length && kept.length < 12; i++) {
    var line = lines[i].replace(/^\s+|\s+$/g, '');
    if (!line) continue;
    if (/^(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Skip horizontal rules and GFM table alignment rows
    if (/^([-*_]\s*){3,}$/.test(line)) continue;
    if (/^\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(line)) continue;
    // Clean heading markers, blockquotes, list bullets, table pipes, inline markdown
    line = stripHtmlTagsPlain(
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s?/, '')
        .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '')
        .replace(/\|/g, ' ')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (line) kept.push(line);
  }
  return kept.join(' ').replace(/\s+/g, ' ').trim();
};

var extractPasteMetadata = function(key, data) {
  var description = 'You can modify and share this. Just press CTRL-D';
  var title = 'HackedYour.info';
  var formatLabel = 'Plain Text';
  var sizeLabel = '0 lines';

  if (data && typeof data === 'string') {
    var byteLen = Buffer.byteLength(data, 'utf8');
    var lineCount = data.split(/\r?\n/).length;
    sizeLabel = lineCount.toLocaleString('en-US') + (lineCount === 1 ? ' line' : ' lines') + ' · ' + formatByteSize(byteLen);

    var sampleSlice = data.length > 32768 ? data.substring(0, 32768) : data;
    var isMd = !!markdown.detect(sampleSlice).isMarkdown;
    formatLabel = isMd ? 'Markdown' : 'Plain Text';

    var fm = markdown.parseFrontMatter(sampleSlice);
    var bodyForMeta = fm.hasFrontMatter ? fm.body : sampleSlice;

    var fmTitle = (fm.hasFrontMatter && Object.prototype.hasOwnProperty.call(fm.meta, 'title') && typeof fm.meta.title === 'string')
      ? stripHtmlTagsPlain(fm.meta.title.replace(/[\u0000-\u001f\u007f]+/g, ' ')).trim()
      : '';

    if (fmTitle) {
      title = fmTitle;
      if (title.length > 70) {
        title = title.substring(0, 67).trim() + '...';
      }
    } else {
      var lines = bodyForMeta.split(/\r?\n/);
      var inFence = false;
      for (var li = 0; li < lines.length; li++) {
        var rawLine = lines[li].replace(/^\s+|\s+$/g, '');
        if (!rawLine) continue;
        if (/^(`{3,}|~{3,})/.test(rawLine)) {
          inFence = !inFence;
          continue;
        }
        if (inFence) continue;
        var headingMatch = rawLine.match(/^#{1,6}\s+(.+)$/);
        if (headingMatch) {
          title = stripHtmlTagsPlain(headingMatch[1]).replace(/[`*_~]/g, '').trim();
          if (title.length > 70) {
            title = title.substring(0, 67).trim() + '...';
          }
          break;
        }
      }
    }

    var fmDesc = '';
    if (fm.hasFrontMatter) {
      var descKeys = ['description', 'summary', 'excerpt'];
      for (var dk = 0; dk < descKeys.length; dk++) {
        var kName = descKeys[dk];
        if (Object.prototype.hasOwnProperty.call(fm.meta, kName) && typeof fm.meta[kName] === 'string' && fm.meta[kName].trim()) {
          fmDesc = stripHtmlTagsPlain(fm.meta[kName].replace(/[\u0000-\u001f\u007f]+/g, ' ')).trim();
          break;
        }
      }
    }

    var text = fmDesc
      ? fmDesc.replace(/(\r\n|\n|\r)/gm, ' ').replace(/\s+/g, ' ').trim()
      : (isMd ? stripMarkdownForExcerpt(bodyForMeta) : stripHtmlTagsPlain(bodyForMeta).replace(/(\r\n|\n|\r)/gm, ' ').replace(/\s+/g, ' ').trim());
    if (text.length > 200) {
      description = text.substring(0, 197).trim() + '...';
    } else if (text) {
      description = text;
    }
  }

  var fullTitle = title !== 'HackedYour.info' ? title + ' - HackedYour.info' : 'HackedYour.info - ' + key;
  return {
    fullTitle: fullTitle,
    description: description,
    formatLabel: formatLabel,
    sizeLabel: sizeLabel
  };
};

// Catch-all route for paste keys with dynamic Open Graph / Twitter metadata
app.use(connectRoute(function(router) {
  var sendRootTemplate = function(request, response, resolvedBase) {
    var defaultUrl = escapeHtmlAttr(resolvedBase + '/');
    var defaultImageUrl = escapeHtmlAttr(resolvedBase + '/codeicon.png');
    var rootHtml = indexHtmlTemplate
      .replace(/content="\{\{TITLE\}\}"/g, function() { return 'content="HackedYour.info"'; })
      .replace(/content="\{\{URL\}\}"/g, function() { return 'content="' + defaultUrl + '"'; })
      .replace(/href="\{\{URL\}\}"/g, function() { return 'href="' + defaultUrl + '"'; })
      .replace(/href="codeicon\.png"/g, function() { return 'href="' + defaultImageUrl + '"'; })
      .replace(/content="codeicon\.png"/g, function() { return 'content="' + defaultImageUrl + '"'; })
      .replace(/^\s*<link rel="alternate" type="application\/json\+oembed"[^\n]*\n/gm, '')
      .replace(/^\s*<meta name="twitter:(?:label|data)[12]"[^\n]*\n/gm, '');

    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      'Vary': 'Host, X-Forwarded-Proto'
    });
    if (!request.isHead) {
      response.write(rootHtml);
    }
    response.end();
  };

  var serveIndexWithMetadata = function(request, response) {
    var key = request.params.id;
    var resolved = baseUrlUtil.resolveBaseUrl(request, {
      defaultProto: 'https',
      port: config.port
    });
    var resolvedBase = resolved.baseUrl;

    if (key && key !== 'favicon.ico' && key !== 'index.html' && DocumentHandler.KEY_RE.test(key)) {
      preferredStore.get(key, function(data) {
        var html = indexHtmlTemplate;
        var meta = extractPasteMetadata(key, data);

        var safeKey = encodeURIComponent(key);
        var absoluteImageUrl = escapeHtmlAttr(resolvedBase + '/images/' + safeKey + '.png');
        var absoluteIconUrl = escapeHtmlAttr(resolvedBase + '/codeicon.png');
        var rawPageUrl = resolvedBase + '/' + safeKey;
        var absolutePageUrl = escapeHtmlAttr(rawPageUrl);
        var oembedUrl = escapeHtmlAttr(resolvedBase + '/oembed.json?url=' + encodeURIComponent(rawPageUrl));
        var safeDescription = escapeHtmlAttr(meta.description);
        var safeTitle = escapeHtmlAttr(meta.fullTitle);
        var safeFormat = escapeHtmlAttr(meta.formatLabel);
        var safeSize = escapeHtmlAttr(meta.sizeLabel);

        html = html.replace(/<title itemprop="name">[^<]*<\/title>/, function() {
          return '<title itemprop="name">' + safeTitle + '</title>';
        });
        html = html.replace(/content="\{\{TITLE\}\}"/g, function() {
          return 'content="' + safeTitle + '"';
        });
        html = html.replace(/title="\{\{TITLE\}\}"/g, function() {
          return 'title="' + safeTitle + '"';
        });
        html = html.replace(/content="\{\{URL\}\}"/g, function() {
          return 'content="' + absolutePageUrl + '"';
        }).replace(/href="\{\{URL\}\}"/g, function() {
          return 'href="' + absolutePageUrl + '"';
        });
        html = html.replace(/href="\{\{OEMBED_URL\}\}"/g, function() {
          return 'href="' + oembedUrl + '"';
        });
        html = html.replace(/href="codeicon\.png"/g, function() {
          return 'href="' + absoluteIconUrl + '"';
        });
        html = html.replace(/content="codeicon\.png"/g, function() {
          return 'content="' + absoluteImageUrl + '"';
        });
        html = html.replace(/content="You can modify and share this\. Just press CTRL-D"/g, function() {
          return 'content="' + safeDescription + '"';
        });
        html = html.replace(/content="\{\{FORMAT\}\}"/g, function() {
          return 'content="' + safeFormat + '"';
        });
        html = html.replace(/content="\{\{SIZE\}\}"/g, function() {
          return 'content="' + safeSize + '"';
        });

        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, max-age=0',
          'Vary': 'Host, X-Forwarded-Proto',
          'X-Robots-Tag': 'noindex, nofollow, noarchive'
        });
        if (!request.isHead) {
          response.write(html);
        }
        response.end();
      });
      return;
    }

    sendRootTemplate(request, response, resolvedBase);
  };

  router.get('/', function(request, response) {
    var resolved = baseUrlUtil.resolveBaseUrl(request, {
      defaultProto: 'https',
      port: config.port
    });
    sendRootTemplate(request, response, resolved.baseUrl);
  });
  router.get('/index.html', function(request, response) {
    var resolved = baseUrlUtil.resolveBaseUrl(request, {
      defaultProto: 'https',
      port: config.port
    });
    sendRootTemplate(request, response, resolved.baseUrl);
  });
  router.get('/:id', serveIndexWithMetadata);
  if (typeof router.head === 'function') {
    router.head('/:id', serveIndexWithMetadata);
  }
}));

var loadStaticDocuments = function(done) {
  var docKeys = Object.keys(config.documents || {});
  var loaded = [];
  if (docKeys.length === 0) {
    done(loaded);
    return;
  }
  var remaining = docKeys.length;
  var finishOne = function() {
    remaining -= 1;
    if (remaining === 0) {
      done(loaded);
    }
  };
  docKeys.forEach(function(docName) {
    var docPath = config.documents[docName];
    var content = fs.readFileSync(path.resolve(__dirname, docPath), 'utf8');
    winston.info('Loading static document: ' + docName + ' ==> ' + docPath);
    if (!content) {
      winston.warn('Failed to load static document: ' + docName + ' ==> ' + docPath);
      finishOne();
      return;
    }
    preferredStore.set(docName, content, function(ok) {
      if (ok) {
        loaded.push(docName);
      } else {
        winston.warn('Failed to persist static document: ' + docName);
      }
      finishOne();
    }, true);
  });
};

var server = http.createServer(app);
loadStaticDocuments(function(loadedDocs) {
  server.listen(config.port, config.host, function() {
    winston.info('Done! Listening on ' + config.host + ':' + config.port);
    if (imageGenerator.enabled) {
      for (var ld = 0; ld < loadedDocs.length; ld++) {
        imageGenerator.enqueue(loadedDocs[ld]);
      }
    }
  });
});

var shutdown = function(signal) {
  winston.info('Received ' + signal + ', shutting down gracefully...');
  imageGenerator.shutdown();
  var forceTimer = setTimeout(function() {
    process.exit(0);
  }, 5000);
  if (typeof forceTimer.unref === 'function') {
    forceTimer.unref();
  }
  server.close(function() {
    process.exit(0);
  });
};

process.on('SIGTERM', function() { shutdown('SIGTERM'); });
process.on('SIGINT', function() { shutdown('SIGINT'); });
