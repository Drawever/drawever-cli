// Files in (pictures and videos to upload) and out (results to save).
// Only real pictures and videos ever leave the computer: a file is read and checked by its bytes
// first, so a path to anything else (a key, a document) is refused before any request.
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { DraweverError, deadline } from './api.js';

export const LIMITS = { image: 25 * 1024 * 1024, video: 100 * 1024 * 1024 };

const EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif', 'image/bmp': 'bmp', 'image/tiff': 'tiff',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/mp4': 'm4a',
};
const MEDIA_EXTS = new Set([...Object.values(EXT), 'jpeg', 'tif']);
const MIME_OF = Object.fromEntries(Object.entries(EXT).map(([mime, ext]) => [ext, mime]));
const KIND_DEFAULT_EXT = { image: 'png', video: 'mp4', audio: 'mp3' };

export function expandHome(p) {
  if (p === '~') return homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2));
  return p;
}

/** What a file is, from its first bytes: { mime, kind: 'image' | 'video' } or null */
export function sniff(b) {
  if (!b || b.length < 16) return null;
  const at = (i, ...xs) => xs.every((x, j) => b[i + j] === x);
  const ascii = (i, n) => String.fromCharCode(...b.subarray(i, i + n));
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', kind: 'image' };
  if (at(0, 0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', kind: 'image' };
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return { mime: 'image/gif', kind: 'image' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return { mime: 'image/webp', kind: 'image' };
  if (at(0, 0x49, 0x49, 0x2a, 0x00) || at(0, 0x4d, 0x4d, 0x00, 0x2a)) return { mime: 'image/tiff', kind: 'image' };
  if (ascii(0, 2) === 'BM' && b.length >= 26) {
    // A real BMP states its own size and has a known header size
    const size = b.readUInt32LE(2);
    const header = b.readUInt32LE(14);
    if (size === b.length && [12, 40, 52, 56, 64, 108, 124].includes(header)) return { mime: 'image/bmp', kind: 'image' };
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'video/webm', kind: 'video' };
  if (ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', kind: 'image' };
    if (/^(heic|heix|hevc|hevx|heim|heis)$/.test(brand)) return { mime: 'image/heic', kind: 'image' };
    if (brand === 'mif1' || brand === 'msf1') return { mime: 'image/heif', kind: 'image' };
    if (/^M4[ABP] $/.test(brand)) return null; // sound only
    if (brand === 'qt  ') return { mime: 'video/quicktime', kind: 'video' };
    return { mime: 'video/mp4', kind: 'video' };
  }
  if (['moov', 'mdat', 'wide', 'pnot'].includes(ascii(4, 4))) return { mime: 'video/quicktime', kind: 'video' };
  return null;
}

/**
 * One picture or video input: an https link or a data URL goes as it is; anything else is a file
 * on this computer, read and checked here. Returns { link } or { file: { bytes, mime, name } }.
 */
export async function resolveInput(field, value, kind) {
  const v = String(value ?? '').trim();
  if (!v) throw new DraweverError('INVALID_INPUT', `${field} is empty.`);
  if (/^https:\/\//i.test(v)) return { link: v };
  if (/^data:/i.test(v)) {
    if (!new RegExp(`^data:${kind}/[a-z0-9.+-]+;base64,`, 'i').test(v)) {
      throw new DraweverError('INVALID_INPUT', `${field} must be ${kind === 'image' ? 'a picture' : 'a video'} (a base64 data URL of type ${kind}/...).`);
    }
    return { link: v };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
    throw new DraweverError('INVALID_INPUT', `${field}: use an https link or a file on this computer.`);
  }
  const path = resolve(expandHome(v));
  let info;
  try { info = await stat(path); } catch { throw new DraweverError('FILE_NOT_FOUND', `${field}: no file at ${path}`); }
  if (!info.isFile()) throw new DraweverError('INVALID_INPUT', `${field}: ${path} is not a file.`);
  if (info.size > LIMITS[kind]) {
    throw new DraweverError('FILE_TOO_LARGE', `${field}: ${basename(path)} is ${(info.size / 1048576).toFixed(1)} MB; the most is ${LIMITS[kind] / 1048576} MB.`);
  }
  const bytes = await readFile(path);
  const type = sniff(bytes);
  if (!type || type.kind !== kind) {
    throw new DraweverError('INVALID_INPUT', `${field}: ${basename(path)} is not ${kind === 'image' ? 'a picture' : 'a video'} Drawever can read.`);
  }
  return { file: { bytes, mime: type.mime, name: basename(path) } };
}

/** The result's bytes and type, from a data URL or a link */
async function fetchOutput(output, { apiBase, signal } = {}) {
  if (typeof output !== 'string' || !output) throw new DraweverError('BAD_RESPONSE', 'The answer has no result.');
  if (/^data:/i.test(output)) {
    const head = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)?((?:;[^,;]*)*),/i.exec(output);
    if (!head) throw new DraweverError('BAD_RESPONSE', 'The result could not be read.');
    const payload = output.slice(head[0].length);
    const bytes = /;base64/i.test(head[2] || '') ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload));
    return { bytes, mime: (head[1] || '').toLowerCase(), urlExt: '' };
  }
  let url;
  try { url = new URL(output); } catch { throw new DraweverError('BAD_RESPONSE', 'The result link could not be read.'); }
  const sameOrigin = apiBase && url.origin === new URL(apiBase).origin;
  if (url.protocol !== 'https:' && !sameOrigin) throw new DraweverError('BAD_RESPONSE', 'The result link is not https.');
  const time = deadline(signal, 180_000);
  try {
    const res = await fetch(url, { signal: time.signal });
    if (!res.ok) throw new DraweverError('DOWNLOAD_FAILED', `Could not download the result (${res.status}): ${output}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    return { bytes, mime, urlExt: extname(url.pathname).slice(1).toLowerCase() };
  } catch (err) {
    if (err instanceof DraweverError) throw err;
    throw new DraweverError('DOWNLOAD_FAILED', `Could not download the result (${err?.message || 'network error'}): ${output}`);
  } finally {
    time.clear();
  }
}

/** The first free name: photo.png, photo-2.png, photo-3.png... */
function freeName(path) {
  if (!existsSync(path)) return path;
  const ext = extname(path);
  const stem = path.slice(0, path.length - ext.length);
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${stem}-${i}${ext}`;
    if (!existsSync(candidate)) return candidate;
  }
  throw new DraweverError('INVALID_INPUT', `Too many files named ${basename(path)}.`);
}

/**
 * Saves a finished job's result. `out` is a file or a folder (ending in / or existing); without it
 * the file goes in `dir` as `baseName`. A file's extension always matches what it holds, and only
 * picture, video and sound extensions are ever written. Existing files are kept unless `overwrite`.
 */
export async function saveResult(job, { out, dir = '.', baseName = 'drawever', overwrite = false, apiBase, signal } = {}) {
  const got = await fetchOutput(job.output, { apiBase, signal });
  const ext = EXT[got.mime]
    || (MEDIA_EXTS.has(got.urlExt) ? got.urlExt.replace('jpeg', 'jpg').replace(/^tif$/, 'tiff') : '')
    || EXT[sniff(got.bytes)?.mime]
    || KIND_DEFAULT_EXT[job.resultType]
    || 'png';
  let target;
  if (out) {
    const p = resolve(expandHome(String(out)));
    const isDir = /[\\/]$/.test(String(out)) || (existsSync(p) && statSync(p).isDirectory());
    if (isDir) {
      target = join(p, `${baseName}.${ext}`);
    } else {
      const given = extname(p).slice(1).toLowerCase();
      const same = given === ext || (given === 'jpeg' && ext === 'jpg') || (given === 'tif' && ext === 'tiff');
      if (same) target = p;
      else if (MEDIA_EXTS.has(given)) target = `${p.slice(0, p.length - given.length)}${ext}`;
      else target = `${p}.${ext}`;
    }
  } else {
    target = join(resolve(expandHome(dir)), `${baseName}.${ext}`);
  }
  if (!overwrite) target = freeName(target);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, got.bytes);
  return { path: target, bytes: got.bytes, mime: got.mime || MIME_OF[ext] || '', ext };
}

const SHORT = {
  'photo-to-anime': 'anime', 'image-editor': 'edited', 'text-to-image': 'image', 'image-upscaler': 'upscaled',
  'background-remover': 'cutout', 'hair-color-changer': 'hair', 'drawing-enhancer': 'art', 'image-to-video': 'video',
  'text-to-speech': 'speech', 'video-captions': 'captioned',
};

/** A result's file name without extension: photo-anime, or image-3f9a1c */
export function resultName(toolId, inputPath, queueId) {
  const short = SHORT[toolId] || toolId;
  if (inputPath && !/^(https?:|data:)/i.test(inputPath)) {
    const stem = basename(inputPath, extname(inputPath)).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 60) || 'drawever';
    return `${stem}-${short}`;
  }
  return `${short}-${String(queueId || Date.now().toString(16)).slice(-6)}`;
}

