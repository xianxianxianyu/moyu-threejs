# `moyu-threejs` — Procedural 3D Scene Library & 60 FPS WebGPU/WebGL2 Runtime

A procedural Three.js (`three/webgpu` + TSL) library structured on the **2 × 2 Orthogonal Architecture** ([`ARCHITECTURE.md`](ARCHITECTURE.md)): a pure **Q1 60 FPS Universal Runtime Core** (`src/runtime/`, incl. `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver`, `SimulationKernel`), a **Q3 Style-Specific Operator Library** (`src/styles/<style>/ops/`, including 16 `photoreal-ornate`, 10 `photoreal-cinematic`, 5 `anime-painterly`, and 4 `photoreal-gritty` operators), an orthogonal **Q4 Style Profile System** (`photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`), **193 procedural materials** (including **178 LookDev-verified R7 TSL recipes**), **112 promoted modular 3D assets**, a standardized **Q2 Character Rig Contract** (`src/assets/characters/contract/characterRig.ts`), a domain-structured **6-Family × 18-Vehicle MIT Fleet Catalog** (`src/assets/vehicles/manifest.json`) + **Q2 Level 2 Industrial Assembly Contract** (`src/assets/vehicles/contract/industrialAssembly.ts`), fifteen complete **7-Round Gated Pipeline (R7)** environment, lookdev, hero character & dynamic combat showcases (`004`–`012`, `014`–`018` + `Moyu GT-01`), an interactive **18-Car Horizon Festival Playable Showroom** (`dist-site/horizon-fleet/`), and four standalone **360° Museum Hero Prop Showcases** (zero-network offline HTML).

---

## Architecture v2.0 — Three Orthogonal Axes

[`ARCHITECTURE.md`](ARCHITECTURE.md) v2.0 keeps every v1 quadrant, catalog, and npm script, and splits the system into three axes that change independently:

| Axis | Answers | Key additions in v2 |
|---|---|---|
| **1 · Static 2 × 2 Matrix + L0** | What is the thing, and how is it drawn? | **L0 Content Acquisition** (Blender as compiler/assembler/baker in front of `Q1`–`Q4`); Q2 `DynamicContract` (planned); Mikkelsen (2020) surface-gradient composition of baked + procedural normals with `normalWrites === 1`; Q4 holds no eval thresholds |
| **2 · Dynamic 4-Domain Tick DAG** | How does it move, and who writes which state? | Fixed-timestep kernel (`120–480 Hz`) separate from `60 Hz+` presentation; single-writer domains ① Control FSM → ② Physics → ③ Motion/IK/PBD → ④ Camera |
| **3 · Isolated Eval & Formal Verification** (`eval/`, read-only to builders) | Is it good, and is it correct? | `E0`–`E3` eval layers × `T1`–`T3` tiers, `ꟻLIP` parity, mutation-calibrated metrics, ratchet, composite bands (`Blocked / Toy / Prototype / Portfolio / AAA-Ready`); offline FSM model checking, Signal Temporal Logic (STL) robustness monitors, bit-exact replay |

Step 06 routing now sends silhouette, anatomy, sculpt, and clipping defects to **L0 / Q2**, never to Q3 shaders, and sends dynamic violations to the owning Tick DAG domain.

- Full eval schemas, scoring formulas, STL rule catalog, and router design: [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md)
- Frozen v1 Static 2 × 2 docs (Scenes `004`–`017`): [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)

---

## Quick Start

```bash
npm ci
npm run typecheck                  # Strict TypeScript check (0 errors)
npm run verify:skills              # Validate 4-Layer x 7R skills, repo links & L2 manifests
npm run promote -- --check         # Audit L2 manifests (JSON, duplicate keys, files, cross-refs)
npm run build:showcases            # Build all standalone offline R7 environment HTML showcases
npm run build:props                # Build all 4 Wave 1 standalone 360° Hero Prop HTML showcases
npm run build:site:horizon-fleet   # Build L4 dual-track 18-car Horizon Festival Showroom into dist-site/horizon-fleet/
npm run preview:horizon-fleet      # Serve dist-site/horizon-fleet/ locally over HTTP (on-demand lazy GLB loading)
npm run verify:horizon-fleet       # Verify 18-car Horizon Fleet Showroom on WebGPU & WebGL2 (720p + Retina 2x)
npm run verify:showcases           # Verify R7 showcases over file:// on WebGPU & WebGL2 (720p + Retina)
npm run verify:dynamic             # Axis 3 dynamic formal verification (FSM model check + bit-exact replay + 9 STL rules, 018)
npm run fetch:refs -- --help       # Gate 0 multi-angle reference pack fetcher & resolution verifier
npm run gen:car:gt01               # Generate & normalize 100% original Blender 5.3 SubD Moyu GT-01 Apex GLB
npm run gen:car:ferrari-articulated # Generate Level 2 articulated Ferrari 458 Spider GLB + joints.json
npm run ingest:car -- --help       # Generalized clean-room Car GLB normalizer & StandardCarRig validator
npm run build:showcase:wukong-7r           # Build dist-showcase/wukong-shrine-7r-60fps.html
npm run build:showcase:vice-7r             # Build dist-showcase/vice-ocean-drive-7r.html
npm run build:showcase:anime-6r            # Build dist-showcase/shinkai-coastal-anime-7r.html
npm run build:showcase:wukong-thunderclap  # Build dist-showcase/wukong-thunderclap-snow-7r.html
npm run build:showcase:wukong-tiger        # Build dist-showcase/wukong-tiger-blood-pool-7r.html
npm run build:showcase:wukong-purple-cloud # Build dist-showcase/wukong-purple-cloud-autumn-7r.html
npm run build:showcase:wukong-pagoda       # Build dist-showcase/wukong-pagoda-realm-7r.html
npm run build:showcase:battlefield-urban-ruins # Build dist-showcase/battlefield-urban-ruins-7r.html
npm run build:showcase:hypercar-track-lookdev  # Build dist-showcase/hypercar-track-lookdev-7r.html
npm run build:showcase:moyu-gt01               # Build dist-showcase/moyu-gt01-blender-car-7r.html
npm run build:showcase:automotive-photoreal    # Build dist-showcase/automotive-photoreal-benchmark-7r.html
npm run build:showcase:ferrari-industrial      # Build dist-showcase/ferrari-industrial-assembly-7r.html
npm run build:showcase:character-optics-lab    # Build dist-showcase/character-optics-lab-7r.html
npm run build:showcase:wukong-great-sage       # Build dist-showcase/wukong-great-sage-hero-7r.html
npm run build:showcase:wukong-combat           # Build dist-showcase/wukong-combat-arena-7r.html
npm run build:prop:jingubang               # Build dist-showcase/prop-wukong-jingubang.html
npm run build:prop:wind-tamer              # Build dist-showcase/prop-wukong-wind-tamer.html
npm run build:prop:plantain-fan            # Build dist-showcase/prop-wukong-plantain-fan.html
npm run build:prop:medicine-gourd          # Build dist-showcase/prop-wukong-medicine-gourd.html
npm run dev                                # Interactive Vite dev server
```

Open any standalone showcase directly via `file://` (WebGPU by default; append `?backend=webgl` to force WebGL2, `?quality=native|balanced|perf` to select DPR tier):

- **Black Myth: Wukong — Black Wind Mountain Keeper's Shrine (`004-wukong-shrine-7r`)**: `dist-showcase/wukong-shrine-7r-60fps.html`
- **GTA 6 — Vice Ocean Drive Post-Rain Blue Hour (`005-vice-ocean-drive-7r`)**: `dist-showcase/vice-ocean-drive-7r.html`
- **Makoto Shinkai / Ghibli — Coastal Boardwalk & Rainbow Terraces (`006-shinkai-coastal-anime`)**: `dist-showcase/shinkai-coastal-anime-7r.html`
- **Wave 2 *Black Myth: Wukong* Biome Showcases (`007`–`010`, Retina `2×` `>= 60 FPS` on WebGPU + WebGL2)**:
  - **小雷音寺 · 雪境山门与六层佛塔 (`007-wukong-thunderclap-snow`)**: `dist-showcase/wukong-thunderclap-snow-7r.html`
  - **黄风岭 · 卧虎寺巨佛血池 (`008-wukong-tiger-blood-pool`)**: `dist-showcase/wukong-tiger-blood-pool-7r.html`
  - **紫云山 · 金秋古树与古观庭院 (`009-wukong-purple-cloud-autumn`)**: `dist-showcase/wukong-purple-cloud-autumn-7r.html`
  - **浮屠界 · 深渊青铜巨塔 (`010-wukong-pagoda-realm`)**: `dist-showcase/wukong-pagoda-realm-7r.html`
- **Battlefield 6 Photoreal-Gritty — Urban Combat Ruins (`011-battlefield-urban-ruins`, Retina `2×` `>= 60 FPS` on WebGPU + WebGL2)**: `dist-showcase/battlefield-urban-ruins-7r.html`
- **Hypercar Track LookDev — MIT Ferrari 458 + Moyu GT-01 Hot-Swap & Q1 480 Hz 6-DOF Physics (`012-hypercar-track-lookdev`, Retina `2×` `104 / 87 FPS` on WebGPU / WebGL2)**: `dist-showcase/hypercar-track-lookdev-7r.html`
- **Moyu GT-01 Apex — 100% Original MIT Blender 5.3 SubD Hypercar + Q1 6-DOF Physics (`3.08 MB`, Retina `2×` `102 / 94 FPS` on WebGPU / WebGL2)**: `dist-showcase/moyu-gt01-blender-car-7r.html`
- **Horizon Festival 18-Car Playable Showroom — L4 Dual-Track Multi-Asset Site (`013-horizon-fleet-showroom`, 6 Families × 18 MIT Vehicles, Lazy On-Demand GLB Loading, Retina `2×` `99 / 94 FPS` on WebGPU / WebGL2)**: `dist-site/horizon-fleet/` (run `npm run preview:horizon-fleet`; Grand Master Poster: `src/assets/vehicles/renders/horizon-18-fleet-master.png`, Live UI: `src/assets/vehicles/renders/horizon-fleet-showroom-ui.png`)
- **GT7 Scapes / Forza Horizon 5 Automotive Photorealism Benchmark (`014-automotive-photoreal-benchmark`, Offline CC0 Poly Haven HDRIs + Dual-Normal Flake/Orange-Peel + Schlick Fresnel Glass + 1.5t Contact AO + Dual Concrete Studio / Sunset Highway, Retina `2×` `114 / 98 FPS` on WebGPU / WebGL2)**: `dist-showcase/automotive-photoreal-benchmark-7r.html` (Before-vs-After comparison: `src/scenes/014-automotive-photoreal-benchmark/r7/renders/compare-before-after-gt7.png`)
- **Level 2 Industrial Assembly Ferrari 458 Spider (`015-ferrari-industrial-assembly`, Q2 `joints.json` Rigid-Cluster Contract + Opening Doors/Frunk/V8 Engine Deck + Sculpted Crinkle-Red F136 4.5L V8 + CNC Double-Wishbone Coilovers + 3D Raycast Hotspots + 3D Industrial Exploded View + 42° Active Airbrake, Retina `2×` `115 / 97 FPS` on WebGPU / WebGL2)**: `dist-showcase/ferrari-industrial-assembly-7r.html` (Audit renders: `src/scenes/015-ferrari-industrial-assembly/r7/renders/level2-all-open-studio.png`, `level2-v8-engine-macro.png`, `level2-exploded-view.png`, `level2-airbrake-driving.png`)
- **Character Optics Lab — Anti-Uncanny-Valley Q3 Photoreal Character Optical Stack (`016-character-optics-lab`, CC-BY 3.0 Lee Perry-Smith Surgical Bust + Pre-Integrated Skin SSS & 1024² Pores + 3-Layer Concave-Iris Cornea Optics + Kajiya-Kay Anisotropic Hair Cards + Imperial Silk/Hemp/Velvet Sheen + Ornate Wukong Gold Pauldron + Q1 `CharacterRigSolver` Live Eye Look-At + 4-Specimen Calibration Bench, Retina `2×` `116 / 103 FPS` on WebGPU / WebGL2)**: `dist-showcase/character-optics-lab-7r.html` (Audit renders: `src/scenes/016-character-optics-lab/r7/renders/portrait-hero.png`, `macro-eye-skin.png`, `macro-sss-hair-rim.png`, `macro-cloth-armor.png`, `optics-bench-4panel.png`)
- **Black Myth: Wukong Hero #1 — Great Sage Armor · Destined One (`017-wukong-great-sage-hero`, `1.80 m` Blender 5.3 Layered Hero + Sculpted Macaque Anatomy & Wild Grizzled Fur Mane + Deep-Set 3-Layer Fiery Golden Eyes (*火眼金睛*) + 7 Layered Tang-Dynasty Armor Rigid Clusters & 3D Armor Exploded View + Graceful Sweeping S-Curved Phoenix Plumes & Imperial Brocade Cape + Mounted Wave 1 95-Score `Jingubang` + Dynamic Contrapposto & 4 Iconic Stances + Live Mouse Eye/Head Look-At + Dual Shrine Studio / Thunderclap Dawn HDRIs, Retina `2×` `168 / 126 FPS` on WebGPU / WebGL2)**: `dist-showcase/wukong-great-sage-hero-7r.html` (Audit renders: `src/scenes/017-wukong-great-sage-hero/r7/renders/compare-ref-vs-3d.png`, `macro-face-crown.png`, `macro-armor-jingubang.png`, `armor-exploded-view.png`, `stance-shoulder-staff.png`, `rear-cape-plumes.png`)
- **Black Myth: Wukong Combat Arena — 黑神话：大圣演武场 (`018-wukong-combat-arena`, first v2 dynamic scene: reused 017 Great Sage + Wave 1 Jingubang vs procedural ~2.7 m Stone Vanguard Guardian, Q1 `SimulationKernel` 120 Hz ① FSM → ② swept-CCD physics → ③ foot-grounding & grip IK + PBD cape/plumes → ④ jerk-limited lock-on spring-arm camera, Q2 `DynamicContract`, Axis 3 `npm run verify:dynamic` with FSM model checking + bit-exact replay + 9/9 STL ρ > 0, auto-fight demo + manual controls + live STL margin HUD, Retina `2×` `104 / 77 FPS` on WebGPU / WebGL2)**: `dist-showcase/wukong-combat-arena-7r.html` (Audit renders: `src/scenes/018-wukong-combat-arena/r7/renders/combat-hero-clash.png`, `combat-heavy-smash.png`, `combat-closeup-grip-foot.png`, `combat-camera-pillar-avoid.png`, `combat-verification-hud.png`; report: `src/scenes/018-wukong-combat-arena/r7/stl-verification-report.json`)
- **Wave 1 Hero Props (360° Museum Turntable Showcases — *Black Myth: Wukong*)**:
  - **如意金箍棒 (Ruyi Jingu Bang)**: `dist-showcase/prop-wukong-jingubang.html`
  - **定风珠 (Wind Tamer)**: `dist-showcase/prop-wukong-wind-tamer.html`
  - **芭蕉扇 (Plantain Fan)**: `dist-showcase/prop-wukong-plantain-fan.html`
  - **药师青花葫芦 (Medicine Sage Gourd)**: `dist-showcase/prop-wukong-medicine-gourd.html`
- **Legacy v3 Showcase (`002-wukong-blackwind-shrine`)**: `dist-showcase/showcase.html`

---

## 7-Round Gated Pipeline Summary

Both R7 scenes were built through a strict seven-round visual & programmatic gate pipeline:

| Round | Stage | Gate Focus |
|---|---|---|
| **Gate 0 (`R0`)** | Multi-Angle Reference Pack | `scripts/fetch-refs.ts` (`--steam` / `--wiki`), `3–5` cross-angle `>=1080p` refs (environments) or `1–3` HD closeups + model sheet (hero props), `read_file` visual screening, `brief.json` `references[]`, and Step 06/R7 `compare-ref-vs-3d.png` |
| **R1** | Whitebox Layout | Spatial inventory, real-world scale bounds, contact grounding, void-ray & camera-clear checks |
| **R2** | Silhouette Blockout | Architectural forms, skyline/canopy framing, occlusion & focal-coverage gates |
| **R3** | Clay Lighting | Preetham / twilight sky + PMREM IBL, directional & practical lights, AgX luma contract |
| **R4** | Material LookDev | Isolated LookDev studio on spheres/rounded cubes/bevel plates; AOV albedo/roughness/metalness lint (`lookdev: verified`) |
| **R5** | Material Integration | World-space TSL integration, single-height Mikkelsen bump composition, planar wet reflections, anti-tiling & flat-block checks |
| **R6** | Atmosphere & Post | Height/aerial fog, volumetric VFX (smoke, embers, wisp, steam), single-MRT GTAO + selective emissive bloom + split-tone + SMAA |
| **R7** | Optimization, Promotion & Deliverable | Lossless render proxy & 60 FPS runtime acceleration, pixel parity verification, manifest promotion (`promoted`), standalone single-file offline HTML |

---

## Agent Skills — 2 × 2 Orthogonal Architecture & 4-Layer × 7-Round Playbook

See [`ARCHITECTURE.md`](ARCHITECTURE.md) (v2.0) for the **2 × 2 Orthogonal Decomposition Matrix (`Q1`–`Q4`) + L0, the Dynamic 4-Domain Tick DAG, and the Isolated Eval & Formal Verification axis**, [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md) for eval and STL specs, [`AGENTS.md`](AGENTS.md) for the agent entry index, and [`docs/RESEARCH-LIBRECORSA-PIPELINE.md`](docs/RESEARCH-LIBRECORSA-PIPELINE.md) for the clean-room MIT automotive car-porting, 500 Hz 6-DOF vehicle physics (`VehiclePhysics6DOF`), and Stage 3 Blender SubD supercar pipeline blueprint. All coding agents working in `moyu-threejs` follow this 5-skill suite (validated by `npm run verify:skills`):

| Skill | Layer / Quadrants | Purpose |
|---|---|---|
| [`scene-evolution-7r`](.agents/skills/scene-evolution-7r/SKILL.md) | **Master Playbook** (`Q1`–`Q4`) | 7-Round × 4-Layer permission matrix, Step 06 Fault-to-Layer & Lift-to-Function routing table, R7 reverse promotion flywheel |
| [`moyu-runtime-perf`](.agents/skills/moyu-runtime-perf/SKILL.md) | **L1 Runtime** (`Q1`) | Exact APIs for pure universal `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`), mandatory ablation protocol, Zero-Detail-Loss Law |
| [`moyu-library-curator`](.agents/skills/moyu-library-curator/SKILL.md) | **L2 Library** (`Q2` + `Q3` + `Q4`) | Lookup-Before-Create protocol, Q3 style operator library (`src/styles/<style>/ops/`), manifest schemas (`src/materials/manifest.json`, `src/assets/manifest.json`), R4 LookDev qualification, R7 promotion |
| [`moyu-scene-director`](.agents/skills/moyu-scene-director/SKILL.md) | **L3 Scenes** (`Q2` + `Q4`) | R1–R6 spatial/silhouette/lighting/integration/post discipline, AAA anti-clay realism bar, Step 06 honest critique & Lift-to-Function routing |
| [`moyu-showcase-ship`](.agents/skills/moyu-showcase-ship/SKILL.md) | **L4 Deliverables** | Vite 8 single-file bundling (`vite-plugin-singlefile`), mandatory HUD/Quality/DPR checklist, Playwright `file://` dual-backend (WebGPU + WebGL2) gate |

---

## Q1 · Pure Universal 60 FPS Runtime Core (`src/runtime/`)

All pure-algorithmic, style-agnostic, zero-detail-loss rendering primitives are distilled into `src/runtime/` (re-exported via `src/runtime/index.ts`), compatible with both `WebGPURenderer` (`ShadowNode`, TSL) and `WebGL2`:

| Module | Source | Purpose |
|---|---|---|
| **`VolumeNoiseLUT`** (`src/runtime/VolumeNoiseLUT.ts`) | `004` + `005` + `006` | Startup-baked seamless `64×64×64` RGBA8 `Data3DTexture` volumes (2 MB VRAM, ~40–60 ms CPU bake) providing `lutNoise`, `lutFbm`, `lutWarpVec3`, `lutCellEdge`, and `lutCellDist`. Replaces heavy per-pixel 3D Perlin/Worley ALU loops with hardware trilinear `texture3D()` lookups while preserving true world-space solid noise. |
| **`StaticShadowBaker`** (`src/runtime/StaticShadowBaker.ts`) | `004` + `005` + `006` | Freezes static shadow-casting lights (`autoUpdate = false`, `needsUpdate = true`) for 0 shadow passes/frame in steady state on both WebGPU and WebGL2, with optional per-light shadow-caster layer masks (`layerForLight`) and on-demand `rebakeAll()` / `rebakeKey()`. |
| **`StaticMergeProxy`** (`src/runtime/StaticMergeProxy.ts`) | `005` + `006` | Non-destructive static mesh merge/batch proxy builder (`buildStaticMergeProxy`). Leaves the source scene graph intact for gates/inventory/anchors while baking & merging static meshes by `(material, castShadow, receiveShadow, layerMask, renderOrder, spatialChunk)` and preserving instanced meshes, sprites, and `assetLocal` vertex attributes. |
| **`AdaptivePostStack`** (`src/runtime/AdaptivePostStack.ts`) | `004` + `005` + `006` | Single-MRT (`output`, `normalView`, `emissive`) cinematic post pipeline: half-res GTAO (`0.5×`, 8 samples), scaled selective emissive bloom (`0.35×`), split-tone grade, AgX `renderOutput`, radial/widescreen vignette, and full-res SMAA/FXAA, paired with transparent Quality/DPR preset helpers (`Native 2.0×`, `Balanced 1.5×`, `Performance 1.0×`). |
| **`DirtyPlanarReflector`** (`src/runtime/DirtyPlanarReflector.ts`) | `004` + `005` + `006` | Camera-dirty planar reflection caching for both direct TSL `ReflectorNode` (`attachDirtyPlanarReflector`) and WebGL2-safe multi-receiver planar mirrors (`DirtyPlanarReflector`). Renders live every frame during orbit/tween/resize or `invalidate()`, and skips redundant reflection passes while stationary. |
| **`surfaceNormals`** (`src/runtime/surfaceNormals.ts`) | `004` + `005` + `006` | Universal Mikkelsen (2010) single-height surface-gradient bump (`bumpNormal`), screen-space LOD/AA fades (`pixelSize`, `lod`, `aaFactor`), and differential curvature (`surfaceCurvature`, `unsignedCurvature`). |
| **`contactOcclusion`** (`src/runtime/contactOcclusion.ts`) | `004` | Universal CPU vertex contact-occlusion baker (`bakeOcc`, `ensureContactOcclusion`, `contactOccNode`) grounding stair risers, plinths, trunks, boulders, and curbs into `aOcc`. |
| **`VehiclePhysics6DOF`** (`src/runtime/VehiclePhysics6DOF.ts`) | `012` | Clean-room MIT 480 Hz (`240 Hz × 2`) zero-allocation 6-DOF vehicle rigid-body, 4-wheel ARB suspension, Pacejka combined-slip friction ellipse, thermal tyre/brake & 4 handling presets (`gt3Track`, `supercarRoad`, `rallyGritty`, `arcadeAnime`). |
| **`VehicleTelemetry`** (`src/runtime/VehicleTelemetry.ts`) | `014` | Zero-GC mutable telemetry bus carrying driving kinematics, per-wheel `Float32Array(4)` suspension/clearance/spin/slip/brakeTemp/tyreTemp, interactive light console state, active aero & explode factor. |
| **`ArticulatedRigSolver`** (`src/runtime/ArticulatedRigSolver.ts`) | `014` + `015` | Zero-GC Level 1 & Level 2 telemetry-driven vehicle rig kinematics solver (chassis spring, 4-wheel travel, Ackermann steering, caliper heave tracking, steering wheel ×3.2 sync, `bindIndustrialAssembly()` critically-damped opening panel springs, 3D Industrial Exploded View, Drive-Mode safety auto-close & live `18°`/`42°` Active Aero Airbrake). |
| **`AutomotiveStudioIBL`** (`src/runtime/AutomotiveStudioIBL.ts`) | `014` | Offline-safe (`file://`, 0 external network requests) CC0 `.hdr` RGBE (`HalfFloatType`) -> `three/webgpu` `PMREMGenerator` environment & sky-backdrop loader (`studio_small_09`, `qwantani_sunset_puresky`) with WebGPU/WebGL2 parity. |
| **`BakedContactShadow`** (`src/runtime/BakedContactShadow.ts`) | `014` | Physical 1.5-ton vehicle ground contact AO plane (`ferrari_ao.png` or procedural 512² fallback) + steering-aware 4-tire contact pockets with live `updateFromTelemetry()` dynamic clearance & weight-transfer grounding. |
| **`SimulationKernel`** (`src/runtime/SimulationKernel.ts` + `src/runtime/detMath.ts`) | `018` | Three-free deterministic 120 Hz 4-Domain Tick DAG (① table-driven FSM + duel director → ② swept-circle CCD, impulses, prop sleep → ③ foot-grounding & hand-grip two-bone IK + PBD chains → ④ jerk-limited lock-on spring-arm camera with occlusion anticipation), α-interpolated snapshots, per-tick FNV-1a state hash, raw trace rows for `eval/dynamic/`. |
| **`CharacterRigSolver`** (`src/runtime/CharacterRigSolver.ts`) | `016` | Style-agnostic zero-GC humanoid eye/head Look-At (`±24°` yaw / `±16°` pitch biological clamps + vergence + organic blink & micro-breathing), secondary spring-damper wind chains (`cape`, `plume`, `hair`, `sash`), and armor rigid-cluster exploded view. |

---

## Q3 · Style-Specific Operator Library (`src/styles/<style>/ops/`)

Style-defining mathematical and procedural-geometry craft operators — extracted directly from proven R7 scenes and re-exported from `src/styles/index.ts` for 1-line reuse across future scenes:

| Style Profile | Directory | Exported Q3 Operators |
|---|---|---|
| **`photoreal-ornate`** *(Black Myth: Wukong — 12 ops)* | `src/styles/photoreal-ornate/ops/` | `microMineralGrit` (`38~55/m` stone grain, flecks, quartz glint, weathering pits), `crevicePatinaPolish` (cavity darkening + hammered bronze verdigris), `worldMossAccumulation` (slope + cavity velvet moss), `organicGrainStretch` (`aGrain` anisotropic fiber & growth rings), `reliefCavityGoldPolish` (startup-baked high-relief bronze/gold cavity polish & seal script), `filigreeOpenworkRelief` (2048×1024 equirectangular pierced silver filigree SDF atlas & tarnish), `iridescentMembrane` (thin-film rainbow interference, dendritic venation & smoked-crystal translucency), `porcelainGlazeGilt` (cobalt kiln-crazing porcelain glaze + raised gold-leaf lotus & carved ebony cloud inlay), `snowAccumulation` (upward-slope & windward snow pillows, ice-blue subsurface shadows, frost rim & LOD-faded crystal glints), `windErodedSandstone` (stratified horizontal sedimentary bedding, aeolian wind flutes, chiseled pitting & ledge ochre sand), `autumnSubsurfaceFoliage` (startup-baked 512×512 fine botanical multi-leaf sprig atlas + backlit honey-gold/crimson SSS & breeze sway), `carvedScriptRelief` (startup-baked 1024×512 Buddhist sutra drum, cloud frieze & stupa niche relief + patina & curse-glow mask) |
| **`photoreal-cinematic`** *(GTA 6 Ocean Drive + Ferrari 458 Track LookDev — 8 ops)* | `src/styles/photoreal-cinematic/ops/` | `stuccoWaterStreak` (Art Deco trowel breakup, eyebrow drip streaks, parapet wear), `bentTubeNeonGlow` (filament hot-core + hum/flicker), `metallicClearcoatPaint` (900/m flake + R7 flop + rain beads), `wetAsphaltReflect` (Lagarde porosity wetness, puddles, jittered streaked mirror), `automotiveMetallicFlake` (startup-baked 512² Voronoi metallic micro-flake + clearcoat orange-peel + Fresnel pearlescent flop + 5 live paint swatches), `carbonFiberWeave` (512² 2×2 diagonal twill carbon weave with warp/weft anisotropic flip under gloss clearcoat), `anisotropicBrakeRotor` (512² radial brushed-steel scoring + curved Brembo cross-drilled bores + gold anodized bell hat + thermal tempering halo), `rubberTreadWear` (512² cylindrical performance tire rain channels, chevron sipes, vulcanized rubber pores & wet sheen) |
| **`anime-painterly`** *(Shinkai / Ghibli)* | `src/styles/anime-painterly/ops/` | `PainterlyCloudSky` (single-draw 360° LUT cumulus castles & day/sunset mood), `animeCelGradient` (brush-warped cel terminator + cobalt-violet shadow shift), `sunHalationRim` (warm apricot grazing rim-wrap), `transferDomeNormals` (3-plane cupped rosette + dome normals + 7-lobe leaf cutout), `diagonalWindowGlint` (per-bay diagonal sky reflection bands) |
| **`photoreal-gritty`** *(Battlefield 6 — 4 ops)* | `src/styles/photoreal-gritty/ops/` | `grittyMicroTextures` (startup-baked 1024² mipmapped dry concrete pore, damaged brick core & pulverized street gravel DataTextures), `spalledConcreteRebar` (dry pitted flaking stucco -> chipped concrete -> exposed brick core -> bullet pocks & blast soot), `rubbleDustAccumulation` (world-normal pulverized khaki/ash dust + crevice/oil grime + `rubbleScatter`), `battlefieldSmokeFireSky` (360° LUT directionally-lit cauliflower combat smoke plumes + diagonal Mie dust sun-haze + layered sunlit smoke, rooftop fire & dust-shaft curtains — zero sphere clouds!) |

### Minimal Usage Example

```ts
import {
  getVolumeNoiseLUT, lutFbm, lutCellDist,
  buildStaticMergeProxy, createStaticShadowBaker,
  createAdaptivePostStack, DirtyPlanarReflector,
  effectiveDprForQuality,
} from '@/runtime';

// 1. Pre-warm 64^3 3D Perlin FBM + Worley volume LUTs (~42 ms)
const { bakeMs } = getVolumeNoiseLUT();

// 2. Non-destructive static mesh proxy + single-bake shadows with per-light layers
const proxy = buildStaticMergeProxy(worldRoot, { getLayerMask });
scene.add(proxy.root);
const shadows = createStaticShadowBaker(scene, { layerForLight });

// 3. Camera-dirty planar reflector + single-MRT cinematic post stack
const reflector = new DirtyPlanarReflector(camera, { planeY: 0, resolutionScale: 0.35, dirtyCache: true });
const post = createAdaptivePostStack(renderer, scene, camera, {
  ao: { resolutionScale: 0.5, samples: 8 },
  bloom: { resolutionScale: 0.35, strength: 0.5, radius: 0.4, threshold: 0.8 },
  aa: 'smaa',
});

// Re-bake directional sun/moon shadow map + invalidate reflection cache on lighting preset switch
shadows.rebakeKey();
reflector.invalidate();
```

---

## Verified Standalone Deliverable Benchmarks (`file://`)

Measured via headless Playwright Chromium (`file://`, uncapped VSync, Metal/ANGLE, **0 external network requests**, **0 console errors**, **0 page errors**, **0 GL/shader warnings**, Cinematic Post + SMAA ON, Native Retina `2.0×` default):

| Standalone Showcase | Size | `1280×720 @ DPR 1` (WebGPU / WebGL2) | `1440×900 @ DPR 2` Native `2880×1800` (WebGPU / WebGL2) | Draws / Tris (Steady) | Pixel Parity (`mean \|ΔRGB\|`) |
|---|---:|---:|---:|---:|---:|
| **`wukong-shrine-7r-60fps.html`** | 1.11 MB | **295 / 229 FPS** | **75 / 66 FPS** | 93 / 0.84 M | **0.0019** vs R7 60fps |
| **`vice-ocean-drive-7r.html`** | 1.13 MB | **163 / 81 FPS** | **41 / 29 FPS** *(1-click Balanced 1.5× / Perf 1.0× HUD toggle)* | 140 / 1.11 M | **0.0129** vs R7 ref |
| **`shinkai-coastal-anime-7r.html`** | 1.16 MB | **359 / 279 FPS** | **115 / 86 FPS** | 116 / 0.56 M | **0.0010** vs R7 ref |
| **`wukong-thunderclap-snow-7r.html`** | 1.07 MB | **272 / 221 FPS** | **75 / 72 FPS** | 88 / 0.57 M | **0.0005** vs R7 ref |
| **`wukong-tiger-blood-pool-7r.html`** | 1.05 MB | **337 / 286 FPS** | **82 / 78 FPS** | 49 / 0.15 M | Ref-verified (`compare-ref-vs-3d.png`) |
| **`wukong-purple-cloud-autumn-7r.html`** | 1.09 MB | **319 / 224 FPS** | **111 / 82 FPS** | 61 / 0.47 M | **0.0010** vs R7 ref |
| **`wukong-pagoda-realm-7r.html`** | 1.07 MB | **327 / 253 FPS** | **73 / 69 FPS** | 55 / 0.23 M | Ref-verified (`compare-ref-vs-3d.png`) |
| **`battlefield-urban-ruins-7r.html`** | 1.07 MB | **413 / 313 FPS** | **89 / 77 FPS** | 19 / 0.30 M | **0.0001** (WebGPU) / **0.0029** (WebGL2) vs R7 ref |
| **`hypercar-track-lookdev-7r.html`** | 20.5 MB | **471 / 350 FPS** | **104 / 87 FPS** | 19 / 0.41 M | 4/4 PASS (`file://`, Q1 6-DOF + Ferrari/GT-01 hot-swap) |
| **`moyu-gt01-blender-car-7r.html`** | 3.08 MB | **526 / 382 FPS** | **102 / 94 FPS** | 19 / 0.09 M | **0.0008** (WebGPU) / **0.0019** (WebGL2) vs R7 ref |
| **`dist-site/horizon-fleet/`** *(L4 Dual-Track 18-Car Site)* | 1.20 MB app + lazy GLBs | **521 / 398 FPS** | **99 / 94 FPS** | 19 / 0.09 M | 4/4 PASS (`127.0.0.1`, 6/6 family swaps, `0 ms` cached) |
| **`automotive-photoreal-benchmark-7r.html`** *(GT7 Concrete Studio + Sunset Highway)* | 22.1 MB | **578 / 400 FPS** | **114 / 98 FPS** | 19 / 0.37 M | **0.0000** (WebGPU) / **0.0009** (WebGL2) vs R7 ref |
| **`wukong-great-sage-hero-7r.html`** *(Black Myth: Wukong Great Sage Armor Hero)* | 10.12 MB | **716 / 446 FPS** | **168 / 126 FPS** | 19 / 0.22 M | **0.0016** (WebGPU) / **0.0031** (WebGL2) vs R7 ref |
| **`prop-wukong-jingubang.html`** | 1.03 MB | **834 / 223 FPS** | **126 / 212 FPS** | 35 / 0.08 M | Ref-verified (`compare-ref-vs-3d.png`) |
| **`prop-wukong-wind-tamer.html`** | 0.98 MB | **378 / 164 FPS** | **90 / 140 FPS** | 69 / 0.08 M | Ref-verified (`compare-ref-vs-3d.png`) |
| **`prop-wukong-plantain-fan.html`** | 1.00 MB | **788 / 495 FPS** | **134 / 115 FPS** | 32 / 0.12 M | Ref-verified (`compare-ref-vs-3d.png`) |
| **`prop-wukong-medicine-gourd.html`** | 0.99 MB | **883 / 577 FPS** | **152 / 128 FPS** | 68 / 0.06 M | Ref-verified (`compare-ref-vs-3d.png`) |

---

## Orthogonal L2 Style Profile System (`src/design-system/styles/`)

Style profiles (`src/design-system/styles/index.ts`) decouple art direction (shading model, luma/chroma contract, shadow tint, material class bounds, post bloom style, and sky atmosphere) from the shared L1 60 FPS runtime core:

- **`photoreal-ornate.json`** — Black Myth: Wukong (`004`) dark mythic PBR realism (`mean 0.18–0.38`, near-black `< 10%`)
- **`photoreal-gritty.json`** — Battlefield tactical desaturated grit (`mean 0.16–0.36`, heavy weathering variance)
- **`photoreal-cinematic.json`** — GTA 6 (`005`) clean architectural clearcoat & neon blue-hour (`mean 0.18–0.40`)
- **`anime-painterly.json`** — Makoto Shinkai / Ghibli (`006`) painterly cel-gradient shading with luminous cobalt-violet shadow lift (`#5063a2`), warm apricot rim (`#fff1dc`), luminous luma contract (`mean 0.35–0.62`, near-black `< 3%`), 100% instanced leaf-rosette painterly foliage, and `PainterlyCloudSky` cumulus + double rainbow
- **`cross-style-transforms.json`** — Declarative 4-dimension transformation matrix (Silhouette/Micro-Geometry, Surface Frequency/Brushwork, Lighting/Shadow Chromaticity, Atmosphere/Depth Compression) encoding exact cross-style mutations across 5 canonical subjects without reverting to toy primitives

---

## Material Catalog (`src/materials/manifest.json` — 163 Total, 148 LookDev-Verified R7 Recipes)

### Black Myth: Wukong R7 (`src/materials/wukong7r/` — 13 Scene + 27 Wave 1 Hero Prop LookDev-Verified TSL Recipes, `VolumeNoiseLUT`-accelerated)

| Recipe ID | Classes | Key Layers | LookDev Status |
|---|---|---|---|
| `wukong7r/mossy-granite` | stone, moss | Macro FBM + chisel Worley + grain bump, mineral flecks, crevices, normal-Y velvet moss, contact grime (`dark`, `carved` variants) | Verified (R4) |
| `wukong7r/wet-stone-puddle` | stone, water | Mossy granite base, analytic puddle basins, porosity darkening, damp sheen halo, mirror water planar reflection | Verified (R4) |
| `wukong7r/antique-bronze` | bronze, patina | Hammered Worley dimples, polished high points, concave/underside verdigris patina | Verified (R4) |
| `wukong7r/weathered-lacquer` | lacquer, timber | Grain-aligned (`aGrain`) wood normal, sun-faded dust, chipped convex edge wear revealing dark timber | Verified (R4) |
| `wukong7r/aged-cedar` | timber | Directional grain streaks, micro-cracks, concave crevice grime (`incense` variant) | Verified (R4) |
| `wukong7r/roof-tile-slate` | tile, moss | World-Y tile courses, glaze wear, damp sheen, concave valley moss | Verified (R4) |
| `wukong7r/idol-stone` | stone | Fine sandstone grain, vertical rain/soot streaks, crease occlusion dirt | Verified (R4) |
| `wukong7r/tattered-silk` | fabric | LOD-faded weave micro-normal, gold 回纹 lattice brocade, physical sheen lobe, frayed edges | Verified (R4) |
| `wukong7r/mountain-cliff` | wetStone, moss | Strata bands, 3D domain-warped multi-scale Worley fractures, rain streaks, mossy soil skirts (`boulder`, `far` variants) | Verified (R4) |
| `wukong7r/pine-bark` | timber | Grain-aligned deep fissured Worley plates, lichen patches, root grime | Verified (R4) |
| `wukong7r/foliage-dark` | foliage | World-space hue/value variation, lighter tips, physical SSS translucency (`bamboo`, `litter`, `fern` variants) | Verified (R4) |
| `wukong7r/bamboo-culm` | foliage | High-frequency `aGrain` fibre streaks, waxy sheen, ground-contact yellowing | Verified (R4) |
| `wukong7r/ash-ember` | stone | Powdery ash, charred crust patches, glowing emissive Worley ember cells | Verified (R4) |

*Wave 1 Hero Prop Material Suites (`wukong7r/*`, 27 verified TSL recipes across `jingubangMaterials.ts`, `windTamerMaterials.ts`, `plantainFanMaterials.ts`, `medicineGourdMaterials.ts`):*
- **Ruyi Jingu Bang (5)**: `wukong7r/jingubang-sleeve-relief`, `wukong7r/jingubang-coiled-dragon`, `wukong7r/jingubang-sculpted-trim`, `wukong7r/jingubang-dark-bronze-core`, `wukong7r/jingubang-iron-shaft` (powered by Q3 `reliefCavityGoldPolish`).
- **Wind Tamer (6)**: `wukong7r/wind-tamer-filigree-outer`, `wukong7r/wind-tamer-filigree-wall`, `wukong7r/wind-tamer-filigree-inner`, `wukong7r/wind-tamer-burnished-silver`, `wukong7r/wind-tamer-gimbal-metal`, `wukong7r/wind-tamer-wind-core` (powered by Q3 `filigreeOpenworkRelief`).
- **Plantain Fan (8)**: `wukong7r/antique-silver` (`oxidized` variant), `wukong7r/gnarled-silver-bronze-stem`, `wukong7r/gilded-wire-wrap`, `wukong7r/emerald-jade-cabochon`, `wukong7r/iridescent-leaf-membrane`, `wukong7r/raw-silk-tassel`, `wukong7r/carved-ivory-charm`, `wukong7r/moonstone-pearl-bead` (powered by Q3 `iridescentMembrane`).
- **Medicine Sage Gourd (8)**: `wukong7r/cobalt-porcelain-gilt`, `wukong7r/ebony-cloud-inlay`, `wukong7r/antique-brass-waist`, `wukong7r/engraved-pewter-mouth`, `wukong7r/fluted-pale-jade`, `wukong7r/crimson-braided-silk`, `wukong7r/crimson-silk-tassel`, `wukong7r/tassel-antique-gold` (powered by Q3 `porcelainGlazeGilt` + `ebonyCloudInlay`).

### Wave 2 *Black Myth: Wukong* Biome Packs (`007`–`010` — 61 LookDev-Verified R7 TSL Recipes, `VolumeNoiseLUT`-accelerated)

- **New Thunderclap Temple Snow (`src/materials/wukongThunderclap/`, 17 verified)**: `snow-drift`, `roof-snow`, `granite-flagstone`, `granite-carved`, `granite-dark`, `alpine-rock`, `timber-dark`, `timber-aged`, `lacquer-deep`, `roof-slate`, `pine-bark`, `pine-needle`, `winter-twig`, `bronze-aged`, `bronze-gold`, `lantern-flame`, `altar-warm` (powered by Q3 `snowAccumulation`).
- **Crouching Tiger Temple Blood Pool (`src/materials/wukongTiger/`, 15 verified)**: `sandstone-cliff`, `sandstone-outcrop`, `sandstone-far`, `carved-buddha-stone`, `temple-ashlar-stone`, `votive-statue-stone`, `blood-pool-water` (`DirtyPlanarReflector`), `blood-pool-floor`, `gnarled-desert-bark`, `dry-desert-sand`, `dry-canyon-grass`, `antique-temple-bronze`, `altar-gold-emissive`, `woven-wine-jar`, `crimson-jar-seal` (powered by Q3 `windErodedSandstone`).
- **Purple Cloud Mountain Autumn Courtyard (`src/materials/wukongPurpleCloud/`, 17 verified)**: `courtyardEarth`, `flagstone`, `stoneCarved`, `ancientBark`, `daoistRoofTile`, `darkPavilionTimber`, `plasterWall`, `antiqueBronze`, `mountainCliff`, `waterfallFlow`, `autumnCanopy`, `autumnCanopyCrimson`, `fallenLeaves`, `pebbleRock`, `lanternGlow`, `courtyardPuddle` (`DirtyPlanarReflector`), `fernFoliage` (powered by Q3 `autumnSubsurfaceFoliage`).
- **Pagoda Realm Chasm (`src/materials/wukongPagoda/`, 12 verified)**: `pagodaBronzeScroll`, `pagodaSutraDrum`, `pagodaCloudFrieze`, `pagodaUpperStupa`, `pagodaGuardianBronze`, `chasmRedRock`, `chasmFloorSlab`, `prisonTimber`, `prisonIron`, `lanternEmissive`, `curseRuneEmissive`, `snowRim` (powered by Q3 `carvedScriptRelief`).

### GTA 6 Vice Ocean Drive R7 (`src/materials/vice7r/` — 20 LookDev-Verified TSL Recipes, `VolumeNoiseLUT`-accelerated)

| Recipe ID | Class | Key Layers | LookDev Status |
|---|---|---|---|
| `vice7r/stucco-pastel` | dielectric | Trowel Worley bump, macro tint drift, floor-ledge drip streaks, bevel edge wear, base grime, wet darkening (7 pastel/trim variants) | Verified (R4/R7) |
| `vice7r/asphalt-wet` | dielectric | Coarse Worley aggregate bump, Lagarde porosity rain darkening, crown/gutter puddles, streaked planar reflection | Verified (R4/R7) |
| `vice7r/terrazzo-sidewalk` | dielectric | Stone aggregate flecks, 1.5 m expansion joints, patchy rain dampening, cafe frontage wear | Verified (R4/R7) |
| `vice7r/road-paint` | dielectric | Thermoplastic paint wear to asphalt, paint thickness bump, wet gloss & planar reflection | Verified (R4/R7) |
| `vice7r/concrete-curb` | dielectric | Precast pitting, chamfered arris edge wear, gutter grime band, wet darkening | Verified (R4/R7) |
| `vice7r/coral-keystone` | dielectric | Oolitic Florida coral Worley fossil pits, shell flecks, vertical weather streaks | Verified (R4/R7) |
| `vice7r/storefront-glass` | glass | Rain spots, lower-edge grime, Fresnel-driven opacity revealing recessed lit interiors | Verified (R4/R7) |
| `vice7r/interior-room` | emissive | Draped curtains, vertical lamp gradient, per-window randomized brightness & TV glow | Verified (R4/R7) |
| `vice7r/neon-tube` | emissive | Hot white-tinted view core, saturated silhouette halo, live per-sign hum/flicker | Verified (R4/R7) |
| `vice7r/lamp-emitter` | emissive | Hotspot core, prismatic lens ridges, live candle/lamp flicker | Verified (R4/R7) |
| `vice7r/car-paint` | dielectric | Metallic flake & sparkle, clearcoat 1.0 lacquer with rain beads, R7 metallic base-coat flop & glints | Verified (R4/R7) |
| `vice7r/chrome` | metal | Polished chrome with smudges and Worley water spots | Verified (R4/R7) |
| `vice7r/brushed-aluminum` | metal | Directional brushed micro-grain and subtle oxidation | Verified (R4/R7) |
| `vice7r/tire-rubber` | dielectric | Asset-local radial tread grooves, micro-grain, brownish sidewall bloom | Verified (R4/R7) |
| `vice7r/painted-cast-iron` | dielectric | Cast pitting, chipped enamel to dark rusty iron, edge wear, wet top sheen | Verified (R4/R7) |
| `vice7r/canvas-umbrella` | dielectric | Woven acrylic canvas micro-normal, physical sheen, rain-damp lower border | Verified (R4/R7) |
| `vice7r/palm-bark` | dielectric | Ring scars, vertical fibre streaks, lichen patches (`coconut`, `royal`, `crownshaft`) | Verified (R4/R7) |
| `vice7r/palm-frond` | foliage | Leaf variation, tip burn, sun backlight translucency, sky bounce, live vertex breeze | Verified (R4/R7) |
| `vice7r/park-lawn` | dielectric | St. Augustine grass blade/clump bump, macro health patches, dry sandy patches, wet sheen | Verified (R4/R7) |
| `vice7r/painted-dielectric` | dielectric | Configurable secondary dielectric finish with macro variation, micro-bump, and optional wood grain | Verified (R4/R7) |

### Makoto Shinkai Coastal Anime R7 (`src/materials/anime6r/` — 12 LookDev-Verified TSL Recipes, `VolumeNoiseLUT`-accelerated)

| Recipe ID | Class | Key Layers | LookDev Status |
|---|---|---|---|
| `anime6r/painterly-plaster` | dielectric | Painterly trowel LUT bump, cel-gradient warm cream/apricot plaster, watercolor wash, luminous cobalt-violet shadow lift | Verified (R4/R7) |
| `anime6r/weathered-concrete` | dielectric | Block joint seams, coastal tide patina, LUT grain, luminous cobalt shadow bounce | Verified (R4/R7) |
| `anime6r/boardwalk-planks` | dielectric | Longitudinal plank bevel grooves, stretched LUT wood grain, warm apricot bounce & cobalt shadows | Verified (R4/R7) |
| `anime6r/wet-puddle-deck` | water | Feathered organic LUT puddle mask, live `DirtyPlanarReflector` sky/cloud/rainbow reflections, wind ripple micro-bump | Verified (R4/R7) |
| `anime6r/painted-steel-railing` | metal | Enamel micro-coat, cel gradient, glowing Shinkai sunlit railing rim | Verified (R4/R7) |
| `anime6r/slate-awning-metal` | metal | Corrugated awning rib normal modulation, blue-slate cel shading, sunlit rim lift | Verified (R4/R7) |
| `anime6r/recessed-anime-glass` | glass | Deep cerulean-indigo glass depth, sky Fresnel gradient, signature diagonal sunlit highlight streak | Verified (R4/R7) |
| `anime6r/utility-concrete-metal` | dielectric | Vertical sun-bleach gradient, LUT concrete/metal weathering, backlit edge rim | Verified (R4/R7) |
| `anime6r/ac-appliance-shell` | dielectric | Crisp two-tone anime cel sheet-metal casing, louver relief, periwinkle shadow lift | Verified (R4/R7) |
| `anime6r/painterly-foliage` | foliage | Normal-transferred three-stop lime-yellow → emerald → teal-cobalt ramp, LUT brush dabs, translucent rim | Verified (R4/R7) |
| `anime6r/stylized-ocean` | water | Turquoise-to-cerulean depth gradient, stylized seawall shore foam, shimmering LUT sun glints | Verified (R4/R7) |
| `anime6r/coastal-headland` | dielectric | Distant painterly hillside dabs softened into luminous cyan-azure aerial haze | Verified (R4/R7) |

*(Plus 15 original base materials from `001-ramen-onsen` and `002-wukong-blackwind-shrine` preserved intact.)*

### Battlefield 6 Urban Combat Ruins R7 (`src/materials/battlefield11r/` — 15 LookDev-Verified TSL Recipes, `VolumeNoiseLUT` + Q3 `photoreal-gritty` backed)
- `spalled-stucco-ochre`, `spalled-stucco-slate`, `exposed-concrete-core`, `concrete-coping-cap`, `exposed-brick-masonry`, `dusty-rubble-streetbed`, `rubble-concrete-chunk`, `rusted-rebar-steel`, `charred-vehicle-hull`, `weathered-corrugated-tin`, `tactical-sandbag-burlap`, `dark-interior-void`, `charred-timber-shutter`, `utility-cable-rubber`, `ember-coals-glow`.

---

## Promoted Asset Catalog (`src/assets/manifest.json` — 87 Total Promoted Assets)

### Black Myth: Wukong R7 (`src/assets/wukong7r/` — 17 Promoted Assets: 13 Shrine + 4 Wave 1 Hero Props)
- `wukong7r/keepersShrine` (`keepersShrine.ts`) — Carved wood/stone shrine pavilion with 76 roof 瓦当, alcove, Keeper idol, tattered silk
- `wukong7r/censerPlinth` (`bronzeCenser.ts`) — Hexagonal carved stone censer pedestal
- `wukong7r/bronzeCenser` (`bronzeCenser.ts`) — Hammered tripod bronze incense cauldron with ash bed & incense sticks
- `wukong7r/stoneLantern` (`stoneLantern.ts`) — Traditional pagoda stone lantern with glowing core
- `wukong7r/stoneStairway` (`stoneStairway.ts`) — 14-step mossy granite stairway + wet puddle terrace plaza
- `wukong7r/gnarledPine` (`gnarledPine.ts`) — Parametric gnarled mountain pine (8.5–12 m) with layered needle pads
- `wukong7r/bambooGrove` (`bambooGrove.ts`) — Parametric 15–16 culm bamboo grove (6–9 m) with segmented nodes & leaf clusters
- `wukong7r/mountainTerrain` (`mountainTerrain.ts`) — 120×120 m sculpted mountain gorge terrain
- `wukong7r/distantRidges` (`mountainTerrain.ts`) — 440 m multi-layer atmospheric background ridges
- `wukong7r/cliffBoulder` (`mountainTerrain.ts`) — Parametric displaced cliff boulders
- `wukong7r/offeringCup` (`offerings.ts`) — Glazed ceramic offering cup with ash & incense
- `wukong7r/incenseBundle` (`offerings.ts`) — Bound incense stick bundle wrapped in silk ribbon
- `wukong7r/stoneTablet` (`offerings.ts`) — Carved weathered stone memorial tablet
- `wukong7r/jingubang` (`jingubang.ts`) — `2.10 m` 如意金箍棒 (Ruyi Jingu Bang) with 3D coiled imperial dragons, 4 openwork flared arches per end, cupped lotus petals & seal-script forged shaft
- `wukong7r/windTamer` (`windTamer.ts`) — 定风珠 (Wind Tamer) 3-shell pierced antique silver filigree censer orb with equatorial bead clasp, Tang double-gimbal, animated glowing Wind Core & articulated silver chain
- `wukong7r/plantainFan` (`plantainFan.ts`) — 芭蕉扇 (Plantain Fan) waisted silver cloud-scroll frame, 2-tier lotus-pod throat with emerald cabochons, thin-film iridescent veined crystal leaf & wire-threaded jade/ivory charms
- `wukong7r/medicineGourd` (`medicineGourd.ts`) — 药师青花葫芦 (Medicine Sage Gourd) double-bulb cobalt gilt porcelain & carved ebony cloud-inlay gourd with hammered brass waist, 12-rib fluted pale-jade stopper & 3-strand braided crimson silk cord

### Wave 2 *Black Myth: Wukong* Biome Assets (`007`–`010` — 33 Promoted Modular Assets)
- **`src/assets/wukongThunderclap/` (13 promoted)**: `courtyardTerrain`, `alpineMountains`, `snowCourtyardWall`, `stoneTempleLantern`, `courtyardBronzeCenser`, `snowBoulder`, `mountainGatePortico`, `hangingBronzeLantern`, `lotusGuardianPedestal`, `mahaviraHall`, `sixTierPagoda`, `snowGnarledPine`, `frostedWinterTree`.
- **`src/assets/wukongTiger/` (8 promoted)**: `colossalBuddha`, `sandstoneCanyon`, `waterlineFigurines`, `guardianTigerStatue`, `cliffBodhisattva`, `gnarledDesertTree`, `templeBraziers`, `templeWineJars`.
- **`src/assets/wukongPurpleCloud/` (9 promoted)**: `heroAncientAutumnTree`, `hillsideAutumnTree`, `daoistPavilion`, `courtyardTerrain`, `daoistStoneLantern`, `bronzeIncenseBrazier`, `weatheredBoulder`, `dryStoneWall`, `timberBalustrade`.
- **`src/assets/wukongPagoda/` (3 promoted)**: `maniPagoda` (`45.2 m` carved bronze-jade Mani-Wheel Pagoda with openwork cloud-scroll arches, sutra drum & Vajra guardians), `chasmCliffs` (`125×56 m` fractured iron-red canyon chasm & snowy rim), `prisonWalkways` (cantilevered prison timber galleries, sky scaffolds, chains & woven lanterns).

### GTA 6 Vice Ocean Drive R7 (`src/assets/vice7r/` — 10 Promoted Assets)
- `vice7r/streetSection` (`streetSection.ts`) — Ocean Drive carriageway, wet puddles, lane markings, curbs, terrazzo sidewalks, Lummus Park lawn, beach & ocean
- `vice7r/artDecoHotel` (`artDecoHotel.ts`) — Parametric Streamline Moderne / Art Deco Miami Beach hotel with recessed lit storefronts, eyebrows, portholes, glass block & corner towers
- `vice7r/neonSign` (`neonSign.ts`) — Vertical pylon, blade & marquee neon signs with fluted housings and bent glass tubes
- `vice7r/classicConvertible` (`classicConvertible.ts`) — 1960s classic convertible & coupe with metallic clearcoat paint, chrome trim, interior, headlights & taillights
- `vice7r/cafeTerrace` (`cafeTerrace.ts`) — Sidewalk dining terrace with instanced bistro tables, chairs, candle lamps, umbrellas, planters & menu board
- `vice7r/palmTree` (`palmTree.ts`) — Parametric coconut & royal palms with curved ring-scarred trunks and breezy frond crowns
- `vice7r/streetLight` (`streetLight.ts`) — Ocean Drive Art Deco streetlight pole with luminaire & banner
- `vice7r/streetProps` (`streetProps.ts`) — Parking meters, yellow fire hydrant, news boxes, bollards, trash bins & sidewalk posters
- `vice7r/coralSeawall` (`coralSeawall.ts`) — 260 m chamfered Florida coral keystone seawall with beach openings
- `vice7r/skylineBackdrop` (`skylineBackdrop.ts`) — Tiered Miami Beach high-rise towers with lit window grids & aviation beacons

### Makoto Shinkai Coastal Anime R7 (`src/assets/anime6r/` — 8 Promoted Assets)
- `anime6r/coastalTerraceBuilding` (`coastalTerraceBuilding.ts`) — Multi-story stepped seaside concrete/plaster apartment & shop terraces with recessed dark-blue windows, sloped blue-slate awnings & drainage pipes
- `anime6r/seasideBoardwalk` (`seasideBoardwalk.ts`) — Elevated timber-plank waterfront promenade, weathered concrete seawall, stepped foreground terrace, feathered wet puddles & bollards
- `anime6r/metalRailing` (`metalRailing.ts`) — Crisp tubular steel seaside & balcony guardrails with mounting plates, stanchions & vertical balusters
- `anime6r/utilityPole` (`utilityPole.ts`) — Tapered coastal utility poles & soaring mast with crossarms, diagonal braces, porcelain insulators, transformers & catenary sagging wires
- `anime6r/acUnitAndProps` (`acUnitAndProps.ts`) — Outdoor AC condenser units with fan shrouds & louvers, steel terrace stairs & electrical meter cabinets
- `anime6r/painterlyFoliage` (`painterlyFoliage.ts`) — Normal-transferred volumetric leaf-puff canopies + instanced feathered painterly brush-tuft fringes
- `anime6r/distantCoastline` (`distantCoastline.ts`) — Sculpted curving bay headland, coastal forest bands & 58 terraced pitched-roof seaside village houses
- `anime6r/stylizedOcean` (`stylizedOcean.ts`) — Horizon-spanning turquoise-cerulean sea with shore-hugging wave foam ribbon

*(Plus 8 original `wukong/*` promoted assets from `002-wukong-blackwind-shrine` preserved intact.)*

### Battlefield 6 Urban Combat Ruins R7 (`src/assets/battlefield11r/` — 11 Promoted Modular Assets)
- `battlefield11r/rubbleStreetbed` (`streetAndRubble.ts`), `battlefield11r/rubbleDebrisField` (`streetAndRubble.ts`, 2,422 grounded rubble instances), `battlefield11r/foregroundCoverWall` (`coverWall.ts`), `battlefield11r/blastedCornerBlock` (`ruinedBuildings.ts`), `battlefield11r/sunlitRuinedBlock` (`ruinedBuildings.ts`), `battlefield11r/leftShadowFacade` (`ruinedBuildings.ts`), `battlefield11r/burningApartmentBlock` (`ruinedBuildings.ts`), `battlefield11r/distantRuinsPerimeter` (`ruinedBuildings.ts`), `battlefield11r/wreckedSedan` (`wreckedVehicle.ts`), `battlefield11r/concreteBarrierCluster` (`tacticalProps.ts`), `battlefield11r/streetlampUtilityLine` (`tacticalProps.ts`).

---

## Repository Layout

```text
ARCHITECTURE.md                     # Core Architecture Constitution v2.0 (2 × 2 Matrix + L0 · Tick DAG · Eval/FV axis)
AGENTS.md                           # Agent entry index & non-negotiable rules
docs/
├── EVAL-AND-VERIFICATION-V2.md     # E0–E3 × T1–T3 eval, STL catalog, FSM model checking, Step 06 router
├── archive/v1-static-2x2/          # Byte-exact frozen v1 ARCHITECTURE / README / AGENTS + ARCHIVE-NOTE.md
└── RESEARCH-LIBRECORSA-PIPELINE.md # Clean-room MIT automotive physics, GLB ingest & Stage 3 Blender SubD blueprint
src/
├── runtime/                        # Q1 · Pure universal 60 FPS WebGPU/WebGL2 functions
│   ├── VolumeNoiseLUT.ts
│   ├── StaticShadowBaker.ts
│   ├── StaticMergeProxy.ts
│   ├── AdaptivePostStack.ts
│   ├── DirtyPlanarReflector.ts
│   ├── surfaceNormals.ts           # Universal Mikkelsen bumpNormal, LOD/AA & curvature
│   ├── contactOcclusion.ts         # Universal CPU vertex contact-occlusion baker (bakeOcc)
│   └── index.ts
├── styles/                         # Q3 · Style-specific pure TSL & geometry operators
│   ├── photoreal-ornate/ops/       # Wukong (12 ops): microMineralGrit, crevicePatinaPolish, worldMossAccumulation, organicGrainStretch, reliefCavityGoldPolish, filigreeOpenworkRelief, iridescentMembrane, porcelainGlazeGilt, snowAccumulation, windErodedSandstone, autumnSubsurfaceFoliage, carvedScriptRelief
│   ├── photoreal-cinematic/ops/    # GTA 6: stuccoWaterStreak, bentTubeNeonGlow, metallicClearcoatPaint, wetAsphaltReflect
│   ├── anime-painterly/ops/        # Shinkai: PainterlyCloudSky, animeCelGradient, sunHalationRim, transferDomeNormals, diagonalWindowGlint
│   ├── photoreal-gritty/ops/       # Battlefield (4 ops): grittyMicroTextures, spalledConcreteRebar, rubbleDustAccumulation, battlefieldSmokeFireSky
│   └── index.ts
├── materials/
│   ├── manifest.json               # Q2 · 175 materials (160 LookDev-verified R7)
│   ├── wukong7r/                   # Q4 · 13 Wukong R7 scene + 27 Wave 1 Hero Prop TSL recipes (Q1 + Q3 backed)
│   ├── vice7r/                     # Q4 · 20 Vice R7 TSL recipes (Q1 + Q3 backed)
│   ├── anime6r/                    # Q4 · 12 Shinkai R7 TSL recipes (Q1 + Q3 backed)
│   ├── wukongThunderclap/          # Q4 · 17 New Thunderclap Temple Snow R7 TSL recipes
│   ├── wukongTiger/                # Q4 · 15 Crouching Tiger Temple Blood Pool R7 TSL recipes
│   ├── wukongPurpleCloud/          # Q4 · 17 Purple Cloud Mountain Autumn R7 TSL recipes
│   ├── wukongPagoda/               # Q4 · 12 Pagoda Realm Chasm R7 TSL recipes
│   ├── battlefield11r/             # Q4 · 15 Battlefield Urban Ruins R7 TSL recipes
│   └── hypercar12r/                # Q4 · 12 Automotive + Wet Circuit TSL recipes & 4-Style Switcher
├── assets/
│   ├── manifest.json               # Q2 · 106 promoted assets (incl. 18 MIT vehicles across 6 families)
│   ├── vehicles/                   # Q2/Q4 · 6-Family × 18-Vehicle L2 Catalog (manifest.json, contract/vehicleSchema.ts, catalog/, renders/)
│   ├── wukong7r/                   # Q4 · 17 promoted Wukong R7 modular & hero prop assets
│   ├── vice7r/                     # Q4 · 10 promoted Vice R7 modular assets
│   ├── anime6r/                    # Q4 · 8 promoted Shinkai R7 modular assets
│   ├── wukongThunderclap/          # Q4 · 13 promoted Thunderclap Snow modular assets
│   ├── wukongTiger/                # Q4 · 8 promoted Crouching Tiger Blood Pool modular assets
│   ├── wukongPurpleCloud/          # Q4 · 9 promoted Purple Cloud Autumn modular assets
│   ├── wukongPagoda/               # Q4 · 3 promoted Pagoda Realm monumental assemblies
│   ├── battlefield11r/             # Q4 · 11 promoted Battlefield Urban Ruins modular assets
│   └── hypercar12r/                # Q4 · StandardCarRig, Moyu GT-01 Apex, Ferrari 458 MIT & Race Circuit
├── design-system/
│   ├── styles/                     # Q4 · 4 Style Profiles + cross-style-transforms.json
│   ├── wukong-7r.json              # Wukong 004 tokens
│   ├── vice-7r.json                # Vice 005 tokens
│   ├── anime-6r.json               # Shinkai 006 tokens
│   ├── wukong-thunderclap.json     # Thunderclap 007 tokens
│   ├── wukong-tiger.json           # Tiger Blood Pool 008 tokens
│   ├── wukong-purple-cloud.json    # Purple Cloud Autumn 009 tokens
│   ├── wukong-pagoda.json          # Pagoda Realm 010 tokens
│   ├── battlefield-urban-ruins.json# Battlefield 011 tokens
│   ├── hypercar-track-lookdev.json # Hypercar 012 tokens
│   ├── lint-vice7r.ts
│   └── lint-anime6r.ts
└── scenes/
    ├── 001-ramen-onsen/            # Legacy v1 MVP (preserved)
    ├── 002-wukong-blackwind-shrine/# Legacy v1 MVP (preserved)
    ├── 004-wukong-shrine-7r/       # Wukong R7 scene, 60fps showcase, reports & key renders
    ├── 005-vice-ocean-drive-7r/    # Vice R7 scene, showcase, reports & key renders
    ├── 006-shinkai-coastal-anime/  # Shinkai R7 scene, showcase, reports & key renders
    ├── 007-wukong-thunderclap-snow/# Wave 2 Wukong R7: New Thunderclap Temple Snow
    ├── 008-wukong-tiger-blood-pool/# Wave 2 Wukong R7: Crouching Tiger Temple Blood Pool
    ├── 009-wukong-purple-cloud-autumn/# Wave 2 Wukong R7: Purple Cloud Mountain Autumn
    ├── 010-wukong-pagoda-realm/    # Wave 2 Wukong R7: Pagoda Realm Chasm
    ├── 011-battlefield-urban-ruins/# Battlefield 6 Photoreal-Gritty R7: Urban Combat Ruins
    ├── 012-hypercar-track-lookdev/ # Hypercar Track LookDev + Q1 6-DOF Physics + Moyu GT-01 Apex
    ├── 013-horizon-fleet-showroom/ # L4 Dual-Track 18-Car Horizon Festival Playable Showroom
    ├── 016-character-optics-lab/   # Q3 Character Optics Lab & Q1 CharacterRigSolver Calibration Bench
    ├── 017-wukong-great-sage-hero/ # Black Myth: Wukong Hero #1 Great Sage Armor · Destined One (Tier 1+2)
    ├── 018-wukong-combat-arena/    # v2 Dynamic Tick DAG proof: Wukong vs Stone Vanguard, formal verification report
    └── props/                      # Wave 1 360° Hero Prop museum showcases, gate reports & compare-ref-vs-3d renders
dist-site/
└── horizon-fleet/                  # L4 Dual-Track multi-asset local site (1.20 MB app + 18 lazy-loaded MIT GLBs)
dist-showcase/
├── showcase.html                   # Legacy v3 showcase
├── wukong-shrine-7r-60fps.html     # Standalone offline Wukong 004 R7 60fps HTML
├── vice-ocean-drive-7r.html        # Standalone offline Vice 005 R7 HTML
├── shinkai-coastal-anime-7r.html   # Standalone offline Shinkai 006 R7 HTML
├── wukong-thunderclap-snow-7r.html # Standalone offline Wukong 007 R7 HTML
├── wukong-tiger-blood-pool-7r.html # Standalone offline Wukong 008 R7 HTML
├── wukong-purple-cloud-autumn-7r.html # Standalone offline Wukong 009 R7 HTML
├── wukong-pagoda-realm-7r.html     # Standalone offline Wukong 010 R7 HTML
├── battlefield-urban-ruins-7r.html # Standalone offline Battlefield 011 R7 HTML
├── wukong-great-sage-hero-7r.html  # Standalone offline Black Myth: Wukong Great Sage Hero 017 R7 HTML
├── wukong-combat-arena-7r.html     # Standalone offline 018 Combat Arena (120 Hz SimulationKernel + live STL HUD)
├── prop-wukong-jingubang.html      # Standalone 360° Hero Prop: 如意金箍棒
├── prop-wukong-wind-tamer.html     # Standalone 360° Hero Prop: 定风珠
├── prop-wukong-plantain-fan.html   # Standalone 360° Hero Prop: 芭蕉扇
└── prop-wukong-medicine-gourd.html # Standalone 360° Hero Prop: 药师青花葫芦
```
