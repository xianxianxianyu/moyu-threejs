# Gate 6 — Zero-Detail-Loss Perf, Offline HTML Ship & Promotion

> Active Quadrants: **Q1** (`StaticMergeProxy`, `StaticShadowBaker`, `AdaptivePostStack`, `DirtyPlanarReflector`, `BakedContactShadow`, `CouplingPostStack`, `VolumeNoiseLUT`) · **Q2** (`scripts/verify-showcase.ts`, `scripts/promote.ts`) · **Q4** (Showcase Entrypoints & Manifests)
> Return to master router: [`SKILL.md`](../SKILL.md)

Ship every showcase as a **zero-network, single-file offline HTML bundle** verified directly over `file://` on both **WebGPU** and **WebGL2** at Native Retina (`2.0×`) with zero detail loss.

---

## 1. Zero-Detail-Loss Q1 Acceleration Stack (`src/runtime/index.ts`)

Never truncate vertex buffers, drop foliage/props, flatten bevels, or disable shadows, reflections, or post to hit FPS. Use these Q1 primitives:

1. **`StaticShadowBaker`** (`src/runtime/StaticShadowBaker.ts`):
   - `createStaticShadowBaker(scene, { layerForLight?, includeLight? })` → `{ lights, rebakeAll(), rebakeKey(), rebakeWhere(predicate) }`.
   - Sets `light.shadow.autoUpdate = false; light.shadow.needsUpdate = true;` yielding `0` shadow passes/frame in steady state. Always call `shadows.rebakeKey()` / `rebakeAll()` on mood or lighting switches.
2. **`StaticMergeProxy`** (`src/runtime/StaticMergeProxy.ts`):
   - `buildStaticMergeProxy(source, { getCategory?, getLayerMask?, getChunkKey?, shouldSkip?, assetLocalAttribute = 'assetLocal', keepAttributes = ['position', 'normal', 'uv'] })`, `enableCameraLayers(camera, layers)`.
   - Non-destructive: keeps the tagged source scene graph intact for verification gates and preserves `InstancedMesh` and `Sprite`.
   - **Always chunk spatially (`getChunkKey`, e.g., 20–30 m cells)** so frustum culling still works.
   - Materials needing local pre-merge coordinates declare `material.userData.assetLocal = true` and read `attribute('assetLocal', 'vec3')`.
   - **Lossless invariant**: assert `stats.sourceTriangles === stats.proxyTriangles` and matching `bounds.source` / `bounds.proxy`.
3. **`AdaptivePostStack`** (`src/runtime/AdaptivePostStack.ts`):
   - `createAdaptivePostStack(renderer, scene, camera, opts?)` → `{ enabled, stages, setEnabled(on), render() }`.
   - Single-MRT (`output`, `normalView`, `emissive`): `0.5×` GTAO (8 samples, `litOnly: true`), `0.35×` selective emissive bloom, split-tone grade, AgX, vignette, full-res SMAA (`toggleMode: 'bypass' | 'blend'`).
   - Transparent Quality/DPR helpers: `QualityPreset` (`'native' | 'balanced' | 'perf'`), `QUALITY_PRESET_ORDER`, `QUALITY_PRESET_LABELS`, `QUALITY_DPR_CAPS` (`native: 2, balanced: 1.5, perf: 1`), `effectiveDprForQuality(mode, hostDpr?)`, `nextQualityPreset(current)`.
   - **DPR Honesty**: Default is **always `'native'` (`2.0×`)** — never silently clamp DPR below `2.0×`!
4. **`DirtyPlanarReflector`** (`src/runtime/DirtyPlanarReflector.ts`):
   - Single material: `attachDirtyPlanarReflector(mirror, opts?)` → `{ invalidate(), passesRendered }`.
   - Multi-receiver wet mirrors (avoids WebGL2 feedback loops): `new DirtyPlanarReflector(camera, { planeY = 0, resolutionScale = 0.5, dirtyCache = true, idleRefreshFrames = 0, motionStride = 1, skyDomeName? })`. Tag receivers `material.userData.reflective = true`; `collectReceivers(root)` hides them during mirror pass so `stats.receiverDrawsInPass === 0`.
   - Always call `reflector.invalidate()` on mood switches and camera jumps.
5. **`BakedContactShadow`** (`src/runtime/BakedContactShadow.ts`):
   - Physical vehicle ground contact AO plane + steering-aware 4-tire contact pockets with live `updateFromTelemetry()`.

---

## 2. Mandatory Ablation Protocol & Pixel-Diff Parity

Before optimizing, isolate subsystems via `?abl=...` at **both** resolutions (`1280×720 @ DPR 1` and Native Retina `1440×900 @ DPR 2` = `2880×1800`) and **both** backends (WebGPU and WebGL2, uncapped VSync):

| Ablation Flag | Subsystem Isolated | Diagnostic Meaning |
|---|---|---|
| `baseline` | Everything ON | Starting median `ms/f`, FPS, draws, triangles. |
| `noshadow` | All shadows OFF | Total shadow pass cost. |
| `freeze` | `StaticShadowBaker` ON | Proves single-bake recovers ~100% of `noshadow` savings with `0` visual loss. |
| `noreflect` | Planar mirror OFF | Reflection pass draw/tri/ms cost. |
| `nopost` | `AdaptivePostStack` bypassed | Total GTAO + Bloom + Grade + AA cost. |
| `flat` | Flat `MeshStandardNodeMaterial` | Per-pixel shader ALU cost (exposes un-LUT'd 3D noise immediately). |
| `freeze,noreflect,nopost,flat` | Pure rasterization floor | True geometry baseline. |

**Parity Checks**:
- Pure proxy/shadow/reflector pass (same shader math): `mean |ΔRGB| <= 0.002`, changed pixels `<= 0.1%`.
- With `VolumeNoiseLUT` seed swap + live motion: `mean |ΔRGB| <= 0.022` (`~5.5 / 255`).
- Stationary camera: `rpIdleDelta === 0`, `0` shadow passes/frame; orbit drag: `rpDragDelta > 0`; multi-receiver: `stats.receiverDrawsInPass === 0`.

---

## 3. Vite 8 / Rolldown Single-File Config & Dual-Track Site

Follow `vite.vice-7r-showcase.config.ts`, `vite.anime-6r-showcase.config.ts`, and `vite.config.koenji-golden-photoreal.ts` verbatim:

```ts
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: 'dist-showcase',
    emptyOutDir: false, // CRITICAL: preserves sibling showcases in dist-showcase/
    target: 'esnext',
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: Infinity,
    rolldownOptions: {
      input: '<scene-showcase.html>',
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
```

- **Hard rules**: Keep `emptyOutDir: false`, use `rolldownOptions.output.codeSplitting: false` (never deprecated `rollupOptions.output.inlineDynamicImports`), inline 100% of assets (`0` external fonts/CDNs/HDRIs), and wire `build:showcase:<id>` + `build:showcases` in `package.json`.
- For large lazy-loaded multi-asset catalogs (like the 18-car Horizon Fleet Showroom in `dist-site/horizon-fleet/`), follow `vite.horizon-fleet-site.config.ts` and verify with `npm run verify:horizon-fleet` (`scripts/verify-horizon-fleet.ts`).

---

## 4. Showcase HUD & `window.__SHOWCASE__` Hook Checklist

Model entrypoints on `src/scenes/017-koenji-ruins-anime/showcase.ts` and `src/scenes/018-koenji-golden-photoreal/showcase.ts`:

- [ ] **Dual-Backend Init**: `WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' })`, `await renderer.init()`, live `'WebGPU' | 'WebGL2'` badge.
- [ ] **Controls & Clamps**: Damped `OrbitControls` with min/max distance, polar clamp, walkable-surface eye-clearance clamp, and target bounds clamp.
- [ ] **5 Eased Camera Presets**: shortcuts `1`–`5` (`1.6–1.8 s` ease) + instant `jumpPreset(id)`.
- [ ] **Mood Toggle (when present)**: switches lighting/atmosphere AND calls `shadows.rebakeKey()` + `reflector.invalidate()`.
- [ ] **Cinematic Post Toggle**: `post.setEnabled(on)`, ON by default.
- [ ] **Transparent Quality / DPR Selector**: defaults to `'native'` (`2.0×`) via `effectiveDprForQuality('native')`, honors `?quality=native|balanced|perf`, cycles `Native (2.0×) → Balanced (1.5×) → Performance (1.0×)`.
- [ ] **Hideable HUD (`H` key)**: live Backend, FPS, AgX, Draw Calls, Triangles, Load Time, and layer breakdown.
- [ ] **Live Motion + `?static=1`**: gentle procedural motion by default; `?static=1` freezes time for parity captures.
- [ ] **`window.__SHOWCASE__`**: `ready`, `backend`, `quality`, `dpr`, `canvasWidth`, `canvasHeight`, `lutBakeMs`, `loadMs`, `fps`, `drawCalls`, `triangles`, `reflectPasses`, `post`, `preset`, `setQuality`, `setPost`, `jumpPreset`.

---

## 5. Playwright `file://` Dual-Backend Gate (`scripts/verify-showcase.ts`)

Chromium launch flags enforced by `scripts/verify-showcase.ts` (macOS Metal / ANGLE):
`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`

```bash
npm run verify:showcase -- --html dist-showcase/<scene>.html --min-fps-retina 60
npm run verify:showcases
npm run verify:showcase -- --html dist-showcase/<scene>.html --quick
npm run verify:showcase -- --html dist-showcase/<scene>.html --no-hud --static \
  --screenshot src/scenes/<scene>/r7/renders/standalone-verify.png \
  --ref src/scenes/<scene>/r7/renders/hero.png --max-diff 0.022 \
  --min-fps-720 60 --min-fps-retina 60 --json
```

**Hard Assertions (BOTH WebGPU AND WebGL2)**:
1. `externalReqCount === 0` (`file:`, `data:`, `blob:` only).
2. `console.error === 0`, `pageerror === 0`, GL/WebGPU/shader warnings `=== 0`.
3. Backend honesty: default URL = `WebGPU`, `?backend=webgl` = `WebGL2`.
4. All presets non-blank (`mean > 0.03`, `σ > 0.02`) and pairwise distinct (`Δ >= 0.02`); orbit drag updates frame (`Δ > 0.05`) and `rpDragDelta > 0`; idle skips mirror (`rpIdleDelta === 0`); mood toggle (`Δ >= 0.02`), post toggle (`Δ >= 0.01`), DPR cycle, and HUD `H` toggle all respond cleanly.
5. Steady-state median FPS matrix at `1280×720 @ 1×` AND Native Retina `1440×900 @ 2×` (`>= 60 FPS`).
6. **`>= 5`-Angle Live Screenshot Audit**: capture and visually inspect at least 5 distinct live `file://` angles via `read_file` before declaring ship complete.

---

## 6. Monotonic R7 Promotion Reverse Flywheel (`scripts/promote.ts`)

Promote reusable verified materials (`lookdev.status: "verified"`) and assets (`status: "promoted"`, with explicit `contactMode` and neutral D65 `6+2` pass) via `npm run promote` — never hand-edit statuses:

```bash
npm run promote -- --check
npm run promote -- --pack <pack-prefix> --dry-run
npm run promote -- --pack <pack-prefix> --round r7 --evidence src/scenes/<scene>/r7/renders/metrics.json
npm run promote -- --material <pack>/<recipe> --sheet src/scenes/<scene>/r4/renders/lookdev-sheet.png --asset <pack>/<asset>
```

Final repo integrity sequence:

```bash
npm run typecheck
npm run verify:law -- --self-test
npm run verify:assets -- --self-test
npm run verify:coupling
npm run verify:lens -- --self-test
npm run promote -- --check
npm run verify:skills
```
