# `moyu-threejs` — Evaluation & Formal Verification Reference v2.0

> **Version**: `2.0` · **Effective**: 2026-12-12 · **Parent spec**: [`ARCHITECTURE.md`](../ARCHITECTURE.md) §3 (Tick DAG), §4 (Axis 3), §7 (Step 06 routing)
> **v1 baseline**: [`archive/v1-static-2x2/ARCHITECTURE.v1.md`](archive/v1-static-2x2/ARCHITECTURE.v1.md)
>
> **Scope**: This document is the reference for Axis 3 — what is measured, with which formula, at which threshold, when it gates, and how a failure is routed. Part A covers static evaluation of renders and meshes. Part B covers dynamic correctness of simulation over time.

> **Status**: everything under `eval/` described here is **Planned (v2)** unless marked **Shipped**. **Shipped**: `eval/dynamic/` (`fsmModelChecker.ts`, `stlMonitor.ts`, `signals.ts`) run by `npm run verify:dynamic` (`scripts/verify-dynamic.ts`) on Scene `018-wukong-combat-arena`; see Part B status notes. Thresholds marked *default* are starting values. A threshold may gate only after it passes mutation calibration (§A.5).

### Contents

- **Part A — Static Eval-First Framework (`E0`–`E3` × `T1`–`T3`)**
  - A.1 `E0` universal hard gates
  - A.2 `E1` category templates
  - A.3 `E2` style-modulated bilateral profiles
  - A.4 `E3` frozen spec schema and reference modes
  - A.5 Mutation-test calibration
  - A.6 Progressive activation and numerical ratchet
  - A.7 Composite scoring
  - A.8 De-biased VLM-as-3D-judge protocol
  - A.9 Physical isolation rules
- **Part B — Dynamic 4-Domain Formal Verification**
  - B.1 Tick DAG data-ownership contract
  - B.2 Offline FSM model checking
  - B.3 STL formula catalog
  - B.4 Bit-exact replay and temporal rendering regression
  - B.5 Step 06 deterministic router (`eval/router.json`)
  - B.6 V1 MVP rollout checklist

### Directory layout (Planned (v2), except `eval/dynamic/` which is Shipped)

```text
eval/
├── profiles/            # E1 category templates + E2 style bands + migrated per-scene thresholds
│   ├── categories/      # environment.json · hero-prop.json · articulated-vehicle.json · character.json
│   ├── styles/          # photoreal-ornate.json · photoreal-cinematic.json · anime-painterly.json · photoreal-gritty.json
│   └── scenes/          # <scene-id>.json (thresholds migrated out of Q4)
├── specs/               # E3: <id>.json, HMAC-signed at Gate 0
├── holdout/             # encrypted holdout camera views per spec
├── calibration/         # mutation-test results per metric
├── stl/                 # STL rule catalog + per-entity bound overrides
├── baselines/           # <scene-id>/baseline.json (ratchet)
├── runs/                # per-run findings, strikes.json, router output
├── dynamic/             # Shipped: FSM model checker · STL monitor · raw-trace signal derivation
└── router.json          # Step 06 deterministic routing table
```

---

## Part A — Static Eval-First Framework (`E0`–`E3` × `T1`–`T3`)

**Eval-First rule**: the spec and its gates are frozen at Gate 0, before R1. A builder builds against a fixed target. It never tunes the target.

Evaluation layers say *what* is checked. Execution tiers say *how fast and how often* it runs.

| | **T1** · ms · Node / BVH | **T2** · seconds · Playwright MRT AOV | **T3** · minutes · learned models |
|---|---|---|---|
| **E0** universal | penetration, support graph, UV stretch, NaN/degenerate, contract validity | net/console/shader, `ꟻLIP` parity, `normalWrites`, DPR, FPS floor | — |
| **E1** category | inventory, contact, ROM, rig manifest | void rays, focal coverage, silhouette IoU | landmark error |
| **E2** style | — | luma/chroma bands, terminator sharpness, roughness σ, `flatBlock v2` | DSINE normal HF energy |
| **E3** spec | spec signature, dims | holdout-view renders | DINOv2 / DreamSim similarity, VLM judge |

### A.1 `E0` — Universal binary hard gates

Every deliverable must pass every active `E0` gate. One failure sets the band to **Blocked** and the composite score is not computed.

| ID | Check | Exact metric | Threshold | Tier | Replaces (v1) |
|---|---|---|---|---|---|
| `E0.net` | External network requests over `file://` | count | `0` | T2 | same |
| `E0.console` | Console errors, page errors, GL/shader warnings | count | `0` | T2 | same |
| `E0.backends` | WebGPU **and** WebGL2 both pass every T2 gate | boolean | both | T2 | same |
| `E0.dpr` | Default quality preset | `effectiveDprForQuality` result | `native` (`2.0×`) | T2 | same |
| `E0.flip.mean` | Perceptual parity vs approved reference render, same camera | mean `ꟻLIP` error over the frame | `<= 0.05` | T2 | global `mean \|ΔRGB\| <= 0.025` |
| `E0.flip.tile` | Localized parity | split the per-pixel `ꟻLIP` map into 64×64 tiles, take each tile's mean, then the 99th percentile over all tiles | `<= 0.20` | T2 | — (new) |
| `E0.penetration` | Interpenetration between solid parts not declared as interlocking | max penetration depth, `three-mesh-bvh` closest-point / shape-cast in Node | `<= 2 mm` | T1 | v1 clipping `0.01–0.02 m` |
| `E0.support` | Floating parts | connected components of the support graph (edge = contact `<= 2 mm` or declared joint) not reachable from a ground/anchor node | `0` | T1 | v1 contact `\|dy\| <= 0.02 m` (still used in E1) |
| `E0.uv` | UV stretch on UV-mapped / baked meshes | per triangle, ratio of singular values $\sigma_{\max}/\sigma_{\min}$ of the UV→3D Jacobian; area-weighted p95 | `<= 2.0` | T1 | — (new) |
| `E0.normal` | Single normal write per material | `normalWrites` count | `=== 1` | T2 | same |
| `E0.mesh` | Broken geometry | NaN/Inf vertices; triangles with area `< 1e-10 m²` | `0` | T1 | — (new) |
| `E0.perf` | Frame-rate floor | median FPS at `1440×900 @ DPR 2` per backend | per-deliverable floor in `scripts/verify-showcase.ts` | T2 | same |

**Why `ꟻLIP` replaces global pixel diff.** `mean |ΔRGB|` averages over the whole frame. A broken hero face that covers 3% of pixels barely moves the mean. `ꟻLIP` models perceived difference (contrast sensitivity and feature detection), and the per-tile p99 catches a defect confined to one region. Implementation: the NVlabs `ꟻLIP` reference implementation, run on linear-to-sRGB LDR captures at the deliverable's native resolution.

**Exemption**: `E0.uv` applies only to meshes that sample UV-space textures (baked L0 maps, atlases). World-space and triplanar procedural materials are exempt.

### A.2 `E1` — Category templates

Each spec declares exactly one category. The template adds category-specific checks on top of `E0`.

| Metric | Environment | Hero Prop | Articulated Vehicle | Character |
|---|---|---|---|---|
| Inventory coverage vs `brief.json` | `100%` | `100%` | `100%` | `100%` |
| Contact `\|dy\|` for `flush` anchors | `<= 0.02 m` | `<= 0.02 m` (plinth) | 4 wheels `<= 0.002 m` at rest | feet `<= 0.01 m` in stance |
| Real-world dims vs brief | `±5%` | `±3%` | `±2%` (`StandardCarRig`) | height `±2%` |
| Void rays from every preset camera | `0%` | `0%` (backdrop) | `0%` | `0%` |
| Focal coverage / hero occlusion | `0.35–0.55` / `<= 0.10` | `0.45–0.70` / `0` | `0.40–0.65` / `<= 0.05` | `0.40–0.65` / `<= 0.05` |
| Silhouette IoU vs vetted refs / ortho sheet | landmark skyline IoU `>= 0.80` | `>= 0.90` at 3 canonical views | `>= 0.92` side / front / rear | `>= 0.88` front / side |
| Depth separation (Weber contrast) | `FG > MG > BG` | — | — | — |
| 360° continuity (back faces visible on turntable) | — | `0` px | `0` px | `0` px |
| Contract validity | — | — | `StandardCarRig` + `joints.json` (1..16 rigid clusters, `>= 5` joints for Level 2) | `CharacterRigManifest` (`assertCharacterRigManifest`) |
| Panel / joint ROM | — | — | every panel within contract limits, exploded view 0 overlaps | eye look-at `±24°` yaw / `±16°` pitch; joint ROM from contract |
| Facial landmark error (normalized by inter-ocular distance) | — | — | — | `<= 0.08` vs reference |
| Hand–prop grip gap | — | — | — | `<= 3 mm` |
| Self-penetration (armor/cloth vs body) | — | — | — | `<= 2 mm` |

### A.3 `E2` — Style-modulated bilateral `[lo, hi]` profiles

v1 used one-sided limits ("roughness σ > 0"). That fails across styles: what is detail in photoreal is noise in anime. v2 gives every style metric a two-sided band `[lo, hi]`. A value outside the band fails in **either** direction.

Several metrics flip direction between photoreal and `anime-painterly`. These flipped rows are marked **⇄**. A style transform that does not flip them produces "photoreal with a filter" instead of anime, or "anime with noise" instead of photoreal.

| Metric (T2 unless noted) | `photoreal-ornate` | `photoreal-gritty` | `photoreal-cinematic` | `anime-painterly` |
|---|---|---|---|---|
| Frame mean luma (AgX output) | `[0.18, 0.38]` | `[0.16, 0.36]` | `[0.18, 0.40]` | `[0.35, 0.62]` |
| Near-black pixel fraction (`< 0.02`) | `[0.00, 0.10]` | `[0.00, 0.12]` | `[0.00, 0.10]` | `[0.00, 0.03]` |
| Clipped pixel fraction (`> 0.98`) | `[0.000, 0.015]` | `[0.000, 0.015]` | `[0.000, 0.020]` | `[0.000, 0.030]` |
| **⇄** Terminator sharpness (1 − normalized luma transition width across the shadow terminator) | `[0.00, 0.45]` | `[0.00, 0.45]` | `[0.00, 0.50]` | `[0.70, 1.00]` |
| **⇄** Micro-normal high-frequency energy (normal AOV, or DSINE estimate at T3) | `[0.25, 0.60]` | `[0.30, 0.70]` | `[0.10, 0.40]` | `[0.00, 0.12]` |
| **⇄** Roughness σ over hero material (AOV) | `[0.05, 0.30]` | `[0.08, 0.35]` | `[0.03, 0.25]` | `[0.00, 0.08]` |
| **⇄** Shadow chroma shift (mean chroma of shadowed pixels toward blue-violet) | `[0.00, 0.08]` | `[0.00, 0.06]` | `[0.02, 0.12]` | `[0.15, 0.40]` |
| Mean saturation (HSV, excluding emissive) | `[0.10, 0.40]` | `[0.05, 0.25]` | `[0.15, 0.45]` | `[0.30, 0.65]` |
| `flatBlock v2` (largest connected region with low albedo **and** normal variance, as frame fraction) | `[0.00, 0.10]` | `[0.00, 0.08]` | `[0.00, 0.12]` | `[0.05, 0.35]` |
| Bevel / edge-highlight coverage on hard edges at hero distance | `[0.60, 1.00]` | `[0.50, 1.00]` | `[0.70, 1.00]` | `[0.00, 0.40]` |

The luma rows reproduce the existing style profiles in `src/design-system/styles/`. The other rows are *defaults* and must pass §A.5 calibration per style. Note that `flatBlock v2` has a **lower** bound for anime: flat cel regions are the style, and a value near `0` means the surfaces are noisy.

### A.4 `E3` — Frozen spec schema and reference modes

Each scene or prop gets one spec at Gate 0. The eval maintainer signs it. Builders can read the public fields but cannot write the file.

```json
{
  "id": "018-example-hero",
  "specVersion": 1,
  "category": "character",
  "style": "photoreal-ornate",
  "mode": "reference",
  "brief": "src/scenes/018-example-hero/brief.json",
  "references": [
    { "path": "refs/018/front-hd.png", "sha256": "…", "role": "primary", "angle": "front" },
    { "path": "refs/018/side-sheet.png", "sha256": "…", "role": "ortho-sheet", "angle": "side" },
    { "path": "refs/018/macro-face.png", "sha256": "…", "role": "macro", "angle": "3/4" }
  ],
  "publicCameras": ["hero", "closeup", "top45", "rear"],
  "holdout": {
    "cipher": "age-x25519",
    "views": [
      { "cameraId": "h1", "blob": "eval/holdout/018-example-hero/h1.age" },
      { "cameraId": "h2", "blob": "eval/holdout/018-example-hero/h2.age" }
    ]
  },
  "profiles": {
    "category": "eval/profiles/categories/character.json",
    "style": "eval/profiles/styles/photoreal-ornate.json",
    "overrides": { "E1.height_m": [1.764, 1.836] }
  },
  "checklist": [
    "The staff is held with fingers closed around the shaft.",
    "The crown has two plumes that sweep back in S-curves.",
    "No part of the armor intersects the body."
  ],
  "dynamic": {
    "contract": "src/assets/characters/018-example-hero/dynamic.json",
    "stl": ["foot_skating_bound", "hand_object_grip_closure", "camera_wall_clearance_znear"],
    "scenarios": ["idle-turntable", "stance-cycle", "orbit-camera"]
  },
  "activation": "eval/profiles/activation-default.json",
  "judge": { "loopModel": "…", "finalModel": "…", "promptSha256": "…" },
  "signature": { "alg": "HMAC-SHA256", "keyId": "eval-2026-12", "mac": "…" }
}
```

**Reference modes**

| Mode | Precondition | Similarity metrics (DINOv2 / DreamSim / silhouette IoU) | VLM checklist | Highest reachable band |
|---|---|---|---|---|
| **Reference** | Gate 0 pack complete: 3–5 cross-angle `>= 1080p` refs (environment) or 1–3 HD closeups + ortho sheet (prop/character), all screened with `read_file` | **gate** | gate | AAA-Ready |
| **Weak-Reference** | Refs exist but differ in angle, lighting, era, or medium (concept art, cropped gameplay frames) | advisory only; silhouette landmarks come from manual annotations instead of IoU | gate | Portfolio |
| **Text-Only** | No usable refs | off | gate (checklist derived from the brief) | Portfolio |

A spec cannot reach **AAA-Ready** without a real reference pack. That removes the incentive to skip Gate 0.

### A.5 Gate 0 mutation-test calibration

A metric earns `gate` status only if it detects the defects it claims to detect, and stays quiet on clean work.

1. **Positive anchor**: an accepted artifact for the category and style (an approved R7 render/mesh, or the primary reference for image metrics).
2. **Five synthetic degradations** applied to the anchor:

   | # | Degradation | Example transform | Metrics expected to fire |
   |---|---|---|---|
   | D1 | Geometric | Replace hero sub-mesh with its convex hull; erode silhouette 3% | silhouette IoU, landmark error, T3 similarity |
   | D2 | Surface | Flatten normals to geometric; constant roughness | micro-normal HF energy, roughness σ, `flatBlock v2` |
   | D3 | Texture | Downsample albedo 4×; force 2×2 visible tiling | `ꟻLIP` tile p99, T3 similarity |
   | D4 | Lighting | Exposure ±1.5 EV; replace key with flat ambient | luma bands, terminator sharpness, near-black fraction |
   | D5 | Placement | Float a part 5 cm; sink 2 cm; scale 10% | `E0.support`, `E0.penetration`, dims |

   Dynamic rules get scenario mutations instead: inject foot slide, push the camera through a wall, remove CCD, desync a PRNG seed.
3. **Sampling**: at least 20 samples per degradation (views × seeds × strengths).
4. **Pass criteria per metric**: recall `>= 95%` on its targeted degradations, and false-positive rate `<= 5%` on clean jittered anchors (camera jitter `±2°`, PRNG seed swap, `VolumeNoiseLUT` seed swap).
5. Results go to `eval/calibration/<metric>.json`. A metric that fails stays `advisory`.

### A.6 Progressive activation and numerical ratchet

Checks switch on as the scene matures. Geometry gates early; reference similarity gates late.

| Check group | R1 | R2 | R3 | R4 | R5 | R6 | R7 |
|---|---|---|---|---|---|---|---|
| `E0.net` · `E0.console` · `E0.backends` | gate | gate | gate | gate | gate | gate | gate |
| `E0.penetration` · `E0.support` · `E0.mesh` | gate | gate | gate | gate | gate | gate | gate |
| `E0.uv` | off | advisory | advisory | gate | gate | gate | gate |
| `E0.normal` | off | off | off | gate | gate | gate | gate |
| `E0.flip.*` (parity vs approved reference) | off | off | off | off | off | advisory | gate |
| `E0.perf` · `E0.dpr` | off | off | advisory | advisory | advisory | advisory | gate |
| `E1` inventory · contact · dims · void rays | gate | gate | gate | gate | gate | gate | gate |
| `E1` silhouette IoU · landmarks | advisory | gate | gate | gate | gate | gate | gate |
| `E2` luma · near-black · clipped | off | off | gate | gate | gate | gate | gate |
| `E2` terminator · HF energy · roughness σ · `flatBlock v2` · bevel | off | off | off | advisory | gate | gate | gate |
| `E3` DINOv2 / DreamSim similarity | off | advisory | advisory | advisory | advisory | gate | gate |
| VLM loop judge (checklist) | off | advisory | advisory | advisory | advisory | advisory | — |
| VLM final judge (holdout views) | off | off | off | off | off | off | gate |
| FSM model check (§B.2) | gate | gate | gate | gate | gate | gate | gate |
| STL Domain ② rules | advisory | advisory | advisory | advisory | gate | gate | gate |
| STL Domain ③ rules | off | advisory | advisory | advisory | gate | gate | gate |
| STL Domain ④ rules · temporal `ꟻLIP` | off | off | advisory | advisory | advisory | gate | gate |
| Bit-exact replay (§B.4) | off | off | off | advisory | gate | gate | gate |

FSM and STL rows apply only to entities with a `DynamicContract`.

**Numerical ratchet** (`eval/baselines/<scene-id>/baseline.json`):

```json
{
  "specVersion": 1,
  "metrics": {
    "E1.silhouette_iou.front": { "best": 0.912, "round": "R3", "commit": "abc1234" },
    "E2.terminator_sharpness": { "best": 0.31, "round": "R5", "commit": "def5678" }
  }
}
```

- Every metric is first normalized to a dimension score $D \in [0, 1]$ (1 = centered in its band).
- A gated metric fails the ratchet if $D_{\text{new}} < D_{\text{best}} - \varepsilon$, with $\varepsilon = 0.02$.
- Improvements raise `best` automatically. Only the eval runner writes `baseline.json`.
- A `specVersion` bump resets the baseline, with a reason logged in the spec changelog.

### A.7 Composite scoring

Band-to-score normalization for a metric with value $x$ and band $[lo, hi]$ uses a tent with soft shoulders of width $s$ (default $s = 0.25\,(hi - lo)$):

$$
D(x) =
\begin{cases}
1 - \dfrac{\lvert x - c \rvert}{h} \cdot 0.5 & x \in [lo, hi],\quad c = \tfrac{lo+hi}{2},\ h = \tfrac{hi-lo}{2} \\[6pt]
\max\!\Big(0,\ 0.5 - 0.5\,\dfrac{d(x)}{s}\Big) & \text{otherwise, } d(x) = \text{distance to the nearest band edge}
\end{cases}
$$

So the band center scores `1.0`, the band edges score `0.5`, and a value `s` outside the band scores `0`. Metrics are grouped into dimensions (geometry, materials, lighting, composition, reference fidelity, dynamics); a dimension score $D_k$ is the minimum of its gated metrics.

$$
S = \min\!\Big(M_{-2}(D),\ \min_k D_k + 0.15\Big),\qquad
M_{-2}(D) = \Big(\frac{\sum_k w_k D_k^{-2}}{\sum_k w_k}\Big)^{-1/2}
$$

- The power mean with $p = -2$ sits close to the minimum. Strength in one dimension cannot buy back weakness in another.
- The cap $\min_k D_k + 0.15$ makes the rule explicit: the composite is never more than `0.15` above the weakest dimension.
- Default weights $w_k = 1$. Specs may raise a dimension's weight (for example reference fidelity for a hero character) but may not set any weight to `0`.

| Band | Condition | Meaning |
|---|---|---|
| **Blocked** | any active `E0` gate fails | Not evaluated. Fix E0 first. |
| **Toy** | $S < 0.40$ | Reads as a primitive or placeholder. |
| **Prototype** | $0.40 \le S < 0.65$ | Correct structure, unconvincing craft. |
| **Portfolio** | $0.65 \le S < 0.85$ | Convincing in hero views; weaknesses in closeups or holdouts. Ceiling for Weak-Reference and Text-Only specs. |
| **AAA-Ready** | $S \ge 0.85$ | Holds up in holdout views against references. |

### A.8 De-biased VLM-as-3D-judge protocol

Vision-language model judges have known biases: position bias, verbosity, susceptibility to text in images, and leniency toward attractive shading over correct shape. The protocol removes each one.

1. **Pairwise only.** The judge compares two images (candidate vs reference, or candidate vs previous round). It never assigns an absolute 1–10 score.
2. **Order-swap consistency.** Every pair runs twice, as A/B and B/A. A verdict counts only if both runs agree. Disagreement is logged as "no signal", not a tie in either direction.
3. **Geometry montages.** Each judged image is a montage of beauty render + clay render (`#9a9a9a`, roughness `0.78`) + normal AOV from the same camera. Shading cannot hide a shape defect from the clay and normal panels.
4. **Binary checklist.** The judge answers the spec's `checklist[]` items with yes/no plus a region pointer. Score = weighted fraction of "yes".
5. **No text on renders.** HUD and overlays are hidden during capture. Files are renamed to random IDs (`a7f3.png`) so filenames carry no hint.
6. **OCR prompt-injection check.** Every image runs through OCR before it reaches the judge. Any detected text not whitelisted in the spec (in-scene signage) rejects the image.
7. **Loop judge vs final judge.** The loop judge (R2–R6) gives the builder coarse feedback on public cameras. The final judge (R7) uses a different model and prompt, sees holdout views, and returns only the band. This stops the builder from overfitting to one judge.
8. **Fixed prompts.** Temperature `0`. The prompt text is hashed into the spec (`judge.promptSha256`).

### A.9 Physical isolation rules

1. **Read-only to builders.** Builder agents and skills never write under `eval/`. Eval changes ship in a separate task and commit from the build they judge.
2. **HMAC spec signing.** Specs are signed at Gate 0 (`signature.alg = HMAC-SHA256`). The runner verifies the MAC before every evaluation. A bad MAC blocks the round as tampered.
3. **Re-render from commit.** The runner checks out the commit under test and renders itself. Builder-supplied PNGs are never scored.
4. **Coarse feedback.** Builders see band, failing dimension, owning layer, and direction ("silhouette IoU too low"). They do not see exact threshold edges, holdout views, or raw judge prompts.
5. **Adversarial metric pairs.** Every gamed direction has an opposing check: sharpness ↔ aliasing (`ꟻLIP` temporal), detail density ↔ noise (`flatBlock v2` lower bound in anime, HF energy upper bound), contrast ↔ clipping, similarity to refs ↔ holdout-view similarity.

---

## Part B — Dynamic 4-Domain Formal Verification

Static eval judges single frames. Dynamic verification judges behavior over time on the fixed-timestep kernel ([`ARCHITECTURE.md`](../ARCHITECTURE.md) §3). Three layers:

1. **Offline FSM model checking** proves the discrete control logic correct for all inputs.
2. **STL runtime monitors** measure how far continuous signals stay from their limits, tick by tick.
3. **Bit-exact replay + temporal rendering regression** proves the same inputs give the same run, and that motion renders stably.

### B.1 Tick DAG data-ownership contract

Each state block has exactly one writer. Domains run in order ① → ② → ③ → ④ inside a tick. Backward data flows only through `observations[n-1]`, read by ① on the next tick.

| State block | Writer (exclusive) | Readers | Forbidden writers |
|---|---|---|---|
| `inputQueue[n]` (recorded commands) | Kernel input recorder | ① | ②③④, presentation |
| `observations[n-1]` (contacts, grounded flags, LOS, grip state) | Kernel, copied from ②③④ outputs at end of tick `n-1` | ① | ①②③④ during tick `n` |
| `ControlState` (FSM state IDs, timers, cooldowns, mutex locks) | ① | ②③④, monitors | ②③④, presentation |
| `Intents` (desired velocity, heading, stance, grip request) | ① | ②③ | ②③④, presentation |
| `RigidBodyState` (pose, linear/angular velocity, sleep flag) | ② | ③④, presentation, monitors | ①③④, presentation |
| `Contacts` (manifolds, penetration depth, impulses) | ② | ③, monitors, `observations` | ①③④ |
| `JointState` (anchors, impulses, limits hit) | ② | ③, monitors | ①③④ |
| `VehicleTelemetry` (published read model, Shipped) | ② (`syncVehicleTelemetryFrom6DOF`) | ③④, presentation, HUD | ①③④, presentation |
| `BonePoses` (local + world skeletal transforms) | ③ | ④, presentation, monitors | ①②④ |
| `PBDParticles` (cape, hair, plume, sash) | ③ | presentation, monitors | ①②④ |
| `CameraRigState` (arm length, yaw/pitch, framing weights, damper velocities) | ④ | presentation, monitors | ①②③ |
| `PRNG` state | Kernel; each domain draws from its own seeded substream | — | any direct reseed by a domain |
| `Snapshots { prev, curr }` | Kernel swaps; each domain writes only its own block in `curr` | presentation (α-interpolated), monitors | presentation |

**Enforcement plan**: each block is a typed struct of preallocated typed arrays owned by one domain. Other domains receive a `Readonly<>` view type. Development builds wrap foreign views in a write-trapping proxy that throws on assignment. The trap is a test-time check; production builds use plain views for zero overhead.

### B.2 Offline FSM model checking

**Model.** Each `DynamicContract.fsm` compiles to a finite transition system:

- $S$: discrete states (flattened from the HFSM; orthogonal regions become product states).
- $E$: events (input commands, timer expiries, observation edges such as `grounded↑`).
- Guards: Boolean expressions over a finite abstraction of continuous data (`cooldownReady`, `grounded`, `hasTarget`). Continuous values never enter the model.
- $T \subseteq S \times E \times \text{Guard} \times S$, plus lock acquire/release annotations and mutex group membership.

**Checker.** Explicit-state breadth-first search over the product of states and guard valuations. FSM sizes in this project are small (tens to low hundreds of states), so BFS finishes in milliseconds at T1. BFS returns the **shortest** counterexample trace for any violated property. Large or concurrent models may export to TLA+ and run under TLC with the same properties.

**Required properties** (CTL notation; all must hold):

| ID | Property | Formula | Counterexample means |
|---|---|---|---|
| `P1` | Deadlock-free | $\mathbf{AG}\,(\exists e.\ \text{enabled}(e))$ — every reachable state has an enabled transition (an explicit `tick` self-loop counts) | Character freezes in a state with no exit |
| `P2` | All states reachable | $\forall s \in S:\ \mathbf{EF}\,s$ from the initial state | Dead state in the contract; likely a typo'd transition |
| `P3` | Mutex invariants | $\mathbf{AG}\,\big(\sum_{s \in M} \text{active}(s) \le 1\big)$ for each mutex group $M$ | Two exclusive actions run together (attack + grip-swap) |
| `P4` | Interrupt releases locks | $\mathbf{AG}\,\big(\text{interrupt} \wedge \text{holds}(\ell) \rightarrow \mathbf{AF}_{\le k}\,\neg\text{holds}(\ell)\big)$, default $k = 1$ transition | A hit-react leaves the "attacking" lock held forever |
| `P5` | Cooldown liveness | $\mathbf{AG}\,\big(\text{cooling}(a) \rightarrow \mathbf{AF}\,\text{ready}(a)\big)$ | An action becomes permanently unavailable |
| `P6` | Idle holds no locks | $\mathbf{AG}\,\big(\text{idle} \rightarrow \bigwedge_\ell \neg\text{holds}(\ell)\big)$ | Leaked lock blocks later actions |
| `P7` | Bounded transitions per tick | at most one transition per orthogonal region per tick | Zeno-like transition storms |

**First targets** (Shipped behavior that already contains an implicit FSM): the Ferrari Level 2 panel logic in `ArticulatedRigSolver` (Drive-Mode auto-close of doors/frunk/engine deck, airbrake `18°`/`42°` states) and the Great Sage stance set in `017-wukong-great-sage-hero`.

### B.3 STL formula catalog

> **Shipped subset (018)**: the 9 rules in `src/assets/dynamic/contracts/wukongCombatArena.ts` instantiate this catalog with scene bounds (`zero_tunneling` as swept penetration ≤ 2 mm, `foot_skating_bound` as `h ≤ 25 mm ⇒ v ≤ 0.08 m/s`, `camera_wall_clearance` as `zNear + 0.15 m`, `camera_los_recovery_300ms` on pillar LOS clearance, `camera_angular_jerk_bound` at 260 rad/s³ from third differences of kernel yaw/pitch). Robustness, t* and witnesses are written to `src/scenes/018-wukong-combat-arena/r7/stl-verification-report.json`.

#### B.3.1 Syntax and quantitative robustness

Signals $x(t)$ are sampled on kernel ticks, $t = n \cdot dt$. Formulas:

$$
\varphi ::= \mu \mid \neg\varphi \mid \varphi \wedge \psi \mid \varphi \vee \psi \mid \varphi \rightarrow \psi \mid \mathbf{G}_{[a,b]}\varphi \mid \mathbf{F}_{[a,b]}\varphi \mid \varphi\,\mathbf{U}_{[a,b]}\,\psi,
\qquad \mu \equiv f(x(t)) \ge 0
$$

Quantitative robustness $\rho(\varphi, x, t) \in \mathbb{R}$ (Donzé–Maler space robustness):

| Formula | Robustness |
|---|---|
| $\mu \equiv f(x) \ge 0$ | $f(x(t))$ |
| $\neg\varphi$ | $-\rho(\varphi, x, t)$ |
| $\varphi \wedge \psi$ | $\min\big(\rho(\varphi), \rho(\psi)\big)$ |
| $\varphi \vee \psi$ | $\max\big(\rho(\varphi), \rho(\psi)\big)$ |
| $\varphi \rightarrow \psi$ | $\max\big(-\rho(\varphi), \rho(\psi)\big)$ |
| $\mathbf{G}_{[a,b]}\varphi$ | $\min_{t' \in [t+a,\,t+b]} \rho(\varphi, x, t')$ |
| $\mathbf{F}_{[a,b]}\varphi$ | $\max_{t' \in [t+a,\,t+b]} \rho(\varphi, x, t')$ |
| $\varphi\,\mathbf{U}_{[a,b]}\,\psi$ | $\max_{t' \in [t+a,\,t+b]} \min\big(\rho(\psi, x, t'),\ \min_{t'' \in [t,\,t']} \rho(\varphi, x, t'')\big)$ |

**Interpretation**: $\rho > 0$ means satisfied with margin $\rho$ (in the signal's units). $\rho < 0$ means violated by $\lvert\rho\rvert$. The monitor reports $\rho$ for the whole episode ($t = 0$, horizon $[0, T]$), the worst tick $\arg\min$, and the owning domain.

**Gating**: a rule passes when $\rho \ge 0$. **Scoring**: normalized robustness $\hat\rho = \rho / \kappa$ with a per-rule scale $\kappa$, mapped to $D = \operatorname{clamp}(0.5 + 0.5\,\hat\rho,\ 0,\ 1)$ for the dynamics dimension of §A.7.

**Signal hygiene**: derivatives (velocity, jerk) are computed on kernel states, never on α-interpolated presentation poses, using a Savitzky–Golay derivative filter (default window 9 ticks, cubic). Raw third differences at `240 Hz` amplify float noise by $dt^{-3} \approx 1.4 \times 10^7$.

#### B.3.2 Domain ② — Physics, Collision & World Laws

| Rule ID | Signal(s) | STL formula | Default bound | $\kappa$ |
|---|---|---|---|---|
| `zero_tunneling` | $c(t)$ = number of (CCD body, collider) pairs whose signed distance changes sign between ticks `n-1` and `n` with no contact recorded | $\mathbf{G}_{[0,T]}\,\big(-c(t) \ge 0\big)$ | `0` crossings | `1` |
| `max_penetration_2mm` | $p(t)$ = max penetration depth over all contact manifolds (m) | $\mathbf{G}_{[0,T]}\,\big(p_{\max} - p(t) \ge 0\big)$ | $p_{\max} = 0.002$ m | `0.002` m |
| `joint_dislocation_1mm` | $e(t) = \max_j \lVert a_j^A(t) - a_j^B(t) \rVert$, joint anchor separation (m) | $\mathbf{G}_{[0,T]}\,\big(e_{\max} - e(t) \ge 0\big)$ | $e_{\max} = 0.001$ m | `0.001` m |
| `energy_non_divergence` | $E(t)$ = kinetic + potential energy of the closed subsystem; $W(t)$ = cumulative work injected by actuators and inputs (J) | $\mathbf{G}_{[0,T]}\,\big((1+\eta)(E(0) + W(t)) + E_0 - E(t) \ge 0\big)$ | $\eta = 0.01$, $E_0 = 1$ J | `0.01·E(0)` |
| `stack_sleep_convergence` | $v(t) = \max_i \lVert \mathbf{v}_i(t) \rVert$ over bodies in a dropped stack (m/s) | $\mathbf{F}_{[0,\,2\,\text{s}]}\,\mathbf{G}_{[0,\,0.5\,\text{s}]}\,\big(v_{\text{sleep}} - v(t) \ge 0\big)$ | $v_{\text{sleep}} = 0.01$ m/s | `0.01` m/s |
| `bit_exact_determinism` | $h_1(t), h_2(t)$ = per-tick state hashes of two runs with the same seed and `inputQueue` | $\mathbf{G}_{[0,T]}\,\big(h_1(t) = h_2(t)\big)$; $\rho = 0$ if all equal, $-1$ at first divergence | `0` divergent ticks | `1` |

`bit_exact_determinism` also runs across render backends: the kernel hash under WebGPU must equal the hash under WebGL2, because simulation must not depend on the renderer.

#### B.3.3 Domain ③ — Character & Object Motion / IK / Secondary PBD

| Rule ID | Signal(s) | STL formula | Default bound | $\kappa$ |
|---|---|---|---|---|
| `foot_skating_bound` | per foot $f$: planted flag $\pi_f(t)$ (from ③ contact-phase detection), horizontal foot velocity $\lVert \mathbf{v}^{xy}_f(t) \rVert$ (m/s) | $\mathbf{G}_{[0,T]}\,\big(\pi_f(t) \rightarrow v_{\text{skate}} - \lVert \mathbf{v}^{xy}_f(t) \rVert \ge 0\big)$ for every foot | $v_{\text{skate}} = 0.03$ m/s; plus cumulative slide per stance `<= 0.01` m | `0.03` m/s |
| `ground_and_self_penetration_zero` | $g(t) = \min_i \big(\text{sdf}_{\text{ground}}(\mathbf{x}_i) - r_i\big)$ over limb capsules; $s(t)$ = min surface distance over non-adjacent capsule pairs (m) | $\mathbf{G}_{[0,T]}\,\big(\min(g(t), s(t)) + \delta \ge 0\big)$ | $\delta = 0.002$ m (matches `E0.penetration`) | `0.002` m |
| `com_support_balance` | $d(t)$ = signed distance from the horizontal CoM projection to the support polygon boundary, positive inside (m); stance flag $\sigma(t)$ from ① | $\mathbf{G}_{[0,T]}\,\big(\sigma(t) \rightarrow d(t) - m \ge 0\big)$ | margin $m = 0.02$ m (static stances; capture-point variant is advisory for locomotion) | `0.05` m |
| `joint_rom_and_volume_preservation` | $r(t) = \min_{j,k} \min(\theta_{jk} - \theta^{\min}_{jk},\ \theta^{\max}_{jk} - \theta_{jk})$ (rad); $V(t)/V_0$ = skinned volume ratio of each limb segment | $\mathbf{G}_{[0,T]}\,\big(r(t) \ge 0\big) \wedge \mathbf{G}_{[0,T]}\,\big(\nu - \lvert V(t)/V_0 - 1 \rvert \ge 0\big)$ | ROM from `DynamicContract.romLimits`; $\nu = 0.05$ (catches candy-wrapper collapse) | `0.05` rad / `0.05` |
| `hand_object_grip_closure` | gap $g_h(t)$ from grip socket to handle surface (m); finger contact count $n_c(t)$; grip flag $\gamma(t)$ and grip-start event $\gamma^{\uparrow}(t)$ from ① | $\mathbf{G}_{[0,T]}\,\big(\gamma(t) \rightarrow (g_{\max} - g_h(t) \ge 0) \wedge (n_c(t) - 3 \ge 0)\big) \ \wedge\ \mathbf{G}_{[0,T]}\,\big(\gamma^{\uparrow}(t) \rightarrow \mathbf{F}_{[0,\,0.2\,\text{s}]}\,(g_{\max} - g_h \ge 0)\big)$ | $g_{\max} = 0.003$ m; `>= 3` contacts incl. thumb opposition; close within `0.2 s` | `0.003` m |
| `motion_jerk_bound` | $j_b(t) = \lVert \dddot{\mathbf{x}}_b(t) \rVert$ per bone class $b$ (m/s³), excluding `±50 ms` windows around declared impact events | $\mathbf{G}_{[0,T]}\,\big(J_b - j_b(t) \ge 0\big)$ for each class | root `50`, head `150`, hands `500` m/s³ (*default*, calibrate per §A.5) | $J_b$ |

#### B.3.4 Domain ④ — Dynamic Camera & Temporal Presentation

| Rule ID | Signal(s) | STL formula | Default bound | $\kappa$ |
|---|---|---|---|---|
| `camera_wall_clearance_znear` | $d(t)$ = distance from camera position to the nearest static collider in ②'s world (m); required radius $r_{\text{safe}} = z_{\text{near}}\sqrt{1 + \tan^2(\tfrac{\text{fov}_x}{2}) + \tan^2(\tfrac{\text{fov}_y}{2})}$ (distance to a near-plane corner) | $\mathbf{G}_{[0,T]}\,\big(d(t) - r_{\text{safe}} \ge 0\big)$ | $r_{\text{safe}}$ from camera intrinsics, plus `cameraConstraints.safeSphere` if larger | $r_{\text{safe}}$ |
| `target_los_visibility` | $v(t)$ = fraction of `cameraConstraints` LOS target points visible by raycast from the camera | $\mathbf{G}_{[0,T]}\,\big(v(t) - v_{\text{floor}} \ge 0\big)$ | $v_{\text{floor}} = 0.25$ (the target is never more than 75% hidden) | `0.25` |
| `occlusion_recovery_300ms` | same $v(t)$ | $\mathbf{G}_{[0,T]}\,\big((v_{\text{ok}} - v(t) > 0) \rightarrow \mathbf{F}_{[0,\,0.3\,\text{s}]}\,(v(t) - v_{\text{ok}} \ge 0)\big)$ | $v_{\text{ok}} = 0.6$, recover within `300 ms` | `0.1` |
| `camera_angular_jerk_bound` | $j_\omega(t) = \lVert \ddot{\boldsymbol{\omega}}(t) \rVert$ (rad/s³) and positional jerk $j_x(t)$ (m/s³), excluding authored cut ticks | $\mathbf{G}_{[0,T]}\,\big(J_\omega - j_\omega(t) \ge 0\big) \wedge \mathbf{G}_{[0,T]}\,\big(J_x - j_x(t) \ge 0\big)$ | $J_\omega = 150$ rad/s³, $J_x = 60$ m/s³ (*default*) | $J_\omega$ |
| `temporal_flip_stability` | $f(k)$ = mean `ꟻLIP` between frame $k$ and frame $k-1$ reprojected by motion vectors, over non-disoccluded pixels, on a scripted orbit at fixed seed | $\mathbf{G}_{[0,K]}\,\big(f_{\max} - f(k) \ge 0\big) \wedge \big(\bar f_{\text{base}} + 0.01 - \bar f \ge 0\big)$ | $f_{\max} = 0.08$; mean may not exceed baseline by more than `0.01` | `0.02` |

`temporal_flip_stability` runs at presentation rate on captured frames (index $k$), not on kernel ticks. Specular sparkle failures route to `SpecularAA` under Domain ④.

### B.4 Bit-exact deterministic replay and temporal rendering regression

**Replay protocol**

1. Record: seed, `dt`, `DynamicContract` hashes, and the full `inputQueue[0..N]`.
2. Hash: after every tick, hash all domain state blocks in a fixed order (FNV-1a 64 over the raw bytes of the typed arrays).
3. Replay twice in fresh page contexts, and once per backend (WebGPU, WebGL2). All hash sequences must match exactly.
4. On divergence: report the first divergent tick and the first state block whose hash differs. That block's writer domain owns the bug.

Common divergence causes, in the order to check: wall-clock reads inside a tick, `Math.random()`, unordered iteration over runtime-created collections, engine-specific transcendental functions, and allocation-dependent ordering.

**Temporal rendering regression**: scripted camera paths (orbit, dolly, whip-pan) render at a fixed presentation rate with fixed seed. Each frame pair feeds `temporal_flip_stability`. The per-path mean is ratcheted in `baseline.json` like any other metric.

### B.5 Step 06 deterministic router (`eval/router.json`)

The router turns findings into routing lines. Same findings in, same routes out.

**Input** (one finding per failed or advisory-failing check):

```json
{ "id": "stl.foot_skating_bound", "layer": "STL", "domain": 3, "rho": -0.012, "worstTick": 1843,
  "entity": "great-sage", "evidence": "eval/runs/017/2026-12-12T09-00/foot_skating.json" }
```

**Router table** (ordered; first match wins; precedence = upstream first):

```json
{
  "version": 1,
  "precedence": ["L0", "Q2", "D1", "D2", "D3", "D4", "Q4", "Q3", "Q1"],
  "rules": [
    { "match": { "idPrefix": ["E1.silhouette_iou", "E1.landmark", "E3.judge.shape"] },
      "owner": "L0", "loopBack": "L0→R2", "skill": "moyu-library-curator",
      "action": "Regenerate or re-sculpt in Blender, re-bake maps, re-ingest.",
      "prohibit": "Q3 shading, fog, rim light, or camera changes to hide shape." },
    { "match": { "idPrefix": ["E0.penetration", "E0.support", "E0.mesh"] },
      "owner": "L0", "alt": "Q2", "loopBack": "L0|R1", "skill": "moyu-library-curator",
      "action": "Fix mesh, rigid-cluster split, colliders, or anchors.",
      "prohibit": "AO darkening or dressing to hide contact defects." },
    { "match": { "idPrefix": ["fsm."] },
      "owner": "D1", "loopBack": "R5", "skill": "moyu-runtime-perf",
      "action": "Fix DynamicContract.fsm transitions or interrupt policy.",
      "prohibit": "Forcing state or teleporting from Domains 2–4." },
    { "match": { "layer": "STL", "domain": 2 }, "owner": "D2", "loopBack": "R5", "skill": "moyu-runtime-perf",
      "action": "Fix integrator, CCD, solver iterations, colliders, or mass properties.",
      "prohibit": "Clamping positions from Domain 3 or presentation." },
    { "match": { "id": ["replay.divergence"] }, "owner": "byFirstDivergentBlock", "loopBack": "R5",
      "skill": "moyu-runtime-perf", "action": "Fix the writer of the first divergent state block.",
      "prohibit": "Re-seeding or skipping ticks to hide divergence." },
    { "match": { "layer": "STL", "domain": 3 }, "owner": "D3", "loopBack": "R5", "skill": "moyu-runtime-perf",
      "action": "Fix IK/FK, ROM clamps, contact-phase detection, or PBD constraints.",
      "prohibit": "Writing rigid-body state from Domain 3." },
    { "match": { "layer": "STL", "domain": 4 }, "owner": "D4", "loopBack": "R6", "skill": "moyu-runtime-perf",
      "action": "Fix spring-arm sweep, framing weights, damping, or SpecularAA.",
      "prohibit": "Writing simulation state from the camera." },
    { "match": { "idPrefix": ["E2.luma", "E2.near_black", "E2.clipped", "E1.focal", "E1.dims", "E1.contact"] },
      "owner": "Q4", "loopBack": "R1|R3|R6", "skill": "moyu-scene-director",
      "action": "Tune creative tokens, anchors, or lighting presets.",
      "prohibit": "Editing eval/ thresholds; mutating prior-round slots." },
    { "match": { "idPrefix": ["E2.terminator", "E2.hf_energy", "E2.roughness", "E2.flatblock", "E2.bevel", "E2.shadow_chroma"] },
      "owner": "Q3", "requires": "noOpenFindingsFor:[L0,Q2]", "loopBack": "R4", "skill": "moyu-library-curator",
      "action": "Lift-to-Function: build a reusable op under src/styles/<style>/ops/.",
      "prohibit": "Inline shader hacks in src/scenes/." },
    { "match": { "idPrefix": ["E0.perf", "E0.console.shader"] }, "owner": "Q1", "loopBack": "R7",
      "skill": "moyu-runtime-perf", "action": "Run ablation; fix in src/runtime/.",
      "prohibit": "Deleting foliage, props, bevels, shadows, reflections, or post." }
  ],
  "escalation": {
    "strikes": 2,
    "ledger": "eval/runs/<scene>/strikes.json",
    "upstream": { "Q3": "L0", "Q4": "Q2", "D4": "D3", "D3": "D2", "D2": "Q2", "D1": "Q2", "Q1": "L4" }
  },
  "liftToMetric": {
    "when": "allGatedObjectivePass && t3FinalDrop >= 0.05",
    "emit": "eval/runs/<scene>/lift-to-metric.md"
  }
}
```

**Key behaviors**

- **Q3 waits for geometry.** A surface-craft finding routes to Q3 only when no L0 or Q2 finding is open for the same entity. This is the structural fix for the v1 bug where shaders masked geometry defects.
- **Two-strike escalation.** The ledger counts `(findingId, owner)` attempts. On the second failed fix, the router re-assigns the finding to the upstream owner and emits a note asking the next agent to test the original premise directly.
- **Lift-to-Metric.** When every gated objective check passes but the T3 final judge drops by `>= 0.05` against baseline, the suite has a blind spot. The router emits a ticket to add a new metric (calibrated per §A.5 before it gates).

**Output** (one line block per finding, same format the scene-director skill uses):

```text
- [Symptom]: stl.foot_skating_bound ρ=-0.012 m/s at tick 1843 (great-sage, left foot)
  -> Layer/Domain: D3 | Skill: moyu-runtime-perf
  -> Loop-back Round: R5 | Action: Fix IK/FK, ROM clamps, contact-phase detection, or PBD constraints.
  -> Prohibited: Writing rigid-body state from Domain 3.
```

### B.6 V1 MVP rollout checklist

Ordered so each step ends in a state someone can verify.

| # | Step | Done when |
|---|---|---|
| 1 | Create the `eval/` skeleton and a write-guard (pre-commit hook rejects builder commits touching `eval/`) | Hook blocks a test commit; `npm run verify:skills` still passes |
| 2 | `E0` T1 geometry: `three-mesh-bvh` penetration + support graph + UV stretch + NaN/degenerate in Node | Runs on `src/assets/characters/wukong-great-sage/wukong-great-sage.glb` and `src/assets/hypercar12r/models/ferrari-articulated.glb`; D5 mutations caught |
| 3 | `E0` T2 `ꟻLIP` parity, in shadow mode next to `mean \|ΔRGB\|` in `scripts/verify-showcase.ts` | Both numbers logged for all committed showcases; then switch the gate |
| 4 | Spec schema + HMAC signing CLI | A tampered spec is rejected |
| 5 | Mutation calibration harness (D1–D5) | `eval/calibration/` populated; metrics below 95% / 5% stay advisory |
| 6 | `baseline.json` ratchet | A forced 0.03 regression fails; a 0.01 regression passes |
| 7 | `DynamicContract` type + BFS FSM checker | P1–P7 pass on the Ferrari panel FSM; an injected missing transition yields a shortest counterexample. **Shipped for 018**: `src/assets/dynamic/dynamicContract.ts` + `eval/dynamic/fsmModelChecker.ts` pass on the Wukong and Stone Vanguard FSMs and catch an injected deadlock + mutex breach with a shortest trace. Ferrari panel FSM: still open. |
| 8 | `SimulationKernel` + per-tick state hash | Scripted `VehiclePhysics6DOF` lap replays bit-exactly twice and across both backends. **Shipped for 018**: `src/runtime/SimulationKernel.ts` replays the 1,200-tick scripted duel bit-exactly (verbatim input-queue replay + fresh rerun, 0 differing state words). Vehicle lap: still open. |
| 9 | STL monitor library over recorded traces (Domain ② rules first, then ④, then ③) | Each rule catches its scenario mutation. **Shipped for 018**: `eval/dynamic/stlMonitor.ts` evaluates 9 rules (②: tunneling, penetration, energy; ③: foot skate, ground penetration, grip; ④: clearance, LOS recovery, jerk) on signals re-derived from the raw trace; injected penetration and foot-skate mutations are caught at the exact tick. Per-rule mutation calibration (§A.5) for the other 7 rules: still open. |
| 10 | `eval/router.json` + router CLI | Same findings give byte-identical routing output on repeat runs |
| 11 | VLM judge harness (§A.8) | Order-swap disagreement rate logged; OCR check rejects a captioned image |
| 12 | Migrate Q4 thresholds to `eval/profiles/scenes/` | Migrated scene's legacy `gates.ts` reads thresholds from `eval/` and renders unchanged |
