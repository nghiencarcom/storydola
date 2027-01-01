# Blender → Three.js Asset Contract

Every 3D model exported from Blender for `3d-doc-explainer` MUST satisfy these rules so Three.js can attach cameras, lights, and VFX accurately without guesswork.

## 1. Coordinate System & Scale
- **Units:** Metric (`1.0` unit = `1.0` meter).
- **Orientation:** Front of vehicle/building faces **`+Z`** in Three.js (`-Y` forward in Blender when using glTF `+Y Up` export).
- **Pivot/Origin:** Centered on the object's horizontal footprint; ground-resting structures place origin at `Y = 0` ground plane, flying vehicles at center of mass.
- **Applied Transforms:** Apply Location/Rotation/Scale (`Ctrl+A`) before export.

## 2. Geometry & Material Budget
- Hero vehicle/landmark: `15k – 100k` triangles.
- Background/crowd prop: `500 – 8k` triangles (prefer `InstancedMesh` in Three.js).
- Use PBR `Principled BSDF` materials (Base Color, Roughness, Metallic, Normal, Emission) with textures capped at `2048×2048` (JPEG/WebP or embedded PNG).
- Export format: glTF Binary (`.glb`) with `+Y Up`, normals included, and Draco compression optional.

## 3. Socket Naming Convention (`Empty` Objects)
Attach Blender `Empty` objects as children of the root mesh using strict prefixes:

| Prefix | Purpose | Example |
|---|---|---|
| `sock_exhaust_*` | Afterburner / chimney / thruster emitter | `sock_exhaust_main`, `sock_exhaust_L` |
| `sock_cam_*` | Camera anchor / POV | `sock_cam_cockpit`, `sock_cam_turret` |
| `sock_light_*` | Point/Spot light or glowing beacon | `sock_light_lantern_1`, `sock_light_wingL` |
| `sock_fx_*` | Smoke, sparks, ribbons, muzzle flash, fireworks | `sock_fx_incense`, `sock_fx_muzzle_1` |
| `sock_attach_*` | Removable child actor (missile, banner, lantern) | `sock_attach_missile_L` |

## 4. Exported `manifest.json` Schema
Generated automatically by `scripts/blender_prep_asset.py`:

```json
{
  "assetId": "hue_ngo_mon",
  "glb": "hue_ngo_mon.glb",
  "units": "meters",
  "triangles": 42180,
  "boundingBox": {
    "min": [-24.0, 0.0, -10.5],
    "max": [24.0, 18.2, 10.5],
    "size": [48.0, 18.2, 21.0]
  },
  "sockets": {
    "sock_light_lantern_L": { "position": [-6.2, 5.4, 8.1], "rotationEuler": [0, 0, 0] }
  }
}
```
