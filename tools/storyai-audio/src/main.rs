use serde::Deserialize;
use std::collections::HashMap;
use std::env;
use std::f64::consts::PI;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const SR: usize = 48_000;

#[derive(Deserialize)]
struct Timeline {
    project: ProjectMeta,
    #[serde(rename = "audioMix", default)]
    audio_mix: AudioMix,
    shots: Vec<Shot>,
}

#[derive(Deserialize)]
struct ProjectMeta {
    #[serde(rename = "durationSec")]
    duration_sec: f64,
}

#[derive(Deserialize, Default)]
struct AudioMix {
    #[serde(rename = "musicBed", default = "default_music_bed")]
    music_bed: String,
    #[serde(rename = "musicVolume", default = "default_music_vol")]
    music_volume: f64,
    #[serde(rename = "duckRatio", default = "default_duck_ratio")]
    duck_ratio: f64,
    #[serde(rename = "sfxEvents", default)]
    sfx_events: Vec<SfxEvent>,
}

fn default_music_bed() -> String {
    "hue_pentatonic".to_string()
}
fn default_music_vol() -> f64 {
    0.28
}
fn default_duck_ratio() -> f64 {
    0.34
}

#[derive(Deserialize)]
struct Shot {
    id: String,
    #[serde(rename = "voiceStartSec", default)]
    voice_start_sec: f64,
    #[serde(rename = "voiceStyle", default)]
    voice_style: Option<String>,
}

#[derive(Deserialize)]
struct SfxEvent {
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(rename = "atSec", default)]
    at_sec: f64,
    #[serde(default = "default_sfx_gain")]
    gain: f64,
    #[serde(default)]
    pan: f64,
    #[serde(default)]
    file: Option<String>,
    #[serde(rename = "maxDurSec", default)]
    max_dur_sec: Option<f64>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    freq: Option<f64>,
}

fn default_sfx_gain() -> f64 {
    0.5
}

#[derive(Deserialize)]
struct VoiceManifest {
    cues: Vec<VoiceCue>,
}

#[derive(Deserialize)]
struct VoiceCue {
    id: String,
    path: String,
}

/// Deterministic Xorshift64 PRNG so synthesized beds/SFX are reproducible.
struct Rng(u64);
impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }
    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn uniform(&mut self, lo: f64, hi: f64) -> f64 {
        let v = (self.next_u64() as f64) / (u64::MAX as f64);
        lo + (hi - lo) * v
    }
}

fn ffmpeg_decode_mono(path: &str, filter: Option<&str>, max_dur: Option<f64>) -> Result<Vec<f64>, String> {
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-v", "error", "-i", path]);
    if let Some(d) = max_dur {
        cmd.args(["-t", &format!("{d:.3}")]);
    }
    if let Some(af) = filter {
        cmd.args(["-af", af]);
    }
    cmd.args(["-f", "s16le", "-ac", "1", "-ar", &SR.to_string(), "-"]);
    let out = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).output().map_err(|e| format!("ffmpeg spawn failed: {e}"))?;
    if !out.status.success() {
        return Err(format!("ffmpeg decode failed for {path}: {}", String::from_utf8_lossy(&out.stderr)));
    }
    let raw = out.stdout;
    let n = raw.len() / 2;
    let mut samples = Vec::with_capacity(n);
    for i in 0..n {
        let s = i16::from_le_bytes([raw[i * 2], raw[i * 2 + 1]]);
        samples.push(s as f64 / 32768.0);
    }
    Ok(samples)
}

fn load_sfx_file(path: &str, max_dur: f64) -> Option<Vec<f64>> {
    let mut samples = ffmpeg_decode_mono(path, None, Some(max_dur)).ok()?;
    if samples.is_empty() {
        return None;
    }
    let peak = samples.iter().fold(0.0_f64, |m, x| m.max(x.abs())).max(1e-6);
    let fade = samples.len().min((0.02 * SR as f64) as usize);
    let n = samples.len();
    for i in 0..fade {
        samples[n - 1 - i] *= (i as f64) / (fade as f64);
    }
    let scale = 0.62 / peak;
    for s in &mut samples {
        *s *= scale;
    }
    Some(samples)
}

fn apply_radio_filter(path: &str) -> Result<Vec<f64>, String> {
    let af = "highpass=f=320,lowpass=f=2900,acompressor=threshold=-18dB:ratio=6:attack=5:release=60,volume=1.18";
    let mut samples = ffmpeg_decode_mono(path, Some(af), None)?;
    if samples.is_empty() {
        return Ok(samples);
    }
    let mut rng = Rng::new(1972);
    let n = samples.len();
    for s in &mut samples {
        *s += rng.uniform(-1.0, 1.0) * 0.038;
    }
    let click_n = ((0.035 * SR as f64) as usize).min((n / 6).max(1));
    for i in 0..click_n {
        let env = (-(i as f64) / ((click_n as f64 * 0.25).max(1.0))).exp();
        let tone = ((2.0 * PI * 1850.0 * (i as f64 / SR as f64)).sin() * 0.16 + rng.uniform(-1.0, 1.0) * 0.12) * env;
        samples[i] += tone;
        samples[n - 1 - i] += tone * 0.85;
    }
    let peak = samples.iter().fold(0.0_f64, |m, x| m.max(x.abs())).max(1e-6);
    if peak > 0.94 {
        let scale = 0.94 / peak;
        for s in &mut samples {
            *s *= scale;
        }
    }
    Ok(samples)
}

fn add_mono(left: &mut [f64], right: &mut [f64], start_idx: isize, sig: &[f64], gain: f64, pan: f64) {
    let theta = (pan.clamp(-1.0, 1.0) + 1.0) * PI / 4.0;
    let lg = gain * theta.cos();
    let rg = gain * theta.sin();
    let total = left.len() as isize;
    for (i, &val) in sig.iter().enumerate() {
        let idx = start_idx + i as isize;
        if idx >= 0 && idx < total {
            let u = idx as usize;
            left[u] += val * lg;
            right[u] += val * rg;
        }
    }
}

fn add_mono_ducked(
    left: &mut [f64],
    right: &mut [f64],
    start_idx: isize,
    sig: &[f64],
    gain: f64,
    pan: f64,
    voice_level: &[f64],
) {
    let theta = (pan.clamp(-1.0, 1.0) + 1.0) * PI / 4.0;
    let lg = gain * theta.cos();
    let rg = gain * theta.sin();
    let total = left.len() as isize;
    for (i, &val) in sig.iter().enumerate() {
        let idx = start_idx + i as isize;
        if idx >= 0 && idx < total {
            let u = idx as usize;
            let duck = 1.0 - voice_level[u] * 0.55;
            left[u] += val * lg * duck;
            right[u] += val * rg * duck;
        }
    }
}

fn synth_imperial_drum(duration: f64) -> Vec<f64> {
    let n = (SR as f64 * duration) as usize;
    let mut out = Vec::with_capacity(n);
    let mut rng = Rng::new(42);
    for i in 0..n {
        let t = i as f64 / SR as f64;
        let env = (-t * 2.1).exp();
        let freq = 56.0 + 48.0 * (-t * 14.0).exp();
        let body = (2.0 * PI * freq * t).sin() + 0.35 * (2.0 * PI * (freq * 1.48) * t).sin();
        let strike = rng.uniform(-1.0, 1.0) * (-t * 38.0).exp() * 0.45;
        out.push((body * 0.85 + strike) * env);
    }
    out
}

fn synth_temple_bell(duration: f64, base: f64) -> Vec<f64> {
    let n = (SR as f64 * duration) as usize;
    let partials = [(1.0, 1.0, 0.7), (2.01, 0.55, 1.0), (2.76, 0.32, 1.35), (4.07, 0.18, 2.0), (5.43, 0.09, 2.8)];
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let t = i as f64 / SR as f64;
        let attack = (t / 0.012).min(1.0);
        let beat = 1.0 + 0.04 * (2.0 * PI * 1.7 * t).sin();
        let mut val = 0.0;
        for (ratio, amp, decay) in partials {
            val += amp * (2.0 * PI * base * ratio * t).sin() * (-t * decay).exp() * beat;
        }
        out.push(val * attack * 0.55);
    }
    out
}

fn synth_firework_launch(duration: f64) -> Vec<f64> {
    let n = (SR as f64 * duration) as usize;
    let mut rng = Rng::new(101);
    let mut out = Vec::with_capacity(n);
    let mut lp = 0.0;
    for i in 0..n {
        let t = i as f64 / SR as f64;
        let p = t / duration.max(0.01);
        let env = (p * PI).sin() * 0.5;
        let whistle = (2.0 * PI * (750.0 + 1150.0 * p) * t).sin() * 0.12 * (1.0 - p * 0.3);
        lp = lp * 0.82 + rng.uniform(-1.0, 1.0) * 0.18;
        out.push((whistle + lp * 0.45) * env);
    }
    out
}

fn synth_firework_burst(duration: f64, seed: u64) -> Vec<f64> {
    let n = (SR as f64 * duration) as usize;
    let mut rng = Rng::new(seed);
    let mut out = Vec::with_capacity(n);
    let mut lp = 0.0;
    for i in 0..n {
        let t = i as f64 / SR as f64;
        let boom_freq = 48.0 + 95.0 * (-t * 22.0).exp();
        let boom = (2.0 * PI * boom_freq * t).sin() * (-t * 4.6).exp() * 0.72;
        lp = lp * 0.88 + rng.uniform(-1.0, 1.0) * 0.12;
        let roar = lp * (-t * 2.0).exp() * 0.95;
        let crackle = if t > 0.25 && t < 2.2 && rng.uniform(0.0, 1.0) < 0.008 {
            rng.uniform(-1.0, 1.0) * (-(t - 0.25) * 1.1).exp() * 0.55
        } else {
            0.0
        };
        out.push(boom + roar + crackle);
    }
    out
}

fn synth_dan_tranh_note(freq: f64, duration: f64) -> Vec<f64> {
    let n = (SR as f64 * duration) as usize;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let t = i as f64 / SR as f64;
        let attack = (t / 0.009).min(1.0);
        let vib = if t > 0.25 { 1.0 + 0.0045 * (2.0 * PI * 5.2 * t).sin() } else { 1.0 };
        let phase = 2.0 * PI * freq * vib * t;
        let tone = phase.sin() * 0.65
            + (2.0 * phase).sin() * 0.25 * (-t * 1.4).exp()
            + (3.0 * phase).sin() * 0.12 * (-t * 2.6).exp();
        out.push(tone * attack * (-t * 1.15).exp());
    }
    out
}

fn build_hue_pentatonic_bed(duration_sec: f64) -> (Vec<f64>, Vec<f64>) {
    let total = (SR as f64 * duration_sec) as usize;
    let mut left = vec![0.0; total];
    let mut right = vec![0.0; total];
    let scale = [261.63, 293.66, 349.23, 392.00, 440.00, 523.25, 587.33, 698.46, 783.99];
    let mut rng = Rng::new(2027);
    let pad_freqs = [(130.81, 0.24), (196.00, 0.18), (261.63, 0.11)];

    for i in 0..total {
        let t = i as f64 / SR as f64;
        let swell = 0.72 + 0.28 * (2.0 * PI * t / 14.0).sin();
        let fade_in = (t / 2.2).min(1.0);
        let fade_out = ((duration_sec - t) / 3.0).clamp(0.0, 1.0);
        let mut val = 0.0;
        for (f, amp) in pad_freqs {
            val += (2.0 * PI * f * t).sin() * amp;
            val += (2.0 * PI * (f * 1.003) * t + 0.6).sin() * amp * 0.45;
        }
        let env = 0.22 * swell * fade_in * fade_out;
        left[i] += val * env;
        right[i] += val * env * (1.0 - 0.15 * (t * 0.35).sin());
    }

    let melody = [
        (0.5, 5), (2.4, 4), (4.2, 3), (6.0, 2), (8.2, 3),
        (10.8, 5), (12.2, 6), (14.4, 5), (16.5, 3), (18.8, 2),
        (21.2, 4), (22.8, 5), (24.8, 7), (26.8, 6), (29.0, 5),
        (31.6, 3), (33.5, 2), (35.5, 4), (37.6, 5), (39.6, 3),
        (42.0, 6), (43.8, 7), (45.8, 8), (48.0, 7), (50.2, 5),
        (52.5, 4), (54.4, 3), (56.2, 2), (58.0, 0),
    ];
    for (at_sec, idx) in melody {
        if at_sec >= duration_sec - 0.8 {
            continue;
        }
        let note = synth_dan_tranh_note(scale[idx], 3.2);
        let pan = rng.uniform(-0.35, 0.35);
        add_mono(&mut left, &mut right, (at_sec * SR as f64) as isize, &note, 0.26, pan);
    }

    let (mut lp_l, mut lp_r) = (0.0, 0.0);
    for i in 0..total {
        let t = i as f64 / SR as f64;
        let w = 0.65 + 0.35 * (2.0 * PI * t / 7.5).sin();
        lp_l = lp_l * 0.965 + rng.uniform(-1.0, 1.0) * 0.035;
        lp_r = lp_r * 0.965 + rng.uniform(-1.0, 1.0) * 0.035;
        let fade = (t / 1.5).min(1.0) * ((duration_sec - t) / 2.2).clamp(0.0, 1.0);
        left[i] += lp_l * 0.08 * w * fade;
        right[i] += lp_r * 0.08 * w * fade;
    }
    (left, right)
}

fn build_epic_pulse_bed(duration_sec: f64) -> (Vec<f64>, Vec<f64>) {
    let total = (SR as f64 * duration_sec) as usize;
    let mut left = vec![0.0; total];
    let mut right = vec![0.0; total];
    let mut rng = Rng::new(1972);
    let beat_sec = 60.0 / 112.0;
    let climax_t = duration_sec * 0.68;

    for i in 0..total {
        let t = i as f64 / SR as f64;
        let fade_in = (t / 1.5).min(1.0);
        let fade_out = ((duration_sec - t) / 2.8).clamp(0.0, 1.0);
        let width = (duration_sec * 0.22).max(8.0);
        let intensity = 0.55 + 0.45 * (-((t - climax_t) / width).powi(2)).exp();

        let step = (t / (beat_sec * 0.5)) as usize;
        let step_t = t - (step as f64) * (beat_sec * 0.5);
        let bass_freq = if (step % 8) < 6 { 32.70 } else { 49.00 };
        let bass_env = (-step_t * 6.5).exp() * if step % 2 == 0 { 0.85 } else { 0.45 };
        let sub = ((2.0 * PI * bass_freq * t).sin() + 0.35 * (2.0 * PI * bass_freq * 2.0 * t).sin()) * bass_env * 0.42;

        let swell = 0.68 + 0.32 * (2.0 * PI * t / 9.5).sin();
        let drone_l = ((2.0 * PI * 65.41 * t).sin() * 0.16 + (2.0 * PI * 98.00 * t + 0.4).sin() * 0.11) * swell;
        let drone_r = ((2.0 * PI * 65.41 * 1.003 * t).sin() * 0.16 + (2.0 * PI * 98.00 * 0.997 * t).sin() * 0.11) * swell;

        let beat_t = t % beat_sec;
        let tick = (2.0 * PI * 1240.0 * beat_t).sin() * (-beat_t * 70.0).exp() * 0.09;
        let hiss = rng.uniform(-1.0, 1.0) * (-beat_t * 45.0).exp() * 0.03;

        let env = fade_in * fade_out * intensity;
        left[i] += (sub + drone_l + tick + hiss) * env;
        right[i] += (sub + drone_r + tick * 0.8 + hiss) * env;
    }
    (left, right)
}

fn build_ambient_bed(duration_sec: f64) -> (Vec<f64>, Vec<f64>) {
    let total = (SR as f64 * duration_sec) as usize;
    let mut left = vec![0.0; total];
    let mut right = vec![0.0; total];
    let pad_freqs = [(110.0, 0.22), (164.81, 0.17), (220.0, 0.12), (261.63, 0.08)];
    for i in 0..total {
        let t = i as f64 / SR as f64;
        let swell = 0.72 + 0.28 * (2.0 * PI * t / 12.0).sin();
        let fade_in = (t / 2.0).min(1.0);
        let fade_out = ((duration_sec - t) / 2.8).clamp(0.0, 1.0);
        let (mut vl, mut vr) = (0.0, 0.0);
        for (f, amp) in pad_freqs {
            vl += (2.0 * PI * f * t).sin() * amp;
            vr += (2.0 * PI * f * 1.0025 * t + 0.5).sin() * amp;
        }
        let env = 0.24 * swell * fade_in * fade_out;
        left[i] += vl * env;
        right[i] += vr * env;
    }
    (left, right)
}

fn write_stereo_wav(path: &Path, left: &[f64], right: &[f64]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
    }
    let n = left.len();
    let data_bytes = (n * 4) as u32;
    let mut f = File::create(path).map_err(|e| format!("create wav failed: {e}"))?;
    // RIFF WAVE header (stereo 16-bit PCM)
    f.write_all(b"RIFF").unwrap();
    f.write_all(&(36 + data_bytes).to_le_bytes()).unwrap();
    f.write_all(b"WAVEfmt ").unwrap();
    f.write_all(&16u32.to_le_bytes()).unwrap();
    f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
    f.write_all(&2u16.to_le_bytes()).unwrap(); // stereo
    f.write_all(&(SR as u32).to_le_bytes()).unwrap();
    f.write_all(&((SR * 4) as u32).to_le_bytes()).unwrap();
    f.write_all(&4u16.to_le_bytes()).unwrap(); // block align
    f.write_all(&16u16.to_le_bytes()).unwrap(); // bits per sample
    f.write_all(b"data").unwrap();
    f.write_all(&data_bytes.to_le_bytes()).unwrap();

    let mut buf = Vec::with_capacity(n * 4);
    for i in 0..n {
        let l = (left[i].clamp(-0.98, 0.98) * 32767.0) as i16;
        let r = (right[i].clamp(-0.98, 0.98) * 32767.0) as i16;
        buf.extend_from_slice(&l.to_le_bytes());
        buf.extend_from_slice(&r.to_le_bytes());
    }
    f.write_all(&buf).map_err(|e| format!("write wav failed: {e}"))?;
    Ok(())
}

fn parse_arg(args: &[String], flag: &str) -> Option<String> {
    let idx = args.iter().position(|a| a == flag)?;
    args.get(idx + 1).cloned()
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let timeline_path = parse_arg(&args, "--timeline").expect("Missing --timeline");
    let manifest_path = parse_arg(&args, "--voice-manifest").expect("Missing --voice-manifest");
    let output_path = parse_arg(&args, "--output").expect("Missing --output");

    let timeline: Timeline = serde_json::from_str(&fs::read_to_string(&timeline_path).expect("Read timeline"))
        .expect("Parse timeline JSON");
    let manifest: VoiceManifest = serde_json::from_str(&fs::read_to_string(&manifest_path).expect("Read voice manifest"))
        .expect("Parse voice manifest JSON");

    let duration_sec = timeline.project.duration_sec.max(0.5);
    let total = (SR as f64 * duration_sec) as usize;
    let voice_by_id: HashMap<&str, &VoiceCue> = manifest.cues.iter().map(|c| (c.id.as_str(), c)).collect();

    // Track 1: Voiceover mono bed
    let mut voice_buf = vec![0.0; total];
    let mut voice_env = vec![0.0; total];
    for shot in &timeline.shots {
        let Some(cue) = voice_by_id.get(shot.id.as_str()) else { continue };
        let wav_data = if shot.voice_style.as_deref() == Some("radio") {
            apply_radio_filter(&cue.path)
        } else {
            ffmpeg_decode_mono(&cue.path, None, None)
        };
        let Ok(samples) = wav_data else { continue };
        let peak = samples.iter().fold(0.0_f64, |m, x| m.max(x.abs())).max(1e-6);
        let norm_gain = (0.88 / peak).min(1.35);
        let start_idx = (shot.voice_start_sec * SR as f64) as isize;
        for (i, &s) in samples.iter().enumerate() {
            let idx = start_idx + i as isize;
            if idx >= 0 && (idx as usize) < total {
                let u = idx as usize;
                voice_buf[u] += s * norm_gain;
                voice_env[u] = 1.0;
            }
        }
    }

    // Smooth ducking envelope (180ms attack, 420ms release)
    let mut duck_gain = vec![1.0; total];
    let mut voice_level = vec![0.0; total];
    let mut level = 0.0;
    let att = 1.0 / (0.18 * SR as f64);
    let rel = 1.0 / (0.42 * SR as f64);
    let base_music = timeline.audio_mix.music_volume;
    let duck_ratio = timeline.audio_mix.duck_ratio;
    for i in 0..total {
        let target = voice_env[i];
        if target > level {
            level = (level + att).min(target);
        } else {
            level = (level - rel).max(target);
        }
        voice_level[i] = level;
        duck_gain[i] = base_music * (1.0 - level * (1.0 - duck_ratio));
    }

    // Track 2: Music bed
    let (mus_l, mus_r) = if timeline.audio_mix.music_bed == "none" || base_music <= 0.0 {
        (vec![0.0; total], vec![0.0; total])
    } else if timeline.audio_mix.music_bed == "epic_pulse" {
        build_epic_pulse_bed(duration_sec)
    } else if timeline.audio_mix.music_bed == "ambient_doc" || timeline.audio_mix.music_bed == "upbeat_2d" {
        build_ambient_bed(duration_sec)
    } else {
        build_hue_pentatonic_bed(duration_sec)
    };

    let mut out_l: Vec<f64> = (0..total).map(|i| voice_buf[i] + mus_l[i] * duck_gain[i]).collect();
    let mut out_r: Vec<f64> = (0..total).map(|i| voice_buf[i] + mus_r[i] * duck_gain[i]).collect();

    // Track 3: Synced SFX
    for (idx, ev) in timeline.audio_mix.sfx_events.iter().enumerate() {
        let sig_opt = match ev.kind.as_str() {
            "file" => ev.file.as_deref().and_then(|p| load_sfx_file(p, ev.max_dur_sec.unwrap_or(2.5))),
            "imperial_drum" => Some(synth_imperial_drum(ev.duration.unwrap_or(2.5))),
            "temple_bell" => Some(synth_temple_bell(ev.duration.unwrap_or(5.8), ev.freq.unwrap_or(196.0))),
            "firework_launch" => Some(synth_firework_launch(ev.duration.unwrap_or(1.0))),
            "firework_burst" => Some(synth_firework_burst(ev.duration.unwrap_or(2.6), 17 + (idx as u64) * 13)),
            _ => None,
        };
        if let Some(sig) = sig_opt {
            add_mono_ducked(&mut out_l, &mut out_r, (ev.at_sec * SR as f64) as isize, &sig, ev.gain, ev.pan, &voice_level);
        }
    }

    let tmp_wav: PathBuf = env::temp_dir().join(format!("storyai-audio-{}.wav", std::process::id()));
    write_stereo_wav(&tmp_wav, &out_l, &out_r).expect("Write temp WAV");

    let out_p = Path::new(&output_path);
    if let Some(parent) = out_p.parent() {
        fs::create_dir_all(parent).ok();
    }

    let status = Command::new("ffmpeg")
        .args([
            "-y", "-v", "error",
            "-i", tmp_wav.to_str().unwrap(),
            "-af", "loudnorm=I=-14:TP=-1.0:LRA=9",
            "-ar", &SR.to_string(),
            "-ac", "2",
            "-c:a", "pcm_s16le",
            &output_path,
        ])
        .status()
        .expect("Run ffmpeg loudnorm");
    let _ = fs::remove_file(&tmp_wav);

    if !status.success() {
        eprintln!("ffmpeg loudnorm failed");
        std::process::exit(1);
    }
    println!("Mastered audio (Rust) -> {output_path} ({duration_sec:.2}s stereo 48kHz)");
}
