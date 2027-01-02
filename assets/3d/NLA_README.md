# Pro Blender NLA 3D Library

Put real sculpted or AI-generated rigged 3D assets here instead of procedural primitive blocks:

- `assets/3d/characters/` — Rigged characters (`.glb` / `.fbx`), e.g. from **Banana 3 -> Tripo3D / Meshy -> Mixamo Auto-Rig**.
- `assets/3d/actions/` — Motion clips (`.fbx` / `.glb`) from **Mixamo** (`sneak`, `push`, `slip_fall`, `run`, `carry`, `deadpan_idle`, ...).
- `assets/3d/sets/` — Real 3D environments (`.glb` / `.fbx`), e.g. CC0 scenes from PolyHaven or Sketchfab.

When a Doc Studio job folder contains a valid `nla_scene.json` referencing at least one existing character file, `doc-studio-worker.ts` automatically runs `scripts/doc3d/render_nla_blender.py` via Blender 4.5+ EEVEE Next and muxes the result with Rust `storyai-audio`.

## Verify Blender NLA Director

```bash
/Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/doc3d/render_nla_blender.py -- --check
```
