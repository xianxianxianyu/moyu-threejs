# `moyu-threejs` — Static Environment Formal Verification (`Datum · Law · Lens`)

> **Version**: `3.0` · **Parent spec**: [`ARCHITECTURE.md`](../ARCHITECTURE.md)
> **Archive**: [`docs/archive/v1-static-2x2/`](archive/v1-static-2x2/ARCHIVE-NOTE.md)

Static 3D environment verification in `moyu-threejs` uses **three orthogonal physical concepts** — **`Datum`**, **`Law`**, and **`Lens`** — with zero composite `c = a + b` scalar scores, zero arbitrary weights, zero tier badges, zero crypto-holdout theater, and 100% mesh/ObjectID root-cause traceability.

---

## 1. Three Orthogonal Concepts

| Concept | Physical Role | Canonical Artifact | Runner |
|---|---|---|---|
| **`Datum`** | Real-world metric scale gauges (`1 unit = 1 m`), vetted reference keyframes, sun azimuth/elevation, and calibrated cameras (`hero`, `oblique_45`, `ortho_top`) | `src/scenes/<id>/datum.json` + `src/scenes/<id>/refs/*.png` | Read by both `verify-law.ts` and `verify-lens.ts` |
| **`Law`** | Pure Node (`< 1s`, zero browser) geometric & structural invariants across 100% of scene meshes | `eval/static/types.ts`, `eval/static/geometryMath.ts` | `scripts/verify-law.ts` (`npm run verify:law`) |
| **`Lens`** | Headless GPU (`WebGPU` / `WebGL2`) per-`ObjectID` AOV optical bounds, `+90°` sun azimuth relight honesty, and 3 full-resolution comparison strips | `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `eval/static/lensMetrics.ts` | `scripts/verify-lens.ts` (`npm run verify:lens`) |

### Lexicographical Short-Circuit & 100% Coverage Ledger

```mermaid
flowchart LR
  D["Datum<br/>datum.json + refs/"] --> LAW["1 · Law (&lt;1s Node)<br/>Topology · &gt;=8mm Solids<br/>Attachment Graph · Gauges · 3-Scale"]
  LAW -->|"ANY FAIL → BLOCK"| FAULT_L["Structured Faults<br/>owner: GEOMETRY | LAYOUT"]
  LAW -->|"100% PASS"| LENS["2 · Lens (~4–12s GPU)<br/>Per-ObjectID AOVs + Relight +90°"]
  LENS -->|"ANY FAIL → BLOCK"| FAULT_O["Structured Faults<br/>owner: MATERIAL | LIGHT"]
  LENS -->|"100% PASS"| STRIPS["3 Full-Res Strips<br/>strip-clay · strip-beauty · strip-honesty"]
```

1. **No `c = a + b` hiding**: Scene-wide averages let a noisy tree hide a flat plastic platform floor next to it. `Lens` aggregates AOV pixels **per 24-bit `ObjectID`** on every visible mesh covering `>= 0.5%` of hero pixels (`unknownObjectIdPixels === 0`, `samples: 0` un-aliased ID pass).
2. **No silent skips**: `coverage.checkedMeshes === coverage.totalMeshes` in both `LawReport` and `LensReport`. There is no `excluded` or `unsupported` escape hatch.
3. **Lexicographical short-circuit**: `scripts/verify-lens.ts` runs `evaluateSceneLaw()` first by default; any `Law` failure returns `status: "BLOCKED_BY_LAW"` immediately without launching Chromium.
4. **Physical root-cause attribution**: Every failure emits a `Fault` record (`eval/static/types.ts`):
   ```json
   {
     "stage": "LAW | LENS",
     "rule": "SURFACE_ROUGHNESS_VARIANCE",
     "status": "FAIL",
     "mesh": "platform_deck",
     "material": "plastic_flat_platform_mat",
     "worldPos": [-2.6, 0.53, 0],
     "screenSharePct": 22.84,
     "measured": 0,
     "expectedBand": [0.05, 0.55],
     "bboxPx": [0, 312, 811, 719],
     "physicalCause": "Large surface \"platform_deck\" (22.84% screen share) has flat plastic roughness IQR=0 (< 0.05); add world-space multi-scale roughness breakup.",
     "owner": "MATERIAL"
   }
   ```
   Allowed `owner` values: `"GEOMETRY"` | `"LAYOUT"` | `"MATERIAL"` | `"LIGHT"`.

---

## 2. `Datum` Schema (`datum.json`)

Each static environment scene ships a concise `datum.json` (~30–35 lines) alongside 3–4 motion-blur-screened `1920×1080` reference frames in `refs/`. See [`src/scenes/017-koenji-ruins-anime/datum.json`](../src/scenes/017-koenji-ruins-anime/datum.json) and [`src/scenes/018-koenji-golden-photoreal/datum.json`](../src/scenes/018-koenji-golden-photoreal/datum.json).

Required fields (`DatumSpec` in `eval/static/types.ts`):
- `sceneId`, `title`, `lens` (`"photoreal"` | `"anime"`), `units` (`"meters"`).
- `heroReference` and `references[]` (relative paths under the scene directory, visually screened with `read_file`).
- `sun`: `{ azimuthDeg, elevationDeg }` (baseline key-light orientation; `Lens` rotates azimuth by `+90°` for relight verification).
- `cameras`: `hero` (perspective), `oblique_45` (45° overview perspective), and `ortho_top` (orthographic plan view with `orthoHalfHeight`).
- `gauges`: physical architectural rulers (`inner-gap-x`, `inner-gap-z`, `top-offset-y`, `vertical-clearance`, `center-dist-xz`, `min-span-xz`, `span-x/y/z`) with `[minM, maxM]` metric tolerance bands.

---

## 3. `Law` Rule Catalog (`scripts/verify-law.ts`)

Runs in pure Node in `< 1s` on exported `.glb` assets or Three.js scene modules:

| Rule ID | Physical Invariant | Owner |
|---|---|---|
| `TOPOLOGY_INTEGRITY` | Finite vertex positions, normals, and world matrices (0 `NaN`/`Inf`), valid triangle indices, 0 zero-area degenerate triangles, positive transform determinant (`det > 0`, banning unflipped `scale(-1,1,1)`), and UVs present on textured meshes. | `GEOMETRY` |
| `SOLID_MIN_THICKNESS` | Every solid mesh (`"ground"`, `"rest"`, `"anchor"`) must be a closed shell with minimum oriented/raycast wall thickness `>= 8.0 mm` (`0.008 m`). Single-sided open paper planes cannot masquerade as walls, canopies, columns, or slabs. Only explicit `"foliage-card"`, `"water-plane"`, and `"decal"` meshes are non-solid. | `GEOMETRY` |
| `VISIBLE_BACKFACE` | Zero inward-facing backface exposures on solid meshes from calibrated camera raycasts. | `GEOMETRY` |
| `ATTACHMENT_REST_EMBED` | `"rest"` meshes sit on a supporting surface beneath their XZ footprint within `[-2.0 mm, +15.0 mm]` signed embed (no floating `> 2 mm`, no deep sinking `> 15 mm`). | `LAYOUT` |
| `ATTACHMENT_ANCHOR_EMBED` | `"anchor"` meshes (columns in concrete, cantilevered canopies on columns, hanging signs on beams, rails on sleepers) intersect a structural peer within `[2.0 mm, 100.0 mm]` 3D OBB SAT embed. | `LAYOUT` |
| `ATTACHMENT_DEEP_COLLISION` | No pair of solid meshes may interpenetrate deeper than `100.0 mm` (`0.100 m`). | `LAYOUT` |
| `ATTACHMENT_UNGROUNDED_ISLAND` | Every visible mesh must have a valid attachment path reaching a `"ground"` root component (zero floating islands). | `LAYOUT` |
| `DATUM_SCALE_GAUGE` | Every declared `datum.json` gauge measures within `bandM`, reporting exact millimeter delta on failure. | `LAYOUT` |
| `GEOMETRIC_DENSITY_3SCALE` | Inside the hero camera frustum, visible geometry must span Macro (`> 2 m`), Meso (`0.1–2 m`), and Micro (`5–100 mm`) scales with real dihedral structural creases (`>= 8°`) and `macroShare <= 90%` (bans hollow single-box whiteboxes). | `GEOMETRY` |

---

## 4. `Lens` Symmetric Profiles & Per-ObjectID Rules (`scripts/verify-lens.ts`)

`eval/lenses/photoreal.json` and `eval/lenses/anime.json` use the **exact same schema (`LensProfile`)** on the same 8 GPU passes (`ObjectID`, `Albedo`, `RoughnessMetalness`, `WorldNormal`, `LinearDepth`, `Clay`, `Beauty`, `Relight +90°`), flipping bilateral bounds where optical physics differ:

| Rule ID | `photoreal.json` Bound | `anime.json` Bound | Owner |
|---|---|---|---|
| `OBJECT_ID_BLEED` | `0` corrupted/MSAA-blended ID pixels | `0` corrupted/MSAA-blended ID pixels | `LIGHT` |
| `ALBEDO_PHYSICAL_BAND` | Dielectric `35–235 sRGB` (`[0.017, 0.82]` linear); raw metal `180–255 sRGB` | Dielectric `28–250 sRGB` (`[0.012, 0.96]` linear); metal `140–255 sRGB` | `MATERIAL` |
| `METALLIC_POLARIZATION` | `<= 15%` pixels in mid-gray metallic `[0.12, 0.85]` | `<= 20%` pixels in mid-gray metallic `[0.12, 0.85]` | `MATERIAL` |
| `ALBEDO_INTRA_FACE_NOISE` | `[0.0, 0.35]` | `[0.0, 0.035]` (clean hand-painted flat/gradient faces) | `MATERIAL` |
| `SURFACE_ROUGHNESS_VARIANCE` | Large surfaces (`>= 2%` screen) roughness IQR `[0.05, 0.55]` (catches flat plastic) | Large surfaces roughness IQR `[0.0, 0.08]` (bans noisy micro-roughness) | `MATERIAL` |
| `MICRO_NORMAL_HF_BOUND` | `[0.002, 0.45]` (requires subtle micro-relief on large surfaces) | `[0.0, 0.028]` (bans noisy micro-bump dirt; detail belongs in geometry silhouettes & creases) | `MATERIAL` |
| `SHADING_TERMINATOR_PROFILE` | `[0.02, 0.99]` | `[0.55, 1.00]` (crisp cel plateau concentration) | `MATERIAL` |
| `CEL_VALUE_CLUSTERS` | `1–16` modes | `2–4` distinct cel shading clusters | `LIGHT` |
| `SHADOW_KEY_HUE_SHIFT` | `0°–180°` | `12°–180°` (warm sunlit key vs cool sky-bounce shadow `ΔHue`) | `LIGHT` |
| `CONTACT_AO_JUNCTION` | `>= 4%` darkening at true 3D concave contact seams (`\|Δdepth\| <= 0.14 m`) | `>= 0%` | `LIGHT` |
| `RELIGHT_BLACK_CRUSH` | `< 2%` crushed black pixels under `+90°` sun azimuth | `< 2%` crushed black pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_WHITE_CLIP` | `< 3%` clipped white pixels under `+90°` sun azimuth | `< 4%` clipped white pixels under `+90°` sun azimuth | `LIGHT` |
| `RELIGHT_BAKED_SHADOW_FREEZE` | `<= 5%` frozen dark shadow patch on `+90°` sunlit faces & live diffuse response | `<= 5%` frozen dark shadow patch & live cel band rotation | `LIGHT` |

### 3 Mandatory Full-Resolution Comparison Strips

Every `verify-lens.ts` run writes 1:1 native-resolution side-by-side PNG strips (never tiny thumbnail grids):
1. `strip-clay.png` — `[Reference Frame]` vs `[Same-Camera Clay + Structural Crease Edges]`
2. `strip-beauty.png` — `[Reference Frame]` vs `[Same-Camera Beauty]`
3. `strip-honesty.png` — `[Hero Relight (+90° Sun Azimuth)]` vs `[oblique_45 Full Overview]`

---

## 5. CLI Usage & Calibration Self-Tests

```bash
# Pure-Node Law verification (<1s)
npm run verify:law -- --scene 017-koenji-ruins-anime --out renders/law-017.json
npm run verify:law -- --self-test

# Headless GPU Lens verification (runs Law first by default and short-circuits on Law FAIL)
npm run verify:lens -- --scene 018-koenji-golden-photoreal --lens photoreal
npm run verify:lens -- --self-test

# Combined static calibration self-test gate (14 positive + negative Law & Lens fixtures)
npm run verify:static:self-test
```

*(Note: Dynamic simulation entities additionally use the fixed-timestep 4-Domain Tick DAG primitives in `src/runtime/SimulationKernel.ts` and `eval/dynamic/` — `fsmModelChecker.ts`, `stlMonitor.ts`, and `signals.ts`.)*
