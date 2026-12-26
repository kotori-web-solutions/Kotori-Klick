import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';

const root = fileURLToPath(new URL('../', import.meta.url));
test('HTTP: protected controls, uploads, SSE, round locks and restart persistence', { timeout: 25000 }, async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), 'kotori-klick-http-'));
  let child;
  const stop = async () => {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit'); child.kill(); await exited;
    }
  };
  try {
    for (const file of ['server.mjs', 'game.mjs', 'bundled-media.mjs', 'public']) await cp(path.join(root, file), path.join(temporary, file), { recursive: true });
    const probe = net.createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
    const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    async function start() {
      child = spawn(process.execPath, ['server.mjs'], { cwd: temporary, env: { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port) }, windowsHide: true });
      let output = ''; child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
      for (let attempt = 0; attempt < 100; attempt++) {
        if (child.exitCode !== null) throw new Error(output);
        try { if ((await fetch(`${base}/api/state`)).ok) return; } catch {}
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw new Error(`Server did not start: ${output}`);
    }
    await start();
    const duplicate = spawn(process.execPath, ['server.mjs'], {
      cwd: temporary,
      env: { ...process.env, NODE_ENV: 'development', HOST: '127.0.0.1', PORT: String(port) },
      windowsHide: true
    });
    let duplicateOutput = '';
    duplicate.stdout.on('data', data => { duplicateOutput += data; });
    duplicate.stderr.on('data', data => { duplicateOutput += data; });
    const [duplicateCode] = await once(duplicate, 'exit');
    assert.equal(duplicateCode, 1);
    assert.match(duplicateOutput, /läuft bereits/);
    assert.doesNotMatch(duplicateOutput, /Unhandled|throw er/);
    assert.equal((await fetch(base + '/api/state')).status, 200);
    const token = (await readFile(path.join(temporary, 'data/control-token.txt'), 'utf8')).trim();
    const post = (route, body, auth = token) => fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${auth}` }, body: JSON.stringify(body) });
    assert.equal((await fetch(base + '/admin')).status, 401);
    assert.equal((await fetch(base + '/image-preview')).status, 401);
    const imagePreview = await fetch(base + `/image-preview?token=${token}`);
    assert.equal(imagePreview.status, 200);
    const imagePreviewHtml = await imagePreview.text();
    assert.match(imagePreviewHtml, /typography\.css/);
    assert.doesNotMatch(imagePreviewHtml, /<(?:audio|video)\b/i);
    assert.doesNotMatch(imagePreviewHtml, /music-player|soundboard/);
    for (const ext of ['js', 'css']) {
      const previewAsset = await fetch(base + `/image-preview.${ext}`);
      assert.equal(previewAsset.status, 200);
      assert.match(previewAsset.headers.get('content-type'), ext === 'js' ? /javascript/ : /text\/css/);
    }
    assert.equal((await post('/api/action', { type: 'toggle' }, 'wrong')).status, 401);
    const stage = await fetch(base + '/');
    assert.equal(stage.status, 200);
    const stageHtml = await stage.text();
    assert.doesNotMatch(stageHtml, /©|copyright/i);
    assert.match(stageHtml, /assets\/kotori-klick\.svg/);
    assert.doesNotMatch(stageHtml, /<(?:audio|video)\b|eyebrow/i);
    assert.match(stageHtml, /typography\.css/);
    const stageScript = await (await fetch(base + '/stage.js')).text();
    assert.doesNotMatch(stageScript, /new\s+Audio\b|\.play\s*\(|music-player|soundboard/);
    assert.doesNotMatch(stageHtml, /music-player|soundboard/);
    const previewScript = await (await fetch(base + '/image-preview.js')).text();
    assert.doesNotMatch(previewScript, /new\s+Audio\b|\.play\s*\(|music-player|soundboard/);
    const admin = await fetch(base + `/admin?token=${token}`);
    assert.equal(admin.status, 200);
    const adminHtml = await admin.text();
    assert.match(adminHtml, /© kotori web solutions Maren Arnhold, Berlin 2026/);
    assert.match(adminHtml, /<audio\b/);
    assert.match(adminHtml, /<button\b[^>]*\bid="wrongSound"/);
    assert.match(adminHtml, /<button\b[^>]*\bid="rightSound"/);
    for (const filename of ['music-player.js', 'soundboard.js']) {
      const module = await fetch(`${base}/${filename}`);
      assert.equal(module.status, 200);
      assert.match(module.headers.get('content-type'), /javascript/);
      assert.deepEqual(Buffer.from(await module.arrayBuffer()), await readFile(path.join(root, 'public', filename)));
    }
    assert.match(adminHtml, /typography\.css/);
    assert.doesNotMatch(adminHtml, /eyebrow/i);
    const typography = await fetch(base + '/typography.css');
    assert.equal(typography.status, 200);
    assert.match(typography.headers.get('content-type'), /text\/css/);
    assert.match(await typography.text(), /Lato/);
    for (const weight of ['regular', 'semibold', 'bold', 'black']) {
      const filename = `assets/fonts/lato-${weight}.ttf`;
      const font = await fetch(`${base}/${filename}`);
      assert.equal(font.status, 200);
      assert.equal(font.headers.get('content-type'), 'font/ttf');
      assert.deepEqual(Buffer.from(await font.arrayBuffer()), await readFile(path.join(root, 'public', filename)));
    }
    assert.equal((await fetch(base + '/assets/fonts/unlisted.ttf')).status, 404);
    for (const sound of ['ding-ding-ding', 'moeop']) {
      const filename = `assets/sounds/${sound}.wav`;
      const response = await fetch(`${base}/${filename}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'audio/wav');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile(path.join(root, 'public', filename)));
    }
    assert.equal((await fetch(base + '/assets/sounds/unlisted.wav')).status, 404);
    const logo = await fetch(base + '/assets/kotori-klick.svg');
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get('content-type'), 'image/svg+xml');
    assert.deepEqual(Buffer.from(await logo.arrayBuffer()), await readFile(path.join(root, 'public/assets/kotori-klick.svg')));
    assert.equal((await fetch(base + '/assets/unlisted.svg')).status, 404);
    const transport = await fetch(base + '/transport.js');
    assert.equal(transport.status, 200);
    assert.match(transport.headers.get('content-type'), /javascript/);
    assert.match(await transport.text(), /export function watchState/);
    assert.equal((await fetch(base + '/media/nonexistent')).status, 404);
    assert.equal((await post('/api/round', { round: 4 }, 'wrong')).status, 401);
    for (const round of [0, -1, 1.5, 1000000, '4', null]) assert.equal((await post('/api/round', { round })).status, 400);
    assert.equal((await (await post('/api/round', { round: 4 })).json()).round, 4);
    assert.equal((await fetch(base + '/api/music/library')).status, 401);
    const library = async () => (await fetch(base + '/api/music/library', { headers: { authorization: `Bearer ${token}` } })).json();
    assert.deepEqual((await library()).files, []);
    const mp3 = Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00');
    const wav = Buffer.from('RIFF\x00\x00\x00\x00WAVE');
    await writeFile(path.join(temporary, 'data/uploads/manual.mp3'), mp3);
    await writeFile(path.join(temporary, 'data/uploads/invalid.mp3'), 'not music');
    await mkdir(path.join(temporary, 'data/uploads/directory.mp3'));
    assert.deepEqual((await library()).files, [{ file: 'manual.mp3', name: 'manual.mp3', mime: 'audio/mpeg' }]);
    assert.equal((await post('/api/music/select', { file: '../control-token.txt' })).status, 400);
    assert.equal((await post('/api/music/select', { file: 'invalid.mp3' })).status, 415);
    assert.equal((await post('/api/music/select', { file: 'missing.mp3' })).status, 404);
    assert.equal((await post('/api/music/select', { file: 'manual.mp3' }, 'wrong')).status, 401);
    const selectedMusic = await (await post('/api/music/select', { file: 'manual.mp3' })).json();
    assert.equal(selectedMusic.music.name, 'manual.mp3');
    const sameMusic = await (await post('/api/music/select', { file: 'manual.mp3' })).json();
    assert.equal(sameMusic.music.id, selectedMusic.music.id);
    assert.deepEqual(Buffer.from(await (await fetch(base + `/media/${selectedMusic.music.id}`)).arrayBuffer()), mp3);
    const musicUpload = await fetch(base + '/api/upload?kind=music&name=Test.wav', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: wav });
    assert.equal(musicUpload.status, 201);
    assert.deepEqual(await readFile(path.join(temporary, 'data/uploads/manual.mp3')), mp3);
    assert.equal((await library()).files.length, 2);
    assert.equal((await post('/api/music/remove', {})).status, 200);
    assert.equal((await library()).files.length, 2);
    assert.equal((await post('/api/music/select', { file: 'manual.mp3' })).status, 200);
    assert.equal((await post('/api/settings', { mode: 'pixels', duration: 0 })).status, 400);
    assert.equal((await post('/api/settings', { mode: 'pixels', duration: 12 })).status, 200);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwX8AAAAASUVORK5CYII=', 'base64');
    const uploaded = await fetch(base + '/api/upload?kind=image&name=100%25%20Test.png', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: png });
    assert.equal(uploaded.status, 201);
    const entry = (await uploaded.json()).images.find(item => item.name === '100% Test.png');
    assert.ok(entry);
    const media = await fetch(base + `/media/${entry.id}`);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), png);
    assert.equal((await post('/api/select', { id: entry.id })).status, 200);
    const running = await (await post('/api/action', { type: 'toggle' })).json();
    assert.equal(running.phase, 'running');
    const corrected = await (await post('/api/round', { round: 42 })).json();
    assert.equal(corrected.round, 42);
    assert.equal(corrected.phase, 'running');
    assert.equal(corrected.seed, running.seed);
    assert.equal(corrected.selectedId, running.selectedId);
    assert.equal(corrected.startedAt, running.startedAt);
    assert.ok(corrected.elapsedMs >= running.elapsedMs);
    assert.deepEqual(corrected.music, running.music);
    assert.equal((await post('/api/music/select', { file: 'manual.mp3' })).status, 409);
    assert.equal((await post('/api/select', { id: entry.id })).status, 409);
    assert.equal((await post('/api/reorder', { ids: running.images.map(image => image.id).reverse() })).status, 409);
    assert.equal((await post('/api/settings', { mode: 'polygons', duration: 20 })).status, 409);
    const streamAbort = new AbortController();
    const stream = await fetch(base + '/api/events', { signal: streamAbort.signal });
    const reader = stream.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /"phase":"running"/); streamAbort.abort();
    const pause = await (await post('/api/action', { type: 'toggle' })).json();
    await new Promise(resolve => setTimeout(resolve, 100));
    const paused = await (await fetch(base + '/api/state')).json();
    assert.equal(paused.phase, 'paused'); assert.equal(paused.elapsedMs, pause.elapsedMs);
    assert.equal((await post('/api/settings', { mode: 'pixels', duration: 12 })).status, 409);
    const originalOrder = paused.images.map(image => image.id);
    const reordered = await (await post('/api/reorder', { ids: [...originalOrder].reverse() })).json();
    assert.equal(reordered.phase, 'paused');
    assert.equal(reordered.seed, paused.seed);
    assert.equal(reordered.elapsedMs, paused.elapsedMs);
    assert.equal(reordered.round, paused.round - originalOrder.length + 1);
    assert.deepEqual(reordered.music, paused.music);
    assert.equal((await post('/api/reorder', { ids: originalOrder })).status, 200);
    const selectedPaused = await (await post('/api/select', { id: entry.id })).json();
    assert.equal(selectedPaused.phase, 'idle');
    assert.equal(selectedPaused.elapsedMs, 0);
    assert.equal(selectedPaused.startedAt, null);
    assert.notEqual(selectedPaused.seed, paused.seed);
    assert.deepEqual(selectedPaused.music, paused.music);
    assert.equal((await post('/api/action', { type: 'toggle' })).status, 200);
    assert.equal((await (await post('/api/action', { type: 'reveal' })).json()).phase, 'finished');
    await stop(); await start();
    const restored = await (await fetch(base + '/api/state')).json();
    assert.equal(restored.phase, 'idle'); assert.equal(restored.selectedId, entry.id);
    assert.equal(restored.round, 42);
    assert.equal(restored.settings.mode, 'pixels'); assert.equal(restored.settings.duration, 12);
    assert.equal((await fetch(base + `/media/${entry.id}`)).status, 200);
    assert.equal((await post('/api/remove', { id: entry.id })).status, 200);
    assert.equal((await fetch(base + `/media/${entry.id}`)).status, 404);
  } finally {
    await stop();
    assert.equal(path.dirname(temporary), path.resolve(tmpdir()));
    assert.ok(path.basename(temporary).startsWith('kotori-klick-http-'));
    await rm(temporary, { recursive: true, force: true });
  }
});
