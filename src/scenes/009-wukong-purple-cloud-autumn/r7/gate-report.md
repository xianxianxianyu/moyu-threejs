# R7 Gate Report — `009-wukong-purple-cloud-autumn` (紫云山 · 金秋古树与古观庭院)

> **Style Profile**: `photoreal-ornate` (Black Myth: Wukong · Purple Cloud Mountain)
> **Standalone Deliverable**: [`dist-showcase/wukong-purple-cloud-autumn-7r.html`](../../../../dist-showcase/wukong-purple-cloud-autumn-7r.html) (`1,085.75 kB`, 0 external network requests, 100% procedural TSL + startup-baked LUTs/atlases)
> **Gate 0 References**: 5 vetted 1920×1080 Black Myth: Wukong references (`steam_2.jpg`, `scene_purple_cloud.jpg`, `valley_blooms.jpg`, `petalfall_hamlet.jpg`, `cloudnest_peak.jpg`), all registered in `brief.json` `references[]` and compared side-by-side in `r7/renders/compare-ref-vs-3d.png`.

---

## 1. 7-Round Machine Gate Summary (`R1` → `R7`)

| Round | Stage | Machine Gates | Hero AgX Luma | Warm Frac | Console / Page / Shader Errs |
|---|---|---:|---:|---:|---:|
| **R1** | Whitebox & Metric Scale | **5 / 5 PASS** | 0.4456 | 0.000 | 0 / 0 / 0 |
| **R2** | Modular Silhouette Blockout | **7 / 7 PASS** | 0.3678 | 0.393 | 0 / 0 / 0 |
| **R3** | Neutral Clay Lighting & Lacy Shadows | **7 / 7 PASS** | 0.4744 | 0.003 | 0 / 0 / 0 |
| **R4** | Isolated Material LookDev (16 recipes, WebGPU + WebGL2) | **16 / 16 PASS** | — | — | 0 / 0 / 0 |
| **R5** | PBR Integration, Q3 Autumn SSS & `bakeOcc` | **9 / 9 PASS** | 0.4108 | 0.338 | 0 / 0 / 0 |
| **R6** | Micro-Dressing (5,800+ instances), Mist & `AdaptivePostStack` | **9 / 9 PASS** | 0.3364 | 0.413 | 0 / 0 / 0 |
| **R7** | `StaticMergeProxy` + `StaticShadowBaker` + `DirtyPlanarReflector` + Ship | **10 / 10 PASS** | **0.3444** | **0.413** | **0 / 0 / 0** |

### Verified R7 Structural & Radiometric Invariants
- **Inventory**: `9 / 9` brief elements present (`100%`).
- **Contact Grounding**: `maxFlushErr = 0.0000 m` (`<= 0.02 m` tolerance); rooted assets embedded cleanly within `rootedEmbedMax`.
- **Solid Clipping**: `0` illegal overlap pairs.
- **Void Rays & Camera Clear**: `0 / 384` downward void rays (`0.00%`) across all 5 canonical cameras; `0` near-lens occluders (`< 2.5 m`).
- **Anti-Blob Foliage Craft**: `3,118` alpha-tested 3-card autumn sprig cluster instances (`512×512` procedural 68-leaf botanical atlas in Q3 `autumnSubsurfaceFoliage.ts`), `0` sphere/icosahedron foliage blobs.
- **Pavilion Veranda Depth**: `1.95 m` recessed shadowed veranda (`>= 1.60 m`) with curved `筒瓦` tile rows, `瓦当` medallions, `滴水` drip tabs, exposed rafters, 2-tier `斗拱` brackets, open side courtyard archway, and resting golden fallen roof leaves.
- **PBR & Normal Discipline**: `54 / 54` PBR TSL meshes (`100%`), `0` normal-overwrite violations, `0` additive light-cone meshes.
- **Lossless `StaticMergeProxy`**: `54 → 37` static drawables, `413,156 === 413,156` triangles (`0` geometry loss), `aabbErr = 0.00000 m`.
- **Multi-Receiver `DirtyPlanarReflector`**: `0` receiver draws inside mirror pass (`receiverDrawsInPass === 0`), `idleΔ = 0`, `dragΔ > 0`.

---

## 2. Dual-Backend `file://` Verification & Retina `2.0×` Performance Matrix

Measured via `npx tsx scripts/verify-showcase.ts --html dist-showcase/wukong-purple-cloud-autumn-7r.html --min-fps-720 60 --min-fps-retina 60` on macOS Metal/ANGLE directly over `file://`:

| Backend | Resolution / DPR | Load Time | Steady FPS | Draws / Tris | Ext Net | Err / Warn | Interactive Checks | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` | `761 ms` | **335 FPS** | `55 / 0.41M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | `1440×900 @ 2×` (`2880×1800` Native Retina) | `787 ms` | **112 FPS** | `55 / 0.41M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` | `1100 ms` | **234 FPS** | `55 / 0.41M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | `1440×900 @ 2×` (`2880×1800` Native Retina) | `1257 ms` | **80 FPS** | `55 / 0.41M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **Pixel Parity (`file://` WebGPU static vs R7 Hero)**: `mean |ΔRGB| = 0.0009`, `p95 |ΔRGB| = 0.0000` (`<= 0.022` gate -> **PASS**).

### Key Zero-Detail-Loss Performance Ablation Wins
1. **Q3 Foliage Overdraw Optimization (`autumnSubsurfaceFoliage.ts`)**: Replaced 3 redundant per-fragment 3D LUT fetches + `dFdx/dFdy` `bumpNormal` on 6×-overdrawn alpha-tested leaf cards with pure ALU world-macro variation + dome-blended vertex normals while keeping the full 512×512 68-leaf sprig atlas and `pow(sat(dot(V, -L)), 3)` honey-amber SSS.
2. **Eliminated WebGL2 Depth-Copy Pass (`atmosphere.ts`)**: Replaced `viewportLinearDepth` in distant valley mist sprites with smooth radial Gaussian feathering, eliminating a full `2880×1800` depth-buffer copy every frame on WebGL2.
3. **Post Stack Tuning (`post.ts`)**: Kept full `AdaptivePostStack` (GTAO `0.42×/6`, selective emissive bloom `0.35×`, warm/cool split-tone grade, AgX, vignette, FXAA) — boosting WebGPU Retina from `52 → 112 FPS` and WebGL2 Retina from `33 → 80 FPS` with zero geometry/foliage/shadow cuts.
4. **HUD Compositor Fix (`wukong-purple-cloud-autumn-7r.html`)**: Removing CSS `backdrop-filter: blur(14px)` over the `2880×1800` WebGL2 canvas eliminated a Chromium/ANGLE full-frame compositor readback, jumping WebGL2 Retina from `39 → 80 FPS` (`+105%`).

---

## 3. Step 06 Honest Visual Critique & Iterative Evolution

Visual inspection of `r7/renders/compare-ref-vs-3d.png` (Left = `steam_2.jpg`, Right = Our R7 Hero) and `r7/renders/evolution-r1-r7.png` drove three full critique-and-fix passes:

- **Pass 1 → Pass 2 (Lift-to-Function + Lighting & Boulder Craft)**:
  - *Observed Defects*: Pass 1 had milky foreground haze (`luma 0.535`), oversized 13-leaf sprig cards reading as large pale paddles, non-indexed `IcosahedronGeometry` faceted boulders, and 2 machine gate failures (`hillsideMapleGrove` embed, `bronzeIncenseBrazier` clip).
  - *Fixes Applied*: Upgraded Q3 `getAutumnSprigAtlas(512)` to 68 fine serrated small leaves on forked woody twigs; pushed fog aerial onset to `22 m` and dropped `hemi`/`env` fill to restore deep chiaroscuro (`luma 0.344`); rebuilt boulders on smooth welded `SphereGeometry(1, 32, 22)`; fixed both gate failures (`10/10 PASS`).
- **Pass 2 → Pass 3 (Foliage Fresnel Glare & Courtyard Sun Angle)**:
  - *Observed Defects*: Grazing dielectric sky Fresnel (`roughness 0.40`, `envMapIntensity 1.0`) tinted shaded leaf undersides silvery-blue, and `bumpNormal` across alpha-cutout boundaries drew dark card outlines.
  - *Fixes Applied*: Raised dry autumn leaf roughness to `0.68–0.95`, set `envMapIntensity = 0.24`, switched alpha-tested leaf normals to smooth dome-blended vertex normals, and shifted morning sun to `[-0.76, 0.54, -0.26]` so lacy dappled golden shadows sweep across the courtyard earth and pavilion steps.

### Honest Final Dimensional Rubric (0–10, `10 = shipped AAA key art`)

| Dimension | Score | Evidence & Honest Remaining Weakness |
|---|---:|---|
| `composition_framing` | **8.7 / 10** | Hero low-angle framing cleanly pairs the sprawling gnarled dark-bark tree on left-center with the curved grey-tiled Daoist pavilion on the right, misty mountain valley notch, stone lantern & bronze brazier foreground anchors. *Honest weakness*: The hero tree's sweeping upper-right bough sits slightly higher and tighter than `steam_2.jpg`'s ultra-wide twisting horizontal reach, and the lower-left waterfall peek is mostly tucked behind the root boulder outcrop from the exact hero angle. |
| `lighting_value` | **8.6 / 10** | `Golden Autumn Sun` achieves `mean luma 0.3444`, deep shadowed pavilion veranda, gleaming raking highlights along the cylindrical roof tiles, and crisp lacy tree shadows across `top45` and courtyard flagstones; `Crimson Dusk Mist` (`luma 0.2536`) shifts cleanly into rich moody temple lantern warmth. *Honest weakness*: From the low hero angle, the foreground ochre earth sits largely inside the hero tree's canopy shadow rather than showing a wider bright sunlit earth band in the immediate bottom-center foreground like `steam_2.jpg`. |
| `materials_detail` | **8.8 / 10** | All 16 LookDev recipes pass WebGPU & WebGL2 with 0 warnings; Q3 `autumnSubsurfaceFoliage` delivers genuine backlit honey-amber translucency (`pow(sat(dot(V,-L)),3)`), fine 68-leaf silhouettes, and rich golden/russet/olive variation; pavilion `筒瓦`/`瓦当`/rafters/`斗拱` read sharply in `closeup.png`. *Honest weakness*: Very close inspection of the hero tree trunk-to-bough forks still shows minor cylindrical seam creases where primary limbs join the trunk, and distant cliff faces behind the dry stone wall could carry finer rocky crag detail. |
| `atmosphere_depth` | **8.5 / 10** | Height-exponential + aerial mountain mist cleanly separates foreground courtyard, midground pavilion/tree, and distant autumn cliff ridges, paired with 68 GPU-animated drifting sunlit leaves and gorge mist banks. *Honest weakness*: Upper-left sunlit sky glare/halation behind the backlit canopy is subtler than `steam_2.jpg`'s bright bloomed sky breakthrough. |
| `technical_performance` | **9.6 / 10** | `10 / 10` R7 gates PASS; `0` errors/warnings; `0` external network reqs; `335 / 234 FPS` at 720p and `112 / 80 FPS` at Native Retina `2880×1800` on WebGPU / WebGL2 with `mean|ΔRGB| = 0.0009` parity. *Honest weakness*: WebGL2 initial shader compile (`~1.1–1.2 s`) is slightly slower than WebGPU (`~0.76 s`). |
| **Overall** | **8.8 / 10** | Reference-faithful Black Myth: Wukong Purple Cloud Mountain autumn courtyard hitting `112 / 80 FPS` Native Retina `2×` over `file://` with zero detail loss. |
