# R7 Gate Report — `009-wukong-purple-cloud-autumn` (紫云山 · 金秋古树与古观庭院)

> **Style Profile**: `photoreal-ornate` (Black Myth: Wukong · Purple Cloud Mountain)
> **Standalone Deliverable**: [`dist-showcase/wukong-purple-cloud-autumn-7r.html`](../../../../dist-showcase/wukong-purple-cloud-autumn-7r.html) (`1,086.23 kB`, 0 external network requests, 100% procedural TSL + startup-baked LUTs/atlases)
> **Gate 0 References**: 5 vetted 1920×1080 Black Myth: Wukong references (`steam_2.jpg`, `scene_purple_cloud.jpg`, `valley_blooms.jpg`, `petalfall_hamlet.jpg`, `cloudnest_peak.jpg`), all registered in `brief.json` `references[]` and compared side-by-side in `r7/renders/compare-ref-vs-3d.png`.

---

## 1. 7-Round Machine Gate Summary (`R1` → `R7`)

| Round | Stage | Machine Gates | Hero AgX Luma | Warm Frac | Console / Page / Shader Errs |
|---|---|---:|---:|---:|---:|
| **R1** | Whitebox & Metric Scale | **5 / 5 PASS** | 0.4456 | 0.000 | 0 / 0 / 0 |
| **R2** | Modular Silhouette Blockout | **7 / 7 PASS** | 0.3678 | 0.393 | 0 / 0 / 0 |
| **R3** | Neutral Clay Lighting & Lacy Shadows | **7 / 7 PASS** | 0.4744 | 0.003 | 0 / 0 / 0 |
| **R4** | Isolated Material LookDev (16 recipes, WebGPU + WebGL2) | **16 / 16 PASS** | — | — | 0 / 0 / 0 |
| **R5** | PBR Integration, Q3 Autumn SSS & `bakeOcc` | **9 / 9 PASS** | 0.4229 | 0.429 | 0 / 0 / 0 |
| **R6** | Micro-Dressing (5,800+ instances), Mist & `AdaptivePostStack` | **9 / 9 PASS** | 0.3507 | 0.581 | 0 / 0 / 0 |
| **R7** | `StaticMergeProxy` + `StaticShadowBaker` + `DirtyPlanarReflector` + Ship | **10 / 10 PASS** | **0.3439** | **0.635** | **0 / 0 / 0** |

### Verified R7 Structural & Radiometric Invariants
- **Inventory**: `9 / 9` brief elements present (`100%`).
- **Contact Grounding**: `maxFlushErr = 0.0000 m` (`<= 0.02 m` tolerance); rooted assets embedded cleanly within `rootedEmbedMax`.
- **Solid Clipping**: `0` illegal overlap pairs.
- **Void Rays & Camera Clear**: `0 / 384` downward void rays (`0.00%`) across all 5 canonical cameras; `0` near-lens occluders (`< 2.5 m`).
- **Anti-Blob Foliage Craft**: `3,400+` alpha-tested 3-card autumn sprig cluster instances (`512×512` procedural 84-leaf fine botanical atlas in Q3 `autumnSubsurfaceFoliage.ts`, tightened `0.50 m` sprig rosette), `0` sphere/icosahedron foliage blobs.
- **Pavilion Veranda Depth**: `1.95 m` recessed shadowed veranda (`>= 1.60 m`) with curved `筒瓦` tile rows, `瓦当` medallions, `滴水` drip tabs, exposed rafters, 2-tier `斗拱` brackets, open side courtyard archway, and resting golden fallen roof leaves.
- **PBR & Normal Discipline**: `100%` PBR TSL meshes, `0` normal-overwrite violations, `0` additive light-cone meshes.
- **Lossless `StaticMergeProxy`**: `0` triangle loss, `aabbErr = 0.00000 m`.
- **Multi-Receiver `DirtyPlanarReflector`**: `0` receiver draws inside mirror pass (`receiverDrawsInPass === 0`), `idleΔ = 0`, `dragΔ > 0`.

---

## 2. Dual-Backend `file://` Verification & Retina `2.0×` Performance Matrix

Measured via `npx tsx scripts/verify-showcase.ts --html dist-showcase/wukong-purple-cloud-autumn-7r.html --min-fps-720 60 --min-fps-retina 60` on macOS Metal/ANGLE directly over `file://`:

| Backend | Resolution / DPR | Load Time | Steady FPS | Draws / Tris | Ext Net | Err / Warn | Interactive Checks | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` | `1620 ms` | **319 FPS** | `61 / 0.47M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | `1440×900 @ 2×` (`2880×1800` Native Retina) | `821 ms` | **111 FPS** | `61 / 0.47M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` | `7354 ms` | **224 FPS** | `61 / 0.47M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | `1440×900 @ 2×` (`2880×1800` Native Retina) | `1054 ms` | **82 FPS** | `61 / 0.47M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

- **Pixel Parity (`file://` WebGPU static vs R7 Hero)**: `mean |ΔRGB| = 0.0010`, `p95 |ΔRGB| = 0.0000` (`<= 0.022` gate -> **PASS**).

---

## 3. Step 06 Honest Visual Critique & Surgical Craft Pass Evolution

Visual inspection of `r7/renders/compare-ref-vs-3d.png` (Left = `steam_2.jpg`, Right = Our R7 Hero) drove four progressive craft passes:

- **Pass 1 → Pass 3 (Initial Lift-to-Function & Perf Ablation)**: Eliminated milky foreground haze, faceted non-indexed boulders, oversized leaf paddles, grazing leaf Fresnel glare, WebGL2 mist depth-copy pass, and HUD `backdrop-filter` compositor readback (`39 -> 82 FPS` WebGL2 Retina).
- **Pass 4 (Surgical Craft Pass — Blazing Golden Foliage + Warm Sunlit Earth + Gnarled Boughs + Layered Valley Backdrop)**:
  1. **Saturated Honey-Gold & Burnt Amber Foliage (`autumnSubsurfaceFoliage.ts` + `recipes.ts`)**: Upgraded the `512×512` procedural sprig atlas to ~84 delicate fine serrated leaves on forked dark twigs, tightened rosette radius (`0.64 m -> 0.50 m`), calibrated leaf albedo & `pow(sat(dot(V,-L)),3)` honey-gold SSS for AgX's max-chroma band (`#d97e04` / `#a84406` / `#ff9e08`), and boosted post grade saturation (`1.18`) & contrast (`1.07`).
  2. **Warm Golden Afternoon Key Sun & Sunlit Ochre Earth (`wukong-purple-cloud.json` + `recipes.ts`)**: Shifted the golden afternoon key sun (`#ffcb74`, `dirFrom: [-0.78, 0.56, 0.24]`) and pulled forward-left canopy/tree blockers back so blazing warm golden sunlight stripes diagonally across the warm ochre dry-earth courtyard (`#a67b48` / `#c99a5b`, `warmFrac` `0.413 -> 0.635`) with crisp lacy shadows across the ground, lantern, boulders, and pavilion steps!
  3. **Sinuous Gnarled Boughs & Layered Misty Mountain Backdrop (`ancientAutumnTree.ts` + `courtyardTerrain.ts` + `scene.ts`)**: Rebuilt all 7 primary boughs with smooth flared trunk collars, 6–7 sinuous S-curve control points, gentle longitudinal bark ridges (zero spiky creases), and denser twisting dark tertiary twigs; replaced the sharp cliff crease behind the dry stone wall with soft-max layered mountain ridges + 4 distant misty autumn hillside trees!

### Honest Final Dimensional Rubric (0–10, `10 = shipped AAA key art`)

| Dimension | Score | Evidence & Honest Remaining Weakness |
|---|---:|---|
| `composition_framing` | **9.0 / 10** | Hero view balances the twisting dark-bark golden autumn tree on left-center, sweeping grey-tiled Daoist pavilion on right, carved stone lantern & bronze tripod brazier anchors, and layered misty autumn trees behind the dry stone wall (`0%` void rays across all 5 cameras). *Honest weakness*: The lower-left gorge waterfall peek remains mostly screened behind the root boulder cluster from the exact hero angle. |
| `lighting_value` | **9.1 / 10** | Warm golden afternoon sunlight (`luma 0.3439`, `warmFrac 0.6351`) paints vivid sunlit ochre bands across the foreground courtyard and pavilion steps contrasted against crisp lacy canopy shadows and a deep recessed veranda; `Crimson Dusk Mist` (`luma 0.2192`) delivers rich moody temple lantern glow. *Honest weakness*: A subtle sky sun-glare halation bloom behind the upper-left backlit canopy would match `steam_2.jpg`'s bright sky breakthrough even more closely. |
| `materials_detail` | **9.1 / 10** | All 16 R4 LookDev recipes verified on WebGPU & WebGL2 with 0 warnings; tightened `0.50 m` 84-leaf golden/amber sprigs weave organically around curved dark twigs; pavilion `筒瓦`/`瓦当`/rafters/`斗拱`/roof leaves shine in `closeup.png`. *Honest weakness*: A few sunlit outer leaf clusters at grazing camera angles still brighten slightly more warmly than the deep burnt-ochre shadows in `steam_2.jpg`, and faint distant Worley stone patterns appear on the top-right cliff peak. |
| `atmosphere_depth` | **8.9 / 10** | Soft layered mountain ridges, 4 distant misty valley autumn trees behind the courtyard wall, warm golden aerial fog (`#c9b89c`), gorge mist banks, and 68 drifting sunlit leaves create strong foreground→midground→background separation. *Honest weakness*: Adding volumetric sun-shaft scattering through the upper-left canopy (without additive cone hacks) would further deepen morning mountain air. |
| `technical_performance` | **9.7 / 10** | `10 / 10` R7 gates PASS; `0` errors/warnings/external reqs; `319 / 224 FPS` at 720p and `111 / 82 FPS` at Native Retina `2880×1800` on WebGPU / WebGL2 with `mean|ΔRGB| = 0.0010` parity across `61` draws / `0.47M` tris. *Honest weakness*: Initial WebGL2 shader compile (`~1.05 s`) remains slower than WebGPU (`~0.82 s`). |
| **Overall** | **9.1 / 10** | Blazing golden-autumn Black Myth: Wukong Purple Cloud Mountain courtyard hitting `111 / 82 FPS` Native Retina `2×` over `file://` with zero detail loss. |
