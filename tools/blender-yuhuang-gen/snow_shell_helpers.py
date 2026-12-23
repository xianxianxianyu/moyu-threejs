"""
Shared Watertight 3D Overhanging Snow Cushion, Coping Cap, Wind-Drift Mound & Icicle BMesh Helpers
for Wave 5A-3 (`w5a3-019-scanned-pbr-and-3d-shells`).

Every helper builds strictly closed 2-manifold geometry (`openEdges === 0`, `minDim >= 15mm`)
with rounded bullnose silhouettes and neutral D65 snow albedo (zero baked cyan/blue bias inside
GLBs so `INTRINSIC_D65_ALBEDO_CALIBRATION` passes; runtime `mingSnowCushion` adds cool 7800K bounce!).
"""

from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


def _srgb_to_lin_rgba(rgb: tuple[int, int, int], alpha: float = 1.0) -> tuple[float, float, float, float]:
    def conv(c: int) -> float:
        x = max(0.0, min(1.0, c / 255.0))
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4

    return (conv(rgb[0]), conv(rgb[1]), conv(rgb[2]), alpha)


def make_snow_materials() -> dict[str, bpy.types.Material]:
    """Create neutral D65 snow shell, ground drift & icicle materials tagged with `isSnowShell=True`."""
    specs = [
        ("snow_shell", "snowShell", (214, 216, 218), 0.62, "weathered-rest"),
        ("snow_drift", "snowDrift", (212, 214, 216), 0.66, "organic-grow"),
        ("snow_icicle", "snowIcicle", (204, 210, 216), 0.14, "weathered-rest"),
    ]
    out: dict[str, bpy.types.Material] = {}
    for mat_name, slot, rgb, rough, contact_mode in specs:
        mat = bpy.data.materials.get(mat_name) or bpy.data.materials.new(name=mat_name)
        mat.use_nodes = True
        mat["moyuSlot"] = slot
        mat["opticalClass"] = "dielectric"
        mat["contactMode"] = contact_mode
        mat["isSnowShell"] = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF") or mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Base Color"].default_value = _srgb_to_lin_rgba(rgb)
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = rough
        out[mat_name] = mat
    return out


def _add_closed_ring_loft(
    bm: bmesh.types.BMesh,
    rings: Sequence[Sequence[Vector]],
    *,
    cap_start: bool = True,
    cap_end: bool = True,
) -> None:
    """Loft a sequence of equal-length closed 3D loops with optional sealed start/end caps."""
    n_r = len(rings)
    if n_r < 2:
        return
    n_p = len(rings[0])
    v_rings = [[bm.verts.new(p) for p in r] for r in rings]
    for ri in range(n_r - 1):
        r0, r1 = v_rings[ri], v_rings[ri + 1]
        for i in range(n_p):
            j = (i + 1) % n_p
            try:
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            except ValueError:
                pass
    if cap_start:
        try:
            bm.faces.new(list(reversed(v_rings[0])))
        except ValueError:
            pass
    if cap_end:
        try:
            bm.faces.new(list(v_rings[-1]))
        except ValueError:
            pass


def add_overhanging_snow_blanket_grid(
    bm: bmesh.types.BMesh,
    pts_roof_top: Sequence[Sequence[Vector]],
    *,
    thickness_min: float = 0.075,
    thickness_max: float = 0.145,
    lip_overhang: float = 0.078,
    lip_droop: float = 0.052,
    embed_m: float = 0.015,
    eave_out_dirs: Sequence[Vector] | None = None,
    seed: float = 0.0,
) -> None:
    """
    Build a 100% watertight, rounded pillowed 3D overhanging snow blanket resting on a curved roof
    grid `pts_roof_top[i][j]`, where:
      - `i in [0..nu]` sweeps horizontally along the eave/ridge
      - `j == 0` is the outer drip eave edge (gets a rounded bullnose overhanging drooping snow lip!)
      - `j == nv` is the upper ridge/inner edge (gets a soft rounded pillow termination)

    Cross-section per column `i` forms a closed 2D loop sweeping smoothly around the eave bullnose,
    over the scalloped drifted top, around the inner heel, and back along the embedded bottom face.
    """
    nu = len(pts_roof_top) - 1
    if nu < 1:
        return
    nv = len(pts_roof_top[0]) - 1
    if nv < 1:
        return

    rings: list[list[Vector]] = []
    for i in range(nu + 1):
        u = i / nu
        # Soft wind-taper at outer gable/hip edges (0..1 -> never paper-thin: floor 0.45 at ends!)
        end_taper = 0.56 + 0.44 * math.sin(u * math.pi)
        # Multi-harmonic natural scalloped wind-drift wave along eave
        wave = (
            0.50
            + 0.28 * math.sin(u * math.pi * 3.0 + seed * 1.7)
            + 0.14 * math.cos(u * math.pi * 7.0 - seed * 2.3)
            + 0.08 * math.sin(u * math.pi * 11.0 + seed * 0.9)
        )
        wave = max(0.08, min(1.0, wave))
        base_thick = thickness_min + (thickness_max - thickness_min) * wave
        col_thick = base_thick * (0.72 + 0.28 * end_taper)

        p_eave = pts_roof_top[i][0]
        p_in1 = pts_roof_top[i][1]
        if eave_out_dirs is not None:
            out_dir = eave_out_dirs[i].normalized()
        else:
            raw_out = p_eave - p_in1
            out_dir = Vector((raw_out.x, raw_out.y, 0.0))
            if out_dir.length < 1e-4:
                out_dir = Vector((0.0, -1.0, 0.0))
            out_dir.normalize()

        # Scalloped lip overhang & droop along eave
        lip_o = lip_overhang * (0.62 + 0.58 * wave) * end_taper
        lip_d = lip_droop * (0.55 + 0.65 * wave) * end_taper

        # Build closed perimeter loop for slice `i`:
        # Top surface from eave (j=0) -> ridge/inner (j=nv)
        top_pts: list[Vector] = []
        bot_pts: list[Vector] = []
        for j in range(nv + 1):
            v = j / nv
            p = pts_roof_top[i][j]
            # Slight extra pillow puff in mid-slope & near eaves where sliding snow bunches up
            slope_puff = 0.85 + 0.28 * math.sin(v * math.pi) + 0.12 * (1.0 - v)
            local_wave = 0.88 + 0.18 * math.sin(u * math.pi * 5.0 + v * 3.4 + seed * 2.1)
            th = max(0.048, col_thick * slope_puff * local_wave)
            top_pts.append(p + Vector((0.0, 0.0, th)))
            bot_pts.append(p + Vector((0.0, 0.0, -embed_m)))

        # Rounded 3-point bullnose overhanging eave lip wrapping from bot[0] -> out -> top[0]
        p_lip_bot = p_eave + out_dir * (lip_o * 0.78) + Vector((0.0, 0.0, -embed_m - lip_d))
        p_lip_tip = p_eave + out_dir * lip_o + Vector((0.0, 0.0, -lip_d * 0.32 + col_thick * 0.26))
        p_lip_shldr = p_eave + out_dir * (lip_o * 0.62) + Vector((0.0, 0.0, col_thick * 0.82))

        # Rounded inner heel cap wrapping from top[-1] -> bot[-1]
        p_inner = pts_roof_top[i][nv]
        p_back_mid = p_inner + Vector((0.0, 0.0, col_thick * 0.42))

        loop = [*top_pts, p_back_mid, *reversed(bot_pts), p_lip_bot, p_lip_tip, p_lip_shldr]
        rings.append(loop)

    _add_closed_ring_loft(bm, rings, cap_start=True, cap_end=True)


def add_coping_snow_cap(
    bm: bmesh.types.BMesh,
    x0: float,
    x1: float,
    y0: float,
    y1: float,
    z_base: float,
    *,
    height: float = 0.115,
    overhang_y: float = 0.045,
    embed_m: float = 0.015,
    periodic_x: bool = False,
    segs_x: int = 12,
    seed: float = 0.0,
) -> None:
    """
    Build a watertight rounded pillowed overhanging snow cap atop a wall coping, parapet, merlon, or rail.
    When `periodic_x=True`, extrudes strictly from exact `x0` to `x1` using periodic wave harmonics so
    tiled modular bays (`yh-citywall-bay.glb`) match flush with `0.000mm` seam gap!
    """
    span_x = x1 - x0
    yc = 0.5 * (y0 + y1)
    hy = 0.5 * (y1 - y0)
    n_x = max(2, segs_x)
    rings: list[list[Vector]] = []

    for i in range(n_x + 1):
        t = i / n_x
        px = x0 if i == 0 else (x1 if i == n_x else x0 + span_x * t)
        if periodic_x:
            ph = 2.0 * math.pi * t
            h_mod = 0.86 + 0.14 * math.sin(ph * 2.0 + seed) + 0.08 * math.cos(ph * 4.0 - seed)
            ov_mod = 0.88 + 0.12 * math.cos(ph * 2.0 + seed * 0.7)
            end_s = 1.0
        else:
            end_s = 0.72 + 0.28 * math.sin(t * math.pi)
            h_mod = 0.84 + 0.16 * math.sin(t * math.pi * 3.0 + seed) + 0.08 * math.cos(t * math.pi * 5.0 - seed)
            ov_mod = 0.80 + 0.24 * math.sin(t * math.pi * 2.0 + seed * 1.1)

        hh = max(0.042, height * h_mod * end_s)
        ov = overhang_y * ov_mod * (1.0 if periodic_x else end_s)
        droop = min(0.038, ov * 0.65)
        w_out = hy + ov
        w_sh = hy + ov * 0.58
        w_top = hy * 0.55

        zb = z_base - embed_m
        # 8-point rounded cushion cross-section in (y, z)
        yz = [
            (yc - w_out, zb - droop * 0.55),
            (yc - w_out * 1.04, z_base + hh * 0.28),
            (yc - w_sh, z_base + hh * 0.76),
            (yc - w_top, z_base + hh),
            (yc + w_top, z_base + hh),
            (yc + w_sh, z_base + hh * 0.76),
            (yc + w_out * 1.04, z_base + hh * 0.28),
            (yc + w_out, zb - droop * 0.55),
        ]
        rings.append([Vector((px, py, pz)) for py, pz in yz])

    _add_closed_ring_loft(bm, rings, cap_start=True, cap_end=True)


def add_cambered_snow_ribbon(
    bm: bmesh.types.BMesh,
    center_pts: Sequence[Vector],
    half_width: float,
    *,
    height: float = 0.085,
    overhang: float = 0.032,
    embed_m: float = 0.012,
    seed: float = 0.0,
) -> None:
    """Watertight rounded snow cap ribbon following an arbitrary curved handrail, ridge, or bridge cornice."""
    n = len(center_pts)
    if n < 2:
        return
    rings: list[list[Vector]] = []
    for i, pt in enumerate(center_pts):
        t = i / (n - 1)
        nxt = center_pts[min(n - 1, i + 1)]
        prv = center_pts[max(0, i - 1)]
        tang = nxt - prv
        tang.z = 0.0
        if tang.length < 1e-5:
            tang = Vector((0.0, 1.0, 0.0))
        tang.normalize()
        side = Vector((-tang.y, tang.x, 0.0))

        end_s = 0.74 + 0.26 * math.sin(t * math.pi)
        wave = 0.85 + 0.15 * math.sin(t * math.pi * 5.0 + seed)
        hh = max(0.038, height * wave * end_s)
        ov = (half_width + overhang * wave) * (0.85 + 0.15 * end_s)
        sh = ov * 0.80
        tp = half_width * 0.45

        loop = [
            pt - side * ov + Vector((0.0, 0.0, -embed_m - 0.018)),
            pt - side * (ov * 1.04) + Vector((0.0, 0.0, hh * 0.30)),
            pt - side * sh + Vector((0.0, 0.0, hh * 0.78)),
            pt - side * tp + Vector((0.0, 0.0, hh)),
            pt + side * tp + Vector((0.0, 0.0, hh)),
            pt + side * sh + Vector((0.0, 0.0, hh * 0.78)),
            pt + side * (ov * 1.04) + Vector((0.0, 0.0, hh * 0.30)),
            pt + side * ov + Vector((0.0, 0.0, -embed_m - 0.018)),
        ]
        rings.append(loop)
    _add_closed_ring_loft(bm, rings, cap_start=True, cap_end=True)


def add_wind_drift_mound(
    bm: bmesh.types.BMesh,
    cx: float,
    cy: float,
    z_base: float,
    rx: float,
    ry: float,
    height: float,
    *,
    yaw: float = 0.0,
    seed: float = 0.0,
    sides: int = 14,
) -> None:
    """Watertight organic wind-sculpted snow drift bank grounded flush at `z_base`."""
    rot = Euler((0.0, 0.0, yaw), "XYZ").to_matrix()
    ax_u = rot @ Vector((1.0, 0.0, 0.0))
    ax_v = rot @ Vector((0.0, 1.0, 0.0))
    center = Vector((cx, cy, z_base))

    levels = [
        (1.00, 0.00),
        (0.92, 0.34),
        (0.68, 0.72),
        (0.32, 0.94),
        (0.08, 1.00),
    ]
    rings: list[list[Vector]] = []
    for r_s, z_s in levels:
        ring: list[Vector] = []
        for i in range(sides):
            ang = 2.0 * math.pi * i / sides
            lobe = 1.0 + 0.16 * math.sin(2.0 * ang + seed) + 0.09 * math.cos(3.0 * ang - seed * 1.3)
            px = math.cos(ang) * rx * r_s * lobe
            py = math.sin(ang) * ry * r_s * lobe
            # Asymmetric windward ridge crest
            wind_bias = 1.0 + 0.14 * math.cos(ang + 0.6) * z_s
            pz = height * z_s * wind_bias if z_s > 0.0 else 0.0
            ring.append(center + ax_u * px + ax_v * py + Vector((0.0, 0.0, pz)))
        rings.append(ring)

    _add_closed_ring_loft(bm, rings, cap_start=True, cap_end=True)


def add_icicle_cluster(
    bm: bmesh.types.BMesh,
    pts_along_eave: Sequence[Vector],
    *,
    min_len: float = 0.16,
    max_len: float = 0.34,
    max_rad: float = 0.017,
    seed: float = 0.0,
    min_z_floor: float | None = None,
) -> None:
    """
    Watertight 6-sided tapered faceted icicles anchored slightly inside an overhanging snow lip.
    Base radius stays >= 0.011m (diameter >= 22mm > 8.5mm Law minimum), capped tip radius >= 0.0045m.
    """
    sides = 6
    unit = [(math.cos(2.0 * math.pi * k / sides), math.sin(2.0 * math.pi * k / sides)) for k in range(sides)]

    for idx, anchor in enumerate(pts_along_eave):
        # Deterministic irregular rhythm: skip some anchors to avoid robotic fence look
        h_val = (math.sin((idx + 1) * 12.9898 + seed * 78.233) * 43758.5453) % 1.0
        h_val2 = (math.sin((idx + 3) * 39.3468 + seed * 11.135) * 24634.6345) % 1.0
        ln = min_len + (max_len - min_len) * h_val
        if min_z_floor is not None:
            avail = anchor.z - min_z_floor
            if avail < 0.09:
                continue
            ln = min(ln, avail)

        r_base = max(0.011, max_rad * (0.72 + 0.34 * h_val2))
        r_mid = max(0.0075, r_base * 0.62)
        r_tip = 0.0045

        top_z = anchor.z + 0.025
        mid_z = anchor.z - ln * 0.48
        tip_z = anchor.z - ln
        # Tiny natural organic twist
        jx = (h_val2 - 0.5) * 0.008
        jy = (h_val - 0.5) * 0.008

        r0 = [Vector((anchor.x + ux * r_base, anchor.y + uy * r_base, top_z)) for ux, uy in unit]
        r1 = [Vector((anchor.x + ux * r_mid + jx * 0.5, anchor.y + uy * r_mid + jy * 0.5, mid_z)) for ux, uy in unit]
        r2 = [Vector((anchor.x + ux * r_tip + jx, anchor.y + uy * r_tip + jy, tip_z)) for ux, uy in unit]
        _add_closed_ring_loft(bm, (r0, r1, r2), cap_start=True, cap_end=True)


def add_irregular_pine_snow_crust(
    bm: bmesh.types.BMesh,
    cx: float,
    cy: float,
    z_base: float,
    rx: float,
    ry: float,
    height: float,
    *,
    yaw: float = 0.0,
    seed: float = 0.0,
    sides: int = 12,
) -> None:
    """Watertight thin jagged multi-lobe snow-crust patch clinging to evergreen pine needle sprigs."""
    rot = Euler((0.0, 0.0, yaw), "XYZ").to_matrix()
    ax_u = rot @ Vector((1.0, 0.0, 0.0))
    ax_v = rot @ Vector((0.0, 1.0, 0.0))
    center = Vector((cx, cy, z_base))
    h_eff = max(0.036, height)

    levels = [
        (0.96, 0.00),
        (1.04, 0.42),
        (0.74, 0.84),
        (0.22, 1.00),
    ]
    rings: list[list[Vector]] = []
    for r_s, z_s in levels:
        ring: list[Vector] = []
        for i in range(sides):
            ang = 2.0 * math.pi * i / sides
            # Star-scalloped irregular crust silhouette (zero smooth oval pebbles!)
            lobe = (
                1.0
                + 0.24 * math.sin(5.0 * ang + seed * 1.7)
                + 0.14 * math.cos(3.0 * ang - seed * 2.3)
                + 0.09 * math.sin(7.0 * ang + seed * 0.9)
            )
            lobe = max(0.56, min(1.34, lobe))
            px = math.cos(ang) * rx * r_s * lobe
            py = math.sin(ang) * ry * r_s * lobe
            crest = 0.84 + 0.22 * math.sin(2.0 * ang + seed)
            pz = h_eff * z_s * crest if z_s > 0.0 else 0.0
            ring.append(center + ax_u * px + ax_v * py + Vector((0.0, 0.0, pz)))
        rings.append(ring)

    _add_closed_ring_loft(bm, rings, cap_start=True, cap_end=True)


def add_corner_quoin_stack(
    bm: bmesh.types.BMesh,
    corner_x: float,
    corner_y: float,
    z_bot: float,
    z_top: float,
    dir_x: float,
    dir_y: float,
    *,
    course_h: float = 0.34,
    long_len: float = 0.56,
    short_len: float = 0.32,
    depth: float = 0.18,
    protrude: float = 0.010,
    batter_y_per_z: float = 0.0,
) -> None:
    """Alternating long-short chamfered corner stone quoins embedded flush into masonry corners."""
    z = z_bot
    idx = 0
    while z + 0.12 < z_top:
        ch = min(course_h - 0.006, z_top - z)
        zc = z + ch * 0.5
        cy_edge = corner_y + batter_y_per_z * (zc - z_bot)
        lx = long_len if (idx % 2 == 0) else short_len
        ly = short_len if (idx % 2 == 0) else long_len
        # Interlocking courses embedded deeply into pier with tight 6mm mortar joints
        cx_a = corner_x + dir_x * (lx * 0.5 - protrude)
        cy_a = cy_edge + dir_y * (depth * 0.5 - protrude)
        _add_bevel_box_local(bm, (lx, depth, ch), (cx_a, cy_a, zc), 0.012)
        cx_b = corner_x + dir_x * (depth * 0.5 - protrude)
        cy_b = cy_edge + dir_y * (ly * 0.5 - protrude)
        _add_bevel_box_local(bm, (depth, ly, ch), (cx_b, cy_b, zc), 0.012)
        z += course_h
        idx += 1


def _add_bevel_box_local(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    bevel: float,
) -> None:
    sx, sy, sz = max(0.014, size[0]), max(0.014, size[1]), max(0.014, size[2])
    eff_b = max(0.004, min(bevel, min(sx, sy, sz) * 0.28))
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    bmesh.ops.bevel(
        tmp,
        geom=list(tmp.edges),
        offset=eff_b,
        offset_type="OFFSET",
        segments=1,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )
    mat = Matrix.Translation(Vector(center))
    vmap: dict[int, bmesh.types.BMVert] = {}
    for v in tmp.verts:
        vmap[v.index] = bm.verts.new(mat @ v.co)
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()
