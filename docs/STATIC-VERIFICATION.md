# `moyu-threejs` — Static Environment Formal Verification (`Datum · Law · Lens`)

> **Version**: `5.0 (Lens v5 — Depth-Plane Value Separation, Cavity/Under-Eave Occlusion, Multi-Scale Detail Spectrum & --clay-hierarchy)` · **Parent spec**: [`ARCHITECTURE.md`](../ARCHITECTURE.md)
> **Archive**: [`docs/archive/v1-static-2x2/`](archive/v1-static-2x2/ARCHIVE-NOTE.md)

Static 3D environment verification in `moyu-threejs` uses **three orthogonal physical concepts** — **`Datum`**, **`Law`**, and **`Lens`** — paired with an isolated **`6+2` Omnidirectional Asset & 3-Bay Tiling Verifier** (`scripts/verify-asset-views.ts`), with zero composite `c = a + b` scalar scores, zero arbitrary weights, and 100% mesh/ObjectID/file root-cause traceability.

---

## 1. Three Orthogonal Concepts + Isolated `6+2` Asset Rig

| Concept | Physical Role | Canonical Artifact | Runner |
|---|---|---|---|
| **`Datum`** | Real-world metric scale gauges (`1 unit = 1 m`), vetted reference keyframes, sun azimuth/elevation, horizon closure contract, and calibrated cameras (`hero`, `oblique_45`, `ortho_top`) | `src/scenes/<id>/datum.json` + `src/scenes/<id>/refs/*.png` | Read by both `verify-law.ts` and `verify-lens.ts` |
| **`Law`** | Pure Node (`< 1s`, zero browser) geometric, per-mesh bevel/box, `hero` + omnidirectional `oblique_45`/360° horizon closure, structural attachment, shift-invariant `src/styles/` AST, and world-space camera-invariant `src/scenes/` baking invariants across 100% of scene meshes and sources | `eval/static/types.ts`, `eval/static/geometryMath.ts`, `eval/static/lawChecks.ts`, `eval/static/styleSourceAudit.ts` | `scripts/verify-law.ts` (`npm run verify:law`) |
| **`Lens v5`** | Headless GPU (`WebGPU` / `WebGL2`) per-`ObjectID` & 2-body OKLab `[-12px, +16px]` boundary continuity bounds (`contactMode`), `--clay-hierarchy` Gate 2 value/cavity checks (`DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`), `MULTI_SCALE_DETAIL_SPECTRUM` (3px-eroded Laplacian HF RMS & `12..48 px` periodic autocorrelation anti-tiling), modular instance variation, radiometric bounce & silhouette integration, `背景美術` Kuwahara coherence, `+90°` relight honesty, and comparison strips | `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `eval/static/lensMetrics.ts`, `eval/static/lensChecks.ts`, `eval/static/lensBrowserHarness.ts` | `scripts/verify-lens.ts` (`npm run verify:lens`, `--clay-hierarchy`) |
| **`6+2` Asset Rig** | Isolated Neutral CIE D65 PhysicalSkyPMREM + Key/Fill LookDev rig (Clay+Crease & D65 Material modes), rendering Tier-1 `6+2` (`4×2`) contact sheets and Tier-2 `4-View + 3-Bay Tiling Seam (-pitch, 0, +pitch)` (`2×2` + `1.000 mm/px` seam continuity pass) | `eval/static/assetRig.ts`, `eval/static/assetBrowserHarness.ts`, `eval/static/asset-harness.html` | `scripts/verify-asset-views.ts` (`npx tsx scripts/verify-asset-views.ts`) |

### Lexicographical Short-Circuit & 100% Coverage Ledger

```mermaid
flowchart LR
  D["Datum<br/>datum.json + refs/"] --> LAW["1 · Law (&lt;1s Node)<br/>Topology · &gt;=8mm Solids · Ortho-Box Ban<br/>Attachment Graph · Gauges · 3-Scale · Horizon Closure<br/>Shift-Invariant Style-Op AST Check"]
  LAW -->|"ANY FAIL → BLOCK"| FAULT_L["Structured Faults<br/>owner: GEOMETRY | LAYOUT | MATERIAL"]
  LAW -->|"100% PASS"| LENS["2 · Lens (~4–12s GPU)<br/>Raw AOVs + 2-Body Boundary Coupling<br/>Instance Variation + Beauty &amp; Relight +90°"]
  LENS -->|"ANY FAIL → BLOCK"| FAULT_O["Structured Faults<br/>owner: MATERIAL | LIGHT"]
  LENS -->|"100% PASS"| STRIPS["3 Full-Res Strips<br/>strip-clay · strip-beauty · strip-honesty"]
```

1. **No `c = a + b` hiding**: Scene-wide averages let a noisy tree hide a flat plastic platform floor next to it. `Lens` aggregates AOV pixels **per 24-bit `ObjectID`** on every visible mesh covering `>= 0.5%` of hero pixels (`unknownObjectIdPixels === 0`, `samples: 0` un-aliased ID pass).
2. **No silent skips or `transmissive` immunity**: `coverage.checkedMeshes === coverage.totalMeshes` in both `LawReport` and `LensReport`. Every optical class (`dielectric`, `metal`, `transmissive`, `emissive`) is audited without escape hatches.
3. **True post-stack & PMREM relight parity**: `eval/static/lensBrowserHarness.ts` renders the 5 data AOVs (`ObjectID`, `Albedo`, `RoughnessMetalness`, `WorldNormal`, `LinearDepth`) and `Clay` completely raw (zero post-processing distortion), while `Beauty` and `Relight +90°` invoke the scene's `renderBeauty(renderer, scene, camera)` (`AdaptivePostStack`) and `onRelight(sunAzimuthDeg, sunElevationDeg)` (`PMREM` HDR sky sync) hooks when exported.
4. **Lexicographical short-circuit**: `scripts/verify-lens.ts` runs `evaluateSceneLaw()` first by default; any `Law` failure returns `status: "BLOCKED_BY_LAW"` immediately without launching Chromium.
5. **Physical root-cause attribution**: Every failure emits a `Fault` record (`eval/static/types.ts`) with `owner` in `"GEOMETRY"` | `"LAYOUT"` | `"MATERIAL"` | `"LIGHT"`.

---

## 2. `Datum` Schema (`datum.json`)

Each static environment scene ships a concise `datum.json` alongside motion-blur-screened `1920×1080` reference frames in `refs/`. See [`src/scenes/017-koenji-ruins-anime/datum.json`](../src/scenes/017-koenji-ruins-anime/datum.json) and [`src/scenes/018-koenji-golden-photoreal/datum.json`](../src/scenes/018-koenji-golden-photoreal/datum.json).

Required fields (`DatumSpec` in `eval/static/types.ts`):
- `sceneId`, `title`, `lens` (`"photoreal"` | `"anime"`), `units` (`"meters"`).
- `heroReference` and `references[]` (relative paths under the scene directory, visually screened with `read_file`).
- `sun`: `{ azimuthDeg, elevationDeg }` (baseline key-light orientation; `Lens` rotates azimuth by `+90°` for relight verification).
- `cameras`: `hero` (perspective), `oblique_45` (45° overview perspective), and `ortho_top` (orthographic plan view with `orthoHalfHeight`).
- `gauges`: physical architectural rulers (`inner-gap-x`, `inner-gap-z`, `top-offset-y`, `vertical-clearance`, `center-dist-xz`, `min-span-xz`, `span-x/y/z`) with `[minM, maxM]` metric tolerance bands.
- `horizonClosure` *(optional)*: defaults to `true` for all real scenes; `false` is permitted solely in tiny unit self-test fixtures that intentionally omit a full city horizon.

---

## 3. `Law` Rule Catalog (`scripts/verify-law.ts`)

Runs in pure Node in `< 1s` on exported `.glb` assets or Three.js scene modules:

| Rule ID | Physical Invariant | Owner |
|---|---|---|
| `TOPOLOGY_INTEGRITY` | Finite vertex positions, normals, and world matrices (0 `NaN`/`Inf`), valid triangle indices, 0 zero-area degenerate triangles, positive transform determinant (`det > 0`), and UVs present on textured meshes. | `GEOMETRY` |
| `SOLID_MIN_THICKNESS` | Every solid mesh (`"ground"`, `"rest"`, `"anchor"`) must be a closed shell with minimum oriented/raycast wall thickness `>= 8.0 mm` (`0.008 m`). Only explicit `"foliage-card"`, `"water-plane"`, and `"decal"` meshes are non-solid. | `GEOMETRY` |
| `VISIBLE_BACKFACE` | Zero inward-facing backface exposures on solid meshes from calibrated camera raycasts. | `GEOMETRY` |
| `PER_OBJECT_ORTHO_BOX_BAN` | Every non-ground/non-track solid mesh with hero camera hit share `>= 1.2%` OR surface area `>= 2.0 m²` cannot be an un-beveled orthogonal `BoxGeometry`: fails whenever `orthoTriadAreaShare > 0.90` (within `5°` of OBB `±X/±Y/±Z`) AND closed interior `[8°, 82°]` dihedral bevel density `bevelCreaseMPerM2 < 0.35 m/m²` (open `normals.length === 1` edges strictly excluded). | `GEOMETRY` |
| `ATTACHMENT_REST_EMBED` | `"rest"` meshes sit on a supporting surface beneath their XZ footprint within `[-2.0 mm, +15.0 mm]` signed embed. | `LAYOUT` |
| `ATTACHMENT_ANCHOR_EMBED` | `"anchor"` meshes intersect a structural peer within `[2.0 mm, 100.0 mm]` 3D OBB SAT embed. | `LAYOUT` |
| `ATTACHMENT_DEEP_COLLISION` | No pair of solid meshes may interpenetrate deeper than `100.0 mm` (`0.100 m`). | `LAYOUT` |
| `ATTACHMENT_UNGROUNDED_ISLAND` | Every visible mesh must have a valid attachment path reaching a `"ground"` root component (zero floating islands). | `LAYOUT` |
| `DATUM_SCALE_GAUGE` | Every declared `datum.json` gauge measures within `bandM`, reporting exact millimeter delta on failure. | `LAYOUT` |
| `GEOMETRIC_DENSITY_3SCALE` | Inside the hero camera frustum, solid geometry must span Macro (`> 2 m`), Meso (`0.1–2 m`), and Micro (`5–100 mm`) scales with closed interior dihedral structural creases (`>= 8°`, `edge.normals.length >= 2` — `foliage-card` open edges never count) and `macroShare <= 90%`. | `GEOMETRY` |
| `FRUSTUM_HORIZON_CLOSURE` | Deterministic sub-horizon ray grid (`pitch ∈ [-15°, -0.4°]`) from the `hero` camera must hit solid or `water-plane` geometry across 100% of rays (`subHorizonVoidShare === 0`, zero `t = ∞` void leaks). | `LAYOUT` |
| `OMNIDIRECTIONAL_HORIZON_CLOSURE` | Extends horizon closure (`eval/static/lawChecks.ts`) across **BOTH** `datum.cameras.oblique_45` (`pitch ∈ [-22°, -1.5°]`, plus elevated 45° orbit fallback) **AND** an 8-azimuth `0°..315°` 360° roam envelope around platform center; rejects floating rectangular island slabs. | `LAYOUT` |
| `NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS` | Static TypeScript lexer/AST audit (`eval/static/styleSourceAudit.ts`) across all `.ts` files under `src/styles/` imported by the scene: bans hardcoded scene world-coordinate offsets (`p.x.add(2.85)`, `p.y.sub(1.099)`), fixed X/Z world region gates, and coordinate array tables (`canopyBayZs`), while allowing shift-invariant frequency tiling (`positionWorld.mul(scale)`), normal vectors (`normalWorld.y`), and uniform-bounded `WorldCouplingField` texture sampling. | `MATERIAL` |
| `NO_CAMERA_DEPENDENT_SCENE_BAKING` | Static TypeScript AST audit (`eval/static/styleSourceAudit.ts`) across `src/scenes/<id>/`: bans camera-frustum or hero-camera dependencies (`camInvWorld`, `cameras.hero`, `.project()`, `edgePxSq`, `dCam <= 40m` cutoffs) inside geometry subdivision or vertex Contact AO (`aAutoOcc`) baking loops. Seam subdivision and Contact AO must be 100% world-space camera-invariant. | `GEOMETRY` |

---

## 4. `Lens` Symmetric Profiles & N-Body Coupling Rules (`scripts/verify-lens.ts`)

`eval/lenses/photoreal.json` and `eval/lenses/anime.json` share the exact `LensProfile` schema across all 8 GPU passes (`ObjectID`, `Albedo`, `RoughnessMetalness`, `WorldNormal`, `LinearDepth`, `Clay`, `Beauty`, `Relight +90°`):

| Rule ID | `photoreal.json` Bound | `anime.json` (`背景美術` Painterly Background) Bound | Owner |
|---|---|---|---|
| `OBJECT_ID_BLEED` | `0` corrupted/MSAA-blended ID pixels | `0` corrupted/MSAA-blended ID pixels | `LIGHT` |
| `ALBEDO_PHYSICAL_BAND` | Dielectric `35–235 sRGB` (`[0.017, 0.82]` linear); raw metal `180–255 sRGB` | Dielectric `28–250 sRGB` (`[0.012, 0.96]` linear); metal `140–255 sRGB` | `MATERIAL` |
| `METALLIC_POLARIZATION` | `<= 15%` pixels in mid-gray metallic `[0.12, 0.85]` | `<= 20%` pixels in mid-gray metallic `[0.12, 0.85]` | `MATERIAL` |
| `ALBEDO_INTRA_FACE_NOISE` | `[0.0, 0.35]` | `[0.0, 0.14]` (allows hand-painted gouache/poster-color washes) | `MATERIAL` |
| `SURFACE_ROUGHNESS_VARIANCE` | Large surfaces (`>= 2%` screen) roughness IQR `[0.05, 0.55]` | Large surfaces roughness IQR `[0.0, 0.24]` | `MATERIAL` |
| `MICRO_NORMAL_HF_BOUND` | `[0.002, 0.45]` | `[0.0, 0.045]` (detail belongs in silhouettes, creases & gouache strokes) | `MATERIAL` |
| `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE` | Solid `ObjectID` (`>= 2.0%` screen): requires edge/curvature coupling (`\|Δrough_edge\| >= 0.06` OR `\|Δalbedo_edge\| >= 0.04`) OR de-foreshortened `8×8` structure tensor anisotropy `P85((λ1 - λ2)/(λ1 + λ2 + ε)) >= 0.55` (rejects isotropic 3D Perlin cloud noise `< 0.30`) | Disabled (`enabled: false`) | `MATERIAL` |
| `TRANSMISSIVE_AND_GRAZING_OPTICS` | `transmissive` (`>= 0.5%` screen): reflection contrast `P95/P15 >= 2.2` & spatial gradient `gradP75 >= 0.015`. Plus smooth (`roughness <= 0.45`) or metallic surfaces at `N·V <= 0.35` or `N·H >= 0.92`: `P95(beautyLin) >= min(P50(albedoLin) * 1.40, 0.78)` | `transmissive` (`>= 0.5%` screen): reflection contrast `P95/P15 >= 2.2` & spatial gradient `gradP75 >= 0.015` (`grazingSpecularEnabled: false`) | `MATERIAL` |
| `SHADING_TERMINATOR_PROFILE` | `[0.04, 0.85]` (smooth continuous PBR falloff) | `[0.16, 1.00]` (structured gouache light/shadow washes) | `MATERIAL` |
| `CEL_VALUE_CLUSTERS` | `1–8` modes | `2–6` distinct painterly tonal clusters | `LIGHT` |
| `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM` | Lit+shadow solids (`>= 1.5%` screen): `P90/P10(beautyLin/albedoLin) >= 2.4` & warm/cool `ΔHue >= 6°`. Full-scale (`>= 0.5%` screen) 3D concave solid seams (`\|Δdepth\| <= 0.12 m`, `n_i · n_j < 0.82`) within `3px`: `contactAoDrop >= 0.16` | Lit+shadow solids (`>= 1.5%` screen): `P90/P10 >= 2.2` & warm/cool `ΔHue >= 14°`. Full-scale (`>= 0.5%` screen) 3D concave solid seams within `3px`: `contactAoDrop >= 0.10` | `LIGHT` |
| `INSTANCE_VARIATION` | Modular solid non-emissive families (`>= 3` visible instances at `>= 0.25%` screen share after stripping trailing numeric/bay indices): unweighted $L_\infty$ `crossInstanceSpread >= 0.058` across median `albedoLin`, ambient `beautyLin/albedoLin`, `roughness`, warm-cool tint & chroma | Modular solid non-emissive families (`>= 3` visible instances at `>= 0.25%` screen share): unweighted $L_\infty$ `crossInstanceSpread >= 0.045` | `MATERIAL` |
| `CROSS_BOUNDARY_COUPLING` | ① **2-Body Radiometric Bounce / Color Bleed** (`owner: LIGHT`): across 3D concave solid junctions (`\|Δdepth\| <= 0.15 m`, interior `n_A · n_B < 0.80`) with warm sunlit donor `A`, receiver `B`'s `4–18px` lower bounce zone requires `bounceIrradianceLift >= 0.035` & `bounceWarmBleed >= 0.022` over its `22–34px` shadow zone (preserving `1–3px` contact AO). ② **Optical Silhouette Integration** (`owner: LIGHT`): high-contrast depth edges (`ΔbeautyLin >= 0.45`, `\|Δdepth\| >= 1.5 m`) require `silhouetteSpreadPx` in `[1.25, 4.5] px`. | ① **Painterly Brushstroke Patch Coherence** (`owner: MATERIAL`): large solids (`>= 2.0%` screen) require `4px`-block gouache stroke variation in `[0.0045, 0.12]` AND `strokeCoherenceRatio >= 1.35` over `1px` Laplacian noise (rejecting both dead-flat vector plastic and raw `1px` static). ② **Painterly Silhouette Dissolution & Sunlit Light-Wrap** (`owner: LIGHT`): high-contrast silhouettes (`ΔbeautyLin >= 0.35`, `\|Δdepth\| >= 0.5 m`) require `silhouetteSpreadPx` in `[1.5, 7.5] px` & `sunlitDarkSideWrap >= 0.035`. | `LIGHT` / `MATERIAL` |
| `BOUNDARY_COLOR_CONTINUITY` | Perceptual OKLab `[-12px, +16px]` cross-boundary profiles (`eval/static/lensChecks.ts`) respecting `mesh.userData.contactMode` (`'organic-grow' \| 'weathered-rest' \| 'clean-gasket'`): ① **No Achromatic Black Moat**: reject `[-3px, +3px]` unlit albedo crush `< 0.35×` (`MATERIAL`) OR beauty chroma/shading crush (`C_groove/max(C_shoulder, 0.018) < 0.40` or `grooveShadingRatio < 0.24 & grooveS < 0.10`, `LIGHT`). ② **Organic Root Continuity (`organic-grow`)**: `P75(ΔE_oklab_2px) <= 0.14` (`MATERIAL`). ③ **Monotonic `0cm`-Start Ground Bounce**: `[2..6px]` bounce pull `>= 0.80 × [8..16px]` pull (`LIGHT`, catching `seamClear` `0–11cm` gaps). | Same black-moat (`0.35×` albedo / `0.40` chroma / `0.24` shading ratio) & monotonic `0cm` bounce checks, with `organic-grow` threshold `P75(ΔE_oklab_2px) <= 0.16`. | `MATERIAL` / `LIGHT` |
| `DEPTH_PLANE_VALUE_SEPARATION` *(v5)* | Non-sky pixels (`objectId > 0`) partitioned by camera distance into Near (`< 22 m`), Mid (`22–85 m`), and Far (`> 85 m`) bands (active when `>= 2` bands hold `>= 4%` pixels each). Asserts `bandLumaSpread >= minBandLumaSpread` OR `contrastDecayRatio >= minContrastDecay` (also enforced in `--clay-hierarchy` Gate 2). | Same band partition with `anime.json` thresholds (also enforced in `--clay-hierarchy` Gate 2). | `LIGHT` |
| `CAVITY_AND_UNDEREAVE_OCCLUSION` *(v5)* | Downward ceiling/vault/under-eave pixels (`worldNormal.y <= -0.45`, `>= 0.3%` share) vs exterior facade pixels (`worldNormal.y >= -0.15`, `>= 1.0%` share): `ceilingMedianLuma <= 0.92 * facadeMedianLuma`. | `ceilingMedianLuma <= 0.95 * facadeMedianLuma`. | `LIGHT` |
| `MULTI_SCALE_DETAIL_SPECTRUM` *(v5)* | Rough dielectrics (`>= 1.5%` screen share, `roughnessMedian >= 0.48`, `medianDepthM <= 35 m`) with **3px inward eroded `ObjectID` mask**: 2-scale `1–2 px` trimmed Laplacian HF RMS `>= minHfRms` (fails dead-smooth Gaussian plastic) AND detrended 1D row/col periodic autocorrelation peak at lags `12..48 px` `<= maxPeriodicPeak` (fails unvaried periodic brick/tile grids). | `null` (disabled) | `MATERIAL` |
| `RELIGHT_BLACK_CRUSH` | `< 2%` crushed black pixels under `+90°` sun azimuth | `< 2%` crushed black pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_WHITE_CLIP` | `< 3%` clipped white pixels under `+90°` sun azimuth | `< 4%` clipped white pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_BAKED_SHADOW_FREEZE` | `<= 5%` frozen dark shadow patch on `+90°` sunlit faces & live diffuse response | `<= 5%` frozen dark shadow patch & live cel band rotation | `LIGHT` |

### 3 Mandatory Full-Resolution Comparison Strips

Every full `verify-lens.ts` run writes 1:1 native-resolution side-by-side PNG strips (and `--clay-hierarchy` writes `strip-clay-hierarchy.png`):
1. `strip-clay.png` — `[Reference Frame]` vs `[Same-Camera Clay + Structural Crease Edges]`
2. `strip-beauty.png` — `[Reference Frame]` vs `[Same-Camera Beauty (AdaptivePostStack)]`
3. `strip-honesty.png` — `[Hero Relight (+90° Sun Azimuth)]` vs `[oblique_45 Full Overview]`
4. `strip-clay-hierarchy.png` *(Gate 2 `--clay-hierarchy`)* — `[Reference Frame / Clay + Crease]` vs `[Neutral #808080 Clay Hierarchy (Live Lights/Shadows/AO/Fog)]`

---

## 5. Isolated `6+2` Omnidirectional Asset & 3-Bay Tiling Verifier (`scripts/verify-asset-views.ts`)

Independent of scene context (`eval/static/assetRig.ts`), standalone and modular assets are rendered under a **Pure Neutral CIE D65 PhysicalSkyPMREM + Key/Fill LookDev rig** (zero horizon/sunset tint) in both **Clay+Crease** (`18°` edges) and **D65 Material** modes:

- **Tier-1 `6+2` Contact Sheet (`4×2`)**: `Front (0°)`, `Right (+90°)`, `Back (180°)`, `Left (270°)`, `Top (+90° pitch, 18° FOV)`, `Bottom / Plinth (-78° pitch)`, `Upper-3/4 (+35°/+28°)`, `Lower-3/4 (-145°/-22°)`.
- **Tier-2 `4-View + 3-Bay Tiling Seam` (`2×2`)**: `Front-3/4`, `Back-3/4`, `Top (+90°)`, and `3-Bay Tiling (-pitch, 0, +pitch)` plus a dedicated `1.000 mm/px` orthographic join pass.

| Rule ID | Physical Invariant | Owner |
|---|---|---|
| `BACK_AND_TOP_DETAIL_PARITY` | `Back` / `Back-3/4` and `Top` Clay+Crease edge energy, luma relief, and depth variance must not collapse relative to `Front` (`edgeRatio >= 0.25` OR `(lumaRatio >= 0.35 & depthRatio >= 0.20)` with non-flat relief), rejecting blank backplates and featureless roof boxes. | `GEOMETRY` |
| `INTRINSIC_D65_ALBEDO_CALIBRATION` | Dielectric unlit linear albedo must lie within `[0.03, 0.85]` with baked black shadow `< 0.015` share `<= 3%` and zero pre-baked uniform or top-vs-side sunset/sky color bias (`\|Δtop-side\| <= 0.20`). | `MATERIAL` |
| `MODULAR_3BAY_SEAM_CONTINUITY` | Tier-2 modular join (`-pitch, 0, +pitch`) must exhibit zero background void crack (`gap <= 2.0 mm` & `medianDepthStep <= 15.0 mm`). | `GEOMETRY` |

---

## 6. CLI Usage & Calibration Self-Tests

```bash
# Pure-Node Law verification (<1s, 15 positive + negative fixtures incl. camera-invariant baking & 360deg closure)
npm run verify:law -- --scene 017-koenji-ruins-anime --out renders/law-017.json
npm run verify:law -- --self-test

# Headless GPU Lens v5 verification (runs Law first; includes Depth-Plane, Cavity, Multi-Scale Detail Spectrum)
npm run verify:lens -- --scene 018-koenji-golden-photoreal --lens photoreal
npx tsx scripts/verify-lens.ts --scene 018-koenji-golden-photoreal --clay-hierarchy
npm run verify:lens -- --self-test

# Isolated 6+2 Omnidirectional Asset & 3-Bay Tiling verification (6 self-test checks)
npx tsx scripts/verify-asset-views.ts --asset src/assets/station-bay.glb --mode tier2 --pitch 2.4
npx tsx scripts/verify-asset-views.ts --self-test

# Combined static calibration self-test gate (38 checks across Law & Lens)
npm run verify:static:self-test
```

*(Note: Dynamic simulation entities additionally use the fixed-timestep 4-Domain Tick DAG primitives in `src/runtime/SimulationKernel.ts` and `eval/dynamic/` — `fsmModelChecker.ts`, `stlMonitor.ts`, and `signals.ts`.)*
