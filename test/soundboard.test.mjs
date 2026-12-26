import test from 'node:test';
import assert from 'node:assert/strict';
import { Soundboard } from '../public/soundboard.js';

function setup() {
  const sources = [], requests = [];
  let contexts = 0, decodes = 0;
  const context = {
    currentTime: 5, destination: {}, resume: async () => {},
    decodeAudioData: async bytes => { decodes++; return { bytes }; },
    createGain: () => ({ gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} }),
    createBufferSource() {
      const source = { connect() {}, disconnect() {}, start() { this.started = true; }, stop(time) { this.stopped = time; } };
      sources.push(source);
      return source;
    },
  };
  const soundboard = new Soundboard({
    contextFactory: () => { contexts++; return context; },
    request: async url => { requests.push(url.pathname); return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) }; },
  });
  return { soundboard, sources, requests, context, counts: () => ({ contexts, decodes }) };
}

test('preloading needs no audio context; repeated cues reuse decoded approved files', async () => {
  const { soundboard, requests, counts } = setup();
  await soundboard.preload();
  assert.equal(counts().contexts, 0);
  assert.deepEqual(requests.map(url => url.split('/').pop()).sort(), ['ding-ding-ding.wav', 'moeop.wav']);
  await soundboard.play('right');
  await soundboard.play('right');
  assert.deepEqual(counts(), { contexts: 1, decodes: 1 });
  assert.equal(requests.length, 2);
});

test('latest cue wins while decoding and a new cue gently stops its predecessor', async () => {
  const { soundboard, sources, context } = setup();
  const resolvers = [];
  context.decodeAudioData = () => new Promise(resolve => resolvers.push(resolve));
  const old = soundboard.play('wrong');
  const recent = soundboard.play('right');
  for (let i = 0; i < 6; i++) await Promise.resolve();
  resolvers[1]({ cue: 'right' });
  assert.equal(await recent, true);
  resolvers[0]({ cue: 'wrong' });
  assert.equal(await old, false);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].buffer.cue, 'right');
  await soundboard.play('wrong');
  assert.equal(sources[0].stopped, 5.03);
  assert.equal(sources[1].buffer.cue, 'wrong');
});

test('a failed preload retries on the next click', async () => {
  const { soundboard } = setup();
  let failures = 1;
  soundboard.request = async () => ({ ok: failures-- <= 0, arrayBuffer: async () => new ArrayBuffer(4) });
  await assert.rejects(soundboard.data('right'), /geladen/);
  assert.equal(await soundboard.play('right'), true);
});
