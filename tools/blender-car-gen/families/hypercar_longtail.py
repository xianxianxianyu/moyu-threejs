#!/usr/bin/env python3
"""
Moyu LM-99 Longtail (`moyu-lm-longtail`) — 100% Original MIT Blender 5.3 Class-A SubD Streamliner Hypercar.

Inspired by McLaren Speedtail / Koenigsegg Jesko Absolut ultra-low teardrop longtail streamliners:
  - Dimensions: 5.08m L × 2.02m W × 1.12m H, Wheelbase 2.74m, RWD, 1360 kg
  - Default Paint: Liquid Solar Gold (#D89C2B) with exposed gloss carbon roof spine & front aero wheel covers
  - Dramatically elongated flowing teardrop tail (NO towering wing — sleek twin dorsal tail fins & active flush tailplane!)
  - Jet-fighter panoramic glass teardrop canopy, smooth Class-A Catmull-Clark SubD body surfacing,
    front carbon aero wheel-disc covers over directional 10-spoke turbine rims, razor-thin LED light blades!

Usage:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/families/hypercar_longtail.py \
    --out /tmp/moyu-lm-longtail-raw.glb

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
# Hardpoints & Proportions (metres, Blender coords: +X right, +Y fwd, +Z up)
# Total Length = 5.08m (Y in [-2.54, +2.54]), Width = 2.02m, Height = 1.12m
# ---------------------------------------------------------------------------
FRONT_AXLE_Y = +1.560   # -> glTF z = -1.560 m (front overhang = 0.98m)
REAR_AXLE_Y = -1.180    # -> glTF z = +1.180 m (longtail rear overhang = 1.36m! Wheelbase = 2.740m)

FRONT_TRACK_HALF = 0.855
REAR_TRACK_HALF = 0.840

FRONT_TIRE_R = 0.340
REAR_TIRE_R = 0.358
FRONT_TIRE_HW = 0.125
REAR_TIRE_HW = 0.155

FRONT_ARCH_R = FRONT_TIRE_R + 0.028  # 0.368m ultra-tight streamliner arch fitment
REAR_ARCH_R = REAR_TIRE_R + 0.030    # 0.388m

FLOOR_Z = 0.108
ROOF_PEAK_Z = 1.115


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
        bsdf.inputs["Coat Roughness"].default_value = 0.04
    if blend:
        bsdf.inputs["Alpha"].default_value = base_rgba[3]
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emissive is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def create_material_library() -> dict[str, bpy.types.Material]:
    return {
        "bodyPaint": make_material(
            "mat_bodyPaint", "bodyPaint", hex_to_linear_rgba("#D89C2B"), metallic=0.78, roughness=0.16, coat=1.0
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.045, 0.050, 0.058, 1.0), metallic=0.18, roughness=0.22, coat=0.95
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.05, 0.09, 0.14, 0.34), metallic=0.12, roughness=0.04, coat=1.0, blend=True
        ),
        "darkTrim": make_material(
            "mat_darkTrim", "darkTrim", (0.030, 0.033, 0.040, 1.0), metallic=0.12, roughness=0.52
        ),
        "rim": make_material(
            "mat_rim", "rim", (0.78, 0.82, 0.88, 1.0), metallic=0.95, roughness=0.14, coat=0.45
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.048, 0.050, 0.055, 1.0), metallic=0.0, roughness=0.76
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.64, 0.67, 0.72, 1.0), metallic=0.68, roughness=0.28
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", hex_to_linear_rgba("#E0A010"), metallic=0.28, roughness=0.18, coat=1.0
        ),
        "headlight": make_material(
            "mat_headlight",
            "headlight",
            (0.95, 0.98, 1.0, 1.0),
            metallic=0.1,
            roughness=0.05,
            emissive=(0.90, 0.96, 1.0),
            emissive_strength=5.4,
        ),
        "taillight": make_material(
            "mat_taillight",
            "taillight",
            (0.72, 0.02, 0.04, 1.0),
            metallic=0.1,
            roughness=0.06,
            emissive=(1.0, 0.06, 0.08),
            emissive_strength=5.2,
        ),
        "chrome": make_material(
            "mat_chrome", "chrome", (0.88, 0.90, 0.94, 1.0), metallic=0.98, roughness=0.08
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.96, 0.78, 0.10, 1.0), metallic=0.40, roughness=0.16, coat=1.0
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.065, 0.068, 0.078, 1.0), metallic=0.02, roughness=0.66
        ),
        "interiorAccent": make_material(
            "mat_interiorAccent", "interiorAccent", hex_to_linear_rgba("#C88A1E"), metallic=0.15, roughness=0.42
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.038, 0.040, 0.046, 1.0), metallic=0.0, roughness=0.88
        ),
    }


def apply_box_uvs(bm: bmesh.types.BMesh, scale: float = 0.45) -> None:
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
    uv_scale: float = 0.40,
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


# ---------------------------------------------------------------------------
# Analytical Streamliner Longtail Surfacing Curves (Speedtail / Jesko Absolut)
# ---------------------------------------------------------------------------
def arch_height_at(y: float, axle_y: float, hub_z: float, arch_r: float) -> tuple[float, float]:
    dy = y - axle_y
    if abs(dy) < arch_r * 0.992:
        z_top = hub_z + math.sqrt(max(0.0, arch_r * arch_r - dy * dy))
        return z_top, 1.0
    return FLOOR_Z + 0.025, 0.0


def body_half_width(y: float) -> float:
    """Teardrop streamliner planform: 1.005m rear haunch, 0.975m front fender, dramatically tapering longtail!"""
    nose_taper = 1.0 - 0.28 * (smoothstep(1.88, 2.52, y) ** 1.80)
    # Dramatic Speedtail teardrop taper from rear axle (-1.18) all the way to trailing edge (-2.54)
    tail_taper = 1.0 - 0.31 * (smoothstep(-1.26, -2.54, y) ** 1.45)
    front_fender = 0.068 * gauss(y, FRONT_AXLE_Y, 0.48)
    rear_haunch = 0.112 * gauss(y, REAR_AXLE_Y + 0.10, 0.64)
    waist_pinch = -0.048 * gauss(y, 0.24, 0.56)
    base = 0.905 + front_fender + rear_haunch + waist_pinch
    return clamp(base * nose_taper * tail_taper, 0.60, 1.005)


def shoulder_height(y: float) -> float:
    """Ultra-low razor-sleek streamliner beltline arching cleanly over front/rear tires (Z>=0.75m at front axle!) and sweeping down the longtail."""
    t_nose = smoothstep(2.52, 1.10, y)
    base_z = lerp(0.26, 0.745, t_nose ** 0.66)
    front_crown = 0.058 * gauss(y, FRONT_AXLE_Y, 0.44)
    door_dip = -0.024 * gauss(y, 0.25, 0.46)
    rear_crown = 0.125 * gauss(y, REAR_AXLE_Y + 0.14, 0.66)
    longtail_drop = -0.165 * (smoothstep(-1.12, -2.54, y) ** 1.25)
    return base_z + front_crown + door_dip + rear_crown + longtail_drop


def center_deck_height(y: float) -> float:
    """Taut low Speedtail hood trough recessed cleanly between sculpted front fenders + sweeping teardrop fastback spine."""
    if y >= 0.85:
        t = smoothstep(2.52, 0.85, y)
        return lerp(0.235, 0.695, t ** 0.74) - 0.022 * gauss(y, 1.66, 0.40)
    elif y >= -0.60:
        return lerp(0.695, 0.80, smoothstep(0.85, -0.60, y))
    else:
        t = smoothstep(-0.60, -2.54, y)
        return lerp(0.91, 0.610, t ** 1.18)


def hood_surface_z(x: float, y: float) -> float:
    hw = body_half_width(y)
    sh = shoulder_height(y)
    ctr = center_deck_height(y)
    xf = clamp(abs(x) / max(0.35, hw), 0.0, 1.0)
    if xf <= 0.78:
        t = xf / 0.78
        return lerp(ctr, sh + 0.012, smoothstep(0.0, 1.0, t ** 1.32))
    t = (xf - 0.78) / 0.22
    return lerp(sh + 0.012, sh - 0.020, t)


# ---------------------------------------------------------------------------
# 1. Flowing Class-A SubD Longtail Body Shell + Twin Sculpted Dorsal Tail Fins
# ---------------------------------------------------------------------------
def build_longtail_body_shell(root: bpy.types.Object, mats: dict[str, bpy.types.Material], subdiv: int) -> bpy.types.Object:
    bm = bmesh.new()
    crease_layer = bm.edges.layers.float.new("crease_edge")

    y_stations = [
        # Dramatically elongated flowing teardrop tail (Y = -2.52 .. -1.62)
        -2.52, -2.40, -2.22, -2.00, -1.78,
        # Rear wheel arch ring (center -1.18, R=0.388 -> [-1.568, -0.792])
        -1.56, -1.48, -1.36, -1.18, -1.00, -0.88, -0.79,
        # Long sculpted aero flanks & side air curtain channel
        -0.64, -0.44, -0.18, +0.12, +0.44, +0.74, +0.98,
        # Front wheel arch ring (center +1.56, R=0.368 -> [+1.192, +1.928])
        +1.19, +1.28, +1.40, +1.56, +1.72, +1.84, +1.93,
        # Low curved Speedtail nose
        +2.10, +2.26, +2.40, +2.48, +2.53,
    ]

    grid: list[list[bmesh.types.BMVert]] = []
    for y in y_stations:
        hw = body_half_width(y)
        sh_z = shoulder_height(y)
        ctr_z = center_deck_height(y)

        f_arch_z, in_f = arch_height_at(y, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_ARCH_R)
        r_arch_z, in_r = arch_height_at(y, REAR_AXLE_Y, REAR_TIRE_R, REAR_ARCH_R)

        if in_f > 0.5:
            sill_z = max(FLOOR_Z + 0.018, f_arch_z)
            arch_flare = 0.016
        elif in_r > 0.5:
            sill_z = max(FLOOR_Z + 0.018, r_arch_z)
            arch_flare = 0.020
        else:
            # Smooth upswept longtail Venturi diffuser cut under the elongated tail!
            rear_cut = 0.30 * (smoothstep(-1.58, -2.52, y) ** 1.15)
            front_lip = 0.035 * smoothstep(2.26, 2.53, y)
            sill_z = FLOOR_Z + 0.020 + rear_cut + front_lip
            arch_flare = 0.0

        # Subtle aerodynamic Coke-bottle bodyside channel
        door_scallop = -0.075 * gauss(y, 0.14, 0.52) * (1.0 - smoothstep(-0.62, -0.82, y))
        intake_recess = -0.068 * gauss(y, -0.56, 0.14)
        lower_in = door_scallop + intake_recess

        is_nose_tip = smoothstep(2.34, 2.53, y)
        is_tail_tip = smoothstep(-2.12, -2.52, y)

        z_span = max(0.075, sh_z - sill_z)
        x_outer = hw + arch_flare

        p0 = (max(0.0, x_outer - 0.070 - 0.08 * is_nose_tip), y, sill_z + 0.008)
        p1 = (max(0.0, x_outer - 0.010 - 0.04 * is_nose_tip), y, sill_z)
        p2 = (max(0.0, x_outer + 0.004 + lower_in * 0.50), y, sill_z + z_span * 0.24)
        p3 = (max(0.0, hw + lower_in * 0.95), y, sill_z + z_span * 0.52)
        p4 = (max(0.0, hw + 0.008 + lower_in * 0.25), y, sill_z + z_span * 0.78)
        p5 = (max(0.0, hw - 0.038), y, sh_z - 0.012)
        # Subtle smooth longtail deck cresting
        deck_crest = 0.032 * gauss(y, -1.02, 0.55)
        p6 = (max(0.0, hw * 0.78), y, sh_z + 0.014 + deck_crest)

        if y > 0.88:
            p7 = (max(0.0, hw * 0.54), y, lerp(sh_z + 0.010, ctr_z, 0.62))
            p8 = (max(0.0, hw * 0.27), y, ctr_z + 0.006)
        elif y > -0.62:
            p7 = (max(0.0, hw * 0.68), y, sh_z - 0.012)
            p8 = (max(0.0, hw * 0.54), y, sh_z - 0.065)
        else:
            p7 = (max(0.0, hw * 0.52), y, lerp(sh_z + deck_crest * 0.55, ctr_z, 0.68))
            p8 = (max(0.0, hw * 0.26), y, ctr_z + 0.008)

        if -0.60 <= y <= 0.86:
            p9 = (0.0, y, 0.20)
        else:
            p9 = (0.0, y, ctr_z + 0.010 * smoothstep(0.90, 1.75, y))

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        if is_nose_tip > 0.15:
            pts = [(x, y - 0.17 * is_nose_tip * ((x / max(0.35, hw)) ** 1.9), z) for (x, _, z) in pts]
        elif is_tail_tip > 0.15:
            # Smooth teardrop boat-tail arc curving gracefully backward at centerline!
            pts = [(x, y + 0.16 * is_tail_tip * ((x / max(0.35, hw)) ** 1.85), z) for (x, _, z) in pts]

        grid.append([bm.verts.new(Vector(p)) for p in pts])

    n_rows = len(grid)
    n_cols = len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Smooth curved front nose chin wrap
    last_r = grid[-1]
    nose_c = []
    for c in range(n_cols):
        p = last_r[c].co
        nx = p.x * 0.95 if c < n_cols - 1 else 0.0
        dy = 0.028 if c >= 4 else -0.025
        dz = -0.022 if c >= 5 else 0.010
        nose_c.append(bm.verts.new(Vector((nx, p.y + dy, max(FLOOR_Z + 0.025, p.z + dz)))))
    for c in range(n_cols - 1):
        bm.faces.new((last_r[c], nose_c[c], nose_c[c + 1], last_r[c + 1]))

    # Razor-sleek tucked teardrop trailing edge transom
    first_r = grid[0]
    tail_c = []
    for c in range(n_cols):
        p = first_r[c].co
        tx = p.x * 0.90 if c < n_cols - 1 else 0.0
        ty = p.y - 0.022
        tz = lerp(p.z, 0.54, 0.18)
        tail_c.append(bm.verts.new(Vector((tx, ty, tz))))
    for c in range(n_cols - 1):
        bm.faces.new((tail_c[c], first_r[c], first_r[c + 1], tail_c[c + 1]))

    bm.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.72), (5, 0.36)]:
            e = bm.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease_layer] = weight
    for c in range(n_cols - 1):
        e_tail = bm.edges.get((first_r[c], first_r[c + 1]))
        if e_tail is not None:
            e_tail[crease_layer] = 0.82

    body_obj = finish_object(
        "longtail_body_shell", bm, mats["bodyPaint"], root, mirror_x=True, subsurf=subdiv, weighted_normal=True, smooth=True, uv_scale=0.35
    )

    # Signature Twin Razor-Sleek Swept Dorsal Stability Tail Fins (Jesko Absolut / Le Mans Longtail — NO towering wing!)
    bm_fin = bmesh.new()
    fin_stations = [
        (-1.04, 0.56, 0.83, 0.855, 0.014),
        (-1.34, 0.52, 0.80, 0.905, 0.012),
        (-1.72, 0.47, 0.74, 0.925, 0.010),
        (-2.12, 0.42, 0.67, 0.890, 0.008),
        (-2.42, 0.37, 0.60, 0.810, 0.006),
        (-2.51, 0.35, 0.57, 0.690, 0.005),
    ]
    f_rings = []
    for (fy, fx, z_base, z_top, half_t) in fin_stations:
        ring = [
            bm_fin.verts.new(Vector((fx - half_t * 1.6, fy, z_base))),
            bm_fin.verts.new(Vector((fx - half_t * 0.55, fy, z_top))),
            bm_fin.verts.new(Vector((fx + half_t * 0.55, fy, z_top))),
            bm_fin.verts.new(Vector((fx + half_t * 1.6, fy, z_base))),
        ]
        f_rings.append(ring)
    for i in range(len(f_rings) - 1):
        r0, r1 = f_rings[i], f_rings[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_fin.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_fin.faces.new(list(reversed(f_rings[0])))
    bm_fin.faces.new(f_rings[-1])
    finish_object("longtail_dorsal_fins", bm_fin, mats["bodyPaint"], root, mirror_x=True, subsurf=0, weighted_normal=True)

    return body_obj


# ---------------------------------------------------------------------------
# 2. Jet-Fighter Glass Teardrop Canopy + Exposed Gloss Carbon Roof Spine
# ---------------------------------------------------------------------------
def build_teardrop_canopy(root: bpy.types.Object, mats: dict[str, bpy.types.Material], subdiv: int) -> None:
    def canopy_surface(u: float, v: float) -> Vector:
        # Dramatic fighter-jet teardrop spanning far forward (+1.02) and tapering sharply back (-1.62)
        y = lerp(-1.62, +1.02, u)
        base_hw = 0.685 * (1.0 - 0.16 * smoothstep(0.32, 1.02, y) ** 1.25) * (
            1.0 - 0.56 * smoothstep(-0.28, -1.62, y) ** 1.32
        )
        roof_hw = base_hw * 0.64
        # Seat canopy base 22mm inside sculpted shoulder beltline so side glass seals 100% flush!
        z_belt = lerp(0.73, 0.64, smoothstep(-1.62, 1.02, y))
        if y >= +0.06:
            t_f = clamp((y - 0.06) / (1.02 - 0.06), 0.0, 1.0)
            z_roof = lerp(ROOF_PEAK_Z, 0.65, t_f ** 1.70)
        else:
            t_r = clamp((0.06 - y) / (0.06 - (-1.62)), 0.0, 1.0)
            z_roof = lerp(ROOF_PEAK_Z, 0.72, t_r ** 1.32)

        if v <= 0.64:
            tv = v / 0.64
            x = lerp(base_hw, roof_hw, tv ** 1.12)
            z = lerp(z_belt, z_roof - 0.028, math.sin(tv * math.pi * 0.5) ** 0.90)
        else:
            tv = (v - 0.64) / 0.36
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_roof - 0.028, z_roof, math.sin(tv * math.pi * 0.5)) + 0.012 * math.sin(tv * math.pi)

        y_wrap = y + (0.14 * (1.0 - (x / max(0.22, base_hw)) ** 2)) * (
            smoothstep(0.22, 1.02, y) - 0.45 * smoothstep(-0.52, -1.62, y)
        )
        return Vector((x, y_wrap, z))

    # Panoramic smoked teardrop fighter-jet canopy glass
    bm_gl = bmesh.new()
    u_steps, v_steps = 16, 8
    g_grid = []
    for iu in range(u_steps + 1):
        u = iu / u_steps
        row = []
        for iv in range(v_steps + 1):
            v = iv / v_steps
            p = canopy_surface(u, v)
            row.append(bm_gl.verts.new(p))
        g_grid.append(row)
    for iu in range(u_steps):
        for iv in range(v_steps):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("longtail_teardrop_canopy", bm_gl, mats["glass"], root, mirror_x=True, subsurf=max(1, subdiv - 1), weighted_normal=True)

    # Exposed Gloss Carbon Roof Spine + Dorsal NACA Intake flowing smoothly down the longtail deck!
    bm_spine = bmesh.new()
    crease_s = bm_spine.edges.layers.float.new("crease_edge")
    su_vals = [lerp(0.00, 0.74, i / 14) for i in range(15)]
    sv_vals = [lerp(0.70, 1.00, j / 5) for j in range(6)]
    s_grid = []
    for u in su_vals:
        row = []
        for v in sv_vals:
            p = canopy_surface(u, v)
            p.z += 0.015 + 0.016 * smoothstep(0.45, 0.10, u) * smoothstep(0.82, 1.00, v)
            row.append(bm_spine.verts.new(p))
        s_grid.append(row)
    for i in range(len(s_grid) - 1):
        for j in range(len(s_grid[0]) - 1):
            bm_spine.faces.new((s_grid[i][j], s_grid[i + 1][j], s_grid[i + 1][j + 1], s_grid[i][j + 1]))
    bmesh.ops.solidify(bm_spine, geom=bm_spine.faces[:], thickness=0.018)
    for e in bm_spine.edges:
        if e.calc_face_angle(0.0) > math.radians(52):
            e[crease_s] = 0.68
    finish_object("longtail_carbon_roof_spine", bm_spine, mats["carbonTrim"], root, mirror_x=True, subsurf=1, weighted_normal=True, uv_scale=1.2)

    # Slim dark swept A-pillar / beltline canopy frame seals
    bm_pil = bmesh.new()
    a_pts = [canopy_surface(lerp(0.95, 0.64, k / 7.0), lerp(0.05, 0.68, k / 7.0)) + Vector((0.006, 0.0, 0.005)) for k in range(8)]
    add_swept_tube(bm_pil, a_pts, radius_x=0.020, radius_z=0.016, segs=8)
    belt_pts = [canopy_surface(lerp(0.06, 0.94, k / 10), 0.02) + Vector((0.005, 0.0, 0.004)) for k in range(11)]
    add_swept_tube(bm_pil, belt_pts, radius_x=0.012, radius_z=0.012, segs=6)
    finish_object("longtail_canopy_seals", bm_pil, mats["darkTrim"], root, mirror_x=True, subsurf=1)


# ---------------------------------------------------------------------------
# 3. Carbon Aero Package: Flush Active Tailplane, Front Splitter, Side Channels,
#    Deep Longtail Venturi Diffuser & Camera-Stalk Mirrors
# ---------------------------------------------------------------------------
def build_longtail_carbon_aero(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> None:
    bm = bmesh.new()

    # A. Sleek Curved Front Carbon Splitter tucked tightly and flush under teardrop nose chin!
    sp_u = 12
    top_r, bot_r, bt_r, bb_r = [], [], [], []
    for i in range(sp_u + 1):
        t = i / sp_u
        x = lerp(0.0, 0.88, t)
        yf = 2.515 - 0.28 * (t ** 1.95)
        yb = 1.92
        zb = 0.108 + 0.008 * (t ** 2)
        zt = zb + 0.026
        top_r.append(bm.verts.new(Vector((x, yf, zt))))
        bot_r.append(bm.verts.new(Vector((x, yf, zb))))
        bt_r.append(bm.verts.new(Vector((x, yb, zt))))
        bb_r.append(bm.verts.new(Vector((x, yb, zb))))
    for i in range(sp_u):
        bm.faces.new((bt_r[i], top_r[i], top_r[i + 1], bt_r[i + 1]))
        bm.faces.new((bot_r[i], bb_r[i], bb_r[i + 1], bot_r[i + 1]))
        bm.faces.new((top_r[i], bot_r[i], bot_r[i + 1], top_r[i + 1]))
    # Subtle carbon lower front air intake vane inside chin mouth
    add_box(bm, (0.36, +2.38, 0.165), (0.72, 0.12, 0.014), bevel=0.003)

    # B. Sculpted Carbon Side Skirts & Side Aero Blades
    add_box(bm, (0.86, +0.18, 0.122), (0.12, 1.96, 0.024), bevel=0.005)
    add_box(bm, (0.83, -0.56, 0.44), (0.10, 0.28, 0.016), (0.0, 0.10, -0.16), bevel=0.004)

    # C. Active Flush Carbon Tailplane / Integrated Trailing Lip (NO towering wing!)
    tp_u = 10
    tp_f, tp_b, tp_fb, tp_bb = [], [], [], []
    for i in range(tp_u + 1):
        t = i / tp_u
        x = lerp(0.0, 0.56, t)
        y_edge = -2.535 + 0.14 * (t ** 1.85)
        z_edge = 0.625 + 0.015 * t
        tp_f.append(bm.verts.new(Vector((x, y_edge + 0.22, z_edge + 0.032))))
        tp_b.append(bm.verts.new(Vector((x, y_edge - 0.02, z_edge + 0.018))))
        tp_fb.append(bm.verts.new(Vector((x, y_edge + 0.22, z_edge + 0.010))))
        tp_bb.append(bm.verts.new(Vector((x, y_edge - 0.02, z_edge - 0.004))))
    for i in range(tp_u):
        bm.faces.new((tp_f[i], tp_b[i], tp_b[i + 1], tp_f[i + 1]))
        bm.faces.new((tp_bb[i], tp_fb[i], tp_fb[i + 1], tp_bb[i + 1]))
        bm.faces.new((tp_b[i], tp_bb[i], tp_bb[i + 1], tp_b[i + 1]))

    # D. Deep Elongated Multi-Strake Carbon Venturi Diffuser under the Longtail
    add_box(bm, (0.34, -2.06, 0.23), (0.68, 0.78, 0.022), (-0.28, 0.0, 0.0), bevel=0.004)
    for fx in (0.14, 0.34, 0.54):
        pts = [(-1.66, 0.12), (-2.42, 0.26), (-2.46, 0.42), (-1.78, 0.28)]
        v_in = [bm.verts.new(Vector((fx - 0.007, sy, sz))) for (sy, sz) in pts]
        v_out = [bm.verts.new(Vector((fx + 0.007, sy, sz))) for (sy, sz) in pts]
        bm.faces.new(v_in)
        bm.faces.new(list(reversed(v_out)))
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((v_in[k], v_out[k], v_out[kn], v_in[kn]))

    # E. Sleek Carbon Digital-Camera Aero Mirrors (Speedtail style slim winglet pods!)
    add_swept_tube(
        bm,
        [Vector((0.82, +0.72, 0.71)), Vector((0.91, +0.69, 0.74)), Vector((0.96, +0.67, 0.75))],
        radius_x=0.012,
        radius_z=0.022,
        segs=8,
    )

    # F. Longtail Engine Deck Carbon Cooling Louvers
    for li in range(6):
        ly = -0.96 - li * 0.20
        lz = lerp(0.86, 0.67, li / 5.0)
        lw = lerp(0.30, 0.22, li / 5.0)
        add_box(bm, (lw * 0.5 + 0.06, ly, lz), (lw, 0.068, 0.010), (0.16, 0.0, 0.0), bevel=0.002)

    finish_object("longtail_carbon_aero", bm, mats["carbonTrim"], root, mirror_x=True, subsurf=0, weighted_normal=True, uv_scale=1.2)


# ---------------------------------------------------------------------------
# 4. Watertight Underbody, Wheel-Well Liners, Recessed Grilles & Razor LED Light Blades
# ---------------------------------------------------------------------------
def build_underbody_and_lights(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> None:
    bm_u = bmesh.new()
    # Stop flat underbody tray cleanly at rear axle (Y = -1.28) so upswept Venturi diffuser takes over with zero plank overhang!
    add_box(bm_u, (0.38, +0.46, FLOOR_Z + 0.012), (0.76, 3.48, 0.028))
    # Recessed front mouth grille & side air ducts
    add_box(bm_u, (0.34, +2.32, 0.175), (0.68, 0.16, 0.115))
    add_box(bm_u, (0.72, -0.62, 0.45), (0.14, 0.28, 0.26), (0.0, 0.0, 0.08))

    # Curved recessed dark longtail rear fascia panel
    rf_u = 10
    rf_t, rf_b = [], []
    for i in range(rf_u + 1):
        t = i / rf_u
        x = lerp(0.0, 0.56, t)
        yc = -2.515 + 0.14 * (t ** 1.85)
        rf_t.append(bm_u.verts.new(Vector((x, yc, 0.605))))
        rf_b.append(bm_u.verts.new(Vector((x, yc + 0.04, 0.38))))
    for i in range(rf_u):
        bm_u.faces.new((rf_b[i], rf_t[i], rf_t[i + 1], rf_b[i + 1]))

    # Watertight cylindrical wheel-well inner arch liners (clamped safely beneath outer fender skin!)
    arch_faces = []
    for (axle_y, hub_z, arch_r, x_in, x_out, is_front) in [
        (FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_ARCH_R - 0.004, 0.60, 0.91, True),
        (REAR_AXLE_Y, REAR_TIRE_R, REAR_ARCH_R - 0.002, 0.56, 0.94, False),
    ]:
        segs = 20
        in_r, out_r = [], []
        for s in range(segs + 1):
            ang = lerp(-0.24, math.pi + 0.24, s / segs)
            wy = axle_y + math.cos(ang) * arch_r
            wz_raw = max(FLOOR_Z, hub_z + math.sin(ang) * arch_r)
            if is_front:
                wz_in = min(wz_raw, hood_surface_z(x_in, wy) - 0.062)
                wz_out = min(wz_raw, hood_surface_z(x_out * 0.90, wy) - 0.048)
            else:
                wz_in = min(wz_raw, shoulder_height(wy) - 0.055)
                wz_out = min(wz_raw, shoulder_height(wy) - 0.040)
            in_r.append(bm_u.verts.new(Vector((x_in, wy, max(FLOOR_Z, wz_in)))))
            out_r.append(bm_u.verts.new(Vector((x_out, wy, max(FLOOR_Z, wz_out)))))
        for s in range(segs):
            arch_faces.append(bm_u.faces.new((in_r[s], in_r[s + 1], out_r[s + 1], out_r[s])))
        hub_v = bm_u.verts.new(Vector((x_in, axle_y, hub_z)))
        for s in range(segs):
            bm_u.faces.new((hub_v, in_r[s], in_r[s + 1]))
    bmesh.ops.solidify(bm_u, geom=arch_faces, thickness=0.012)

    finish_object("longtail_underbody_liners", bm_u, mats["darkTrim"], root, mirror_x=True, subsurf=0, weighted_normal=False)

    # Razor-Thin Horizontal Swept LED Front Light Blades
    bm_hl = bmesh.new()
    drl_coords = [(0.44, 2.38), (0.58, 2.26), (0.71, 2.10), (0.79, 1.94)]
    drl_pts = [Vector((x, y, hood_surface_z(x, y) + 0.011)) for (x, y) in drl_coords]
    add_swept_tube(bm_hl, drl_pts, radius_x=0.011, radius_z=0.007, segs=8)
    # Recessed micro-projector laser optic pod
    ret = bmesh.ops.create_icosphere(bm_hl, subdivisions=2, radius=0.018)
    pz = hood_surface_z(0.62, 2.22) + 0.012
    bmesh.ops.transform(bm_hl, matrix=Matrix.Translation((0.62, 2.22, pz)) @ Matrix.Diagonal((1.0, 0.70, 0.50, 1.0)), verts=ret["verts"])
    finish_object("longtail_headlight_blades", bm_hl, mats["headlight"], root, mirror_x=True, subsurf=0)

    # Continuous Razor-Thin Crimson LED Taillight Blade tracing the entire teardrop trailing edge!
    bm_tl = bmesh.new()
    tl_pts = []
    for i in range(11):
        t = i / 10.0
        x = lerp(0.0, 0.59, t)
        yc = -2.532 + 0.145 * (t ** 1.85)
        tl_pts.append(Vector((x, yc, 0.595 + 0.012 * t)))
    add_swept_tube(bm_tl, tl_pts, radius_x=0.008, radius_z=0.010, segs=8)
    finish_object("longtail_taillight_blade", bm_tl, mats["taillight"], root, mirror_x=True, subsurf=0)

    # Central Twin Oval Titanium Exhaust Outlets + Visible Engine Bay Intake Runners
    bm_ch = bmesh.new()
    segs = 18
    rings = []
    for (ry, rx, rz) in [(-2.32, 0.068, 0.044), (-2.52, 0.068, 0.044), (-2.51, 0.056, 0.034), (-2.34, 0.056, 0.034)]:
        ring = []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            ring.append(bm_ch.verts.new(Vector((0.095 + math.cos(a) * rx, ry, 0.44 + math.sin(a) * rz))))
        rings.append(ring)
    for ri in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm_ch.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
    # Engine plenum tubes visible under rear glass/louvers
    for i in range(4):
        ry = -0.96 - i * 0.16
        add_swept_tube(bm_ch, [Vector((0.05, ry, 0.72)), Vector((0.18, ry, 0.76)), Vector((0.26, ry, 0.68))], 0.015, 0.015, segs=6)
    finish_object("longtail_titanium_exhausts", bm_ch, mats["chrome"], root, mirror_x=True, subsurf=0)

    # Flush Gold Nose Emblem
    bm_bg = bmesh.new()
    nz = hood_surface_z(0.0, 2.40) + 0.008
    add_box(bm_bg, (0.0, 2.40, nz), (0.060, 0.075, 0.009), (-0.24, 0.0, 0.0), bevel=0.003)
    finish_object("longtail_nose_badge", bm_bg, mats["badgeYellow"], root, mirror_x=True, subsurf=0)


# ---------------------------------------------------------------------------
# 5. Streamliner Cockpit Interior & Articulated `STEER` Wheel
# ---------------------------------------------------------------------------
def build_longtail_interior(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> None:
    bm_int = bmesh.new()
    add_box(bm_int, (0.30, +0.68, 0.68), (0.60, 0.34, 0.13), (0.14, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.05, +0.06, 0.42), (0.10, 1.12, 0.24), bevel=0.018)
    add_box(bm_int, (0.32, +0.08, 0.33), (0.38, 0.48, 0.09), (-0.12, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.32, -0.22, 0.60), (0.36, 0.10, 0.56), (-0.36, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.32, -0.34, 0.88), (0.20, 0.08, 0.16), (-0.22, 0.0, 0.0), bevel=0.02)
    add_box(bm_int, (0.34, -0.54, 0.52), (0.68, 0.08, 0.58), (-0.14, 0.0, 0.0), bevel=0.015)
    finish_object("longtail_cockpit_interior", bm_int, mats["interiorLeather"], root, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.30, +0.54, 0.71), (0.52, 0.04, 0.022), bevel=0.005)
    add_box(bm_acc, (0.32, -0.24, 0.76), (0.28, 0.05, 0.07), (-0.36, 0.0, 0.0), bevel=0.010)
    finish_object("longtail_cockpit_accent", bm_acc, mats["interiorAccent"], root, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.30, +0.26, 0.22), (0.60, 1.16, 0.045))
    finish_object("longtail_cockpit_carpet", bm_carp, mats["interiorCarpet"], root, mirror_x=True, subsurf=0)

    steer_node = make_empty("STEER", root, loc=(-0.33, +0.46, 0.71))
    steer_node.rotation_euler = (math.radians(-18.0), 0.0, 0.0)
    bm_st = bmesh.new()
    rim_pts = []
    for i in range(24):
        a = (2.0 * math.pi * i) / 24
        sx = math.cos(a) * 0.155
        sz = max(-0.118, math.sin(a) * 0.155)
        rim_pts.append(Vector((sx, 0.0, sz)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm_st, rim_pts, 0.016, 0.016, segs=8, closed_caps=False)
    add_box(bm_st, (0.0, 0.010, 0.0), (0.095, 0.050, 0.085), bevel=0.012)
    add_box(bm_st, (-0.09, 0.006, -0.008), (0.10, 0.020, 0.032), bevel=0.004)
    add_box(bm_st, (+0.09, 0.006, -0.008), (0.10, 0.020, 0.032), bevel=0.004)
    finish_object("steer_wheel_rim", bm_st, mats["interiorLeather"], steer_node, subsurf=0)


# ---------------------------------------------------------------------------
# 6. Directional 10-Spoke Turbine Rims + Front Carbon Aero Wheel-Disc Covers!
# ---------------------------------------------------------------------------
def build_tire_mesh(
    name: str, parent: bpy.types.Object, mat: bpy.types.Material, outer_r: float, half_w: float, rim_r: float
) -> None:
    bm = bmesh.new()
    profile_2d = [
        (-half_w * 0.88, rim_r),
        (-half_w * 0.96, rim_r + 0.016),
        (-half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (-half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (-half_w * 0.86, outer_r - 0.007),
        (-half_w * 0.50, outer_r),
        (0.0, outer_r),
        (+half_w * 0.50, outer_r),
        (+half_w * 0.86, outer_r - 0.007),
        (+half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (+half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (+half_w * 0.96, rim_r + 0.016),
        (+half_w * 0.88, rim_r),
    ]
    segs = 36
    rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile_2d])
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(len(profile_2d) - 1):
            bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
    finish_object(name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w)


def add_turbine_spoke(bm: bmesh.types.BMesh, p0: Vector, p1: Vector, w0: float, w1: float, d: float, sign_out: float) -> None:
    axis = p1 - p0
    axis_yz = Vector((0.0, axis.y, axis.z)).normalized()
    tang = Vector((0.0, -axis_yz.z, axis_yz.y))
    out_x = Vector((sign_out, 0.0, 0.0))
    stations = [(p0, w0), (p0.lerp(p1, 0.5) - out_x * 0.004, 0.5 * (w0 + w1)), (p1, w1)]
    rings = []
    for (pt, w) in stations:
        hw = w * 0.5
        rings.append([
            bm.verts.new(pt + tang * (hw * 0.72) + out_x * 0.003),
            bm.verts.new(pt - tang * (hw * 0.72) + out_x * 0.003),
            bm.verts.new(pt - tang * hw - out_x * 0.004),
            bm.verts.new(pt - tang * (hw * 0.75) - out_x * d),
            bm.verts.new(pt + tang * (hw * 0.75) - out_x * d),
            bm.verts.new(pt + tang * hw - out_x * 0.004),
        ])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(6):
            sn = (s + 1) % 6
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def build_turbine_rim_and_aero_cover(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
    with_front_aero_cover: bool,
) -> None:
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    # Stepped forged barrel
    barrel = [
        (-sign_out * half_w * 0.86, rim_r - 0.018),
        (-sign_out * half_w * 0.88, rim_r + 0.005),
        (+sign_out * half_w * 0.86, rim_r + 0.005),
        (+sign_out * half_w * 0.93, rim_r + 0.009),
        (+sign_out * half_w * 0.93, rim_r - 0.011),
        (+sign_out * half_w * 0.74, rim_r - 0.022),
        (-sign_out * half_w * 0.82, rim_r - 0.024),
    ]
    segs = 36
    b_rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        b_rings.append([bm_rim.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in barrel])
    for i in range(segs):
        r0, r1 = b_rings[i], b_rings[(i + 1) % segs]
        for j in range(len(barrel)):
            jn = (j + 1) % len(barrel)
            bm_rim.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # Center hub boss
    hub = [
        (sign_out * 0.018, 0.072),
        (sign_out * (half_w * 0.42), 0.074),
        (sign_out * (half_w * 0.52), 0.058),
        (sign_out * (half_w * 0.52), 0.028),
        (sign_out * 0.018, 0.028),
    ]
    h_rings = []
    for i in range(20):
        a = (2.0 * math.pi * i) / 20
        cy, cz = math.cos(a), math.sin(a)
        h_rings.append([bm_rim.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in hub])
    for i in range(20):
        r0, r1 = h_rings[i], h_rings[(i + 1) % 20]
        for j in range(len(hub)):
            jn = (j + 1) % len(hub)
            bm_rim.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    # 10 Directional Swept Turbine Spokes!
    x_hub = sign_out * (half_w * 0.42)
    x_tip = sign_out * (half_w * 0.85)
    twist = 0.24 if is_left else -0.24
    for k in range(10):
        a0 = (2.0 * math.pi * k) / 10.0
        a1 = a0 + twist
        p0 = Vector((x_hub, math.cos(a0) * 0.058, math.sin(a0) * 0.058))
        p1 = Vector((x_tip, math.cos(a1) * (rim_r - 0.012), math.sin(a1) * (rim_r - 0.012)))
        add_turbine_spoke(bm_rim, p0, p1, w0=0.024, w1=0.017, d=0.018, sign_out=sign_out)

    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w)

    # Signature Speedtail Front Gloss Carbon Aero Wheel-Disc Cover (with subtle outer cooling slot!)
    if with_front_aero_cover:
        bm_cov = bmesh.new()
        cov_prof = [
            (sign_out * (half_w * 0.86), 0.042),
            (sign_out * (half_w * 0.94), 0.055),
            (sign_out * (half_w * 0.95), rim_r * 0.56),
            (sign_out * (half_w * 0.93), rim_r * 0.84),
            (sign_out * (half_w * 0.86), rim_r * 0.86),
            (sign_out * (half_w * 0.86), 0.042),
        ]
        c_rings = []
        for i in range(32):
            a = (2.0 * math.pi * i) / 32
            cy, cz = math.cos(a), math.sin(a)
            c_rings.append([bm_cov.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in cov_prof])
        for i in range(32):
            r0, r1 = c_rings[i], c_rings[(i + 1) % 32]
            for j in range(len(cov_prof) - 1):
                bm_cov.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
        finish_object(f"{prefix}_AERO_COVER", bm_cov, mats["carbonTrim"], parent, subsurf=0, weighted_normal=True, uv_mode="disc", uv_param=rim_r)

    # Gold Center-Lock Nut
    bm_cap = bmesh.new()
    cap_x = sign_out * (half_w * (0.96 if with_front_aero_cover else 0.54))
    ret = bmesh.ops.create_cone(bm_cap, cap_ends=True, cap_tris=False, segments=12, radius1=0.036, radius2=0.030, depth=0.022)
    bmesh.ops.transform(bm_cap, matrix=Matrix.Translation((cap_x, 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"), verts=ret["verts"])
    finish_object(f"{prefix}_CAP", bm_cap, mats["badgeYellow"], parent, subsurf=0)


def build_brake_rotor(name: str, parent: bpy.types.Object, mat: bpy.types.Material, rotor_r: float, is_left: bool) -> None:
    bm = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    x_disc = sign_out * 0.018
    profile = [
        (x_disc - 0.014, 0.068),
        (x_disc - 0.014, rotor_r),
        (x_disc + 0.014, rotor_r),
        (x_disc + 0.014, rotor_r * 0.46),
        (x_disc + sign_out * 0.026, rotor_r * 0.44),
        (x_disc + sign_out * 0.026, 0.068),
    ]
    segs = 32
    rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile])
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(len(profile)):
            jn = (j + 1) % len(profile)
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    finish_object(name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="disc", uv_param=rotor_r)


def build_caliper(prefix: str, parent: bpy.types.Object, mats: dict[str, bpy.types.Material], rotor_r: float, is_front: bool, is_left: bool) -> None:
    bm_cal = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    dir_y = -1.0 if is_front else +1.0
    r_mid = rotor_r - 0.018
    r_in = r_mid - 0.040
    r_out = r_mid + 0.038
    arc = 1.16 if is_front else 0.94
    x_c = sign_out * 0.024
    ht = 0.036
    rings = []
    for i in range(11):
        t = i / 10.0
        a = -arc * 0.5 + t * arc
        ro = r_out + 0.006 * math.sin(t * math.pi)
        cy, cz = math.cos(a) * dir_y, math.sin(a)
        rings.append([
            bm_cal.verts.new(Vector((x_c - ht, cy * r_in, cz * r_in))),
            bm_cal.verts.new(Vector((x_c - ht, cy * ro, cz * ro))),
            bm_cal.verts.new(Vector((x_c + ht, cy * ro, cz * ro))),
            bm_cal.verts.new(Vector((x_c + ht, cy * r_in, cz * r_in))),
        ])
    for i in range(10):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_cal.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_cal.faces.new(list(reversed(rings[0])))
    bm_cal.faces.new(rings[-1])
    finish_object(f"{prefix}_BODY", bm_cal, mats["brakeCaliper"], parent, subsurf=1, weighted_normal=True)


def build_all_wheels(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> None:
    corners = [
        ("FL", True, True, -FRONT_TRACK_HALF, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_TIRE_HW, 0.242, 0.195, True),
        ("FR", True, False, +FRONT_TRACK_HALF, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_TIRE_HW, 0.242, 0.195, True),
        ("RL", False, True, -REAR_TRACK_HALF, REAR_AXLE_Y, REAR_TIRE_R, REAR_TIRE_HW, 0.254, 0.190, False),
        ("RR", False, False, +REAR_TRACK_HALF, REAR_AXLE_Y, REAR_TIRE_R, REAR_TIRE_HW, 0.254, 0.190, False),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r, has_cover) in corners:
        w_empty = make_empty(f"WHEEL_{cid}", root, loc=(hx, hy, tire_r))
        build_tire_mesh(f"WHEEL_{cid}_TIRE", w_empty, mats["tire"], tire_r, tire_hw, rim_r)
        build_turbine_rim_and_aero_cover(f"WHEEL_{cid}", w_empty, mats, rim_r, tire_hw, is_left, has_cover)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", w_empty, mats["brakeRotor"], rotor_r, is_left)

        c_empty = make_empty(f"CALIPER_{cid}", root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", c_empty, mats, rotor_r, is_front, is_left)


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


def build_moyu_lm_longtail(subdiv: int = 2) -> None:
    clear_scene()
    mats = create_material_library()

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    build_longtail_body_shell(chassis, mats, subdiv=subdiv)
    build_teardrop_canopy(chassis, mats, subdiv=subdiv)
    build_longtail_carbon_aero(chassis, mats)
    build_underbody_and_lights(chassis, mats)
    build_longtail_interior(chassis, mats)
    build_all_wheels(car_root, mats)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate Moyu LM-99 Longtail Class-A SubD Streamliner Hypercar GLB")
    p.add_argument("--out", default="/tmp/moyu-lm-longtail-raw.glb", help="Output GLB file path")
    p.add_argument("--subdiv", type=int, default=2, help="Catmull-Clark SubSurf level (default: 2)")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    build_moyu_lm_longtail(subdiv=args.subdiv)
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
    print("=== Moyu LM-99 Longtail Blender SubD Build Complete ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"SubSurf:   Level {args.subdiv}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
