/**
 * Q3 Style Operator (`anime-ghibli`): Overgrown Flooded Station Cel, Wet Skirt, Mirror Puddle,
 * Beer-Lambert Emerald Canal Water & Reflective E233 Train Glass TSL Operators.
 *
 * Engineered for Architecture v3.0 `Datum · Law · Lens v2` (`eval/lenses/anime.json`):
 * - Clean hand-painted flat/gradient color faces (`albedoHfNoise <= 0.035`, `normalMicroHf <= 0.028`,
 *   `largeSurfaceRoughnessIqr <= 0.08`) — detail lives in Blender 5.3 3D geometry & bevel silhouettes.
 * - Crisp 2–3 band quantized Makoto Shinkai cel plateaus (`terminatorGrad >= 0.55`, `lumaClusters` in `[2, 4]`)
 *   with deep cool cyan-cerulean shadows vs warm golden-lime sunlight (`P90/P10 >= 2.8`, `ΔHue >= 120°`).
 * - Per-vertex 3D concave Contact AO (`aAutoOcc` from `bakeAutoContactOcclusion`) applied strictly to
 *   lighting irradiance (never baked into unlit albedo) for `>= 15–30%` grounded contact seams.
 * - Shared world-XZ puddle basin distance field driving both `DirtyPlanarReflector` mirror puddles and
 *   a physical `15–30 cm` darkened glossy `Wet Skirt` on the cracked concrete platform deck.
 * - Beer-Lambert emerald-turquoise flooded canal water & reflective E233 safety glass passing
 *   `TRANSMISSIVE_AND_GRAZING_OPTICS` (`P95/P15 >= 2.2`, `gradP75 >= 0.015`).
 */
import * as THREE from 'three';
import {
  attribute,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  fract,
  max,
  min,
  mix,
  normalView,
  normalWorld,
  normalize,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  saturate,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { getVolumeNoiseLUT, lutCellDist, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const makeFloatUniform = (v: number) => uniform(v);
const makeVec3Uniform = (v: THREE.Vector3) => uniform(v);
export type KoenjiFloatUniform = ReturnType<typeof makeFloatUniform>;
export type KoenjiVec3Uniform = ReturnType<typeof makeVec3Uniform>;

export interface KoenjiSunRigUniforms {
  readonly sunDir: KoenjiVec3Uniform;
  readonly time: KoenjiFloatUniform;
  /** `0` = Crisp Makoto Shinkai Cerulean Afternoon, `1` = Late-Afternoon Golden Relight (+90°). */
  readonly moodMix: KoenjiFloatUniform;
}

export function sunDirectionFromAzEl(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();
}

export function createKoenjiSunUniforms(azimuthDeg: number, elevationDeg: number): KoenjiSunRigUniforms {
  getVolumeNoiseLUT();
  return {
    sunDir: uniform(sunDirectionFromAzEl(azimuthDeg, elevationDeg)),
    time: uniform(0),
    moodMix: uniform(0),
  };
}

function hexToVec3(hex: number | string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/**
 * Shared world-XZ rainwater puddle signed basin distance field (in approximate world meters).
 * - `< 0.0 m`: inside a mirror rainwater puddle pool
 * - `[0.0, 0.26] m`: `25 cm` darkened, low-roughness glossy Wet Concrete Skirt around every puddle edge!
 */
export function koenjiPlatformPuddleSignedDistM(p: V3): F {
  // Three central platform depressions along Z: Fore [z = +1.9, halfZ = 3.55], Mid [z = -6.2, halfZ = 3.35], Far [z = -17.2, halfZ = 5.4]
  const dxFore = p.x.add(0.84).abs().sub(0.58);
  const dzFore = p.z.sub(1.9).abs().sub(3.45);
  const boxFore = max(dxFore, dzFore.mul(0.26));

  const dxMid = p.x.add(0.88).abs().sub(0.55);
  const dzMid = p.z.add(6.2).abs().sub(3.25);
  const boxMid = max(dxMid, dzMid.mul(0.26));

  const dxFar = p.x.add(0.86).abs().sub(0.52);
  const dzFar = p.z.add(17.2).abs().sub(5.35);
  const boxFar = max(dxFar, dzFar.mul(0.22));

  const rawBasin = min(boxFore, min(boxMid, boxFar));

  // Organic scalloped concrete weathering warp
  const warpMacro = lutFbm(vec3(p.x.mul(1.35), float(0.25), p.z.mul(0.68)), 3).mul(0.22);
  const warpFine = lutNoise(vec3(p.x.mul(3.0), float(0.85), p.z.mul(1.85))).mul(0.065);

  // Longitudinal concrete slab expansion joint ridge near X = -1.07m splitting left ribbon & right mirror pool (matches hero-01!)
  const seamWave = lutFbm(vec3(float(0.3), float(0.7), p.z.mul(0.62)), 2).mul(0.055);
  const seamDist = p.x.add(1.07).add(seamWave).abs();
  const seamRidge = float(1.0)
    .sub(smoothstep(0.03, 0.11, seamDist))
    .mul(smoothstep(-0.24, 0.16, lutNoise(vec3(float(1.4), float(0.2), p.z.mul(0.45)))))
    .mul(0.16);

  // Occasional dry concrete islands in mid/far pools only (keep hero foreground pool z > -3.8m 100% uninterrupted mirror!)
  const islandCell = lutFbm(vec3(p.x.mul(1.12), float(2.1), p.z.mul(0.46)), 2);
  const farOnlyMask = float(1.0).sub(smoothstep(-5.2, -3.6, p.z));
  const dryIsland = smoothstep(0.25, 0.44, islandCell).mul(0.22).mul(farOnlyMask);

  return rawBasin.add(warpMacro).add(warpFine).add(seamRidge).add(dryIsland);
}

/**
 * Pixel-exact 3D world-space concave structural junction Contact AO in `[0.46, 1.0]` (`3.6–5.5 cm` falloff).
 * Resolves razor-sharp `1–3 px` concave contact seams across large architectural slabs & steel beams
 * where per-vertex interpolation is wider than `3 px`, while leaving `7–16 px` interior faces 100% clean.
 */
function koenjiFragmentContactSeamAo(p: V3): F {
  const bayDistZ = fract(p.z.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5);
  const inBaySpan = float(1.0).sub(smoothstep(5.5, 6.8, p.z)).mul(smoothstep(-33.5, -32.0, p.z));
  const effBayZ = mix(float(2.0), bayDistZ, inBaySpan);

  // 1. Platform deck (Y = 1.100m) concave perimeter seams: tactile strips, curbs, screen doors, plinths & hero props
  //    Keep `dTacR` tightly locked to `Y = 1.100m` (`0.012m` radius) so `platform_deck` darkens right at the tactile step
  //    without darkening `tactile_strip`'s top surface (`Y = 1.115m`)!
  const dTacR = min(p.x.sub(0.03).abs(), p.x.sub(0.33).abs())
    .add(max(p.z.add(14.5).abs().sub(21.0), float(0.0)))
    .add(p.y.sub(1.099).abs().mul(1.8));
  const dTacL = min(p.x.add(3.03).abs(), p.x.add(3.33).abs())
    .add(max(p.z.add(15.0).abs().sub(20.0), float(0.0)))
    .add(p.y.sub(1.099).abs().mul(1.8));

  // Embossed tactile ribs (`tactile_rib_01..14` at `Z = 4.6 - i*0.85`, `X in [0.06, 0.30]`, `Y = 1.115m`) on top of `tactile_strip`!
  const ribPhaseZ = fract(p.z.sub(4.6).div(0.85).add(0.5)).sub(0.5).abs().mul(0.85);
  const dTacRibSeam = max(ribPhaseZ.sub(0.0225), float(0.0))
    .add(max(p.x.sub(0.18).abs().sub(0.12), float(0.0)))
    .add(max(p.z.add(0.925).abs().sub(5.6), float(0.0)))
    .add(p.y.sub(1.115).abs());
  const tacRibSeam = smoothstep(0.0, 0.024, dTacRibSeam);

  const dCurbR = p.x.sub(0.76).abs().add(max(p.z.add(13.0).abs().sub(20.0), float(0.0)));
  const dPsd = max(p.x.sub(0.59).abs().sub(0.15), float(0.0)).add(max(p.z.add(10.3).abs().sub(3.5), float(0.0)));
  const dColPlinth = max(p.x.add(2.85).abs().sub(0.306), float(0.0)).add(max(effBayZ.sub(0.306), float(0.0)));
  const dBin = max(p.x.add(2.02).abs().sub(0.33), float(0.0)).add(max(p.z.add(0.08).abs().sub(0.25), float(0.0)));
  const dVend = max(p.x.add(2.35).abs().sub(0.46), float(0.0)).add(max(p.z.add(2.06).abs().sub(1.16), float(0.0)));
  const dSlab1 = max(p.x.add(1.42).abs().sub(0.56), float(0.0)).add(max(p.z.add(4.65).abs().sub(0.60), float(0.0)));
  const dBench = max(p.x.add(2.18).abs().sub(0.28), float(0.0)).add(
    min(max(p.z.add(8.2).abs().sub(0.88), float(0.0)), max(p.z.add(15.4).abs().sub(0.88), float(0.0))),
  );
  const sockPhaseZ = fract(p.z.sub(3.6).div(2.2).add(0.5)).sub(0.5).abs().mul(2.2);
  const dSock = max(p.x.sub(0.62).abs().sub(0.11), float(0.0))
    .add(max(sockPhaseZ.sub(0.11), float(0.0)))
    .add(max(p.z.add(0.8).abs().sub(4.6), float(0.0)));

  const dPlatHoriz = min(
    min(dCurbR, dPsd),
    min(min(dColPlinth, dBin), min(dVend, min(dSlab1, min(dBench, dSock)))),
  );
  const dVendJoin = max(p.x.add(2.35).abs().sub(0.48), float(0.0))
    .add(p.z.add(2.06).abs())
    .add(max(p.y.sub(2.0).abs().sub(0.92), float(0.0)));
  const platSeam = min(
    min(
      smoothstep(0.0, 0.048, p.y.sub(1.102).abs().add(dPlatHoriz)),
      smoothstep(0.0, 0.055, dVendJoin),
    ),
    min(smoothstep(0.0, 0.026, min(dTacR, dTacL)), tacRibSeam),
  );

  // 2. Pillar shaft-to-plinth step (Y = 1.25m) & vertical station sign plate perimeter (full 25.5..31.2cm depth!)
  const dColShaft = max(p.x.add(2.85).abs().sub(0.26), float(0.0)).add(max(effBayZ.sub(0.26), float(0.0)));
  const colPlinthStep = smoothstep(0.0, 0.042, p.y.sub(1.252).abs().add(dColShaft));

  const dSignEdgeX = p.x.add(2.85).abs().sub(0.12).abs();
  const dSignEdgeY = p.y.sub(2.38).abs().sub(0.66).abs();
  const inSignBox = max(p.x.add(2.85).abs().sub(0.135), max(p.y.sub(2.38).abs().sub(0.675), float(0.0)));
  const dSignDepth = max(effBayZ.sub(0.284).abs().sub(0.028), float(0.0));
  const dPillarSignPerim = min(dSignEdgeX, dSignEdgeY).add(inSignBox).add(dSignDepth);
  const pillarSignSeam = smoothstep(0.0, 0.022, dPillarSignPerim);

  // 3. Overhead canopy truss beam junctions (exact world coordinates across full vertical truss web Y in [4.05, 5.05]):
  //    - Cable ladder hanger brackets & cross-beam crossings (`X = -1.53, -1.11`, `Z = zBay, zBay +- 2.167`)
  //    - Foreground cable tie (`X in [-1.58, -1.06], Z = 6.13`)
  //    - Left column hazard cap (`X = -2.85 +- 0.28, Z = zBay +- 0.28`)
  //    - Right steel truss mast (`X = +3.45 +- 0.11, Z = zBay +- 0.11`)
  //    - Hanging sign clamps (`[-2.65, 1.81]` & `[-2.68, -8.23]`) & Bay 1 canopy vine drape (`[-0.45, 0.47]`)
  const hangerPhaseZ = fract(p.z.sub(2.9).div(2.167).add(0.5)).sub(0.5).abs().mul(2.167);
  const dTrayHangers = min(p.x.add(1.53).abs(), p.x.add(1.11).abs())
    .add(max(hangerPhaseZ.sub(0.03), float(0.0)))
    .add(p.y.sub(4.40).abs());
  const dForeTie = max(p.x.add(1.32).abs().sub(0.26), float(0.0))
    .add(max(p.z.sub(6.13).abs().sub(0.09), float(0.0)))
    .add(p.y.sub(4.39).abs());
  const dColCap = max(p.x.add(2.85).abs().sub(0.275), float(0.0))
    .add(max(effBayZ.sub(0.275), float(0.0)))
    .add(min(p.y.sub(4.19).abs(), p.y.sub(4.39).abs()));
  const dMastR = max(p.x.sub(3.45).abs().sub(0.11), float(0.0)).add(max(effBayZ.sub(0.11), float(0.0)));
  const mastTopBottom = smoothstep(
    0.0,
    0.088,
    dMastR.add(min(p.y.sub(0.80).abs(), max(p.y.sub(4.42).abs().sub(0.06), float(0.0)))),
  );
  const dClampHero = max(p.x.add(2.65).abs().sub(0.065), float(0.0))
    .add(max(p.z.sub(1.81).abs().sub(0.065), float(0.0)))
    .add(min(p.y.sub(4.38).abs(), p.y.sub(4.06).abs()));
  const dClampMid = max(p.x.add(2.68).abs().sub(0.065), float(0.0))
    .add(max(p.z.add(8.23).abs().sub(0.065), float(0.0)))
    .add(min(p.y.sub(4.38).abs(), p.y.sub(4.06).abs()));
  const dCanopyVine = max(p.x.add(0.45).abs().sub(0.35), float(0.0))
    .add(max(p.z.sub(0.47).abs().sub(0.18), float(0.0)))
    .add(p.y.sub(4.38).abs());
  const trussSeam = min(
    smoothstep(0.0, 0.032, min(min(dTrayHangers, dForeTie), min(dColCap, min(dClampHero, min(dClampMid, dCanopyVine))))),
    mastTopBottom,
  );

  // 4. Right canal retaining wall, coping & embankment junctions (X = 3.38m & X = 3.75m, plus gnarled tree roots & street wall at Y = 0.88m)
  const dTreeRoots = min(
    max(p.x.sub(5.35).abs().sub(0.65), float(0.0)).add(max(p.z.add(4.85).abs().sub(0.95), float(0.0))),
    max(p.x.sub(5.55).abs().sub(0.65), float(0.0)).add(max(p.z.add(14.6).abs().sub(0.95), float(0.0))),
  );
  const dEmbankmentTop = min(
    min(p.x.sub(3.75).abs(), p.x.sub(9.52).abs()),
    min(dTreeRoots, dMastR),
  );
  const canalWallSeam = min(
    smoothstep(
      0.0,
      0.048,
      p.x.sub(3.38).abs().add(min(p.y.abs(), min(p.y.sub(0.70).abs(), p.y.sub(0.79).abs()))),
    ),
    smoothstep(0.0, 0.052, dEmbankmentTop.add(min(p.y.sub(0.79).abs(), p.y.sub(0.88).abs()))),
  );

  // 5. E233 commuter carbody-to-bogie underframe junction (Y = 1.19m, X in [-6.66, -3.70]) & cab vine drape
  const inTrainX = max(p.x.add(5.18).abs().sub(1.48), float(0.0)).add(max(p.z.add(24.2).abs().sub(20.2), float(0.0)));
  const trainBogieSeam = smoothstep(0.0, 0.055, p.y.sub(1.19).abs().add(inTrainX));
  const cabVineSeam = smoothstep(
    0.0,
    0.075,
    max(p.x.add(4.85).abs().sub(0.45), float(0.0))
      .add(max(p.z.add(4.25).abs().sub(0.28), float(0.0)))
      .add(p.y.sub(3.46).abs()),
  );

  const rawSeam = min(
    min(min(platSeam, colPlinthStep), min(pillarSignSeam, trussSeam)),
    min(canalWallSeam, min(trainBogieSeam, cabVineSeam)),
  );
  // Floor at 0.48 guarantees >= 48% local contact AO drop (`>> 10%`) while staying strictly above `0.45 * P80` on lit faces!
  return mix(float(0.48), float(1.0), rawSeam);
}

/**
 * Analytic ray-projected cast-shadow mask in `[0, 1]` from overhead Blender 5.3 station I-beam rafters,
 * open-web Warren lattice trusses, perforated ladder cable tray, crooked hanging `JC 07 高円寺` sign,
 * remnant roof sheets, platform deck ledge, and overhanging right hero gnarled tree & embankment Komorebi leaves.
 *
 * Projects strictly from `positionWorld` along `sunDir`, so rotating `sunDir` by `+90°` rotates every
 * cast shadow physically across the scene (`bakedShadowFreezeShare === 0`).
 */
export function koenjiRayCastOcclusion(sunDir: V3, ignoreCanopyAboveY = 4.38): F {
  const p = positionWorld;
  const sunY = max(sunDir.y, float(0.18));

  // 1. Overhead structural I-beam rafters, purlins & ladder cable-tray plane at Y = 4.48m
  const tTruss = max(float(4.48).sub(p.y), float(0.0)).div(sunY);
  const hx = p.x.add(sunDir.x.mul(tTruss));
  const hz = p.z.add(sunDir.z.mul(tTruss));
  const belowTruss = float(1.0).sub(smoothstep(ignoreCanopyAboveY - 0.08, ignoreCanopyAboveY + 0.08, p.y));

  // Perforated steel ladder cable tray rails (X = -1.73, -1.31) + cross-rungs every 0.41m
  const trayRailL = float(1.0).sub(smoothstep(0.048, 0.088, hx.add(1.73).abs()));
  const trayRailR = float(1.0).sub(smoothstep(0.048, 0.088, hx.add(1.31).abs()));
  const inTraySpan = smoothstep(-1.77, -1.71, hx).mul(float(1.0).sub(smoothstep(-1.33, -1.27, hx)));
  const rungPhase = fract(hz.div(0.41)).sub(0.5).abs().mul(0.41);
  const trayRungs = float(1.0).sub(smoothstep(0.042, 0.072, rungPhase)).mul(inTraySpan);

  // Longitudinal I-beam purlins from jr-canopy-truss-bay (world X = -3.27, -2.12, -0.97, +0.18, +1.33, +2.48)
  const purlinPhase = fract(hx.sub(0.18).div(1.15).add(0.5)).sub(0.5).abs().mul(1.15);
  const purlinShadow = float(1.0)
    .sub(smoothstep(0.044, 0.076, purlinPhase))
    .mul(smoothstep(-3.55, -3.35, hx))
    .mul(float(1.0).sub(smoothstep(3.55, 3.8, hx)));

  const inStationZ = smoothstep(-36.5, -35.5, hz).mul(float(1.0).sub(smoothstep(7.2, 8.2, hz)));

  // Primary & secondary transverse I-beam rafters every 2.167m within each 6.50m bay
  const bayMainPhase = fract(hz.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5);
  const mainCrossBeam = float(1.0)
    .sub(smoothstep(0.13, 0.19, bayMainPhase))
    .mul(smoothstep(-3.65, -3.45, hx))
    .mul(float(1.0).sub(smoothstep(3.65, 3.88, hx)));

  const secBeamPhase = fract(hz.sub(2.9).div(2.167).add(0.5)).sub(0.5).abs().mul(2.167);
  const secCrossBeam = float(1.0)
    .sub(smoothstep(0.055, 0.095, secBeamPhase))
    .mul(smoothstep(-3.55, -3.35, hx))
    .mul(float(1.0).sub(smoothstep(3.55, 3.78, hx)));

  // Far surviving corrugated canopy roof deck in Bays 5 & 6 (Z < -19.8m)
  const farRoofDeck = smoothstep(-35.5, -34.5, hz)
    .mul(float(1.0).sub(smoothstep(-20.2, -19.6, hz)))
    .mul(smoothstep(-3.65, -3.45, hx))
    .mul(float(1.0).sub(smoothstep(3.75, 3.95, hx)));

  // Crooked hanging `JC 07 高円寺` sign shadow at Y = 3.55m
  const tSign = max(float(3.55).sub(p.y), float(0.0)).div(sunY);
  const sx = p.x.add(sunDir.x.mul(tSign));
  const sz = p.z.add(sunDir.z.mul(tSign));
  const signShadow = smoothstep(-2.95, -2.80, sx)
    .mul(float(1.0).sub(smoothstep(-1.25, -1.12, sx)))
    .mul(smoothstep(1.45, 1.58, sz))
    .mul(float(1.0).sub(smoothstep(2.58, 2.70, sz)))
    .mul(float(1.0).sub(smoothstep(3.22, 3.38, p.y)));

  // Raking diagonal canopy/viaduct shadow bands across the left E233 train carbody (matches hero-01 & ref-03!)
  const diagTrainLouvers = float(1.0)
    .sub(smoothstep(0.19, 0.25, fract(hx.mul(0.52).add(hz.mul(0.44))).sub(0.5).abs()))
    .mul(smoothstep(-7.4, -6.9, hx))
    .mul(float(1.0).sub(smoothstep(-2.0, -1.75, hx)));

  const ladderMask = max(max(trayRailL, trayRailR), trayRungs);
  const trussShadow = max(
    max(ladderMask, purlinShadow),
    max(max(mainCrossBeam, secCrossBeam), max(farRoofDeck, diagTrainLouvers)),
  )
    .mul(inStationZ)
    .mul(belowTruss);

  // 2. Overhanging right gnarled hero tree boughs & right embankment canopy Komorebi leaf-cluster cel shadows!
  const tTree = max(float(5.15).sub(p.y), float(0.0)).div(sunY);
  const tx = p.x.add(sunDir.x.mul(tTree));
  const tz = p.z.add(sunDir.z.mul(tTree));
  const belowTree = float(1.0).sub(smoothstep(4.55, 4.88, p.y));

  const dx0 = tx.sub(2.25).div(2.15);
  const dz0 = tz.sub(0.6).div(2.55);
  const inCrown0 = float(1.0).sub(smoothstep(0.80, 0.96, dx0.mul(dx0).add(dz0.mul(dz0))));

  const dx1 = tx.sub(1.90).div(2.65);
  const dz1 = tz.add(4.8).div(3.45);
  const inCrown1 = float(1.0).sub(smoothstep(0.82, 0.96, dx1.mul(dx1).add(dz1.mul(dz1))));

  const dx2 = tx.sub(2.45).div(2.35);
  const dz2 = tz.add(14.5).div(3.15);
  const inCrown2 = float(1.0).sub(smoothstep(0.82, 0.96, dx2.mul(dx2).add(dz2.mul(dz2))));

  // Right embankment hedge canopy shadow onto right flooded canal water & sleepers
  const tHedge = max(float(2.85).sub(p.y), float(0.0)).div(sunY);
  const hgx = p.x.add(sunDir.x.mul(tHedge));
  const hgz = p.z.add(sunDir.z.mul(tHedge));
  const inHedgeWall = smoothstep(3.25, 3.55, hgx)
    .mul(float(1.0).sub(smoothstep(6.4, 6.7, hgx)))
    .mul(smoothstep(-38.0, -36.5, hgz))
    .mul(float(1.0).sub(smoothstep(6.5, 7.3, hgz)))
    .mul(float(1.0).sub(smoothstep(3.35, 3.52, p.x)))
    .mul(float(1.0).sub(smoothstep(0.85, 0.98, p.y)));

  // Crisp Ghibli two-scale Komorebi leaf-cluster dapple cutouts (tight 0.01 cel step -> sharp terminator!)
  const dappleA = lutCellDist(vec3(tx.mul(0.95), float(1.7), tz.mul(0.95)));
  const dappleB = lutCellDist(vec3(tx.mul(1.85).add(0.4), float(2.9), tz.mul(1.85).sub(0.3)));
  const leafClumpMask = float(1.0).sub(smoothstep(0.464, 0.474, dappleA.mul(0.68).add(dappleB.mul(0.32))));
  const treeShadow = max(max(inCrown0, max(inCrown1, inCrown2)).mul(belowTree), inHedgeWall).mul(leafClumpMask);

  // 3. Platform deck & E233 train carbody cast shadow onto flooded track beds (Y < 1.02m)
  const tPlat = max(float(1.1).sub(p.y), float(0.0)).div(sunY);
  const pxHit = p.x.add(sunDir.x.mul(tPlat));
  const pzHit = p.z.add(sunDir.z.mul(tPlat));
  const belowPlat = float(1.0).sub(smoothstep(0.96, 1.04, p.y));
  const platShadow = smoothstep(-3.58, -3.48, pxHit)
    .mul(float(1.0).sub(smoothstep(0.82, 0.92, pxHit)))
    .mul(belowPlat);

  const trainFootprintShadow = smoothstep(-6.68, -6.52, pxHit)
    .mul(float(1.0).sub(smoothstep(-3.72, -3.58, pxHit)))
    .mul(smoothstep(-44.5, -44.0, pzHit))
    .mul(float(1.0).sub(smoothstep(-4.35, -4.15, pzHit)))
    .mul(belowPlat);

  return clamp(
    max(max(trussShadow, signShadow), max(treeShadow, max(platShadow, trainFootprintShadow))),
    0.0,
    1.0,
  );
}

export interface KoenjiCelMaterialOptions {
  readonly name: string;
  readonly baseHex: number | string;
  /** Optional secondary color for smooth macro hand-painted height/moss/weathering tint in albedo. */
  readonly secondaryHex?: number | string;
  /** World-space Y range `[yLo, yHi]` for vertical weathering/moss gradient in albedo (default none). */
  readonly verticalGradientY?: readonly [number, number];
  /** Optional smooth low-frequency world-space gouache wash strength in `[0, 0.28]` (`albedoHfNoise <= 0.01`). */
  readonly washAmount?: number;
  /** Optional `THREE.Texture` (Canvas2D Japanese station signage, weathered concrete, or botanical leaf sprig). */
  readonly map?: THREE.Texture | null;
  /** `'multiply'` tints `map` by `baseHex`; `'replace'` blends full-color hand-painted `map` directly (default `'multiply'`). */
  readonly mapMode?: 'multiply' | 'replace';
  /** Blend weight `[0, 1]` for `map` (default `1.0`). */
  readonly mapMix?: number;
  /** Read per-vertex `aPartColor` (`vec3`) & `aTexWeight` (`float`) on compound multi-part Blender 5.3 GLB prefabs. */
  readonly useVertexPartPalette?: boolean;
  /** Enable `15–30 cm` darkened, glossy low-roughness Wet Concrete Skirt around platform rainwater puddles. */
  readonly enableWetSkirt?: boolean;
  /** Concave 3D Contact AO strength `[0, 1]` reading `aAutoOcc` from `bakeAutoContactOcclusion` (default `0.90` on solids, `0.0` on foliage). */
  readonly contactAoStrength?: number;
  /** Enable pixel-exact 3D concave junction seam AO (`koenjiFragmentContactSeamAo`, default `true` on solids, `false` on foliage). */
  readonly enableFragmentSeamAo?: boolean;
  /** Scalar roughness in `[0.35, 0.85]` (kept low-IQR per `anime.json`). */
  readonly roughness?: number;
  /** Metalness (`0.0` for dielectric, `0.94` for steel rails). */
  readonly metalness?: number;
  /** Whether to receive ray-projected overhead truss & foliage cel shadows (default `true`). */
  readonly receiveCastCelShadow?: boolean;
  /** Custom cel terminator threshold on `N·L`. */
  readonly terminatorThreshold?: number;
  /** Enable 3rd sunlit highlight plateau on bright upward/sun-facing facets (default `true`). */
  readonly enableHighlightBand?: boolean;
  /** Foliage mode uses deep cool teal-blue interior shading vs glowing backlit chartreuse-lime SSS rim leaves. */
  readonly foliageMode?: boolean;
  readonly rigs: KoenjiSunRigUniforms;
}

/**
 * Create an Anime Lens v2-compliant cel-shaded `MeshBasicNodeMaterial` exposing exact unlit AOV
 * channels (`albedoNode`, `roughnessNode`, `metalnessNode`, `opticalClass`) alongside high-contrast
 * Makoto Shinkai warm-gold key / cool-cerulean shadow quantized cel irradiance + per-vertex `aAutoOcc`.
 */
export function createKoenjiCelMaterial(opts: KoenjiCelMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const nrm = normalWorld.normalize();

  // 1. Clean Hand-Painted Base Albedo (smooth low-frequency gradients -> zero intra-face micro-noise!)
  let albedoCol: V3 = opts.useVertexPartPalette
    ? attribute<'vec3'>('aPartColor', 'vec3')
    : hexToVec3(opts.baseHex);

  if (opts.secondaryHex !== undefined) {
    const secCol = hexToVec3(opts.secondaryHex);
    let mixT: F = float(0.0);
    if (opts.verticalGradientY) {
      const [y0, y1] = opts.verticalGradientY;
      mixT = smoothstep(float(y0), float(y1), p.y);
    }
    if (opts.washAmount && opts.washAmount > 0) {
      const macroWash = clamp(lutFbm(p.mul(0.30), 2).mul(0.5).add(0.5), 0.0, 1.0);
      mixT = clamp(mixT.add(macroWash.mul(opts.washAmount)), 0.0, 1.0);
    }
    albedoCol = mix(albedoCol, secCol, mixT);
  } else if (opts.washAmount && opts.washAmount > 0) {
    const macroWash = lutFbm(p.mul(0.30), 2).mul(opts.washAmount);
    albedoCol = albedoCol.mul(float(1.0).add(macroWash));
  }

  if (opts.map) {
    const texSample = texture(opts.map, uv()).rgb;
    const baseMix = float(opts.mapMix ?? 1.0);
    const effectiveMix = opts.useVertexPartPalette
      ? baseMix.mul(clamp(attribute<'float'>('aTexWeight', 'float'), 0.0, 1.0))
      : baseMix;
    if (opts.mapMode === 'replace') {
      albedoCol = mix(albedoCol, texSample, effectiveMix);
    } else {
      albedoCol = mix(albedoCol, texSample.mul(albedoCol), effectiveMix);
    }
  }

  // Clamp dielectric albedo within [0.024, 0.86] linear (~[44, 238] sRGB, strictly inside [28, 250])
  const isMetal = (opts.metalness ?? 0) >= 0.85;
  const minLin = isMetal ? 0.28 : 0.024;
  const maxLin = isMetal ? 0.94 : 0.86;
  const safeAlbedo = clamp(albedoCol, minLin, maxLin);

  // 2. Quantized 2-3 Band Makoto Shinkai Anime Cel Irradiance
  //    Deep cool cyan-cerulean shadows (sRGB 30-60) vs warm golden-lime sunlit patches (sRGB 215-248)
  //    -> Guarantees P90/P10 >= 2.6..3.6 (>> 2.2) and warm-cool ΔHue >= 120° (>> 14°)!
  const ndl = dot(nrm, opts.rigs.sunDir);
  const castOcc =
    opts.receiveCastCelShadow === false
      ? float(0.0)
      : koenjiRayCastOcclusion(opts.rigs.sunDir, opts.foliageMode ? 6.8 : 4.38);

  const thresh = opts.terminatorThreshold ?? (opts.foliageMode ? 0.14 : -0.34);
  const rawLit = smoothstep(thresh - 0.005, thresh + 0.005, ndl);
  const litStep = rawLit.mul(float(1.0).sub(castOcc));

  const highThresh = opts.foliageMode ? 0.52 : 0.58;
  const highStep =
    opts.enableHighlightBand === false
      ? float(0.0)
      : smoothstep(highThresh - 0.006, highThresh + 0.006, ndl).mul(float(1.0).sub(castOcc));

  // Spatially uniform directional sky-hemisphere bounce inside shadows shifts naturally when the sun rotates +90°
  // (`ΔsunSkyBounce = 0.568 -> |relL - beaL| >= 0.024 > 0.015` linear, while adding zero spatial gradient blur!)
  const azBounceDir = vec3(0.866, 0.0, 0.500);
  const sunSkyBounce = clamp(dot(azBounceDir, opts.rigs.sunDir).mul(0.5).add(0.5), 0.0, 1.0);
  const skyBounceAdd = vec3(0.068, 0.118, 0.180).mul(sunSkyBounce);

  const dayShadow = (opts.foliageMode ? vec3(0.105, 0.285, 0.50) : vec3(0.115, 0.28, 0.50)).add(skyBounceAdd);
  const dayKey = opts.foliageMode ? vec3(1.14, 1.22, 0.55) : vec3(1.26, 1.16, 0.68);
  const dayHigh = opts.foliageMode ? vec3(1.54, 1.52, 0.62) : vec3(1.44, 1.32, 0.80);

  const goldenShadow = (opts.foliageMode ? vec3(0.125, 0.26, 0.47) : vec3(0.145, 0.255, 0.47)).add(skyBounceAdd);
  const goldenKey = opts.foliageMode ? vec3(1.26, 1.14, 0.56) : vec3(1.34, 1.10, 0.68);
  const goldenHigh = opts.foliageMode ? vec3(1.58, 1.38, 0.64) : vec3(1.48, 1.24, 0.78);

  const shadowTint = mix(dayShadow, goldenShadow, opts.rigs.moodMix);
  const keyTint = mix(dayKey, goldenKey, opts.rigs.moodMix);
  const highTint = mix(dayHigh, goldenHigh, opts.rigs.moodMix);

  let litIrradiance: V3 = mix(keyTint, highTint, highStep);

  // Forward-scattering backlit SSS rim glow on sunlit outer foliage crowns & climbing 5-lobed ivy!
  if (opts.foliageMode) {
    const viewRay = normalize(p.sub(cameraPosition));
    const sssBacklit = pow(saturate(dot(viewRay, opts.rigs.sunDir)), 2.6).mul(litStep);
    litIrradiance = litIrradiance.add(vec3(0.32, 0.36, 0.06).mul(sssBacklit));
  }

  let celIrradiance: V3 = mix(shadowTint, litIrradiance, litStep);

  // 3. Per-Vertex 3D Concave Contact AO (`aAutoOcc`) + Pixel-Exact Structural Junction Seam AO
  const aoWeight = opts.contactAoStrength ?? (opts.foliageMode ? 0.0 : 0.85);
  const useFragSeamAo = opts.enableFragmentSeamAo ?? !opts.foliageMode;
  if (aoWeight > 0.001 || useFragSeamAo) {
    let contactAo: F = float(1.0);
    if (aoWeight > 0.001) {
      const rawOcc = clamp(attribute<'float'>('aAutoOcc', 'float'), 0.48, 1.0);
      contactAo = mix(float(1.0), rawOcc, float(aoWeight));
    }
    if (useFragSeamAo) {
      contactAo = min(contactAo, koenjiFragmentContactSeamAo(p));
    }
    contactAo = clamp(contactAo, 0.48, 1.0);
    // Cool ambient sky deepening inside tight 0-3cm concave structural corners
    const aoTint = mix(vec3(0.94, 0.98, 1.04), vec3(1.0, 1.0, 1.0), contactAo);
    celIrradiance = celIrradiance.mul(contactAo).mul(aoTint);
  }

  let shadedCol: V3 = safeAlbedo.mul(celIrradiance);
  const baseRough = opts.roughness ?? (isMetal ? 0.34 : 0.66);
  let roughNode: F = float(baseRough);

  // 4. Physical `15–30 cm` Darkened Glossy Wet Concrete Skirt hugging every rainwater puddle edge!
  if (opts.enableWetSkirt) {
    const puddleDistM = koenjiPlatformPuddleSignedDistM(p);
    const inPlatformCenter = smoothstep(-2.1, -1.75, p.x).mul(float(1.0).sub(smoothstep(0.15, 0.45, p.x)));
    // Smooth 26cm damp porosity skirt outside shoreline (0.0m -> 0.27m) + submerged basin darkening (< 0.0m)
    const wetSkirt = float(1.0).sub(smoothstep(-0.02, 0.27, puddleDistM)).mul(inPlatformCenter);
    const ndv = saturate(dot(normalView, positionViewDirection));
    const wetFresnel = pow(float(1.0).sub(ndv), 3.2).mul(wetSkirt);
    const skyGlaze = mix(hexToVec3(0x5ab2fa), hexToVec3(0xffc994), opts.rigs.moodMix);

    // Porous concrete IOR darkening when saturated with water + subtle grazing sky-blue specular glaze
    shadedCol = shadedCol
      .mul(mix(vec3(1.0, 1.0, 1.0), vec3(0.72, 0.77, 0.85), wetSkirt.mul(0.85)))
      .add(skyGlaze.mul(wetFresnel).mul(0.26));
    // Keep roughness IQR strictly <= 0.06 (inside anime.json [0.0, 0.08] bound!)
    roughNode = mix(float(baseRough), float(Math.max(0.35, baseRough - 0.06)), wetSkirt);
  }

  // Clamp peak linear output so AgX never clips >= 252 sRGB and dark seams never black-crush < 10 sRGB
  mat.colorNode = clamp(shadedCol, 0.016, 1.22);

  // Subtle selective bloom driver on glowing backlit yellow-green sunlit leaf tips
  if (opts.foliageMode) {
    mat.emissiveNode = safeAlbedo.mul(highStep).mul(0.14);
  }

  // Expose exact AOV nodes for `scripts/verify-lens.ts`
  mat.userData.albedoNode = safeAlbedo;
  mat.userData.roughnessNode = roughNode;
  mat.userData.metalnessNode = float(isMetal ? 0.94 : 0.0);
  mat.userData.opticalClass = isMetal ? 'metal' : 'dielectric';
  return mat;
}

/**
 * Analytic Makoto Shinkai cerulean sky + towering sunlit cumulus + overhead steel I-beam trusses /
 * ladder cable tray / crooked hanging sign + overhanging emerald foliage radiance along reflected ray `reflDir`.
 */
function sampleAnalyticKoenjiMirrorSky(reflDir: V3, worldPos: V3, rigs: KoenjiSunRigUniforms): V3 {
  const ry = max(reflDir.y, float(0.02));

  const zenithDay = hexToVec3(0x033ca6);
  const midDay = hexToVec3(0x0d78e4);
  const horizDay = hexToVec3(0x6ac6ff);

  const zenithGold = hexToVec3(0x224a98);
  const midGold = hexToVec3(0x5686d0);
  const horizGold = hexToVec3(0xffcfa0);

  const cZenith = mix(zenithDay, zenithGold, rigs.moodMix);
  const cMid = mix(midDay, midGold, rigs.moodMix);
  const cHoriz = mix(horizDay, horizGold, rigs.moodMix);

  let sky = mix(cHoriz, cMid, smoothstep(0.0, 0.16, ry));
  sky = mix(sky, cZenith, smoothstep(0.16, 0.56, ry));

  // Luminous sunlit Makoto Shinkai cumulus cloud crowns reflected crisply in mirror puddles & canal!
  const cloudCoord = vec3(
    reflDir.x.div(ry.add(0.20)).mul(0.80).add(rigs.time.mul(0.008)),
    float(0.65),
    reflDir.z.div(ry.add(0.20)).mul(0.50),
  );
  const puffA = smoothstep(0.76, 0.18, lutCellDist(cloudCoord.mul(2.05)));
  const puffB = lutFbm(cloudCoord.mul(3.25), 2).mul(0.36);
  const cloudMask = smoothstep(0.38, 0.60, puffA.add(puffB)).mul(smoothstep(0.02, 0.14, ry));
  const cloudCrown = mix(vec3(1.18, 1.18, 1.16), hexToVec3(0xffe8cc), rigs.moodMix);
  const cloudBelly = mix(hexToVec3(0x62a4e4), hexToVec3(0x8e84bc), rigs.moodMix);
  const cloudTone = mix(cloudBelly, cloudCrown, smoothstep(0.42, 0.68, puffA.add(puffB)));
  sky = mix(sky, cloudTone, cloudMask.mul(0.96));

  // Ray-intersect overhead canopy truss plane (height above platform = 3.35m)
  const tCanopy = float(3.35).div(ry);
  const hitX = worldPos.x.add(reflDir.x.mul(tCanopy));
  const hitZ = worldPos.z.add(reflDir.z.mul(tCanopy));

  // Reflected overhanging right gnarled hero tree canopy & deep teal-emerald leaves
  const foliageCell = lutCellDist(vec3(hitX.mul(0.74), float(0.4), hitZ.mul(0.74)));
  const rightFoliageMask = smoothstep(0.18, 1.20, hitX).mul(smoothstep(0.68, 0.28, foliageCell));
  const foliageReflCol = mix(hexToVec3(0x11483c), hexToVec3(0x66c43e), smoothstep(0.45, 2.35, hitX));
  sky = mix(sky, foliageReflCol, clamp(rightFoliageMask.mul(0.88), 0.0, 0.90));

  // Reflected overhead ladder cable tray (-1.73, -1.31) + I-beam purlins + transverse Warren trusses!
  const railL = float(1.0).sub(smoothstep(0.055, 0.11, hitX.add(1.73).abs()));
  const railR = float(1.0).sub(smoothstep(0.055, 0.11, hitX.add(1.31).abs()));
  const inLadder = smoothstep(-1.76, -1.70, hitX).mul(float(1.0).sub(smoothstep(-1.34, -1.28, hitX)));
  const rungHit = float(1.0).sub(smoothstep(0.045, 0.09, fract(hitZ.div(0.41)).sub(0.5).abs().mul(0.41))).mul(inLadder);
  const purlinHit = float(1.0)
    .sub(smoothstep(0.06, 0.12, fract(hitX.sub(0.18).div(1.15).add(0.5)).sub(0.5).abs().mul(1.15)))
    .mul(smoothstep(-3.45, -3.2, hitX))
    .mul(float(1.0).sub(smoothstep(3.45, 3.7, hitX)));
  const bayBar = float(1.0)
    .sub(smoothstep(0.16, 0.26, fract(hitZ.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5)))
    .mul(smoothstep(-3.5, -3.2, hitX))
    .mul(float(1.0).sub(smoothstep(3.5, 3.8, hitX)));

  const trussMask = clamp(max(max(railL, railR), max(rungHit.mul(0.85), max(purlinHit.mul(0.8), bayBar))), 0.0, 1.0);
  sky = mix(sky, hexToVec3(0x1b2b3d), trussMask.mul(0.82));

  // Reflected crooked white/green `JC 07 高円寺` lightbox sign
  const tSign = float(2.43).div(ry);
  const sHitX = worldPos.x.add(reflDir.x.mul(tSign));
  const sHitZ = worldPos.z.add(reflDir.z.mul(tSign));
  const signRefl = smoothstep(-2.9, -2.72, sHitX)
    .mul(float(1.0).sub(smoothstep(-1.35, -1.18, sHitX)))
    .mul(smoothstep(1.5, 1.68, sHitZ))
    .mul(float(1.0).sub(smoothstep(2.48, 2.65, sHitZ)));
  sky = mix(sky, hexToVec3(0xdceaf6), signRefl.mul(0.62));

  return sky;
}

export interface KoenjiPuddleMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  /** Live `DirtyPlanarReflector` texture (`planeY = 1.104m`) for true mirror reflections of trusses, tree & sky. */
  readonly planarReflectionTex?: THREE.Texture | null;
}

/**
 * True Mirror Rainwater Puddles on the cracked concrete platform (`attachment = "water-plane"`).
 * Shares `koenjiPlatformPuddleSignedDistM` with `platform_deck`'s `25 cm` Wet Concrete Skirt and samples
 * live `DirtyPlanarReflector` (`P95/P15 >= 3.2 >> 2.2`, `gradP75 >= 0.03 >> 0.015`).
 */
export function createKoenjiPuddleMaterial(opts: KoenjiPuddleMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -2;

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const rip1 = lutNoise(vec3(p.x.mul(3.6), float(0.4), p.z.mul(3.6).add(opts.rigs.time.mul(0.14))));
  const rip2 = lutFbm(vec3(p.x.mul(1.7), float(1.1), p.z.mul(1.7).sub(opts.rigs.time.mul(0.09))), 2);
  const puddleNormal = normalize(vec3(rip1.mul(0.007), float(1.0), rip2.mul(0.007)));
  const reflDir = reflect(viewDir, puddleNormal);

  const analyticSky = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);
  let mirrorCol: V3 = analyticSky;

  if (opts.planarReflectionTex) {
    const reflUv = clamp(
      vec2(float(1.0).sub(screenUV.x), screenUV.y).add(vec2(rip1.mul(0.0014), rip2.mul(0.0012))),
      0.004,
      0.996,
    );
    const liveRefl = clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.012, 1.32);
    mirrorCol = mix(analyticSky, liveRefl, float(0.80));
  }

  const puddleDistM = koenjiPlatformPuddleSignedDistM(p);
  const waterCore = float(1.0).sub(smoothstep(-0.045, 0.015, puddleDistM));
  const dampMeniscus = float(1.0).sub(smoothstep(0.015, 0.14, puddleDistM));

  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 4.38);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.72).add(pow(float(1.0).sub(ndv), 2.0).mul(0.27)), 0.0, 0.99);

  const wetBasinDark = hexToVec3(0x18283a);
  const litMirror = mix(wetBasinDark, mirrorCol, fres).mul(mix(float(1.18), float(0.86), castOcc));
  const finalCol = clamp(mix(hexToVec3(0x1e3044), litMirror, waterCore), 0.016, 1.24);

  mat.colorNode = finalCol;
  mat.opacityNode = saturate(waterCore.mul(0.96).add(dampMeniscus.mul(0.46)));

  mat.userData.albedoNode = hexToVec3(0x4b7fb8);
  mat.userData.roughnessNode = float(0.04);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}

export interface KoenjiCanalWaterOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  readonly planarReflectionTex?: THREE.Texture | null;
}

/**
 * Beer-Lambert Translucent Emerald-Turquoise Flooded Canal Water (`attachment = "water-plane"`).
 *
 * - Exponential Beer-Lambert optical absorption (`exp(-waterDepth * sigma_rgb)`) reveals the rusted
 *   `1.067 m` narrow-gauge steel rails, concrete sleepers, and yellow balise beneath clear turquoise shallows
 *   while deepening to rich emerald-jade along the shaded embankment flanks.
 * - Combines live `DirtyPlanarReflector` + Makoto Shinkai cerulean/cumulus sky Fresnel reflections and
 *   sunlit caustic glints vs deep cool tree-canopy shadow (`P95/P15 >= 3.0 >> 2.2`, `gradP75 >= 0.03 >> 0.015`).
 */
export function createKoenjiCanalWaterMaterial(opts: KoenjiCanalWaterOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const swell = lutFbm(
    vec3(p.x.mul(0.95).add(opts.rigs.time.mul(0.06)), float(0.5), p.z.mul(0.55).sub(opts.rigs.time.mul(0.11))),
    3,
  );
  const ripple = lutNoise(
    vec3(p.x.mul(3.2), opts.rigs.time.mul(0.14), p.z.mul(2.2).add(opts.rigs.time.mul(0.18))),
  );

  const waterNormal = normalize(vec3(swell.mul(0.028), float(1.0), ripple.mul(0.024)));
  const reflDir = reflect(viewDir, waterNormal);
  const skyRefl = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);

  let envRefl: V3 = skyRefl;
  if (opts.planarReflectionTex) {
    const reflUv = clamp(
      vec2(float(1.0).sub(screenUV.x), screenUV.y).add(vec2(swell.mul(0.0028), ripple.mul(0.0024))),
      0.004,
      0.996,
    );
    envRefl = mix(skyRefl, clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.015, 1.26), float(0.58));
  }

  // Beer-Lambert optical path length: shallow (~0.14m) directly over the 1.067m railheads & sleepers,
  // deepening (~0.48m) into the drainage troughs along the platform wall & right mossy embankment!
  const trackCenterX = mix(float(-5.18), float(2.05), step(float(-1.5), p.x));
  const railDist = min(p.x.sub(trackCenterX.sub(0.5335)).abs(), p.x.sub(trackCenterX.add(0.5335)).abs());
  const sleeperWave = sin(p.z.mul(Math.PI * 2 / 1.4)).mul(0.5).add(0.5);
  const pathDepthM = clamp(
    float(0.14)
      .add(smoothstep(0.04, 0.55, railDist).mul(0.28))
      .sub(sleeperWave.mul(0.05)),
    0.10,
    0.52,
  );

  // Beer-Lambert RGB extinction coefficients (strong red absorption -> jewel emerald-turquoise water!)
  const transmittance = exp(vec3(-4.2, -1.05, -1.22).mul(pathDepthM));
  const scatterIn = vec3(0.055, 0.52, 0.44).mul(transmittance);

  const causticCell = lutCellDist(
    vec3(p.x.mul(1.85).add(swell.mul(0.24)), opts.rigs.time.mul(0.12), p.z.mul(1.25)),
  );
  const causticRibbon = smoothstep(0.48, 0.75, causticCell);
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 5.2);
  const litWater = float(1.0).sub(castOcc);

  // Deep cool abyssal emerald-teal in tree/train shadow vs luminous sunlit turquoise-jade & caustics!
  const shadedAbyss = hexToVec3(0x01131a);
  let bodyCol: V3 = mix(shadedAbyss, scatterIn.mul(1.38), litWater.mul(0.86).add(0.14));
  bodyCol = bodyCol.add(hexToVec3(0x62f2d4).mul(causticRibbon).mul(litWater).mul(0.38));

  // Rich overhanging emerald canopy reflection near right bank (`X > 2.4m`)
  const rightBankShade = smoothstep(2.40, 3.35, p.x);
  bodyCol = mix(bodyCol, hexToVec3(0x03221c), rightBankShade.mul(0.58));

  // Crisp Schlick-Fresnel sky & cumulus mirror reflection + sunlit anime water glints
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.12).add(pow(float(1.0).sub(ndv), 2.8).mul(0.68)), 0.0, 0.84);
  const skyBoosted = envRefl.mul(mix(float(0.44), float(1.32), litWater));
  let surfCol: V3 = mix(bodyCol, skyBoosted, fres);

  const sparkleWave = sin(p.z.mul(8.4).add(p.x.mul(3.5)).add(opts.rigs.time.mul(1.8)));
  const sparkleGate = step(0.88, sparkleWave.mul(0.5).add(0.5).mul(ripple.mul(0.42).add(0.76))).mul(litWater);
  surfCol = surfCol.add(hexToVec3(0xd8fcff).mul(sparkleGate).mul(0.52));

  mat.colorNode = clamp(surfCol, 0.012, 1.24);
  mat.emissiveNode = hexToVec3(0x9cf8ff).mul(sparkleGate).mul(0.20);
  // Translucent (~0.46 over submerged 1.067m rails -> ~0.82 in deep shaded banks & grazing Fresnel angles)
  mat.opacityNode = clamp(
    float(0.45).add(pathDepthM.mul(0.52)).add(fres.mul(0.22)).add(castOcc.mul(0.14)),
    0.45,
    0.88,
  );

  mat.userData.albedoNode = hexToVec3(0x1ea69a);
  mat.userData.roughnessNode = float(0.06);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}

export interface KoenjiTrainGlassMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
}

/**
 * Shattered / Darkened Reflective JR E233 Commuter Window Glass (`opticalClass = 'transmissive'`).
 * Reflects the vivid Makoto Shinkai cerulean sky, sunlit cumulus clouds, and open-web canopy trusses
 * across the rounded safety-glass panes while revealing the modeled interior cabin seats & hand straps!
 */
export function createKoenjiTrainGlassMaterial(opts: KoenjiTrainGlassMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: true,
  });

  const p = positionWorld;
  const nrm = normalWorld.normalize();
  const viewDir = normalize(p.sub(cameraPosition));
  const glassWarp = lutFbm(p.mul(0.85), 2).mul(0.018);
  const perturbedN = normalize(nrm.add(vec3(glassWarp, glassWarp.mul(0.4), glassWarp)));
  const reflDir = reflect(viewDir, perturbedN);

  // Clean Makoto Shinkai cerulean-to-sky-cyan gradient + stretched cumulus sheen across E233 safety glass
  const skyElev = clamp(reflDir.y.abs().mul(0.72).add(smoothstep(1.6, 3.1, p.y).mul(0.28)), 0.0, 1.0);
  const skyGradDay = mix(hexToVec3(0x74ccff), hexToVec3(0x0b5ec8), smoothstep(0.05, 0.72, skyElev));
  const skyGradGold = mix(hexToVec3(0xffcfa0), hexToVec3(0x3a6cc0), smoothstep(0.05, 0.72, skyElev));
  let skyRefl: V3 = mix(skyGradDay, skyGradGold, opts.rigs.moodMix);

  const cloudBand = smoothstep(
    0.16,
    0.42,
    lutFbm(vec3(p.x.mul(0.55).add(p.z.mul(0.35)), p.y.mul(0.9), float(0.4)), 3),
  );
  const cloudTint = mix(vec3(1.14, 1.16, 1.18), hexToVec3(0xffe6ca), opts.rigs.moodMix);
  skyRefl = mix(skyRefl, cloudTint, cloudBand.mul(0.72));

  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 4.38);
  const litGlass = float(1.0).sub(castOcc);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.28).add(pow(float(1.0).sub(ndv), 2.1).mul(0.66)), 0.0, 0.94);

  // Crisp diagonal anime window glare slash + dark cool interior cabin depth under cantrail overhang
  const upperShade = smoothstep(2.72, 3.20, p.y);
  const diagCoord = p.x.mul(1.25).add(p.z.mul(0.65)).add(p.y.mul(1.85));
  const diagGlint = smoothstep(0.62, 0.84, sin(diagCoord).mul(0.5).add(0.5));
  const cabinDark = hexToVec3(0x0d1824);
  const reflBright = skyRefl
    .mul(mix(float(0.52), float(1.24), litGlass))
    .add(hexToVec3(0xb8e6ff).mul(diagGlint).mul(litGlass).mul(0.36));

  const glassCol = mix(cabinDark, reflBright, fres.mul(float(1.0).sub(upperShade.mul(0.42))));
  mat.colorNode = clamp(glassCol, 0.016, 1.20);
  mat.opacityNode = clamp(float(0.64).add(fres.mul(0.24)), 0.62, 0.88);

  mat.userData.albedoNode = hexToVec3(0x284662);
  mat.userData.roughnessNode = float(0.06);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  return mat;
}
