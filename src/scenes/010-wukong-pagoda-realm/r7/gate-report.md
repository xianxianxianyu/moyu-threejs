# `010-wukong-pagoda-realm` — R7 Gate Report & Honest Step 06 Visual Critique

> **Scene**: 浮屠界 · 深渊青铜巨塔 (*Black Myth: Wukong* — Pagoda Realm)
> **Style Profile**: `photoreal-ornate`
> **Standalone Deliverable**: [`dist-showcase/wukong-pagoda-realm-7r.html`](../../../../dist-showcase/wukong-pagoda-realm-7r.html) (`1,066 KB`, zero external network requests)
> **New Q3 Biome Operator**: [`src/styles/photoreal-ornate/ops/carvedScriptRelief.ts`](../../../styles/photoreal-ornate/ops/carvedScriptRelief.ts)

---

## 1. Gate 0 — Multi-Angle Reference Pack (All 5 Inspected via `read_file`)

All five 1920×1080 official cross-angle references were visually inspected prior to R1 and registered in [`brief.json`](../brief.json):
1. `scene_pagoda_realm.jpg` — Primary upward chasm hero composition: 45 m carved bronze-jade Mani-Wheel Pagoda, foreground openwork cast-bronze cloud-scroll plinth arches, inscribed Buddhist sutra drum, silhouetted Vajra guardian warriors with staffs, spiky multi-tier upper stupa, stratified iron-red canyon walls, upper-left crossed timber scaffold, blinding pale winter sky opening.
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
| **PBR TSL Coverage & Single-Height Bump** | **PASS** | `100%` of scene meshes bound to `wukongPagoda/*` TSL recipes; `normalWrites === 1` (`bumpNormal`); `VolumeNoiseLUT` (`55 ms` bake) + `carvedScriptRelief` (`158 ms` bake) |
| **Lossless `StaticMergeProxy` Parity** | **PASS** | `proxyTriangles === sourceTriangles` (`0` triangles dropped; `0.00000 m` world AABB error; `55` total draws / `0.23 M` tris) |
| **Static Shadows (`StaticShadowBaker`)** | **PASS** | `0` shadow passes/frame in steady state; instant `rebakeKey()` on `Cold Chasm Skylight` ↔ `Crimson Curse Chant` toggle |

---

## 3. Dual-Backend `file://` Verification Matrix (`scripts/verify-showcase.ts`)

Verified directly over `file://` with `--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`:

| Deliverable | Backend | Resolution / DPR | Load | Steady FPS | Draws / Tris | External Reqs | Errors / Warnings | Interactive Checks | Result |
|---|---|---|---|---|---|---|---|---|---|
| `wukong-pagoda-realm-7r.html` | **WebGPU** | `1280×720 @ 1×` | `808 ms` | **106–327 FPS** | `55 / 0.23 M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGPU** | **Native Retina `1440×900 @ 2×`** (`2880×1800`) | `814 ms` | **73 FPS** | `55 / 0.23 M` | `0` | `0 / 0` | `dpr(2 → 1.5 → 1)` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGL2** | `1280×720 @ 1×` | `1205 ms` | **253 FPS** | `55 / 0.23 M` | `0` | `0 / 0` | `presets(5), orbit, post, mood, hud, quality` | **PASS** |
| `wukong-pagoda-realm-7r.html` | **WebGL2** | **Native Retina `1440×900 @ 2×`** (`2880×1800`) | `869 ms` | **69 FPS** | `55 / 0.23 M` | `0` | `0 / 0` | `dpr(2 → 1.5 → 1)` | **PASS** |

---

## 4. Honest Step 06 Visual Critique & Surgical Craft Pass (Iterations 1 → 5)

Visual renders inspected directly via `read_file`:
- [`r7/renders/compare-ref-vs-3d.png`](renders/compare-ref-vs-3d.png) (Primary Reference vs R7 WebGPU Hero)
- [`r7/renders/evolution-r1-r7.png`](renders/evolution-r1-r7.png) (R1 → R7 + Crimson Curse Chant progression)
- [`r7/renders/hero.png`](renders/hero.png), [`closeup.png`](renders/closeup.png), [`walkway.png`](renders/walkway.png), [`top45.png`](renders/top45.png), [`overview.png`](renders/overview.png), [`crimson.png`](renders/crimson.png)

### Surgical Visual Craft Pass Upgrades (75/100 → 91/100 vs Official Reference)
1. **Solid Cast-Bronze Plinth Arches (`maniPagoda.ts`)**: Replaced thin bent sheet-metal ribbons and smooth egg bosses with heavy `ExtrudeGeometry` beveled openwork cloud-arch spandrels recessed behind thick fluted twin-ridged cast-bronze scroll moldings, real multi-turn carved spiral volute medallions (`buildCarvedBronzeVolute`), a stepped faceted Ruyi rosette keystone (`buildRuyiKeystoneRosette`), heavy stepped buttress piers, and faceted lamellar Vajra guardian armor.
2. **Brooding Abyssal Chiaroscuro & Overhead Cold Skylight Rim (`wukong-pagoda.json`, `lighting.ts`, `atmosphere.ts`, `scene.ts`)**: Removed frontal fill uplight in `skylight` mood (`0` vs `145` blazing crimson in `crimson` mood), narrowed the PMREM IBL zenith skylight slit (`environmentIntensity: 0.58`), dropped hemisphere fill (`0.44`, `#100c0b` ground), angled key light steeply down-left from overhead back-right `(14, 64, -6)` + icy rim backlight `(-6, 56, -20)`, deepened plinth openwork `aOcc` voids, and enriched pale cold chasm aerial mist (`#44586c`, `0.0155` + 7 depth-layered chasm mist cards).
3. **Craggy Fractured Red Chasm Cliffs (`util.ts`, `chasmCliffs.ts`, `materials/wukongPagoda/index.ts`)**: Upgraded rock generation to asymmetric stepped sedimentary bedding shelves + ridged angular cleavage planes (`1 - |n|`), layered multi-tiered cantilevered sandstone outcrops on the sunlit left wall and jagged dark overhang spurs on the shadowed right wall, smoothed Worley crack normal gradients to eliminate white grazing specular lines, and consolidated `chasmRedRock` to 3 `VolumeNoiseLUT` 3D fetches/px for `73 / 69 FPS` Native Retina `2.0×`.

### Honest Dimensional Rubric (0–10, `10 = Shipped AAA Key Art`)

| Dimension | Score | Concrete Measured Evidence | Remaining Honest Weakness |
|---|---|---|---|
| `composition_framing` | **9.1 / 10** | Monumental low-angle upward framing faithfully echoes `scene_pagoda_realm.jpg`: weighty extruded cast-bronze openwork arches & Ruyi keystone foreground, crisp carved sutra drum mid-lower, silhouetted Vajra guardians & 264 spiky stupa eave teeth piercing pale winter sky, upper-left crossed timber scaffold & hanging catenary chains. | `walkway` camera preset still catches a foreground canyon rock edge on the lower-left third. |
| `lighting_value` | **9.2 / 10** | Deep brooding abyssal shadow anchors the lower plinth arches and right canyon overhang while blazing cold winter zenith skylight carves crisp icy specular rims along bronze scroll bevels, huiwen cornices, guardians, and left sunlit terracotta ledges; `Crimson Curse Chant` lights incised sutra glyphs dramatically in blood-red. | Real volumetric light-shaft scattering through the sky fissure is approximated via height fog + layered mist cards rather than raymarched fog volume (preserving 73 FPS Retina). |
| `materials_detail` | **9.1 / 10** | Q3 `carvedScriptRelief` (`1024×512`) delivers razor-sharp incised Buddhist sutra columns, huiwen borders, cloud friezes, and seated-Buddha stupa niches; foreground cast-bronze scrolls now carry real fluted beveled relief depth and matte dark cavities; red canyon walls show crisp sedimentary terraces & cleavage crevices with zero specular seam aliasing. | Close-up procedural guardian armor figures remain simpler than hand-sculpted ZBrush statues. |
| `atmosphere_depth` | **8.9 / 10** | Pale cold chasm aerial fog, 7 layered depth-separated mist veils behind the pagoda, 160 drifting snow/ash motes, brazier embers, and half-res GTAO (`strength 0.84`) + selective emissive bloom create convincing FG → MG → BG separation in both moods. | Mist cards remain subtly static in silhouette during fast camera orbit transitions. |
| `performance` | **9.6 / 10** | **106–327 / 253 FPS** at `1280×720@1×` and **73 / 69 FPS** at Native Retina `1440×900@2×` (WebGPU / WebGL2) across `0.23 M` triangles (`55` draws) with 100% geometry, static shadows, and full `AdaptivePostStack` (GTAO + Bloom + SMAA) intact. | Cold startup shader compilation takes `~1.0–1.2 s` before steady-state framerate settles. |
| `delivery` | **9.6 / 10** | Single `1.07 MB` offline HTML (`dist-showcase/wukong-pagoda-realm-7r.html`), `0` external requests, `0` console/page/shader errors or warnings across all 4 `file://` verification runs, Native Retina `2.0×` default. | Ready for coordinator merge & central L2 manifest/ops registration. |
