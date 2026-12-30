'use strict';

var zlib = require('zlib');

var BLOCK_SIZE = 512;

function writeOctal(buf, offset, length, value) {
  var oct = Math.max(0, Math.floor(value)).toString(8);
  var width = length - 1;
  while (oct.length < width) {
    oct = '0' + oct;
  }
  if (oct.length > width) {
    throw new RangeError('Value exceeds tar octal field width: ' + value);
  }
  buf.write(oct, offset, width, 'ascii');
  buf[offset + width] = 0;
}

function createUstarHeader(name, mode, size, typeflag) {
  var header = Buffer.alloc(BLOCK_SIZE, 0);
  var nameBytes = Buffer.byteLength(name, 'utf8');
  if (nameBytes > 100) {
    throw new RangeError('Tar entry name exceeds 100 bytes: ' + name);
  }
  header.write(name, 0, nameBytes, 'utf8');
  writeOctal(header, 100, 8, mode);
  writeOctal(header, 108, 8, 0); // uid
  writeOctal(header, 116, 8, 0); // gid
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0); // deterministic mtime = 0
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeflag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  writeOctal(header, 329, 8, 0); // devmajor
  writeOctal(header, 337, 8, 0); // devminor

  var checksum = 0;
  for (var i = 0; i < BLOCK_SIZE; i++) {
    checksum += header[i];
  }
  var checksumOct = checksum.toString(8);
  while (checksumOct.length < 6) {
    checksumOct = '0' + checksumOct;
  }
  header.write(checksumOct, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

function buildSkillTarGz(skillMarkdownContent) {
  if (typeof skillMarkdownContent !== 'string') {
    throw new TypeError('skillMarkdownContent must be a string');
  }
  var contentBuf = Buffer.from(skillMarkdownContent, 'utf8');
  var padLen = (BLOCK_SIZE - (contentBuf.length % BLOCK_SIZE)) % BLOCK_SIZE;
  var padBuf = padLen > 0 ? Buffer.alloc(padLen, 0) : Buffer.alloc(0);

  var dirHeader = createUstarHeader('pastebin/', 0o755, 0, '5');
  var fileHeader = createUstarHeader('pastebin/SKILL.md', 0o644, contentBuf.length, '0');
  var eofBlocks = Buffer.alloc(BLOCK_SIZE * 2, 0);

  var tarBuf = Buffer.concat([dirHeader, fileHeader, contentBuf, padBuf, eofBlocks]);
  return zlib.gzipSync(tarBuf, { level: 9 });
}

module.exports = {
  buildSkillTarGz: buildSkillTarGz
};
