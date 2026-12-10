import type { Node } from 'three/webgpu';
import { clamp, float, max, mix, smoothstep, vec3 } from 'three/tsl';
import { lod, lutCellDist, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const range = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), sat(t));

export interface CreviceCavityResult {
  /** Combined contact-occlusion + concave-curvature cavity exposure mask in [0, 1]. */
  cav: F;
  /** Full stone crevice darkening mask combining chisel seams, weathering pits, cavities & macro dips. */
  crev: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Cavity & Crevice Darkening Mask.
 * Combines CPU-baked contact occlusion (`aOcc`), screen-space concave curvature (`-k`),
 * Worley chisel seams, weathering pits, and macro dips into a coherent patina/grime mask.
 */
export function creviceCavityMask(
  o: F,
  k: F,
  chisel: F,
  pit: F,
  macro: F,
): CreviceCavityResult {
  const cav = max(float(1).sub(o), sat(k.negate().mul(0.12)));
  const crev = sat(
    smoothstep(0.06, 0.0, chisel)
      .mul(0.25)
      .add(pit.mul(0.5))
      .add(cav.mul(0.7))
      .add(smoothstep(-0.1, -0.6, macro).mul(0.3)),
  );
  return { cav, crev };
}

export interface AntiqueBronzePatinaParams {
  P: V3;
  N: V3;
  occ: F;
  curvature: F;
  hammerFreq: number;
  baseColor: V3;
  darkColor: V3;
  verdigrisColor: V3;
  roughnessRange: [number, number];
  metalness: number;
}

export interface AntiqueBronzePatinaResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
  verdigrisMask: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Crevice Verdigris Patina & Hammered Antique Bronze Polish.
 * Combines hammered Worley dimples, exposed-crest bronze sheen, and concave/underside/occluded
 * verdigris oxidation that shifts metalness down to matte dielectric crust.
 */
export function antiqueBronzePatina(p: AntiqueBronzePatinaParams): AntiqueBronzePatinaResult {
  const d = lutCellDist(p.P.mul(p.hammerFreq));
  const ham = lod(p.hammerFreq);
  const macro = lutFbm(p.P.mul(3.0), 3);
  const cup = d.mul(d).mul(0.0009).mul(ham);
  const sheltered = sat(
    smoothstep(1.5, 6.0, p.curvature.negate())
      .add(smoothstep(-0.15, -0.75, p.N.y).mul(0.55))
      .add(float(1).sub(p.occ).mul(0.9)),
  );
  const gate = smoothstep(-0.25, 0.25, lutFbm(p.P.mul(2.2).add(vec3(11, 4, 2)), 3));
  const verd = smoothstep(0.38, 0.7, sheltered.mul(gate.mul(0.6).add(0.4)));
  const bronze = mix(
    p.darkColor,
    p.baseColor,
    smoothstep(0.05, 0.5, d).mul(ham).mul(0.45).add(0.55).add(macro.mul(0.08)),
  );
  const albedo = mix(bronze, p.verdigrisColor, verd);
  const roughness = mix(
    range(p.roughnessRange, float(1).sub(smoothstep(0.12, 0.55, d)).mul(ham).add(macro.mul(0.25)).add(0.15)),
    float(0.85),
    verd,
  );
  const metalness = mix(float(p.metalness), float(0.1), verd);
  const height = cup.negate().add(macro.mul(0.0004)).add(verd.mul(0.0003));
  return { albedo, roughness, metalness, height, verdigrisMask: verd };
}
