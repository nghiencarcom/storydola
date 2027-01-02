#!/usr/bin/env python3
"""
Pro Blender 4.5 LTS NLA 3D Animation Director for StoryAI Studio.

Follows a real 3D studio pipeline:
  1. Loads sculpted / AI-generated rigged characters (.glb/.fbx) from assets/3d/characters/
  2. Imports mocap / Mixamo-standard motion clips (.fbx/.glb) from assets/3d/actions/
  3. Sequences & blends actions on Blender NLA Tracks with snappy comedy speed scaling
  4. Attaches props (.glb/.fbx) to character bones via CHILD_OF constraints or Rigid Body physics
  5. Loads real 3D environments (.glb/.fbx) from assets/3d/sets/ (with clean studio fallback)
  6. Renders with EEVEE Next, AgX color management, 3-point lighting, and camera Depth of Field

Usage:
  blender --background --python scripts/doc3d/render_nla_blender.py -- --check
  blender --background --python scripts/doc3d/render_nla_blender.py -- \
    --config /path/to/nla_scene.json \
    --output /path/to/video_only.mp4 \
    --width 720 --height 1280 --fps 30 --samples 12
"""
import argparse
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv
    argv = argv[argv.index("--") + 1:] if "--" in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="")
    parser.add_argument("--output", default="")
    parser.add_argument("--width", type=int, default=720)
    parser.add_argument("--height", type=int, default=1280)
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--check", action="store_true")
    return parser.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_asset(filepath):
    ext = os.path.splitext(filepath)[1].lower()
    before = set(bpy.data.objects)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=filepath)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=filepath, use_anim=True, automatic_bone_orientation=True)
    else:
        raise ValueError(f"Unsupported 3D asset extension: {ext}")
    return [obj for obj in bpy.data.objects if obj not in before]


def find_armature(objects):
    for obj in objects:
        if obj.type == "ARMATURE":
            return obj
    return None


def find_bone_name(armature, preferred_names, fallback_tokens):
    if not armature or armature.type != "ARMATURE":
        return None
    bone_names = [b.name for b in armature.data.bones]
    for pref in preferred_names:
        if pref in bone_names:
            return pref
    lower_map = {name.lower(): name for name in bone_names}
    for tok in fallback_tokens:
        t = tok.lower()
        for low, real in lower_map.items():
            if t in low:
                return real
    return None


def resolve_path(base_dir, raw):
    if not raw:
        return ""
    if os.path.isabs(raw):
        return raw
    cand = os.path.join(base_dir, raw)
    if os.path.exists(cand):
        return cand
    return os.path.abspath(raw)


def setup_studio_fallback_set():
    # Clean warm studio floor with PASSIVE Rigid Body collider
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    mat = bpy.data.materials.new("StudioFloorMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.86, 0.82, 0.76, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.55
    floor.data.materials.append(mat)
    try:
        bpy.ops.rigidbody.object_add(type="PASSIVE")
    except Exception:
        pass
    return floor


def setup_world_and_lighting(cfg):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("NLAWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.78, 0.84, 0.94, 1.0)
        bg.inputs["Strength"].default_value = float(cfg.get("worldStrength", 0.45))

    hdri_path = cfg.get("hdriPath")
    if hdri_path and os.path.exists(hdri_path):
        nt = world.node_tree
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(hdri_path)
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])

    # Warm key, cool fill, crisp rim
    lights = [
        ("KeyLight", (3.6, -4.2, 5.2), 280.0, (1.0, 0.91, 0.78), 3.0, (math.radians(52), 0, math.radians(36))),
        ("FillLight", (-4.0, -3.5, 3.0), 90.0, (0.76, 0.87, 1.0), 3.5, (math.radians(66), 0, math.radians(-42))),
        ("RimLight", (0.2, 3.8, 3.6), 160.0, (1.0, 0.95, 0.86), 2.5, (math.radians(-58), 0, 0)),
    ]
    for name, loc, energy, color, size, rot in lights:
        bpy.ops.object.light_add(type="AREA", location=loc)
        lgt = bpy.context.active_object
        lgt.name = name
        lgt.data.energy = energy
        lgt.data.color = color
        lgt.data.size = size
        lgt.rotation_euler = rot


def apply_nla_actions(armature, actions_cfg, base_dir, fps):
    if not armature:
        return
    if not armature.animation_data:
        armature.animation_data_create()
    # Push any existing default action down or clear it cleanly
    if armature.animation_data.action:
        armature.animation_data.action = None

    for idx, act_cfg in enumerate(actions_cfg or []):
        clip_path = resolve_path(base_dir, act_cfg.get("file", ""))
        if not clip_path or not os.path.exists(clip_path):
            print(f"[NLA] Skipping missing action file: {clip_path}")
            continue

        temp_objs = import_asset(clip_path)
        src_arm = find_armature(temp_objs)
        src_action = None
        if src_arm and src_arm.animation_data and src_arm.animation_data.action:
            src_action = src_arm.animation_data.action.copy()
            src_action.name = act_cfg.get("name") or f"{armature.name}_act_{idx}"
        for obj in temp_objs:
            bpy.data.objects.remove(obj, do_unlink=True)
        if not src_action:
            print(f"[NLA] No action found inside {clip_path}")
            continue

        track = armature.animation_data.nla_tracks.new()
        track.name = f"Track_{idx}_{src_action.name}"
        start_sec = float(act_cfg.get("startSec", 0.0))
        start_frame = int(round(start_sec * fps)) + 1
        strip = track.strips.new(src_action.name, start_frame, src_action)

        speed = float(act_cfg.get("speed", 1.35))
        if speed > 0:
            strip.scale = 1.0 / speed
        strip.blend_in = float(act_cfg.get("blendInFrames", 5.0))
        strip.blend_out = float(act_cfg.get("blendOutFrames", 4.0))
        strip.repeat = float(act_cfg.get("repeat", 1.0))
        strip.extrapolation = act_cfg.get("extrapolation", "HOLD_FORWARD")


def apply_root_motion(root_obj, motion_list, fps):
    if not root_obj or not motion_list:
        return
    for seg in motion_list:
        f_start = int(round(float(seg.get("startSec", 0.0)) * fps)) + 1
        f_end = int(round(float(seg.get("endSec", seg.get("startSec", 0.0) + 1.0)) * fps)) + 1
        start_pos = seg.get("startPos", [0, 0, 0])
        end_pos = seg.get("endPos", start_pos)
        facing_deg = float(seg.get("facingDeg", 0.0))

        root_obj.location = Vector(start_pos)
        root_obj.rotation_euler = (0, 0, math.radians(facing_deg))
        root_obj.keyframe_insert(data_path="location", frame=f_start)
        root_obj.keyframe_insert(data_path="rotation_euler", frame=f_start)

        root_obj.location = Vector(end_pos)
        root_obj.keyframe_insert(data_path="location", frame=f_end)
        root_obj.keyframe_insert(data_path="rotation_euler", frame=f_end)


def attach_prop_to_bone(prop_root, armature, bone_name, attach_start, attach_end, fps):
    cns = prop_root.constraints.new(type="CHILD_OF")
    cns.name = f"Follow_{bone_name}"
    cns.target = armature
    cns.subtarget = bone_name
    f_on = int(round(attach_start * fps)) + 1
    f_off = int(round(attach_end * fps)) + 1
    cns.influence = 0.0
    cns.keyframe_insert(data_path="influence", frame=max(1, f_on - 1))
    cns.influence = 1.0
    cns.keyframe_insert(data_path="influence", frame=f_on)
    cns.influence = 1.0
    cns.keyframe_insert(data_path="influence", frame=f_off)
    cns.influence = 0.0
    cns.keyframe_insert(data_path="influence", frame=f_off + 1)


def setup_camera_shots(shots, char_roots, fps):
    cam_data = bpy.data.cameras.new("NLACam")
    cam_data.lens = 35.0
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = 4.0
    cam = bpy.data.objects.new("NLACam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    target = bpy.data.objects.new("NLACamTarget", None)
    bpy.context.collection.objects.link(target)
    target.location = (0, 0, 1.0)
    cam_data.dof.focus_object = target

    track = cam.constraints.new(type="TRACK_TO")
    track.target = target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    if not shots:
        cam.location = (0.0, -4.6, 1.6)
        cam.keyframe_insert(data_path="location", frame=1)
        return cam, target

    for shot in shots:
        f_s = int(round(float(shot.get("startSec", 0.0)) * fps)) + 1
        f_e = int(round(float(shot.get("endSec", shot.get("startSec", 0.0) + 2.0)) * fps)) + 1
        cam_pos = shot.get("cameraStart", [0.0, -4.6, 1.6])
        cam_end = shot.get("cameraEnd", cam_pos)
        tgt_pos = shot.get("targetPos", [0.0, 0.0, 1.0])
        tgt_end = shot.get("targetEnd", tgt_pos)
        lens = float(shot.get("lens", 35.0))

        cam.location = Vector(cam_pos)
        cam.keyframe_insert(data_path="location", frame=f_s)
        cam.location = Vector(cam_end)
        cam.keyframe_insert(data_path="location", frame=f_e)

        target.location = Vector(tgt_pos)
        target.keyframe_insert(data_path="location", frame=f_s)
        target.location = Vector(tgt_end)
        target.keyframe_insert(data_path="location", frame=f_e)

        cam_data.lens = lens
        cam_data.keyframe_insert(data_path="lens", frame=f_s)

    return cam, target


def configure_render(out_path, width, height, fps, samples, duration_sec):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = samples
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.frame_start = 1
    scene.frame_end = max(1, int(round(duration_sec * fps)))

    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        scene.view_settings.view_transform = "Standard"

    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "MEDIUM"
    scene.render.ffmpeg.audio_codec = "NONE"

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    scene.render.filepath = os.path.abspath(out_path)


def main():
    args = parse_args()
    if args.check:
        print(f"[NLA] Blender {bpy.app.version_string} ready (EEVEE Next + NLA + Mixamo bone map + Rigid Body).")
        return

    if not args.config or not os.path.exists(args.config):
        raise SystemExit(f"[NLA] Missing --config file: {args.config}")
    if not args.output:
        raise SystemExit("[NLA] Missing --output path")

    base_dir = os.path.dirname(os.path.abspath(args.config))
    with open(args.config, "r", encoding="utf-8") as f:
        cfg = json.load(f)

    clear_scene()
    setup_world_and_lighting(cfg)

    # 1. Environment set (.glb/.fbx or clean studio floor)
    set_path = resolve_path(base_dir, cfg.get("setGlb", ""))
    if set_path and os.path.exists(set_path):
        import_asset(set_path)
    else:
        setup_studio_fallback_set()

    # 2. Rigged characters + NLA action sequencing
    char_map = {}
    char_armatures = {}
    fps = int(cfg.get("fps", args.fps))
    for ch in cfg.get("characters", []):
        cid = ch.get("id", "char")
        cpath = resolve_path(base_dir, ch.get("file", ""))
        if not cpath or not os.path.exists(cpath):
            print(f"[NLA] Skipping missing character {cid}: {cpath}")
            continue
        objs = import_asset(cpath)
        arm = find_armature(objs)
        root = bpy.data.objects.new(f"CharRoot_{cid}", None)
        bpy.context.collection.objects.link(root)
        scale_val = float(ch.get("scale", 1.0))
        root.scale = (scale_val, scale_val, scale_val)
        for o in objs:
            if o.parent is None:
                o.parent = root
        char_map[cid] = root
        char_armatures[cid] = arm
        apply_nla_actions(arm, ch.get("actions", []), base_dir, fps)
        apply_root_motion(root, ch.get("rootMotion", []), fps)

    # 3. Interactive props (CHILD_OF bone attachment or Rigid Body physics)
    for pr in cfg.get("props", []):
        pid = pr.get("id", "prop")
        ppath = resolve_path(base_dir, pr.get("file", ""))
        if not ppath or not os.path.exists(ppath):
            print(f"[NLA] Skipping missing prop {pid}: {ppath}")
            continue
        objs = import_asset(ppath)
        root = bpy.data.objects.new(f"PropRoot_{pid}", None)
        bpy.context.collection.objects.link(root)
        root.location = Vector(pr.get("startPos", [0, 0, 1.0]))
        sc = float(pr.get("scale", 1.0))
        root.scale = (sc, sc, sc)
        for o in objs:
            if o.parent is None:
                o.parent = root
            if pr.get("rigidBody") == "active" and o.type == "MESH":
                bpy.context.view_layer.objects.active = o
                try:
                    bpy.ops.rigidbody.object_add(type="ACTIVE")
                    o.rigid_body.mass = float(pr.get("mass", 1.0))
                    o.rigid_body.restitution = float(pr.get("restitution", 0.35))
                except Exception:
                    pass
        attach = pr.get("attach")
        if attach and attach.get("characterId") in char_armatures:
            arm = char_armatures[attach["characterId"]]
            slot = attach.get("bone", "RightHand")
            bname = find_bone_name(
                arm,
                [f"mixamorig:{slot}", f"mixamorig_{slot}", slot],
                [slot],
            )
            if bname:
                attach_prop_to_bone(
                    root,
                    arm,
                    bname,
                    float(attach.get("startSec", 0.0)),
                    float(attach.get("endSec", 999.0)),
                    fps,
                )

    # 4. Camera shots & lookdev
    setup_camera_shots(cfg.get("shots", []), char_map, fps)
    duration_sec = float(cfg.get("durationSec", 12.0))
    configure_render(args.output, args.width, args.height, fps, args.samples, duration_sec)

    print(f"[NLA] Rendering {args.width}x{args.height} @ {fps}fps ({bpy.context.scene.frame_end} frames) -> {args.output}")
    bpy.ops.render.render(animation=True)
    print(f"[NLA] Done -> {args.output}")


if __name__ == "__main__":
    main()
