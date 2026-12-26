import { randomUUID } from 'node:crypto';

export const DEFAULTS = Object.freeze({ mode: 'polygons', duration: 45, musicVolume: 0.6 });

export class Game {
  constructor(saved = {}, now = () => Date.now()) {
    this.now = now;
    this.settings = { ...DEFAULTS, ...(saved.settings || {}) };
    this.images = Array.isArray(saved.images) ? saved.images : [
      { id: 'one', name: 'Leuchtturm', mime: 'image/svg+xml' },
      { id: 'two', name: 'Heißluftballon', mime: 'image/svg+xml' },
      { id: 'three', name: 'Fahrrad', mime: 'image/svg+xml' }
    ];
    this.music = saved.music || null;
    this.selectedId = this.images.some(item => item.id === saved.selectedId) ? saved.selectedId : this.images[0]?.id || null;
    this.phase = 'idle';
    this.elapsedMs = 0;
    this.startedAt = null;
    this.roundOffset = Number.isSafeInteger(saved.roundOffset) ? saved.roundOffset : 0;
    this.seekRevision = Number.isSafeInteger(saved.seekRevision) ? saved.seekRevision : 0;
    this.seed = randomUUID();
  }

  get elapsed() {
    return Math.min(this.settings.duration * 1000, this.elapsedMs + (this.phase === 'running' ? this.now() - this.startedAt : 0));
  }

  get round() {
    return Math.max(1, this.images.findIndex(item => item.id === this.selectedId) + 1 + this.roundOffset);
  }

  settle() {
    if (this.phase === 'running' && this.elapsed >= this.settings.duration * 1000) {
      this.elapsedMs = this.settings.duration * 1000;
      this.startedAt = null;
      this.phase = 'finished';
      return true;
    }
    return false;
  }

  snapshot() {
    this.settle();
    return {
      settings: this.settings,
      images: this.images,
      music: this.music,
      selectedId: this.selectedId,
      image: this.images.find(item => item.id === this.selectedId) || null,
      phase: this.phase,
      elapsedMs: this.elapsed,
      serverNow: this.now(),
      startedAt: this.startedAt,
      round: this.round,
      seed: this.seed,
      seekRevision: this.seekRevision
    };
  }

  editable(allowPaused = false) {
    if (this.phase === 'running' || (this.phase === 'paused' && !allowPaused)) throw Object.assign(new Error('Runde zuerst zurücksetzen.'), { status: 409 });
  }

  seek(elapsedMs) {
    const total = this.settings.duration * 1000;
    if (!Number.isInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > total) throw Object.assign(new Error('Ungültiger Zeitpunkt.'), { status: 400 });
    if (!this.images.some(item => item.id === this.selectedId)) throw Object.assign(new Error('Bitte zuerst ein Bild auswählen.'), { status: 409 });
    this.settle();
    const running = this.phase === 'running';
    this.elapsedMs = elapsedMs;
    this.phase = elapsedMs === total ? 'finished' : running ? 'running' : 'paused';
    this.startedAt = this.phase === 'running' ? this.now() : null;
    this.seekRevision++;
    return this.snapshot();
  }

  action(type) {
    switch (type) {
      case 'toggle':
        if (this.phase === 'running') {
          this.elapsedMs = this.elapsed;
          this.startedAt = null;
          this.phase = 'paused';
        } else if (this.phase === 'idle' || this.phase === 'paused') {
          if (!this.selectedId) throw Object.assign(new Error('Bitte zuerst ein Bild auswählen.'), { status: 409 });
          if (this.phase === 'idle') { this.seed = randomUUID(); }
          this.startedAt = this.now();
          this.phase = 'running';
        }
        break;
      case 'reset':
        this.phase = 'idle'; this.elapsedMs = 0; this.startedAt = null; this.seed = randomUUID();
        break;
      case 'reveal':
        if (!this.selectedId || this.phase === 'idle') throw Object.assign(new Error('Keine laufende Runde.'), { status: 409 });
        this.phase = 'finished'; this.elapsedMs = this.settings.duration * 1000; this.startedAt = null;
        break;
      case 'next': {
        this.phase = 'idle'; this.elapsedMs = 0; this.startedAt = null; this.seed = randomUUID();
        if (this.images.length) {
          const i = this.images.findIndex(item => item.id === this.selectedId);
          this.selectedId = this.images[(i + 1) % this.images.length].id;
        }
        break;
      }
      default: throw Object.assign(new Error('Unbekannte Aktion.'), { status: 400 });
    }
    return this.snapshot();
  }

  persistent() {
    return { settings: this.settings, images: this.images, music: this.music, selectedId: this.selectedId, roundOffset: this.roundOffset, seekRevision: this.seekRevision };
  }
}
