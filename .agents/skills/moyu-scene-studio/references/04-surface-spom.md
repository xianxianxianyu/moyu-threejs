# Gate 4 — Surface Craft, Heightfield SPOM, Vertical Slice & `Lens v5`

> Active Quadrants: **Q1** (`VolumeNoiseLUT`, `surfaceNormals`, `parallaxRelief` (`src/runtime/parallaxRelief.ts`)) · **Q2** (Universal Surface 6-Layer Stack & Manifest Schemas) · **Q3** (`src/styles/` Ops & Lift-to-Function) · **Q4** (Design Tokens, Material Packs & Recipes)
> Return to master router: [`SKILL.md`](../SKILL.md)

**Vertical Slice Rule**: Lock **one** near-field hero surface slice (e.g., primary masonry wall + snow transition + ground slab + trim) all the way through `Lens v5` and real-photo side-by-side critique **before** authoring materials for the rest of the scene.

---

## 1. Universal Surface 6-Layer Stack (Q2)

Every R4–R7 surface recipe composes these 6 ordered physical layers cleanly:

1. **`Base`**: Physical or style-bounded linear albedo + non-degenerate base roughness/metalness band.
2. **`Macro`**: Low-frequency world-space tone/hue breakup (`lutFbm`) eliminating flat uniform slabs.
3. **`Seam`**: Architectural joints, ashlar mortar courses, planks, ribs, bevel edge wear, or fracture cracks.
4. **`Weather`**: Cavity/crevice darkening (`aOcc`, curvature), moss, rust, dust, frost, or vertical rainwater runoff streaks.
5. **`Wetness`**: Lagarde porosity darkening, puddle masks, and planar mirror handover (`userData.reflective = true`).
6. **`SingleHeight`**: Sum all height deltas (macro + chisel/aggregate + grain + baked normal-map gradients) into **one** scalar height field and write `normalNode` **exactly once** (`normalWrites === 1`, Mikkelsen 2010 `bumpNormal`). Never let a later layer overwrite an earlier layer's normal.

---

## 2. Photogrammetry Scanned PBR, Stochastic Anti-Tiling & SPOM

- **CC0 2K Scanned PBR (`>= 512 px/m`)**: Prefer real scanned CC0 albedo/normal/roughness/height maps at `>= 512 px/m` texel density for close-up photoreal stone, brick, timber, asphalt, and bark.
- **Stochastic Anti-Tiling**: Break periodic texture repetition with per-cell/per-brick/per-plank random UV offset, rotation, or dual-grid histogram-preserving blending so large walls and floors never fail `MULTI_SCALE_DETAIL_SPECTRUM` periodic autocorrelation (`lags 12..48 px`).
- **TSL Heightfield POM & Marched Grazing Self-Shadow**: For deep near-field masonry, cobblestone, roof tiles, and spalled relief, apply stepped parallax occlusion mapping with marched grazing self-shadowing (`src/runtime/parallaxRelief.ts`: `parallaxRelief`), keeping depth silhouettes and normal gradients physically consistent with `normalWrites === 1` and distance LOD fades (`lod(freq)`, `aaFactor(freq)`).
- **De-Lit Mesh Decals**: Ground cracks, soot stains, moss patches, chalk/paint markings, and puddle rims use real-photo **de-lit** (zero baked shadow/highlight) alpha decals seated cleanly over base geometry (`attachment: 'decal'`).

---

## 3. Exact Q1 Shader Rules (`VolumeNoiseLUT` & `surfaceNormals`)

- **`VolumeNoiseLUT`** (`src/runtime/VolumeNoiseLUT.ts`): Replaces expensive 4,000-ALU per-pixel 3D Perlin/Worley loops with startup-baked seamless `64×64×64` RGBA8 `Data3DTexture` volumes (~2 MB VRAM, `< 80 ms` CPU bake, measured 42–63 ms):
  - Exports: `VolumeNoiseLUT`, `getVolumeNoiseLUT()` (`{ fbmTex, worleyTex, bakeMs, resolution, noisePeriod, worleyPeriod }`), `lutNoise(p)`, `lutFbm(p, octaves = 3)`, `lutWarpVec3(p)`, `lutCellEdge(p)` (`sqrt(F2) - sqrt(F1)`), `lutCellDist(p)` (`F1`).
  - Pre-warm with `getVolumeNoiseLUT()` at startup (log `bakeMs`). Never write raw multi-octave per-pixel 3D noise loops.
- **`surfaceNormals`** (`src/runtime/surfaceNormals.ts`):
  - `bumpNormal(h, strength = 1)` — single-height Mikkelsen view-space surface-gradient bump.
  - `pixelSize()`, `lod(freq)`, `aaFactor(freq, cutoff = 0.7)` — screen-space anti-aliasing fades stopping horizon shimmer.
  - `surfaceCurvature()`, `unsignedCurvature()` — differential edge bevel & cavity curvature.
- **Anti-Plastic Variation Rule**: Every dielectric/metal recipe must drive `roughnessNode` spatially (`roughness[1] > roughness[0]`, measured `roughnessIqr >= 0.05` on large photoreal surfaces) and combine macro tone drift, micro-relief, and crevice/contact weathering.
- **Mandatory Runtime Material Flags**:
  - `material.userData.assetLocal = true` + read `attribute('assetLocal', 'vec3')` for shaders requiring pre-merge local coordinates (tire treads, foliage wind sway) so `StaticMergeProxy` preserves object space.
  - `material.userData.reflective = true` on receivers sampling multi-receiver `DirtyPlanarReflector` (auto-hidden during mirror pass to prevent WebGL2 feedback loops).
- **Dual-Backend Purity**: Pure TSL (`three/tsl` + `three/webgpu` node materials). Zero raw GLSL `onBeforeCompile` or WebGL-only extensions.

---

## 4. Q3 Style Operator Namespaces (`src/styles/index.ts`)

38 shift-invariant, reusable TSL/geometry operators across 5 namespaces — call in 1 line, or **Lift-to-Function** new reusable style craft here:

| Namespace | Directory | Representative Operators |
|---|---|---|
| **`photoreal-ornate`** | `src/styles/photoreal-ornate/ops/` | `microMineralGrit`, `crevicePatinaPolish`, `worldMossAccumulation`, `organicGrainStretch`, `reliefCavityGoldPolish`, `filigreeOpenworkRelief`, `iridescentMembrane`, `porcelainGlazeGilt`, `snowAccumulation`, `windErodedSandstone`, `autumnSubsurfaceFoliage`, `carvedScriptRelief`, `humanSkinSSS`, `eyeCorneaOptics`, `hairFurAnisotropic`, `clothSilkSheen`, `mingSnowBastionPbr` |
| **`photoreal-cinematic`** | `src/styles/photoreal-cinematic/ops/` | `stuccoWaterStreak`, `bentTubeNeonGlow`, `metallicClearcoatPaint`, `wetAsphaltReflect`, `automotiveMetallicFlake`, `automotiveGlassOptics`, `headlightOptics`, `carbonFiberWeave`, `anisotropicBrakeRotor`, `rubberTreadWear` |
| **`anime-painterly`** | `src/styles/anime-painterly/ops/` | `PainterlyCloudSky`, `animeCelGradient`, `sunHalationRim`, `transferDomeNormals`, `diagonalWindowGlint` |
| **`anime-ghibli`** | `src/styles/anime-ghibli/ops/` | `koenjiOvergrownCel` |
| **`photoreal-gritty`** | `src/styles/photoreal-gritty/ops/` | `grittyMicroTextures`, `spalledConcreteRebar`, `rubbleDustAccumulation`, `battlefieldSmokeFireSky`, `koenjiStationPbr` |

---

## 5. Exact Manifest Schemas & Design Tokens (`src/design-system/`)

### `src/materials/manifest.json`
Key format: `<pack>/<kebab-case-id>` (preserve existing pack entries untouched; validate with `npm run promote -- --check`):

```json
"<pack>/<recipe-name>": {
  "type": "<pack>",
  "class": "dielectric | metal | glass | emissive | foliage",
  "base": { "color": "#727370", "roughness": [0.72, 0.95], "metalness": 0 },
  "variants": { "dark": { "color": "#5b5d5d" } },
  "layers": [
    "height: macro fbm + worley + grain (single bump)",
    "crevice darkening",
    "contact grime"
  ],
  "description": "Concise physical description of surface layers and weathering.",
  "lookdev": {
    "status": "verified",
    "lookdevRound": "r4",
    "lookdevEvidence": "src/scenes/<scene>/r4/renders/metrics.json",
    "sheet": "src/scenes/<scene>/r4/renders/lookdev-sheet.png",
    "integrationRound": "r7",
    "integrationEvidence": "src/scenes/<scene>/r7/renders/metrics.json"
  }
}
```

### `src/assets/manifest.json`
Key format: `<pack>/<camelCaseAsset>` (`file` or `source` MUST exist on disk; `materials`/`recipes` variants `<pack>/<recipe>:<variant>` must exist in `variants`):

```json
"<pack>/<assetName>": {
  "status": "candidate",
  "version": "1.0.0",
  "file": "src/assets/<pack>/<assetName>.ts",
  "factory": "createAssetName",
  "scene": "<scene-id>",
  "contactMode": "weathered-rest",
  "realDims": [2.6, 4.1, 2.2],
  "materials": ["<pack>/<recipe-id>"],
  "promotion": {
    "round": "r7",
    "gatesPassed": 31,
    "evidence": "src/scenes/<scene>/r7/renders/metrics.json"
  }
}
```

- **Style Profiles (`src/design-system/styles/`)**: Select via `getStyleProfile(id)` (`src/design-system/styles/index.ts`) — `photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`.
- **Scene Tokens & Linters**: Keep palette (60/30/10), `pbrClassBounds`, lighting, atmosphere, post, gates, and anti-patterns in `src/design-system/` (reference linters: `src/design-system/lint-vice7r.ts`, `src/design-system/lint-anime6r.ts`).

---

## 6. `Lens v5` Optical & Micro-Spectrum Bounds

Evaluated per un-aliased 24-bit `ObjectID` (`>= 0.5%` screen share, `0` MSAA bleed pixels) against `eval/lenses/photoreal.json` and `eval/lenses/anime.json`:

| Rule Group | `photoreal.json` | `anime.json` (`背景美術`) | Owner |
|---|---|---|---|
| `ALBEDO_PHYSICAL_BAND` | Dielectric `35–235 sRGB` (`[0.017, 0.82]` lin); metal `180–255 sRGB` | Dielectric `28–250 sRGB` (`[0.012, 0.96]` lin); metal `140–255 sRGB` | `MATERIAL` |
| `METALLIC_POLARIZATION` | `<= 15%` mid-gray metallic `[0.12, 0.85]` | `<= 20%` mid-gray metallic `[0.12, 0.85]` | `MATERIAL` |
| `ALBEDO_INTRA_FACE_NOISE` | `[0.0, 0.35]` | `[0.0, 0.14]` | `MATERIAL` |
| `SURFACE_ROUGHNESS_VARIANCE` | Large surfaces (`>= 2%`): IQR `[0.05, 0.55]` | IQR `[0.0, 0.24]` | `MATERIAL` |
| `MICRO_NORMAL_HF_BOUND` | `[0.002, 0.45]` | `[0.0, 0.045]` | `MATERIAL` |
| `STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE` | Edge delta OR `8×8` de-foreshortened anisotropy `P85 >= 0.55` | Disabled | `MATERIAL` |
| **`MULTI_SCALE_DETAIL_SPECTRUM` *(v5)*** | Rough dielectrics (`>= 1.5%` screen, `roughness >= 0.48`, `medianDepth <= 35 m`), **3px inward eroded mask**: checks 2-scale `1–2 px` Laplacian HF RMS (fails dead-smooth Gaussian plastic) AND detrended 1D row/col periodic autocorrelation peak at lags `12..48 px` (fails repeating brick/tile wallpaper). | `null` (disabled) | `MATERIAL` |
| `TRANSMISSIVE_AND_GRAZING_OPTICS` | Reflection contrast `P95/P15 >= 2.2`, `gradP75 >= 0.015`, grazing Fresnel specular | Transmissive contrast/gradient only | `MATERIAL` |
| `SHADING_TERMINATOR_PROFILE` / `CEL_VALUE_CLUSTERS` | `[0.04, 0.85]` · `1–8` clusters | `[0.16, 1.0]` · `2–6` clusters | `MATERIAL` / `LIGHT` |
| `KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM` | `P90/P10 >= 2.4`, `ΔHue >= 6°`, `contactAoDrop >= 0.16` | `P90/P10 >= 2.2`, `ΔHue >= 14°`, `contactAoDrop >= 0.10` | `LIGHT` |
| `DEPTH_PLANE_VALUE_SEPARATION` / `CAVITY_AND_UNDEREAVE_OCCLUSION` *(v5)* | Near/Mid/Far value or contrast hierarchy + ceiling `<= 0.92 × facade` | Near/Mid/Far hierarchy + ceiling `<= 0.95 × facade` | `LIGHT` |

---

## 7. Gate 4 Exit Command & Strip Inspection

```bash
npm run verify:lens -- --scene <scene-id> --lens <photoreal|anime>
```

Open all 3 native-resolution comparison strips via `read_file`:
1. `strip-clay.png` — `[Reference Frame]` vs `[Hero Clay + Crease Edges]` (silhouette, proportion, bevel readability).
2. `strip-beauty.png` — `[Reference Frame]` vs `[Hero Beauty]` (real-photo surface detail, roughness response, value hierarchy, zero tiling).
3. `strip-honesty.png` — `[Hero Relight +90°]` vs `[oblique_45 Overview]` (off-axis completeness & dynamic relight honesty).

If the vertical slice still reads like smooth plastic, tiled wallpaper, or toy geometry, **Lift-to-Function** into Q1/Q3 before expanding lookdev across the remaining scene.
