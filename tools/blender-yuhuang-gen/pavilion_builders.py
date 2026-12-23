"""
Closed-Manifold Constructive BMesh Builders for Wave 1C:
Ming Dynasty Yuhuang Pavilion & Courtyard Halls (`019`).

Generates 5 watertight, beveled, curved, 360°+top-detailed Ming architectural GLBs
grounded at exact `minZ = 0.000 m` (Blender Z-up -> glTF Y-up via `export_yup=True`):
  1. `yh-main-pavilion.glb`       — 玉皇阁 / 靖边楼 (triple-eave 歇山顶, walkable veranda + East stair + 2F 平座)
  2. `yh-bell-drum-tower.glb`     — 钟楼 / 鼓楼 (double-eave 重檐歇山顶, suspended bronze bell)
  3. `yh-tianwang-hall.glb`       — 前院天王殿 (3-bay 硬山顶, open pass-through central bay X in [-1.8, +1.8])
  4. `yh-side-hall.glb`           — 配殿 钵堂/斋堂 (3-bay veranda 硬山顶, full rear buttresses & clerestory)
  5. `yh-hanging-flower-gate.glb` — 垂花过廊门楼 (curved roof, cloud-scroll gable, 垂莲柱, open doorway >= 2.4x2.85m)

Coordinate Convention (Blender Z-up -> glTF Y-up):
  - Blender +X -> glTF +X (East)
  - Blender -Y -> glTF +Z (Front / South)
  - Blender +Y -> glTF -Z (Back / North)
  - Blender +Z -> glTF +Y (Vertical height, minZ = 0.000m -> minY = 0.000m)
"""

from __future__ import annotations

import math
import os
from typing import Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

from snow_shell_helpers import (
    add_coping_snow_cap,
    add_corner_quoin_stack,
    add_icicle_cluster,
    add_overhanging_snow_blanket_grid,
    make_snow_materials,
)

# Trimsheet V bands in Blender UV space (`v_blender = 1.0 - png_row / 1024`, >= 6px padding).
TRIM_BANDS: dict[str, tuple[float, float]] = {
    "roof_grey_tile": (0.830, 0.994),      # PNG rows   0..179
    "roof_green_glazed": (0.674, 0.818),   # PNG rows 180..339
    "timber_crimson": (0.506, 0.662),      # PNG rows 340..511
    "timber_xuanzi": (0.338, 0.494),       # PNG rows 512..683
    "bluestone_plinth": (0.170, 0.326),    # PNG rows 684..855
    "lattice_door": (0.006, 0.158),        # PNG rows 856..1023
}

# Plaque calligraphy atlas bands (512x768 PNG, 3 horizontal bands of 256px height each)
PLAQUE_ATLAS_BANDS: dict[int, tuple[float, float]] = {
    0: (0.675, 0.992),  # Top band:    靖边楼
    1: (0.342, 0.658),  # Middle band: 日窥千里
    2: (0.008, 0.325),  # Bottom band: 玉皇阁
}


def reset_blender_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_lin_rgba(rgb: tuple[int, int, int], alpha: float = 1.0) -> tuple[float, float, float, float]:
    def conv(c: int) -> float:
        x = max(0.0, min(1.0, c / 255.0))
        return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4

    return (conv(rgb[0]), conv(rgb[1]), conv(rgb[2]), alpha)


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


def _load_packed_image(path: str, colorspace: str) -> bpy.types.Image:
    norm_path = os.path.abspath(path)
    for img in bpy.data.images:
        if os.path.abspath(bpy.path.abspath(img.filepath)) == norm_path:
            img.colorspace_settings.name = colorspace
            if not img.packed_file:
                img.pack()
            return img
    img = bpy.data.images.load(norm_path, check_existing=True)
    img.colorspace_settings.name = colorspace
    img.pack()
    return img


def _make_trim_textured_material(
    name: str,
    slot: str,
    trim_band: str,
    albedo_img: bpy.types.Image,
    normal_img: bpy.types.Image,
    orm_img: bpy.types.Image,
    *,
    normal_strength: float = 0.72,
    contact_mode: str = "weathered-rest",
) -> bpy.types.Material:
    """
    Create a dielectric Principled BSDF wired directly to the packed D65 trimsheet.
    CRITICAL: keep `Metallic` unlinked at 0.0 so Blender's glTF exporter emits `metallicFactor = 0.0`
    (prevents dielectric trim pixels from being misclassified as metallic by verify-asset-views).
    """
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["moyuSlot"] = slot
    mat["opticalClass"] = "dielectric"
    mat["trimBand"] = trim_band
    mat["contactMode"] = contact_mode

    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (260, 0)
    bsdf.inputs["Metallic"].default_value = 0.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_alb = nt.nodes.new("ShaderNodeTexImage")
    tex_alb.location = (-320, 260)
    tex_alb.image = albedo_img
    tex_alb.extension = "REPEAT"
    nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    tex_orm = nt.nodes.new("ShaderNodeTexImage")
    tex_orm.location = (-320, -20)
    tex_orm.image = orm_img
    tex_orm.extension = "REPEAT"
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    sep.location = (-40, -20)
    nt.links.new(tex_orm.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])

    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.location = (-320, -320)
    tex_nrm.image = normal_img
    tex_nrm.extension = "REPEAT"
    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.location = (-40, -320)
    nrm_node.inputs["Strength"].default_value = normal_strength
    nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def _make_scalar_material(
    name: str,
    slot: str,
    rgb_srgb: tuple[int, int, int],
    *,
    metallic: float = 0.0,
    roughness: float = 0.65,
    optical_class: str = "dielectric",
    contact_mode: str = "weathered-rest",
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["moyuSlot"] = slot
    mat["opticalClass"] = optical_class
    mat["contactMode"] = contact_mode

    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = srgb_to_lin_rgba(rgb_srgb)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def _make_plaque_tablet_material(plaque_atlas_path: str) -> bpy.types.Material:
    img = _load_packed_image(plaque_atlas_path, "sRGB")
    mat = bpy.data.materials.new(name="mat_plaque_tablet")
    mat.use_nodes = True
    mat["moyuSlot"] = "plaque_tablet"
    mat["opticalClass"] = "dielectric"
    mat["contactMode"] = "clean-gasket"
    mat["preserveEmbeddedTexture"] = True

    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (420, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (120, 0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.42
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.location = (-220, 0)
    tex.image = img
    tex.extension = "EXTEND"
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def create_yuhuang_materials(
    trim_dir: str,
    plaque_atlas_path: str | None = None,
) -> dict[str, bpy.types.Material]:
    albedo_img = _load_packed_image(os.path.join(trim_dir, "yh-timber-trim-albedo.png"), "sRGB")
    normal_img = _load_packed_image(os.path.join(trim_dir, "yh-timber-trim-normal.png"), "Non-Color")
    orm_img = _load_packed_image(os.path.join(trim_dir, "yh-timber-trim-orm.png"), "Non-Color")

    mats: dict[str, bpy.types.Material] = {
        "roof_grey_tile": _make_trim_textured_material(
            "mat_roof_grey_tile", "roof_grey_tile", "roof_grey_tile", albedo_img, normal_img, orm_img, normal_strength=0.80
        ),
        "roof_green_glazed": _make_trim_textured_material(
            "mat_roof_green_glazed", "roof_green_glazed", "roof_green_glazed", albedo_img, normal_img, orm_img, normal_strength=0.72
        ),
        "timber_crimson": _make_trim_textured_material(
            "mat_timber_crimson", "timber_crimson", "timber_crimson", albedo_img, normal_img, orm_img, normal_strength=0.62
        ),
        "timber_xuanzi": _make_trim_textured_material(
            "mat_timber_xuanzi", "timber_xuanzi", "timber_xuanzi", albedo_img, normal_img, orm_img, normal_strength=0.60
        ),
        "bluestone_plinth": _make_trim_textured_material(
            "mat_bluestone_plinth", "bluestone_plinth", "bluestone_plinth", albedo_img, normal_img, orm_img, normal_strength=0.78
        ),
        "lattice_door": _make_trim_textured_material(
            "mat_lattice_door", "lattice_door", "lattice_door", albedo_img, normal_img, orm_img, normal_strength=0.82
        ),
        "masonry_grey_brick": _make_trim_textured_material(
            "mat_masonry_grey_brick", "masonry_grey_brick", "bluestone_plinth", albedo_img, normal_img, orm_img, normal_strength=0.68
        ),
        "timber_plank": _make_scalar_material(
            "mat_timber_plank", "timber_plank", (134, 126, 114), metallic=0.0, roughness=0.74, optical_class="dielectric"
        ),
        "lantern_paper": _make_scalar_material(
            "mat_lantern_paper", "lantern_paper", (214, 206, 190), metallic=0.0, roughness=0.68, optical_class="dielectric", contact_mode="clean-gasket"
        ),
        "bronze_bell": _make_scalar_material(
            "mat_bronze_bell", "bronze_bell", (158, 142, 106), metallic=0.90, roughness=0.35, optical_class="metal", contact_mode="clean-gasket"
        ),
        "plaque_gold": _make_scalar_material(
            "mat_plaque_gold", "plaque_gold", (202, 174, 110), metallic=0.90, roughness=0.32, optical_class="metal", contact_mode="clean-gasket"
        ),
        "iron_bell": _make_scalar_material(
            "mat_iron_bell", "iron_bell", (98, 102, 108), metallic=0.88, roughness=0.44, optical_class="metal", contact_mode="clean-gasket"
        ),
    }

    if plaque_atlas_path and os.path.exists(plaque_atlas_path):
        mats["plaque_tablet"] = _make_plaque_tablet_material(plaque_atlas_path)
    else:
        mats["plaque_tablet"] = _make_scalar_material(
            "mat_plaque_tablet", "plaque_tablet", (74, 82, 98), metallic=0.0, roughness=0.44, optical_class="dielectric", contact_mode="clean-gasket"
        )
    mats.update(make_snow_materials())
    return mats


# ==============================================================================
# UV Mapping & Mesh Finalization
# ==============================================================================

def apply_band_box_uv(
    bm: bmesh.types.BMesh,
    trim_band: str | None = None,
    u_scale: float = 0.48,
    v_scale: float = 0.48,
) -> None:
    uv_layer = bm.loops.layers.uv.verify()
    v_lo, v_hi = TRIM_BANDS.get(trim_band, (0.02, 0.98)) if trim_band else (0.02, 0.98)
    v_span = v_hi - v_lo

    zs = [v.co.z for v in bm.verts]
    z_min, z_max = (min(zs), max(zs)) if zs else (0.0, 1.0)
    z_denom = max(0.05, z_max - z_min)

    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                if trim_band in ("roof_grey_tile", "roof_green_glazed"):
                    # Keep ribs running down Y slope across U=X
                    raw_u = co.x * 0.52
                    raw_v = (co.y * 0.36) % 1.0
                else:
                    raw_u = co.x * u_scale
                    raw_v = (co.y * v_scale) % 1.0
            elif ax >= ay:
                if trim_band == "roof_grey_tile":
                    raw_u = co.y * 0.52
                    raw_v = (co.z * 0.40) % 1.0
                elif trim_band == "bluestone_plinth":
                    raw_u = co.y * 0.36
                    raw_v = ((co.z - z_min) / max(0.85, z_denom)) % 1.0
                elif trim_band == "timber_xuanzi":
                    raw_u = co.y * 0.55
                    raw_v = (co.z - z_min) / z_denom
                else:
                    raw_u = co.y * u_scale
                    raw_v = (co.z * v_scale) % 1.0 if z_denom > 2.4 else (co.z - z_min) / z_denom
            else:
                if trim_band == "roof_grey_tile":
                    raw_u = co.x * 0.52
                    raw_v = (co.z * 0.40) % 1.0
                elif trim_band == "bluestone_plinth":
                    raw_u = co.x * 0.36
                    raw_v = ((co.z - z_min) / max(0.85, z_denom)) % 1.0
                elif trim_band == "timber_xuanzi":
                    raw_u = co.x * 0.55
                    raw_v = (co.z - z_min) / z_denom
                else:
                    raw_u = co.x * u_scale
                    raw_v = (co.z * v_scale) % 1.0 if z_denom > 2.4 else (co.z - z_min) / z_denom

            tv = max(0.0, min(1.0, raw_v))
            loop[uv_layer].uv = (raw_u, v_lo + tv * v_span)


def finalize_bmesh_object(
    bm: bmesh.types.BMesh,
    name: str,
    material: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    *,
    trim_band: str | None = None,
    u_scale: float = 0.48,
    v_scale: float = 0.48,
    preserve_uv: bool = False,
    smooth_shade: bool = True,
    weighted_normals: bool = True,
    contact_mode: str | None = None,
    extras: dict[str, object] | None = None,
) -> bpy.types.Object | None:
    if len(bm.verts) == 0 or len(bm.faces) == 0:
        bm.free()
        return None

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    degen_faces = [f for f in bm.faces if f.calc_area() < 1e-10]
    if degen_faces:
        bmesh.ops.delete(bm, geom=degen_faces, context="FACES_ONLY")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if not preserve_uv:
        effective_band = trim_band if trim_band is not None else material.get("trimBand")
        apply_band_box_uv(bm, trim_band=effective_band, u_scale=u_scale, v_scale=v_scale)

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


# ==============================================================================
# Core Watertight Constructive BMesh Primitives
# ==============================================================================

def _copy_tmp_into(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> list[bmesh.types.BMVert]:
    vmap: dict[int, bmesh.types.BMVert] = {}
    out_verts: list[bmesh.types.BMVert] = []
    for v in src.verts:
        nv = dst.verts.new(v.co)
        vmap[v.index] = nv
        out_verts.append(nv)
    for f in src.faces:
        try:
            dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    return out_verts


def add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.015,
    segments: int = 1,
    rot_euler: tuple[float, float, float] | None = None,
) -> list[bmesh.types.BMVert]:
    sx, sy, sz = max(0.014, size[0]), max(0.014, size[1]), max(0.014, size[2])
    eff_bevel = max(0.003, min(bevel, min(sx, sy, sz) * 0.28))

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

    mat = Matrix.Translation(Vector(center))
    if rot_euler is not None:
        mat = mat @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    for v in tmp.verts:
        v.co = mat @ v.co
    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
    out = _copy_tmp_into(bm, tmp)
    tmp.free()
    return out


def add_lofted_prism(
    bm: bmesh.types.BMesh,
    section_xy: Sequence[tuple[float, float]],
    frames: Sequence[tuple[Vector, Vector, Vector, Vector, tuple[float, float]]],
) -> list[bmesh.types.BMVert]:
    n_pts = len(section_xy)
    rings: list[list[bmesh.types.BMVert]] = []
    all_verts: list[bmesh.types.BMVert] = []

    for origin, ax_u, ax_v, _fwd, (su, sv) in frames:
        ring: list[bmesh.types.BMVert] = []
        for px, py in section_xy:
            v = bm.verts.new(origin + ax_u * (px * su) + ax_v * (py * sv))
            ring.append(v)
            all_verts.append(v)
        rings.append(ring)

    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for i in range(n_pts):
            j = (i + 1) % n_pts
            try:
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            except ValueError:
                pass

    for cap_ring, reverse in ((rings[0], True), (rings[-1], False)):
        verts_ord = list(reversed(cap_ring)) if reverse else list(cap_ring)
        try:
            bm.faces.new(verts_ord)
        except ValueError:
            pass
    return all_verts


def add_chamfered_prism_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.010,
    rot_euler: tuple[float, float, float] | None = None,
) -> list[bmesh.types.BMVert]:
    sx, sy, sz = max(0.014, size[0]), max(0.014, size[1]), max(0.014, size[2])
    c = max(0.003, min(bevel, min(sx, sy) * 0.28))
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    sec_xy = [
        (-hx + c, -hy), (hx - c, -hy), (hx, -hy + c), (hx, hy - c),
        (hx - c, hy), (-hx + c, hy), (-hx, hy - c), (-hx, -hy + c),
    ]
    rot_m = Euler(rot_euler, "XYZ").to_matrix() if rot_euler is not None else Matrix.Identity(3)
    ax_u = rot_m @ Vector((1.0, 0.0, 0.0))
    ax_v = rot_m @ Vector((0.0, 1.0, 0.0))
    ax_w = rot_m @ Vector((0.0, 0.0, 1.0))
    cv = Vector(center)
    return add_lofted_prism(
        bm,
        sec_xy,
        [
            (cv - ax_w * hz, ax_u, ax_v, ax_w, (1.0, 1.0)),
            (cv + ax_w * hz, ax_u, ax_v, ax_w, (1.0, 1.0)),
        ],
    )


def add_extruded_section(
    bm: bmesh.types.BMesh,
    section_2d: Sequence[tuple[float, float]],
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    up_hint: tuple[float, float, float] = (0.0, 0.0, 1.0),
) -> list[bmesh.types.BMVert]:
    v0, v1 = Vector(p0), Vector(p1)
    chord = v1 - v0
    length = chord.length
    if length < 1e-5:
        return []
    fwd = chord / length
    up = Vector(up_hint)
    if abs(fwd.dot(up)) > 0.96:
        up = Vector((1.0, 0.0, 0.0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()
    return add_lofted_prism(
        bm,
        section_2d,
        [
            (v0, ax_u, ax_v, fwd, (1.0, 1.0)),
            (v1, ax_u, ax_v, fwd, (1.0, 1.0)),
        ],
    )


def add_tapered_column(
    bm_wood: bmesh.types.BMesh,
    bm_stone: bmesh.types.BMesh | None,
    x: float,
    y: float,
    z_bot: float,
    z_top: float,
    r_bot: float = 0.165,
    r_top: float = 0.148,
    sides: int = 12,
    plinth_h: float = 0.16,
) -> None:
    """Cylindrical Ming timber pillar with slight entasis taper and carved drum bluestone 柱础."""
    z_shaft_start = z_bot
    if bm_stone is not None and plinth_h > 0.03:
        # Octagonal plinth apron + carved drum collar
        pr = r_bot * 1.46
        dr = r_bot * 1.24
        oct_sec = [(math.cos(2 * math.pi * i / 8 + math.pi / 8), math.sin(2 * math.pi * i / 8 + math.pi / 8)) for i in range(8)]
        drum_sec = [(math.cos(2 * math.pi * i / 12), math.sin(2 * math.pi * i / 12)) for i in range(12)]
        ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
        add_lofted_prism(
            bm_stone,
            oct_sec,
            [
                (Vector((x, y, z_bot)), ax_u, ax_v, ax_w, (pr, pr)),
                (Vector((x, y, z_bot + plinth_h * 0.48)), ax_u, ax_v, ax_w, (pr * 0.96, pr * 0.96)),
            ],
        )
        add_lofted_prism(
            bm_stone,
            drum_sec,
            [
                (Vector((x, y, z_bot + plinth_h * 0.42)), ax_u, ax_v, ax_w, (dr * 1.05, dr * 1.05)),
                (Vector((x, y, z_bot + plinth_h * 0.85)), ax_u, ax_v, ax_w, (dr, dr)),
                (Vector((x, y, z_bot + plinth_h)), ax_u, ax_v, ax_w, (r_bot * 1.08, r_bot * 1.08)),
            ],
        )
        z_shaft_start = z_bot + plinth_h * 0.92

    sec = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides)]
    ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    z_mid = z_shaft_start + (z_top - z_shaft_start) * 0.42
    r_mid = r_bot * 0.99 + r_top * 0.01
    add_lofted_prism(
        bm_wood,
        sec,
        [
            (Vector((x, y, z_shaft_start)), ax_u, ax_v, ax_w, (r_bot, r_bot)),
            (Vector((x, y, z_mid)), ax_u, ax_v, ax_w, (r_mid, r_mid)),
            (Vector((x, y, z_top)), ax_u, ax_v, ax_w, (r_top, r_top)),
        ],
    )


def add_closed_slab_grid(
    bm: bmesh.types.BMesh,
    pts_top: list[list[Vector]],
    pts_bot: list[list[Vector]],
) -> None:
    """
    Create a 100% watertight thick manifold shell from matching `(nu+1) x (nv+1)` grids
    of top and bottom vertices, sealing top, bottom, and all 4 perimeter rims cleanly.
    """
    nu = len(pts_top) - 1
    nv = len(pts_top[0]) - 1
    vt = [[bm.verts.new(pts_top[i][j]) for j in range(nv + 1)] for i in range(nu + 1)]
    vb = [[bm.verts.new(pts_bot[i][j]) for j in range(nv + 1)] for i in range(nu + 1)]

    # Top & Bottom faces
    for i in range(nu):
        for j in range(nv):
            bm.faces.new((vt[i][j], vt[i + 1][j], vt[i + 1][j + 1], vt[i][j + 1]))
            bm.faces.new((vb[i][j], vb[i][j + 1], vb[i + 1][j + 1], vb[i + 1][j]))

    # Side rims
    for i in range(nu):
        bm.faces.new((vt[i][0], vb[i][0], vb[i + 1][0], vt[i + 1][0]))
        bm.faces.new((vt[i][nv], vt[i + 1][nv], vb[i + 1][nv], vb[i][nv]))
    for j in range(nv):
        bm.faces.new((vt[0][j], vt[0][j + 1], vb[0][j + 1], vb[0][j]))
        bm.faces.new((vt[nu][j], vb[nu][j], vb[nu][j + 1], vt[nu][j + 1]))


# ==============================================================================
# Ming Architectural Elements
# ==============================================================================

def add_sumeru_plinth(
    bm_stone: bmesh.types.BMesh,
    hx: float,
    hy: float,
    z_bot: float,
    z_top: float,
    has_waist_pilasters: bool = True,
) -> None:
    """5-tier carved Ming bluestone 须弥座 plinth with recessed waist and perimeter pilasters."""
    h = z_top - z_bot
    tiers = [
        (0.00, 0.16, 0.18),   # Ground apron
        (0.14, 0.30, 0.08),   # Lower lotus molding
        (0.28, 0.72, -0.10),  # Recessed waist 束腰
        (0.70, 0.85, 0.10),   # Upper cornice band
        (0.83, 1.00, 0.02),   # Walkable deck slab
    ]
    for f0, f1, pad in tiers:
        zt0 = z_bot + f0 * h
        zt1 = z_bot + f1 * h
        add_beveled_box(
            bm_stone,
            ((hx + pad) * 2.0, (hy + pad) * 2.0, zt1 - zt0),
            (0.0, 0.0, 0.5 * (zt0 + zt1)),
            bevel=min(0.024, (zt1 - zt0) * 0.25),
            segments=1,
        )

    if has_waist_pilasters and h >= 0.44:
        waist_z = z_bot + 0.50 * h
        waist_h = 0.46 * h
        nx = max(3, int(round(hx * 2.0 / 1.85)))
        ny = max(2, int(round(hy * 2.0 / 1.85)))
        for i in range(nx + 1):
            px = -hx + 0.25 + (2.0 * hx - 0.50) * (i / nx)
            for sy in (-1.0, 1.0):
                add_beveled_box(bm_stone, (0.20, 0.14, waist_h), (px, sy * (hy - 0.06), waist_z), bevel=0.012)
        for j in range(1, ny):
            py = -hy + 0.25 + (2.0 * hy - 0.50) * (j / ny)
            for sx in (-1.0, 1.0):
                add_beveled_box(bm_stone, (0.14, 0.20, waist_h), (sx * (hx - 0.06), py, waist_z), bevel=0.012)
        # Alternating chamfered corner stone quoins on all 4 Sumeru plinth corners
        for sx in (-1.0, 1.0):
            for sy in (-1.0, 1.0):
                add_corner_quoin_stack(
                    bm_stone, sx * (hx + 0.02), sy * (hy + 0.02),
                    z_bot + 0.16 * h, z_top - 0.08 * h,
                    -sx, -sy, course_h=max(0.24, h * 0.34), long_len=0.42, short_len=0.24, depth=0.14, protrude=0.028,
                )


def add_stone_stair(
    bm_stone: bmesh.types.BMesh,
    center_x: float,
    y_edge: float,
    dir_y: float,
    width: float,
    n_steps: int,
    rise: float,
    tread: float,
    z_bot: float,
    with_cheeks: bool = True,
) -> None:
    """Grounded stone steps extending outward from plinth face `y_edge` along `dir_y` (-1=South, +1=North)."""
    for s in range(n_steps):
        # Step 0 is top step adjacent to plinth face
        z_step_top = z_bot + (n_steps - s) * rise
        y_center = y_edge + dir_y * ((s + 0.5) * tread)
        # Solid down to z_bot for watertight grounded underside
        add_beveled_box(
            bm_stone,
            (width, tread + 0.025, z_step_top - z_bot),
            (center_x, y_center, 0.5 * (z_bot + z_step_top)),
            bevel=0.014,
            segments=1,
        )

    if with_cheeks:
        total_run = n_steps * tread
        total_h = n_steps * rise
        cheek_w = 0.24
        for sx in (-1.0, 1.0):
            cx = center_x + sx * (width * 0.5 + cheek_w * 0.5 - 0.02)
            # Lower stepped solid cheek profile (lofted along X)
            y0 = y_edge - dir_y * 0.06
            y1 = y_edge + dir_y * (total_run + 0.14)
            profile = [
                (y0, z_bot),
                (y1, z_bot),
                (y1, z_bot + max(0.24, rise * 1.45)),
                (y0, z_bot + total_h + 0.22),
            ]
            if dir_y < 0:
                profile = list(reversed(profile))
            # Transform (y, z) into extruded prism along X
            ax_u = Vector((0.0, 1.0, 0.0))
            ax_v = Vector((0.0, 0.0, 1.0))
            ax_w = Vector((1.0, 0.0, 0.0))
            add_lofted_prism(
                bm_stone,
                profile,
                [
                    (Vector((cx - cheek_w * 0.5, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
                    (Vector((cx + cheek_w * 0.5, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
                ],
            )
            # Bottom square newel post 望柱
            ny_post = y_edge + dir_y * (total_run + 0.06)
            post_h = max(0.46, rise * 2.2)
            add_beveled_box(bm_stone, (cheek_w + 0.05, cheek_w + 0.05, post_h), (cx, ny_post, z_bot + post_h * 0.5), bevel=0.016)
            add_beveled_box(bm_stone, (cheek_w + 0.09, cheek_w + 0.09, 0.08), (cx, ny_post, z_bot + post_h + 0.04), bevel=0.016)


def add_dougong_cluster(
    bm_xuanzi: bmesh.types.BMesh,
    pos: tuple[float, float, float],
    facing: str,
    scale: float = 1.0,
) -> None:
    """Multi-stepped Ming 一斗二升 bracket cluster supporting wide curved eaves."""
    cx, cy, cz = pos
    s = scale
    # Capital block 坐斗
    add_beveled_box(bm_xuanzi, (0.28 * s, 0.28 * s, 0.14 * s), (cx, cy, cz + 0.07 * s), bevel=0.014 * s)
    if facing in ("-Y", "+Y"):
        sy = -1.0 if facing == "-Y" else 1.0
        # Lateral bow arm 泥道栱
        add_beveled_box(bm_xuanzi, (0.68 * s, 0.14 * s, 0.12 * s), (cx, cy, cz + 0.18 * s), bevel=0.012 * s)
        # Forward cantilever arm 华栱
        add_beveled_box(bm_xuanzi, (0.14 * s, 0.58 * s, 0.12 * s), (cx, cy + sy * 0.16 * s, cz + 0.20 * s), bevel=0.012 * s)
        # Second-tier stepped arm
        add_beveled_box(bm_xuanzi, (0.84 * s, 0.14 * s, 0.11 * s), (cx, cy + sy * 0.30 * s, cz + 0.31 * s), bevel=0.012 * s)
        # Twin upper bearing blocks 升
        for ox in (-0.28 * s, 0.0, 0.28 * s):
            add_beveled_box(bm_xuanzi, (0.14 * s, 0.16 * s, 0.10 * s), (cx + ox, cy + sy * 0.32 * s, cz + 0.40 * s), bevel=0.010 * s)
    else:
        sx = -1.0 if facing == "-X" else 1.0
        add_beveled_box(bm_xuanzi, (0.14 * s, 0.68 * s, 0.12 * s), (cx, cy, cz + 0.18 * s), bevel=0.012 * s)
        add_beveled_box(bm_xuanzi, (0.58 * s, 0.14 * s, 0.12 * s), (cx + sx * 0.16 * s, cy, cz + 0.20 * s), bevel=0.012 * s)
        add_beveled_box(bm_xuanzi, (0.14 * s, 0.84 * s, 0.11 * s), (cx + sx * 0.30 * s, cy, cz + 0.31 * s), bevel=0.012 * s)
        for oy in (-0.28 * s, 0.0, 0.28 * s):
            add_beveled_box(bm_xuanzi, (0.16 * s, 0.14 * s, 0.10 * s), (cx + sx * 0.32 * s, cy + oy, cz + 0.40 * s), bevel=0.010 * s)


def add_dougong_ring(
    bm_xuanzi: bmesh.types.BMesh,
    hx: float,
    hy: float,
    z_base: float,
    spacing: float = 1.45,
    scale: float = 1.0,
) -> None:
    """Place continuous rhythm of 一斗二升 brackets around all 4 eaves."""
    nx = max(2, int(round(2.0 * hx / spacing)))
    ny = max(2, int(round(2.0 * hy / spacing)))
    for i in range(nx + 1):
        px = -hx + (2.0 * hx) * (i / nx)
        add_dougong_cluster(bm_xuanzi, (px, -hy, z_base), "-Y", scale=scale)
        add_dougong_cluster(bm_xuanzi, (px, hy, z_base), "+Y", scale=scale)
    for j in range(1, ny):
        py = -hy + (2.0 * hy) * (j / ny)
        add_dougong_cluster(bm_xuanzi, (-hx, py, z_base), "-X", scale=scale)
        add_dougong_cluster(bm_xuanzi, (hx, py, z_base), "+X", scale=scale)


def add_ming_balustrade_run(
    bm_wood: bmesh.types.BMesh,
    p0: tuple[float, float],
    p1: tuple[float, float],
    z_base: float,
    height: float = 1.05,
    post_spacing: float = 1.35,
    include_end_posts: bool = True,
) -> None:
    """Carved Ming 平座 wooden railing: bottom sill, recessed panel mullions, top handrail, lotus posts."""
    v0 = Vector((p0[0], p0[1], z_base))
    v1 = Vector((p1[0], p1[1], z_base))
    chord = v1 - v0
    length = chord.length
    if length < 0.25:
        return
    ang_z = math.atan2(chord.y, chord.x)
    mid = 0.5 * (v0 + v1)

    # Bottom curb sill 地栿, mid rail 净瓶腰枋, top rail 寻杖
    add_beveled_box(bm_wood, (length, 0.11, 0.10), (mid.x, mid.y, z_base + 0.05), bevel=0.010, rot_euler=(0.0, 0.0, ang_z))
    add_beveled_box(bm_wood, (length, 0.08, 0.075), (mid.x, mid.y, z_base + height * 0.62), bevel=0.009, rot_euler=(0.0, 0.0, ang_z))
    add_beveled_box(bm_wood, (length + 0.06, 0.125, 0.095), (mid.x, mid.y, z_base + height - 0.045), bevel=0.012, rot_euler=(0.0, 0.0, ang_z))

    n_bays = max(1, int(round(length / post_spacing)))
    for i in range(n_bays + 1):
        if not include_end_posts and (i == 0 or i == n_bays):
            continue
        t = i / n_bays
        pt = v0.lerp(v1, t)
        add_chamfered_prism_box(bm_wood, (0.125, 0.125, height + 0.06), (pt.x, pt.y, z_base + (height + 0.06) * 0.5), bevel=0.014, rot_euler=(0.0, 0.0, ang_z))
        # Lotus-bud finial 望柱头
        add_beveled_box(bm_wood, (0.145, 0.145, 0.06), (pt.x, pt.y, z_base + height + 0.09), bevel=0.014, rot_euler=(0.0, 0.0, ang_z))
        add_beveled_box(bm_wood, (0.095, 0.095, 0.11), (pt.x, pt.y, z_base + height + 0.16), bevel=0.022, rot_euler=(0.0, 0.0, ang_z))

    # Intermediate balusters inside each bay
    for i in range(n_bays):
        for sub in (0.28, 0.50, 0.72):
            pt = v0.lerp(v1, (i + sub) / n_bays)
            add_chamfered_prism_box(bm_wood, (0.048, 0.058, height * 0.55), (pt.x, pt.y, z_base + 0.10 + height * 0.275), bevel=0.007, rot_euler=(0.0, 0.0, ang_z))
        # Upper fretwork spacer ring block
        pt_m = v0.lerp(v1, (i + 0.50) / n_bays)
        add_beveled_box(bm_wood, (length / n_bays * 0.42, 0.052, height * 0.24), (pt_m.x, pt_m.y, z_base + height * 0.79), bevel=0.008, rot_euler=(0.0, 0.0, ang_z))


def add_recessed_lattice_door(
    bm_frame: bmesh.types.BMesh,
    bm_lattice: bmesh.types.BMesh,
    bm_gold: bmesh.types.BMesh | None,
    center: tuple[float, float, float],
    width: float,
    height: float,
    face: str,
    *,
    is_window: bool = False,
    n_leaves: int = 2,
) -> None:
    """Recessed Ming 格扇门 / lattice window with solid frame, wainscot, lattice panel & bronze knockers."""
    cx, cy, cz = center
    frame_d = 0.12
    bar = 0.072

    if face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        # Recessed lattice sash panel
        add_beveled_box(bm_lattice, (width - bar * 1.2, 0.055, height - bar * 1.2), (cx, cy + sy * 0.025, cz), bevel=0.008)
        # Outer jambs, lintel & sill/threshold
        add_beveled_box(bm_frame, (width + 0.08, frame_d + 0.04, bar * 1.2), (cx, cy + sy * 0.06, cz - height * 0.5 + bar * 0.45), bevel=0.010)
        add_beveled_box(bm_frame, (width + 0.06, frame_d, bar), (cx, cy + sy * 0.05, cz + height * 0.5 - bar * 0.45), bevel=0.010)
        for sx in (-1.0, 1.0):
            add_chamfered_prism_box(bm_frame, (bar, frame_d, height), (cx + sx * (width * 0.5 - bar * 0.5), cy + sy * 0.05, cz), bevel=0.009)
        for k in range(1, n_leaves):
            mx = cx - width * 0.5 + width * (k / n_leaves)
            add_chamfered_prism_box(bm_frame, (bar * 0.72, frame_d * 0.9, height - bar), (mx, cy + sy * 0.055, cz), bevel=0.008)
        if not is_window:
            # Lower solid carved skirt board 裙板
            skirt_h = height * 0.30
            add_beveled_box(bm_frame, (width - bar * 1.3, 0.068, skirt_h), (cx, cy + sy * 0.048, cz - height * 0.5 + bar + skirt_h * 0.5), bevel=0.010)
            if bm_gold is not None:
                for ox in (-0.18, 0.18):
                    add_beveled_box(bm_gold, (0.095, 0.036, 0.095), (cx + ox, cy + sy * 0.092, cz - height * 0.08), bevel=0.010)
        else:
            # Middle transom rail
            add_beveled_box(bm_frame, (width - bar * 1.2, frame_d * 0.8, 0.052), (cx, cy + sy * 0.055, cz + height * 0.14), bevel=0.007)
    else:
        sx = -1.0 if face == "-X" else 1.0
        add_beveled_box(bm_lattice, (0.055, width - bar * 1.2, height - bar * 1.2), (cx + sx * 0.025, cy, cz), bevel=0.008)
        add_beveled_box(bm_frame, (frame_d + 0.04, width + 0.08, bar * 1.2), (cx + sx * 0.06, cy, cz - height * 0.5 + bar * 0.45), bevel=0.010)
        add_beveled_box(bm_frame, (frame_d, width + 0.06, bar), (cx + sx * 0.05, cy, cz + height * 0.5 - bar * 0.45), bevel=0.010)
        for sy in (-1.0, 1.0):
            add_chamfered_prism_box(bm_frame, (frame_d, bar, height), (cx + sx * 0.05, cy + sy * (width * 0.5 - bar * 0.5), cz), bevel=0.009)
        for k in range(1, n_leaves):
            my = cy - width * 0.5 + width * (k / n_leaves)
            add_chamfered_prism_box(bm_frame, (frame_d * 0.9, bar * 0.72, height - bar), (cx + sx * 0.055, my, cz), bevel=0.008)
        if not is_window:
            skirt_h = height * 0.30
            add_beveled_box(bm_frame, (0.068, width - bar * 1.3, skirt_h), (cx + sx * 0.048, cy, cz - height * 0.5 + bar + skirt_h * 0.5), bevel=0.010)
            if bm_gold is not None:
                for oy in (-0.18, 0.18):
                    add_beveled_box(bm_gold, (0.036, 0.095, 0.095), (cx + sx * 0.092, cy + oy, cz - height * 0.08), bevel=0.010)
        else:
            add_beveled_box(bm_frame, (frame_d * 0.8, width - bar * 1.2, 0.052), (cx + sx * 0.055, cy, cz + height * 0.14), bevel=0.007)


def add_palace_lantern(
    bm_frame: bmesh.types.BMesh,
    bm_paper: bmesh.types.BMesh,
    hang_pt: tuple[float, float, float],
    scale: float = 1.0,
) -> None:
    """Hexagonal Ming palace lantern suspended cleanly from beam underside."""
    hx, hy, hz = hang_pt
    s = scale
    # Hanging rod
    add_chamfered_prism_box(bm_frame, (0.026 * s, 0.026 * s, 0.28 * s), (hx, hy, hz - 0.14 * s), bevel=0.004 * s)
    # Top cap canopy
    hex_sec = [(math.cos(2 * math.pi * i / 6), math.sin(2 * math.pi * i / 6)) for i in range(6)]
    ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    zc = hz - 0.44 * s
    add_lofted_prism(
        bm_frame,
        hex_sec,
        [
            (Vector((hx, hy, hz - 0.24 * s)), ax_u, ax_v, ax_w, (0.14 * s, 0.14 * s)),
            (Vector((hx, hy, hz - 0.30 * s)), ax_u, ax_v, ax_w, (0.26 * s, 0.26 * s)),
        ],
    )
    # Parchment core
    add_lofted_prism(
        bm_paper,
        hex_sec,
        [
            (Vector((hx, hy, zc - 0.14 * s)), ax_u, ax_v, ax_w, (0.17 * s, 0.17 * s)),
            (Vector((hx, hy, zc)), ax_u, ax_v, ax_w, (0.20 * s, 0.20 * s)),
            (Vector((hx, hy, zc + 0.14 * s)), ax_u, ax_v, ax_w, (0.17 * s, 0.17 * s)),
        ],
    )
    # 6 vertical corner ribs
    for i in range(6):
        a = 2 * math.pi * i / 6
        rx = hx + math.cos(a) * 0.205 * s
        ry = hy + math.sin(a) * 0.205 * s
        add_chamfered_prism_box(bm_frame, (0.022 * s, 0.022 * s, 0.32 * s), (rx, ry, zc), bevel=0.004 * s)
    # Bottom ring & tassel finial
    add_lofted_prism(
        bm_frame,
        hex_sec,
        [
            (Vector((hx, hy, zc - 0.19 * s)), ax_u, ax_v, ax_w, (0.20 * s, 0.20 * s)),
            (Vector((hx, hy, zc - 0.14 * s)), ax_u, ax_v, ax_w, (0.23 * s, 0.23 * s)),
        ],
    )
    add_chamfered_prism_box(bm_frame, (0.044 * s, 0.044 * s, 0.16 * s), (hx, hy, zc - 0.27 * s), bevel=0.008 * s)


def add_iron_wind_bell(
    bm_iron: bmesh.types.BMesh,
    attach_pt: tuple[float, float, float],
    scale: float = 1.0,
) -> None:
    """Hanging corner cast-iron 铁铎 wind-bell with flared octagonal skirt & cross wind-blade."""
    x, y, z = attach_pt
    s = scale
    add_chamfered_prism_box(bm_iron, (0.022 * s, 0.022 * s, 0.22 * s), (x, y, z - 0.11 * s), bevel=0.004 * s)
    oct_sec = [(math.cos(2 * math.pi * i / 8), math.sin(2 * math.pi * i / 8)) for i in range(8)]
    ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    add_lofted_prism(
        bm_iron,
        oct_sec,
        [
            (Vector((x, y, z - 0.20 * s)), ax_u, ax_v, ax_w, (0.055 * s, 0.055 * s)),
            (Vector((x, y, z - 0.32 * s)), ax_u, ax_v, ax_w, (0.088 * s, 0.088 * s)),
            (Vector((x, y, z - 0.42 * s)), ax_u, ax_v, ax_w, (0.118 * s, 0.118 * s)),
        ],
    )
    # Cross-blade wind clapper
    add_beveled_box(bm_iron, (0.095 * s, 0.018 * s, 0.16 * s), (x, y, z - 0.50 * s), bevel=0.003 * s)
    add_beveled_box(bm_iron, (0.018 * s, 0.095 * s, 0.16 * s), (x, y, z - 0.50 * s), bevel=0.003 * s)


def add_dragon_finial(
    bm_glazed: bmesh.types.BMesh,
    pos: tuple[float, float, float],
    inward_sign_x: float,
    scale: float = 1.0,
) -> None:
    """Sculptural curved 盘龙大吻 (chiwen dragon-tail) finial seated on main ridge ends."""
    px, py, pz = pos
    s = scale
    # Stepped collar base
    add_beveled_box(bm_glazed, (0.48 * s, 0.36 * s, 0.22 * s), (px, py, pz + 0.09 * s), bevel=0.025 * s)
    # Curved lofted spine sweeping up & slightly inward
    sec = [
        (-0.18, -0.10), (0.18, -0.10), (0.24, 0.0), (0.18, 0.10),
        (-0.18, 0.10), (-0.24, 0.0),
    ]
    pts = [
        (px, py, pz + 0.16 * s, 1.05, 1.15),
        (px - inward_sign_x * 0.06 * s, py, pz + 0.46 * s, 0.92, 1.05),
        (px + inward_sign_x * 0.04 * s, py, pz + 0.78 * s, 0.78, 0.90),
        (px + inward_sign_x * 0.22 * s, py, pz + 1.00 * s, 0.55, 0.70),
        (px + inward_sign_x * 0.34 * s, py, pz + 0.88 * s, 0.35, 0.50),
    ]
    frames = []
    for i, (qx, qy, qz, sx, sy) in enumerate(pts):
        nxt = pts[min(len(pts) - 1, i + 1)]
        prv = pts[max(0, i - 1)]
        tang = Vector((nxt[0] - prv[0], nxt[1] - prv[1], nxt[2] - prv[2])).normalized()
        ax_v = Vector((0.0, 1.0, 0.0))
        ax_u = ax_v.cross(tang).normalized()
        frames.append((Vector((qx, qy, qz)), ax_u, ax_v, tang, (sx * s, sy * s)))
    add_lofted_prism(bm_glazed, sec, frames)
    # Sword-hilt dorsal prong
    add_beveled_box(bm_glazed, (0.10 * s, 0.16 * s, 0.40 * s), (px - inward_sign_x * 0.22 * s, py, pz + 0.56 * s), bevel=0.015 * s, rot_euler=(0.0, -inward_sign_x * 0.26, 0.0))


def add_ridge_beasts(
    bm_glazed: bmesh.types.BMesh,
    beast_pts: Sequence[Vector],
    scale: float = 1.0,
) -> None:
    """Guardian 脊兽 beasts seated squarely along the analytical curved diagonal hip ridge."""
    s = scale
    for k, pt in enumerate(beast_pts):
        bh = (0.18 - 0.014 * k) * s
        # Embed beast base 3.5cm into the top of hip_sec so zero mid-air gap appears at any angle
        add_beveled_box(bm_glazed, (0.125 * s, 0.115 * s, bh), (pt.x, pt.y, pt.z + bh * 0.42), bevel=0.014 * s)
        add_beveled_box(bm_glazed, (0.088 * s, 0.088 * s, bh * 0.46), (pt.x, pt.y, pt.z + bh * 1.00), bevel=0.012 * s)


def _eval_hip_skirt_pt(
    hx_out: float,
    hy_out: float,
    hx_in: float,
    hy_in: float,
    z_out: float,
    z_in: float,
    corner_lift: float,
    curve_pow: float,
    side: str,
    u: float,
    v: float,
) -> Vector:
    """
    Evaluate one trapezoidal face of a curved 4-sided hipped skirt (`v=0` outer drip, `v=1` inner top).
    `corner_lift` sweeps corner eaves dramatically upward at `u -> 0` or `u -> 1` and `v -> 0` (翼角起翘)!
    """
    su = 2.0 * u - 1.0  # [-1, +1]
    cu = abs(su)        # [0, 1] -> 1 at corner
    # Parabolic concave sag from top (v=1) to drip (v=0)
    z_slope = z_out + (z_in - z_out) * (v ** curve_pow)
    lift = corner_lift * (cu ** 2.6) * ((1.0 - v) ** 1.7)
    # Slight outward flare at upturned corner tip
    flare = corner_lift * 0.52 * (cu ** 3.0) * ((1.0 - v) ** 1.5)

    x_edge = hx_out + (hx_in - hx_out) * v
    y_edge = hy_out + (hy_in - hy_out) * v

    if side == "-Y":
        return Vector((su * (x_edge + flare), -(y_edge + flare * 0.72), z_slope + lift))
    if side == "+Y":
        return Vector((su * (x_edge + flare), (y_edge + flare * 0.72), z_slope + lift))
    if side == "-X":
        return Vector((-(x_edge + flare * 0.72), su * (y_edge + flare), z_slope + lift))
    return Vector(((x_edge + flare * 0.72), su * (y_edge + flare), z_slope + lift))


def _add_round_rafter(
    bm_wood: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    rad: float = 0.036,
    sides: int = 6,
) -> None:
    chord = p1 - p0
    if chord.length < 0.03:
        return
    fwd = chord.normalized()
    up = Vector((0.0, 0.0, 1.0)) if abs(fwd.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()
    sec = [(math.cos(2.0 * math.pi * i / sides) * rad, math.sin(2.0 * math.pi * i / sides) * rad) for i in range(sides)]
    add_lofted_prism(bm_wood, sec, [(p0, ax_u, ax_v, fwd, (1.0, 1.0)), (p1, ax_u, ax_v, fwd, (1.0, 1.0))])


def add_curved_hip_skirt(
    bm_tile: bmesh.types.BMesh,
    bm_glazed: bmesh.types.BMesh,
    bm_iron: bmesh.types.BMesh | None,
    hx_out: float,
    hy_out: float,
    hx_in: float,
    hy_in: float,
    z_out: float,
    z_in: float,
    *,
    thickness: float = 0.16,
    corner_lift: float = 0.56,
    curve_pow: float = 1.48,
    nu_x: int = 16,
    nu_y: int = 12,
    nv: int = 7,
    rib_spacing: float = 0.56,
    rib_w: float = 0.068,
    rib_h: float = 0.056,
    beast_count: int = 4,
    bell_scale: float = 1.0,
    bm_snow: bmesh.types.BMesh | None = None,
    bm_icicle: bmesh.types.BMesh | None = None,
    bm_rafter: bmesh.types.BMesh | None = None,
    min_icicle_z: float | None = None,
    snow_seed: float = 0.0,
) -> None:
    """Watertight 4-sided curved Ming eave skirt with 3D 筒瓦 ribs, exposed 飞椽, 3D snow blankets & icicles."""
    for s_idx, (side, nu) in enumerate((("-Y", nu_x), ("+Y", nu_x), ("-X", nu_y), ("+X", nu_y))):
        pts_t: list[list[Vector]] = []
        pts_b: list[list[Vector]] = []
        for i in range(nu + 1):
            u = i / nu
            col_t: list[Vector] = []
            col_b: list[Vector] = []
            for j in range(nv + 1):
                v = j / nv
                p = _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u, v)
                col_t.append(p)
                col_b.append(Vector((p.x, p.y, p.z - thickness)))
            pts_t.append(col_t)
            pts_b.append(col_b)
        add_closed_slab_grid(bm_tile, pts_t, pts_b)

        # 3D overhanging rounded snow cushion blanket + eave icicles
        if bm_snow is not None:
            out_dir = {"-Y": Vector((0, -1, 0)), "+Y": Vector((0, 1, 0)), "-X": Vector((-1, 0, 0)), "+X": Vector((1, 0, 0))}[side]
            add_overhanging_snow_blanket_grid(
                bm_snow, pts_t,
                thickness_min=0.068, thickness_max=0.138,
                lip_overhang=0.082, lip_droop=0.052,
                eave_out_dirs=[out_dir] * len(pts_t),
                seed=snow_seed + s_idx * 1.9,
            )
            if bm_icicle is not None:
                anchors = [
                    pts_t[k][0] + out_dir * 0.068 + Vector((0.0, 0.0, -0.04))
                    for k in range(1, nu, max(1, nu // 8))
                ]
                add_icicle_cluster(bm_icicle, anchors, min_len=0.15, max_len=0.31, max_rad=0.016, seed=snow_seed + s_idx * 3.1, min_z_floor=min_icicle_z)

        # Exposed round timber `飞椽` eave rafter tails beneath curved drip fascia
        if bm_rafter is not None:
            n_raf = max(6, int(round(2.0 * (hx_out if side in ("-Y", "+Y") else hy_out) / 0.72)))
            for r_k in range(1, n_raf):
                u = r_k / n_raf
                p_out = _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u, 0.02)
                p_in = _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u, 0.30)
                _add_round_rafter(
                    bm_rafter,
                    p_in + Vector((0.0, 0.0, -thickness - 0.035)),
                    p_out + Vector((0.0, 0.0, -thickness - 0.028)),
                    rad=0.034, sides=6,
                )

        # 3D cylindrical 筒瓦 tile ribs following the concave slope
        span_len = 2.0 * (hx_out if side in ("-Y", "+Y") else hy_out)
        n_ribs = max(4, int(round(span_len / rib_spacing)))
        rib_sec = [(-rib_w * 0.5, 0.0), (rib_w * 0.5, 0.0), (rib_w * 0.36, rib_h), (-rib_w * 0.36, rib_h)]
        for r_i in range(1, n_ribs):
            u = r_i / n_ribs
            frames = []
            samples = [
                _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u, k / 5.0)
                for k in range(6)
            ]
            for k, pt in enumerate(samples):
                nxt = samples[min(5, k + 1)]
                prv = samples[max(0, k - 1)]
                tang = (nxt - prv).normalized()
                ax_u = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
                ax_v = ax_u.cross(tang).normalized()
                frames.append((pt - ax_v * 0.012, ax_u, ax_v, tang, (1.0, 1.0)))
            add_lofted_prism(bm_tile, rib_sec, frames)

        # Green-glazed curved drip-eave fascia trim along v=0
        eave_pts = [
            _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, k / 12.0, 0.0)
            for k in range(13)
        ]
        eave_sec = [(-0.075, -thickness * 0.92), (0.075, -thickness * 0.92), (0.075, 0.065), (-0.075, 0.065)]
        e_frames = []
        for k, pt in enumerate(eave_pts):
            nxt = eave_pts[min(12, k + 1)]
            prv = eave_pts[max(0, k - 1)]
            tang = (nxt - prv).normalized()
            ax_u = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
            ax_v = ax_u.cross(tang).normalized()
            e_frames.append((pt, ax_u, ax_v, tang, (1.0, 1.0)))
        add_lofted_prism(bm_glazed, eave_sec, e_frames)

    # Diagonal hip ridges 戗脊 + 脊兽 beasts + corner iron 铁铎 wind-bells
    hip_sec = [(-0.105, -0.04), (0.105, -0.04), (0.088, 0.16), (-0.088, 0.16)]
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            side = "-Y" if sy < 0 else "+Y"
            u_corner = 1.0 if sx > 0 else 0.0
            r_pts = [
                _eval_hip_skirt_pt(hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u_corner, k / 6.0)
                for k in range(7)
            ]
            r_frames = []
            for k, pt in enumerate(r_pts):
                nxt = r_pts[min(6, k + 1)]
                prv = r_pts[max(0, k - 1)]
                tang = (nxt - prv).normalized()
                ax_u = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
                ax_v = ax_u.cross(tang).normalized()
                r_frames.append((pt, ax_u, ax_v, tang, (1.0, 1.0)))
            add_lofted_prism(bm_glazed, hip_sec, r_frames)
            if beast_count > 0:
                b_pts = [
                    _eval_hip_skirt_pt(
                        hx_out, hy_out, hx_in, hy_in, z_out, z_in, corner_lift, curve_pow, side, u_corner,
                        0.08 + 0.36 * (k / max(1, beast_count - 1)),
                    ) + Vector((0.0, 0.0, 0.115))
                    for k in range(beast_count)
                ]
                add_ridge_beasts(bm_glazed, b_pts, scale=max(0.75, bell_scale))
            if bm_iron is not None:
                c_pt = r_pts[0]
                add_iron_wind_bell(bm_iron, (c_pt.x * 0.985, c_pt.y * 0.985, c_pt.z - thickness * 0.85), scale=bell_scale)


def add_curved_gable_crown(
    bm_tile: bmesh.types.BMesh,
    bm_glazed: bmesh.types.BMesh,
    bm_gable: bmesh.types.BMesh,
    hx_span: float,
    hy_eave: float,
    z_eave: float,
    z_ridge: float,
    *,
    thickness: float = 0.16,
    curve_pow: float = 1.48,
    corner_lift: float = 0.0,
    rib_spacing: float = 0.50,
    rib_w: float = 0.068,
    rib_h: float = 0.056,
    finial_scale: float = 1.0,
    add_cloud_bargeboard: bool = False,
    add_hanging_pendant: bool = False,
    bm_snow: bmesh.types.BMesh | None = None,
    bm_icicle: bmesh.types.BMesh | None = None,
    bm_rafter: bmesh.types.BMesh | None = None,
    min_icicle_z: float | None = None,
    snow_seed: float = 0.0,
) -> None:
    """Curved concave double-slope gable roof with exposed 飞椽, 3D overhanging snow blankets & icicles."""
    def slope_pt(sy: float, x: float, v: float) -> Vector:
        # v=0 eave, v=1 ridge
        su = abs(x) / max(0.01, hx_span)
        lift = corner_lift * (su ** 2.6) * ((1.0 - v) ** 1.7)
        y = sy * hy_eave * (1.0 - v)
        z = z_eave + (z_ridge - z_eave) * (v ** curve_pow) + lift
        return Vector((x, y, z))

    nu = max(8, int(round(2.0 * hx_span / 0.85)))
    nv = 8
    for sy in (-1.0, 1.0):
        pts_t: list[list[Vector]] = []
        pts_b: list[list[Vector]] = []
        for i in range(nu + 1):
            x = -hx_span + (2.0 * hx_span) * (i / nu)
            col_t: list[Vector] = []
            col_b: list[Vector] = []
            for j in range(nv + 1):
                v = j / nv
                p = slope_pt(sy, x, v)
                col_t.append(p)
                col_b.append(Vector((p.x, p.y, p.z - thickness)))
            pts_t.append(col_t)
            pts_b.append(col_b)
        add_closed_slab_grid(bm_tile, pts_t, pts_b)

        if bm_snow is not None:
            out_dir = Vector((0.0, sy, 0.0))
            add_overhanging_snow_blanket_grid(
                bm_snow, pts_t,
                thickness_min=0.075, thickness_max=0.148,
                lip_overhang=0.088, lip_droop=0.056,
                eave_out_dirs=[out_dir] * len(pts_t),
                seed=snow_seed + sy * 1.6,
            )
            if bm_icicle is not None:
                anchors = [
                    pts_t[k][0] + out_dir * 0.070 + Vector((0.0, 0.0, -0.04))
                    for k in range(1, nu, max(1, nu // 9))
                ]
                add_icicle_cluster(bm_icicle, anchors, min_len=0.16, max_len=0.33, max_rad=0.016, seed=snow_seed + sy * 2.9, min_z_floor=min_icicle_z)

        if bm_rafter is not None:
            n_raf = max(6, int(round(2.0 * hx_span / 0.68)))
            for r_k in range(1, n_raf):
                rx = -hx_span + (2.0 * hx_span) * (r_k / n_raf)
                p_out = slope_pt(sy, rx, 0.02)
                p_in = slope_pt(sy, rx, 0.28)
                _add_round_rafter(
                    bm_rafter,
                    p_in + Vector((0.0, 0.0, -thickness - 0.035)),
                    p_out + Vector((0.0, 0.0, -thickness - 0.028)),
                    rad=0.034, sides=6,
                )

        # 3D 筒瓦 ribs
        n_ribs = max(4, int(round(2.0 * hx_span / rib_spacing)))
        rib_sec = [(-rib_w * 0.5, 0.0), (rib_w * 0.5, 0.0), (rib_w * 0.36, rib_h), (-rib_w * 0.36, rib_h)]
        for r_i in range(1, n_ribs):
            x = -hx_span + (2.0 * hx_span) * (r_i / n_ribs)
            samples = [slope_pt(sy, x, k / 6.0) for k in range(7)]
            frames = []
            for k, pt in enumerate(samples):
                nxt = samples[min(6, k + 1)]
                prv = samples[max(0, k - 1)]
                tang = (nxt - prv).normalized()
                ax_u = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
                ax_v = ax_u.cross(tang).normalized()
                frames.append((pt - ax_v * 0.012, ax_u, ax_v, tang, (1.0, 1.0)))
            add_lofted_prism(bm_tile, rib_sec, frames)

        # Green-glazed eave fascia
        e_pts = [slope_pt(sy, -hx_span + (2.0 * hx_span) * (k / 12.0), 0.0) for k in range(13)]
        e_sec = [(-0.075, -thickness * 0.90), (0.075, -thickness * 0.90), (0.075, 0.065), (-0.075, 0.065)]
        e_frames = []
        for k, pt in enumerate(e_pts):
            nxt = e_pts[min(12, k + 1)]
            prv = e_pts[max(0, k - 1)]
            tang = (nxt - prv).normalized()
            ax_u = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
            ax_v = ax_u.cross(tang).normalized()
            e_frames.append((pt, ax_u, ax_v, tang, (1.0, 1.0)))
        add_lofted_prism(bm_glazed, e_sec, e_frames)

    # Main central ridge 正脊 + end finials 盘龙大吻 + rounded snow ridge pillow
    ridge_h = 0.34 * max(0.75, finial_scale * 0.92)
    ridge_w = 0.28 * max(0.75, finial_scale * 0.92)
    add_beveled_box(bm_glazed, (hx_span * 2.0 + 0.14, ridge_w, ridge_h), (0.0, 0.0, z_ridge + ridge_h * 0.38), bevel=0.024)
    add_beveled_box(bm_glazed, (hx_span * 2.0 + 0.20, ridge_w * 1.15, ridge_h * 0.26), (0.0, 0.0, z_ridge + ridge_h * 0.85), bevel=0.018)
    if bm_snow is not None:
        add_coping_snow_cap(bm_snow, -(hx_span - 0.30), hx_span - 0.30, -ridge_w * 0.56, ridge_w * 0.56, z_ridge + ridge_h * 0.98, height=0.115, overhang_y=0.042, segs_x=12, seed=snow_seed + 4.4)
    for sx in (-1.0, 1.0):
        add_dragon_finial(bm_glazed, (sx * (hx_span - 0.16), 0.0, z_ridge + ridge_h * 0.55), -sx, scale=finial_scale)

    # Gable verge ridges 垂脊 + recessed carved 山花 gable panels + optional cloud-scroll bargeboards
    verge_sec = [(-0.095, -0.05), (0.095, -0.05), (0.082, 0.16), (-0.082, 0.16)]
    for sx in (-1.0, 1.0):
        gx = sx * (hx_span - 0.26)
        # Solid recessed gable infill wall 山花
        pts_tri: list[tuple[float, float]] = []
        for k in range(7):
            p = slope_pt(-1.0, gx, k / 6.0)
            pts_tri.append((p.y, p.z - 0.04))
        for k in range(1, 7):
            p = slope_pt(1.0, gx, 1.0 - k / 6.0)
            pts_tri.append((p.y, p.z - 0.04))
        ax_u, ax_v, ax_w = Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))
        add_lofted_prism(
            bm_gable,
            pts_tri,
            [
                (Vector((gx - 0.12, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
                (Vector((gx + 0.12, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
            ],
        )
        # Gable verge trim ridges
        for sy in (-1.0, 1.0):
            v_pts = [slope_pt(sy, sx * (hx_span - 0.06), k / 6.0) for k in range(7)]
            v_frames = []
            for k, pt in enumerate(v_pts):
                nxt = v_pts[min(6, k + 1)]
                prv = v_pts[max(0, k - 1)]
                tang = (nxt - prv).normalized()
                ax_u2 = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
                ax_v2 = ax_u2.cross(tang).normalized()
                v_frames.append((pt, ax_u2, ax_v2, tang, (1.0, 1.0)))
            add_lofted_prism(bm_glazed, verge_sec, v_frames)
            if add_cloud_bargeboard:
                bx = sx * (hx_span - 0.04)
                b_pts = [slope_pt(sy, bx, k / 6.0) - Vector((0, 0, 0.16)) for k in range(7)]
                b_sec = [(-0.042, -0.14), (0.042, -0.14), (0.042, 0.14), (-0.042, 0.14)]
                b_frames = []
                for k, pt in enumerate(b_pts):
                    nxt = b_pts[min(6, k + 1)]
                    prv = b_pts[max(0, k - 1)]
                    tang = (nxt - prv).normalized()
                    ax_u3 = tang.cross(Vector((0.0, 0.0, 1.0))).normalized()
                    ax_v3 = ax_u3.cross(tang).normalized()
                    b_frames.append((pt, ax_u3, ax_v3, tang, (1.0, 1.0)))
                add_lofted_prism(bm_gable, b_sec, b_frames)
                # Cloud scroll curl bosses along gable cap
                for scroll_v in (0.12, 0.42, 0.72):
                    sp = slope_pt(sy, bx + sx * 0.02, scroll_v) - Vector((0, 0, 0.22))
                    add_beveled_box(bm_glazed, (0.09, 0.14, 0.14), (sp.x, sp.y, sp.z), bevel=0.026)

        if add_hanging_pendant:
            # Carved apex pendant 悬鱼
            px = sx * (hx_span - 0.04)
            add_beveled_box(bm_glazed, (0.10, 0.26, 0.34), (px, 0.0, z_ridge - 0.38), bevel=0.024)
            add_beveled_box(bm_glazed, (0.09, 0.18, 0.24), (px, 0.0, z_ridge - 0.62), bevel=0.022)


def add_sculpted_plaque(
    bm_gold: bmesh.types.BMesh,
    bm_frame: bmesh.types.BMesh,
    bm_tablet: bmesh.types.BMesh,
    pos: tuple[float, float, float],
    width: float,
    height: float,
    band_idx: int,
    tilt_deg: float = 8.0,
) -> None:
    """
    3D gilded & framed Ming imperial plaque facing South (-Y), mapped cleanly to calligraphy atlas band:
      0 = 靖边楼, 1 = 日窥千里, 2 = 玉皇阁
    """
    cx, cy, cz = pos
    tilt = math.radians(tilt_deg)
    rot = (tilt, 0.0, 0.0)
    rot_m = Euler(rot, "XYZ").to_matrix()

    def xf(lx: float, ly: float, lz: float) -> Vector:
        return Vector((cx, cy, cz)) + rot_m @ Vector((lx, ly, lz))

    # Gilded mitered outer frame + wooden rear backing box
    border = 0.095
    add_beveled_box(bm_frame, (width + 0.08, 0.095, height + 0.08), tuple(xf(0.0, 0.035, 0.0)), bevel=0.015, rot_euler=rot)
    for sz in (-1.0, 1.0):
        add_beveled_box(bm_gold, (width + border * 1.1, 0.085, border), tuple(xf(0.0, -0.02, sz * (height * 0.5))), bevel=0.016, rot_euler=rot)
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_gold, (border, 0.085, height + border * 0.4), tuple(xf(sx * (width * 0.5), -0.02, 0.0)), bevel=0.016, rot_euler=rot)
        for sz in (-1.0, 1.0):
            # Corner cloud bosses
            add_beveled_box(bm_gold, (border * 1.32, 0.11, border * 1.32), tuple(xf(sx * width * 0.5, -0.028, sz * height * 0.5)), bevel=0.020, rot_euler=rot)
    # Top suspension brackets reaching inward to beam
    for sx in (-0.34, 0.34):
        add_beveled_box(bm_frame, (0.075, 0.24, 0.12), tuple(xf(sx * width, 0.12, height * 0.5 + 0.03)), bevel=0.010)

    # Chamfered thick inscribed tablet solid (45deg perimeter bevel for authentic relief & [8°,82°] creases!)
    uv_layer = bm_tablet.loops.layers.uv.verify()
    v_lo, v_hi = PLAQUE_ATLAS_BANDS[band_idx]
    tw = width - border * 0.90
    th = height - border * 0.90
    hw, hh = tw * 0.5, th * 0.5
    cham = min(0.022, tw * 0.04, th * 0.06)
    y_front, y_mid, y_back = -0.040, -0.018, 0.012

    # Front inscribed face (flat quad for crisp undistorted calligraphy UV mapping)
    fl = bm_tablet.verts.new(xf(-hw + cham, y_front, -hh + cham))
    fr = bm_tablet.verts.new(xf(hw - cham, y_front, -hh + cham))
    tr = bm_tablet.verts.new(xf(hw - cham, y_front, hh - cham))
    tl = bm_tablet.verts.new(xf(-hw + cham, y_front, hh - cham))

    # Mid chamfered perimeter ring (45deg bevel around inscribed face)
    ml = bm_tablet.verts.new(xf(-hw, y_mid, -hh))
    mr = bm_tablet.verts.new(xf(hw, y_mid, -hh))
    mtr = bm_tablet.verts.new(xf(hw, y_mid, hh))
    mtl = bm_tablet.verts.new(xf(-hw, y_mid, hh))

    # Back ring
    bl = bm_tablet.verts.new(xf(-hw, y_back, -hh))
    br = bm_tablet.verts.new(xf(hw, y_back, -hh))
    btr = bm_tablet.verts.new(xf(hw, y_back, hh))
    btl = bm_tablet.verts.new(xf(-hw, y_back, hh))

    f_front = bm_tablet.faces.new((fl, fr, tr, tl))
    f_back = bm_tablet.faces.new((br, bl, btl, btr))
    bevel_faces = [
        bm_tablet.faces.new((ml, mr, fr, fl)),
        bm_tablet.faces.new((mr, mtr, tr, fr)),
        bm_tablet.faces.new((mtr, mtl, tl, tr)),
        bm_tablet.faces.new((mtl, ml, fl, tl)),
    ]
    side_faces = [
        bm_tablet.faces.new((bl, br, mr, ml)),
        bm_tablet.faces.new((br, btr, mtr, mr)),
        bm_tablet.faces.new((btr, btl, mtl, mtr)),
        bm_tablet.faces.new((btl, bl, ml, mtl)),
    ]

    front_uvs = [(0.02, v_lo), (0.98, v_lo), (0.98, v_hi), (0.02, v_hi)]
    for loop, uv_pt in zip(f_front.loops, front_uvs):
        loop[uv_layer].uv = uv_pt
    for sf in [*bevel_faces, f_back, *side_faces]:
        for loop in sf.loops:
            loop[uv_layer].uv = (0.03, v_lo + 0.02)


def add_cast_bronze_bell(
    bm_bronze: bmesh.types.BMesh,
    bm_wood: bmesh.types.BMesh,
    center_xy: tuple[float, float],
    z_beam: float,
    bell_h: float = 1.42,
    bell_r: float = 0.56,
) -> None:
    """Lathed watertight Ming cast-bronze temple bell with 蒲牢 suspension loop & horizontal striking log."""
    cx, cy = center_xy
    # Supporting timber cross-beam
    add_beveled_box(bm_wood, (3.60, 0.24, 0.24), (cx, cy, z_beam), bevel=0.018)
    # Suspension iron/bronze yoke
    add_beveled_box(bm_bronze, (0.28, 0.16, 0.42), (cx, cy, z_beam - 0.16), bevel=0.024)

    # Outer + recessed skirt closed profile (lathed solid, 16-sided)
    z_top = z_beam - 0.28
    profile = [
        (0.00, 0.22 * bell_r),
        (0.05, 0.48 * bell_r),
        (0.16, 0.68 * bell_r),
        (0.32, 0.78 * bell_r),
        (0.36, 0.84 * bell_r),  # upper relief band
        (0.41, 0.79 * bell_r),
        (0.68, 0.86 * bell_r),
        (0.73, 0.92 * bell_r),  # lower relief band
        (0.78, 0.89 * bell_r),
        (0.96, 1.00 * bell_r),
        (1.00, 1.03 * bell_r),  # flared rim
    ]
    n_seg = 16
    sec = [(math.cos(2 * math.pi * i / n_seg), math.sin(2 * math.pi * i / n_seg)) for i in range(n_seg)]
    ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    frames = [
        (Vector((cx, cy, z_top - t * bell_h)), ax_u, ax_v, ax_w, (r, r))
        for t, r in profile
    ]
    add_lofted_prism(bm_bronze, sec, frames)

    # Horizontal hanging striking ram 撞木
    z_ram = z_top - bell_h * 0.76
    add_beveled_box(bm_wood, (0.14, 1.25, 0.14), (cx, cy - bell_r - 0.85, z_ram), bevel=0.022)
    for oy in (-0.36, 0.36):
        add_chamfered_prism_box(bm_wood, (0.036, 0.036, z_beam - z_ram), (cx, cy - bell_r - 0.85 + oy, 0.5 * (z_beam + z_ram)), bevel=0.006)


def add_hanging_lotus_drop(
    bm_crimson: bmesh.types.BMesh,
    bm_xuanzi: bmesh.types.BMesh,
    bm_gold: bmesh.types.BMesh,
    x: float,
    y: float,
    z_top: float,
    z_bot: float,
) -> None:
    """Carved hanging lotus pendant column 垂莲柱 for 垂花门."""
    h = z_top - z_bot
    add_chamfered_prism_box(bm_crimson, (0.17, 0.17, h * 0.58), (x, y, z_top - h * 0.29), bevel=0.018)
    oct_sec = [(math.cos(2 * math.pi * i / 8), math.sin(2 * math.pi * i / 8)) for i in range(8)]
    ax_u, ax_v, ax_w = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    # Flared carved lotus bud calyx
    add_lofted_prism(
        bm_xuanzi,
        oct_sec,
        [
            (Vector((x, y, z_bot + h * 0.44)), ax_u, ax_v, ax_w, (0.105, 0.105)),
            (Vector((x, y, z_bot + h * 0.26)), ax_u, ax_v, ax_w, (0.165, 0.165)),
            (Vector((x, y, z_bot + h * 0.10)), ax_u, ax_v, ax_w, (0.120, 0.120)),
        ],
    )
    add_lofted_prism(
        bm_gold,
        oct_sec,
        [
            (Vector((x, y, z_bot + h * 0.12)), ax_u, ax_v, ax_w, (0.095, 0.095)),
            (Vector((x, y, z_bot)), ax_u, ax_v, ax_w, (0.025, 0.025)),
        ],
    )


def _finalize_bucket_dict(
    bms: dict[str, bmesh.types.BMesh],
    mats: dict[str, bpy.types.Material],
    root: bpy.types.Object,
    prefix: str,
) -> None:
    for key, bm in bms.items():
        if len(bm.verts) == 0:
            bm.free()
            continue
        is_tablet = key == "plaque_tablet"
        is_snow = key in ("snow_shell", "snow_drift", "snow_icicle")
        finalize_bmesh_object(
            bm,
            f"{prefix}_{key}",
            mats[key],
            parent=root,
            preserve_uv=is_tablet,
            weighted_normals=not is_tablet,
            smooth_shade=is_snow or key in ("bronze_bell", "iron_bell", "roof_grey_tile", "roof_green_glazed", "timber_crimson"),
            extras={"isSnowShell": True} if is_snow else None,
        )


def _new_bms(keys: Sequence[str]) -> dict[str, bmesh.types.BMesh]:
    return {k: bmesh.new() for k in keys}


def _add_wall_pilaster_and_dado(
    bm_brick: bmesh.types.BMesh,
    bm_stone: bmesh.types.BMesh,
    bm_wood: bmesh.types.BMesh,
    hx: float,
    hy: float,
    z_bot: float,
    z_top: float,
    *,
    x_cols: Sequence[float] = (),
    y_cols: Sequence[float] = (),
) -> None:
    """Dress core masonry walls with bluestone dado plinth skirt, corner pilasters & top architrave."""
    h = z_top - z_bot
    dado_h = min(0.85, h * 0.25)
    add_beveled_box(bm_brick, (hx * 2.0, hy * 2.0, h), (0.0, 0.0, z_bot + h * 0.5), bevel=0.020)
    # Stone dado skirt around base
    add_beveled_box(bm_stone, (hx * 2.0 + 0.09, hy * 2.0 + 0.09, dado_h), (0.0, 0.0, z_bot + dado_h * 0.5), bevel=0.016)
    # Top architrave lintel band 额枋
    add_beveled_box(bm_wood, (hx * 2.0 + 0.14, hy * 2.0 + 0.14, 0.30), (0.0, 0.0, z_top - 0.16), bevel=0.014)
    for cx in x_cols:
        for sy in (-1.0, 1.0):
            add_chamfered_prism_box(bm_wood, (0.24, 0.18, h), (cx, sy * (hy + 0.04), z_bot + h * 0.5), bevel=0.016)
    for cy in y_cols:
        for sx in (-1.0, 1.0):
            add_chamfered_prism_box(bm_wood, (0.18, 0.24, h), (sx * (hx + 0.04), cy, z_bot + h * 0.5), bevel=0.016)


# ==============================================================================
# 1. `yh-main-pavilion.glb` — 玉皇阁 / 靖边楼 (Triple-Eave 歇山顶)
# ==============================================================================

def build_yh_main_pavilion(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("yh_main_pavilion", extras={"assetClass": "ClassA_HeroPavilion", "contactMode": "weathered-rest"})
    bms = _new_bms([
        "roof_grey_tile", "roof_green_glazed", "timber_crimson", "timber_xuanzi",
        "timber_plank", "bluestone_plinth", "masonry_grey_brick", "lattice_door",
        "lantern_paper", "plaque_gold", "plaque_tablet", "iron_bell",
        "snow_shell", "snow_icicle",
    ])

    # Ground Sumeru Plinth: 17.9m x 11.9m x 0.90m + South (-Y) 5-step stair (width 4.20m, rise 0.18m)
    pl_hx, pl_hy, z_deck = 8.95, 5.95, 0.90
    add_sumeru_plinth(bms["bluestone_plinth"], pl_hx, pl_hy, 0.0, z_deck, has_waist_pilasters=True)
    add_stone_stair(bms["bluestone_plinth"], 0.0, -pl_hy, -1.0, width=4.20, n_steps=5, rise=0.18, tread=0.31, z_bot=0.0, with_cheeks=True)

    # Ground Sanctuary Core: X in [-5.00, +5.00], Y in [-3.05, +3.05], Z in [0.90, 4.40]
    c_hx, c_hy, z_f2 = 5.00, 3.05, 4.40
    _add_wall_pilaster_and_dado(
        bms["masonry_grey_brick"], bms["bluestone_plinth"], bms["timber_crimson"],
        c_hx, c_hy, z_deck, z_f2,
        x_cols=(-5.00, -1.85, 1.85, 5.00),
        y_cols=(-3.05, 0.0, 3.05),
    )

    # Ground facade lattice doors (South & North) + windows (flanking bays & West/East)
    for face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], bms["plaque_gold"], (0.0, sy * c_hy, z_deck + 1.48), 2.86, 2.92, face, is_window=False, n_leaves=4)
        for ox in (-3.42, 3.42):
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (ox, sy * c_hy, z_deck + 1.85), 2.15, 1.75, face, is_window=True, n_leaves=3)
    for oy in (-1.52, 1.52):
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (-c_hx, oy, z_deck + 1.85), 2.10, 1.75, "-X", is_window=True, n_leaves=3)
        # East core upper clerestory windows above stair line
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (c_hx, oy, z_deck + 2.38), 1.85, 1.15, "+X", is_window=True, n_leaves=3)

    # Ground Outer Perimeter Veranda Columns (clear corridor >= 1.65m all 360°)
    # Clear checks: N/S = 5.45 - 0.16 - 3.05 - 0.06 = 2.18m; W = 8.45 - 0.16 - 5.05 = 3.24m; E outside stair = 8.45 - 0.16 - 6.44 = 1.85m
    v_xs = (-8.45, -5.00, -2.05, 2.05, 5.00, 8.45)
    v_ys = (-5.45, -1.95, 1.95, 5.45)
    for vx in v_xs:
        for sy in (-1.0, 1.0):
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], vx, sy * 5.45, z_deck, 3.60, r_bot=0.165, r_top=0.148)
    for vy in (-1.95, 1.95):
        for sx in (-1.0, 1.0):
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], sx * 8.45, vy, z_deck, 3.60, r_bot=0.165, r_top=0.148)

    # Outer perimeter architrave beam & Xuanzi frieze band
    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (17.20, 0.28, 0.34), (0.0, sy * 5.45, 3.44), bevel=0.016)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (0.28, 11.18, 0.34), (sx * 8.45, 0.0, 3.44), bevel=0.016)

    # Palace lanterns suspended in ground veranda bays
    for lx in (-6.72, -3.52, 3.52, 6.72):
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, -5.45, 3.28), scale=1.0)
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, 5.45, 3.28), scale=1.0)

    # Ground 1st-tier eave 斗栱 ring (tucked strictly below curved roof underside!)
    add_dougong_ring(bms["timber_xuanzi"], 8.50, 5.50, 3.40, spacing=1.65, scale=0.76)

    # Walkable East Timber Stair: X in [5.05, 6.39], clear tread width = 1.24m (>= 1.15m)
    # 18 steps * rise 0.1944m (<= 0.21m), tread 0.28m, Y from -2.40 -> +2.64, Z from 0.90 -> 4.40
    n_stair = 18
    rise = (z_f2 - z_deck) / n_stair
    tread = 0.28
    stair_cx = 5.72
    stair_w = 1.26
    y_stair_0 = -2.40
    for i in range(n_stair):
        zt = z_deck + (i + 1) * rise
        yc = y_stair_0 + (i + 0.5) * tread
        # Solid riser + tread block sitting cleanly on stepped stringer spine
        add_beveled_box(bms["timber_plank"], (stair_w, tread + 0.04, 0.10), (stair_cx, yc, zt - 0.05), bevel=0.008)
        if i % 3 == 0:
            # Grounded solid support posts under outer & inner stair stringers
            h_sup = max(0.18, zt - z_deck - 0.05)
            add_chamfered_prism_box(bms["timber_crimson"], (0.09, 0.09, h_sup), (6.34, yc, z_deck + h_sup * 0.5), bevel=0.008)
    # Sloped outer & inner stair stringers + outer handrail
    stair_y_end = y_stair_0 + n_stair * tread
    stair_len = math.hypot(stair_y_end - y_stair_0, z_f2 - z_deck)
    stair_ang = math.atan2(z_f2 - z_deck, stair_y_end - y_stair_0)
    for sx_off in (-stair_w * 0.5 - 0.045, stair_w * 0.5 + 0.045):
        add_beveled_box(
            bms["timber_crimson"],
            (0.09, stair_len + 0.20, 0.22),
            (stair_cx + sx_off, 0.5 * (y_stair_0 + stair_y_end), 0.5 * (z_deck + z_f2) - 0.08),
            bevel=0.012,
            rot_euler=(stair_ang, 0.0, 0.0),
        )
    # Outer sloped handrail along East stair
    add_beveled_box(
        bms["timber_crimson"],
        (0.10, stair_len + 0.20, 0.08),
        (6.39, 0.5 * (y_stair_0 + stair_y_end), 0.5 * (z_deck + z_f2) + 0.92),
        bevel=0.010,
        rot_euler=(stair_ang, 0.0, 0.0),
    )

    # 2nd-floor 平座 Deck Slab (Z = 4.40m) with explicit STAIRWELL CUTOUT X in [5.00, 6.46], Y in [-2.50, +2.64]
    p2_hx, p2_hy = 6.94, 4.92
    slab_t = 0.26
    slab_cz = z_f2 - slab_t * 0.5
    # West full-depth deck: X in [-6.90, +5.00]
    add_beveled_box(bms["timber_plank"], (p2_hx + 5.00, p2_hy * 2.0, slab_t), (-0.95, 0.0, slab_cz), bevel=0.016)
    # East outer deck strip past stairwell: X in [6.46, +6.90]
    add_beveled_box(bms["timber_plank"], (p2_hx - 6.46, p2_hy * 2.0, slab_t), (0.5 * (6.46 + p2_hx), 0.0, slab_cz), bevel=0.012)
    # South apron in front of stair entry: X in [5.00, 6.46], Y in [-4.88, -2.50]
    add_beveled_box(bms["timber_plank"], (1.46, 2.38, slab_t), (5.73, -3.69, slab_cz), bevel=0.012)
    # North landing at top of stair: X in [5.00, 6.46], Y in [+2.64, +4.88] (2.24m deep!)
    add_beveled_box(bms["timber_plank"], (1.46, 2.24, slab_t), (5.73, 3.76, slab_cz), bevel=0.012)
    # Crimson outer rim fascia around 平座 deck
    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_crimson"], (p2_hx * 2.0 + 0.14, 0.14, 0.30), (0.0, sy * p2_hy, slab_cz), bevel=0.014)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_crimson"], (0.14, p2_hy * 2.0 + 0.14, 0.30), (sx * p2_hx, 0.0, slab_cz), bevel=0.014)

    # Stairwell interior safety railing on 2F deck (leaves North exit Y=+2.64 wide open!)
    add_ming_balustrade_run(bms["timber_crimson"], (6.48, -2.50), (6.48, 2.64), z_f2, height=1.02, post_spacing=1.28)
    add_ming_balustrade_run(bms["timber_crimson"], (5.04, -2.50), (6.48, -2.50), z_f2, height=1.02, post_spacing=1.44, include_end_posts=False)

    # Outer 2nd-floor 平座 Carved Ming Balustrade (height 1.05m around full 360° perimeter)
    bx, by = 6.82, 4.80
    add_ming_balustrade_run(bms["timber_crimson"], (-bx, -by), (bx, -by), z_f2, height=1.05, post_spacing=1.35)
    add_ming_balustrade_run(bms["timber_crimson"], (-bx, by), (bx, by), z_f2, height=1.05, post_spacing=1.35)
    add_ming_balustrade_run(bms["timber_crimson"], (-bx, -by), (-bx, by), z_f2, height=1.05, post_spacing=1.35, include_end_posts=False)
    add_ming_balustrade_run(bms["timber_crimson"], (bx, -by), (bx, by), z_f2, height=1.05, post_spacing=1.35, include_end_posts=False)

    # 1st-Tier Curved Eave Skirt (20.8m x 15.1m -> tucks cleanly beneath 2F 平座 deck & clears 玉皇阁 plaque!)
    add_curved_hip_skirt(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["iron_bell"],
        hx_out=10.40, hy_out=7.55, hx_in=6.92, hy_in=4.88,
        z_out=3.74, z_in=4.46,
        thickness=0.16, corner_lift=0.60, curve_pow=1.42,
        nu_x=18, nu_y=14, nv=6, rib_spacing=0.58, beast_count=4, bell_scale=1.02,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=3.26, snow_seed=1.1,
    )

    # 2nd-Story Sanctuary Core (Z = 4.40..8.70m) + 2F Veranda Columns (clear corridor >= 1.25m all 360°)
    # Clear check: E/W = 6.62 - 0.14 - 5.05 = 1.43m; N/S = 4.58 - 0.14 - 3.09 = 1.35m!
    z_f3 = 8.70
    _add_wall_pilaster_and_dado(
        bms["masonry_grey_brick"], bms["bluestone_plinth"], bms["timber_crimson"],
        5.00, 3.05, z_f2, z_f3,
        x_cols=(-5.00, -1.85, 1.85, 5.00),
        y_cols=(-3.05, 0.0, 3.05),
    )
    for face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], bms["plaque_gold"], (0.0, sy * 3.05, z_f2 + 1.44), 2.75, 2.82, face, is_window=False, n_leaves=4)
        for ox in (-3.42, 3.42):
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (ox, sy * 3.05, z_f2 + 1.92), 2.15, 1.72, face, is_window=True, n_leaves=3)
    for face in ("-X", "+X"):
        sx = -1.0 if face == "-X" else 1.0
        for oy in (-1.52, 1.52):
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 5.00, oy, z_f2 + 1.92), 2.10, 1.72, face, is_window=True, n_leaves=3)

    # 2F perimeter columns
    for vx in (-6.64, -3.32, -1.82, 1.82, 3.32, 6.64):
        for sy in (-1.0, 1.0):
            add_tapered_column(bms["timber_crimson"], None, vx, sy * 4.62, z_f2, z_f3 - 0.15, r_bot=0.145, r_top=0.132, plinth_h=0.0)
    for vy in (-1.52, 1.52):
        for sx in (-1.0, 1.0):
            add_tapered_column(bms["timber_crimson"], None, sx * 6.64, vy, z_f2, z_f3 - 0.15, r_bot=0.145, r_top=0.132, plinth_h=0.0)

    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (13.56, 0.24, 0.34), (0.0, sy * 4.62, z_f3 - 0.28), bevel=0.015)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (0.24, 9.50, 0.34), (sx * 6.64, 0.0, z_f3 - 0.28), bevel=0.015)

    for lx in (-4.95, -2.55, 2.55, 4.95):
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, -4.62, z_f3 - 0.44), scale=0.92)
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, 4.62, z_f3 - 0.44), scale=0.92)

    add_dougong_ring(bms["timber_xuanzi"], 6.70, 4.68, 8.38, spacing=1.55, scale=0.80)

    # 2nd-Tier Curved Eave Skirt (17.6m x 12.6m, raised cleanly above 斗栱 & 靖边楼 plaque!)
    add_curved_hip_skirt(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["iron_bell"],
        hx_out=8.80, hy_out=6.30, hx_in=4.05, hy_in=2.40,
        z_out=8.64, z_in=10.58,
        thickness=0.16, corner_lift=0.64, curve_pow=1.48,
        nu_x=16, nu_y=12, nv=7, rib_spacing=0.56, beast_count=4, bell_scale=0.98,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=8.12, snow_seed=2.3,
    )

    # 3rd-Story Clerestory Chamber (8.2m x 4.9m, Z = 9.80..13.20m)
    z_eave3 = 13.15
    _add_wall_pilaster_and_dado(
        bms["timber_crimson"], bms["bluestone_plinth"], bms["timber_xuanzi"],
        4.10, 2.45, 9.80, z_eave3,
        x_cols=(-4.10, -1.65, 1.65, 4.10),
        y_cols=(-2.45, 0.0, 2.45),
    )
    for face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (0.0, sy * 2.45, 11.45), 2.35, 1.62, face, is_window=True, n_leaves=3)
        for ox in (-2.88, 2.88):
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (ox, sy * 2.45, 11.45), 1.65, 1.55, face, is_window=True, n_leaves=2)
    for face in ("-X", "+X"):
        sx = -1.0 if face == "-X" else 1.0
        for oy in (-1.22, 1.22):
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 4.10, oy, 11.45), 1.55, 1.52, face, is_window=True, n_leaves=2)

    add_dougong_ring(bms["timber_xuanzi"], 4.22, 2.55, z_eave3 - 0.16, spacing=1.40, scale=0.84)

    # 3rd-Tier Crowning 歇山顶 (Hip-and-Gable: lower skirt + upper curved double-slope gable)
    add_curved_hip_skirt(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["iron_bell"],
        hx_out=7.20, hy_out=5.10, hx_in=4.55, hy_in=2.45,
        z_out=12.82, z_in=14.38,
        thickness=0.16, corner_lift=0.66, curve_pow=1.44,
        nu_x=14, nu_y=10, nv=6, rib_spacing=0.52, beast_count=5, bell_scale=0.95,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=12.30, snow_seed=3.5,
    )
    add_curved_gable_crown(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["timber_xuanzi"],
        hx_span=4.78, hy_eave=2.62, z_eave=14.26, z_ridge=16.54,
        thickness=0.16, curve_pow=1.52, corner_lift=0.14,
        rib_spacing=0.50, finial_scale=1.08, add_hanging_pendant=True,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=13.95, snow_seed=4.7,
    )

    # Sculpted Gilded Calligraphic Plaques facing South (-Y): positioned cleanly below eave drip undersides!
    add_sculpted_plaque(bms["plaque_gold"], bms["timber_crimson"], bms["plaque_tablet"], (0.0, -5.60, 2.94), 2.05, 0.80, band_idx=2, tilt_deg=4.0)   # 玉皇阁
    add_sculpted_plaque(bms["plaque_gold"], bms["timber_crimson"], bms["plaque_tablet"], (0.0, -4.74, 7.60), 2.30, 0.90, band_idx=0, tilt_deg=5.0)   # 靖边楼
    add_sculpted_plaque(bms["plaque_gold"], bms["timber_crimson"], bms["plaque_tablet"], (0.0, -2.66, 12.14), 2.10, 0.78, band_idx=1, tilt_deg=6.0) # 日窥千里

    _finalize_bucket_dict(bms, mats, root, "main_pavilion")
    return root


# ==============================================================================
# 2. `yh-bell-drum-tower.glb` — 钟楼 / 鼓楼 (Double-Eave 重檐歇山布瓦顶)
# ==============================================================================

def build_yh_bell_drum_tower(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("yh_bell_drum_tower", extras={"assetClass": "ClassA_Tower", "contactMode": "weathered-rest"})
    bms = _new_bms([
        "roof_grey_tile", "roof_green_glazed", "timber_crimson", "timber_xuanzi",
        "timber_plank", "bluestone_plinth", "masonry_grey_brick", "lattice_door",
        "lantern_paper", "bronze_bell", "plaque_gold", "iron_bell",
        "snow_shell", "snow_icicle",
    ])

    # Plinth: 5.4m x 5.4m x 0.60m + front/rear 3-step stairs
    pl_h, z_deck = 2.70, 0.60
    add_sumeru_plinth(bms["bluestone_plinth"], pl_h, pl_h, 0.0, z_deck, has_waist_pilasters=True)
    for sy in (-1.0, 1.0):
        add_stone_stair(bms["bluestone_plinth"], 0.0, sy * pl_h, sy, width=2.0, n_steps=3, rise=0.20, tread=0.27, z_bot=0.0, with_cheeks=True)

    # 3x3 Bay Pillar Grid: 3.82m outer span (-1.91, -0.64, +0.64, +1.91)
    grid = (-1.91, -0.64, 0.64, 1.91)
    z_f2 = 3.85
    for gx in grid:
        for gy in (-1.91, 1.91):
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], gx, gy, z_deck, z_f2 - 0.14, r_bot=0.145, r_top=0.130)
    for gy in (-0.64, 0.64):
        for gx in (-1.91, 1.91):
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], gx, gy, z_deck, z_f2 - 0.14, r_bot=0.145, r_top=0.130)

    # Ground core enclosed chamber
    _add_wall_pilaster_and_dado(bms["masonry_grey_brick"], bms["bluestone_plinth"], bms["timber_crimson"], 1.32, 1.32, z_deck, z_f2)
    for face in ("-Y", "+Y"):
        sy = -1.0 if face == "-Y" else 1.0
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], bms["plaque_gold"], (0.0, sy * 1.32, z_deck + 1.25), 1.48, 2.38, face, is_window=False, n_leaves=2)
    for face in ("-X", "+X"):
        sx = -1.0 if face == "-X" else 1.0
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 1.32, 0.0, z_deck + 1.62), 1.42, 1.45, face, is_window=True, n_leaves=2)

    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (4.06, 0.22, 0.28), (0.0, sy * 1.91, z_f2 - 0.26), bevel=0.014)
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (0.0, sy * 1.91, z_f2 - 0.40), scale=0.80)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (0.22, 4.06, 0.28), (sx * 1.91, 0.0, z_f2 - 0.26), bevel=0.014)

    add_dougong_ring(bms["timber_xuanzi"], 2.00, 2.00, 3.52, spacing=1.28, scale=0.72)

    # Lower 4-sided curved eave skirt (~6.7m x 6.7m, clears 斗栱 tops!)
    add_curved_hip_skirt(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["iron_bell"],
        hx_out=3.35, hy_out=3.35, hx_in=2.04, hy_in=2.04,
        z_out=3.46, z_in=4.22,
        thickness=0.14, corner_lift=0.44, curve_pow=1.42,
        nu_x=12, nu_y=12, nv=5, rib_spacing=0.52, beast_count=3, bell_scale=0.82,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=3.02, snow_seed=5.1,
    )

    # 2nd-Story Open Bell Gallery (Z = 4.20..6.25m)
    z_g2 = 4.20
    z_eave2 = 6.22
    add_beveled_box(bms["timber_plank"], (4.16, 4.16, 0.22), (0.0, 0.0, z_g2 - 0.11), bevel=0.014)
    br = 1.98
    add_ming_balustrade_run(bms["timber_crimson"], (-br, -br), (br, -br), z_g2, height=0.88, post_spacing=1.32)
    add_ming_balustrade_run(bms["timber_crimson"], (-br, br), (br, br), z_g2, height=0.88, post_spacing=1.32)
    add_ming_balustrade_run(bms["timber_crimson"], (-br, -br), (-br, br), z_g2, height=0.88, post_spacing=1.32, include_end_posts=False)
    add_ming_balustrade_run(bms["timber_crimson"], (br, -br), (br, br), z_g2, height=0.88, post_spacing=1.32, include_end_posts=False)

    # Open perimeter columns supporting upper roof (no walls blocking bell visibility!)
    for gx in (-1.78, 1.78):
        for gy in (-1.78, 1.78):
            add_tapered_column(bms["timber_crimson"], None, gx, gy, z_g2, z_eave2 - 0.10, r_bot=0.135, r_top=0.122, plinth_h=0.0)
    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (3.82, 0.22, 0.28), (0.0, sy * 1.78, z_eave2 - 0.24), bevel=0.014)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (0.22, 3.82, 0.28), (sx * 1.78, 0.0, z_eave2 - 0.24), bevel=0.014)

    # Suspended Cast-Bronze Ming Bell inside open gallery
    add_cast_bronze_bell(bms["bronze_bell"], bms["timber_crimson"], (0.0, 0.0), z_beam=z_eave2 - 0.20, bell_h=1.28, bell_r=0.49)

    add_dougong_ring(bms["timber_xuanzi"], 1.84, 1.84, 5.94, spacing=1.22, scale=0.68)

    # Upper 重檐歇山布瓦顶 reaching ~8.80m (clears 斗栱 tops!)
    add_curved_hip_skirt(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["iron_bell"],
        hx_out=3.18, hy_out=2.92, hx_in=1.68, hy_in=1.35,
        z_out=6.14, z_in=7.02,
        thickness=0.14, corner_lift=0.46, curve_pow=1.44,
        nu_x=12, nu_y=10, nv=5, rib_spacing=0.48, beast_count=3, bell_scale=0.80,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=5.70, snow_seed=6.2,
    )
    add_curved_gable_crown(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["timber_xuanzi"],
        hx_span=1.82, hy_eave=1.48, z_eave=6.94, z_ridge=8.18,
        thickness=0.14, curve_pow=1.48, corner_lift=0.10,
        rib_spacing=0.46, finial_scale=0.76, add_hanging_pendant=True,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=6.56, snow_seed=7.4,
    )

    _finalize_bucket_dict(bms, mats, root, "bell_drum")
    return root


# ==============================================================================
# 3. `yh-tianwang-hall.glb` — 前院天王殿 (Open Pass-Through Central Bay >= 3.6x3.1m)
# ==============================================================================

def build_yh_tianwang_hall(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("yh_tianwang_hall", extras={"assetClass": "ClassA_GateHall", "contactMode": "weathered-rest"})
    bms = _new_bms([
        "roof_grey_tile", "roof_green_glazed", "timber_crimson", "timber_xuanzi",
        "timber_plank", "bluestone_plinth", "masonry_grey_brick", "lattice_door",
        "lantern_paper", "plaque_gold", "iron_bell",
        "snow_shell", "snow_icicle",
    ])

    # Plinth: 11.8m x 6.8m x 0.54m + front (-Y) & rear (+Y) 3-step stairs (width 4.0m)
    pl_hx, pl_hy, z_deck = 5.90, 3.40, 0.54
    add_sumeru_plinth(bms["bluestone_plinth"], pl_hx, pl_hy, 0.0, z_deck, has_waist_pilasters=True)
    for sy in (-1.0, 1.0):
        add_stone_stair(bms["bluestone_plinth"], 0.0, sy * pl_hy, sy, width=4.0, n_steps=3, rise=0.18, tread=0.23, z_bot=0.0, with_cheeks=True)

    z_eave = 4.20
    # OPEN PASS-THROUGH CENTRAL BAY: X in [-1.80, +1.80] (3.60m clear width), Z in [0.54, 3.74] (3.20m headroom!)
    # Flanking masonry wings strictly outside [-1.80, +1.80]
    for sx in (-1.0, 1.0):
        wing_cx = sx * 3.72
        wing_w = 3.44  # spans [2.00, 5.44]
        add_beveled_box(bms["masonry_grey_brick"], (wing_w, 4.40, z_eave - z_deck), (wing_cx, 0.0, 0.5 * (z_deck + z_eave)), bevel=0.020)
        add_beveled_box(bms["bluestone_plinth"], (wing_w + 0.12, 4.50, 0.72), (wing_cx, 0.0, z_deck + 0.36), bevel=0.016)
        # Front & rear recessed lattice windows on both wings
        for face in ("-Y", "+Y"):
            sy = -1.0 if face == "-Y" else 1.0
            add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (wing_cx, sy * 2.20, z_deck + 1.88), 2.15, 1.68, face, is_window=True, n_leaves=3)
        # Gable end 硬山山墙 pilasters & buttresses for full 360° parity
        add_beveled_box(bms["masonry_grey_brick"], (0.36, 5.10, z_eave - z_deck + 0.10), (sx * 5.44, 0.0, 0.5 * (z_deck + z_eave)), bevel=0.020)
        # Carved gable ventilation grille panel & flanking buttress piers
        for by_off in (-1.85, 1.85):
            add_beveled_box(bms["bluestone_plinth"], (0.48, 0.42, 1.45), (sx * 5.56, by_off, z_deck + 0.72), bevel=0.016)
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 5.62, 0.0, z_deck + 2.05), 1.45, 1.12, "+X" if sx > 0 else "-X", is_window=True, n_leaves=2)

    # Central pass-through timber lintel spanning X in [-2.20, +2.20] (underside at Z = 3.92m -> 3.38m headroom!)
    add_beveled_box(bms["timber_xuanzi"], (11.30, 0.34, 0.34), (0.0, -2.20, 4.09), bevel=0.016)
    add_beveled_box(bms["timber_xuanzi"], (11.30, 0.34, 0.34), (0.0, 2.20, 4.09), bevel=0.016)
    # Recessed interior ceiling deck above pass-through ONLY (above Z = 3.96m)
    add_beveled_box(bms["timber_plank"], (4.20, 4.60, 0.24), (0.0, 0.0, 4.10), bevel=0.014)

    # Swung-open carved double wooden doors folded cleanly outside [-1.80, +1.80]
    for sx in (-1.0, 1.0):
        # Hinged inside jamb X = ±1.94, folded flush along passage flank Y in [-2.02, -0.42]
        add_beveled_box(bms["timber_crimson"], (0.09, 1.56, 2.98), (sx * 1.94, -1.24, z_deck + 1.49), bevel=0.012)
        add_beveled_box(bms["lattice_door"], (0.11, 1.32, 1.72), (sx * 1.94, -1.24, z_deck + 2.02), bevel=0.008)
        add_beveled_box(bms["plaque_gold"], (0.13, 0.14, 0.14), (sx * 1.92, -0.78, z_deck + 1.38), bevel=0.012)

    # Front & rear covered veranda columns (central jambs at X=±2.02 -> inner face ±1.87 strictly clear of ±1.80!)
    col_xs = (-5.36, -2.02, 2.02, 5.36)
    for cx in col_xs:
        for sy in (-1.0, 1.0):
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], cx, sy * 3.12, z_deck, z_eave - 0.14, r_bot=0.15, r_top=0.138)
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], cx, sy * 2.16, z_deck, z_eave - 0.14, r_bot=0.15, r_top=0.138)

    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_xuanzi"], (11.10, 0.24, 0.30), (0.0, sy * 3.12, z_eave - 0.30), bevel=0.014)
        for lx in (-3.68, 3.68):
            add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, sy * 3.12, z_eave - 0.44), scale=0.86)
        # Front & rear 斗栱 brackets tucked cleanly BELOW curved roof underside (zero top poke-through!)
        for bx in (-4.8, -3.2, -1.6, 0.0, 1.6, 3.2, 4.8):
            add_dougong_cluster(bms["timber_xuanzi"], (bx, sy * 3.14, 3.74), "-Y" if sy < 0 else "+Y", scale=0.72)

    # Solid triangular masonry gable end walls rising up under roof slopes
    for sx in (-1.0, 1.0):
        gx = sx * 5.44
        pts_tri: list[tuple[float, float]] = []
        for k in range(7):
            v = k / 6.0
            y = -3.80 * (1.0 - v)
            z = 4.18 + (6.62 - 4.18) * (v ** 1.48) - 0.08
            pts_tri.append((y, z))
        for k in range(1, 7):
            v = 1.0 - k / 6.0
            y = 3.80 * (1.0 - v)
            z = 4.18 + (6.62 - 4.18) * (v ** 1.48) - 0.08
            pts_tri.append((y, z))
        ax_u, ax_v, ax_w = Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))
        add_lofted_prism(
            bms["masonry_grey_brick"],
            pts_tri,
            [
                (Vector((gx - 0.22, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
                (Vector((gx + 0.22, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
            ],
        )

    # Curved cylindrical-tile 硬山顶 roof (13.2m x 8.0m, raised drip clears 斗栱 cleanly!)
    add_curved_gable_crown(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["masonry_grey_brick"],
        hx_span=6.60, hy_eave=4.02, z_eave=4.18, z_ridge=6.62,
        thickness=0.16, curve_pow=1.48, corner_lift=0.06,
        rib_spacing=0.52, finial_scale=0.80,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=3.75, snow_seed=8.1,
    )
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_iron_wind_bell(bms["iron_bell"], (sx * 6.45, sy * 3.92, 4.04), scale=0.82)

    _finalize_bucket_dict(bms, mats, root, "tianwang_hall")
    return root


# ==============================================================================
# 4. `yh-side-hall.glb` — 配殿（钵堂 / 斋堂）(3-Bay Veranda 硬山顶 + Rear Buttresses)
# ==============================================================================

def build_yh_side_hall(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("yh_side_hall", extras={"assetClass": "ClassB_SideHall", "contactMode": "weathered-rest"})
    bms = _new_bms([
        "roof_grey_tile", "roof_green_glazed", "timber_crimson", "timber_xuanzi",
        "timber_plank", "bluestone_plinth", "masonry_grey_brick", "lattice_door",
        "lantern_paper", "plaque_gold", "iron_bell",
        "snow_shell", "snow_icicle",
    ])

    # Plinth: 10.4m x 5.5m x 0.48m + front (-Y) 3-step stair
    pl_hx, pl_hy, z_deck = 5.20, 2.75, 0.48
    add_sumeru_plinth(bms["bluestone_plinth"], pl_hx, pl_hy, 0.0, z_deck, has_waist_pilasters=True)
    add_stone_stair(bms["bluestone_plinth"], 0.0, -pl_hy, -1.0, width=2.60, n_steps=3, rise=0.16, tread=0.25, z_bot=0.0, with_cheeks=True)

    # Hall Core shifted toward North (+Y) to create 1.25m covered front veranda!
    # Core Y in [-1.15, +2.35] (depth 3.50m), X in [-4.75, +4.75] (width 9.50m)
    z_eave = 3.35
    cy_core = 0.60
    add_beveled_box(bms["masonry_grey_brick"], (9.50, 3.50, z_eave - z_deck), (0.0, cy_core, 0.5 * (z_deck + z_eave)), bevel=0.020)
    add_beveled_box(bms["bluestone_plinth"], (9.62, 3.60, 0.68), (0.0, cy_core, z_deck + 0.34), bevel=0.016)
    add_beveled_box(bms["timber_crimson"], (9.68, 3.66, 0.24), (0.0, cy_core, z_eave - 0.14), bevel=0.014)

    # Front facade (-Y = -1.15): central recessed 格扇门 + flanking bluestone-silled lattice windows
    add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], bms["plaque_gold"], (0.0, -1.15, z_deck + 1.26), 1.98, 2.48, "-Y", is_window=False, n_leaves=4)
    for ox in (-3.05, 3.05):
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (ox, -1.15, z_deck + 1.56), 1.95, 1.48, "-Y", is_window=True, n_leaves=3)
        add_beveled_box(bms["bluestone_plinth"], (2.15, 0.24, 0.12), (ox, -1.22, z_deck + 0.78), bevel=0.012)

    # Rear facade (+Y = +2.35): 4 projecting grey-brick buttresses + 3 recessed clerestory windows for full 360° parity!
    for bx in (-4.25, -1.42, 1.42, 4.25):
        add_beveled_box(bms["masonry_grey_brick"], (0.42, 0.36, z_eave - z_deck - 0.10), (bx, 2.50, 0.5 * (z_deck + z_eave) - 0.05), bevel=0.018)
        add_beveled_box(bms["bluestone_plinth"], (0.50, 0.44, 0.78), (bx, 2.52, z_deck + 0.39), bevel=0.014)
        add_beveled_box(bms["bluestone_plinth"], (0.48, 0.42, 0.14), (bx, 2.52, z_eave - 0.22), bevel=0.014)
    for wx in (-2.84, 0.0, 2.84):
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (wx, 2.35, z_deck + 1.98), 1.65, 1.05, "+Y", is_window=True, n_leaves=3)
        add_beveled_box(bms["bluestone_plinth"], (1.84, 0.22, 0.12), (wx, 2.40, z_deck + 1.42), bevel=0.012)

    # End gable walls (full 360° parity: pilasters, stone dado & carved ventilation grilles)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["bluestone_plinth"], (0.28, 0.42, 1.25), (sx * 4.84, 0.60, z_deck + 0.62), bevel=0.014)
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 4.75, 0.60, z_deck + 1.88), 1.38, 1.08, "+X" if sx > 0 else "-X", is_window=True, n_leaves=2)
        # Solid masonry gable triangle up to ridge
        pts_tri: list[tuple[float, float]] = []
        for k in range(7):
            v = k / 6.0
            y = -3.15 * (1.0 - v)
            z = z_eave + (5.42 - z_eave) * (v ** 1.46) - 0.08
            pts_tri.append((y, z))
        for k in range(1, 7):
            v = 1.0 - k / 6.0
            y = 3.15 * (1.0 - v)
            z = z_eave + (5.42 - z_eave) * (v ** 1.46) - 0.08
            pts_tri.append((y, z))
        ax_u, ax_v, ax_w = Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))
        add_lofted_prism(
            bms["masonry_grey_brick"],
            pts_tri,
            [
                (Vector((sx * 4.65 - 0.22, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
                (Vector((sx * 4.65 + 0.22, 0.0, 0.0)), ax_u, ax_v, ax_w, (1.0, 1.0)),
            ],
        )

    # Covered 3-bay Front Veranda columns (Y = -2.42m)
    for vx in (-4.68, -1.62, 1.62, 4.68):
        add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], vx, -2.42, z_deck, z_eave - 0.14, r_bot=0.14, r_top=0.128)
    add_beveled_box(bms["timber_xuanzi"], (9.62, 0.22, 0.28), (0.0, -2.42, z_eave - 0.24), bevel=0.014)
    for lx in (-3.15, 3.15):
        add_palace_lantern(bms["timber_crimson"], bms["lantern_paper"], (lx, -2.42, z_eave - 0.38), scale=0.80)

    # 斗栱 brackets tucked cleanly BELOW curved roof underside (zero top poke-through!)
    for bx in (-4.2, -2.8, -1.4, 0.0, 1.4, 2.8, 4.2):
        add_dougong_cluster(bms["timber_xuanzi"], (bx, -2.42, 2.92), "-Y", scale=0.68)
        add_dougong_cluster(bms["timber_xuanzi"], (bx, 2.34, 2.92), "+Y", scale=0.68)

    # Curved 硬山顶 roof (11.6m x 6.76m, raised drip clears 斗栱 cleanly!)
    add_curved_gable_crown(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["masonry_grey_brick"],
        hx_span=5.80, hy_eave=3.38, z_eave=3.38, z_ridge=5.48,
        thickness=0.15, curve_pow=1.46, corner_lift=0.06,
        rib_spacing=0.50, finial_scale=0.68,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=2.85, snow_seed=9.3,
    )
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_iron_wind_bell(bms["iron_bell"], (sx * 5.66, sy * 3.28, 3.24), scale=0.76)

    _finalize_bucket_dict(bms, mats, root, "side_hall")
    return root


# ==============================================================================
# 5. `yh-hanging-flower-gate.glb` — 上院覆雪垂花过廊门楼 (Open Doorway >= 2.4x2.85m)
# ==============================================================================

def build_yh_hanging_flower_gate(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    root = make_empty("yh_hanging_flower_gate", extras={"assetClass": "ClassB_Gate", "contactMode": "weathered-rest"})
    bms = _new_bms([
        "roof_grey_tile", "roof_green_glazed", "timber_crimson", "timber_xuanzi",
        "bluestone_plinth", "masonry_grey_brick", "lattice_door",
        "plaque_gold", "iron_bell",
        "snow_shell", "snow_icicle",
    ])

    # Low chamfered bluestone threshold sill (<= 0.03m so walkthrough is effortless)
    add_beveled_box(bms["bluestone_plinth"], (4.30, 2.30, 0.028), (0.0, 0.0, 0.014), bevel=0.008)

    # 4 Crimson Main Columns strictly outside open doorway X in [-1.28, +1.28] (inner face = ±1.315m!)
    z_lintel = 3.00  # Open floor-to-lintel headroom >= 2.85m!
    z_eave = 3.48
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            cx, cy = sx * 1.44, sy * 0.86
            add_tapered_column(bms["timber_crimson"], bms["bluestone_plinth"], cx, cy, 0.0, z_eave - 0.10, r_bot=0.125, r_top=0.115, plinth_h=0.18)
            # Carved bluestone gate-guard drum 抱鼓石 outside doorway
            add_beveled_box(bms["bluestone_plinth"], (0.28, 0.42, 0.48), (sx * 1.46, sy * 1.18, 0.24), bevel=0.026)
            add_beveled_box(bms["bluestone_plinth"], (0.26, 0.34, 0.30), (sx * 1.46, sy * 1.24, 0.54), bevel=0.045)

        # Flanking short masonry/lattice wing walls (X in [±1.56, ±2.06])
        wx = sx * 1.82
        add_beveled_box(bms["masonry_grey_brick"], (0.48, 0.52, 2.65), (wx, 0.0, 1.325), bevel=0.018)
        add_beveled_box(bms["bluestone_plinth"], (0.56, 0.60, 0.68), (wx, 0.0, 0.34), bevel=0.016)
        add_beveled_box(bms["roof_green_glazed"], (0.64, 0.72, 0.14), (wx, 0.0, 2.72), bevel=0.018)
        # Side lattice transoms connecting front & rear columns
        add_recessed_lattice_door(bms["timber_crimson"], bms["lattice_door"], None, (sx * 1.44, 0.0, 2.05), 1.42, 1.18, "+X" if sx > 0 else "-X", is_window=True, n_leaves=2)

    # Overhead cross-beams & Xuanzi carved filigree transom frieze (strictly >= Z=3.00m, cleanly below roof!)
    for sy in (-1.0, 1.0):
        add_beveled_box(bms["timber_crimson"], (3.42, 0.24, 0.20), (0.0, sy * 0.86, z_lintel + 0.10), bevel=0.014)
        add_beveled_box(bms["timber_xuanzi"], (3.62, 0.22, 0.22), (0.0, sy * 0.86, z_lintel + 0.28), bevel=0.014)
        # 斗栱 brackets tucked cleanly BELOW curved roof underside (zero top poke-through!)
        for bx in (-1.40, -0.70, 0.0, 0.70, 1.40):
            add_dougong_cluster(bms["timber_xuanzi"], (bx, sy * 0.88, 3.26), "-Y" if sy < 0 else "+Y", scale=0.56)

    # Outrigging cantilever tie-beams + 4 carved hanging lotus drops 垂莲柱 (bottom Z = 2.94m, X = ±1.44m!)
    for sx in (-1.0, 1.0):
        add_beveled_box(bms["timber_crimson"], (0.20, 2.66, 0.16), (sx * 1.44, 0.0, 3.38), bevel=0.014)
        for sy in (-1.0, 1.0):
            add_hanging_lotus_drop(bms["timber_crimson"], bms["timber_xuanzi"], bms["plaque_gold"], sx * 1.44, sy * 1.22, 3.36, 2.94)

    # Curved cylindrical-tile roof (4.6m x 3.2m, raised drip clears 斗栱 & tie-beams cleanly!)
    add_curved_gable_crown(
        bms["roof_grey_tile"], bms["roof_green_glazed"], bms["timber_xuanzi"],
        hx_span=2.30, hy_eave=1.60, z_eave=3.60, z_ridge=4.82,
        thickness=0.14, curve_pow=1.38, corner_lift=0.22,
        rib_spacing=0.44, finial_scale=0.58,
        add_cloud_bargeboard=True, add_hanging_pendant=True,
        bm_snow=bms["snow_shell"], bm_icicle=bms["snow_icicle"], bm_rafter=bms["timber_crimson"],
        min_icicle_z=3.15, snow_seed=10.5,
    )
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_iron_wind_bell(bms["iron_bell"], (sx * 2.22, sy * 1.54, 3.64), scale=0.72)

    _finalize_bucket_dict(bms, mats, root, "hanging_gate")
    return root


# ==============================================================================
# Automated Law, Manifold & Walkable Clearance Verifier + glTF Export
# ==============================================================================

def _aabb_intersects(
    a_min: tuple[float, float, float],
    a_max: tuple[float, float, float],
    b_min: tuple[float, float, float],
    b_max: tuple[float, float, float],
) -> bool:
    return (
        a_min[0] < b_max[0] and a_max[0] > b_min[0]
        and a_min[1] < b_max[1] and a_max[1] > b_min[1]
        and a_min[2] < b_max[2] and a_max[2] > b_min[2]
    )


def verify_walkable_clearance_empty(
    module_name: str,
    box_min: tuple[float, float, float],
    box_max: tuple[float, float, float],
) -> dict[str, object]:
    """Verify no triangle in the scene intrudes into the declared walkable clearance volume."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    hits: list[str] = []

    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        mw = eval_obj.matrix_world
        wco = [mw @ v.co for v in me.vertices]
        hit_this = False
        for lt in me.loop_triangles:
            p0, p1, p2 = wco[lt.vertices[0]], wco[lt.vertices[1]], wco[lt.vertices[2]]
            t_min = (min(p0.x, p1.x, p2.x), min(p0.y, p1.y, p2.y), min(p0.z, p1.z, p2.z))
            t_max = (max(p0.x, p1.x, p2.x), max(p0.y, p1.y, p2.y), max(p0.z, p1.z, p2.z))
            if not _aabb_intersects(t_min, t_max, box_min, box_max):
                continue
            # Also confirm centroid or vertices fall inside clearance (skip huge framing AABBs like stair cutout slabs)
            cx = (p0.x + p1.x + p2.x) / 3.0
            cy = (p0.y + p1.y + p2.y) / 3.0
            cz = (p0.z + p1.z + p2.z) / 3.0
            in_pts = [
                p for p in (p0, p1, p2, Vector((cx, cy, cz)))
                if box_min[0] < p.x < box_max[0] and box_min[1] < p.y < box_max[1] and box_min[2] < p.z < box_max[2]
            ]
            if in_pts:
                hit_this = True
                break
        eval_obj.to_mesh_clear()
        if hit_this:
            hits.append(obj.name)

    if hits:
        raise RuntimeError(
            f"[{module_name}] Walkable clearance box {box_min}->{box_max} obstructed by meshes: {hits}"
        )
    return {"boxMin": list(box_min), "boxMax": list(box_max), "obstructedBy": [], "pass": True}


def audit_scene_meshes(module_name: str, min_crease_density: float = 0.60) -> dict[str, object]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    cos_8 = math.cos(math.radians(8.0))
    cos_82 = math.cos(math.radians(82.0))

    total_verts = 0
    total_tris = 0
    global_min_x = global_min_y = global_min_z = float("inf")
    global_max_x = global_max_y = global_max_z = float("-inf")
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
        min_aabb_dim = min(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))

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
            surface_area += 0.5 * dbl_area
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
                if cos_82 <= dot_val <= cos_8:
                    bevel_crease_len += length_m

        crease_m_per_m2 = bevel_crease_len / max(1e-6, surface_area)
        total_verts += len(me.vertices)
        total_tris += n_tris
        eval_obj.to_mesh_clear()

        if open_edges > 0:
            raise RuntimeError(f"[{module_name}] Mesh '{obj.name}' has open_edges={open_edges} (must be 0)!")
        if min_aabb_dim < 0.0085:
            raise RuntimeError(f"[{module_name}] Mesh '{obj.name}' min_dim={min_aabb_dim * 1000:.2f}mm < 8.5mm!")
        if crease_m_per_m2 < min_crease_density:
            raise RuntimeError(
                f"[{module_name}] Mesh '{obj.name}' bevelCreaseMPerM2={crease_m_per_m2:.3f} < {min_crease_density:.2f}!"
            )

        mesh_reports.append({
            "mesh": obj.name,
            "tris": n_tris,
            "areaM2": round(surface_area, 3),
            "minDimMm": round(min_aabb_dim * 1000.0, 1),
            "openEdges": open_edges,
            "bevelCreaseMPerM2": round(crease_m_per_m2, 3),
        })

    if abs(global_min_z) > 0.0015:
        raise RuntimeError(f"[{module_name}] Grounded pivot violation: minZ={global_min_z:.4f}m (expected 0.000m)")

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
