"""
Blender 5.3 Anatomical Hero & Layered Great Sage Armor Generator — R2 Sculptural Polish
(`tools/blender-char-gen/generate_great_sage.py`)

Run via:
  uv run --python 3.13 --with bpy python tools/blender-char-gen/generate_great_sage.py

Generates an authentic, heroic 1.80m Black Myth: Wukong Great Sage (大圣套装 · 天命人):
  - Macaque warrior head (CC-BY 3.0 LeePerrySmith anatomical facial topology morphed with
    heavy furrowed supraorbital brow ridge, primate nasal bridge/muzzle, pointed macaque ears,
    fierce narrowed warrior almond eyelids + wet margins + 3D lashes, and 950+ fine layered
    wispy fur cards seamlessly covering crown, brow tufts, cheek ruff, jaw beard & full nape).
  - Separate clean `mat_body_skin` for muscular forearms, hands & neck (zero head-UV bleed!).
  - Massive integrated beast-head pauldrons (`吞肩兽`) cleanly enveloping shoulders over 3-tier
    dragon-scale lames + dramatic V-tapered dragon cuirass + sculpted horizontal Taotie belt clasp.
  - Seamless continuous-UV multi-fold imperial crimson-gold battle cape (`Cape_Seg_0..4`, zero
    horizontal panel seams!) + gracefully arched 1.35m twin pheasant tail plumes (`PLUME_L/R_0..4`).
  - Grounded flush at minY = 0.000m, facing +Z in glTF/Three.js, uncompressed FLOAT32 GLB.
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
    thickness: float = 0.0045,
) -> None:
    v_levels = [0.0, 0.30, 0.65, 0.88, 1.0]
    w_mults = [0.78, 1.00, 0.92, 0.54, 0.08]
    u_fracs = [-1.0, -0.5, 0.0, 0.5, 1.0]

    front = []
    back = []
    for vf, wm in zip(v_levels, w_mults):
        frow = []
        brow = []
        for uf in u_fracs:
            px = uf * (width * 0.5) * wm
            py = vf * length
            keel = (1.0 - abs(uf)) * thickness * 0.85 * math.sin(vf * math.pi * 0.85 + 0.2)
            flare = thickness * 0.45 * (vf ** 1.4)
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
    camber: float = 0.22,
    u_bounds: tuple[float, float] = (0.0, 1.0),
) -> None:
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
# 1. Sculpted Macaque Warrior Head (`HEAD_MOLD` + Narrowed Warrior Eyelids + 960+ Fine Fur Cards)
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
    scale = 0.418 / raw_h
    x_center_raw = -0.082
    z_offset_local = -0.184  # Crown top at local +0.234m -> exact world 1.800m!

    for v in bm.verts:
        v.co.x = (v.co.x - x_center_raw) * scale
        v.co.y = v.co.y * scale + 0.008
        v.co.z = (v.co.z - raw_min_z) * scale + z_offset_local

    # Trim lower bust cleanly at neck collar
    to_del = [f for f in bm.faces if f.calc_center_median().z < -0.068]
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
    brow_c_z = 0.5 * (eye_r_in_0.z + eye_l_in_0.z) + 0.0155

    # Fierce Sun Wukong Macaque Morphs (matching ref-04-macaque-face-eyes-macro.webp!)
    for v in bm.verts:
        p = v.co
        brow_front = smoothstep(-0.042, -0.088, p.y)
        # 1. Strong furrowed supraorbital brow ridge pressing fiercely down over inner eyes!
        brow_dz = (p.z - brow_c_z) / 0.016
        brow_dx = (abs(p.x) - 0.024) / 0.036
        brow_w = math.exp(-(brow_dz * brow_dz + 0.55 * brow_dx * brow_dx)) * brow_front
        glabella_w = math.exp(-((p.x / 0.016) ** 2 + ((p.z - (brow_c_z - 0.002)) / 0.014) ** 2)) * brow_front
        p.y -= 0.0105 * brow_w + 0.0065 * glabella_w
        p.z -= 0.0048 * glabella_w + 0.0024 * brow_w * smoothstep(0.054, 0.008, abs(p.x))

        # 2. Macaque nasal bridge & flared nostrils
        radix_w = math.exp(-((p.x / 0.013) ** 2 + ((p.z - (nose_0.z + 0.022)) / 0.014) ** 2)) * brow_front
        p.y += 0.0062 * radix_w
        nostril_w = math.exp(-(((abs(p.x) - 0.012) / 0.012) ** 2 + ((p.z - (nose_0.z - 0.003)) / 0.011) ** 2)) * brow_front
        if abs(p.x) > 0.002:
            p.x += math.copysign(0.0038 * nostril_w, p.x)
        p.z += 0.0034 * nostril_w

        # 3. Pronounced convex macaque upper-lip muzzle & taut determined mouth
        muzzle_w = math.exp(-((p.x / 0.032) ** 2 + ((p.z - (lips_0.z + 0.008)) / 0.023) ** 2)) * smoothstep(-0.042, -0.090, p.y)
        p.y -= 0.0095 * muzzle_w

        # 4. High cheekbones & tapered fierce lower jaw
        cheek_w = math.exp(-(((abs(p.x) - 0.047) / 0.022) ** 2 + ((p.z - (eye_r_in_0.z - 0.016)) / 0.020) ** 2)) * smoothstep(-0.018, -0.075, p.y)
        p.x += math.copysign(0.0046 * cheek_w, p.x)
        p.y -= 0.0032 * cheek_w
        jaw_taper = smoothstep(lips_0.z + 0.015, chin_0.z - 0.010, p.z) * smoothstep(-0.015, -0.075, p.y)
        p.x *= 1.0 - 0.095 * jaw_taper

        # 5. Pointed macaque ears
        for ear_ref, sgn in [(ear_r_0, -1.0), (ear_l_0, 1.0)]:
            ed = p - ear_ref
            if ed.length < 0.036 and (p.x * sgn) > 0.068:
                ew = math.exp(-((ed.x / 0.022) ** 2 + (ed.y / 0.024) ** 2 + (ed.z / 0.026) ** 2))
                upper_tip = smoothstep(ear_ref.z - 0.004, ear_ref.z + 0.022, p.z)
                p.x += sgn * (0.0105 * ew * upper_tip + 0.0035 * ew)
                p.z += 0.0125 * ew * upper_tip
                p.y += 0.0050 * ew * upper_tip

        if p.z < -0.025:
            nk = smoothstep(-0.025, -0.068, p.z)
            p.x *= 1.0 - 0.14 * nk
            p.y = p.y * (1.0 - 0.14 * nk) + 0.010 * nk

    # Surgical Almond Eyelid Surgery — FIERCE NARROW WARRIOR SQUINT (zero lower sclera exposure!)
    eye_r_in = find_uv_landmark(0.453, 0.297)
    eye_r_out = find_uv_landmark(0.398, 0.299)
    eye_l_in = find_uv_landmark(0.547, 0.297)
    eye_l_out = find_uv_landmark(0.602, 0.299)
    eye_z_mid = 0.5 * (eye_r_in.z + eye_l_in.z)

    eye_r_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_r_in.x + eye_r_out.x)) < 0.007 and abs(v.co.z - eye_z_mid) < 0.011],
        key=lambda v: v.co.y,
    ).co.copy()
    eye_l_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_l_in.x + eye_l_out.x)) < 0.007 and abs(v.co.z - eye_z_mid) < 0.011],
        key=lambda v: v.co.y,
    ).co.copy()

    # Exact symmetrical eyeball centers seated snugly behind fierce warrior lids (+2.8mm inset -> blazing Fiery Golden Eyes, zero lower sclera gap!)
    eye_radius = 0.0119
    eye_front_y = 0.5 * (eye_r_front.y + eye_l_front.y)
    eye_r_center = Vector((
        0.5 * (eye_r_in.x + eye_r_out.x) + 0.0012,
        eye_front_y + eye_radius + 0.0028,
        eye_z_mid + 0.0002,
    ))
    eye_l_center = Vector((
        0.5 * (eye_l_in.x + eye_l_out.x) - 0.0012,
        eye_front_y + eye_radius + 0.0028,
        eye_z_mid + 0.0002,
    ))

    for rad_x, rad_z in [(0.022, 0.016), (0.017, 0.012)]:
        eye_edges = {
            e for f in bm.faces
            if (
                (abs(f.calc_center_median().x - eye_r_center.x) < rad_x and abs(f.calc_center_median().z - eye_r_center.z) < rad_z and f.calc_center_median().y < eye_r_center.y + 0.005)
                or (abs(f.calc_center_median().x - eye_l_center.x) < rad_x and abs(f.calc_center_median().z - eye_l_center.z) < rad_z and f.calc_center_median().y < eye_l_center.y + 0.005)
            )
            for e in f.edges
        }
        if eye_edges:
            bmesh.ops.subdivide_edges(bm, edges=list(eye_edges), cuts=1, use_grid_fill=True, smooth=0.35)

    eye_configs = [
        ("R", eye_r_center, eye_r_in, eye_r_out, 0.398, 0.453, -1.0),
        ("L", eye_l_center, eye_l_in, eye_l_out, 0.547, 0.602, +1.0),
    ]

    # Fierce heroic warrior almond aperture (upper lid at +4.4mm exposing blazing Fiery Golden iris; lower lid at -2.7mm kissing bottom of iris cleanly!)
    def eval_almond_rim(center: Vector, half_w: float, side_sgn: float, t_norm: float, is_upper: bool) -> Vector:
        x = center.x + side_sgn * t_norm * half_w
        arch_base = math.cos(clamp(t_norm, -1.0, 1.0) * math.pi * 0.5)
        corner_tilt = -0.0008 + 0.0020 * (0.5 * (t_norm + 1.0))
        if is_upper:
            t_shift = clamp((t_norm + 0.08) / 1.08 if t_norm > -0.08 else (t_norm + 0.08) / 0.92, -1.0, 1.0)
            arch = math.cos(t_shift * math.pi * 0.5) ** 1.12
            z = center.z + corner_tilt + 0.0045 * arch
        else:
            arch = arch_base ** 1.12
            z = center.z + corner_tilt - 0.0027 * arch
        dx, dz = x - center.x, z - center.z
        r_surf = eye_radius + 0.0009
        y = center.y - math.sqrt(max(0.00001, r_surf * r_surf - dx * dx - dz * dz))
        return Vector((x, y, z))

    almond_curves = {"R": {"upper": [], "lower": []}, "L": {"upper": [], "lower": []}}
    for side, center, inner_c, outer_c, _umin, _umax, side_sgn in eye_configs:
        half_w = min(0.0128, 0.48 * abs(outer_c.x - inner_c.x))
        for k in range(25):
            tn = -1.0 + (k / 24.0) * 2.0
            almond_curves[side]["upper"].append(eval_almond_rim(center, half_w, side_sgn, tn, True))
            almond_curves[side]["lower"].append(eval_almond_rim(center, half_w, side_sgn, tn, False))

    slit_v = 0.2965
    for side, center, inner_c, outer_c, u_min, u_max, side_sgn in eye_configs:
        half_w = min(0.0128, 0.48 * abs(outer_c.x - inner_c.x))
        for v in bm.verts:
            dx, dz = v.co.x - center.x, v.co.z - center.z
            if abs(dx) > 0.025 or abs(dz) > 0.018 or v.co.y > center.y + 0.014:
                continue
            u, vv = get_vert_uv(v)
            if u < u_min - 0.020 or u > u_max + 0.020 or vv < 0.258 or vv > 0.334:
                continue
            t_signed = (dx * side_sgn) / max(half_w * 1.02, 0.011)
            if abs(t_signed) >= 1.25:
                continue
            horiz_env = math.cos(clamp(abs(t_signed), 0.0, 1.0) * math.pi * 0.5) ** 1.35
            p_up = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), True)
            p_lo = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), False)

            in_slit = abs(vv - slit_v) < 0.0042 and abs(t_signed) < 0.88
            is_deep = v.co.y > center.y - eye_radius * 0.36 and abs(t_signed) < 0.90 and abs(dz) < eye_radius * 0.90
            if in_slit or is_deep:
                recess_w = smoothstep(0.92, 0.45, abs(t_signed))
                target_y = center.y + 0.0044
                if v.co.y < target_y:
                    v.co.y += (target_y - v.co.y) * max(0.78, recess_w)
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0020:
                    v.co = center + rel.normalized() * (eye_radius + 0.0020)
                continue

            if vv < slit_v:
                dv_up = slit_v - vv
                vert_env = smoothstep(0.030, 0.003, dv_up)
                v.co.z += max(0.0005, (p_up.z - (center.z - 0.0014))) * vert_env * horiz_env
                crease = math.exp(-((dv_up - 0.014) / 0.005) ** 2) * horiz_env
                v.co.y += 0.0016 * crease
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0013:
                    v.co = center + rel.normalized() * (eye_radius + 0.0013)
            else:
                dv_dn = vv - slit_v
                vert_env = smoothstep(0.026, 0.002, dv_dn)
                # Pull lower lid margin cleanly up to exact p_lo.z on BOTH eyes (eliminates any lower sclera exposure!)
                v.co.z += (p_lo.z - v.co.z) * vert_env * horiz_env * 0.88
                rel = v.co - center
                if 1e-5 < rel.length < eye_radius + 0.0012:
                    v.co = center + rel.normalized() * (eye_radius + 0.0012)

    lid_verts = [
        v for _s, center, *_ in eye_configs
        for v in bm.verts
        if abs(v.co.x - center.x) < 0.018 and abs(v.co.z - center.z) < 0.013 and (v.co.y - center.y) < -0.001
    ]
    for _ in range(4):
        if lid_verts:
            bmesh.ops.smooth_vert(bm, verts=lid_verts, factor=0.30, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        for _s, center, *_ in eye_configs:
            safe_r = eye_radius + 0.0011
            for v in bm.verts:
                rel = v.co - center
                if 1e-5 < rel.length < safe_r:
                    if rel.y < -eye_radius * 0.22 and math.hypot(rel.x, rel.z) < eye_radius * 0.58:
                        v.co.y = center.y + 0.0040
                    else:
                        v.co = center + rel.normalized() * safe_r

    bm.normal_update()
    bm.to_mesh(head_obj.data)
    head_obj.data.materials.clear()
    head_obj.data.materials.append(get_mat("mat_macaque_skin", (0.55, 0.36, 0.26, 1.0), 0.0, 0.48))
    for p in head_obj.data.polygons:
        p.use_smooth = True
    head_obj.parent = head_pivot

    # Rolled Wet Eyelid Margins & Curved 3D Dark Lashes
    bm_mrg = bmesh.new()
    uv_mrg = bm_mrg.loops.layers.uv.new("UVMap")
    bm_lash = bmesh.new()
    uv_lash = bm_lash.loops.layers.uv.new("UVMap")
    for side, center, _in, _out, _umin, _umax, side_sgn in eye_configs:
        for is_up in [True, False]:
            curve = almond_curves[side]["upper" if is_up else "lower"]
            n_pts = len(curve)
            prof = [(-0.0015, 0.0005), (-0.0005, 0.0012), (0.0005, 0.0011), (0.0013, 0.0003)]
            rows_m = []
            for k, pt in enumerate(curve):
                taper = math.sin((k / (n_pts - 1)) * math.pi) ** 0.45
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
                    tf = 0.10 + (li / 19.0) * 0.82
                    idx_f = tf * (n_pts - 1)
                    i0 = min(n_pts - 2, int(idx_f))
                    base_p = curve[i0].lerp(curve[i0 + 1], idx_f - i0)
                    lash_len = 0.0040 * (0.65 + 0.50 * math.sin(tf * math.pi))
                    out_dir = Vector((side_sgn * (tf - 0.35) * 0.28, -0.94, 0.22)).normalized()
                    add_spline_tube(bm_lash, uv_lash, [
                        base_p + Vector((0, 0.0004, 0.0002)),
                        base_p + out_dir * (lash_len * 0.5),
                        base_p + out_dir * lash_len + Vector((0, 0, 0.0010)),
                    ], [0.00036, 0.00024, 0.00008], 4)

    link_bmesh("Eyelid_Margins", bm_mrg, get_mat("mat_eyelid_margin", (0.50, 0.24, 0.20, 1.0)), parent=head_pivot)
    link_bmesh("Hair_Lashes", bm_lash, get_mat("mat_lashes", (0.06, 0.04, 0.03, 1.0)), parent=head_pivot)

    # -----------------------------------------------------------------------
    # C. Dense Fine Layered Macaque Fur (`FUR_CARDS` + Full Rear-Coverage Under-Cap)
    # -----------------------------------------------------------------------
    bvh = BVHTree.FromBMesh(bm)
    rng = random.Random(20260172)
    crown_pt = max(bm.verts, key=lambda v: v.co.z).co.copy()
    skull_c = Vector((0.0, 0.004, crown_pt.z - 0.088))

    def project(pt: Vector) -> tuple[Vector, Vector]:
        loc, nrm, _, _ = bvh.find_nearest(pt)
        return (pt.copy(), Vector((0, 0, 1))) if loc is None else (loc.copy(), nrm.normalized())

    # Full-coverage dark fur under-cap wrapping low forehead hairline (1.5cm above brows!), temples AND full rear occiput/nape!
    bm_cap = bmesh.new()
    uv_cap = bm_cap.loops.layers.uv.new("UVMap")
    cap_u, cap_v = 36, 18
    cap_verts = []
    for iv in range(cap_v + 1):
        tv = iv / cap_v
        el = math.radians(88.0 - tv * 144.0)  # +88° all the way down to -56° rear nape!
        row = []
        for iu in range(cap_u):
            az = (iu / cap_u) * math.tau - math.pi
            abs_az = abs(math.degrees(az))
            el_adj = el
            if abs_az < 52.0:
                # Low macaque hairline sweeping right down near brow ridge (`el = 14°` center, `4°` temples)!
                min_el = math.radians(15.0 - (abs_az / 52.0) * 11.0)
                el_adj = max(el, min_el)
            elif abs_az < 86.0:
                min_el = math.radians(4.0 - ((abs_az - 52.0) / 34.0) * 44.0)
                el_adj = max(el, min_el)
            d = Vector((math.sin(az) * math.cos(el_adj), -math.cos(az) * math.cos(el_adj), math.sin(el_adj)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + d * 0.25, -d, 0.34)
            hit, nrm = project(skull_c + d * 0.12) if hit is None else (hit, nrm.normalized())
            # Proud 5.5mm dark fur base shell on rear/crown so ZERO pale scalp ever pokes through back of skull!
            proud = 0.0025 if (abs_az < 55.0 and math.degrees(el_adj) < 20.0) else 0.0058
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
    link_bmesh("Fur_Scalp_Cap", bm_cap, get_mat("mat_fur_scalp_cap", (0.12, 0.08, 0.05, 1.0)), parent=head_pivot)

    bm_fur = bmesh.new()
    uv_fur = bm_fur.loops.layers.uv.new("UVMap")

    def spawn_tangent_fur_lock(
        root_p: Vector,
        surf_n: Vector,
        guide_dir: Vector,
        length: float,
        base_width: float,
        loft_out: float,
        segs: int = 6,
        camber: float = 0.22,
        curl: float = 0.0028,
        hug_surface: bool = True,
    ) -> None:
        """Grow a sleek, tapered, surface-hugging fur lock (zero stiff radial paper-petal look!)."""
        n = surf_n.normalized()
        g = guide_dir.normalized()
        # Project guide tangent along skull/cheek surface so fur sweeps organically like ref-04!
        tang = g - n * (g.dot(n) * (0.72 if hug_surface else 0.30))
        tang = g if tang.length < 1e-4 else tang.normalized()

        pts, nrms, widths = [], [], []
        phase = rng.uniform(0.0, math.tau)
        cur = root_p.copy()
        step_l = length / (segs - 1)

        for i in range(segs):
            t = i / (segs - 1)
            if hug_surface and i > 0:
                sp, sn = project(cur)
                # Blend smoothly from surface hugging at root to lively flared wispy tips!
                base_p = sp.lerp(cur, t * 0.55)
                n_loc = sn
            else:
                base_p = cur
                n_loc = n
            side_v = tang.cross(n_loc)
            side_v = Vector((1, 0, 0)) if side_v.length < 1e-4 else side_v.normalized()
            embed = -0.0012 * (1.0 - smoothstep(0.0, 0.20, t))
            loft = loft_out * (t ** 1.15)
            wave = math.sin(t * math.pi * 1.5 + phase) * curl * t
            pts.append(base_p + n_loc * (embed + loft) + side_v * wave)
            nrms.append(n_loc)
            # Slender tapered lock profile (no chunky broad paper strips!)
            w_t = (1.0 - 0.72 * (t ** 1.25)) * (0.85 + 0.20 * math.sin(t * math.pi))
            widths.append(base_width * max(0.18, w_t))
            cur = base_p + tang * step_l

        add_hair_ribbon(bm_fur, uv_fur, pts, widths, nrms, camber=camber)

    # Tier A: Dense Spiky Crown Mane + Low Macaque Forehead Hairline + Full Overlapping Nape Coverage (560 locks!)
    for el_deg, count, l_r, w_r, loft_r, hug in [
        (78, 24, (0.048, 0.072), (0.015, 0.021), (0.012, 0.022), False),
        (64, 38, (0.054, 0.084), (0.015, 0.021), (0.014, 0.025), False),
        (50, 48, (0.056, 0.088), (0.014, 0.020), (0.012, 0.023), False),
        (36, 54, (0.054, 0.082), (0.014, 0.020), (0.010, 0.020), True),
        (22, 54, (0.052, 0.078), (0.014, 0.021), (0.008, 0.017), True),
        (12, 52, (0.050, 0.074), (0.015, 0.022), (0.007, 0.015), True),
        (0, 46, (0.050, 0.074), (0.016, 0.024), (0.007, 0.014), True),
        (-14, 42, (0.050, 0.074), (0.018, 0.026), (0.007, 0.014), True),
        (-28, 38, (0.048, 0.070), (0.018, 0.026), (0.006, 0.013), True),
        (-42, 30, (0.044, 0.064), (0.018, 0.024), (0.006, 0.012), True),
    ]:
        for j in range(count):
            az_deg = -180.0 + (j + rng.uniform(-0.32, 0.32)) * (360.0 / count)
            abs_az = abs(az_deg)
            # Low authentic macaque forehead hairline (stops ~1.2cm above heavy brow ridge, wraps seamlessly into temples!)
            if abs_az < 42 and el_deg < 12:
                continue
            if abs_az < 70 and el_deg < -2:
                continue
            az = math.radians(az_deg)
            el = math.radians(el_deg + rng.uniform(-3.0, 3.0))
            dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.25, -dir0, 0.34)
            if hit is None:
                continue
            nrm = nrm.normalized()
            if abs(hit.x) > 0.074 and -0.026 < hit.y < 0.028 and hit.z < eye_z_mid + 0.018:
                continue
            if el_deg >= 10 and abs_az < 110:
                guide = Vector((math.sin(az) * 0.48, 0.46, 0.82 + rng.uniform(-0.14, 0.14)))
            elif el_deg >= 28:
                guide = Vector((math.sin(az) * 0.32, 0.50, 0.72 + rng.uniform(-0.14, 0.14)))
            else:
                guide = Vector((math.sin(az) * 0.20, 0.18, -0.96))
            spawn_tangent_fur_lock(
                hit, nrm, guide,
                length=rng.uniform(*l_r),
                base_width=rng.uniform(*w_r),
                loft_out=rng.uniform(*loft_r),
                segs=6, camber=0.22, curl=0.0032, hug_surface=hug,
            )

    # Extra low forehead-to-temple upward-sweeping hairline locks (matching ref-04: sweeps UP into spiky mane, NEVER down!)
    for k in range(38):
        az_deg = -66.0 + (k / 37.0) * 132.0 + rng.uniform(-1.5, 1.5)
        for el_deg in [14.0, 20.0, 27.0]:
            az, el = math.radians(az_deg), math.radians(el_deg + rng.uniform(-1.2, 1.2))
            dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.24, -dir0, 0.32)
            if hit is None:
                continue
            guide = Vector((math.sin(az) * 0.52, 0.46, 0.84))
            spawn_tangent_fur_lock(
                hit, nrm.normalized(), guide,
                length=rng.uniform(0.044, 0.068),
                base_width=rng.uniform(0.012, 0.017),
                loft_out=rng.uniform(0.006, 0.014),
                segs=6, camber=0.20, curl=0.0024, hug_surface=False,
            )

    # Tier B: Fine Sculpted Swept Eyebrow Fur Tufts (hugging heavy brow ridge!)
    for side_sgn in [-1.0, 1.0]:
        for k in range(24):
            t = k / 23.0
            bx = side_sgn * (0.007 + t * 0.046)
            bz = brow_c_z - 0.002 + 0.007 * t - 0.002 * (t * t)
            hit, nrm, _, _ = bvh.ray_cast(Vector((bx, -0.14, bz)), Vector((0.0, 1.0, 0.0)), 0.12)
            if hit is None:
                continue
            guide = Vector((side_sgn * 0.88, 0.22, 0.30 + 0.20 * t))
            spawn_tangent_fur_lock(
                hit, nrm.normalized(), guide,
                length=rng.uniform(0.016, 0.026) * (0.75 + 0.45 * t),
                base_width=rng.uniform(0.006, 0.009),
                loft_out=rng.uniform(0.002, 0.005),
                segs=5, camber=0.18, curl=0.0012, hug_surface=True,
            )

    # Tier C: Continuous Unified Macaque Cheek Ruffs, Sideburns & Pointed Chin Beard (matching ref-04: sweeps across lower cheekbones right into beard!)
    for side_sgn in [-1.0, 1.0]:
        for row_i in range(7):
            for col_i in range(22):
                u_t = col_i / 21.0
                v_t = row_i / 6.0
                # Inner facial fur border hugs lower cheekbones closely & merges continuously into jaw beard!
                inner_x = 0.018 + 0.022 * math.sin((1.0 - u_t) * math.pi * 0.72) + 0.005 * (1.0 - u_t)
                outer_x = 0.066 + 0.014 * math.sin(u_t * math.pi)
                x = side_sgn * (inner_x + (outer_x - inner_x) * v_t + rng.uniform(-0.0025, 0.0025))
                z = (eye_z_mid + 0.006) + ((chin_0.z - 0.008) - (eye_z_mid + 0.006)) * u_t + rng.uniform(-0.0035, 0.0035)
                if abs(x) < 0.028 and z > lips_0.z - 0.010:
                    continue
                ray_o = Vector((x + side_sgn * 0.05, -0.15, z))
                ray_d = Vector((-side_sgn * 0.32, 0.95, 0.0)).normalized()
                hit, nrm, _, _ = bvh.ray_cast(ray_o, ray_d, 0.22)
                if hit is None or hit.y > 0.025:
                    continue
                guide = Vector((side_sgn * (0.52 + 0.28 * v_t), 0.30 + 0.18 * v_t, -0.78 - 0.12 * u_t))
                spawn_tangent_fur_lock(
                    hit, nrm.normalized(), guide,
                    length=rng.uniform(0.028, 0.046) * (0.80 + 0.42 * v_t),
                    base_width=rng.uniform(0.009, 0.014),
                    loft_out=rng.uniform(0.004, 0.011),
                    segs=5, camber=0.20, curl=0.0020, hug_surface=True,
                )

    # Pointed Chin Beard (110 fine tapered beard locks!)
    for row_i in range(4):
        for col_i in range(28):
            t_x = (col_i / 27.0) * 2.0 - 1.0
            t_r = row_i / 3.0
            x = t_x * 0.050 + rng.uniform(-0.0025, 0.0025)
            z = (lips_0.z - 0.014) - t_r * 0.034 + abs(t_x) * 0.010
            hit, nrm, _, _ = bvh.ray_cast(Vector((x, -0.14, z)), Vector((-t_x * 0.28, 0.94, 0.14)).normalized(), 0.20)
            if hit is None:
                continue
            cw = 1.0 - abs(t_x)
            guide = Vector((t_x * 0.22, 0.14 + 0.16 * t_r, -0.96))
            spawn_tangent_fur_lock(
                hit, nrm.normalized(), guide,
                length=rng.uniform(0.026, 0.048) * (0.72 + 0.46 * cw),
                base_width=rng.uniform(0.0085, 0.0135),
                loft_out=rng.uniform(0.004, 0.010),
                segs=5, camber=0.20, curl=0.0020, hug_surface=True,
            )

    link_bmesh("FUR_CARDS", bm_fur, get_mat("mat_wukong_fur", (0.34, 0.24, 0.14, 1.0)), parent=head_pivot)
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
# 2. Cluster 1: Topknot Phoenix-Wing Purple-Gold Crown (`CROWN_PHOENIX`) + Arched 1.35m Plumes
# ---------------------------------------------------------------------------

def build_phoenix_crown_and_plumes(head_pivot: bpy.types.Object) -> tuple[bpy.types.Object, list[str], list[str]]:
    """
    Authentic Black Myth: Wukong Golden Feng-Tail Crown (凤翅紫金冠, matching ref-02 & ref-03):
    Seated cleanly atop the spiky crown mane (zero forehead clipping!) with a delicate golden
    hairline fillet, tiered purple-gold topknot tower, twin sculpted phoenix wings, and twin
    gracefully arching 1.35m banded pheasant tail plumes!
    """
    crown_root = make_empty("CROWN_PHOENIX", local_pos=(0.0, 0.016, 0.222), parent=head_pivot)

    bm_gold = bmesh.new()
    uv_gold = bm_gold.loops.layers.uv.new("UVMap")
    bm_purple = bmesh.new()
    uv_purple = bm_purple.loops.layers.uv.new("UVMap")
    bm_turq = bmesh.new()
    uv_turq = bm_turq.loops.layers.uv.new("UVMap")

    # 1) Tiered Topknot Purple-Gold Crown Base & Lotus Tower (sits snugly ABOVE hair, zero forehead clip!)
    tower_profile = [
        (-0.008, 0.056, 0.060),
        (0.012, 0.052, 0.056),
        (0.042, 0.048, 0.052),
        (0.075, 0.056, 0.058),
        (0.108, 0.062, 0.064),
        (0.132, 0.052, 0.054),
        (0.148, 0.032, 0.034),
    ]
    t_rings = [(Vector((0.0, 0.008, z)), rx, ry, 0.0) for z, rx, ry in tower_profile]
    add_lofted_tube(
        bm_purple, uv_purple, t_rings, radial_segs=28, cap_start=True, cap_end=True,
        profile_fn=lambda ri, tv, phi: (1.0 + 0.07 * math.cos(phi * 8.0), 1.0 + 0.07 * math.cos(phi * 8.0), 0.0),
        u_repeat=2.0, v_repeat=1.5,
    )

    # Ornate scalloped golden collar bezel encircling topknot base
    bezel_pts = [Vector((math.cos(k / 28.0 * math.tau) * 0.061, 0.008 + math.sin(k / 28.0 * math.tau) * 0.064, 0.004)) for k in range(29)]
    add_spline_tube(bm_gold, uv_gold, bezel_pts, [0.0085] * len(bezel_pts), 8, cap=False)

    # 8 vertical golden lotus ribs + turquoise cabochon inlays
    for i in range(8):
        ang = (i / 8.0) * math.tau
        rib_pts = []
        rib_rads = []
        for k in range(9):
            t = k / 8.0
            rad = 0.053 + 0.014 * math.sin(t * math.pi * 0.9)
            z = 0.004 + t * 0.144
            rib_pts.append(Vector((math.cos(ang) * rad, 0.008 + math.sin(ang) * (rad * 1.04), z)))
            rib_rads.append(0.0048 * (1.0 - 0.30 * t))
        add_spline_tube(bm_gold, uv_gold, rib_pts, rib_rads, 6)
        add_uv_sphere(bm_turq, uv_turq, Vector((math.cos(ang) * 0.058, 0.008 + math.sin(ang) * 0.060, 0.064)), 0.0048, 0.0048, 0.0064, 10, 6)

    # Central sculpted flaming phoenix-crest finial on front of crown
    add_curved_plate(
        bm_gold, uv_gold, 10, 8,
        lambda u, v: Vector((
            (u - 0.5) * 0.062 * (1.0 - 0.62 * (v ** 1.4)),
            -0.052 - 0.014 * math.sin(v * math.pi),
            0.008 + v * 0.145,
        )),
        thickness=0.006, u_scale=0.9, v_scale=1.2,
    )
    add_uv_sphere(bm_turq, uv_turq, Vector((0.0, -0.068, 0.078)), 0.0068, 0.0048, 0.010, 12, 8)

    # 2) Twin Sweeping Sculpted Golden Phoenix Wings (`凤翅`) flanking the topknot crown!
    for sgn in [-1.0, 1.0]:
        for scale_w, z_off, sweep_y in [(1.0, 0.036, 0.008), (0.76, 0.016, 0.022)]:
            def eval_wing(u: float, v: float, s=sgn, sw=scale_w, zo=z_off, sy=sweep_y) -> Vector:
                x = s * (0.052 + u * 0.118 * sw + 0.018 * math.sin(v * math.pi) * u)
                y = sy + 0.030 * (u ** 1.3) - 0.018 * math.sin(v * math.pi)
                scallop = 0.008 * math.sin(v * math.pi * 5.0) * (u ** 1.5)
                z = zo + u * 0.082 * sw + (v - 0.35) * (0.058 * sw * (0.55 + 0.55 * math.sin(u * math.pi * 0.85))) + scallop
                return Vector((x, y, z))
            add_curved_plate(bm_gold, uv_gold, 10, 8, eval_wing, thickness=0.005, u_scale=1.0, v_scale=1.0)

        # Twin ornate plume sockets rising from crown rear-top
        add_spline_tube(bm_gold, uv_gold, [
            Vector((sgn * 0.028, 0.018, 0.120)),
            Vector((sgn * 0.044, 0.032, 0.158)),
            Vector((sgn * 0.058, 0.048, 0.190)),
        ], [0.010, 0.0085, 0.0072], 8)

    link_bmesh("Crown_Gold_Filigree", bm_gold, get_mat("mat_gold_relief", (0.78, 0.60, 0.24, 1.0), 0.94, 0.26), parent=crown_root)
    link_bmesh("Crown_Purple_Gold", bm_purple, get_mat("mat_purple_gold", (0.38, 0.20, 0.18, 1.0), 0.90, 0.30), parent=crown_root)
    link_bmesh("Crown_Turquoise_Inlay", bm_turq, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=crown_root)

    # 3) Twin Gracefully Arching 1.35m Reeve's Pheasant Tail Plumes (`PLUME_L_0..4` & `PLUME_R_0..4`)
    #    Classic sweeping opera-plume S-arch: rises steeply out of crown, flares gracefully outward & sweeps backward!
    plume_l_names: list[str] = []
    plume_r_names: list[str] = []
    plume_mat = get_mat("mat_phoenix_plume", (0.76, 0.40, 0.14, 1.0), 0.05, 0.38)

    for side_name, sgn, name_list in [("L", 1.0, plume_l_names), ("R", -1.0, plume_r_names)]:
        total_segs = 5
        sub_steps = 9

        def eval_plume_spine(t: float, s=sgn) -> Vector:
            # Regal 1.35m S-arch pheasant plume: rises gracefully upward & outward, sweeping smoothly back (zero sharp hook tip!)
            x = s * (0.056 + 0.46 * math.sin(t * math.pi * 0.72) + 0.16 * (t ** 1.35))
            y = 0.048 + 0.58 * (t ** 1.45)
            z = 0.186 + 0.86 * math.sin(t * math.pi * 0.62) - 0.05 * (t ** 2.2)
            return Vector((x, y, z))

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
                tang = (pt_next - pt)
                tang = Vector((0, 0.5, 0.8)).normalized() if tang.length < 1e-6 else tang.normalized()
                ref_face = Vector((sgn * 0.22, -0.94, 0.18)).normalized()
                side_w = tang.cross(ref_face)
                side_w = Vector((1, 0, 0)) if side_w.length < 1e-4 else side_w.normalized()
                face_n = side_w.cross(tang).normalized()
                half_w = 0.008 + 0.024 * math.sin(math.pow(t_g, 0.70) * math.pi * 0.94)
                camber_h = half_w * 0.22
                rows_p.append((t_g, [
                    bm_p.verts.new(pt - side_w * half_w - face_n * (camber_h * 0.35)),
                    bm_p.verts.new(pt - side_w * (half_w * 0.42) + face_n * (camber_h * 0.45)),
                    bm_p.verts.new(pt + face_n * (camber_h * 1.1)),
                    bm_p.verts.new(pt + side_w * (half_w * 0.42) + face_n * (camber_h * 0.45)),
                    bm_p.verts.new(pt + side_w * half_w - face_n * (camber_h * 0.35)),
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
            quill_rads = [0.0022 * (1.0 - 0.65 * (t_start + (k / sub_steps) * (t_end - t_start))) for k in range(sub_steps + 1)]
            add_spline_tube(bm_p, uv_p, quill_pts, quill_rads, 5, cap=False)

            link_bmesh(f"Plume_{side_name}_Mesh_{seg_i}", bm_p, plume_mat, parent=seg_node)
            parent_node = seg_node
            prev_pivot = seg_pivot

    return crown_root, plume_l_names, plume_r_names


# ---------------------------------------------------------------------------
# 3. Cluster 2: `UNDER_CHAINMAIL` & Athletic V-Tapered Under-Body (Zero Face-UV Bleed!)
# ---------------------------------------------------------------------------

def build_under_chainmail_torso(chest_pivot: bpy.types.Object, hips_pivot: bpy.types.Object, neck_pivot: bpy.types.Object) -> bpy.types.Object:
    under_root = make_empty("UNDER_CHAINMAIL", (0.0, 0.0, 0.0), parent=chest_pivot)

    bm_mail = bmesh.new()
    uv_mail = bm_mail.loops.layers.uv.new("UVMap")
    bm_silk = bmesh.new()
    uv_silk = bm_silk.loops.layers.uv.new("UVMap")

    # Dramatic Athletic V-Tapered Chainmail Hauberk (`narrow waist 0.135m -> broad chest 0.220m`)!
    torso_rings = [
        (Vector((0.0, 0.006, -0.26)), 0.136, 0.104, 0.0),
        (Vector((0.0, 0.004, -0.17)), 0.142, 0.110, 0.0),
        (Vector((0.0, 0.000, -0.06)), 0.168, 0.128, 0.0),
        (Vector((0.0, -0.006, 0.04)), 0.198, 0.144, 0.0),
        (Vector((0.0, -0.008, 0.13)), 0.218, 0.146, 0.0),
        (Vector((0.0, -0.004, 0.20)), 0.204, 0.130, 0.0),
        (Vector((0.0, 0.004, 0.25)), 0.118, 0.096, 0.0),
    ]

    def torso_anatomy(ri: int, tv: float, phi: float) -> tuple[float, float, float]:
        is_front = max(0.0, -math.sin(phi))
        is_back = max(0.0, math.sin(phi))
        pec_swell = math.exp(-((tv - 0.68) / 0.20) ** 2) * (math.sin(abs(math.cos(phi)) * math.pi) ** 0.8) * is_front
        lat_flare = math.exp(-((tv - 0.74) / 0.24) ** 2) * (abs(math.cos(phi)) ** 1.2)
        spine_groove = math.exp(-((abs(math.cos(phi))) / 0.18) ** 2) * is_back * 0.07
        return (1.0 + 0.08 * lat_flare, 1.0 + 0.12 * pec_swell - spine_groove, 0.0)

    add_lofted_tube(bm_mail, uv_mail, torso_rings, radial_segs=28, profile_fn=torso_anatomy, u_repeat=3.0, v_repeat=2.4)

    for sgn in [-1.0, 1.0]:
        add_uv_sphere(bm_mail, uv_mail, Vector((sgn * 0.208, 0.002, 0.165)), 0.074, 0.072, 0.070, 14, 10)

    # High pleated crimson silk collar framing the neck
    collar_rings = [
        (Vector((0.0, 0.006, 0.215)), 0.104, 0.096, 0.0),
        (Vector((0.0, 0.008, 0.258)), 0.086, 0.084, 0.0),
        (Vector((0.0, 0.010, 0.296)), 0.076, 0.076, 0.0),
    ]
    add_lofted_tube(
        bm_silk, uv_silk, collar_rings, radial_segs=24, cap_start=False, cap_end=False,
        profile_fn=lambda ri, tv, phi: (1.0 + 0.03 * math.sin(phi * 14.0), 1.0 + 0.03 * math.sin(phi * 14.0), -0.018 * max(0.0, -math.sin(phi)) * tv),
        u_repeat=2.0, v_repeat=0.6,
    )

    link_bmesh("Under_Chainmail_Hauberk", bm_mail, get_mat("mat_chainmail", (0.24, 0.22, 0.20, 1.0), 0.85, 0.42), parent=under_root)
    link_bmesh("Under_Silk_Collar", bm_silk, get_mat("mat_imperial_silk", (0.34, 0.05, 0.05, 1.0), 0.05, 0.45), parent=under_root)

    # Muscular neck using clean `mat_body_skin` (NEVER face-scan Map-COL!)
    bm_neck = bmesh.new()
    uv_neck = bm_neck.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_neck, uv_neck, [
        (Vector((0.0, 0.008, -0.04)), 0.070, 0.068, 0.0),
        (Vector((0.0, 0.006, 0.02)), 0.062, 0.062, 0.0),
        (Vector((0.0, 0.003, 0.08)), 0.059, 0.060, 0.0),
    ], radial_segs=20)
    link_bmesh("Under_Warrior_Neck", bm_neck, get_mat("mat_body_skin", (0.52, 0.34, 0.24, 1.0)), parent=neck_pivot)

    bm_pelv = bmesh.new()
    uv_pelv = bm_pelv.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_pelv, uv_pelv, [
        (Vector((0.0, 0.008, -0.14)), 0.160, 0.124, 0.0),
        (Vector((0.0, 0.006, -0.04)), 0.156, 0.120, 0.0),
        (Vector((0.0, 0.005, 0.06)), 0.144, 0.110, 0.0),
    ], radial_segs=24, u_repeat=2.4, v_repeat=1.0)
    link_bmesh("Under_Pelvis_Chainmail", bm_pelv, get_mat("mat_chainmail", (0.24, 0.22, 0.20, 1.0), 0.85, 0.42), parent=hips_pivot)

    return under_root


# ---------------------------------------------------------------------------
# 4. Cluster 3: `CUIRASS_DRAGON` (V-Tapered Lamellar Cuirass + 护心镜 + 饕餮 + Curved Silk Cords)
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

    # Heroic V-tapered dragon-scale front cuirass (`rx: 0.148m waist -> 0.232m broad chest`)!
    def eval_front_cuirass(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(168.0)
        z = -0.235 + v * 0.465
        if v > 0.78:
            z -= 0.044 * math.cos(ang * 1.4) * smoothstep(0.78, 1.0, v)
        rx = 0.148 + 0.088 * smoothstep(0.0, 0.78, v) - 0.022 * smoothstep(0.84, 1.0, v)
        ry = 0.118 + 0.046 * math.sin(v * math.pi * 0.88)
        pec = 0.015 * math.exp(-((v - 0.68) / 0.16) ** 2) * math.sin(abs(ang) * 1.9)
        return Vector((math.sin(ang) * rx, -math.cos(ang) * (ry + pec) - 0.008, z))

    add_curved_plate(bm_scales, uv_scales, 22, 16, eval_front_cuirass, thickness=0.010, u_scale=1.8, v_scale=1.6)

    def eval_back_cuirass(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(158.0)
        z = -0.225 + v * 0.450
        rx = 0.146 + 0.082 * smoothstep(0.0, 0.78, v) - 0.018 * smoothstep(0.84, 1.0, v)
        ry = 0.118 + 0.036 * math.sin(v * math.pi * 0.85)
        return Vector((math.sin(ang) * rx, math.cos(ang) * ry + 0.010, z))

    add_curved_plate(bm_scales, uv_scales, 16, 12, eval_back_cuirass, thickness=0.009, u_scale=1.6, v_scale=1.5)

    # Raised antique-gold filigree collar border
    collar_pts = [eval_front_cuirass(k / 18.0, 0.98) + Vector((0, -0.007, 0.004)) for k in range(19)]
    add_spline_tube(bm_gold, uv_gold, collar_pts, [0.0095] * len(collar_pts), 8)

    # 3 stepped overlapping golden abdominal lames (matching V-taper snugly!)
    for vb in [0.08, 0.22, 0.36]:
        def eval_rib(u: float, v: float, base_v=vb) -> Vector:
            p = eval_front_cuirass(0.15 + u * 0.70, base_v + v * 0.11)
            return p + Vector((0.0, -0.007 - 0.004 * (1.0 - v), 0.0))
        add_curved_plate(bm_gold, uv_gold, 14, 4, eval_rib, thickness=0.006, u_scale=1.4, v_scale=0.45)

    # Twin Iconic Circular Breast-Mirror Medallions (`护心镜`, ref-01 & ref-03!)
    for sgn in [-1.0, 1.0]:
        mc = Vector((sgn * 0.086, -0.172, 0.098))
        rot_y = sgn * 0.28
        rot_m = Euler((-0.14, rot_y, 0.0), "XYZ").to_matrix()
        for r_ring, y_off, thick in [(0.064, 0.000, 0.009), (0.052, -0.005, 0.006), (0.025, -0.011, 0.007)]:
            ring_pts = [mc + rot_m @ Vector((math.cos(k / 24.0 * math.tau) * r_ring, y_off, math.sin(k / 24.0 * math.tau) * r_ring)) for k in range(25)]
            add_spline_tube(bm_gold, uv_gold, ring_pts, [thick] * len(ring_pts), 7, cap=False)
        add_uv_sphere(bm_gold, uv_gold, mc + rot_m @ Vector((0, -0.004, 0)), 0.058, 0.015, 0.058, 18, 10, (-0.14, rot_y, 0.0))
        for k in range(12):
            a = (k / 12.0) * math.tau
            add_uv_sphere(bm_gold, uv_gold, mc + rot_m @ Vector((math.cos(a) * 0.057, -0.009, math.sin(a) * 0.057)), 0.0042, 0.0042, 0.0042, 7, 5)
        # Ornate shoulder-strap gold buckle clasps
        s_top = Vector((sgn * 0.094, -0.118, 0.214))
        s_bot = Vector((sgn * 0.090, -0.168, 0.154))
        add_spline_tube(bm_gold, uv_gold, [s_top, s_bot], [0.011, 0.011], 6, oval_y=0.45)
        add_uv_sphere(bm_gold, uv_gold, s_bot, 0.014, 0.009, 0.014, 10, 6)

    # Central Sternum Sculpted Taotie Beast Relief (`护胸兽面`)
    tc = Vector((0.0, -0.180, 0.146))
    add_uv_sphere(bm_gold, uv_gold, tc, 0.032, 0.015, 0.024, 12, 8)
    for sgn in [-1.0, 1.0]:
        add_spline_tube(bm_gold, uv_gold, [
            tc + Vector((sgn * 0.008, -0.010, 0.008)),
            tc + Vector((sgn * 0.026, -0.014, 0.020)),
            tc + Vector((sgn * 0.044, -0.005, 0.014)),
        ], [0.0055, 0.0048, 0.0022], 6)
        add_spline_tube(bm_gold, uv_gold, [
            tc + Vector((sgn * 0.012, -0.012, -0.008)),
            tc + Vector((sgn * 0.030, -0.008, -0.018)),
            tc + Vector((sgn * 0.042, 0.000, -0.008)),
        ], [0.0042, 0.0036, 0.0020], 6)

    # Smooth Curved Braided Crimson Silk Cords hugging chest contours + Turquoise Collar Beads (zero stick geometry!)
    for sgn in [-1.0, 1.0]:
        cord_pts = []
        for k in range(13):
            t = k / 12.0
            u_c = 0.5 + sgn * (0.04 + 0.08 * math.sin(t * math.pi * 0.85) * (1.0 - t) + 0.26 * (t ** 2.2))
            v_c = 0.94 - t * 0.62
            p = eval_front_cuirass(u_c, v_c)
            cord_pts.append(p + Vector((0.0, -0.012, 0.0)))
        add_spline_tube(bm_cord, uv_cord, cord_pts, [0.0062] * len(cord_pts), 7)
        for bi in range(3):
            p = eval_front_cuirass(0.5 + sgn * (0.06 + bi * 0.035), 0.84 + bi * 0.04)
            add_uv_sphere(bm_turq, uv_turq, p + Vector((0, -0.014, 0)), 0.0055, 0.0055, 0.0055, 10, 6)

    # Smooth sculpted central bow-knot tassel loop below medallions
    for sgn in [-1.0, 1.0]:
        loop_pts = []
        for k in range(13):
            a = (k / 12.0) * math.tau
            x = sgn * (0.022 + 0.022 * math.cos(a))
            z = -0.005 + 0.013 * math.sin(a)
            y = -0.178 - 0.006 * math.cos(a * 0.5)
            loop_pts.append(Vector((x, y, z)))
        add_spline_tube(bm_cord, uv_cord, loop_pts, [0.0056] * len(loop_pts), 6, cap=False)

    link_bmesh("Cuirass_Dragon_Scales", bm_scales, get_mat("mat_gold_scales", (0.72, 0.55, 0.22, 1.0), 0.94, 0.28), parent=cuirass_root)
    link_bmesh("Cuirass_Gold_Relief", bm_gold, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=cuirass_root)
    link_bmesh("Cuirass_Crimson_Cords", bm_cord, get_mat("mat_imperial_silk", (0.42, 0.07, 0.07, 1.0), 0.05, 0.46), parent=cuirass_root)
    link_bmesh("Cuirass_Turquoise_Beads", bm_turq, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=cuirass_root)

    return cuirass_root


# ---------------------------------------------------------------------------
# 5. Cluster 4: Massive Integrated `PAULDRON_L` & `PAULDRON_R` (吞肩兽龙鳞肩甲)
# ---------------------------------------------------------------------------

def build_beast_pauldron(shoulder_pivot: bpy.types.Object, side_name: str, sgn: float) -> bpy.types.Object:
    """
    Broad, heroic sculpted Beast-Head Pauldron (`吞肩兽`) extending snugly inward right up
    to the collarbone & cascading over the entire upper arm (ZERO exposed shoulder ball gap!).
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

    # 1) Massive Sweeping Domed Pauldron Shell enveloping inner collar all the way around outer deltoid (ZERO shoulder gap!)
    def eval_cap(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(240.0)
        el = math.radians(90.0 - v * 108.0)
        r_out = 0.122 + 0.024 * v
        x = sgn * (-0.042 + math.cos(el) * math.cos(ang * 0.42) * r_out + 0.042 * v)
        y = math.sin(ang) * math.cos(el * 0.52) * (0.116 + 0.022 * v)
        z = 0.012 + math.sin(el) * 0.100
        return Vector((x, y, z))

    add_curved_plate(bm_gold, uv_gold, 16, 12, eval_cap, thickness=0.0095, u_scale=1.6, v_scale=1.2)

    # Tall sculpted inner shoulder wing-collar guard (iconic high silhouette from ref-04 & ref-05!)
    def eval_wing_guard(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(150.0)
        x = sgn * (-0.032 + v * 0.036)
        y = math.sin(ang) * (0.095 + v * 0.016)
        z = 0.048 + v * 0.068 * math.cos(ang * 0.55)
        return Vector((x, y, z))
    add_curved_plate(bm_gold, uv_gold, 12, 6, eval_wing_guard, thickness=0.008, u_scale=1.2, v_scale=0.6)

    # 2) Fierce Sculpted 3D `吞肩兽` Dragon-Beast Head gripping the outer shoulder!
    bc = Vector((sgn * 0.112, -0.014, 0.022))
    add_uv_sphere(bm_gold, uv_gold, bc + Vector((0, 0, 0.028)), 0.048, 0.060, 0.042, 14, 10)
    add_uv_sphere(bm_gold, uv_gold, bc + Vector((sgn * 0.028, -0.014, -0.008)), 0.038, 0.048, 0.028, 12, 8)
    for dy_s in [-1.0, 1.0]:
        add_uv_sphere(bm_gold, uv_gold, bc + Vector((sgn * 0.046, dy_s * 0.022 - 0.010, -0.002)), 0.015, 0.015, 0.013, 8, 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.016, dy_s * 0.012, 0.046)),
            bc + Vector((sgn * 0.038, dy_s * 0.036, 0.042)),
            bc + Vector((sgn * 0.024, dy_s * 0.052, 0.018)),
        ], [0.0095, 0.0082, 0.0045], 6)
        # Bold curved dragon horns crowning the pauldron
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((0.0, dy_s * 0.026, 0.050)),
            bc + Vector((-sgn * 0.012, dy_s * 0.038, 0.095)),
            bc + Vector((sgn * 0.008, dy_s * 0.046, 0.132)),
        ], [0.0098, 0.0072, 0.0026], 6)
        # Bared curved fangs biting down over the scale lames
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.036, dy_s * 0.026 - 0.010, -0.018)),
            bc + Vector((sgn * 0.040, dy_s * 0.030 - 0.010, -0.046)),
        ], [0.0066, 0.0018], 5)

    # 3) Cascading 3-Tier Overlapping Physical 3D Golden Dragon-Scale Pauldron Lames (full wrap around deltoid!)
    for tier_i, (z_top, r_arc, n_scales, sc_w, sc_l) in enumerate([
        (-0.020, 0.122, 10, 0.044, 0.058),
        (-0.068, 0.132, 11, 0.044, 0.060),
        (-0.116, 0.142, 12, 0.042, 0.056),
    ]):
        for si in range(n_scales):
            frac = (si + 0.5) / n_scales
            ang = (frac - 0.5) * math.radians(235.0)
            ox = sgn * (0.032 + math.cos(ang * 0.48) * r_arc)
            oy = math.sin(ang) * (r_arc * 0.92)
            origin = Vector((ox, oy, z_top))
            n_ax = Vector((sgn * math.cos(ang * 0.48), math.sin(ang) * 0.85, 0.18)).normalized()
            y_ax = Vector((sgn * 0.16, 0.0, -0.98)).normalized()
            x_ax = y_ax.cross(n_ax).normalized()
            # Keep dragon scales richly golden; reserve antique kingfisher enamel for every 3rd outer scalloped accent
            use_turq = (tier_i == 2 and si % 3 == 1)
            add_sculpted_scale_tile(bm_turq if use_turq else bm_scales, uv_turq if use_turq else uv_scales, origin, x_ax, y_ax, n_ax, sc_w, sc_l, 0.0048)

    # Smooth curved braided crimson shoulder cord & twin tassels
    cord_pts = [
        Vector((sgn * 0.042, -0.104, 0.028)),
        Vector((sgn * 0.128, -0.078, -0.026)),
        Vector((sgn * 0.152, 0.010, -0.042)),
        Vector((sgn * 0.118, 0.094, -0.020)),
    ]
    add_spline_tube(bm_cord, uv_cord, cord_pts, [0.0062] * len(cord_pts), 6)
    for ti, y_off in enumerate([-0.076, -0.056]):
        t_top = Vector((sgn * 0.142, y_off, -0.032))
        t_mid = Vector((sgn * (0.156 + ti * 0.008), y_off - 0.008, -0.088))
        t_bot = Vector((sgn * (0.160 + ti * 0.010), y_off - 0.012, -0.148 - ti * 0.020))
        add_spline_tube(bm_cord, uv_cord, [t_top, t_mid, t_bot], [0.0042, 0.0052, 0.0072], 6)
        add_uv_sphere(bm_gold, uv_gold, t_top, 0.0078, 0.0078, 0.0078, 8, 6)

    link_bmesh(f"Pauldron_{side_name}_BeastGold", bm_gold, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Scales", bm_scales, get_mat("mat_gold_scales", (0.72, 0.55, 0.22, 1.0), 0.94, 0.28), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Turquoise", bm_turq, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=p_root)
    link_bmesh(f"Pauldron_{side_name}_Cords", bm_cord, get_mat("mat_imperial_silk", (0.42, 0.07, 0.07, 1.0), 0.05, 0.46), parent=p_root)

    return p_root


# ---------------------------------------------------------------------------
# 6. Cluster 5: `TASSETS_WAIST` (Sculpted Fierce Horizontal Taotie Buckle + Tassets + Tiger Pelt)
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
    bm_tiger = bmesh.new()
    uv_tiger = bm_tiger.loops.layers.uv.new("UVMap")

    # Tight athletic waist belt & crimson-gold silk waist sash
    add_lofted_tube(bm_silk, uv_silk, [
        (Vector((0.0, 0.005, -0.026)), 0.166, 0.132, 0.0),
        (Vector((0.0, 0.003, 0.022)), 0.170, 0.136, 0.0),
        (Vector((0.0, 0.005, 0.070)), 0.160, 0.126, 0.0),
    ], radial_segs=28, cap_start=False, cap_end=False, u_repeat=3.0, v_repeat=0.8)

    for z_rim in [-0.022, 0.066]:
        r_pts = [Vector((math.cos(k / 28.0 * math.tau) * 0.170, 0.004 + math.sin(k / 28.0 * math.tau) * 0.136, z_rim)) for k in range(29)]
        add_spline_tube(bm_gold, uv_gold, r_pts, [0.0082] * len(r_pts), 6, cap=False)

    # Fierce Sculpted Horizontal Taotie Dragon-Maw Belt Buckle (curved wide shield relief, NOT a round ball!)
    def eval_buckle_plate(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(78.0)
        z = -0.028 + v * 0.104 + 0.016 * math.cos((u - 0.5) * math.pi) * (2.0 * v - 1.0)
        r = 0.146 + 0.016 * math.cos((u - 0.5) * math.pi) * math.sin(v * math.pi)
        return Vector((math.sin(ang) * (r * 1.12), -math.cos(ang) * r, z))
    add_curved_plate(bm_gold, uv_gold, 12, 8, eval_buckle_plate, thickness=0.012, u_scale=1.2, v_scale=0.9)

    # Sculpted Taotie beast brow arches, nose ridge & flanking horns on belt buckle
    bc = Vector((0.0, -0.160, 0.024))
    add_spline_tube(bm_gold, uv_gold, [bc + Vector((0, -0.012, 0.036)), bc + Vector((0, -0.018, 0.004)), bc + Vector((0, -0.012, -0.028))], [0.010, 0.015, 0.010], 6)
    for sgn in [-1.0, 1.0]:
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.010, -0.016, 0.018)),
            bc + Vector((sgn * 0.042, -0.014, 0.036)),
            bc + Vector((sgn * 0.078, 0.006, 0.024)),
        ], [0.009, 0.008, 0.0038], 6)
        add_spline_tube(bm_gold, uv_gold, [
            bc + Vector((sgn * 0.014, -0.016, -0.014)),
            bc + Vector((sgn * 0.044, -0.010, -0.028)),
            bc + Vector((sgn * 0.074, 0.008, -0.012)),
        ], [0.007, 0.006, 0.0032], 6)
        # Draped crimson silk sash tails flowing down front
        def eval_sash(u: float, v: float, s=sgn) -> Vector:
            x = s * (0.010 + u * 0.044 + v * 0.038)
            y = -0.150 - 0.038 * v - 0.012 * math.sin(v * math.pi)
            z = -0.018 - v * 0.44
            return Vector((x, y, z))
        add_curved_plate(bm_silk, uv_silk, 5, 10, eval_sash, thickness=0.005, u_scale=0.6, v_scale=2.2)

    # Tiger-pelt under-skirt (`虎皮衬摆`)
    def eval_tiger_skirt(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(310.0)
        z = -0.025 - v * 0.36 + 0.024 * math.sin(ang * 5.0) * (v ** 1.4)
        rx = 0.165 + v * 0.076
        ry = 0.132 + v * 0.064
        return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.006, z))
    add_curved_plate(bm_tiger, uv_tiger, 24, 10, eval_tiger_skirt, thickness=0.006, u_scale=2.5, v_scale=1.2)

    # 6 Overlapping Flared Golden Dragon-Scale Tasset Aprons (tighter at waist, dramatic sweep over thighs!)
    tasset_panels = [
        (0.0, 21.0, 0.45, 0.065),
        (54.0, 32.0, 0.56, 0.118),
        (-54.0, 32.0, 0.56, 0.118),
        (114.0, 30.0, 0.52, 0.105),
        (-114.0, 30.0, 0.52, 0.105),
        (180.0, 36.0, 0.48, 0.080),
    ]
    for c_ang_d, h_span_d, drop_l, flare in tasset_panels:
        c_ang, h_span = math.radians(c_ang_d), math.radians(h_span_d)

        def eval_tasset(u: float, v: float, ca=c_ang, hs=h_span, dl=drop_l, fl=flare) -> Vector:
            ang = ca + (u - 0.5) * 2.0 * hs * (0.86 + 0.30 * v)
            rx = 0.172 + v * fl + 0.022 * (v ** 2)
            ry = 0.138 + v * (fl * 0.88) + 0.016 * (v ** 2)
            hem_dip = 0.030 * math.cos((u - 0.5) * math.pi) * (v ** 1.5)
            z = -0.016 - v * dl - hem_dip
            return Vector((math.sin(ang) * rx, -math.cos(ang) * ry + 0.005, z))

        add_curved_plate(bm_scales, uv_scales, 10, 10, eval_tasset, thickness=0.0075, u_scale=1.2, v_scale=1.8)
        border_pts = (
            [eval_tasset(0.02, k / 8.0) for k in range(9)] +
            [eval_tasset(k / 8.0, 0.98) for k in range(1, 9)] +
            [eval_tasset(0.98, 1.0 - k / 8.0) for k in range(1, 9)]
        )
        add_spline_tube(bm_gold, uv_gold, border_pts, [0.0068] * len(border_pts), 6)

        for pi in range(5):
            uf = 0.14 + (pi / 4.0) * 0.72
            p_hem = eval_tasset(uf, 0.97)
            ang = c_ang + (uf - 0.5) * 2.0 * h_span * 1.16
            n_ax = Vector((math.sin(ang), -math.cos(ang), 0.15)).normalized()
            y_ax = Vector((math.sin(ang) * 0.22, -math.cos(ang) * 0.22, -0.97)).normalized()
            x_ax = y_ax.cross(n_ax).normalized()
            use_t = (pi == 2)
            add_sculpted_scale_tile(bm_turq if use_t else bm_gold, uv_turq if use_t else uv_gold, p_hem, x_ax, y_ax, n_ax, 0.036, 0.052, 0.0045)

    link_bmesh("Tassets_Gold_Relief", bm_gold, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=t_root)
    link_bmesh("Tassets_Dragon_Scales", bm_scales, get_mat("mat_gold_scales", (0.72, 0.55, 0.22, 1.0), 0.94, 0.28), parent=t_root)
    link_bmesh("Tassets_Turquoise_Trim", bm_turq, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=t_root)
    link_bmesh("Tassets_Silk_Sash", bm_silk, get_mat("mat_imperial_silk", (0.40, 0.07, 0.08, 1.0), 0.05, 0.44), parent=t_root)
    link_bmesh("Tassets_Tiger_Pelt", bm_tiger, get_mat("mat_tiger_pelt", (0.70, 0.44, 0.16, 1.0), 0.0, 0.72), parent=t_root)

    return t_root


# ---------------------------------------------------------------------------
# 7. Arms (`mat_body_skin`, `点翠飞龙釬` Bracers, 5-Finger Gauntlets) & Legs (`Greaves`, `藕丝步云履`)
# ---------------------------------------------------------------------------

def build_arm_assembly(shoulder_pivot: bpy.types.Object, side_name: str, sgn: float) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object | None]:
    upper_arm = make_empty(f"UpperArm_{side_name}", (sgn * 0.042, 0.0, -0.025), parent=shoulder_pivot)
    forearm = make_empty(f"Forearm_{side_name}", (0.0, 0.0, -0.295), parent=upper_arm)
    hand = make_empty(f"Hand_{side_name}", (0.0, 0.0, -0.265), parent=forearm)

    bm_ua = bmesh.new()
    uv_ua = bm_ua.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_ua, uv_ua, [
        (Vector((0, 0, 0.015)), 0.062, 0.064, 0.0),
        (Vector((0, -0.004, -0.085)), 0.058, 0.064, 0.0),
        (Vector((0, -0.003, -0.195)), 0.052, 0.056, 0.0),
        (Vector((0, 0, -0.295)), 0.046, 0.048, 0.0),
    ], radial_segs=18, u_repeat=1.5, v_repeat=1.5)
    link_bmesh(f"Under_UpperArm_{side_name}", bm_ua, get_mat("mat_chainmail", (0.24, 0.22, 0.20, 1.0), 0.85, 0.42), parent=upper_arm)

    bm_elb = bmesh.new()
    uv_elb = bm_elb.loops.layers.uv.new("UVMap")
    add_uv_sphere(bm_elb, uv_elb, Vector((sgn * 0.018, 0.036, -0.285)), 0.034, 0.028, 0.042, 10, 8)
    link_bmesh(f"Elbow_Guard_{side_name}", bm_elb, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=upper_arm)

    # Clean `mat_body_skin` on muscular forearm (ZERO face-scan UV artifact!)
    bm_fa = bmesh.new()
    uv_fa = bm_fa.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_fa, uv_fa, [
        (Vector((0, 0, 0.010)), 0.048, 0.050, 0.0),
        (Vector((0, -0.003, -0.075)), 0.048, 0.052, 0.0),
        (Vector((0, -0.002, -0.175)), 0.038, 0.040, 0.0),
        (Vector((0, 0, -0.265)), 0.032, 0.030, 0.0),
    ], radial_segs=16)
    link_bmesh(f"Under_Forearm_{side_name}", bm_fa, get_mat("mat_body_skin", (0.52, 0.34, 0.24, 1.0)), parent=forearm)

    bm_wfur = bmesh.new()
    uv_wfur = bm_wfur.loops.layers.uv.new("UVMap")
    for k in range(18):
        a = (k / 18.0) * math.tau
        base_p = Vector((math.cos(a) * 0.034, math.sin(a) * 0.033, -0.228))
        out_n = Vector((math.cos(a), math.sin(a), 0.0)).normalized()
        pts_f = [base_p, base_p + out_n * 0.008 + Vector((0, 0, -0.016)), base_p + out_n * 0.014 + Vector((0, 0, -0.032))]
        add_hair_ribbon(bm_wfur, uv_wfur, pts_f, [0.009, 0.007, 0.003], [out_n] * 3, camber=0.20)
    link_bmesh(f"Wrist_Fur_{side_name}", bm_wfur, get_mat("mat_wukong_fur", (0.34, 0.24, 0.14, 1.0)), parent=forearm)

    # Explodeable `Bracer_L` / `Bracer_R` (`点翠飞龙釬`)
    bracer = make_empty(f"Bracer_{side_name}", (0.0, 0.0, 0.0), parent=forearm)
    bm_bg = bmesh.new()
    uv_bg = bm_bg.loops.layers.uv.new("UVMap")
    bm_bt = bmesh.new()
    uv_bt = bm_bt.loops.layers.uv.new("UVMap")

    def eval_bracer(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(295.0) + (0.0 if sgn > 0 else math.pi)
        r = (0.056 - 0.016 * v) + 0.010 * (1.0 - v) ** 2
        z = -0.014 - v * 0.236 + 0.024 * math.cos((u - 0.5) * math.pi) * (1.0 - v)
        return Vector((math.cos(ang) * r, math.sin(ang) * r, z))

    add_curved_plate(bm_bg, uv_bg, 14, 10, eval_bracer, thickness=0.0068, u_scale=1.6, v_scale=1.6)
    add_spline_tube(bm_bg, uv_bg, [
        Vector((sgn * 0.068, 0.004, -0.005)),
        Vector((sgn * 0.065, 0.006, -0.095)),
        Vector((sgn * 0.056, 0.005, -0.185)),
        Vector((sgn * 0.048, 0.002, -0.245)),
    ], [0.009, 0.011, 0.009, 0.006], 6)

    for dy_s in [-1.0, 1.0]:
        def eval_inlay(u: float, v: float, ds=dy_s) -> Vector:
            ang = (0.0 if sgn > 0 else math.pi) + ds * (0.28 + u * 0.56)
            r = (0.058 - 0.016 * v) + 0.007 * (1.0 - v) ** 2
            z = -0.045 - v * 0.165
            return Vector((math.cos(ang) * r, math.sin(ang) * r, z))
        add_curved_plate(bm_bt, uv_bt, 6, 8, eval_inlay, thickness=0.0045, u_scale=1.0, v_scale=1.0)

    link_bmesh(f"Bracer_{side_name}_Gold", bm_bg, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=bracer)
    link_bmesh(f"Bracer_{side_name}_Turquoise", bm_bt, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=bracer)

    # 5-Finger Articulated Armored Gauntlet Hand (`mat_body_skin` + gold backplate)
    bm_hand_skin = bmesh.new()
    uv_hs = bm_hand_skin.loops.layers.uv.new("UVMap")
    bm_hand_gold = bmesh.new()
    uv_hg = bm_hand_gold.loops.layers.uv.new("UVMap")

    add_lofted_tube(bm_hand_skin, uv_hs, [
        (Vector((0, 0, 0.002)), 0.022, 0.036, 0.0),
        (Vector((0, -0.004, -0.040)), 0.022, 0.044, 0.0),
        (Vector((0, -0.006, -0.082)), 0.018, 0.042, 0.0),
    ], radial_segs=14)
    add_curved_plate(bm_hand_gold, uv_hg, 6, 6, lambda u, v: Vector((sgn * (0.021 + 0.004 * math.sin(u * math.pi)), (u - 0.5) * 0.074 - 0.004, -0.005 - v * 0.082)), thickness=0.005, u_scale=0.9, v_scale=0.9)

    is_grip = (side_name == "R")
    for fy, flen, frad in [(-0.030, 0.078, 0.0090), (-0.010, 0.084, 0.0094), (0.010, 0.078, 0.0088), (0.028, 0.064, 0.0076)]:
        k0 = Vector((sgn * 0.008, fy, -0.082))
        if is_grip:
            k1 = k0 + Vector((-sgn * 0.014, -0.002, -flen * 0.34))
            k2 = k1 + Vector((-sgn * 0.028, -0.002, -flen * 0.14))
            k3 = k2 + Vector((-sgn * 0.010, 0.0, flen * 0.24))
        else:
            k1 = k0 + Vector((-sgn * 0.008, -0.004, -flen * 0.38))
            k2 = k1 + Vector((-sgn * 0.016, -0.003, -flen * 0.32))
            k3 = k2 + Vector((-sgn * 0.014, 0.0, -flen * 0.16))
        add_spline_tube(bm_hand_skin, uv_hs, [k0, k1, k2, k3], [frad, frad * 0.88, frad * 0.78, frad * 0.58], 7)
        add_uv_sphere(bm_hand_gold, uv_hg, k0 + Vector((sgn * 0.008, 0.0, 0.004)), 0.0075, 0.0085, 0.0075, 6, 5)

    t0 = Vector((-sgn * 0.004, -0.036, -0.030))
    if is_grip:
        t1 = t0 + Vector((-sgn * 0.024, -0.020, -0.026))
        t2 = t1 + Vector((-sgn * 0.022, 0.010, -0.018))
        t3 = t2 + Vector((sgn * 0.006, 0.022, -0.006))
    else:
        t1 = t0 + Vector((-sgn * 0.018, -0.024, -0.028))
        t2 = t1 + Vector((-sgn * 0.014, -0.010, -0.026))
        t3 = t2 + Vector((-sgn * 0.008, 0.004, -0.018))
    add_spline_tube(bm_hand_skin, uv_hs, [t0, t1, t2, t3], [0.0115, 0.010, 0.0088, 0.0068], 7)

    link_bmesh(f"Hand_{side_name}_Skin", bm_hand_skin, get_mat("mat_body_skin", (0.52, 0.34, 0.24, 1.0)), parent=hand)
    link_bmesh(f"Hand_{side_name}_Armor", bm_hand_gold, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=hand)

    weapon_socket = make_empty("WEAPON_SOCKET", (0.026, -0.010, -0.082), parent=hand) if side_name == "R" else None
    return upper_arm, forearm, hand, bracer, weapon_socket


def build_leg_assembly(hips_pivot: bpy.types.Object, side_name: str, sgn: float) -> tuple[bpy.types.Object, bpy.types.Object, bpy.types.Object, bpy.types.Object]:
    upper_leg = make_empty(f"UpperLeg_{side_name}", (sgn * 0.118, 0.0, -0.040), parent=hips_pivot)
    lower_leg = make_empty(f"LowerLeg_{side_name}", (0.0, 0.0, -0.430), parent=upper_leg)
    foot = make_empty(f"Foot_{side_name}", (0.0, 0.0, -0.405), parent=lower_leg)

    bm_th = bmesh.new()
    uv_th = bm_th.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_th, uv_th, [
        (Vector((0, 0.005, 0.02)), 0.094, 0.096, 0.0),
        (Vector((0, -0.006, -0.14)), 0.098, 0.104, 0.0),
        (Vector((0, -0.004, -0.30)), 0.082, 0.086, 0.0),
        (Vector((0, 0.004, -0.43)), 0.064, 0.066, 0.0),
    ], radial_segs=20, profile_fn=lambda ri, tv, phi: (1.0 + 0.04 * math.sin(phi * 5.0 + tv * 3.0), 1.0 + 0.04 * math.cos(phi * 4.0), 0.0), u_repeat=1.5, v_repeat=1.5)
    link_bmesh(f"Under_Thigh_{side_name}", bm_th, get_mat("mat_imperial_silk", (0.36, 0.06, 0.06, 1.0), 0.05, 0.48), parent=upper_leg)

    bm_cf = bmesh.new()
    uv_cf = bm_cf.loops.layers.uv.new("UVMap")
    add_lofted_tube(bm_cf, uv_cf, [
        (Vector((0, 0.004, 0.015)), 0.064, 0.066, 0.0),
        (Vector((0, 0.012, -0.120)), 0.066, 0.072, 0.0),
        (Vector((0, 0.008, -0.275)), 0.048, 0.052, 0.0),
        (Vector((0, 0.004, -0.405)), 0.044, 0.046, 0.0),
    ], radial_segs=18, u_repeat=1.4, v_repeat=1.8)
    link_bmesh(f"Under_Calf_{side_name}", bm_cf, get_mat("mat_dark_leather", (0.14, 0.10, 0.08, 1.0), 0.1, 0.62), parent=lower_leg)

    greave = make_empty(f"Greave_{side_name}", (0.0, 0.0, 0.0), parent=lower_leg)
    bm_gg = bmesh.new()
    uv_gg = bm_gg.loops.layers.uv.new("UVMap")
    bm_gt = bmesh.new()
    uv_gt = bm_gt.loops.layers.uv.new("UVMap")

    def eval_greave(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(225.0)
        rx = 0.074 - 0.020 * v + 0.008 * math.sin(v * math.pi)
        ry = 0.076 - 0.020 * v + 0.010 * math.sin(v * math.pi)
        keel = 0.010 * math.exp(-((u - 0.5) / 0.16) ** 2)
        return Vector((math.sin(ang) * rx, -math.cos(ang) * (ry + keel), -0.025 - v * 0.345))
    add_curved_plate(bm_gg, uv_gg, 14, 12, eval_greave, thickness=0.0075, u_scale=1.6, v_scale=2.0)

    kc = Vector((0.0, -0.078, 0.016))
    add_uv_sphere(bm_gg, uv_gg, kc, 0.052, 0.032, 0.056, 12, 8)
    add_uv_sphere(bm_gg, uv_gg, kc + Vector((0, -0.020, -0.008)), 0.026, 0.018, 0.020, 10, 6)
    for ks in [-1.0, 1.0]:
        add_spline_tube(bm_gg, uv_gg, [
            kc + Vector((ks * 0.014, -0.018, 0.022)),
            kc + Vector((ks * 0.038, -0.010, 0.044)),
            kc + Vector((ks * 0.052, 0.010, 0.030)),
        ], [0.008, 0.0065, 0.003], 6)
        def eval_shin_inlay(u: float, v: float, s=ks) -> Vector:
            ang = s * (0.24 + u * 0.42)
            r = 0.077 - 0.020 * v + 0.008 * math.sin(v * math.pi)
            return Vector((math.sin(ang) * r, -math.cos(ang) * r, -0.075 - v * 0.245))
        add_curved_plate(bm_gt, uv_gt, 5, 8, eval_shin_inlay, thickness=0.0045, u_scale=0.8, v_scale=1.2)

    link_bmesh(f"Greave_{side_name}_Gold", bm_gg, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=greave)
    link_bmesh(f"Greave_{side_name}_Turquoise", bm_gt, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=greave)

    # `Boot_L/R` (`藕丝步云履`) grounded flat at exact z_world = 0.000m
    bm_bs = bmesh.new()
    uv_bs = bm_bs.loops.layers.uv.new("UVMap")
    bm_bg = bmesh.new()
    uv_bg = bm_bg.loops.layers.uv.new("UVMap")
    bm_bt = bmesh.new()
    uv_bt = bm_bt.loops.layers.uv.new("UVMap")

    add_lofted_tube(bm_bs, uv_bs, [
        (Vector((0, -0.048, -0.085)), 0.056, 0.126, 0.0),
        (Vector((0, -0.052, -0.062)), 0.058, 0.132, 0.0),
        (Vector((0, -0.044, -0.032)), 0.054, 0.118, 0.0),
        (Vector((0, -0.015, 0.005)), 0.052, 0.080, 0.0),
        (Vector((0, 0.002, 0.045)), 0.050, 0.056, 0.0),
    ], radial_segs=22, profile_fn=lambda ri, tv, phi: (1.0 - 0.24 * (max(0.0, -math.sin(phi)) ** 2), 1.0, 0.026 * (max(0.0, -math.sin(phi)) ** 3) if ri >= 1 else 0.0), u_repeat=1.5, v_repeat=1.0)

    add_spline_tube(bm_bg, uv_bg, [
        Vector((0, -0.145, -0.044)),
        Vector((0, -0.186, -0.034)),
        Vector((0, -0.205, -0.008)),
        Vector((0, -0.194, 0.016)),
    ], [0.028, 0.022, 0.014, 0.008], 8, oval_y=1.35)
    ankle_pts = [Vector((math.cos(k / 20.0 * math.tau) * 0.054, math.sin(k / 20.0 * math.tau) * 0.060, 0.026)) for k in range(21)]
    add_spline_tube(bm_bg, uv_bg, ankle_pts, [0.0095] * len(ankle_pts), 7, cap=False)
    for ws in [-1.0, 1.0]:
        add_spline_tube(bm_bg, uv_bg, [
            Vector((ws * 0.052, -0.065, -0.024)),
            Vector((ws * 0.062, -0.015, -0.006)),
            Vector((ws * 0.058, 0.038, 0.016)),
            Vector((ws * 0.048, 0.056, 0.038)),
        ], [0.008, 0.0095, 0.008, 0.005], 6)
    add_uv_sphere(bm_bt, uv_bt, Vector((0, -0.095, -0.004)), 0.011, 0.0075, 0.015, 10, 6)

    link_bmesh(f"Boot_{side_name}_Leather", bm_bs, get_mat("mat_dark_leather", (0.14, 0.09, 0.07, 1.0), 0.08, 0.56), parent=foot)
    link_bmesh(f"Boot_{side_name}_GoldCloud", bm_bg, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=foot)
    link_bmesh(f"Boot_{side_name}_Turquoise", bm_bt, get_mat("mat_turquoise_enamel", (0.06, 0.46, 0.44, 1.0), 0.10, 0.24), parent=foot)

    return upper_leg, lower_leg, foot, greave


# ---------------------------------------------------------------------------
# 8. Cluster 7: Seamless Continuous-UV Multi-Fold `CAPE_IMPERIAL` (Zero Horizontal Seams!)
# ---------------------------------------------------------------------------

def build_imperial_cape(chest_pivot: bpy.types.Object) -> tuple[bpy.types.Object, list[str]]:
    cape_root = make_empty("CAPE_IMPERIAL", (0.0, 0.130, 0.218), parent=chest_pivot)

    bm_clasp = bmesh.new()
    uv_clasp = bm_clasp.loops.layers.uv.new("UVMap")
    for sgn in [-1.0, 1.0]:
        add_uv_sphere(bm_clasp, uv_clasp, Vector((sgn * 0.175, -0.025, 0.004)), 0.028, 0.022, 0.022, 10, 8)
    add_spline_tube(bm_clasp, uv_clasp, [
        Vector((-0.185, -0.022, 0.002)),
        Vector((-0.095, 0.016, 0.014)),
        Vector((0.0, 0.024, 0.018)),
        Vector((0.095, 0.016, 0.014)),
        Vector((0.185, -0.022, 0.002)),
    ], [0.012, 0.014, 0.016, 0.014, 0.012], 8)
    link_bmesh("Cape_Gold_MantleClasp", bm_clasp, get_mat("mat_gold_relief", (0.80, 0.64, 0.26, 1.0), 0.95, 0.24), parent=cape_root)

    silk_mat = get_mat("mat_imperial_silk", (0.36, 0.05, 0.05, 1.0), 0.05, 0.44)
    trim_mat = get_mat("mat_silk_gold_trim", (0.76, 0.58, 0.22, 1.0), 0.78, 0.30)

    total_drop = 1.28
    n_segs = 5
    cape_names: list[str] = []

    def eval_cape_surface(u: float, v_global: float) -> Vector:
        s = (u - 0.5) * 2.0
        half_w = 0.220 + 0.310 * (v_global ** 0.88)
        sweep_y = 0.015 + 0.25 * (v_global ** 1.22) + 0.058 * (1.0 - s * s) * (1.0 - 0.35 * v_global)
        # Deep graceful sculptural vertical silk folds!
        pleat_amp = (0.010 + 0.044 * (v_global ** 0.88)) * (0.45 + 0.55 * math.cos(s * math.pi * 0.4))
        pleat = math.sin(s * math.pi * 3.5) * pleat_amp + math.cos(s * math.pi * 6.5 + 0.6) * (pleat_amp * 0.34)
        hem_wave = (0.036 * math.sin(s * math.pi * 4.0) + 0.020 * math.cos(s * math.pi * 7.0)) * smoothstep(0.76, 1.0, v_global)
        return Vector((s * half_w, sweep_y + pleat, -v_global * total_drop + hem_wave))

    parent_node = cape_root
    prev_pivot_y = 0.015
    prev_pivot_z = 0.0

    for seg_i in range(n_segs):
        v0 = seg_i / n_segs
        v1 = (seg_i + 1) / n_segs
        # Tiny seamless tuck (no bevel pinch & continuous global UV V -> ZERO visible horizontal panel seams!)
        v0_ext = max(0.0, v0 - (0.005 if seg_i > 0 else 0.0))
        v1_ext = min(1.0, v1 + (0.005 if seg_i < n_segs - 1 else 0.0))

        piv_y = 0.015 + 0.25 * (v0 ** 1.22)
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
        # Continuous global V mapping & zero interior rim caps -> 100% ZERO horizontal seams across all 5 cape segments!
        add_curved_plate(
            bm_c, uv_c, 26, 7,
            lambda u, v, a=v0_ext, b=v1_ext, pv=piv_vec: eval_cape_surface(u, a + v * (b - a)) - pv,
            thickness=0.0045,
            u_scale=1.6,
            v_scale=(v1_ext - v0_ext) * 2.2,
            v_offset=v0_ext * 2.2,
            bevel_edge=0.0,
            cap_v_edges=False,
        )

        for u_edge in [0.012, 0.988]:
            t_pts = [eval_cape_surface(u_edge, v0_ext + (k / 6.0) * (v1_ext - v0_ext)) - piv_vec for k in range(7)]
            add_spline_tube(bm_t, uv_t, t_pts, [0.0072] * len(t_pts), 6, cap=False)
        if seg_i == n_segs - 1:
            hem_pts = [eval_cape_surface(k / 20.0, 0.992) - piv_vec for k in range(21)]
            add_spline_tube(bm_t, uv_t, hem_pts, [0.0082] * len(hem_pts), 6, cap=False)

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
    hips = make_empty("Hips", (0.0, 0.0, 0.960), parent=root)
    spine = make_empty("Spine", (0.0, 0.0, 0.080), parent=hips)
    chest = make_empty("Chest", (0.0, 0.0, 0.200), parent=spine)
    neck = make_empty("Neck", (0.0, 0.0, 0.245), parent=chest)
    head = make_empty("Head", (0.0, 0.0, 0.080), parent=neck)

    shoulder_l = make_empty("Shoulder_L", (0.205, 0.0, 0.175), parent=chest)
    shoulder_r = make_empty("Shoulder_R", (-0.205, 0.0, 0.175), parent=chest)

    head_meta = build_macaque_head(head, head_world_z=1.565)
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
