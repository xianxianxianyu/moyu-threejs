"""
Blender 5.3 Anatomical Hero & Layered Great Sage Armor Generator — R3 Master Visual Overhaul
(`tools/blender-char-gen/generate_great_sage.py`)

Run via:
  uv run --python 3.13 --with bpy python tools/blender-char-gen/generate_great_sage.py

Generates an authentic, heroic 1.80m Black Myth: Wukong Great Sage (大圣套装 · 天命人):
  - True fierce macaque warrior head: heavy overhanging scowling supraorbital brow ridge,
    deep-set dark orbital sockets, broad primate nose & weathered convex muzzle, pointed ears,
    and 2,100+ dense multi-layer sweeping fur locks (`FUR_CARDS`) covering scalp, low hairline,
    full temples (ZERO bald temple strip!), flaring cheek ruffs, layered wild chin beard & full
    occipital nape down to the collar.
  - Tightly nested Phoenix-Wing Purple-Gold Crown (`CROWN_PHOENIX`) seated naturally into the
    wild fur mane + graceful sweeping S-curved feathered Reeve's pheasant tail plumes
    (`PLUME_L_0..4` / `PLUME_R_0..4`, ~1.05m arc sweeping back & outward over shoulders).
  - Thick sculpted dark-crimson pleated silk scarf + braided rope collar knot + upturned bronze
    neck gorget guards (ZERO floating skinny neck!).
  - Massive broad 3-tier flared Tang-dynasty beast-head pauldrons (`吞肩兽`) with vivid crimson
    braided shoulder cords & hanging tassels + armored upper-arm rerebraces + flared lotus elbow
    couters (ZERO thin cylinder arms or exposed ball-joint spheres!).
  - Sculpted V-tapered Tang cuirass with twin breast mirrors (`护心镜`), ornate midriff crimson
    Chinese knot (`中国结`), massive carved Taotie waist buckle, and 5-panel flared segmented
    Tang-dynasty tassets with split gaps revealing crimson under-cloth & tiger-pelt skirt
    (COMPLETELY replacing any conical lampshade skirt!).
  - Contoured dragon greaves, sculpted knee poleyns & armored upturned-toe cloud warrior boots
    grounded flush at minY = 0.000m, facing +Z in glTF/Three.js, uncompressed FLOAT32 GLB.
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree


ROOT = Path(__file__).resolve().parents[2]
IN_HEAD_GLB = ROOT / "src/assets/characters/reference-head/LeePerrySmith.glb"
OUT_DIR = ROOT / "src/assets/characters/wukong-great-sage"
OUT_GLB = OUT_DIR / "wukong-great-sage.glb"
OUT_META = OUT_DIR / "wukong-great-sage.meta.json"


def bl_to_three(v: Vector | tuple[float, float, float]) -> list[float]:
    return [round(float(v[0]), 5), round(float(v[2]), 5), round(float(-v[1]), 5)]


def clamp(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else hi if x > hi else x


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-8:
        return 0.0
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


MAT_CACHE: dict[str, bpy.types.Material] = {}


def get_mat(name: str, rgba: tuple[float, float, float, float], metallic: float = 0.0, roughness: float = 0.5) -> bpy.types.Material:
    if name in MAT_CACHE:
        return MAT_CACHE[name]
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
    MAT_CACHE[name] = mat
    return mat


def make_empty(name: str, local_pos: tuple[float, float, float] = (0.0, 0.0, 0.0), parent: bpy.types.Object | None = None) -> bpy.types.Object:
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = 0.04
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = local_pos
    return obj


def link_bmesh(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    local_pos: tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = smooth
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = local_pos
    return obj


# ---------------------------------------------------------------------------
# Reusable Anatomical & Sculptural BMesh Primitives
# ---------------------------------------------------------------------------

def add_lofted_tube(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    rings: list[tuple[Vector, float, float, float]],
    radial_segs: int = 20,
    cap_start: bool = True,
    cap_end: bool = True,
    profile_fn=None,
    u_repeat: float = 1.0,
    v_repeat: float = 1.0,
) -> None:
    vert_rings: list[list[bmesh.types.BMVert]] = []
    n_rings = len(rings)
    for ri, (c, rx, ry, twist) in enumerate(rings):
        t_v = ri / max(1, n_rings - 1)
        ring_verts: list[bmesh.types.BMVert] = []
        for si in range(radial_segs):
            phi = (si / radial_segs) * math.tau + twist
            sx, sy, dz = (1.0, 1.0, 0.0)
            if profile_fn is not None:
                sx, sy, dz = profile_fn(ri, t_v, phi)
            x = c.x + math.cos(phi) * rx * sx
            y = c.y + math.sin(phi) * ry * sy
            z = c.z + dz
            ring_verts.append(bm.verts.new((x, y, z)))
        vert_rings.append(ring_verts)

    for ri in range(n_rings - 1):
        v0 = (ri / max(1, n_rings - 1)) * v_repeat
        v1 = ((ri + 1) / max(1, n_rings - 1)) * v_repeat
        r0 = vert_rings[ri]
        r1 = vert_rings[ri + 1]
        for si in range(radial_segs):
            sn = (si + 1) % radial_segs
            u0 = (si / radial_segs) * u_repeat
            u1 = ((si + 1) / radial_segs) * u_repeat
            try:
                f = bm.faces.new((r0[si], r0[sn], r1[sn], r1[si]))
                for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass

    if cap_start and vert_rings:
        try:
            f = bm.faces.new(list(reversed(vert_rings[0])))
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, 0.0)
        except ValueError:
            pass
    if cap_end and vert_rings:
        try:
            f = bm.faces.new(vert_rings[-1])
            for loop in f.loops:
                loop[uv_layer].uv = (0.5, v_repeat)
        except ValueError:
            pass


def add_curved_plate(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    u_segs: int,
    v_segs: int,
    eval_fn,
    thickness: float = 0.006,
    u_scale: float = 1.0,
    v_scale: float = 1.0,
    v_offset: float = 0.0,
    bevel_edge: float = 0.12,
    cap_v_edges: bool = True,
) -> None:
    pts = [[eval_fn(iu / u_segs, iv / v_segs) for iu in range(u_segs + 1)] for iv in range(v_segs + 1)]
    nrms = []
    for iv in range(v_segs + 1):
        nrow = []
        for iu in range(u_segs + 1):
            tu = pts[iv][min(u_segs, iu + 1)] - pts[iv][max(0, iu - 1)]
            tv = pts[min(v_segs, iv + 1)][iu] - pts[max(0, iv - 1)][iu]
            n = tu.cross(tv)
            n = Vector((0.0, -1.0, 0.0)) if n.length < 1e-7 else n.normalized()
            nrow.append(n)
        nrms.append(nrow)

    front = []
    back = []
    for iv in range(v_segs + 1):
        v = iv / v_segs
        ef_v = 1.0 if bevel_edge <= 0.001 or not cap_v_edges else min(1.0, min(v, 1.0 - v) / bevel_edge)
        frow = []
        brow = []
        for iu in range(u_segs + 1):
            u = iu / u_segs
            ef_u = 1.0 if bevel_edge <= 0.001 else min(1.0, min(u, 1.0 - u) / bevel_edge)
            edge_w = min(ef_u, ef_v)
            n = nrms[iv][iu]
            p = pts[iv][iu]
            lift = thickness * 0.35 * smoothstep(0.0, 1.0, edge_w) if bevel_edge > 0.001 else thickness * 0.35
            frow.append(bm.verts.new(p + n * lift))
            brow.append(bm.verts.new(p - n * (thickness * 0.72)))
        front.append(frow)
        back.append(brow)

    for iv in range(v_segs):
        v0 = v_offset + (iv / v_segs) * v_scale
        v1 = v_offset + ((iv + 1) / v_segs) * v_scale
        for iu in range(u_segs):
            u0 = (iu / u_segs) * u_scale
            u1 = ((iu + 1) / u_segs) * u_scale
            try:
                f = bm.faces.new((front[iv][iu], front[iv][iu + 1], front[iv + 1][iu + 1], front[iv + 1][iu]))
                for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass
            try:
                fb = bm.faces.new((back[iv][iu], back[iv + 1][iu], back[iv + 1][iu + 1], back[iv][iu + 1]))
                for loop, uv_pt in zip(fb.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass

    if cap_v_edges:
        for iu in range(u_segs):
            for iv_e, flip in [(0, False), (v_segs, True)]:
                a, b, c, d = front[iv_e][iu], front[iv_e][iu + 1], back[iv_e][iu + 1], back[iv_e][iu]
                try:
                    f = bm.faces.new((a, d, c, b) if not flip else (a, b, c, d))
                    for loop in f.loops:
                        loop[uv_layer].uv = (iu / u_segs, 0.5)
                except ValueError:
                    pass
    for iv in range(v_segs):
        for iu_e, flip in [(0, True), (u_segs, False)]:
            a, b, c, d = front[iv][iu_e], front[iv + 1][iu_e], back[iv + 1][iu_e], back[iv][iu_e]
            try:
                f = bm.faces.new((a, d, c, b) if not flip else (a, b, c, d))
                for loop in f.loops:
                    loop[uv_layer].uv = (0.5, v_offset + (iv / v_segs) * v_scale)
            except ValueError:
                pass


def add_spline_tube(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    pts: list[Vector],
    radii: list[float],
    radial_segs: int = 8,
    cap: bool = True,
    oval_y: float = 1.0,
) -> None:
    n = len(pts)
    if n < 2:
        return
    rings = []
    prev_n = Vector((0.0, 0.0, 1.0))
    for i in range(n):
        t = (pts[1] - pts[0]) if i == 0 else (pts[-1] - pts[-2]) if i == n - 1 else (pts[i + 1] - pts[i - 1])
        t = Vector((0.0, 0.0, 1.0)) if t.length < 1e-6 else t.normalized()
        n_vec = prev_n - t * prev_n.dot(t)
        if n_vec.length < 1e-4:
            ref = Vector((1.0, 0.0, 0.0)) if abs(t.x) < 0.8 else Vector((0.0, 1.0, 0.0))
            n_vec = ref - t * ref.dot(t)
        n_vec.normalize()
        prev_n = n_vec
        b_vec = t.cross(n_vec).normalized()
        r = radii[i]
        rings.append([
            bm.verts.new(pts[i] + n_vec * (math.cos(s / radial_segs * math.tau) * r) + b_vec * (math.sin(s / radial_segs * math.tau) * r * oval_y))
            for s in range(radial_segs)
        ])

    for i in range(n - 1):
        v0, v1 = i / (n - 1), (i + 1) / (n - 1)
        for s in range(radial_segs):
            sn = (s + 1) % radial_segs
            u0, u1 = s / radial_segs, (s + 1) / radial_segs
            try:
                f = bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
                for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass
    if cap:
        for fv in [list(reversed(rings[0])), rings[-1]]:
            try:
                f = bm.faces.new(fv)
                for loop in f.loops:
                    loop[uv_layer].uv = (0.5, 0.5)
            except ValueError:
                pass


def add_uv_sphere(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    center: Vector,
    rx: float,
    ry: float,
    rz: float,
    segs: int = 12,
    rings: int = 8,
    rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    mat = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4() @ Matrix.Diagonal((rx, ry, rz, 1.0))
    ret = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0, matrix=mat)
    inv_m = mat.inverted()
    for v in ret["verts"]:
        for f in v.link_faces:
            for loop in f.loops:
                lv = inv_m @ loop.vert.co
                u = (math.atan2(lv.y, lv.x) / math.tau) + 0.5
                vv = (math.asin(clamp(lv.z, -1.0, 1.0)) / math.pi) + 0.5
                loop[uv_layer].uv = (u, vv)


def add_sculpted_scale_tile(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    origin: Vector,
    x_axis: Vector,
    y_axis: Vector,
    n_axis: Vector,
    width: float,
    length: float,
    thickness: float = 0.0052,
) -> None:
    v_levels = [0.0, 0.30, 0.68, 0.90, 1.0]
    w_mults = [0.80, 1.00, 0.94, 0.58, 0.12]
    u_fracs = [-1.0, -0.5, 0.0, 0.5, 1.0]

    front = []
    back = []
    for vf, wm in zip(v_levels, w_mults):
        frow = []
        brow = []
        for uf in u_fracs:
            px = uf * (width * 0.5) * wm
            py = vf * length
            keel = (1.0 - abs(uf)) * thickness * 0.90 * math.sin(vf * math.pi * 0.85 + 0.2)
            flare = thickness * 0.55 * (vf ** 1.4)
            p_base = origin + x_axis * px + y_axis * py
            frow.append(bm.verts.new(p_base + n_axis * (thickness * 0.55 + keel + flare)))
            brow.append(bm.verts.new(p_base + n_axis * (flare - thickness * 0.35)))
        front.append(frow)
        back.append(brow)

    for iv in range(len(v_levels) - 1):
        for iu in range(len(u_fracs) - 1):
            u0, u1 = (u_fracs[iu] + 1.0) * 0.5, (u_fracs[iu + 1] + 1.0) * 0.5
            v0, v1 = v_levels[iv], v_levels[iv + 1]
            try:
                f = bm.faces.new((front[iv][iu], front[iv][iu + 1], front[iv + 1][iu + 1], front[iv + 1][iu]))
                for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass
            try:
                fb = bm.faces.new((back[iv][iu], back[iv + 1][iu], back[iv + 1][iu + 1], back[iv][iu + 1]))
                for loop, uv_pt in zip(fb.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                    loop[uv_layer].uv = uv_pt
            except ValueError:
                pass


def add_hair_ribbon(
    bm: bmesh.types.BMesh,
    uv_layer: bmesh.types.BMLayerItem,
    pts: list[Vector],
    widths: list[float],
    normals: list[Vector],
    camber: float = 0.28,
    u_bounds: tuple[float, float] = (0.0, 1.0),
) -> None:
    """3-vertex V-cambered curved fur lock ribbon catching 3D chiaroscuro light (never flat stickers!)."""
    n = len(pts)
    if n < 2:
        return
    u0, u1 = u_bounds
    u_mid = 0.5 * (u0 + u1)
    rows = []
    for i in range(n):
        p = pts[i]
        tang = (pts[1] - pts[0]) if i == 0 else (pts[-1] - pts[-2]) if i == n - 1 else (pts[i + 1] - pts[i - 1])
        tang = Vector((0.0, 1.0, 0.0)) if tang.length < 1e-6 else tang.normalized()
        nrm = normals[i].normalized()
        side = tang.cross(nrm)
        if side.length < 1e-5:
            side = tang.cross(Vector((0.0, 0.0, 1.0)))
        if side.length < 1e-5:
            side = Vector((1.0, 0.0, 0.0))
        side.normalize()
        out_n = side.cross(tang).normalized()
        if out_n.dot(nrm) < 0:
            out_n = -out_n
        hw = widths[i] * 0.5
        rows.append((bm.verts.new(p - side * hw), bm.verts.new(p + out_n * (hw * camber)), bm.verts.new(p + side * hw)))

    for i in range(n - 1):
        v0, v1 = i / (n - 1), (i + 1) / (n - 1)
        l0, m0, r0 = rows[i]
        l1, m1, r1 = rows[i + 1]
        for quad, ua, ub in [((l0, m0, m1, l1), u0, u_mid), ((m0, r0, r1, m1), u_mid, u1)]:
            try:
                f = bm.faces.new(quad)
                for loop, uv_val in zip(f.loops, [(ua, v0), (ub, v0), (ub, v1), (ua, v1)]):
                    loop[uv_layer].uv = uv_val
            except ValueError:
                pass


# ---------------------------------------------------------------------------
# 1. True Fierce Macaque Warrior Head (`HEAD_MOLD` + Deep Brow + Continuous 2,000-Lock Wild Mane)
# ---------------------------------------------------------------------------

def build_macaque_head(head_pivot: bpy.types.Object, head_world_z: float) -> dict:
    bpy.ops.import_scene.gltf(filepath=str(IN_HEAD_GLB))
    head_obj = None
    for o in list(bpy.context.scene.objects):
        if o.name == "LeePerrySmith" or (o.type == "MESH" and "LeePerry" in o.name):
            head_obj = o
        elif o.type != "MESH" and o.name.startswith("Lee"):
            bpy.data.objects.remove(o, do_unlink=True)
    if head_obj is None:
        raise RuntimeError("LeePerrySmith mesh not found!")

    head_obj.name = "HEAD_MOLD"
    head_obj.data.name = "HEAD_MOLD"
    head_obj.location = (0.0, 0.0, 0.0)
    head_obj.rotation_euler = (0.0, 0.0, 0.0)
    head_obj.scale = (1.0, 1.0, 1.0)

    bm = bmesh.new()
    bm.from_mesh(head_obj.data)
    uv_layer = bm.loops.layers.uv.active

    zs = [v.co.z for v in bm.verts]
    raw_h = max(zs) - min(zs)
    raw_min_z = min(zs)
    # Heroic 7.3-head warrior head proportion (~14% larger than old pinhead!)
    scale = 0.466 / raw_h
    x_center_raw = -0.082
    z_offset_local = -0.198

    for v in bm.verts:
        v.co.x = (v.co.x - x_center_raw) * scale * 1.04
        v.co.y = v.co.y * scale + 0.008
        v.co.z = (v.co.z - raw_min_z) * scale * 0.96 + z_offset_local

    # Trim lower bust cleanly right under jawline so fur collar & scarf seal the neck with ZERO bare orange cylinder!
    to_del = [f for f in bm.faces if f.calc_center_median().z < -0.042]
    if to_del:
        bmesh.ops.delete(bm, geom=to_del, context="FACES")
    loose_v = [v for v in bm.verts if not v.link_faces]
    if loose_v:
        bmesh.ops.delete(bm, geom=loose_v, context="VERTS")

    def get_vert_uv(v: bmesh.types.BMVert) -> tuple[float, float]:
        if not v.link_loops:
            return (0.5, 0.5)
        n = len(v.link_loops)
        return (sum(l[uv_layer].uv.x for l in v.link_loops) / n, sum(l[uv_layer].uv.y for l in v.link_loops) / n)

    def find_uv_landmark(tu: float, tv: float) -> Vector:
        return min(bm.verts, key=lambda v: (get_vert_uv(v)[0] - tu) ** 2 + (get_vert_uv(v)[1] - tv) ** 2).co.copy()

    eye_r_in_0 = find_uv_landmark(0.453, 0.297)
    eye_l_in_0 = find_uv_landmark(0.547, 0.297)
    nose_0 = find_uv_landmark(0.500, 0.382)
    lips_0 = find_uv_landmark(0.500, 0.465)
    chin_0 = find_uv_landmark(0.500, 0.571)
    ear_r_0 = find_uv_landmark(0.246, 0.368)
    ear_l_0 = find_uv_landmark(0.754, 0.368)
    eye_z_0 = 0.5 * (eye_r_in_0.z + eye_l_in_0.z)
    brow_c_z = eye_z_0 + 0.0165

    # STRONG Authentic Sun Wukong Macaque Craniofacial Morphs (matching ref-04-macaque-face-eyes-macro.webp!)
    for v in bm.verts:
        p = v.co
        front_w = smoothstep(-0.036, -0.092, p.y)

        # 1. Heavy overhanging scowling supraorbital brow shelf + twin vertical glabella frown furrows!
        brow_dz = (p.z - brow_c_z) / 0.016
        brow_dx = (abs(p.x) - 0.028) / 0.044
        brow_w = math.exp(-(brow_dz * brow_dz + 0.46 * brow_dx * brow_dx)) * front_w
        glabella_w = math.exp(-((p.x / 0.018) ** 2 + ((p.z - (brow_c_z - 0.002)) / 0.015) ** 2)) * front_w
        frown_creases = math.sin(abs(p.x) * 320.0) * 0.0014 * glabella_w
        p.y -= 0.0185 * brow_w + 0.0110 * glabella_w + frown_creases
        p.z -= 0.0078 * glabella_w + 0.0044 * brow_w * smoothstep(0.062, 0.006, abs(p.x))

        # 2. Deeply recessed orbital sockets beneath brow shelf (natural overhanging brow shadow!)
        for ex in [-0.035, 0.035]:
            orb_w = math.exp(-(((p.x - ex) / 0.021) ** 2 + ((p.z - eye_z_0) / 0.014) ** 2)) * front_w
            p.y += 0.0068 * orb_w

        # 3. Shorter, broader primate nasal bridge + slightly upturned triangular monkey nose & flared nostrils
        radix_w = math.exp(-((p.x / 0.016) ** 2 + ((p.z - (nose_0.z + 0.020)) / 0.016) ** 2)) * front_w
        p.y += 0.0095 * radix_w
        tip_w = math.exp(-((p.x / 0.016) ** 2 + ((p.z - (nose_0.z - 0.002)) / 0.013) ** 2)) * front_w
        p.y += 0.0052 * tip_w
        p.z += 0.0058 * tip_w
        nostril_w = math.exp(-(((abs(p.x) - 0.014) / 0.014) ** 2 + ((p.z - (nose_0.z - 0.003)) / 0.012) ** 2)) * front_w
        if abs(p.x) > 0.002:
            p.x += math.copysign(0.0062 * nostril_w, p.x)
        p.z += 0.0042 * nostril_w

        # 4. Prominent convex weathered macaque upper-lip muzzle & firm serious straight warrior mouth
        muzzle_w = math.exp(-((p.x / 0.040) ** 2 + ((p.z - (lips_0.z + 0.011)) / 0.028) ** 2)) * smoothstep(-0.040, -0.095, p.y)
        p.y -= 0.0155 * muzzle_w
        lip_w = math.exp(-((p.x / 0.028) ** 2 + ((p.z - lips_0.z) / 0.010) ** 2)) * front_w
        p.y += 0.0038 * lip_w

        # 5. Broad high macaque cheekbones + compact tapered warrior jaw
        cheek_w = math.exp(-(((abs(p.x) - 0.056) / 0.026) ** 2 + ((p.z - (eye_z_0 - 0.020)) / 0.023) ** 2)) * smoothstep(-0.018, -0.082, p.y)
        p.x += math.copysign(0.0078 * cheek_w, p.x)
        p.y -= 0.0052 * cheek_w
        jaw_taper = smoothstep(lips_0.z + 0.014, chin_0.z - 0.014, p.z) * smoothstep(-0.018, -0.082, p.y)
        p.x *= 1.0 - 0.12 * jaw_taper

        # 6. Lower slightly sloped cranial forehead so wild hair sits low like a true macaque
        if p.z > brow_c_z + 0.018:
            fh = smoothstep(brow_c_z + 0.018, brow_c_z + 0.095, p.z)
            p.z -= 0.018 * fh
            p.y += 0.010 * fh * front_w

        # 7. Pointed macaque warrior ears
        for ear_ref, sgn in [(ear_r_0, -1.0), (ear_l_0, 1.0)]:
            ed = p - ear_ref
            if ed.length < 0.042 and (p.x * sgn) > 0.074:
                ew = math.exp(-((ed.x / 0.024) ** 2 + (ed.y / 0.026) ** 2 + (ed.z / 0.028) ** 2))
                upper_tip = smoothstep(ear_ref.z - 0.004, ear_ref.z + 0.024, p.z)
                p.x += sgn * (0.0125 * ew * upper_tip + 0.0042 * ew)
                p.z += 0.0150 * ew * upper_tip
                p.y += 0.0056 * ew * upper_tip

        if p.z < -0.022:
            nk = smoothstep(-0.022, -0.068, p.z)
            p.x *= 1.0 - 0.08 * nk
            p.y = p.y * (1.0 - 0.08 * nk) + 0.006 * nk

    # Surgical Almond Eyelid Surgery — FIERCE DEEP-SET WARRIOR GAZE (matches ref-04!)
    eye_r_in = find_uv_landmark(0.453, 0.297)
    eye_r_out = find_uv_landmark(0.398, 0.299)
    eye_l_in = find_uv_landmark(0.547, 0.297)
    eye_l_out = find_uv_landmark(0.602, 0.299)
    eye_z_mid = 0.5 * (eye_r_in.z + eye_l_in.z)

    eye_r_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_r_in.x + eye_r_out.x)) < 0.008 and abs(v.co.z - eye_z_mid) < 0.012],
        key=lambda v: v.co.y,
    ).co.copy()
    eye_l_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_l_in.x + eye_l_out.x)) < 0.008 and abs(v.co.z - eye_z_mid) < 0.012],
        key=lambda v: v.co.y,
    ).co.copy()

    eye_radius = 0.0115
    eye_front_y = 0.5 * (eye_r_front.y + eye_l_front.y)
    # Seat eyeballs deep inside orbital sockets beneath overhanging scowling brow (ZERO lower-sclera bulge!)
    eye_r_center = Vector((
        0.5 * (eye_r_in.x + eye_r_out.x) + 0.0010,
        eye_front_y + eye_radius + 0.0094,
        eye_z_mid + 0.0001,
    ))
    eye_l_center = Vector((
        0.5 * (eye_l_in.x + eye_l_out.x) - 0.0010,
        eye_front_y + eye_radius + 0.0094,
        eye_z_mid + 0.0001,
    ))

    for rad_x, rad_z in [(0.025, 0.018), (0.019, 0.014)]:
        eye_edges = {
            e for f in bm.faces
            if (
                (abs(f.calc_center_median().x - eye_r_center.x) < rad_x and abs(f.calc_center_median().z - eye_r_center.z) < rad_z and f.calc_center_median().y < eye_r_center.y + 0.006)
                or (abs(f.calc_center_median().x - eye_l_center.x) < rad_x and abs(f.calc_center_median().z - eye_l_center.z) < rad_z and f.calc_center_median().y < eye_l_center.y + 0.006)
            )
            for e in f.edges
        }
        if eye_edges:
            bmesh.ops.subdivide_edges(bm, edges=list(eye_edges), cuts=1, use_grid_fill=True, smooth=0.35)

    eye_configs = [
        ("R", eye_r_center, eye_r_in, eye_r_out, 0.398, 0.453, -1.0),
        ("L", eye_l_center, eye_l_in, eye_l_out, 0.547, 0.602, +1.0),
    ]

    # Fierce balanced warrior almond aperture matching ref-04: upper lid hooded (+3.8mm), lower lid snug (-1.9mm -> ZERO bulging white sclera!)
    def eval_almond_rim(center: Vector, half_w: float, side_sgn: float, t_norm: float, is_upper: bool) -> Vector:
        x = center.x + side_sgn * t_norm * half_w
        arch_base = math.cos(clamp(t_norm, -1.0, 1.0) * math.pi * 0.5)
        corner_tilt = -0.0005 + 0.0018 * (0.5 * (t_norm + 1.0))
        if is_upper:
            t_shift = clamp((t_norm + 0.08) / 1.08 if t_norm > -0.08 else (t_norm + 0.08) / 0.92, -1.0, 1.0)
            arch = math.cos(t_shift * math.pi * 0.5) ** 1.15
            z = center.z + corner_tilt + 0.0038 * arch
        else:
            arch = arch_base ** 1.15
            z = center.z + corner_tilt - 0.0019 * arch
        dx, dz = x - center.x, z - center.z
        r_surf = eye_radius + 0.0010
        y = center.y - math.sqrt(max(0.00001, r_surf * r_surf - dx * dx - dz * dz))
        return Vector((x, y, z))

    almond_curves = {"R": {"upper": [], "lower": []}, "L": {"upper": [], "lower": []}}
    for side, center, inner_c, outer_c, _umin, _umax, side_sgn in eye_configs:
        half_w = min(0.0142, 0.49 * abs(outer_c.x - inner_c.x))
        for k in range(25):
            tn = -1.0 + (k / 24.0) * 2.0
            almond_curves[side]["upper"].append(eval_almond_rim(center, half_w, side_sgn, tn, True))
            almond_curves[side]["lower"].append(eval_almond_rim(center, half_w, side_sgn, tn, False))

    slit_v = 0.2965
    for side, center, inner_c, outer_c, u_min, u_max, side_sgn in eye_configs:
        half_w = min(0.0142, 0.49 * abs(outer_c.x - inner_c.x))
        for v in bm.verts:
            dx, dz = v.co.x - center.x, v.co.z - center.z
            if abs(dx) > 0.028 or abs(dz) > 0.020 or v.co.y > center.y + 0.015:
                continue
            u, vv = get_vert_uv(v)
            if u < u_min - 0.020 or u > u_max + 0.020 or vv < 0.258 or vv > 0.334:
                continue
            t_signed = (dx * side_sgn) / max(half_w * 1.02, 0.012)
            if abs(t_signed) >= 1.25:
                continue
            horiz_env = math.cos(clamp(abs(t_signed), 0.0, 1.0) * math.pi * 0.5) ** 1.30
            p_up = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), True)
            p_lo = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), False)

            in_slit = abs(vv - slit_v) < 0.0044 and abs(t_signed) < 0.90
            is_deep = v.co.y > center.y - eye_radius * 0.38 and abs(t_signed) < 0.90 and abs(dz) < eye_radius * 0.90
            if in_slit or is_deep:
                recess_w = smoothstep(0.92, 0.45, abs(t_signed))
                target_y = center.y + 0.0048
                if v.co.y < target_y:
                    v.co.y += (target_y - v.co.y) * max(0.80, recess_w)
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0019:
                    v.co = center + rel.normalized() * (eye_radius + 0.0019)
                continue

            if vv < slit_v:
                dv_up = slit_v - vv
                vert_env = smoothstep(0.030, 0.003, dv_up)
                v.co.z += max(0.0004, (p_up.z - (center.z - 0.0012))) * vert_env * horiz_env
                crease = math.exp(-((dv_up - 0.014) / 0.005) ** 2) * horiz_env
                v.co.y += 0.0020 * crease
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0012:
                    v.co = center + rel.normalized() * (eye_radius + 0.0012)
            else:
                dv_dn = vv - slit_v
                vert_env = smoothstep(0.026, 0.002, dv_dn)
                v.co.z += (p_lo.z - v.co.z) * vert_env * horiz_env * 0.90
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0011:
                    v.co = center + rel.normalized() * (eye_radius + 0.0011)

    lid_verts = [
        v for _s, center, *_ in eye_configs
        for v in bm.verts
        if abs(v.co.x - center.x) < 0.020 and abs(v.co.z - center.z) < 0.014 and (v.co.y - center.y) < -0.001
    ]
    for _ in range(4):
        if lid_verts:
            bmesh.ops.smooth_vert(bm, verts=lid_verts, factor=0.30, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        for _s, center, *_ in eye_configs:
            safe_r = eye_radius + 0.0010
            for v in bm.verts:
                rel = v.co - center
                if 1e-5 < rel.length < safe_r:
                    if rel.y < -eye_radius * 0.22 and math.hypot(rel.x, rel.z) < eye_radius * 0.58:
                        v.co.y = center.y + 0.0044
                    else:
                        v.co = center + rel.normalized() * safe_r

    bm.normal_update()
    bm.to_mesh(head_obj.data)
    head_obj.data.materials.clear()
    head_obj.data.materials.append(get_mat("mat_macaque_skin", (0.34, 0.22, 0.16, 1.0), 0.0, 0.56))
    for p in head_obj.data.polygons:
        p.use_smooth = True
    head_obj.parent = head_pivot

    # Recessed Dark Umber Eyelid Rims (ZERO protruding orange under-eye rings!) & Dark Lashes
    bm_mrg = bmesh.new()
    uv_mrg = bm_mrg.loops.layers.uv.new("UVMap")
    bm_lash = bmesh.new()
    uv_lash = bm_lash.loops.layers.uv.new("UVMap")
    for side, center, _in, _out, _umin, _umax, side_sgn in eye_configs:
        for is_up in [True, False]:
            curve = almond_curves[side]["upper" if is_up else "lower"]
            n_pts = len(curve)
            # Thin recessed eyelid rim tucked tightly along eyeball perimeter (zero puffy outer ring!)
            prof = [(-0.0009, 0.0001), (-0.0003, 0.00045), (0.0002, 0.00040), (0.0005, 0.0001)]
            rows_m = []
            for k, pt in enumerate(curve):
                taper = math.sin((k / (n_pts - 1)) * math.pi) ** 0.55
                rad_out = (pt - center).normalized()
                vert_dir = Vector((0.0, 0.0, 1.0 if is_up else -1.0))
                rows_m.append([bm_mrg.verts.new(pt + rad_out * (dr * taper) + vert_dir * (dz * taper)) for dr, dz in prof])
            for k in range(n_pts - 1):
                u0, u1 = k / (n_pts - 1), (k + 1) / (n_pts - 1)
                for j in range(len(prof) - 1):
                    v0, v1 = j / (len(prof) - 1), (j + 1) / (len(prof) - 1)
                    try:
                        f = bm_mrg.faces.new((rows_m[k][j], rows_m[k + 1][j], rows_m[k + 1][j + 1], rows_m[k][j + 1]))
                        for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                            loop[uv_mrg].uv = uv_pt
                    except ValueError:
                        pass
            if is_up:
                for li in range(20):
                    tf = 0.10 + (li / 19.0) * 0.80
                    idx_f = tf * (n_pts - 1)
                    i0 = min(n_pts - 2, int(idx_f))
                    base_p = curve[i0].lerp(curve[i0 + 1], idx_f - i0)
                    lash_len = 0.0036 * (0.65 + 0.50 * math.sin(tf * math.pi))
                    out_dir = Vector((side_sgn * (tf - 0.35) * 0.28, -0.94, 0.16)).normalized()
                    add_spline_tube(bm_lash, uv_lash, [
                        base_p + Vector((0, 0.0004, 0.0002)),
                        base_p + out_dir * (lash_len * 0.5),
                        base_p + out_dir * lash_len + Vector((0, 0, 0.0006)),
                    ], [0.00032, 0.00022, 0.00008], 4)

    link_bmesh("Eyelid_Margins", bm_mrg, get_mat("mat_eyelid_margin", (0.10, 0.05, 0.04, 1.0)), parent=head_pivot)
    link_bmesh("Hair_Lashes", bm_lash, get_mat("mat_lashes", (0.04, 0.02, 0.01, 1.0)), parent=head_pivot)

    # -----------------------------------------------------------------------
    # C. Full-Coverage Textured Dark Fur Base-Layer + ~3,400 Fine Slender Organic Fur Locks
    #    ZERO bald back-of-head ring, ZERO bald temples, ZERO coarse pale-grey cardboard triangles!
    # -----------------------------------------------------------------------
    bvh = BVHTree.FromBMesh(bm)
    rng = random.Random(20260179)
    crown_pt = max(bm.verts, key=lambda v: v.co.z).co.copy()
    skull_c = Vector((0.0, 0.006, crown_pt.z - 0.095))

    def project(pt: Vector) -> tuple[Vector, Vector]:
        loc, nrm, _, _ = bvh.find_nearest(pt)
        return (pt.copy(), Vector((0, 0, 1))) if loc is None else (loc.copy(), nrm.normalized())

    # Full-coverage dark fur under-cap wrapping ENTIRE scalp, low forehead, temples, outer cheeks, jawline, chin & full back occiput/nape!
    bm_cap = bmesh.new()
    uv_cap = bm_cap.loops.layers.uv.new("UVMap")
    cap_u, cap_v = 48, 24
    cap_verts = []
    for iv in range(cap_v + 1):
        tv = iv / cap_v
        el = math.radians(89.0 - tv * 164.0)  # +89° crown apex all the way down to -75° deep rear neck/jaw!
        row = []
        for iu in range(cap_u):
            az = (iu / cap_u) * math.tau - math.pi
            abs_az = abs(math.degrees(az))
            el_adj = el
            if abs_az < 26.0:
                # Low macaque hairline directly above heavy overhanging brows!
                min_el = math.radians(6.5 - (abs_az / 26.0) * 6.0)
                el_adj = max(el, min_el)
            elif abs_az < 62.0:
                # Sweep tightly down across temples & outer cheek toward jaw (ZERO bare temple gap!)
                min_el = math.radians(0.5 - ((abs_az - 26.0) / 36.0) * 64.0)
                el_adj = max(el, min_el)
            d = Vector((math.sin(az) * math.cos(el_adj), -math.cos(az) * math.cos(el_adj), math.sin(el_adj)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + d * 0.28, -d, 0.40)
            hit, nrm = project(skull_c + d * 0.13) if hit is None else (hit, nrm.normalized())
            proud = 0.0014 if (abs_az < 42.0 and math.degrees(el_adj) < 16.0) else 0.0024
            row.append(bm_cap.verts.new(hit + nrm * proud))
        cap_verts.append(row)
    for iv in range(cap_v):
        v0, v1 = iv / cap_v, (iv + 1) / cap_v
        for iu in range(cap_u):
            iun = (iu + 1) % cap_u
            u0, u1 = iu / cap_u, (iu + 1) / cap_u
            try:
                f = bm_cap.faces.new((cap_verts[iv][iu], cap_verts[iv][iun], cap_verts[iv + 1][iun], cap_verts[iv + 1][iu]))
                for loop, uv_pt in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_cap].uv = uv_pt
            except ValueError:
                pass

    # Lower jaw & chin dark fur under-base so zero bald skin can ever peek through the beard!
    for s_row in range(8):
        for s_col in range(14):
            pass  # Covered cleanly by dense multi-row beard & throat fur + fur-shaded neck base below!
    link_bmesh("Fur_Scalp_Cap", bm_cap, get_mat("mat_fur_scalp_cap", (0.09, 0.05, 0.03, 1.0)), parent=head_pivot)

    bm_fur = bmesh.new()
    uv_fur = bm_fur.loops.layers.uv.new("UVMap")

    def spawn_fur_lock(
        root_p: Vector,
        surf_n: Vector,
        guide_dir: Vector,
        length: float,
        base_width: float,
        loft_out: float,
        segs: int = 4,
        camber: float = 0.26,
        curl: float = 0.0032,
        hug_surface: bool = True,
    ) -> None:
        n = surf_n.normalized()
        g = guide_dir.normalized()
        tang = g - n * (g.dot(n) * (0.72 if hug_surface else 0.28))
        tang = g if tang.length < 1e-4 else tang.normalized()

        pts, nrms, widths = [], [], []
        phase = rng.uniform(0.0, math.tau)
        cur = root_p.copy()
        step_l = length / (segs - 1)

        for i in range(segs):
            t = i / (segs - 1)
            if hug_surface and i > 0:
                sp, sn = project(cur)
                base_p = sp.lerp(cur, 0.30 + 0.52 * t)
                n_loc = sn
            else:
                base_p = cur
                n_loc = n
            side_v = tang.cross(n_loc)
            side_v = Vector((1, 0, 0)) if side_v.length < 1e-4 else side_v.normalized()
            embed = -0.0014 * (1.0 - smoothstep(0.0, 0.24, t))
            loft = loft_out * (t ** 1.18)
            wave = math.sin(t * math.pi * 1.6 + phase) * curl * t
            pts.append(base_p + n_loc * (embed + loft) + side_v * wave)
            nrms.append(n_loc)
            w_t = (1.0 - 0.80 * (t ** 1.15)) * (0.90 + 0.16 * math.sin(t * math.pi))
            widths.append(base_width * max(0.12, w_t))
            cur = base_p + tang * step_l

        add_hair_ribbon(bm_fur, uv_fur, pts, widths, nrms, camber=camber)

    # Tier A: Dense Fine Slender Swept-Up Wild Macaque Crown Mane & Complete Rear Occiput/Nape (~1,400 locks!)
    for el_deg, count, l_r, w_r, loft_r, hug in [
        (82, 48, (0.048, 0.074), (0.0075, 0.0110), (0.014, 0.024), False),
        (70, 72, (0.056, 0.088), (0.0075, 0.0115), (0.016, 0.028), False),
        (58, 90, (0.058, 0.092), (0.0075, 0.0115), (0.015, 0.026), False),
        (46, 102, (0.056, 0.088), (0.0075, 0.0115), (0.013, 0.024), False),
        (34, 108, (0.054, 0.082), (0.0075, 0.0115), (0.011, 0.020), True),
        (22, 112, (0.050, 0.076), (0.0075, 0.0115), (0.010, 0.018), True),
        (10, 106, (0.046, 0.072), (0.0075, 0.0115), (0.008, 0.016), True),
        (-2, 98, (0.046, 0.070), (0.0080, 0.0120), (0.007, 0.014), True),
        (-16, 88, (0.048, 0.072), (0.0085, 0.0125), (0.007, 0.014), True),
        (-30, 80, (0.048, 0.074), (0.0085, 0.0125), (0.006, 0.013), True),
        (-44, 72, (0.048, 0.072), (0.0085, 0.0125), (0.006, 0.012), True),
        (-58, 60, (0.046, 0.068), (0.0085, 0.0120), (0.005, 0.011), True),
    ]:
        for j in range(count):
            az_deg = -180.0 + (j + rng.uniform(-0.35, 0.35)) * (360.0 / count)
            abs_az = abs(az_deg)
            if abs_az < 32 and el_deg < 10:
                continue
            if abs_az < 48 and el_deg < -6:
                continue
            az = math.radians(az_deg)
            el = math.radians(el_deg + rng.uniform(-2.5, 2.5))
            dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.27, -dir0, 0.38)
            if hit is None:
                continue
            nrm = nrm.normalized()
            if abs(hit.x) > 0.086 and -0.024 < hit.y < 0.028 and hit.z < eye_z_mid + 0.016:
                continue
            if el_deg >= 10 and abs_az < 118:
                # Iconic flame-like wild Sun Wukong crown mane sweeping UP and BACK around crown!
                guide = Vector((math.sin(az) * 0.56, 0.42, 0.82 + rng.uniform(-0.16, 0.16)))
            elif el_deg >= 38:
                # Rear upper crown hair sweeps smoothly up-and-back over rear skull (seals back of crown!)
                guide = Vector((math.sin(az) * 0.32, 0.52, -0.42 if el_deg < 52 else 0.44))
            else:
                # Full overlapping downward-sweeping rear & side occipital nape locks (ZERO bald ring on back!)
                guide = Vector((math.sin(az) * 0.24, 0.26, -0.94))
            spawn_fur_lock(
                hit, nrm, guide,
                length=rng.uniform(*l_r),
                base_width=rng.uniform(*w_r),
                loft_out=rng.uniform(*loft_r),
                segs=4, camber=0.26, curl=0.0034, hug_surface=hug,
            )

    # Tier A2: Fine Short Transitional Forehead & Full Temple Bridge Fur (100% SEALS bare peach temple patches!)
    for k in range(104):
        az_deg = -84.0 + (k / 103.0) * 168.0 + rng.uniform(-1.2, 1.2)
        abs_az = abs(az_deg)
        el_list = [6.0, 11.0, 17.0] if abs_az < 28.0 else [-12.0, -5.0, 2.0, 9.0, 16.0]
        for el_deg in el_list:
            az, el = math.radians(az_deg), math.radians(el_deg + rng.uniform(-1.5, 1.5))
            dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.26, -dir0, 0.36)
            if hit is None:
                continue
            is_inner_edge = (abs_az < 32.0 and el_deg <= 9.0) or (28.0 <= abs_az < 42.0 and el_deg <= 2.0)
            if abs_az < 28.0:
                guide = Vector((math.sin(az) * 0.45, 0.38, 0.86))
            else:
                guide = Vector((math.sin(az) * 0.90, 0.44, 0.20 if el_deg > 3 else -0.32))
            spawn_fur_lock(
                hit, nrm.normalized(), guide,
                length=rng.uniform(0.016, 0.028) if is_inner_edge else rng.uniform(0.032, 0.054),
                base_width=rng.uniform(0.0046, 0.0072) if is_inner_edge else rng.uniform(0.0064, 0.0096),
                loft_out=rng.uniform(0.002, 0.005) if is_inner_edge else rng.uniform(0.006, 0.014),
                segs=4, camber=0.22, curl=0.0020, hug_surface=is_inner_edge,
            )

    # Tier B: Organic Curved Sweeping Macaque Eyebrow Fur embedded cleanly into brow skin & fanning into temples (ZERO floating rectangular strips!)
    for side_sgn in [-1.0, 1.0]:
        for row_b in [0, 1]:
            for k in range(36):
                t = k / 35.0
                bx = side_sgn * (0.008 + t * 0.068 + rng.uniform(-0.002, 0.002))
                bz = (brow_c_z - 0.004 + row_b * 0.0030) + 0.012 * t - 0.004 * (t * t) + rng.uniform(-0.0018, 0.0018)
                hit, nrm, _, _ = bvh.ray_cast(Vector((bx, -0.17, bz)), Vector((0.0, 1.0, 0.0)), 0.16)
                if hit is None:
                    continue
                # Fan hairs organically upward at glabella and sweeping outward-and-up into the temple mane!
                guide = Vector((side_sgn * (0.62 + 0.36 * t), 0.36, 0.58 - 0.16 * t))
                spawn_fur_lock(
                    hit - nrm.normalized() * 0.0016, nrm.normalized(), guide,
                    length=rng.uniform(0.011, 0.022) * (0.60 + 0.85 * t),
                    base_width=rng.uniform(0.0032, 0.0052),
                    loft_out=rng.uniform(0.0010, 0.0032) * (0.5 + 0.8 * t),
                    segs=4, camber=0.18, curl=0.0012, hug_surface=True,
                )

    # Tier C: Fine Lush Radially-Fanning Macaque Cheek Ruffs & Sideburns (bridging seamlessly into temples & jaw!)
    for side_sgn in [-1.0, 1.0]:
        for row_i in range(11):
            for col_i in range(34):
                u_t = col_i / 33.0  # 0 = upper temple/brow-tail -> 1 = lower jaw/chin
                v_t = row_i / 10.0  # 0 = inner muzzle transition -> 1 = outer wild flaring ruff
                inner_x = 0.024 + 0.018 * math.sin((1.0 - u_t) * math.pi * 0.78) + 0.008 * (1.0 - u_t)
                outer_x = 0.078 + 0.018 * math.sin(u_t * math.pi * 0.85)
                x = side_sgn * (inner_x + (outer_x - inner_x) * v_t + rng.uniform(-0.0025, 0.0025))
                z = (eye_z_mid + 0.026) + ((chin_0.z - 0.012) - (eye_z_mid + 0.026)) * u_t + rng.uniform(-0.003, 0.003)
                if abs(x) < 0.036 and z > lips_0.z - 0.006:
                    continue
                if abs(x) < 0.056 and z > eye_z_mid - 0.010:
                    continue
                ray_o = Vector((x + side_sgn * 0.060, -0.17, z))
                ray_d = Vector((-side_sgn * 0.34, 0.94, 0.0)).normalized()
                hit, nrm, _, _ = bvh.ray_cast(ray_o, ray_d, 0.24)
                if hit is None or hit.y > 0.036:
                    continue
                is_inner = (v_t < 0.28)
                flare_x = side_sgn * (0.78 - 0.46 * u_t + 0.24 * v_t)
                guide = Vector((flare_x, 0.32 + 0.20 * v_t, -0.66 - 0.32 * u_t))
                spawn_fur_lock(
                    hit, nrm.normalized(), guide,
                    length=(rng.uniform(0.014, 0.026) if is_inner else rng.uniform(0.028, 0.050)) * (0.78 + 0.48 * v_t),
                    base_width=rng.uniform(0.0042, 0.0068) if is_inner else rng.uniform(0.0060, 0.0092),
                    loft_out=(rng.uniform(0.002, 0.005) if is_inner else rng.uniform(0.006, 0.015)) * (0.65 + 0.55 * v_t),
                    segs=4, camber=0.24, curl=0.0022, hug_surface=(v_t < 0.44),
                )

    # Tier D: Integrated Fine Layered Chin, Jaw & Throat Beard with staggered organic roots (ZERO sharp horizontal cutoff!)
    for row_i in range(9):
        for col_i in range(40):
            t_x = (col_i / 39.0) * 2.0 - 1.0
            t_r = row_i / 8.0
            x = t_x * (0.064 - 0.010 * t_r) + rng.uniform(-0.0025, 0.0025)
            z = (lips_0.z - 0.008) - t_r * 0.050 + (abs(t_x) ** 1.35) * 0.020 + rng.uniform(-0.0055, 0.0055)
            hit, nrm, _, _ = bvh.ray_cast(Vector((x, -0.16, z)), Vector((-t_x * 0.24, 0.95, 0.14)).normalized(), 0.22)
            if hit is None:
                continue
            cw = 1.0 - abs(t_x)
            is_lip_edge = (row_i <= 1)
            guide = Vector((t_x * 0.16, 0.14 + 0.16 * t_r, -0.96))
            spawn_fur_lock(
                hit - nrm.normalized() * (0.0012 if is_lip_edge else 0.0), nrm.normalized(), guide,
                length=(rng.uniform(0.012, 0.022) if is_lip_edge else rng.uniform(0.024, 0.048)) * (0.70 + 0.54 * cw),
                base_width=rng.uniform(0.0038, 0.0062) if is_lip_edge else rng.uniform(0.0056, 0.0088),
                loft_out=rng.uniform(0.0018, 0.0045) if is_lip_edge else rng.uniform(0.0042, 0.011),
                segs=4, camber=0.22, curl=0.0020, hug_surface=(row_i <= 2),
            )

    link_bmesh("FUR_CARDS", bm_fur, get_mat("mat_wukong_fur", (0.28, 0.18, 0.10, 1.0)), parent=head_pivot)
    bm.free()

    return {
        "eyeRadiusM": eye_radius,
        "eyeL_local": bl_to_three(eye_l_center),
        "eyeR_local": bl_to_three(eye_r_center),
        "eyeL_world": bl_to_three(eye_l_center + Vector((0.0, 0.0, head_world_z))),
        "eyeR_world": bl_to_three(eye_r_center + Vector((0.0, 0.0, head_world_z))),
        "crownTop_local": bl_to_three(crown_pt),
        "crownTop_world_y": round(float(crown_pt.z + head_world_z), 4),
    }


# ---------------------------------------------------------------------------
# 2. Cluster 1: Tightly Nested `CROWN_PHOENIX` + Graceful Sweeping S-Curved Plumes (`PLUME_L/R`)
# ---------------------------------------------------------------------------

def build_phoenix_crown_and_plumes(head_pivot: bpy.types.Object) -> tuple[bpy.types.Object, list[str], list[str]]:
    """
    Phoenix-Wing Purple-Gold Crown (`凤翅紫金冠`) seated snugly into the wild fur mane
    + single-arch smooth cubic Bezier feathered Reeve's pheasant tail plumes (`~0.88m` arc,
    strictly monotonic outward & backward sweep — ZERO hairpin kink!).
    """
    crown_root = make_empty("CROWN_PHOENIX", local_pos=(0.0, 0.014, 0.194), parent=head_pivot)

    bm_gold = bmesh.new()
    uv_gold = bm_gold.loops.layers.uv.new("UVMap")
    bm_purple = bmesh.new()
    uv_purple = bm_purple.loops.layers.uv.new("UVMap")
    bm_turq = bmesh.new()
    uv_turq = bm_turq.loops.layers.uv.new("UVMap")

    # 1) Compact Regal Purple-Gold Topknot Crown hugging the fur mane tightly!
    tower_profile = [
        (-0.016, 0.060, 0.064),
        (0.008, 0.052, 0.056),
        (0.036, 0.048, 0.052),
        (0.064, 0.055, 0.058),
        (0.090, 0.054, 0.056),
        (0.108, 0.042, 0.044),
        (0.120, 0.026, 0.028),
    ]
    t_rings = [(Vector((0.0, 0.008, z)), rx, ry, 0.0) for z, rx, ry in tower_profile]
    add_lofted_tube(
        bm_purple, uv_purple, t_rings, radial_segs=28, cap_start=True, cap_end=True,
        profile_fn=lambda ri, tv, phi: (1.0 + 0.07 * math.cos(phi * 8.0), 1.0 + 0.07 * math.cos(phi * 8.0), 0.0),
        u_repeat=2.0, v_repeat=1.5,
    )

    bezel_pts = [Vector((math.cos(k / 28.0 * math.tau) * 0.062, 0.008 + math.sin(k / 28.0 * math.tau) * 0.065, 0.000)) for k in range(29)]
    add_spline_tube(bm_gold, uv_gold, bezel_pts, [0.0085] * len(bezel_pts), 8, cap=False)

    for i in range(8):
        ang = (i / 8.0) * math.tau
        rib_pts, rib_rads = [], []
        for k in range(9):
            t = k / 8.0
            rad = 0.054 + 0.012 * math.sin(t * math.pi * 0.9)
            z = 0.000 + t * 0.118
            rib_pts.append(Vector((math.cos(ang) * rad, 0.008 + math.sin(ang) * (rad * 1.04), z)))
            rib_rads.append(0.0048 * (1.0 - 0.30 * t))
        add_spline_tube(bm_gold, uv_gold, rib_pts, rib_rads, 6)
        # Small flush recessed emerald cloisonne stud inside gold bezel ring
        stud_p = Vector((math.cos(ang) * 0.056, 0.008 + math.sin(ang) * 0.059, 0.052))
        add_uv_sphere(bm_gold, uv_gold, stud_p, 0.0056, 0.0040, 0.0072, 8, 6)
        add_uv_sphere(bm_turq, uv_turq, stud_p + Vector((math.cos(ang) * 0.0018, math.sin(ang) * 0.0018, 0.0)), 0.0036, 0.0030, 0.0048, 8, 6)

    # Central sculpted phoenix crest finial with flush inlaid emerald cabochon
    add_curved_plate(
        bm_gold, uv_gold, 10, 8,
        lambda u, v: Vector((
            (u - 0.5) * 0.060 * (1.0 - 0.62 * (v ** 1.4)),
            -0.052 - 0.012 * math.sin(v * math.pi),
            0.002 + v * 0.120,
        )),
        thickness=0.006, u_scale=0.9, v_scale=1.2,
    )
    add_uv_sphere(bm_gold, uv_gold, Vector((0.0, -0.063, 0.064)), 0.0082, 0.0052, 0.0112, 10, 8)
    add_uv_sphere(bm_turq, uv_turq, Vector((0.0, -0.066, 0.064)), 0.0052, 0.0034, 0.0078, 10, 8)

    # 2) Twin Sweeping Sculpted Golden Phoenix Wings (`凤翅`) embracing the temples gracefully
    for sgn in [-1.0, 1.0]:
        for scale_w, z_off, sweep_y in [(1.0, 0.020, 0.008), (0.76, 0.006, 0.022)]:
            def eval_wing(u: float, v: float, s=sgn, sw=scale_w, zo=z_off, sy=sweep_y) -> Vector:
                x = s * (0.050 + u * 0.114 * sw + 0.016 * math.sin(v * math.pi) * u)
                y = sy + 0.038 * (u ** 1.3) - 0.016 * math.sin(v * math.pi)
                scallop = 0.007 * math.sin(v * math.pi * 5.0) * (u ** 1.5)
                z = zo + u * 0.064 * sw + (v - 0.35) * (0.052 * sw * (0.55 + 0.55 * math.sin(u * math.pi * 0.85))) + scallop
                return Vector((x, y, z))
            add_curved_plate(bm_gold, uv_gold, 10, 8, eval_wing, thickness=0.005, u_scale=1.0, v_scale=1.0)

        # Curved backward-sweeping plume sockets
        add_spline_tube(bm_gold, uv_gold, [
            Vector((sgn * 0.022, 0.016, 0.094)),
            Vector((sgn * 0.030, 0.026, 0.122)),
            Vector((sgn * 0.040, 0.040, 0.146)),
        ], [0.0095, 0.0080, 0.0064], 8)

    link_bmesh("Crown_Gold_Filigree", bm_gold, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.94, 0.28), parent=crown_root)
    link_bmesh("Crown_Purple_Gold", bm_purple, get_mat("mat_purple_gold", (0.30, 0.16, 0.14, 1.0), 0.90, 0.30), parent=crown_root)
    link_bmesh("Crown_Turquoise_Inlay", bm_turq, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=crown_root)

    # 3) Single Smooth Continuous Cubic Bezier Arched Plumes (`PLUME_L_0..4` & `PLUME_R_0..4`, ~0.88m arc!)
    #    Strictly monotonic outward (dx/dt > 0) and backward (dy/dt > 0) sweeping arch — ZERO hairpin kink!
    plume_l_names: list[str] = []
    plume_r_names: list[str] = []
    plume_mat = get_mat("mat_phoenix_plume", (0.48, 0.24, 0.09, 1.0), 0.06, 0.42)

    for side_name, sgn, name_list in [("L", 1.0, plume_l_names), ("R", -1.0, plume_r_names)]:
        total_segs = 5
        sub_steps = 12

        p0 = Vector((sgn * 0.040, 0.040, 0.144))
        p1 = Vector((sgn * 0.150, 0.145, 0.425))
        p2 = Vector((sgn * 0.365, 0.355, 0.485))
        p3 = Vector((sgn * 0.565, 0.595, 0.285))

        def eval_plume_spine(t: float, a=p0, b=p1, c=p2, d=p3) -> Vector:
            u = 1.0 - t
            return (
                a * (u * u * u)
                + b * (3.0 * u * u * t)
                + c * (3.0 * u * t * t)
                + d * (t * t * t)
            )

        parent_node = crown_root
        prev_pivot = eval_plume_spine(0.0)

        for seg_i in range(total_segs):
            t_start = seg_i / total_segs
            t_end = (seg_i + 1) / total_segs
            seg_pivot = eval_plume_spine(t_start)
            rel_loc = seg_pivot if seg_i == 0 else (seg_pivot - prev_pivot)
            node_name = f"PLUME_{side_name}_{seg_i}"
            seg_node = make_empty(node_name, (rel_loc.x, rel_loc.y, rel_loc.z), parent=parent_node)
            name_list.append(node_name)

            bm_p = bmesh.new()
            uv_p = bm_p.loops.layers.uv.new("UVMap")
            rows_p = []
            for k in range(sub_steps + 1):
                t_g = t_start + (k / sub_steps) * (t_end - t_start)
                pt = eval_plume_spine(t_g) - seg_pivot
                pt_next = eval_plume_spine(min(1.0, t_g + 0.008)) - seg_pivot
                tang = pt_next - pt
                tang = Vector((0, 0.6, 0.8)).normalized() if tang.length < 1e-6 else tang.normalized()
                # Gentle aerodynamic twist facing slightly forward-and-up so eye-bar striping reads cleanly!
                twist_a = sgn * (0.16 + 0.34 * t_g)
                ref_face = Vector((math.sin(twist_a), -math.cos(twist_a), 0.28)).normalized()
                side_w = tang.cross(ref_face)
                side_w = Vector((1, 0, 0)) if side_w.length < 1e-4 else side_w.normalized()
                face_n = side_w.cross(tang).normalized()
                # Graceful tapered pheasant tail feather vane (slender stem -> rich mid-vane -> fine whip tip!)
                half_w = 0.005 + 0.024 * (math.sin(math.pow(t_g, 0.72) * math.pi) ** 0.82) * (1.0 - 0.20 * t_g)
                camber_h = half_w * 0.22
                rows_p.append((t_g, [
                    bm_p.verts.new(pt - side_w * half_w - face_n * (camber_h * 0.36)),
                    bm_p.verts.new(pt - side_w * (half_w * 0.44) + face_n * (camber_h * 0.46)),
                    bm_p.verts.new(pt + face_n * (camber_h * 1.10)),
                    bm_p.verts.new(pt + side_w * (half_w * 0.44) + face_n * (camber_h * 0.46)),
                    bm_p.verts.new(pt + side_w * half_w - face_n * (camber_h * 0.36)),
                ]))

            u_coords = [0.0, 0.28, 0.50, 0.72, 1.0]
            for k in range(sub_steps):
                t0_g, r0 = rows_p[k]
                t1_g, r1 = rows_p[k + 1]
                for j in range(4):
                    try:
                        f = bm_p.faces.new((r0[j], r0[j + 1], r1[j + 1], r1[j]))
                        for loop, uv_pt in zip(f.loops, [(u_coords[j], t0_g), (u_coords[j + 1], t0_g), (u_coords[j + 1], t1_g), (u_coords[j], t1_g)]):
                            loop[uv_p].uv = uv_pt
                    except ValueError:
                        pass

            quill_pts = [eval_plume_spine(t_start + (k / sub_steps) * (t_end - t_start)) - seg_pivot for k in range(sub_steps + 1)]
            quill_rads = [0.0018 * (1.0 - 0.74 * (t_start + (k / sub_steps) * (t_end - t_start))) for k in range(sub_steps + 1)]
            add_spline_tube(bm_p, uv_p, quill_pts, quill_rads, 5, cap=False)

            link_bmesh(f"Plume_{side_name}_Mesh_{seg_i}", bm_p, plume_mat, parent=seg_node)
            parent_node = seg_node
            prev_pivot = seg_pivot

    return crown_root, plume_l_names, plume_r_names


# ---------------------------------------------------------------------------
# 3. Cluster 2: Lean V-Taper `UNDER_CHAINMAIL` + Sealed High Silk Scarf, Rope & Fur Neck!
# ---------------------------------------------------------------------------

def build_under_chainmail_torso(chest_pivot: bpy.types.Object, hips_pivot: bpy.types.Object, neck_pivot: bpy.types.Object) -> bpy.types.Object:
    under_root = make_empty("UNDER_CHAINMAIL", (0.0, 0.0, 0.0), parent=chest_pivot)

    bm_mail = bmesh.new()
    uv_mail = bm_mail.loops.layers.uv.new("UVMap")
    bm_scarf = bmesh.new()
    uv_scarf = bm_scarf.loops.layers.uv.new("UVMap")
    bm_rope = bmesh.new()
    uv_rope = bm_rope.loops.layers.uv.new("UVMap")

    # Lean Athletic V-Tapered Chainmail Hauberk (trim waist -> muscular chest — ZERO beer barrel!)
    torso_rings = [
        (Vector((0.0, 0.005, -0.25)), 0.118, 0.094, 0.0),
        (Vector((0.0, 0.004, -0.16)), 0.124, 0.098, 0.0),
        (Vector((0.0, 0.000, -0.05)), 0.148, 0.110, 0.0),
        (Vector((0.0, -0.005, 0.05)), 0.172, 0.118, 0.0),
        (Vector((0.0, -0.006, 0.13)), 0.184, 0.118, 0.0),
        (Vector((0.0, -0.002, 0.19)), 0.170, 0.108, 0.0),
        (Vector((0.0, 0.004, 0.242)), 0.108, 0.094, 0.0),
    ]

    def torso_anatomy(ri: int, tv: float, phi: float) -> tuple[float, float, float]:
        is_front = max(0.0, -math.sin(phi))
        is_back = max(0.0, math.sin(phi))
        pec_swell = math.exp(-((tv - 0.68) / 0.20) ** 2) * (math.sin(abs(math.cos(phi)) * math.pi) ** 0.8) * is_front
        lat_flare = math.exp(-((tv - 0.74) / 0.24) ** 2) * (abs(math.cos(phi)) ** 1.2)
        spine_groove = math.exp(-((abs(math.cos(phi))) / 0.18) ** 2) * is_back * 0.07
        return (1.0 + 0.07 * lat_flare, 1.0 + 0.09 * pec_swell - spine_groove, 0.0)

    add_lofted_tube(bm_mail, uv_mail, torso_rings, radial_segs=28, profile_fn=torso_anatomy, u_repeat=2.8, v_repeat=2.2)

    # High Layered Dark-Crimson Pleated Silk Inner Collar wrapping snugly up to jaw/nape (SEALS NECK 100%!)
    scarf_rings = [
        (Vector((0.0, 0.000, 0.168)), 0.152, 0.124, 0.0),
        (Vector((0.0, 0.002, 0.204)), 0.126, 0.110, 0.0),
        (Vector((0.0, 0.004, 0.238)), 0.104, 0.098, 0.0),
        (Vector((0.0, 0.005, 0.268)), 0.092, 0.090, 0.0),
    ]
    add_lofted_tube(
        bm_scarf, uv_scarf, scarf_rings, radial_segs=28, cap_start=False, cap_end=False,
        profile_fn=lambda ri, tv, phi: (
            1.0 + 0.042 * math.sin(phi * 16.0 + tv * 4.0),
            1.0 + 0.042 * math.sin(phi * 16.0 + tv * 4.0),
            -0.018 * max(0.0, -math.sin(phi)) * (tv ** 0.8),
        ),
        u_repeat=2.4, v_repeat=0.9,
    )

    # Thick Braided Gold-Brown Collar Rope & Central Knot wrapping the high collar (signature ref-04 & ref-05 detail!)
    rope_pts = []
    for k in range(33):
        a = (k / 32.0) * math.tau
        rad_x = 0.104 + 0.005 * math.sin(a * 12.0)
        rad_y = 0.098 + 0.005 * math.cos(a * 12.0)
        z_drop = -0.040 * (max(0.0, -math.sin(a)) ** 1.35)
        rope_pts.append(Vector((math.cos(a) * rad_x, 0.004 + math.sin(a) * rad_y, 0.244 + z_drop)))
    add_spline_tube(bm_rope, uv_rope, rope_pts, [0.013] * len(rope_pts), 8, cap=False)
    rope_pts2 = [p + Vector((0, -0.004, 0.015)) for p in rope_pts]
    add_spline_tube(bm_rope, uv_rope, rope_pts2, [0.011] * len(rope_pts2), 8, cap=False)
    add_uv_sphere(bm_rope, uv_rope, Vector((0.0, -0.102, 0.200)), 0.024, 0.016, 0.022, 12, 8)

    link_bmesh("Under_Chainmail_Hauberk", bm_mail, get_mat("mat_chainmail", (0.18, 0.16, 0.14, 1.0), 0.85, 0.44), parent=under_root)
    link_bmesh("Under_Silk_Collar", bm_scarf, get_mat("mat_imperial_silk", (0.24, 0.03, 0.03, 1.0), 0.04, 0.54), parent=under_root)
    link_bmesh("Under_Collar_Rope", bm_rope, get_mat("mat_silk_gold_trim", (0.48, 0.34, 0.14, 1.0), 0.35, 0.56), parent=under_root)

    # Dark Fur-Covered Muscular Neck Core + Dense Downward Throat/Nape Fur Locks (ZERO bare orange cylinder neck!)
    bm_neck = bmesh.new()
    uv_neck = bm_neck.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_neck, uv_neck, [
        (Vector((0.0, 0.006, -0.035)), 0.072, 0.070, 0.0),
        (Vector((0.0, 0.005, 0.015)), 0.068, 0.066, 0.0),
        (Vector((0.0, 0.004, 0.068)), 0.064, 0.062, 0.0),
    ], radial_segs=20)
    link_bmesh("Under_Warrior_Neck", bm_neck, get_mat("mat_fur_scalp_cap", (0.09, 0.05, 0.03, 1.0)), parent=neck_pivot)

    bm_nfur = bmesh.new()
    uv_nfur = bm_nfur.loops.layers.uv.new("UVMap")
    rng_n = random.Random(20260199)
    for z_ring in [0.056, 0.034, 0.012]:
        for k in range(36):
            a = (k / 36.0) * math.tau + rng_n.uniform(-0.05, 0.05)
            rx, ry = 0.068, 0.066
            bp = Vector((math.cos(a) * rx, 0.005 + math.sin(a) * ry, z_ring))
            out_n = Vector((math.cos(a), math.sin(a), 0.0)).normalized()
            l_len = rng_n.uniform(0.036, 0.052)
            pts_f = [
                bp - out_n * 0.001,
                bp + out_n * 0.006 + Vector((0, 0, -l_len * 0.35)),
                bp + out_n * 0.010 + Vector((0, 0, -l_len * 0.72)),
                bp + out_n * 0.013 + Vector((0, 0, -l_len)),
            ]
            add_hair_ribbon(bm_nfur, uv_nfur, pts_f, [0.009, 0.008, 0.006, 0.002], [out_n] * 4, camber=0.24)
    link_bmesh("Neck_Fur_Collar", bm_nfur, get_mat("mat_wukong_fur", (0.28, 0.18, 0.10, 1.0)), parent=neck_pivot)

    bm_pelv = bmesh.new()
    uv_pelv = bm_pelv.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_pelv, uv_pelv, [
        (Vector((0.0, 0.006, -0.14)), 0.136, 0.106, 0.0),
        (Vector((0.0, 0.005, -0.04)), 0.134, 0.104, 0.0),
        (Vector((0.0, 0.004, 0.06)), 0.124, 0.098, 0.0),
    ], radial_segs=24, u_repeat=2.2, v_repeat=1.0)
    link_bmesh("Under_Pelvis_Chainmail", bm_pelv, get_mat("mat_chainmail", (0.18, 0.16, 0.14, 1.0), 0.85, 0.44), parent=hips_pivot)

    return under_root


# ---------------------------------------------------------------------------
# 4. Cluster 3: Lean Muscular V-Taper `CUIRASS_DRAGON` (Trim Waist + Flush Mirrors + Sealed Gorget!)
# ---------------------------------------------------------------------------

def build_dragon_cuirass(chest_pivot: bpy.types.Object) -> bpy.types.Object:
    cuirass_root = make_empty("CUIRASS_DRAGON", (0.0, 0.0, 0.0), parent=chest_pivot)

    bm_gold = bmesh.new()
    uv_gold = bm_gold.loops.layers.uv.new("UVMap")
    bm_scales = bmesh.new()
    uv_scales = bm_scales.loops.layers.uv.new("UVMap")
    bm_cord = bmesh.new()
    uv_cord = bm_cord.loops.layers.uv.new("UVMap")
    bm_turq = bmesh.new()
    uv_turq = bm_turq.loops.layers.uv.new("UVMap")

    # Lean Muscular V-Tapered Tang Cuirass (`rx: 0.126m trim waist -> 0.194m sculpted pectoral chest` — ZERO beer barrel!)
    def eval_front_cuirass(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(174.0)
        z = -0.235 + v * 0.465
        if v > 0.78:
            z -= 0.036 * math.cos(ang * 1.4) * smoothstep(0.78, 1.0, v)
        rx = 0.126 + 0.072 * smoothstep(0.0, 0.76, v) - 0.018 * smoothstep(0.84, 1.0, v)
        ry = 0.102 + 0.028 * math.sin(v * math.pi * 0.88)
        pec = 0.012 * math.exp(-((v - 0.68) / 0.16) ** 2) * math.sin(abs(ang) * 1.9)
        return Vector((math.sin(ang) * rx, -math.cos(ang) * (ry + pec) - 0.006, z))

    add_curved_plate(bm_scales, uv_scales, 22, 16, eval_front_cuirass, thickness=0.009, u_scale=1.8, v_scale=1.6)

    def eval_back_cuirass(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(164.0)
        z = -0.225 + v * 0.455
        rx = 0.124 + 0.068 * smoothstep(0.0, 0.76, v) - 0.014 * smoothstep(0.84, 1.0, v)
        ry = 0.102 + 0.024 * math.sin(v * math.pi * 0.85)
        return Vector((math.sin(ang) * rx, math.cos(ang) * ry + 0.008, z))

    add_curved_plate(bm_scales, uv_scales, 16, 12, eval_back_cuirass, thickness=0.009, u_scale=1.6, v_scale=1.5)

    # High Sculpted Beveled Antique-Bronze Neck Gorget embracing the crimson scarf & braided rope (ref-03/04!)
    collar_pts = [eval_front_cuirass(k / 18.0, 0.98) + Vector((0, -0.006, 0.008)) for k in range(19)]
    add_spline_tube(bm_gold, uv_gold, collar_pts, [0.0105] * len(collar_pts), 8)
    for sgn in [-1.0, 1.0]:
        def eval_gorget_wing(u: float, v: float, s=sgn) -> Vector:
            ang = (u - 0.5) * math.radians(130.0)
            x = s * (0.092 + 0.036 * v + 0.014 * math.cos(ang))
            y = math.sin(ang) * (0.096 + 0.014 * v)
            z = 0.206 + v * 0.088 * math.cos(ang * 0.52)
            return Vector((x, y, z))
        add_curved_plate(bm_gold, uv_gold, 10, 6, eval_gorget_wing, thickness=0.0085, u_scale=1.1, v_scale=0.65)

    # 4 Articulated Horizontal Overlapping Abdomen Plates (`胸腹叠甲`) hugging the lean athletic waist tightly!
    for vb in [0.02, 0.13, 0.24, 0.35]:
        def eval_rib(u: float, v: float, base_v=vb) -> Vector:
            p = eval_front_cuirass(0.10 + u * 0.80, base_v + v * 0.10)
            return p + Vector((0.0, -0.008 - 0.004 * (1.0 - v), 0.0))
        add_curved_plate(bm_gold, uv_gold, 14, 4, eval_rib, thickness=0.0068, u_scale=1.5, v_scale=0.45)

    # Twin Carved Breast-Mirror Medallions (`护心镜`) seated FLUSH onto the lean pectoral plane (matching ref-01 & ref-03!)
    for sgn in [-1.0, 1.0]:
        mc = Vector((sgn * 0.076, -0.136, 0.098))
        rot_y = sgn * 0.32
        rot_m = Euler((-0.14, rot_y, 0.0), "XYZ").to_matrix()
        for r_ring, y_off, thick in [(0.058, 0.000, 0.0085), (0.046, -0.005, 0.0055), (0.022, -0.009, 0.0062)]:
            ring_pts = [mc + rot_m @ Vector((math.cos(k / 24.0 * math.tau) * r_ring, y_off, math.sin(k / 24.0 * math.tau) * r_ring)) for k in range(25)]
            add_spline_tube(bm_gold, uv_gold, ring_pts, [thick] * len(ring_pts), 7, cap=False)
        add_uv_sphere(bm_gold, uv_gold, mc + rot_m @ Vector((0, -0.004, 0)), 0.052, 0.013, 0.052, 18, 10, (-0.14, rot_y, 0.0))
        for k in range(12):
            a = (k / 12.0) * math.tau
            add_uv_sphere(bm_gold, uv_gold, mc + rot_m @ Vector((math.cos(a) * 0.051, -0.008, math.sin(a) * 0.051)), 0.0038, 0.0038, 0.0038, 7, 5)
        s_top = Vector((sgn * 0.084, -0.104, 0.214))
        s_bot = Vector((sgn * 0.080, -0.138, 0.152))
        add_spline_tube(bm_gold, uv_gold, [s_top, s_bot], [0.011, 0.011], 6, oval_y=0.45)
        add_uv_sphere(bm_gold, uv_gold, s_bot, 0.014, 0.009, 0.014, 10, 6)

    # Central Sternum Sculpted Taotie Relief (`护胸兽面`) flush between mirrors
    tc = Vector((0.0, -0.142, 0.144))
    add_uv_sphere(bm_gold, uv_gold, tc, 0.028, 0.013, 0.024, 12, 8)
    for sgn in [-1.0, 1.0]:
        add_spline_tube(bm_gold, uv_gold, [
            tc + Vector((sgn * 0.006, -0.009, 0.008)),
            tc + Vector((sgn * 0.024, -0.012, 0.018)),
            tc + Vector((sgn * 0.042, -0.004, 0.012)),
        ], [0.0052, 0.0044, 0.0020], 6)
        add_spline_tube(bm_gold, uv_gold, [
            tc + Vector((sgn * 0.010, -0.010, -0.008)),
            tc + Vector((sgn * 0.028, -0.007, -0.016)),
            tc + Vector((sgn * 0.038, 0.000, -0.008)),
        ], [0.0040, 0.0034, 0.0018], 6)

    # Dark-Crimson Braided Silk Harness Cords & Tight Midriff Chinese Knot (`中国结`, matching ref-01 & ref-03!)
    h_cord = [eval_front_cuirass(0.08 + (k / 20.0) * 0.84, 0.44 + 0.02 * math.cos((k / 20.0 - 0.5) * math.pi)) + Vector((0, -0.012, 0)) for k in range(21)]
    add_spline_tube(bm_cord, uv_cord, h_cord, [0.0068] * len(h_cord), 7)
    for sgn in [-1.0, 1.0]:
        cord_pts = []
        for k in range(13):
            t = k / 12.0
            u_c = 0.5 + sgn * (0.04 + 0.16 * math.sin(t * math.pi) * (1.0 - 0.3 * t))
            v_c = 0.94 - t * 0.50
            p = eval_front_cuirass(u_c, v_c)
            cord_pts.append(p + Vector((0.0, -0.013, 0.0)))
        add_spline_tube(bm_cord, uv_cord, cord_pts, [0.0062] * len(cord_pts), 7)
        for loop_r, z_o in [(0.024, -0.014), (0.018, -0.030)]:
            loop_pts = []
            for k in range(15):
                a = (k / 14.0) * math.tau
                x = sgn * (0.014 + loop_r * math.cos(a))
                z = z_o + 0.013 * math.sin(a)
                y = -0.144 - 0.006 * math.cos(a * 0.5)
                loop_pts.append(Vector((x, y, z)))
            add_spline_tube(bm_cord, uv_cord, loop_pts, [0.0056] * len(loop_pts), 6, cap=False)
        t_p0 = Vector((sgn * 0.014, -0.144, -0.032))
        t_p1 = Vector((sgn * 0.038, -0.138, -0.078))
        t_p2 = Vector((sgn * 0.052, -0.132, -0.128))
        add_spline_tube(bm_cord, uv_cord, [t_p0, t_p1, t_p2], [0.0052, 0.0046, 0.0068], 6)
        add_uv_sphere(bm_gold, uv_gold, t_p1, 0.0072, 0.0072, 0.0072, 8, 6)
        # Small authentic turquoise beads strung on collar harness cords (matching ref-03!)
        for bi in range(3):
            p = eval_front_cuirass(0.5 + sgn * (0.06 + bi * 0.032), 0.84 + bi * 0.04)
            add_uv_sphere(bm_turq, uv_turq, p + Vector((0, -0.013, 0)), 0.0044, 0.0044, 0.0044, 10, 6)

    link_bmesh("Cuirass_Dragon_Scales", bm_scales, get_mat("mat_gold_scales", (0.52, 0.38, 0.15, 1.0), 0.94, 0.32), parent=cuirass_root)
    link_bmesh("Cuirass_Gold_Relief", bm_gold, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=cuirass_root)
    link_bmesh("Cuirass_Crimson_Cords", bm_cord, get_mat("mat_crimson_cord", (0.36, 0.05, 0.05, 1.0), 0.04, 0.50), parent=cuirass_root)
    link_bmesh("Cuirass_Turquoise_Beads", bm_turq, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=cuirass_root)

    return cuirass_root


# ---------------------------------------------------------------------------
# 5. Cluster 4: Sculpted Athletic 3-Tier Tang Beast Pauldrons (`PAULDRON_L` / `PAULDRON_R`)
# ---------------------------------------------------------------------------

def build_beast_pauldron(shoulder_pivot: bpy.types.Object, side_name: str, sgn: float) -> bpy.types.Object:
    """
    Sculpted Tang-dynasty 3-tier Beast-Head Pauldron (`吞肩兽`) fitted cleanly to athletic shoulders:
    fierce dragon-beast crest, layered bronze-gold dragon-scale lames, braided dark-crimson cords & tassels,
    and small flush dark-emerald cloisonne medallions inside bronze bezels (ZERO protruding mint candy blobs!).
    """
    p_root = make_empty(f"PAULDRON_{side_name}", (0.0, 0.0, 0.0), parent=shoulder_pivot)

    bm_gold = bmesh.new()
    uv_gold = bm_gold.loops.layers.uv.new("UVMap")
    bm_scales = bmesh.new()
    uv_scales = bm_scales.loops.layers.uv.new("UVMap")
    bm_turq = bmesh.new()
    uv_turq = bm_turq.loops.layers.uv.new("UVMap")
    bm_cord = bmesh.new()
    uv_cord = bm_cord.loops.layers.uv.new("UVMap")

    # 1) Sculpted Domed Armored Pauldron Shell hugging athletic deltoid cleanly
    def eval_cap(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(240.0)
        el = math.radians(90.0 - v * 108.0)
        r_out = 0.128 + 0.030 * v
        x = sgn * (-0.040 + math.cos(el) * math.cos(ang * 0.42) * r_out + 0.048 * v)
        y = math.sin(ang) * math.cos(el * 0.48) * (0.118 + 0.024 * v)
        z = 0.018 + math.sin(el) * 0.106
        return Vector((x, y, z))

    add_curved_plate(bm_gold, uv_gold, 18, 12, eval_cap, thickness=0.0095, u_scale=1.6, v_scale=1.2)

    # Heroic inner shoulder-crest wing guard
    def eval_wing_guard(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(150.0)
        x = sgn * (-0.032 + v * 0.046)
        y = math.sin(ang) * (0.098 + v * 0.020)
        z = 0.056 + v * 0.092 * math.cos(ang * 0.52)
        return Vector((x, y, z))
    add_curved_plate(bm_gold, uv_gold, 12, 6, eval_wing_guard, thickness=0.0085, u_scale=1.2, v_scale=0.7)

    # 2) Fierce Sculpted 3D `吞肩兽` Dragon-Beast Head gripping the shoulder!
    bc = Vector((sgn * 0.110, -0.012, 0.038))
    add_uv_sphere(bm_gold, uv_gold, bc + Vector((0, 0, 0.030)), 0.054, 0.066, 0.046, 14, 10)
    add_uv_sphere(bm_gold, uv_gold, bc + Vector((sgn * 0.030, -0.014, -0.008)), 0.042, 0.052, 0.032, 12, 8)
    for dy_s in [-1.0, 1.0]:
        add_uv_sphere(bm_gold, uv_gold, bc + Vector((sgn * 0.050, dy_s * 0.022 - 0.010, -0.002)), 0.016, 0.016, 0.014, 8, 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.018, dy_s * 0.012, 0.048)),
            bc + Vector((sgn * 0.042, dy_s * 0.040, 0.044)),
            bc + Vector((sgn * 0.028, dy_s * 0.056, 0.020)),
        ], [0.010, 0.0085, 0.0046], 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((0.0, dy_s * 0.028, 0.054)),
            bc + Vector((-sgn * 0.012, dy_s * 0.040, 0.102)),
            bc + Vector((sgn * 0.012, dy_s * 0.046, 0.142)),
        ], [0.0105, 0.0078, 0.0028], 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.040, dy_s * 0.028 - 0.010, -0.018)),
            bc + Vector((sgn * 0.046, dy_s * 0.032 - 0.010, -0.050)),
        ], [0.0068, 0.0020], 5)

    # 3) Cascading 3-Tier Layered Tang Dragon-Scale Pauldron Skirts (ALL antique bronze-gold scales — ZERO protruding mint blobs!)
    for tier_i, (z_top, r_arc, flare_out, n_scales, sc_w, sc_l) in enumerate([
        (-0.010, 0.128, 0.20, 11, 0.042, 0.058),
        (-0.058, 0.142, 0.24, 12, 0.042, 0.062),
        (-0.108, 0.156, 0.28, 13, 0.040, 0.058),
    ]):
        def eval_tier_band(u: float, v: float, zt=z_top, ra=r_arc, fl=flare_out, sl=sc_l) -> Vector:
            ang = (u - 0.5) * math.radians(224.0)
            r_cur = ra + v * (sl * fl)
            x = sgn * (0.030 + math.cos(ang * 0.46) * r_cur)
            y = math.sin(ang) * (r_cur * 0.88)
            z = zt - v * sl * 0.92
            return Vector((x, y, z))
        add_curved_plate(bm_gold, uv_gold, 14, 4, eval_tier_band, thickness=0.006, u_scale=1.5, v_scale=0.55)

        for si in range(n_scales):
            frac = (si + 0.5) / n_scales
            ang = (frac - 0.5) * math.radians(228.0)
            ox = sgn * (0.035 + math.cos(ang * 0.46) * (r_arc + 0.005))
            oy = math.sin(ang) * ((r_arc + 0.005) * 0.88)
            origin = Vector((ox, oy, z_top))
            n_ax = Vector((sgn * math.cos(ang * 0.46), math.sin(ang) * 0.85, 0.22)).normalized()
            y_ax = Vector((sgn * flare_out, math.sin(ang) * 0.14, -0.95)).normalized()
            x_ax = y_ax.cross(n_ax).normalized()
            add_sculpted_scale_tile(bm_scales, uv_scales, origin, x_ax, y_ax, n_ax, sc_w, sc_l, 0.0046)
            # Subtle flush recessed dark-emerald cabochon inside sculpted bronze bezel on middle tier!
            if tier_i == 1 and si in (3, 6, 9):
                med_p = origin + y_ax * (sc_l * 0.46) + n_ax * 0.0048
                add_uv_sphere(bm_gold, uv_gold, med_p, 0.0085, 0.0085, 0.0085, 8, 6)
                add_uv_sphere(bm_turq, uv_turq, med_p + n_ax * 0.0032, 0.0052, 0.0052, 0.0052, 8, 6)

    # 4) Dark-Crimson Braided Shoulder Binding Cords & Slim Draped Silk Tassels
    for z_c, r_c in [(-0.024, 0.148), (-0.072, 0.162)]:
        cord_pts = [
            Vector((sgn * (0.034 + math.cos(ang * 0.46) * r_c), math.sin(ang) * (r_c * 0.88), z_c - 0.010 * math.cos(ang)))
            for ang in [math.radians(-110.0 + k * 22.0) for k in range(11)]
        ]
        add_spline_tube(bm_cord, uv_cord, cord_pts, [0.0064] * len(cord_pts), 6)

    for ti, (ang_d, drop_l) in enumerate([(-64.0, 0.145), (-26.0, 0.162), (18.0, 0.155), (54.0, 0.140)]):
        ang = math.radians(ang_d)
        r0 = 0.164
        t_top = Vector((sgn * (0.036 + math.cos(ang * 0.46) * r0), math.sin(ang) * (r0 * 0.88), -0.064))
        t_mid = t_top + Vector((sgn * 0.018, math.sin(ang) * 0.010, -drop_l * 0.52))
        t_bot = t_mid + Vector((sgn * 0.010, math.sin(ang) * 0.008, -drop_l * 0.48))
        add_spline_tube(bm_cord, uv_cord, [t_top, t_mid, t_bot], [0.0042, 0.0054, 0.0082], 6)
        add_uv_sphere(bm_gold, uv_gold, t_top, 0.0078, 0.0078, 0.0078, 8, 6)

    link_bmesh(f"Pauldron_{side_name}_BeastGold", bm_gold, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Scales", bm_scales, get_mat("mat_gold_scales", (0.52, 0.38, 0.15, 1.0), 0.94, 0.32), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Turquoise", bm_turq, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Cords", bm_cord, get_mat("mat_crimson_cord", (0.36, 0.05, 0.05, 1.0), 0.04, 0.50), parent=p_root)

    return p_root


# ---------------------------------------------------------------------------
# 6. Cluster 5: `TASSETS_WAIST` (Hugging Tang Layered Waist Armor — ZERO Bell-Tent, ZERO Flat Red Strips!)
# ---------------------------------------------------------------------------

def build_waist_tassets(hips_pivot: bpy.types.Object) -> bpy.types.Object:
    t_root = make_empty("TASSETS_WAIST", (0.0, 0.0, 0.0), parent=hips_pivot)

    bm_gold = bmesh.new()
    uv_gold = bm_gold.loops.layers.uv.new("UVMap")
    bm_scales = bmesh.new()
    uv_scales = bm_scales.loops.layers.uv.new("UVMap")
    bm_turq = bmesh.new()
    uv_turq = bm_turq.loops.layers.uv.new("UVMap")
    bm_silk = bmesh.new()
    uv_silk = bm_silk.loops.layers.uv.new("UVMap")
    bm_cord = bmesh.new()
    uv_cord = bm_cord.loops.layers.uv.new("UVMap")
    bm_tiger = bmesh.new()
    uv_tiger = bm_tiger.loops.layers.uv.new("UVMap")

    # Tight Sculpted Woven Dark-Crimson/Plum Silk Waist Sash wrapping trim athletic waist (`rx=0.140m`)!
    add_lofted_tube(bm_silk, uv_silk, [
        (Vector((0.0, 0.004, -0.028)), 0.142, 0.114, 0.0),
        (Vector((0.0, 0.003, 0.020)), 0.146, 0.118, 0.0),
        (Vector((0.0, 0.004, 0.068)), 0.136, 0.110, 0.0),
    ], radial_segs=28, cap_start=False, cap_end=False, u_repeat=3.0, v_repeat=0.8)

    for z_rim in [-0.024, 0.064]:
        r_pts = [Vector((math.cos(k / 28.0 * math.tau) * 0.146, 0.003 + math.sin(k / 28.0 * math.tau) * 0.118, z_rim)) for k in range(29)]
        add_spline_tube(bm_gold, uv_gold, r_pts, [0.0080] * len(r_pts), 6, cap=False)

    # Tight wrapped woven crimson waist cord + organic diagonal sash tail draping gracefully over left hip (matching ref-01!)
    sash_cord = [Vector((math.cos(k / 28.0 * math.tau) * 0.150, 0.003 + math.sin(k / 28.0 * math.tau) * 0.122, 0.016 + 0.018 * math.sin(k / 28.0 * math.tau))) for k in range(29)]
    add_spline_tube(bm_cord, uv_cord, sash_cord, [0.0082] * len(sash_cord), 7, cap=False)
    sash_tail = [
        Vector((0.048, -0.124, 0.008)),
        Vector((0.098, -0.116, -0.056)),
        Vector((0.142, -0.092, -0.148)),
        Vector((0.164, -0.064, -0.238)),
    ]
    add_spline_tube(bm_cord, uv_cord, sash_tail, [0.012, 0.011, 0.010, 0.012], 7, oval_y=0.45)

    # Fierce Sculpted Antique-Bronze Taotie Beast-Head Waist Buckle (`吞口兽`) flush at center waist
    def eval_buckle_plate(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(78.0)
        z = -0.032 + v * 0.108 + 0.016 * math.cos((u - 0.5) * math.pi) * (2.0 * v - 1.0)
        r = 0.128 + 0.016 * math.cos((u - 0.5) * math.pi) * math.sin(v * math.pi)
        return Vector((math.sin(ang) * (r * 1.12), -math.cos(ang) * r, z))
    add_curved_plate(bm_gold, uv_gold, 12, 8, eval_buckle_plate, thickness=0.012, u_scale=1.2, v_scale=0.9)

    bc = Vector((0.0, -0.142, 0.022))
    add_spline_tube(bm_gold, uv_gold, [bc + Vector((0, -0.012, 0.036)), bc + Vector((0, -0.018, 0.004)), bc + Vector((0, -0.012, -0.028))], [0.010, 0.015, 0.010], 6)
    for sgn in [-1.0, 1.0]:
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.010, -0.015, 0.018)),
            bc + Vector((sgn * 0.040, -0.013, 0.036)),
            bc + Vector((sgn * 0.072, 0.005, 0.022)),
        ], [0.0085, 0.0075, 0.0036], 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.014, -0.015, -0.014)),
            bc + Vector((sgn * 0.042, -0.010, -0.028)),
            bc + Vector((sgn * 0.068, 0.006, -0.012)),
        ], [0.0068, 0.0060, 0.0030], 6)

    # Subtle Tiger-Pelt Under-Wrap (`虎皮衬摆`) hugging the hips closely behind the tasset splits
    def eval_tiger_skirt(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(260.0)
        z = -0.022 - v * 0.30 + 0.020 * math.sin(ang * 5.0) * (v ** 1.4)
        rx = 0.138 + v * 0.042
        ry = 0.112 + v * 0.036
        return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.004, z))
    add_curved_plate(bm_tiger, uv_tiger, 22, 10, eval_tiger_skirt, thickness=0.005, u_scale=2.5, v_scale=1.1)

    # -----------------------------------------------------------------------
    # HUGGING TANG-DYNASTY LAYERED WAIST ARMOR (Matches ref-01 — ZERO Bell-Tent Cone!)
    # -----------------------------------------------------------------------
    # 1) Narrow Contoured Center Layered Shield Apron (`挡裆甲`) + Dark-Crimson Pleated Sub-Apron!
    def eval_center_apron(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(34.0) * (0.86 + 0.24 * math.sin(v * math.pi * 0.85))
        rx = 0.150 + v * 0.034 + 0.008 * (v ** 2)
        ry = 0.124 + v * 0.028 + 0.006 * (v ** 2)
        hem_arch = 0.034 * math.cos((u - 0.5) * math.pi) * (v ** 1.4)
        z = -0.024 - v * 0.36 - hem_arch
        return Vector((math.sin(ang) * rx, -math.cos(ang) * ry, z))

    add_curved_plate(bm_scales, uv_scales, 10, 10, eval_center_apron, thickness=0.008, u_scale=1.0, v_scale=1.4)
    c_border = (
        [eval_center_apron(0.02, k / 8.0) for k in range(9)] +
        [eval_center_apron(k / 8.0, 0.98) for k in range(1, 9)] +
        [eval_center_apron(0.98, 1.0 - k / 8.0) for k in range(1, 9)]
    )
    add_spline_tube(bm_gold, uv_gold, c_border, [0.0074] * len(c_border), 6)
    # Recessed dark-crimson pleated silk sub-apron layered naturally underneath center shield
    def eval_center_tongue(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(42.0) * (1.0 - 0.24 * v)
        pleat = 0.006 * math.sin(u * math.pi * 5.0) * v
        rx = 0.158 + v * 0.032 + pleat
        ry = 0.130 + v * 0.026 + pleat
        z = -0.26 - v * 0.24 - 0.022 * math.cos((u - 0.5) * math.pi) * v
        return Vector((math.sin(ang) * rx, -math.cos(ang) * ry, z))
    add_curved_plate(bm_silk, uv_silk, 10, 7, eval_center_tongue, thickness=0.0048, u_scale=0.9, v_scale=1.0)

    # 2) Left & Right HUGGING Curved Thigh & Hip Tasset Panels (`膝裙 / 腿甲`) following athletic leg stance!
    for sgn in [-1.0, 1.0]:
        c_ang = math.radians(sgn * 74.0)
        h_span = math.radians(36.0)

        def eval_side_tasset(u: float, v: float, ca=c_ang, hs=h_span) -> Vector:
            ang = ca + (u - 0.5) * 2.0 * hs * (0.86 + 0.24 * v)
            # Hugs the athletic thighs cleanly (`rx: 0.148 -> 0.242` instead of giant 0.43m bell tent!)
            rx = 0.148 + v * 0.082 + 0.016 * (v ** 2.0)
            ry = 0.120 + v * 0.056 + 0.010 * (v ** 2.0)
            hem_dip = 0.034 * math.cos((u - 0.5) * math.pi) * (v ** 1.4)
            z = -0.018 - v * 0.48 - hem_dip
            return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.004, z))

        add_curved_plate(bm_scales, uv_scales, 12, 12, eval_side_tasset, thickness=0.008, u_scale=1.3, v_scale=1.8)
        border_pts = (
            [eval_side_tasset(0.02, k / 9.0) for k in range(10)] +
            [eval_side_tasset(k / 9.0, 0.98) for k in range(1, 10)] +
            [eval_side_tasset(0.98, 1.0 - k / 9.0) for k in range(1, 10)]
        )
        add_spline_tube(bm_gold, uv_gold, border_pts, [0.0080] * len(border_pts), 6)

        # Layered overlapping hip-guard flap (`胯甲`) hugging upper thigh tasset
        def eval_upper_flap(u: float, v: float, ca=c_ang, hs=h_span * 0.88) -> Vector:
            ang = ca + (u - 0.5) * 2.0 * hs * (0.90 + 0.18 * v)
            rx = 0.156 + v * 0.058
            ry = 0.126 + v * 0.042
            z = -0.012 - v * 0.22 - 0.022 * math.cos((u - 0.5) * math.pi) * v
            return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.004, z))
        add_curved_plate(bm_gold, uv_gold, 10, 7, eval_upper_flap, thickness=0.0072, u_scale=1.2, v_scale=1.0)

        # Draped split dark-crimson silk sub-apron panel peeking between center shield & thigh tasset!
        def eval_sub_apron(u: float, v: float, s=sgn) -> Vector:
            ang = math.radians(s * (26.0 + u * 26.0))
            fold = 0.005 * math.sin(u * math.pi * 3.0) * v
            rx = 0.146 + v * 0.056 + fold
            ry = 0.120 + v * 0.044 + fold
            z = -0.040 - v * 0.44 - 0.018 * math.sin(u * math.pi) * v
            return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.004, z))
        add_curved_plate(bm_silk, uv_silk, 7, 9, eval_sub_apron, thickness=0.0044, u_scale=0.8, v_scale=1.5)

        # Antique-bronze sculpted hem scale fringe + tiny pendant bells (ZERO protruding cyan blobs!)
        for pi in range(6):
            uf = 0.10 + (pi / 5.0) * 0.80
            p_hem = eval_side_tasset(uf, 0.97)
            ang = c_ang + (uf - 0.5) * 2.0 * h_span * 1.10
            n_ax = Vector((math.sin(ang), -math.cos(ang), 0.18)).normalized()
            y_ax = Vector((math.sin(ang) * 0.22, -math.cos(ang) * 0.16, -0.96)).normalized()
            x_ax = y_ax.cross(n_ax).normalized()
            add_sculpted_scale_tile(bm_gold, uv_gold, p_hem, x_ax, y_ax, n_ax, 0.036, 0.052, 0.0046)
            add_uv_sphere(bm_gold, uv_gold, p_hem + y_ax * 0.048, 0.0068, 0.0068, 0.0082, 7, 5)
            # Tiny flush dark-emerald stud recessed inside bronze scale center
            if pi in (2, 3):
                add_uv_sphere(bm_turq, uv_turq, p_hem + y_ax * 0.022 + n_ax * 0.0042, 0.0044, 0.0044, 0.0044, 7, 5)

    # 3) Rear Split Tail-Guard Tasset (`后裙甲`) hugging rear thighs
    for sgn in [-1.0, 1.0]:
        ca = math.radians(180.0 + sgn * 28.0)
        hs = math.radians(24.0)
        def eval_rear_tasset(u: float, v: float, c_a=ca, h_s=hs) -> Vector:
            ang = c_a + (u - 0.5) * 2.0 * h_s * (0.88 + 0.22 * v)
            rx = 0.144 + v * 0.064
            ry = 0.118 + v * 0.052
            z = -0.020 - v * 0.42 - 0.020 * math.cos((u - 0.5) * math.pi) * v
            return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.004, z))
        add_curved_plate(bm_scales, uv_scales, 8, 8, eval_rear_tasset, thickness=0.0075, u_scale=1.1, v_scale=1.5)

    link_bmesh("Tassets_Gold_Relief", bm_gold, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=t_root)
    link_bmesh("Tassets_Dragon_Scales", bm_scales, get_mat("mat_gold_scales", (0.52, 0.38, 0.15, 1.0), 0.94, 0.32), parent=t_root)
    link_bmesh("Tassets_Turquoise_Trim", bm_turq, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=t_root)
    link_bmesh("Tassets_Silk_Sash", bm_silk, get_mat("mat_imperial_silk", (0.22, 0.03, 0.04, 1.0), 0.05, 0.52), parent=t_root)
    link_bmesh("Tassets_Crimson_Cords", bm_cord, get_mat("mat_crimson_cord", (0.36, 0.05, 0.05, 1.0), 0.04, 0.50), parent=t_root)
    link_bmesh("Tassets_Tiger_Pelt", bm_tiger, get_mat("mat_tiger_pelt", (0.54, 0.32, 0.12, 1.0), 0.0, 0.78), parent=t_root)

    return t_root


# ---------------------------------------------------------------------------
# 7. Athletic Armored Arms, Snug Bracers, Furry Monkey Hands (Grip-Locked to WEAPON_SOCKET!)
#    & Contoured Dragon Greaves + Commanding Tang War Boots (`藕丝步云履`)
# ---------------------------------------------------------------------------

def build_arm_assembly(shoulder_pivot: bpy.types.Object, side_name: str, sgn: float) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object | None]:
    upper_arm = make_empty(f"UpperArm_{side_name}", (sgn * 0.038, 0.0, -0.022), parent=shoulder_pivot)
    forearm = make_empty(f"Forearm_{side_name}", (0.0, 0.0, -0.285), parent=upper_arm)
    hand = make_empty(f"Hand_{side_name}", (0.0, 0.0, -0.255), parent=forearm)

    # Athletic Padded Chainmail Upper Arm Sleeve
    bm_ua = bmesh.new()
    uv_ua = bm_ua.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_ua, uv_ua, [
        (Vector((0, 0, 0.022)), 0.066, 0.068, 0.0),
        (Vector((0, -0.005, -0.080)), 0.064, 0.068, 0.0),
        (Vector((0, -0.003, -0.185)), 0.055, 0.058, 0.0),
        (Vector((0, 0, -0.285)), 0.048, 0.050, 0.0),
    ], radial_segs=20, profile_fn=lambda ri, tv, phi: (1.0 + 0.05 * math.sin(phi * 2.0), 1.0 + 0.04 * math.cos(phi * 3.0), 0.0), u_repeat=1.6, v_repeat=1.5)
    link_bmesh(f"Under_UpperArm_{side_name}", bm_ua, get_mat("mat_chainmail", (0.18, 0.16, 0.14, 1.0), 0.85, 0.44), parent=upper_arm)

    # Sculpted Upper-Arm Rerebrace (`臂甲`) + Flared Lotus Elbow Couter (`护肘`)
    bm_ua_arm = bmesh.new()
    uv_ua_arm = bm_ua_arm.loops.layers.uv.new("UVMap")
    def eval_rerebrace(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(260.0) + (0.0 if sgn > 0 else math.pi)
        r = 0.068 - 0.012 * v + 0.008 * math.sin(v * math.pi)
        z = -0.088 - v * 0.168
        return Vector((math.cos(ang) * r, math.sin(ang) * r, z))
    add_curved_plate(bm_ua_arm, uv_ua_arm, 14, 8, eval_rerebrace, thickness=0.0068, u_scale=1.5, v_scale=1.1)

    def eval_couter(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(190.0) + (math.radians(30.0) if sgn > 0 else math.radians(150.0))
        r = 0.058 + 0.014 * math.sin(v * math.pi)
        z = -0.236 - v * 0.084
        return Vector((math.cos(ang) * r, math.sin(ang) * r + 0.006, z))
    add_curved_plate(bm_ua_arm, uv_ua_arm, 12, 6, eval_couter, thickness=0.0072, u_scale=1.2, v_scale=0.8)
    link_bmesh(f"Elbow_Guard_{side_name}", bm_ua_arm, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=upper_arm)

    # Muscular Forearm Core + Snug Dark Leather Wrist Under-Wrap (eliminates hollow pipe gap!)
    bm_fa = bmesh.new()
    uv_fa = bm_fa.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_fa, uv_fa, [
        (Vector((0, 0, 0.010)), 0.048, 0.050, 0.0),
        (Vector((0, -0.003, -0.072)), 0.050, 0.052, 0.0),
        (Vector((0, -0.002, -0.168)), 0.040, 0.042, 0.0),
        (Vector((0, 0, -0.255)), 0.032, 0.034, 0.0),
    ], radial_segs=18)
    link_bmesh(f"Under_Forearm_{side_name}", bm_fa, get_mat("mat_dark_leather", (0.12, 0.08, 0.06, 1.0), 0.08, 0.60), parent=forearm)

    # Dense Dark Grizzled Wrist Fur Cuff seamlessly bridging bracer lip to furry monkey hand!
    bm_wfur = bmesh.new()
    uv_wfur = bm_wfur.loops.layers.uv.new("UVMap")
    for k in range(28):
        a = (k / 28.0) * math.tau
        base_p = Vector((math.cos(a) * 0.034, math.sin(a) * 0.035, -0.222))
        out_n = Vector((math.cos(a), math.sin(a), 0.0)).normalized()
        pts_f = [
            base_p,
            base_p + out_n * 0.007 + Vector((0, 0, -0.018)),
            base_p + out_n * 0.011 + Vector((0, 0, -0.036)),
        ]
        add_hair_ribbon(bm_wfur, uv_wfur, pts_f, [0.0075, 0.0058, 0.0022], [out_n] * 3, camber=0.24)
    link_bmesh(f"Wrist_Fur_{side_name}", bm_wfur, get_mat("mat_wukong_fur", (0.28, 0.18, 0.10, 1.0)), parent=forearm)

    # Explodeable Snug Tapered `Bracer_L` / `Bracer_R` (`点翠飞龙釬`) — hugs wrist cleanly, FLUSH emerald bezels!
    bracer = make_empty(f"Bracer_{side_name}", (0.0, 0.0, 0.0), parent=forearm)
    bm_bg = bmesh.new()
    uv_bg = bm_bg.loops.layers.uv.new("UVMap")
    bm_bt = bmesh.new()
    uv_bt = bm_bt.loops.layers.uv.new("UVMap")

    def eval_bracer(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(318.0) + (0.0 if sgn > 0 else math.pi)
        # Tightly tapers to r = 0.038m right at wrist cuff so ZERO oversized hollow metal tube exists!
        r = (0.056 - 0.019 * v) + 0.010 * ((1.0 - v) ** 2)
        z = -0.008 - v * 0.236 + 0.024 * math.cos((u - 0.5) * math.pi) * (1.0 - v)
        return Vector((math.cos(ang) * r, math.sin(ang) * r, z))

    add_curved_plate(bm_bg, uv_bg, 16, 10, eval_bracer, thickness=0.0065, u_scale=1.6, v_scale=1.6)
    # Sculpted dorsal ridge crest + flush wrist rim ring
    add_spline_tube(bm_bg, uv_bg, [
        Vector((sgn * 0.068, 0.003, -0.004)),
        Vector((sgn * 0.062, 0.004, -0.090)),
        Vector((sgn * 0.052, 0.003, -0.175)),
        Vector((sgn * 0.042, 0.002, -0.238)),
    ], [0.0090, 0.0100, 0.0080, 0.0060], 6)
    cuff_ring = [Vector((math.cos(k / 20.0 * math.tau) * 0.039, math.sin(k / 20.0 * math.tau) * 0.039, -0.238)) for k in range(21)]
    add_spline_tube(bm_bg, uv_bg, cuff_ring, [0.0055] * len(cuff_ring), 6, cap=False)

    # Recessed FLUSH dark-emerald cloisonne oval inlays set INSIDE sculpted bronze filigree bezels (ZERO protruding candy slabs!)
    for z_gem, r_g in [(-0.078, 0.053), (-0.156, 0.046)]:
        for d_ang in [-0.42, 0.42]:
            ang = (0.0 if sgn > 0 else math.pi) + d_ang
            n_g = Vector((math.cos(ang), math.sin(ang), 0.0))
            gp = Vector((math.cos(ang) * (r_g + 0.003), math.sin(ang) * (r_g + 0.003), z_gem))
            add_uv_sphere(bm_bg, uv_bg, gp, 0.0105, 0.0105, 0.0165, 10, 6)
            add_uv_sphere(bm_bt, uv_bt, gp + n_g * 0.0028, 0.0068, 0.0068, 0.0118, 10, 6)

    link_bmesh(f"Bracer_{side_name}_Gold", bm_bg, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=bracer)
    link_bmesh(f"Bracer_{side_name}_Turquoise", bm_bt, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=bracer)

    # -----------------------------------------------------------------------
    # Authentic Articulated Furry-Backed Monkey Warrior Hands (`Hand_L` & `Hand_R`)
    #   - Right hand (`Hand_R`) mathematically wrapped around `WEAPON_SOCKET` (R=0.025m Jingubang shaft!)
    #   - Dark grizzled fur cards on dorsal hand + sculpted bronze knuckle guards + anatomical knuckles & nails!
    # -----------------------------------------------------------------------
    bm_hand_skin = bmesh.new()
    uv_hs = bm_hand_skin.loops.layers.uv.new("UVMap")
    bm_hand_gold = bmesh.new()
    uv_hg = bm_hand_gold.loops.layers.uv.new("UVMap")
    bm_hand_fur = bmesh.new()
    uv_hf = bm_hand_fur.loops.layers.uv.new("UVMap")
    bm_nails = bmesh.new()
    uv_nl = bm_nails.loops.layers.uv.new("UVMap")

    # Muscular contoured primate palm (inner palm surface at x = -sgn * 0.010, dorsal back at x = sgn * 0.016)
    add_lofted_tube(bm_hand_skin, uv_hs, [
        (Vector((sgn * 0.002, 0.000, 0.006)), 0.018, 0.034, 0.0),
        (Vector((sgn * 0.003, -0.002, -0.034)), 0.017, 0.043, 0.0),
        (Vector((sgn * 0.002, -0.003, -0.072)), 0.014, 0.041, 0.0),
    ], radial_segs=16, profile_fn=lambda ri, tv, phi: (1.0 + 0.14 * math.exp(-((phi) ** 2)), 1.0, 0.0))

    # Sculpted antique-bronze dorsal metacarpal armor guard plate + raised knuckle guard ridge
    add_curved_plate(
        bm_hand_gold, uv_hg, 7, 6,
        lambda u, v: Vector((
            sgn * (0.018 + 0.005 * math.sin(u * math.pi) * math.sin(v * math.pi)),
            (u - 0.5) * 0.072 - 0.002,
            -0.004 - v * 0.068,
        )),
        thickness=0.0055, u_scale=0.9, v_scale=0.9,
    )

    # Dark grizzled primate fur cards covering back of hand & wrist metacarpals!
    rng_h = random.Random(20260200 + (1 if side_name == "R" else 0))
    for fi in range(34):
        u_f = rng_h.uniform(-0.036, 0.034)
        z_f = rng_h.uniform(-0.064, -0.004)
        bp = Vector((sgn * 0.017, u_f, z_f))
        out_n = Vector((sgn, rng_h.uniform(-0.22, 0.22), -0.15)).normalized()
        fl = rng_h.uniform(0.018, 0.032)
        pts_hf = [
            bp,
            bp + out_n * 0.005 + Vector((0, 0, -fl * 0.45)),
            bp + out_n * 0.007 + Vector((0, 0, -fl)),
        ]
        add_hair_ribbon(bm_hand_fur, uv_hf, pts_hf, [0.0068, 0.0050, 0.0018], [out_n] * 3, camber=0.22)

    is_grip = (side_name == "R")
    # Exact palm grip cylinder center for Jingubang shaft (`R_staff = 0.025m`, axis along local Y in Blender = Z in Three.js!)
    grip_c = Vector((-sgn * 0.033, -0.002, -0.070))

    for idx_f, (fy, flen, frad) in enumerate([(-0.030, 0.068, 0.0094), (-0.010, 0.074, 0.0098), (0.010, 0.068, 0.0092), (0.029, 0.058, 0.0080)]):
        k0 = Vector((sgn * 0.002, fy, -0.070))
        if is_grip:
            # Physically wrap fingers around R = 0.025m staff cylinder centered at grip_c (`R_wrap = 0.032m`, ZERO gap!)
            k1 = Vector((grip_c.x + sgn * 0.020, fy, grip_c.z - 0.025))
            k2 = Vector((grip_c.x - sgn * 0.016, fy, grip_c.z - 0.028))
            k3 = Vector((grip_c.x - sgn * 0.031, fy, grip_c.z + 0.005))
        else:
            # Compact strong poised martial curl on Left hand (NOT spindly long fingers!)
            curl_add = idx_f * 0.005
            k1 = k0 + Vector((-sgn * (0.014 + curl_add), -0.004, -flen * 0.34))
            k2 = k1 + Vector((-sgn * (0.024 + curl_add), -0.002, -flen * 0.24))
            k3 = k2 + Vector((-sgn * (0.020 + curl_add), 0.002, -flen * 0.06))
        mid01 = k0.lerp(k1, 0.5)
        mid12 = k1.lerp(k2, 0.5)
        mid23 = k2.lerp(k3, 0.5)
        add_spline_tube(
            bm_hand_skin, uv_hs,
            [k0, mid01, k1, mid12, k2, mid23, k3],
            [frad * 1.06, frad * 0.90, frad * 0.98, frad * 0.82, frad * 0.86, frad * 0.72, frad * 0.56],
            8,
        )
        add_uv_sphere(bm_hand_gold, uv_hg, k0 + Vector((sgn * 0.009, 0.0, 0.003)), 0.0076, 0.0086, 0.0076, 7, 5)
        add_uv_sphere(bm_hand_gold, uv_hg, mid01 + Vector((sgn * 0.006, 0.0, 0.0)), 0.0058, 0.0066, 0.0068, 6, 5)
        nail_dir = (k3 - k2).normalized()
        add_uv_sphere(bm_nails, uv_nl, k3 + nail_dir * 0.0022, 0.0046, 0.0050, 0.0042, 6, 4)

    # Muscular Opposing Thumb (`Hand_R` locks snugly over TOP-FRONT of Jingubang shaft!)
    t0 = Vector((-sgn * 0.005, -0.036, -0.026))
    if is_grip:
        t1 = Vector((-sgn * 0.022, -0.042, -0.036))
        t2 = Vector((grip_c.x - sgn * 0.006, -0.034, grip_c.z + 0.029))
        t3 = Vector((grip_c.x - sgn * 0.026, -0.020, grip_c.z + 0.015))
    else:
        t1 = t0 + Vector((-sgn * 0.018, -0.020, -0.022))
        t2 = t1 + Vector((-sgn * 0.015, -0.006, -0.020))
        t3 = t2 + Vector((-sgn * 0.010, 0.006, -0.012))
    add_spline_tube(bm_hand_skin, uv_hs, [t0, t0.lerp(t1, 0.5), t1, t1.lerp(t2, 0.5), t2, t3], [0.0125, 0.0105, 0.0110, 0.0094, 0.0096, 0.0068], 8)
    add_uv_sphere(bm_nails, uv_nl, t3 + (t3 - t2).normalized() * 0.0025, 0.0054, 0.0058, 0.0046, 6, 4)

    link_bmesh(f"Hand_{side_name}_Skin", bm_hand_skin, get_mat("mat_body_skin", (0.30, 0.19, 0.13, 1.0)), parent=hand)
    link_bmesh(f"Hand_{side_name}_Armor", bm_hand_gold, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=hand)
    link_bmesh(f"Hand_{side_name}_Fur", bm_hand_fur, get_mat("mat_wukong_fur", (0.28, 0.18, 0.10, 1.0)), parent=hand)
    link_bmesh(f"Hand_{side_name}_Nails", bm_nails, get_mat("mat_dark_leather", (0.08, 0.05, 0.04, 1.0), 0.12, 0.36), parent=hand)

    weapon_socket = make_empty("WEAPON_SOCKET", (grip_c.x, grip_c.y, grip_c.z), parent=hand) if side_name == "R" else None
    return upper_arm, forearm, hand, bracer, weapon_socket


def build_leg_assembly(hips_pivot: bpy.types.Object, side_name: str, sgn: float) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    upper_leg = make_empty(f"UpperLeg_{side_name}", (sgn * 0.106, 0.0, -0.040), parent=hips_pivot)
    lower_leg = make_empty(f"LowerLeg_{side_name}", (0.0, 0.0, -0.425), parent=upper_leg)
    foot = make_empty(f"Foot_{side_name}", (0.0, 0.0, -0.395), parent=lower_leg)

    # Athletic Quilted Deep Crimson Warrior Breeches (`绑腿`)
    bm_th = bmesh.new()
    uv_th = bm_th.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_th, uv_th, [
        (Vector((0, 0.004, 0.02)), 0.094, 0.096, 0.0),
        (Vector((0, -0.005, -0.14)), 0.098, 0.104, 0.0),
        (Vector((0, -0.003, -0.30)), 0.082, 0.086, 0.0),
        (Vector((0, 0.003, -0.425)), 0.062, 0.064, 0.0),
    ], radial_segs=20, profile_fn=lambda ri, tv, phi: (1.0 + 0.04 * math.sin(phi * 6.0 + tv * 3.0), 1.0 + 0.04 * math.cos(phi * 5.0), 0.0), u_repeat=1.6, v_repeat=1.5)
    link_bmesh(f"Under_Thigh_{side_name}", bm_th, get_mat("mat_imperial_silk", (0.22, 0.03, 0.04, 1.0), 0.05, 0.52), parent=upper_leg)

    bm_cf = bmesh.new()
    uv_cf = bm_cf.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_cf, uv_cf, [
        (Vector((0, 0.003, 0.015)), 0.062, 0.064, 0.0),
        (Vector((0, 0.010, -0.115)), 0.066, 0.072, 0.0),
        (Vector((0, 0.006, -0.270)), 0.048, 0.052, 0.0),
        (Vector((0, 0.003, -0.395)), 0.042, 0.044, 0.0),
    ], radial_segs=18, u_repeat=1.4, v_repeat=1.8)
    link_bmesh(f"Under_Calf_{side_name}", bm_cf, get_mat("mat_dark_leather", (0.12, 0.08, 0.06, 1.0), 0.10, 0.62), parent=lower_leg)

    # Athletic Contoured Dragon-Relief Shin Greaves & Fierce Knee Poleyns (`护膝胫甲`)
    greave = make_empty(f"Greave_{side_name}", (0.0, 0.0, 0.0), parent=lower_leg)
    bm_gg = bmesh.new()
    uv_gg = bm_gg.loops.layers.uv.new("UVMap")
    bm_gt = bmesh.new()
    uv_gt = bm_gt.loops.layers.uv.new("UVMap")

    def eval_greave(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(245.0)
        rx = 0.072 - 0.022 * v + 0.009 * math.sin(v * math.pi)
        ry = 0.074 - 0.022 * v + 0.011 * math.sin(v * math.pi)
        keel = 0.012 * math.exp(-((u - 0.5) / 0.16) ** 2)
        return Vector((math.sin(ang) * rx, -math.cos(ang) * (ry + keel), -0.018 - v * 0.345))
    add_curved_plate(bm_gg, uv_gg, 16, 12, eval_greave, thickness=0.0075, u_scale=1.6, v_scale=2.0)

    # Flared sculpted knee poleyn shield (`护膝兽面`)
    def eval_knee_shield(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(150.0)
        r = 0.076 + 0.014 * math.sin(v * math.pi) * math.cos(ang * 0.6)
        z = 0.068 - v * 0.118 + 0.016 * math.cos((u - 0.5) * math.pi) * (1.0 - v)
        return Vector((math.sin(ang) * r, -math.cos(ang) * r - 0.006, z))
    add_curved_plate(bm_gg, uv_gg, 12, 8, eval_knee_shield, thickness=0.008, u_scale=1.2, v_scale=1.0)

    kc = Vector((0.0, -0.078, 0.012))
    add_uv_sphere(bm_gg, uv_gg, kc + Vector((0, -0.012, -0.004)), 0.024, 0.018, 0.022, 10, 6)
    for ks in [-1.0, 1.0]:
        add_spline_tube(bm_gg, uv_gg, [
            kc + Vector((ks * 0.014, -0.014, 0.022)),
            kc + Vector((ks * 0.038, -0.006, 0.042)),
            kc + Vector((ks * 0.052, 0.010, 0.028)),
        ], [0.0080, 0.0064, 0.0030], 6)
    # Recessed flush dark-emerald medallion on shin crest (ZERO protruding cyan slabs!)
    add_uv_sphere(bm_gg, uv_gg, Vector((0.0, -0.078, -0.145)), 0.011, 0.009, 0.018, 10, 6)
    add_uv_sphere(bm_gt, uv_gt, Vector((0.0, -0.082, -0.145)), 0.0068, 0.0055, 0.0125, 10, 6)

    def eval_ankle_cuff(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(280.0)
        r = 0.054 + 0.014 * v
        z = -0.325 - v * 0.072
        return Vector((math.sin(ang) * r, -math.cos(ang) * r, z))
    add_curved_plate(bm_gg, uv_gg, 14, 5, eval_ankle_cuff, thickness=0.0068, u_scale=1.5, v_scale=0.6)

    link_bmesh(f"Greave_{side_name}_Gold", bm_gg, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=greave)
    link_bmesh(f"Greave_{side_name}_Turquoise", bm_gt, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=greave)

    # Commanding Proportional Tang Warrior Cloud-Scroll War Boots (`藕丝步云履`) flush at exact z_world = 0.000m!
    bm_bs = bmesh.new()
    uv_bs = bm_bs.loops.layers.uv.new("UVMap")
    bm_bg = bmesh.new()
    uv_bg = bm_bg.loops.layers.uv.new("UVMap")
    bm_bt = bmesh.new()
    uv_bt = bm_bt.loops.layers.uv.new("UVMap")

    # Substantial ~0.30m long athletic warrior boot silhouette with armored sole & sculpted instep (NOT tiny round slippers!)
    add_lofted_tube(bm_bs, uv_bs, [
        (Vector((0, -0.062, -0.085)), 0.064, 0.150, 0.0),
        (Vector((0, -0.066, -0.060)), 0.066, 0.156, 0.0),
        (Vector((0, -0.056, -0.028)), 0.060, 0.138, 0.0),
        (Vector((0, -0.018, 0.008)), 0.056, 0.092, 0.0),
        (Vector((0, 0.002, 0.054)), 0.052, 0.062, 0.0),
    ], radial_segs=22, profile_fn=lambda ri, tv, phi: (1.0 - 0.18 * (max(0.0, -math.sin(phi)) ** 2), 1.0, 0.030 * (max(0.0, -math.sin(phi)) ** 3) if ri >= 1 else 0.0), u_repeat=1.5, v_repeat=1.0)

    # Thick armored bronze sole welt running around perimeter of boot base
    sole_pts = [
        Vector((math.cos(k / 24.0 * math.tau) * 0.065, -0.064 + math.sin(k / 24.0 * math.tau) * 0.154, -0.074))
        for k in range(25)
    ]
    add_spline_tube(bm_bg, uv_bg, sole_pts, [0.0088] * len(sole_pts), 6, cap=False)

    # Sculpted cloud-scroll armored boot vamp & commanding upturned war-toe finial
    def eval_boot_vamp(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(174.0)
        rx = 0.068 * (1.0 - 0.28 * v)
        ry = 0.060 + 0.135 * v
        z = 0.022 - 0.066 * v + 0.028 * (v ** 3) + 0.015 * math.cos(ang) * (1.0 - 0.5 * v)
        return Vector((math.sin(ang) * rx, -math.cos(ang) * ry - 0.018, z))
    add_curved_plate(bm_bg, uv_bg, 10, 6, eval_boot_vamp, thickness=0.0070, u_scale=1.1, v_scale=1.0)

    # Bold upturned Tang cloud-scroll toe crest (`步云履`)
    add_spline_tube(bm_bg, uv_bg, [
        Vector((0, -0.172, -0.044)),
        Vector((0, -0.220, -0.030)),
        Vector((0, -0.240, 0.002)),
        Vector((0, -0.224, 0.030)),
    ], [0.034, 0.026, 0.016, 0.009], 8, oval_y=1.35)
    ankle_pts = [Vector((math.cos(k / 20.0 * math.tau) * 0.058, math.sin(k / 20.0 * math.tau) * 0.064, 0.030)) for k in range(21)]
    add_spline_tube(bm_bg, uv_bg, ankle_pts, [0.0105] * len(ankle_pts), 7, cap=False)
    for ws in [-1.0, 1.0]:
        add_spline_tube(bm_bg, uv_bg, [
            Vector((ws * 0.058, -0.080, -0.022)),
            Vector((ws * 0.072, -0.016, -0.004)),
            Vector((ws * 0.066, 0.042, 0.020)),
            Vector((ws * 0.052, 0.060, 0.048)),
        ], [0.009, 0.0105, 0.009, 0.0055], 6)
    add_uv_sphere(bm_bg, uv_bg, Vector((0, -0.114, -0.004)), 0.013, 0.009, 0.017, 10, 6)
    add_uv_sphere(bm_bt, uv_bt, Vector((0, -0.118, -0.004)), 0.008, 0.006, 0.012, 10, 6)

    link_bmesh(f"Boot_{side_name}_Leather", bm_bs, get_mat("mat_dark_leather", (0.12, 0.08, 0.06, 1.0), 0.08, 0.58), parent=foot)
    link_bmesh(f"Boot_{side_name}_GoldCloud", bm_bg, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=foot)
    link_bmesh(f"Boot_{side_name}_Turquoise", bm_bt, get_mat("mat_turquoise_enamel", (0.03, 0.28, 0.26, 1.0), 0.10, 0.28), parent=foot)

    return upper_leg, lower_leg, foot, greave


# ---------------------------------------------------------------------------
# 8. Cluster 7: Organic Asymmetrically Draped Heavy Battle `CAPE_IMPERIAL`
#    (ZERO uniform accordion shower-curtain stripes, ZERO flat horizontal top towel bar!)
# ---------------------------------------------------------------------------

def build_imperial_cape(chest_pivot: bpy.types.Object) -> tuple[bpy.types.Object, list[str]]:
    cape_root = make_empty("CAPE_IMPERIAL", (0.0, 0.118, 0.204), parent=chest_pivot)

    bm_clasp = bmesh.new()
    uv_clasp = bm_clasp.loops.layers.uv.new("UVMap")
    for sgn in [-1.0, 1.0]:
        add_uv_sphere(bm_clasp, uv_clasp, Vector((sgn * 0.158, -0.022, 0.008)), 0.028, 0.022, 0.022, 10, 8)
    # Sculpted curved shoulder-yoke mantle chain dipping naturally under rear collar
    add_spline_tube(bm_clasp, uv_clasp, [
        Vector((-0.165, -0.020, 0.006)),
        Vector((-0.086, 0.012, -0.012)),
        Vector((0.0, 0.020, -0.022)),
        Vector((0.086, 0.012, -0.012)),
        Vector((0.165, -0.020, 0.006)),
    ], [0.011, 0.012, 0.014, 0.012, 0.011], 8)
    link_bmesh("Cape_Gold_MantleClasp", bm_clasp, get_mat("mat_gold_relief", (0.64, 0.48, 0.20, 1.0), 0.95, 0.28), parent=cape_root)

    silk_mat = get_mat("mat_imperial_silk", (0.16, 0.02, 0.02, 1.0), 0.04, 0.56)
    trim_mat = get_mat("mat_silk_gold_trim", (0.56, 0.40, 0.15, 1.0), 0.72, 0.36)

    total_drop = 1.24
    n_segs = 5
    cape_names: list[str] = []

    def eval_cape_surface(u: float, v_global: float) -> Vector:
        s = (u - 0.5) * 2.0  # -1..+1 across cape width
        # Natural gathered shoulder attachment widening organically into heavy wind-swept asymmetrical battle drapery!
        half_w = 0.175 + 0.340 * (v_global ** 0.86)
        # Subtle asymmetric wind drift sweeping lower cape gracefully toward +X (heroic dynamic flow!)
        wind_drift_x = 0.115 * (v_global ** 1.45) * (0.65 + 0.35 * s)
        # Natural U-shaped draped neckline between the two shoulder clasps (ZERO straight flat top bar!)
        neck_dip = -0.038 * (1.0 - s * s) * (1.0 - smoothstep(0.0, 0.32, v_global))
        # Wrap cape shoulder corners smoothly forward underneath the rear pauldrons
        shoulder_wrap_y = -0.036 * (s * s) * (1.0 - smoothstep(0.0, 0.40, v_global))
        sweep_y = 0.016 + 0.24 * (v_global ** 1.25) + 0.048 * (1.0 - s * s) * (1.0 - 0.30 * v_global) + shoulder_wrap_y

        # Non-periodic organic gravity folds radiating from the two shoulder clasp gathers (s = ±0.72) — ZERO uniform accordion stripes!
        v_grow = 0.22 + 0.78 * (v_global ** 0.78)
        f1 = 0.044 * math.exp(-((s + 0.62 - 0.12 * v_global) / 0.24) ** 2) * v_grow
        f2 = -0.042 * math.exp(-((s + 0.24 - 0.08 * v_global) / 0.22) ** 2) * v_grow
        f3 = 0.052 * math.exp(-((s - 0.14 + 0.06 * v_global) / 0.28) ** 2) * v_grow
        f4 = -0.038 * math.exp(-((s - 0.56 + 0.10 * v_global) / 0.22) ** 2) * v_grow
        f5 = 0.024 * math.exp(-((s - 0.84) / 0.16) ** 2) * v_grow
        fine_crease = (0.008 * math.sin(s * 7.3 + v_global * 2.1) + 0.005 * math.cos(s * 13.7 - v_global * 3.4)) * v_grow
        pleat = f1 + f2 + f3 + f4 + f5 + fine_crease

        # Subtle battle-worn asymmetric hem contour (smooth cubic fade over lower 45% -> ZERO horizontal specular crease band!)
        hem_wave = (
            0.036 * s
            + 0.022 * math.sin(s * 4.7 + 0.8)
            - 0.018 * math.exp(-((s + 0.32) / 0.12) ** 2)
            - 0.022 * math.exp(-((s - 0.44) / 0.10) ** 2)
        ) * (v_global ** 2.6)

        return Vector((s * half_w + wind_drift_x, sweep_y + pleat, neck_dip - v_global * total_drop + hem_wave))

    parent_node = cape_root
    prev_pivot_y = 0.016
    prev_pivot_z = 0.0

    for seg_i in range(n_segs):
        v0 = seg_i / n_segs
        v1 = (seg_i + 1) / n_segs
        v0_ext = max(0.0, v0 - (0.005 if seg_i > 0 else 0.0))
        v1_ext = min(1.0, v1 + (0.005 if seg_i < n_segs - 1 else 0.0))

        piv_y = 0.016 + 0.24 * (v0 ** 1.25)
        piv_z = -v0 * total_drop
        rel_y = piv_y - prev_pivot_y if seg_i > 0 else piv_y
        rel_z = piv_z - prev_pivot_z if seg_i > 0 else piv_z

        seg_name = f"Cape_Seg_{seg_i}"
        seg_node = make_empty(seg_name, (0.0, rel_y, rel_z), parent=parent_node)
        cape_names.append(seg_name)

        bm_c = bmesh.new()
        uv_c = bm_c.loops.layers.uv.new("UVMap")
        bm_t = bmesh.new()
        uv_t = bm_t.loops.layers.uv.new("UVMap")

        piv_vec = Vector((0.0, piv_y, piv_z))
        add_curved_plate(
            bm_c, uv_c, 32, 8,
            lambda u, v, a=v0_ext, b=v1_ext, pv=piv_vec: eval_cape_surface(u, a + v * (b - a)) - pv,
            thickness=0.0046,
            u_scale=1.6,
            v_scale=(v1_ext - v0_ext) * 2.2,
            v_offset=v0_ext * 2.2,
            bevel_edge=0.0,
            cap_v_edges=False,
        )

        for u_edge in [0.012, 0.988]:
            t_pts = [eval_cape_surface(u_edge, v0_ext + (k / 6.0) * (v1_ext - v0_ext)) - piv_vec for k in range(7)]
            add_spline_tube(bm_t, uv_t, t_pts, [0.0062] * len(t_pts), 6, cap=False)
        if seg_i == n_segs - 1:
            hem_pts = [eval_cape_surface(k / 24.0, 0.992) - piv_vec for k in range(25)]
            add_spline_tube(bm_t, uv_t, hem_pts, [0.0068] * len(hem_pts), 6, cap=False)

        link_bmesh(f"Cape_Cloth_{seg_i}", bm_c, silk_mat, parent=seg_node)
        link_bmesh(f"Cape_GoldTrim_{seg_i}", bm_t, trim_mat, parent=seg_node)

        parent_node = seg_node
        prev_pivot_y = piv_y
        prev_pivot_z = piv_z

    return cape_root, cape_names


# ---------------------------------------------------------------------------
# Master Assembly & GLB Export
# ---------------------------------------------------------------------------

def main() -> None:
    reset_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    root = make_empty("GreatSage_Root", (0.0, 0.0, 0.0))
    hips = make_empty("Hips", (0.0, 0.0, 0.945), parent=root)
    spine = make_empty("Spine", (0.0, 0.0, 0.085), parent=hips)
    chest = make_empty("Chest", (0.0, 0.0, 0.200), parent=spine)
    neck = make_empty("Neck", (0.0, 0.0, 0.215), parent=chest)
    head = make_empty("Head", (0.0, 0.0, 0.052), parent=neck)

    # Athletic heroic Tang warrior shoulder span (`±0.184m` — lean muscular silhouette!)
    shoulder_l = make_empty("Shoulder_L", (0.184, 0.004, 0.168), parent=chest)
    shoulder_r = make_empty("Shoulder_R", (-0.184, 0.004, 0.168), parent=chest)

    head_meta = build_macaque_head(head, head_world_z=1.497)
    _crown, plume_l_nodes, plume_r_nodes = build_phoenix_crown_and_plumes(head)
    build_under_chainmail_torso(chest, hips, neck)
    build_dragon_cuirass(chest)
    build_beast_pauldron(shoulder_l, "L", +1.0)
    build_beast_pauldron(shoulder_r, "R", -1.0)
    build_waist_tassets(hips)
    build_arm_assembly(shoulder_l, "L", +1.0)
    build_arm_assembly(shoulder_r, "R", -1.0)
    build_leg_assembly(hips, "L", +1.0)
    build_leg_assembly(hips, "R", -1.0)
    _cape, cape_nodes = build_imperial_cape(chest)

    bpy.context.view_layer.update()
    min_z = 1e9
    max_z = -1e9
    total_tris = 0
    mesh_count = 0
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        mesh_count += 1
        mw = obj.matrix_world
        for poly in obj.data.polygons:
            total_tris += max(1, len(poly.vertices) - 2)
        for v in obj.data.vertices:
            wz = (mw @ v.co).z
            if wz < min_z:
                min_z = wz
            if wz > max_z:
                max_z = wz

    if abs(min_z) > 1e-5:
        root.location.z -= min_z
        bpy.context.view_layer.update()
        min_z2 = min((obj.matrix_world @ v.co).z for obj in bpy.context.scene.objects if obj.type == "MESH" for v in obj.data.vertices)
        max_z2 = max((obj.matrix_world @ v.co).z for obj in bpy.context.scene.objects if obj.type == "MESH" for v in obj.data.vertices)
        head_meta["eyeL_world"][1] = round(head_meta["eyeL_world"][1] - min_z, 5)
        head_meta["eyeR_world"][1] = round(head_meta["eyeR_world"][1] - min_z, 5)
        head_meta["crownTop_world_y"] = round(head_meta["crownTop_world_y"] - min_z, 4)
        min_z, max_z = min_z2, max_z2

    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
        export_yup=True,
        export_apply=False,
    )

    meta = {
        "characterId": "wukong-great-sage-017",
        "license": "CC-BY-3.0 (macaque face base topology from Lee Perry-Smith scan) + MIT (all armor, body, crown, plumes, fur & cape procedural Blender geometry)",
        "standingSkullHeightM": head_meta["crownTop_world_y"],
        "totalHeightWithPlumesM": round(float(max_z), 4),
        "groundedMinY": round(float(min_z), 6),
        "meshCount": mesh_count,
        "triangles": total_tris,
        "glbBytes": OUT_GLB.stat().st_size,
        "eyeRadiusM": head_meta["eyeRadiusM"],
        "landmarks": {
            "eyeL_local_to_Head": head_meta["eyeL_local"],
            "eyeR_local_to_Head": head_meta["eyeR_local"],
            "eyeL_world": head_meta["eyeL_world"],
            "eyeR_world": head_meta["eyeR_world"],
        },
        "windChains": {
            "phoenixPlumeL": plume_l_nodes,
            "phoenixPlumeR": plume_r_nodes,
            "imperialCape": cape_nodes,
        },
        "armorClusters": [
            "CROWN_PHOENIX",
            "CUIRASS_DRAGON",
            "PAULDRON_L",
            "PAULDRON_R",
            "TASSETS_WAIST",
            "Bracer_L",
            "Bracer_R",
            "Greave_L",
            "Greave_R",
            "CAPE_IMPERIAL",
        ],
    }
    OUT_META.write_text(json.dumps(meta, indent=2) + "\n")
    print(f"SUCCESS: Exported {OUT_GLB}")
    print(f"  Meshes: {mesh_count} | Tris: {total_tris:,} | GLB Size: {OUT_GLB.stat().st_size / 1024 / 1024:.2f} MB")
    print(f"  Grounded minY: {min_z:.6f}m | Skull top: {head_meta['crownTop_world_y']:.3f}m | Plume tip maxY: {max_z:.3f}m")


if __name__ == "__main__":
    main()
