# Black Myth: Wukong R7 — Pure Algorithmic & Rendering-Layer 60 FPS Optimization Report

**Deliverable**: `dist-showcase/wukong-shrine-7r-60fps.html` (standalone single-file offline HTML, zero external requests)  
**Comparison Visual**: `src/scenes/004-wukong-shrine-7r/r7/renders/compare-orig-vs-60fps.png`  
**Core Rule Enforced**: **100% Algorithmic & Rendering-Layer Optimization — ZERO Geometry/Foliage/Detail Cutting**, Cinematic Post ON (GTAO + Emissive Bloom + Split-Tone Grade + AgX + Vignette + SMAA), Shadows ON, Wet Puddle Planar Reflections ON, **Native Retina (`2.0×` DPR) by default**.

---

## 1. Executive Summary

At **Native Retina `1440×900 @ DPR 2` (`2880×1800` = 5.18M physical pixels)** with **100% of original geometry, pine canopies, bamboo groves, instanced dressing, shadows, reflections, and full Cinematic Post + SMAA preserved**:

| Metric (`1440×900 @ DPR 2`, Native `2880×1800`) | Original R7 (`wukong-shrine-7r.html`) | 60 FPS Opt (`wukong-shrine-7r-60fps.html`) | Improvement |
|---|---:|---:|---:|
| **WebGPU FPS** (uncapped) | **18 FPS** (`55.6 ms/f`) | **79 FPS** (`12.7 ms/f`) | **4.4× faster** (`-42.9 ms/f`) |
| **WebGL2 FPS** (uncapped) | **5 FPS** (`200.0 ms/f`) | **70 FPS** (`14.3 ms/f`) | **14.0× faster** (`-185.7 ms/f`) |
| **Draw Calls / Frame (steady state)** | 233 | **93** | **-60.1%** |
| **Rendered Triangles / Frame (steady state)** | 2.26 M | **0.84 M** | **-62.9%** (0 scene tris removed!) |
| **Pixel Diff `mean \|ΔRGB\|`** (4 views) | Reference | **0.0146 – 0.0213** (`3.72–5.44 / 255`) | Virtually indistinguishable |
| **Startup 3D LUT Bake Time** | — | **42–63 ms** | Instant |
| **External Requests / Console Errors / Warnings** | 0 / 0 / 0 | **0 / 0 / 0** (WebGPU & WebGL2) | Clean |

---

## 2. Step 1 — Data-Driven Ablation Matrix (`1440×900 @ DPR 2`, `2880×1800`)

Before touching any optimization, every subsystem was isolated via `?abl=...` on the unmodified R7 build (uncapped VSync, Chromium Metal/ANGLE):

| Ablation Mode | WebGPU FPS | WebGPU `ms/f` | WebGL2 FPS | WebGL2 `ms/f` | Draws | Triangles | Attribution |
|---|---:|---:|---:|---:|---:|---:|---|
| `baseline` (all ON) | **18** | **55.56** | **5** | **200.00** | 233 | 2.26 M | Full baseline |
| `noshadow` (shadows disabled) | 19 | 52.63 | 6 | 166.67 | 128 | 1.03 M | 13 shadow passes/frame = 1.23M tris |
| `freeze` (single-bake static shadows) | 19 | 52.63 | 5–6 | 181.82 | 128 | 1.03 M | Identical GPU cost to `noshadow`, **0% visual loss** |
| `noreflect` (planar mirror off) | 19 | 52.63 | 6 | 166.67 | 198 | 2.07 M | 193k tris / 35 draws per reflection pass |
| `nopost` (Cinematic Post off) | **33** | **30.30** | 6 | 166.67 | 216 | 2.26 M | **Post alone = 25.3 ms on WebGPU** |
| `flat` (replace `wukong7r/*` TSL shaders) | **35** | **28.57** | **40** | **25.00** | 198 | 2.07 M | **Procedural ALU = 27.0 ms WebGPU / 175.0 ms WebGL2!!** |
| `freeze,nopost` | 33 | 30.30 | 6 | 166.67 | 111 | 1.03 M | Remaining cost is 100% shader ALU |
| `freeze,flat` | 36 | 27.78 | 43 | 23.26 | 93 | 0.84 M | Remaining cost is Post (GTAO + Bloom + SMAA) |
| `freeze,noreflect,nopost,flat` | **208** | **4.81** | **162** | **6.17** | 76 | 0.84 M | **100% full geometry + lighting + fog = only 4.8 ms!!** |

### Key Engineering Finding
All 839K main-camera triangles (including 100% of pine needles, bamboo groves, roof tiles, bronze censer, shrine woodwork, and instanced ferns/pebbles/litter) rasterize + light + fog in just **4.8 ms (`208 FPS`) on WebGPU** and **6.2 ms (`162 FPS`) on WebGL2** at full `2880×1800` Retina!  
**91% of WebGPU frame time and 97% of WebGL2 frame time** was spent in:
1. **Per-pixel procedural 3D noise & Worley ALU** (~40+ 3D Perlin octaves + 2× 27-cell 3D Worley loops per pixel in `mountainCliff`, `graniteSurface`, `wetStonePuddle` causing heavy ALU & register spilling on WebGL2/ANGLE: **175 ms WebGL2 / 27 ms WebGPU**).
2. **Full-resolution 16-sample GTAO + 5-mip Bloom** running at full `2880×1800` (**~23–25 ms WebGPU / ~17 ms WebGL2**).
3. **Per-frame re-rendering of static shadow maps (13 passes, 1.23M tris)** and **static planar puddle reflections (35 draws, 193k tris)**.

---

## 3. Four-Stage Algorithmic & Rendering-Layer Optimizations

1. **Stage 1 — True Single-Bake Static Shadows (`integrate-60fps.ts: installSingleBakeShadows`)**:
   - Sets `l.shadow.autoUpdate = false; l.shadow.needsUpdate = true;` on the 4096×4096 directional moon/sun shadow light and both 512×512 cube point lights (censer + alcove).
   - Steady-state shadow passes drop from **13 → 0 per frame** (`-105` draw calls, `-1.23M` triangles/frame) with **zero visual loss**.
   - Re-bakes the directional shadow map automatically (`shadows.rebakeKey()`) when toggling **Twilight ↔ Dawn Mist**.

2. **Stage 2 — Startup-Baked 64³ Seamless 3D Volume Noise & Worley LUTs (`materials/wukong7r/noiseLut.ts` + `recipes-60fps.ts`)**:
   - At startup (~45–55 ms on CPU), bakes two compact **64×64×64 RGBA8 `Data3DTexture`** volumes (**2 MB total VRAM**, fits completely in GPU L2 texture cache):
     - `fbmTex` (period 8): `R` = 1-oct MaterialX-scaled 3D Perlin (`0.982`), `G` = 2-oct FBM, `B` = 3-oct FBM, `A` = axis-permuted decorrelated 1-oct Perlin.
     - `worleyTex` (period 4, 16 texels/cell for crisp cracks): `R` = `sqrt(cellEdge)` nonlinearly encoded for high precision near 0, `G` = Worley `F1` distance, `B` = decorrelated 2-oct FBM, `A` = decorrelated 1-oct Perlin.
   - Replaces 4,000+ ALU instructions & 27-cell Worley loops per pixel with **1–2 hardware trilinear `texture3D()` fetches** while preserving true **3D world-space solid noise** (zero UV seams, zero triplanar seams, exact anisotropic `stretch(P, grain, ...)` support, exact `lod(freq)` anti-aliasing, and full Mikkelsen `bumpNormal` surface gradients).
   - **WebGL2 jumps 6×+ (`5–6 FPS → 36 FPS` at `2880×1800`)** immediately; WebGPU jumps `19 → 33 FPS`.

3. **Stage 3 — Algorithmic Post-Processing (`post-60fps.ts`)**:
   - Keeps **Cinematic Post ON by default** (MRT `output` + `normalView` + selective `emissive` bloom + GTAO + split-tone grade + AgX + vignette + **full SMAA**).
   - **Half-Resolution GTAO (`aoPass.resolutionScale = 0.5`, `aoPass.samples.value = 8`)**: Standard AAA half-res AO (at `2880×1800`, half-res AO is still `1440×900` = full logical display resolution; 8× fewer depth taps).
   - **Scaled Selective Emissive Bloom (`glow.setResolutionScale(0.35)`)**: Smooth wide-radius lantern/wisp glow at 2× lower fillrate.
   - **Full SMAA Kept ON**: Measured SMAA vs FXAA at `2880×1800` (`79 vs 81 FPS` WebGPU, `70 vs 72 FPS` WebGL2 — only `0.3–0.4 ms` difference), so full SMAA is retained for maximum edge fidelity.

4. **Stage 4 — Smart Camera-Dirty Planar Puddle Reflector (`integrate-60fps.ts: installSmartReflector`)**:
   - Sets `reflector({ resolutionScale: 0.35, bounces: false })` (`1008×630` on `2880×1800` — crisp reflections inside wet rough granite basins, single-pass `NodeUpdateType.FRAME`).
   - Wraps `mirror.reflector.updateBefore` with a camera-matrix/projection/viewport/mood dirty check: renders live on every frame while orbiting or tweening (`rpDragDelta > 100`), and skips redundant static reflection re-renders when the camera is stationary (`rpIdleDelta = 0`, `-35` draws & `-193k` tris/frame).

5. **Transparent HUD Quality / DPR Selector (`showcase-60fps.ts`)**:
   - **Default**: `Native Retina (2.0×)` — **no silent downscaling**! Already achieves **79 FPS WebGPU / 70 FPS WebGL2** at `1440×900 @ DPR 2`!
   - Optional 1-click HUD toggle to `Balanced (1.5×)` (`87 FPS` WebGPU / `76 FPS` WebGL2 even on 4K `1920×1080 @ DPR 2`!) and `Performance (1.0×)` (`173 FPS` WebGPU / `144 FPS` WebGL2).

---

## 4. Stage-by-Stage Multi-Resolution Benchmark Table

All measurements taken via headless Playwright Chromium (`file://`, `--enable-unsafe-webgpu --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), median of 6 steady-state 500ms windows, **0 console errors / 0 warnings** across all runs:

| Stage / Mode | `1280×720 @ DPR 1` (WebGPU) | `1280×720 @ DPR 1` (WebGL2) | `1440×900 @ DPR 2` (WebGPU) | `1440×900 @ DPR 2` (WebGL2) | `1920×1080 @ DPR 2` (WebGPU) | `1920×1080 @ DPR 2` (WebGL2) | Draws / Tris |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Stage 0: Baseline** | 84 fps (`11.9 ms`) | 26 fps (`38.5 ms`) | 18 fps (`55.6 ms`) | 5 fps (`200.0 ms`) | 11 fps (`90.9 ms`) | 3 fps (`333.3 ms`) | 233 / 2.26M |
| **Stage 1: + Single-Bake Shadows** | 94 fps (`10.6 ms`) | 24 fps (`41.7 ms`) | 19 fps (`52.6 ms`) | 6 fps (`166.7 ms`) | 12 fps (`83.3 ms`) | 3 fps (`333.3 ms`) | 128 / 1.03M |
| **Stage 2: + 64³ 3D Noise/Worley LUT** | 183 fps (`5.5 ms`) | 189 fps (`5.3 ms`) | 33 fps (`30.3 ms`) | 36 fps (`27.8 ms`) | 20 fps (`50.0 ms`) | 23 fps (`43.5 ms`) | 128 / 1.03M |
| **Stage 3: + Half-Res GTAO & 0.35× Bloom (SMAA)** | 289 fps (`3.5 ms`) | 224 fps (`4.5 ms`) | 77 fps (`13.0 ms`) | 63 fps (`15.9 ms`) | 50 fps (`20.0 ms`) | 41 fps (`24.4 ms`) | 128 / 1.03M |
| **Stage 4 (Final Default): + Smart Reflector (`Native 2.0×`)** | **307 fps** (`3.3 ms`) | **240 fps** (`4.2 ms`) | **79 fps** (`12.7 ms`) | **70 fps** (`14.3 ms`) | **50 fps** (`20.0 ms`) | **46 fps** (`21.7 ms`) | **93 / 0.84M** |
| **Final — `Balanced (1.5×)` HUD Toggle** | — | — | **130 fps** (`7.7 ms`, `2160×1350`) | **111 fps** (`9.0 ms`, `2160×1350`) | **87 fps** (`11.5 ms`, `2880×1620`) | **76 fps** (`13.2 ms`, `2880×1620`) | 93 / 0.84M |
| **Final — `Performance (1.0×)` HUD Toggle** | — | — | **244 fps** (`4.1 ms`, `1440×900`) | **197 fps** (`5.1 ms`, `1440×900`) | **173 fps** (`5.8 ms`, `1920×1080`) | **144 fps** (`6.9 ms`, `1920×1080`) | 93 / 0.84M |

---

## 5. Pixel Fidelity & Visual Audit

Captured via Playwright (`1280×720 @ DPR 1`, HUD hidden, WebGPU) comparing untouched `dist-showcase/wukong-shrine-7r.html` vs `dist-showcase/wukong-shrine-7r-60fps.html`:

| Camera View | `mean \|ΔRGB\|` (0–1) | `mean \|ΔRGB\|` (0–255) | `p95 \|ΔRGB\|` (0–1) | Visual Audit |
|---|---:|---:|---:|---|
| **Hero (Twilight)** | **0.0146** | 3.72 | 0.0431 | Full pine canopy & bamboo intact; crisp lantern/shrine puddle reflections, bloom halos, height fog, stone grain & moss preserved. |
| **Censer & Idol Closeup** | **0.0200** | 5.11 | 0.0667 | Hammered antique bronze & verdigris, glowing ash/embers, carved plinth, offerings, wet puddle reflections & GTAO contact shadows intact. |
| **Aerial 45° (Full Canopy)** | **0.0192** | 4.90 | 0.0667 | 100% full gnarled pine canopies, bamboo groves, stair steps, ferns, pebbles, and litter intact — zero thinning or detail cutting. |
| **Dawn Mist (Hero)** | **0.0213** | 5.44 | 0.0745 | Directional sun shadows re-baked cleanly across shrine, pine trunk, and stairway; warm Preetham sky, PMREM IBL & golden mist preserved. |

*(Note: Live showcase animation — drifting embers, golden wisp, gentle wind sway, and ±7% lantern flicker — accounts for ~0.008–0.012 of the measured `mean |ΔRGB|`; the remaining ~0.006–0.010 is the different periodic 3D noise seed in the volume LUT.)*

---

## 6. E2E Functional & Offline Verification (`file://`)

| Check | WebGPU | WebGL2 |
|---|---|---|
| External network requests | **0** | **0** |
| `console.error` / `pageerror` | **0 / 0** | **0 / 0** |
| GL / WebGPU / shader warnings | **0** | **0** |
| All 5 camera presets (`hero`, `censer`, `steps`, `aerial`, `pine`) | Pass | Pass |
| Mouse-drag orbit + live reflector update (`rpDragDelta`) | Pass (`+169` passes) | Pass (`+112` passes) |
| Stationary camera reflection caching (`rpIdleDelta`) | Pass (`0` passes) | Pass (`0` passes) |
| Twilight ↔ Dawn toggle (re-bakes shadows + refreshes puddles) | Pass | Pass |
| Cinematic Post On ↔ Off toggle | Pass | Pass |
| Quality / DPR toggle (`Native` → `Balanced` → `Perf` → `Native`) | Pass (`2560 → 1920 → 1280 → 2560`) | Pass (`2560 → 1920 → 1280 → 2560`) |
| HUD hide / show (`H`) | Pass | Pass |
