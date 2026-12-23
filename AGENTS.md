# `moyu-threejs` — Agent Guide & Unified Skill Suite (Architecture v5.0)

All coding agents working on scenes, materials, assets, runtime optimization, simulation, or standalone showcases in `moyu-threejs` **MUST** follow **Architecture v5.0 (`6-Gate State Machine` + `Datum · Law · Lens v5` + `6+2` Asset LookDev)** and the unified progressive-disclosure skill under `.agents/skills/moyu-scene-studio/`.

## Start Here

Read these documents before starting or modifying any scene, shader, asset, or runtime module:
- **Core Architecture v5.0 (`2×2 Matrix`, `6-Gate Pipeline`, `Lens v5`, `6+2` LookDev)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Static Environment & `6+2` Verification Reference (`Datum`, `Law`, `Lens v5`, Rule Catalog)**: [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)
- **Unified Master Skill Router**: [`.agents/skills/moyu-scene-studio/SKILL.md`](.agents/skills/moyu-scene-studio/SKILL.md)
- **Frozen v1 Archive** (read-only history, SHA-256 hash-checked by `npm run verify:skills`): [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)

## Unified Progressive-Disclosure Skill (`.agents/skills/moyu-scene-studio/`)

Load **only** the single reference file matching your active gate:

| Gate | Focus | Reference Guide | Mandatory Gate Command |
|---|---|---|---|
| **Gate 1** | Screened `refs/*.png`, `datum.json`, `roamContract.ts`, 3-ring `360°` greybox closure | [`.agents/skills/moyu-scene-studio/references/01-datum-greybox.md`](.agents/skills/moyu-scene-studio/references/01-datum-greybox.md) | `npm run verify:law -- --scene <id>` + `npx tsx scripts/verify-roam.ts --scene <id>` (when roamable) |
| **Gate 2** | Neutral `#808080` clay lighting hierarchy (Macro Light/Fog 4-Layer Stack before texturing) | [`.agents/skills/moyu-scene-studio/references/02-clay-hierarchy.md`](.agents/skills/moyu-scene-studio/references/02-clay-hierarchy.md) | `npx tsx scripts/verify-lens.ts --scene <id> --clay-hierarchy` |
| **Gate 3** | `Lookup-Before-Create`, 4-class split, watertight solids, meso silhouette breakup, `ContactCouplingMode`, D65 `6+2` | [`.agents/skills/moyu-scene-studio/references/03-8view-assets.md`](.agents/skills/moyu-scene-studio/references/03-8view-assets.md) | `npm run verify:assets` |
| **Gate 4** | Vertical Slice, Surface 6-Layer Stack, CC0 2K PBR, heightfield SPOM (`normalWrites === 1`), `Lift-to-Function` | [`.agents/skills/moyu-scene-studio/references/04-surface-spom.md`](.agents/skills/moyu-scene-studio/references/04-surface-spom.md) | `npm run verify:lens -- --scene <id> --lens <photoreal\|anime>` |
| **Gate 5** | Slot hot-swap, `WorldCouplingField` v2 Tri-Zone RVT boundary fusion, `CouplingPostStack`, 4-Domain `Tick DAG` | [`.agents/skills/moyu-scene-studio/references/05-coupling-dynamics.md`](.agents/skills/moyu-scene-studio/references/05-coupling-dynamics.md) | `npm run verify:lens` + `npm run verify:coupling` + `eval/dynamic/` FSM/STL/replay |
| **Gate 6** | Zero-Detail-Loss perf ablation, Vite 8 single-file HTML, WebGPU+WebGL2 Retina `2.0× >= 60 FPS`, `npm run promote` | [`.agents/skills/moyu-scene-studio/references/06-perf-html-ship.md`](.agents/skills/moyu-scene-studio/references/06-perf-html-ship.md) | `npm run verify:showcase -- --min-fps-retina 60` + `npm run promote -- --check` |

## Codebase Ownership Summary

- **Q1 Universal Runtime** (`src/runtime/`, 23 style-agnostic modules): `VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `AutomotiveStudioIBL`, `BakedContactShadow`, `WinterAtmospherePool`, `FreeRoamController`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`, `detMath`, `cloudGoboLight` (`src/runtime/cloudGoboLight.ts`), `parallaxRelief` (`src/runtime/parallaxRelief.ts`).
- **Q2 Declarative Contracts & Gates**: Surface 6-Layer Stack, Macro Light/Fog 4-Layer Stack, `eval/static/`, `eval/lenses/`, `eval/dynamic/`, `scripts/verify-law.ts`, `scripts/verify-lens.ts`, `scripts/verify-asset-views.ts`, `scripts/verify-roam.ts`, `scripts/promote.ts`, `src/materials/manifest.json` (76 materials, 72 verified), `src/assets/manifest.json` (69 assets, 69 promoted), `src/assets/vehicles/manifest.json` (18 MIT vehicles across 6 families), `src/assets/characters/contract/characterRig.ts`.
- **Q3 Style Operators** (`src/styles/`, 38 shift-invariant ops across 5 namespaces): `photoreal-ornate`, `photoreal-cinematic`, `anime-painterly`, `anime-ghibli`, `photoreal-gritty`.
- **Q4 Creative Zone & Ship**: `src/design-system/`, `src/scenes/`, `tools/`, `dist-showcase/` (11 standalone offline `file://` HTML bundles, incl. `dist-showcase/yuhuang-snow-bastion-7r.html`), `dist-site/horizon-fleet/`.

## Rule ↔ Structural Enforcer

| Failure Class | Mandatory Code Contract & Structural Gate |
|---|---|
| Flat uniform ambient lighting / glowing archway tunnel ceilings | Gate 2 `--clay-hierarchy` (`scripts/verify-lens.ts`: `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`) & `src/runtime/cloudGoboLight.ts` |
| Dead-smooth Gaussian plastic / repeating periodic brick wallpaper | Gate 4 `Lens v5` (`eval/static/lensChecks.ts`: `MULTI_SCALE_DETAIL_SPECTRUM` on 3px-eroded rough dielectric masks in `photoreal.json`) & `src/runtime/parallaxRelief.ts` |
| Single-angle / blank-back / flat-roof assets | `npm run verify:assets` (`scripts/verify-asset-views.ts`, `eval/static/assetRig.ts`: neutral D65 `6+2` 8-View + `3-Bay Tiling` `MODULAR_3BAY_SEAM_CONTINUITY` + `BACK_AND_TOP_DETAIL_PARITY` + `INTRINSIC_D65_ALBEDO_CALIBRATION`) |
| Ad-hoc box horizon stand-ins / aerial exposed ground slab | `npm run verify:law` (`eval/static/lawChecks.ts`: `OMNIDIRECTIONAL_HORIZON_CLOSURE` across `oblique_45` + 8-azimuth `360°`) & modular kits (`src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb`, `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`) |
| Single-camera frustum AO / seam subdivision overfitting | `npm run verify:law` (`eval/static/styleSourceAudit.ts`: `NO_CAMERA_DEPENDENT_SCENE_BAKING`) & world-space `bakeAutoContactOcclusion({ refineContactSeams: true })` (`src/runtime/autoContactOcclusion.ts`) |
| Pre-baked lighting colors / harsh object-to-ground boundaries / black seam moats | `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`: `ContactCouplingMode` `'organic-grow' \| 'weathered-rest' \| 'clean-gasket'`, Tri-Zone Ground RVT + `computeTwoBodyColoredContactAO`) & `npm run verify:lens` (`BOUNDARY_COLOR_CONTINUITY` OKLab `[-12px, +16px]`) |
| Grazing highlight half-res sparkles / sub-60 FPS Retina | `CouplingPostStack` Karis clamp (`src/runtime/CouplingPostStack.ts`) & `npm run verify:showcase -- --min-fps-retina 60` (`scripts/verify-showcase.ts`, WebGPU & WebGL2) |

## Non-Negotiable Rules

1. **`Datum` & Clay Hierarchy First**: Never build from memory or texture over flat lighting. Screen all `refs/*.png` via `read_file`, author `datum.json`, pass Gate 1 (`Law`) and Gate 2 (`--clay-hierarchy`) before asset lookdev.
2. **Lexicographical `Law → Lens v5` Gate with Zero `c = a + b`**: `npm run verify:law` runs first and short-circuits `npm run verify:lens` on any failure. Inspect `strip-clay-hierarchy.png`, `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png` via `read_file`.
3. **Route Faults to `Fault.owner`, Never Mask Downstream**: Fix `GEOMETRY` and `LAYOUT` defects in meshes/placement, never in shaders, fog, AO darkening, or camera crops. Lift reusable surface craft into `src/styles/` or `src/runtime/`.
4. **Lookup-Before-Create & Runtime Purity**: Reuse `src/runtime/`, `src/styles/`, `src/materials/manifest.json`, `src/assets/manifest.json`, and `src/assets/vehicles/manifest.json`. Keep `src/runtime/` 100% style-agnostic.
5. **Zero-Detail-Loss Law & Honest Dual-Backend Parity**: Never strip detail to hit FPS. Optimize via `src/runtime/` and verify `file://` WebGPU + WebGL2 at `Native Retina (2.0×)` with `0` network requests, `0` console/page errors, and `0` shader warnings.

## Verification Commands

```bash
npm run typecheck                                        # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test                        # Pure-Node Law calibration self-tests (<1s)
npm run verify:assets -- --self-test                     # Isolated neutral D65 6+2 & 3-Bay self-tests
npm run verify:coupling                                  # Dual-backend WorldCouplingField v2 + CouplingPostStack
npm run verify:lens -- --self-test                       # Headless GPU Lens v5 self-tests (incl. --clay-hierarchy)
npm run verify:static:self-test                          # Run both Law and Lens v5 self-test suites
npm run verify:law:017 && npm run verify:lens:017        # Koenji Ruins Anime Law -> Lens v5 gate
npm run verify:law:018 && npm run verify:lens:018        # Koenji Golden Photoreal Law -> Lens v5 gate
npx tsx scripts/verify-lens.ts --scene 018-koenji-golden-photoreal --clay-hierarchy
npm run verify:law:019 && npm run verify:roam:019        # Yuhuang Snow Bastion Law -> Roam gate
npx tsx scripts/verify-lens.ts --scene 019-yuhuang-snow-bastion --lens photoreal --clay-hierarchy
npm run verify:lens:019                                  # Yuhuang Snow Bastion Lens v5 gate
npm run verify:showcase:019 -- --min-fps-retina 60       # Yuhuang Snow Bastion Retina 2x showcase gate
npm run promote -- --check                               # Audit material/asset manifests, disk paths & cross-refs
npm run verify:skills                                    # Validate ARCHITECTURE.md, skill, refs, lenses, ops & archives
npm run build:showcases                                  # Build all 11 standalone offline HTML showcases
npm run verify:showcases                                 # Verify committed showcases over file:// on WebGPU & WebGL2
```
