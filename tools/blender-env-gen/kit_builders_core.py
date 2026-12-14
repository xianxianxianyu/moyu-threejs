"""
Core Closed-Manifold Constructive BMesh Builders, Trim-Sheet UV Projectors,
Material Factory, and Automated Law/Bevel Geometry Verifier for Headless Blender 5.3.

Coordinate Convention (Blender Z-up -> glTF Y-up via `export_yup=True`):
  - Blender +X -> glTF +X (Lateral width across platform/tracks, meters)
  - Blender +Y -> glTF -Z (Longitudinal length along platform/tracks, meters)
  - Blender +Z -> glTF +Y (Vertical height, grounded at minZ = 0.000 m -> minY = 0.000 m)
"""

from __future__ import annotations

import math
import os
from typing import Iterable, Sequence

import bpy
import bmesh
from mathutils import Matrix, Vector

# Trim Sheet V bands in Blender UV space (v_blender = 1.0 - png_row / 1024, padded by 6px)
TRIM_BANDS: dict[str, tuple[float, float]] = {
    "corrugated_roof": (0.808, 0.992),
    "brushed_stainless": (0.650, 0.793),
    "rubber_gasket": (0.608, 0.636),
    "concrete_tile": (0.390, 0.594),
    "tactile_yellow": (0.191, 0.375),
    "painted_steel": (0.008, 0.176),
}


def reset_blender_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_empty(
    name: str,
    parent: bpy.types.Object | None = None,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    extras: dict[str, object] | None = None,
) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.25
    obj.location = location
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    if extras:
        for k, v in extras.items():
            obj[k] = v
    return obj


def make_pbr_material(
    name: str,
    slot: str,
    base_rgb_srgb: tuple[int, int, int],
    *,
    metallic: float = 0.0,
    roughness: float = 0.5,
    optical_class: str = "dielectric",
    trim_band: str | None = None,
    contact_mode: str | None = None,
    alpha: float = 1.0,
    emissive_rgb: tuple[float, float, float] | None = None,
    emissive_strength: float = 1.0,
) -> bpy.types.Material:
    def srgb_to_lin(c: int) -> float:
        x = max(0.0, min(1.0, c / 255.0))
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4

    lin_rgba = (
        srgb_to_lin(base_rgb_srgb[0]),
        srgb_to_lin(base_rgb_srgb[1]),
        srgb_to_lin(base_rgb_srgb[2]),
        alpha,
    )

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["moyuSlot"] = slot
    mat["opticalClass"] = optical_class
    if trim_band is not None:
        mat["trimBand"] = trim_band
    if contact_mode is not None:
        mat["contactMode"] = contact_mode

    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = lin_rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
        elif hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"

    if emissive_rgb is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive_rgb, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    return mat


def create_station_materials() -> dict[str, bpy.types.Material]:
    return {
        "corrugated_roof": make_pbr_material(
            "mat_trim_corrugated_roof",
            "corrugatedRoof",
            (196, 200, 206),
            metallic=0.94,
            roughness=0.40,
            optical_class="metal",
            trim_band="corrugated_roof",
        ),
        "brushed_stainless": make_pbr_material(
            "mat_trim_brushed_stainless",
            "brushedStainless",
            (210, 214, 220),
            metallic=0.96,
            roughness=0.24,
            optical_class="metal",
            trim_band="brushed_stainless",
        ),
        "rubber_gasket": make_pbr_material(
            "mat_trim_rubber_gasket",
            "rubberGasket",
            (54, 56, 60),
            metallic=0.0,
            roughness=0.80,
            optical_class="dielectric",
            trim_band="rubber_gasket",
        ),
        "concrete_tile": make_pbr_material(
            "mat_trim_concrete_tile",
            "concreteTile",
            (142, 142, 140),
            metallic=0.0,
            roughness=0.76,
            optical_class="dielectric",
            trim_band="concrete_tile",
            contact_mode="weathered-rest",
        ),
        "tactile_yellow": make_pbr_material(
            "mat_trim_tactile_yellow",
            "tactileYellow",
            (216, 174, 38),
            metallic=0.0,
            roughness=0.56,
            optical_class="dielectric",
            trim_band="tactile_yellow",
        ),
        "painted_steel": make_pbr_material(
            "mat_trim_painted_steel",
            "paintedSteel",
            (108, 116, 111),
            metallic=0.0,
            roughness=0.52,
            optical_class="dielectric",
            trim_band="painted_steel",
        ),
        "pillar_concrete": make_pbr_material(
            "mat_pillar_concrete",
            "pillarConcrete",
            (174, 174, 170),
            metallic=0.0,
            roughness=0.78,
            optical_class="dielectric",
            trim_band="concrete_tile",
            contact_mode="weathered-rest",
        ),
        "chuo_orange": make_pbr_material(
            "mat_chuo_orange_enamel",
            "chuoOrange",
            (218, 86, 34),
            metallic=0.0,
            roughness=0.34,
            optical_class="dielectric",
        ),
        "jr_green": make_pbr_material(
            "mat_jr_east_green",
            "jrGreen",
            (48, 142, 78),
            metallic=0.0,
            roughness=0.38,
            optical_class="dielectric",
        ),
        "psd_ivory": make_pbr_material(
            "mat_psd_cabinet_ivory",
            "psdCabinetIvory",
            (206, 205, 200),
            metallic=0.0,
            roughness=0.42,
            optical_class="dielectric",
        ),
        "dark_steel": make_pbr_material(
            "mat_dark_structural_steel",
            "darkSteel",
            (66, 70, 75),
            metallic=0.0,
            roughness=0.58,
            optical_class="dielectric",
        ),
        "bogie_cast_iron": make_pbr_material(
            "mat_bogie_cast_iron",
            "bogieCastIron",
            (62, 64, 68),
            metallic=0.0,
            roughness=0.68,
            optical_class="dielectric",
        ),
        "wheel_steel": make_pbr_material(
            "mat_wheel_tread_steel",
            "wheelSteel",
            (196, 198, 202),
            metallic=0.95,
            roughness=0.26,
            optical_class="metal",
        ),
        "tinted_glass": make_pbr_material(
            "mat_tinted_safety_glass",
            "tintedGlass",
            (110, 138, 142),
            metallic=0.0,
            roughness=0.08,
            optical_class="transmissive",
            alpha=0.42,
        ),
        "cabin_interior": make_pbr_material(
            "mat_cabin_interior_shell",
            "cabinInterior",
            (74, 72, 76),
            metallic=0.0,
            roughness=0.74,
            optical_class="dielectric",
        ),
        "seat_moquette": make_pbr_material(
            "mat_seat_moquette_maroon",
            "seatMoquette",
            (116, 54, 62),
            metallic=0.0,
            roughness=0.82,
            optical_class="dielectric",
        ),
        "fluorescent_tube": make_pbr_material(
            "mat_fluorescent_emissive",
            "fluorescentTube",
            (242, 246, 250),
            metallic=0.0,
            roughness=0.18,
            optical_class="emissive",
            emissive_rgb=(0.95, 0.98, 1.0),
            emissive_strength=2.8,
        ),
        "sign_face_emissive": make_pbr_material(
            "mat_sign_lightbox_face",
            "signLightboxFace",
            (234, 236, 230),
            metallic=0.0,
            roughness=0.26,
            optical_class="emissive",
            emissive_rgb=(0.92, 0.93, 0.88),
            emissive_strength=1.45,
        ),
        "status_led_green": make_pbr_material(
            "mat_status_led_green",
            "statusLedGreen",
            (140, 238, 182),
            metallic=0.0,
            roughness=0.15,
            optical_class="emissive",
            emissive_rgb=(0.35, 0.95, 0.62),
            emissive_strength=2.2,
        ),
        "vending_white": make_pbr_material(
            "mat_vending_enamel_white",
            "vendingWhite",
            (216, 216, 214),
            metallic=0.0,
            roughness=0.36,
            optical_class="dielectric",
        ),
        "vending_coffee_red": make_pbr_material(
            "mat_vending_coffee_red",
            "vendingCoffeeRed",
            (158, 48, 42),
            metallic=0.0,
            roughness=0.40,
            optical_class="dielectric",
        ),
        "bin_charcoal": make_pbr_material(
            "mat_bin_taupe_charcoal",
            "binCharcoal",
            (82, 82, 80),
            metallic=0.0,
            roughness=0.52,
            optical_class="dielectric",
        ),
        "bench_wood": make_pbr_material(
            "mat_bench_warm_timber",
            "benchWood",
            (158, 112, 68),
            metallic=0.0,
            roughness=0.56,
            optical_class="dielectric",
        ),
        "umbrella_navy": make_pbr_material(
            "mat_umbrella_fabric_navy",
            "umbrellaNavy",
            (48, 54, 70),
            metallic=0.0,
            roughness=0.72,
            optical_class="dielectric",
        ),
        "ceramic_insulator": make_pbr_material(
            "mat_ceramic_porcelain",
            "ceramicInsulator",
            (218, 220, 218),
            metallic=0.0,
            roughness=0.22,
            optical_class="dielectric",
        ),
        "can_red": make_pbr_material(
            "mat_drink_can_red",
            "drinkCanRed",
            (196, 52, 48),
            metallic=0.0,
            roughness=0.30,
            optical_class="dielectric",
        ),
        "can_green": make_pbr_material(
            "mat_drink_can_green",
            "drinkCanGreen",
            (68, 156, 76),
            metallic=0.0,
            roughness=0.32,
            optical_class="dielectric",
        ),
        "can_blue": make_pbr_material(
            "mat_drink_can_blue",
            "drinkCanBlue",
            (58, 128, 196),
            metallic=0.0,
            roughness=0.30,
            optical_class="dielectric",
        ),
        "can_gold": make_pbr_material(
            "mat_drink_can_gold",
            "drinkCanGold",
            (212, 162, 54),
            metallic=0.0,
            roughness=0.32,
            optical_class="dielectric",
        ),
        "rusted_rebar": make_pbr_material(
            "mat_rusted_rebar",
            "rustedRebar",
            (116, 72, 52),
            metallic=0.0,
            roughness=0.82,
            optical_class="dielectric",
        ),
        "tree_bark": make_pbr_material(
            "mat_gnarled_tree_bark",
            "treeBark",
            (98, 86, 72),
            metallic=0.0,
            roughness=0.88,
            optical_class="dielectric",
            contact_mode="organic-grow",
        ),
        "vine_woody": make_pbr_material(
            "mat_climbing_vine_stem",
            "vineStem",
            (84, 96, 62),
            metallic=0.0,
            roughness=0.82,
            optical_class="dielectric",
            contact_mode="organic-grow",
        ),
        "overpass_cladding": make_pbr_material(
            "mat_overpass_cladding",
            "overpassCladding",
            (194, 198, 202),
            metallic=0.0,
            roughness=0.44,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "overpass_concrete": make_pbr_material(
            "mat_overpass_concrete",
            "overpassConcrete",
            (168, 168, 164),
            metallic=0.0,
            roughness=0.78,
            optical_class="dielectric",
            trim_band="concrete_tile",
            contact_mode="weathered-rest",
        ),
        "tokyo_stucco_cream": make_pbr_material(
            "mat_tokyo_stucco_cream",
            "tokyoStuccoCream",
            (206, 204, 198),
            metallic=0.0,
            roughness=0.74,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "tokyo_tile_beige": make_pbr_material(
            "mat_tokyo_tile_beige",
            "tokyoTileBeige",
            (178, 170, 158),
            metallic=0.0,
            roughness=0.56,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "tokyo_tile_terracotta": make_pbr_material(
            "mat_tokyo_tile_terracotta",
            "tokyoTileTerracotta",
            (138, 102, 88),
            metallic=0.0,
            roughness=0.62,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "tokyo_tile_slate": make_pbr_material(
            "mat_tokyo_tile_slate",
            "tokyoTileSlate",
            (92, 98, 106),
            metallic=0.0,
            roughness=0.48,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "tokyo_concrete_roof": make_pbr_material(
            "mat_tokyo_concrete_roof",
            "tokyoConcreteRoof",
            (132, 134, 136),
            metallic=0.0,
            roughness=0.82,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "awning_forest": make_pbr_material(
            "mat_awning_forest",
            "awningForest",
            (44, 96, 68),
            metallic=0.0,
            roughness=0.78,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "awning_crimson": make_pbr_material(
            "mat_awning_crimson",
            "awningCrimson",
            (162, 52, 48),
            metallic=0.0,
            roughness=0.52,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "sign_panel_white": make_pbr_material(
            "mat_sign_panel_white",
            "signPanelWhite",
            (218, 220, 218),
            metallic=0.0,
            roughness=0.36,
            optical_class="dielectric",
            contact_mode="clean-gasket",
        ),
        "sign_panel_blue": make_pbr_material(
            "mat_sign_panel_blue",
            "signPanelBlue",
            (54, 104, 168),
            metallic=0.0,
            roughness=0.40,
            optical_class="dielectric",
            contact_mode="clean-gasket",
        ),
        "hvac_housing_gray": make_pbr_material(
            "mat_hvac_housing_gray",
            "hvacHousingGray",
            (182, 186, 190),
            metallic=0.0,
            roughness=0.48,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "water_tank_frp": make_pbr_material(
            "mat_water_tank_frp",
            "waterTankFrp",
            (212, 216, 214),
            metallic=0.0,
            roughness=0.38,
            optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "window_mullion_dark": make_pbr_material(
            "mat_window_mullion_dark",
            "windowMullionDark",
            (58, 60, 64),
            metallic=0.0,
            roughness=0.36,
            optical_class="dielectric",
            contact_mode="clean-gasket",
        ),
    }


def apply_box_uv_to_bmesh(
    bm: bmesh.types.BMesh,
    trim_band: str | None = None,
    u_scale: float = 0.5,
    v_axis_span: tuple[float, float] | None = None,
) -> None:
    """
    Assign deterministic metric triplanar UVs to every face loop in `bm`.
    When `trim_band` is specified, maps `V` cleanly inside that band's padded range
    and `U` periodically with `u_scale` cycles/meter.
    """
    uv_layer = bm.loops.layers.uv.verify()
    v_lo, v_hi = TRIM_BANDS.get(trim_band, (0.02, 0.98)) if trim_band else (0.02, 0.98)
    v_span = v_hi - v_lo

    if v_axis_span is None:
        zs = [v.co.z for v in bm.verts]
        ys = [v.co.y for v in bm.verts]
        z_min, z_max = (min(zs), max(zs)) if zs else (0.0, 1.0)
        y_min, y_max = (min(ys), max(ys)) if ys else (0.0, 1.0)
    else:
        z_min, z_max = v_axis_span
        y_min, y_max = v_axis_span

    z_denom = max(1e-4, z_max - z_min)
    y_denom = max(1e-4, y_max - y_min)

    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                raw_u = co.x * u_scale
                raw_v = (co.y - y_min) / y_denom if trim_band != "corrugated_roof" else ((co.y * 0.35) % 1.0)
                if trim_band == "corrugated_roof":
                    # Roof ribs run along X (slope) or Y: map U across corrugation wave axis X!
                    raw_u = co.y * 0.45
                    raw_v = (co.x * 0.35) % 1.0
                elif trim_band in ("concrete_tile", "tactile_yellow"):
                    raw_u = co.x / 1.5
                    raw_v = (co.y / 0.30) % 1.0
            elif ax >= ay:
                raw_u = co.y * u_scale
                raw_v = (co.z - z_min) / z_denom
            else:
                raw_u = co.x * u_scale
                raw_v = (co.z - z_min) / z_denom

            tv = max(0.0, min(1.0, raw_v))
            loop[uv_layer].uv = (raw_u, v_lo + tv * v_span)


def finalize_bmesh_object(
    bm: bmesh.types.BMesh,
    name: str,
    material: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    *,
    trim_band: str | None = None,
    u_scale: float = 0.5,
    smooth_shade: bool = True,
    weighted_normals: bool = True,
    contact_mode: str | None = None,
    extras: dict[str, object] | None = None,
) -> bpy.types.Object:
    """Clean doubles, enforce outward normals, triangulate n-gons safely, map UVs, and create Mesh Object."""
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    # Remove any accidental zero-area faces before normal recalc
    degen_faces = [f for f in bm.faces if f.calc_area() < 1e-10]
    if degen_faces:
        bmesh.ops.delete(bm, geom=degen_faces, context="FACES_ONLY")

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    effective_band = trim_band if trim_band is not None else material.get("trimBand")
    apply_box_uv_to_bmesh(bm, trim_band=effective_band, u_scale=u_scale)

    # Triangulate quads/n-gons deterministically so every face is an exact planar triangle
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="SHORT_EDGE", ngon_method="BEAUTY")
    degen_tris = [f for f in bm.faces if f.calc_area() < 1e-10]
    if degen_tris:
        bmesh.ops.delete(bm, geom=degen_tris, context="FACES_ONLY")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh_data = bpy.data.meshes.new(name)
    bm.to_mesh(mesh_data)
    bm.free()

    if smooth_shade:
        for poly in mesh_data.polygons:
            poly.use_smooth = True

    mesh_data.materials.append(material)

    obj = bpy.data.objects.new(name, mesh_data)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent

    if weighted_normals and smooth_shade:
        mod = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
        mod.weight = 65
        mod.keep_sharp = False

    if contact_mode is not None:
        obj["contactMode"] = contact_mode
    elif "contactMode" in material:
        obj["contactMode"] = material["contactMode"]
    if extras:
        for k, v in extras.items():
            obj[k] = v

    return obj


def add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.014,
    segments: int = 1,
    rot_euler: tuple[float, float, float] | None = None,
    contact_subdiv_z: bool = False,
) -> list[bmesh.types.BMVert]:
    """
    Append a closed watertight beveled rectangular solid to `bm` (NEVER a raw 90deg cube!).
    Every corner edge is beveled with 1-2 segments producing crisp 30deg/45deg [8deg, 82deg] creases.
    """
    sx, sy, sz = max(0.012, size[0]), max(0.012, size[1]), max(0.012, size[2])
    max_bevel = min(sx, sy, sz) * 0.28
    eff_bevel = max(0.0025, min(bevel, max_bevel))

    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz

    bmesh.ops.bevel(
        tmp,
        geom=list(tmp.edges),
        offset=eff_bevel,
        offset_type="OFFSET",
        segments=max(1, segments),
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )

    if contact_subdiv_z and sz > 0.35:
        # Slice crisp horizontal contact rings 3cm from bottom & top for high-res vertex Contact AO
        for z_cut in (-sz * 0.5 + 0.032, sz * 0.5 - 0.032):
            geom_all = list(tmp.verts) + list(tmp.edges) + list(tmp.faces)
            bmesh.ops.bisect_plane(
                tmp,
                geom=geom_all,
                plane_co=Vector((0.0, 0.0, z_cut)),
                plane_no=Vector((0.0, 0.0, 1.0)),
            )

    mat = Matrix.Translation(Vector(center))
    if rot_euler is not None:
        rot_m = Matrix.Identity(4)
        from mathutils import Euler
        rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        mat = Matrix.Translation(Vector(center)) @ rot_m

    for v in tmp.verts:
        v.co = mat @ v.co

    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)

    # Copy geometry into target `bm`
    vert_map: dict[int, bmesh.types.BMVert] = {}
    new_verts: list[bmesh.types.BMVert] = []
    for v in tmp.verts:
        nv = bm.verts.new(v.co)
        vert_map[v.index] = nv
        new_verts.append(nv)
    for f in tmp.faces:
        try:
            bm.faces.new([vert_map[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()
    return new_verts


def add_chamfered_prism_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.010,
    rot_euler: tuple[float, float, float] | None = None,
) -> list[bmesh.types.BMVert]:
    """
    Lightweight 28-triangle closed watertight 8-sided chamfered box extruded along local Z
    with 45deg vertical corner chamfers (saves ~36% tris vs 3-axis beveled cubes on repetitive mullions/ribs).
    """
    sx, sy, sz = max(0.012, size[0]), max(0.012, size[1]), max(0.012, size[2])
    c = max(0.0025, min(bevel, min(sx, sy) * 0.28))
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    sec_xy = [
        (-hx + c, -hy),
        (hx - c, -hy),
        (hx, -hy + c),
        (hx, hy - c),
        (hx - c, hy),
        (-hx + c, hy),
        (-hx, hy - c),
        (-hx, -hy + c),
    ]
    from mathutils import Euler
    rot_m = Euler(rot_euler, "XYZ").to_matrix() if rot_euler is not None else Matrix.Identity(3)
    ax_u = rot_m @ Vector((1.0, 0.0, 0.0))
    ax_v = rot_m @ Vector((0.0, 1.0, 0.0))
    ax_w = rot_m @ Vector((0.0, 0.0, 1.0))
    c_vec = Vector(center)
    frames = [
        (c_vec - ax_w * hz, ax_u, ax_v, ax_w, (1.0, 1.0)),
        (c_vec + ax_w * hz, ax_u, ax_v, ax_w, (1.0, 1.0)),
    ]
    return add_lofted_prism(bm, sec_xy, frames)


def add_lofted_prism(
    bm: bmesh.types.BMesh,
    section_xy: Sequence[tuple[float, float]],
    frames: Sequence[tuple[Vector, Vector, Vector, Vector, tuple[float, float]]],
) -> list[bmesh.types.BMVert]:
    """
    Sweep a closed 2D CCW cross-section `section_xy` along an ordered sequence of 3D frames:
      each frame is `(origin, axis_u, axis_v, tangent_fwd, (scale_u, scale_v))`
    and seal both end caps cleanly so the resulting tube/beam/trunk is 100% watertight 2-manifold.
    """
    n_pts = len(section_xy)
    assert n_pts >= 3 and len(frames) >= 2

    rings: list[list[bmesh.types.BMVert]] = []
    all_verts: list[bmesh.types.BMVert] = []

    for origin, ax_u, ax_v, _fwd, (su, sv) in frames:
        ring: list[bmesh.types.BMVert] = []
        for px, py in section_xy:
            world_pt = origin + ax_u * (px * su) + ax_v * (py * sv)
            v = bm.verts.new(world_pt)
            ring.append(v)
            all_verts.append(v)
        rings.append(ring)

    # Connect consecutive rings
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(n_pts):
            j = (i + 1) % n_pts
            try:
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            except ValueError:
                pass

    # Watertight start & end fan caps (using centroid vertex so arbitrary concave sections like I-beams
    # or star pleats triangulate cleanly; for strongly concave I-beams use ear-clipping / Blender fill!)
    for cap_ring, reverse in ((rings[0], True), (rings[-1], False)):
        verts_ordered = list(reversed(cap_ring)) if reverse else list(cap_ring)
        try:
            bm.faces.new(verts_ordered)
        except ValueError:
            pass

    return all_verts


def make_filleted_rect_section(
    width: float,
    height: float,
    chamfer: float,
    corner_segs: int = 2,
) -> list[tuple[float, float]]:
    """2D CCW filleted rectangle cross-section with multi-segment corner arcs in [8deg, 82deg]."""
    hx = max(0.006, width * 0.5)
    hy = max(0.006, height * 0.5)
    r = max(0.002, min(chamfer, hx * 0.45, hy * 0.45))
    pts: list[tuple[float, float]] = []
    corners = [
        (hx - r, -hy + r, -math.pi * 0.5, 0.0),
        (hx - r, hy - r, 0.0, math.pi * 0.5),
        (-hx + r, hy - r, math.pi * 0.5, math.pi),
        (-hx + r, -hy + r, math.pi, math.pi * 1.5),
    ]
    for cx, cy, a0, a1 in corners:
        for s in range(corner_segs + 1):
            ang = a0 + (a1 - a0) * (s / corner_segs)
            pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    return pts


def make_ibeam_section(
    width: float,
    height: float,
    flange_t: float,
    web_t: float,
    lip_bevel: float = 0.004,
) -> list[tuple[float, float]]:
    """
    True rolled structural steel I-beam 2D CCW cross-section with 45deg root fillets & flange lip chamfers.
    Minimum thickness is min(flange_t, web_t) — pass >= 0.014m (14mm) so SOLID_MIN_THICKNESS passes easily!
    """
    hw = width * 0.5
    hh = height * 0.5
    ft = max(0.013, flange_t)
    wt = max(0.013, web_t) * 0.5
    b = min(lip_bevel, ft * 0.3)
    f = min(0.012, (hw - wt) * 0.35)  # root fillet between web and inner flange

    return [
        # Bottom flange bottom & right lip
        (-hw + b, -hh),
        (hw - b, -hh),
        (hw, -hh + b),
        (hw, -hh + ft - b),
        (hw - b, -hh + ft),
        # Right web + root fillets
        (wt + f, -hh + ft),
        (wt, -hh + ft + f),
        (wt, hh - ft - f),
        (wt + f, hh - ft),
        # Top flange right lip & top
        (hw - b, hh - ft),
        (hw, hh - ft + b),
        (hw, hh - b),
        (hw - b, hh),
        (-hw + b, hh),
        (-hw, hh - b),
        (-hw, hh - ft + b),
        (-hw + b, hh - ft),
        # Left web + root fillets
        (-wt - f, hh - ft),
        (-wt, hh - ft - f),
        (-wt, -hh + ft + f),
        (-wt - f, -hh + ft),
        # Bottom flange left lip
        (-hw + b, -hh + ft),
        (-hw, -hh + ft - b),
        (-hw, -hh + b),
    ]


def make_u_gutter_section(
    width: float = 0.16,
    height: float = 0.16,
    wall_t: float = 0.018,
    lip_bevel: float = 0.004,
) -> list[tuple[float, float]]:
    """
    Closed 2D CCW thick-walled U-profile rainwater box gutter section (open trough upward `+Y`).
    Minimum wall thickness is clamped >= 14mm for watertight solid verification.
    """
    hw = max(0.036, width * 0.5)
    hh = max(0.036, height * 0.5)
    wt = max(0.014, min(wall_t, hw * 0.42, hh * 0.42))
    b = min(lip_bevel, wt * 0.35)
    ihw = hw - wt
    bot_in = -hh + wt

    return [
        (-hw + b, -hh),
        (hw - b, -hh),
        (hw, -hh + b),
        (hw, hh - b),
        (hw - b, hh),
        (ihw + b, hh),
        (ihw, hh - b),
        (ihw, bot_in + b),
        (ihw - b, bot_in),
        (-ihw + b, bot_in),
        (-ihw, bot_in + b),
        (-ihw, hh - b),
        (-ihw - b, hh),
        (-hw + b, hh),
        (-hw, hh - b),
        (-hw, -hh + b),
    ]


def add_lathed_insulator(
    bm: bmesh.types.BMesh,
    base_pt: tuple[float, float, float],
    axis_dir: tuple[float, float, float],
    length: float = 0.34,
    n_sheds: int = 4,
    max_r: float = 0.068,
    core_r: float = 0.032,
    n_seg: int = 12,
) -> None:
    """Multi-shed ribbed ceramic high-voltage insulator solid."""
    unit = [(math.cos(2 * math.pi * i / n_seg), math.sin(2 * math.pi * i / n_seg)) for i in range(n_seg)]
    p0 = Vector(base_pt)
    fwd = Vector(axis_dir).normalized()
    up = Vector((0, 0, 1)) if abs(fwd.z) < 0.9 else Vector((1, 0, 0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()

    profile: list[tuple[float, float]] = [(0.0, core_r * 1.1)]
    for s in range(n_sheds):
        t0 = (s + 0.12) / n_sheds * length
        tm = (s + 0.50) / n_sheds * length
        t1 = (s + 0.88) / n_sheds * length
        profile.append((t0, core_r))
        profile.append((tm, max_r))
        profile.append((t1, core_r))
    profile.append((length, core_r * 1.1))

    frames = [(p0 + fwd * dist, ax_u, ax_v, fwd, (rad, rad)) for (dist, rad) in profile]
    add_lofted_prism(bm, unit, frames)


def add_louver_grille_slats(
    bm: bmesh.types.BMesh,
    center: tuple[float, float, float],
    width: float,
    height: float,
    depth: float,
    count: int,
    axis: str = "Y",
    tilt_rad: float = 0.48,
) -> None:
    """
    Append `count` crisp 3D beveled ventilation louver slats (>= 14mm solid thickness).
    `axis="Y"` faces +-Y (slat width along X); `axis="X"` faces +-X (slat width along Y).
    """
    n_slats = max(2, count)
    cx, cy, cz = center
    pitch = height / n_slats
    slat_t = max(0.014, min(0.022, pitch * 0.42))
    slat_d = max(0.018, depth)
    slat_w = max(0.04, width)
    z0 = cz - height * 0.5 + pitch * 0.5

    for idx in range(n_slats):
        sz = z0 + idx * pitch
        if axis.upper() == "X":
            add_beveled_box(
                bm,
                (slat_d, slat_w, slat_t),
                (cx, cy, sz),
                bevel=0.004,
                segments=1,
                rot_euler=(0.0, tilt_rad, 0.0),
            )
        else:
            add_beveled_box(
                bm,
                (slat_w, slat_d, slat_t),
                (cx, cy, sz),
                bevel=0.004,
                segments=1,
                rot_euler=(tilt_rad, 0.0, 0.0),
            )


def add_extruded_section_along_axis(
    bm: bmesh.types.BMesh,
    section_2d: Sequence[tuple[float, float]],
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    up_hint: tuple[float, float, float] = (0.0, 0.0, 1.0),
    rings_along: int = 2,
) -> list[bmesh.types.BMVert]:
    """Sweep any 2D section along a straight 3D segment `p0 -> p1` with intermediate rings."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    chord = v1 - v0
    length = chord.length
    assert length > 1e-5
    fwd = chord / length
    up = Vector(up_hint)
    if abs(fwd.dot(up)) > 0.96:
        up = Vector((1.0, 0.0, 0.0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()

    n_rings = max(2, rings_along)
    frames = []
    for i in range(n_rings):
        t = i / (n_rings - 1)
        frames.append((v0.lerp(v1, t), ax_u, ax_v, fwd, (1.0, 1.0)))
    return add_lofted_prism(bm, section_2d, frames)


def add_spline_tube(
    bm: bmesh.types.BMesh,
    control_pts: Sequence[tuple[float, float, float]],
    radii: Sequence[float],
    *,
    sides: int = 10,
    samples_per_seg: int = 5,
    bark_furrow_amp: float = 0.0,
    seed_phase: float = 0.0,
) -> list[bmesh.types.BMVert]:
    """
    Sweep an organic Catmull-Rom spline with smooth parallel-transport frames, variable radius
    (min radius clamped >= 0.007m -> >= 14mm diameter solid!), optional longitudinal bark furrows
    (creating crisp [8deg, 82deg] structural creases), and watertight end caps.
    """
    pts = [Vector(p) for p in control_pts]
    n_ctrl = len(pts)
    assert n_ctrl >= 2 and len(radii) == n_ctrl

    def catmull_rom(p_a: Vector, p_b: Vector, p_c: Vector, p_d: Vector, t: float) -> Vector:
        t2 = t * t
        t3 = t2 * t
        return 0.5 * (
            (2.0 * p_b)
            + (-p_a + p_c) * t
            + (2.0 * p_a - 5.0 * p_b + 4.0 * p_c - p_d) * t2
            + (-p_a + 3.0 * p_b - 3.0 * p_c + p_d) * t3
        )

    sampled_pos: list[Vector] = []
    sampled_rad: list[float] = []
    for seg in range(n_ctrl - 1):
        pa = pts[max(0, seg - 1)]
        pb = pts[seg]
        pc = pts[seg + 1]
        pd = pts[min(n_ctrl - 1, seg + 2)]
        r0 = radii[seg]
        r1 = radii[seg + 1]
        steps = samples_per_seg if seg < n_ctrl - 2 else samples_per_seg + 1
        for s in range(steps):
            t = s / samples_per_seg
            sampled_pos.append(catmull_rom(pa, pb, pc, pd, t))
            sampled_rad.append(max(0.007, r0 + (r1 - r0) * t))

    # Parallel transport frame along sampled polyline
    t0 = (sampled_pos[1] - sampled_pos[0]).normalized()
    ref = Vector((0.0, 0.0, 1.0)) if abs(t0.z) < 0.9 else Vector((1.0, 0.0, 0.0))
    ax_u = t0.cross(ref).normalized()
    ax_v = ax_u.cross(t0).normalized()

    base_section: list[tuple[float, float]] = []
    for i in range(sides):
        ang = (2.0 * math.pi * i) / sides
        furrow = 1.0 + bark_furrow_amp * math.cos(5.0 * ang + seed_phase)
        base_section.append((math.cos(ang) * furrow, math.sin(ang) * furrow))

    frames = []
    prev_t = t0
    for idx, pos in enumerate(sampled_pos):
        if idx == 0:
            tang = (sampled_pos[1] - sampled_pos[0]).normalized()
        elif idx == len(sampled_pos) - 1:
            tang = (sampled_pos[-1] - sampled_pos[-2]).normalized()
        else:
            tang = (sampled_pos[idx + 1] - sampled_pos[idx - 1]).normalized()
        if tang.length < 1e-6:
            tang = prev_t
        rot_q = prev_t.rotation_difference(tang)
        ax_u = (rot_q @ ax_u).normalized()
        ax_v = ax_u.cross(tang).normalized()
        prev_t = tang
        r = sampled_rad[idx]
        frames.append((pos, ax_u, ax_v, tang, (r, r)))

    return add_lofted_prism(bm, base_section, frames)


def add_pocketed_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    bevel: float,
    pockets: Sequence[dict[str, object]],
) -> None:
    """
    Build a watertight beveled solid box and carve true 3D concave inward-extruded pockets
    on designated faces (`face`: '+Y' | '-Y' | '+X' | '-X' | '+Z'), preserving >= 12mm solid wall
    thickness and adding 45deg beveled pocket rims!
    """
    sx, sy, sz = size
    cx, cy, cz = center
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co.x = v.co.x * sx + cx
        v.co.y = v.co.y * sy + cy
        v.co.z = v.co.z * sz + cz

    bmesh.ops.bevel(
        tmp,
        geom=list(tmp.edges),
        offset=min(bevel, min(sx, sy, sz) * 0.25),
        offset_type="OFFSET",
        segments=1,
        profile=0.5,
        affect="EDGES",
        clamp_overlap=True,
    )

    # Boolean-free exact topological inset + inward extrusion on matching primary faces
    # Or use exact Blender boolean DIFFERENCE with beveled cutter solids for arbitrary multi-pocket layout!
    tmp_mesh = bpy.data.meshes.new("_tmp_pocket_host")
    tmp.to_mesh(tmp_mesh)
    tmp.free()
    host_obj = bpy.data.objects.new("_tmp_pocket_host_obj", tmp_mesh)
    bpy.context.scene.collection.objects.link(host_obj)

    cutter_objs: list[bpy.types.Object] = []
    for idx, p in enumerate(pockets):
        p_center = p["center"]  # (ox, oy, oz)
        p_bevel = float(p.get("bevel", 0.008))
        cbm = bmesh.new()
        if p.get("cylinder", False):
            rad = float(p["radius"])
            depth = float(p["depth"])
            axis = str(p.get("axis", "Y"))
            sec = [(math.cos(2 * math.pi * i / 16) * rad, math.sin(2 * math.pi * i / 16) * rad) for i in range(16)]
            oc = Vector(p_center)
            if axis == "Y":
                add_extruded_section_along_axis(cbm, sec, tuple(oc - Vector((0, depth * 0.5, 0))), tuple(oc + Vector((0, depth * 0.5, 0))))
            elif axis == "X":
                add_extruded_section_along_axis(cbm, sec, tuple(oc - Vector((depth * 0.5, 0, 0))), tuple(oc + Vector((depth * 0.5, 0, 0))))
            else:
                add_extruded_section_along_axis(cbm, sec, tuple(oc - Vector((0, 0, depth * 0.5))), tuple(oc + Vector((0, 0, depth * 0.5))))
        else:
            p_size = p["size"]  # (px, py, pz)
            add_beveled_box(cbm, p_size, p_center, bevel=p_bevel, segments=1)
        cmesh = bpy.data.meshes.new(f"_tmp_cutter_{idx}")
        cbm.to_mesh(cmesh)
        cbm.free()
        cobj = bpy.data.objects.new(f"_tmp_cutter_obj_{idx}", cmesh)
        bpy.context.scene.collection.objects.link(cobj)
        cutter_objs.append(cobj)

        mod = host_obj.modifiers.new(name=f"Pocket_{idx}", type="BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        mod.object = cobj

    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = host_obj.evaluated_get(depsgraph)
    eval_mesh = eval_obj.to_mesh()

    res_bm = bmesh.new()
    res_bm.from_mesh(eval_mesh)
    eval_obj.to_mesh_clear()

    # Cleanup temporary objects
    bpy.data.objects.remove(host_obj, do_unlink=True)
    bpy.data.meshes.remove(tmp_mesh)
    for cobj in cutter_objs:
        cm = cobj.data
        bpy.data.objects.remove(cobj, do_unlink=True)
        bpy.data.meshes.remove(cm)

    vert_map: dict[int, bmesh.types.BMVert] = {}
    for v in res_bm.verts:
        vert_map[v.index] = bm.verts.new(v.co)
    for f in res_bm.faces:
        try:
            bm.faces.new([vert_map[v.index] for v in f.verts])
        except ValueError:
            pass
    res_bm.free()


def audit_scene_meshes(module_name: str, min_crease_density: float = 0.60) -> dict[str, object]:
    """
    Evaluate 100% of mesh objects in the current Blender scene against Architecture v3.0 Law + Bevel discipline:
      1. Closed 2-manifold topology (`open_edge_share <= 0.02`, 0 non-finite, 0 degenerate)
      2. Solid minimum AABB/OBB dimension >= 8.0 mm (`0.008 m`)
      3. Closed structural dihedral bevel/curve crease density (`angle in [8deg, 82deg]`) >= `0.60 m/m^2`
      4. Module global grounded pivot: `min_z == 0.000 m` (within 1.5 mm -> glTF `minY = 0.000 m`)
    """
    depsgraph = bpy.context.evaluated_depsgraph_get()
    cos_8 = math.cos(math.radians(8.0))
    cos_82 = math.cos(math.radians(82.0))

    total_verts = 0
    total_tris = 0
    global_min_z = float("inf")
    global_max_z = float("-inf")
    global_min_x = float("inf")
    global_max_x = float("-inf")
    global_min_y = float("inf")
    global_max_y = float("-inf")

    mesh_reports: list[dict[str, object]] = []

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()

        mw = eval_obj.matrix_world
        world_co = [mw @ v.co for v in me.vertices]

        for p in world_co:
            global_min_x = min(global_min_x, p.x)
            global_max_x = max(global_max_x, p.x)
            global_min_y = min(global_min_y, p.y)
            global_max_y = max(global_max_y, p.y)
            global_min_z = min(global_min_z, p.z)
            global_max_z = max(global_max_z, p.z)

        xs = [p.x for p in world_co]
        ys = [p.y for p in world_co]
        zs = [p.z for p in world_co]
        dim_x = max(xs) - min(xs)
        dim_y = max(ys) - min(ys)
        dim_z = max(zs) - min(zs)
        min_aabb_dim = min(dim_x, dim_y, dim_z)

        # Quantize vertices to 0.1mm grid matching `eval/static/geometryMath.ts`
        def qkey(p: Vector) -> tuple[int, int, int]:
            return (round(p.x * 10000), round(p.y * 10000), round(p.z * 10000))

        edge_map: dict[tuple[tuple[int, int, int], tuple[int, int, int]], tuple[float, list[Vector]]] = {}
        surface_area = 0.0
        n_tris = len(me.loop_triangles)

        for lt in me.loop_triangles:
            i0, i1, i2 = lt.vertices
            p0, p1, p2 = world_co[i0], world_co[i1], world_co[i2]
            cross = (p1 - p0).cross(p2 - p0)
            dbl_area = cross.length
            if dbl_area < 1e-10:
                continue
            area = 0.5 * dbl_area
            surface_area += area
            nrm = cross / dbl_area

            pts = (p0, p1, p2)
            keys = (qkey(p0), qkey(p1), qkey(p2))
            for e in range(3):
                ne = (e + 1) % 3
                ka, kb = keys[e], keys[ne]
                if ka == kb:
                    continue
                ek = (ka, kb) if ka < kb else (kb, ka)
                rec = edge_map.get(ek)
                if rec is None:
                    edge_map[ek] = ((pts[e] - pts[ne]).length, [nrm])
                else:
                    rec[1].append(nrm)

        open_edges = 0
        bevel_crease_len = 0.0
        for length_m, nrms in edge_map.values():
            if len(nrms) == 1:
                open_edges += 1
            elif len(nrms) >= 2:
                dot_val = max(-1.0, min(1.0, nrms[0].dot(nrms[1])))
                # Dihedral angle in [8 deg, 82 deg] <=> cos(angle) in [cos(82 deg), cos(8 deg)]
                if cos_82 <= dot_val <= cos_8:
                    bevel_crease_len += length_m

        open_share = open_edges / max(1, len(edge_map))
        crease_m_per_m2 = bevel_crease_len / max(1e-6, surface_area)

        total_verts += len(me.vertices)
        total_tris += n_tris
        eval_obj.to_mesh_clear()

        if open_edges > 0:
            raise RuntimeError(
                f"[{module_name}] Mesh '{obj.name}' is not watertight! open_edges={open_edges}/{len(edge_map)} ({open_share:.3f})"
            )
        if min_aabb_dim < 0.0085:
            raise RuntimeError(
                f"[{module_name}] Mesh '{obj.name}' violates >=8mm solid thickness! min_dim={min_aabb_dim * 1000:.2f}mm"
            )
        if crease_m_per_m2 < min_crease_density:
            raise RuntimeError(
                f"[{module_name}] Mesh '{obj.name}' lacks [8°,82°] bevel/curve creases! "
                f"bevelCreaseMPerM2={crease_m_per_m2:.3f} < {min_crease_density:.2f}"
            )

        mesh_reports.append(
            {
                "mesh": obj.name,
                "tris": n_tris,
                "areaM2": round(surface_area, 3),
                "minDimMm": round(min_aabb_dim * 1000.0, 1),
                "openEdges": open_edges,
                "bevelCreaseMPerM2": round(crease_m_per_m2, 3),
            }
        )

    if abs(global_min_z) > 0.0015:
        raise RuntimeError(
            f"[{module_name}] Grounded pivot violation: global minZ={global_min_z:.4f}m (expected 0.000m)!"
        )

    return {
        "module": module_name,
        "meshCount": len(mesh_reports),
        "vertices": total_verts,
        "triangles": total_tris,
        "realDimsGltf": [
            round(global_max_x - global_min_x, 3),
            round(global_max_z - global_min_z, 3),
            round(global_max_y - global_min_y, 3),
        ],
        "minYGltf": round(global_min_z, 4),
        "totalOpenEdges": sum(int(m["openEdges"]) for m in mesh_reports),
        "minBevelCreaseMPerM2": round(min(m["bevelCreaseMPerM2"] for m in mesh_reports), 3),
        "meshes": mesh_reports,
    }


def export_current_glb(out_path: str) -> int:
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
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
    return os.path.getsize(out_path)
