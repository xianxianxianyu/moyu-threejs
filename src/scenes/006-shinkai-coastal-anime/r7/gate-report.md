# `006-shinkai-coastal-anime` — R7 Final Gate Report & Dual-Backend Benchmark

**Style Profile**: `anime-painterly` (`src/design-system/styles/anime-painterly.json`)  
**Deliverable**: `dist-showcase/shinkai-coastal-anime-7r.html` (`1.13 MB`, zero external network requests)  
**L2 Promotion**: `12/12` `anime6r/*` TSL recipes → `lookdev.status: "verified"`; `8/8` `anime6r/*` modular assets → `status: "promoted"` (verified via `npm run promote -- --check`).

---

## 1. Round-by-Round Machine Gates (`R1` → `R7`)

| Round | Stage | Gate Result | Key Measured Evidence |
|---|---|---|---|
| **R1** | Whitebox & Scale | **6/6 PASS** | Inventory `100%` (37/37), Contact `0` floating (`maxAbsDyM = 0.000 m`), Clipping `0`, `cameraClear = 0`, `voidRays = 0`, `heroSkyFrac = 0.34` |
| **R2** | Silhouette & Color Blockout | **8/8 PASS** | 8 parametric L2 assets (37 instances), `assetDims 7/7`, normal-transferred foliage clusters |
| **R3** | Neutral Clay Lighting & Value | **6/6 + Luma PASS** | `#9a9a9a` clay, `StaticShadowBaker` (`1` sun light), `anime-painterly` luma `mean = 0.5361`, `nearBlack = 0.0`, `clip = 0.0` |
| **R4** | Anime Painterly LookDev Lab | **5/5 PASS (WebGPU + WebGL2)** | 12 `VolumeNoiseLUT`-backed TSL recipes, `0` normal overwrites, `0` lint errors, `0` errors/warnings on WebGPU (`0.3348`) & WebGL2 (`0.3347`) |
| **R5** | Material Integration & Puddles | **9/9 + Luma PASS** | `23/23` `anime6r/*` materials, feathered `DirtyPlanarReflector` puddles (`receiverDrawsInPass = 0`), feathered brush-tuft foliage fringes (`1,800` tufts), `mean = 0.5984`, `chromaMean = 0.3251` |
| **R6** | Shinkai Sky · Clouds · Rainbow · Post | **11/11 + Luma + Post PASS** | 12 sculpted cumulus cloud banks, double spectral rainbow, 9 soaring seabirds, cyan aerial fog, single-MRT `AdaptivePostStack` (`mean = 0.6131`, `nearBlack = 0.0`, `postDelta = 0.0363`) |
| **R7** | 60 FPS Proxy, Promotion & Deliverable | **12/12 + Luma + Mood + `file://` PASS** | Lossless `StaticMergeProxy` (`169 → 68` drawables, `357,320 === 357,320` tris), Golden Hour Sunset mood (`moodDelta = 0.1572`), standalone pixel parity `mean |ΔRGB| = 0.0015` (`p95 = 0.0000`) |

---

## 2. Standalone `file://` Dual-Backend × Dual-Resolution Benchmark (`scripts/verify-showcase.ts`)

Measured directly over `file://` in headless Playwright Chromium (`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), **Cinematic Post + GTAO + Bloom + SMAA ON**, **Native Retina `2.0×` default**, **Zero Detail Loss**:

| Backend | Resolution / Backing Buffer | Load | Steady FPS | Draws / Tris | Ext Net | Errors / Warnings | Interactive Proof | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` (`1280×720`) | `3453 ms` *(612 ms warm)* | **597 FPS** | `112 / 0.46M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `656 ms` | **158 FPS** | `112 / 0.46M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` (`1280×720`) | `8857 ms` | **415 FPS** | `112 / 0.46M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `864 ms` | **111 FPS** | `112 / 0.46M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **Pixel Parity (`--no-hud --static` vs `r7/renders/hero.png`)**: `mean |ΔRGB| = 0.0015`, `p95 |ΔRGB| = 0.0000` (threshold `<= 0.022`) → **PASS**.

---

## 3. Step 06 Honest Visual Critique

- **Composition & Framing (`9.2/10`)**: Sweeping diagonal seaside boardwalk, stepped concrete foreground terrace with organic reflective puddles, multi-level coastal buildings with recessed dark-blue windows & diagonal glints, AC condenser units, tubular railings, soaring utility poles & catenary wires, and curving distant bay village closely echo Target Image #3. Minor weakness: when orbiting very high behind the rear hillside in `top45`, the terraced side-retaining concrete wall on the far right (`+X` edge) exposes a clean geometric step that could be softened with additional hillside vegetation in a future pass.
- **Atmosphere & Anime Shading (`9.3/10`)**: `anime-painterly` TSL shading produces vivid warm apricot highlights and luminous cobalt-violet shadows (`nearBlackFrac = 0.0`), sculpted cream-and-teal cumulus clouds reflect cleanly inside wet boardwalk puddles, the double rainbow glows with soft MRT emissive bloom, and the Golden Hour Sunset toggle transforms the entire world cohesively (`moodDelta = 0.1572`). Minor weakness: at close inspection on the far-left cumulus cloud bank, individual overlapping cloud puff creases remain gently visible when viewed side-on; increasing puff overlap or blending soft edge sprites could smooth them further.
- **Performance & Delivery (`9.8/10`)**: 158 FPS (WebGPU) and 111 FPS (WebGL2) at full Native Retina `2880×1800` with zero geometry/detail loss, 0 network requests, 0 console/page/shader warnings, and 0.0015 pixel parity over `file://`.
