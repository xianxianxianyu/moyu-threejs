# `moyu-threejs` — Core Architecture v4.0 (`Datum · Law · Lens` + `6+2` Asset LookDev)

> **Version**: `4.0` · **Effective**: 2026-12-13
> **Static Verification Reference**: [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md)
> **Historical v1 Archive (read-only, SHA-256 locked)**: [`docs/archive/v1-static-2x2/ARCHITECTURE.v1.md`](docs/archive/v1-static-2x2/ARCHITECTURE.v1.md) ([archive note](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md))

`moyu-threejs` builds and verifies procedural and GLB-backed Three.js (`three/webgpu` + TSL) 3D environments, vehicles, and characters across **WebGPU** and **WebGL2** at 60 FPS+ without detail loss.

---

## 1. Static Environment Architecture — `Datum · Law · Lens`

Static 3D scenes are governed by **three orthogonal physical concepts**, verified in strict lexicographical order (`Datum → Law → Lens`) with zero composite scalar scores (`c = a + b`), zero weights, and 100% per-mesh / per-`ObjectID` root-cause attribution:

| Concept | Physical Question | Artifact / Code | Gate Runner |
|---|---|---|---|
| **`Datum`** | *What are the real-world dimensions, reference frames, sun angle, and cameras?* | `src/scenes/<id>/datum.json` + `src/scenes/<id>/refs/*.png` | Parsed by `eval/static/types.ts` (`parseDatumSpec`) |
| **`Law`** | *Is the 3D geometry watertight, `>= 8 mm` thick, beveled, grounded/anchored without deep collision, true to metric gauges, closed omnidirectionally (`hero`, `oblique_45`, and 360° roam) to the horizon, free of hardcoded world coordinates in `src/styles/`, and 100% world-space camera-invariant in scene seam subdivision and vertex AO (`aAutoOcc`)?* | `eval/static/geometryMath.ts`, `eval/static/styleSourceAudit.ts`, `eval/static/lawChecks.ts`, `eval/static/sceneLoader.ts` | `scripts/verify-law.ts` (`npm run verify:law`, `< 1s` pure Node) |
| **`Lens`** | *Does every visible mesh (`>= 0.5%` screen share), modular instance family (`>= 3` instances at `>= 0.25%`), and 2-body OKLab boundary contour (`contactMode`) obey PBR or `背景美術` painterly optical coupling & color continuity bounds, survive `+90°` sun azimuth relight, and read cleanly in full-res comparison strips?* | `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `eval/static/lensMetrics.ts`, `eval/static/lensChecks.ts` | `scripts/verify-lens.ts` (`npm run verify:lens`, Headless GPU) |
| **`6+2` Asset LookDev** | *Does every standalone or modular asset hold silhouette/detail parity from back and top (`6+2`), calibrated neutral D65 albedo, and `<= 2 mm` 3-bay tiling continuity (`-pitch, 0, +pitch`)?* | `eval/static/assetRig.ts`, `eval/static/assetBrowserHarness.ts` | `scripts/verify-asset-views.ts` (`npx tsx scripts/verify-asset-views.ts`, Headless GPU) |

```mermaid
flowchart TB
  subgraph SCENE["Scene Workspace (src/scenes/&lt;id&gt;/)"]
    REFS["refs/*.png<br/>Screened 1080p Keyframes"]
    DATUM["datum.json<br/>Metric Gauges · Sun · Cameras"]
    CONTENT["3D Scene Content<br/>GLB + Modular Assets + TSL Materials"]
  end

  subgraph LIB["Reusable Runtime &amp; Craft Libraries"]
    RT["src/runtime/<br/>60 FPS Universal WebGPU/WebGL2 Core"]
    OPS["src/styles/&lt;style&gt;/ops/<br/>35 Shift-Invariant TSL &amp; Geometry Craft Ops"]
    ASSETS["src/materials/ · src/assets/ · tools/<br/>73 Materials · 53 Assets · 18 Vehicles"]
  end

  subgraph VERIFY["Formal Static Verification v4 (eval/static/ + eval/lenses/)"]
    LAW["scripts/verify-law.ts (&lt;1s Node)<br/>100% Mesh Coverage + 360° Horizon + Camera-Invariant Bake AST"]
    LENS["scripts/verify-lens.ts (Playwright GPU)<br/>Per-ObjectID + OKLab Boundary Continuity + Instance + Relight +90°"]
    ASSETV["scripts/verify-asset-views.ts (Playwright GPU)<br/>Isolated 6+2 &amp; 3-Bay Tiling Neutral D65 LookDev"]
  end

  RT --> CONTENT
  OPS --> CONTENT
  ASSETS --> CONTENT
  REFS --> DATUM
  DATUM --> LAW
  CONTENT --> LAW
  OPS --> LAW
  LAW -->|"PASS (short-circuits on any FAIL)"| LENS
  DATUM --> LENS
  CONTENT --> LENS
  LAW -.->|"Fault owner: GEOMETRY | LAYOUT | MATERIAL"| CONTENT
  LENS -.->|"Fault owner: MATERIAL | LIGHT"| CONTENT
```

### Non-Negotiable Verification Invariants

1. **Zero `c = a + b` Averaging**: Whole-frame averages let a noisy tree hide a dead-flat plastic floor next to it. `Lens` renders an exact un-aliased 24-bit `ObjectID` pass (`samples: 0`, `unknownObjectIdPixels === 0`) and evaluates every visible mesh (`>= 0.5%` of hero pixels) independently against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`.
2. **100% Coverage (`checkedMeshes === totalMeshes`)**: Every visible mesh enters the `Law` attachment/thickness/topology audit and the `Lens` `ObjectID` ledger. No `excluded` or `unsupported` escape hatches exist.
3. **Lexicographical Short-Circuit**: If `Law` emits any `FAIL`, `Lens` is blocked (`status: "BLOCKED_BY_LAW"`). Shading never runs on broken geometry or floating layout.
4. **3 Full-Resolution Comparison Strips**: `verify-lens.ts` outputs 1:1 native-resolution side-by-side PNGs — `strip-clay.png` (`Reference` vs `Hero Clay + Crease Edges`), `strip-beauty.png` (`Reference` vs `Hero Beauty`), and `strip-honesty.png` (`Hero Relight +90°` vs `oblique_45 Overview`).

5. **World-Space Camera-Invariant Baking & Omnidirectional Closure (`Law v4`)**: Seam geometry subdivision and vertex Contact AO (`aAutoOcc`) in `src/scenes/` builders must be 100% world-space camera-invariant (`NO_CAMERA_DEPENDENT_SCENE_BAKING`, zero `cameras.hero` / frustum / camera-distance cutoffs), and sub-horizon closure must hold across `hero`, `oblique_45`, and the 8-azimuth 360° roam envelope (`OMNIDIRECTIONAL_HORIZON_CLOSURE`).

Full rule tables and schemas live in [`docs/STATIC-VERIFICATION.md`](docs/STATIC-VERIFICATION.md).

---

## 2. Reusable Code Architecture

Code outside `eval/` is organized into clean, decoupled directories with strict dependency flow (`tools/` & `src/runtime/` → `src/styles/` & `src/materials/` & `src/assets/` → `src/scenes/` → `dist-showcase/` & `dist-site/`):

### 2.1 Universal 60 FPS Runtime Core (`src/runtime/`)

Style-agnostic rendering, math, and fixed-timestep simulation primitives imported from `@/runtime` (`src/runtime/index.ts`). Never duplicate these inline inside scenes, and never put style palettes or scene coordinates in `src/runtime/`:

| Module | File Path | Role |
|---|---|---|
| **`VolumeNoiseLUT`** | `src/runtime/VolumeNoiseLUT.ts` | Startup-baked seamless `64³` RGBA8 `Data3DTexture` volumes (`lutNoise`, `lutFbm`, `lutWarpVec3`, `lutCellEdge`, `lutCellDist`) replacing heavy 3D noise loops with 1–2 trilinear hardware lookups. |
| **`StaticShadowBaker`** | `src/runtime/StaticShadowBaker.ts` | Freezes static shadow-casting lights (`0` shadow passes/frame steady state) with per-light caster layers and `rebakeKey()` / `rebakeAll()`. |
| **`StaticMergeProxy`** | `src/runtime/StaticMergeProxy.ts` | Non-destructive static mesh batcher preserving source scene graphs, `InstancedMesh`, `Sprite`, spatial culling chunks, and `assetLocal` attributes. |
| **`AdaptivePostStack`** | `src/runtime/AdaptivePostStack.ts` | Single-MRT (`output`, `normalView`, `emissive`) cinematic post stack (`0.5×` GTAO, `0.35×` selective emissive bloom, split-tone grade, AgX, vignette, SMAA) + transparent Quality/DPR helpers (`effectiveDprForQuality`). |
| **`DirtyPlanarReflector`** | `src/runtime/DirtyPlanarReflector.ts` | Camera-dirty planar reflection cache for single and multi-receiver WebGL2-safe wet mirrors (`receiverDrawsInPass === 0`). |
| **`surfaceNormals`** | `src/runtime/surfaceNormals.ts` | Mikkelsen surface-gradient bump (`bumpNormal`), screen-space LOD/AA fades (`pixelSize`, `lod`, `aaFactor`), and differential curvature (`surfaceCurvature`, `unsignedCurvature`). |
| **`contactOcclusion`** | `src/runtime/contactOcclusion.ts` | CPU vertex contact-occlusion baker (`bakeOcc`, `ensureContactOcclusion`, `contactOccNode`) grounding walls, columns, plinths, curbs, and trunks. |
| **`AutomotiveStudioIBL`** | `src/runtime/AutomotiveStudioIBL.ts` | Offline-safe (`file://`, 0 network requests) CC0 `.hdr` RGBE → `PMREMGenerator` environment & sky loader. |
| **`BakedContactShadow`** | `src/runtime/BakedContactShadow.ts` | Physical vehicle ground contact AO plane + steering-aware 4-tire contact pockets. |
| **`VehiclePhysics6DOF`** | `src/runtime/VehiclePhysics6DOF.ts` | Clean-room MIT 480 Hz (`240 Hz × 2`) zero-GC 6-DOF vehicle rigid body, 4-wheel ARB suspension, and Pacejka combined-slip tyres. |
| **`VehicleTelemetry`** | `src/runtime/VehicleTelemetry.ts` | Zero-GC telemetry bus connecting vehicle physics to rig kinematics and HUDs. |
| **`ArticulatedRigSolver`** | `src/runtime/ArticulatedRigSolver.ts` | Level 1 & Level 2 vehicle kinematics (wheel travel, Ackermann steering, damped opening doors/frunk/deck, exploded view, active airbrake). |
| **`CharacterRigSolver`** | `src/runtime/CharacterRigSolver.ts` | Humanoid eye/head Look-At (`±24°` yaw / `±16°` pitch clamps, blink, breathing) and spring-damper secondary wind chains. |
| **`SimulationKernel`** | `src/runtime/SimulationKernel.ts` + `src/runtime/detMath.ts` | Three-free deterministic 120 Hz 4-Domain Tick DAG with α-interpolated snapshots and FNV-1a state hashes. |

### 2.2 Style Operator Library (`src/styles/<style>/ops/`)

35 reusable TSL shading and procedural-geometry operators across 4 art directions, re-exported via `src/styles/index.ts`:

| Style | Directory | Operators |
|---|---|---|
| **`photoreal-ornate`** *(16)* | `src/styles/photoreal-ornate/ops/` | `microMineralGrit`, `crevicePatinaPolish`, `worldMossAccumulation`, `organicGrainStretch`, `reliefCavityGoldPolish`, `filigreeOpenworkRelief`, `iridescentMembrane`, `porcelainGlazeGilt`, `snowAccumulation`, `windErodedSandstone`, `autumnSubsurfaceFoliage`, `carvedScriptRelief`, `humanSkinSSS`, `eyeCorneaOptics`, `hairFurAnisotropic`, `clothSilkSheen` |
| **`photoreal-cinematic`** *(10)* | `src/styles/photoreal-cinematic/ops/` | `stuccoWaterStreak`, `bentTubeNeonGlow`, `metallicClearcoatPaint`, `wetAsphaltReflect`, `automotiveMetallicFlake`, `automotiveGlassOptics`, `headlightOptics`, `carbonFiberWeave`, `anisotropicBrakeRotor`, `rubberTreadWear` |
| **`anime-painterly`** *(5)* | `src/styles/anime-painterly/ops/` | `PainterlyCloudSky`, `animeCelGradient`, `sunHalationRim`, `transferDomeNormals`, `diagonalWindowGlint` |
| **`photoreal-gritty`** *(4)* | `src/styles/photoreal-gritty/ops/` | `grittyMicroTextures`, `spalledConcreteRebar`, `rubbleDustAccumulation`, `battlefieldSmokeFireSky` |

**Surface Normal Composition Law**: Accumulate procedural heights into a single scalar height field (composing any baked tangent-space normal map via Mikkelsen surface gradients) and write `normalNode` **at most once** (`bumpNormal`). Never blend perturbed normals or use shaders to mask broken geometry.

### 2.3 Content Compilation, Asset Catalogs & Design Tokens

- **Blender Asset Generators & Normalizers (`tools/` & `scripts/`)**:
  - `tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`, `tools/blender-char-gen/prep_optics_bust.py`
  - `scripts/ingest-car-glb.mjs` (`npm run ingest:car`), `scripts/fetch-refs.ts` (`npm run fetch:refs`), `scripts/promote.ts` (`npm run promote`)
- **Verified Manifests & Contracts**:
  - `src/materials/manifest.json` — 73 procedural materials (69 LookDev-verified)
  - `src/assets/manifest.json` — 53 promoted modular 3D assets
  - `src/assets/vehicles/manifest.json` — 6 families × 18 MIT normalized `StandardCarRig` vehicles (`src/assets/vehicles/contract/vehicleSchema.ts`, `src/assets/vehicles/contract/industrialAssembly.ts`)
  - `src/assets/characters/contract/characterRig.ts` + `src/assets/characters/reference-head/optics-bust.glb`
  - `src/design-system/styles/` — Declarative creative tokens (`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly`, `photoreal-gritty`, `cross-style-transforms.json`)

### 2.4 Scenes & Standalone Deliverables (`src/scenes/`, `dist-showcase/`, `dist-site/`)

- **Committed Scenes (`001`, `005`, `006`, `011`–`016`)**:
  - `src/scenes/001-ramen-onsen/` (legacy baseline)
  - `src/scenes/005-vice-ocean-drive-7r/` → `dist-showcase/vice-ocean-drive-7r.html`
  - `src/scenes/006-shinkai-coastal-anime/` → `dist-showcase/shinkai-coastal-anime-7r.html`
  - `src/scenes/011-battlefield-urban-ruins/` → `dist-showcase/battlefield-urban-ruins-7r.html`
  - `src/scenes/012-hypercar-track-lookdev/` → `dist-showcase/hypercar-track-lookdev-7r.html` & `dist-showcase/moyu-gt01-blender-car-7r.html`
  - `src/scenes/013-horizon-fleet-showroom/` → `dist-site/horizon-fleet/` (18-car lazy-loaded site)
  - `src/scenes/014-automotive-photoreal-benchmark/` → `dist-showcase/automotive-photoreal-benchmark-7r.html`
  - `src/scenes/015-ferrari-industrial-assembly/` → `dist-showcase/ferrari-industrial-assembly-7r.html`
  - `src/scenes/016-character-optics-lab/` → `dist-showcase/character-optics-lab-7r.html`
- **Koenji Station `Datum` Blueprints (`017`, `018`)**:
  - `src/scenes/017-koenji-ruins-anime/` (`datum.json` + 4 screened 1080p keyframes in `refs/`)
  - `src/scenes/018-koenji-golden-photoreal/` (`datum.json` + 4 screened 1080p keyframes in `refs/`)

---

## 3. Deterministic Fault Routing (`Fault.owner`)

Every `Fault` produced by `verify-law.ts` or `verify-lens.ts` names one physical `owner`. Route fixes to the owner of the defective data — never to a downstream layer that could hide it:

| `Fault.owner` | Typical Rules / Symptoms | Owning Code | Hard Prohibition |
|---|---|---|---|
| **`GEOMETRY`** | `TOPOLOGY_INTEGRITY`, `SOLID_MIN_THICKNESS` (`< 8 mm` or single-sided paper wall), `VISIBLE_BACKFACE`, `PER_OBJECT_ORTHO_BOX_BAN`, `GEOMETRIC_DENSITY_3SCALE` (hollow macro whitebox), `NO_CAMERA_DEPENDENT_SCENE_BAKING`, `BACK_AND_TOP_DETAIL_PARITY`, `MODULAR_3BAY_SEAM_CONTINUITY`, wrong silhouette/proportions | Blender generators (`tools/`), asset geometry (`src/assets/`), or scene solid builders | Never mask paper walls, missing bevels, blank backplates, or bad silhouettes with bump maps, fog, rim light, or camera angle; never gate seam subdivision or `aAutoOcc` on hero camera distance or frustum projection. |
| **`LAYOUT`** | `ATTACHMENT_REST_EMBED`, `ATTACHMENT_ANCHOR_EMBED`, `ATTACHMENT_DEEP_COLLISION` (`> 100 mm`), `ATTACHMENT_UNGROUNDED_ISLAND`, `DATUM_SCALE_GAUGE`, `FRUSTUM_HORIZON_CLOSURE`, `OMNIDIRECTIONAL_HORIZON_CLOSURE` | Scene placement & assembly (`src/scenes/<id>/`), `datum.json` gauge targets | Never hide floating props, floating rectangular ground islands exposed under `oblique_45` / 360° roam, or deep interpenetration with grass, AO darkening, or camera crops. |
| **`MATERIAL`** | `NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `BOUNDARY_COLOR_CONTINUITY` (crushed seam albedo or unblended `organic-grow` root jump), `INSTANCE_VARIATION` (cloned modular prefabs), `CROSS_BOUNDARY_COUPLING` (`背景美術` 4px brushstroke coherence vs 1px noise), `ALBEDO_PHYSICAL_BAND`, `METALLIC_POLARIZATION`, `ALBEDO_INTRA_FACE_NOISE`, `SURFACE_ROUGHNESS_VARIANCE`, `MICRO_NORMAL_HF_BOUND`, `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE`, `SHADING_TERMINATOR_PROFILE` | Material recipes (`src/materials/`) & shift-invariant style operators (`src/styles/<style>/ops/`) backed by `WorldCouplingField` / instance attributes | Never hardcode scene world XYZ coordinates in `src/styles/`, crush `colorNode` / `albedoNode` in contact seams, bake sky/sunset bias into intrinsic asset textures, bury ad-hoc shader hacks in `src/scenes/`, or add style logic to `src/runtime/`. |
| **`LIGHT`** | `BOUNDARY_COLOR_CONTINUITY` (achromatic black-moat beauty crush or `seamClear` non-monotonic ground-bounce gap), `CROSS_BOUNDARY_COUPLING` (2-body radiometric bounce / color bleed, optical silhouette halation/micro-DOF, painterly silhouette dissolution & sunlit light-wrap), `CEL_VALUE_CLUSTERS`, `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM`, `RELIGHT_BLACK_CRUSH`, `RELIGHT_WHITE_CLIP`, `RELIGHT_BAKED_SHADOW_FREEZE` | Scene lighting rig, `PMREMGenerator` / IBL (`AutomotiveStudioIBL`), `WorldCouplingField`, `AdaptivePostStack`, `StaticShadowBaker`, contact AO (`contactOcclusion`) | Never paint fake dark shadows or `colorNode` black moats into contact grooves, starve `0–11cm` floor bounce via `seamClear`, or fake grounding that fails `+90°` relight. |

*(Performance drops route exclusively to `src/runtime/` and Vite deliverable configs under the **Zero-Detail-Loss Law**: never delete foliage, props, bevels, shadows, reflections, or post to hit an FPS target.)*

---

## 4. Dynamic Simulation Contract (4-Domain Tick DAG)

For interactive/dynamic scenes (vehicles, articulated assemblies, characters), simulation runs on a fixed timestep (`120–480 Hz`) decoupled from `60 Hz+` presentation:

1. **Single-Writer Tick Order**: ① Control FSM (intents/locks only) → ② Physics (`VehiclePhysics6DOF`, rigid-body poses & contacts) → ③ Motion/IK/PBD (`ArticulatedRigSolver`, `CharacterRigSolver`) → ④ Camera rig. Presentation reads α-interpolated `Prev ↔ Curr` snapshots without writing back.
2. **Formal Dynamic Checks (`eval/dynamic/`)**: `eval/dynamic/fsmModelChecker.ts` (deadlock-freedom, reachability, lock release), `eval/dynamic/stlMonitor.ts` (Signal Temporal Logic robustness `ρ >= 0`), and `eval/dynamic/signals.ts` (independent raw-trace signal derivation) + bit-exact FNV-1a replay hashes (`src/runtime/SimulationKernel.ts`).
