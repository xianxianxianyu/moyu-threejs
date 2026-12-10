import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { float, mix, mod, saturate, smoothstep, vec3 } from 'three/tsl';
import { aaFactor, lutCellDist, lutFbm, lutNoise, unsignedCurvature } from '@/runtime';
import { porosityWetten } from './wetAsphaltReflect';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const n01 = (x: F): F => x.mul(0.5).add(0.5);
const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));
const c3 = (hex: string): V3 => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

export interface StuccoWaterStreakParams {
  P: V3;
  albedo: V3;
  /** 0 = facade body, 1 = crisp white trim, 2 = pastel accent */
  kind: number;
  roughnessRange: [number, number];
  wetness: F;
}

export interface StuccoWaterStreakResult {
  albedo: V3;
  roughness: F;
  trowelHeight: F;
  edgeWearHeight: F;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Art Deco Pastel Stucco Trowel & Rainwater Drip Streaks.
 * Combines Worley trowel relief, macro temperature drift, floor-eyebrow vertical rainwater streaks,
 * bevel-curvature parapet edge wear, sidewalk-splash base grime, and porosity rain darkening.
 */
export function stuccoWaterStreak(p: StuccoWaterStreakParams): StuccoWaterStreakResult {
  const fine = lutFbm(p.P.mul(9), 3).mul(aaFactor(9));
  const trowel = lutCellDist(p.P.mul(2.2)).mul(aaFactor(2.2));
  const trowelHeight = fine.mul(0.0012).add(trowel.mul(0.0022));

  const macro = lutFbm(p.P.mul(0.35), 3);
  let col = p.albedo.mul(macro.mul(p.kind === 1 ? 0.035 : 0.07).add(1));
  col = mix(col, col.mul(vec3(1.05, 0.98, 0.93)), n01(lutNoise(p.P.mul(0.12))).mul(0.6));

  const y = p.P.y;
  const dl = mod(float(6.94).sub(y), 3.3);
  const zone = smoothstep(0.02, 0.12, dl)
    .mul(float(1).sub(smoothstep(0.35, 1.7, dl)))
    .mul(smoothstep(4.4, 4.7, y));
  const streak = smoothstep(0.35, 0.8, n01(lutNoise(vec3(p.P.x.mul(9), y.mul(0.35), p.P.z.mul(9)))));
  const drip = zone.mul(streak);
  col = mix(col, col.mul(vec3(0.74, 0.74, 0.77)), drip.mul(0.6));

  const edge = smoothstep(3, 12, unsignedCurvature()).mul(
    smoothstep(0.45, 0.7, n01(lutNoise(p.P.mul(7)))),
  );
  col = mix(col, c3('#f7f1e7'), edge.mul(0.55));
  const edgeWearHeight = edge.mul(-0.0006);

  const yb = y.sub(0.15);
  const grime = float(1)
    .sub(smoothstep(0.0, float(0.45).add(n01(lutNoise(p.P.mul(1.7))).mul(0.5)), yb))
    .mul(smoothstep(-0.05, 0.02, yb));
  col = mix(col, col.mul(vec3(0.5, 0.47, 0.44)), grime.mul(0.75));

  let rough = rangeMix(p.roughnessRange, n01(lutFbm(p.P.mul(4), 2)).mul(0.7).add(drip.mul(0.2)).add(0.15));
  [col, rough] = porosityWetten(col, rough, 0.35, p.wetness.mul(grime.mul(0.8).add(drip.mul(0.4)).add(0.08)));

  return { albedo: col, roughness: rough, trowelHeight, edgeWearHeight };
}
