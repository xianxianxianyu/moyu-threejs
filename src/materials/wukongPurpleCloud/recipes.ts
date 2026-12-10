import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  fract,
  hash,
  instanceIndex,
  max,
  mix,
  normalWorld,
  positionWorld,
  screenUV,
  sin,
  smoothstep,
  texture,
  texture3D,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode as occ,
  getVolumeNoiseLUT,
  lod,
  lutCellEdge,
  lutFbm,
  lutNoise,
  surfaceCurvature as curvature,
} from '@/runtime';
import {
  antiqueBronzePatina,
  creviceCavityMask,
  granularSandFuzz,
  microMineralGrit,
  organicGrainStretch,
  stretchAlongGrain,
  weatheringPits,
  woodGrowthRings,
  worldMossAccumulation,
} from '@/styles/photoreal-ornate/ops';
import { autumnSubsurfaceFoliage } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import ds from '@/design-system/wukong-purple-cloud.json';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const range = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), sat(t));
const hex = (s: string): V3 => {
  const c = new THREE.Color(s);
  return vec3(c.r, c.g, c.b);
};

// Shared reactive uniforms for mood switches & live animation (0 = deterministic capture)
export const purpleCloudSunDir = uniform(new THREE.Vector3(-0.62, 0.45, -0.58).normalize());
export const purpleCloudSunIntensity = uniform(1.0);
export const purpleCloudWindTime = uniform(0.0);
export const purpleCloudWarmGlow = uniform(0.65);

export type PurpleCloudRecipeId =
  | 'courtyardEarth'
  | 'flagstone'
  | 'stoneCarved'
  | 'ancientBark'
  | 'daoistRoofTile'
  | 'darkPavilionTimber'
  | 'plasterWall'
  | 'antiqueBronze'
  | 'mountainCliff'
  | 'waterfallFlow'
  | 'autumnCanopy'
  | 'autumnCanopyCrimson'
  | 'fallenLeaves'
  | 'pebbleRock'
  | 'lanternGlow'
  | 'courtyardPuddle'
  | 'fernFoliage';

export interface PurpleCloudMaterialContext {
  /** Multi-receiver DirtyPlanarReflector render-target texture for shallow spring water. */
  reflectionTexture?: THREE.Texture | null;
  /** Disable alpha cutout on foliage when rendered on opaque LookDev spheres/cubes. */
  lookdevOpaque?: boolean;
}

export interface PurpleCloudRecipeMeta {
  id: PurpleCloudRecipeId;
  class: 'dielectric' | 'metal' | 'foliage' | 'water' | 'emissive';
  roughnessRange: [number, number];
  metalness: number;
  description: string;
}

export const PURPLE_CLOUD_RECIPE_META: Record<PurpleCloudRecipeId, PurpleCloudRecipeMeta> = {
  courtyardEarth: {
    id: 'courtyardEarth',
    class: 'dielectric',
    roughnessRange: [0.78, 0.96],
    metalness: 0,
    description: 'Sun-dappled dry packed mountain ochre earth with pebble grit, silt cracks, mossy verge & contact grime.',
  },
  flagstone: {
    id: 'flagstone',
    class: 'dielectric',
    roughnessRange: [0.70, 0.95],
    metalness: 0,
    description: 'Weathered mountain granite flagstones & terrace steps with chisel seams, quartz flecks & moss crevices.',
  },
  stoneCarved: {
    id: 'stoneCarved',
    class: 'dielectric',
    roughnessRange: [0.68, 0.94],
    metalness: 0,
    description: 'Carved Daoist stone lantern, pillar plinth & cloud-scroll masonry with crevice patina.',
  },
  ancientBark: {
    id: 'ancientBark',
    class: 'dielectric',
    roughnessRange: [0.80, 0.97],
    metalness: 0,
    description: 'Deeply furrowed gnarled dark ancient bark with anisotropic plates, crevice shadow & mossy hollows.',
  },
  daoistRoofTile: {
    id: 'daoistRoofTile',
    class: 'dielectric',
    roughnessRange: [0.36, 0.84],
    metalness: 0,
    description: 'Charcoal-slate curved Chinese roof tiles catching raking morning sheen with trough moss & weathered dust.',
  },
  darkPavilionTimber: {
    id: 'darkPavilionTimber',
    class: 'dielectric',
    roughnessRange: [0.56, 0.90],
    metalness: 0,
    description: 'Weathered dark brown-charcoal lacquered Daoist columns, beams, rafters & dougong brackets.',
  },
  plasterWall: {
    id: 'plasterWall',
    class: 'dielectric',
    roughnessRange: [0.78, 0.96],
    metalness: 0,
    description: 'Aged Daoist courtyard lime-plaster veranda wall with water streaks, hairline cracks & damp skirt.',
  },
  antiqueBronze: {
    id: 'antiqueBronze',
    class: 'metal',
    roughnessRange: [0.26, 0.72],
    metalness: 0.92,
    description: 'Hammered antique temple bronze brazier & ornaments with concave verdigris patina.',
  },
  mountainCliff: {
    id: 'mountainCliff',
    class: 'dielectric',
    roughnessRange: [0.74, 0.97],
    metalness: 0,
    description: 'Stratified Purple Cloud Mountain granite cliffs with autumn crimson-ochre hillside moss & scrub bands.',
  },
  waterfallFlow: {
    id: 'waterfallFlow',
    class: 'water',
    roughnessRange: [0.06, 0.24],
    metalness: 0,
    description: 'Cascading silver-white distant gorge waterfall with animated foam streaks and soft misty spray.',
  },
  autumnCanopy: {
    id: 'autumnCanopy',
    class: 'foliage',
    roughnessRange: [0.38, 0.88],
    metalness: 0,
    description: 'Backlit golden-amber/russet/olive-gold instanced leaf sprig clusters via Q3 autumnSubsurfaceFoliage.',
  },
  autumnCanopyCrimson: {
    id: 'autumnCanopyCrimson',
    class: 'foliage',
    roughnessRange: [0.40, 0.88],
    metalness: 0,
    description: 'Fiery crimson-russet mountain maple sprig clusters for flanking gorge slopes.',
  },
  fallenLeaves: {
    id: 'fallenLeaves',
    class: 'foliage',
    roughnessRange: [0.46, 0.86],
    metalness: 0,
    description: 'Curled fallen golden ginkgo & crimson maple leaf carpet on courtyard earth and roof tiles.',
  },
  pebbleRock: {
    id: 'pebbleRock',
    class: 'dielectric',
    roughnessRange: [0.72, 0.96],
    metalness: 0,
    description: 'Angular weathered mountain gravel & fractured granite stones.',
  },
  lanternGlow: {
    id: 'lanternGlow',
    class: 'emissive',
    roughnessRange: [0.45, 0.65],
    metalness: 0,
    description: 'Warm Daoist paper-lantern & brazier ember core feeding MRT selective bloom.',
  },
  courtyardPuddle: {
    id: 'courtyardPuddle',
    class: 'water',
    roughnessRange: [0.04, 0.22],
    metalness: 0,
    description: 'Shallow mountain spring rainwater seepage in stone basin backed by DirtyPlanarReflector.',
  },
  fernFoliage: {
    id: 'fernFoliage',
    class: 'foliage',
    roughnessRange: [0.48, 0.84],
    metalness: 0,
    description: 'Sun-dried autumn mountain fern & golden-olive grass tufts tucked beside boulders.',
  },
};

const grainAttr = (): V3 => attribute('aGrain', 'vec3');
const seedAttr = (): F => attribute('aSeed', 'float');

function makeStandard(id: PurpleCloudRecipeId, doubleSide = false): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = `wukongPurpleCloud/${id}`;
  mat.side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  mat.userData.recipe = id;
  mat.userData.normalWrites = 1;
  return mat;
}

/**
 * Build all 17 procedural TSL materials for `009-wukong-purple-cloud-autumn`.
 * Every recipe is backed by Q1 `VolumeNoiseLUT` + single-height `bumpNormal` and Q3 `photoreal-ornate` ops.
 */
export function buildPurpleCloudMaterials(
  ctx: PurpleCloudMaterialContext = {},
): Record<PurpleCloudRecipeId, THREE.Material> {
  const { fbmTex } = getVolumeNoiseLUT();
  const P = positionWorld;
  const N = normalWorld;
  const pal = { ...ds.palette.dominant60, ...ds.palette.secondary30, ...ds.palette.accent10 };

  const out = {} as Record<PurpleCloudRecipeId, THREE.Material>;

  // 1. courtyardEarth — dry packed ochre mountain earth + silt cracks + grit + damp moss edges (3 LUT fetches total!)
  {
    const mat = makeStandard('courtyardEarth');
    const o = occ();
    const k = curvature();
    // Single 3D LUT fetch packs macro (b) + mid (g) + fine-alt (a) channels cleanly!
    const earthSample = texture3D(fbmTex, P.mul(0.26 / 8));
    const macro = earthSample.b.mul(3.0).sub(1.5);
    const midSample = texture3D(fbmTex, P.mul(1.75 / 8).add(vec3(3.2 / 8, 0, 5.1 / 8)));
    const mid = midSample.b.mul(3.0).sub(1.5);
    const fine = midSample.a.mul(2.0).sub(1.0).mul(lod(11));
    const cracks = float(1).sub(smoothstep(0.0, 0.08, lutCellEdge(P.mul(1.9)))).mul(lod(5));
    const { grainN, fleck, quartz } = microMineralGrit(P);
    const { sand, fuzz } = granularSandFuzz(P);
    const { moss, mossColor, mossHeight } = worldMossAccumulation({
      P,
      N,
      cavity: float(1).sub(o),
      mossAmount: 0.24,
      mossDeep: hex('#3c4727'),
      mossLight: hex('#66713c'),
      fuzz,
      midColorNoise: mid,
    });

    // Sun-baked warm ochre-sienna mountain courtyard earth (matching steam_2.jpg warm golden ground!)
    const dryOchre = hex(pal.courtyardEarth);
    const warmDust = hex('#c99a5b');
    const darkLoam = hex('#593e22');
    let albedo = mix(darkLoam, dryOchre, sat(n01(macro).mul(0.72).add(n01(mid).mul(0.38))));
    albedo = mix(albedo, warmDust, smoothstep(0.08, 0.60, macro.add(mid.mul(0.42))).mul(0.58));
    albedo = albedo.mul(float(0.92).add(fine.mul(0.14)).add(sand.mul(0.16)).add(grainN.mul(0.09)));
    albedo = mix(albedo, hex('#422e19'), cracks.mul(0.38));
    albedo = mix(albedo, hex('#52402b'), fleck.mul(0.24)).mul(float(1).add(quartz.mul(0.14)));
    // Moss only in damp peripheral hollows & steep rock seams
    const edgeMoss = moss.mul(smoothstep(0.55, 0.94, float(1).sub(o).add(smoothstep(0.22, 0.62, macro.negate()).mul(0.48))));
    albedo = mix(albedo, mossColor, edgeMoss.mul(0.65));
    albedo = mix(albedo, hex('#332415'), sat(float(1).sub(o).add(sat(k.negate().mul(0.08)))).mul(0.52));

    const roughness = mix(
      range([0.78, 0.96], n01(mid).mul(0.65).add(n01(grainN).mul(0.25)).add(cracks.mul(0.15))),
      float(0.95),
      edgeMoss,
    );
    const height = macro
      .mul(0.008)
      .add(mid.mul(0.003))
      .add(sand.mul(0.0012))
      .add(grainN.mul(0.0007))
      .sub(cracks.mul(0.0025))
      .add(mossHeight);

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.0);
    out.courtyardEarth = mat;
  }

  // 2. flagstone & 3. stoneCarved — weathered mountain granite flagstones & carved Daoist masonry
  const buildStone = (id: 'flagstone' | 'stoneCarved', baseHex: string, mossAmt: number) => {
    const mat = makeStandard(id);
    const o = occ();
    const k = curvature();
    const sd = seedAttr();
    const Ps = P.add(vec3(sd.mul(29.3), sd.mul(13.7), sd.mul(19.1)));

    const macro = lutFbm(Ps.mul(1.4), 4);
    const chisel = lutCellEdge(P.mul(id === 'stoneCarved' ? 4.4 : 2.8));
    const { grainN, fleck, quartz } = microMineralGrit(P);
    const pit = weatheringPits(P);
    const { cav, crev } = creviceCavityMask(o, k, chisel, pit, macro);

    const midSample = texture3D(fbmTex, P.mul(2.4 / 8).add(vec3(3 / 8, 1 / 8, 7 / 8)));
    const mottle = midSample.b.mul(3.0).sub(1.5).mul(0.15).add(lutFbm(P.mul(8.5), 2).mul(lod(8.5)).mul(0.12));
    const { sand, fuzz } = granularSandFuzz(P);

    const { moss, mossColor, mossHeight } = worldMossAccumulation({
      P,
      N,
      cavity: cav,
      mossAmount: mossAmt,
      mossDeep: hex('#3c4a28'),
      mossLight: hex('#6c783e'),
      fuzz,
      midColorNoise: midSample.a.mul(2.0).sub(1.0),
    });

    const tone = float(0.84).add(sd.mul(0.32)).mul(mix(vec3(1.02, 0.99, 0.93), vec3(0.95, 0.97, 1.02), sd));
    const stone = hex(baseHex).mul(tone).mul(float(0.88).add(macro.mul(0.18)).add(mottle).add(sand.mul(0.24)).add(grainN.mul(0.14)));
    let albedo = mix(stone, hex('#2f2d2a'), fleck.mul(0.5)).mul(float(1).add(quartz.mul(0.32)));
    // Subtle warm ochre dust settling on flat sunlit stone faces
    const dustMask = smoothstep(0.6, 0.95, N.y).mul(smoothstep(-0.1, 0.45, lutFbm(P.mul(0.85), 2))).mul(0.32);
    albedo = mix(albedo, hex('#9a825f'), dustMask);
    albedo = mix(albedo, hex('#262420'), crev.mul(0.58));
    albedo = mix(albedo, mossColor, moss.mul(0.85));
    albedo = mix(albedo, hex('#2a251f'), sat(float(1).sub(o)).mul(0.62));

    const roughness = mix(
      range([0.68, 0.95], n01(macro).add(grainN.mul(0.18)).add(crev.mul(0.06)).sub(0.08)),
      float(0.95),
      moss,
    );
    const height = macro
      .mul(0.0042)
      .add(smoothstep(0, 0.12, chisel).mul(0.0022))
      .add(grainN.mul(0.0007))
      .add(sand.mul(0.0006))
      .sub(pit.mul(0.0014))
      .add(mossHeight);

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.0);
    out[id] = mat;
  };
  buildStone('flagstone', pal.flagstone, 0.34);
  buildStone('stoneCarved', pal.stoneCarved, 0.28);

  // 4. ancientBark — deeply furrowed muscular dark ancient tree bark with mossy hollows
  {
    const mat = makeStandard('ancientBark');
    const o = occ();
    const k = curvature();
    const g = grainAttr();
    const furrow = organicGrainStretch(P, g, 16.0, 1.35, 3, 18);
    const deepFissure = float(1).sub(smoothstep(0.0, 0.14, lutCellEdge(stretchAlongGrain(P, g, 9.5, 1.2)))).mul(lod(14));
    const macro = lutFbm(P.mul(1.8), 3);
    const fine = lutNoise(P.mul(32)).mul(lod(32));
    const { fuzz } = granularSandFuzz(P);

    const { moss, mossColor, mossHeight } = worldMossAccumulation({
      P,
      N,
      cavity: sat(float(1).sub(o).add(deepFissure.mul(0.5))),
      mossAmount: 0.30,
      mossDeep: hex('#374423'),
      mossLight: hex('#647236'),
      fuzz,
      midColorNoise: macro,
    });

    const barkDark = hex('#19130e');
    const barkMid = hex(pal.ancientBark);
    const barkHighlight = hex('#4f3f31');
    let albedo = mix(barkDark, barkMid, sat(n01(furrow).mul(0.85).add(n01(macro).mul(0.35))));
    albedo = mix(albedo, barkHighlight, smoothstep(0.2, 0.65, furrow.add(sat(k.mul(0.08)))).mul(0.55));
    albedo = mix(albedo, hex('#120d0a'), sat(deepFissure.mul(0.85).add(float(1).sub(o).mul(0.55))));
    // Keep bark moss concentrated on upper bough ledges & lower root base
    const barkMoss = moss.mul(smoothstep(0.38, 0.85, N.y)).mul(0.75);
    albedo = mix(albedo, mossColor, barkMoss);

    const roughness = range([0.88, 0.99], n01(furrow).mul(0.55).add(deepFissure.mul(0.35)).add(fine.mul(0.15)));
    const height = furrow.mul(0.0085).sub(deepFissure.mul(0.011)).add(fine.mul(0.0012)).add(mossHeight);

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.15);
    out.ancientBark = mat;
  }

  // 5. daoistRoofTile — charcoal-slate cylindrical roof tiles catching warm raking sun sheen
  {
    const mat = makeStandard('daoistRoofTile');
    const o = occ();
    const k = curvature();
    const course = 0.24;
    const f = fract(P.y.div(course));
    const seam = float(1).sub(smoothstep(0.0, 0.11, f)).mul(lod(1 / course));
    const wear = lutFbm(P.mul(2.4), 3);
    const micro = lutNoise(P.mul(26)).mul(lod(26));
    const moss = smoothstep(0.36, 0.68, lutFbm(P.mul(1.6).add(vec3(2, 9, 4)), 3))
      .mul(smoothstep(0.35, 0.85, N.y))
      .mul(float(1).sub(smoothstep(3, 12, k)))
      .mul(0.65);

    const baseTile = hex(pal.daoistRoofTile);
    const glazeHighlight = hex('#535860');
    let albedo = mix(baseTile, glazeHighlight, smoothstep(-0.18, 0.42, wear));
    albedo = albedo.mul(float(1).sub(seam.mul(0.48))).mul(float(0.92).add(micro.mul(0.1)));
    // Subtle warm ochre autumn dust settling in upper ridges
    albedo = mix(albedo, hex('#705d43'), smoothstep(0.55, 0.92, N.y).mul(n01(wear)).mul(0.24));
    albedo = mix(albedo, hex('#3f4c28'), moss);
    albedo = mix(albedo, hex('#14161a'), sat(float(1).sub(o)).mul(0.58));

    // Low roughness on sunlit weathered tile crowns (0.30) so morning sun skims across cylindrical ridges like steam_2.jpg!
    const sheenMask = smoothstep(0.25, 0.85, N.y).mul(n01(lutFbm(P.mul(0.8), 2)));
    const roughness = mix(
      range([0.30, 0.80], n01(wear).sub(sheenMask.mul(0.48)).add(seam.mul(0.28)).add(micro.mul(0.12))),
      float(0.92),
      moss,
    );
    const height = sin(f.mul(Math.PI))
      .mul(0.0022)
      .mul(lod(1 / course))
      .add(wear.mul(0.0008))
      .add(micro.mul(0.0004))
      .add(moss.mul(0.0012));

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.0);
    out.daoistRoofTile = mat;
  }

  // 6. darkPavilionTimber — weathered dark charcoal-brown Daoist columns, beams, dougong & rafters
  {
    const mat = makeStandard('darkPavilionTimber');
    const o = occ();
    const k = curvature();
    const g = grainAttr();
    const streak = organicGrainStretch(P, g, 42, 0.85, 3);
    const rings = woodGrowthRings(P, g, 7.5, 0.35, 5);
    const crackN = abs(lutNoise(stretchAlongGrain(P, g, 24, 0.7)));
    const med = lutFbm(P.mul(2.1), 3);
    const crack = float(1).sub(smoothstep(0.0, 0.055, crackN)).mul(smoothstep(0.0, 0.35, med)).mul(lod(52));
    const grime = sat(float(1).sub(o).add(smoothstep(2, 10, k.negate()).mul(0.55)).add(smoothstep(-0.2, -0.8, N.y).mul(0.4)));
    const edgeWear = smoothstep(6, 20, k).mul(0.35);

    const lateWood = hex('#1f1610');
    const timberBase = hex(pal.pavilionTimber);
    const wornEdge = hex('#614935');
    let albedo = mix(lateWood, timberBase, sat(n01(streak).mul(1.3).sub(0.15)).mul(0.5).add(rings.mul(0.38)).add(0.12));
    albedo = mix(albedo, wornEdge, edgeWear);
    albedo = mix(albedo, lateWood.mul(0.6), crack.mul(0.8));
    albedo = mix(albedo, hex('#1a1410'), grime.mul(0.62));

    const roughness = range([0.56, 0.90], n01(med).mul(0.65).add(n01(streak).mul(0.25)).add(grime.mul(0.32)).sub(edgeWear.mul(0.35)));
    const height = streak.mul(0.0005).sub(crack.mul(0.0008));

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.0);
    out.darkPavilionTimber = mat;
  }

  // 7. plasterWall — aged Daoist courtyard plaster wall with rain streaks & damp stone skirt
  {
    const mat = makeStandard('plasterWall');
    const o = occ();
    const macro = lutFbm(P.mul(0.85), 3);
    const streak = smoothstep(0.12, 0.55, lutFbm(vec3(P.x.mul(5.5), P.y.mul(0.65), P.z.mul(5.5)), 3));
    const { grainN } = microMineralGrit(P);
    const hairline = float(1).sub(smoothstep(0.0, 0.045, lutCellEdge(P.mul(1.6)))).mul(lod(8));
    const baseDamp = smoothstep(1.2, 0.1, P.y).mul(0.55);

    let albedo = hex(pal.plasterWall).mul(float(0.88).add(macro.mul(0.18)).add(grainN.mul(0.08)));
    albedo = mix(albedo, hex('#4f4a41'), streak.mul(0.35));
    albedo = mix(albedo, hex('#38342e'), hairline.mul(0.5));
    albedo = mix(albedo, hex('#35322b'), sat(baseDamp.add(float(1).sub(o).mul(0.6))).mul(0.62));

    const roughness = range([0.78, 0.96], n01(macro).mul(0.65).add(grainN.mul(0.22)).add(streak.mul(0.12)));
    const height = macro.mul(0.0018).add(grainN.mul(0.0006)).sub(hairline.mul(0.0015));

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 1.0);
    out.plasterWall = mat;
  }

  // 8. antiqueBronze — Q3 antiqueBronzePatina for Daoist incense brazier & ornaments
  {
    const mat = makeStandard('antiqueBronze');
    const res = antiqueBronzePatina({
      P,
      N,
      occ: occ(),
      curvature: curvature(),
      hammerFreq: 34,
      baseColor: hex(pal.bronze),
      darkColor: hex('#3b2d1a'),
      verdigrisColor: hex('#4e6f5c'),
      roughnessRange: [0.26, 0.70],
      metalness: 0.92,
    });
    mat.colorNode = res.albedo;
    mat.roughnessNode = res.roughness;
    mat.metalnessNode = res.metalness;
    mat.normalNode = bumpNormal(res.height, 1.0);
    out.antiqueBronze = mat;
  }

  // 9. mountainCliff — Purple Cloud Mountain stratified granite cliffs with autumn crimson-amber bands (2 LUT fetches!)
  {
    const mat = makeStandard('mountainCliff');
    const cliffSample = texture3D(fbmTex, P.mul(0.06 / 8));
    const macro = cliffSample.b.mul(3.0).sub(1.5);
    const strataSample = texture3D(fbmTex, vec3(P.x.mul(0.08 / 8), P.y.mul(0.36 / 8), P.z.mul(0.08 / 8)));
    const strata = strataSample.b.mul(3.0).sub(1.5);
    const fine = strataSample.a.mul(2.0).sub(1.0).mul(lod(1.5));
    const fracture = float(1).sub(smoothstep(0.0, 0.10, lutCellEdge(P.mul(0.55)))).mul(lod(0.8));

    const cliffGrey = hex(pal.mountainCliff);
    const cliffDark = hex('#2d333a');
    const cliffWarm = hex('#6c665c');
    let albedo = mix(cliffDark, cliffGrey, sat(n01(strata).mul(0.7).add(n01(macro).mul(0.4))));
    albedo = mix(albedo, cliffWarm, smoothstep(0.2, 0.65, macro).mul(0.35));
    albedo = mix(albedo, hex('#23272c'), fracture.mul(0.20));

    // Autumn hillside foliage/scrub bands clinging to mountain slopes (rich crimson-amber autumn ridges!)
    const ledgeMask = smoothstep(0.22, 0.70, N.y).mul(smoothstep(-0.35, 0.30, cliffSample.g.mul(2.7).sub(1.35)));
    const autumnBand = mix(
      hex('#8f3412'),
      mix(hex('#c27618'), hex('#63541c'), smoothstep(-0.2, 0.4, cliffSample.a.mul(2.0).sub(1.0))),
      smoothstep(-0.3, 0.35, macro),
    );
    albedo = mix(albedo, autumnBand, ledgeMask.mul(0.84));

    const roughness = range([0.74, 0.97], n01(strata).mul(0.55).add(fracture.mul(0.3)).add(ledgeMask.mul(0.2)));
    const height = strata.mul(0.12).add(fine.mul(0.03)).sub(fracture.mul(0.08));

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(height, 0.9);
    out.mountainCliff = mat;
  }

  // 10. waterfallFlow — cascading silver-white distant mountain waterfall with animated foam
  {
    const mat = makeStandard('waterfallFlow', true);
    const t = purpleCloudWindTime;
    const u = uv();
    const flow1 = lutFbm(vec3(u.x.mul(9.0), u.y.mul(3.2).add(t.mul(0.9)), float(1.3)), 3).mul(0.5).add(0.5);
    const flow2 = lutNoise(vec3(u.x.mul(18.0), u.y.mul(8.0).add(t.mul(1.65)), float(4.7))).mul(0.5).add(0.5);
    const edgeFeather = smoothstep(0.0, 0.24, u.x).mul(smoothstep(1.0, 0.76, u.x));
    const topBotFeather = smoothstep(0.0, 0.14, u.y).mul(smoothstep(1.0, 0.86, u.y));
    const foam = sat(flow1.mul(0.68).add(flow2.mul(0.45)));

    const waterCol = mix(hex('#9eb0be'), hex('#eef5fa'), smoothstep(0.28, 0.78, foam));
    mat.transparent = true;
    mat.depthWrite = false;
    mat.colorNode = waterCol;
    mat.roughnessNode = range([0.08, 0.26], float(1).sub(foam));
    mat.metalnessNode = float(0);
    mat.emissiveNode = waterCol.mul(0.22).mul(purpleCloudSunIntensity);
    mat.opacityNode = sat(edgeFeather.mul(topBotFeather).mul(smoothstep(0.18, 0.65, foam)).mul(0.88));
    out.waterfallFlow = mat;
  }

  // 11. autumnCanopy — HERO golden-amber/russet/olive-gold instanced leaf sprigs (Q3 autumnSubsurfaceFoliage!)
  const buildCanopy = (
    id: 'autumnCanopy' | 'autumnCanopyCrimson',
    gold: string,
    russet: string,
    olive: string,
    sss: string,
    sssStr: number,
  ) => {
    const mat = makeStandard(id, true);
    const res = autumnSubsurfaceFoliage({
      sunDir: purpleCloudSunDir,
      sunIntensity: purpleCloudSunIntensity,
      windTime: purpleCloudWindTime,
      goldenColor: gold,
      russetColor: russet,
      oliveGoldColor: olive,
      translucencyColor: sss,
      translucencyStrength: sssStr,
      windAmplitude: 0.042,
      alphaTest: 0.42,
      useAlphaCutout: !ctx.lookdevOpaque,
    });
    mat.colorNode = res.albedo;
    mat.roughnessNode = res.roughness;
    mat.metalnessNode = res.metalness;
    mat.emissiveNode = res.emissive;
    if (ctx.lookdevOpaque) {
      mat.normalNode = res.normal;
    }
    // Keep dielectric sky Fresnel subtle on dry autumn leaves so shaded leaves stay rich golden-umber, never grey-blue!
    mat.envMapIntensity = 0.24;
    if (!ctx.lookdevOpaque) {
      mat.alphaTest = res.alphaTest;
      mat.opacityNode = res.opacity;
      mat.positionNode = res.positionOffset;
    }
    out[id] = mat;
  };
  // Blazing molten honey-gold (#e69e1c) + deep sunlit amber (#c96d12) + warm russet accents (#993812)
  buildCanopy('autumnCanopy', '#d97e04', '#a84406', '#7d5608', '#ff9e08', 0.96);
  buildCanopy('autumnCanopyCrimson', '#c43e0a', '#7c1a06', '#9e520a', '#ff6410', 0.80);

  // 12. fallenLeaves — curled instanced fallen autumn leaf carpet (rich golden ginkgo + burnt maple + crimson)
  {
    const mat = makeStandard('fallenLeaves', true);
    const inst = float(instanceIndex);
    const h1 = hash(inst.mul(1.73).add(5.3));
    const h2 = hash(inst.mul(3.17).add(19.1));
    const macro = lutNoise(P.mul(1.2)).mul(0.5).add(0.5);
    let col = mix(hex('#cf8214'), hex('#983210'), smoothstep(0.22, 0.84, h1));
    col = mix(col, hex('#785719'), smoothstep(0.55, 0.92, h2).mul(0.55));
    col = mix(col, hex('#b52e12'), smoothstep(0.75, 0.95, h1.mul(0.6).add(h2.mul(0.4))).mul(0.78));
    const vein = abs(uv().x.sub(0.5)).mul(2);
    col = col.mul(float(0.78).add(vein.mul(0.24)).add(macro.mul(0.14)));

    mat.colorNode = col;
    mat.roughnessNode = range([0.48, 0.86], h2.mul(0.65).add(macro.mul(0.35)));
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(vein.mul(0.0012), 0.7);
    out.fallenLeaves = mat;
  }

  // 13. pebbleRock — angular weathered mountain gravel & scattered stones
  {
    const mat = makeStandard('pebbleRock');
    const inst = float(instanceIndex);
    const h = hash(inst.mul(2.31).add(7.9));
    const { grainN, fleck } = microMineralGrit(P);
    const macro = lutFbm(P.mul(4.5), 2);
    const col = mix(hex('#58534b'), hex('#8a7e6e'), h)
      .mul(float(0.86).add(macro.mul(0.2)).add(grainN.mul(0.14)))
      .mul(float(1).sub(fleck.mul(0.3)));

    mat.colorNode = col;
    mat.roughnessNode = range([0.72, 0.95], h.mul(0.5).add(n01(macro).mul(0.5)));
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(macro.mul(0.003).add(grainN.mul(0.0008)), 1.0);
    out.pebbleRock = mat;
  }

  // 14. lanternGlow — warm Daoist sanctuary lantern paper / brazier ember glow
  {
    const mat = new MeshBasicNodeMaterial({ color: 0x000000 });
    mat.name = 'wukongPurpleCloud/lanternGlow';
    mat.userData.recipe = 'lanternGlow';
    mat.userData.normalWrites = 1;
    const flick = sin(purpleCloudWindTime.mul(4.2).add(P.x.mul(3.1))).mul(0.08).add(1.0);
    const grad = smoothstep(0.0, 0.9, uv().y).mul(0.35).add(0.65);
    const glow = mix(hex('#ff7c26'), hex('#ffd478'), grad).mul(purpleCloudWarmGlow).mul(2.4).mul(flick);
    mat.colorNode = vec3(0);
    mat.emissiveNode = glow;
    out.lanternGlow = mat;
  }

  // 15. courtyardPuddle — shallow spring seepage basin backed by DirtyPlanarReflector
  {
    const mat = makeStandard('courtyardPuddle');
    mat.userData.reflective = true;
    const ripple = lutNoise(P.mul(4.5).add(vec3(purpleCloudWindTime.mul(0.18), 0, purpleCloudWindTime.mul(0.12))));
    const edge = lutFbm(P.mul(1.8), 2);
    const waterBase = hex('#2c3236').mul(float(0.85).add(n01(edge).mul(0.25)));
    const V = cameraPosition.sub(P).normalize();
    const ndv = sat(dot(vec3(0, 1, 0), V));
    const fres = float(0.04).add(float(0.96).mul(float(1).sub(ndv).pow(4.5)));

    mat.colorNode = waterBase;
    mat.roughnessNode = range([0.04, 0.16], n01(ripple));
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(ripple.mul(0.0009), 0.75);

    if (ctx.reflectionTexture) {
      // Sample DirtyPlanarReflector render target with subtle horizontal ripple warp
      const rUv = vec2(float(1).sub(screenUV.x), screenUV.y).add(vec2(ripple.mul(0.004), ripple.mul(0.003)));
      const refl = texture(ctx.reflectionTexture, clamp(rUv, vec2(0.002, 0.002), vec2(0.998, 0.998))).rgb;
      mat.emissiveNode = refl.mul(max(fres, 0.42)).mul(0.85);
    }
    out.courtyardPuddle = mat;
  }

  // 16. fernFoliage — dried golden-olive mountain ferns & grass tufts
  {
    const mat = makeStandard('fernFoliage', true);
    const inst = float(instanceIndex);
    const h = hash(inst.mul(1.91).add(3.7));
    const tip = uv().y;
    const col = mix(hex('#3e4724'), mix(hex('#7c6e2c'), hex('#a86324'), h), smoothstep(0.15, 0.95, tip));
    const sway = sin(purpleCloudWindTime.mul(1.8).add(P.x.mul(1.2)).add(h.mul(6.28))).mul(0.03).mul(tip);
    mat.colorNode = col;
    mat.roughnessNode = range([0.52, 0.84], float(1).sub(tip).mul(0.5).add(h.mul(0.5)));
    mat.metalnessNode = float(0);
    mat.normalNode = bumpNormal(tip.mul(0.001), 0.6);
    if (!ctx.lookdevOpaque) {
      mat.positionNode = attribute('position', 'vec3').add(vec3(sway, 0, sway.mul(0.6)));
    }
    out.fernFoliage = mat;
  }

  return out;
}
