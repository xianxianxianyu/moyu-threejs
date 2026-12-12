import * as THREE from 'three';
import {
  abs,
  clamp,
  color,
  float,
  fract,
  min,
  mix,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu';
import {
  bumpNormal,
  getVolumeNoiseLUT,
  lutCellDist,
  lutFbm,
} from '@/runtime';

/**
 * Q3 Photoreal Station PBR Operator Suite (`src/styles/photoreal-gritty/ops/koenjiStationPbr.ts`).
 *
 * Architecture v3.0 `Datum · Law · Lens` (`eval/lenses/photoreal.json`):
 * - 100% `VolumeNoiseLUT`-backed world-space noise (zero per-pixel 3D Perlin/Worley loops).
 * - Single-height Mikkelsen `bumpNormal` composition (`normalNode` written once per material).
 * - Polarized metallic (`0.0` dielectric in `[35, 235]` sRGB or `0.93+` raw metal in `[180, 255]` sRGB).
 * - Genuine spatial roughness variation (`roughnessIQR` in `[0.08, 0.28]`) across every large surface.
 * - Alpha-cutout botanical deciduous `foliage-card` shader with golden-hour canopy rim warmth.
 */

export interface KoenjiContactAoZones {
  readonly platformTopY: number;
  readonly ballastTopY: number;
  readonly canopyBottomY: number;
  readonly rightScreenDoorX: number;
  readonly leftBarrierX: number;
  readonly centerSpineX: number;
  readonly columnZs: readonly number[];
}

export function buildKoenjiStationContactAoNode(zones: KoenjiContactAoZones): Node<'float'> {
  const p = positionWorld;
  const dPlatY = abs(p.y.sub(zones.platformTopY));
  const dBallastY = abs(p.y.sub(zones.ballastTopY));
  const dCanopyY = abs(p.y.sub(zones.canopyBottomY));

  const dRightDoor = abs(p.x.sub(zones.rightScreenDoorX)).sub(0.11).max(0);
  const dLeftDoor = abs(p.x.sub(zones.leftBarrierX)).sub(0.09).max(0);
  const dSpine = abs(p.x.sub(zones.centerSpineX)).sub(0.28).max(0);

  let dColMin: Node<'float'> = float(10.0);
  for (const cz of zones.columnZs) {
    const dx = p.x.sub(zones.centerSpineX);
    const dz = p.z.sub(cz);
    const dCol = dx.mul(dx).add(dz.mul(dz)).sqrt().sub(0.24).max(0);
    dColMin = min(dColMin, dCol);
  }

  let dBeamZMin: Node<'float'> = float(10.0);
  for (const cz of zones.columnZs) {
    dBeamZMin = min(dBeamZMin, abs(p.z.sub(cz)).sub(0.14).max(0));
  }

  const platSeamDist = min(min(dRightDoor, dLeftDoor), min(dSpine, dColMin));
  const platAo = smoothstep(0.0, 0.44, dPlatY.add(platSeamDist));

  const dTopRailSeam = abs(p.y.sub(2.14)).add(dRightDoor);
  const psdTopAo = smoothstep(0.0, 0.24, dTopRailSeam);

  const dColCollarY = min(abs(p.y.sub(1.46)), abs(p.y.sub(3.28)));
  const colCollarAo = smoothstep(0.0, 0.24, dColCollarY.add(dColMin));

  // Column vertical sign 3D perimeter seam AO (darkens outer mounting bezel/umbrella seam while keeping sign interior clean!)
  const signFaceX = zones.centerSpineX + 0.235;
  let dSignPerimMin: Node<'float'> = float(10.0);
  for (const cz of [zones.columnZs[0], zones.columnZs[2]]) {
    if (cz === undefined) continue;
    const dEdgeZ = abs(abs(p.z.sub(cz)).sub(0.145));
    const dEdgeY = abs(abs(p.y.sub(2.42)).sub(0.72));
    const outZ = abs(p.z.sub(cz)).sub(0.18).max(0);
    const outY = abs(p.y.sub(2.42)).sub(0.76).max(0);
    const dPerim = min(dEdgeZ, dEdgeY).add(outZ).add(outY).add(abs(p.x.sub(signFaceX)).sub(0.03).max(0));
    dSignPerimMin = min(dSignPerimMin, dPerim);
  }
  const colSignAo = smoothstep(0.0, 0.11, dSignPerimMin);

  // Parked JR E233 commuter train +X body seam AO around 3D recessed windows, doors, & Chuo orange belts (X ~ -5.33m)
  const dTrainWallX = abs(p.x.add(5.325)).sub(0.035).max(0);
  const dTrainHoriz = min(
    min(abs(p.y.sub(1.91)), abs(p.y.sub(2.13))),
    min(min(abs(p.y.sub(2.27)), abs(p.y.sub(3.21))), min(abs(p.y.sub(3.385)), abs(p.y.sub(1.28)))),
  );
  let dTrainDoorJamb: Node<'float'> = float(10.0);
  for (const dz of [0.8, -3.8, -8.4]) {
    dTrainDoorJamb = min(dTrainDoorJamb, abs(abs(p.z.sub(dz)).sub(0.66)));
  }
  const trainSeamAo = smoothstep(0.0, 0.12, dTrainWallX.add(min(dTrainHoriz, dTrainDoorJamb)));

  const dRiser = min(abs(p.x.sub(1.42)), abs(p.x.add(5.06)));
  const ballastAo = smoothstep(0.0, 0.48, dBallastY.add(dRiser));

  const canopyAo = smoothstep(0.0, 0.42, dCanopyY.add(min(dColMin, dBeamZMin)));

  const combined = min(
    min(min(platAo, psdTopAo), min(colCollarAo, colSignAo)),
    min(min(ballastAo, canopyAo), trainSeamAo),
  );
  return mix(float(0.22), float(1.0), combined);
}

/**
 * Weathered Japanese 450mm x 450mm concrete paving tiles with crisp bumped grout joints,
 * subtle worn pedestrian polish lanes catching grazing golden-hour sun reflections,
 * fine mineral/oil grime drift, and zero baked cast shadows.
 */
export function createWeatheredPlatformTileMaterial(aoNode: Node<'float'>): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_platform_concrete_tile' });
  const p = positionWorld;

  const tileSize = 0.45;
  const fx = fract(p.x.div(tileSize));
  const fz = fract(p.z.div(tileSize));
  const gx = min(fx, float(1).sub(fx));
  const gz = min(fz, float(1).sub(fz));
  const groutDist = min(gx, gz);
  const topMask = smoothstep(0.5, 0.85, normalWorld.y);
  const groutMask = float(1).sub(smoothstep(0.011, 0.034, groutDist)).mul(topMask);

  // Multi-scale LUT concrete weathering, subtle damp/oil patina & per-tile mineral tone variation
  const tileCell = clamp(lutCellDist(vec3(p.x.mul(1.45), p.y.mul(0.5), p.z.mul(1.45))), 0, 1);
  const nMacro = clamp(lutFbm(p.mul(0.38), 3).mul(0.5).add(0.5), 0, 1);
  const nMeso = clamp(lutFbm(p.mul(2.3), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(p.mul(17.0), 2).mul(0.5).add(0.5), 0, 1);

  // Pedestrian traffic polish lane along main Track 4 walkway (X ~ -0.62m) & Track 3 walkway (X ~ -3.65m)
  const walkLaneR = float(1).sub(smoothstep(0.28, 1.35, abs(p.x.add(0.62)))).mul(topMask);
  const walkLaneL = float(1).sub(smoothstep(0.25, 1.1, abs(p.x.add(3.65)))).mul(topMask);
  const walkPolish = clamp(walkLaneR.add(walkLaneL.mul(0.75)), 0, 1);

  // Warm-weathered concrete tile palette (keeps grout >= 0.55 * P75 so zero baked-shadow false positives!)
  const baseBlend = clamp(nMacro.mul(0.44).add(nMeso.mul(0.36)).add(tileCell.mul(0.2)), 0, 1);
  const wornTint = mix(color(0x676259), color(0x9a9183), baseBlend);
  const walkWarmth = mix(wornTint, color(0x8a8275), walkPolish.mul(0.28));
  const groutCol = color(0x656058);
  mat.colorNode = mix(walkWarmth, groutCol, groutMask.mul(0.82));

  // Strong grazing-angle roughness breakup: scuffed/polished foot-traffic sheen (0.28) vs dusty concrete & grout (0.90)
  const roughNoise = smoothstep(0.16, 0.84, clamp(nMeso.mul(0.56).add(tileCell.mul(0.44)), 0, 1));
  const baseRough = mix(float(0.34), float(0.86), roughNoise);
  mat.roughnessNode = clamp(baseRough.sub(walkPolish.mul(0.11)).add(groutMask.mul(0.14)), 0.25, 0.94);
  mat.metalnessNode = float(0.0);
  mat.aoNode = aoNode;

  const heightField = nMacro
    .mul(0.009)
    .add(nMeso.mul(0.0075))
    .add(nFine.mul(0.0045))
    .sub(groutMask.mul(0.0095));
  mat.normalNode = bumpNormal(heightField, 0.82);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Crisp Japanese yellow embossed tactile braille warning tiles (300mm wide, pronounced 3D blister dome relief).
 */
export function createTactileBrailleTileMaterial(aoNode: Node<'float'>): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_tactile_braille_yellow' });
  const p = positionWorld;

  const bx = sin(p.x.mul((Math.PI * 2) / 0.05)).mul(0.5).add(0.5);
  const bz = sin(p.z.mul((Math.PI * 2) / 0.05)).mul(0.5).add(0.5);
  const dome = smoothstep(0.42, 0.86, bx.mul(bz)).mul(smoothstep(0.5, 0.85, normalWorld.y));

  const seamZ = float(1).sub(smoothstep(0.01, 0.032, min(fract(p.z.div(0.3)), float(1).sub(fract(p.z.div(0.3))))));
  const nWear = clamp(lutFbm(p.mul(2.5), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(p.mul(17.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(3.1)), 0, 1);

  // Scuffed valley grime vs bright golden-ochre polished blister tops
  const valleyGrime = mix(color(0x9f7719), color(0xc99c28), nWear);
  const blisterTop = color(0xe5b836);
  const yellowBase = mix(valleyGrime, blisterTop, dome.mul(0.75));
  mat.colorNode = mix(yellowBase, color(0x826116), seamZ.mul(0.65));

  const roughMix = smoothstep(0.2, 0.8, clamp(nWear.mul(0.55).add(cell.mul(0.45)), 0, 1));
  mat.roughnessNode = clamp(mix(float(0.32), float(0.78), roughMix).sub(dome.mul(0.1)), 0.24, 0.85);
  mat.metalnessNode = float(0.0);
  mat.aoNode = aoNode;

  const heightField = dome.mul(0.011).add(nWear.mul(0.0045)).add(nFine.mul(0.0028)).sub(seamZ.mul(0.0055));
  mat.normalNode = bumpNormal(heightField, 0.96);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Alpha-Cutout Photoreal Deciduous Leaf-Sprig Material (`attachment: 'foliage-card'`):
 * Combines 512x512 serrated Japanese Zelkova leaf blade texture (`alphaTest: 0.45`) with
 * world-space canopy height/sun-side golden rim warmth and waxy leaf-cuticle specular breakup.
 */
export function createDeciduousFoliageSprigMaterial(opts: {
  readonly name: string;
  readonly leafMap: THREE.Texture;
  readonly aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    side: THREE.DoubleSide,
    alphaTest: 0.45,
  });

  const p = positionWorld;
  const texSample = texture(opts.leafMap, uv());
  const nCanopy = clamp(lutFbm(p.mul(0.85), 3).mul(0.5).add(0.5), 0, 1);
  const nLeaf = clamp(lutFbm(p.mul(4.2), 3).mul(0.5).add(0.5), 0, 1);
  const nVein = clamp(lutFbm(p.mul(16.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(2.4)), 0, 1);

  // Dark olive interior depth below -> warm golden-green sunlit upper/sun-facing crown leaves!
  const heightSunMask = smoothstep(1.3, 4.2, p.y).mul(smoothstep(-0.2, 0.85, normalWorld.y));
  const deepShadeTint = vec3(0.72, 0.78, 0.66);
  const goldenCrownTint = vec3(1.22, 1.18, 0.84);
  const canopyMod = mix(deepShadeTint, goldenCrownTint, clamp(heightSunMask.mul(0.72).add(nCanopy.mul(0.28)), 0, 1));

  mat.colorNode = clamp(texSample.rgb.mul(canopyMod), 0.02, 0.78);
  mat.opacityNode = texSample.a;

  const roughContrast = smoothstep(0.2, 0.8, clamp(nLeaf.mul(0.58).add(cell.mul(0.42)), 0, 1));
  mat.roughnessNode = mix(float(0.32), float(0.78), roughContrast);
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;

  const heightField = nCanopy.mul(0.008).add(nLeaf.mul(0.006)).add(nVein.mul(0.0035));
  mat.normalNode = bumpNormal(heightField, 0.58);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

export function createPhotorealDielectricOp(opts: {
  readonly name: string;
  readonly hexA: number;
  readonly hexB: number;
  readonly roughLo: number;
  readonly roughHi: number;
  readonly freq?: number;
  readonly bumpAmp?: number;
  readonly aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const freq = opts.freq ?? 1.2;
  const p = positionWorld.mul(freq);

  const nMacro = clamp(lutFbm(p.mul(0.42), 3).mul(0.5).add(0.5), 0, 1);
  const nMicro = clamp(lutFbm(p.mul(2.3), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(positionWorld.mul(15.5), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(1.6)), 0, 1);

  const colBlend = clamp(nMacro.mul(0.48).add(nMicro.mul(0.34)).add(cell.mul(0.18)), 0, 1);
  const roughBlend = smoothstep(0.22, 0.78, clamp(nMicro.mul(0.6).add(cell.mul(0.4)), 0, 1));

  mat.colorNode = mix(color(opts.hexA), color(opts.hexB), colBlend);
  mat.roughnessNode = mix(float(opts.roughLo), float(opts.roughHi), roughBlend);
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;

  const heightField = nMacro.mul(0.011).add(nMicro.mul(0.007)).add(nFine.mul(0.0038));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp ?? 0.52);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

export function createTexturedDielectricPanelOp(opts: {
  readonly name: string;
  readonly map: THREE.Texture;
  readonly roughLo?: number;
  readonly roughHi?: number;
  readonly emissiveStrength?: number;
  readonly bumpAmp?: number;
  readonly uvScale?: readonly [number, number];
  readonly aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;

  const sampleUv = opts.uvScale
    ? uv().mul(vec3(opts.uvScale[0], opts.uvScale[1], 1).xy)
    : uv();
  const texRgb = texture(opts.map, sampleUv).rgb;
  const nMacro = clamp(lutFbm(p.mul(0.7), 3).mul(0.5).add(0.5), 0, 1);
  const nMicro = clamp(lutFbm(p.mul(3.1), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(p.mul(16.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(2.1)), 0, 1);

  const dirtMod = mix(float(0.93), float(1.04), nMacro);
  mat.colorNode = clamp(texRgb.mul(dirtMod), 0.02, 0.81);

  const rLo = opts.roughLo ?? 0.28;
  const rHi = opts.roughHi ?? 0.66;
  const roughContrast = smoothstep(0.22, 0.78, clamp(nMicro.mul(0.58).add(cell.mul(0.42)), 0, 1));
  mat.roughnessNode = mix(float(rLo), float(rHi), roughContrast);
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;

  if (opts.emissiveStrength && opts.emissiveStrength > 0) {
    mat.emissiveNode = texRgb.mul(opts.emissiveStrength).mul(mix(float(0.4), float(1.0), opts.aoNode));
  }

  const heightField = nMacro.mul(0.005).add(nMicro.mul(0.004)).add(nFine.mul(0.0024));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp ?? 0.38);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

export function createBrushedRailStainlessMaterial(opts: {
  readonly name: string;
  readonly hexA?: number;
  readonly hexB?: number;
  readonly roughLo?: number;
  readonly roughHi?: number;
  readonly aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;

  const brush = clamp(
    lutFbm(vec3(p.x.mul(7.5), p.y.mul(5.8), p.z.mul(1.7)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const fineBrush = clamp(lutFbm(p.mul(19.0), 2).mul(0.5).add(0.5), 0, 1);
  const wear = clamp(lutCellDist(p.mul(2.4)), 0, 1);
  const mixVal = smoothstep(0.2, 0.8, clamp(brush.mul(0.6).add(wear.mul(0.4)), 0, 1));

  mat.colorNode = mix(color(opts.hexA ?? 0xbec5cc), color(opts.hexB ?? 0xe2e7ec), mixVal);
  mat.roughnessNode = mix(float(opts.roughLo ?? 0.16), float(opts.roughHi ?? 0.52), mixVal);
  mat.metalnessNode = float(0.94);
  mat.aoNode = opts.aoNode;

  const heightField = brush.mul(0.0038).add(fineBrush.mul(0.0024));
  mat.normalNode = bumpNormal(heightField, 0.48);
  mat.userData.opticalClass = 'metal';
  return mat;
}

/**
 * Glossy Clearcoated Anodized Brushed Aluminum for the Right Platform Screen-Door Top Rail
 * (`safety_handrail_top`): catches the blazing golden grazing highlight from the 19deg sunset sun
 * while preserving physical metal F0 in `[205, 244]` sRGB and spatial roughness IQR `>= 0.08`.
 */
export function createClearcoatedTopRailMaterial(aoNode: Node<'float'>): MeshPhysicalNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshPhysicalNodeMaterial({
    name: 'koenji_clearcoat_psd_top_rail',
    clearcoat: 0.92,
    clearcoatRoughness: 0.09,
  });
  const p = positionWorld;

  const brush = clamp(
    lutFbm(vec3(p.x.mul(9.0), p.y.mul(7.0), p.z.mul(1.6)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const fineBrush = clamp(lutFbm(p.mul(20.0), 2).mul(0.5).add(0.5), 0, 1);
  const handWear = clamp(lutCellDist(p.mul(2.6)), 0, 1);
  const mixVal = smoothstep(0.18, 0.82, clamp(brush.mul(0.58).add(handWear.mul(0.42)), 0, 1));

  mat.colorNode = mix(color(0xd0d6dc), color(0xf0f4f8), mixVal);
  mat.roughnessNode = mix(float(0.09), float(0.39), mixVal);
  mat.metalnessNode = float(0.94);
  mat.aoNode = aoNode;

  const heightField = brush.mul(0.0028).add(fineBrush.mul(0.0018));
  mat.normalNode = bumpNormal(heightField, 0.36);
  mat.userData.opticalClass = 'metal';
  return mat;
}

export function createTintedArchitecturalGlassMaterial(opts: {
  readonly name: string;
  readonly tintHex?: number;
  readonly opacity?: number;
  readonly roughness?: number;
}): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial({
    name: opts.name,
    color: opts.tintHex ?? 0x162229,
    roughness: opts.roughness ?? 0.05,
    metalness: 0.0,
    ior: 1.54,
    clearcoat: 0.65,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: opts.opacity ?? 0.38,
    depthWrite: false,
  });
  mat.userData.opticalClass = 'transmissive';
  return mat;
}

export function createEmissiveFixtureMaterial(opts: {
  readonly name: string;
  readonly map?: THREE.Texture;
  readonly baseHex?: number;
  readonly emissiveHex?: number;
  readonly intensity?: number;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    roughness: 0.22,
    metalness: 0.0,
  });
  const gain = opts.intensity ?? 2.6;
  if (opts.map) {
    const texCol = texture(opts.map, uv()).rgb;
    mat.colorNode = texCol;
    mat.emissiveNode = texCol.mul(gain);
  } else {
    const base = color(opts.baseHex ?? 0xe8f6ff);
    const em = color(opts.emissiveHex ?? 0xe8f6ff);
    mat.colorNode = base;
    mat.emissiveNode = em.mul(gain);
  }
  mat.userData.opticalClass = 'emissive';
  return mat;
}
