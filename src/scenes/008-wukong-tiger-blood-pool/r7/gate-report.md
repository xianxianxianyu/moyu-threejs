# `008-wukong-tiger-blood-pool` — R7 Final Gate Report & Dual-Backend Benchmark (Post Anti-Clay Sculpt Pass)

**Scene**: 黄风岭 · 卧虎寺巨佛血池 (*Black Myth: Wukong — Yellow Wind Ridge · Crouching Tiger Temple Blood Pool*)  
**Style Profile**: `photoreal-ornate` (`src/design-system/styles/photoreal-ornate.json`) + `src/design-system/wukong-tiger.json`  
**New Q3 Biome Operator**: `src/styles/photoreal-ornate/ops/windErodedSandstone.ts` (`windErodedSandstone` — stratified horizontal sedimentary sandstone layers, wind-carved flutes, crisp chiseled stone pitting, fractured edge cracks, fine ochre sand accumulation on ledges, packed into 4–5 hardware 3D `VolumeNoiseLUT` fetches)  
**Deliverable**: `dist-showcase/wukong-tiger-blood-pool-7r.html` (`1.05 MB`, zero external network requests, zero console/page/shader errors or warnings)

---

## 1. Surgical Anti-Clay Sculpt & Weathered Stone Craft Pass Highlights

1. **Guardian Tiger / Lion Temple Statues (`src/assets/wukongTiger/votiveStatues.ts`)**: Replaced primitive cube heads with organic chiseled roaring feline skulls (`IcosahedronGeometry` detail 3 + ridged rock displacement), overhanging furrowed brows, deep eye sockets, open roaring jaws, 14 carved spiral temple mane curls + nape mane cape, crouched muscular feline haunches, and planted forelegs with 3-toed clawed stone paws.
2. **Colossal Headless Buddha & Seated Meditation Inner Idol (`src/assets/wukongTiger/colossalBuddha.ts`)**: Upgraded the monolithic seated Buddha with sharp terraced sawtooth sandstone robe pleats, 6 layered flat-chiseled overlapping stone drapery cascades per flank, carved Buddhist mala/necklace beads across the collar arch, and jagged fractured neck-break slabs; replaced the smooth cylindrical inner idol with a multi-part carved sandstone seated meditation Bodhisattva on a 3-tier lotus throne framed by backlit stone mandorla ribs.
3. **Diversified Waterline Votive Figurines (`src/assets/wukongTiger/votiveStatues.ts`)**: Replaced uniform pawn silhouettes with 4 weathered stone variants (`seated`, `hunched`, `headless`, `brokenTorso`) featuring angular chiseled facets, varied heights, and tilted settlement.
4. **Crisp Chiseled Sandstone & Richer Crimson Blood Pool (`windErodedSandstone.ts` + `recipes.ts`)**: Boosted chiseled stone pitting, stratified edge cracks, dark crevice occlusion (`aOcc` + curvature), and chipped stair-nosing bevels while tightening HDR roll-off on `DirtyPlanarReflector` so the lower-right blood pool preserves rich oxidized crimson-amber reflection without white glare.

---

## 2. Round-by-Round Machine Gates (`R1` → `R7`)

| Round | Stage | Gate Result | Key Measured Evidence (WebGPU) |
|---|---|---|---|
| **R1** | Whitebox & Scale | **5/5 PASS** | Inventory `16/16` (`100%`), `maxFlush |dy| <= 0.02 m`, `0` near-lens occluders, `0%` void rays, unobstructed focal sightline |
| **R2** | Silhouette Blockout | **5/5 PASS** | 16 modular L2 landmarks under `src/assets/wukongTiger/`, terraced chiseled headless Buddha, roaring guardian tigers, seated lotus Bodhisattva, gnarled skeletal trees |
| **R3** | Neutral Clay Lighting | **5/5 PASS** | `#9a9a9a` neutral clay, Preetham desert `SkyMesh` → PMREM IBL (`envIntensity = 0.15`), single-bake `StaticShadowBaker` (`4096²`), `luma = 0.4815`, `nb = 0.0035` |
| **R4** | Material LookDev Lab | **PASS (0 errors/warns)** | `15/15` `wukongTiger/*` TSL recipes backed by Q1 `VolumeNoiseLUT` + Q3 `windErodedSandstone` / `microMineralGrit` / `creviceCavityMask` / `antiqueBronzePatina` / `organicGrainStretch`, `0` normal overwrites |
| **R5** | Material Integration & Pool | **8/8 PASS** | 100% PBR recipe binding, CPU `bakeOcc` skirts, `DirtyPlanarReflector` crimson blood mirror (`receiverDrawsInPass = 0`), `luma = 0.2587`, `clip = 0.0200` |
| **R6** | Dressing, Dust Haze & Post | **10/10 PASS** | `228` grounded instanced dressing elements (`106` dry grass tufts, `116` sandstone pebbles, `6` fallen slabs), height/aerial dust fog, depth-faded dust haze & motes, `0` additive light-cone hacks, single-MRT `AdaptivePostStack`, `luma = 0.2584`, `nb = 0.0000`, `clip = 0.0181` |
| **R7** | 60 FPS Proxy & Deliverable | **11/11 PASS + `file://` 4/4 PASS** | Lossless `StaticMergeProxy` (`49` draws / `0.15M` tris intact), `luma = 0.2584` (Hero), `0.1844` (Closeup), `0.2775` (Top45), `compare-ref-vs-3d.png` & `evolution-r1-r7.png` visually verified |

---

## 3. Standalone `file://` Dual-Backend × Dual-Resolution Benchmark (`scripts/verify-showcase.ts`)

Verified directly over `file://` in headless Playwright Chromium (`--enable-unsafe-webgpu --use-gl=angle --use-angle=metal --disable-gpu-vsync --disable-frame-rate-limit`), **Cinematic Post + Half-Res GTAO + Selective Emissive Bloom + SMAA + Blood Mirror ON**, **Native Retina `2.0×` default**, **Zero Detail Loss**:

| Backend | Resolution / Backing Buffer | Load | Steady FPS | Draws / Tris | Ext Net | Errors / Warnings | Interactive Proof | Result |
|---|---|---:|---:|---:|---:|---:|---|---|
| **WebGPU** | `1280×720 @ 1×` (`1280×720`) | `1507 ms` | **337 FPS** | `49 / 0.15M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGPU** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `563 ms` | **82 FPS** | `49 / 0.15M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
| **WebGL2** | `1280×720 @ 1×` (`1280×720`) | `6844 ms` | **286 FPS** | `49 / 0.15M` | `0` | `0 / 0` | `presets(5), orbit, reflect, post, mood, hud, quality` | **PASS** |
| **WebGL2** | **Native Retina `1440×900 @ 2×` (`2880×1800`)** | `695 ms` | **78 FPS** | `49 / 0.15M` | `0` | `0 / 0` | `dpr(2 -> 1.5 -> 1)` | **PASS** |
