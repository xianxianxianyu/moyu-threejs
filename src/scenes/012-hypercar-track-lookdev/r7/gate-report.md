# Scene `012-hypercar-track-lookdev` — R7 Gate & Visual Critique Report

## 1. Gate 0 & Offline MIT Ferrari 458 Ingestion
- **Source Asset**: Official MIT-licensed `ferrari.glb` from `mrdoob/three.js`, decompressed at ingest time via `scripts/ingest-ferrari-glb.mjs` into `src/assets/hypercar12r/models/ferrari-normalized.glb` (`337,834` vertices, `358,788` triangles, all 4 wheels grounded to exact `minY === 0.0000 m`, `-Z` forward, attribution in `src/assets/hypercar12r/LICENSE-FERRARI.md`).
- **Zero-Network Guarantee**: Inlined directly into `dist-showcase/hypercar-track-lookdev-7r.html` via Vite 8 `assetsInlineLimit: Infinity` + base64 `ArrayBuffer` decode into `GLTFLoader.parse` — **0 external network requests**, **0 `DRACOLoader` WASM fetches** over `file://`.
- **Gate 0 Multi-Angle Reference Pack**: 5 HD vetted references in `src/scenes/012-hypercar-track-lookdev/refs/` (`manifest.json`), visually screened via `read_file`.

## 2. Four New Q3 Automotive TSL Operators (`src/styles/photoreal-cinematic/ops/`)
All 4 operators are startup-baked `512×512` `DataTexture` + Q1 `VolumeNoiseLUT` / `bumpNormal` backed (zero runtime `mx_noise_float`, 100% dual-backend WebGPU + WebGL2):
1. `automotiveMetallicFlake.ts` — Voronoi micro-flake platelets + clearcoat orange-peel + Fresnel pearlescent flop + 5 live paint swatches (`Rosso Corsa`, `Midnight Sapphire`, `Gunmetal Titanium`, `Solar Gold`, `Glacier Pearl`).
2. `carbonFiberWeave.ts` — 2×2 diagonal twill carbon weave with warp/weft anisotropic angle flip under glossy clearcoat resin.
3. `anisotropicBrakeRotor.ts` — Concentric brushed-steel scoring, curved Brembo cross-drilled vent holes, gold anodized aluminum bell hat, and amber/violet brake-heat tempering halo.
4. `rubberTreadWear.ts` — Cylindrical performance rain-groove & chevron tread sipes, sidewall ribs, micro-porous rubber grain, and wet-track sheen.

## 3. Step 06 Visual Critique & Iteration Log
Visual inspection of our first R4–R7 renders caught and resolved 4 real defects before shipping:
1. **GLTFLoader Duplicate-Name Suffix Bug (`brake_1..3`, `tire_1..3`)** → `L2/Q4` (`carContract.ts`): Front-right wheel rotor & tire (`brake_3`, `tire_3`) had missed exact-string classification and rendered dark charcoal leather in `closeup-wheel.png`. Fixed by stripping `/_\d+$/` suffixes during slot classification; re-rendered `closeup-wheel.png` revealed crisp cross-drilled brushed steel brake rotors, 6-piston Brembo calipers, and vulcanized tread.
2. **Wet Road Bloom Washout & Worley Polka-Dot Dimples** → `L2/Q4` (`recipes.ts`, `hypercar-track-lookdev.json`): Writing uncapped planar reflections into `emissiveNode` with `bloom.threshold = 0.85` caused `AdaptivePostStack` to bloom the entire wet road into haze, and `lutCellDist` created circular dimples. Replaced with `concreteMicroTex` fine mineral asphalt grain, capped road reflection below `bloom.threshold = 1.45`, and tightened `wetNeon` AgX grade (`luma: 0.575 -> 0.415`).
3. **Cross-Style Background Cohesion (`compare-3-styles.png`)** → `L2/Q4` (`recipes.ts`, `styleSwitcher.ts`, `lighting.ts`): Turned off night skyline windows & gantry neon emissives (`uNightLights = 0`) in Daylight GP, Gritty Rally, and Anime Cel modes and added live `uTurfTint` + `uSkylineTint` uniforms so both the Ferrari GLB and the entire circuit environment transform together.
4. **R4 LookDev Floor Clipping** → `L3` (`lookdev.ts`): Raised bottom specimen row from `y = -0.58` to `y = -0.14` so all 10 LookDev spheres/discs/boxes stand cleanly above the studio plinth.

## 4. Dual-Backend `file://` Verification & 60+ FPS Native Retina Benchmarks
Verified via `npx tsx scripts/verify-showcase.ts --html dist-showcase/hypercar-track-lookdev-7r.html --min-fps-720 60 --min-fps-retina 60`:

| Backend | Resolution / DPR | Backing Buffer | Load Time | Steady FPS | Draws / Tris | Net Reqs | Err / Warn | Result |
|---|---|---|---|---|---|---|---|---|
| **WebGPU** | `1280×720 @ 1×` | `1280×720` | `479 ms` | **490 FPS** | `19 / 0.41M` | `0` | `0 / 0` | **PASS** |
| **WebGPU** | `1440×900 @ 2×` (Native Retina) | `2880×1800` | `482 ms` | **104 FPS** | `19 / 0.41M` | `0` | `0 / 0` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` | `1280×720` | `2236 ms` | **356 FPS** | `19 / 0.41M` | `0` | `0 / 0` | **PASS** |
| **WebGL2** | `1440×900 @ 2×` (Native Retina) | `2880×1800` | `871 ms` | **89 FPS** | `19 / 0.41M` | `0` | `0 / 0` | **PASS** |

- **Pixel Parity (`standalone-verify.png` vs `r7/renders/hero.png`)**: `mean |ΔRGB| = 0.0008`, `p95 |ΔRGB| = 0.0000` (limit `0.022`) → **PASS**.
- **Interactive Proofs**: 5 camera presets, orbit drag, `DirtyPlanarReflector` idle/drag caching (`idleΔ = 0`, `dragΔ > 0`), Post toggle, Mood toggle, HUD hide/show, DPR scaling (`2.0× -> 1.5× -> 1.0× -> 2.0×`), and live `WASD` Chase Drive Mode (`57 km/h`, Gear 1, `8211 RPM`) + live cross-style & paint-swatch switching all **PASS**.
