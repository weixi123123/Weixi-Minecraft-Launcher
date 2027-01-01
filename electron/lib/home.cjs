'use strict';

const fsp = require('node:fs/promises');
const { writeJsonAtomic } = require('./util.cjs');

const MAX_ITEMS = 16;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

function sniffImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp';
  return null;
}

function sniffAudioMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav';
  if (buffer.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (buffer.subarray(0, 4).toString('ascii') === 'fLaC') return 'audio/flac';
  if (buffer.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  if (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) {
    // ADTS AAC also uses an 0xFFFx sync word; distinguish it from MPEG audio
    // where possible by the layer bits. Both decode in Chromium regardless.
    return (buffer[1] & 0x06) === 0 ? 'audio/aac' : 'audio/mpeg';
  }
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') return 'audio/mp4';
  return null;
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([a-zA-Z0-9+/=\r\n]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  return { declaredMime: match[1].toLowerCase(), buffer: Buffer.from(match[2].replace(/\s+/g, ''), 'base64') };
}

function normalizeImage(dataUrl, label = '图片') {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error(`${label}不是有效的图片数据`);
  if (parsed.buffer.length > MAX_IMAGE_BYTES) throw new Error(`${label}超过 6 MB，请压缩后再添加`);
  const mime = sniffImageMime(parsed.buffer);
  if (!mime) throw new Error(`${label}不是受支持的图片（支持 PNG / JPG / WebP / GIF / BMP）`);
  return `data:${mime};base64,${parsed.buffer.toString('base64')}`;
}

function normalizeAudio(dataUrl, label = '音频') {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error(`${label}不是有效的音频数据`);
  if (parsed.buffer.length > MAX_AUDIO_BYTES) throw new Error(`${label}超过 15 MB，请压缩后再添加`);
  const mime = sniffAudioMime(parsed.buffer);
  if (!mime) throw new Error(`${label}不是受支持的音频（支持 MP3 / WAV / OGG / M4A / FLAC / AAC）`);
  return `data:${mime};base64,${parsed.buffer.toString('base64')}`;
}

function cleanText(value, fallback, max = 120) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
  return text || fallback;
}

function normalizeHomePage(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.items)) throw new Error('启动页数据格式无效');
  if (input.items.length > MAX_ITEMS) throw new Error(`启动页最多可以添加 ${MAX_ITEMS} 张图片`);
  const usedIds = new Set();
  const items = input.items.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new Error(`第 ${index + 1} 个项目格式无效`);
    let id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!id || usedIds.has(id)) id = `home-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 7)}`;
    usedIds.add(id);
    const title = cleanText(raw.title, '未命名图片', 80);
    const item = { id, title, image: normalizeImage(raw.image, `「${title}」的图片`) };
    const wantsClick = Boolean(raw.clickImage) || Boolean(raw.audio);
    if (wantsClick) {
      if (!raw.clickImage || !raw.audio) throw new Error(`「${title}」的点击效果需要同时设置切换图片和音频`);
      item.clickImage = normalizeImage(raw.clickImage, `「${title}」的点击图片`);
      item.audio = normalizeAudio(raw.audio, `「${title}」的音频`);
      item.clickImageName = cleanText(raw.clickImageName, '点击图片');
      item.audioName = cleanText(raw.audioName, '音频');
    }
    return item;
  });
  let background = null;
  if (input.background) {
    const rawBg = typeof input.background === 'string' ? { dataUrl: input.background } : input.background;
    background = { dataUrl: normalizeImage(rawBg.dataUrl, '背景图片'), name: cleanText(rawBg.name, '自定义背景') };
  }
  return { items, background };
}

/** Convert a file selected in the main process into a validated data URL. */
function assetFromBuffer(buffer, fileName, kind) {
  const name = cleanText(fileName, kind === 'audio' ? 'audio' : 'image');
  if (kind === 'audio') {
    if (buffer.length > MAX_AUDIO_BYTES) throw new Error('音频文件超过 15 MB，请压缩后再添加');
    const mime = sniffAudioMime(buffer);
    if (!mime) throw new Error('不支持的音频格式，请选择 MP3 / WAV / OGG / M4A / FLAC / AAC 文件');
    return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, name, mime, size: buffer.length };
  }
  if (buffer.length > MAX_IMAGE_BYTES) throw new Error('图片文件超过 6 MB，请压缩后再添加');
  const mime = sniffImageMime(buffer);
  if (!mime) throw new Error('不支持的图片格式，请选择 PNG / JPG / WebP / GIF / BMP 图片');
  return { dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, name, mime, size: buffer.length };
}

class HomePageStore {
  constructor(file) {
    this.file = file;
    this.data = { items: [], background: null };
    this.chain = Promise.resolve();
  }

  async load() {
    try {
      const raw = JSON.parse(await fsp.readFile(this.file, 'utf8'));
      this.data = normalizeHomePage(raw);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Ignoring invalid custom home page data:', error.message);
      this.data = { items: [], background: null };
    }
  }

  get() { return structuredClone(this.data); }

  async update(page) {
    const run = this.chain.then(async () => {
      const next = normalizeHomePage(page);
      await writeJsonAtomic(this.file, next);
      this.data = next;
      return this.get();
    });
    this.chain = run.catch(() => {});
    return run;
  }
}

module.exports = {
  HomePageStore,
  normalizeHomePage,
  assetFromBuffer,
  sniffImageMime,
  sniffAudioMime,
  MAX_ITEMS,
  MAX_IMAGE_BYTES,
  MAX_AUDIO_BYTES,
};
