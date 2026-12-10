---
name: moyu-runtime-perf
description: L1 Runtime Acceleration Core skill for moyu-threejs. Use when wiring src/runtime/ modules (VolumeNoiseLUT, StaticShadowBaker, StaticMergeProxy, AdaptivePostStack, DirtyPlanarReflector), running FPS ablations across WebGPU and WebGL2, or optimizing frame times at 1280x720 and Retina 1440x900 @ DPR 2 with zero detail loss.
---

# `moyu-runtime-perf` — L1 / Q1 Universal Runtime Acceleration Core

Pure style-agnostic algorithmic and rendering-layer optimization playbook for **Q1 · Universal Functions** (`src/runtime/`, see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md)). Compatible with both `WebGPURenderer` (`ShadowNode`, TSL) and `WebGL2`.

> **Core Invariants — Q1 Purity & Zero-Detail-Loss Law**
> 1. **Q1 Purity**: `src/runtime/` holds **only** cross-style universal functions (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`). Style-specific craft primitives (such as `PainterlyCloudSky`) live in **Q3** (`src/styles/<style>/ops/`), never here.
> 2. **Zero-Detail-Loss Law**: NEVER truncate vertex buffers, reduce pine needle tufts, drop bamboo culms/foliage/props, flatten bevels, or disable shadows, planar reflections, or cinematic post to inflate FPS numbers. Every optimization must keep 100% of scene geometry and visual features intact and prove parity via pixel-diff (`mean |ΔRGB|`).

---

## 1. Exact L1 Runtime APIs (`src/runtime/index.ts`)

Always import from `@/runtime` (or `src/runtime/index.ts`). Do not duplicate these utilities inside `src/scenes/`.

### 1.1 `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`)
- **Why**: Per-pixel multi-octave 3D Perlin + 27-cell Worley ALU loops caused **175 ms/frame on WebGL2** and **27 ms/frame on WebGPU** at `2880×1800` in `004-wukong-shrine-7r`. `VolumeNoiseLUT` bakes two seamless `64×64×64` RGBA8 `Data3DTexture` volumes at startup (~2 MB VRAM, `<80 ms` CPU bake; measured 42–63 ms) and replaces ALU loops with 1–2 hardware trilinear `texture3D()` lookups while preserving true world-space solid noise.
- **Exact Exports**:
  - `VolumeNoiseLUT` (`VolumeNoiseLUT.get()`, `VolumeNoiseLUT.dispose()`, `.noise(p)`, `.fbm(p, octaves)`, `.warpVec3(p)`, `.cellEdge(p)`, `.cellDist(p)`)
  - `getVolumeNoiseLUT(): VolumeNoiseLUTBundle` → `{ fbmTex, worleyTex, bakeMs, resolution, noisePeriod, worleyPeriod }` (`resolution = 64`, `noisePeriod = 8`, `worleyPeriod = 4`)
  - `lutNoise(p)` — 1-oct seamless 3D Perlin (matches `mx_noise_float`)
  - `lutFbm(p, octaves = 3)` — 1/2/3/4-oct seamless 3D FBM (1 fetch for 1–3 oct, 2 fetches for 4 oct)
  - `lutWarpVec3(p)` — 3D domain-warp vector in 2 fetches
  - `lutCellEdge(p)` — `sqrt(F2) - sqrt(F1)` Worley crack distance (1 fetch, nonlinear `sqrt` encoded for crisp cracks)
  - `lutCellDist(p)` — Worley `F1` distance (1 fetch, matches `mx_worley_noise_float`)
- **Rule**: Pre-warm with `getVolumeNoiseLUT()` at startup (record `bakeMs` in showcase telemetry) and use `lut*` helpers in every R4 material recipe (`src/materials/wukong7r/recipes-60fps.ts`, `src/materials/vice7r/recipes.ts`).

### 1.2 `StaticShadowBaker` (`src/runtime/StaticShadowBaker.ts`)
- **Why**: Static shadow-casting lights re-rendered 7–13 shadow passes every frame (`1.23M`–`6.1M` wasted shadow triangles/frame). Freezing them yields **0 shadow passes/frame** in steady state with **0% visual loss**.
- **Exact Exports**:
  - `StaticShadowBaker`, `createStaticShadowBaker(scene, opts?)`
  - `StaticShadowBakerOptions`: `{ layerForLight?: (light) => number | readonly number[] | undefined; includeLight?: (light) => boolean }`
  - `StaticShadowBakerHandle`: `{ lights, rebakeAll(), rebakeKey(), rebakeWhere(predicate) }`
- **Usage Pattern**:
  - Sets `light.shadow.autoUpdate = false; light.shadow.needsUpdate = true;` on all matching `castShadow` directional/point/spot lights.
  - Use `layerForLight` to restrict casters per light (e.g., `sunCaster` vs `spotCaster` in `src/scenes/005-vice-ocean-drive-7r/optimize.ts`; excluding non-occluding roof meshes from interior alcove point lights in `004-wukong-shrine-7r`).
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
  - `attachDirtyPlanarReflector(mirror: ReflectorNode, opts?)` → `DirtyReflectorHandle` (`invalidate()`, `passesRendered`) — use when a **single** material samples a direct TSL `ReflectorNode` (e.g., Wukong terrace puddles in `src/scenes/004-wukong-shrine-7r/r7/integrate-60fps.ts`).
  - `DirtyPlanarReflector` class (`new DirtyPlanarReflector(camera, opts?)`) — use for **multi-receiver** wet surfaces (e.g., Vice wet asphalt + road paint + sidewalks in `src/scenes/005-vice-ocean-drive-7r/reflector.ts`, Shinkai boardwalk puddles in `src/scenes/006-shinkai-coastal-anime/reflector.ts`). Receivers sample `reflector.texture` via plain texture nodes; `collectReceivers(root)` finds materials with `userData.reflective` and hides them during `update(renderer, scene, camera)` so `stats.receiverDrawsInPass === 0`.
  - Options: `{ planeY = 0, resolutionScale = 0.5, dirtyCache = true, idleRefreshFrames = 0, motionStride = 1, skyDomeName? }` (use `resolutionScale: 0.35` for rough/streaked wet stone or asphalt, and set virtual camera layers to exclude tiny clutter/palms if A/B pixel diff is 0).
  - Always call `reflector.invalidate()` on mood/lighting switches and preset jumps.

### 1.6 `surfaceNormals` (`src/runtime/surfaceNormals.ts`)
- **Why**: Duplicating Mikkelsen surface-gradient bump and screen-space LOD/curvature derivatives across every material pack invites subtle normal-sign or derivative bugs. `surfaceNormals.ts` locks the universal math once in Q1.
- **Exact Exports**:
  - `bumpNormal(h, strength = 1)` — single-height Mikkelsen (2010) view-space normal perturbation from a world-unit scalar height field
  - `pixelSize()`, `lod(freq)`, `aaFactor(freq, cutoff = 0.7)` — screen-space world pixel footprint & distance anti-aliasing fades
  - `surfaceCurvature()` (signed mean curvature), `unsignedCurvature()` (unsigned edge bevel curvature)

### 1.7 `contactOcclusion` (`src/runtime/contactOcclusion.ts`)
- **Why**: Baking contact grime and terrain skirts into vertex `aOcc` once on the CPU grounds props, stairs, boulders, and trunks with 0 per-frame GPU ray cost.
- **Exact Exports**:
  - `ensureContactOcclusion(geometry)`, `bakeOcc(mesh, fn)`, `contactOccNode()`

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
| `freeze,noreflect,nopost,flat` | Pure geometry + lighting + fog floor | True rasterization floor (in Wukong R7: **4.8 ms / 208 FPS WebGPU** for all 839K main tris — proving geometry was NOT the bottleneck!). |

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

## Reference Implementations

- Runtime exports: `src/runtime/index.ts`
- Wukong R7 60 FPS integration & post: `src/scenes/004-wukong-shrine-7r/r7/integrate-60fps.ts`, `src/scenes/004-wukong-shrine-7r/r7/post-60fps.ts`, `src/scenes/004-wukong-shrine-7r/r7/perf-60fps-report.md`
- Vice R7 proxy, shadow policy & multi-receiver reflector: `src/scenes/005-vice-ocean-drive-7r/optimize.ts`, `src/scenes/005-vice-ocean-drive-7r/reflector.ts`, `src/scenes/005-vice-ocean-drive-7r/post.ts`
