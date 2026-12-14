"""
Elevated JR Station Overpass & Tokyo Koenji Urban Block Builders:
  6. `jr-overpass-concourse.glb`  (18.0m JR elevated concourse overpass w/ piers, stairwell core, clerestory glazing & rooftop HVAC)
  7. `jr-tokyo-buildings-kit.glb` (4 distinct tileable 3F-5F Tokyo Koenji architectural modules w/ full 360° & rooftop detail)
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
    add_lofted_prism,
    add_louver_grille_slats,
    add_spline_tube,
    finalize_bmesh_object,
    make_empty,
    make_filleted_rect_section,
    make_ibeam_section,
)


def _add_recessed_window_bay(
    bm_mullion: bmesh.types.BMesh,
    bm_glass: bmesh.types.BMesh,
    bm_backing: bmesh.types.BMesh,
    face: str,
    pos: tuple[float, float, float],
    width: float,
    height: float,
    n_panes: int = 2,
    has_transom: bool = True,
) -> None:
    """
    Append a watertight recessed glazing bay with dark interior backing, beveled mullions/sill,
    and 20mm solid tinted safety glass onto wall face `'-Y' | '+Y' | '-X' | '+X'`.
    """
    cx, cy, cz = pos
    frame_d = 0.085
    bar = 0.046

    if face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        # Dark interior backing, solid glass & proud mullion frame placed cleanly outward from wall plane `cy` (zero Z-fighting)
        add_beveled_box(bm_backing, (width - 0.06, 0.024, height - 0.06), (cx, cy + sy * 0.016, cz), bevel=0.005)
        add_beveled_box(bm_glass, (width - 0.08, 0.020, height - 0.08), (cx, cy + sy * 0.044, cz), bevel=0.004)
        # Perimeter mullions + projecting window sill
        add_beveled_box(bm_mullion, (width + 0.05, frame_d + 0.03, bar * 1.15), (cx, cy + sy * 0.058, cz - height * 0.5 + bar * 0.5), bevel=0.008)
        add_beveled_box(bm_mullion, (width, frame_d, bar), (cx, cy + sy * 0.046, cz + height * 0.5 - bar * 0.5), bevel=0.007)
        for jx in (cx - width * 0.5 + bar * 0.5, cx + width * 0.5 - bar * 0.5):
            add_chamfered_prism_box(bm_mullion, (bar, frame_d, height), (jx, cy + sy * 0.046, cz), bevel=0.007)
        for p_i in range(1, max(1, min(n_panes, 3))):
            mx = cx - width * 0.5 + (width * p_i) / min(n_panes, 3)
            add_chamfered_prism_box(bm_mullion, (bar * 0.85, frame_d * 0.85, height - bar), (mx, cy + sy * 0.046, cz), bevel=0.006)
        if has_transom and height >= 1.35:
            add_beveled_box(bm_mullion, (width - bar, frame_d * 0.85, bar * 0.82), (cx, cy + sy * 0.046, cz + height * 0.16), bevel=0.006)
    else:
        sx = -1.0 if face == "-X" else 1.0
        add_beveled_box(bm_backing, (0.024, width - 0.06, height - 0.06), (cx + sx * 0.016, cy, cz), bevel=0.005)
        add_beveled_box(bm_glass, (0.020, width - 0.08, height - 0.08), (cx + sx * 0.044, cy, cz), bevel=0.004)
        add_beveled_box(bm_mullion, (frame_d + 0.03, width + 0.05, bar * 1.15), (cx + sx * 0.058, cy, cz - height * 0.5 + bar * 0.5), bevel=0.008)
        add_beveled_box(bm_mullion, (frame_d, width, bar), (cx + sx * 0.046, cy, cz + height * 0.5 - bar * 0.5), bevel=0.007)
        for jy in (cy - width * 0.5 + bar * 0.5, cy + width * 0.5 - bar * 0.5):
            add_chamfered_prism_box(bm_mullion, (frame_d, bar, height), (cx + sx * 0.046, jy, cz), bevel=0.007)
        for p_i in range(1, max(1, min(n_panes, 3))):
            my = cy - width * 0.5 + (width * p_i) / min(n_panes, 3)
            add_chamfered_prism_box(bm_mullion, (frame_d * 0.85, bar * 0.85, height - bar), (cx + sx * 0.046, my, cz), bevel=0.006)
        if has_transom and height >= 1.35:
            add_beveled_box(bm_mullion, (frame_d * 0.85, width - bar, bar * 0.82), (cx + sx * 0.046, cy, cz + height * 0.16), bevel=0.006)


def _add_rooftop_ac_unit(
    bm_housing: bmesh.types.BMesh,
    bm_trim: bmesh.types.BMesh,
    center: tuple[float, float, float],
    size: tuple[float, float, float] = (0.96, 0.44, 0.78),
    facing: str = "-Y",
    has_top_fan: bool = False,
) -> None:
    """Append a solid beveled split-system / packaged HVAC unit with dunnage feet & 3D louver slats."""
    cx, cy, z_base = center
    wx, wy, wz = size
    # Twin dunnage rail feet + main beveled cabinet
    for dx_off in (-wx * 0.34, wx * 0.34):
        add_beveled_box(bm_trim, (0.09, wy + 0.06, 0.065), (cx + dx_off, cy, z_base + 0.0325), bevel=0.008)
    add_beveled_box(bm_housing, (wx, wy, wz - 0.06), (cx, cy, z_base + 0.05 + (wz - 0.06) * 0.5), bevel=0.020, segments=1)

    if facing in ("-Y", "+Y"):
        sy = -1.0 if facing == "-Y" else 1.0
        add_louver_grille_slats(
            bm_trim,
            (cx - wx * 0.14, cy + sy * (wy * 0.5 + 0.006), z_base + wz * 0.52),
            width=wx * 0.52,
            height=wz * 0.60,
            depth=0.022,
            count=3,
            axis="Y",
            tilt_rad=sy * 0.45,
        )
        add_beveled_box(bm_trim, (wx * 0.22, 0.024, wz * 0.36), (cx + wx * 0.30, cy + sy * (wy * 0.5 + 0.008), z_base + wz * 0.62), bevel=0.005)
    else:
        sx = -1.0 if facing == "-X" else 1.0
        add_louver_grille_slats(
            bm_trim,
            (cx + sx * (wx * 0.5 + 0.006), cy - wy * 0.14, z_base + wz * 0.52),
            width=wy * 0.52,
            height=wz * 0.60,
            depth=0.022,
            count=3,
            axis="X",
            tilt_rad=sx * 0.45,
        )
    if has_top_fan:
        fan_sec = [(math.cos(2 * math.pi * i / 10) * min(wx, wy) * 0.32, math.sin(2 * math.pi * i / 10) * min(wx, wy) * 0.32) for i in range(10)]
        add_extruded_section_along_axis(bm_trim, fan_sec, (cx, cy, z_base + wz - 0.02), (cx, cy, z_base + wz + 0.065), up_hint=(0, 1, 0))


def _add_parapet_roof_assembly(
    bm_wall: bmesh.types.BMesh,
    bm_coping: bmesh.types.BMesh,
    bm_deck: bmesh.types.BMesh,
    origin_xy: tuple[float, float],
    half_x: float,
    half_y: float,
    deck_z: float,
    parapet_h: float = 0.52,
    wall_t: float = 0.26,
    open_x_min: float | None = None,
) -> None:
    """Build 4-sided beveled roof parapet walls + overhanging drip coping + recessed roof deck + access hatch."""
    ox, oy = origin_xy
    # Waterproof roof deck slab
    add_beveled_box(bm_deck, (half_x * 2.0 - 0.16, half_y * 2.0 - 0.16, 0.18), (ox, oy, deck_z - 0.05), bevel=0.014)

    p_cz = deck_z + parapet_h * 0.5
    c_cz = deck_z + parapet_h + 0.028
    # Front (-Y) and Back (+Y) parapet walls + coping
    for sy in (-1.0, 1.0):
        py = oy + sy * (half_y - wall_t * 0.5)
        add_beveled_box(bm_wall, (half_x * 2.0, wall_t, parapet_h), (ox, py, p_cz), bevel=0.018, segments=1)
        add_beveled_box(bm_coping, (half_x * 2.0 + 0.08, wall_t + 0.07, 0.058), (ox, py, c_cz), bevel=0.012, segments=1)
    # Left (-X) and Right (+X) parapet walls + coping
    side_len_y = max(0.3, half_y * 2.0 - wall_t * 1.4)
    for sx in (-1.0, 1.0):
        if sx < 0 and open_x_min is not None:
            continue
        px = ox + sx * (half_x - wall_t * 0.5)
        add_beveled_box(bm_wall, (wall_t, side_len_y, parapet_h), (px, oy, p_cz), bevel=0.018, segments=1)
        add_beveled_box(bm_coping, (wall_t + 0.07, half_y * 2.0 + 0.06, 0.058), (px, oy, c_cz), bevel=0.012, segments=1)

    # Rooftop stair/maintenance access hatch box with sloped metal lid
    add_beveled_box(bm_wall, (1.18, 1.18, 0.34), (ox - half_x * 0.42, oy + half_y * 0.36, deck_z + 0.20), bevel=0.018)
    add_beveled_box(bm_coping, (1.28, 1.28, 0.065), (ox - half_x * 0.42, oy + half_y * 0.36, deck_z + 0.39), bevel=0.012)


# =============================================================================
# 6. JR Overpass Concourse (`jr-overpass-concourse.glb`)
# =============================================================================


def build_jr_overpass_concourse(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    Genuine 18.0m JR Elevated Station Overpass Concourse Span (`minY = 0.000m`, `4.40m` girder clearance):
      - `overpass_support_piers`: 4 grounded concrete piers w/ stepped plinths, haunch capitals & steel seismic braces
      - `overpass_stairwell_core`: enclosed +X stairwell tower w/ entry canopy, slit glazing & rear maintenance door
      - `overpass_bridge_span`: underside I-beam girder soffit, 4-sided corrugated cladding ribs, dual clerestory glazing & interior corridor
      - `overpass_rooftop_plant`: coped roof parapet, waterproof deck, dual packaged HVAC chillers & pipe bridge
    """
    root = make_empty("jr_overpass_concourse_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-overpass-concourse"})

    # 1. Support Piers (`overpass_support_piers`)
    piers_root = make_empty("overpass_support_piers", root, (0.0, 0.0, 0.0), {"partId": "supportPiers"})
    bm_pier_conc = bmesh.new()
    bm_pier_steel = bmesh.new()

    pier_xs = (-7.20, 4.85)
    pier_ys = (-1.78, 1.78)
    for px in pier_xs:
        for py in pier_ys:
            # Grounded stepped concrete base plinth (minZ = 0.000m!)
            add_beveled_box(bm_pier_conc, (1.16, 1.16, 0.22), (px, py, 0.11), bevel=0.022, segments=2)
            add_beveled_box(bm_pier_conc, (0.92, 0.92, 0.14), (px, py, 0.28), bevel=0.018, segments=1)
            # Pier column shaft (Z: 0.32 -> 4.16m) + haunch capital (Z: 4.12 -> 4.46m)
            add_beveled_box(bm_pier_conc, (0.68, 0.68, 3.84), (px, py, 2.24), bevel=0.032, segments=2, contact_subdiv_z=True)
            add_beveled_box(bm_pier_conc, (1.06, 1.06, 0.36), (px, py, 4.28), bevel=0.028, segments=1)
            # Protective dark steel collision guard collar
            add_beveled_box(bm_pier_steel, (0.74, 0.74, 0.74), (px, py, 0.74), bevel=0.018, segments=1)

        # Transverse grade tie-beam at base + upper seismic H-beam cross-brace & knee struts
        add_beveled_box(bm_pier_conc, (0.58, 3.56, 0.24), (px, 0.0, 0.12), bevel=0.018)
        brace_ibeam = make_ibeam_section(0.18, 0.24, 0.018, 0.016)
        add_extruded_section_along_axis(bm_pier_steel, brace_ibeam, (px, -1.78, 3.55), (px, 1.78, 3.55), up_hint=(0, 0, 1))
        for sy in (-1.0, 1.0):
            add_extruded_section_along_axis(bm_pier_steel, brace_ibeam, (px, sy * 1.48, 2.75), (px, sy * 0.45, 3.55), up_hint=(1, 0, 0))

    finalize_bmesh_object(bm_pier_conc, "overpass_piers_concrete", mats["overpass_concrete"], piers_root, u_scale=0.6, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_pier_steel, "overpass_piers_seismic_steel", mats["painted_steel"], piers_root, u_scale=0.7, contact_mode="weathered-rest")

    # 2. Enclosed Stairwell Core (`overpass_stairwell_core`) on +X end (X: 5.35 -> 8.85m, Y: -2.45 -> +2.45m)
    stair_root = make_empty("overpass_stairwell_core", root, (0.0, 0.0, 0.0), {"partId": "stairwellCore"})
    bm_st_conc = bmesh.new()
    bm_st_clad = bmesh.new()
    bm_st_mull = bmesh.new()
    bm_st_glass = bmesh.new()
    bm_st_back = bmesh.new()

    st_cx = 7.10
    # Grounded plinth (minZ = 0.000m!) + reinforced concrete lower core (Z: 0.22 -> 4.46m)
    add_beveled_box(bm_st_conc, (3.62, 5.04, 0.24), (st_cx, 0.0, 0.12), bevel=0.024, segments=2)
    add_beveled_box(bm_st_conc, (3.44, 4.86, 4.26), (st_cx, 0.0, 2.35), bevel=0.032, segments=2, contact_subdiv_z=True)
    # Upper clad stairwell shaft (Z: 4.42 -> 7.82m) + floor belt cornice + diagonal stair flight ribs
    add_beveled_box(bm_st_clad, (3.48, 4.90, 3.40), (st_cx, 0.0, 6.12), bevel=0.030, segments=2)
    add_beveled_box(bm_st_conc, (3.64, 5.06, 0.20), (st_cx, 0.0, 4.46), bevel=0.020)
    for sy in (-2.46, 2.46):
        # Stepped diagonal stair flight reveals on both front (-Y) and rear (+Y) stairwell elevations
        add_beveled_box(bm_st_clad, (2.20, 0.08, 0.22), (st_cx - 0.15, sy, 2.45), bevel=0.012, rot_euler=(0.0, 0.42, 0.0))
        add_beveled_box(bm_st_clad, (2.20, 0.08, 0.22), (st_cx - 0.15, sy, 4.95), bevel=0.012, rot_euler=(0.0, -0.42, 0.0))
    # Front (-Y) entrance canopy hood + vestibule double doorway + concrete threshold
    add_beveled_box(bm_st_conc, (2.10, 0.72, 0.14), (st_cx, -2.72, 0.07), bevel=0.014)
    add_beveled_box(bm_st_mull, (2.18, 0.86, 0.12), (st_cx, -2.84, 2.78), bevel=0.016, segments=1)
    _add_recessed_window_bay(bm_st_mull, bm_st_glass, bm_st_back, "-Y", (st_cx, -2.44, 1.32), 1.72, 2.36, n_panes=2, has_transom=True)
    # Rear (+Y) maintenance steel service door + vertical stair landing slit windows on -Y, +Y, +X
    add_beveled_box(bm_st_mull, (1.12, 0.07, 2.18), (st_cx - 0.65, 2.44, 1.24), bevel=0.012)
    _add_recessed_window_bay(bm_st_mull, bm_st_glass, bm_st_back, "-Y", (st_cx + 0.95, -2.45, 4.95), 0.72, 3.60, n_panes=1, has_transom=True)
    _add_recessed_window_bay(bm_st_mull, bm_st_glass, bm_st_back, "+Y", (st_cx + 0.72, 2.45, 4.65), 0.82, 4.10, n_panes=1, has_transom=True)
    _add_recessed_window_bay(bm_st_mull, bm_st_glass, bm_st_back, "+X", (8.85, 0.0, 4.75), 1.48, 3.80, n_panes=2, has_transom=True)
    # Vertical rainwater downspout running down rear-right corner of stairwell to ground boot
    pipe_sec = [(math.cos(2 * math.pi * i / 8) * 0.048, math.sin(2 * math.pi * i / 8) * 0.048) for i in range(8)]
    add_extruded_section_along_axis(bm_st_mull, pipe_sec, (8.87, 2.36, 0.04), (8.87, 2.36, 7.82), up_hint=(1, 0, 0))
    add_beveled_box(bm_st_mull, (0.16, 0.16, 0.08), (8.87, 2.36, 0.04), bevel=0.010)

    finalize_bmesh_object(bm_st_conc, "overpass_stairwell_concrete", mats["overpass_concrete"], stair_root, u_scale=0.55, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_st_clad, "overpass_stairwell_cladding", mats["overpass_cladding"], stair_root, u_scale=0.6, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_st_mull, "overpass_stairwell_mullions_and_doors", mats["window_mullion_dark"], stair_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_st_glass, "overpass_stairwell_glass", mats["tinted_glass"], stair_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_st_back, "overpass_stairwell_interior", mats["cabin_interior"], stair_root, u_scale=0.4, contact_mode="clean-gasket")

    # 3. Elevated Overpass Bridge Span (`overpass_bridge_span`)
    span_root = make_empty("overpass_bridge_span", root, (0.0, 0.0, 0.0), {"partId": "bridgeSpan"})
    bm_girder = bmesh.new()
    bm_clad = bmesh.new()
    bm_accent = bmesh.new()
    bm_mull = bmesh.new()
    bm_glass = bmesh.new()
    bm_int = bmesh.new()

    # Underside steel box girders (Z: 4.40 -> 4.88m) + 9 transverse underside I-beam cross-ribs + soffit conduit runs
    for gy in (-2.05, 2.05):
        add_beveled_box(bm_girder, (17.90, 0.52, 0.48), (0.0, gy, 4.64), bevel=0.024, segments=1)
    rib_ibeam = make_ibeam_section(0.18, 0.34, 0.018, 0.016)
    for rx in (-8.2, -6.2, -4.2, -2.2, -0.2, 1.8, 3.8, 5.8):
        add_extruded_section_along_axis(bm_girder, rib_ibeam, (rx, -2.35, 4.62), (rx, 2.35, 4.62), up_hint=(0, 0, 1))
    # Concourse deck slab (Z: 4.86 -> 5.08m) + interior floor/ceiling/handrails
    add_beveled_box(bm_girder, (18.00, 5.20, 0.24), (0.0, 0.0, 4.96), bevel=0.024, segments=1)
    add_beveled_box(bm_int, (16.40, 4.50, 0.14), (0.0, 0.0, 7.22), bevel=0.014)
    for sy in (-1.0, 1.0):
        add_beveled_box(bm_int, (14.40, 0.06, 0.06), (-1.20, sy * 2.18, 5.96), bevel=0.008)

    # Lower corrugated spandrel apron (Z: 5.02 -> 5.88m) & upper frieze fascia (Z: 7.16 -> 7.82m) wrapping ALL 4 elevations
    add_beveled_box(bm_clad, (17.98, 5.18, 0.86), (0.0, 0.0, 5.45), bevel=0.028, segments=1)
    add_beveled_box(bm_clad, (17.98, 5.18, 0.66), (0.0, 0.0, 7.49), bevel=0.028, segments=1)
    # 3D corrugated cladding vertical ribs along BOTH front (-Y) and rear (+Y) elevations + -X end wall
    for i_rib in range(15):
        rx = -8.65 + (17.30 * i_rib / 14.0)
        for sy in (-2.60, 2.60):
            add_chamfered_prism_box(bm_clad, (0.095, 0.055, 0.82), (rx, sy, 5.45), bevel=0.010)
            add_chamfered_prism_box(bm_clad, (0.095, 0.055, 0.62), (rx, sy, 7.49), bevel=0.010)
    # -X solid gable/end spandrels & structural corner pilasters
    add_beveled_box(bm_clad, (0.36, 5.14, 1.32), (-8.80, 0.0, 6.52), bevel=0.024, segments=1)
    for px in (-8.78, -5.85, -2.95, -0.05, 2.85, 5.25):
        for sy in (-2.55, 2.55):
            add_chamfered_prism_box(bm_clad, (0.24, 0.22, 1.34), (px, sy, 6.52), bevel=0.018)
    for i_end in range(5):
        ry = -2.10 + (4.20 * i_end / 4.0)
        add_chamfered_prism_box(bm_clad, (0.055, 0.095, 2.72), (-9.00, ry, 6.42), bevel=0.010)
    # Chuo Line vermilion-orange station stripe wrapping spandrel waist
    for sy in (-2.605, 2.605):
        add_beveled_box(bm_accent, (17.92, 0.032, 0.11), (0.0, sy, 5.82), bevel=0.006)
    add_beveled_box(bm_accent, (0.032, 5.14, 0.11), (-9.005, 0.0, 5.82), bevel=0.006)

    # Glazed Clerestory Concourse Windows on BOTH front (-Y) & rear (+Y) + -X end wall
    for sy_face in ("-Y", "+Y"):
        y_w = -2.53 if sy_face == "-Y" else 2.53
        for bx, bw in ((-7.32, 2.62), (-4.40, 2.62), (-1.50, 2.62), (1.40, 2.62), (4.05, 2.08)):
            _add_recessed_window_bay(bm_mull, bm_glass, bm_int, sy_face, (bx, y_w, 6.52), bw, 1.28, n_panes=2, has_transom=False)
    _add_recessed_window_bay(bm_mull, bm_glass, bm_int, "-X", (-8.98, 0.0, 6.52), 2.80, 1.18, n_panes=2, has_transom=False)

    finalize_bmesh_object(bm_girder, "overpass_steel_girder_soffit", mats["painted_steel"], span_root, u_scale=0.6, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_clad, "overpass_corrugated_cladding", mats["overpass_cladding"], span_root, u_scale=0.65, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_accent, "overpass_chuo_accent_band", mats["chuo_orange"], span_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_mull, "overpass_clerestory_mullions", mats["window_mullion_dark"], span_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_glass, "overpass_clerestory_glass", mats["tinted_glass"], span_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_int, "overpass_interior_concourse", mats["cabin_interior"], span_root, u_scale=0.4, contact_mode="clean-gasket")

    # 4. Rooftop Parapet & HVAC Plant (`overpass_rooftop_plant`)
    roof_root = make_empty("overpass_rooftop_plant", root, (0.0, 0.0, 0.0), {"partId": "rooftopPlant"})
    bm_rwall = bmesh.new()
    bm_rcope = bmesh.new()
    bm_rdeck = bmesh.new()
    bm_rhvac = bmesh.new()
    bm_rtrim = bmesh.new()

    _add_parapet_roof_assembly(bm_rwall, bm_rcope, bm_rdeck, (0.0, 0.0), 9.00, 2.60, deck_z=7.82, parapet_h=0.54, wall_t=0.26)
    # Stairwell roof penthouse bulkhead on +X end
    add_beveled_box(bm_rwall, (2.60, 2.80, 0.92), (7.10, 0.0, 8.28), bevel=0.022, segments=2)
    add_beveled_box(bm_rcope, (2.74, 2.94, 0.08), (7.10, 0.0, 8.76), bevel=0.014)
    add_louver_grille_slats(bm_rtrim, (5.80, 0.0, 8.38), width=1.10, height=0.44, depth=0.028, count=4, axis="X", tilt_rad=-0.45)

    # Dual packaged HVAC chiller units on rooftop dunnage rails + chilled-water piping manifold
    for hx in (-4.80, -0.80):
        _add_rooftop_ac_unit(bm_rhvac, bm_rtrim, (hx, 0.15, 7.88), size=(2.20, 1.45, 0.86), facing="-Y", has_top_fan=True)
        _add_rooftop_ac_unit(bm_rhvac, bm_rtrim, (hx, 0.15, 7.88), size=(2.20, 1.45, 0.86), facing="+Y", has_top_fan=False)
    pipe_bus_sec = [(math.cos(2 * math.pi * i / 8) * 0.042, math.sin(2 * math.pi * i / 8) * 0.042) for i in range(8)]
    for py_pipe in (-0.88, -0.68):
        add_extruded_section_along_axis(bm_rtrim, pipe_bus_sec, (-4.90, py_pipe, 8.06), (5.85, py_pipe, 8.06), up_hint=(0, 0, 1))
    # Rooftop safety guardrail along front & rear inner edge
    rail_sec = make_filleted_rect_section(0.032, 0.032, 0.007, corner_segs=1)
    for sy_g in (-2.05, 2.05):
        add_extruded_section_along_axis(bm_rtrim, rail_sec, (-8.40, sy_g, 8.58), (5.50, sy_g, 8.58), up_hint=(0, 0, 1))
        for px_g in (-8.2, -5.5, -2.8, -0.1, 2.6, 5.3):
            add_beveled_box(bm_rtrim, (0.038, 0.038, 0.68), (px_g, sy_g, 8.24), bevel=0.006)

    finalize_bmesh_object(bm_rwall, "overpass_roof_parapet", mats["overpass_cladding"], roof_root, u_scale=0.6, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rcope, "overpass_roof_coping", mats["corrugated_roof"], roof_root, u_scale=0.7, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rdeck, "overpass_roof_deck", mats["tokyo_concrete_roof"], roof_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rhvac, "overpass_rooftop_hvac", mats["hvac_housing_gray"], roof_root, u_scale=0.7, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_rtrim, "overpass_rooftop_piping_and_louvers", mats["dark_steel"], roof_root, u_scale=0.9, contact_mode="weathered-rest")

    return root


# =============================================================================
# 7. Tokyo Koenji 4-Building Modular Architectural Kit (`jr-tokyo-buildings-kit.glb`)
# =============================================================================


def build_jr_tokyo_buildings_kit(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    4 Distinct Tileable Multi-Story Tokyo Koenji Architectural Modules (`minY = 0.000m` per building):
      1. `building_shopfront_3f`       (8.0m W x 7.0m D x 10.6m H)
      2. `building_apartment_4f`       (10.0m W x 7.6m D x 13.4m H)
      3. `building_clinic_karaoke_3f`  (8.4m W x 7.4m D x 11.4m H)
      4. `building_corner_office_5f`   (10.8m W x 8.6m D x 17.8m H)
    """
    kit_root = make_empty("jr_tokyo_buildings_kit_root", None, (0.0, 0.0, 0.0), {"moduleId": "jr-tokyo-buildings-kit"})

    # -------------------------------------------------------------------------
    # Module 1: `building_shopfront_3f` (X = -18.0, 8.0m W x 7.0m D x 10.6m H)
    # -------------------------------------------------------------------------
    b1_root = make_empty("building_shopfront_3f", kit_root, (-18.0, 0.0, 0.0), {"prefabId": "building_shopfront_3f"})
    bm_b1_wall = bmesh.new()
    bm_b1_base = bmesh.new()
    bm_b1_awning = bmesh.new()
    bm_b1_mull = bmesh.new()
    bm_b1_glass = bmesh.new()
    bm_b1_back = bmesh.new()
    bm_b1_roof = bmesh.new()
    bm_b1_hvac = bmesh.new()

    w1, d1 = 8.0, 7.0
    hx1, hy1 = w1 * 0.5, d1 * 0.5
    # Grounded concrete plinth (minZ = 0.000m!) + ground-floor piers framing recessed shopfront arcade
    add_beveled_box(bm_b1_base, (w1, d1, 0.24), (0.0, 0.0, 0.12), bevel=0.022, segments=2)
    for px in (-hx1 + 0.45, hx1 - 0.45):
        add_beveled_box(bm_b1_base, (0.90, d1, 3.20), (px, 0.0, 1.82), bevel=0.026, segments=2)
    add_beveled_box(bm_b1_base, (w1 - 1.60, d1 - 0.55, 3.20), (0.0, 0.275, 1.82), bevel=0.026, segments=2)
    # Ground-floor shopfront glazing + overhead rolled steel shutter box + sloped forest-green fabric awning
    _add_recessed_window_bay(bm_b1_mull, bm_b1_glass, bm_b1_back, "-Y", (0.0, -hy1 + 0.55, 1.48), 5.90, 2.38, n_panes=4, has_transom=True)
    add_beveled_box(bm_b1_mull, (6.20, 0.34, 0.38), (0.0, -hy1 + 0.34, 2.98), bevel=0.016, segments=1)
    # Fabric shop awning + scalloped front valance + steel side support struts
    add_beveled_box(bm_b1_awning, (6.30, 1.05, 0.065), (0.0, -hy1 - 0.36, 2.86), bevel=0.012, rot_euler=(0.38, 0.0, 0.0))
    add_beveled_box(bm_b1_awning, (6.30, 0.045, 0.22), (0.0, -hy1 - 0.84, 2.58), bevel=0.008)
    for ax in (-3.05, 3.05):
        add_beveled_box(bm_b1_mull, (0.045, 0.86, 0.045), (ax, -hy1 - 0.40, 2.66), bevel=0.006, rot_euler=(0.08, 0.0, 0.0))

    # 2F-3F Upper stucco shell + floor belt courses + ribbon windows (Front -Y, Rear +Y, Sides +-X)
    add_beveled_box(bm_b1_wall, (w1, d1, 6.26), (0.0, 0.0, 6.53), bevel=0.032, segments=2)
    for bz in (3.42, 6.55, 9.62):
        add_beveled_box(bm_b1_base, (w1 + 0.08, d1 + 0.08, 0.18), (0.0, 0.0, bz), bevel=0.018)
    for fz in (5.00, 8.10):
        _add_recessed_window_bay(bm_b1_mull, bm_b1_glass, bm_b1_back, "-Y", (0.0, -hy1, fz), 6.50, 1.48, n_panes=3, has_transom=True)
        _add_recessed_window_bay(bm_b1_mull, bm_b1_glass, bm_b1_back, "+Y", (-1.10, hy1, fz), 3.60, 1.24, n_panes=2, has_transom=False)
        _add_recessed_window_bay(bm_b1_mull, bm_b1_glass, bm_b1_back, "+Y", (2.25, hy1, fz), 1.65, 1.24, n_panes=1, has_transom=False)
        # Split AC condenser units mounted on rear exterior brackets
        _add_rooftop_ac_unit(bm_b1_hvac, bm_b1_mull, (1.10, hy1 + 0.22, fz - 0.55), size=(0.86, 0.36, 0.68), facing="+Y")
    # Rear alley service door + electric meter box + vertical downspout (minZ = 0.000m!)
    add_beveled_box(bm_b1_mull, (1.05, 0.08, 2.15), (2.25, hy1 + 0.01, 1.24), bevel=0.012)
    add_beveled_box(bm_b1_hvac, (0.48, 0.14, 0.62), (0.65, hy1 + 0.06, 1.55), bevel=0.010)
    ds_sec = [(math.cos(2 * math.pi * i / 8) * 0.044, math.sin(2 * math.pi * i / 8) * 0.044) for i in range(8)]
    add_extruded_section_along_axis(bm_b1_mull, ds_sec, (hx1 - 0.25, hy1 + 0.055, 0.04), (hx1 - 0.25, hy1 + 0.055, 9.65), up_hint=(0, 1, 0))
    add_beveled_box(bm_b1_mull, (0.15, 0.15, 0.08), (hx1 - 0.25, hy1 + 0.055, 0.04), bevel=0.010)
    # Coped parapet roof + twin roof exhaust cowls
    _add_parapet_roof_assembly(bm_b1_wall, bm_b1_mull, bm_b1_roof, (0.0, 0.0), hx1, hy1, deck_z=9.66, parapet_h=0.56, wall_t=0.26)
    _add_rooftop_ac_unit(bm_b1_hvac, bm_b1_mull, (1.75, -0.55, 9.75), size=(1.10, 0.72, 0.78), facing="-Y", has_top_fan=True)

    finalize_bmesh_object(bm_b1_wall, "shopfront3f_stucco_upper", mats["tokyo_stucco_cream"], b1_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b1_base, "shopfront3f_concrete_plinth_and_belts", mats["overpass_concrete"], b1_root, u_scale=0.55, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b1_awning, "shopfront3f_fabric_awning", mats["awning_forest"], b1_root, u_scale=0.8, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b1_mull, "shopfront3f_mullions_shutter_and_coping", mats["window_mullion_dark"], b1_root, u_scale=0.75, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b1_glass, "shopfront3f_glazing", mats["tinted_glass"], b1_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b1_back, "shopfront3f_interior_backing", mats["cabin_interior"], b1_root, u_scale=0.4, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b1_roof, "shopfront3f_roof_deck", mats["tokyo_concrete_roof"], b1_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b1_hvac, "shopfront3f_hvac_condensers", mats["hvac_housing_gray"], b1_root, u_scale=0.8, contact_mode="weathered-rest")

    # -------------------------------------------------------------------------
    # Module 2: `building_apartment_4f` (X = -6.5, 10.0m W x 7.6m D x 13.4m H)
    # -------------------------------------------------------------------------
    b2_root = make_empty("building_apartment_4f", kit_root, (-6.5, 0.0, 0.0), {"prefabId": "building_apartment_4f"})
    bm_b2_wall = bmesh.new()
    bm_b2_conc = bmesh.new()
    bm_b2_metal = bmesh.new()
    bm_b2_glass = bmesh.new()
    bm_b2_back = bmesh.new()
    bm_b2_roof = bmesh.new()
    bm_b2_tank = bmesh.new()

    w2, d2 = 10.0, 7.6
    hx2, hy2 = w2 * 0.5, d2 * 0.5
    # Grounded plinth (minZ = 0.000m!) + 1F recessed lobby vestibule + bicycle bay rear door
    add_beveled_box(bm_b2_conc, (w2, d2, 0.24), (0.0, 0.0, 0.12), bevel=0.022, segments=2)
    add_beveled_box(bm_b2_wall, (w2, d2, 12.04), (0.0, 0.0, 6.22), bevel=0.035, segments=2)
    add_beveled_box(bm_b2_conc, (w2 + 0.06, d2 + 0.06, 0.22), (0.0, 0.0, 3.08), bevel=0.018)
    # 1F street vestibule canopy & entrance door + rear corridor exit
    add_beveled_box(bm_b2_metal, (2.65, 0.92, 0.11), (-2.10, -hy2 - 0.36, 2.74), bevel=0.014)
    _add_recessed_window_bay(bm_b2_metal, bm_b2_glass, bm_b2_back, "-Y", (-2.10, -hy2, 1.38), 2.15, 2.38, n_panes=2, has_transom=True)
    _add_recessed_window_bay(bm_b2_metal, bm_b2_glass, bm_b2_back, "-Y", (2.10, -hy2, 1.62), 3.20, 1.38, n_panes=3, has_transom=False)
    add_beveled_box(bm_b2_metal, (1.24, 0.08, 2.22), (-2.40, hy2 + 0.01, 1.24), bevel=0.012)

    # 2F-4F Recessed external balcony alcoves with cantilevered floor slabs, metal balustrades & privacy dividers
    balc_xs = (-2.40, 2.40)
    for fz_floor in (3.12, 6.18, 9.24):
        add_beveled_box(bm_b2_conc, (w2 + 0.06, d2 + 0.06, 0.16), (0.0, 0.0, fz_floor), bevel=0.016)
        for bx in balc_xs:
            # Balcony floor slab projecting outward from front (-Y) and rear (+Y)
            for sy, face_str in ((-1.0, "-Y"), (1.0, "+Y")):
                if sy > 0 and bx > 0:
                    continue  # Reserve rear-right (+X,+Y) bay for exterior fire-escape stairwell!
                y_slab = sy * (hy2 + 0.36)
                add_beveled_box(bm_b2_conc, (4.35, 0.78, 0.14), (bx, y_slab, fz_floor), bevel=0.014)
                # Sliding balcony glass door + privacy divider fins
                _add_recessed_window_bay(bm_b2_metal, bm_b2_glass, bm_b2_back, face_str, (bx, sy * hy2, fz_floor + 1.28), 3.30, 2.12, n_panes=3, has_transom=True)
                add_beveled_box(bm_b2_wall, (0.09, 0.72, 2.22), (bx - 2.12, sy * (hy2 + 0.32), fz_floor + 1.15), bevel=0.010)
                add_beveled_box(bm_b2_wall, (0.09, 0.72, 2.22), (bx + 2.12, sy * (hy2 + 0.32), fz_floor + 1.15), bevel=0.010)
                # Metal balustrade: top handrail, mid/bottom rail & 4 vertical pickets
                y_rail = sy * (hy2 + 0.70)
                add_beveled_box(bm_b2_metal, (4.24, 0.045, 0.045), (bx, y_rail, fz_floor + 1.12), bevel=0.008)
                add_beveled_box(bm_b2_metal, (4.24, 0.036, 0.036), (bx, y_rail, fz_floor + 0.14), bevel=0.006)
                for p_i in range(4):
                    px_p = bx - 1.65 + (3.30 * p_i / 3.0)
                    add_chamfered_prism_box(bm_b2_metal, (0.032, 0.032, 0.96), (px_p, y_rail, fz_floor + 0.62), bevel=0.005)
                for sy_end in (bx - 2.10, bx + 2.10):
                    add_beveled_box(bm_b2_metal, (0.038, 0.70, 0.040), (sy_end, sy * (hy2 + 0.35), fz_floor + 1.12), bevel=0.007)

    # Exterior Steel Fire-Escape Staircase + Landings + Guardrails on Rear-Right (+X, +Y) elevation (stays within [-hx2, +hx2]!)
    st_x = 2.45
    st_y = hy2 + 0.42
    for c_x in (0.65, 4.25):
        add_beveled_box(bm_b2_metal, (0.12, 0.12, 12.24), (c_x, hy2 + 0.76, 6.12), bevel=0.012)
    for f_idx, fz_land in enumerate((0.12, 3.12, 6.18, 9.24)):
        add_beveled_box(bm_b2_metal, (3.72, 0.84, 0.12), (st_x, st_y, fz_land), bevel=0.012)
        if f_idx > 0:
            add_beveled_box(bm_b2_metal, (3.72, 0.04, 0.04), (st_x, hy2 + 0.80, fz_land + 1.08), bevel=0.007)
            for rp in (0.72, 2.45, 4.18):
                add_beveled_box(bm_b2_metal, (0.032, 0.032, 1.06), (rp, hy2 + 0.80, fz_land + 0.56), bevel=0.005)
            # Diagonal steel stair flight connecting previous landing to current landing
            z_prev = (0.12, 3.12, 6.18)[f_idx - 1]
            x_a, x_b = (0.95, 3.95) if f_idx % 2 == 1 else (3.95, 0.95)
            add_extruded_section_along_axis(
                bm_b2_metal,
                make_filleted_rect_section(0.56, 0.12, 0.015, corner_segs=1),
                (x_a, st_y, z_prev + 0.04),
                (x_b, st_y, fz_land + 0.04),
                up_hint=(0, 0, 1),
            )

    # Tiled Cornice + Coped Parapet Roof + Cylindrical Rooftop FRP Water Tank on 4-leg Steel Frame
    _add_parapet_roof_assembly(bm_b2_wall, bm_b2_metal, bm_b2_roof, (0.0, 0.0), hx2, hy2, deck_z=12.24, parapet_h=0.58, wall_t=0.28)
    # Rooftop FRP cylindrical water tank (`water_tank_frp`) raised on 4-leg steel stand + vertical ladder
    tx, ty, tz_deck = 2.40, 0.15, 12.28
    for lx in (tx - 0.72, tx + 0.72):
        for ly in (ty - 0.72, ty + 0.72):
            add_beveled_box(bm_b2_metal, (0.11, 0.11, 0.62), (lx, ly, tz_deck + 0.31), bevel=0.012)
    add_beveled_box(bm_b2_metal, (1.66, 1.66, 0.10), (tx, ty, tz_deck + 0.64), bevel=0.012)
    tank_sec = [(math.cos(2 * math.pi * i / 12), math.sin(2 * math.pi * i / 12)) for i in range(12)]
    tank_frames = [
        (Vector((tx, ty, tz_deck + 0.68)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.82, 0.82)),
        (Vector((tx, ty, tz_deck + 0.76)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.88, 0.88)),
        (Vector((tx, ty, tz_deck + 2.08)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.88, 0.88)),
        (Vector((tx, ty, tz_deck + 2.22)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (0.72, 0.72)),
    ]
    add_lofted_prism(bm_b2_tank, tank_sec, tank_frames)
    for rx_lad in (tx - 0.18, tx + 0.18):
        add_beveled_box(bm_b2_metal, (0.032, 0.032, 2.20), (rx_lad, ty - 0.94, tz_deck + 1.12), bevel=0.006)

    finalize_bmesh_object(bm_b2_wall, "apartment4f_tiled_facade", mats["tokyo_tile_beige"], b2_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b2_conc, "apartment4f_balcony_slabs_and_plinth", mats["overpass_concrete"], b2_root, u_scale=0.55, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b2_metal, "apartment4f_balustrades_and_fire_escape", mats["painted_steel"], b2_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b2_glass, "apartment4f_glazing", mats["tinted_glass"], b2_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b2_back, "apartment4f_interior_backing", mats["cabin_interior"], b2_root, u_scale=0.4, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b2_roof, "apartment4f_roof_deck", mats["tokyo_concrete_roof"], b2_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b2_tank, "apartment4f_rooftop_water_tank", mats["water_tank_frp"], b2_root, u_scale=0.7, contact_mode="weathered-rest")

    # -------------------------------------------------------------------------
    # Module 3: `building_clinic_karaoke_3f` (X = +5.5, 8.4m W x 7.4m D x 11.4m H)
    # -------------------------------------------------------------------------
    b3_root = make_empty("building_clinic_karaoke_3f", kit_root, (5.5, 0.0, 0.0), {"prefabId": "building_clinic_karaoke_3f"})
    bm_b3_wall = bmesh.new()
    bm_b3_terra = bmesh.new()
    bm_b3_mull = bmesh.new()
    bm_b3_glass = bmesh.new()
    bm_b3_back = bmesh.new()
    bm_b3_sign_w = bmesh.new()
    bm_b3_sign_b = bmesh.new()
    bm_b3_roof = bmesh.new()
    bm_b3_hvac = bmesh.new()

    w3, d3 = 8.4, 7.4
    hx3, hy3 = w3 * 0.5, d3 * 0.5
    add_beveled_box(bm_b3_terra, (w3, d3, 0.24), (0.0, 0.0, 0.12), bevel=0.022, segments=2)
    add_beveled_box(bm_b3_wall, (w3, d3, 9.58), (0.0, 0.0, 5.01), bevel=0.032, segments=2)
    # Terracotta commercial spandrel bands wrapping all 4 elevations
    for sz in (3.25, 6.45, 9.65):
        add_beveled_box(bm_b3_terra, (w3 + 0.08, d3 + 0.08, 0.42), (0.0, 0.0, sz), bevel=0.020)
    # Corner-wrapped recessed glazing bays (-Y & +X) + rear fire exit & utility windows (+Y & -X)
    _add_recessed_window_bay(bm_b3_mull, bm_b3_glass, bm_b3_back, "-Y", (0.0, -hy3, 1.56), 6.20, 2.38, n_panes=3, has_transom=True)
    for fz in (4.85, 8.05):
        _add_recessed_window_bay(bm_b3_mull, bm_b3_glass, bm_b3_back, "-Y", (0.0, -hy3, fz), 6.40, 1.56, n_panes=3, has_transom=True)
        _add_recessed_window_bay(bm_b3_mull, bm_b3_glass, bm_b3_back, "+X", (hx3, 0.0, fz), 5.20, 1.56, n_panes=3, has_transom=True)
        _add_recessed_window_bay(bm_b3_mull, bm_b3_glass, bm_b3_back, "+Y", (0.80, hy3, fz), 3.60, 1.18, n_panes=2, has_transom=False)
        _add_recessed_window_bay(bm_b3_mull, bm_b3_glass, bm_b3_back, "-X", (-hx3, 0.0, fz), 2.80, 1.18, n_panes=1, has_transom=False)
    add_beveled_box(bm_b3_mull, (1.12, 0.08, 2.18), (-2.10, hy3 + 0.01, 1.24), bevel=0.012)
    # Exterior vertical rainwater downspout pipe + collector hopper + clamps down to minZ = 0.000m
    add_beveled_box(bm_b3_mull, (0.22, 0.18, 0.22), (-hx3 + 0.28, hy3 + 0.09, 9.48), bevel=0.012)
    add_extruded_section_along_axis(bm_b3_mull, ds_sec, (-hx3 + 0.28, hy3 + 0.075, 0.04), (-hx3 + 0.28, hy3 + 0.075, 9.48), up_hint=(0, 1, 0))
    add_beveled_box(bm_b3_mull, (0.15, 0.15, 0.08), (-hx3 + 0.28, hy3 + 0.075, 0.04), bevel=0.010)
    for cz_c in (1.6, 3.8, 6.0, 8.2):
        add_beveled_box(bm_b3_mull, (0.14, 0.10, 0.042), (-hx3 + 0.28, hy3 + 0.055, cz_c), bevel=0.006)

    # Rooftop coped parapet + signboard armature steel truss + crisp neutral commercial sign panels + 3 HVAC condensers
    _add_parapet_roof_assembly(bm_b3_wall, bm_b3_mull, bm_b3_roof, (0.0, 0.0), hx3, hy3, deck_z=9.84, parapet_h=0.54, wall_t=0.26)
    arm_z0, arm_z1 = 9.90, 11.42
    for ax_s in (-2.40, -0.40, 1.60):
        add_beveled_box(bm_b3_mull, (0.09, 0.09, arm_z1 - arm_z0), (ax_s, -hy3 + 0.65, 0.5 * (arm_z0 + arm_z1)), bevel=0.012)
        add_extruded_section_along_axis(bm_b3_mull, make_filleted_rect_section(0.065, 0.065, 0.010), (ax_s, -hy3 + 0.65, arm_z1 - 0.18), (ax_s, -hy3 + 1.95, 9.92), up_hint=(1, 0, 0))
    add_beveled_box(bm_b3_mull, (4.85, 0.07, 0.08), (-0.40, -hy3 + 0.65, arm_z1 - 0.06), bevel=0.010)
    add_beveled_box(bm_b3_sign_w, (4.76, 0.10, 0.96), (-0.40, -hy3 + 0.58, 10.92), bevel=0.012)
    add_beveled_box(bm_b3_sign_b, (4.58, 0.04, 0.22), (-0.40, -hy3 + 0.52, 10.62), bevel=0.006)
    # 3 rooftop HVAC condenser units seated on dunnage rails
    for cx_ac in (-2.25, -0.25, 1.75):
        _add_rooftop_ac_unit(bm_b3_hvac, bm_b3_mull, (cx_ac, 1.45, 9.90), size=(1.10, 0.56, 0.78), facing="+Y", has_top_fan=True)

    finalize_bmesh_object(bm_b3_wall, "clinic3f_stucco_body", mats["tokyo_stucco_cream"], b3_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b3_terra, "clinic3f_terracotta_bands", mats["tokyo_tile_terracotta"], b3_root, u_scale=0.55, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b3_mull, "clinic3f_mullions_downspout_armature", mats["window_mullion_dark"], b3_root, u_scale=0.75, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b3_glass, "clinic3f_glazing", mats["tinted_glass"], b3_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b3_back, "clinic3f_interior_backing", mats["cabin_interior"], b3_root, u_scale=0.4, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b3_sign_w, "clinic3f_rooftop_sign_white", mats["sign_panel_white"], b3_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b3_sign_b, "clinic3f_rooftop_sign_accent", mats["sign_panel_blue"], b3_root, u_scale=0.8, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b3_roof, "clinic3f_roof_deck", mats["tokyo_concrete_roof"], b3_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b3_hvac, "clinic3f_rooftop_hvac_bank", mats["hvac_housing_gray"], b3_root, u_scale=0.8, contact_mode="weathered-rest")

    # -------------------------------------------------------------------------
    # Module 4: `building_corner_office_5f` (X = +18.0, 10.8m W x 8.6m D x 17.8m H)
    # -------------------------------------------------------------------------
    b4_root = make_empty("building_corner_office_5f", kit_root, (18.0, 0.0, 0.0), {"prefabId": "building_corner_office_5f"})
    bm_b4_wall = bmesh.new()
    bm_b4_conc = bmesh.new()
    bm_b4_mull = bmesh.new()
    bm_b4_glass = bmesh.new()
    bm_b4_back = bmesh.new()
    bm_b4_roof = bmesh.new()
    bm_b4_hvac = bmesh.new()

    w4, d4 = 10.8, 8.6
    hx4, hy4 = w4 * 0.5, d4 * 0.5
    # Grounded plinth (minZ = 0.000m!) + Lower 3-story podium (Z: 0.24 -> 9.90m)
    add_beveled_box(bm_b4_conc, (w4, d4, 0.24), (0.0, 0.0, 0.12), bevel=0.022, segments=2)
    add_beveled_box(bm_b4_wall, (w4, d4, 9.70), (0.0, 0.0, 5.05), bevel=0.036, segments=2)
    for bz in (3.42, 6.66, 9.90):
        add_beveled_box(bm_b4_conc, (w4 + 0.10, d4 + 0.10, 0.22), (0.0, 0.0, bz), bevel=0.018)

    # 1F lobby + loading door + 2F-3F continuous spandrel curtain-wall glazing on all 4 elevations
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "-Y", (0.80, -hy4, 1.62), 6.80, 2.52, n_panes=4, has_transom=True)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+X", (hx4, -0.40, 1.62), 5.60, 2.52, n_panes=3, has_transom=True)
    add_beveled_box(bm_b4_mull, (1.60, 0.08, 2.35), (-2.80, hy4 + 0.01, 1.32), bevel=0.014)
    for fz in (5.04, 8.28):
        _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "-Y", (0.0, -hy4, fz), 8.80, 1.72, n_panes=3, has_transom=False)
        _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+Y", (0.0, hy4, fz), 7.60, 1.52, n_panes=2, has_transom=False)
        _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+X", (hx4, 0.0, fz), 6.80, 1.72, n_panes=3, has_transom=False)
        _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "-X", (-hx4, 0.0, fz), 5.80, 1.52, n_panes=2, has_transom=False)

    # Authentic Tokyo `shasen-seigen` stepped setback profile: 4F (Z: 9.90..12.90m) & 5F (Z: 12.90..15.80m)
    # Step back from -Y and +X street lines while keeping +Y and -X aligned flush!
    w4_f4, d4_f4 = 9.4, 7.2
    cx4_f4, cy4_f4 = -0.70, 0.70
    add_beveled_box(bm_b4_wall, (w4_f4, d4_f4, 2.98), (cx4_f4, cy4_f4, 11.40), bevel=0.032, segments=1)
    add_beveled_box(bm_b4_conc, (w4_f4 + 0.10, d4_f4 + 0.10, 0.20), (cx4_f4, cy4_f4, 12.92), bevel=0.018)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "-Y", (cx4_f4, cy4_f4 - d4_f4 * 0.5, 11.40), 7.60, 1.62, n_panes=3, has_transom=False)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+Y", (cx4_f4, hy4, 11.40), 6.60, 1.44, n_panes=2, has_transom=False)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+X", (cx4_f4 + w4_f4 * 0.5, cy4_f4, 11.40), 5.60, 1.62, n_panes=2, has_transom=False)
    # 4F setback terrace safety guardrail along -Y & +X ledge
    add_beveled_box(bm_b4_mull, (w4 - 0.12, 0.045, 0.045), (0.0, -hy4 + 0.14, 10.88), bevel=0.008)
    add_beveled_box(bm_b4_mull, (0.045, d4 - 0.12, 0.045), (hx4 - 0.14, 0.0, 10.88), bevel=0.008)
    for gx_r in (-5.0, 0.0, 5.0):
        add_beveled_box(bm_b4_mull, (0.04, 0.04, 0.90), (gx_r, -hy4 + 0.14, 10.42), bevel=0.006)
    for gy_r in (-3.9, 0.0, 4.0):
        add_beveled_box(bm_b4_mull, (0.04, 0.04, 0.90), (hx4 - 0.14, gy_r, 10.42), bevel=0.006)

    # 5F setback tier
    w4_f5, d4_f5 = 8.0, 5.8
    cx4_f5, cy4_f5 = -1.40, 1.40
    add_beveled_box(bm_b4_wall, (w4_f5, d4_f5, 2.86), (cx4_f5, cy4_f5, 14.36), bevel=0.032, segments=1)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "-Y", (cx4_f5, cy4_f5 - d4_f5 * 0.5, 14.36), 6.20, 1.56, n_panes=3, has_transom=False)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+Y", (cx4_f5, hy4, 14.36), 5.60, 1.40, n_panes=2, has_transom=False)
    _add_recessed_window_bay(bm_b4_mull, bm_b4_glass, bm_b4_back, "+X", (cx4_f5 + w4_f5 * 0.5, cy4_f5, 14.36), 4.20, 1.56, n_panes=2, has_transom=False)

    # Coped roof parapet + elevator penthouse bulkhead + perimeter guardrail + twin chiller bank (Z: 15.80 -> 17.80m)
    _add_parapet_roof_assembly(bm_b4_wall, bm_b4_mull, bm_b4_roof, (cx4_f5, cy4_f5), w4_f5 * 0.5, d4_f5 * 0.5, deck_z=15.78, parapet_h=0.58, wall_t=0.28)
    # Elevator penthouse bulkhead
    ph_x, ph_y = cx4_f5 - 1.80, cy4_f5 + 0.90
    add_beveled_box(bm_b4_wall, (2.60, 2.40, 1.92), (ph_x, ph_y, 16.74), bevel=0.026, segments=1)
    add_beveled_box(bm_b4_conc, (2.76, 2.56, 0.14), (ph_x, ph_y, 17.73), bevel=0.016)
    add_beveled_box(bm_b4_mull, (0.96, 0.08, 1.72), (ph_x + 0.25, ph_y - 1.21, 16.66), bevel=0.012)
    add_louver_grille_slats(bm_b4_mull, (ph_x + 1.32, ph_y, 16.95), width=1.10, height=0.54, depth=0.028, count=3, axis="X", tilt_rad=0.45)
    # Rooftop chiller bank + perimeter safety guardrail
    _add_rooftop_ac_unit(bm_b4_hvac, bm_b4_mull, (cx4_f5 + 1.65, cy4_f5 - 0.85, 15.86), size=(2.20, 1.15, 1.04), facing="-Y", has_top_fan=True)
    _add_rooftop_ac_unit(bm_b4_hvac, bm_b4_mull, (cx4_f5 + 1.65, cy4_f5 + 0.85, 15.86), size=(2.20, 1.15, 1.04), facing="+Y", has_top_fan=True)
    for sy_g in (cy4_f5 - d4_f5 * 0.5 + 0.14, cy4_f5 + d4_f5 * 0.5 - 0.14):
        add_beveled_box(bm_b4_mull, (w4_f5 - 0.28, 0.04, 0.04), (cx4_f5, sy_g, 16.78), bevel=0.007)
        for gx_p in (-3.6, 0.0, 3.6):
            add_beveled_box(bm_b4_mull, (0.04, 0.04, 0.45), (cx4_f5 + gx_p, sy_g, 16.56), bevel=0.006)

    finalize_bmesh_object(bm_b4_wall, "office5f_slate_curtain_wall", mats["tokyo_tile_slate"], b4_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b4_conc, "office5f_concrete_slabs_and_plinth", mats["overpass_concrete"], b4_root, u_scale=0.55, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b4_mull, "office5f_mullions_rails_and_coping", mats["window_mullion_dark"], b4_root, u_scale=0.75, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b4_glass, "office5f_glazing", mats["tinted_glass"], b4_root, u_scale=0.5, weighted_normals=False, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b4_back, "office5f_interior_backing", mats["cabin_interior"], b4_root, u_scale=0.4, contact_mode="clean-gasket")
    finalize_bmesh_object(bm_b4_roof, "office5f_roof_deck", mats["tokyo_concrete_roof"], b4_root, u_scale=0.5, contact_mode="weathered-rest")
    finalize_bmesh_object(bm_b4_hvac, "office5f_rooftop_chiller_bank", mats["hvac_housing_gray"], b4_root, u_scale=0.75, contact_mode="weathered-rest")

    return kit_root
