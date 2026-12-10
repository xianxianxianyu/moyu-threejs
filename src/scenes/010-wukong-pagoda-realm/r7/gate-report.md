# `010-wukong-pagoda-realm` — R7 Gate Report & Honest Step 06 Visual Critique

> **Scene**: 浮屠界 · 深渊青铜巨塔 (*Black Myth: Wukong* — Pagoda Realm)
> **Style Profile**: `photoreal-ornate`
> **Standalone Deliverable**: [`dist-showcase/wukong-pagoda-realm-7r.html`](../../../../dist-showcase/wukong-pagoda-realm-7r.html) (`1,039 KB`, zero external network requests)
> **New Q3 Biome Operator**: [`src/styles/photoreal-ornate/ops/carvedScriptRelief.ts`](../../../styles/photoreal-ornate/ops/carvedScriptRelief.ts)

---

## 1. Gate 0 — Multi-Angle Reference Pack (All 5 Inspected via `read_file`)

All five 1920×1080 official cross-angle references were visually inspected prior to R1 and registered in [`brief.json`](../brief.json):
1. `scene_pagoda_realm.jpg` — Primary upward chasm hero composition: 45 m carved bronze-jade Mani-Wheel Pagoda, foreground openwork cloud-scroll plinth arches, inscribed Buddhist sutra drum, silhouetted Vajra guardian warriors with staffs, spiky multi-tier upper stupa, stratified iron-red canyon walls, upper-left crossed timber scaffold, blinding pale winter sky opening.
2. `great_pagoda.jpg` — Great Pagoda base scale, warm braziers & pale swirling mist.
3. `upper_pagoda.jpg` — Upper Pagoda rust-red frost-dusted cliff paths, twisted forged-iron prison bars, timber posts & glowing woven hanging lanterns.
4. `outside_wheel.jpg` — Fractured basalt/terracotta cliff slabs, carved rock overhangs & warm firelight contrast.
5. `warding_temple.jpg` — Snowy winter chasm rim & freezing pale overcast skylight overhead.

---

## 2. R1–R7 Machine Gates & Runtime Architecture

| Gate | Status | Measured Evidence |
|---|---|---|
| **TypeScript (`npm run typecheck`)** | **PASS** | `0` errors across Q3 op, Q4 design system, materials, assets, R1–R7 pipeline, and showcase |
| **Inventory Coverage** | **PASS** | `3/3` major brief assemblies present (`maniPagoda`, `chasmCliffs`, `prisonWalkways`) |
| **Pagoda Monumental Scale** | **PASS** | `18.8 × 45.2 × 18.8 m` (real-world metric scale matching `brief.json`) |
| **Grounding & Contact** | **PASS** | `maniPagoda` rooted cleanly at `minY <= 0.0 m`; walkways corbelled `-2.4 m` into canyon rock; braziers flush on `chasmFloorHeight()` |
| **Camera Clear** | **PASS** | Hero camera at `(-2.8, 3.6, 13.9)` clear of all occluders (`> 4.5 m` from plinth) |
| **PBR TSL Coverage & Single-Height Bump** | **PASS** | `100%` of scene meshes bound to `wukongPagoda/*` TSL recipes; `normalWrites === 1` (`bumpNormal`); `VolumeNoiseLUT` (`48 ms` bake) + `carvedScriptRelief` (`142 ms` bake) |
| **Lossless `StaticMergeProxy` Parity** | **PASS** | `proxyTriangles === sourceTriangles` (`0` triangles dropped; `0.00000 m` world AABB error; `53` total draws / `0.15 M` tris) |
| **Static Shadows (`StaticShadowBaker`)** | **PASS** | `0` shadow passes/frame in steady state; instant `rebakeKey()` on `Cold Chasm Skylight` ↔ `Crimson Curse Chant` toggle |

---

## 3. Dual-Backend `file://` Verification Matrix (`scripts/verify-showcase.ts`)

Verified directly over `file://` with `--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`:

| Deliverable | Backend | Resolution / DPR | Load | Steady FPS | Draws / Tris | External Reqs | Errors / Warnings | Interactive Checks | Result |
|---|---|---|---|---|---|---|---|---|---|
| `wukong-pagoda-realm-7r.html` | **WebGPU** | `1280×720 @ 1×` | `3034 ms` | **320 FPS** | `53 / 0.15 M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGPU** | **Native Retina `1440×900 @ 2×`** (`2880×1800`) | `957 ms` | **77 FPS** | `53 / 0.15 M` | `0` | `0 / 0` | `dpr(2 → 1.5 → 1)` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGL2** | `1280×720 @ 1×` | `8456 ms` | **261 FPS** | `53 / 0.15 M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGL2** | **Native Retina `1440×900 @ 2×`** (`2880×1800`) | `1001 ms` | **70 FPS** | `53 / 0.15 M` | `0` | `0 / 0` | `dpr(2 → 1.5 → 1)` | **PASS** |

---

## 4. Honest Step 06 Visual Self-Critique (Iterations 1 → 3)

Visual renders inspected directly via `read_file`:
- [`r7/renders/compare-ref-vs-3d.png`](renders/compare-ref-vs-3d.png) (Primary Reference vs R7 WebGPU Hero)
- [`r7/renders/evolution-r1-r7.png`](renders/evolution-r1-r7.png) (R1 → R7 + Crimson Curse Chant progression)
- [`r7/renders/hero.png`](renders/hero.png), [`closeup.png`](renders/closeup.png), [`walkway.png`](renders/walkway.png), [`top45.png`](renders/top45.png), [`overview.png`](renders/overview.png), [`crimson.png`](renders/crimson.png)

### Key Defects Caught & Resolved Across Iterations 1–3
- **Iteration 1 → 2**:
  - `[P0 Symptom]`: `top45` & `overview` cameras sat behind surrounding cliff monoliths; hero `pagodaBronzeScroll` exhibited noisy high-frequency relief aliasing and boxy corner pillar slabs; right cliff wall was overly bright salmon-pink and squeezed the upper sky opening; `?hud=0` still displayed the `Show HUD (H)` button.
  - `-> Layer/Quadrant`: `Q4` (`chasmCliffs.ts`, `maniPagoda.ts`, `wukongPagoda/index.ts`, `lighting.ts`, `brief.json`) + `L4` (`wukong-pagoda-realm-7r.html`).
  - `-> Action`: Opened upper chasm sky aperture; moved key skylight to upper-right `(20, 56, 16)` to rake sunlit left terracotta ledges while dropping the right overhang into shadow; replaced blocky corner fins with curved sculpted lotus-scroll buttresses and lowered `reliefStrength` to `0.42`; positioned `top45` above the chasm rim looking straight down into the abyss; hid `#show` cleanly under `hud-none`.
- **Iteration 2 → 3**:
  - `[P1 Symptom]`: `overview` and `walkway` still grazed a foreground rock edge; Vajra guardian torsos looked somewhat smooth up close; winter zenith sky needed stronger cold skylight contrast.
  - `-> Layer/Quadrant`: `Q4` (`brief.json`, `maniPagoda.ts`, `lighting.ts`).
  - `-> Action`: Repositioned `overview` and `walkway` cleanly inside the chasm aperture; sculpted carved waist belts, chest cuirass bosses, flared helmet brims & shoulder fang spikes on all 6 guardians; increased sky zenith glare (`2.45`) and trimmed cliff bounce (`0.62`).

### Honest Dimensional Rubric (0–10, `10 = Shipped AAA Key Art`)

| Dimension | Score | Concrete Measured Evidence | Remaining Honest Weakness |
|---|---|---|---|
| `composition_framing` | **8.4 / 10** | Dramatic low-angle hero mirrors `scene_pagoda_realm.jpg` upward gaze: openwork cloud-scroll plinth arches foreground, engraved sutra drum mid-lower, silhouetted guardians & spiky 264-tooth stupa rising into pale winter sky, upper-left crossed timber scaffold & hanging catenary chains. | `walkway` preset still shows a foreground canyon rock slope across the lower-left corner, and the right-hand foreground crag in `hero` is slightly less deeply silhouetted than the reference's near-black overhang. |
| `lighting_value` | **8.3 / 10** | Cold high-angle skylight + PMREM IBL + single-bake shadows separate sunlit left terracotta strata from bronze recesses; `Crimson Curse Chant` toggle dramatically illuminates incised sutra characters and prison lanterns in blood-red without blowing out geometry. | The chasm sky opening glare does not yet scatter volumetric god-ray halation softly across the stupa edges (intentionally avoiding fake additive cones). |
| `materials_detail` | **8.7 / 10** | New Q3 `carvedScriptRelief` (`1024×512`) delivers razor-sharp incised Buddhist sutra columns, huiwen key-fret moldings, cloud friezes, and recessed seated-Buddha stupa niches in `closeup.png` & `overview.png`, backed by `VolumeNoiseLUT` + `reliefCavityGoldPolish` + single-height `bumpNormal`. | Close-up procedural guardian armor figures remain simpler than hand-sculpted ZBrush character meshes, and foreground cloud-scroll volute bosses still read slightly smoother than hand-chiseled reference reliefs. |
| `atmosphere_depth` | **8.0 / 10** | Height-balanced `FogExp2`, drifting cold chasm mist wisps, 160 snow/ash motes, brazier embers, and half-res GTAO + selective emissive bloom deliver crisp FG → MG → BG separation in both `skylight` and `crimson` moods. | Mist wisps are intentionally subtle to preserve Native Retina 77 FPS; denser animated volumetric chasm fog would further heighten abyss depth. |
| `performance` | **9.6 / 10** | **320 / 261 FPS** at `1280×720@1×` and **77 / 70 FPS** at Native Retina `1440×900@2×` (WebGPU / WebGL2) with 100% geometry, shadows, and full `AdaptivePostStack` (GTAO + Bloom + SMAA) intact. | Initial WebGL2 720p cold shader compile takes `~8.5 s` before settling to `261 FPS` (`1.0 s` warm Retina load). |
| `delivery` | **9.5 / 10** | Single `1.04 MB` offline HTML (`dist-showcase/wukong-pagoda-realm-7r.html`), `0` external requests, `0` console/page/shader errors or warnings across all 4 `file://` verification runs, Native Retina `2.0×` default. | None blocking; ready for coordinator merge & L2 manifest promotion pass. |
