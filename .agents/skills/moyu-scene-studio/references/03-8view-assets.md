# Gate 3 — Lookup-Before-Create, 4-Class Split & `6+2` Neutral D65 Assets

> Active Quadrants: **Q2** (Asset Catalogs, Contracts & `6+2` Rig) · **Q3** (Reusable Craft Ops) · **Q4** (Blender / Modular Asset Packs)
> Return to master router: [`SKILL.md`](../SKILL.md)

Never author a mesh or material shader from scratch before checking what already exists in Q1, Q2, and Q3. Never approve an asset from a single hero camera angle or a sunset-lit scene render.

---

## 1. Lookup-Before-Create Protocol

Run this read-only inventory query before creating any new material or asset:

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

**Decision Tree across Q1 / Q3 / Q4**:
1. Universal math (`bumpNormal`, `bakeOcc`, `bakeAutoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `lutFbm`, `lod`, `aaFactor`, `surfaceCurvature`) → import from `@/runtime` (`src/runtime/index.ts`).
2. Existing style-defining op → import from `src/styles/index.ts` (`photoreal-ornate`, `photoreal-cinematic`, `anime-painterly`, `anime-ghibli`, `photoreal-gritty`).
3. Exact material or asset match → import directly from `src/materials/` or `src/assets/` (including modular JR kits under `src/assets/environments/jr-station/` and 18 normalized vehicles in `src/assets/vehicles/manifest.json`).
4. Close match (different tint/wear/scale) → add a named `variant` or parameter option instead of duplicating files.
5. Genuinely new style craft → author a pure, shift-invariant operator under `src/styles/` (**Lift-to-Function**) and re-export from its namespace barrel.
6. Silhouette, thickness (`< 8 mm`), missing back/top detail, or clipping defect (`Fault.owner: "GEOMETRY"`) → fix the mesh generator (`tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`, `tools/blender-char-gen/prep_optics_bust.py`, `scripts/ingest-car-glb.mjs`, or modular builders in `src/assets/`), never a shader.

---

## 2. 4-Class Topology Split & Meso Silhouette Breakup

Split every asset into one of 4 physical topology classes and eliminate razor-sharp primitive silhouettes in geometry:

| Class | Physical Category | Key Modeling Requirements |
|---|---|---|
| **Class A** | **Discrete Hero Props** (vending machines, benches, lanterns, signs, vehicles, characters, trees) | Full 360° watertight `>= 8 mm` solids, rear louvers/hinges/fasteners, finished underside, flared roots/feet, chamfered edges. |
| **Class B** | **Modular Repeatable Kits** (station bays, wall bays, ramparts, colonnades at exact pitch e.g. `3.25 m`, `6.5 m`, `20.0 m`) | Closed seam end-caps, interlocking flashing, exact `-pitch / 0 / +pitch` tiling (`MODULAR_3BAY_SEAM_CONTINUITY <= 2 mm`), back/top parity. |
| **Class C** | **Continuous Splines** (rails, curbs, tactile strips, catenary/conduit cables, vines, moldings) | Smooth parameterized sweeps with consistent outward winding and closed caps. |
| **Class D** | **3-Ring Horizon Blocks** (distant urban blocks & viaducts) | Real multi-story modules (e.g. `src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb`, `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`) with rear elevations and rooftop plant silhouettes — never blank boxes. |

**Mandatory Meso Silhouette Breakup**:
- Replace crisp box edges and flat snow/dirt painted stripes with true 3D meso geometry: `6–18 cm` overhanging snow/transition shells, chamfered stone quoins, recessed joints, embedded timber/masonry interrupts, bracket hardware, and alpha-cutout botanical sprig cards (`attachment: 'foliage-card'`).
- Use Blender 5.3 SubD/articulation pipelines for hero mechanical & organic assets (`tools/blender-car-gen/generate_supercar.py`, `tools/blender-car-gen/articulate_ferrari.py`, `tools/blender-char-gen/prep_optics_bust.py`), normalized via `scripts/ingest-car-glb.mjs` (`1 unit = 1 m`).

---

## 3. Mandatory `ContactCouplingMode` Tagging

Tag **every** asset manifest entry (`contactMode`) and runtime mesh (`mesh.userData.contactMode`) with its exact physical junction class so `WorldCouplingField` v2 (`src/runtime/WorldCouplingField.ts`) and `Lens` (`BOUNDARY_COLOR_CONTINUITY`) evaluate the real contact physics:

- **`'organic-grow'`**: grass, moss, weeds, vines, ferns, shrubs, roots, tree trunks emerging from soil/cracks (blends root color & lighting into underlying ground RVT).
- **`'weathered-rest'`**: masonry, concrete, stone walls, sleepers, planters, boulders, wooden benches resting on ground (warm grime skirt + monotonic `0 cm` ground bounce).
- **`'clean-gasket'`**: rubber gaskets, train/screen-door cabinets, glass frames, stainless posts, enamel signs, vehicles (tight clean seam with minimal grime bleed).

---

## 4. Isolated Neutral CIE D65 `6+2` & `3-Bay` Gate (`npm run verify:assets`)

Independent of scene lighting (`eval/static/assetRig.ts`, `eval/static/assetBrowserHarness.ts`, `scripts/verify-asset-views.ts`), every standalone or modular asset runs under pure neutral **6500K CIE D65** `PhysicalSkyPMREM` + Key/Fill in both **Clay+Crease** (`18°` edges) and **D65 Material** modes:

- **Tier-1 `6+2` Contact Sheet (`4×2`)**: `Front (0°)`, `Right (+90°)`, `Back (180°)`, `Left (270°)`, `Top (+90° pitch, 18° FOV)`, `Bottom / Plinth (-78° pitch)`, `Upper-3/4 (+35°/+28°)`, `Lower-3/4 (-145°/-22°)` (`--mode tier1`).
- **Tier-2 `4-View + 3-Bay Tiling` (`2×2` + `1.000 mm/px` seam pass)**: `Front-3/4`, `Back-3/4`, `Top (+90°)`, and `-pitch, 0, +pitch` join (`--mode tier2 --pitch <m> --tile-axis x|z`).

| Rule ID | Physical Invariant | Owner |
|---|---|---|
| `BACK_AND_TOP_DETAIL_PARITY` | `Back`/`Back-3/4` and `Top` Clay+Crease edge energy, luma relief, and depth variance must not collapse relative to `Front` (`edgeRatio >= 0.25` OR `lumaRatio >= 0.35 & depthRatio >= 0.20`). | `GEOMETRY` |
| `INTRINSIC_D65_ALBEDO_CALIBRATION` | Dielectric unlit linear albedo in `[0.03, 0.85]`, baked black shadow `< 0.015` share `<= 3%`, zero pre-baked sunset/sky bias (`|Δtop-side| <= 0.20`). | `MATERIAL` |
| `MODULAR_3BAY_SEAM_CONTINUITY` | Tier-2 `-pitch, 0, +pitch` join shows zero void crack (`gap <= 2.0 mm`, `medianDepthStep <= 15.0 mm`). | `GEOMETRY` |

```bash
npm run verify:assets -- --self-test
npx tsx scripts/verify-asset-views.ts --asset <path-to-glb-or-ts> --mode tier1
npx tsx scripts/verify-asset-views.ts --asset <path-to-glb-or-ts> --mode tier2 --pitch <m> --tile-axis x
```
