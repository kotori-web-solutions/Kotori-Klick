import test from 'node:test';
import assert from 'node:assert/strict';
import { MusicPlayer } from '../public/music-player.js';

const flush = async () => { await Promise.resolve(); await Promise.resolve(); };
function setup() {
  let time = 0, id = 0;
  const tasks = new Map(), errors = [];
  const audio = {
    paused: true, volume: 1, muted: false, currentTime: 0, plays: 0, duration: 120, readyState: 1, loop: true,
    listeners: new Map(),
    addEventListener(type, handler) { this.listeners.set(type, handler); },
    metadata(duration) { this.duration = duration; this.readyState = 1; this.listeners.get('loadedmetadata')?.(); },
    play() { this.plays++; this.paused = false; return this.nextPlay?.() ?? Promise.resolve(); },
    pause() { this.paused = true; },
    load() { this.currentTime = 0; },
    removeAttribute() { this.src = ''; },
  };
  const player = new MusicPlayer(audio, {
    now: () => time,
    schedule: (cb, ms) => { tasks.set(++id, { at: time + ms, cb }); return id; },
    cancel: key => tasks.delete(key), onError: error => errors.push(error),
  });
  const advance = ms => {
    const end = time + ms;
    while (true) {
      const next = [...tasks].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      time = next[1].at; tasks.delete(next[0]); next[1].cb();
    }
    time = end;
  };
  const update = (playing, extra = {}) => player.update({ src: 'song.mp3', playing, volume: 0.8, ...extra });
  return { audio, player, advance, update, errors };
}

test('one-second envelopes survive polling; pause preserves position', async () => {
  const { audio, advance, update } = setup();
  update(true); await flush(); advance(500); assert.equal(audio.volume, 0.4);
  update(true); advance(500); assert.equal(audio.volume, 0.8);
  audio.currentTime = 41;
  update(false);
  for (let i = 0; i < 9; i++) { advance(100); update(false); }
  assert.equal(audio.paused, false);
  advance(99); assert.ok(audio.volume > 0); assert.equal(audio.paused, false);
  advance(1); assert.equal(audio.volume, 0); assert.equal(audio.paused, true);
  assert.equal(audio.currentTime, 41);
  update(true); await flush(); advance(500);
  assert.equal(audio.volume, 0.4); assert.equal(audio.currentTime, 41);
});

test('reset rewinds after fade and retains pending rewind through polls', async () => {
  const { audio, advance, update } = setup();
  update(true); await flush(); advance(1000); audio.currentTime = 40;
  update(false, { rewind: true }); advance(500); update(false);
  assert.equal(audio.currentTime, 40); advance(500);
  assert.equal(audio.currentTime, 0); assert.equal(audio.paused, true);
});

test('rapid restart after reset starts at zero; pause reversal uses current volume', async () => {
  const { audio, advance, update } = setup();
  update(true); await flush(); advance(1000); audio.currentTime = 50;
  update(false); advance(500); update(true); await flush();
  assert.equal(audio.volume, 0.4); advance(500); assert.ok(Math.abs(audio.volume - 0.6) < 1e-10);
  update(false, { rewind: true }); advance(200); update(true); await flush();
  assert.equal(audio.currentTime, 0); assert.equal(audio.volume, 0);
  advance(1000); assert.equal(audio.volume, 0.8);
});

test('old play promises cannot alter newer source or stop intent', async () => {
  const { audio, advance, update } = setup();
  let resolve;
  audio.nextPlay = () => new Promise(r => { resolve = r; });
  update(true); update(false); resolve(); await flush(); advance(1000);
  assert.equal(audio.paused, true); assert.equal(audio.volume, 0);
  update(true); const oldResolve = resolve;
  audio.nextPlay = undefined;
  update(true, { src: 'other.mp3' }); await flush(); advance(500);
  oldResolve(); await flush(); assert.equal(audio.volume, 0.4);
  advance(500); assert.equal(audio.volume, 0.8);
});

test('play errors report once per intent; subsequent explicit start retries', async () => {
  const { audio, update, errors } = setup();
  audio.nextPlay = () => Promise.reject(new Error('blocked'));
  update(true); await flush();
  for (let i = 0; i < 20; i++) update(true);
  assert.equal(errors.length, 1); assert.equal(audio.plays, 1);
  update(false); update(true); await flush(); assert.equal(errors.length, 2);
});

test('priming stays muted through polls, restores position and follows new intent', async () => {
  const { audio, player, update, advance } = setup();
  update(false); audio.currentTime = 31;
  let resolve;
  audio.nextPlay = () => new Promise(r => { resolve = r; });
  const prime = player.prime(); update(false); update(true);
  assert.equal(audio.muted, true); assert.equal(audio.volume, 0);
  audio.nextPlay = undefined; resolve(); await prime; await flush();
  assert.equal(audio.muted, false); assert.equal(audio.currentTime, 31);
  advance(1000); assert.equal(audio.volume, 0.8); assert.equal(audio.paused, false);
});

test('volume changes interpolate smoothly without restarting on identical updates', async () => {
  const { audio, update, advance } = setup();
  update(true); await flush(); advance(1000);
  update(true, { volume: 0.2 }); advance(500);
  assert.equal(audio.volume, 0.5);
  update(true, { volume: 0.2 }); advance(500);
  assert.ok(Math.abs(audio.volume - 0.2) < 1e-10);
});

test('seeks while disabled or paused do not start audio, playing seek preserves fade and volume', async () => {
  const { audio, update, advance } = setup();
  update(false, { seekMs: 17000 });
  assert.equal(audio.currentTime, 17); assert.equal(audio.plays, 0);
  update(true); await flush(); advance(500);
  const plays = audio.plays;
  update(true, { seekMs: 42000 });
  assert.equal(audio.currentTime, 42); assert.equal(audio.volume, 0.4); assert.equal(audio.plays, plays);
  advance(500); assert.equal(audio.volume, 0.8);
  update(false); advance(1000); update(false, { seekMs: 9000 });
  assert.equal(audio.currentTime, 9); assert.equal(audio.paused, true);
  audio.currentTime = 10; update(false); assert.equal(audio.currentTime, 10);
});

test('metadata applies latest pending target only, loops and bounds finite songs', () => {
  const { audio, update } = setup();
  audio.readyState = 0; audio.duration = NaN;
  update(false, { seekMs: 47000 }); update(false, { seekMs: 65000 }); update(false);
  assert.equal(audio.currentTime, 0);
  audio.metadata(Infinity); assert.equal(audio.currentTime, 0);
  audio.metadata(30); assert.equal(audio.currentTime, 5);
  audio.currentTime = 6; audio.metadata(30); assert.equal(audio.currentTime, 6);
  audio.loop = false; update(false, { seekMs: 65000 }); assert.equal(audio.currentTime, 30);
});

test('newer seek cancels delayed rewind; newer reset cancels pending seek', async () => {
  const { audio, update, advance } = setup();
  update(true); await flush(); advance(1000);
  update(false, { rewind: true }); advance(500);
  update(false, { seekMs: 23000 }); advance(500);
  assert.equal(audio.currentTime, 23); assert.equal(audio.paused, true);
  audio.readyState = 0; audio.duration = NaN;
  update(false, { seekMs: 45000 }); update(false, { rewind: true });
  audio.metadata(120); assert.equal(audio.currentTime, 0);
});

test('source replacement discards pending seek and priming honors newer seek', async () => {
  const { audio, player, update } = setup();
  audio.readyState = 0; audio.duration = NaN;
  update(false, { seekMs: 23000 }); update(false, { src: 'new.mp3' });
  audio.metadata(120); assert.equal(audio.currentTime, 0);
  let resolve;
  audio.nextPlay = () => new Promise(r => { resolve = r; });
  const prime = player.prime();
  player.update({ src: 'new.mp3', seekMs: 36000 });
  resolve(); await prime;
  assert.equal(audio.currentTime, 36); assert.equal(audio.paused, true);
});
