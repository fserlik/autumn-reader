import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = path.join(root, 'store-assets', 'google-play');
const dataPath = path.join(assets, 'listings', 'listing-data.json');
const reportPath = path.join(assets, 'validation-report.md');
const locales = ['es-419', 'en-US', 'it-IT', 'fr-FR'];
const screenshotNames = ['01-library.png', '02-reader.png'];
const screenshotLocales = locales;
const localeLabels = { 'es-419': 'Español (Latinoamérica)', 'en-US': 'English (United States)', 'it-IT': 'Italiano (Italia)', 'fr-FR': 'Français (France)' };
const errors = [];
const notes = [];

function pngInfo(buffer) {
  if (buffer.length < 45 || buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw new Error('PNG signature missing or truncated');
  let offset = 8, width, height, bitDepth, colorType, ended = false;
  const idat = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    if (offset + 12 + length > buffer.length) throw new Error('PNG chunk exceeds file length');
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const content = buffer.subarray(offset + 8, offset + 8 + length);
    const expected = buffer.readUInt32BE(offset + 8 + length);
    if (crc32(buffer.subarray(offset + 4, offset + 8 + length)) !== expected) throw new Error(`PNG ${type} checksum mismatch`);
    if (type === 'IHDR') { width = content.readUInt32BE(0); height = content.readUInt32BE(4); bitDepth = content[8]; colorType = content[9]; }
    if (type === 'IDAT') idat.push(content);
    offset += 12 + length;
    if (type === 'IEND') { ended = true; break; }
  }
  if (!ended || !width || !height || idat.length === 0) throw new Error('PNG is incomplete');
  zlib.inflateSync(Buffer.concat(idat));
  return { format: 'PNG', width, height, bitDepth, colorType, alpha: colorType === 4 || colorType === 6 };
}

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); crcTable[i] = c >>> 0; }
function crc32(buffer) { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function jpegInfo(buffer) {
  if (buffer.length < 20 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer.at(-2) !== 0xff || buffer.at(-1) !== 0xd9) throw new Error('JPEG signature or end marker missing');
  let offset = 2, width, height;
  while (offset < buffer.length - 2) {
    if (buffer[offset] !== 0xff) { offset++; continue; }
    while (buffer[offset] === 0xff) offset++;
    const marker = buffer[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd7) continue;
    if (offset + 2 > buffer.length) break;
    const length = buffer.readUInt16BE(offset);
    if (length < 2 || offset + length > buffer.length) throw new Error('JPEG segment is corrupt');
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      if (length < 8) throw new Error('JPEG frame header is truncated');
      height = buffer.readUInt16BE(offset + 3); width = buffer.readUInt16BE(offset + 5);
    }
    offset += length;
  }
  if (!width || !height) throw new Error('JPEG dimensions could not be decoded');
  return { format: 'JPEG', width, height, alpha: false };
}

function imageInfo(file) {
  const buffer = fs.readFileSync(file);
  const info = buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? pngInfo(buffer) : jpegInfo(buffer);
  return { ...info, bytes: buffer.length };
}
function limit(label, value, max, file) { if (value > max) errors.push(`${file}: ${label} is ${value}, limit is ${max}.`); }
function titleCount(v) { return [...v].length; }
function renderListing(locale, listing) {
  return `# ${listing.language}\n\n## App name\n${listing.appName}\n\n## Short description (${titleCount(listing.shortDescription)} / 80)\n${listing.shortDescription}\n\n## Full description (${titleCount(listing.fullDescription)} / 4000)\n${listing.fullDescription}\n`;
}

if (!fs.existsSync(dataPath)) throw new Error(`Missing listing data: ${dataPath}`);
const listings = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
for (const locale of locales) {
  const listing = listings[locale];
  if (!listing) { errors.push(`Missing locale data: ${locale}`); continue; }
  for (const key of ['language', 'appName', 'shortDescription', 'fullDescription']) if (!listing[key]?.trim()) errors.push(`${locale}: missing ${key}`);
  if (listing.language !== localeLabels[locale]) errors.push(`${locale}: language label mismatch.`);
  limit('app name characters', titleCount(listing.appName), 30, locale);
  limit('short description characters', titleCount(listing.shortDescription), 80, locale);
  limit('full description characters', titleCount(listing.fullDescription), 4000, locale);
  const mdFile = path.join(assets, 'listings', `${locale}.md`);
  const expected = renderListing(locale, listing);
  if (process.argv.includes('--write-listings')) fs.writeFileSync(mdFile, expected, 'utf8');
  else if (!fs.existsSync(mdFile) || fs.readFileSync(mdFile, 'utf8') !== expected) errors.push(`${locale}: copy-ready markdown missing or out of sync; run with --write-listings.`);
}
for (const locale of Object.keys(listings)) if (!locales.includes(locale)) notes.push(`Additional listing locale found: ${locale}`);

const results = [];
function checkImage(file, kind) {
  const rel = path.relative(assets, file).replaceAll('\\', '/');
  try {
    const info = imageInfo(file);
    if (kind === 'icon') {
      if (info.format !== 'PNG' || info.width !== 512 || info.height !== 512 || info.bytes > 1024 * 1024 || !info.alpha || info.bitDepth !== 8 || info.colorType !== 6) errors.push(`${rel}: icon must be 512×512, 8-bit RGBA PNG with alpha, no larger than 1 MiB.`);
    } else if (kind === 'feature') {
      if (info.width !== 1024 || info.height !== 500 || info.alpha || (info.format === 'PNG' && (info.bitDepth !== 8 || info.colorType !== 2))) errors.push(`${rel}: feature graphic must be 1024×500 JPEG or 24-bit PNG without alpha.`);
    } else if (kind === 'screenshot-original') {
      if (info.format !== 'PNG' || info.width !== 720 || info.height !== 1600) errors.push(`${rel}: original phone capture must be a native 720×1600 PNG.`);
      if (info.bytes > 8 * 1024 * 1024) errors.push(`${rel}: original screenshot exceeds 8 MiB.`);
    } else if (kind === 'screenshot-promotional') {
      if (info.bytes > 8 * 1024 * 1024) errors.push(`${rel}: screenshot exceeds 8 MiB.`);
      if (info.width !== 1080 || info.height !== 1920) errors.push(`${rel}: promotional screenshot must be 1080×1920 px (9:16).`);
      if (Math.min(info.width, info.height) < 320 || Math.max(info.width, info.height) > 3840) errors.push(`${rel}: phone screenshot dimensions must be within 320–3840 px per side.`);
    }
    results.push({ file: rel, status: 'PASS', ...info });
  } catch (error) { errors.push(`${rel}: ${error.message}`); results.push({ file: rel, status: 'FAIL', error: error.message }); }
}

const icon = path.join(assets, 'icon', 'icon-512.png');
if (fs.existsSync(icon)) checkImage(icon, 'icon'); else errors.push('Missing icon/icon-512.png');
const featureDir = path.join(assets, 'feature-graphic');
for (const locale of ['es', 'en', 'it', 'fr']) {
  const file = path.join(featureDir, `${locale}.png`);
  if (fs.existsSync(file)) checkImage(file, 'feature'); else errors.push(`Missing localized feature graphic: ${locale}.png`);
}
for (const locale of locales) {
  if (!screenshotLocales.includes(locale)) {
    notes.push(`${locale}: screenshots not included in the reduced two-image, es-419 capture scope.`);
    continue;
  }
  const directory = path.join(assets, 'screenshots', locale);
  for (const kind of ['original', 'promotional']) {
    const imageDir = path.join(directory, kind);
    const images = fs.existsSync(imageDir)
      ? fs.readdirSync(imageDir).filter(name => /\.(png|jpe?g)$/i.test(name)).sort()
      : [];
    if (images.length !== screenshotNames.length) errors.push(`${locale}/${kind}: expected ${screenshotNames.length} numbered screenshots; found ${images.length}.`);
    for (const expected of screenshotNames) if (!images.includes(expected)) errors.push(`${locale}/${kind}: missing ${expected}.`);
    for (const name of images) {
      if (!screenshotNames.includes(name)) errors.push(`${locale}/${kind}: unexpected screenshot filename ${name}.`);
      checkImage(path.join(imageDir, name), kind === 'original' ? 'screenshot-original' : 'screenshot-promotional');
    }
  }
}

const passed = errors.length === 0;
const lines = [
  '# Google Play asset validation', '',
  `Result: **${passed ? 'PASS' : 'NEEDS REVIEW'}**`,
  `Generated: ${new Date().toISOString()}`, '',
  '## Text limits', '',
  '| Locale | Name | Short description | Full description |', '|---|---:|---:|---:|',
  ...locales.filter(locale => listings[locale]).map(locale => { const x = listings[locale]; return `| ${locale} | ${titleCount(x.appName)}/30 | ${titleCount(x.shortDescription)}/80 | ${titleCount(x.fullDescription)}/4000 |`; }),
  '', '## Image files', '', '| Status | File | Format | Dimensions | Size |', '|---|---|---|---:|---:|',
  ...results.map(x => `| ${x.status} | ${x.file} | ${x.format ?? '—'} | ${x.width && x.height ? `${x.width}×${x.height}` : '—'} | ${x.bytes ? `${(x.bytes / 1024 / 1024).toFixed(2)} MiB` : '—'} |`),
  '', '## Errors', '', ...(errors.length ? errors.map(e => `- ${e}`) : ['- None.']),
  '', '## Notes', '', ...(notes.length ? notes.map(n => `- ${n}`) : ['- None.']), '',
  'Original captures are preserved at the Android device native 720×1600 PNG resolution for provenance and are not the files intended for direct upload. Localized promotional files are composed from those real captures at 1080×1920 (9:16). The image checker validates file signatures, dimensions, PNG chunk CRCs and compressed image data; JPEG checks cover segment markers and dimensions. It does not judge screenshot content, artwork quality, account metadata, policy approval, or the configured default language in Play Console.', ''
];
fs.writeFileSync(reportPath, lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
process.exitCode = passed ? 0 : 1;
