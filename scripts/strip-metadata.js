#!/usr/bin/env node

/**
 * Removes metadata from asset files without changing a pixel or a sample: the
 * containers are rewritten, nothing is decoded or compressed again.
 *
 * The rule is an allowlist: only parts that a decoder needs are kept, so a new
 * kind of tag is dropped too. A type without a cleaner throws; it is never
 * passed through.
 *
 * Every upload to R2 goes through `cleanAsset` (scripts/sync-r2-assets.js).
 *
 * Usage:
 *   node scripts/strip-metadata.js --check <file or folder>...   list files that hold metadata (exit 1)
 *   node scripts/strip-metadata.js --write <file or folder>...   clean them in place
 */

const fs = require('node:fs');
const path = require('node:path');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Pixels, color and animation; text, EXIF, time and private chunks are not here
const PNG_KEEP = new Set(
  'IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT bKGD pHYs cICP mDCV cLLI acTL fcTL fdAT'.split(' '),
);
const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);
// smpl and cue carry loop points
const WAV_KEEP = new Set(['fmt ', 'data', 'fact', 'smpl', 'cue ']);

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function cleanPng(input) {
  need(input.subarray(0, 8).equals(PNG_SIGNATURE), 'not a PNG file');
  const parts = [PNG_SIGNATURE];
  let at = 8;
  for (;;) {
    need(at + 12 <= input.length, 'PNG ends before its last chunk');
    const end = at + 12 + input.readUInt32BE(at);
    const type = input.toString('latin1', at + 4, at + 8);
    need(end <= input.length, `PNG chunk ${type} is cut off`);
    if (PNG_KEEP.has(type)) parts.push(input.subarray(at, end));
    else need(type.charCodeAt(0) & 0x20, `unknown critical PNG chunk ${type}`);
    at = end;
    if (type === 'IEND') return Buffer.concat(parts);
  }
}

/** EXIF orientation of a JPEG APP1 segment, 1 when there is none */
function exifOrientation(segment) {
  if (segment.toString('latin1', 4, 10) !== 'Exif\0\0') return 1;
  const tiff = segment.subarray(10);
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = at => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (u16(entry) === 0x0112) return u16(entry + 8);
  }
  return 1;
}

function cleanJpeg(input) {
  need(input.readUInt16BE(0) === 0xffd8, 'not a JPEG file');
  const parts = [input.subarray(0, 2)];
  let at = 2;
  for (;;) {
    need(at + 2 <= input.length && input[at] === 0xff, 'JPEG segment expected');
    const marker = input[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(input.subarray(at, at + 2));
      return Buffer.concat(parts);
    }
    need(at + 4 <= input.length, 'JPEG segment is cut off');
    let end = at + 2 + input.readUInt16BE(at + 2);
    const segment = input.subarray(at, end);
    if (marker === 0xda) {
      // Picture data runs to the next marker that is not a stuffed byte or a restart
      while (end + 1 < input.length && !(input[end] === 0xff && input[end + 1] !== 0 && !(input[end + 1] >= 0xd0 && input[end + 1] <= 0xd7))) end++;
      need(end + 1 < input.length, 'JPEG has no end marker');
      parts.push(input.subarray(at, end));
      at = end;
      continue;
    }
    if (marker === 0xe1) need(exifOrientation(segment) === 1, 'JPEG is turned by its EXIF data: save it upright first');
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const isColor = marker === 0xe0 || marker === 0xee || (marker === 0xe2 && segment.toString('latin1', 4, 15) === 'ICC_PROFILE');
    if (marker !== 0xfe && (!isApp || isColor)) parts.push(segment);
    at = end;
  }
}

/** Keep only the listed chunks of a RIFF file */
function cleanRiff(input, form, keep) {
  need(input.toString('latin1', 0, 4) === 'RIFF' && input.toString('latin1', 8, 12) === form, `not a ${form.trim()} file`);
  const parts = [];
  const limit = Math.min(input.length, 8 + input.readUInt32LE(4));
  let at = 12;
  while (at + 8 <= limit) {
    const type = input.toString('latin1', at, at + 4);
    const size = input.readUInt32LE(at + 4);
    need(at + 8 + size <= input.length, `chunk ${type} is cut off`);
    if (keep.has(type)) {
      const chunk = Buffer.alloc(8 + size + (size % 2));
      input.copy(chunk, 0, at, at + 8 + size);
      // VP8X says whether EXIF (0x08) and XMP (0x04) chunks follow
      if (type === 'VP8X') chunk[8] &= ~0x0c;
      parts.push(chunk);
    }
    at += 8 + size + (size % 2);
  }
  const body = Buffer.concat(parts);
  const head = Buffer.from(input.subarray(0, 12));
  head.writeUInt32LE(4 + body.length, 4);
  return Buffer.concat([head, body]);
}

function cleanMp3(input) {
  let start = 0;
  let end = input.length;
  while (input.toString('latin1', start, start + 3) === 'ID3') {
    const size = (input[start + 6] << 21) | (input[start + 7] << 14) | (input[start + 8] << 7) | input[start + 9];
    start += 10 + size + (input[start + 5] & 0x10 ? 10 : 0);
  }
  // Some writers leave zeros between the tag and the first frame
  while (start < end && input[start] === 0) start++;
  for (;;) {
    if (end - start >= 128 && input.toString('latin1', end - 128, end - 125) === 'TAG') {
      end -= 128;
    } else if (end - start >= 32 && input.toString('latin1', end - 32, end - 24) === 'APETAGEX') {
      const hasHeader = input.readUInt32LE(end - 12) & 0x80000000;
      end -= input.readUInt32LE(end - 20) + (hasHeader ? 32 : 0);
    } else {
      break;
    }
  }
  need(end - start > 4 && input[start] === 0xff && (input[start + 1] & 0xe0) === 0xe0, 'no MP3 frame after the tags');
  return Buffer.from(input.subarray(start, end));
}

function cleanGlb(input) {
  need(input.toString('latin1', 0, 4) === 'glTF', 'not a GLB file');
  const jsonLength = input.readUInt32LE(12);
  const gltf = JSON.parse(input.toString('utf8', 20, 20 + jsonLength));
  const rest = Buffer.from(input.subarray(20 + jsonLength, input.readUInt32LE(8)));
  // `extras` elsewhere can be data the game reads, so only the file's own block is cleaned
  gltf.asset = { version: gltf.asset.version, ...(gltf.asset.minVersion ? { minVersion: gltf.asset.minVersion } : {}) };
  for (const image of gltf.images ?? []) {
    const cleaner = { 'image/png': cleanPng, 'image/jpeg': cleanJpeg, 'image/webp': cleanWebp }[image.mimeType];
    if (image.bufferView === undefined || !cleaner) continue;
    const view = gltf.bufferViews[image.bufferView];
    const from = 8 + (view.byteOffset ?? 0);
    const picture = cleaner(rest.subarray(from, from + view.byteLength));
    // Offsets of everything else stay: the freed bytes become zeros
    rest.fill(0, from, from + view.byteLength);
    picture.copy(rest, from);
    view.byteLength = picture.length;
  }
  const text = Buffer.from(JSON.stringify(gltf), 'utf8');
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const head = Buffer.from(input.subarray(0, 20));
  head.writeUInt32LE(20 + json.length + rest.length, 8);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, json, rest]);
}

function cleanHdr(input) {
  const end = input.indexOf('\n\n');
  need(input.toString('latin1', 0, 2) === '#?' && end > 0, 'not a Radiance HDR file');
  const [first, ...lines] = input.toString('latin1', 0, end).split('\n');
  const kept = lines.filter(line => /^(FORMAT|EXPOSURE|COLORCORR|PRIMARIES|PIXASPECT)=/u.test(line));
  return Buffer.concat([Buffer.from([first, ...kept].join('\n'), 'latin1'), input.subarray(end)]);
}

function cleanWebp(input) {
  return cleanRiff(input, 'WEBP', WEBP_KEEP);
}

const CLEANERS = {
  '.png': cleanPng,
  '.jpg': cleanJpeg,
  '.jpeg': cleanJpeg,
  '.webp': cleanWebp,
  '.wav': input => cleanRiff(input, 'WAVE', WAV_KEEP),
  '.mp3': cleanMp3,
  '.glb': cleanGlb,
  '.hdr': cleanHdr,
};

/** The file's bytes without metadata. Throws when the type has no cleaner or the file is damaged. */
function cleanAsset(filePath, bytes = fs.readFileSync(filePath)) {
  const type = path.extname(filePath).toLowerCase();
  const cleaner = CLEANERS[type];
  need(cleaner, `${filePath}: no metadata cleaner for ${type || 'a file without an extension'}`);
  try {
    return cleaner(bytes);
  } catch (error) {
    throw new Error(`${filePath}: ${error.message}`);
  }
}

module.exports = { cleanAsset, CLEANERS };

function filesIn(target) {
  if (!fs.statSync(target).isDirectory()) return [target];
  return fs
    .readdirSync(target, { recursive: true })
    .map(name => path.join(target, name))
    .filter(file => CLEANERS[path.extname(file).toLowerCase()] && fs.statSync(file).isFile());
}

if (require.main === module) {
  const [mode, ...targets] = process.argv.slice(2);
  if (!['--check', '--write'].includes(mode) || targets.length === 0) {
    console.error('Usage: node scripts/strip-metadata.js --check|--write <file or folder>...');
    process.exit(2);
  }
  let found = 0;
  let failed = 0;
  const files = targets.flatMap(filesIn);
  for (const file of files) {
    try {
      const bytes = fs.readFileSync(file);
      const clean = cleanAsset(file, bytes);
      if (clean.equals(bytes)) continue;
      found++;
      console.log(`${file}: ${bytes.length - clean.length} bytes of metadata`);
      if (mode === '--write') fs.writeFileSync(file, clean);
    } catch (error) {
      failed++;
      console.error(error.message);
    }
  }
  console.log(`${files.length} files, ${found} with metadata${mode === '--write' ? ' (cleaned)' : ''}, ${failed} failed`);
  process.exit(failed || (found && mode === '--check') ? 1 : 0);
}
