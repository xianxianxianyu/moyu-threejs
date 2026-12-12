---
name: scene-evolution-7r
description: Master scene workflow playbook for moyu-threejs (Architecture v3.0 Datum · Law · Lens). Use when starting any new Three.js (WebGPU/TSL) scene, enforcing Datum -> Law -> Lens verification gates, routing GEOMETRY/LAYOUT/MATERIAL/LIGHT faults, or promoting reusable materials, assets, and style operators.
---

# Scene Evolution Playbook (`Datum · Law · Lens` — `moyu-threejs` v3.0)

Orchestration playbook for building, verifying, and shipping Three.js (`three/webgpu` + TSL) 3D environments in `moyu-threejs` under **Architecture v3.0** ([`ARCHITECTURE.md`](../../../ARCHITECTURE.md) and [`STATIC-VERIFICATION.md`](../../../docs/STATIC-VERIFICATION.md)).

---

## 1. Codebase Ownership Map

| Scope | Repo Paths | Owner Skill | Responsibility |
|---|---|---|---|
| **Asset Compilation & Intake** | `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md), [`moyu-scene-director`](../moyu-scene-director/SKILL.md) | Screened reference keyframes, Blender geometry generation/articulation/baking, normalized metric GLBs (`1 unit = 1 m`). |
| **Universal Runtime Core** | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `SimulationKernel`, vehicle & character solvers) | [`moyu-runtime-perf`](../moyu-runtime-perf/SKILL.md) | Style-agnostic 60 FPS WebGPU/WebGL2 rendering primitives and fixed-timestep 4-Domain Tick DAG solvers. |
| **Materials, Style Ops & Catalogs** | `src/styles/<style>/ops/`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json`, `src/assets/characters/`, `src/design-system/`, `scripts/promote.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md) | 35 reusable TSL/geometry craft operators, 73 materials, 53 modular assets, 18 MIT vehicles, declarative creative tokens, and manifest promotion. |
| **Scene Workspace** | `src/scenes/<id>/` (`datum.json`, `refs/`, geometry/layout, lighting, atmosphere, post) | [`moyu-scene-director`](../moyu-scene-director/SKILL.md) | Calibrated `Datum` spec, solid multi-scale layout, lighting & atmosphere integration, and visual strip inspection. |
| **Formal Static Verification** | `eval/static/`, `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `scripts/verify-law.ts`, `scripts/verify-lens.ts` | Read-only gate to scene builders | `< 1s` Node `Law` gate + headless GPU per-`ObjectID` `Lens` gate + `+90°` sun relight + 3 full-resolution comparison strips. |
| **Standalone Deliverables** | `dist-showcase/`, `dist-site/horizon-fleet/`, `vite.*.config.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts` | [`moyu-showcase-ship`](../moyu-showcase-ship/SKILL.md) | Offline single-file `file://` HTML bundles & multi-asset showrooms verified on WebGPU and WebGL2 at 720p and Retina `2.0×`. |

---

## 2. Core Operating Invariants

1. **`Datum` Before Geometry**: Acquire 3–5 HD `>= 1080p` reference frames (`scripts/fetch-refs.ts` or `ffmpeg`), screen every image via `read_file` to discard motion blur, transition smears, or HUD clutter, save into `src/scenes/<id>/refs/`, and author `datum.json` (metric scale gauges, sun azimuth/elevation, `hero` / `oblique_45` / `ortho_top` cameras).
2. **Lookup-Before-Create**: Check `src/runtime/`, `src/styles/<style>/ops/`, `src/materials/manifest.json`, `src/assets/manifest.json`, and `src/assets/vehicles/manifest.json` before authoring new shaders or meshes.
3. **Lexicographical `Law → Lens` Short-Circuit**:
   - **Stage 1 (`Law`)**: `npm run verify:law -- --scene <id>` inspects 100% of visible meshes (`checkedMeshes === totalMeshes`) in `< 1s` pure Node: finite topology, closed solid thickness `>= 8 mm` (no paper walls), outward normal winding, `"ground" | "rest" | "anchor"` attachment graph (`[-2, +15] mm` rest, `[2, 100] mm` anchor, `<= 100 mm` max overlap, 0 floating islands), `datum.json` metric gauges, and Macro/Meso/Micro dihedral crease density.
   - **Stage 2 (`Lens`)**: `npm run verify:lens -- --scene <id> --lens <photoreal|anime>` runs `Law` first (blocking immediately on any `Law` fault), renders un-aliased 24-bit `ObjectID` (`0` bleed pixels) + `Albedo` + `Roughness/Metalness` + `WorldNormal` + `LinearDepth` + `Clay` + `Beauty` + `Relight (+90°)`, evaluates **every visible mesh (`>= 0.5%` pixels) independently** (no `c = a + b` whole-frame averaging!), and writes `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png`.
4. **Performance Built In & Zero-Detail-Loss Law**: Back every procedural material with `VolumeNoiseLUT` (`@/runtime`), wire `StaticShadowBaker`, `StaticMergeProxy`, `DirtyPlanarReflector`, and `AdaptivePostStack` cleanly, and never delete foliage, props, bevels, shadows, reflections, or post to hit an FPS floor.
5. **Dual-Backend Parity**: Every deliverable runs over `file://` on both **WebGPU** and **WebGL2** with `0` external network requests, `0` console/page errors, and `0` shader warnings.

---

## 3. Staged Build & Gate Progression

| Stage | Focus | Verification Gate |
|---|---|---|
| **1 · `Datum` Blueprint** | Screened `refs/*.png` + `datum.json` (metric gauges, sun, `hero` / `oblique_45` / `ortho_top` cameras) + library lookup | `read_file` inspection of all `refs/*.png`; `parseDatumSpec` valid |
| **2 · Solid Layout & `Law`** | Closed `>= 8 mm` solid architecture & modular assets, controlled `"ground" \| "rest" \| "anchor"` assembly, Macro/Meso/Micro bevels & structural framing | `npm run verify:law -- --scene <id>` → **PASS** (`checkedMeshes === totalMeshes`, 0 faults) + inspect `strip-clay.png` |
| **3 · Materials, Lighting & `Lens`** | `VolumeNoiseLUT` + single-height `bumpNormal` TSL recipes (or cel shaders), sky/HDRI `PMREMGenerator` IBL, contact AO (`bakeOcc` / `aoNode`), dynamic shadows | `npm run verify:lens -- --scene <id>` → **PASS** (0 per-`ObjectID` faults, `+90°` relight clean) + inspect `strip-clay.png`, `strip-beauty.png`, `strip-honesty.png` via `read_file` |
| **4 · Runtime Acceleration & Ship** | `StaticMergeProxy`, `StaticShadowBaker`, `DirtyPlanarReflector`, `AdaptivePostStack`, Vite 8 single-file HTML showcase, manifest promotion | `npm run verify:showcase -- --html dist-showcase/<scene>.html` (WebGPU + WebGL2, 720p & Retina `2.0×`) + `npm run promote -- --check` + `npm run verify:skills` |

---

## 4. Deterministic Fault Routing (`Fault.owner`)

Route every machine fault or visual strip critique defect directly to the owner of the broken data — never to a downstream stage that hides it:

| `Fault.owner` / Symptom | Target Skill | Mandatory Fix | Hard Prohibition |
|---|---|---|---|
| **`GEOMETRY`** (`TOPOLOGY_INTEGRITY`, `SOLID_MIN_THICKNESS` `< 8 mm` or paper wall, `VISIBLE_BACKFACE`, `GEOMETRIC_DENSITY_3SCALE`, bad silhouette) | `moyu-library-curator`, `moyu-scene-director` | Rebuild solid closed geometry (`>= 8 mm` walls/slabs/flanges), fix winding/UVs, add real Meso framing & Micro bevels in `tools/` or `src/assets/`. | Never mask paper walls, missing bevels, or bad silhouettes with bump shaders, fog, rim light, or camera angle. |
| **`LAYOUT`** (`ATTACHMENT_REST_EMBED`, `ATTACHMENT_ANCHOR_EMBED`, `ATTACHMENT_DEEP_COLLISION` `> 100 mm`, `ATTACHMENT_UNGROUNDED_ISLAND`, `DATUM_SCALE_GAUGE`) | `moyu-scene-director` | Seat `"rest"` props within `[-2, +15] mm`, anchor structural joints within `[2, 100] mm`, resolve `> 100 mm` overlaps, and match metric `datum.json` gauges. | Never hide floating parts or deep interpenetration with grass, AO darkening, or tight crops. |
| **`MATERIAL`** (`ALBEDO_PHYSICAL_BAND`, `METALLIC_POLARIZATION`, `ALBEDO_INTRA_FACE_NOISE`, `SURFACE_ROUGHNESS_VARIANCE` flat plastic, `MICRO_NORMAL_HF_BOUND`, `SHADING_TERMINATOR_PROFILE`) | `moyu-library-curator` | Fix reflectance/metallic polarization, add world-space `VolumeNoiseLUT` roughness breakup (photoreal) or clean cel faces (anime), and lift reusable craft into `src/styles/<style>/ops/`. | No inline one-off shader hacks in `src/scenes/` and no style logic in `src/runtime/`. |
| **`LIGHT`** (`CEL_VALUE_CLUSTERS`, `SHADOW_KEY_HUE_SHIFT`, `CONTACT_AO_JUNCTION`, `RELIGHT_BLACK_CRUSH`, `RELIGHT_WHITE_CLIP`, `RELIGHT_BAKED_SHADOW_FREEZE`) | `moyu-scene-director`, `moyu-runtime-perf` | Supply sky/HDRI `scene.environment` IBL so metals never crush black, tune exposure/cel key-shadow hue shift, wire physical `aoNode` / `bakeOcc`, and remove any baked-in albedo shadows. | Never paint dark cast shadows into base albedo/vertex color. |
| **FPS Drop / WebGL2 Warning** | `moyu-runtime-perf`, `moyu-showcase-ship` | Run subsystem ablations (`noshadow`, `freeze`, `noreflect`, `nopost`, `flat`) and optimize via `src/runtime/` + Vite single-file config. | **Zero-Detail-Loss Law**: never cut geometry, foliage, shadows, reflections, or post. |

---

## 5. Promotion & Repo Integrity Gate

Before finishing a scene or architecture change, promote reusable materials/assets via `npm run promote` (`scripts/promote.ts`) and verify all gates exit `0`:

```bash
npm run typecheck
npm run verify:law -- --self-test
npm run verify:lens -- --self-test
npm run promote -- --check
npm run verify:skills
```
