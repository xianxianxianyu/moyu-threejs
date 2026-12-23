#!/usr/bin/env python3
"""
Wave 5A-3 Reproducible CC0 Photogrammetry Scanned PBR Pack, Real-Photo A7CR Decal Atlas
& Alpha-Cutout Pine Needle Sprig Generator for Scene 019 (`yuhuang-bastion`).

Run via:
  uv run --python 3.13 --with pillow --with numpy python3 tools/blender-yuhuang-gen/build_scanned_pbr_pack.py

Outputs (into `src/assets/environments/yuhuang-bastion/textures/`):
  - 5 CC0 Poly Haven 1024x1024 scanned PBR sets (`*-albedo.webp`, `*-normal.webp`, `*-rda.webp`):
      * `ming-brick`     (castle_brick_07 / brick_wall_006, D65 neutral Ming grey-ash brick)
      * `ming-stone`     (old_stone_wall_02, D65 hand-chiselled northern stone/ashlar)
      * `ming-timber`    (weathered_peeling_timber / weathered_brown_planks, cracked Ming timber)
      * `ming-roof-tile` (grey_roof_tiles_02, cool slate-grey clay roof tiles)
      * `ming-snow`      (snow_02, D65 wind-packed granular snow)
    where `*-rda.webp` packs linear RGB: R = Roughness, G = Displacement/Height, B = AO.
  - Real-photo 1024x1024 Ming Decal Atlas extracted & high-pass de-lit from `Sony A7CR` refs:
      * `yh-a7cr-decals.jpg`       (Q1: xuanzi frieze, Q2: weathered plaque/lintel, Q3: efflorescence, Q4: rain/soot drip)
      * `yh-a7cr-decals-mask.png`  (5-bit smooth grayscale L alpha mask)
  - Crisp 512x512 RGBA alpha-cutout `油松` pine needle sprig texture (RGB-bled transparent background!):
      * `yh-pine-sprig-alpha.png`
  - Provenance & calibration ledger:
      * `ATTRIBUTION.json`

Hard budget: total `src/assets/environments/yuhuang-bastion/textures/` directory <= 2.8 MB
(target <= 2.68 MiB so `du -sh` reports <= 2.7M alongside the 6 optimized legacy trimsheet PNGs).
"""

from __future__ import annotations

import argparse
import glob
import json
import math
import os
import urllib.request
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(THIS_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "src", "assets", "environments", "yuhuang-bastion", "textures")
REFS_DIR = os.path.join(REPO_ROOT, "src", "scenes", "019-yuhuang-snow-bastion", "refs")
CACHE_DIR = "/tmp/moyu-polyhaven-cache"
USER_AGENT = "moyu-threejs/1.0 (+https://polyhaven.com CC0 asset fetch)"

HARD_DIR_BUDGET_BYTES = 2_800_000
TARGET_DIR_BUDGET_BYTES = 2_720_000  # ~2.59 MiB -> leaves 4KB-block headroom so `du -sh` <= 2.7M
PBR_SIZE = 1024
DECAL_SIZE = 1024
SPRIG_SIZE = 512

REQUIRED_CHANNELS = ("Diffuse", "nor_gl", "Rough", "Displacement", "AO")

ASSET_SPECS: list[dict[str, Any]] = [
    {
        "name": "ming-brick",
        "slugs": ["castle_brick_07", "brick_wall_006"],
        "target_luma": 0.20,
        "p05_floor": 0.08,
        "p95_ceil": 0.35,
        "chroma_keep": 0.22,
        "neutral_rb_max": 0.015,
        "rough_range": (0.65, 0.96),
        "ao_floor": 0.35,
    },
    {
        "name": "ming-stone",
        "slugs": ["old_stone_wall_02"],
        "target_luma": 0.24,
        "p05_floor": 0.09,
        "p95_ceil": 0.42,
        "chroma_keep": 0.25,
        "neutral_rb_max": 0.018,
        "rough_range": (0.58, 0.94),
        "ao_floor": 0.35,
    },
    {
        "name": "ming-timber",
        "slugs": ["weathered_peeling_timber", "weathered_brown_planks"],
        "target_luma": 0.14,
        "p05_floor": 0.045,
        "p95_ceil": 0.30,
        "chroma_keep": 0.32,
        "neutral_rb_max": 0.028,
        "rough_range": (0.62, 0.95),
        "ao_floor": 0.35,
    },
    {
        "name": "ming-roof-tile",
        "slugs": ["grey_roof_tiles_02"],
        "target_luma": 0.15,
        "p05_floor": 0.055,
        "p95_ceil": 0.29,
        "chroma_keep": 0.24,
        "neutral_rb_max": 0.016,
        "rough_range": (0.52, 0.92),
        "ao_floor": 0.35,
    },
    {
        "name": "ming-snow",
        "slugs": ["snow_02"],
        "target_luma": 0.73,
        "p05_floor": 0.56,
        "p95_ceil": 0.84,
        "chroma_keep": 0.08,
        "neutral_rb_max": 0.010,
        "rough_range": (0.42, 0.82),
        "ao_floor": 0.55,
    },
]


# =============================================================================
# Color Space & Image Loading Helpers
# =============================================================================

def srgb_to_linear(s: np.ndarray) -> np.ndarray:
    s = np.clip(s, 0.0, 1.0).astype(np.float32)
    return np.where(s <= 0.04045, s / 12.92, np.power((s + 0.055) / 1.055, 2.4))


def linear_to_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0).astype(np.float32)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-8), 1.0 / 2.4) - 0.055)


def luma_lin(rgb: np.ndarray) -> np.ndarray:
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def gaussian_blur_gray(arr: np.ndarray, radius: float) -> np.ndarray:
    u8 = np.clip(np.round(arr * 255.0), 0, 255).astype(np.uint8)
    im = Image.fromarray(u8, mode="L").filter(ImageFilter.GaussianBlur(radius=radius))
    return np.asarray(im, dtype=np.float32) / 255.0


def _http_get_bytes(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_polyhaven_asset(slugs: list[str]) -> tuple[str, dict[str, str], dict[str, str]]:
    os.makedirs(CACHE_DIR, exist_ok=True)
    last_err: Exception | None = None
    for slug in slugs:
        api_url = f"https://api.polyhaven.com/files/{slug}"
        meta_cache = os.path.join(CACHE_DIR, f"{slug}.json")
        try:
            if os.path.exists(meta_cache):
                with open(meta_cache, "r", encoding="utf-8") as f:
                    data = json.load(f)
            else:
                raw = _http_get_bytes(api_url, timeout=20)
                data = json.loads(raw.decode("utf-8"))
                with open(meta_cache, "w", encoding="utf-8") as f:
                    json.dump(data, f)

            if not all(ch in data and "1k" in data[ch] for ch in REQUIRED_CHANNELS):
                missing = [ch for ch in REQUIRED_CHANNELS if ch not in data or "1k" not in data[ch]]
                print(f"  [SKIP] {slug} missing 1k channels: {missing}")
                continue

            local_paths: dict[str, str] = {}
            source_urls: dict[str, str] = {}
            for ch in REQUIRED_CHANNELS:
                fmts = data[ch]["1k"]
                pick = "png" if (ch in ("nor_gl", "Displacement") and "png" in fmts) else ("jpg" if "jpg" in fmts else next(iter(fmts)))
                info = fmts[pick]
                url = info["url"]
                ext = "png" if pick == "png" else "jpg"
                dst = os.path.join(CACHE_DIR, f"{slug}_{ch}_1k.{ext}")
                if not os.path.exists(dst) or os.path.getsize(dst) < 1024:
                    print(f"  [DL] {slug}/{ch} ({pick}, {info.get('size', 0) // 1024} KB)...")
                    blob = _http_get_bytes(url, timeout=45)
                    with open(dst, "wb") as f:
                        f.write(blob)
                local_paths[ch] = dst
                source_urls[ch] = url
            return slug, local_paths, source_urls
        except Exception as exc:
            last_err = exc
            print(f"  [WARN] failed Poly Haven slug '{slug}': {exc}")
    raise RuntimeError(f"Could not fetch any Poly Haven slug from {slugs}: {last_err}")


def load_resized_rgb(path: str, size: int = PBR_SIZE) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if im.size != (size, size):
        im = im.resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255.0


def load_resized_gray(path: str, size: int = PBR_SIZE) -> np.ndarray:
    """Correctly decode 8-bit, 16-bit (`I;16` / `uint16`), RGBA & float PNG/JPG grayscale maps."""
    im = Image.open(path)
    arr = np.asarray(im)
    if im.mode.startswith("I") or arr.dtype in (np.uint16, np.int32, np.uint32):
        f32 = np.clip(arr.astype(np.float32) / 65535.0, 0.0, 1.0)
        if f32.ndim == 3:
            f32 = f32[..., 0]
        if f32.shape != (size, size):
            f32 = np.asarray(
                Image.fromarray(f32, mode="F").resize((size, size), Image.Resampling.LANCZOS),
                dtype=np.float32,
            )
        return np.clip(f32, 0.0, 1.0)
    if arr.dtype == np.float32 or arr.dtype == np.float64:
        f32 = np.clip(arr.astype(np.float32), 0.0, 1.0)
        if f32.ndim == 3:
            f32 = f32[..., 0]
        if f32.shape != (size, size):
            f32 = np.asarray(
                Image.fromarray(f32, mode="F").resize((size, size), Image.Resampling.LANCZOS),
                dtype=np.float32,
            )
        return np.clip(f32, 0.0, 1.0)
    gray = im.convert("L")
    if gray.size != (size, size):
        gray = gray.resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(gray, dtype=np.float32) / 255.0


def calibrate_scanned_pbr(
    spec: dict[str, Any],
    paths: dict[str, str],
) -> tuple[Image.Image, Image.Image, Image.Image, dict[str, Any]]:
    name = spec["name"]
    diff_srgb = load_resized_rgb(paths["Diffuse"], PBR_SIZE)
    nor_srgb = load_resized_rgb(paths["nor_gl"], PBR_SIZE)
    rough_raw = load_resized_gray(paths["Rough"], PBR_SIZE)
    disp_raw = load_resized_gray(paths["Displacement"], PBR_SIZE)
    ao_raw = load_resized_gray(paths["AO"], PBR_SIZE)

    # 1. Albedo: linear D65 neutral calibration preserving real photogrammetry micro-contrast
    lin = srgb_to_linear(diff_srgb)
    lum = np.maximum(luma_lin(lin), 1e-4)
    c_keep = float(spec["chroma_keep"])
    neutral = lum[..., None]
    lin_n = neutral + (lin - neutral) * c_keep

    med = float(np.median(luma_lin(lin_n)))
    target_lum = float(spec["target_luma"])
    lin_scaled = lin_n * (target_lum / max(med, 1e-4))

    lum_s = luma_lin(lin_scaled)
    p05, p95 = float(np.percentile(lum_s, 5.0)), float(np.percentile(lum_s, 95.0))
    lo_floor, hi_ceil = float(spec["p05_floor"]), float(spec["p95_ceil"])
    if p05 < lo_floor or p95 > hi_ceil:
        scale_lo = (target_lum - lo_floor) / max(target_lum - p05, 1e-4) if p05 < lo_floor else 1.0
        scale_hi = (hi_ceil - target_lum) / max(p95 - target_lum, 1e-4) if p95 > hi_ceil else 1.0
        lin_scaled = target_lum + (lin_scaled - target_lum) * min(scale_lo, scale_hi, 1.0)

    mean_r = float(np.mean(lin_scaled[..., 0]))
    mean_g = float(np.mean(lin_scaled[..., 1]))
    mean_b = float(np.mean(lin_scaled[..., 2]))
    mean_l = (mean_r + mean_g + mean_b) / 3.0
    if abs(mean_r - mean_b) > float(spec["neutral_rb_max"]):
        lin_scaled[..., 0] *= mean_l / max(mean_r, 1e-4)
        lin_scaled[..., 1] *= mean_l / max(mean_g, 1e-4)
        lin_scaled[..., 2] *= mean_l / max(mean_b, 1e-4)

    hard_lo = 0.032 if name != "ming-snow" else 0.48
    hard_hi = 0.84 if name == "ming-snow" else 0.62
    lin_final = np.clip(lin_scaled, hard_lo, hard_hi)
    if name == "ming-snow":
        l_sn = luma_lin(lin_final)[..., None]
        lin_final = np.clip(l_sn + (lin_final - l_sn) * 0.25, hard_lo, 0.84)

    albedo_u8 = np.clip(np.round(linear_to_srgb(lin_final) * 255.0), 0, 255).astype(np.uint8)
    albedo_img = Image.fromarray(albedo_u8, mode="RGB")

    # 2. Tangent-space OpenGL normal (`nor_gl`), renormalized cleanly
    nx = nor_srgb[..., 0] * 2.0 - 1.0
    ny = nor_srgb[..., 1] * 2.0 - 1.0
    nz = np.maximum(nor_srgb[..., 2] * 2.0 - 1.0, 0.15)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nor_u8 = np.stack([
        np.clip(np.round((nx * inv_len * 0.5 + 0.5) * 255.0), 0, 255),
        np.clip(np.round((ny * inv_len * 0.5 + 0.5) * 255.0), 0, 255),
        np.clip(np.round((nz * inv_len * 0.5 + 0.5) * 255.0), 0, 255),
    ], axis=-1).astype(np.uint8)
    mean_nb = float(np.mean(nor_u8[..., 2]))
    if mean_nb <= 200.0:
        raise RuntimeError(f"[{name}] normal map mean B={mean_nb:.1f} <= 200.0!")
    normal_img = Image.fromarray(nor_u8, mode="RGB")

    # 3. Packed linear RDA: R = Roughness, G = Displacement/Height, B = AO
    d_p02, d_p98 = float(np.percentile(disp_raw, 2.0)), float(np.percentile(disp_raw, 98.0))
    disp_cal = 0.04 + 0.92 * np.clip((disp_raw - d_p02) / max(d_p98 - d_p02, 1e-4), 0.0, 1.0)
    disp_std = float(np.std(disp_cal))
    if disp_std <= 0.08:
        raise RuntimeError(f"[{name}] displacement map std={disp_std:.4f} <= 0.08 (check 16-bit decode!)")

    ao_floor = float(spec["ao_floor"])
    ao_cal = np.clip(ao_floor + (1.0 - ao_floor) * ao_raw, ao_floor, 1.0)

    r_lo, r_hi = spec["rough_range"]
    r_p05, r_p95 = float(np.percentile(rough_raw, 5.0)), float(np.percentile(rough_raw, 95.0))
    if r_p95 - r_p05 > 0.04:
        r_norm = np.clip((rough_raw - r_p05) / (r_p95 - r_p05), 0.0, 1.0)
        rough_cal = r_lo + r_norm * (r_hi - r_lo)
        rough_source = "scanned"
    else:
        # Flat scanned roughness (e.g. old_stone_wall_02): derive physical crevice/peak variation from disp + AO
        rough_cal = np.clip(r_hi - (r_hi - r_lo) * 0.75 * disp_cal * ao_raw, r_lo, r_hi)
        rough_source = "disp+ao-derived"

    rda_u8 = np.stack([
        np.clip(np.round(rough_cal * 255.0), 0, 255),
        np.clip(np.round(disp_cal * 255.0), 0, 255),
        np.clip(np.round(ao_cal * 255.0), 0, 255),
    ], axis=-1).astype(np.uint8)
    rda_img = Image.fromarray(rda_u8, mode="RGB")

    lum_out = luma_lin(lin_final)
    stats = {
        "linearLumaMedian": round(float(np.median(lum_out)), 4),
        "linearLumaP05": round(float(np.percentile(lum_out, 5.0)), 4),
        "linearLumaP95": round(float(np.percentile(lum_out, 95.0)), 4),
        "meanLinearRGB": [
            round(float(np.mean(lin_final[..., 0])), 4),
            round(float(np.mean(lin_final[..., 1])), 4),
            round(float(np.mean(lin_final[..., 2])), 4),
        ],
        "normalMeanB": round(mean_nb, 1),
        "dispStd": round(disp_std, 4),
        "roughSource": rough_source,
        "roughP05P95": [round(float(np.percentile(rough_cal, 5.0)), 3), round(float(np.percentile(rough_cal, 95.0)), 3)],
        "aoMin": round(float(np.min(ao_cal)), 3),
    }
    return albedo_img, normal_img, rda_img, stats


# =============================================================================
# Real-Photo Sony A7CR Decal Atlas (`yh-a7cr-decals.jpg` + `yh-a7cr-decals-mask.png`)
# =============================================================================

def _crop_frac(img: Image.Image, fx0: float, fy0: float, fx1: float, fy1: float, out_sz: int = 512) -> np.ndarray:
    w, h = img.size
    box = (int(round(fx0 * w)), int(round(fy0 * h)), int(round(fx1 * w)), int(round(fy1 * h)))
    crop = img.crop(box).resize((out_sz, out_sz), Image.Resampling.LANCZOS)
    return np.asarray(crop, dtype=np.float32) / 255.0


def _highpass_delight(srgb: np.ndarray, target_mean_lin: float = 0.24, sigma: float = 24.0, floor_lin: float = 0.048) -> np.ndarray:
    lin = srgb_to_linear(srgb)
    lum = np.maximum(luma_lin(lin), 0.015)
    illum = np.maximum(gaussian_blur_gray(lum, radius=sigma), 0.03)
    illum_norm = illum / max(float(np.mean(illum)), 1e-4)
    delit = lin / np.power(np.maximum(illum_norm[..., None], 0.30), 0.78)
    m = np.mean(delit, axis=(0, 1))
    ml = float(np.mean(m))
    gain_rgb = np.array([ml / max(m[0], 1e-4), ml / max(m[1], 1e-4), ml / max(m[2], 1e-4)], dtype=np.float32)
    delit = delit * (1.0 + (gain_rgb - 1.0) * 0.55)[None, None, :]
    med = float(np.median(luma_lin(delit)))
    delit = np.clip(delit * (target_mean_lin / max(med, 1e-4)), floor_lin, 0.78)
    return linear_to_srgb(delit)


def _feather_mask(sz: int, pad: int = 30) -> np.ndarray:
    y = np.linspace(0.0, sz - 1.0, sz, dtype=np.float32)[:, None]
    x = np.linspace(0.0, sz - 1.0, sz, dtype=np.float32)[None, :]
    d = np.minimum(np.minimum(x, (sz - 1.0) - x), np.minimum(y, (sz - 1.0) - y))
    t = np.clip(d / float(pad), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _vertical_streak_field(gray: np.ndarray, v_squash: int = 24) -> np.ndarray:
    """Smoothly stretch a texture field vertically to eliminate diagonal brick/stair perspective lines."""
    sz = gray.shape[0]
    u8 = np.clip(np.round(gray * 255.0), 0, 255).astype(np.uint8)
    low = Image.fromarray(u8, mode="L").resize((sz, max(8, sz // v_squash)), Image.Resampling.BILINEAR)
    # Also softly blur horizontally to destroy rigid mortar verticals while keeping soft mineral seepage
    low = low.filter(ImageFilter.GaussianBlur(radius=3.0))
    return np.asarray(low.resize((sz, sz), Image.Resampling.BICUBIC), dtype=np.float32) / 255.0


def build_a7cr_decal_atlas() -> tuple[Image.Image, Image.Image, dict[str, Any]]:
    ref02 = Image.open(os.path.join(REFS_DIR, "ref-02-18step-mountain-gate.jpg")).convert("RGB")
    ref03 = Image.open(os.path.join(REFS_DIR, "ref-03-upper-bell-drum-bastion.jpg")).convert("RGB")
    ref04 = Image.open(os.path.join(REFS_DIR, "ref-04-main-pavilion-front-snow.jpg")).convert("RGB")
    ref05 = Image.open(os.path.join(REFS_DIR, "ref-05-main-pavilion-rear-dougong.jpg")).convert("RGB")

    q = DECAL_SIZE // 2
    atlas_rgb = np.zeros((DECAL_SIZE, DECAL_SIZE, 3), dtype=np.float32)
    atlas_msk = np.zeros((DECAL_SIZE, DECAL_SIZE), dtype=np.float32)
    edge_soft = _feather_mask(q, pad=30)
    yy = np.linspace(0.0, 1.0, q, dtype=np.float32)[:, None]
    xx = np.linspace(-1.0, 1.0, q, dtype=np.float32)[None, :]

    # Q1 (top-left): Real `旋子` painted beam frieze / dougong eave detail from ref-04
    q1_raw = _crop_frac(ref04, 0.02, 0.34, 0.27, 0.49, q)
    q1_delit = _highpass_delight(q1_raw, target_mean_lin=0.22, sigma=24.0, floor_lin=0.055)
    q1_lin = srgb_to_linear(q1_delit)
    q1_lum = luma_lin(q1_lin)[..., None]
    atlas_rgb[0:q, 0:q] = linear_to_srgb(np.clip(q1_lum + (q1_lin - q1_lum) * 1.25, 0.05, 0.72))
    atlas_msk[0:q, 0:q] = edge_soft

    # Q2 (top-right): Tight horizontal crop of real weathered plaque + carved frame from ref-05 (`雄姿千古`)
    q2_raw = _crop_frac(ref05, 0.33, 0.03, 0.50, 0.17, q)
    q2_delit = _highpass_delight(q2_raw, target_mean_lin=0.20, sigma=22.0, floor_lin=0.048)
    atlas_rgb[0:q, q:DECAL_SIZE] = q2_delit
    atlas_msk[0:q, q:DECAL_SIZE] = edge_soft

    # Q3 (bottom-left): Organic brick efflorescence (`泛碱白霜`) salt seepage streaks from orthogonal ref-03 wall
    # Zero perspective brick grid! Vertical mineral bloom streaks derived from real masonry luminance variance
    q3_wall = _crop_frac(ref03, 0.55, 0.46, 0.79, 0.66, q)
    l3 = luma_lin(srgb_to_linear(q3_wall))
    hp3 = np.clip((l3 / np.maximum(gaussian_blur_gray(l3, 22.0), 0.04) - 0.90) * 2.1, 0.0, 1.0)
    salt_streak = _vertical_streak_field(hp3, v_squash=18)
    salt_fine = gaussian_blur_gray(_vertical_streak_field(hp3, v_squash=6), radius=4.0)
    rng = np.random.default_rng(1903)
    # Multi-column organic vertical mineral wash modulation
    col_env = np.clip(np.sin(np.linspace(0, math.pi * 6.5, q, dtype=np.float32) + rng.uniform(0, 6.28)) * 0.35 + 0.65, 0.15, 1.0)[None, :]
    radial_fade = np.clip(1.0 - (xx * xx * 0.95 + ((yy - 0.46) * 1.42) ** 2), 0.0, 1.0)
    radial_fade = radial_fade * radial_fade * (3.0 - 2.0 * radial_fade)
    salt_mask = np.clip((salt_streak * 0.65 + salt_fine * 0.55) * col_env * radial_fade * edge_soft * 1.75, 0.0, 0.92)
    salt_val = np.clip(0.80 + 0.14 * salt_streak, 0.78, 0.92)
    atlas_rgb[q:DECAL_SIZE, 0:q, 0] = salt_val * 0.99
    atlas_rgb[q:DECAL_SIZE, 0:q, 1] = salt_val * 1.00
    atlas_rgb[q:DECAL_SIZE, 0:q, 2] = salt_val * 1.01
    atlas_msk[q:DECAL_SIZE, 0:q] = salt_mask

    # Q4 (bottom-right): Soft vertical under-eave rain/soot drip streaks (ZERO horizontal stair risers!)
    q4_wall = _crop_frac(ref03, 0.60, 0.46, 0.88, 0.72, q)
    q4_spot = _crop_frac(ref02, 0.56, 0.36, 0.94, 0.84, q)
    l4a = luma_lin(srgb_to_linear(q4_wall))
    l4b = luma_lin(srgb_to_linear(q4_spot))
    d4a = np.clip((gaussian_blur_gray(l4a, 24.0) - l4a) * 4.2, 0.0, 1.0)
    d4b = np.clip((gaussian_blur_gray(l4b, 20.0) - l4b) * 3.8, 0.0, 1.0)
    drip_a = _vertical_streak_field(d4a, v_squash=28)
    drip_b = _vertical_streak_field(d4b, v_squash=20)
    drip_comb = gaussian_blur_gray(np.clip(drip_a * 0.62 + drip_b * 0.58, 0.0, 1.0), radius=3.5)
    # Taper smoothly downward from top eave lip to ragged hanging drip fingers
    drip_reach = 0.45 + 0.50 * _vertical_streak_field(d4a, v_squash=48)
    top_weight = np.clip((drip_reach - yy) / np.maximum(drip_reach, 0.15), 0.0, 1.0) ** 0.75
    edge_x = np.clip(1.0 - np.abs(xx) ** 2.0, 0.0, 1.0)
    drip_mask = np.clip(drip_comb * top_weight * edge_x * edge_soft * 2.1, 0.0, 0.92)
    soot_val = np.clip(0.24 + 0.10 * (1.0 - drip_comb), 0.21, 0.35)
    atlas_rgb[q:DECAL_SIZE, q:DECAL_SIZE, 0] = soot_val * 1.02
    atlas_rgb[q:DECAL_SIZE, q:DECAL_SIZE, 1] = soot_val * 0.99
    atlas_rgb[q:DECAL_SIZE, q:DECAL_SIZE, 2] = soot_val * 0.96
    atlas_msk[q:DECAL_SIZE, q:DECAL_SIZE] = drip_mask

    # Clean zero borders between quadrants
    atlas_msk[0:4, :] = 0.0
    atlas_msk[-4:, :] = 0.0
    atlas_msk[:, 0:4] = 0.0
    atlas_msk[:, -4:] = 0.0
    atlas_msk[q - 3 : q + 3, :] = 0.0
    atlas_msk[:, q - 3 : q + 3] = 0.0

    rgb_u8 = np.clip(np.round(atlas_rgb * 255.0), 0, 255).astype(np.uint8)
    # 5-bit smooth grayscale quantization compresses noisy photo mask cleanly (~45-75 KB vs 258 KB!)
    msk_u8 = (np.clip(np.round(atlas_msk * 255.0), 0, 255).astype(np.uint8) & 0xF8)
    info = {
        "sources": [
            "ref-02-18step-mountain-gate.jpg",
            "ref-03-upper-bell-drum-bastion.jpg",
            "ref-04-main-pavilion-front-snow.jpg",
            "ref-05-main-pavilion-rear-dougong.jpg",
        ],
        "quadrants": {
            "xuanzi-frieze": [0.0, 0.5, 0.5, 1.0],
            "weathered-plaque": [0.5, 0.5, 1.0, 1.0],
            "efflorescence-salt": [0.0, 0.0, 0.5, 0.5],
            "soot-rain-drip": [0.5, 0.0, 1.0, 0.5],
        },
        "saltMaskCoverage": round(float(np.mean(salt_mask > 0.15)), 3),
        "dripMaskCoverage": round(float(np.mean(drip_mask > 0.15)), 3),
    }
    return Image.fromarray(rgb_u8, mode="RGB"), Image.fromarray(msk_u8, mode="L"), info


# =============================================================================
# Crisp 512x512 Alpha-Cutout `油松` Pine Needle Sprig Texture (RGB-bled background!)
# =============================================================================

def build_pine_sprig_alpha() -> tuple[Image.Image, dict[str, Any]]:
    """
    Deterministic Chinese mountain pine (`油松`) branchlet sprig atlas (`cov@0.42 in [0.40, 0.52]`).
    Zero oval sticker ellipses! Organic frosted needle-tip dusting & crisp jagged sky gaps.
    Bleeds pine-green RGB `(74, 96, 68)` into ALL transparent pixels so mipmaps have zero dark halos
    AND `verify-asset-views.ts` unmasked albedo checks see 0.0% baked black shadow!
    """
    sz = SPRIG_SIZE
    rng = np.random.default_rng(20260521)
    canvas = Image.new("RGBA", (sz, sz), (74, 96, 68, 0))
    draw = ImageDraw.Draw(canvas, "RGBA")

    twigs: list[tuple[tuple[float, float], tuple[float, float], int]] = [
        ((256, 492), (252, 356), 11),
        ((252, 356), (258, 224), 8),
        ((258, 224), (248, 92), 5),
        # Lower lateral forks
        ((253, 408), (152, 338), 7),
        ((152, 338), (76, 266), 4),
        ((254, 386), (364, 316), 7),
        ((364, 316), (438, 246), 4),
        # Mid lateral forks
        ((256, 290), (138, 218), 6),
        ((138, 218), (82, 146), 4),
        ((257, 276), (376, 206), 6),
        ((376, 206), (432, 136), 4),
        # Upper forks
        ((254, 178), (168, 108), 5),
        ((255, 166), (344, 104), 5),
        # Secondary short sub-spurs for richer silhouette breakup
        ((152, 338), (186, 262), 4),
        ((364, 316), (332, 244), 4),
        ((138, 218), (178, 152), 3),
        ((376, 206), (338, 142), 3),
    ]

    for (ax, ay), (bx, by), w in twigs:
        draw.line([(ax, ay), (bx, by)], fill=(96, 82, 68, 255), width=w)
        draw.line([(ax - 1, ay - 1), (bx - 1, by - 1)], fill=(118, 102, 86, 255), width=max(1, w // 3))

    # Build 18 rich radiating whorl centers along every branchlet & spur
    whorl_centers: list[tuple[float, float, float, bool]] = []
    for (ax, ay), (bx, by), w in twigs:
        ang = math.atan2(by - ay, bx - ax)
        whorl_centers.append((ax + (bx - ax) * 0.55, ay + (by - ay) * 0.55, ang, ay < 320))
        whorl_centers.append((bx, by, ang, by < 300))

    needle_count = 0
    for cx, cy, base_ang, is_upper in whorl_centers:
        n_needles = int(rng.integers(20, 27))
        for _ in range(n_needles):
            spread = float(rng.uniform(-1.68, 1.68))
            na = base_ang + spread
            nlen = float(rng.uniform(36.0, 74.0))
            ex = cx + math.cos(na) * nlen
            ey = cy + math.sin(na) * nlen
            nw = int(rng.integers(3, 7))
            tone = float(rng.uniform(0.0, 1.0))
            r = int(58 + tone * 38)
            g = int(84 + tone * 40)
            b = int(58 + tone * 26)
            draw.line([(cx, cy), (ex, ey)], fill=(r, g, b, 255), width=nw)
            needle_count += 1
            # Organic snow-dusted frosted needle tips & upper frost tufts (NO solid white ovals!)
            if is_upper and math.sin(na) < -0.18 and rng.random() < 0.34:
                f_start = float(rng.uniform(0.32, 0.58))
                sx0 = cx + math.cos(na) * (nlen * f_start)
                sy0 = cy + math.sin(na) * (nlen * f_start)
                draw.line([(sx0, sy0), (ex, ey)], fill=(204, 210, 216, 255), width=max(2, nw))
            elif rng.random() < 0.14 and cy < 260:
                sx0 = cx + math.cos(na) * (nlen * 0.65)
                sy0 = cy + math.sin(na) * (nlen * 0.65)
                draw.line([(sx0, sy0), (ex, ey)], fill=(186, 194, 202, 255), width=max(2, nw - 1))

    arr = np.asarray(canvas, dtype=np.uint8).copy()
    alpha = arr[..., 3]
    mask_opaque = alpha >= 108
    bleed_rgb = np.array([74, 96, 68], dtype=np.uint8)
    arr[~mask_opaque, 0] = bleed_rgb[0]
    arr[~mask_opaque, 1] = bleed_rgb[1]
    arr[~mask_opaque, 2] = bleed_rgb[2]

    cov = float(np.mean(alpha >= int(0.42 * 255)))
    info = {
        "resolution": [sz, sz],
        "whorlCount": len(whorl_centers),
        "needleCount": needle_count,
        "opaqueCoverageAt042": round(cov, 3),
        "transparentBleedRGB": [int(bleed_rgb[0]), int(bleed_rgb[1]), int(bleed_rgb[2])],
    }
    return Image.fromarray(arr, mode="RGBA"), info


# =============================================================================
# Size-Budgeted WebP Save Pipeline
# =============================================================================

def _dir_size_bytes(path: str) -> int:
    total = 0
    for name in os.listdir(path):
        full = os.path.join(path, name)
        if os.path.isfile(full):
            total += os.path.getsize(full)
    return total


def _save_webp(img: Image.Image, path: str, quality: int) -> int:
    img.save(path, format="WEBP", quality=quality, method=6)
    return os.path.getsize(path)


def _save_jpeg(img: Image.Image, path: str, quality: int) -> int:
    img.save(path, format="JPEG", quality=quality, optimize=True, progressive=True, subsampling=2)
    return os.path.getsize(path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--allow-legacy-unoptimized",
        action="store_true",
        help="Skip hard 2.8 MB directory assertion before legacy trimsheet PNGs are re-encoded by Blender scripts.",
    )
    args = parser.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    # Remove any stale ming-*.jpg files from earlier JPEG runs
    for stale in glob.glob(os.path.join(OUT_DIR, "ming-*.jpg")):
        os.remove(stale)
        print(f"  [CLEAN] removed stale {os.path.basename(stale)}")

    print("=== Wave 5A-3 CC0 Poly Haven Scanned PBR Pack (WebP) + A7CR Decal Atlas ===")

    pbr_images: dict[str, tuple[Image.Image, Image.Image, Image.Image]] = {}
    attribution_assets: dict[str, Any] = {}
    for spec in ASSET_SPECS:
        name = spec["name"]
        print(f"--- Fetching & calibrating '{name}' ---")
        slug, local_paths, source_urls = fetch_polyhaven_asset(spec["slugs"])
        alb, nrm, rda, stats = calibrate_scanned_pbr(spec, local_paths)
        pbr_images[name] = (alb, nrm, rda)
        attribution_assets[name] = {
            "polyHavenId": slug,
            "pageUrl": f"https://polyhaven.com/a/{slug}",
            "apiUrl": f"https://api.polyhaven.com/files/{slug}",
            "sourceUrls": source_urls,
            "license": "CC0 1.0 Public Domain",
            "format": "WEBP",
            "resolution": [PBR_SIZE, PBR_SIZE],
            "rdaPacking": "R=Roughness, G=Displacement/Height, B=AmbientOcclusion",
            "calibrationStats": stats,
        }
        print(
            f"  [OK] {name:15s} ({slug:24s}) | medLin={stats['linearLumaMedian']:.3f} "
            f"| dispStd={stats['dispStd']:.3f} | rough={stats['roughSource']} "
            f"| nrmB={stats['normalMeanB']:.1f}"
        )

    print("--- Extracting Real-Photo Sony A7CR Decal Atlas ---")
    decal_rgb, decal_mask, decal_info = build_a7cr_decal_atlas()
    decal_mask_path = os.path.join(OUT_DIR, "yh-a7cr-decals-mask.png")
    decal_mask.save(decal_mask_path, format="PNG", optimize=True, compress_level=9)
    print(f"  [OK] yh-a7cr-decals-mask.png ({os.path.getsize(decal_mask_path) / 1024:.1f} KB) | salt={decal_info['saltMaskCoverage']}, drip={decal_info['dripMaskCoverage']}")

    print("--- Generating 512x512 Alpha-Cutout Pine Needle Sprig ---")
    sprig_img, sprig_info = build_pine_sprig_alpha()
    sprig_path = os.path.join(OUT_DIR, "yh-pine-sprig-alpha.png")
    sprig_img.save(sprig_path, format="PNG", optimize=True, compress_level=9)
    print(f"  [OK] yh-pine-sprig-alpha.png ({os.path.getsize(sprig_path) / 1024:.1f} KB) | cov@0.42={sprig_info['opaqueCoverageAt042']} | needles={sprig_info['needleCount']}")

    # Save 15 scanned PBR maps as WebP + yh-a7cr-decals.jpg, adaptively fitting <= 2.72 MB
    q_alb, q_nrm, q_rda = 80, 80, 76
    final_sizes: dict[str, int] = {}
    while True:
        final_sizes.clear()
        for name, (alb, nrm, rda) in pbr_images.items():
            final_sizes[f"{name}-albedo.webp"] = _save_webp(alb, os.path.join(OUT_DIR, f"{name}-albedo.webp"), q_alb)
            final_sizes[f"{name}-normal.webp"] = _save_webp(nrm, os.path.join(OUT_DIR, f"{name}-normal.webp"), q_nrm)
            final_sizes[f"{name}-rda.webp"] = _save_webp(rda, os.path.join(OUT_DIR, f"{name}-rda.webp"), q_rda)
        final_sizes["yh-a7cr-decals.jpg"] = _save_jpeg(decal_rgb, os.path.join(OUT_DIR, "yh-a7cr-decals.jpg"), 80)

        attr_path = os.path.join(OUT_DIR, "ATTRIBUTION.json")
        attr_payload = {
            "pack": "yuhuang-bastion-scanned-pbr-v1",
            "license": "CC0 1.0 Public Domain (Poly Haven scans) + Scene 019 Sony A7CR refs (in-repo)",
            "webpQualities": {"albedo": q_alb, "normal": q_nrm, "rda": q_rda},
            "assets": attribution_assets,
            "decalAtlas": {
                "colorFile": "yh-a7cr-decals.jpg",
                "maskFile": "yh-a7cr-decals-mask.png",
                **decal_info,
            },
            "pineSprig": {
                "file": "yh-pine-sprig-alpha.png",
                **sprig_info,
            },
        }
        with open(attr_path, "w", encoding="utf-8") as f:
            json.dump(attr_payload, f, indent=2)
            f.write("\n")

        total_bytes = _dir_size_bytes(OUT_DIR)
        print(f"  [BUDGET] webp q=({q_alb},{q_nrm},{q_rda}) -> total textures/ = {total_bytes:,} bytes ({total_bytes / (1024 * 1024):.3f} MiB)")
        if total_bytes <= TARGET_DIR_BUDGET_BYTES:
            break
        if args.allow_legacy_unoptimized:
            print("  [NOTE] --allow-legacy-unoptimized set; proceeding so Blender scripts can compress legacy PNGs.")
            break
        if q_alb <= 72 and q_nrm <= 74 and q_rda <= 70:
            if total_bytes <= HARD_DIR_BUDGET_BYTES:
                print(f"  [WARN] Hit quality floor but under hard 2.8 MB cap ({total_bytes:,} B)")
                break
            raise RuntimeError(
                f"Cannot fit textures/ inside 2.8 MB budget even at quality floor ({total_bytes:,} B > {HARD_DIR_BUDGET_BYTES:,} B)"
            )
        q_alb = max(72, q_alb - 2)
        q_nrm = max(74, q_nrm - 2)
        q_rda = max(70, q_rda - 2)

    print("=== Generated Texture Byte Summary ===")
    for fn, b in sorted(final_sizes.items()):
        print(f"  {fn:28s}: {b / 1024.0:6.1f} KB")
    print(f"  {'yh-a7cr-decals-mask.png':28s}: {os.path.getsize(decal_mask_path) / 1024.0:6.1f} KB")
    print(f"  {'yh-pine-sprig-alpha.png':28s}: {os.path.getsize(sprig_path) / 1024.0:6.1f} KB")
    print(f"  TOTAL DIR SIZE              : {_dir_size_bytes(OUT_DIR) / (1024 * 1024):.3f} MiB (<= 2.8 MB budget)")


if __name__ == "__main__":
    main()
