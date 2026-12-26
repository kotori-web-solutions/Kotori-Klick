"""Render original quiz-show sound previews (no samples or external assets).

Requires Python 3 and NumPy. Run from any directory; writes only into
.packaging/sound-previews. Deterministic 48 kHz, 16-bit stereo PCM WAV output.
"""
from pathlib import Path
import json
import wave

import numpy as np


SR = 48000
OUT = Path(__file__).resolve().parents[1] / ".packaging" / "sound-previews"
RNG = np.random.default_rng(20261025)


def lowpass(signal, cutoff):
    coefficient = 1 - np.exp(-2 * np.pi * cutoff / SR)
    result = np.empty_like(signal)
    previous = 0.0
    for i, sample in enumerate(signal):
        previous += coefficient * (sample - previous)
        result[i] = previous
    return result


def bandpass(signal, low, high):
    return lowpass(signal - lowpass(signal, low), high)


def room(dry):
    """Short stereo room: clear direct sound, scattered damped reflections."""
    stereo = np.column_stack((dry.copy(), dry.copy()))
    for channel in range(2):
        for delay, gain in [(0.011, .065), (.023, .053), (.037, .041),
                            (.053, .030), (.073, .020), (.101, .012)]:
            shift = round((delay + channel * .0031) * SR)
            reflected = lowpass(dry, 4400)
            stereo[shift:, channel] += gain * reflected[:-shift]
    return stereo


def correct():
    t = np.arange(round(2.15 * SR)) / SR
    sound = np.zeros_like(t)
    # An electromechanical bell: inharmonic resonant modes and a felt/metal
    # hammer transient. Each strike re-excites the still-ringing bell.
    modes = [(1, 1, .45), (2.013, .34, .30), (2.756, .28, .25),
             (4.071, .13, .14), (5.414, .085, .105), (7.23, .035, .065)]
    for onset, force, tuning in [(0.025, .96, 1), (.255, 1, 1.002),
                                  (.485, 1.04, 1.004)]:
        age = np.maximum(t - onset, 0)
        active = t >= onset
        strike = np.zeros_like(t)
        for ratio, gain, decay in modes:
            phase = RNG.uniform(-.15, .15)
            strike += gain * np.sin(2 * np.pi * 1155 * tuning * ratio * age + phase) * np.exp(-age / decay)
        attack = 1 - np.exp(-age / .0007)
        # The attack has a small mechanical thud underneath its bright click.
        noise = bandpass(RNG.normal(size=len(t)), 2100, 11000)
        strike += .22 * noise * np.exp(-age / .0025)
        strike += .11 * np.sin(2 * np.pi * 330 * age) * np.exp(-age / .012)
        sound += force * active * attack * strike
    return room(sound)


def wrong():
    t = np.arange(round(1.25 * SR)) / SR
    age = np.maximum(t - .025, 0)
    # Two beating reed/armature voices, with a small sag under load. A broad
    # fixed formant creates the recognisable nasal, brassy "moeop" character.
    frequency = 153 - 9 * (1 - np.exp(-age / .16)) - 4 * np.clip((age - .49) / .30, 0, 1)
    frequency += .45 * np.sin(2 * np.pi * 29 * age)
    phase = 2 * np.pi * np.cumsum(frequency) / SR
    body = np.zeros_like(t)
    for detune, level in [(1, 1), (1.026, .42)]:
        voice = np.zeros_like(t)
        for harmonic in range(1, 31):
            hz = harmonic * 146
            formant = .45 + 2.0 * np.exp(-.5 * ((hz - 850) / 280) ** 2) + .8 * np.exp(-.5 * ((hz - 1900) / 500) ** 2)
            gain = formant / harmonic ** 1.05 * (1 if harmonic % 2 else .62)
            voice += gain * np.sin(harmonic * phase * detune + .12 * harmonic)
        body += level * voice
    body = np.tanh(body * 1.4)
    body = lowpass(lowpass(body, 3600), 3600)
    attack = (1 - np.exp(-age / .008)) ** 2
    release = .5 * (1 + np.cos(np.pi * np.clip((age - .62) / .18, 0, 1)))
    envelope = (t >= .025) * attack * release
    body *= envelope * (.96 + .04 * np.sin(2 * np.pi * 58 * age))
    return room(body)


def save(name, audio, target_rms):
    audio -= audio.mean(axis=0)
    # Active-region RMS matching, then peak-safe scaling. No dynamics pumping.
    active = np.max(np.abs(audio), axis=1) > np.max(np.abs(audio)) * .02
    active_rms = np.sqrt(np.mean(audio[active] ** 2))
    audio *= min(target_rms / active_rms, .88 / np.max(np.abs(audio)))
    fade = round(.018 * SR)
    audio[:fade] *= np.linspace(0, 1, fade)[:, None]
    audio[-fade:] *= np.linspace(1, 0, fade)[:, None]
    # Seeded triangular dither; force digital silence at the file boundaries.
    dither = (RNG.random(audio.shape) - RNG.random(audio.shape)) / 32768
    pcm = np.round(np.clip(audio + dither, -1, 1) * 32767).astype("<i2")
    pcm[0] = pcm[-1] = 0
    path = OUT / name
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(2)
        wav.setsampwidth(2)
        wav.setframerate(SR)
        wav.writeframes(pcm.tobytes())
    measured = pcm.astype(float) / 32768
    print(json.dumps({"file": str(path), "duration_s": len(pcm) / SR,
                      "peak_dbfs": round(20 * np.log10(np.max(np.abs(measured))), 2),
                      "rms_dbfs": round(20 * np.log10(np.sqrt(np.mean(measured ** 2))), 2),
                      "active_rms_dbfs": round(20 * np.log10(np.sqrt(np.mean(measured[active] ** 2))), 2),
                      "boundary_samples": [pcm[0].tolist(), pcm[-1].tolist()],
                      "bytes": path.stat().st_size}))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    save("ding-ding-ding.wav", correct(), .16)
    save("moeop.wav", wrong(), .16)
