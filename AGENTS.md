# `moyu-threejs` — Agent Guide & 2 × 2 Orthogonal Skill Suite

All coding agents (Antigravity, OMP, Codex, Claude) working on scenes, materials, assets, runtime optimization, or standalone showcases in `moyu-threejs` **MUST** follow the **2 × 2 Orthogonal Architecture Constitution** and the project-local 4-Layer × 7-Round skill suite under `.agents/skills/`.

## Start Here

Read these two documents before starting or modifying any scene, shader, or runtime primitive:
- **Core Architecture Constitution (2 × 2 Matrix: Q1–Q4)**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **Master Playbook (R1–R7 × L1–L4)**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)

## Layered Skills Mapped to 2 × 2 Quadrants

| Layer | Quadrants | Scope | Skill |
|---|---|---|---|
| **L1** | **Q1** (Universal `Fn`) | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `surfaceNormals`, `contactOcclusion`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **L2** | **Q2** + **Q3** + **Q4** | `src/styles/<style>/ops/` (Q3 style operators incl. `PainterlyCloudSky`), `src/materials/manifest.json`, `src/assets/manifest.json`, `src/design-system/` (`styles/`, `cross-style-transforms.json`) | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **L3** | **Q2** + **Q4** | `src/scenes/` (briefs, layout, lighting, integration, dressing, atmosphere, gates, Step 06 critique & Lift-to-Function routing) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **L4** | **Delivery** | `dist-showcase/`, `vite.*.config.ts`, single-file HTML HUD & Playwright `file://` dual-backend gates | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |

## Non-Negotiable Rules

1. **Lookup-Before-Create**: Check `src/styles/<style>/ops/` (Q3), `src/materials/manifest.json` (60 materials, 45 LookDev-verified), `src/assets/manifest.json` (39 promoted assets), and `src/design-system/styles/` (`photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`) before building anything new.
2. **Q1 Purity & Performance Built In from R3/R4**: Keep `src/runtime/` 100% style-agnostic; author all TSL recipes on `VolumeNoiseLUT`, `bumpNormal`, and `bakeOcc` from `@/runtime`, and wire `StaticShadowBaker` / `StaticMergeProxy` / `AdaptivePostStack` / `DirtyPlanarReflector` early.
3. **Lift-to-Function on Step 06 Toy/Flat Output**: When Step 06 visual critique detects toy-like or generic output, dispatch a focused Q3 craft pass under `src/styles/<style>/ops/` instead of burying inline shader hacks in scene code.
4. **Zero-Detail-Loss Law**: Never cut foliage, pine needles, bamboo, props, shadows, reflections, or cinematic post to hit an FPS target. Route performance issues to Q1 (`L1`) / `L4` only.
5. **Honest Dual-Backend Verification**: Verify standalone deliverables directly over `file://` on both **WebGPU** and **WebGL2** with `0` external requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR by default.

## Verification Commands

```bash
npm run typecheck             # Strict TypeScript check (0 errors)
npm run verify:skills         # Validate ARCHITECTURE.md, all 5 skills, Q3 style ops & L2 manifests
npm run promote -- --check    # Audit L2 material/asset manifests, files on disk & cross-refs
npm run build:showcases       # Build standalone offline HTML showcases into dist-showcase/
npm run verify:showcases      # Verify committed R7 showcases over file:// on WebGPU & WebGL2
```
