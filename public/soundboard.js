/** Approved local quiz cues. Only the technician page loads audio. */
export class Soundboard {
  constructor({ contextFactory = () => new (window.AudioContext || window.webkitAudioContext)(), request = url => fetch(url) } = {}) {
    Object.assign(this, { contextFactory, request });
    this.context = null;
    this.encoded = new Map();
    this.decoded = new Map();
    this.voice = null;
    this.generation = 0;
  }

  data(kind) {
    if (!['wrong', 'right'].includes(kind)) throw new Error('Unbekannter Signalton.');
    if (!this.encoded.has(kind)) {
      const name = kind === 'right' ? 'ding-ding-ding' : 'moeop';
      const pending = this.request(new URL(`./assets/sounds/${name}.wav?v=1.5.0`, import.meta.url)).then(response => {
        if (!response.ok) throw new Error('Signalton konnte nicht geladen werden.');
        return response.arrayBuffer();
      });
      this.encoded.set(kind, pending);
      pending.catch(() => { if (this.encoded.get(kind) === pending) this.encoded.delete(kind); });
    }
    return this.encoded.get(kind);
  }

  preload() { return Promise.all(['wrong', 'right'].map(kind => this.data(kind))); }

  async play(kind) {
    if (!['wrong', 'right'].includes(kind)) throw new Error('Unbekannter Signalton.');
    const generation = ++this.generation;
    const context = this.context ||= this.contextFactory();
    // Resume synchronously in the button gesture, before waiting for file decoding.
    const resumed = context.resume();
    if (!this.decoded.has(kind)) {
      const pending = this.data(kind).then(bytes => context.decodeAudioData(bytes.slice(0)));
      this.decoded.set(kind, pending);
      pending.catch(() => { if (this.decoded.get(kind) === pending) this.decoded.delete(kind); });
    }
    const [, buffer] = await Promise.all([resumed, this.decoded.get(kind)]);
    if (generation !== this.generation) return false;
    const now = context.currentTime;
    if (this.voice) {
      this.voice.output.gain.cancelScheduledValues(now);
      this.voice.output.gain.setTargetAtTime(0, now, 0.008);
      try { this.voice.source.stop(now + 0.03); } catch { /* Already ended. */ }
    }
    const output = context.createGain();
    output.gain.value = 0.85;
    output.connect(context.destination);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(output);
    const voice = this.voice = { source, output };
    source.onended = () => {
      source.disconnect();
      output.disconnect();
      if (this.voice === voice) this.voice = null;
    };
    source.start();
    return true;
  }
}
