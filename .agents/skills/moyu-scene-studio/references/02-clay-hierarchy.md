# Gate 2 — Neutral `#808080` Clay Lighting Hierarchy (Pre-Texture)

> Active Quadrants: **Q1** (`PhysicalSkyPMREM`, `AutomotiveStudioIBL`, `StaticShadowBaker`, `WinterAtmospherePool`, `cloudGoboLight` (`src/runtime/cloudGoboLight.ts`), `WorldCouplingField` overhead occlusion) · **Q2** (Macro Light/Fog 4-Layer Stack) · **Q4** (Scene Lighting Rig)
> Return to master router: [`SKILL.md`](../SKILL.md)

Restore the discipline of validating **macro value hierarchy in pure neutral `#808080` matte clay (`roughness: 0.78, metalness: 0.0`) BEFORE authoring final surface textures**. Albedo, stickers, and bump maps routinely mask flat ambient light, missing shadow contrast, and glowing tunnel ceilings.

---

## 1. The Macro Light / Fog 4-Layer Stack (Q2)

Layer macro lighting and atmosphere strictly from large-scale light grouping down to aerial separation:

1. **Layer 1 — Cloud-Gobo `3:1` Value Grouping**:
   - Carve broad foreground shadow frames against a luminous hero focal spotlight (`~3:1` lit-to-shadow luminance grouping) rather than flooding the entire scene uniformly.
   - Pair directional key sunlight with cool sky hemisphere fill (`HemisphereLight` + `PMREMGenerator` environment IBL). For sweeping outdoor vistas, attenuate key light across large world-space cloud silhouettes (`src/runtime/cloudGoboLight.ts`: `createCloudGoboUniforms`, `updateCloudGobo`, `sampleCloudGobo` — shift-invariant and coupled live to sun direction).
2. **Layer 2 — `3m–12m` Overhead Cavity & Under-Eave Sky Occlusion**:
   - Attenuate ambient sky/hemisphere illumination beneath archways, vaults, deep station canopies, gates, and overhanging eaves so downward-facing ceilings (`worldNormal.y <= -0.45`) never glow brighter than sun-facing exterior facades (`worldNormal.y >= -0.15`).
   - Drive this physically through `WorldCouplingField` (`src/runtime/WorldCouplingField.ts`: `overheadDripAndCanopy` / `sampleOverheadSkyOcclusion` / `aoNode`) and world-space vertex occlusion (`src/runtime/autoContactOcclusion.ts`), **never** by painting black stripes into base albedo (`colorNode`).
3. **Layer 3 — Height-Stratified Volumetric Ground Mist**:
   - Separate low basins, courtyards, streets, and flooded trenches from elevated structures using height-decaying mist and atmospheric particles (`src/runtime/WinterAtmospherePool.ts` or `src/runtime/CouplingPostStack.ts` `StratifiedMistConfig`) rather than flat screen-space whitening.
4. **Layer 4 — Aerial Perspective**:
   - Compress luminance contrast and shift distant planes (`> 85 m`) gently toward atmospheric horizon scattering via `scene.fog` (`FogExp2`) and physical sky alignment so near/mid/far silhouettes read instantaneously in clay.

---

## 2. Q1 Sky, IBL & Frozen Shadow Primitives

- **`PhysicalSkyPMREM`** (`src/runtime/PhysicalSkyPMREM.ts`): Generates procedural HDR Rayleigh/Mie physical sky + equirectangular `PMREMGenerator` IBL (`scene.environment`) synced synchronously inside `onRelight(azimuthDeg, elevationDeg)`.
- **`AutomotiveStudioIBL`** (`src/runtime/AutomotiveStudioIBL.ts`): Offline-safe (`file://`, `0` network requests) CC0 `.hdr` RGBE (`HalfFloatType`) → `PMREMGenerator` loader for studio/showroom assets with full WebGPU/WebGL2 parity.
- **`StaticShadowBaker`** (`src/runtime/StaticShadowBaker.ts`): Freezes static shadow-casting lights (`0` shadow passes/frame in steady state) with per-light caster layer masks and explicit `rebakeKey()` / `rebakeAll()` hooks on mood or sun-azimuth switches.
- **Relight Honesty**: Ensure `onRelight(az + 90, el)` updates sun position, shadow map (`needsUpdate = true`), and PMREM environment synchronously without frozen dark patches.

---

## 3. Gate 2 Machine Verification (`--clay-hierarchy`)

`scripts/verify-lens.ts --scene <id> --clay-hierarchy` runs `Law` first (short-circuiting on any failure), overrides every visible mesh with a neutral `#808080` dielectric clay material (`roughness: 0.78, metalness: 0.0`) while preserving live lights, shadows, `aoNode` / `WorldCouplingField` overhead occlusion, `scene.fog` / mist, and the scene's `renderBeauty` post stack, writes `strip-clay-hierarchy.png`, and checks:

| `Lens v5` Rule | Physical Measurement | Default Bound (`photoreal` / `anime`) | `Fault.owner` |
|---|---|---|---|
| **`OBJECT_ID_BLEED`** | Un-aliased 24-bit `ObjectID` integrity (`samples: 0`) | `0` bleed pixels | `LIGHT` |
| **`DEPTH_PLANE_VALUE_SEPARATION`** | Non-sky pixels partitioned by camera distance into **Near (`< 22 m`)**, **Mid/Hero (`22–85 m`)**, and **Far (`> 85 m`)** (active when `>= 2` bands each hold `>= 4%` of frame pixels). Asserts non-collapsed value or contrast hierarchy across active bands. | `maxMedianLuma - minMedianLuma >= minBandLumaSpread` **OR** `contrastDecayRatio >= minContrastDecay` (`eval/lenses/photoreal.json`, `eval/lenses/anime.json`) | `LIGHT` |
| **`CAVITY_AND_UNDEREAVE_OCCLUSION`** | Downward-facing ceiling/vault/under-eave pixels (`worldNormal.y <= -0.45`, `>= 0.3%` share) vs exterior facade pixels (`worldNormal.y >= -0.15`, `>= 1.0%` share). Catches glowing archway tunnels and unoccluded soffits. | `ceilingMedianLuma <= 0.92 * facadeMedianLuma` (`photoreal`) · `<= 0.95` (`anime`) | `LIGHT` |

---

## 4. Gate 2 Exit Command & Visual Audit

```bash
npx tsx scripts/verify-lens.ts --scene <scene-id> --clay-hierarchy
```

1. Confirm `status === "PASS"` with `0` faults and log `bandLumaSpread`, `contrastDecayRatio`, and `ceilingToFacadeRatio`.
2. Open `renders/static-eval/<scene-id>/strip-clay-hierarchy.png` via `read_file` and verify:
   - Clear **foreground shadow framing → bright hero focal read → misty receding background**.
   - Deep, believable occlusion under every archway, vault, canopy, and overhanging eave.
   - Zero crushed unreadable black shadows and zero washed-out uniform grey haze.
