"""
Operational (`018`) & Post-Apocalyptic Ruined/Organic (`017`) Hero Prop Builders:
  4. `jr-props-clean.glb`  (Vending machine w/ 3D cans, recycling bin, bench, Koenji lightbox, folded umbrella, catenary mast)
  5. `jr-props-ruined.glb` (Crushed vending machine, battered bin, broken hanging sign, fractured rebar slabs, gnarled tree, 3D vines)
"""

from __future__ import annotations

import math
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

from kit_builders_core import (
    add_beveled_box,
    add_extruded_section_along_axis,
    add_lathed_insulator,
    add_lofted_prism,
    add_louver_grille_slats,
    add_pocketed_box,
    add_spline_tube,
    finalize_bmesh_object,
    make_empty,
    make_filleted_rect_section,
)


def _shift_bmesh_ground_zero(bm: bmesh.types.BMesh, target_min_z: float = 0.0) -> None:
    if not bm.verts:
        return
    min_z = min(v.co.z for v in bm.verts)
    dz = target_min_z - min_z
    if abs(dz) > 1e-6:
        for v in bm.verts:
            v.co.z += dz


def _add_drink_can(
    bm_body: bmesh.types.BMesh,
    bm_top: bmesh.types.BMesh,
    center: tuple[float, float, float],
    radius: float = 0.031,
    height: float = 0.122,
    rot_euler: tuple[float, float, float] | None = None,
) -> None:
    """Beveled 10-sided 3D beverage can with tapered neck rim & metallic pull-tab lid."""
    n = 10
    unit = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
    hh = height * 0.5
    profile = [
        (-hh, radius * 0.84),
        (-hh + 0.010, radius),
        (hh - 0.018, radius),
        (hh - 0.004, radius * 0.86),
    ]

    rot_m = Euler(rot_euler, "XYZ").to_matrix() if rot_euler else Matrix.Identity(3)
    ax_u = rot_m @ Vector((1, 0, 0))
    ax_v = rot_m @ Vector((0, 1, 0))
    ax_w = rot_m @ Vector((0, 0, 1))
    c_vec = Vector(center)

    frames = [(c_vec + ax_w * pz, ax_u, ax_v, ax_w, (pr, pr)) for (pz, pr) in profile]
    add_lofted_prism(bm_body, unit, frames)

    lid_frames = [
        (c_vec + ax_w * (hh - 0.005), ax_u, ax_v, ax_w, (radius * 0.85, radius * 0.85)),
        (c_vec + ax_w * (hh + 0.009), ax_u, ax_v, ax_w, (radius * 0.82, radius * 0.82)),
    ]
    add_lofted_prism(bm_top, unit, lid_frames)


def build_jr_props_clean(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    6 Operational JR Koenji Station Hero Props for `018-koenji-golden-photoreal`.
    Every individual prop root is grounded at minZ = 0.000m (`glTF minY = 0.000m`) at non-overlapping X offsets.
    """
    kit_root = make_empty("jr_props_clean_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-props-clean"})

    # =========================================================================
    # 1. Japanese Beverage Vending Machine (`prop_vending_machine`, x = -6.0m)
    # =========================================================================
    vend_root = make_empty("prop_vending_machine", kit_root, (-6.0, 0.0, 0.0), {"prefabId": "vendingMachine"})

    # Grounded dark steel kick base, rear compressor louvers/junction box & 4 rubber damper feet (minZ = 0.000m!)
    bm_vbase = bmesh.new()
    bm_vfeet = bmesh.new()
    add_beveled_box(bm_vbase, (0.94, 0.66, 0.055), (0.0, 0.0, 0.0475), bevel=0.010)
    for fx in (-0.41, 0.41):
        for fy in (-0.27, 0.27):
            add_beveled_box(bm_vfeet, (0.095, 0.095, 0.028), (fx, fy, 0.014), bevel=0.006)
    # Recessed lower pickup flap door + coin/IC-card payment console bezel on front (-Y face!)
    add_beveled_box(bm_vbase, (0.52, 0.032, 0.14), (-0.14, -0.31, 0.30), bevel=0.007, rot_euler=(0.22, 0.0, 0.0))
    add_beveled_box(bm_vbase, (0.20, 0.055, 0.42), (0.33, -0.365, 0.68), bevel=0.012, segments=2)
    # Rear (+Y) compressor ventilation louver grille bay, electrical junction box & armored power cord conduit
    add_louver_grille_slats(bm_vbase, (0.0, 0.336, 0.34), width=0.66, height=0.31, depth=0.028, count=4, axis="Y", tilt_rad=-0.45)
    add_beveled_box(bm_vbase, (0.24, 0.055, 0.22), (-0.24, 0.382, 0.92), bevel=0.010, segments=1)
    add_beveled_box(bm_vbase, (0.26, 0.045, 0.14), (0.22, 0.376, 1.46), bevel=0.008)
    add_spline_tube(
        bm_vfeet,
        [(-0.24, 0.39, 0.82), (-0.26, 0.41, 0.48), (-0.18, 0.39, 0.18), (-0.18, 0.34, 0.015)],
        [0.015, 0.015, 0.015, 0.018],
        sides=8,
        samples_per_seg=3,
    )
    finalize_bmesh_object(bm_vbase, "vending_base_and_console", mats["dark_steel"], vend_root, u_scale=0.9, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_vfeet, "vending_rubber_damper_feet_and_cord", mats["rubber_gasket"], vend_root, u_scale=1.0, contact_mode="clean-gasket")

    # White beveled steel cabinet with TRUE 3D recessed display showcase, pickup chute, rear compressor bay & top rain cap!
    bm_vcab = bmesh.new()
    v_pockets = [
        # Upper recessed display showcase cavity on -Y front face (y = -0.36m)
        {"size": (0.84, 0.22, 0.84), "center": (0.0, -0.27, 1.32), "bevel": 0.014},
        # Lower recessed pickup chute cavity
        {"size": (0.56, 0.18, 0.19), "center": (-0.14, -0.29, 0.29), "bevel": 0.012},
        # Rear (+Y) compressor grille bay pocket & vertical maintenance door seam
        {"size": (0.72, 0.058, 0.36), "center": (0.0, 0.345, 0.34), "bevel": 0.010},
        {"size": (0.024, 0.022, 0.82), "center": (0.0, 0.355, 1.18), "bevel": 0.004},
    ]
    add_pocketed_box(bm_vcab, (1.00, 0.72, 1.76), (0.0, 0.0, 0.95), bevel=0.026, pockets=v_pockets)
    # Top overhanging rain cap & rear lifting eye lugs
    add_beveled_box(bm_vcab, (1.03, 0.76, 0.036), (0.0, 0.0, 1.832), bevel=0.008)
    for lx in (-0.38, 0.38):
        add_beveled_box(bm_vcab, (0.06, 0.045, 0.048), (lx, 0.31, 1.855), bevel=0.008)
    finalize_bmesh_object(bm_vcab, "vending_steel_cabinet", mats["vending_white"], vend_root, u_scale=0.65, contact_mode="clean-gasket")

    # Side red-crimson KOENJI COFFEE graphic ad frame panels
    bm_vad = bmesh.new()
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_vad, (0.022, 0.58, 1.56), (sx * 0.502, 0.02, 0.98), bevel=0.005)
    finalize_bmesh_object(bm_vad, "vending_side_coffee_panels", mats["vending_coffee_red"], vend_root, u_scale=0.7, contact_mode="clean-gasket")

    # 3 interior stainless display shelves + selection button rails + aluminum window frame
    bm_vshelves = bmesh.new()
    shelf_zs = [0.95, 1.21, 1.47]
    for sz in shelf_zs:
        add_beveled_box(bm_vshelves, (0.80, 0.16, 0.020), (0.0, -0.26, sz), bevel=0.004)
        add_beveled_box(bm_vshelves, (0.78, 0.028, 0.026), (0.0, -0.345, sz - 0.022), bevel=0.005)
    # Beveled perimeter showcase frame
    add_beveled_box(bm_vshelves, (0.88, 0.032, 0.036), (0.0, -0.362, 1.74), bevel=0.006)
    add_beveled_box(bm_vshelves, (0.88, 0.032, 0.036), (0.0, -0.362, 0.90), bevel=0.006)
    add_beveled_box(bm_vshelves, (0.036, 0.032, 0.86), (-0.425, -0.362, 1.32), bevel=0.006)
    add_beveled_box(bm_vshelves, (0.036, 0.032, 0.86), (0.425, -0.362, 1.32), bevel=0.006)

    # 3 rows x 7 colorful 3D drink cans & PET bottles inside the display showcase!
    bm_cans_red = bmesh.new()
    bm_cans_grn = bmesh.new()
    bm_cans_blu = bmesh.new()
    bm_cans_gld = bmesh.new()
    can_bms = [bm_cans_red, bm_cans_grn, bm_cans_blu, bm_cans_gld]

    for r_i, sz in enumerate(shelf_zs):
        can_h = 0.135 if r_i == 0 else 0.116
        for c_i in range(7):
            cx = -0.33 + c_i * 0.11
            target_bm = can_bms[(r_i * 3 + c_i) % 4]
            _add_drink_can(target_bm, bm_vshelves, (cx, -0.25, sz + 0.010 + can_h * 0.5), radius=0.030, height=can_h)

    finalize_bmesh_object(bm_vshelves, "vending_shelves_and_can_tops", mats["brushed_stainless"], vend_root, u_scale=1.0, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_cans_red, "vending_drinks_red", mats["can_red"], vend_root, u_scale=1.5, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_cans_grn, "vending_drinks_green", mats["can_green"], vend_root, u_scale=1.5, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_cans_blu, "vending_drinks_blue", mats["can_blue"], vend_root, u_scale=1.5, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_cans_gld, "vending_drinks_gold", mats["can_gold"], vend_root, u_scale=1.5, contact_mode="clean-gasket")

    bm_vglass = bmesh.new()
    add_beveled_box(bm_vglass, (0.80, 0.018, 0.80), (0.0, -0.356, 1.32), bevel=0.004)
    finalize_bmesh_object(bm_vglass, "vending_display_glass", mats["tinted_glass"], vend_root, weighted_normals=False, contact_mode="clean-gasket")

    # =========================================================================
    # 2. Dome-Hood Japanese Recycling Bin (`prop_recycling_bin`, x = -3.8m)
    # =========================================================================
    bin_root = make_empty("prop_recycling_bin", kit_root, (-3.8, 0.0, 0.0), {"prefabId": "recyclingBin"})

    bm_bbase = bmesh.new()
    # Flared grounded base anchor flange (minZ = 0.000m!) w/ corner bolts + rear service hinge panel & louvers
    add_beveled_box(bm_bbase, (0.68, 0.52, 0.028), (0.0, 0.0, 0.014), bevel=0.007)
    for bx in (-0.30, 0.30):
        for by in (-0.22, 0.22):
            add_beveled_box(bm_bbase, (0.032, 0.032, 0.020), (bx, by, 0.032), bevel=0.005)
    add_beveled_box(bm_bbase, (0.60, 0.43, 0.085), (0.0, 0.0, 0.055), bevel=0.010)
    add_beveled_box(bm_bbase, (0.65, 0.48, 0.62), (0.0, 0.0, 0.36), bevel=0.022, segments=2)
    # Back (+Y) recessed hinge service panel, 3 cylindrical hinge knuckles, latch boss & lower vent slats
    add_beveled_box(bm_bbase, (0.56, 0.024, 0.50), (0.0, 0.242, 0.37), bevel=0.006)
    add_louver_grille_slats(bm_bbase, (0.0, 0.254, 0.20), width=0.36, height=0.10, depth=0.020, count=3, axis="Y", tilt_rad=-0.45)
    finalize_bmesh_object(bm_bbase, "recycling_bin_body", mats["bin_charcoal"], bin_root, u_scale=0.8, contact_mode="clean-gasket")

    # Green `リサイクル` front plaque badge
    bm_bplaque = bmesh.new()
    add_beveled_box(bm_bplaque, (0.20, 0.020, 0.22), (0.0, -0.242, 0.44), bevel=0.005)
    finalize_bmesh_object(bm_bplaque, "recycling_bin_plaque", mats["jr_green"], bin_root, u_scale=1.2, contact_mode="clean-gasket")

    # Curved/beveled stainless-ivory dome hood with DUAL RECESSED CIRCULAR BOTTLE HOLES!
    bm_bhood = bmesh.new()
    hood_pockets = [
        {"cylinder": True, "radius": 0.072, "depth": 0.22, "axis": "Y", "center": (-0.145, -0.18, 0.80)},
        {"cylinder": True, "radius": 0.072, "depth": 0.22, "axis": "Y", "center": (0.145, -0.18, 0.80)},
    ]
    add_pocketed_box(bm_bhood, (0.66, 0.49, 0.30), (0.0, 0.0, 0.81), bevel=0.048, pockets=hood_pockets)
    finalize_bmesh_object(bm_bhood, "recycling_bin_dome_hood", mats["psd_ivory"], bin_root, u_scale=0.8, contact_mode="clean-gasket")

    # Beveled stainless circular drop-ring collars + rear hinge knuckles & lock latch
    bm_brings = bmesh.new()
    ring_sec = make_filleted_rect_section(0.022, 0.024, 0.005, corner_segs=1)
    for hx in (-0.145, 0.145):
        n_ring = 16
        r_loops: list[list[bmesh.types.BMVert]] = []
        for i in range(n_ring):
            ang = 2.0 * math.pi * i / n_ring
            radial = Vector((math.cos(ang), 0.0, math.sin(ang)))
            center_pt = Vector((hx, -0.242, 0.80)) + radial * 0.080
            ring = [
                bm_brings.verts.new(center_pt + radial * sx + Vector((0, 1, 0)) * sy)
                for (sx, sy) in ring_sec
            ]
            r_loops.append(ring)
        for i in range(n_ring):
            r0, r1 = r_loops[i], r_loops[(i + 1) % n_ring]
            for k in range(len(ring_sec)):
                nk = (k + 1) % len(ring_sec)
                bm_brings.faces.new((r0[k], r0[nk], r1[nk], r1[k]))
    for hz in (0.18, 0.37, 0.56):
        add_beveled_box(bm_brings, (0.026, 0.026, 0.068), (0.275, 0.252, hz), bevel=0.005)
    add_beveled_box(bm_brings, (0.036, 0.026, 0.064), (-0.255, 0.254, 0.42), bevel=0.005)
    finalize_bmesh_object(bm_brings, "recycling_bin_hole_collars", mats["brushed_stainless"], bin_root, u_scale=1.2, contact_mode="clean-gasket")

    # =========================================================================
    # 3. Curved-Slat Wooden/Steel Waiting Bench (`prop_waiting_bench`, x = -1.4m)
    # =========================================================================
    bench_root = make_empty("prop_waiting_bench", kit_root, (-1.4, 0.0, 0.0), {"prefabId": "waitingBench"})

    bm_blegs = bmesh.new()
    # Ergonomic S-curve spine points in YZ plane (seat front y=-0.26 -> seat pocket y=+0.08 -> backrest top y=+0.24, z=0.82)
    slat_yz_normals = [
        (-0.25, 0.42, (0.0, -0.22, 0.97)),
        (-0.17, 0.43, (0.0, 0.0, 1.0)),
        (-0.08, 0.42, (0.0, 0.12, 0.99)),
        (0.01, 0.415, (0.0, 0.25, 0.97)),
        (0.09, 0.45, (0.0, -0.55, 0.83)),
        (0.14, 0.54, (0.0, -0.88, 0.47)),
        (0.18, 0.64, (0.0, -0.94, 0.34)),
        (0.22, 0.74, (0.0, -0.95, 0.31)),
    ]

    # 2 heavy cast-steel pedestal legs + anchored floor flanges (minZ = 0.000m!) + S-curved support ribs
    rib_sec = make_filleted_rect_section(0.042, 0.046, 0.009, corner_segs=1)
    brace_sec = make_filleted_rect_section(0.028, 0.028, 0.006, corner_segs=1)
    for lx in (-0.68, 0.68):
        add_beveled_box(bm_blegs, (0.14, 0.44, 0.028), (lx, -0.02, 0.014), bevel=0.006)
        for fy_bolt in (-0.19, 0.15):
            add_beveled_box(bm_blegs, (0.036, 0.036, 0.024), (lx, fy_bolt, 0.032), bevel=0.005)
        add_beveled_box(bm_blegs, (0.075, 0.12, 0.40), (lx, -0.02, 0.21), bevel=0.014, segments=1)
        spine_pts = [(lx, py, pz - 0.032) for (py, pz, _n) in slat_yz_normals]
        add_spline_tube(bm_blegs, spine_pts, [0.024] * len(spine_pts), sides=8, samples_per_seg=3)
        # Rear slat mounting bolt bosses securing backrest from behind
        for py, pz, _n in (slat_yz_normals[5], slat_yz_normals[7]):
            add_beveled_box(bm_blegs, (0.048, 0.026, 0.032), (lx, py + 0.018, pz), bevel=0.005)

    # Transverse tie beams & rear diagonal steel cross-brace frame (+Y side!)
    add_beveled_box(bm_blegs, (1.72, 0.065, 0.065), (0.0, -0.04, 0.36), bevel=0.012)
    add_beveled_box(bm_blegs, (1.56, 0.038, 0.044), (0.0, 0.235, 0.68), bevel=0.008)
    add_extruded_section_along_axis(bm_blegs, brace_sec, (-0.68, 0.06, 0.36), (0.0, 0.235, 0.68), up_hint=(0, 0, 1))
    add_extruded_section_along_axis(bm_blegs, brace_sec, (0.68, 0.06, 0.36), (0.0, 0.235, 0.68), up_hint=(0, 0, 1))
    add_beveled_box(bm_blegs, (0.11, 0.046, 0.075), (0.0, 0.238, 0.68), bevel=0.008)

    # 4 sculpted curved cast-metal armrests / seat dividers separating the 3 passenger seats!
    for ax_pos in (-0.86, -0.285, 0.285, 0.86):
        arm_pts = [
            (ax_pos, -0.22, 0.43),
            (ax_pos, -0.23, 0.56),
            (ax_pos, -0.10, 0.60),
            (ax_pos, 0.13, 0.57),
        ]
        add_spline_tube(bm_blegs, arm_pts, [0.019, 0.021, 0.021, 0.019], sides=8, samples_per_seg=4)
    finalize_bmesh_object(bm_blegs, "bench_cast_metal_frame", mats["dark_steel"], bench_root, u_scale=0.9, contact_mode="clean-gasket")

    # 8 contoured warm-timber slats following the ergonomic seat & backrest curve
    bm_bslats = bmesh.new()
    slat_sec = make_filleted_rect_section(0.068, 0.024, 0.006, corner_segs=1)
    for py, pz, up_h in slat_yz_normals:
        add_extruded_section_along_axis(
            bm_bslats, slat_sec, (-0.90, py, pz), (0.90, py, pz), up_hint=up_h, rings_along=3
        )
    finalize_bmesh_object(bm_bslats, "bench_curved_wood_slats", mats["bench_wood"], bench_root, u_scale=0.7, contact_mode="clean-gasket")

    # =========================================================================
    # 4. Hanging Station Lightbox (`JC 07 高円寺`, `prop_station_lightbox`, x = +1.4m)
    # =========================================================================
    sign_root = make_empty("prop_station_lightbox", kit_root, (1.4, 0.0, 0.0), {"prefabId": "stationLightbox", "mountHeightM": 0.94})

    # Beveled anodized-aluminum outer lightbox casing (2.16m W x 0.18m D x 0.56m H, bottom grounded at Z = 0.000m!)
    bm_sframe = bmesh.new()
    sign_pockets = [
        {"size": (2.06, 0.04, 0.46), "center": (0.0, -0.082, 0.28), "bevel": 0.008},
        {"size": (2.06, 0.04, 0.46), "center": (0.0, 0.082, 0.28), "bevel": 0.008},
    ]
    add_pocketed_box(bm_sframe, (2.16, 0.18, 0.56), (0.0, 0.0, 0.28), bevel=0.018, pockets=sign_pockets)

    # Dual vertical threaded steel hanger rods + top suspension U-brackets + central power conduit riser (Z: 0.56 -> 0.94m)
    rod_sec = [(math.cos(2 * math.pi * i / 8) * 0.014, math.sin(2 * math.pi * i / 8) * 0.014) for i in range(8)]
    for hx in (-0.74, 0.74):
        add_extruded_section_along_axis(bm_sframe, rod_sec, (hx, 0.0, 0.55), (hx, 0.0, 0.90), up_hint=(0, 1, 0))
        # Real 3D top suspension U-bracket saddle straddling lightbox frame + through-bolt
        add_beveled_box(bm_sframe, (0.092, 0.215, 0.036), (hx, 0.0, 0.568), bevel=0.007)
        for sy_jaw in (-0.095, 0.095):
            add_beveled_box(bm_sframe, (0.085, 0.024, 0.085), (hx, sy_jaw, 0.535), bevel=0.005)
        add_beveled_box(bm_sframe, (0.030, 0.235, 0.028), (hx, 0.0, 0.525), bevel=0.005)
        # Turnbuckle sleeve & upper I-beam C-clamp jaw bracket
        add_beveled_box(bm_sframe, (0.046, 0.046, 0.085), (hx, 0.0, 0.72), bevel=0.008)
        add_beveled_box(bm_sframe, (0.095, 0.14, 0.065), (hx, 0.0, 0.908), bevel=0.010)
    # Central electrical power conduit riser & top junction collar + bottom service latch clips
    add_beveled_box(bm_sframe, (0.11, 0.11, 0.045), (0.0, 0.0, 0.575), bevel=0.008)
    add_extruded_section_along_axis(bm_sframe, rod_sec, (0.0, 0.0, 0.57), (0.0, 0.0, 0.91), up_hint=(0, 1, 0))
    add_beveled_box(bm_sframe, (0.085, 0.085, 0.036), (0.0, 0.0, 0.922), bevel=0.007)
    for lx in (-0.52, 0.52):
        add_beveled_box(bm_sframe, (0.065, 0.14, 0.022), (lx, 0.0, 0.011), bevel=0.004)
    finalize_bmesh_object(bm_sframe, "lightbox_aluminum_frame_and_hangers", mats["brushed_stainless"], sign_root, u_scale=0.8, contact_mode="clean-gasket")

    # Recessed illuminated acrylic sign panels + JR East green direction bar & Chuo orange `JC 07` badge relief!
    bm_sface = bmesh.new()
    for sy in (-0.070, 0.070):
        add_beveled_box(bm_sface, (2.04, 0.022, 0.44), (0.0, sy, 0.28), bevel=0.004)
    finalize_bmesh_object(bm_sface, "lightbox_illuminated_faces", mats["sign_face_emissive"], sign_root, weighted_normals=False, contact_mode="clean-gasket")

    bm_sgreen = bmesh.new()
    bm_sorange = bmesh.new()
    for sy_sign in (-1.0, 1.0):
        sy = sy_sign * 0.080
        # Iconic JR East green horizontal route band across lower third of `高円寺` sign!
        add_beveled_box(bm_sgreen, (2.02, 0.016, 0.068), (0.0, sy, 0.185), bevel=0.003)
        # Chuo Line orange center tick & `JC 07` station number badge square
        add_beveled_box(bm_sorange, (0.11, 0.018, 0.072), (0.0, sy, 0.185), bevel=0.003)
        add_beveled_box(bm_sorange, (0.12, 0.018, 0.13), (-0.36, sy, 0.345), bevel=0.004)
    finalize_bmesh_object(bm_sgreen, "lightbox_jr_green_band", mats["jr_green"], sign_root, u_scale=1.0, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_sorange, "lightbox_jc07_orange_badge", mats["chuo_orange"], sign_root, u_scale=1.0, contact_mode="clean-gasket")

    # =========================================================================
    # 5. Folded Black Commuter Umbrella (`prop_folded_umbrella`, x = +3.3m)
    # =========================================================================
    umb_root = make_empty("prop_folded_umbrella", kit_root, (3.3, 0.0, 0.0), {"prefabId": "foldedUmbrella"})

    # Metal bottom ferrule tip (Z: 0.000 -> 0.085m) + upper exposed chrome shaft neck (Z: 0.68 -> 0.75m)
    bm_umetal = bmesh.new()
    tip_sec = [(math.cos(2 * math.pi * i / 10), math.sin(2 * math.pi * i / 10)) for i in range(10)]
    tip_frames = [
        (Vector((0, 0, 0.000)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.008, 0.008)),
        (Vector((0, 0, 0.085)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.013, 0.013)),
    ]
    add_lofted_prism(bm_umetal, tip_sec, tip_frames)
    shaft_frames = [
        (Vector((0, 0, 0.675)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.011, 0.011)),
        (Vector((0, 0, 0.755)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.011, 0.011)),
    ]
    add_lofted_prism(bm_umetal, tip_sec, shaft_frames)
    finalize_bmesh_object(bm_umetal, "umbrella_ferrule_and_shaft", mats["brushed_stainless"], umb_root, u_scale=2.0, contact_mode="clean-gasket")

    # 8-ribbed pleated tapered fabric canopy folds (Z: 0.080 -> 0.685m) + neat waist snap-strap band!
    bm_ufabric = bmesh.new()
    pleat_sec: list[tuple[float, float]] = []
    for i in range(16):
        ang = 2.0 * math.pi * i / 16
        r_mod = 1.0 if (i % 2 == 0) else 0.72  # 8 crisp star-pleated fabric folds!
        pleat_sec.append((math.cos(ang) * r_mod, math.sin(ang) * r_mod))
    canopy_profile = [
        (0.080, 0.016),
        (0.24, 0.032),
        (0.42, 0.038),  # pinched slightly by snap-strap at Z=0.44
        (0.46, 0.036),
        (0.64, 0.052),
        (0.685, 0.044),
    ]
    c_frames = [
        (Vector((0, 0, pz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (pr, pr))
        for (pz, pr) in canopy_profile
    ]
    add_lofted_prism(bm_ufabric, pleat_sec, c_frames)
    # Waist wrap strap collar
    strap_frames = [
        (Vector((0, 0, 0.425)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.041, 0.041)),
        (Vector((0, 0, 0.465)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.041, 0.041)),
    ]
    add_lofted_prism(bm_ufabric, tip_sec, strap_frames)
    finalize_bmesh_object(bm_ufabric, "umbrella_pleated_fabric", mats["umbrella_navy"], umb_root, u_scale=1.5, contact_mode="clean-gasket")

    # Curved 3D J-hook wooden handle (Z: 0.75 -> 0.89m curving forward to X = +0.095m)
    bm_uhandle = bmesh.new()
    j_pts = [
        (0.0, 0.0, 0.748),
        (0.0, 0.0, 0.815),
        (0.018, 0.0, 0.865),
        (0.056, 0.0, 0.882),
        (0.092, 0.0, 0.858),
        (0.102, 0.0, 0.810),
    ]
    add_spline_tube(bm_uhandle, j_pts, [0.014, 0.015, 0.015, 0.015, 0.015, 0.014], sides=10, samples_per_seg=4)
    finalize_bmesh_object(bm_uhandle, "umbrella_jhook_wood_handle", mats["bench_wood"], umb_root, u_scale=2.0, contact_mode="clean-gasket")

    # =========================================================================
    # 6. Realistic JR Steel Catenary Mast + Insulators + Pole Transformers (`prop_catenary_mast`, x = +5.6m)
    # =========================================================================
    mast_root = make_empty("prop_catenary_mast", kit_root, (5.6, 0.0, 0.0), {"prefabId": "catenaryMast"})

    bm_msteel = bmesh.new()
    # Bolted base flange plate grounded at Z = 0.000m + 4 anchor bolts + 4 gusset fins + tapered 12-sided column (Z: 0.04 -> 5.65m)
    add_beveled_box(bm_msteel, (0.48, 0.48, 0.055), (0.0, 0.0, 0.0275), bevel=0.010)
    for gx in (-0.18, 0.18):
        for gy in (-0.18, 0.18):
            add_beveled_box(bm_msteel, (0.042, 0.042, 0.032), (gx, gy, 0.062), bevel=0.006)
    for gdir in ((0.18, 0.0, 0.0), (-0.18, 0.0, 0.0), (0.0, 0.18, 0.0), (0.0, -0.18, 0.0)):
        add_beveled_box(bm_msteel, (0.095 if gdir[0] else 0.028, 0.095 if gdir[1] else 0.028, 0.16), (gdir[0], gdir[1], 0.12), bevel=0.005)
    mast_sec = [(math.cos(2 * math.pi * i / 12), math.sin(2 * math.pi * i / 12)) for i in range(12)]
    mast_frames = [
        (Vector((0, 0, 0.045)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.155, 0.155)),
        (Vector((0, 0, 0.12)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.153, 0.153)),
        (Vector((0, 0, 2.80)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.128, 0.128)),
        (Vector((0, 0, 5.65)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.102, 0.102)),
    ]
    add_lofted_prism(bm_msteel, mast_sec, mast_frames)
    # Rear (+X) vertical conduit riser & pole-mounted junction/fuse cabinet
    c_pipe_sec = [(math.cos(2 * math.pi * i / 8) * 0.022, math.sin(2 * math.pi * i / 8) * 0.022) for i in range(8)]
    add_extruded_section_along_axis(bm_msteel, c_pipe_sec, (0.165, 0.0, 0.05), (0.165, 0.0, 3.45), up_hint=(1, 0, 0))
    add_beveled_box(bm_msteel, (0.16, 0.24, 0.34), (0.21, 0.0, 2.48), bevel=0.012, segments=1)

    # Cantilevered bolted horizontal steel cross-arm extending toward -X (over the railway track, X: +0.15 -> -2.15m at Z = 4.92m)
    arm_box = make_filleted_rect_section(0.11, 0.13, 0.018, corner_segs=1)
    add_extruded_section_along_axis(bm_msteel, arm_box, (0.16, 0.0, 4.92), (-2.15, 0.0, 4.92), up_hint=(0, 0, 1), rings_along=3)
    # Upper feeder cross-arm at Z = 5.48m
    small_arm = make_filleted_rect_section(0.075, 0.085, 0.014, corner_segs=1)
    add_extruded_section_along_axis(bm_msteel, small_arm, (0.38, 0.0, 5.48), (-0.85, 0.0, 5.48), up_hint=(0, 0, 1))
    # Angled diagonal tension stay rod + bolted clevis collar plates!
    stay_sec = [(math.cos(2 * math.pi * i / 8) * 0.024, math.sin(2 * math.pi * i / 8) * 0.024) for i in range(8)]
    add_extruded_section_along_axis(bm_msteel, stay_sec, (-0.10, 0.0, 5.52), (-1.82, 0.0, 4.96), up_hint=(0, 1, 0))
    # Steady-arm registration tube angling down to contact wire height (Z = 4.46m at X = -1.65m)
    add_extruded_section_along_axis(bm_msteel, stay_sec, (-0.12, 0.0, 4.42), (-1.68, 0.0, 4.52), up_hint=(0, 1, 0))
    # Bolted mast collar clamps
    for cz in (3.10, 3.62, 4.42, 4.92, 5.50):
        add_beveled_box(bm_msteel, (0.30, 0.30, 0.095), (0.0, 0.0, cz), bevel=0.016)

    # Twin cylindrical pole-mounted distribution transformers at Z = 3.35m (seen in 018 refs!)
    xfmr_sec = [(math.cos(2 * math.pi * i / 16), math.sin(2 * math.pi * i / 16)) for i in range(16)]
    for ty in (-0.34, 0.34):
        add_beveled_box(bm_msteel, (0.14, 0.24, 0.075), (0.0, ty * 0.55, 3.36), bevel=0.010)
        xf_frames = [
            (Vector((0.0, ty, 2.98)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.175, 0.175)),
            (Vector((0.0, ty, 3.03)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.195, 0.195)),
            (Vector((0.0, ty, 3.66)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.195, 0.195)),
            (Vector((0.0, ty, 3.72)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.210, 0.210)),
            (Vector((0.0, ty, 3.77)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.180, 0.180)),
        ]
        add_lofted_prism(bm_msteel, xfmr_sec, xf_frames)
    finalize_bmesh_object(bm_msteel, "catenary_mast_and_transformers", mats["painted_steel"], mast_root, u_scale=0.65, contact_mode="weathered-rest")

    # Ribbed white ceramic pin/suspension insulators & transformer high-voltage bushings!
    bm_mins = bmesh.new()
    # Suspension & pin insulators on cross-arms
    add_lathed_insulator(bm_mins, (-1.65, 0.0, 4.86), (0.0, 0.0, -1.0), length=0.34, n_sheds=4, max_r=0.070, core_r=0.032)
    add_lathed_insulator(bm_mins, (-0.72, 0.0, 5.52), (0.0, 0.0, 1.0), length=0.26, n_sheds=3, max_r=0.062, core_r=0.030)
    add_lathed_insulator(bm_mins, (0.32, 0.0, 5.52), (0.0, 0.0, 1.0), length=0.26, n_sheds=3, max_r=0.062, core_r=0.030)
    add_lathed_insulator(bm_mins, (-0.32, 0.0, 4.43), (-1.0, 0.0, 0.07), length=0.28, n_sheds=3, max_r=0.058, core_r=0.028)
    # 2x2 ribbed porcelain bushings atop the twin pole-mounted transformers
    for ty in (-0.34, 0.34):
        for bx in (-0.075, 0.075):
            add_lathed_insulator(bm_mins, (bx, ty, 3.76), (0.0, 0.0, 1.0), length=0.19, n_sheds=3, max_r=0.036, core_r=0.019)
    finalize_bmesh_object(bm_mins, "catenary_ceramic_insulators", mats["ceramic_insulator"], mast_root, u_scale=1.5, contact_mode="clean-gasket")

    return kit_root


def build_jr_props_ruined(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    6 Post-Apocalyptic Ruined & Organic Hero Props for `017-koenji-ruins-anime`.
    Every individual prop root is grounded at minZ = 0.000m (`glTF minY = 0.000m`) at non-overlapping X offsets.
    """
    kit_root = make_empty("jr_props_ruined_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-props-ruined"})

    # =========================================================================
    # 1. Crushed / Dented Ruined Vending Machine (`ruined_vending_machine`, x = -6.6m)
    # =========================================================================
    rv_root = make_empty("ruined_vending_machine", kit_root, (-6.6, 0.0, 0.0), {"prefabId": "ruinedVendingMachine"})

    bm_rvcab = bmesh.new()
    rv_pockets = [
        {"size": (0.84, 0.30, 0.86), "center": (0.0, -0.23, 1.29), "bevel": 0.014},
        {"size": (0.58, 0.22, 0.22), "center": (-0.12, -0.27, 0.28), "bevel": 0.012},
        # Rear (+Y) buckled compressor grille bay pocket & vertical seam
        {"size": (0.72, 0.058, 0.36), "center": (0.0, 0.345, 0.34), "bevel": 0.010},
        {"size": (0.024, 0.022, 0.80), "center": (0.0, 0.355, 1.18), "bevel": 0.004},
    ]
    add_pocketed_box(bm_rvcab, (1.00, 0.72, 1.78), (0.0, 0.0, 0.92), bevel=0.024, pockets=rv_pockets)
    # Apply authentic 3D structural crush/buckle impact dent to upper-right side (+X, +Z) while preserving base Z=0!
    for v in bm_rvcab.verts:
        if v.co.z > 0.18:
            # Side impact dent centered around (0.48, -0.05, 1.35)
            d_imp = (Vector((v.co.x - 0.50, v.co.y + 0.05, v.co.z - 1.35))).length
            dent = math.exp(-(d_imp * d_imp) / 0.16)
            v.co.x -= dent * 0.13
            v.co.z -= dent * 0.08
            # Slight overall structural rack/lean above base
            lean_t = max(0.0, (v.co.z - 0.15) / 1.65)
            v.co.x -= lean_t * 0.045
            v.co.y += lean_t * 0.030
    _shift_bmesh_ground_zero(bm_rvcab, 0.030)

    # Rear (+Y) dislodged compressor louver slats, ripped-open electrical box & 4 rubber damper feet at minZ = 0.000m
    bm_rvrear = bmesh.new()
    for fx in (-0.40, 0.40):
        for fy in (-0.27, 0.27):
            add_beveled_box(bm_rvrear, (0.092, 0.092, 0.034), (fx, fy, 0.017), bevel=0.006)
    add_louver_grille_slats(bm_rvrear, (0.0, 0.345, 0.34), width=0.64, height=0.30, depth=0.026, count=5, axis="Y", tilt_rad=-0.28)
    add_beveled_box(bm_rvrear, (0.24, 0.052, 0.21), (-0.24, 0.392, 0.92), bevel=0.010, rot_euler=(0.08, -0.14, 0.05))
    add_spline_tube(
        bm_rvrear,
        [(-0.24, 0.40, 0.84), (-0.30, 0.44, 0.48), (-0.18, 0.42, 0.16), (-0.26, 0.38, 0.016)],
        [0.015, 0.015, 0.015, 0.016],
        sides=8,
        samples_per_seg=3,
    )
    finalize_bmesh_object(bm_rvcab, "ruined_vending_buckled_cabinet", mats["vending_white"], rv_root, u_scale=0.65, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rvrear, "ruined_vending_rear_compressor_and_feet", mats["rubber_gasket"], rv_root, u_scale=1.0, contact_mode="weathered-rest")

    # Collapsed sagging interior shelves + bent window bezel + broken chute flap
    bm_rvshelf = bmesh.new()
    add_beveled_box(bm_rvshelf, (0.78, 0.16, 0.022), (-0.03, -0.24, 0.92), bevel=0.004, rot_euler=(0.08, 0.16, -0.05))
    add_beveled_box(bm_rvshelf, (0.76, 0.16, 0.022), (-0.04, -0.23, 1.16), bevel=0.004, rot_euler=(-0.12, -0.24, 0.08))
    add_beveled_box(bm_rvshelf, (0.74, 0.16, 0.022), (-0.05, -0.24, 1.44), bevel=0.004, rot_euler=(0.14, 0.11, -0.04))
    add_beveled_box(bm_rvshelf, (0.52, 0.030, 0.14), (-0.12, -0.36, 0.22), bevel=0.006, rot_euler=(0.85, 0.12, -0.08))

    # Scattered, tilted & tumbled 3D drink cans on collapsed shelves and spilled in lower chute!
    bm_rc_red = bmesh.new()
    bm_rc_grn = bmesh.new()
    bm_rc_gld = bmesh.new()
    scattered_specs = [
        (bm_rc_red, (-0.28, -0.24, 0.98), (0.12, 0.16, 0.2)),
        (bm_rc_grn, (-0.12, -0.23, 1.00), (1.42, 0.25, 0.6)),  # knocked flat!
        (bm_rc_gld, (0.18, -0.24, 0.94), (-0.18, 0.22, 0.1)),
        (bm_rc_grn, (-0.26, -0.22, 1.26), (0.25, -0.24, 0.0)),
        (bm_rc_red, (0.04, -0.23, 1.18), (1.50, -0.20, 1.1)),   # fallen sideways!
        (bm_rc_gld, (-0.20, -0.23, 1.50), (-0.14, 0.12, 0.4)),
        (bm_rc_red, (-0.18, -0.28, 0.24), (1.35, 0.42, 0.8)),   # spilled in broken pickup chute!
        (bm_rc_grn, (-0.02, -0.30, 0.23), (1.52, -0.30, -0.5)),
    ]
    for c_bm, c_pos, c_rot in scattered_specs:
        _add_drink_can(c_bm, bm_rvshelf, c_pos, radius=0.031, height=0.118, rot_euler=c_rot)

    finalize_bmesh_object(bm_rvshelf, "ruined_vending_collapsed_shelves", mats["brushed_stainless"], rv_root, u_scale=1.0, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rc_red, "ruined_vending_cans_red", mats["can_red"], rv_root, u_scale=1.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rc_grn, "ruined_vending_cans_green", mats["can_green"], rv_root, u_scale=1.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rc_gld, "ruined_vending_cans_gold", mats["can_gold"], rv_root, u_scale=1.5, contact_mode="weathered-rest")

    # Shattered jagged glass shards around the broken showcase perimeter (each >= 18mm thick solid!)
    bm_shards = bmesh.new()
    shard_boxes = [
        ((0.22, 0.020, 0.18), (-0.30, -0.35, 1.60), (0.05, 0.35, -0.08)),
        ((0.18, 0.020, 0.24), (0.29, -0.34, 1.56), (-0.08, -0.42, 0.12)),
        ((0.24, 0.020, 0.16), (-0.27, -0.35, 0.96), (-0.06, -0.28, 0.05)),
        ((0.16, 0.020, 0.20), (0.28, -0.35, 0.99), (0.09, 0.38, -0.10)),
    ]
    for s_sz, s_pos, s_rot in shard_boxes:
        add_beveled_box(bm_shards, s_sz, s_pos, bevel=0.004, rot_euler=s_rot)
    finalize_bmesh_object(bm_shards, "ruined_vending_shattered_glass", mats["tinted_glass"], rv_root, weighted_normals=False, contact_mode="weathered-rest")

    # =========================================================================
    # 2. Battered Leaning Recycling Bin (`ruined_recycling_bin`, x = -4.3m)
    # =========================================================================
    rb_root = make_empty("ruined_recycling_bin", kit_root, (-4.3, 0.0, 0.0), {"prefabId": "ruinedRecyclingBin"})

    bm_rbbody = bmesh.new()
    # Hollow front servicing bay + warped rear (+Y) service hinge panel + flared base flange
    rb_pockets = [
        {"size": (0.50, 0.26, 0.42), "center": (0.0, -0.14, 0.34), "bevel": 0.010},
    ]
    add_beveled_box(bm_rbbody, (0.68, 0.52, 0.026), (0.0, 0.0, 0.013), bevel=0.006)
    add_pocketed_box(bm_rbbody, (0.65, 0.48, 0.65), (0.0, 0.0, 0.33), bevel=0.020, pockets=rb_pockets)
    add_beveled_box(bm_rbbody, (0.55, 0.024, 0.48), (0.0, 0.242, 0.35), bevel=0.006)
    # Broken front waste-access door hanging open at 28deg!
    add_beveled_box(bm_rbbody, (0.48, 0.026, 0.38), (-0.04, -0.32, 0.31), bevel=0.006, rot_euler=(0.48, 0.06, -0.14))

    bm_rbhood = bmesh.new()
    rb_hood_pockets = [
        {"cylinder": True, "radius": 0.072, "depth": 0.22, "axis": "Y", "center": (-0.145, -0.18, 0.78)},
        {"cylinder": True, "radius": 0.072, "depth": 0.22, "axis": "Y", "center": (0.145, -0.18, 0.78)},
    ]
    add_pocketed_box(bm_rbhood, (0.66, 0.49, 0.29), (0.0, 0.0, 0.79), bevel=0.044, pockets=rb_hood_pockets)

    # Apply 7deg battered lean + crushed upper-right hood corner dent, then ground minZ = 0.000m!
    lean_rot = Euler((0.05, 0.11, -0.04), "XYZ").to_matrix()
    for target_bm in (bm_rbbody, bm_rbhood):
        for v in target_bm.verts:
            d_corner = (v.co - Vector((0.30, -0.20, 0.90))).length
            crush = math.exp(-(d_corner * d_corner) / 0.065)
            v.co.x -= crush * 0.085
            v.co.z -= crush * 0.075
            v.co = lean_rot @ v.co

    all_min_z = min(min(v.co.z for v in bm_rbbody.verts), min(v.co.z for v in bm_rbhood.verts))
    for target_bm in (bm_rbbody, bm_rbhood):
        for v in target_bm.verts:
            v.co.z -= all_min_z

    finalize_bmesh_object(bm_rbbody, "ruined_bin_battered_body", mats["bin_charcoal"], rb_root, u_scale=0.8, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rbhood, "ruined_bin_dented_hood", mats["psd_ivory"], rb_root, u_scale=0.8, contact_mode="weathered-rest")

    # =========================================================================
    # 3. Bent Tilted Broken Hanging Sign Frame (`ruined_hanging_sign`, x = -1.7m)
    # =========================================================================
    rs_root = make_empty("ruined_hanging_sign", kit_root, (-1.7, 0.0, 0.0), {"prefabId": "ruinedHangingSign"})

    bm_rsframe = bmesh.new()
    bm_rsface = bmesh.new()
    bm_rsgreen = bmesh.new()

    rs_pockets = [
        {"size": (2.04, 0.04, 0.45), "center": (0.0, -0.082, 0.48), "bevel": 0.008},
        {"size": (2.04, 0.04, 0.45), "center": (0.0, 0.082, 0.48), "bevel": 0.008},
    ]
    add_pocketed_box(bm_rsframe, (2.16, 0.18, 0.56), (0.0, 0.0, 0.48), bevel=0.018, pockets=rs_pockets)
    for sy in (-0.070, 0.070):
        add_beveled_box(bm_rsface, (2.02, 0.022, 0.43), (0.0, sy, 0.48), bevel=0.004)
        add_beveled_box(bm_rsgreen, (2.00, 0.018, 0.068), (0.0, sy * 1.14, 0.385), bevel=0.003)

    # Tilt the entire sign assembly by -14.5deg roll (matching 017 hero reference crooked `高円寺` sign!)
    sign_tilt = Euler((0.06, -0.25, 0.04), "XYZ").to_matrix()
    for sbm in (bm_rsframe, bm_rsface, bm_rsgreen):
        for v in sbm.verts:
            # Subtle aluminum frame warp bend
            bend = 0.035 * ((v.co.x / 1.08) ** 2)
            v.co.y += bend
            v.co = sign_tilt @ (v.co - Vector((0, 0, 0.48))) + Vector((0, 0, 0.48))

    # Left hanger rod intact & taut reaching up to beam clamp + suspension U-brackets; Right hanger rod SNAPPED & bent!
    rod_sec = [(math.cos(2 * math.pi * i / 8) * 0.015, math.sin(2 * math.pi * i / 8) * 0.015) for i in range(8)]
    left_anchor = sign_tilt @ Vector((-0.74, 0.0, 0.27)) + Vector((0, 0, 0.48))
    add_extruded_section_along_axis(
        bm_rsframe, rod_sec, tuple(left_anchor), (left_anchor.x, left_anchor.y, 1.18), up_hint=(0, 1, 0)
    )
    add_beveled_box(bm_rsframe, (0.095, 0.14, 0.065), (left_anchor.x, left_anchor.y, 1.19), bevel=0.010)
    add_beveled_box(bm_rsframe, (0.090, 0.21, 0.036), tuple(left_anchor), bevel=0.007, rot_euler=(0.06, -0.25, 0.04))

    # Snapped bent right hanger stub + torn U-bracket + snapped central electrical conduit stub
    right_anchor = sign_tilt @ Vector((0.74, 0.0, 0.27)) + Vector((0, 0, 0.48))
    add_beveled_box(bm_rsframe, (0.090, 0.21, 0.036), tuple(right_anchor), bevel=0.007, rot_euler=(0.12, -0.35, 0.08))
    snapped_pts = [
        tuple(right_anchor),
        (right_anchor.x + 0.04, right_anchor.y + 0.03, right_anchor.z + 0.14),
        (right_anchor.x + 0.13, right_anchor.y + 0.08, right_anchor.z + 0.22),
        (right_anchor.x + 0.24, right_anchor.y + 0.11, right_anchor.z + 0.18),
    ]
    add_spline_tube(bm_rsframe, snapped_pts, [0.015, 0.015, 0.014, 0.013], sides=8, samples_per_seg=3)
    mid_anchor = sign_tilt @ Vector((0.0, 0.0, 0.28)) + Vector((0, 0, 0.48))
    add_spline_tube(
        bm_rsframe,
        [tuple(mid_anchor), (mid_anchor.x - 0.05, mid_anchor.y - 0.06, mid_anchor.z + 0.14), (mid_anchor.x - 0.14, mid_anchor.y - 0.10, mid_anchor.z + 0.22)],
        [0.015, 0.014, 0.013],
        sides=8,
        samples_per_seg=3,
    )

    sign_min_z = min(
        min(v.co.z for v in bm_rsframe.verts),
        min(v.co.z for v in bm_rsface.verts),
        min(v.co.z for v in bm_rsgreen.verts),
    )
    for sbm in (bm_rsframe, bm_rsface, bm_rsgreen):
        for v in sbm.verts:
            v.co.z -= sign_min_z

    finalize_bmesh_object(bm_rsframe, "ruined_sign_bent_frame_and_rods", mats["brushed_stainless"], rs_root, u_scale=0.8, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rsface, "ruined_sign_cracked_faces", mats["vending_white"], rs_root, u_scale=0.8, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rsgreen, "ruined_sign_faded_green_band", mats["jr_green"], rs_root, u_scale=1.0, contact_mode="weathered-rest")

    # =========================================================================
    # 4. Fractured / Lifted Concrete Platform Slabs + Bent Rebar (`ruined_concrete_slabs`, x = +1.3m)
    # =========================================================================
    slab_root = make_empty("ruined_concrete_slabs", kit_root, (1.3, 0.0, 0.0), {"prefabId": "ruinedConcreteSlabs"})

    bm_slabs = bmesh.new()
    bm_stact = bmesh.new()
    bm_rebar = bmesh.new()

    # Two interlocking jagged Voronoi-faceted broken concrete wedges heaved upward by roots!
    slab_poly_a = [(-0.78, -0.52), (-0.08, -0.58), (0.06, -0.12), (-0.14, 0.44), (-0.72, 0.38), (-0.86, -0.08)]
    slab_poly_b = [(0.08, -0.48), (0.82, -0.42), (0.88, 0.16), (0.58, 0.54), (-0.02, 0.42), (0.14, -0.06)]

    for idx_s, (poly, tilt_eul, lift_z) in enumerate(
        [
            (slab_poly_a, (0.14, -0.19, 0.06), 0.12),
            (slab_poly_b, (-0.11, 0.22, -0.08), 0.14),
        ]
    ):
        rot_s = Euler(tilt_eul, "XYZ").to_matrix()
        ax_u = rot_s @ Vector((1, 0, 0))
        ax_v = rot_s @ Vector((0, 1, 0))
        ax_w = rot_s @ Vector((0, 0, 1))
        base_c = Vector((0.0, 0.0, lift_z))
        # Chamfered 110mm thick fractured concrete slab frames
        s_frames = [
            (base_c + ax_w * (-0.055), ax_u, ax_v, ax_w, (0.94, 0.94)),
            (base_c + ax_w * (-0.038), ax_u, ax_v, ax_w, (1.00, 1.00)),
            (base_c + ax_w * (0.038), ax_u, ax_v, ax_w, (1.00, 1.00)),
            (base_c + ax_w * (0.055), ax_u, ax_v, ax_w, (0.95, 0.95)),
        ]
        add_lofted_prism(bm_slabs, poly, s_frames)

        # Heaved broken yellow tactile paving block bonded atop slab edge!
        tx_off = -0.26 if idx_s == 0 else 0.28
        t_pos = base_c + ax_u * tx_off + ax_w * 0.070
        add_beveled_box(bm_stact, (0.30, 0.30, 0.032), tuple(t_pos), bevel=0.007, rot_euler=tilt_eul)

    # 6 exposed bent rusty steel rebar tips protruding from the jagged interior fracture gap!
    rebar_paths = [
        [(-0.14, -0.34, 0.13), (0.02, -0.33, 0.17), (0.14, -0.30, 0.25)],
        [(-0.08, -0.12, 0.14), (0.06, -0.10, 0.19), (0.18, -0.06, 0.16)],
        [(-0.16, 0.16, 0.12), (-0.02, 0.18, 0.18), (0.09, 0.22, 0.27)],
        [(0.22, -0.24, 0.15), (0.08, -0.22, 0.20), (-0.04, -0.19, 0.26)],
        [(0.18, 0.28, 0.14), (0.04, 0.27, 0.17), (-0.08, 0.29, 0.22)],
        [(0.78, 0.05, 0.20), (0.94, 0.07, 0.24), (1.04, 0.10, 0.31)],
    ]
    for r_pts in rebar_paths:
        add_spline_tube(bm_rebar, r_pts, [0.011, 0.011, 0.009], sides=8, samples_per_seg=3)

    slab_min_z = min(min(v.co.z for v in bm_slabs.verts), min(v.co.z for v in bm_rebar.verts))
    for t_bm in (bm_slabs, bm_stact, bm_rebar):
        for v in t_bm.verts:
            v.co.z -= slab_min_z

    finalize_bmesh_object(bm_slabs, "ruined_fractured_concrete_slabs", mats["concrete_tile"], slab_root, u_scale=0.65, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_stact, "ruined_heaved_tactile_tiles", mats["tactile_yellow"], slab_root, u_scale=0.65, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rebar, "ruined_exposed_bent_rebar", mats["rusted_rebar"], slab_root, u_scale=2.0, contact_mode="weathered-rest")

    # =========================================================================
    # 5. 360° Gnarled Multi-Limb Deciduous Tree w/ Flared Root Collars (`ruined_gnarled_tree_trunk`, x = +4.4m)
    # =========================================================================
    tree_root = make_empty("ruined_gnarled_tree_trunk", kit_root, (4.4, 0.0, 0.0), {"prefabId": "gnarledTreeTrunk", "contactMode": "organic-grow"})

    bm_tree = bmesh.new()
    # S-curving overarching primary trunk leaning -X + flared basal root collar swell
    main_trunk_pts = [
        (0.00, 0.00, 0.02),
        (-0.08, 0.04, 0.65),
        (-0.34, 0.12, 1.45),
        (-0.78, 0.06, 2.35),
        (-1.32, -0.08, 3.25),
        (-1.88, -0.16, 4.15),
        (-2.36, -0.10, 4.95),
    ]
    main_trunk_rad = [0.42, 0.29, 0.24, 0.20, 0.155, 0.105, 0.055]
    add_spline_tube(
        bm_tree, main_trunk_pts, main_trunk_rad, sides=12, samples_per_seg=5, bark_furrow_amp=0.095, seed_phase=0.4
    )

    # 7 organic flared root buttress collars radiating 360° onto ground bed at minZ = 0.000m!
    for r_i in range(7):
        ang = (2.0 * math.pi * r_i) / 7.0 + 0.18
        ca, sa = math.cos(ang), math.sin(ang)
        reach = 0.88 if r_i % 2 == 0 else 0.72
        buttress_pts = [
            (-0.06 + ca * 0.14, 0.02 + sa * 0.14, 0.82),
            (ca * 0.30, sa * 0.30, 0.36),
            (ca * (reach * 0.68), sa * (reach * 0.68), 0.11),
            (ca * reach, sa * reach, 0.030),
        ]
        add_spline_tube(
            bm_tree, buttress_pts, [0.145, 0.125, 0.085, 0.040], sides=9, samples_per_seg=4, bark_furrow_amp=0.07, seed_phase=r_i
        )

    # 360° twisting multi-limb crown spanning all 4 horizontal quadrants (Front/Back/Left/Right/Top)
    branches = [
        # Secondary bough 1 sweeping forward-left (-X, +Y)
        (
            [(-0.62, 0.08, 2.05), (-0.95, 0.48, 2.55), (-1.42, 0.96, 3.12), (-1.85, 1.38, 3.68)],
            [0.135, 0.105, 0.072, 0.038],
        ),
        # Secondary bough 2 arching back-right (+X, -Y)
        (
            [(-0.48, 0.10, 1.75), (-0.12, -0.36, 2.38), (0.34, -0.82, 3.05), (0.68, -1.18, 3.65)],
            [0.125, 0.095, 0.065, 0.035],
        ),
        # Secondary bough 3 reaching high over platform (-X, -Y)
        (
            [(-1.26, -0.06, 3.15), (-1.58, -0.56, 3.75), (-2.04, -1.08, 4.38), (-2.48, -1.42, 4.88)],
            [0.115, 0.088, 0.058, 0.032],
        ),
        # Secondary bough 4 sweeping rear-right (+X, +Y) for balanced 360° silhouette
        (
            [(-0.36, 0.12, 1.48), (0.14, 0.48, 2.08), (0.64, 0.92, 2.74), (1.02, 1.28, 3.35)],
            [0.120, 0.092, 0.062, 0.034],
        ),
        # Tertiary limbs across all 4 quadrants
        (
            [(-1.35, 0.88, 3.02), (-1.22, 1.34, 3.48), (-1.05, 1.72, 3.92)],
            [0.062, 0.044, 0.026],
        ),
        (
            [(-1.76, -0.14, 3.96), (-1.62, 0.36, 4.52), (-1.48, 0.78, 5.08)],
            [0.072, 0.048, 0.026],
        ),
        (
            [(-1.92, -0.95, 4.25), (-2.28, -0.72, 4.74), (-2.62, -0.48, 5.18)],
            [0.056, 0.038, 0.024],
        ),
        (
            [(0.24, -0.70, 2.90), (0.58, -0.42, 3.42), (0.88, -0.18, 3.88)],
            [0.058, 0.040, 0.024],
        ),
        (
            [(0.48, 0.76, 2.52), (0.86, 0.44, 3.02), (1.16, 0.14, 3.48)],
            [0.056, 0.038, 0.024],
        ),
        (
            [(-1.05, 0.04, 2.78), (-0.54, 0.32, 3.42), (-0.12, 0.62, 4.02)],
            [0.078, 0.052, 0.028],
        ),
    ]
    for b_idx, (b_pts, b_rads) in enumerate(branches):
        add_spline_tube(
            bm_tree, b_pts, b_rads, sides=8, samples_per_seg=3, bark_furrow_amp=0.05, seed_phase=b_idx * 1.3
        )

    _shift_bmesh_ground_zero(bm_tree, 0.0)
    finalize_bmesh_object(bm_tree, "ruined_hero_gnarled_tree", mats["tree_bark"], tree_root, u_scale=0.55, contact_mode="organic-grow")

    # =========================================================================
    # 6. 3D Curving Climbing & Draping Vine Stems (`ruined_climbing_vines`, x = +7.4m)
    # =========================================================================
    vine_root = make_empty("ruined_climbing_vines", kit_root, (7.4, 0.0, 0.0), {"prefabId": "climbingVines", "contactMode": "organic-grow"})

    bm_vines = bmesh.new()
    # Helical pillar-wrapping primary woody vine ascending from Z = 0.02m -> 3.18m around a 0.54m pillar envelope!
    helix_pts_a: list[tuple[float, float, float]] = []
    helix_rads_a: list[float] = []
    n_h = 11
    for i in range(n_h):
        t = i / (n_h - 1)
        ang = t * math.pi * 3.1 + 0.2
        env_r = 0.305 + 0.025 * math.sin(t * 9.0)
        # Rounded-square envelope matching the 0.52m chamfered canopy pillar!
        cx = math.cos(ang)
        sy = math.sin(ang)
        norm_p = (abs(cx) ** 4 + abs(sy) ** 4) ** 0.25
        px = (cx / norm_p) * env_r
        py = (sy / norm_p) * env_r
        pz = 0.025 + t * 3.12
        helix_pts_a.append((px, py, pz))
        helix_rads_a.append(0.026 - 0.011 * t)
    add_spline_tube(bm_vines, helix_pts_a, helix_rads_a, sides=8, samples_per_seg=4)

    # Counter-twining secondary vine stem + cascading canopy/sign aerial drape tendril!
    helix_pts_b: list[tuple[float, float, float]] = []
    helix_rads_b: list[float] = []
    for i in range(9):
        t = i / 8.0
        ang = -t * math.pi * 2.2 + 2.1
        cx, sy = math.cos(ang), math.sin(ang)
        norm_p = (abs(cx) ** 4 + abs(sy) ** 4) ** 0.25
        helix_pts_b.append(((cx / norm_p) * 0.31, (sy / norm_p) * 0.31, 0.03 + t * 2.55))
        helix_rads_b.append(0.021 - 0.008 * t)
    add_spline_tube(bm_vines, helix_pts_b, helix_rads_b, sides=8, samples_per_seg=4)

    # Overhead draping catenary vine loop (designed to drape across hanging `高円寺` signs & E233 cantrails!)
    drape_pts = [
        (-0.28, 0.14, 2.85),
        (-0.56, 0.24, 2.46),
        (-0.88, 0.30, 2.28),
        (-1.18, 0.22, 2.52),
        (-1.38, 0.10, 2.94),
    ]
    add_spline_tube(bm_vines, drape_pts, [0.017, 0.015, 0.014, 0.015, 0.017], sides=8, samples_per_seg=4)

    # Flared organic vine root-entry collar at minZ = 0.000m
    for v_ang in (0.3, 2.4, 4.5):
        vc, vs = math.cos(v_ang), math.sin(v_ang)
        add_spline_tube(
            bm_vines,
            [(vc * 0.30, vs * 0.30, 0.14), (vc * 0.38, vs * 0.38, 0.045), (vc * 0.48, vs * 0.48, 0.015)],
            [0.024, 0.020, 0.014],
            sides=8,
            samples_per_seg=3,
        )

    _shift_bmesh_ground_zero(bm_vines, 0.0)
    finalize_bmesh_object(bm_vines, "ruined_3d_climbing_vine_stems", mats["vine_woody"], vine_root, u_scale=1.6, contact_mode="organic-grow")

    return kit_root
