'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const APP_NAME = '星屿启动器';
// User-facing product name. APP_NAME stays as the internal application/data
// directory name so existing configs, accounts and credentials keep working.
const DISPLAY_NAME = 'Weixi Minecraft Launcher';
const APP_VERSION = require('../../package.json').version;
const USER_AGENT = `Weixi-Minecraft-Launcher/${APP_VERSION}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

async function pathExists(file) {
  try {
    await fsp.access(file);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (fallback !== undefined && (err.code === 'ENOENT' || err instanceof SyntaxError)) return fallback;
    throw err;
  }
}

async function writeJsonAtomic(file, value) {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

function hashBuffer(buffer, algorithm) {
  return crypto.createHash(algorithm).update(buffer).digest('hex');
}

async function hashFile(file, algorithm) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * expected may contain any of sha1 / sha256 / sha512. Returns true when the
 * existing file satisfies every hash that was supplied.
 */
async function verifyFile(file, expected = {}) {
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  if (expected.size != null && stat.size !== Number(expected.size)) return false;
  for (const algorithm of ['sha1', 'sha256', 'sha512']) {
    if (!expected[algorithm]) continue;
    try {
      const actual = await hashFile(file, algorithm);
      if (actual.toLowerCase() !== String(expected[algorithm]).toLowerCase()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Resolve child inside base and reject traversal / absolute escapes. */
function safeJoin(base, ...parts) {
  const root = path.resolve(base);
  const target = path.resolve(root, ...parts);
  const rel = path.relative(root, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error('检测到不安全的文件路径，已阻止写入');
  }
  return target;
}

function cleanError(error) {
  if (!error) return '未知错误';
  let message = typeof error === 'string' ? error : error.message || String(error);
  message = message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  return message;
}

function offlineNameValid(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(name);
}

/** Java's UUID.nameUUIDFromBytes("OfflinePlayer:<name>"). */
function offlineUuid(name) {
  const bytes = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x30;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Tokenize a command line fragment, respecting single and double quotes. */
function splitArgs(input) {
  if (!input || !String(input).trim()) return [];
  const args = [];
  let current = '';
  let quote = null;
  let has = false;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else current += ch;
      has = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        current += text[++i];
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      has = true;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has) {
        args.push(current);
        current = '';
        has = false;
      }
    } else if (ch === '\\' && i + 1 < text.length) {
      current += text[++i];
      has = true;
    } else {
      current += ch;
      has = true;
    }
  }
  if (quote) throw new Error('参数中存在未闭合的引号');
  if (has) args.push(current);
  return args;
}

function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function totalMemoryMb() {
  return Math.floor(os.totalmem() / 1024 / 1024);
}

function sanitizeFileComponent(value, fallback = 'instance') {
  const result = String(value || '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '');
  return result || fallback;
}

/**
 * Read PNG dimensions from the IHDR chunk. Returns null for anything that is
 * not a valid PNG header (used before accepting user-supplied skin files).
 */
function parsePngHeader(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buffer.subarray(0, 8).equals(signature)) return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!width || !height || width > 4096 || height > 4096) return null;
  return { width, height };
}

module.exports = {
  APP_NAME,
  DISPLAY_NAME,
  APP_VERSION,
  USER_AGENT,
  sleep,
  ensureDir,
  pathExists,
  readJson,
  writeJsonAtomic,
  hashBuffer,
  hashFile,
  verifyFile,
  safeJoin,
  cleanError,
  offlineNameValid,
  offlineUuid,
  splitArgs,
  isHttpUrl,
  totalMemoryMb,
  sanitizeFileComponent,
  parsePngHeader,
};
