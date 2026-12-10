import * as THREE from 'three';
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  float,
  fract,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture3D,
  uniform,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  getVolumeNoiseLUT,
  lod,
  lutCellEdge,
  lutFbm,
  lutNoise,
  surfaceCurvature,
} from '@/runtime';
import {
  antiqueBronzePatina,
  creviceCavityMask,
  microMineralGrit,
  organicGrainStretch,
  stretchAlongGrain,
  weatheringPits,
  woodGrowthRings,
} from '@/styles/photoreal-ornate/ops';
import {
  applySnowAccumulation,
  snowAccumulation,
} from '@/styles/photoreal-ornate/ops/snowAccumulation';
import type { ThunderclapRole } from '@/assets/wukongThunderclap';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};
const vecFromHex = (h: string): THREE.Vector3 => {
  const c = new THREE.Color(h);
  return new THREE.Vector3(c.r, c.g, c.b);
};
const range = (lo: number, hi: number, t: F): F => mix(float(lo), float(hi), sat(t));

const P = positionWorld;
const N = normalWorld;
const occ = () => contactOccNode();
const seed = (): F => attribute('aSeed', 'float');
const grain = (): V3 => attribute('aGrain', 'vec3');
const sway = (): F => attribute('aSway', 'float');

/** Shared dynamic uniforms updated on mood toggle & animation loop. */
export const THUNDERCLAP_SUN_DIR = uniform(new THREE.Vector3(-0.58, 0.62, 0.53).normalize());
export const THUNDERCLAP_SNOW_LIT = uniform(vecFromHex('#e4ecf5'));
export const THUNDERCLAP_SNOW_SHADOW = uniform(vecFromHex('#8ba5c4'));
export const THUNDERCLAP_WIND_TIME = uniform(0);

export interface ThunderclapRecipeMeta {
  id: string;
  role: ThunderclapRole;
  class: 'dielectric' | 'metal' | 'foliage' | 'emissive';
  roughnessRange: [number, number];
  metalness: number;
  lutBacked: boolean;
  description: string;
}

export interface BuiltThunderclapMaterial {
  meta: ThunderclapRecipeMeta;
  material: THREE.Material;
  albedoNode: V3;
  roughnessNode: F;
  metalnessNode: F;
  normalWrites: number;
}

interface SurfaceOut {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
  emissive?: V3;
  useSway?: boolean;
  skipBump?: boolean;
}

function windOffset(): V3 {
  const w = sway();
  const phase = P.x.mul(0.45).add(P.z.mul(0.35));
  const gust = sin(THUNDERCLAP_WIND_TIME.mul(1.25).add(phase))
    .mul(0.65)
    .add(sin(THUNDERCLAP_WIND_TIME.mul(2.8).add(phase.mul(2.1))).mul(0.35));
  return vec3(gust.mul(0.055).mul(w), float(0), gust.mul(0.032).mul(w));
}

function buildGraniteBase(
  baseHex: string,
  roughRange: [number, number],
  snowAmount: number,
  frostRim: number,
  glintStrength = 0.42,
): SurfaceOut {
  const o = occ();
  const k = surfaceCurvature();
  const sd = seed();
  const Ps = P.add(vec3(sd.mul(31.7), sd.mul(13.1), sd.mul(19.3)));

  // 1 fetch 3-oct FBM + 1 fetch chisel cell edge + 1 fetch microMineralGrit + 1 fetch weatheringPits (4 fetches total vs 7!)
  const macro = lutFbm(Ps.mul(1.35), 3);
  const chisel = lutCellEdge(P.mul(2.8));
  const { grainN, fleck, quartz } = microMineralGrit(P);
  const pit = weatheringPits(P);
  const { cav, crev } = creviceCavityMask(o, k, chisel, pit, macro);

  const tone = float(0.84)
    .add(sd.mul(0.32))
    .mul(mix(vec3(1.0, 0.99, 0.97), vec3(0.95, 0.98, 1.04), sd));
  const stone = hex(baseHex)
    .mul(tone)
    .mul(float(0.9).add(macro.mul(0.24)).add(grainN.mul(0.16)));

  let albedo = mix(stone, hex('#24272d'), fleck.mul(0.5)).mul(float(1).add(quartz.mul(0.3)));
  albedo = mix(albedo, hex('#1a1d24'), crev.mul(0.58));
  albedo = mix(albedo, hex('#22262e'), sat(float(1).sub(o)).mul(0.58));

  const roughness = range(
    roughRange[0],
    roughRange[1],
    n01(macro).add(grainN.mul(0.24)).add(crev.mul(0.12)).sub(0.1),
  );
  const height = macro
    .mul(0.0046)
    .add(smoothstep(0, 0.14, chisel).mul(0.0022))
    .add(grainN.mul(0.0009))
    .sub(pit.mul(0.0014));

  const blended = applySnowAccumulation(
    { albedo, roughness, metalness: float(0), height },
    {
      P,
      N,
      cavity: cav,
      snowAmount,
      frostRim,
      glintStrength,
      sunDir: THUNDERCLAP_SUN_DIR,
      snowLit: THUNDERCLAP_SNOW_LIT,
      snowShadow: THUNDERCLAP_SNOW_SHADOW,
      pillowHeight: 0.0055,
    },
  );
  return {
    albedo: blended.albedo,
    roughness: blended.roughness,
    metalness: blended.metalness,
    height: blended.height,
  };
}

export const THUNDERCLAP_RECIPES: Record<ThunderclapRole, ThunderclapRecipeMeta> = {
  snowDrift: {
    id: 'wukongThunderclap/snow-drift',
    role: 'snowDrift',
    class: 'dielectric',
    roughnessRange: [0.38, 0.74],
    metalness: 0,
    lutBacked: true,
    description: 'Deep wind-sculpted alpine snow bank with cool ice-blue subsurface troughs and LOD-faded crystal glints.',
  },
  roofSnow: {
    id: 'wukongThunderclap/roof-snow',
    role: 'roofSnow',
    class: 'dielectric',
    roughnessRange: [0.36, 0.7],
    metalness: 0,
    lutBacked: true,
    description: 'Sunlit wind-packed temple roof snow pillows with cool subsurface eave shadows and micro-crystal sparkle.',
  },
  graniteFlagstone: {
    id: 'wukongThunderclap/granite-flagstone',
    role: 'graniteFlagstone',
    class: 'dielectric',
    roughnessRange: [0.54, 0.9],
    metalness: 0,
    lutBacked: true,
    description: 'Frost-cracked dark granite courtyard flagstones with mortar frost seams and quarry slab tone variation.',
  },
  graniteCarved: {
    id: 'wukongThunderclap/granite-carved',
    role: 'graniteCarved',
    class: 'dielectric',
    roughnessRange: [0.58, 0.92],
    metalness: 0,
    lutBacked: true,
    description: 'Chiseled temple granite masonry, lotus pedestals, and lattice balustrades with crevice soot and ledge snow.',
  },
  graniteDark: {
    id: 'wukongThunderclap/granite-dark',
    role: 'graniteDark',
    class: 'dielectric',
    roughnessRange: [0.56, 0.9],
    metalness: 0,
    lutBacked: true,
    description: 'Weathered dark mountain granite plinths, lotus-bud finials, and pagoda walls with frost-rim weathering.',
  },
  alpineRock: {
    id: 'wukongThunderclap/alpine-rock',
    role: 'alpineRock',
    class: 'dielectric',
    roughnessRange: [0.46, 0.94],
    metalness: 0,
    lutBacked: true,
    description: 'Jagged Himalayan slate cliff faces transitioning along slope normals into alpine snowfields and couloirs.',
  },
  timberDark: {
    id: 'wukongThunderclap/timber-dark',
    role: 'timberDark',
    class: 'dielectric',
    roughnessRange: [0.58, 0.9],
    metalness: 0,
    lutBacked: true,
    description: 'Monumental dark weathered cedar portico columns and eaves beams with anisotropic grain and frost dust.',
  },
  timberAged: {
    id: 'wukongThunderclap/timber-aged',
    role: 'timberAged',
    class: 'dielectric',
    roughnessRange: [0.56, 0.88],
    metalness: 0,
    lutBacked: true,
    description: 'Aged temple cedar bracket sets (斗拱) and carved eaves fascia with wood growth rings and rime frost.',
  },
  lacquerDeep: {
    id: 'wukongThunderclap/lacquer-deep',
    role: 'lacquerDeep',
    class: 'dielectric',
    roughnessRange: [0.42, 0.84],
    metalness: 0,
    lutBacked: true,
    description: 'Weathered crimson-umber temple colonnade lacquer with chipped timber edges and subtle cold frost.',
  },
  roofSlate: {
    id: 'wukongThunderclap/roof-slate',
    role: 'roofSlate',
    class: 'dielectric',
    roughnessRange: [0.44, 0.86],
    metalness: 0,
    lutBacked: true,
    description: 'Curved dark slate Chinese temple roof tiles (筒瓦) with procedural tile courses and windward snow frost.',
  },
  pineBark: {
    id: 'wukongThunderclap/pine-bark',
    role: 'pineBark',
    class: 'dielectric',
    roughnessRange: [0.62, 0.94],
    metalness: 0,
    lutBacked: true,
    description: 'Deeply fissured ancient mountain pine bark dusted along upper trunk arcs with clinging snow pillows.',
  },
  pineNeedle: {
    id: 'wukongThunderclap/pine-needle',
    role: 'pineNeedle',
    class: 'foliage',
    roughnessRange: [0.48, 0.88],
    metalness: 0,
    lutBacked: true,
    description: 'Frosted winter alpine pine needle fans with windward snow-rime dusting and gentle cold-wind sway.',
  },
  winterTwig: {
    id: 'wukongThunderclap/winter-twig',
    role: 'winterTwig',
    class: 'dielectric',
    roughnessRange: [0.56, 0.92],
    metalness: 0,
    lutBacked: true,
    description: 'Dark alpine winter deciduous branches coated with crisp windward rime frost.',
  },
  bronzeAged: {
    id: 'wukongThunderclap/bronze-aged',
    role: 'bronzeAged',
    class: 'metal',
    roughnessRange: [0.28, 0.68],
    metalness: 0.88,
    lutBacked: true,
    description: 'Hammered antique temple bronze eaves lanterns, censer, and pagoda spire base with frost-rim patina.',
  },
  bronzeGold: {
    id: 'wukongThunderclap/bronze-gold',
    role: 'bronzeGold',
    class: 'metal',
    roughnessRange: [0.22, 0.56],
    metalness: 0.92,
    lutBacked: true,
    description: 'Gilded antique bronze sacred rings (相轮), finials, and dragon-ear handles with cold frost highlights.',
  },
  flame: {
    id: 'wukongThunderclap/lantern-flame',
    role: 'flame',
    class: 'emissive',
    roughnessRange: [0.2, 0.4],
    metalness: 0,
    lutBacked: true,
    description: 'Warm amber temple lantern candle core driving selective MRT emissive bloom.',
  },
  altarWarm: {
    id: 'wukongThunderclap/altar-warm',
    role: 'altarWarm',
    class: 'emissive',
    roughnessRange: [0.25, 0.5],
    metalness: 0,
    lutBacked: true,
    description: 'Warm recessed Mahavira Hall sanctuary altar glow & incense censer ember bed.',
  },
};

const BUILDERS: Record<ThunderclapRole, () => SurfaceOut> = {
  snowDrift: () => {
    const o = occ();
    const k = surfaceCurvature();
    // Single wind-ripple LUT fetch + Q3 snowAccumulation (3 fetches total across large snow screen area)
    const windRipples = lutFbm(vec3(P.x.mul(0.28), P.y.mul(0.18), P.z.mul(0.52)), 3);
    const cav = sat(float(1).sub(o).mul(0.75).add(smoothstep(0.6, 5.0, k.negate()).mul(0.35)).add(smoothstep(0.35, -0.35, windRipples).mul(0.2)));
    const s = snowAccumulation({
      P,
      N,
      cavity: cav,
      snowAmount: 1.0,
      slopeRange: [-0.2, 0.15],
      glintStrength: 0.58,
      sunDir: THUNDERCLAP_SUN_DIR,
      snowLit: THUNDERCLAP_SNOW_LIT,
      snowShadow: THUNDERCLAP_SNOW_SHADOW,
      pillowHeight: 0.014,
    });
    return {
      albedo: s.snowColor,
      roughness: s.snowRoughness,
      metalness: float(0),
      height: s.snowHeight.add(windRipples.mul(0.016)),
    };
  },

  roofSnow: () => {
    const o = occ();
    const cav = sat(float(1).sub(o).mul(0.68));
    const s = snowAccumulation({
      P,
      N,
      cavity: cav,
      snowAmount: 1.0,
      slopeRange: [-0.3, 0.1],
      glintStrength: 0.52,
      sunDir: THUNDERCLAP_SUN_DIR,
      snowLit: THUNDERCLAP_SNOW_LIT.mul(1.04),
      snowShadow: THUNDERCLAP_SNOW_SHADOW,
      pillowHeight: 0.016,
    });
    return {
      albedo: s.snowColor,
      roughness: s.snowRoughness,
      metalness: float(0),
      height: s.snowHeight,
    };
  },

  graniteFlagstone: () => buildGraniteBase('#43474e', [0.54, 0.9], 0.22, 0.74, 0.36),

  graniteCarved: () => buildGraniteBase('#5c616a', [0.58, 0.92], 0.42, 0.68, 0.44),

  graniteDark: () => buildGraniteBase('#3a3e46', [0.56, 0.9], 0.34, 0.62, 0.4),

  alpineRock: () => {
    const { fbmTex } = getVolumeNoiseLUT();
    // 1 shared cliff FBM fetch + 1 crag Worley fetch (replaces 4 fetches on distant mountains!)
    const cliffNoise = texture3D(fbmTex, P.mul(0.06 / 8));
    const macro = cliffNoise.b.mul(2.4).sub(1.2);
    const strata = abs(fract(P.y.mul(0.14).add(cliffNoise.g.mul(2.2))).sub(0.5)).mul(2);
    const cragEdge = lutCellEdge(P.mul(0.18));
    const crack = float(1).sub(smoothstep(0.0, 0.06, cragEdge));

    const rockBase = mix(hex('#343c48'), hex('#56606e'), sat(n01(macro).add(strata.mul(0.28))));
    const rock = rockBase.mul(float(1).sub(crack.mul(0.42)));
    const rockRough = range(0.68, 0.94, n01(macro).add(crack.mul(0.2)));
    const rockHeight = macro.mul(0.05).add(smoothstep(0, 0.16, cragEdge).mul(0.03)).add(strata.mul(0.015));

    // Dramatic alpine snow accumulation on slopes + couloirs leaving steep dark slate crags exposed!
    const altBoost = smoothstep(14.0, 52.0, P.y).mul(0.18);
    const blended = applySnowAccumulation(
      { albedo: rock, roughness: rockRough, metalness: float(0), height: rockHeight },
      {
        P,
        N,
        cavity: crack.mul(0.42).add(altBoost),
        snowAmount: 0.56,
        slopeRange: [0.42, 0.78],
        frostRim: 0.68,
        glintStrength: 0.35,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.018,
      },
    );
    return {
      albedo: blended.albedo,
      roughness: blended.roughness,
      metalness: float(0),
      height: blended.height,
    };
  },

  timberDark: () => {
    const o = occ();
    const k = surfaceCurvature();
    const g = grain();
    const streak = organicGrainStretch(P, g, 36, 0.8, 3);
    const crackN = abs(lutNoise(stretchAlongGrain(P, g, 22, 0.7)));
    const med = lutFbm(P.mul(1.8), 3);
    const crack = float(1).sub(smoothstep(0.0, 0.05, crackN)).mul(smoothstep(0.0, 0.35, med)).mul(lod(50));
    const rings = woodGrowthRings(P, g, 7, 0.35, 5);
    const grime = sat(float(1).sub(o).add(smoothstep(2, 10, k.negate()).mul(0.5)));

    let albedo = mix(hex('#1e1916'), hex('#322923'), sat(n01(streak).mul(1.3).sub(0.15)).mul(0.5).add(rings.mul(0.35)).add(0.15));
    albedo = mix(albedo, hex('#14100e'), crack.mul(0.75));
    albedo = mix(albedo, hex('#191716'), grime.mul(0.55));
    const roughness = range(0.58, 0.9, n01(med).mul(0.65).add(n01(streak).mul(0.25)).add(grime.mul(0.3)));
    const height = streak.mul(0.0004).sub(crack.mul(0.0007));

    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height },
      {
        P,
        N,
        cavity: grime,
        snowAmount: 0.22,
        frostRim: 0.42,
        glintStrength: 0.3,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.004,
      },
    );
    return { albedo: blended.albedo, roughness: blended.roughness, metalness: float(0), height: blended.height };
  },

  timberAged: () => {
    const o = occ();
    const g = grain();
    const streak = organicGrainStretch(P, g, 42, 0.9, 3);
    const med = lutFbm(P.mul(2.1), 3);
    const rings = woodGrowthRings(P, g, 7, 0.35, 5);
    const grime = sat(float(1).sub(o));

    let albedo = mix(hex('#332a24'), hex('#51443a'), sat(n01(streak).mul(0.55).add(rings.mul(0.35)).add(0.1)));
    albedo = mix(albedo, hex('#201c1a'), grime.mul(0.55));
    const roughness = range(0.56, 0.88, n01(med).mul(0.6).add(n01(streak).mul(0.3)).add(grime.mul(0.25)));
    const height = streak.mul(0.00038);

    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height },
      {
        P,
        N,
        cavity: grime,
        snowAmount: 0.32,
        frostRim: 0.55,
        glintStrength: 0.35,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.0045,
      },
    );
    return { albedo: blended.albedo, roughness: blended.roughness, metalness: float(0), height: blended.height };
  },

  lacquerDeep: () => {
    const o = occ();
    const k = surfaceCurvature();
    const g = grain();
    const gr = organicGrainStretch(P, g, 48, 1.1, 3);
    const convex = smoothstep(4, 18, k);
    const chip = sat(convex.mul(smoothstep(-0.05, 0.25, lutFbm(P.mul(14), 2))));
    const low = lutFbm(P.mul(0.9), 2);
    const rings = woodGrowthRings(P, g, 7, 0.35, 5);

    let albedo = hex('#52261e').mul(float(0.75).add(low.mul(0.22)).add(gr.mul(0.1)).add(rings.mul(0.18)));
    albedo = mix(albedo, hex('#3d2f26'), chip.mul(0.75));
    albedo = albedo.mul(float(1).sub(sat(float(1).sub(o)).mul(0.45)));
    const roughness = mix(range(0.42, 0.78, n01(low).add(gr.mul(0.18))), float(0.84), chip);
    const height = gr.mul(0.00022).sub(chip.mul(0.0005));

    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height },
      {
        P,
        N,
        cavity: sat(float(1).sub(o)),
        snowAmount: 0.16,
        frostRim: 0.38,
        glintStrength: 0.25,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.003,
      },
    );
    return { albedo: blended.albedo, roughness: blended.roughness, metalness: float(0), height: blended.height };
  },

  roofSlate: () => {
    const o = occ();
    const course = 0.24;
    const f = fract(P.y.div(course));
    const rib = sin(P.x.mul(18.0).add(P.z.mul(18.0))).mul(0.5).add(0.5);
    const seam = float(1).sub(smoothstep(0.0, 0.12, f)).mul(lod(1 / course));
    const wear = lutFbm(P.mul(2.4), 3);

    let albedo = mix(hex('#2a2f38'), hex('#454c57'), smoothstep(-0.2, 0.45, wear).mul(0.65).add(rib.mul(0.2)));
    albedo = albedo.mul(float(1).sub(seam.mul(0.42)));
    const roughness = range(0.44, 0.84, n01(wear).add(seam.mul(0.28)).sub(rib.mul(0.12)));
    const height = sin(f.mul(Math.PI)).mul(0.0022).mul(lod(1 / course)).add(rib.mul(0.0014).mul(lod(12))).add(wear.mul(0.0005));

    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height },
      {
        P,
        N,
        cavity: sat(float(1).sub(o).add(seam.mul(0.4))),
        snowAmount: 0.46,
        slopeRange: [0.3, 0.72],
        frostRim: 0.72,
        glintStrength: 0.44,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.006,
      },
    );
    return { albedo: blended.albedo, roughness: blended.roughness, metalness: float(0), height: blended.height };
  },

  pineBark: () => {
    const o = occ();
    const g = grain();
    const plates = lutCellEdge(stretchAlongGrain(P, g, 8.5, 2.0));
    const fine = organicGrainStretch(P, g, 28, 3.8, 2);
    const fiss = float(1).sub(smoothstep(0.0, 0.18, plates));
    const macro = lutFbm(P.mul(0.85), 2);

    let albedo = hex('#3d3630').mul(float(0.84).add(fine.mul(0.2)).add(macro.mul(0.16)));
    albedo = mix(albedo, hex('#1d1916'), fiss.mul(0.82));
    albedo = albedo.mul(float(1).sub(sat(float(1).sub(o)).mul(0.38)));
    const roughness = range(0.62, 0.94, fiss.mul(0.65).add(n01(fine).mul(0.35)));
    const height = float(1).sub(fiss).mul(0.011).add(fine.mul(0.0014));

    // Heavy snow & frost clinging to upward curved bark arcs (matches `entrance_2.jpg` & `scene_thunderclap.jpg`!)
    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height },
      {
        P,
        N,
        cavity: fiss.mul(0.65),
        snowAmount: 0.62,
        slopeRange: [0.28, 0.68],
        frostRim: 0.74,
        glintStrength: 0.4,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.007,
      },
    );
    return {
      albedo: blended.albedo,
      roughness: blended.roughness,
      metalness: float(0),
      height: blended.height,
      useSway: true,
    };
  },

  pineNeedle: () => {
    const v = lutFbm(P.mul(1.3).add(vec3(7, 2, 5)), 3);
    const f = lutNoise(P.mul(5.8));
    const baseCol = mix(hex('#222e23'), hex('#3d4c3e'), sat(n01(v).mul(0.7).add(f.mul(0.22)))).mul(
      float(0.84).add(f.mul(0.16)),
    );
    const baseRough = range(0.5, 0.88, n01(f));

    // Crisp winter snow frosting on upper pine needle fans
    const blended = applySnowAccumulation(
      { albedo: baseCol, roughness: baseRough, metalness: float(0), height: float(0) },
      {
        P,
        N,
        cavity: float(0.15),
        snowAmount: 0.56,
        slopeRange: [0.18, 0.62],
        frostRim: 0.84,
        glintStrength: 0.38,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.0,
      },
    );
    return {
      albedo: blended.albedo,
      roughness: blended.roughness,
      metalness: float(0),
      height: float(0),
      useSway: true,
      skipBump: true,
    };
  },

  winterTwig: () => {
    const o = occ();
    const g = grain();
    const fine = organicGrainStretch(P, g, 32, 3.0, 2);
    const albedo = hex('#423d39')
      .mul(float(0.84).add(fine.mul(0.2)))
      .mul(float(1).sub(sat(float(1).sub(o)).mul(0.4)));
    const roughness = range(0.56, 0.92, n01(fine));
    const blended = applySnowAccumulation(
      { albedo, roughness, metalness: float(0), height: fine.mul(0.002) },
      {
        P,
        N,
        cavity: float(0.25),
        snowAmount: 0.54,
        slopeRange: [0.22, 0.66],
        frostRim: 0.78,
        glintStrength: 0.35,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.004,
      },
    );
    return { albedo: blended.albedo, roughness: blended.roughness, metalness: float(0), height: blended.height };
  },

  bronzeAged: () => {
    const pat = antiqueBronzePatina({
      P,
      N,
      occ: occ(),
      curvature: surfaceCurvature(),
      hammerFreq: 18,
      baseColor: hex('#5e4e37'),
      darkColor: hex('#262018'),
      verdigrisColor: hex('#4e6b62'),
      roughnessRange: [0.28, 0.68],
      metalness: 0.88,
    });
    const blended = applySnowAccumulation(
      { albedo: pat.albedo, roughness: pat.roughness, metalness: pat.metalness, height: pat.height },
      {
        P,
        N,
        cavity: sat(float(1).sub(occ())),
        snowAmount: 0.28,
        frostRim: 0.54,
        glintStrength: 0.36,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.003,
      },
    );
    return {
      albedo: blended.albedo,
      roughness: blended.roughness,
      metalness: blended.metalness,
      height: blended.height,
    };
  },

  bronzeGold: () => {
    const pat = antiqueBronzePatina({
      P,
      N,
      occ: occ(),
      curvature: surfaceCurvature(),
      hammerFreq: 24,
      baseColor: hex('#ad8b4f'),
      darkColor: hex('#42331c'),
      verdigrisColor: hex('#5c786e'),
      roughnessRange: [0.22, 0.54],
      metalness: 0.92,
    });
    const blended = applySnowAccumulation(
      { albedo: pat.albedo, roughness: pat.roughness, metalness: pat.metalness, height: pat.height },
      {
        P,
        N,
        cavity: sat(float(1).sub(occ())),
        snowAmount: 0.2,
        frostRim: 0.45,
        glintStrength: 0.34,
        sunDir: THUNDERCLAP_SUN_DIR,
        snowLit: THUNDERCLAP_SNOW_LIT,
        snowShadow: THUNDERCLAP_SNOW_SHADOW,
        pillowHeight: 0.002,
      },
    );
    return {
      albedo: blended.albedo,
      roughness: blended.roughness,
      metalness: blended.metalness,
      height: blended.height,
    };
  },

  flame: () => {
    const flicker = lutNoise(P.mul(8.0).add(vec3(0, THUNDERCLAP_WIND_TIME.mul(1.8), 0))).mul(0.18).add(0.95);
    return {
      albedo: vec3(0),
      roughness: float(0.28),
      metalness: float(0),
      height: float(0),
      emissive: hex('#ffbc5e').mul(3.4).mul(flicker),
      skipBump: true,
    };
  },

  altarWarm: () => {
    const pulse = lutNoise(P.mul(3.5).add(vec3(0, THUNDERCLAP_WIND_TIME.mul(0.8), 0))).mul(0.12).add(0.94);
    return {
      albedo: vec3(0),
      roughness: float(0.38),
      metalness: float(0),
      height: float(0),
      emissive: hex('#f29e3d').mul(2.3).mul(pulse),
      skipBump: true,
    };
  },
};

const materialCache = new Map<string, BuiltThunderclapMaterial>();

export function buildThunderclapMaterial(
  role: ThunderclapRole,
  opts: { doubleSide?: boolean } = {},
): BuiltThunderclapMaterial {
  const key = `${role}|${opts.doubleSide ? 2 : 1}`;
  const hit = materialCache.get(key);
  if (hit) return hit;

  const meta = THUNDERCLAP_RECIPES[role];
  const s = BUILDERS[role]();

  let mat: THREE.Material;
  let normalWrites = 0;

  if (meta.class === 'emissive' && s.emissive) {
    const basic = new MeshBasicNodeMaterial({ color: 0x000000 });
    basic.emissiveNode = s.emissive;
    mat = basic;
  } else {
    const std = new MeshStandardNodeMaterial();
    std.colorNode = s.albedo;
    std.roughnessNode = s.roughness;
    std.metalnessNode = s.metalness;
    if (!s.skipBump) {
      std.normalNode = bumpNormal(s.height);
      normalWrites = 1;
    }
    if (s.emissive) std.emissiveNode = s.emissive;
    if (s.useSway) std.positionNode = positionLocal.add(windOffset());
    mat = std;
  }

  mat.side = opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  mat.name = meta.id;

  const built: BuiltThunderclapMaterial = {
    meta,
    material: mat,
    albedoNode: s.albedo,
    roughnessNode: s.roughness,
    metalnessNode: s.metalness,
    normalWrites,
  };
  materialCache.set(key, built);
  return built;
}

export function getAllThunderclapRoles(): ThunderclapRole[] {
  return Object.keys(THUNDERCLAP_RECIPES) as ThunderclapRole[];
}
