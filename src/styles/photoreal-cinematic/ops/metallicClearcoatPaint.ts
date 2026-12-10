import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  dot,
  float,
  floor,
  mix,
  mx_cell_noise_float,
  normalView,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
  step,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutCellDist, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const n01 = (x: F): F => x.mul(0.5).add(0.5);
const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));

export interface MetallicClearcoatPaintParams {
  P: V3;
  albedo: V3;
  albedoHex: string;
  roughnessRange: [number, number];
  clearcoat: number;
  clearcoatRoughnessRange: [number, number];
  wetness: F;
  stage6: boolean;
  stage7: boolean;
  pearl: boolean;
  metallic: number;
  envBoost: number;
}

export interface MetallicClearcoatPaintResult {
  albedo: V3;
  roughness: F;
  flakeHeight: F;
  clearcoat: number;
  clearcoatRoughness: F;
  clearcoatNormal: V3;
  specularIntensity?: F;
  specularColor?: V3;
  iridescence?: { strength: number; ior: number; thickness: F };
  envBoost?: number;
  notedLayers: string[];
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Dual-Layer Metallic Automotive Flake & Clearcoat Sheen.
 * Evaluates 900/m metallic flake micro-sparkle, R6 lacquer gleam & optional pearl interference,
 * R7 metallic base-coat grazing flop & hue-tinted F0 specular glints, and post-rain clearcoat beading.
 */
export function metallicClearcoatPaint(p: MetallicClearcoatPaintParams): MetallicClearcoatPaintResult {
  const notedLayers: string[] = [];
  const flake = mx_cell_noise_float(floor(p.P.mul(900)));
  const fl = flake.sub(0.5).mul(aaFactor(900));
  const flakeHeight = fl.mul(0.00002).add(lutFbm(p.P.mul(8), 2).mul(0.00006));

  let col = p.albedo.mul(fl.mul(0.12).add(1)).mul(lutFbm(p.P.mul(1.5), 2).mul(0.03).add(1));
  notedLayers.push('flakeSparkle');

  let rough = p.stage6
    ? rangeMix([0.18, 0.3], n01(lutFbm(p.P.mul(8), 2)).mul(0.6).add(flake.mul(0.4)))
    : rangeMix(p.roughnessRange, n01(lutFbm(p.P.mul(8), 2)).mul(0.7).add(flake.mul(0.3)));

  let specularIntensity: F | undefined;
  let specularColor: V3 | undefined;
  let iridescence: MetallicClearcoatPaintResult['iridescence'];
  let envBoost: number | undefined;

  if (p.stage6) {
    specularIntensity = float(1);
    specularColor = mix(vec3(1), vec3(1.6, 1.5, 1.35), step(0.985, flake).mul(aaFactor(900)));
    if (p.pearl) {
      iridescence = { strength: 0.35, ior: 1.45, thickness: float(320) };
    }
    notedLayers.push('lacquerGleam');
  }

  if (p.stage7 && p.metallic > 0) {
    const lc = new THREE.Color(p.albedoHex);
    const peak = Math.max(lc.r, lc.g, lc.b, 1e-4);
    const hue = vec3(lc.r / peak, lc.g / peak, lc.b / peak);
    const ndv = saturate(dot(normalView, positionViewDirection));
    col = col.mul(mix(float(0.22), float(1.0), pow(ndv, 0.8)));
    const glint = step(0.97, flake).mul(aaFactor(900));
    specularColor = mix(vec3(1), hue.mul(3.2).add(0.1), p.metallic).mul(glint.mul(1.8).add(1));
    rough = rangeMix([0.2, 0.3], n01(lutFbm(p.P.mul(8), 2)).mul(0.5).add(flake.mul(0.5)));
    envBoost = p.envBoost;
    notedLayers.push('metallicBaseCoat');
  }

  const beads = float(1).sub(smoothstep(0.0, 0.06, lutCellDist(p.P.mul(26)))).mul(aaFactor(26)).mul(p.wetness);
  const clearcoatRoughness = rangeMix(p.clearcoatRoughnessRange, n01(lutNoise(p.P.mul(3))).add(beads));
  const clearcoatNormal = bumpNormal(beads.mul(0.0008));
  notedLayers.push('rainBeads');

  return {
    albedo: col,
    roughness: rough,
    flakeHeight,
    clearcoat: p.clearcoat,
    clearcoatRoughness,
    clearcoatNormal,
    specularIntensity,
    specularColor,
    iridescence,
    envBoost,
    notedLayers,
  };
}
