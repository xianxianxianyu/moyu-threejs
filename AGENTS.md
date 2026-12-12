# `moyu-threejs` — Agent Guide & Skill Suite (Architecture v3.0)

All coding agents working on scenes, materials, assets, runtime optimization, simulation, or standalone showcases in `moyu-threejs` **MUST** follow **Architecture v3.0 (`Datum · Law · Lens`)** and the 5 project skills under `.agents/skills/`.

## Start Here

Read these documents before starting or modifying any scene, shader, asset, or runtime module:
- **Core Architecture v3.0 (`Datum · Law · Lens` + Runtime & Craft Libraries)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Static Environment Formal Verification Reference (`Datum`, `Law`, `Lens`, CLI & Rule Catalog)**: [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)
- **Scene Evolution Playbook**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)
- **Frozen v1 Archive** (read-only history, SHA-256 hash-checked by `npm run verify:skills`): [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)

## Project Skills

| Scope | Owned Paths | Skill |
|---|---|---|
| **Playbook & Routing** | End-to-end scene workflow, `Datum → Law → Lens` gates, `Fault.owner` routing, asset/material promotion | [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md) |
| **Universal Runtime & Dynamics** | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver`, `SimulationKernel`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **Materials, Style Ops & Assets** | `src/styles/<style>/ops/` (35 style ops), `src/materials/manifest.json` (73 materials), `src/assets/manifest.json` (53 assets), `src/assets/vehicles/manifest.json` (18 MIT vehicles), `src/assets/characters/contract/characterRig.ts`, `src/design-system/`, `tools/` | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **Scene Assembly & Critique** | `src/scenes/<id>/` (`datum.json`, `refs/`, layout, lighting, atmosphere, post, full-res comparison strip inspection) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **Standalone Packaging & E2E** | `dist-showcase/` (`vite.*.config.ts` single-file `file://` HTML), `dist-site/horizon-fleet/`, Playwright WebGPU + WebGL2 verification | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |

## Non-Negotiable Rules

1. **`Datum` First — Screened References & Physical Gauges**: Never build an environment from memory. Screen all `refs/*.png` keyframes visually with `read_file` (discarding motion blur, transition smears, or HUD clutter) and declare real-world metric gauges + calibrated cameras (`hero`, `oblique_45`, `ortho_top`) in `datum.json`.
2. **Lexicographical `Law → Lens` Gate with Zero `c = a + b`**:
   - Run `npm run verify:law` (`< 1s` pure Node) across 100% of scene meshes (`checkedMeshes === totalMeshes`, solid thickness `>= 8 mm`, controlled `"ground" | "rest" | "anchor"` attachment graph, metric scale gauges, 3-scale Macro/Meso/Micro geometric density).
   - Run `npm run verify:lens` (short-circuits immediately if `Law` fails!) to check **per-`ObjectID`** optical bounds (`>= 0.5%` screen share, `0` ID bleed pixels) against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`, `+90°` sun azimuth relight stability, and inspect `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png` via `read_file`.
3. **Route Faults to `Fault.owner`, Never Mask Downstream**: `GEOMETRY` and `LAYOUT` faults (paper-thin `< 8 mm` walls, hollow whiteboxes, floating islands, `> 100 mm` deep collisions, gauge errors) fix geometry or placement — never mask them with bump shaders, AO darkening, fog, or camera angles. Reusable surface craft lifts into `src/styles/<style>/ops/`.
4. **Lookup-Before-Create & Runtime Purity**: Reuse `src/runtime/`, `src/styles/<style>/ops/`, `src/materials/manifest.json`, `src/assets/manifest.json`, and `src/assets/vehicles/manifest.json` before authoring new code. Keep `src/runtime/` 100% style-agnostic.
5. **Zero-Detail-Loss Law**: Never cut foliage, props, bevels, shadows, reflections, or post-processing to hit FPS targets. Optimize exclusively through `src/runtime/` and deliverable configs.
6. **Honest Dual-Backend Verification**: Verify standalone showcases over `file://` on both **WebGPU** and **WebGL2** with `0` external network requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR by default.

## Verification Commands

```bash
npm run typecheck                  # Strict TypeScript check (0 errors)
npm run verify:law -- --self-test  # Pure-Node Law calibration self-tests (1 positive + 6 negative, <1s)
npm run verify:lens -- --self-test # Headless GPU Lens calibration self-tests (Photoreal + Anime + Anti-c=a+b)
npm run verify:static:self-test    # Run both Law and Lens self-test suites
npm run promote -- --check         # Audit material/asset manifests, disk paths & cross-refs
npm run verify:skills              # Validate ARCHITECTURE.md, docs, 5 skills, lenses, style ops & manifests
npm run build:showcases            # Build all 8 standalone offline HTML showcases into dist-showcase/
npm run build:site:horizon-fleet   # Build 18-car Horizon Festival Showroom into dist-site/horizon-fleet/
npm run verify:horizon-fleet       # Verify 18-car Horizon Fleet Showroom on WebGPU & WebGL2
npm run verify:showcases           # Verify committed standalone showcases over file:// on WebGPU & WebGL2
```
