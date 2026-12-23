---
name: moyu-scene-studio
description: Unified Architecture v5.0 workflow for moyu-threejs. Use when building, editing, verifying, optimizing, or shipping Three.js (WebGPU/TSL) 3D environments, materials, assets, dynamic rigs, or standalone offline HTML showcases across the 6-Gate pipeline (Datum -> Clay Hierarchy -> 8-View Assets -> Surface/SPOM -> Coupling/Dynamics -> Perf/HTML Ship).
---

# `moyu-scene-studio` — Architecture v5.0 Master Router

Unified progressive-disclosure skill for authoring, verifying, optimizing, and shipping Three.js (`three/webgpu` + TSL) 3D environments, vehicles, and characters in `moyu-threejs` under **Architecture v5.0** ([`ARCHITECTURE.md`](../../../ARCHITECTURE.md) and [`docs/STATIC-VERIFICATION.md`](../../../docs/STATIC-VERIFICATION.md)).

Load **only** the single `references/0X-*.md` file matching your active gate. Never skip gates, never average metrics across objects (`c = a + b` ban), and never mask geometry or lighting defects in downstream layers.

---

## Axis 1 — `2×2` Function × Layer Matrix (`Q1`–`Q4`)

Every module, shader, token, and scene file sits in exactly one quadrant along **Pure Function vs Declarative Layer** × **Universal vs Style-Specific**:

| | **Pure Function (`Fn`)** *(Stateless · Math-Sensitive · Perf/Craft-Locked)* | **Declarative Layer** *(Ordered Stacks · Weights · Aesthetic Intent)* |
|---|---|---|
| **Universal** *(Cross-Style Invariants)* | **Q1 · Universal Runtime (`src/runtime/`, 23 modules)**<br/>*Call via `@/runtime` — never rewrite inline*<br/>`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `AutomotiveStudioIBL`, `BakedContactShadow`, `WinterAtmospherePool`, `FreeRoamController`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`, `detMath`, `cloudGoboLight`, `parallaxRelief` | **Q2 · Universal Layer Stacks & Contracts**<br/>*Assemble & parameterize cleanly*<br/>**Surface 6-Layer Stack**: `Base → Macro → Seam → Weather → Wetness → SingleHeight` (`normalWrites === 1`)<br/>**Macro Light/Fog 4-Layer Stack**: `Cloud-Gobo 3:1 Value Grouping → 3m–12m Overhead Cavity Sky Occlusion → Height-Stratified Volumetric Mist → Aerial Perspective`<br/>`datum.json`, `roamContract.ts`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json`, `src/assets/characters/contract/characterRig.ts`, `scripts/promote.ts`, `scripts/ingest-car-glb.mjs` |
| **Style-Specific** *(Aesthetic Soul)* | **Q3 · Style Operators (`src/styles/`, 38 ops across 5 namespaces)**<br/>*Deep-craft once via Lift-to-Function, then 1-line reuse*<br/>`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly` (incl. `PainterlyCloudSky`), `anime-ghibli`, `photoreal-gritty` | **Q4 · Style Profiles, Packs & Scenes**<br/>*Primary art-direction & iteration zone*<br/>`src/design-system/styles/`, `src/design-system/`, `src/materials/`, `src/assets/`, `src/scenes/` |

**Core Boundary Laws**:
1. **Runtime Purity**: `src/runtime/` holds zero style palettes, cel curves, or scene world coordinates.
2. **Shift-Invariant Style Ops**: `src/styles/` operators must never hardcode scene world XYZ coordinates or coordinate bay tables (`NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS`).
3. **Camera-Invariant Scene Baking**: Seam refinement and vertex contact AO (`aAutoOcc`) must depend purely on 3D world space, never on camera position or frustum (`NO_CAMERA_DEPENDENT_SCENE_BAKING`).
4. **Zero-Detail-Loss Law**: Never strip foliage, props, bevels, shadows, reflections, or post to hit an FPS target. Optimize exclusively via Q1 `src/runtime/` and dual-backend deliverable configs.

---

## Axis 2 — `6-Gate` Non-Skippable State Machine

Progress strictly monotonically from Gate 1 to Gate 6. Each gate blocks downstream work until its CLI verification passes **and** its visual output is inspected via `read_file`.

| Gate | Reference Guide (Load On Demand) | Active Quadrants | Required Deliverables | Mandatory CLI Gate & Visual Audit |
|---|---|---|---|---|
| **Gate 1 · Datum & 360° Greybox** | [`references/01-datum-greybox.md`](references/01-datum-greybox.md) | Q2, Q4 | Screened `>= 1080p` `refs/*.png`, metric `datum.json`, `roamContract.ts` (if roamable), 3-ring `360°` greybox closure with `>= 8 mm` solids & bevels | `npm run verify:law -- --scene <id>` (`< 1s` Node, `checkedMeshes === totalMeshes`) + `npx tsx scripts/verify-roam.ts --scene <id>` (when roamable); `read_file` on `refs/*.png` |
| **Gate 2 · Neutral Clay Hierarchy** | [`references/02-clay-hierarchy.md`](references/02-clay-hierarchy.md) | Q1, Q2, Q4 | Pre-texture `#808080` clay lighting using the **Macro Light/Fog 4-Layer Stack**: Cloud-Gobo `3:1` grouping (`src/runtime/cloudGoboLight.ts`), `3m–12m` overhead cavity/under-eave sky occlusion, height-stratified mist, aerial perspective | `npx tsx scripts/verify-lens.ts --scene <id> --clay-hierarchy` (`DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`); inspect `strip-clay-hierarchy.png` |
| **Gate 3 · 4-Class Split & `6+2` Assets** | [`references/03-8view-assets.md`](references/03-8view-assets.md) | Q2, Q3, Q4 | `Lookup-Before-Create`, 4-class topology split (A hero / B 3-bay kit / C spline / D horizon), watertight Blender 5.3 solids, meso silhouette breakup (`6–18 cm` 3D shells, quoins, timber interrupts, botanical cards), `ContactCouplingMode` tags | `npm run verify:assets` (isolated neutral CIE D65 `6+2` 8-view & Tier-2 `3-Bay <= 2 mm` seam parity) |
| **Gate 4 · Surface, SPOM & Vertical Slice** | [`references/04-surface-spom.md`](references/04-surface-spom.md) | Q1, Q2, Q3, Q4 | **Vertical Slice first** (lock 1 near-field hero surface slice before bulk texturing); CC0 2K photogrammetry PBR (`>= 512 px/m` + stochastic anti-tiling), TSL heightfield POM & grazing self-shadow (`src/runtime/parallaxRelief.ts`, `normalWrites === 1`), de-lit mesh decals, `VolumeNoiseLUT` recipes | `npm run verify:lens -- --scene <id> --lens <photoreal\|anime>` (`Lens v5` `MULTI_SCALE_DETAIL_SPECTRUM` + full per-`ObjectID` AOVs); inspect `strip-clay.png`, `strip-beauty.png`, `strip-honesty.png`; **Lift-to-Function** to Q1/Q3 |
| **Gate 5 · Coupling & 4-Domain Dynamics** | [`references/05-coupling-dynamics.md`](references/05-coupling-dynamics.md) | Q1, Q2, Q4 | Stage 2 slot hot-swap, camera-invariant `WorldCouplingField` v2 Tri-Zone Ground RVT boundary fusion (`organic-grow \| weathered-rest \| clean-gasket`), `CouplingPostStack` Karis clamp, fixed-timestep `120–480 Hz` 4-Domain `Tick DAG` | `npm run verify:lens -- --scene <id>` (OKLab `BOUNDARY_COLOR_CONTINUITY`, `CROSS_BOUNDARY_COUPLING`, `+90°` relight) + `npm run verify:coupling` + `eval/dynamic/` FSM/STL/FNV-1a replay + `verify:roam` |
| **Gate 6 · Perf Ablation, HTML Ship & Promote** | [`references/06-perf-html-ship.md`](references/06-perf-html-ship.md) | Q1, Q2, Q4 | Mandatory subsystem ablations, `StaticMergeProxy` (`proxyTriangles === sourceTriangles`), `StaticShadowBaker`, `DirtyPlanarReflector`, Vite 8 single-file offline `file://` HTML (`dist-showcase/`), `window.__SHOWCASE__`, monotonic `npm run promote` | `npm run verify:showcase -- --html dist-showcase/<scene>.html --min-fps-retina 60` (WebGPU + WebGL2, `0` net reqs, `0` errors/warns), `>= 5`-angle live screenshot audit, `npm run promote -- --check && npm run verify:skills` |

---

## Axis 3 — `Fault.owner` Routing & `Lift-to-Function`

Route every machine fault or visual strip critique defect to the owning layer — never patch a downstream layer to hide an upstream defect:

| `Fault.owner` | Key Rules / Symptoms | Fix In | Hard Prohibition |
|---|---|---|---|
| **`GEOMETRY`** | `TOPOLOGY_INTEGRITY`, `SOLID_MIN_THICKNESS` (`< 8 mm`), `VISIBLE_BACKFACE`, `PER_OBJECT_ORTHO_BOX_BAN`, `GEOMETRIC_DENSITY_3SCALE`, `NO_CAMERA_DEPENDENT_SCENE_BAKING`, `BACK_AND_TOP_DETAIL_PARITY`, `MODULAR_3BAY_SEAM_CONTINUITY` | `tools/`, `src/assets/`, or scene solid builders | Never hide paper walls, blank backs, flat roofs, un-beveled boxes, or seam cracks with bumps, fog, rim light, or camera crops. |
| **`LAYOUT`** | `ATTACHMENT_REST_EMBED`, `ATTACHMENT_ANCHOR_EMBED`, `ATTACHMENT_DEEP_COLLISION` (`> 100 mm`), `ATTACHMENT_UNGROUNDED_ISLAND`, `DATUM_SCALE_GAUGE`, `FRUSTUM_HORIZON_CLOSURE`, `OMNIDIRECTIONAL_HORIZON_CLOSURE`, roam/parapet faults | `src/scenes/` placement & `datum.json` / `roamContract.ts` | Never hide floating props, bare aerial ground slabs, or deep collisions with grass, AO darkening, or ad-hoc grey boxes. |
| **`MATERIAL`** | `ALBEDO_PHYSICAL_BAND`, `METALLIC_POLARIZATION`, `ALBEDO_INTRA_FACE_NOISE`, `SURFACE_ROUGHNESS_VARIANCE`, `MICRO_NORMAL_HF_BOUND`, `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE`, `MULTI_SCALE_DETAIL_SPECTRUM` (dead-smooth plastic or periodic grid wallpaper), `INSTANCE_VARIATION`, `BOUNDARY_COLOR_CONTINUITY` (crushed albedo / organic root jump), `INTRINSIC_D65_ALBEDO_CALIBRATION`, `NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS` | `src/materials/`, `src/styles/` (**Lift-to-Function**), `WorldCouplingField` | Never bury 200-line one-off shader hacks inside `src/scenes/`, bake sunset/shadow tint into intrinsic albedo, or put style logic in `src/runtime/`. |
| **`LIGHT`** | `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`, `CEL_VALUE_CLUSTERS`, `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM`, `CROSS_BOUNDARY_COUPLING` (bounce / silhouette spread / light-wrap), `BOUNDARY_COLOR_CONTINUITY` (black moat / `seamClear` gap), `RELIGHT_BLACK_CRUSH`, `RELIGHT_WHITE_CLIP`, `RELIGHT_BAKED_SHADOW_FREEZE`, `OBJECT_ID_BLEED` | Lighting rig, `PhysicalSkyPMREM`, `WorldCouplingField`, `CouplingPostStack`, `StaticShadowBaker` | Never paint dark cast shadows or `colorNode` black moats into contact grooves, or starve `0–11 cm` ground bounce. |
| **`PERF`** | Sub-60 FPS at Native Retina (`2.0×`), draw-call spike, shader ALU spike, WebGL2 reflector feedback loop or warning | Q1 `src/runtime/` & Vite deliverable config (`references/06-perf-html-ship.md`) | **Zero-Detail-Loss Law**: never drop foliage, props, bevels, shadows, reflections, or post, and never silently clamp DPR below `2.0×`. |

**`Lift-to-Function` Trigger**: Whenever Gate 4 real-photo comparison or Gate 5 strip critique exposes a reusable surface, relief, atmosphere, or geometry craft gap (toy silhouettes, flat plastic PBR, missing gouache strokes, repeating brick tiling), extract a strictly typed, shift-invariant pure primitive into **Q1** (`src/runtime/`, if cross-style math) or **Q3** (`src/styles/`, if style-specific), rewire the Q4 recipe in one line, and re-verify.

---

## Repo Integrity Baseline

```bash
npm run typecheck                     # Strict TypeScript (0 errors)
npm run verify:law -- --self-test     # Pure-Node Law self-tests (< 1s)
npm run verify:assets -- --self-test  # Isolated neutral D65 6+2 & 3-Bay self-tests
npm run verify:coupling               # Dual-backend WorldCouplingField v2 + CouplingPostStack
npm run verify:lens -- --self-test    # Headless GPU Lens v5 self-tests (incl. --clay-hierarchy)
npm run promote -- --check            # Audit L2 manifests, disk files & cross-refs
npm run verify:skills                 # Validate ARCHITECTURE.md, skill, references, lenses, ops & archives
```
