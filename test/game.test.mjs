import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game.mjs';

test('round follows playlist order and manual offset, never start or reset count', () => {
  const game = new Game({ images: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
  assert.equal(game.round, 1);
  game.action('toggle'); assert.equal(game.round, 1);
  game.action('reset'); assert.equal(game.round, 1);
  game.action('next'); assert.equal(game.round, 2);
  game.selectedId = 'c'; assert.equal(game.round, 3);
  game.selectedId = 'a'; game.roundOffset = 3;
  assert.equal(game.round, 4);
  game.action('toggle'); assert.equal(game.round, 4);
  game.action('next'); assert.equal(game.round, 5);
  game.action('reset'); assert.equal(game.round, 5);
  const restored = new Game(game.persistent()); assert.equal(restored.round, 5);
  restored.images.reverse(); assert.equal(restored.round, 5);
  restored.selectedId = 'a'; assert.equal(restored.round, 6);
});

test('pause preserves reveal progress and resume continues from it', () => {
  let now=1000; const game=new Game({settings:{mode:'polygons',duration:10},images:[{id:'a'}]},()=>now);
  game.action('toggle'); now=4500; game.action('toggle');
  assert.equal(game.phase,'paused'); assert.equal(game.snapshot().elapsedMs,3500);
  now=9000; assert.equal(game.snapshot().elapsedMs,3500);
  game.action('toggle');now=11000;assert.equal(game.snapshot().elapsedMs,5500);
});

test('finished round is fully revealed and next resets the timer and selection', () => {
  let now=0;const game=new Game({settings:{mode:'pixels',duration:5},images:[{id:'a'},{id:'b'}]},()=>now);
  game.action('toggle');now=6000;
  assert.equal(game.snapshot().phase,'finished');assert.equal(game.snapshot().elapsedMs,5000);
  game.action('next');assert.equal(game.selectedId,'b');assert.equal(game.phase,'idle');assert.equal(game.snapshot().elapsedMs,0);
});

test('manual reveal and edit lock', () => {
  const game=new Game({images:[{id:'a'}]});
  game.action('toggle');assert.throws(()=>game.editable(),{status:409});
  game.action('reveal');assert.equal(game.snapshot().elapsedMs,game.settings.duration*1000);
  game.editable();game.action('reset');assert.equal(game.phase,'idle');
});
