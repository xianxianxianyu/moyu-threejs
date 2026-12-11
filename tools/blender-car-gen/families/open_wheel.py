#!/usr/bin/env python3
"""
Moyu Fleet Open-Wheel & Endurance Prototypes — 100% Original MIT Blender 5.3 SubD Generator.

Generates 3 distinct motorsport archetypes driven by JSON blueprints under
`tools/blender-car-gen/blueprints/open-wheel/*.json`:
  1. `formula` (`apex-f1-26`):       2026-reg Grand Prix Formula 1 open-wheel racer
  2. `lmdh`    (`lemans-lmdh-proto`): Le Mans Hypercar / LMDh closed-canopy endurance prototype
  3. `mono`    (`mono-track-r`):      Street-legal single-seat open-cockpit track missile

Run headlessly via:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/families/open_wheel.py \
    --blueprint tools/blender-car-gen/blueprints/open-wheel/apex-f1-26.json \
    --out /tmp/apex-f1-26-raw.glb

Coordinate convention:
  - Authored in Blender Z-up (+X right, +Y forward, +Z up, minZ = 0.000 m).
  - Exported with `export_yup=True` so glTF output is canonical moyu-threejs (-Z fwd, +Y up, +X right).
  - Every mesh carries canonical `mat_<slot>` materials & `moyuSlot` custom properties for O(1) StandardCarRig binding.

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
# Math & Color Helpers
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
    d = (x - mu) / max(1e-6, sigma)
    return math.exp(-0.5 * d * d)


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_rgba(hex_str: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = hex_str.lstrip("#")
    r = srgb_to_linear(int(h[0:2], 16) / 255.0)
    g = srgb_to_linear(int(h[2:4], 16) / 255.0)
    b = srgb_to_linear(int(h[4:6], 16) / 255.0)
    return (r, g, b, alpha)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


# ---------------------------------------------------------------------------
# Materials & UV Mapping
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
        bsdf.inputs["Coat Roughness"].default_value = 0.05
    if blend:
        bsdf.inputs["Alpha"].default_value = base_rgba[3]
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emissive is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def create_material_library(bp: dict[str, Any]) -> dict[str, bpy.types.Material]:
    pal = bp["palette"]
    paint_rgba = hex_to_rgba(pal["bodyPaintHex"])
    cal_rgba = hex_to_rgba(pal.get("caliperHex", "#D91A22"))
    acc_rgba = hex_to_rgba(pal.get("accentHex", "#C81628"))
    rim_rgba = hex_to_rgba(pal.get("rimHex", "#B8C2D0"))
    paint_metal = float(pal.get("paintMetalness", 0.55))

    return {
        "bodyPaint": make_material(
            "mat_bodyPaint", "bodyPaint", paint_rgba, metallic=paint_metal, roughness=0.18, coat=1.0
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.045, 0.05, 0.06, 1.0), metallic=0.18, roughness=0.24, coat=0.92
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.05, 0.09, 0.14, 0.34), metallic=0.10, roughness=0.04, coat=1.0, blend=True
        ),
        "underbody": make_material(
            "mat_underbody", "darkTrim", (0.028, 0.032, 0.038, 1.0), metallic=0.14, roughness=0.52
        ),
        "rim": make_material(
            "mat_rim", "rim", rim_rgba, metallic=0.92, roughness=0.18, coat=0.45
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.042, 0.044, 0.050, 1.0), metallic=0.0, roughness=0.76
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.58, 0.62, 0.68, 1.0), metallic=0.72, roughness=0.28
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", cal_rgba, metallic=0.25, roughness=0.20, coat=0.95
        ),
        "headlight": make_material(
            "mat_headlight", "headlight", (0.94, 0.98, 1.0, 1.0), metallic=0.1, roughness=0.05,
            emissive=(0.88, 0.96, 1.0), emissive_strength=5.2
        ),
        "taillight": make_material(
            "mat_taillight", "taillight", (0.72, 0.02, 0.04, 1.0), metallic=0.1, roughness=0.08,
            emissive=(1.0, 0.05, 0.09), emissive_strength=5.0
        ),
        "chromeTrim": make_material(
            "mat_chromeTrim", "chrome", (0.86, 0.89, 0.94, 1.0), metallic=0.98, roughness=0.09
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.96, 0.72, 0.03, 1.0), metallic=0.28, roughness=0.18, coat=1.0
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.06, 0.064, 0.075, 1.0), metallic=0.02, roughness=0.68
        ),
        "interiorTrim": make_material(
            "mat_interiorTrim", "interiorAccent", acc_rgba, metallic=0.10, roughness=0.32, coat=0.65
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.035, 0.038, 0.046, 1.0), metallic=0.0, roughness=0.88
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

    if smooth and len(mesh.polygons) > 0:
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


def make_empty(name: str, parent: bpy.types.Object | None, loc=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    return obj


# ---------------------------------------------------------------------------
# Geometric Primitives & Wind-Tunnel Aero Helpers
# ---------------------------------------------------------------------------
def add_box(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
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
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)


def add_swept_tube(
    bm: bmesh.types.BMesh,
    pts: list[Vector],
    radius_x: float,
    radius_z: float,
    segs: int = 8,
    closed_caps: bool = True,
    taper_end: float = 1.0,
) -> None:
    rings: list[list[bmesh.types.BMVert]] = []
    n = len(pts)
    for i, p in enumerate(pts):
        if i == 0:
            tan = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tan = (pts[-1] - pts[-2]).normalized()
        else:
            tan = (pts[i + 1] - pts[i - 1]).normalized()
        up_ref = Vector((0.0, 0.0, 1.0))
        if abs(tan.dot(up_ref)) > 0.94:
            up_ref = Vector((1.0, 0.0, 0.0))
        side = tan.cross(up_ref).normalized()
        up = side.cross(tan).normalized()
        scale = lerp(1.0, taper_end, i / max(1, n - 1))
        ring = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            v_pos = p + side * (math.cos(ang) * radius_x * scale) + up * (math.sin(ang) * radius_z * scale)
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


def add_hollow_exhaust_pipe(
    bm: bmesh.types.BMesh,
    cx: float,
    y_start: float,
    y_end: float,
    cz: float,
    r_out: float,
    r_in: float,
    segs: int = 18,
) -> None:
    """Beveled hollow-bore titanium exhaust tip (reads gleaming metallic ring + dark bore!)."""
    rings = []
    for (ry, rr) in [(y_start, r_out), (y_end, r_out), (y_end + 0.010, r_in), (y_start + 0.04, r_in)]:
        ring = []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            ring.append(bm.verts.new(Vector((cx + math.cos(a) * rr, ry, cz + math.sin(a) * rr))))
        rings.append(ring)
    for ri in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))


def add_aero_strut(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    chord: float = 0.042,
    thickness: float = 0.013,
    segs: int = 8,
) -> None:
    """
    Create a wind-tunnel carbon-fiber airfoil suspension arm connecting exact points p0 -> p1.
    Oriented with its chord horizontal (along Y) and thin vertical profile (along Z).
    """
    axis = p1 - p0
    length = axis.length
    if length < 1e-4:
        return
    tan = axis / length
    fwd_ref = Vector((0.0, 1.0, 0.0))
    if abs(tan.dot(fwd_ref)) > 0.92:
        fwd_ref = Vector((0.0, 0.0, 1.0))
    up = tan.cross(fwd_ref).normalized()
    chord_dir = up.cross(tan).normalized()

    stations = [0.0, 0.10, 0.50, 0.90, 1.0]
    rings = []
    for t in stations:
        p = p0.lerp(p1, t)
        end_boost = 1.12 if (t <= 0.05 or t >= 0.95) else 1.0
        ring = []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            cx = math.cos(a) * (chord * 0.5) * end_boost
            cz = math.sin(a) * (thickness * 0.5) * (0.85 + 0.15 * math.cos(a)) * end_boost
            ring.append(bm.verts.new(p + chord_dir * cx + up * cz))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def add_extruded_plate_x(
    bm: bmesh.types.BMesh,
    profile_yz: list[tuple[float, float]],
    x_center: float,
    half_thick: float,
    x_taper_top: float = 0.0,
) -> None:
    """Create a crisp sculpted vertical plate (endplate, shark fin, diffuser strake, bargeboard)."""
    z_min = min(p[1] for p in profile_yz)
    z_max = max(p[1] for p in profile_yz)
    z_span = max(1e-4, z_max - z_min)
    v_in = []
    v_out = []
    for (py, pz) in profile_yz:
        tz = (pz - z_min) / z_span
        ht = half_thick * (1.0 - x_taper_top * tz)
        v_in.append(bm.verts.new(Vector((x_center - ht, py, pz))))
        v_out.append(bm.verts.new(Vector((x_center + ht, py, pz))))
    bm.faces.new(list(reversed(v_in)))
    bm.faces.new(v_out)
    n = len(profile_yz)
    for k in range(n):
        kn = (k + 1) % n
        bm.faces.new((v_in[k], v_in[kn], v_out[kn], v_out[k]))


def add_cambered_wing(
    bm: bmesh.types.BMesh,
    x_start: float,
    x_end: float,
    y_center: float,
    z_center: float,
    chord: float,
    aoa_deg: float,
    *,
    sweep_y: float = 0.0,
    dihedral_z: float = 0.0,
    arch_z: float = 0.0,
    taper: float = 1.0,
    camber: float = 0.14,
    thickness: float = 0.14,
    span_segs: int = 10,
    cap_start: bool = False,
    cap_end: bool = True,
) -> None:
    """Build a smooth cambered downforce airfoil spanning x_start -> x_end."""
    raw_profile = [
        (+0.50,  0.00),
        (+0.30, +0.46 * thickness - 0.35 * camber),
        ( 0.00, +0.50 * thickness - 0.50 * camber),
        (-0.30, +0.26 * thickness - 0.25 * camber),
        (-0.50, +0.02),
        (-0.30, -0.22 * thickness - 0.45 * camber),
        ( 0.00, -0.45 * thickness - 0.85 * camber),
        (+0.30, -0.36 * thickness - 0.55 * camber),
    ]
    aoa = math.radians(aoa_deg)
    ca, sa = math.cos(aoa), math.sin(aoa)

    rings = []
    for i in range(span_segs + 1):
        t = i / span_segs
        x = lerp(x_start, x_end, t)
        yc = y_center + sweep_y * (t ** 1.45)
        zc = z_center + dihedral_z * (t ** 1.35) + arch_z * math.sin(t * math.pi)
        c_loc = chord * lerp(1.0, taper, t ** 1.2)
        ring = []
        for (ly, lz) in raw_profile:
            ry = (ly * ca + lz * sa) * c_loc
            rz = (-ly * sa + lz * ca) * c_loc
            ring.append(bm.verts.new(Vector((x, yc + ry, zc + rz))))
        rings.append(ring)

    nc = len(raw_profile)
    for i in range(span_segs):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(nc):
            jn = (j + 1) % nc
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    if cap_start:
        bm.faces.new(list(reversed(rings[0])))
    if cap_end:
        bm.faces.new(rings[-1])


# ---------------------------------------------------------------------------
# Precision Racing Wheels, Rotors, Calipers & Hub-Mounted Cycle Fenders
# ---------------------------------------------------------------------------
def build_slick_tire_mesh(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
) -> bpy.types.Object:
    bm = bmesh.new()
    profile_2d = [
        (-half_w * 0.88, rim_r - 0.004),
        (-half_w * 0.96, rim_r + 0.015),
        (-half_w * 1.02, lerp(rim_r, outer_r, 0.42)),
        (-half_w * 0.99, lerp(rim_r, outer_r, 0.84)),
        (-half_w * 0.90, outer_r - 0.006),
        (-half_w * 0.56, outer_r - 0.001),
        (0.0, outer_r),
        (+half_w * 0.56, outer_r - 0.001),
        (+half_w * 0.90, outer_r - 0.006),
        (+half_w * 0.99, lerp(rim_r, outer_r, 0.84)),
        (+half_w * 1.02, lerp(rim_r, outer_r, 0.42)),
        (+half_w * 0.96, rim_r + 0.015),
        (+half_w * 0.88, rim_r - 0.004),
    ]
    circ_segs = 36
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
    """Bold CNC-machined forged motorsport spoke beam with crisp flat outer face & chamfered sides."""
    axis = p1 - p0
    axis_yz = Vector((0.0, axis.y, axis.z))
    if axis_yz.length < 1e-5:
        return
    axis_yz.normalize()
    tang = Vector((0.0, -axis_yz.z, axis_yz.y))
    out_x = Vector((sign_out, 0.0, 0.0))

    stations = [
        (p0, w0, d0),
        (p0.lerp(p1, 0.5) - out_x * 0.003, 0.5 * (w0 + w1), 0.5 * (d0 + d1)),
        (p1, w1, d1),
    ]
    rings = []
    for (pt, w, d) in stations:
        hw = w * 0.5
        hw_face = hw * 0.78
        ring = [
            bm.verts.new(pt + tang * hw_face + out_x * 0.004),
            bm.verts.new(pt - tang * hw_face + out_x * 0.004),
            bm.verts.new(pt - tang * hw - out_x * 0.004),
            bm.verts.new(pt - tang * (hw * 0.72) - out_x * d),
            bm.verts.new(pt + tang * (hw * 0.72) - out_x * d),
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


def build_motorsport_rim(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
    rim_style: str,
) -> None:
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    # 1. Stepped Motorsport Rim Barrel
    barrel_profile = [
        (-sign_out * half_w * 0.86, rim_r - 0.017),
        (-sign_out * half_w * 0.88, rim_r + 0.004),
        (+sign_out * half_w * 0.86, rim_r + 0.004),
        (+sign_out * half_w * 0.93, rim_r + 0.008),
        (+sign_out * half_w * 0.93, rim_r - 0.010),
        (+sign_out * half_w * 0.76, rim_r - 0.020),
        (-sign_out * half_w * 0.82, rim_r - 0.023),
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

    # 2. Central Hub Boss
    hub_r = 0.068 if rim_style != "mono_split_5spoke" else 0.056
    hub_profile = [
        (sign_out * 0.016, hub_r),
        (sign_out * (half_w * 0.44), hub_r + 0.004),
        (sign_out * (half_w * 0.56), hub_r - 0.012),
        (sign_out * (half_w * 0.56), 0.028),
        (sign_out * 0.016, 0.028),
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

    # 3. Muscular CNC-Machined Archetype Spokes
    x_hub = sign_out * (half_w * 0.46)
    x_tip = sign_out * (half_w * 0.84)
    r_tip = rim_r - 0.011

    if rim_style == "f1_aero_10spoke":
        for k in range(10):
            ang = (2.0 * math.pi * k) / 10.0
            p0 = Vector((x_hub, math.cos(ang) * (hub_r - 0.008), math.sin(ang) * (hub_r - 0.008)))
            p1 = Vector((x_tip, math.cos(ang) * r_tip, math.sin(ang) * r_tip))
            add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.024, w1=0.019, d0=0.024, d1=0.018, sign_out=sign_out)

        bm_aero = bmesh.new()
        aero_prof = [
            (sign_out * (half_w * 0.86), rim_r - 0.014),
            (sign_out * (half_w * 0.90), rim_r - 0.014),
            (sign_out * (half_w * 0.87), rim_r * 0.69),
            (sign_out * (half_w * 0.82), rim_r * 0.69),
        ]
        a_rings = []
        for i in range(36):
            a = (2.0 * math.pi * i) / 36
            cy, cz = math.cos(a), math.sin(a)
            a_rings.append([bm_aero.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in aero_prof])
        for i in range(36):
            r0, r1 = a_rings[i], a_rings[(i + 1) % 36]
            for j in range(4):
                jn = (j + 1) % 4
                bm_aero.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        finish_object(f"{prefix}_AERO_RING", bm_aero, mats["carbonTrim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)

    elif rim_style == "lmdh_forged_10spoke":
        # Bold forged endurance 5×Y-spoke concave motorsport wheel!
        x_fork = sign_out * (half_w * 0.60)
        r_fork = rim_r * 0.44
        for k in range(5):
            ang = (2.0 * math.pi * k) / 5.0
            p_hub = Vector((x_hub, math.cos(ang) * (hub_r - 0.010), math.sin(ang) * (hub_r - 0.010)))
            p_fork = Vector((x_fork, math.cos(ang) * r_fork, math.sin(ang) * r_fork))
            add_sculpted_spoke_beam(bm_rim, p_hub, p_fork, w0=0.036, w1=0.032, d0=0.024, d1=0.022, sign_out=sign_out)
            for branch in (-1.0, +1.0):
                a_tip = ang + branch * 0.27
                p_start = Vector((x_fork, math.cos(ang + branch * 0.04) * (r_fork - 0.008), math.sin(ang + branch * 0.04) * (r_fork - 0.008)))
                p_end = Vector((x_tip, math.cos(a_tip) * r_tip, math.sin(a_tip) * r_tip))
                add_sculpted_spoke_beam(bm_rim, p_start, p_end, w0=0.024, w1=0.020, d0=0.020, d1=0.018, sign_out=sign_out)
    else:
        # mono_split_5spoke: crisp forged split-5-spoke twin machined blades!
        for k in range(5):
            ang = (2.0 * math.pi * k) / 5.0
            for branch in (-1.0, +1.0):
                a0 = ang + branch * 0.16
                a1 = ang + branch * 0.21
                p0 = Vector((x_hub, math.cos(a0) * (hub_r - 0.006), math.sin(a0) * (hub_r - 0.006)))
                p1 = Vector((x_tip, math.cos(a1) * r_tip, math.sin(a1) * r_tip))
                add_sculpted_spoke_beam(bm_rim, p0, p1, w0=0.024, w1=0.018, d0=0.022, d1=0.016, sign_out=sign_out)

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

    if rim_style in ("f1_aero_10spoke", "lmdh_forged_10spoke"):
        bm_nut = bmesh.new()
        ret = bmesh.ops.create_cone(
            bm_nut, cap_ends=True, cap_tris=False, segments=6, radius1=0.036, radius2=0.030, depth=0.032
        )
        bmesh.ops.transform(
            bm_nut,
            matrix=Matrix.Translation((sign_out * (half_w * 0.62), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
        finish_object(
            f"{prefix}_CENTERLOCK",
            bm_nut,
            mats["badgeYellow"] if rim_style == "f1_aero_10spoke" else mats["chromeTrim"],
            parent,
            subsurf=0,
        )
    else:
        bm_cap = bmesh.new()
        ret = bmesh.ops.create_cone(
            bm_cap, cap_ends=True, cap_tris=False, segments=12, radius1=0.030, radius2=0.027, depth=0.022
        )
        bmesh.ops.transform(
            bm_cap,
            matrix=Matrix.Translation((sign_out * (half_w * 0.58), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
        finish_object(f"{prefix}_CAP", bm_cap, mats["carbonTrim"], parent, subsurf=0)

        bm_lugs = bmesh.new()
        for k in range(5):
            a = (2.0 * math.pi * k) / 5.0 + math.pi / 5.0
            ret = bmesh.ops.create_cone(
                bm_lugs, cap_ends=True, cap_tris=False, segments=6, radius1=0.0085, radius2=0.0075, depth=0.018
            )
            bmesh.ops.transform(
                bm_lugs,
                matrix=(
                    Matrix.Translation((sign_out * (half_w * 0.53), math.cos(a) * 0.044, math.sin(a) * 0.044))
                    @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
                ),
                verts=ret["verts"],
            )
        finish_object(f"{prefix}_LUGS", bm_lugs, mats["chromeTrim"], parent, subsurf=0)


def build_brake_rotor(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    rotor_r: float,
    is_left: bool,
) -> bpy.types.Object:
    bm = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    x_disc = sign_out * 0.012
    profile = [
        (x_disc - 0.014, 0.062),
        (x_disc - 0.014, rotor_r),
        (x_disc + 0.014, rotor_r),
        (x_disc + 0.014, rotor_r * 0.48),
        (x_disc + sign_out * 0.026, rotor_r * 0.45),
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


def build_racing_caliper(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rotor_r: float,
    is_front: bool,
    is_left: bool,
    low_mounted: bool = False,
) -> None:
    bm_cal = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    dir_y = -1.0 if is_front else +1.0
    r_mid = rotor_r - 0.018
    r_in = r_mid - 0.036
    r_out = r_mid + 0.036
    arc = 1.15 if is_front else 0.94
    x_center = sign_out * 0.016
    half_thick = 0.034

    ang_offset = -0.68 if low_mounted else 0.0
    arc_segs = 12
    rings = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        a = ang_offset - arc * 0.5 + t * arc
        bulge = 0.006 * math.sin(t * math.pi)
        ro = r_out + bulge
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

    bm_pins = bmesh.new()
    for frac in (-0.28, 0.0, +0.28):
        a = ang_offset + frac * arc
        py = math.cos(a) * r_mid * dir_y
        pz = math.sin(a) * r_mid
        ret = bmesh.ops.create_cone(
            bm_pins, cap_ends=True, cap_tris=False, segments=8, radius1=0.0055, radius2=0.0055, depth=0.084
        )
        bmesh.ops.transform(
            bm_pins,
            matrix=Matrix.Translation((x_center, py, pz)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_PINS", bm_pins, mats["chromeTrim"], parent, subsurf=0)


def build_mono_hover_fender(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    tire_r: float,
    tire_hw: float,
    is_left: bool,
) -> None:
    """
    Minimalist sculpted BAC Mono hovering front cycle-wing half-fender mounted directly on
    the non-spinning `CALIPER_FL/FR` (`steerPivot`) so it turns seamlessly with the front wheel!
    Stays tuck strictly inboard behind the inner tire wall and attach underneath the fender underside.
    """
    sign_out = -1.0 if is_left else +1.0
    r_fender = tire_r + 0.028
    hw = tire_hw + 0.012

    bm = bmesh.new()
    segs_a = 16
    segs_w = 5
    grid = []
    for ia in range(segs_a + 1):
        ta = ia / segs_a
        ang = math.radians(lerp(42.0, 152.0, ta))
        w_scale = 0.88 + 0.12 * math.sin(ta * math.pi)
        flare_r = r_fender + 0.012 * smoothstep(0.75, 1.0, ta)
        row = []
        for iw in range(segs_w + 1):
            tw = iw / segs_w
            x = lerp(-hw * w_scale, +hw * w_scale, tw)
            drop = 0.014 * ((tw * 2.0 - 1.0) ** 2)
            rr = flare_r - drop
            row.append(bm.verts.new(Vector((x, math.cos(ang) * rr, math.sin(ang) * rr))))
        grid.append(row)

    for ia in range(segs_a):
        for iw in range(segs_w):
            bm.faces.new((grid[ia][iw], grid[ia + 1][iw], grid[ia + 1][iw + 1], grid[ia][iw + 1]))
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.012)
    finish_object(f"{prefix}_HOVER_FENDER", bm, mats["bodyPaint"], parent, subsurf=1, weighted_normal=True, smooth=True)

    # Strictly inboard sculpted carbon cycle-wing stays tucked cleanly underneath the inner fender lip!
    bm_st = bmesh.new()
    x_in = -sign_out * (tire_hw + 0.024)
    x_under = -sign_out * (hw * 0.72)
    for ang_deg, y_hub in [(74.0, +0.035), (124.0, -0.035)]:
        ang = math.radians(ang_deg)
        r_attach = r_fender - 0.018
        p_hub = Vector((x_in, y_hub, 0.085))
        p_mid = Vector((x_in, math.cos(ang) * (r_attach - 0.045), math.sin(ang) * (r_attach - 0.045)))
        p_top = Vector((x_under, math.cos(ang) * r_attach, math.sin(ang) * r_attach))
        add_swept_tube(bm_st, [p_hub, p_mid, p_top], radius_x=0.007, radius_z=0.011, segs=6)
    finish_object(f"{prefix}_FENDER_STAYS", bm_st, mats["carbonTrim"], parent, subsurf=0)


def build_all_wheels_and_calipers(
    bp: dict[str, Any],
    car_root: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
) -> None:
    dims = bp["dimensions"]
    wh = bp["wheels"]
    arch = bp["archetype"]
    f_ax = dims["frontAxleY"]
    r_ax = dims["rearAxleY"]
    f_tr = wh["frontTrackHalfM"]
    r_tr = wh["rearTrackHalfM"]
    f_r = wh["frontTireRadiusM"]
    r_r = wh["rearTireRadiusM"]
    f_hw = wh["frontTireHalfWidthM"]
    r_hw = wh["rearTireHalfWidthM"]
    f_rim = wh["frontRimRadiusM"]
    r_rim = wh["rearRimRadiusM"]
    f_rot = wh["frontRotorRadiusM"]
    r_rot = wh["rearRotorRadiusM"]
    rim_style = wh["rimStyle"]
    low_cal = arch == "formula"

    corners = [
        ("FL", True, True, -f_tr, f_ax, f_r, f_hw, f_rim, f_rot),
        ("FR", True, False, +f_tr, f_ax, f_r, f_hw, f_rim, f_rot),
        ("RL", False, True, -r_tr, r_ax, r_r, r_hw, r_rim, r_rot),
        ("RR", False, False, +r_tr, r_ax, r_r, r_hw, r_rim, r_rot),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", car_root, loc=(hx, hy, tire_r))
        build_slick_tire_mesh(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r)
        build_motorsport_rim(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left, rim_style)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        caliper_empty = make_empty(f"CALIPER_{cid}", car_root, loc=(hx, hy, tire_r))
        build_racing_caliper(f"CALIPER_{cid}", caliper_empty, mats, rotor_r, is_front, is_left, low_mounted=low_cal)
        if arch == "mono" and is_front:
            build_mono_hover_fender(f"CALIPER_{cid}", caliper_empty, mats, tire_r, tire_hw, is_left)


# ---------------------------------------------------------------------------
# Shared Exposed Double-Wishbone + Pushrod/Pullrod Suspension Builder
# ---------------------------------------------------------------------------
def build_exposed_suspension(
    bp: dict[str, Any],
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    *,
    include_rear: bool = True,
) -> None:
    """
    Build wind-tunnel carbon-fiber double-wishbone arms, pushrods/pullrods, track-rods,
    circular carbon brake-drum shrouds & machined upright clevises connected cleanly to hubs!
    """
    dims = bp["dimensions"]
    wh = bp["wheels"]
    arch = bp["archetype"]

    f_ax = dims["frontAxleY"]
    r_ax = dims["rearAxleY"]
    f_tr = wh["frontTrackHalfM"]
    r_tr = wh["rearTrackHalfM"]
    f_r = wh["frontTireRadiusM"]
    r_r = wh["rearTireRadiusM"]
    f_hw = wh["frontTireHalfWidthM"]
    r_hw = wh["rearTireHalfWidthM"]

    fx_hub = f_tr - f_hw * 0.72
    rx_hub = r_tr - r_hw * 0.72

    bm_susp = bmesh.new()
    bm_metal = bmesh.new()

    if arch == "formula":
        f_up_outer = Vector((fx_hub, f_ax, f_r + 0.115))
        f_lo_outer = Vector((fx_hub, f_ax, f_r - 0.120))
        f_push_outer = Vector((fx_hub - 0.015, f_ax + 0.01, f_r - 0.095))
        f_steer_outer = Vector((fx_hub, f_ax - 0.055, f_r - 0.025))

        add_aero_strut(bm_susp, Vector((0.185, f_ax + 0.17, 0.455)), f_up_outer, chord=0.048, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.235, f_ax - 0.34, 0.465)), f_up_outer, chord=0.048, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.145, f_ax + 0.19, 0.165)), f_lo_outer, chord=0.052, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.195, f_ax - 0.38, 0.160)), f_lo_outer, chord=0.052, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.220, f_ax - 0.18, 0.515)), f_push_outer, chord=0.032, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.195, f_ax - 0.10, 0.315)), f_steer_outer, chord=0.026, thickness=0.011)

        # Circular sculpted carbon brake drum & forward cooling duct scoop (NO boxy flat square!)
        ret = bmesh.ops.create_cone(
            bm_susp, cap_ends=True, cap_tris=False, segments=20, radius1=0.145, radius2=0.135, depth=0.045
        )
        bmesh.ops.transform(
            bm_susp,
            matrix=Matrix.Translation((fx_hub - 0.022, f_ax, f_r)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
        # Compact curved carbon brake intake snorkel on inboard side of drum
        add_box(bm_susp, (fx_hub - 0.046, f_ax + 0.045, f_r + 0.048), (0.040, 0.11, 0.068), (0.0, 0.0, -0.14), bevel=0.010)
        add_swept_tube(bm_metal, [f_lo_outer, f_up_outer], radius_x=0.012, radius_z=0.012, segs=8)

    else:
        f_up_outer = Vector((fx_hub, f_ax, f_r + 0.105))
        f_lo_outer = Vector((fx_hub, f_ax, f_r - 0.105))
        f_push_outer = Vector((fx_hub - 0.015, f_ax + 0.01, f_r - 0.085))
        f_steer_outer = Vector((fx_hub, f_ax - 0.048, f_r - 0.015))

        add_aero_strut(bm_susp, Vector((0.20, f_ax + 0.16, 0.425)), f_up_outer, chord=0.044, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.27, f_ax - 0.28, 0.435)), f_up_outer, chord=0.044, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.16, f_ax + 0.18, 0.175)), f_lo_outer, chord=0.048, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.24, f_ax - 0.30, 0.170)), f_lo_outer, chord=0.048, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.22, f_ax - 0.14, 0.490)), f_push_outer, chord=0.030, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.22, f_ax - 0.09, 0.295)), f_steer_outer, chord=0.024, thickness=0.011)

        # Compact circular machined upright hub carrier
        ret = bmesh.ops.create_cone(
            bm_susp, cap_ends=True, cap_tris=False, segments=16, radius1=0.115, radius2=0.105, depth=0.036
        )
        bmesh.ops.transform(
            bm_susp,
            matrix=Matrix.Translation((fx_hub - 0.015, f_ax, f_r)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
        add_swept_tube(bm_metal, [f_lo_outer, f_up_outer], radius_x=0.011, radius_z=0.011, segs=8)

    if include_rear:
        r_up_outer = Vector((rx_hub, r_ax, r_r + 0.115))
        r_lo_outer = Vector((rx_hub, r_ax, r_r - 0.115))
        r_pull_outer = Vector((rx_hub - 0.015, r_ax + 0.02, r_r + 0.092))

        add_aero_strut(bm_susp, Vector((0.155, r_ax + 0.34, 0.455)), r_up_outer, chord=0.046, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.140, r_ax - 0.22, 0.445)), r_up_outer, chord=0.046, thickness=0.014)
        add_aero_strut(bm_susp, Vector((0.145, r_ax + 0.36, 0.175)), r_lo_outer, chord=0.052, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.135, r_ax - 0.24, 0.190)), r_lo_outer, chord=0.052, thickness=0.015)
        add_aero_strut(bm_susp, Vector((0.165, r_ax + 0.22, 0.195)), r_pull_outer, chord=0.028, thickness=0.013)

        ret = bmesh.ops.create_cone(
            bm_susp, cap_ends=True, cap_tris=False, segments=20, radius1=0.148, radius2=0.138, depth=0.045
        )
        bmesh.ops.transform(
            bm_susp,
            matrix=Matrix.Translation((rx_hub - 0.022, r_ax, r_r)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
        add_swept_tube(
            bm_metal,
            [Vector((0.12, r_ax, 0.335)), Vector((rx_hub + 0.02, r_ax, r_r))],
            radius_x=0.015,
            radius_z=0.015,
            segs=10,
        )
        add_swept_tube(bm_metal, [r_lo_outer, r_up_outer], radius_x=0.012, radius_z=0.012, segs=8)

    finish_object("suspension_carbon_arms", bm_susp, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.5)
    finish_object("suspension_titanium_links", bm_metal, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)


# ===========================================================================
# ARCHETYPE 1: APEX-26 GRAND PRIX FORMULA (`apex-f1-26`)
# ===========================================================================
def build_formula_f1(
    bp: dict[str, Any],
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    floor_z = dims["floorZ"]

    # 1A. Sculpted Class-A SubD Monocoque Nosecone, Survival Cell & Airbox Engine Cover
    bm_mono = bmesh.new()
    crease = bm_mono.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.26, -2.05, -1.78, -1.48, -1.15, -0.82, -0.52, -0.34,
        -0.18, +0.02, +0.24, +0.46, +0.66, +0.84,
        +1.12, +1.42, +1.72, +2.02, +2.32, +2.58, +2.74, +2.78,
    ]
    grid = []
    for y in y_stations:
        if y >= 0.68:
            t = smoothstep(0.68, 2.78, y)
            hw_top = lerp(0.265, 0.074, t ** 0.92)
            hw_bot = lerp(0.230, 0.070, t ** 0.92)
            z_top = lerp(0.625, 0.205, t ** 0.85)
            z_bot = lerp(0.110, 0.132, smoothstep(0.68, 2.20, y)) + 0.015 * smoothstep(2.20, 2.78, y)
            z_mid = lerp(z_bot, z_top, 0.50)
            pts = [
                (0.0, y, z_bot),
                (hw_bot * 0.72, y, z_bot + 0.008),
                (hw_bot, y, lerp(z_bot, z_mid, 0.45)),
                (max(hw_top, hw_bot) * 1.02, y, z_mid),
                (hw_top * 0.98, y, lerp(z_mid, z_top, 0.72)),
                (hw_top * 0.65, y, z_top - 0.006),
                (0.0, y, z_top + 0.010),
            ]
        elif y >= -0.26:
            hw = 0.285 + 0.025 * gauss(y, 0.12, 0.35)
            z_bot = 0.075
            z_lip = lerp(0.665, 0.620, smoothstep(-0.26, 0.68, y))
            z_mid = lerp(z_bot, z_lip, 0.52)
            pts = [
                (0.0, y, z_bot),
                (hw * 0.78, y, z_bot + 0.010),
                (hw * 0.98, y, lerp(z_bot, z_mid, 0.48)),
                (hw * 1.03, y, z_mid),
                (hw * 0.98, y, z_lip - 0.018),
                (hw * 0.84, y, z_lip),
                (0.0, y, 0.155),
            ]
        else:
            t_back = smoothstep(-0.26, -2.26, y)
            z_spine = max(lerp(0.84, 0.36, t_back ** 0.95), 0.38 + 0.555 * gauss(y, -0.44, 0.42))
            if y < -1.70:
                z_spine = lerp(0.46, 0.34, smoothstep(-1.70, -2.26, y))
            hw_base = lerp(0.295, 0.125, t_back ** 0.88)
            hw_top = lerp(0.145, 0.045, t_back ** 0.80)
            z_bot = lerp(0.075, 0.215, smoothstep(-1.35, -2.26, y))
            z_mid = lerp(z_bot, z_spine, 0.46)
            pts = [
                (0.0, y, z_bot),
                (hw_base * 0.76, y, z_bot + 0.010),
                (hw_base, y, lerp(z_bot, z_mid, 0.55)),
                (hw_base * 0.92, y, z_mid + 0.04),
                (hw_top * 1.35, y, lerp(z_mid, z_spine, 0.68)),
                (hw_top * 0.68, y, z_spine - 0.022),
                (0.0, y, z_spine),
            ]

        grid.append([bm_mono.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_mono.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    last_r = grid[-1]
    nose_tip = bm_mono.verts.new(Vector((0.0, 2.805, 0.172)))
    for c in range(n_cols - 1):
        bm_mono.faces.new((last_r[c], nose_tip, last_r[c + 1]))

    first_r = grid[0]
    tail_ctr = bm_mono.verts.new(Vector((0.0, -2.30, 0.285)))
    for c in range(n_cols - 1):
        bm_mono.faces.new((first_r[c + 1], tail_ctr, first_r[c]))

    bm_mono.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, w in [(1, 0.55), (5, 0.52)]:
            e = bm_mono.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = w

    finish_object("f1_monocoque_body", bm_mono, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.35)

    # 1B. Sculpted Downwash Undercut Sidepods (Crisp Shoulder Crease + Recessed Radiator Mouth!)
    bm_pod = bmesh.new()
    pod_crease = bm_pod.edges.layers.float.new("crease_edge")
    py_list = [-1.46, -1.24, -0.96, -0.64, -0.32, -0.02, +0.24, +0.44, +0.56, +0.62]
    p_grid = []

    def pod_top_z(y: float) -> float:
        t_rear = smoothstep(0.16, -1.46, y)
        return lerp(0.558, 0.268, t_rear ** 1.12)

    for y in py_list:
        t_rear = smoothstep(0.16, -1.46, y)
        outer_x = lerp(0.22, 0.725, math.sin(clamp((y + 1.46) / 2.12, 0.0, 1.0) * math.pi) ** 0.48)
        if y > 0.35:
            outer_x = lerp(outer_x, 0.65, smoothstep(0.35, 0.62, y))
        outer_x = max(0.19, outer_x)
        inner_x = lerp(0.24, 0.14, t_rear)
        z_top = pod_top_z(y)
        # Dramatic modern F1 undercut floor channel!
        undercut_z = 0.255 * gauss(y, 0.40, 0.34) + 0.092
        z_bot = max(floor_z + 0.032, undercut_z * (1.0 - 0.55 * t_rear))
        z_mid = lerp(z_bot, z_top, 0.56)

        pts = [
            (inner_x, y, z_bot + 0.025),
            (lerp(inner_x, outer_x, 0.54), y, z_bot),
            (outer_x * 0.94, y, lerp(z_bot, z_mid, 0.48)),
            (outer_x, y, z_mid + 0.04),
            (outer_x * 0.96, y, z_top - 0.012),
            (lerp(inner_x, outer_x, 0.46), y, z_top + 0.008),
            (inner_x, y, z_top - 0.008),
        ]
        p_grid.append([bm_pod.verts.new(Vector(p)) for p in pts])

    pr, pc = len(p_grid), len(p_grid[0])
    for r in range(pr - 1):
        for c in range(pc - 1):
            bm_pod.faces.new((p_grid[r][c], p_grid[r + 1][c], p_grid[r + 1][c + 1], p_grid[r][c + 1]))

    # Recessed concave radiator mouth cavity at front of sidepod (tucks smoothly inward -> NO sticking out box!)
    front_r = p_grid[-1]
    inlet_ring = []
    for c in range(pc):
        co = front_r[c].co
        # Top overbite lip stays forward; lower lip tucks cleanly backward by 14 cm!
        dy = -0.14 if c <= 2 else -0.055 if c == 3 else -0.025
        inlet_ring.append(bm_pod.verts.new(Vector((lerp(co.x, 0.45, 0.22), co.y + dy, lerp(co.z, 0.43, 0.18)))))
    for c in range(pc - 1):
        bm_pod.faces.new((front_r[c], inlet_ring[c], inlet_ring[c + 1], front_r[c + 1]))

    back_r = p_grid[0]
    back_c = bm_pod.verts.new(Vector((0.18, -1.50, 0.17)))
    for c in range(pc - 1):
        bm_pod.faces.new((back_r[c + 1], back_c, back_r[c]))

    bm_pod.edges.ensure_lookup_table()
    for r in range(pr - 1):
        for col, w in [(1, 0.55), (4, 0.78)]:
            e = bm_pod.edges.get((p_grid[r][col], p_grid[r + 1][col]))
            if e is not None:
                e[pod_crease] = w

    finish_object("f1_sidepods_body", bm_pod, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.4)

    # Strictly RECESSED dark radiator cores & overhead airbox intake mouth (tucked cleanly inside sidepod lip!)
    bm_rad = bmesh.new()
    add_box(bm_rad, (0.415, 0.445, 0.430), (0.23, 0.07, 0.110), (0.0, 0.0, -0.10))
    add_box(bm_rad, (0.0, -0.355, 0.855), (0.138, 0.10, 0.105))
    add_box(bm_rad, (0.0, -2.26, 0.295), (0.125, 0.34, 0.150), bevel=0.012)
    finish_object("f1_intakes_dark", bm_rad, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # 1C. Carbon Aero Package: Multi-Element Front Wing, Venturi Floor, Tapered Shark Fin,
    #     Halo Hoop, T-Cam, Curved DRS Rear Wing, Beam Wing & Diffuser
    bm_aero = bmesh.new()
    bm_flap_paint = bmesh.new()

    # A. Multi-Element Swept Front Wing (4 stacked airfoils)
    add_cambered_wing(
        bm_aero, 0.0, 0.935, y_center=2.66, z_center=0.088, chord=0.22, aoa_deg=6.0,
        sweep_y=-0.22, dihedral_z=0.025, arch_z=-0.015, taper=0.88, span_segs=10,
    )
    add_cambered_wing(
        bm_aero, 0.07, 0.935, y_center=2.50, z_center=0.132, chord=0.145, aoa_deg=15.0,
        sweep_y=-0.20, dihedral_z=0.030, taper=0.84, span_segs=10, cap_start=True,
    )
    add_cambered_wing(
        bm_flap_paint, 0.09, 0.935, y_center=2.39, z_center=0.182, chord=0.125, aoa_deg=24.0,
        sweep_y=-0.18, dihedral_z=0.036, taper=0.78, span_segs=10, cap_start=True,
    )
    add_cambered_wing(
        bm_aero, 0.13, 0.935, y_center=2.31, z_center=0.232, chord=0.095, aoa_deg=32.0,
        sweep_y=-0.16, dihedral_z=0.042, taper=0.72, span_segs=10, cap_start=True,
    )
    add_extruded_plate_x(bm_aero, [(2.72, 0.09), (2.52, 0.09), (2.48, 0.21), (2.68, 0.20)], 0.068, 0.008)
    # Sculpted curved 2026 F1 front wing endplate
    add_extruded_plate_x(
        bm_aero,
        [(2.56, 0.088), (2.22, 0.095), (2.13, 0.245), (2.22, 0.325), (2.38, 0.315), (2.53, 0.195)],
        0.942,
        0.008,
    )
    add_box(bm_aero, (0.962, 2.34, 0.205), (0.038, 0.26, 0.011), (0.18, -0.14, 0.0), bevel=0.003)

    # B. Ground-Effect Venturi Floor (subtle cambered floor edge + 3 swept Venturi fences)
    fl_stations = [
        (-1.82, 0.56), (-1.45, 0.66), (-0.95, 0.74), (-0.20, 0.78), (+0.52, 0.78), (+0.86, 0.68), (+1.02, 0.38),
    ]
    top_v, bot_v, mid_t, in_t, in_b = [], [], [], [], []
    for (fy, fx) in fl_stations:
        top_v.append(bm_aero.verts.new(Vector((fx, fy, floor_z + 0.032))))
        bot_v.append(bm_aero.verts.new(Vector((fx, fy, floor_z))))
        mid_t.append(bm_aero.verts.new(Vector((fx * 0.75, fy, floor_z + 0.022))))
        in_t.append(bm_aero.verts.new(Vector((0.0, fy, floor_z + 0.022))))
        in_b.append(bm_aero.verts.new(Vector((0.0, fy, floor_z))))
    for i in range(len(fl_stations) - 1):
        bm_aero.faces.new((in_t[i], mid_t[i], mid_t[i + 1], in_t[i + 1]))
        bm_aero.faces.new((mid_t[i], top_v[i], top_v[i + 1], mid_t[i + 1]))
        bm_aero.faces.new((bot_v[i], in_b[i], in_b[i + 1], bot_v[i + 1]))
        bm_aero.faces.new((top_v[i], bot_v[i], bot_v[i + 1], top_v[i + 1]))
    # Floor edge scroll wing & 3 tapered Venturi tunnel fences
    add_box(bm_aero, (0.785, -0.15, floor_z + 0.048), (0.034, 1.48, 0.036), (0.0, 0.28, 0.0), bevel=0.004)
    for fi, fx in enumerate([0.38, 0.55, 0.71]):
        add_extruded_plate_x(
            bm_aero,
            [(0.96 - fi * 0.06, floor_z + 0.01), (0.48 - fi * 0.04, floor_z + 0.01), (0.50 - fi * 0.04, 0.24 - fi * 0.02), (0.88 - fi * 0.06, 0.17 - fi * 0.02)],
            fx,
            0.006,
        )
    # Rear Venturi diffuser + 3 strakes per side
    add_box(bm_aero, (0.29, -2.06, 0.165), (0.58, 0.62, 0.020), (-0.34, 0.0, 0.0), bevel=0.004)
    for fx in [0.16, 0.34, 0.52]:
        add_extruded_plate_x(
            bm_aero,
            [(-1.76, floor_z + 0.01), (-2.34, 0.12), (-2.38, 0.295), (-1.86, 0.22)],
            fx,
            0.007,
        )

    # C. Flush Sidepod Cooling Louver Slats following exact curved downwash slope!
    for li in range(5):
        ly = -0.06 - li * 0.16
        lz = pod_top_z(ly) + 0.012
        add_box(bm_aero, (0.42, ly, lz), (0.18, 0.052, 0.009), (0.20, 0.08, 0.0), bevel=0.002)

    # D. Iconic Titanium/Carbon HALO Cockpit Protection Hoop
    add_swept_tube(
        bm_aero,
        [Vector((0.0, 0.64, 0.56)), Vector((0.0, 0.55, 0.68)), Vector((0.0, 0.45, 0.768))],
        radius_x=0.022,
        radius_z=0.026,
        segs=10,
    )
    halo_side = [
        Vector((0.0, 0.45, 0.770)),
        Vector((0.12, 0.41, 0.778)),
        Vector((0.23, 0.30, 0.782)),
        Vector((0.275, 0.12, 0.778)),
        Vector((0.278, -0.08, 0.760)),
        Vector((0.268, -0.26, 0.720)),
    ]
    add_swept_tube(bm_aero, halo_side, radius_x=0.024, radius_z=0.020, segs=10)

    # E. Sleek Tapered Aerodynamic Shark Fin + Overhead T-Cam
    add_extruded_plate_x(
        bm_aero,
        [(-0.48, 0.76), (-1.92, 0.42), (-1.98, 0.62), (-1.40, 0.78), (-0.54, 0.90)],
        0.0,
        0.006,
    )
    add_box(bm_aero, (0.0, -0.44, 0.965), (0.022, 0.085, 0.085), bevel=0.004)
    add_box(bm_aero, (0.0, -0.44, 1.008), (0.285, 0.052, 0.024), bevel=0.005)

    # F. High Twin-Element DRS Rear Wing + Swan-Neck DRS Pylon + Sculpted Sweeping Endplates
    add_cambered_wing(
        bm_aero, 0.0, 0.515, y_center=-2.31, z_center=0.815, chord=0.26, aoa_deg=14.0,
        sweep_y=-0.025, arch_z=-0.018, taper=0.94, span_segs=10,
    )
    add_cambered_wing(
        bm_flap_paint, 0.0, 0.515, y_center=-2.44, z_center=0.925, chord=0.145, aoa_deg=34.0,
        sweep_y=-0.020, taper=0.94, span_segs=10,
    )
    add_cambered_wing(
        bm_aero, 0.08, 0.495, y_center=-2.26, z_center=0.415, chord=0.18, aoa_deg=18.0,
        sweep_y=-0.02, taper=0.92, span_segs=8, cap_start=True,
    )
    add_extruded_plate_x(
        bm_aero,
        [(-1.92, 0.36), (-2.24, 0.79), (-2.38, 0.87), (-2.34, 0.78), (-2.04, 0.36)],
        0.0,
        0.010,
    )
    add_box(bm_aero, (0.0, -2.35, 0.885), (0.044, 0.165, 0.058), bevel=0.010)
    # Sculpted 2026 F1 sweeping curved endplate (tapered waist, curved upper wing lip!)
    add_extruded_plate_x(
        bm_aero,
        [(-2.18, 0.36), (-2.38, 0.36), (-2.46, 0.68), (-2.52, 0.945), (-2.38, 0.975), (-2.18, 0.935), (-2.12, 0.76), (-2.16, 0.56)],
        0.520,
        0.008,
    )

    # G. Aerodynamic Side Wing Mirrors
    add_swept_tube(
        bm_aero,
        [Vector((0.28, 0.36, 0.60)), Vector((0.46, 0.36, 0.62)), Vector((0.58, 0.34, 0.65))],
        radius_x=0.009,
        radius_z=0.016,
        segs=6,
    )
    add_box(bm_flap_paint, (0.61, 0.34, 0.665), (0.115, 0.082, 0.048), (0.0, 0.0, -0.16), bevel=0.014)

    finish_object("f1_carbon_aero", bm_aero, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.2)
    finish_object("f1_wing_flaps_paint", bm_flap_paint, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0, uv_scale=0.5)

    # 1D. Exposed Suspension
    build_exposed_suspension(bp, chassis, mats, include_rear=True)

    # 1E. Wind Deflector Glass, Rain LED, Nose Sensors, Hollow Exhaust & Crest
    bm_glass = bmesh.new()
    g_segs = 10
    g_bot, g_top = [], []
    for i in range(g_segs + 1):
        t = i / g_segs
        a = lerp(0.0, math.pi * 0.48, t)
        gx = math.sin(a) * 0.255
        gy = 0.34 + math.cos(a) * 0.275
        g_bot.append(bm_glass.verts.new(Vector((gx, gy, 0.605))))
        g_top.append(bm_glass.verts.new(Vector((gx * 0.94, gy - 0.035, 0.675 - 0.015 * t))))
    for i in range(g_segs):
        bm_glass.faces.new((g_bot[i], g_bot[i + 1], g_top[i + 1], g_top[i]))
    add_box(bm_glass, (0.12, -0.412, 1.008), (0.038, 0.010, 0.018))
    finish_object("f1_cockpit_aeroscreen_glass", bm_glass, mats["glass"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    add_box(bm_tl, (0.0, -2.435, 0.295), (0.056, 0.018, 0.115), bevel=0.004)
    add_box(bm_tl, (0.520, -2.495, 0.72), (0.014, 0.014, 0.22), bevel=0.003)
    finish_object("f1_rain_taillights", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    bm_hl = bmesh.new()
    add_box(bm_hl, (0.0, 2.795, 0.175), (0.032, 0.012, 0.012), bevel=0.002)
    add_box(bm_hl, (0.0, 0.38, 0.618), (0.095, 0.010, 0.010))
    finish_object("f1_sensor_leds", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_ch = bmesh.new()
    add_hollow_exhaust_pipe(bm_ch, 0.0, -2.05, -2.37, 0.390, 0.046, 0.038, segs=18)
    add_swept_tube(
        bm_ch,
        [Vector((0.0, 1.56, 0.45)), Vector((0.0, 1.56, 0.56)), Vector((0.0, 1.66, 0.56))],
        radius_x=0.005,
        radius_z=0.005,
        segs=6,
    )
    finish_object("f1_exhaust_pitot", bm_ch, mats["chromeTrim"], chassis, mirror_x=False, subsurf=0)

    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.58, 0.245), (0.045, 0.060, 0.008), (-0.18, 0.0, 0.0), bevel=0.002)
    finish_object("f1_crest_badge", bm_bg, mats["badgeYellow"], chassis, mirror_x=False, subsurf=0)

    # 1F. Cockpit Interior & F1 Butterfly `STEER`
    bm_int = bmesh.new()
    add_box(bm_int, (0.0, -0.02, 0.25), (0.34, 0.52, 0.075), (-0.28, 0.0, 0.0), bevel=0.018)
    add_box(bm_int, (0.0, -0.22, 0.47), (0.32, 0.085, 0.40), (-0.52, 0.0, 0.0), bevel=0.020)
    add_box(bm_int, (0.0, -0.30, 0.65), (0.24, 0.14, 0.12), (-0.15, 0.0, 0.0), bevel=0.020)
    add_box(bm_int, (0.20, -0.10, 0.59), (0.065, 0.36, 0.11), bevel=0.015)
    finish_object("f1_cockpit_seat", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.085, -0.15, 0.49), (0.042, 0.024, 0.34), (-0.52, 0.0, 0.0), bevel=0.004)
    finish_object("f1_harness_trim", bm_acc, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    steer_node = make_empty("STEER", chassis, loc=(0.0, 0.31, 0.545))
    steer_node.rotation_euler = (math.radians(-16.0), 0.0, 0.0)
    bm_st = bmesh.new()
    add_box(bm_st, (0.0, 0.0, 0.0), (0.21, 0.026, 0.125), bevel=0.008)
    add_box(bm_st, (-0.122, -0.006, 0.0), (0.036, 0.036, 0.145), bevel=0.012)
    add_box(bm_st, (+0.122, -0.006, 0.0), (0.036, 0.036, 0.145), bevel=0.012)
    finish_object("f1_steer_butterfly", bm_st, mats["carbonTrim"], steer_node, subsurf=0)
    bm_st_dials = bmesh.new()
    for dx in (-0.05, 0.0, +0.05):
        add_box(bm_st_dials, (dx, -0.016, -0.028), (0.018, 0.010, 0.018), bevel=0.003)
    finish_object("f1_steer_dials", bm_st_dials, mats["badgeYellow"], steer_node, subsurf=0)


# ===========================================================================
# ARCHETYPE 2: SARTHE-963 LMDh PROTOTYPE (`lemans-lmdh-proto`)
# ===========================================================================
def build_lemans_lmdh(
    bp: dict[str, Any],
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    wh = bp["wheels"]
    f_ax = dims["frontAxleY"]
    r_ax = dims["rearAxleY"]
    f_r = wh["frontTireRadiusM"]
    r_r = wh["rearTireRadiusM"]
    f_arch_r = f_r + 0.032
    r_arch_r = r_r + 0.034
    floor_z = dims["floorZ"]

    def arch_z(y: float, ax: float, hz: float, ar: float) -> tuple[float, float]:
        dy = y - ax
        if abs(dy) < ar * 0.992:
            return hz + math.sqrt(max(0.0, ar * ar - dy * dy)), 1.0
        return floor_z + 0.02, 0.0

    def pontoon_hw(y: float) -> float:
        nose_t = 1.0 - 0.14 * (smoothstep(2.00, 2.51, y) ** 1.7)
        tail_t = 1.0 - 0.06 * (smoothstep(-2.05, -2.46, y) ** 1.4)
        f_bump = 0.072 * gauss(y, f_ax, 0.56)
        r_bump = 0.088 * gauss(y, r_ax + 0.05, 0.65)
        waist = -0.068 * gauss(y, 0.02, 0.55)
        return clamp((0.920 + f_bump + r_bump + waist) * nose_t * tail_t, 0.72, 0.995)

    def pontoon_crest_z(y: float) -> float:
        nose_drop = lerp(0.24, 0.715, smoothstep(2.51, 1.68, y) ** 0.72)
        f_bulb = 0.048 * gauss(y, f_ax - 0.06, 0.42)
        side_dip = -0.058 * gauss(y, 0.05, 0.52)
        r_haunch = 0.088 * gauss(y, r_ax + 0.08, 0.62)
        tail_taper = -0.045 * smoothstep(-1.95, -2.46, y)
        return nose_drop + f_bulb + side_dip + r_haunch + tail_taper

    def center_valley_z(y: float) -> float:
        if y >= 0.92:
            t = smoothstep(2.51, 0.92, y)
            return lerp(0.185, 0.575, t ** 0.85) - 0.035 * gauss(y, 1.75, 0.36)
        elif y >= -0.95:
            return lerp(0.575, 0.685, smoothstep(0.92, -0.95, y))
        else:
            return lerp(0.70, 0.60, smoothstep(-0.95, -2.46, y))

    def pontoon_top_surface_z(x: float, y: float) -> float:
        """Exact analytical surface height of the front pontoon skin at (x, y) for flush lamps & louvers!"""
        hw = pontoon_hw(y)
        sh_z = pontoon_crest_z(y)
        ctr_z = center_valley_z(y)
        xf = clamp(abs(x) / max(0.35, hw), 0.0, 1.0)
        if xf >= 0.74:
            t = (xf - 0.74) / 0.26
            return lerp(sh_z + 0.012, sh_z - 0.010, t)
        elif xf >= 0.48:
            t = (xf - 0.48) / 0.26
            return lerp(lerp(sh_z, ctr_z, 0.78), sh_z + 0.012, t)
        else:
            t = xf / 0.48
            return lerp(ctr_z + 0.022, lerp(sh_z, ctr_z, 0.78), t)

    # 2A. Class-A SubD Full-Width Twin-Pontoon LMDh Body Shell
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.44, -2.32, -2.14, -1.98,
        -1.95, -1.85, -1.72, -1.58, -1.44, -1.31, -1.20,
        -1.02, -0.76, -0.44, -0.10, +0.24, +0.58, +0.88, +1.08,
        +1.19, +1.29, +1.42, +1.56, +1.70, +1.83, +1.93,
        +2.08, +2.24, +2.38, +2.48,
    ]
    grid = []
    for y in y_stations:
        hw = pontoon_hw(y)
        sh_z = pontoon_crest_z(y)
        ctr_z = center_valley_z(y)

        fz, in_f = arch_z(y, f_ax, f_r, f_arch_r)
        rz, in_r = arch_z(y, r_ax, r_r, r_arch_r)
        if in_f > 0.5:
            sill_z = max(floor_z + 0.02, fz)
            flare = 0.016
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.02, rz)
            flare = 0.018
        else:
            rear_cut = 0.24 * smoothstep(-2.02, -2.44, y)
            sill_z = floor_z + 0.024 + rear_cut
            flare = 0.0

        undercut = -0.145 * gauss(y, 0.02, 0.54) * (1.0 - max(in_f, in_r))
        is_nose = smoothstep(2.24, 2.48, y)
        z_span = max(0.08, sh_z - sill_z)
        x_out = hw + flare

        p0 = (max(0.0, x_out - 0.065), y, sill_z + 0.008)
        p1 = (max(0.0, x_out - 0.010), y, sill_z)
        p2 = (max(0.0, x_out + undercut * 0.72), y, sill_z + z_span * 0.24)
        p3 = (max(0.0, hw + undercut * 1.00), y, sill_z + z_span * 0.52)
        p4 = (max(0.0, hw + 0.008 + undercut * 0.28), y, sill_z + z_span * 0.78)
        p5 = (max(0.0, hw - 0.045), y, sh_z - 0.010)
        p6 = (max(0.0, hw * 0.74), y, sh_z + 0.012)
        if y > 0.92:
            p7 = (max(0.0, hw * 0.48), y, lerp(sh_z, ctr_z, 0.78))
            p8 = (max(0.0, hw * 0.24), y, ctr_z + 0.012)
            p9 = (0.0, y, ctr_z + 0.022)
        elif y > -1.02:
            p7 = (max(0.0, hw * 0.54), y, sh_z - 0.045)
            p8 = (max(0.0, hw * 0.44), y, 0.56)
            p9 = (0.0, y, 0.22)
        else:
            p7 = (max(0.0, hw * 0.50), y, lerp(sh_z, ctr_z, 0.68))
            p8 = (max(0.0, hw * 0.22), y, ctr_z + 0.028)
            p9 = (0.0, y, ctr_z + 0.045)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        if is_nose > 0.1:
            pts = [(x, y - 0.10 * is_nose * ((x / max(0.35, hw)) ** 1.8), z) for (x, _, z) in pts]
        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    nr, nc = len(grid), len(grid[0])
    for r in range(nr - 1):
        for c in range(nc - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    last_r = grid[-1]
    nose_wrap = []
    for c in range(nc):
        p = last_r[c].co
        nx = p.x * 0.96 if c < nc - 1 else 0.0
        nose_wrap.append(bm_body.verts.new(Vector((nx, p.y + (0.028 if c >= 5 else -0.02), max(floor_z + 0.02, p.z - 0.02)))))
    for c in range(nc - 1):
        bm_body.faces.new((last_r[c], nose_wrap[c], nose_wrap[c + 1], last_r[c + 1]))

    first_r = grid[0]
    tail_wrap = []
    for c in range(nc):
        p = first_r[c].co
        tx = p.x * 0.92 if c < nc - 1 else 0.0
        tail_wrap.append(bm_body.verts.new(Vector((tx, p.y - 0.022, lerp(p.z, 0.54, 0.14)))))
    for c in range(nc - 1):
        bm_body.faces.new((tail_wrap[c], first_r[c], first_r[c + 1], tail_wrap[c + 1]))

    bm_body.edges.ensure_lookup_table()
    for r in range(nr - 1):
        for col, w in [(1, 0.72), (5, 0.55), (6, 0.38)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = w

    finish_object("lmdh_pontoon_body", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.35)

    # 2B. Narrow Teardrop Fighter-Jet Bubble Canopy + Seamless Dorsal Scoop + Tall Vertical Shark Fin
    def canopy_pt(u: float, v: float) -> Vector:
        y = lerp(-1.24, 1.12, u)
        base_hw = 0.535 * (1.0 - 0.32 * smoothstep(0.32, 1.12, y) ** 1.35) * (
            1.0 - 0.58 * smoothstep(-0.22, -1.24, y) ** 1.25
        )
        roof_hw = base_hw * 0.58
        z_belt = lerp(0.66, 0.53, smoothstep(-1.24, 1.12, y))
        if y >= 0.08:
            tf = clamp((y - 0.08) / (1.12 - 0.08), 0.0, 1.0)
            z_roof = lerp(1.045, 0.53, tf ** 1.55)
        else:
            tr = clamp((0.08 - y) / (0.08 - (-1.24)), 0.0, 1.0)
            z_roof = lerp(1.045, 0.675, tr ** 1.22)

        if v <= 0.64:
            tv = v / 0.64
            x = lerp(base_hw, roof_hw, tv ** 1.12)
            z = lerp(z_belt, z_roof - 0.036, math.sin(tv * math.pi * 0.5) ** 0.90)
        else:
            tv = (v - 0.64) / 0.36
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_roof - 0.036, z_roof, math.sin(tv * math.pi * 0.5)) + 0.012 * math.sin(tv * math.pi)
        y_wrap = y + 0.14 * (1.0 - (x / max(0.18, base_hw)) ** 2) * smoothstep(0.18, 1.12, y)
        return Vector((x, y_wrap, z))

    bm_glass = bmesh.new()
    u_s, v_s = 14, 8
    g_grid = []
    for iu in range(u_s + 1):
        u = iu / u_s
        row = []
        for iv in range(v_s + 1):
            v = iv / v_s
            p = canopy_pt(u, v)
            if iv >= 6 and 0.34 <= u <= 0.68:
                p.z -= 0.008
            row.append(bm_glass.verts.new(p))
        g_grid.append(row)
    for iu in range(u_s):
        for iv in range(v_s):
            bm_glass.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("lmdh_canopy_glass", bm_glass, mats["glass"], chassis, mirror_x=True, subsurf=max(1, subdiv - 1))

    # Painted Roof Crown + Integrated Dorsal Scoop + Tall Vertical Shark Fin
    bm_roof = bmesh.new()
    ru_vals = [lerp(0.06, 0.66, i / 10) for i in range(11)]
    rv_vals = [lerp(0.62, 1.00, j / 5) for j in range(6)]
    r_grid = []
    for u in ru_vals:
        row = []
        for v in rv_vals:
            p = canopy_pt(u, v)
            p.z += 0.009
            scoop = 0.052 * gauss(u, 0.42, 0.11) * smoothstep(0.68, 0.96, v)
            p.z += scoop
            row.append(bm_roof.verts.new(p))
        r_grid.append(row)
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))
    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.022)

    # Tall Vertical LMDh Aerodynamic Shark Fin anchored seamlessly into the dorsal scoop!
    add_extruded_plate_x(
        bm_roof,
        [(-0.22, 0.72), (-2.24, 0.62), (-2.30, 0.945), (-0.28, 1.028)],
        0.0,
        0.011,
    )
    finish_object("lmdh_roof_sharkfin_body", bm_roof, mats["bodyPaint"], chassis, mirror_x=True, subsurf=1, uv_scale=0.4)

    bm_pil = bmesh.new()
    a_pts = [canopy_pt(lerp(0.92, 0.64, k / 7.0), lerp(0.05, 0.65, k / 7.0)) + Vector((0.006, 0.0, 0.005)) for k in range(8)]
    add_swept_tube(bm_pil, a_pts, radius_x=0.020, radius_z=0.018, segs=8)
    b_pts = [canopy_pt(lerp(0.08, 0.92, k / 10.0), 0.03) + Vector((0.006, 0.0, 0.004)) for k in range(11)]
    add_swept_tube(bm_pil, b_pts, radius_x=0.014, radius_z=0.014, segs=6)
    finish_object("lmdh_canopy_pillars", bm_pil, mats["carbonTrim"], chassis, mirror_x=True, subsurf=1)

    # 2C. Bold Carbon Endurance Aero: Front Splitter, Diveplanes, Low Rocker Fins,
    #     Flush Top Wheel-Arch Louver Vents, Massive Swan-Neck Rear Wing & Venturi Diffuser
    bm_aero = bmesh.new()

    sp_u = 10
    top_r, bot_r, b_top, b_bot = [], [], [], []
    for i in range(sp_u + 1):
        t = i / sp_u
        x = lerp(0.0, 0.965, t)
        yf = 2.540 - 0.16 * (t ** 1.8)
        yb = 1.92
        zb = floor_z
        zt = zb + 0.026
        top_r.append(bm_aero.verts.new(Vector((x, yf, zt))))
        bot_r.append(bm_aero.verts.new(Vector((x, yf, zb))))
        b_top.append(bm_aero.verts.new(Vector((x, yb, zt))))
        b_bot.append(bm_aero.verts.new(Vector((x, yb, zb))))
    for i in range(sp_u):
        bm_aero.faces.new((b_top[i], top_r[i], top_r[i + 1], b_top[i + 1]))
        bm_aero.faces.new((bot_r[i], b_bot[i], b_bot[i + 1], bot_r[i + 1]))
        bm_aero.faces.new((top_r[i], bot_r[i], bot_r[i + 1], top_r[i + 1]))
    add_extruded_plate_x(bm_aero, [(2.38, floor_z), (1.96, floor_z), (1.98, 0.21), (2.28, 0.165)], 0.970, 0.008)
    add_box(bm_aero, (0.945, 2.16, 0.31), (0.075, 0.30, 0.011), (0.18, -0.22, -0.10), bevel=0.003)

    # Sculpted Carbon Side Skirts + Sleek Low Sidepod Bargeboard Fin (clean, low-profile!)
    add_box(bm_aero, (0.865, 0.0, floor_z + 0.018), (0.24, 2.38, 0.028), bevel=0.004)
    add_extruded_plate_x(bm_aero, [(1.12, floor_z + 0.02), (0.64, floor_z + 0.02), (0.68, 0.22), (1.06, 0.17)], 0.940, 0.007)

    # Crisp Flush Top Wheel-Arch Regulation Louver Vents sitting cleanly ON TOP of front & rear pontoons!
    for li in range(5):
        ly_f = f_ax + 0.16 - li * 0.088
        zf = pontoon_top_surface_z(0.75, ly_f) + 0.014
        add_box(bm_aero, (0.75, ly_f, zf), (0.25, 0.044, 0.011), (0.22, 0.0, 0.0), bevel=0.002)
        ly_r = r_ax + 0.16 - li * 0.088
        zr = pontoon_top_surface_z(0.77, ly_r) + 0.014
        add_box(bm_aero, (0.77, ly_r, zr), (0.23, 0.044, 0.011), (0.22, 0.0, 0.0), bevel=0.002)

    # Massive Full-Width Swan-Neck Endurance Rear Wing + Sleek Tapered Endplates
    add_cambered_wing(
        bm_aero, 0.0, 0.960, y_center=-2.36, z_center=0.925, chord=0.285, aoa_deg=12.0,
        sweep_y=-0.035, dihedral_z=0.015, taper=0.95, span_segs=12,
    )
    swan_pts = [
        Vector((0.265, -1.90, 0.66)),
        Vector((0.265, -2.08, 0.85)),
        Vector((0.265, -2.20, 0.985)),
        Vector((0.265, -2.31, 0.992)),
        Vector((0.265, -2.35, 0.945)),
    ]
    add_swept_tube(bm_aero, swan_pts, radius_x=0.014, radius_z=0.036, segs=8)
    # Sculpted curved endurance rear wing endplates
    add_extruded_plate_x(
        bm_aero,
        [(-2.12, 0.56), (-2.42, 0.55), (-2.505, 0.975), (-2.38, 1.005), (-2.16, 0.975), (-2.09, 0.78)],
        0.966,
        0.009,
    )

    # Huge Venturi Rear Diffuser Tunnels (4 vertical strakes per side!)
    add_box(bm_aero, (0.44, -2.18, 0.175), (0.88, 0.58, 0.022), (-0.28, 0.0, 0.0), bevel=0.004)
    for fx in [0.16, 0.38, 0.60, 0.82]:
        add_extruded_plate_x(
            bm_aero,
            [(-1.88, floor_z + 0.01), (-2.44, 0.125), (-2.48, 0.335), (-1.96, 0.285)],
            fx,
            0.008,
        )

    # Endurance Side Mirrors on front pontoon stalks
    add_swept_tube(
        bm_aero,
        [Vector((0.68, 0.86, 0.62)), Vector((0.80, 0.84, 0.72)), Vector((0.88, 0.82, 0.77))],
        radius_x=0.011,
        radius_z=0.020,
        segs=6,
    )
    add_box(bm_aero, (0.91, 0.82, 0.785), (0.115, 0.095, 0.056), (0.0, 0.0, -0.14), bevel=0.018)

    finish_object("lmdh_carbon_aero", bm_aero, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.1)

    # 2D. Underbody, Watertight Wheel-Well Liners, Flush Contoured Headlight Bezels & Recessed Rear Fascia
    bm_ub = bmesh.new()
    add_box(bm_ub, (0.44, 0.0, floor_z + 0.014), (0.88, 4.25, 0.030))
    add_box(bm_ub, (0.34, 2.34, 0.155), (0.68, 0.16, 0.14))
    add_box(bm_ub, (0.72, -0.58, 0.42), (0.16, 0.32, 0.28), (0.0, 0.0, 0.12))
    add_box(bm_ub, (0.0, -0.16, 1.030), (0.115, 0.09, 0.048))
    add_box(bm_ub, (0.45, -2.415, 0.50), (0.90, 0.06, 0.34))

    # Watertight cylindrical wheel-well inner liners
    arch_faces = []
    for (ax_y, hz, ar, xin, xout) in [
        (f_ax, f_r, f_arch_r + 0.008, 0.56, 0.945),
        (r_ax, r_r, r_arch_r + 0.008, 0.54, 0.955),
    ]:
        segs = 22
        in_r, out_r = [], []
        for s in range(segs + 1):
            ang = lerp(-0.22, math.pi + 0.22, s / segs)
            wy = ax_y + math.cos(ang) * ar
            wz = clamp(hz + math.sin(ang) * ar, floor_z, pontoon_crest_z(wy) - 0.025)
            in_r.append(bm_ub.verts.new(Vector((xin, wy, wz))))
            out_r.append(bm_ub.verts.new(Vector((xout, wy, wz))))
        for s in range(segs):
            arch_faces.append(bm_ub.faces.new((in_r[s], in_r[s + 1], out_r[s + 1], out_r[s])))
        hub_v = bm_ub.verts.new(Vector((xin, ax_y, hz)))
        for s in range(segs):
            bm_ub.faces.new((hub_v, in_r[s], in_r[s + 1]))
    bmesh.ops.solidify(bm_ub, geom=arch_faces, thickness=0.014)

    # Flush-contoured dark headlight bezel hugging the EXACT curved front pontoon skin (NO protruding cube!)
    hl_stations = [
        (0.56, 2.34, 0.044, 0.004),
        (0.66, 2.26, 0.050, 0.000),
        (0.76, 2.15, 0.046, -0.010),
        (0.83, 2.02, 0.026, -0.022),
    ]
    hl_in, hl_out = [], []
    for (cx, cy, hw_l, z_adj) in hl_stations:
        zi = pontoon_top_surface_z(cx - hw_l, cy) + 0.004 + z_adj
        zo = pontoon_top_surface_z(cx + hw_l, cy) + 0.002 + z_adj
        hl_in.append(bm_ub.verts.new(Vector((cx - hw_l, cy, zi))))
        hl_out.append(bm_ub.verts.new(Vector((cx + hw_l, cy, zo))))
    for k in range(len(hl_stations) - 1):
        bm_ub.faces.new((hl_in[k], hl_out[k], hl_out[k + 1], hl_in[k + 1]))

    finish_object("lmdh_underbody_liners", bm_ub, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # 2E. Flush Twin-Blade Endurance LED Headlights, Full-Width Rear LED Blade,
    #     Curved Crimson Racing Accents & Hollow Titanium Exhausts
    bm_hl = bmesh.new()
    # Twin razor-sharp flush endurance LED blades hugging the exact front pontoon curve!
    for offset_x in (-0.018, +0.020):
        pts = [
            Vector((cx + offset_x, cy, pontoon_top_surface_z(cx + offset_x, cy) + 0.010 + z_adj))
            for (cx, cy, _, z_adj) in hl_stations
        ]
        add_swept_tube(bm_hl, pts, radius_x=0.009, radius_z=0.007, segs=8)
    finish_object("lmdh_endurance_headlights", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    tl_pts = [Vector((lerp(0.0, 0.90, i / 8.0), -2.452 + 0.03 * ((i / 8.0) ** 2), 0.625)) for i in range(9)]
    add_swept_tube(bm_tl, tl_pts, radius_x=0.011, radius_z=0.014, segs=8)
    add_box(bm_tl, (0.968, -2.495, 0.78), (0.015, 0.015, 0.24), bevel=0.003)
    finish_object("lmdh_fullwidth_taillight", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Flush Curved Crimson Endurance Accents (shark fin crest, exact-curved front splitter lip, sidepod stripe)
    bm_acc = bmesh.new()
    add_extruded_plate_x(bm_acc, [(-0.28, 1.00), (-2.29, 0.915), (-2.30, 0.952), (-0.28, 1.036)], 0.0, 0.012)
    # Exact-curved front splitter crimson accent trim (follows splitter formula cleanly!)
    sp_lip_pts = [Vector((lerp(0.0, 0.95, i / 10.0), 2.544 - 0.16 * ((i / 10.0) ** 1.8), floor_z + 0.020)) for i in range(11)]
    add_swept_tube(bm_acc, sp_lip_pts, radius_x=0.008, radius_z=0.008, segs=6)
    # Crisp flush sidepod crimson livery flash
    add_box(bm_acc, (0.875, 0.02, 0.34), (0.020, 1.24, 0.032), (0.0, 0.0, 0.02), bevel=0.004)
    finish_object("lmdh_crimson_accents", bm_acc, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    # Dual Hollow-Bore Rear Titanium Exhausts + Yellow Nose Class Crest
    bm_ch = bmesh.new()
    add_hollow_exhaust_pipe(bm_ch, 0.28, -2.18, -2.48, 0.44, 0.046, 0.037, segs=18)
    finish_object("lmdh_titanium_exhausts", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.38, center_valley_z(2.38) + 0.028), (0.054, 0.066, 0.009), (-0.26, 0.0, 0.0), bevel=0.002)
    finish_object("lmdh_nose_badge", bm_bg, mats["badgeYellow"], chassis, mirror_x=False, subsurf=0)

    # 2F. Endurance Cockpit Tub & Yoke `STEER`
    bm_int = bmesh.new()
    add_box(bm_int, (0.0, 0.52, 0.56), (0.76, 0.28, 0.12), (0.14, 0.0, 0.0), bevel=0.020)
    add_box(bm_int, (-0.16, 0.02, 0.30), (0.38, 0.48, 0.08), (-0.16, 0.0, 0.0), bevel=0.020)
    add_box(bm_int, (-0.16, -0.26, 0.56), (0.36, 0.09, 0.48), (-0.40, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.0, -0.46, 0.46), (0.82, 0.08, 0.48), bevel=0.015)
    finish_object("lmdh_cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=False, subsurf=0)

    steer_node = make_empty("STEER", chassis, loc=(-0.16, 0.34, 0.625))
    steer_node.rotation_euler = (math.radians(-18.0), 0.0, 0.0)
    bm_st = bmesh.new()
    add_box(bm_st, (0.0, 0.0, 0.0), (0.22, 0.028, 0.125), bevel=0.008)
    add_box(bm_st, (-0.125, -0.006, 0.0), (0.036, 0.036, 0.145), bevel=0.012)
    add_box(bm_st, (+0.125, -0.006, 0.0), (0.036, 0.036, 0.145), bevel=0.012)
    finish_object("lmdh_steer_yoke", bm_st, mats["carbonTrim"], steer_node, subsurf=0)


# ===========================================================================
# ARCHETYPE 3: MONO-R SINGLE-SEAT TRACK MISSILE (`mono-track-r`)
# ===========================================================================
def build_mono_track(
    bp: dict[str, Any],
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    subdiv: int,
) -> None:
    dims = bp["dimensions"]
    wh = bp["wheels"]
    r_ax = dims["rearAxleY"]
    r_r = wh["rearTireRadiusM"]
    r_arch_r = r_r + 0.032
    floor_z = dims["floorZ"]

    def rear_arch_z(y: float) -> tuple[float, float]:
        dy = y - r_ax
        if abs(dy) < r_arch_r * 0.992:
            return r_r + math.sqrt(max(0.0, r_arch_r * r_arch_r - dy * dy)), 1.0
        return floor_z + 0.02, 0.0

    def mono_hw(y: float) -> float:
        if y >= 0.45:
            t = smoothstep(0.45, 2.04, y)
            return lerp(0.45, 0.135, t ** 0.85)
        elif y >= -0.45:
            t = smoothstep(0.45, -0.45, y)
            return lerp(0.45, 0.68, t ** 1.15)
        else:
            t_tail = smoothstep(-1.58, -1.88, y)
            haunch = 0.895 + 0.025 * gauss(y, r_ax + 0.04, 0.36)
            t_in = smoothstep(-0.45, -0.92, y)
            return lerp(0.68, haunch, t_in ** 0.85) * (1.0 - 0.18 * (t_tail ** 1.4))

    def mono_shoulder_z(y: float) -> float:
        if y >= 0.45:
            t = smoothstep(2.04, 0.45, y)
            return lerp(0.245, 0.685, t ** 0.78)
        elif y >= -0.45:
            return lerp(0.685, 0.755, smoothstep(0.45, -0.45, y))
        else:
            return 0.745 + 0.065 * gauss(y, r_ax + 0.06, 0.42) - 0.06 * smoothstep(-1.55, -1.88, y)

    # 3A. Ultra-Compact Single-Seat Arrow-Like Open-Cockpit Fuselage (SubSurf L2)
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -1.88, -1.78, -1.66,
        -1.60, -1.50, -1.38, -1.26, -1.14, -1.02, -0.91,
        -0.76, -0.56, -0.34, -0.10, +0.16, +0.42,
        +0.68, +0.96, +1.26, +1.56, +1.82, +1.98, +2.04,
    ]
    grid = []
    for y in y_stations:
        hw = mono_hw(y)
        sh_z = mono_shoulder_z(y)
        rz, in_r = rear_arch_z(y)
        if in_r > 0.5:
            sill_z = max(floor_z + 0.02, rz)
            flare = 0.015
        else:
            rear_cut = 0.18 * smoothstep(-1.60, -1.88, y)
            front_lift = 0.055 * smoothstep(1.30, 2.04, y)
            sill_z = floor_z + 0.022 + rear_cut + front_lift
            flare = 0.0

        z_span = max(0.07, sh_z - sill_z)
        x_out = hw + flare
        scallop = -0.065 * gauss(y, -0.58, 0.26) * (1.0 - in_r)
        p0 = (max(0.0, x_out - 0.055), y, sill_z + 0.008)
        p1 = (max(0.0, x_out - 0.008), y, sill_z)
        p2 = (max(0.0, x_out + scallop * 0.60), y, sill_z + z_span * 0.25)
        p3 = (max(0.0, hw + scallop), y, sill_z + z_span * 0.55)
        p4 = (max(0.0, hw + 0.006 + scallop * 0.25), y, sill_z + z_span * 0.82)
        p5 = (max(0.0, hw - 0.032), y, sh_z - 0.008)

        if y > 0.44:
            p6 = (max(0.0, hw * 0.68), y, sh_z + 0.015)
            p7 = (max(0.0, hw * 0.34), y, sh_z + 0.028)
            p8 = (0.0, y, sh_z + 0.034)
        elif y > -0.32:
            p6 = (max(0.0, min(0.32, hw * 0.72)), y, sh_z + 0.014)
            p7 = (max(0.0, min(0.28, hw * 0.62)), y, sh_z - 0.045)
            p8 = (0.0, y, 0.175)
        else:
            deck_z = lerp(0.84, 0.66, smoothstep(-0.32, -1.88, y))
            p6 = (max(0.0, hw * 0.72), y, sh_z + 0.014)
            p7 = (max(0.0, hw * 0.38), y, lerp(sh_z, deck_z, 0.68))
            p8 = (0.0, y, deck_z)

        grid.append([bm_body.verts.new(Vector(p)) for p in [p0, p1, p2, p3, p4, p5, p6, p7, p8]])

    nr, nc = len(grid), len(grid[0])
    for r in range(nr - 1):
        for c in range(nc - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    last_r = grid[-1]
    nose_tip = bm_body.verts.new(Vector((0.0, 2.065, 0.228)))
    for c in range(nc - 1):
        bm_body.faces.new((last_r[c], nose_tip, last_r[c + 1]))

    first_r = grid[0]
    tail_wrap = []
    for c in range(nc):
        p = first_r[c].co
        tx = p.x * 0.90 if c < nc - 1 else 0.0
        tail_wrap.append(bm_body.verts.new(Vector((tx, p.y - 0.02, lerp(p.z, 0.50, 0.15)))))
    for c in range(nc - 1):
        bm_body.faces.new((tail_wrap[c], first_r[c], first_r[c + 1], tail_wrap[c + 1]))

    bm_body.edges.ensure_lookup_table()
    for r in range(nr - 1):
        for col, w in [(1, 0.68), (5, 0.48)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = w

    finish_object("mono_fuselage_body", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.4)

    # 3B. Sculpted Headrest Roll-Hoop Fairing & Sleek Twin Side Air Intake Pods (Seamless!)
    bm_hoop = bmesh.new()
    hoop_y = [-1.32, -1.04, -0.74, -0.48, -0.34, -0.26]
    h_grid = []
    for y in hoop_y:
        t = smoothstep(-1.32, -0.34, y)
        hw_h = lerp(0.055, 0.165, t ** 0.72) * (1.0 - 0.35 * smoothstep(-0.34, -0.26, y))
        z_top = lerp(0.73, 1.078, t ** 0.80) - 0.08 * smoothstep(-0.34, -0.26, y)
        z_bot = lerp(0.70, 0.74, t)
        pts = [
            (hw_h * 1.10, y, z_bot),
            (hw_h, y, lerp(z_bot, z_top, 0.52)),
            (hw_h * 0.68, y, z_top - 0.025),
            (0.0, y, z_top),
        ]
        h_grid.append([bm_hoop.verts.new(Vector(p)) for p in pts])
    for r in range(len(h_grid) - 1):
        for c in range(len(h_grid[0]) - 1):
            bm_hoop.faces.new((h_grid[r][c], h_grid[r + 1][c], h_grid[r + 1][c + 1], h_grid[r][c + 1]))
    front_h = h_grid[-1]
    fh_ctr = bm_hoop.verts.new(Vector((0.0, -0.25, 0.86)))
    for c in range(len(front_h) - 1):
        bm_hoop.faces.new((front_h[c], fh_ctr, front_h[c + 1]))

    # Twin Signature BAC Mono Side Air Intake Pods (smooth 14-seg oval cowls with tucked mouth!)
    pod_y = [-1.06, -0.82, -0.58, -0.38, -0.34]
    ip_grid = []
    pod_segs = 14
    for y in pod_y:
        t = smoothstep(-1.06, -0.34, y)
        cx = lerp(0.30, 0.355, t)
        rx = lerp(0.050, 0.098, t ** 0.72)
        rz = lerp(0.042, 0.084, t ** 0.72)
        cz = lerp(0.75, 0.845, t)
        ring = []
        for s in range(pod_segs):
            a = (2.0 * math.pi * s) / pod_segs
            ring.append(bm_hoop.verts.new(Vector((cx + math.cos(a) * rx, y, cz + math.sin(a) * rz))))
        ip_grid.append(ring)
    for r in range(len(ip_grid) - 1):
        for s in range(pod_segs):
            sn = (s + 1) % pod_segs
            bm_hoop.faces.new((ip_grid[r][s], ip_grid[r][sn], ip_grid[r + 1][sn], ip_grid[r + 1][s]))
    # Tuck front intake rim cleanly inward to form a real hollow duct lip!
    front_lip = ip_grid[-1]
    inner_lip = [bm_hoop.verts.new(Vector((lerp(v.co.x, 0.355, 0.22), v.co.y - 0.05, lerp(v.co.z, 0.845, 0.22)))) for v in front_lip]
    for s in range(pod_segs):
        sn = (s + 1) % pod_segs
        bm_hoop.faces.new((front_lip[s], front_lip[sn], inner_lip[sn], inner_lip[s]))

    finish_object("mono_rollhoop_intakes_body", bm_hoop, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.45)

    # Recessed Dark Oval Intake Plugs + 100% Watertight Rear Transom & Wheel-Well Liners!
    bm_ub = bmesh.new()
    ret = bmesh.ops.create_cone(bm_ub, cap_ends=True, cap_tris=False, segments=14, radius1=0.076, radius2=0.072, depth=0.06)
    bmesh.ops.transform(
        bm_ub,
        matrix=Matrix.Translation((0.355, -0.41, 0.845)) @ Matrix.Rotation(math.pi * 0.5, 4, "X") @ Matrix.Diagonal((1.05, 0.86, 1.0, 1.0)),
        verts=ret["verts"],
    )
    add_box(bm_ub, (0.28, -0.05, floor_z + 0.014), (0.56, 3.20, 0.028))
    # Watertight rear fascia bulkhead tucked cleanly INSIDE sculpted silver rear transom rim!
    add_box(bm_ub, (0.31, -1.825, 0.455), (0.62, 0.08, 0.34))
    # Watertight rear wheel-well inner liner
    arch_faces = []
    segs = 22
    in_r, out_r = [], []
    for s in range(segs + 1):
        ang = lerp(-0.22, math.pi + 0.22, s / segs)
        wy = r_ax + math.cos(ang) * (r_arch_r + 0.008)
        wz = clamp(r_r + math.sin(ang) * (r_arch_r + 0.008), floor_z, mono_shoulder_z(wy) - 0.024)
        in_r.append(bm_ub.verts.new(Vector((0.54, wy, wz))))
        out_r.append(bm_ub.verts.new(Vector((0.88, wy, wz))))
    for s in range(segs):
        arch_faces.append(bm_ub.faces.new((in_r[s], in_r[s + 1], out_r[s + 1], out_r[s])))
    hub_v = bm_ub.verts.new(Vector((0.54, r_ax, r_r)))
    for s in range(segs):
        bm_ub.faces.new((hub_v, in_r[s], in_r[s + 1]))
    bmesh.ops.solidify(bm_ub, geom=arch_faces, thickness=0.014)
    finish_object("mono_underbody_liners", bm_ub, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # 3C. Carbon Aero Package: Compact Front Nose Splitter, Smooth Intake Bezels, Low Rear Wing & Diffuser
    bm_aero = bmesh.new()

    sp_u = 8
    t_r, b_r, bt, bb = [], [], [], []
    for i in range(sp_u + 1):
        t = i / sp_u
        x = lerp(0.0, 0.44, t)
        yf = 2.065 - 0.22 * (t ** 1.6)
        yb = 1.48
        zb = floor_z + 0.006
        zt = zb + 0.022
        t_r.append(bm_aero.verts.new(Vector((x, yf, zt))))
        b_r.append(bm_aero.verts.new(Vector((x, yf, zb))))
        bt.append(bm_aero.verts.new(Vector((x, yb, zt))))
        bb.append(bm_aero.verts.new(Vector((x, yb, zb))))
    for i in range(sp_u):
        bm_aero.faces.new((bt[i], t_r[i], t_r[i + 1], bt[i + 1]))
        bm_aero.faces.new((b_r[i], bb[i], bb[i + 1], b_r[i + 1]))
        bm_aero.faces.new((t_r[i], b_r[i], b_r[i + 1], t_r[i + 1]))
    add_extruded_plate_x(bm_aero, [(1.86, floor_z + 0.01), (1.50, floor_z + 0.01), (1.52, 0.19), (1.80, 0.16)], 0.445, 0.007)

    # Carbon side floor sills
    add_box(bm_aero, (0.48, -0.08, floor_z + 0.020), (0.20, 1.72, 0.026), (0.0, 0.0, 0.14), bevel=0.004)

    # Smooth 16-segment continuous carbon lip trim hugging the exact front edge of each side air intake pod!
    ring_pts = [
        Vector((0.355 + math.cos(2.0 * math.pi * s / 16) * 0.095, -0.340, 0.845 + math.sin(2.0 * math.pi * s / 16) * 0.082))
        for s in range(17)
    ]
    add_swept_tube(bm_aero, ring_pts, radius_x=0.009, radius_z=0.011, segs=8, closed_caps=False)

    # Sleek Low-Profile Rear Deck Wing + Swept Struts + Tapered Endplates
    add_cambered_wing(
        bm_aero, 0.0, 0.720, y_center=-1.78, z_center=0.845, chord=0.225, aoa_deg=11.0,
        sweep_y=-0.04, dihedral_z=0.022, taper=0.88, span_segs=10,
    )
    add_extruded_plate_x(bm_aero, [(-1.58, 0.66), (-1.78, 0.84), (-1.86, 0.84), (-1.68, 0.64)], 0.23, 0.010)
    add_extruded_plate_x(bm_aero, [(-1.66, 0.79), (-1.92, 0.79), (-1.94, 0.910), (-1.74, 0.900)], 0.725, 0.008)

    # Rear Diffuser + 3 Strakes per Side
    add_box(bm_aero, (0.34, -1.72, 0.175), (0.68, 0.42, 0.020), (-0.28, 0.0, 0.0), bevel=0.004)
    for fx in [0.14, 0.34, 0.54]:
        add_extruded_plate_x(bm_aero, [(-1.52, floor_z + 0.01), (-1.90, 0.135), (-1.93, 0.285), (-1.58, 0.235)], fx, 0.007)

    # Slender Carbon Side Mirrors
    add_swept_tube(
        bm_aero,
        [Vector((0.38, 0.42, 0.64)), Vector((0.52, 0.40, 0.68)), Vector((0.60, 0.38, 0.71))],
        radius_x=0.008,
        radius_z=0.014,
        segs=6,
    )
    add_box(bm_aero, (0.62, 0.38, 0.72), (0.095, 0.068, 0.044), (0.0, 0.0, -0.14), bevel=0.014)

    finish_object("mono_carbon_aero", bm_aero, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.2)

    # 3D. Exposed Carbon Double-Wishbone + Pushrod Front Suspension
    build_exposed_suspension(bp, chassis, mats, include_rear=False)

    # 3E. Polycarbonate Wind Deflector (`mat_glass`), FLUSH Arrow Nose LED Headlights,
    #     Crimson Rear LED Blades, Hollow Titanium Exhausts & Exposed Roll-Bar
    bm_glass = bmesh.new()
    g_segs = 10
    gb, gt = [], []
    for i in range(g_segs + 1):
        t = i / g_segs
        a = lerp(0.0, math.pi * 0.46, t)
        gx = math.sin(a) * 0.315
        gy = 0.24 + math.cos(a) * 0.275
        gb.append(bm_glass.verts.new(Vector((gx, gy, 0.665))))
        gt.append(bm_glass.verts.new(Vector((gx * 0.90, gy - 0.065, 0.785 - 0.025 * t))))
    for i in range(g_segs):
        bm_glass.faces.new((gb[i], gb[i + 1], gt[i + 1], gt[i]))
    finish_object("mono_wind_deflector_glass", bm_glass, mats["glass"], chassis, mirror_x=True, subsurf=1)

    # FLUSH Arrow Nose LED Headlights hugging the EXACT analytical tapered nose flank (`mono_hw(y)`)!
    bm_hl = bmesh.new()
    hl_y_vals = [1.88, 1.74, 1.60, 1.46]
    hl_pts = [
        Vector((mono_hw(y) * 0.74, y, mono_shoulder_z(y) + 0.012))
        for y in hl_y_vals
    ]
    add_swept_tube(bm_hl, hl_pts, radius_x=0.010, radius_z=0.008, segs=8)
    finish_object("mono_nose_headlights", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    tl_pts = [Vector((lerp(0.18, 0.56, i / 5.0), -1.878 + 0.022 * (i / 5.0), 0.555)) for i in range(6)]
    add_swept_tube(bm_tl, tl_pts, radius_x=0.011, radius_z=0.013, segs=8)
    finish_object("mono_rear_taillights", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Twin Hollow-Bore Titanium Exhaust Tips + Exposed Machined Roll-Bar Hoop (`mat_chromeTrim`)
    bm_ch = bmesh.new()
    add_hollow_exhaust_pipe(bm_ch, 0.085, -1.68, -1.94, 0.36, 0.038, 0.030, segs=16)
    add_swept_tube(
        bm_ch,
        [
            Vector((0.18, -0.34, 0.74)),
            Vector((0.16, -0.34, 0.96)),
            Vector((0.09, -0.34, 1.045)),
            Vector((0.0, -0.34, 1.060)),
        ],
        radius_x=0.016,
        radius_z=0.016,
        segs=10,
    )
    finish_object("mono_exhaust_rollbar", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 1.92, mono_shoulder_z(1.92) + 0.030), (0.044, 0.056, 0.008), (-0.24, 0.0, 0.0), bevel=0.002)
    finish_object("mono_nose_badge", bm_bg, mats["badgeYellow"], chassis, mirror_x=False, subsurf=0)

    # 3F. Open Single-Seat Cockpit Interior & Centered Compact Racing `STEER`
    bm_int = bmesh.new()
    add_box(bm_int, (0.0, 0.04, 0.25), (0.38, 0.48, 0.075), (-0.18, 0.0, 0.0), bevel=0.020)
    add_box(bm_int, (0.0, -0.18, 0.50), (0.36, 0.09, 0.44), (-0.36, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.19, -0.06, 0.44), (0.065, 0.28, 0.32), (-0.32, 0.12, 0.0), bevel=0.016)
    add_box(bm_int, (0.0, -0.27, 0.80), (0.18, 0.075, 0.14), (-0.18, 0.0, 0.0), bevel=0.020)
    finish_object("mono_cockpit_seat", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.085, -0.12, 0.52), (0.042, 0.022, 0.32), (-0.36, 0.0, 0.0), bevel=0.004)
    finish_object("mono_harness_red", bm_acc, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    steer_node = make_empty("STEER", chassis, loc=(0.0, 0.32, 0.635))
    steer_node.rotation_euler = (math.radians(-18.0), 0.0, 0.0)
    bm_st = bmesh.new()
    rim_pts = []
    for i in range(24):
        a = (2.0 * math.pi * i) / 24
        sx = math.cos(a) * 0.135
        sz = max(-0.105, math.sin(a) * 0.135)
        rim_pts.append(Vector((sx, 0.0, sz)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm_st, rim_pts, radius_x=0.015, radius_z=0.015, segs=8, closed_caps=False)
    add_box(bm_st, (0.0, 0.008, 0.0), (0.095, 0.036, 0.075), bevel=0.010)
    add_box(bm_st, (-0.085, 0.004, -0.006), (0.085, 0.018, 0.028), bevel=0.004)
    add_box(bm_st, (+0.085, 0.004, -0.006), (0.085, 0.018, 0.028), bevel=0.004)
    finish_object("mono_steer_wheel", bm_st, mats["interiorLeather"], steer_node, subsurf=0)


# ---------------------------------------------------------------------------
# Entrypoint & GLB Export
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


def build_from_blueprint(bp: dict[str, Any], subdiv_override: int | None = None) -> None:
    clear_scene()
    mats = create_material_library(bp)
    subdiv = int(subdiv_override if subdiv_override is not None else bp.get("subdiv", 2))

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    arch = bp["archetype"]
    if arch == "formula":
        build_formula_f1(bp, car_root, chassis, mats, subdiv=subdiv)
    elif arch == "lmdh":
        build_lemans_lmdh(bp, car_root, chassis, mats, subdiv=subdiv)
    elif arch == "mono":
        build_mono_track(bp, car_root, chassis, mats, subdiv=subdiv)
    else:
        raise ValueError(f"Unsupported open-wheel archetype: {arch}")

    build_all_wheels_and_calipers(bp, car_root, mats)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate Moyu Open-Wheel / Endurance Prototype GLB")
    p.add_argument("--blueprint", required=True, help="Path to blueprint JSON")
    p.add_argument("--out", required=True, help="Output raw GLB path")
    p.add_argument("--subdiv", type=int, default=None, help="Optional SubSurf level override")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    with open(args.blueprint, "r", encoding="utf-8") as f:
        bp = json.load(f)

    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    build_from_blueprint(bp, subdiv_override=args.subdiv)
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
    print(f"=== Open-Wheel Build Complete: {bp['id']} ({bp['archetype']}) ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
