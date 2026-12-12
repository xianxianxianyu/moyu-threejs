# `moyu-threejs` — Procedural 3D Scene Library, 60 FPS WebGPU/WebGL2 Runtime & `Datum · Law · Lens` Verification

A Three.js (`three/webgpu` + TSL) 3D environment, automotive, and character library built on **Architecture v3.0** ([`ARCHITECTURE.md`](ARCHITECTURE.md)):

- **`Datum · Law · Lens` Static Environment Formal Verification** ([`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)): pure-Node `< 1s` geometric/structural `Law` verification (`scripts/verify-law.ts`) + headless GPU per-`ObjectID` AOV & `+90°` relight `Lens` verification (`scripts/verify-lens.ts`) with symmetric physical bounds (`eval/lenses/photoreal.json`, `eval/lenses/anime.json`) and 3 full-resolution comparison strips (`strip-clay.png`, `strip-beauty.png`, `strip-honesty.png`) — zero `c = a + b` composite scores.
- **60 FPS Universal Runtime Core** (`src/runtime/`): 14 style-agnostic WebGPU/WebGL2 acceleration & simulation modules (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `AutomotiveStudioIBL`, `BakedContactShadow`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`).
- **Reusable Craft & Asset Catalogs**: **35 style operators** (`src/styles/<style>/ops/`), **73 procedural materials** (69 LookDev-verified in `src/materials/manifest.json`), **53 promoted modular 3D assets** (`src/assets/manifest.json`), **6 families × 18 MIT normalized `StandardCarRig` vehicles** (`src/assets/vehicles/manifest.json`), and **Character Optics & Rig contracts** (`src/assets/characters/contract/characterRig.ts`).
- **Standalone Showcases & Koenji Station Blueprints**: 8 zero-network `file://` HTML showcases (`dist-showcase/`), an interactive **18-Car Horizon Festival Showroom** (`dist-site/horizon-fleet/`), and calibrated JR Chuo Line Koenji Station `Datum` blueprints for both Anime Ruins (`src/scenes/017-koenji-ruins-anime/datum.json`) and Photoreal Golden Hour (`src/scenes/018-koenji-golden-photoreal/datum.json`).

Historical v1 documentation is archived byte-exact at [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md).

---

## Quick Start

```bash
npm ci
npm run typecheck                  # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test  # Pure-Node Law self-tests (topology, >=8mm solids, attachment graph, gauges, 3-scale)
npm run verify:lens -- --self-test # Headless GPU Lens self-tests (per-ObjectID Photoreal & Anime AOVs + Relight +90°)
npm run verify:static:self-test    # Run full Law + Lens calibration self-test gate
npm run promote -- --check         # Audit material/asset manifests, files on disk & cross-refs
npm run verify:skills              # Validate docs, skills, lenses, style ops, Koenji datums & manifests

# Standalone Showcases & 18-Car Fleet Site
npm run build:showcases            # Build all 8 standalone offline HTML showcases into dist-showcase/
npm run verify:showcases           # Verify standalone showcases over file:// on WebGPU & WebGL2 (720p + Retina 2x)
npm run build:site:horizon-fleet   # Build 18-car Horizon Festival Showroom into dist-site/horizon-fleet/
npm run preview:horizon-fleet      # Serve dist-site/horizon-fleet/ locally over HTTP
npm run verify:horizon-fleet       # Verify 18-car Horizon Fleet Showroom on WebGPU & WebGL2

# Asset & Reference Utilities
npm run fetch:refs -- --help       # Reference pack downloader & image header resolution verifier
npm run gen:car:gt01               # Generate & normalize Blender 5.3 SubD Moyu GT-01 Apex GLB
npm run gen:car:ferrari-articulated # Generate Level 2 articulated Ferrari 458 Spider GLB + joints.json
npm run ingest:car -- --help       # Clean-room Car GLB normalizer & StandardCarRig validator
npm run dev                        # Interactive Vite dev server
```

---

## Static Verification (`Datum · Law · Lens`)

| Stage | Command | What It Verifies |
|---|---|---|
| **`Datum`** | `src/scenes/<id>/datum.json` | Metric gauges (`rail_gauge`, `platform_height`, `safety_rail_height`, `tactile_tile_width`, `canopy_clearance`, `column_bay_spacing`), screened `refs/*.png`, sun angles, calibrated `hero` / `oblique_45` / `ortho_top` cameras. |
| **`Law`** | `npm run verify:law -- --scene <id>` | `< 1s` pure Node across 100% of meshes (`checkedMeshes === totalMeshes`): finite topology, `>= 8 mm` closed solid thickness (paper-wall ban), outward winding, `"ground" \| "rest" \| "anchor"` attachment graph (`[-2, +15] mm` rest, `[2, 100] mm` anchor, `> 100 mm` collision ban, 0 floating islands), gauge deltas in mm, and Macro/Meso/Micro dihedral crease density. |
| **`Lens`** | `npm run verify:lens -- --scene <id> --lens <photoreal\|anime>` | Runs `Law` first (lexicographical short-circuit on failure), captures un-aliased 24-bit `ObjectID` (`0` bleed pixels), `Albedo`, `Roughness/Metalness`, `WorldNormal`, `LinearDepth`, `Clay`, `Beauty`, and `Relight (+90°)`, checks every visible mesh (`>= 0.5%` pixels) independently against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`, and writes full-res `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png`. |

See [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md) for the complete rule catalog and `Fault` JSON schema.

---

## Standalone Deliverables (`file://` WebGPU + WebGL2)

Open any built showcase directly via `file://` (WebGPU by default; append `?backend=webgl` for WebGL2, `?quality=native|balanced|perf` for DPR tier):

- **Vice Ocean Drive Post-Rain Blue Hour (`005-vice-ocean-drive-7r`)**: `dist-showcase/vice-ocean-drive-7r.html`
- **Shinkai Coastal Boardwalk & Rainbow Terraces (`006-shinkai-coastal-anime`)**: `dist-showcase/shinkai-coastal-anime-7r.html`
- **Battlefield Urban Combat Ruins (`011-battlefield-urban-ruins`)**: `dist-showcase/battlefield-urban-ruins-7r.html`
- **Hypercar Track LookDev & 480 Hz 6-DOF Physics (`012-hypercar-track-lookdev`)**: `dist-showcase/hypercar-track-lookdev-7r.html`
- **Moyu GT-01 Apex Blender 5.3 SubD Hypercar**: `dist-showcase/moyu-gt01-blender-car-7r.html`
- **Horizon Festival 18-Car Playable Showroom (`013-horizon-fleet-showroom`)**: `dist-site/horizon-fleet/` (`src/assets/vehicles/renders/horizon-18-fleet-master.png`)
- **Automotive Photorealism Benchmark (`014-automotive-photoreal-benchmark`)**: `dist-showcase/automotive-photoreal-benchmark-7r.html`
- **Level 2 Industrial Assembly Ferrari 458 Spider (`015-ferrari-industrial-assembly`)**: `dist-showcase/ferrari-industrial-assembly-7r.html`
- **Character Optics Lab (`016-character-optics-lab`)**: `dist-showcase/character-optics-lab-7r.html`

---

## Koenji Station Stage A Blueprints (`2.mp4` Twin Variants)

| Scene ID | Lens | Blueprint & Vetted 1080p Keyframes |
|---|---|---|
| **`017-koenji-ruins-anime`** | `anime` | `src/scenes/017-koenji-ruins-anime/datum.json` · Hero: `src/scenes/017-koenji-ruins-anime/refs/hero-01-koenji-sign-platform.png` (+ 3 supporting refs) |
| **`018-koenji-golden-photoreal`** | `photoreal` | `src/scenes/018-koenji-golden-photoreal/datum.json` · Hero: `src/scenes/018-koenji-golden-photoreal/refs/hero-01-koenji-sign-golden.png` (+ 3 supporting refs) |

---

## Repository Structure & Skills

- `ARCHITECTURE.md` — Core Architecture v3.0 (`Datum · Law · Lens`, runtime, style operators, fault routing, dynamic Tick DAG)
- `docs/STATIC-VERIFICATION.md` — Static formal verification specification (`Datum`, `Law`, `Lens`)
- `docs/RESEARCH-LIBRECORSA-PIPELINE.md` — Clean-room MIT automotive physics & Blender SubD pipeline reference
- `eval/static/` & `eval/lenses/` — Shared static verification types, geometry/AOV engines, calibration fixtures, and `photoreal.json` / `anime.json` lens profiles
- `eval/dynamic/` — Dynamic 4-Domain FSM model checker, STL robustness monitor, and trace signal derivation
- `src/runtime/` — 14 universal 60 FPS WebGPU/WebGL2 runtime modules
- `src/styles/` — 35 style-specific TSL & geometry craft operators across 4 styles
- `src/materials/` & `src/assets/` — 73 materials, 53 modular assets, 18 vehicles, character optics bust, CC0 HDRIs
- `.agents/skills/` — 5 validated agent skills (`scene-evolution-7r`, `moyu-runtime-perf`, `moyu-library-curator`, `moyu-scene-director`, `moyu-showcase-ship`)
