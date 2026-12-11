#!/usr/bin/env python3
"""
Classic Muscle, Vintage GT & 80s Wedge Family Generator (`classic-muscle`).

100% Original MIT-Licensed Headless Blender 5.3 SubD Vehicle Generator supporting 3 distinct
automotive eras driven by JSON blueprints under `tools/blender-car-gen/blueprints/classic-muscle/`:
  1. `detroit-69-blower` — 1969 Supercharged American Fastback Muscle Car
  2. `monza-62-gt`       — 1962 Sculpted Vintage Pontoon-Fender Berlinetta GT
  3. `synth-84-wedge`    — 1984 Razor-Sharp Origami Wedge Supercar

Usage:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/families/classic_muscle.py \
      --blueprint tools/blender-car-gen/blueprints/classic-muscle/detroit-69-blower.json \
      --out /tmp/detroit-69-blower-raw.glb

Coordinate convention:
  - Authored in Blender Z-up: +Y forward (nose), +X right, +Z up (minZ = 0.000 m).
  - Exported with `export_yup=True` -> canonical moyu-threejs (-Z forward, +Y up, +X right, minY = 0.000 m).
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


def smoothstep(e0: float, e1: float, x: float) -> float:
    if e1 == e0:
        return 0.0
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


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
# Canonical Material Library (`moyuSlot` Contract)
# ---------------------------------------------------------------------------
def make_material(
    name: str,
    slot: str,
    base_rgba: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat: float = 0.0,
    coat_roughness: float = 0.06,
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
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if blend:
        bsdf.inputs["Alpha"].default_value = base_rgba[3]
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emissive is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def create_material_library(bp: dict[str, Any]) -> dict[str, bpy.types.Material]:
    styling = bp["styling"]
    paint_rgba = hex_to_linear_rgba(styling["defaultPaintHex"], 1.0)
    caliper_rgba = hex_to_linear_rgba(styling.get("caliperHex", "#C82020"), 1.0)
    accent_rgba = hex_to_linear_rgba(styling.get("interiorAccentHex", "#782018"), 1.0)
    return {
        "bodyPaint": make_material(
            "mat_bodyPaint",
            "bodyPaint",
            paint_rgba,
            metallic=float(styling.get("paintMetalness", 0.5)),
            roughness=0.18,
            coat=1.0,
            coat_roughness=float(styling.get("paintClearcoatRoughness", 0.05)),
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.045, 0.048, 0.055, 1.0), metallic=0.12, roughness=0.34, coat=0.5
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.06, 0.11, 0.16, 0.32), metallic=0.1, roughness=0.04, coat=1.0, blend=True
        ),
        "underbody": make_material(
            "mat_underbody", "darkTrim", (0.032, 0.035, 0.042, 1.0), metallic=0.12, roughness=0.55
        ),
        "rim": make_material(
            "mat_rim", "rim", (0.72, 0.76, 0.82, 1.0), metallic=0.92, roughness=0.18, coat=0.4
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.048, 0.050, 0.055, 1.0), metallic=0.0, roughness=0.80
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.62, 0.65, 0.70, 1.0), metallic=0.68, roughness=0.30
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", caliper_rgba, metallic=0.22, roughness=0.22, coat=0.9
        ),
        "headlight": make_material(
            "mat_headlight",
            "headlight",
            (0.98, 0.94, 0.84, 1.0),
            metallic=0.1,
            roughness=0.06,
            emissive=(1.0, 0.94, 0.82),
            emissive_strength=4.8,
        ),
        "taillight": make_material(
            "mat_taillight",
            "taillight",
            (0.68, 0.02, 0.04, 1.0),
            metallic=0.1,
            roughness=0.08,
            emissive=(1.0, 0.06, 0.10),
            emissive_strength=4.6,
        ),
        "chromeTrim": make_material(
            "mat_chromeTrim", "chrome", (0.90, 0.92, 0.96, 1.0), metallic=0.99, roughness=0.06
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.94, 0.72, 0.06, 1.0), metallic=0.30, roughness=0.18, coat=1.0
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.07, 0.068, 0.075, 1.0), metallic=0.02, roughness=0.68
        ),
        "interiorTrim": make_material(
            "mat_interiorTrim", "interiorAccent", accent_rgba, metallic=0.04, roughness=0.45
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.04, 0.042, 0.048, 1.0), metallic=0.0, roughness=0.88
        ),
    }


# ---------------------------------------------------------------------------
# UV & BMesh Modeling Helpers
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


def make_empty(name: str, parent: bpy.types.Object | None, loc=(0.0, 0.0, 0.0)) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = loc
    return obj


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
        if tan.length < 1e-6:
            tan = Vector((0.0, 1.0, 0.0))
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


def add_cylinder_y(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius1: float,
    radius2: float,
    depth: float,
    segs: int = 18,
) -> None:
    ret = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius1, radius2=radius2, depth=depth
    )
    bmesh.ops.transform(
        bm,
        matrix=Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.pi * 0.5, 4, "X"),
        verts=ret["verts"],
    )


def add_ring_tube_y(
    bm: bmesh.types.BMesh,
    cx: float,
    cy_back: float,
    cy_front: float,
    cz: float,
    r_out: float,
    r_in: float,
    segs: int = 20,
    scale_x: float = 1.0,
    scale_z: float = 1.0,
) -> None:
    """Hollow cylindrical/oval bezel ring aligned along Y (for round headlights, exhaust tips, oval grilles)."""
    rings = []
    profile = [
        (cy_back, r_out),
        (cy_front, r_out),
        (cy_front, r_in),
        (cy_back, r_in),
    ]
    for (ry, rr) in profile:
        ring = []
        for s in range(segs):
            a = (2.0 * math.pi * s) / segs
            ring.append(
                bm.verts.new(Vector((cx + math.cos(a) * rr * scale_x, ry, cz + math.sin(a) * rr * scale_z)))
            )
        rings.append(ring)
    for ri in range(len(rings)):
        r0 = rings[ri]
        r1 = rings[(ri + 1) % len(rings)]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))


def add_extruded_polygon_x(
    bm: bmesh.types.BMesh,
    pts_yz: list[tuple[float, float]],
    x_in: float,
    x_out: float,
) -> None:
    v_in = [bm.verts.new(Vector((x_in, py, pz))) for (py, pz) in pts_yz]
    v_out = [bm.verts.new(Vector((x_out, py, pz))) for (py, pz) in pts_yz]
    bm.faces.new(list(reversed(v_in)))
    bm.faces.new(v_out)
    n = len(pts_yz)
    for k in range(n):
        kn = (k + 1) % n
        bm.faces.new((v_in[k], v_in[kn], v_out[kn], v_out[k]))


def arch_height_at(y: float, axle_y: float, hub_z: float, arch_r: float, floor_z: float) -> tuple[float, float]:
    dy = y - axle_y
    if abs(dy) < arch_r * 0.992:
        z_top = hub_z + math.sqrt(max(0.0, arch_r * arch_r - dy * dy))
        return z_top, 1.0
    return floor_z + 0.025, 0.0


# ---------------------------------------------------------------------------
# Shared Wheel-Well Liners, Tires, Rotors, Calipers & 3 Era-Authentic Wheels
# ---------------------------------------------------------------------------
def add_wheel_well_liners(
    bm: bmesh.types.BMesh,
    dims: dict[str, Any],
    wheels: dict[str, Any],
    top_limit_fn,
    x_outer_f: float,
    x_outer_r: float,
) -> None:
    floor_z = dims["floorZ"]
    arch_clr = wheels["archClearanceM"]
    f_r = wheels["frontTireRadiusM"] + arch_clr + 0.008
    r_r = wheels["rearTireRadiusM"] + arch_clr + 0.008
    f_in = max(0.32, dims["frontTrackHalfM"] - wheels["frontTireHalfWidthM"] - 0.065)
    r_in = max(0.30, dims["rearTrackHalfM"] - wheels["rearTireHalfWidthM"] - 0.055)

    arch_faces = []
    for (axle_y, hub_z, arch_r, x_inner, x_outer) in [
        (dims["frontAxleY"], wheels["frontTireRadiusM"], f_r, f_in, x_outer_f),
        (dims["rearAxleY"], wheels["rearTireRadiusM"], r_r, r_in, x_outer_r),
    ]:
        segs = 20
        inner_ring, outer_ring = [], []
        for s in range(segs + 1):
            ang = lerp(-0.22, math.pi + 0.22, s / segs)
            wy = axle_y + math.cos(ang) * arch_r
            wz_raw = max(floor_z, hub_z + math.sin(ang) * arch_r)
            wz_lim = top_limit_fn(wy)
            wz_in = min(wz_raw, wz_lim - 0.045)
            wz_out = min(wz_raw, wz_lim - 0.024)
            inner_ring.append(bm.verts.new(Vector((x_inner, wy, max(floor_z, wz_in)))))
            outer_ring.append(bm.verts.new(Vector((x_outer, wy, max(floor_z, wz_out)))))
        for s in range(segs):
            f = bm.faces.new((inner_ring[s], inner_ring[s + 1], outer_ring[s + 1], outer_ring[s]))
            arch_faces.append(f)
        hub_v = bm.verts.new(Vector((x_inner, axle_y, hub_z)))
        for s in range(segs):
            bm.faces.new((hub_v, inner_ring[s], inner_ring[s + 1]))
    bmesh.ops.solidify(bm, geom=arch_faces, thickness=0.012)


def build_tire_mesh(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
    sidewall_bulge: float = 1.06,
    tread_crown: float = 0.004,
) -> bpy.types.Object:
    bm = bmesh.new()
    # Sculpted tire profile with authentic era sidewall aspect ratio & subtle shoulder step
    profile_2d = [
        (-half_w * 0.86, rim_r),
        (-half_w * 0.96, lerp(rim_r, outer_r, 0.14)),
        (-half_w * sidewall_bulge, lerp(rim_r, outer_r, 0.48)),
        (-half_w * (sidewall_bulge * 0.97), lerp(rim_r, outer_r, 0.80)),
        (-half_w * 0.86, outer_r - 0.010),
        (-half_w * 0.52, outer_r - 0.001),
        (0.0, outer_r + tread_crown),
        (+half_w * 0.52, outer_r - 0.001),
        (+half_w * 0.86, outer_r - 0.010),
        (+half_w * (sidewall_bulge * 0.97), lerp(rim_r, outer_r, 0.80)),
        (+half_w * sidewall_bulge, lerp(rim_r, outer_r, 0.48)),
        (+half_w * 0.96, lerp(rim_r, outer_r, 0.14)),
        (+half_w * 0.86, rim_r),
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


def add_revolved_profile_x(
    bm: bmesh.types.BMesh,
    profile_xr: list[tuple[float, float]],
    segs: int = 36,
    closed_profile: bool = True,
) -> None:
    rings = []
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        cy, cz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new(Vector((px, cy * pr, cz * pr))) for (px, pr) in profile_xr])
    np_pts = len(profile_xr)
    limit = np_pts if closed_profile else np_pts - 1
    for i in range(segs):
        r0, r1 = rings[i], rings[(i + 1) % segs]
        for j in range(limit):
            jn = (j + 1) % np_pts
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))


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
        (x_disc - 0.013, 0.056),
        (x_disc - 0.013, rotor_r),
        (x_disc + 0.013, rotor_r),
        (x_disc + 0.013, rotor_r * 0.48),
        (x_disc + sign_out * 0.024, rotor_r * 0.45),
        (x_disc + sign_out * 0.024, 0.056),
    ]
    add_revolved_profile_x(bm, profile, segs=30, closed_profile=True)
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
    arc = 1.05 if is_front else 0.88
    x_center = sign_out * 0.016
    half_thick = 0.032

    arc_segs = 10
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

    finish_object(f"{prefix}_BODY", bm_cal, mats["brakeCaliper"], parent, subsurf=1)

    bm_pins = bmesh.new()
    for frac in (-0.25, +0.25):
        a = frac * arc
        py = math.cos(a) * r_mid * dir_y
        pz = math.sin(a) * r_mid
        ret = bmesh.ops.create_cone(
            bm_pins, cap_ends=True, cap_tris=False, segments=8, radius1=0.005, radius2=0.005, depth=0.076
        )
        bmesh.ops.transform(
            bm_pins,
            matrix=Matrix.Translation((x_center, py, pz)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_PINS", bm_pins, mats["chromeTrim"], parent, subsurf=0)


# --- Wheel Style 1: Deep-Dish 5-Spoke Torq-Thrust (1969 American Muscle) ---
def build_torq_thrust_wheel(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    sign_out = -1.0 if is_left else +1.0

    # Gleaming deep-dish stepped chrome outer barrel lip (signature American muscle look!)
    bm_lip = bmesh.new()
    lip_profile = [
        (sign_out * half_w * 0.34, rim_r - 0.022),
        (sign_out * half_w * 0.72, rim_r - 0.014),
        (sign_out * half_w * 0.94, rim_r - 0.008),
        (sign_out * half_w * 0.95, rim_r + 0.008),
        (sign_out * half_w * 0.84, rim_r + 0.005),
        (sign_out * half_w * 0.30, rim_r - 0.010),
    ]
    add_revolved_profile_x(bm_lip, lip_profile, segs=36, closed_profile=True)

    # Chrome bullet center spinner cap + 5 bold chrome lug nuts
    ret_cap = bmesh.ops.create_cone(
        bm_lip, cap_ends=True, cap_tris=False, segments=16, radius1=0.044, radius2=0.022, depth=0.048
    )
    bmesh.ops.transform(
        bm_lip,
        matrix=(
            Matrix.Translation((sign_out * (half_w * 0.44), 0.0, 0.0))
            @ Matrix.Rotation(sign_out * math.pi * 0.5, 4, "Y")
        ),
        verts=ret_cap["verts"],
    )
    for k in range(5):
        a = (2.0 * math.pi * k) / 5.0 + math.pi / 5.0
        ret_l = bmesh.ops.create_cone(
            bm_lip, cap_ends=True, cap_tris=False, segments=6, radius1=0.010, radius2=0.009, depth=0.026
        )
        bmesh.ops.transform(
            bm_lip,
            matrix=(
                Matrix.Translation((sign_out * (half_w * 0.38), math.cos(a) * 0.056, math.sin(a) * 0.056))
                @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
            ),
            verts=ret_l["verts"],
        )
    finish_object(f"{prefix}_CHROME_LIP", bm_lip, mats["chromeTrim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)

    # Inner barrel + recessed hub + 5 sculpted arched Torq-Thrust cast D-spokes!
    bm_rim = bmesh.new()
    inner_barrel = [
        (-sign_out * half_w * 0.86, rim_r - 0.018),
        (-sign_out * half_w * 0.88, rim_r + 0.004),
        (sign_out * half_w * 0.36, rim_r + 0.004),
        (sign_out * half_w * 0.36, rim_r - 0.024),
        (-sign_out * half_w * 0.82, rim_r - 0.024),
    ]
    add_revolved_profile_x(bm_rim, inner_barrel, segs=36, closed_profile=True)

    hub_prof = [
        (sign_out * 0.012, 0.078),
        (sign_out * half_w * 0.36, 0.080),
        (sign_out * half_w * 0.40, 0.068),
        (sign_out * half_w * 0.40, 0.028),
        (sign_out * 0.012, 0.028),
    ]
    add_revolved_profile_x(bm_rim, hub_prof, segs=24, closed_profile=True)

    # 5 chunky arched D-section cast Torq-Thrust spokes (bowing subtly outward then tucking into deep dish!)
    out_x = Vector((sign_out, 0.0, 0.0))
    for k in range(5):
        ang = (2.0 * math.pi * k) / 5.0
        radial = Vector((0.0, math.cos(ang), math.sin(ang)))
        tang = Vector((0.0, -math.sin(ang), math.cos(ang)))
        # 5 radial stations creating classic curved, peaked Torq-Thrust spoke rib!
        stations = [
            (0.062, half_w * 0.34, 0.044, 0.026),
            (rim_r * 0.48, half_w * 0.48, 0.048, 0.028),
            (rim_r * 0.68, half_w * 0.52, 0.046, 0.026),
            (rim_r * 0.85, half_w * 0.44, 0.052, 0.022),
            (rim_r - 0.014, half_w * 0.36, 0.060, 0.020),
        ]
        rings = []
        for (rad, x_off, w, depth) in stations:
            ctr = out_x * x_off + radial * rad
            hw = w * 0.5
            # Classic peaked D-arch cross-section (thick raised center spine, rounded shoulders)
            ring = [
                bm_rim.verts.new(ctr + out_x * 0.012),                           # peaked crown
                bm_rim.verts.new(ctr + tang * (hw * 0.72) + out_x * 0.005),      # shoulder R
                bm_rim.verts.new(ctr + tang * hw - out_x * 0.006),               # edge R
                bm_rim.verts.new(ctr + tang * (hw * 0.82) - out_x * depth),      # back R
                bm_rim.verts.new(ctr - tang * (hw * 0.82) - out_x * depth),      # back L
                bm_rim.verts.new(ctr - tang * hw - out_x * 0.006),               # edge L
                bm_rim.verts.new(ctr - tang * (hw * 0.72) + out_x * 0.005),      # shoulder L
            ]
            rings.append(ring)
        for i in range(len(rings) - 1):
            r0, r1 = rings[i], rings[i + 1]
            for s in range(7):
                sn = (s + 1) % 7
                bm_rim.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
        bm_rim.faces.new(list(reversed(rings[0])))
        bm_rim.faces.new(rings[-1])

    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)


# --- Wheel Style 2: Classic Multi-Spoke Laced Wire + 3-Ear Knock-Off (1962 Vintage GT) ---
def build_vintage_wire_wheel(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    sign_out = -1.0 if is_left else +1.0

    # Inner stepped alloy barrel (mat_rim)
    bm_rim = bmesh.new()
    barrel_prof = [
        (-sign_out * half_w * 0.84, rim_r - 0.018),
        (-sign_out * half_w * 0.86, rim_r + 0.004),
        (sign_out * half_w * 0.72, rim_r + 0.004),
        (sign_out * half_w * 0.72, rim_r - 0.016),
        (sign_out * half_w * 0.36, rim_r - 0.024),
        (-sign_out * half_w * 0.80, rim_r - 0.022),
    ]
    add_revolved_profile_x(bm_rim, barrel_prof, segs=36, closed_profile=True)
    # Central splined hub drum
    hub_prof = [
        (-sign_out * half_w * 0.25, 0.056),
        (sign_out * half_w * 0.65, 0.050),
        (sign_out * half_w * 0.74, 0.036),
        (sign_out * half_w * 0.74, 0.012),
        (-sign_out * half_w * 0.25, 0.012),
    ]
    add_revolved_profile_x(bm_rim, hub_prof, segs=24, closed_profile=True)
    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)

    # Gleaming Chrome Outer Rim Lip + 32 Tangential Criss-Cross Laced Wire Spokes + 3-Ear Knock-Off Spinner!
    bm_wire = bmesh.new()
    outer_lip = [
        (sign_out * half_w * 0.68, rim_r - 0.016),
        (sign_out * half_w * 0.92, rim_r - 0.008),
        (sign_out * half_w * 0.94, rim_r + 0.007),
        (sign_out * half_w * 0.70, rim_r + 0.005),
    ]
    add_revolved_profile_x(bm_wire, outer_lip, segs=36, closed_profile=True)

    # Two laced cross-wire layers (16 outer + 16 inner = 32 substantial sculpted chrome wire spokes!)
    spoke_count = 16
    r_hub_out = 0.048
    r_hub_in = 0.054
    r_rim_lacing = rim_r - 0.014
    for layer_idx, (xh, xr, rh, twist) in enumerate([
        (sign_out * half_w * 0.56, sign_out * half_w * 0.34, r_hub_out, +0.42),
        (sign_out * half_w * 0.14, sign_out * half_w * 0.68, r_hub_in, -0.42),
    ]):
        for k in range(spoke_count):
            a0 = (2.0 * math.pi * k) / spoke_count + (layer_idx * math.pi / spoke_count)
            # Alternate clockwise & counter-clockwise tangential lacing for authentic Borrani mesh!
            a1 = a0 + (twist if (k % 2 == 0) else -twist)
            p0 = Vector((xh, math.cos(a0) * rh, math.sin(a0) * rh))
            p1 = Vector((xr, math.cos(a1) * r_rim_lacing, math.sin(a1) * r_rim_lacing))
            add_swept_tube(bm_wire, [p0, p1], radius_x=0.0044, radius_z=0.0044, segs=6, closed_caps=False)

    # Sculpted 3-eared Rudge/Borrani Chrome Knock-Off Wing Spinner Nut!
    x_spin = sign_out * (half_w * 0.76)
    ret_hub = bmesh.ops.create_cone(
        bm_wire, cap_ends=True, cap_tris=False, segments=14, radius1=0.036, radius2=0.026, depth=0.036
    )
    bmesh.ops.transform(
        bm_wire,
        matrix=Matrix.Translation((x_spin, 0.0, 0.0)) @ Matrix.Rotation(sign_out * math.pi * 0.5, 4, "Y"),
        verts=ret_hub["verts"],
    )
    for ear in range(3):
        ea = (2.0 * math.pi * ear) / 3.0 + 0.35
        ear_dir = Vector((0.0, math.cos(ea), math.sin(ea)))
        p_base = Vector((x_spin + sign_out * 0.004, 0.0, 0.0)) + ear_dir * 0.022
        p_mid = Vector((x_spin + sign_out * 0.012, 0.0, 0.0)) + ear_dir * 0.056
        p_tip = Vector((x_spin + sign_out * 0.016, 0.0, 0.0)) + ear_dir * 0.082
        add_swept_tube(bm_wire, [p_base, p_mid, p_tip], radius_x=0.011, radius_z=0.006, segs=6, closed_caps=True)

    finish_object(f"{prefix}_CHROME_WIRE", bm_wire, mats["chromeTrim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)


# --- Wheel Style 3: Iconic 5-Hole Telephone-Dial Deep Alloy (1984 Countach Wedge) ---
def build_telephone_dial_wheel(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    sign_out = -1.0 if is_left else +1.0
    out_x = Vector((sign_out, 0.0, 0.0))

    # Gleaming deep-dish stepped polished outer barrel lip (signature ultra-deep rear 80s Countach dish!)
    bm_lip = bmesh.new()
    dish_x = half_w * 0.42
    lip_prof = [
        (sign_out * dish_x, rim_r - 0.016),
        (sign_out * half_w * 0.78, rim_r - 0.011),
        (sign_out * half_w * 0.94, rim_r - 0.006),
        (sign_out * half_w * 0.95, rim_r + 0.008),
        (sign_out * half_w * 0.84, rim_r + 0.005),
        (sign_out * dish_x, rim_r - 0.004),
    ]
    add_revolved_profile_x(bm_lip, lip_prof, segs=36, closed_profile=True)

    # 5 chrome recessed lug bolts
    for k in range(5):
        a = (2.0 * math.pi * k) / 5.0 + math.pi / 5.0
        ret_l = bmesh.ops.create_cone(
            bm_lip, cap_ends=True, cap_tris=False, segments=6, radius1=0.009, radius2=0.008, depth=0.022
        )
        bmesh.ops.transform(
            bm_lip,
            matrix=(
                Matrix.Translation((sign_out * (dish_x + 0.006), math.cos(a) * 0.052, math.sin(a) * 0.052))
                @ Matrix.Rotation(math.pi * 0.5, 4, "Y")
            ),
            verts=ret_l["verts"],
        )
    finish_object(f"{prefix}_CHROME_DISH", bm_lip, mats["chromeTrim"], parent, subsurf=0, uv_mode="wheel", uv_param=half_w)

    # Inner barrel (smooth revolved cylinder)
    bm_barrel = bmesh.new()
    inner_barrel = [
        (-sign_out * half_w * 0.88, rim_r - 0.018),
        (-sign_out * half_w * 0.90, rim_r + 0.004),
        (sign_out * dish_x, rim_r + 0.004),
        (sign_out * dish_x, rim_r - 0.022),
        (-sign_out * half_w * 0.84, rim_r - 0.024),
    ]
    add_revolved_profile_x(bm_barrel, inner_barrel, segs=36, closed_profile=True)
    x_face = sign_out * (dish_x + 0.014)
    x_back = sign_out * (dish_x - 0.014)
    r_hub = 0.068
    hub_prof = [
        (x_back, r_hub + 0.004),
        (x_face + sign_out * 0.006, r_hub + 0.004),
        (x_face + sign_out * 0.010, 0.036),
        (x_face + sign_out * 0.010, 0.005),
        (x_back, 0.005),
    ]
    add_revolved_profile_x(bm_barrel, hub_prof, segs=24, closed_profile=True)
    finish_object(f"{prefix}_RIM_BARREL", bm_barrel, mats["rim"], parent, subsurf=0, smooth=True, uv_mode="wheel", uv_param=half_w)

    # True perforated 5-hole telephone-dial alloy face built from 5 seamless 72-degree perforated sectors!
    # Flat-shaded outer CNC face + crisp chamfered circular holes (zero radial shading streaks!)
    bm_rim = bmesh.new()
    r_outer = rim_r - 0.010
    r_hole_c = lerp(r_hub, r_outer, 0.52)
    hole_r = (r_outer - r_hub) * 0.34  # Large unmistakable circular telephone-dial holes!
    hole_segs = 20  # 20 segments around each circular cutout!

    for k in range(5):
        a_mid = (2.0 * math.pi * k) / 5.0
        a_lo = a_mid - math.pi / 5.0
        a_hi = a_mid + math.pi / 5.0
        hc_y = math.cos(a_mid) * r_hole_c
        hc_z = math.sin(a_mid) * r_hole_c

        inner_f, chamf_f, outer_f = [], [], []
        inner_b, outer_b = [], []
        for s in range(hole_segs):
            th = (2.0 * math.pi * s) / hole_segs
            rad_u = math.cos(th)
            tan_u = math.sin(th)
            hy = hc_y + (math.cos(a_mid) * rad_u - math.sin(a_mid) * tan_u) * hole_r
            hz = hc_z + (math.sin(a_mid) * rad_u + math.cos(a_mid) * tan_u) * hole_r
            cy = hc_y + (math.cos(a_mid) * rad_u - math.sin(a_mid) * tan_u) * (hole_r + 0.007)
            cz = hc_z + (math.sin(a_mid) * rad_u + math.cos(a_mid) * tan_u) * (hole_r + 0.007)

            t_ang = clamp(0.5 + 0.5 * (tan_u / max(0.35, max(abs(rad_u), abs(tan_u)))), 0.0, 1.0)
            t_rad = clamp(0.5 + 0.5 * (rad_u / max(0.35, max(abs(rad_u), abs(tan_u)))), 0.0, 1.0)
            sa = lerp(a_lo, a_hi, t_ang)
            sr = lerp(r_hub, r_outer, t_rad)
            sy = math.cos(sa) * sr
            sz = math.sin(sa) * sr

            # Dead-flat CNC machined outer disc plane at x_face + beveled collar dropping into each circular hole!
            inner_f.append(bm_rim.verts.new(Vector((x_face - sign_out * 0.006, hy, hz))))
            chamf_f.append(bm_rim.verts.new(Vector((x_face, cy, cz))))
            outer_f.append(bm_rim.verts.new(Vector((x_face, sy, sz))))
            inner_b.append(bm_rim.verts.new(Vector((x_back, hy, hz))))
            outer_b.append(bm_rim.verts.new(Vector((x_back, sy, sz))))

        for s in range(hole_segs):
            sn = (s + 1) % hole_segs
            # Flat CNC machined outer face
            bm_rim.faces.new((chamf_f[s], outer_f[s], outer_f[sn], chamf_f[sn]))
            # Crisp 45-deg chamfered ring around each circular hole
            bm_rim.faces.new((inner_f[s], chamf_f[s], chamf_f[sn], inner_f[sn]))
            # Back face
            bm_rim.faces.new((inner_b[sn], outer_b[sn], outer_b[s], inner_b[s]))
            # Cylindrical inner wall of each telephone-dial hole
            bm_rim.faces.new((inner_f[sn], inner_b[sn], inner_b[s], inner_f[s]))

    finish_object(f"{prefix}_RIM", bm_rim, mats["rim"], parent, subsurf=0, weighted_normal=False, smooth=False, uv_mode="wheel", uv_param=half_w)

    # Center crest cap
    bm_cap = bmesh.new()
    ret_c = bmesh.ops.create_cone(
        bm_cap, cap_ends=True, cap_tris=False, segments=14, radius1=0.032, radius2=0.028, depth=0.018
    )
    bmesh.ops.transform(
        bm_cap,
        matrix=Matrix.Translation((x_face + sign_out * 0.012, 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret_c["verts"],
    )
    finish_object(f"{prefix}_CAP", bm_cap, mats["badgeYellow"], parent, subsurf=0)


def build_all_wheels_and_calipers(
    root: bpy.types.Object, mats: dict[str, bpy.types.Material], bp: dict[str, Any]
) -> None:
    dims = bp["dimensions"]
    w = bp["wheels"]
    style = w["style"]
    sidewall_bulge = 1.09 if style == "torq_thrust_5spoke" else (1.07 if style == "vintage_wire_knockoff" else 1.05)

    corners = [
        ("FL", True, True, -dims["frontTrackHalfM"], dims["frontAxleY"], w["frontTireRadiusM"], w["frontTireHalfWidthM"], w["frontRimRadiusM"], w["frontRotorRadiusM"]),
        ("FR", True, False, +dims["frontTrackHalfM"], dims["frontAxleY"], w["frontTireRadiusM"], w["frontTireHalfWidthM"], w["frontRimRadiusM"], w["frontRotorRadiusM"]),
        ("RL", False, True, -dims["rearTrackHalfM"], dims["rearAxleY"], w["rearTireRadiusM"], w["rearTireHalfWidthM"], w["rearRimRadiusM"], w["rearRotorRadiusM"]),
        ("RR", False, False, +dims["rearTrackHalfM"], dims["rearAxleY"], w["rearTireRadiusM"], w["rearTireHalfWidthM"], w["rearRimRadiusM"], w["rearRotorRadiusM"]),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", root, loc=(hx, hy, tire_r))
        build_tire_mesh(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r, sidewall_bulge=sidewall_bulge)

        if style == "torq_thrust_5spoke":
            build_torq_thrust_wheel(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left)
        elif style == "vintage_wire_knockoff":
            build_vintage_wire_wheel(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left)
        else:
            build_telephone_dial_wheel(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left)

        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        caliper_empty = make_empty(f"CALIPER_{cid}", root, loc=(hx, hy, tire_r))
        build_caliper(f"CALIPER_{cid}", caliper_empty, mats, rotor_r, is_front, is_left)


# ---------------------------------------------------------------------------
# Shared Cockpit Interior & Era-Authentic Steering Wheel (`STEER`)
# ---------------------------------------------------------------------------
def build_interior_and_steer(
    root: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    *,
    cabin_hw: float,
    dash_y: float,
    dash_z: float,
    seat_y: float,
    seat_z: float,
    steer_loc: tuple[float, float, float],
    steer_tilt_deg: float,
    vintage_wood_chrome: bool = False,
) -> None:
    bm_int = bmesh.new()
    # Dashboard + instrument binnacle
    add_box(bm_int, (cabin_hw * 0.48, dash_y, dash_z), (cabin_hw * 0.94, 0.34, 0.14), (0.12, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (cabin_hw * 0.52, dash_y - 0.03, dash_z + 0.075), (0.30, 0.22, 0.08), (0.10, 0.0, 0.0), bevel=0.02)
    # Center transmission tunnel
    add_box(bm_int, (0.06, seat_y + 0.20, seat_z - 0.08), (0.12, 1.15, 0.24), (0.0, 0.0, 0.0), bevel=0.02)
    # Bucket seats (cushion, backrest, bolsters, headrest)
    sx = cabin_hw * 0.50
    add_box(bm_int, (sx, seat_y + 0.16, seat_z), (0.38, 0.44, 0.09), (-0.10, 0.0, 0.0), bevel=0.022)
    add_box(bm_int, (sx, seat_y - 0.14, seat_z + 0.27), (0.36, 0.10, 0.52), (-0.28, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (sx + 0.17, seat_y - 0.07, seat_z + 0.20), (0.07, 0.20, 0.38), (-0.28, 0.10, 0.0), bevel=0.016)
    add_box(bm_int, (sx - 0.17, seat_y - 0.07, seat_z + 0.20), (0.07, 0.20, 0.38), (-0.28, -0.10, 0.0), bevel=0.016)
    if not vintage_wood_chrome:
        add_box(bm_int, (sx, seat_y - 0.23, seat_z + 0.54), (0.20, 0.08, 0.14), (-0.20, 0.0, 0.0), bevel=0.02)
    # Rear cabin bulkhead / parcel shelf
    add_box(bm_int, (cabin_hw * 0.50, seat_y - 0.46, seat_z + 0.22), (cabin_hw * 0.98, 0.08, 0.52), (-0.12, 0.0, 0.0), bevel=0.015)
    finish_object("cockpit_interior", bm_int, mats["interiorLeather"], root, mirror_x=True, subsurf=0)

    # Interior accent trim (dash inlay, seat stripe, gear knob)
    bm_acc = bmesh.new()
    add_box(bm_acc, (cabin_hw * 0.48, dash_y - 0.15, dash_z + 0.02), (cabin_hw * 0.88, 0.03, 0.032), bevel=0.005)
    add_box(bm_acc, (sx, seat_y - 0.12, seat_z + 0.38), (0.26, 0.05, 0.08), (-0.28, 0.0, 0.0), bevel=0.01)
    finish_object("cockpit_trim", bm_acc, mats["interiorTrim"], root, mirror_x=True, subsurf=0)

    # Floor carpet
    bm_carp = bmesh.new()
    add_box(bm_carp, (cabin_hw * 0.48, seat_y + 0.24, seat_z - 0.10), (cabin_hw * 0.94, 1.18, 0.04))
    finish_object("cockpit_carpet", bm_carp, mats["interiorCarpet"], root, mirror_x=True, subsurf=0)

    # Articulated `STEER` Steering Wheel
    steer_node = make_empty("STEER", root, loc=steer_loc)
    steer_node.rotation_euler = (math.radians(steer_tilt_deg), 0.0, 0.0)

    if vintage_wood_chrome:
        # Classic 1960s thin-rim wood-and-polished-chrome 3-spoke Nardi/Borrani steering wheel!
        bm_rim = bmesh.new()
        r_wheel = 0.185
        segs = 32
        rim_pts = [Vector((math.cos(2 * math.pi * i / segs) * r_wheel, 0.0, math.sin(2 * math.pi * i / segs) * r_wheel)) for i in range(segs)]
        rim_pts.append(rim_pts[0])
        add_swept_tube(bm_rim, rim_pts, radius_x=0.012, radius_z=0.012, segs=8, closed_caps=False)
        finish_object("steer_wood_rim", bm_rim, mats["interiorTrim"], steer_node, subsurf=0)

        bm_sp = bmesh.new()
        # Polished chrome central horn boss + 3 slender splayed chrome spokes
        add_cylinder_y(bm_sp, (0.0, 0.012, 0.0), 0.042, 0.038, 0.036, segs=16)
        for ang_deg in (18.0, 162.0, -90.0):
            a = math.radians(ang_deg)
            p0 = Vector((math.cos(a) * 0.035, 0.010, math.sin(a) * 0.035))
            p1 = Vector((math.cos(a) * (r_wheel - 0.008), 0.002, math.sin(a) * (r_wheel - 0.008)))
            add_swept_tube(bm_sp, [p0, p1], radius_x=0.013, radius_z=0.0045, segs=6)
        finish_object("steer_chrome_spokes", bm_sp, mats["chromeTrim"], steer_node, subsurf=0)
    else:
        bm_st = bmesh.new()
        r_wheel = 0.172
        segs = 28
        rim_pts = [Vector((math.cos(2 * math.pi * i / segs) * r_wheel, 0.0, math.sin(2 * math.pi * i / segs) * r_wheel)) for i in range(segs)]
        rim_pts.append(rim_pts[0])
        add_swept_tube(bm_st, rim_pts, radius_x=0.016, radius_z=0.016, segs=8, closed_caps=False)
        add_box(bm_st, (0.0, 0.014, 0.0), (0.095, 0.048, 0.088), bevel=0.012)
        add_box(bm_st, (-0.095, 0.008, -0.008), (0.11, 0.018, 0.032), bevel=0.004)
        add_box(bm_st, (+0.095, 0.008, -0.008), (0.11, 0.018, 0.032), bevel=0.004)
        add_box(bm_st, (0.0, 0.008, -0.085), (0.036, 0.018, 0.105), bevel=0.004)
        finish_object("steer_wheel_rim", bm_st, mats["interiorLeather"], steer_node, subsurf=0)


# ===========================================================================
# ARCHETYPE 1: DETROIT-69 SUPERCHARGED FASTBACK (1969 American Muscle Icon)
# ===========================================================================
def build_detroit_69_blower(
    chassis: bpy.types.Object, mats: dict[str, bpy.types.Material], bp: dict[str, Any]
) -> None:
    dims = bp["dimensions"]
    w = bp["wheels"]
    subdiv = int(bp["styling"]["subdivBody"])
    floor_z = dims["floorZ"]
    f_axle = dims["frontAxleY"]      # +1.42
    r_axle = dims["rearAxleY"]       # -1.36
    f_arch_r = w["frontTireRadiusM"] + w["archClearanceM"]
    r_arch_r = w["rearTireRadiusM"] + w["archClearanceM"]

    def body_hw(y: float) -> float:
        # Broad squared-off American muscle stance (1.92m max at muscular rear haunches)
        nose_taper = 1.0 - 0.055 * (smoothstep(1.95, 2.36, y) ** 1.6)
        tail_taper = 1.0 - 0.045 * (smoothstep(-1.95, -2.35, y) ** 1.5)
        front_flare = 0.025 * gauss(y, f_axle, 0.45)
        # Signature Coke-bottle rear quarter hip flare!
        rear_hip = 0.058 * gauss(y, r_axle + 0.08, 0.52)
        door_waist = -0.024 * gauss(y, 0.15, 0.42)
        return clamp((0.905 + front_flare + rear_hip + door_waist) * nose_taper * tail_taper, 0.80, 0.960)

    def shoulder_z(y: float) -> float:
        # Long flat muscular hood -> subtle beltline dip at door -> aggressive Coke-bottle rear quarter kick-up!
        if y >= 0.52:
            # Long flat-crested muscle front fenders sloping only slightly at the blunt nose
            return lerp(0.895, 0.835, smoothstep(0.52, 2.35, y) ** 1.25) + 0.016 * gauss(y, f_axle, 0.45)
        elif y >= -0.65:
            # Classic beltline rising smoothly into the rear quarter kick-up
            return lerp(0.895, 0.935, smoothstep(0.52, -0.65, y)) - 0.015 * gauss(y, 0.05, 0.35)
        else:
            # Muscular raised rear quarter crest tapering cleanly into the fastback tail
            return lerp(0.935, 0.845, smoothstep(-0.65, -2.35, y) ** 1.15) + 0.032 * gauss(y, r_axle + 0.18, 0.44)

    def center_z(y: float) -> float:
        if y >= 0.56:
            # Muscular sculpted power-dome hood slightly proud at center
            return shoulder_z(y) + 0.028 * (1.0 - 0.35 * smoothstep(1.90, 2.36, y))
        elif y >= -1.62:
            return shoulder_z(y) - 0.02
        else:
            return lerp(0.865, 0.815, smoothstep(-1.62, -2.35, y))

    # --- 1. Sculpted Fastback Lower Body Shell (Catmull-Clark SubD + Crisp Muscle Character Lines) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")
    y_stations = [
        -2.34, -2.24, -2.06, -1.86,
        # Rear wheel arch (-1.36 +/- 0.408 -> [-1.768, -0.952])
        -1.76, -1.66, -1.52, -1.36, -1.20, -1.06, -0.95,
        # Muscular Coke-bottle quarter & door scallop
        -0.78, -0.52, -0.22, +0.10, +0.42, +0.68, +0.88,
        # Front wheel arch (+1.42 +/- 0.391 -> [+1.029, +1.811])
        +1.03, +1.12, +1.26, +1.42, +1.58, +1.72, +1.81,
        # Bold squared-off muscle front nose
        +1.98, +2.16, +2.29, +2.355,
    ]
    grid = []
    for y in y_stations:
        hw = body_hw(y)
        sh = shoulder_z(y)
        cz = center_z(y)
        fa_z, in_f = arch_height_at(y, f_axle, w["frontTireRadiusM"], f_arch_r, floor_z)
        ra_z, in_r = arch_height_at(y, r_axle, w["rearTireRadiusM"], r_arch_r, floor_z)
        if in_f > 0.5:
            sill_z = max(floor_z + 0.02, fa_z)
            flare = 0.016
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.02, ra_z)
            flare = 0.022
        else:
            rear_up = 0.14 * smoothstep(-1.90, -2.34, y)
            front_up = 0.09 * smoothstep(2.05, 2.355, y)
            sill_z = floor_z + 0.025 + rear_up + front_up
            flare = 0.0

        # Classic 1969 Mustang/Charger horizontal bodyside C-scoop scallop
        side_scoop = -0.055 * gauss(y, -0.20, 0.52) * (1.0 - smoothstep(-0.78, -0.98, y))
        z_span = max(0.08, sh - sill_z)
        x_out = hw + flare

        # 10-point muscle cross-section with crisp upper shoulder crease & bold tumblehome
        p0 = (max(0.0, x_out - 0.075), y, sill_z + 0.008)
        p1 = (max(0.0, x_out - 0.010), y, sill_z)
        p2 = (max(0.0, x_out + 0.006 + side_scoop * 0.45), y, sill_z + z_span * 0.25)
        p3 = (max(0.0, hw + 0.014 + side_scoop), y, sill_z + z_span * 0.54)
        p4 = (max(0.0, hw + 0.012 + side_scoop * 0.35), y, sill_z + z_span * 0.82)
        p5 = (max(0.0, hw - 0.018), y, sh - 0.004)  # Crisp upper muscle fender shoulder crease!
        p6 = (max(0.0, hw * 0.84), y, sh + 0.012)

        if y > 0.58:
            p7 = (max(0.0, hw * 0.58), y, lerp(sh + 0.012, cz, 0.55))
            p8 = (max(0.0, hw * 0.28), y, cz + 0.004)
            p9 = (0.0, y, cz + 0.008)
        elif y > -1.58:
            p7 = (max(0.0, hw * 0.74), y, sh - 0.012)
            p8 = (max(0.0, hw * 0.62), y, sh - 0.070)
            p9 = (0.0, y, 0.24)
        else:
            p7 = (max(0.0, hw * 0.58), y, lerp(sh, cz, 0.65))
            p8 = (max(0.0, hw * 0.28), y, cz)
            p9 = (0.0, y, cz + 0.005)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        # Slight aggressive forward-leaning sharknose overhang on top brow of front fascia!
        if y > 2.25:
            t_nose = smoothstep(2.25, 2.355, y)
            pts = [
                (x, y + (0.045 * t_nose if idx >= 5 else -0.025 * t_nose) - 0.04 * t_nose * ((x / max(0.4, hw)) ** 2), z)
                for idx, (x, _, z) in enumerate(pts)
            ]
        elif y < -2.20:
            t_tail = smoothstep(-2.20, -2.34, y)
            pts = [
                (x, y - (0.032 * t_tail if idx >= 5 else 0.0) + 0.03 * t_tail * ((x / max(0.4, hw)) ** 2), z)
                for idx, (x, _, z) in enumerate(pts)
            ]

        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Recessed front grille surround bezel wall (tucks inward around dark grille)
    last_r = grid[-1]
    front_in = []
    for c in range(n_cols):
        p = last_r[c].co
        front_in.append(bm_body.verts.new(Vector((p.x * 0.94 if c < n_cols - 1 else 0.0, p.y - 0.08, lerp(p.z, 0.58, 0.16)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((last_r[c], front_in[c], front_in[c + 1], last_r[c + 1]))

    # Recessed rear tail panel surround wall
    first_r = grid[0]
    tail_in = []
    for c in range(n_cols):
        p = first_r[c].co
        tail_in.append(bm_body.verts.new(Vector((p.x * 0.94 if c < n_cols - 1 else 0.0, p.y + 0.06, lerp(p.z, 0.62, 0.16)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((tail_in[c], first_r[c], first_r[c + 1], tail_in[c + 1]))

    # Apply intentional muscle-car edge creases along upper shoulder & wheel arches & front/rear brows!
    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.78), (4, 0.38), (5, 0.76), (6, 0.42)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = weight
    for c in range(n_cols - 1):
        for edge_pair in [(last_r[c], last_r[c + 1]), (first_r[c], first_r[c + 1])]:
            e = bm_body.edges.get(edge_pair)
            if e is not None:
                e[crease] = 0.84

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.35)

    # --- 2. Iconic Fastback Greenhouse: Muscular Roof, Wide C-Pillar Sail Panels & Glass ---
    roof_peak = dims["heightM"]  # 1.31m

    def fastback_surf(u: float, v: float) -> Vector:
        # u in [0..1] from rear fastback tail (-1.98) -> front cowl (+0.68)
        y = lerp(-1.98, 0.68, u)
        base_hw = lerp(0.79, 0.75, smoothstep(-1.98, 0.68, y))
        if y < -0.55:
            base_hw = lerp(0.79, 0.72, smoothstep(-0.55, -1.98, y))
        roof_hw = base_hw * 0.76
        z_belt = shoulder_z(y) - 0.008
        if y >= 0.12:
            # Steep classic muscle windshield rake (+0.12 -> +0.68)
            tf = clamp((y - 0.12) / (0.68 - 0.12), 0.0, 1.0)
            z_roof = lerp(roof_peak, 0.895, tf ** 1.32)
        elif y >= -0.42:
            # Flat muscular fastback coupe roof crown
            z_roof = roof_peak - 0.015 * smoothstep(0.12, -0.42, y)
        else:
            # Continuous sweeping fastback slope all the way down to rear decklid (-0.42 -> -1.98)!
            tr = clamp((-0.42 - y) / (-0.42 - (-1.98)), 0.0, 1.0)
            z_roof = lerp(roof_peak - 0.015, 0.848, tr ** 1.06)

        if v <= 0.62:
            tv = v / 0.62
            x = lerp(base_hw, roof_hw, tv ** 1.08)
            z = lerp(z_belt, z_roof - 0.022, tv ** 0.96)
        else:
            tv = (v - 0.62) / 0.38
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_roof - 0.022, z_roof, math.sin(tv * math.pi * 0.5))
        return Vector((x, y, z))

    # Laminated smoked glass (windshield + side windows + recessed fastback rear glass)
    bm_gl = bmesh.new()
    nu, nv = 14, 8
    g_grid = []
    for iu in range(nu + 1):
        u = iu / nu
        row = []
        for iv in range(nv + 1):
            v = iv / nv
            p = fastback_surf(u, v)
            # Tuck glass slightly inside roof/sail panels so painted metal frames sit cleanly over glass!
            p.x *= 0.985
            p.z -= 0.008
            row.append(bm_gl.verts.new(p))
        g_grid.append(row)
    for iu in range(nu):
        for iv in range(nv):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=1, uv_scale=0.5)

    # Painted Fastback Roof + Solid Windshield Header + Muscular Sweeping C-Pillar Sail Panels + A-Pillars
    bm_roof = bmesh.new()
    cr_r = bm_roof.edges.layers.float.new("crease_edge")
    # Roof top panel extending cleanly to meet front windshield top header (u in [0.55..0.81])
    ru = [lerp(0.55, 0.81, i / 6.0) for i in range(7)]
    rv = [lerp(0.58, 1.00, j / 5.0) for j in range(6)]
    r_grid = [[bm_roof.verts.new(fastback_surf(u, v) + Vector((0.0, 0.0, 0.008))) for v in rv] for u in ru]
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))

    # Wide muscular fastback C-pillar sail panels sweeping from roof down to rear quarter fenders!
    su = [lerp(0.02, 0.58, i / 8.0) for i in range(9)]
    sv = [0.00, 0.25, 0.52, 0.68]
    s_grid = []
    for u in su:
        row = []
        for j, v in enumerate(sv):
            p = fastback_surf(u, v)
            t_back = smoothstep(0.58, 0.02, u)
            if j == 0:
                p.x += 0.055 * t_back
                p.z -= 0.005
            elif j == 3:
                p.x -= 0.035 * (1.0 - t_back)
                p.z += 0.012
            else:
                p.x += 0.025 * t_back
                p.z += 0.010
            row.append(bm_roof.verts.new(p))
        s_grid.append(row)
    for i in range(len(s_grid) - 1):
        for j in range(len(s_grid[0]) - 1):
            bm_roof.faces.new((s_grid[i][j], s_grid[i + 1][j], s_grid[i + 1][j + 1], s_grid[i][j + 1]))

    # Solidify roof & C-pillars first, then add clean A-pillars + top windshield header bar!
    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.022)
    a_pts = [fastback_surf(lerp(0.98, 0.80, k / 6.0), lerp(0.02, 0.60, k / 6.0)) + Vector((0.010, 0.0, 0.006)) for k in range(7)]
    add_swept_tube(bm_roof, a_pts, radius_x=0.026, radius_z=0.022, segs=8)
    hdr_pts = [fastback_surf(0.805, lerp(0.58, 1.0, k / 4.0)) + Vector((0.0, 0.0, 0.006)) for k in range(5)]
    add_swept_tube(bm_roof, hdr_pts, radius_x=0.020, radius_z=0.022, segs=8)

    for e in bm_roof.edges:
        if e.calc_face_angle(0.0) > math.radians(52):
            e[cr_r] = 0.72
    finish_object("body_fastback_roof", bm_roof, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.38)

    # --- 3. SIGNATURE HERO FEATURE: Massive Gleaming Chrome V8 Supercharger Blower + Red Butterflies! ---
    bm_bl_ch = bmesh.new()
    # Lower cast ribbed intake manifold & blower base protruding cleanly from hood cutout (y in [0.76, 1.54])
    hood_z_bl = center_z(1.18)  # ~0.91m
    add_box(bm_bl_ch, (0.0, 1.16, hood_z_bl + 0.035), (0.36, 0.62, 0.11), bevel=0.014)
    # Main 8-71 Roots supercharger ribbed case
    add_box(bm_bl_ch, (0.0, 1.15, hood_z_bl + 0.125), (0.31, 0.50, 0.14), bevel=0.016)
    # 5 horizontal gleaming cooling fins along each side of the blower case!
    for fi in range(5):
        fz = hood_z_bl + 0.075 + fi * 0.025
        add_box(bm_bl_ch, (0.0, 1.15, fz), (0.345, 0.48, 0.009), bevel=0.002)
    # Front blower snout drive housing + twin wide ribbed belt pulleys + front tensioner
    add_cylinder_y(bm_bl_ch, (0.0, 1.49, hood_z_bl + 0.125), 0.048, 0.040, 0.22, segs=18)
    add_cylinder_y(bm_bl_ch, (0.0, 1.59, hood_z_bl + 0.125), 0.078, 0.078, 0.056, segs=22)
    add_cylinder_y(bm_bl_ch, (0.0, 1.60, hood_z_bl + 0.01), 0.068, 0.068, 0.056, segs=20)
    # Top intake plenum adapter plate
    add_box(bm_bl_ch, (0.0, 1.12, hood_z_bl + 0.215), (0.33, 0.44, 0.042), bevel=0.008)

    # MASSIVE Gleaming Chrome Triple-Butterfly Shotgun / Bug-Catcher Intake Scoop!
    scoop_z = hood_z_bl + 0.295
    # Tapered rear scoop body
    scoop_stations = [
        (0.84, 0.165, 0.068),
        (1.06, 0.205, 0.078),
        (1.30, 0.225, 0.082),
        (1.50, 0.232, 0.080),
    ]
    sc_rings = []
    for (sy, shw, shh) in scoop_stations:
        ring = [
            bm_bl_ch.verts.new(Vector((-shw * 0.90, sy, scoop_z - shh))),
            bm_bl_ch.verts.new(Vector((+shw * 0.90, sy, scoop_z - shh))),
            bm_bl_ch.verts.new(Vector((+shw, sy, scoop_z - shh * 0.35))),
            bm_bl_ch.verts.new(Vector((+shw * 0.96, sy, scoop_z + shh * 0.75))),
            bm_bl_ch.verts.new(Vector((+shw * 0.65, sy, scoop_z + shh))),
            bm_bl_ch.verts.new(Vector((-shw * 0.65, sy, scoop_z + shh))),
            bm_bl_ch.verts.new(Vector((-shw * 0.96, sy, scoop_z + shh * 0.75))),
            bm_bl_ch.verts.new(Vector((-shw, sy, scoop_z - shh * 0.35))),
        ]
        sc_rings.append(ring)
    for i in range(len(sc_rings) - 1):
        r0, r1 = sc_rings[i], sc_rings[i + 1]
        for s in range(8):
            sn = (s + 1) % 8
            bm_bl_ch.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm_bl_ch.faces.new(list(reversed(sc_rings[0])))
    bm_bl_ch.faces.new(sc_rings[-1])

    # Three protruding gleaming chrome round intake barrels at the front mouth of the scoop!
    for bx in (-0.135, 0.0, +0.135):
        add_ring_tube_y(bm_bl_ch, bx, 1.46, 1.545, scoop_z, r_out=0.062, r_in=0.050, segs=20)
    # Chrome throttle linkage rod across all three barrels
    add_box(bm_bl_ch, (0.0, 1.50, scoop_z), (0.48, 0.010, 0.010))
    finish_object("supercharger_blower_chrome", bm_bl_ch, mats["chromeTrim"], chassis, mirror_x=False, subsurf=0)

    # Three signature BRIGHT CRIMSON butterfly throttle valves inside the chrome blower scoop!
    bm_bfly = bmesh.new()
    for bx in (-0.135, 0.0, +0.135):
        ret_b = bmesh.ops.create_cone(
            bm_bfly, cap_ends=True, cap_tris=False, segments=18, radius1=0.047, radius2=0.047, depth=0.008
        )
        bmesh.ops.transform(
            bm_bfly,
            matrix=(
                Matrix.Translation((bx, 1.515, scoop_z))
                @ Matrix.Rotation(math.radians(72.0), 4, "X")  # Slightly cracked open menacingly!
            ),
            verts=ret_b["verts"],
        )
    finish_object("blower_butterflies_red", bm_bfly, mats["interiorTrim"], chassis, mirror_x=False, subsurf=0)

    # --- 4. Dark Recessed Front Grille, Hood Cutout Collar, Rear Window Louvers, Chin Spoiler & Liners ---
    bm_dk = bmesh.new()
    # Flat underbody pan
    add_box(bm_dk, (0.40, -0.02, floor_z + 0.015), (0.80, 4.10, 0.032))
    # Dark matte hood cutout surround collar + blower drive belt!
    add_box(bm_dk, (0.21, 1.18, hood_z_bl - 0.005), (0.42, 0.84, 0.035), bevel=0.006)
    add_box(bm_dk, (0.042, 1.59, hood_z_bl + 0.068), (0.084, 0.062, 0.145))  # Wide toothed belt!
    # Deep recessed front radiator grille backing + horizontal slat bars (watertight full width!)
    add_box(bm_dk, (0.45, 2.28, 0.61), (0.90, 0.14, 0.34))
    for gi in range(4):
        add_box(bm_dk, (0.42, 2.345, 0.54 + gi * 0.052), (0.82, 0.028, 0.014))
    # Aggressive matte black front chin spoiler tucked under chrome bumper
    add_box(bm_dk, (0.43, 2.24, 0.23), (0.86, 0.14, 0.08), (0.15, 0.0, 0.0), bevel=0.006)
    # Recessed dark rear tail panel backing (watertight full width & height behind chrome bezel!)
    add_box(bm_dk, (0.44, -2.28, 0.62), (0.88, 0.12, 0.32))

    # Iconic 1969 Fastback Rear Window Louvers (6 crisp angled slats spanning the fastback slope!)
    for li in range(6):
        u_l = lerp(0.10, 0.50, li / 5.0)
        p_c = fastback_surf(u_l, 1.0)
        p_e = fastback_surf(u_l, 0.66)
        slat_w = max(0.32, p_e.x * 0.94)
        add_box(bm_dk, (slat_w * 0.5, p_c.y, p_c.z + 0.018), (slat_w, 0.115, 0.012), (0.38, 0.0, 0.0), bevel=0.002)
    # Vertical louver side rail spine
    rail_pts = [fastback_surf(lerp(0.08, 0.52, k / 5.0), 0.70) + Vector((0.0, 0.0, 0.014)) for k in range(6)]
    add_swept_tube(bm_dk, rail_pts, radius_x=0.014, radius_z=0.014, segs=6)

    # Wheel-well liners (100% opaque, clamped safely below fender crests!)
    add_wheel_well_liners(bm_dk, dims, w, shoulder_z, x_outer_f=0.915, x_outer_r=0.935)
    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Gleaming Chrome Trim: Front/Rear Bumpers, Grille Surround, Window Drip Rails, Side-Exit Dual Exhausts! ---
    bm_ch = bmesh.new()
    # Heavy sculpted full-width chrome FRONT BUMPER tucked cleanly around nose corners (~4.78m total L)!
    fb_pts = [
        Vector((0.0, 2.385, 0.375)),
        Vector((0.46, 2.378, 0.375)),
        Vector((0.85, 2.338, 0.378)),
        Vector((0.922, 2.22, 0.382)),
        Vector((0.926, 2.08, 0.385)),
    ]
    add_swept_tube(bm_ch, fb_pts, radius_x=0.052, radius_z=0.064, segs=10)
    # Front bumper vertical overrider bumperette
    add_box(bm_ch, (0.38, 2.402, 0.402), (0.054, 0.050, 0.135), bevel=0.011)

    # Heavy sculpted full-width chrome REAR BUMPER wrapping cleanly around rear corners!
    rb_pts = [
        Vector((0.0, -2.368, 0.415)),
        Vector((0.46, -2.362, 0.415)),
        Vector((0.86, -2.320, 0.418)),
        Vector((0.930, -2.18, 0.422)),
        Vector((0.934, -2.02, 0.425)),
    ]
    add_swept_tube(bm_ch, rb_pts, radius_x=0.050, radius_z=0.062, segs=10)
    add_box(bm_ch, (0.38, -2.382, 0.438), (0.052, 0.048, 0.128), bevel=0.010)

    # Crisp chrome front grille surround bezel & quad round headlight rings!
    add_box(bm_ch, (0.43, 2.368, 0.745), (0.86, 0.022, 0.020), bevel=0.004)
    add_box(bm_ch, (0.43, 2.365, 0.500), (0.86, 0.022, 0.020), bevel=0.004)
    add_box(bm_ch, (0.855, 2.350, 0.622), (0.024, 0.032, 0.255), bevel=0.004)
    for hx in (0.585, 0.755):
        add_ring_tube_y(bm_ch, hx, 2.315, 2.370, 0.625, r_out=0.082, r_in=0.068, segs=20)

    # Chrome rear tail panel perimeter bezel & central circular Monza-style fuel cap
    add_box(bm_ch, (0.42, -2.345, 0.748), (0.84, 0.022, 0.018), bevel=0.003)
    add_box(bm_ch, (0.42, -2.345, 0.515), (0.84, 0.022, 0.018), bevel=0.003)
    add_cylinder_y(bm_ch, (0.0, -2.345, 0.635), 0.062, 0.058, 0.026, segs=18)

    # Iconic SIDE-EXIT DUAL CHROME EXHAUST PIPES emerging just ahead of each rear wheel under the rocker!
    for dy_ex in (-0.82, -0.71):
        # Angled gleaming tubular side-exit pipe
        ex_pts = [
            Vector((0.72, dy_ex + 0.04, floor_z + 0.028)),
            Vector((0.89, dy_ex + 0.01, floor_z + 0.025)),
            Vector((0.975, dy_ex - 0.02, floor_z + 0.024)),
        ]
        add_swept_tube(bm_ch, ex_pts, radius_x=0.034, radius_z=0.034, segs=14, closed_caps=True)

    # Clean chrome side-window upper drip rail & beltline trim (traces exact roof edge -> A-pillar, zero stray loop!)
    roof_rail = [fastback_surf(lerp(0.56, 0.80, k / 5.0), 0.59) + Vector((0.016, 0.0, 0.004)) for k in range(6)]
    add_swept_tube(bm_ch, roof_rail, radius_x=0.009, radius_z=0.009, segs=6)
    a_chrome = [fastback_surf(lerp(0.80, 0.97, k / 5.0), lerp(0.59, 0.03, k / 5.0)) + Vector((0.018, 0.0, 0.006)) for k in range(6)]
    add_swept_tube(bm_ch, a_chrome, radius_x=0.009, radius_z=0.009, segs=6)
    belt_pts = [fastback_surf(lerp(0.54, 0.94, k / 6.0), 0.01) + Vector((0.012, 0.0, 0.004)) for k in range(7)]
    add_swept_tube(bm_ch, belt_pts, radius_x=0.009, radius_z=0.009, segs=6)
    # Chrome door handle & hood pins
    add_box(bm_ch, (0.915, -0.26, 0.845), (0.024, 0.115, 0.022), bevel=0.004)
    add_cylinder_y(bm_ch, (0.58, 2.15, center_z(2.15) + 0.008), 0.022, 0.022, 0.010, segs=12)
    # Classic gleaming chrome torpedo side mirror!
    ret_m = bmesh.ops.create_icosphere(bm_ch, subdivisions=2, radius=1.0)
    bmesh.ops.transform(
        bm_ch,
        matrix=Matrix.Translation((0.945, 0.56, 0.955)) @ Matrix.Diagonal((0.056, 0.072, 0.040, 1.0)),
        verts=ret_m["verts"],
    )
    add_swept_tube(bm_ch, [Vector((0.86, 0.58, 0.895)), Vector((0.93, 0.56, 0.938))], 0.012, 0.016, 6)
    finish_object("chrome_trim_hero", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Recessed Quad Round Headlights & Iconic Triple Vertical Muscle Taillight Bars ---
    bm_hl = bmesh.new()
    for hx in (0.585, 0.755):
        add_cylinder_y(bm_hl, (hx, 2.340, 0.625), 0.068, 0.068, 0.026, segs=20)
    finish_object("headlight_quad_round", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    # 3 distinct crisp vertical glowing crimson muscle taillight bars per side!
    for tx in (0.43, 0.57, 0.71):
        add_box(bm_tl, (tx, -2.338, 0.632), (0.088, 0.032, 0.168), bevel=0.006)
    finish_object("taillight_triple_bars", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Front grille emblem & fender badge
    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.358, 0.635), (0.11, 0.022, 0.056), bevel=0.004)
    add_box(bm_bg, (0.928, 0.92, 0.765), (0.014, 0.12, 0.032), bevel=0.003)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # --- 7. Full Muscle Interior & Steering Wheel ---
    build_interior_and_steer(
        chassis,
        mats,
        cabin_hw=0.68,
        dash_y=0.44,
        dash_z=0.81,
        seat_y=-0.22,
        seat_z=0.44,
        steer_loc=(-0.36, 0.24, 0.855),
        steer_tilt_deg=-20.0,
        vintage_wood_chrome=False,
    )


# ===========================================================================
# ARCHETYPE 2: MONZA-62 BERLINETTA (1962 Voluptuous Sculpted Vintage GT)
# ===========================================================================
def build_monza_62_gt(
    chassis: bpy.types.Object, mats: dict[str, bpy.types.Material], bp: dict[str, Any]
) -> None:
    dims = bp["dimensions"]
    w = bp["wheels"]
    subdiv = int(bp["styling"]["subdivBody"])
    floor_z = dims["floorZ"]
    f_axle = dims["frontAxleY"]      # +1.18
    r_axle = dims["rearAxleY"]       # -1.28
    f_arch_r = w["frontTireRadiusM"] + w["archClearanceM"]
    r_arch_r = w["rearTireRadiusM"] + w["archClearanceM"]

    # Ultra-smooth C^2 continuous vintage Italian Berlinetta curves (zero abrupt kinks!)
    def body_hw(y: float) -> float:
        # Elegant tapered Italian nose, silky rounded pontoon fenders, subtle door waist, curvaceous rear haunch
        nose_taper = 1.0 - 0.30 * (smoothstep(1.38, 2.18, y) ** 1.75)
        tail_taper = 1.0 - 0.19 * (smoothstep(-1.42, -2.16, y) ** 1.45)
        front_pontoon = 0.055 * gauss(y, f_axle + 0.04, 0.56)
        rear_haunch = 0.072 * gauss(y, r_axle + 0.06, 0.62)
        door_tuck = -0.028 * gauss(y, -0.04, 0.50)
        return clamp((0.785 + front_pontoon + rear_haunch + door_tuck) * nose_taper * tail_taper, 0.52, 0.842)

    def shoulder_z(y: float) -> float:
        # Sweeping low nose rising gracefully into voluptuous front pontoon fenders -> sensual waist -> rounded rear haunch!
        nose_rise = lerp(0.41, 0.78, smoothstep(2.18, 1.05, y) ** 0.78)
        front_crest = 0.072 * gauss(y, f_axle + 0.06, 0.50)
        door_dip = -0.026 * gauss(y, -0.06, 0.46)
        rear_crest = 0.095 * gauss(y, r_axle + 0.12, 0.58)
        kamm_drop = -0.045 * smoothstep(-1.62, -2.16, y)
        return nose_rise + front_crest + door_dip + rear_crest + kamm_drop

    def center_z(y: float) -> float:
        if y >= 0.34:
            # Long sweeping vintage hood with gentle teardrop center power-bulge blister
            t = smoothstep(2.18, 0.34, y)
            bulge = 0.034 * gauss(y, 1.02, 0.44)
            return lerp(0.39, 0.815, t ** 0.76) + bulge
        elif y >= -1.25:
            return shoulder_z(y) - 0.02
        else:
            # Rounded Kamm-tail rear deck with subtle integrated 250 GTO lip kick!
            t = smoothstep(-1.25, -2.16, y)
            lip = 0.024 * gauss(y, -2.10, 0.14)
            return lerp(0.84, 0.765, t ** 1.15) + lip

    def pontoon_surface_z(x: float, y: float) -> float:
        hw = body_hw(y)
        sh = shoulder_z(y)
        cz = center_z(y)
        xf = clamp(abs(x) / max(0.30, hw), 0.0, 1.0)
        if xf <= 0.75:
            t = xf / 0.75
            # Gentle concave valley between center hood bulge & voluptuous pontoon fenders
            valley = -0.012 * math.sin(t * math.pi)
            return lerp(cz, sh + 0.018, smoothstep(0.0, 1.0, t ** 1.25)) + valley
        t = (xf - 0.75) / 0.25
        return lerp(sh + 0.018, sh - 0.036, t ** 1.35)

    # --- 1. Silky Rounded Pontoon-Fender Body Shell (Low Crease Weights for Liquid Reflections!) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")
    # Smooth, densely spaced stations so Catmull-Clark SubD produces ZERO lumpy waves!
    y_stations = [
        -2.16, -2.08, -1.94, -1.78,
        # Rear wheel arch (-1.28 +/- 0.382 -> [-1.662, -0.898])
        -1.65, -1.56, -1.43, -1.28, -1.13, -1.00, -0.90,
        # Sensual curved door waist & side gill area
        -0.72, -0.48, -0.22, +0.06, +0.34, +0.58,
        # Front wheel arch (+1.18 +/- 0.376 -> [+0.804, +1.556])
        +0.80, +0.90, +1.03, +1.18, +1.33, +1.46, +1.56,
        # Long sweeping tapered vintage nose
        +1.72, +1.88, +2.02, +2.12, +2.18,
    ]
    grid = []
    for y in y_stations:
        hw = body_hw(y)
        sh = shoulder_z(y)
        cz = center_z(y)
        fa_z, in_f = arch_height_at(y, f_axle, w["frontTireRadiusM"], f_arch_r, floor_z)
        ra_z, in_r = arch_height_at(y, r_axle, w["rearTireRadiusM"], r_arch_r, floor_z)

        if in_f > 0.5:
            sill_z = max(floor_z + 0.02, fa_z)
            flare = 0.014
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.02, ra_z)
            flare = 0.016
        else:
            # Vintage rounded underbody tuck at front nose & solid lower rear valance down to 0.25m!
            rear_tuck = 0.075 * smoothstep(-1.72, -2.16, y)
            front_tuck = 0.065 * smoothstep(1.72, 2.18, y)
            sill_z = floor_z + 0.024 + rear_tuck + front_tuck
            flare = 0.0

        z_span = max(0.08, sh - sill_z)
        x_out = hw + flare
        # Silky rounded convex vintage cross-section (barrel-chested tumblehome, NO sharp angular side creases!)
        p0 = (max(0.0, x_out - 0.085), y, sill_z + 0.008)
        p1 = (max(0.0, x_out - 0.022), y, sill_z)
        p2 = (max(0.0, x_out + 0.006), y, sill_z + z_span * 0.28)
        p3 = (max(0.0, x_out + 0.018), y, sill_z + z_span * 0.56)  # Voluptuous rounded barrel flank!
        p4 = (max(0.0, hw + 0.004), y, sill_z + z_span * 0.82)
        p5 = (max(0.0, hw * 0.89), y, sh - 0.006)
        # Crown of rounded pontoon fender!
        pontoon_bump = 0.018 * (gauss(y, f_axle + 0.08, 0.52) + gauss(y, r_axle + 0.10, 0.55))
        p6 = (max(0.0, hw * 0.74), y, sh + 0.016 + pontoon_bump)

        if y > 0.34:
            p7 = (max(0.0, hw * 0.48), y, lerp(sh + 0.008, cz, 0.62))
            p8 = (max(0.0, hw * 0.24), y, cz + 0.006)
            p9 = (0.0, y, cz + 0.010)
        elif y > -1.35:
            p7 = (max(0.0, hw * 0.65), y, sh - 0.015)
            p8 = (max(0.0, hw * 0.52), y, sh - 0.075)
            p9 = (0.0, y, 0.22)
        else:
            p7 = (max(0.0, hw * 0.48), y, lerp(sh + 0.006, cz, 0.66))
            p8 = (max(0.0, hw * 0.24), y, cz + 0.004)
            p9 = (0.0, y, cz + 0.008)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        # Elliptical rounded vintage planform curvature at nose & Kamm-tail!
        t_nose = smoothstep(1.66, 2.18, y)
        t_tail = smoothstep(-1.72, -2.16, y)
        if t_nose > 0.01:
            pts = [(x, y - 0.18 * t_nose * ((x / max(0.32, hw)) ** 2.0), z) for (x, _, z) in pts]
        elif t_tail > 0.01:
            pts = [(x, y + 0.08 * t_tail * ((x / max(0.35, hw)) ** 1.9), z) for (x, _, z) in pts]

        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Smoothly rounded nose wrap closing solidly around oval chrome front grille
    last_r = grid[-1]
    nose_in = []
    for c in range(n_cols):
        p = last_r[c].co
        nx = p.x * 0.86 if c < n_cols - 1 else 0.0
        dy = 0.032 if c >= 4 else -0.016
        dz = -0.020 if c >= 5 else 0.010
        nose_in.append(bm_body.verts.new(Vector((nx, p.y + dy, max(floor_z + 0.04, p.z + dz)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((last_r[c], nose_in[c], nose_in[c + 1], last_r[c + 1]))
    # Close lower front nose chin apron so grille is recessed inside a watertight red nose!
    chin_ctr = bm_body.verts.new(Vector((0.0, last_r[-1].co.y - 0.04, 0.22)))
    for c in range(0, 5):
        bm_body.faces.new((nose_in[c], chin_ctr, nose_in[c + 1]))

    # Clean Kamm-tail rear cutoff face + WATERTIGHT lower rear apron down to z = 0.23m!
    first_r = grid[0]
    tail_in = []
    for c in range(n_cols):
        p = first_r[c].co
        tx = p.x * 0.90 if c < n_cols - 1 else 0.0
        tail_in.append(bm_body.verts.new(Vector((tx, p.y - 0.014, lerp(p.z, 0.50, 0.14)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((tail_in[c], first_r[c], first_r[c + 1], tail_in[c + 1]))
    # Solid watertight rear transom & lower rear valance closing all the way down to z = 0.23m!
    tail_ctr = bm_body.verts.new(Vector((0.0, first_r[-1].co.y - 0.012, 0.50)))
    tail_bot_ctr = bm_body.verts.new(Vector((0.0, first_r[0].co.y - 0.012, 0.23)))
    bm_body.faces.new((tail_in[0], tail_bot_ctr, tail_ctr))
    for c in range(n_cols - 1):
        bm_body.faces.new((tail_in[c + 1], tail_in[c], tail_ctr))
    # Close underside strip between floor_z rear valance and lower apron
    bm_body.faces.new((first_r[0], tail_in[0], tail_bot_ctr, bm_body.verts.new(Vector((0.0, first_r[0].co.y + 0.22, 0.21)))))

    # ONLY crisp crease on wheel-arch lip & Kamm-tail lip — keep fenders 100% liquid-smooth!
    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        e_arch = bm_body.edges.get((grid[r][1], grid[r + 1][1]))
        if e_arch is not None:
            e_arch[crease] = 0.58
    for c in range(n_cols - 1):
        e_kamm = bm_body.edges.get((first_r[c], first_r[c + 1]))
        if e_kamm is not None:
            e_kamm[crease] = 0.68

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.35)

    # --- 2. Sculpted Teardrop Berlinetta Greenhouse (Ultra-Curvy Roof, Slender Pillars & Chrome Surrounds!) ---
    roof_peak = dims["heightM"]  # 1.24m

    def teardrop_surf(u: float, v: float) -> Vector:
        # u in [0..1]: rear deck (-1.62) -> front cowl (+0.48)
        y = lerp(-1.62, 0.48, u)
        base_hw = 0.665 * (1.0 - 0.14 * smoothstep(0.05, 0.48, y) ** 1.35) * (
            1.0 - 0.36 * smoothstep(-0.55, -1.62, y) ** 1.35
        )
        roof_hw = base_hw * 0.66
        z_belt = shoulder_z(y) - 0.012
        if y >= -0.18:
            tf = clamp((y - (-0.18)) / (0.48 - (-0.18)), 0.0, 1.0)
            z_roof = lerp(roof_peak, 0.805, tf ** 1.55)
        else:
            tr = clamp((-0.18 - y) / (-0.18 - (-1.62)), 0.0, 1.0)
            z_roof = lerp(roof_peak, 0.822, tr ** 1.28)

        if v <= 0.60:
            tv = v / 0.60
            x = lerp(base_hw, roof_hw, tv ** 1.15)
            z = lerp(z_belt, z_roof - 0.036, math.sin(tv * math.pi * 0.5) ** 0.95)
        else:
            tv = (v - 0.60) / 0.40
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_roof - 0.036, z_roof, math.sin(tv * math.pi * 0.5))

        # Wrap-around curved vintage windshield & rear glass curvature!
        y_wrap = y + (0.12 * (1.0 - (x / max(0.22, base_hw)) ** 2)) * (
            smoothstep(-0.02, 0.48, y) - 0.50 * smoothstep(-0.70, -1.62, y)
        )
        return Vector((x, y_wrap, z))

    bm_gl = bmesh.new()
    nu, nv = 14, 8
    g_grid = []
    for iu in range(nu + 1):
        u = iu / nu
        row = []
        for iv in range(nv + 1):
            v = iv / nv
            p = teardrop_surf(u, v)
            p.x *= 0.985
            p.z -= 0.008
            row.append(bm_gl.verts.new(p))
        g_grid.append(row)
    for iu in range(nu):
        for iv in range(nv):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=1, uv_scale=0.5)

    # Silky curved Berlinetta painted roof + flowing rounded C-pillars + seamless windshield header!
    bm_roof = bmesh.new()
    ru = [lerp(0.32, 0.72, i / 8.0) for i in range(9)]
    rv = [lerp(0.56, 1.00, j / 5.0) for j in range(6)]
    r_grid = [[bm_roof.verts.new(teardrop_surf(u, v) + Vector((0.0, 0.0, 0.008))) for v in rv] for u in ru]
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))

    # Smooth curved C-pillar haunch sail sweeping gracefully into rear fenders
    cu = [lerp(0.02, 0.36, i / 6.0) for i in range(7)]
    cv = [0.00, 0.28, 0.58]
    c_grid = []
    for u in cu:
        row = []
        t_back = smoothstep(0.36, 0.02, u)
        for j, v in enumerate(cv):
            p = teardrop_surf(u, v)
            p.x += (0.045 if j == 0 else 0.020) * t_back
            p.z += 0.008
            row.append(bm_roof.verts.new(p))
        c_grid.append(row)
    for i in range(len(c_grid) - 1):
        for j in range(len(c_grid[0]) - 1):
            bm_roof.faces.new((c_grid[i][j], c_grid[i + 1][j], c_grid[i + 1][j + 1], c_grid[i][j + 1]))

    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.018)
    # Slender painted A-pillars + curved top windshield header bar
    a_pts = [teardrop_surf(lerp(0.98, 0.71, k / 6.0), lerp(0.02, 0.57, k / 6.0)) + Vector((0.008, 0.0, 0.006)) for k in range(7)]
    add_swept_tube(bm_roof, a_pts, radius_x=0.020, radius_z=0.018, segs=8)
    hdr_pts = [teardrop_surf(0.715, lerp(0.56, 1.0, k / 4.0)) + Vector((0.0, 0.0, 0.006)) for k in range(5)]
    add_swept_tube(bm_roof, hdr_pts, radius_x=0.016, radius_z=0.016, segs=8)
    finish_object("body_berlinetta_roof", bm_roof, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.38)

    # --- 3. Dark Recessed Oval Grille Mesh, Flush Triple Nose Cooling Slots, Side Gill Vents & Wheel Liners ---
    bm_dk = bmesh.new()
    add_box(bm_dk, (0.34, -0.02, floor_z + 0.015), (0.68, 3.72, 0.030))
    # Watertight recessed dark oval radiator backing tucked snugly inside the closed red nose!
    ov_segs = 18
    ov_ring = []
    ov_ctr = bm_dk.verts.new(Vector((0.0, 2.09, 0.345)))
    for s in range(ov_segs):
        a = (math.pi * s) / (ov_segs - 1) - math.pi * 0.5
        ov_ring.append(bm_dk.verts.new(Vector((max(0.0, math.cos(a) * 0.365), 2.115 - 0.055 * (math.cos(a) ** 2), 0.345 + math.sin(a) * 0.118))))
    for s in range(ov_segs - 1):
        bm_dk.faces.new((ov_ctr, ov_ring[s], ov_ring[s + 1]))

    # Iconic 250 GTO FLUSH TRIPLE D-SHAPED NOSE COOLING SLOTS (tucked sleekly flush with hood contour!)
    for (sx, sy, sw) in [(0.0, 1.96, 0.105), (0.23, 1.92, 0.095)]:
        sz = pontoon_surface_z(sx, sy) - 0.002
        add_box(bm_dk, (sx, sy, sz), (sw, 0.058, 0.012), (-0.34, 0.0, 0.0), bevel=0.003)

    # Iconic 3 vertical recessed fender gill vents behind front wheel arch!
    for gi in range(3):
        gy = 0.62 - gi * 0.072
        gx = body_hw(gy) - 0.002
        add_box(bm_dk, (gx, gy, 0.54), (0.025, 0.032, 0.185), (0.0, 0.0, -0.10), bevel=0.004)

    # Flush FAIRED-IN 250 GTO / 300SL TEARDROP HEADLIGHT BUCKETS seated cleanly INSIDE the front pontoon slope!
    hl_x, hl_y = 0.515, 1.885
    hl_z = pontoon_surface_z(hl_x, hl_y) - 0.042
    ret_hb = bmesh.ops.create_icosphere(bm_dk, subdivisions=2, radius=1.0)
    bmesh.ops.transform(
        bm_dk,
        matrix=(
            Matrix.Translation((hl_x, hl_y - 0.018, hl_z))
            @ Matrix.Rotation(math.radians(-38.0), 4, "X")
            @ Matrix.Diagonal((0.078, 0.052, 0.068, 1.0))
        ),
        verts=ret_hb["verts"],
    )

    add_wheel_well_liners(bm_dk, dims, w, shoulder_z, x_outer_f=0.805, x_outer_r=0.810)
    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 4. Gleaming Vintage Chrome Trim: Oval Grille Bezel, Split Bumperettes, Window Frames, Quad Exhausts! ---
    bm_ch = bmesh.new()
    # Sculptural tubular CHROME OVAL FRONT GRILLE BEZEL nestled tightly into the tapered red nose!
    oval_pts = []
    for s in range(17):
        a = -math.pi * 0.5 + (math.pi * s) / 16.0
        ox = max(0.0, math.cos(a) * 0.370)
        oy = 2.138 - 0.068 * (math.cos(a) ** 2)
        oz = 0.345 + math.sin(a) * 0.120
        oval_pts.append(Vector((ox, oy, oz)))
    add_swept_tube(bm_ch, oval_pts, radius_x=0.016, radius_z=0.016, segs=10)
    # Horizontal chrome grille slats inside the oval mouth
    for gz in (0.298, 0.345, 0.392):
        gw = 0.34 * math.sqrt(max(0.05, 1.0 - ((gz - 0.345) / 0.120) ** 2))
        add_swept_tube(
            bm_ch,
            [Vector((0.0, 2.126, gz)), Vector((gw * 0.55, 2.110, gz)), Vector((gw, 2.085, gz))],
            radius_x=0.0055,
            radius_z=0.0055,
            segs=6,
        )

    # Delicate Twin CHROME FRONT SPLIT BUMPERETTES tucked snugly beside the oval grille!
    f_bmp = [
        Vector((0.41, 2.112, 0.335)),
        Vector((0.61, 2.045, 0.338)),
        Vector((0.74, 1.930, 0.342)),
        Vector((0.775, 1.80, 0.345)),
    ]
    add_swept_tube(bm_ch, f_bmp, radius_x=0.025, radius_z=0.032, segs=10)
    add_box(bm_ch, (0.435, 2.122, 0.358), (0.038, 0.042, 0.105), bevel=0.009)

    # Delicate Twin CHROME REAR BUMPERETTES on the closed rounded Kamm-tail!
    r_bmp = [
        Vector((0.36, -2.180, 0.355)),
        Vector((0.62, -2.136, 0.358)),
        Vector((0.75, -2.035, 0.362)),
        Vector((0.79, -1.89, 0.366)),
    ]
    add_swept_tube(bm_ch, r_bmp, radius_x=0.024, radius_z=0.032, segs=10)
    add_box(bm_ch, (0.40, -2.188, 0.376), (0.036, 0.040, 0.098), bevel=0.009)

    # Flush conformed teardrop chrome headlight trim rim hugging the front pontoon fender slope!
    hl_ring = []
    for s in range(21):
        a = (2.0 * math.pi * s) / 20.0
        px = hl_x + math.cos(a) * 0.082
        py = hl_y + math.sin(a) * 0.108
        pz = pontoon_surface_z(px, py) + 0.003
        hl_ring.append(Vector((px, py, pz)))
    add_swept_tube(bm_ch, hl_ring, radius_x=0.0085, radius_z=0.007, segs=8, closed_caps=False)

    # Thin gleaming chrome forward lip accents on the 3 nose cooling slots + 3 side fender gills!
    for (sx, sy, sw) in [(0.0, 1.992, 0.112), (0.23, 1.952, 0.102)]:
        sz = pontoon_surface_z(sx, sy) + 0.003
        add_box(bm_ch, (sx, sy, sz), (sw, 0.012, 0.008), (-0.34, 0.0, 0.0), bevel=0.002)
    for gi in range(3):
        gy = 0.62 - gi * 0.072
        gx = body_hw(gy) + 0.008
        add_box(bm_ch, (gx, gy, 0.54), (0.010, 0.012, 0.175), bevel=0.002)

    # Delicate chrome twin round taillight bezels on Kamm-tail!
    for tx in (0.48, 0.61):
        ty = -2.172 + 0.065 * ((tx / 0.72) ** 1.9)
        add_ring_tube_y(bm_ch, tx, ty + 0.018, ty - 0.016, 0.635, r_out=0.048, r_in=0.038, segs=18)

    # Quad slender vintage chrome exhaust pipes tucked snugly under closed rear valance!
    for ex_x in (0.28, 0.365):
        add_ring_tube_y(bm_ch, ex_x, -2.02, -2.200, 0.255, r_out=0.030, r_in=0.023, segs=14)

    # Gleaming chrome window surround frames (windshield, side window arch, beltline — clean non-overlapping!)
    ws_pts = [teardrop_surf(lerp(0.72, 0.98, k / 6.0), lerp(0.56, 0.02, k / 6.0)) + Vector((0.010, 0.0, 0.005)) for k in range(7)]
    add_swept_tube(bm_ch, ws_pts, radius_x=0.008, radius_z=0.008, segs=6)
    side_top = [teardrop_surf(lerp(0.32, 0.72, k / 7.0), 0.56) + Vector((0.012, 0.0, 0.004)) for k in range(8)]
    add_swept_tube(bm_ch, side_top, radius_x=0.008, radius_z=0.008, segs=6)
    side_bot = [teardrop_surf(lerp(0.34, 0.96, k / 7.0), 0.01) + Vector((0.012, 0.0, 0.002)) for k in range(8)]
    add_swept_tube(bm_ch, side_bot, radius_x=0.008, radius_z=0.008, segs=6)
    # Vintage chrome bullet mirror on fender & delicate chrome door handle
    ret_m = bmesh.ops.create_icosphere(bm_ch, subdivisions=2, radius=1.0)
    bmesh.ops.transform(
        bm_ch,
        matrix=Matrix.Translation((0.77, 0.58, 0.865)) @ Matrix.Diagonal((0.046, 0.068, 0.038, 1.0)),
        verts=ret_m["verts"],
    )
    add_swept_tube(bm_ch, [Vector((0.74, 0.60, 0.805)), Vector((0.76, 0.59, 0.848))], 0.010, 0.014, 6)
    add_box(bm_ch, (0.785, -0.34, 0.755), (0.020, 0.095, 0.016), bevel=0.004)
    finish_object("chrome_trim_hero", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Flush Faired Round Vintage Headlights & Delicate Twin Round Crimson Taillights ---
    bm_hl = bmesh.new()
    ret_h = bmesh.ops.create_icosphere(bm_hl, subdivisions=2, radius=1.0)
    bmesh.ops.transform(
        bm_hl,
        matrix=(
            Matrix.Translation((hl_x, hl_y + 0.010, hl_z + 0.010))
            @ Matrix.Rotation(math.radians(-38.0), 4, "X")
            @ Matrix.Diagonal((0.062, 0.036, 0.062, 1.0))
        ),
        verts=ret_h["verts"],
    )
    finish_object("headlight_faired_pods", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    for tx in (0.48, 0.61):
        ty = -2.176 + 0.065 * ((tx / 0.72) ** 1.9)
        add_cylinder_y(bm_tl, (tx, ty, 0.635), 0.038, 0.038, 0.022, segs=18)
    finish_object("taillight_twin_round", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Classic yellow crest badge on nose & fenders
    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.09, pontoon_surface_z(0.0, 2.09) + 0.008), (0.056, 0.072, 0.010), (-0.34, 0.0, 0.0), bevel=0.003)
    add_box(bm_bg, (0.795, 0.80, 0.715), (0.012, 0.056, 0.064), (0.0, 0.10, 0.0), bevel=0.003)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # --- 6. Vintage Interior & Thin-Rim Wood-and-Chrome Steering Wheel ---
    build_interior_and_steer(
        chassis,
        mats,
        cabin_hw=0.58,
        dash_y=0.22,
        dash_z=0.75,
        seat_y=-0.38,
        seat_z=0.39,
        steer_loc=(-0.31, 0.02, 0.80),
        steer_tilt_deg=-16.0,
        vintage_wood_chrome=True,
    )


# ===========================================================================
# ARCHETYPE 3: SYNTH-84 COUNTACH WEDGE (1984 Razor-Sharp Origami Supercar)
# ===========================================================================
def build_synth_84_wedge(
    chassis: bpy.types.Object, mats: dict[str, bpy.types.Material], bp: dict[str, Any]
) -> None:
    dims = bp["dimensions"]
    w = bp["wheels"]
    subdiv = int(bp["styling"]["subdivBody"])  # Level 1 + high edge creases = RAZOR origami edges!
    floor_z = dims["floorZ"]
    f_axle = dims["frontAxleY"]      # +1.22
    r_axle = dims["rearAxleY"]       # -1.28
    f_arch_r = w["frontTireRadiusM"] + w["archClearanceM"]
    r_arch_r = w["rearTireRadiusM"] + w["archClearanceM"]
    roof_peak = dims["heightM"]      # 1.09m

    # Razor-planar linear piecewise functions for authentic 1980s Bertone/Gandini origami wedge!
    def body_hw(y: float) -> float:
        # Ultra-wide 2.02m stance with sharp trapezoidal fender flares!
        if y >= 1.65:
            t = clamp((y - 1.65) / (2.15 - 1.65), 0.0, 1.0)
            return lerp(0.955, 0.875, t)
        elif y >= 0.72:
            # Front boxy flared fender zone
            return 0.960 + 0.022 * (1.0 - min(1.0, abs(y - f_axle) / 0.46))
        elif y >= -0.78:
            # Wide crisp wedge door plane flaring linearly outward toward the rear!
            t = clamp((0.72 - y) / (0.72 - (-0.78)), 0.0, 1.0)
            return lerp(0.945, 0.995, t)
        elif y >= -1.78:
            # Ultra-wide aggressive rear Countach/Testarossa haunch (1.01m half-width = 2.02m!)
            return 1.005 + 0.005 * (1.0 - min(1.0, abs(y - r_axle) / 0.48))
        else:
            t = clamp((-1.78 - y) / (-1.78 - (-2.16)), 0.0, 1.0)
            return lerp(1.005, 0.955, t)

    def shoulder_z(y: float) -> float:
        # Authentic Countach LP5000 origami ramp: 0.35m chisel nose -> 0.725m over front axle (100% clears tire!) -> 0.765m cowl -> 0.855m rear deck!
        if y >= 1.22:
            t = clamp((2.16 - y) / (2.16 - 1.22), 0.0, 1.0)
            return lerp(0.355, 0.725, t)
        elif y >= 0.74:
            t = clamp((1.22 - y) / (1.22 - 0.74), 0.0, 1.0)
            return lerp(0.725, 0.765, t)
        elif y >= -0.45:
            t = clamp((0.74 - y) / (0.74 - (-0.45)), 0.0, 1.0)
            return lerp(0.765, 0.810, t)
        else:
            t = clamp((-0.45 - y) / (-0.45 - (-2.16)), 0.0, 1.0)
            return lerp(0.810, 0.855, t)

    def center_z(y: float) -> float:
        if y >= 0.74:
            # Flat steeply raked wedge nose hood!
            t = clamp((2.16 - y) / (2.16 - 0.74), 0.0, 1.0)
            return lerp(0.345, 0.748, t)
        elif y >= -0.68:
            return shoulder_z(y) - 0.02
        else:
            # Recessed central louvered engine deck channel between raised flat rear haunches!
            return 0.785

    # --- 1. Origami Razor-Wedge Body Shell (High Edge Creases 0.92 + Crisp Flat Planes!) ---
    bm_body = bmesh.new()
    crease = bm_body.edges.layers.float.new("crease_edge")
    # Trapezoidal wheel-arch cutouts (classic Countach polygonal hexagonal/trapezoidal wheel openings!)
    y_stations = [
        -2.16, -2.04, -1.86,
        # Rear trapezoidal wheel arch (-1.28 +/- 0.38 -> [-1.66, -0.90])
        -1.66, -1.56, -1.42, -1.28, -1.14, -1.00, -0.90,
        # Long crisp straked wedge bodyside
        -0.72, -0.45, -0.10, +0.28, +0.60, +0.78,
        # Front trapezoidal wheel arch (+1.22 +/- 0.36 -> [+0.86, +1.58])
        +0.86, +0.96, +1.09, +1.22, +1.35, +1.48, +1.58,
        # Sharp low origami front nose
        +1.76, +1.96, +2.10, +2.16,
    ]
    grid = []
    for y in y_stations:
        hw = body_hw(y)
        sh = shoulder_z(y)
        cz = center_z(y)
        fa_z, in_f = arch_height_at(y, f_axle, w["frontTireRadiusM"], f_arch_r, floor_z)
        ra_z, in_r = arch_height_at(y, r_axle, w["rearTireRadiusM"], r_arch_r, floor_z)

        if in_f > 0.5:
            # Crisp polygonal Countach trapezoidal wheel arch opening strictly beneath shoulder_z!
            sill_z = max(floor_z + 0.02, min(fa_z, w["frontTireRadiusM"] + f_arch_r - 0.012, sh - 0.048))
            flare = 0.032
        elif in_r > 0.5:
            sill_z = max(floor_z + 0.02, min(ra_z, w["rearTireRadiusM"] + r_arch_r - 0.012, sh - 0.052))
            flare = 0.030
        else:
            rear_cut = 0.11 * smoothstep(-1.90, -2.16, y)
            sill_z = floor_z + 0.022 + rear_cut
            flare = 0.0

        # Crisp rectangular recessed Testarossa / Countach side air-intake pocket behind the 5 horizontal strakes!
        in_strake_zone = smoothstep(0.54, 0.34, y) * (1.0 - smoothstep(-0.78, -0.88, y))
        side_recess = -0.145 * in_strake_zone

        z_span = max(0.06, sh - sill_z)
        x_out = hw + flare

        # Crisp faceted origami cross-section (flat lower rocker, sharp beltline chamfer, flat deck!)
        p0 = (max(0.0, x_out - 0.068), y, sill_z + 0.006)
        p1 = (max(0.0, x_out - 0.004), y, sill_z)                                 # Crisp bottom rocker edge
        p2 = (max(0.0, x_out + 0.006 + side_recess * 0.90), y, sill_z + z_span * 0.22)
        p3 = (max(0.0, hw + side_recess), y, sill_z + z_span * 0.54)              # Deep recessed strake duct pocket!
        p4 = (max(0.0, hw + 0.004 + side_recess * 0.85), y, sill_z + z_span * 0.82)
        p5 = (max(0.0, hw - 0.006), y, sh - 0.002)                                # RAZOR upper origami beltline crease!
        p6 = (max(0.0, hw * 0.86), y, sh + 0.006)                                 # Flat crisp chamfer shoulder

        if y > 0.72:
            p7 = (max(0.0, hw * 0.56), y, lerp(sh + 0.004, cz, 0.55))
            p8 = (max(0.0, hw * 0.26), y, cz)
            p9 = (0.0, y, cz)
        elif y > -0.70:
            p7 = (max(0.0, hw * 0.74), y, sh - 0.010)
            p8 = (max(0.0, hw * 0.60), y, sh - 0.065)
            p9 = (0.0, y, 0.20)
        else:
            # Raised flat outer rear haunches dropping sharply into sunken central louvered engine deck!
            p7 = (max(0.0, hw * 0.52), y, sh + 0.004)
            p8 = (max(0.0, hw * 0.45), y, cz)
            p9 = (0.0, y, cz)

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        # Crisp subtle angled chisel prow at very front tip & flat vertical transom at rear!
        if y > 2.08:
            t_n = smoothstep(2.08, 2.16, y)
            pts = [(x, y - 0.055 * t_n * (x / max(0.4, hw)), z) for (x, _, z) in pts]

        grid.append([bm_body.verts.new(Vector(p)) for p in pts])

    n_rows, n_cols = len(grid), len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm_body.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Sharp chiseled front nose lip & recessed lower air dam
    last_r = grid[-1]
    nose_in = []
    for c in range(n_cols):
        p = last_r[c].co
        nose_in.append(bm_body.verts.new(Vector((p.x * 0.97 if c < n_cols - 1 else 0.0, p.y - 0.04, max(floor_z + 0.02, p.z - 0.035)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((last_r[c], nose_in[c], nose_in[c + 1], last_r[c + 1]))

    # Razor-flat recessed rear transom frame
    first_r = grid[0]
    tail_in = []
    for c in range(n_cols):
        p = first_r[c].co
        tail_in.append(bm_body.verts.new(Vector((p.x * 0.94 if c < n_cols - 1 else 0.0, p.y + 0.035, lerp(p.z, 0.56, 0.15)))))
    for c in range(n_cols - 1):
        bm_body.faces.new((tail_in[c], first_r[c], first_r[c + 1], tail_in[c + 1]))

    # CRITICAL FOR 80s WEDGE: High edge crease weights (0.88 - 0.96) so origami planes NEVER melt into blobs!
    bm_body.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.94), (2, 0.82), (4, 0.84), (5, 0.96), (6, 0.90), (7, 0.88)]:
            e = bm_body.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease] = weight
    for c in range(n_cols - 1):
        for pair in [(last_r[c], last_r[c + 1]), (first_r[c], first_r[c + 1])]:
            e = bm_body.edges.get(pair)
            if e is not None:
                e[crease] = 0.96

    finish_object("body_shell", bm_body, mats["bodyPaint"], chassis, mirror_x=True, subsurf=subdiv, uv_scale=0.35)

    # --- 2. Origami Planar Wedge Greenhouse (Continuous Windshield Angle + Flat Roof + Seamless Buttresses!) ---
    def wedge_canopy(u: float, v: float) -> Vector:
        # u in [0..1]: rear bulkhead (-0.72) -> forward cowl (+0.86)
        y = lerp(-0.72, 0.86, u)
        base_hw = lerp(0.80, 0.75, smoothstep(-0.72, 0.86, y))
        roof_hw = base_hw * 0.73
        z_belt = shoulder_z(y) - 0.008
        if y >= 0.02:
            # Ultra-steeply raked razor-flat Countach windshield continuing the exact wedge nose plane!
            tf = clamp((y - 0.02) / (0.86 - 0.02), 0.0, 1.0)
            z_roof = lerp(roof_peak, 0.752, tf ** 1.02)
        else:
            # Flat crisp wedge roof sloping subtly down to rear bulkhead
            tr = clamp((0.02 - y) / (0.02 - (-0.72)), 0.0, 1.0)
            z_roof = lerp(roof_peak, 1.045, tr)

        if v <= 0.62:
            tv = v / 0.62
            x = lerp(base_hw, roof_hw, tv)
            z = lerp(z_belt, z_roof - 0.010, tv)
        else:
            tv = (v - 0.62) / 0.38
            x = lerp(roof_hw, 0.0, tv)
            z = lerp(z_roof - 0.010, z_roof, tv)
        return Vector((x, y, z))

    # Crisp flat origami windshield & side glass
    bm_gl = bmesh.new()
    nu, nv = 10, 6
    g_grid = []
    for iu in range(nu + 1):
        u = iu / nu
        row = []
        for iv in range(nv + 1):
            v = iv / nv
            p = wedge_canopy(u, v)
            p.x *= 0.985
            p.z -= 0.006
            row.append(bm_gl.verts.new(p))
        g_grid.append(row)
    for iu in range(nu):
        for iv in range(nv):
            bm_gl.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))
    finish_object("canopy_glass", bm_gl, mats["glass"], chassis, mirror_x=True, subsurf=0, uv_scale=0.5)

    # Flat Origami Painted Roof + Seamless Windshield Header + Angular Rear Sail Pillars + Upper Shoulder Scoops!
    bm_roof = bmesh.new()
    cr_r = bm_roof.edges.layers.float.new("crease_edge")
    # Flat crisp roof panel meeting the exact top of the steeply raked windshield (u = 0.0 .. 0.48)
    ru = [lerp(0.0, 0.48, i / 4.0) for i in range(5)]
    rv = [lerp(0.60, 1.00, j / 3.0) for j in range(4)]
    r_grid = [[bm_roof.verts.new(wedge_canopy(u, v) + Vector((0.0, 0.0, 0.008))) for v in rv] for u in ru]
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))

    # Rear C-pillar / B-pillar flat angular origami bulkhead frame closing the rear of the greenhouse!
    cu = [lerp(0.0, 0.14, i / 2.0) for i in range(3)]
    cv = [0.0, 0.30, 0.62]
    c_grid = [[bm_roof.verts.new(wedge_canopy(u, v) + Vector((0.008, 0.0, 0.006))) for v in cv] for u in cu]
    for i in range(len(c_grid) - 1):
        for j in range(len(c_grid[0]) - 1):
            bm_roof.faces.new((c_grid[i][j], c_grid[i + 1][j], c_grid[i + 1][j + 1], c_grid[i][j + 1]))

    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.020)

    # Sharp A-pillars terminating EXACTLY at the roof front header corner (zero protruding antenna tips!)
    a_pts = [wedge_canopy(lerp(0.98, 0.48, k / 5.0), lerp(0.02, 0.61, k / 5.0)) + Vector((0.008, 0.0, 0.004)) for k in range(6)]
    add_swept_tube(bm_roof, a_pts, radius_x=0.022, radius_z=0.018, segs=6)
    # Crisp roof front header bar linking A-pillar to center roof
    hdr_pts = [wedge_canopy(0.48, lerp(0.60, 1.0, k / 4.0)) + Vector((0.0, 0.0, 0.005)) for k in range(5)]
    add_swept_tube(bm_roof, hdr_pts, radius_x=0.018, radius_z=0.016, segs=6)
    # Crisp roof side rail bar linking front header back to rear sail pillar
    rail_pts = [wedge_canopy(lerp(0.48, 0.0, k / 4.0), 0.61) + Vector((0.008, 0.0, 0.004)) for k in range(5)]
    add_swept_tube(bm_roof, rail_pts, radius_x=0.018, radius_z=0.016, segs=6)

    # Iconic Countach Twin Angular Upper Shoulder "Ear" Airbox Scoops sitting behind the side windows!
    ear_profile = [
        (-0.56, 0.80),   # front lower intake lip
        (-0.60, 1.02),   # sharp tall forward intake mouth crest!
        (-1.10, 0.96),   # angled top spine sloping cleanly back
        (-1.48, 0.85),   # tapered rear tail into rear haunch!
        (-1.48, 0.80),   # rear base
    ]
    add_extruded_polygon_x(bm_roof, ear_profile, x_in=0.58, x_out=0.84)

    # Dramatic 80s Testarossa / Countach SIDE AIR-INTAKE STRAKE FINS (5 crisp body-colored horizontal blades!)
    for si in range(5):
        sz = 0.255 + si * 0.095
        sy_front = lerp(0.44, 0.28, si / 4.0)
        sy_back = -0.84
        slen = sy_front - sy_back
        sy_mid = 0.5 * (sy_front + sy_back)
        sx_out = lerp(0.950, 0.985, si / 4.0)
        add_box(bm_roof, (sx_out - 0.055, sy_mid, sz), (0.155, slen, 0.017), (0.0, 0.0, 0.032), bevel=0.003, bevel_segs=1)

    # ICONIC COUNTACH REAR ANGLED V-SHAPED CHEVRON WING!
    # Swept shallow V-chevron airfoil perched cleanly on twin sharp angled pedestals!
    wing_segs = 8
    chord = [
        (0.14, 0.006),
        (0.06, 0.022),
        (-0.14, -0.026),
        (-0.04, -0.014),
        (0.06, -0.010),
    ]
    w_rings = []
    for i in range(wing_segs + 1):
        t = i / wing_segs
        wx = lerp(0.0, 0.92, t)
        wy_c = -1.94 - 0.16 * t
        wz_c = 1.035 + 0.026 * t
        c_sc = lerp(1.06, 0.86, t)
        w_rings.append([bm_roof.verts.new(Vector((wx, wy_c + dy * c_sc, wz_c - dz * c_sc))) for (dy, dz) in chord])
    nc = len(chord)
    for i in range(wing_segs):
        r0, r1 = w_rings[i], w_rings[i + 1]
        for j in range(nc):
            jn = (j + 1) % nc
            bm_roof.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm_roof.faces.new(w_rings[-1])

    # Crisp angular trapezoidal wing endplates & twin angled vertical pedestals (zero overlap!)
    end_prof = [
        (-1.94, 1.03),
        (-2.06, 1.095),
        (-2.22, 1.095),
        (-2.20, 0.98),
        (-2.04, 0.97),
    ]
    add_extruded_polygon_x(bm_roof, end_prof, x_in=0.912, x_out=0.934)
    pylon_prof = [
        (-1.82, 0.835),
        (-1.95, 1.035),
        (-2.12, 1.035),
        (-2.08, 0.835),
    ]
    add_extruded_polygon_x(bm_roof, pylon_prof, x_in=0.56, x_out=0.595)

    # Angular wedge side mirrors tucked cleanly to the A-pillar base
    add_box(bm_roof, (0.945, 0.42, 0.825), (0.12, 0.082, 0.058), (0.0, 0.0, -0.18), bevel=0.006, bevel_segs=1)
    add_box(bm_roof, (0.85, 0.44, 0.798), (0.10, 0.038, 0.028), (0.0, 0.25, -0.15))

    for e in bm_roof.edges:
        if e.calc_face_angle(0.0) > math.radians(42):
            e[cr_r] = 0.94
    finish_object("body_wedge_aero", bm_roof, mats["bodyPaint"], chassis, mirror_x=True, subsurf=0, uv_scale=0.38)

    # --- 3. Bold Black Matte 80s Trim: Full-Height Side Intake Cavities, Pop-Up Headlight Seams, Louvered Deck & Transom ---
    bm_dk = bmesh.new()
    add_box(bm_dk, (0.44, -0.02, floor_z + 0.015), (0.88, 3.86, 0.030))
    # Deep full-height matte-black side air-intake duct backing behind ALL 5 white horizontal strake fins!
    add_box(bm_dk, (0.845, -0.22, 0.46), (0.06, 1.24, 0.48))
    # Dark intake mouth inside upper shoulder "ear" scoops!
    add_box(bm_dk, (0.71, -0.58, 0.91), (0.21, 0.05, 0.165))

    # Sharp crisp POP-UP HEADLAMP OUTLINE SEAM FRAMES flush on the flat wedge nose!
    for (py0, py1, px0, px1) in [(1.58, 1.94, 0.44, 0.78)]:
        z0 = lerp(center_z(py0), shoulder_z(py0), 0.72) + 0.005
        z1 = lerp(center_z(py1), shoulder_z(py1), 0.72) + 0.005
        add_swept_tube(bm_dk, [Vector((px0, py0, z0)), Vector((px1, py0, z0))], 0.007, 0.005, 4)
        add_swept_tube(bm_dk, [Vector((px0, py1, z1)), Vector((px1, py1, z1))], 0.007, 0.005, 4)
        add_swept_tube(bm_dk, [Vector((px0, py0, z0)), Vector((px0, py1, z1))], 0.007, 0.005, 4)
        add_swept_tube(bm_dk, [Vector((px1, py0, z0)), Vector((px1, py1, z1))], 0.007, 0.005, 4)

    # Wide aggressive black lower front spoiler / air dam & recessed front grille slot (recessed behind glowing fog lights!)
    add_box(bm_dk, (0.44, 2.12, 0.190), (0.88, 0.14, 0.098), bevel=0.006, bevel_segs=1)
    add_box(bm_dk, (0.41, 2.095, 0.285), (0.82, 0.08, 0.078))

    # Crisp black split-window frame bar & side beltline trim (iconic Countach side window divider!)
    div_p0 = wedge_canopy(0.45, 0.24) + Vector((0.006, 0.0, 0.0))
    div_p1 = wedge_canopy(0.86, 0.24) + Vector((0.006, 0.0, 0.0))
    add_swept_tube(bm_dk, [div_p0, div_p1], radius_x=0.010, radius_z=0.010, segs=4)
    belt_pts = [wedge_canopy(lerp(0.02, 0.96, k / 6.0), 0.02) + Vector((0.008, 0.0, 0.002)) for k in range(7)]
    add_swept_tube(bm_dk, belt_pts, radius_x=0.011, radius_z=0.011, segs=4)

    # RECESSED LOUVERED REAR ENGINE DECK (7 crisp matte-black angled louvers in sunken central spine!)
    for li in range(7):
        ly = -0.82 - li * 0.175
        lz = lerp(0.855, 0.815, li / 6.0)
        add_box(bm_dk, (0.21, ly, lz), (0.42, 0.095, 0.014), (0.28, 0.0, 0.0), bevel=0.002, bevel_segs=1)

    # Full-width WATERTIGHT recessed matte-black rear transom panel & slatted rear radiator grille (behind taillights!)
    add_box(bm_dk, (0.475, -2.105, 0.55), (0.95, 0.10, 0.54))
    for gi in range(3):
        add_box(bm_dk, (0.46, -2.166, 0.39 + gi * 0.048), (0.92, 0.024, 0.014))

    # Wheel-well liners clamped STRICTLY inside the white front/rear fenders (zero poke-through!)
    add_wheel_well_liners(bm_dk, dims, w, lambda yy: shoulder_z(yy) - 0.025, x_outer_f=0.925, x_outer_r=0.965)
    finish_object("dark_underbody_vents", bm_dk, mats["underbody"], chassis, mirror_x=True, subsurf=0)

    # --- 4. Crisp Rectangular Retro Headlights (Lower Bumper Fog/Driving Clusters) & Full-Width Retro Taillight Bar ---
    bm_hl = bmesh.new()
    # Wide rectangular lower front driving/fog lamp clusters gleaming flush inside the crisp wedge bumper!
    add_box(bm_hl, (0.64, 2.155, 0.285), (0.29, 0.042, 0.062), bevel=0.004, bevel_segs=1)
    # Subtle illuminated slit peeking at front edge of pop-up lamps
    add_box(bm_hl, (0.61, 1.948, lerp(center_z(1.948), shoulder_z(1.948), 0.72) + 0.003), (0.26, 0.024, 0.012))
    finish_object("headlight_retro_rect", bm_hl, mats["headlight"], chassis, mirror_x=True, subsurf=0)

    bm_tl = bmesh.new()
    # Iconic 1980s Crisp Multi-Segment Rectangular Retro Crimson Taillight Bar!
    for (tx, tw) in [(0.74, 0.24), (0.44, 0.24), (0.16, 0.18)]:
        add_box(bm_tl, (tx, -2.172, 0.655), (tw, 0.028, 0.095), bevel=0.004, bevel_segs=1)
    finish_object("taillight_retro_bar", bm_tl, mats["taillight"], chassis, mirror_x=True, subsurf=0)

    # Wide Aggressive QUAD CHROME EXHAUST TIPS exiting cleanly beneath the sharp angular rear bumper!
    bm_ch = bmesh.new()
    for ex_x in (0.48, 0.62):
        add_ring_tube_y(bm_ch, ex_x, -2.02, -2.215, 0.245, r_out=0.044, r_in=0.036, segs=16)
    finish_object("chrome_quad_exhausts", bm_ch, mats["chromeTrim"], chassis, mirror_x=True, subsurf=0)

    # Iconic nose crest shield badge
    bm_bg = bmesh.new()
    add_box(bm_bg, (0.0, 2.04, shoulder_z(2.04) + 0.004), (0.058, 0.070, 0.008), (-0.28, 0.0, 0.0), bevel=0.002)
    finish_object("crest_badges", bm_bg, mats["badgeYellow"], chassis, mirror_x=True, subsurf=0)

    # --- 5. Low-Slung 80s Cockpit Interior & Steering Wheel ---
    build_interior_and_steer(
        chassis,
        mats,
        cabin_hw=0.68,
        dash_y=0.46,
        dash_z=0.66,
        seat_y=-0.18,
        seat_z=0.33,
        steer_loc=(-0.36, 0.26, 0.70),
        steer_tilt_deg=-18.0,
        vintage_wood_chrome=False,
    )


# ---------------------------------------------------------------------------
# Main Build & GLB Export Entry Point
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


def build_vehicle(bp: dict[str, Any]) -> None:
    clear_scene()
    mats = create_material_library(bp)

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    archetype = bp["archetype"]
    if archetype == "muscle_fastback_blower":
        build_detroit_69_blower(chassis, mats, bp)
    elif archetype == "vintage_berlinetta_gt":
        build_monza_62_gt(chassis, mats, bp)
    elif archetype == "origami_wedge_supercar":
        build_synth_84_wedge(chassis, mats, bp)
    else:
        raise ValueError(f"Unknown classic-muscle archetype: {archetype}")

    build_all_wheels_and_calipers(car_root, mats, bp)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate classic-muscle family Blender SubD GLB")
    p.add_argument("--blueprint", required=True, help="Path to blueprint JSON")
    p.add_argument("--out", required=True, help="Output raw GLB path")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    with open(args.blueprint, "r", encoding="utf-8") as f:
        bp = json.load(f)

    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    build_vehicle(bp)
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
    print(f"=== {bp['name']} ({bp['id']}) Blender SubD Build Complete ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"Archetype: {bp['archetype']}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
