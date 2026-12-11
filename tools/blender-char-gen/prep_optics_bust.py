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
    # Seated 1.8mm behind closed upper lid apex so outer lateral canthus wraps snugly in profile!
    eye_radius = 0.0122
    eye_r_center = Vector((
        0.5 * (eye_r_in.x + eye_r_out.x) + 0.0014,
        eye_r_front.y + eye_radius + 0.0018,
        0.5 * (eye_r_in.z + eye_r_out.z) + 0.0004,
    ))
    eye_l_center = Vector((
        0.5 * (eye_l_in.x + eye_l_out.x) - 0.0014,
        eye_l_front.y + eye_radius + 0.0018,
        0.5 * (eye_l_in.z + eye_l_out.z) + 0.0004,
    ))

    # Subdivide ONLY the tight orbital eye-slit region (1 level) for crisp smooth almond eyelids
    eye_edges = set()
    for f in bm.faces:
        fc = f.calc_center_median()
        near_r = abs(fc.x - eye_r_center.x) < 0.022 and abs(fc.z - eye_r_center.z) < 0.016 and fc.y < eye_r_center.y + 0.006
        near_l = abs(fc.x - eye_l_center.x) < 0.022 and abs(fc.z - eye_l_center.z) < 0.016 and fc.y < eye_l_center.y + 0.006
        if near_r or near_l:
            for e in f.edges:
                eye_edges.add(e)
    if eye_edges:
        bmesh.ops.subdivide_edges(bm, edges=list(eye_edges), cuts=1, use_grid_fill=True, smooth=0.25)

    eye_configs = [
        ("R", eye_r_center, eye_r_in, eye_r_out, 0.398, 0.453, -1.0),
        ("L", eye_l_center, eye_l_in, eye_l_out, 0.547, 0.602, +1.0),
    ]

    # Store upper & lower eyelid margin points directly from deformed mesh for 100% flush eyelashes!
    lid_margins: dict[str, dict[str, list[Vector]]] = {"R": {"upper": [], "lower": []}, "L": {"upper": [], "lower": []}}

    for side, center, inner_c, outer_c, u_min, u_max, side_sgn in eye_configs:
        half_w = 0.5 * abs(outer_c.x - inner_c.x)
        slit_v = 0.2965

        for v in bm.verts:
            dx = v.co.x - center.x
            dz = v.co.z - center.z
            if abs(dx) > 0.026 or abs(dz) > 0.020 or v.co.y > center.y + 0.014:
                continue

            u, vv = get_vert_uv(v)
            if u < u_min - 0.018 or u > u_max + 0.018 or vv < 0.256 or vv > 0.336:
                continue

            # Strictly taper to ZERO at both inner & outer canthi (eliminates any lateral step artifact!)
            t_x = dx / max(half_w * 0.96, 0.011)
            if abs(t_x) >= 1.15:
                continue
            horiz_env = math.cos(clamp(abs(t_x), 0.0, 1.0) * math.pi * 0.5) ** 1.35

            # Medial-shifted anatomical upper eyelid arch (alert, commanding gaze kissing top 15% of iris!)
            nasal_shift = -0.10 * side_sgn
            t_upper = clamp((dx - nasal_shift * half_w) / max(half_w * 0.98, 0.011), -1.0, 1.0)
            upper_arch = math.cos(t_upper * math.pi * 0.5) ** 1.10

            # 1) Recessed inner socket/closed-seam vertices ONLY strictly inside inner aperture (|t_x| < 0.86)
            in_slit_band = abs(vv - slit_v) < 0.0042 and abs(t_x) < 0.86
            is_deep_socket = v.co.y > center.y - eye_radius * 0.38 and abs(t_x) < 0.90 and abs(dz) < eye_radius * 0.95

            if in_slit_band or is_deep_socket:
                recess_w = smoothstep(0.92, 0.45, abs(t_x))
                target_y = center.y + 0.0040
                if v.co.y < target_y:
                    v.co.y = v.co.y + (target_y - v.co.y) * max(0.70, recess_w)
                rel = v.co - center
                r = rel.length
                min_r = eye_radius + 0.0020
                if r < min_r and r > 1e-5:
                    v.co = center + rel * (min_r / r)
                continue

            # 2) Upper eyelid skin (vv < slit_v): lift upward cleanly into alert almond arch!
            if vv < slit_v:
                dv_up = slit_v - vv
                vert_env = smoothstep(0.034, 0.003, dv_up)
                # Alert 9.0mm upper lid lift at peak -> exposes full pupil & top 85% of iris cleanly!
                v.co.z += 0.0090 * upper_arch * vert_env

                # Subtle natural upper eyelid crease fold
                crease_bell = math.exp(-((dv_up - 0.014) / 0.0055) ** 2) * horiz_env
                v.co.y += 0.0014 * crease_bell

                # Hug the eyeball sphere tightly with 1.2mm anatomical lid thickness
                rel = v.co - center
                r = rel.length
                target_r = eye_radius + 0.0013
                if r < target_r and r > 1e-5:
                    v.co = center + rel * (target_r / r)

            # 3) Lower eyelid skin (vv > slit_v): gentle anatomical cradle under lower iris edge
            else:
                dv_dn = vv - slit_v
                vert_env = smoothstep(0.026, 0.003, dv_dn)
                v.co.z -= 0.0024 * horiz_env * vert_env
                rel = v.co - center
                r = rel.length
                target_r = eye_radius + 0.0012
                if r < target_r and r > 1e-5:
                    v.co = center + rel * (target_r / r)

    # Guarantee zero skin vertices poke inside the cornea/sclera + smooth lid contour gently
    lid_smooth_verts = []
    for side, center, inner_c, outer_c, *_ in eye_configs:
        safe_r = eye_radius + 0.0009
        for v in bm.verts:
            rel = v.co - center
            if abs(rel.x) < 0.018 and abs(rel.z) < 0.014 and rel.y < -0.002:
                lid_smooth_verts.append(v)
            r = rel.length
            if r < safe_r and r > 1e-5:
                if rel.y < -eye_radius * 0.22 and math.hypot(rel.x, rel.z) < eye_radius * 0.62:
                    v.co.y = center.y + 0.0035
                else:
                    v.co = center + rel * (safe_r / r)

    if lid_smooth_verts:
        bmesh.ops.smooth_vert(bm, verts=lid_smooth_verts, factor=0.25, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        for _side, center, *_ in eye_configs:
            safe_r = eye_radius + 0.0009
            for v in lid_smooth_verts:
                rel = v.co - center
                r = rel.length
                if r < safe_r and r > 1e-5:
                    if rel.y < -eye_radius * 0.22 and math.hypot(rel.x, rel.z) < eye_radius * 0.62:
                        v.co.y = center.y + 0.0035
                    else:
                        v.co = center + rel * (safe_r / r)

    # Sample EXACT deformed upper & lower lid margin curves directly from Head_Skin for flush eyelashes!
    for side, center, inner_c, outer_c, u_min, u_max, _sgn in eye_configs:
        for k in range(11):
            t = 0.08 + (k / 10.0) * 0.84
            tx = inner_c.x + (outer_c.x - inner_c.x) * t
            # Find frontmost upper eyelid rim vertex (z > center.z + 0.001, closest to eyeball front)
            up_cands = [
                v.co for v in bm.verts
                if abs(v.co.x - tx) < 0.0024
                and center.z + 0.0008 < v.co.z < center.z + 0.0115
                and v.co.y < center.y - eye_radius * 0.45
            ]
            if up_cands:
                # Lowest front upper-lid rim vertex at this X = exact eyelash root margin!
                rim_u = min(up_cands, key=lambda p: p.z)
                lid_margins[side]["upper"].append(rim_u.copy())
            lo_cands = [
                v.co for v in bm.verts
                if abs(v.co.x - tx) < 0.0024
                and center.z - 0.0105 < v.co.z < center.z - 0.0008
                and v.co.y < center.y - eye_radius * 0.45
            ]
            if lo_cands:
                # Highest front lower-lid rim vertex at this X = exact lower eyelash root margin!
                rim_l = max(lo_cands, key=lambda p: p.z)
                lid_margins[side]["lower"].append(rim_l.copy())

    # Collect exact scanned brow curves directly from Head_Skin UV coordinates (aligned flush on Map-COL.jpg brows!)
    brow_curves: dict[str, list[tuple[Vector, Vector]]] = {"R": [], "L": []}
    bm.normal_update()
    for side, u0, u1 in [("R", 0.458, 0.386), ("L", 0.542, 0.614)]:
        for k in range(22):
            t = k / 21.0
            tu = u0 + (u1 - u0) * t
            # Exact center of LeePerrySmith scanned eyebrows in Map-COL.jpg (v_bl ~ 0.270 -> 0.264 -> 0.271)
            tv = 0.271 - 0.006 * math.sin(t * math.pi * 0.85) + 0.002 * t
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
        "lid_margins": lid_margins,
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

    mat_hair_scalp = make_material("mat_hair_scalp", (0.06, 0.045, 0.038, 1.0), metallic=0.0, roughness=0.38)
    obj_scalp = create_mesh_object("Hair_Scalp", bm_scalp, mat_hair_scalp)

    # -------------------------------------------------------------------------
    # B. Exact UV-Conformed Layered Eyebrow Feather Cards (`Hair_Brows`)
    # -------------------------------------------------------------------------
    bm_brows = bmesh.new()
    uv_brows = bm_brows.loops.layers.uv.new("UVMap")

    for side_key, side_sgn in [("R", -1.0), ("L", +1.0)]:
        curve = lm["brow_curves"][side_key]
        for i, (p0, n0) in enumerate(curve):
            t = i / max(1, len(curve) - 1)
            # Flow follows real human eyebrow anatomy: inner medial tufts upward, outer tail sweeping laterally!
            up_w = 0.45 * (1.0 - t) + 0.02
            out_w = 0.65 + 0.72 * t
            flow = Vector((side_sgn * out_w, 0.18, up_w - 0.28 * (t ** 2))).normalized()
            tang = (flow - n0 * flow.dot(n0)).normalized()

            card_len = (0.0085 + 0.0032 * math.sin(t * math.pi)) * (1.0 - 0.22 * t)
            card_w = (0.0052 + 0.0020 * math.sin(t * math.pi)) * (1.0 - 0.35 * (t ** 1.4))

            pts, nrms, ws = [], [], []
            for s in range(5):
                st = s / 4.0
                sp, sn = project(p0 + tang * (card_len * st))
                loft = 0.00012 + 0.00055 * math.sin(st * math.pi * 0.85)
                pts.append(sp + sn * loft)
                nrms.append(sn)
                ws.append(card_w * (0.86 + 0.18 * math.sin(st * math.pi) - 0.34 * st))
            add_hair_ribbon(bm_brows, uv_brows, pts, ws, nrms, camber=0.10)

    mat_hair_brows = make_material("mat_hair_brows", (0.055, 0.042, 0.035, 1.0), metallic=0.0, roughness=0.40)
    obj_brows = create_mesh_object("Hair_Brows", bm_brows, mat_hair_brows)

    # -------------------------------------------------------------------------
    # C. Continuous Silky Curved Upper & Lower Eyelash Fringes (`Hair_Lashes`)
    # -------------------------------------------------------------------------
    bm_lashes = bmesh.new()
    uv_lashes = bm_lashes.loops.layers.uv.new("UVMap")

    def build_continuous_lash_curtain(rim_pts: list[Vector], side_sgn: float, is_upper: bool) -> None:
        if len(rim_pts) < 3:
            return
        # Smooth rim curve gently
        smooth_pts = [rim_pts[0].copy()]
        for i in range(1, len(rim_pts) - 1):
            smooth_pts.append(rim_pts[i - 1] * 0.25 + rim_pts[i] * 0.50 + rim_pts[i + 1] * 0.25)
        smooth_pts.append(rim_pts[-1].copy())

        n_u = len(smooth_pts)
        n_v = 5
        grid = []
        for j in range(n_v):
            st = j / (n_v - 1)  # 0 = root on eyelid rim, 1 = curled lash tip
            row = []
            for i, rp in enumerate(smooth_pts):
                t = i / (n_u - 1)
                arch = math.sin(t * math.pi)
                if is_upper:
                    lash_len = 0.0022 + 0.0020 * arch + 0.0007 * t
                    offset = Vector((
                        side_sgn * (0.14 + 0.28 * t) * st * lash_len,
                        -(0.86 * st + 0.14 * st * st) * lash_len,
                        (-0.16 * st + 0.58 * (st ** 1.75)) * lash_len,
                    ))
                    base = rp + Vector((0.0, 0.0004, -0.0004))
                else:
                    lash_len = 0.0010 + 0.0008 * arch
                    offset = Vector((
                        side_sgn * 0.15 * t * st * lash_len,
                        -0.82 * st * lash_len,
                        (-0.55 * st - 0.20 * st * st) * lash_len,
                    ))
                    base = rp + Vector((0.0, 0.0004, 0.0002))
                row.append(bm_lashes.verts.new(base + offset))
            grid.append(row)

        u_repeats = 3.0 if is_upper else 2.5
        for j in range(n_v - 1):
            v0 = j / (n_v - 1)
            v1 = (j + 1) / (n_v - 1)
            for i in range(n_u - 1):
                u0 = (i / (n_u - 1)) * u_repeats
                u1 = ((i + 1) / (n_u - 1)) * u_repeats
                try:
                    f = bm_lashes.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
                    for l, uv_v in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                        l[uv_lashes].uv = uv_v
                except ValueError:
                    pass

    for side_key, side_sgn in [("R", -1.0), ("L", +1.0)]:
        build_continuous_lash_curtain(lm["lid_margins"][side_key]["upper"], side_sgn, is_upper=True)
        build_continuous_lash_curtain(lm["lid_margins"][side_key]["lower"], side_sgn, is_upper=False)

    mat_hair_lashes = make_material("mat_hair_lashes", (0.035, 0.025, 0.020, 1.0), metallic=0.0, roughness=0.35)
    obj_lashes = create_mesh_object("Hair_Lashes", bm_lashes, mat_hair_lashes)

    return [obj_scalp, obj_brows, obj_lashes]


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
