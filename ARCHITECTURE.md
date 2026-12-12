# `moyu-threejs` — Core Architecture Constitution v2.0 (Three Orthogonal Axes)

> **Version**: `2.0` · **Effective**: 2026-12-12 · **Supersedes**: v1 Static 2 × 2 Orthogonal Matrix, archived verbatim at [`docs/archive/v1-static-2x2/ARCHITECTURE.v1.md`](docs/archive/v1-static-2x2/ARCHITECTURE.v1.md) ([archive note](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)).
> **Companion spec**: [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md) holds the full eval schemas, scoring formulas, STL rule catalog, and router design.
>
> **Purpose**: This document is the authoritative architecture of `moyu-threejs`. Every coding agent, every skill under `.agents/skills/`, every material recipe, every runtime primitive, and every R1–R7 scene pipeline obeys it.

### Reading guide

| If you are… | Read |
|---|---|
| Building a scene, material, or asset | §1, §2, §6, §7 |
| Writing runtime, physics, rig, or camera code | §1, §2.2, §3 |
| Writing gates, metrics, or critique | §1, §4, §7, then the companion spec |
| Checking what is shipped vs planned | §8 |

### Status labels

v2 mixes shipped code with planned work. Every new symbol in this document carries one of two labels:

- **Shipped**: exists on disk and runs in at least one committed scene.
- **Planned (v2)**: specified here. Not on disk yet. Agents must not import it until §8 marks it shipped.

---

## 1. System Overview — Three Orthogonal Axes

v1 had one axis of decomposition: the static 2 × 2 matrix (`Q1`–`Q4`). It scaled to fourteen R7 showcases (`004`–`017`), but it left three gaps:

1. **No content layer before Q1–Q4.** Hero characters and sculpts were generated inside scene code, so silhouette and anatomy defects got "fixed" with Q3 shaders.
2. **Evaluation lived inside the creative zone.** Gate thresholds sat in Q4 design-system JSON, so the agent that tuned the look could also tune the bar.
3. **No model of time.** Physics, rigs, and cameras updated at render rate with no ownership rules, so dynamic bugs (foot-skate, wall-clipping cameras, tunneling) had no route.

v2 closes each gap with its own axis. The axes are orthogonal: a change on one axis must not require a change on another.

| Axis | Question it answers | Owner directories | Changes when… |
|---|---|---|---|
| **Axis 1 · Static 2 × 2 Matrix + L0** | *What is the thing, and how is it drawn?* | `tools/`, `src/runtime/`, `src/assets/`, `src/materials/`, `src/styles/`, `src/design-system/`, `src/scenes/` | A new asset, material, style op, or scene ships. |
| **Axis 2 · Dynamic 4-Domain Tick DAG** | *How does it move, and who may write which state each tick?* | `src/runtime/` (kernel + solvers), Q2 `DynamicContract` | A new controller, physics body, rig, or camera behavior ships. |
| **Axis 3 · Isolated Eval & Formal Verification** | *Is it good, and is it correct?* | `eval/` (read-only to builders) | A new metric, spec, STL rule, or calibration ships. |

```mermaid
flowchart TB
  subgraph AX1["Axis 1 · Static 2×2 Matrix + L0"]
    L0["L0 · Content Acquisition<br/>Blender compile / assemble / bake"]
    Q1["Q1 · Universal Runtime<br/>src/runtime/"]
    Q2["Q2 · Universal Data & Contracts<br/>manifests · brief.json · DynamicContract"]
    Q3["Q3 · Style Operators<br/>src/styles/&lt;style&gt;/ops/"]
    Q4["Q4 · Scenes & Creative Tokens<br/>src/scenes/ · design-system"]
    L0 --> Q2
    Q1 --> Q3
    Q2 --> Q4
    Q3 --> Q4
  end

  subgraph AX2["Axis 2 · Dynamic Tick DAG (fixed dt)"]
    D1["① Control FSM"] --> D2["② Physics & World Laws"]
    D2 --> D3["③ Motion / IK / PBD"]
    D3 --> D4["④ Camera"]
  end

  subgraph AX3["Axis 3 · eval/ (read-only to builders)"]
    STATIC["Static Eval<br/>E0–E3 × T1–T3"]
    DYN["Formal Verification<br/>FSM check · STL · Replay"]
    ROUTER["Step 06 Router<br/>eval/router.json"]
    STATIC --> ROUTER
    DYN --> ROUTER
  end

  Q4 -->|"renders, AOVs, meshes"| STATIC
  AX2 -->|"per-tick signal traces"| DYN
  Q2 -.->|"FSM table, ROM, colliders"| AX2
  ROUTER -.->|"fault → owning layer / domain"| AX1
  ROUTER -.->|"fault → owning domain"| AX2
```

**Orthogonality rules**

1. Axis 3 reads Axis 1 and Axis 2 outputs. It never imports builder code paths for scoring, and builders never import from `eval/`.
2. Axis 2 reads Axis 1 Q2 contracts (`DynamicContract`). It never reads Q4 creative tokens.
3. Axis 1 Q4 holds no evaluation thresholds and no simulation constants.

---

## 2. Axis 1 — Static 2 × 2 Orthogonal Matrix + L0 Content Acquisition

### 2.0 Core thesis (unchanged from v1)

Procedural AAA WebGPU/WebGL2 scene authoring with LLM agents fails in two predictable ways when everything is mixed into ad-hoc scene scripts:

1. **Math & GPU fragility**: agents break surface-gradient normal math, trigger WebGL2 reflector feedback loops, write 4,000-ALU per-pixel 3D Perlin/Worley loops that tank Retina `2880×1800` FPS, or regress stylized shaders into plastic/clay spheres.
2. **Aesthetic rigidity**: locking composition, palette, wear weights, or lighting mood inside monolithic shaders blocks art-direction iteration during R1–R6 critique.

The matrix splits code along two axes:

- **Axis A — Pure Function (`Fn`) vs Declarative Layer.** `Fn` = stateless, math-sensitive, GPU-critical primitives, locked as strictly typed TS/TSL functions. Declarative = ordered stacks, weights, contracts, and manifests that agents assemble and tune.
- **Axis B — Universal vs Style-Specific.** Universal (`Q1`/`Q2`) = invariants shared by *Black Myth: Wukong*, *GTA 6*, Shinkai anime, and *Battlefield* grit. Style-specific (`Q3`/`Q4`) = each art direction's visual grammar.

v2 adds **L0** in front of the matrix. L0 is not a fifth quadrant; it is the compile step that produces the geometry and baked maps the quadrants consume.

| | **Pure Function (`Fn`)** *(Stateless · Math-Sensitive · Perf/Craft-Locked)* | **Declarative Layer** *(Ordered Composition · Weights · Contracts)* |
|---|---|---|
| **Universal** | **Q1 · Universal Runtime (`src/runtime/`)**<br/>*Agent calls, never rewrites inline*<br/>Rendering: `VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `AutomotiveStudioIBL`, `BakedContactShadow`<br/>Dynamics: `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `SimulationKernel` (+ `detMath`), *Planned (v2)*: `SpecularAA` | **Q2 · Universal Data & Contracts**<br/>*Agent assembles & tunes*<br/>Surface Layer Stack, Scene Stage Stack, `brief.json`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json`, `src/assets/vehicles/contract/vehicleSchema.ts`, `src/assets/vehicles/contract/industrialAssembly.ts`, `src/assets/characters/contract/characterRig.ts`, `DynamicContract` (`src/assets/dynamic/dynamicContract.ts`) |
| **Style-Specific** | **Q3 · Style Operators (`src/styles/<style>/ops/`)**<br/>*Deep-craft once, 1-line reuse*<br/>`photoreal-ornate/ops/`, `photoreal-cinematic/ops/`, `anime-painterly/ops/`, `photoreal-gritty/ops/` | **Q4 · Scenes & Creative Tokens**<br/>*Creative iteration zone, no eval thresholds*<br/>`src/design-system/styles/`, `src/materials/<pack>/`, `src/assets/<pack>/`, `src/scenes/<id>/` |
| **Pre-matrix** | **L0 · Content Acquisition & Asset Compilation** — `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts` | |

```mermaid
flowchart LR
  REF["Gate 0 references<br/>scripts/fetch-refs.ts"] --> L0
  subgraph L0["L0 · Content Acquisition & Asset Compilation"]
    direction TB
    PROC["Procedural periodic geometry<br/>chains · scales · fasteners · groom"]
    SCULPT["High-density organic / hero sculpts<br/>anatomy · armor · faces"]
    BAKE["Bake: curvature · AO · ID · normal maps"]
    NORM["Normalize & validate<br/>ingest:car · ingest:character (planned)"]
    PROC --> NORM
    SCULPT --> BAKE --> NORM
  end
  L0 -->|"GLB + baked maps + rig manifest"| Q2["Q2 Contracts"]
  L0 -->|"baked masks"| Q3["Q3 Style Ops"]
  Q1["Q1 Runtime"] -->|"LUT · bump · AO · post · solvers"| Q3
  Q1 -->|"shadows · proxy · reflectors"| Q2
  Q2 -->|"structures & contracts"| Q4["Q4 Scenes & Tokens"]
  Q3 -->|"composed in 1 line"| Q4
  Q4 -.->|"Step 06: surface craft gap only"| Q3
  Q4 -.->|"Step 06: silhouette / anatomy / clipping"| L0
```

### 2.1 L0 · Content Acquisition & Asset Compilation

**Rule**: Blender is a compiler, assembler, and baker. It is not a scene renderer. L0 outputs deterministic, normalized GLB files plus baked texture masks plus a rig/joint manifest. Nothing downstream may compensate for a defect that belongs in L0.

| Content class | Where it is made | Why |
|---|---|---|
| **Procedural periodic geometry** (chains, scale mail, rivets/fasteners, tread, hair/fur groom cards, plume barbs) | Blender geometry nodes or Python generators (`tools/blender-car-gen/generate_supercar.py`, `tools/blender-char-gen/generate_great_sage.py`), or Q3 geometry ops for style-specific repeats | Exact repetition and parametric density. Cheap to regenerate. |
| **High-density organic / hero sculpts** (faces, anatomy, muscle masses, armor plates, cloth folds) | Blender sculpt or licensed source meshes, prepped by `tools/blender-char-gen/prep_optics_bust.py` | Silhouette and anatomy need artist-grade topology that procedural TSL cannot fake. |
| **Baked maps** (curvature, AO, material ID, tangent-space normal from high-poly) | Blender bake step in the same generator | Feeds Q3 masks and the Q2 surface-gradient normal composition (§2.3). |
| **Normalization** | `scripts/ingest-car-glb.mjs` (`npm run ingest:car`) · *Planned (v2)*: `ingest:character` | Units (`1 unit = 1 m`), axes, pivots, node naming, triangle budgets, and contract validation (`StandardCarRig`, `CharacterRigManifest`). |

**Shipped L0 outputs**: `src/assets/hypercar12r/models/ferrari-articulated.glb` + `src/assets/hypercar12r/models/ferrari-articulated.joints.json`, `src/assets/characters/reference-head/optics-bust.glb`, `src/assets/characters/wukong-great-sage/wukong-great-sage.glb` + `src/assets/characters/wukong-great-sage/wukong-great-sage.meta.json`, and the 18-vehicle fleet in `src/assets/vehicles/manifest.json`.

### 2.2 Q1 · Universal Runtime (`src/runtime/`)

- **Agent rule**: call via `@/runtime`. Never duplicate or rewrite inside scenes or material packs.
- **Purity law**: zero style palettes, zero cel terms, zero scene coordinates. Style-specific primitives (such as `PainterlyCloudSky`) live in Q3.
- **v2 addition**: dynamic primitives must follow the Tick DAG ownership contract in §3. A solver writes only its own domain's state.

| Module | File Path | Core Exported Symbols | Role | Tick Domain | Status |
|---|---|---|---|---|---|
| **VolumeNoiseLUT** | `src/runtime/VolumeNoiseLUT.ts` | `VolumeNoiseLUT`, `getVolumeNoiseLUT`, `lutNoise`, `lutFbm`, `lutWarpVec3`, `lutCellEdge`, `lutCellDist` | Startup-baked seamless `64³` RGBA8 `Data3DTexture` volumes replacing 4,000-ALU 3D noise loops with 1–2 trilinear fetches. | — | Shipped |
| **StaticShadowBaker** | `src/runtime/StaticShadowBaker.ts` | `StaticShadowBaker`, `createStaticShadowBaker` | Freezes static shadow-casting lights (`0` shadow passes/frame steady state) with per-light caster layer masks and `rebakeKey()` / `rebakeAll()`. | — | Shipped |
| **StaticMergeProxy** | `src/runtime/StaticMergeProxy.ts` | `StaticMergeProxy`, `buildStaticMergeProxy`, `enableCameraLayers` | Lossless non-destructive static mesh batcher preserving `InstancedMesh`, `Sprite`, spatial chunks, and `assetLocal` attributes. | — | Shipped |
| **AdaptivePostStack** | `src/runtime/AdaptivePostStack.ts` | `AdaptivePostStack`, `createAdaptivePostStack`, `effectiveDprForQuality`, `nextQualityPreset`, `QUALITY_PRESET_LABELS` | Single-MRT (`output`, `normalView`, `emissive`) post stack: `0.5×` GTAO, `0.35×` selective emissive bloom, split-tone grade, AgX, vignette, SMAA. | Presentation | Shipped |
| **DirtyPlanarReflector** | `src/runtime/DirtyPlanarReflector.ts` | `DirtyPlanarReflector`, `attachDirtyPlanarReflector` | Camera-dirty planar reflection cache for single (`ReflectorNode`) and multi-receiver WebGL2-safe wet mirrors (`receiverDrawsInPass === 0`). | Presentation | Shipped |
| **Surface Normals** | `src/runtime/surfaceNormals.ts` | `bumpNormal`, `pixelSize`, `lod`, `aaFactor`, `surfaceCurvature`, `unsignedCurvature` | Universal Mikkelsen (2010) single-height surface-gradient bump, screen-space LOD/AA fades, and differential curvature. v2 extends this toward Mikkelsen (2020) gradient composition (§2.3). | — | Shipped |
| **Contact Occlusion** | `src/runtime/contactOcclusion.ts` | `bakeOcc`, `ensureContactOcclusion`, `contactOccNode` | Universal CPU vertex contact-occlusion baking (`aOcc`) for plinth skirts, stair risers, boulders, trunks, and curbs. | — | Shipped |
| **VehiclePhysics6DOF** | `src/runtime/VehiclePhysics6DOF.ts` | `VehiclePhysics6DOF`, `VEHICLE_PHYSICS_PRESETS`, `FLAT_GROUND_QUERY` | Clean-room MIT 480 Hz (`240 Hz × 2`) zero-allocation 6-DOF vehicle rigid body, 4-wheel ARB suspension, Pacejka combined-slip friction ellipse, thermal tyre/brake, 4 handling presets (`gt3Track`, `supercarRoad`, `rallyGritty`, `arcadeAnime`). | ② | Shipped |
| **VehicleTelemetry** | `src/runtime/VehicleTelemetry.ts` | `createVehicleTelemetry`, `syncVehicleTelemetryFrom6DOF`, `advanceLightsBlinkPhase`, `brakeTempNormToCelsius`, `celsiusToBrakeTempNorm`, `WHEEL_INDEX` | Zero-GC mutable telemetry bus: kinematics, per-wheel `Float32Array(4)` suspension/clearance/spin/slip/brakeTemp/tyreTemp, light console, active aero, explode factor. | ② → read by ③④ | Shipped |
| **ArticulatedRigSolver** | `src/runtime/ArticulatedRigSolver.ts` | `ArticulatedRigSolver`, `createArticulatedRigSolver` | Zero-GC Level 1 & Level 2 telemetry-driven vehicle rig kinematics (chassis spring, suspension/Ackermann/caliper tracking, steering ×3.2 sync, `bindIndustrialAssembly()` critically damped panels, exploded view, Drive-Mode auto-close, `18°`/`42°` airbrake). | ③ | Shipped |
| **AutomotiveStudioIBL** | `src/runtime/AutomotiveStudioIBL.ts` | `AutomotiveStudioIBL`, `createAutomotiveStudioIBL`, `loadOfflineArrayBuffer`, `parseHdrBufferToDataTexture` | Offline-safe (`file://`, 0 network requests) CC0 `.hdr` RGBE → `PMREMGenerator` environment & backdrop loader with WebGPU/WebGL2 parity. | — | Shipped |
| **BakedContactShadow** | `src/runtime/BakedContactShadow.ts` | `createBakedContactShadow`, `createProceduralContactShadowTexture` | 1.5-ton vehicle contact AO plane + steering-aware 4-tire contact pockets with live `updateFromTelemetry()` grounding. | Presentation (reads ②) | Shipped |
| **CharacterRigSolver** | `src/runtime/CharacterRigSolver.ts` | `CharacterRigSolver`, `createCharacterRigSolver` | Style-agnostic zero-GC eye/head Look-At (`±24°` yaw / `±16°` pitch clamps + vergence + blink & breathing), spring-damper wind chains (`cape`, `plume`, `hair`, `sash`), armor exploded view. | ③ | Shipped |
| **SimulationKernel** | `src/runtime/SimulationKernel.ts` + `src/runtime/detMath.ts` | `SimulationKernel`, `createSimulationKernel`, `KernelAction`, `KernelEventType`, `KernelSignals`, `createTickInput`; `dsin`, `dcos`, `datan2`, `fnv1a32`, `prngNext` | Three-free 120 Hz fixed-timestep accumulator (clamped substeps), seeded PRNG substreams, strict ① → ② → ③ → ④ Tick DAG (table-driven FSM, swept-circle CCD vs contract colliders, foot-grounding + hand-grip two-bone IK, PBD chains, jerk-limited spring-arm camera with occlusion anticipation), double-buffered `Prev ↔ Curr` snapshots with `sampleInterpolated(α)`, per-tick packed state + FNV-1a hash for bit-exact replay, raw trace rows for Axis 3 (§3). Proven by `018-wukong-combat-arena`. | Kernel | Shipped |
| **SpecularAA** | *Planned (v2)* | `specularAARoughness` | Geometric specular anti-aliasing (normal-variance roughness widening, Kaplanyan/Tokuyoshi style) to kill sub-pixel sparkle on fur, filigree, and flakes in temporal `ꟻLIP` checks. | Presentation | Planned (v2) |
| **Barrel** | `src/runtime/index.ts` | Re-exports all 14 shipped Q1 modules | Single canonical import surface (`@/runtime`). | — | Shipped |

### 2.3 Q2 · Universal Data & Contracts

- **Agent rule**: assemble and parameterize cleanly. Never skip a required layer or break the single-normal-write contract.
- **Universal Surface Layer Stack** (all R4–R7 recipes):
  1. `Base` — physical or style-bounded linear albedo + base roughness/metalness range
  2. `Macro` — low-frequency world-space tone/hue breakup (`lutFbm`) preventing flat blocks
  3. `Seam` — joints, chisel edges, planks, ribs, fracture boundaries
  4. `Weather` — cavity/crevice darkening (`aOcc`, curvature, or baked L0 curvature/AO), moss, rust, dust, drip streaks
  5. `Wetness` — Lagarde porosity darkening, puddle masks, planar mirror handover
  6. `SingleHeight` — sum procedural height deltas into one scalar field, then compose with any baked normal map (below), then write the normal **exactly once** (`normalWrites === 1`)
- **Universal Scene Stage Stack** (`R1`–`R6`): `Terrain → Arch → Foliage → Props → Light → Atmos → Post`
- **Static declarative contracts (Shipped)**:
  - Scene spatial contract: `brief.json` (`1 unit = 1 m`, `flush`/`rooted` anchors, vetted Gate 0 `references[]`, canonical `cameras`)
  - Library registries: `src/materials/manifest.json` (193 materials, 178 LookDev-verified), `src/assets/manifest.json` (112 promoted assets), the Character Rig Contract (`src/assets/characters/contract/characterRig.ts`), and the Vehicle Fleet Catalog `src/assets/vehicles/manifest.json` (6 families × 18 MIT normalized `StandardCarRig` vehicles; schema `src/assets/vehicles/contract/vehicleSchema.ts`; Level 2 Industrial Assembly contract `src/assets/vehicles/contract/industrialAssembly.ts`)
  - Integrity, reference, ingest & ship CLIs: `scripts/fetch-refs.ts`, `scripts/ingest-car-glb.mjs`, `scripts/promote.ts`, `scripts/verify-skills.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts`, `scripts/render.ts`

#### `DynamicContract` (Shipped: `src/assets/dynamic/dynamicContract.ts`)

Every dynamic entity (vehicle, character, articulated prop) ships one `DynamicContract` next to its GLB. Axis 2 domains read it; Axis 3 monitors read the same file to derive STL bounds. One source of truth, two consumers.

| Field | Consumer | Content |
|---|---|---|
| `colliders` | Domain ② | Convex hulls / capsules per rigid cluster, collision layers, CCD flag per body |
| `massProperties` | Domain ② | Mass (kg), center of mass, inertia tensor per body |
| `joints` / `romLimits` | Domains ②③ | Joint type, axis, min/max angle per DOF, swing-twist cones, stiffness/damping |
| `fsm` | Domain ① + offline model checker | Discrete state set, transition table `(state, event, guard) → state`, mutex groups, cooldowns, interrupt policy |
| `ikChains` / `contacts` | Domain ③ | Foot/hand effectors, grip sockets, ground probe offsets, support polygon definition |
| `secondaryChains` | Domain ③ | PBD particle chains for cape/hair/plume (reuses `SecondaryWindChainSpec` from `src/assets/characters/contract/characterRig.ts`) |
| `cameraConstraints` | Domain ④ | Safe-sphere radius around camera, `zNear` clearance, line-of-sight target points, framing weights |

The existing `CharacterRigManifest`, `StandardCarRig`, and Level 2 `joints.json` contracts stay valid. `DynamicContract` extends them; it does not replace them.

**Shipped instance**: `src/assets/dynamic/contracts/wukongCombatArena.ts` (`DynamicSceneContract` for `018-wukong-combat-arena`): Wukong + Stone Vanguard FSMs, humanoid skeleton specs (Great Sage joint layout verbatim from the 017 GLB), action clips, arena/pillar/brazier collider proxies, PBD chains, motion limits, `CameraSafetyContract`, and the 9-rule STL catalog. The shipped schema uses `fsm`, `collider`, `skeleton` (two-bone IK chains + grip sockets), `clips`, `secondaryChains`, `limits`, and `camera`; `massProperties` beyond capsule mass and per-joint `romLimits` remain **Planned (v2)**.

#### Mikkelsen (2020) surface-gradient normal composition

v1 locked one rule: exactly one normal write per material (`normalWrites === 1`). v2 keeps that rule while allowing L0 baked normal maps.

The method converts every normal source into a **surface gradient** $\Gamma$ (a vector tangent to the base surface), sums the gradients, and resolves once:

$$
\Gamma_{\text{total}} = \Gamma_{\text{baked}}(\text{normal map}) + \Gamma_{\text{height}}(h_{\text{procedural}}),\qquad
\mathbf{n}' = \operatorname{normalize}(\mathbf{n} - \Gamma_{\text{total}})
$$

- $\Gamma_{\text{baked}}$ comes from the tangent-space normal map: $\Gamma = \mathbf{t}\,\frac{-n_x}{n_z} + \mathbf{b}\,\frac{-n_y}{n_z}$ in Mikkelsen's formulation.
- $\Gamma_{\text{height}}$ comes from the screen-space derivatives of the summed procedural height, exactly as `bumpNormal` computes today.
- Gradients add linearly. Normals do not. Blending two perturbed normals (lerp, UDN, or whiteout) is banned because it double-writes and breaks the R5 `normalWrites === 1` gate.

### 2.4 Q3 · Style-Specific Operators (`src/styles/<style>/ops/`)

- **Agent rule**: deep-craft once via a focused worker when Step 06 reveals a **surface** craft gap, then call in 1 line across recipes and future scenes of the same style.
- **v2 input rule**: when L0 baked curvature/AO/ID masks exist for an asset, Q3 ops consume them instead of re-deriving cavity from screen-space curvature.
- **v2 boundary rule**: Q3 is **not responsible for compensating broken geometry silhouettes, anatomy, sculpt volume, or interpenetration.** A Q3 op that darkens, fogs, or rims a region to hide a geometry defect fails review. Those defects route to L0 or Q2 (§7).
- Re-exported from `src/styles/index.ts` and each per-style `src/styles/<style>/ops/index.ts`.

| Style Profile | Directory | Extracted Operators & Symbols | Proven Source Scene |
|---|---|---|---|
| **`photoreal-ornate`** | `src/styles/photoreal-ornate/ops/` | `microMineralGrit.ts` (`microMineralGrit`, `granularSandFuzz`, `weatheringPits`), `crevicePatinaPolish.ts` (`creviceCavityMask`, `antiqueBronzePatina`), `worldMossAccumulation.ts` (`worldMossAccumulation`), `organicGrainStretch.ts` (`stretchAlongGrain`, `organicGrainStretch`, `woodGrowthRings`), `reliefCavityGoldPolish.ts` (`getOrBakeReliefMaps`, `reliefCavityGoldPolish`), `filigreeOpenworkRelief.ts` (`FILIGREE_LAYOUT`, `bakeFiligreeOpenworkMap`, `filigreeOpenworkRelief`, `filigreeRimSparkle`), `iridescentMembrane.ts` (`iridescentMembrane`), `porcelainGlazeGilt.ts` (`getPorcelainGiltAtlas`, `getEbonyCloudInlayAtlas`, `porcelainGlazeGilt`, `ebonyCloudInlay`, `prewarmPorcelainGiltAtlases`), `snowAccumulation.ts` (`snowAccumulation`, `applySnowAccumulation`), `windErodedSandstone.ts` (`windErodedSandstone`), `autumnSubsurfaceFoliage.ts` (`getAutumnSprigAtlas`, `createAutumnLeafClusterGeometry`, `createFallenLeafGeometry`, `autumnSubsurfaceFoliage`), `carvedScriptRelief.ts` (`getOrBakeCarvedScriptMaps`, `prewarmCarvedScriptMaps`, `carvedScriptRelief`), `humanSkinSSS.ts` (`getSkinMicroPoreTexture`, `createHumanSkinSSSMaterial`), `eyeCorneaOptics.ts` (`IRIS_PRESETS`, `getIrisAtlasTextures`, `createThreeLayerEye`), `hairFurAnisotropic.ts` (`HAIR_FUR_PRESETS`, `getHairStrandAtlas`, `createHairFurAnisotropicMaterial`), `clothSilkSheen.ts` (`CLOTH_PRESETS`, `getClothWeaveTextures`, `createClothSilkSheenMaterial`) | `004-wukong-shrine-7r` + Wave 1 Hero Props + Wave 2 Wukong Biomes (`007`–`010`) + `016-character-optics-lab` + `017-wukong-great-sage-hero` |
| **`photoreal-cinematic`** | `src/styles/photoreal-cinematic/ops/` | `stuccoWaterStreak.ts` (`stuccoWaterStreak`), `bentTubeNeonGlow.ts` (`bentTubeNeonGlow`), `metallicClearcoatPaint.ts` (`metallicClearcoatPaint`), `wetAsphaltReflect.ts` (`porosityWetten`, `streakedPlanarReflection`, `wetAsphaltReflect`), `automotiveMetallicFlake.ts` (`AUTOMOTIVE_PAINT_SWATCHES`, `FERRARI_OEM_SWATCH_ORDER`, `getAutomotiveFlakeTextures`, `automotiveMetallicFlake`), `automotiveGlassOptics.ts` (`automotiveGlassOptics`, `createAutomotiveGlassMaterial`), `headlightOptics.ts` (`createHeadlightOpticsPack`, `applyHeadlightOpticsToCar`), `carbonFiberWeave.ts` (`getCarbonFiberWeaveTextures`, `carbonFiberWeave`), `anisotropicBrakeRotor.ts` (`getBrakeRotorTextures`, `anisotropicBrakeRotor`), `rubberTreadWear.ts` (`getRubberTreadTextures`, `rubberTreadWear`) | `005-vice-ocean-drive-7r` + `012-hypercar-track-lookdev` + `014-automotive-photoreal-benchmark` |
| **`anime-painterly`** | `src/styles/anime-painterly/ops/` | `PainterlyCloudSky.ts` (`PainterlyCloudSky`, `createPainterlyCloudSky`, `skyDirFromAzEl`, `SHINKAI_DAY_PALETTE`, `SHINKAI_SUNSET_PALETTE`, `DEFAULT_SHINKAI_TOWERS`), `animeCelGradient.ts` (`animeCelTerms`, `animeCelMix`), `sunHalationRim.ts` (`sunHalationRim`), `transferDomeNormals.ts` (`createCuppedLeafCard`, `createLeafClusterRosetteGeometry`, `getLeafClusterRosetteGeometry`, `computeCanopyDomeNormal`, `scallopedLeafClusterAlpha`), `diagonalWindowGlint.ts` (`diagonalWindowGlint`) | `006-shinkai-coastal-anime` |
| **`photoreal-gritty`** | `src/styles/photoreal-gritty/ops/` | `grittyMicroTextures.ts` (`getGrittyMicroTextures`), `spalledConcreteRebar.ts` (`spalledConcreteRebar`, `concreteSpallFracture`, `blastFalloff`), `rubbleDustAccumulation.ts` (`rubbleDustAccumulation`, `rubbleScatter`), `battlefieldSmokeFireSky.ts` (`battleSkyDir`, `smokeMieScatter`, `createBattlefieldSkyDome`, `createSmokePlumeCurtainMaterial`, `createCombatFireCurtainMaterial`, `createDustHazeShaftMaterial`, `BATTLEFIELD_DAY_PALETTE`, `BATTLEFIELD_DUSK_PALETTE`, `DEFAULT_BATTLEFIELD_PLUMES`) | `011-battlefield-urban-ruins` |

### 2.5 Q4 · Scenes & Creative Tokens

- **Agent rule**: primary iteration zone for art direction, material slots, asset packs, and scene dressing.
- **v2 isolation rule**: Q4 holds creative tokens only (palette, exposure, fog, framing, slot weights). **Q4 holds no evaluation thresholds.** Pass/fail bounds live in `eval/profiles/` (Axis 3), which builders cannot write.
- **Migration note**: legacy scene design-system JSON files (for example `src/design-system/wukong-7r.json`) still carry v1 numeric gate thresholds that existing `gates.ts` modules read. They stay as-is so committed R7 renders remain reproducible. New scenes must not add thresholds to Q4. Thresholds migrate to `eval/profiles/<scene>.json` scene by scene (§8).
- **Style Profiles & Cross-Style Matrix** (`src/design-system/styles/`):
  - `src/design-system/styles/index.ts` (`getStyleProfile`, `evaluateLumaContract`, `CROSS_STYLE_TRANSFORMS`)
  - `src/design-system/styles/photoreal-ornate.json`
  - `src/design-system/styles/photoreal-cinematic.json`
  - `src/design-system/styles/anime-painterly.json`
  - `src/design-system/styles/photoreal-gritty.json`
  - `src/design-system/styles/cross-style-transforms.json`
- **Scene Design Systems**: `src/design-system/wukong-7r.json`, `src/design-system/vice-7r.json`, `src/design-system/anime-6r.json`, `src/design-system/wukong-thunderclap.json`, `src/design-system/wukong-tiger.json`, `src/design-system/wukong-purple-cloud.json`, `src/design-system/wukong-pagoda.json`, `src/design-system/battlefield-urban-ruins.json`, `src/design-system/hypercar-track-lookdev.json`, plus linters `src/design-system/lint-vice7r.ts`, `src/design-system/lint-anime6r.ts`.
- **Material & Asset Packs**: `src/materials/wukong7r/`, `src/materials/vice7r/`, `src/materials/anime6r/`, `src/materials/wukongThunderclap/`, `src/materials/wukongTiger/`, `src/materials/wukongPurpleCloud/`, `src/materials/wukongPagoda/`, `src/materials/battlefield11r/`, `src/materials/hypercar12r/`, `src/assets/wukong7r/`, `src/assets/vice7r/`, `src/assets/anime6r/`, `src/assets/wukongThunderclap/`, `src/assets/wukongTiger/`, `src/assets/wukongPurpleCloud/`, `src/assets/wukongPagoda/`, `src/assets/battlefield11r/`, `src/assets/hypercar12r/`, `src/assets/vehicles/`.
- **Scenes & Hero Props (`004`–`018` + Wave 1 Props)**: `src/scenes/004-wukong-shrine-7r/`, `src/scenes/005-vice-ocean-drive-7r/`, `src/scenes/006-shinkai-coastal-anime/`, `src/scenes/007-wukong-thunderclap-snow/`, `src/scenes/008-wukong-tiger-blood-pool/`, `src/scenes/009-wukong-purple-cloud-autumn/`, `src/scenes/010-wukong-pagoda-realm/`, `src/scenes/011-battlefield-urban-ruins/`, `src/scenes/012-hypercar-track-lookdev/`, `src/scenes/013-horizon-fleet-showroom/`, `src/scenes/014-automotive-photoreal-benchmark/`, `src/scenes/015-ferrari-industrial-assembly/`, `src/scenes/016-character-optics-lab/`, `src/scenes/017-wukong-great-sage-hero/`, `src/scenes/018-wukong-combat-arena/`, `src/scenes/props/wukong-jingubang/`, `src/scenes/props/wukong-wind-tamer/`, `src/scenes/props/wukong-plantain-fan/`, `src/scenes/props/wukong-medicine-gourd/`.

---

## 3. Axis 2 — Dynamic 4-Domain Fixed-Timestep Simulation Kernel (Tick DAG)

### 3.1 Kernel vs presentation

Simulation and rendering run on separate clocks. The simulation never sees the render frame rate.

| | **Deterministic Simulation Kernel** | **Variable-Rate Presentation** |
|---|---|---|
| Clock | Fixed `dt`, `120 Hz`–`480 Hz` (default `240 Hz`; Domain ② may substep, e.g. `VehiclePhysics6DOF` runs `240 Hz × 2 = 480 Hz`) | Display refresh, `60 Hz+` (uncapped in benchmarks) |
| State | Authoritative. Double-buffered: `Prev` and `Curr` snapshots | Derived. Never written back |
| Writes | Domains ①–④, each to its own state only | GPU buffers, uniforms, scene-graph transforms |
| Randomness | Seeded PRNG owned by the kernel | Free (VFX jitter, blue noise) |
| Time source | Tick counter `n`; `t = n · dt` | `performance.now()` |

Each display frame advances the kernel zero or more ticks, then presents an interpolated pose:

```ts
// Presentation loop (pseudocode). The kernel is the only writer of simulation state.
accumulator += Math.min(frameDeltaSeconds, MAX_FRAME_DELTA); // clamp spiral-of-death
while (accumulator >= dt) {
  snapshots.swap();                 // Prev ← Curr
  kernel.tick(inputQueue.take(n));  // ① → ② → ③ → ④ writes Curr
  n += 1;
  accumulator -= dt;
}
const alpha = accumulator / dt;     // α ∈ [0, 1)
present(lerp(snapshots.prev, snapshots.curr, alpha)); // positions: lerp, rotations: slerp
```

**Kernel determinism rules** (required for Layer 3 replay, §4.6):

1. No `Date.now()`, `performance.now()`, or `Math.random()` inside a tick.
2. Fixed iteration order over bodies, joints, and chains (sorted by stable ID, never by `Map` insertion of runtime-created objects).
3. Inputs enter only as a per-tick command record `inputQueue[n]`, so a recorded run can be replayed.
4. Zero allocation per tick (the existing zero-GC style of `VehiclePhysics6DOF` and `VehicleTelemetry`).
5. For cross-engine bit-exactness, avoid engine-specific transcendental functions in the tick (`Math.sin`, `Math.exp`, `Math.pow` are implementation-defined in ECMAScript); use fixed polynomial approximations or tabulated values.

### 3.2 The 4-Domain Tick DAG

Within one tick, domains run in a fixed order. Data flows one way. Each domain is the **single writer** of its state. Any backward influence (for example, Domain ③ reporting that a foot is planted) reaches Domain ① on the **next** tick as an observation, never by writing upstream state in the same tick.

```mermaid
flowchart LR
  IN(["inputQueue[n]<br/>player / AI commands"]) --> D1
  OBS(["observations[n-1]<br/>contacts · grounded · LOS"]) -.-> D1
  subgraph TICK["Tick n · fixed dt"]
    direction LR
    D1["<b>① Control & Action FSM</b><br/>HFSM states · mutexes · cooldowns<br/>writes: intents only"]
    D2["<b>② Physics & World Laws</b><br/>rigid bodies · joints · CCD<br/>friction · impulses · sleep"]
    D3["<b>③ Motion / IK / Secondary PBD</b><br/>FK/IK foot grounding · grip closure<br/>cloth · hair · plume"]
    D4["<b>④ Camera & Temporal Presentation</b><br/>spring-arm sweep · toric framing<br/>occlusion anticipation · damped recovery"]
    D1 -->|"intents"| D2 -->|"authoritative poses<br/>& contacts"| D3 -->|"bone poses"| D4
  end
  D4 --> SNAP[("Curr snapshot")]
  SNAP -.->|"α-interpolated, read-only"| PRES["Presentation 60 Hz+"]
  SNAP -.->|"signal trace"| MON["Axis 3 STL monitors"]
```

| Domain | Single-writer state | Responsibilities | Must never |
|---|---|---|---|
| **① Discrete Control & Action FSM** | FSM state IDs, timers, cooldowns, mutex locks, **intents** (desired velocity, target heading, grip request, stance request) | Input mapping, AI decisions, hierarchical FSM transitions, action mutual exclusion, interrupt handling | Mutate world coordinates, velocities, bone poses, or the camera |
| **② Physics, Collision & World Laws** | Rigid-body pose & velocity, contact manifolds, joint impulses, sleep flags | Integration, joints, continuous collision detection (CCD), friction, impulse resolution, sleep convergence | Change FSM state, author bone poses, or move the camera |
| **③ Character & Object Motion / IK / Secondary PBD** | Skeletal bone poses, solved IK targets, PBD particle states (cloth, hair, plume, cape) | FK/IK foot grounding, hand-object grip closure, ROM clamping, secondary motion — all **obeying ②'s authoritative poses and contacts** | Write rigid-body pose/velocity (request through ① intents next tick), change FSM state, move the camera |
| **④ Dynamic Camera & Temporal Presentation** | Camera rig state (arm length, yaw/pitch, framing weights, damper velocities) | Spring-arm sphere sweep wall avoidance, toric multi-target framing, occlusion anticipation, critically damped recovery | Write any simulation state of ①②③ |

**Why ④ runs on the kernel clock**: camera springs carry state (velocities). Running them on the fixed tick makes camera motion replayable bit-exactly and lets STL monitors check camera jerk on a uniform time grid. The presentation layer interpolates the camera like every other pose.

**Mapping to shipped code**: `VehiclePhysics6DOF` = Domain ②. `VehicleTelemetry` = ②'s published read model. `ArticulatedRigSolver` and `CharacterRigSolver` = Domain ③. Orbit/showcase cameras in scenes `004`–`017` stay presentation-only. `SimulationKernel` (shipped) runs all four domains, including the Domain ④ combat camera, in `018-wukong-combat-arena`. The full ownership contract, including read sets, is in [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md) Part B.

---

## 4. Axis 3 — Isolated Evaluation & Formal Verification (`eval/`, read-only to builders)

Axis 3 decides whether work is good (static eval) and whether it is correct over time (formal verification). It is physically separated from the builders it judges. Full schemas, formulas, and the STL catalog: [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md).

### 4.1 Static eval layers (`E0`–`E3`)

| Layer | Name | Scope | Example checks |
|---|---|---|---|
| **E0** | Universal binary hard gates | Every deliverable | 0 net requests / errors / shader warnings; `ꟻLIP` mean `<= 0.05` and 64×64 tile p99 `<= 0.20`; penetration `<= 2 mm` (`three-mesh-bvh`); 0 floating parts in the support graph; UV stretch p95 `<= 2.0`; `normalWrites === 1` |
| **E1** | Category templates | Environment · Hero Prop · Articulated Vehicle · Character | Void rays, focal coverage, silhouette IoU, joint ROM, eye/face landmarks |
| **E2** | Style-modulated bilateral profiles | Per `StyleProfile` | Each metric has a `[lo, hi]` band; some metrics flip direction between photoreal and `anime-painterly` |
| **E3** | Gate 0 frozen spec | Per scene/prop | Signed `eval/specs/<id>.json`, frozen before R1, with encrypted holdout views the builder never sees |

### 4.2 Execution tiers (`T1`–`T3`)

| Tier | Latency | Runs | Tools |
|---|---|---|---|
| **T1** | milliseconds | Every save / every tick trace | Node + `three-mesh-bvh` geometry checks, manifest/contract validation, STL monitors on recorded traces |
| **T2** | seconds | Every round render | Playwright MRT AOV capture, `ꟻLIP`, bevel/edge metrics, `flatBlock v2`, luma/chroma bands |
| **T3** | minutes | Step 06 and round exit | DINOv2 / DreamSim reference similarity, DSINE normal estimation, de-biased blind VLM judge |

### 4.3 Calibration, activation, and ratchet

- **Mutation-test calibration (Gate 0)**: each metric must catch a positive anchor plus 5 synthetic degradations with `>= 95%` recall and `<= 5%` false positives before it may gate.
- **Progressive activation**: each check is `off`, `advisory`, or `gate` per round (`R1`–`R7`). Geometry checks gate early; reference-similarity checks gate late.
- **Numerical ratchet**: per-scene `baseline.json` records the best accepted score per metric. A round may not regress any gated metric by more than `epsilon = 0.02`.

### 4.4 Composite score

Each dimension score $D_k \in [0, 1]$. The composite punishes the weakest dimension:

$$
S = \min\!\Big(M_{-2}(D),\ \min_k D_k + 0.15\Big),\qquad
M_{-2}(D) = \Big(\tfrac{\sum_k w_k D_k^{-2}}{\sum_k w_k}\Big)^{-1/2}
$$

| Band | Condition |
|---|---|
| **Blocked** | Any `E0` gate fails (score not computed) |
| **Toy** | $S < 0.40$ |
| **Prototype** | $0.40 \le S < 0.65$ |
| **Portfolio** | $0.65 \le S < 0.85$ |
| **AAA-Ready** | $S \ge 0.85$ |

### 4.5 Three-layer dynamic formal verification

| Layer | What it proves | When it runs | Output |
|---|---|---|---|
| **1 · Offline discrete FSM model checking** | Over every `DynamicContract.fsm`: deadlock-freedom, every state reachable, mutex invariants hold, every interrupt releases its locks | T1, on every contract change | Pass, or a shortest counterexample event trace |
| **2 · Continuous STL runtime monitors** | Signal Temporal Logic formulas over per-tick traces of Domains ②③④, each returning quantitative robustness $\rho(\varphi, x) \in \mathbb{R}$ ($\rho > 0$ satisfied with margin $\rho$; $\rho < 0$ violated by $\lvert\rho\rvert$) | T1 on recorded traces; T2 on scripted scenario runs | Per-rule $\rho$, worst tick, owning domain |
| **3 · Bit-exact deterministic replay + temporal rendering regression** | Same seed + same `inputQueue` → identical per-tick state hash; moving-camera renders show no temporal `ꟻLIP` / flicker regression | T2 | Hash divergence tick, temporal `ꟻLIP` per frame pair |

### 4.6 Physical isolation

- `eval/` is read-only to builder agents. Builders receive coarse feedback (band + failing dimension + owning layer), never exact threshold edges.
- Specs in `eval/specs/` are HMAC-signed at Gate 0. A spec whose signature fails is treated as tampered and blocks the round.
- Eval re-renders from the commit under test. It never trusts builder-supplied PNGs.
- Metrics come in adversarial pairs (for example sharpness vs aliasing, detail density vs noise) so one cannot be gamed without failing the other.

---

## 5. Execution Layers (`L0`–`L4`) and Skills

| Execution Layer | Owner Skill | Ownership | Key Boundary |
|---|---|---|---|
| **L0 · Content Acquisition** | [`moyu-library-curator`](.agents/skills/moyu-library-curator/SKILL.md) (asset intake) + [`moyu-scene-director`](.agents/skills/moyu-scene-director/SKILL.md) (Gate 0 refs) | `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts` | Owns silhouette, anatomy, sculpt, topology, and baked maps. Downstream layers never compensate for L0 defects. |
| **L1 · Runtime Core** | [`moyu-runtime-perf`](.agents/skills/moyu-runtime-perf/SKILL.md) | **Q1** (`src/runtime/`) + **Axis 2** kernel & domain solvers | Pure universal performance, math, and simulation primitives; Zero-Detail-Loss Law; Tick DAG single-writer rule. |
| **L2 · Library & Tokens** | [`moyu-library-curator`](.agents/skills/moyu-library-curator/SKILL.md) | **Q2** (manifests, Surface Stack, contracts) + **Q3** (`src/styles/<style>/ops/`) + **Q4** (style profiles, packs) | Lookup-Before-Create; Lift-to-Function for surface craft only; R4 LookDev & R7 promotion. |
| **L3 · Scene Assembly** | [`moyu-scene-director`](.agents/skills/moyu-scene-director/SKILL.md) | **Q2** (Scene Stage Stack, `brief.json`) + **Q4** (`src/scenes/<id>/`) | R1–R6 assembly, AAA anti-clay bar, honest Step 06 critique, deterministic routing. |
| **L4 · Deliverables** | [`moyu-showcase-ship`](.agents/skills/moyu-showcase-ship/SKILL.md) | `dist-showcase/`, `dist-site/horizon-fleet/`, `vite.*.config.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts` | Single-file offline `file://` HTML + lazy multi-asset local sites; honest Retina `2.0×` DPR; WebGPU + WebGL2 gates. |
| **Eval (Axis 3)** | No builder skill. Read-only to every builder. | `eval/` | Specs, profiles, calibration, router. Changed only by an eval maintainer, never in the same task as the build it judges. |
| **Master Playbook** | [`scene-evolution-7r`](.agents/skills/scene-evolution-7r/SKILL.md) | Orchestrates L0–L4 across R1–R7 | Round permissions, Step 06 routing, Lift-to-Function, Lift-to-Metric, R7 reverse promotion. |

---

## 6. End-to-End Pipeline (Gate 0 → R7)

Every scene advances monotonically through 7 gated rounds. No round advances until its active `E0`–`E3` gates pass **and** the Step 06 router finds no blocking fault.

```mermaid
flowchart TD
  G0(["<b>Gate 0 · References, Spec Freeze & Lookup</b><br/>fetch-refs.ts · read_file screening · brief.json references[]<br/>freeze & sign eval/specs/&lt;id&gt;.json · mutation-calibrate metrics<br/>Lookup Q1 · Q2 · Q3 · L0 assets"])
  L0B["<b>L0 · Content Compile</b> (hero / dynamic assets)<br/>Blender generate · sculpt · bake · ingest<br/><i>Exit:</i> contract valid · E0 geometry gates"]
  R1["<b>R1 · Whitebox & Scale</b><br/><i>Exit:</i> inventory · contact · 0 clipping · 0 voidRays"]
  R2["<b>R2 · Silhouette Blockout</b><br/><i>Exit:</i> silhouette IoU vs refs · focal coverage"]
  R3["<b>R3 · Neutral Clay Lighting</b><br/><i>Exit:</i> E2 luma band · warm/cool separation"]
  R4["<b>R4 · Material LookDev</b><br/><i>Exit:</i> AOV lint · normalWrites=1 · 0 shader warnings"]
  R5["<b>R5 · Integration & Dynamics</b><br/><i>Exit:</i> flatBlock v2 · FSM model check · STL ρ ≥ 0"]
  R6["<b>R6 · Dressing, Atmosphere & Post</b><br/><i>Exit:</i> FG &gt; MG &gt; BG · selective bloom"]
  S06{"<b>Step 06 · Router</b><br/>E0–E3 results + STL ρ + T3 judge<br/>eval/router.json"}
  R7["<b>R7 · Optimize & Ship</b><br/><i>Exit:</i> E0 ꟻLIP · replay hash · temporal ꟻLIP<br/>WebGPU + WebGL2 · 720p & Retina 2×"]
  PROMOTE(["<b>Promote · Lift-to-Function · Lift-to-Metric</b>"])

  G0 --> L0B --> R1 --> R2 --> R3 --> R4 --> R5 --> R6 --> S06
  S06 -->|"pass"| R7 --> PROMOTE
  S06 -.->|"silhouette · anatomy · clipping"| L0B
  S06 -.->|"tokens · framing · grounding"| R1
  S06 -.->|"surface craft gap"| R4
  S06 -.->|"dynamic rule ρ &lt; 0"| R5
  S06 -.->|"FPS · stutter · warnings"| R7
  PROMOTE -.->|"next scene starts stronger"| G0
```

**Parity gate transition**: the v1 R7 exit `pixel diff <= 0.025` (`mean |ΔRGB|`, still enforced by `scripts/verify-showcase.ts`) stays in force for committed showcases until the `ꟻLIP` E0 gate lands in `eval/`. New work targets the `ꟻLIP` gate.

---

## 7. Step 06 Deterministic Routing Table (v2)

v1 had a structural bug: it routed "toy-like silhouette" defects to Q3 style shaders. Shaders then darkened, fogged, or rim-lit broken geometry until it passed a visual glance. v2 routes by **which layer owns the defective data**, not by which layer can hide it.

| Defect class (evidence) | Owner | Action | Hard prohibition |
|---|---|---|---|
| **Silhouette, proportion, anatomy, sculpt volume** (silhouette IoU vs refs, landmark error, T3 judge flags shape) | **L0 Geometry** | Regenerate or re-sculpt in Blender, re-bake maps, re-ingest. Loop back to L0 → R2. | Never mask with Q3 shading, fog, rim light, or camera angle. |
| **Interpenetration, clipping, floating parts, broken joints** (`three-mesh-bvh` penetration, support graph) | **L0 Geometry** or **Q2 Contracts** (colliders, joints, anchors) | Fix mesh, rigid-cluster split, or contract limits. Loop back to L0 or R1. | Never hide with AO darkening or thicker foliage. |
| **Palette drift, exposure, haze balance, placement, scale** | **Q4** (`design-system`, `scenes`) | Tune creative tokens, anchors, lighting presets. Loop to R1–R3 or R6. | Never edit `eval/` thresholds; never mutate prior-round slots. |
| **Surface craft gap** with correct geometry (flat plastic shading, generic stone, missing style signature) | **Q3 · Lift-to-Function** | Focused craft pass builds a reusable operator under `src/styles/<style>/ops/`; rewire the Q4 recipe; re-verify R4/R5. | Never bury inline shader hacks in `src/scenes/`. |
| **FSM deadlock, unreachable state, mutex breach, stuck lock** (model checker counterexample) | **Domain ①** | Fix the `DynamicContract.fsm` transition table or interrupt policy. | Never patch by teleporting entities or forcing state from Domain ②③④. |
| **Penetration, tunneling, joint dislocation, energy blow-up, non-sleeping stacks, replay divergence** (STL ②) | **Domain ②** | Fix integrator, CCD, solver iterations, colliders, or mass properties. | Never clamp positions from Domain ③ or the presentation layer. |
| **Foot-skate, ground/self penetration of limbs, balance loss, ROM breach, grip gap, motion jerk** (STL ③) | **Domain ③** | Fix IK/FK, ROM clamps, contact phase detection, PBD constraints. | Never move rigid bodies from Domain ③. |
| **Wall clip, lost line of sight, slow occlusion recovery, camera jerk, temporal flicker** (STL ④, temporal `ꟻLIP`) | **Domain ④** (+ `SpecularAA` for shading flicker) | Fix spring-arm sweep, framing weights, damping, or specular AA. | Never write simulation state from the camera. |
| **FPS drop, Retina `2.0×` stutter, draw spike, WebGL2 warning** | **Q1** (`src/runtime/`) + **L4** | Mandatory ablation (`noshadow`, `freeze`, `noreflect`, `nopost`, `flat`); fix in `src/runtime/`. | **Zero-Detail-Loss Law**: never delete foliage, props, bevels, shadows, reflections, or post. |

**Two-strike escalation**: if the same defect fails the same gate after two fixes in the routed owner, stop fixing. Re-classify the owner one level upstream (Q3 → L0, Domain ③ → Domain ②, Q4 → Q2) and test that premise directly before a third fix.

**Lift-to-Metric flywheel**: if every objective check passes but the T3 judge score drops, the eval suite has a blind spot. File a new metric in `eval/` (mutation-calibrated before it gates), not a one-off tweak to the scene.

**Lift-to-Function flywheel** (unchanged): reusable universal math moves to Q1; reusable style craft moves to Q3; promoted materials and assets register in Q2 manifests via `npm run promote`.

---

## 8. Migration Status (v1 → v2)

| Item | Status | Notes |
|---|---|---|
| Static 2 × 2 matrix, 13 Q1 modules, Q3 ops, Q4 packs, Scenes `004`–`017` | **Shipped** | Unchanged by v2. |
| Scene `018-wukong-combat-arena` (`npm run build:showcase:wukong-combat`) | **Shipped** | First v2 dynamic scene: 120 Hz kernel, FSM + STL + bit-exact replay gates, dual-backend `file://` showcase. |
| L0 car pipeline (`gen:car:gt01`, `gen:car:ferrari-articulated`, `ingest:car`) | **Shipped** | |
| L0 character generators (`tools/blender-char-gen/`) | **Shipped** | `ingest:character` normalizer is **Planned (v2)**. |
| `DynamicContract`, `SimulationKernel` | **Shipped** | `src/assets/dynamic/dynamicContract.ts`, `src/runtime/SimulationKernel.ts`; proven end-to-end by Scene `018-wukong-combat-arena`. |
| `SpecularAA` | **Planned (v2)** | Spec in §2.2 and the companion doc. |
| `eval/dynamic/` (FSM model checker, STL monitor, trace signal derivation) + `npm run verify:dynamic` | **Shipped** | Layers 1–3 of §4.5 on the 018 contract; report at `src/scenes/018-wukong-combat-arena/r7/stl-verification-report.json`. |
| Rest of `eval/` (specs, profiles, router, calibration, static E0–E3) | **Planned (v2)** | V1 MVP checklist in the companion doc, Part B §B.6. |
| Q4 → `eval/profiles/` threshold migration | **Planned (v2)** | Legacy scenes keep their thresholds until migrated. |
| `ꟻLIP` E0 parity gate replacing `mean \|ΔRGB\|` | **Planned (v2)** | `scripts/verify-showcase.ts` keeps the v1 parity gate meanwhile. |
| v2 docs, archive integrity check, skills alignment | **Shipped** | `npm run verify:skills` checks the v2 doc paths and the v1 archive hashes. |

---

## 9. Legacy Notes

- **v1 MVP code**: `src/core/`, `src/tsl-layers/`, `src/scenes/001-ramen-onsen/`, `src/scenes/002-wukong-blackwind-shrine/`, and `dist-showcase/showcase.html` are preserved intact for regression reference. New work targets the orthogonal architecture only.
- **v1 Static 2 × 2 constitution**: frozen at [`docs/archive/v1-static-2x2/ARCHITECTURE.v1.md`](docs/archive/v1-static-2x2/ARCHITECTURE.v1.md).
