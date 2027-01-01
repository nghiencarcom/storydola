# Camera Rigs, VFX & 2D Overlay Catalog

## Reusable Camera Rigs
| Rig ID | Motion Behavior | Best For |
|---|---|---|
| `crane_dolly` | Low wide opening ascending gently while dollying toward hero landmark | Establishing gates, monuments, aerial approaches |
| `low_tilt_orbit` | Low ground-level push upward + slow orbital drift | Tall poles (Cây Nêu), towers, authority silhouettes |
| `macro_orbit` | Shallow-depth orbital arc around tabletop/hero props | Cultural artifacts, food altars, technical cutaways |
| `water_glide` | Low forward tracking move just above reflective water | Bridges, lantern rivers, naval approaches |
| `firework_pullback` | Wide pull-back revealing horizon + sky spectacle | Climax bursts, city panoramas, celebrations |
| `chase_cam` | Trailing offset camera with deterministic damped micro-shake | Aviation, vehicles, dynamic pursuits |
| `cockpit_closeup` | Fixed interior POV with subtle instrument glow pulse | Pilot/operator tension beats |
| `turret_pov` | Barrel-aligned tracking view looking down range | Target lock & firing sequences |

## Three.js VFX & Environment Modules
- **`bloom`** (`UnrealBloomPass`, restrained threshold `0.78–0.92`, strength `0.35–0.55`): halos lanterns, bridge LEDs, golden blossoms, and fireworks without washing out highlights.
- **`lantern_glow`**: swaying silk lanterns with inner warm point-light flicker driven purely by `sin(timeSec * freq + seed)`.
- **`incense_smoke`**: curling semi-transparent particle plumes rising from brass burners with deterministic curl offset.
- **`water_reflection`**: displaced specular plane with shimmering vertical light columns matching bridge arches and floating lanterns.
- **`fireworks_3d`**: seeded spherical chrysanthemum/peony bursts with parabolic gravity arcs, twin-color shells, trailing sparks, and sky flash lighting.
- **`afterburner` / `tracers`**: emissive cones and high-speed streaking cylinders for aviation/vehicle documentaries.
- **`petal_drift`**: deterministic swirling blossom petals catching warm rim light.

## 2D Editorial Overlays
- **`hud_reticle`**: delicate geometric compass/target ring + coordinates + date stamp.
- **`polaroid_card`**: angled archival parchment frame with subtle drop shadow, title, and typewriter caption.
- **`typewriter_caption`**: crisp bottom-left subtitle band synchronized smoothly to narration start/end.
- **`callout_tag`**: thin leader line pointing to a key cultural/technical element with concise label.
- **`date_stamp`**: clean serif/mono milestone timestamp (`00:00 · MÙNG MỘT TẾT`, `23 THÁNG CHẠP`).
- **`endcard`**: refined dark-gold serif title card holding the final frame.
