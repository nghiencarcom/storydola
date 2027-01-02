#!/usr/bin/env python3
"""Master stereo 48kHz soundtrack for 3d-doc-explainer.

Layers:
  1. MaiVideo OmniVoice WAV narration cues aligned to timeline.json
  2. Warm Vietnamese pentatonic (ngũ cung Huế) ambient music bed with voice ducking
  3. Procedural documentary SFX synced to timeline sfxEvents
     (imperial_drum, temple_bell, bamboo_wind, river_ambience, firework_launch, firework_burst)

Usage:
  python3 audio_master.py \
    --timeline doc3d/hue-tet/timeline.json \
    --voice-manifest doc3d/hue-tet/audio/voice_manifest.json \
    --output doc3d/hue-tet/audio/master.wav
"""

import argparse
import json
import math
import os
import random
import struct
import subprocess
import tempfile
import wave

SR = 48000


def parse_args():
    p = argparse.ArgumentParser()
    p.add_argument("--timeline", required=True)
    p.add_argument("--voice-manifest", required=True)
    p.add_argument("--output", required=True)
    return p.parse_args()


def load_wav_mono(path):
    with wave.open(path, "rb") as wf:
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        fr = wf.getframerate()
        n = wf.getnframes()
        raw = wf.readframes(n)
    if sw != 2:
        raise ValueError(f"Expected 16-bit PCM WAV for {path}, got {sw * 8}-bit")
    samples = struct.unpack("<" + "h" * (n * ch), raw)
    if ch > 1:
        mono = [sum(samples[i:i + ch]) / (ch * 32768.0) for i in range(0, len(samples), ch)]
    else:
        mono = [s / 32768.0 for s in samples]
    if fr != SR:
        # simple linear resample fallback
        ratio = fr / SR
        out_len = int(len(mono) / ratio)
        out = []
        for i in range(out_len):
            pos = i * ratio
            idx = int(pos)
            frac = pos - idx
            a = mono[idx]
            b = mono[min(idx + 1, len(mono) - 1)]
            out.append(a + (b - a) * frac)
        return out
    return mono


def write_stereo_wav(path, left, right):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    n = len(left)
    buf = bytearray()
    for i in range(n):
        l = max(-0.98, min(0.98, left[i]))
        r = max(-0.98, min(0.98, right[i]))
        buf.extend(struct.pack("<hh", int(l * 32767), int(r * 32767)))
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(bytes(buf))


def add_mono(left, right, start_idx, sig, gain=1.0, pan=0.0):
    lg = gain * math.cos((pan + 1.0) * math.pi / 4.0)
    rg = gain * math.sin((pan + 1.0) * math.pi / 4.0)
    total = len(left)
    for i, val in enumerate(sig):
        idx = start_idx + i
        if 0 <= idx < total:
            left[idx] += val * lg
            right[idx] += val * rg


def synth_imperial_drum(duration=2.4):
    n = int(SR * duration)
    out = []
    rng = random.Random(42)
    for i in range(n):
        t = i / SR
        env = math.exp(-t * 2.1)
        freq = 56.0 + 48.0 * math.exp(-t * 14.0)
        body = math.sin(2 * math.pi * freq * t) + 0.35 * math.sin(2 * math.pi * (freq * 1.48) * t)
        strike = (rng.uniform(-1, 1) * math.exp(-t * 38.0)) * 0.45
        out.append((body * 0.85 + strike) * env)
    return out


def synth_temple_bell(duration=5.5, base=196.0):
    n = int(SR * duration)
    partials = [(1.0, 1.0, 0.7), (2.01, 0.55, 1.0), (2.76, 0.32, 1.35), (4.07, 0.18, 2.0), (5.43, 0.09, 2.8)]
    out = []
    for i in range(n):
        t = i / SR
        attack = min(1.0, t / 0.012)
        val = 0.0
        for ratio, amp, decay in partials:
            beat = 1.0 + 0.04 * math.sin(2 * math.pi * 1.7 * t)
            val += amp * math.sin(2 * math.pi * base * ratio * t) * math.exp(-t * decay) * beat
        out.append(val * attack * 0.55)
    return out


def synth_firework_launch(duration=1.1):
    n = int(SR * duration)
    rng = random.Random(101)
    out = []
    lp = 0.0
    for i in range(n):
        t = i / SR
        p = t / duration
        env = math.sin(p * math.pi) * 0.5
        whistle = math.sin(2 * math.pi * (750 + 1150 * p) * t) * 0.12 * (1 - p * 0.3)
        noise = rng.uniform(-1, 1)
        lp = lp * 0.82 + noise * 0.18
        out.append((whistle + lp * 0.45) * env)
    return out


def synth_firework_burst(duration=2.6, seed=7):
    n = int(SR * duration)
    rng = random.Random(seed)
    out = []
    lp = 0.0
    for i in range(n):
        t = i / SR
        boom_env = math.exp(-t * 4.6)
        boom_freq = 48.0 + 95.0 * math.exp(-t * 22.0)
        boom = math.sin(2 * math.pi * boom_freq * t) * boom_env * 0.72
        noise = rng.uniform(-1, 1)
        lp = lp * 0.88 + noise * 0.12
        roar = lp * math.exp(-t * 2.0) * 0.95
        crackle = 0.0
        if 0.25 < t < 2.2 and rng.random() < 0.008:
            crackle = rng.uniform(-1, 1) * math.exp(-(t - 0.25) * 1.1) * 0.55
        out.append(boom + roar + crackle)
    return out


def synth_dan_tranh_note(freq, duration=3.0):
    n = int(SR * duration)
    out = []
    for i in range(n):
        t = i / SR
        attack = min(1.0, t / 0.009)
        vibrato = 1.0 + (0.0045 * math.sin(2 * math.pi * 5.2 * t) if t > 0.25 else 0.0)
        phase = 2 * math.pi * freq * vibrato * t
        tone = (
            math.sin(phase) * 0.65
            + math.sin(2 * phase) * 0.25 * math.exp(-t * 1.4)
            + math.sin(3 * phase) * 0.12 * math.exp(-t * 2.6)
        )
        out.append(tone * attack * math.exp(-t * 1.15))
    return out


def load_sfx_file(path, max_dur=2.5):
    """Decode any library sound (mp3/wav) to mono 48 kHz floats, peak-normalised."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-t", str(max_dur), "-f", "s16le", "-ac", "1", "-ar", str(SR), "-"],
        check=True, capture_output=True,
    ).stdout
    n = len(raw) // 2
    if n == 0:
        return []
    samples = [v / 32768.0 for v in struct.unpack("<" + "h" * n, raw[: n * 2])]
    peak = max(abs(x) for x in samples) or 1.0
    fade = min(n, int(0.02 * SR))
    for i in range(fade):
        samples[n - 1 - i] *= i / fade
    return [x * (0.9 / peak) for x in samples]


def apply_radio_filter(path):
    """Bandpass + compression + subtle static & squelch clicks for intercom/radio cues."""
    raw = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-i", path,
            "-af", "highpass=f=320,lowpass=f=2900,acompressor=threshold=-18dB:ratio=6:attack=5:release=60,volume=1.18",
            "-f", "s16le", "-ac", "1", "-ar", str(SR), "-",
        ],
        check=True, capture_output=True,
    ).stdout
    n = len(raw) // 2
    if n == 0:
        return []
    samples = [v / 32768.0 for v in struct.unpack("<" + "h" * n, raw[: n * 2])]
    rng = random.Random(1972)
    static_amp = 0.038  # ~ -28dB radio hiss during transmission
    for i in range(n):
        samples[i] += rng.uniform(-1.0, 1.0) * static_amp
    # Crisp 35ms squelch click at start and end
    click_n = min(int(0.035 * SR), max(1, n // 6))
    for i in range(click_n):
        env = math.exp(-i / max(1.0, click_n * 0.25))
        tone = (math.sin(2 * math.pi * 1850.0 * (i / SR)) * 0.16 + rng.uniform(-1.0, 1.0) * 0.12) * env
        samples[i] += tone
        samples[n - 1 - i] += tone * 0.85
    peak = max((abs(x) for x in samples), default=1.0) or 1.0
    if peak > 0.94:
        scale = 0.94 / peak
        samples = [x * scale for x in samples]
    return samples


def build_epic_pulse_bed(duration_sec):
    """Tense dark sub-bass ostinato + clockwork pulse + dramatic swell before climax."""
    total = int(SR * duration_sec)
    left = [0.0] * total
    right = [0.0] * total
    rng = random.Random(1972)

    pulse_bpm = 112.0
    beat_sec = 60.0 / pulse_bpm
    climax_t = duration_sec * 0.68

    for i in range(total):
        t = i / SR
        fade_in = min(1.0, t / 1.5)
        fade_out = min(1.0, max(0.0, (duration_sec - t) / 2.8))
        intensity = 0.55 + 0.45 * math.exp(-((t - climax_t) / max(8.0, duration_sec * 0.22)) ** 2)

        # Pulsing C1/G1 sub-bass ostinato on eighth notes
        step = int(t / (beat_sec * 0.5))
        step_t = t - step * (beat_sec * 0.5)
        bass_freq = 32.70 if (step % 8) < 6 else 49.00
        bass_env = math.exp(-step_t * 6.5) * (0.85 if step % 2 == 0 else 0.45)
        sub = (math.sin(2 * math.pi * bass_freq * t) + 0.35 * math.sin(2 * math.pi * bass_freq * 2.0 * t)) * bass_env * 0.42

        # Dark bowed string fifths drone (C2 + G2)
        swell = 0.68 + 0.32 * math.sin(2 * math.pi * t / 9.5)
        drone_l = (math.sin(2 * math.pi * 65.41 * t) * 0.16 + math.sin(2 * math.pi * 98.00 * t + 0.4) * 0.11) * swell
        drone_r = (math.sin(2 * math.pi * 65.41 * 1.003 * t) * 0.16 + math.sin(2 * math.pi * 98.00 * 0.997 * t) * 0.11) * swell

        # Soft metallic clockwork pulse tick on quarter beats
        beat_t = t % beat_sec
        tick = math.sin(2 * math.pi * 1240.0 * beat_t) * math.exp(-beat_t * 70.0) * 0.09
        hiss = rng.uniform(-1.0, 1.0) * math.exp(-beat_t * 45.0) * 0.03

        env = fade_in * fade_out * intensity
        left[i] += (sub + drone_l + tick + hiss) * env
        right[i] += (sub + drone_r + tick * 0.8 + hiss) * env

    return left, right


def build_ambient_bed(duration_sec):
    """Warm cinematic atmospheric pad without pentatonic pluck."""
    total = int(SR * duration_sec)
    left = [0.0] * total
    right = [0.0] * total
    pad_freqs = [(110.0, 0.22), (164.81, 0.17), (220.0, 0.12), (261.63, 0.08)]
    for i in range(total):
        t = i / SR
        swell = 0.72 + 0.28 * math.sin(2 * math.pi * t / 12.0)
        fade_in = min(1.0, t / 2.0)
        fade_out = min(1.0, max(0.0, (duration_sec - t) / 2.8))
        val_l = 0.0
        val_r = 0.0
        for f, amp in pad_freqs:
            val_l += math.sin(2 * math.pi * f * t) * amp
            val_r += math.sin(2 * math.pi * f * 1.0025 * t + 0.5) * amp
        left[i] += val_l * 0.24 * swell * fade_in * fade_out
        right[i] += val_r * 0.24 * swell * fade_in * fade_out
    return left, right


def build_hue_pentatonic_bed(duration_sec):
    total = int(SR * duration_sec)
    left = [0.0] * total
    right = [0.0] * total

    # Warm Hué pentatonic scale (C4, D4, F4, G4, A4, C5, D5, F5, G5)
    scale = [261.63, 293.66, 349.23, 392.00, 440.00, 523.25, 587.33, 698.46, 783.99]
    rng = random.Random(2027)

    # Soft bowed drone pad
    pad_freqs = [(130.81, 0.24), (196.00, 0.18), (261.63, 0.11)]
    for i in range(total):
        t = i / SR
        swell = 0.72 + 0.28 * math.sin(2 * math.pi * t / 14.0)
        fade_in = min(1.0, t / 2.2)
        fade_out = min(1.0, max(0.0, (duration_sec - t) / 3.0))
        val = 0.0
        for f, amp in pad_freqs:
            val += math.sin(2 * math.pi * f * t) * amp
            val += math.sin(2 * math.pi * (f * 1.003) * t + 0.6) * amp * 0.45
        left[i] += val * 0.22 * swell * fade_in * fade_out
        right[i] += val * 0.22 * (1.0 - 0.15 * math.sin(t * 0.35)) * swell * fade_in * fade_out

    # Delicate đàn tranh plucked phrases
    melody = [
        (0.5, 5), (2.4, 4), (4.2, 3), (6.0, 2), (8.2, 3),
        (10.8, 5), (12.2, 6), (14.4, 5), (16.5, 3), (18.8, 2),
        (21.2, 4), (22.8, 5), (24.8, 7), (26.8, 6), (29.0, 5),
        (31.6, 3), (33.5, 2), (35.5, 4), (37.6, 5), (39.6, 3),
        (42.0, 6), (43.8, 7), (45.8, 8), (48.0, 7), (50.2, 5),
        (52.5, 4), (54.4, 3), (56.2, 2), (58.0, 0),
    ]
    for at_sec, idx in melody:
        if at_sec >= duration_sec - 0.8:
            continue
        freq = scale[idx]
        note = synth_dan_tranh_note(freq, duration=3.2)
        pan = rng.uniform(-0.35, 0.35)
        add_mono(left, right, int(at_sec * SR), note, gain=0.26, pan=pan)

    # Gentle night breeze / river bed
    lp_l = 0.0
    lp_r = 0.0
    for i in range(total):
        t = i / SR
        w = 0.65 + 0.35 * math.sin(2 * math.pi * t / 7.5)
        lp_l = lp_l * 0.965 + rng.uniform(-1, 1) * 0.035
        lp_r = lp_r * 0.965 + rng.uniform(-1, 1) * 0.035
        fade = min(1.0, t / 1.5) * min(1.0, max(0.0, (duration_sec - t) / 2.2))
        left[i] += lp_l * 0.08 * w * fade
        right[i] += lp_r * 0.08 * w * fade

    return left, right


def main():
    args = parse_args()
    with open(args.timeline, "r", encoding="utf-8") as f:
        timeline = json.load(f)
    with open(args.voice_manifest, "r", encoding="utf-8") as f:
        voice_manifest = json.load(f)

    duration_sec = float(timeline["project"]["durationSec"])
    total = int(SR * duration_sec)
    voice_by_id = {c["id"]: c for c in voice_manifest["cues"]}

    # Track 1: Voiceover mono bed
    voice_buf = [0.0] * total
    voice_env = [0.0] * total
    for shot in timeline["shots"]:
        cue = voice_by_id.get(shot["id"])
        if not cue:
            continue
        if shot.get("voiceStyle") == "radio":
            wav_data = apply_radio_filter(cue["path"])
        else:
            wav_data = load_wav_mono(cue["path"])
        peak = max((abs(x) for x in wav_data), default=1.0) or 1.0
        norm_gain = min(1.35, 0.88 / peak)
        start_idx = int(float(shot["voiceStartSec"]) * SR)
        for i, sample in enumerate(wav_data):
            idx = start_idx + i
            if 0 <= idx < total:
                voice_buf[idx] += sample * norm_gain
                voice_env[idx] = 1.0

    # Smooth ducking envelope (180ms attack, 420ms release)
    duck_gain = [1.0] * total
    level = 0.0
    att = 1.0 / (0.18 * SR)
    rel = 1.0 / (0.42 * SR)
    music_bed = timeline.get("audioMix", {}).get("musicBed", "hue_pentatonic")
    base_music = float(timeline.get("audioMix", {}).get("musicVolume", 0.28))
    duck_ratio = float(timeline.get("audioMix", {}).get("duckRatio", 0.34))
    for i in range(total):
        target = voice_env[i]
        if target > level:
            level = min(target, level + att)
        else:
            level = max(target, level - rel)
        duck_gain[i] = base_music * (1.0 - level * (1.0 - duck_ratio))

    # Track 2: Music bed with ducking
    if music_bed == "none" or base_music <= 0.0:
        mus_l, mus_r = [0.0] * total, [0.0] * total
    elif music_bed == "epic_pulse":
        mus_l, mus_r = build_epic_pulse_bed(duration_sec)
    elif music_bed in ("ambient_doc", "upbeat_2d"):
        mus_l, mus_r = build_ambient_bed(duration_sec)
    else:
        mus_l, mus_r = build_hue_pentatonic_bed(duration_sec)
    out_l = [voice_buf[i] + mus_l[i] * duck_gain[i] for i in range(total)]
    out_r = [voice_buf[i] + mus_r[i] * duck_gain[i] for i in range(total)]

    # Track 3: Synced SFX events
    sfx_events = timeline.get("audioMix", {}).get("sfxEvents", [])
    for idx, ev in enumerate(sfx_events):
        kind = ev.get("type")
        at_sec = float(ev.get("atSec", 0.0))
        gain = float(ev.get("gain", 0.5))
        pan = float(ev.get("pan", 0.0))
        if kind == "file":
            try:
                sig = load_sfx_file(ev["file"], float(ev.get("maxDurSec", 2.5)))
            except Exception:
                continue
        elif kind == "imperial_drum":
            sig = synth_imperial_drum(float(ev.get("duration", 2.5)))
        elif kind == "temple_bell":
            sig = synth_temple_bell(float(ev.get("duration", 5.8)), float(ev.get("freq", 196.0)))
        elif kind == "firework_launch":
            sig = synth_firework_launch(float(ev.get("duration", 1.0)))
        elif kind == "firework_burst":
            sig = synth_firework_burst(float(ev.get("duration", 2.6)), seed=17 + idx * 13)
        else:
            continue
        add_mono(out_l, out_r, int(at_sec * SR), sig, gain=gain, pan=pan)

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        raw_mix = tmp.name
    try:
        write_stereo_wav(raw_mix, out_l, out_r)
        os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error", "-i", raw_mix,
                "-af", "loudnorm=I=-14:TP=-1.0:LRA=9",
                "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le",
                args.output,
            ],
            check=True,
        )
    finally:
        if os.path.exists(raw_mix):
            os.remove(raw_mix)

    print(f"Mastered audio -> {args.output} ({duration_sec:.2f}s stereo 48kHz)")


if __name__ == "__main__":
    main()
