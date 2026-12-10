# `008-wukong-tiger-blood-pool` — R7 Final Gate Report & Dual-Backend Benchmark

**Scene**: 黄风岭 · 卧虎寺巨佛血池 (*Black Myth: Wukong — Yellow Wind Ridge · Crouching Tiger Temple Blood Pool*)  
**Style Profile**: `photoreal-ornate` (`src/design-system/styles/photoreal-ornate.json`) + `src/design-system/wukong-tiger.json`  
**New Q3 Biome Operator**: `src/styles/photoreal-ornate/ops/windErodedSandstone.ts` (`windErodedSandstone` — stratified horizontal sedimentary sandstone layers, wind-carved flutes, fine ochre sand accumulation on ledges, micro-mineral grit, packed into 4–5 hardware 3D `VolumeNoiseLUT` fetches)  
**Deliverable**: `dist-showcase/wukong-tiger-blood-pool-7r.html` (`1.05 MB`, zero external network requests, zero console/page/shader errors or warnings)

---

## 1. Gate 0 Multi-Angle Reference Pack & Visual Fidelity

All 4 official 1080p/4K references were visually inspected via `read_file` prior to R1 and registered in `src/scenes/008-wukong-tiger-blood-pool/brief.json`:
1. `steam_1.jpg` (Primary Hero: blood pool mirror ripples, colossal headless seated Buddha, golden chest altar, central stairway, waterline votive figurines, left guardian tiger plinth, gnarled leafless left tree, right standing Bodhisattva & lacy cliff tree, backlit sandstone cliffs)
2. `blood_pool_4k.jpg` (4K closeup: chipped sandstone steps descending into dark crimson blood pool, waterline capillary blood-wicking, ochre sand pockets, woven wine jars)
3. `temple_wide.jpg` (Stratified ochre sandstone canyon geology, distant multi-tiered stone pagoda silhouettes, sunlit desert haze)
4. `scene_crouching_tiger.jpg` (Sun-drenched ochre sand, dry canyon grass tufts, warm sunlit dust motes, deep shadow contrast)

- **Side-by-side reference comparison**: `src/scenes/008-wukong-tiger-blood-pool/r7/renders/compare-ref-vs-3d.png`
- **Full R1 → R7 visual evolution**: `src/scenes/008-wukong-tiger-blood-pool/r7/renders/evolution-r1-r7.png`

---

## 2. Round-by-Round Machine Gates (`R1` → `R7`)

| Round | Stage | Gate Result | Key Measured Evidence (WebGPU) |
|---|---|---|---|
| **R1** | Whitebox & Scale | **5/5 PASS** | Inventory `16/16` (`100%`), `maxFlush |dy| <= 0.02 m`, `0` near-lens occluders, `0%` void rays, unobstructed focal sightline |
| **R2** | Silhouette Blockout | **5/5 PASS** | 16 modular L2 landmarks under `src/assets/wukongTiger/`, monolithic sculpted headless Buddha, outward-wound Bishop-frame draped folds & gnarled skeletal desert trees |
| **R3** | Neutral Clay Lighting | **5/5 PASS** | `#9a9a9a` neutral clay, Preetham desert `SkyMesh` → PMREM IBL (`envIntensity = 0.15`), single-bake `StaticShadowBaker` (`4096²`), `luma = 0.4884`, `nb = 0.0013` |
| **R4** | Material LookDev Lab | **PASS (0 errors/warns)** | `15/15` `wukongTiger/*` TSL recipes backed by Q1 `VolumeNoiseLUT` + Q3 `windErodedSandstone` / `microMineralGrit` / `creviceCavityMask` / `antiqueBronzePatina` / `organicGrainStretch`, `0` normal overwrites |
| **R5** | Material Integration & Pool | **8/8 PASS** | 100% PBR recipe binding, CPU `bakeOcc` skirts, `DirtyPlanarReflector` crimson blood mirror (`receiverDrawsInPass = 0`), `luma = 0.2690`, `clip = 0.0200` |
| **R6** | Dressing, Dust Haze & Post | **10/10 PASS** | `228` grounded instanced dressing elements (`106` dry grass tufts, `116` sandstone pebbles, `6` fallen slabs), height/aerial dust fog, depth-faded dust haze & motes, `0` additive light-cone hacks, single-MRT `AdaptivePostStack`, `luma = 0.2671`, `nb = 0.0000`, `clip = 0.0181` |
| **R7** | 60 FPS Proxy & Deliverable | **11/11 PASS + `file://` 4/4 PASS** | Lossless `StaticMergeProxy` (`29 → 20` static drawables, `110,674 === 110,674` source/proxy tris), `49` total draw calls / `0.13M` tris, pixel parity `mean |ΔRGB| = 0.0004` (WebGPU) / `0.0021` (WebGL2) |

---

## 3. Standalone `file://` Dual-Backend × Dual-Resolution Benchmark (`scripts/verify-showcase.ts`)

Verified directly over `file://` in headless Playwright Chromium (`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), **Cinematic Post + Half-Res GTAO + Selective Emissive Bloom + SMAA + Blood Mirror ON**, **Native Retina `2.0×` default**, **Zero Detail Loss**:

### A. Static Parity & Uncontended Native Retina Benchmark (`--no-hud --static --no-interact`)

| Backend | Resolution / Backing Buffer | Load | Steady FPS | Draws / Tris | Ext Net | Errors / Warnings | Pixel Parity vs `r7/renders/hero.png` |
|---|---|---:|---:|---:|---:|---:|---|
| **WebGPU** | `1280×720 @ 1×` (`1280×720`) | `3082 ms` | **98–257 FPS** | `49 / 0.13M` | `0` | `0 / 0` | `mean \|ΔRGB\| = 0.0004` (`p95 = 0.0000`) **PASS** |
| **WebGPU** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `539 ms` | **81 FPS** | `49 / 0.13M` | `0` | `0 / 0` | Native 16:10 Retina (`2880×1800`) |
| **WebGL2** | `1280×720 @ 1×` (`1280×720`) | `8376 ms` | **304 FPS** | `49 / 0.13M` | `0` | `0 / 0` | `mean \|ΔRGB\| = 0.0021` (`p95 = 0.0078`) **PASS** |
| **WebGL2** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `784 ms` | **81 FPS** | `49 / 0.13M` | `0` | `0 / 0` | Native 16:10 Retina (`2880×1800`) |

### B. Full Interactive Verification Suite (`npx tsx scripts/verify-showcase.ts --html dist-showcase/wukong-tiger-blood-pool-7r.html`)

| Backend | Resolution / Backing Buffer | Load | Steady FPS *(shared host GPU)* | Draws / Tris | Ext Net | Errors / Warnings | Interactive Proof | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` | `813 ms` | `96 FPS` | `49 / 0.13M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | `1440×900 @ 2×` (`2880×1800`) | `1028 ms` | `42 FPS` *(81 FPS uncontended)* | `49 / 0.13M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` | `1268 ms` | `68 FPS` | `49 / 0.13M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | `1440×900 @ 2×` (`2880×1800`) | `756 ms` | `54 FPS` *(81 FPS uncontended)* | `49 / 0.13M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |

---

## 4. Honest Step 06 Visual Self-Critique & Craft Evolution

### Critical Defects Caught & Resolved During Step 06 Iterations
1. **PMREM Preetham Overexposure (`luma = 0.77` → `0.2671`)**: Initial `SkyMesh` at `24°` elevation flooded IBL diffuse light (`envIntensity = 0.82`) and washed out sandstone to chalk. Calibrating `envIntensity = 0.15`, `turbidity = 19.5`, `rayleigh = 0.45`, and raking key sunlight restored authentic dark-mythic contrast (`0.2671` mean luma, `0%` near-black).
2. **Buddha Silhouette & Inside-Out Loft Winding**: First-pass Buddha used paired sphere torso lobes and inverted `buildLoftedTube` winding. Rebuilt into a unified sculpted pyramidal carved stone monolith with Bishop parallel-transport outward-wound robe drapery and removed a buried stair-foundation box that had obscured the 16 upper carved steps.
3. **Blood-Pool Mirror Double-Specular Glare**: Setting `specularIntensity: 0.06` on `wukongTiger/blood-pool-water` and applying soft HDR compression to `DirtyPlanarReflector` samples eliminated white PMREM sky glare on the right pool surface, yielding deep dark-crimson mirror reflections across the full foreground.
4. **Q3 Shader & Per-Pixel Light Optimization (`45 → 81 FPS` WebGL2 Retina)**: Packed `windErodedSandstone` from 12 → 4–5 RGBA 3D `VolumeNoiseLUT` fetches and consolidated 7 → 3 per-pixel point lights with zero visual regression (`mean |ΔRGB| = 0.0004`).

### Remaining Honest Weaknesses (Recorded in `r7/score.json`)
- **Guardian Tiger Sculpture Detail**: The flanking left/right guardian tiger-lion statues read clearly in medium/wide shots, but close inspection reveals blocky angular snout facets compared to high-poly ZBrush game sculpts.
- **Colossal Buddha Fine Relief Ornamentation**: The monolithic draped folds and glowing recessed chest shrine match `steam_1.jpg`'s silhouette and mood strongly, though micro-carved Buddhist necklace beads and damaged cloth-hem filigree would push closeup fidelity even higher.
- **Blood-Dusk Dark Floor**: In `Blood Dusk` mood (`luma = 0.0824`), the far-left shadows drop close to dark silhouette by design; adding a subtle warm brazier fill bounce on the far-left bank would lift left-flank readability slightly in Dusk mode.
