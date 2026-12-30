'use strict';

var ImageGenerator = require('./image_generator.js');

var defaultGenerator = new ImageGenerator();

// Compatibility wrapper around the hardened, queued ImageGenerator.
function makePicture(file, key, generator) {
  var targetKey = key || file;
  var gen = generator || defaultGenerator;
  return gen.enqueue(targetKey);
}

makePicture.ImageGenerator = ImageGenerator;
makePicture.defaultGenerator = defaultGenerator;

module.exports = makePicture;
