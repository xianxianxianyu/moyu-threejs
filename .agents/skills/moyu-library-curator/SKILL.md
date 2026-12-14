---
name: moyu-library-curator
description: L2 Library & Design Tokens skill for moyu-threejs. Use before creating any material or 3D asset (Lookup-Before-Create), when authoring R4 LookDev TSL recipes backed by VolumeNoiseLUT, editing src/materials/manifest.json, src/assets/manifest.json, or src/design-system/*.json, or executing R7 asset and material promotion.
---

# `moyu-library-curator` — Materials, Style Ops, Assets & Design Tokens

Governs the reusable craft and asset libraries in `moyu-threejs` (see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) v4.0 and [`STATIC-VERIFICATION.md`](../../../docs/STATIC-VERIFICATION.md)): **75 procedural materials** (71 LookDev-verified TSL recipes), **60 promoted modular assets**, **18 normalized vehicles across 6 families**, **4 Style Profiles**, and **37 style operators** across `src/styles/` (`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly`, `anime-ghibli`, `photoreal-gritty`).

---

## 1. Lookup-Before-Create Protocol (Mandatory at R1 & R4)

Never write a material shader or parametric asset from scratch without first checking what already exists in L2. Run this read-only inventory query before starting a new scene or round:

```bash
node -e "
const mats = require('./src/materials/manifest.json');
const assets = require('./src/assets/manifest.json');
console.log('=== VERIFIED MATERIALS ===');
for (const [k, v] of Object.entries(mats)) {
  if (v.lookdev?.status === 'verified') console.log(k, '|', v.class || v.classes?.join(','), '|', v.layers?.length, 'layers');
}
console.log('=== PROMOTED ASSETS ===');
for (const [k, v] of Object.entries(assets)) {
  if (v.status === 'promoted') console.log(k, '|', v.file || v.source || '(legacy)');
}
"
```

### Decision Tree (Lookup-Before-Create across Q1, Q3 & Q4)
1. **Universal math (`bumpNormal`, `bakeOcc`, `bakeAutoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `lutFbm`, `lod`, `aaFactor`, `surfaceCurvature`)** → Import directly from **Q1** (`@/runtime`).
2. **Style-defining shading or geometry op exists in Q3 (`src/styles/<style>/ops/`)** → Import in 1 line from `@/styles/<style>/ops` (`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly` incl. `PainterlyCloudSky`, `anime-ghibli`, `photoreal-gritty`).
3. **Exact material/asset match exists** → Import directly from `src/materials/` or `src/assets/` (`jrStation/*` kits under `src/assets/environments/jr-station/`).
4. **Close match exists (different tint/wear/scale)** → Add a named `variant` or parameter option rather than duplicating a recipe or asset file.
5. **Genuinely new style craft needed (Lift-to-Function)** → Author a strictly-typed pure shift-invariant operator under `src/styles/<style>/ops/`, export from `src/styles/<style>/ops/index.ts`, sample bound `WorldCouplingField` uniforms instead of hardcoded world XYZ, then verify per-`ObjectID` optical bounds via `npm run verify:lens` against `eval/lenses/photoreal.json` or `eval/lenses/anime.json`. **Only for surface craft on valid `Law`-passing geometry.**
6. **Silhouette, thickness (`< 8 mm` paper wall), missing back/top detail, or clipping defect (`Fault.owner: "GEOMETRY"`)** → Fix the geometry source directly (`tools/blender-char-gen/prep_optics_bust.py`, `tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`, `scripts/ingest-car-glb.mjs`, or solid asset builders in `src/assets/`), never in shaders. Compose any baked normal maps with procedural bump as **summed surface gradients** (Mikkelsen) so the material writes `normalNode` at most once.

---

## 1.5 Stage 1: 4-Class Topology Split, `6+2` Neutral D65 Calibration & `ContactCouplingMode`

Before scene assembly (`分` stage), classify every asset and calibrate it in isolation:

1. **4-Class Topology Split**:
   - **Class A (Discrete Hero Props)**: Grounded props (vending machines, benches, vehicles, signs, trees) modeled full-360° with real underside, back louver/hinge details, and flared roots/feet.
   - **Class B (Modular Repeatable Kits)**: Bays (`3.25 m`, `6.5 m`, `20.0 m` pitch) built with closed seam end-caps, interlocking flashing, and full back/top parity (`BACK_AND_TOP_DETAIL_PARITY`, `MODULAR_3BAY_SEAM_CONTINUITY <= 2 mm`).
   - **Class C (Continuous Splines)**: Rails, curbs, tactile strips, overhead catenary/conduit runs, and vines parameterized smoothly along paths.
   - **Class D (3-Ring Horizon Modules)**: Multi-story urban blocks (`src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb`, `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`) with rear elevations and rooftop plant equipment instead of ad-hoc boxes.
2. **Isolated Neutral CIE D65 Verification (`npm run verify:assets`)**:
   - Run `scripts/verify-asset-views.ts` (`eval/static/assetRig.ts`) under pure neutral 6500K D65 lighting (`createNeutralD65LookDevRig`) — **never** approve assets from a single hero camera or sunset-lit scene render:
     - **Tier-1 `6+2` (8-View)**: `Front`, `Right`, `Back`, `Left`, `Top (+90°)`, `Bottom`, `Upper-3/4`, `Lower-3/4` (`--mode tier1`).
     - **Tier-2 `4-View + 3-Bay`**: `Front-3/4`, `Back-3/4`, `Top (+90°)`, and `-pitch, 0, +pitch` seam test (`--mode tier2 --pitch <m> --tile-axis x|z`).
   - Enforces `BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION` (dielectric `[0.03, 0.85]`, zero pre-baked sunset/sky bias or shadow crush), and `MODULAR_3BAY_SEAM_CONTINUITY` (`gap <= 2 mm`).
3. **Mandatory `ContactCouplingMode` Tagging**:
   - Tag every asset manifest entry (`contactMode`) and runtime mesh (`mesh.userData.contactMode`) with `'organic-grow' | 'weathered-rest' | 'clean-gasket'` so `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`) and `verify:lens` (`BOUNDARY_COLOR_CONTINUITY`) evaluate the true physical junction class.

---

## 2. Exact Manifest Schemas & Naming Conventions

Follow the real schemas in `src/materials/manifest.json` and `src/assets/manifest.json`. Never invent duplicate keys or break existing parsers (`src/materials/vice7r/recipes.ts`, `src/materials/anime6r/recipes.ts`, `src/materials/battlefield11r/recipes.ts`, `src/design-system/lint-vice7r.ts`).

### 2.1 `src/materials/manifest.json`
- **Key format**: `<pack>/<kebab-case-id>` (e.g., `vice7r/stucco-pastel`, `anime6r/painterly-plaster`, `battlefield11r/spalled-stucco-ochre`).
- **Required fields for new R7-grade recipes**:
  ```json
  "<pack>/<recipe-name>": {
    "type": "<pack>",
    "class": "dielectric | metal | glass | emissive | foliage",
    "base": {
      "color": "#727370",
      "roughness": [0.72, 0.95],
      "metalness": 0
    },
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
  *(Note: `vice7r/*`, `anime6r/*`, `battlefield11r/*`, `hypercar12r/*`, `photoreal014/*`, and `char016/*` entries carry `type`, `class`, `base`/`physical`, `description`, `layers[]`, and evidence paths inside `lookdev`. Preserve existing schemas untouched; for new packs, include `type`, `class`, `base.roughness: [lo, hi]`, `base.metalness`, `layers[]`, `description`, and `lookdev.status`.)*

### 2.2 `src/assets/manifest.json`
- **Key format**: `<pack>/<camelCaseAsset>` (e.g., `vice7r/artDecoHotel`, `anime6r/coastalTerraceBuilding`, `battlefield11r/blastedCornerBlock`).
- **Required fields for new R7-grade assets**:
  ```json
  "<pack>/<assetName>": {
    "status": "candidate",
    "version": "1.0.0",
    "file": "src/assets/<pack>/<assetName>.ts",
    "factory": "createAssetName",
    "scene": "<scene-id>",
    "realDims": [2.6, 4.1, 2.2],
    "materials": ["<pack>/<recipe-id>"],
    "promotion": {
      "round": "r7",
      "gatesPassed": 31,
      "evidence": "src/scenes/<scene>/r7/renders/metrics.json"
    }
  }
  ```
  *(Existing entries use `file` or `source` + `recipes` in `vice7r/*`, `anime6r/*`, `battlefield11r/*`, `hypercar12r/*`. Both `file` and `source` MUST point to an actual file on disk. Variant references inside `materials` or `recipes` use `<pack>/<recipe>:<variant>`, e.g., `vice7r/stucco-pastel:peach`, where `<variant>` must exist in that recipe's `variants` map.)*

### 2.3 Design-System Tokens & Style Profiles (`src/design-system/`)
- **Orthogonal Style Profiles (`src/design-system/styles/`)**: Select one declarative profile via `getStyleProfile(id)` (`src/design-system/styles/index.ts`) — `photoreal-ornate`, `photoreal-gritty` (`011`), `photoreal-cinematic` (`005`, `012`–`015`), or `anime-painterly` (`006`). Style profiles govern shading model (`pbr-metallic-roughness` vs `tsl-painterly-cel-gradient`), shadow tint & bounce lift, luminous AgX luma/chroma contracts, material class bounds, and bloom/atmosphere presets cleanly without branching L1 runtime code.
- Reference tokens: `src/design-system/vice-7r.json`, `src/design-system/anime-6r.json`, `src/design-system/battlefield-urban-ruins.json`, and `src/design-system/hypercar-track-lookdev.json`.
- Every new scene gets a single source-of-truth token file `src/design-system/<pack>.json` defining `styleProfile`, `palette` (60/30/10), `physicalBounds`/`pbrClassBounds`, `lighting`, `atmosphere`, `post`, `gates`, and `antiPatterns`.
- Lint recipes & slots automatically against the active style profile or `pbrClassBounds` (follow `src/design-system/lint-vice7r.ts` and `src/design-system/lint-anime6r.ts`).

---

## 3. R4 Material LookDev Qualification Contract

Every material in L2 must pass R4 LookDev **before** entering R5 scene integration:

1. **World-Space & `VolumeNoiseLUT`-Backed**:
   - Use `lutNoise`, `lutFbm`, `lutWarpVec3`, `lutCellEdge`, `lutCellDist` from `src/runtime/VolumeNoiseLUT.ts` (`@/runtime`).
   - Do NOT write raw multi-octave per-pixel 3D Perlin/Worley loops or UV-tiled bitmaps.
   - Apply distance anti-aliasing (`lod(freq)`) to high-frequency micro-detail so distant surfaces never shimmer.
2. **Single-Height Mikkelsen Bump Composition**:
   - Accumulate all height contributions (`macro + chisel/aggregate + micro-grain`) into **one** scalar `height` field, and write `normalNode` **exactly once** via Q1 surface-gradient bump (`bumpNormal` from `src/runtime/surfaceNormals.ts` / `@/runtime`).
   - Layers must NEVER overwrite an earlier layer's normal.
3. **Mandatory Surface Variation (Anti-Plastic Rule)**:
   - Every recipe must drive `roughnessNode` spatially across a non-degenerate range (`roughness[1] > roughness[0]`, measured `roughnessStd > 0`).
   - Include at least 3 physical cues where appropriate: macro value/hue drift, micro-texture/bump, and contact/crevice weathering (`aOcc`, curvature, or height-based grime).
4. **Runtime Compatibility Flags**:
   - If a shader uses local object coordinates (e.g., radial tire treads, per-frond wind sway), set `material.userData.assetLocal = true` and read `attribute('assetLocal', 'vec3')` so `StaticMergeProxy` preserves local space after world-space merging.
   - If a shader samples a multi-receiver `DirtyPlanarReflector`, set `material.userData.reflective = true` so `collectReceivers()` automatically hides it during the mirror pass (preventing WebGL2 feedback loops).
5. **Dual-Backend & Multi-View LookDev Safety**:
   - Pure TSL (`three/tsl` + `three/webgpu` node materials). Zero raw GLSL `onBeforeCompile` or WebGL-only extensions.
   - Calibrate standalone/modular assets across all `6+2` / `3-Bay` views under pure neutral D65 (`npm run verify:assets -- --asset <path>`), and verify material lookdev (`0` shader/GL warnings on WebGPU and WebGL2, AOV albedo/roughness/metalness bounds with `0` errors).

---

## 4. R7 Asset & Material Promotion Protocol

Promotion is **monotonic** and happens **only** in R7 after every machine gate and visual critique has passed:

### Material Promotion (`lookdev.status: "verified"`)
- [ ] Recipe lives in `src/materials/` or `src/styles/`, uses `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`), and stays shift-invariant (zero hardcoded world XYZ).
- [ ] Passed neutral D65 `INTRINSIC_D65_ALBEDO_CALIBRATION` + AOV physical-bounds lint (`0` errors, zero pre-baked sunset/sky bias).
- [ ] Passed R5–R7 scene integration (0 normal-overwrite violations, `flatBlockMaxFrac <= 0.10`, 0 console/shader warnings on WebGPU & WebGL2).
- [ ] `src/materials/manifest.json` updated with `lookdev.status = "verified"` and evidence pointers (`metrics.json` / `lookdev-sheet.png` or `datum.json`).

### Asset Promotion (`status: "promoted"`)
- [ ] Modular factory or GLB loader lives under `src/assets/` (pure, parameterized, zero hardcoded scene globals) with explicit `contactMode` (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`).
- [ ] Passed isolated neutral D65 `npm run verify:assets` (`BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, and `MODULAR_3BAY_SEAM_CONTINUITY <= 2 mm` for Tier-2 kits).
- [ ] Real-world dimensions (`realDims`) match live bounding box within `1–5%` (`assetDims` gate pass), contact grounding (`|dy| <= 0.02 m`), 0 illegal clipping pairs, and 100% PBR material coverage.
- [ ] `src/assets/manifest.json` updated to `"status": "promoted"` with `file`/`source`, `realDims`, `contactMode`, `materials`/`recipes`, and `promotion` evidence.
- [ ] Earlier rounds (`R5`/`R6`) accept both `"candidate"` and `"promoted"` so monotonic promotion never breaks prior gates.

### Automated Promotion & Integrity CLI (`scripts/promote.ts`)
Use `npm run promote` (`scripts/promote.ts`) instead of editing manifest statuses by hand. The CLI validates JSON, duplicate top-level keys, file/evidence paths on disk, and asset-to-material cross-references **before** writing, and is strictly idempotent:

```bash
# Read-only audit of both L2 manifests (JSON, duplicate keys, disk files, cross-refs)
npm run promote -- --check

# Preview promotion of a pack without modifying files
npm run promote -- --pack <pack-prefix> --dry-run

# Promote an entire R7 pack (materials -> lookdev.status="verified", assets -> status="promoted")
npm run promote -- --pack <pack-prefix> --round r7 --evidence src/scenes/<scene>/r7/renders/metrics.json

# Or promote individual entries with optional R4 LookDev sheet metadata
npm run promote -- --material <pack>/<recipe> --sheet src/scenes/<scene>/r4/renders/lookdev-sheet.png --asset <pack>/<asset>
```

### Final L2 Integrity Gate
Run all three checks after any manifest or design-system edit:
```bash
npm run typecheck
npm run promote -- --check
npm run verify:skills
```
Verify: valid JSON, zero duplicate keys, every `file`/`source` and evidence path exists on disk, and zero broken material/variant references.
