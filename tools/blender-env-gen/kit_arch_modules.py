"""
Architectural & Rolling-Stock Builders for JR Koenji Station Modular GLB Kit:
  1. `jr-e233-car-module.glb`  (~19.5m body / 20.0m pitch JR E233-0 Chuo Line commuter car)
  2. `jr-canopy-truss-bay.glb` (6.50m repeatable island-platform canopy bay, 3.35m clearance)
  3. `jr-screen-door-bay.glb`  (3.25m repeatable half-height automatic platform screen door, 1.10m height)
"""

from __future__ import annotations

import math
import bpy
import bmesh
from mathutils import Vector

from kit_builders_core import (
    add_beveled_box,
    add_chamfered_prism_box,
    add_extruded_section_along_axis,
    add_lathed_insulator,
    add_lofted_prism,
    add_louver_grille_slats,
    add_pocketed_box,
    add_spline_tube,
    finalize_bmesh_object,
    make_empty,
    make_filleted_rect_section,
    make_ibeam_section,
    make_u_gutter_section,
)


def _add_rounded_window_frame(
    bm_gasket: bmesh.types.BMesh,
    bm_glass: bmesh.types.BMesh,
    x_side: float,
    y_center: float,
    z_center: float,
    win_len: float,
    win_h: float,
    corner_r: float = 0.085,
) -> None:
    """
    Build a true closed swept rounded-corner EPDM rubber window gasket frame + 18mm beveled glass pane
    on side `x_side` (+1 or -1). Zero raw 90deg corners!
    """
    sign = 1.0 if x_side >= 0 else -1.0
    x_pos = x_side

    # Closed rounded-rectangle path in YZ plane
    hy = win_len * 0.5
    hz = win_h * 0.5
    cr = min(corner_r, hy * 0.35, hz * 0.35)
    c_segs = 2
    path_yz: list[tuple[float, float]] = []
    arc_defs = [
        (hy - cr, -hz + cr, -math.pi * 0.5, 0.0),
        (hy - cr, hz - cr, 0.0, math.pi * 0.5),
        (-hy + cr, hz - cr, math.pi * 0.5, math.pi),
        (-hy + cr, -hz + cr, math.pi, math.pi * 1.5),
    ]
    for cy, cz, a0, a1 in arc_defs:
        for s in range(c_segs + 1):
            if s == 0 and len(path_yz) > 0:
                pass
            ang = a0 + (a1 - a0) * (s / c_segs)
            path_yz.append((y_center + cy + cr * math.cos(ang), z_center + cz + cr * math.sin(ang)))

    # Sweep beveled gasket cross-section (48mm thick in X, 42mm frame rim width) around closed loop
    gasket_sec = make_filleted_rect_section(0.052, 0.044, 0.010, corner_segs=1)
    n_p = len(path_yz)
    rings: list[list[bmesh.types.BMVert]] = []
    ax_x = Vector((1.0, 0.0, 0.0))

    for idx in range(n_p):
        py, pz = path_yz[idx]
        ny, nz = path_yz[(idx + 1) % n_p]
        vy, vz = path_yz[(idx - 1) % n_p]
        ty = ny - vy
        tz = nz - vz
        tlen = math.hypot(ty, tz) or 1.0
        ty /= tlen
        tz /= tlen
        # Outward radial normal in YZ plane
        inward_v = Vector((0.0, -tz, ty))
        origin = Vector((x_pos, py, pz))
        ring = []
        for sx, sy in gasket_sec:
            ring.append(bm_gasket.verts.new(origin + ax_x * sx + inward_v * sy))
        rings.append(ring)

    n_sec = len(gasket_sec)
    for i in range(n_p):
        r0 = rings[i]
        r1 = rings[(i + 1) % n_p]
        for k in range(n_sec):
            nk = (k + 1) % n_sec
            try:
                bm_gasket.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
            except ValueError:
                pass

    # Solid 18mm thick rounded-corner safety glass pane seated inside the gasket frame
    glass_sec_yz = [
        (py - y_center, pz - z_center)
        for (py, pz) in path_yz
    ]
    p_in = (x_pos - sign * 0.010, y_center, z_center)
    p_out = (x_pos + sign * 0.010, y_center, z_center)
    frames = [
        (Vector(p_in), Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((sign, 0, 0)), (0.985, 0.985)),
        (Vector((x_pos - sign * 0.007, y_center, z_center)), Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((sign, 0, 0)), (1.0, 1.0)),
        (Vector((x_pos + sign * 0.007, y_center, z_center)), Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((sign, 0, 0)), (1.0, 1.0)),
        (Vector(p_out), Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((sign, 0, 0)), (0.985, 0.985)),
    ]
    if sign < 0:
        frames = list(reversed(frames))
    add_lofted_prism(bm_glass, glass_sec_yz, frames)


def build_jr_e233_car_module(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    Standard 19.50m body (20.00m coupler-to-coupler) JR East E233-0 Series Chuo Line Rapid car.
    Grounded on 1.067m narrow-gauge wheel treads at minZ = 0.000m (glTF minY = 0.000m).
    """
    root = make_empty("jr_e233_car_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-e233-car-module"})

    car_half_l = 9.75  # 19.50 m stainless carbody shell; couplers reach +-10.00 m
    door_ys = [-6.85, -2.30, 2.30, 6.85]
    door_half_w = 0.66  # 1.32 m wide double passenger doorway

    # 1. Curved Cantrail Roof & Upper Header Shell (Z: 3.06m -> 3.66m, 19.50m full length)
    bm_roof = bmesh.new()
    # Build closed thick arched cantrail + 9-rib corrugated roof profile in XZ plane
    outer_pts: list[tuple[float, float]] = []
    # Left cantrail curve (-1.455, 3.06) -> (-1.22, 3.55)
    for s in range(6):
        t = s / 5.0
        ang = math.pi - t * (math.pi * 0.42)
        cx, cz = -1.175, 3.06
        rx, rz = 0.28, 0.49
        outer_pts.append((cx + rx * math.cos(ang), cz + rz * math.sin(ang)))
    # Crowned roof deck with 9 longitudinal strengthening beads (-1.12 -> +1.12)
    n_crown = 27
    for s in range(n_crown + 1):
        u = s / n_crown
        x = -1.12 + 2.24 * u
        arch = 3.555 + 0.095 * (1.0 - (x / 1.15) ** 2)
        rib = 0.012 * math.cos(2.0 * math.pi * 9.0 * u)
        outer_pts.append((x, arch + rib))
    # Right cantrail curve (+1.175 -> +1.455, 3.06)
    for s in range(6):
        t = s / 5.0
        ang = math.pi * 0.42 * (1.0 - t)
        cx, cz = 1.175, 3.06
        rx, rz = 0.28, 0.49
        outer_pts.append((cx + rx * math.cos(ang), cz + rz * math.sin(ang)))

    # Inner ceiling return path (95mm solid structural thickness -> watertight closed arch!)
    inner_pts: list[tuple[float, float]] = [
        (1.365, 3.06),
        (1.25, 3.36),
        (0.82, 3.51),
        (0.0, 3.545),
        (-0.82, 3.51),
        (-1.25, 3.36),
        (-1.365, 3.06),
    ]
    roof_section = outer_pts + inner_pts
    # Sweep along Y from -9.75 to +9.75 with chamfered end shoulders
    roof_frames = [
        (Vector((0, -car_half_l, 0.01)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (0.985, 0.996)),
        (Vector((0, -car_half_l + 0.08, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
        (Vector((0, 0.0, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
        (Vector((0, car_half_l - 0.08, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
        (Vector((0, car_half_l, 0.01)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (0.985, 0.996)),
    ]
    add_lofted_prism(bm_roof, roof_section, roof_frames)
    finalize_bmesh_object(bm_roof, "e233_roof_cantrail_shell", mats["corrugated_roof"], root, u_scale=0.55, contact_mode="clean-gasket")

    # 2. Stainless Body Side Wall Spandrels, Pilasters & Curved Lower Skirt (SUS304 Wide-Body Profile)
    bm_body = bmesh.new()
    # Full-length beveled underframe chassis floor slab & tapered lower body skirt (Z: 0.92 -> 1.17m)
    skirt_sec = [
        (-1.35, 0.92),
        (1.35, 0.92),
        (1.44, 1.01),
        (1.475, 1.15),
        (1.44, 1.19),
        (-1.44, 1.19),
        (-1.475, 1.15),
        (-1.44, 1.01),
    ]
    add_extruded_section_along_axis(
        bm_body, skirt_sec, (0.0, -car_half_l, 0.0), (0.0, car_half_l, 0.0), up_hint=(0, 0, 1), rings_along=5
    )

    # Wall segments between the 4 doorways on both sides (+X and -X)
    bay_spans = [
        (-car_half_l, door_ys[0] - door_half_w),
        (door_ys[0] + door_half_w, door_ys[1] - door_half_w),
        (door_ys[1] + door_half_w, door_ys[2] - door_half_w),
        (door_ys[2] + door_half_w, door_ys[3] - door_half_w),
        (door_ys[3] + door_half_w, car_half_l),
    ]

    bm_gaskets = bmesh.new()
    bm_glass = bmesh.new()
    bm_orange = bmesh.new()

    # Continuous upper cantrail Chuo Line vermilion-orange header stripes
    for side in (-1.0, 1.0):
        add_beveled_box(
            bm_orange,
            (0.032, car_half_l * 2.0 - 0.12, 0.115),
            (side * 1.452, 0.0, 3.045),
            bevel=0.008,
            segments=1,
        )

    for side in (-1.0, 1.0):
        x_wall = side * 1.425
        for b_idx, (y0, y1) in enumerate(bay_spans):
            span = y1 - y0
            ym = 0.5 * (y0 + y1)
            # Waist wall below windows (Z: 1.16 -> 1.98m) with wide-body slight outward swell & horizontal bead rib
            add_beveled_box(bm_body, (0.095, span, 0.82), (x_wall, ym, 1.57), bevel=0.015, segments=1)
            # Raised stainless waist strengthening bead rib
            add_beveled_box(bm_body, (0.024, span - 0.04, 0.045), (side * 1.474, ym, 1.44), bevel=0.006, segments=1)
            # Chuo Line Vermilion-Orange waist beltline stripe right below windows
            add_beveled_box(bm_orange, (0.028, span - 0.02, 0.175), (side * 1.472, ym, 1.845), bevel=0.007, segments=1)

            # Door-jamb pilasters flanking the window opening (Z: 1.96 -> 3.08m)
            jamb_w = 0.24 if b_idx in (0, 4) else 0.22
            add_beveled_box(bm_body, (0.095, jamb_w, 1.12), (x_wall, y0 + jamb_w * 0.5, 2.52), bevel=0.014, segments=1)
            add_beveled_box(bm_body, (0.095, jamb_w, 1.12), (x_wall, y1 - jamb_w * 0.5, 2.52), bevel=0.014, segments=1)
            # Upper window lintel bar (Z: 2.94 -> 3.09m)
            add_beveled_box(bm_body, (0.095, span, 0.16), (x_wall, ym, 3.01), bevel=0.012, segments=1)

            # Rounded-corner window(s) inside this bay
            avail_win = span - 2.0 * jamb_w
            if avail_win > 1.8:
                # Center window mullion post + twin wide commuter windows
                add_beveled_box(bm_body, (0.085, 0.11, 0.98), (x_wall, ym, 2.46), bevel=0.012, segments=1)
                sub_w = (avail_win - 0.11) * 0.5
                _add_rounded_window_frame(bm_gaskets, bm_glass, side * 1.435, ym - sub_w * 0.5 - 0.055, 2.46, sub_w - 0.02, 0.95)
                _add_rounded_window_frame(bm_gaskets, bm_glass, side * 1.435, ym + sub_w * 0.5 + 0.055, 2.46, sub_w - 0.02, 0.95)
            elif avail_win > 0.45:
                _add_rounded_window_frame(bm_gaskets, bm_glass, side * 1.435, ym, 2.46, avail_win - 0.02, 0.95)

        # Doorway header lintels & recessed threshold step treads at all 4 doors
        for dy in door_ys:
            add_beveled_box(bm_body, (0.095, door_half_w * 2.0 + 0.04, 0.18), (x_wall, dy, 3.00), bevel=0.012, segments=1)
            add_beveled_box(bm_body, (0.14, door_half_w * 2.0 + 0.04, 0.055), (side * 1.41, dy, 1.165), bevel=0.010, segments=1)

    # 3. Recessed Double Sliding Passenger Doors (4 doorways x 2 leaves x 2 sides = 16 leaves)
    bm_doors = bmesh.new()
    for side in (-1.0, 1.0):
        # Recessed 42mm inward from outer body plane for authenticJR E233 pocket depth!
        x_door = side * 1.388
        for dy in door_ys:
            for leaf_sign in (-1.0, 1.0):
                ly = dy + leaf_sign * (door_half_w * 0.5 + 0.008)
                lw = door_half_w - 0.018
                # Lower door panel (Z: 1.18 -> 2.02m)
                add_beveled_box(bm_doors, (0.056, lw, 0.84), (x_door, ly, 1.60), bevel=0.010, segments=1)
                # Door stiles & top rail framing the door window (Z: 2.00 -> 2.93m)
                add_beveled_box(bm_doors, (0.056, 0.10, 0.93), (x_door, ly - lw * 0.5 + 0.05, 2.465), bevel=0.009)
                add_beveled_box(bm_doors, (0.056, 0.10, 0.93), (x_door, ly + lw * 0.5 - 0.05, 2.465), bevel=0.009)
                add_beveled_box(bm_doors, (0.056, lw, 0.12), (x_door, ly, 2.87), bevel=0.009)
                # Orange stripe across each sliding door leaf
                add_beveled_box(bm_orange, (0.022, lw - 0.03, 0.155), (x_door + side * 0.026, ly, 1.845), bevel=0.005)
                # Rounded-corner door window gasket & glass
                _add_rounded_window_frame(bm_gaskets, bm_glass, x_door + side * 0.005, ly, 2.43, lw - 0.21, 0.78, corner_r=0.065)

            # Center EPDM rubber door meeting bumper seal
            add_beveled_box(bm_gaskets, (0.048, 0.036, 1.75), (x_door + side * 0.004, dy, 2.055), bevel=0.008)

    # 4. Cab Front Mask (+Y -> glTF -Z) & Rear Inter-Car Gangway End (-Y -> glTF +Z)
    # Front cab fascia pillars, lower apron skirt, panoramic windshield & destination LED bezel
    add_beveled_box(bm_body, (2.82, 0.18, 0.92), (0.0, car_half_l - 0.06, 1.54), bevel=0.028, segments=2)
    add_beveled_box(bm_body, (0.38, 0.18, 1.12), (-1.21, car_half_l - 0.06, 2.52), bevel=0.024, segments=2)
    add_beveled_box(bm_body, (0.38, 0.18, 1.12), (1.21, car_half_l - 0.06, 2.52), bevel=0.024, segments=2)
    add_beveled_box(bm_body, (2.80, 0.20, 0.26), (0.0, car_half_l - 0.07, 3.06), bevel=0.024, segments=2)
    add_beveled_box(bm_orange, (2.74, 0.04, 0.20), (0.0, car_half_l + 0.02, 1.84), bevel=0.008)
    # Cab front panoramic windshield & LED destination display window
    add_beveled_box(bm_gaskets, (2.06, 0.065, 0.94), (0.0, car_half_l - 0.03, 2.46), bevel=0.014)
    add_beveled_box(bm_glass, (1.96, 0.035, 0.86), (0.0, car_half_l - 0.01, 2.46), bevel=0.008)

    # Front anticlimber plow + dual headlights/taillights + wipers + Scharfenberg couplers at BOTH ends (+-10.000m)
    bm_dark = bmesh.new()
    add_beveled_box(bm_dark, (2.56, 0.24, 0.34), (0.0, car_half_l - 0.15, 0.74), bevel=0.025, segments=1)
    # Cab dual headlight bezel housings & twin windshield wipers
    for hx in (-0.98, 0.98):
        add_beveled_box(bm_dark, (0.28, 0.055, 0.12), (hx, car_half_l + 0.02, 1.98), bevel=0.010)
        add_beveled_box(bm_glass, (0.22, 0.028, 0.082), (hx, car_half_l + 0.04, 1.98), bevel=0.004)
    for wx in (-0.42, 0.42):
        add_beveled_box(bm_dark, (0.022, 0.028, 0.68), (wx, car_half_l + 0.02, 2.34), bevel=0.005, rot_euler=(0.0, 0.12, 0.0))

    # Detailed Scharfenberg automatic couplers on both ends reaching exact Y = +-10.000 m
    hose_sec = [(math.cos(2 * math.pi * i / 8) * 0.017, math.sin(2 * math.pi * i / 8) * 0.017) for i in range(8)]
    for end_s in (-1.0, 1.0):
        # Draft gear pocket yoke & shank neck
        add_beveled_box(bm_dark, (0.34, 0.22, 0.22), (0.0, end_s * 9.76, 0.84), bevel=0.016, segments=1)
        # Octagonal beveled Scharfenberg coupler head whose front contact face lies at exact +-10.000m
        add_beveled_box(bm_dark, (0.38, 0.18, 0.26), (0.0, end_s * 9.91, 0.85), bevel=0.028, segments=1)
        # Coupler mechanical lock guide cone & under-slung electrical contact box
        add_beveled_box(bm_dark, (0.14, 0.06, 0.12), (end_s * 0.09, end_s * 9.96, 0.87), bevel=0.010)
        add_beveled_box(bm_dark, (0.28, 0.14, 0.11), (0.0, end_s * 9.88, 0.67), bevel=0.012)
        # Twin hanging pneumatic brake hoses
        for hx in (-0.28, 0.28):
            h_pts = [
                (hx, end_s * 9.72, 0.90),
                (hx * 0.92, end_s * 9.84, 0.68),
                (hx * 0.68, end_s * 9.88, 0.54),
            ]
            add_spline_tube(bm_gaskets, h_pts, [0.018, 0.017, 0.017], sides=8, samples_per_seg=3)

    # Rear bulkhead framing gangway doorway + 4-rib pleated rubber bellows diaphragm + jumper cables
    add_beveled_box(bm_body, (0.92, 0.14, 2.02), (-0.96, -car_half_l + 0.07, 2.16), bevel=0.018)
    add_beveled_box(bm_body, (0.92, 0.14, 2.02), (0.96, -car_half_l + 0.07, 2.16), bevel=0.018)
    add_beveled_box(bm_body, (1.02, 0.14, 0.28), (0.0, -car_half_l + 0.07, 3.03), bevel=0.016)
    # Recessed stainless gangway end door with window & grab rails
    add_beveled_box(bm_body, (0.94, 0.065, 1.82), (0.0, -car_half_l + 0.09, 2.06), bevel=0.012)
    add_beveled_box(bm_gaskets, (0.44, 0.045, 0.62), (0.0, -car_half_l + 0.08, 2.38), bevel=0.008)
    add_beveled_box(bm_glass, (0.36, 0.022, 0.54), (0.0, -car_half_l + 0.075, 2.38), bevel=0.004)
    # 4 pleated U-shaped gangway rubber bellows ribs at -Y end (Y: -9.77 -> -9.985m)
    for rib_i in range(4):
        ry = -car_half_l - 0.04 - rib_i * 0.060
        add_beveled_box(bm_gaskets, (0.11, 0.052, 1.94), (-0.54, ry, 2.12), bevel=0.012)
        add_beveled_box(bm_gaskets, (0.11, 0.052, 1.94), (0.54, ry, 2.12), bevel=0.012)
        add_beveled_box(bm_gaskets, (1.19, 0.052, 0.11), (0.0, ry, 3.05), bevel=0.012)
    # Gangway stainless pressure buffer collar frame + vertical grab rails + inter-car jumper hoses
    add_beveled_box(bm_body, (0.09, 0.042, 1.88), (-0.54, -9.975, 2.10), bevel=0.010)
    add_beveled_box(bm_body, (0.09, 0.042, 1.88), (0.54, -9.975, 2.10), bevel=0.010)
    add_beveled_box(bm_body, (1.16, 0.042, 0.09), (0.0, -9.975, 3.01), bevel=0.010)
    for jx in (-0.84, 0.84):
        add_spline_tube(
            bm_gaskets,
            [(jx, -9.74, 2.68), (jx * 1.04, -9.88, 2.28), (jx * 0.98, -9.82, 1.82)],
            [0.016, 0.016, 0.016],
            sides=8,
            samples_per_seg=3,
        )

    # Underframe VVVF inverter, brake resistor & compressed-air reservoir tanks (Z: 0.44 -> 0.92m)
    under_boxes = [
        (-0.72, -3.6, 1.15, 1.85, 0.44),
        (0.70, -3.4, 1.10, 1.55, 0.42),
        (-0.68, 0.0, 1.18, 2.10, 0.46),
        (0.72, 0.4, 1.08, 1.75, 0.42),
        (-0.70, 3.6, 1.12, 1.65, 0.44),
        (0.68, 3.7, 1.05, 1.40, 0.40),
    ]
    for ux, uy, sx, sy, sz in under_boxes:
        add_beveled_box(bm_dark, (sx, sy, sz), (ux, uy, 0.92 - sz * 0.5), bevel=0.018, segments=1)
    # 3 horizontal compressed-air reservoir tanks + mounting straps under center belly
    tank_sec = [(math.cos(2 * math.pi * i / 12) * 0.145, math.sin(2 * math.pi * i / 12) * 0.145) for i in range(12)]
    for tx, ty in ((0.0, -2.05), (0.0, 0.05), (0.0, 2.15)):
        add_extruded_section_along_axis(bm_dark, tank_sec, (tx - 0.58, ty, 0.68), (tx + 0.58, ty, 0.68), up_hint=(0, 0, 1))
        for sx_strap in (-0.36, 0.36):
            add_beveled_box(bm_dark, (0.06, 0.32, 0.34), (tx + sx_strap, ty, 0.74), bevel=0.008)

    finalize_bmesh_object(bm_body, "e233_stainless_body_shell", mats["brushed_stainless"], root, u_scale=0.6, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_doors, "e233_recessed_passenger_doors", mats["brushed_stainless"], root, u_scale=0.7, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_orange, "e233_chuo_orange_stripes", mats["chuo_orange"], root, u_scale=0.5, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_gaskets, "e233_window_rubber_gaskets", mats["rubber_gasket"], root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_glass, "e233_window_tinted_glass", mats["tinted_glass"], root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_dark, "e233_underframe_equipment", mats["dark_steel"], root, u_scale=0.5, contact_mode="clean-gasket")

    # 5. Modeled Dark Interior Cabin Shell, Longitudinal Bench Seats, Stanchion Poles & Hand Straps
    bm_cabin = bmesh.new()
    # Interior floor liner & ceiling plenum cove
    add_beveled_box(bm_cabin, (2.66, car_half_l * 2.0 - 0.35, 0.06), (0.0, 0.0, 1.21), bevel=0.010)
    add_beveled_box(bm_cabin, (2.42, car_half_l * 2.0 - 0.40, 0.06), (0.0, 0.0, 3.04), bevel=0.010)
    # End cabin partition walls
    add_beveled_box(bm_cabin, (2.64, 0.10, 1.80), (0.0, car_half_l - 0.95, 2.12), bevel=0.014)
    finalize_bmesh_object(bm_cabin, "e233_interior_cabin_shell", mats["cabin_interior"], root, u_scale=0.4, contact_mode="clean-gasket")

    bm_seats = bmesh.new()
    bm_poles = bmesh.new()
    pole_sec = [(math.cos(2 * math.pi * i / 6) * 0.018, math.sin(2 * math.pi * i / 6) * 0.018) for i in range(6)]
    rail_sec = [(math.cos(2 * math.pi * i / 6) * 0.014, math.sin(2 * math.pi * i / 6) * 0.014) for i in range(6)]

    for side in (-1.0, 1.0):
        # Overhead longitudinal hand-strap bar
        add_extruded_section_along_axis(
            bm_poles, rail_sec, (side * 0.72, -8.5, 2.74), (side * 0.72, 8.2, 2.74), up_hint=(0, 0, 1)
        )
        for b_idx, (y0, y1) in enumerate(bay_spans):
            seat_len = (y1 - y0) - 0.34
            if seat_len < 0.7:
                continue
            ym = 0.5 * (y0 + y1)
            # Seat cushion + angled backrest + under-seat heater plinth
            add_beveled_box(bm_seats, (0.48, seat_len, 0.11), (side * 1.12, ym, 1.56), bevel=0.022, segments=2)
            add_beveled_box(bm_seats, (0.11, seat_len, 0.44), (side * 1.31, ym, 1.82), bevel=0.020, segments=2)
            add_beveled_box(bm_poles, (0.38, seat_len - 0.10, 0.28), (side * 1.18, ym, 1.37), bevel=0.012)

            # Vertical stanchion grab poles at seat ends
            for py in (ym - seat_len * 0.46, ym + seat_len * 0.46):
                add_extruded_section_along_axis(
                    bm_poles, pole_sec, (side * 0.90, py, 1.24), (side * 0.90, py, 3.02), up_hint=(1, 0, 0)
                )

            # Hanging commuter hand straps (2-3 per bay)
            n_straps = max(2, int(round(seat_len / 1.05)))
            for s_i in range(n_straps):
                sy = ym - seat_len * 0.36 + (seat_len * 0.72) * (s_i / max(1, n_straps - 1))
                # Strap stem + triangular grip ring
                add_chamfered_prism_box(bm_poles, (0.022, 0.028, 0.18), (side * 0.72, sy, 2.63), bevel=0.005)
                add_chamfered_prism_box(bm_poles, (0.024, 0.11, 0.095), (side * 0.72, sy, 2.49), bevel=0.014)

    finalize_bmesh_object(bm_seats, "e233_longitudinal_seats", mats["seat_moquette"], root, u_scale=0.6, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_poles, "e233_stanchions_and_straps", mats["brushed_stainless"], root, u_scale=1.0, contact_mode="clean-gasket")

    # 6. Rooftop AU726B Central HVAC Unit w/ Slatted Intake Grilles & PS33D Articulated Pantograph
    bm_hvac = bmesh.new()
    # Curved-shoulder aerodynamic HVAC shroud (4.20m long x 2.08m wide x 0.34m tall) + 4 roof mounting feet
    hvac_sec = [
        (-1.04, 3.60),
        (1.04, 3.60),
        (1.02, 3.76),
        (0.88, 3.91),
        (0.55, 3.96),
        (-0.55, 3.96),
        (-0.88, 3.91),
        (-1.02, 3.76),
    ]
    add_extruded_section_along_axis(bm_hvac, hvac_sec, (0.0, -2.10, 0.0), (0.0, 2.10, 0.0), up_hint=(0, 0, 1), rings_along=4)
    for mx in (-0.88, 0.88):
        for my in (-1.75, 1.75):
            add_beveled_box(bm_hvac, (0.20, 0.24, 0.14), (mx, my, 3.55), bevel=0.012)
    # Dual raised circular fan grille collars + protective grille crossbars + center hubs
    fan_sec = [(math.cos(2 * math.pi * i / 16) * 0.44, math.sin(2 * math.pi * i / 16) * 0.44) for i in range(16)]
    for fy in (-1.05, 1.05):
        add_extruded_section_along_axis(bm_hvac, fan_sec, (0.0, fy, 3.93), (0.0, fy, 3.995), up_hint=(0, 1, 0))
        add_beveled_box(bm_hvac, (0.14, 0.14, 0.045), (0.0, fy, 4.00), bevel=0.010)
        for g_off in (-0.24, -0.08, 0.08, 0.24):
            add_beveled_box(bm_hvac, (0.80, 0.022, 0.020), (0.0, fy + g_off, 4.005), bevel=0.004)
    # Side slatted air-intake grilles on BOTH -X and +X HVAC faces + front cab radio antenna
    bm_hvac_slats = bmesh.new()
    for sx in (-1.0, 1.0):
        for sy_bay in (-0.95, 0.95):
            add_beveled_box(bm_hvac_slats, (0.04, 1.48, 0.19), (sx * 1.03, sy_bay, 3.74), bevel=0.008)
            add_louver_grille_slats(
                bm_hvac_slats,
                (sx * 1.045, sy_bay, 3.74),
                width=1.34,
                height=0.14,
                depth=0.028,
                count=4,
                axis="X",
                tilt_rad=sx * 0.45,
            )
    # Cab roof train-radio antenna fin
    add_beveled_box(bm_hvac_slats, (0.08, 0.34, 0.24), (0.0, 8.65, 3.72), bevel=0.014, segments=1)
    finalize_bmesh_object(bm_hvac, "e233_rooftop_au726_hvac", mats["brushed_stainless"], root, u_scale=0.6, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_hvac_slats, "e233_hvac_intake_slats", mats["dark_steel"], root, u_scale=0.9, contact_mode="clean-gasket")

    # PS33D Single-Arm Pantograph at Y = -6.10m + 4-shed ceramic insulators & HV roof busbar
    bm_panto_ins = bmesh.new()
    for ix in (-0.52, 0.52):
        for iy in (-6.55, -5.65):
            add_lathed_insulator(bm_panto_ins, (ix, iy, 3.56), (0.0, 0.0, 1.0), length=0.22, n_sheds=4, max_r=0.068, core_r=0.030, n_seg=10)
    # 3 roof stand-off insulators carrying HV busbar from pantograph to HVAC
    for iy in (-4.95, -3.70, -2.55):
        add_lathed_insulator(bm_panto_ins, (-0.38, iy, 3.60), (0.0, 0.0, 1.0), length=0.14, n_sheds=3, max_r=0.046, core_r=0.022, n_seg=8)
    finalize_bmesh_object(bm_panto_ins, "e233_pantograph_insulators", mats["ceramic_insulator"], root, u_scale=1.2, contact_mode="clean-gasket")

    bm_panto = bmesh.new()
    # Base mounting frame + pneumatic lifting actuator + longitudinal HV busbar conduit
    add_beveled_box(bm_panto, (1.16, 1.02, 0.055), (0.0, -6.10, 3.80), bevel=0.010)
    add_beveled_box(bm_panto, (0.14, 0.44, 0.10), (0.20, -6.10, 3.85), bevel=0.014)
    bus_sec = [(math.cos(2 * math.pi * i / 8) * 0.020, math.sin(2 * math.pi * i / 8) * 0.020) for i in range(8)]
    add_extruded_section_along_axis(bm_panto, bus_sec, (-0.38, -5.60, 3.75), (-0.38, -2.10, 3.75), up_hint=(0, 0, 1))
    arm_sec = make_filleted_rect_section(0.055, 0.045, 0.010, corner_segs=1)
    link_sec = make_filleted_rect_section(0.032, 0.032, 0.007, corner_segs=1)
    # Lower main articulated arm + parallel balance linkage rod + machined elbow knuckle
    add_extruded_section_along_axis(bm_panto, arm_sec, (0.0, -6.42, 3.82), (0.0, -5.52, 4.07))
    add_extruded_section_along_axis(bm_panto, link_sec, (-0.18, -6.34, 3.83), (-0.18, -5.54, 4.05))
    add_beveled_box(bm_panto, (0.34, 0.14, 0.095), (0.0, -5.52, 4.07), bevel=0.014)
    # Twin V-braced upper arms folding back (-5.52, 4.07) -> (-6.28, 4.26)
    for ux_bot, ux_top in ((-0.14, -0.26), (0.14, 0.26)):
        add_extruded_section_along_axis(bm_panto, link_sec, (ux_bot, -5.52, 4.07), (ux_top, -6.28, 4.25))
    # Collector head cradle + twin contact strips & curved horns
    add_beveled_box(bm_panto, (0.64, 0.34, 0.036), (0.0, -6.28, 4.245), bevel=0.008)
    horn_sec = make_filleted_rect_section(0.036, 0.026, 0.006, corner_segs=1)
    for hy_off in (-0.14, 0.14):
        add_extruded_section_along_axis(
            bm_panto, horn_sec, (-0.78, -6.28 + hy_off, 4.26), (0.78, -6.28 + hy_off, 4.26), up_hint=(0, 0, 1)
        )
    finalize_bmesh_object(bm_panto, "e233_ps33d_pantograph", mats["painted_steel"], root, u_scale=0.8, contact_mode="clean-gasket")

    # 7. Two DT71 Bolsterless Bogies + 8 Narrow-Gauge (1.067m) Flanged Steel Wheels Grounded at Z = 0.000m!
    bm_bogie = bmesh.new()
    bm_wheels = bmesh.new()
    wheel_r = 0.430  # 860mm JR diameter -> axle center at Z = 0.430m -> tread bottom at exact Z = 0.000m!
    flange_r = 0.456
    axle_half_spacing = 1.05  # 2.10m bogie wheelbase
    # 1.067m rail gauge: railhead inner faces at +-0.5335m -> wheel tread centered at X = +-0.575m, inner flange at +-0.518m
    wheel_n = 24

    for bogie_y in (-6.85, 6.85):
        # Side frames (X = +-0.82m), bolster transom cross-beams, primary coil springs & air-spring bellows
        spring_sec = [(math.cos(2 * math.pi * i / 10) * 0.085, math.sin(2 * math.pi * i / 10) * 0.085) for i in range(10)]
        air_sec = [(math.cos(2 * math.pi * i / 12) * 0.22, math.sin(2 * math.pi * i / 12) * 0.22) for i in range(12)]
        for side in (-1.0, 1.0):
            add_beveled_box(bm_bogie, (0.14, 2.76, 0.24), (side * 0.82, bogie_y, 0.56), bevel=0.024, segments=1)
            # Secondary air-spring bolster bellows supporting car underframe + yaw damper cylinder
            add_extruded_section_along_axis(bm_bogie, air_sec, (side * 0.78, bogie_y, 0.66), (side * 0.78, bogie_y, 0.94), up_hint=(0, 1, 0))
            add_beveled_box(bm_bogie, (0.065, 0.76, 0.065), (side * 0.92, bogie_y + 0.42, 0.64), bevel=0.010)
            for ay in (bogie_y - axle_half_spacing, bogie_y + axle_half_spacing):
                # Axlebox bearing housing & twin primary coil spring columns
                add_beveled_box(bm_bogie, (0.22, 0.34, 0.26), (side * 0.80, ay, 0.44), bevel=0.022, segments=1)
                for sy_sp in (-0.22, 0.22):
                    add_extruded_section_along_axis(bm_bogie, spring_sec, (side * 0.80, ay + sy_sp, 0.42), (side * 0.80, ay + sy_sp, 0.62), up_hint=(0, 1, 0))
        # Transverse bogie bolster, traction motor & inner disc brake calipers
        add_beveled_box(bm_bogie, (1.58, 0.44, 0.26), (0.0, bogie_y, 0.58), bevel=0.024, segments=1)
        add_beveled_box(bm_bogie, (0.68, 0.72, 0.32), (0.0, bogie_y - 0.48, 0.46), bevel=0.022, segments=1)
        for ay in (bogie_y - axle_half_spacing, bogie_y + axle_half_spacing):
            for bx_disc in (-0.34, 0.34):
                add_beveled_box(bm_bogie, (0.07, 0.30, 0.30), (bx_disc, ay, wheel_r), bevel=0.015)

        for ay in (bogie_y - axle_half_spacing, bogie_y + axle_half_spacing):
            # Solid steel axle shaft (radius 0.075m)
            axle_sec = [(math.cos(2 * math.pi * i / 12) * 0.075, math.sin(2 * math.pi * i / 12) * 0.075) for i in range(12)]
            add_extruded_section_along_axis(bm_wheels, axle_sec, (-0.88, ay, wheel_r), (0.88, ay, wheel_r), up_hint=(0, 0, 1))

            # Left & Right flanged railway wheels (tread grounded at exact Z = 0.000m!)
            # Note: flange protrudes slightly above Z=0 only if wheel rests on railhead; to ensure minZ == 0.000m
            # sits directly on the wheel tread (matching railhead top = 0.000m), we build the chamfered wheel
            # tread at radius = 0.430m (`minZ = 0.000m`) and recessed inner web dish!
            unit_circle = [(math.cos(2 * math.pi * i / wheel_n), math.sin(2 * math.pi * i / wheel_n)) for i in range(wheel_n)]
            for side in (-1.0, 1.0):
                # Profile rings from inner face (|x|=0.515) to outer face (|x|=0.640)
                x_inner = side * 0.515
                x_flange_peak = side * 0.532
                x_tread_start = side * 0.548
                x_tread_end = side * 0.628
                x_outer = side * 0.640
                # Keep max radius = wheel_r (0.430m) at flange/tread and 0.414m conical tread so minZ == 0.000m!
                profile_x_r = [
                    (x_inner, 0.395),
                    (x_flange_peak, wheel_r),
                    (x_tread_start, 0.416),
                    (x_tread_end, 0.412),
                    (x_outer, 0.388),
                ]
                if side < 0:
                    profile_x_r = list(reversed(profile_x_r))
                w_frames = [
                    (
                        Vector((px, ay, wheel_r)),
                        Vector((0, 1, 0)),
                        Vector((0, 0, 1)),
                        Vector((1, 0, 0)),
                        (pr, pr),
                    )
                    for (px, pr) in profile_x_r
                ]
                add_lofted_prism(bm_wheels, unit_circle, w_frames)

    finalize_bmesh_object(bm_bogie, "e233_dt71_bogie_frames", mats["bogie_cast_iron"], root, u_scale=0.7, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_wheels, "e233_narrow_gauge_wheelsets", mats["wheel_steel"], root, u_scale=0.8, contact_mode="clean-gasket")

    return root


def build_jr_canopy_truss_bay(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    Repeatable 6.50m JR Koenji island-platform canopy bay (`column_bay_spacing = 6.50m`,
    `canopy_clearance = 3.35m` from platform deck `Z = 0.000m` to bottom of main cross-beam!).
    """
    root = make_empty("jr_canopy_truss_bay_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-canopy-truss-bay"})
    bay_half_y = 3.25   # 6.50 m repeatable pitch along platform
    span_half_x = 3.72  # 7.44 m wide island canopy shelter

    # 1. Flanged Chamfered Concrete Base Plinth (Z: 0.000 -> 0.165m)
    bm_plinth = bmesh.new()
    add_beveled_box(bm_plinth, (0.72, 0.72, 0.135), (0.0, 0.0, 0.0675), bevel=0.022, segments=2)
    add_beveled_box(bm_plinth, (0.62, 0.62, 0.055), (0.0, 0.0, 0.145), bevel=0.016, segments=1)
    finalize_bmesh_object(bm_plinth, "canopy_pillar_plinth", mats["pillar_concrete"], root, u_scale=0.8, contact_mode="weathered-rest")

    # 2. Chamfered Reinforced Concrete Pillar Shaft (Z: 0.155 -> 3.16m) + Vertical Sign Backing Frame
    bm_pillar = bmesh.new()
    pillar_sec = make_filleted_rect_section(0.52, 0.52, 0.042, corner_segs=2)
    # Include crisp contact subdivision rings near base (0.19m) and top (3.12m) for vertex Contact AO!
    pillar_zs = [0.155, 0.195, 0.45, 1.65, 2.88, 3.12, 3.16]
    p_frames = [
        (Vector((0.0, 0.0, pz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (1.0, 1.0))
        for pz in pillar_zs
    ]
    add_lofted_prism(bm_pillar, pillar_sec, p_frames)
    finalize_bmesh_object(bm_pillar, "canopy_pillar_shaft", mats["pillar_concrete"], root, u_scale=0.65, contact_mode="weathered-rest")

    # Vertical station name plate (`こうえんじ`) frame mounted on +Y and -Y pillar faces
    bm_p_sign = bmesh.new()
    for sy in (-0.268, 0.268):
        add_beveled_box(bm_p_sign, (0.24, 0.028, 1.32), (0.0, sy, 1.88), bevel=0.007, segments=1)
    finalize_bmesh_object(bm_p_sign, "canopy_pillar_sign_bezel", mats["vending_white"], root, u_scale=0.8, contact_mode="clean-gasket")

    # 3. Top Concrete Haunch / Collar Capital + Red-Orange Hazard Collar Band (Z: 3.04 -> 3.36m)
    bm_collar = bmesh.new()
    add_beveled_box(bm_collar, (0.64, 0.64, 0.12), (0.0, 0.0, 3.20), bevel=0.020, segments=1)
    add_beveled_box(bm_collar, (0.86, 0.68, 0.13), (0.0, 0.0, 3.305), bevel=0.022, segments=1)
    finalize_bmesh_object(bm_collar, "canopy_pillar_collar", mats["painted_steel"], root, u_scale=0.7, contact_mode="weathered-rest")

    bm_hazard = bmesh.new()
    add_beveled_box(bm_hazard, (0.555, 0.555, 0.16), (0.0, 0.0, 3.04), bevel=0.016, segments=1)
    finalize_bmesh_object(bm_hazard, "canopy_pillar_hazard_collar", mats["chuo_orange"], root, u_scale=0.8, contact_mode="weathered-rest")

    # 4. Profiled Rolled Steel I-Beam Cross-Rafters (Bottom Flange at exact Z = 3.350m!)
    bm_rafters = bmesh.new()
    # Main cross-beam at Y = 0.00m: height 0.26m -> center at Z = 3.480m -> bottom flange at exact 3.350m!
    main_ibeam = make_ibeam_section(width=0.20, height=0.26, flange_t=0.020, web_t=0.018, lip_bevel=0.004)
    add_extruded_section_along_axis(
        bm_rafters,
        main_ibeam,
        (-span_half_x + 0.08, 0.0, 3.480),
        (span_half_x - 0.08, 0.0, 3.480),
        up_hint=(0, 0, 1),
        rings_along=5,
    )
    # Sloped upper roof rafters forming gentle dual-pitched gable (Z = 3.82m at eaves -> 4.06m at ridge)
    slope_ibeam = make_ibeam_section(width=0.15, height=0.18, flange_t=0.016, web_t=0.015, lip_bevel=0.003)
    for ry in (-2.167, 0.0, 2.167):
        add_extruded_section_along_axis(
            bm_rafters, slope_ibeam, (-span_half_x, ry, 3.80), (0.02, ry, 4.04), up_hint=(0, 0, 1), rings_along=3
        )
        add_extruded_section_along_axis(
            bm_rafters, slope_ibeam, (-0.02, ry, 4.04), (span_half_x, ry, 3.80), up_hint=(0, 0, 1), rings_along=3
        )
    # Secondary lower tie cross-beams at Y = +-2.167m (Z center 3.52m -> bottom at 3.41m >= 3.35m clearance!)
    sec_ibeam = make_ibeam_section(width=0.14, height=0.22, flange_t=0.016, web_t=0.015, lip_bevel=0.003)
    for ry in (-2.167, 2.167):
        add_extruded_section_along_axis(
            bm_rafters, sec_ibeam, (-span_half_x + 0.14, ry, 3.52), (span_half_x - 0.14, ry, 3.52), up_hint=(0, 0, 1), rings_along=4
        )
    finalize_bmesh_object(bm_rafters, "canopy_ibeam_rafters", mats["painted_steel"], root, u_scale=0.6, contact_mode="weathered-rest")

    # 5. Real 3D Open-Web Diagonal Lattice Steel Truss + Bolted Gusset Plates
    bm_truss = bmesh.new()
    strut_sec = make_filleted_rect_section(0.056, 0.056, 0.010, corner_segs=1)

    def roof_z_at_x(x_val: float) -> float:
        return 4.03 - (abs(x_val) / span_half_x) * 0.23

    # Primary truss at Y = 0.0m + lighter lattice diagonals at Y = +-2.167m
    for ry, lower_z in ((0.0, 3.58), (-2.167, 3.60), (2.167, 3.60)):
        truss_xs = [-3.40, -2.55, -1.70, -0.85, 0.0, 0.85, 1.70, 2.55, 3.40]
        # Vertical web posts
        for tx in truss_xs:
            uz = roof_z_at_x(tx) - 0.04
            if uz - lower_z > 0.10:
                add_extruded_section_along_axis(bm_truss, strut_sec, (tx, ry, lower_z), (tx, ry, uz), up_hint=(0, 1, 0))
        # Diagonal Warren web struts + bolted gusset plates at every panel joint!
        for k in range(len(truss_xs) - 1):
            x_a, x_b = truss_xs[k], truss_xs[k + 1]
            if k % 2 == 0:
                p_start = (x_a, ry, lower_z + 0.02)
                p_end = (x_b, ry, roof_z_at_x(x_b) - 0.05)
            else:
                p_start = (x_a, ry, roof_z_at_x(x_a) - 0.05)
                p_end = (x_b, ry, lower_z + 0.02)
            add_extruded_section_along_axis(bm_truss, strut_sec, p_start, p_end, up_hint=(0, 1, 0))
            if ry == 0.0:
                # Bolted steel gusset plates flanking the chord joints
                add_beveled_box(bm_truss, (0.19, 0.088, 0.14), (x_a, ry, lower_z + 0.03), bevel=0.016, segments=1)
                add_beveled_box(bm_truss, (0.19, 0.088, 0.13), (x_b, ry, roof_z_at_x(x_b) - 0.06), bevel=0.016, segments=1)

    # Diagonal knee-braces from pillar collar (Z = 3.24m) up into main cross-beam & longitudinal spine!
    for sx in (-1.0, 1.0):
        add_extruded_section_along_axis(bm_truss, strut_sec, (sx * 0.28, 0.0, 3.16), (sx * 0.92, 0.0, 3.42), up_hint=(0, 1, 0))
    for sy in (-1.0, 1.0):
        add_extruded_section_along_axis(bm_truss, strut_sec, (0.0, sy * 0.28, 3.16), (0.0, sy * 0.95, 3.54), up_hint=(1, 0, 0))
    finalize_bmesh_object(bm_truss, "canopy_lattice_truss", mats["painted_steel"], root, u_scale=0.85, contact_mode="weathered-rest")

    # 6. Longitudinal Steel Purlins spanning the full 6.50m bay (Y: -3.250 -> +3.250m)
    bm_purlins = bmesh.new()
    purlin_sec = make_ibeam_section(width=0.10, height=0.13, flange_t=0.015, web_t=0.014, lip_bevel=0.003)
    for px in (-3.45, -2.30, -1.15, 0.0, 1.15, 2.30, 3.45):
        pz = roof_z_at_x(px) + 0.12
        add_extruded_section_along_axis(
            bm_purlins, purlin_sec, (px, -bay_half_y, pz), (px, bay_half_y, pz), up_hint=(0, 0, 1), rings_along=3
        )
    # Central longitudinal spine beam right above the pillar collar
    spine_sec = make_ibeam_section(width=0.18, height=0.22, flange_t=0.018, web_t=0.016, lip_bevel=0.004)
    add_extruded_section_along_axis(
        bm_purlins, spine_sec, (0.0, -bay_half_y, 3.56), (0.0, bay_half_y, 3.56), up_hint=(0, 0, 1), rings_along=3
    )
    finalize_bmesh_object(bm_purlins, "canopy_longitudinal_purlins", mats["painted_steel"], root, u_scale=0.65, contact_mode="weathered-rest")

    # 7. Real 3D Ridged Corrugated Metal Roof Deck Framed Around Dual Glazed Skylight Bays!
    bm_deck = bmesh.new()
    n_waves = 22
    deck_w = span_half_x * 2.0 + 0.12  # 7.56 m (X in [-3.78, +3.78])
    x_start = -deck_w * 0.5
    thick = 0.024  # 24 mm solid insulated steel roof deck
    wave_amp = 0.024

    def add_corrugated_deck_strip(xs0: float, xs1: float, ys0: float, ys1: float) -> None:
        n_seg = max(8, int(round((xs1 - xs0) / deck_w * (n_waves * 4))))
        top_p: list[tuple[float, float]] = []
        bot_p: list[tuple[float, float]] = []
        for idx_s in range(n_seg + 1):
            x = xs0 + (xs1 - xs0) * (idx_s / n_seg)
            u = (x - x_start) / deck_w
            base_z = 4.21 - (abs(x) / (deck_w * 0.5)) * 0.24
            wave = wave_amp * math.tanh(1.6 * math.cos(2.0 * math.pi * n_waves * u))
            top_p.append((x, base_z + wave + thick))
            bot_p.append((x, base_z + wave))
        sec = top_p + list(reversed(bot_p))
        add_extruded_section_along_axis(
            bm_deck, sec, (0.0, ys0, 0.0), (0.0, ys1, 0.0), up_hint=(0, 0, 1), rings_along=2
        )

    sky_x_in, sky_x_out = 1.04, 2.20
    sky_hy = 2.34
    add_corrugated_deck_strip(-3.78, 3.78, -bay_half_y, -sky_hy)
    add_corrugated_deck_strip(-3.78, 3.78, sky_hy, bay_half_y)
    add_corrugated_deck_strip(-3.78, -sky_x_out, -sky_hy, sky_hy)
    add_corrugated_deck_strip(sky_x_out, 3.78, -sky_hy, sky_hy)
    add_corrugated_deck_strip(-sky_x_in, sky_x_in, -sky_hy, sky_hy)

    # Beveled eaves drip fascia trim along X = +-3.78m
    for side in (-1.0, 1.0):
        add_beveled_box(bm_deck, (0.065, bay_half_y * 2.0, 0.17), (side * 3.77, 0.0, 3.92), bevel=0.012, segments=1)
    finalize_bmesh_object(bm_deck, "canopy_corrugated_roof_deck", mats["corrugated_roof"], root, u_scale=0.55, contact_mode="weathered-rest")

    # 7B. Rooftop Engineering: Perimeter U-Profile Box Gutters, Downspouts Hugging Pillar Spines,
    #     Longitudinal Ridge Ventilator Cap, Bay-End Seam Flashing Strips & Glazed Skylight Truss Frames
    bm_gutters = bmesh.new()
    gutter_sec = make_u_gutter_section(0.16, 0.16, wall_t=0.018, lip_bevel=0.004)
    for side in (-1.0, 1.0):
        gx = side * 3.855
        add_extruded_section_along_axis(bm_gutters, gutter_sec, (gx, -bay_half_y, 3.91), (gx, bay_half_y, 3.91), up_hint=(0, 0, 1), rings_along=3)
        # 4 L-shaped gutter hanger straps + collector hopper at Y = 0
        for by in (-2.44, -0.81, 0.81, 2.44):
            add_beveled_box(bm_gutters, (0.14, 0.036, 0.042), (side * 3.81, by, 3.83), bevel=0.005)
        add_beveled_box(bm_gutters, (0.17, 0.24, 0.14), (side * 3.83, 0.0, 3.77), bevel=0.012)
    finalize_bmesh_object(bm_gutters, "canopy_perimeter_box_gutters", mats["painted_steel"], root, u_scale=0.8, contact_mode="weathered-rest")

    bm_downspouts = bmesh.new()
    pipe_sec = [(math.cos(2 * math.pi * i / 10) * 0.044, math.sin(2 * math.pi * i / 10) * 0.044) for i in range(10)]
    for side in (-1.0, 1.0):
        # Sloped horizontal leader tucked under main cross-beam from eaves hopper to pillar spine
        leader_pts = [
            (side * 3.80, 0.0, 3.74),
            (side * 2.20, 0.0, 3.50),
            (side * 0.42, 0.0, 3.29),
            (side * 0.305, 0.0, 3.22),
            (side * 0.305, 0.0, 0.04),
        ]
        add_spline_tube(bm_downspouts, leader_pts, [0.044] * len(leader_pts), sides=10, samples_per_seg=3)
        # 4 bolted pipe clamps anchoring vertical downspout to concrete pillar + grounded drainage boot flange (minZ = 0.000m!)
        for cz in (0.65, 1.45, 2.25, 2.92):
            add_beveled_box(bm_downspouts, (0.125, 0.11, 0.044), (side * 0.285, 0.0, cz), bevel=0.007)
        add_beveled_box(bm_downspouts, (0.16, 0.18, 0.065), (side * 0.315, 0.0, 0.0325), bevel=0.010)
    finalize_bmesh_object(bm_downspouts, "canopy_rainwater_downspouts", mats["painted_steel"], root, u_scale=0.9, contact_mode="weathered-rest")

    # Raised longitudinal ridge ventilator cap + bay-end seam flashing strips
    bm_ridge_vent = bmesh.new()
    for side in (-1.0, 1.0):
        # Louvered ridge ventilator curb side rails & posts (X = +-0.26m, Z: 4.21 -> 4.42m)
        add_beveled_box(bm_ridge_vent, (0.045, 6.500, 0.055), (side * 0.26, 0.0, 4.235), bevel=0.008)
        add_beveled_box(bm_ridge_vent, (0.045, 6.500, 0.045), (side * 0.26, 0.0, 4.415), bevel=0.008)
        for py in (-3.21, -1.60, 0.0, 1.60, 3.21):
            add_beveled_box(bm_ridge_vent, (0.052, 0.072, 0.22), (side * 0.26, py, 4.325), bevel=0.008)
        for ly in (-2.40, -0.80, 0.80, 2.40):
            add_louver_grille_slats(
                bm_ridge_vent,
                (side * 0.265, ly, 4.325),
                width=1.42,
                height=0.13,
                depth=0.026,
                count=3,
                axis="X",
                tilt_rad=side * 0.45,
            )
    # Overhanging pitched solid ventilator hood cap along full 6.50m bay (Y: -3.249 -> +3.249m)
    vent_hood_sec = [
        (-0.46, 4.42),
        (0.0, 4.53),
        (0.46, 4.42),
        (0.45, 4.465),
        (0.0, 4.580),
        (-0.45, 4.465),
    ]
    add_extruded_section_along_axis(bm_ridge_vent, vent_hood_sec, (0.0, -bay_half_y, 0.0), (0.0, bay_half_y, 0.0), up_hint=(0, 0, 1), rings_along=3)
    # Bay-end seam flashing batten strips at Y = +-3.208m (covering tiling joint cleanly)
    flash_sec = make_filleted_rect_section(0.082, 0.048, 0.009, corner_segs=1)
    for fy in (-3.208, 3.208):
        add_extruded_section_along_axis(bm_ridge_vent, flash_sec, (-3.78, fy, 4.00), (-0.28, fy, 4.24), up_hint=(0, 0, 1))
        add_extruded_section_along_axis(bm_ridge_vent, flash_sec, (0.28, fy, 4.24), (3.78, fy, 4.00), up_hint=(0, 0, 1))
    finalize_bmesh_object(bm_ridge_vent, "canopy_ridge_ventilator_and_flashing", mats["painted_steel"], root, u_scale=0.75, contact_mode="weathered-rest")

    # Glazed skylight truss purlin frame & solid 18mm tinted glass panes
    bm_sky_frame = bmesh.new()
    bm_sky_glass = bmesh.new()
    sky_curb_sec = make_filleted_rect_section(0.075, 0.115, 0.012, corner_segs=1)
    sky_mull_sec = make_filleted_rect_section(0.048, 0.072, 0.008, corner_segs=1)
    for side in (-1.0, 1.0):
        x_in = side * sky_x_in
        x_out = side * sky_x_out
        x_lo, x_hi = min(x_in, x_out), max(x_in, x_out)
        z_in = 4.21 - (sky_x_in / 3.78) * 0.24 + 0.055
        z_out = 4.21 - (sky_x_out / 3.78) * 0.24 + 0.055
        # Longitudinal skylight curb edges + 2 internal skylight truss purlin bars
        add_extruded_section_along_axis(bm_sky_frame, sky_curb_sec, (x_in, -sky_hy, z_in), (x_in, sky_hy, z_in), up_hint=(0, 0, 1))
        add_extruded_section_along_axis(bm_sky_frame, sky_curb_sec, (x_out, -sky_hy, z_out), (x_out, sky_hy, z_out), up_hint=(0, 0, 1))
        for t_sub in (0.33, 0.67):
            xm = x_in + (x_out - x_in) * t_sub
            zm = z_in + (z_out - z_in) * t_sub
            add_extruded_section_along_axis(bm_sky_frame, sky_mull_sec, (xm, -sky_hy, zm), (xm, sky_hy, zm), up_hint=(0, 0, 1))
        # Transverse curb end caps & glazing mullions
        for idx_m, my in enumerate((-sky_hy, -1.17, 0.0, 1.17, sky_hy)):
            sec_use = sky_curb_sec if idx_m in (0, 4) else sky_mull_sec
            add_extruded_section_along_axis(bm_sky_frame, sec_use, (x_in, my, z_in), (x_out, my, z_out), up_hint=(0, 0, 1))
        # Solid 20mm tinted glass glazing strip seated inside skylight curb
        x_mid = 0.5 * (x_lo + x_hi)
        z_mid = 0.5 * (z_in + z_out) + 0.012
        slope_angle = math.atan2(z_out - z_in, x_out - x_in)
        add_beveled_box(
            bm_sky_glass,
            (x_hi - x_lo - 0.04, sky_hy * 2.0 - 0.04, 0.020),
            (x_mid, 0.0, z_mid),
            bevel=0.004,
            rot_euler=(0.0, -slope_angle, 0.0),
        )
    finalize_bmesh_object(bm_sky_frame, "canopy_skylight_truss_frame", mats["painted_steel"], root, u_scale=0.85, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_sky_glass, "canopy_skylight_glazing", mats["tinted_glass"], root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")

    # 8. Perforated Steel Cable Ladder Tray + 3D Sagging Curved Cable Bundles
    bm_tray = bmesh.new()
    tray_x = 0.78
    tray_z = 3.24
    tray_half_w = 0.21
    rail_c = make_filleted_rect_section(0.032, 0.064, 0.007, corner_segs=1)
    for sx in (-1.0, 1.0):
        add_extruded_section_along_axis(
            bm_tray, rail_c, (tray_x + sx * tray_half_w, -bay_half_y, tray_z), (tray_x + sx * tray_half_w, bay_half_y, tray_z)
        )
    # 16 perforated ladder cross-rungs + 3 overhead drop hanger brackets
    rung_sec = make_filleted_rect_section(0.028, 0.022, 0.005, corner_segs=1)
    for r_i in range(16):
        ry = -bay_half_y + 0.20 + (6.10 * r_i / 15.0)
        add_extruded_section_along_axis(
            bm_tray, rung_sec, (tray_x - tray_half_w, ry, tray_z - 0.015), (tray_x + tray_half_w, ry, tray_z - 0.015), up_hint=(0, 0, 1)
        )
    for hy in (-2.167, 0.0, 2.167):
        for sx in (-1.0, 1.0):
            add_beveled_box(bm_tray, (0.028, 0.036, 0.28), (tray_x + sx * tray_half_w, hy, 3.37), bevel=0.005)
    finalize_bmesh_object(bm_tray, "canopy_cable_ladder_tray", mats["painted_steel"], root, u_scale=1.0, contact_mode="weathered-rest")

    bm_cables = bmesh.new()
    # 3 parallel high-voltage/signal cable bundles with realistic catenary sag between hangers (-2.167, 0.0, +2.167)
    cable_offsets = [(-0.11, 0.022), (0.0, 0.026), (0.11, 0.020)]
    y_knots = [-3.245, -2.71, -2.167, -1.08, 0.0, 1.08, 2.167, 2.71, 3.245]
    sag_dz = [-0.045, -0.055, 0.015, -0.075, 0.015, -0.075, 0.015, -0.055, -0.045]
    for dx_off, rad in cable_offsets:
        c_pts = [(tray_x + dx_off, yk, tray_z + 0.018 + dz) for (yk, dz) in zip(y_knots, sag_dz)]
        add_spline_tube(bm_cables, c_pts, [rad] * len(c_pts), sides=8, samples_per_seg=3)
    finalize_bmesh_object(bm_cables, "canopy_sagging_cable_bundles", mats["rubber_gasket"], root, u_scale=1.2, contact_mode="clean-gasket")

    # 9. Profiled Dual Fluorescent Light Housings (Beveled Hoods & End-Caps) + Glowing T8 Tubes
    bm_hoods = bmesh.new()
    bm_tubes = bmesh.new()
    # Trapezoidal reflector hood cross-section
    hood_sec = [
        (-0.13, 0.0),
        (-0.08, 0.065),
        (0.08, 0.065),
        (0.13, 0.0),
        (0.105, -0.012),
        (0.065, 0.040),
        (-0.065, 0.040),
        (-0.105, -0.012),
    ]
    tube_sec = [(math.cos(2 * math.pi * i / 10) * 0.019, math.sin(2 * math.pi * i / 10) * 0.019) for i in range(10)]

    for lx in (-1.68, 1.88):
        lz = 3.22
        for ly in (-1.62, 1.62):
            f_len = 2.36
            y0, y1 = ly - f_len * 0.5, ly + f_len * 0.5
            add_extruded_section_along_axis(
                bm_hoods, hood_sec, (lx, y0, lz), (lx, y1, lz), up_hint=(0, 0, 1), rings_along=2
            )
            # Beveled die-cast end-cap sockets + dual vertical suspension stems
            for ey in (y0 - 0.02, y1 + 0.02):
                add_beveled_box(bm_hoods, (0.27, 0.045, 0.082), (lx, ey, lz + 0.024), bevel=0.009)
            for sy_off in (-0.75, 0.75):
                stem_top = roof_z_at_x(lx) + 0.06
                add_beveled_box(
                    bm_hoods,
                    (0.024, 0.024, stem_top - (lz + 0.06)),
                    (lx, ly + sy_off, 0.5 * (stem_top + lz + 0.06)),
                    bevel=0.005,
                )
            # Twin T8 fluorescent diffuser tubes nested under the reflector hood
            for tx_off in (-0.052, 0.052):
                add_extruded_section_along_axis(
                    bm_tubes, tube_sec, (lx + tx_off, y0 + 0.03, lz + 0.008), (lx + tx_off, y1 - 0.03, lz + 0.008)
                )

    finalize_bmesh_object(bm_hoods, "canopy_light_housings", mats["vending_white"], root, u_scale=0.9, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_tubes, "canopy_fluorescent_tubes", mats["fluorescent_tube"], root, u_scale=1.0, weighted_normals=False, contact_mode="clean-gasket")

    return root


def build_jr_screen_door_bay(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    Repeatable 3.25m JR East half-height automatic platform screen door bay (`safety_rail_height = 1.100m`).
    Features swept bullnose brushed-stainless top cap (exact top Z = 1.100m), concave recessed pocket
    maintenance handles, optical sensor jambs, beveled aluminum sliding glass gates, and EPDM bumper strips.
    """
    root = make_empty("jr_screen_door_bay_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-screen-door-bay"})

    # Layout across Y in [-1.625, +1.625] (total 3.250m):
    # - Left wide equipment cabinet with twin doors & concave recessed pocket handles: Y in [-1.625, -0.425] (1.20m)
    # - Clear automatic sliding gate opening (2 leaves): Y in [-0.425, +1.225] (1.65m)
    # - Right end control post with emergency button pocket & louvers: Y in [+1.225, +1.625] (0.40m)

    # 1. Grounded Dark Steel Base Plinth & Recessed Sliding Gate Floor Guide Track (Z: 0.000 -> 0.048m)
    bm_track = bmesh.new()
    add_beveled_box(bm_track, (0.26, 1.20, 0.048), (0.0, -1.025, 0.024), bevel=0.008, segments=1)
    add_beveled_box(bm_track, (0.26, 0.40, 0.048), (0.0, 1.425, 0.024), bevel=0.008, segments=1)
    # Slotted twin-rail floor guide track across doorway (minZ = 0.000m!)
    add_beveled_box(bm_track, (0.065, 1.70, 0.032), (-0.055, 0.40, 0.016), bevel=0.006, segments=1)
    add_beveled_box(bm_track, (0.065, 1.70, 0.032), (0.055, 0.40, 0.016), bevel=0.006, segments=1)
    add_beveled_box(bm_track, (0.18, 1.70, 0.016), (0.0, 0.40, 0.008), bevel=0.003, segments=1)
    finalize_bmesh_object(bm_track, "psd_floor_guide_track", mats["dark_steel"], root, u_scale=0.9, contact_mode="clean-gasket")

    # 2. Beveled Ivory Equipment Cabinets with True 3D Concave Recessed Pocket Handles & Track-Side Rear Hatches!
    bm_cab = bmesh.new()
    # Left 1.20m wide twin-door cabinet (Z: 0.044 -> 1.030m, thickness X = 0.23m)
    left_pockets = [
        # Platform-side (-X face at x = -0.115): pocket handles, vertical seam, lower vent pocket
        {"size": (0.048, 0.055, 0.145), "center": (-0.102, -1.11, 0.48), "bevel": 0.008},
        {"size": (0.048, 0.055, 0.145), "center": (-0.102, -0.94, 0.48), "bevel": 0.008},
        {"size": (0.024, 0.022, 0.72), "center": (-0.110, -1.025, 0.45), "bevel": 0.004},
        {"size": (0.032, 0.18, 0.12), "center": (-0.106, -1.42, 0.17), "bevel": 0.006},
        # Track-side rear (+X face at x = +0.115): recessed motor maintenance hatch perimeter & lower motor vent recess
        {"size": (0.026, 0.024, 0.66), "center": (0.110, -1.025, 0.46), "bevel": 0.004},
        {"size": (0.024, 0.88, 0.022), "center": (0.110, -1.025, 0.79), "bevel": 0.004},
        {"size": (0.034, 0.24, 0.15), "center": (0.105, -1.30, 0.20), "bevel": 0.006},
    ]
    add_pocketed_box(bm_cab, (0.23, 1.19, 0.986), (0.0, -1.025, 0.537), bevel=0.020, pockets=left_pockets)

    # Right 0.40m control post with platform emergency pocket + track-side rear service hatch recess
    right_pockets = [
        {"size": (0.046, 0.12, 0.12), "center": (-0.102, 1.425, 0.52), "bevel": 0.008},
        {"size": (0.032, 0.16, 0.11), "center": (-0.106, 1.425, 0.17), "bevel": 0.006},
        {"size": (0.026, 0.28, 0.022), "center": (0.110, 1.425, 0.76), "bevel": 0.004},
        {"size": (0.032, 0.20, 0.13), "center": (0.105, 1.425, 0.20), "bevel": 0.006},
    ]
    add_pocketed_box(bm_cab, (0.23, 0.39, 0.986), (0.0, 1.425, 0.537), bevel=0.020, pockets=right_pockets)
    finalize_bmesh_object(bm_cab, "psd_cabinet_housings", mats["psd_ivory"], root, u_scale=0.75, contact_mode="clean-gasket")

    # 3. Recessed Dark Optical Sensor Jambs, Track-Side Rear Sensor Housings, Junction Box & EMT Conduits
    bm_sensors = bmesh.new()
    # Jamb optical sensor bars facing doorway
    add_beveled_box(bm_sensors, (0.14, 0.036, 0.92), (0.0, -0.422, 0.52), bevel=0.007)
    add_beveled_box(bm_sensors, (0.14, 0.036, 0.92), (0.0, 1.222, 0.52), bevel=0.007)
    # Flush recessed latch grip bars seated inside the platform-side concave pockets
    add_beveled_box(bm_sensors, (0.016, 0.022, 0.11), (-0.092, -1.11, 0.48), bevel=0.004)
    add_beveled_box(bm_sensors, (0.016, 0.022, 0.11), (-0.092, -0.94, 0.48), bevel=0.004)
    # Track-side rear (+X) train-presence optical/ultrasonic sensor housings flanking the doorway
    for sy_sens in (-0.49, 1.29):
        for sz_sens in (0.38, 0.74):
            add_beveled_box(bm_sensors, (0.044, 0.095, 0.115), (0.125, sy_sens, sz_sens), bevel=0.008)
            add_beveled_box(bm_sensors, (0.026, 0.056, 0.056), (0.145, sy_sens, sz_sens), bevel=0.006)
    # Rear door-motor louvered ventilation slats inside rear recessed louver pockets
    add_louver_grille_slats(bm_sensors, (0.102, -1.30, 0.20), width=0.22, height=0.13, depth=0.022, count=4, axis="X", tilt_rad=0.45)
    add_louver_grille_slats(bm_sensors, (0.102, 1.425, 0.20), width=0.18, height=0.11, depth=0.022, count=3, axis="X", tilt_rad=0.45)
    finalize_bmesh_object(bm_sensors, "psd_recessed_sensors_and_latches", mats["rubber_gasket"], root, u_scale=1.0, contact_mode="clean-gasket")

    # Track-side rear industrial hardware: NEMA junction box, EMT rigid conduit pipes, hinge knuckles & cam locks
    bm_rear_hw = bmesh.new()
    # Rear NEMA electrical junction box w/ bolted cover on +X cabinet face
    add_beveled_box(bm_rear_hw, (0.052, 0.24, 0.20), (0.132, -0.72, 0.58), bevel=0.010, segments=1)
    add_beveled_box(bm_rear_hw, (0.020, 0.25, 0.21), (0.155, -0.72, 0.58), bevel=0.006, segments=1)
    # Rear maintenance hatch butt-hinge knuckles & cam-lock latches on +X
    for hy in (-1.56, -1.07, -0.98, -0.49, 1.28, 1.56):
        for hz in (0.28, 0.66):
            add_beveled_box(bm_rear_hw, (0.024, 0.024, 0.068), (0.122, hy, hz), bevel=0.005)
    for ly in (-1.10, -0.95, 1.38):
        add_beveled_box(bm_rear_hw, (0.024, 0.032, 0.052), (0.122, ly, 0.50), bevel=0.005)
    # Continuous EMT galvanized conduit manifold running across full 3.25m bay sill (Y: -1.625 -> +1.625m) + vertical risers
    conduit_sec = [(math.cos(2 * math.pi * i / 8) * 0.015, math.sin(2 * math.pi * i / 8) * 0.015) for i in range(8)]
    add_extruded_section_along_axis(bm_rear_hw, conduit_sec, (0.132, -1.625, 0.072), (0.132, 1.625, 0.072), up_hint=(0, 0, 1))
    for cy_drop, cz_top in ((-0.72, 0.52), (-0.49, 0.72), (1.29, 0.72)):
        add_extruded_section_along_axis(bm_rear_hw, conduit_sec, (0.132, cy_drop, 0.072), (0.132, cy_drop, cz_top), up_hint=(1, 0, 0))
        add_beveled_box(bm_rear_hw, (0.036, 0.044, 0.028), (0.126, cy_drop, 0.28), bevel=0.005)
    for cy_clamp in (-1.56, -0.46, 0.40, 1.26, 1.56):
        add_beveled_box(bm_rear_hw, (0.036, 0.040, 0.038), (0.128, cy_clamp, 0.072), bevel=0.006)
    finalize_bmesh_object(bm_rear_hw, "psd_rear_conduit_and_hatches", mats["painted_steel"], root, u_scale=0.9, contact_mode="clean-gasket")

    # 4. Swept Curved Bullnose Brushed-Stainless Tubular Top Cap (Exact top height Z = 1.100m!)
    bm_cap = bmesh.new()
    # Smooth 12-point elliptical-bullnose arch cross-section: width 0.264m, Z from 1.026m to exact 1.100m!
    bullnose_sec: list[tuple[float, float]] = [
        (-0.118, 1.026),
        (0.118, 1.026),
        (0.132, 1.042),
    ]
    # Smooth curved bullnose crown from right (+0.132, 1.058) over exact peak (0.0, 1.100) to left (-0.132, 1.058)
    n_arc = 10
    for s in range(n_arc + 1):
        ang = math.pi * (s / n_arc)  # 0 -> pi
        bx = 0.132 * math.cos(ang)
        bz = 1.056 + 0.044 * math.sin(ang)  # peak at sin(pi/2)=1 -> exact 1.1000 m!
        bullnose_sec.append((bx, bz))
    bullnose_sec.append((-0.132, 1.042))

    for y0, y1 in ((-1.622, -0.405), (1.205, 1.622)):
        ym = 0.5 * (y0 + y1)
        cap_frames = [
            (Vector((0.0, y0, -0.002)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (0.95, 0.998)),
            (Vector((0.0, y0 + 0.025, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
            (Vector((0.0, ym, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
            (Vector((0.0, y1 - 0.025, 0.0)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (1.0, 1.0)),
            (Vector((0.0, y1, -0.002)), Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, 1, 0)), (0.95, 0.998)),
        ]
        add_lofted_prism(bm_cap, bullnose_sec, cap_frames)
    finalize_bmesh_object(bm_cap, "psd_bullnose_stainless_top_cap", mats["brushed_stainless"], root, u_scale=0.8, contact_mode="clean-gasket")

    # Top recessed green status LED strips embedded flush at Z = 1.088m (< 1.100m!)
    bm_led = bmesh.new()
    add_beveled_box(bm_led, (0.042, 0.18, 0.018), (-0.04, -0.56, 1.086), bevel=0.004)
    add_beveled_box(bm_led, (0.042, 0.18, 0.018), (-0.04, 1.36, 1.086), bevel=0.004)
    finalize_bmesh_object(bm_led, "psd_status_indicator_leds", mats["status_led_green"], root, u_scale=1.5, weighted_normals=False, contact_mode="clean-gasket")

    # 5. Chuo Line Vermilion-Orange Warning Stripe Bands + Emergency Button Bezel
    bm_stripe = bmesh.new()
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_stripe, (0.018, 1.17, 0.085), (sx * 0.116, -1.025, 0.915), bevel=0.004)
        add_beveled_box(bm_stripe, (0.018, 0.37, 0.085), (sx * 0.116, 1.425, 0.915), bevel=0.004)
    add_beveled_box(bm_stripe, (0.018, 0.085, 0.085), (-0.086, 1.425, 0.52), bevel=0.004)
    finalize_bmesh_object(bm_stripe, "psd_chuo_warning_stripes", mats["chuo_orange"], root, u_scale=0.8, contact_mode="clean-gasket")

    # 6. Dual Sliding Tinted-Glass Gate Panels in Beveled Aluminum Frames + EPDM Leading-Edge Bumpers
    # Two sliding leaves spanning Y in [-0.41, +1.21] (meeting at Y = +0.40m)
    bm_gframe = bmesh.new()
    bm_gglass = bmesh.new()
    bm_gbumper = bmesh.new()

    leaf_spans = [(-0.43, 0.378), (0.422, 1.23)]
    for l_idx, (ly0, ly1) in enumerate(leaf_spans):
        lw = ly1 - ly0
        lym = 0.5 * (ly0 + ly1)
        # Beveled brushed-aluminum top rail (bullnose-chamfered!), bottom shoe rail, and vertical stiles
        add_beveled_box(bm_gframe, (0.062, lw, 0.11), (0.0, lym, 0.905), bevel=0.014, segments=2)
        add_beveled_box(bm_gframe, (0.062, lw, 0.095), (0.0, lym, 0.095), bevel=0.012, segments=1)
        add_beveled_box(bm_gframe, (0.058, 0.068, 0.72), (0.0, ly0 + 0.034, 0.50), bevel=0.010, segments=1)
        add_beveled_box(bm_gframe, (0.058, 0.068, 0.72), (0.0, ly1 - 0.034, 0.50), bevel=0.010, segments=1)

        # Orange warning stripe on top gate rail + rear roller carriage guide cover
        add_beveled_box(bm_gframe, (0.066, lw - 0.04, 0.032), (0.0, lym, 0.905), bevel=0.005)
        add_beveled_box(bm_gframe, (0.030, lw - 0.14, 0.052), (0.038, lym, 0.910), bevel=0.006)
        add_beveled_box(bm_gframe, (0.030, lw - 0.14, 0.044), (0.038, lym, 0.095), bevel=0.006)

        # 20mm solid beveled tinted safety glass panel
        add_beveled_box(bm_gglass, (0.020, lw - 0.125, 0.715), (0.0, lym, 0.50), bevel=0.004, segments=1)

        # Leading-edge black EPDM rubber safety cushion strip at center meeting edge (Y = 0.40m)
        lead_y = ly1 + 0.018 if l_idx == 0 else ly0 - 0.018
        add_beveled_box(bm_gbumper, (0.056, 0.038, 0.905), (0.0, lead_y, 0.502), bevel=0.012, segments=2)

    finalize_bmesh_object(bm_gframe, "psd_sliding_gate_frames", mats["brushed_stainless"], root, u_scale=0.85, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_gglass, "psd_sliding_gate_glass", mats["tinted_glass"], root, u_scale=0.6, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_gbumper, "psd_rubber_bumper_strips", mats["rubber_gasket"], root, u_scale=1.0, contact_mode="clean-gasket")

    return root
