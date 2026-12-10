# Gate Report — 药师青花葫芦 (Medicine Sage Gourd) Hero Prop + Q3 `porcelainGlazeGilt`

- **Branch**: `prop-wukong-medicine-gourd`
- **Deliverable**: `dist-showcase/prop-wukong-medicine-gourd.html` (`988.6 KB`, single-file offline Vite 8 bundle, zero external URLs)
- **Architecture**: 2 × 2 Orthogonal (`Q1` `@/runtime` + `Q3` `src/styles/photoreal-ornate/ops/porcelainGlazeGilt.ts` + `Q4` `src/assets/wukong7r/medicineGourd.ts`, `src/materials/wukong7r/medicineGourdMaterials.ts`, `src/scenes/props/wukong-medicine-gourd/`)

---

## 1. Dual-Backend `file://` Verification Matrix

Command:
```bash
npx tsx scripts/verify-showcase.ts --html dist-showcase/prop-wukong-medicine-gourd.html --min-fps-720 60 --min-fps-retina 60
```

| Showcase | Backend | Res / DPR | Load | Steady FPS | Draws / Tris | External Net | Err / Warn | Interactive Checks | Result |
|---|---|---|---|---:|---|---:|---|---|---|
| `prop-wukong-medicine-gourd.html` | **WebGPU** | `1280×720@1×` (`1280×720`) | `1094 ms` | **883 FPS** | `68 / 0.06 M` | `0` | `0 / 0` | `presets(4), orbit, post, mood, hud, quality` | **PASS** |
| `prop-wukong-medicine-gourd.html` | **WebGPU** | `1440×900@2×` (`2880×1800`) | `270 ms` | **152 FPS** | `68 / 0.06 M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| `prop-wukong-medicine-gourd.html` | **WebGL2** | `1280×720@1×` (`1280×720`) | `4763 ms` | **577 FPS** | `68 / 0.06 M` | `0` | `0 / 0` | `presets(4), orbit, post, mood, hud, quality` | **PASS** |
| `prop-wukong-medicine-gourd.html` | **WebGL2** | `1440×900@2×` (`2880×1800`) | `694 ms` | **128 FPS** | `68 / 0.06 M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **`npm run typecheck`**: `0` errors (`tsc --noEmit`).
- **Q1 Runtime Modules Wired**: `VolumeNoiseLUT`, `StaticShadowBaker`, `AdaptivePostStack` (`0.5×` GTAO, `0.35×` selective bloom, split-tone grade, AgX, vignette, SMAA), `bumpNormal` (single-height Mikkelsen surface gradient), `ensureContactOcclusion` / `contactOccNode`.

---

## 2. Craft Modules & Step 06 Visual Iteration Log

1. **Q3 Operator (`src/styles/photoreal-ornate/ops/porcelainGlazeGilt.ts`)**:
   - Startup-baked deterministic `1024×512` linear RGBA8 procedural atlases (`getPorcelainGiltAtlas`, `getEbonyCloudInlayAtlas`, seamless horizontal wrap, `flipY = false` for WebGPU/WebGL2 parity, zero external URLs).
   - `porcelainGlazeGilt`: Imperial powder-cobalt glaze (`clearcoat: 0.94`, `ior: 1.54`) with organic domain-warped kiln-crazing micro-crackle (`VolumeNoiseLUT` `lutCellEdge`) contrasting sharply against raised metallic gold-leaf lotus & vine scrollwork (`metalness: 0.90`, `clearcoat: 0.18`) framed by dark kiln-fired incised contour halos.
   - `ebonyCloudInlay`: Dark matte-satin carved ebony upper dome with aspect-compensated billowing ivory-white auspicious cloud reliefs (sculpted internal spiral folds), engraved metallic silver-pewter Huiwen (`回纹`) Greek-key shoulder collar, and lower smoky-pewter low-relief cloud scrolls.
2. **Hero Asset (`src/assets/wukong7r/medicineGourd.ts`)**:
   - Arc-length-parameterized 96-segment sculpted double-bulb gourd profile (`1.43 : 1` lower-to-upper ratio, subtle natural organic fullness), flared antique hammered brass waist collar with eyelet, engraved pewter mouth collar, 12-rib deeply fluted pale-jade stopper with darkened flute troughs, 3-strand helical braided crimson silk cord (neck coils, Chinese knots, double-wrapped waist cinch, zero-clip profile routing), gold tassel bead & rings, and 28 individual fanned crimson silk tassel strands.
3. **Visual Critique & Perf Refinements**:
   - **Pass 1 → Pass 2 (Craft)**: Aspect-compensated upper ebony cloud drawing (`0.64×` X / `1.36×` Y) to eliminate lathe stretch and match the tall billowing carved ruyi clouds of `item_medicine_gourd.jpg`; softened dark-ebony clearcoat from glossy lacquer to dark matte-satin wood; strengthened 3-strand crimson rope braid relief & deepened cinnabar silk tone; preserved sapphire cobalt richness in `Candlelit Apothecary` mood with cool moonlight fill.
   - **Pass 2 → Pass 3 (Fillrate)**: Replaced a full-screen alpha-blended studio floor disc (which triggered transparent MRT overdraw at `2880×1800` on WebGL2) with a crisp opaque plinth base collar, lifting WebGPU Retina from `94 → 152 FPS` and WebGL2 Retina from `52 → 128 FPS` with zero horizon seam and zero detail loss.

---

## 3. Captured Renders (`src/scenes/props/wukong-medicine-gourd/renders/`)

- `renders/hero.png` — Clean Museum Studio 3/4 hero silhouette.
- `renders/macro.png` — 2×2 high-res macro sheet (Cobalt Porcelain & Gold Scrollwork, Carved Ebony/Clouds/Huiwen/Fluted Jade, Hammered Brass Waist & Braided Crimson Cord, 180° Reverse Continuity).
- `renders/candlelit.png` — Candlelit Apothecary mood with warm amber rim + cool moonlight bounce.
- `renders/compare-ref-vs-3d.png` — Side-by-side comparison against official reference `item_medicine_gourd.jpg`.
