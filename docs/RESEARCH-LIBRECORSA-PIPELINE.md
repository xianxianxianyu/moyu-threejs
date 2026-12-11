# LibreCorsa Deep Dive & Clean-Room Automotive Pipeline Blueprint

> **Purpose**: Clean-room architectural analysis of `librecorsa/librecorsa` (browser 500 Hz racing simulator) paired with gap analysis against `moyu-threejs` Stage 1 (`012-hypercar-track-lookdev`) and concrete MIT/ISC clean-room engineering specifications for Stage 3+ (`scripts/ingest-car-glb.mjs`, Q1 `src/runtime/VehiclePhysics6DOF.ts`, and `tools/blender-car-gen/generate_supercar.py`).
>
> **Architecture Alignment**: Follows [`ARCHITECTURE.md`](../ARCHITECTURE.md) (2 × 2 Orthogonal Matrix `Q1`–`Q4`) and [`AGENTS.md`](../AGENTS.md).

---

## 1. Executive Summary & Clean-Room Boundary

### 1.1 License & Clean-Room Firewall (Non-Negotiable)

| Dimension | `librecorsa/librecorsa` | `moyu-threejs` |
|---|---|---|
| **License** | **AGPL-3.0** (copyleft) | **MIT / ISC** (permissive) |
| **Usage in This Document** | Read-only architectural inspection in an isolated `/tmp` clone (deleted immediately after inspection) | 100% original clean-room design & code derived from public vehicle dynamics literature & glTF 2.0 specs |
| **Code Reuse Rule** | **ZERO** source lines, constants tables, LUTs, or GLSL/TSL snippets copied verbatim | Independent TypeScript / TSL / Python (`bpy`) implementations authored fresh against `moyu-threejs` `Q1`–`Q4` contracts |

Every mathematical formulation referenced in this blueprint comes from standard textbook & open-specification sources — Pacejka (*Tire and Vehicle Dynamics*), Milliken & Milliken (*Race Car Vehicle Dynamics*), Fiala brush theory, Williams–Landel–Ferry (WLF) elastomer time-temperature superposition, Zegelaar/Schmeitz contact-patch enveloping, and the Khronos glTF 2.0 specification — validated structurally against lessons observed in LibreCorsa's production browser simulator.

### 1.2 Why LibreCorsa Sustains 500 Hz Physics + AAA Visuals in a Browser

Inspecting LibreCorsa's architecture (`docs/ARCHITECTURE.md`, `src/lib/sim/`, `src/lib/render/`, `scripts/cars/`) reveals five high-leverage engineering pillars that explain how a pure TypeScript + Three.js browser application achieves MoTeC-validated racing physics (`<= 1–6%` delta vs real GT3 Evo telemetry in `docs/physics/README.md`) at smooth display refresh rates:

1. **Decoupled Fixed-Step Physics (`500 Hz` / `2 kHz` inner) + Worker Offload**:
   - `VehiclePhysics.FIXED_DT = 0.002 s` (`500 Hz`) with `SUBSTEPS = 4` (`h = 0.0005 s`, `2 kHz` inner tyre/suspension loop) executes inside a dedicated Web Worker (`src/lib/sim/runtime/sim-worker.ts`, `sim-runtime.ts`) paced at `4 ms` (`SIM_TICK_S`), leaving the main thread free for Three.js rendering and extrapolating poses forward up to `50 ms` (`car-state.ts`).
2. **Strict Zero-Allocation Hot Loops**:
   - Module-level scratch `Vector3` / `Quaternion` / `Matrix4` / `Float64Array` buffers across `VehiclePhysics.ts`, `ContactPatch.ts`, `brush-tyre.ts`, `tyre-flash-thermal.ts`, and `corner-rig.ts` guarantee zero GC pauses even at 2,000 substeps/second.
3. **Contract-First Normalized Car GLB Rig (`CAR -> BODY / STEER / WHEEL_xx`)**:
   - Every external car (Assetto Corsa `.kn5`, Sketchfab `.glb`, Speed Dreams `.ac`, Blender CAD) is compiled offline into one canonical glTF 2.0 hierarchy with measured `extras` (`wheelCentres`, `tyreRadius`, `tyreHalfWidth`, `wheelbaseM`, `cameras`), eliminating per-car runtime hacks.
4. **Budgeted Geometry & Non-Destructive Shadow/LOD Proxies**:
   - Porting scripts decimate raw ~900K-tri CAD/Sketchfab models into `65K–95K` tris (`port_lmdh_body.py`), compress attributes via `EXT_meshopt_compression` + `KHR_mesh_quantization` while keeping `POSITION` as `float32` (`compress-car-glb.mjs`), and cast player shadows through a welded, async-simplified 1-draw `CarShadowTwin` (`car-shadow-twin.ts`).
5. **Physically Coupled Visual Feedback**:
   - Physics outputs drive per-wheel road seating (`corner-rig.ts`), GPU vertex tyre flattening/bulge/carcass shear (`tyre-deformation.ts`), load-modulated per-tyre contact shadows (`tyre-contact-shadow.ts`), brake disc glow (`brake-glow.ts`), and 2 Hz HPF / 9 Hz spring-damper `CockpitMicroShake` (`camera-rig.ts`).

### 1.3 End-to-End Automotive Pipeline Architecture

```mermaid
flowchart LR
  subgraph SRC["1 · Geometry Sources"]
    BLENDER["<b>Blender SubD Generator</b><br/>tools/blender-car-gen/<br/>generate_supercar.py<br/><i>35K–65K Class-A tris</i>"]
    EXT["<b>External CC-BY / MIT GLB</b><br/>Draco / Meshopt / Raw<br/><i>e.g. Ferrari 458 / GT3</i>"]
  end

  subgraph ING["2 · Generalized Ingest CLI"]
    CLI["<b>scripts/ingest-car-glb.mjs</b><br/>Decode · Axis Normalize (-Z fwd)<br/>Wheel Pivot &amp; minY=0 Grounding<br/>Slot Tagging · Rig Gate Audit"]
    OUT["<b>Normalized Car Bundle</b><br/>car-normalized.glb (raw/meshopt)<br/>car-normalized.rig.json"]
  end

  subgraph RIG["3 · Q2 Car Contract &amp; Q3 Style Ops"]
    CONTRACT["<b>StandardCarRig</b><br/>chassisSpringGroup · steerPivot<br/>spinHub · caliper · 15 slots"]
    Q3["<b>Q3 Automotive TSL Ops</b><br/>automotiveMetallicFlake<br/>carbonFiberWeave · rubberTreadWear<br/>anisotropicBrakeRotor<br/>+ Gritty / Anime Style Switcher"]
  end

  subgraph SIM["4 · Q1 6-DOF Physics &amp; Runtime"]
    PHYS["<b>Q1 VehiclePhysics6DOF</b><br/>240–500 Hz Fixed-Step Solver<br/>4-Wheel Raycast Suspension<br/>Pacejka MF + Load Sensitivity<br/>Brake/Tyre Thermal · 4 Presets"]
    PERF["<b>Q1 60 FPS Runtime Core</b><br/>VolumeNoiseLUT · StaticShadowBaker<br/>StaticMergeProxy · DirtyPlanarReflector<br/>AdaptivePostStack"]
  end

  subgraph SHIP["5 · L4 Standalone Showcase"]
    HTML["<b>Offline Single-File HTML</b><br/>WebGPU + WebGL2 · file://<br/>0 Network Reqs · Retina 2.0x"]
  end

  BLENDER --> CLI
  EXT --> CLI
  CLI --> OUT --> CONTRACT
  Q3 -->|"applyMaterialPack()"| CONTRACT
  PHYS -->|"updateKinematics() + thermal/wear uniforms"| CONTRACT
  CONTRACT --> PERF --> HTML
  PHYS -.->|"ground height &amp; surface μ query"| PERF
```

---

## 2. Deep Dive 1 — Car Porting, Normalization & Rig Contract

### 2.1 LibreCorsa's Porting & Normalization Pipeline (`scripts/cars/`)

LibreCorsa converts heterogeneous vehicle sources (Assetto Corsa `.kn5` via `port_ac_car.py`, Sketchfab F1/GT3 GLBs via `port_sketchfab_f1.py` / `port_sketchfab_gt3.py`, Speed Dreams `.ac`/`.acc` via `port_sd_car.py`, and Blender CAD prototypes via `port_lmdh_body.py`) into one uniform glTF 2.0 rig read by `src/lib/ported-car-model.ts`.

#### A. Canonical Coordinate System & Node Hierarchy
- **Axes & Units**: Real-world metres, `+X` car-left, `+Y` up, `+Z` forward, lowest tyre contact grounded at `y = 0`, and `X` centred symmetrically across the four wheels (`x_shift = -mean(wheel_x)`).
- **Hierarchy** (`docs/PORTING-CARS.md`, `scripts/cars/README-gt3.md`):
  - `CAR` — Root node carrying `extras`: `wheelCentres` (`WHEEL_RF/LF/RR/LR`), `tyreRadius`, `tyreHalfWidth`, `wheelbaseM`, `trackWidthM`, `steer` (`pivot`, `columnAxis`), `cameras` (`cockpit`, `tcam`, `dash`, `bumper`, `nearChase`, `farChase`), and `source` attribution.
  - `BODY` — Non-spinning sprung meshes (chassis, cockpit, glass, lights, mirrors, calipers/uprights), merged per material except preserved dynamic nodes (`headlight`, `taillight`, `display`, `mirror`, `glass`).
  - `STEER` — Steering-wheel pivot whose local `+Z` points forward along the steering column into the dashboard (`make_steer_frame()` / SVD thin-axis fit in `port_lmdh_body.py` so `rotateZ(+)` turns the top of the wheel right).
  - `WHEEL_RF`, `WHEEL_LF`, `WHEEL_RR`, `WHEEL_LR` — Hub pivots positioned at each wheel's measured tread centre, each holding:
    - `WHEEL_<corner>_RIM` — Rotating rim, spokes, centre nut, and brake rotor centred on the hub.
    - `WHEEL_<corner>_TYRE` — **Single-primitive** tyre mesh centred on the hub (mandatory invariant for `installTyreDeformation()` vertex shader deformation).
- **Root Discovery Quirk**: `portedCarRoot()` locates the rig root by scanning for `userData.wheelCentres` instead of `getObjectByName("CAR")`, because Three.js `GLTFLoader` names the glTF scene `"CAR"` first and renames a same-named root node to `"CAR_1"`.

#### B. Wheel Detection, Wheelbase Scaling & Winding Repair
- In `port_lmdh_body.py` (headless Blender `bpy`/`bmesh`), loose connected components are extracted after `merge_vertices=True` glTF import.
- Wheels are discovered purely geometrically (`find_wheels()`): the four round loose parts resting on the floor; front vs rear orientation is voted by wider rear tyres + longer overhang (`nose_votes()`).
- One **uniform** scale (`opts.wheelbase / source_wheelbase`) normalizes wheelbase without non-uniform distortion; bounding length, width, roof height, and overhangs are checked against regulation limits into `hardpoints.json`.
- Any loose part inside a wheel's bounding cylinder and coaxial with the hub goes to `WHEEL_xx_TYRE` (outer tread ring) or `WHEEL_xx_RIM` (inner hub/disc); off-centre calipers stay in `BODY`.
- Inside-out mirrored meshes (common in Sketchfab exports with negative scale determinants) are detected and flipped (`fix_inverted()`), and `transform_prim()` flips triangle winding whenever `det(R) < 0`.

#### C. Triangle Decimation & Normal Rebuilding (`900K -> 65K–95K` Tris)
- `port_lmdh_body.py` enforces a two-tier budget in `fit_budget()` **before** clean plane-bisect livery cuts (`paint_zones()`):
  - Per-part caps: `tyre_tris = 2,200`, `rim_tris = 5,200`, `steer_tris = 7,000`, `cabin_tris = 9,000`.
  - Total budget: `65,000–95,000` triangles.
  - `split_cabin()` separates `BODY` into exterior silhouette (`paint`, `carbon`, `glass`, `lights`) vs cabin/small hardware (`interior`, `metal`, `mirror`, `part`), decimating the cabin first via Blender's `DECIMATE` (`COLLAPSE`, triangulated) so exterior Class-A body lines keep maximum polygon density.
  - Shading normals are rebuilt globally with `use_smooth = True` and `set_sharp_from_angle(38°)` so collapsed triangles retain crisp character lines.

#### D. Material Sanitization, Glass Fixes & Texture Budgets
- **Transmissive glass fix** (`copy_and_downscale_materials()` in `port_sketchfab_gt3.py`): strips `KHR_materials_transmission` (which triggers expensive secondary transmission render passes in Three.js) and converts windows to `alphaMode: "BLEND"` with `baseColorFactor[3] = 0.35`.
- **Runtime PBR cleanup** (`src/lib/render/ported-car-materials.ts`):
  - Detects flat all-white placeholder `metallicRoughnessTexture` channels (`gMin > 240` or `bMin > 240` sampled on a `32×32` canvas) and strips them so plastics/cockpits do not turn into chrome.
  - Restores full dielectric Fresnel F0 (`specularIntensity = 1.0`, white `specularColor`) when Sketchfab `KHR_materials_specular` values (`0.17–0.40`) dull car paint.
  - Clamps single-sided interior glass sheets to `opacity <= 0.14` and hides untextured transparent window-sticker placeholders.
  - Enforces `anisotropy = 8` on all car texture maps (`sharpenCarMaps()`).
- **Texture caps**: Primary livery/body/tyre maps capped to `2048 px` (or `1024 px` on dense GT3 ports), auxiliary/normal maps to `512–1024 px` (or `256 px` for non-base PBR maps in `port_sketchfab_gt3.py`), encoded as optimized JPEG (`q = 86–92`) unless alpha pixels `< 255` actually exist (then PNG).

#### E. Compression (`compress-car-glb.mjs`), Plan Measurement & Thumbnail Automation
- **Meshopt compression (`compress-car-glb.mjs`)**: Uses `@gltf-transform` `reorder()` + `quantize({ pattern: /^(?!POSITION$)/, quantizeNormal: 8, quantizeTexcoord: 12, quantizeColor: 8 })` + `EXT_meshopt_compression` (`FILTER`).
  - **Critical invariant learned**: Never quantize `POSITION`! Quantizing positions injects scale/offset matrices onto nodes, breaking metric radius measurements and GPU tyre deformation shaders.
  - Restores the original unpruned `textures` table (`restoreTextureTable()`) so index-referenced extras (such as per-compound tyre maps) remain valid.
- **Barrier collision plan (`measure-car-plans.ts`)**: Extracts `BODY` vertices in a horizontal band `[0.08 m, 0.80 m]` above the floor, folds onto the right half (`|x|`), builds a 2D convex hull, and simplifies via Douglas–Peucker (`5 cm` tolerance) into `[halfWidth, zFromMidpoint]` pairs for wall probe collision.
- **Automated car thumbnails (`render-car-thumbs.ts`)**: Bundles a headless Three.js renderer with `esbuild`, serves `public/` on an ephemeral localhost port, renders each car/livery in Playwright Chromium (`--use-angle=metal`, `960×540` transparent canvas), trims & resizes via `sharp` to `480×270` transparent WebP, and recycles pages every `24` skins / browser every `60` shots to cap GPU memory.

---

### 2.2 Gap Analysis: LibreCorsa vs `moyu-threejs` Stage 1

| Capability | LibreCorsa (`scripts/cars/` + `ported-car-model.ts`) | `moyu-threejs` Stage 1 (`ingest-ferrari-glb.mjs` + `carContract.ts`) | Gap & Stage 2/3 Action |
|---|---|---|---|
| **Coordinate Convention** | `+X` left, `+Y` up, `+Z` forward, `minY = 0` | `+X` right (world), `+Y` up, **`-Z` forward**, `minY = 0` | Keep `moyu-threejs` `-Z` forward (matches Three.js camera & Stage 1 Ferrari + `brief.json`), add explicit `--source-forward` auto-rotation in generalized CLI. |
| **Input Sources** | `.kn5`, Sketchfab `.glb`, `.ac`, Blender CAD | Hardcoded `ferrari-raw.glb` only (fails if primitive is not Draco!) | Generalize to accept raw GLB, Draco GLB, Meshopt GLB, or Blender SubD GLB seamlessly. |
| **Wheel Detection & Pivots** | Geometric loose-part & quadrant splitter; writes `wheelCentres`, `tyreRadius`, `tyreHalfWidth` into `extras` | Hardcoded node lookup (`wheel_fl/fr/rl/rr`), hardcoded `radius: 0.358 m` | Measure exact per-wheel radius, width, wheelbase, track, and hub centre at ingest time and emit `.rig.json` + GLB `extras`. |
| **Brake Calipers & Discs** | Calipers stay on non-spinning `BODY` / `HUB_xx`; discs spin with `WHEEL_xx_RIM` | Procedurally generates 6-piston Brembo calipers inside `steerPivot` (`createBremboCaliper`) | Preserve `steerPivot` caliper mounting (supports front steering calipers cleanly!) while also supporting modeled GLB calipers tagged `caliper_*`. |
| **Material Slot Mapping** | Regex cleanup (`ported-car-materials.ts`) + `acFinish` + placeholder channel stripping | `classifyFerrariMesh()` regex tailored to Ferrari 458 node/material names -> `15` `CarMaterialSlotName` slots | Support exact canonical slot names (`slot:bodyPaint` / `mat_bodyPaint`) first, with generalized fallback classifier + `KHR_materials_transmission` stripping. |
| **Triangle Budget & Decimation** | Automated `65K–95K` budget with exterior/cabin split + normal rebuild | None (relies on upstream Ferrari ~85K tris as-is) | Add triangle audit gate + optional Blender decimation hook; Stage 3 SubD generator targets `35K–65K` clean tris natively. |
| **Offline Single-File Packaging** | Hosted R2 + Meshopt WASM decoder + KTX2 transcoder | **100% offline zero-WASM**: Draco decoded at ingest time to raw GLB, inlined as base64 `data:` URI by Vite 8 (`0` network requests over `file://`) | Keep **uncompressed raw GLB (with optional `Uint16` indices & float32 positions)** as default for zero-WASM `file://` single-file showcases; add `--compress meshopt` opt-in for hosted multi-car apps. |
| **Collision Footprint & Rig Validation** | `measure-car-plans.ts` convex hull + `verify-ported-roots.ts` | Ad-hoc bounding box in `carContract.ts` + scene `gates.ts` | Emit 2D convex hull `bodyPlan` + camera anchors + automated `StandardCarRig` validation report directly from `ingest-car-glb.mjs`. |

---

### 2.3 Clean-Room Spec: Generalized `scripts/ingest-car-glb.mjs`

Replace the single-purpose `scripts/ingest-ferrari-glb.mjs` pattern with a reusable, model-agnostic Node CLI (`scripts/ingest-car-glb.mjs`) that turns **any** CC-BY / MIT / Blender SubD vehicle GLB into a verified, `file://`-safe `StandardCarRig` asset bundle.

#### CLI Interface
```bash
node scripts/ingest-car-glb.mjs \
  --in <input.glb> \
  --out <output-normalized.glb> \
  [--manifest <output.rig.json>] \
  [--source-forward auto|-z|+z|+x|-x] \
  [--wheelbase <metres>] \
  [--compress none|meshopt] \
  [--max-tris 95000] \
  [--max-tex 1024] \
  [--strip-textures] \
  [--validate-only]
```

#### 7-Stage Deterministic Ingest Pipeline
1. **Decode & Parse (Zero Runtime WASM Guarantee)**:
   - Detect `KHR_draco_mesh_compression` (decode via bundled Three.js `draco_wasm_wrapper.js` in Node, as proven in Stage 1), `EXT_meshopt_compression` (optional decode via `meshoptimizer` when `--compress none`), or raw uncompressed glTF 2.0 primitives.
   - Strip `KHR_draco_mesh_compression` and `KHR_materials_transmission` (converting glass materials to `alphaMode: "BLEND"` with `alpha = 0.35` so Three.js never spawns surprise transmission render passes).
2. **Coordinate & Scale Canonicalization (`moyu-threejs` Standard Frame)**:
   - Target frame: **metres**, **`-Z` forward**, **`+Y` up**, **`+X` car-right** (left wheels at `-X`, right wheels at `+X`), wheelbase midpoint at `z = 0`, symmetric track centred at `x = 0`, and all four tires resting on **`minY === 0.000 m`**.
   - Auto-detect or apply `--source-forward` rotation (e.g., LibreCorsa/glTF `+Z` forward rotates `Ry(180°)`; Sketchfab `+X` forward rotates `Ry(+90°)`), preserving triangle winding (`det(R) < 0` flips indices) and recomputing unit normals when absent or degenerate.
   - If `--wheelbase <m>` is passed, apply one uniform scale factor `targetWheelbase / measuredWheelbase` before pivot extraction.
3. **Wheel, Steering & Caliper Discovery**:
   - Priority 1 (Explicit contract — Stage 3 Blender generator & normalized assets): match canonical node names `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`, `caliper_fl/fr/rl/rr`, `steering_wheel`, `chassis_body`.
   - Priority 2 (External GLB heuristics): match common naming patterns (`WHEEL_LF/RF/LR/RR`, `3DWheel*`) or split tire/rim meshes by XZ quadrant around the car centreline.
   - Re-center every wheel node's local origin onto its exact measured tire bounding centre `(cx, cy, cz)`, align per-tire `minY` to `0.000 m` (eliminating upstream 2–3 mm tire float), and record exact per-corner `radius`, `halfWidth`, and `hubCenter`.
4. **Semantic Slot Normalization (`CarMaterialSlotName`)**:
   - Map every primitive's material into the canonical 15 slots (`bodyPaint`, `carbonTrim`, `glass`, `rim`, `brakeRotor`, `brakeCaliper`, `tire`, `headlight`, `taillight`, `interiorLeather`, `chrome`, `darkTrim`, `badgeYellow`, `interiorAccent`, `interiorCarpet`) via:
     1. Exact `slot:<name>` or `mat_<name>` prefix (used by Stage 3 Blender generator — 100% deterministic),
     2. Normalized lookup table + fallback regex rules,
     3. Storing the resolved slot name in `material.extras.moyuSlot` so `StandardCarRig` binds in `O(1)` without model-specific `classifyFerrariMesh()` logic!
   - When `--strip-textures` is enabled (recommended for Q3 procedural TSL showcases like `012-hypercar-track-lookdev`), drop unused embedded raster textures to keep single-file HTML bundles under `~1.5–2.5 MB`.
5. **2D Collision Footprint & Camera Anchors**:
   - Slice chassis vertices in `y ∈ [0.10, 0.85] m`, compute a symmetric 2D convex hull simplified to `5 cm` tolerance (`bodyPlan: [halfWidth, z][]`), and derive canonical cameras (`hero`, `chase`, `hood`, `wheel`, `cockpit`) from measured wheelbase, track, roof height, and steering pivot.
6. **Binary Emission (`--compress none` vs `meshopt`)**:
   - Write glTF 2.0 GLB with `extras.moyuCarRig` attached to the root node (and mirrored to `<out>.rig.json`).
   - Keep `POSITION` strictly `FLOAT32` (never quantized) so runtime dimensions, wheel seating, and shader local-space triplanar/cylindrical UVs stay bit-exact in metres.
   - Use `Uint16` indices whenever `vertexCount <= 65535`.
7. **Automated `StandardCarRig` Verification Gate (Exit Code Non-Zero on Failure)**:
   - Checks: `0` residual Draco extensions (when `--compress none`), `|minY| <= 0.001 m`, all 4 wheel nodes present with left/right X symmetry `<= 0.005 m`, front/rear wheelbase in `[1.8, 3.8] m`, `totalTris <= maxTris`, non-empty `bodyPaint` + `tire` + `rim` + `glass` slots, and zero NaN/zero-length normals.

---

## 3. Deep Dive 2 — 500 Hz 6-DOF Vehicle Dynamics & Thermal Tyre Model

### 3.1 Inside LibreCorsa's Vehicle Physics Engine (`src/lib/sim/`)

LibreCorsa's unified rigid-body solver (`src/lib/sim/f12026-car/VehiclePhysics.ts`) powers every class from F1 2026 and LMDh prototypes to GT3 and street cars via purely data-driven configs (`*Config.ts`).

#### A. Fixed-Step Loop, Substepping & Threading
- **Outer step**: `FIXED_DT = 0.002 s` (`500 Hz`). Frame `dt` is accumulated and clamped to `<= 0.1 s` to prevent spiral-of-death stalls.
- **Inner substep**: `SUBSTEPS = 4` (`h = 0.0005 s`, **`2 kHz`**) for suspension springs/dampers, bump rubbers, tyre relaxation lengths, combined-slip forces, drivetrain, aero, and 6-DOF rigid-body integration. AI opponents can run `aiLitePhysics` with `2` substeps, ground probing every 2nd outer step (`4 ms`) projected onto a captured tangent plane on intermediate substeps, and cached rear kinematics.
- **Worker Runtime (`src/lib/sim/runtime/`)**: `sim-worker.ts` wakes every `4 ms` (`SIM_TICK_S`, executing two 2 ms steps), supports lockstep stepping with `Atomics.wait` coasting (`worker-pacer.ts`) for low-jitter Force Feedback wheels, and stops automatically after `250 ms` of page inactivity.

#### B. 6-DOF Rigid-Body & Contact Patch Formulation
- **State**: World-frame `position`, `velocity`, `quaternion`, `angularVelocity`, plus 4 unsprung wheel hubs (`hubY`, `hubVy`, `omega`, `rotationRad`, `slipRatio`, `tanSlipAngle`, `twistRad`).
- **5-Point Enveloping Contact Patch (`ContactPatch.ts`)**: Instead of a brittle 1-ray hub probe that launches cars on kerb seams, queries 5 points (`centre`, `lead/trail` at `±halfLength`, `left/right` at `±halfWidth`), applies a circular unloaded-tyre cam `c = R - sqrt(R² - L²)` and minmod slope limiter (`gentler()`) to produce a smooth enveloped ground height and plane-fit normal.
- **Rotational Dynamics with Wheel Gyroscopes**: Integrates Euler's rigid-body equation in body frame including spinning wheel angular momentum `h = Σ I_w ω_w [cos δ, 0, -sin δ]`:
  `ω̇ = I⁻¹ (τ − ω × (Iω + h))`
  followed by quaternion derivative update `q ← normalize(q + 0.5·h·[ω, 0]·q)`.
- **Optional Chassis Torsion (`stepChassisTwist`)**: Implicitly integrates a reduced-inertia torsional roll mode between front and rear axle structures so chassis stiffness redistributes diagonal load transfer.

#### C. Suspension Kinematics & Virtual-Work Jacking (`suspension-kinematics.ts`)
- Solves 3D double-wishbone (and MacPherson strut) ball-joint kinematics via Rodrigues rotation about chassis pivot axes, outputting exact live:
  - Dynamic camber (`uprightCamberRad`), Ackermann + bump-steer road-wheel angle (`wheelSteerRad`), kingpin inclination (KPI), caster trail, scrub radius, and tie-rod leverage.
  - Progressive pushrod/pullrod rocker motion ratio (`mr`: spring scales by `mr²`, damper by `mr` at shaft velocity `mr·v`).
  - Virtual-work contact-patch & hub slopes (`contactInboardPerBump`, `contactForwardPerBump`, `hubForwardPerBump`) that automatically yield realistic **roll-centre jacking, anti-dive under braking, and anti-squat under throttle** without ad-hoc hack forces.
- **Vertical Force Stack**: Main + coil-bound helper spring (`springForce`), two-stage slow/fast asymmetric bump & rebound dampers (`damperForce`), nonlinear hysteretic bump rubber (`bumpRubberForce`), droop stop, anti-roll bar (`arb * (L - R)`), plus heave and pitch third-element dampers.

#### D. Tyre Force Curves, Relaxation Length & 3-Strip Thermal Model
- **Implicit Relaxation-Length Filtering**: Carcass longitudinal slip `κ` and lateral `tan α` update via unconditionally stable implicit Euler over load-dependent relaxation lengths `σ_x, σ_y`:
  `κ_next = (κ + (h / σ_x) · (ω R_roll − v_x)) / (1 + (h / σ_x) · |v_x|)`
  preventing low-speed division-by-zero blowup (`|v_x| -> 0`) and replicating real tyre build-up lag.
- **Dual Tyre Force Families**:
  1. **Pacejka Magic Formula + Similarity Combined Slip (`tyreSlipCurve`, `combinedSlipForces`)**: `F(s) = sin(C · atan(B · s))` with optional post-peak exponential decay, load sensitivity `μ(Fz) = D0 · (Fz / Fz0)^(lsExp - 1)`, saturating cornering stiffness `Kyα ∝ x(p²+1)/(p²+x²)`, and friction-ellipse vector normalization `(fx, fy) = F(|s|) · (s_x, s_y) / |s|`.
  2. **Fiala / Pacejka Brush Model (`brush-tyre.ts`)**: Partitions the contact patch into elastic adhesion `3u(1−u)²` (anisotropic bristle direction) and sliding `u²(3−2u)` (sliding velocity direction) with C¹-smooth rational post-peak falloff and sliding-speed friction decay.
- **3-Strip Thermal, Flash Heating & WLF Overheating**:
  - Splits the tread into **Inner / Middle / Outer** strips (`computeBandLoadShares`) shifted by camber, inflation pressure crowning, centrifugal growth, and lateral force.
  - Evaluates strip-level load sensitivity `stripLoadGrip` (`μ ∝ (3·sh)^-0.085`), so excessive camber or wrong pressure overloads one shoulder and costs net grip.
  - **Contact-skin flash heating (`tyre-flash-thermal.ts`)**: Adds a low-thermal-mass `~0.2 mm` contact skin (`300 J/K`, `tau ≈ 3.4 s`) that heats rapidly when `combinedSlip > 1.05` (drifts, lockups, wheelspin) and applies a Williams–Landel–Ferry (WLF) viscoelastic grip drop (`8–14%` on slicks, recovering over `3–6 s` of clean rolling).
- **Wet Track & Aquaplaning (`wet-tyres.ts`)**: Combines film lubrication (`wetGrip`: `0.54` slicks vs `0.79` full wets), speed-dependent tread drainage (`clearMm` at `200 km/h`: `0.42 mm` slick / `1.25 mm` inter / `2.65–4.14 mm` wet), hydrodynamic water-wedge drag on the hub, and pneumatic trail collapse on standing water.
- **Aerodynamics (`applyAero`, `applyMapAero`)**: Multi-wing (front wing, rear wing, venturi floor) or 2D bilinear `(frontRideHeight, rearRideHeight)` `CL/CD/balance` maps with Wagner convective aero lag, yaw/roll sensitivity, DRS flap multipliers, and drag-height pitching moment.
- **Kingpin Force Feedback (`steering-torque.ts`)**: Projects all road loads about the inclined kingpin axis (`((P - A) × F) · k + Mz_rack + Mx`), blending a brush pneumatic trail (`rackTrailShare`) so steering goes light *before* front-axle washout, plus elastic-plastic static parking twist (`stepPatchTwist`) and hydraulic power-steering assist bisection.

---

### 3.2 Gap Analysis: LibreCorsa vs `moyu-threejs` Stage 1 `vehiclePhysics.ts`

| Subsystem | LibreCorsa (`VehiclePhysics.ts`) | `moyu-threejs` Stage 1 (`012-.../vehiclePhysics.ts`) | Target for Q1 `VehiclePhysics6DOF.ts` |
|---|---|---|---|
| **Location & Reusability** | Core sim engine (`src/lib/sim/`) | Scene-local (`src/scenes/012-.../vehiclePhysics.ts`), tightly coupled to `RaceCircuitAsset` | **Q1 Pure Runtime (`src/runtime/VehiclePhysics6DOF.ts`)** — scene-agnostic via `GroundSurfaceQuery` interface |
| **Tick Rate & Substeps** | `500 Hz` outer × `4` substeps (`2 kHz`) | `120 Hz` single step (`FIXED_DT = 1/120`), no substeps | Configurable `240–500 Hz` (`default 240 Hz × 2 = 480 Hz` inner; `500 Hz × 2 = 1 kHz` sim mode) |
| **Degrees of Freedom** | Full 6-DOF rigid body (XYZ pos + quaternion + 3D vel/angVel + 4 vertical hubs) | 2D kinematic bicycle (`x, z, heading` on flat `y = 0`); visual pitch/roll/heave faked from `longAccel`/`vLat` | **True 6-DOF rigid body** (`pos`, `quat`, `vel`, `angVel`) + **4 independent wheel hubs** (`compression`, `omega`, `steerRad`) |
| **Suspension & Ground** | 5-point enveloping patch, spring/helper, 2-stage damper, bump stop, ARB, 3D DWB kinematics | Flat `y = 0` plane only; no road elevation, banking, or kerbs | 4-wheel raycast (optional 3-point fore/aft kerb filter) + progressive spring, asymmetric bump/rebound damper, bump stop, front/rear ARB, anti-dive/anti-squat pitch ratio |
| **Tyre Model** | Pacejka MF & Fiala Brush + relaxation length + load sensitivity + 3-strip thermal + WLF flash + wet aquaplaning | Exponential lateral damping (`vLat *= exp(-gripDecay * dt)`) + handbrake scalar | **Simplified Pacejka Magic Formula (MF-5.2)** + combined-slip friction ellipse + load sensitivity (`Fz^lsExp`) + implicit relaxation length + 2-node thermal grip + surface wetness factor |
| **Weight Transfer** | Emergent from 6-DOF CG height, suspension forces & anti-geometry | None (front/rear/left/right grip constant) | **Emergent 6-DOF weight transfer** (braking loads front & unloads rear -> authentic trail-braking oversteer & throttle squat) |
| **Brakes & Drivetrain** | Hydraulic bias + migration, disc thermal, clutch, ramp LSD diff, 6–8 speed gear ratios | Lookup speed curve (`accel = lerp(13.8, 3.2)`), cosmetic gear/RPM from speed | Real engine torque curve + gear/final-drive ratios + limited-slip differential lock + front/rear brake bias + rotor thermal state (drives Q3 `anisotropicBrakeRotor` glow!) |
| **Visual Rig Coupling** | Per-wheel seating + GPU tyre squash + contact shadow + 9 Hz camera micro-shake | Single scalar `wheelSpinRad` shared by all 4 wheels; uniform chassis `pitch/roll/heave` | Per-wheel `spinRad`, `compressionM`, `camberRad`, `steerAngle`, `slipRatio`, `tyreTempC`, `brakeTempC` (backward-compatible with `StandardCarRig.updateKinematics()` + extended `updateWheelRig6DOF()`) |
| **Memory Discipline** | Zero allocations in 2 kHz substep loop | Zero allocations in `stepFixed()`, allocates in `getForwardDir()` default arg | **Strict zero allocations** in `step()` and `substep()` (all scratch `Vector3`/`Quaternion`/`Matrix4`/`Float64Array` pre-allocated on instance) |

---

### 3.3 Clean-Room MIT Specification: Q1 `src/runtime/VehiclePhysics6DOF.ts`

Because vehicle rigid-body dynamics and tyre mechanics are style-agnostic universal physics, `VehiclePhysics6DOF` belongs strictly in **Q1 (`src/runtime/`)** and exports from `src/runtime/index.ts`. Style-specific feel (GT3 precision vs Rally gravel slides vs Initial-D arcade drift) lives strictly in declarative **Q1/Q4 presets** — zero scene paths, zero rendering code, zero Three.js material imports.

#### A. Solver Architecture & Step Flow

```mermaid
flowchart TD
  IN["<b>Frame Entry: step(frameDt, input)</b><br/>Clamp dt &lt;= 0.05 s · Accumulate fixedDt (1/240 or 1/500 s)<br/>Zero heap allocations per call"]
  SUB["<b>Substep Loop (h = fixedDt / substeps)</b><br/>240 Hz × 2 = 480 Hz default · 500 Hz × 2 = 1 kHz sim mode"]
  RAY["<b>1 · 4-Wheel Ground Query &amp; Suspension</b><br/>GroundSurfaceQuery(x, z, probeY) → height, normal, gripMu, wetness<br/>Progressive spring + asym bump/rebound damper + bump stop + F/R ARB"]
  SLIP["<b>2 · Implicit Relaxation-Length Slip</b><br/>Project hub velocity onto steered wheel frame (fw, lw)<br/>κ_t+h = (κ + h/σ_x · (ωR − v_x)) / (1 + h/σ_x · |v_x|)<br/>tanα_t+h = (tanα + h/σ_y · v_y) / (1 + h/σ_y · |v_x|)"]
  PACEJKA["<b>3 · Pacejka Magic Formula &amp; Friction Ellipse</b><br/>Load-sensitive μ(Fz) = μ0 · (Fz / Fz0)^(-λ) · gripThermal · gripWet<br/>Pure curves D·sin(C·atan(B·s − E·(B·s − atan(B·s))))<br/>Combined slip vector scaling inside (Fx/FxMax)² + (Fy/FyMax)² &lt;= 1"]
  AERO["<b>4 · Drivetrain, Brakes &amp; Aero</b><br/>Engine torque LUT × gear ratio → RWD/AWD/FWD + LSD lock<br/>Brake bias (front/rear) + ABS/TC assist hooks<br/>Aero downforce (front/rear split) + quadratic drag at CoP"]
  INT["<b>5 · 6-DOF Rigid-Body Integration</b><br/>Accumulate F and τ = Σ (r_i × F_i) + anti-dive/squat pitch coupling<br/>Semi-implicit Euler vel/pos + body-frame Euler ω̇ = I⁻¹(τ − ω×Iω)<br/>Quaternion q ← normalize(q + 0.5·h·[ω,0]·q) + wheel ω_i update"]
  THERM["<b>6 · Outer-Step Thermal &amp; Telemetry</b><br/>Tyre tread/core temp (slip friction heating − convective cooling)<br/>Brake rotor temp (brake power − airflow cooling)<br/>Write zero-alloc Vehicle6DOFTelemetry + RigPose"]

  IN --> SUB --> RAY --> SLIP --> PACEJKA --> AERO --> INT
  INT -.->|"Next substep"| SUB
  INT --> THERM
```

#### B. Exact Clean-Room TypeScript Interfaces

```ts
// Proposed Q1 module: src/runtime/VehiclePhysics6DOF.ts (clean-room MIT)
import * as THREE from 'three';

export type DriveLayout = 'rwd' | 'awd' | 'fwd';
export type HandlingPresetId = 'gt3Track' | 'supercarRoad' | 'rallyGritty' | 'arcadeAnime';

/** Scene-agnostic ground & surface query (implemented by raceCircuit, terrain, or flat plane). */
export interface GroundSurfaceHit {
  height: number;
  nx: number;
  ny: number;
  nz: number;
  /** Surface friction multiplier (e.g. 1.0 dry tarmac, 0.72 kerb, 0.58 gravel, 0.45 grass). */
  surfaceMu: number;
  /** Standing water / wetness factor in [0, 1] (0 = dry, 1 = flooded). */
  wetness: number;
  /** Rolling resistance coefficient (e.g. 0.015 tarmac, 0.08 gravel). */
  rollingResistance: number;
}

export interface GroundSurfaceQuery {
  /** Write ground hit under world (x, z) starting from probeY into `out`. Returns false if airborne. */
  query(x: number, z: number, probeY: number, out: GroundSurfaceHit): boolean;
  /** Optional lateral/barrier boundary clamp (e.g. circuit SAFER wall or terrain bounds). */
  resolveBarrierContact?(pos: THREE.Vector3, vel: THREE.Vector3, halfWidth: number, halfLength: number): boolean;
}

export interface VehicleControlInput {
  throttle: number;   // [0, 1]
  brake: number;      // [0, 1]
  steer: number;      // [-1, +1] (+1 = steer left toward -X in moyu -Z forward frame)
  handbrake: number;  // [0, 1]
  gearShift?: -1 | 0 | 1;
}

export interface PacejkaAxleSpec {
  readonly B: number;            // Stiffness factor (e.g. 10.5 GT3, 8.2 street, 6.0 rally)
  readonly C: number;            // Shape factor (e.g. 1.55 lateral, 1.65 longitudinal)
  readonly E: number;            // Curvature factor (e.g. -0.35 progressive, +0.20 sharp)
  readonly peakMuX: number;      // Nominal longitudinal peak μ at fzNominalN
  readonly peakMuY: number;      // Nominal lateral peak μ at fzNominalN
  readonly fzNominalN: number;   // Reference vertical load per wheel (N)
  readonly loadSensitivity: number; // λ in μ(Fz) = μ0 * clamp(Fz/Fz0, 0.1, 2.5)^(-λ), ~0.07–0.11
  readonly relaxationX: number;  // Longitudinal carcass relaxation length (m), ~0.12–0.22
  readonly relaxationY: number;  // Lateral carcass relaxation length (m), ~0.25–0.45
  readonly optTempC: [number, number]; // Optimal tread temperature window [lo, hi] °C
  readonly wetGripFactor: number; // Grip multiplier at wetness = 1.0 (e.g. 0.58 slick, 0.78 road/rally)
}

export interface AxleSuspensionSpec {
  readonly restLengthM: number;       // Unloaded strut length (m)
  readonly maxTravelM: number;        // Total bump travel before hard stop (m)
  readonly springRateNm: number;      // Wheel rate (N/m)
  readonly bumpDamperNsM: number;     // Compression damping (N·s/m)
  readonly reboundDamperNsM: number;  // Extension damping (N·s/m, typically 1.4–2.0× bump)
  readonly bumpStopRateNm: number;    // Progressive elastomer stop rate (N/m)
  readonly arbStiffnessNm: number;    // Anti-roll bar roll wheel rate (N/m)
  readonly staticCamberRad: number;   // Negative = top leaned inward
  readonly antiPitchRatio: number;    // Anti-dive (front) / anti-squat (rear) fraction [0..0.4]
  readonly wheelRadiusM: number;
  readonly wheelInertiaKgM2: number;
}

export interface VehiclePhysicsConfig {
  readonly id: HandlingPresetId;
  readonly fixedHz: number;           // Default 240 (or 500 for hardcore sim)
  readonly substeps: number;          // Default 2 (480 Hz or 1000 Hz inner loop)
  readonly massKg: number;
  readonly inertiaBody: [number, number, number]; // [Ixx pitch, Iyy yaw, Izz roll] kg·m²
  readonly cgHeightM: number;
  readonly wheelbaseM: number;
  readonly frontWeightShare: number;  // e.g. 0.43 mid-engine supercar, 0.50 GT3
  readonly trackFrontM: number;
  readonly trackRearM: number;
  readonly maxSteerRad: number;
  readonly speedSteerFadeMs: number;
  readonly driveLayout: DriveLayout;
  readonly awdFrontSplit?: number;
  readonly lsdLockRatio: number;      // [0, 1] limited-slip differential coupling
  readonly peakTorqueNm: number;
  readonly idleRpm: number;
  readonly redlineRpm: number;
  readonly gearRatios: readonly number[]; // 1st..6th
  readonly finalDrive: number;
  readonly maxBrakeTorqueNm: number;
  readonly brakeBiasFront: number;    // e.g. 0.60–0.65
  readonly absEnabled: boolean;
  readonly tcEnabled: boolean;
  readonly driftYawAssist: number;    // 0.0 GT3/Supercar, 0.15 Rally, 0.35 Anime
  readonly aeroCdA: number;           // Drag area m²
  readonly aeroClAFront: number;      // Front downforce area m²
  readonly aeroClARear: number;       // Rear downforce area m²
  readonly frontSuspension: AxleSuspensionSpec;
  readonly rearSuspension: AxleSuspensionSpec;
  readonly frontTyre: PacejkaAxleSpec;
  readonly rearTyre: PacejkaAxleSpec;
}
```

#### C. Four Orthogonal Handling Presets Mapped to `moyu-threejs` Style Profiles

| Preset ID | Aligned Q4 Style Profile | Core Tuning Philosophy | Key Parameters |
|---|---|---|---|
| **`gt3Track`** | `photoreal-cinematic` (`daylightGp`) | High aero downforce, crisp turn-in, narrow thermal slick window, realistic ABS/TC | `mass: 1320 kg`, `μY: 1.72`, `B: 10.8`, `aeroClA: 1.55 m²`, `optTemp: [72, 92] °C`, `driftYawAssist: 0.0`, `fixedHz: 500` |
| **`supercarRoad`** | `photoreal-cinematic` (`wetNeon`) | Mid-engine Ferrari 458 feel: progressive Michelin/Pirelli breakaway, playful throttle oversteer, wet-puddle modulation | `mass: 1485 kg`, `μY: 1.32`, `B: 8.6`, `aeroClA: 0.52 m²`, `optTemp: [55, 85] °C`, `frontWeightShare: 0.42`, `brakeBias: 0.62` |
| **`rallyGritty`** | `photoreal-gritty` (`grittyRally`) | Long-travel plush suspension, AWD traction, loose gravel slip angles (`12°–22°`), strong Scandinavian-flick rotation | `mass: 1290 kg`, `drive: awd (0.45)`, `maxTravel: 0.24 m`, `μY: 1.05`, `B: 6.2`, `driftYawAssist: 0.15`, `wetGrip: 0.82` |
| **`arcadeAnime`** | `anime-painterly` (`animeCel`) | Initial-D high-slip controllable counter-steer drifts, exaggerated pitch/roll drama, forgiving post-peak plateau | `mass: 1180 kg`, `μY: 1.24`, `B: 7.4`, `E: -0.65`, `driftYawAssist: 0.35`, `tcEnabled: false`, high smoke/slip trigger |

#### D. Connecting Q1 Physics Outputs to Q3 Shaders & `StandardCarRig`
- **Rig kinematics**: Extend `StandardCarRig` with an optional per-wheel `updateSuspension6DOF(wheels[4])` hook (moving each `mount.position.y` by live hub travel, tilting `steerPivot.rotation.z` by dynamic camber, and spinning each `spinHub.rotation.x` by its independent `wheel.rotationRad` so locked front wheels stop spinning under heavy braking while rears keep turning!). Existing `updateKinematics()` remains supported for simple callers.
- **Live Q3 Shader Uniforms** (zero shader recompiles!):
  - `wheel.brakeTempC` (`200–900 °C`) -> drives emissive orange-cherry rotor glow on Q3 `anisotropicBrakeRotor`.
  - `wheel.surfaceTempC` & `wheel.combinedSlip` -> drives drift smoke emission rate + Q3 `rubberTreadWear` wet/scrubbed shoulder wear uniforms.
  - `telemetry.longG` / `telemetry.latG` -> drives dynamic chase-camera spring lag & subtle cockpit suspension shake (inspired by LibreCorsa's `CockpitMicroShake`, implemented cleanly as a 2nd-order damped oscillator).

---

## 4. Deep Dive 3 — Stage 3 Bridge: Headless Blender SubD Supercar Generator Spec

### 4.1 Local Blender Readiness Report (Verified on This Host)

| Check | Exact Local Result |
|---|---|
| `which blender` | **Not found** |
| `/Applications/Blender.app/Contents/MacOS/Blender` | **Missing** (also checked `~/Applications/`, Steam `Blender.app`, and `/opt/homebrew/bin/blender` — all absent) |
| Homebrew (`brew`) | **Installed**: `/opt/homebrew/bin/brew` (`Homebrew 7.0.19`) |
| Available Homebrew Cask | **`blender` (`5.3.0`)** — requires macOS `>= 13`, installs `/Applications/Blender.app` |
| Companion Local Tools | `/opt/homebrew/bin/python3`, `/Users/moyu/.local/bin/uv`, `/opt/homebrew/bin/node` — all **present** |
| **Prerequisite Action for Stage 3** | Run `brew install --cask blender` in an unrestricted terminal, then verify with `/Applications/Blender.app/Contents/MacOS/Blender --background --python-expr "import sys, bpy; print(bpy.app.version_string, sys.version)"` |

*(No software was installed during Stage 2.)*

---

### 4.2 Stage 3 Supercar Spec (`tools/blender-car-gen/generate_supercar.py`)

Stage 3 will author a deterministic, headless Blender (`bpy` + `bmesh`) **Class-A Catmull-Clark SubD Mid-Engine Supercar Generator** that outputs a 100% original, MIT-licensed, `ferrari`-grade drop-in GLB conforming out-of-the-box to `StandardCarRig` and all four Q3 style modes (`wetNeon`, `daylightGp`, `grittyRally`, `animeCel`).

#### A. Target Proportions & Hardpoints (Metres, `-Z` Forward, `+Y` Up, `minY === 0.000 m`)

| Dimension | Value (m) | Rationale & Alignment |
|---|---:|---|
| **Overall Length (`L`)** | `4.560` (`z ∈ [-2.280, +2.280]`) | Matches mid-engine V8 Italian supercar stance (Ferrari 458/296 / McLaren 750S class) |
| **Overall Width (`W`)** | `1.960` (`x ∈ [-0.980, +0.980]`) | Wide rear haunches (`1.96 m`) tapering to `1.88 m` front fenders for muscular Coke-bottle planform |
| **Roof Height (`H`)** | `1.205` (`y ∈ [0.000, +1.205]`) | Low teardrop greenhouse (`H / W ≈ 0.615`) with swept `26°` A-pillars and flying buttresses |
| **Wheelbase** | `2.660` (`z_F = -1.260`, `z_R = +1.400`) | Authentic slight rear-mid bias (`43/57` static weight distribution) |
| **Front / Rear Track** | `1.670` (`x = ±0.835`) / `1.640` (`x = ±0.820`) | Flush wheel-arch fitment with `18 mm` fender lip tuck |
| **Front / Rear Tire Radius** | `0.345` / `0.358` | Staggered supercar fitment (`245/35R20` front, `305/30R20` rear) resting at exact `minY = 0.000 m` |
| **Front / Rear Tire Width** | `0.245` / `0.305` | `halfWidth_F = 0.1225 m`, `halfWidth_R = 0.1525 m` |
| **Ground Clearance (Splitter / Floor)** | `0.115` front splitter, `0.125` flat underfloor | Clean air gap for underbody contact shadow + wet tarmac planar reflections |
| **Front / Rear Overhang** | `1.020` / `0.880` | Balanced supercar nose dive & rear diffuser tunnel exit |

#### B. Exact Node Hierarchy (Drop-In `StandardCarRig` Contract)

```text
CAR_ROOT                          (glTF extras.moyuCarRig: wheelCentres, tyreRadius, tyreHalfWidth, wheelbaseM, trackWidthM, bodyPlan, cameras)
├── chassis_body                  (sprung chassis group; origin [0, 0, 0])
│   ├── body_shell                [mat_bodyPaint]      Class-A SubD hood, fenders, doors, roof, rear deck, mirrors
│   ├── aero_carbon               [mat_carbonTrim]     Front splitter, side skirts, side air intakes, rear diffuser fins, engine louvers
│   ├── canopy_glass              [mat_glass]          Windshield, side windows, louvered rear engine bay glass (single-sided, outward normals)
│   ├── dark_vents_grilles        [mat_darkTrim]       Front radiator mesh recesses, wiper blades, window seals, wheel-well liners
│   ├── headlight_lenses          [mat_headlight]      Recessed DRL blade + projector housings (-Z)
│   ├── taillight_rings           [mat_taillight]      Sculpted dual twin-ring LED housings + 3rd brake bar (+Z)
│   ├── exhaust_emblems           [mat_chrome]         Triple centre titanium exhaust tips, fuel cap, lug bolts, intake bezels
│   ├── crest_badges              [mat_badgeYellow]    Nose & fender shield emblems
│   ├── cockpit_tub               [mat_interiorLeather] Dashboard cowl, bucket seats, door cards, centre console
│   ├── cockpit_stitch_trim       [mat_interiorAccent] Bolster piping, dash accent strip, paddle shifters
│   └── cockpit_floor             [mat_interiorCarpet] Footwell tub
├── steering_wheel                (origin at hub pivot [-0.365, 0.745, -0.340], local -Z along column toward nose)
│   ├── steer_rim                 [mat_interiorLeather] Flat-bottom motorsport wheel rim + shift paddles
│   └── steer_hub_trim            [mat_carbonTrim]     Centre spoke plate + LED shift bar [mat_taillight]
├── wheel_fl                      (hub pivot at [-0.835, 0.345, -1.260], local geometry centred at [0,0,0])
│   ├── wheel_fl_rim              [mat_rim]            Split 5-Y forged spoke rim + centre cap [mat_badgeYellow] + lugs [mat_chrome]
│   ├── wheel_fl_tire             [mat_tire]           Single-primitive profiled carcass + sidewall shoulder bevels (ready for cylindrical UVs)
│   └── wheel_fl_rotor            [mat_brakeRotor]     Cross-drilled ventilated disc (`r = 0.198 m`, aligned in local YZ plane for Q3 `anisotropicBrakeRotor`)
├── wheel_fr / wheel_rl / wheel_rr  (same 3-child structure at exact symmetric hub centres)
└── caliper_fl / caliper_fr / caliper_rl / caliper_rr  (non-spinning 6-piston front / 4-piston rear monobloc housings at hub coords; bound into `steerPivot` by `StandardCarRig`)
    ├── caliper_<id>_body         [mat_brakeCaliper]
    └── caliper_<id>_pins         [mat_chrome]
```

> **Note on Blender Z-Up -> glTF Y-Up Export**: Author in Blender coordinates with car nose along **`+Y`** (`-Z` in glTF after `export_yup=True`), car right along **`+X`**, and up along **`+Z`** (`+Y` in glTF). Verify with `scripts/ingest-car-glb.mjs --validate-only` so exported front wheels sit at `z = -1.260 m` and rear wheels at `z = +1.400 m` with `0` runtime rotation patches!

#### C. Canonical Material Slot Table (Zero Regex Guesswork)

Every Blender material is named `mat_<CarMaterialSlotName>` and sets `mat["moyuSlot"] = "<CarMaterialSlotName>"` (exported via glTF extras), matching `CarMaterialSlots` in [`src/assets/hypercar12r/carContract.ts`](../src/assets/hypercar12r/carContract.ts) 1-to-1:

| Blender Material Name | `CarMaterialSlotName` | Default Base PBR (Preview / R2) | Bound Q3 TSL Operator (`wetNeon` / `daylightGp`) |
|---|---|---|---|
| `mat_bodyPaint` | `bodyPaint` | Rosso `#c80e16`, metallic `0.5`, rough `0.2`, coat `1.0` | `automotiveMetallicFlake` (5 live swatches + flop + orange-peel) |
| `mat_carbonTrim` | `carbonTrim` | `#121418`, rough `0.26`, coat `0.95` | `carbonFiberWeave` (2×2 diagonal twill triplanar) |
| `mat_glass` | `glass` | `#16202a`, `BLEND`, alpha `0.38`, rough `0.06` | Tinted Fresnel clearcoat glass (zero `KHR_materials_transmission`) |
| `mat_rim` | `rim` | `#bfc7d2`, metallic `0.90`, rough `0.18` | Forged brushed alloy |
| `mat_brakeRotor` | `brakeRotor` | `#9da4ad`, metallic `0.62`, rough `0.32` | `anisotropicBrakeRotor` (local YZ polar cross-drilled disc + heat glow) |
| `mat_brakeCaliper` | `brakeCaliper` | `#eab308`, metallic `0.25`, rough `0.24`, coat `0.8` | Painted Brembo monobloc lacquer |
| `mat_tire` | `tire` | `#1b1d21`, metallic `0.0`, rough `0.78` | `rubberTreadWear` (local cylindrical `atan(z,y)` × `x` rain channels) |
| `mat_headlight` | `headlight` | Emissive cool white `#e6f3ff` | Selective bloom DRL + projector lens |
| `mat_taillight` | `taillight` | Emissive crimson `#ff1b24` | Dynamic `brakeFlareUniform` reactive LED ring |
| `mat_interiorLeather` | `interiorLeather` | `#1a1b1f`, rough `0.68` | Matte perforated Alcantara/leather |
| `mat_chrome` / `mat_darkTrim` / `mat_badgeYellow` / `mat_interiorAccent` / `mat_interiorCarpet` | Optional 5 slots | Clean fallback PBR values | Direct 1-to-1 binding in `applyMaterialPack()` |

#### D. Class-A SubD Reflection Craft, Seams & UV Layout

To guarantee **zebra-stripe smooth Class-A automotive reflections** (avoiding faceted blobs or pinched Subdivision poles on hoods and fenders):
1. **Control-Cage Discipline (`bmesh` Quad Flow)**:
   - Model the right half (`x >= 0`) as a pure-quad cage following primary curvature lines: nose intake crest -> hood character crease -> A-pillar beltline -> flared rear haunch -> Kammback tail -> diffuser arch, then apply `MIRROR` (`use_clip=True`, `merge_threshold=1e-4`) along `X`.
   - Maintain **3-loop wheel arch rings** concentric with each wheel centre `(±0.835, 0.345, -1.260)` and `(±0.820, 0.358, +1.400)` so SubD never pinches around circular cutouts.
   - Use **edge crease weights (`0.55–0.85`)** or support bevel loops (`2` segments, `8–12 mm` radius) along character creases, hood shutlines, door gaps, and fender vents — never sharp 90° edges without bevels.
   - Model real **recessed panel shutlines** (`3–4 mm` inset dark seam backing on doors, hood, engine deck, fuel filler) so specular highlights break crisply across panel boundaries.
2. **Smooth Normals & Anti-Artifact Export**:
   - Apply `SUBSURF` (`levels=2`, `render_levels=2`, Catmull-Clark) -> `WEIGHTED_NORMAL` (`keep_sharp=True`) so large gently curved panels stay flat-reflection pure while small chamfered bezels carry the bend.
   - Mark sharp edges at `>= 38°` (`set_sharp_from_angle`) on mechanical/aero parts only; keep `body_shell` 100% smooth-shaded with weighted normals.
   - Verify outward winding on every manifold shell (`bmesh.ops.recalc_face_normals`).
3. **Dual-Purpose UV Layout**:
   - **`TEXCOORD_0` (Livery & Decal UV)**: Clean seam-cut unwrap of `body_shell` (planar top projection for hood/roof/deck + left/right flank projections with zero overlap, `2%` island padding) so future racing stripes, numbers, or custom liveries map distortion-free.
   - **Object-Local Metric Coordinates**: Keep `body_shell`, `aero_carbon`, `wheel_*_tire`, and `wheel_*_rotor` transforms applied (`scale = [1,1,1]`) with exact local origins so our Q3 triplanar `automotiveMetallicFlake` / `carbonFiberWeave`, cylindrical `rubberTreadWear` (`atan(P.z, P.y)` around axle `X`), and polar `anisotropicBrakeRotor` (`vec2(P.y, P.z)`) align automatically with zero UV stretch!

#### E. Polygon Budget Breakdown (`35K–65K` Clean Quad-Derived Triangles)

| Sub-Assembly | Target Tris | Budget Share | Notes |
|---|---:|---:|---|
| `body_shell` (Class-A SubD L2) | `22,000 – 28,000` | ~48% | Highest density on hood, fender arches, beltline, rear haunches, mirrors |
| `aero_carbon` + `dark_vents_grilles` | `6,000 – 9,000` | ~15% | Splitter, side scoops, diffuser strakes, rear wing/deck louvers, underfloor |
| `canopy_glass` + `headlight/taillight` + `chrome/badges` | `3,500 – 5,500` | ~9% | Smooth curved canopy, multi-element recessed lamps, triple exhaust tips |
| `cockpit_*` + `steering_wheel` | `4,500 – 7,500` | ~11% | Readable through tinted glass + hood/cockpit camera views |
| `4 × (wheel_rim + tire + rotor + caliper)` | `9,000 – 14,000` | ~17% | ~2.2K–3.5K/corner (single-primitive tire `~1,100 tris`, forged Y-spoke rim `~1,200 tris`, rotor + caliper `~700 tris`) |
| **Total Car Rig** | **`45,000 – 64,000`** | **100%** | Well below 85K Stage 1 Ferrari & LibreCorsa's 65K–95K ceiling; sustains 100+ FPS Retina 2.0× WebGPU |

#### F. Stage 3 Headless CLI Workflow

```bash
# 1. Generate original MIT Class-A SubD supercar GLB headlessly in Blender
/Applications/Blender.app/Contents/MacOS/Blender \
  --background --factory-startup \
  --python tools/blender-car-gen/generate_supercar.py -- \
  --preset italian-v8-mid \
  --subdiv 2 \
  --out src/assets/hypercar12r/models/moyu-supercar-raw.glb

# 2. Normalize, ground (minY=0), compute bodyPlan/extras & verify StandardCarRig gate
node scripts/ingest-car-glb.mjs \
  --in src/assets/hypercar12r/models/moyu-supercar-raw.glb \
  --out src/assets/hypercar12r/models/moyu-supercar-normalized.glb \
  --manifest src/assets/hypercar12r/models/moyu-supercar.rig.json \
  --compress none \
  --strip-textures \
  --max-tris 65000

# 3. Drop into 012-hypercar-track-lookdev (or new 013 scene) & verify WebGPU + WebGL2 file:// gates
npm run typecheck && npm run verify:skills && npm run build:showcase:hypercar-track-lookdev
```

---

## 5. Recommended Stage 3 Execution Sequence

1. **Install Blender (`brew install --cask blender`)** and confirm `bpy` headless execution (`Blender 5.3.0`).
2. **Implement `scripts/ingest-car-glb.mjs`** (generalized clean-room successor to `scripts/ingest-ferrari-glb.mjs`) and verify bit-clean round-trip on existing `ferrari-raw.glb` first so zero regressions enter Stage 1.
3. **Implement Q1 `src/runtime/VehiclePhysics6DOF.ts`** with unit-level physics invariants (frame-rate independence across `30/60/144 Hz`, weight transfer under 1.5 g braking, Pacejka peak slip & friction-ellipse clamp, zero allocations per substep) and wire it into `012-hypercar-track-lookdev` with live `gt3Track` / `supercarRoad` / `rallyGritty` / `arcadeAnime` preset switching synced to the 4 visual style modes.
4. **Build `tools/blender-car-gen/generate_supercar.py`** following Section 4.2, run through `scripts/ingest-car-glb.mjs`, and verify Class-A reflection highlights + `closeup-wheel.png` + `compare-ref-vs-3d.png` through the standard R1–R7 showcase pipeline on both WebGPU and WebGL2 (`Native Retina 2.0×`).
