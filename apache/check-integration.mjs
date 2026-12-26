import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import net from 'node:net';

const php = process.argv[2];
if (!php) throw new Error('PHP 8+ Pfad angeben: node apache/check-integration.mjs C:\\Pfad\\zu\\php.exe');
const root = dirname(fileURLToPath(import.meta.url));
const web = await mkdtemp(join(tmpdir(), 'kotori-apache-test-'));
const privateDir = join(web, '.private');
const token = randomBytes(24).toString('hex');
let server;
try {
  await mkdir(join(privateDir, 'templates'), { recursive: true });
  await mkdir(join(privateDir, 'uploads'));
  await copyFile(join(root, 'index.php'), join(web, 'index.php'));
  await copyFile(join(root, '..', 'public', 'admin.html'), join(privateDir, 'templates', 'admin.html'));
  await copyFile(join(root, '..', 'public', 'stage.html'), join(privateDir, 'templates', 'stage.html'));
  await copyFile(join(root, '..', 'public', 'image-preview.html'), join(privateDir, 'templates', 'image-preview.html'));
  await writeFile(join(privateDir, 'control-token.txt'), token);
  const version = await new Promise((resolve, reject) => {
    const proc = spawn(php, ['-r', 'echo PHP_VERSION_ID;']);
    let out = ''; proc.stdout.on('data', b => out += b);
    proc.on('error', reject); proc.on('exit', code => code ? reject(new Error('PHP konnte nicht gestartet werden.')) : resolve(Number(out)));
  });
  assert(version >= 80000, 'Für Tests ist PHP 8+ erforderlich');
  // Start each request with JIT enabled, as on affected hosts. The application
  // must disable it before routing; turn any PHP warning into a test failure.
  await writeFile(join(web, 'jit-router.php'), `<?php
ini_set('pcre.jit', '1');
set_error_handler(function ($severity, $message, $file, $line) {
    throw new ErrorException($message, 0, $severity, $file, $line);
});
register_shutdown_function(function () {
    file_put_contents(__DIR__ . '/jit-status.txt', ini_get('pcre.jit'));
});
$_SERVER['SCRIPT_NAME'] = '/index.php';
require __DIR__ . '/index.php';
`);
  const port = await new Promise((resolve, reject) => {
    const socket = net.createServer(); socket.on('error', reject);
    socket.listen(0, '127.0.0.1', () => { const p = socket.address().port; socket.close(() => resolve(p)); });
  });
  server = spawn(php, ['-d', 'error_reporting=-1', '-d', 'display_errors=1', '-S', `127.0.0.1:${port}`, '-t', web, join(web, 'jit-router.php')], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = ''; server.stderr.on('data', b => stderr += b);
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${base}/api/state`, { headers: { Authorization: `Bearer ${token}` } }); if (r.ok) { ready = true; break; } }
    catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(ready, `PHP test server not ready: ${stderr}`);
  const get = async path => fetch(base + path, /^(?:\/api\/state|\/media\/|\/demo\/)/.test(path) ? { headers: { Authorization: `Bearer ${token}` } } : {});
  const post = async (path, value, auth = true) => fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(value)
  });
  const state = await (await get('/api/state')).json();
  assert.equal(state.phase, 'idle');
  assert.equal(state.images.length, 3);
  assert.equal(state.round, 1);
  assert.equal(await readFile(join(web, 'jit-status.txt'), 'utf8'), '0', 'Application disables PCRE JIT');
  assert.equal((await post('/api/round', { round: 4 }, false)).status, 401);
  for (const round of [0, -1, 1000000, 1.5, '2', null]) assert.equal((await post('/api/round', { round })).status, 400);
  assert.equal((await (await post('/api/round', { round: 4 })).json()).round, 4);
  assert.equal((await get('/admin')).status, 401);
  assert.equal((await get(`/admin?token=${token}`)).status, 200);
  assert.equal((await get('/image-preview')).status, 401);
  const preview = await get(`/image-preview?token=${token}`);
  assert.equal(preview.status, 200);
  assert.equal(await preview.text(), await readFile(join(root, '..', 'public', 'image-preview.html'), 'utf8'));
  assert.equal((await post('/api/action', { type: 'toggle' }, false)).status, 401);
  assert.equal((await fetch(`${base}/api/action`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  assert.equal((await fetch(`${base}/api/action`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  const settings = await post('/api/settings', { mode: 'pixels', duration: 12 });
  assert.equal(settings.status, 200, await settings.text());
  const started = await (await post('/api/action', { type: 'toggle' })).json();
  assert.equal(started.phase, 'running');
  assert.equal(started.round, 4);
  const corrected = await (await post('/api/round', { round: 8 })).json();
  assert.equal(corrected.round, 8);
  for (const key of ['phase', 'seed', 'selectedId', 'startedAt']) assert.equal(corrected[key], started[key]);
  assert.deepEqual(corrected.music, started.music);
  await post('/api/round', { round: 1 });
  assert.equal(started.settings.mode, 'pixels');
  assert.equal((await post('/api/settings', { mode: 'polygons', duration: 15 })).status, 409);
  const paused = await (await post('/api/action', { type: 'toggle' })).json();
  assert.equal(paused.phase, 'paused');
  await new Promise(resolve => setTimeout(resolve, 80));
  const stillPaused = await (await get('/api/state')).json();
  assert.equal(stillPaused.elapsedMs, paused.elapsedMs);
  assert.equal((await (await post('/api/action', { type: 'toggle' })).json()).phase, 'running');
  assert.equal((await (await post('/api/action', { type: 'toggle' })).json()).phase, 'paused');
  assert.equal((await (await post('/api/action', { type: 'reveal' })).json()).phase, 'finished');
  const next = await (await post('/api/action', { type: 'next' })).json();
  assert.equal(next.phase, 'idle');
  assert.equal(next.selectedId, 'two');
  assert.equal(next.round, 2);
  assert.equal((await (await post('/api/action', { type: 'reset' })).json()).round, 2);
  const fakePng = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(20)]);
  const upload = await fetch(`${base}/api/upload?kind=image&name=Probe.png`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fakePng });
  assert.equal(upload.status, 201, await upload.text());
  const uploaded = await (await get('/api/state')).json();
  assert.equal(uploaded.images.length, 4);
  const id = uploaded.images.at(-1).id;
  assert.equal((await get(`/media/${id}`)).status, 200);
  assert.equal((await post('/api/remove', { id })).status, 200);
  assert.equal((await get(`/media/${id}`)).status, 404);
  const fakeMp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(20)]);
  await writeFile(join(privateDir, 'uploads', 'Vorhandene Musik.mp3'), fakeMp3);
  await writeFile(join(privateDir, 'uploads', 'ungueltig.mp3'), 'keine Musik');
  await mkdir(join(privateDir, 'uploads', 'verzeichnis.mp3'));
  const library = async () => (await fetch(`${base}/api/music/library`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal((await get('/api/music/library')).status, 401);
  assert.equal((await post('/api/music/select', { file: 'Vorhandene Musik.mp3' }, false)).status, 401);
  assert.deepEqual((await library()).files, [{ file: 'Vorhandene Musik.mp3', name: 'Vorhandene Musik.mp3', mime: 'audio/mpeg' }]);
  for (const file of ['../control-token.txt', '..\\\\control-token.txt', '/Vorhandene Musik.mp3', 'C:\\\\Musik.mp3', '', null]) {
    assert.equal((await post('/api/music/select', { file })).status, 400);
  }
  assert.equal((await post('/api/music/select', { file: 'ungueltig.mp3' })).status, 415);
  assert.equal((await post('/api/music/select', { file: 'fehlt.mp3' })).status, 404);
  const manualResponse = await post('/api/music/select', { file: 'Vorhandene Musik.mp3' });
  assert.equal(manualResponse.status, 200);
  const manual = (await manualResponse.json()).music;
  assert.match(manual.id, /^[a-f0-9]{32}$/);
  assert.equal(manual.name, 'Vorhandene Musik.mp3');
  assert.deepEqual(Buffer.from(await (await get(`/media/${manual.id}`)).arrayBuffer()), fakeMp3);
  assert.equal((await get('/.private/uploads/Vorhandene%20Musik.mp3')).status, 404);
  assert.equal((await (await post('/api/music/select', { file: manual.file })).json()).music.id, manual.id);
  await post('/api/action', { type: 'toggle' });
  assert.equal((await post('/api/music/select', { file: manual.file })).status, 409);
  await post('/api/action', { type: 'reset' });
  const fakeOgg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(20)]);
  const musicUpload = await fetch(`${base}/api/upload?kind=music&name=Probe.ogg`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fakeOgg });
  assert.equal(musicUpload.status, 201, await musicUpload.text());
  const musicState = await (await get('/api/state')).json();
  assert.equal(musicState.music.mime, 'audio/ogg');
  assert.deepEqual(await readFile(join(privateDir, 'uploads', manual.file)), fakeMp3);
  assert.equal((await get(`/media/${manual.id}`)).status, 404);
  assert.equal((await library()).files.find(item => item.file === musicState.music.file).name, 'Probe.ogg');
  assert.equal((await get(`/media/${musicState.music.id}`)).status, 200);
  assert.equal((await post('/api/music/remove', {})).status, 200);
  assert.equal((await get(`/media/${musicState.music.id}`)).status, 404);
  assert.deepEqual(await readFile(join(privateDir, 'uploads', musicState.music.file)), fakeOgg);
  assert.equal((await post('/api/music/select', { file: musicState.music.file })).status, 200);
  assert.equal((await post('/api/music/select', { file: manual.file })).status, 200);
  assert.deepEqual(await readFile(join(privateDir, 'uploads', musicState.music.file)), fakeOgg);
  await post('/api/action', { type: 'toggle' });
  const runningPlaylist = await (await get('/api/state')).json();
  const reorderedIds = ['three', 'one', 'two'];
  assert.equal((await post('/api/select', { id: 'three' })).status, 409);
  assert.equal((await post('/api/reorder', { ids: reorderedIds })).status, 409);
  const pausedPlaylist = await (await post('/api/action', { type: 'toggle' })).json();
  const reorderedResponse = await post('/api/reorder', { ids: reorderedIds });
  assert.equal(reorderedResponse.status, 200);
  const reorderedPlaylist = await reorderedResponse.json();
  assert.deepEqual(reorderedPlaylist.images.map(image => image.id), reorderedIds);
  for (const key of ['phase', 'elapsedMs', 'startedAt', 'seed', 'selectedId']) assert.equal(reorderedPlaylist[key], pausedPlaylist[key]);
  assert.equal(reorderedPlaylist.round, 3);
  assert.equal((await post('/api/music/remove', {})).status, 409);
  assert.equal((await post('/api/settings', { mode: 'pixels', duration: 12 })).status, 409);
  const selectedResponse = await post('/api/select', { id: 'three' });
  assert.equal(selectedResponse.status, 200);
  const selectedPlaylist = await selectedResponse.json();
  assert.equal(selectedPlaylist.phase, 'idle');
  assert.equal(selectedPlaylist.selectedId, 'three');
  assert.equal(selectedPlaylist.elapsedMs, 0);
  assert.equal(selectedPlaylist.startedAt, null);
  assert.equal(selectedPlaylist.round, 1);
  assert.deepEqual(selectedPlaylist.music, runningPlaylist.music);
  await post('/api/action', { type: 'toggle' });
  const expiring = JSON.parse(await readFile(join(privateDir, 'state.json'), 'utf8'));
  expiring.startedAt = Date.now() - 13000;
  await writeFile(join(privateDir, 'state.json'), JSON.stringify(expiring));
  const expired = await (await get('/api/state')).json();
  assert.equal(expired.phase, 'finished');
  assert.equal(expired.elapsedMs, 12000);
  const persisted = JSON.parse(await readFile(join(privateDir, 'state.json'), 'utf8'));
  assert.equal(persisted.settings.duration, 12);
  assert.doesNotMatch(stderr, /Warning:|Fatal error:|Uncaught/);
  const savedStateBytes = await readFile(join(privateDir, 'state.json'));
  const malformedState = Buffer.from('{ invalid JSON: keep these bytes');
  await writeFile(join(privateDir, 'state.json'), malformedState);
  const broken = await get('/api/state');
  assert.equal(broken.status, 500);
  assert.deepEqual(await broken.json(), { error: 'Serverfehler.' });
  assert.deepEqual(await readFile(join(privateDir, 'state.json')), malformedState);
  for (let i = 0; i < 20 && !stderr.includes('[Kotori-Klick]'); i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(stderr, /\[Kotori-Klick\].*Spielstand konnte nicht gelesen werden/);
  await writeFile(join(privateDir, 'state.json'), savedStateBytes);
  server.kill();
  await new Promise(resolve => { if (server.exitCode !== null) resolve(); else server.once('exit', resolve); });
  server = null;
  await writeFile(join(web, 'test-router.php'), "<?php $_SERVER['SCRIPT_NAME'] = '/games/kotori-klick/index.php'; require __DIR__ . '/index.php';");
  const subPort = await new Promise((resolve, reject) => {
    const socket = net.createServer(); socket.on('error', reject);
    socket.listen(0, '127.0.0.1', () => { const p = socket.address().port; socket.close(() => resolve(p)); });
  });
  server = spawn(php, ['-d', 'error_reporting=-1', '-d', 'display_errors=1', '-S', `127.0.0.1:${subPort}`, '-t', web, join(web, 'test-router.php')], { stdio: ['ignore', 'ignore', 'pipe'] });
  let subReady = false;
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`http://127.0.0.1:${subPort}/games/kotori-klick/api/state`, { headers: { Authorization: `Bearer ${token}` } }); if (r.ok) { subReady = true; break; } }
    catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(subReady, 'PHP subdirectory server not ready');
  const subBase = `http://127.0.0.1:${subPort}/games/kotori-klick/`;
  const network = await fetch(`${subBase}api/network?token=${token}`);
  assert.equal(network.status, 200);
  assert.deepEqual((await network.json()).bases, [subBase]);
  const admin = await fetch(`${subBase}admin?token=${token}`);
  assert.equal(admin.status, 200);
  const html = await admin.text();
  assert.match(html, /href="\.\/admin\.css/);
  assert.match(html, /src="\.\/admin\.js/);
  assert.equal((await fetch(`${subBase}image-preview`)).status, 401);
  const subPreview = await fetch(`${subBase}image-preview?token=${token}`);
  assert.equal(subPreview.status, 200);
  assert.equal(await subPreview.text(), await readFile(join(root, '..', 'public', 'image-preview.html'), 'utf8'));
  const subAction = await fetch(`${subBase}api/action`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ type: 'reset' }) });
  assert.equal(subAction.status, 200);
  console.log('PHP 8+ Integration: Status, Auth, Einstellungen, Runde, Upload, Medien, Persistenz, PCRE-JIT, Fehlerprotokoll und Unterordner OK');
} finally {
  if (server) { server.kill(); await new Promise(resolve => { if (server.exitCode !== null) resolve(); else server.once('exit', resolve); }); }
  const target = join(tmpdir(), 'kotori-apache-test-');
  if (web.startsWith(target) && dirname(web) === tmpdir()) await rm(web, { recursive: true, force: true });
}
