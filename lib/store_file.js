'use strict';

var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

var winston = require('winston');

// File-backed document store keyed by md5(key) to remain compatible with existing volumes.
var FileDocumentStore = function(options) {
  if (typeof options === 'string') {
    this.basePath = options || './data';
    this.expire = undefined;
  } else {
    var opts = options || {};
    this.basePath = opts.path || './data';
    this.expire = opts.expire;
  }
};

// Preserve md5(key) filename hashing so existing production pastes stay readable.
FileDocumentStore.md5 = function(str) {
  var md5sum = crypto.createHash('md5');
  md5sum.update(str);
  return md5sum.digest('hex');
};

FileDocumentStore.prototype.filePathForKey = function(key) {
  return path.join(this.basePath, FileDocumentStore.md5(key));
};

// Atomically save data in a file using a unique temp file on the same filesystem.
FileDocumentStore.prototype.set = function(key, data, callback, skipExpire) {
  var _this = this;
  try {
    fs.mkdir(this.basePath, { recursive: true, mode: 0o700 }, function(mkdirErr) {
      if (mkdirErr) {
        winston.error('Failed to create data directory: ' + mkdirErr.message);
        callback(false);
        return;
      }
      var hash = FileDocumentStore.md5(key);
      var finalPath = path.join(_this.basePath, hash);
      var tmpName = '.' + hash + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      var tmpPath = path.join(_this.basePath, tmpName);

      fs.writeFile(tmpPath, data, 'utf8', function(writeErr) {
        if (writeErr) {
          fs.unlink(tmpPath, function() {});
          winston.error('Failed to write temp paste file: ' + writeErr.message);
          callback(false);
          return;
        }
        fs.rename(tmpPath, finalPath, function(renameErr) {
          if (renameErr) {
            fs.unlink(tmpPath, function() {});
            winston.error('Failed to commit paste file: ' + renameErr.message);
            callback(false);
            return;
          }
          if (_this.expire && !skipExpire) {
            winston.warn('File store can not set expirations on keys!');
          }
          callback(true);
        });
      });
    });
  } catch (err) {
    winston.error('Unexpected error storing paste: ' + err.message);
    callback(false);
  }
};

// Fast existence check without loading large paste payloads into memory.
FileDocumentStore.prototype.exists = function(key, callback) {
  var fn = this.filePathForKey(key);
  fs.access(fn, fs.constants.F_OK, function(err) {
    callback(!err);
  });
};

// Get data from a file from key.
FileDocumentStore.prototype.get = function(key, callback, skipExpire) {
  var _this = this;
  var fn = this.filePathForKey(key);
  fs.readFile(fn, 'utf8', function(err, data) {
    if (err) {
      callback(false);
    } else {
      if (_this.expire && !skipExpire) {
        winston.warn('File store can not set expirations on keys!');
      }
      callback(data);
    }
  });
};

module.exports = FileDocumentStore;
