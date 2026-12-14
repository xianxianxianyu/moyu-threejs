# `moyu-threejs` — Agent Guide & Skill Suite (Architecture v4.0)

All coding agents working on scenes, materials, assets, runtime optimization, simulation, or standalone showcases in `moyu-threejs` **MUST** follow **Architecture v4.0 (`Datum · Law · Lens` + `6+2` Asset LookDev)** and the 5 project skills under `.agents/skills/`.

## Start Here

Read these documents before starting or modifying any scene, shader, asset, or runtime module:
- **Core Architecture v4.0 (`Datum · Law · Lens` + `6+2` Asset LookDev)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Static Environment & `6+2` Verification Reference (`Datum`, `Law`, `Lens`, Rule Catalog)**: [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)
- **Scene Evolution Playbook**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)
- **Frozen v1 Archive** (read-only history, SHA-256 hash-checked by `npm run verify:skills`): [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)

## Project Skills

| Scope | Owned Paths | Skill |
|---|---|---|
| **Playbook & Routing** | End-to-end `总 → 分 → 总` scene workflow, `Datum → 6+2 → Law → Lens` gates, `Fault.owner` routing, asset/material promotion | [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md) |
| **Universal Runtime & Dynamics** | `src/runtime/` (19 modules: `VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver`, `SimulationKernel`, `detMath`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **Materials, Style Ops & Assets** | `src/styles/` (37 style ops across 5 namespaces), `src/materials/manifest.json` (75 materials), `src/assets/manifest.json` (60 assets), `src/assets/vehicles/manifest.json` (18 MIT vehicles), `src/assets/characters/contract/characterRig.ts`, `src/design-system/`, `tools/` | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **Scene Assembly & Critique** | `src/scenes/<id>/` (`datum.json`, `refs/`, 3-ring layout, camera-invariant coupling, lighting, atmosphere, post, full-res strip inspection) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **Standalone Packaging & E2E** | `dist-showcase/` (`vite.*.config.ts` single-file `file://` HTML), `dist-site/horizon-fleet/`, Playwright WebGPU + WebGL2 verification | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |

## `总 → 分 → 总` 3-Stage Build Order

1. **`Stage 0` — Spatial Greybox, Sockets & 360° Closure (`总`)**: Screen `refs/*.png` via `read_file`, author metric `datum.json`, and block out macro sockets plus 3-ring omnidirectional horizon closure (Ring 1 foreground/midground, Ring 2 modular urban blocks via `src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb` & `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`, Ring 3 horizon skyline) verified across `hero`, `oblique_45`, and 8-azimuth `360°` roam.
2. **`Stage 1` — 4-Class Topology Split & Isolated `6+2` D65 Calibration (`分`)**: Split geometry into **Class A** (discrete hero props), **Class B** (modular repeatable kits with exact pitch, `3-bay` seam continuity & roof/back parity), **Class C** (continuous splines/rails/cables/paths), and **Class D** (3-ring horizon blocks). Tag `ContactCouplingMode` (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`) and verify standalone/modular assets under neutral CIE D65 via `npm run verify:assets`.
3. **`Stage 2` — Slot Hot-Swap & Camera-Invariant 3-Layer Coupling (`总`)**: Hot-swap D65-verified assets into Stage 0 sockets and wire 3 camera-invariant coupling layers: ① **Geometric Contact** via world-space `bakeAutoContactOcclusion({ refineContactSeams: true })` (`src/runtime/autoContactOcclusion.ts`), ② **World Matter & Tri-Zone Ground RVT Color Bridge** via `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts` + `computeTwoBodyColoredContactAO`), ③ **Optical / Painterly Post** via `CouplingPostStack` (`src/runtime/CouplingPostStack.ts`, Karis highlight clamp).

## Rule ↔ Structural Enforcer

| Failure Class | Mandatory Code Contract & Structural Gate |
|---|---|
| Single-angle / blank-back / flat-roof assets | `npm run verify:assets` (`scripts/verify-asset-views.ts`, `eval/static/assetRig.ts`: neutral D65 `6+2` 8-View + `3-Bay Tiling` `MODULAR_3BAY_SEAM_CONTINUITY` + `BACK_AND_TOP_DETAIL_PARITY` + `INTRINSIC_D65_ALBEDO_CALIBRATION`) |
| Ad-hoc box horizon stand-ins / aerial exposed ground slab | `npm run verify:law` (`eval/static/lawChecks.ts`: `OMNIDIRECTIONAL_HORIZON_CLOSURE` across `oblique_45` + 8-azimuth `360°`) & modular kits (`src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb`, `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`) |
| Single-camera frustum AO / seam subdivision overfitting | `npm run verify:law` (`eval/static/styleSourceAudit.ts`: `NO_CAMERA_DEPENDENT_SCENE_BAKING`) & world-space `bakeAutoContactOcclusion({ refineContactSeams: true })` (`src/runtime/autoContactOcclusion.ts`) |
| Pre-baked lighting colors / harsh object-to-ground boundaries / black seam moats / plastic grass cutouts | `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`: `ContactCouplingMode` `'organic-grow' \| 'weathered-rest' \| 'clean-gasket'`, Tri-Zone Ground RVT + `computeTwoBodyColoredContactAO`) & `npm run verify:lens` (`eval/static/lensChecks.ts`: `BOUNDARY_COLOR_CONTINUITY` OKLab `[-12px, +16px]`) |
| Grazing highlight half-res sparkles / sub-60 FPS Retina | `CouplingPostStack` Karis clamp (`src/runtime/CouplingPostStack.ts`) & `npm run verify:showcase -- --min-fps-retina 60` (`scripts/verify-showcase.ts`, WebGPU & WebGL2) |

## Non-Negotiable Rules

1. **`Datum` First & Screened References**: Never build from memory. Screen all `refs/*.png` via `read_file` and declare real-world metric gauges + `hero` / `oblique_45` / `ortho_top` cameras in `datum.json`.
2. **Lexicographical `Law → Lens` Gate with Zero `c = a + b`**: `npm run verify:law` (`< 1s` pure Node, 100% meshes, `>= 8 mm` solids, controlled attachments, 360° closure, camera-invariant baking AST) runs first and short-circuits `npm run verify:lens` on any failure. Inspect `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png` via `read_file`.
3. **Route Faults to `Fault.owner`, Never Mask Downstream**: Fix `GEOMETRY` and `LAYOUT` defects in meshes/placement, never in shaders, fog, AO darkening, or camera crops. Lift reusable surface craft into `src/styles/`.
4. **Lookup-Before-Create & Runtime Purity**: Reuse `src/runtime/`, `src/styles/`, `src/materials/manifest.json`, `src/assets/manifest.json`, and `src/assets/vehicles/manifest.json`. Keep `src/runtime/` 100% style-agnostic.
5. **Zero-Detail-Loss Law & Honest Dual-Backend Parity**: Never strip detail to hit FPS. Optimize via `src/runtime/` and verify `file://` WebGPU + WebGL2 at `Native Retina (2.0×)` with `0` network requests, `0` console/page errors, and `0` shader warnings.

## Verification Commands

```bash
npm run typecheck                   # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test   # Pure-Node Law calibration self-tests (15 fixtures, <1s)
npm run verify:assets -- --self-test # Isolated neutral D65 6+2 & 3-Bay asset self-tests
npm run verify:coupling             # Dual-backend WorldCouplingField v2 + CouplingPostStack verification
npm run verify:lens -- --self-test  # Headless GPU Lens calibration self-tests (23 checks)
npm run verify:static:self-test     # Run both Law and Lens self-test suites
npm run verify:law:017 && npm run verify:lens:017   # Koenji Ruins Anime Law -> Lens gate
npm run verify:law:018 && npm run verify:lens:018   # Koenji Golden Photoreal Law -> Lens gate
npm run promote -- --check          # Audit material/asset manifests, disk paths & cross-refs
npm run verify:skills               # Validate ARCHITECTURE.md, docs, 5 skills, lenses, style ops & manifests
npm run build:showcases             # Build all 10 standalone offline HTML showcases into dist-showcase/
npm run build:site:horizon-fleet    # Build 18-car Horizon Festival Showroom into dist-site/horizon-fleet/
npm run verify:horizon-fleet        # Verify 18-car Horizon Fleet Showroom on WebGPU & WebGL2
npm run verify:showcases            # Verify committed standalone showcases over file:// on WebGPU & WebGL2
```
