'use strict';

var winston = require('winston');

var KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
var PREVIEW_MAX_LINES = 80;
var PREVIEW_MAX_CHARS = 8192;
var DETECT_SAMPLE_CHARS = 32768;
var MAX_KEY_RETRIES = 16;

var DocumentHandler = function(options) {
  var opts = options || {};
  this.keyLength = opts.keyLength || DocumentHandler.defaultKeyLength;
  this.maxLength = opts.maxLength;
  this.store = opts.store;
  this.keyGenerator = opts.keyGenerator;
  this.imageGenerator = opts.imageGenerator || null;
  this.markdown = opts.markdown || null;
};

DocumentHandler.defaultKeyLength = 10;
DocumentHandler.KEY_RE = KEY_RE;

function sendJson(response, statusCode, payload, extraHeaders, onFinish) {
  if (response.headersSent || response.writableEnded) {
    return;
  }
  var headers = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff'
  };
  if (extraHeaders) {
    var keys = Object.keys(extraHeaders);
    for (var i = 0; i < keys.length; i++) {
      headers[keys[i]] = extraHeaders[keys[i]];
    }
  }
  response.writeHead(statusCode, headers);
  if (onFinish) {
    response.end(JSON.stringify(payload), onFinish);
  } else {
    response.end(JSON.stringify(payload));
  }
}

function truncateForPreview(text) {
  var raw = String(text || '');
  var lines = raw.split(/\r?\n/);
  var sliced = lines.length > PREVIEW_MAX_LINES ? lines.slice(0, PREVIEW_MAX_LINES).join('\n') : raw;
  if (sliced.length > PREVIEW_MAX_CHARS) {
    sliced = sliced.substring(0, PREVIEW_MAX_CHARS);
  }
  return sliced;
}

// Handle retrieving a document (supports ?preview=1 bounded preview payload)
DocumentHandler.prototype.handleGet = function(key, response, skipExpire, isPreview) {
  var _this = this;
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    sendJson(response, 404, { message: 'Paste not found.' });
    return;
  }
  this.store.get(key, function(ret) {
    if (ret) {
      winston.verbose('Open paste: ' + key);
      if (isPreview) {
        var sampleSlice = ret.length > DETECT_SAMPLE_CHARS ? ret.substring(0, DETECT_SAMPLE_CHARS) : ret;
        var isMarkdown = false;
        if (_this.markdown && typeof _this.markdown.detect === 'function') {
          isMarkdown = !!_this.markdown.detect(sampleSlice).isMarkdown;
        }
        sendJson(
          response,
          200,
          {
            data: truncateForPreview(ret),
            key: key,
            isMarkdown: isMarkdown,
            truncated: true
          },
          { 'cache-control': 'no-store' }
        );
      } else {
        sendJson(response, 200, { data: ret, key: key });
      }
    } else {
      winston.verbose('Paste not found: ' + key);
      sendJson(response, 404, { message: 'Paste not found.' });
    }
  }, skipExpire);
};

// Handle retrieving the raw version of a document
DocumentHandler.prototype.handleRawGet = function(key, response, skipExpire) {
  if (typeof key !== 'string' || !KEY_RE.test(key)) {
    sendJson(response, 404, { message: 'Paste not found.' });
    return;
  }
  this.store.get(key, function(ret) {
    if (ret) {
      winston.verbose('Open raw paste: ' + key);
      if (!response.headersSent && !response.writableEnded) {
        response.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'x-content-type-options': 'nosniff'
        });
        response.end(ret);
      }
    } else {
      winston.verbose('Paste not found: ' + key);
      sendJson(response, 404, { message: 'Paste not found.' });
    }
  }, skipExpire);
};

// Handle adding a new Document
DocumentHandler.prototype.handlePost = function(request, response) {
  var _this = this;
  var chunks = [];
  var totalBytes = 0;
  var cancelled = false;

  var abortTooLarge = function() {
    if (cancelled) {
      return;
    }
    cancelled = true;
    chunks = [];
    if (typeof request.pause === 'function') {
      request.pause();
    }
    winston.warn('Paste exceeds maximum length', { maxLength: _this.maxLength });
    sendJson(
      response,
      413,
      { message: 'Paste exceeds maximum length.' },
      { connection: 'close' },
      function() {
        request.destroy();
      }
    );
  };

  var contentLengthHeader = request.headers && request.headers['content-length'];
  if (this.maxLength && contentLengthHeader !== undefined) {
    var declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > this.maxLength) {
      abortTooLarge();
      return;
    }
  }

  request.on('data', function(data) {
    if (cancelled) {
      return;
    }
    var buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    totalBytes += buf.length;
    if (_this.maxLength && totalBytes > _this.maxLength) {
      abortTooLarge();
      return;
    }
    chunks.push(buf);
  });

  request.on('end', function() {
    if (cancelled || response.headersSent || response.writableEnded) {
      return;
    }
    if (totalBytes === 0) {
      sendJson(response, 400, { message: 'Paste cannot be empty.' });
      return;
    }
    var body = Buffer.concat(chunks, totalBytes).toString('utf8');
    chunks = [];
    if (_this.maxLength && body.length > _this.maxLength) {
      abortTooLarge();
      return;
    }

    _this.chooseKey(function(err, key) {
      if (err || !key) {
        winston.error('Failed to allocate unique paste key');
        sendJson(response, 500, { message: 'Error generating paste key.' });
        return;
      }
      _this.store.set(key, body, function(res) {
        if (response.headersSent || response.writableEnded) {
          return;
        }
        if (res) {
          winston.verbose('New paste: ' + key);
          if (_this.imageGenerator && typeof _this.imageGenerator.enqueue === 'function') {
            _this.imageGenerator.enqueue(key);
          }
          sendJson(response, 200, { key: key });
        } else {
          winston.warn('Error adding new paste');
          sendJson(response, 500, { message: 'Error adding new paste' });
        }
      });
    }, 0);
  });

  request.on('error', function(error) {
    cancelled = true;
    chunks = [];
    winston.error('Connection error: ' + error.message);
    sendJson(response, 500, { message: 'Connection error.' });
  });
};

// Keep choosing keys until one isn't taken (bounded to avoid runaway recursion)
DocumentHandler.prototype.chooseKey = function(callback, attempt) {
  var tries = attempt || 0;
  if (tries >= MAX_KEY_RETRIES) {
    callback(new Error('Key generation retries exhausted'), null);
    return;
  }
  var key = this.acceptableKey();
  var _this = this;
  var check = function(taken) {
    if (taken) {
      _this.chooseKey(callback, tries + 1);
    } else {
      callback(null, key);
    }
  };
  if (typeof this.store.exists === 'function') {
    this.store.exists(key, check);
  } else {
    this.store.get(key, function(ret) {
      check(!!ret);
    });
  }
};

DocumentHandler.prototype.acceptableKey = function() {
  return this.keyGenerator.createKey(this.keyLength);
};

module.exports = DocumentHandler;
