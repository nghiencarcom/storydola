#!/usr/bin/env python3
"""Headless Blender asset preparation script for 3d-doc-explainer.

Normalizes transforms, computes metric bounding box, extracts sock_* Empty nodes
into a manifest JSON, and exports a clean glTF Binary (.glb) for Three.js.

Usage:
  blender --background --python blender_prep_asset.py -- \
    --input assets/src/model.blend \
    --output assets/glb/model.glb \
    --manifest assets/glb/model.manifest.json
"""

import argparse
import json
import os
import sys

try:
    import bpy
    from mathutils import Vector
except ImportError:
    print("ERROR: Run this script inside Blender: blender --background --python blender_prep_asset.py -- ...", file=sys.stderr)
    sys.exit(1)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="Input .blend or .obj/.fbx/.gltf file")
    parser.add_argument("--output", required=True, help="Output .glb path")
    parser.add_argument("--manifest", required=True, help="Output manifest JSON path")
    parser.add_argument("--asset-id", default="", help="Optional asset ID override")
    return parser.parse_args(argv)


def import_source(path):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
    else:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        if ext == ".fbx":
            bpy.ops.import_scene.fbx(filepath=path)
        elif ext in (".glb", ".gltf"):
            bpy.ops.import_scene.gltf(filepath=path)
        elif ext == ".obj":
            bpy.ops.wm.obj_import(filepath=path)
        else:
            raise ValueError(f"Unsupported input format: {ext}")


def blender_to_three_vec(v):
    # Blender (X, Y, Z up) -> Three.js glTF (+Y up): (x, z, -y)
    return [round(float(v.x), 4), round(float(v.z), 4), round(float(-v.y), 4)]


def compute_bounds_and_tris():
    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    tris = 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or not obj.data:
            continue
        for corner in obj.bound_box:
            world_c = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, world_c.x)
            min_v.y = min(min_v.y, world_c.y)
            min_v.z = min(min_v.z, world_c.z)
            max_v.x = max(max_v.x, world_c.x)
            max_v.y = max(max_v.y, world_c.y)
            max_v.z = max(max_v.z, world_c.z)
        obj.data.calc_loop_triangles()
        tris += len(obj.data.loop_triangles)
    if min_v.x > max_v.x:
        min_v = Vector((0, 0, 0))
        max_v = Vector((0, 0, 0))
    t_min = blender_to_three_vec(min_v)
    t_max = blender_to_three_vec(max_v)
    lo = [min(t_min[i], t_max[i]) for i in range(3)]
    hi = [max(t_min[i], t_max[i]) for i in range(3)]
    return {"min": lo, "max": hi, "size": [round(hi[i] - lo[i], 4) for i in range(3)]}, tris


def extract_sockets():
    sockets = {}
    for obj in bpy.context.scene.objects:
        if obj.type == "EMPTY" and obj.name.startswith("sock_"):
            loc = obj.matrix_world.to_translation()
            rot = obj.matrix_world.to_euler()
            sockets[obj.name] = {
                "position": blender_to_three_vec(loc),
                "rotationEuler": [round(float(rot.x), 4), round(float(rot.z), 4), round(float(-rot.y), 4)],
            }
    return sockets


def main():
    args = parse_args()
    import_source(args.input)

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    bbox, tris = compute_bounds_and_tris()
    sockets = extract_sockets()

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    os.makedirs(os.path.dirname(os.path.abspath(args.manifest)), exist_ok=True)

    bpy.ops.export_scene.gltf(
        filepath=args.output,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )

    asset_id = args.asset_id or os.path.splitext(os.path.basename(args.output))[0]
    manifest = {
        "assetId": asset_id,
        "glb": os.path.basename(args.output),
        "units": "meters",
        "triangles": tris,
        "boundingBox": bbox,
        "sockets": sockets,
    }
    with open(args.manifest, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
    print(f"Exported {args.output} ({tris} tris, {len(sockets)} sockets)")


if __name__ == "__main__":
    main()
