#!/usr/bin/env python3
"""
Horizon 6 JDM Street & Touge Family — 100% Original MIT Blender 5.3 SubD Vehicle Generator.

Generates 3 iconic Japanese street vehicles from JSON blueprints:
  1. touge-86-pophead    (Touge-86 Apex Hatch — AE86/FC3S inspired 3-door wedge liftback)
  2. wangan-r34-widebody (Wangan-34 Midnight GT — R34 GT-R/A80 inspired widebody coupe)
  3. tokyo-kei-box       (Tokyo-Kei Micro Custom — tall street-tuned micro Kei-van)

Coordinate convention:
  - Authored in Blender Z-up (+X right, +Y forward, +Z up, minZ = 0.000 m).
  - Exported with export_yup=True -> canonical moyu-threejs (-Z forward, +Y up, +X right, minY = 0.000 m).

License: MIT (100% original clean-room procedural geometry).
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
# Canonical Material Library (`moyuSlot` contract)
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
    paint = bp["paint"]
    body_rgba = hex_to_rgba(paint["baseHex"])
    metal = float(paint.get("metalness", 0.45))
    mats = {
        "bodyPaint": make_material(
            "mat_bodyPaint", "bodyPaint", body_rgba, metallic=metal, roughness=0.18, coat=1.0
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.045, 0.05, 0.06, 1.0), metallic=0.18, roughness=0.25, coat=0.9
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.05, 0.10, 0.15, 0.34), metallic=0.12, roughness=0.04, coat=1.0, blend=True
        ),
        "underbody": make_material(
            "mat_underbody", "darkTrim", (0.028, 0.030, 0.036, 1.0), metallic=0.12, roughness=0.52
        ),
        "rim": make_material(
            "mat_rim", "rim", (0.76, 0.78, 0.82, 1.0), metallic=0.92, roughness=0.18, coat=0.45
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.045, 0.048, 0.052, 1.0), metallic=0.0, roughness=0.78
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.62, 0.65, 0.70, 1.0), metallic=0.70, roughness=0.28
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", (0.94, 0.70, 0.03, 1.0), metallic=0.25, roughness=0.20, coat=0.95
        ),
        "headlight": make_material(
            "mat_headlight", "headlight", (0.94, 0.98, 1.0, 1.0), metallic=0.10, roughness=0.06,
            emissive=(0.90, 0.96, 1.0), emissive_strength=5.0
        ),
        "taillight": make_material(
            "mat_taillight", "taillight", (0.72, 0.02, 0.04, 1.0), metallic=0.10, roughness=0.08,
            emissive=(1.0, 0.06, 0.10), emissive_strength=4.8
        ),
        "chromeTrim": make_material(
            "mat_chromeTrim", "chrome", (0.86, 0.89, 0.94, 1.0), metallic=0.98, roughness=0.09
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.96, 0.76, 0.02, 1.0), metallic=0.22, roughness=0.18, coat=1.0
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.065, 0.070, 0.082, 1.0), metallic=0.02, roughness=0.68
        ),
        "interiorTrim": make_material(
            "mat_interiorTrim", "interiorAccent", (0.58, 0.06, 0.08, 1.0), metallic=0.06, roughness=0.46
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.038, 0.040, 0.048, 1.0), metallic=0.0, roughness=0.88
        ),
    }
    if "roofHex" in paint:
        mats["roofPaint"] = make_material(
            "mat_bodyPaint_roof", "bodyPaint", hex_to_rgba(paint["roofHex"]), metallic=0.22, roughness=0.18, coat=1.0
        )
    else:
        mats["roofPaint"] = mats["bodyPaint"]
    return mats


# ---------------------------------------------------------------------------
# UV & BMesh Geometry Primitives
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
    inv_w = 0.5 / max(0.04, half_width)
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = clamp(co.x * inv_w + 0.5, 0.0, 1.0)
            v = (math.atan2(co.y, co.z) / (2.0 * math.pi)) + 0.5
            loop[uv_layer].uv = (u, v)


def apply_polar_disc_uvs(bm: bmesh.types.BMesh, radius: float) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    inv_r = 0.5 / max(0.04, radius)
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
        m_wn.weight = 70

    return obj


def make_empty(name: str, parent: bpy.types.Object | None, loc=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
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


def add_rect_beam(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    width: float,
    height: float,
    bevel: float = 0.0,
) -> None:
    """Crisp chamfered rectangular structural beam (A/B/C pillars, window mullions, headers)."""
    d = p1 - p0
    length = d.length
    if length < 1e-5:
        return
    tan = d / length
    up_ref = Vector((0.0, 0.0, 1.0))
    if abs(tan.dot(up_ref)) > 0.92:
        up_ref = Vector((0.0, 1.0, 0.0))
    side = tan.cross(up_ref).normalized()
    up = side.cross(tan).normalized()
    hw, hh = width * 0.5, height * 0.5
    corners = [(-hw, -hh), (+hw, -hh), (+hw, +hh), (-hw, +hh)]
    r0 = [bm.verts.new(p0 + side * cx + up * cz) for (cx, cz) in corners]
    r1 = [bm.verts.new(p1 + side * cx + up * cz) for (cx, cz) in corners]
    for i in range(4):
        inext = (i + 1) % 4
        bm.faces.new((r0[i], r0[inext], r1[inext], r1[i]))
    bm.faces.new(list(reversed(r0)))
    bm.faces.new(r1)
    if bevel > 0.0:
        vset = set(r0 + r1)
        edges = [e for e in bm.edges if e.verts[0] in vset and e.verts[1] in vset]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=1, affect="EDGES", clamp_overlap=True)


def add_extruded_poly_x(
    bm: bmesh.types.BMesh,
    poly_yz: list[tuple[float, float]],
    x0: float,
    x1: float,
) -> None:
    v0 = [bm.verts.new(Vector((x0, py, pz))) for (py, pz) in poly_yz]
    v1 = [bm.verts.new(Vector((x1, py, pz))) for (py, pz) in poly_yz]
    bm.faces.new(list(reversed(v0)))
    bm.faces.new(v1)
    n = len(poly_yz)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((v0[i], v0[j], v1[j], v1[i]))


def add_cylinder_y(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    r_outer: float,
    depth: float,
    r_inner: float = 0.0,
    segs: int = 24,
    rot_z: float = 0.0,
    rot_x: float = 0.0,
) -> None:
    cx, cy, cz = center
    rot_m = Matrix.Rotation(rot_z, 4, "Z") @ Matrix.Rotation(rot_x, 4, "X")
    base_m = Matrix.Translation(Vector((cx, cy, cz))) @ rot_m
    half_d = depth * 0.5

    if r_inner <= 0.0:
        r0, r1 = [], []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            px, pz = math.cos(a) * r_outer, math.sin(a) * r_outer
            r0.append(bm.verts.new(base_m @ Vector((px, -half_d, pz))))
            r1.append(bm.verts.new(base_m @ Vector((px, +half_d, pz))))
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
        bm.faces.new(list(reversed(r0)))
        bm.faces.new(r1)
    else:
        rings = []
        profile = [(-half_d, r_outer), (+half_d, r_outer), (+half_d, r_inner), (-half_d, r_inner)]
        for (py, rr) in profile:
            ring = []
            for s in range(segs):
                a = (2.0 * math.pi * s) / segs
                v = base_m @ Vector((math.cos(a) * rr, py, math.sin(a) * rr))
                ring.append(bm.verts.new(v))
            rings.append(ring)
        for ri in range(4):
            rn = (ri + 1) % 4
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((rings[ri][s], rings[ri][sn], rings[rn][sn], rings[rn][s]))


def close_grid_end_watertight(
    bm: bmesh.types.BMesh,
    crease_layer: Any,
    end_row: list[bmesh.types.BMVert],
    y_push: float,
    is_front: bool,
    crease_weight: float = 0.90,
) -> None:
    """
    Topologically close the front or rear end of a mirrored body-shell grid all the way
    to the x=0 centerline so Catmull-Clark SubSurf produces a 100% watertight flat-beveled
    fascia/transom with ZERO floating ovals or corner gaps!
    """
    n_cols = len(end_row)
    # 1. Outer crisp bevel ring
    bevel_ring = []
    for c in range(n_cols):
        p = end_row[c].co
        bx = p.x * 0.96 if c < n_cols - 1 else 0.0
        by = p.y + y_push
        bevel_ring.append(bm.verts.new(Vector((bx, by, p.z))))

    # 2. Inner flat closing strip converging cleanly to centerline x = 0 at each height!
    y_flat = bevel_ring[-1].co.y + (0.008 if is_front else -0.008)
    mid_ring = []
    ctr_ring = []
    for c in range(n_cols):
        p = bevel_ring[c].co
        mid_ring.append(bm.verts.new(Vector((p.x * 0.50 if c < n_cols - 1 else 0.0, lerp(p.y, y_flat, 0.65), p.z))))
        ctr_ring.append(bm.verts.new(Vector((0.0, y_flat, p.z))))

    for c in range(n_cols - 1):
        if is_front:
            bm.faces.new((end_row[c], bevel_ring[c], bevel_ring[c + 1], end_row[c + 1]))
            bm.faces.new((bevel_ring[c], mid_ring[c], mid_ring[c + 1], bevel_ring[c + 1]))
            bm.faces.new((mid_ring[c], ctr_ring[c], ctr_ring[c + 1], mid_ring[c + 1]))
        else:
            bm.faces.new((bevel_ring[c], end_row[c], end_row[c + 1], bevel_ring[c + 1]))
            bm.faces.new((mid_ring[c], bevel_ring[c], bevel_ring[c + 1], mid_ring[c + 1]))
            bm.faces.new((ctr_ring[c], mid_ring[c], mid_ring[c + 1], ctr_ring[c + 1]))

    bm.edges.ensure_lookup_table()
    for c in range(n_cols - 1):
        for pair in [(end_row[c], end_row[c + 1]), (bevel_ring[c], bevel_ring[c + 1])]:
            e = bm.edges.get(pair)
            if e is not None:
                e[crease_layer] = crease_weight


def arch_height_at(
    y: float,
    axle_y: float,
    hub_z: float,
    arch_r: float,
    floor_z: float,
    squared: float = 0.0,
) -> tuple[float, float]:
    dy = abs(y - axle_y)
    if dy < arch_r * 0.992:
        t = dy / arch_r
        if squared > 0.0:
            p = lerp(2.0, 3.6, squared)
            z_arc = hub_z + arch_r * ((max(0.0, 1.0 - (t ** p))) ** (1.0 / p))
        else:
            z_arc = hub_z + math.sqrt(max(0.0, arch_r * arch_r - dy * dy))
        return max(floor_z + 0.02, z_arc), 1.0
    return floor_z + 0.02, 0.0


# ---------------------------------------------------------------------------
# Precision Wheel Builders (3 Bespoke Sculpted JDM Rim Styles)
# ---------------------------------------------------------------------------
def build_tire_mesh(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
    chunky_sidewall: float = 0.0,
) -> bpy.types.Object:
    bm = bmesh.new()
    bulge = 1.035 + 0.045 * chunky_sidewall
    shoulder = 0.85 - 0.04 * chunky_sidewall
    profile_2d = [
        (-half_w * 0.88, rim_r - 0.002),
        (-half_w * 0.96, lerp(rim_r, outer_r, 0.14)),
        (-half_w * bulge, lerp(rim_r, outer_r, 0.48)),
        (-half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (-half_w * shoulder, outer_r - 0.007),
        (-half_w * 0.52, outer_r),
        (0.0, outer_r + 0.002),
        (+half_w * 0.52, outer_r),
        (+half_w * shoulder, outer_r - 0.007),
        (+half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (+half_w * bulge, lerp(rim_r, outer_r, 0.48)),
        (+half_w * 0.96, lerp(rim_r, outer_r, 0.14)),
        (+half_w * 0.88, rim_r - 0.002),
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
        name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="wheel", uv_param=half_w
    )


def add_flat_blade_spoke(
    bm: bmesh.types.BMesh,
    pts: list[tuple[Vector, float, float]],
    sign_out: float,
    crown: float = 0.002,
    face_ratio: float = 0.82,
) -> None:
    out_x = Vector((sign_out, 0.0, 0.0))
    rings = []
    n = len(pts)
    for i, (pt, w, d) in enumerate(pts):
        if i == 0:
            axis = pts[1][0] - pts[0][0]
        elif i == n - 1:
            axis = pts[-1][0] - pts[-2][0]
        else:
            axis = pts[i + 1][0] - pts[i - 1][0]
        axis_yz = Vector((0.0, axis.y, axis.z))
        if axis_yz.length < 1e-6:
            axis_yz = Vector((0.0, 1.0, 0.0))
        else:
            axis_yz.normalize()
        tang = Vector((0.0, -axis_yz.z, axis_yz.y))
        hw = w * 0.5
        hw_f = hw * face_ratio
        ring = [
            bm.verts.new(pt + tang * hw_f + out_x * crown),
            bm.verts.new(pt + out_x * (crown + 0.002)),
            bm.verts.new(pt - tang * hw_f + out_x * crown),
            bm.verts.new(pt - tang * hw - out_x * 0.0045),
            bm.verts.new(pt - tang * (hw * 0.84) - out_x * d),
            bm.verts.new(pt + tang * (hw * 0.84) - out_x * d),
            bm.verts.new(pt + tang * hw - out_x * 0.0045),
        ]
        rings.append(ring)

    n_ring = len(rings[0])
    for i in range(n - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(n_ring):
            sn = (s + 1) % n_ring
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def add_lathe_profile_x(
    bm: bmesh.types.BMesh,
    profile: list[tuple[float, float]],
    segs: int = 36,
    closed_profile: bool = True,
) -> None:
    rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile])
    np_pts = len(profile)
    j_end = np_pts if closed_profile else np_pts - 1
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(j_end):
            jn = (j + 1) % np_pts
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))


def build_jdm_rim(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    style: str,
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    if style == "watanabe8":
        barrel = [
            (-sign_out * half_w * 0.86, rim_r - 0.015),
            (-sign_out * half_w * 0.88, rim_r + 0.004),
            (+sign_out * half_w * 0.86, rim_r + 0.004),
            (+sign_out * half_w * 0.94, rim_r + 0.008),
            (+sign_out * half_w * 0.94, rim_r - 0.010),
            (+sign_out * half_w * 0.62, rim_r - 0.014),
            (+sign_out * half_w * 0.42, rim_r - 0.025),
            (-sign_out * half_w * 0.80, rim_r - 0.024),
        ]
        add_lathe_profile_x(bm_rim, barrel, segs=36, closed_profile=True)

        hub = [
            (sign_out * 0.012, 0.068),
            (sign_out * (half_w * 0.48), 0.072),
            (sign_out * (half_w * 0.56), 0.056),
            (sign_out * (half_w * 0.34), 0.044),
            (sign_out * (half_w * 0.34), 0.026),
            (sign_out * 0.012, 0.026),
        ]
        add_lathe_profile_x(bm_rim, hub, segs=24, closed_profile=True)

        r0 = 0.054
        r_mid = lerp(r0, rim_r - 0.018, 0.52)
        r1 = rim_r - 0.014
        for k in range(8):
            a = (2.0 * math.pi * k) / 8.0
            ca, sa = math.cos(a), math.sin(a)
            pts = [
                (Vector((sign_out * (half_w * 0.44), ca * r0, sa * r0)), 0.032, 0.022),
                (Vector((sign_out * (half_w * 0.64), ca * r_mid, sa * r_mid)), 0.035, 0.024),
                (Vector((sign_out * (half_w * 0.52), ca * r1, sa * r1)), 0.029, 0.020),
            ]
            add_flat_blade_spoke(bm_rim, pts, sign_out, crown=0.008, face_ratio=0.62)

        lug_count, lug_r, lug_x = 4, 0.046, sign_out * (half_w * 0.46)
        cap_r, cap_x, cap_mat = 0.028, sign_out * (half_w * 0.42), mats["badgeYellow"]

    elif style == "te37_6spoke":
        barrel = [
            (-sign_out * half_w * 0.86, rim_r - 0.016),
            (-sign_out * half_w * 0.88, rim_r + 0.005),
            (+sign_out * half_w * 0.86, rim_r + 0.005),
            (+sign_out * half_w * 0.94, rim_r + 0.009),
            (+sign_out * half_w * 0.94, rim_r - 0.012),
            (+sign_out * half_w * 0.72, rim_r - 0.018),
            (+sign_out * half_w * 0.60, rim_r - 0.028),
            (-sign_out * half_w * 0.82, rim_r - 0.026),
        ]
        add_lathe_profile_x(bm_rim, barrel, segs=36, closed_profile=True)

        hub = [
            (sign_out * 0.015, 0.082),
            (sign_out * (half_w * 0.34), 0.086),
            (sign_out * (half_w * 0.40), 0.070),
            (sign_out * (half_w * 0.24), 0.056),
            (sign_out * (half_w * 0.24), 0.032),
            (sign_out * 0.015, 0.032),
        ]
        add_lathe_profile_x(bm_rim, hub, segs=24, closed_profile=True)

        r0 = 0.068
        r_mid = lerp(r0, rim_r - 0.016, 0.52)
        r1 = rim_r - 0.014
        for k in range(6):
            a = (2.0 * math.pi * k) / 6.0
            ca, sa = math.cos(a), math.sin(a)
            pts = [
                (Vector((sign_out * (half_w * 0.32), ca * r0, sa * r0)), 0.056, 0.026),
                (Vector((sign_out * (half_w * 0.56), ca * r_mid, sa * r_mid)), 0.052, 0.024),
                (Vector((sign_out * (half_w * 0.78), ca * r1, sa * r1)), 0.047, 0.022),
            ]
            add_flat_blade_spoke(bm_rim, pts, sign_out, crown=0.002, face_ratio=0.84)

        lug_count, lug_r, lug_x = 5, 0.056, sign_out * (half_w * 0.34)
        cap_r, cap_x, cap_mat = 0.034, sign_out * (half_w * 0.30), mats["badgeYellow"]

    else:
        barrel = [
            (-sign_out * half_w * 0.85, rim_r - 0.013),
            (-sign_out * half_w * 0.88, rim_r + 0.004),
            (+sign_out * half_w * 0.86, rim_r + 0.004),
            (+sign_out * half_w * 0.95, rim_r + 0.008),
            (+sign_out * half_w * 0.95, rim_r - 0.009),
            (+sign_out * half_w * 0.55, rim_r - 0.013),
            (+sign_out * half_w * 0.38, rim_r - 0.022),
            (-sign_out * half_w * 0.80, rim_r - 0.020),
        ]
        add_lathe_profile_x(bm_rim, barrel, segs=32, closed_profile=True)

        hub = [
            (sign_out * 0.010, 0.066),
            (sign_out * (half_w * 0.46), 0.072),
            (sign_out * (half_w * 0.52), 0.054),
            (sign_out * (half_w * 0.52), 0.024),
            (sign_out * 0.010, 0.024),
        ]
        add_lathe_profile_x(bm_rim, hub, segs=24, closed_profile=True)

        r0 = 0.048
        r_mid = lerp(r0, rim_r - 0.012, 0.55)
        r1 = rim_r - 0.011
        for k in range(4):
            a = (2.0 * math.pi * k) / 4.0 + math.pi * 0.25
            ca, sa = math.cos(a), math.sin(a)
            pts = [
                (Vector((sign_out * (half_w * 0.44), ca * r0, sa * r0)), 0.056, 0.020),
                (Vector((sign_out * (half_w * 0.52), ca * r_mid, sa * r_mid)), 0.054, 0.019),
                (Vector((sign_out * (half_w * 0.54), ca * r1, sa * r1)), 0.050, 0.018),
            ]
            add_flat_blade_spoke(bm_rim, pts, sign_out, crown=0.002, face_ratio=0.86)

        lug_count, lug_r, lug_x = 4, 0.045, sign_out * (half_w * 0.48)
        cap_r, cap_x, cap_mat = 0.032, sign_out * (half_w * 0.54), mats["chromeTrim"]

    finish_object(
        f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, weighted_normal=True, smooth=True,
        uv_mode="wheel", uv_param=half_w
    )

    bm_cap = bmesh.new()
    ret = bmesh.ops.create_cone(
        bm_cap, cap_ends=True, cap_tris=False, segments=16, radius1=cap_r, radius2=cap_r * 0.88, depth=0.022
    )
    bmesh.ops.transform(
        bm_cap,
        matrix=Matrix.Translation((cap_x, 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret["verts"],
    )
    finish_object(f"{prefix}_CAP", bm_cap, cap_mat, parent, subsurf=0)

    bm_lugs = bmesh.new()
    for k in range(lug_count):
        a = (2.0 * math.pi * k) / lug_count + math.pi / lug_count
        ret = bmesh.ops.create_cone(
            bm_lugs, cap_ends=True, cap_tris=False, segments=6, radius1=0.009, radius2=0.008, depth=0.020
        )
        bmesh.ops.transform(
            bm_lugs,
            matrix=Matrix.Translation((lug_x, math.cos(a) * lug_r, math.sin(a) * lug_r))
            @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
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
        (x_disc - 0.012, rotor_r * 0.34),
        (x_disc - 0.012, rotor_r),
        (x_disc + 0.012, rotor_r),
        (x_disc + 0.012, rotor_r * 0.48),
        (x_disc + sign_out * 0.024, rotor_r * 0.46),
        (x_disc + sign_out * 0.024, rotor_r * 0.34),
    ]
    add_lathe_profile_x(bm, profile, segs=32, closed_profile=True)
    return finish_object(
        name, bm, mat, parent, subsurf=0, weighted_normal=True, smooth=True, uv_mode="disc", uv_param=rotor_r
    )


def build_caliper(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rotor_r: float,
    is_front: bool,
    is_left: bool,
    scale_factor: float = 1.0,
) -> None:
    bm_cal = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    dir_y = -1.0 if is_front else +1.0
    r_mid = rotor_r - 0.016 * scale_factor
    r_in = r_mid - 0.036 * scale_factor
    r_out = r_mid + 0.034 * scale_factor
    arc = 1.16 if is_front else 0.94
    x_center = sign_out * 0.018
    half_thick = 0.030 * scale_factor

    arc_segs = 10
    rings = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        a = -arc * 0.5 + t * arc
        bulge = 0.006 * scale_factor * math.sin(t * math.pi)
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
        a = frac * arc
        py = math.cos(a) * r_mid * dir_y
        pz = math.sin(a) * r_mid
        ret = bmesh.ops.create_cone(
            bm_pins, cap_ends=True, cap_tris=False, segments=8,
            radius1=0.005 * scale_factor, radius2=0.005 * scale_factor, depth=0.074 * scale_factor
        )
        bmesh.ops.transform(
            bm_pins,
            matrix=Matrix.Translation((x_center, py, pz)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_PINS", bm_pins, mats["chromeTrim"], parent, subsurf=0)


def build_all_wheels(root: bpy.types.Object, mats: dict[str, bpy.types.Material], bp: dict[str, Any]) -> None:
    d = bp["dimensionsM"]
    w = bp["wheels"]
    style = w["style"]
    chunky = 1.0 if style == "kei_dish4" else (0.55 if style == "watanabe8" else 0.0)
    cal_scale = 0.72 if style == "kei_dish4" else (0.85 if style == "watanabe8" else 1.04)

    corners = [
        ("FL", True, True, -d["frontTrackHalf"], d["frontAxleY"], w["frontTireR"], w["frontTireHw"], w["frontRimR"], w["frontRotorR"]),
        ("FR", True, False, +d["frontTrackHalf"], d["frontAxleY"], w["frontTireR"], w["frontTireHw"], w["frontRimR"], w["frontRotorR"]),
        ("RL", False, True, -d["rearTrackHalf"], d["rearAxleY"], w["rearTireR"], w["rearTireHw"], w["rearRimR"], w["rearRotorR"]),
        ("RR", False, False, +d["rearTrackHalf"], d["rearAxleY"], w["rearTireR"], w["rearTireHw"], w["rearRimR"], w["rearRotorR"]),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r) in corners:
        w_empty = make_empty(f"WHEEL_{cid}", root, loc=(hx, hy, tire_r))
        build_tire_mesh(f"WHEEL_{cid}_TIRE", w_empty, mats["tire"], tire_r, tire_hw, rim_r, chunky_sidewall=chunky)
        build_jdm_rim(f"WHEEL_{cid}", w_empty, mats, style, rim_r, tire_hw, is_left)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", w_empty, mats["brakeRotor"], rotor_r, is_left)

        c_empty = make_empty(f"CALIPER_{cid}", root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", c_empty, mats, rotor_r, is_front, is_left, scale_factor=cal_scale)


def add_underbody_and_liners(
    bm: bmesh.types.BMesh,
    front_axle_y: float,
    rear_axle_y: float,
    f_tire_r: float,
    r_tire_r: float,
    f_arch_r: float,
    r_arch_r: float,
    floor_z: float,
    x_in_f: float,
    x_out_f: float,
    x_in_r: float,
    x_out_r: float,
    y_min: float,
    y_max: float,
    max_z_fn_f,
    max_z_fn_r,
    squared: float = 0.0,
) -> None:
    """
    Watertight wheel-well arch liners + notched underbody floor tray that NEVER slices
    into the front or rear wheel wells!
    """
    # Center cabin floor pan strictly between front & rear wheel wells (full body width!)
    y_mid_lo = rear_axle_y + r_arch_r + 0.04
    y_mid_hi = front_axle_y - f_arch_r - 0.04
    mid_hw = min(x_out_f, x_out_r) - 0.04
    if y_mid_hi > y_mid_lo:
        add_box(bm, (mid_hw * 0.5, 0.5 * (y_mid_lo + y_mid_hi), floor_z + 0.015), (mid_hw, y_mid_hi - y_mid_lo, 0.028))

    # Narrow central chassis spine rails running safely INSIDE the inner wheel wells (x <= x_in - 0.03)!
    spine_hw = min(x_in_f, x_in_r) - 0.025
    add_box(bm, (spine_hw * 0.5, 0.5 * (y_min + y_max), floor_z + 0.016), (spine_hw, y_max - y_min, 0.028))

    # Cylindrical / squared inner wheel-well liners + opaque inner bulkhead walls
    arch_faces = []
    for (axle_y, hub_z, arch_r, x_in, x_out, max_z_fn) in [
        (front_axle_y, f_tire_r, f_arch_r + 0.006, x_in_f, x_out_f, max_z_fn_f),
        (rear_axle_y, r_tire_r, r_arch_r + 0.006, x_in_r, x_out_r, max_z_fn_r),
    ]:
        segs = 20
        inner_ring, outer_ring = [], []
        for s in range(segs + 1):
            ang = lerp(-0.18, math.pi + 0.18, s / segs)
            wy = axle_y + math.cos(ang) * arch_r
            if squared > 0.0:
                wz_raw, _ = arch_height_at(wy, axle_y, hub_z, arch_r, floor_z, squared=squared)
            else:
                wz_raw = max(floor_z, hub_z + math.sin(ang) * arch_r)
            z_cap = max_z_fn(wy) - 0.026
            wz = max(floor_z + 0.015, min(wz_raw, z_cap))
            inner_ring.append(bm.verts.new(Vector((x_in, wy, wz))))
            outer_ring.append(bm.verts.new(Vector((x_out, wy, wz))))
        for s in range(segs):
            f = bm.faces.new((inner_ring[s], inner_ring[s + 1], outer_ring[s + 1], outer_ring[s]))
            arch_faces.append(f)
        hub_v = bm.verts.new(Vector((x_in, axle_y, hub_z)))
        for s in range(segs):
            bm.faces.new((hub_v, inner_ring[s], inner_ring[s + 1]))
    bmesh.ops.solidify(bm, geom=arch_faces, thickness=0.012)


def build_rhd_steer_wheel(
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    loc: tuple[float, float, float],
    tilt_deg: float = -22.0,
    radius: float = 0.165,
) -> bpy.types.Object:
    steer_node = make_empty("STEER", parent, loc=loc)
    steer_node.rotation_euler = (math.radians(tilt_deg), 0.0, 0.0)
    bm = bmesh.new()
    segs = 28
    rim_pts = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        rim_pts.append(Vector((math.cos(a) * radius, 0.0, math.sin(a) * radius)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm, rim_pts, radius_x=0.016, radius_z=0.016, segs=8, closed_caps=False)
    add_box(bm, (0.0, 0.024, 0.0), (0.088, 0.056, 0.088), bevel=0.014)
    add_box(bm, (-radius * 0.52, 0.014, -0.008), (radius * 0.85, 0.018, 0.032), bevel=0.004)
    add_box(bm, (+radius * 0.52, 0.014, -0.008), (radius * 0.85, 0.018, 0.032), bevel=0.004)
    add_box(bm, (0.0, 0.014, -radius * 0.50), (0.036, 0.018, radius * 0.82), bevel=0.004)
    finish_object("steer_wheel_rim", bm, mats["interiorLeather"], steer_node, subsurf=0)
    return steer_node


# ===========================================================================
# CAR 1: TOUGE-86 APEX HATCH (AE86 / FC3S Inspired 3-Door Wedge Liftback)
# ===========================================================================
def build_touge_86(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
) -> None:
    d = bp["dimensionsM"]
    w = bp["wheels"]
    subdiv = int(bp.get("subdiv", 2))

    f_axle = d["frontAxleY"]
    r_axle = d["rearAxleY"]
    f_arch_r = w["frontTireR"] + w["archClearance"]
    r_arch_r = w["rearTireR"] + w["archClearance"]
    floor_z = d["floorZ"]

    def half_w(y: float) -> float:
        nose_taper = 1.0 - 0.060 * (smoothstep(1.52, 2.08, y) ** 1.6)
        tail_taper = 1.0 - 0.050 * (smoothstep(-1.60, -2.08, y) ** 1.5)
        f_flare = 0.022 * gauss(y, f_axle, 0.34)
        r_flare = 0.028 * gauss(y, r_axle, 0.38)
        return clamp((0.822 + f_flare + r_flare) * nose_taper * tail_taper, 0.72, 0.850)

    def belt_z(y: float) -> float:
        if y >= 0.58:
            t = smoothstep(0.58, 2.08, y)
            return lerp(0.810, 0.545, t ** 1.05)
        elif y >= -1.25:
            t = smoothstep(0.58, -1.25, y)
            return lerp(0.810, 0.865, t)
        else:
            t = smoothstep(-1.25, -2.08, y)
            return lerp(0.865, 0.840, t)

    def hood_ctr_z(y: float) -> float:
        bz = belt_z(y)
        if y >= 0.58:
            return bz + 0.026 * (1.0 - 0.35 * smoothstep(1.40, 2.08, y))
        elif y >= -1.25:
            return bz
        else:
            return bz + 0.015

    # --- 1. Watertight Crisp Japanese Wedge Lower Body Shell ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.06, -1.96, -1.80, -1.62,
        -1.51, -1.43, -1.32, -1.18, -1.04, -0.93, -0.85,
        -0.68, -0.40, -0.05, +0.28, +0.58, +0.76,
        +0.89, +0.97, +1.08, +1.22, +1.36, +1.47, +1.55,
        +1.70, +1.86, +1.99, +2.07,
    ]

    grid = []
    for y in y_stations:
        hw = half_w(y)
        bz = belt_z(y)
        cz = hood_ctr_z(y)
        fa_z, in_fa = arch_height_at(y, f_axle, w["frontTireR"], f_arch_r, floor_z, squared=0.16)
        ra_z, in_ra = arch_height_at(y, r_axle, w["rearTireR"], r_arch_r, floor_z, squared=0.16)

        if in_fa > 0.5:
            sill_z = fa_z
            flare = 0.016
        elif in_ra > 0.5:
            sill_z = ra_z
            flare = 0.018
        else:
            sill_z = floor_z + 0.036 + 0.08 * smoothstep(-1.75, -2.06, y) + 0.04 * smoothstep(1.86, 2.07, y)
            flare = 0.0

        x_bot = hw + flare
        z_mid = lerp(sill_z, bz, 0.50)
        z_hi = lerp(sill_z, bz, 0.88)

        p0 = (max(0.0, x_bot - 0.055), y, sill_z + 0.006)
        p1 = (max(0.0, x_bot - 0.008), y, sill_z)
        p2 = (max(0.0, x_bot + 0.004), y, z_mid)
        p3 = (max(0.0, hw + 0.002), y, z_hi)
        p4 = (max(0.0, hw - 0.030), y, bz)
        p5 = (max(0.0, hw * 0.78), y, bz + 0.010)
        if y >= 0.56:
            p6 = (max(0.0, hw * 0.44), y, lerp(bz + 0.012, cz, 0.72))
            p7 = (0.0, y, cz)
        elif y >= -1.82:
            p6 = (max(0.0, hw * 0.68), y, bz - 0.025)
            p7 = (0.0, y, 0.24)
        else:
            p6 = (max(0.0, hw * 0.44), y, lerp(bz + 0.008, cz, 0.75))
            p7 = (0.0, y, cz)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7]
        if y > 1.96:
            tn = smoothstep(1.96, 2.07, y)
            pts = [(x, y - 0.040 * tn * ((x / max(0.35, hw)) ** 2.0), z) for (x, _, z) in pts]
        elif y < -1.94:
            tt = smoothstep(-1.94, -2.06, y)
            pts = [(x, y + 0.024 * tt * ((x / max(0.35, hw)) ** 2.0), z) for (x, _, z) in pts]
        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Topologically welded watertight front nose & rear transom!
    close_grid_end_watertight(bm_body, crease, grid[-1], y_push=+0.016, is_front=True, crease_weight=0.90)
    close_grid_end_watertight(bm_body, crease, grid[0], y_push=-0.016, is_front=False, crease_weight=0.90)

    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.85), (3, 0.78), (4, 0.88), (5, 0.55)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = weight

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.38)

    # --- 2. Cohesive Flush 3-Door Liftback Greenhouse + Ducktail + Semi-Popped Headlight Lids ---
    bm_gh = bmesh.new()
    cr_gh = bm_gh.edges.layers.float.new("crease_edge")

    # Sculpted painted roof panel with front & rear headers
    roof_y = [+0.03, -0.20, -0.46, -0.72, -0.94]
    roof_z = [1.286, 1.308, 1.316, 1.308, 1.288]
    roof_x = [0.606, 0.603, 0.598, 0.592, 0.584]
    r_grid = []
    for i in range(len(roof_y)):
        ry, rz, rx = roof_y[i], roof_z[i], roof_x[i]
        r_grid.append([
            bm_gh.verts.new(Vector((rx, ry, rz - 0.010))),
            bm_gh.verts.new(Vector((rx * 0.72, ry, rz + 0.008))),
            bm_gh.verts.new(Vector((rx * 0.35, ry, rz + 0.015))),
            bm_gh.verts.new(Vector((0.0, ry, rz + 0.017))),
        ])
    for i in range(len(r_grid) - 1):
        for j in range(3):
            bm_gh.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))
    bmesh.ops.solidify(bm_gh, geom=bm_gh.faces[:], thickness=0.022)

    # Flush A-pillar, roof side rail, front windshield header & rear hatch header
    add_rect_beam(bm_gh, Vector((0.755, 0.56, 0.798)), Vector((0.602, 0.02, 1.284)), width=0.048, height=0.042, bevel=0.005)
    add_rect_beam(bm_gh, Vector((0.600, 0.02, 1.284)), Vector((0.584, -0.94, 1.284)), width=0.048, height=0.040, bevel=0.005)
    add_rect_beam(bm_gh, Vector((0.0, 0.03, 1.292)), Vector((0.602, 0.02, 1.284)), width=0.046, height=0.034, bevel=0.004)
    add_rect_beam(bm_gh, Vector((0.0, -0.94, 1.292)), Vector((0.584, -0.94, 1.284)), width=0.048, height=0.034, bevel=0.004)

    # Seamless flush fastback C-pillar sail & rear hatch side frame (aligned cleanly from roof corner to body belt!)
    # Lofted 4-station flush sail panel sitting flush on the greenhouse slope!
    c_stations = [
        (0.584, -0.92, -1.04, 1.282),
        (0.642, -1.16, -1.36, 1.135),
        (0.706, -1.42, -1.66, 0.985),
        (0.768, -1.66, -1.94, 0.848),
    ]
    c_rows = []
    for (cx, y_fwd, y_aft, cz) in c_stations:
        c_rows.append([
            bm_gh.verts.new(Vector((cx - 0.036, y_fwd, cz))),
            bm_gh.verts.new(Vector((cx + 0.004, y_fwd, cz))),
            bm_gh.verts.new(Vector((cx + 0.004, y_aft, cz))),
            bm_gh.verts.new(Vector((cx - 0.036, y_aft, cz))),
        ])
    for i in range(len(c_rows) - 1):
        r0, r1 = c_rows[i], c_rows[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_gh.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_gh.faces.new(list(reversed(c_rows[0])))
    bm_gh.faces.new(c_rows[-1])

    # Integrated flush AE86 Ducktail Rear Spoiler rooted directly into rear hatch deck!
    duck_pts = [
        (0.0, -1.84, 0.848, -2.075, 0.935),
        (0.46, -1.84, 0.845, -2.070, 0.932),
        (0.768, -1.84, 0.838, -2.045, 0.912),
    ]
    d_rows = []
    for (dx, y0, z0, y1, z1) in duck_pts:
        d_rows.append([
            bm_gh.verts.new(Vector((dx, y0, z0 + 0.006))),
            bm_gh.verts.new(Vector((dx, y1, z1))),
            bm_gh.verts.new(Vector((dx, y1 - 0.008, z1 - 0.036))),
            bm_gh.verts.new(Vector((dx, y0 - 0.01, z0 - 0.035))),
        ])
    for i in range(len(d_rows) - 1):
        r0, r1 = d_rows[i], d_rows[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_gh.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_gh.faces.new(d_rows[-1])

    # Semi-popped wedge pop-up headlight LIDS (sleek sleepy-eye Trueno pods!)
    lid_z_back = belt_z(1.74) + 0.012
    lid_z_front = belt_z(2.01) + 0.104
    lid_verts = [
        bm_gh.verts.new(Vector((0.385, 1.74, lid_z_back))),
        bm_gh.verts.new(Vector((0.720, 1.74, lid_z_back - 0.010))),
        bm_gh.verts.new(Vector((0.700, 2.01, lid_z_front - 0.008))),
        bm_gh.verts.new(Vector((0.385, 2.02, lid_z_front))),
    ]
    f_lid = bm_gh.faces.new(lid_verts)
    bmesh.ops.solidify(bm_gh, geom=[f_lid], thickness=0.018)

    for e in bm_gh.edges:
        if e.calc_face_angle(0.0) > math.radians(38):
            e[cr_gh] = 0.85
    finish_object("body_greenhouse", bm_gh, mats["bodyPaint"], chassis, mirror_x=True, subsurf=1, uv_scale=0.45)

    # --- 3. Translucent Laminated Greenhouse Glass ---
    bm_gl = bmesh.new()
    ws_x = [0.0, 0.34, 0.62, 0.74]
    ws_bot = [bm_gl.verts.new(Vector((x, 0.60 - 0.045 * (x / 0.74) ** 2, 0.798))) for x in ws_x]
    ws_top = [bm_gl.verts.new(Vector((x * 0.80, 0.04 - 0.04 * (x / 0.74) ** 2, 1.278))) for x in ws_x]
    for i in range(len(ws_x) - 1):
        bm_gl.faces.new((ws_bot[i], ws_bot[i + 1], ws_top[i + 1], ws_top[i]))

    sd_b = [
        bm_gl.verts.new(Vector((0.752, 0.52, 0.805))),
        bm_gl.verts.new(Vector((0.768, -0.42, 0.832))),
        bm_gl.verts.new(Vector((0.768, -1.62, 0.855))),
    ]
    sd_t = [
        bm_gl.verts.new(Vector((0.596, -0.01, 1.272))),
        bm_gl.verts.new(Vector((0.592, -0.44, 1.292))),
        bm_gl.verts.new(Vector((0.580, -0.94, 1.274))),
    ]
    for i in range(2):
        bm_gl.faces.new((sd_b[i], sd_t[i], sd_t[i + 1], sd_b[i + 1]))

    hg_x = [0.0, 0.32, 0.56]
    hg_top = [bm_gl.verts.new(Vector((x, -0.95, 1.276 - 0.015 * (x / 0.56) ** 2))) for x in hg_x]
    hg_bot = [bm_gl.verts.new(Vector((x * 1.24, -1.89, 0.856 - 0.012 * (x / 0.56) ** 2))) for x in hg_x]
    for i in range(len(hg_x) - 1):
        bm_gl.faces.new((hg_top[i], hg_top[i + 1], hg_bot[i + 1], hg_bot[i]))

    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=1, uv_scale=0.5)

    # --- 4. Seamless Panda Matte-Black Two-Tone Cladding, Bumpers, Grilles, Window Seals & Liners ---
    bm_dk = bmesh.new()
    # Panda Matte-Black Front Bumper + wraparound side returns + lower air dam
    add_box(bm_dk, (0.40, 2.052, 0.352), (0.80, 0.145, 0.140), bevel=0.014)
    add_box(bm_dk, (0.785, 1.84, 0.352), (0.068, 0.44, 0.138), bevel=0.010)
    add_box(bm_dk, (0.38, 2.005, 0.215), (0.76, 0.11, 0.115), bevel=0.008)
    # Recessed dark upper grille slot (crisp continuous Trueno nose slit!) + pop-up headlight backing buckets
    add_box(bm_dk, (0.20, 2.092, 0.478), (0.40, 0.032, 0.072), bevel=0.004)
    add_box(bm_dk, (0.552, 1.89, lid_z_front - 0.052), (0.325, 0.24, 0.095), (0.12, 0.0, 0.0), bevel=0.006)

    # Flush Panda Matte-Black Lower Side Skirt & Signature Horizontal Rub Strip!
    add_box(bm_dk, (0.816, 0.02, 0.242), (0.044, 1.72, 0.172), bevel=0.008)
    add_box(bm_dk, (0.830, 0.02, 0.455), (0.020, 1.74, 0.046), bevel=0.005)
    # Flush rear quarter lower Panda cladding connecting seamlessly to rear bumper!
    add_box(bm_dk, (0.796, -1.78, 0.315), (0.046, 0.56, 0.165), bevel=0.008)
    add_box(bm_dk, (0.40, -2.055, 0.360), (0.80, 0.145, 0.155), bevel=0.014)
    # Recessed dark rear taillight garnish band across full tail width
    add_box(bm_dk, (0.39, -2.062, 0.655), (0.78, 0.048, 0.185), bevel=0.005)
    # Crisp dark rubber window seals (windshield perimeter, beltline molding, B-pillar blackout)
    add_rect_beam(bm_dk, Vector((0.770, -0.40, 0.825)), Vector((0.594, -0.44, 1.298)), width=0.042, height=0.026, bevel=0.004)
    add_rect_beam(bm_dk, Vector((0.768, 0.54, 0.802)), Vector((0.778, -1.66, 0.855)), width=0.018, height=0.022, bevel=0.003)
    add_rect_beam(bm_dk, Vector((0.0, 0.61, 0.800)), Vector((0.750, 0.56, 0.800)), width=0.024, height=0.022, bevel=0.003)
    add_box(bm_dk, (0.788, -0.22, 0.745), (0.018, 0.125, 0.028), bevel=0.004)
    add_box(bm_dk, (0.830, 0.54, 0.58), (0.009, 0.008, 0.42))
    add_box(bm_dk, (0.830, -0.48, 0.58), (0.009, 0.008, 0.42))
    add_box(bm_dk, (0.28, 0.54, 0.815), (0.42, 0.018, 0.014), (0.0, 0.0, 0.10))

    # Sculpted flush matte-black AE86 fender-arch molding joining cleanly into lower Panda cladding (zero dangling stubs!)
    for (ax_y, hub_z, arch_r) in [(f_axle, w["frontTireR"], f_arch_r), (r_axle, w["rearTireR"], r_arch_r)]:
        segs_a = 18
        rows_a = []
        for s in range(segs_a + 1):
            t = s / segs_a
            ang = lerp(-0.08, math.pi + 0.08, t)
            ca, sa = math.cos(ang), math.sin(ang)
            y_in = ax_y + ca * (arch_r - 0.004)
            z_in = max(floor_z + 0.03, hub_z + sa * (arch_r - 0.004))
            y_out = ax_y + ca * (arch_r + 0.028)
            z_out = max(floor_z + 0.03, hub_z + sa * (arch_r + 0.028))
            hw_a = half_w(y_out)
            rows_a.append([
                bm_dk.verts.new(Vector((hw_a - 0.014, y_in, z_in))),
                bm_dk.verts.new(Vector((hw_a + 0.010, y_in, z_in))),
                bm_dk.verts.new(Vector((hw_a + 0.012, lerp(y_in, y_out, 0.5), lerp(z_in, z_out, 0.5)))),
                bm_dk.verts.new(Vector((hw_a - 0.006, y_out, z_out))),
            ])
        for s in range(segs_a):
            r0, r1 = rows_a[s], rows_a[s + 1]
            for j in range(3):
                bm_dk.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
        bm_dk.faces.new(list(reversed(rows_a[0])))
        bm_dk.faces.new(rows_a[-1])

    # Notched underbody + watertight dark wheel-well liners (NEVER slices wheels!)
    add_underbody_and_liners(
        bm_dk, f_axle, r_axle, w["frontTireR"], w["rearTireR"], f_arch_r, r_arch_r, floor_z,
        x_in_f=0.52, x_out_f=0.812, x_in_r=0.52, x_out_r=0.820,
        y_min=-1.92, y_max=+1.92, max_z_fn_f=belt_z, max_z_fn_r=belt_z, squared=0.16
    )

    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Carbon Chin Lip & Rear Ducktail Gurney Trim ---
    bm_cb = bmesh.new()
    add_box(bm_cb, (0.385, 2.068, 0.165), (0.77, 0.095, 0.024), bevel=0.004)
    add_box(bm_cb, (0.37, -2.075, 0.942), (0.74, 0.032, 0.016), (0.28, 0.0, 0.0), bevel=0.003)
    finish_object("aero_carbon", bm_cb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.2)

    # --- 6. Signature Lighting (Pop-Up Headlights, Yellow Fog Lamps, 80s Multi-Bar Taillights) ---
    bm_hl = bmesh.new()
    add_box(bm_hl, (0.552, 2.012, lid_z_front - 0.052), (0.285, 0.034, 0.066), (0.04, 0.0, 0.0), bevel=0.006)
    finish_object("headlight_lenses", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    add_box(bm_tl, (0.52, -2.088, 0.688), (0.44, 0.024, 0.048), bevel=0.005)
    add_box(bm_tl, (0.52, -2.088, 0.625), (0.44, 0.024, 0.042), bevel=0.005)
    finish_object("taillight_lenses", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    bm_bg = bmesh.new()
    add_box(bm_bg, (0.44, 2.100, 0.255), (0.145, 0.045, 0.068), bevel=0.006)
    add_box(bm_bg, (0.70, 2.122, 0.362), (0.115, 0.026, 0.036), bevel=0.004)
    add_box(bm_bg, (0.0, 2.080, 0.482), (0.088, 0.022, 0.028), bevel=0.003)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    bm_ch = bmesh.new()
    for ex_x in (-0.42, -0.515):
        add_cylinder_y(bm_ch, (ex_x, -2.075, 0.205), r_outer=0.036, depth=0.22, r_inner=0.029, segs=18)
    add_box(bm_ch, (0.0, -2.085, 0.480), (0.32, 0.012, 0.155), bevel=0.003)
    finish_object("chrome_exhausts_trim", bm_ch, mats["chromeTrim"], chassis, mirror_x=False, subsurf=0)

    bm_mp = bmesh.new()
    add_box(bm_mp, (0.855, 0.40, 0.855), (0.145, 0.085, 0.088), (0.0, 0.0, -0.10), bevel=0.014)
    finish_object("side_mirrors_body", bm_mp, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0)
    bm_ms = bmesh.new()
    add_box(bm_ms, (0.765, 0.42, 0.825), (0.065, 0.068, 0.052), bevel=0.006)
    finish_object("side_mirrors_stalk", bm_ms, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Visible Touge Interior + Red 6-Point Rollcage + RHD STEER ---
    bm_int = bmesh.new()
    add_box(bm_int, (0.32, 0.42, 0.72), (0.64, 0.34, 0.16), bevel=0.020)
    add_box(bm_int, (0.35, 0.38, 0.82), (0.28, 0.24, 0.095), bevel=0.018)
    add_box(bm_int, (0.055, -0.10, 0.36), (0.11, 1.18, 0.22), bevel=0.016)
    add_box(bm_int, (0.33, -0.06, 0.36), (0.40, 0.48, 0.09), (-0.10, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.33, -0.34, 0.68), (0.38, 0.10, 0.62), (-0.26, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.50, -0.26, 0.60), (0.075, 0.20, 0.46), (-0.26, 0.10, 0.0), bevel=0.016)
    add_box(bm_int, (0.16, -0.26, 0.60), (0.075, 0.20, 0.46), (-0.26, -0.10, 0.0), bevel=0.016)
    add_box(bm_int, (0.33, -0.44, 0.99), (0.22, 0.09, 0.18), (-0.18, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (0.56, -1.16, 0.56), (0.24, 0.32, 0.42), bevel=0.025)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_swept_tube(
        bm_acc,
        [
            Vector((0.58, -0.48, 0.28)),
            Vector((0.56, -0.48, 0.85)),
            Vector((0.51, -0.50, 1.21)),
            Vector((0.26, -0.50, 1.24)),
            Vector((0.0, -0.50, 1.24)),
        ],
        radius_x=0.022, radius_z=0.022, segs=8,
    )
    add_swept_tube(bm_acc, [Vector((0.48, -0.50, 1.20)), Vector((0.54, -1.16, 0.72))], 0.020, 0.020, segs=8)
    add_swept_tube(bm_acc, [Vector((0.0, -0.50, 1.23)), Vector((0.54, -1.16, 0.72))], 0.018, 0.018, segs=8)
    add_swept_tube(bm_acc, [Vector((0.0, -0.48, 0.78)), Vector((0.56, -0.48, 0.78))], 0.019, 0.019, segs=8)
    add_swept_tube(bm_acc, [Vector((0.0, -1.16, 0.75)), Vector((0.55, -1.16, 0.75))], 0.018, 0.018, segs=8)
    add_box(bm_acc, (0.33, -0.35, 0.86), (0.28, 0.06, 0.075), (-0.26, 0.0, 0.0), bevel=0.012)
    finish_object("cockpit_trim", bm_acc, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    bm_cp = bmesh.new()
    add_box(bm_cp, (0.24, -0.20, 0.23), (0.48, 2.05, 0.045))
    finish_object("cockpit_carpet", bm_cp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_rhd_steer_wheel(chassis, mats, loc=(+0.345, 0.22, 0.765), tilt_deg=-22.0, radius=0.162)


# ===========================================================================
# CAR 2: WANGAN-34 MIDNIGHT GT (Skyline GT-R R34 / Supra Widebody Coupe)
# ===========================================================================
def build_wangan_r34(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
) -> None:
    d = bp["dimensionsM"]
    w = bp["wheels"]
    subdiv = int(bp.get("subdiv", 2))

    f_axle = d["frontAxleY"]
    r_axle = d["rearAxleY"]
    f_arch_r = w["frontTireR"] + w["archClearance"]
    r_arch_r = w["rearTireR"] + w["archClearance"]
    floor_z = d["floorZ"]

    def base_hw(y: float) -> float:
        nose_t = 1.0 - 0.075 * (smoothstep(1.68, 2.29, y) ** 1.65)
        tail_t = 1.0 - 0.055 * (smoothstep(-1.72, -2.29, y) ** 1.5)
        f_musc = 0.032 * gauss(y, f_axle, 0.42)
        r_musc = 0.048 * gauss(y, r_axle, 0.48)
        return clamp((0.885 + f_musc + r_musc) * nose_t * tail_t, 0.78, 0.935)

    def belt_z(y: float) -> float:
        if y >= 0.62:
            t = smoothstep(0.62, 2.29, y)
            return lerp(0.845, 0.655, t ** 1.15)
        elif y >= -1.38:
            t = smoothstep(0.62, -1.38, y)
            return lerp(0.845, 0.915, t)
        else:
            t = smoothstep(-1.38, -2.29, y)
            return lerp(0.915, 0.878, t)

    def hood_ctr_z(y: float) -> float:
        bz = belt_z(y)
        if y >= 0.62:
            dome = 0.030 * (1.0 - 0.28 * smoothstep(1.60, 2.29, y))
            naca_dip = -0.012 * gauss(y, 1.38, 0.20)
            return bz + dome + naca_dip
        elif y >= -1.38:
            return bz
        else:
            return bz + 0.018

    # --- 1. Watertight Muscular 3-Box GT-R Widebody Shell ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.29, -2.18, -2.00, -1.80,
        -1.69, -1.60, -1.48, -1.32, -1.16, -1.04, -0.95,
        -0.76, -0.45, -0.10, +0.26, +0.62, +0.84,
        +0.99, +1.07, +1.19, +1.35, +1.51, +1.63, +1.71,
        +1.88, +2.05, +2.19, +2.29,
    ]

    grid = []
    for y in y_stations:
        hw = base_hw(y)
        bz = belt_z(y)
        cz = hood_ctr_z(y)
        fa_z, in_fa = arch_height_at(y, f_axle, w["frontTireR"], f_arch_r, floor_z, squared=0.10)
        ra_z, in_ra = arch_height_at(y, r_axle, w["rearTireR"], r_arch_r, floor_z, squared=0.10)

        if in_fa > 0.5:
            sill_z = fa_z
            flare = 0.026
        elif in_ra > 0.5:
            sill_z = ra_z
            flare = 0.032
        else:
            rear_diff_cut = 0.14 * smoothstep(-1.90, -2.29, y)
            front_ic_cut = 0.04 * smoothstep(2.05, 2.29, y)
            sill_z = floor_z + 0.030 + rear_diff_cut + front_ic_cut
            flare = 0.0

        door_tuck = -0.024 * gauss(y, -0.05, 0.52)
        x_bot = hw + flare

        p0 = (max(0.0, x_bot - 0.060), y, sill_z + 0.008)
        p1 = (max(0.0, x_bot - 0.008), y, sill_z)
        p2 = (max(0.0, x_bot + 0.008 + door_tuck * 0.5), y, lerp(sill_z, bz, 0.38))
        p3 = (max(0.0, hw + 0.012 + door_tuck * 0.3), y, lerp(sill_z, bz, 0.74))
        p4 = (max(0.0, hw - 0.022), y, bz - 0.004)
        p5 = (max(0.0, hw * 0.78), y, bz + 0.014)
        if y >= 0.60:
            p6 = (max(0.0, hw * 0.44), y, lerp(bz + 0.014, cz, 0.70))
            p7 = (0.0, y, cz)
        elif y >= -1.48:
            p6 = (max(0.0, hw * 0.68), y, bz - 0.030)
            p7 = (0.0, y, 0.22)
        else:
            p6 = (max(0.0, hw * 0.46), y, lerp(bz + 0.010, cz, 0.75))
            p7 = (0.0, y, cz)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7]
        if y > 2.12:
            tn = smoothstep(2.12, 2.29, y)
            pts = [(x, y - 0.065 * tn * ((x / max(0.35, hw)) ** 2.0), z) for (x, _, z) in pts]
        elif y < -2.14:
            tt = smoothstep(-2.14, -2.29, y)
            pts = [(x, y + 0.038 * tt * ((x / max(0.35, hw)) ** 2.0), z) for (x, _, z) in pts]
        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Topologically welded watertight R34 front fascia & rear tail transom!
    close_grid_end_watertight(bm_body, crease, grid[-1], y_push=+0.018, is_front=True, crease_weight=0.92)
    close_grid_end_watertight(bm_body, crease, grid[0], y_push=-0.018, is_front=False, crease_weight=0.92)

    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.84), (3, 0.65), (4, 0.90), (5, 0.58)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = weight

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.36)

    # --- 2. Tapered Bolted Widebody Overfenders + Sculpted R34 Front Bumper Beam/Cheeks ---
    bm_of = bmesh.new()
    cr_of = bm_of.edges.layers.float.new("crease_edge")
    bm_rivets = bmesh.new()

    for (ax_y, hub_z, arch_r, flare_out_x) in [
        (f_axle, w["frontTireR"], f_arch_r, 0.962),
        (r_axle, w["rearTireR"], r_arch_r, 0.968),
    ]:
        segs = 20
        r_in_arc = arch_r - 0.002
        r_out_arc = arch_r + 0.095
        rows = []
        for s in range(segs + 1):
            t = s / segs
            # Span all the way down to the carbon side skirt so ends meet flush!
            ang = lerp(-0.34, math.pi + 0.34, t)
            ca, sa = math.cos(ang), math.sin(ang)
            y_in = ax_y + ca * r_in_arc
            z_in = max(floor_z + 0.014, hub_z + sa * r_in_arc)
            y_out = ax_y + ca * r_out_arc
            z_out = max(floor_z + 0.016, min(belt_z(y_out) - 0.022, hub_z + sa * r_out_arc))
            hw_base = base_hw(y_out)
            # Smooth flare taper into rocker sill at bottom ends (s=0, s=segs)!
            end_blend = smoothstep(0.0, 0.14, t) * smoothstep(1.0, 0.86, t)
            fx = lerp(hw_base + 0.012, flare_out_x, end_blend)
            row = [
                bm_of.verts.new(Vector((fx - 0.042, y_in, z_in))),
                bm_of.verts.new(Vector((fx, y_in, z_in))),
                bm_of.verts.new(Vector((fx + 0.002, lerp(y_in, y_out, 0.48), lerp(z_in, z_out, 0.48)))),
                bm_of.verts.new(Vector((hw_base - 0.008, y_out, z_out))),
            ]
            rows.append(row)
            if 2 <= s <= segs - 2 and s % 2 == 0:
                rx = lerp(fx, hw_base, 0.62)
                ry = lerp(y_in, y_out, 0.76)
                rz = lerp(z_in, z_out, 0.76)
                ret = bmesh.ops.create_icosphere(bm_rivets, subdivisions=1, radius=0.0065)
                bmesh.ops.transform(bm_rivets, matrix=Matrix.Translation((rx, ry, rz)), verts=ret["verts"])

        for s in range(segs):
            r0, r1 = rows[s], rows[s + 1]
            for j in range(3):
                bm_of.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
        bm_of.faces.new(list(reversed(rows[0])))
        bm_of.faces.new(rows[-1])

    # Bold painted R34 horizontal front bumper crossbar separating upper grille & huge lower intercooler mouth!
    add_box(bm_of, (0.41, 2.305, 0.455), (0.82, 0.078, 0.088), bevel=0.012)
    # Sculpted painted vertical bumper cheeks flanking the intercooler mouth!
    add_box(bm_of, (0.765, 2.255, 0.305), (0.135, 0.125, 0.285), bevel=0.014)

    for e in bm_of.edges:
        if e.calc_face_angle(0.0) > math.radians(42):
            e[cr_of] = 0.82
    finish_object("body_widebody_overfenders", bm_of, mats["bodyPaint"], chassis, mirror_x=True, subsurf=1, uv_scale=0.45)

    # --- 3. Cohesive Flush 3-Box R34 Coupe Greenhouse (Broad C-Pillars Seamless Into Deck!) ---
    bm_gh = bmesh.new()
    cr_gh = bm_gh.edges.layers.float.new("crease_edge")

    roof_y = [+0.05, -0.22, -0.52, -0.82, -1.04]
    roof_z = [1.310, 1.334, 1.338, 1.326, 1.300]
    roof_x = [0.648, 0.645, 0.640, 0.630, 0.618]
    r_grid = []
    for i in range(len(roof_y)):
        ry, rz, rx = roof_y[i], roof_z[i], roof_x[i]
        r_grid.append([
            bm_gh.verts.new(Vector((rx, ry, rz - 0.010))),
            bm_gh.verts.new(Vector((rx * 0.70, ry, rz + 0.008))),
            bm_gh.verts.new(Vector((rx * 0.35, ry, rz + 0.015))),
            bm_gh.verts.new(Vector((0.0, ry, rz + 0.017))),
        ])
    for i in range(len(r_grid) - 1):
        for j in range(3):
            bm_gh.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))
    bmesh.ops.solidify(bm_gh, geom=bm_gh.faces[:], thickness=0.022)

    # A-pillar, roof rail, windshield header, rear window header
    add_rect_beam(bm_gh, Vector((0.805, 0.64, 0.840)), Vector((0.645, 0.04, 1.308)), width=0.052, height=0.046, bevel=0.005)
    add_rect_beam(bm_gh, Vector((0.642, 0.04, 1.308)), Vector((0.618, -1.04, 1.298)), width=0.050, height=0.042, bevel=0.005)
    add_rect_beam(bm_gh, Vector((0.0, 0.05, 1.316)), Vector((0.645, 0.04, 1.308)), width=0.048, height=0.036, bevel=0.004)
    add_rect_beam(bm_gh, Vector((0.0, -1.04, 1.306)), Vector((0.618, -1.04, 1.298)), width=0.052, height=0.036, bevel=0.004)

    # Seamless broad square-shouldered R34 C-pillar flowing flush from roof corner straight down into rear quarter & trunk deck!
    c_stations = [
        (0.618, -0.78, -1.06, 1.300),
        (0.688, -0.98, -1.28, 1.168),
        (0.762, -1.18, -1.48, 1.036),
        (0.838, -1.36, -1.68, 0.898),
    ]
    c_rows = []
    for (cx, y_fwd, y_aft, cz) in c_stations:
        c_rows.append([
            bm_gh.verts.new(Vector((cx - 0.044, y_fwd, cz))),
            bm_gh.verts.new(Vector((cx + 0.008, y_fwd, cz))),
            bm_gh.verts.new(Vector((cx + 0.008, y_aft, cz))),
            bm_gh.verts.new(Vector((cx - 0.044, y_aft, cz))),
        ])
    for i in range(len(c_rows) - 1):
        r0, r1 = c_rows[i], c_rows[i + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_gh.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_gh.faces.new(list(reversed(c_rows[0])))
    bm_gh.faces.new(c_rows[-1])
    bm_gh.edges.ensure_lookup_table()
    for row in c_rows:
        for j in range(4):
            e = bm_gh.edges.get((row[j], row[(j + 1) % 4]))
            if e is not None:
                e[cr_gh] = 0.96
    for i in range(len(c_rows) - 1):
        for j in range(4):
            e = bm_gh.edges.get((c_rows[i][j], c_rows[i + 1][j]))
            if e is not None:
                e[cr_gh] = 0.92

    for e in bm_gh.edges:
        if e.calc_face_angle(0.0) > math.radians(40):
            e[cr_gh] = 0.85
    finish_object("body_greenhouse", bm_gh, mats["bodyPaint"], chassis, mirror_x=True, subsurf=1, uv_scale=0.45)

    # Translucent Glass
    bm_gl = bmesh.new()
    ws_x = [0.0, 0.36, 0.64, 0.785]
    ws_bot = [bm_gl.verts.new(Vector((x, 0.68 - 0.06 * (x / 0.785) ** 2, 0.840))) for x in ws_x]
    ws_top = [bm_gl.verts.new(Vector((x * 0.81, 0.08 - 0.05 * (x / 0.785) ** 2, 1.304))) for x in ws_x]
    for i in range(len(ws_x) - 1):
        bm_gl.faces.new((ws_bot[i], ws_bot[i + 1], ws_top[i + 1], ws_top[i]))

    sd_b = [
        bm_gl.verts.new(Vector((0.802, 0.60, 0.845))),
        bm_gl.verts.new(Vector((0.820, -0.44, 0.880))),
        bm_gl.verts.new(Vector((0.824, -1.36, 0.908))),
    ]
    sd_t = [
        bm_gl.verts.new(Vector((0.640, 0.03, 1.298))),
        bm_gl.verts.new(Vector((0.634, -0.48, 1.318))),
        bm_gl.verts.new(Vector((0.616, -0.96, 1.295))),
    ]
    for i in range(2):
        bm_gl.faces.new((sd_b[i], sd_t[i], sd_t[i + 1], sd_b[i + 1]))

    rw_x = [0.0, 0.34, 0.61]
    rw_top = [bm_gl.verts.new(Vector((x, -1.04, 1.292 - 0.012 * (x / 0.61) ** 2))) for x in rw_x]
    rw_bot = [bm_gl.verts.new(Vector((x * 1.26, -1.58, 0.916 - 0.010 * (x / 0.61) ** 2))) for x in rw_x]
    for i in range(len(rw_x) - 1):
        bm_gl.faces.new((rw_top[i], rw_top[i + 1], rw_bot[i + 1], rw_bot[i]))

    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=1, uv_scale=0.5)

    # --- 4. Twin-Tier Carbon GT Rear Wing, Front Splitter, Diffuser & Flush Hood Vents ---
    bm_cb = bmesh.new()
    sp_n = 10
    sp_tf, sp_bf, sp_tb, sp_bb = [], [], [], []
    for i in range(sp_n + 1):
        t = i / sp_n
        x = lerp(0.0, 0.915, t)
        yf = 2.345 - 0.14 * (t ** 2.0)
        yb = 1.78
        zb = floor_z - 0.004
        zt = zb + 0.026
        sp_tf.append(bm_cb.verts.new(Vector((x, yf, zt))))
        sp_bf.append(bm_cb.verts.new(Vector((x, yf, zb))))
        sp_tb.append(bm_cb.verts.new(Vector((x, yb, zt))))
        sp_bb.append(bm_cb.verts.new(Vector((x, yb, zb))))
    for i in range(sp_n):
        bm_cb.faces.new((sp_tb[i], sp_tf[i], sp_tf[i + 1], sp_tb[i + 1]))
        bm_cb.faces.new((sp_bf[i], sp_bb[i], sp_bb[i + 1], sp_bf[i + 1]))
        bm_cb.faces.new((sp_tf[i], sp_bf[i], sp_bf[i + 1], sp_tf[i + 1]))
    add_extruded_poly_x(bm_cb, [(2.21, 0.125), (1.84, 0.125), (1.86, 0.245), (2.14, 0.215)], 0.905, 0.922)

    add_box(bm_cb, (0.875, 0.02, floor_z + 0.015), (0.14, 1.92, 0.028), bevel=0.004)
    add_box(bm_cb, (0.855, -1.96, 0.195), (0.12, 0.44, 0.026), bevel=0.004)

    # Twin-Tier Carbon GT Rear Wing
    wing_chord = [(0.13, 0.005), (0.06, 0.022), (-0.04, 0.014), (-0.14, -0.028), (-0.03, -0.014), (0.07, -0.010)]
    for (z_lvl, y_lvl, span_x, scale_c) in [(1.175, -2.14, 0.855, 1.0), (1.035, -2.10, 0.815, 0.72)]:
        rings = []
        for i in range(9):
            t = i / 8.0
            wx = lerp(0.0, span_x, t)
            wy_c = y_lvl - 0.025 * (t ** 1.6)
            wz_c = z_lvl + 0.016 * (t ** 1.4)
            rings.append([
                bm_cb.verts.new(Vector((wx, wy_c + dy * scale_c, wz_c - dz * scale_c))) for (dy, dz) in wing_chord
            ])
        nc = len(wing_chord)
        for i in range(8):
            r0, r1 = rings[i], rings[i + 1]
            for j in range(nc):
                jn = (j + 1) % nc
                bm_cb.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
        bm_cb.faces.new(rings[-1])

    ep_poly = [(-1.95, 1.00), (-2.01, 1.245), (-2.30, 1.255), (-2.32, 0.990), (-2.12, 0.970)]
    add_extruded_poly_x(bm_cb, ep_poly, 0.852, 0.868)
    up_poly = [(-1.86, 0.880), (-2.08, 0.874), (-2.20, 1.165), (-2.05, 1.170)]
    add_extruded_poly_x(bm_cb, up_poly, 0.445, 0.468)

    # Rear Carbon Diffuser + 3 Strakes per Side
    add_box(bm_cb, (0.38, -2.10, 0.215), (0.76, 0.36, 0.022), (-0.24, 0.0, 0.0), bevel=0.004)
    for fx in (0.14, 0.34, 0.66):
        add_extruded_poly_x(bm_cb, [(-1.92, 0.135), (-2.26, 0.160), (-2.29, 0.305), (-2.00, 0.275)], fx - 0.008, fx + 0.008)

    # Flush hood-sloped Carbon Heat-Extractor Louvers + NACA Duct Frame!
    hood_slope = math.atan2(hood_ctr_z(1.70) - hood_ctr_z(1.10), 0.60)  # Exact negative downward hood pitch!
    for li in range(3):
        hy = 1.52 - li * 0.095
        hz = hood_ctr_z(hy) - 0.002
        add_box(bm_cb, (0.42, hy, hz), (0.24, 0.044, 0.010), (hood_slope + 0.14, 0.0, 0.0), bevel=0.002)
    add_box(bm_cb, (0.06, 1.40, hood_ctr_z(1.40) - 0.002), (0.12, 0.26, 0.010), (hood_slope, 0.0, 0.0), bevel=0.002)

    finish_object("aero_carbon", bm_cb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.2)

    # --- 5. Recessed Front Intercooler Mouth, Upper Grille, Smoked Headlight Housings & Liners ---
    bm_dk = bmesh.new()
    # Recessed dark upper GT-R grille slot
    add_box(bm_dk, (0.23, 2.298, 0.565), (0.46, 0.042, 0.098), bevel=0.004)
    # Recessed dark intercooler mouth backing behind aluminum fin core
    add_box(bm_dk, (0.34, 2.262, 0.280), (0.68, 0.075, 0.220))
    # Dark smoked headlight housings seated cleanly flush on nose corners
    add_box(bm_dk, (0.645, 2.265, 0.578), (0.315, 0.068, 0.112), (0.0, 0.0, -0.14), bevel=0.008)
    # Dark recessed taillight circular buckets & license pocket on watertight rear transom
    for (tx, tr) in [(0.68, 0.078), (0.50, 0.064)]:
        add_cylinder_y(bm_dk, (tx, -2.300, 0.715), r_outer=tr, depth=0.036, segs=22)
    add_box(bm_dk, (0.17, -2.302, 0.675), (0.34, 0.028, 0.175), bevel=0.004)
    # Dark B-pillar, rubber window seals, wipers & door handle
    add_rect_beam(bm_dk, Vector((0.822, -0.44, 0.875)), Vector((0.636, -0.48, 1.324)), width=0.044, height=0.028, bevel=0.004)
    add_rect_beam(bm_dk, Vector((0.818, 0.60, 0.844)), Vector((0.832, -1.42, 0.908)), width=0.018, height=0.022, bevel=0.003)
    add_rect_beam(bm_dk, Vector((0.0, 0.69, 0.842)), Vector((0.798, 0.64, 0.842)), width=0.024, height=0.022, bevel=0.003)
    add_box(bm_dk, (0.880, -0.26, 0.790), (0.018, 0.13, 0.028), bevel=0.004)
    add_box(bm_dk, (0.30, 0.62, 0.855), (0.44, 0.018, 0.014), (0.0, 0.0, 0.10))
    add_box(bm_dk, (0.892, 0.62, 0.56), (0.009, 0.008, 0.50))
    add_box(bm_dk, (0.896, -0.56, 0.56), (0.009, 0.008, 0.50))

    # Notched underbody + watertight dark wheel-well liners (NEVER slices wheels!)
    add_underbody_and_liners(
        bm_dk, f_axle, r_axle, w["frontTireR"], w["rearTireR"], f_arch_r, r_arch_r, floor_z,
        x_in_f=0.58, x_out_f=0.920, x_in_r=0.58, x_out_r=0.928,
        y_min=-2.10, y_max=+2.10, max_z_fn_f=belt_z, max_z_fn_r=belt_z, squared=0.10
    )

    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Fierce Forward-Facing R34 Twin-Projector Headlights & Iconic Quad Circular Taillights! ---
    bm_hl = bmesh.new()
    # Positioned PROUD of the smoked headlight housing (y = 2.312 / 2.288) so twin projectors & angular DRL glare fiercely!
    add_cylinder_y(bm_hl, (0.565, 2.310, 0.576), r_outer=0.036, depth=0.024, segs=18)
    add_cylinder_y(bm_hl, (0.695, 2.288, 0.578), r_outer=0.038, depth=0.024, segs=18)
    add_box(bm_hl, (0.635, 2.298, 0.622), (0.295, 0.026, 0.018), (0.0, 0.0, -0.14), bevel=0.003)
    add_box(bm_hl, (0.635, 2.298, 0.534), (0.265, 0.022, 0.014), (0.0, 0.0, -0.14), bevel=0.003)
    finish_object("headlight_lenses", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    # ICONIC SKYLINE R34 QUAD CIRCULAR LED TAILLIGHTS
    add_cylinder_y(bm_tl, (0.68, -2.318, 0.715), r_outer=0.068, depth=0.024, r_inner=0.044, segs=24)
    add_cylinder_y(bm_tl, (0.68, -2.314, 0.715), r_outer=0.025, depth=0.018, segs=16)
    add_cylinder_y(bm_tl, (0.50, -2.322, 0.715), r_outer=0.054, depth=0.024, r_inner=0.034, segs=24)
    add_cylinder_y(bm_tl, (0.50, -2.318, 0.715), r_outer=0.019, depth=0.018, segs=16)
    finish_object("taillight_lenses", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Aluminum Fin-Core Front Intercooler, Overfender Rivets & Angled Single-Exit Cannon ---
    bm_ch_m = bm_rivets
    add_box(bm_ch_m, (0.23, 2.285, 0.275), (0.46, 0.058, 0.180), bevel=0.005)
    for fi in range(6):
        fz = 0.198 + fi * 0.031
        add_box(bm_ch_m, (0.22, 2.318, fz), (0.44, 0.012, 0.009))
    add_box(bm_ch_m, (0.48, 2.278, 0.275), (0.072, 0.078, 0.186), bevel=0.012)
    add_cylinder_y(bm_ch_m, (0.68, -2.316, 0.715), r_outer=0.074, depth=0.018, r_inner=0.068, segs=24)
    add_cylinder_y(bm_ch_m, (0.50, -2.320, 0.715), r_outer=0.060, depth=0.018, r_inner=0.054, segs=24)
    finish_object("chrome_intercooler_rivets", bm_ch_m, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    bm_ex = bmesh.new()
    add_cylinder_y(bm_ex, (+0.51, -2.27, 0.225), r_outer=0.062, depth=0.34, r_inner=0.052, segs=24, rot_z=math.radians(11.0), rot_x=math.radians(6.0))
    add_cylinder_y(bm_ex, (+0.48, -2.02, 0.235), r_outer=0.088, depth=0.34, segs=20, rot_z=math.radians(11.0))
    finish_object("chrome_exhaust_cannon", bm_ex, mats["chromeTrim"], chassis, mirror_x=False, subsurf=0)

    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.322, 0.565), (0.095, 0.016, 0.054), bevel=0.004)
    add_box(bm_bg, (0.0, -2.320, 0.725), (0.088, 0.016, 0.052), bevel=0.004)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    bm_mp = bmesh.new()
    add_box(bm_mp, (0.925, 0.45, 0.895), (0.155, 0.095, 0.082), (0.0, 0.0, -0.14), bevel=0.018)
    finish_object("side_mirrors_body", bm_mp, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0)
    bm_ms = bmesh.new()
    add_box(bm_ms, (0.825, 0.48, 0.862), (0.075, 0.072, 0.048), bevel=0.006)
    finish_object("side_mirrors_stalk", bm_ms, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 8. R34 Cockpit Interior & RHD STEER ---
    bm_int = bmesh.new()
    add_box(bm_int, (0.35, 0.46, 0.76), (0.70, 0.36, 0.16), bevel=0.022)
    add_box(bm_int, (0.38, 0.42, 0.86), (0.30, 0.24, 0.095), bevel=0.018)
    add_box(bm_int, (0.04, 0.42, 0.865), (0.18, 0.16, 0.095), bevel=0.014)
    add_box(bm_int, (0.06, -0.12, 0.40), (0.12, 1.24, 0.26), bevel=0.018)
    add_box(bm_int, (0.37, -0.06, 0.37), (0.44, 0.50, 0.095), (-0.10, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.37, -0.36, 0.70), (0.42, 0.11, 0.64), (-0.28, 0.0, 0.0), bevel=0.026)
    add_box(bm_int, (0.56, -0.27, 0.62), (0.082, 0.22, 0.48), (-0.28, 0.10, 0.0), bevel=0.016)
    add_box(bm_int, (0.18, -0.27, 0.62), (0.082, 0.22, 0.48), (-0.28, -0.10, 0.0), bevel=0.016)
    add_box(bm_int, (0.37, -0.47, 1.02), (0.24, 0.09, 0.18), (-0.18, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.38, -0.98, 0.66), (0.76, 0.68, 0.12), bevel=0.020)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.37, -0.37, 0.88), (0.30, 0.06, 0.08), (-0.28, 0.0, 0.0), bevel=0.012)
    add_box(bm_acc, (0.34, 0.30, 0.785), (0.60, 0.04, 0.026), bevel=0.005)
    add_swept_tube(
        bm_acc,
        [Vector((0.60, -0.58, 0.34)), Vector((0.56, -0.60, 1.24)), Vector((0.0, -0.60, 1.26))],
        radius_x=0.021, radius_z=0.021, segs=8,
    )
    add_swept_tube(bm_acc, [Vector((0.52, -0.60, 1.22)), Vector((0.56, -1.16, 0.74))], 0.019, 0.019, segs=8)
    finish_object("cockpit_trim", bm_acc, mats["interiorTrim"], chassis, mirror_x=True, subsurf=0)

    bm_cp = bmesh.new()
    add_box(bm_cp, (0.26, -0.10, 0.22), (0.52, 1.75, 0.045))
    finish_object("cockpit_carpet", bm_cp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_rhd_steer_wheel(chassis, mats, loc=(+0.380, 0.24, 0.805), tilt_deg=-20.0, radius=0.165)


# ===========================================================================
# CAR 3: TOKYO-KEI MICRO CUSTOM (Tall Boxy Street-Tuned Japanese Kei-Van)
# ===========================================================================
def build_tokyo_kei(
    car_root: bpy.types.Object,
    chassis: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    bp: dict[str, Any],
) -> None:
    d = bp["dimensionsM"]
    w = bp["wheels"]
    subdiv = int(bp.get("subdiv", 2))

    f_axle = d["frontAxleY"]
    r_axle = d["rearAxleY"]
    f_arch_r = w["frontTireR"] + w["archClearance"]
    r_arch_r = w["rearTireR"] + w["archClearance"]
    floor_z = d["floorZ"]

    def half_w(y: float) -> float:
        nose_t = 1.0 - 0.040 * (smoothstep(1.42, 1.69, y) ** 1.8)
        tail_t = 1.0 - 0.028 * (smoothstep(-1.46, -1.69, y) ** 1.8)
        return clamp(0.736 * nose_t * tail_t, 0.695, 0.738)

    def belt_z(y: float) -> float:
        if y >= 1.24:
            t = smoothstep(1.24, 1.69, y)
            return lerp(0.920, 0.825, t ** 1.35)
        return 0.920

    # --- 1. Watertight Tall Boxy Kei-Van Lower Body Shell ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")

    y_stations = [
        -1.68, -1.60, -1.52,
        -1.50, -1.43, -1.33, -1.20, -1.07, -0.97, -0.90,
        -0.72, -0.45, -0.10, +0.25, +0.58, +0.86,
        +0.88, +0.95, +1.05, +1.18, +1.31, +1.41, +1.48,
        +1.56, +1.63, +1.685,
    ]

    grid = []
    for y in y_stations:
        hw = half_w(y)
        bz = belt_z(y)
        fa_z, in_fa = arch_height_at(y, f_axle, w["frontTireR"], f_arch_r, floor_z, squared=0.82)
        ra_z, in_ra = arch_height_at(y, r_axle, w["rearTireR"], r_arch_r, floor_z, squared=0.82)

        if in_fa > 0.5:
            sill_z = fa_z
            flare = 0.008
        elif in_ra > 0.5:
            sill_z = ra_z
            flare = 0.008
        else:
            sill_z = floor_z + 0.026 + 0.025 * smoothstep(-1.54, -1.68, y)
            flare = 0.0

        groove = -0.009 if (-1.52 <= y <= 1.46) else 0.0
        x_side = hw + flare

        p0 = (max(0.0, x_side - 0.050), y, sill_z + 0.006)
        p1 = (max(0.0, x_side - 0.006), y, sill_z)
        p2 = (max(0.0, x_side + 0.002), y, lerp(sill_z, bz, 0.42))
        p3 = (max(0.0, x_side + groove), y, lerp(sill_z, bz, 0.78))
        p4 = (max(0.0, hw - 0.014), y, bz)
        if y >= 1.24:
            p5 = (max(0.0, hw * 0.65), y, bz + 0.016)
            p6 = (0.0, y, bz + 0.022)
        else:
            p5 = (max(0.0, hw * 0.84), y, bz - 0.025)
            p6 = (0.0, y, 0.26)

        pts = [p0, p1, p2, p3, p4, p5, p6]
        if y > 1.60:
            tn = smoothstep(1.60, 1.685, y)
            pts = [(x, y - 0.026 * tn * ((x / max(0.35, hw)) ** 2.2), z) for (x, _, z) in pts]
        elif y < -1.60:
            tt = smoothstep(-1.60, -1.68, y)
            pts = [(x, y + 0.020 * tt * ((x / max(0.35, hw)) ** 2.2), z) for (x, _, z) in pts]
        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Topologically welded watertight snub front face & flat vertical Kei rear tailgate!
    close_grid_end_watertight(bm_body, crease, grid[-1], y_push=+0.014, is_front=True, crease_weight=0.92)
    close_grid_end_watertight(bm_body, crease, grid[0], y_push=-0.014, is_front=False, crease_weight=0.92)

    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.88), (3, 0.72), (4, 0.90)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = weight

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.42)

    # --- 2. Flush Tall Upright Kei Pillars + Two-Tone White Roof Cap ---
    bm_pil_body = bmesh.new()
    # Flush A, B, C, D pillars seated directly onto exact lower body edge (x = 0.710 -> 0.660)!
    add_rect_beam(bm_pil_body, Vector((0.708, 1.25, 0.915)), Vector((0.656, 0.98, 1.535)), width=0.048, height=0.046, bevel=0.006)
    add_rect_beam(bm_pil_body, Vector((0.712, 0.16, 0.915)), Vector((0.662, 0.14, 1.535)), width=0.052, height=0.042, bevel=0.005)
    add_rect_beam(bm_pil_body, Vector((0.712, -0.78, 0.915)), Vector((0.662, -0.78, 1.535)), width=0.054, height=0.042, bevel=0.005)
    # Flush vertical rear D-pillar corner seated seamlessly into tailgate edge (zero overhang!)
    add_rect_beam(bm_pil_body, Vector((0.688, -1.645, 0.905)), Vector((0.648, -1.605, 1.535)), width=0.078, height=0.072, bevel=0.012)
    finish_object("body_kei_pillars", bm_pil_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0)

    # Iconic TWO-TONE CRISP WHITE ROOF CAP (`body_roof_twotone`, `mat_bodyPaint_roof`)!
    bm_roof = bmesh.new()
    cr_rf = bm_roof.edges.layers.float.new("crease_edge")
    ry_vals = [-1.62, -1.48, -1.00, -0.35, +0.35, +0.86, +0.99]
    rf_grid = []
    for y in ry_vals:
        is_end = smoothstep(0.86, 0.99, y) + smoothstep(-1.48, -1.62, y)
        rx = lerp(0.670, 0.648, is_end)
        z_bot = 1.515
        z_top = lerp(1.622, 1.595, is_end)
        rf_grid.append([
            bm_roof.verts.new(Vector((rx + 0.006, y, z_bot))),
            bm_roof.verts.new(Vector((rx, y, z_top - 0.018))),
            bm_roof.verts.new(Vector((rx * 0.78, y, z_top))),
            bm_roof.verts.new(Vector((rx * 0.38, y, z_top + 0.008))),
            bm_roof.verts.new(Vector((0.0, y, z_top + 0.010))),
        ])
    for i in range(len(rf_grid) - 1):
        for j in range(4):
            bm_roof.faces.new((rf_grid[i][j], rf_grid[i + 1][j], rf_grid[i + 1][j + 1], rf_grid[i][j + 1]))
    close_grid_end_watertight(bm_roof, cr_rf, rf_grid[-1], y_push=+0.015, is_front=True, crease_weight=0.82)
    close_grid_end_watertight(bm_roof, cr_rf, rf_grid[0], y_push=-0.015, is_front=False, crease_weight=0.82)
    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.018)
    for e in bm_roof.edges:
        if e.calc_face_angle(0.0) > math.radians(40):
            e[cr_rf] = 0.78
    finish_object("body_roof_twotone", bm_roof, mats["roofPaint"], chassis, mirror_x=True, subsurf=1, uv_scale=0.45)

    # --- 3. Huge Panoramic Upright Greenhouse Glass ---
    bm_gl = bmesh.new()
    ws_x = [0.0, 0.36, 0.68]
    ws_bot = [bm_gl.verts.new(Vector((x, 1.27 - 0.025 * (x / 0.68) ** 2, 0.922))) for x in ws_x]
    ws_top = [bm_gl.verts.new(Vector((x * 0.93, 0.99 - 0.025 * (x / 0.68) ** 2, 1.522))) for x in ws_x]
    for i in range(len(ws_x) - 1):
        bm_gl.faces.new((ws_bot[i], ws_bot[i + 1], ws_top[i + 1], ws_top[i]))

    sy_pts = [1.22, 0.16, -0.78, -1.61]
    sb = [bm_gl.verts.new(Vector((0.706, sy, 0.922))) for sy in sy_pts]
    st = [bm_gl.verts.new(Vector((0.654, min(sy, 0.97), 1.520))) for sy in sy_pts]
    for i in range(len(sy_pts) - 1):
        bm_gl.faces.new((sb[i], st[i], st[i + 1], sb[i + 1]))

    rw_x = [0.0, 0.34, 0.62]
    rw_b = [bm_gl.verts.new(Vector((x, -1.648, 0.928))) for x in rw_x]
    rw_t = [bm_gl.verts.new(Vector((x * 0.97, -1.608, 1.520))) for x in rw_x]
    for i in range(len(rw_x) - 1):
        bm_gl.faces.new((rw_t[i], rw_t[i + 1], rw_b[i + 1], rw_b[i]))

    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0, uv_scale=0.5)

    # --- 4. Retro Black Grille Bar, Window Seals, Sliding-Door Groove, Roof Rack & Notched Liners ---
    bm_dk = bmesh.new()
    # Retro satin-black front grille fascia band housing cute round headlights
    add_box(bm_dk, (0.31, 1.696, 0.650), (0.62, 0.044, 0.215), bevel=0.012)
    # Recessed lower bumper air intake slot
    add_box(bm_dk, (0.28, 1.694, 0.300), (0.56, 0.040, 0.115), bevel=0.008)
    # Satin-black front & rear bumper rub-guards + side rocker trim
    add_box(bm_dk, (0.33, 1.710, 0.435), (0.66, 0.045, 0.068), bevel=0.008)
    add_box(bm_dk, (0.33, -1.702, 0.360), (0.66, 0.048, 0.115), bevel=0.010)
    add_box(bm_dk, (0.725, -0.01, 0.175), (0.042, 1.66, 0.062), bevel=0.006)
    # Sliding-door horizontal track groove & door panel shutlines + handles
    add_box(bm_dk, (0.736, -0.92, 0.878), (0.018, 1.18, 0.024), bevel=0.003)
    add_box(bm_dk, (0.736, 0.16, 0.56), (0.010, 0.009, 0.66))
    add_box(bm_dk, (0.736, -0.78, 0.56), (0.010, 0.009, 0.66))
    add_box(bm_dk, (0.742, 0.28, 0.78), (0.022, 0.115, 0.028), bevel=0.005)
    add_box(bm_dk, (0.742, 0.04, 0.78), (0.022, 0.115, 0.028), bevel=0.005)
    # Crisp dark rubber window beltline & windshield seals + twin wipers
    add_rect_beam(bm_dk, Vector((0.716, 1.24, 0.922)), Vector((0.714, -1.62, 0.922)), width=0.018, height=0.022, bevel=0.003)
    add_rect_beam(bm_dk, Vector((0.0, 1.28, 0.924)), Vector((0.700, 1.24, 0.922)), width=0.024, height=0.022, bevel=0.003)
    add_rect_beam(bm_dk, Vector((0.0, -1.66, 0.926)), Vector((0.680, -1.64, 0.926)), width=0.024, height=0.022, bevel=0.003)
    add_box(bm_dk, (0.26, 1.285, 0.945), (0.38, 0.018, 0.015), (0.0, 0.0, 0.08))

    # Roof Luggage Rack Perimeter Basket & Gutter Clamp Feet
    for foot_y in (+0.52, -0.26, -1.06):
        add_box(bm_dk, (0.625, foot_y, 1.615), (0.036, 0.055, 0.072), bevel=0.005)
    add_swept_tube(
        bm_dk,
        [
            Vector((0.0, +0.58, 1.698)),
            Vector((0.55, +0.58, 1.698)),
            Vector((0.58, +0.46, 1.698)),
            Vector((0.58, -1.04, 1.698)),
            Vector((0.55, -1.16, 1.698)),
            Vector((0.0, -1.16, 1.698)),
        ],
        radius_x=0.016, radius_z=0.016, segs=8,
    )
    add_swept_tube(
        bm_dk,
        [Vector((0.58, +0.52, 1.648)), Vector((0.58, -1.10, 1.648))],
        radius_x=0.013, radius_z=0.013, segs=6,
    )
    # Strapped dark canvas gear roll on rear half of roof rack
    add_box(bm_dk, (0.27, -0.76, 1.690), (0.44, 0.48, 0.115), bevel=0.030)

    # Notched underbody + watertight squared wheel-well liners (NEVER slices 14" front/rear wheels!)
    add_underbody_and_liners(
        bm_dk, f_axle, r_axle, w["frontTireR"], w["rearTireR"], f_arch_r, r_arch_r, floor_z,
        x_in_f=0.44, x_out_f=0.712, x_in_r=0.44, x_out_r=0.712,
        y_min=-1.56, y_max=+1.56, max_z_fn_f=belt_z, max_z_fn_r=belt_z, squared=0.82
    )
    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Cheeky Subtle Street-Tuned Front Chin Spoiler (Carbon Trim!) ---
    bm_cb = bmesh.new()
    add_box(bm_cb, (0.345, 1.680, floor_z + 0.016), (0.69, 0.145, 0.028), bevel=0.006)
    add_extruded_poly_x(bm_cb, [(1.75, 0.140), (1.59, 0.140), (1.60, 0.205), (1.72, 0.185)], 0.688, 0.702)
    finish_object("aero_carbon", bm_cb, mats["carbonTrim"], chassis, mirror_x=True, subsurf=0, uv_scale=1.2)

    # --- 6. Cute Round Retro LED Headlights, Chrome Bezels, Vertical Taillights & Yellow Kei Plate! ---
    bm_hl = bmesh.new()
    add_cylinder_y(bm_hl, (0.485, 1.716, 0.655), r_outer=0.080, depth=0.026, segs=24)
    finish_object("headlight_lenses", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    add_box(bm_tl, (0.605, -1.706, 0.675), (0.090, 0.026, 0.220), bevel=0.008)
    finish_object("taillight_lenses", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    bm_ch = bmesh.new()
    add_cylinder_y(bm_ch, (0.485, 1.718, 0.655), r_outer=0.092, depth=0.030, r_inner=0.079, segs=24)
    add_box(bm_ch, (0.16, 1.716, 0.655), (0.32, 0.016, 0.020), bevel=0.004)
    for cy in (+0.44, +0.06, -0.32, -0.70, -1.04):
        add_box(bm_ch, (0.29, cy, 1.645), (0.58, 0.024, 0.016), bevel=0.003)
    finish_object("chrome_exhausts_trim", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    bm_ex = bmesh.new()
    for ex_x in (+0.34, +0.415):
        add_cylinder_y(bm_ex, (ex_x, -1.70, 0.185), r_outer=0.026, depth=0.18, r_inner=0.020, segs=16)
    finish_object("chrome_kei_exhaust", bm_ex, mats["chromeTrim"], chassis, mirror_x=False, subsurf=0)

    bm_bg = bmesh.new()
    add_cylinder_y(bm_bg, (0.335, 1.716, 0.655), r_outer=0.026, depth=0.022, segs=16)
    add_box(bm_bg, (0.605, -1.706, 0.525), (0.090, 0.026, 0.056), bevel=0.006)
    add_box(bm_bg, (0.0, 1.718, 0.300), (0.31, 0.016, 0.155), bevel=0.004)
    add_box(bm_bg, (0.0, -1.708, 0.555), (0.31, 0.016, 0.155), bevel=0.004)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    bm_mp = bmesh.new()
    add_box(bm_mp, (0.805, 1.06, 1.065), (0.092, 0.068, 0.145), bevel=0.014)
    finish_object("side_mirrors_body", bm_mp, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0)
    bm_ms = bmesh.new()
    add_box(bm_ms, (0.742, 1.08, 1.025), (0.062, 0.042, 0.036), bevel=0.005)
    finish_object("side_mirrors_stalk", bm_ms, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Roof Rack Retro Hard-Shell Gear Case & Upright Kei Cab Interior ---
    bm_acc = bmesh.new()
    add_box(bm_acc, (-0.18, +0.08, 1.698), (0.56, 0.64, 0.105), bevel=0.020)
    add_box(bm_acc, (+0.32, +0.12, 1.694), (0.34, 0.50, 0.095), bevel=0.016)
    add_box(bm_acc, (+0.32, 0.34, 0.96), (0.28, 0.06, 0.07), bevel=0.012)
    add_box(bm_acc, (-0.32, 0.34, 0.96), (0.28, 0.06, 0.07), bevel=0.012)
    finish_object("cockpit_trim", bm_acc, mats["interiorTrim"], chassis, mirror_x=False, subsurf=0)

    bm_int = bmesh.new()
    add_box(bm_int, (0.31, 1.08, 0.88), (0.62, 0.30, 0.18), bevel=0.022)
    add_box(bm_int, (0.33, 1.05, 0.99), (0.24, 0.18, 0.085), bevel=0.018)
    add_box(bm_int, (0.32, 0.62, 0.54), (0.38, 0.44, 0.10), bevel=0.022)
    add_box(bm_int, (0.32, 0.36, 0.86), (0.38, 0.10, 0.56), (-0.14, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.32, 0.30, 1.22), (0.22, 0.09, 0.16), bevel=0.022)
    add_box(bm_int, (0.30, -0.42, 0.54), (0.60, 0.46, 0.11), bevel=0.022)
    add_box(bm_int, (0.30, -0.68, 0.86), (0.60, 0.10, 0.54), (-0.12, 0.0, 0.0), bevel=0.024)
    add_box(bm_int, (0.32, -0.72, 1.20), (0.20, 0.09, 0.15), bevel=0.020)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], chassis, mirror_x=True, subsurf=0)

    bm_cp = bmesh.new()
    add_box(bm_cp, (0.20, -0.15, 0.28), (0.40, 2.30, 0.045))
    finish_object("cockpit_carpet", bm_cp, mats["interiorCarpet"], chassis, mirror_x=True, subsurf=0)

    build_rhd_steer_wheel(chassis, mats, loc=(+0.325, 0.86, 0.995), tilt_deg=-32.0, radius=0.158)


# ---------------------------------------------------------------------------
# Entry Point & GLB Export
# ---------------------------------------------------------------------------
def count_evaluated_triangles() -> tuple[int, int]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total_verts, total_tris = 0, 0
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
    p = argparse.ArgumentParser(description="Generate Horizon 6 JDM Street SubD Vehicle GLB from Blueprint")
    p.add_argument("--blueprint", required=True, help="Path to blueprint JSON")
    p.add_argument("--out", required=True, help="Output GLB file path")
    p.add_argument("--subdiv", type=int, default=None, help="Optional SubSurf override")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    with open(args.blueprint, "r", encoding="utf-8") as f:
        bp = json.load(f)
    if args.subdiv is not None:
        bp["subdiv"] = args.subdiv

    clear_scene()
    mats = create_material_library(bp)
    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    archetype = bp["archetype"]
    if archetype == "touge_hatch":
        build_touge_86(car_root, chassis, mats, bp)
    elif archetype == "wangan_coupe":
        build_wangan_r34(car_root, chassis, mats, bp)
    elif archetype == "tokyo_kei":
        build_tokyo_kei(car_root, chassis, mats, bp)
    else:
        raise ValueError(f"Unknown JDM archetype: {archetype}")

    build_all_wheels(car_root, mats, bp)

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
    print(f"=== JDM Street SubD Build Complete: {bp['id']} ({bp['name']}) ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
