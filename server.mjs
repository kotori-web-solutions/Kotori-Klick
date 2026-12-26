import http from 'node:http';
import { readFile, writeFile, mkdir, unlink, stat, lstat, readdir, rename } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { Game } from './game.mjs';
import { seedBundledMedia } from './bundled-media.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, 'data');
const uploadDir = path.join(dataDir, 'uploads');
const dataFile = path.join(dataDir, 'state.json');
const tokenFile = path.join(dataDir, 'control-token.txt');
const publicDir = path.join(root, 'public');
const port = Number(process.env.PORT || 4177);
const host = process.env.HOST || '0.0.0.0';
await mkdir(uploadDir, { recursive: true });
let saved;
let isNew = false;
try { saved = JSON.parse(await readFile(dataFile, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT') throw error;
  isNew = true;
  saved = await seedBundledMedia(path.join(root, 'bundled-media'), uploadDir);
}
const token = (await readFile(tokenFile, 'utf8').catch(() => '')).trim() || randomBytes(24).toString('hex');
await writeFile(tokenFile, token, { mode: 0o600 });
const game = new Game(saved);
const clients = new Set();
let writeQueue = Promise.resolve();

function persist() {
  const value = JSON.stringify(game.persistent(), null, 2);
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    const temp = `${dataFile}.tmp`;
    await writeFile(temp, value);
    await rename(temp, dataFile);
  });
  return writeQueue;
}
if (isNew) await persist();

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(value));
}

function error(res, status, message) { json(res, status, { error: message }); }
function authorized(req, url) { return req.headers.authorization === `Bearer ${token}` || url.searchParams.get('token') === token; }
function requireAdmin(req, res, url) { if (!authorized(req, url)) { error(res, 401, 'Technikzugang erforderlich.'); return false; } return true; }
function body(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) { reject(Object.assign(new Error('Datei zu groß.'), { status: 413 })); req.destroy(); }
      else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function objectBody(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw Object.assign(new Error('JSON erwartet.'), { status: 415 });
  try { return JSON.parse((await body(req, 32_768)).toString('utf8')); }
  catch { throw Object.assign(new Error('Ungültiges JSON.'), { status: 400 }); }
}
const imageTypes = [
  { mime: 'image/png', ext: 'png', test: b => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) },
  { mime: 'image/jpeg', ext: 'jpg', test: b => b.length > 3 && b[0] === 255 && b[1] === 216 && b[2] === 255 },
  { mime: 'image/webp', ext: 'webp', test: b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  { mime: 'image/gif', ext: 'gif', test: b => ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6)) }
];
const musicTypes = [
  { mime: 'audio/mpeg', ext: 'mp3', test: b => b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224) },
  { mime: 'audio/ogg', ext: 'ogg', test: b => b.toString('ascii', 0, 4) === 'OggS' },
  { mime: 'audio/wav', ext: 'wav', test: b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE' }
];
const safeName = input => String(input || 'Datei').replace(/[\x00-\x1f<>]/g, '').slice(0, 100);
async function libraryMusic(file) {
  if (typeof file !== 'string' || !file || file !== path.basename(file) || /[\\/:\x00-\x1f]/.test(file)) throw Object.assign(new Error('Ungültiger Dateiname.'), { status: 400 });
  const type = musicTypes.find(item => item.ext === path.extname(file).slice(1).toLowerCase());
  if (!type) throw Object.assign(new Error('Dateiformat nicht unterstützt.'), { status: 415 });
  const fullPath = path.join(uploadDir, file);
  const info = await lstat(fullPath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || info.size > 50_000_000) throw Object.assign(new Error('Musikdatei nicht gefunden.'), { status: 404 });
  const buffer = await readFile(fullPath);
  if (!type.test(buffer)) throw Object.assign(new Error('Dateiformat nicht unterstützt.'), { status: 415 });
  return { file, name: game.music?.file === file ? game.music.name : file, mime: type.mime };
}
function broadcast() {
  const value = `data: ${JSON.stringify(game.snapshot())}\n\n`;
  for (const res of clients) { try { res.write(value); } catch { clients.delete(res); } }
}
function localAddresses() {
  const addresses = new Set(['localhost']);
  for (const entries of Object.values(os.networkInterfaces())) for (const item of entries || []) if (item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')) addresses.add(item.address);
  return [...addresses];
}
async function serveFile(res, fullPath, type, rangeHeader) {
  let info;
  try { info = await stat(fullPath); if (!info.isFile()) throw new Error('Not a file'); }
  catch { return error(res, 404, 'Datei nicht gefunden.'); }
  const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': info.size, 'cache-control': type.startsWith('image/') || type.startsWith('audio/') ? 'public, max-age=3600' : 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'" };
  let range;
  if (rangeHeader !== undefined) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    let start, end;
    if (match && (match[1] || match[2])) {
      if (match[1]) { start = Number(match[1]); end = match[2] ? Number(match[2]) : info.size - 1; }
      else { const suffix = Number(match[2]); if (Number.isSafeInteger(suffix) && suffix > 0) { start = Math.max(0, info.size - suffix); end = info.size - 1; } }
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= info.size || end < start) {
      res.writeHead(416, { 'content-range': `bytes */${info.size}`, 'accept-ranges': 'bytes', 'content-length': 0 }); res.end(); return;
    }
    end = Math.min(end, info.size - 1);
    range = { start, end };
    headers['content-range'] = `bytes ${start}-${end}/${info.size}`;
    headers['content-length'] = end - start + 1;
  }
  res.writeHead(range ? 206 : 200, headers);
  const stream = createReadStream(fullPath, range); stream.on('error', () => res.destroy()); stream.pipe(res);
}

export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  try {
    if (req.method === 'GET' && ['/', '/admin', '/image-preview'].includes(pathname)) {
      if (pathname !== '/' && !requireAdmin(req, res, url)) return;
      return serveFile(res, path.join(publicDir, pathname === '/' ? 'stage.html' : `${pathname.slice(1)}.html`), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && (/^\/(stage|admin|image-preview)\.(js|css)$/.test(pathname) || ['/transport.js', '/music-player.js', '/soundboard.js', '/typography.css'].includes(pathname))) {
      const ext = path.extname(pathname);
      return serveFile(res, path.join(publicDir, pathname.slice(1)), ext === '.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8');
    }
    if (req.method === 'GET' && pathname === '/assets/kotori-klick.svg') return serveFile(res, path.join(publicDir, 'assets', 'kotori-klick.svg'), 'image/svg+xml');
    if (req.method === 'GET' && /^\/assets\/sounds\/(ding-ding-ding|moeop)\.wav$/.test(pathname)) return serveFile(res, path.join(publicDir, pathname.slice(1)), 'audio/wav', req.headers.range);
    if (req.method === 'GET' && /^\/assets\/fonts\/lato-(regular|semibold|bold|black)\.ttf$/.test(pathname)) return serveFile(res, path.join(publicDir, pathname.slice(1)), 'font/ttf');
    if (req.method === 'GET' && pathname === '/api/state') return json(res, 200, game.snapshot());
    if (req.method === 'GET' && pathname === '/api/network') { if (!requireAdmin(req, res, url)) return; return json(res, 200, { addresses: localAddresses(), port }); }
    if (req.method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(game.snapshot())}\n\n`);
      clients.add(res);
      res.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && pathname.startsWith('/media/')) {
      const id = pathname.slice('/media/'.length);
      const file = [...game.images, game.music].filter(Boolean).find(item => item.id === id);
      if (!file) return error(res, 404, 'Datei nicht gefunden.');
      return serveFile(res, path.join(uploadDir, file.file), file.mime, req.headers.range);
    }
    if (req.method === 'GET' && /^\/demo\/(one|two|three)\.svg$/.test(pathname)) return serveFile(res, path.join(publicDir, pathname.slice(1)), 'image/svg+xml');
    if (pathname.startsWith('/api/') && !requireAdmin(req, res, url)) return;
    if (req.method === 'POST' && pathname === '/api/seek') {
      const value = await objectBody(req);
      const snapshot = game.seek(value.elapsedMs);
      await persist(); broadcast(); return json(res, 200, snapshot);
    }
    if (req.method === 'POST' && pathname === '/api/round') {
      const value = await objectBody(req);
      if (!Number.isInteger(value.round) || value.round < 1 || value.round > 999999) throw Object.assign(new Error('Bitte eine Rundennummer zwischen 1 und 999999 wählen.'), { status: 400 });
      game.roundOffset = value.round - (game.images.findIndex(item => item.id === game.selectedId) + 1);
      await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    if (req.method === 'GET' && pathname === '/api/music/library') {
      const files = [];
      for (const file of await readdir(uploadDir)) {
        try { files.push(await libraryMusic(file)); } catch {}
      }
      files.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      return json(res, 200, { files });
    }
    if (req.method === 'POST' && pathname === '/api/music/select') {
      game.editable(); const value = await objectBody(req);
      const selected = await libraryMusic(value.file); game.editable();
      game.music = { ...selected, id: game.music?.file === selected.file ? game.music.id : randomUUID() };
      await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/action') {
      const value = await objectBody(req);
      const snapshot = game.action(value.type);
      if (value.type === 'next') await persist();
      broadcast(); return json(res, 200, snapshot);
    }
    if (req.method === 'POST' && pathname === '/api/settings') {
      game.editable(); const value = await objectBody(req); game.editable();
      if (!['polygons', 'pixels'].includes(value.mode) || !Number.isInteger(value.duration) || value.duration < 5 || value.duration > 300) throw Object.assign(new Error('Bitte Modus und 5–300 Sekunden wählen.'), { status: 400 });
      game.settings.mode = value.mode; game.settings.duration = value.duration;
      game.phase = 'idle'; game.elapsedMs = 0;
      await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/select') {
      game.editable(true); const value = await objectBody(req); game.editable(true);
      if (!game.images.some(item => item.id === value.id)) throw Object.assign(new Error('Bild nicht gefunden.'), { status: 404 });
      game.selectedId = value.id; game.phase = 'idle'; game.elapsedMs = 0; game.startedAt = null; game.seed = randomUUID();
      await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/reorder') {
      game.editable(true); const value = await objectBody(req); game.editable(true);
      if (!Array.isArray(value.ids) || value.ids.length !== game.images.length || new Set(value.ids).size !== value.ids.length || !value.ids.every(id => game.images.some(item => item.id === id))) throw Object.assign(new Error('Ungültige Reihenfolge.'), { status: 400 });
      game.images = value.ids.map(id => game.images.find(item => item.id === id));
      await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/remove') {
      game.editable(); const value = await objectBody(req); game.editable();
      const index = game.images.findIndex(item => item.id === value.id);
      if (index < 0) throw Object.assign(new Error('Bild nicht gefunden.'), { status: 404 });
      const [removed] = game.images.splice(index, 1);
      if (game.selectedId === removed.id) game.selectedId = game.images[0]?.id || null;
      game.phase = 'idle'; game.elapsedMs = 0;
      await persist(); broadcast(); if (removed.file) await unlink(path.join(uploadDir, removed.file)).catch(() => {});
      return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/upload') {
      game.editable();
      const kind = url.searchParams.get('kind');
      if (!['image', 'music'].includes(kind)) throw Object.assign(new Error('Uploadart fehlt.'), { status: 400 });
      const buffer = await body(req, kind === 'image' ? 25_000_000 : 50_000_000); game.editable();
      const found = (kind === 'image' ? imageTypes : musicTypes).find(t => t.test(buffer));
      if (!found) throw Object.assign(new Error('Dateiformat nicht unterstützt.'), { status: 415 });
      const id = randomUUID(); const file = `${id}.${found.ext}`;
      await writeFile(path.join(uploadDir, file), buffer, { flag: 'wx' });
      const entry = { id, name: safeName(url.searchParams.get('name') || 'Datei'), file, mime: found.mime };
      if (kind === 'image') { game.images.push(entry); if (!game.selectedId) game.selectedId = id; }
      else { game.music = entry; }
      await persist(); broadcast();
      return json(res, 201, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/music/remove') {
      game.editable(); game.music = null;
      await persist(); broadcast();
      return json(res, 200, game.snapshot());
    }
    if (req.method === 'POST' && pathname === '/api/volume') {
      const value = await objectBody(req);
      if (typeof value.volume !== 'number' || value.volume < 0 || value.volume > 1) throw Object.assign(new Error('Ungültige Lautstärke.'), { status: 400 });
      game.settings.musicVolume = value.volume; await persist(); broadcast(); return json(res, 200, game.snapshot());
    }
    return error(res, 404, 'Nicht gefunden.');
  } catch (err) {
    if (!res.headersSent && !res.destroyed) error(res, err.status || 500, err.status ? err.message : 'Serverfehler.');
    if (!err.status) console.error(err);
  }
});

setInterval(broadcast, 500).unref();
server.on('error', async err => {
  process.exitCode = 1;
  if (err.code !== 'EADDRINUSE') {
    console.error(`Kotori-Klick konnte nicht gestartet werden: ${err.message}`);
    return;
  }
  const address = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const base = `http://${address.includes(':') ? `[${address}]` : address}:${port}`;
  let alreadyRunning = false;
  try {
    const response = await fetch(`${base}/api/network`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(2000)
    });
    const info = await response.json();
    alreadyRunning = response.ok && info.port === port && Array.isArray(info.addresses);
  } catch {}
  if (alreadyRunning) {
    console.error(`Kotori-Klick läuft bereits auf Port ${port}. Ein zweiter Start ist nicht nötig.\n`);
    console.error(`Bühne:   ${base}/`);
    console.error(`Technik: ${base}/admin?token=${token}\n`);
    console.error('Öffne diese Adressen im Browser. Zum Neustarten zuerst das bisherige Serverfenster mit Strg+C beenden.');
  } else {
    console.error(`Port ${port} ist bereits durch ein anderes Programm belegt.`);
    console.error('Beende das betreffende Programm oder wähle einen anderen Port.');
    console.error('In PowerShell zum Beispiel: $env:PORT=4178; .\\start.cmd');
  }
});
if (process.env.NODE_ENV !== 'test') server.listen(port, host, () => {
  const addresses = localAddresses();
  console.log(`Kotori-Klick läuft auf Port ${port}.\n`);
  for (const address of addresses) {
    const base = `http://${address}:${port}`;
    console.log(`Bühne:   ${base}/`);
    console.log(`Technik: ${base}/admin?token=${token}\n`);
  }
});
