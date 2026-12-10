# Gate Report — 芭蕉扇 (Plantain Fan) + Q3 `iridescentMembrane`

- **Branch**: `prop-wukong-plantain-fan`
- **Style Profile**: `photoreal-ornate` (*Black Myth: Wukong*)
- **Deliverable HTML**: `dist-showcase/prop-wukong-plantain-fan.html` (`996.79 kB`, single-file offline, `0` external requests)
- **TypeScript Strict Check**: `npm run typecheck` → **0 errors**

---

## 1. 2 × 2 Orthogonal Architecture Summary

| Quadrant / Layer | Artifact | Description |
|---|---|---|
| **Q1 · Universal Runtime** (`@/runtime`) | `VolumeNoiseLUT`, `StaticShadowBaker`, `AdaptivePostStack`, `bumpNormal`, `bakeOcc`, `contactOccNode`, `surfaceCurvature`, `lod` | Zero duplicated noise/post/shadow math; single-bake shadows (`0` shadow passes/frame steady state), half-res GTAO (`0.5×`, 8 samples), selective emissive bloom (`0.35×`), AgX, SMAA. |
| **Q3 · Style Operator** | `src/styles/photoreal-ornate/ops/iridescentMembrane.ts` | Dual-backend WebGPU + WebGL2 (GLSL ES 3.0 NaN-safe) TSL operator computing physical thin-film interference spectral rainbow bands (`cos(phase + vec3(0, 2.094, 4.188))`), organic dendritic botanical venation + Worley capillary web, smoked-quartz translucency, and grazing edge sparkle in 4 hardware 3D LUT fetches. |
| **Q4 / L2 · Material Recipes** | `src/materials/wukong7r/plantainFanMaterials.ts` | 8 procedural TSL materials: chased antique silver, oxidized silver backing, gnarled silver-bronze stem, gilded wire wrap, imperial emerald-jade cabochons, Q3 `iridescentMembrane` crystal leaf, raw silk tassel, aged ivory charms & moonstone pearls. |
| **Q4 / L2 · Hero Asset** | `src/assets/wukong7r/plantainFan.ts` | Sculpted waisted double-lobed pierced cloud-scroll frame, crown lotus-bud finial & mandorla halo, 2-tier overlapping ribbed 3D lotus-pod throat collar with emerald cabochon ring, cambered translucent leaf membrane, gnarled S-curve stem + detached vine tendril, coiled gilded collar, 6-prong vajra pommel, raw silk tassel, and wire-threaded silver chains/hoops/ivory/jade charms. |
| **L3 / L4 · Museum Showcase** | `src/scenes/props/wukong-plantain-fan/` + `vite.prop-plantain-fan.config.ts` | 360° dark museum turntable with procedural PMREM light-card IBL (zero HDRIs), 4 camera presets, `Cool Moonlit Gallery` ↔ `Warm Ember Backlight` mood toggle, `Spin`, `Post`, and `Quality/DPR` (`Native Retina 2.0×` default) + full `window.__SHOWCASE__` hook. |

---

## 2. Dual-Backend `file://` Verification Gate (`scripts/verify-showcase.ts`)

Command:
```bash
npx tsx scripts/verify-showcase.ts --html dist-showcase/prop-wukong-plantain-fan.html --min-fps-720 60 --min-fps-retina 60
```

| Showcase | Backend | Resolution / DPR | Backing Buffer | Load | Steady FPS | Draws / Tris | Net Reqs | Err / Warn | Interactions | Result |
|---|---|---|---|---|---|---|---|---|---|---|
| `prop-wukong-plantain-fan.html` | **WebGPU** | `1280×720@1×` | `1280×720` | `302 ms` | **788 FPS** | `32 / 0.12M` | `0` | `0 / 0` | `presets(4),orbit,post,mood,hud,quality` | **PASS** |
| `prop-wukong-plantain-fan.html` | **WebGPU** | `1440×900@2×` | `2880×1800` | `400 ms` | **134 FPS** | `32 / 0.12M` | `0` | `0 / 0` | `dpr(2->1.5->1)` | **PASS** |
| `prop-wukong-plantain-fan.html` | **WebGL2** | `1280×720@1×` | `1280×720` | `409 ms` | **495 FPS** | `32 / 0.12M` | `0` | `0 / 0` | `presets(4),orbit,post,mood,hud,quality` | **PASS** |
| `prop-wukong-plantain-fan.html` | **WebGL2** | `1440×900@2×` | `2880×1800` | `394 ms` | **115 FPS** | `32 / 0.12M` | `0` | `0 / 0` | `dpr(2->1.5->1)` | **PASS** |

**All 4/4 dual-backend `file://` verification runs PASSED** (`>= 60 FPS` Native Retina on both WebGPU and WebGL2, `0` external network requests, `0` console/page/shader errors or warnings).

---

## 3. Step 06 Visual Critique & Iteration Log

1. **Iteration 1 → 2 (Dual-Backend PMREM & GLSL ES 3.0 NaN Fix + Sculptural Refinement)**:
   - Replaced `THREE.PMREMGenerator` / `MeshBasicMaterial` with `PMREMGenerator` / `MeshBasicNodeMaterial` from `three/webgpu` (eliminated all 8 `ShaderMaterial` compatibility errors and WebGL2 FBO warnings).
   - Clamped every `pow(base, exp)` base to `max(base, 0.0002)` in `iridescentMembrane.ts` and `plantainFanMaterials.ts`, preventing GLSL ES 3.0 `pow(<=0, y)` `NaN` propagation into MRT `emissive` bloom (fixed WebGL2 black-screen post pass -> 115 FPS Retina PASS).
   - Replaced spiky crown wire wings with curled ruyi-cloud volutes and sculpted crest leaves; threaded continuous silver pins through all hanging jade/pearl beads so zero beads float; deepened obsidian museum backdrop and removed distracting large dust dots.
2. **Iteration 2 → 3 (Lotus-Pod Petal Cupping, 360° Backlit Wall Clearance & 4-Fetch LUT Optimization)**:
   - Fixed `studioShadowBackdrop` cylinder occlusion of Preset 4 (`Backlit Rim View`) by centering a `BackSide` cylinder at `r = 2.05` (`> 1.27` camera orbit radius).
   - Inverted `cupDepth` on the 2-tier lotus-pod throat petals so the sculpted ribbed petals bow outward into an authentic metal lotus bud, and seated all 10 emerald-jade cabochons + bezels cleanly onto the outer petal faces.
   - Tightened thin-film rainbow interference ribbons to crisp cross-blade bands matching `item_plantain_fan.jpg` and streamlined Q3 `iridescentMembrane` to 4 hardware 3D LUT fetches (`134 FPS` WebGPU / `115 FPS` WebGL2 at Native Retina `2880×1800`).

---

## 4. Captured Renders

- [`renders/hero.png`](renders/hero.png) — Preset 1: Full Hero Diagonal (`Cool Moonlit Gallery`)
- [`renders/macro.png`](renders/macro.png) — Preset 2: Iridescent Membrane & Silver Filigree Macro
- [`renders/throat.png`](renders/throat.png) — Preset 3: Sculpted Lotus-Pod Throat & Threaded Jade Charms Macro
- [`renders/backlit.png`](renders/backlit.png) — Preset 4: Backlit Rim View (unobstructed 360° rear translucency)
- [`renders/ember.png`](renders/ember.png) — `Warm Ember Backlight` mood showcase
- [`renders/compare-ref-vs-3d.png`](renders/compare-ref-vs-3d.png) — 1920×960 side-by-side comparison (`item_plantain_fan.jpg` vs Our WebGPU TSL 3D Hero)
