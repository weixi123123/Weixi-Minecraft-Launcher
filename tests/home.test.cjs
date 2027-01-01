'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { HomePageStore, normalizeHomePage, assetFromBuffer, sniffImageMime, sniffAudioMime } = require('../electron/lib/home.cjs');
const { ConfigStore, createDefaults, validatePatch, ConfigError } = require('../electron/lib/config.cjs');

function pngDataUrl() {
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}
function jpegDataUrl() {
  return `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]).toString('base64')}`;
}
function wavDataUrl() {
  const bytes = Buffer.alloc(44);
  bytes.write('RIFF', 0, 'ascii'); bytes.writeUInt32LE(36, 4); bytes.write('WAVE', 8, 'ascii'); bytes.write('fmt ', 12, 'ascii');
  return `data:audio/wav;base64,${bytes.toString('base64')}`;
}

test('custom home page stores images, click-to-switch images and audio, background, and reloads them', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-home-'));
  try {
    const file = path.join(dir, 'home-page.json');
    const store = new HomePageStore(file);
    await store.load();
    assert.deepEqual(store.get(), { items: [], background: null });
    assert.equal(sniffImageMime(Buffer.from(jpegDataUrl().split(',')[1], 'base64')), 'image/jpeg');
    assert.equal(sniffAudioMime(Buffer.from(wavDataUrl().split(',')[1], 'base64')), 'audio/wav');
    assert.equal(sniffImageMime(Buffer.from('not an image')), null);
    const page = await store.update({
      items: [
        { id: 'first', title: '海边日落', image: pngDataUrl(), clickImage: jpegDataUrl(), audio: wavDataUrl(), clickImageName: 'night.jpg', audioName: 'waves.wav' },
        { id: 'second', title: '静态图片', image: jpegDataUrl() },
      ],
      background: { dataUrl: jpegDataUrl(), name: 'wallpaper.jpg' },
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0].clickImage, jpegDataUrl());
    assert.equal(page.items[0].audio, wavDataUrl());
    assert.equal(page.items[0].title, '海边日落');
    assert.equal(page.items[1].clickImage, undefined);
    assert.equal(page.background.name, 'wallpaper.jpg');
    const reloaded = new HomePageStore(file);
    await reloaded.load();
    assert.deepEqual(reloaded.get(), page);
    await assert.rejects(() => store.update({ items: [{ id: 'broken', title: 'x', image: pngDataUrl(), clickImage: jpegDataUrl() }], background: null }), /同时设置切换图片和音频/);
    await assert.rejects(() => store.update({ items: [{ id: 'bad', title: 'x', image: 'data:image/png;base64,AAAA' }], background: null }), /图片/);
    assert.equal(store.get().items.length, 2, 'failed updates leave the saved page untouched');
    const tooMany = Array.from({ length: 17 }, (_, i) => ({ id: `i${i}`, title: 'x', image: pngDataUrl() }));
    assert.throws(() => normalizeHomePage({ items: tooMany, background: null }), /最多/);
    const asset = assetFromBuffer(Buffer.from(wavDataUrl().split(',')[1], 'base64'), 'hello.wav', 'audio');
    assert.equal(asset.mime, 'audio/wav');
    assert.equal(asset.name, 'hello.wav');
    assert.match(asset.dataUrl, /^data:audio\/wav;base64,/);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('theme setting accepts only dark or light and persists', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-theme-'));
  try {
    const file = path.join(dir, 'config.json');
    const store = new ConfigStore(file, { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await store.load();
    assert.equal(store.get().theme, 'dark');
    await store.update({ theme: 'light' });
    assert.equal(store.get().theme, 'light');
    assert.throws(() => validatePatch({ theme: 'sepia' }, store.get()), ConfigError);
    const reloaded = new ConfigStore(file, { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await reloaded.load();
    assert.equal(reloaded.get().theme, 'light');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
