#!/usr/bin/env python3
"""
Moyu GT-01 Apex — 100% Original Copyright-Free Class-A SubD Mid-Engine Hypercar Generator.

Works identically under BOTH:
  - uv run --python 3.13 --with bpy python tools/blender-car-gen/generate_supercar.py --out <path.glb>
  - blender --background --factory-startup --python tools/blender-car-gen/generate_supercar.py -- --out <path.glb>

Coordinate convention:
  - Authored in Blender Z-up with nose along +Y, right along +X, up along +Z (minZ = 0.000 m).
  - Exported with `export_yup=True` so glTF output is canonical moyu-threejs:
      * Forward: -Z (nose at z = -2.28 m, tail at z = +2.28 m)
      * Up:      +Y (minY = 0.000 m, maxY = 1.160 m)
      * Right:   +X (width = 1.980 m, symmetric about x = 0)
      * Wheelbase = 2.660 m (front z = -1.260 m, rear z = +1.400 m)

Surface quality:
  - True Catmull-Clark Subdivision Surface (SUBSURF L2) + Mirror + Edge Crease weights +
    WeightedNormal + Smooth Shading on all sculpted exterior surfaces.
  - Clean UV0 mapping on body, carbon, tires, rotors, and interior.
  - Target polygon budget: ~38,000 - 65,000 clean quad-derived triangles.

License: MIT (100% original procedural geometry, zero third-party meshes).
"""

import argparse
import math
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------
# Hardpoints & Proportions (metres, Blender coords: +X right, +Y fwd, +Z up)
# ---------------------------------------------------------------------------
CAR_LENGTH = 4.560
WHEELBASE = 2.660

FRONT_AXLE_Y = +1.260   # -> glTF z = -1.260 m
REAR_AXLE_Y = -1.400    # -> glTF z = +1.400 m

FRONT_TRACK_HALF = 0.835
REAR_TRACK_HALF = 0.820

FRONT_TIRE_R = 0.345
REAR_TIRE_R = 0.358
FRONT_TIRE_HW = 0.1225  # 245/35R20
REAR_TIRE_HW = 0.1525   # 305/30R20

FRONT_ARCH_R = FRONT_TIRE_R + 0.032  # 0.377 m crisp motorsport arch fitment
REAR_ARCH_R = REAR_TIRE_R + 0.034    # 0.392 m

FLOOR_Z = 0.118
ROOF_PEAK_Z = 1.160


# ---------------------------------------------------------------------------
# Math Helpers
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


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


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
        bsdf.inputs["Coat Roughness"].default_value = 0.06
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
            "mat_bodyPaint", "bodyPaint", (0.68, 0.04, 0.06, 1.0), metallic=0.45, roughness=0.18, coat=1.0
        ),
        "carbonTrim": make_material(
            "mat_carbonTrim", "carbonTrim", (0.05, 0.055, 0.065, 1.0), metallic=0.15, roughness=0.26, coat=0.9
        ),
        "glass": make_material(
            "mat_glass", "glass", (0.06, 0.11, 0.16, 0.34), metallic=0.1, roughness=0.05, coat=1.0, blend=True
        ),
        "underbody": make_material(
            "mat_underbody", "darkTrim", (0.032, 0.035, 0.042, 1.0), metallic=0.12, roughness=0.55
        ),
        "rim": make_material(
            "mat_rim", "rim", (0.76, 0.80, 0.86, 1.0), metallic=0.94, roughness=0.16, coat=0.4
        ),
        "tire": make_material(
            "mat_tire", "tire", (0.05, 0.052, 0.058, 1.0), metallic=0.0, roughness=0.78
        ),
        "brakeRotor": make_material(
            "mat_brakeRotor", "brakeRotor", (0.62, 0.65, 0.70, 1.0), metallic=0.65, roughness=0.30
        ),
        "brakeCaliper": make_material(
            "mat_brakeCaliper", "brakeCaliper", (0.94, 0.70, 0.03, 1.0), metallic=0.22, roughness=0.20, coat=0.95
        ),
        "headlight": make_material(
            "mat_headlight", "headlight", (0.92, 0.97, 1.0, 1.0), metallic=0.1, roughness=0.06,
            emissive=(0.86, 0.95, 1.0), emissive_strength=5.0
        ),
        "taillight": make_material(
            "mat_taillight", "taillight", (0.68, 0.02, 0.04, 1.0), metallic=0.1, roughness=0.08,
            emissive=(1.0, 0.06, 0.10), emissive_strength=4.8
        ),
        "chromeTrim": make_material(
            "mat_chromeTrim", "chrome", (0.86, 0.89, 0.94, 1.0), metallic=0.98, roughness=0.08
        ),
        "badgeYellow": make_material(
            "mat_badgeYellow", "badgeYellow", (0.96, 0.76, 0.02, 1.0), metallic=0.25, roughness=0.18, coat=1.0
        ),
        "interiorLeather": make_material(
            "mat_interiorLeather", "interiorLeather", (0.07, 0.075, 0.088, 1.0), metallic=0.02, roughness=0.68
        ),
        "interiorTrim": make_material(
            "mat_interiorTrim", "interiorAccent", (0.55, 0.06, 0.09, 1.0), metallic=0.05, roughness=0.50
        ),
        "interiorCarpet": make_material(
            "mat_interiorCarpet", "interiorCarpet", (0.04, 0.042, 0.05, 1.0), metallic=0.0, roughness=0.88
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


# ---------------------------------------------------------------------------
# Analytical Modern Hypercar Surfacing Curves (Taut, Wide, Sculpted Class-A)
# ---------------------------------------------------------------------------
def arch_height_at(y: float, axle_y: float, hub_z: float, arch_r: float) -> tuple[float, float]:
    dy = y - axle_y
    if abs(dy) < arch_r * 0.992:
        z_top = hub_z + math.sqrt(max(0.0, arch_r * arch_r - dy * dy))
        return z_top, 1.0
    return FLOOR_Z + 0.03, 0.0


def body_half_width(y: float) -> float:
    """Wide planted modern supercar planform (0.985 m rear haunch, 0.955 m front fender, broad curved nose!)."""
    # Broad planted nose staying wide past headlights before curving cleanly across the front splitter
    nose_taper = 1.0 - 0.24 * (smoothstep(1.62, 2.26, y) ** 1.85)
    tail_taper = 1.0 - 0.11 * (smoothstep(-1.72, -2.25, y) ** 1.35)
    front_fender = 0.068 * gauss(y, FRONT_AXLE_Y, 0.48)
    rear_haunch = 0.105 * gauss(y, REAR_AXLE_Y + 0.08, 0.58)
    waist_pinch = -0.042 * gauss(y, 0.08, 0.50)
    base = 0.892 + front_fender + rear_haunch + waist_pinch
    return clamp(base * nose_taper * tail_taper, 0.64, 0.985)


def shoulder_height(y: float) -> float:
    """Razor-taut modern wedge beltline (low sleek nose -> crisp front fenders -> muscular rear haunches)."""
    t_nose = smoothstep(2.26, 0.95, y)
    base_z = lerp(0.31, 0.785, t_nose ** 0.72)
    # Refined modern front fender crown (taut and sleek, NEVER bulbous!)
    front_crown = 0.042 * gauss(y, FRONT_AXLE_Y - 0.04, 0.42)
    door_dip = -0.022 * gauss(y, 0.12, 0.40)
    rear_crown = 0.145 * gauss(y, REAR_AXLE_Y + 0.14, 0.62)
    tail_slope = -0.042 * smoothstep(-1.72, -2.25, y)
    return base_z + front_crown + door_dip + rear_crown + tail_slope


def center_deck_height(y: float) -> float:
    """Sleek aero hood trough in front (just gently recessed below fenders), fastback deck in rear."""
    if y >= 0.66:
        t = smoothstep(2.26, 0.66, y)
        return lerp(0.285, 0.735, t ** 0.74) - 0.018 * gauss(y, 1.42, 0.40)
    elif y >= -0.78:
        return lerp(0.735, 0.84, smoothstep(0.66, -0.78, y))
    else:
        t = smoothstep(-0.78, -2.25, y)
        return lerp(0.905, 0.775, t ** 1.10)


def hood_surface_z(x: float, y: float) -> float:
    """Analytical height of the front hood / fender top skin at (x, y) for flush lamp/badge placement."""
    hw = body_half_width(y)
    sh = shoulder_height(y)
    ctr = center_deck_height(y)
    xf = clamp(abs(x) / max(0.35, hw), 0.0, 1.0)
    if xf <= 0.78:
        t = xf / 0.78
        return lerp(ctr, sh + 0.014, smoothstep(0.0, 1.0, t ** 1.35))
    t = (xf - 0.78) / 0.22
    return lerp(sh + 0.014, sh - 0.022, t)


# ---------------------------------------------------------------------------
# 1. Class-A SubD Lower Body Shell (Right Half + Mirror + Catmull-Clark L2)
# ---------------------------------------------------------------------------
def build_body_shell(root: bpy.types.Object, mats: dict[str, bpy.types.Material], subdiv: int) -> bpy.types.Object:
    bm = bmesh.new()
    crease_layer = bm.edges.layers.float.new("crease_edge")

    y_stations = [
        -2.24, -2.16, -2.02, -1.84,
        # Rear wheel arch ring (center -1.40, R=0.392 -> [-1.792, -1.008])
        -1.78, -1.70, -1.58, -1.40, -1.22, -1.10, -1.01,
        # Side intake & rear haunch flare
        -0.90, -0.76, -0.58,
        # Sculpted Coke-bottle door scallop
        -0.34, -0.06, +0.24, +0.52, +0.74,
        # Front wheel arch ring (center +1.26, R=0.377 -> [+0.883, +1.637])
        +0.88, +0.96, +1.08, +1.26, +1.44, +1.56, +1.64,
        # Broad sculpted supercar nose & front bumper
        +1.78, +1.94, +2.08, +2.19, +2.255,
    ]

    grid: list[list[bmesh.types.BMVert]] = []

    for y in y_stations:
        hw = body_half_width(y)
        sh_z = shoulder_height(y)
        ctr_z = center_deck_height(y)

        f_arch_z, in_f_arch = arch_height_at(y, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_ARCH_R)
        r_arch_z, in_r_arch = arch_height_at(y, REAR_AXLE_Y, REAR_TIRE_R, REAR_ARCH_R)

        if in_f_arch > 0.5:
            sill_z = max(FLOOR_Z + 0.02, f_arch_z)
            arch_flare = 0.020
        elif in_r_arch > 0.5:
            sill_z = max(FLOOR_Z + 0.02, r_arch_z)
            arch_flare = 0.024
        else:
            # Clean rear diffuser cutout height & low front bumper lip
            rear_cut = 0.25 * smoothstep(-1.84, -2.24, y)
            front_lip = 0.04 * smoothstep(2.02, 2.255, y)
            sill_z = FLOOR_Z + 0.024 + rear_cut + front_lip
            arch_flare = 0.0

        # Sculpted bodyside scallop & cohesive side air-intake pocket ahead of rear haunch
        door_scallop = -0.095 * gauss(y, -0.06, 0.42) * (1.0 - smoothstep(-0.76, -0.94, y))
        intake_recess = -0.085 * gauss(y, -0.68, 0.13)
        lower_inward = door_scallop + intake_recess

        is_nose_tip = smoothstep(2.08, 2.255, y)
        is_tail_tip = smoothstep(-2.10, -2.24, y)

        z_span = max(0.09, sh_z - sill_z)
        x_outer = hw + arch_flare

        # 10-point cross-section (v = 0..9)
        p0 = (max(0.0, x_outer - 0.072 - 0.08 * is_nose_tip), y, sill_z + 0.008)
        p1 = (max(0.0, x_outer - 0.012 - 0.04 * is_nose_tip), y, sill_z)
        p2 = (max(0.0, x_outer + 0.004 + lower_inward * 0.55), y, sill_z + z_span * 0.22)
        p3 = (max(0.0, hw + lower_inward * 1.00), y, sill_z + z_span * 0.50)
        p4 = (max(0.0, hw + 0.010 + lower_inward * 0.30), y, sill_z + z_span * 0.76)
        p5 = (max(0.0, hw - 0.036), y, sh_z - 0.016)
        buttress_lift = 0.055 * gauss(y, -1.08, 0.42)
        p6 = (max(0.0, hw * 0.80), y, sh_z + 0.014 + buttress_lift)

        if y > 0.65:
            p7 = (max(0.0, hw * 0.55), y, lerp(sh_z + 0.010, ctr_z, 0.62))
            p8 = (max(0.0, hw * 0.28), y, ctr_z + 0.008)
        elif y > -0.78:
            p7 = (max(0.0, hw * 0.69), y, sh_z - 0.010)
            p8 = (max(0.0, hw * 0.56), y, sh_z - 0.062)
        else:
            p7 = (max(0.0, hw * 0.54), y, lerp(sh_z + buttress_lift * 0.55, ctr_z, 0.72))
            p8 = (max(0.0, hw * 0.27), y, ctr_z + 0.006)

        if -0.76 <= y <= 0.64:
            p9 = (0.0, y, 0.22)
        else:
            p9 = (0.0, y, ctr_z + 0.010 * smoothstep(0.68, 1.50, y))

        pts = [p0, p1, p2, p3, p4, p5, p6, p7, p8, p9]
        # Clean aerodynamic planform curve at nose & tail
        if is_nose_tip > 0.2:
            pts = [(x, y - 0.14 * is_nose_tip * ((x / max(0.35, hw)) ** 2.0), z) for (x, _, z) in pts]
        elif is_tail_tip > 0.2:
            pts = [(x, y + 0.065 * is_tail_tip * ((x / max(0.5, hw)) ** 1.8), z) for (x, _, z) in pts]

        grid.append([bm.verts.new(Vector(p)) for p in pts])

    n_rows = len(grid)
    n_cols = len(grid[0])
    for r in range(n_rows - 1):
        for c in range(n_cols - 1):
            bm.faces.new((grid[r][c], grid[r + 1][c], grid[r + 1][c + 1], grid[r][c + 1]))

    # Smooth curved front nose chin wrap (recesses slightly underneath for sleek front mouth!)
    last_r = grid[-1]
    nose_c_verts = []
    for c in range(n_cols):
        p = last_r[c].co
        nx = p.x * 0.96 if c < n_cols - 1 else 0.0
        # Upper hood nose wraps forward slightly, lower bumper tucks cleanly inward into radiator mouth!
        dy = 0.032 if c >= 4 else -0.025
        dz = -0.025 if c >= 5 else 0.012
        nose_c_verts.append(bm.verts.new(Vector((nx, p.y + dy, max(FLOOR_Z + 0.03, p.z + dz)))))
    for c in range(n_cols - 1):
        bm.faces.new((last_r[c], nose_c_verts[c], nose_c_verts[c + 1], last_r[c + 1]))

    # Crisp red painted Kammback rear transom frame (tucks cleanly inward around recessed dark rear grille!)
    first_r = grid[0]
    tail_frame_verts = []
    for c in range(n_cols):
        p = first_r[c].co
        tx = p.x * 0.91 if c < n_cols - 1 else 0.0
        ty = p.y - 0.025
        tz = lerp(p.z, 0.58, 0.14)
        tail_frame_verts.append(bm.verts.new(Vector((tx, ty, tz))))
    for c in range(n_cols - 1):
        bm.faces.new((tail_frame_verts[c], first_r[c], first_r[c + 1], tail_frame_verts[c + 1]))

    bm.edges.ensure_lookup_table()
    for r in range(n_rows - 1):
        for col, weight in [(1, 0.72), (5, 0.45)]:
            e = bm.edges.get((grid[r][col], grid[r + 1][col]))
            if e is not None:
                e[crease_layer] = weight
    for c in range(n_cols - 1):
        e_tail = bm.edges.get((first_r[c], first_r[c + 1]))
        if e_tail is not None:
            e_tail[crease_layer] = 0.78

    return finish_object(
        "body_shell",
        bm,
        mats["bodyPaint"],
        root,
        mirror_x=True,
        subsurf=subdiv,
        weighted_normal=True,
        smooth=True,
        uv_mode="box",
        uv_scale=0.35,
    )


# ---------------------------------------------------------------------------
# 2. Teardrop Greenhouse: Roof Spine, Swept A/C-Pillars, & Smoked Canopy Glass
# ---------------------------------------------------------------------------
def build_greenhouse(
    root: bpy.types.Object, mats: dict[str, bpy.types.Material], subdiv: int
) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object]:

    def canopy_surface(u: float, v: float) -> Vector:
        y = lerp(-1.42, 0.82, u)
        base_hw = 0.695 * (1.0 - 0.15 * smoothstep(0.25, 0.82, y) ** 1.3) * (
            1.0 - 0.35 * smoothstep(-0.35, -1.42, y) ** 1.25
        )
        roof_hw = base_hw * 0.66
        z_belt = lerp(0.84, 0.73, smoothstep(-1.42, 0.82, y))
        if y >= -0.05:
            t_f = clamp((y - (-0.05)) / (0.82 - (-0.05)), 0.0, 1.0)
            z_roof = lerp(ROOF_PEAK_Z, 0.73, t_f ** 1.65)
        else:
            t_r = clamp((-0.05 - y) / (-0.05 - (-1.42)), 0.0, 1.0)
            z_roof = lerp(ROOF_PEAK_Z, 0.835, t_r ** 1.38)

        if v <= 0.65:
            tv = v / 0.65
            x = lerp(base_hw, roof_hw, tv ** 1.15)
            z = lerp(z_belt, z_roof - 0.032, math.sin(tv * math.pi * 0.5) ** 0.92)
        else:
            tv = (v - 0.65) / 0.35
            x = lerp(roof_hw, 0.0, tv)
            bubble = 0.014 * math.sin(tv * math.pi)
            z = lerp(z_roof - 0.032, z_roof, math.sin(tv * math.pi * 0.5)) + bubble

        y_wrap = y + (0.14 * (1.0 - (x / max(0.25, base_hw)) ** 2)) * (
            smoothstep(0.15, 0.82, y) - 0.55 * smoothstep(-0.45, -1.42, y)
        )
        return Vector((x, y_wrap, z))

    bm_glass = bmesh.new()
    u_steps = 14
    v_steps = 8
    g_grid = []
    for iu in range(u_steps + 1):
        u = iu / u_steps
        row = []
        for iv in range(v_steps + 1):
            v = iv / v_steps
            p = canopy_surface(u, v)
            if iv >= 6 and 0.32 <= u <= 0.68:
                p.z -= 0.010
            row.append(bm_glass.verts.new(p))
        g_grid.append(row)
    for iu in range(u_steps):
        for iv in range(v_steps):
            bm_glass.faces.new((g_grid[iu][iv], g_grid[iu + 1][iv], g_grid[iu + 1][iv + 1], g_grid[iu][iv + 1]))

    glass_obj = finish_object(
        "canopy_glass",
        bm_glass,
        mats["glass"],
        root,
        mirror_x=True,
        subsurf=max(1, subdiv - 1),
        weighted_normal=True,
        smooth=True,
        uv_mode="box",
        uv_scale=0.5,
    )

    bm_roof = bmesh.new()
    crease_r = bm_roof.edges.layers.float.new("crease_edge")
    ru_vals = [lerp(0.32, 0.69, i / 8) for i in range(9)]
    rv_vals = [lerp(0.62, 1.00, j / 5) for j in range(6)]
    r_grid = []
    for u in ru_vals:
        row = []
        for v in rv_vals:
            p = canopy_surface(u, v)
            p.z += 0.008
            row.append(bm_roof.verts.new(p))
        r_grid.append(row)
    for i in range(len(r_grid) - 1):
        for j in range(len(r_grid[0]) - 1):
            bm_roof.faces.new((r_grid[i][j], r_grid[i + 1][j], r_grid[i + 1][j + 1], r_grid[i][j + 1]))

    bu_vals = [lerp(0.02, 0.42, i / 7) for i in range(8)]
    b_outer, b_inner = [], []
    for u in bu_vals:
        p_out = canopy_surface(u, 0.56)
        p_in = canopy_surface(u, 0.72)
        t_rear = smoothstep(0.42, 0.02, u)
        p_out.x += 0.14 * t_rear
        p_out.z += 0.015
        p_in.x += 0.06 * t_rear
        p_in.z += 0.018
        b_outer.append(bm_roof.verts.new(p_out))
        b_inner.append(bm_roof.verts.new(p_in))
    for i in range(len(bu_vals) - 1):
        bm_roof.faces.new((b_outer[i], b_outer[i + 1], b_inner[i + 1], b_inner[i]))

    bmesh.ops.solidify(bm_roof, geom=bm_roof.faces[:], thickness=0.022)
    for e in bm_roof.edges:
        if e.calc_face_angle(0.0) > math.radians(55):
            e[crease_r] = 0.65

    roof_obj = finish_object(
        "body_roof_buttresses",
        bm_roof,
        mats["bodyPaint"],
        root,
        mirror_x=True,
        subsurf=subdiv,
        weighted_normal=True,
        smooth=True,
        uv_mode="box",
        uv_scale=0.4,
    )

    bm_pil = bmesh.new()
    a_pts = [
        canopy_surface(lerp(0.95, 0.67, k / 7.0), lerp(0.06, 0.64, k / 7.0)) + Vector((0.008, 0.0, 0.006))
        for k in range(8)
    ]
    add_swept_tube(bm_pil, a_pts, radius_x=0.025, radius_z=0.020, segs=8)

    belt_pts = [canopy_surface(lerp(0.10, 0.94, k / 10), 0.03) + Vector((0.006, 0.0, 0.004)) for k in range(11)]
    add_swept_tube(bm_pil, belt_pts, radius_x=0.013, radius_z=0.013, segs=6)

    pillar_obj = finish_object(
        "canopy_pillars_trim",
        bm_pil,
        mats["underbody"],
        root,
        mirror_x=True,
        subsurf=1,
        weighted_normal=True,
        smooth=True,
    )
    return glass_obj, roof_obj, pillar_obj


# ---------------------------------------------------------------------------
# 3. Carbon Aero Package: Front Splitter, Side Skirts, Recessed Side Intake Blade,
#    Sculpted Swan-Neck GT Rear Wing, Tucked Multi-Fin Diffuser & Engine Louvers
# ---------------------------------------------------------------------------
def build_carbon_aero(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()

    # A. Sleek Curved Front Carbon Aero Splitter (follows exact wide nose planform!)
    sp_u = 12
    top_row, bot_row, back_top, back_bot = [], [], [], []
    for i in range(sp_u + 1):
        t = i / sp_u
        x = lerp(0.0, 0.88, t)
        y_front = 2.280 - 0.25 * (t ** 2.0)
        y_back = 1.66
        z_bot = 0.112 + 0.008 * (t ** 2)
        z_top = z_bot + 0.026
        top_row.append(bm.verts.new(Vector((x, y_front, z_top))))
        bot_row.append(bm.verts.new(Vector((x, y_front, z_bot))))
        back_top.append(bm.verts.new(Vector((x, y_back, z_top))))
        back_bot.append(bm.verts.new(Vector((x, y_back, z_bot))))
    for i in range(sp_u):
        bm.faces.new((back_top[i], top_row[i], top_row[i + 1], back_top[i + 1]))
        bm.faces.new((bot_row[i], back_bot[i], back_bot[i + 1], bot_row[i + 1]))
        bm.faces.new((top_row[i], bot_row[i], bot_row[i + 1], top_row[i + 1]))
    # Subtle sculpted splitter endplate fin (taut, never oversized!)
    ep_pts = [
        (0.875, 2.04, 0.125), (0.875, 1.72, 0.125),
        (0.888, 1.74, 0.205), (0.888, 1.98, 0.185),
    ]
    v_in = [bm.verts.new(Vector((px - 0.008, py, pz))) for (px, py, pz) in ep_pts]
    v_out = [bm.verts.new(Vector((px + 0.008, py, pz))) for (px, py, pz) in ep_pts]
    bm.faces.new(v_in)
    bm.faces.new(list(reversed(v_out)))
    for k in range(4):
        kn = (k + 1) % 4
        bm.faces.new((v_in[k], v_out[k], v_out[kn], v_in[kn]))

    # B. Sculpted Carbon Side Skirts bridging front & rear wheel arches cleanly
    add_box(bm, (0.845, -0.06, 0.130), (0.12, 1.70, 0.028), (0.0, 0.0, 0.0), bevel=0.005)
    # Sleek tucked side air-intake carbon splitter vane (flush inside rear haunch scoop!)
    add_box(bm, (0.805, -0.70, 0.485), (0.11, 0.22, 0.018), (0.0, 0.12, -0.18), bevel=0.004)

    # C. Swan-Neck Carbon GT Rear Wing (cambered airfoil + tapered sculpted endplates + swan-neck pylons)
    wing_span_segs = 10
    chord_pts = [
        (0.135, 0.004),
        (0.075, 0.020),
        (-0.02, 0.015),
        (-0.135, -0.026),
        (-0.02, -0.015),
        (0.075, -0.012),
    ]
    wing_rings = []
    for i in range(wing_span_segs + 1):
        t = i / wing_span_segs
        x = lerp(0.0, 0.855, t)
        y_center = -2.10 - 0.055 * (t ** 1.6)
        z_center = 1.045 + 0.022 * (t ** 1.4)
        chord_scale = lerp(1.04, 0.84, t ** 1.5)
        wing_rings.append([
            bm.verts.new(Vector((x, y_center + dy * chord_scale, z_center - dz * chord_scale)))
            for (dy, dz) in chord_pts
        ])
    nc = len(chord_pts)
    for i in range(wing_span_segs):
        r0, r1 = wing_rings[i], wing_rings[i + 1]
        for j in range(nc):
            jn = (j + 1) % nc
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))
    bm.faces.new(wing_rings[-1])

    # Sculpted tapered aerodynamic wing endplates (clean swept polygon, NOT a plain rectangle!)
    we_profile = [
        (-1.99, 1.045),  # swept sharp nose
        (-2.07, 1.135),  # upper front peak
        (-2.30, 1.145),  # upper rear corner
        (-2.32, 0.995),  # lower rear drop
        (-2.14, 0.985),  # lower keel
    ]
    wx_in = 0.855
    wx_out = 0.870
    we_in = [bm.verts.new(Vector((wx_in, wy, wz))) for (wy, wz) in we_profile]
    we_out = [bm.verts.new(Vector((wx_out, wy, wz))) for (wy, wz) in we_profile]
    bm.faces.new(list(reversed(we_in)))
    bm.faces.new(we_out)
    for k in range(len(we_profile)):
        kn = (k + 1) % len(we_profile)
        bm.faces.new((we_in[k], we_in[kn], we_out[kn], we_out[k]))

    # Twin curved Swan-Neck uprights hooking cleanly over the top of the airfoil
    swan_pts = [
        Vector((0.285, -1.78, 0.80)),
        Vector((0.285, -1.93, 0.96)),
        Vector((0.285, -2.01, 1.08)),
        Vector((0.285, -2.08, 1.085)),
        Vector((0.285, -2.10, 1.055)),
    ]
    add_swept_tube(bm, swan_pts, radius_x=0.013, radius_z=0.032, segs=6)

    # D. Tucked Aerodynamic Rear Diffuser (flush under rear bumper y in [-2.22, -1.80]!)
    add_box(bm, (0.38, -2.00, 0.215), (0.76, 0.42, 0.022), (-0.26, 0.0, 0.0), bevel=0.004)
    # 3 tapered curved carbon diffuser strakes per side (6 total, tucked neatly under rear valence!)
    for fx in [0.16, 0.41, 0.65]:
        strake_2d = [
            (-1.82, 0.135), (-2.18, 0.165), (-2.22, 0.285), (-1.92, 0.265)
        ]
        s_in = [bm.verts.new(Vector((fx - 0.008, sy, sz))) for (sy, sz) in strake_2d]
        s_out = [bm.verts.new(Vector((fx + 0.008, sy, sz))) for (sy, sz) in strake_2d]
        bm.faces.new(s_in)
        bm.faces.new(list(reversed(s_out)))
        for k in range(4):
            kn = (k + 1) % 4
            bm.faces.new((s_in[k], s_out[k], s_out[kn], s_in[kn]))

    # E. Rear Engine Bay Carbon Louver Slats
    for li in range(5):
        ly = -0.92 - li * 0.165
        lz = lerp(0.935, 0.835, li / 4.0)
        lw = lerp(0.35, 0.30, li / 4.0)
        add_box(bm, (lw * 0.5, ly, lz), (lw, 0.064, 0.011), (0.22, 0.0, 0.0), bevel=0.002)

    return finish_object(
        "aero_carbon",
        bm,
        mats["carbonTrim"],
        root,
        mirror_x=True,
        subsurf=0,
        weighted_normal=True,
        smooth=True,
        uv_mode="box",
        uv_scale=1.2,
    )


# ---------------------------------------------------------------------------
# 4. Dark Underbody, Watertight 4 Wheel-Well Liners & Recessed Front/Rear Grilles
# ---------------------------------------------------------------------------
def build_underbody_and_vents(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    bm = bmesh.new()

    # Flat aerodynamic underbody floor tray
    add_box(bm, (0.39, -0.04, FLOOR_Z + 0.014), (0.78, 3.86, 0.032))

    # Strictly RECESSED dark lower front radiator grille (tucked cleanly INSIDE nose chin, NEVER protruding!)
    add_box(bm, (0.34, 2.02, 0.205), (0.68, 0.14, 0.135), (0.0, 0.0, 0.0))

    # Deep dark side air-intake duct recess tucked cleanly inside rear haunch scoop
    add_box(bm, (0.72, -0.78, 0.49), (0.14, 0.26, 0.30), (0.0, 0.0, 0.10))

    # Curved RECESSED dark rear fascia grille (conforms cleanly INSIDE the painted red Kammback surround!)
    rf_u = 10
    rf_top, rf_bot = [], []
    for i in range(rf_u + 1):
        t = i / rf_u
        x = lerp(0.0, 0.78, t)
        # Follow the curved tail contour recessed 18 mm behind the outer red lip!
        y_curve = -2.235 + 0.075 * (t ** 1.85)
        rf_top.append(bm.verts.new(Vector((x, y_curve, 0.755))))
        rf_bot.append(bm.verts.new(Vector((x, y_curve + 0.025, 0.365))))
    for i in range(rf_u):
        bm.faces.new((rf_bot[i], rf_top[i], rf_top[i + 1], rf_bot[i + 1]))

    # Deep watertight cylindrical wheel-well inner arch liners (100% flush behind fender lip, clamped safely below hood!)
    arch_faces = []
    for (axle_y, hub_z, arch_r, x_inner, x_outer, is_front) in [
        (FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_ARCH_R + 0.008, 0.58, 0.915, True),
        (REAR_AXLE_Y, REAR_TIRE_R, REAR_ARCH_R + 0.008, 0.54, 0.935, False),
    ]:
        segs = 22
        inner_ring, outer_ring = [], []
        for s in range(segs + 1):
            ang = lerp(-0.26, math.pi + 0.26, s / segs)
            wy = axle_y + math.cos(ang) * arch_r
            wz_raw = max(FLOOR_Z, hub_z + math.sin(ang) * arch_r)
            if is_front:
                wz_in = min(wz_raw, hood_surface_z(x_inner, wy) - 0.045)
                wz_out = min(wz_raw, hood_surface_z(x_outer * 0.88, wy) - 0.022)
            else:
                wz_in = min(wz_raw, shoulder_height(wy) - 0.045)
                wz_out = min(wz_raw, shoulder_height(wy) - 0.022)
            inner_ring.append(bm.verts.new(Vector((x_inner, wy, max(FLOOR_Z, wz_in)))))
            outer_ring.append(bm.verts.new(Vector((x_outer, wy, max(FLOOR_Z, wz_out)))))
        for s in range(segs):
            # Wind faces inward/downward toward tire & solidify 12 mm so wheel well is 100% opaque from below!
            f = bm.faces.new((inner_ring[s], inner_ring[s + 1], outer_ring[s + 1], outer_ring[s]))
            arch_faces.append(f)
        # Full inner wheel-well bulkhead back wall
        hub_v = bm.verts.new(Vector((x_inner, axle_y, hub_z)))
        for s in range(segs):
            bm.faces.new((hub_v, inner_ring[s], inner_ring[s + 1]))
    bmesh.ops.solidify(bm, geom=arch_faces, thickness=0.014)

    # Flush-contoured dark headlight housing bezels hugging the exact analytical front fender surface!
    hl_stations = [
        (0.54, 2.09, 0.048),
        (0.63, 1.97, 0.056),
        (0.72, 1.82, 0.048),
        (0.77, 1.65, 0.026),
    ]
    hl_in, hl_out = [], []
    for (cx, cy, half_w) in hl_stations:
        zi = hood_surface_z(cx - half_w, cy) + 0.004
        zo = hood_surface_z(cx + half_w, cy) + 0.004
        hl_in.append(bm.verts.new(Vector((cx - half_w, cy, zi))))
        hl_out.append(bm.verts.new(Vector((cx + half_w, cy, zo))))
    for k in range(len(hl_stations) - 1):
        bm.faces.new((hl_in[k], hl_out[k], hl_out[k + 1], hl_in[k + 1]))

    return finish_object(
        "dark_underbody_vents",
        bm,
        mats["underbody"],
        root,
        mirror_x=True,
        subsurf=0,
        weighted_normal=False,
        smooth=True,
    )


# ---------------------------------------------------------------------------
# 5. Lighting Signature: Flush LED Headlight Blades, Full-Width Crimson Taillight Bar,
#    Quad Metallic Exhaust Tips & Crest Badges
# ---------------------------------------------------------------------------
def build_lights_and_chrome(
    root: bpy.types.Object, mats: dict[str, bpy.types.Material]
) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    # A. Razor-Sharp Flush Swept LED DRL Blades + Dual Projector Lenses (hugging exact hood/fender curve!)
    bm_hl = bmesh.new()
    drl_coords = [
        (0.53, 2.09),
        (0.63, 1.98),
        (0.72, 1.83),
        (0.77, 1.65),
    ]
    drl_pts = [Vector((x, y, hood_surface_z(x, y) + 0.013)) for (x, y) in drl_coords]
    add_swept_tube(bm_hl, drl_pts, radius_x=0.013, radius_z=0.009, segs=8)

    # Twin recessed LED projector optics seated cleanly inside the flush dark bezel
    for (px, py) in [(0.61, 1.97), (0.69, 1.84)]:
        pz = hood_surface_z(px, py) + 0.014
        ret = bmesh.ops.create_icosphere(bm_hl, subdivisions=2, radius=0.022)
        bmesh.ops.transform(
            bm_hl,
            matrix=Matrix.Translation((px, py, pz)) @ Matrix.Diagonal((1.0, 0.72, 0.55, 1.0)),
            verts=ret["verts"],
        )
    hl_obj = finish_object("headlight_blades", bm_hl, mats["headlight"], root, mirror_x=True, subsurf=0)

    # B. Sleek Full-Width Crimson LED Taillight Lightbar + Parallel Outer Aero Brake Blades
    bm_tl = bmesh.new()
    tl_pts = []
    for i in range(9):
        t = i / 8.0
        x = lerp(0.0, 0.77, t)
        y_c = -2.248 + 0.075 * (t ** 1.85)
        tl_pts.append(Vector((x, y_c, 0.715 + 0.014 * t)))
    add_swept_tube(bm_tl, tl_pts, radius_x=0.011, radius_z=0.013, segs=8)

    tl_low = []
    for i in range(5):
        t = lerp(0.55, 1.0, i / 4.0)
        x = lerp(0.0, 0.76, t)
        y_c = -2.246 + 0.075 * (t ** 1.85)
        tl_low.append(Vector((x, y_c, 0.665 + 0.010 * t)))
    add_swept_tube(bm_tl, tl_low, radius_x=0.009, radius_z=0.010, segs=8)
    tl_obj = finish_object("taillight_bar", bm_tl, mats["taillight"], root, mirror_x=True, subsurf=0)

    # C. Quad Bold Beveled Metallic Exhaust Tips + Engine Bay Intake Runners
    bm_ch = bmesh.new()
    for ex_x in [0.115, 0.248]:
        segs = 18
        r_out = 0.048
        r_in = 0.039
        y0, y1 = -2.10, -2.265
        z_c = 0.355
        rings = []
        for (ry, rr) in [(y0, r_out), (y1, r_out), (y1 + 0.010, r_in), (y0 + 0.04, r_in)]:
            ring = []
            for s in range(segs):
                a = (2.0 * math.pi * s) / segs
                ring.append(bm_ch.verts.new(Vector((ex_x + math.cos(a) * rr, ry, z_c + math.sin(a) * rr))))
            rings.append(ring)
        for ri in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                bm_ch.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))

    # Twin-cam engine bay chrome intake runners & billet X-brace visible through rear glass
    for i in range(4):
        ry = -0.98 - i * 0.145
        add_swept_tube(
            bm_ch,
            [Vector((0.06, ry, 0.78)), Vector((0.18, ry, 0.815)), Vector((0.26, ry, 0.74))],
            radius_x=0.017,
            radius_z=0.017,
            segs=6,
        )
    add_swept_tube(bm_ch, [Vector((0.0, -1.24, 0.84)), Vector((0.35, -0.92, 0.87))], 0.011, 0.011, 6)
    add_swept_tube(bm_ch, [Vector((0.0, -1.24, 0.84)), Vector((0.35, -1.58, 0.79))], 0.011, 0.011, 6)
    ch_obj = finish_object("chrome_exhausts_trim", bm_ch, mats["chromeTrim"], root, mirror_x=True, subsurf=0)

    # D. Flush Nose & Fender Crest Badges
    bm_bg = bmesh.new()
    nose_z = hood_surface_z(0.0, 2.13) + 0.010
    add_box(bm_bg, (0.0, 2.13, nose_z), (0.064, 0.082, 0.010), (-0.30, 0.0, 0.0), bevel=0.003)
    add_box(bm_bg, (0.922, 0.80, 0.678), (0.014, 0.068, 0.078), (0.0, 0.14, 0.0), bevel=0.003)
    bg_obj = finish_object("crest_badges", bm_bg, mats["badgeYellow"], root, mirror_x=True, subsurf=0)

    return hl_obj, tl_obj, ch_obj, bg_obj


# ---------------------------------------------------------------------------
# 6. Aerodynamic Side Mirrors
# ---------------------------------------------------------------------------
def build_side_mirrors(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> tuple[bpy.types.Object, bpy.types.Object]:
    bm_pod = bmesh.new()
    ret = bmesh.ops.create_icosphere(bm_pod, subdivisions=2, radius=1.0)
    bmesh.ops.transform(
        bm_pod,
        matrix=(
            Matrix.Translation((0.925, 0.44, 0.815))
            @ Matrix.Rotation(math.radians(-14), 4, "Z")
            @ Matrix.Diagonal((0.082, 0.066, 0.040, 1.0))
        ),
        verts=ret["verts"],
    )
    pod_obj = finish_object("side_mirrors_body", bm_pod, mats["bodyPaint"], root, mirror_x=True, subsurf=1)

    bm_stk = bmesh.new()
    add_swept_tube(
        bm_stk,
        [Vector((0.79, 0.50, 0.745)), Vector((0.86, 0.47, 0.775)), Vector((0.90, 0.45, 0.80))],
        radius_x=0.011,
        radius_z=0.020,
        segs=6,
    )
    stk_obj = finish_object("side_mirrors_stalk", bm_stk, mats["carbonTrim"], root, mirror_x=True, subsurf=1)
    return pod_obj, stk_obj


# ---------------------------------------------------------------------------
# 7. Visible Cockpit Interior & Articulated `STEER` Steering Wheel
# ---------------------------------------------------------------------------
def build_interior_and_steer(
    root: bpy.types.Object, mats: dict[str, bpy.types.Material]
) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    bm_int = bmesh.new()
    add_box(bm_int, (0.31, 0.54, 0.72), (0.62, 0.34, 0.14), (0.14, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.35, 0.50, 0.81), (0.28, 0.22, 0.085), (0.12, 0.0, 0.0), bevel=0.02)
    add_box(bm_int, (0.055, -0.05, 0.46), (0.11, 1.08, 0.28), (0.0, 0.0, 0.0), bevel=0.02)
    add_box(bm_int, (0.34, -0.04, 0.35), (0.40, 0.48, 0.095), (-0.12, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.34, -0.34, 0.64), (0.38, 0.11, 0.58), (-0.34, 0.0, 0.0), bevel=0.028)
    add_box(bm_int, (0.52, -0.26, 0.56), (0.075, 0.22, 0.44), (-0.34, 0.12, 0.0), bevel=0.018)
    add_box(bm_int, (0.16, -0.26, 0.56), (0.075, 0.22, 0.44), (-0.34, -0.12, 0.0), bevel=0.018)
    add_box(bm_int, (0.34, -0.45, 0.94), (0.22, 0.09, 0.17), (-0.22, 0.0, 0.0), bevel=0.025)
    add_box(bm_int, (0.35, -0.64, 0.56), (0.70, 0.08, 0.62), (-0.12, 0.0, 0.0), bevel=0.015)
    int_obj = finish_object("cockpit_interior", bm_int, mats["interiorLeather"], root, mirror_x=True, subsurf=0)

    bm_acc = bmesh.new()
    add_box(bm_acc, (0.34, -0.36, 0.80), (0.30, 0.06, 0.08), (-0.34, 0.0, 0.0), bevel=0.012)
    add_box(bm_acc, (0.31, 0.40, 0.745), (0.56, 0.04, 0.024), (0.0, 0.0, 0.0), bevel=0.005)
    add_swept_tube(
        bm_acc,
        [
            Vector((0.20, -0.54, 0.72)),
            Vector((0.22, -0.56, 0.95)),
            Vector((0.34, -0.57, 1.00)),
            Vector((0.46, -0.56, 0.95)),
            Vector((0.48, -0.54, 0.72)),
        ],
        radius_x=0.021,
        radius_z=0.021,
        segs=8,
    )
    add_box(bm_acc, (0.21, -1.24, 0.745), (0.145, 0.62, 0.095), (-0.08, -0.14, 0.0), bevel=0.018)
    acc_obj = finish_object("cockpit_trim", bm_acc, mats["interiorTrim"], root, mirror_x=True, subsurf=0)

    bm_carp = bmesh.new()
    add_box(bm_carp, (0.32, 0.14, 0.24), (0.64, 1.15, 0.05))
    carp_obj = finish_object("cockpit_carpet", bm_carp, mats["interiorCarpet"], root, mirror_x=True, subsurf=0)

    steer_node = make_empty("STEER", root, loc=(-0.355, 0.34, 0.745))
    steer_node.rotation_euler = (math.radians(-18.0), 0.0, 0.0)
    bm_st = bmesh.new()
    rim_pts = []
    segs = 28
    for i in range(segs):
        a = (2.0 * math.pi * i) / segs
        sx = math.cos(a) * 0.165
        sz = math.sin(a) * 0.165
        if sz < -0.128:
            sz = -0.128
        rim_pts.append(Vector((sx, 0.0, sz)))
    rim_pts.append(rim_pts[0])
    add_swept_tube(bm_st, rim_pts, radius_x=0.017, radius_z=0.017, segs=8, closed_caps=False)
    add_box(bm_st, (0.0, 0.012, 0.0), (0.105, 0.055, 0.095), bevel=0.014)
    add_box(bm_st, (-0.10, 0.008, -0.01), (0.11, 0.022, 0.036), bevel=0.005)
    add_box(bm_st, (+0.10, 0.008, -0.01), (0.11, 0.022, 0.036), bevel=0.005)
    add_box(bm_st, (0.0, 0.008, -0.085), (0.042, 0.022, 0.095), bevel=0.005)
    finish_object("steer_wheel_rim", bm_st, mats["interiorLeather"], steer_node, subsurf=0)

    return int_obj, acc_obj, carp_obj, steer_node


# ---------------------------------------------------------------------------
# 8. Precision Wheel Assemblies (Concave Machined 5×Y-Spoke Rims, Tires, Rotors, Calipers)
# ---------------------------------------------------------------------------
def build_tire_mesh(
    name: str,
    parent: bpy.types.Object,
    mat: bpy.types.Material,
    outer_r: float,
    half_w: float,
    rim_r: float,
) -> bpy.types.Object:
    bm = bmesh.new()
    profile_2d = [
        (-half_w * 0.88, rim_r),
        (-half_w * 0.96, rim_r + 0.016),
        (-half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (-half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (-half_w * 0.86, outer_r - 0.008),
        (-half_w * 0.50, outer_r),
        (0.0, outer_r + 0.002),
        (+half_w * 0.50, outer_r),
        (+half_w * 0.86, outer_r - 0.008),
        (+half_w * 0.99, lerp(rim_r, outer_r, 0.82)),
        (+half_w * 1.03, lerp(rim_r, outer_r, 0.45)),
        (+half_w * 0.96, rim_r + 0.016),
        (+half_w * 0.88, rim_r),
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
    """
    Build a crisp flat-faced CNC-machined forged alloy spoke beam from p0 -> p1 with
    beveled outer face and deep concave inner rib (NO needle pinching!).
    """
    axis = (p1 - p0)
    axis_yz = Vector((0.0, axis.y, axis.z)).normalized()
    # Tangential direction in the YZ wheel plane perpendicular to the spoke
    tang = Vector((0.0, -axis_yz.z, axis_yz.y))
    out_x = Vector((sign_out, 0.0, 0.0))

    # 3 stations along beam for gentle concave bend & clean profile
    stations = [
        (p0, w0, d0),
        (p0.lerp(p1, 0.5) - out_x * 0.004, 0.5 * (w0 + w1), 0.5 * (d0 + d1)),
        (p1, w1, d1),
    ]
    rings = []
    for (pt, w, d) in stations:
        # 6-point chamfered hexagonal machined cross-section (flat gleaming outer face!)
        hw = w * 0.5
        hw_face = hw * 0.72
        hd_back = d
        ring = [
            bm.verts.new(pt + tang * hw_face + out_x * 0.003),          # outer face right
            bm.verts.new(pt - tang * hw_face + out_x * 0.003),          # outer face left
            bm.verts.new(pt - tang * hw - out_x * 0.004),               # chamfer left
            bm.verts.new(pt - tang * (hw * 0.78) - out_x * hd_back),    # back rib left
            bm.verts.new(pt + tang * (hw * 0.78) - out_x * hd_back),    # back rib right
            bm.verts.new(pt + tang * hw - out_x * 0.004),               # chamfer right
        ]
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(6):
            sn = (s + 1) % 6
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def build_forged_yspoke_rim(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rim_r: float,
    half_w: float,
    is_left: bool,
) -> None:
    """Crisp CNC-machined concave 5×Y-spoke forged alloy wheel (Ferrari/BBS motorsport grade!)."""
    bm_rim = bmesh.new()
    sign_out = -1.0 if is_left else +1.0

    # 1. Stepped Outer Barrel & Deep Inner Dish
    barrel_profile = [
        (-sign_out * half_w * 0.86, rim_r - 0.018),
        (-sign_out * half_w * 0.88, rim_r + 0.005),
        (+sign_out * half_w * 0.86, rim_r + 0.005),
        (+sign_out * half_w * 0.93, rim_r + 0.009),
        (+sign_out * half_w * 0.93, rim_r - 0.011),
        (+sign_out * half_w * 0.74, rim_r - 0.022),
        (-sign_out * half_w * 0.82, rim_r - 0.025),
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

    # 2. Concave Sculpted Central Hub Boss
    hub_profile = [
        (sign_out * 0.018, 0.074),
        (sign_out * (half_w * 0.42), 0.078),
        (sign_out * (half_w * 0.50), 0.062),
        (sign_out * (half_w * 0.50), 0.030),
        (sign_out * 0.018, 0.030),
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

    # 3. 5 True Forged Concave Y-Spokes (stem from hub -> Y-fork -> twin crisp machined arms into barrel!)
    x_hub = sign_out * (half_w * 0.44)
    x_fork = sign_out * (half_w * 0.60)
    x_tip = sign_out * (half_w * 0.85)
    r_hub = 0.060
    r_fork = rim_r * 0.44
    r_tip = rim_r - 0.012

    for k in range(5):
        ang = (2.0 * math.pi * k) / 5.0
        p_hub = Vector((x_hub, math.cos(ang) * r_hub, math.sin(ang) * r_hub))
        p_fork = Vector((x_fork, math.cos(ang) * r_fork, math.sin(ang) * r_fork))
        # Robust central Y-stem
        add_sculpted_spoke_beam(bm_rim, p_hub, p_fork, w0=0.034, w1=0.030, d0=0.022, d1=0.020, sign_out=sign_out)

        # Twin flared Y-branches sweeping cleanly out into the outer rim barrel lip!
        for branch in (-1.0, +1.0):
            a_tip = ang + branch * 0.285
            p_start = Vector((x_fork, math.cos(ang + branch * 0.04) * (r_fork - 0.008), math.sin(ang + branch * 0.04) * (r_fork - 0.008)))
            p_end = Vector((x_tip, math.cos(a_tip) * r_tip, math.sin(a_tip) * r_tip))
            add_sculpted_spoke_beam(bm_rim, p_start, p_end, w0=0.022, w1=0.019, d0=0.019, d1=0.017, sign_out=sign_out)

    # Zero SubSurf on rim so CNC-machined spoke faces stay razor-crisp and never pinch into needles!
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

    # 4. Yellow Center-Lock Cap & 5 Machined Chrome Lug Bolts
    bm_cap = bmesh.new()
    ret = bmesh.ops.create_cone(
        bm_cap, cap_ends=True, cap_tris=False, segments=12, radius1=0.036, radius2=0.032, depth=0.024
    )
    bmesh.ops.transform(
        bm_cap,
        matrix=Matrix.Translation((sign_out * (half_w * 0.51), 0.0, 0.0)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
        verts=ret["verts"],
    )
    finish_object(f"{prefix}_CAP", bm_cap, mats["badgeYellow"], parent, subsurf=0)

    bm_lugs = bmesh.new()
    for k in range(5):
        a = (2.0 * math.pi * k) / 5.0 + math.pi / 5.0
        ret = bmesh.ops.create_cone(
            bm_lugs, cap_ends=True, cap_tris=False, segments=6, radius1=0.0095, radius2=0.0085, depth=0.020
        )
        bmesh.ops.transform(
            bm_lugs,
            matrix=(
                Matrix.Translation((sign_out * (half_w * 0.47), math.cos(a) * 0.056, math.sin(a) * 0.056))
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
    x_disc = sign_out * 0.018
    profile = [
        (x_disc - 0.015, 0.068),
        (x_disc - 0.015, rotor_r),
        (x_disc + 0.015, rotor_r),
        (x_disc + 0.015, rotor_r * 0.46),
        (x_disc + sign_out * 0.028, rotor_r * 0.44),
        (x_disc + sign_out * 0.028, 0.068),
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


def build_brembo_caliper(
    prefix: str,
    parent: bpy.types.Object,
    mats: dict[str, bpy.types.Material],
    rotor_r: float,
    is_front: bool,
    is_left: bool,
) -> None:
    """Bold sculpted 6-piston front / 4-piston rear Brembo monobloc caliper."""
    bm_cal = bmesh.new()
    sign_out = -1.0 if is_left else +1.0
    dir_y = -1.0 if is_front else +1.0
    r_mid = rotor_r - 0.020
    r_in = r_mid - 0.042
    r_out = r_mid + 0.040
    arc = 1.18 if is_front else 0.96
    x_center = sign_out * 0.024
    half_thick = 0.038

    arc_segs = 12
    rings = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        a = -arc * 0.5 + t * arc
        bulge = 0.007 * math.sin(t * math.pi)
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

    finish_object(
        f"{prefix}_BODY",
        bm_cal,
        mats["brakeCaliper"],
        parent,
        subsurf=1,
        weighted_normal=True,
        smooth=True,
    )

    bm_pins = bmesh.new()
    for frac in (-0.28, 0.0, +0.28):
        a = frac * arc
        py = math.cos(a) * r_mid * dir_y
        pz = math.sin(a) * r_mid
        ret = bmesh.ops.create_cone(
            bm_pins, cap_ends=True, cap_tris=False, segments=8, radius1=0.006, radius2=0.006, depth=0.092
        )
        bmesh.ops.transform(
            bm_pins,
            matrix=Matrix.Translation((x_center, py, pz)) @ Matrix.Rotation(math.pi * 0.5, 4, "Y"),
            verts=ret["verts"],
        )
    finish_object(f"{prefix}_PINS", bm_pins, mats["chromeTrim"], parent, subsurf=0)


def build_all_wheels_and_calipers(root: bpy.types.Object, mats: dict[str, bpy.types.Material]) -> None:
    corners = [
        ("FL", True, True, -FRONT_TRACK_HALF, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_TIRE_HW, 0.245, 0.198),
        ("FR", True, False, +FRONT_TRACK_HALF, FRONT_AXLE_Y, FRONT_TIRE_R, FRONT_TIRE_HW, 0.245, 0.198),
        ("RL", False, True, -REAR_TRACK_HALF, REAR_AXLE_Y, REAR_TIRE_R, REAR_TIRE_HW, 0.252, 0.188),
        ("RR", False, False, +REAR_TRACK_HALF, REAR_AXLE_Y, REAR_TIRE_R, REAR_TIRE_HW, 0.252, 0.188),
    ]
    for (cid, is_front, is_left, hx, hy, tire_r, tire_hw, rim_r, rotor_r) in corners:
        wheel_empty = make_empty(f"WHEEL_{cid}", root, loc=(hx, hy, tire_r))
        build_tire_mesh(f"WHEEL_{cid}_TIRE", wheel_empty, mats["tire"], tire_r, tire_hw, rim_r)
        build_forged_yspoke_rim(f"WHEEL_{cid}", wheel_empty, mats, rim_r, tire_hw, is_left)
        build_brake_rotor(f"WHEEL_{cid}_ROTOR", wheel_empty, mats["brakeRotor"], rotor_r, is_left)

        caliper_empty = make_empty(f"CALIPER_{cid}", root, loc=(hx, hy, tire_r))
        build_brembo_caliper(f"CALIPER_{cid}", caliper_empty, mats, rotor_r, is_front, is_left)


# ---------------------------------------------------------------------------
# Main Build & GLB Export Pipeline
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


def build_moyu_gt01(subdiv: int = 2) -> None:
    clear_scene()
    mats = create_material_library()

    car_root = make_empty("CAR_ROOT", None, (0.0, 0.0, 0.0))
    chassis = make_empty("chassis_body", car_root, (0.0, 0.0, 0.0))

    build_body_shell(chassis, mats, subdiv=subdiv)
    build_greenhouse(chassis, mats, subdiv=subdiv)
    build_carbon_aero(chassis, mats)
    build_underbody_and_vents(chassis, mats)
    build_lights_and_chrome(chassis, mats)
    build_side_mirrors(chassis, mats)
    build_interior_and_steer(chassis, mats)
    build_all_wheels_and_calipers(car_root, mats)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Generate Moyu GT-01 Apex Class-A SubD Supercar GLB")
    p.add_argument(
        "--out",
        default="src/assets/hypercar12r/models/moyu-gt01-raw.glb",
        help="Output GLB file path",
    )
    p.add_argument("--subdiv", type=int, default=2, help="Catmull-Clark SubSurf level (default: 2)")
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    out_abs = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    build_moyu_gt01(subdiv=args.subdiv)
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
    print("=== Moyu GT-01 Apex Blender SubD Build Complete ===")
    print(f"Blender:   {bpy.app.version_string}")
    print(f"SubSurf:   Level {args.subdiv}")
    print(f"Geometry:  {verts:,} verts | {tris:,} tris")
    print(f"Output:    {out_abs} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
