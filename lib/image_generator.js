'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var childProcess = require('child_process');

var KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
var PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
var DEFAULT_MAX_VALID_BYTES = 1572864; // 1.5 MiB

function isValidKey(key) {
  return typeof key === 'string' && KEY_RE.test(key);
}

function killProcessGroup(child) {
  if (!child || !child.pid) {
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch (err) {
    try {
      child.kill('SIGKILL');
    } catch (ignored) {}
  }
}

function isValidImageFile(filePath, maxValidBytes) {
  var limit = maxValidBytes || DEFAULT_MAX_VALID_BYTES;
  return new Promise(function(resolve) {
    fs.lstat(filePath, function(statErr, stat) {
      if (statErr || !stat.isFile() || stat.size < PNG_MAGIC.length || stat.size > limit) {
        resolve(false);
        return;
      }
      fs.open(filePath, 'r', function(openErr, fd) {
        if (openErr) {
          resolve(false);
          return;
        }
        var header = Buffer.alloc(PNG_MAGIC.length);
        fs.read(fd, header, 0, PNG_MAGIC.length, 0, function(readErr, bytesRead) {
          fs.close(fd, function() {});
          if (readErr || bytesRead !== PNG_MAGIC.length) {
            resolve(false);
            return;
          }
          resolve(header.equals(PNG_MAGIC));
        });
      });
    });
  });
}

function safeUnlink(filePath) {
  return new Promise(function(resolve) {
    fs.unlink(filePath, function() {
      resolve();
    });
  });
}

function safeRmDir(dirPath) {
  return new Promise(function(resolve) {
    fs.rm(dirPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }, function() {
      resolve();
    });
  });
}

function ImageGenerator(options) {
  var opts = options || {};
  var parsedPort = Number(opts.port);
  this.port = (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) ? parsedPort : 7777;
  this.imagesDir = path.resolve(opts.imagesDir || path.join(__dirname, '..', 'static', 'images'));
  this.tmpDir = path.join(this.imagesDir, '.tmp');
  this.enabled = opts.enabled !== undefined
    ? !!opts.enabled
    : (process.env.DISABLE_IMAGE_GEN !== '1' && process.env.DISABLE_IMAGE_GEN !== 'true');
  this.logger = opts.logger || console;
  this.maxConcurrency = Math.max(1, Number(opts.maxConcurrency) || 1);
  this.maxQueueSize = Math.max(1, Number(opts.maxQueueSize) || 32);
  this.captureTimeoutMs = Math.max(1000, Number(opts.captureTimeoutMs) || 15000);
  this.convertTimeoutMs = Math.max(1000, Number(opts.convertTimeoutMs) || 10000);
  this.maxValidBytes = Math.max(1024, Number(opts.maxValidBytes) || DEFAULT_MAX_VALID_BYTES);
  this.chromiumPath = opts.chromiumPath || process.env.CHROMIUM_PATH || '/usr/bin/chromium';
  this.spawnFn = opts.spawnFn || childProcess.spawn;

  this.queue = [];
  this.activeCount = 0;
  this.inFlight = new Map();
  this.activeChildren = new Set();
  this.stopped = false;
  this.prepared = false;
}

ImageGenerator.KEY_RE = KEY_RE;
ImageGenerator.PNG_MAGIC = PNG_MAGIC;
ImageGenerator.isValidKey = isValidKey;
ImageGenerator.isValidImageFile = isValidImageFile;

ImageGenerator.prototype.prepare = function() {
  if (this.prepared) {
    return;
  }
  try {
    fs.mkdirSync(this.imagesDir, { recursive: true });
    fs.mkdirSync(this.tmpDir, { recursive: true, mode: 0o711 });
    try { fs.chmodSync(this.tmpDir, 0o711); } catch (e) {}
    var entries = fs.readdirSync(this.tmpDir);
    for (var i = 0; i < entries.length; i++) {
      var candidate = path.join(this.tmpDir, entries[i]);
      try {
        fs.rmSync(candidate, { recursive: true, force: true });
      } catch (e) {}
    }
    this.prepared = true;
  } catch (err) {
    this.logError('Failed to prepare image staging directory: ' + err.message);
  }
};

ImageGenerator.prototype.logInfo = function(msg) {
  if (this.logger && typeof this.logger.info === 'function') {
    this.logger.info(msg);
  }
};

ImageGenerator.prototype.logWarn = function(msg) {
  if (this.logger && typeof this.logger.warn === 'function') {
    this.logger.warn(msg);
  }
};

ImageGenerator.prototype.logError = function(msg) {
  if (this.logger && typeof this.logger.error === 'function') {
    this.logger.error(msg);
  }
};

ImageGenerator.prototype.resolveImagePath = function(key) {
  if (!isValidKey(key)) {
    return null;
  }
  var resolved = path.resolve(this.imagesDir, key + '.png');
  if (resolved.indexOf(this.imagesDir + path.sep) !== 0) {
    return null;
  }
  return resolved;
};

ImageGenerator.prototype.isValidImageFile = function(filePath) {
  return isValidImageFile(filePath, this.maxValidBytes);
};

ImageGenerator.prototype.enqueue = function(key, priority) {
  var _this = this;
  if (!this.enabled || this.stopped) {
    return Promise.resolve(false);
  }
  if (!isValidKey(key)) {
    this.logWarn('Rejected image generation for invalid key');
    return Promise.resolve(false);
  }
  this.prepare();

  if (this.inFlight.has(key)) {
    if (priority) {
      for (var i = 0; i < this.queue.length; i++) {
        if (this.queue[i].key === key) {
          var item = this.queue.splice(i, 1)[0];
          this.queue.unshift(item);
          break;
        }
      }
    }
    return this.inFlight.get(key);
  }

  if (this.queue.length >= this.maxQueueSize) {
    this.logWarn('Image generation queue full (' + this.maxQueueSize + '), dropping key: ' + key);
    return Promise.resolve(false);
  }

  var resolveJob;
  var promise = new Promise(function(resolve) {
    resolveJob = resolve;
  });
  this.inFlight.set(key, promise);

  var job = { key: key, resolve: resolveJob };
  if (priority) {
    this.queue.unshift(job);
  } else {
    this.queue.push(job);
  }

  setImmediate(function() {
    _this._drain();
  });

  return promise;
};

ImageGenerator.prototype.ensureImage = function(key, options) {
  var opts = options || {};
  var timeoutMs = Math.max(100, Number(opts.timeoutMs) || 6000);
  if (!this.enabled || this.stopped || !isValidKey(key)) {
    return Promise.resolve(false);
  }
  var jobPromise = this.enqueue(key, true);
  return new Promise(function(resolve) {
    var settled = false;
    var timer = setTimeout(function() {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    jobPromise.then(function(ok) {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(!!ok);
      }
    }, function() {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
  });
};

ImageGenerator.prototype._drain = function() {
  var _this = this;
  while (!this.stopped && this.activeCount < this.maxConcurrency && this.queue.length > 0) {
    var job = this.queue.shift();
    this.activeCount += 1;
    this._renderKey(job.key).then(function(ok) {
      _this.activeCount -= 1;
      _this.inFlight.delete(job.key);
      job.resolve(!!ok);
      _this._drain();
    }, function(err) {
      _this.logError('Unexpected image worker error for ' + job.key + ': ' + err.message);
      _this.activeCount -= 1;
      _this.inFlight.delete(job.key);
      job.resolve(false);
      _this._drain();
    });
  }
};

ImageGenerator.prototype._runCommand = function(cmd, args, timeoutMs, spawnOpts) {
  var _this = this;
  return new Promise(function(resolve) {
    var child;
    var stdout = '';
    var stderr = '';
    var finished = false;
    var timedOut = false;

    var done = function(result) {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      if (child) {
        _this.activeChildren.delete(child);
      }
      resolve(result);
    };

    var opts = {
      shell: false,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe']
    };
    if (spawnOpts) {
      if (typeof spawnOpts.uid === 'number') opts.uid = spawnOpts.uid;
      if (typeof spawnOpts.gid === 'number') opts.gid = spawnOpts.gid;
      if (spawnOpts.env) opts.env = spawnOpts.env;
    }

    try {
      child = _this.spawnFn(cmd, args, opts);
    } catch (spawnErr) {
      done({ code: -1, error: spawnErr, stdout: '', stderr: '' });
      return;
    }

    _this.activeChildren.add(child);

    var timer = setTimeout(function() {
      timedOut = true;
      killProcessGroup(child);
      done({
        code: -1,
        timedOut: true,
        error: new Error(cmd + ' timed out after ' + timeoutMs + 'ms'),
        stdout: stdout,
        stderr: stderr
      });
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    if (child.stdout) {
      child.stdout.on('data', function(chunk) {
        if (stdout.length < 4096) {
          stdout += chunk.toString('utf8');
        }
      });
    }
    if (child.stderr) {
      child.stderr.on('data', function(chunk) {
        if (stderr.length < 4096) {
          stderr += chunk.toString('utf8');
        }
      });
    }

    child.on('error', function(err) {
      done({ code: -1, error: err, stdout: stdout, stderr: stderr });
    });

    child.on('close', function(code, signal) {
      killProcessGroup(child);
      done({ code: code, signal: signal, timedOut: timedOut, error: null, stdout: stdout, stderr: stderr });
    });
  });
};

ImageGenerator.prototype._renderKey = function(key) {
  var _this = this;
  var finalPath = this.resolveImagePath(key);
  if (!finalPath) {
    return Promise.resolve(false);
  }
  this.prepare();

  var nonce = crypto.randomBytes(6).toString('hex');
  var renderDir = path.join(this.tmpDir, 'render.' + key + '.' + nonce);
  var profileDir = path.join(renderDir, 'profile');
  var cacheDir = path.join(renderDir, 'cache');
  var rawTmpPath = path.join(renderDir, 'raw.png');
  var outTmpPath = path.join(this.tmpDir, key + '.' + nonce + '.out.png');
  var targetUrl = 'http://127.0.0.1:' + this.port + '/' + encodeURIComponent(key) + '?preview=1';

  var chromiumSpawnOpts = null;
  try {
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 });
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      // Drop privileges to nobody (65534:65534) for headless Chromium child process
      var NOBODY_UID = 65534;
      var NOBODY_GID = 65534;
      fs.chownSync(renderDir, NOBODY_UID, NOBODY_GID);
      fs.chownSync(profileDir, NOBODY_UID, NOBODY_GID);
      fs.chownSync(cacheDir, NOBODY_UID, NOBODY_GID);
      chromiumSpawnOpts = {
        uid: NOBODY_UID,
        gid: NOBODY_GID,
        env: {
          HOME: profileDir,
          PATH: '/usr/bin:/bin',
          XDG_CONFIG_HOME: profileDir,
          XDG_CACHE_HOME: cacheDir
        }
      };
    }
  } catch (dirErr) {
    this.logError('Failed to prepare Chromium render directory for ' + key + ': ' + dirErr.message);
    return safeRmDir(renderDir).then(function() { return false; });
  }

  var captureArgs = [
    '--headless',
    '--disable-gpu',
    '--disable-software-rasterizer',
    '--disable-dev-shm-usage',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--js-flags=--jitless',
    '--proxy-server=http://127.0.0.1:1',
    '--proxy-bypass-list=<-loopback>;127.0.0.1:' + this.port,
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--disable-client-side-phishing-detection',
    '--safebrowsing-disable-auto-update',
    '--disable-sync',
    '--disable-translate',
    '--disable-extensions',
    '--disable-default-apps',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--metrics-recording-only',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    '--hide-scrollbars',
    '--block-new-web-contents',
    '--window-size=800,620',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=5000',
    '--user-data-dir=' + profileDir,
    '--disk-cache-dir=' + cacheDir,
    '--disk-cache-size=1',
    '--screenshot=' + rawTmpPath,
    targetUrl
  ];

  var convertArgs = [
    '-limit', 'memory', '128MiB',
    '-limit', 'map', '256MiB',
    '-limit', 'disk', '256MiB',
    '-limit', 'area', '16MP',
    '-limit', 'width', '4096',
    '-limit', 'height', '4096',
    '-limit', 'time', '15',
    'png:' + rawTmpPath,
    '-crop', '780x600+20+15', '+repage',
    '-background', 'black',
    '-extent', '780x600',
    '-normalize',
    '-size', '800x600',
    '-font', 'AvantGarde-Demi',
    '-pointsize', '170',
    '-tile', 'gradient:blue-red',
    '-annotate', '270x270+777+615', '{',
    '-annotate', '270x270+786+556', 'CODE',
    '-annotate', '270x270+777+72', '}',
    'png:' + outTmpPath
  ];

  this.logInfo('Generating preview image for paste: ' + key);

  return this._runCommand(this.chromiumPath, captureArgs, this.captureTimeoutMs, chromiumSpawnOpts)
    .then(function(captureRes) {
      if (captureRes.error || captureRes.code !== 0) {
        _this.logError(
          'chromium failed for ' + key + ' (code=' + captureRes.code + '): ' +
          (captureRes.error ? captureRes.error.message : captureRes.stderr.trim())
        );
        return false;
      }
      return new Promise(function(resolve) {
        fs.stat(rawTmpPath, function(statErr, st) {
          resolve(!statErr && st.isFile() && st.size > 0);
        });
      }).then(function(rawOk) {
        if (!rawOk) {
          _this.logError('chromium produced empty or missing output for ' + key);
          return false;
        }
        return _this._runCommand('convert', convertArgs, _this.convertTimeoutMs).then(function(convertRes) {
          if (convertRes.error || convertRes.code !== 0) {
            _this.logError(
              'ImageMagick convert failed for ' + key + ' (code=' + convertRes.code + '): ' +
              (convertRes.error ? convertRes.error.message : convertRes.stderr.trim())
            );
            return false;
          }
          return _this.isValidImageFile(outTmpPath).then(function(validOut) {
            if (!validOut) {
              _this.logError('Generated PNG failed validation for ' + key);
              return false;
            }
            return new Promise(function(resolve) {
              fs.rename(outTmpPath, finalPath, function(renameErr) {
                if (renameErr) {
                  _this.logError('Failed to atomically move preview PNG for ' + key + ': ' + renameErr.message);
                  resolve(false);
                } else {
                  _this.logInfo('Generated preview image: ' + key + '.png');
                  resolve(true);
                }
              });
            });
          });
        });
      });
    })
    .then(function(ok) {
      return Promise.all([safeRmDir(renderDir), safeUnlink(outTmpPath)]).then(function() {
        return ok;
      });
    }, function(err) {
      _this.logError('Image render exception for ' + key + ': ' + err.message);
      return Promise.all([safeRmDir(renderDir), safeUnlink(outTmpPath)]).then(function() {
        return false;
      });
    });
};

ImageGenerator.prototype.shutdown = function() {
  this.stopped = true;
  while (this.queue.length > 0) {
    var job = this.queue.shift();
    this.inFlight.delete(job.key);
    job.resolve(false);
  }
  this.activeChildren.forEach(function(child) {
    killProcessGroup(child);
  });
  this.activeChildren.clear();
};

module.exports = ImageGenerator;
