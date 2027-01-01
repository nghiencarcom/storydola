# Audio Mix & MaiVideo OmniVoice Recipe

## 1. Voice Synthesis via MaiVideo Public API
Use `.agents/skills/3d-doc-explainer/scripts/maivideo_tts.mjs` — it reads StoryAI's saved encrypted key from `data/maivideo-api-keys.json` (or `MAIVIDEO_API_KEY` env var) and calls `POST /api/v1/tts` with `provider: "omnivoice"`. Never print the API key.

Recommended Vietnamese documentary voices:
- `138c0b28-609b-4e51-a9e6-a77b8b65dd58` — **Nhật Nam - Kể chuyện** (warm, calm storytelling narrator)
- `cdb14fff-e256-4317-b4b7-a5d50a808d25` — **Đức Trung - Trầm** (deep dramatic narrator)
- `4b188d10-6481-4527-a398-360d129a68a8` — **Quang Anh - Thời sự** (authoritative news/historical anchor)
- `e1ad9eb5-84ef-4601-9c2f-0e3be0a0f981` — **Quỳnh Giao - Thơ** (poetic cultural narration)

## 2. Optional Radio / Intercom Filter (FFmpeg)
For archival radio or cockpit callouts:
```bash
ffmpeg -i raw.wav -af "highpass=f=320,lowpass=f=3000,acrusher=bits=8:mix=0.18,volume=1.15" radio.wav
```

## 3. Multi-Track Mastering Targets
| Track | Level / Role | Processing |
|---|---|---|
| **Voiceover (MaiVideo TTS)** | Lead (`0 dB` reference) | Gentle highpass (`80 Hz`), compression, centered |
| **Ambient Music Bed** | `-15 dB` idle, ducked `-9 dB` further during speech | Smooth envelope sidechain/ducking (`180 ms` attack, `380 ms` release) |
| **Synced SFX / Foley** | `-6 to -12 dB` | Imperial drum, temple bell, river waves, wind, firework launches/booms |
| **Final Master** | `-14 LUFS`, true peak `-1.0 dBTP` | FFmpeg `loudnorm` stereo `48 kHz` AAC `192k` |
