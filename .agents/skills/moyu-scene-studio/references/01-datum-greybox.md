# Gate 1 — Datum Blueprint, Roam Contract & 360° Greybox Closure

> Active Quadrants: **Q2** (Universal Contracts & `Law` Gate) · **Q4** (Scene Workspace `datum.json`, `refs/`, Greybox)
> Return to master router: [`SKILL.md`](../SKILL.md)

Never build geometry from memory, and never run `Lens` or author lookdev materials until Gate 1 passes with `0` faults across 100% of visible meshes (`checkedMeshes === totalMeshes`).

---

## 1. Screened Reference Acquisition (`Datum` First)

1. Acquire 3–5 HD (`>= 1920×1080`) reference frames via `scripts/fetch-refs.ts` (`npm run fetch:refs -- --help`) or `ffmpeg` frame extraction.
2. Open **every** candidate PNG/JPG via `read_file` to discard motion blur, transition dissolves, duplicate angles, and HUD clutter.
3. Save screened frames inside the scene workspace (e.g., `src/scenes/017-koenji-ruins-anime/refs/hero-01-koenji-sign-platform.png` and `src/scenes/018-koenji-golden-photoreal/refs/hero-01-koenji-sign-golden.png`).
4. Author a concise `datum.json` validated by `parseDatumSpec` in `eval/static/types.ts`:
   - `sceneId`, `title`, `lens` (`"photoreal"` | `"anime"`), `units: "meters"`.
   - `heroReference` and `references[]` (`>= 3` screened `>= 1080p` frames relative to scene directory).
   - `sun`: `{ azimuthDeg, elevationDeg }` (baseline key-light orientation; `Lens` rotates azimuth `+90°` during relight verification).
   - `cameras`:
     - `hero` (perspective: `pos`, `target`, `fov`, optional `near`/`far`).
     - `oblique_45` (elevated 45° overview perspective verifying structural completeness & 360° horizon).
     - `ortho_top` (orthographic plan view with `orthoHalfHeight`).
   - `gauges`: real-world metric rulers (`span-x`, `span-y`, `span-z`, `min-span-xz`, `max-span-xz`, `inner-gap-x`, `inner-gap-z`, `center-dist-x`, `center-dist-z`, `center-dist-xz`, `vertical-clearance`, `top-offset-y`) with strict `[minM, maxM]` tolerance bands — e.g. `1.067 m` JR narrow track gauge, `1.10 m` platform/handrail height, `0.30 m` tactile tiles, `[3.0, 3.8] m` canopy clearance, `[5.5, 7.5] m` column bay spacing.
   - `horizonClosure`: defaults to `true` for all real scenes (`false` is permitted only in tiny unit self-test fixtures).
   - Optional `sceneGlb`, `sceneModule`, and `attachments` overrides.

*(Legacy R7 showcases `005`, `006`, `011`, `012`–`016` also retain their `brief.json` and `gates.ts` files intact for regression reproducibility.)*

---

## 2. Stage 0 Greybox & 3-Ring `360°` Horizon Closure

Block out macro architectural sockets and surround the active site with 3 concentric depth rings before splitting final hero assets:

1. **Ring 1 — Foreground & Midground**: Grounded site deck, primary tracks/courtyards, walls, columns, beams, canopies, and major prop sockets at exact `datum.json` metric dimensions.
2. **Ring 2 — Modular Urban / Architectural Surround**: Repeatable architectural blocks built from real modular kits rather than ad-hoc grey boxes — e.g. `src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb` and `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`.
3. **Ring 3 — Distant Skyline & Terrain Horizon**: Continuous perimeter horizon enclosure so neither `hero`, `oblique_45`, nor any 8-azimuth `360°` roam view exposes a void leak or floating rectangular ground slab.

---

## 3. Roamability & Walkability Contract (`roamContract.ts`)

For any explorable/roamable environment (following `src/scenes/019-yuhuang-snow-bastion/roamContract.ts`), author `roamContract.ts` defining:
- Walkable `waypoints` across decks, ramps, stairs, bridges, and upper terraces.
- Directed navigation `edges` verifying step rise, clearance headroom, slope continuity, and unobstructed capsule paths.
- `parapetProbes` proving zero fall-off ledges along balconies, ramparts, and platforms.

Run the pure-Node verifier (`eval/static/roamVerifier.ts`, `scripts/verify-roam.ts`):

```bash
npm run verify:roam -- --self-test
npx tsx scripts/verify-roam.ts --scene <scene-id> --out renders/roam-<scene-id>.json
```

---

## 4. Complete `Law` Rule Catalog (`scripts/verify-law.ts`)

Pure Node (`< 1s`, zero browser), inspecting 100% of visible meshes (`checkedMeshes === totalMeshes`):

| Rule ID | Physical Invariant | Owner |
|---|---|---|
| `TOPOLOGY_INTEGRITY` | Finite vertex positions, normals, world matrices (0 `NaN`/`Inf`), valid indices, 0 degenerate triangles, positive transform determinant (`det > 0`), UVs on textured meshes. | `GEOMETRY` |
| `SOLID_MIN_THICKNESS` | Every `"ground"`, `"rest"`, and `"anchor"` mesh is a closed manifold shell with minimum wall thickness `>= 8.0 mm` (`0.008 m`). Single-sided open planes (`PlaneGeometry`) are banned on architectural solids; only `"foliage-card"`, `"water-plane"`, and `"decal"` may be open sheets. | `GEOMETRY` |
| `VISIBLE_BACKFACE` | Zero inward-facing backface exposures from calibrated camera raycasts. | `GEOMETRY` |
| `PER_OBJECT_ORTHO_BOX_BAN` | Non-ground/non-track solid meshes (`hero` hit share `>= 1.2%` OR area `>= 2.0 m²`) cannot be un-beveled orthogonal boxes: fails when `orthoTriadAreaShare > 0.90` AND closed interior `[8°, 82°]` dihedral bevel density `< 0.35 m/m²` (open edges excluded). | `GEOMETRY` |
| `ATTACHMENT_REST_EMBED` | `"rest"` meshes seat on upward-facing support beneath their XZ footprint within `[-2.0 mm, +15.0 mm]` signed embed. | `LAYOUT` |
| `ATTACHMENT_ANCHOR_EMBED` | `"anchor"` meshes intersect a structural peer within `[2.0 mm, 100.0 mm]` 3D OBB SAT embed. | `LAYOUT` |
| `ATTACHMENT_DEEP_COLLISION` | Zero solid mesh pairs interpenetrate deeper than `100.0 mm` (`0.100 m`). | `LAYOUT` |
| `ATTACHMENT_UNGROUNDED_ISLAND` | Every visible mesh reaches a `"ground"` root component (0 floating islands). | `LAYOUT` |
| `DATUM_SCALE_GAUGE` | Every `datum.json` gauge measures inside `bandM` (millimeter delta reported on failure). | `LAYOUT` |
| `GEOMETRIC_DENSITY_3SCALE` | Hero frustum solids combine Macro (`> 2 m`), Meso (`0.1–2 m`), and Micro (`5–100 mm`) closed interior dihedral creases (`>= 8°`, `edge.normals.length >= 2`; `foliage-card` open edges excluded), `macroShare <= 90%`. | `GEOMETRY` |
| `FRUSTUM_HORIZON_CLOSURE` | `hero` sub-horizon ray grid (`pitch ∈ [-15°, -0.4°]`) hits solid/`water-plane` geometry on 100% of rays (`subHorizonVoidShare === 0`). | `LAYOUT` |
| `OMNIDIRECTIONAL_HORIZON_CLOSURE` | Horizon closure holds across `oblique_45` (`pitch ∈ [-22°, -1.5°]`) AND an 8-azimuth `0°..315°` 360° roam envelope; rejects floating rectangular slabs. | `LAYOUT` |
| `NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS` | Static AST audit (`eval/static/styleSourceAudit.ts`) across imported `src/styles/` files: bans hardcoded scene world XYZ offsets, fixed region gates, and bay coordinate tables; allows shift-invariant frequency tiling, normals, and uniform-bounded `WorldCouplingField` samples. | `MATERIAL` |
| `NO_CAMERA_DEPENDENT_SCENE_BAKING` | Static AST audit across scene builders: bans camera/frustum dependencies (`camInvWorld`, `cameras.hero`, `.project()`, `edgePxSq`, distance cutoffs) inside geometry subdivision or vertex Contact AO (`aAutoOcc`) baking loops. | `GEOMETRY` |

---

## 5. Gate 1 Exit Command

```bash
npm run verify:law -- --scene <scene-id> --out renders/law-<scene-id>.json
# Add when scene defines roamContract.ts:
npx tsx scripts/verify-roam.ts --scene <scene-id>
```

Do not advance to Gate 2 (`--clay-hierarchy`) until `status === "PASS"` with `0` faults.
