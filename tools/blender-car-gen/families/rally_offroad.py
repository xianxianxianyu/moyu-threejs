#!/usr/bin/env python3
"""
Moyu Horizon Fleet — Family 2: `rally-offroad` (100% Original MIT Blender 5.3 SubD Generator).

Generates 3 iconic Horizon 5 Rally & Baja Off-Road vehicles from declarative JSON blueprints:
  1. `groupb-stratos-rally`  — Delta-B Homologation Rally (wide box-flares, 4-pod hood lights, roof scoop, high rally wing, red mudflaps, rollcage)
  2. `baja-trophy-v8`        — Baja-800 Trophy Truck (cut-out fenders, exposed long-travel A-arms + dual coilovers, aluminum skidplate, roof LED bar, open tubular cage bed with 2 angled full-size spare desert tires)
  3. `dakar-crawler-4x4`     — Atlas-4x4 Expedition Crawler (boxy bevelled hard-top 4x4, steel bullbar + winch fairlead, A-pillar snorkel, roof expedition rack + 4 light pods, tailgate full-size spare tire, solid axles + coil springs)

Usage:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/families/rally_offroad.py \
    --blueprint tools/blender-car-gen/blueprints/rally-offroad/groupb-stratos-rally.json \
    --out /tmp/groupb-stratos-rally-raw.glb

Coordinate convention:
  - Authored in Blender Z-up (+X right, +Y forward, +Z up, minZ = 0.000 m).
  - Exported with `export_yup=True` -> canonical moyu-threejs (-Z forward, +Y up, +X right, minY = 0.000 m).

License: MIT (100% original procedural geometry, zero third-party meshes).
"""

import argparse
import json
import math
import os
import sys
from typing import Any

import bpy
import bmesh
from mathutils import Matrix, Vector


# ---------------------------------------------------------------------------
# Math & Color Utilities
# ---------------------------------------------------------------------------
def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def smoothstep(e0: float, e1: float, x: float) -> float:
    if e1 == e0:
        return 0.0
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def gauss(x: float, mu: float, sigma: float) -> float:
    d = (x - mu) / sigma
    return math.exp(-0.5 * d * d)


def hex_to_linear_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0

    def srgb_to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b), alpha)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


# ---------------------------------------------------------------------------
# Material Library (Canonical 15 StandardCarRig Slots)
# ---------------------------------------------------------------------------
def make_material(
    name: str,
    slot: str,
    base_rgba: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat: float = 0.0,
    emissive: tuple[float, float, float] | None = None,
    emissive_strength: float = 1.0,
    blend: bool = False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["moyuSlot"] = slot
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.08
    if blend:
        bsdf.inputs["Alpha"].default_value = base_rgba[3]
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emissive is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def create_material_library(colors: dict[str, str]) -> dict[str, bpy.types.Material]:
    paint_rgba = hex_to_linear_rgba(colors.get("bodyPaint", "#1B4FD6"))
    rim_rgba = hex_to_linear_rgba(colors.get("rim", "#D4A63A"))
    caliper_rgba = hex_to_linear_rgba(colors.get("brakeCaliper", "#D92318"))
    accent_rgba = hex_to_linear_rgba(colors.get("accent", "#E02018"))
    yellow_rgba = hex_to_linear_rgba(colors.get("badgeYellow", "#F2C41A"))

    return {
        "bodyPaint": make_material(
            "mat_bodyPaint", "bodyPaint", paint_rgba, metallic=0.40, roughness=0.22, coat=0.95
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.045, 0.050, 0.058, 1.0), metallic=0.14, roughness=0.28, coat=0.75
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.06, 0.11, 0.16, 0.34), metallic=0.10, roughness=0.05, coat=1.0, blend=True
        ),
        "underbody": make_material(
            "mat_underbody", "darkTrim", (0.032, 0.034, 0.038, 1.0), metallic=0.16, roughness=0.58
        ),
        "rim": make_material(
            "mat_rim", "rim", rim_rgba, metallic=0.88, roughness=0.22, coat=0.35
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.042, 0.044, 0.048, 1.0), metallic=0.0, roughness=0.84
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.58, 0.61, 0.66, 1.0), metallic=0.72, roughness=0.30
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", caliper_rgba, metallic=0.24, roughness=0.22, coat=0.9
        ),
        "headlight": make_material(
            "mat_headlight", "headlight", (0.94, 0.97, 1.0, 1.0), metallic=0.10, roughness=0.06,
            emissive=(0.90, 0.96, 1.0), emissive_strength=5.0
        ),
        "taillight": make_material(
            "mat_taillight", "taillight", (0.70, 0.02, 0.04, 1.0), metallic=0.10, roughness=0.08,
            emissive=(1.0, 0.06, 0.08), emissive_strength=4.8
        ),
        "chromeTrim": make_material(
            "mat_chromeTrim", "chrome", (0.82, 0.85, 0.90, 1.0), metallic=0.96, roughness=0.12
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", yellow_rgba, metallic=0.22, roughness=0.22, coat=0.85
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.06, 0.064, 0.072, 1.0), metallic=0.02, roughness=0.70
        ),
        "interiorTrim": make_material(
            "mat_interiorTrim", "interiorAccent", accent_rgba, metallic=0.06, roughness=0.45
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.036, 0.038, 0.044, 1.0), metallic=0.0, roughness=0.90
        ),
    }


# ---------------------------------------------------------------------------
# UV & Object Finalization Helpers
# ---------------------------------------------------------------------------
def apply_box_uvs(bm: bmesh.types.BMesh, scale: float = 0.5) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale + 0.5, co.y * scale + 0.5
            elif ax >= ay:
                u, v = co.y * scale + 0.5, co.z * scale
            else:
                u, v = co.x * scale + 0.5, co.z * scale
            loop[uv_layer].uv = (u, v)


def apply_cylindrical_wheel_uvs(bm: bmesh.types.BMesh, half_width: float) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    inv_w = 0.5 / max(0.05, half_width)
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = clamp(co.x * inv_w + 0.5, 0.0, 1.0)
            v = (math.atan2(co.y, co.z) / (2.0 * math.pi)) + 0.5
            loop[uv_layer].uv = (u, v)


def apply_polar_disc_uvs(bm: bmesh.types.BMesh, radius: float) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    inv_r = 0.5 / max(0.05, radius)
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = clamp(co.y * inv_r + 0.5, 0.0, 1.0)
            v = clamp(co.z * inv_r + 0.5, 0.0, 1.0)
            loop[uv_layer].uv = (u, v)


def finish_object(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    *,
    mirror_x: bool = False,
    subsurf: int = 0,
    bevel_width: float = 0.0,
    bevel_segments: int = 2,
    weighted_normal: bool = True,
    smooth: bool = True,
    uv_mode: str = "box",
    uv_scale: float = 0.45,
    uv_param: float = 0.2,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if uv_mode == "box":
        apply_box_uvs(bm, uv_scale)
    elif uv_mode == "wheel":
        apply_cylindrical_wheel_uvs(bm, uv_param)
    elif uv_mode == "disc":
        apply_polar_disc_uvs(bm, uv_param)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth and len(mesh.polygons) > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = location
    obj.rotation_euler = rotation
    obj.data.materials.append(mat)

    if mirror_x:
        m_mir = obj.modifiers.new(name="MirrorX", type="MIRROR")
        m_mir.use_axis = (True, False, False)
        m_mir.use_clip = True
        m_mir.merge_threshold = 0.002

    if bevel_width > 0.0:
        m_bev = obj.modifiers.new(name="Bevel", type="BEVEL")
        m_bev.width = bevel_width
        m_bev.segments = bevel_segments
        m_bev.limit_method = "ANGLE"
        m_bev.angle_limit = math.radians(32.0)

    if subsurf > 0:
        m_sub = obj.modifiers.new(name="Subsurf", type="SUBSURF")
        m_sub.subdivision_type = "CATMULL_CLARK"
        m_sub.levels = subsurf
        m_sub.render_levels = subsurf
        m_sub.use_creases = True

    if weighted_normal and smooth:
        m_wn = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
        m_wn.keep_sharp = True
        m_wn.weight = 68

    return obj


def make_empty(
    name: str,
    parent: bpy.types.Object | None,
    loc: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    obj.rotation_euler = rot
    return obj


# ---------------------------------------------------------------------------
# High-Craft BMesh Primitives (Boxes, Tubes, Helical Coils, Cylinders, Lamps)
# ---------------------------------------------------------------------------
def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    bevel_segs: int = 2,
) -> None:
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret["verts"]
    mat = (
        Matrix.Translation(Vector(center))
        @ Matrix.Rotation(rot_euler[2], 4, "Z")
        @ Matrix.Rotation(rot_euler[1], 4, "Y")
        @ Matrix.Rotation(rot_euler[0], 4, "X")
        @ Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    )
    bmesh.ops.transform(bm, matrix=mat, verts=verts)
    if bevel > 0.0:
        vset = set(verts)
        edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=bevel_segs, affect="EDGES", clamp_overlap=True)


def add_cylinder_between(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    r0: float,
    r1: float | None = None,
    segs: int = 10,
    cap_ends: bool = True,
) -> None:
    if r1 is None:
        r1 = r0
    dv = p1 - p0
    length = dv.length
    if length < 1e-5:
        return
    axis = dv.normalized()
    up_ref = Vector((0.0, 0.0, 1.0))
    if abs(axis.dot(up_ref)) > 0.96:
        up_ref = Vector((1.0, 0.0, 0.0))
    side = axis.cross(up_ref).normalized()
    up = side.cross(axis).normalized()

    ring0, ring1 = [], []
    for s in range(segs):
        ang = (2.0 * math.pi * s) / segs
        ca, sa = math.cos(ang), math.sin(ang)
        dir_v = side * ca + up * sa
        ring0.append(bm.verts.new(p0 + dir_v * r0))
        ring1.append(bm.verts.new(p1 + dir_v * r1))

    for s in range(segs):
        sn = (s + 1) % segs
        bm.faces.new((ring0[s], ring0[sn], ring1[sn], ring1[s]))
    if cap_ends:
        bm.faces.new(list(reversed(ring0)))
        bm.faces.new(ring1)


def add_swept_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radius_x: float,
    radius_z: float,
    segs: int = 8,
    closed_caps: bool = True,
) -> None:
    rings: list[list[bmesh.types.BMVert]] = []
    n = len(pts)
    if n < 2:
        return
    for i, p in enumerate(pts):
        if i == 0:
            tan = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tan = (pts[-1] - pts[-2]).normalized()
        else:
            tan = (pts[i + 1] - pts[i - 1]).normalized()
        up_ref = Vector((0.0, 0.0, 1.0))
        if abs(tan.dot(up_ref)) > 0.95:
            up_ref = Vector((1.0, 0.0, 0.0))
        side = tan.cross(up_ref).normalized()
        up = side.cross(tan).normalized()
        ring = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            v_pos = p + side * (math.cos(ang) * radius_x) + up * (math.sin(ang) * radius_z)
            ring.append(bm.verts.new(v_pos))
        rings.append(ring)

    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    if closed_caps and len(rings) >= 2:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])


def add_helical_spring(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    coil_radius: float,
    wire_radius: float,
    turns: float = 6.5,
    steps_per_turn: int = 9,
    tube_segs: int = 5,
) -> None:
    """Real 3D helical coilover shock spring swept cleanly between p0 and p1."""
    dv = p1 - p0
    if dv.length < 1e-4:
        return
    axis = dv.normalized()
    up_ref = Vector((1.0, 0.0, 0.0))
    if abs(axis.dot(up_ref)) > 0.92:
        up_ref = Vector((0.0, 1.0, 0.0))
    u_vec = axis.cross(up_ref).normalized()
    v_vec = axis.cross(u_vec).normalized()

    total_steps = max(12, int(turns * steps_per_turn))
    pts: list[Vector] = []
    for i in range(total_steps + 1):
        t = i / total_steps
        ang = 2.0 * math.pi * turns * t
        center = p0.lerp(p1, t)
        offset = u_vec * (math.cos(ang) * coil_radius) + v_vec * (math.sin(ang) * coil_radius)
        pts.append(center + offset)
    add_swept_tube(bm, pts, wire_radius, wire_radius, segs=tube_segs, closed_caps=True)


def add_round_lamp_pod(
    bm_housing: bmesh.types.BMesh,
    bm_bezel: bmesh.types.BMesh,
    bm_lens: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    depth: float,
    aim_dir: Vector = Vector((0.0, 1.0, 0.0)),
    segs: int = 16,
) -> None:
    """Sculpted circular rally/off-road auxiliary lamp pod with housing, chrome bezel ring & glowing lens."""
    fwd = aim_dir.normalized()
    up_ref = Vector((0.0, 0.0, 1.0))
    if abs(fwd.dot(up_ref)) > 0.95:
        up_ref = Vector((1.0, 0.0, 0.0))
    side = fwd.cross(up_ref).normalized()
    up = side.cross(fwd).normalized()

    # Tapered aerodynamic housing bucket extending backward from center
    p_back = center - fwd * depth
    p_mid = center - fwd * (depth * 0.42)
    p_front = center + fwd * 0.006
    add_cylinder_between(bm_housing, p_back, p_mid, radius * 0.62, radius * 1.06, segs=segs, cap_ends=True)
    add_cylinder_between(bm_housing, p_mid, p_front, radius * 1.06, radius * 1.04, segs=segs, cap_ends=True)

    # Chrome parabolic rim bezel around front face
    bezel_pts: list[Vector] = []
    for s in range(segs + 1):
        a = (2.0 * math.pi * s) / segs
        bezel_pts.append(center + fwd * 0.010 + (side * math.cos(a) + up * math.sin(a)) * (radius * 0.95))
    add_swept_tube(bm_bezel, bezel_pts, radius * 0.11, radius * 0.11, segs=6, closed_caps=False)

    # Slightly convex glowing lens disc seated cleanly inside bezel
    add_cylinder_between(
        bm_lens,
        center + fwd * 0.002,
        center + fwd * 0.016,
        radius * 0.88,
        radius * 0.78,
        segs=segs,
        cap_ends=True,
    )


# ---------------------------------------------------------------------------
# Shared Rugged Off-Road Wheels: Chunky Treaded Tires + Sculpted Beadlock / OZ Rims
# ---------------------------------------------------------------------------
def build_chunky_offroad_tire(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
    tread_blocks: int = 28,
    tread_depth: float = 0.018,
    is_mud_terrain: bool = True,
) -> bpy.types.Object:
    """
    Build a rugged chunky off-road / rally tire with a rounded high-profile carcass PLUS
    real 3D staggered shoulder & center tread lugs!
    Note: Total outer radius including tread lugs strictly equals `outer_r` so `minZ = 0.000 m`.
    """
    bm = bmesh.new()
    base_r = outer_r - tread_depth * 0.85

    # 1. Rounded high-profile tire carcass
    profile_2d = [
        (-half_w * 0.84, rim_r),
        (-half_w * 0.95, lerp(rim_r, base_r, 0.18)),
        (-half_w * 1.03, lerp(rim_r, base_r, 0.50)),
        (-half_w * 0.99, lerp(rim_r, base_r, 0.82)),
        (-half_w * 0.86, base_r - 0.006),
        (-half_w * 0.45, base_r),
        (0.0, base_r + 0.002),
        (+half_w * 0.45, base_r),
        (+half_w * 0.86, base_r - 0.006),
        (+half_w * 0.99, lerp(rim_r, base_r, 0.82)),
        (+half_w * 1.03, lerp(rim_r, base_r, 0.50)),
        (+half_w * 0.95, lerp(rim_r, base_r, 0.18)),
        (+half_w * 0.84, rim_r),
    ]
    circ_segs = 32
    rings = []
    for i in range(circ_segs):
        ang = (2.0 * math.pi * i) / circ_segs
        cy, cz = math.cos(ang), math.sin(ang)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile_2d])
    np_pts = len(profile_2d)
    for i in range(circ_segs):
        r0, r1 = rings[i], rings[(i + 1) % circ_segs]
        for j in range(np_pts - 1):
            bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))

    # 2. Real 3D Staggered Shoulder & Center Knobby Tread Lugs (capped cleanly at outer_r!)
    pitch = (2.0 * math.pi) / tread_blocks
    lug_arc = pitch * (0.44 if is_mud_terrain else 0.50)

    def add_tread_lug(ang_c: float, x0: float, x1: float, r_in: float, r_out: float, skew: float = 0.0) -> None:
        a0 = ang_c - lug_arc * 0.5
        a1 = ang_c + lug_arc * 0.5
        a0_t = ang_c - lug_arc * 0.36
        a1_t = ang_c + lug_arc * 0.36
        x0_t = lerp(x0, x1, 0.11)
        x1_t = lerp(x0, x1, 0.89)

        def pt(x: float, a: float, r: float) -> bmesh.types.BMVert:
            return bm.verts.new(Vector((x, math.cos(a) * r, math.sin(a) * r)))

        b0 = pt(x0, a0, r_in)
        b1 = pt(x1, a0 + skew, r_in)
        b2 = pt(x1, a1 + skew, r_in)
        b3 = pt(x0, a1, r_in)

        t0 = pt(x0_t, a0_t, r_out)
        t1 = pt(x1_t, a0_t + skew, r_out)
        t2 = pt(x1_t, a1_t + skew, r_out)
        t3 = pt(x0_t, a1_t, r_out)

        # Fully closed watertight 6-face solid lug block so normals ALWAYS point outward!
        bm.faces.new((t0, t1, t2, t3))
        bm.faces.new((b3, b2, b1, b0))
        bm.faces.new((b0, b1, t1, t0))
        bm.faces.new((b1, b2, t2, t1))
        bm.faces.new((b2, b3, t3, t2))
        bm.faces.new((b3, b0, t0, t3))

    r_lug_base = base_r - 0.014
    for i in range(tread_blocks):
        ang = i * pitch
        stagger = pitch * 0.5
        # Left & Right staggered aggressive shoulder blocks rooted deeply inside tire shoulder!
        add_tread_lug(ang, -half_w * 0.89, -half_w * 0.40, r_lug_base, outer_r, skew=0.035)
        add_tread_lug(ang + stagger, +half_w * 0.40, +half_w * 0.89, r_lug_base, outer_r, skew=-0.035)
        # Center alternating chevron/knobby mud lugs
        if is_mud_terrain:
            add_tread_lug(ang + pitch * 0.25, -half_w * 0.34, +half_w * 0.04, r_lug_base, outer_r, skew=0.055)
            add_tread_lug(ang + pitch * 0.75, -half_w * 0.04, +half_w * 0.34, r_lug_base, outer_r, skew=-0.055)
        else:
            add_tread_lug(ang + pitch * 0.25, -half_w * 0.34, +half_w * 0.34, r_lug_base, outer_r, skew=0.025)

    return finish_object(
        name,
        bm,
        mat,
        parent,
        subsurf=0,
        weighted_normal=True,
        smooth=True,
        uv_mode="wheel",
        uv_param=half_w,
    )


def add_sculpted_spoke_beam(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    w0: float,
    w1: float,
    d0: float,
    d1: float,
    sign_out: float,
) -> None:
    """Crisp flat-faced machined spoke beam from p0 -> p1 (NO thin cylinder rods!)."""
    axis = p1 - p0
    axis_yz = Vector((0.0, axis.y, axis.z)).normalized()
    tang = Vector((0.0, -axis_yz.z, axis_yz.y))
    out_x = Vector((sign_out, 0.0, 0.0))

    stations = [
        (p0, w0, d0),
        (p0.lerp(p1, 0.5) - out_x * 0.004, 0.5 * (w0 + w1), 0.5 * (d0 + d1)),
        (p1, w1, d1),
    ]
    rings = []
    for (pt, w, d) in stations:
        hw = w * 0.5
        hw_face = hw * 0.76
        ring = [
            bm.verts.new(pt + tang * hw_face + out_x * 0.004),
            bm.verts.new(pt - tang * hw_face + out_x * 0.004),
            bm.verts.new(pt - tang * hw - out_x * 0.004),
            bm.verts.new(pt - tang * (hw * 0.80) - out_x * d),
            bm.verts.new(pt + tang * (hw * 0.80) - out_x * d),
            bm.verts.new(pt + tang * hw - out_x * 0.004),
        ]
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(6):
            sn = (s + 1) % 6
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def build_offroad_rim_assembly(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
    style: str = "oz_rally",
    spoke_count: int = 12,
    include_lugs: bool = True,
) -> None:
    """
    Build sculpted motorsport/off-road wheel rims:
      - `oz_rally`: Iconic gold OZ Racing / Speedline multi-spoke rally dish wheel
      - `baja_beadlock`: Heavy deep-dish 8-spoke desert beadlock rim with 16 chrome perimeter clamp bolts
      - `dakar_beadlock`: Thick heavy-duty 5-spoke expedition beadlock rim with 16 bolts & locking hub
    """
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    # 1. Deep Stepped Outer Barrel
    barrel_profile = [
        (-sign_out * half_w * 0.82, rim_r - 0.018),
        (-sign_out * half_w * 0.84, rim_r + 0.006),
        (+sign_out * half_w * 0.82, rim_r + 0.006),
        (+sign_out * half_w * 0.92, rim_r + 0.012),
        (+sign_out * half_w * 0.92, rim_r - 0.016),
        (+sign_out * half_w * 0.72, rim_r - 0.028),
        (-sign_out * half_w * 0.78, rim_r - 0.028),
    ]
    segs = 32
    b_rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        b_rings.append([bm_rim.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in barrel_profile])
    nb = len(barrel_profile)
    for i in range(segs):
        r0, r1 = b_rings[i], b_rings[(i + 1) % segs]
        for j in range(nb):
            jn = (j + 1) % nb
            bm_rim.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # 2. Central Hub Boss (recessed rugged dish!)
    hub_outer_r = 0.088 if style == "oz_rally" else 0.092
    hub_x_face = half_w * (0.58 if style == "oz_rally" else 0.44)
    hub_profile = [
        (sign_out * 0.014, hub_outer_r),
        (sign_out * hub_x_face, hub_outer_r * 0.94),
        (sign_out * (hub_x_face + 0.014), hub_outer_r * 0.68),
        (sign_out * (hub_x_face + 0.014), 0.026),
        (sign_out * 0.014, 0.026),
    ]
    h_rings = []
    for i in range(20):
        a = (2.0 * math.pi * i) / 20
        cy, cz = math.cos(a), math.sin(a)
        h_rings.append([bm_rim.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in hub_profile])
    nh = len(hub_profile)
    for i in range(20):
        r0, r1 = h_rings[i], h_rings[(i + 1) % 20]
        for j in range(nh):
            jn = (j + 1) % nh
            bm_rim.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # 3. Sculpted Spokes by Style
    if style == "oz_rally":
        # Raised rally center fin ring + 12 crisp tapered OZ-style multi-spokes!
        x_hub = sign_out * (half_w * 0.56)
        x_tip = sign_out * (half_w * 0.80)
        r_start = hub_outer_r * 0.84
        r_end = rim_r - 0.016
        for k in range(spoke_count):
            a = (2.0 * math.pi * k) / spoke_count
            p0 = Vector((x_hub, math.cos(a) * r_start, math.sin(a) * r_start))
            p1 = Vector((x_tip, math.cos(a) * r_end, math.sin(a) * r_end))
            add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.026, w1=0.020, d0=0.022, d1=0.018, sign_out=sign_out)
    elif style == "baja_beadlock":
        # Deep-dish heavy 8-spoke Baja desert trophy wheel!
        x_hub = sign_out * (half_w * 0.36)
        x_tip = sign_out * (half_w * 0.72)
        r_start = hub_outer_r * 0.82
        r_end = rim_r - 0.024
        for k in range(spoke_count):
            a = (2.0 * math.pi * k) / spoke_count
            p0 = Vector((x_hub, math.cos(a) * r_start, math.sin(a) * r_start))
            p1 = Vector((x_tip, math.cos(a) * r_end, math.sin(a) * r_end))
            add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.044, w1=0.036, d0=0.028, d1=0.024, sign_out=sign_out)
    else:
        # Heavy 5-spoke split/stepped expedition beadlock wheel!
        x_hub = sign_out * (half_w * 0.40)
        x_tip = sign_out * (half_w * 0.74)
        r_start = hub_outer_r * 0.82
        r_end = rim_r - 0.022
        for k in range(spoke_count):
            a = (2.0 * math.pi * k) / spoke_count
            p0 = Vector((x_hub, math.cos(a) * r_start, math.sin(a) * r_start))
            p1 = Vector((x_tip, math.cos(a) * r_end, math.sin(a) * r_end))
            add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.062, w1=0.052, d0=0.030, d1=0.026, sign_out=sign_out)

    finish_object(
        f"{prefix}_RIM",
        bm_rim,
        mats["rim"],
        parent,
        subsurf=0,
        weighted_normal=True,
        smooth=True,
        uv_mode="wheel",
        uv_param=half_w,
    )

    # 4. Beadlock Outer Clamp Ring + 16 Perimeter Bolts (for Baja & Dakar beadlock wheels!)
    if style in ("baja_beadlock", "dakar_beadlock"):
        bm_ring = bmesh.new()
        ring_prof = [
            (sign_out * (half_w * 0.86), rim_r - 0.026),
            (sign_out * (half_w * 0.96), rim_r - 0.024),
            (sign_out * (half_w * 0.96), rim_r + 0.012),
            (sign_out * (half_w * 0.86), rim_r + 0.012),
        ]
        rr_rings = []
        for i in range(28):
            a = (2.0 * math.pi * i) / 28
            cy, cz = math.cos(a), math.sin(a)
            rr_rings.append([bm_ring.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in ring_prof])
        for i in range(28):
            r0, r1 = rr_rings[i], rr_rings[(i + 1) % 28]
            for j in range(4):
                jn = (j + 1) % 4
                bm_ring.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        finish_object(f"{prefix}_BEADLOCK_RING", bm_ring, mats["carbonTrim"], parent, subsurf=0)

        bm_bolts = bmesh.new()
        bolt_r = rim_r - 0.007
        bolt_x = sign_out * (half_w * 0.97)
        for b_i in range(16):
            a = (2.0 * math.pi * b_i) / 16.0
            ret = bmesh.ops.create_cone(
                bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.0075, radius2=0.0065, depth=0.014
            )
            bmesh.ops.transform(
                bm_bolts,
                matrix=(
                    Matrix.Translation((bolt_x, math.cos(a) * bolt_r, math.sin(a) * bolt_r))
                    @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                ),
                verts=ret["verts"],
            )
        # Heavy locking center lug studs
        if include_lugs:
            for k in range(6):
                a = (2.0 * math.pi * k) / 6.0
                ret = bmesh.ops.create_cone(
                    bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.010, radius2=0.009, depth=0.022
                )
                bmesh.ops.transform(
                    bm_bolts,
                    matrix=(
                        Matrix.Translation((sign_out * (hub_x_face + 0.010), math.cos(a) * 0.062, math.sin(a) * 0.062))
                        @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                    ),
                    verts=ret["verts"],
                )
        finish_object(f"{prefix}_BEADLOCK_BOLTS", bm_bolts, mats["chromeTrim"], parent, subsurf=0)
    elif include_lugs:
        bm_lugs = bmesh.new()
        for k in range(5):
            a = (2.0 * math.pi * k) / 5.0
            ret = bmesh.ops.create_cone(
                bm_lugs, cap_ends=True, cap_tris=False, segments=6, radius1=0.009, radius2=0.008, depth=0.020
            )
            bmesh.ops.transform(
                bm_lugs,
                matrix=(
                    Matrix.Translation((sign_out * (hub_x_face + 0.010), math.cos(a) * 0.056, math.sin(a) * 0.056))
                    @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                ),
                verts=ret["verts"],
            )
        finish_object(f"{prefix}_LUGS", bm_lugs, mats["chromeTrim"], parent, subsurf=0)

    # 5. Center Cap / Locking Hub
    bm_cap = bmesh.new()
    cap_depth = 0.026 if style == "oz_rally" else 0.046
    cap_rad = 0.036 if style == "oz_rally" else 0.042
    ret = bmesh.ops.create_cone(
        bm_cap, cap_ends=True, cap_tris=False, segments=12, radius1=cap_rad, radius2=cap_rad * 0.88, depth=cap_depth
    )
    bmesh.ops.transform(
        bm_cap,
        matrix=Matrix.Translation((sign_out * (hub_x_face + cap_depth * 0.42), 0.0, 0.0))
        @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret["verts"],
    )
    cap_mat = mats["badgeYellow"] if style == "oz_rally" else mats["underbody"]
    finish_object(f"{prefix}_CAP", bm_cap, cap_mat, parent, subsurf=0)


def build_brake_rotor(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    rotor_r: float,
    is_left: bool,
) -> bpy.types.Object:
    bm = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    x_disc = sign_out * 0.015
    profile = [
        (x_disc - 0.015, 0.064),
        (x_disc - 0.015, rotor_r),
        (x_disc + 0.015, rotor_r),
        (x_disc + 0.015, rotor_r * 0.48),
        (x_disc + sign_out * 0.028, rotor_r * 0.46),
        (x_disc + sign_out * 0.028, 0.064),
    ]
    segs = 28
    rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile])
    np_pts = len(profile)
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(np_pts):
            jn = (j + 1) % np_pts
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    return finish_object(
        name,
        bm,
        mat,
        parent,
        subsurf=0,
        weighted_normal=True,
        smooth=True,
        uv_mode="disc",
        uv_param=rotor_r,
    )


def build_brake_caliper(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rotor_r: float,
    is_front: bool,
    is_left: bool,
) -> None:
    bm_cal = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    dir_y = -1.0 if is_front else +1.0
    r_mid = rotor_r - 0.018
    r_in = r_mid - 0.038
    r_out = r_mid + 0.036
    arc = 1.12 if is_front else 0.92
    x_center = sign_out * 0.020
    half_thick = 0.036

    arc_segs = 10
    rings = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        a = -arc * 0.5 + t * arc
        ro = r_out + 0.006 * math.sin(t * math.pi)
        cy, cz = math.cos(a) * dir_y, math.sin(a)
        rings.append([
            bm_cal.verts.new(Vector((x_center - half_thick, cy * r_in, cz * r_in))),
            bm_cal.verts.new(Vector((x_center - half_thick, cy * ro, cz * ro))),
            bm_cal.verts.new(Vector((x_center + half_thick, cy * ro, cz * ro))),
            bm_cal.verts.new(Vector((x_center + half_thick, cy * r_in, cz * r_in))),
        ])
    for i in range(arc_segs):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_cal.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_cal.faces.new(list(reversed(rings[0])))
    bm_cal.faces.new(rings[-1])

    finish_object(f"{prefix}_BODY", bm_cal, mats["brakeCaliper"], parent, subsurf=1)

    bm_pins = bmesh.new()
    for frac in (-0.28, 0.0, +0.28):
        a = frac * arc
        ret = bmesh.ops.create_cone(
            bm_pins, cap_ends=True, cap_tris=False, segments=8, radius1=0.0055, radius2=0.0055, depth=0.086
        )
        bmesh.ops.transform(
            bm_pins,
            matrix=Matrix.Translation((x_center, math.cos(a) * r_mid * dir_y, math.sin(a) * r_mid))
            @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_PINS", bm_pins, mats["chromeTrim"], parent, subsurf=0)


def build_all_wheels_and_calipers(
    car_root: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    dims: dict[str, Any],
    wspec: dict[str, Any],
    is_mud_terrain: bool,
) -> None:
    fx = float(dims["frontTrackHalf"])
    rx = float(dims["rearTrackHalf"])
    fy = float(dims["frontAxleY"])
    ry = float(dims["rearAxleY"])
    fr = float(wspec["frontRadius"])
    rr = float(wspec["rearRadius"])
    fhw = float(wspec["frontHalfWidth"])
    rhw = float(wspec["rearHalfWidth"])
    rim_r = float(wspec["rimRadius"])
    rot_r = float(wspec["rotorRadius"])
    style = str(wspec["style"])
    tread_blocks = int(wspec.get("treadBlocks", 26))
    tread_depth = float(wspec.get("treadDepth", 0.018))
    spokes = int(wspec.get("spokes", 8))

    corners = [
        ("FL", True, True, -fx, fy, fr, fhw),
        ("FR", True, False, +fx, fy, fr, fhw),
        ("RL", False, True, -rx, ry, rr, rhw),
        ("RR", False, False, +rx, ry, rr, rhw),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", car_root, loc=(hx, hy, tire_r))
        build_chunky_offroad_tire(
            f"WHEEL_{cid}_TIRE",
            wheel_empty,
            mats["tire"],
            tire_r,
            tire_hw,
            rim_r,
            tread_blocks=tread_blocks,
            tread_depth=tread_depth,
            is_mud_terrain=is_mud_terrain,
        )
        build_offroad_rim_assembly(
            f"WHEEL_{cid}",
            wheel_empty,
            mats,
            rim_r,
            tire_hw,
            is_left,
            style=style,
            spoke_count=spokes,
        )
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rot_r, is_left)

        caliper_empty = make_empty(f"CALIPER_{cid}", car_root, loc=(hx, hy, tire_r))
        build_brake_caliper(f"CALIPER_{cid}", caliper_empty, mats, rot_r, is_front, is_left)


def build_steering_wheel(
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    loc: tuple[float, float, float],
    tilt_deg: float = -22.0,
) -> bpy.types.Object:
    steer_node = make_empty("STEER", chassis, loc=loc, rot=(math.radians(tilt_deg), 0.0, 0.0))
    bm = bmesh.new()
    rim_pts: list[Vector] = []
    segs = 24
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        rim_pts.append(Vector((math.cos(a) * 0.165, 0.0, math.sin(a) * 0.165)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm, rim_pts, 0.017, 0.017, segs=8, closed_caps=False)
    add_box(bm, (0.0, 0.018, 0.0), (0.095, 0.055, 0.090), bevel=0.012)
    add_box(bm, (-0.098, 0.010, 0.0), (0.115, 0.020, 0.032), bevel=0.004)
    add_box(bm, (+0.098, 0.010, 0.0), (0.115, 0.020, 0.032), bevel=0.004)
    add_box(bm, (0.0, 0.010, -0.088), (0.036, 0.020, 0.100), bevel=0.004)
    finish_object("steer_wheel_rim", bm, mats["interiorLeather"], steer_node, subsurf=0)

    # Yellow 12-o'clock rally top-dead-center stripe
    bm_top = bmesh.new()
    add_box(bm_top, (0.0, 0.0, 0.165), (0.024, 0.038, 0.038), bevel=0.004)
    finish_object("steer_tdc_marker", bm_top, mats["badgeYellow"], steer_node, subsurf=0)
    return steer_node


# ===========================================================================
# VEHICLE 1: `groupb-stratos-rally` — Delta-B Homologation Rally
# ===========================================================================
def build_groupb_rally(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    wspec = bp["wheels"]
    fy = float(dims["frontAxleY"])      # +1.27
    ry = float(dims["rearAxleY"])       # -1.27
    tire_r = float(wspec["frontRadius"])  # 0.340
    floor_z = float(dims["floorZ"])     # 0.195
    roof_z = float(dims["roofZ"])       # 1.34
    arch_r = tire_r + 0.072             # 0.412 m crisp rally stage arch clearance

    def arch_z(y: float, axle_y: float) -> tuple[float, float]:
        dy = y - axle_y
        if abs(dy) < arch_r * 0.992:
            return tire_r + math.sqrt(max(0.0, arch_r * arch_r - dy * dy)), 1.0
        return floor_z, 0.0

    def box_flare_amount(y: float) -> float:
        """Crisp squared-off Delta Integrale / Quattro homologation box flares!"""
        f_box = smoothstep(0.66, 0.80, y) * (1.0 - smoothstep(1.68, 1.82, y))
        r_box = smoothstep(-1.82, -1.68, y) * (1.0 - smoothstep(-0.80, -0.66, y))
        return max(f_box, r_box)

    def body_half_w(y: float) -> float:
        base = 0.845
        flare = 0.105 * box_flare_amount(y)  # -> 0.950 m total half-width (1.90 m wide!)
        nose_taper = 1.0 - 0.055 * (smoothstep(1.75, 2.13, y) ** 1.4)
        tail_taper = 1.0 - 0.045 * (smoothstep(-1.78, -2.13, y) ** 1.4)
        return (base + flare) * nose_taper * tail_taper

    def belt_z(y: float) -> float:
        if y >= 0.65:
            return lerp(0.895, 0.775, smoothstep(0.65, 2.12, y) ** 1.15)
        if y >= -0.75:
            return lerp(0.895, 0.925, smoothstep(0.65, -0.75, y))
        return lerp(0.925, 0.900, smoothstep(-0.75, -2.12, y))

    # --- 1. Sculpted Box-Flare Lower Body Shell (SubD L2 + Crisp Homologation Creases) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.12, -2.04, -1.90, -1.78,
        # Rear box-flare & wheel arch (center -1.27, arch_r 0.412 -> [-1.682, -0.858])
        -1.67, -1.58, -1.44, -1.27, -1.10, -0.96, -0.86,
        -0.78, -0.68,
        # Clean taut Rally doors
        -0.46, -0.15, +0.18, +0.48,
        +0.68, +0.78,
        # Front box-flare & wheel arch (center +1.27, arch_r 0.412 -> [+0.858, +1.682])
        +0.86, +0.96, +1.10, +1.27, +1.44, +1.58, +1.67,
        # Front bumper & rally nose
        +1.78, +1.92, +2.04, +2.12,
    ]

    grid: list[list[bmesh.types.BMVert]] = []
    for y in y_stations:
        hw = body_half_w(y)
        flare = box_flare_amount(y)
        bz = belt_z(y)
        fz, in_f = arch_z(y, fy)
        rz, in_r = arch_z(y, ry)

        if in_f > 0.5:
            sill_z = max(floor_z + 0.02, fz)
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.02, rz)
        else:
            sill_z = floor_z + 0.03 * smoothstep(1.85, 2.12, y) + 0.06 * smoothstep(-1.85, -2.12, y)

        # Squared-off box blister shelf step at top of wheel arch (z ~ 0.80)
        z_shelf = min(bz - 0.065, max(sill_z + 0.045, 0.785))
        x_base = 0.840 * (1.0 - 0.05 * smoothstep(1.75, 2.12, y)) * (1.0 - 0.04 * smoothstep(-1.78, -2.12, y))
        x_flare = hw

        p0 = (max(0.0, x_flare - 0.075), y, sill_z + 0.008)
        p1 = (max(0.0, x_flare - 0.010), y, sill_z)
        p2 = (max(0.0, x_flare), y, lerp(sill_z, z_shelf, 0.52))
        p3 = (max(0.0, x_flare - 0.006), y, z_shelf)
        # Crisp horizontal Integrale box-flare top shelf stepping inward to upper fender/door!
        p4 = (max(0.0, lerp(x_base, x_flare - 0.035, 0.35 * flare)), y, z_shelf + 0.025)
        p5 = (max(0.0, x_base - 0.020), y, bz)
        p6 = (max(0.0, x_base * 0.78), y, bz + (0.018 if y > 0.65 else 0.005))

        if y > 0.68:
            # Flat-raked rally hood with subtle raised center power bulge
            p7 = (max(0.0, x_base * 0.42), y, bz + 0.028)
            p8 = (0.0, y, bz + 0.034)
        elif y > -1.35:
            # Cabin interior trough
            p7 = (max(0.0, x_base * 0.62), y, bz - 0.045)
            p8 = (0.0, y, 0.28)
        else:
            # Rear hatch deck / tail spoiler ledge
            p7 = (max(0.0, x_base * 0.44), y, bz + 0.018)
            p8 = (0.0, y, bz + 0.022)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8]
        # Subtle crisp bumper wrap at nose and tail
        if y >= 2.00:
            nt = smoothstep(2.00, 2.12, y)
            pts = [(x, y - 0.045 * nt * ((x / max(0.3, hw)) ** 2), z) for (x, _, z) in pts]
        elif y <= -2.00:
            tt = smoothstep(-2.00, -2.12, y)
            pts = [(x, y + 0.035 * tt * ((x / max(0.3, hw)) ** 2), z) for (x, _, z) in pts]
        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Front nose vertical fascia wrap + Rear vertical Kammback hatch transom
    front_r = grid[-1]
    f_cap = [bm_body.verts.new(Vector((v.co.x * 0.94 if c < n_cols - 1 else 0.0, v.co.y + 0.015, max(floor_z + 0.02, v.co.z - 0.01)))) for c, v in enumerate(front_r)]
    for c in range(n_cols - 1):
        bm_body.faces.new((front_r[c], f_cap[c], f_cap[c + 1], front_r[c + 1]))
    # Close front grille perimeter cleanly
    f_in = [bm_body.verts.new(Vector((0.0, front_r[0].co.y - 0.02, v.co.z))) for v in f_cap]
    for c in range(n_cols - 1):
        bm_body.faces.new((f_cap[c], f_in[c], f_in[c + 1], f_cap[c + 1]))

    rear_r = grid[0]
    r_cap = [bm_body.verts.new(Vector((v.co.x * 0.94 if c < n_cols - 1 else 0.0, v.co.y - 0.018, v.co.z))) for c, v in enumerate(rear_r)]
    for c in range(n_cols - 1):
        bm_body.faces.new((r_cap[c], rear_r[c], rear_r[c + 1], r_cap[c + 1]))
    r_in = [bm_body.verts.new(Vector((0.0, rear_r[0].co.y + 0.02, v.co.z))) for v in r_cap]
    for c in range(n_cols - 1):
        bm_body.faces.new((r_in[c], r_cap[c], r_cap[c + 1], r_in[c + 1]))

    # Intentional homologation edge creases (sharp box-flare shelf + wheel arch lip + crisp beltline!)
    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, w in [(1, 0.82), (3, 0.78), (4, 0.74), (5, 0.68)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = w
    for c in range(n_cols - 1):
        for row_v in (front_r, rear_r):
            e = bm_body.edges.get((row_v[c], row_v[c + 1]))
            if e is not None:
                e[crease] = 0.85

    finish_object(
        "body_shell", bm_body, mats["bodyPaint"], chassis,
        mirror_x=True, subsurf=subdiv, uv_scale=0.38
    )

    # --- 2. Crisp 2-Box Rally Greenhouse, Swept C-Pillars & Smoked Windows ---
    def cabin_pt(u: float, v: float) -> Vector:
        # u=0 rear hatch (-1.78), u=1 windshield base (+0.78)
        y = lerp(-1.76, 0.78, u)
        base_hw = 0.79 * (1.0 - 0.08 * smoothstep(0.25, 0.78, y)) * (1.0 - 0.08 * smoothstep(-1.15, -1.76, y))
        roof_hw = base_hw * 0.79
        z_bot = belt_z(y) - 0.012
        # Classic Lancia Delta / Group B roofline: crisp 42 deg windshield -> flat roof -> raked C-pillar hatch!
        if y >= 0.16:
            t_f = clamp((y - 0.16) / (0.78 - 0.16), 0.0, 1.0)
            z_top = lerp(roof_z, z_bot + 0.02, t_f ** 1.12)
        elif y >= -1.04:
            z_top = roof_z - 0.008 * smoothstep(0.16, -1.04, y)
        else:
            t_r = clamp((-1.04 - y) / (-1.04 - (-1.76)), 0.0, 1.0)
            z_top = lerp(roof_z - 0.008, z_bot + 0.04, t_r ** 1.10)

        if v <= 0.65:
            tv = v / 0.65
            x = lerp(base_hw, roof_hw, tv)
            z = lerp(z_bot, z_top - 0.022, tv)
        else:
            tv = (v - 0.65) / 0.35
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_top - 0.022, z_top, math.sin(tv * math.pi * 0.5))
        return Vector((x, y, z))

    # Smoked translucent canopy glass
    bm_gl = bmesh.new()
    u_n, v_n = 12, 6
    g_grid = [[bm_gl.verts.new(cabin_pt(iu / u_n, iv / v_n) - Vector((0.006, 0.0, 0.008))) for iv in range(v_n + 1)] for iu in range(u_n + 1)]
    for iu in range(u_n):
        for iv in range(v_n):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=1)

    # Painted Rally Roof Panel + Thick Iconic Delta C-Pillars + Seamless Windshield Frame
    bm_roof = bmesh.new()
    cr_r = bm_roof.edges.layers.float.new("crease_edge")
    ru_vals = [lerp(0.25, 0.77, i / 7.0) for i in range(8)]
    rv_vals = [lerp(0.62, 1.00, j / 4.0) for j in range(5)]
    r_grid = [[bm_roof.verts.new(cabin_pt(u, v) + Vector((0.0, 0.0, 0.008))) for v in rv_vals] for u in ru_vals]
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))

    # Wide signature Group B C-pillar sail panel seated solidly down into rear quarter shoulder
    cu_vals = [lerp(0.03, 0.30, i / 5.0) for i in range(6)]
    cv_vals = [lerp(0.00, 0.65, j / 4.0) for j in range(5)]
    c_grid = []
    for u in cu_vals:
        row = []
        for j, v in enumerate(cv_vals):
            p = cabin_pt(u, v) + Vector((0.008, 0.0, 0.005))
            if j == 0:
                p.z -= 0.035  # Tuck base cleanly inside rear quarter shoulder (zero gap!)
            row.append(bm_roof.verts.new(p))
        c_grid.append(row)
    for i in range(len(c_grid) - 1):
        for j in range(len(c_grid[0]) - 1):
            bm_roof.faces.new((c_grid[i][j], c_grid[i + 1][j], c_grid[i + 1][j + 1], c_grid[i][j + 1]))

    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.022)
    for e in bm_roof.edges:
        if e.calc_face_angle(0.0) > math.radians(52):
            e[cr_r] = 0.78

    # Painted A-pillars terminating cleanly INSIDE the roof front header (zero protruding horns!)
    a_pts = [
        cabin_pt(lerp(0.98, 0.755, k / 5.0), lerp(0.00, 0.64, k / 5.0)) + Vector((0.004, 0.0, 0.002))
        for k in range(6)
    ]
    add_swept_tube(bm_roof, a_pts, 0.024, 0.022, segs=6)
    # Front windshield roof header crossbar tying A-pillars cleanly across the windshield top
    hdr_pts = [cabin_pt(0.755, lerp(0.64, 1.0, k / 4.0)) + Vector((0.0, 0.0, 0.004)) for k in range(5)]
    add_swept_tube(bm_roof, hdr_pts, 0.020, 0.018, segs=6)
    # Sculpted body-color rally side mirrors
    add_box(bm_roof, (0.875, 0.54, 0.945), (0.135, 0.095, 0.072), (0.0, 0.0, -0.18), bevel=0.014)
    finish_object("body_roof_pillars", bm_roof, mats["bodyPaint"], chassis, mirror_x=True, subsurf=1)

    # Dark window frames, B-pillar & mirror stalks
    bm_trim = bmesh.new()
    b_pts = [cabin_pt(0.55, lerp(0.00, 0.61, k / 4.0)) + Vector((0.002, 0.0, 0.0)) for k in range(5)]
    add_swept_tube(bm_trim, b_pts, 0.022, 0.015, segs=6)
    belt_pts = [cabin_pt(lerp(0.04, 0.98, k / 9.0), 0.02) + Vector((0.006, 0.0, 0.004)) for k in range(10)]
    add_swept_tube(bm_trim, belt_pts, 0.014, 0.014, segs=6)
    add_cylinder_between(bm_trim, Vector((0.775, 0.56, 0.905)), Vector((0.845, 0.54, 0.935)), 0.016, 0.014, segs=6)
    # Front slatted central radiator grille (flanked by recessed twin circular Integrale headlights!)
    add_box(bm_trim, (0.39, 2.095, 0.650), (0.76, 0.055, 0.170), bevel=0.008)
    add_box(bm_trim, (0.38, 2.105, 0.365), (0.74, 0.060, 0.190), bevel=0.008)
    for si in range(3):
        add_box(bm_trim, (0.18, 2.126, 0.600 + si * 0.048), (0.34, 0.018, 0.014))
    # Rear dark fascia surround & diffuser recess
    add_box(bm_trim, (0.40, -2.112, 0.695), (0.79, 0.050, 0.210), bevel=0.008)
    # Flat rally skid floor + watertight wheel-well liners
    add_box(bm_trim, (0.42, 0.0, floor_z + 0.020), (0.82, 3.85, 0.042))
    arch_faces = []
    for (axle_y, x_in, x_out) in [(fy, 0.52, 0.92), (ry, 0.52, 0.92)]:
        segs = 18
        in_r, out_r = [], []
        for s in range(segs + 1):
            a = lerp(-0.18, math.pi + 0.18, s / segs)
            wy = axle_y + math.cos(a) * (arch_r + 0.01)
            wz = clamp(tire_r + math.sin(a) * (arch_r + 0.01), floor_z, 0.765)
            in_r.append(bm_trim.verts.new(Vector((x_in, wy, wz))))
            out_r.append(bm_trim.verts.new(Vector((x_out, wy, wz))))
        for s in range(segs):
            arch_faces.append(bm_trim.faces.new((in_r[s], in_r[s + 1], out_r[s + 1], out_r[s])))
        hub_v = bm_trim.verts.new(Vector((x_in, axle_y, tire_r)))
        for s in range(segs):
            bm_trim.faces.new((hub_v, in_r[s], in_r[s + 1]))
    bmesh.ops.solidify(bm_trim, geom=arch_faces, thickness=0.014)
    finish_object("dark_underbody_grilles", bm_trim, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 3. Carbon Rally Aero: High Rear Rally Wing, Roof Scoop, Hood Louvers, Front Chin Lip ---
    bm_carb = bmesh.new()
    # Sculpted Front Rally Chin Splitter & Side Skirt Blades
    add_box(bm_carb, (0.43, 2.08, floor_z + 0.018), (0.86, 0.20, 0.028), bevel=0.005)
    add_box(bm_carb, (0.84, 0.0, floor_z + 0.016), (0.14, 1.66, 0.030), bevel=0.005)
    # Recessed Hood Heat-Extractor Louver Vents (twin Group B hood grilles!)
    for li in range(4):
        add_box(bm_carb, (0.34, 1.38 - li * 0.085, 0.875 + li * 0.008), (0.28, 0.050, 0.016), (0.18, 0.0, 0.0), bevel=0.003)
    # Roof Air Ventilation Scoop (centered at x=0, front roof!)
    add_box(bm_carb, (0.0, 0.02, roof_z + 0.032), (0.34, 0.42, 0.058), (-0.06, 0.0, 0.0), bevel=0.014)
    add_box(bm_carb, (0.0, 0.21, roof_z + 0.024), (0.28, 0.05, 0.038), bevel=0.006)
    # Big High-Mounted Dual-Plane WRC / Group B Rear Rally Wing (anchored SOLIDLY onto rear trunk deck!)
    # Main upper airfoil plane
    add_box(bm_carb, (0.39, -1.93, 1.345), (0.78, 0.28, 0.028), (-0.12, 0.0, 0.0), bevel=0.006)
    # Lower Gurney lip deck plane
    add_box(bm_carb, (0.37, -1.96, 1.245), (0.74, 0.20, 0.022), (-0.08, 0.0, 0.0), bevel=0.005)
    # Tall sculpted rally wing side endplates anchored solidly DOWN INTO the rear quarter shoulders (z=0.90!)
    we_2d = [(-1.74, 0.90), (-2.05, 0.90), (-2.10, 1.39), (-1.78, 1.37)]
    we_in = [bm_carb.verts.new(Vector((0.765, wy, wz))) for (wy, wz) in we_2d]
    we_out = [bm_carb.verts.new(Vector((0.790, wy, wz))) for (wy, wz) in we_2d]
    bm_carb.faces.new(list(reversed(we_in)))
    bm_carb.faces.new(we_out)
    for k in range(4):
        kn = (k + 1) % 4
        bm_carb.faces.new((we_in[k], we_in[kn], we_out[kn], we_out[k]))
    # Twin vertical inner aerodynamic stabilizer uprights anchored SOLIDLY from trunk deck (z=0.90) to top plane (z=1.34)!
    add_box(bm_carb, (0.26, -1.92, 1.12), (0.022, 0.22, 0.45), (0.08, 0.0, 0.0), bevel=0.004)
    # Rear rally diffuser strakes
    for sx in (0.18, 0.42, 0.64):
        add_box(bm_carb, (sx, -2.04, floor_z + 0.055), (0.018, 0.24, 0.11), bevel=0.003)
    finish_object("aero_carbon", bm_carb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 4. Signature 4-Pod Front Hood Rally Auxiliary Spotlight Bar + Headlights + Taillights ---
    bm_pod_h = bmesh.new()
    bm_bezel = bmesh.new()
    bm_hl = bmesh.new()

    # Sculpted carbon aerodynamic light-pod shroud mounted flush on front hood nose!
    add_box(bm_pod_h, (0.31, 1.88, 0.855), (0.62, 0.32, 0.135), (-0.16, 0.0, 0.0), bevel=0.032)
    # 4 huge circular rally auxiliary spotlights (2 per side, mirrored -> 4 total across the hood!)
    add_round_lamp_pod(bm_pod_h, bm_bezel, bm_hl, Vector((0.155, 2.025, 0.865)), radius=0.088, depth=0.14, aim_dir=Vector((0.0, 1.0, 0.02)))
    add_round_lamp_pod(bm_pod_h, bm_bezel, bm_hl, Vector((0.365, 1.995, 0.855)), radius=0.084, depth=0.14, aim_dir=Vector((0.08, 1.0, 0.02)))

    # Classic Twin Circular Delta Integrale Main Headlights prominently visible flanking the central grille!
    add_round_lamp_pod(bm_pod_h, bm_bezel, bm_hl, Vector((0.635, 2.132, 0.652)), radius=0.068, depth=0.09)
    add_round_lamp_pod(bm_pod_h, bm_bezel, bm_hl, Vector((0.475, 2.136, 0.652)), radius=0.056, depth=0.09)

    finish_object("rally_light_pod_shroud", bm_pod_h, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0)
    finish_object("headlight_lenses", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    # Rear rectangular rally taillights + center brake light
    bm_tl = bmesh.new()
    add_box(bm_tl, (0.58, -2.130, 0.725), (0.34, 0.045, 0.115), bevel=0.008)
    add_box(bm_tl, (0.0, -1.96, 1.352), (0.28, 0.035, 0.022), bevel=0.004)
    finish_object("taillight_clusters", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Chrome rally twin exhausts, front/rear light bezels & recessed aluminum sump guard
    add_cylinder_between(bm_bezel, Vector((0.46, -1.94, floor_z + 0.065)), Vector((0.46, -2.17, floor_z + 0.065)), 0.046, 0.046, segs=14)
    add_cylinder_between(bm_bezel, Vector((0.57, -1.94, floor_z + 0.065)), Vector((0.57, -2.165, floor_z + 0.065)), 0.046, 0.046, segs=14)
    # Recessed aluminum front under-bumper rally sump guard (tucked safely inboard of front wheels!)
    add_box(bm_bezel, (0.21, 1.94, floor_z + 0.010), (0.42, 0.36, 0.018), (-0.18, 0.0, 0.0), bevel=0.004)
    finish_object("chrome_exhausts_bezels", bm_bezel, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Bright Red Rally Mudflaps Behind All 4 Wheels + Tow Hooks + Rollcage Accents ---
    bm_red = bmesh.new()
    # Front mudflaps (behind front wheel arch, y = 0.81, x = 0.78, bottom z = 0.105 >= 0.09!)
    add_box(bm_red, (0.785, 0.815, 0.255), (0.295, 0.014, 0.300), (0.14, 0.0, 0.0), bevel=0.003)
    # Rear mudflaps (behind rear wheel arch, y = -1.73, x = 0.79, bottom z = 0.105!)
    add_box(bm_red, (0.795, -1.735, 0.265), (0.310, 0.014, 0.310), (0.15, 0.0, 0.0), bevel=0.003)
    # Front & Rear Rally Tow Eyes
    add_box(bm_red, (0.42, 2.155, 0.345), (0.070, 0.065, 0.022), bevel=0.005)
    add_box(bm_red, (0.38, -2.155, 0.345), (0.070, 0.065, 0.022), bevel=0.005)
    # Full Welded Interior Tubular Rollcage (visible through smoked rally glass!)
    # Main hoop behind seats
    add_swept_tube(bm_red, [
        Vector((0.63, -0.58, 0.34)),
        Vector((0.63, -0.58, 0.94)),
        Vector((0.55, -0.58, 1.24)),
        Vector((0.00, -0.58, 1.26)),
    ], 0.022, 0.022, segs=8)
    # Front A-pillar cage leg + roof header bar
    add_swept_tube(bm_red, [
        Vector((0.62, 0.56, 0.34)),
        Vector((0.60, 0.52, 0.92)),
        Vector((0.54, 0.14, 1.23)),
        Vector((0.55, -0.58, 1.24)),
    ], 0.020, 0.020, segs=8)
    # Rear strut-tower diagonal bars & X-brace
    add_cylinder_between(bm_red, Vector((0.55, -0.58, 1.23)), Vector((0.58, -1.26, 0.76)), 0.020, 0.020, segs=8)
    add_cylinder_between(bm_red, Vector((0.55, -0.58, 1.23)), Vector((0.0, -0.58, 0.52)), 0.018, 0.018, segs=8)
    # Side door intrusion bars
    add_cylinder_between(bm_red, Vector((0.62, 0.50, 0.62)), Vector((0.63, -0.58, 0.72)), 0.018, 0.018, segs=8)
    finish_object("rally_mudflaps_rollcage", bm_red, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Visible Rally Coilover Struts & Control Arms + Yellow Badges ---
    bm_susp = bmesh.new()
    bm_coil = bmesh.new()
    for (ay, hx) in [(fy, 0.81), (ry, 0.81)]:
        # Lower control arm & upright hub carrier
        add_cylinder_between(bm_susp, Vector((0.36, ay + 0.14, 0.27)), Vector((hx - 0.14, ay, 0.29)), 0.018, 0.016, segs=6)
        add_cylinder_between(bm_susp, Vector((0.36, ay - 0.14, 0.27)), Vector((hx - 0.14, ay, 0.29)), 0.018, 0.016, segs=6)
        # Strut damper body rising into wheel well
        add_cylinder_between(bm_susp, Vector((hx - 0.15, ay, 0.34)), Vector((0.56, ay, 0.74)), 0.022, 0.020, segs=8)
        # Yellow rally gravel coil spring
        add_helical_spring(bm_coil, Vector((hx - 0.15, ay, 0.40)), Vector((0.58, ay, 0.71)), coil_radius=0.044, wire_radius=0.0085, turns=5.5)
    finish_object("rally_suspension_arms", bm_susp, mats["underbody"], chassis, mirror_x=True, subsurf=0)
    # Nose rally badge + coil springs
    add_box(bm_coil, (0.0, 2.132, 0.735), (0.095, 0.018, 0.068), bevel=0.004)
    finish_object("rally_coils_badges", bm_coil, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Rally Cockpit Bucket Seats, Dash, Hydraulic Handbrake & STEER ---
    bm_int = bmesh.new()
    add_box(bm_int, (0.34, 0.48, 0.82), (0.68, 0.36, 0.16), (0.08, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.36, 0.44, 0.92), (0.32, 0.24, 0.10), (0.06, 0.0, 0.0), bevel=0.02)
    add_box(bm_int, (0.06, -0.05, 0.48), (0.12, 1.15, 0.28), bevel=0.02)
    # Deep racing bucket seats
    add_box(bm_int, (0.35, -0.06, 0.40), (0.42, 0.48, 0.10), (-0.10, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.35, -0.34, 0.72), (0.40, 0.11, 0.64), (-0.26, 0.0, 0.0), bevel=0.026)
    add_box(bm_int, (0.54, -0.26, 0.66), (0.075, 0.22, 0.50), (-0.26, 0.10, 0.0), bevel=0.018)
    add_box(bm_int, (0.16, -0.26, 0.66), (0.075, 0.22, 0.50), (-0.26, -0.10, 0.0), bevel=0.018)
    add_box(bm_int, (0.35, -0.44, 1.06), (0.24, 0.09, 0.18), (-0.18, 0.0, 0.0), bevel=0.024)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.34, -0.04, 0.30), (0.68, 1.55, 0.05))
    finish_object("cockpit_carpet", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.36, 0.24, 0.87), tilt_deg=-20.0)
    build_all_wheels_and_calipers(car_root, mats, dims, wspec, is_mud_terrain=False)


# ===========================================================================
# VEHICLE 2: `baja-trophy-v8` — Baja-800 Trophy Truck
# ===========================================================================
def build_baja_trophy(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    wspec = bp["wheels"]
    fy = float(dims["frontAxleY"])      # +1.59
    ry = float(dims["rearAxleY"])       # -1.59
    fx = float(dims["frontTrackHalf"])  # 0.96
    tire_r = float(wspec["frontRadius"])  # 0.470 (0.94 m OD!)
    tire_hw = float(wspec["frontHalfWidth"])  # 0.185
    rim_r = float(wspec["rimRadius"])   # 0.235
    floor_z = float(dims["floorZ"])     # 0.44
    roof_z = float(dims["roofZ"])       # 1.87

    # High-clearance Baja wheel-arch cutouts (exposing full A-arm & coilover travel!)
    f_arch_r = 0.72  # center +1.59, hub_z 0.47 -> crown at z ~ 1.19 m!
    r_arch_r = 0.72  # center -1.59

    def arch_cut(y: float, axle_y: float, ar: float) -> tuple[float, float]:
        dy = y - axle_y
        if abs(dy) < ar * 0.985:
            return tire_r + math.sqrt(max(0.0, ar * ar - dy * dy)) + 0.04, 1.0
        return floor_z + 0.08, 0.0

    def baja_half_w(y: float) -> float:
        # Wide aggressive desert flared fenders (1.14 m half-width = 2.28-2.32 m total width!)
        base = 0.96
        f_flare = 0.18 * smoothstep(0.62, 0.95, y) * (1.0 - smoothstep(2.15, 2.50, y))
        r_flare = 0.17 * smoothstep(-2.40, -2.05, y) * (1.0 - smoothstep(-0.78, -0.45, y))
        nose_t = 1.0 - 0.10 * smoothstep(2.05, 2.52, y)
        tail_t = 1.0 - 0.12 * smoothstep(-2.00, -2.50, y)
        return (base + f_flare + r_flare) * nose_t * tail_t

    def baja_shoulder_z(y: float) -> float:
        if y >= 0.65:
            return lerp(1.36, 1.24, smoothstep(0.65, 2.48, y))
        if y >= -0.45:
            return 1.36
        # Rear Trophy Truck bedside drops slightly toward the open cage tail
        return lerp(1.36, 1.26, smoothstep(-0.45, -2.42, y))

    # --- 1. Flared Cut-Out Baja Desert Pickup Body (Front Clip + Cab Doors + Rear Bed Sides) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    # 1A. Front Hood & High-Cut Baja Front Fenders + Cab Lower Doors (y from -0.45 to +2.48)
    y_front_sec = [
        -0.46, -0.20, +0.12, +0.42, +0.66, +0.84,
        # Front wheel arch cutout (center +1.59, r=0.72 -> [0.87, 2.31])
        +0.96, +1.14, +1.36, +1.59, +1.82, +2.04, +2.22,
        +2.34, +2.44, +2.50,
    ]
    f_grid: list[list[bmesh.types.BMVert]] = []
    for y in y_front_sec:
        hw = baja_half_w(y)
        sh_z = baja_shoulder_z(y)
        az, in_a = arch_cut(y, fy, f_arch_r)
        if in_a > 0.5:
            sill_z = max(floor_z + 0.10, az)
        elif y > 2.22:
            # High approach angle cut front nose!
            sill_z = lerp(0.82, 0.96, smoothstep(2.22, 2.50, y))
        else:
            sill_z = floor_z + 0.14

        z_span = max(0.08, sh_z - sill_z)
        x_in_fender = 0.88 if y < 0.75 else lerp(0.88, 0.82, smoothstep(0.75, 2.50, y))

        p0 = (max(0.0, hw - 0.08), y, sill_z + 0.01)
        p1 = (max(0.0, hw), y, sill_z)
        p2 = (max(0.0, hw + 0.015), y, sill_z + z_span * 0.45)
        p3 = (max(0.0, hw - 0.025), y, sh_z - 0.015)
        p4 = (max(0.0, x_in_fender), y, sh_z + 0.025)
        if y >= 0.64:
            # Muscular raised Baja power-dome hood
            dome = 0.055 * smoothstep(0.70, 1.35, y) * (1.0 - smoothstep(2.10, 2.48, y))
            p5 = (max(0.0, x_in_fender * 0.52), y, sh_z + 0.032 + dome * 0.65)
            p6 = (0.0, y, sh_z + 0.042 + dome)
        else:
            # Cab interior trough
            p5 = (max(0.0, x_in_fender * 0.72), y, sh_z - 0.05)
            p6 = (0.0, y, floor_z + 0.18)

        pts = [p0, p1, p2, p3, p4, p5, p6]
        if y >= 2.32:
            nt = smoothstep(2.32, 2.50, y)
            pts = [(x, y - 0.08 * nt * ((x / max(0.4, hw)) ** 2), z) for (x, _, z) in pts]
        f_grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    nr, nc = len(f_grid), len(f_grid[0])
    for r in range(nr - 1):
        for c in range(nc - 1):
            bm_body.faces.new((f_grid[r][c], f_grid[r + 1][c], f_grid[r + 1][c + 1], f_grid[r][c + 1]))

    # Close front grille lip cleanly (vertical nose valance) + crease back of cab door cleanly!
    last_r = f_grid[-1]
    cap_f = [bm_body.verts.new(Vector((v.co.x * 0.94 if c < nc - 1 else 0.0, v.co.y + 0.012, v.co.z))) for c, v in enumerate(last_r)]
    for c in range(nc - 1):
        bm_body.faces.new((last_r[c], cap_f[c], cap_f[c + 1], last_r[c + 1]))

    # 1B. Flared Cut-Out Rear Trophy Truck Bedsides (crisp fiberglass trophy-truck quarter panels!)
    y_rear_sec = [
        -2.42, -2.32, -2.16, -1.96, -1.76, -1.59, -1.42, -1.22, -1.00, -0.78, -0.58, -0.45
    ]
    r_grid: list[list[bmesh.types.BMVert]] = []
    for y in y_rear_sec:
        hw = baja_half_w(y)
        sh_z = baja_shoulder_z(y)
        az, in_a = arch_cut(y, ry, r_arch_r)
        if in_a > 0.5:
            sill_z = max(floor_z + 0.14, az)
        elif y < -2.16:
            sill_z = lerp(0.86, 0.98, smoothstep(-2.16, -2.42, y))
        else:
            sill_z = floor_z + 0.16
        z_span = max(0.08, sh_z - sill_z)
        x_inner = 0.78  # Leaves wide 1.56 m open rear tubular rollcage bed!
        pts = [
            (x_inner, y, sh_z - 0.14),
            (hw - 0.05, y, sill_z + 0.012),
            (hw, y, sill_z),
            (hw + 0.015, y, sill_z + z_span * 0.50),
            (hw - 0.022, y, sh_z),
            (x_inner + 0.05, y, sh_z + 0.018),
            (x_inner, y, sh_z - 0.04),
        ]
        r_grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    rr_n, rc_n = len(r_grid), len(r_grid[0])
    for r in range(rr_n - 1):
        for c in range(rc_n - 1):
            bm_body.faces.new((r_grid[r][c], r_grid[r + 1][c], r_grid[r + 1][c + 1], r_grid[r][c + 1]))
    bm_body.faces.new(r_grid[0])
    bm_body.faces.new(list(reversed(r_grid[-1])))

    bm_body.edges.ensure_lookup_table()
    for r in range(nr - 1):
        for col, w in [(1, 0.88), (3, 0.76), (4, 0.72)]:
            e = bm_body.edges.get((f_grid[r][col], f_grid[r + 1][col]))
            if e is not None:
                e[crease] = w
    for c in range(nc - 1):
        for row_v in (f_grid[0], f_grid[-1]):
            e = bm_body.edges.get((row_v[c], row_v[c + 1]))
            if e is not None:
                e[crease] = 0.92
    for r in range(rr_n - 1):
        for col, w in [(2, 0.88), (4, 0.84), (5, 0.78)]:
            e = bm_body.edges.get((r_grid[r][col], r_grid[r + 1][col]))
            if e is not None:
                e[crease] = w
    for c in range(rc_n - 1):
        for row_v in (r_grid[0], r_grid[-1]):
            e = bm_body.edges.get((row_v[c], row_v[c + 1]))
            if e is not None:
                e[crease] = 0.92

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=max(1, subdiv - 1), uv_scale=0.35)

    # --- 2. Desert Pickup Cab Roof, Windshield & Side Glass ---
    def cab_pt(u: float, v: float) -> Vector:
        y = lerp(-0.46, 0.80, u)
        base_hw = 0.85 * (1.0 - 0.04 * smoothstep(0.25, 0.80, y))
        roof_hw = base_hw * 0.84
        z_bot = 1.34
        if y >= 0.24:
            t_f = clamp((y - 0.24) / (0.80 - 0.24), 0.0, 1.0)
            z_top = lerp(roof_z, z_bot + 0.02, t_f ** 1.05)
        else:
            z_top = roof_z
        if v <= 0.65:
            tv = v / 0.65
            x = lerp(base_hw, roof_hw, tv)
            z = lerp(z_bot, z_top - 0.022, tv)
        else:
            tv = (v - 0.65) / 0.35
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_top - 0.022, z_top, math.sin(tv * math.pi * 0.5))
        return Vector((x, y, z))

    bm_gl = bmesh.new()
    g_grid = [[bm_gl.verts.new(cab_pt(iu / 8.0, iv / 5.0) - Vector((0.010, 0.0, 0.010))) for iv in range(6)] for iu in range(9)]
    for iu in range(8):
        for iv in range(5):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0)

    # Crisp Beveled Cab Roof, Windshield Frame, B-Pillars & Solid Cab Rear Bulkhead (subsurf=0 -> ZERO pillow pinching!)
    bm_roof = bmesh.new()
    # Full-width beveled desert pickup roof slab (built symmetrically across X so ZERO center seam!)
    add_box(bm_roof, (0.0, -0.10, roof_z - 0.022), (1.46, 0.78, 0.062), bevel=0.018)
    # Full-width solid painted cab rear bulkhead wall & crisp outer B-pillars
    add_box(bm_roof, (0.0, -0.46, 1.56), (1.58, 0.075, 0.56), bevel=0.016)
    for sx in (-1.0, +1.0):
        add_box(bm_roof, (sx * 0.77, -0.42, 1.58), (0.14, 0.16, 0.55), (0.0, sx * -0.10, 0.0), bevel=0.014)
        # Crisp painted A-pillars anchoring cleanly into windshield header
        a_pts = [
            Vector((sx * 0.835, 0.79, 1.33)),
            Vector((sx * 0.780, 0.52, 1.60)),
            Vector((sx * 0.720, 0.25, roof_z - 0.025)),
        ]
        add_swept_tube(bm_roof, a_pts, 0.032, 0.028, segs=8)
    finish_object("body_cab_roof", bm_roof, mats["bodyPaint"], chassis, mirror_x=False, subsurf=0)

    # --- 3. Carbon Flared Fender Lips (Flush-Hugging Cutouts!), Hood Vents & Desert Side Steps ---
    bm_carb = bmesh.new()
    # Flush-fitting carbon wheel-arch trim hugging the EXACT orange fender arch curve (ZERO overhanging loose ends!)
    for (ay, ar) in [(fy, f_arch_r), (ry, r_arch_r)]:
        segs = 18
        pts_lip = []
        for s in range(segs + 1):
            ang = lerp(0.24, math.pi - 0.24, s / segs)
            wy = ay + math.cos(ang) * ar
            wz = max(floor_z + 0.18, tire_r + math.sin(ang) * ar + 0.04)
            hw_at = baja_half_w(wy)
            pts_lip.append(Vector((hw_at + 0.012, wy, wz)))
        add_swept_tube(bm_carb, pts_lip, 0.028, 0.026, segs=6)
    # Carbon hood heat-extractor louvers & cab roof air intake scoop
    for li in range(4):
        add_box(bm_carb, (0.34, 1.78 - li * 0.14, 1.375), (0.30, 0.068, 0.022), (0.16, 0.0, 0.0), bevel=0.004)
    add_box(bm_carb, (0.0, -0.04, roof_z + 0.038), (0.42, 0.46, 0.062), (-0.06, 0.0, 0.0), bevel=0.014)
    # Carbon cab side-mirrors
    add_box(bm_carb, (0.94, 0.60, 1.44), (0.14, 0.10, 0.11), bevel=0.015)
    # Flush recessed carbon door-to-bedrock step guard closing the lower rocker cleanly
    add_box(bm_carb, (0.86, 0.08, floor_z + 0.12), (0.12, 1.32, 0.065), bevel=0.010)
    finish_object("carbon_fender_flares", bm_carb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 4. Matte Black Tubular Rollcage Bed, Prerunner Bumper, Frame Rails & Exposed Long-Travel Suspension! ---
    bm_cage = bmesh.new()

    # Heavy boxed desert ladder frame rails running full length under cab & engine bay
    add_box(bm_cage, (0.36, 0.05, floor_z + 0.08), (0.12, 4.45, 0.15), bevel=0.010)
    # Crossmembers tying frame rails solidly together
    for cy in (-2.10, -1.59, -0.52, +0.40, +1.59, +2.22):
        add_box(bm_cage, (0.18, cy, floor_z + 0.08), (0.36, 0.11, 0.13), bevel=0.008)
    # Heavy under-cab flat belly pan
    add_box(bm_cage, (0.40, 0.10, floor_z + 0.03), (0.80, 1.95, 0.045))
    # Front recessed matte-black Baja Raptor grille tucked flush inside the nose fascia (ZERO protruding slab!)
    add_box(bm_cage, (0.38, 2.455, 1.10), (0.76, 0.09, 0.24), bevel=0.010)
    for si in range(3):
        add_box(bm_cage, (0.32, 2.502, 1.04 + si * 0.058), (0.62, 0.018, 0.018), bevel=0.004)

    # Front Tubular Prerunner Stinger Bumper (protects nose + anchors aluminum skidplate!)
    add_swept_tube(bm_cage, [
        Vector((0.92, 2.36, 0.86)),
        Vector((0.68, 2.54, 0.88)),
        Vector((0.00, 2.57, 0.88)),
    ], 0.032, 0.032, segs=8)
    add_swept_tube(bm_cage, [
        Vector((0.86, 2.38, 0.72)),
        Vector((0.56, 2.54, 0.72)),
        Vector((0.00, 2.56, 0.72)),
    ], 0.028, 0.028, segs=8)
    # Stinger bull-hoop & braces back to frame rails
    add_swept_tube(bm_cage, [
        Vector((0.44, 2.55, 0.88)),
        Vector((0.36, 2.58, 1.12)),
        Vector((0.00, 2.58, 1.14)),
    ], 0.026, 0.026, segs=8)
    add_cylinder_between(bm_cage, Vector((0.38, 2.18, floor_z + 0.10)), Vector((0.52, 2.52, 0.74)), 0.026, 0.026, segs=8)
    add_cylinder_between(bm_cage, Vector((0.38, 2.18, floor_z + 0.14)), Vector((0.56, 2.52, 0.88)), 0.024, 0.024, segs=8)

    # Exposed Long-Travel Front Suspension: Upper & Lower Tubular A-Arms + Tall Upright + Front Shock Hoops!
    # Lower A-arm (wide V from frame rails to lower ball-joint at x = 0.74, z = 0.38)
    l_bj = Vector((0.74, fy, 0.37))
    add_cylinder_between(bm_cage, Vector((0.36, fy + 0.26, 0.45)), l_bj, 0.028, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.36, fy - 0.26, 0.45)), l_bj, 0.028, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.55, fy + 0.13, 0.41)), Vector((0.55, fy - 0.13, 0.41)), 0.020, 0.020, segs=6)
    # Upper A-arm (from upper frame mount to upper ball-joint at x = 0.72, z = 0.72)
    u_bj = Vector((0.72, fy, 0.74))
    add_cylinder_between(bm_cage, Vector((0.38, fy + 0.22, 0.79)), u_bj, 0.024, 0.020, segs=8)
    add_cylinder_between(bm_cage, Vector((0.38, fy - 0.22, 0.79)), u_bj, 0.024, 0.020, segs=8)
    # Tall forged upright / spindle + stub axle shaft cleanly entering hub (x=0.73 -> 0.88)
    add_cylinder_between(bm_cage, l_bj, u_bj, 0.032, 0.028, segs=8)
    add_cylinder_between(bm_cage, Vector((0.73, fy, tire_r)), Vector((fx - 0.05, fy, tire_r)), 0.042, 0.042, segs=10)
    # Reinforced tubular front shock tower hoop visible inside wheel arch!
    add_swept_tube(bm_cage, [
        Vector((0.38, fy + 0.26, 0.74)),
        Vector((0.44, fy + 0.16, 1.18)),
        Vector((0.48, fy, 1.24)),
        Vector((0.44, fy - 0.16, 1.18)),
        Vector((0.38, fy - 0.26, 0.74)),
    ], 0.024, 0.024, segs=8)

    # Rear Solid Axle Housing + Diff Pumpkin + Long-Travel Desert Trailing Arms!
    add_cylinder_between(bm_cage, Vector((0.0, ry, tire_r)), Vector((fx - 0.05, ry, tire_r)), 0.056, 0.048, segs=12)
    add_box(bm_cage, (0.0, ry, tire_r), (0.26, 0.26, 0.24), bevel=0.05)  # Central diff pumpkin
    # Massive Baja boxed rear trailing arms (from cab pivot y=-0.36 to rear axle y=-1.59)
    add_cylinder_between(bm_cage, Vector((0.44, -0.36, 0.50)), Vector((0.66, ry, tire_r - 0.02)), 0.042, 0.038, segs=8)
    add_cylinder_between(bm_cage, Vector((0.36, -0.52, 0.68)), Vector((0.18, ry, tire_r + 0.11)), 0.026, 0.024, segs=8)

    # Open Rear Tubular Rollcage Bed Spaceframe (signature Trophy Truck silhouette!)
    # Main B-pillar cab hoop + top longitudinal bed rails sweeping back cleanly to tail
    add_swept_tube(bm_cage, [
        Vector((0.72, -0.44, 0.58)),
        Vector((0.72, -0.44, 1.38)),
        Vector((0.68, -0.44, 1.82)),
        Vector((0.00, -0.44, 1.83)),
    ], 0.028, 0.028, segs=8)
    # Main upper descending desert bed-cage rails (from cab top down to rear bumper!)
    add_swept_tube(bm_cage, [
        Vector((0.68, -0.44, 1.80)),
        Vector((0.68, -1.18, 1.56)),
        Vector((0.68, -1.96, 1.24)),
        Vector((0.68, -2.44, 0.94)),
        Vector((0.36, -2.44, 0.56)),
    ], 0.026, 0.026, segs=8)
    # Lower horizontal bed-cage rails & shock-hoop crossbars
    add_cylinder_between(bm_cage, Vector((0.72, -0.44, 1.28)), Vector((0.68, -2.42, 1.18)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.68, -1.18, 1.56)), Vector((0.38, -1.18, 0.58)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.68, -1.96, 1.24)), Vector((0.38, -1.96, 0.56)), 0.024, 0.024, segs=8)
    # Transverse cage crossbars & diagonal X-braces + rear bumper bar
    add_cylinder_between(bm_cage, Vector((0.0, -1.18, 1.56)), Vector((0.68, -1.18, 1.56)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.0, -1.96, 1.24)), Vector((0.68, -1.96, 1.24)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.0, -2.44, 0.94)), Vector((0.78, -2.44, 0.94)), 0.028, 0.028, segs=8)
    add_cylinder_between(bm_cage, Vector((0.0, -2.46, 0.74)), Vector((0.76, -2.46, 0.74)), 0.026, 0.026, segs=8)
    # Diagonal triangulation inside bed cage
    add_cylinder_between(bm_cage, Vector((0.68, -0.46, 1.76)), Vector((0.68, -1.18, 1.24)), 0.020, 0.020, segs=8)
    add_cylinder_between(bm_cage, Vector((0.68, -1.18, 1.54)), Vector((0.68, -1.96, 1.20)), 0.020, 0.020, segs=8)
    # Spare tire cradle support tubes holding the two angled spares solidly!
    add_cylinder_between(bm_cage, Vector((0.39, -1.24, 0.86)), Vector((0.39, -2.18, 0.74)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.0, -1.72, 0.80)), Vector((0.68, -1.72, 0.80)), 0.024, 0.024, segs=8)
    # Rear twin desert radiator / oil-cooler box tucked cleanly behind cab
    add_box(bm_cage, (0.30, -0.84, 1.30), (0.58, 0.24, 0.34), (-0.42, 0.0, 0.0), bevel=0.015)

    # Interior A-pillar rollcage bars visible through windshield
    add_cylinder_between(bm_cage, Vector((0.66, 0.74, 1.32)), Vector((0.65, 0.24, 1.80)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_cage, Vector((0.65, 0.24, 1.80)), Vector((0.68, -0.44, 1.82)), 0.024, 0.024, segs=8)
    # Roof LED Lightbar housing + mounting brackets above windshield
    add_box(bm_cage, (0.32, 0.27, 1.915), (0.64, 0.10, 0.072), bevel=0.012)
    add_box(bm_cage, (0.65, 0.26, 1.875), (0.028, 0.11, 0.095), bevel=0.004)
    # Rear chase-light housing mounted across upper cage bar
    add_box(bm_cage, (0.28, -1.16, 1.61), (0.56, 0.075, 0.058), bevel=0.008)

    finish_object("tubular_cage_chassis_susp", bm_cage, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Brushed Aluminum Front Skidplate, Chrome Bypass Shock Bodies & Dual Side Exhausts ---
    bm_ch = bmesh.new()
    # Thick angled aluminum Baja front bash skidplate (iconic Trophy Truck face!)
    skid_pts = [
        (0.0, 1.80, 0.42), (0.56, 1.80, 0.42),
        (0.56, 2.50, 0.74), (0.0, 2.50, 0.74),
    ]
    sv_bot = [bm_ch.verts.new(Vector((x, y, z - 0.018))) for (x, y, z) in skid_pts]
    sv_top = [bm_ch.verts.new(Vector((x, y, z + 0.018))) for (x, y, z) in skid_pts]
    bm_ch.faces.new(sv_top)
    bm_ch.faces.new(list(reversed(sv_bot)))
    for k in range(4):
        kn = (k + 1) % 4
        bm_ch.faces.new((sv_bot[k], sv_bot[kn], sv_top[kn], sv_top[k]))

    # Dual Front Shock Absorber Bodies (Coilover + External Bypass Tube) cleanly anchored!
    f_shock_bot = Vector((0.63, fy + 0.04, 0.41))
    f_shock_top = Vector((0.47, fy + 0.04, 1.22))
    add_cylinder_between(bm_ch, f_shock_bot, f_shock_top, 0.026, 0.028, segs=10)
    # Companion external bypass shock right behind coilover
    add_cylinder_between(bm_ch, Vector((0.63, fy - 0.08, 0.41)), Vector((0.47, fy - 0.08, 1.20)), 0.028, 0.028, segs=10)

    # Dual Rear Long-Travel Bypass Shocks rising from trailing arm up into rear cage!
    r_shock_bot = Vector((0.62, ry + 0.24, 0.50))
    r_shock_top = Vector((0.56, ry + 0.36, 1.48))
    add_cylinder_between(bm_ch, r_shock_bot, r_shock_top, 0.030, 0.030, segs=10)
    add_cylinder_between(bm_ch, Vector((0.62, ry + 0.10, 0.50)), Vector((0.56, ry + 0.22, 1.44)), 0.028, 0.028, segs=10)

    # Twin side-exit chrome trophy-truck V8 exhaust pipes exiting ahead of rear tires!
    add_cylinder_between(bm_ch, Vector((0.52, -0.58, 0.56)), Vector((0.92, -0.78, 0.58)), 0.048, 0.048, segs=12)
    add_cylinder_between(bm_ch, Vector((0.52, -0.70, 0.56)), Vector((0.92, -0.90, 0.58)), 0.048, 0.048, segs=12)
    finish_object("chrome_skidplate_shocks", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Dual Helical Coilover Shock Springs (Yellow/Gold) + Amber Chase Lights ---
    bm_coil = bmesh.new()
    add_helical_spring(bm_coil, f_shock_bot.lerp(f_shock_top, 0.14), f_shock_bot.lerp(f_shock_top, 0.86), coil_radius=0.056, wire_radius=0.0105, turns=7.0)
    add_helical_spring(bm_coil, r_shock_bot.lerp(r_shock_top, 0.16), r_shock_bot.lerp(r_shock_top, 0.88), coil_radius=0.060, wire_radius=0.0110, turns=7.5)
    # Amber desert dust-chase LED pods on rear cage bar + front bumper corner markers
    add_box(bm_coil, (0.42, -1.195, 1.61), (0.18, 0.030, 0.040), bevel=0.005)
    add_box(bm_coil, (0.38, 2.555, 0.80), (0.14, 0.045, 0.055), bevel=0.008)
    finish_object("coilover_springs_amber", bm_coil, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Roof LED Lightbar + Aggressive Baja Headlights & Rear Taillights ---
    bm_hl = bmesh.new()
    # Full-width roof LED lightbar lens
    add_box(bm_hl, (0.31, 0.322, 1.915), (0.61, 0.025, 0.050), bevel=0.006)
    # Twin aggressive rectangular desert projector headlights + C-clamp DRL
    add_box(bm_hl, (0.70, 2.475, 1.13), (0.24, 0.060, 0.125), bevel=0.010)
    # Front prerunner bumper twin auxiliary LED pods
    add_box(bm_hl, (0.15, 2.565, 0.80), (0.18, 0.045, 0.060), bevel=0.008)
    finish_object("headlight_lightbar", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    # Rear cage chase red brake lightbar + vertical bedside tail strips
    add_box(bm_tl, (0.14, -1.195, 1.61), (0.24, 0.030, 0.040), bevel=0.005)
    add_box(bm_tl, (0.94, -2.425, 1.12), (0.095, 0.050, 0.24), bevel=0.008)
    finish_object("taillight_bars", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # --- 8. TWO Angled Full-Size Spare Knobby Desert Tires Carried in Open Rear Bed! ---
    # Placed side-by-side at x = ±0.37 m, tilted cleanly outward by ±24° so both knobby treads + beadlock rims
    # sit solidly inside the welded rear tubular cage cradle (ZERO clipping!).
    for idx, side_s in enumerate((-1.0, +1.0)):
        spare_empty = make_empty(
            f"spare_desert_wheel_{idx + 1}",
            chassis,
            loc=(side_s * 0.37, -1.72, 1.26),
            rot=(0.0, side_s * math.radians(24.0), side_s * math.radians(-8.0)),
        )
        build_chunky_offroad_tire(
            f"SPARE_{idx + 1}_TIRE",
            spare_empty,
            mats["tire"],
            tire_r * 0.96,
            tire_hw * 0.94,
            rim_r * 0.96,
            tread_blocks=22,
            tread_depth=0.022,
            is_mud_terrain=True,
        )
        build_offroad_rim_assembly(
            f"SPARE_{idx + 1}",
            spare_empty,
            mats,
            rim_r * 0.96,
            tire_hw * 0.94,
            is_left=(side_s < 0),
            style="baja_beadlock",
            spoke_count=8,
            include_lugs=False,
        )

    # --- 9. Cab Racing Interior & STEER ---
    bm_int = bmesh.new()
    add_box(bm_int, (0.36, 0.50, 1.28), (0.72, 0.38, 0.20), (0.08, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.07, 0.02, 0.90), (0.14, 1.05, 0.32), bevel=0.02)
    add_box(bm_int, (0.36, 0.02, 0.84), (0.44, 0.50, 0.12), (-0.08, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.36, -0.26, 1.18), (0.42, 0.12, 0.68), (-0.20, 0.0, 0.0), bevel=0.026)
    add_box(bm_int, (0.56, -0.18, 1.12), (0.08, 0.24, 0.52), (-0.20, 0.10, 0.0), bevel=0.018)
    add_box(bm_int, (0.16, -0.18, 1.12), (0.08, 0.24, 0.52), (-0.20, -0.10, 0.0), bevel=0.018)
    add_box(bm_int, (0.36, -0.34, 1.54), (0.24, 0.10, 0.18), (-0.14, 0.0, 0.0), bevel=0.024)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.36, 0.05, 0.72), (0.72, 1.25, 0.06))
    finish_object("cockpit_carpet", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.38, 0.28, 1.34), tilt_deg=-18.0)
    build_all_wheels_and_calipers(car_root, mats, dims, wspec, is_mud_terrain=True)


# ===========================================================================
# VEHICLE 3: `dakar-crawler-4x4` — Atlas-4x4 Expedition Crawler
# ===========================================================================
def build_dakar_crawler(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    wspec = bp["wheels"]
    fy = float(dims["frontAxleY"])      # +1.41
    ry = float(dims["rearAxleY"])       # -1.41
    fx = float(dims["frontTrackHalf"])  # 0.85
    tire_r = float(wspec["frontRadius"])  # 0.430 (0.86 m OD!)
    tire_hw = float(wspec["frontHalfWidth"])  # 0.155
    rim_r = float(wspec["rimRadius"])   # 0.228
    floor_z = float(dims["floorZ"])     # 0.36
    roof_z = float(dims["roofZ"])       # 1.88

    arch_r = 0.565  # Generous off-road crawler arch clearance (crown at z = 0.995 m!)
    body_hw = 0.905  # Upright boxy Defender / G-Class main body half-width (1.81 m body + flares -> 2.02 m!)

    def arch_cut(y: float, axle_y: float) -> tuple[float, float]:
        dy = y - axle_y
        if abs(dy) < arch_r * 0.99:
            return tire_r + math.sqrt(max(0.0, arch_r * arch_r - dy * dy)), 1.0
        return floor_z + 0.06, 0.0

    # --- 1. Authoritative Upright Boxy 4x4 Lower Body (Crisp Bevelled Planar Panels!) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.00, -1.94,
        # Rear wheel arch (center -1.41, r=0.565 -> [-1.975, -0.845])
        -1.90, -1.78, -1.60, -1.41, -1.22, -1.04, -0.90, -0.82,
        # Slab-sided 4-door expedition doors
        -0.55, -0.18, +0.20, +0.58, +0.80,
        # Front wheel arch (center +1.41, r=0.565 -> [+0.845, +1.975])
        +0.88, +1.02, +1.20, +1.41, +1.62, +1.80, +1.92,
        +2.00, +2.06,
    ]

    grid: list[list[bmesh.types.BMVert]] = []
    for y in y_stations:
        fz, in_f = arch_cut(y, fy)
        rz, in_r = arch_cut(y, ry)
        if in_f > 0.5:
            sill_z = max(floor_z + 0.06, fz)
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.06, rz)
        else:
            sill_z = floor_z + 0.07 + 0.14 * smoothstep(1.94, 2.06, y) + 0.14 * smoothstep(-1.92, -2.00, y)

        hw = body_hw * (1.0 - 0.03 * smoothstep(1.88, 2.06, y))
        # Iconic Defender/G-Class crisp horizontal beltline at z = 1.24 m (hood gently level at 1.25 m!)
        belt_h = 1.245 if y >= 0.72 else 1.235
        z_span = max(0.08, belt_h - sill_z)

        p0 = (max(0.0, hw - 0.08), y, sill_z + 0.01)
        p1 = (max(0.0, hw - 0.015), y, sill_z)
        p2 = (max(0.0, hw), y, sill_z + z_span * 0.45)
        p3 = (max(0.0, hw), y, belt_h - 0.055)
        # Crisp Defender/Bronco shoulder chamfer!
        p4 = (max(0.0, hw - 0.032), y, belt_h)
        if y >= 0.76:
            # Flat sculpted Defender/G-Class hood with raised center clamshell plateau!
            p5 = (max(0.0, hw * 0.74), y, belt_h + 0.012)
            p6 = (max(0.0, hw * 0.64), y, belt_h + 0.052)
            p7 = (0.0, y, belt_h + 0.058)
        else:
            p5 = (max(0.0, hw - 0.065), y, belt_h + 0.004)
            p6 = (max(0.0, hw * 0.76), y, belt_h - 0.045)
            p7 = (0.0, y, floor_z + 0.16)

        grid.append([bm_body.verts.new(Vector(p)) for p in (p0, p1, p2, p3, p4, p5, p6, p7)])

    nr, nc = len(grid), len(grid[0])
    for r in range(nr - 1):
        for c in range(nc - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Flat vertical front face & vertical rear tailgate transom!
    fr_r = grid[-1]
    f_cap = [bm_body.verts.new(Vector((v.co.x * 0.94 if c < nc - 1 else 0.0, v.co.y + 0.015, v.co.z))) for c, v in enumerate(fr_r)]
    for c in range(nc - 1):
        bm_body.faces.new((fr_r[c], f_cap[c], f_cap[c + 1], fr_r[c + 1]))
    f_mid = [bm_body.verts.new(Vector((0.0, fr_r[0].co.y + 0.01, v.co.z))) for v in f_cap]
    for c in range(nc - 1):
        bm_body.faces.new((f_cap[c], f_mid[c], f_mid[c + 1], f_cap[c + 1]))

    rr_r = grid[0]
    r_cap = [bm_body.verts.new(Vector((v.co.x * 0.94 if c < nc - 1 else 0.0, v.co.y - 0.015, v.co.z))) for c, v in enumerate(rr_r)]
    for c in range(nc - 1):
        bm_body.faces.new((r_cap[c], rr_r[c], rr_r[c + 1], r_cap[c + 1]))
    r_mid = [bm_body.verts.new(Vector((0.0, rr_r[0].co.y - 0.01, v.co.z))) for v in r_cap]
    for c in range(nc - 1):
        bm_body.faces.new((r_mid[c], r_cap[c], r_cap[c + 1], r_mid[c + 1]))

    # Strong architectural 4x4 creases (crisp boxy panels, ZERO melted-blob look!)
    bm_body.edges.ensure_lookup_table()
    for r in range(nr - 1):
        for col, w in [(1, 0.88), (3, 0.84), (4, 0.86), (5, 0.78), (6, 0.76)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = w
    for c in range(nc - 1):
        for row_v in (fr_r, rr_r):
            e = bm_body.edges.get((row_v[c], row_v[c + 1]))
            if e is not None:
                e[crease] = 0.90

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=max(1, subdiv - 1), uv_scale=0.38)

    # --- 2. Upright Hard-Top Greenhouse, Alpine Roof Cap, Crisp Pillars & Smoked Glass ---
    def top_pt(u: float, v: float) -> Vector:
        # u=0 rear vertical tailgate (-1.98), u=1 upright windshield base (+0.84)
        y = lerp(-1.98, 0.84, u)
        base_hw = 0.855
        roof_hw = 0.775
        z_bot = 1.225
        # Almost upright Defender/G-Class windshield (raked just ~24 deg!) & vertical rear tailgate!
        if y >= 0.52:
            t_f = clamp((y - 0.52) / (0.84 - 0.52), 0.0, 1.0)
            z_top = lerp(roof_z, z_bot + 0.02, t_f)
        else:
            z_top = roof_z
        if v <= 0.65:
            tv = v / 0.65
            x = lerp(base_hw, roof_hw, tv)
            z = lerp(z_bot, z_top - 0.028, tv)
        else:
            tv = (v - 0.65) / 0.35
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_top - 0.028, z_top, math.sin(tv * math.pi * 0.5))
        return Vector((x, y, z))

    bm_gl = bmesh.new()
    g_grid = [[bm_gl.verts.new(top_pt(iu / 10.0, iv / 5.0) - Vector((0.010, 0.0, 0.010))) for iv in range(6)] for iu in range(11)]
    for iu in range(10):
        for iv in range(5):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    # Rear vertical tailgate window glass
    add_box(bm_gl, (0.34, -1.975, 1.54), (0.68, 0.020, 0.44))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0)

    # Crisp Bevelled Hard-Top Roof Cap + Upright A/B/C/D Pillars (full-width symmetric -> ZERO center seam!)
    bm_top = bmesh.new()
    # Full-width flat boxy hard-top roof slab with crisp bevelled drip rails
    add_box(bm_top, (0.0, -0.74, roof_z - 0.032), (1.60, 2.52, 0.072), bevel=0.022)
    # Full-width windshield top header + rear tailgate top header
    add_box(bm_top, (0.0, 0.51, roof_z - 0.045), (1.56, 0.078, 0.075), bevel=0.015)
    add_box(bm_top, (0.0, -1.97, 1.80), (1.56, 0.075, 0.12), bevel=0.012)
    for sx in (-1.0, +1.0):
        # Upright windshield frame A-pillar
        add_cylinder_between(bm_top, Vector((sx * 0.835, 0.83, 1.22)), Vector((sx * 0.775, 0.51, roof_z - 0.03)), 0.042, 0.038, segs=8)
        # Crisp B-pillar, C-pillar & heavy Defender D-pillar corners
        add_box(bm_top, (sx * 0.815, -0.18, 1.55), (0.065, 0.11, 0.66), (0.0, sx * -0.11, 0.0), bevel=0.010)
        add_box(bm_top, (sx * 0.815, -1.04, 1.55), (0.065, 0.15, 0.66), (0.0, sx * -0.11, 0.0), bevel=0.010)
        add_box(bm_top, (sx * 0.805, -1.92, 1.55), (0.095, 0.17, 0.66), (0.0, sx * -0.11, 0.0), bevel=0.014)
        add_box(bm_top, (sx * 0.74, -1.97, 1.54), (0.14, 0.075, 0.56), bevel=0.012)
    finish_object("body_hardtop_pillars", bm_top, mats["bodyPaint"], chassis, mirror_x=False, subsurf=0)

    # --- 3. Matte Black Bolted Wheel Arches, Steel Bullbar, Rock Sliders, Roof Rack & Solid Axles ---
    bm_blk = bmesh.new()

    # Rugged Matte Black Wide Closed Box-Section Wheel-Arch Fender Flares (watertight solid 4-face loop!)
    for ay in (fy, ry):
        segs = 18
        rings_f = []
        for s in range(segs + 1):
            a = lerp(-0.04, math.pi + 0.04, s / segs)
            wy = ay + math.cos(a) * (arch_r + 0.014)
            wz_in = max(floor_z + 0.06, tire_r + math.sin(a) * (arch_r + 0.072))
            wz_out = max(floor_z + 0.06, tire_r + math.sin(a) * (arch_r + 0.012))
            rings_f.append([
                bm_blk.verts.new(Vector((body_hw - 0.025, wy, wz_in))),
                bm_blk.verts.new(Vector((1.012, wy, wz_out + 0.052))),
                bm_blk.verts.new(Vector((1.012, wy, wz_out))),
                bm_blk.verts.new(Vector((body_hw - 0.025, wy, wz_out))),
            ])
        for s in range(segs):
            r0, r1 = rings_f[s], rings_f[s + 1]
            for j in range(4):
                jn = (j + 1) % 4
                bm_blk.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        bm_blk.faces.new(list(reversed(rings_f[0])))
        bm_blk.faces.new(rings_f[-1])

    # Heavy Steel Rock Sliders along both lower door sills + Expedition Door Handles
    add_box(bm_blk, (0.915, 0.0, floor_z + 0.065), (0.14, 1.66, 0.075), bevel=0.014)
    add_cylinder_between(bm_blk, Vector((0.975, 0.80, floor_z + 0.065)), Vector((0.975, -0.80, floor_z + 0.065)), 0.026, 0.026, segs=8)
    add_box(bm_blk, (0.912, -0.02, 1.07), (0.032, 0.14, 0.030), bevel=0.006)
    add_box(bm_blk, (0.912, -0.86, 1.07), (0.032, 0.14, 0.030), bevel=0.006)

    # Slotted Matte-Black Front Expedition Radiator Grille & Headlight Bezels
    add_box(bm_blk, (0.42, 2.065, 1.00), (0.84, 0.060, 0.34), bevel=0.012)
    for si in range(4):
        add_box(bm_blk, (0.28, 2.095, 0.90 + si * 0.065), (0.52, 0.022, 0.022), bevel=0.004)

    # Heavy Front Steel Winch Bullbar Bumper + A-Frame Brush Guard Hoop!
    add_box(bm_blk, (0.46, 2.16, 0.65), (0.92, 0.24, 0.20), bevel=0.020)
    # Angled approach wing bumpers protecting front corners
    add_box(bm_blk, (0.78, 2.09, 0.69), (0.36, 0.20, 0.16), (0.0, 0.0, -0.34), bevel=0.016)
    # Central A-frame steel bullbar hoop + outer headlight protection bars
    add_swept_tube(bm_blk, [
        Vector((0.36, 2.24, 0.74)),
        Vector((0.32, 2.27, 1.18)),
        Vector((0.00, 2.27, 1.20)),
    ], 0.028, 0.028, segs=8)
    add_swept_tube(bm_blk, [
        Vector((0.32, 2.25, 1.12)),
        Vector((0.76, 2.18, 1.10)),
        Vector((0.88, 2.08, 0.76)),
    ], 0.022, 0.022, segs=8)
    # Lower angled steel front bash skidplate (tucked cleanly between front rails!)
    add_box(bm_blk, (0.27, 2.04, 0.49), (0.54, 0.34, 0.032), (-0.42, 0.0, 0.0), bevel=0.005)

    # Heavy Rear Steel Bumper & Tailgate Spare Tire Swing Carrier Bracket
    add_box(bm_blk, (0.46, -2.06, 0.64), (0.92, 0.18, 0.18), bevel=0.018)
    add_box(bm_blk, (0.0, -2.06, 1.06), (0.26, 0.20, 0.28), bevel=0.015)

    # Roof Expedition Rack (low-profile tubular basket + 6 gutter stanchions + crossbars!)
    rack_z = roof_z + 0.068
    rack_top_z = roof_z + 0.145
    # Perimeter bottom & top rails
    add_swept_tube(bm_blk, [
        Vector((0.0, 0.46, rack_z)),
        Vector((0.72, 0.46, rack_z)),
        Vector((0.72, -1.88, rack_z)),
        Vector((0.0, -1.88, rack_z)),
    ], 0.018, 0.018, segs=8)
    add_swept_tube(bm_blk, [
        Vector((0.0, 0.44, rack_top_z)),
        Vector((0.71, 0.44, rack_top_z)),
        Vector((0.71, -1.86, rack_top_z)),
        Vector((0.0, -1.86, rack_top_z)),
    ], 0.016, 0.016, segs=8)
    # 6 Gutter Stanchions anchoring rack cleanly into roof drip rail + 5 crossbars
    for ry_pos in (0.38, -0.35, -1.08, -1.80):
        add_cylinder_between(bm_blk, Vector((0.75, ry_pos, roof_z - 0.02)), Vector((0.72, ry_pos, rack_top_z)), 0.016, 0.016, segs=6)
        add_cylinder_between(bm_blk, Vector((0.0, ry_pos, rack_z)), Vector((0.72, ry_pos, rack_z)), 0.015, 0.015, segs=6)
    # Expedition storage Pelican case strapped cleanly on rear half of roof rack!
    add_box(bm_blk, (0.26, -1.26, rack_z + 0.075), (0.48, 0.92, 0.14), bevel=0.018)

    # Side Expedition Mirrors (square rugged Defender mirrors)
    add_box(bm_blk, (0.98, 0.72, 1.38), (0.14, 0.09, 0.17), bevel=0.014)
    add_cylinder_between(bm_blk, Vector((0.86, 0.75, 1.32)), Vector((0.95, 0.72, 1.36)), 0.016, 0.015, segs=6)

    # Ladder Chassis Frame Rails, Underbody Skid Tray, Front & Rear Live Solid Axles + Radius Arms!
    add_box(bm_blk, (0.36, 0.0, floor_z + 0.05), (0.11, 3.85, 0.14), bevel=0.010)
    add_box(bm_blk, (0.36, 0.0, floor_z + 0.02), (0.72, 2.30, 0.04))
    for ay in (fy, ry):
        # Solid axle housing tube + central differential pumpkin
        add_cylinder_between(bm_blk, Vector((0.0, ay, tire_r)), Vector((fx - 0.04, ay, tire_r)), 0.048, 0.042, segs=10)
        add_box(bm_blk, (0.08, ay, tire_r), (0.22, 0.22, 0.21), bevel=0.04)
        # Heavy radius control arms anchoring axles to chassis rails!
        pivot_y = ay - 0.75 if ay > 0 else ay + 0.75
        add_cylinder_between(bm_blk, Vector((0.36, pivot_y, floor_z + 0.05)), Vector((0.54, ay, tire_r - 0.04)), 0.026, 0.024, segs=8)

    # Inner Wheel-Well Liners (watertight, zero see-through gaps!)
    for ay in (fy, ry):
        add_box(bm_blk, (0.58, ay, 0.78), (0.04, 1.05, 0.56))

    finish_object("dark_4x4_armor_rack_axles", bm_blk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 4. ASYMMETRIC Signature Feature: Right-Side A-Pillar Expedition Intake Snorkel! ---
    bm_snk = bmesh.new()
    # Exits cleanly out of right front fender (+X side, visible in hero 3/4 view!), hugs right A-pillar up to roof!
    snk_pts = [
        Vector((0.88, 1.18, 1.08)),
        Vector((0.945, 1.16, 1.10)),
        Vector((0.950, 0.90, 1.18)),
        Vector((0.905, 0.80, 1.28)),
        Vector((0.845, 0.54, 1.84)),
        Vector((0.835, 0.50, 1.94)),
    ]
    add_swept_tube(bm_snk, snk_pts, 0.042, 0.036, segs=8)
    # Ram-air snorkel intake head facing forward (+Y) at top of A-pillar
    add_box(bm_snk, (0.835, 0.56, 1.94), (0.115, 0.16, 0.115), bevel=0.016)
    finish_object("expedition_snorkel_right", bm_snk, mats["underbody"], chassis, mirror_x=False, subsurf=0)

    # --- 5. Carbon Hood Vent Grilles & Roof Recovery Traction Boards ---
    bm_carb = bmesh.new()
    add_box(bm_carb, (0.34, 1.38, 1.305), (0.28, 0.36, 0.018), bevel=0.004)
    # Side-mounted traction recovery boards clipped to the roof rack
    add_box(bm_carb, (0.735, -0.78, rack_z + 0.07), (0.035, 0.96, 0.16), bevel=0.008)
    finish_object("carbon_vents_recovery_boards", bm_carb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Round Iconic Halo Headlights + 4 Roof Rack Expedition LED Light Pods + Winch Fairlead! ---
    bm_pod_h = bmesh.new()
    bm_ch = bmesh.new()
    bm_hl = bmesh.new()

    # Iconic circular 4x4 halo headlights inside front grille fascia
    add_round_lamp_pod(bm_pod_h, bm_ch, bm_hl, Vector((0.68, 2.085, 1.02)), radius=0.095, depth=0.08)
    # 4 Round Expedition Roof Rack Light Pods (2 per side mirrored -> 4 across front rack bar!)
    add_round_lamp_pod(bm_pod_h, bm_ch, bm_hl, Vector((0.18, 0.49, rack_top_z + 0.025)), radius=0.068, depth=0.095)
    add_round_lamp_pod(bm_pod_h, bm_ch, bm_hl, Vector((0.44, 0.49, rack_top_z + 0.025)), radius=0.068, depth=0.095)

    # Electric Winch Drum & Polished Chrome Roller Fairlead inside front steel bullbar!
    add_cylinder_between(bm_ch, Vector((0.0, 2.18, 0.67)), Vector((0.18, 2.18, 0.67)), 0.055, 0.055, segs=12)
    add_box(bm_ch, (0.0, 2.285, 0.65), (0.26, 0.035, 0.085), bevel=0.006)
    # Exposed coilover shock shafts & side exhaust tip
    for ay in (fy, ry):
        add_cylinder_between(bm_ch, Vector((0.55, ay, tire_r + 0.02)), Vector((0.52, ay, 0.96)), 0.024, 0.024, segs=8)
    add_cylinder_between(bm_ch, Vector((0.52, -1.80, 0.48)), Vector((0.52, -2.09, 0.48)), 0.044, 0.044, segs=12)

    finish_object("light_pod_housings", bm_pod_h, mats["underbody"], chassis, mirror_x=True, subsurf=0)
    finish_object("headlight_roof_pods", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)
    finish_object("chrome_winch_bezels_shocks", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # Tall vertical Defender/Bronco LED taillights
    bm_tl = bmesh.new()
    add_box(bm_tl, (0.78, -2.025, 1.02), (0.12, 0.055, 0.28), bevel=0.010)
    finish_object("taillight_vertical", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Heavy Off-Road Yellow Coil Springs + Front Fender Amber Marker Indicators
    bm_coil = bmesh.new()
    for ay in (fy, ry):
        add_helical_spring(bm_coil, Vector((0.55, ay, tire_r + 0.08)), Vector((0.52, ay, 0.92)), coil_radius=0.056, wire_radius=0.0105, turns=6.0)
    add_box(bm_coil, (0.76, 2.085, 0.87), (0.11, 0.032, 0.042), bevel=0.006)
    finish_object("crawler_coils_markers", bm_coil, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # Heavy Red Front & Rear Recovery D-Ring Tow Shackles!
    bm_shack = bmesh.new()
    add_box(bm_shack, (0.42, 2.295, 0.62), (0.060, 0.075, 0.085), bevel=0.012)
    add_box(bm_shack, (0.44, -2.165, 0.62), (0.060, 0.075, 0.085), bevel=0.012)
    finish_object("recovery_shackles", bm_shack, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Tailgate-Mounted Full-Size Spare Mud-Terrain Tire & 5-Spoke Beadlock Wheel! ---
    # Rotate +90° around Z so wheel axis (+X) points straight back (-Y)!
    # Outer rim face (+X for is_left=False) rotates via Rz(-90°) to -Y (facing cleanly rearwards!).
    spare_tail = make_empty(
        "tailgate_spare_wheel",
        chassis,
        loc=(0.0, -2.21, 1.06),
        rot=(0.0, 0.0, math.radians(-90.0)),
    )
    build_chunky_offroad_tire(
        "SPARE_TAIL_TIRE",
        spare_tail,
        mats["tire"],
        tire_r,
        tire_hw,
        rim_r,
        tread_blocks=24,
        tread_depth=0.021,
        is_mud_terrain=True,
    )
    build_offroad_rim_assembly(
        "SPARE_TAIL",
        spare_tail,
        mats,
        rim_r,
        tire_hw,
        is_left=False,
        style="dakar_beadlock",
        spoke_count=5,
        include_lugs=True,
    )

    # --- 8. Expedition 4x4 Interior Cabin & STEER ---
    bm_int = bmesh.new()
    add_box(bm_int, (0.36, 0.56, 1.18), (0.72, 0.36, 0.22), bevel=0.024)
    add_box(bm_int, (0.08, 0.0, 0.86), (0.16, 1.35, 0.30), bevel=0.02)
    # Front seats
    add_box(bm_int, (0.38, 0.06, 0.80), (0.44, 0.48, 0.12), bevel=0.024)
    add_box(bm_int, (0.38, -0.22, 1.14), (0.42, 0.12, 0.64), (-0.16, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.38, -0.28, 1.50), (0.24, 0.10, 0.18), bevel=0.022)
    # Rear expedition bench seat
    add_box(bm_int, (0.36, -0.82, 0.82), (0.72, 0.46, 0.14), bevel=0.024)
    add_box(bm_int, (0.36, -1.06, 1.16), (0.72, 0.14, 0.60), (-0.12, 0.0, 0.0), bevel=0.024)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.36, -0.35, 0.68), (0.72, 2.25, 0.05))
    finish_object("cockpit_carpet", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.38, 0.36, 1.24), tilt_deg=-22.0)
    build_all_wheels_and_calipers(car_root, mats, dims, wspec, is_mud_terrain=True)


# ---------------------------------------------------------------------------
# Entry Point & GLB Exporter
# ---------------------------------------------------------------------------
def count_evaluated_triangles() -> tuple[int, int]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_verts = 0
    total_tris = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        total_verts += len(me.vertices)
        total_tris += len(me.loop_triangles)
        eval_obj.to_mesh_clear()
    return total_verts, total_tris


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate Moyu rally-offroad Family Vehicle GLB")
    p.add_argument("--blueprint", required=True, help="Path to vehicle blueprint JSON")
    p.add_argument("--out", required=True, help="Output GLB file path")
    p.add_argument("--subdiv", type=int, default=2, help="Catmull-Clark SubSurf level (default: 2)")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    with open(args.blueprint, "r", encoding="utf-8") as f:
        bp = json.load(f)

    clear_scene()
    mats = create_material_library(bp.get("colors", {}))

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    archetype = bp["archetype"]
    if archetype == "groupb_rally":
        build_groupb_rally(car_root, chassis, mats, bp, subdiv=args.subdiv)
    elif archetype == "baja_trophy":
        build_baja_trophy(car_root, chassis, mats, bp, subdiv=args.subdiv)
    elif archetype == "dakar_crawler":
        build_dakar_crawler(car_root, chassis, mats, bp, subdiv=args.subdiv)
    else:
        raise ValueError(f"Unsupported rally-offroad archetype: {archetype}")

    verts, tris = count_evaluated_triangles()
    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    bpy.ops.export_scene.gltf(
        filepath=out_abs,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_extras=True,
        export_cameras=False,
        export_lights=False,
    )

    size_kb = os.path.getsize(out_abs) / 1024.0
    print(f"=== Moyu rally-offroad Build Complete: {bp['id']} ({bp['name']}) ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
