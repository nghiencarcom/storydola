"""Headless Blender 4.5 script to normalize an external .glb asset.

Usage:
  blender --background --python scripts/doc3d/normalize_glb.py -- <input.glb> <output.glb> [target_height=2.0] [max_tris=25000]
"""

import os
import sys

import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv
    if "--" not in argv:
        raise ValueError("Missing '--' separator before script arguments.")
    args = argv[argv.index("--") + 1 :]
    if len(args) < 2:
        raise ValueError("Expected <input.glb> <output.glb> [target_height] [max_tris]")
    src = os.path.abspath(args[0])
    dst = os.path.abspath(args[1])
    target_height = float(args[2]) if len(args) >= 3 else 2.0
    max_tris = int(args[3]) if len(args) >= 4 else 25000
    return src, dst, target_height, max_tris


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mesh_objects():
    return [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]


def world_bbox(objs):
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    for obj in objs:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_x = min(min_x, wc.x)
            min_y = min(min_y, wc.y)
            min_z = min(min_z, wc.z)
            max_x = max(max_x, wc.x)
            max_y = max(max_y, wc.y)
            max_z = max(max_z, wc.z)
    return Vector((min_x, min_y, min_z)), Vector((max_x, max_y, max_z))


def decimate_if_needed(obj, max_tris):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    tri_count = sum(max(0, len(p.vertices) - 2) for p in mesh.polygons)
    eval_obj.to_mesh_clear()
    if tri_count <= max_tris or tri_count == 0:
        return
    ratio = max(0.05, min(1.0, float(max_tris) / float(tri_count)))
    mod = obj.modifiers.new(name="AutoDecimate", type="DECIMATE")
    mod.ratio = ratio
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def main():
    src, dst, target_height, max_tris = parse_args()
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=src)

    objs = mesh_objects()
    if not objs:
        raise RuntimeError(f"No mesh objects found in {src}")

    for obj in objs:
        decimate_if_needed(obj, max_tris)

    bpy.context.view_layer.update()
    bmin, bmax = world_bbox(objs)
    size = bmax - bmin
    height = max(size.z, 1e-4)
    scale = target_height / height
    center_x = (bmin.x + bmax.x) * 0.5
    center_y = (bmin.y + bmax.y) * 0.5
    base_z = bmin.z

    root = bpy.data.objects.new("NormalizedRoot", None)
    bpy.context.scene.collection.objects.link(root)
    for obj in objs:
        if obj.parent is None:
            obj.parent = root

    root.scale = (scale, scale, scale)
    root.location = (-center_x * scale, -center_y * scale, -base_z * scale)
    bpy.context.view_layer.update()

    bpy.ops.export_scene.gltf(
        filepath=dst,
        export_format="GLB",
        export_apply=True,
        use_selection=False,
    )


if __name__ == "__main__":
    main()
