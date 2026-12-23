#!/usr/bin/env python3
"""
Headless Blender 5.3 Generator for Wave 1C:
Ming Dynasty Yuhuang Pavilion & Courtyard Halls (`019`).

Run via:
  uv run --python 3.13 --with bpy --with pillow python3 tools/blender-yuhuang-gen/generate_yuhuang_pavilions.py

Generates:
  1. 3 shared 1024x1024 D65 neutral historical trimsheet PNGs (combined < 1.50 MB):
     - src/assets/environments/yuhuang-bastion/textures/yh-timber-trim-albedo.png
     - src/assets/environments/yuhuang-bastion/textures/yh-timber-trim-normal.png
     - src/assets/environments/yuhuang-bastion/textures/yh-timber-trim-orm.png
  2. 5 watertight, beveled, curved, 360°+top-detailed Y-up GLBs (`openEdges === 0`, `minY = 0.000m`):
     - src/assets/environments/yuhuang-bastion/models/yh-main-pavilion.glb
     - src/assets/environments/yuhuang-bastion/models/yh-bell-drum-tower.glb
     - src/assets/environments/yuhuang-bastion/models/yh-tianwang-hall.glb
     - src/assets/environments/yuhuang-bastion/models/yh-side-hall.glb
     - src/assets/environments/yuhuang-bastion/models/yh-hanging-flower-gate.glb
  3. Full mesh/triangle/openEdges/bounds/clearance audit ledger:
     - src/assets/environments/yuhuang-bastion/models/pavilions-audit.json
"""

from __future__ import annotations

import json
import math
import os
import struct
import sys
import tempfile
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFont

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if THIS_DIR not in sys.path:
    sys.path.insert(0, THIS_DIR)

import bpy

from pavilion_builders import (
    audit_scene_meshes,
    build_yh_bell_drum_tower,
    build_yh_hanging_flower_gate,
    build_yh_main_pavilion,
    build_yh_side_hall,
    build_yh_tianwang_hall,
    create_yuhuang_materials,
    export_current_glb,
    reset_blender_scene,
    verify_walkable_clearance_empty,
)

REPO_ROOT = os.path.abspath(os.path.join(THIS_DIR, "..", ".."))
TEX_DIR = os.path.join(REPO_ROOT, "src", "assets", "environments", "yuhuang-bastion", "textures")
MODEL_DIR = os.path.join(REPO_ROOT, "src", "assets", "environments", "yuhuang-bastion", "models")

SIZE = 1024


# ==============================================================================
# Procedural 1024x1024 D65 Neutral Ming Trimsheet Generator
# ==============================================================================

def _clamp01(a: np.ndarray) -> np.ndarray:
    return np.clip(a, 0.0, 1.0)


def _smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _aniso_field(h: int, w: int, freq_u: int, freq_v: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    gu, gv = max(2, freq_u), max(2, freq_v)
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


def _box_blur(img: np.ndarray, r: int = 3) -> np.ndarray:
    k = 2 * r + 1
    px = np.pad(img, ((0, 0), (r, r)), mode="wrap")
    cx = np.cumsum(np.pad(px, ((0, 0), (1, 0)), mode="constant"), axis=1)
    bx = (cx[:, k:] - cx[:, :-k]) / k
    py = np.pad(bx, ((r, r), (0, 0)), mode="edge")
    cy = np.cumsum(np.pad(py, ((1, 0), (0, 0)), mode="constant"), axis=0)
    return (cy[k:, :] - cy[:-k, :]) / k


def _anisotropy_p85(field: np.ndarray) -> tuple[float, float]:
    gx = 0.5 * (np.roll(field, -1, axis=1) - np.roll(field, 1, axis=1))
    gy = np.zeros_like(field)
    gy[1:-1, :] = 0.5 * (field[2:, :] - field[:-2, :])
    gy[0, :] = field[1, :] - field[0, :]
    gy[-1, :] = field[-1, :] - field[-2, :]

    jxx = _box_blur(gx * gx, 3)
    jyy = _box_blur(gy * gy, 3)
    jxy = _box_blur(gx * gy, 3)
    tr = jxx + jyy
    df = jxx - jyy
    coh = np.sqrt(np.maximum(0.0, df * df + 4.0 * jxy * jxy)) / (tr + 1e-9)
    active = tr > np.percentile(tr, 25.0)
    s = coh[active] if np.any(active) else coh.ravel()
    return float(np.percentile(s, 50.0)), float(np.percentile(s, 85.0))


def _height_to_opengl_normal(height_mm: np.ndarray, pixel_size_mm: float = 1.6) -> np.ndarray:
    dh_dx = 0.5 * (np.roll(height_mm, -1, axis=1) - np.roll(height_mm, 1, axis=1)) / pixel_size_mm
    dh_dy = np.zeros_like(height_mm)
    dh_dy[1:-1, :] = 0.5 * (height_mm[2:, :] - height_mm[:-2, :]) / pixel_size_mm
    dh_dy[0, :] = (height_mm[1, :] - height_mm[0, :]) / pixel_size_mm
    dh_dy[-1, :] = (height_mm[-1, :] - height_mm[-2, :]) / pixel_size_mm
    # Zero cross-band gradient spikes at band borders
    for border_y in (179, 180, 339, 340, 511, 512, 683, 684, 855, 856):
        dh_dy[border_y, :] = 0.0

    nx = -dh_dx
    ny = dh_dy
    nz = np.ones_like(height_mm)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    out = np.empty((height_mm.shape[0], height_mm.shape[1], 3), dtype=np.uint8)
    out[..., 0] = np.clip(np.round((nx * inv_len * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    out[..., 1] = np.clip(np.round((ny * inv_len * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    out[..., 2] = np.clip(np.round((nz * inv_len * 0.5 + 0.5) * 255.0), 0, 255).astype(np.uint8)
    return out


def _encode_png_rgb8(rgb: np.ndarray, path: str) -> int:
    h, w, c = rgb.shape
    assert c == 3
    raw = rgb.reshape(h, w * 3).astype(np.int16)
    chunks: list[bytes] = []
    prev = np.zeros(w * 3, dtype=np.int16)
    for y in range(h):
        row = raw[y]
        left = np.zeros_like(row)
        left[3:] = row[:-3]
        sub = (row - left) & 0xFF
        up = (row - prev) & 0xFF
        if int(np.sum(np.minimum(sub, 256 - sub))) <= int(np.sum(np.minimum(up, 256 - up))):
            chunks.append(b"\x01" + sub.astype(np.uint8).tobytes())
        else:
            chunks.append(b"\x02" + up.astype(np.uint8).tobytes())
        prev = row
    compressed = zlib.compress(b"".join(chunks), level=9)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


def generate_yuhuang_trimsheet(out_dir: str) -> dict[str, object]:
    """
    Generate crisp D65 neutral 1024x1024 Ming trimsheet (sRGB floor >= 56 -> zero baked black shadows!).
      Rows   0..179: roof_grey_tile      (cylindrical grey clay 筒瓦/板瓦 + overlap courses)
      Rows 180..339: roof_green_glazed   (imperial muted emerald glazed ridge/eave tile ribs)
      Rows 340..511: timber_crimson      (weathered Ming muted cinnabar timber grain)
      Rows 512..683: timber_xuanzi       (faded Ming Xuanzi blue/green/gold polychrome beam)
      Rows 684..855: bluestone_plinth    (dressed bluestone running-bond blocks & chisel marks)
      Rows 856..1023: lattice_door       (carved wooden Ming fretwork lattice over warm paper)
    """
    albedo = np.zeros((SIZE, SIZE, 3), dtype=np.float32)
    height_mm = np.zeros((SIZE, SIZE), dtype=np.float32)
    ao = np.ones((SIZE, SIZE), dtype=np.float32)
    rough = np.full((SIZE, SIZE), 0.72, dtype=np.float32)
    metal = np.zeros((SIZE, SIZE), dtype=np.float32)

    u = ((np.arange(SIZE, dtype=np.float32) + 0.5) / SIZE)[None, :]

    # --- Band 1 (rows 0..179): Grey Clay Cylindrical Tile (筒瓦 / 板瓦) ---
    h1 = 180
    v1 = ((np.arange(h1, dtype=np.float32) + 0.5) / h1)[:, None]
    rib_u = (u * 12.0) % 1.0
    # Cylindrical raised half-round cover tile 筒瓦 spanning [0.16..0.52], concave pan tile 板瓦 otherwise
    barrel = np.sqrt(np.maximum(0.0, 1.0 - ((rib_u - 0.34) / 0.18) ** 2)) * (np.abs(rib_u - 0.34) < 0.18)
    pan_dip = -0.35 * np.sin(np.clip((rib_u - 0.52) / 0.64, 0.0, 1.0) * math.pi)
    course = (v1 * 5.0) % 1.0
    course_step = _smoothstep(0.06, 0.00, course) * 0.65
    course_ao = _smoothstep(0.08, 0.00, course)
    streak1 = _aniso_field(h1, SIZE, 64, 5, 11)
    albedo[0:180, :, 0] = np.clip(118.0 + barrel * 28.0 + pan_dip * 18.0 + (streak1 - 0.5) * 16.0 - course_ao * 18.0, 68, 178)
    albedo[0:180, :, 1] = np.clip(121.0 + barrel * 28.0 + pan_dip * 18.0 + (streak1 - 0.5) * 16.0 - course_ao * 18.0, 70, 180)
    albedo[0:180, :, 2] = np.clip(126.0 + barrel * 28.0 + pan_dip * 16.0 + (streak1 - 0.5) * 16.0 - course_ao * 16.0, 74, 185)
    height_mm[0:180, :] = barrel * 3.2 + pan_dip * 1.1 + course * 0.9 - course_step * 0.7 + (streak1 - 0.5) * 0.25
    ao[0:180, :] = _clamp01(0.84 + 0.16 * barrel - course_ao * 0.28)
    rough[0:180, :] = _clamp01(0.72 - barrel * 0.10 + (streak1 - 0.5) * 0.14 + course_ao * 0.12)

    # --- Band 2 (rows 180..339): Imperial Green Glazed Tile Trim ---
    h2 = 160
    v2 = ((np.arange(h2, dtype=np.float32) + 0.5) / h2)[:, None]
    rib2 = (u * 10.0) % 1.0
    dome2 = np.sqrt(np.maximum(0.0, 1.0 - ((rib2 - 0.5) / 0.34) ** 2)) * (np.abs(rib2 - 0.5) < 0.34)
    c2 = (v2 * 3.0) % 1.0
    lip2 = _smoothstep(0.10, 0.01, c2)
    craze = _aniso_field(h2, SIZE, 48, 8, 22)
    albedo[180:340, :, 0] = np.clip(78.0 + dome2 * 22.0 + (craze - 0.5) * 12.0 - lip2 * 10.0, 56, 134)
    albedo[180:340, :, 1] = np.clip(126.0 + dome2 * 30.0 + (craze - 0.5) * 14.0 - lip2 * 12.0, 82, 178)
    albedo[180:340, :, 2] = np.clip(112.0 + dome2 * 22.0 + (craze - 0.5) * 12.0 - lip2 * 10.0, 74, 160)
    height_mm[180:340, :] = dome2 * 3.4 - lip2 * 1.1 + (craze - 0.5) * 0.18
    ao[180:340, :] = _clamp01(0.86 + 0.14 * dome2 - lip2 * 0.24)
    rough[180:340, :] = _clamp01(0.28 + (1.0 - dome2) * 0.14 + (craze - 0.5) * 0.08 + lip2 * 0.12)

    # --- Band 3 (rows 340..511): Weathered Ming Crimson Wood Grain ---
    h3 = 172
    v3 = ((np.arange(h3, dtype=np.float32) + 0.5) / h3)[:, None]
    grain_fine = _aniso_field(h3, SIZE, 88, 3, 31)
    grain_macro = _aniso_field(h3, SIZE, 16, 4, 32)
    plank_seam = np.exp(-(((u * 6.0) % 1.0 - 0.5) / 0.012) ** 2)
    # Desaturated historical D65 iron-oxide cinnabar (avoids sunset orange bias!)
    albedo[340:512, :, 0] = np.clip(144.0 + (grain_fine - 0.5) * 20.0 + (grain_macro - 0.5) * 14.0 - plank_seam * 26.0, 92, 182)
    albedo[340:512, :, 1] = np.clip(92.0 + (grain_fine - 0.5) * 14.0 + (grain_macro - 0.5) * 10.0 - plank_seam * 18.0, 62, 128)
    albedo[340:512, :, 2] = np.clip(88.0 + (grain_fine - 0.5) * 12.0 + (grain_macro - 0.5) * 8.0 - plank_seam * 16.0, 60, 122)
    height_mm[340:512, :] = (grain_fine - 0.5) * 0.95 - plank_seam * 1.4
    ao[340:512, :] = _clamp01(0.95 - plank_seam * 0.34 - (1.0 - grain_fine) * 0.08)
    rough[340:512, :] = _clamp01(0.62 + (1.0 - grain_fine) * 0.14 + (grain_macro - 0.5) * 0.10 + plank_seam * 0.14)

    # --- Band 4 (rows 512..683): Faded Ming Xuanzi (旋子彩画) Green/Blue/Gold Beam ---
    h4 = 172
    v4 = ((np.arange(h4, dtype=np.float32) + 0.5) / h4)[:, None]
    streak4 = _aniso_field(h4, SIZE, 4, 48, 41)
    # Horizontal fillet bands + teal/indigo panels + repeating gold whorl medallions
    border_band = (v4 < 0.11) | (v4 > 0.89)
    gold_line = ((v4 >= 0.11) & (v4 < 0.16)) | ((v4 > 0.84) & (v4 <= 0.89))
    sub_u = (u * 4.0) % 1.0
    sub_v = v4
    # Teal outer panels vs slate-indigo inner medallion panel
    inner_panel = (np.abs(sub_u - 0.5) < 0.24) & (np.abs(sub_v - 0.5) < 0.30)
    du = (sub_u - 0.5) * 1.488
    dv = (sub_v - 0.5) * 1.00
    rr = np.sqrt(du * du + dv * dv)
    ang = np.arctan2(dv, du)
    whorl = _smoothstep(0.28, 0.20, rr) * (0.5 + 0.5 * np.cos(8.0 * ang + rr * 14.0))
    gold_mask = gold_line.astype(np.float32) * 0.90 + (rr < 0.08).astype(np.float32) * 0.85 + _smoothstep(0.55, 0.82, whorl) * (rr < 0.30)

    r4 = np.where(inner_panel, 78.0, 82.0)
    g4 = np.where(inner_panel, 98.0, 128.0)
    b4 = np.where(inner_panel, 124.0, 118.0)
    r4 = np.where(border_band, 126.0, r4)
    g4 = np.where(border_band, 90.0, g4)
    b4 = np.where(border_band, 86.0, b4)

    albedo[512:684, :, 0] = np.clip(r4 * (1.0 - gold_mask) + 178.0 * gold_mask + (streak4 - 0.5) * 12.0, 62, 206)
    albedo[512:684, :, 1] = np.clip(g4 * (1.0 - gold_mask) + 154.0 * gold_mask + (streak4 - 0.5) * 12.0, 68, 188)
    albedo[512:684, :, 2] = np.clip(b4 * (1.0 - gold_mask) + 104.0 * gold_mask + (streak4 - 0.5) * 12.0, 68, 160)
    height_mm[512:684, :] = gold_mask * 0.85 + inner_panel.astype(np.float32) * 0.35 + (streak4 - 0.5) * 0.35
    ao[512:684, :] = _clamp01(0.92 - np.exp(-((np.abs(v4 - 0.14) / 0.015) ** 2)) * 0.18 - np.exp(-((np.abs(v4 - 0.86) / 0.015) ** 2)) * 0.18)
    rough[512:684, :] = _clamp01(0.68 - gold_mask * 0.22 + (streak4 - 0.5) * 0.12)

    # --- Band 5 (rows 684..855): Dressed Bluestone Sumeru / Grey Brick Ashlar ---
    h5 = 172
    v5 = ((np.arange(h5, dtype=np.float32) + 0.5) / h5)[:, None]
    row_i = np.floor(v5 * 4.0)
    u_shift = (u * 5.0 + 0.5 * (row_i % 2)) % 1.0
    v_cell = (v5 * 4.0) % 1.0
    joint_h = np.minimum(v_cell, 1.0 - v_cell)
    joint_v = np.minimum(u_shift, 1.0 - u_shift)
    mortar = np.maximum(_smoothstep(0.055, 0.012, joint_h), _smoothstep(0.038, 0.008, joint_v))
    chisel = _aniso_field(h5, SIZE, 6, 72, 51)
    tone_var = _aniso_field(h5, SIZE, 8, 8, 52)
    base_s = 132.0 + (tone_var - 0.5) * 26.0 + (chisel - 0.5) * 14.0 - mortar * 26.0
    albedo[684:856, :, 0] = np.clip(base_s - 2.0, 82, 178)
    albedo[684:856, :, 1] = np.clip(base_s + 1.0, 86, 180)
    albedo[684:856, :, 2] = np.clip(base_s + 6.0, 90, 188)
    height_mm[684:856, :] = (1.0 - mortar) * 2.0 + (chisel - 0.5) * 0.55
    ao[684:856, :] = _clamp01(0.95 - mortar * 0.34 - (1.0 - chisel) * 0.08)
    rough[684:856, :] = _clamp01(0.76 + mortar * 0.14 + (tone_var - 0.5) * 0.12)

    # --- Band 6 (rows 856..1023): Ming 格扇门 Lattice Fretwork over Rice Paper ---
    h6 = 168
    v6 = ((np.arange(h6, dtype=np.float32) + 0.5) / h6)[:, None]
    lu = (u * 8.0) % 1.0
    lv = (v6 * 3.0) % 1.0
    # Crisp vertical + horizontal + diamond fretwork bars
    bar_v = np.minimum(lu, 1.0 - lu) < 0.095
    bar_h = np.minimum(lv, 1.0 - lv) < 0.095
    bar_d1 = np.abs(lu - lv) < 0.075
    bar_d2 = np.abs(lu + lv - 1.0) < 0.075
    wood_mask = (bar_v | bar_h | bar_d1 | bar_d2).astype(np.float32)
    grain6 = _aniso_field(h6, SIZE, 40, 6, 61)
    paper_r = 176.0 + (grain6 - 0.5) * 14.0
    paper_g = 170.0 + (grain6 - 0.5) * 14.0
    paper_b = 158.0 + (grain6 - 0.5) * 12.0
    wood_r = 114.0 + (grain6 - 0.5) * 14.0
    wood_g = 90.0 + (grain6 - 0.5) * 12.0
    wood_b = 82.0 + (grain6 - 0.5) * 10.0

    albedo[856:1024, :, 0] = np.clip(paper_r * (1.0 - wood_mask) + wood_r * wood_mask, 68, 204)
    albedo[856:1024, :, 1] = np.clip(paper_g * (1.0 - wood_mask) + wood_g * wood_mask, 62, 198)
    albedo[856:1024, :, 2] = np.clip(paper_b * (1.0 - wood_mask) + wood_b * wood_mask, 58, 188)
    height_mm[856:1024, :] = wood_mask * 2.6 + (grain6 - 0.5) * 0.25
    ao[856:1024, :] = _clamp01(0.76 + wood_mask * 0.22)
    rough[856:1024, :] = _clamp01(0.82 * (1.0 - wood_mask) + 0.60 * wood_mask)

    albedo_u8 = np.clip(np.round(albedo), 0, 255).astype(np.uint8)
    normal_u8 = _height_to_opengl_normal(height_mm, pixel_size_mm=1.65)
    orm_u8 = np.empty((SIZE, SIZE, 3), dtype=np.uint8)
    orm_u8[..., 0] = np.clip(np.round(ao * 255.0), 0, 255).astype(np.uint8)
    orm_u8[..., 1] = np.clip(np.round(rough * 255.0), 0, 255).astype(np.uint8)
    orm_u8[..., 2] = np.clip(np.round(metal * 255.0), 0, 255).astype(np.uint8)

    paths = {
        "albedo": os.path.join(out_dir, "yh-timber-trim-albedo.png"),
        "normal": os.path.join(out_dir, "yh-timber-trim-normal.png"),
        "orm": os.path.join(out_dir, "yh-timber-trim-orm.png"),
    }
    Image.fromarray(albedo_u8, mode="RGB").quantize(
        colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    ).save(paths["albedo"], format="PNG", optimize=True, compress_level=9)
    Image.fromarray((normal_u8 & 0xFC), mode="RGB").save(
        paths["normal"], format="PNG", optimize=True, compress_level=9
    )
    Image.fromarray(orm_u8, mode="RGB").quantize(
        colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE
    ).save(paths["orm"], format="PNG", optimize=True, compress_level=9)
    sizes = {
        "yh-timber-trim-albedo.png": os.path.getsize(paths["albedo"]),
        "yh-timber-trim-normal.png": os.path.getsize(paths["normal"]),
        "yh-timber-trim-orm.png": os.path.getsize(paths["orm"]),
    }

    total_mb = sum(sizes.values()) / (1024.0 * 1024.0)
    luma = 0.2126 * albedo_u8[..., 0] + 0.7152 * albedo_u8[..., 1] + 0.0722 * albedo_u8[..., 2]
    comp = luma / 255.0 + height_mm * 0.16
    min_srgb = int(albedo_u8.min())
    print("=== Yuhuang Bastion D65 Ming Trimsheet ===")
    for k, b in sizes.items():
        print(f"  {k:28s}: {b / 1024.0:6.1f} KB")
    print(f"  Combined PNG Payload        :  {total_mb:5.3f} MB (budget < 1.500 MB) | minChannelSRGB={min_srgb}")
    if total_mb >= 1.5:
        raise RuntimeError(f"Trimsheet exceeds 1.50 MB: {total_mb:.3f} MB")

    band_stats = {}
    for label, y0, y1 in (
        ("roof_grey_tile", 0, 180),
        ("roof_green_glazed", 180, 340),
        ("timber_crimson", 340, 512),
        ("timber_xuanzi", 512, 684),
        ("bluestone_plinth", 684, 856),
        ("lattice_door", 856, 1024),
    ):
        p50, p85 = _anisotropy_p85(comp[y0 + 4 : y1 - 4, :])
        med_l = float(np.median(luma[y0:y1, :]))
        band_stats[label] = {"anisoP50": round(p50, 3), "anisoP85": round(p85, 3), "medianSRGB": round(med_l, 1)}
        print(f"  {label:20s}: aniso P50={p50:.3f}, P85={p85:.3f} | med sRGB={med_l:5.1f}")
        if p85 < 0.60:
            raise RuntimeError(f"Band {label} anisotropy P85={p85:.3f} < 0.60!")

    return {"sizesBytes": sizes, "totalMB": round(total_mb, 3), "minChannelSRGB": min_srgb, "bands": band_stats}


# ==============================================================================
# Pillow Crisp Ming Calligraphic Plaque Atlas Generator (512x768)
# ==============================================================================

def _load_cjk_font(size: int) -> ImageFont.FreeTypeFont:
    candidates = [
        ("/System/Library/Fonts/Supplemental/Songti.ttc", 0),       # Songti SC Black
        ("/System/Library/Fonts/Supplemental/Songti.ttc", 1),       # Songti SC Bold
        ("/System/Library/Fonts/Hiragino Sans GB.ttc", 2),          # W6 Bold
        ("/System/Library/Fonts/STHeiti Medium.ttc", 1),            # Heiti SC Medium
    ]
    for path, idx in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size, index=idx)
            except Exception:
                continue
    return ImageFont.load_default()


def generate_plaque_atlas(out_path: str) -> None:
    """
    Render crisp Ming imperial calligraphic plaques into a 512x768 RGB atlas:
      Top band    (rows   0..255 -> Blender V [0.675, 0.992]): 靖边楼
      Middle band (rows 256..511 -> Blender V [0.342, 0.658]): 日窥千里
      Bottom band (rows 512..767 -> Blender V [0.008, 0.325]): 玉皇阁
    All pixel colors stay above linear luma 0.035 (zero baked shadow crush under D65).
    """
    w, h = 512, 768
    img = Image.new("RGB", (w, h), (62, 72, 92))
    draw = ImageDraw.Draw(img)

    entries = [
        (0, "靖边楼", 118),
        (1, "日窥千里", 94),
        (2, "玉皇阁", 118),
    ]
    for band_idx, text, font_sz in entries:
        y0 = band_idx * 256
        # Indigo-slate lacquer field with double antique gold fret border
        draw.rectangle([0, y0, w - 1, y0 + 255], fill=(64, 74, 96))
        draw.rectangle([16, y0 + 16, w - 17, y0 + 239], outline=(196, 168, 102), width=6)
        draw.rectangle([28, y0 + 28, w - 29, y0 + 227], outline=(168, 144, 88), width=2)

        # Tiny vermilion imperial seal on left margin
        draw.rectangle([42, y0 + 96, 72, y0 + 158], fill=(162, 72, 66), outline=(196, 168, 102), width=2)

        font = _load_cjk_font(font_sz)
        bbox = draw.textbbox((0, 0), text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        tx = (w - tw) // 2 + 12
        ty = y0 + (256 - th) // 2 - bbox[1]
        # Subtle shadow offset + crisp luminous gold glyph
        draw.text((tx + 2, ty + 3), text, font=font, fill=(44, 48, 62))
        draw.text((tx, ty), text, font=font, fill=(224, 198, 128))

    img.save(out_path, format="PNG", optimize=True)


# ==============================================================================
# Main Build & Audit Pipeline
# ==============================================================================

def main() -> None:
    os.makedirs(TEX_DIR, exist_ok=True)
    os.makedirs(MODEL_DIR, exist_ok=True)

    trim_report = generate_yuhuang_trimsheet(TEX_DIR)

    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        plaque_atlas_path = tf.name

    try:
        generate_plaque_atlas(plaque_atlas_path)

        specs = [
            ("yh-main-pavilion.glb", build_yh_main_pavilion, [
                # Ground veranda 360° corridors (width >= 1.65m)
                ("ground_south_veranda", (-4.80, -5.05, 0.96), (4.80, -3.35, 2.80)),
                ("ground_north_veranda", (-4.80, 3.35, 0.96), (4.80, 5.05, 2.80)),
                ("ground_west_veranda", (-8.10, -4.80, 0.96), (-5.20, 4.80, 2.80)),
                ("ground_east_veranda_outer", (6.58, -4.80, 0.96), (8.23, 4.80, 2.80)),
                # 2nd-floor 平座游廊 North/South/West clear corridors (>= 1.25m) & East stair landing
                ("floor2_south_corridor", (-4.80, -4.45, 4.46), (4.80, -3.19, 6.40)),
                ("floor2_north_corridor", (-4.80, 3.19, 4.46), (4.80, 4.45, 6.40)),
                ("floor2_west_corridor", (-6.46, -3.10, 4.46), (-5.16, 3.10, 6.40)),
                ("floor2_east_stair_landing", (5.16, 2.75, 4.46), (6.36, 4.35, 6.40)),
            ]),
            ("yh-bell-drum-tower.glb", build_yh_bell_drum_tower, []),
            ("yh-tianwang-hall.glb", build_yh_tianwang_hall, [
                ("central_pass_through_bay", (-1.80, -3.20, 0.58), (1.80, 3.20, 3.68)),
            ]),
            ("yh-side-hall.glb", build_yh_side_hall, [
                ("front_veranda_walkway", (-4.20, -2.20, 0.54), (4.20, -1.35, 2.50)),
            ]),
            ("yh-hanging-flower-gate.glb", build_yh_hanging_flower_gate, [
                ("central_open_doorway", (-1.22, -1.40, 0.06), (1.22, 1.40, 2.91)),
            ]),
        ]

        reports: list[dict[str, object]] = []
        total_tris = 0
        total_verts = 0
        total_bytes = 0
        total_open = 0

        print(f"\n=== Yuhuang Bastion Ming Pavilions Build (Blender {bpy.app.version_string}) ===")
        for filename, builder_fn, clearance_boxes in specs:
            reset_blender_scene()
            atlas_for_model = plaque_atlas_path if filename == "yh-main-pavilion.glb" else None
            mats = create_yuhuang_materials(TEX_DIR, plaque_atlas_path=atlas_for_model)
            builder_fn(mats)

            audit = audit_scene_meshes(filename, min_crease_density=0.60)
            clearances = {}
            for label, bmin, bmax in clearance_boxes:
                clearances[label] = verify_walkable_clearance_empty(filename, bmin, bmax)

            glb_path = os.path.join(MODEL_DIR, filename)
            size_bytes = export_current_glb(glb_path)

            audit["file"] = filename
            audit["sizeBytes"] = size_bytes
            audit["sizeKB"] = round(size_bytes / 1024.0, 1)
            audit["clearanceChecks"] = clearances
            reports.append(audit)

            tris = int(audit["triangles"])
            verts = int(audit["vertices"])
            op = int(audit["totalOpenEdges"])
            total_tris += tris
            total_verts += verts
            total_bytes += size_bytes
            total_open += op

            print(
                f"  [PASS] {filename:28s} | {tris:6,d} tris | {verts:6,d} verts | "
                f"{size_bytes / 1024.0:6.1f} KB | open={op} | dims={audit['realDimsGltf']} m | "
                f"minY={audit['minYGltf']:+.4f}m | minCrease={audit['minBevelCreaseMPerM2']:.2f} | "
                f"clearances={len(clearances)} OK"
            )

        print("--------------------------------------------------------------------------------")
        print(
            f"  TOTAL PAVILIONS: {total_tris:,d} tris | {total_verts:,d} verts | "
            f"openEdges={total_open} | {total_bytes / (1024.0 * 1024.0):.2f} MB"
        )

        audit_path = os.path.join(MODEL_DIR, "pavilions-audit.json")
        with open(audit_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "blenderVersion": bpy.app.version_string,
                    "trimsheet": trim_report,
                    "totalTriangles": total_tris,
                    "totalVertices": total_verts,
                    "totalOpenEdges": total_open,
                    "totalSizeBytes": total_bytes,
                    "modules": reports,
                },
                f,
                indent=2,
            )
        print(f"  Wrote audit ledger -> {audit_path}")
    finally:
        if os.path.exists(plaque_atlas_path):
            os.remove(plaque_atlas_path)


if __name__ == "__main__":
    main()
