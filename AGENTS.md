# `moyu-threejs` — Agent Guide & 4-Layer × 7-Round Skill Suite

All coding agents (Antigravity, OMP, Codex, Claude) working on scenes, materials, assets, runtime optimization, or standalone showcases in `moyu-threejs` **MUST** follow the project-local 4-Layer × 7-Round skill suite under `.agents/skills/`.

## Start Here

Read the Master Playbook first before starting or modifying any scene:
- **Master Playbook (R1–R7 × L1–L4)**: [`.agents/skills/scene-evolution-7r/SKILL.md`](.agents/skills/scene-evolution-7r/SKILL.md)

## Layered Skills

| Layer | Scope | Skill |
|---|---|---|
| **L1** | `src/runtime/` (`VolumeNoiseLUT`, `StaticShadowBaker`, `StaticMergeProxy`, `AdaptivePostStack`, `DirtyPlanarReflector`, `PainterlyCloudSky`) | [`.agents/skills/moyu-runtime-perf/SKILL.md`](.agents/skills/moyu-runtime-perf/SKILL.md) |
| **L2** | `src/materials/manifest.json`, `src/assets/manifest.json`, `src/design-system/` (`styles/`, `cross-style-transforms.json`) | [`.agents/skills/moyu-library-curator/SKILL.md`](.agents/skills/moyu-library-curator/SKILL.md) |
| **L3** | `src/scenes/` (briefs, layout, lighting, integration, dressing, atmosphere, gates, Step 06 critique) | [`.agents/skills/moyu-scene-director/SKILL.md`](.agents/skills/moyu-scene-director/SKILL.md) |
| **L4** | `dist-showcase/`, `vite.*.config.ts`, single-file HTML HUD & Playwright `file://` dual-backend gates | [`.agents/skills/moyu-showcase-ship/SKILL.md`](.agents/skills/moyu-showcase-ship/SKILL.md) |

## Non-Negotiable Rules

1. **Lookup-Before-Create**: Check `src/materials/manifest.json` (60 materials, 45 LookDev-verified), `src/assets/manifest.json` (39 promoted assets), and `src/design-system/styles/` (`photoreal-ornate`, `photoreal-gritty`, `photoreal-cinematic`, `anime-painterly`) before building anything new.
2. **Performance Built In from R3/R4**: Author all new TSL recipes on `VolumeNoiseLUT` (`src/runtime/VolumeNoiseLUT.ts`) and wire `StaticShadowBaker` / `StaticMergeProxy` / `AdaptivePostStack` / `DirtyPlanarReflector` from `@/runtime`.
3. **Zero-Detail-Loss Law**: Never cut foliage, pine needles, bamboo, props, shadows, reflections, or cinematic post to hit an FPS target. Route performance issues to L1/L4 only.
4. **Honest Dual-Backend Verification**: Verify standalone deliverables directly over `file://` on both **WebGPU** and **WebGL2** with `0` external requests, `0` console/page errors, `0` shader warnings, and `Native Retina (2.0×)` DPR by default.

## Verification Commands

```bash
npm run typecheck             # Strict TypeScript check (0 errors)
npm run verify:skills         # Validate all 5 skills, cross-links, repo paths, and L2 manifests
npm run promote -- --check    # Audit L2 material/asset manifests, files on disk & cross-refs
npm run build:showcases       # Build standalone offline HTML showcases into dist-showcase/
npm run verify:showcases      # Verify committed R7 showcases over file:// on WebGPU & WebGL2
```
