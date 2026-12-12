# `moyu-threejs` — Agent Guide & Skill Suite (Architecture v2.0)

All coding agents (Antigravity, OMP, Codex, Claude) working on scenes, materials, assets, runtime optimization, simulation, or standalone showcases in `moyu-threejs` **MUST** follow the **Architecture Constitution v2.0** (Static 2 × 2 Orthogonal Matrix + L0 · Dynamic 4-Domain Tick DAG · Isolated Eval & Formal Verification) and the project-local 4-Layer × 7-Round skill suite under `.agents/skills/`.

## Start Here

Read these documents before starting or modifying any scene, shader, asset, or runtime primitive:
- **Core Architecture Constitution v2.0 (Three Orthogonal Axes)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Eval & Formal Verification Reference (E0–E3 × T1–T3, STL catalog, FSM model checking, Step 06 router)**: [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md)
- **Master Playbook (R1–R7 × L0–L4)**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)
- **Frozen v1 Static 2 × 2 docs** (read-only history, byte-exact, hash-checked by `npm run verify:skills`): [`docs/archive/v1-static-2x2/`](docs/archive/v1-static-2x2/ARCHIVE-NOTE.md)

## Layered Skills Mapped to the v2 Axes

| Layer | Quadrants / Axis | Scope | Skill |
|---|---|---|---|
| **L0** | **Pre-matrix** (Content Acquisition) | Blender as compiler/assembler/baker: `tools/blender-car-gen/`, `tools/blender-char-gen/`, `scripts/ingest-car-glb.mjs` (`npm run ingest:car`), Gate 0 refs via `scripts/fetch-refs.ts`. Owns silhouette, anatomy, sculpt, topology, and baked curvature/AO/ID/normal maps | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) (intake) + [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) (Gate 0) |
| **L1** | **Q1** (Universal `Fn`) + **Axis 2** (Tick DAG kernel & domain solvers) | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **L2** | **Q2** + **Q3** + **Q4** | `src/styles/<style>/ops/` (Q3 style operators incl. `reliefCavityGoldPolish`, `filigreeOpenworkRelief`, `iridescentMembrane`, `porcelainGlazeGilt`, `snowAccumulation`, `windErodedSandstone`, `autumnSubsurfaceFoliage`, `carvedScriptRelief`, `humanSkinSSS`, `eyeCorneaOptics`, `hairFurAnisotropic`, `clothSilkSheen`, `PainterlyCloudSky`, `spalledConcreteRebar`, `rubbleDustAccumulation`, `battlefieldSmokeFireSky`, `automotiveMetallicFlake`, `automotiveGlassOptics`, `headlightOptics`, `carbonFiberWeave`, `anisotropicBrakeRotor`, `rubberTreadWear`), `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/characters/contract/characterRig.ts`, `src/assets/vehicles/manifest.json` (6 families × 18 MIT vehicles), `src/design-system/` (`styles/`, `cross-style-transforms.json`) | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **L3** | **Q2** + **Q4** | `src/scenes/` (Gate 0 reference pack via `scripts/fetch-refs.ts`, `brief.json`, layout, lighting, integration, dressing, atmosphere, gates, Step 06 `compare-ref-vs-3d.png` critique & deterministic v2 routing) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **L4** | **Delivery** | Dual-track L4: `dist-showcase/` (`vite.*.config.ts` single-file `file://` HTML) + `dist-site/horizon-fleet/` (`vite.horizon-fleet-site.config.ts` on-demand multi-asset static site) & Playwright dual-backend gates | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |
| **Eval** | **Axis 3** (read-only to builders) | `eval/` (Planned (v2)): signed specs, `E1`/`E2` profiles, mutation calibration, ratchet baselines, STL rules, `eval/router.json` | No builder skill. See [`docs/EVAL-AND-VERIFICATION-V2.md`](docs/EVAL-AND-VERIFICATION-V2.md) |

## Non-Negotiable Rules

1. **Gate 0 — Multi-Angle Reference Pack Before R1**: Never build a scene or hero prop from memory. Fetch HD official references via `scripts/fetch-refs.ts` (`npm run fetch:refs`) — 3–5 cross-angle ≥1080p shots for environments, or 1–3 HD closeups + orthographic model sheet for hero props — visually screen every image with `read_file` to discard UI/combat-cluttered frames, record vetted paths in `brief.json` `references[]`, and generate a side-by-side `compare-ref-vs-3d.png` in Step 06 & R7.
2. **Lookup-Before-Create**: Check `src/styles/<style>/ops/` (Q3), `src/materials/manifest.json` (193 materials, 178 LookDev-verified), `src/assets/manifest.json` (112 promoted assets), `src/assets/characters/contract/characterRig.ts` (Q2 Character Rig Contract), `src/assets/vehicles/manifest.json` (6 families × 18 MIT normalized `StandardCarRig` vehicles + Level 2 Industrial Assembly contract `src/assets/vehicles/contract/industrialAssembly.ts`), and `src/design-system/styles/` (`photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`) before building anything new.
3. **Q1 Purity & Performance Built In from R3/R4**: Keep `src/runtime/` 100% style-agnostic; author all TSL recipes on `VolumeNoiseLUT`, `bumpNormal`, and `bakeOcc` from `@/runtime`, and wire `StaticShadowBaker` / `StaticMergeProxy` / `AdaptivePostStack` / `DirtyPlanarReflector` early.
4. **Route Step 06 Faults to the Owning Layer, Never to the Layer That Can Hide Them**: Silhouette, proportion, anatomy, sculpt, clipping, and floating-part defects route to **L0 geometry** or **Q2 contracts**, never to Q3 shaders, fog, rim light, or camera angle. Only surface craft gaps on correct geometry (flat plastic shading, generic stone, missing style signature) take the **Lift-to-Function** path: a focused Q3 craft pass under `src/styles/<style>/ops/` instead of inline shader hacks in scene code. After two failed fixes in one owner, escalate one level upstream (see `ARCHITECTURE.md` §7).
5. **Zero-Detail-Loss Law**: Never cut foliage, pine needles, bamboo, props, shadows, reflections, or cinematic post to hit an FPS target. Route performance issues to Q1 (`L1`) / `L4` only.
6. **Honest Dual-Backend Verification**: Verify standalone deliverables directly over `file://` on both **WebGPU** and **WebGL2** with `0` external requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR by default.
7. **Eval-First & Physical Isolation**: Freeze the scene's eval spec at Gate 0, before R1. Never write under `eval/`, never add pass/fail thresholds to Q4 creative tokens (`src/design-system/`, `src/scenes/`), and never score builder-supplied PNGs. Thresholds, specs, calibration, and the Step 06 router live in `eval/` and change only in a separate eval task. When every objective check passes but the final judge drops, file a new metric (**Lift-to-Metric**) instead of tweaking the scene.
8. **Dynamic 4-Domain Tick DAG & Formal Verification Contract**: Simulation runs on a fixed timestep (`120–480 Hz`), separate from `60 Hz+` presentation, which only reads α-interpolated `Prev ↔ Curr` snapshots. Each tick runs ① Control FSM → ② Physics → ③ Motion/IK/PBD → ④ Camera, and each domain is the single writer of its own state (① never moves world coordinates; ③ never writes rigid bodies; ④ never writes simulation state). Dynamic entities must pass offline FSM model checking (deadlock-free, reachable, mutexes, lock release on interrupt), STL robustness monitors (`ρ ≥ 0`), and bit-exact replay. Route a violated rule to the domain that owns its signal.

## Verification Commands

```bash
npm run typecheck             # Strict TypeScript check (0 errors)
npm run verify:skills         # Validate ARCHITECTURE.md, all 5 skills, Q3 style ops, fetch-refs & L2 manifests
npm run promote -- --check    # Audit L2 material/asset manifests, files on disk & cross-refs
npm run fetch:refs -- --help  # Gate 0 multi-angle reference pack downloader & resolution verifier
npm run gen:car:gt01          # Generate & normalize 100% original Blender 5.3 SubD Moyu GT-01 Apex GLB
npm run gen:car:ferrari-articulated # Surgically articulate MIT Ferrari 458 Spider (Level 2 rigid clusters + F136 V8 + coilovers)
npm run ingest:car -- --help  # Generalized clean-room Car GLB normalizer & StandardCarRig validator
npm run build:showcases            # Build standalone offline environment HTML showcases into dist-showcase/
npm run build:showcase:ferrari-industrial # Build dist-showcase/ferrari-industrial-assembly-7r.html
npm run build:showcase:character-optics-lab # Build dist-showcase/character-optics-lab-7r.html
npm run build:showcase:wukong-great-sage # Build dist-showcase/wukong-great-sage-hero-7r.html
npm run build:props                # Build all 4 Wave 1 standalone 360° Hero Prop HTML showcases into dist-showcase/
npm run build:site:horizon-fleet   # Build L4 dual-track 18-car Horizon Festival Showroom into dist-site/horizon-fleet/
npm run verify:horizon-fleet       # Verify 18-car Horizon Fleet Showroom over local HTTP on WebGPU & WebGL2
npm run verify:showcases           # Verify committed R7 showcases over file:// on WebGPU & WebGL2
```
