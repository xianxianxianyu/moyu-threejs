# `moyu-threejs` — Core Architecture v5.0 (`6-Gate Pipeline` · `Datum · Law · Lens v5` · `6+2` LookDev)

> **Version**: `5.0` · **Effective**: 2026-12-22
> **Static Verification Reference**: [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)
> **Unified Master Skill**: [`.agents/skills/moyu-scene-studio/SKILL.md`](.agents/skills/moyu-scene-studio/SKILL.md)
> **Historical v1 Archive (read-only, SHA-256 locked)**: [`docs/archive/v1-static-2x2/ARCHITECTURE.v1.md`](docs/archive/v1-static-2x2/ARCHITECTURE.v1.md) ([archive note](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md))

`moyu-threejs` builds and verifies procedural and GLB-backed Three.js (`three/webgpu` + TSL) 3D environments, vehicles, and characters across **WebGPU** and **WebGL2** at 60 FPS+ without detail loss.

---

## 1. The `2 × 2` Function × Layer Matrix (`Q1`–`Q4`)

Every module, shader, token, and scene file sits on two orthogonal axes — **Pure Function vs Declarative Layer** × **Universal vs Style-Specific**:

| | **Pure Function (`Fn`)** *(Stateless · Math-Sensitive · Perf/Craft-Locked)* | **Declarative Layer** *(Ordered Stacks · Weights · Aesthetic Intent)* |
|---|---|---|
| **Universal** *(Cross-Style Invariants)* | **Q1 · Universal Runtime (`src/runtime/`, 23 modules)**<br/>*Call via `@/runtime` — never rewrite inline*<br/>`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `AutomotiveStudioIBL`, `BakedContactShadow`, `WinterAtmospherePool`, `FreeRoamController`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel`, `detMath`, `cloudGoboLight`, `parallaxRelief` | **Q2 · Universal Stacks & Contracts**<br/>*Assemble & parameterize cleanly*<br/>**Surface 6-Layer Stack**: `Base → Macro → Seam → Weather → Wetness → SingleHeight` (`normalWrites === 1`)<br/>**Macro Light/Fog 4-Layer Stack**: `Cloud-Gobo 3:1 Value Grouping → 3m–12m Overhead Cavity Sky Occlusion → Height-Stratified Volumetric Mist → Aerial Perspective`<br/>`datum.json`, `roamContract.ts`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json`, `src/assets/characters/contract/characterRig.ts`, `scripts/promote.ts`, `scripts/ingest-car-glb.mjs` |
| **Style-Specific** *(Aesthetic Soul)* | **Q3 · Style Operators (`src/styles/`, 38 ops across 5 namespaces)**<br/>*Deep-craft once via Lift-to-Function, then 1-line reuse*<br/>`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly`, `anime-ghibli`, `photoreal-gritty` | **Q4 · Style Profiles, Packs & Scenes**<br/>*Primary art-direction & iteration zone*<br/>`src/design-system/styles/`, `src/design-system/`, `src/materials/`, `src/assets/`, `src/scenes/` |

---

## 2. Static Verification & `6-Gate` Pipeline (`Datum · Law · Lens v5` + `6+2`)

Static 3D scenes progress monotonically through 6 non-skippable gates orchestrated by [`.agents/skills/moyu-scene-studio/SKILL.md`](.agents/skills/moyu-scene-studio/SKILL.md), verified lexicographically with zero composite scalar scores (`c = a + b`) and 100% per-mesh / per-`ObjectID` root-cause attribution:

| Gate | Concept / Focus | Canonical Artifact / Reference | Gate Runner |
|---|---|---|---|
| **Gate 1** | **`Datum` & `Law` Greybox**: Screened `refs/*.png`, metric `datum.json`, `roamContract.ts`, 3-ring `360°` closure, `>= 8 mm` closed solids, bevels, attachments, shift-invariant AST & camera-invariant baking AST | [`01-datum-greybox.md`](.agents/skills/moyu-scene-studio/references/01-datum-greybox.md) | `scripts/verify-law.ts` (`npm run verify:law`, `< 1s` pure Node) + `scripts/verify-roam.ts` |
| **Gate 2** | **Neutral `#808080` Clay Hierarchy**: Macro Light/Fog 4-Layer Stack before texturing (`DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`) | [`02-clay-hierarchy.md`](.agents/skills/moyu-scene-studio/references/02-clay-hierarchy.md) | `scripts/verify-lens.ts --scene <id> --clay-hierarchy` (`strip-clay-hierarchy.png`) |
| **Gate 3** | **`6+2` Asset LookDev & 4-Class Split**: Isolated neutral CIE D65 8-View & Tier-2 `3-Bay <= 2 mm` tiling, meso silhouette breakup, `ContactCouplingMode` | [`03-8view-assets.md`](.agents/skills/moyu-scene-studio/references/03-8view-assets.md) | `scripts/verify-asset-views.ts` (`npm run verify:assets`) |
| **Gate 4** | **Surface Craft, SPOM & Vertical Slice**: CC0 2K PBR (`>= 512 px/m` + stochastic anti-tiling), heightfield POM (`normalWrites === 1`), `VolumeNoiseLUT`, `MULTI_SCALE_DETAIL_SPECTRUM` (3px-eroded Laplacian HF RMS & `12..48 px` autocorrelation anti-tiling) | [`04-surface-spom.md`](.agents/skills/moyu-scene-studio/references/04-surface-spom.md) | `scripts/verify-lens.ts` (`npm run verify:lens`) |
| **Gate 5** | **3-Layer Coupling & 4-Domain `Tick DAG`**: Camera-invariant `WorldCouplingField` v2 Tri-Zone RVT boundary fusion (`BOUNDARY_COLOR_CONTINUITY` OKLab `[-12px, +16px]`), `CouplingPostStack` Karis clamp, fixed-timestep `120–480 Hz` dynamics | [`05-coupling-dynamics.md`](.agents/skills/moyu-scene-studio/references/05-coupling-dynamics.md) | `scripts/verify-lens.ts` + `npm run verify:coupling` + `eval/dynamic/` |
| **Gate 6** | **Perf Ablation, Offline HTML Ship & Promote**: `StaticMergeProxy`, `StaticShadowBaker`, `DirtyPlanarReflector`, Vite 8 single-file `file://` HTML, Retina `2.0× >= 60 FPS`, monotonic `npm run promote` | [`06-perf-html-ship.md`](.agents/skills/moyu-scene-studio/references/06-perf-html-ship.md) | `scripts/verify-showcase.ts` (`npm run verify:showcase -- --min-fps-retina 60`) + `scripts/promote.ts` |

```mermaid
flowchart TB
  G1["<b>Gate 1 · Datum &amp; Law</b><br/>refs/ · datum.json · 3-ring 360° greybox<br/>verify:law (&lt;1s Node) + verify:roam"]
  G2["<b>Gate 2 · Clay Hierarchy</b><br/>#808080 clay + Macro Light/Fog 4-Layer<br/>verify:lens --clay-hierarchy"]
  G3["<b>Gate 3 · 6+2 Assets</b><br/>4-class split · meso breakup · D65<br/>verify:assets (8-view + 3-bay)"]
  G4["<b>Gate 4 · Surface &amp; SPOM</b><br/>Vertical slice · Surface 6-Layer · anti-tiling<br/>verify:lens (Lens v5 micro-spectrum)"]
  G5["<b>Gate 5 · Coupling &amp; Dynamics</b><br/>WorldCouplingField v2 · Tick DAG<br/>verify:lens + verify:coupling + eval/dynamic"]
  G6["<b>Gate 6 · Perf &amp; HTML Ship</b><br/>Vite 8 file:// HTML · Retina 2x &gt;= 60 FPS<br/>verify:showcase + npm run promote"]

  G1 -->|"PASS"| G2 -->|"PASS"| G3 -->|"PASS"| G4 -->|"PASS"| G5 -->|"PASS"| G6
  G4 -.->|"Lift-to-Function (Q1/Q3)"| G3
```

### Non-Negotiable Verification Invariants

1. **Zero `c = a + b` Averaging**: `Lens v5` renders an exact un-aliased 24-bit `ObjectID` pass (`samples: 0`, `unknownObjectIdPixels === 0`) and evaluates every visible mesh (`>= 0.5%` hero pixels) independently against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`.
2. **100% Coverage (`checkedMeshes === totalMeshes`)**: Every visible mesh enters the `Law` and `Lens` ledgers with zero escape hatches.
3. **Lexicographical Short-Circuit**: Any `Law` `FAIL` blocks `Lens` (`status: "BLOCKED_BY_LAW"`) before Chromium launches.
4. **Full-Resolution Comparison Strips**: `verify-lens.ts` writes `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png` in full mode, plus `strip-clay-hierarchy.png` in `--clay-hierarchy` mode.
5. **World-Space Camera-Invariant Baking & Omnidirectional Closure**: Seam subdivision and `aAutoOcc` remain 100% world-space camera-invariant (`NO_CAMERA_DEPENDENT_SCENE_BAKING`), and horizon closure holds across `hero`, `oblique_45`, and 8-azimuth `360°` roam (`OMNIDIRECTIONAL_HORIZON_CLOSURE`).

Full rule tables and schemas live in [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md).

---

## 3. Reusable Code Architecture

Code outside `eval/` flows strictly from `tools/` & `src/runtime/` → `src/styles/` & `src/materials/` & `src/assets/` → `src/scenes/` → `dist-showcase/` & `dist-site/`:

### 3.1 Universal 60 FPS Runtime Core (`src/runtime/`, 23 modules)

Style-agnostic rendering, math, coupling, atmosphere, roam, and fixed-timestep simulation primitives imported from `@/runtime` (`src/runtime/index.ts`):

| Module | File Path | Role |
|---|---|---|
| **`VolumeNoiseLUT`** | `src/runtime/VolumeNoiseLUT.ts` | Startup-baked seamless `64³` RGBA8 `Data3DTexture` volumes replacing heavy 3D noise loops with 1–2 trilinear fetches. |
| **`StaticShadowBaker`** | `src/runtime/StaticShadowBaker.ts` | Freezes static shadow-casting lights (`0` shadow passes/frame steady state) with per-light caster layers and `rebakeKey()` / `rebakeAll()`. |
| **`StaticMergeProxy`** | `src/runtime/StaticMergeProxy.ts` | Non-destructive static mesh batcher preserving `InstancedMesh`, `Sprite`, spatial culling chunks, and `assetLocal` attributes. |
| **`AdaptivePostStack`** | `src/runtime/AdaptivePostStack.ts` | Single-MRT post stack (`0.5×` GTAO, `0.35×` selective emissive bloom, split-tone grade, AgX, vignette, SMAA) + `effectiveDprForQuality`. |
| **`DirtyPlanarReflector`** | `src/runtime/DirtyPlanarReflector.ts` | Camera-dirty planar reflection cache for single and multi-receiver WebGL2-safe wet mirrors (`receiverDrawsInPass === 0`). |
| **`surfaceNormals`** | `src/runtime/surfaceNormals.ts` | Mikkelsen surface-gradient bump (`bumpNormal`), LOD/AA fades (`pixelSize`, `lod`, `aaFactor`), and differential curvature. |
| **`contactOcclusion`** | `src/runtime/contactOcclusion.ts` | CPU vertex contact-occlusion baker (`bakeOcc`, `ensureContactOcclusion`, `contactOccNode`). |
| **`autoContactOcclusion`** | `src/runtime/autoContactOcclusion.ts` | World-space camera-invariant seam refinement + `aAutoOcc` vertex contact occlusion baking. |
| **`WorldCouplingField`** | `src/runtime/WorldCouplingField.ts` | Tri-Zone Ground RVT, `ContactCouplingMode` (`'organic-grow' \| 'weathered-rest' \| 'clean-gasket'`), `overheadDripAndCanopy`, and `computeTwoBodyColoredContactAO`. |
| **`CouplingPostStack`** | `src/runtime/CouplingPostStack.ts` | Dual-mode photoreal (`SSGI`, `SSR`, godrays, micro-DOF, halation, Karis clamp) and anime (`Kuwahara`, watercolor edge, light-wrap) post stack. |
| **`PhysicalSkyPMREM`** | `src/runtime/PhysicalSkyPMREM.ts` | Procedural HDR Rayleigh/Mie physical sky + live `PMREMGenerator` IBL synced with `onRelight`. |
| **`WinterAtmospherePool`** | `src/runtime/WinterAtmospherePool.ts` | Stratified atmospheric mist/snow particle pool primitives. |
| **`FreeRoamController`** | `src/runtime/FreeRoamController.ts` | Domain ④ collision-clamped free-roam camera controller with presets and snapshots. |
| **`AutomotiveStudioIBL`** | `src/runtime/AutomotiveStudioIBL.ts` | Offline-safe (`file://`) CC0 `.hdr` RGBE → `PMREMGenerator` environment & sky loader. |
| **`BakedContactShadow`** | `src/runtime/BakedContactShadow.ts` | Physical vehicle ground contact AO plane + steering-aware 4-tire contact pockets. |
| **`VehiclePhysics6DOF`** | `src/runtime/VehiclePhysics6DOF.ts` | Clean-room MIT 480 Hz (`240 Hz × 2`) zero-GC 6-DOF vehicle rigid body, ARB suspension, and Pacejka tyres. |
| **`VehicleTelemetry`** | `src/runtime/VehicleTelemetry.ts` | Zero-GC telemetry bus connecting vehicle physics to rig kinematics and HUDs. |
| **`ArticulatedRigSolver`** | `src/runtime/ArticulatedRigSolver.ts` | Level 1 & Level 2 vehicle kinematics (wheel travel, Ackermann steering, damped panels, exploded view, airbrake). |
| **`CharacterRigSolver`** | `src/runtime/CharacterRigSolver.ts` | Humanoid eye/head Look-At, blink, breathing, and spring-damper secondary wind chains. |
| **`SimulationKernel`** + **`detMath`** | `src/runtime/SimulationKernel.ts`, `src/runtime/detMath.ts` | Deterministic fixed-timestep 4-Domain Tick DAG with α-interpolated snapshots and FNV-1a hashes. |
| **`cloudGoboLight`** | `src/runtime/cloudGoboLight.ts` | Deterministic sun-projected world-space cloud-gobo `3:1` value grouping (`createCloudGoboUniforms`, `updateCloudGobo`, `sampleCloudGobo`). |
| **`parallaxRelief`** | `src/runtime/parallaxRelief.ts` | Dual-backend TSL stepped Parallax Occlusion Mapping (POM) with marched grazing contact self-shadow (`parallaxRelief`), distance LOD fade, and cotangent/triplanar fallback. |

### 3.2 Style Operator Library (`src/styles/`, 38 ops across 5 namespaces)

| Namespace | Directory | Count |
|---|---|---|
| **`photoreal-ornate`** | `src/styles/photoreal-ornate/ops/` | 17 (`microMineralGrit` .. `clothSilkSheen`, `mingSnowBastionPbr`) |
| **`photoreal-cinematic`** | `src/styles/photoreal-cinematic/ops/` | 10 (`stuccoWaterStreak` .. `rubberTreadWear`) |
| **`anime-painterly`** | `src/styles/anime-painterly/ops/` | 5 (`PainterlyCloudSky`, `animeCelGradient`, `sunHalationRim`, `transferDomeNormals`, `diagonalWindowGlint`) |
| **`photoreal-gritty`** | `src/styles/photoreal-gritty/ops/` | 5 (`grittyMicroTextures`, `spalledConcreteRebar`, `rubbleDustAccumulation`, `battlefieldSmokeFireSky`, `koenjiStationPbr`) |
| **`anime-ghibli`** | `src/styles/anime-ghibli/ops/` | 1 (`koenjiOvergrownCel`) |

### 3.3 Catalogs, Tools & Standalone Deliverables

- **Generators & CLIs**: `tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`, `tools/blender-char-gen/prep_optics_bust.py`, `tools/blender-yuhuang-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts`, `scripts/promote.ts`.
- **Manifests & Contracts**: `src/materials/manifest.json` (76 materials, 72 verified), `src/assets/manifest.json` (69 assets, 69 promoted), `src/assets/vehicles/manifest.json` (6 families × 18 MIT normalized vehicles), `src/assets/characters/contract/characterRig.ts`, `src/design-system/styles/`.
- **Deliverables**: 11 standalone `file://` HTML showcases in `dist-showcase/` (incl. `dist-showcase/yuhuang-snow-bastion-7r.html` for `019-yuhuang-snow-bastion`) + lazy-loaded 18-car Horizon Festival Showroom in `dist-site/horizon-fleet/`.

---

## 4. Deterministic Fault Routing (`Fault.owner`)

| `Fault.owner` | Typical Rules / Symptoms | Owning Code | Hard Prohibition |
|---|---|---|---|
| **`GEOMETRY`** | `TOPOLOGY_INTEGRITY`, `SOLID_MIN_THICKNESS`, `VISIBLE_BACKFACE`, `PER_OBJECT_ORTHO_BOX_BAN`, `GEOMETRIC_DENSITY_3SCALE`, `NO_CAMERA_DEPENDENT_SCENE_BAKING`, `BACK_AND_TOP_DETAIL_PARITY`, `MODULAR_3BAY_SEAM_CONTINUITY` | `tools/`, `src/assets/`, scene solid builders | Never mask paper walls, blank backs, or missing bevels with bumps, fog, rim light, or camera crops. |
| **`LAYOUT`** | `ATTACHMENT_REST_EMBED`, `ATTACHMENT_ANCHOR_EMBED`, `ATTACHMENT_DEEP_COLLISION`, `ATTACHMENT_UNGROUNDED_ISLAND`, `DATUM_SCALE_GAUGE`, `FRUSTUM_HORIZON_CLOSURE`, `OMNIDIRECTIONAL_HORIZON_CLOSURE` | `src/scenes/`, `datum.json`, `roamContract.ts` | Never hide floating props or bare aerial slabs with grass, AO darkening, or ad-hoc grey boxes. |
| **`MATERIAL`** | `NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `MULTI_SCALE_DETAIL_SPECTRUM`, `BOUNDARY_COLOR_CONTINUITY` (crushed albedo / organic root jump), `INSTANCE_VARIATION`, `CROSS_BOUNDARY_COUPLING` (brushwork), `ALBEDO_PHYSICAL_BAND`, `METALLIC_POLARIZATION`, `ALBEDO_INTRA_FACE_NOISE`, `SURFACE_ROUGHNESS_VARIANCE`, `MICRO_NORMAL_HF_BOUND`, `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE`, `SHADING_TERMINATOR_PROFILE` | `src/materials/`, `src/styles/`, `WorldCouplingField` | Never hardcode world XYZ in `src/styles/`, crush contact albedo, bake sunset tint into assets, or add style logic to `src/runtime/`. |
| **`LIGHT`** | `DEPTH_PLANE_VALUE_SEPARATION`, `CAVITY_AND_UNDEREAVE_OCCLUSION`, `BOUNDARY_COLOR_CONTINUITY` (black moat / `seamClear` gap), `CROSS_BOUNDARY_COUPLING` (radiometric bounce / silhouette spread / light-wrap), `CEL_VALUE_CLUSTERS`, `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM`, `RELIGHT_BLACK_CRUSH`, `RELIGHT_WHITE_CLIP`, `RELIGHT_BAKED_SHADOW_FREEZE` | Lighting rig, `PhysicalSkyPMREM`, `WorldCouplingField`, `CouplingPostStack`, `StaticShadowBaker` | Never paint dark shadows or black moats into contact grooves, or starve `0–11 cm` ground bounce. |
| **`PERF`** | Sub-60 FPS Retina `2.0×`, draw/ALU spike, WebGL2 warning | `src/runtime/` & Vite configs | **Zero-Detail-Loss Law**: never drop geometry, foliage, shadows, reflections, or post. |

---

## 5. Dynamic Simulation Contract (4-Domain Tick DAG)

Fixed-timestep (`120–480 Hz`) single-writer simulation decoupled from `60 Hz+` presentation:

1. **Tick Order**: ① Control FSM (intents/locks) → ② Physics (`VehiclePhysics6DOF`, rigid bodies & contacts) → ③ Motion/IK/PBD (`ArticulatedRigSolver`, `CharacterRigSolver`) → ④ Camera rig (`FreeRoamController`). Presentation reads α-interpolated `Prev ↔ Curr` snapshots without writing back.
2. **Formal Dynamic Checks (`eval/dynamic/`)**: `eval/dynamic/fsmModelChecker.ts`, `eval/dynamic/stlMonitor.ts`, `eval/dynamic/signals.ts`, plus bit-exact FNV-1a replay hashes (`src/runtime/SimulationKernel.ts`, `src/runtime/detMath.ts`).
