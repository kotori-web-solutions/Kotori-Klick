/** One audio element, with intent-driven fades that survive frequent state polling. */
export class MusicPlayer {
  constructor(audio, { fadeMs = 1000, onError = () => {}, now = () => performance.now(), schedule = (cb, ms) => setTimeout(cb, ms), cancel = clearTimeout } = {}) {
    Object.assign(this, { audio, fadeMs, onError, now, schedule, cancel });
    this.src = null;
    this.playing = false;
    this.volume = 1;
    this.pendingRewind = false;
    this.pendingSeek = null;
    this.positionRevision = 0;
    this.generation = 0;
    this.timer = null;
    this.fade = null;
    this.priming = null;
    audio.volume = 0;
    audio.addEventListener('loadedmetadata', () => this.applySeek());
  }

  update({ src = null, playing = false, volume = 1, rewind = false, seekMs = null }) {
    volume = Math.max(0, Math.min(1, Number(volume) || 0));
    playing = Boolean(src && playing);
    const sourceChanged = src !== this.src;
    const changed = playing !== this.playing;
    const volumeChanged = volume !== this.volume;
    if (sourceChanged) {
      this.generation++;
      this.stopFade();
      this.audio.pause();
      this.audio.volume = 0;
      this.src = src;
      if (src) this.audio.src = src;
      else this.audio.removeAttribute('src');
      this.pendingRewind = false;
      this.pendingSeek = null;
      this.audio.load();
      this.positionRevision++;
    }
    this.playing = playing;
    this.volume = volume;
    if (rewind) {
      this.pendingRewind = true;
      this.pendingSeek = null;
      this.positionRevision++;
    }
    if (seekMs !== null && Number.isFinite(seekMs) && seekMs >= 0) {
      this.pendingRewind = false;
      this.pendingSeek = seekMs / 1000;
      this.positionRevision++;
      this.applySeek();
    }
    if (this.priming) return;
    if (sourceChanged || changed || (playing && this.pendingRewind)) {
      this.generation++;
      this.reconcile();
    } else if (playing && volumeChanged && !this.audio.paused) {
      this.fadeTo(volume);
    } else if (!playing && rewind && this.audio.paused) {
      this.rewind();
    }
  }

  applySeek() {
    if (this.pendingSeek === null || this.priming) return;
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0 || this.audio.readyState < 1) return;
    const target = this.audio.loop ? this.pendingSeek % duration : Math.min(this.pendingSeek, duration);
    try { this.audio.currentTime = target; this.pendingSeek = null; } catch { /* Retry with metadata. */ }
  }

  rewind() {
    this.pendingSeek = 0;
    this.pendingRewind = false;
    this.applySeek();
  }

  reconcile() {
    if (!this.playing) {
      this.fadeTo(0, true);
      return;
    }
    if (this.pendingRewind) {
      this.stopFade();
      this.audio.pause();
      this.audio.volume = 0;
      this.rewind();
    }
    this.stopFade();
    const generation = this.generation;
    // Calling play again is intentional: a prior play promise can still be pending.
    let promise;
    try { promise = this.audio.play(); } catch (error) { this.playError(error, generation); return; }
    Promise.resolve(promise).then(() => {
      if (generation === this.generation && this.playing && !this.priming) this.fadeTo(this.volume);
    }, error => this.playError(error, generation));
  }

  playError(error, generation) {
    if (generation !== this.generation || error?.name === 'AbortError') return;
    this.stopFade();
    this.audio.volume = 0;
    this.audio.pause();
    this.onError(error);
  }

  stopFade() {
    if (this.fade) this.sampleFade();
    if (this.timer !== null) this.cancel(this.timer);
    this.timer = null;
    this.fade = null;
  }

  sampleFade() {
    const f = this.fade;
    const progress = Math.min(1, Math.max(0, (this.now() - f.start) / this.fadeMs));
    this.audio.volume = f.from + (f.to - f.from) * progress;
    return progress;
  }

  fadeTo(to, stop = false) {
    if (this.fade?.to === to && this.fade.stop === stop) return;
    this.stopFade();
    const finish = () => {
      this.audio.volume = to;
      this.fade = null;
      this.timer = null;
      if (stop) {
        this.audio.pause();
        if (this.pendingRewind) this.rewind();
      }
    };
    if (this.audio.volume === to || this.fadeMs <= 0) {
      this.audio.volume = to;
      finish();
      return;
    }
    this.fade = { from: this.audio.volume, to, start: this.now(), stop };
    const tick = () => {
      if (this.sampleFade() >= 1) finish();
      else this.timer = this.schedule(tick, Math.min(25, this.fadeMs - (this.now() - this.fade.start)));
    };
    this.timer = this.schedule(tick, Math.min(25, this.fadeMs));
  }

  async prime() {
    if (this.priming) return this.priming;
    if (!this.src || this.playing) return;
    const source = this.src;
    const position = this.audio.currentTime;
    const positionRevision = this.positionRevision;
    const muted = this.audio.muted;
    this.stopFade();
    this.audio.volume = 0;
    this.audio.muted = true;
    // Install the guard before play(), including when a fake/platform play throws.
    let finish;
    this.priming = new Promise(resolve => { finish = resolve; });
    const pending = this.priming;
    try { await this.audio.play(); } catch (error) {
      if (error?.name !== 'AbortError') this.onError(error);
    } finally {
      this.audio.pause();
      if (source === this.src && positionRevision === this.positionRevision) {
        try { this.audio.currentTime = position; } catch { /* Not seekable yet. */ }
      }
      this.audio.muted = muted;
      this.priming = null;
      this.applySeek();
      this.generation++;
      this.reconcile();
      finish();
    }
    return pending;
  }
}
