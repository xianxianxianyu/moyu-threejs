# `moyu-threejs` — Core Architecture Constitution (2 × 2 Orthogonal Matrix)

> **Purpose**: This document is the authoritative architectural constitution of `moyu-threejs`. Every coding agent, skill under `.agents/skills/`, material recipe, runtime primitive, and R1–R7 scene pipeline obeys the **2 × 2 Orthogonal Decomposition Matrix** defined here.

---

## 1. Core Thesis — The 2 × 2 Orthogonal Decomposition Matrix

Procedural AAA WebGPU/WebGL2 scene authoring with LLM agents fails in two predictable ways when everything is mixed into ad-hoc scene scripts:
1. **Math & GPU Fragility**: Agents repeatedly break surface-gradient normal math, trigger WebGL2 reflector feedback loops, write 4,000-ALU per-pixel 3D Perlin/Worley loops that tank Retina `2880×1800` FPS, or regress stylized shaders back into generic plastic/clay spheres.
2. **Aesthetic Rigidness**: Locking composition, palette, wear weights, or lighting mood inside opaque monolithic shaders prevents agents from iterating on art direction during R1–R6 visual critique.

`moyu-threejs` resolves both failure modes by decomposing the entire codebase along **two orthogonal axes** — aligned simultaneously with **rendering math** and **LLM agent capability boundaries**:

1. **Axis A — Pure Function (`Fn`) vs Declarative Layer**:
   - **Pure Function (`Fn`)**: Stateless, mathematically sensitive, GPU/fillrate-critical, or visually iconic algorithmic primitives (3D LUT sampling, Mikkelsen bump gradients, single-bake shadows, static batching, cauliflower cumulus fields, dome-normal transfer, metallic flake clearcoat). **Locked as strictly-typed TypeScript/TSL pure functions** so agents call them in one line instead of reinventing error-prone shader math.
   - **Declarative Layer**: Ordered composition stacks, parametric weights, palette/luma contracts, spatial briefs, and manifest registrations. **Open for rapid agent assembly and Step 06 critique iteration.**

2. **Axis B — Universal vs Style-Specific**:
   - **Universal (`Q1` / `Q2`)**: Cross-style invariants that hold equally for dark mythic realism (*Black Myth: Wukong*), blue-hour cinematic neon (*GTA 6*), coastal painterly anime (*Makoto Shinkai / Ghibli*), and tactical grit (*Battlefield*).
   - **Style-Specific (`Q3` / `Q4`)**: The aesthetic soul that gives each art direction its unmistakable visual grammar — without polluting universal runtime code or forcing one style's look onto another.

### The 2 × 2 Matrix & Agent Permission Boundaries

| | **Pure Function (`Fn`)** *(Stateless · Math-Sensitive · Perf/Craft-Locked)* | **Declarative Layer** *(Ordered Composition · Weights · Aesthetic Intent)* |
|---|---|---|
| **Universal** *(Cross-Style Invariants)* | **Q1 · Universal Functions (`src/runtime/`)**<br/>*Agent calls — never rewrites inline*<br/>`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals` (`bumpNormal`, `lod`, `aaFactor`, `surfaceCurvature`, `unsignedCurvature`), `contactOcclusion` (`bakeOcc`, `ensureContactOcclusion`, `contactOccNode`), `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver` | **Q2 · Universal Layers**<br/>*Agent assembles & tunes*<br/>Surface Layer Stack (`Base → Macro → Seam → Weather → Wetness → SingleHeight`), Scene Stage Stack (`Terrain → Arch → Foliage → Props → Light → Atmos → Post`), `brief.json`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json` (`src/assets/vehicles/contract/vehicleSchema.ts`, `src/assets/vehicles/contract/industrialAssembly.ts`), `src/assets/characters/contract/characterRig.ts`, `scripts/promote.ts`, `scripts/ingest-car-glb.mjs` |
| **Style-Specific** *(Aesthetic Soul)* | **Q3 · Style-Specific Functions (`src/styles/<style>/ops/`)**<br/>*Deep-craft once via focused worker, then 1-line reuse*<br/>`photoreal-ornate/ops/`, `photoreal-cinematic/ops/`, `anime-painterly/ops/`, `photoreal-gritty/ops/` | **Q4 · Style-Specific Layers**<br/>*Agent creative & iteration zone*<br/>`src/design-system/styles/` (`photoreal-ornate.json`, `photoreal-cinematic.json`, `anime-painterly.json`, `photoreal-gritty.json`, `cross-style-transforms.json`), `src/materials/<pack>/`, `src/assets/<pack>/`, `src/scenes/<id>/` |

```mermaid
flowchart TB
  subgraph UNI["Universal Axis (Cross-Style Invariants)"]
    Q1["<b>Q1 · Universal Functions</b><br/><code>src/runtime/</code><br/><i>Agent calls, never rewrites</i><br/>VolumeNoiseLUT · StaticShadowBaker<br/>StaticMergeProxy · AdaptivePostStack<br/>DirtyPlanarReflector · bumpNormal · bakeOcc"]
    Q2["<b>Q2 · Universal Layers</b><br/><i>Agent assembles &amp; tunes</i><br/>Surface Stack: Base → Macro → Seam → Weather → Wetness → SingleHeight<br/>Scene Stack: Terrain → Arch → Foliage → Props → Light → Atmos → Post<br/>brief.json · manifests · gates"]
  end

  subgraph STY["Style-Specific Axis (Aesthetic Soul)"]
    Q3["<b>Q3 · Style-Specific Functions</b><br/><code>src/styles/&lt;style&gt;/ops/</code><br/><i>Deep-craft once, 1-line reuse</i><br/>Ornate · Cinematic · Anime · Gritty<br/>Reusable TSL &amp; Geometry Operators"]
    Q4["<b>Q4 · Style-Specific Layers</b><br/><code>src/design-system/styles/</code> + <code>src/materials/&lt;pack&gt;/</code> + <code>src/assets/&lt;pack&gt;/</code><br/><i>Agent creative &amp; iteration zone</i><br/>Style Profiles · Gate Thresholds · Cross-Style Transforms · Scene Packs"]
  end

  Q1 -->|"Powers 60 FPS LUT, bump, AO, post"| Q3
  Q1 -->|"Powers shadows, proxy, reflectors"| Q2
  Q3 -->|"Composed in 1 line by"| Q4
  Q2 -->|"Structures &amp; gates"| Q4
  Q4 -.->|"Step 06 Lift-to-Function Flywheel"| Q3
```

---

## 2. Detailed Quadrant Specifications & Concrete Symbols

### Q1 · Universal Functions (`src/runtime/`)
- **Agent Rule**: **Call via `@/runtime`; NEVER duplicate or rewrite inside scenes or material packs.**
- **Purity Law**: Zero style-specific palettes, zero cel-shading terms, zero scene coordinates. Any style-specific primitive (such as `PainterlyCloudSky`) lives in **Q3**, never Q1.

| Module | File Path | Core Exported Symbols | Role |
|---|---|---|---|
| **VolumeNoiseLUT** | `src/runtime/VolumeNoiseLUT.ts` | `VolumeNoiseLUT`, `getVolumeNoiseLUT`, `lutNoise`, `lutFbm`, `lutWarpVec3`, `lutCellEdge`, `lutCellDist` | Startup-baked seamless `64³` RGBA8 `Data3DTexture` volumes replacing 4,000-ALU 3D noise loops with 1–2 trilinear fetches. |
| **StaticShadowBaker** | `src/runtime/StaticShadowBaker.ts` | `StaticShadowBaker`, `createStaticShadowBaker` | Freezes static shadow-casting lights (`0` shadow passes/frame steady state) with per-light caster layer masks and `rebakeKey()` / `rebakeAll()`. |
| **StaticMergeProxy** | `src/runtime/StaticMergeProxy.ts` | `StaticMergeProxy`, `buildStaticMergeProxy`, `enableCameraLayers` | Lossless non-destructive static mesh batcher preserving `InstancedMesh`, `Sprite`, spatial chunks, and `assetLocal` attributes. |
| **AdaptivePostStack** | `src/runtime/AdaptivePostStack.ts` | `AdaptivePostStack`, `createAdaptivePostStack`, `effectiveDprForQuality`, `nextQualityPreset`, `QUALITY_PRESET_LABELS` | Single-MRT (`output`, `normalView`, `emissive`) post stack: `0.5×` GTAO, `0.35×` selective emissive bloom, split-tone grade, AgX, vignette, SMAA. |
| **DirtyPlanarReflector** | `src/runtime/DirtyPlanarReflector.ts` | `DirtyPlanarReflector`, `attachDirtyPlanarReflector` | Camera-dirty planar reflection cache for single (`ReflectorNode`) and multi-receiver WebGL2-safe wet mirrors (`receiverDrawsInPass === 0`). |
| **Surface Normals** | `src/runtime/surfaceNormals.ts` | `bumpNormal`, `pixelSize`, `lod`, `aaFactor`, `surfaceCurvature`, `unsignedCurvature` | Universal Mikkelsen (2010) single-height surface-gradient bump perturbation, screen-space LOD/AA fades, and differential curvature. |
| **Contact Occlusion** | `src/runtime/contactOcclusion.ts` | `bakeOcc`, `ensureContactOcclusion`, `contactOccNode` | Universal CPU vertex contact-occlusion baking (`aOcc`) for plinth skirts, stair risers, boulders, trunks, and curbs. |
| **VehiclePhysics6DOF** | `src/runtime/VehiclePhysics6DOF.ts` | `VehiclePhysics6DOF`, `VEHICLE_PHYSICS_PRESETS`, `FLAT_GROUND_QUERY` | Clean-room MIT 480 Hz (`240 Hz × 2`) zero-allocation 6-DOF vehicle rigid-body, 4-wheel ARB suspension, Pacejka combined-slip friction ellipse, thermal tyre/brake & 4 handling presets (`gt3Track`, `supercarRoad`, `rallyGritty`, `arcadeAnime`). |
| **VehicleTelemetry** | `src/runtime/VehicleTelemetry.ts` | `createVehicleTelemetry`, `syncVehicleTelemetryFrom6DOF`, `advanceLightsBlinkPhase`, `brakeTempNormToCelsius`, `celsiusToBrakeTempNorm`, `WHEEL_INDEX` | Zero-GC mutable vehicle telemetry bus carrying kinematics, per-wheel `Float32Array(4)` suspension/clearance/spin/slip/brakeTemp/tyreTemp, interactive light console state, active aero & explode factor. |
| **ArticulatedRigSolver** | `src/runtime/ArticulatedRigSolver.ts` | `ArticulatedRigSolver`, `createArticulatedRigSolver` | Zero-GC Level 1 & Level 2 telemetry-driven vehicle rig kinematics solver (chassis spring, 4-wheel suspension/Ackermann/caliper tracking, steering wheel ×3.2 sync, `bindIndustrialAssembly()` critically-damped springs for opening panels, 3D Industrial Exploded View, Drive-Mode auto-close & live `18°`/`42°` Active Aero Airbrake). |
| **AutomotiveStudioIBL** | `src/runtime/AutomotiveStudioIBL.ts` | `AutomotiveStudioIBL`, `createAutomotiveStudioIBL`, `loadOfflineArrayBuffer`, `parseHdrBufferToDataTexture` | Offline-safe (`file://`, 0 network requests) CC0 `.hdr` RGBE (`HalfFloatType`) -> `three/webgpu` `PMREMGenerator` environment & sky-backdrop loader with full WebGPU/WebGL2 parity. |
| **BakedContactShadow** | `src/runtime/BakedContactShadow.ts` | `createBakedContactShadow`, `createProceduralContactShadowTexture` | Physical 1.5-ton vehicle ground contact AO plane (`ferrari_ao.png` or procedural 512² fallback) + steering-aware 4-tire contact pockets with live `updateFromTelemetry()` dynamic clearance/weight-transfer grounding. |
| **CharacterRigSolver** | `src/runtime/CharacterRigSolver.ts` | `CharacterRigSolver`, `createCharacterRigSolver` | Style-agnostic zero-GC humanoid eye/head Look-At (`±24°` yaw / `±16°` pitch biological clamps + vergence + organic blink & micro-breathing), secondary spring-damper wind chains (`cape`, `plume`, `hair`, `sash`), and armor rigid-cluster exploded view. |
| **Barrel** | `src/runtime/index.ts` | Re-exports all 13 Q1 modules | Single canonical import surface (`@/runtime`). |

---

### Q2 · Universal Layers (Cross-Style Composition & Gates)
- **Agent Rule**: **Assemble and parameterize cleanly.** Never skip a required layer or break the single-height bump contract.
- **Universal Surface Layer Stack** (enforced across all R4–R7 recipes):
  1. `Base` — physical or style-bounded linear albedo + base roughness/metalness range
  2. `Macro` — low-frequency world-space tone/hue breakup (`lutFbm`) preventing flat blocks
  3. `Seam` — architectural joints, chisel edges, planks, ribs, or fracture boundaries
  4. `Weather` — cavity/crevice darkening (`aOcc`, curvature), moss, rust, dust, or drip streaks
  5. `Wetness` — Lagarde porosity darkening, puddle masks, and planar mirror handover
  6. `SingleHeight` — sum all height deltas into **one** scalar field → **exactly one** `bumpNormal(height)` write (`normalWrites === 1`)
- **Universal Scene Stage Stack** (enforced across `R1`–`R6`):
  `Terrain → Arch → Foliage → Props → Light → Atmos → Post`
- **Universal Declarative Contracts**:
  - Scene spatial contract: `brief.json` (`1 unit = 1 m`, `flush`/`rooted` anchors, vetted Gate 0 `references[]`, canonical `cameras`)
  - Library registries: `src/materials/manifest.json` (193 materials, 178 LookDev-verified), `src/assets/manifest.json` (112 promoted assets), the Character Rig Contract (`src/assets/characters/contract/characterRig.ts`), and the domain-structured Vehicle Fleet Catalog `src/assets/vehicles/manifest.json` (6 families × 18 MIT normalized `StandardCarRig` vehicles, schema in `src/assets/vehicles/contract/vehicleSchema.ts`, Level 2 Industrial Assembly contract in `src/assets/vehicles/contract/industrialAssembly.ts`)
  - Integrity, reference, car-ingest & ship CLIs: `scripts/fetch-refs.ts`, `scripts/ingest-car-glb.mjs`, `scripts/promote.ts`, `scripts/verify-skills.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts`, `scripts/render.ts`

---

### Q3 · Style-Specific Functions (`src/styles/<style>/ops/`)
- **Agent Rule**: **Deep-craft once via a focused worker (when Step 06 reveals a craft gap), then call in 1 line across recipes and future scenes of the same style.**
- Re-exported cleanly from `src/styles/index.ts` and each per-style `src/styles/<style>/ops/index.ts`.

| Style Profile | Directory | Extracted Operators & Symbols | Proven Source Scene |
|---|---|---|---|
| **`photoreal-ornate`** | `src/styles/photoreal-ornate/ops/` | `microMineralGrit.ts` (`microMineralGrit`, `granularSandFuzz`, `weatheringPits`), `crevicePatinaPolish.ts` (`creviceCavityMask`, `antiqueBronzePatina`), `worldMossAccumulation.ts` (`worldMossAccumulation`), `organicGrainStretch.ts` (`stretchAlongGrain`, `organicGrainStretch`, `woodGrowthRings`), `reliefCavityGoldPolish.ts` (`getOrBakeReliefMaps`, `reliefCavityGoldPolish`), `filigreeOpenworkRelief.ts` (`FILIGREE_LAYOUT`, `bakeFiligreeOpenworkMap`, `filigreeOpenworkRelief`, `filigreeRimSparkle`), `iridescentMembrane.ts` (`iridescentMembrane`), `porcelainGlazeGilt.ts` (`getPorcelainGiltAtlas`, `getEbonyCloudInlayAtlas`, `porcelainGlazeGilt`, `ebonyCloudInlay`, `prewarmPorcelainGiltAtlases`), `snowAccumulation.ts` (`snowAccumulation`, `applySnowAccumulation`), `windErodedSandstone.ts` (`windErodedSandstone`), `autumnSubsurfaceFoliage.ts` (`getAutumnSprigAtlas`, `createAutumnLeafClusterGeometry`, `createFallenLeafGeometry`, `autumnSubsurfaceFoliage`), `carvedScriptRelief.ts` (`getOrBakeCarvedScriptMaps`, `prewarmCarvedScriptMaps`, `carvedScriptRelief`), `humanSkinSSS.ts` (`getSkinMicroPoreTexture`, `createHumanSkinSSSMaterial`), `eyeCorneaOptics.ts` (`IRIS_PRESETS`, `getIrisAtlasTextures`, `createThreeLayerEye`), `hairFurAnisotropic.ts` (`HAIR_FUR_PRESETS`, `getHairStrandAtlas`, `createHairFurAnisotropicMaterial`), `clothSilkSheen.ts` (`CLOTH_PRESETS`, `getClothWeaveTextures`, `createClothSilkSheenMaterial`) | `004-wukong-shrine-7r` + Wave 1 Hero Props + Wave 2 Wukong Biomes (`007`–`010`) + `016-character-optics-lab` + `017-wukong-great-sage-hero` |
| **`photoreal-cinematic`** | `src/styles/photoreal-cinematic/ops/` | `stuccoWaterStreak.ts` (`stuccoWaterStreak`), `bentTubeNeonGlow.ts` (`bentTubeNeonGlow`), `metallicClearcoatPaint.ts` (`metallicClearcoatPaint`), `wetAsphaltReflect.ts` (`porosityWetten`, `streakedPlanarReflection`, `wetAsphaltReflect`), `automotiveMetallicFlake.ts` (`AUTOMOTIVE_PAINT_SWATCHES`, `FERRARI_OEM_SWATCH_ORDER`, `getAutomotiveFlakeTextures`, `automotiveMetallicFlake`), `automotiveGlassOptics.ts` (`automotiveGlassOptics`, `createAutomotiveGlassMaterial`), `headlightOptics.ts` (`createHeadlightOpticsPack`, `applyHeadlightOpticsToCar`), `carbonFiberWeave.ts` (`getCarbonFiberWeaveTextures`, `carbonFiberWeave`), `anisotropicBrakeRotor.ts` (`getBrakeRotorTextures`, `anisotropicBrakeRotor`), `rubberTreadWear.ts` (`getRubberTreadTextures`, `rubberTreadWear`) | `005-vice-ocean-drive-7r` + `012-hypercar-track-lookdev` + `014-automotive-photoreal-benchmark` |
| **`anime-painterly`** | `src/styles/anime-painterly/ops/` | `PainterlyCloudSky.ts` (`PainterlyCloudSky`, `createPainterlyCloudSky`, `skyDirFromAzEl`, `SHINKAI_DAY_PALETTE`, `SHINKAI_SUNSET_PALETTE`, `DEFAULT_SHINKAI_TOWERS`), `animeCelGradient.ts` (`animeCelTerms`, `animeCelMix`), `sunHalationRim.ts` (`sunHalationRim`), `transferDomeNormals.ts` (`createCuppedLeafCard`, `createLeafClusterRosetteGeometry`, `getLeafClusterRosetteGeometry`, `computeCanopyDomeNormal`, `scallopedLeafClusterAlpha`), `diagonalWindowGlint.ts` (`diagonalWindowGlint`) | `006-shinkai-coastal-anime` |
| **`photoreal-gritty`** | `src/styles/photoreal-gritty/ops/` | `grittyMicroTextures.ts` (`getGrittyMicroTextures`), `spalledConcreteRebar.ts` (`spalledConcreteRebar`, `concreteSpallFracture`, `blastFalloff`), `rubbleDustAccumulation.ts` (`rubbleDustAccumulation`, `rubbleScatter`), `battlefieldSmokeFireSky.ts` (`battleSkyDir`, `smokeMieScatter`, `createBattlefieldSkyDome`, `createSmokePlumeCurtainMaterial`, `createCombatFireCurtainMaterial`, `createDustHazeShaftMaterial`, `BATTLEFIELD_DAY_PALETTE`, `BATTLEFIELD_DUSK_PALETTE`, `DEFAULT_BATTLEFIELD_PLUMES`) | `011-battlefield-urban-ruins` |

---

### Q4 · Style-Specific Layers (Creative & Iteration Zone)
- **Agent Rule**: **Primary iteration zone for art direction, material slots, asset packs, and scene dressing.**
- **Style Profiles & Cross-Style Matrix** (`src/design-system/styles/`):
  - `src/design-system/styles/index.ts` (`getStyleProfile`, `evaluateLumaContract`, `CROSS_STYLE_TRANSFORMS`)
  - `src/design-system/styles/photoreal-ornate.json`
  - `src/design-system/styles/photoreal-cinematic.json`
  - `src/design-system/styles/anime-painterly.json`
  - `src/design-system/styles/photoreal-gritty.json`
  - `src/design-system/styles/cross-style-transforms.json`
- **Scene Design Systems**: `src/design-system/wukong-7r.json`, `src/design-system/vice-7r.json`, `src/design-system/anime-6r.json`, `src/design-system/wukong-thunderclap.json`, `src/design-system/wukong-tiger.json`, `src/design-system/wukong-purple-cloud.json`, `src/design-system/wukong-pagoda.json`, `src/design-system/battlefield-urban-ruins.json`, `src/design-system/hypercar-track-lookdev.json`, plus automated linters (`src/design-system/lint-vice7r.ts`, `src/design-system/lint-anime6r.ts`).
- **Material & Asset Packs**: `src/materials/wukong7r/`, `src/materials/vice7r/`, `src/materials/anime6r/`, `src/materials/wukongThunderclap/`, `src/materials/wukongTiger/`, `src/materials/wukongPurpleCloud/`, `src/materials/wukongPagoda/`, `src/materials/battlefield11r/`, `src/materials/hypercar12r/`, `src/assets/wukong7r/`, `src/assets/vice7r/`, `src/assets/anime6r/`, `src/assets/wukongThunderclap/`, `src/assets/wukongTiger/`, `src/assets/wukongPurpleCloud/`, `src/assets/wukongPagoda/`, `src/assets/battlefield11r/`, `src/assets/hypercar12r/`, `src/assets/vehicles/`.
- **Scenes & Hero Props (`004`–`017` + Wave 1 Props)**: `src/scenes/004-wukong-shrine-7r/`, `src/scenes/005-vice-ocean-drive-7r/`, `src/scenes/006-shinkai-coastal-anime/`, `src/scenes/007-wukong-thunderclap-snow/`, `src/scenes/008-wukong-tiger-blood-pool/`, `src/scenes/009-wukong-purple-cloud-autumn/`, `src/scenes/010-wukong-pagoda-realm/`, `src/scenes/011-battlefield-urban-ruins/`, `src/scenes/012-hypercar-track-lookdev/`, `src/scenes/013-horizon-fleet-showroom/`, `src/scenes/014-automotive-photoreal-benchmark/`, `src/scenes/015-ferrari-industrial-assembly/`, `src/scenes/016-character-optics-lab/`, `src/scenes/017-wukong-great-sage-hero/`, `src/scenes/props/wukong-jingubang/`, `src/scenes/props/wukong-wind-tamer/`, `src/scenes/props/wukong-plantain-fan/`, `src/scenes/props/wukong-medicine-gourd/`.

---

## 3. Mapping the 4-Layer Skills (`L1`–`L4`) to the 2 × 2 Matrix (`Q1`–`Q4`)

The project's 4 execution layers (`L1`–`L4`) and 5 skills (`.agents/skills/`) operate cleanly over the 2 × 2 quadrants:

| Execution Layer | Owner Skill | Primary Quadrant Ownership | Key Boundary |
|---|---|---|---|
| **L1 · Runtime Core** | [`moyu-runtime-perf`](.agents/skills/moyu-runtime-perf/SKILL.md) | **Q1** (`src/runtime/`) | Pure universal performance & math primitives; Zero-Detail-Loss Law. |
| **L2 · Library & Tokens** | [`moyu-library-curator`](.agents/skills/moyu-library-curator/SKILL.md) | **Q2** (manifests & Surface Stack) + **Q3** (`src/styles/<style>/ops/`) + **Q4** (style profiles, material/asset packs) | Lookup-Before-Create; Lift-to-Function promotion of style craft ops; R4 LookDev & R7 promotion. |
| **L3 · Scene Assembly** | [`moyu-scene-director`](.agents/skills/moyu-scene-director/SKILL.md) | **Q2** (Scene Stage Stack, `brief.json`, gates) + **Q4** (`src/scenes/<id>/`) | R1–R6 assembly, AAA anti-clay realism bar, honest Step 06 critique & routing. |
| **L4 · Deliverables** | [`moyu-showcase-ship`](.agents/skills/moyu-showcase-ship/SKILL.md) | **L4 Dual-Track Packaging** (`dist-showcase/`, `dist-site/horizon-fleet/`, `vite.*.config.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts`) | Single-file offline `file://` HTML for standalone showcases + lazy on-demand multi-asset local sites (`dist-site/horizon-fleet/`) for large fleets, honest Retina `2.0×` DPR, WebGPU + WebGL2 gates. |
| **Master Playbook** | [`scene-evolution-7r`](.agents/skills/scene-evolution-7r/SKILL.md) | **Orchestrates Q1–Q4 across R1–R7** | Round permissions, Step 06 routing, Lift-to-Function & R7 Reverse Promotion Flywheel. |

---

## 4. End-to-End Agent Execution Pipeline (R1 → R7 + Step 06 + Lift-to-Function)

Every scene progresses monotonically through 7 gated rounds (`R1`–`R7`). No round advances until **both** programmatic machine gates **and** Step 06 visual inspection pass.

```mermaid
flowchart TD
  START(["<b>Gate 0 · Multi-Angle Reference Pack &amp; Lookup</b><br/>scripts/fetch-refs.ts · read_file visual screening · brief.json references[]<br/>Select StyleProfile (Q4) · Query Q1 runtime, Q2 manifests &amp; Q3 ops"])
  R1["<b>R1 · Whitebox &amp; Scale</b><br/>brief.json · flush/rooted anchors · gates.ts<br/><i>Exit:</i> 100% inventory · |dy|&lt;=0.02m · 0 clipping · 0 voidRays"]
  R2["<b>R2 · Silhouette Blockout</b><br/>Modular L2/Q4 assets · skyline &amp; canopy framing<br/><i>Exit:</i> heroOcclusion&lt;=0.10 · focalCoverage 0.35–0.55"]
  R3["<b>R3 · Neutral Clay Lighting</b><br/>#9a9a9a clay · Sky/IBL · Q1 StaticShadowBaker<br/><i>Exit:</i> StyleProfile AgX luma contract · warm/cool contrast"]
  R4["<b>R4 · Material LookDev Lab</b><br/>Compose Q1 LUT/bump + Q3 style ops into Q4 recipes<br/><i>Exit:</i> AOV lint 0 errors · σ(roughness)&gt;0 · 0 shader warnings"]
  R5["<b>R5 · Material Integration</b><br/>Bind slots · Q1 bakeOcc · Q1 DirtyPlanarReflector<br/><i>Exit:</i> 100% PBR · normalWrites=1 · flatBlock&lt;=0.10"]
  R6["<b>R6 · Dressing, Atmosphere &amp; Post</b><br/>Micro-dressing · Q3 sky/VFX · Q1 AdaptivePostStack<br/><i>Exit:</i> FG&gt;MG&gt;BG contrast · selective bloom · postDelta pass"]
  S06{"<b>Step 06 · Honest Visual Critique</b><br/>Inspect hero, closeup, top45, overview &amp; compare-ref-vs-3d.png<br/>Is output AAA / reference-faithful &amp; fast?"}
  R7["<b>R7 · Optimization &amp; Ship</b><br/>Q1 StaticMergeProxy · FPS ablation · L4 Vite single-file<br/><i>Exit:</i> 0 net reqs · 0 errors/warns · pixel diff &lt;= 0.025<br/>WebGPU + WebGL2 720p &amp; Retina 2x pass"]
  PROMOTE(["<b>Promote &amp; Lift-to-Function Flywheel</b><br/>npm run promote (Q2 manifests)<br/>Extract universal math → Q1 · Extract craft ops → Q3"])

  FIX_Q4["<b>Q4 Param / Layout Fix</b><br/>Tune design-system tokens, placement,<br/>or slot weights (loop R1–R6)"]
  CRAFT_Q3["<b>Q3 Craft Worker (Lift-to-Function)</b><br/>Focused worker crafts reusable pure TSL/geo op<br/>under src/styles/&lt;style&gt;/ops/ → rewire Q4 recipe"]
  PERF_Q1["<b>Q1 Perf Ablation (Zero-Detail-Loss)</b><br/>Run noshadow/freeze/noreflect/nopost/flat;<br/>optimize in src/runtime/ only — NEVER cut scene detail"]

  START --> R1 --> R2 --> R3 --> R4 --> R5 --> R6 --> S06
  S06 -->|"Pass all gates &amp; visual bar"| R7 --> PROMOTE
  S06 -.->|"Token, framing, or grounding defect"| FIX_Q4 -.-> R4
  S06 -.->|"Toy-like / flat / generic style defect"| CRAFT_Q3 -.-> R4
  S06 -.->|"FPS drop / Retina stutter / draw spike"| PERF_Q1 -.-> R7
  PROMOTE -.->|"Next scene starts faster &amp; stronger"| START
```

### Step 06 Fault-to-Quadrant Routing Contract

| Defect Observed in Step 06 Renders | Root Quadrant | Action | Hard Prohibition |
|---|---|---|---|
| **Palette drift, exposure/haze balance, placement, or scale error** | **Q4** (`design-system` / `scenes`) | Tune declarative tokens, anchors, or lighting presets (`R1`–`R3` / `R6`). | Never mask floaters with fog or mutate prior-round slots. |
| **Toy-like silhouette, flat plastic shading, or missing signature style craft** *(e.g., sphere clouds, faceted foliage, missing cel halation, generic stone)* | **Q3 · Lift-to-Function** (`src/styles/<style>/ops/`) | Dispatch a focused craft pass to build a reusable, strictly-typed pure operator under `src/styles/<style>/ops/`, wire it into the Q4 recipe/asset, and re-verify in R4/R5. | Never bury one-off 200-line inline shader hacks inside `src/scenes/`. |
| **FPS drop, Retina `2.0×` stutter, draw-call spike, or WebGL2 warning** | **Q1** (`src/runtime/`) + **L4** (DPR toggle) | Run the mandatory FPS ablation (`noshadow`, `freeze`, `noreflect`, `nopost`, `flat`) and fix inside `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`). | **Zero-Detail-Loss Law**: HARD BAN on deleting foliage, props, bevels, shadows, reflections, or cinematic post. |

---

## 5. Legacy v1 MVP Note

The earliest exploratory directories — `src/core/`, `src/tsl-layers/`, `src/scenes/001-ramen-onsen/`, `src/scenes/002-wukong-blackwind-shrine/`, and `dist-showcase/showcase.html` — represent the **v1 MVP architecture** preserved intact for historical comparison and regression reference. All new development, R7 scenes (`004`–`010` and `011+`), and agent workflows exclusively target the **2 × 2 Orthogonal Architecture** (`src/runtime/`, `src/styles/`, `src/design-system/styles/`, `src/materials/<pack>/`, `src/assets/<pack>/`).
