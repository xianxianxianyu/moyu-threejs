---
name: moyu-showcase-ship
description: L4 Standalone HTML Packaging & Dual-Backend Verification skill for moyu-threejs. Use when configuring Vite 8 single-file bundles (vite-plugin-singlefile), building showcase HUD/Quality/DPR controls, or running Playwright file:// verification and Retina benchmarks across WebGPU and WebGL2.
---

# `moyu-showcase-ship` — L4 Standalone HTML Packaging & Verification

Governs L4 (`dist-showcase/`, `vite.*.config.ts`, showcase entrypoints, and `file://` E2E verification — see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md)) in `moyu-threejs`. Every R7 scene ships as a **zero-network, single-file offline HTML showcase** verified directly over `file://` on both **WebGPU** and **WebGL2**.

---

## 1. Vite 8 / Rolldown Single-File Bundling Conventions

Follow the proven configs `vite.vice-7r-showcase.config.ts`, `vite.anime-6r-showcase.config.ts`, and `vite.battlefield-urban-ruins.config.ts` verbatim:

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
    emptyOutDir: false, // CRITICAL: preserves existing showcases in dist-showcase/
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

### Hard Bundling Rules
- **`emptyOutDir: false` is mandatory** — `dist-showcase/` holds multiple committed deliverables (`dist-showcase/vice-ocean-drive-7r.html`, `dist-showcase/shinkai-coastal-anime-7r.html`, `dist-showcase/battlefield-urban-ruins-7r.html`, etc.). Never wipe sibling files.
- **Vite 8 / Rolldown syntax**: Use `rolldownOptions.output.codeSplitting: false` (do NOT use deprecated `rollupOptions.output.inlineDynamicImports`, which Vite 8 ignores with a warning).
- **Zero External Assets**: All shaders are procedural TSL, all CSS/JS/JSON is inlined, and no external fonts, CDNs, HDRIs, or bitmap URLs may be fetched at runtime.
- **Wire `package.json`**: Add `"build:showcase:<id>": "vite build --config vite.<id>.config.ts"` and append it to `"build:showcases"`.

---

## 2. Mandatory Showcase HUD & Interaction Checklist

Model every standalone entrypoint on `src/scenes/005-vice-ocean-drive-7r/showcase/showcase.ts`, `src/scenes/006-shinkai-coastal-anime/r7/showcase.ts`, and `src/scenes/011-battlefield-urban-ruins/r7/showcase.ts`:

- [ ] **Dual-Backend Init**: Default to `WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' })`, await `renderer.init()`, detect live backend (`'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU'`), and show live badge.
- [ ] **Camera Controls & Clamps**: Damped `OrbitControls` with min/max distance, polar clamp, terrain/walkable-surface eye-clearance clamp (e.g., `0.35 m` terrain or `1.1 m` street), and facade/target bounds clamp.
- [ ] **Eased Camera Presets**: 5 curated presets (matching `hero`, `closeup`, `top45`, plus 2 showcase perspectives) with smooth easing (`1.6–1.8 s`), keyboard shortcuts `1`–`5`, and instant `jumpPreset(id)` on the API for deterministic verification.
- [ ] **Lighting / Mood Toggle (when applicable)**: Switches scene lighting & atmosphere profile AND immediately calls `shadows.rebakeKey()` (`StaticShadowBaker`) + `reflector.invalidate()` (`DirtyPlanarReflector`).
- [ ] **Cinematic Post Toggle**: `Cinematic Post: On / Off` calling `post.setEnabled(on)` (`AdaptivePostStack`), ON by default.
- [ ] **Transparent Quality / DPR Selector**:
  - Uses `effectiveDprForQuality`, `nextQualityPreset`, and `QUALITY_PRESET_LABELS` from `src/runtime/AdaptivePostStack.ts`.
  - **Default is ALWAYS `'native'` (`Native Retina 2.0×`)** — never silently downscale DPR!
  - Supports `?quality=native|balanced|perf` query parameter and 1-click HUD cycle (`Native Retina (2.0×)` → `Balanced (1.5×)` → `Performance (1.0×)`).
- [ ] **Collapsible / Hideable Frosted HUD**: Toggle button + `H` hotkey. Displays live **Backend**, **FPS**, **AgX**, **Draw Calls**, **Triangles**, **Load Time**, and the **L0→L3 architecture/asset/material breakdown**.
- [ ] **Live Motion**: Gentle procedural animation (`ANIMATE = 1` / `windTime`, embers, wisp, steam, neon/flame flicker), with optional `?static=1` flag for pixel-diff parity captures.
- [ ] **Programmatic Test Hook**: Expose a typed `window.__SHOWCASE__` state/control handle (`ready`, `backend`, `quality`, `dpr`, `canvasWidth`, `canvasHeight`, `lutBakeMs`, `loadMs`, `fps`, `drawCalls`, `triangles`, `reflectPasses`, `post`, `preset`, `setQuality`, `setPost`, `jumpPreset`) for automated Playwright checks.

---

## 3. Mandatory Playwright `file://` Verification Gate

**Never verify only on `http://localhost`**. Always drive the built standalone file directly over `file://` on **BOTH** backends (`file://<abs-path>` for WebGPU, and `file://<abs-path>?backend=webgl` for WebGL2) using the reusable dual-backend verifier `scripts/verify-showcase.ts` (`npm run verify:showcase` / `npm run verify:showcases`):

```bash
# Full R7 dual-backend (WebGPU + WebGL2) × dual-resolution (720p@1x + Retina 1440x900@2x) gate
npm run verify:showcase -- --html dist-showcase/<scene>.html

# Verify all default committed R7 showcases at once
npm run verify:showcases

# Fast single-pass functional check during iteration (1280x720@1x, WebGPU + WebGL2)
npm run verify:showcase -- --html dist-showcase/<scene>.html --quick

# Capture verification screenshot, check pixel parity against R7 reference, and enforce FPS floors
npm run verify:showcase -- --html dist-showcase/<scene>.html --no-hud --static \
  --screenshot src/scenes/<scene>/r7/renders/standalone-verify.png \
  --ref src/scenes/<scene>/r7/renders/hero.png --max-diff 0.022 \
  --min-fps-720 60 --min-fps-retina 30 --json
```

### Required Chromium Launch Flags (macOS Metal / ANGLE, enforced by `scripts/verify-showcase.ts`)
- `--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`

### Hard Pass/Fail Assertions (Both WebGPU AND WebGL2)
1. **Zero External Network Requests**: Every `page.on('request')` URL MUST start with `file:`, `data:`, or `blob:`. (`externalReqCount === 0`).
2. **Zero Console & Runtime Errors**:
   - `console.error` count === `0`
   - `pageerror` count === `0`
   - GL / WebGPU / shader warnings count === `0`
3. **Backend Honesty**: Default URL reports active `WebGPU`; `?backend=webgl` reports active `WebGL2`.
4. **Interactive Functional Proof**:
   - All camera presets render non-blank (`mean > 0.03`, `σ > 0.02`) and are pairwise distinct (thumbnail `Δ >= 0.02`).
   - Mouse-drag orbit moves the camera and changes the rendered frame (`Δ > 0.05`) while updating `reflectPasses` (`rpDragDelta > 0`).
   - Stationary camera skips redundant reflection passes (`rpIdleDelta === 0`).
   - Mood toggle (when present) changes frame (`Δ >= 0.02`) and returns cleanly on toggle-back.
   - Cinematic Post Off changes frame (`Δ >= 0.01`).
   - Quality / DPR toggle updates `renderer.getPixelRatio()` and canvas backing dimensions (`Native 2.0×` → `Balanced 1.5×` → `Performance 1.0×` → `Native 2.0×`).
   - Hide/Show HUD (`H` key / button) toggles HUD visibility cleanly.
5. **Dual-Resolution Benchmark Matrix** (record median of steady-state 500 ms windows for BOTH backends):
   - `1280×720 @ DPR 1` (WebGPU & WebGL2)
   - Native Retina `1440×900 @ DPR 2` (`2880×1800` backing buffer, WebGPU & WebGL2)
   - Plus `Balanced (1.5×)` and `Performance (1.0×)` at Retina DPR 2 if Native is below 60 FPS.
6. **Screenshot & Pixel-Diff Parity Audit**:
   - Capture `standalone-verify.png` (and preset strip `standalone-presets.png`) directly from the `file://` page.
   - Compute `mean |ΔRGB|` vs the R7 reference renders (`<= 0.002` static, `<= 0.022` with LUT + live motion).
   - **Visually open and inspect** the captured verification PNGs before declaring L4 ship complete.

---

## Reference Deliverables & Benchmarks

- Vice R7: `dist-showcase/vice-ocean-drive-7r.html` (`vite.vice-7r-showcase.config.ts`, `src/scenes/005-vice-ocean-drive-7r/r7/gate-report.md`) — 163 / 81 FPS at `1280×720 @ 1×`, 41 / 29 FPS at `1440×900 @ 2×` (`mean |ΔRGB| = 0.0129` vs R7 ref).
- Shinkai Anime R7: `dist-showcase/shinkai-coastal-anime-7r.html` (`vite.anime-6r-showcase.config.ts`, `src/scenes/006-shinkai-coastal-anime/r7/gate-report.md`) — 359 / 279 FPS at `1280×720 @ 1×`, 115 / 86 FPS at `1440×900 @ 2×` (`mean |ΔRGB| = 0.0010` vs R7 ref).
- Battlefield Urban Ruins R7: `dist-showcase/battlefield-urban-ruins-7r.html` (`vite.battlefield-urban-ruins.config.ts`, `src/scenes/011-battlefield-urban-ruins/r7/gate-report.md`).
- JR Koenji Ruins Anime R7: `dist-showcase/koenji-ruins-anime-7r.html` (`vite.config.koenji-ruins-anime.ts`, `src/scenes/017-koenji-ruins-anime/datum.json`) — verified with `--min-fps-retina 60` on WebGPU & WebGL2.
- JR Koenji Golden Hour Photoreal R7: `dist-showcase/koenji-golden-photoreal-7r.html` (`vite.config.koenji-golden-photoreal.ts`, `src/scenes/018-koenji-golden-photoreal/datum.json`) — verified with `--min-fps-retina 60` on WebGPU & WebGL2.
