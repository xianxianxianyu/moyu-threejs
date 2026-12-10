# 如意金箍棒 (Ruyi Jingu Bang) — Wave 1 Hero Prop Gate Report

- **Branch**: `prop-wukong-jingubang`
- **Deliverable**: `dist-showcase/prop-wukong-jingubang.html` (1,027.80 kB self-contained single-file offline HTML bundle; 0 external URLs)
- **New Q3 Operator**: `src/styles/photoreal-ornate/ops/reliefCavityGoldPolish.ts`
- **New L2 Asset**: `src/assets/wukong7r/jingubang.ts` (`2.10 m` real-world length, 5 merged slots, ~80k triangles)
- **New L2 Materials**: `src/materials/wukong7r/jingubangMaterials.ts`

---

## 1. Dual-Backend `file://` Verification Scoreboard

Command: `npx tsx scripts/verify-showcase.ts --html dist-showcase/prop-wukong-jingubang.html --min-fps-retina 60`

| Showcase | Backend | Resolution / Backing | Load | Steady FPS | Draws / Tris | Net Reqs | Err / Warn | Interactions | Result |
|---|---|---|---|---|---|---|---|---|---|
| `prop-wukong-jingubang.html` | **WebGPU** | `1280×720@1×` (`1280×720`) | 532 ms | **834 FPS** | `35 / 0.08M` | `0` | `0 / 0` | `presets(4),orbit,post,mood,hud,quality` | **PASS** |
| `prop-wukong-jingubang.html` | **WebGPU** | `1440×900@2×` (`2880×1800`) | 711 ms | **126 FPS** | `35 / 0.08M` | `0` | `0 / 0` | `dpr(2->1.5->1)` | **PASS** |
| `prop-wukong-jingubang.html` | **WebGL2** | `1280×720@1×` (`1280×720`) | 1130 ms | **223 FPS** | `32 / 0.08M` | `0` | `0 / 0` | `presets(4),orbit,post,mood,hud,quality` | **PASS** |
| `prop-wukong-jingubang.html` | **WebGL2** | `1440×900@2×` (`2880×1800`) | 493 ms | **212 FPS** | `32 / 0.08M` | `0` | `0 / 0` | `dpr(2->1.5->1)` | **PASS** |

- **TypeScript**: `npm run typecheck` → **0 errors**.
- **All 4/4 verification runs passed** with `0` external network requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR default exceeding 125+ FPS on WebGPU and 210+ FPS on WebGL2.

---

## 2. Craft & Step 06 Visual Inspection Summary

### Reference Fidelity (`renders/compare-ref-vs-3d.png`)
- **Q3 `reliefCavityGoldPolish`**: Startup-baked procedural high-relief RGBA8 DataTextures (`1024×1024` Ruyi cloud volutes, `512×512` imbricated dragon scales, `512×512` lotus/trim relief, `1024×512` central shaft leiwen & inlaid archaic seal-script **如意金箍棒**) + Q1 `VolumeNoiseLUT` hammered micro-pitting + Q1 `bumpNormal` (single-height write) + `contactOccNode` + `surfaceCurvature`.
- **Genuine 3D Sculpted Silhouette (`jingubang.ts`)**:
  - Symmetric domed ruyi end-cap crowns with beaded pearl rims and 3D cloud-scroll rim bosses.
  - Genuine 3D helically coiled imperial dragons wrapping both end sleeves (oval-profile scaled torso, 26 sculpted dorsal ridge fins, sculpted dragon head with snout, brows, open jaws, branching antlers, swept whiskers, and two four-clawed gripping limbs) with analytical dragon proximity shadow baked into sleeve `aOcc`.
  - Four symmetric openwork flared 3D dragon-fin guard arches per end with genuine open air windows over a recessed 12-flute dark antique bronze inner core and 9 integrated bright-gold dorsal nodules per arch.
  - 12 individually sculpted 3D cupped overlapping lotus petals (`仰莲瓣`), bulbous cloud-scroll medallion drum with 8 3D cloud bosses, 8 waist flame buds, flared spiral rim collar, and 16-rib concave fluted ferrule cuff.
  - `0.72 m` central forged wine-iron patinated grip shaft with inlaid antique-gold archaic seal script (**如意金箍棒**), archaic leiwen border bands, and subtle central hand-worn palm polish.

### Step 06 Polish Iterations Executed
1. Replaced legacy `THREE.PMREMGenerator` with `three/webgpu` `PMREMGenerator` (eliminated all WebGPU `ShaderMaterial` errors & WebGL2 framebuffer warnings) and instanced the 40 floating dust motes into 1 draw call.
2. Upgraded `reliefCavityGoldPolish` cloud volutes to chunky solid antique champagne-gold (`#d3bd72` → `#f0df9c`) over deep matte espresso-bronze troughs (`#19140f`, roughness `0.89`, metalness `0.20`), matching Primary Reference #1's exact bronze/gold contrast.
3. Broadened the 4 openwork flared dragon arches, integrated smooth upper/lower sculpted volutes + nested golden dorsal studs, re-oriented the coiled dragon head prominently to the front-center of the sleeve, replaced the floor horizon seam with a seamless dark obsidian studio cyclorama + compact shadow-catcher apron, and refined `hero` / `dragon` framing for complete unclipped silhouette and distinct preset coverage.

### Captured Renders (`src/scenes/props/wukong-jingubang/renders/`)
- `hero.png` — Full `2.10 m` Hero Silhouette (Gallery Key)
- `macro.png` — Coiled Dragon Collar Macro (Gallery Key)
- `arch.png` — Flared Dragon Arch & Lotus Ring Macro
- `endcap.png` — End-Cap Crown & Dragon Head Detail
- `torchlight.png` — Warm Temple Torchlight Mood
- `compare-ref-vs-3d.png` — Side-by-Side: Left = Primary Reference #1 vs Right = Our 3D Coiled Dragon Collar Macro
