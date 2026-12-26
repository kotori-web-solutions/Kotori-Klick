import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game.mjs';

test('seeking changes reveal time without changing image, round or reveal seed', () => {
  let now = 1000;
  const game = new Game({}, () => now);
  const original = game.snapshot();
  const paused = game.seek(12000);
  assert.equal(paused.phase, 'paused');
  assert.equal(paused.elapsedMs, 12000);
  assert.equal(paused.seekRevision, 1);
  now += 2000;
  assert.equal(game.snapshot().elapsedMs, 12000);
  game.action('toggle');
  now += 3000;
  const running = game.seek(5000);
  assert.equal(running.phase, 'running');
  assert.equal(running.elapsedMs, 5000);
  now += 1500;
  assert.equal(game.snapshot().elapsedMs, 6500);
  for (const key of ['selectedId', 'round', 'seed']) assert.equal(running[key], original[key]);
  assert.deepEqual(running.music, original.music);
  assert.equal(game.snapshot().seekRevision, 2);
  assert.equal(game.snapshot().seekRevision, 2);
});

test('seek to the end finishes; seeking back pauses and reset keeps numbering', () => {
  const game = new Game();
  assert.equal(game.seek(45000).phase, 'finished');
  assert.equal(game.seek(0).phase, 'paused');
  const revision = game.snapshot().seekRevision;
  game.action('reset');
  assert.equal(game.snapshot().seekRevision, revision);
  assert.equal(game.snapshot().elapsedMs, 0);
  assert.equal(game.snapshot().round, 1);
  game.action('next');
  assert.equal(game.snapshot().round, 2);
  assert.equal(game.snapshot().seekRevision, revision);
  assert.equal(new Game(game.persistent()).snapshot().seekRevision, revision);
});

test('seek rejects invalid targets and missing images without changing intent', () => {
  const game = new Game();
  const before = game.snapshot();
  for (const target of [-1, 45001, 1.5, '1000', null, undefined, Infinity, NaN]) {
    assert.throws(() => game.seek(target), error => error.status === 400);
  }
  assert.equal(game.snapshot().seekRevision, before.seekRevision);
  assert.equal(game.phase, before.phase);
  const empty = new Game({ images: [] });
  assert.throws(() => empty.seek(0), error => error.status === 409);
});
