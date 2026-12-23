# Gate 5 — Slot Hot-Swap, 3-Layer Coupling & 4-Domain Tick DAG

> Active Quadrants: **Q1** (`autoContactOcclusion`, `contactOcclusion`, `WorldCouplingField`, `CouplingPostStack`, `SimulationKernel`, `detMath`, `FreeRoamController`, vehicle/character solvers) · **Q2** (`eval/dynamic/`, `roamContract.ts`, coupling gates) · **Q4** (Scene Wiring)
> Return to master router: [`SKILL.md`](../SKILL.md)

Hot-swap Gate 3 D65-verified assets into Gate 1 Stage 0 sockets, connect the **3 camera-invariant coupling layers**, and lock any dynamic entities onto the deterministic fixed-timestep **4-Domain Tick DAG**.

---

## 1. Camera-Invariant 3-Layer Coupling (Stage 2)

1. **Layer ① — Geometric Contact (World-Space Vertex AO & Seam Refinement)**:
   - `src/runtime/autoContactOcclusion.ts`: `bakeAutoContactOcclusion(root, { refineContactSeams: true })` and `autoContactAoNode()` refine contact seam geometry and bake `aAutoOcc` strictly in 3D world space (zero camera/frustum dependency — enforced by `NO_CAMERA_DEPENDENT_SCENE_BAKING`).
   - `src/runtime/contactOcclusion.ts`: `ensureContactOcclusion(geometry)`, `bakeOcc(mesh, fn)`, and `contactOccNode()` bake CPU vertex `aOcc` grounding plinths, stairs, boulders, trunks, and curbs with `0` per-frame GPU ray cost.
2. **Layer ② — World Matter & Tri-Zone Ground RVT Color Bridge (`src/runtime/WorldCouplingField.ts`)**:
   - Exports: `buildWorldCouplingField`, `sampleWorldCouplingField`, `applyPhotorealMatterCoupling`, `applyAnimeWatercolorCoupling`, `wireMaterialToWorldCouplingField`, `bakeInstanceVariationAttribute`, `instanceVariationNode`, `computeTwoBodyColoredContactAO`, `ContactCouplingMode` (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`).
   - Eliminates plastic grass cutouts, achromatic black seam moats, `0–11 cm` bounce starvation gaps (`seamClear` holes), and identical cloned modular bays via per-instance variation and Tri-Zone Ground RVT (`groundIntrinsicAlbedoField`, `groundNormalAndBleedField`, `propDownwardBleedField`).
3. **Layer ③ — Optical / Painterly Post (`src/runtime/CouplingPostStack.ts`)**:
   - Exports: `CouplingPostStack`, `createCouplingPostStack`, `createCouplingRenderBeauty`.
   - Photoreal mode: tight contact GTAO, half-res SSGI warm floor bounce, half-res SSR, solar godrays, micro-DOF, film halation, and **Karis highlight clamp** eliminating grazing half-res sparkles.
   - Anime mode: 4-sector structure-tensor anisotropic Kuwahara brushwork, signage protection, watercolor paper edge dissolution, and sunlit light-wrap.

---

## 2. Coupling, Continuity & Relight Verification Gates

| Rule | Physical Contract | Owner |
|---|---|---|
| `INSTANCE_VARIATION` | Modular solid families (`>= 3` visible instances at `>= 0.25%` screen share): unweighted `crossInstanceSpread >= 0.058` (`photoreal`) / `>= 0.045` (`anime`) across albedo, ambient irradiance, roughness, warm-cool tint & chroma. | `MATERIAL` |
| `CROSS_BOUNDARY_COUPLING` | Photoreal: 2-body warm radiometric bounce (`4–18 px` vs `22–34 px` shadow zone, `bounceIrradianceLift >= 0.035`, `bounceWarmBleed >= 0.022`) + optical silhouette spread `[1.25, 4.5] px`. Anime: `4 px` gouache brushwork coherence (`>= 1.35×` over `1 px` static) + `[1.5, 7.5] px` silhouette dissolution & sunlit light-wrap (`>= 0.035`). | `LIGHT` / `MATERIAL` |
| `BOUNDARY_COLOR_CONTINUITY` | Perceptual OKLab `[-12 px, +16 px]` profiles per `contactMode`: ① no `[-3, +3] px` unlit albedo crush `< 0.35×` (`MATERIAL`) or beauty black moat (`LIGHT`), ② `organic-grow` `P75(ΔE_oklab_2px) <= 0.14` (`photoreal`) / `<= 0.16` (`anime`) (`MATERIAL`), ③ monotonic `0 cm`-start bounce `[2..6 px] >= 0.80 × [8..16 px]` (`LIGHT`). | `MATERIAL` / `LIGHT` |
| `RELIGHT_BLACK_CRUSH` / `RELIGHT_WHITE_CLIP` / `RELIGHT_BAKED_SHADOW_FREEZE` | Under `+90°` sun azimuth: black crush `< 2%`, white clip `< 3%` (`photoreal`) / `< 4%` (`anime`), frozen dark shadow patch `<= 5%`. | `LIGHT` |

Verify runtime coupling across both WebGPU and WebGL2:

```bash
npm run verify:coupling
npm run verify:lens -- --scene <scene-id>
```

---

## 3. Fixed-Timestep 4-Domain `Tick DAG` & Formal Dynamic Verification

Applies to every stateful/animated module: `src/runtime/SimulationKernel.ts`, `src/runtime/detMath.ts`, `src/runtime/FreeRoamController.ts`, `src/runtime/VehiclePhysics6DOF.ts`, `src/runtime/VehicleTelemetry.ts`, `src/runtime/ArticulatedRigSolver.ts`, and `src/runtime/CharacterRigSolver.ts`.

### Kernel vs Presentation Rules
- Simulation runs on a fixed `dt` (`120–480 Hz`; default `240 Hz`; Domain ② may substep, as `VehiclePhysics6DOF` does at `240 Hz × 2`). Presentation runs at display rate and reads `lerp/slerp(prev, curr, α)` with `α = accumulator / dt`, writing nothing back.
- Inside a tick: **zero** `Date.now()`, `performance.now()`, or `Math.random()`; fixed iteration order by stable ID; inputs exclusively from the recorded per-tick command queue; zero heap allocation; use `src/runtime/detMath.ts` (`dsin`, `dcos`, `datan`, `datan2`, `dacos`, `wrapAngle`, `fnv1a32`, `prngNext`) wherever cross-engine bit-exactness matters.

### Single-Writer Domain Ownership Table

| Domain | Shipped Module(s) | Writes | Must Never Write |
|---|---|---|---|
| **① Control & Action FSM** | FSM logic inside `ArticulatedRigSolver` panel/Drive-Mode states; scene stance logic | FSM state, timers, cooldowns, locks, intents | world coordinates, velocities, bones, camera |
| **② Physics & World Laws** | `VehiclePhysics6DOF` (publishes via `syncVehicleTelemetryFrom6DOF` into `VehicleTelemetry`) | rigid-body pose/velocity, contacts, joint impulses, sleep flags | FSM state, bones, camera |
| **③ Motion / IK / Secondary PBD** | `ArticulatedRigSolver`, `CharacterRigSolver` | bone poses, IK solutions, PBD chains (`cape`, `plume`, `hair`, `sash`) | rigid bodies (request via ① next tick), FSM state, camera |
| **④ Camera & Temporal Presentation** | `FreeRoamController` & scene orbit cameras | camera rig state (arm, yaw/pitch, framing, damper velocities) | any simulation state |

Backward influence (e.g. "foot planted") enters Domain ① on the **next** tick through `observations[n-1]`.

### Formal Dynamic Gates (`eval/dynamic/`)
1. **Offline FSM Model Checking** (`eval/dynamic/fsmModelChecker.ts`): deadlock-freedom, full state reachability, mutex invariants, every interrupt releases its locks, cooldown liveness, idle holds no locks (shortest counterexample on failure).
2. **STL Robustness Monitors** (`eval/dynamic/stlMonitor.ts`, `eval/dynamic/signals.ts`): `ρ >= 0` on per-tick kernel traces (derivatives via Savitzky–Golay filter on kernel states, never interpolated poses):
   - **Domain ②**: `zero_tunneling`, `max_penetration_2mm`, `joint_dislocation_1mm`, `energy_non_divergence`, `stack_sleep_convergence`, `bit_exact_determinism`.
   - **Domain ③**: `foot_skating_bound`, `ground_and_self_penetration_zero`, `com_support_balance`, `joint_rom_and_volume_preservation`, `hand_object_grip_closure`, `motion_jerk_bound`.
   - **Domain ④**: `camera_wall_clearance_znear`, `target_los_visibility`, `occlusion_recovery_300ms`, `camera_angular_jerk_bound`, `temporal_flip_stability`.
3. **Bit-Exact Replay**: Identical seed + command queue → identical FNV-1a per-tick state hash (`fnv1a32`) across two runs and across WebGPU / WebGL2. First divergent block identifies the owning domain.

*(Never fix a Domain ② violation by clamping from ③ or presentation, and never fix a ④ violation by moving simulation state.)*
