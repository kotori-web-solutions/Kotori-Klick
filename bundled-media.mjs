import { readFile, writeFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Distribution assets are immutable; only copies in uploads belong to the game.
export async function seedBundledMedia(bundle, uploads) {
  let raw;
  try { raw = await readFile(path.join(bundle, 'manifest.json'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  const manifest = JSON.parse(raw.replace(/^\uFEFF/, ''));
  if (manifest.version !== 1 || !Array.isArray(manifest.images) || !manifest.music) throw new Error('Ungültiges Standardmedien-Manifest.');
  const ids = new Set();
  const entries = [...manifest.images, manifest.music];
  for (const entry of entries) {
    if (!/^[a-f0-9]{32}$/.test(entry.id) || ids.has(entry.id) || !/^seed-[a-f0-9]{32}\.(jpg|png|webp|mp3)$/.test(entry.file) || !/^[a-f0-9]{64}$/.test(entry.sha256) || typeof entry.name !== 'string' || !['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg'].includes(entry.mime)) throw new Error('Ungültiger Standardmedien-Eintrag.');
    ids.add(entry.id);
    const bytes = await readFile(path.join(bundle, entry.file));
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error(`Standardmedium beschädigt: ${entry.file}`);
    const target = path.join(uploads, entry.file);
    try { await writeFile(target, bytes, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const info = await lstat(target);
      if (!info.isFile() || info.isSymbolicLink() || createHash('sha256').update(await readFile(target)).digest('hex') !== entry.sha256) throw new Error(`Standardmedium kollidiert mit vorhandener Datei: ${entry.file}`);
    }
  }
  const clean = ({ sha256, ...entry }) => entry;
  const saved = { music: clean(manifest.music) };
  // A music-only distribution keeps the game's built-in SVG demonstrations.
  if (manifest.images.length) {
    saved.images = manifest.images.map(clean);
    saved.selectedId = manifest.images[0].id;
  }
  return saved;
}
