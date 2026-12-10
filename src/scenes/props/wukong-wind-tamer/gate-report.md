# Gate Report — `prop-wukong-wind-tamer` (定风珠 · Wind Tamer)

## 1. 2 × 2 Orthogonal Architecture Summary

| Quadrant / Layer | File | Responsibility |
|---|---|---|
| **Q3 · Style Operator (`photoreal-ornate`)** | `src/styles/photoreal-ornate/ops/filigreeOpenworkRelief.ts` | Startup-baked deterministic `2048×1024` equirectangular RGBA8 filigree SDF atlas (zero external URLs) + dual-backend TSL operator (`filigreeOpenworkRelief`) combining Q1 `VolumeNoiseLUT` micro-hammering/patina and single-height Q1 `bumpNormal`. |
| **Q4 / L2 · Materials** | `src/materials/wukong7r/windTamerMaterials.ts` | 7 TSL recipes: 3-shell pierced antique silver (`filigreeOuter`, `filigreeWall`, `filigreeInner`), `burnishedSilver` (curvature-driven sulfide patina), `gimbalMetal` (electrum-bronze), animated swirling `windCore` pearl/amber emitter, and dark honed `museumStage`. |
| **Q4 / L2 · Hero Asset** | `src/assets/wukong7r/windTamer.ts` | True multi-layer hollow sculptural orb: 3 concentric pierced shells (physical wall thickness), 3D equatorial clasp moldings + 120 instanced pearl beads + hinge lugs, 8 physical 3D medallion/portal bezels, Tang double-gimbal rings + meridian cradle + suspended Wind Core orb, top lotus cap + 6 articulated beaded interlocking silver chain links, and bottom lotus-bud drop finial. |
| **Q4 / L3 · Museum Showcase** | `src/scenes/props/wukong-wind-tamer/{scene.ts,showcase.ts,prop-wukong-wind-tamer.html}` | Dark museum studio with procedural strip-light `PMREMGenerator` IBL, Q1 `StaticShadowBaker` (single-bake 2048² key shadow), Q1 `AdaptivePostStack` (0.5× GTAO, 0.35× selective bloom, split-tone AgX, vignette, SMAA), 4 camera presets, `Museum Silver Rim` ↔ `Amber Shrine Glow` mood toggle, `Spin`, `Post`, `Quality/DPR` (`Native Retina 2.0×` default), and `window.__SHOWCASE__` API. |
| **L4 · Standalone Bundle** | `vite.prop-wind-tamer.config.ts` → `dist-showcase/prop-wukong-wind-tamer.html` | Single-file offline Vite 8 bundle (`978 kB`, `0` external requests). |

---

## 2. Step 06 Visual Inspection & Polish Pass

Inspected `renders/compare-ref-vs-3d.png`, `renders/hero.png`, `renders/macro.png`, `renders/portal.png`, and `renders/shrine.png` directly against official HD reference `item_wind_tamer.jpg`:
1. **Filigree Resolution & Sharpness**: Upgraded the procedural SDF atlas from `1024×512` to `2048×1024` with fast latitude-band early-outs, eliminating macro texel stair-stepping on curved Tang scrolling vines and lower cracked-ice/floral portal spokes.
2. **Oxidized vs. Burnished Silver Chiaroscuro**: Deepened inner cavity liner (`filigreeInner`) and mid-wall edge (`filigreeWall`) tarnish so pierced openwork pops against shadowy hollow depth while flat archaic seal-script strokes and 28-unit double-row equatorial 回纹 ridges flash mirror-burnished highlights.
3. **Framing & Studio Atmosphere**: Refined equatorial molding profiles, delicate beaded chain links, recessed dark matte museum pedestal (`y = -0.24`), fixed upper-left smoky charcoal studio backdrop spot vector, hid wind motes in pure `Museum Silver Rim` mood, and eliminated `#loading` fade-out text ghosting on clean `?hud=0` captures.

---

## 3. Mandatory Verification Gate Results

### TypeScript Strict Check
- `npm run typecheck` (`tsc --noEmit`): **PASS (0 errors)**

### Dual-Backend `file://` Showcase Verification
Command: `npx tsx scripts/verify-showcase.ts --html dist-showcase/prop-wukong-wind-tamer.html --min-fps-720 60 --min-fps-retina 60`

| Showcase | Backend | Resolution / DPR | Load | Steady FPS | Draws / Tris | Net Reqs | Err / Warn | Interactions | Result |
|---|---|---|---|---|---|---|---|---|---|
| `prop-wukong-wind-tamer.html` | **WebGPU** | `1280×720@1×` (`1280×720`) | 1635 ms | **378 FPS** | `69` / `0.08M` | `0` | `0 / 0` | `presets(4), orbit, post, mood, hud, quality` | **PASS** |
| `prop-wukong-wind-tamer.html` | **WebGPU** | `1440×900@2×` (`2880×1800`) | 655 ms | **90 FPS** | `69` / `0.08M` | `0` | `0 / 0` | `dpr(2→1.5→1)` | **PASS** |
| `prop-wukong-wind-tamer.html` | **WebGL2** | `1280×720@1×` (`1280×720`) | 1932 ms | **164 FPS** | `69` / `0.08M` | `0` | `0 / 0` | `presets(4), orbit, post, mood, hud, quality` | **PASS** |
| `prop-wukong-wind-tamer.html` | **WebGL2** | `1440×900@2×` (`2880×1800`) | 532 ms | **140 FPS** | `69` / `0.08M` | `0` | `0 / 0` | `dpr(2→1.5→1)` | **PASS** |

---

## 4. Visual Render Artifacts
- `src/scenes/props/wukong-wind-tamer/renders/hero.png`
- `src/scenes/props/wukong-wind-tamer/renders/macro.png`
- `src/scenes/props/wukong-wind-tamer/renders/portal.png`
- `src/scenes/props/wukong-wind-tamer/renders/shrine.png`
- `src/scenes/props/wukong-wind-tamer/renders/compare-ref-vs-3d.png`
- `dist-showcase/prop-wukong-wind-tamer.html`
