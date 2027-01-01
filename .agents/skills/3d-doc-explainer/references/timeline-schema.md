# Timeline Schema (`doc3d-timeline.v1`)

A single JSON document drives the deterministic Three.js renderer, 2D editorial overlays, and `audio_master.py`.

## Root Structure
```json
{
  "schema": "doc3d-timeline.v1",
  "project": {
    "title": "Lễ Tết Cố Đô Huế",
    "subtitle": "Hồn xưa trong sắc xuân",
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "durationSec": 60.0
  },
  "assets": {
    "glb": [],
    "audioMaster": "audio/master.wav"
  },
  "audioMix": {
    "musicBed": "hue_pentatonic",
    "musicVolume": 0.24,
    "duckRatio": 0.34,
    "sfxEvents": [
      { "type": "imperial_drum", "atSec": 0.3, "gain": 0.85 },
      { "type": "temple_bell", "atSec": 9.8, "gain": 0.65 },
      { "type": "firework_burst", "atSec": 41.2, "gain": 0.72 }
    ]
  },
  "shots": [
    {
      "id": "S01",
      "sceneType": "ngo_mon",
      "startSec": 0.0,
      "endSec": 10.2,
      "title": "Ngọ Môn · Khởi Nguồn Tết Huế",
      "caption": "23 THÁNG CHẠP",
      "narration": "Tại cố đô Huế...",
      "voiceStartSec": 0.6,
      "voiceEndSec": 9.1,
      "cameraRig": "crane_dolly",
      "colorGrade": "night_royal",
      "overlays2D": [
        { "type": "hud_reticle", "label": "HUẾ · 23 THÁNG CHẠP", "coords": "16.4698° N · 107.5789° E" }
      ],
      "vfxEvents": [
        { "type": "lantern_sway", "intensity": 1.0 }
      ]
    }
  ]
}
```

## Timing Invariants
1. Shots are contiguous: `shots[i].startSec === shots[i-1].endSec`, starting at `0.0` and ending at `project.durationSec`.
2. Every narration cue (`voiceStartSec .. voiceEndSec`) must stay strictly inside its shot with at least `0.3s` head padding and `0.5s` tail breathing room.
3. All CSS/Three.js animations compute local progress `p = clamp((t - shot.startSec) / (shot.endSec - shot.startSec), 0, 1)`.
