import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface AutomotiveGlassOpticsParams {
  /** Base dark neutral-smoke glass absorption tint hex (default `'#0d1319'`). */
  tintHex?: string;
  /** Grazing Fresnel reflection sheen tint hex (default `'#1d2934'`). */
  grazingHex?: string;
  /** Physical dielectric reflectance at normal incidence `F0` (default `0.045` for laminated automotive glass). */
  f0?: number;
  /** Straight-on minimum opacity so leather cockpit & steering wheel remain visible (default `0.26`). */
  minOpacity?: number;
  /** Grazing maximum opacity where HDRI reflection dominates (default `0.90`). */
  maxOpacity?: number;
  /** Surface roughness (default `0.024`). */
  roughness?: number;
  /** Ceramic black frit-band edge darkening strength in `[0, 1]` (default `0.62`). */
  fritStrength?: number;
  /** Optional local position node for subtle ceramic frit edge framing & micro-waviness. */
  localPos?: V3;
}

export interface AutomotiveGlassOpticsResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  opacity: F;
  clearcoat: number;
  clearcoatRoughness: F;
  normal: V3;
  specularIntensity: F;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Physical Schlick Fresnel Automotive Laminated Glass
 * with Ceramic Frit-Band Edge Darkening.
 *
 * - Normal incidence (`N·V ≈ 1`): dark neutral-smoked translucency (`~26%` opacity) revealing the
 *   cockpit leather, dashboard, and steering wheel with genuine depth.
 * - Grazing angles (`(1 - N·V)^4` Schlick Fresnel, `F0 = 0.045`): ramps smoothly up to `~90%` opacity
 *   with crisp `clearcoat: 1.0`, `roughness: 0.024` reflections of the HDRI studio softboxes & sky.
 * - Ceramic frit-band edge darkening near windshield base & outer perimeter eliminates the cheap
 *   thin-plastic-sheet look.
 */
export function automotiveGlassOptics(
  params: AutomotiveGlassOpticsParams = {},
): AutomotiveGlassOpticsResult {
  const P = params.localPos ?? positionLocal;
  const tintC = new THREE.Color(params.tintHex ?? '#0d1319');
  const grazingC = new THREE.Color(params.grazingHex ?? '#1e2a36');
  const f0 = params.f0 ?? 0.045;
  const minOpacity = params.minOpacity ?? 0.26;
  const maxOpacity = params.maxOpacity ?? 0.90;
  const baseRough = params.roughness ?? 0.024;
  const fritStrength = params.fritStrength ?? 0.62;

  const ndv = saturate(dot(normalView, positionViewDirection));
  const oneMinusNdv = float(1).sub(ndv);
  // True Schlick Fresnel power curve (1 - N·V)^4 + F0 floor
  const fresnel4 = pow(oneMinusNdv, 4.0);
  const schlick = clamp(float(f0).add(float(1 - f0).mul(fresnel4)), f0, 1.0);

  // Subtle black ceramic frit border around lower cowl & outer pillar edges
  const microDot = lutNoise(P.mul(42.0)).mul(0.5).add(0.5);
  const lowerFrit = float(1).sub(smoothstep(0.68, 0.86, P.y));
  const sideFrit = smoothstep(0.62, 0.78, P.x.abs());
  const fritMask = clamp(lowerFrit.mul(0.85).add(sideFrit.mul(0.55)), 0.0, 1.0).mul(fritStrength);

  const tintNode = vec3(tintC.r, tintC.g, tintC.b);
  const grazingNode = vec3(grazingC.r, grazingC.g, grazingC.b);
  const fritBlack = vec3(0.010, 0.012, 0.015);

  const glassColor = mix(tintNode, grazingNode, fresnel4);
  const albedo = mix(glassColor, fritBlack, fritMask);

  // Opacity dynamically tracks Fresnel so grazing shots reflect ~88-90% HDRI while face-on shows cockpit
  const fresnelOpacity = mix(float(minOpacity), float(maxOpacity), clamp(fresnel4.mul(0.95).add(schlick.mul(0.12)), 0.0, 1.0));
  const opacity = clamp(mix(fresnelOpacity, float(0.94), fritMask.mul(0.85)), minOpacity, 0.96);

  // Faint tempered glass optical wave + slightly matte ceramic frit band
  const roughness = clamp(
    float(baseRough).add(fritMask.mul(0.06)).add(microDot.mul(0.004)),
    0.018,
    0.14,
  );
  const metalness = clamp(mix(float(0.06), float(0.28), fresnel4).mul(float(1).sub(fritMask.mul(0.6))), 0.02, 0.32);

  const wave = lutNoise(P.mul(3.5)).sub(0.5).mul(0.00008).mul(aaFactor(32));
  const normal = bumpNormal(wave);

  return {
    albedo,
    roughness,
    metalness,
    opacity,
    clearcoat: 1.0,
    clearcoatRoughness: clamp(float(0.016).add(fritMask.mul(0.03)), 0.014, 0.08),
    normal,
    specularIntensity: float(1.0),
  };
}

export interface CreateAutomotiveGlassMaterialOptions extends AutomotiveGlassOpticsParams {
  envMapIntensity?: number;
  name?: string;
}

/** Convenience factory returning a WebGPU + WebGL2 `MeshPhysicalNodeMaterial` wired with `automotiveGlassOptics`. */
export function createAutomotiveGlassMaterial(
  opts: CreateAutomotiveGlassMaterialOptions = {},
): MeshPhysicalNodeMaterial {
  const op = automotiveGlassOptics(opts);
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = opts.name ?? 'photoreal-cinematic/automotive-glass-optics';
  mat.colorNode = op.albedo;
  mat.roughnessNode = op.roughness;
  mat.metalnessNode = op.metalness;
  mat.normalNode = op.normal;
  mat.clearcoat = op.clearcoat;
  mat.clearcoatRoughnessNode = op.clearcoatRoughness;
  mat.specularIntensityNode = op.specularIntensity;
  mat.opacityNode = op.opacity;
  mat.transparent = true;
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;
  mat.envMapIntensity = opts.envMapIntensity ?? 2.35;
  return mat;
}
