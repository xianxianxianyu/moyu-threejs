---
name: scene-evolution-7r
description: Master playbook for the 4-Layer × 7-Round Gated Pipeline (R1–R7) in moyu-threejs. Use when starting any new photorealistic Three.js (WebGPU/TSL) scene, running multi-round visual evolution, enforcing per-round layer write boundaries, routing Step 06 visual or performance faults, or executing the R7 reverse promotion flywheel.
---

# Scene Evolution 7R — Master Playbook (`moyu-threejs`)

Executable orchestration protocol for building AAA procedural Three.js (`three/webgpu` + TSL) scenes in `moyu-threejs` through 7 gated rounds (`R1`–`R7`) across the **Architecture v2.0** three orthogonal axes ([`ARCHITECTURE.md`](../../../ARCHITECTURE.md)): the Static 2 × 2 Matrix + L0 Content Acquisition, the Dynamic 4-Domain Tick DAG, and the Isolated Eval & Formal Verification axis ([`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md)). Work flows through 5 execution layers (`L0`–`L4`).

## When to Use

- Starting any new photorealistic 3D scene under `src/scenes/`.
- Advancing an active scene between rounds (`R1` → `R7`) with programmatic + visual gates.
- Diagnosing a visual regression, material defect, grounding/scale error, or FPS drop during Step 06 critique.
- Promoting proven scene materials, modular assets, or runtime primitives back into the shared library at `R7`.

---

## 1. The Layer (`L0`–`L4`) × 2×2 Quadrant Architecture Map

Every file in `moyu-threejs` belongs to one execution layer and one quadrant (`Q1`–`Q4`, defined in [`ARCHITECTURE.md`](../../../ARCHITECTURE.md)). Never bypass layer or quadrant boundaries with cross-layer hacks.

| Layer | Quadrants | Name | Exact Repo Paths | Owner Skill | Responsibility |
|---|---|---|---|---|---|
| **L0** | **Pre-matrix** | Content Acquisition & Asset Compilation | `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs`, `scripts/fetch-refs.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md) (intake), [`moyu-scene-director`](../moyu-scene-director/SKILL.md) (Gate 0) | Blender as compiler/assembler/baker. Procedural periodic geometry (chains, scales, fasteners, groom) vs high-density organic/hero sculpts; baked curvature/AO/ID/normal maps; normalized GLB + contract. **Owns silhouette, anatomy, sculpt, topology.** |
| **L1** | **Q1** (Universal `Fn`) | Runtime Acceleration Core | `src/runtime/index.ts`, `src/runtime/VolumeNoiseLUT.ts`, `src/runtime/StaticShadowBaker.ts`, `src/runtime/StaticMergeProxy.ts`, `src/runtime/AdaptivePostStack.ts`, `src/runtime/DirtyPlanarReflector.ts`, `src/runtime/surfaceNormals.ts`, `src/runtime/contactOcclusion.ts` | [`moyu-runtime-perf`](../moyu-runtime-perf/SKILL.md) | Pure style-agnostic WebGPU/WebGL2 primitives: 64³ 3D noise LUTs, single-bake shadows, lossless static merge proxy, single-MRT cinematic post, camera-dirty planar reflections, Mikkelsen `bumpNormal`, and `bakeOcc`. Zero style or scene logic. |
| **L2** | **Q2** + **Q3** + **Q4** | Library, Style Ops & Design Tokens | `src/styles/index.ts`, `src/styles/photoreal-ornate/ops/`, `src/styles/photoreal-cinematic/ops/`, `src/styles/anime-painterly/ops/`, `src/styles/photoreal-gritty/ops/`, `src/materials/manifest.json`, `src/materials/wukong7r/`, `src/materials/vice7r/`, `src/materials/anime6r/`, `src/materials/wukongThunderclap/`, `src/materials/wukongTiger/`, `src/materials/wukongPurpleCloud/`, `src/materials/wukongPagoda/`, `src/assets/manifest.json`, `src/assets/wukong7r/`, `src/assets/vice7r/`, `src/assets/anime6r/`, `src/assets/wukongThunderclap/`, `src/assets/wukongTiger/`, `src/assets/wukongPurpleCloud/`, `src/assets/wukongPagoda/`, `src/design-system/`, `src/design-system/styles/`, `src/design-system/styles/cross-style-transforms.json`, `scripts/promote.ts` | [`moyu-library-curator`](../moyu-library-curator/SKILL.md) | **Q3** style-specific pure TSL & geometry operators (`src/styles/<style>/ops/`, incl. `reliefCavityGoldPolish`, `filigreeOpenworkRelief`, `iridescentMembrane`, `porcelainGlazeGilt`, `snowAccumulation`, `windErodedSandstone`, `autumnSubsurfaceFoliage`, `carvedScriptRelief`, `PainterlyCloudSky`), **Q2** reusable manifests (148 materials / 133 verified, 76 promoted assets), **Q4** orthogonal Style Profiles + 4-dimension `cross-style-transforms.json` + material/asset packs, and `npm run promote`. |
| **L3** | **Q2** + **Q4** | Scene Assembly & Gates | `src/scenes/<id>/` (e.g. `src/scenes/004-wukong-shrine-7r/`, `src/scenes/005-vice-ocean-drive-7r/`, `src/scenes/006-shinkai-coastal-anime/`, `src/scenes/props/wukong-jingubang/`), `scripts/fetch-refs.ts` | [`moyu-scene-director`](../moyu-scene-director/SKILL.md) | Gate 0 multi-angle reference pack (`scripts/fetch-refs.ts`), scene `brief.json`, spatial layout, lighting rig, atmosphere, dressing, LookDev harness, scene-specific `gates.ts`, and round render evidence (`r4/`, `r7/`, `compare-ref-vs-3d.png`). |
| **L4** | **Delivery** | Standalone Deliverables | `dist-showcase/`, `vite.wukong-7r-60fps.config.ts`, `vite.vice-7r-showcase.config.ts`, `vite.anime-6r-showcase.config.ts`, `vite.prop-jingubang.config.ts`, `vite.prop-wind-tamer.config.ts`, `vite.prop-plantain-fan.config.ts`, `vite.prop-medicine-gourd.config.ts`, `package.json`, `scripts/verify-showcase.ts` | [`moyu-showcase-ship`](../moyu-showcase-ship/SKILL.md) | Zero-network single-file offline HTML bundles (`vite-plugin-singlefile`), interactive HUD & Quality/DPR controls, Playwright `file://` dual-backend verification & perf benchmarks. |

---

## 2. Core Operating Invariants

0. **Gate 0 — Multi-Angle Reference Pack (Before R1)**: Fetch HD official references via `scripts/fetch-refs.ts` (`3–5` cross-angle `>=1080p` refs for environments; `1–3` HD closeups + orthographic model sheet for hero props), visually screen every image with `read_file` to discard UI/combat-cluttered shots, record vetted paths in `brief.json` `references[]`, and verify side-by-side `compare-ref-vs-3d.png` in Step 06 & R7.
1. **Library-First Lookup (Before R1/R4)**: Always inspect `src/materials/manifest.json` and `src/assets/manifest.json` before authoring new assets or shaders. Reuse or parameterize existing L2 assets/recipes first.
2. **Performance Built In from R3/R4**: Author every R4 TSL recipe on `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`) and plan static shadow/proxy layers from R3–R5. Do not wait until R7 to fight 5 FPS shader ALU spikes.
3. **Zero-Detail-Loss Law**: Never cut foliage, pine needles, bamboo culms, props, bevels, shadows, reflections, or cinematic post to hit an FPS budget. Fix performance in L1/L4 only.
4. **No Regression of Prior Rounds**: When adding R7 polish (e.g., new paint slot or atmosphere profile), guard it behind a stage flag or new design-system slot/profile (`blueHourV4`, `paintR7`) so earlier round renders (`R1`–`R6`) remain reproducible.
5. **Dual-Backend Parity**: Every shader, reflector, shadow baker, and post pass must run cleanly on both **WebGPU** and **WebGL2** with **0 console errors, 0 page errors, and 0 GL/shader warnings**.
6. **Eval-First (v2)**: Freeze and sign the scene spec (`eval/specs/<id>.json`) at Gate 0, before R1. Builders never write under `eval/` and never put pass/fail thresholds in Q4 tokens. Checks activate per round (`off` / `advisory` / `gate`) and a numerical ratchet (`epsilon = 0.02`) blocks regressions. Schedules and formulas: [`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md) §A.6.
7. **Geometry Is Never Fixed by Shaders (v2)**: Silhouette, anatomy, sculpt, clipping, and floating defects are L0 / Q2 faults. Q3 operators consume L0 baked masks; they never darken, fog, or rim-light a region to hide broken geometry.
8. **Tick DAG Single-Writer Rule (v2)**: Dynamic entities simulate on a fixed timestep with domains ① Control FSM → ② Physics → ③ Motion/IK/PBD → ④ Camera, each the single writer of its own state. Presentation reads α-interpolated snapshots only. Dynamic entities pass FSM model checking, STL monitors (`ρ ≥ 0`), and bit-exact replay before R7.

---

## 3. 7-Round × 4-Layer Permission Matrix (`R1` → `R7`)

Do not advance to Round `N+1` until Round `N` passes **both** its machine gates **and** Step 06 honest visual critique.

| Round | Stage | Allowed Write Layers | Forbidden Layers | Invoke Skill(s) | Machine & Visual Gate Criteria |
|---|---|---|---|---|---|
| **Gate 0 (`R0`)** | Multi-Angle Reference Pack & Spec Freeze | **L3** (`refs/`, `brief.json` `references[]`) via `scripts/fetch-refs.ts`; eval maintainer (not the builder) freezes `eval/specs/<id>.json` | **L1**, **L2**, **L4**, scene code, builder writes to `eval/` | `moyu-scene-director`, `moyu-library-curator` (lookup only) | 3–5 cross-angle `>=1080p` refs (environments) or 1–3 HD closeups + orthographic sheet (hero props); 100% visually screened with `read_file` (0 HUD/combat clutter); vetted paths recorded in `brief.json` `references[]`; spec mode chosen (Reference / Weak-Reference / Text-Only). |
| **L0** (hero / dynamic assets) | Content Compile | **L0** (`tools/blender-car-gen/`, `tools/blender-char-gen/`, ingest) | **L1**, **L3** scene code, **L4** | `moyu-library-curator` | Normalized GLB + baked maps + rig/joint manifest; contract validates (`StandardCarRig`, `CharacterRigManifest`); `E0` geometry gates: penetration `<= 2 mm`, 0 floating parts, UV stretch p95 `<= 2.0`. |
| **R1** | Whitebox & Scale | **L3** (`brief.json`, layout/whitebox, `gates.ts`), **L2** (new `src/design-system/<scene>.json`) | **L1**, **L4**, L2 shaders | `moyu-scene-director`, `moyu-library-curator` (lookup only) | 100% inventory coverage; contact `\|dy\| <= 0.02 m`; 0 illegal clipping pairs; 0 void rays; camera clear (`nearOccluderDistance` clear); real-world scale within ±5%. |
| **R2** | Silhouette & Color Blockout | **L2** (modular asset geometry under `src/assets/<pack>/`), **L3** (scene assembly & blockout) | **L1**, **L4**, L2 final TSL shaders | `moyu-scene-director`, `moyu-library-curator` | Unobstructed focal sightline (`heroOcclusionMaxFrac <= 0.10`); focal coverage `0.35–0.55`; landmarks uncropped; silhouette reads cleanly without primitive clay slabs. |
| **R3** | Neutral-Material Lighting & Value | **L3** (lighting rig, sky/PMREM IBL), **L2** (`design-system` lighting tokens), **L1** (wire `StaticShadowBaker` early) | **L4**, L2 final surface recipes | `moyu-scene-director`, `moyu-runtime-perf` | Neutral clay override (`#9a9a9a`, roughness `0.78`); AgX luma contract (`mean 0.18–0.38`, near-black `< 10%`, clipped `< 1.5%`); warm/cool contrast ratio; clean key + practical shadow readability. |
| **R4** | Material LookDev Lab | **L2** (`src/materials/<pack>/`, `src/materials/manifest.json`, `src/design-system/lint*.ts`), **L3** (`lookdev.ts`) | **L3** layout/lighting, **L4** | `moyu-library-curator`, `moyu-runtime-perf` (`VolumeNoiseLUT`) | Isolated LookDev studio (sphere / rounded cube / bevel plate); `VolumeNoiseLUT` backed (zero heavy per-pixel 3D noise loops); single-height Mikkelsen bump; AOV albedo/roughness/metalness lint = 0 errors; non-uniform roughness (`σ > 0`); 0 shader warnings. |
| **R5** | Material Integration & Hero Fidelity | **L3** (material slot/role wiring, vertex `aOcc`/`aGrain`/`aSway`, planar reflector), **L2** (recipe bugfixes via R4 re-check) | **L4**, inline shader hacks in L3 | `moyu-scene-director`, `moyu-library-curator`, `moyu-runtime-perf` (`DirtyPlanarReflector`) | 100% PBR recipe coverage; 0 normal-overwrite violations; reflector `0` receiver draws in mirror pass; `flatBlockMaxFrac <= 0.10`; anti-tiling pass; hero/closeup focal contrast & luma checks. Dynamic entities: FSM model check passes; Domain ②/③ STL rules `ρ ≥ 0`; bit-exact replay. |
| **R6** | Set Dressing, Atmosphere & Post | **L3** (`dressing.ts`, `atmosphere.ts`, `post.ts`), **L2** (`design-system` atmosphere/post tokens), **L1** (`AdaptivePostStack` wiring) | **L4**, L2 geometry cuts | `moyu-scene-director`, `moyu-runtime-perf` | Instanced micro-dressing grounded; height/aerial fog depth separation (`FG > MG > BG` Weber contrast); zero additive light-cone hacks; single-MRT `AdaptivePostStack` (GTAO + selective emissive bloom + split-tone + AgX + SMAA) verified against `hero-nopost.png`. |
| **R7** | Optimization, Promotion & Deliverable | **L1** (runtime perf primitives), **L2** (manifest promotion only), **L3** (`optimize.ts`, `r7/`), **L4** (showcase entry, Vite config, `dist-showcase/`) | Cutting L2/L3 geometry, foliage, or props | `moyu-runtime-perf`, `moyu-showcase-ship`, `moyu-library-curator` | Ablation-proven 60 FPS optimization; lossless `StaticMergeProxy` (equal tris & world AABB); pixel parity `mean \|ΔRGB\| <= 0.002` (static) or `<= 0.022` (animated LUT); `compare-ref-vs-3d.png` verified via `read_file`; manifests promoted; standalone `file://` HTML passes WebGPU + WebGL2 with 0 network reqs / 0 errors / 0 warnings. Dynamic entities: all STL rules `ρ ≥ 0`, replay hash identical across runs and backends, temporal `ꟻLIP` within baseline. |

---

## 4. Mandatory Step 06 Honest Critique & Loop-Back Protocol

At the end of **every** round (`R1`–`R7`), visually inspect the rendered views (`hero.png`, `closeup.png`, `top45.png`, `overview.png`, `compare-ref-vs-3d.png` against the Gate 0 primary reference, plus `lookdev-sheet.png` in R4) via `read_file`, write an honest score + explicit weakness list (`score.json` / `gate-report.md`), and route every defect using the table below **before** advancing.

### Fault-to-Layer Routing Table (v2)

Route by **which layer owns the defective data**, not by which layer can hide it. When several findings are open, fix upstream first: `L0 → Q2 → ① → ② → ③ → ④ → Q4 → Q3 → Q1`. The full router design is in [`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md) §B.5.

| Step 06 Symptom | Responsible Layer | Target Skill | Mandatory Action & Loop-Back Round | Hard Prohibition |
|---|---|---|---|---|
| **Wrong silhouette / proportion / anatomy / sculpt volume** *(silhouette IoU vs refs, landmark error, judge flags shape)* | **L0 Geometry** | `moyu-library-curator` | Regenerate or re-sculpt in Blender (`tools/blender-char-gen/`, `tools/blender-car-gen/`), re-bake curvature/AO/ID/normal maps, re-ingest. Loop back to **L0 → R2**. | **NEVER mask geometry bugs with Q3 shaders**, fog, rim light, or camera angle. |
| **Interpenetration / clipping / floating parts / broken joints** | **L0 Geometry** or **Q2 Contracts** (colliders, joints, anchors) | `moyu-library-curator`, `moyu-scene-director` | Fix mesh, rigid-cluster split, joint limits, or `brief.json` anchors. Loop back to **L0** or **R1**. | Do not hide with AO darkening, fog, camera tilt, or thicker grass. |
| **FPS drop / Retina DPR 2 stutter / high draw calls** | **L1 / Q1** (+ **L4** DPR toggle) | `moyu-runtime-perf`, `moyu-showcase-ship` | Run ablation (`noshadow`, `freeze`, `noreflect`, `nopost`, `flat`) at `1280×720 @ 1×` and `1440×900 @ 2×`; apply `VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack` (`0.5×` AO / `0.35×` bloom), `DirtyPlanarReflector`. Loop within **R7** (or fix LUT in **R4**). | **HARD BAN** on deleting foliage, pine needles, bamboo culms, props, bevels, shadows, reflections, or post in L2/L3. |
| **Flat / plastic / style-generic surface on correct geometry** *(e.g. plastic foliage shading, generic stone, missing cel halation)* | **L2 / Q3 (Lift-to-Function)** — only after L0/Q2 findings for the entity are closed | `moyu-library-curator` | **Lift-to-Function Rule**: Dispatch a focused Q3 craft pass to author a reusable pure TSL/geometry operator under `src/styles/<style>/ops/` (consuming L0 baked masks when present), wire it into `src/materials/<pack>/` or `src/assets/<pack>/`, re-verify R4 LookDev & AOV bounds, then re-render **R5**. | **NO one-off inline shader hacks inside `src/scenes/` and NO style-specific logic inside `src/runtime/` (Q1).** |
| **Floating objects / bad scale / blocked hero** *(placement, not mesh)* | **L3** (placement) + **Q4** tokens | `moyu-scene-director` | Loop back to **R1** (contact/scale/brief) or **R2** (framing). Fix `realDims`, ground contact anchors, or camera/occluder clearance rules and re-run gates. | Do not hide floating geometry with fog, camera tilt, or thicker grass. |
| **Muddy contrast / blown-out exposure / washed-out haze / dead shadows** | **L2** (design tokens) + **L1** (`AdaptivePostStack`) | `moyu-scene-director`, `moyu-runtime-perf` | Retune `src/design-system/<scene>.json` (`lighting`, `atmosphere`, `post` tokens) and `AdaptivePostStack` (`grade`, `vignette`, `ao`, `bloom`). Loop back to **R3** (value) or **R6** (atmosphere/post). | Do not crank emissive intensity past `pbrClassBounds` or use additive cone meshes. |
| **WebGL2 feedback loop / shader warning / missing asset over `file://`** | **L1** / **L4** | `moyu-runtime-perf`, `moyu-showcase-ship` | Switch multi-receiver mirrors to `DirtyPlanarReflector` (`userData.reflective`), check Vite 8 `rolldownOptions.output.codeSplitting: false`, remove any external URL/font/CDN fetch, re-run Playwright `file://` gate. | Do not ship WebGPU-only builds or test only on `http://localhost`. |
| **FSM deadlock / unreachable state / mutex breach / stuck lock** *(model-checker counterexample)* | **Domain ① Control FSM** | `moyu-runtime-perf` | Fix the `DynamicContract.fsm` transition table or interrupt policy; re-run the model checker. Loop within **R5**. | Never force state or teleport entities from Domains ②–④. |
| **Penetration / tunneling / joint dislocation / energy blow-up / stacks that never sleep / replay divergence** *(STL ②)* | **Domain ② Physics** | `moyu-runtime-perf` | Fix integrator, CCD, solver iterations, colliders, or mass properties. Loop within **R5**. | Never clamp positions from Domain ③ or the presentation layer. |
| **Foot-skate / limb-ground or self penetration / balance loss / ROM breach / grip gap / motion jerk** *(STL ③)* | **Domain ③ Motion / IK / PBD** | `moyu-runtime-perf` | Fix IK/FK, ROM clamps, contact-phase detection, or PBD constraints. Loop within **R5**. | Never write rigid-body state from Domain ③. |
| **Camera wall-clip / lost line of sight / slow occlusion recovery / camera jerk / temporal flicker** *(STL ④, temporal `ꟻLIP`)* | **Domain ④ Camera** (+ `SpecularAA` for shading sparkle) | `moyu-runtime-perf` | Fix spring-arm sphere sweep, framing weights, damping, or specular AA. Loop within **R6**. | Never write simulation state from the camera. |

**Two-strike escalation**: if the same finding fails the same gate after two fixes in the routed owner, stop. Re-route one level upstream (Q3 → L0, Q4 → Q2, ④ → ③ → ② → Q2) and test that premise directly before a third fix.

**Lift-to-Metric**: if every objective check passes but the final judge score drops, the eval suite has a blind spot. File a new metric for `eval/` (mutation-calibrated before it gates) instead of tweaking the scene.

---

## 5. R7 Reverse Promotion Flywheel

A scene is **not finished** at R7 until its reusable breakthroughs are promoted downward into L2/L1 so the next scene starts faster and stronger:

1. **Materials → L2 (`src/materials/manifest.json`)**:
   - Every new recipe used in the scene is backed by `VolumeNoiseLUT`, passes R4 LookDev + R7 integration, and is promoted via `npm run promote` to `lookdev: { status: "verified", ... }`.
2. **Assets → L2 (`src/assets/manifest.json`)**:
   - Every reusable modular asset lives under `src/assets/<pack>/`, passes contact/clipping/scale gates, and is promoted via `npm run promote` with `status: "promoted"`, `file`/`source`, `realDims`, and verified `materials`/`recipes`.
3. **Style Operators → Q3 (`src/styles/<style>/ops/`) — Lift-to-Function**:
   - Any style-defining shading or procedural-geometry breakthrough crafted during Step 06 (e.g., `PainterlyCloudSky`, `transferDomeNormals`, `microMineralGrit`, `stuccoWaterStreak`) is extracted as a strictly-typed pure function under `src/styles/<style>/ops/` and exported from `src/styles/index.ts`.
4. **Universal Primitives → Q1 / L1 (`src/runtime/`)**:
   - Any general style-agnostic rendering optimization or math primitive invented in `src/scenes/<id>/` or a material pack is extracted into `src/runtime/` (`VolumeNoiseLUT`, `surfaceNormals`, `contactOcclusion`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`) and re-exported from `src/runtime/index.ts`.
5. **Standalone Deliverable → L4 (`dist-showcase/`)**:
   - Built via `vite-plugin-singlefile` with `emptyOutDir: false` (never wipe existing showcases), wired into `package.json` `build:showcase:<id>` and `build:showcases`, and verified via `npm run verify:showcase -- --html dist-showcase/<scene>.html` over `file://` on WebGPU + WebGL2.
6. **Repo Integrity Gate**:
   - Run `npm run typecheck`, `npm run promote -- --check`, `npm run verify:skills`, and `npm run verify:showcases` — all must exit `0`.

---

## Reference Scenes & Skills

- **Core Architecture Constitution v2.0**: [`ARCHITECTURE.md`](../../../ARCHITECTURE.md)
- **Eval & Formal Verification Reference**: [`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md)
- **Frozen v1 constitution**: [`ARCHITECTURE.v1.md`](../../../docs/archive/v1-static-2x2/ARCHITECTURE.v1.md)
- **Reference R7 Scenes**: `src/scenes/004-wukong-shrine-7r/` (`r7/gate-report.md`, `r7/perf-60fps-report.md`), `src/scenes/005-vice-ocean-drive-7r/` (`r7/gate-report.md`), `src/scenes/006-shinkai-coastal-anime/` (`r7/gate-report.md`).
- **Layered Skills**:
  - L1 Runtime & Performance: [`moyu-runtime-perf`](../moyu-runtime-perf/SKILL.md)
  - L2 Materials, Assets & Tokens: [`moyu-library-curator`](../moyu-library-curator/SKILL.md)
  - L3 Scene Assembly & Visual Critique: [`moyu-scene-director`](../moyu-scene-director/SKILL.md)
  - L4 Standalone HTML Packaging & Verification: [`moyu-showcase-ship`](../moyu-showcase-ship/SKILL.md)
