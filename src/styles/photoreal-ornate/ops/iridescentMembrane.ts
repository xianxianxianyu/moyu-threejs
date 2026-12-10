import type { Node } from 'three/webgpu';
import {
  abs,
  clamp,
  cos,
  dot,
  exp,
  float,
  max,
  mix,
  normalize,
  pow,
  sin,
  smoothstep,
  vec3,
} from 'three/tsl';
import { lod, lutCellEdge, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
/** WebGL2 GLSL ES 3.0 safe pow: strictly avoids pow(<=0, y) NaN propagation into MRT bloom! */
const safePow = (x: F, e: number): F => pow(max(x, 0.0002), e);

export interface IridescentMembraneParams {
  /** World-space fragment position. */
  P: V3;
  /** Local object-space position (x = lateral across blade, y = along blade, z = thickness). */
  localPos: V3;
  /** World-space surface normal (double-sided safe via abs(dot(N, V))). */
  N: V3;
  /** Unit view direction from fragment toward camera. */
  V: V3;
  /** Leaf membrane UV: x in [-1, 1] symmetric across midrib, y in [0, 1] base to crown. */
  uv: V2;
  /** Optional animation time node for subtle optical interference shimmer. */
  time?: F;
  /** Base translucent smoked-crystal tint (linear RGB). */
  baseTint?: V3;
  /** Milky-frosted smoky quartz cloud tint (linear RGB). */
  frostedTint?: V3;
  /** Pale silvery-ivory botanical vein tint (linear RGB). */
  veinColor?: V3;
  /** Optical thin-film thickness multiplier controlling spectral phase spacing (default 1.0). */
  filmThickness?: number;
  /** Spectral rainbow iridescence intensity (default 1.35). */
  iridescenceStrength?: number;
  /** Botanical leaf-vein density multiplier (default 1.0). */
  veinDensity?: number;
  /** Opacity [minCenter, maxFrostedEdge] range (default [0.34, 0.84]). */
  opacityRange?: [number, number];
}

export interface IridescentMembraneResult {
  /** Composed translucent crystal + frosted cloud + botanical vein + spectral iridescence albedo. */
  albedo: V3;
  /** View-dependent thin-film spectral rainbow & backlit vein glow for selective MRT bloom. */
  emissive: V3;
  /** Spatially varying crystal-frost roughness (smooth iridescent glass vs frosted veins). */
  roughness: F;
  /** Subtle dielectric-to-pearlescent specular metalness tint. */
  metalness: F;
  /** Non-uniform smoked-crystal membrane opacity (clearer window, denser frost & veins). */
  opacity: F;
  /** Single scalar height field for Q1 Mikkelsen bumpNormal(height) (normalWrites === 1). */
  height: F;
  /** Botanical branching vein mask in [0, 1]. */
  veinMask: F;
  /** Thin-film interference rainbow band intensity in [0, 1]. */
  iridescenceMask: F;
  /** Double-sided grazing Fresnel term in [0, 1]. */
  fresnel: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Physical Thin-Film Iridescent Smoked-Crystal Leaf Membrane.
 *
 * Dual-backend (WebGPU + WebGL2 NaN-safe) TSL pure operator powered by Q1 `VolumeNoiseLUT`:
 * 1. Physical thin-film interference spectral rainbow bands:
 *    `cos(phase + vec3(0, 2.094, 4.188))` driven by double-sided Fresnel `dot(N, V)`,
 *    view parallax, cross-blade optical thickness contour, and 3D LUT organic warp.
 * 2. Organic domain-warped dendritic branching botanical leaf venation + Worley capillary web.
 * 3. Frosted smoked-quartz translucency, milky cloud inclusions, and crisp grazing crystal sparkle.
 */
export function iridescentMembrane(p: IridescentMembraneParams): IridescentMembraneResult {
  const baseTint = p.baseTint ?? vec3(0.24, 0.27, 0.32);
  const frostedTint = p.frostedTint ?? vec3(0.76, 0.81, 0.87);
  const veinColor = p.veinColor ?? vec3(0.90, 0.93, 0.96);
  const filmThickness = p.filmThickness ?? 1.0;
  const iridStrength = p.iridescenceStrength ?? 1.35;
  const veinDensity = p.veinDensity ?? 1.0;
  const [opMin, opMax] = p.opacityRange ?? [0.34, 0.84];
  const t = p.time ?? float(0);

  const nUnit = normalize(p.N);
  const vUnit = normalize(p.V);
  const ndv = clamp(abs(dot(nUnit, vUnit)), 0.002, 0.999);
  const fresnel = safePow(float(1).sub(ndv), 2.8);
  const grazing = safePow(float(1).sub(ndv), 4.4);

  // Q1 VolumeNoiseLUT organic crystal fields (4 fast hardware trilinear fetches total -> 100+ FPS Retina!)
  const macroCloud = lutFbm(p.localPos.mul(13.0).add(vec3(1.7, 0.9, 2.3)), 3);
  const wisps = lutNoise(p.localPos.mul(24.0).add(vec3(4.2, 1.3, 6.1)));
  const fineSparkleNoise = lutNoise(p.P.mul(68.0).add(vec3(t.mul(0.08), 2.0, 4.5)));

  // ---- 1. Organic Domain-Warped Dendritic Botanical Leaf Venation ----
  const uSigned = p.uv.x;
  const uAbs = abs(uSigned);
  const vCoord = p.uv.y;
  const uWarp = uAbs.add(macroCloud.mul(0.085)).add(wisps.mul(0.032));
  const vWarp = vCoord.add(wisps.mul(0.038));

  // Primary branching veins rising organically from lower-center & curving outward like misty leaf arteries
  const branchAngle = uWarp.mul(8.5 * veinDensity).sub(safePow(max(vWarp.sub(0.18), 0.002), 0.72).mul(5.4 * veinDensity));
  const primaryRidge = safePow(float(1).sub(abs(sin(branchAngle.mul(Math.PI)))), 14.0);
  const primaryEnv = smoothstep(0.14, 0.36, vCoord)
    .mul(smoothstep(0.94, 0.62, vCoord))
    .mul(smoothstep(0.92, 0.12, uAbs));
  const primaryVeins = primaryRidge.mul(primaryEnv).mul(smoothstep(-0.38, 0.28, wisps));

  // Secondary finer upward-forking botanical veins
  const forkAngle = uWarp.mul(15.0 * veinDensity).sub(vWarp.mul(7.5 * veinDensity)).add(wisps.mul(0.85));
  const secondaryRidge = safePow(float(1).sub(abs(sin(forkAngle.mul(Math.PI)))), 16.0);
  const secondaryVeins = secondaryRidge
    .mul(smoothstep(0.18, 0.42, vCoord))
    .mul(smoothstep(0.88, 0.50, vCoord))
    .mul(smoothstep(0.86, 0.08, uAbs))
    .mul(0.74);

  // Organic reticulated Worley capillary lightning/vein network (1 hardware 3D fetch via Q1 lutCellEdge)
  const cellP = vec3(
    p.localPos.x.mul(36.0).add(macroCloud.mul(1.4)),
    p.localPos.y.mul(20.0).add(wisps.mul(0.9)),
    p.localPos.z.mul(36.0),
  );
  const cellEdge = lutCellEdge(cellP);
  const capillaries = float(1).sub(smoothstep(0.008, 0.068, cellEdge)).mul(lod(36)).mul(0.66);

  const veinMask = sat(
    primaryVeins.mul(0.88)
      .add(secondaryVeins.mul(0.60))
      .add(capillaries.mul(0.56)),
  );

  // ---- 2. Physical Thin-Film Interference Spectral Rainbow Bands ----
  // Crisp slender cross-blade optical interference ribbons (matches official 芭蕉扇 prismatic bands!)
  const orbitShift = float(1).sub(ndv).mul(0.14)
    .add(vUnit.x.mul(0.075))
    .add(vUnit.y.mul(0.045))
    .add(sin(t.mul(0.4)).mul(0.008));

  // Cross-blade slope tilted gently across the blade width so bands cut cleanly in the hero diagonal pose
  const crossBlade = vCoord.add(uSigned.mul(0.24)).add(macroCloud.mul(0.015));

  // Slim crisp luminous upper primary band & lower harmonic band
  const band1Dist = crossBlade.sub(float(0.68).add(orbitShift.mul(0.62)));
  const band2Dist = crossBlade.sub(float(0.48).add(orbitShift.mul(0.82)));

  const band1Env = exp(band1Dist.mul(band1Dist).mul(-1280.0));
  const band2Env = exp(band2Dist.mul(band2Dist).mul(-1050.0)).mul(0.84);
  const windowGate = smoothstep(0.24, 0.36, vCoord).mul(smoothstep(0.88, 0.74, vCoord));
  const bandEnv = sat(band1Env.add(band2Env)).mul(windowGate);

  // Physical thin-film interference phase across each ribbon -> full spectral rainbow (cyan->green->gold->amber->violet)
  const ribbonPhase = band1Dist.mul(72.0 * filmThickness)
    .add(band2Dist.mul(62.0 * filmThickness).mul(band2Env))
    .add(ndv.mul(3.4))
    .add(vUnit.x.mul(2.6))
    .add(sin(t.mul(0.45)).mul(0.12));

  const ambientPhase = float(6.28318 * filmThickness)
    .mul(ndv.mul(1.55).add(macroCloud.mul(0.26)).add(vCoord.mul(0.55)))
    .add(vUnit.x.mul(2.2));

  const bandSpecRaw = cos(ribbonPhase.add(vec3(0.0, 2.094395, 4.18879))).mul(0.5).add(0.5);
  const bandSpectrum = vec3(
    safePow(bandSpecRaw.r, 0.85).mul(1.28),
    safePow(bandSpecRaw.g, 0.88).mul(1.14),
    safePow(bandSpecRaw.b, 0.84).mul(1.24),
  );

  const sheenSpectrum = cos(ambientPhase.add(vec3(0.0, 2.094395, 4.18879))).mul(0.5).add(0.5);
  const iridescenceMask = sat(bandEnv.mul(0.96).add(fresnel.mul(0.32)));

  // ---- 3. Frosted Smoked-Crystal Translucency & Grazing Sparkle ----
  const frostCloud = smoothstep(-0.18, 0.48, macroCloud.add(wisps.mul(0.38)));
  const edgeFrost = smoothstep(0.64, 0.98, uAbs).mul(0.32).add(smoothstep(0.80, 0.98, vCoord).mul(0.28));
  const totalFrost = sat(frostCloud.mul(0.58).add(edgeFrost).add(veinMask.mul(0.32)));

  const sparkle = smoothstep(0.65, 0.90, fineSparkleNoise).mul(grazing).mul(lod(52)).mul(1.4);

  let albedo = mix(baseTint, frostedTint, totalFrost.mul(0.60));
  albedo = mix(albedo, veinColor, veinMask.mul(0.78));
  albedo = mix(albedo, sheenSpectrum.mul(0.78).add(0.22), fresnel.mul(0.22 * iridStrength));
  albedo = mix(albedo, bandSpectrum, bandEnv.mul(0.78));

  const backlitScatter = frostedTint.mul(float(0.038).add(totalFrost.mul(0.075)).add(veinMask.mul(0.14)));
  const rainbowGlow = bandSpectrum.mul(bandEnv.mul(1.05 * iridStrength))
    .add(sheenSpectrum.mul(fresnel.mul(0.16 * iridStrength)));
  const edgeGlint = vec3(0.86, 0.94, 1.0).mul(grazing.mul(0.22).add(sparkle.mul(0.55)));
  const emissive = backlitScatter.add(rainbowGlow).add(edgeGlint);

  const roughness = clamp(
    float(0.08).add(totalFrost.mul(0.19)).add(veinMask.mul(0.12)).sub(bandEnv.mul(0.03)),
    0.06,
    0.40,
  );

  const metalness = clamp(float(0.06).add(fresnel.mul(0.24)).add(bandEnv.mul(0.20)), 0.04, 0.44);

  const opacity = clamp(
    mix(
      float(opMin),
      float(opMax),
      sat(totalFrost.mul(0.50).add(veinMask.mul(0.46)).add(fresnel.mul(0.42)).add(bandEnv.mul(0.40))),
    ),
    opMin,
    0.92,
  );

  const height = primaryVeins.mul(0.0013)
    .add(secondaryVeins.mul(0.0007))
    .add(capillaries.mul(0.00045))
    .add(macroCloud.mul(0.00045))
    .add(wisps.mul(0.00018).mul(lod(24)));

  return {
    albedo,
    emissive,
    roughness,
    metalness,
    opacity,
    height,
    veinMask,
    iridescenceMask,
    fresnel,
  };
}
