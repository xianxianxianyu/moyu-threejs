# `011-battlefield-urban-ruins` — R7 Gate Report & Step 06 Visual Critique

## 1. Scene Summary
- **Style Profile**: `photoreal-gritty` (*Battlefield 6 — Siege of Cairo* urban combat corridor)
- **Standalone Deliverable**: `dist-showcase/battlefield-urban-ruins-7r.html` (1.06 MB offline single-file HTML, 0 external network requests)
- **Q3 Operators Crafted (`src/styles/photoreal-gritty/ops/`)**:
  - `spalledConcreteRebar.ts`: Multi-layer stucco flaking -> chipped concrete -> granular dark aggregate -> bullet pockmarks -> blast soot -> lower-wall splash grime (`VolumeNoiseLUT` backed, single scalar height).
  - `rubbleDustAccumulation.ts`: World-normal upward khaki/ash dust accumulation + vertical soot/water streaks + crevice oil grime + deterministic `rubbleScatter` geometry helper.
  - `battlefieldSmokeFireSky.ts`: 360° procedural cauliflower combat smoke & Mie dust-haze sky dome + layered volumetric smoke curtains (zero 3D sphere-ball clouds!) + animated rooftop fire curtains with selective MRT emissive bloom + `smokeMieScatter`.

## 2. Step 06 Honest Visual Critique & Craft Iterations
Three full visual inspection rounds (`compare-ref-vs-3d.png`, `closeup.png`, `flank.png`, `overlook.png`, `overview.png`, `hero-dusk.png`, `lookdev-sheet.png`, `evolution-r1-r7.png`) drove targeted Q3/Q4 craft passes before R7 sign-off:
- **Pass 1 -> Pass 2 Fixes**:
  - Switched offline IBL `PMREMGenerator` import from `three` to `three/webgpu` (`MeshBasicNodeMaterial`), eliminating all 8 `ShaderMaterial` WebGPU compatibility errors (`errs: 8 -> 0`).
  - Removed thick polygonal Voronoi cracks from `spalledConcreteRebar.ts` and Worley dimples from `rubbleChunk`, replacing them with organic domain-warped FBM plaster flaking and fine granular aggregate micro-grit (`Lift-to-Function` Q3 craft fix).
  - Sculpted authentic extruded automotive profiles for `wreckedSedan` (sloped hood, angled windshield, fastback C-pillar, curved wheel arches, hollow cabin) instead of stacked boxes.
  - Replaced triangular distant roofline profiles with stepped flat-slab reinforced-concrete ruined apartment blocks and extended instanced rubble across the left flank square (`2,422` grounded instances).
  - Disabled scene fog on primary towering combat smoke curtains so cauliflower dark-belly / warm-rim plumes stand out sharply behind the burning block.
- **Pass 2 -> Pass 3 Fixes**:
  - Calibrated Daylight Dust Siege lighting (`exposure: 0.96`, `hemiIntensity: 0.66`, `environmentIntensity: 0.58`) so `r7/hero` mean luma settled cleanly at `0.3193` (right inside `photoreal-gritty` `[0.16, 0.36]`, `nearBlack: 0.0077`, `clip: 0`) with rich cool-slate shadows contrasting warm sunlit khaki rubble.
  - Calibrated Dusk Firestorm mood (`luma: 0.2759`, blazing orange corridor firelight bounce vs twilight slate-indigo shadows).
  - Boosted concrete/stucco Mikkelsen bump relief (`1.75–2.0×`) and refined `rustedRebar` to dark weathered gunmetal steel with subtle rust patina.
  - Adjusted `overlook` camera `[1.65, 7.4, 11.2]` to clear the foreground corner pilaster completely.
  - Guarded `createRubbleChunkGeometry` non-indexed check to achieve **0 warnings of any kind** on both WebGPU and WebGL2.

## 3. Programmatic & Standalone `file://` Verification Matrix

| Metric / Gate | WebGPU `1280×720@1×` | WebGPU Retina `1440×900@2×` (`2880×1800`) | WebGL2 `1280×720@1×` | WebGL2 Retina `1440×900@2×` (`2880×1800`) | Status |
|---|---:|---:|---:|---:|---|
| **Steady FPS** | **353 FPS** | **89 FPS** | **275 FPS** | **79 FPS** | **PASS** (`>= 60 FPS` Native Retina 2×) |
| **Load Time** | 418 ms | 417 ms | 646 ms | 594 ms | **PASS** |
| **Draw Calls / Tris** | 19 / 0.23M | 19 / 0.23M | 19 / 0.23M | 19 / 0.23M | **PASS** (StaticMergeProxy lossless: `176,172 -> 176,172` tris, `367 -> 42` static draws) |
| **External Network Requests** | 0 | 0 | 0 | 0 | **PASS** |
| **Console / Page / Shader Warnings** | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | **PASS** |
| **Pixel Parity vs R7 Hero (`mean \|ΔRGB\|` / `p95`)** | `0.0001` / `0.0000` | — | `0.0021` / `0.0078` | — | **PASS** (`<= 0.025`) |
| **Interactive Controls** | `presets(5), orbit, post, mood, hud, quality` | `dpr(2->1.5->1)` | `presets(5), orbit, post, mood, hud, quality` | `dpr(2->1.5->1)` | **PASS (4/4)** |

## 4. Machine Gates (`r7/renders/metrics.json`)
- `inventory`: `14/14` brief elements present (**PASS**)
- `contact`: `0` floating objects (`max gap 0.000 m`) (**PASS**)
- `cameraClear`: eye clearance `1.54 m` above streetbed (**PASS**)
- `pbrCoverage`: `367/367` meshes bound to `VolumeNoiseLUT`-backed TSL recipes (**PASS**)
- `singleHeightBump`: `max normalWrites = 1` (**PASS**)
- `proxyLossless`: `176,172 -> 176,172` tris preserved identically (**PASS**)
- `R4 LookDev Dual-Backend`: WebGPU `luma=0.2279` / WebGL2 `luma=0.2279` (`0` errors, `0` shader warnings) (**PASS**)
