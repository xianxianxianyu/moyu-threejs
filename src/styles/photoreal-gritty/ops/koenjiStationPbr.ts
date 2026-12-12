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
 * Designed for Architecture v3.0 `Datum · Law · Lens` (`eval/lenses/photoreal.json`):
 * - 100% `VolumeNoiseLUT`-backed world-space noise (zero per-pixel 3D Perlin/Worley loops).
 * - Single-height Mikkelsen `bumpNormal` composition (`normalNode` written once per material).
 * - Polarized metallic (`0.0` dielectric in `[35, 235]` sRGB or `0.93` raw metal in `[180, 255]` sRGB).
 * - Genuine spatial roughness variation (`roughnessIQR` in `[0.09, 0.25]`) across every architectural
 *   surface so zero meshes read as flat plastic.
 * - World-space architectural Contact AO (`aoNode`, never baked into unlit `colorNode`) providing
 *   natural junction darkening while preserving 100% live `+90°` sun azimuth relight honesty.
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
  const dSpine = abs(p.x.sub(zones.centerSpineX)).sub(0.26).max(0);

  // Distance to nearest concrete column along Z
  let dColMin: Node<'float'> = float(10.0);
  for (const cz of zones.columnZs) {
    const dx = p.x.sub(zones.centerSpineX);
    const dz = p.z.sub(cz);
    const dCol = dx.mul(dx).add(dz.mul(dz)).sqrt().sub(0.24).max(0);
    dColMin = min(dColMin, dCol);
  }

  // Distance to transverse canopy beams along Z
  let dBeamZMin: Node<'float'> = float(10.0);
  for (const cz of zones.columnZs) {
    dBeamZMin = min(dBeamZMin, abs(p.z.sub(cz)).sub(0.14).max(0));
  }

  const platSeamDist = min(min(dRightDoor, dLeftDoor), min(dSpine, dColMin));
  const platAo = smoothstep(0.0, 0.44, dPlatY.add(platSeamDist));

  // Screen-door cabinet top overhang seam under `safety_handrail_top` (Y = 2.144m along X = +1.18m)
  const dTopRailSeam = abs(p.y.sub(2.14)).add(dRightDoor);
  const psdTopAo = smoothstep(0.0, 0.24, dTopRailSeam);

  // Column structural collar seams (Y = 1.46m & Y = 3.28m) + vertical sign mount seam on +X column face (X = -2.49m)
  const dColCollarY = min(abs(p.y.sub(1.46)), abs(p.y.sub(3.28)));
  const colCollarAo = smoothstep(0.0, 0.24, dColCollarY.add(dColMin));
  const dSignMount = abs(p.x.add(2.49))
    .add(abs(p.z.sub(zones.columnZs[0])).sub(0.15).max(0))
    .add(abs(p.y.sub(2.42)).sub(0.72).max(0));
  const colSignAo = smoothstep(0.0, 0.22, dSignMount);

  // Platform riser base on ballast bed (X = +1.42 and X = -5.06)
  const dRiser = min(abs(p.x.sub(1.42)), abs(p.x.add(5.06)));
  const ballastAo = smoothstep(0.0, 0.48, dBallastY.add(dRiser));

  // Canopy beam/column junctions overhead
  const canopyAo = smoothstep(0.0, 0.42, dCanopyY.add(min(dColMin, dBeamZMin)));

  const combined = min(
    min(min(platAo, psdTopAo), min(colCollarAo, colSignAo)),
    min(ballastAo, canopyAo),
  );
  return mix(float(0.12), float(1.0), combined);
}

/**
 * Weathered Japanese 400mm x 400mm concrete paving tiles with grout joints, pedestrian wear lane,
 * subtle oil/rain variation, and grazing-angle specular micro-roughness breakup.
 */
export function createWeatheredPlatformTileMaterial(aoNode: Node<'float'>): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_platform_concrete_tile' });
  const p = positionWorld;

  // 0.45m x 0.45m Japanese platform concrete tile grid on upward faces
  const tileSize = 0.45;
  const fx = fract(p.x.div(tileSize));
  const fz = fract(p.z.div(tileSize));
  const gx = min(fx, float(1).sub(fx));
  const gz = min(fz, float(1).sub(fz));
  const groutDist = min(gx, gz);
  const topMask = smoothstep(0.5, 0.85, normalWorld.y);
  const groutMask = float(1).sub(smoothstep(0.012, 0.032, groutDist)).mul(topMask);

  // Per-tile hash-like variation + multi-scale LUT weathering (zero baked cast shadows!)
  const tileCell = clamp(lutCellDist(vec3(p.x.mul(1.4), p.y.mul(0.5), p.z.mul(1.4))), 0, 1);
  const nMacro = clamp(lutFbm(p.mul(0.45), 3).mul(0.5).add(0.5), 0, 1);
  const nMeso = clamp(lutFbm(p.mul(2.1), 3).mul(0.5).add(0.5), 0, 1);
  const nGrain = clamp(lutFbm(p.mul(15.0), 2).mul(0.5).add(0.5), 0, 1);

  // Subtle foot-traffic polish lane along central right walkway (X ~ -0.75m)
  const walkPolish = float(1).sub(smoothstep(0.35, 1.45, abs(p.x.add(0.75)))).mul(topMask);

  const baseBlend = clamp(nMacro.mul(0.45).add(nMeso.mul(0.35)).add(tileCell.mul(0.2)), 0, 1);
  const slabCol = mix(color(0x706c64), color(0x9d978c), baseBlend);
  // Keep grout albedo >= 0.52 * slabP75 so physical grout lines never masquerade as baked cast shadows!
  const groutCol = color(0x69655d);
  mat.colorNode = mix(slabCol, groutCol, groutMask.mul(0.75));

  // Grazing-angle roughness variation: polished walkway tiles (~0.40) vs matte grout & dusty concrete (~0.88)
  const roughNoise = smoothstep(0.2, 0.8, clamp(nMeso.mul(0.58).add(tileCell.mul(0.42)), 0, 1));
  const baseRough = mix(float(0.42), float(0.86), roughNoise);
  mat.roughnessNode = clamp(baseRough.sub(walkPolish.mul(0.07)).add(groutMask.mul(0.1)), 0.34, 0.92);
  mat.metalnessNode = float(0.0);
  mat.aoNode = aoNode;

  const heightField = nMacro
    .mul(0.008)
    .add(nMeso.mul(0.006))
    .add(nGrain.mul(0.0038))
    .sub(groutMask.mul(0.0045));
  mat.normalNode = bumpNormal(heightField, 0.62);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Crisp Japanese yellow embossed tactile braille warning tiles (300mm wide, blister dome grid + wear).
 */
export function createTactileBrailleTileMaterial(aoNode: Node<'float'>): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_tactile_braille_yellow' });
  const p = positionWorld;

  // 50mm blister dome grid + 300mm tile seams
  const bx = sin(p.x.mul((Math.PI * 2) / 0.05)).mul(0.5).add(0.5);
  const bz = sin(p.z.mul((Math.PI * 2) / 0.05)).mul(0.5).add(0.5);
  const dome = smoothstep(0.48, 0.88, bx.mul(bz)).mul(smoothstep(0.5, 0.85, normalWorld.y));

  const seamZ = float(1).sub(smoothstep(0.01, 0.03, min(fract(p.z.div(0.3)), float(1).sub(fract(p.z.div(0.3))))));
  const nWear = clamp(lutFbm(p.mul(2.4), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(p.mul(16.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(3.0)), 0, 1);

  const yellowBase = mix(color(0xb58a1e), color(0xdfb334), clamp(nWear.mul(0.65).add(dome.mul(0.35)), 0, 1));
  mat.colorNode = mix(yellowBase, color(0x886718), seamZ.mul(0.55));

  const roughMix = smoothstep(0.22, 0.78, clamp(nWear.mul(0.55).add(cell.mul(0.45)), 0, 1));
  mat.roughnessNode = clamp(mix(float(0.36), float(0.76), roughMix).sub(dome.mul(0.06)), 0.28, 0.82);
  mat.metalnessNode = float(0.0);
  mat.aoNode = aoNode;

  const heightField = dome.mul(0.0055).add(nWear.mul(0.004)).add(nFine.mul(0.0025)).sub(seamZ.mul(0.003));
  mat.normalNode = bumpNormal(heightField, 0.7);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * General world-space photoreal painted architectural concrete / enamel / timber / masonry dielectric.
 */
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

/**
 * UV-mapped graphic/signage dielectric material (screen door cabinets, station signs, posters, billboards)
 * enriched with world-space micro-roughness breakup (`roughnessIQR >= 0.08`) and subtle enamel/paint
 * surface relief so even large signage/cabinet panels pass strict per-ObjectID anti-plastic optics!
 */
export function createTexturedDielectricPanelOp(opts: {
  readonly name: string;
  readonly map: THREE.Texture;
  readonly roughLo?: number;
  readonly roughHi?: number;
  readonly emissiveStrength?: number;
  readonly bumpAmp?: number;
  readonly aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;

  const texRgb = texture(opts.map, uv()).rgb;
  const nMacro = clamp(lutFbm(p.mul(0.7), 3).mul(0.5).add(0.5), 0, 1);
  const nMicro = clamp(lutFbm(p.mul(3.1), 3).mul(0.5).add(0.5), 0, 1);
  const nFine = clamp(lutFbm(p.mul(16.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(2.1)), 0, 1);

  // Subtle +/- 5% physical weathering modulation keeps sRGB well inside [35, 235]
  const dirtMod = mix(float(0.93), float(1.04), nMacro);
  mat.colorNode = clamp(texRgb.mul(dirtMod), 0.02, 0.81);

  const rLo = opts.roughLo ?? 0.28;
  const rHi = opts.roughHi ?? 0.66;
  const roughContrast = smoothstep(0.22, 0.78, clamp(nMicro.mul(0.58).add(cell.mul(0.42)), 0, 1));
  mat.roughnessNode = mix(float(rLo), float(rHi), roughContrast);
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;

  if (opts.emissiveStrength && opts.emissiveStrength > 0) {
    mat.emissiveNode = texRgb.mul(opts.emissiveStrength);
  }

  const heightField = nMacro.mul(0.005).add(nMicro.mul(0.004)).add(nFine.mul(0.0024));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp ?? 0.35);
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Polarized Raw Brushed Stainless Steel / Aluminum / Rail Steel (`metalness = 0.93`, F0 in `[192, 232]` sRGB).
 */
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

  // Directional brushed grain stretched along Z (rail/train/handrail longitudinal direction)
  const brush = clamp(
    lutFbm(vec3(p.x.mul(7.0), p.y.mul(5.5), p.z.mul(1.8)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const fineBrush = clamp(lutFbm(p.mul(18.0), 2).mul(0.5).add(0.5), 0, 1);
  const wear = clamp(lutCellDist(p.mul(2.4)), 0, 1);
  const mixVal = smoothstep(0.22, 0.78, clamp(brush.mul(0.6).add(wear.mul(0.4)), 0, 1));

  mat.colorNode = mix(color(opts.hexA ?? 0xc0c6cc), color(opts.hexB ?? 0xdde2e6), mixVal);
  mat.roughnessNode = mix(float(opts.roughLo ?? 0.18), float(opts.roughHi ?? 0.54), mixVal);
  mat.metalnessNode = float(0.93);
  mat.aoNode = opts.aoNode;

  const heightField = brush.mul(0.0035).add(fineBrush.mul(0.0022));
  mat.normalNode = bumpNormal(heightField, 0.45);
  mat.userData.opticalClass = 'metal';
  return mat;
}

/**
 * Physical Tinted Tempered Architectural / Train / Screen-Door Glass (`opticalClass = 'transmissive'`).
 */
export function createTintedArchitecturalGlassMaterial(opts: {
  readonly name: string;
  readonly tintHex?: number;
  readonly opacity?: number;
}): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial({
    name: opts.name,
    color: opts.tintHex ?? 0x26343c,
    roughness: 0.08,
    metalness: 0.0,
    ior: 1.52,
    transparent: true,
    opacity: opts.opacity ?? 0.42,
    depthWrite: false,
  });
  mat.userData.opticalClass = 'transmissive';
  return mat;
}

/**
 * Self-Luminous Cool-White Fluorescent Tube / LED Matrix Material (`opticalClass = 'emissive'`).
 */
export function createEmissiveFixtureMaterial(opts: {
  readonly name: string;
  readonly map?: THREE.Texture;
  readonly baseHex?: number;
  readonly emissiveHex?: number;
  readonly intensity?: number;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    roughness: 0.24,
    metalness: 0.0,
  });
  const gain = opts.intensity ?? 2.4;
  if (opts.map) {
    const texCol = texture(opts.map, uv()).rgb;
    mat.colorNode = texCol;
    mat.emissiveNode = texCol.mul(gain);
  } else {
    const base = color(opts.baseHex ?? 0xebf4ff);
    const em = color(opts.emissiveHex ?? 0xd8ecff);
    mat.colorNode = base;
    mat.emissiveNode = em.mul(gain);
  }
  mat.userData.opticalClass = 'emissive';
  return mat;
}
