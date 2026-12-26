import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { seedBundledMedia } from '../bundled-media.mjs';
if (process.env.KOTORI_TEST_PHP) {
  const version = spawnSync(process.env.KOTORI_TEST_PHP, ['-r', 'echo PHP_VERSION_ID;'], { encoding: 'utf8', windowsHide: true });
  assert.equal(version.status, 0, 'PHP runtime must start');
  assert(Number(version.stdout) >= 80000, 'Für Tests ist PHP 8+ erforderlich');
}
const root = path.resolve(import.meta.dirname, '..');
const bundle = path.join(root, 'bundled-media');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// The HTTP range tests need a recognisable file signature and distinct bytes, no recording.
async function createFixture(folder) {
  await mkdir(folder, { recursive: true });
  async function entry(id, name, mime, bytes) {
    const file = 'seed-' + id + path.extname(name);
    await writeFile(path.join(folder, file), bytes);
    return { id, name, mime, file, sha256: hash(bytes) };
  }
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const audio = Buffer.concat([Buffer.from('ID3'), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]);
  const manifest = {
    version: 1,
    images: [await entry('1'.repeat(32), 'pixel.png', 'image/png', pixel)],
    music: await entry('2'.repeat(32), 'test.mp3', 'audio/mpeg', audio)
  };
  await writeFile(path.join(folder, 'manifest.json'), JSON.stringify(manifest));
  return manifest;
}

const distribution = JSON.parse((await readFile(path.join(bundle, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, ''));

test('public bundle contains the background song and no event images', async () => {
  assert.deepEqual(distribution.images, []);
  assert.equal(distribution.music.mime, 'audio/mpeg');
  assert.deepEqual((await readdir(bundle)).sort(), ['README.md', 'manifest.json', distribution.music.file]);
  assert.equal(hash(await readFile(path.join(bundle, distribution.music.file))), distribution.music.sha256);
});

test('optional bundle hashes, stable IDs and collision protection', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'kotori-seed-'));
  const fixture = path.join(temp, 'bundle');
  const uploads = path.join(temp, 'uploads');
  try {
    const manifest = await createFixture(fixture);
    await mkdir(uploads);
    const state = await seedBundledMedia(fixture, uploads);
    assert.deepEqual(state.images.map(image => image.id), [manifest.images[0].id]);
    assert.equal(state.music.id, manifest.music.id);
    for (const entry of [...manifest.images, manifest.music]) {
      assert.equal(hash(await readFile(path.join(uploads, entry.file))), entry.sha256);
    }
    assert.deepEqual(await seedBundledMedia(fixture, uploads), state);
    const collision = path.join(uploads, manifest.images[0].file);
    await writeFile(collision, 'keep existing bytes');
    await assert.rejects(seedBundledMedia(fixture, uploads), /kollidiert/);
    assert.equal(await readFile(collision, 'utf8'), 'keep existing bytes');
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('missing bundle falls back; invalid manifest fails clearly', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'kotori-seed-invalid-'));
  try {
    assert.deepEqual(await seedBundledMedia(temp, temp), {});
    await writeFile(path.join(temp, 'manifest.json'), '{"version": 1}');
    await assert.rejects(seedBundledMedia(temp, temp), /Manifest/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

for (const backend of ['node', ...(process.env.KOTORI_TEST_PHP ? ['php'] : [])]) test(`${backend}: fresh defaults, served hashes, reload and existing empty/custom state`, async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'kotori-bundle-http-'));
  const data = path.join(temp, backend === 'node' ? 'data' : '.private');
  const publicRoot = backend === 'node' ? path.join(temp, 'public') : temp;
  const bundlePath = path.join(backend === 'node' ? temp : data, 'bundled-media');
  let child;
  async function stop() { if (child && child.exitCode === null) { const ended = once(child, 'exit'); child.kill(); await ended; } child = null; }
  const socket = net.createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const viewerHeaders = backend === 'php' ? { Authorization: 'Bearer preserved-token' } : {};
  async function start() {
    const args = backend === 'node' ? ['server.mjs'] : ['-S', `127.0.0.1:${port}`, '-t', temp, path.join(temp, 'router.php')];
    child = spawn(backend === 'node' ? process.execPath : process.env.KOTORI_TEST_PHP, args, { cwd: temp, windowsHide: true, env: { ...process.env, NODE_ENV: 'development', PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
    for (let i = 0; i < 60; i++) { try { const response = await fetch(base + '/api/state', { headers: viewerHeaders }); if (response.ok) return await response.json(); } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
    throw new Error('Server not ready');
  }
  try {
    // Empty upload directories can be omitted by ZIP tools and must be recreated.
    await mkdir(data, { recursive: true });
    await writeFile(path.join(data, 'control-token.txt'), 'preserved-token');
    if (backend === 'node') for (const file of ['server.mjs', 'game.mjs', 'bundled-media.mjs']) await cp(path.join(root, file), path.join(temp, file));
    else {
      await cp(path.join(root, 'apache/index.php'), path.join(temp, 'index.php'));
      // Model Apache's rewrite of physical demo URLs to index.php.
      await writeFile(path.join(temp, 'router.php'), `<?php $_SERVER['SCRIPT_NAME']='/index.php'; require __DIR__.'/index.php';`);
    }
    await cp(bundle, bundlePath, { recursive: true });
    await cp(path.join(root, 'public/demo'), path.join(publicRoot, 'demo'), { recursive: true });
    const state = await start();
    assert.equal(state.phase, 'idle');
    assert.deepEqual(state.images.map(image => image.id), ['one', 'two', 'three']);
    assert.equal(state.selectedId, 'one');
    assert.equal(state.music.id, distribution.music.id);
    const track = await fetch(base + '/media/' + state.music.id, { headers: viewerHeaders });
    assert.equal(track.status, 200);
    assert.equal(hash(Buffer.from(await track.arrayBuffer())), distribution.music.sha256);
    for (const image of state.images) {
      assert.equal(image.mime, 'image/svg+xml');
      const file = 'demo/' + image.id + '.svg';
      const response = await fetch(base + '/' + file, { headers: viewerHeaders });
      assert.equal(response.status, 200, file);
      assert.match(response.headers.get('content-type'), /^image\/svg\+xml/);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(path.join(root, 'public', file)));
    }
    const defaultLibrary = await (await fetch(base + '/api/music/library', { headers: { Authorization: 'Bearer preserved-token' } })).json();
    assert.deepEqual(defaultLibrary.files.map(entry => entry.file), [distribution.music.file]);
    const post = (route, value, auth = true) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer preserved-token' } : {}) }, body: JSON.stringify(value) });
    assert.equal((await post('/api/seek', { elapsedMs: 1234 }, false)).status, 401);
    for (const elapsedMs of [-1, 45001, 0.5, '1234', null]) assert.equal((await post('/api/seek', { elapsedMs })).status, 400);
    let revision = state.seekRevision;
    async function seek(target, phase) {
      const response = await post('/api/seek', { elapsedMs: target }); assert.equal(response.status, 200);
      const actual = await response.json(); assert.equal(actual.phase, phase); assert.equal(actual.seekRevision, ++revision);
      assert.equal(actual.seed, state.seed); assert.equal(actual.round, state.round); assert.deepEqual(actual.image, state.image); assert.deepEqual(actual.music, state.music);
      if (phase !== 'running') assert.equal(actual.elapsedMs, target);
      return actual;
    }
    await seek(1234, 'paused'); await seek(3456, 'paused');
    const running = await (await post('/api/action', { type: 'toggle' })).json(); assert.equal(running.seekRevision, revision);
    const jumped = await seek(8000, 'running');
    await new Promise(resolve => setTimeout(resolve, 35));
    const advanced = await (await fetch(base + '/api/state', { headers: viewerHeaders })).json(); assert(advanced.elapsedMs > jumped.elapsedMs); assert.equal(advanced.seekRevision, revision);
    await seek(45000, 'finished'); await seek(2000, 'paused');
    const reset = await (await post('/api/action', { type: 'reset' })).json(); assert.equal(reset.seekRevision, revision);
    await stop();

    // Simulate a fresh installation with an optional manifest in the temporary app.
    await rm(path.join(data, 'state.json'));
    await rm(path.join(data, 'uploads', distribution.music.file));
    const manifest = await createFixture(bundlePath);
    const seeded = await start();
    assert.equal(seeded.images.length, 1);
    assert.equal(seeded.selectedId, manifest.images[0].id);
    assert.equal(seeded.music.id, manifest.music.id);
    for (const entry of [...manifest.images, manifest.music]) {
      const response = await fetch(base + '/media/' + entry.id, { headers: viewerHeaders }); assert.equal(response.status, 200);
      assert.equal(response.headers.get('accept-ranges'), 'bytes');
      assert.equal(hash(Buffer.from(await response.arrayBuffer())), entry.sha256);
    }
    const song = await readFile(path.join(bundlePath, manifest.music.file));
    const songUrl = base + '/media/' + manifest.music.id;
    for (const [range, start, end] of [
      ['bytes=100-199', 100, 199], ['bytes=100-', 100, song.length - 1],
      ['bytes=-99', song.length - 99, song.length - 1],
      [`bytes=0-${song.length + 100}`, 0, song.length - 1],
      [`bytes=-${song.length + 100}`, 0, song.length - 1], ['bytes=0-0', 0, 0]
    ]) {
      const response = await fetch(songUrl, { headers: { ...viewerHeaders, Range: range } });
      assert.equal(response.status, 206); assert.equal(response.headers.get('content-type'), 'audio/mpeg');
      assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${song.length}`);
      assert.equal(Number(response.headers.get('content-length')), end - start + 1);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), song.subarray(start, end + 1));
    }
    for (const range of ['bytes=-0', 'bytes=-', 'bytes=5-4', `bytes=${song.length}-`, 'bytes=0-1,3-4', 'items=0-1', 'bytes=999999999999999999999999-']) {
      const response = await fetch(songUrl, { headers: { ...viewerHeaders, Range: range } });
      assert.equal(response.status, 416, range); assert.equal(response.headers.get('content-range'), `bytes */${song.length}`);
      assert.equal((await response.arrayBuffer()).byteLength, 0);
    }
    assert.equal((await fetch(base + (backend === 'node' ? '/bundled-media/manifest.json' : '/.private/bundled-media/manifest.json'))).status, 404);
    const reload = await (await fetch(base + '/api/state', { headers: viewerHeaders })).json(); assert.deepEqual(reload.images, seeded.images);
    const library = await (await fetch(base + '/api/music/library', { headers: { Authorization: 'Bearer preserved-token' } })).json();
    assert(library.files.some(entry => entry.file === manifest.music.file));
    assert.equal((await post('/api/remove', { id: manifest.images[0].id })).status, 200);
    assert.equal(hash(await readFile(path.join(bundlePath, manifest.images[0].file))), manifest.images[0].sha256);
    await stop();
    for (const images of [[], [seeded.images[0]]]) {
      const custom = { ...state, images, music: null, selectedId: images[0]?.id || null, settings: { mode: 'pixels', duration: 99, musicVolume: 0.2 }, roundOffset: 4 };
      await writeFile(path.join(data, 'state.json'), JSON.stringify(custom));
      const actual = await start(); assert.deepEqual(actual.images, images); assert.equal(actual.music, null); assert.deepEqual(actual.settings, custom.settings);
      assert.equal(await readFile(path.join(data, 'control-token.txt'), 'utf8'), 'preserved-token');
      await stop();
    }
  } finally { await stop(); await rm(temp, { recursive: true, force: true }); }
});
