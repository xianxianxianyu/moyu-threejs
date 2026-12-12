---
name: moyu-scene-director
description: L3 Scene Assembly & Visual Critique skill for moyu-threejs. Use when authoring scene briefs (brief.json), running R1–R6 layout/silhouette/lighting/integration/atmosphere passes under src/scenes/, enforcing the AAA anti-clay realism bar, or writing Step 06 honest visual critiques and Fault-to-Layer routing decisions.
---

# `moyu-scene-director` — L3 (Q2 + Q4) Scene Assembly & Visual Critique

Governs L3 (`src/scenes/<id>/`, **Q2** Universal Scene Stage Stack + **Q4** Style-Specific Scene Assembly, see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) v2.0) across **R1–R6**: spatial truth, silhouette discipline, lighting value structure, material integration, atmospheric depth, and honest visual self-critique with **deterministic v2 routing** (geometry → L0/Q2, dynamics → Tick DAG domains ①–④, surface craft → Q3 Lift-to-Function).

> **v2 boundaries for L3**
> 1. **Eval-First**: the scene's eval spec (`eval/specs/<id>.json`) is frozen at Gate 0. L3 never writes under `eval/`. New scene design-system JSON holds creative tokens only, with no pass/fail thresholds (legacy scenes keep theirs until migrated; see [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) §2.5).
> 2. **No masking**: L3 never uses fog, rim light, camera angle, dressing, or AO to hide a silhouette, anatomy, or clipping defect. Those route to L0/Q2.
> 3. **Read-only on simulation**: scene code reads Tick DAG snapshots for presentation. It never writes rigid-body, bone, FSM, or camera-rig state outside the owning domain.

---

## 1. Scene Contract & Directory Anatomy

Model every new scene on `src/scenes/005-vice-ocean-drive-7r/`, `src/scenes/006-shinkai-coastal-anime/`, and `src/scenes/011-battlefield-urban-ruins/`:

- `brief.json` — Single spatial source of truth: `units` (`1 unit = 1 m`), coordinate axes, vetted Gate 0 `references[]`, layout zones, `elements` / `inventory` with real-world `dims`, `support` & `contact` (`flush` vs `rooted`), `focalSet`, and canonical `cameras` (`hero`, `top45`, `closeup`).
- `src/design-system/<scene>.json` — Palette (`60/30/10`), PBR bounds, lighting/atmosphere/post tokens, and scene-specific `antiPatterns`. *(v1 scenes also carry numeric gate thresholds here; v2 scenes put thresholds in `eval/profiles/scenes/<scene>.json` instead.)*
- `gates.ts` — Programmatic machine gates (`runGates`, `runLookdevGates`) checking every round's geometric, radiometric, and performance invariants without human guesswork.
- Stage modules (`layout.ts` / `scene.ts`, `lighting.ts`, `lookdev.ts`, `integrate.ts`, `dressing.ts`, `atmosphere.ts`, `post.ts`, `reflector.ts`, `optimize.ts`).

---

## R0 · Multi-Angle Reference Pack Contract (Gate 0 — Mandatory Before R1)

Never model an environment or hero prop from memory or a single low-resolution thumbnail. Every new scene or standalone hero prop MUST complete **Gate 0** before R1 whitebox begins:

1. **Minimum Multi-Angle Coverage**:
   - **Environments** (`src/scenes/<id>/`): **3–5 cross-angle `>=1080p` official references** covering wide establishing composition, 3/4 landmark silhouette, macro architecture/material craft, and target lighting/atmosphere mood.
   - **Hero Props** (`src/scenes/props/<id>/`): **1–3 HD closeups + orthographic/full-silhouette model sheet** revealing exact proportions, surface relief/patina hierarchy, joinery, and reverse-side continuity.
2. **Automated Acquisition & Resolution Verification (`scripts/fetch-refs.ts`)**:
   - Run `npm run fetch:refs` (`scripts/fetch-refs.ts`) using `--steam <appId>` (official full-res Steam Store screenshots) and/or `--wiki <apiBase> --pages <p1,p2,...>` with `--out <dir> --min-dim 1080` (or `--min-dim 800` for official wiki item renders).
   - Inspect the printed resolution manifest (`refs-manifest.json`) to confirm real pixel dimensions parsed from file headers.
3. **Mandatory `read_file` Visual Screening**:
   - Open **every** downloaded reference image directly via `read_file` before accepting it.
   - **Discard** images cluttered with combat VFX, boss health bars, dialogue/HUD overlays, text watermarks, motion blur, or occluded silhouettes.
4. **Brief Binding (`brief.json` `references[]`)**:
   - Record all vetted local reference paths (with angle/purpose notes) in `brief.json` `references[]` so R1–R6 and Step 06 critique anchor against the exact approved reference set.
5. **Mandatory Side-by-Side Comparison (`compare-ref-vs-3d.png`) in Step 06 & R7**:
   - Composite a high-resolution side-by-side `compare-ref-vs-3d.png` (left = primary vetted official reference, right = matching-angle WebGPU 3D render) and inspect it via `read_file` during Step 06 critique and R7 sign-off (modeled on `src/scenes/011-battlefield-urban-ruins/r7/renders/compare-ref-vs-3d.png` and `src/scenes/012-hypercar-track-lookdev/r7/renders/compare-ref-vs-3d.png`).
6. **Eval-First Spec Freeze (v2)**:
   - Hand the vetted reference set and `brief.json` to the eval maintainer, who freezes and signs `eval/specs/<id>.json` before R1 (category, style, mode, public cameras, encrypted holdout views, VLM checklist, dynamic STL rules).
   - Pick the honest reference mode: **Reference** (full Gate 0 pack), **Weak-Reference** (refs differ in angle/medium), or **Text-Only**. Only Reference mode can reach the `AAA-Ready` band. Schema: [`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md) §A.4.

---

## 2. Round-by-Round L3 Artistic & Geometric Discipline (`R1`–`R6`)

### R1 — Whitebox Layout & Physical Scale
- Build exact spatial volumes from `brief.json` using real-world metric dimensions (`1 unit = 1 m`).
- Anchor every object explicitly:
  - `flush` objects (shrines, lanterns, cars, café tables): `|dy| <= 0.02 m` against their support surface (`contact` gate).
  - `rooted` objects (trees, boulders, stairways): cleanly embedded into terrain within `rootedEmbedMax` — never hovering above slopes.
- **Required Machine Gates**:
  - `inventory`: `100%` of brief elements present with matching IDs.
  - `contact`: `0` floating objects (`|dy| <= 0.02 m`).
  - `clipping`: `0` illegal solid overlap pairs (`> 0.01–0.02 m` on all axes).
  - `voidRays` & `cameraClear`: `0%` camera rays hitting empty world void; zero near-lens occluders within `nearOccluderDistance` (e.g., `3.0 m`).

### R2 — Silhouette & Color Blockout
- Replace whitebox boxes with real parametric L2 modular assets (`src/assets/<pack>/`).
- Enforce architectural & natural silhouette readability before any lighting or shaders:
  - Recessed depth (e.g., open shrine alcove `>= 0.6 m` deep with Keeper idol `>= 60%` visible; recessed hotel storefronts `>= 1.65 m` deep with visible interior back walls).
  - Natural canopy/foliage layering (irregular foliage pads + needle fringes or curved palm fronds — **no** primitive cones, spheres, or flat octagonal slabs).
  - Framing & landmark integrity: `focalCoverage` in `0.35–0.55`, `heroOcclusionMaxFrac <= 0.10`, hero skyline/pylon uncropped with clean sky margin.

### R3 — Neutral-Material Lighting & Value Study
- Override **all** non-emissive surfaces with neutral matte clay (`#9a9a9a`, roughness `0.78`, metalness `0` — see `src/design-system/vice-7r.json`).
- Establish the full value hierarchy using physical lighting only:
  - Preetham / twilight sky → PMREM IBL (`scene.environment`), directional key (sun/moon), hemisphere bounce, and physically decaying (`decay = 2`) practical lights (lanterns, alcove, neon, streetlights, interiors).
  - Tone mapping: `THREE.AgXToneMapping` with exposure from `src/design-system/<scene>.json`.
  - Wire `StaticShadowBaker` (`src/runtime/StaticShadowBaker.ts`) early so shadow bounds, bias, and caster layers are validated from R3.
- **AgX Luma Contract**:
  - Frame mean luminance in `0.18–0.38`.
  - Near-black pixels (`< 0.02`) `< 10%`; clipped pixels (`> 0.98`) `< 1.5%`.
  - Distinct warm/cool temperature separation (`warmPixelMinFrac` / `coolPixelMinFrac`) guiding the eye to the focal subject.

### R4 → R5 — Material Integration & Hero Fidelity
- Wait until L2 recipes pass R4 LookDev (`moyu-library-curator`). Never hack surface appearance inline in L3.
- Map roles/slots cleanly to verified L2 recipes (follow `MaterialLibrary` in `src/scenes/005-vice-ocean-drive-7r/layout.ts` or `src/materials/battlefield11r/recipes.ts`).
- Bake world-space geometry attributes that ground materials into the environment:
  - `aGrain` (world-oriented wood/bamboo fibre direction),
  - `aOcc` (baked contact occlusion skirts around stair risers, plinths, tree trunks, boulders, kerbs, and wall bases — Q1 `bakeOcc` in `src/runtime/contactOcclusion.ts`),
  - `aSway` (wind height factor above terrain).
- Wire wet puddles / carriageway reflections via `DirtyPlanarReflector` (`src/runtime/DirtyPlanarReflector.ts`), asserting `0` receiver draws inside mirror passes.
- **Required R5 Gates**: `100%` PBR recipe coverage, `0` normal-overwrite violations, `flatBlockMaxFrac <= 0.10` (no large plastic/flat regions), anti-tiling pass, hero & closeup contrast checks.

### R6 — Set Dressing, Atmosphere & Post
- Add grounded instanced micro-dressing (`InstancedMesh` / instanced `Sprite`): fallen leaves/leaflets, ferns, pebbles, flyers, tabletop sets, offerings — all grounded via terrain/surface raycasts or analytic height fields.
- Layer depth with height/aerial fog + subtle volumetric VFX (smoke, rising steam, embers, wisps). **Hard Ban**: zero additive-blended fake light-cone meshes (`additive-cone-god-rays`).
- Wire `AdaptivePostStack` (`src/runtime/AdaptivePostStack.ts`) using design-system tokens: single-MRT (`output`, `normalView`, `emissive`), half-res GTAO (`0.5×`), scaled selective emissive bloom (`0.35×`), split-tone grade, AgX, vignette, and SMAA.
- **Required R6 Gates**: foreground > midground > background Weber contrast separation (`fogDepth`), selective bloom halo (`glowMinDelta` without washing out non-emissive stone/stucco), and clean visual delta vs `hero-nopost.png`.

---

## 3. AAA Realism Bar (Anti-Clay / Anti-Toy Checklist)

Distilled directly from defects caught and fixed in `005-vice-ocean-drive-7r`, `006-shinkai-coastal-anime`, and `011-battlefield-urban-ruins`:

- **No Toy-Scale Errors**: Anchor every hero prop to human-scale references (`1.72 m` stone lantern, `0.85 m` bronze censer, `4.62 m` classic car, `3.3 m` upper storey, `0.15 m` curb). Measure bounding boxes against `brief.json` (`<= 5%` error).
- **No Floaters or Sterile Contact Seams**: Every object meeting a floor/terrace/curb needs BOTH geometric flushness (`|dy| <= 0.02 m`) AND darkened contact grime/AO (`aOcc` skirt + GTAO).
- **No Flat Plastic Blocks**: Any large surface (cliff wall, stucco facade, car hood, lawn, terrace) must show multi-scale breakup (macro value drift + mid-frequency wear/drip/moss + micro-roughness/bump) so `flatBlockMaxFrac <= 0.10`.
- **No Sealed Cardboard Facades**: Recessed alcoves, windows, and storefronts must have real physical depth, glazing reflections, and lit interior depth behind them.
- **No Unbounded Void Horizon**: Always ring the playable zone with distant ridges, backdrop blocks, skyline towers, or ocean/beach so `voidRays === 0%` from every camera preset (including `top45`).
- **No Cross-Round Slot Mutations**: Never edit a shared R4/R5/R6 material slot or atmosphere profile during R7 polish! Create a new slot or profile (`car_paint_teal`, `blueHourV4`) gated by stage so prior round renders remain bit-reproducible.

---

## 4. Step 06 Self-Critique Output Contract

After rendering `hero.png`, `closeup.png`, `top45.png`, `overview.png`, and the mandatory side-by-side `compare-ref-vs-3d.png` (using `npm run render` / `scripts/render.ts` or the scene/prop capture harness), **open and inspect every PNG visually via `read_file`**. Never rubber-stamp a round because machine checks passed.

### Required Critique Artifact (`score.json` + `gate-report.md` section)
1. **Honest 0–10 Dimensional Rubric** (`10 = shipped AAA key art`; never inflate scores):
   - `composition_framing`, `lighting_value`, `materials_detail`, `atmosphere_depth`, `technical` (plus `performance` & `delivery` in R7).
   - Every dimension MUST cite **concrete measured evidence** AND at least one **honest weakness** (model on `src/scenes/005-vice-ocean-drive-7r/r7/score.json`, `src/scenes/006-shinkai-coastal-anime/r7/score.json`, and `src/scenes/011-battlefield-urban-ruins/r7/score.json`).
2. **Deterministic v2 Fault Routing Block**:
   For every visual, metric, or dynamic weakness blocking the target quality bar, emit an explicit routing line before taking action. Route by the layer that **owns the defective data**:
   - Silhouette, proportion, anatomy, sculpt, clipping, floating parts → **L0 geometry** or **Q2 contracts** via `moyu-library-curator`. **Never** route these to Q3 or mask them with shading, fog, or camera framing.
   - Flat, plastic, or style-generic **surfaces on correct geometry** (e.g., generic stone, missing cel halation) → **Q3 Lift-to-Function (`src/styles/<style>/ops/`)** via `moyu-library-curator`, only after L0/Q2 findings for that entity are closed.
   - FSM, physics, motion/IK, or camera rule violations (`ρ < 0`) → the owning Tick DAG domain ①–④ via `moyu-runtime-perf`.
   - After two failed fixes in one owner, escalate one level upstream. When objective checks pass but the judge score drops, file a Lift-to-Metric ticket.
   ```text
   - [Symptom]: <what is visibly wrong in hero/closeup/top45, or rule id + ρ + worst tick>
     -> Layer/Domain: <L0 | L0/Q2 | L1/Q1 | L2/Q3-Lift | L2/Q4 | L3/Q4 | L4 | D1 | D2 | D3 | D4> | Skill: <moyu-runtime-perf | moyu-library-curator | moyu-scene-director | moyu-showcase-ship>
     -> Loop-back Round: <L0 | R1..R7> | Action: <exact fix without violating layer or domain boundaries>
   ```
3. **Advance Gate**: Proceed to Round `N+1` ONLY when all active eval gates for the round pass (see the activation table in [`EVAL-AND-VERIFICATION-V2.md`](../../../docs/EVAL-AND-VERIFICATION-V2.md) §A.6) AND no P0 visual or dynamic defects remain in the current round's responsibility scope.
