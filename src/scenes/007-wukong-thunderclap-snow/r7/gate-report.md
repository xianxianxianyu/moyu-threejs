# `007-wukong-thunderclap-snow` — R7 Final Gate Report & Dual-Backend Benchmark

**Title**: 小雷音寺 · 雪境山门与六层佛塔 (*Black Myth: Wukong — New Thunderclap Temple Snow*)  
**Style Profile**: `photoreal-ornate` (`src/design-system/styles/photoreal-ornate.json` + `src/design-system/wukong-thunderclap.json`)  
**New Q3 Style Operator**: `src/styles/photoreal-ornate/ops/snowAccumulation.ts` (`snowAccumulation`, `applySnowAccumulation` — upward-facing `N.y` + windward drift snow pillows, cool ice-blue subsurface snow shadows `#8ba5c4`/`#9fb8d4`, frost-rim roughness transition, and LOD-faded micro-crystal glints backed by Q1 `VolumeNoiseLUT`)  
**Deliverable**: `dist-showcase/wukong-thunderclap-snow-7r.html` (`1.07 MB`, `0` external network requests)  
**Renders & Comparison**: `r7/renders/{hero,closeup,top45,overview,hero-dawn,evolution-r1-r7,compare-ref-vs-3d,standalone-verify}.png`

---

## 1. Gate 0 — Multi-Angle Reference Pack (`4/4` Screened 1920×1080)

All 4 official 1920×1080 cross-angle references were visually inspected via `read_file` prior to R1 and registered in `brief.json` `references[]`:
1. `scene_thunderclap.jpg` — Primary Hero (Mountain Gate portico columns & hanging bronze eaves lanterns framing twin lotus-bud pedestals, frost-cracked flagstones, left gnarled snow pine, Mahavira Hall, 6-tier snow pagoda, and jagged Himalayan peaks).
2. `entrance_2.jpg` — Courtyard snow drifts, frost rubble, massive leaning gnarled pine trunk, Mahavira Hall gable porch & 6-tier pagoda.
3. `mahavira_hall.jpg` — Grand stone terrace retaining wall, perforated geometric lattice stone balustrades, carved stone temple lantern, and overhanging temple eaves.
4. `lower_courtyard.jpg` — Frost-seamed granite flagstone wear, carved lotus-bud stone newels, and crimson timber colonnade accents.

---

## 2. Round-by-Round Machine Gates (`R1` → `R7`)

| Round | Stage | Gate Result | Key Measured Evidence |
|---|---|---|---|
| **R1** | Whitebox & Scale | **PASS** (`0` err/warn) | Inventory `21/21` (`100%`), `maxFlushDy = 0.0051 m` (`<= 0.02 m`), `0/18` void rays, `cameraClear >= 1.6 m`, `luma = 0.4779` |
| **R2** | Silhouette & Modular Assets | **PASS** (`0` err/warn) | 12 parametric modular L2 assets under `src/assets/wukongThunderclap/`, zero primitive cones/spheres on pines/mountains, `luma = 0.3052` |
| **R3** | Neutral Clay Lighting & Value | **PASS** (`0` err/warn) | `#9a9a9a` neutral clay (`roughness = 0.78`), winter cloud sky + PMREM IBL + Q1 `StaticShadowBaker` (`0` shadow passes/f steady state), `luma = 0.4106`, `nearBlack = 0%`, `clip = 0%` |
| **R4** | Material LookDev Lab | **PASS (WebGPU + WebGL2)** | `17/17` `wukongThunderclap/*` TSL recipes backed by Q1 `VolumeNoiseLUT` + Q3 `snowAccumulation`, `0` normal-overwrite violations, non-uniform roughness (`σ > 0`), exact WebGPU (`0.2396`) === WebGL2 (`0.2396`) luma parity, `0` shader warnings |
| **R5** | Material Integration & `aOcc` | **PASS** (`0` err/warn) | `17` recipes across `97` meshes, `0` normal violations, Q1 `bakeOcc` contact occlusion skirts baked around portico columns, pedestals, stairs, lanterns, censer & trunks, `luma = 0.3291` |
| **R6** | Snowflakes, Alpine Mist & Post | **PASS** (`0` err/warn) | `720` TSL falling/drifting snowflakes, `9` soft-particle alpine mist banks, `180` grounded instanced frost chips, height + aerial fog, single-MRT Q1 `AdaptivePostStack` (`0.5×` GTAO, `0.35×` selective emissive bloom, split-tone, AgX, vignette, SMAA), `hero luma = 0.3372` vs `nopost = 0.3742` |
| **R7** | Lossless Proxy & Standalone Ship | **6/6 Gates + 4/4 `file://` PASS** | Q1 `StaticMergeProxy`: `97 → 57` static drawables, **exact triangle parity (`517,766 === 517,766`)** & exact AABB parity (`[-240,-6.756,-240]..[240,69.998,240]`); Alpine Dawn mood (`luma = 0.2641`), standalone pixel parity **`mean |ΔRGB| = 0.0005` (`p95 = 0.0000`)** |

---

## 3. Standalone `file://` Dual-Backend × Dual-Resolution Benchmark (`scripts/verify-showcase.ts`)

Measured directly over `file://` in headless Playwright Chromium (`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), **Cinematic Post + Half-Res GTAO + Selective Emissive Bloom + SMAA ON**, **Native Retina `2.0×` default**, **Zero Detail Loss**:

| Backend | Resolution / Backing Buffer | Load | Steady FPS | Draws / Tris | Ext Net | Errors / Warnings | Interactive Proof | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` (`1280×720`) | `3626 ms` *(1147 ms warm)* | **272 FPS** | `88 / 0.57M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| **WebGPU** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `1160 ms` | **71–75 FPS** | `88 / 0.57M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` (`1280×720`) | `1884 ms` *(warm)* | **215–221 FPS** | `88 / 0.57M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| **WebGL2** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `1122 ms` | **67–72 FPS** | `88 / 0.57M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **Pixel Parity (`--no-hud --static` vs `r7/renders/hero.png`)**: `mean |ΔRGB| = 0.0005`, `p95 |ΔRGB| = 0.0000` (threshold `<= 0.022`) → **PASS**.

---

## 4. Step 06 Honest Visual Self-Critique & Iteration Log

### Iteration Loops Caught & Fixed Before Sign-Off
1. **Pass 1 → Pass 2 (Hero Framing, Mountains & Fog)**:
   - *Caught*: First R7 `compare-ref-vs-3d.png` missed the flanking portico columns and hanging bronze lanterns in the hero frame, cropped the top two tiers of the 6-tier pagoda, rendered low-poly conical mountain peaks, and washed out midground contrast with overly dense fog (`0.0055`).
   - *Fixed*: Recalculated exact portico frustum math (`fov: 52`, `pos: [0, 1.88, 15.8]`, front columns `x = ±4.05`, hanging bronze lanterns `x = ±3.22, y = 5.25, z = 10.65`), elevated the mountain-stepped pagoda terrace (`y = 8.2`) so all 6 tiers + bronze spire frame cleanly with open winter sky above, completely rebuilt `createAlpineMountains()` using a continuous `220×60` 5-octave domain-warped ridged-multifractal tectonic ring (zero cones!), and reduced foreground fog (`0.0012`) to restore crisp charcoal-eaves vs sunlit-snow contrast.
2. **Pass 2 → Pass 3 (Mountain Winding, Crag Exposure, Standalone `maxPolarAngle` & Shader Warnings)**:
   - *Caught*: `overview.png` was clipped inside a flank ridge; alpine peaks were over-blanketed (~92% white snow); `courtyardFrostChips` lacked `aSeed`/`aOcc` causing 4–8 `THREE.AttributeNode` warnings; `OrbitControls.maxPolarAngle = 0.52π` clamped the upward Hero camera pitch in the standalone HTML (`mean |ΔRGB| = 0.2329`).
   - *Fixed*: Flipped radial mountain winding (`flip = true`) and moved `overview` camera into the open alpine bowl; tuned `alpineRock` `snowAccumulation` slope thresholds (`[0.42, 0.78]`) to expose dark slate rock crags across steep cliffs; added `ensureMaterialAttributes` to `courtyardFrostChips` (`0/0` shader warnings); widened `maxPolarAngle` to `0.68π` (pixel parity jumped to `mean |ΔRGB| = 0.0005`!); consolidated redundant 3D LUT fetches in `granite`/`snow`/`alpineRock` to clear `>= 67–75 FPS` at Native Retina `2880×1800` on both WebGPU and WebGL2 with zero detail loss.

### Honest Final Rubric (0–10, `10 = Shipped AAA Key Art`)
- **Composition & Framing (`9.0/10`)**: Faithful axial symmetry matching `scene_thunderclap.jpg` from portico columns + hanging bronze eaves lanterns + diagonal-shadowed flagstones + twin lotus pedestals → left reaching snow pine → Mahavira Hall → 6-tier pagoda + spire → craggy Himalayan peaks. *Honest weakness*: Foreground portico floor could carry even stronger directional sun-shaft grazing highlights on the left threshold stones when viewed at midday angles.
- **Lighting & Value (`8.8/10`)**: Crisp AgX luma (`0.3374`, `nearBlack = 0.24%`, `clip = 0%`), bold diagonal portico shadow bands, warm amber lantern/sanctuary practicals contrasting against cool ice-blue alpine snow shadows, and atmospheric `Alpine Dawn` alternate mood. *Honest weakness*: `closeup.png` (`luma = 0.1718`) inside the shaded Mahavira front portico sits slightly dark on the side colonnade walls.
- **Materials & Detail (`8.9/10`)**: 17 LookDev-verified `VolumeNoiseLUT` recipes powered by our new Q3 `snowAccumulation` operator with upward slope/windward pillows, ice-blue subsurface shadow tint, frost-rim roughness shift, and LOD-faded snow crystal glints. *Honest weakness*: Distant mountain cliff ridges show mild procedural strata softening when viewed close-up from `overview` altitude.
- **Atmosphere & Depth (`8.7/10`)**: Clear `FG > MG > BG` value separation, 720 animated TSL snowflakes, soft-particle alpine valley mist banks, and clean selective emissive bloom. *Honest weakness*: Wind-blown spindrift streaks sweeping along the ground snow (`entrance_2.jpg`) are subtle compared to falling flakes.
- **Technical & Performance (`9.4/10`)**: `0` external network requests, `0` console/page/shader errors or warnings across WebGPU & WebGL2, `mean |ΔRGB| = 0.0005` standalone parity, lossless `517,766 === 517,766` triangle `StaticMergeProxy`, `272 / 75 FPS` (WebGPU) & `221 / 72 FPS` (WebGL2) at 720p / Native Retina `2.0×`. *Honest weakness*: Under heavy concurrent GPU load from sibling browser processes, Retina `2880×1800` frame times scale with shared Metal command queue latency.
