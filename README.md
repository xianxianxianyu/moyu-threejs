# `moyu-threejs` — Procedural 3D Scene Library, 60 FPS WebGPU/WebGL2 Runtime & `Datum · Law · Lens` Verification

A Three.js (`three/webgpu` + TSL) 3D environment, automotive, and character library built on **Architecture v4.0** ([`ARCHITECTURE.md`](ARCHITECTURE.md)):

- **`Datum · Law · Lens` + `6+2` Asset LookDev Verification** ([`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)): pure-Node `< 1s` geometric/structural `Law` verification (`scripts/verify-law.ts`, incl. `360°` horizon closure & camera-invariant baking AST), isolated neutral CIE D65 `6+2` & `3-Bay` asset verification (`scripts/verify-asset-views.ts`), and headless GPU per-`ObjectID` AOV + OKLab boundary-continuity + `+90°` relight `Lens` verification (`scripts/verify-lens.ts`) against `eval/lenses/photoreal.json` and `eval/lenses/anime.json` with 3 full-resolution strips (`strip-clay.png`, `strip-beauty.png`, `strip-honesty.png`) — zero `c = a + b` composite scores.
- **60 FPS Universal Runtime Core** (`src/runtime/`): 19 style-agnostic WebGPU/WebGL2 acceleration, world coupling & simulation modules (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `AutomotiveStudioIBL`, `BakedContactShadow`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`, `detMath`).
- **Reusable Craft & Asset Catalogs**: **37 style operators** (`src/styles/`), **75 procedural materials** (71 LookDev-verified in `src/materials/manifest.json`), **60 promoted modular 3D assets** (`src/assets/manifest.json`), **6 families × 18 MIT normalized `StandardCarRig` vehicles** (`src/assets/vehicles/manifest.json`), and **Character Optics & Rig contracts** (`src/assets/characters/contract/characterRig.ts`).
- **Standalone Showcases & Koenji Station Twin Tracks**: 10 zero-network `file://` HTML showcases (`dist-showcase/`), an interactive **18-Car Horizon Festival Showroom** (`dist-site/horizon-fleet/`), and shipped JR Chuo Line Koenji Station showcases + `Datum` blueprints for both Anime Ruins (`src/scenes/017-koenji-ruins-anime/`) and Photoreal Golden Hour (`src/scenes/018-koenji-golden-photoreal/`).

Historical v1 documentation is archived byte-exact at [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md).

---

## Quick Start

```bash
npm ci
npm run typecheck                  # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test  # Pure-Node Law self-tests (15 fixtures: solids, attachments, 360° closure, camera-invariant AST)
npm run verify:assets -- --self-test # Headless GPU isolated 6+2 & 3-Bay neutral D65 asset self-tests
npm run verify:coupling            # Dual-backend WorldCouplingField v2 + CouplingPostStack + Tri-Zone RVT verification
npm run verify:lens -- --self-test # Headless GPU Lens self-tests (per-ObjectID Photoreal & Anime AOVs + OKLab continuity + Relight +90°)
npm run verify:static:self-test    # Run full Law + Lens calibration self-test gate
npm run promote -- --check         # Audit material/asset manifests, files on disk & cross-refs
npm run verify:skills              # Validate docs, skills, lenses, style ops, Koenji datums & manifests

# Koenji Station Twin Scenes (Law · Lens · 60 FPS Retina Showcase)
npm run verify:law:017 && npm run verify:lens:017
npm run verify:law:018 && npm run verify:lens:018
npm run verify:showcase:017 -- --min-fps-retina 60
npm run verify:showcase:018 -- --min-fps-retina 60

# Standalone Showcases & 18-Car Fleet Site
npm run build:showcases            # Build all 10 standalone offline HTML showcases into dist-showcase/
npm run verify:showcases           # Verify committed R7 showcases over file:// on WebGPU & WebGL2 (720p + Retina 2x)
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

## Static Verification (`Datum · Law · Lens` + `6+2` Asset LookDev)

| Stage | Command | What It Verifies |
|---|---|---|
| **`Datum`** | `src/scenes/<id>/datum.json` | Metric gauges (`rail_gauge`, `platform_height`, `safety_rail_height`, `tactile_tile_width`, `canopy_clearance`, `column_bay_spacing`), screened `refs/*.png`, sun angles, calibrated `hero` / `oblique_45` / `ortho_top` cameras. |
| **`6+2` Assets** | `npm run verify:assets -- --asset <path>` | Isolated neutral CIE D65 8-View (`6+2`) & Tier-2 `3-Bay` tiling gate (`eval/static/assetRig.ts`): `BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, and `MODULAR_3BAY_SEAM_CONTINUITY` (`<= 2 mm`). |
| **`Law`** | `npm run verify:law -- --scene <id>` | `< 1s` pure Node across 100% of meshes (`checkedMeshes === totalMeshes`): finite topology, `>= 8 mm` closed solid thickness, outward winding, `"ground" \| "rest" \| "anchor"` attachment graph, gauges, Macro/Meso/Micro creases, `OMNIDIRECTIONAL_HORIZON_CLOSURE`, and `NO_CAMERA_DEPENDENT_SCENE_BAKING`. |
| **`Lens`** | `npm run verify:lens -- --scene <id> --lens <photoreal\|anime>` | Runs `Law` first (lexicographical short-circuit on failure), captures un-aliased 24-bit `ObjectID` (`0` bleed pixels), `Albedo`, `Roughness/Metalness`, `WorldNormal`, `LinearDepth`, `Clay`, `Beauty`, and `Relight (+90°)`, enforces per-`ObjectID` bounds + OKLab `BOUNDARY_COLOR_CONTINUITY` against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`, and writes `strip-clay.png`, `strip-beauty.png`, `strip-honesty.png`. |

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
- **JR Koenji Flooded Overgrown Ruins — Anime (`017-koenji-ruins-anime`)**: `dist-showcase/koenji-ruins-anime-7r.html` (`vite.config.koenji-ruins-anime.ts`)
- **JR Koenji Active Golden Hour — Photoreal (`018-koenji-golden-photoreal`)**: `dist-showcase/koenji-golden-photoreal-7r.html` (`vite.config.koenji-golden-photoreal.ts`)

---

## Koenji Station Twin Scenes (`2.mp4` Omnidirectional & RVT Coupling)

| Scene ID | Lens | Blueprint, Showcase & Vetted 1080p Keyframes |
|---|---|---|
| **`017-koenji-ruins-anime`** | `anime` | `src/scenes/017-koenji-ruins-anime/datum.json` · `dist-showcase/koenji-ruins-anime-7r.html` · Hero: `src/scenes/017-koenji-ruins-anime/refs/hero-01-koenji-sign-platform.png` |
| **`018-koenji-golden-photoreal`** | `photoreal` | `src/scenes/018-koenji-golden-photoreal/datum.json` · `dist-showcase/koenji-golden-photoreal-7r.html` · Hero: `src/scenes/018-koenji-golden-photoreal/refs/hero-01-koenji-sign-golden.png` |

---

## Repository Structure & Skills

- `ARCHITECTURE.md` — Core Architecture v4.0 (`Datum · Law · Lens`, `6+2` LookDev, runtime, style operators, fault routing, dynamic Tick DAG)
- `docs/STATIC-VERIFICATION.md` — Static formal verification specification (`Datum`, `Law`, `Lens`, `6+2` Asset Rig)
- `docs/RESEARCH-LIBRECORSA-PIPELINE.md` — Clean-room MIT automotive physics & Blender SubD pipeline reference
- `eval/static/` & `eval/lenses/` — Shared static verification types, geometry/AOV/asset-view engines, calibration fixtures, and `photoreal.json` / `anime.json` lens profiles
- `eval/dynamic/` — Dynamic 4-Domain FSM model checker, STL robustness monitor, and trace signal derivation
- `src/runtime/` — 19 universal 60 FPS WebGPU/WebGL2 runtime, world coupling & simulation modules
- `src/styles/` — 37 style-specific TSL & geometry craft operators across 5 style namespaces
- `src/materials/` & `src/assets/` — 75 materials, 60 promoted modular assets (incl. 7 `jrStation` GLB kits), 18 vehicles, character optics bust, CC0 HDRIs
- `.agents/skills/` — 5 validated agent skills (`scene-evolution-7r`, `moyu-runtime-perf`, `moyu-library-curator`, `moyu-scene-director`, `moyu-showcase-ship`)
