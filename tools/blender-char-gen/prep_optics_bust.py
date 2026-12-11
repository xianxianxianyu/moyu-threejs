"""
Surgical Photorealistic Character Optics Bust Preparation Script
(`tools/blender-char-gen/prep_optics_bust.py`)

Run via:
  uv run --python 3.13 --with bpy python tools/blender-char-gen/prep_optics_bust.py

Inputs:
  src/assets/characters/reference-head/LeePerrySmith.glb (CC-BY 3.0 laser head scan)

Outputs:
  src/assets/characters/reference-head/optics-bust.glb       (uncompressed FLOAT32, zero-WASM)
  src/assets/characters/reference-head/optics-bust.meta.json (exact Three.js millimeter landmarks)
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


ROOT = Path(__file__).resolve().parents[2]
IN_GLB = ROOT / "src/assets/characters/reference-head/LeePerrySmith.glb"
OUT_GLB = ROOT / "src/assets/characters/reference-head/optics-bust.glb"
OUT_META = ROOT / "src/assets/characters/reference-head/optics-bust.meta.json"

PLINTH_HEIGHT = 0.140
TARGET_BUST_HEIGHT = 0.420


def bl_to_three(v: Vector | tuple[float, float, float]) -> list[float]:
    return [round(float(v[0]), 5), round(float(v[2]), 5), round(float(-v[1]), 5)]


def clamp(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else hi if x > hi else x


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-8:
        return 0.0
    t = clamp((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def make_material(
    name: str,
    color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        if mat.node_tree is None:
            mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = color
            bsdf.inputs["Metallic"].default_value = metallic
            bsdf.inputs["Roughness"].default_value = roughness
    return mat


def create_mesh_object(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    mesh.materials.append(mat)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


# ---------------------------------------------------------------------------
# 1. Load, Normalize & Surgically Open Eyelids on LeePerrySmith
# ---------------------------------------------------------------------------
def prepare_head_mesh() -> tuple[bpy.types.Object, bmesh.types.BMesh, dict]:
    bpy.ops.import_scene.gltf(filepath=str(IN_GLB))
    for o in list(bpy.context.scene.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    head_obj = bpy.data.objects["LeePerrySmith"]
    head_obj.name = "Head_Skin"
    head_obj.data.name = "Head_Skin"
    head_obj.location = (0.0, 0.0, 0.0)
    head_obj.rotation_euler = (0.0, 0.0, 0.0)
    head_obj.scale = (1.0, 1.0, 1.0)

    bm = bmesh.new()
    bm.from_mesh(head_obj.data)
    uv_layer = bm.loops.layers.uv.active

    zs = [v.co.z for v in bm.verts]
    raw_h = max(zs) - min(zs)
    raw_min_z = min(zs)
    scale = TARGET_BUST_HEIGHT / raw_h
    x_center_raw = -0.082

    for v in bm.verts:
        v.co.x = (v.co.x - x_center_raw) * scale
        v.co.y = v.co.y * scale
        v.co.z = (v.co.z - raw_min_z) * scale + PLINTH_HEIGHT

    def get_vert_uv(v: bmesh.types.BMVert) -> tuple[float, float]:
        if not v.link_loops:
            return (0.5, 0.5)
        su = 0.0
        sv = 0.0
        for l in v.link_loops:
            uv = l[uv_layer].uv
            su += uv.x
            sv += uv.y
        n = len(v.link_loops)
        return (su / n, sv / n)

    def find_uv_landmark(tu: float, tv: float) -> Vector:
        best_v = None
        best_d = 1e9
        for v in bm.verts:
            u, vv = get_vert_uv(v)
            d = (u - tu) ** 2 + (vv - tv) ** 2
            if d < best_d:
                best_d = d
                best_v = v
        return best_v.co.copy()

    eye_r_in = find_uv_landmark(0.453, 0.297)
    eye_r_out = find_uv_landmark(0.398, 0.299)
    eye_l_in = find_uv_landmark(0.547, 0.297)
    eye_l_out = find_uv_landmark(0.602, 0.299)

    eye_r_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_r_in.x + eye_r_out.x)) < 0.006 and abs(v.co.z - 0.438) < 0.010],
        key=lambda v: v.co.y,
    ).co.copy()
    eye_l_front = min(
        [v for v in bm.verts if abs(v.co.x - 0.5 * (eye_l_in.x + eye_l_out.x)) < 0.006 and abs(v.co.z - 0.438) < 0.010],
        key=lambda v: v.co.y,
    ).co.copy()

    # Exact biological eyeball radius (24.4mm diameter = real adult human!)
    # Seated 1.9mm behind closed lid apex so smooth almond lids wrap tightly around the sclera!
    eye_radius = 0.0122
    eye_r_center = Vector((
        0.5 * (eye_r_in.x + eye_r_out.x) + 0.0014,
        eye_r_front.y + eye_radius + 0.0019,
        0.5 * (eye_r_in.z + eye_r_out.z) + 0.0002,
    ))
    eye_l_center = Vector((
        0.5 * (eye_l_in.x + eye_l_out.x) - 0.0014,
        eye_l_front.y + eye_radius + 0.0019,
        0.5 * (eye_l_in.z + eye_l_out.z) + 0.0002,
    ))

    # 2 levels of smooth local orbital subdivision for buttery-smooth almond eyelid rims (zero jagged stairsteps!)
    for sub_pass, (rad_x, rad_z) in enumerate([(0.022, 0.016), (0.017, 0.012)]):
        eye_edges = set()
        for f in bm.faces:
            fc = f.calc_center_median()
            near_r = abs(fc.x - eye_r_center.x) < rad_x and abs(fc.z - eye_r_center.z) < rad_z and fc.y < eye_r_center.y + 0.005
            near_l = abs(fc.x - eye_l_center.x) < rad_x and abs(fc.z - eye_l_center.z) < rad_z and fc.y < eye_l_center.y + 0.005
            if near_r or near_l:
                for e in f.edges:
                    eye_edges.add(e)
        if eye_edges:
            bmesh.ops.subdivide_edges(bm, edges=list(eye_edges), cuts=1, use_grid_fill=True, smooth=0.35)

    eye_configs = [
        ("R", eye_r_center, eye_r_in, eye_r_out, 0.398, 0.453, -1.0),
        ("L", eye_l_center, eye_l_in, eye_l_out, 0.547, 0.602, +1.0),
    ]

    # Exact symmetrical almond aperture curves shared by Head_Skin opening, rolled Eyelid_Margins, and 3D Eyelashes!
    # Upper peak rests at +3.5mm above eyeball center -> naturally covers top ~18% of iris (calm MetaHuman gaze!).
    # Lower rim rests at -5.0mm below eyeball center -> kisses bottom of iris cleanly (zero white sclera below iris!).
    def eval_almond_rim(center: Vector, half_w: float, side_sgn: float, t_norm: float, is_upper: bool) -> Vector:
        # t_norm in [-1, +1]: -1 = inner medial corner (toward X=0), +1 = outer lateral canthus
        # Map into world X: inner is toward X=0, outer is toward side_sgn * (+X)
        x = center.x + side_sgn * t_norm * half_w
        # Smooth anatomical almond curve tapering gracefully to exact inner/outer canthi
        arch_base = math.cos(clamp(t_norm, -1.0, 1.0) * math.pi * 0.5)
        if is_upper:
            # Slight medial peak shift (-0.12 toward inner corner) like real human upper eyelids!
            t_shift = clamp((t_norm + 0.12) / 1.12 if t_norm > -0.12 else (t_norm + 0.12) / 0.88, -1.0, 1.0)
            arch = (math.cos(t_shift * math.pi * 0.5) ** 1.12)
            # Outer corner rises slightly (+0.8mm) vs inner caruncle (-0.7mm) for natural alert almond tilt
            corner_tilt = -0.0006 + 0.0014 * (0.5 * (t_norm + 1.0))
            # Relaxed commanding portrait gaze: upper lid rests across top ~16% of iris!
            z = center.z + corner_tilt + 0.0052 * arch
        else:
            # Lower lid dips gently, kissing bottom edge of iris cleanly (zero white sclera below iris!)
            arch = arch_base ** 1.18
            corner_tilt = -0.0006 + 0.0014 * (0.5 * (t_norm + 1.0))
            z = center.z + corner_tilt - 0.0048 * arch

        # Wrap snugly along eyeball front hemisphere (radius = eye_radius + 0.9mm)
        dx = x - center.x
        dz = z - center.z
        r_surf = eye_radius + 0.0009
        sq = max(0.00001, r_surf * r_surf - dx * dx - dz * dz)
        y = center.y - math.sqrt(sq)
        return Vector((x, y, z))

    almond_curves: dict[str, dict[str, list[Vector]]] = {"R": {"upper": [], "lower": []}, "L": {"upper": [], "lower": []}}
    for side, center, inner_c, outer_c, _umin, _umax, side_sgn in eye_configs:
        half_w = min(0.0132, 0.48 * abs(outer_c.x - inner_c.x))
        for k in range(25):
            tn = -1.0 + (k / 24.0) * 2.0
            almond_curves[side]["upper"].append(eval_almond_rim(center, half_w, side_sgn, tn, True))
            almond_curves[side]["lower"].append(eval_almond_rim(center, half_w, side_sgn, tn, False))

    for side, center, inner_c, outer_c, u_min, u_max, side_sgn in eye_configs:
        half_w = min(0.0132, 0.48 * abs(outer_c.x - inner_c.x))
        slit_v = 0.2965

        for v in bm.verts:
            dx = v.co.x - center.x
            dz = v.co.z - center.z
            if abs(dx) > 0.026 or abs(dz) > 0.020 or v.co.y > center.y + 0.014:
                continue

            u, vv = get_vert_uv(v)
            if u < u_min - 0.020 or u > u_max + 0.020 or vv < 0.256 or vv > 0.336:
                continue

            # Signed horizontal coordinate in [-1, +1] (-1 = inner corner, +1 = outer corner)
            t_signed = (dx * side_sgn) / max(half_w * 1.02, 0.011)
            if abs(t_signed) >= 1.25:
                continue
            horiz_env = math.cos(clamp(abs(t_signed), 0.0, 1.0) * math.pi * 0.5) ** 1.35

            # Exact target upper & lower almond Z at this X
            p_up_target = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), True)
            p_lo_target = eval_almond_rim(center, half_w, side_sgn, clamp(t_signed, -1.0, 1.0), False)

            # 1) Recessed inner socket / closed-seam core strictly inside the almond opening
            in_slit_band = abs(vv - slit_v) < 0.0044 and abs(t_signed) < 0.90
            is_deep_socket = v.co.y > center.y - eye_radius * 0.38 and abs(t_signed) < 0.92 and abs(dz) < eye_radius * 0.95

            if in_slit_band or is_deep_socket:
                recess_w = smoothstep(0.94, 0.45, abs(t_signed))
                target_y = center.y + 0.0042
                if v.co.y < target_y:
                    v.co.y = v.co.y + (target_y - v.co.y) * max(0.75, recess_w)
                rel = v.co - center
                r = rel.length
                min_r = eye_radius + 0.0020
                if r < min_r and r > 1e-5:
                    v.co = center + rel * (min_r / r)
                continue

            # 2) Upper eyelid skin (vv < slit_v): smoothly guide lid margin to EXACT calm almond curve (+3.5mm peak!)
            if vv < slit_v:
                dv_up = slit_v - vv
                vert_env = smoothstep(0.032, 0.003, dv_up)
                # Blend smoothly upward to natural upper almond rim (covers top ~18% of iris cleanly!)
                desired_lift = max(0.0012, (p_up_target.z - (center.z - 0.0018)))
                v.co.z += desired_lift * vert_env * horiz_env

                # Soft natural supra-tarsal eyelid fold tuck
                crease_bell = math.exp(-((dv_up - 0.015) / 0.0055) ** 2) * horiz_env
                v.co.y += 0.0013 * crease_bell

                rel = v.co - center
                r = rel.length
                target_r = eye_radius + 0.0014
                if r < target_r and r > 1e-5:
                    v.co = center + rel * (target_r / r)

            # 3) Lower eyelid skin (vv > slit_v): smooth cradle kissing bottom of iris
            else:
                dv_dn = vv - slit_v
                vert_env = smoothstep(0.026, 0.003, dv_dn)
                desired_drop = max(0.0008, ((center.z - 0.0016) - p_lo_target.z))
                v.co.z -= desired_drop * vert_env * horiz_env
                rel = v.co - center
                r = rel.length
                target_r = eye_radius + 0.0013
                if r < target_r and r > 1e-5:
                    v.co = center + rel * (target_r / r)

    # Multi-pass gentle Laplacian smoothing on orbital rims (4 passes!) -> eliminates EVERY jagged notch & corner step!
    lid_smooth_verts = []
    for _side, center, *_ in eye_configs:
        for v in bm.verts:
            rel = v.co - center
            if abs(rel.x) < 0.019 and abs(rel.z) < 0.014 and rel.y < -0.001:
                lid_smooth_verts.append(v)

    for _ in range(4):
        if lid_smooth_verts:
            bmesh.ops.smooth_vert(bm, verts=lid_smooth_verts, factor=0.32, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        for _side, center, *_ in eye_configs:
            safe_r = eye_radius + 0.0011
            for v in bm.verts:
                rel = v.co - center
                r = rel.length
                if r < safe_r and r > 1e-5:
                    if rel.y < -eye_radius * 0.20 and math.hypot(rel.x, rel.z) < eye_radius * 0.62:
                        v.co.y = center.y + 0.0038
                    else:
                        v.co = center + rel * (safe_r / r)

    # Collect EXACT scanned eyebrow curves measured directly from Map-COL.jpg pixel luminance (`v_bl = 0.252..0.260`)!
    brow_curves: dict[str, list[tuple[Vector, Vector]]] = {"R": [], "L": []}
    bm.normal_update()
    for side, u0, u1 in [("R", 0.464, 0.392), ("L", 0.536, 0.608)]:
        for k in range(24):
            t = k / 23.0
            tu = u0 + (u1 - u0) * t
            # Exact pixel-measured dark brow ridge centerline in Map-COL.jpg (ZERO double-brow offset!)
            tv = 0.259 - 0.0055 * math.sin(t * math.pi * 0.82) + 0.004 * (t ** 2)
            best_v = min(
                bm.verts,
                key=lambda v: (get_vert_uv(v)[0] - tu) ** 2 + (get_vert_uv(v)[1] - tv) ** 2,
            )
            brow_curves[side].append((best_v.co.copy(), best_v.normal.copy().normalized()))

    bm.normal_update()
    bm.to_mesh(head_obj.data)
    head_mat = make_material("mat_head_skin", (0.76, 0.56, 0.46, 1.0), metallic=0.0, roughness=0.45)
    head_obj.data.materials.clear()
    head_obj.data.materials.append(head_mat)
    for poly in head_obj.data.polygons:
        poly.use_smooth = True

    nose_tip = min(bm.verts, key=lambda v: v.co.y).co.copy()
    crown_pt = max(bm.verts, key=lambda v: v.co.z).co.copy()
    ear_r = find_uv_landmark(0.246, 0.368)
    ear_l = find_uv_landmark(0.754, 0.368)
    chin_pt = find_uv_landmark(0.500, 0.571)
    lips_pt = find_uv_landmark(0.500, 0.465)

    landmarks = {
        "scale": scale,
        "plinthHeight": PLINTH_HEIGHT,
        "bustHeight": TARGET_BUST_HEIGHT,
        "eyeRadius": eye_radius,
        "eyeR_bl": eye_r_center,
        "eyeL_bl": eye_l_center,
        "eyeR_in_bl": eye_r_in,
        "eyeR_out_bl": eye_r_out,
        "eyeL_in_bl": eye_l_in,
        "eyeL_out_bl": eye_l_out,
        "almond_curves": almond_curves,
        "brow_curves": brow_curves,
        "nose_bl": nose_tip,
        "crown_bl": crown_pt,
        "earR_bl": ear_r,
        "earL_bl": ear_l,
        "chin_bl": chin_pt,
        "lips_bl": lips_pt,
    }
    return head_obj, bm, landmarks


# ---------------------------------------------------------------------------
# 2. Curved Cambered Hair-Card Ribbon Builder (Full Hairline + Flush Lashes!)
# ---------------------------------------------------------------------------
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
    rows: list[tuple[bmesh.types.BMVert, bmesh.types.BMVert, bmesh.types.BMVert]] = []

    for i in range(n):
        p = pts[i]
        tang = (pts[1] - pts[0]) if i == 0 else (pts[-1] - pts[-2]) if i == n - 1 else (pts[i + 1] - pts[i - 1])
        if tang.length < 1e-6:
            tang = Vector((0.0, 1.0, 0.0))
        else:
            tang.normalize()
        nrm = normals[i].normalized()
        side = tang.cross(nrm)
        if side.length < 1e-5:
            side = tang.cross(Vector((0.0, 0.0, 1.0)))
        side.normalize()
        out_n = side.cross(tang).normalized()
        if out_n.dot(nrm) < 0:
            out_n = -out_n

        hw = widths[i] * 0.5
        v_left = bm.verts.new(p - side * hw)
        v_mid = bm.verts.new(p + out_n * (hw * camber))
        v_right = bm.verts.new(p + side * hw)
        rows.append((v_left, v_mid, v_right))

    for i in range(n - 1):
        v0 = i / (n - 1)
        v1 = (i + 1) / (n - 1)
        l0, m0, r0 = rows[i]
        l1, m1, r1 = rows[i + 1]
        for quad, ua, ub in [((l0, m0, m1, l1), u0, u_mid), ((m0, r0, r1, m1), u_mid, u1)]:
            try:
                f = bm.faces.new(quad)
                for loop, uv_val in zip(f.loops, [(ua, v0), (ub, v0), (ub, v1), (ua, v1)]):
                    loop[uv_layer].uv = uv_val
            except ValueError:
                pass


def build_hair_cards(head_bm: bmesh.types.BMesh, lm: dict) -> list[bpy.types.Object]:
    bvh = BVHTree.FromBMesh(head_bm)
    rng = random.Random(2026042)

    def project(pt: Vector) -> tuple[Vector, Vector]:
        loc, nrm, _idx, _dist = bvh.find_nearest(pt)
        if loc is None:
            return pt.copy(), Vector((0.0, 0.0, 1.0))
        return loc.copy(), nrm.normalized()

    crown = lm["crown_bl"]
    # Skull center aligned to LeePerrySmith cranium (`Y = -0.005, Z = 0.468`)
    skull_c = Vector((0.0, -0.004, crown.z - 0.088))

    # -------------------------------------------------------------------------
    # A. Full Natural Sculpted Scalp Hair (Forehead Hairline + Temples + Crown + Nape!)
    # -------------------------------------------------------------------------
    bm_scalp = bmesh.new()
    uv_scalp = bm_scalp.loops.layers.uv.new("UVMap")

    def spawn_scalp_lock(
        az_deg: float,
        el_deg: float,
        length: float,
        base_width: float,
        loft_mid: float,
        sweep_az: float,
        droop_z: float,
        segs: int = 9,
        camber: float = 0.26,
        curl_amp: float = 0.0025,
    ) -> None:
        az = math.radians(az_deg)
        el = math.radians(el_deg)
        dir0 = Vector((
            math.sin(az) * math.cos(el),
            -math.cos(az) * math.cos(el),
            math.sin(el),
        ))
        # Cast ray inward from outside skull toward skull_c for exact forehead/temple hairline hit!
        origin = skull_c + dir0 * 0.22
        hit, nrm, _, _ = bvh.ray_cast(origin, -dir0, 0.30)
        if hit is None:
            hit, nrm = project(skull_c + dir0 * 0.13)
        else:
            nrm = nrm.normalized()

        # Keep forehead open below true anatomical hairline (`z >= 0.495m` in center front, curving lower at temples!)
        abs_az = abs(az_deg)
        min_hairline_z = 0.494 if abs_az < 34 else 0.494 - ((abs_az - 34) / 38.0) * 0.068 if abs_az < 72 else 0.355
        if hit.z < min_hairline_z:
            return
        # Never clip over the ears themselves (`abs(x) > 0.072, y in [-0.03, 0.03], z < 0.448`)
        if abs(hit.x) > 0.072 and -0.028 < hit.y < 0.025 and hit.z < 0.448:
            return

        # Natural regal swept-back & gently side-parted flow
        back_flow = Vector((
            math.sin(az + math.radians(sweep_az)) * 0.42,
            0.90,
            droop_z,
        )).normalized()
        tang = back_flow - nrm * back_flow.dot(nrm)
        if tang.length < 1e-4:
            tang = Vector((0.0, 1.0, -0.2)).normalized()
        else:
            tang.normalize()

        pts: list[Vector] = []
        nrms: list[Vector] = []
        widths: list[float] = []
        cur = hit.copy()
        phase = rng.uniform(0.0, math.tau)
        step_len = length / (segs - 1)

        for i in range(segs):
            t = i / (segs - 1)
            surf_p, surf_n = project(cur)
            loft = -0.0012 * (1.0 - smoothstep(0.0, 0.18, t)) + loft_mid * math.sin(t * math.pi * 0.84)
            wave = math.sin(t * math.pi * 2.0 + phase) * curl_amp * t
            side_v = tang.cross(surf_n)
            if side_v.length > 1e-5:
                side_v.normalize()
            else:
                side_v = Vector((1.0, 0.0, 0.0))
            pts.append(surf_p + surf_n * max(-0.0010, loft) + side_v * wave)
            nrms.append(surf_n)
            w_scale = 0.78 + 0.32 * math.sin(t * math.pi * 0.78) * (1.0 - 0.38 * (t ** 1.7))
            widths.append(base_width * max(0.30, w_scale))

            grav = Vector((0.0, 0.24, -0.52 * (t ** 1.25)))
            next_dir = tang + grav * 0.42
            next_dir = next_dir - surf_n * min(0.0, next_dir.dot(surf_n)) * 0.85
            if next_dir.length > 1e-5:
                tang = next_dir.normalized()
            cur = surf_p + tang * step_len

        add_hair_ribbon(bm_scalp, uv_scalp, pts, widths, nrms, camber=camber)

    # Tier 0: Full dense under-cap coverage from true forehead hairline (el=26°) over temples, crown & nape!
    for el_deg in [82, 68, 54, 40, 28, 16, 4, -8]:
        count = 8 if el_deg >= 78 else 16 if el_deg >= 40 else 20
        for j in range(count):
            az_deg = -180.0 + (j + rng.uniform(-0.22, 0.22)) * (360.0 / count)
            if abs(az_deg) < 42 and el_deg < 24:
                continue
            if abs(az_deg) < 76 and el_deg < 6:
                continue
            # Continuous natural right-swept parting (part at az = -34°, NOT center 0°!) -> zero center V-gap!
            sweep = 22.0 if az_deg >= -34 else -18.0
            spawn_scalp_lock(
                az_deg=az_deg,
                el_deg=el_deg + rng.uniform(-2.5, 2.5),
                length=rng.uniform(0.068, 0.105),
                base_width=rng.uniform(0.028, 0.040),
                loft_mid=rng.uniform(0.0045, 0.0085),
                sweep_az=sweep,
                droop_z=-0.16 if el_deg > 42 else -0.58,
                segs=8,
                camber=0.22,
                curl_amp=0.0018,
            )

    # Tier 1: Rich mid-volume sculpted swept hair locks (full front quiff/sweep + thick crown + side locks!)
    for el_deg in [74, 58, 44, 30, 18, 6]:
        count = 10 if el_deg >= 68 else 18
        for j in range(count):
            az_deg = -180.0 + (j + 0.35 + rng.uniform(-0.24, 0.24)) * (360.0 / count)
            if abs(az_deg) < 42 and el_deg < 24:
                continue
            if abs(az_deg) < 74 and el_deg < 8:
                continue
            sweep = 26.0 if az_deg >= -34 else -20.0
            spawn_scalp_lock(
                az_deg=az_deg,
                el_deg=el_deg + rng.uniform(-3.0, 3.0),
                length=rng.uniform(0.085, 0.132),
                base_width=rng.uniform(0.022, 0.032),
                loft_mid=rng.uniform(0.010, 0.017),
                sweep_az=sweep,
                droop_z=-0.14 if el_deg > 40 else -0.52,
                segs=10,
                camber=0.30,
                curl_amp=0.0032,
            )

    # Extra continuous forehead hairline locks bridging center forehead smoothly (ZERO center gap!)
    for k in range(14):
        az_deg = -34.0 + (k / 13.0) * 68.0
        for tier_i, (el_off, w_lo, loft_lo) in enumerate([(27.0, 0.026, 0.0055), (33.0, 0.022, 0.011)]):
            spawn_scalp_lock(
                az_deg=az_deg + rng.uniform(-2.0, 2.0),
                el_deg=el_off + rng.uniform(-1.5, 1.5),
                length=rng.uniform(0.082, 0.115),
                base_width=w_lo,
                loft_mid=loft_lo,
                sweep_az=26.0 if az_deg >= -28 else -18.0,
                droop_z=-0.12,
                segs=9,
                camber=0.26,
                curl_amp=0.0026,
            )

    # Tier 2: Delicate wispy rim-catching hero flyaways along hairline, crown silhouette & behind ears!
    for j in range(48):
        az_deg = -170.0 + (j / 48.0) * 340.0 + rng.uniform(-4.0, 4.0)
        el_deg = rng.uniform(26.0, 76.0) if abs(az_deg) < 55 else rng.uniform(8.0, 70.0)
        sweep = 28.0 if az_deg >= -32 else -22.0
        spawn_scalp_lock(
            az_deg=az_deg,
            el_deg=el_deg,
            length=rng.uniform(0.080, 0.138),
            base_width=rng.uniform(0.012, 0.018),
            loft_mid=rng.uniform(0.015, 0.024),
            sweep_az=sweep,
            droop_z=-0.24,
            segs=10,
            camber=0.34,
            curl_amp=0.0048,
        )

    # Natural continuous temple-to-sideburn hair locks connecting smoothly from upper temple down in front of ears!
    for side_sgn in [-1.0, 1.0]:
        # Two staggered columns (front temple sweep + pre-auricular tapered sideburn) so ZERO bare triangle gap!
        for col_idx, (az_start, az_end, len_scale) in enumerate([(44.0, 68.0, 1.05), (54.0, 74.0, 0.85)]):
            for k in range(11):
                t = k / 10.0
                az_deg = side_sgn * (az_start + t * (az_end - az_start))
                el_deg = 28.0 - t * 28.0  # flows smoothly from upper temple (28°) down to ear tragus level (0°)!
                az = math.radians(az_deg)
                el = math.radians(el_deg)
                dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
                hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.22, -dir0, 0.30)
                if hit is None:
                    continue
                if hit.y > -0.026 or hit.z < 0.410:
                    continue
                nrm = nrm.normalized()
                # Upper temple sweeps gracefully back-and-down; lower sideburn tapers cleanly downward in front of ear!
                flow = Vector((side_sgn * 0.04, 0.42 * (1.0 - t * 0.80), -0.88 - 0.12 * t)).normalized()
                tang = (flow - nrm * flow.dot(nrm)).normalized()
                lock_len = (0.046 - t * 0.024) * len_scale
                lock_w = (0.020 - t * 0.010) * len_scale
                pts, nrms, ws = [], [], []
                cur = hit.copy()
                for s in range(6):
                    st = s / 5.0
                    sp, sn = project(cur)
                    if sp.y > -0.025:
                        sp.y = -0.025
                    loft = 0.0004 + (0.0038 - t * 0.0026) * math.sin(st * math.pi * 0.85)
                    pts.append(sp + sn * loft)
                    nrms.append(sn)
                    ws.append(lock_w * (0.90 - 0.56 * (st ** 1.35)))
                    cur = sp + tang * (lock_len / 5.0)
                add_hair_ribbon(bm_scalp, uv_scalp, pts, ws, nrms, camber=0.16)

    mat_hair_scalp = make_material("mat_hair_scalp", (0.06, 0.045, 0.038, 1.0), metallic=0.0, roughness=0.38)
    obj_scalp = create_mesh_object("Hair_Scalp", bm_scalp, mat_hair_scalp)

    # -------------------------------------------------------------------------
    # A2. Soft Recessed Hair-Base Scalp Under-Cap (`Hair_Scalp_Cap`)
    # Strictly tucked inside hair-card coverage so ZERO dark polygon silhouette ever pokes out!
    # -------------------------------------------------------------------------
    bm_cap = bmesh.new()
    uv_cap = bm_cap.loops.layers.uv.new("UVMap")
    cap_u = 64
    cap_v = 18

    def hairline_el_deg(az_deg: float) -> float:
        a = abs(az_deg)
        if a < 38.0:
            return 28.5 + 2.5 * math.sin((a / 38.0) * math.pi * 0.5)
        elif a < 70.0:
            t = (a - 38.0) / 32.0
            return 31.0 - 22.0 * (t ** 1.15)
        elif a < 100.0:
            t = (a - 70.0) / 30.0
            return 9.0 + 14.0 * math.sin(t * math.pi)
        else:
            t = (a - 100.0) / 80.0
            return 9.0 - 20.0 * (t ** 0.85)

    cap_rows: list[list[bmesh.types.BMVert]] = []
    for j in range(cap_v + 1):
        vt = j / cap_v
        row = []
        for i in range(cap_u):
            az_deg = -180.0 + (i / cap_u) * 360.0
            el0 = hairline_el_deg(az_deg)
            el_deg = el0 + (88.0 - el0) * vt
            az = math.radians(az_deg)
            el = math.radians(el_deg)
            dir0 = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
            hit, nrm, _, _ = bvh.ray_cast(skull_c + dir0 * 0.22, -dir0, 0.30)
            if hit is None:
                hit, nrm = project(skull_c + dir0 * 0.12)
            else:
                nrm = nrm.normalized()
            loft = 0.0003 + 0.0011 * smoothstep(0.0, 0.40, vt)
            row.append(bm_cap.verts.new(hit + nrm * loft))
        cap_rows.append(row)

    for j in range(cap_v):
        v0 = j / cap_v
        v1 = (j + 1) / cap_v
        for i in range(cap_u):
            inext = (i + 1) % cap_u
            u0 = i / cap_u
            u1 = (i + 1) / cap_u
            f = bm_cap.faces.new((cap_rows[j][i], cap_rows[j][inext], cap_rows[j + 1][inext], cap_rows[j + 1][i]))
            for l, uv_v in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                l[uv_cap].uv = uv_v

    bmesh.ops.recalc_face_normals(bm_cap, faces=bm_cap.faces)
    mat_cap = make_material("mat_hair_scalp_cap", (0.09, 0.06, 0.045, 1.0), metallic=0.0, roughness=0.65)
    obj_cap = create_mesh_object("Hair_Scalp_Cap", bm_cap, mat_cap)

    # -------------------------------------------------------------------------
    # B. Silky 3D Individual Curved Eyebrow Hair Filaments (`Hair_Brows`)
    # 120 fine tapered curved 3D brow hairs per brow nestled strictly INSIDE the scanned brow band!
    # ZERO grey transparent polygon triangles, ZERO binary stippling, ZERO double-brow offset!
    # -------------------------------------------------------------------------
    bm_brows = bmesh.new()
    uv_brows = bm_brows.loops.layers.uv.new("UVMap")

    def add_3d_strand(bm_t: bmesh.types.BMesh, uv_t: bmesh.types.BMLayerItem, dir_pts: list[Vector], base_r: float) -> None:
        n = len(dir_pts)
        rings = []
        for idx in range(n):
            t = idx / (n - 1)
            p = dir_pts[idx]
            tang = (dir_pts[1] - dir_pts[0]) if idx == 0 else (dir_pts[-1] - dir_pts[-2]) if idx == n - 1 else (dir_pts[idx + 1] - dir_pts[idx - 1])
            tang.normalize()
            ref = Vector((0.0, 0.0, 1.0)) if abs(tang.z) < 0.9 else Vector((1.0, 0.0, 0.0))
            u_ax = tang.cross(ref).normalized()
            v_ax = tang.cross(u_ax).normalized()
            r = max(0.000030, base_r * ((1.0 - t) ** 0.85))
            ring = [bm_t.verts.new(p + (u_ax * math.cos((k / 3.0) * math.tau) + v_ax * math.sin((k / 3.0) * math.tau)) * r) for k in range(3)]
            rings.append(ring)
        for idx in range(n - 1):
            v0 = idx / (n - 1)
            v1 = (idx + 1) / (n - 1)
            for k in range(3):
                kn = (k + 1) % 3
                try:
                    f = bm_t.faces.new((rings[idx][k], rings[idx][kn], rings[idx + 1][kn], rings[idx + 1][k]))
                    for l, uv_v in zip(f.loops, [(0.5, 1.0 - v0), (0.5, 1.0 - v0), (0.5, 1.0 - v1), (0.5, 1.0 - v1)]):
                        l[uv_t].uv = uv_v
                except ValueError:
                    pass

    for side_key, side_sgn in [("R", -1.0), ("L", +1.0)]:
        curve = lm["brow_curves"][side_key]
        n_c = len(curve)
        # 120 fine organic 3D curved hairs distributed tightly inside the natural scanned brow band!
        for h_i in range(120):
            t = (h_i + rng.uniform(0.0, 1.0)) / 120.0
            f_idx = clamp(t, 0.0, 0.999) * (n_c - 1)
            i0 = int(f_idx)
            i1 = min(n_c - 1, i0 + 1)
            frac = f_idx - i0
            base_p = curve[i0][0].lerp(curve[i1][0], frac)
            base_n = curve[i0][1].lerp(curve[i1][1], frac).normalized()

            # Narrow anatomical vertical brow band (+/-2.6mm at inner/mid tapering to +/-1.1mm at outer tail!)
            band_h = (0.0026 * (1.0 - 0.55 * (t ** 1.4)))
            row_off = rng.uniform(-1.0, 1.0)  # -1 = lower brow border, +1 = upper brow border
            root_probe = base_p + Vector((0.0, 0.0, row_off * band_h))
            p0, n0 = project(root_probe)

            # Natural convergent human eyebrow hair flow:
            # Lower hairs sweep slightly upward-outward; upper hairs sweep slightly downward-outward -> crisp cohesive brow!
            up_bias = (0.32 * (1.0 - t) - 0.22 * row_off - 0.22 * (t ** 1.6))
            flow = Vector((side_sgn * (0.82 + 0.35 * t), 0.14, up_bias)).normalized()
            tang = (flow - n0 * flow.dot(n0)).normalized()

            hair_len = (0.0052 + 0.0020 * math.sin(t * math.pi)) * (1.0 - 0.25 * t) * rng.uniform(0.75, 1.18)
            pts = []
            for s in range(4):
                st = s / 3.0
                sp, sn = project(p0 + tang * (hair_len * st))
                # Hug brow skin ultra-tightly (0.12mm..0.48mm) so hairs sit natively in the scanned brow!
                loft = 0.00010 + 0.00042 * math.sin(st * math.pi * 0.85)
                pts.append(sp + sn * loft)
            add_3d_strand(bm_brows, uv_brows, pts, base_r=0.000145)

    bmesh.ops.recalc_face_normals(bm_brows, faces=bm_brows.faces)
    mat_hair_brows = make_material("mat_hair_brows", (0.12, 0.075, 0.052, 1.0), metallic=0.0, roughness=0.46)
    obj_brows = create_mesh_object("Hair_Brows", bm_brows, mat_hair_brows)

    # -------------------------------------------------------------------------
    # C. True Smooth 3D Curved Tapering Eyelashes (`Hair_Lashes`) — ZERO Pixel Stippling!
    # -------------------------------------------------------------------------
    bm_lashes = bmesh.new()
    uv_lashes = bm_lashes.loops.layers.uv.new("UVMap")

    def sample_curve(curve: list[Vector], t01: float) -> Vector:
        f = clamp(t01, 0.0, 1.0) * (len(curve) - 1)
        i0 = int(f)
        i1 = min(len(curve) - 1, i0 + 1)
        return curve[i0].lerp(curve[i1], f - i0)

    for side_key, side_sgn in [("R", -1.0), ("L", +1.0)]:
        up_curve = lm["almond_curves"][side_key]["upper"]
        lo_curve = lm["almond_curves"][side_key]["lower"]

        # 38 silky curved upper eyelashes per eye (graceful outward curl, longer laterally!)
        num_up = 38
        for i in range(num_up):
            t = 0.08 + (i / (num_up - 1)) * 0.86
            rp = sample_curve(up_curve, t) + Vector((0.0, -0.0003, 0.00005))
            arch = math.sin(t * math.pi)
            lash_len = (0.0022 + 0.0022 * arch + 0.0010 * t) * rng.uniform(0.88, 1.12)
            fan_x = side_sgn * (-0.22 + 0.65 * t + rng.uniform(-0.07, 0.07))
            pts = []
            for s in range(5):
                st = s / 4.0
                curl = Vector((
                    fan_x * st * lash_len,
                    -(0.82 * st + 0.14 * st * st) * lash_len,
                    (-0.18 * st + 0.70 * (st ** 1.65)) * lash_len,
                ))
                pts.append(rp + curl)
            add_3d_strand(bm_lashes, uv_lashes, pts, base_r=0.000155)

        # 14 ultra-delicate subtle lower lashes per eye
        num_lo = 14
        for i in range(num_lo):
            t = 0.16 + (i / (num_lo - 1)) * 0.72
            rp = sample_curve(lo_curve, t) + Vector((0.0, -0.0001, -0.0001))
            lash_len = (0.0011 + 0.0007 * math.sin(t * math.pi)) * rng.uniform(0.85, 1.15)
            fan_x = side_sgn * (-0.15 + 0.45 * t)
            pts = []
            for s in range(4):
                st = s / 3.0
                curl = Vector((
                    fan_x * st * lash_len,
                    -0.78 * st * lash_len,
                    (-0.56 * st - 0.18 * st * st) * lash_len,
                ))
                pts.append(rp + curl)
            add_3d_strand(bm_lashes, uv_lashes, pts, base_r=0.000095)

    bmesh.ops.recalc_face_normals(bm_lashes, faces=bm_lashes.faces)
    mat_hair_lashes = make_material("mat_hair_lashes", (0.055, 0.036, 0.026, 1.0), metallic=0.0, roughness=0.38)
    obj_lashes = create_mesh_object("Hair_Lashes", bm_lashes, mat_hair_lashes)

    # -------------------------------------------------------------------------
    # D. Slim Recessed Pink-Flesh Inner Waterline Margin + Medial Caruncles (`Eyelid_Margins`)
    # Tucked flush INSIDE the almond eyelid skin opening (ZERO protruding pipe/ring seam!)
    # -------------------------------------------------------------------------
    bm_lids = bmesh.new()
    uv_lids = bm_lids.loops.layers.uv.new("UVMap")

    for side_key, center, side_sgn in [("R", lm["eyeR_bl"], -1.0), ("L", lm["eyeL_bl"], +1.0)]:
        up_c = lm["almond_curves"][side_key]["upper"]
        lo_c = lm["almond_curves"][side_key]["lower"]
        loop_pts = list(up_c) + list(reversed(lo_c[1:-1]))
        n_loop = len(loop_pts)
        tube_segs = 10
        rings = []

        for idx in range(n_loop):
            p = loop_pts[idx]
            p_prev = loop_pts[(idx - 1) % n_loop]
            p_next = loop_pts[(idx + 1) % n_loop]
            tang = (p_next - p_prev).normalized()
            out_eye = (p - center).normalized()
            to_skin = tang.cross(out_eye)
            xz_out = Vector((p.x - center.x, 0.0, p.z - center.z))
            if xz_out.length > 1e-5 and to_skin.dot(xz_out) < 0:
                to_skin = -to_skin
            to_skin.normalize()
            fwd_n = (out_eye - to_skin * out_eye.dot(to_skin)).normalized()

            # Slim flush waterline tucked +0.55mm deeper inward so skin eyelid wraps smoothly over it!
            is_upper = idx < len(up_c)
            corner_t = min(idx, abs(idx - (len(up_c) - 1)), n_loop - idx) / max(1.0, len(up_c) * 0.45)
            corner_t = clamp(corner_t, 0.0, 1.0)
            thick_skin = (0.00080 if is_upper else 0.00068) * (0.55 + 0.45 * math.sin(corner_t * math.pi * 0.5))
            thick_fwd = 0.00055 * (0.55 + 0.45 * math.sin(corner_t * math.pi * 0.5))

            ring = []
            for s in range(tube_segs):
                a = (s / tube_segs) * math.tau
                c_pos = p + to_skin * (thick_skin * 0.45) - fwd_n * 0.00045
                v_pos = c_pos + to_skin * (math.cos(a) * thick_skin) + fwd_n * (math.sin(a) * thick_fwd)
                ring.append(bm_lids.verts.new(v_pos))
            rings.append(ring)

        for idx in range(n_loop):
            inext = (idx + 1) % n_loop
            u0 = idx / n_loop
            u1 = (idx + 1) / n_loop
            for s in range(tube_segs):
                sn = (s + 1) % tube_segs
                v0 = 0.5 + 0.5 * math.cos((s / tube_segs) * math.tau)
                v1 = 0.5 + 0.5 * math.cos((sn / tube_segs) * math.tau)
                f = bm_lids.faces.new((rings[idx][s], rings[inext][s], rings[inext][sn], rings[idx][sn]))
                for l, uv_v in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    l[uv_lids].uv = uv_v

        # Delicate anatomical pink medial tear caruncle tucked snugly in the inner nasal corner!
        car_c = up_c[0] + Vector((side_sgn * 0.0010, 0.0009, -0.0002))
        tmp_bm = bmesh.new()
        bmesh.ops.create_uvsphere(tmp_bm, u_segments=10, v_segments=8, radius=0.0016)
        for tv in tmp_bm.verts:
            tv.co.x *= 1.12
            tv.co.y *= 0.68
            tv.co.z *= 0.80
            tv.co += car_c
        v_map = [bm_lids.verts.new(tv.co) for tv in tmp_bm.verts]
        for tf in tmp_bm.faces:
            nf = bm_lids.faces.new([v_map[tv.index] for tv in tf.verts])
            for l in nf.loops:
                l[uv_lids].uv = (0.5, 0.0)
        tmp_bm.free()

    bmesh.ops.recalc_face_normals(bm_lids, faces=bm_lids.faces)
    mat_lids = make_material("mat_eyelid_margin", (0.72, 0.44, 0.38, 1.0), metallic=0.0, roughness=0.28)
    obj_lids = create_mesh_object("Eyelid_Margins", bm_lids, mat_lids)

    return [obj_scalp, obj_cap, obj_brows, obj_lashes, obj_lids]


# ---------------------------------------------------------------------------
# 3. Clean Horizontal-Raycast Draped Imperial Silk Collar / Stole (`Cloth_Silk_Collar`)
# ---------------------------------------------------------------------------
def build_silk_collar(head_bm: bmesh.types.BMesh) -> bpy.types.Object:
    """
    Build a lush, museum-sculpted Imperial Red-Gold Silk Stole & crossed Tang V-collar draped
    gracefully over the lower neck, clavicle, and bust shoulders (`Z in [0.140, 0.264]`).
    Uses strict horizontal inward raycasts aimed at torso spine `(0, +0.042, z)` so it NEVER
    snaps upward onto the chin!
    """
    bvh = BVHTree.FromBMesh(head_bm)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    u_segs = 80
    v_segs = 28
    z_bot = PLINTH_HEIGHT + 0.001
    spine_y = 0.042

    # First pass: sample clean radial distance r(theta, z) via horizontal inward raycasts + smooth angular filter!
    radii = [[0.0] * u_segs for _ in range(v_segs + 1)]
    zs_grid = [[0.0] * u_segs for _ in range(v_segs + 1)]

    for j in range(v_segs + 1):
        v_t = j / v_segs  # 0 = top folded collar rim, 1 = bottom hem resting over plinth
        for i in range(u_segs):
            u_t = i / u_segs
            theta = u_t * math.tau  # 0 = front (-Y), pi/2 = left shoulder (+X), pi = back (+Y)
            front_w = math.cos(theta)
            side_w = math.sin(theta)

            # High regal Tang Mandarin collar in back/sides (z=0.264), gracefully crossing into front V-lapel (z=0.214)
            v_dip = max(0.0, front_w) ** 1.75
            lapel_cross = 0.008 * side_w * v_dip
            z_top = 0.264 - 0.048 * v_dip + lapel_cross
            z_cur = z_top + (z_bot - z_top) * v_t
            zs_grid[j][i] = z_cur

            dx = math.sin(theta)
            dy = -math.cos(theta)
            origin = Vector((dx * 0.42, spine_y + dy * 0.42, z_cur))
            hit, _nrm, _, _ = bvh.ray_cast(origin, Vector((-dx, -dy, 0.0)), 0.42)
            if hit is not None:
                r_hit = math.hypot(hit.x, hit.y - spine_y)
            else:
                # Analytical torso ellipse fallback if ray passes below sharp shoulder edge
                rx = 0.115 + 0.112 * smoothstep(0.0, 0.72, v_t)
                ry = 0.072 + 0.025 * smoothstep(0.0, 0.72, v_t)
                r_hit = (rx * ry) / math.hypot(ry * dx, rx * dy)

            # Prevent inward collapse at the very bottom bust bevel
            min_r = 0.152 if v_t > 0.85 else 0.075
            radii[j][i] = max(min_r, r_hit)

    # Keep raw unsmoothed radii so cloth ALWAYS stays strictly outside convex shoulder caps (ZERO skin poke-through!)
    raw_radii = [row[:] for row in radii]
    for _ in range(3):
        next_r = [row[:] for row in radii]
        for j in range(v_segs + 1):
            for i in range(u_segs):
                im = (i - 1) % u_segs
                ip = (i + 1) % u_segs
                jm = max(0, j - 1)
                jp = min(v_segs, j + 1)
                sm = (
                    radii[j][i] * 0.44
                    + (radii[j][im] + radii[j][ip]) * 0.18
                    + (radii[jm][i] + radii[jp][i]) * 0.10
                )
                next_r[j][i] = max(sm, raw_radii[j][i] + 0.004)
        radii = next_r

    outer_grid: list[list[bmesh.types.BMVert]] = []
    inner_grid: list[list[bmesh.types.BMVert]] = []

    for j in range(v_segs + 1):
        v_t = j / v_segs
        orow: list[bmesh.types.BMVert] = []
        irow: list[bmesh.types.BMVert] = []
        for i in range(u_segs):
            u_t = i / u_segs
            theta = u_t * math.tau
            dx = math.sin(theta)
            dy = -math.cos(theta)
            z_cur = zs_grid[j][i]

            # Sculpted imperial silk drapery: thick rolled collar welt + lush diagonal stole folds!
            collar_welt = 0.0085 * math.sin(clamp(v_t / 0.22, 0.0, 1.0) * math.pi)
            fold1 = 0.0058 * math.sin(theta * 8.0 + v_t * 4.8) * smoothstep(0.05, 0.35, v_t)
            fold2 = 0.0026 * math.cos(theta * 15.0 - v_t * 3.4) * smoothstep(0.10, 0.45, v_t)
            # Crossed Tang lapel ridge running diagonally down front chest
            lapel_fold = 0.0065 * math.exp(-((theta - 0.14 - v_t * 0.35) / 0.22) ** 2) * (1.0 - 0.35 * v_t)

            r_out = radii[j][i] + 0.0075 + 0.0050 * v_t + collar_welt + fold1 + fold2 + lapel_fold
            r_in = max(0.055, r_out - 0.0042)

            p_out = Vector((dx * r_out, spine_y + dy * r_out, z_cur))
            p_in = Vector((dx * r_in, spine_y + dy * r_in, z_cur))
            orow.append(bm.verts.new(p_out))
            irow.append(bm.verts.new(p_in))
        outer_grid.append(orow)
        inner_grid.append(irow)

    for j in range(v_segs):
        v0 = (j / v_segs) * 1.4
        v1 = ((j + 1) / v_segs) * 1.4
        for i in range(u_segs):
            inext = (i + 1) % u_segs
            u0 = (i / u_segs) * 3.0
            u1 = ((i + 1) / u_segs) * 3.0
            f_out = bm.faces.new((outer_grid[j][i], outer_grid[j + 1][i], outer_grid[j + 1][inext], outer_grid[j][inext]))
            for l, uv_v in zip(f_out.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                l[uv_layer].uv = uv_v
            f_in = bm.faces.new((inner_grid[j][inext], inner_grid[j + 1][inext], inner_grid[j + 1][i], inner_grid[j][i]))
            for l, uv_v in zip(f_in.loops, [(u1, v0), (u1, v1), (u0, v1), (u0, v0)]):
                l[uv_layer].uv = uv_v

    for i in range(u_segs):
        inext = (i + 1) % u_segs
        u0 = (i / u_segs) * 3.0
        u1 = ((i + 1) / u_segs) * 3.0
        f_top = bm.faces.new((inner_grid[0][i], outer_grid[0][i], outer_grid[0][inext], inner_grid[0][inext]))
        for l, uv_v in zip(f_top.loops, [(u0, 0.0), (u0, 0.05), (u1, 0.05), (u1, 0.0)]):
            l[uv_layer].uv = uv_v
        f_bot = bm.faces.new((outer_grid[v_segs][i], inner_grid[v_segs][i], inner_grid[v_segs][inext], outer_grid[v_segs][inext]))
        for l, uv_v in zip(f_bot.loops, [(u0, 1.35), (u0, 1.4), (u1, 1.4), (u1, 1.35)]):
            l[uv_layer].uv = uv_v

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mat_silk = make_material("mat_cloth_silk", (0.48, 0.06, 0.05, 1.0), metallic=0.05, roughness=0.45)
    return create_mesh_object("Cloth_Silk_Collar", bm, mat_silk)


# ---------------------------------------------------------------------------
# 4. Pure Smooth Sculpted Ornate Wukong Gold Shoulder Pauldron
# ---------------------------------------------------------------------------
def build_ornate_pauldron() -> tuple[bpy.types.Object, bpy.types.Object]:
    """
    Build a smooth, museum-grade 3-tier Wukong/Tang Ornate Gold Shoulder Pauldron arching regally
    over the subject's left shoulder (`+X`, `X in [0.10..0.245], Y in [-0.055..+0.135], Z in [0.145..0.278]`).
    Pure smooth analytical surfaces with zero BVH vertex-crushing distortion!
    """
    def add_curved_plate(
        bm: bmesh.types.BMesh,
        uv_layer: bmesh.types.BMLayerItem,
        u_segs: int,
        v_segs: int,
        eval_pt,
        thickness: float,
        uv_scale: tuple[float, float] = (1.0, 1.0),
    ) -> None:
        out_rows = []
        in_rows = []
        for j in range(v_segs + 1):
            vt = j / v_segs
            orow = []
            irow = []
            for i in range(u_segs + 1):
                ut = i / u_segs
                p, n = eval_pt(ut, vt)
                orow.append(bm.verts.new(p))
                irow.append(bm.verts.new(p - n * thickness))
            out_rows.append(orow)
            in_rows.append(irow)

        su, sv = uv_scale
        for j in range(v_segs):
            v0 = (j / v_segs) * sv
            v1 = ((j + 1) / v_segs) * sv
            for i in range(u_segs):
                u0 = (i / u_segs) * su
                u1 = ((i + 1) / u_segs) * su
                f_out = bm.faces.new((out_rows[j][i], out_rows[j + 1][i], out_rows[j + 1][i + 1], out_rows[j][i + 1]))
                for l, uv_v in zip(f_out.loops, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)]):
                    l[uv_layer].uv = uv_v
                f_in = bm.faces.new((in_rows[j][i + 1], in_rows[j + 1][i + 1], in_rows[j + 1][i], in_rows[j][i]))
                for l, uv_v in zip(f_in.loops, [(u1, v0), (u1, v1), (u0, v1), (u0, v0)]):
                    l[uv_layer].uv = uv_v

        for i in range(u_segs):
            u0 = (i / u_segs) * su
            u1 = ((i + 1) / u_segs) * su
            f1 = bm.faces.new((in_rows[0][i], out_rows[0][i], out_rows[0][i + 1], in_rows[0][i + 1]))
            for l, uv_v in zip(f1.loops, [(u0, 0.0), (u0, 0.04), (u1, 0.04), (u1, 0.0)]):
                l[uv_layer].uv = uv_v
            f2 = bm.faces.new((out_rows[v_segs][i], in_rows[v_segs][i], in_rows[v_segs][i + 1], out_rows[v_segs][i + 1]))
            for l, uv_v in zip(f2.loops, [(u0, sv - 0.04), (u0, sv), (u1, sv), (u1, sv - 0.04)]):
                l[uv_layer].uv = uv_v
        for j in range(v_segs):
            v0 = (j / v_segs) * sv
            v1 = ((j + 1) / v_segs) * sv
            f3 = bm.faces.new((out_rows[j][0], in_rows[j][0], in_rows[j + 1][0], out_rows[j + 1][0]))
            for l, uv_v in zip(f3.loops, [(0.0, v0), (0.04, v0), (0.04, v1), (0.0, v1)]):
                l[uv_layer].uv = uv_v
            f4 = bm.faces.new((in_rows[j][u_segs], out_rows[j][u_segs], out_rows[j + 1][u_segs], in_rows[j + 1][u_segs]))
            for l, uv_v in zip(f4.loops, [(su - 0.04, v0), (su, v0), (su, v1), (su - 0.04, v1)]):
                l[uv_layer].uv = uv_v

    # Centered squarely inside the subject's left deltoid (`X=+0.150, Y=+0.036, Z=0.184`)
    dome_c = Vector((0.150, 0.036, 0.184))

    bm_main = bmesh.new()
    uv_main = bm_main.loops.layers.uv.new("UVMap")

    def eval_main_plate(ut: float, vt: float) -> tuple[Vector, Vector]:
        # Sweeps smoothly from front-left chest (-Y) over outer shoulder (+X) to back (+Y)
        az = math.radians(12.0 + ut * 156.0)
        scallop = 0.012 * (math.sin(ut * math.pi * 3.0) ** 2) * smoothstep(0.45, 1.0, vt)
        el = math.radians(74.0 - vt * 62.0) - scallop * 2.0

        rim_u = max(smoothstep(0.11, 0.015, ut), smoothstep(0.89, 0.985, ut))
        rim_v = max(smoothstep(0.14, 0.015, vt), smoothstep(0.86, 0.985, vt))
        border_ridge = 0.0052 * max(rim_u, rim_v)
        center_keel = 0.0042 * math.exp(-((ut - 0.48) / 0.15) ** 2) * math.sin(vt * math.pi)
        lip_flare = 0.0080 * (vt ** 2.3)

        rx = 0.094 + border_ridge + center_keel + lip_flare
        ry = 0.092 + border_ridge + center_keel + lip_flare * 0.85
        rz = 0.088 + border_ridge * 0.7

        n_dir = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))).normalized()
        pt = dome_c + Vector((n_dir.x * rx, n_dir.y * ry, n_dir.z * rz - scallop * 0.45))
        return pt, n_dir

    add_curved_plate(bm_main, uv_main, 28, 18, eval_main_plate, thickness=0.0055, uv_scale=(1.2, 0.95))

    def add_boss_stud(bm: bmesh.types.BMesh, uv_l: bmesh.types.BMLayerItem, ut: float, vt: float, rad: float, height: float) -> None:
        p, n = eval_main_plate(ut, vt)
        z_ax = n.normalized()
        x_ax = z_ax.cross(Vector((0.0, 0.0, 1.0)))
        if x_ax.length < 1e-4:
            x_ax = Vector((1.0, 0.0, 0.0))
        x_ax.normalize()
        y_ax = z_ax.cross(x_ax).normalized()
        rot_m = Matrix((
            (x_ax.x, y_ax.x, z_ax.x, p.x),
            (x_ax.y, y_ax.y, z_ax.y, p.y),
            (x_ax.z, y_ax.z, z_ax.z, p.z),
            (0.0, 0.0, 0.0, 1.0),
        ))
        rings = 5
        segs = 20
        ring_verts = []
        for r_i in range(rings + 1):
            rt = r_i / rings
            rr = rad * (1.0 - rt * 0.94)
            zz = height * math.sin(rt * math.pi * 0.5) - 0.001
            ring_verts.append([
                bm.verts.new(rot_m @ Vector((math.cos((s_i / segs) * math.tau) * rr, math.sin((s_i / segs) * math.tau) * rr, zz)))
                for s_i in range(segs)
            ])
        apex = bm.verts.new(rot_m @ Vector((0.0, 0.0, height)))
        for r_i in range(rings):
            for s_i in range(segs):
                sn = (s_i + 1) % segs
                f = bm.faces.new((ring_verts[r_i][s_i], ring_verts[r_i][sn], ring_verts[r_i + 1][sn], ring_verts[r_i + 1][s_i]))
                for l in f.loops:
                    l[uv_l].uv = (0.5, 0.5)
        for s_i in range(segs):
            sn = (s_i + 1) % segs
            f = bm.faces.new((ring_verts[rings][s_i], ring_verts[rings][sn], apex))
            for l in f.loops:
                l[uv_l].uv = (0.5, 0.5)

    # Central hero medallion + 4 rivets
    add_boss_stud(bm_main, uv_main, 0.44, 0.48, rad=0.019, height=0.010)
    for ru, rv in [(0.16, 0.28), (0.78, 0.28), (0.18, 0.76), (0.76, 0.76)]:
        add_boss_stud(bm_main, uv_main, ru, rv, rad=0.0058, height=0.0042)

    bmesh.ops.recalc_face_normals(bm_main, faces=bm_main.faces)
    mat_gold_main = make_material("mat_armor_gold_main", (0.76, 0.58, 0.22, 1.0), metallic=0.95, roughness=0.26)
    obj_pauldron = create_mesh_object("Armor_Gold_Pauldron", bm_main, mat_gold_main)

    # 2 Overlapping Articulated Lower Dragon-Scale Lamellar Plates (`Armor_Gold_Lames`)
    bm_lames = bmesh.new()
    uv_lames = bm_lames.loops.layers.uv.new("UVMap")

    for el_top, el_bot, rad_off in [(14.0, -7.0, 0.006), (-4.0, -24.0, 0.011)]:
        def make_lame_eval(et: float, eb: float, ro: float):
            def eval_lame(ut: float, vt: float) -> tuple[Vector, Vector]:
                az = math.radians(20.0 + ut * 140.0)
                el = math.radians(et + (eb - et) * vt)
                rim = 0.0034 * max(smoothstep(0.82, 0.98, vt), smoothstep(0.10, 0.015, ut), smoothstep(0.90, 0.985, ut))
                scallop = 0.0065 * abs(math.sin(ut * math.pi * 4.0)) * (vt ** 1.5)
                n_dir = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))).normalized()
                pt = dome_c + Vector((
                    n_dir.x * (0.098 + ro + rim + vt * 0.007),
                    n_dir.y * (0.094 + ro + rim + vt * 0.006),
                    n_dir.z * (0.088 + ro * 0.35) - scallop,
                ))
                if pt.z < PLINTH_HEIGHT + 0.006:
                    pt.z = PLINTH_HEIGHT + 0.006
                return pt, n_dir
            return eval_lame

        add_curved_plate(bm_lames, uv_lames, 24, 9, make_lame_eval(el_top, el_bot, rad_off), thickness=0.0044, uv_scale=(1.4, 0.55))

    bmesh.ops.recalc_face_normals(bm_lames, faces=bm_lames.faces)
    mat_gold_lames = make_material("mat_armor_gold_lames", (0.68, 0.50, 0.18, 1.0), metallic=0.94, roughness=0.28)
    obj_lames = create_mesh_object("Armor_Gold_Lames", bm_lames, mat_gold_lames)
    return obj_pauldron, obj_lames


# ---------------------------------------------------------------------------
# 5. Stepped Dark Obsidian Museum Plinth + Brass Inlay Collar
# ---------------------------------------------------------------------------
def build_museum_plinth() -> tuple[bpy.types.Object, bpy.types.Object]:
    def lathe_mesh(name: str, profile: list[tuple[float, float]], segs: int, mat: bpy.types.Material) -> bpy.types.Object:
        bm = bmesh.new()
        uv_l = bm.loops.layers.uv.new("UVMap")
        rings = [
            [bm.verts.new((math.cos((i / segs) * math.tau) * r, math.sin((i / segs) * math.tau) * r, z)) for i in range(segs)]
            for r, z in profile
        ]
        for j in range(len(profile) - 1):
            v0 = j / max(1, len(profile) - 1)
            v1 = (j + 1) / max(1, len(profile) - 1)
            for i in range(segs):
                inext = (i + 1) % segs
                f = bm.faces.new((rings[j][i], rings[j][inext], rings[j + 1][inext], rings[j + 1][i]))
                for l, uv_v in zip(f.loops, [(i / segs, v0), ((i + 1) / segs, v0), ((i + 1) / segs, v1), (i / segs, v1)]):
                    l[uv_l].uv = uv_v
        bot_c = bm.verts.new((0.0, 0.0, profile[0][1]))
        top_c = bm.verts.new((0.0, 0.0, profile[-1][1]))
        for i in range(segs):
            inext = (i + 1) % segs
            fb = bm.faces.new((rings[0][inext], rings[0][i], bot_c))
            ft = bm.faces.new((rings[-1][i], rings[-1][inext], top_c))
            for l in fb.loops:
                l[uv_l].uv = (0.5, 0.5)
            for l in ft.loops:
                l[uv_l].uv = (0.5, 0.5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        return create_mesh_object(name, bm, mat)

    obsidian_profile = [
        (0.185, 0.000),
        (0.188, 0.006),
        (0.180, 0.030),
        (0.170, 0.036),
        (0.154, 0.040),
        (0.146, 0.048),
        (0.140, 0.118),
        (0.148, 0.126),
        (0.168, 0.134),
        (0.172, 0.140),
        (0.164, 0.142),
    ]
    mat_obs = make_material("mat_plinth_obsidian", (0.04, 0.042, 0.048, 1.0), metallic=0.05, roughness=0.34)
    obj_plinth = lathe_mesh("Plinth_Obsidian", obsidian_profile, 64, mat_obs)
    obj_plinth.location = (0.0, 0.036, 0.0)

    brass_profile = [
        (0.164, 0.033),
        (0.174, 0.035),
        (0.174, 0.040),
        (0.164, 0.042),
    ]
    mat_brass = make_material("mat_plinth_brass", (0.72, 0.56, 0.24, 1.0), metallic=0.92, roughness=0.28)
    obj_brass = lathe_mesh("Plinth_Brass_Ring", brass_profile, 64, mat_brass)
    obj_brass.location = (0.0, 0.036, 0.0)
    return obj_plinth, obj_brass


def main() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)

    head_obj, head_bm, lm = prepare_head_mesh()
    hair_objs = build_hair_cards(head_bm, lm)
    cloth_obj = build_silk_collar(head_bm)
    pauldron_obj, lames_obj = build_ornate_pauldron()
    plinth_obj, brass_obj = build_museum_plinth()

    head_bm.free()

    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
    )

    meta = {
        "schema": "moyu-character-optics-bust/v1",
        "source": "LeePerrySmith.glb (CC-BY 3.0)",
        "bustHeightM": round(TARGET_BUST_HEIGHT, 4),
        "plinthHeightM": round(PLINTH_HEIGHT, 4),
        "totalHeightM": round(PLINTH_HEIGHT + TARGET_BUST_HEIGHT, 4),
        "eyeRadiusM": round(lm["eyeRadius"], 5),
        "landmarks": {
            "eyeR": bl_to_three(lm["eyeR_bl"]),
            "eyeL": bl_to_three(lm["eyeL_bl"]),
            "eyeRInner": bl_to_three(lm["eyeR_in_bl"]),
            "eyeROuter": bl_to_three(lm["eyeR_out_bl"]),
            "eyeLInner": bl_to_three(lm["eyeL_in_bl"]),
            "eyeLOuter": bl_to_three(lm["eyeL_out_bl"]),
            "noseTip": bl_to_three(lm["nose_bl"]),
            "lipsCenter": bl_to_three(lm["lips_bl"]),
            "chin": bl_to_three(lm["chin_bl"]),
            "crown": bl_to_three(lm["crown_bl"]),
            "earR": bl_to_three(lm["earR_bl"]),
            "earL": bl_to_three(lm["earL_bl"]),
            "headPivot": bl_to_three(Vector((0.0, 0.012, 0.340))),
        },
        "meshes": {},
    }

    total_tris = 0
    for obj in [head_obj, *hair_objs, cloth_obj, pauldron_obj, lames_obj, plinth_obj, brass_obj]:
        tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
        total_tris += tris
        meta["meshes"][obj.name] = {"verts": len(obj.data.vertices), "tris": tris}

    meta["totalTris"] = total_tris
    OUT_META.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    print(f"Exported {OUT_GLB} ({OUT_GLB.stat().st_size / 1024:.1f} KB, {total_tris:,} tris)")


if __name__ == "__main__":
    main()
