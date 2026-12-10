# `006-shinkai-coastal-anime` — Batch 1 Gate Report (Style Profiles + R1–R4 LookDev)

## Part A: Orthogonal L2 Style Profile System (`src/design-system/styles/`)

Added typed Style Profile registry (`src/design-system/styles/index.ts`) with 4 declarative profiles, 100% backward-compatible with `004-wukong-shrine-7r` and `005-vice-ocean-drive-7r`:

| Style Profile | Shading Model | Luma Contract (`mean`) | Near-Black Max | Archetype |
|---|---|---|---|---|
| `photoreal-ornate` | `pbr-metallic-roughness` | `0.18 – 0.38` | `10%` | Black Myth: Wukong (`004`) |
| `photoreal-gritty` | `pbr-metallic-roughness` | `0.16 – 0.36` | `12%` | Battlefield tactical realism |
| `photoreal-cinematic` | `pbr-metallic-roughness` | `0.18 – 0.40` | `10%` | GTA 6 Ocean Drive (`005`) |
| `anime-painterly` | `tsl-painterly-cel-gradient` | `0.35 – 0.62` | `3%` | Makoto Shinkai / Ghibli coastal (`006`) |

---

## Part B: `006-shinkai-coastal-anime` Round-by-Round Machine Gates (R1–R4)

| Round | Stage | Machine Gates | Key Measurements | Visual Evidence |
|---|---|---|---|---|
| **R1** | Whitebox & Scale | **6/6 PASS** | Inventory `100%` (37/37), Contact `0` floating (`maxAbsDyM = 0.000 m`), Clipping `0`, `cameraClear = 0`, `voidRays = 0`, `heroSkyFrac = 0.34` | `r1/renders/hero.png` |
| **R2** | Silhouette & Blockout | **8/8 PASS** | 8 parametric L2 assets under `src/assets/anime6r/` (37 instances), `assetDims` `7/7` buildings within tolerance, `110,880` normal-transferred foliage tris, organic puddles, sculpted curving headland & 42 coastal village houses | `r2/renders/hero.png`, `r2/renders/top45.png`, `r2/renders/closeup.png` |
| **R3** | Neutral Clay Lighting & Value | **6/6 + Luma PASS** | Neutral `#9a9a9a` clay (`roughness 0.78`), coastal afternoon sun + azure sky PMREM IBL + `StaticShadowBaker` (`1` managed directional light), `anime-painterly` luma `mean = 0.5361`, `nearBlack = 0.0`, `clip = 0.0` | `r3/renders/hero.png`, `r3/renders/top45.png`, `r3/renders/closeup.png` |
| **R4** | Anime Painterly LookDev Lab | **5/5 PASS (WebGPU + WebGL2)** | 12 `anime6r/*` TSL recipes `100%` `VolumeNoiseLUT`-backed, `0` normal-overwrite violations, `0` uniform-roughness recipes, `0` `lintAnime6r()` errors, `0` console/page/shader warnings on **both WebGPU (`mean 0.3348`) and WebGL2 (`mean 0.3347`)** | `r4/renders/lookdev-sheet.png` |

---

## Step 06 Honest Critique & Fault Routing (Before Batch 2 R5–R7)

- **[Composition]**: Sweeping coastal perspective matches Image #3 closely (left turquoise bay + curving white hillside town, receding boardwalk with diagonal railing shadows & organic puddles, stepped concrete terrace + AC units + multi-story awnings + normal-transferred foliage puffs + soaring utility poles & catenary wires). Minor tweak for R5/R6: trim `pole_fg_terrace` height by ~0.6 m or tilt hero camera slightly upward so top crossarms breathe comfortably beneath the R6 cumulus clouds & double rainbow.
- **[Materials / LookDev]**: All 12 `anime6r/*` recipes cleanly exhibit luminous cobalt-violet shadows (`#5063a2`), warm apricot highlights (`#fff0d8`), three-stop Shinkai foliage transitions (`#daf25c` -> `#3ca164` -> `#255c7e`), turquoise sea glints, and sky/rainbow puddle sheen on both WebGPU and WebGL2. During R5 full-scene integration, wire `DirtyPlanarReflector` onto wet boardwalk puddles and tune warm sunlit wall bounce against the full coastal sky.
