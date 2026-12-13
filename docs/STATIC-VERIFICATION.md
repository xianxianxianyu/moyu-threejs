# `moyu-threejs` — Static Environment Formal Verification (`Datum · Law · Lens`)

> **Version**: `3.0 (Ratchet v2)` · **Parent spec**: [`ARCHITECTURE.md`](../ARCHITECTURE.md)
> **Archive**: [`docs/archive/v1-static-2x2/`](archive/v1-static-2x2/ARCHIVE-NOTE.md)

Static 3D environment verification in `moyu-threejs` uses **three orthogonal physical concepts** — **`Datum`**, **`Law`**, and **`Lens`** — with zero composite `c = a + b` scalar scores, zero arbitrary weights, zero tier badges, zero crypto-holdout theater, and 100% mesh/ObjectID root-cause traceability.

---

## 1. Three Orthogonal Concepts

| Concept | Physical Role | Canonical Artifact | Runner |
|---|---|---|---|
| **`Datum`** | Real-world metric scale gauges (`1 unit = 1 m`), vetted reference keyframes, sun azimuth/elevation, horizon closure contract, and calibrated cameras (`hero`, `oblique_45`, `ortho_top`) | `src/scenes/<id>/datum.json` + `src/scenes/<id>/refs/*.png` | Read by both `verify-law.ts` and `verify-lens.ts` |
| **`Law`** | Pure Node (`< 1s`, zero browser) geometric, per-mesh bevel/box, sub-horizon closure & structural invariants across 100% of scene meshes | `eval/static/types.ts`, `eval/static/geometryMath.ts` | `scripts/verify-law.ts` (`npm run verify:law`) |
| **`Lens`** | Headless GPU (`WebGPU` / `WebGL2`) per-`ObjectID` AOV optical & craft bounds, live `AdaptivePostStack` beauty/relight evaluation, `+90°` sun azimuth relight honesty, and 3 full-resolution comparison strips | `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `eval/static/lensMetrics.ts`, `eval/static/lensBrowserHarness.ts` | `scripts/verify-lens.ts` (`npm run verify:lens`) |

### Lexicographical Short-Circuit & 100% Coverage Ledger

```mermaid
flowchart LR
  D["Datum<br/>datum.json + refs/"] --> LAW["1 · Law (&lt;1s Node)<br/>Topology · &gt;=8mm Solids · Ortho-Box Ban<br/>Attachment Graph · Gauges · 3-Scale · Horizon Closure"]
  LAW -->|"ANY FAIL → BLOCK"| FAULT_L["Structured Faults<br/>owner: GEOMETRY | LAYOUT"]
  LAW -->|"100% PASS"| LENS["2 · Lens (~4–12s GPU)<br/>Raw AOVs + AdaptivePostStack Beauty &amp; Relight +90°"]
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

---

## 4. `Lens` Symmetric Profiles & Per-ObjectID Rules (`scripts/verify-lens.ts`)

`eval/lenses/photoreal.json` and `eval/lenses/anime.json` share the exact `LensProfile` schema across all 8 GPU passes (`ObjectID`, `Albedo`, `RoughnessMetalness`, `WorldNormal`, `LinearDepth`, `Clay`, `Beauty`, `Relight +90°`):

| Rule ID | `photoreal.json` Bound | `anime.json` Bound | Owner |
|---|---|---|---|
| `OBJECT_ID_BLEED` | `0` corrupted/MSAA-blended ID pixels | `0` corrupted/MSAA-blended ID pixels | `LIGHT` |
| `ALBEDO_PHYSICAL_BAND` | Dielectric `35–235 sRGB` (`[0.017, 0.82]` linear); raw metal `180–255 sRGB` | Dielectric `28–250 sRGB` (`[0.012, 0.96]` linear); metal `140–255 sRGB` | `MATERIAL` |
| `METALLIC_POLARIZATION` | `<= 15%` pixels in mid-gray metallic `[0.12, 0.85]` | `<= 20%` pixels in mid-gray metallic `[0.12, 0.85]` | `MATERIAL` |
| `ALBEDO_INTRA_FACE_NOISE` | `[0.0, 0.35]` | `[0.0, 0.035]` (clean hand-painted flat/gradient faces) | `MATERIAL` |
| `SURFACE_ROUGHNESS_VARIANCE` | Large surfaces (`>= 2%` screen) roughness IQR `[0.05, 0.55]` | Large surfaces roughness IQR `[0.0, 0.08]` | `MATERIAL` |
| `MICRO_NORMAL_HF_BOUND` | `[0.002, 0.45]` | `[0.0, 0.028]` (detail belongs in geometry silhouettes & creases) | `MATERIAL` |
| `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE` | Solid `ObjectID` (`>= 2.0%` screen): requires edge/curvature coupling (`\|Δrough_edge\| >= 0.06` OR `\|Δalbedo_edge\| >= 0.04`) OR de-foreshortened `8×8` structure tensor anisotropy `P85((λ1 - λ2)/(λ1 + λ2 + ε)) >= 0.55` (rejects isotropic 3D Perlin cloud noise `< 0.30`) | Disabled (`enabled: false`) | `MATERIAL` |
| `TRANSMISSIVE_AND_GRAZING_OPTICS` | `transmissive` (`>= 0.5%` screen): reflection contrast `P95/P15 >= 2.2` & spatial gradient `gradP75 >= 0.015`. Plus smooth (`roughness <= 0.45`) or metallic surfaces at `N·V <= 0.35` or `N·H >= 0.92`: `P95(beautyLin) >= min(P50(albedoLin) * 1.40, 0.78)` | `transmissive` (`>= 0.5%` screen): reflection contrast `P95/P15 >= 2.2` & spatial gradient `gradP75 >= 0.015` (`grazingSpecularEnabled: false`) | `MATERIAL` |
| `SHADING_TERMINATOR_PROFILE` | `[0.04, 0.85]` (smooth continuous PBR falloff) | `[0.55, 1.00]` (crisp cel plateau concentration) | `MATERIAL` |
| `CEL_VALUE_CLUSTERS` | `1–8` modes | `2–4` distinct cel shading clusters | `LIGHT` |
| `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM` | Lit+shadow solids (`>= 1.5%` screen): `P90/P10(beautyLin/albedoLin) >= 2.4` & warm/cool `ΔHue >= 6°`. Full-scale (`>= 0.5%` screen) 3D concave solid seams (`\|Δdepth\| <= 0.12 m`, `n_i · n_j < 0.82`) within `3px`: `contactAoDrop >= 0.16` | Lit+shadow solids (`>= 1.5%` screen): `P90/P10 >= 2.2` & warm/cool `ΔHue >= 14°`. Full-scale (`>= 0.5%` screen) 3D concave solid seams within `3px`: `contactAoDrop >= 0.10` | `LIGHT` |
| `RELIGHT_BLACK_CRUSH` | `< 2%` crushed black pixels under `+90°` sun azimuth | `< 2%` crushed black pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_WHITE_CLIP` | `< 3%` clipped white pixels under `+90°` sun azimuth | `< 4%` clipped white pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_BAKED_SHADOW_FREEZE` | `<= 5%` frozen dark shadow patch on `+90°` sunlit faces & live diffuse response | `<= 5%` frozen dark shadow patch & live cel band rotation | `LIGHT` |

### 3 Mandatory Full-Resolution Comparison Strips

Every `verify-lens.ts` run writes 1:1 native-resolution side-by-side PNG strips:
1. `strip-clay.png` — `[Reference Frame]` vs `[Same-Camera Clay + Structural Crease Edges]`
2. `strip-beauty.png` — `[Reference Frame]` vs `[Same-Camera Beauty (AdaptivePostStack)]`
3. `strip-honesty.png` — `[Hero Relight (+90° Sun Azimuth)]` vs `[oblique_45 Full Overview]`

---

## 5. CLI Usage & Calibration Self-Tests

```bash
# Pure-Node Law verification (<1s, 9 positive + negative fixtures)
npm run verify:law -- --scene 017-koenji-ruins-anime --out renders/law-017.json
npm run verify:law -- --self-test

# Headless GPU Lens verification (runs Law first by default and short-circuits on Law FAIL; 12 self-test checks)
npm run verify:lens -- --scene 018-koenji-golden-photoreal --lens photoreal
npm run verify:lens -- --self-test

# Combined static calibration self-test gate (21 checks across Law & Lens)
npm run verify:static:self-test
```

*(Note: Dynamic simulation entities additionally use the fixed-timestep 4-Domain Tick DAG primitives in `src/runtime/SimulationKernel.ts` and `eval/dynamic/` — `fsmModelChecker.ts`, `stlMonitor.ts`, and `signals.ts`.)*
