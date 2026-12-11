# `011-battlefield-urban-ruins` — R7 Gate Report & Frostbite Craft Polish

## 1. Scene Summary
- **Style Profile**: `photoreal-gritty` (*Battlefield 6 — Siege of Cairo* urban combat corridor)
- **Standalone Deliverable**: `dist-showcase/battlefield-urban-ruins-7r.html` (`1.07 MB` offline single-file HTML, `0` external network requests)
- **Q3 Operators Crafted (`src/styles/photoreal-gritty/ops/`)**:
  - `grittyMicroTextures.ts`: Startup-baked `1024×1024` seamless RGBA8 procedural `DataTexture`s (`concreteMicroTex` millimeter concrete pores & aggregate, `brickCoreTex` damaged brickwork & eroded mortar, `streetGravelTex` pulverized street gravel & brick dust — mipmapped + `8×` anisotropy, 0 external files, 0 extra fragment noise ALU).
  - `spalledConcreteRebar.ts`: Dry pitted plaster flaking -> chipped structural concrete -> recessed damaged brick core & coarse aggregate -> bullet pockmarks -> blast soot -> lower-wall splash grime (`VolumeNoiseLUT` + `1024²` micro-maps, single scalar height).
  - `rubbleDustAccumulation.ts`: World-normal upward pulverized khaki/ash dust accumulation + vertical soot/water streaks + crevice oil grime + deterministic `rubbleScatter` geometry helper.
  - `battlefieldSmokeFireSky.ts`: 360° procedural directionally-lit cauliflower combat smoke & diagonal Mie dust-haze sky dome + layered volumetric sunlit smoke curtains + naturalistic rooftop fire curtains + soft backlit diagonal dust-haze light curtains (`createDustHazeShaftMaterial`, zero 3D sphere-ball clouds!).

## 2. Frostbite AAA Craft Polish Pass (Audit Fixes Verified Visually)
1. **1024×1024 Procedural Micro-Detail DataTextures**: Eliminated waxy medium-frequency concrete bump and smooth beige streetbed completely — walls, cinderblocks, rubble slabs, and streetbed now show crisp millimeter concrete pores, aggregate grain, recessed brickwork, and pulverized war-zone gravel.
2. **Hollow Charred Burned-Out Sedan (`wreckedVehicle.ts`)**: Rebuilt from solid box hull into a true hollow open-frame urban wreck with slender A/B/C pillars, completely open shattered windows revealing charred dashboard, steering wheel rim, and twin skeletal front seat frames, buckled ajar hood over charred engine block, recessed front grille/headlight sockets, bent hanging steel bumpers, and deflated tires buried in banked rubble.
3. **Closed Right-Side Void + Gritty Left Facade + Chipped Cover Wall**: Added stepped 3-story ruined masonry wing & shattered concrete rubble shelves behind `fgCoverWall` eliminating the pitch-black void in both Daylight and Dusk; broke up `ruinedFacadeL1` with wrought-iron Juliet balcony railings, crooked broken shutters & mullions, weathered AC unit, drainpipe, jagged blasted roofline & rebar; notched `fgCoverWall` coping with rebar stubs and granular cinderblock/brick talus.
4. **Granular Crushed-Concrete Rubble (`streetAndRubble.ts`)**: Replaced oversized smooth low-poly boulder wedges with `3,090+` grounded instances of sharply fractured concrete slabs, real hollow 2-cell concrete cinderblocks, broken clay bricks, fine pulverized gravel shards, protruding bent rebar stubs, corrugated tin, and charred timber splinters.
5. **Lit Volumetric Smoke, Naturalistic Distant Combustion & Luminous Dust Haze**: Removed isolated road-center bonfire; tucked amber-orange flames realistically behind the left roofline peeking organically through directionally-lit billowing cauliflower smoke (bright sunlit cream-ochre upper-right rims vs cool slate undersides); added luminous backlit golden-khaki dust-haze shafts; lifted Dusk Firestorm twilight-indigo sky bounce to contrast rich cool shadows against raking amber firelight.

## 3. Programmatic & Standalone `file://` Verification Matrix

| Metric / Gate | WebGPU `1280×720@1×` | WebGPU Retina `1440×900@2×` (`2880×1800`) | WebGL2 `1280×720@1×` | WebGL2 Retina `1440×900@2×` (`2880×1800`) | Status |
|---|---:|---:|---:|---:|---|
| **Steady FPS** | **413 FPS** | **89 FPS** | **313 FPS** | **77 FPS** | **PASS** (`>= 60 FPS` Native Retina 2×) |
| **Load Time** | 491 ms | 516 ms | — | 699 ms | **PASS** |
| **Draw Calls / Tris** | 19 / 0.30M | 19 / 0.30M | 19 / 0.30M | 19 / 0.30M | **PASS** (`StaticMergeProxy` lossless) |
| **External Network Requests** | 0 | 0 | 0 | 0 | **PASS** |
| **Console / Page / Shader Warnings** | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0 / 0 | **PASS** |
| **Pixel Parity vs R7 Hero (`mean \|ΔRGB\|` / `p95`)** | `0.0001` / `0.0000` | — | `0.0029` / `0.0131` | — | **PASS** (`<= 0.025`) |
| **Interactive Controls** | `presets(5), orbit, post, mood, hud, quality` | `dpr(2->1.5->1)` | `presets(5), orbit, post, mood, hud, quality` | `dpr(2->1.5->1)` | **PASS (4/4)** |

## 4. Machine & LookDev Gates
- `R4 LookDev Dual-Backend`: WebGPU `luma=0.224` / WebGL2 `luma=0.224` (`0` errors, `0` shader warnings) (**PASS**)
- `r7/hero`: `luma=0.3424`, `nearBlack=0.0069`, `clip=0` (**PASS**)
- `r7/hero-dusk`: `luma=0.2111`, `nearBlack=0.0788`, `clip=0` (**PASS**)
- `r7/closeup`: `luma=0.3074`, `nearBlack=0.0246`, `clip=0` (**PASS**)
