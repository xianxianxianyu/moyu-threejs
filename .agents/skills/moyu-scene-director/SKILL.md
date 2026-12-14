---
name: moyu-scene-director
description: Scene Assembly, Datum Blueprinting & Visual Critique skill for moyu-threejs (Architecture v3.0). Use when screening reference keyframes, authoring datum.json, building grounded solid 3D environments under src/scenes/, running verify:law and verify:lens, or inspecting full-resolution comparison strips.
---

# `moyu-scene-director` — Scene Assembly, `Datum · Law · Lens` & Visual Critique

Governs `src/scenes/<id>/` under **Architecture v4.0** ([`ARCHITECTURE.md`](../../../ARCHITECTURE.md) and [`STATIC-VERIFICATION.md`](../../../docs/STATIC-VERIFICATION.md)): reference screening, `datum.json` physical gauges & calibrated `hero`/`oblique_45`/`ortho_top` cameras, 3-ring omnidirectional closure (`Stage 0`), closed `>= 8 mm` solid geometry assembly & camera-invariant contact baking, Tri-Zone RVT boundary fusion (`Stage 2`), physical/cel lighting, and honest full-resolution strip critique.

---

## 1. Scene Workspace Anatomy

Each static environment under `src/scenes/<id>/` is anchored by its `Datum` blueprint:

- `refs/*.png` — 3–5 visually screened `>= 1080p` reference frames (`scripts/fetch-refs.ts` or `ffmpeg`), opened via `read_file` to discard motion blur, transition dissolves, or HUD clutter (e.g. `src/scenes/017-koenji-ruins-anime/refs/hero-01-koenji-sign-platform.png` and `src/scenes/018-koenji-golden-photoreal/refs/hero-01-koenji-sign-golden.png`).
- `datum.json` — Concise (~30–35 lines) physical blueprint (`eval/static/types.ts`): `sceneId`, `lens` (`"photoreal"` | `"anime"`), `units: "meters"`, `heroReference`, `references[]`, `sun: { azimuthDeg, elevationDeg }`, `cameras: { hero, oblique_45, ortho_top }`, and `gauges` (real-world metric rulers such as `1.067 m` JR narrow track gauge, `1.10 m` platform/handrail height, `0.30 m` tactile tiles, `[3.0, 3.8] m` canopy clearance, `[5.5, 7.5] m` column bay spacing).
- Scene modules (`scene.ts`, `layout.ts`, `lighting.ts`, `atmosphere.ts`, `post.ts`, `reflector.ts`, `optimize.ts`) or normalized `scene.glb`.

*(Legacy R7 showcases `005`, `006`, `011`, `012`–`016` also retain their `brief.json` and `gates.ts` files intact for regression reproducibility.)*

---

## 2. Geometric & Structural Discipline (`Law` — `npm run verify:law`)

Every scene must pass `npx tsx scripts/verify-law.ts --scene <id>` (`< 1s` pure Node, `checkedMeshes === totalMeshes`, 0 faults) **before** running `Lens` or tuning shaders:

1. **Closed `>= 8 mm` Solids (`SOLID_MIN_THICKNESS`)**:
   - Every architectural/prop solid (`"ground"`, `"rest"`, `"anchor"`) must be a closed manifold shell with minimum oriented wall thickness `>= 0.008 m` (`8 mm`) and outward CCW normal winding (`VISIBLE_BACKFACE === 0`).
   - Single-sided open paper planes (`PlaneGeometry`) are banned on walls, roofs, beams, columns, curbs, and platforms. Only explicit `"foliage-card"`, `"water-plane"`, and `"decal"` meshes may be open sheets.
2. **Controlled Attachment Graph**:
   - `"ground"` meshes form the root support component.
   - `"rest"` meshes sit on an upward-facing support surface beneath their XZ footprint within `[-2 mm, +15 mm]` embed (no floating `> 2 mm`, no sinking `> 15 mm`).
   - `"anchor"` meshes (columns embedded in platforms, cantilevered canopies on columns, hanging station signs on beams, steel rails on sleepers) intersect a structural peer within `[2 mm, 100 mm]` 3D OBB penetration, with a connected path back to `"ground"` (`0` floating islands) and `0` illegal deep collisions `> 100 mm`.
3. **Metric Gauges, 3-Scale Density & Omnidirectional Closure**:
   - Every `datum.json` gauge must fall inside `bandM` (`0` millimeter out-of-tolerance errors).
   - Geometry across `hero`, `oblique_45`, and 8-azimuth `360°` roam must combine Macro (`> 2 m`), Meso (`0.1–2 m` columns, beams, sleepers, signs, benches), and Micro (`5–100 mm` rail heads, flanges, tactile tile ribs, 45° bevel chamfers) dihedral creases (`macroShare <= 90%`).
4. **Stage 0 Greybox & 3-Ring `360°` Horizon Closure (`OMNIDIRECTIONAL_HORIZON_CLOSURE`)**:
   - Surround the active scene in 3 concentric depth rings so no aerial or `oblique_45` orbit exposes a bare ground slab or ad-hoc greybox stand-in: Ring 1 (foreground/midground grounded props & tracks), Ring 2 (modular urban blocks via `src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb` & `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`), Ring 3 (distant skyline silhouette ring).
5. **Camera-Invariant Contact Baking (`NO_CAMERA_DEPENDENT_SCENE_BAKING`)**:
   - Always refine contact seams and bake vertex occlusion (`aAutoOcc`) purely in 3D world space via `bakeAutoContactOcclusion({ refineContactSeams: true })` (`src/runtime/autoContactOcclusion.ts`). Never gate seam subdivision or AO density on camera frustum, view angle, or camera distance.

---

## 3. Optical & Lighting Discipline (`Lens` — `npm run verify:lens`)

`npx tsx scripts/verify-lens.ts --scene <id> --lens <photoreal|anime>` evaluates **every visible `ObjectID` (`>= 0.5%` screen pixels, `0` MSAA ID bleed pixels)** independently so a noisy bush can never average out a flat plastic floor (`c = a + b` ban):

- **Photoreal (`eval/lenses/photoreal.json`)**:
  - Dielectric albedo in `35–235 sRGB` (`[0.017, 0.82]` linear); raw metal reflectance in `180–255 sRGB`; metallic polarization (`<= 15%` mid-gray `[0.12, 0.85]` pixels).
  - Large surfaces (`>= 2%` screen share) must have spatial roughness IQR `>= 0.05` (backed by `VolumeNoiseLUT`) and micro-normal relief `>= 0.002` (`bumpNormal`).
  - Provide sky/HDRI `scene.environment` IBL so metallic surfaces reflect physical sky light instead of crushing black, and apply Contact AO (`aoNode` / `bakeOcc`, never painted into unlit `colorNode`!) for `>= 4%` darkening at 3D grounded seams.
- **Anime (`eval/lenses/anime.json`)**:
  - Clean hand-painted flat/gradient color faces (`albedoHfNoise <= 0.035`), smooth low-noise micro-normals (`normalMicroHf <= 0.028`), and low roughness clutter (`roughnessIqr <= 0.08`) — detail belongs in 3D silhouettes and structural bevel creases, not noisy micro-bumps.
  - Crisp cel value grouping (`2–4` luminance clusters, terminator plateau sharpness `>= 0.55`) with measurable warm-key / cool-shadow hue shift (`ΔHue >= 12°`).
- **Stage 2 Tri-Zone Ground RVT & Boundary Color Continuity (`BOUNDARY_COLOR_CONTINUITY`)**:
  - Wire `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`) with per-mesh `ContactCouplingMode` (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`), Tri-Zone Ground RVT (`groundIntrinsicAlbedoField`, `groundNormalAndBleedField`, `propDownwardBleedField`), and `computeTwoBodyColoredContactAO` — eliminating achromatic black seam moats, `0–11 cm` bounce starvation gaps, and unblended plastic grass cutouts across perceptual OKLab `[-12px, +16px]`.
  - Wire `CouplingPostStack` (`src/runtime/CouplingPostStack.ts`, Karis highlight clamp) so grazing metallic/wet edges stay free of half-res sparkles at `>= 60 FPS` Retina.
- **Relight (`+90°` Sun Azimuth) Honesty (Both Lenses)**:
  - Rotating key sun azimuth by `+90°` must keep black-crush `< 2%`, white-clip `< 3–4%`, and `bakedShadowFreezeShare <= 5%`. Never bake dark cast shadows or fixed sunset tints into base color or unlit textures.

---

## 4. Visual Strip Critique & `Fault.owner` Routing

After running `verify-lens.ts`, open **all three full-resolution comparison strips** via `read_file`:
1. `strip-clay.png` (`[Reference Frame]` vs `[Same-Camera Clay + Crease Edges]`) — verify camera match, architectural proportions, silhouettes, and Macro/Meso/Micro bevel readability without texture distraction.
2. `strip-beauty.png` (`[Reference Frame]` vs `[Same-Camera Beauty]`) — verify material craft, value hierarchy, contact grounding, and palette fidelity.
3. `strip-honesty.png` (`[Hero Relight +90°]` vs `[oblique_45 Full Overview]`) — verify 3D structural completeness off-axis and clean dynamic shadow rotation under `+90°` relight.

Route every defect strictly by `Fault.owner`:
- **`GEOMETRY`** → rebuild closed `>= 8 mm` solids, proportions, or bevels (`tools/`, `src/assets/`).
- **`LAYOUT`** → fix grounding, `[2, 100] mm` structural embeds, `> 100 mm` collisions, or `datum.json` gauge dimensions (`src/scenes/<id>/`).
- **`MATERIAL`** → fix per-`ObjectID` reflectance, metallic polarization, roughness IQR, or cel bands (`src/materials/`, `src/styles/<style>/ops/`).
- **`LIGHT`** → fix IBL environment fill, exposure, warm-cool shadow hue shift, contact AO, or dynamic shadow rig.
