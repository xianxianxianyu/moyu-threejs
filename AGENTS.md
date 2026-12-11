# `moyu-threejs` — Agent Guide & 2 × 2 Orthogonal Skill Suite

All coding agents (Antigravity, OMP, Codex, Claude) working on scenes, materials, assets, runtime optimization, or standalone showcases in `moyu-threejs` **MUST** follow the **2 × 2 Orthogonal Architecture Constitution** and the project-local 4-Layer × 7-Round skill suite under `.agents/skills/`.

## Start Here

Read these two documents before starting or modifying any scene, shader, or runtime primitive:
- **Core Architecture Constitution (2 × 2 Matrix: Q1–Q4)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Master Playbook (R1–R7 × L1–L4)**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)

## Layered Skills Mapped to 2 × 2 Quadrants

| Layer | Quadrants | Scope | Skill |
|---|---|---|---|
| **L1** | **Q1** (Universal `Fn`) | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`, `VehiclePhysics6DOF`, `VehicleTelemetry`, `ArticulatedRigSolver`, `AutomotiveStudioIBL`, `BakedContactShadow`, `CharacterRigSolver`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **L2** | **Q2** + **Q3** + **Q4** | `src/styles/<style>/ops/` (Q3 style operators incl. `reliefCavityGoldPolish`, `filigreeOpenworkRelief`, `iridescentMembrane`, `porcelainGlazeGilt`, `snowAccumulation`, `windErodedSandstone`, `autumnSubsurfaceFoliage`, `carvedScriptRelief`, `humanSkinSSS`, `eyeCorneaOptics`, `hairFurAnisotropic`, `clothSilkSheen`, `PainterlyCloudSky`, `spalledConcreteRebar`, `rubbleDustAccumulation`, `battlefieldSmokeFireSky`, `automotiveMetallicFlake`, `automotiveGlassOptics`, `headlightOptics`, `carbonFiberWeave`, `anisotropicBrakeRotor`, `rubberTreadWear`), `src/materials/manifest.json`, `src/assets/manifest.json`, `src/assets/characters/contract/characterRig.ts`, `src/assets/vehicles/manifest.json` (6 families × 18 MIT vehicles), `src/design-system/` (`styles/`, `cross-style-transforms.json`) | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **L3** | **Q2** + **Q4** | `src/scenes/` (Gate 0 reference pack via `scripts/fetch-refs.ts`, `brief.json`, layout, lighting, integration, dressing, atmosphere, gates, Step 06 `compare-ref-vs-3d.png` critique & Lift-to-Function routing) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **L4** | **Delivery** | Dual-track L4: `dist-showcase/` (`vite.*.config.ts` single-file `file://` HTML) + `dist-site/horizon-fleet/` (`vite.horizon-fleet-site.config.ts` on-demand multi-asset static site) & Playwright dual-backend gates | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |

## Non-Negotiable Rules

1. **Gate 0 — Multi-Angle Reference Pack Before R1**: Never build a scene or hero prop from memory. Fetch HD official references via `scripts/fetch-refs.ts` (`npm run fetch:refs`) — 3–5 cross-angle ≥1080p shots for environments, or 1–3 HD closeups + orthographic model sheet for hero props — visually screen every image with `read_file` to discard UI/combat-cluttered frames, record vetted paths in `brief.json` `references[]`, and generate a side-by-side `compare-ref-vs-3d.png` in Step 06 & R7.
2. **Lookup-Before-Create**: Check `src/styles/<style>/ops/` (Q3), `src/materials/manifest.json` (192 materials, 177 LookDev-verified), `src/assets/manifest.json` (112 promoted assets), `src/assets/characters/contract/characterRig.ts` (Q2 Character Rig Contract), `src/assets/vehicles/manifest.json` (6 families × 18 MIT normalized `StandardCarRig` vehicles + Level 2 Industrial Assembly contract `src/assets/vehicles/contract/industrialAssembly.ts`), and `src/design-system/styles/` (`photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`) before building anything new.
3. **Q1 Purity & Performance Built In from R3/R4**: Keep `src/runtime/` 100% style-agnostic; author all TSL recipes on `VolumeNoiseLUT`, `bumpNormal`, and `bakeOcc` from `@/runtime`, and wire `StaticShadowBaker` / `StaticMergeProxy` / `AdaptivePostStack` / `DirtyPlanarReflector` early.
4. **Lift-to-Function on Step 06 Toy/Flat Output**: When Step 06 visual critique (including `compare-ref-vs-3d.png`) detects toy-like or generic output, dispatch a focused Q3 craft pass under `src/styles/<style>/ops/` instead of burying inline shader hacks in scene code.
5. **Zero-Detail-Loss Law**: Never cut foliage, pine needles, bamboo, props, shadows, reflections, or cinematic post to hit an FPS target. Route performance issues to Q1 (`L1`) / `L4` only.
6. **Honest Dual-Backend Verification**: Verify standalone deliverables directly over `file://` on both **WebGPU** and **WebGL2** with `0` external requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR by default.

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
