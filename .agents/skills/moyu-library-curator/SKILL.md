---
name: moyu-library-curator
description: L2 Library & Design Tokens skill for moyu-threejs. Use before creating any material or 3D asset (Lookup-Before-Create), when authoring R4 LookDev TSL recipes backed by VolumeNoiseLUT, editing src/materials/manifest.json, src/assets/manifest.json, or src/design-system/*.json, or executing R7 asset and material promotion.
---

# `moyu-library-curator` — L2 (Q2 + Q3 + Q4) Materials, Style Ops, Assets & Tokens

Governs the reusable L2 library in `moyu-threejs` across **Q2** (manifests & Surface Stack), **Q3** (`src/styles/<style>/ops/` style-specific pure operators), and **Q4** (`src/design-system/styles/`, `src/materials/<pack>/`, `src/assets/<pack>/` — see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md)): **73 procedural materials** (69 LookDev-verified R7 TSL recipes), **53 promoted modular assets**, **18 normalized vehicles across 6 families**, **4 orthogonal Style Profiles**, and **35 Q3 style operators**.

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
1. **Universal math (`bumpNormal`, `bakeOcc`, `lutFbm`, `lod`, `aaFactor`, `surfaceCurvature`)** → Import directly from **Q1** (`@/runtime`).
2. **Style-defining shading or geometry op exists in Q3 (`src/styles/<style>/ops/`)** → Import in 1 line from `@/styles/<style>/ops` (`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly` incl. `PainterlyCloudSky`, `photoreal-gritty`).
3. **Exact material/asset match exists** → Import directly from `src/materials/<pack>/` or `src/assets/<pack>/`.
4. **Close match exists (different tint/wear/scale)** → Add a named `variant` or parameter option rather than duplicating a recipe or asset file.
5. **Genuinely new style craft needed (Step 06 Lift-to-Function)** → Author a strictly-typed pure operator under `src/styles/<style>/ops/`, export from `src/styles/<style>/ops/index.ts`, then compose it inside `src/materials/<pack>/` or `src/assets/<pack>/` and qualify through R4 LookDev / R7 gates. **Only for surface craft on correct geometry** (v2).
6. **Silhouette, anatomy, sculpt, or clipping defect (v2 L0 route)** → Fix the source in **L0**, not in Q3: regenerate or re-sculpt with the Blender generators (`tools/blender-char-gen/prep_optics_bust.py`, `tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`), re-bake curvature/AO/ID/normal maps, and re-normalize (`npm run ingest:car` via `scripts/ingest-car-glb.mjs`; a character normalizer is planned). Q3 ops then consume the baked masks. Compose baked normal maps with procedural bump as **summed surface gradients** (Mikkelsen 2020) so the material keeps exactly one normal write (`normalWrites === 1`); see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §2.1 and §2.3.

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
5. **Dual-Backend Safety**:
   - Pure TSL (`three/tsl` + `three/webgpu` node materials). Zero raw GLSL `onBeforeCompile` or WebGL-only extensions.
   - Render in the isolated LookDev studio (`src/scenes/005-vice-ocean-drive-7r/lookdev.ts`, `src/scenes/006-shinkai-coastal-anime/lookdev.ts`, or `src/scenes/011-battlefield-urban-ruins/lookdev.ts`) on sphere, rounded cube, and bevel plate; assert **0 shader/GL warnings** on both WebGPU and WebGL2, and verify AOV albedo/roughness/metalness lint passes with **0 errors**.

---

## 4. R7 Asset & Material Promotion Protocol

Promotion is **monotonic** and happens **only** in R7 after every machine gate and visual critique has passed:

### Material Promotion (`lookdev.status: "verified"`)
- [ ] Recipe lives in `src/materials/<pack>/` and uses `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`).
- [ ] Passed R4 LookDev sheet + AOV physical-bounds lint (`0` errors).
- [ ] Passed R5–R7 scene integration (0 normal-overwrite violations, `flatBlockMaxFrac <= 0.10`, 0 console/shader warnings on WebGPU & WebGL2).
- [ ] `src/materials/manifest.json` updated with `lookdev.status = "verified"` and evidence pointers (`metrics.json` / `lookdev-sheet.png` or AOV stats).

### Asset Promotion (`status: "promoted"`)
- [ ] Modular factory lives in `src/assets/<pack>/<name>.ts` (pure, parameterized, zero hardcoded scene globals).
- [ ] Real-world dimensions (`realDims`) match live bounding box within `1–5%` (`assetDims` gate pass).
- [ ] Passes contact grounding (`|dy| <= 0.02 m`), 0 illegal clipping pairs, and 100% PBR material coverage.
- [ ] `src/assets/manifest.json` updated to `"status": "promoted"` with `file`/`source`, `realDims`, `materials`/`recipes`, and `promotion` evidence.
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
