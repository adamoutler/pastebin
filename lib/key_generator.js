'use strict';

var crypto = require('crypto');

var RandomKeyGenerator = function() {
  this.keyspace = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
};

RandomKeyGenerator.prototype.createKey = function(keyLength) {
  var len = Number(keyLength);
  if (!Number.isInteger(len) || len < 1 || len > 64) {
    len = 16;
  }
  var key = '';
  for (var i = 0; i < len; i++) {
    key += this.keyspace.charAt(crypto.randomInt(0, this.keyspace.length));
  }
  return key;
};

module.exports = RandomKeyGenerator;
