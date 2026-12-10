import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import { bumpNormal, lod, lutCellDist, lutFbm, lutWarpVec3, surfaceCurvature } from '@/runtime';
import {
  bakeFiligreeOpenworkMap,
  filigreeOpenworkRelief,
  type FiligreeTexturePack,
} from '@/styles/photoreal-ornate/ops/filigreeOpenworkRelief';

const hex = (s: string) => {
  const c = new THREE.Color(s);
  return vec3(c.r, c.g, c.b);
};

export interface WindTamerMaterialSet {
  /** Startup-baked equirectangular filigree RGBA texture atlas (zero external requests). */
  pack: FiligreeTexturePack;
  /** Outer pierced antique silver filigree shell (FrontSide, alphaTest). */
  filigreeOuter: MeshStandardNodeMaterial;
  /** Mid-wall pierced silver thickness shell (DoubleSide, alphaTest) for real cutaway depth. */
  filigreeWall: MeshStandardNodeMaterial;
  /** Inner heavily oxidized shadow-liner shell (BackSide, alphaTest). */
  filigreeInner: MeshStandardNodeMaterial;
  /** Solid burnished & tarnished antique silver for 3D moldings, bezels, chain links, caps & finial. */
  burnishedSilver: MeshStandardNodeMaterial;
  /** Inner Tang double-gimbal champagne-electrum metal catching subtle interior core reflections. */
  gimbalMetal: MeshStandardNodeMaterial;
  /** Suspended glowing Amber-Pearl Wind Core orb with animated swirling LUT wind veins. */
  windCore: MeshPhysicalNodeMaterial;
  /** Honed dark obsidian museum pedestal / floor surface. */
  museumStage: MeshStandardNodeMaterial;
  /** Live uniforms driven by showcase loop & mood toggle. */
  uniforms: {
    time: { value: number };
    /** 0 = Museum Silver Rim (luminous pearl-silver core), 1 = Amber Shrine Glow (golden wind core). */
    shrineMood: { value: number };
  };
}

/**
 * Creates the full L2 TSL material suite for the Wind Tamer (定风珠) hero prop.
 * Dual-backend (WebGPU + WebGL2) clean, powered by Q3 `filigreeOpenworkRelief`
 * and Q1 `VolumeNoiseLUT` + `bumpNormal` (`normalWrites === 1`).
 */
export function createWindTamerMaterials(): WindTamerMaterialSet {
  const pack = bakeFiligreeOpenworkMap({
    width: 2048,
    height: 1024,
    keyFretRepeats: 28,
    medallionCount: 4,
    portalCount: 4,
  });

  const timeU = uniform(0);
  const shrineMoodU = uniform(0);

  // 1. Outer Pierced Antique Silver Filigree Shell (razor-sharp mirror crests vs deep oxidized black crevices)
  const outerOp = filigreeOpenworkRelief({
    pack,
    P: positionWorld,
    silverColor: hex('#f4f7fb'),
    midSilverColor: hex('#707882'),
    oxidizedColor: hex('#0b0c0f'),
    roughnessRange: [0.13, 0.25],
    oxidizedRoughness: 0.76,
    metalness: 0.96,
    oxidizedMetalness: 0.32,
    reliefHeight: 0.0044,
    microFreq: 52,
    innerDarken: 0.06,
  });
  const filigreeOuter = new MeshStandardNodeMaterial();
  filigreeOuter.name = 'wukong7r/windTamerFiligreeOuter';
  filigreeOuter.side = THREE.FrontSide;
  filigreeOuter.alphaTest = 0.48;
  filigreeOuter.colorNode = outerOp.albedo;
  filigreeOuter.roughnessNode = outerOp.roughness;
  filigreeOuter.metalnessNode = outerOp.metalness;
  filigreeOuter.opacityNode = outerOp.alpha;
  filigreeOuter.normalNode = outerOp.normal;

  // 2. Mid-Wall Pierced Edge Thickness Shell (dark oxidized cut-metal edge showing real wall thickness)
  const wallOp = filigreeOpenworkRelief({
    pack,
    P: positionWorld,
    silverColor: hex('#5a6069'),
    midSilverColor: hex('#2b2f36'),
    oxidizedColor: hex('#08090b'),
    roughnessRange: [0.34, 0.52],
    oxidizedRoughness: 0.82,
    metalness: 0.84,
    oxidizedMetalness: 0.28,
    reliefHeight: 0.0020,
    microFreq: 44,
    innerDarken: 0.42,
  });
  const filigreeWall = new MeshStandardNodeMaterial();
  filigreeWall.name = 'wukong7r/windTamerFiligreeWall';
  filigreeWall.side = THREE.DoubleSide;
  filigreeWall.alphaTest = 0.45;
  filigreeWall.colorNode = wallOp.albedo;
  filigreeWall.roughnessNode = wallOp.roughness;
  filigreeWall.metalnessNode = wallOp.metalness;
  filigreeWall.opacityNode = wallOp.alpha;
  filigreeWall.normalNode = wallOp.normal;

  // 3. Inner Darkened Cavity Liner Shell (deep shadowy hollow interior so outer silver filigree POPS!)
  const innerOp = filigreeOpenworkRelief({
    pack,
    P: positionWorld,
    silverColor: hex('#1e2127'),
    midSilverColor: hex('#101216'),
    oxidizedColor: hex('#060709'),
    roughnessRange: [0.48, 0.68],
    oxidizedRoughness: 0.88,
    metalness: 0.62,
    oxidizedMetalness: 0.24,
    reliefHeight: 0.0014,
    microFreq: 36,
    innerDarken: 0.72,
  });
  const filigreeInner = new MeshStandardNodeMaterial();
  filigreeInner.name = 'wukong7r/windTamerFiligreeInner';
  filigreeInner.side = THREE.BackSide;
  filigreeInner.alphaTest = 0.50;
  filigreeInner.colorNode = innerOp.albedo;
  filigreeInner.roughnessNode = innerOp.roughness;
  filigreeInner.metalnessNode = innerOp.metalness;
  filigreeInner.opacityNode = innerOp.alpha;
  filigreeInner.normalNode = innerOp.normal;

  // 4. Solid Burnished & Tarnished Antique Silver (equatorial trim rings, bezels, chain links, finial)
  const Pl = positionLocal;
  const k = surfaceCurvature();
  const silverHammer = lutCellDist(Pl.mul(52.0)).mul(lod(52));
  const silverMottle = lutFbm(Pl.mul(16.0).add(vec3(5.2, 1.9, 8.4)), 3);
  const silverBrush = lutFbm(Pl.mul(vec3(60.0, 120.0, 60.0)), 2).mul(lod(60));
  // Concave creases darken with antique sulfide tarnish; convex outer rims gleam mirror-silver
  const creviceTarnish = clamp(
    smoothstep(1.2, 11.0, k.negate()).mul(0.85).add(smoothstep(-0.2, 0.55, silverMottle).mul(0.24)),
    0,
    1,
  );
  const convexPolish = clamp(smoothstep(1.5, 14.0, k).mul(0.75).add(0.25), 0, 1);

  const burnishedSilver = new MeshStandardNodeMaterial();
  burnishedSilver.name = 'wukong7r/windTamerBurnishedSilver';
  burnishedSilver.colorNode = mix(
    mix(hex('#88909b'), hex('#f3f6fb'), clamp(convexPolish.add(silverBrush.mul(0.14)), 0, 1)),
    hex('#0f1115'),
    creviceTarnish,
  );
  burnishedSilver.roughnessNode = clamp(
    mix(
      mix(float(0.24), float(0.13), convexPolish).add(silverMottle.mul(0.04)),
      float(0.72),
      creviceTarnish,
    ),
    0.11,
    0.85,
  );
  burnishedSilver.metalnessNode = mix(float(0.96), float(0.36), creviceTarnish);
  burnishedSilver.normalNode = bumpNormal(
    silverHammer.mul(0.00038).add(silverBrush.mul(0.00016)).add(silverMottle.mul(0.00022)),
    1.0,
  );

  // 5. Inner Tang Gimbal Hardware (pale antique electrum-silver bronze so interior structure reads warmly)
  const gNoise = lutFbm(Pl.mul(18.0).add(vec3(2.4, 9.1, 4.3)), 3);
  const gDimple = lutCellDist(Pl.mul(40.0)).mul(lod(40));
  const gimbalMetal = new MeshStandardNodeMaterial();
  gimbalMetal.name = 'wukong7r/windTamerGimbalMetal';
  gimbalMetal.colorNode = mix(
    hex('#7f7768'),
    hex('#d8cfbe'),
    clamp(float(0.55).add(gNoise.mul(0.25)).add(gDimple.mul(0.22)), 0, 1),
  );
  gimbalMetal.roughnessNode = clamp(float(0.28).add(gNoise.mul(0.09)), 0.18, 0.52);
  gimbalMetal.metalnessNode = float(0.92);
  gimbalMetal.normalNode = bumpNormal(gDimple.mul(0.0003).add(gNoise.mul(0.0002)), 1.0);

  // 6. Glowing Amber-Pearl Wind Core Orb (swirling Q1 VolumeNoiseLUT wind filaments)
  // Animated domain-warped wind-current bands wrapping around the suspended pearl core
  const windScroll = vec3(timeU.mul(0.24), timeU.mul(-0.11), timeU.mul(0.18));
  const coreCoord = Pl.mul(7.5).add(windScroll);
  const warped = coreCoord.add(lutWarpVec3(coreCoord).mul(0.55));
  const swirlA = lutFbm(warped.mul(1.35), 3);
  const swirlB = lutFbm(warped.mul(2.8).sub(windScroll.mul(1.6)), 2);
  const windVeins = smoothstep(-0.12, 0.52, swirlA.mul(0.65).add(swirlB.mul(0.35)));
  const ndotv = clamp(dot(normalView.normalize(), positionViewDirection.normalize()), 0, 1);
  const fresnelGlow = pow(float(1).sub(ndotv), float(2.2));
  const coreBright = clamp(float(0.45).add(windVeins.mul(0.55)).add(fresnelGlow.mul(0.35)), 0, 1);

  // Silver Rim mood: bright luminous silver-pearl illuminating lower cracked-ice portals cleanly
  const pearlAlbedo = mix(hex('#cdd4de'), hex('#fbfaf6'), coreBright);
  const shrineAlbedo = mix(hex('#995218'), hex('#ffe19c'), coreBright);

  const pearlEmissive = mix(hex('#8f9aa8'), hex('#f3f1ea'), windVeins).mul(
    float(0.95).add(fresnelGlow.mul(0.55)),
  );
  const shrineEmissive = mix(hex('#d46a14'), hex('#ffdd82'), windVeins).mul(
    float(1.75).add(fresnelGlow.mul(1.15)),
  );

  const windCore = new MeshPhysicalNodeMaterial();
  windCore.name = 'wukong7r/windTamerWindCore';
  windCore.colorNode = mix(pearlAlbedo, shrineAlbedo, shrineMoodU);
  windCore.roughnessNode = mix(float(0.22), float(0.12), windVeins);
  windCore.metalnessNode = float(0.08);
  windCore.clearcoat = 0.85;
  windCore.clearcoatRoughness = 0.12;
  windCore.emissiveNode = mix(pearlEmissive, shrineEmissive, shrineMoodU);
  windCore.normalNode = bumpNormal(swirlA.mul(0.0005).add(swirlB.mul(0.00025)), 1.0);

  // 7. Dark Honed Obsidian Museum Pedestal / Studio Floor (deep matte low-glare studio anchor)
  const stageMacro = lutFbm(positionWorld.mul(1.9), 3);
  const stageGrain = lutFbm(positionWorld.mul(16.0), 2).mul(lod(16));
  const museumStage = new MeshStandardNodeMaterial();
  museumStage.name = 'wukong7r/windTamerMuseumStage';
  museumStage.colorNode = mix(hex('#050507'), hex('#0a0b0d'), clamp(stageMacro.mul(0.5).add(0.5), 0, 1));
  museumStage.roughnessNode = clamp(float(0.84).add(stageMacro.mul(0.08)).add(stageGrain.mul(0.04)), 0.72, 0.96);
  museumStage.metalnessNode = float(0.02);
  museumStage.normalNode = bumpNormal(stageMacro.mul(0.0012).add(stageGrain.mul(0.0003)), 1.0);

  return {
    pack,
    filigreeOuter,
    filigreeWall,
    filigreeInner,
    burnishedSilver,
    gimbalMetal,
    windCore,
    museumStage,
    uniforms: {
      time: timeU,
      shrineMood: shrineMoodU,
    },
  };
}
