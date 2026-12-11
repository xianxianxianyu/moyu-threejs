#!/usr/bin/env python3
"""
Moyu Three.js — `special-utility` Family Blender 5.3 SubD Vehicle Generator.

Generates 3 wildly distinct 100% original MIT-licensed vehicles:
  1. `exo-atom-tube`        — Exo-Atom Spaceframe Racer (3.62m L × 1.82m W × 1.18m H, wb 2.38m)
  2. `titan-6x6-expedition` — Titan-6x6 Heavy Expedition Rig (5.65m L × 2.28m W × 2.52m H, wb 3.45m bogie)
  3. `wasteland-technical`  — Outpost-7 Armored Tactical Pickup (5.05m L × 2.08m W × 1.88m H, wb 3.08m)

Usage:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/families/special_utility.py \
    --car exo-atom-tube --out /tmp/exo-atom-tube-raw.glb

Coordinate convention:
  - Authored in Blender Z-up: +X right, +Y forward, +Z up (minZ = 0.000 m).
  - Exported with `export_yup=True` -> canonical moyu-threejs (-Z forward, +Y up, +X right, minY = 0).

License: MIT (100% original procedural geometry, zero third-party meshes).
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector


# ---------------------------------------------------------------------------
# Math & BMesh Utilities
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


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def hex_to_linear_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = int(h[0:2], 16) / 255.0
    g = int(h[2:4], 16) / 255.0
    b = int(h[4:6], 16) / 255.0

    def to_lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(r), to_lin(g), to_lin(b), alpha)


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
    bsdf = nt.nodes.get("Principled BSDF") or nt.nodes.new("ShaderNodeBsdfPrincipled")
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


def create_material_library(
    body_hex: str,
    body_metal: float = 0.45,
    body_rough: float = 0.24,
    body_coat: float = 0.9,
    caliper_hex: str = "#E6A90A",
    accent_hex: str = "#A8191F",
) -> dict[str, bpy.types.Material]:
    return {
        "bodyPaint": make_material(
            "mat_bodyPaint",
            "bodyPaint",
            hex_to_linear_rgba(body_hex),
            metallic=body_metal,
            roughness=body_rough,
            coat=body_coat,
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.048, 0.052, 0.060, 1.0), metallic=0.16, roughness=0.30, coat=0.75
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.06, 0.11, 0.16, 0.34), metallic=0.10, roughness=0.05, coat=1.0, blend=True
        ),
        "darkTrim": make_material(
            "mat_darkTrim", "darkTrim", (0.036, 0.038, 0.044, 1.0), metallic=0.22, roughness=0.52
        ),
        "rim": make_material(
            "mat_rim", "rim", (0.72, 0.76, 0.82, 1.0), metallic=0.92, roughness=0.20, coat=0.35
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.048, 0.050, 0.055, 1.0), metallic=0.0, roughness=0.80
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.62, 0.65, 0.70, 1.0), metallic=0.72, roughness=0.28
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", hex_to_linear_rgba(caliper_hex), metallic=0.25, roughness=0.22, coat=0.90
        ),
        "headlight": make_material(
            "mat_headlight",
            "headlight",
            (0.94, 0.98, 1.0, 1.0),
            metallic=0.1,
            roughness=0.06,
            emissive=(0.88, 0.96, 1.0),
            emissive_strength=5.2,
        ),
        "taillight": make_material(
            "mat_taillight",
            "taillight",
            (0.68, 0.02, 0.04, 1.0),
            metallic=0.1,
            roughness=0.08,
            emissive=(1.0, 0.06, 0.08),
            emissive_strength=4.8,
        ),
        "chrome": make_material(
            "mat_chrome", "chrome", (0.86, 0.89, 0.94, 1.0), metallic=0.96, roughness=0.10
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.95, 0.72, 0.04, 1.0), metallic=0.25, roughness=0.20, coat=0.9
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.065, 0.068, 0.078, 1.0), metallic=0.02, roughness=0.68
        ),
        "interiorAccent": make_material(
            "mat_interiorAccent", "interiorAccent", hex_to_linear_rgba(accent_hex), metallic=0.08, roughness=0.45
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.038, 0.040, 0.046, 1.0), metallic=0.0, roughness=0.88
        ),
    }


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


def make_empty(name: str, parent: bpy.types.Object | None, loc=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    return obj


def finish_object(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object,
    *,
    mirror_x: bool = False,
    subsurf: int = 0,
    weighted_normal: bool = True,
    smooth: bool = True,
    uv_mode: str = "box",
    uv_scale: float = 0.45,
    uv_param: float = 0.2,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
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

    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = location
    obj.data.materials.append(mat)

    if mirror_x:
        m_mir = obj.modifiers.new(name="MirrorX", type="MIRROR")
        m_mir.use_axis = (True, False, False)
        m_mir.use_clip = True
        m_mir.merge_threshold = 0.002

    if subsurf > 0:
        m_sub = obj.modifiers.new(name="Subsurf", type="SUBSURF")
        m_sub.subdivision_type = "CATMULL_CLARK"
        m_sub.levels = subsurf
        m_sub.render_levels = subsurf
        m_sub.use_creases = True

    if weighted_normal and smooth:
        m_wn = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
        m_wn.keep_sharp = True
        m_wn.weight = 65

    return obj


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


def add_half_slab_x(
    bm: bmesh.types.BMesh,
    x_outer: float,
    y0: float,
    y1: float,
    z0: float,
    z1: float,
    bevel: float = 0.014,
) -> None:
    """
    Create a right-half solid slab from x = 0 to x = x_outer with NO centerline face at x = 0
    so Blender MirrorX welds it into a seamless full-width panel with ZERO center crease!
    """
    v_in = [
        bm.verts.new(Vector((0.0, y0, z0))),
        bm.verts.new(Vector((0.0, y1, z0))),
        bm.verts.new(Vector((0.0, y1, z1))),
        bm.verts.new(Vector((0.0, y0, z1))),
    ]
    v_out = [
        bm.verts.new(Vector((x_outer, y0, z0))),
        bm.verts.new(Vector((x_outer, y1, z0))),
        bm.verts.new(Vector((x_outer, y1, z1))),
        bm.verts.new(Vector((x_outer, y0, z1))),
    ]
    bm.faces.new(v_out)
    for k in range(4):
        kn = (k + 1) % 4
        bm.faces.new((v_in[k], v_in[kn], v_out[kn], v_out[k]))
    if bevel > 0.0:
        vset = set(v_in + v_out)
        # Bevel only outer & top/bottom/front/back edges — NEVER edges lying on x = 0!
        edges = [
            e for e in bm.edges
            if e.verts[0] in vset and e.verts[1] in vset and not (e.verts[0].co.x < 1e-4 and e.verts[1].co.x < 1e-4)
        ]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


def add_prism_pillar(
    bm: bmesh.types.BMesh,
    p_bot: Vector,
    p_top: Vector,
    half_x: float,
    half_y: float,
    bevel: float = 0.010,
) -> None:
    """Build an exact vertex-matched structural cab pillar connecting p_bot -> p_top with ZERO overhang!"""
    r0 = [
        bm.verts.new(Vector((p_bot.x - half_x, p_bot.y - half_y, p_bot.z))),
        bm.verts.new(Vector((p_bot.x + half_x, p_bot.y - half_y, p_bot.z))),
        bm.verts.new(Vector((p_bot.x + half_x, p_bot.y + half_y, p_bot.z))),
        bm.verts.new(Vector((p_bot.x - half_x, p_bot.y + half_y, p_bot.z))),
    ]
    r1 = [
        bm.verts.new(Vector((p_top.x - half_x, p_top.y - half_y, p_top.z))),
        bm.verts.new(Vector((p_top.x + half_x, p_top.y - half_y, p_top.z))),
        bm.verts.new(Vector((p_top.x + half_x, p_top.y + half_y, p_top.z))),
        bm.verts.new(Vector((p_top.x - half_x, p_top.y + half_y, p_top.z))),
    ]
    bm.faces.new(list(reversed(r0)))
    bm.faces.new(r1)
    for k in range(4):
        kn = (k + 1) % 4
        bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    if bevel > 0.0:
        vset = set(r0 + r1)
        edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


def add_cylinder_between(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    r0: float,
    r1: float | None = None,
    segs: int = 12,
    closed_caps: bool = True,
) -> None:
    vec = p1 - p0
    length = vec.length
    if length < 1e-5:
        return
    if r1 is None:
        r1 = r0
    tan = vec / length
    ref = Vector((0.0, 0.0, 1.0))
    if abs(tan.dot(ref)) > 0.94:
        ref = Vector((1.0, 0.0, 0.0))
    side = tan.cross(ref).normalized()
    up = side.cross(tan).normalized()

    ring0, ring1 = [], []
    for s in range(segs):
        a = (2.0 * math.pi * s) / segs
        ca, sa = math.cos(a), math.sin(a)
        dir_v = side * ca + up * sa
        ring0.append(bm.verts.new(p0 + dir_v * r0))
        ring1.append(bm.verts.new(p1 + dir_v * r1))
    for s in range(segs):
        sn = (s + 1) % segs
        bm.faces.new((ring0[s], ring0[sn], ring1[sn], ring1[s]))
    if closed_caps:
        bm.faces.new(list(reversed(ring0)))
        bm.faces.new(ring1)


def add_swept_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radius_x: float,
    radius_z: float,
    segs: int = 12,
    closed_caps: bool = True,
) -> None:
    if len(pts) < 2:
        return
    rings: list[list[bmesh.types.BMVert]] = []
    n = len(pts)
    prev_side: Vector | None = None
    for i, p in enumerate(pts):
        if i == 0:
            tan = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tan = (pts[-1] - pts[-2]).normalized()
        else:
            tan = (pts[i + 1] - pts[i - 1]).normalized()
        if prev_side is None:
            up_ref = Vector((0.0, 0.0, 1.0))
            if abs(tan.dot(up_ref)) > 0.94:
                up_ref = Vector((1.0, 0.0, 0.0))
            side = tan.cross(up_ref).normalized()
        else:
            side = prev_side - tan * prev_side.dot(tan)
            if side.length < 1e-4:
                side = tan.cross(Vector((0.0, 0.0, 1.0))).normalized()
            else:
                side.normalize()
        prev_side = side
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


def add_joint_sphere(bm: bmesh.types.BMesh, center: Vector, radius: float, subdiv: int = 2) -> None:
    ret = bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(center), verts=ret["verts"])


def add_extruded_poly_x(
    bm: bmesh.types.BMesh,
    pts_yz: list[tuple[float, float]],
    x_in: float,
    x_out: float,
    bevel: float = 0.0,
) -> None:
    v_in = [bm.verts.new(Vector((x_in, py, pz))) for (py, pz) in pts_yz]
    v_out = [bm.verts.new(Vector((x_out, py, pz))) for (py, pz) in pts_yz]
    bm.faces.new(list(reversed(v_in)))
    bm.faces.new(v_out)
    n = len(pts_yz)
    for k in range(n):
        kn = (k + 1) % n
        bm.faces.new((v_in[k], v_in[kn], v_out[kn], v_out[k]))
    if bevel > 0.0:
        vset = set(v_in + v_out)
        edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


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
        hw_face = hw * 0.74
        ring = [
            bm.verts.new(pt + tang * hw_face + out_x * 0.003),
            bm.verts.new(pt - tang * hw_face + out_x * 0.003),
            bm.verts.new(pt - tang * hw - out_x * 0.004),
            bm.verts.new(pt - tang * (hw * 0.78) - out_x * d),
            bm.verts.new(pt + tang * (hw * 0.78) - out_x * d),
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


# ---------------------------------------------------------------------------
# Shared Wheel, Rotor & Caliper Builders (Track Semi-Slick + Off-Road Lugged)
# ---------------------------------------------------------------------------
def build_smooth_tire(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
    circ_segs: int = 40,
) -> bpy.types.Object:
    bm = bmesh.new()
    profile_2d = [
        (-half_w * 0.88, rim_r),
        (-half_w * 0.96, rim_r + 0.015),
        (-half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (-half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (-half_w * 0.86, outer_r - 0.007),
        (-half_w * 0.50, outer_r),
        (0.0, outer_r),
        (+half_w * 0.50, outer_r),
        (+half_w * 0.86, outer_r - 0.007),
        (+half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (+half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (+half_w * 0.96, rim_r + 0.015),
        (+half_w * 0.88, rim_r),
    ]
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

    return finish_object(
        name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w
    )


def build_offroad_lugged_tire(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
    lug_count: int = 28,
) -> bpy.types.Object:
    """Heavy-duty mud-terrain off-road tire with recessed carcass + sculpted 3D staggered tread lugs capped at `outer_r`."""
    bm = bmesh.new()
    lug_h = 0.014
    carcass_r = outer_r - lug_h
    profile_2d = [
        (-half_w * 0.86, rim_r),
        (-half_w * 0.96, rim_r + 0.025),
        (-half_w * 1.04, lerp(rim_r, carcass_r, 0.42)),
        (-half_w * 1.02, lerp(rim_r, carcass_r, 0.78)),
        (-half_w * 0.90, carcass_r - 0.008),
        (-half_w * 0.45, carcass_r),
        (0.0, carcass_r),
        (+half_w * 0.45, carcass_r),
        (+half_w * 0.90, carcass_r - 0.008),
        (+half_w * 1.02, lerp(rim_r, carcass_r, 0.78)),
        (+half_w * 1.04, lerp(rim_r, carcass_r, 0.42)),
        (+half_w * 0.96, rim_r + 0.025),
        (+half_w * 0.86, rim_r),
    ]
    circ_segs = lug_count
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

    arc_step = (2.0 * math.pi) / lug_count
    lug_tang_len = outer_r * arc_step * 0.50
    for i in range(lug_count):
        base_ang = i * arc_step
        for side_sign in (-1.0, +1.0):
            ang = base_ang + (arc_step * 0.5 if side_sign > 0 else 0.0)
            r_mid = carcass_r + lug_h * 0.45
            cx = side_sign * half_w * 0.68
            cy = math.cos(ang) * r_mid
            cz = math.sin(ang) * r_mid
            rot_x = ang - math.pi * 0.5
            add_box(
                bm,
                (cx, cy, cz),
                (half_w * 0.52, lug_tang_len, lug_h * 1.08),
                (rot_x, 0.0, side_sign * 0.14),
                bevel=0.0,
            )
        ang_c = base_ang + arc_step * 0.25
        r_mid_c = carcass_r + lug_h * 0.46
        add_box(
            bm,
            (0.0, math.cos(ang_c) * r_mid_c, math.sin(ang_c) * r_mid_c),
            (half_w * 0.44, lug_tang_len * 0.92, lug_h * 1.06),
            (ang_c - math.pi * 0.5, 0.0, 0.0),
            bevel=0.0,
        )

    return finish_object(
        name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w
    )


def build_brake_rotor(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    rotor_r: float,
    is_left: bool,
) -> bpy.types.Object:
    bm = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    x_disc = sign_out * 0.018
    profile = [
        (x_disc - 0.014, 0.062),
        (x_disc - 0.014, rotor_r),
        (x_disc + 0.014, rotor_r),
        (x_disc + 0.014, rotor_r * 0.48),
        (x_disc + sign_out * 0.026, rotor_r * 0.44),
        (x_disc + sign_out * 0.026, 0.062),
    ]
    segs = 32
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
    return finish_object(name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="disc", uv_param=rotor_r)


def build_caliper(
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
    r_in = r_mid - 0.036
    r_out = r_mid + 0.034
    arc = 1.12 if is_front else 0.92
    x_center = sign_out * 0.024
    half_thick = 0.034

    arc_segs = 12
    rings = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        a = -arc * 0.5 + t * arc
        ro = r_out + 0.005 * math.sin(t * math.pi)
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

    finish_object(f"{prefix}_BODY", bm_cal, mats["brakeCaliper"], parent, subsurf=1, weighted_normal=True, smooth=True)


def build_beadlock_offroad_rim(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
    spoke_count: int = 6,
) -> None:
    """Deep-dish heavy-duty armored beadlock off-road wheel with flat-capped CNC locking hub (ZERO dimple!)."""
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    # Deep stepped barrel
    barrel_profile = [
        (-sign_out * half_w * 0.84, rim_r - 0.024),
        (-sign_out * half_w * 0.86, rim_r + 0.006),
        (+sign_out * half_w * 0.84, rim_r + 0.006),
        (+sign_out * half_w * 0.94, rim_r + 0.012),
        (+sign_out * half_w * 0.94, rim_r - 0.026),
        (+sign_out * half_w * 0.56, rim_r - 0.034),
        (-sign_out * half_w * 0.78, rim_r - 0.032),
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

    # Clean flat-capped CNC machined locking-hub cylinder (NO open center dimple!)
    ret_h1 = bmesh.ops.create_cone(
        bm_rim, cap_ends=True, cap_tris=False, segments=24, radius1=rim_r * 0.36, radius2=rim_r * 0.34, depth=half_w * 0.48
    )
    bmesh.ops.transform(
        bm_rim,
        matrix=Matrix.Translation((sign_out * (half_w * 0.28), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret_h1["verts"],
    )
    ret_h2 = bmesh.ops.create_cone(
        bm_rim, cap_ends=True, cap_tris=False, segments=20, radius1=rim_r * 0.23, radius2=rim_r * 0.21, depth=half_w * 0.28
    )
    bmesh.ops.transform(
        bm_rim,
        matrix=Matrix.Translation((sign_out * (half_w * 0.58), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret_h2["verts"],
    )

    # Chunky sculpted spokes
    x_hub = sign_out * (half_w * 0.38)
    x_tip = sign_out * (half_w * 0.78)
    for k in range(spoke_count):
        ang = (2.0 * math.pi * k) / spoke_count
        p0 = Vector((x_hub, math.cos(ang) * (rim_r * 0.30), math.sin(ang) * (rim_r * 0.30)))
        p1 = Vector((x_tip, math.cos(ang) * (rim_r - 0.022), math.sin(ang) * (rim_r - 0.022)))
        add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.058, w1=0.046, d0=0.032, d1=0.026, sign_out=sign_out)

    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w)

    # Dark anodized beadlock clamping ring + manual 4x4 locking-hub dial cap
    bm_ring = bmesh.new()
    ring_prof = [
        (sign_out * (half_w * 0.90), rim_r - 0.022),
        (sign_out * (half_w * 0.96), rim_r - 0.022),
        (sign_out * (half_w * 0.96), rim_r + 0.010),
        (sign_out * (half_w * 0.90), rim_r + 0.010),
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
    # Locking-hub dial face bar
    add_box(bm_ring, (sign_out * (half_w * 0.72), 0.0, 0.0), (0.016, rim_r * 0.28, rim_r * 0.08), bevel=0.003)
    finish_object(f"{prefix}_BEADLOCK", bm_ring, mats["darkTrim"], parent, subsurf=0)

    # 16 Chrome beadlock perimeter bolts + 6 heavy lug nuts
    bm_bolts = bmesh.new()
    for k in range(16):
        a = (2.0 * math.pi * k) / 16.0
        r_b = rim_r - 0.006
        ret = bmesh.ops.create_cone(bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.007, radius2=0.006, depth=0.014)
        bmesh.ops.transform(
            bm_bolts,
            matrix=Matrix.Translation((sign_out * (half_w * 0.96), math.cos(a) * r_b, math.sin(a) * r_b))
            @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    for k in range(6):
        a = (2.0 * math.pi * k) / 6.0 + math.pi / 6.0
        r_l = rim_r * 0.29
        ret = bmesh.ops.create_cone(bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.011, radius2=0.010, depth=0.022)
        bmesh.ops.transform(
            bm_bolts,
            matrix=Matrix.Translation((sign_out * (half_w * 0.52), math.cos(a) * r_l, math.sin(a) * r_l))
            @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_LUGS", bm_bolts, mats["chrome"], parent, subsurf=0)


def build_track_twinspoke_rim(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    """Lightweight 6-twin-spoke motorsport forged alloy wheel for Exo-Atom Spaceframe Racer."""
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    barrel_profile = [
        (-sign_out * half_w * 0.86, rim_r - 0.016),
        (-sign_out * half_w * 0.88, rim_r + 0.005),
        (+sign_out * half_w * 0.86, rim_r + 0.005),
        (+sign_out * half_w * 0.93, rim_r + 0.009),
        (+sign_out * half_w * 0.93, rim_r - 0.010),
        (+sign_out * half_w * 0.72, rim_r - 0.020),
        (-sign_out * half_w * 0.82, rim_r - 0.022),
    ]
    segs = 36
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

    hub_profile = [
        (sign_out * 0.015, 0.066),
        (sign_out * (half_w * 0.42), 0.068),
        (sign_out * (half_w * 0.50), 0.054),
        (sign_out * (half_w * 0.50), 0.026),
        (sign_out * 0.015, 0.026),
    ]
    h_rings = []
    for i in range(24):
        a = (2.0 * math.pi * i) / 24
        cy, cz = math.cos(a), math.sin(a)
        h_rings.append([bm_rim.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in hub_profile])
    nh = len(hub_profile)
    for i in range(24):
        r0, r1 = h_rings[i], h_rings[(i + 1) % 24]
        for j in range(nh):
            jn = (j + 1) % nh
            bm_rim.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    x_hub = sign_out * (half_w * 0.42)
    x_tip = sign_out * (half_w * 0.86)
    for k in range(6):
        ang = (2.0 * math.pi * k) / 6.0
        for off in (-0.11, +0.11):
            p0 = Vector((x_hub, math.cos(ang + off * 1.4) * 0.054, math.sin(ang + off * 1.4) * 0.054))
            p1 = Vector((x_tip, math.cos(ang + off) * (rim_r - 0.012), math.sin(ang + off) * (rim_r - 0.012)))
            add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.018, w1=0.015, d0=0.018, d1=0.015, sign_out=sign_out)

    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w)

    bm_cap = bmesh.new()
    ret = bmesh.ops.create_cone(bm_cap, cap_ends=True, cap_tris=False, segments=16, radius1=0.032, radius2=0.028, depth=0.022)
    bmesh.ops.transform(
        bm_cap,
        matrix=Matrix.Translation((sign_out * (half_w * 0.52), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret["verts"],
    )
    finish_object(f"{prefix}_CAP", bm_cap, mats["badgeYellow"], parent, subsurf=0)


def build_steering_wheel(
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    loc: tuple[float, float, float],
    tilt_deg: float = -20.0,
    radius: float = 0.165,
    flat_bottom: bool = True,
) -> bpy.types.Object:
    steer_node = make_empty("STEER", parent, loc=loc)
    steer_node.rotation_euler = (math.radians(tilt_deg), 0.0, 0.0)
    bm_st = bmesh.new()
    rim_pts = []
    segs = 28
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        sx = math.cos(a) * radius
        sz = math.sin(a) * radius
        if flat_bottom and sz < -radius * 0.78:
            sz = -radius * 0.78
        rim_pts.append(Vector((sx, 0.0, sz)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm_st, rim_pts, radius_x=0.017, radius_z=0.017, segs=10, closed_caps=False)
    add_box(bm_st, (0.0, 0.010, 0.0), (radius * 0.58, 0.048, radius * 0.52), bevel=0.012)
    add_box(bm_st, (-radius * 0.58, 0.006, -0.008), (radius * 0.65, 0.020, 0.032), bevel=0.004)
    add_box(bm_st, (+radius * 0.58, 0.006, -0.008), (radius * 0.65, 0.020, 0.032), bevel=0.004)
    add_box(bm_st, (0.0, 0.006, -radius * 0.48), (0.038, 0.020, radius * 0.52), bevel=0.004)
    finish_object("steer_wheel_rim", bm_st, mats["interiorLeather"], steer_node, subsurf=0)
    return steer_node


# ===========================================================================
# VEHICLE 1: `exo-atom-tube` — Exo-Atom Spaceframe Racer
# 3.62m L × 1.82m W × 1.18m H | Wheelbase 2.38m | RWD | 610 kg
# ===========================================================================
def build_exo_atom_tube(subdiv: int = 2) -> None:
    clear_scene()
    mats = create_material_library(
        body_hex="#C91B26",
        body_metal=0.62,
        body_rough=0.18,
        body_coat=1.0,
        caliper_hex="#F2B807",
        accent_hex="#D91E28",
    )

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    front_y = +1.19
    rear_y = -1.19
    front_track_h = 0.78
    rear_track_h = 0.77
    front_r = 0.305
    rear_r = 0.320
    front_hw = 0.112
    rear_hw = 0.135

    # -----------------------------------------------------------------------
    # 1. Signature Naked Triangulated Tubular Steel Exoskeleton (`mat_bodyPaint`)
    # -----------------------------------------------------------------------
    bm_tube = bmesh.new()

    nodes: dict[str, Vector] = {
        "L0": Vector((0.20, +1.42, 0.21)),
        "L1": Vector((0.27, +1.00, 0.165)),
        "L2": Vector((0.46, +0.58, 0.155)),
        "L3": Vector((0.60, +0.08, 0.155)),
        "L4": Vector((0.58, -0.46, 0.165)),
        "L5": Vector((0.44, -0.96, 0.195)),
        "L6": Vector((0.36, -1.42, 0.240)),
        "U0": Vector((0.18, +1.38, 0.45)),
        "U1": Vector((0.28, +0.96, 0.54)),
        "U2": Vector((0.50, +0.52, 0.65)),
        "U3": Vector((0.63, +0.02, 0.69)),
        "U4": Vector((0.61, -0.48, 0.72)),
        "U5": Vector((0.47, -0.96, 0.72)),
        "U6": Vector((0.38, -1.40, 0.66)),
        "M2": Vector((0.56, +0.30, 0.41)),
        "M3": Vector((0.64, -0.22, 0.43)),
        "M4": Vector((0.52, -0.72, 0.45)),
        "R_BASE": Vector((0.54, -0.48, 0.72)),
        "R_MID": Vector((0.46, -0.50, 1.04)),
        "R_TOP": Vector((0.26, -0.52, 1.155)),
        "R_CTR": Vector((0.00, -0.52, 1.175)),
        "E_TOP": Vector((0.30, -1.16, 0.78)),
    }

    main_r = 0.025
    brace_r = 0.018

    add_swept_tube(bm_tube, [nodes["L0"], nodes["L1"], nodes["L2"], nodes["L3"], nodes["L4"], nodes["L5"], nodes["L6"]], main_r, main_r, segs=16)
    add_swept_tube(bm_tube, [nodes["U0"], nodes["U1"], nodes["U2"], nodes["U3"], nodes["U4"], nodes["U5"], nodes["U6"]], main_r, main_r, segs=16)
    add_swept_tube(
        bm_tube,
        [nodes["U4"], nodes["R_BASE"], nodes["R_MID"], nodes["R_TOP"], nodes["R_CTR"]],
        0.024,
        0.024,
        segs=16,
    )

    truss_pairs = [
        ("L0", "U0"), ("L1", "U1"), ("L2", "U2"), ("L4", "U4"), ("L5", "U5"), ("L6", "U6"),
        ("L0", "U1"), ("L1", "U2"),
        ("L2", "M2"), ("M2", "U2"), ("L3", "M2"), ("U3", "M2"),
        ("L3", "M3"), ("M3", "U3"), ("L4", "M3"), ("U4", "M3"), ("M2", "M3"),
        ("L4", "M4"), ("M4", "U4"), ("L5", "M4"), ("U5", "M4"), ("M3", "M4"),
        ("L5", "U6"), ("U5", "E_TOP"), ("U6", "E_TOP"), ("L5", "E_TOP"),
        ("R_MID", "E_TOP"), ("R_TOP", "U6"), ("R_BASE", "U5"),
    ]
    for a, b in truss_pairs:
        add_cylinder_between(bm_tube, nodes[a], nodes[b], brace_r, brace_r, segs=12)

    cross_nodes = ["L0", "U0", "L1", "U1", "L2", "U2", "L4", "U4", "L5", "L6", "U6", "E_TOP"]
    for key in cross_nodes:
        p = nodes[key]
        if p.x > 0.01:
            add_cylinder_between(bm_tube, Vector((0.0, p.y, p.z)), p, brace_r, brace_r, segs=12)

    nose_tip = Vector((0.0, +1.70, 0.28))
    add_cylinder_between(bm_tube, nodes["L0"], nose_tip, 0.017, 0.015, segs=10)
    add_cylinder_between(bm_tube, nodes["U0"], nose_tip, 0.017, 0.015, segs=10)

    # Welded spherical gusset collars at every tube junction (subdiv=2 for smooth anodized welds!)
    for key, p in nodes.items():
        rad = main_r * 1.08 if key[0] in ("L", "U", "R") else brace_r * 1.12
        add_joint_sphere(bm_tube, p, rad, subdiv=2)

    # Ribbed anodized crimson engine cam cover
    add_half_slab_x(bm_tube, 0.145, -1.12, -0.64, 0.60, 0.675, bevel=0.012)

    finish_object("exo_spaceframe_chassis", bm_tube, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)

    # -----------------------------------------------------------------------
    # 2A. Smooth Catmull-Clark Carbon Nosecone & Snorkel Scoop (`subsurf=2`)
    # -----------------------------------------------------------------------
    bm_nose = bmesh.new()
    nose_stations = [
        (+1.76, 0.09, 0.24, 0.28),
        (+1.62, 0.16, 0.21, 0.35),
        (+1.38, 0.22, 0.18, 0.46),
        (+1.08, 0.27, 0.16, 0.55),
        (+0.78, 0.38, 0.16, 0.62),
        (+0.48, 0.48, 0.16, 0.65),
    ]
    n_grid = []
    for (ny, hw, z_bot, z_top) in nose_stations:
        row = [
            bm_nose.verts.new(Vector((hw * 0.90, ny, z_bot))),
            bm_nose.verts.new(Vector((hw * 1.02, ny, lerp(z_bot, z_top, 0.45)))),
            bm_nose.verts.new(Vector((hw * 0.86, ny, lerp(z_bot, z_top, 0.84)))),
            bm_nose.verts.new(Vector((hw * 0.42, ny, z_top + 0.008))),
            bm_nose.verts.new(Vector((0.0, ny, z_top + 0.015))),
        ]
        n_grid.append(row)
    for r in range(len(n_grid) - 1):
        for c in range(len(n_grid[0]) - 1):
            bm_nose.faces.new((n_grid[r][c], n_grid[r + 1][c], n_grid[r + 1][c + 1], n_grid[r][c + 1]))
    tip_v = bm_nose.verts.new(Vector((0.0, +1.805, 0.255)))
    for c in range(len(n_grid[0]) - 1):
        bm_nose.faces.new((tip_v, n_grid[0][c], n_grid[0][c + 1]))

    # Overhead sculpted carbon intake snorkel behind rollbar
    add_swept_tube(
        bm_nose,
        [
            Vector((0.0, -0.44, 1.03)),
            Vector((0.0, -0.62, 1.00)),
            Vector((0.0, -0.84, 0.84)),
            Vector((0.0, -0.96, 0.72)),
        ],
        radius_x=0.105,
        radius_z=0.072,
        segs=12,
    )
    finish_object("exo_carbon_nosecone", bm_nose, mats["carbonTrim"], chassis, mirror_x=True, subsurf=2, weighted_normal=True, uv_scale=1.2)

    # -----------------------------------------------------------------------
    # 2B. Razor-Crisp Carbon Wings, Stanchions, Side Aero Pods & Diffuser (`subsurf=0` — ZERO shrinkage/floating!)
    # -----------------------------------------------------------------------
    bm_aero = bmesh.new()

    # Front Carbon Aero Wing + Swept Endplates + Nose Pylons
    fw_u = 10
    ft_f, fb_f, ft_b, fb_b = [], [], [], []
    for i in range(fw_u + 1):
        t = i / fw_u
        x = lerp(0.0, 0.82, t)
        yf = 1.79 - 0.16 * (t ** 1.6)
        yb = 1.54 - 0.10 * (t ** 1.6)
        zb = 0.125 + 0.025 * (t ** 1.4)
        zt = zb + 0.026
        ft_f.append(bm_aero.verts.new(Vector((x, yf, zt))))
        fb_f.append(bm_aero.verts.new(Vector((x, yf, zb))))
        ft_b.append(bm_aero.verts.new(Vector((x, yb, zt + 0.014))))
        fb_b.append(bm_aero.verts.new(Vector((x, yb, zb + 0.008))))
    for i in range(fw_u):
        bm_aero.faces.new((ft_b[i], ft_f[i], ft_f[i + 1], ft_b[i + 1]))
        bm_aero.faces.new((fb_f[i], fb_b[i], fb_b[i + 1], fb_f[i + 1]))
        bm_aero.faces.new((ft_f[i], fb_f[i], fb_f[i + 1], ft_f[i + 1]))
        bm_aero.faces.new((ft_b[i], ft_b[i + 1], fb_b[i + 1], fb_b[i]))
    add_extruded_poly_x(bm_aero, [(1.66, 0.135), (1.40, 0.135), (1.44, 0.30), (1.61, 0.255)], 0.815, 0.835, bevel=0.003)
    add_box(bm_aero, (0.14, 1.58, 0.20), (0.020, 0.15, 0.12), bevel=0.003)

    # Flat Carbon Floor Undertray & Side-Sill Aero Winglets
    add_box(bm_aero, (0.28, -0.02, 0.132), (0.56, 2.76, 0.024), bevel=0.004)
    add_box(bm_aero, (0.57, -0.10, 0.145), (0.16, 1.26, 0.020), bevel=0.004)

    # Angular Sculpted Carbon Side Radiator Aero Pods (sharp bevels, duct lip + bargeboard fin!)
    add_box(bm_aero, (0.64, -0.22, 0.35), (0.18, 0.78, 0.23), (0.0, 0.0, -0.05), bevel=0.016)
    add_box(bm_aero, (0.65, +0.16, 0.35), (0.19, 0.05, 0.24), (0.0, 0.0, -0.05), bevel=0.006)
    add_extruded_poly_x(bm_aero, [(0.26, 0.16), (0.12, 0.16), (0.14, 0.49), (0.23, 0.46)], 0.71, 0.73, bevel=0.003)

    # High-Downforce Cambered Carbon Rear GT Wing + Sharp Swept Endplates + Solid Anchored Stanchions!
    chord = [(0.145, 0.005), (0.075, 0.024), (-0.04, 0.017), (-0.155, -0.030), (-0.04, -0.014), (0.075, -0.010)]
    w_rings = []
    for i in range(11):
        t = i / 10.0
        wx = lerp(0.0, 0.88, t)
        wy = -1.62 - 0.035 * (t ** 1.5)
        wz = 1.05 + 0.018 * (t ** 1.3)
        w_rings.append([bm_aero.verts.new(Vector((wx, wy + dy, wz - dz))) for (dy, dz) in chord])
    for i in range(10):
        r0, r1 = w_rings[i], w_rings[i + 1]
        for j in range(len(chord)):
            jn = (j + 1) % len(chord)
            bm_aero.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_aero.faces.new(w_rings[-1])

    # Crisp Swept Rear Wing Endplates (ZERO blobbing!)
    add_extruded_poly_x(
        bm_aero,
        [(-1.46, 1.045), (-1.55, 1.16), (-1.80, 1.17), (-1.81, 0.94), (-1.58, 0.93)],
        0.878,
        0.896,
        bevel=0.003,
    )
    # Solid Twin Rear Wing Uprights firmly bolted from rear chassis rail (U6 @ Y=-1.40, Z=0.64) directly INTO wing underside (Z=1.06)!
    add_extruded_poly_x(
        bm_aero,
        [(-1.35, 0.62), (-1.49, 0.62), (-1.69, 1.065), (-1.54, 1.065)],
        0.350,
        0.382,
        bevel=0.004,
    )
    # Lower strut foot gusset clamping upright to rear subframe tube L6/U6
    add_box(bm_aero, (0.366, -1.41, 0.65), (0.055, 0.14, 0.06), bevel=0.006)

    # Razor-crisp Multi-Strake Rear Underbody Venturi Diffuser
    add_box(bm_aero, (0.28, -1.52, 0.21), (0.56, 0.44, 0.022), (-0.28, 0.0, 0.0), bevel=0.004)
    for fx in (0.12, 0.32, 0.50):
        add_extruded_poly_x(bm_aero, [(-1.30, 0.13), (-1.69, 0.16), (-1.73, 0.29), (-1.42, 0.26)], fx - 0.009, fx + 0.009, bevel=0.002)

    finish_object("exo_carbon_aero", bm_aero, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True, uv_scale=1.2)

    # -----------------------------------------------------------------------
    # 3. Exposed Double-Wishbone Pushrod Suspension, Mid-Engine Block, Intake Trumpets & Headers
    # -----------------------------------------------------------------------
    bm_mech = bmesh.new()
    bm_dark = bmesh.new()
    bm_spring = bmesh.new()

    # Front double-wishbone A-arms + pushrod + upright hub carrier
    f_hub_up = Vector((front_track_h - 0.13, front_y, front_r + 0.10))
    f_hub_lo = Vector((front_track_h - 0.13, front_y, front_r - 0.09))
    add_cylinder_between(bm_dark, Vector((0.24, front_y + 0.18, 0.42)), f_hub_up, 0.011, 0.011, segs=10)
    add_cylinder_between(bm_dark, Vector((0.26, front_y - 0.18, 0.42)), f_hub_up, 0.011, 0.011, segs=10)
    add_cylinder_between(bm_dark, Vector((0.24, front_y + 0.20, 0.20)), f_hub_lo, 0.013, 0.013, segs=10)
    add_cylinder_between(bm_dark, Vector((0.26, front_y - 0.20, 0.20)), f_hub_lo, 0.013, 0.013, segs=10)
    add_box(bm_dark, (front_track_h - 0.13, front_y, front_r), (0.06, 0.08, 0.21), bevel=0.01)
    add_cylinder_between(bm_mech, Vector((0.25, front_y - 0.06, 0.26)), Vector((front_track_h - 0.13, front_y - 0.05, front_r - 0.03)), 0.008, 0.008, segs=8)
    add_cylinder_between(bm_mech, f_hub_lo + Vector((-0.02, 0.0, 0.03)), Vector((0.25, front_y + 0.04, 0.51)), 0.010, 0.010, segs=10)
    add_cylinder_between(bm_mech, Vector((0.22, front_y + 0.04, 0.52)), Vector((0.06, front_y - 0.08, 0.50)), 0.015, 0.015, segs=10)
    for si in range(7):
        t = lerp(0.16, 0.84, si / 6.0)
        sp = Vector((0.22, front_y + 0.04, 0.52)).lerp(Vector((0.06, front_y - 0.08, 0.50)), t)
        add_box(bm_spring, (sp.x, sp.y, sp.z), (0.012, 0.048, 0.048), (0.0, 0.0, 0.45), bevel=0.003)

    # Rear double-wishbone A-arms + pushrod + coilover + half-shaft axle
    r_hub_up = Vector((rear_track_h - 0.14, rear_y, rear_r + 0.11))
    r_hub_lo = Vector((rear_track_h - 0.14, rear_y, rear_r - 0.10))
    add_cylinder_between(bm_dark, Vector((0.36, rear_y + 0.22, 0.48)), r_hub_up, 0.012, 0.012, segs=10)
    add_cylinder_between(bm_dark, Vector((0.34, rear_y - 0.20, 0.48)), r_hub_up, 0.012, 0.012, segs=10)
    add_cylinder_between(bm_dark, Vector((0.38, rear_y + 0.24, 0.22)), r_hub_lo, 0.014, 0.014, segs=10)
    add_cylinder_between(bm_dark, Vector((0.35, rear_y - 0.22, 0.24)), r_hub_lo, 0.014, 0.014, segs=10)
    add_box(bm_dark, (rear_track_h - 0.14, rear_y, rear_r), (0.07, 0.09, 0.23), bevel=0.01)
    add_cylinder_between(bm_mech, Vector((0.18, rear_y, 0.30)), Vector((rear_track_h - 0.12, rear_y, rear_r)), 0.018, 0.018, segs=10)
    add_cylinder_between(bm_mech, r_hub_lo + Vector((-0.02, 0.0, 0.04)), Vector((0.32, rear_y + 0.06, 0.74)), 0.012, 0.012, segs=10)
    for si in range(7):
        t = lerp(0.30, 0.80, si / 6.0)
        sp = (r_hub_lo + Vector((-0.02, 0.0, 0.04))).lerp(Vector((0.32, rear_y + 0.06, 0.74)), t)
        add_box(bm_spring, (sp.x, sp.y, sp.z), (0.050, 0.050, 0.014), (0.0, 0.55, 0.0), bevel=0.003)

    # Visible Mid-Mounted Track Engine Block + Cooling Ribs + Transaxle Gearbox + Radiator Cores
    add_box(bm_dark, (0.14, -0.88, 0.42), (0.28, 0.52, 0.38), bevel=0.02)
    add_box(bm_dark, (0.12, -1.24, 0.36), (0.24, 0.34, 0.26), bevel=0.02)
    for rib in range(5):
        add_box(bm_dark, (0.26, -0.88, 0.28 + rib * 0.06), (0.06, 0.46, 0.016))
    add_box(bm_dark, (0.64, +0.15, 0.35), (0.15, 0.04, 0.20), (0.0, 0.0, -0.05))

    # 4 Gleaming Velocity-Stack Intake Trumpets (2 mirrored pairs = 4 velocity stacks)
    for idx in range(4):
        ty = -0.68 - idx * 0.125
        add_cylinder_between(bm_mech, Vector((0.085, ty, 0.66)), Vector((0.115, ty, 0.79)), 0.020, 0.032, segs=16)

    # Swept Tubular Exhaust Headers -> Twin Rear Titanium Mufflers
    for idx in range(3):
        hy = -0.72 - idx * 0.13
        add_swept_tube(
            bm_mech,
            [
                Vector((0.15, hy, 0.56)),
                Vector((0.28, hy - 0.06, 0.52)),
                Vector((0.26, -1.16, 0.42)),
                Vector((0.22, -1.36, 0.40)),
            ],
            0.018,
            0.018,
            segs=10,
        )
    add_cylinder_between(bm_mech, Vector((0.22, -1.34, 0.40)), Vector((0.22, -1.72, 0.42)), 0.056, 0.052, segs=20)
    add_cylinder_between(bm_dark, Vector((0.22, -1.68, 0.42)), Vector((0.22, -1.73, 0.42)), 0.042, 0.042, segs=16)

    finish_object("exo_engine_exhaust_chrome", bm_mech, mats["chrome"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)
    finish_object("exo_suspension_engine_dark", bm_dark, mats["darkTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)
    finish_object("exo_coilover_springs", bm_spring, mats["interiorAccent"], chassis, mirror_x=True, subsurf=0)

    # -----------------------------------------------------------------------
    # 4. Smoked Curved Aero Windscreen Visor (`mat_glass`), Pod Headlights & Mounted LED Taillights
    # -----------------------------------------------------------------------
    bm_gl = bmesh.new()
    vu, vv = 12, 6
    g_grid = []
    for iu in range(vu + 1):
        u = iu / vu
        ang = u * math.pi * 0.46
        gx = math.sin(ang) * 0.50
        gy_base = 0.62 - (1.0 - math.cos(ang)) * 0.24
        row = []
        for iv in range(vv + 1):
            v = iv / vv
            gy = gy_base - v * 0.18
            gz = 0.64 + v * 0.19 - (u ** 2) * 0.035
            row.append(bm_gl.verts.new(Vector((gx, gy, gz))))
        g_grid.append(row)
    for iu in range(vu):
        for iv in range(vv):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("exo_aero_visor_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=2, weighted_normal=True)

    # Pod-mounted LED headlights on side stalks beside nosecone
    bm_hl = bmesh.new()
    bm_hl_pod = bmesh.new()
    add_cylinder_between(bm_hl_pod, Vector((0.21, +1.36, 0.44)), Vector((0.40, +1.44, 0.46)), 0.012, 0.012, segs=10)
    add_cylinder_between(bm_hl_pod, Vector((0.40, +1.38, 0.46)), Vector((0.40, +1.50, 0.46)), 0.056, 0.052, segs=20)
    add_cylinder_between(bm_hl, Vector((0.40, +1.49, 0.46)), Vector((0.40, +1.515, 0.46)), 0.044, 0.040, segs=20)
    finish_object("exo_headlight_pods", bm_hl_pod, mats["darkTrim"], chassis, mirror_x=True, subsurf=0)
    finish_object("exo_headlights", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    # Rear crimson LED taillight bars firmly seated on rear frame bar + rear wing upright trailing edge (ZERO floating!)
    bm_tl = bmesh.new()
    add_box(bm_tl, (0.28, -1.425, 0.66), (0.22, 0.025, 0.028), bevel=0.005)
    add_box(bm_tl, (0.366, -1.615, 0.85), (0.026, 0.028, 0.16), (-0.42, 0.0, 0.0), bevel=0.004)
    finish_object("exo_taillights", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # -----------------------------------------------------------------------
    # 5. Twin Open Bucket Seats, Exposed Steering Column & `STEER` Wheel
    # -----------------------------------------------------------------------
    bm_int = bmesh.new()
    add_box(bm_int, (0.27, +0.02, 0.25), (0.38, 0.46, 0.08), (-0.14, 0.0, 0.0), bevel=0.022, bevel_segs=3)
    add_box(bm_int, (0.27, -0.24, 0.56), (0.36, 0.09, 0.56), (-0.32, 0.0, 0.0), bevel=0.024, bevel_segs=3)
    add_box(bm_int, (0.44, -0.14, 0.48), (0.065, 0.22, 0.42), (-0.32, 0.12, 0.0), bevel=0.015, bevel_segs=2)
    add_box(bm_int, (0.10, -0.14, 0.48), (0.065, 0.22, 0.42), (-0.32, -0.12, 0.0), bevel=0.015, bevel_segs=2)
    add_box(bm_int, (0.27, -0.34, 0.86), (0.22, 0.08, 0.16), (-0.20, 0.0, 0.0), bevel=0.020, bevel_segs=2)
    add_box(bm_int, (0.04, +0.10, 0.30), (0.08, 0.96, 0.18), bevel=0.015)
    add_box(bm_int, (0.24, +0.52, 0.65), (0.46, 0.16, 0.10), (0.14, 0.0, 0.0), bevel=0.018)
    finish_object("exo_cockpit_seats", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_col = bmesh.new()
    add_cylinder_between(bm_col, Vector((-0.27, +1.05, 0.38)), Vector((-0.27, +0.34, 0.67)), 0.018, 0.018, segs=12)
    add_cylinder_between(bm_col, Vector((0.0, +0.18, 0.38)), Vector((0.0, +0.20, 0.56)), 0.009, 0.009, segs=10)
    add_joint_sphere(bm_col, Vector((0.0, +0.20, 0.57)), 0.022, subdiv=2)
    finish_object("exo_steering_column", bm_col, mats["chrome"], chassis, mirror_x=False, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.24, +0.25, 0.165), (0.46, 1.05, 0.028))
    finish_object("exo_cockpit_floor", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.27, +0.33, 0.675), tilt_deg=-22.0, radius=0.155, flat_bottom=True)

    # -----------------------------------------------------------------------
    # 6. Four Open-Wheel Motorsport Track Wheel Assemblies
    # -----------------------------------------------------------------------
    corners = [
        ("FL", True, True, -front_track_h, front_y, front_r, front_hw, 0.215, 0.165),
        ("FR", True, False, +front_track_h, front_y, front_r, front_hw, 0.215, 0.165),
        ("RL", False, True, -rear_track_h, rear_y, rear_r, rear_hw, 0.225, 0.160),
        ("RR", False, False, +rear_track_h, rear_y, rear_r, rear_hw, 0.225, 0.160),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", car_root, loc=(hx, hy, tire_r))
        build_smooth_tire(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r)
        build_track_twinspoke_rim(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        cal_empty = make_empty(f"CALIPER_{cid}", car_root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", cal_empty, mats, rotor_r, is_front, is_left)


# ===========================================================================
# VEHICLE 2: `titan-6x6-expedition` — Titan-6x6 Heavy Expedition Rig
# 5.65m L × 2.28m W × 2.52m H | Wheelbase 3.45m (front-to-mid-rear center) | AWD | 4400 kg
# ===========================================================================
def build_titan_6x6_expedition(subdiv: int = 1) -> None:
    clear_scene()
    mats = create_material_library(
        body_hex="#B68A36",
        body_metal=0.20,
        body_rough=0.48,
        body_coat=0.14,
        caliper_hex="#C8281C",
        accent_hex="#B83B1A",
    )

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    front_y = +1.82
    mid_rear_y = -1.07
    back_rear_y = -2.19
    track_h = 0.94
    tire_r = 0.50
    tire_hw = 0.175
    rim_r = 0.275
    rotor_r = 0.215

    # -----------------------------------------------------------------------
    # 1. Sculpted Muscular Expedition Hood & Crew Cab (`mat_bodyPaint`)
    # -----------------------------------------------------------------------
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    # A. Beveled muscular expedition hood & front fenders (Y in [+1.00, +2.58])
    hood_y = [+1.02, +1.35, +1.82, +2.24, +2.50, +2.58]
    h_grid = []
    for y in hood_y:
        t_front = smoothstep(2.20, 2.58, y)
        hw_top = lerp(0.92, 0.85, t_front)
        hw_bot = lerp(0.95, 0.88, t_front)
        z_bot = 1.12 if abs(y - front_y) < 0.54 else 0.95
        z_sh = lerp(1.66, 1.56, t_front)
        z_ctr = z_sh + 0.055 * (1.0 - 0.35 * t_front)
        row = [
            bm_body.verts.new(Vector((hw_bot * 0.96, y, z_bot))),
            bm_body.verts.new(Vector((hw_bot, y, lerp(z_bot, z_sh, 0.55)))),
            bm_body.verts.new(Vector((hw_top, y, z_sh))),
            bm_body.verts.new(Vector((hw_top * 0.62, y, z_sh + 0.015))),
            bm_body.verts.new(Vector((hw_top * 0.42, y, z_ctr))),
            bm_body.verts.new(Vector((0.0, y, z_ctr + 0.008))),
        ]
        h_grid.append(row)
    for r in range(len(h_grid) - 1):
        for c in range(len(h_grid[0]) - 1):
            bm_body.faces.new((h_grid[r][c], h_grid[r + 1][c], h_grid[r + 1][c + 1], h_grid[r][c + 1]))
    front_r = h_grid[-1]
    nose_face = [bm_body.verts.new(Vector((v.co.x * 0.96 if i < 5 else 0.0, +2.60, max(0.96, v.co.z - 0.04)))) for i, v in enumerate(front_r)]
    for c in range(len(front_r) - 1):
        bm_body.faces.new((front_r[c], nose_face[c], nose_face[c + 1], front_r[c + 1]))

    # B. Seamless Full-Width Expedition 4-Door Crew Cab (using `add_half_slab_x` — ZERO center seam!)
    add_half_slab_x(bm_body, 0.96, -0.37, +1.07, 0.92, 1.66, bevel=0.022)
    add_half_slab_x(bm_body, 0.92, -0.39, +1.00, 2.26, 2.36, bevel=0.026)
    # Overhanging expedition sun visor brow
    add_half_slab_x(bm_body, 0.90, +0.96, +1.18, 2.26, 2.31, bevel=0.012)
    # Exact vertex-matched A, B, C pillars (zero gap, zero overhang!)
    add_prism_pillar(bm_body, Vector((0.89, +0.98, 1.64)), Vector((0.87, +0.90, 2.29)), 0.046, 0.055, bevel=0.010)
    add_prism_pillar(bm_body, Vector((0.91, +0.26, 1.64)), Vector((0.88, +0.26, 2.29)), 0.042, 0.060, bevel=0.010)
    add_prism_pillar(bm_body, Vector((0.90, -0.30, 1.64)), Vector((0.87, -0.30, 2.29)), 0.050, 0.080, bevel=0.012)
    # Seamless rear cab bulkhead + painted bed side rails + seamless full-width tailgate!
    add_half_slab_x(bm_body, 0.90, -0.38, -0.30, 1.48, 1.88, bevel=0.010)
    add_box(bm_body, (0.98, -1.56, 1.56), (0.09, 2.34, 0.18), bevel=0.016)
    add_half_slab_x(bm_body, 1.00, -2.76, -2.68, 1.27, 1.61, bevel=0.015)

    for e in bm_body.edges:
        if e.calc_face_angle(0.0) > math.radians(38):
            e[crease] = 0.84

    finish_object("titan_cab_body", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, weighted_normal=True)

    # -----------------------------------------------------------------------
    # 2. Dark Charcoal Heavy Utility Flatbed, Wide 6x6 Fender Flares & Equipment Boxes
    # -----------------------------------------------------------------------
    bm_bed = bmesh.new()

    add_half_slab_x(bm_bed, 1.02, -2.74, -0.38, 1.12, 1.24, bevel=0.012)
    add_box(bm_bed, (0.96, -1.56, 1.38), (0.12, 2.36, 0.32), bevel=0.014)
    add_half_slab_x(bm_bed, 1.00, -0.46, -0.38, 1.20, 1.68, bevel=0.010)
    for rx in (0.16, 0.38, 0.60, 0.80):
        add_box(bm_bed, (rx, -1.56, 1.25), (0.04, 2.26, 0.025))

    # Wide chamfered bolted armored wheel-arch flares (beveled so no raw flat glare!)
    add_extruded_poly_x(
        bm_bed,
        [(+2.42, 1.08), (+2.24, 1.46), (+1.40, 1.46), (+1.22, 1.08), (+1.32, 1.04), (+1.46, 1.34), (+2.18, 1.34), (+2.32, 1.04)],
        0.92,
        1.135,
        bevel=0.014,
    )
    add_extruded_poly_x(
        bm_bed,
        [(-0.46, 1.02), (-0.64, 1.36), (-2.62, 1.36), (-2.76, 1.06), (-2.66, 1.02), (-2.54, 1.26), (-0.72, 1.26), (-0.56, 0.98)],
        0.94,
        1.138,
        bevel=0.014,
    )

    # Under-bed armored tool lockers + side rock-slider step running boards + roof rack
    add_box(bm_bed, (0.88, +0.28, 0.84), (0.24, 1.48, 0.14), bevel=0.015)
    add_box(bm_bed, (0.86, -0.44, 0.90), (0.28, 0.56, 0.34), bevel=0.016)
    add_box(bm_bed, (0.78, +0.22, 2.43), (0.06, 1.28, 0.08), bevel=0.01)
    add_half_slab_x(bm_bed, 0.80, +0.81, +0.87, 2.39, 2.47, bevel=0.008)
    add_half_slab_x(bm_bed, 0.80, -0.43, -0.37, 2.39, 2.47, bevel=0.008)
    for ry in (-0.20, +0.08, +0.36, +0.64):
        add_box(bm_bed, (0.40, ry, 2.41), (0.78, 0.04, 0.03))
    # Expedition pelicases / fuel crates strapped in flatbed
    add_box(bm_bed, (0.54, -2.02, 1.46), (0.62, 0.82, 0.42), bevel=0.025)
    add_box(bm_bed, (0.20, -2.02, 1.68), (0.26, 0.72, 0.08), bevel=0.01)

    finish_object("titan_utility_bed_flares", bm_bed, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)

    # -----------------------------------------------------------------------
    # 3. Heavy Welded Steel Bullbar, Wheel-Well Liners, External Rollbar & Portal Axles
    # -----------------------------------------------------------------------
    bm_steel = bmesh.new()

    # Solid inner wheel-well mudguards behind front & rear arches (eliminates ANY see-through gap!)
    add_box(bm_steel, (0.66, front_y, 1.18), (0.48, 1.22, 0.36))
    add_box(bm_steel, (0.68, -1.62, 1.10), (0.46, 2.28, 0.24))

    # Heavy angular front steel bullbar / bumper
    add_half_slab_x(bm_steel, 0.96, +2.56, +2.80, 0.86, 1.14, bevel=0.020)
    add_box(bm_steel, (0.82, +2.58, 1.00), (0.34, 0.20, 0.24), (0.0, 0.0, -0.35), bevel=0.016)
    add_cylinder_between(bm_steel, Vector((0.0, +2.74, 1.02)), Vector((0.24, +2.74, 1.02)), 0.075, 0.075, segs=14)
    add_box(bm_steel, (0.36, +2.38, 0.76), (0.72, 0.72, 0.05), (-0.48, 0.0, 0.0), bevel=0.008)
    add_swept_tube(
        bm_steel,
        [Vector((0.28, +2.72, 1.12)), Vector((0.28, +2.79, 1.48)), Vector((0.00, +2.79, 1.50))],
        0.028,
        0.028,
        segs=10,
    )
    add_swept_tube(
        bm_steel,
        [Vector((0.28, +2.77, 1.44)), Vector((0.86, +2.68, 1.42)), Vector((0.92, +2.52, 1.12))],
        0.024,
        0.024,
        segs=10,
    )

    # Recessed slatted front radiator grille
    add_box(bm_steel, (0.42, +2.57, 1.34), (0.84, 0.06, 0.34))
    for gz in (1.24, 1.31, 1.38, 1.45):
        add_box(bm_steel, (0.36, +2.60, gz), (0.72, 0.04, 0.025))

    # Heavy rear steel bumper
    add_half_slab_x(bm_steel, 1.00, -2.84, -2.68, 0.92, 1.16, bevel=0.016)

    # External tubular expedition rollbar behind cab + A-pillar external cage bars
    add_swept_tube(
        bm_steel,
        [Vector((0.90, -0.44, 1.56)), Vector((0.86, -0.46, 2.34)), Vector((0.58, -0.46, 2.40)), Vector((0.00, -0.46, 2.40))],
        0.032,
        0.032,
        segs=12,
    )
    add_cylinder_between(bm_steel, Vector((0.84, -0.46, 2.28)), Vector((0.88, -1.68, 1.56)), 0.028, 0.028, segs=10)
    add_swept_tube(
        bm_steel,
        [Vector((0.96, +1.08, 1.62)), Vector((0.95, +0.96, 2.36)), Vector((0.84, +0.84, 2.43))],
        0.022,
        0.022,
        segs=10,
    )
    # Wing mirror brackets & heads + door handles
    add_cylinder_between(bm_steel, Vector((0.94, +0.92, 1.88)), Vector((1.09, +0.92, 1.88)), 0.012, 0.012, segs=8)
    add_cylinder_between(bm_steel, Vector((0.94, +0.92, 1.66)), Vector((1.09, +0.92, 1.66)), 0.012, 0.012, segs=8)
    add_box(bm_steel, (1.10, +0.90, 1.78), (0.06, 0.12, 0.26), bevel=0.012)
    add_box(bm_steel, (0.97, +0.40, 1.48), (0.03, 0.16, 0.045), bevel=0.006)
    add_box(bm_steel, (0.97, -0.18, 1.48), (0.03, 0.16, 0.045), bevel=0.006)

    # Heavy Ladder Chassis Frame Rails + 3 Portal Axles + Differential Pumpkins + Coil Springs
    add_box(bm_steel, (0.42, -0.10, 0.90), (0.11, 5.10, 0.18), bevel=0.01)
    for ay in (front_y, mid_rear_y, back_rear_y):
        add_cylinder_between(bm_steel, Vector((0.0, ay, 0.56)), Vector((track_h - 0.16, ay, 0.56)), 0.055, 0.055, segs=12)
        add_joint_sphere(bm_steel, Vector((0.12, ay, 0.56)), 0.13, subdiv=2)
        add_box(bm_steel, (track_h - 0.17, ay, 0.52), (0.11, 0.16, 0.22), bevel=0.015)
        add_cylinder_between(bm_steel, Vector((0.62, ay, 0.58)), Vector((0.54, ay, 0.94)), 0.042, 0.042, segs=10)

    finish_object("titan_bullbar_rollbar_chassis", bm_steel, mats["darkTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)

    # Right-side A-pillar expedition snorkel intake
    bm_snk = bmesh.new()
    add_swept_tube(
        bm_snk,
        [Vector((0.97, +1.34, 1.56)), Vector((0.99, +1.06, 1.62)), Vector((0.99, +0.98, 2.34)), Vector((0.98, +1.04, 2.46))],
        0.042,
        0.048,
        segs=12,
    )
    add_box(bm_snk, (0.98, +1.06, 2.46), (0.11, 0.14, 0.12), bevel=0.015)
    finish_object("titan_snorkel", bm_snk, mats["darkTrim"], chassis, mirror_x=False, subsurf=0)

    # Strapped Fuel Jerrycans & Front Recovery Tow Hooks
    bm_acc = bmesh.new()
    for jx in (0.64, 0.78):
        add_box(bm_acc, (jx, -1.28, 1.46), (0.12, 0.34, 0.44), bevel=0.016)
    add_box(bm_acc, (0.44, +2.815, 0.98), (0.06, 0.08, 0.10), bevel=0.012)
    finish_object("titan_jerrycans_shackles", bm_acc, mats["interiorAccent"], chassis, mirror_x=True, subsurf=0)

    # Twin vertical chrome exhaust stacks behind cab
    bm_ch = bmesh.new()
    add_swept_tube(
        bm_ch,
        [Vector((0.86, -0.36, 0.96)), Vector((0.93, -0.38, 1.24)), Vector((0.93, -0.38, 2.38)), Vector((0.96, -0.44, 2.48))],
        0.036,
        0.036,
        segs=14,
    )
    finish_object("titan_chrome_stacks", bm_ch, mats["chrome"], chassis, mirror_x=True, subsurf=0)

    # Angled Full-Size Spare Off-Road Tire & Rim Mounted in Flatbed Cradle
    spare_empty = make_empty("titan_spare_wheel_mount", chassis, loc=(0.0, -0.96, 1.66))
    spare_empty.rotation_euler = (math.radians(32.0), math.radians(90.0), 0.0)
    build_offroad_lugged_tire("titan_spare_tire", spare_empty, mats["tire"], 0.46, 0.155, 0.255, lug_count=22)
    build_beadlock_offroad_rim("titan_spare", spare_empty, mats, 0.255, 0.155, is_left=False, spoke_count=6)

    # -----------------------------------------------------------------------
    # 4. Laminated Glass, LED Headlights, Roof Floodlight Bar & Taillights
    # -----------------------------------------------------------------------
    bm_gl = bmesh.new()
    add_box(bm_gl, (0.44, +0.94, 1.98), (0.88, 0.025, 0.58), (-0.12, 0.0, 0.0))
    add_box(bm_gl, (0.90, +0.60, 1.97), (0.022, 0.58, 0.54))
    add_box(bm_gl, (0.90, -0.02, 1.97), (0.022, 0.50, 0.54))
    add_box(bm_gl, (0.44, -0.34, 2.02), (0.84, 0.022, 0.36))
    finish_object("titan_cab_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0)

    bm_hl = bmesh.new()
    add_cylinder_between(bm_hl, Vector((0.68, +2.56, 1.36)), Vector((0.68, +2.61, 1.36)), 0.095, 0.090, segs=18)
    add_half_slab_x(bm_hl, 0.74, +0.86, +0.92, 2.445, 2.52, bevel=0.010)
    finish_object("titan_headlights_lightbar", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    add_box(bm_tl, (0.84, -2.78, 1.24), (0.14, 0.04, 0.28), bevel=0.008)
    add_box(bm_tl, (0.45, -2.78, 1.06), (0.22, 0.03, 0.055), bevel=0.006)
    finish_object("titan_taillights", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # -----------------------------------------------------------------------
    # 5. Heavy Truck Interior & `STEER` Wheel
    # -----------------------------------------------------------------------
    bm_int = bmesh.new()
    add_box(bm_int, (0.44, +0.82, 1.62), (0.86, 0.34, 0.26), bevel=0.025)
    add_box(bm_int, (0.42, +0.44, 1.36), (0.44, 0.46, 0.14), bevel=0.025)
    add_box(bm_int, (0.42, +0.20, 1.72), (0.42, 0.14, 0.62), (-0.15, 0.0, 0.0), bevel=0.028)
    add_box(bm_int, (0.42, +0.16, 2.08), (0.24, 0.10, 0.16), bevel=0.02)
    add_box(bm_int, (0.42, -0.06, 1.38), (0.80, 0.44, 0.14), bevel=0.02)
    add_box(bm_int, (0.42, -0.24, 1.74), (0.80, 0.12, 0.56), (-0.10, 0.0, 0.0), bevel=0.02)
    finish_object("titan_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.44, +0.34, 1.12), (0.86, 1.32, 0.06))
    finish_object("titan_floor_carpet", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.44, +0.62, 1.74), tilt_deg=-26.0, radius=0.195, flat_bottom=False)

    # -----------------------------------------------------------------------
    # 6. Six Massive Off-Road Wheels (4 StandardCarRig Corners + 2 Synced Tandem Rear Wheels)
    # -----------------------------------------------------------------------
    primary_corners = [
        ("FL", True, True, -track_h, front_y),
        ("FR", True, False, +track_h, front_y),
        ("RL", False, True, -track_h, mid_rear_y),
        ("RR", False, False, +track_h, mid_rear_y),
    ]
    for (cid, is_front, is_left, hx, hy) in primary_corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", car_root, loc=(hx, hy, tire_r))
        build_offroad_lugged_tire(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r, lug_count=24)
        build_beadlock_offroad_rim(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left, spoke_count=6)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        cal_empty = make_empty(f"CALIPER_{cid}", car_root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", cal_empty, mats, rotor_r, is_front, is_left)

    tandem_corners = [
        ("TANDEM_RL", True, -track_h, back_rear_y),
        ("TANDEM_RR", False, +track_h, back_rear_y),
    ]
    for (tid, is_left, hx, hy) in tandem_corners:
        tw = make_empty(tid, chassis, loc=(hx, hy, tire_r))
        build_offroad_lugged_tire(f"{tid}_TIRE", tw, mats["tire"], tire_r, tire_hw, rim_r, lug_count=24)
        build_beadlock_offroad_rim(tid, tw, mats, rim_r, tire_hw, is_left, spoke_count=6)
        build_brake_rotor(f"{tid}_ROTOR", tw, mats["brakeRotor"], rotor_r, is_left)
        tc = make_empty(f"TANDEM_CAL_{tid}", chassis, loc=(hx, hy, tire_r))
        build_caliper(f"TANDEM_CAL_{tid}", tc, mats, rotor_r, False, is_left)


# ===========================================================================
# VEHICLE 3: `wasteland-technical` — Outpost-7 Armored Tactical Pickup
# 5.05m L × 2.08m W × 1.88m H | Wheelbase 3.08m | AWD | 2550 kg
# ===========================================================================
def build_wasteland_technical(subdiv: int = 2) -> None:
    clear_scene()
    mats = create_material_library(
        body_hex="#545E4C",
        body_metal=0.18,
        body_rough=0.52,
        body_coat=0.12,
        caliper_hex="#C93320",
        accent_hex="#9E2A1C",
    )

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    front_y = +1.56
    rear_y = -1.52
    track_h = 0.86
    tire_r = 0.43
    tire_hw = 0.155
    rim_r = 0.235
    rotor_r = 0.185

    # -----------------------------------------------------------------------
    # 1. Sculpted 4-Door Crew-Cab Tactical Pickup Body (`mat_bodyPaint`, SubD L2!)
    # -----------------------------------------------------------------------
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.44, -2.26, -2.02,
        -1.92, -1.78, -1.52, -1.26, -1.12,
        -0.78, -0.35, +0.15, +0.65, +0.96,
        +1.16, +1.32, +1.56, +1.80, +1.96,
        +2.18, +2.36, +2.42,
    ]
    b_grid = []
    for y in y_stations:
        nose_t = smoothstep(2.05, 2.42, y)
        hw = lerp(0.93, 0.86, nose_t)
        in_f = abs(y - front_y) < 0.46
        in_r = abs(y - rear_y) < 0.46
        if in_f:
            dy = abs(y - front_y)
            z_sill = max(0.56, tire_r + math.sqrt(max(0.0, 0.49 * 0.49 - dy * dy)))
        elif in_r:
            dy = abs(y - rear_y)
            z_sill = max(0.56, tire_r + math.sqrt(max(0.0, 0.49 * 0.49 - dy * dy)))
        else:
            z_sill = 0.56 + 0.14 * smoothstep(-2.05, -2.44, y) + 0.14 * smoothstep(2.10, 2.42, y)

        z_belt = lerp(1.24, 1.14, nose_t)
        z_hood = z_belt + 0.055 * smoothstep(0.96, 1.35, y) * (1.0 - 0.35 * nose_t)

        if y >= 0.96:
            p_top_in = (hw * 0.44, y, z_hood + 0.025)
            p_ctr = (0.0, y, z_hood + 0.032)
        elif y >= -0.78:
            p_top_in = (hw * 0.82, y, z_belt - 0.02)
            p_ctr = (0.0, y, 0.62)
        else:
            p_top_in = (hw * 0.80, y, z_belt + 0.01)
            p_ctr = (0.0, y, 0.86)

        row = [
            bm_body.verts.new(Vector((hw * 0.90, y, z_sill))),
            bm_body.verts.new(Vector((hw * 1.01, y, lerp(z_sill, z_belt, 0.36)))),
            bm_body.verts.new(Vector((hw * 1.00, y, lerp(z_sill, z_belt, 0.78)))),
            bm_body.verts.new(Vector((hw * 0.95, y, z_belt))),
            bm_body.verts.new(Vector(p_top_in)),
            bm_body.verts.new(Vector(p_ctr)),
        ]
        b_grid.append(row)

    for r in range(len(b_grid) - 1):
        for c in range(len(b_grid[0]) - 1):
            bm_body.faces.new((b_grid[r][c], b_grid[r + 1][c], b_grid[r + 1][c + 1], b_grid[r][c + 1]))

    last_r = b_grid[-1]
    nose_c = [bm_body.verts.new(Vector((v.co.x * 0.95 if i < 5 else 0.0, +2.44, max(0.70, v.co.z - 0.03)))) for i, v in enumerate(last_r)]
    for c in range(len(last_r) - 1):
        bm_body.faces.new((last_r[c], nose_c[c], nose_c[c + 1], last_r[c + 1]))

    # Seamless full-width drop tailgate & cab rear bulkhead (ZERO vertical center seam!)
    add_half_slab_x(bm_body, 0.88, -2.46, -2.37, 0.83, 1.25, bevel=0.015)
    add_half_slab_x(bm_body, 0.88, -0.82, -0.73, 0.83, 1.25, bevel=0.012)

    # 4-Door Crew Cab Upper Greenhouse (seamless full-width roof + exact vertex-matched pillars — ZERO protruding corners!)
    add_half_slab_x(bm_body, 0.82, -0.72, +0.72, 1.66, 1.74, bevel=0.022)
    add_prism_pillar(bm_body, Vector((0.88, +0.92, 1.23)), Vector((0.77, +0.66, 1.69)), 0.042, 0.048, bevel=0.010)
    add_prism_pillar(bm_body, Vector((0.89, +0.08, 1.23)), Vector((0.78, +0.08, 1.69)), 0.038, 0.055, bevel=0.010)
    add_prism_pillar(bm_body, Vector((0.88, -0.72, 1.23)), Vector((0.77, -0.66, 1.69)), 0.046, 0.075, bevel=0.012)

    # Muscular hood power-bulge louver cowl (seamless across centerline!)
    add_half_slab_x(bm_body, 0.42, +1.12, +1.96, 1.24, 1.32, bevel=0.018)

    for e in bm_body.edges:
        if e.calc_face_angle(0.0) > math.radians(36):
            e[crease] = 0.82

    finish_object("wasteland_pickup_body", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, weighted_normal=True)

    # -----------------------------------------------------------------------
    # 2. Bolted External Ballistic Armor Plates, Armored Fender Flares & Open Bed Cargo
    # -----------------------------------------------------------------------
    bm_arm = bmesh.new()

    for ay in (front_y, rear_y):
        add_extruded_poly_x(
            bm_arm,
            [
                (ay + 0.50, 0.62), (ay + 0.34, 0.99), (ay - 0.34, 0.99), (ay - 0.50, 0.62),
                (ay - 0.42, 0.59), (ay - 0.28, 0.91), (ay + 0.28, 0.91), (ay + 0.42, 0.59),
            ],
            0.91,
            1.038,
            bevel=0.010,
        )

    add_box(bm_arm, (0.955, +0.10, 0.78), (0.045, 1.88, 0.30), bevel=0.008)
    add_box(bm_arm, (0.955, -2.18, 0.96), (0.045, 0.44, 0.36), bevel=0.008)
    add_box(bm_arm, (0.94, +0.08, 0.54), (0.14, 1.86, 0.075), bevel=0.012)
    add_box(bm_arm, (0.40, -1.60, 0.86), (0.80, 1.56, 0.06))
    add_box(bm_arm, (0.76, -1.60, 1.06), (0.06, 1.56, 0.36))
    # Ribbed tactical ammo & supply crates in open bed
    add_box(bm_arm, (0.38, -1.32, 1.08), (0.58, 0.68, 0.38), bevel=0.018)
    add_box(bm_arm, (0.46, -2.02, 1.02), (0.42, 0.52, 0.28), bevel=0.014)
    add_box(bm_arm, (0.28, -0.22, 1.80), (0.46, 0.54, 0.12), bevel=0.014)

    finish_object("wasteland_armor_plates_bed", bm_arm, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)

    # -----------------------------------------------------------------------
    # 3. Welded Front Ram-Bar, Armored Window Slat Guards, Wheel-Well Liners & Rollbar
    # -----------------------------------------------------------------------
    bm_steel = bmesh.new()

    # Solid inner wheel-well liners behind front & rear arches
    add_box(bm_steel, (0.62, front_y, 0.84), (0.44, 1.02, 0.32))
    add_box(bm_steel, (0.62, rear_y, 0.84), (0.44, 1.02, 0.32))

    # Heavy angular front ram-bar / tactical push bumper
    add_half_slab_x(bm_steel, 0.92, +2.35, +2.53, 0.65, 0.87, bevel=0.014)
    add_box(bm_steel, (0.82, +2.34, 0.78), (0.26, 0.16, 0.18), (0.0, 0.0, -0.32), bevel=0.012)
    add_box(bm_steel, (0.34, +2.49, 0.96), (0.06, 0.09, 0.34), (0.14, 0.0, 0.0), bevel=0.008)
    add_swept_tube(
        bm_steel,
        [Vector((0.0, +2.51, 1.10)), Vector((0.36, +2.50, 1.10)), Vector((0.84, +2.38, 1.06)), Vector((0.90, +2.28, 0.84))],
        0.024,
        0.024,
        segs=10,
    )
    add_swept_tube(
        bm_steel,
        [Vector((0.0, +2.50, 0.92)), Vector((0.36, +2.49, 0.92)), Vector((0.86, +2.37, 0.92))],
        0.020,
        0.020,
        segs=10,
    )
    add_box(bm_steel, (0.34, +2.22, 0.56), (0.68, 0.54, 0.045), (-0.48, 0.0, 0.0), bevel=0.006)
    add_box(bm_steel, (0.40, +2.41, 1.00), (0.80, 0.05, 0.26))
    for gz in (0.92, 0.98, 1.04, 1.10):
        add_box(bm_steel, (0.34, +2.435, gz), (0.68, 0.03, 0.022))

    # Seamless heavy rear tactical step bumper
    add_half_slab_x(bm_steel, 0.96, -2.54, -2.40, 0.63, 0.81, bevel=0.014)

    # Armored steel slat window guards (flush with tilted cabin profile!)
    add_half_slab_x(bm_steel, 0.78, +0.68, +0.86, 1.62, 1.67, bevel=0.006)
    for sz in (1.35, 1.43, 1.51, 1.59):
        sx = lerp(0.88, 0.80, (sz - 1.24) / 0.45)
        add_box(bm_steel, (sx, -0.28, sz), (0.022, 0.56, 0.020), (0.0, 0.22, 0.0))
    for sy in (-0.54, -0.28, -0.02):
        add_prism_pillar(bm_steel, Vector((0.88, sy, 1.28)), Vector((0.80, sy, 1.64)), 0.013, 0.013, bevel=0.0)
    for rz in (1.38, 1.47, 1.56):
        add_box(bm_steel, (0.38, -0.74, rz), (0.76, 0.022, 0.022))

    # Tubular Expedition Roof Rack + Floodlight Housings
    add_swept_tube(
        bm_steel,
        [Vector((0.68, +0.64, 1.79)), Vector((0.68, -0.62, 1.79)), Vector((0.0, -0.62, 1.79))],
        0.020,
        0.020,
        segs=10,
    )
    add_cylinder_between(bm_steel, Vector((0.0, +0.64, 1.79)), Vector((0.68, +0.64, 1.79)), 0.020, 0.020, segs=10)
    for ry in (-0.50, +0.04, +0.54):
        add_cylinder_between(bm_steel, Vector((0.68, ry, 1.73)), Vector((0.68, ry, 1.79)), 0.016, 0.016, segs=8)
    add_cylinder_between(bm_steel, Vector((0.36, +0.62, 1.81)), Vector((0.36, +0.74, 1.81)), 0.072, 0.076, segs=18)

    # Heavy Open-Bed Tubular Rollbar + Rearward Diagonal Braces
    add_swept_tube(
        bm_steel,
        [Vector((0.82, -0.84, 1.24)), Vector((0.76, -0.86, 1.76)), Vector((0.52, -0.86, 1.82)), Vector((0.0, -0.86, 1.82))],
        0.032,
        0.032,
        segs=12,
    )
    add_cylinder_between(bm_steel, Vector((0.74, -0.86, 1.72)), Vector((0.82, -1.78, 1.24)), 0.028, 0.028, segs=10)
    add_cylinder_between(bm_steel, Vector((0.78, -0.86, 1.50)), Vector((0.82, -1.36, 1.24)), 0.022, 0.022, segs=10)

    # Wing mirrors + ladder frame + axles
    add_box(bm_steel, (0.96, +0.78, 1.32), (0.08, 0.11, 0.16), bevel=0.012)
    add_box(bm_steel, (0.38, -0.05, 0.56), (0.10, 4.45, 0.15), bevel=0.01)
    for ay in (front_y, rear_y):
        add_cylinder_between(bm_steel, Vector((0.0, ay, tire_r)), Vector((track_h - 0.14, ay, tire_r)), 0.048, 0.048, segs=10)
        add_joint_sphere(bm_steel, Vector((0.10, ay, tire_r)), 0.11, subdiv=2)
        add_cylinder_between(bm_steel, Vector((0.58, ay, tire_r)), Vector((0.52, ay, 0.72)), 0.036, 0.036, segs=10)

    finish_object("wasteland_rambar_rack_rollbar", bm_steel, mats["darkTrim"], chassis, mirror_x=True, subsurf=0, weighted_normal=True)

    bm_ant = bmesh.new()
    add_cylinder_between(bm_ant, Vector((-0.82, -2.36, 1.26)), Vector((-0.86, -2.44, 1.88)), 0.008, 0.004, segs=8)
    finish_object("wasteland_comms_antenna", bm_ant, mats["darkTrim"], chassis, mirror_x=False, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.64, -1.78, 1.06), (0.14, 0.34, 0.42), bevel=0.016)
    add_box(bm_acc, (0.38, +2.53, 0.76), (0.05, 0.07, 0.08), bevel=0.01)
    finish_object("wasteland_jerrycans_hooks", bm_acc, mats["interiorAccent"], chassis, mirror_x=True, subsurf=0)

    bm_ch = bmesh.new()
    for bx_y in (-0.65, -0.15, +0.35, +0.85):
        add_box(bm_ch, (0.98, bx_y, 0.90), (0.016, 0.022, 0.022))
    add_cylinder_between(bm_ch, Vector((0.58, -2.10, 0.56)), Vector((0.68, -2.48, 0.56)), 0.042, 0.042, segs=14)
    finish_object("wasteland_armor_bolts_exhaust", bm_ch, mats["chrome"], chassis, mirror_x=True, subsurf=0)

    # -----------------------------------------------------------------------
    # 4. Smoked Armored Glass, Headlights, Twin Roof Floodlights & Taillights
    # -----------------------------------------------------------------------
    bm_gl = bmesh.new()
    # Exact pillar-matched windshield & side windows
    add_box(bm_gl, (0.39, +0.79, 1.46), (0.78, 0.025, 0.48), (-0.48, 0.0, 0.0))
    add_box(bm_gl, (0.83, +0.40, 1.46), (0.022, 0.56, 0.44), (0.0, 0.22, 0.0))
    add_box(bm_gl, (0.83, -0.28, 1.46), (0.022, 0.54, 0.44), (0.0, 0.22, 0.0))
    add_box(bm_gl, (0.39, -0.69, 1.46), (0.74, 0.022, 0.38), (0.14, 0.0, 0.0))
    finish_object("wasteland_armored_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0)

    bm_hl = bmesh.new()
    add_box(bm_hl, (0.68, +2.42, 1.03), (0.24, 0.04, 0.11), bevel=0.008)
    add_cylinder_between(bm_hl, Vector((0.36, +0.73, 1.81)), Vector((0.36, +0.755, 1.81)), 0.064, 0.060, segs=18)
    finish_object("wasteland_headlights_floods", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    add_box(bm_tl, (0.84, -2.47, 1.04), (0.10, 0.04, 0.30), bevel=0.008)
    finish_object("wasteland_taillights", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # -----------------------------------------------------------------------
    # 5. Tactical 4-Seat Crew-Cab Interior & `STEER` Wheel
    # -----------------------------------------------------------------------
    bm_int = bmesh.new()
    add_box(bm_int, (0.40, +0.62, 1.16), (0.80, 0.34, 0.22), bevel=0.02)
    add_box(bm_int, (0.40, +0.22, 0.96), (0.42, 0.46, 0.12), bevel=0.02)
    add_box(bm_int, (0.40, -0.02, 1.28), (0.40, 0.12, 0.54), (-0.18, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.40, -0.44, 0.96), (0.76, 0.42, 0.12), bevel=0.02)
    add_box(bm_int, (0.40, -0.62, 1.28), (0.76, 0.11, 0.50), (-0.12, 0.0, 0.0), bevel=0.02)
    finish_object("wasteland_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.40, +0.06, 0.72), (0.80, 1.38, 0.05))
    finish_object("wasteland_floor", bm_carp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_steering_wheel(chassis, mats, loc=(-0.40, +0.42, 1.25), tilt_deg=-22.0, radius=0.175, flat_bottom=False)

    # -----------------------------------------------------------------------
    # 6. Four Heavy-Duty 3D-Lugged Off-Road Beadlock Wheels
    # -----------------------------------------------------------------------
    corners = [
        ("FL", True, True, -track_h, front_y),
        ("FR", True, False, +track_h, front_y),
        ("RL", False, True, -track_h, rear_y),
        ("RR", False, False, +track_h, rear_y),
    ]
    for (cid, is_front, is_left, hx, hy) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", car_root, loc=(hx, hy, tire_r))
        build_offroad_lugged_tire(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r, lug_count=28)
        build_beadlock_offroad_rim(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left, spoke_count=5)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        cal_empty = make_empty(f"CALIPER_{cid}", car_root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", cal_empty, mats, rotor_r, is_front, is_left)


# ---------------------------------------------------------------------------
# Evaluation, CLI & GLB Export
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


BUILDERS = {
    "exo-atom-tube": build_exo_atom_tube,
    "titan-6x6-expedition": build_titan_6x6_expedition,
    "wasteland-technical": build_wasteland_technical,
}


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate moyu-threejs special-utility family Blender 5.3 SubD vehicles")
    p.add_argument("--car", required=True, choices=sorted(BUILDERS.keys()), help="Vehicle ID to build")
    p.add_argument("--out", required=True, help="Output GLB file path")
    p.add_argument("--subdiv", type=int, default=None, help="SubSurf level override")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    if args.subdiv is not None:
        BUILDERS[args.car](subdiv=args.subdiv)
    else:
        BUILDERS[args.car]()
    verts, tris = count_evaluated_triangles()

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
    print(f"=== {args.car} Blender SubD Build Complete ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
