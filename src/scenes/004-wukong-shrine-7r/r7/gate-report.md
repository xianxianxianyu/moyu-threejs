# Gate 7 — R7 Optimisation, Asset Promotion & Standalone HTML · PASS (47/47)

Commands, in order:
1. `npx vite build --config vite.wukong-7r-showcase.config.ts`, then copy `dist-showcase/wukong-shrine-7r.html` to `r7/wukong-shrine-7r.html`.
2. `npx tsx scripts/verify-wukong-7r-showcase.ts` drives the built file over `file://` and writes `renders/standalone-*.png` and `standalone-metrics.json`.
3. `npx tsx scripts/render-7r.ts --round r7` runs Gate 7, which reads `standalone-metrics.json`.

The renders are in `renders/`:
- `hero.png`, `top45.png`, `closeup.png`, `overview.png`
- `hero-dawn.png`, the 晨雾金光 Dawn Mist mood
- `evolution-r1-r7.png`: R1, R2, R3 heroes, the R4 LookDev sheet, R5, R6, R7 heroes and the R7 dawn hero, at native 1280 px per tile
- `standalone-verify.png` (HUD on both backends) and `standalone-presets.png` (5 presets, orbit, dawn and post-off on both backends)
- `hero-postoff.png`, `depthmask-hero.png`, `idmask-*.png`, `metrics.json`, `standalone-metrics.json`

Scoring is in `score.json`, with an overall score of 7.9 out of 10.

## Optimisation (`optimize.ts`)
| Per frame, all passes (hero) | R6 | R7 |
|---|---|---|
| Draw calls | 328 | 232 |
| Triangles | 2.27 M | 2.26 M |
| Static meshes | 125 | 71 |

- **Spatially clustered static merge.** Static meshes that share material, shadow flags, layers and attribute layout are merged, but only within clusters no wider than 20 m (`MERGE_CLUSTER_SIZE`). Cluster sizes of 6, 12 and 20 m were measured at 303, 276 and 232 draws on the hero; only 20 m fits the draw-call budget.
  - The partial R7 attempt merged per material across the whole scene: 178 draw calls but 2.83 M triangles. The six pines' needles became one mesh, so the main, moon-shadow and reflector cameras could no longer cull the pines they do not see.
  - That attempt also cut pine needle tufts from 120 to 70 per pad to get back under budget. That would have changed R6's look, so it was reverted.
- **Roof leaves the alcove cube shadow.** The alcove light sits under the cedar ceiling, so the 56.8 k-triangle roof (76 瓦当 included) cannot occlude anything that light reaches. It was still drawn into all six cube faces, which cost about 340 k triangles a frame. `assignLayers(…, { roofCastsAlcove })` keeps it for R6 and drops it from R7.
- **Moon shadow pass.** This is now the largest cost: about 1.05 M triangles of pines, bamboo and boulders inside the 44 m shadow box. It is unchanged.

## Machine checks
All R1–R6 checks still pass on the R7 build: inventory, contact (33 of 33), clipping, void rays, occlusion, focal area 40.7 %, luma contract, G5 censer/idol/flat blocks, G6 bloom and atmospheric depth. The new checks are below.

| Check | Result | Threshold |
|---|---|---|
| g7/draw-calls | 232 | < 250 |
| g7/triangles | 2,261,931 | < 2,500,000 |
| g7/fidelity-vs-r6 (per view vs committed R6 frame) | mean \|Δrgb\| hero 9e-6, top45 9e-6, closeup 6e-6; changed pixels ≤ 0.0015 % | ≤ 0.002, ≤ 0.1 % |
| g7/dawn-mood | mean 0.344, clipped 0 %, black 0 %, Δ vs twilight 0.156, warm 59.1 % vs 4.1 % | 0.18–0.38, < 1.5 %, < 10 %, ≥ 0.04, warmer |
| g7/standalone-html | pass, 0 failed checks | `standalone-metrics.json` pass |
| Console / pageerror / GL warnings | 0 / 0 / 0 on WebGL2 | 0 |

The fidelity check is new in R7. Without it the optimisation rests on "same code, fewer draws"; with it, R7 is shown to render the R6 frames, up to about 10 pixels per frame that differ by at most 0.1 at shadow edges.

## Standalone HTML (`dist-showcase/wukong-shrine-7r.html`, 1,098,799 B)
- **Build.** `vite-plugin-singlefile` with `cssCodeSplit: false`, `modulePreload: false`, `assetsInlineLimit: Infinity` and `emptyOutDir: false`.
  - The partial R7 build emptied `dist-showcase/` and deleted the committed v3 `showcase.html`. That file was restored, and `emptyOutDir: false` keeps it.
  - `inlineDynamicImports: true` is spelled `output.codeSplitting: false` under Vite 8 / Rolldown. Vite ignores the old key with a warning.
- **Scene.** It is the same R7 scene, materials, atmosphere and post as the Gate 7 renders. There are no textures, fonts or CDN imports.
- **URL strings.** The file contains 3 URL strings, all from three.js source (a shadertoy credit, a GitHub issue link and the XHTML namespace). None is fetched: the verifier saw 0 requests outside `file:`, `data:` and `blob:`.
- **Features.**
  - Damped OrbitControls, clamped to 1.2–38 m distance and a 0.15–0.53π polar range, with the target kept inside the shrine grounds and the eye at least 0.35 m above the terrain.
  - Five eased presets (1.6 s cubic): 土地庙全景 Hero, 青铜香炉与神龛 Censer & Idol, 古道湿阶 Mossy Steps (new low camera up the stair), 黑风山谷俯瞰 Aerial 45° and 古松竹影侧望 Pine & Bamboo (new, from the left plaza across the bamboo).
  - The 暮色月影 Twilight / 晨雾金光 Dawn Mist toggle and the Cinematic Post On/Off toggle.
  - A collapsible frosted-glass HUD with backend, FPS, AgX, live draw calls and triangles, load time and the L0→L3 layer breakdown. Hide HUD is on the button or the H key; keys 1–5 select presets.
  - Live wind sway, embers, wisp, smoke, mist drift and flame flicker.
  - WebGPU by default, with `?backend=webgl` forcing WebGL2.

| `file://` run | Backend | FPS (1280×720) | Load | Draws / tris | External req. | Errors / pageerrors / GL warnings | Checks |
|---|---|---|---|---|---|---|---|
| default | WebGPU (Apple Metal adapter) | 60 (vsync) | 2.67 s | 233 / 2.26 M | 0 | 0 / 0 / 0 | 9/9 |
| `?backend=webgl` | WebGL2 | 26 | 3.10 s | 233 / 2.26 M | 0 | 0 / 0 / 0 | 9/9 |

Each run checks:
- HUD collapse, hide and show, and a backend badge that matches the live backend.
- All 5 presets are non-blank (mean > 0.03, σ > 0.02) and pairwise distinct (thumbnail Δ ≥ 0.02; the closest pair, steps and aerial, measured 0.040).
- A mouse-drag orbit changes the frame (Δ 0.094, threshold > 0.05).
- Dawn Mist changes the frame (Δ 0.157), and toggling back returns to twilight (Δ 0.002).
- Post Off changes the frame (Δ 0.050).
- Consecutive frames differ, so the scene is animating.
- The run stays offline and the console stays clean.

Across both runs, `r7/wukong-shrine-7r.html` is byte-identical to the dist file (sha256 matches) and `?backend=webgl` reports WebGL2.

Two early runs (verifier and probe) measured WebGPU at 3 fps in both headless and headed Chromium on the Metal adapter. Reruns of the byte-identical file measured a steady 60 fps, so the cause was not isolated. A sibling worker was rendering on the same GPU at the time, so contention is the likely cause [INFERENCE].

R1–R6 were re-run on this code and still pass 17/17, 19/19, 29/29, 15/15, 37/37 and 42/42. Their committed renders were kept.

## Promotion
- **Assets.** `src/assets/manifest.json` marks all 13 `wukong7r/*` assets `"status": "promoted", "promotedIn": "r7"`. That is the 10 R1–R5 assets plus `offeringCup`, `incenseBundle` and `stoneTablet`, which were added to the manifest with factory, file, dims and materials. All 13 pass contact, clipping, asset-dims and material-coverage in this gate.
- **Materials.** `src/materials/manifest.json` gives all 13 `wukong7r/*` recipes a `lookdev` block: `status: verified`, `gate: r4`, plus the AOV-measured roughness p2–p98, σ, albedo and metalness from `r4/renders/metrics.json`. The block is typed on `Recipe`.

## Dawn Mist
- **Before R7.** The `dawn` set from R6 had never been rendered. Its first frame was over-exposed: mean 0.405, above the 0.38 ceiling.
- **Retune.** In `design-system`:
  - Exposure goes from 1.25 to 0.98.
  - The sun is warmer (`#ffc27a`) and stronger (2.4 → 3.2).
  - The hemisphere fill drops from 0.55 to 0.45.
  - Warm lights are scaled by 0.6.
  - The fog is a lighter, lower veil: `#9a7f62`, density 0.034, falloff 0.2, mist `#e3c9a4` at 0.46.
- **Result.** The final frame lifts the cliffs into warm sun-washed stone with a low amber haze. The lanterns and alcove still glow, and the shrine stays the focal point.

## Visual self-audit
- **Twilight hero, top45 and closeup** are the R6 frames. Mossy steps, the hammered bronze censer, the bearded Keeper in the cedar alcove, the 76 瓦当, the embers, the smoke, the ridge fog, GTAO, emissive bloom and SMAA are all unchanged.
- **The evolution strip** reads as a clear progression: grey whitebox, colour blockout, neutral lighting, the material lab, materials in scene, then atmosphere and post. R6 and R7 are intentionally the same picture.
- **Honest weak points:**
  - Dawn Mist reads as low warm sun with a light haze. It is not a thick valley mist, and the sky above the cliff is still fairly blue.
  - Dragging the orbit camera into a pine canopy shows faceted needle-pad cores. The orbit clamps stop terrain clipping, not close foliage.
  - The Pine & Bamboo preset spends its right half on a plain cliff face.
  - Top45 is still close to monochrome blue.
  - The wisp is a thin strand.
  - WebGL2 runs at 26 fps at this size.
