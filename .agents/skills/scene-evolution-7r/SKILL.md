---
name: scene-evolution-7r
description: Master scene workflow playbook for moyu-threejs (Architecture v3.0 Datum · Law · Lens). Use when starting any new Three.js (WebGPU/TSL) scene, enforcing Datum -> Law -> Lens verification gates, routing GEOMETRY/LAYOUT/MATERIAL/LIGHT faults, or promoting reusable materials, assets, and style operators.
---

# Scene Evolution Playbook (`Datum · Law · Lens` + `6+2` — `moyu-threejs` v4.0)

Orchestration playbook for building, verifying, and shipping Three.js (`three/webgpu` + TSL) 3D environments in `moyu-threejs` under **Architecture v4.0** ([`ARCHITECTURE.md`](../../../ARCHITECTURE.md) and [`STATIC-VERIFICATION.md`](../../../docs/STATIC-VERIFICATION.md)) using the **`总 → 分 → 总`** 3-stage pipeline.

---

## 1. Codebase Ownership Map

| Scope | Repo Paths | Owner Skill | Responsibility |
|---|---|---|---|
| **Asset Compilation & Intake** | `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md), [`moyu-scene-director`](../moyu-scene-director/SKILL.md) | Screened reference keyframes, Blender geometry generation/articulation/baking, normalized metric GLBs (`1 unit = 1 m`). |
| **Universal Runtime Core** | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `autoContactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `PhysicalSkyPMREM`, `SimulationKernel`, vehicle & character solvers) | [`moyu-runtime-perf`](../moyu-runtime-perf/SKILL.md) | Style-agnostic 60 FPS WebGPU/WebGL2 rendering primitives, camera-invariant contact/RVT coupling, and fixed-timestep 4-Domain Tick DAG solvers. |
| **Materials, Style Ops & Catalogs** | `src/styles/`, `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/vehicles/manifest.json`, `src/assets/characters/`, `src/design-system/`, `scripts/promote.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md) | 37 reusable TSL/geometry operators, 75 materials, 60 promoted assets, 18 MIT vehicles, declarative creative tokens, `ContactCouplingMode`, and manifest promotion. |
| **Scene Workspace** | `src/scenes/<id>/` (`datum.json`, `refs/`, 3-ring layout, coupling, lighting, atmosphere, post) | [`moyu-scene-director`](../moyu-scene-director/SKILL.md) | Calibrated `Datum` spec, Stage 0 3-ring `360°` layout, Stage 2 RVT coupling, lighting & atmosphere integration, and visual strip inspection. |
| **Formal Static Verification** | `eval/static/`, `eval/lenses/photoreal.json`, `eval/lenses/anime.json`, `scripts/verify-asset-views.ts`, `scripts/verify-law.ts`, `scripts/verify-lens.ts` | Read-only gate to scene builders | Isolated `6+2` / `3-Bay` neutral D65 asset gate + `< 1s` Node `Law` gate + headless GPU per-`ObjectID` / OKLab boundary `Lens` gate + `+90°` relight + 3 comparison strips. |
| **Standalone Deliverables** | `dist-showcase/`, `dist-site/horizon-fleet/`, `vite.*.config.ts`, `scripts/verify-showcase.ts`, `scripts/verify-horizon-fleet.ts` | [`moyu-showcase-ship`](../moyu-showcase-ship/SKILL.md) | Offline single-file `file://` HTML bundles & multi-asset showrooms verified on WebGPU and WebGL2 at 720p and Retina `2.0×` (`>= 60 FPS`). |

---

## 2. Core Operating Invariants

1. **`Datum` Before Geometry**: Acquire 3–5 HD `>= 1080p` reference frames (`scripts/fetch-refs.ts` or `ffmpeg`), screen every image via `read_file` to discard motion blur, transition dissolves, or HUD clutter, save into `src/scenes/<id>/refs/`, and author `datum.json` (metric scale gauges, sun azimuth/elevation, `hero` / `oblique_45` / `ortho_top` cameras).
2. **Lookup-Before-Create**: Check `src/runtime/`, `src/styles/`, `src/materials/manifest.json`, `src/assets/manifest.json`, and `src/assets/vehicles/manifest.json` before authoring new shaders or meshes.
3. **Lexicographical `6+2` → `Law` → `Lens` Short-Circuit**:
   - **Asset Gate (`6+2` D65)**: `npm run verify:assets` (`scripts/verify-asset-views.ts`) evaluates standalone/modular assets in isolation under neutral CIE D65 (`BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `MODULAR_3BAY_SEAM_CONTINUITY <= 2 mm`).
   - **Scene `Law`**: `npm run verify:law -- --scene <id>` inspects 100% of visible meshes (`checkedMeshes === totalMeshes`) in `< 1s` pure Node: finite topology, closed solid thickness `>= 8 mm`, outward winding, `"ground" | "rest" | "anchor"` attachment graph, `datum.json` metric gauges, 3-scale dihedral density, `OMNIDIRECTIONAL_HORIZON_CLOSURE` (`oblique_45` + 8-azimuth `360°`), and `NO_CAMERA_DEPENDENT_SCENE_BAKING`.
   - **Scene `Lens`**: `npm run verify:lens -- --scene <id> --lens <photoreal|anime>` runs `Law` first (blocking immediately on any `Law` fault), evaluates **every visible mesh (`>= 0.5%` pixels) independently** (`0` MSAA ID bleed, zero `c = a + b` averaging), enforces OKLab `BOUNDARY_COLOR_CONTINUITY` per `contactMode`, verifies `+90°` sun relight, and writes `strip-clay.png`, `strip-beauty.png`, and `strip-honesty.png`.
4. **Performance Built In & Zero-Detail-Loss Law**: Back every procedural material with `VolumeNoiseLUT` (`@/runtime`), wire `StaticShadowBaker`, `StaticMergeProxy`, `DirtyPlanarReflector`, `WorldCouplingField`, and `CouplingPostStack` cleanly, and never delete foliage, props, bevels, shadows, reflections, or post to hit an FPS floor.
5. **Dual-Backend Parity**: Every deliverable runs over `file://` on both **WebGPU** and **WebGL2** with `0` external network requests, `0` console/page errors, and `0` shader warnings.

---

## 3. Staged `总 → 分 → 总` Build & Gate Progression

| Stage | Focus | Verification Gate |
|---|---|---|
| **`Stage 0` · Greybox, Sockets & 360° Closure (`总`)** | Screened `refs/*.png` + `datum.json` + macro sockets + 3-ring omnidirectional horizon closure (`hero`, `oblique_45`, `360°` roam; `src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb`, `src/assets/environments/jr-station/models/jr-overpass-concourse.glb`) | `read_file` on `refs/*.png`; `parseDatumSpec` valid; `OMNIDIRECTIONAL_HORIZON_CLOSURE` |
| **`Stage 1` · 4-Class Split & `6+2` D65 Assets (`分`)** | Split assets into Class A (discrete hero), Class B (modular 3-bay w/ roof/back parity), Class C (splines), Class D (3-ring horizon); tag `ContactCouplingMode`; shift-invariant `src/styles/` ops | `npm run verify:assets -- --asset <path>` → **PASS** (`BACK_AND_TOP_DETAIL_PARITY`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `MODULAR_3BAY_SEAM_CONTINUITY`) |
| **`Stage 2` · Hot-Swap & 3-Layer Coupling (`总`)** | Hot-swap verified assets into Stage 0 sockets + ① world-space `bakeAutoContactOcclusion({ refineContactSeams: true })`, ② `WorldCouplingField` v2 Tri-Zone Ground RVT & `computeTwoBodyColoredContactAO`, ③ `CouplingPostStack` (Karis clamp) | `npm run verify:law -- --scene <id>` → `npm run verify:lens -- --scene <id>` → **PASS** + inspect `strip-clay.png`, `strip-beauty.png`, `strip-honesty.png` via `read_file` |
| **`Stage 3` · Runtime Perf & Ship** | `StaticMergeProxy`, `StaticShadowBaker`, `DirtyPlanarReflector`, Vite 8 single-file HTML showcase, manifest promotion | `npm run verify:showcase -- --html dist-showcase/<scene>.html --min-fps-retina 60` + `npm run promote -- --check` + `npm run verify:skills` |

---

## 4. Deterministic Fault Routing (`Fault.owner`)

Route every machine fault or visual strip critique defect directly to the owner of the broken data — never to a downstream stage that hides it:

| `Fault.owner` / Symptom | Target Skill | Mandatory Fix | Hard Prohibition |
|---|---|---|---|
| **`GEOMETRY`** (`TOPOLOGY_INTEGRITY`, `SOLID_MIN_THICKNESS` `< 8 mm`, `VISIBLE_BACKFACE`, `GEOMETRIC_DENSITY_3SCALE`, `BACK_AND_TOP_DETAIL_PARITY`, `MODULAR_3BAY_SEAM_CONTINUITY`) | `moyu-library-curator`, `moyu-scene-director` | Rebuild closed `>= 8 mm` solids with full 360° back/top detail parity, modular `<= 2 mm` seam continuity, and real Meso/Micro bevels in `tools/` or `src/assets/`. | Never mask paper walls, blank backs, flat roofs, or seam cracks with bump shaders, fog, rim light, or camera angle. |
| **`LAYOUT`** (`ATTACHMENT_REST_EMBED`, `ATTACHMENT_ANCHOR_EMBED`, `ATTACHMENT_DEEP_COLLISION` `> 100 mm`, `ATTACHMENT_UNGROUNDED_ISLAND`, `DATUM_SCALE_GAUGE`, `OMNIDIRECTIONAL_HORIZON_CLOSURE`, `NO_CAMERA_DEPENDENT_SCENE_BAKING`) | `moyu-scene-director` | Seat `"rest"` (`[-2, +15] mm`) & `"anchor"` (`[2, 100] mm`) joints, close all 3 horizon rings across `oblique_45` + `360°` roam, and bake seam refinement/AO purely in 3D world space. | Never hide floating parts or bare horizon slabs with crops, ad-hoc grey boxes, or frustum-dependent vertex splitting/AO. |
| **`MATERIAL`** (`ALBEDO_PHYSICAL_BAND`, `METALLIC_POLARIZATION`, `INTRINSIC_D65_ALBEDO_CALIBRATION`, `BOUNDARY_COLOR_CONTINUITY` unlit moat/organic transition, `ALBEDO_INTRA_FACE_NOISE`, `SURFACE_ROUGHNESS_VARIANCE`, `MICRO_NORMAL_HF_BOUND`, `SHADING_TERMINATOR_PROFILE`) | `moyu-library-curator` | Calibrate neutral D65 albedo (zero sunset/shadow bias), wire `WorldCouplingField` v2 + `ContactCouplingMode` Tri-Zone RVT root blending, and keep `src/styles/` operators shift-invariant. | No inline one-off shader hacks in `src/scenes/`, no hardcoded world XYZ in `src/styles/`, and no style logic in `src/runtime/`. |
| **`LIGHT`** (`CEL_VALUE_CLUSTERS`, `SHADOW_KEY_HUE_SHIFT`, `CONTACT_AO_JUNCTION`, `BOUNDARY_COLOR_CONTINUITY` beauty moat/`0–11 cm` bounce gap, `RELIGHT_BLACK_CRUSH`, `RELIGHT_WHITE_CLIP`, `RELIGHT_BAKED_SHADOW_FREEZE`) | `moyu-scene-director`, `moyu-runtime-perf` | Supply sky/HDRI `scene.environment` IBL, tune cel/PBR bounce (`0 cm` start via `computeTwoBodyColoredContactAO`), use `CouplingPostStack` Karis clamp, and keep shadows dynamic. | Never paint dark cast shadows or `0–11 cm` bounce gaps into base albedo/vertex color. |
| **FPS Drop / WebGL2 Warning** | `moyu-runtime-perf`, `moyu-showcase-ship` | Run subsystem ablations (`noshadow`, `freeze`, `noreflect`, `nopost`, `flat`) and optimize via `src/runtime/` + Vite single-file config (`>= 60 FPS` Retina). | **Zero-Detail-Loss Law**: never cut geometry, foliage, shadows, reflections, or post. |

---

## 5. Promotion & Repo Integrity Gate

Before finishing a scene or architecture change, promote reusable materials/assets via `npm run promote` (`scripts/promote.ts`) and verify all gates exit `0`:

```bash
npm run typecheck
npm run verify:law -- --self-test
npm run verify:assets -- --self-test
npm run verify:coupling
npm run verify:lens -- --self-test
npm run promote -- --check
npm run verify:skills
```
