# 005 Vice Ocean Drive · R7 gate report: optimisation, polish, promotion, R1→R7 strip & standalone HTML

**Result: Gate 7 PASS, 32/32 machine checks.** All 29 R6 checks still pass, plus three new R7 checks: `proxyFidelity`, `budget` and `promotion`. Source: `r7/renders/metrics.json`, produced by `npx tsx scripts/render-vice-7r.ts --rounds r7 --promote` (WebGL2 backend, ephemeral Vite port). 0 console errors, 0 page errors, 0 GL/shader warnings.

**Regression check.** After the last R7 change I re-ran `--rounds r1,r2,r3,r4,r5,r6`: all six passed (14/14, 18/18, 17/17, 7/7, 24/24, 29/29, 0 errors, 0 warnings). Re-rendered R6 `hero`/`top45`/`closeup` are pixel-identical to the committed R6 images (mean, p99 and p99.9 diff all 0). The committed R1–R6 renders were then restored byte-for-byte. Every R7 change is gated by `stage >= 7`, a new `blueHourV4` profile or a new design-system slot, so R1–R6 output is unchanged.

## Audit of the earlier partial R7 work
The previous worker's uncommitted changes were reviewed and replaced:

| Change | Problem | Resolution |
|---|---|---|
| `car_paint_pearl` albedo → `#0a5d6e` | Shared slot: it recoloured the convertible in R4 (LookDev sheet), R5 and R6 | Reverted. New slot `car_paint_teal`, used only from R7 (`brief.cars[].paintR7`) |
| `blueHourV3.atmosphere` density/tint | Changed the R6 look and the R6 `fogDepth` numbers | Reverted. New `blueHourV4` profile for R7 |
| Skyline tower bevel 0.6 → 0 | Applied to every round | Reverted. Not needed for the budget |
| Global `mergeStaticMeshes` in `layout.ts` | Merging the gated world in place removes the `invId` owners, tags and solids that the inventory, focal, pylon, contact and storefront gates read | Replaced by a separate render proxy (below) |
| Regenerated `r6/renders/*` | Rendered with the shared-slot edits above | Restored to the committed R6 renders |
| `patch_layout.ts` | Throwaway script | Deleted |

## Optimisation: 1848 → 324 draw calls, 7.84 M → 2.34 M triangles (hero frame)

| Hero view | R6 | R7 |
|---|---|---|
| First frame (PMREM, all shadow maps, mirror, MRT pass, post) | 1848 draws · 7 840 846 tris | **324 draws · 2 339 780 tris** |
| Steady frame (what the interactive build pays per frame) | (same: R6 re-rendered 7 shadow maps per camera per frame) | **249 draws · 1 707 342 tris** |
| Scene drawables · triangles | 533 · 1 395 262 | 121 proxy drawables · 1 106 558 |

How:
1. **Render proxy** (`optimize.ts`, `buildRenderProxy`). The tagged world stays the gate, inventory, light-anchor and asset-catalog source; the renderer draws a proxy. Static meshes are merged per (material, shadow flags, layer mask). Spot-shadow casters are additionally chunked into 30 m street sections so each streetlight frustum culls. Instanced sets (chairs, tables, lamps, umbrellas, 110 leaflets) and sprites are kept as they are. The palm-breeze and tyre-tread recipes pattern in asset-local space, so the proxy writes the pre-merge position into an `assetLocal` attribute. This keeps the bake lossless (`proxyFidelity`: 490 meshes merged into 98, 22 instanced + 1 sprite kept, equal triangle count, equal world AABB).
2. **Shadow maps once.** The lights and geometry are static, but R6 re-rendered the sun and the six streetlight shadow maps for both the mirror camera and the main camera on every frame. R7 sets `autoUpdate = false` / `needsUpdate = true`, so each map renders once.
3. **Per-light caster layers** (`ds.optimize.r7`). The sun (7° elevation, behind the hotel row) draws hotels, backdrop and rear blocks, towers and neon. The streetlight spots draw cars and terrace furniture. Every exclusion was A/B-rendered against the all-casters render, with hero/top45/closeup diffs measured. Each step measured mean 0, p99.9 ≤ 0.0013, with one exception: the initial merge-plus-shadow-once step against the all-casters render (top45: 0.07% of pixels differ by more than 5%).
4. **Mirror skip.** Clutter, palms and the seawall are left out of the road-mirror pass (layer `mainOnly`); the measured image diff is 0. Facades, cars, neon and skyline stay in the mirror, because removing them measurably changed the hero and closeup.
5. **Instanced steam.** The 20 puffs render as one instanced `Sprite` (`count = 20`) instead of 20 sprites with 20 materials.
6. **Sub-pixel subdivision trims.** Seawall and glass-block bevels go from 2 to 1 segments, and palm leaflet blades from 4 to 3 segments. The scene drops from 1.39 M to 1.11 M triangles. Hero silhouettes and the neon tubes are untouched.

## Polish
- **Convertible paint.** New `car_paint_teal` slot (`#00566a`, `metallic: 1`) on the `vice7r/car-paint` recipe's new `metallicBaseCoat` layer (stage 7). The base coat has hue-tinted F0 from aluminium flakes and darkens toward grazing angles, flake glints add sparkle, and the clearcoat 1.0 lacquer, beads and pearl iridescence stay on top. Metalness stays 0 inside the dielectric L0 bounds (`materialLint` 0 errors). `blueHourV4.heroKickGain` = 1.8 strengthens the two R6 kick and rim spots so the clearcoat carries the café glow and a cool rim highlight.
- **top45 contrast.** `blueHourV4.atmosphere` sets density 0.0014, height falloff 0.035 and tint 0.30, so elevated views see less mauve haze. Measured on top45 (mean, std, saturation): whole frame 0.241/0.079/0.208 → 0.200/0.087/0.254, lawn saturation 0.093 → 0.157, roof saturation 0.294 → 0.387. `fogDepth` still passes: 0.026 at 20 m, 0.608 at 700 m, 0.237 at a 600 m tower top. `farEdge` max row jump is 0.0032.

## Promotion
`--promote` writes manifests only after every other R7 gate has passed in the same run. The `promotion` gate then re-reads both files from disk:
- `src/assets/manifest.json`: all 10 `vice7r/*` assets `"status": "promoted"`, each with `promotion: { round: "r7", gatesPassed, evidence }`, and realDims within 1 cm of the live assets.
- `src/materials/manifest.json`: all 20 `vice7r/*` recipes carry `lookdev: { status: "verified" }`, citing the passing R4 LookDev run (`r4/renders/metrics.json`, every recipe on sphere, rounded cube and bevel plate) and the R7 integration run.
- The `assetManifest` gate now accepts `candidate` or `promoted` in every round (promotion is monotonic), so R5 and R6 keep passing after promotion.

## Machine gates
| Gate | Result | Value |
|---|---|---|
| inventory · contact · clipping · cameraClear | PASS | 90/90 ids · 267 anchors, max 0.0159 m · 0 pairs · 0 |
| occlusion · voidRays · focalCoverage · palmCorners | PASS | 0.0% · 0/0/0 · 0.378 · 0/96 |
| pylonUncropped · storefrontDepth · scale · assetMeta | PASS | 78 px sky margin, 8/9 visible · min 1.65 m · max err 4% · 92 entries |
| dressing · post · fogDepth | PASS | 110/10/20/20 · mrt → gtao → bloom(emissive) → grade → agx+vignette → smaa · 0.026 / 0.608 / 0.237 |
| materialLint · normalComposition · pbrCoverage | PASS | 20 recipes / 81 slots, 0 errors · 79 materials, 0 violations · 512 meshes, 20/20 recipes |
| reflector · reflectorContent | PASS | 5 receivers, 0 receiver draws in mirror passes · mirror luma 0.177 |
| assetManifest · **proxyFidelity** | PASS | 10/10 · 513 drawables → 121, 1 106 558 = 1 106 558 tris, same AABB |
| lumaContract · warmCool | PASS | 0.330 / 0.200 / 0.369, 0 near-black, 0 clipped · hero 33.5% / 45.4% |
| flatBlocks · tiling · bloomHalo · farEdge | PASS | 6.9% / 7.7% · 0.016 / 0.197 · ring ×1.186, frame ×1.026 · 0.0032 |
| pairwiseDiff · **budget** · console · **promotion** | PASS | 0.166 / 0.113 / 0.184 · 324 draws, 2.34 M tris (< 350, < 2.5 M) · 0 / 0 · 10 promoted, 20/20 verified |

## Standalone single-file HTML
`dist-showcase/vice-ocean-drive-7r.html` (1 136 821 bytes), plus an identical copy at `r7/vice-ocean-drive-7r.html`. Build: `npx vite build -c vite.vice-7r-showcase.config.ts`. The build uses `vite-plugin-singlefile` with `assetsInlineLimit: Infinity`, `cssCodeSplit: false`, `modulePreload: false` and `emptyOutDir: false`, so the wukong showcase is kept. On Vite 8 / Rolldown, `inlineDynamicImports: true` is ignored with a warning; its replacement `codeSplitting: false` is set instead. The page loads no fonts, textures or CDNs, and every material is procedural TSL.

Features:
- Damped OrbitControls with an eye-height ground clamp (1.1 m above the walkable surface) and a facade clamp.
- 5 eased presets (smootherstep, 1.8 s): Ocean Drive Hero, Convertible & Neon Closeup, Café Terrace, Aerial 45°, Beach Dusk Wide.
- `Cinematic Post: On / Off` toggle.
- Hide / Show HUD button (and the `H` key). The frosted HUD shows the backend, live FPS, an AgX badge and the L0→L3 design system with the promoted asset and verified material catalog.
- `ANIMATE = 1` live motion: palm breeze, neon hum and flicker, candle and lamp flicker, rising steam.
- Automatic WebGPU with WebGL2 fallback; `?backend=webgl` forces WebGL2.

`npx tsx scripts/verify-vice-7r-showcase.ts` runs over `file://` with one fresh Chromium per backend:

| | Default (auto) | `?backend=webgl` |
|---|---|---|
| Active backend | **WebGPU** | **WebGL2** |
| Load to first presented frames | 3219 ms | 5247 ms |
| FPS (headless, 1280×720) | 60 | 52 |
| Draws / triangles per frame | 240 / 2.22 M | 240 / 2.22 M |
| External requests (non file/data/blob) | 0 (schemes: `file`) | 0 |
| console.error · pageerror · warnings | 0 · 0 · 0 | 0 · 0 · 0 |
| 5 presets non-blank / min pairwise diff | yes / 0.112 | yes / 0.112 |
| Mouse-drag orbit diff | 0.179 | 0.183 |
| Post toggle diff | 0.036 | 0.036 |
| Ground clamp (min eye clearance) | 1.10 m | 1.10 m |
| Hide HUD | works | works |

Evidence: `r7/renders/standalone-verify.png` and `standalone-presets.png` (screenshots of the real page), plus `standalone-verify.json`.

## Visual self-audit (every R7 PNG opened)
- **hero.png**: Composition unchanged from R6. The convertible now reads as a deep teal metallic car with clearcoat highlights and a warm kick along the flank, instead of cream plastic. Neon, the wet-road streaks and the bloom match R6.
- **closeup.png**: The teal lacquer shows a specular streak and a cool rim along the rear wing, with a glowing tail band. At this distance it still leans blue-teal more than a jewel-like candy finish.
- **top45.png**: Less mauve wash. Roofs, the lit street, the lawn and the café dots separate more clearly than in R6. The frame is darker overall (luma 0.200, gate floor 0.18) and the lawn is still a dark olive.
- **overview.png / plan.png / reflection.png / hero-nopost.png**: Consistent with R6. The plan's streetlight pools and car and furniture contact shadows are intact.
- **compare-r6-r7.png**: Side-by-side confirms the only intended deltas: the car paint and the top45 haze.
- **evolution-r1-r7.png**: A labelled 4×2 grid (3906×1218) of R1 whitebox, R2 blockout, R3 clay lighting, R4 LookDev sheet, R5 material integration, R6 atmosphere and post, and R7 final.
- **standalone-verify.png / standalone-presets.png**: The real page on both backends, with the HUD, the post-off frame and the after-orbit frame. All five presets frame their subjects: the café preset looks down the terrace from the sidewalk, and the beach preset frames the palm line and hotel row over the sand.

## Remaining issues (honest)
- Shadow maps are baked once, so the frond breeze does not animate the shadows. Palms are no longer sun casters (measured 0 image diff at the gated cameras: the hotel shadow covers them at 7° sun).
- top45 still carries some violet haze over the far west lots, and its lawn reads dark.
- Steam stays subtle in stills (motion only in the showcase); no DOF or TRAA.
- Headless FPS is a lower bound for interactive smoothness; it is not a measurement on a user GPU.
