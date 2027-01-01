---
name: 3d-doc-explainer
description: Build deterministic 3D documentary and explainer videos combining Blender (.glb assets with socket manifests), Three.js post-processed rendering, 2D editorial overlays, and MaiVideo OmniVoice TTS audio mastering.
---

# 3D Documentary Explainer (`3d-doc-explainer`)

Use this skill to produce crisp, deterministic 1080p/4K **3D documentary/explainer** and **2D vector animation** videos (historical analyses, cultural heritage, aviation/science reconstructions, Kurzgesagt-style explainers, true-crime timelines) without relying on non-deterministic video diffusion models.

## Web UI Entry Point
Users can also configure **Render Mode** (`2d_animation`, `3d_doc`, `hybrid_2d_3d`), **Visual Style**, **Aspect Ratio**, **MaiVideo OmniVoice voice**, and **2D overlay toggles** directly at **`/doc-studio`** (`app/components/doc-studio-view.tsx`) — either clicking **AI Tự Dựng & Xuất Video** or **Copy Prompt cho Code Agent**.

## Mandatory 6-Step Workflow

### 1. Voice-First Narration (MaiVideo OmniVoice API)
- Write short, evocative narration lines in natural spoken phrasing (spell out numbers, dates, and symbols for clean TTS pronunciation).
- Save lines to `<project>/narration.json` (`voiceId`, `language`, `speed`, `shots[]`).
- Generate WAV files and exact timing manifest via StoryAI's saved MaiVideo API key:
  ```bash
  node .agents/skills/3d-doc-explainer/scripts/maivideo_tts.mjs \
    --input <project>/narration.json \
    --out-dir <project>/audio
  ```
- Optional: Run `scripts/faster_whisper_transcribe.py` if word-level subtitle timing is needed for karaoke captions.

### 2. Blender Asset Prep & Socket Contract
- Prepare reusable `.glb` assets with normalized transforms, metric scale, `+Z` forward / `+Y` up orientation, and named `Empty` sockets (`sock_exhaust_*`, `sock_cam_*`, `sock_light_*`, `sock_fx_*`).
- Run headless Blender:
  ```bash
  blender --background --python .agents/skills/3d-doc-explainer/scripts/blender_prep_asset.py -- \
    --input assets/src/model.blend \
    --output assets/glb/model.glb \
    --manifest assets/glb/model.manifest.json
  ```
- Never guess attachment coordinates inside Three.js when a manifest exists; load assets via [asset-loader.mjs](../../../scripts/doc3d/asset-loader.mjs) (`loadGlbWithManifest(glbUrl, manifestUrl)`) and call `attachToSocket("sock_*", childObject)`. See `references/blender-asset-contract.md`.

### 3. Author `doc3d-timeline.v1` JSON
- Lock shot durations (`startSec`, `endSec`) directly to `<project>/audio/voice_manifest.json` with `0.8–1.5s` breathing room between shots and `2.5–4.0s` tail hold on the endcard.
- Configure `environment`, `cameraRig`, `actors`, `vfxEvents`, `overlays2D`, and `audioCues` per shot. See `references/timeline-schema.md` and `references/camera-and-vfx-catalog.md`.

### 4. Deterministic Three.js + 2D Editorial Composition
- Expose `window.__seekDoc3D(timeSec)` as a **pure deterministic function of `timeSec`** — never drive animations, particles, shaders, or CSS transitions from `requestAnimationFrame` or `performance.now()`.
- Enable `ACESFilmicToneMapping` and restrained `UnrealBloomPass` for glowing lights, embers, lanterns, reflections, and fireworks.
- Use crisp 2D overlays (HUD reticle, archival Polaroid card, typewriter caption, callout tag, endcard) layered cleanly without covering focal 3D subjects.

### 5. Visual Self-QA Loop (MANDATORY before full render)
- Capture keyframes covering the opening, middle, and closing of shots:
  ```bash
  node scripts/doc3d/render_doc3d.mjs --project <project> --stills 3,13,23,33,44,54,58
  ```
- Inspect every PNG with `read_file` to verify:
  1. WebGL rendered cleanly (non-blank, proper exposure and bloom).
  2. Every hero landmark/subject is well-framed with strong silhouette readability.
  3. Vietnamese/localized diacritics render cleanly and never collide with focal subjects.
  4. Color palette and fog density remain cohesive across cuts.
- Fix any defects and re-check stills before starting the full encode.

### 6. Audio Master & Full 1080p MP4 Encode
- Build the mastered stereo WAV track (MaiVideo voiceover + optional radio filter + synced SFX + pentatonic/ambient BGM with ducking to `-14 LUFS` target):
  ```bash
  python3 .agents/skills/3d-doc-explainer/scripts/audio_master.py \
    --timeline <project>/timeline.json \
    --voice-manifest <project>/audio/voice_manifest.json \
    --output <project>/audio/master.wav
  ```
- Render full MP4 via deterministic Chromium + FFmpeg pipe:
  ```bash
  node scripts/doc3d/render_doc3d.mjs \
    --project <project> \
    --output <project>/output/final.mp4
  ```
- Confirm output dimensions, FPS, duration, video codec (`h264`), and audio codec (`aac`) with `ffprobe`.

## Reference Guides
- [Blender Asset Contract](references/blender-asset-contract.md)
- [Timeline Schema (`doc3d-timeline.v1`)](references/timeline-schema.md)
- [Camera Rigs, VFX & 2D Overlay Catalog](references/camera-and-vfx-catalog.md)
- [Audio Mix & MaiVideo Voice Recipe](references/audio-mix-recipe.md)
