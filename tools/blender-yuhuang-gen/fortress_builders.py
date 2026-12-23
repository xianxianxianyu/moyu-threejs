"""
Closed-Manifold BMesh Builders, D65 Neutral Trim-Sheet Generator, Materials & Fortress Assets
for Wave 1D (`w1d-019-blender-fortress`) — Yuhuang Pavilion / Ming Garrison Bastion.

Coordinate Convention (Blender Z-up -> glTF Y-up via `export_yup=True`):
  - Blender +X -> glTF +X (East)
  - Blender +Y -> glTF -Z (North: outer moat & snow mountains)
  - Blender -Y -> glTF +Z (South: inner city approach)
  - Blender +Z -> glTF +Y (Up; every GLB and every prop sub-group grounded at minZ = 0.000 m)

Exports 4 watertight, D65-calibrated Ming fortress GLB packs:
  1. `yh-citywall-bay.glb`       (20.000 m exact X-pitch tileable North City Wall, deck=10.60m, total=11.95m)
  2. `yh-bastion-stair-gate.glb` (24m x 9.5m retaining wall, 18 bluestone steps, vaulted 过山门 gatehouse)
  3. `yh-stone-moat-bridge.glb`  (5.2m x 18.0m x 4.6m single-arch radial voussoir bluestone moat bridge)
  4. `yh-garrison-props.glb`     (7 origin-centered Ming frontier props, each with local minY = 0.000 m)
"""

from __future__ import annotations

import math
import os
import struct
import zlib
from typing import Sequence

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector
import numpy as np

from snow_shell_helpers import (
    add_cambered_snow_ribbon,
    add_coping_snow_cap,
    add_corner_quoin_stack,
    add_icicle_cluster,
    add_irregular_pine_snow_crust,
    add_overhanging_snow_blanket_grid,
    add_wind_drift_mound,
    make_snow_materials,
)

TRIM_SIZE = 1024

# Blender UV V bands (`v_blender = 1.0 - png_row / 1024`, padded ~6 px away from band seams).
# glTF UV V bands (`flipY = false`) are exact mirror: `(1.0 - v_hi, 1.0 - v_lo)`:
#   fortress_brick : glTF [0.006, 0.244]  (rows   0..255)
#   bluestone_slab : glTF [0.256, 0.478]  (rows 256..495)
#   cast_iron      : glTF [0.490, 0.665]  (rows 496..687)
#   pine_bark      : glTF [0.678, 0.837]  (rows 688..863)
#   banner_cloth   : glTF [0.850, 0.994]  (rows 864..1023)
TRIM_BANDS_BLENDER: dict[str, tuple[float, float]] = {
    "fortress_brick": (0.756, 0.994),
    "bluestone_slab": (0.522, 0.744),
    "cast_iron": (0.335, 0.510),
    "pine_bark": (0.163, 0.322),
    "banner_cloth": (0.006, 0.150),
}

TRIM_BANDS_GLTF: dict[str, tuple[float, float]] = {
    k: (round(1.0 - hi, 4), round(1.0 - lo, 4))
    for k, (lo, hi) in TRIM_BANDS_BLENDER.items()
}


# =============================================================================
# 1. Procedural 1024x1024 D65 Neutral Trim-Sheet Generator
# =============================================================================

def _clamp01(arr: np.ndarray) -> np.ndarray:
    return np.clip(arr, 0.0, 1.0)


def _smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _anisotropic_field(h: int, w: int, freq_u: int, freq_v: int, seed: int) -> np.ndarray:
    """Periodic deterministic 2D field stretched along one axis (seamless in U)."""
    rng = np.random.default_rng(seed)
    gu = max(2, freq_u)
    gv = max(2, freq_v)
    lat = rng.uniform(0.0, 1.0, size=(gv, gu)).astype(np.float32)

    u = (np.arange(w, dtype=np.float32) + 0.5) / w * gu
    v = (np.arange(h, dtype=np.float32) + 0.5) / h * gv

    iu0 = np.floor(u).astype(np.int32) % gu
    iu1 = (iu0 + 1) % gu
    fu = u - np.floor(u)
    su = fu * fu * (3.0 - 2.0 * fu)

    iv0 = np.floor(v).astype(np.int32) % gv
    iv1 = (iv0 + 1) % gv
    fv = v - np.floor(v)
    sv = fv * fv * (3.0 - 2.0 * fv)

    top = lat[np.ix_(iv0, iu0)] * (1.0 - su[None, :]) + lat[np.ix_(iv0, iu1)] * su[None, :]
    bot = lat[np.ix_(iv1, iu0)] * (1.0 - su[None, :]) + lat[np.ix_(iv1, iu1)] * su[None, :]
    return top * (1.0 - sv[:, None]) + bot * sv[:, None]


def _box_blur_2d(img: np.ndarray, r: int = 3) -> np.ndarray:
    k = 2 * r + 1
    pad_x = np.pad(img, ((0, 0), (r, r)), mode="wrap")
    csum_x = np.cumsum(np.pad(pad_x, ((0, 0), (1, 0)), mode="constant"), axis=1)
    blur_x = (csum_x[:, k:] - csum_x[:, :-k]) / k

    pad_y = np.pad(blur_x, ((r, r), (0, 0)), mode="edge")
    csum_y = np.cumsum(np.pad(pad_y, ((1, 0), (0, 0)), mode="constant"), axis=0)
    return (csum_y[k:, :] - csum_y[:-k, :]) / k


def _structure_tensor_anisotropy(field: np.ndarray) -> tuple[float, float]:
    gx = 0.5 * (np.roll(field, -1, axis=1) - np.roll(field, 1, axis=1))
    gy = np.zeros_like(field)
    gy[1:-1, :] = 0.5 * (field[2:, :] - field[:-2, :])
    gy[0, :] = field[1, :] - field[0, :]
    gy[-1, :] = field[-1, :] - field[-2, :]

    jxx = _box_blur_2d(gx * gx, r=3)
    jyy = _box_blur_2d(gy * gy, r=3)
    jxy = _box_blur_2d(gx * gy, r=3)

    trace = jxx + jyy
    diff = jxx - jyy
    disc = np.sqrt(np.maximum(0.0, diff * diff + 4.0 * jxy * jxy))
    coherence = disc / (trace + 1e-9)

    active = trace > np.percentile(trace, 25.0)
    samples = coherence[active] if np.any(active) else coherence.ravel()
    return float(np.percentile(samples, 50.0)), float(np.percentile(samples, 85.0))


def _height_to_opengl_normal(height_mm: np.ndarray, pixel_size_mm: float) -> np.ndarray:
    dh_dx = 0.5 * (np.roll(height_mm, -1, axis=1) - np.roll(height_mm, 1, axis=1)) / pixel_size_mm
    dh_dy = np.zeros_like(height_mm)
    dh_dy[1:-1, :] = 0.5 * (height_mm[2:, :] - height_mm[:-2, :]) / pixel_size_mm
    dh_dy[0, :] = (height_mm[1, :] - height_mm[0, :]) / pixel_size_mm
    dh_dy[-1, :] = (height_mm[-1, :] - height_mm[-2, :]) / pixel_size_mm

    for by in (255, 256, 495, 496, 687, 688, 863, 864):
        dh_dy[by, :] = 0.0

    nx = -dh_dx
    ny = dh_dy
    nz = np.ones_like(height_mm)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len

    out = np.empty((height_mm.shape[0], height_mm.shape[1], 3), dtype=np.uint8)
    out[..., 0] = np.clip(np.round((nx * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    out[..., 1] = np.clip(np.round((ny * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    out[..., 2] = np.clip(np.round((nz * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    return out


def _encode_png_rgb8(rgb: np.ndarray, path: str) -> int:
    h, w, c = rgb.shape
    assert c == 3
    raw_rows = rgb.reshape(h, w * 3).astype(np.int16)
    filtered_chunks: list[bytes] = []
    prev = np.zeros(w * 3, dtype=np.int16)

    for y in range(h):
        row = raw_rows[y]
        left = np.zeros_like(row)
        left[3:] = row[:-3]
        sub = (row - left) & 0xFF
        up = (row - prev) & 0xFF
        sub_cost = int(np.sum(np.minimum(sub, 256 - sub)))
        up_cost = int(np.sum(np.minimum(up, 256 - up)))
        if sub_cost <= up_cost:
            filtered_chunks.append(b"\x01" + sub.astype(np.uint8).tobytes())
        else:
            filtered_chunks.append(b"\x02" + up.astype(np.uint8).tobytes())
        prev = row

    compressed = zlib.compress(b"".join(filtered_chunks), level=9)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    png_bytes = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png_bytes)
    return len(png_bytes)


def build_masonry_trimsheet(out_dir: str) -> dict[str, object]:
    """
    Generate D65-neutral 1024x1024 Ming fortress trimsheet maps:
      - yh-masonry-trim-albedo.png (sRGB)
      - yh-masonry-trim-normal.png (OpenGL +Y tangent normal)
      - yh-masonry-trim-orm.png    (R=AO, G=Roughness, B=Metallic)
    """
    albedo = np.zeros((TRIM_SIZE, TRIM_SIZE, 3), dtype=np.float32)
    height_mm = np.zeros((TRIM_SIZE, TRIM_SIZE), dtype=np.float32)
    ao = np.ones((TRIM_SIZE, TRIM_SIZE), dtype=np.float32)
    rough = np.full((TRIM_SIZE, TRIM_SIZE), 0.78, dtype=np.float32)
    metal = np.zeros((TRIM_SIZE, TRIM_SIZE), dtype=np.float32)

    u = ((np.arange(TRIM_SIZE, dtype=np.float32) + 0.5) / TRIM_SIZE)[None, :]

    # -------------------------------------------------------------------------
    # BAND 1 (rows 0..255): Ming Grey-Ochre Fortress Brick (8x10 staggered courses)
    # -------------------------------------------------------------------------
    h1 = 256
    v1 = ((np.arange(h1, dtype=np.float32) + 0.5) / h1)[:, None]
    cols_b, rows_b = 8.0, 10.0
    row_i = np.floor(v1 * rows_b)
    bu = (u * cols_b + (row_i % 2.0) * 0.5) % 1.0
    bv = (v1 * rows_b) % 1.0
    col_i = np.floor(u * cols_b + (row_i % 2.0) * 0.5) % cols_b

    brick_id = col_i * 13.7 + row_i * 31.3
    brick_hash = np.sin(brick_id * 1.13 + 0.4) * 0.5 + 0.5
    brick_hash2 = np.cos(brick_id * 2.71 + 1.2) * 0.5 + 0.5

    # Sharp recessed lime-mortar bed & head joints
    eu = np.minimum(bu, 1.0 - bu)
    ev = np.minimum(bv, 1.0 - bv) * (h1 / rows_b) / (TRIM_SIZE / cols_b)
    joint_u = _smoothstep(0.022, 0.008, eu)
    joint_v = _smoothstep(0.042, 0.015, ev)
    mortar = np.maximum(joint_u, joint_v)
    bevel_edge = _smoothstep(0.055, 0.020, np.minimum(eu, ev * 0.55)) * (1.0 - mortar)

    # Strong horizontal wire-cut brick striations + faint vertical frost streaks
    wire_cut = _anisotropic_field(h1, TRIM_SIZE, freq_u=6, freq_v=84, seed=11)
    frost_drip = _anisotropic_field(h1, TRIM_SIZE, freq_u=42, freq_v=4, seed=12)
    efflorescence = np.maximum(0.0, frost_drip - 0.72) * 2.4 * (1.0 - mortar)

    # Authentic Ming fortress mix matching yh_zone_upper.jpg: blue-grey qingzhuan & weathered buff-ochre
    is_ochre = brick_hash > 0.52
    base_luma = 114.0 + brick_hash2 * 34.0 + (wire_cut - 0.5) * 18.0 + bevel_edge * 8.0 + efflorescence * 16.0
    br_r = np.where(is_ochre, base_luma * 1.06, base_luma * 0.96)
    br_g = np.where(is_ochre, base_luma * 1.01, base_luma * 0.98)
    br_b = np.where(is_ochre, base_luma * 0.92, base_luma * 1.01)

    mortar_col = 148.0 + (wire_cut - 0.5) * 16.0
    albedo[0:256, :, 0] = np.clip(br_r * (1.0 - mortar) + mortar_col * 1.01 * mortar, 72, 188)
    albedo[0:256, :, 1] = np.clip(br_g * (1.0 - mortar) + mortar_col * 1.00 * mortar, 72, 186)
    albedo[0:256, :, 2] = np.clip(br_b * (1.0 - mortar) + mortar_col * 0.96 * mortar, 68, 182)

    height_mm[0:256, :] = (1.0 - mortar) * (2.6 + (wire_cut - 0.5) * 0.65 + (brick_hash - 0.5) * 0.55) - mortar * 1.8
    ao[0:256, :] = _clamp01(0.95 - mortar * 0.42 - bevel_edge * 0.10 - np.maximum(0.0, 0.45 - frost_drip) * 0.14)
    rough[0:256, :] = _clamp01(0.76 + mortar * 0.16 + (wire_cut - 0.5) * 0.12 - efflorescence * 0.08)
    metal[0:256, :] = 0.0

    # -------------------------------------------------------------------------
    # BAND 2 (rows 256..495): Chiseled Ming Bluestone Flagstones (4x2 ashlar)
    # -------------------------------------------------------------------------
    h2 = 240
    v2 = ((np.arange(h2, dtype=np.float32) + 0.5) / h2)[:, None]
    sr_i = np.floor(v2 * 2.0)
    su = (u * 4.0 + sr_i * 0.5) % 1.0
    sv = (v2 * 2.0) % 1.0
    sc_i = np.floor(u * 4.0 + sr_i * 0.5) % 4.0
    sid = sc_i * 7.3 + sr_i * 19.1
    stint = (np.sin(sid * 3.17) * 0.5 + 0.5) * 18.0 - 9.0

    seu = np.minimum(su, 1.0 - su)
    sev = np.minimum(sv, 1.0 - sv) * (h2 / 2.0) / (TRIM_SIZE / 4.0)
    s_edge = np.minimum(seu, sev)
    s_joint = _smoothstep(0.020, 0.008, s_edge)
    s_chamfer = _smoothstep(0.046, 0.020, s_edge) * (1.0 - s_joint)

    # Strong directional mason's chisel-tooth striations (剁斧面)
    chisel_tooth = np.sin(2.0 * math.pi * (su * 28.0 + sv * 2.0)) * 0.5 + 0.5
    chisel_band = _anisotropic_field(h2, TRIM_SIZE, freq_u=72, freq_v=4, seed=21)
    vein = _anisotropic_field(h2, TRIM_SIZE, freq_u=5, freq_v=28, seed=22)

    s_val = 136.0 + stint + s_chamfer * 12.0 + (chisel_tooth - 0.5) * 10.0 + (chisel_band - 0.5) * 14.0 + (vein - 0.5) * 9.0
    s_grout = 78.0 + (chisel_band - 0.5) * 10.0
    albedo[256:496, :, 0] = np.clip((s_val * 0.96) * (1.0 - s_joint) + s_grout * s_joint, 62, 192)
    albedo[256:496, :, 1] = np.clip((s_val * 0.99) * (1.0 - s_joint) + s_grout * 1.01 * s_joint, 64, 195)
    albedo[256:496, :, 2] = np.clip((s_val * 1.03) * (1.0 - s_joint) + s_grout * 1.04 * s_joint, 68, 200)

    height_mm[256:496, :] = (1.0 - s_joint) * (2.2 + (chisel_tooth - 0.5) * 0.72 + (chisel_band - 0.5) * 0.45) - s_joint * 1.8
    ao[256:496, :] = _clamp01(0.96 - s_joint * 0.48 - s_chamfer * 0.08)
    rough[256:496, :] = _clamp01(0.62 + s_joint * 0.24 + (1.0 - chisel_tooth) * 0.14 + (vein - 0.5) * 0.10)
    metal[256:496, :] = 0.0

    # -------------------------------------------------------------------------
    # BAND 3 (rows 496..687): Forged Cast-Iron Patina + Molded Bands + Studs
    # -------------------------------------------------------------------------
    h3 = 192
    v3 = ((np.arange(h3, dtype=np.float32) + 0.5) / h3)[:, None]
    forge_h = _anisotropic_field(h3, TRIM_SIZE, freq_u=6, freq_v=60, seed=31)
    oxide_v = _anisotropic_field(h3, TRIM_SIZE, freq_u=28, freq_v=6, seed=32)

    rib1 = _smoothstep(0.18, 0.13, v3)
    rib2 = _smoothstep(0.82, 0.87, v3)
    center_rib = np.exp(-(((v3 - 0.50) / 0.045) ** 2))
    rib_mask = np.maximum(np.maximum(rib1, rib2), center_rib)

    # 8 forged domed studs across U on top & bottom molding bands (exact aspect-corrected circles)
    stud_u = (u * 8.0) % 1.0 - 0.5
    stud_mask = np.zeros((h3, TRIM_SIZE), dtype=np.float32)
    stud_collar = np.zeros((h3, TRIM_SIZE), dtype=np.float32)
    stud_x_scale = (TRIM_SIZE / 8.0) / float(h3)
    for sv_c in (0.28, 0.72):
        du = stud_u * stud_x_scale
        dv = v3 - sv_c
        rr = np.sqrt(du * du + dv * dv)
        stud = np.sqrt(np.maximum(0.0, 1.0 - np.minimum(1.0, rr / 0.085) ** 2)) * (rr < 0.085)
        col = _smoothstep(0.118, 0.082, rr) * (1.0 - (rr < 0.082))
        stud_mask = np.maximum(stud_mask, stud)
        stud_collar = np.maximum(stud_collar, col)

    # Polarized metallic mask: burnished iron ridges & studs = 0.90, oxidized scale recesses = 0.0
    metal_sig = rib_mask * 0.85 + stud_mask * 0.95 + (forge_h - 0.5) * 0.35
    is_bare_iron = _smoothstep(0.46, 0.50, metal_sig)  # razor-sharp transition (<3% mid-metal)

    ox_r = 86.0 + (forge_h - 0.5) * 16.0 + oxide_v * 14.0
    ox_g = 82.0 + (forge_h - 0.5) * 14.0 + oxide_v * 8.0
    ox_b = 80.0 + (forge_h - 0.5) * 14.0
    fe_val = 186.0 + (forge_h - 0.5) * 20.0 + stud_mask * 22.0

    albedo[496:688, :, 0] = np.clip(ox_r * (1.0 - is_bare_iron) + fe_val * 0.98 * is_bare_iron, 62, 224)
    albedo[496:688, :, 1] = np.clip(ox_g * (1.0 - is_bare_iron) + fe_val * 0.99 * is_bare_iron, 60, 224)
    albedo[496:688, :, 2] = np.clip(ox_b * (1.0 - is_bare_iron) + fe_val * 1.02 * is_bare_iron, 60, 228)

    height_mm[496:688, :] = rib_mask * 2.0 + stud_mask * 2.8 + (forge_h - 0.5) * 0.35
    ao[496:688, :] = _clamp01(0.92 - stud_collar * 0.44 - (1.0 - rib_mask) * 0.12)
    rough[496:688, :] = _clamp01((0.66 + (1.0 - forge_h) * 0.12) * (1.0 - is_bare_iron) + (0.34 + (1.0 - forge_h) * 0.10) * is_bare_iron)
    metal[496:688, :] = is_bare_iron * 0.90

    # -------------------------------------------------------------------------
    # BAND 4 (rows 688..863): Deep Vertically Fissured Northern Pine & Locust Bark
    # -------------------------------------------------------------------------
    h4 = 176
    fissure_macro = _anisotropic_field(h4, TRIM_SIZE, freq_u=64, freq_v=3, seed=41)
    fissure_fine = _anisotropic_field(h4, TRIM_SIZE, freq_u=144, freq_v=6, seed=42)
    ridge_wave = np.sin(2.0 * math.pi * (u * 26.0 + (fissure_macro - 0.5) * 0.42)) * 0.5 + 0.5
    crack_mask = _smoothstep(0.30, 0.08, ridge_wave)
    plate_var = _anisotropic_field(h4, TRIM_SIZE, freq_u=28, freq_v=5, seed=44)
    ridge_plate = (1.0 - crack_mask) * (0.55 + 0.45 * plate_var)
    lichen = np.maximum(0.0, _anisotropic_field(h4, TRIM_SIZE, freq_u=32, freq_v=10, seed=43) - 0.80) * 2.6 * ridge_plate

    bk_r = 56.0 + ridge_plate * 58.0 + (fissure_fine - 0.5) * 18.0 + lichen * 30.0
    bk_g = 52.0 + ridge_plate * 51.0 + (fissure_fine - 0.5) * 16.0 + lichen * 34.0
    bk_b = 48.0 + ridge_plate * 44.0 + (fissure_fine - 0.5) * 14.0 + lichen * 28.0

    albedo[688:864, :, 0] = np.clip(bk_r, 46, 162)
    albedo[688:864, :, 1] = np.clip(bk_g, 44, 158)
    albedo[688:864, :, 2] = np.clip(bk_b, 42, 148)

    height_mm[688:864, :] = ridge_plate * 3.4 + (fissure_fine - 0.5) * 0.85
    ao[688:864, :] = _clamp01(0.46 + ridge_plate * 0.50)
    rough[688:864, :] = _clamp01(0.94 - ridge_plate * 0.14 + (fissure_fine - 0.5) * 0.08)
    metal[688:864, :] = 0.0

    # -------------------------------------------------------------------------
    # BAND 5 (rows 864..1023): Woven Frontier War Banner Twill Cloth
    # -------------------------------------------------------------------------
    h5 = 160
    v5 = ((np.arange(h5, dtype=np.float32) + 0.5) / h5)[:, None]
    # Pronounced diagonal Ming hemp-silk twill weave for crisp directional anisotropy
    twill = np.sin(2.0 * math.pi * (u * 54.0 + v5 * 14.0)) * 0.5 + 0.5
    slub = _anisotropic_field(h5, TRIM_SIZE, freq_u=4, freq_v=42, seed=51)
    weft_seam = np.exp(-(((v5 - 0.11) / 0.020) ** 2)) + np.exp(-(((v5 - 0.89) / 0.020) ** 2))
    border_band = np.maximum(_smoothstep(0.10, 0.06, v5), _smoothstep(0.90, 0.94, v5))

    # Muted dusty frontier madder-crimson center + aged warm-linen border stripe
    cl_r = 148.0 + (twill - 0.5) * 20.0 + (slub - 0.5) * 14.0
    cl_g = 76.0 + (twill - 0.5) * 14.0 + (slub - 0.5) * 10.0
    cl_b = 66.0 + (twill - 0.5) * 12.0 + (slub - 0.5) * 9.0

    bd_r = 186.0 + (twill - 0.5) * 16.0
    bd_g = 172.0 + (twill - 0.5) * 14.0
    bd_b = 142.0 + (twill - 0.5) * 12.0

    albedo[864:1024, :, 0] = np.clip(cl_r * (1.0 - border_band) + bd_r * border_band - weft_seam * 22.0, 52, 212)
    albedo[864:1024, :, 1] = np.clip(cl_g * (1.0 - border_band) + bd_g * border_band - weft_seam * 18.0, 48, 200)
    albedo[864:1024, :, 2] = np.clip(cl_b * (1.0 - border_band) + bd_b * border_band - weft_seam * 16.0, 46, 178)

    height_mm[864:1024, :] = (twill - 0.5) * 1.1 + border_band * 0.65 - weft_seam * 0.55 + (slub - 0.5) * 0.35
    ao[864:1024, :] = _clamp01(0.88 + twill * 0.12 - weft_seam * 0.34)
    rough[864:1024, :] = _clamp01(0.80 + (1.0 - twill) * 0.12 + (slub - 0.5) * 0.08)
    metal[864:1024, :] = 0.0

    albedo_u8 = np.clip(np.round(albedo), 0, 255).astype(np.uint8)
    normal_u8 = _height_to_opengl_normal(height_mm, pixel_size_mm=1.35)
    orm_u8 = np.empty((TRIM_SIZE, TRIM_SIZE, 3), dtype=np.uint8)
    orm_u8[..., 0] = np.clip(np.round(ao * 255.0), 0, 255).astype(np.uint8)
    orm_u8[..., 1] = np.clip(np.round(rough * 255.0), 0, 255).astype(np.uint8)
    orm_u8[..., 2] = np.clip(np.round(metal * 255.0), 0, 255).astype(np.uint8)

    os.makedirs(out_dir, exist_ok=True)
    paths = {
        "albedo": os.path.join(out_dir, "yh-masonry-trim-albedo.png"),
        "normal": os.path.join(out_dir, "yh-masonry-trim-normal.png"),
        "orm": os.path.join(out_dir, "yh-masonry-trim-orm.png"),
    }
    from PIL import Image as _PilImage
    _PilImage.fromarray(albedo_u8, mode="RGB").quantize(
        colors=256, method=_PilImage.Quantize.MEDIANCUT, dither=_PilImage.Dither.NONE
    ).save(paths["albedo"], format="PNG", optimize=True, compress_level=9)
    _PilImage.fromarray((normal_u8 & 0xFC), mode="RGB").save(
        paths["normal"], format="PNG", optimize=True, compress_level=9
    )
    _PilImage.fromarray(orm_u8, mode="RGB").quantize(
        colors=256, method=_PilImage.Quantize.MEDIANCUT, dither=_PilImage.Dither.NONE
    ).save(paths["orm"], format="PNG", optimize=True, compress_level=9)
    sizes = {
        "yh-masonry-trim-albedo.png": os.path.getsize(paths["albedo"]),
        "yh-masonry-trim-normal.png": os.path.getsize(paths["normal"]),
        "yh-masonry-trim-orm.png": os.path.getsize(paths["orm"]),
    }

    total_bytes = sum(sizes.values())
    total_mb = total_bytes / (1024.0 * 1024.0)
    if total_mb >= 1.50:
        raise RuntimeError(f"Trimsheet combined size {total_mb:.3f} MB exceeds 1.50 MB budget!")

    luma = (
        0.2126 * albedo_u8[..., 0].astype(np.float32)
        + 0.7152 * albedo_u8[..., 1].astype(np.float32)
        + 0.0722 * albedo_u8[..., 2].astype(np.float32)
    )
    comp = luma / 255.0 + height_mm * 0.16
    band_ranges = [
        ("fortress_brick", 0, 256),
        ("bluestone_slab", 256, 496),
        ("cast_iron", 496, 688),
        ("pine_bark", 688, 864),
        ("banner_cloth", 864, 1024),
    ]
    band_metrics: dict[str, dict[str, float]] = {}
    for bname, y0, y1 in band_ranges:
        p50, p85 = _structure_tensor_anisotropy(comp[y0 + 4 : y1 - 4, :])
        med_srgb = float(np.median(luma[y0:y1, :]))
        min_ch = int(np.min(albedo_u8[y0:y1, :, :]))
        band_metrics[bname] = {
            "anisotropyP50": round(p50, 3),
            "anisotropyP85": round(p85, 3),
            "medianSrgb": round(med_srgb, 1),
            "minChannel": min_ch,
        }
        print(f"  [TRIM] {bname:16s} | aniso P50={p50:.3f} P85={p85:.3f} | med={med_srgb:5.1f} | minCh={min_ch}")
        if p85 < 0.65:
            raise RuntimeError(f"Trimsheet band {bname} anisotropy P85={p85:.3f} < 0.65!")
        if bname != "cast_iron" and min_ch < 42:
            raise RuntimeError(f"Trimsheet dielectric band {bname} has dark pixel minCh={min_ch} < 42!")

    all_p50, all_p85 = _structure_tensor_anisotropy(comp)
    metal_norm = orm_u8[..., 2].astype(np.float32) / 255.0
    mid_metal_share = float(np.mean((metal_norm >= 0.12) & (metal_norm <= 0.85)))
    print(f"  [TRIM] OVERALL          | {total_mb:.3f} MB | aniso P50={all_p50:.3f} P85={all_p85:.3f} | midMetal={mid_metal_share * 100:.2f}%")
    if all_p85 < 0.65:
        raise RuntimeError(f"Trimsheet overall anisotropy P85={all_p85:.3f} < 0.65!")
    if mid_metal_share > 0.05:
        raise RuntimeError(f"Trimsheet mid-metallic share {mid_metal_share:.3f} > 0.05!")

    return {
        "resolution": [TRIM_SIZE, TRIM_SIZE],
        "combinedSizeBytes": total_bytes,
        "sizesBytes": sizes,
        "anisotropyP50": round(all_p50, 3),
        "anisotropyP85": round(all_p85, 3),
        "midMetalShare": round(mid_metal_share, 4),
        "uvBandsGltf": TRIM_BANDS_GLTF,
        "bands": band_metrics,
    }


# =============================================================================
# 2. Core Closed-Manifold BMesh Helpers & Materials
# =============================================================================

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


def _srgb_to_lin(c: int) -> float:
    x = max(0.0, min(1.0, c / 255.0))
    return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4


def _load_image_cached(path: str, colorspace: str) -> bpy.types.Image:
    base = os.path.basename(path)
    existing = bpy.data.images.get(base)
    if existing is not None:
        return existing
    img = bpy.data.images.load(path, check_existing=True)
    img.name = base
    img.colorspace_settings.name = colorspace
    return img


def _make_material(
    name: str,
    slot: str,
    base_rgb_srgb: tuple[int, int, int],
    *,
    metallic: float = 0.0,
    roughness: float = 0.72,
    optical_class: str = "dielectric",
    contact_mode: str = "weathered-rest",
    trim_band: str | None = None,
    albedo_img: bpy.types.Image | None = None,
    normal_img: bpy.types.Image | None = None,
    normal_strength: float = 0.85,
    emissive_rgb: tuple[float, float, float] | None = None,
    emissive_strength: float = 1.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat["moyuSlot"] = slot
    mat["opticalClass"] = optical_class
    mat["contactMode"] = contact_mode
    if trim_band is not None:
        mat["trimBand"] = trim_band

    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF") or nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (
        _srgb_to_lin(base_rgb_srgb[0]),
        _srgb_to_lin(base_rgb_srgb[1]),
        _srgb_to_lin(base_rgb_srgb[2]),
        1.0,
    )
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    if albedo_img is not None and trim_band is not None:
        tex_alb = nt.nodes.new("ShaderNodeTexImage")
        tex_alb.image = albedo_img
        nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)

    if normal_img is not None and trim_band is not None:
        tex_nrm = nt.nodes.new("ShaderNodeTexImage")
        tex_nrm.image = normal_img
        nrm_node = nt.nodes.new("ShaderNodeNormalMap")
        nrm_node.inputs["Strength"].default_value = normal_strength
        nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
        nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    if emissive_rgb is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emissive_rgb, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength

    return mat


def create_fortress_materials(tex_dir: str) -> dict[str, bpy.types.Material]:
    alb_img = _load_image_cached(os.path.join(tex_dir, "yh-masonry-trim-albedo.png"), "sRGB")
    nrm_img = _load_image_cached(os.path.join(tex_dir, "yh-masonry-trim-normal.png"), "Non-Color")

    mats = {
        "fortress_brick": _make_material(
            "fortress_brick", "fortressBrick", (128, 124, 118),
            metallic=0.0, roughness=0.84, optical_class="dielectric",
            contact_mode="weathered-rest", trim_band="fortress_brick",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.90,
        ),
        "bluestone_slab": _make_material(
            "bluestone_slab", "bluestoneSlab", (134, 138, 142),
            metallic=0.0, roughness=0.72, optical_class="dielectric",
            contact_mode="weathered-rest", trim_band="bluestone_slab",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.85,
        ),
        "bluestone_step": _make_material(
            "bluestone_step", "bluestoneStep", (138, 142, 146),
            metallic=0.0, roughness=0.66, optical_class="dielectric",
            contact_mode="weathered-rest", trim_band="bluestone_slab",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.80,
        ),
        "cast_iron": _make_material(
            "cast_iron", "castIron", (152, 154, 158),
            metallic=0.88, roughness=0.42, optical_class="metal",
            contact_mode="weathered-rest", trim_band="cast_iron",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.90,
        ),
        "pine_bark": _make_material(
            "pine_bark", "pineBark", (94, 86, 78),
            metallic=0.0, roughness=0.88, optical_class="dielectric",
            contact_mode="organic-grow", trim_band="pine_bark",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.95,
        ),
        "banner_cloth": _make_material(
            "banner_cloth", "bannerCloth", (152, 78, 68),
            metallic=0.0, roughness=0.82, optical_class="dielectric",
            contact_mode="weathered-rest", trim_band="banner_cloth",
            albedo_img=alb_img, normal_img=nrm_img, normal_strength=0.75,
        ),
        "roof_grey_tile": _make_material(
            "roof_grey_tile", "roofGreyTile", (110, 114, 118),
            metallic=0.0, roughness=0.72, optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "timber_crimson": _make_material(
            "timber_crimson", "timberCrimson", (134, 66, 58),
            metallic=0.0, roughness=0.56, optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "timber_weathered_beam": _make_material(
            "timber_weathered_beam", "timberWeatheredBeam", (108, 98, 88),
            metallic=0.0, roughness=0.86, optical_class="dielectric",
            contact_mode="weathered-rest",
        ),
        "bronze_patina": _make_material(
            "bronze_patina", "bronzePatina", (148, 160, 140),
            metallic=0.86, roughness=0.40, optical_class="metal",
            contact_mode="clean-gasket",
        ),
        "brazier_embers": _make_material(
            "brazier_embers", "brazierEmbers", (214, 112, 52),
            metallic=0.0, roughness=0.68, optical_class="emissive",
            contact_mode="clean-gasket", emissive_rgb=(0.95, 0.36, 0.08),
            emissive_strength=2.2,
        ),
        "lantern_paper": _make_material(
            "lantern_paper", "lanternPaper", (234, 222, 196),
            metallic=0.0, roughness=0.38, optical_class="emissive",
            contact_mode="clean-gasket", emissive_rgb=(0.96, 0.86, 0.68),
            emissive_strength=1.5,
        ),
    }

    # Alpha-cutout `油松` pine needle sprig card material (`alphaMode: MASK`, `alphaCutoff: 0.42`, `doubleSided: true`)
    sprig_path = os.path.join(tex_dir, "yh-pine-sprig-alpha.png")
    pine_mat = bpy.data.materials.new(name="pine_needles")
    pine_mat.use_nodes = True
    pine_mat.use_backface_culling = False
    pine_mat["moyuSlot"] = "pineNeedles"
    pine_mat["opticalClass"] = "dielectric"
    pine_mat["contactMode"] = "organic-grow"
    pine_mat["openSheetClass"] = "foliage-card"
    pine_mat["attachment"] = "foliage-card"
    nt_p = pine_mat.node_tree
    bsdf_p = nt_p.nodes.get("Principled BSDF") or nt_p.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf_p.inputs["Metallic"].default_value = 0.0
    bsdf_p.inputs["Roughness"].default_value = 0.78
    if os.path.exists(sprig_path):
        sprig_img = _load_image_cached(sprig_path, "sRGB")
        sprig_img.pack()
        tex_p = nt_p.nodes.new("ShaderNodeTexImage")
        tex_p.image = sprig_img
        tex_p.extension = "CLIP"
        gt_p = nt_p.nodes.new("ShaderNodeMath")
        gt_p.operation = "GREATER_THAN"
        gt_p.inputs[1].default_value = 0.42
        nt_p.links.new(tex_p.outputs["Color"], bsdf_p.inputs["Base Color"])
        nt_p.links.new(tex_p.outputs["Alpha"], gt_p.inputs[0])
        nt_p.links.new(gt_p.outputs["Value"], bsdf_p.inputs["Alpha"])
    else:
        bsdf_p.inputs["Base Color"].default_value = (_srgb_to_lin(72), _srgb_to_lin(96), _srgb_to_lin(68), 1.0)
    mats["pine_needles"] = pine_mat

    mats.update(make_snow_materials())
    return mats


def apply_box_uv_to_bmesh(
    bm: bmesh.types.BMesh,
    trim_band: str | None = None,
    u_scale: float = 0.25,
    v_tile_span_m: float = 0.0,
) -> None:
    """Metric triplanar UV mapping confined cleanly inside each Blender trim-band V range."""
    uv_layer = bm.loops.layers.uv.verify()
    v_lo, v_hi = TRIM_BANDS_BLENDER.get(trim_band, (0.02, 0.98)) if trim_band else (0.02, 0.98)
    v_span = v_hi - v_lo

    zs = [v.co.z for v in bm.verts]
    ys = [v.co.y for v in bm.verts]
    xs = [v.co.x for v in bm.verts]
    z_min, z_max = (min(zs), max(zs)) if zs else (0.0, 1.0)
    y_min, y_max = (min(ys), max(ys)) if ys else (0.0, 1.0)
    x_min, x_max = (min(xs), max(xs)) if xs else (0.0, 1.0)

    z_denom = max(1e-4, z_max - z_min)
    y_denom = max(1e-4, y_max - y_min)
    x_denom = max(1e-4, x_max - x_min)

    bm.normal_update()
    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        if v_tile_span_m > 0.0:
            f_zs = [l.vert.co.z for l in face.loops]
            f_ys = [l.vert.co.y for l in face.loops]
            fz_min = min(f_zs)
            fy_min = min(f_ys)
            fz_span = max(v_tile_span_m, max(f_zs) - fz_min)
            fy_span = max(v_tile_span_m, max(f_ys) - fy_min)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                raw_u = co.x * u_scale
                if v_tile_span_m > 0.0:
                    raw_v = (co.y - fy_min) / fy_span
                else:
                    raw_v = (co.y - y_min) / y_denom
            elif ax >= ay:
                raw_u = co.y * u_scale
                if v_tile_span_m > 0.0:
                    raw_v = (co.z - fz_min) / fz_span
                else:
                    raw_v = (co.z - z_min) / z_denom
            else:
                raw_u = co.x * u_scale
                if v_tile_span_m > 0.0:
                    raw_v = (co.z - fz_min) / fz_span
                else:
                    raw_v = (co.z - z_min) / z_denom
            if trim_band == "banner_cloth":
                raw_u = (co.x - x_min) / x_denom
                raw_v = (co.z - z_min) / z_denom
            tv = max(0.0, min(1.0, raw_v))
            loop[uv_layer].uv = (raw_u, v_lo + tv * v_span)


def finalize_bmesh_object(
    bm: bmesh.types.BMesh,
    name: str,
    material: bpy.types.Material,
    parent: bpy.types.Object | None = None,
    *,
    u_scale: float = 0.25,
    v_tile_span_m: float = 0.0,
    smooth_shade: bool = True,
    weighted_normals: bool = True,
    contact_mode: str | None = None,
    preserve_uvs: bool = False,
    extras: dict[str, object] | None = None,
) -> bpy.types.Object:
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    degen_faces = [f for f in bm.faces if f.calc_area() < 1e-10]
    if degen_faces:
        bmesh.ops.delete(bm, geom=degen_faces, context="FACES_ONLY")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    if not preserve_uvs:
        eff_band = material.get("trimBand")
        apply_box_uv_to_bmesh(bm, trim_band=eff_band, u_scale=u_scale, v_tile_span_m=v_tile_span_m)

    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="SHORT_EDGE", ngon_method="BEAUTY")
    degen_tris = [f for f in bm.faces if f.calc_area() < 1e-10]
    if degen_tris:
        bmesh.ops.delete(bm, geom=degen_tris, context="FACES_ONLY")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()

    if smooth_shade:
        for poly in me.polygons:
            poly.use_smooth = True
    me.materials.append(material)

    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    if weighted_normals and smooth_shade:
        mod = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
        mod.weight = 65
        mod.keep_sharp = False
    obj["contactMode"] = contact_mode if contact_mode is not None else material.get("contactMode", "weathered-rest")
    obj["opticalClass"] = material.get("opticalClass", "dielectric")
    if extras:
        for k, v in extras.items():
            obj[k] = v
    return obj


def _copy_bmesh_into(src: bmesh.types.BMesh, dst: bmesh.types.BMesh) -> list[bmesh.types.BMVert]:
    vmap: dict[int, bmesh.types.BMVert] = {}
    out: list[bmesh.types.BMVert] = []
    for v in src.verts:
        nv = dst.verts.new(v.co)
        vmap[v.index] = nv
        out.append(nv)
    for f in src.faces:
        try:
            dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    return out


def add_beveled_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.018,
    segments: int = 1,
    rot_euler: tuple[float, float, float] | None = None,
) -> list[bmesh.types.BMVert]:
    sx, sy, sz = max(0.012, size[0]), max(0.012, size[1]), max(0.012, size[2])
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
    out = _copy_bmesh_into(tmp, bm)
    tmp.free()
    return out


def add_lofted_prism(
    bm: bmesh.types.BMesh,
    section_xy: Sequence[tuple[float, float]],
    frames: Sequence[tuple[Vector, Vector, Vector, Vector, tuple[float, float]]],
    cap_start: bool = True,
    cap_end: bool = True,
) -> list[bmesh.types.BMVert]:
    n_pts = len(section_xy)
    assert n_pts >= 3 and len(frames) >= 2
    rings: list[list[bmesh.types.BMVert]] = []
    all_verts: list[bmesh.types.BMVert] = []

    for origin, ax_u, ax_v, _fwd, (su, sv) in frames:
        ring = []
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

    if cap_start:
        try:
            bm.faces.new(list(reversed(rings[0])))
        except ValueError:
            pass
    if cap_end:
        try:
            bm.faces.new(list(rings[-1]))
        except ValueError:
            pass
    return all_verts


def add_extruded_yz_along_x(
    bm: bmesh.types.BMesh,
    section_yz: Sequence[tuple[float, float]],
    x0: float,
    x1: float,
    rings: int = 2,
) -> list[bmesh.types.BMVert]:
    """Extrude a closed 2D (y, z) profile cleanly from exact x0 to x1 with ZERO X-shrinkage."""
    ax_u = Vector((0.0, 1.0, 0.0))
    ax_v = Vector((0.0, 0.0, 1.0))
    fwd = Vector((1.0, 0.0, 0.0))
    n_r = max(2, rings)
    frames = [
        (Vector((x0 + (x1 - x0) * (i / (n_r - 1)), 0.0, 0.0)), ax_u, ax_v, fwd, (1.0, 1.0))
        for i in range(n_r)
    ]
    return add_lofted_prism(bm, section_yz, frames)


def add_extruded_section_along_axis(
    bm: bmesh.types.BMesh,
    section_2d: Sequence[tuple[float, float]],
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    up_hint: tuple[float, float, float] = (0.0, 0.0, 1.0),
    rings_along: int = 2,
) -> list[bmesh.types.BMVert]:
    v0, v1 = Vector(p0), Vector(p1)
    chord = v1 - v0
    length = chord.length
    assert length > 1e-5
    fwd = chord / length
    up = Vector(up_hint)
    if abs(fwd.dot(up)) > 0.96:
        up = Vector((1.0, 0.0, 0.0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()
    n_r = max(2, rings_along)
    frames = [(v0.lerp(v1, i / (n_r - 1)), ax_u, ax_v, fwd, (1.0, 1.0)) for i in range(n_r)]
    return add_lofted_prism(bm, section_2d, frames)


def make_filleted_rect_section(width: float, height: float, chamfer: float, corner_segs: int = 1) -> list[tuple[float, float]]:
    hx = max(0.006, width * 0.5)
    hy = max(0.006, height * 0.5)
    r = max(0.002, min(chamfer, hx * 0.44, hy * 0.44))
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


def add_cylinder_solid(
    bm: bmesh.types.BMesh,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    r0: float,
    r1: float | None = None,
    sides: int = 12,
    chamfer_ends: bool = False,
) -> list[bmesh.types.BMVert]:
    rr1 = r0 if r1 is None else r1
    v0, v1 = Vector(p0), Vector(p1)
    chord = v1 - v0
    fwd = chord.normalized()
    up = Vector((0, 0, 1)) if abs(fwd.z) < 0.94 else Vector((1, 0, 0))
    ax_u = fwd.cross(up).normalized()
    ax_v = ax_u.cross(fwd).normalized()
    sec = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides)]
    if chamfer_ends and chord.length > 0.04:
        c0 = v0 + fwd * min(0.015, chord.length * 0.12)
        c1 = v1 - fwd * min(0.015, chord.length * 0.12)
        frames = [
            (v0, ax_u, ax_v, fwd, (max(0.006, r0 * 0.88), max(0.006, r0 * 0.88))),
            (c0, ax_u, ax_v, fwd, (max(0.007, r0), max(0.007, r0))),
            (c1, ax_u, ax_v, fwd, (max(0.007, rr1), max(0.007, rr1))),
            (v1, ax_u, ax_v, fwd, (max(0.006, rr1 * 0.88), max(0.006, rr1 * 0.88))),
        ]
    else:
        frames = [
            (v0, ax_u, ax_v, fwd, (max(0.007, r0), max(0.007, r0))),
            (v1, ax_u, ax_v, fwd, (max(0.007, rr1), max(0.007, rr1))),
        ]
    return add_lofted_prism(bm, sec, frames)


def add_spline_tube(
    bm: bmesh.types.BMesh,
    control_pts: Sequence[tuple[float, float, float]],
    radii: Sequence[float],
    *,
    sides: int = 9,
    samples_per_seg: int = 4,
    bark_furrow_amp: float = 0.0,
    seed_phase: float = 0.0,
) -> list[bmesh.types.BMVert]:
    """Bishop parallel-transport Catmull-Rom organic tube (min radius >= 0.008m -> >= 16mm solid!)."""
    pts = [Vector(p) for p in control_pts]
    n_ctrl = len(pts)
    assert n_ctrl >= 2 and len(radii) == n_ctrl

    def cr(pa: Vector, pb: Vector, pc: Vector, pd: Vector, t: float) -> Vector:
        t2, t3 = t * t, t * t * t
        return 0.5 * (
            2.0 * pb + (-pa + pc) * t
            + (2.0 * pa - 5.0 * pb + 4.0 * pc - pd) * t2
            + (-pa + 3.0 * pb - 3.0 * pc + pd) * t3
        )

    s_pos: list[Vector] = []
    s_rad: list[float] = []
    for seg in range(n_ctrl - 1):
        pa = pts[max(0, seg - 1)]
        pb = pts[seg]
        pc = pts[seg + 1]
        pd = pts[min(n_ctrl - 1, seg + 2)]
        r0, r1 = radii[seg], radii[seg + 1]
        steps = samples_per_seg if seg < n_ctrl - 2 else samples_per_seg + 1
        for s in range(steps):
            t = s / samples_per_seg
            s_pos.append(cr(pa, pb, pc, pd, t))
            s_rad.append(max(0.008, r0 + (r1 - r0) * t))

    t0 = (s_pos[1] - s_pos[0]).normalized()
    ref = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    ax_u = t0.cross(ref).normalized()
    ax_v = ax_u.cross(t0).normalized()

    sec = []
    for i in range(sides):
        ang = 2.0 * math.pi * i / sides
        furrow = 1.0 + bark_furrow_amp * math.cos(5.0 * ang + seed_phase)
        sec.append((math.cos(ang) * furrow, math.sin(ang) * furrow))

    frames = []
    prev_t = t0
    for idx, pos in enumerate(s_pos):
        if idx == 0:
            tang = (s_pos[1] - s_pos[0]).normalized()
        elif idx == len(s_pos) - 1:
            tang = (s_pos[-1] - s_pos[-2]).normalized()
        else:
            tang = (s_pos[idx + 1] - s_pos[idx - 1]).normalized()
        if tang.length < 1e-6:
            tang = prev_t
        q = prev_t.rotation_difference(tang)
        ax_u = (q @ ax_u).normalized()
        ax_v = ax_u.cross(tang).normalized()
        prev_t = tang
        r = s_rad[idx]
        frames.append((pos, ax_u, ax_v, tang, (r, r)))
    return add_lofted_prism(bm, sec, frames)


def _shift_bmeshes_ground_zero(bmeshes: Sequence[bmesh.types.BMesh], target_z: float = 0.0) -> None:
    min_z = min(v.co.z for bm in bmeshes for v in bm.verts)
    dz = target_z - min_z
    if abs(dz) > 1e-6:
        for bm in bmeshes:
            for v in bm.verts:
                v.co.z += dz


def _add_wangzhu_post(
    bm: bmesh.types.BMesh,
    x: float,
    y: float,
    z_base: float,
    height: float = 1.16,
    post_w: float = 0.22,
    lotus_finial: bool = True,
) -> None:
    """Traditional Ming carved bluestone 望柱 balustrade post with collared base & lotus/lion finial."""
    # Molded base plinth collar
    add_beveled_box(bm, (post_w * 1.24, post_w * 1.24, 0.11), (x, y, z_base + 0.055), bevel=0.015)
    # Chamfered shaft
    shaft_h = height - 0.30
    add_beveled_box(bm, (post_w, post_w, shaft_h), (x, y, z_base + 0.11 + shaft_h * 0.5), bevel=0.022)
    # Stepped lotus capital collar
    z_top = z_base + 0.11 + shaft_h
    add_beveled_box(bm, (post_w * 1.28, post_w * 1.28, 0.065), (x, y, z_top + 0.032), bevel=0.014)
    if lotus_finial:
        n = 10
        unit = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
        prof = [
            (0.0, post_w * 0.42),
            (0.045, post_w * 0.50),
            (0.095, post_w * 0.38),
            (0.145, post_w * 0.22),
            (0.185, post_w * 0.08),
        ]
        frames = [
            (Vector((x, y, z_top + 0.065 + dz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (rad, rad))
            for dz, rad in prof
        ]
        add_lofted_prism(bm, unit, frames)
    else:
        # Simplified sculpted crouching guardian lion-head finial silhouette
        add_beveled_box(bm, (post_w * 0.92, post_w * 1.02, 0.12), (x, y, z_top + 0.125), bevel=0.028)
        add_beveled_box(bm, (post_w * 0.72, post_w * 0.76, 0.10), (x, y + 0.015, z_top + 0.205), bevel=0.026)


def _add_baogushi_drum(
    bm: bmesh.types.BMesh,
    x: float,
    y: float,
    z_base: float,
    scale: float = 1.0,
) -> None:
    """Carved Ming bluestone 抱鼓石 drum-stone terminal guard at stair & bridge approaches."""
    # Molded sumeru pedestal base
    add_beveled_box(bm, (0.38 * scale, 0.76 * scale, 0.22 * scale), (x, y, z_base + 0.11 * scale), bevel=0.020 * scale)
    add_beveled_box(bm, (0.32 * scale, 0.66 * scale, 0.14 * scale), (x, y, z_base + 0.28 * scale), bevel=0.018 * scale)
    # Upright carved stone drum disc facing +/-X
    n = 14
    r = 0.28 * scale
    sec = [(math.cos(2 * math.pi * i / n) * r, math.sin(2 * math.pi * i / n) * r) for i in range(n)]
    add_extruded_yz_along_x(
        bm,
        [(y - 0.04 * scale + py, z_base + 0.62 * scale + pz) for py, pz in sec],
        x - 0.12 * scale,
        x + 0.12 * scale,
        rings=2,
    )
    # Carved back brace scroll block
    add_beveled_box(bm, (0.26 * scale, 0.30 * scale, 0.56 * scale), (x, y + 0.16 * scale, z_base + 0.58 * scale), bevel=0.025 * scale)
    # Raised drum boss medallions on both sides
    for sx in (-1.0, 1.0):
        add_beveled_box(bm, (0.045 * scale, 0.20 * scale, 0.20 * scale), (x + sx * 0.13 * scale, y - 0.04 * scale, z_base + 0.62 * scale), bevel=0.014 * scale)


# =============================================================================
# 3. Asset 1: yh-citywall-bay.glb (20.000m exact X-pitch, deck=10.60m, total=11.95m)
# =============================================================================

def build_yh_citywall_bay(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    20.000m tileable Ming North City Wall module (`X in [-10.000, +10.000]`).
    - Blender +Y = North (outer moat exterior, battered brick face + 1.35m crenulated 雉堞 battlements + 吐水石嘴)
    - Blender -Y = South (inner bastion courtyard, buttressed brick face + 0.95m 女儿墙 inner parapet)
    - Walkable 馬道 deck = exact Z_bl = +10.600m (world +5.40m when placed at world Y = -5.20m)
    - Total height = exact Z_bl = +11.950m (10.60 + 1.35m North battlements)
    ALL continuous horizontal YZ sections extrude flush from exact X=-10.0000 to X=+10.0000!
    """
    root = make_empty("yh_citywall_bay_root", None, (0.0, 0.0, 0.0), {"moduleId": "yh-citywall-bay"})
    x0, x1 = -10.0, 10.0

    bm_brick = bmesh.new()
    bm_stone = bmesh.new()
    bm_deck = bmesh.new()
    bm_snow = bmesh.new()
    bm_snow_drift = bmesh.new()
    bm_icicle = bmesh.new()

    # 1. Stepped Bluestone Plinth Base (Z: 0.00 -> 0.90m, flush X=-10..+10)
    # North foot Y=+5.00m (battered outward), South foot Y=-5.48m
    plinth_sec = [
        (-5.48, 0.00),
        (5.00, 0.00),
        (5.00, 0.42),
        (4.92, 0.50),
        (4.92, 0.86),
        (4.84, 0.92),
        (-5.30, 0.92),
        (-5.38, 0.86),
        (-5.38, 0.50),
        (-5.48, 0.42),
    ]
    add_extruded_yz_along_x(bm_stone, plinth_sec, x0, x1, rings=4)

    # 2. Battered Ming Fortress Brick Wall Core in 3 Z-courses for crisp physical brick UV scale!
    # North slope: Y=+4.84 at Z=0.90 -> Y=+4.50 at Z=10.35 (3.4cm/m batter)
    # South slope: Y=-5.30 at Z=0.90 -> Y=-5.35 at Z=10.35 (near-vertical inner face)
    def north_y(z: float) -> float:
        return 4.84 - (4.84 - 4.50) * ((z - 0.90) / (10.35 - 0.90))

    courses = [(0.90, 3.60), (3.60, 7.10), (7.10, 10.36)]
    for za, zb in courses:
        c_sec = [
            (-5.32, za),
            (north_y(za), za),
            (north_y(zb), zb),
            (-5.32, zb),
        ]
        add_extruded_yz_along_x(bm_brick, c_sec, x0, x1, rings=3)

    # 3. Continuous Beveled Bluestone Stringcourse Belt Cornices (Z=3.55, 7.05, 10.35..10.60m)
    for z_belt, proj in ((3.58, 0.14), (7.08, 0.14)):
        ny = north_y(z_belt)
        belt_n = [
            (ny - 0.10, z_belt - 0.12),
            (ny + proj, z_belt - 0.06),
            (ny + proj, z_belt + 0.08),
            (ny - 0.04, z_belt + 0.16),
            (ny - 0.10, z_belt + 0.16),
        ]
        add_extruded_yz_along_x(bm_stone, belt_n, x0, x1, rings=2)
        belt_s = [
            (-5.32 - proj, z_belt - 0.06),
            (-5.24, z_belt - 0.12),
            (-5.24, z_belt + 0.16),
            (-5.32, z_belt + 0.16),
            (-5.32 - proj, z_belt + 0.08),
        ]
        add_extruded_yz_along_x(bm_stone, belt_s, x0, x1, rings=2)

    # Upper Overhanging Crown Cornice + Flush Walkable 馬道 Deck (exact top Z_bl = +10.600m!)
    # Deck clear N-S spans Y = -4.95 -> +4.05 (9.00m wide!); North parapet sits +4.05..+4.50, South parapet -5.35..-4.95
    crown_sec = [
        (-5.35, 10.34),
        (4.50, 10.34),
        (4.68, 10.42),
        (4.68, 10.56),
        (4.62, 10.60),
        (-5.46, 10.60),
        (-5.52, 10.56),
        (-5.52, 10.42),
    ]
    add_extruded_yz_along_x(bm_stone, crown_sec, x0, x1, rings=4)

    # Beveled transverse flagstone course ribs atop the 9.0m walkable deck (strictly flush inside +-9.96m)
    for rx in (-8.0, -4.0, 0.0, 4.0, 8.0):
        add_beveled_box(bm_deck, (0.34, 8.86, 0.022), (rx, -0.45, 10.594), bevel=0.006)
    # Recessed continuous drainage gutter curb strips flanking North & South parapets
    for gy in (-4.82, 3.92):
        add_extruded_yz_along_x(
            bm_stone,
            [(gy - 0.12, 10.59), (gy + 0.12, 10.59), (gy + 0.10, 10.625), (gy - 0.10, 10.625)],
            x0, x1, rings=2,
        )

    # 4. Continuous South Inner Parapet (女儿墙, Y in [-5.35, -4.95], Z: 10.60 -> 11.55m, height = 0.95m!)
    south_par_sec = [(-5.35, 10.59), (-4.95, 10.59), (-4.97, 11.45), (-5.33, 11.45)]
    add_extruded_yz_along_x(bm_brick, south_par_sec, x0, x1, rings=3)
    south_coping_sec = [
        (-5.40, 11.44), (-4.90, 11.44), (-4.90, 11.51),
        (-4.96, 11.55), (-5.34, 11.55), (-5.40, 11.51),
    ]
    add_extruded_yz_along_x(bm_stone, south_coping_sec, x0, x1, rings=3)

    # 5. Continuous North Breastwork Lower Wall (Z: 10.60 -> 11.08m) + 10 Crenulated 雉堞 Merlons to Z = 11.95m!
    north_bw_sec = [(4.05, 10.59), (4.50, 10.59), (4.48, 11.08), (4.07, 11.08)]
    add_extruded_yz_along_x(bm_brick, north_bw_sec, x0, x1, rings=3)
    north_bw_cap = [(4.03, 11.06), (4.52, 11.06), (4.52, 11.11), (4.48, 11.13), (4.07, 11.13), (4.03, 11.11)]
    add_extruded_yz_along_x(bm_stone, north_bw_cap, x0, x1, rings=3)

    # 10 merlons centered at -9, -7, ..., +9 (1.32m wide, 0.68m embrasure gaps, exact top Z = 11.950m!)
    for mx in (-9.0, -7.0, -5.0, -3.0, -1.0, 1.0, 3.0, 5.0, 7.0, 9.0):
        # Left & right piers framing central recessed archer loophole slot (箭眼)
        for sx in (-0.42, 0.42):
            add_beveled_box(bm_brick, (0.48, 0.43, 0.56), (mx + sx, 4.275, 11.36), bevel=0.020)
        # Solid header brick band across top of merlon
        add_beveled_box(bm_brick, (1.32, 0.43, 0.24), (mx, 4.275, 11.74), bevel=0.020)
        # Beveled bluestone merlon coping cap reaching exact Z = +11.950m!
        add_beveled_box(bm_stone, (1.42, 0.53, 0.11), (mx, 4.275, 11.895), bevel=0.020)

    # 6. Symmetric Buttress Pilasters, Blind Arched Relieving Niches & Bluestone Rain Spouts (strictly inside +-9.6m!)
    pilaster_xs = (-7.5, -2.5, 2.5, 7.5)
    for px in pilaster_xs:
        # North exterior battered buttress pilaster
        add_beveled_box(bm_brick, (1.05, 0.46, 9.48), (px, 4.74, 5.64), bevel=0.035, rot_euler=(0.034, 0.0, 0.0))
        add_beveled_box(bm_stone, (1.18, 0.56, 0.26), (px, 4.62, 10.32), bevel=0.028)
        # North projecting carved bluestone trough rain spout (吐水石嘴)
        add_beveled_box(bm_stone, (0.34, 0.86, 0.12), (px, 4.78, 10.42), bevel=0.016)
        for sx in (-0.12, 0.12):
            add_beveled_box(bm_stone, (0.09, 0.84, 0.11), (px + sx, 4.78, 10.50), bevel=0.012)
        # North decorative relief drip corbel beneath spout
        add_beveled_box(bm_stone, (0.42, 0.36, 0.20), (px, 4.66, 10.24), bevel=0.020)

        # South inner courtyard buttress pilaster + arched relieving framing piers
        add_beveled_box(bm_brick, (0.98, 0.40, 9.46), (px, -5.42, 5.64), bevel=0.035)
        add_beveled_box(bm_stone, (1.12, 0.50, 0.24), (px, -5.44, 10.32), bevel=0.026)

    # Recessed arched blind brick niches between pilasters on South (inner) and North (outer) faces
    for nx in (-5.0, 0.0, 5.0):
        # Twin flanking pilasters framing the blind relieving niche on South face
        for sx in (-1.25, 1.25):
            add_beveled_box(bm_brick, (0.36, 0.22, 4.95), (nx + sx, -5.36, 3.85), bevel=0.022)
        # Radial blind-arch voussoir headers (9 brick wedges) on BOTH North and South!
        for k in range(9):
            ang = math.pi * (k + 0.5) / 9.0
            vx = nx + math.cos(ang) * 1.15
            vz = 6.25 + math.sin(ang) * 0.88
            add_beveled_box(bm_stone if k == 4 else bm_brick, (0.38, 0.26, 0.24), (vx, -5.38, vz), bevel=0.018, rot_euler=(0.0, -(ang - math.pi * 0.5), 0.0))
            add_beveled_box(bm_stone if k == 4 else bm_brick, (0.38, 0.22, 0.24), (vx, north_y(vz) + 0.06, vz), bevel=0.018, rot_euler=(0.0, -(ang - math.pi * 0.5), 0.0))
        # Recessed lower brick drainage weephole frame on North face
        add_beveled_box(bm_stone, (0.48, 0.24, 0.42), (nx, 4.92, 1.48), bevel=0.022)

    # 7. Wave 5A-3 Meso-Silhouette Breakup: pilaster corner quoins, periodic 3D overhanging snow caps,
    #    parapet-base wind-drift snow banks & rain-spout icicles (ALL continuous strips strictly [-10.000, +10.000]!)
    for px in pilaster_xs:
        add_corner_quoin_stack(bm_stone, px - 0.50, 4.86, 0.96, 9.80, 1.0, -1.0, course_h=0.58, long_len=0.34, short_len=0.20, depth=0.16, protrude=0.012)
        add_corner_quoin_stack(bm_stone, px + 0.50, 4.86, 0.96, 9.80, -1.0, -1.0, course_h=0.58, long_len=0.34, short_len=0.20, depth=0.16, protrude=0.012)
        add_corner_quoin_stack(bm_stone, px - 0.48, -5.56, 0.96, 9.80, 1.0, 1.0, course_h=0.58, long_len=0.34, short_len=0.20, depth=0.16, protrude=0.012)
        add_corner_quoin_stack(bm_stone, px + 0.48, -5.56, 0.96, 9.80, -1.0, 1.0, course_h=0.58, long_len=0.34, short_len=0.20, depth=0.16, protrude=0.012)
        # Icicles under North projecting 吐水石嘴 rain spouts
        add_icicle_cluster(
            bm_icicle,
            [Vector((px - 0.08, 5.14, 10.36)), Vector((px + 0.02, 5.16, 10.36)), Vector((px + 0.10, 5.12, 10.36))],
            min_len=0.18, max_len=0.36, max_rad=0.017, seed=px + 1.1,
        )

    # Periodic continuous 3D overhanging snow cap on South inner parapet coping (exact X=-10.000..+10.000!)
    add_coping_snow_cap(bm_snow, x0, x1, -5.40, -4.90, 11.55, height=0.125, overhang_y=0.052, periodic_x=True, segs_x=20, seed=0.4)
    # Periodic continuous 3D snow cap along North breastwork sill (exact X=-10.000..+10.000!)
    add_coping_snow_cap(bm_snow, x0, x1, 4.03, 4.52, 11.13, height=0.088, overhang_y=0.036, periodic_x=True, segs_x=20, seed=1.9)
    # Periodic wind-drift snow lip nestled flush at inner base of South parapet & North breastwork (leaves >= 8.2m clear!)
    add_coping_snow_cap(bm_snow_drift, x0, x1, -4.96, -4.58, 10.60, height=0.14, overhang_y=0.04, periodic_x=True, segs_x=20, seed=2.7)
    add_coping_snow_cap(bm_snow_drift, x0, x1, 3.68, 4.06, 10.60, height=0.12, overhang_y=0.04, periodic_x=True, segs_x=20, seed=3.5)

    # Discrete 3D overhanging snow caps atop all 10 North merlons (strictly inside [-9.75, +9.75])
    for mx in (-9.0, -7.0, -5.0, -3.0, -1.0, 1.0, 3.0, 5.0, 7.0, 9.0):
        add_coping_snow_cap(bm_snow, mx - 0.72, mx + 0.72, 4.01, 4.54, 11.95, height=0.125, overhang_y=0.055, periodic_x=False, segs_x=6, seed=mx * 0.7)

    # Guard exact minZ = 0.000m (do NOT shift X!)
    all_cw_bms = (bm_brick, bm_stone, bm_deck, bm_snow, bm_snow_drift, bm_icicle)
    min_z = min(min(v.co.z for v in b.verts) for b in all_cw_bms)
    for b in all_cw_bms:
        for v in b.verts:
            v.co.z -= min_z

    finalize_bmesh_object(bm_brick, "fortress_brick_citywall_core", mats["fortress_brick"], root, u_scale=0.28, v_tile_span_m=2.8, smooth_shade=False)
    finalize_bmesh_object(bm_stone, "bluestone_slab_citywall_trim", mats["bluestone_slab"], root, u_scale=0.35, v_tile_span_m=1.4, smooth_shade=False)
    finalize_bmesh_object(bm_deck, "bluestone_slab_walkway_ribs", mats["bluestone_slab"], root, u_scale=0.35, v_tile_span_m=1.4, smooth_shade=False)
    finalize_bmesh_object(bm_snow, "snow_shell_citywall_caps", mats["snow_shell"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    finalize_bmesh_object(bm_snow_drift, "snow_drift_citywall_parapet", mats["snow_drift"], root, contact_mode="organic-grow", extras={"isSnowShell": True})
    finalize_bmesh_object(bm_icicle, "snow_icicle_citywall_spouts", mats["snow_icicle"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    return root


# =============================================================================
# 4. Asset 2: yh-bastion-stair-gate.glb (24m x 9.5m, 18 steps, vaulted 过山门)
# =============================================================================

def _add_ming_lantern(
    bm_frame: bmesh.types.BMesh,
    bm_paper: bmesh.types.BMesh,
    x: float,
    y: float,
    z_hook: float,
) -> None:
    """Traditional hexagonal Ming guard lantern hung from gatehouse eave."""
    add_cylinder_solid(bm_frame, (x, y, z_hook), (x, y, z_hook - 0.16), 0.018, 0.018, sides=8)
    add_cylinder_solid(bm_frame, (x, y, z_hook - 0.16), (x, y, z_hook - 0.24), 0.21, 0.25, sides=6, chamfer_ends=True)
    add_cylinder_solid(bm_paper, (x, y, z_hook - 0.24), (x, y, z_hook - 0.62), 0.19, 0.17, sides=6, chamfer_ends=True)
    add_cylinder_solid(bm_frame, (x, y, z_hook - 0.62), (x, y, z_hook - 0.70), 0.20, 0.14, sides=6, chamfer_ends=True)
    # 6 wooden vertical ribs around lantern paper drum
    for i in range(6):
        ang = 2.0 * math.pi * i / 6.0
        rx = x + math.cos(ang) * 0.195
        ry = y + math.sin(ang) * 0.195
        add_cylinder_solid(bm_frame, (rx, ry, z_hook - 0.24), (rx * 0.1 + x * 0.9 + math.cos(ang) * 0.175 * 0.9, ry * 0.1 + y * 0.9 + math.sin(ang) * 0.175 * 0.9, z_hook - 0.62), 0.014, 0.014, sides=6)


def _add_curved_yingshan_roof(
    bm_tile: bmesh.types.BMesh,
    bm_brick: bmesh.types.BMesh,
    bm_timber: bmesh.types.BMesh,
    x_half: float,
    y_center: float,
    y_half: float,
    z_eave: float,
    z_ridge: float,
    *,
    bm_snow: bmesh.types.BMesh | None = None,
    bm_icicle: bmesh.types.BMesh | None = None,
    min_icicle_z: float | None = None,
) -> None:
    """Curved concave Ming 举折 硬山 cylindrical grey-tile roof with 筒瓦 ribs, exposed 飞椽, 3D snow lips & icicles."""
    n_slope = 8
    n_cols = 24
    # Thick curved roof slab extruded along X from -x_half to +x_half
    pts_top: list[tuple[float, float]] = []
    pts_bot: list[tuple[float, float]] = []
    for i in range(n_slope + 1):
        t = i / n_slope  # 0 = South eave (-y_half), 1 = ridge (0)
        py = y_center - y_half * (1.0 - t)
        pz = z_eave + (z_ridge - z_eave) * (t ** 1.38)
        pts_top.append((py, pz + 0.14))
        pts_bot.append((py, pz - 0.06))
    for i in range(1, n_slope + 1):
        t = i / n_slope  # 0 = ridge (0), 1 = North eave (+y_half)
        u = 1.0 - t
        py = y_center + y_half * t
        pz = z_eave + (z_ridge - z_eave) * (u ** 1.38)
        pts_top.append((py, pz + 0.14))
        pts_bot.append((py, pz - 0.06))

    roof_sec = pts_top + list(reversed(pts_bot))
    add_extruded_yz_along_x(bm_tile, roof_sec, -x_half, x_half, rings=3)

    # Individual 3D cylindrical 筒瓦 ribs & circular 瓦当 eave drip tiles running down both slopes!
    dx_rib = (2.0 * x_half - 0.44) / (n_cols - 1)
    for c in range(n_cols):
        rx = -x_half + 0.22 + c * dx_rib
        for side_s in (-1.0, 1.0):
            rib_pts = []
            for s in range(5):
                t = s / 4.0
                py = y_center + side_s * y_half * (1.0 - t)
                pz = z_eave + (z_ridge - z_eave) * (t ** 1.38) + 0.165
                rib_pts.append((rx, py, pz))
            add_spline_tube(bm_tile, rib_pts, [0.058] * 5, sides=6, samples_per_seg=1)
            # Circular 瓦当 drip medallion capping eave end
            ey = y_center + side_s * (y_half + 0.03)
            add_beveled_box(bm_tile, (0.12, 0.07, 0.13), (rx, ey, z_eave + 0.13), bevel=0.025)

    # Main ridge beam (正脊) + upturned dragon-scroll 正吻 finials
    add_beveled_box(bm_tile, (2.0 * x_half + 0.10, 0.34, 0.30), (0.0, y_center, z_ridge + 0.26), bevel=0.04)
    add_beveled_box(bm_tile, (2.0 * x_half + 0.16, 0.42, 0.11), (0.0, y_center, z_ridge + 0.44), bevel=0.022)
    for sx in (-1.0, 1.0):
        wx = sx * (x_half - 0.16)
        add_beveled_box(bm_tile, (0.36, 0.36, 0.62), (wx, y_center, z_ridge + 0.62), bevel=0.05)
        add_beveled_box(bm_tile, (0.28, 0.28, 0.34), (wx - sx * 0.14, y_center, z_ridge + 0.88), bevel=0.04)
        # Hard-gable brick end coping walls (硬山山墙 + 墀头)
        for side_s in (-1.0, 1.0):
            edge_pts = [
                (sx * (x_half + 0.02), y_center + side_s * y_half * (1.0 - t), z_eave + (z_ridge - z_eave) * (t ** 1.38) + 0.16)
                for t in (0.0, 0.33, 0.66, 1.0)
            ]
            add_spline_tube(bm_brick, edge_pts, [0.16, 0.15, 0.15, 0.17], sides=6, samples_per_seg=1)
            # Corner eave beast ornament (垂兽)
            add_beveled_box(bm_tile, (0.24, 0.26, 0.34), (sx * (x_half + 0.02), y_center + side_s * (y_half - 0.18), z_eave + 0.38), bevel=0.04)

    # Exposed round timber eave rafters (`椽子`) + cantilevered flying rafters (`飞椽`) & eaves purlin (`檐枋`)
    for side_s in (-1.0, 1.0):
        add_beveled_box(bm_timber, (2.0 * x_half - 0.30, 0.22, 0.26), (0.0, y_center + side_s * (y_half - 0.42), z_eave - 0.14), bevel=0.025)
        for c in range(22):
            rx = -x_half + 0.28 + c * ((2.0 * x_half - 0.56) / 21.0)
            add_cylinder_solid(
                bm_timber,
                (rx, y_center + side_s * (y_half - 0.62), z_eave + 0.05),
                (rx, y_center + side_s * (y_half + 0.06), z_eave - 0.10),
                0.042, 0.036, sides=7, chamfer_ends=True,
            )
            # Slightly offset flying-rafter (`飞椽`) lower tail extending past purlin
            if c % 2 == 0:
                add_cylinder_solid(
                    bm_timber,
                    (rx + 0.09, y_center + side_s * (y_half - 0.36), z_eave - 0.06),
                    (rx + 0.09, y_center + side_s * (y_half + 0.14), z_eave - 0.15),
                    0.032, 0.028, sides=6, chamfer_ends=True,
                )

    # 3D rounded overhanging snow cushion blankets + ridge snow pillow + eave icicles
    if bm_snow is not None:
        nu_s = 16
        nv_s = 5
        for side_s in (-1.0, 1.0):
            grid: list[list[Vector]] = []
            for i in range(nu_s + 1):
                px = -(x_half - 0.06) + 2.0 * (x_half - 0.06) * (i / nu_s)
                col: list[Vector] = []
                for j in range(nv_s + 1):
                    v = j / nv_s
                    py = y_center + side_s * (y_half * (1.0 - v) + 0.02 * (1.0 - v))
                    pz = z_eave + (z_ridge - z_eave) * (v ** 1.38) + 0.17
                    col.append(Vector((px, py, pz)))
                grid.append(col)
            add_overhanging_snow_blanket_grid(
                bm_snow, grid,
                thickness_min=0.085, thickness_max=0.155,
                lip_overhang=0.095, lip_droop=0.062,
                seed=side_s * 1.3 + 0.5,
            )
            if bm_icicle is not None:
                anchors = [
                    Vector((
                        -(x_half - 0.36) + 2.0 * (x_half - 0.36) * (k / 13.0),
                        y_center + side_s * (y_half + 0.075),
                        z_eave + 0.11,
                    ))
                    for k in range(14)
                ]
                add_icicle_cluster(bm_icicle, anchors, min_len=0.18, max_len=0.38, max_rad=0.017, seed=side_s + 2.2, min_z_floor=min_icicle_z)
        # Main ridge rounded snow cushion cap
        add_coping_snow_cap(bm_snow, -(x_half - 0.24), x_half - 0.24, y_center - 0.21, y_center + 0.21, z_ridge + 0.49, height=0.13, overhang_y=0.055, segs_x=14, seed=4.1)


def build_yh_bastion_stair_gate(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    Central Bastion Retaining Wall, 18-Step Steep Bluestone Stairway & Over-Gate Vaulted 过山门.
    - 24.0m E-W (X in [-12.0, +12.0]) x ~9.5m N-S (Y_bl in [-4.75, +4.75])
    - Local Z_bl = 0.000m (world +2.2m) -> Upper Terrace Z_bl = +3.200m (world +5.4m)
    - 18 walkable bluestone steps: rise = 0.1778m, tread = 0.360m, clear width = 3.40m
    - Vaulted brick 过山门 archway: clear width = 3.40m (swing-open doors >= 3.05m), headroom >= 3.60m
    """
    root = make_empty("yh_bastion_stair_gate_root", None, (0.0, 0.0, 0.0), {"moduleId": "yh-bastion-stair-gate"})

    bm_brick = bmesh.new()
    bm_stone = bmesh.new()
    bm_step = bmesh.new()
    bm_tile = bmesh.new()
    bm_timber = bmesh.new()
    bm_beam = bmesh.new()
    bm_iron = bmesh.new()
    bm_bronze = bmesh.new()
    bm_paper = bmesh.new()
    bm_snow = bmesh.new()
    bm_snow_drift = bmesh.new()
    bm_icicle = bmesh.new()

    # 1. Grounded South Threshold Apron (Y: -4.75 -> -4.28, Z: 0.00 -> 0.05m)
    add_beveled_box(bm_stone, (5.20, 0.62, 0.06), (0.0, -4.44, 0.03), bevel=0.015)

    # 2. Solid Brick Stair Core + 18 Walkable Chipped/Beveled Hand-Chiselled Granite Steps (5 blocks/step!)
    n_steps = 18
    tread = 0.360
    rise = 3.200 / n_steps  # 0.1777778m
    y_start = -4.28
    n_blocks = 5
    step_span_x = 3.40
    joint_gap = 0.009
    blk_w = (step_span_x - (n_blocks - 1) * joint_gap) / n_blocks

    for i in range(n_steps):
        sy0 = y_start + i * tread
        z_top = (i + 1) * rise
        # Backing brick riser core down to Z = 0.000m (100% solid underside!)
        core_h = max(0.06, z_top - 0.04)
        add_beveled_box(bm_brick, (3.60, tread + 0.04, core_h), (0.0, sy0 + tread * 0.5, core_h * 0.5), bevel=0.012)
        # 5 individually beveled granite tread blocks w/ concave foot-wear dip & subtle height/yaw jitter
        slab_h = 0.088
        for b in range(n_blocks):
            bx = -step_span_x * 0.5 + blk_w * 0.5 + b * (blk_w + joint_gap)
            h_hash = math.sin((i + 1) * 17.3 + (b + 1) * 31.7)
            y_hash = math.cos((i + 2) * 11.9 + (b + 3) * 19.3)
            # Subtle concave walking-lane wear in center blocks (-7mm at center, 0mm at edges)
            norm_x = abs(bx) / (step_span_x * 0.5)
            concav = -0.007 * max(0.0, 1.0 - norm_x * norm_x)
            dz = h_hash * 0.0045 + concav
            dy = y_hash * 0.004
            yaw = h_hash * math.radians(0.32)
            bw_var = blk_w - abs(y_hash) * 0.006
            add_beveled_box(
                bm_step,
                (bw_var, tread + 0.046, slab_h),
                (bx, sy0 + tread * 0.5 - 0.012 + dy, z_top - slab_h * 0.5 + dz),
                bevel=0.016,
                rot_euler=(0.0, 0.0, yaw),
            )

    # 3. Flanking Ming Battered Brick Retaining Walls (`X in [-12.0, -1.70]` & `[+1.70, +12.0]`, Y: -1.65 -> +4.55)
    for sx in (-1.0, 1.0):
        wing_x_in = 1.70
        wing_x_out = 12.00
        wing_w = wing_x_out - wing_x_in
        wing_cx = sx * (wing_x_in + wing_w * 0.5)

        # Grounded bluestone plinth base
        add_beveled_box(bm_stone, (wing_w + 0.08, 6.26, 0.56), (wing_cx, 1.44, 0.28), bevel=0.025)
        # Main battered brick retaining wall core (Z: 0.50 -> 3.06m)
        w_sec = [
            (-1.60, 0.50),
            (4.50, 0.50),
            (4.50, 3.06),
            (-1.25, 3.06),
        ]
        if sx < 0:
            add_extruded_yz_along_x(bm_brick, w_sec, -12.0, -1.70, rings=4)
        else:
            add_extruded_yz_along_x(bm_brick, w_sec, 1.70, 12.0, rings=4)

        # Upper overhanging bluestone terrace deck slab (exact Z_bl = +3.200m!)
        add_beveled_box(bm_stone, (wing_w + 0.14, 5.95, 0.18), (wing_cx, 1.52, 3.11), bevel=0.022)
        # Embedded horizontal weathered timber tie-beams (`墙内嵌腐木栣`, protruding/recessed 2-3cm like ref-02!)
        for bz, b_protrude, b_rot in ((1.68, 0.026, -0.095), (2.46, -0.018, -0.095)):
            # Approximate battered South wall Y at height bz
            t_bat = (bz - 0.50) / (3.06 - 0.50)
            wy_s = -1.60 + (-1.25 - (-1.60)) * t_bat
            add_beveled_box(
                bm_beam, (wing_w - 0.65, 0.11, 0.16),
                (wing_cx, wy_s - b_protrude, bz),
                bevel=0.016, rot_euler=(b_rot, 0.0, 0.0),
            )
            # North retaining wall horizontal timber tie-beam
            add_beveled_box(
                bm_beam, (wing_w - 0.65, 0.11, 0.16),
                (wing_cx, 4.50 + b_protrude * 0.85, bz),
                bevel=0.016,
            )
        # Alternating long-short chamfered stone corner quoins embedded flush into outer battered corners
        south_batter = (-1.25 - (-1.60)) / (3.06 - 0.50)
        add_corner_quoin_stack(bm_stone, sx * 11.98, -1.59, 0.56, 3.00, -sx, 1.0, course_h=0.40, long_len=0.56, short_len=0.32, depth=0.18, protrude=0.010, batter_y_per_z=south_batter)
        add_corner_quoin_stack(bm_stone, sx * 11.98, 4.48, 0.56, 3.00, -sx, -1.0, course_h=0.40, long_len=0.56, short_len=0.32, depth=0.18, protrude=0.010)
        # Outer buttress pilasters on both South (-Y) and North (+Y) retaining wall faces
        for bx in (4.6, 8.3, 11.55):
            add_beveled_box(bm_brick, (0.76, 0.42, 2.55), (sx * bx, -1.52, 1.72), bevel=0.028, rot_euler=(-0.10, 0.0, 0.0))
            add_beveled_box(bm_brick, (0.76, 0.34, 2.55), (sx * bx, 4.50, 1.72), bevel=0.028)
            add_beveled_box(bm_stone, (0.90, 0.48, 0.20), (sx * bx, -1.36, 3.02), bevel=0.022)

        # Top South Inner Parapet (女儿墙, Z: 3.20 -> 4.15m) from X=+-3.92 out to X=+-12.0
        par_len = 8.08
        par_cx = sx * (3.92 + par_len * 0.5)
        add_beveled_box(bm_brick, (par_len, 0.46, 0.86), (par_cx, -1.04, 3.63), bevel=0.025)
        add_beveled_box(bm_stone, (par_len + 0.08, 0.56, 0.12), (par_cx, -1.04, 4.10), bevel=0.020)
        # 3D rounded overhanging snow cap atop South parapet coping
        px_a, px_b = (sx * 3.92, sx * 12.00) if sx > 0 else (-12.00, -3.92)
        add_coping_snow_cap(bm_snow, px_a, px_b, -1.32, -0.76, 4.16, height=0.12, overhang_y=0.052, segs_x=14, seed=sx * 1.4)
        # End-cap brick parapet piers flanking East/West wing ends + snow caps
        add_beveled_box(bm_brick, (0.48, 5.72, 0.86), (sx * 11.76, 1.58, 3.63), bevel=0.025)
        add_beveled_box(bm_stone, (0.58, 5.84, 0.12), (sx * 11.76, 1.58, 4.10), bevel=0.020)
        add_coping_snow_cap(bm_snow, sx * 11.76 - 0.28, sx * 11.76 + 0.28, -1.26, 4.44, 4.16, height=0.11, overhang_y=0.04, segs_x=4, seed=sx * 2.1)
        # North-facing terrace coping curb with carved stone posts
        add_beveled_box(bm_stone, (par_len, 0.36, 0.14), (par_cx, 4.30, 3.27), bevel=0.018)
        for px in (5.2, 8.2, 11.2):
            _add_wangzhu_post(bm_stone, sx * px, 4.30, 3.20, height=1.08, post_w=0.20)
        # Sculpted wind-drift snow banks nestled at upper terrace parapet corners (strictly off stair!)
        add_wind_drift_mound(bm_snow_drift, sx * 5.2, -0.52, 3.20, 0.88, 0.42, 0.22, yaw=sx * 0.18, seed=sx * 3.1)
        add_wind_drift_mound(bm_snow_drift, sx * 9.8, -0.50, 3.20, 1.05, 0.44, 0.25, yaw=-sx * 0.15, seed=sx * 4.7)

        # Stepped Ming Brick Stair Cheek Walls + Embedded Weathered Timber Tie-Beams + Carved Bluestone Balustrades
        cheek_x = sx * 2.00
        for step_blk in range(6):
            by0 = y_start + step_blk * (3 * tread)
            bz_top = min(3.22, (step_blk + 1) * (3 * rise) + 0.38)
            add_beveled_box(bm_brick, (0.60, 3 * tread + 0.08, bz_top), (cheek_x, by0 + 1.5 * tread, bz_top * 0.5), bevel=0.024)
            add_beveled_box(bm_stone, (0.68, 3 * tread + 0.14, 0.11), (cheek_x, by0 + 1.5 * tread, bz_top + 0.055), bevel=0.018)
            # Signature ref-02 embedded timber tie-beam strips on stair cheek inner/outer walls!
            if step_blk in (1, 2, 3, 4):
                add_beveled_box(bm_beam, (0.09, 3 * tread * 0.90, 0.13), (cheek_x - sx * 0.285, by0 + 1.5 * tread, bz_top - 0.32), bevel=0.014)
                add_beveled_box(bm_beam, (0.09, 3 * tread * 0.85, 0.13), (cheek_x + sx * 0.295, by0 + 1.5 * tread, bz_top - 0.52), bevel=0.014)
            # Overhanging 3D snow cap on stepped stair cheek coping
            add_coping_snow_cap(bm_snow, cheek_x - 0.33, cheek_x + 0.33, by0 + 0.04, by0 + 3 * tread - 0.04, bz_top + 0.11, height=0.085, overhang_y=0.032, segs_x=4, seed=step_blk * 0.9 + sx)
            _add_wangzhu_post(bm_stone, cheek_x, by0 + 0.16, bz_top + 0.09, height=0.88, post_w=0.20)
        # Grounded wind-drift snow mounds flanking the exterior foot of stair cheek walls (`minZ=0.000m`)
        add_wind_drift_mound(bm_snow_drift, sx * 2.95, -2.55, 0.0, 0.82, 1.38, 0.34, yaw=sx * 0.22, seed=sx + 5.3)
        add_wind_drift_mound(bm_snow_drift, sx * 2.68, -4.12, 0.0, 0.54, 0.62, 0.22, yaw=-sx * 0.3, seed=sx + 6.7)

        # Sloped bluestone handrail (寻杖) & carved lower rail linking the stair 望柱 posts
        p_lo = (cheek_x, y_start + 0.16, 1.56)
        p_hi = (cheek_x, y_start + 17 * tread, 4.18)
        rail_sec = make_filleted_rect_section(0.14, 0.10, 0.022)
        add_extruded_section_along_axis(bm_stone, rail_sec, p_lo, p_hi)
        add_extruded_section_along_axis(bm_stone, make_filleted_rect_section(0.09, 0.24, 0.016), (cheek_x, p_lo[1], p_lo[2] - 0.32), (cheek_x, p_hi[1], p_hi[2] - 0.32))
        # Paired carved Ming 抱鼓石 drum-stone guards flanking stair entrance
        _add_baogushi_drum(bm_stone, sx * 2.02, y_start - 0.22, 0.0, scale=1.08)

    # 4. Vaulted Brick Over-Gate `过山门` Gatehouse (`X in [-3.95, +3.95]`, `Y in [+2.08, +4.40]`, floor Z=3.200m)
    gate_y0, gate_y1 = 2.08, 4.40
    gate_yc = 0.5 * (gate_y0 + gate_y1)
    gate_d = gate_y1 - gate_y0

    # Walkable gatehouse threshold stone floor (exact Z_bl = +3.200m!)
    add_beveled_box(bm_stone, (3.80, gate_d + 0.45, 0.16), (0.0, gate_yc + 0.12, 3.12), bevel=0.018)
    # Brick masonry piers flanking the 3.40m clear vaulted passageway (`X = +-1.70..+-3.95`)
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_brick, (2.25, gate_d, 4.45), (sx * 2.825, gate_yc, 3.20 + 2.225), bevel=0.032)
        add_beveled_box(bm_stone, (2.36, gate_d + 0.14, 0.26), (sx * 2.825, gate_yc, 3.33), bevel=0.024)
        add_beveled_box(bm_stone, (2.38, gate_d + 0.16, 0.22), (sx * 2.825, gate_yc, 5.75), bevel=0.022)
        # Embedded horizontal weathered timber tie-beams on gatehouse flanking brick piers
        for side_s in (-1.0, 1.0):
            py_pier = gate_yc + side_s * (gate_d * 0.5 + 0.015)
            add_beveled_box(bm_beam, (1.82, 0.10, 0.14), (sx * 2.825, py_pier, 4.65), bevel=0.014)
        # Alternating long-short chamfered corner quoins embedded flush (+3cm) into gatehouse brick piers
        for side_s in (-1.0, 1.0):
            qy = (gate_y0 + 0.02) if side_s < 0 else (gate_y1 - 0.02)
            add_corner_quoin_stack(bm_stone, sx * 1.72, qy, 3.46, 5.65, sx, -side_s, course_h=0.34, long_len=0.46, short_len=0.28, depth=0.18, protrude=0.010)
            add_corner_quoin_stack(bm_stone, sx * 3.93, qy, 3.46, 7.38, -sx, -side_s, course_h=0.38, long_len=0.52, short_len=0.30, depth=0.18, protrude=0.010)
        # Decorative crimson gatehouse corner pilasters
        for sy in (gate_y0 + 0.16, gate_y1 - 0.16):
            add_cylinder_solid(bm_timber, (sx * 3.84, sy, 3.22), (sx * 3.84, sy, 7.62), 0.15, 0.14, sides=10)

    # True 3D Semicircular Vaulted Brick Arch (`span = 3.40m`, spring Z=5.82m, soffit crown Z=7.22m -> headroom = 4.02m!)
    n_arch = 17
    arch_rx, arch_rz = 1.70, 1.40
    z_spring = 5.82
    for k in range(n_arch):
        a0 = math.pi * k / n_arch
        a1 = math.pi * (k + 1) / n_arch
        am = 0.5 * (a0 + a1)
        # Solid radial vaulted voussoir stone wedge running entire depth of gatehouse!
        vx_in = math.cos(am) * arch_rx
        vz_in = z_spring + math.sin(am) * arch_rz
        vx_out = math.cos(am) * (arch_rx + 0.42)
        vz_out = z_spring + math.sin(am) * (arch_rz + 0.42)
        add_beveled_box(
            bm_stone if k == n_arch // 2 else bm_brick,
            (0.46, gate_d + 0.08 if k == n_arch // 2 else gate_d + 0.02, 0.44),
            (0.5 * (vx_in + vx_out), gate_yc, 0.5 * (vz_in + vz_out)),
            bevel=0.018,
            rot_euler=(0.0, am - math.pi * 0.5, 0.0),
        )
    # Spandrel masonry filling cleanly above the arch up to eave beam Z = 7.68m
    for k in range(9):
        lx = -1.60 + k * 0.40
        arch_z_here = z_spring + arch_rz * math.sqrt(max(0.0, 1.0 - (lx / arch_rx) ** 2))
        fill_h = max(0.18, 7.68 - arch_z_here)
        add_beveled_box(bm_brick, (0.44, gate_d - 0.02, fill_h), (lx, gate_yc, arch_z_here + fill_h * 0.5), bevel=0.016)

    # Recessed crimson timber eave lintel (额枋) + carved stone doorway lintel & corner brackets (`石雕门楣雀替`)
    for side_s in (-1.0, 1.0):
        py = gate_yc + side_s * (gate_d * 0.5 + 0.08)
        add_beveled_box(bm_timber, (7.90, 0.24, 0.34), (0.0, py, 7.56), bevel=0.025)
        add_beveled_box(bm_stone, (4.30, 0.24, 0.22), (0.0, py + side_s * 0.02, 7.36), bevel=0.022)
        # Stepped carved stone corner brackets (`雀替`) tucked cleanly at outer portal springings (clears 3.40m arch!)
        for sx in (-1.0, 1.0):
            add_beveled_box(bm_stone, (0.44, 0.22, 0.28), (sx * 1.98, py + side_s * 0.02, 5.98), bevel=0.022)
            add_beveled_box(bm_stone, (0.28, 0.20, 0.18), (sx * 1.84, py + side_s * 0.04, 6.20), bevel=0.018)
        add_beveled_box(bm_timber, (1.85, 0.14, 0.64), (0.0, py + side_s * 0.06, 7.10), bevel=0.024)
        add_beveled_box(bm_bronze, (1.56, 0.06, 0.44), (0.0, py + side_s * 0.12, 7.10), bevel=0.012)

    # Swing-Open Heavy Studded Crimson Timber Doors (leaving clear doorway >= 3.05m!)
    for sx in (-1.0, 1.0):
        hinge = Vector((sx * 1.62, gate_y1 - 0.45, 3.22))
        open_angle = sx * math.radians(104.0)  # swung wide open northward!
        dir_vec = Vector((-sx * math.cos(abs(open_angle)), math.sin(abs(open_angle)), 0.0))
        norm_vec = Vector((dir_vec.y, -dir_vec.x, 0.0)) * (-sx)
        leaf_w, leaf_h, leaf_t = 1.48, 2.75, 0.11
        center_leaf = hinge + dir_vec * (leaf_w * 0.5) + Vector((0.0, 0.0, leaf_h * 0.5))
        rot_z = math.atan2(dir_vec.y, dir_vec.x)
        add_beveled_box(bm_timber, (leaf_w, leaf_t, leaf_h), tuple(center_leaf), bevel=0.016, rot_euler=(0.0, 0.0, rot_z))
        # Cast-iron corner strap hinges
        for hz in (3.75, 5.25):
            sp = hinge + dir_vec * 0.38 + norm_vec * 0.055
            add_beveled_box(bm_iron, (0.72, 0.028, 0.10), (sp.x, sp.y, hz), bevel=0.006, rot_euler=(0.0, 0.0, rot_z))
        # 5x5 grid of 3D domed cast-iron door studs (门钉) + bronze lion-ring knocker (铺首衔环)
        for ri in range(5):
            for ci in range(5):
                stud_p = (
                    hinge
                    + dir_vec * (0.28 + ci * 0.24)
                    + norm_vec * 0.068
                    + Vector((0.0, 0.0, 3.68 + ri * 0.44))
                )
                add_beveled_box(bm_iron, (0.068, 0.044, 0.068), tuple(stud_p), bevel=0.014, rot_euler=(0.0, 0.0, rot_z))
        knocker_p = hinge + dir_vec * 1.12 + norm_vec * 0.075 + Vector((0.0, 0.0, 4.48))
        add_beveled_box(bm_bronze, (0.16, 0.05, 0.20), tuple(knocker_p), bevel=0.018, rot_euler=(0.0, 0.0, rot_z))

    # 5. Curved Cylindrical Grey-Tile 硬山 Gate Roof (`Z_eave = 7.72m` -> `Z_ridge = 9.75m`) w/ 3D snow lips & icicles
    _add_curved_yingshan_roof(
        bm_tile, bm_brick, bm_timber, x_half=4.68, y_center=gate_yc, y_half=1.50,
        z_eave=7.72, z_ridge=9.75, bm_snow=bm_snow, bm_icicle=bm_icicle, min_icicle_z=7.18,
    )

    # Traditional hanging hexagonal Ming lanterns under South & North eave corners
    for lx in (-2.55, 2.55):
        _add_ming_lantern(bm_timber, bm_paper, lx, gate_y0 - 0.12, 7.62)
        _add_ming_lantern(bm_timber, bm_paper, lx, gate_y1 + 0.12, 7.62)

    all_bms = (bm_brick, bm_stone, bm_step, bm_tile, bm_timber, bm_beam, bm_iron, bm_bronze, bm_paper, bm_snow, bm_snow_drift, bm_icicle)
    _shift_bmeshes_ground_zero(all_bms, 0.0)

    finalize_bmesh_object(bm_brick, "fortress_brick_bastion_walls", mats["fortress_brick"], root, u_scale=0.28, v_tile_span_m=2.6, smooth_shade=False)
    finalize_bmesh_object(bm_stone, "bluestone_slab_bastion_trim", mats["bluestone_slab"], root, u_scale=0.35, v_tile_span_m=1.4, smooth_shade=False)
    finalize_bmesh_object(bm_step, "bluestone_step_18_stairs", mats["bluestone_step"], root, u_scale=0.40, v_tile_span_m=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_tile, "roof_grey_tile_gatehouse", mats["roof_grey_tile"], root, u_scale=0.5, smooth_shade=False)
    finalize_bmesh_object(bm_timber, "timber_crimson_gate_doors", mats["timber_crimson"], root, u_scale=0.5, smooth_shade=False)
    finalize_bmesh_object(bm_beam, "timber_weathered_tie_beams", mats["timber_weathered_beam"], root, u_scale=0.6, smooth_shade=False)
    finalize_bmesh_object(bm_iron, "cast_iron_door_hardware", mats["cast_iron"], root, u_scale=0.8, smooth_shade=False)
    finalize_bmesh_object(bm_bronze, "bronze_patina_door_knockers", mats["bronze_patina"], root, u_scale=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_paper, "lantern_paper_gatehouse", mats["lantern_paper"], root, weighted_normals=False, u_scale=1.0)
    finalize_bmesh_object(bm_snow, "snow_shell_bastion_caps", mats["snow_shell"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    finalize_bmesh_object(bm_snow_drift, "snow_drift_stair_cheeks", mats["snow_drift"], root, contact_mode="organic-grow", extras={"isSnowShell": True})
    finalize_bmesh_object(bm_icicle, "snow_icicle_gate_eaves", mats["snow_icicle"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    return root


# =============================================================================
# 5. Asset 3: yh-stone-moat-bridge.glb (5.2m x 18.0m x 4.6m single-arch bridge)
# =============================================================================

def build_yh_stone_moat_bridge(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """
    North Frozen-Moat Single-Arch Bluestone Bridge.
    - X width = 5.20m (`X in [-2.60, +2.60]`), Y span = 18.00m (`Y_bl in [-9.00, +9.00]`), Height = 4.60m.
    - 23 individually beveled radial voussoir arch ring stones (`拱石`) on both East & West faces.
    - Stepped ashlar spandrel masonry, cambered flagstone deck, lotus/lion-head 望柱 balustrades.
    """
    root = make_empty("yh_stone_moat_bridge_root", None, (0.0, 0.0, 0.0), {"moduleId": "yh-stone-moat-bridge"})

    bm_stone = bmesh.new()
    bm_step = bmesh.new()
    bm_brick = bmesh.new()
    bm_snow = bmesh.new()
    bm_icicle = bmesh.new()

    half_w = 2.60  # 5.20m total width
    arch_ry = 5.20  # 10.40m clear arch span
    arch_rz = 2.25  # spring Z=0.85 -> soffit crown Z=3.10m
    z_spring = 0.85

    def deck_z(y: float) -> float:
        t = min(1.0, abs(y) / 9.0)
        return 3.50 - 1.55 * (t ** 1.65)

    def arch_z(y: float) -> float:
        if abs(y) >= arch_ry:
            return 0.0
        return z_spring + arch_rz * math.sqrt(max(0.0, 1.0 - (y / arch_ry) ** 2))

    # 1. Stepped Bluestone Abutments & Flared Cutwater Plinths (Y in [-9.0, -5.2] & [+5.2, +9.0])
    for sy in (-1.0, 1.0):
        add_beveled_box(bm_stone, (5.20, 3.80, 0.90), (0.0, sy * 7.10, 0.45), bevel=0.03)
        add_beveled_box(bm_stone, (5.48, 0.92, 0.85), (0.0, sy * 5.28, 0.425), bevel=0.04)
        # Spandrel masonry courses rising to cambered roadway
        for s_idx in range(4):
            y0 = 5.20 + s_idx * 0.95
            ym = sy * (y0 + 0.475)
            zt = deck_z(y0 + 0.475)
            add_beveled_box(bm_stone, (5.16, 0.98, zt - 0.12), (0.0, ym, (zt - 0.12) * 0.5), bevel=0.025)
            # Decorative brick spandrel panel inset on East/West elevations
            add_beveled_box(bm_brick, (0.14, 0.68, max(0.32, zt - 1.25)), (-2.56, ym, 0.98 + max(0.32, zt - 1.25) * 0.5), bevel=0.016)
            add_beveled_box(bm_brick, (0.14, 0.68, max(0.32, zt - 1.25)), (2.56, ym, 0.98 + max(0.32, zt - 1.25) * 0.5), bevel=0.016)

    # 2. True Single-Arch Barrel Vault (`23` radial voussoirs on BOTH sides + solid inner arch ribs!)
    n_vous = 23
    for k in range(n_vous):
        a0 = math.pi * k / n_vous
        a1 = math.pi * (k + 1) / n_vous
        am = 0.5 * (a0 + a1)
        vy_in = math.cos(am) * arch_ry
        vz_in = z_spring + math.sin(am) * arch_rz
        # Continuous radial barrel-vault stone ring across full 5.10m bridge width!
        seg_w = (math.pi * arch_ry / n_vous) * 1.12
        is_key = (k == n_vous // 2)
        thick_r = 0.48 if is_key else 0.36
        vy_c = vy_in + math.cos(am) * (thick_r * 0.5)
        vz_c = vz_in + math.sin(am) * (thick_r * 0.5)
        rot_x = am - math.pi * 0.5
        add_beveled_box(
            bm_stone,
            (5.16 if not is_key else 5.36, seg_w, thick_r),
            (0.0, vy_c, vz_c),
            bevel=0.022,
            rot_euler=(rot_x, 0.0, 0.0),
        )
        # Projecting carved outer voussoir face stones on BOTH East & West elevations
        for sx in (-1.0, 1.0):
            add_beveled_box(
                bm_stone,
                (0.24 if not is_key else 0.34, seg_w * 0.96, thick_r + (0.14 if is_key else 0.06)),
                (sx * 2.54, vy_c, vz_c),
                bevel=0.020,
                rot_euler=(rot_x, 0.0, 0.0),
            )

    # 3. Stepped Ashlar Spandrel Masonry filling above arch vault up to cambered deck
    n_spand = 20
    dy_s = (2.0 * arch_ry) / n_spand
    for i in range(n_spand):
        yc = -arch_ry + (i + 0.5) * dy_s
        za = arch_z(yc) + 0.14
        zd = deck_z(yc) - 0.14
        if zd > za + 0.08:
            add_beveled_box(bm_stone, (5.10, dy_s + 0.04, zd - za), (0.0, yc, 0.5 * (za + zd)), bevel=0.02)

    # 4. Cambered Bluestone Roadway Deck + Stepped Approach Treads + Curved Stone Belt Cornice
    n_deck = 24
    dy_d = 18.0 / n_deck
    for i in range(n_deck):
        yc = -9.0 + (i + 0.5) * dy_d
        zd = deck_z(yc)
        slope = math.atan2(deck_z(yc + 0.05) - deck_z(yc - 0.05), 0.10)
        add_beveled_box(bm_step, (5.12, dy_d + 0.06, 0.18), (0.0, yc, zd - 0.09), bevel=0.018, rot_euler=(slope, 0.0, 0.0))
        # Overhanging curved stone belt cornice (压面石) projecting on East & West
        for sx in (-1.0, 1.0):
            add_beveled_box(bm_stone, (0.28, dy_d + 0.06, 0.22), (sx * 2.58, yc, zd - 0.18), bevel=0.020, rot_euler=(slope, 0.0, 0.0))

    # 4 carved drainage stone spouts projecting East & West from bridge cornice + icicles
    for sy in (-3.2, 3.2):
        zd = deck_z(sy)
        for sx in (-1.0, 1.0):
            add_beveled_box(bm_stone, (0.58, 0.28, 0.14), (sx * 2.74, sy, zd - 0.16), bevel=0.016)
            add_icicle_cluster(
                bm_icicle,
                [Vector((sx * 2.94, sy - 0.06, zd - 0.21)), Vector((sx * 2.96, sy + 0.05, zd - 0.21))],
                min_len=0.18, max_len=0.34, max_rad=0.016, seed=sx + sy,
            )

    # 5. Twin Carved Bluestone Balustrades (11 pairs of 望柱 posts) + cambered 3D snow caps!
    post_ys = [-8.6, -6.88, -5.16, -3.44, -1.72, 0.0, 1.72, 3.44, 5.16, 6.88, 8.6]
    for sx in (-1.0, 1.0):
        bx = sx * 2.38
        rail_snow_pts: list[Vector] = []
        cornice_snow_pts: list[Vector] = []
        for p_idx, py in enumerate(post_ys):
            zd = deck_z(py)
            _add_wangzhu_post(bm_stone, bx, py, zd, height=1.10, post_w=0.21, lotus_finial=(p_idx % 2 == 1))
            rail_snow_pts.append(Vector((bx, py, zd + 0.87)))
            cornice_snow_pts.append(Vector((sx * 2.60, py, zd - 0.07)))
            if p_idx < len(post_ys) - 1:
                ny = post_ys[p_idx + 1]
                zd_n = deck_z(ny)
                ym = 0.5 * (py + ny)
                zm = 0.5 * (zd + zd_n)
                seg_l = abs(ny - py) - 0.18
                slope = math.atan2(zd_n - zd, ny - py)
                # Grounded curb beam (地袱石), beveled handrail (寻杖), carved cloud-relief panel (栏板)
                add_beveled_box(bm_stone, (0.20, seg_l + 0.04, 0.14), (bx, ym, zm + 0.07), bevel=0.015, rot_euler=(slope, 0.0, 0.0))
                add_beveled_box(bm_stone, (0.17, seg_l + 0.04, 0.10), (bx, ym, zm + 0.82), bevel=0.020, rot_euler=(slope, 0.0, 0.0))
                add_beveled_box(bm_stone, (0.11, seg_l, 0.54), (bx, ym, zm + 0.45), bevel=0.015, rot_euler=(slope, 0.0, 0.0))
                # Raised carved cloud medallion relief on both inside & outside of each baluster panel!
                add_beveled_box(bm_stone, (0.16, seg_l * 0.58, 0.28), (bx, ym, zm + 0.45), bevel=0.020, rot_euler=(slope, 0.0, 0.0))
        add_cambered_snow_ribbon(bm_snow, rail_snow_pts, half_width=0.092, height=0.088, overhang=0.036, seed=sx * 1.5)
        add_cambered_snow_ribbon(bm_snow, cornice_snow_pts, half_width=0.11, height=0.072, overhang=0.034, seed=sx * 3.1)
        # Terminal 抱鼓石 drum-stone guards at all 4 bridge corners
        for sy in (-1.0, 1.0):
            _add_baogushi_drum(bm_stone, bx, sy * 8.95, deck_z(8.95) - 0.02, scale=0.82)

    all_bms = (bm_stone, bm_step, bm_brick, bm_snow, bm_icicle)
    _shift_bmeshes_ground_zero(all_bms, 0.0)

    finalize_bmesh_object(bm_stone, "bluestone_slab_bridge_masonry", mats["bluestone_slab"], root, u_scale=0.35, v_tile_span_m=1.4, smooth_shade=False)
    finalize_bmesh_object(bm_step, "bluestone_step_bridge_deck", mats["bluestone_step"], root, u_scale=0.40, v_tile_span_m=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_brick, "fortress_brick_bridge_spandrels", mats["fortress_brick"], root, u_scale=0.30, v_tile_span_m=1.8, smooth_shade=False)
    finalize_bmesh_object(bm_snow, "snow_shell_bridge_caps", mats["snow_shell"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    finalize_bmesh_object(bm_icicle, "snow_icicle_bridge_spouts", mats["snow_icicle"], root, contact_mode="weathered-rest", extras={"isSnowShell": True})
    return root


# =============================================================================
# 6. Asset 4: yh-garrison-props.glb (7 Origin-Centered Reusable Ming Props)
# =============================================================================

def _build_iron_incense_censer(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    p_root = make_empty("prop_iron_incense_censer", parent, (x_off, 0.0, 0.0), {"prefabId": "ironIncenseCenser", "contactMode": "weathered-rest"})
    bm_stone, bm_iron, bm_bronze, bm_ember = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    # Hexagonal beveled bluestone plinth (~1.76m span, Z: 0 -> 0.24m)
    add_cylinder_solid(bm_stone, (0, 0, 0.0), (0, 0, 0.14), 0.90, 0.86, sides=6, chamfer_ends=True)
    add_cylinder_solid(bm_stone, (0, 0, 0.14), (0, 0, 0.26), 0.74, 0.70, sides=6, chamfer_ends=True)

    # 3 curved lion-paw tripod legs (cast_iron) supporting cauldron bowl
    for i in range(3):
        ang = 2.0 * math.pi * i / 3.0 + math.pi / 6.0
        ca, sa = math.cos(ang), math.sin(ang)
        leg_pts = [(ca * 0.56, sa * 0.56, 0.26), (ca * 0.62, sa * 0.62, 0.52), (ca * 0.52, sa * 0.52, 0.86), (ca * 0.44, sa * 0.44, 1.05)]
        add_spline_tube(bm_iron, leg_pts, [0.11, 0.095, 0.10, 0.12], sides=8, samples_per_seg=3)
        add_beveled_box(bm_iron, (0.24, 0.24, 0.08), (ca * 0.56, sa * 0.56, 0.29), bevel=0.02)

    # Bulbous ribbed iron cauldron bowl (Z: 0.76 -> 1.48m)
    n = 16
    unit = [(math.cos(2 * math.pi * i / n), math.sin(2 * math.pi * i / n)) for i in range(n)]
    bowl_prof = [(0.74, 0.34), (0.88, 0.62), (1.12, 0.72), (1.30, 0.66), (1.42, 0.76), (1.48, 0.78), (1.48, 0.64), (1.34, 0.56)]
    frames = [(Vector((0, 0, pz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (pr, pr)) for pz, pr in bowl_prof]
    add_lofted_prism(bm_iron, unit, frames)

    # Bronze inscription cartouche plaque on front (-Y) and back (+Y)
    for sy in (-1.0, 1.0):
        add_beveled_box(bm_bronze, (0.48, 0.08, 0.34), (0.0, sy * 0.71, 1.12), bevel=0.018)

    # Glowing recessed embers inside cauldron mouth
    add_cylinder_solid(bm_ember, (0, 0, 1.32), (0, 0, 1.42), 0.56, 0.44, sides=12, chamfer_ends=True)

    # Twin sculpted S-curved dragon-ear handles (双龙耳) on +-X sides
    for sx in (-1.0, 1.0):
        h_pts = [(sx * 0.66, 0.0, 1.05), (sx * 0.90, 0.0, 1.24), (sx * 0.92, 0.0, 1.54), (sx * 0.76, 0.0, 1.72), (sx * 0.68, 0.0, 1.48)]
        add_spline_tube(bm_iron, h_pts, [0.075, 0.068, 0.065, 0.085, 0.065], sides=8, samples_per_seg=4)

    # 4 corner pillars holding upturned Ming hexagonal pagoda canopy lid (Z: 1.46 -> 2.30m)
    for i in range(4):
        ang = math.pi * 0.25 + i * math.pi * 0.5
        ca, sa = math.cos(ang), math.sin(ang)
        add_cylinder_solid(bm_iron, (ca * 0.62, sa * 0.62, 1.45), (ca * 0.54, sa * 0.54, 1.88), 0.045, 0.038, sides=8)
    lid_prof = [(1.84, 0.86), (1.92, 0.78), (2.06, 0.44), (2.18, 0.16), (2.28, 0.07), (2.31, 0.025)]
    l_frames = [(Vector((0, 0, pz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (pr, pr)) for pz, pr in lid_prof]
    add_lofted_prism(bm_iron, [(math.cos(2 * math.pi * i / 6), math.sin(2 * math.pi * i / 6)) for i in range(6)], l_frames)
    add_cylinder_solid(bm_bronze, (0, 0, 2.16), (0, 0, 2.32), 0.09, 0.03, sides=10, chamfer_ends=True)

    _shift_bmeshes_ground_zero((bm_stone, bm_iron, bm_bronze, bm_ember), 0.0)
    bm_snow = bmesh.new()
    add_wind_drift_mound(bm_snow, 0.0, 0.0, 2.04, 0.42, 0.42, 0.14, seed=1.1, sides=10)
    finalize_bmesh_object(bm_stone, "bluestone_slab_censer_plinth", mats["bluestone_slab"], p_root, u_scale=0.5, v_tile_span_m=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_iron, "cast_iron_censer_body", mats["cast_iron"], p_root, u_scale=0.8)
    finalize_bmesh_object(bm_bronze, "bronze_patina_censer_trim", mats["bronze_patina"], p_root, u_scale=1.0)
    finalize_bmesh_object(bm_ember, "brazier_embers_censer", mats["brazier_embers"], p_root, weighted_normals=False, u_scale=1.0)
    finalize_bmesh_object(bm_snow, "snow_shell_censer_cap", mats["snow_shell"], p_root, contact_mode="weathered-rest", extras={"isSnowShell": True})


def _build_garrison_brazier(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    p_root = make_empty("prop_garrison_brazier", parent, (x_off, 0.0, 0.0), {"prefabId": "garrisonBrazier", "contactMode": "weathered-rest"})
    bm_iron, bm_ember = bmesh.new(), bmesh.new()

    # Splayed riveted tripod stand (Z: 0 -> 0.86m) + lower tie ring
    for i in range(3):
        ang = 2.0 * math.pi * i / 3.0
        ca, sa = math.cos(ang), math.sin(ang)
        add_spline_tube(bm_iron, [(ca * 0.44, sa * 0.44, 0.02), (ca * 0.34, sa * 0.34, 0.42), (ca * 0.28, sa * 0.28, 0.82)], [0.038, 0.034, 0.036], sides=8, samples_per_seg=3)
        add_beveled_box(bm_iron, (0.12, 0.12, 0.035), (ca * 0.44, sa * 0.44, 0.018), bevel=0.008)
    # Tie ring & fire-basket rim hoops
    for z_ring, rad, th in ((0.36, 0.36, 0.022), (0.82, 0.32, 0.028), (1.02, 0.42, 0.028), (1.21, 0.47, 0.032)):
        pts = [(math.cos(2 * math.pi * i / 12) * rad, math.sin(2 * math.pi * i / 12) * rad, z_ring) for i in range(13)]
        add_spline_tube(bm_iron, pts, [th] * 13, sides=6, samples_per_seg=1)
    # Bottom ash grate plate + 12 forged basket ribs + twin carrying handles
    add_cylinder_solid(bm_iron, (0, 0, 0.78), (0, 0, 0.84), 0.31, 0.31, sides=12, chamfer_ends=True)
    for i in range(12):
        ang = 2.0 * math.pi * i / 12.0
        ca, sa = math.cos(ang), math.sin(ang)
        add_spline_tube(bm_iron, [(ca * 0.30, sa * 0.30, 0.82), (ca * 0.41, sa * 0.41, 1.02), (ca * 0.47, sa * 0.47, 1.21)], [0.019, 0.019, 0.020], sides=6, samples_per_seg=2)
    for sx in (-1.0, 1.0):
        add_beveled_box(bm_iron, (0.10, 0.16, 0.045), (sx * 0.49, 0.0, 1.12), bevel=0.012)

    # Faceted mound of glowing 3D charcoal chunks
    add_cylinder_solid(bm_ember, (0, 0, 0.86), (0, 0, 1.08), 0.33, 0.24, sides=10, chamfer_ends=True)
    chunk_specs = [
        (0.0, 0.0, 1.16, 0.16), (-0.14, 0.10, 1.12, 0.13), (0.15, -0.09, 1.13, 0.14),
        (0.08, 0.16, 1.10, 0.11), (-0.16, -0.14, 1.09, 0.12), (0.24, 0.06, 1.07, 0.11),
        (-0.04, -0.22, 1.08, 0.10), (0.04, 0.06, 1.22, 0.09),
    ]
    for idx, (cx, cy, cz, cs) in enumerate(chunk_specs):
        add_beveled_box(bm_ember, (cs * 1.1, cs * 0.9, cs * 0.72), (cx, cy, cz), bevel=0.02, rot_euler=(idx * 0.4, idx * 0.7, idx * 0.9))

    _shift_bmeshes_ground_zero((bm_iron, bm_ember), 0.0)
    finalize_bmesh_object(bm_iron, "cast_iron_brazier_basket", mats["cast_iron"], p_root, u_scale=0.9)
    finalize_bmesh_object(bm_ember, "brazier_embers_charcoal", mats["brazier_embers"], p_root, weighted_normals=False, u_scale=1.0)


def _build_bixi_stele(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    p_root = make_empty("prop_bixi_stele", parent, (x_off, 0.0, 0.0), {"prefabId": "bixiStele", "contactMode": "weathered-rest"})
    bm_stone = bmesh.new()

    # Grounded beveled bluestone plinth (~1.42m x 2.38m x 0.24m)
    add_beveled_box(bm_stone, (1.42, 2.36, 0.22), (0.0, 0.0, 0.11), bevel=0.03)
    # Bixi dragon-tortoise carved carapace + 4 stout clawed legs + tail + arched dragon neck/head facing -Y (South)!
    add_beveled_box(bm_stone, (1.06, 1.46, 0.42), (0.0, 0.06, 0.56), bevel=0.14, segments=2)
    add_beveled_box(bm_stone, (0.94, 1.24, 0.20), (0.0, 0.06, 0.78), bevel=0.07)
    for sx in (-1.0, 1.0):
        for sy in (-1.0, 1.0):
            add_beveled_box(bm_stone, (0.28, 0.34, 0.38), (sx * 0.46, 0.06 + sy * 0.52, 0.36), bevel=0.05)
    # Arched dragon head extending south (-Y)
    add_spline_tube(bm_stone, [(0.0, -0.58, 0.54), (0.0, -0.82, 0.74), (0.0, -0.96, 0.90), (0.0, -1.08, 0.88)], [0.19, 0.17, 0.21, 0.14], sides=8, samples_per_seg=3)
    add_beveled_box(bm_stone, (0.30, 0.26, 0.16), (0.0, -1.04, 0.98), bevel=0.035)
    # Short curled tail (+Y)
    add_spline_tube(bm_stone, [(0.0, 0.72, 0.44), (0.0, 0.96, 0.36), (0.0, 1.06, 0.46)], [0.12, 0.09, 0.05], sides=8, samples_per_seg=2)

    # Tall Imperial Ming Monument Stele Tablet (Z: 0.84 -> 3.16m) w/ recessed front & back inscription borders
    add_beveled_box(bm_stone, (0.98, 0.36, 0.18), (0.0, 0.06, 0.90), bevel=0.025)
    add_beveled_box(bm_stone, (0.92, 0.30, 2.16), (0.0, 0.06, 2.04), bevel=0.030)
    # Raised front & back carved frame borders
    for sy in (-1.0, 1.0):
        for sx in (-0.38, 0.38):
            add_beveled_box(bm_stone, (0.10, 0.06, 1.92), (sx, 0.06 + sy * 0.16, 2.04), bevel=0.012)
        for rz in (1.12, 2.96):
            add_beveled_box(bm_stone, (0.86, 0.06, 0.10), (0.0, 0.06 + sy * 0.16, rz), bevel=0.012)

    # Arched intertwined double-dragon crown (螭首碑额, Z: 3.10 -> 3.80m)
    add_beveled_box(bm_stone, (1.06, 0.40, 0.22), (0.0, 0.06, 3.20), bevel=0.035)
    add_beveled_box(bm_stone, (0.96, 0.38, 0.32), (0.0, 0.06, 3.44), bevel=0.09, segments=2)
    add_beveled_box(bm_stone, (0.64, 0.34, 0.24), (0.0, 0.06, 3.68), bevel=0.08, segments=2)

    _shift_bmeshes_ground_zero((bm_stone,), 0.0)
    bm_snow = bmesh.new()
    add_coping_snow_cap(bm_snow, -0.44, 0.44, -0.18, 0.30, 3.77, height=0.09, overhang_y=0.03, segs_x=5, seed=2.2)
    finalize_bmesh_object(bm_stone, "bluestone_slab_bixi_stele", mats["bluestone_slab"], p_root, u_scale=0.45, v_tile_span_m=1.2, smooth_shade=False)
    finalize_bmesh_object(bm_snow, "snow_shell_stele_cap", mats["snow_shell"], p_root, contact_mode="weathered-rest", extras={"isSnowShell": True})


def _build_bluestone_balustrade_4m(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    p_root = make_empty("prop_bluestone_balustrade_4m", parent, (x_off, 0.0, 0.0), {"prefabId": "bluestoneBalustrade4m", "contactMode": "weathered-rest"})
    bm_stone = bmesh.new()

    # Exact 4.000m modular curb (X: -2.000 -> +2.000m)
    add_beveled_box(bm_stone, (4.00, 0.40, 0.18), (0.0, 0.0, 0.09), bevel=0.020)
    for px in (-1.86, 0.0, 1.86):
        _add_wangzhu_post(bm_stone, px, 0.0, 0.16, height=1.02, post_w=0.22, lotus_finial=True)
    for bx in (-0.93, 0.93):
        add_beveled_box(bm_stone, (1.68, 0.20, 0.12), (bx, 0.0, 0.24), bevel=0.016)
        add_beveled_box(bm_stone, (1.68, 0.13, 0.56), (bx, 0.0, 0.58), bevel=0.016)
        # Carved raised cloud-scroll panel relief on both front and back faces
        add_beveled_box(bm_stone, (1.18, 0.19, 0.32), (bx, 0.0, 0.58), bevel=0.020)
        add_beveled_box(bm_stone, (1.68, 0.18, 0.10), (bx, 0.0, 0.92), bevel=0.020)

    _shift_bmeshes_ground_zero((bm_stone,), 0.0)
    bm_snow = bmesh.new()
    for bx in (-0.93, 0.93):
        add_coping_snow_cap(bm_snow, bx - 0.84, bx + 0.84, -0.09, 0.09, 0.97, height=0.082, overhang_y=0.03, segs_x=6, seed=bx + 0.9)
    finalize_bmesh_object(bm_stone, "bluestone_slab_balustrade_4m", mats["bluestone_slab"], p_root, u_scale=0.4, v_tile_span_m=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_snow, "snow_shell_balustrade_cap", mats["snow_shell"], p_root, contact_mode="weathered-rest", extras={"isSnowShell": True})


def _build_ming_war_banner(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    p_root = make_empty("prop_ming_war_banner", parent, (x_off, 0.0, 0.0), {"prefabId": "mingWarBanner", "contactMode": "weathered-rest"})
    bm_stone, bm_timber, bm_iron, bm_bronze, bm_cloth = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    # Octagonal bluestone flagstone socket plinth
    add_cylinder_solid(bm_stone, (0, 0, 0.0), (0, 0, 0.38), 0.34, 0.26, sides=8, chamfer_ends=True)
    # Iron mounting clamp collars & tapered crimson timber mast (Z: 0.30 -> 5.38m)
    add_cylinder_solid(bm_iron, (0, 0, 0.34), (0, 0, 0.62), 0.088, 0.082, sides=10, chamfer_ends=True)
    add_cylinder_solid(bm_timber, (0, 0, 0.32), (0, 0, 5.36), 0.072, 0.038, sides=10, chamfer_ends=True)
    for cz in (1.55, 3.25, 4.92):
        r = 0.072 - (0.034 * ((cz - 0.32) / 5.04)) + 0.012
        add_cylinder_solid(bm_iron, (0, 0, cz - 0.04), (0, 0, cz + 0.04), r, r, sides=10, chamfer_ends=True)
    # Bronze ferrule collar + forged leaf-blade spearhead (Z: 5.32 -> 5.82m)
    add_cylinder_solid(bm_bronze, (0, 0, 5.32), (0, 0, 5.46), 0.056, 0.046, sides=10, chamfer_ends=True)
    sp_prof = [(5.44, 0.035), (5.54, 0.072), (5.66, 0.050), (5.80, 0.012)]
    add_lofted_prism(
        bm_iron,
        [(1.0, 0.0), (0.0, 0.38), (-1.0, 0.0), (0.0, -0.38)],
        [(Vector((0, 0, pz)), Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), (rad, rad)) for pz, rad in sp_prof],
    )
    # Horizontal timber crossbar supporting pennant (Z = 4.96m)
    add_cylinder_solid(bm_timber, (0.0, 0.0, 4.96), (1.06, 0.0, 4.96), 0.028, 0.022, sides=8, chamfer_ends=True)
    add_cylinder_solid(bm_bronze, (1.04, 0.0, 4.96), (1.12, 0.0, 4.96), 0.032, 0.016, sides=8, chamfer_ends=True)

    # Watertight 14mm-thick subdivided wavy cloth pennant (`10 x 22` grid with tattered swallowtail hem!)
    nu, nv = 10, 22
    half_t = 0.008  # 16mm total solid thickness (> 8mm Law minimum!)
    v_lo, v_hi = TRIM_BANDS_BLENDER["banner_cloth"]
    uv_layer = bm_cloth.loops.layers.uv.verify()

    front_grid: list[list[bmesh.types.BMVert]] = []
    back_grid: list[list[bmesh.types.BMVert]] = []
    for iv in range(nv + 1):
        tv = iv / nv  # 0 = top attached to crossbar, 1 = bottom tattered hem
        f_row, b_row = [], []
        for iu in range(nu + 1):
            tu = iu / nu  # 0 = mast edge, 1 = outer trailing edge
            px = 0.07 + tu * 0.94
            # Tattered swallowtail bottom edge cutout profile
            notch = 0.42 * (1.0 - abs(tu * 2.0 - 1.0)) + 0.09 * math.sin(tu * 19.0)
            z_bot = 2.05 + notch
            pz = 4.92 * (1.0 - tv) + z_bot * tv
            # Gentle S-curve wind ripple growing away from mast & top bar
            amp = (0.04 + 0.14 * tv) * (0.25 + 0.75 * tu)
            py = amp * math.sin(tv * 7.2 + tu * 2.6)
            f_row.append(bm_cloth.verts.new((px, py + half_t, pz)))
            b_row.append(bm_cloth.verts.new((px, py - half_t, pz)))
        front_grid.append(f_row)
        back_grid.append(b_row)

    def _set_uv(face: bmesh.types.BMFace, coords: Sequence[tuple[float, float]]) -> None:
        for loop, (u_val, v_val) in zip(face.loops, coords):
            loop[uv_layer].uv = (u_val, v_lo + v_val * (v_hi - v_lo))

    for iv in range(nv):
        v0, v1 = 1.0 - iv / nv, 1.0 - (iv + 1) / nv
        for iu in range(nu):
            u0, u1 = iu / nu, (iu + 1) / nu
            ff = bm_cloth.faces.new((front_grid[iv][iu], front_grid[iv][iu + 1], front_grid[iv + 1][iu + 1], front_grid[iv + 1][iu]))
            _set_uv(ff, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
            fb = bm_cloth.faces.new((back_grid[iv][iu], back_grid[iv + 1][iu], back_grid[iv + 1][iu + 1], back_grid[iv][iu + 1]))
            _set_uv(fb, [(u0, v0), (u0, v1), (u1, v1), (u1, v0)])

    # Seal all 4 perimeter edges for watertight 2-manifold cloth!
    for iu in range(nu):
        u0, u1 = iu / nu, (iu + 1) / nu
        ft = bm_cloth.faces.new((back_grid[0][iu], back_grid[0][iu + 1], front_grid[0][iu + 1], front_grid[0][iu]))
        _set_uv(ft, [(u0, 1.0), (u1, 1.0), (u1, 1.0), (u0, 1.0)])
        fb = bm_cloth.faces.new((front_grid[nv][iu], front_grid[nv][iu + 1], back_grid[nv][iu + 1], back_grid[nv][iu]))
        _set_uv(fb, [(u0, 0.0), (u1, 0.0), (u1, 0.0), (u0, 0.0)])
    for iv in range(nv):
        v0, v1 = 1.0 - iv / nv, 1.0 - (iv + 1) / nv
        fl = bm_cloth.faces.new((front_grid[iv][0], front_grid[iv + 1][0], back_grid[iv + 1][0], back_grid[iv][0]))
        _set_uv(fl, [(0.0, v0), (0.0, v1), (0.0, v1), (0.0, v0)])
        fr = bm_cloth.faces.new((back_grid[iv][nu], back_grid[iv + 1][nu], front_grid[iv + 1][nu], front_grid[iv][nu]))
        _set_uv(fr, [(1.0, v0), (1.0, v1), (1.0, v1), (1.0, v0)])

    _shift_bmeshes_ground_zero((bm_stone, bm_timber, bm_iron, bm_bronze, bm_cloth), 0.0)
    finalize_bmesh_object(bm_stone, "bluestone_slab_banner_plinth", mats["bluestone_slab"], p_root, u_scale=0.6, v_tile_span_m=1.0, smooth_shade=False)
    finalize_bmesh_object(bm_timber, "timber_crimson_banner_mast", mats["timber_crimson"], p_root, u_scale=0.8)
    finalize_bmesh_object(bm_iron, "cast_iron_banner_spearhead", mats["cast_iron"], p_root, u_scale=1.0)
    finalize_bmesh_object(bm_bronze, "bronze_patina_banner_collar", mats["bronze_patina"], p_root, u_scale=1.0)
    finalize_bmesh_object(bm_cloth, "banner_cloth_ming_pennant", mats["banner_cloth"], p_root, preserve_uvs=True)


def _add_cupped_pine_sprig_card(
    bm: bmesh.types.BMesh,
    center: Vector,
    width: float,
    length: float,
    yaw: float,
    pitch: float,
    roll: float,
    cup_height: float = 0.075,
) -> None:
    """
    Single cupped 2x2 arched quad pine-needle sprig card (`openSheetClass='foliage-card'`).
    Mapped cleanly to [0, 1] x [0, 1] UV on `yh-pine-sprig-alpha.png` for jagged sky gaps!
    """
    uv_layer = bm.loops.layers.uv.verify()
    rot = Euler((pitch, roll, yaw), "XYZ").to_matrix()
    grid_v: list[list[bmesh.types.BMVert]] = []
    for iv in range(3):
        tv = iv / 2.0  # 0 = twig base, 1 = needle tip
        row: list[bmesh.types.BMVert] = []
        for iu in range(3):
            tu = iu / 2.0  # 0..1 across sprig width
            lx = (tu - 0.5) * width
            ly = (tv - 0.35) * length
            # Organic umbrella cup arch + subtle edge droop
            cu = (tu - 0.5) * 2.0
            cv = (tv - 0.5) * 2.0
            lz = cup_height * (1.0 - 0.55 * cu * cu - 0.45 * cv * cv)
            row.append(bm.verts.new(center + rot @ Vector((lx, ly, lz))))
        grid_v.append(row)
    for iv in range(2):
        for iu in range(2):
            f = bm.faces.new((
                grid_v[iv][iu],
                grid_v[iv][iu + 1],
                grid_v[iv + 1][iu + 1],
                grid_v[iv + 1][iu],
            ))
            uvs = (
                (iu * 0.5, iv * 0.5),
                ((iu + 1) * 0.5, iv * 0.5),
                ((iu + 1) * 0.5, (iv + 1) * 0.5),
                (iu * 0.5, (iv + 1) * 0.5),
            )
            for loop, uv_pt in zip(f.loops, uvs):
                loop[uv_layer].uv = uv_pt


def _add_pine_sprig_cluster(
    bm_cards: bmesh.types.BMesh,
    bm_snow: bmesh.types.BMesh,
    center: Vector,
    radius: float,
    yaw_base: float,
    seed: float,
    n_cards: int = 7,
) -> None:
    """Layer crossed cupped alpha-cutout pine sprig cards + subtle snow tuft cushion at bough center."""
    for k in range(n_cards):
        ang = yaw_base + k * (2.0 * math.pi / n_cards) + 0.25 * math.sin(seed + k * 2.1)
        tilt = math.radians(16.0 + 22.0 * ((k % 3) / 2.0) - 8.0 * (k % 2))
        roll = math.radians(10.0 * math.sin(seed * 1.7 + k * 3.3))
        off_r = radius * (0.28 + 0.34 * ((k + 1) % 3) / 2.0)
        dz = 0.08 * math.sin(k * 1.9 + seed) + (0.10 if k == n_cards - 1 else 0.0)
        c_pt = center + Vector((math.cos(ang) * off_r, math.sin(ang) * off_r, dz))
        cw = radius * (0.88 + 0.22 * math.cos(k * 2.7 + seed))
        cl = radius * (0.96 + 0.24 * math.sin(k * 1.5 + seed))
        _add_cupped_pine_sprig_card(bm_cards, c_pt, cw, cl, ang - math.pi * 0.5, tilt, roll, cup_height=0.078)
    # Jagged irregular bright snow-crust patches clinging naturally onto upper needle sprays
    for p_i in range(3):
        p_ang = yaw_base + p_i * 2.094 + 0.35 * math.sin(seed + p_i)
        p_off = radius * (0.14 + 0.14 * (p_i % 2))
        add_irregular_pine_snow_crust(
            bm_snow,
            center.x + math.cos(p_ang) * p_off,
            center.y + math.sin(p_ang) * p_off,
            center.z + 0.025 + 0.018 * (p_i == 0),
            radius * (0.28 + 0.07 * (p_i == 0)),
            radius * (0.21 + 0.05 * (p_i % 2)),
            0.048 + 0.016 * (p_i == 0),
            yaw=p_ang + 0.4,
            seed=seed * 1.7 + p_i * 3.1,
            sides=12,
        )


def _build_gnarled_snow_pine(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    """Organic twisted Chinese mountain pine (`油松`, ~6.5m tall) w/ alpha-cutout sprig cards & bough snow tufts."""
    p_root = make_empty("prop_gnarled_snow_pine", parent, (x_off, 0.0, 0.0), {"prefabId": "gnarledSnowPine", "contactMode": "organic-grow"})
    bm_bark, bm_needles, bm_snow = bmesh.new(), bmesh.new(), bmesh.new()

    trunk_pts = [
        (0.00, 0.00, 0.02), (-0.10, 0.06, 0.85), (-0.34, -0.08, 1.85),
        (-0.18, -0.22, 2.95), (0.16, -0.04, 4.10), (-0.06, 0.18, 5.20), (0.12, 0.06, 6.08),
    ]
    add_spline_tube(bm_bark, trunk_pts, [0.36, 0.26, 0.22, 0.18, 0.135, 0.095, 0.048], sides=10, samples_per_seg=4, bark_furrow_amp=0.10, seed_phase=0.6)

    # 7 organic flared 360-degree root buttresses grounding cleanly at minZ = 0.000m
    for r_i in range(7):
        ang = 2.0 * math.pi * r_i / 7.0 + 0.15
        ca, sa = math.cos(ang), math.sin(ang)
        reach = 0.92 if r_i % 2 == 0 else 0.74
        add_spline_tube(bm_bark, [(ca * 0.14, sa * 0.14, 0.74), (ca * 0.34, sa * 0.34, 0.30), (ca * reach, sa * reach, 0.025)], [0.13, 0.10, 0.036], sides=8, samples_per_seg=3, bark_furrow_amp=0.07, seed_phase=r_i)

    boughs = [
        ([(-0.28, -0.06, 2.15), (-0.95, 0.42, 2.55), (-1.68, 0.72, 2.68), (-2.12, 0.92, 2.92)], [0.12, 0.09, 0.062, 0.032], 0.88),
        ([(-0.22, -0.18, 2.65), (0.48, -0.82, 3.05), (1.28, -1.16, 3.22), (1.84, -1.32, 3.44)], [0.115, 0.085, 0.058, 0.030], 0.84),
        ([(-0.14, -0.20, 3.18), (-0.82, -0.96, 3.56), (-1.52, -1.26, 3.74)], [0.105, 0.072, 0.034], 0.78),
        ([(0.06, -0.12, 3.68), (0.88, 0.52, 4.02), (1.62, 0.84, 4.24)], [0.098, 0.066, 0.032], 0.82),
        ([(0.12, -0.02, 4.22), (-0.64, 0.66, 4.58), (-1.34, 0.96, 4.80)], [0.088, 0.058, 0.028], 0.74),
        ([(0.04, 0.10, 4.72), (0.74, -0.58, 5.05), (1.32, -0.82, 5.26)], [0.078, 0.052, 0.026], 0.72),
        ([(-0.04, 0.16, 5.24), (-0.58, -0.44, 5.58), (-0.98, -0.62, 5.78)], [0.066, 0.044, 0.024], 0.66),
        ([(0.06, 0.10, 5.64), (0.56, 0.46, 5.96), (0.82, 0.58, 6.18)], [0.056, 0.038, 0.022], 0.68),
    ]
    pad_idx = 0
    for pts, rads, cl_rad in boughs:
        add_spline_tube(bm_bark, pts, rads, sides=7, samples_per_seg=3, bark_furrow_amp=0.05, seed_phase=pad_idx * 0.9)
        tip = Vector(pts[-1])
        mid = Vector(pts[-2])
        _add_pine_sprig_cluster(bm_needles, bm_snow, tip + Vector((0, 0, 0.08)), cl_rad, pad_idx * 0.8, pad_idx * 1.3, n_cards=6)
        _add_pine_sprig_cluster(bm_needles, bm_snow, mid + Vector((0.14 * math.cos(pad_idx), 0.14 * math.sin(pad_idx), 0.14)), cl_rad * 0.82, pad_idx * 1.4, pad_idx * 2.1, n_cards=5)
        fork_dir = (tip - mid).normalized().cross(Vector((0, 0, 1))).normalized()
        fork_tip = mid + fork_dir * 0.72 + Vector((0, 0, 0.26))
        add_spline_tube(bm_bark, [tuple(mid), tuple(mid.lerp(fork_tip, 0.5) + Vector((0, 0, 0.08))), tuple(fork_tip)], [rads[-2] * 0.75, 0.032, 0.018], sides=6, samples_per_seg=2)
        _add_pine_sprig_cluster(bm_needles, bm_snow, fork_tip + Vector((0, 0, 0.08)), cl_rad * 0.74, pad_idx * 2.2, pad_idx * 0.7, n_cards=5)
        pad_idx += 1

    # Crown apex layered pine sprig whorls (~140 crossed cupped cards total!)
    _add_pine_sprig_cluster(bm_needles, bm_snow, Vector((0.12, 0.06, 6.18)), 0.86, 0.4, 3.1, n_cards=7)
    _add_pine_sprig_cluster(bm_needles, bm_snow, Vector((0.02, -0.06, 6.40)), 0.64, 1.9, 5.2, n_cards=5)

    _shift_bmeshes_ground_zero((bm_bark, bm_needles, bm_snow), 0.0)
    finalize_bmesh_object(bm_bark, "pine_bark_snow_pine_trunk", mats["pine_bark"], p_root, u_scale=0.5, v_tile_span_m=1.6, contact_mode="organic-grow")
    finalize_bmesh_object(
        bm_needles, "pine_needles_foliage_card_sprigs", mats["pine_needles"], p_root,
        preserve_uvs=True, weighted_normals=False, smooth_shade=True,
        contact_mode="organic-grow",
        extras={"openSheetClass": "foliage-card", "attachment": "foliage-card"},
    )
    finalize_bmesh_object(bm_snow, "snow_shell_pine_boughs", mats["snow_drift"], p_root, contact_mode="organic-grow", extras={"isSnowShell": True})


def _build_frost_locust_tree(parent: bpy.types.Object, x_off: float, mats: dict[str, bpy.types.Material]) -> None:
    """
    Gnarled bare winter deciduous courtyard locust tree (`老槐树`, ~7.5m tall) matching the
    multi-forked winter branch silhouette on the right side of `_DSC1984.JPG` (`yh_zone_upper.jpg`).
    """
    p_root = make_empty("prop_frost_locust_tree", parent, (x_off, 0.0, 0.0), {"prefabId": "frostLocustTree", "contactMode": "organic-grow"})
    bm_bark = bmesh.new()

    trunk_pts = [
        (0.00, 0.00, 0.02), (0.08, -0.04, 0.90), (-0.06, 0.10, 1.95), (0.04, 0.04, 2.95),
    ]
    add_spline_tube(bm_bark, trunk_pts, [0.42, 0.30, 0.25, 0.21], sides=10, samples_per_seg=4, bark_furrow_amp=0.10, seed_phase=1.1)

    for r_i in range(8):
        ang = 2.0 * math.pi * r_i / 8.0 + 0.12
        ca, sa = math.cos(ang), math.sin(ang)
        reach = 1.05 if r_i % 2 == 0 else 0.80
        add_spline_tube(bm_bark, [(ca * 0.16, sa * 0.16, 0.78), (ca * 0.42, sa * 0.42, 0.32), (ca * reach, sa * reach, 0.025)], [0.135, 0.105, 0.038], sides=8, samples_per_seg=3, bark_furrow_amp=0.07, seed_phase=r_i * 0.8)

    # Deterministic 4-level recursive multi-forking bare winter deciduous branch crown!
    def grow_branch(p0: Vector, dir_v: Vector, length: float, rad: float, depth: int, seed: int) -> None:
        p_mid = p0 + dir_v * (length * 0.52) + Vector((0.12 * math.sin(seed * 1.7), 0.12 * math.cos(seed * 2.3), 0.08))
        p_end = p0 + dir_v * length + Vector((0.16 * math.cos(seed * 1.3), 0.16 * math.sin(seed * 1.9), 0.05))
        r_end = max(0.011, rad * 0.64)
        add_spline_tube(
            bm_bark,
            [tuple(p0), tuple(p_mid), tuple(p_end)],
            [max(0.011, rad), max(0.011, 0.5 * (rad + r_end)), r_end],
            sides=7 if depth >= 2 else 6,
            samples_per_seg=2,
            bark_furrow_amp=0.04 if depth >= 2 else 0.0,
            seed_phase=seed * 0.5,
        )
        if depth <= 0:
            return
        n_kids = 3 if depth == 2 else 2
        up_ref = Vector((0, 0, 1)) if abs(dir_v.z) < 0.92 else Vector((1, 0, 0))
        side_a = dir_v.cross(up_ref).normalized()
        side_b = side_a.cross(dir_v).normalized()
        for k in range(n_kids):
            az = seed * 1.9 + k * (2.0 * math.pi / n_kids)
            spread = 0.44 if depth == 2 else 0.52
            kid_dir = (dir_v * 0.82 + (side_a * math.cos(az) + side_b * math.sin(az)) * spread + Vector((0, 0, 0.24))).normalized()
            grow_branch(p_end, kid_dir, length * 0.72, r_end * 0.88, depth - 1, seed * 7 + k + 3)

    scaffolds = [
        (Vector((0.04, 0.04, 2.86)), Vector((-0.46, 0.26, 0.84)).normalized(), 1.95, 0.135, 1),
        (Vector((0.04, 0.04, 2.86)), Vector((0.52, -0.22, 0.82)).normalized(), 1.90, 0.130, 2),
        (Vector((0.02, 0.06, 2.75)), Vector((-0.18, -0.58, 0.79)).normalized(), 1.75, 0.120, 3),
        (Vector((-0.02, 0.06, 2.78)), Vector((0.20, 0.56, 0.80)).normalized(), 1.82, 0.125, 4),
    ]
    bm_snow = bmesh.new()
    for p0, dv, ln, rd, sd in scaffolds:
        grow_branch(p0, dv, ln, rd, depth=3, seed=sd)
        # Delicate frost/snow cushion seated atop primary scaffold crotch
        c_pt = p0 + dv * (ln * 0.52) + Vector((0.0, 0.0, rd * 0.65))
        add_wind_drift_mound(bm_snow, c_pt.x, c_pt.y, c_pt.z, 0.19, 0.16, 0.09, yaw=sd * 0.8, seed=sd, sides=8)
    add_wind_drift_mound(bm_snow, 0.04, 0.04, 2.94, 0.24, 0.20, 0.11, seed=9.1, sides=8)

    _shift_bmeshes_ground_zero((bm_bark, bm_snow), 0.0)
    finalize_bmesh_object(bm_bark, "pine_bark_frost_locust_tree", mats["pine_bark"], p_root, u_scale=0.5, v_tile_span_m=1.6, contact_mode="organic-grow")
    finalize_bmesh_object(bm_snow, "snow_shell_locust_forks", mats["snow_drift"], p_root, contact_mode="organic-grow", extras={"isSnowShell": True})


def build_yh_garrison_props(mats: dict[str, bpy.types.Material]) -> bpy.types.Object:
    """Build 7 origin-centered Ming frontier garrison props inside `yh-garrison-props.glb`."""
    root = make_empty("yh_garrison_props_root", None, (0.0, 0.0, 0.0), {"moduleId": "yh-garrison-props"})
    _build_iron_incense_censer(root, -12.0, mats)
    _build_garrison_brazier(root, -9.4, mats)
    _build_bixi_stele(root, -6.6, mats)
    _build_bluestone_balustrade_4m(root, -2.6, mats)
    _build_ming_war_banner(root, 1.0, mats)
    _build_gnarled_snow_pine(root, 5.2, mats)
    _build_frost_locust_tree(root, 12.0, mats)
    return root


# =============================================================================
# 7. Automated Law / Watertight / Crease Audit & GLB Exporter
# =============================================================================

def audit_scene_meshes(module_name: str, min_crease_density: float = 0.60) -> dict[str, object]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    cos_8 = math.cos(math.radians(8.0))
    cos_82 = math.cos(math.radians(82.0))

    total_verts = 0
    total_tris = 0
    g_min = [float("inf")] * 3
    g_max = [float("-inf")] * 3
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
            for ax in range(3):
                g_min[ax] = min(g_min[ax], p[ax])
                g_max[ax] = max(g_max[ax], p[ax])

        xs = [p.x for p in world_co]
        ys = [p.y for p in world_co]
        zs = [p.z for p in world_co]
        min_aabb_dim = min(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))

        def qkey(p: Vector) -> tuple[int, int, int]:
            return (round(p.x * 10000), round(p.y * 10000), round(p.z * 10000))

        edge_map: dict[tuple[tuple[int, int, int], tuple[int, int, int]], tuple[float, list[Vector]]] = {}
        surface_area = 0.0
        for lt in me.loop_triangles:
            p0, p1, p2 = world_co[lt.vertices[0]], world_co[lt.vertices[1]], world_co[lt.vertices[2]]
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
        bevel_len = 0.0
        for ln, nrms in edge_map.values():
            if len(nrms) == 1:
                open_edges += 1
            elif len(nrms) >= 2:
                dv = max(-1.0, min(1.0, nrms[0].dot(nrms[1])))
                if cos_82 <= dv <= cos_8:
                    bevel_len += ln

        crease_density = bevel_len / max(1e-6, surface_area)
        n_tris = len(me.loop_triangles)
        total_verts += len(me.vertices)
        total_tris += n_tris
        eval_obj.to_mesh_clear()

        open_sheet_cls = obj.get("openSheetClass")
        is_open_sheet = open_sheet_cls in ("foliage-card", "decal")
        if not is_open_sheet:
            if open_edges > 0:
                raise RuntimeError(f"[{module_name}] Mesh '{obj.name}' NOT watertight! open_edges={open_edges}")
            if min_aabb_dim < 0.0085:
                raise RuntimeError(f"[{module_name}] Mesh '{obj.name}' <8mm thickness: {min_aabb_dim * 1000:.2f}mm")
            if crease_density < min_crease_density:
                raise RuntimeError(f"[{module_name}] Mesh '{obj.name}' bevelCrease={crease_density:.3f} < {min_crease_density:.2f}")

        mesh_reports.append({
            "mesh": obj.name,
            "tris": n_tris,
            "areaM2": round(surface_area, 3),
            "minDimMm": round(min_aabb_dim * 1000.0, 1),
            "openEdges": 0 if is_open_sheet else open_edges,
            "openSheetClass": open_sheet_cls,
            "bevelCreaseMPerM2": round(crease_density, 3),
        })

    if abs(g_min[2]) > 0.0015:
        raise RuntimeError(f"[{module_name}] Grounded pivot violation: minZ={g_min[2]:.4f}m (expected 0.000m)!")

    return {
        "module": module_name,
        "meshCount": len(mesh_reports),
        "vertices": total_verts,
        "triangles": total_tris,
        "realDimsGltf": [
            round(g_max[0] - g_min[0], 3),
            round(g_max[2] - g_min[2], 3),
            round(g_max[1] - g_min[1], 3),
        ],
        "boundsXBlt": [round(g_min[0], 4), round(g_max[0], 4)],
        "minYGltf": round(g_min[2], 4),
        "totalOpenEdges": sum(int(m["openEdges"]) for m in mesh_reports),
        "minBevelCreaseMPerM2": round(min(float(m["bevelCreaseMPerM2"]) for m in mesh_reports), 3),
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
