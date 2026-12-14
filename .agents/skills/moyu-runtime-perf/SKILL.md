---
name: moyu-runtime-perf
description: L1 Runtime Acceleration Core skill for moyu-threejs. Use when wiring src/runtime/ modules (VolumeNoiseLUT, StaticShadowBaker, StaticMergeProxy, AdaptivePostStack, DirtyPlanarReflector), running FPS ablations across WebGPU and WebGL2, optimizing frame times at 1280x720 and Retina 1440x900 @ DPR 2 with zero detail loss, or writing dynamic runtime code (physics, rigs, cameras) on the fixed-timestep 4-Domain Tick DAG with FSM, STL, and replay verification.
---

# `moyu-runtime-perf` — L1 / Q1 Universal Runtime Acceleration Core

Pure style-agnostic algorithmic, rendering, and simulation playbook for **Universal Runtime** (`src/runtime/`) and the **Dynamic 4-Domain Tick DAG** (see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) v3.0 §2.1 and §4). Compatible with both `WebGPURenderer` (`ShadowNode`, TSL) and `WebGL2`.

> **Core Invariants — Runtime Purity, Zero-Detail-Loss Law & Tick DAG Single-Writer Rule**
> 1. **Runtime Purity**: `src/runtime/` holds **only** cross-style universal functions (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `SimulationKernel`, plus the dynamic primitives `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `CharacterRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `detMath`). Style-specific craft primitives (such as `PainterlyCloudSky`) live in `src/styles/<style>/ops/`, never here.
> 2. **Zero-Detail-Loss Law**: NEVER truncate vertex buffers, reduce pine needle tufts, drop bamboo culms/foliage/props, flatten bevels, or disable shadows, planar reflections, or cinematic post to inflate FPS numbers. Every optimization must keep 100% of scene geometry and visual features intact and prove parity via pixel-diff (`mean |ΔRGB|`).
> 3. **Tick DAG Single-Writer Rule**: every dynamic solver belongs to exactly one domain (① Control FSM, ② Physics, ③ Motion/IK/PBD, ④ Camera) and writes only that domain's state, on the fixed kernel tick. Rendering code reads α-interpolated snapshots and writes nothing back (§4).

---

## 1. Exact L1 Runtime APIs (`src/runtime/index.ts`)

Always import from `@/runtime` (or `src/runtime/index.ts`). Do not duplicate these utilities inside `src/scenes/`.

### 1.1 `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`)
- **Why**: Per-pixel multi-octave 3D Perlin + 27-cell Worley ALU loops caused **175 ms/frame on WebGL2** and **27 ms/frame on WebGPU** at `2880×1800` in early R7 benchmarks. `VolumeNoiseLUT` bakes two seamless `64×64×64` RGBA8 `Data3DTexture` volumes at startup (~2 MB VRAM, `<80 ms` CPU bake; measured 42–63 ms) and replaces ALU loops with 1–2 hardware trilinear `texture3D()` lookups while preserving true world-space solid noise.
- **Exact Exports**:
  - `VolumeNoiseLUT` (`VolumeNoiseLUT.get()`, `VolumeNoiseLUT.dispose()`, `.noise(p)`, `.fbm(p, octaves)`, `.warpVec3(p)`, `.cellEdge(p)`, `.cellDist(p)`)
  - `getVolumeNoiseLUT(): VolumeNoiseLUTBundle` → `{ fbmTex, worleyTex, bakeMs, resolution, noisePeriod, worleyPeriod }` (`resolution = 64`, `noisePeriod = 8`, `worleyPeriod = 4`)
  - `lutNoise(p)` — 1-oct seamless 3D Perlin (matches `mx_noise_float`)
  - `lutFbm(p, octaves = 3)` — 1/2/3/4-oct seamless 3D FBM (1 fetch for 1–3 oct, 2 fetches for 4 oct)
  - `lutWarpVec3(p)` — 3D domain-warp vector in 2 fetches
  - `lutCellEdge(p)` — `sqrt(F2) - sqrt(F1)` Worley crack distance (1 fetch, nonlinear `sqrt` encoded for crisp cracks)
  - `lutCellDist(p)` — Worley `F1` distance (1 fetch, matches `mx_worley_noise_float`)
- **Rule**: Pre-warm with `getVolumeNoiseLUT()` at startup (record `bakeMs` in showcase telemetry) and use `lut*` helpers in every R4 material recipe (`src/materials/vice7r/recipes.ts`, `src/materials/anime6r/recipes.ts`, `src/materials/battlefield11r/recipes.ts`).

### 1.2 `StaticShadowBaker` (`src/runtime/StaticShadowBaker.ts`)
- **Why**: Static shadow-casting lights re-rendered 7–13 shadow passes every frame (`1.23M`–`6.1M` wasted shadow triangles/frame). Freezing them yields **0 shadow passes/frame** in steady state with **0% visual loss**.
- **Exact Exports**:
  - `StaticShadowBaker`, `createStaticShadowBaker(scene, opts?)`
  - `StaticShadowBakerOptions`: `{ layerForLight?: (light) => number | readonly number[] | undefined; includeLight?: (light) => boolean }`
  - `StaticShadowBakerHandle`: `{ lights, rebakeAll(), rebakeKey(), rebakeWhere(predicate) }`
- **Usage Pattern**:
  - Sets `light.shadow.autoUpdate = false; light.shadow.needsUpdate = true;` on all matching `castShadow` directional/point/spot lights.
  - Use `layerForLight` to restrict casters per light (e.g., `sunCaster` vs `spotCaster` in `src/scenes/005-vice-ocean-drive-7r/optimize.ts`; excluding non-occluding roof meshes from interior point lights).
  - Always call `shadows.rebakeKey()` (or `rebakeAll()`) whenever a lighting/time-of-day preset switches (e.g., Twilight ↔ Dawn Mist).

### 1.3 `StaticMergeProxy` (`src/runtime/StaticMergeProxy.ts`)
- **Why**: Merges hundreds of static meshes into minimal draw calls **non-destructively** — leaving the original tagged scene graph completely untouched so inventory, contact, clipping, and anchor gates keep reading real objects.
- **Exact Exports**:
  - `StaticMergeProxy`, `buildStaticMergeProxy(source, opts?)`, `enableCameraLayers(camera, layers)`
  - `StaticMergeProxyOptions`: `{ getCategory?, getLayerMask?, getChunkKey?, shouldSkip?, assetLocalAttribute = 'assetLocal', keepAttributes = ['position', 'normal', 'uv'] }`
  - `StaticMergeProxyStats`: `{ sourceDrawables, sourceTriangles, proxyDrawables, proxyTriangles, merged: { meshes, into }, kept: { instanced, sprites }, categories, bounds: { source, proxy } }`
- **Critical Details**:
  - Bins static meshes by `(material.id, castShadow, receiveShadow, layerMask, renderOrder, chunkKey)` and keeps `InstancedMesh` and `Sprite` intact.
  - **Spatial Chunking (`getChunkKey`)**: Always chunk large scenes (e.g., 20–30 m cells) so frustum culling still works! Merging all pines/buildings into one global mesh prevents shadow/reflector/main frustum culling and *increases* rendered triangles.
  - **Local-Space Shaders**: Flag materials that need pre-merge object coordinates (e.g., tire treads, palm breeze) with `material.userData.assetLocal = true`; `StaticMergeProxy` automatically copies pre-merge positions into `assetLocalAttribute` (`'assetLocal'`) before applying `matrixWorld`.
  - **Lossless Gate Check**: Assert `stats.sourceTriangles === stats.proxyTriangles` and `stats.bounds.source` equals `stats.bounds.proxy`.

### 1.4 `AdaptivePostStack` (`src/runtime/AdaptivePostStack.ts`)
- **Why**: Full-resolution 16-sample GTAO + 5-mip bloom at `2880×1800` costs ~25 ms/frame. Running half-res GTAO (`0.5×`, 8 samples) + scaled selective emissive bloom (`0.35×`) + full-res SMAA keeps full cinematic fidelity at a fraction of the fillrate.
- **Exact Exports**:
  - `AdaptivePostStack`, `createAdaptivePostStack(renderer, scene, camera, opts?)`
  - Quality/DPR helpers: `QualityPreset` (`'native' | 'balanced' | 'perf'`), `QUALITY_PRESET_ORDER`, `QUALITY_PRESET_LABELS`, `QUALITY_DPR_CAPS` (`native: 2, balanced: 1.5, perf: 1`), `effectiveDprForQuality(mode, hostDpr?)`, `nextQualityPreset(current)`
  - Options (`AdaptivePostStackOptions`):
    - `ao`: `{ enabled, resolutionScale: 0.5, samples: 8, radius, strength, thickness, scale, litOnly }` (`litOnly: true` keeps emissive neons/lanterns un-darkened by AO)
    - `bloom`: `{ enabled, resolutionScale: 0.35, strength, radius, threshold }` (driven strictly by MRT `emissive` buffer, not full color)
    - `grade`: `{ shadowTint, highlightTint, mode: 'multiply' | 'weighted', amount, shadowBoost, highlightBoost, lumaRange, saturation, contrast }`
    - `vignette`: `{ strength, shape: 'radial' | 'widescreen', inner, outer, scale }`
    - `aa`: `'smaa' | 'fxaa' | 'none'` (keep `'smaa'` by default — measured only ~0.3–0.4 ms slower than FXAA at `2880×1800`)
    - `toggleMode`: `'bypass' | 'blend'` (`'bypass'` drops post cost to 0 when disabled; `'blend'` smoothly mixes via uniform)
  - Handle (`AdaptivePostStackHandle`): `{ enabled, stages, setEnabled(on), render() }`

### 1.5 `DirtyPlanarReflector` (`src/runtime/DirtyPlanarReflector.ts`)
- **Why**: Static planar puddle/road reflections waste 35–100+ draw calls/frame when the camera is stationary, and embedding one `ReflectorNode` across >1 material causes **WebGL2 feedback loops**.
- **Exact Exports**:
  - `attachDirtyPlanarReflector(mirror: ReflectorNode, opts?)` → `DirtyReflectorHandle` (`invalidate()`, `passesRendered`) — use when a **single** material samples a direct TSL `ReflectorNode`.
  - `DirtyPlanarReflector` class (`new DirtyPlanarReflector(camera, opts?)`) — use for **multi-receiver** wet surfaces (e.g., Vice wet asphalt + road paint + sidewalks in `src/scenes/005-vice-ocean-drive-7r/reflector.ts`, Shinkai boardwalk puddles in `src/scenes/006-shinkai-coastal-anime/reflector.ts`). Receivers sample `reflector.texture` via plain texture nodes; `collectReceivers(root)` finds materials with `userData.reflective` and hides them during `update(renderer, scene, camera)` so `stats.receiverDrawsInPass === 0`.
  - Options: `{ planeY = 0, resolutionScale = 0.5, dirtyCache = true, idleRefreshFrames = 0, motionStride = 1, skyDomeName? }` (use `resolutionScale: 0.35` for rough/streaked wet stone or asphalt, and set virtual camera layers to exclude tiny clutter/palms if A/B pixel diff is 0).
  - Always call `reflector.invalidate()` on mood/lighting switches and preset jumps.

### 1.6 `surfaceNormals` (`src/runtime/surfaceNormals.ts`)
- **Why**: Duplicating Mikkelsen surface-gradient bump and screen-space LOD/curvature derivatives across every material pack invites subtle normal-sign or derivative bugs. `surfaceNormals.ts` locks the universal math once in Q1.
- **Exact Exports**:
  - `bumpNormal(h, strength = 1)` — single-height Mikkelsen (2010) view-space normal perturbation from a world-unit scalar height field
  - `pixelSize()`, `lod(freq)`, `aaFactor(freq, cutoff = 0.7)` — screen-space world pixel footprint & distance anti-aliasing fades
  - `surfaceCurvature()` (signed mean curvature), `unsignedCurvature()` (unsigned edge bevel curvature)

### 1.7 `contactOcclusion` (`src/runtime/contactOcclusion.ts`) & `autoContactOcclusion` (`src/runtime/autoContactOcclusion.ts`)
- **Why**: Baking contact grime and terrain skirts into vertex `aOcc` / `aAutoOcc` once on the CPU grounds props, stairs, boulders, and trunks with 0 per-frame GPU ray cost.
- **Exact Exports**:
  - `ensureContactOcclusion(geometry)`, `bakeOcc(mesh, fn)`, `contactOccNode()`
  - `bakeAutoContactOcclusion(root, opts?)` (`{ refineContactSeams: true }` performs camera-invariant 3D world-space seam refinement + `aAutoOcc` baking), `autoContactAoNode()`

### 1.8 `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`) & `CouplingPostStack` (`src/runtime/CouplingPostStack.ts`)
- **Why**: Eliminates plastic cutout intersections, achromatic black seam moats, and grazing highlight half-res sparkles across both Photoreal and Anime tracks while staying shift-invariant and `>= 60 FPS` at Native Retina (`2.0×`).
- **Exact Exports**:
  - `buildWorldCouplingField`, `sampleWorldCouplingField`, `applyPhotorealMatterCoupling`, `applyAnimeWatercolorCoupling`, `wireMaterialToWorldCouplingField`, `bakeInstanceVariationAttribute`, `computeTwoBodyColoredContactAO`, `ContactCouplingMode` (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`), Tri-Zone Ground RVT (`groundIntrinsicAlbedoField`, `groundNormalAndBleedField`, `propDownwardBleedField`).
  - `CouplingPostStack`, `createCouplingPostStack`, `createCouplingRenderBeauty` (SSGI/SSR/godrays/lens optics + anime Kuwahara/watercolor/light-wrap with Karis highlight clamp).

*(Note: `PainterlyCloudSky` is a style-specific Q3 operator and lives at `src/styles/anime-painterly/ops/PainterlyCloudSky.ts`, powered by Q1 `VolumeNoiseLUT`.)*

---

## 2. Mandatory Ablation Protocol (Before Any Optimization)

Never guess bottlenecks. Before changing code, isolate every subsystem on the target scene via query flags (`?abl=...` or `?stage=...`) and measure **median frame time (`ms/f`) and FPS** at **BOTH** resolutions and **BOTH** backends:

- **Resolutions**:
  1. `1280×720 @ DPR 1` (`0.92 M` pixels)
  2. Native Retina `1440×900 @ DPR 2` (`2880×1800` = `5.18 M` pixels)
- **Backends**: WebGPU (default) AND WebGL2 (`?backend=webgl`), with uncapped VSync (`--disable-gpu-vsync --disable-frame-rate-limit`).

| Ablation Flag | Subsystem Isolated | What the Delta Tells You |
|---|---|---|
| `baseline` | Everything ON | Starting frame budget (`ms/f`), draws, triangles. |
| `noshadow` | All shadows OFF | Total shadow pass cost. |
| `freeze` | `StaticShadowBaker` ON | Confirms single-bake recovers ~100% of `noshadow` savings with 0 visual loss. |
| `noreflect` | Planar mirror OFF | Reflection pass draw/tri/ms cost. |
| `nopost` | `AdaptivePostStack` bypassed | Total GTAO + Bloom + Grade + AA cost. |
| `flat` | Replace procedural TSL with flat `MeshStandardNodeMaterial` | Per-pixel shader ALU cost (reveals un-LUT'd 3D noise spikes immediately!). |
| `freeze,noreflect,nopost,flat` | Pure geometry + lighting + fog floor | True rasterization floor (proving geometry is rarely the bottleneck when un-LUT'd shader ALU dominates). |

---

## 3. Verification & Pixel Parity Gate

Every performance pass must be proven before committing:

1. **Zero Geometry Loss**: Verify `StaticMergeProxy` reports `proxyTriangles === sourceTriangles` and matching world AABB `bounds.source` vs `bounds.proxy`.
2. **Pixel-Diff Parity**: Compare unmodified reference renders against optimized renders across Hero, Closeup, Top45, and alternate mood views:
   - Pure proxy/shadow/reflector pass (same shader math): `mean |ΔRGB| <= 0.002`, changed pixels `<= 0.1%`.
   - With `VolumeNoiseLUT` seed swap + live showcase motion: `mean |ΔRGB| <= 0.022` (`~5.5 / 255`), with side-by-side visual inspection confirming shadows, reflections, foliage density, and post halos are preserved.
3. **Reflector & Shadow Telemetry**:
   - Stationary camera: `rpIdleDelta === 0` reflection passes, `0` shadow passes/frame.
   - Orbit drag: `rpDragDelta > 0` (live reflection updates with zero lag).
   - Multi-receiver reflector: `stats.receiverDrawsInPass === 0`.
4. **DPR Honesty**: Default showcase preset is **always `native` (`2.0×`)** via `effectiveDprForQuality('native')` — never silently clamp `devicePixelRatio` to `1.0` to fake 60 FPS. Expose `Balanced (1.5×)` and `Performance (1.0×)` transparently in the HUD.

---

## 4. Dynamic Runtime — Fixed-Timestep Tick DAG & Formal Verification

Applies to every module that changes state over time: `SimulationKernel`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, and `CharacterRigSolver` (see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §4).

### 4.1 Kernel vs presentation
- Simulation runs on a fixed `dt` (`120–480 Hz`; default `240 Hz`; Domain ② may substep, as `VehiclePhysics6DOF` does at `240 Hz × 2`). Presentation runs at display rate and draws `lerp/slerp(prev, curr, α)` with `α = accumulator / dt`.
- Inside a tick: no `Date.now()`, `performance.now()`, or `Math.random()`; fixed iteration order by stable ID; inputs only from the recorded per-tick command queue; zero allocation; no engine-specific transcendental functions where cross-engine bit-exactness is required.

### 4.2 Domain ownership

| Domain | Shipped module(s) | Writes | Must never write |
|---|---|---|---|
| ① Control & Action FSM | (FSM logic inside `ArticulatedRigSolver` panel/Drive-Mode states; scene stance logic) | FSM state, timers, cooldowns, locks, intents | world coordinates, velocities, bones, camera |
| ② Physics & World Laws | `VehiclePhysics6DOF` (publishes via `syncVehicleTelemetryFrom6DOF` into `VehicleTelemetry`) | rigid-body pose/velocity, contacts, joint impulses, sleep flags | FSM state, bones, camera |
| ③ Motion / IK / Secondary PBD | `ArticulatedRigSolver`, `CharacterRigSolver` | bone poses, IK solutions, PBD chains (`cape`, `plume`, `hair`, `sash`) | rigid bodies (request via ① next tick), FSM state, camera |
| ④ Camera & Temporal Presentation | (scene orbit cameras today; Domain ④ rig when the kernel ships) | camera rig state (arm, yaw/pitch, framing, damper velocities) | any simulation state |

Backward influence (for example "foot planted") reaches ① on the **next** tick through `observations[n-1]`. Dynamic verification modules live in `eval/dynamic/` (`eval/dynamic/fsmModelChecker.ts`, `eval/dynamic/stlMonitor.ts`, `eval/dynamic/signals.ts`).

### 4.3 Formal verification gate (dynamic entities, R5+)
1. **Offline FSM model checking**: deadlock-free, all states reachable, mutex invariants, every interrupt releases its locks, cooldown liveness, idle holds no locks. Shortest counterexample on failure.
2. **STL robustness monitors** on per-tick kernel traces: `ρ ≥ 0` for every active rule — Domain ② (`zero_tunneling`, `max_penetration_2mm`, `joint_dislocation_1mm`, `energy_non_divergence`, `stack_sleep_convergence`, `bit_exact_determinism`), Domain ③ (`foot_skating_bound`, `ground_and_self_penetration_zero`, `com_support_balance`, `joint_rom_and_volume_preservation`, `hand_object_grip_closure`, `motion_jerk_bound`), Domain ④ (`camera_wall_clearance_znear`, `target_los_visibility`, `occlusion_recovery_300ms`, `camera_angular_jerk_bound`, `temporal_flip_stability`). Compute derivatives on kernel states with a Savitzky–Golay filter, never on interpolated poses.
3. **Bit-exact replay**: same seed + same input queue → identical per-tick state hash across two runs and across WebGPU / WebGL2. The first divergent state block names the owning domain.

A violated rule routes to the domain that owns its signal. Never fix a Domain ② violation by clamping from ③ or from presentation, and never fix a ④ violation by moving simulation state.

---

## Reference Implementations

- Runtime exports: `src/runtime/index.ts`
- Vice R7 proxy, shadow policy & multi-receiver reflector: `src/scenes/005-vice-ocean-drive-7r/optimize.ts`, `src/scenes/005-vice-ocean-drive-7r/reflector.ts`, `src/scenes/005-vice-ocean-drive-7r/post.ts`
- Shinkai Anime R7 proxy & post: `src/scenes/006-shinkai-coastal-anime/optimize.ts`, `src/scenes/006-shinkai-coastal-anime/reflector.ts`, `src/scenes/006-shinkai-coastal-anime/post.ts`
- Battlefield Ruins R7 proxy & post: `src/scenes/011-battlefield-urban-ruins/optimize.ts`, `src/scenes/011-battlefield-urban-ruins/post.ts`
