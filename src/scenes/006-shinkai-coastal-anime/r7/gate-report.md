# `006-shinkai-coastal-anime` — R7 Final Gate Report & Dual-Backend Benchmark (Post 3-Worker Craft Integration)

**Style Profile**: `anime-painterly` (`src/design-system/styles/anime-painterly.json`) + `cross-style-transforms.json`  
**Deliverable**: `dist-showcase/shinkai-coastal-anime-7r.html` (`1.16 MB`, zero external network requests)  
**L2 Promotion**: `12/12` `anime6r/*` TSL recipes → `lookdev.status: "verified"`; `8/8` `anime6r/*` modular assets → `status: "promoted"` (verified via `npm run promote -- --check`).  
**Integrated Craft Passes**: `craft-anime-clouds` (`PainterlyCloudSky` single-draw shader cumulonimbus + sleek double rainbow + gulls), `craft-anime-surfaces` (100% instanced 7-lobe Ghibli/Shinkai foliage, razor-sharp wet meniscus puddles, warm apricot brushwork, painterly turquoise ocean, `cross-style-transforms.json`), `craft-anime-architecture` (staggered coastal terraces, 3-blade AC units with curved copper pipes, guy-wired utility mast & service drops, 108-house dense pitched-roof distant coastal village).

---

## 1. Round-by-Round Machine Gates (`R1` → `R7`)

| Round | Stage | Gate Result | Key Measured Evidence |
|---|---|---|---|
| **R1** | Whitebox & Scale | **6/6 PASS** | Inventory `100%` (37/37), Contact `0` floating (`maxAbsDyM = 0.000 m`), Clipping `0`, `cameraClear = 0`, `voidRays = 0`, `heroSkyFrac = 0.34` |
| **R2** | Silhouette & Color Blockout | **8/8 PASS** | 8 parametric L2 assets (37 instances), `assetDims 7/7`, normal-transferred foliage clusters |
| **R3** | Neutral Clay Lighting & Value | **6/6 + Luma PASS** | `#9a9a9a` clay, `StaticShadowBaker` (`1` sun light), `anime-painterly` luma `mean = 0.5361`, `nearBlack = 0.0`, `clip = 0.0` |
| **R4** | Anime Painterly LookDev Lab | **5/5 PASS (WebGPU + WebGL2)** | 12 `VolumeNoiseLUT`-backed TSL recipes, `0` normal overwrites, `0` lint errors, `0` errors/warnings on WebGPU (`0.3348`) & WebGL2 (`0.3347`) |
| **R5** | Material Integration & Puddles | **9/9 + Luma PASS** | `23/23` `anime6r/*` materials, razor-sharp `DirtyPlanarReflector` puddles (`receiverDrawsInPass = 0`), 100% instanced 7-lobe leaf rosettes, 108-house distant village, `mean = 0.6015`, `chromaMean = 0.3154` |
| **R6** | `PainterlyCloudSky` · Rainbow · Post | **11/11 + Luma + Post PASS** | 16 sculpted `PainterlyCloudSky` shader cumulonimbus towers + cirrus wisps, sleek diagonal double rainbow, 8 gliding gulls, cyan aerial fog, single-MRT `AdaptivePostStack` (`mean = 0.5836`, `nearBlack = 0.0`, `chromaMean = 0.3701`, `postDelta = 0.0347`) |
| **R7** | 60 FPS Proxy, Promotion & Deliverable | **12/12 + Luma + Mood + `file://` PASS** | Lossless `StaticMergeProxy` (`217 → 84` drawables, `550,808 === 550,808` tris), Golden Hour Sunset mood (`moodDelta = 0.1920`), standalone pixel parity `mean |ΔRGB| = 0.0010` (`p95 = 0.0000`) |

---

## 2. Standalone `file://` Dual-Backend × Dual-Resolution Benchmark (`scripts/verify-showcase.ts`)

Measured directly over `file://` in headless Playwright Chromium (`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), **Cinematic Post + GTAO + Bloom + SMAA ON**, **Native Retina `2.0×` default**, **Zero Detail Loss**:

| Backend | Resolution / Backing Buffer | Load | Steady FPS | Draws / Tris | Ext Net | Errors / Warnings | Interactive Proof | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` (`1280×720`) | `3507 ms` *(822 ms warm)* | **359 FPS** | `116 / 0.56M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `810 ms` | **115 FPS** | `116 / 0.56M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` (`1280×720`) | `7493 ms` | **279 FPS** | `116 / 0.56M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `965 ms` | **86 FPS** | `116 / 0.56M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **Pixel Parity (`--no-hud --static` vs `r7/renders/hero.png`)**: `mean |ΔRGB| = 0.0010`, `p95 |ΔRGB| = 0.0000` (threshold `<= 0.022`) → **PASS**.
- **Before vs After Visual Audit**: `r7/renders/compare-before-after-craft.png` documents the full leap across Hero Rainbow, Terrace Closeup, and Golden Hour Sunset.
