# `moyu-threejs` — Procedural 3D Scene Library, 60 FPS WebGPU/WebGL2 Runtime & `Datum · Law · Lens v5` Verification

A Three.js (`three/webgpu` + TSL) 3D environment, automotive, and character library built on **Architecture v5.0** ([`ARCHITECTURE.md`](ARCHITECTURE.md)) and the unified progressive-disclosure skill [`.agents/skills/moyu-scene-studio/SKILL.md`](.agents/skills/moyu-scene-studio/SKILL.md):

- **6-Gate `Datum · Law · Lens v5` + `6+2` Asset Verification** ([`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)): pure-Node `< 1s` `Law` verification (`scripts/verify-law.ts`, incl. `360°` horizon closure & camera-invariant baking AST), Gate 2 `#808080` clay lighting hierarchy (`--clay-hierarchy`: `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`), isolated neutral CIE D65 `6+2` & `3-Bay` asset verification (`scripts/verify-asset-views.ts`), and headless GPU per-`ObjectID` AOV + `MULTI_SCALE_DETAIL_SPECTRUM` (Laplacian detail RMS & `12..48 px` autocorrelation anti-tiling) + OKLab boundary continuity + `+90°` relight verification (`scripts/verify-lens.ts`) against `eval/lenses/photoreal.json` and `eval/lenses/anime.json` — zero `c = a + b` composite scores.
- **60 FPS Universal Runtime Core** (`src/runtime/`): 23 style-agnostic WebGPU/WebGL2 acceleration, world coupling, sky/atmosphere, roam & simulation modules (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `WinterAtmospherePool`, `FreeRoamController`, `AutomotiveStudioIBL`, `BakedContactShadow`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`, `detMath`, `cloudGoboLight`, `parallaxRelief`).
- **Reusable Craft & Asset Catalogs**: **38 style operators** across 5 namespaces (`src/styles/`), **76 procedural materials** (72 LookDev-verified in `src/materials/manifest.json`), **69 modular 3D assets** (69 promoted in `src/assets/manifest.json`), **6 families × 18 MIT normalized `StandardCarRig` vehicles** (`src/assets/vehicles/manifest.json`), and **Character Optics & Rig contracts** (`src/assets/characters/contract/characterRig.ts`).
- **Standalone Showcases & v5 Environment Scenes**: 11 zero-network `file://` HTML showcases (`dist-showcase/`), an interactive **18-Car Horizon Festival Showroom** (`dist-site/horizon-fleet/`), shipped JR Chuo Line Koenji Station showcases + `Datum` blueprints for both Anime Ruins (`src/scenes/017-koenji-ruins-anime/`) and Photoreal Golden Hour (`src/scenes/018-koenji-golden-photoreal/`), and the 1377 Ming **Yuhuang Snow Bastion** (`src/scenes/019-yuhuang-snow-bastion/`).

Historical v1 documentation is archived byte-exact at [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md).

---

## Quick Start

```bash
npm ci
npm run typecheck                                        # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test                        # Pure-Node Law self-tests (<1s)
npm run verify:assets -- --self-test                     # Isolated 6+2 & 3-Bay neutral D65 asset self-tests
npm run verify:coupling                                  # Dual-backend WorldCouplingField v2 + CouplingPostStack
npm run verify:lens -- --self-test                       # Headless GPU Lens v5 self-tests (incl. --clay-hierarchy)
npm run verify:static:self-test                          # Run full Law + Lens v5 calibration self-test gate
npm run promote -- --check                               # Audit material/asset manifests, files on disk & cross-refs
npm run verify:skills                                    # Validate Architecture v5.0 docs, skill, lenses, ops & archives

# Koenji Station Twin Scenes & Yuhuang Snow Bastion (Law · Roam · Clay Hierarchy · Lens v5 · 60 FPS Retina Showcase)
npm run verify:law:017 && npm run verify:lens:017
npm run verify:law:018 && npm run verify:lens:018
npx tsx scripts/verify-lens.ts --scene 018-koenji-golden-photoreal --clay-hierarchy
npm run verify:showcase:017 -- --min-fps-retina 60
npm run verify:showcase:018 -- --min-fps-retina 60
npm run verify:law:019 && npm run verify:roam:019 && npm run verify:lens:019
npx tsx scripts/verify-lens.ts --scene 019-yuhuang-snow-bastion --lens photoreal --clay-hierarchy
npm run verify:showcase:019 -- --min-fps-retina 60

# Standalone Showcases & 18-Car Fleet Site
npm run build:showcases                                  # Build all 11 standalone offline HTML showcases
npm run verify:showcases                                 # Verify committed showcases over file:// (WebGPU & WebGL2)
npm run build:site:horizon-fleet                         # Build 18-car Horizon Festival Showroom
npm run preview:horizon-fleet                            # Serve dist-site/horizon-fleet/ locally
npm run verify:horizon-fleet                             # Verify 18-car Horizon Fleet Showroom

# Asset & Reference Utilities
npm run fetch:refs -- --help                             # Reference pack downloader & resolution verifier
npm run gen:car:gt01                                     # Generate & normalize Blender 5.3 SubD Moyu GT-01 Apex GLB
npm run gen:car:ferrari-articulated                      # Generate Level 2 articulated Ferrari 458 Spider GLB
npm run ingest:car -- --help                             # Clean-room Car GLB normalizer & StandardCarRig validator
npm run dev                                              # Interactive Vite dev server
```

---

## Static Verification (`Datum · Law · Lens v5` + `6+2` Asset LookDev)

| Stage | Command | What It Verifies |
|---|---|---|
| **`Datum`** | `src/scenes/<id>/datum.json` | Metric gauges, screened `refs/*.png`, sun angles, calibrated `hero` / `oblique_45` / `ortho_top` cameras. |
| **`Law`** | `npm run verify:law -- --scene <id>` | `< 1s` pure Node across 100% of meshes: finite topology, `>= 8 mm` closed solids, outward winding, `"ground" \| "rest" \| "anchor"` attachments, gauges, 3-scale creases, `OMNIDIRECTIONAL_HORIZON_CLOSURE`, and `NO_CAMERA_DEPENDENT_SCENE_BAKING`. |
| **`Clay Hierarchy`** | `npx tsx scripts/verify-lens.ts --scene <id> --clay-hierarchy` | Pre-texture `#808080` dielectric clay mode preserving live lights, shadows, `aoNode`, fog, and post: `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`, and `strip-clay-hierarchy.png`. |
| **`6+2` Assets** | `npm run verify:assets -- --asset <path>` | Isolated neutral CIE D65 8-View (`6+2`) & Tier-2 `3-Bay` tiling gate (`eval/static/assetRig.ts`): `BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `MODULAR_3BAY_SEAM_CONTINUITY <= 2 mm`. |
| **`Lens v5`** | `npm run verify:lens -- --scene <id> --lens <photoreal\|anime>` | Runs `Law` first (short-circuits on failure), enforces per-`ObjectID` optical bounds, `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`, `MULTI_SCALE_DETAIL_SPECTRUM` (`photoreal`), OKLab `BOUNDARY_COLOR_CONTINUITY`, and `+90°` relight; writes `strip-clay.png`, `strip-beauty.png`, `strip-honesty.png`. |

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
- **Yuhuang Snow Bastion — Ming City-Wall Fortress & Temple Complex (`019-yuhuang-snow-bastion`)**: `dist-showcase/yuhuang-snow-bastion-7r.html` (`vite.config.yuhuang-snow-bastion.ts`)

---

## Shipped v5 Environment Scenes

| Scene ID | Lens | Blueprint, Showcase & Vetted Keyframes |
|---|---|---|
| **`017-koenji-ruins-anime`** | `anime` | `src/scenes/017-koenji-ruins-anime/datum.json` · `dist-showcase/koenji-ruins-anime-7r.html` · Hero: `src/scenes/017-koenji-ruins-anime/refs/hero-01-koenji-sign-platform.png` |
| **`018-koenji-golden-photoreal`** | `photoreal` | `src/scenes/018-koenji-golden-photoreal/datum.json` · `dist-showcase/koenji-golden-photoreal-7r.html` · Hero: `src/scenes/018-koenji-golden-photoreal/refs/hero-01-koenji-sign-golden.png` |
| **`019-yuhuang-snow-bastion`** | `photoreal` | `src/scenes/019-yuhuang-snow-bastion/datum.json` · `dist-showcase/yuhuang-snow-bastion-7r.html` · Hero: `src/scenes/019-yuhuang-snow-bastion/refs/hero-01-lower-courtyard-upward.jpg` |

---

## Repository Structure & Unified Skill

- `ARCHITECTURE.md` — Core Architecture v5.0 (`2×2` Matrix, `6-Gate Pipeline`, `Datum · Law · Lens v5`, `6+2` LookDev, fault routing, dynamic Tick DAG)
- `docs/STATIC-VERIFICATION.md` — Static formal verification specification (`Datum`, `Law`, `Lens v5`, `--clay-hierarchy`, `6+2` Asset Rig)
- `docs/RESEARCH-LIBRECORSA-PIPELINE.md` — Clean-room MIT automotive physics & Blender SubD pipeline reference
- `eval/static/` & `eval/lenses/` — Shared static verification types, geometry/AOV/asset-view engines, calibration fixtures, and `photoreal.json` / `anime.json` lens profiles
- `eval/dynamic/` — Dynamic 4-Domain FSM model checker, STL robustness monitor, and trace signal derivation
- `src/runtime/` — 23 universal 60 FPS WebGPU/WebGL2 runtime, coupling, atmosphere, roam & simulation modules
- `src/styles/` — 38 style-specific TSL & geometry craft operators across 5 namespaces
- `src/materials/` & `src/assets/` — 76 materials (72 verified), 69 modular assets (69 promoted), 18 vehicles, character optics bust, CC0 HDRIs
- `.agents/skills/moyu-scene-studio/` — Unified progressive-disclosure skill (`SKILL.md` + 6 gate references `01-datum-greybox.md` .. `06-perf-html-ship.md`)
