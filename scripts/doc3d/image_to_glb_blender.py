"""Headless Blender 4.5 script to convert a 2D image (e.g. Banana 3 cutout or photo)
into a grounded, PBR-textured 3D standee .glb asset with front/back faces and crisp edges.

Usage:
  blender --background --python scripts/doc3d/image_to_glb_blender.py -- <input_image> <output.glb> [height=2.0] [thickness=0.06]
"""

import os
import sys

import bpy


def parse_args():
    argv = sys.argv
    if "--" not in argv:
        raise ValueError("Missing '--' separator before script arguments.")
    args = argv[argv.index("--") + 1 :]
    if len(args) < 2:
        raise ValueError("Expected <input_image> <output.glb> [height] [thickness]")
    src = os.path.abspath(args[0])
    dst = os.path.abspath(args[1])
    height = float(args[2]) if len(args) >= 3 else 2.0
    thickness = float(args[3]) if len(args) >= 4 else 0.06
    return src, dst, height, thickness


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def build_front_material(img):
    mat = bpy.data.materials.new(name="StandeeFrontMat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.65
    bsdf.inputs["Specular IOR Level"].default_value = 0.25

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.extension = "CLIP"

    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Enable alpha cutout for PNGs with transparent background (e.g. Banana 3 cutout)
    if hasattr(mat, "blend_method"):
        mat.blend_method = "CLIP"
    if hasattr(mat, "alpha_threshold"):
        mat.alpha_threshold = 0.45
    return mat


def build_edge_material():
    mat = bpy.data.materials.new(name="StandeeEdgeMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.09, 0.11, 0.16, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.55
        bsdf.inputs["Metallic"].default_value = 0.2
    return mat


def main():
    src, dst, target_height, thickness = parse_args()
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    clear_scene()

    img = bpy.data.images.load(src, check_existing=True)
    img_w = max(1, img.size[0])
    img_h = max(1, img.size[1])
    aspect = float(img_w) / float(img_h)
    width = target_height * aspect
    half_w = width * 0.5
    half_t = thickness * 0.5

    # Build a clean thin box standing upright on Z = 0, facing -Y / +Y
    verts = [
        (-half_w, -half_t, 0.0),
        (half_w, -half_t, 0.0),
        (half_w, -half_t, target_height),
        (-half_w, -half_t, target_height),
        (-half_w, half_t, 0.0),
        (half_w, half_t, 0.0),
        (half_w, half_t, target_height),
        (-half_w, half_t, target_height),
    ]
    faces = [
        (0, 1, 2, 3),  # front
        (5, 4, 7, 6),  # back
        (4, 0, 3, 7),  # left
        (1, 5, 6, 2),  # right
        (3, 2, 6, 7),  # top
        (4, 5, 1, 0),  # bottom
    ]

    mesh = bpy.data.meshes.new("ImageStandeeMesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()

    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_coords = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for poly_idx, poly in enumerate(mesh.polygons):
        for loop_idx, uv_idx in enumerate(poly.loop_indices):
            if poly_idx in (0, 1):
                uv_layer.data[uv_idx].uv = uv_coords[loop_idx]
            else:
                uv_layer.data[uv_idx].uv = (0.0, 0.0)

    obj = bpy.data.objects.new("ImageStandee", mesh)
    bpy.context.scene.collection.objects.link(obj)

    front_mat = build_front_material(img)
    edge_mat = build_edge_material()
    obj.data.materials.append(front_mat)
    obj.data.materials.append(edge_mat)

    for poly_idx, poly in enumerate(mesh.polygons):
        poly.material_index = 0 if poly_idx in (0, 1) else 1

    bpy.ops.export_scene.gltf(
        filepath=dst,
        export_format="GLB",
        export_apply=True,
        use_selection=False,
    )


if __name__ == "__main__":
    main()
