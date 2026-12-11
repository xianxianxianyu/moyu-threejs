import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  float,
  fract,
  mix,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  getVolumeNoiseLUT,
  lod,
  lutFbm,
  lutNoise,
  lutWarpVec3,
  surfaceCurvature,
} from '@/runtime';
import {
  rubbleDustAccumulation,
  spalledConcreteRebar,
} from '@/styles/photoreal-gritty/ops';
import type { BattlefieldRole } from '@/assets/battlefield11r';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};
const range = (lo: number, hi: number, t: F): F => mix(float(lo), float(hi), sat(t));

const P = positionWorld;
const N = normalWorld;
const occ = (): F => contactOccNode();
const seed = (): F => attribute('aSeed', 'float');

/** Shared dynamic time & mood uniforms for subtle ember flicker & dusk firestorm glow boost. */
export const BATTLEFIELD_TIME = uniform(0);
export const BATTLEFIELD_MOOD_MIX = uniform(0);

export interface BattlefieldRecipeMeta {
  id: string;
  role: BattlefieldRole;
  class: 'dielectric' | 'metal' | 'emissive';
  roughnessRange: [number, number];
  metalness: number;
  lutBacked: boolean;
  q3Ops: string[];
  description: string;
}

export interface BuiltBattlefieldMaterial {
  meta: BattlefieldRecipeMeta;
  material: MeshStandardNodeMaterial;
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
  skipBump?: boolean;
}

function finalizeMaterial(
  meta: BattlefieldRecipeMeta,
  surf: SurfaceOut,
  bumpStrength = 1.0,
): BuiltBattlefieldMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = meta.id;
  mat.colorNode = surf.albedo;
  mat.roughnessNode = surf.roughness;
  mat.metalnessNode = surf.metalness;
  if (surf.emissive) {
    mat.emissiveNode = surf.emissive;
  }
  let normalWrites = 0;
  if (!surf.skipBump) {
    mat.normalNode = bumpNormal(surf.height, bumpStrength);
    normalWrites = 1;
  }
  if (meta.role === 'corrugatedTin') {
    mat.side = THREE.DoubleSide;
  }
  return {
    meta,
    material: mat,
    albedoNode: surf.albedo,
    roughnessNode: surf.roughness,
    metalnessNode: surf.metalness,
    normalWrites,
  };
}

/**
 * Build the complete 15-recipe Frostbite-grade `battlefield11r` TSL material library.
 * 100% Q1 `VolumeNoiseLUT` backed (0 runtime Perlin/Worley ALU loops) + Q3 `photoreal-gritty` ops.
 */
export function createBattlefieldMaterials(): Record<BattlefieldRole, BuiltBattlefieldMaterial> {
  getVolumeNoiseLUT();
  const curv = surfaceCurvature();
  const aOcc = occ();
  const aSeed = seed();

  // 1. Sunlit warm ochre/sandstone spalled Mediterranean stucco (right cover wall & sunlit ruined blocks)
  const stuccoOchre = finalizeMaterial(
    {
      id: 'battlefield11r/spalled-stucco-ochre',
      role: 'stuccoOchre',
      class: 'dielectric',
      roughnessRange: [0.74, 0.96],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar'],
      description: 'Weathered warm-ochre urban plaster flaking into chipped structural concrete, granular dark aggregate, bullet pocks, and blast soot.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#aa977d').mul(float(0.92).add(aSeed.mul(0.16))),
        concreteColor: hex('#746e64'),
        aggregateColor: hex('#3b3833'),
        damageIntensity: 0.56,
        sootIntensity: 0.34,
        bulletPockIntensity: 0.48,
        splashGrimeHeight: 1.35,
        roughnessRange: [0.74, 0.96],
      });
      return {
        albedo: sp.albedo,
        roughness: sp.roughness,
        metalness: sp.metalness,
        height: sp.height,
      };
    })(),
    1.75,
  );

  // 2. Cool weathered grey-slate concrete/stucco (left shadowed facade, blasted corner flank, burning block)
  const stuccoSlate = finalizeMaterial(
    {
      id: 'battlefield11r/spalled-stucco-slate',
      role: 'stuccoSlate',
      class: 'dielectric',
      roughnessRange: [0.72, 0.96],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar'],
      description: 'Blast-scorched cool slate-grey urban stucco and concrete facade with organic peeling spalls, vertical smoke streaks, and pockmarks.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#646970').mul(float(0.9).add(aSeed.mul(0.18))),
        concreteColor: hex('#515252'),
        aggregateColor: hex('#2e2d2c'),
        damageIntensity: 0.64,
        sootIntensity: 0.48,
        bulletPockIntensity: 0.42,
        splashGrimeHeight: 1.5,
        roughnessRange: [0.72, 0.96],
      });
      return {
        albedo: sp.albedo,
        roughness: sp.roughness,
        metalness: sp.metalness,
        height: sp.height,
      };
    })(),
    1.85,
  );

  // 3. Heavy blasted reinforced concrete slabs, jagged broken parapets & corner pilasters
  const concreteCore = finalizeMaterial(
    {
      id: 'battlefield11r/exposed-concrete-core',
      role: 'concreteCore',
      class: 'dielectric',
      roughnessRange: [0.75, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'rubbleDustAccumulation'],
      description: 'Raw fractured reinforced concrete core with granular gravel aggregate, rebar rust flecks, and upward khaki dust accumulation.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#7a746a'),
        concreteColor: hex('#635e56'),
        aggregateColor: hex('#373530'),
        damageIntensity: 0.80,
        sootIntensity: 0.40,
        bulletPockIntensity: 0.50,
        splashGrimeHeight: 1.05,
        roughnessRange: [0.75, 0.97],
      });
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo: sp.albedo,
        baseRoughness: sp.roughness,
        baseMetalness: sp.metalness,
        dustColor: hex('#b5a48a'),
        dustStrength: 0.58,
        streakStrength: 0.32,
        oilGrimeStrength: 0.30,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height: sp.height.add(dust.heightDelta),
      };
    })(),
    2.0,
  );

  // 4. Precast concrete coping caps, window lintels, stringcourses & Jersey barriers
  const concreteCoping = finalizeMaterial(
    {
      id: 'battlefield11r/concrete-coping-cap',
      role: 'concreteCoping',
      class: 'dielectric',
      roughnessRange: [0.70, 0.95],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'rubbleDustAccumulation'],
      description: 'Lighter precast concrete coping ledges, sills, and Jersey barricades with chipped beveled edges, rain streaks, and top dust settling.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#a8a093'),
        concreteColor: hex('#888278'),
        aggregateColor: hex('#514d46'),
        damageIntensity: 0.40,
        sootIntensity: 0.24,
        bulletPockIntensity: 0.36,
        splashGrimeHeight: 0.6,
        roughnessRange: [0.70, 0.94],
      });
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo: sp.albedo,
        baseRoughness: sp.roughness,
        dustColor: hex('#c5b59c'),
        dustStrength: 0.56,
        streakStrength: 0.36,
        oilGrimeStrength: 0.24,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height: sp.height.add(dust.heightDelta),
      };
    })(),
    1.0,
  );

  // 5. Dust-caked shattered clay brick / cinderblock masonry exposed in broken wall cavities & debris
  const brickMasonry = finalizeMaterial(
    {
      id: 'battlefield11r/exposed-brick-masonry',
      role: 'brickMasonry',
      class: 'dielectric',
      roughnessRange: [0.78, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Dust-caked shattered muted terracotta brick and mortar courses exposed inside blasted wall cores and rubble fragments.',
    },
    (() => {
      const courseY = P.y.mul(8.5);
      const rowIdx = courseY.floor();
      const stagger = fract(rowIdx.mul(0.5)).mul(0.5);
      const bx = fract(P.x.add(P.z).mul(3.4).add(stagger));
      const by = fract(courseY);
      const mortarX = smoothstep(0.0, 0.09, bx).mul(smoothstep(1.0, 0.91, bx));
      const mortarY = smoothstep(0.0, 0.15, by).mul(smoothstep(1.0, 0.85, by));
      const brickMask = mortarX.mul(mortarY);
      const brickVar = n01(lutFbm(P.mul(2.0), 3));
      // Desaturated dusty Mediterranean clay brick (not bright new red brick!)
      const brickCol = mix(hex('#6d5446'), hex('#8a6b59'), brickVar);
      const mortarCol = hex('#9c9180').mul(float(0.86).add(brickVar.mul(0.24)));
      const plasterDust = smoothstep(0.52, 0.82, n01(lutFbm(P.mul(0.85), 3)));
      const baseAlbedo = mix(mix(mortarCol, brickCol, brickMask), hex('#9b8e7b'), plasterDust.mul(0.52));
      const baseRough = range(0.78, 0.96, float(1).sub(brickVar).mul(0.5).add(float(1).sub(brickMask).mul(0.5)));
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#beae94'),
        dustStrength: 0.70,
        streakStrength: 0.25,
        oilGrimeStrength: 0.32,
      });
      const fine = lutNoise(P.mul(16.0)).mul(lod(16.0));
      const height = brickMask.mul(0.008).add(fine.mul(0.0018)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.1,
  );

  // 6. Continuous uneven warm-khaki dusty rubble streetbed (sunlit sandy-khaki rubble carpet matching hero-ref.jpg!)
  const streetRubbleBed = finalizeMaterial(
    {
      id: 'battlefield11r/dusty-rubble-streetbed',
      role: 'streetRubbleBed',
      class: 'dielectric',
      roughnessRange: [0.72, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Sunlit warm-khaki dust and granular gravel carpet over worn scorched asphalt with oil streaks and tactile micro-stone relief.',
    },
    (() => {
      const warp = lutWarpVec3(P.mul(0.28)).mul(0.55);
      const Pw = P.add(warp);
      const macro = n01(lutFbm(Pw.mul(0.22), 3));
      const mid = n01(lutFbm(Pw.mul(1.2), 3));
      const grit = n01(lutFbm(P.mul(6.2), 3)).mul(lod(6.2));
      const pebbles = smoothstep(0.56, 0.86, n01(lutNoise(P.mul(15.0)))).mul(lod(15.0));

      const asphaltCol = hex('#4b4844').mul(float(0.86).add(mid.mul(0.24)));
      const gravelCol = mix(hex('#9c8d77'), hex('#cbbba0'), macro.mul(0.55).add(grit.mul(0.35)).add(pebbles.mul(0.15)));
      const dustCover = smoothstep(0.12, 0.56, macro.mul(0.6).add(mid.mul(0.4)));
      const baseAlbedo = mix(asphaltCol, gravelCol, dustCover);
      const baseRough = range(0.74, 0.97, dustCover.mul(0.6).add(grit.mul(0.4)));

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#c7b79c'),
        grimeColor: hex('#37332e'),
        dustStrength: 0.78,
        streakStrength: 0.14,
        oilGrimeStrength: 0.34,
        upThreshold: 0.18,
      });

      const fine = lutNoise(P.mul(24.0)).mul(lod(24.0));
      const height = grit
        .mul(0.011)
        .add(pebbles.mul(0.008))
        .add(mid.mul(0.006))
        .add(fine.mul(0.0022))
        .add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.25,
  );

  // 7. Instanced multi-scale concrete & masonry rubble chunks (world-space granular stone — zero polka-dot dimples!)
  const rubbleChunk = finalizeMaterial(
    {
      id: 'battlefield11r/rubble-concrete-chunk',
      role: 'rubbleChunk',
      class: 'dielectric',
      roughnessRange: [0.76, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'World-space varied broken concrete and masonry rubble chunks with bright dusty top facets and crisp granular micro-relief.',
    },
    (() => {
      const nMacro = n01(lutFbm(P.mul(0.65), 3));
      const nMid = n01(lutFbm(P.mul(3.4), 3)).mul(lod(3.4));
      const nFine = lutNoise(P.mul(16.0)).mul(lod(16.0));
      const baseStone = mix(hex('#756e64'), hex('#b9a990'), nMacro.mul(0.7).add(nMid.mul(0.3)));
      const baseAlbedo = baseStone.mul(float(0.88).add(nFine.mul(0.14)));
      const baseRough = range(0.76, 0.98, nMacro.mul(0.5).add(nMid.mul(0.5)));

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#cbbba0'),
        dustStrength: 0.76,
        streakStrength: 0.18,
        oilGrimeStrength: 0.30,
        upThreshold: 0.28,
      });
      const height = nMid.mul(0.007).add(nFine.mul(0.0022)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.15,
  );

  // 8. Oxidized rusted steel rebar rods, lamp poles, pipes & structural scrap
  const rustedRebar = finalizeMaterial(
    {
      id: 'battlefield11r/rusted-rebar-steel',
      role: 'rustedRebar',
      class: 'metal',
      roughnessRange: [0.42, 0.86],
      metalness: 0.72,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Dark oxidized steel rebar and weathered urban lamp poles with rust crusts, ribbed micro-relief, and dust film.',
    },
    (() => {
      const rustFbm = n01(lutFbm(P.mul(4.5), 3));
      const rustMask = smoothstep(0.52, 0.86, rustFbm);
      const darkSteel = hex('#24272b');
      const rustOxide = mix(hex('#3d251a'), hex('#593320'), n01(lutNoise(P.mul(14.0))));
      const baseAlbedo = mix(darkSteel, rustOxide, rustMask.mul(0.68));
      const baseRough = range(0.42, 0.84, rustMask);
      const baseMetal = mix(float(0.84), float(0.36), rustMask);
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        baseMetalness: baseMetal,
        dustColor: hex('#968874'),
        dustStrength: 0.24,
        streakStrength: 0.18,
        oilGrimeStrength: 0.22,
      });
      const rib = sin(P.x.add(P.y).add(P.z).mul(48.0)).mul(0.0016).mul(lod(18.0));
      const height = rustFbm.mul(0.0035).add(rib).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height,
      };
    })(),
    0.95,
  );

  // 9. Burned-out wrecked vehicle hull (charred dark satin metal roof/trunk catching specular rim + thick khaki dust layer)
  const charredVehicle = finalizeMaterial(
    {
      id: 'battlefield11r/charred-vehicle-hull',
      role: 'charredVehicle',
      class: 'metal',
      roughnessRange: [0.30, 0.86],
      metalness: 0.65,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Fire-scorched sedan body panels with blistered soot patina, satin specular metallic roof/trunk highlights, and upward khaki dust.',
    },
    (() => {
      const blister = n01(lutFbm(P.mul(2.4), 3));
      const charPatch = smoothstep(0.42, 0.82, n01(lutFbm(P.mul(0.85), 3)));
      const steelPaint = mix(hex('#2f353c'), hex('#484e54'), blister);
      const scorchRust = mix(hex('#222020'), hex('#583827'), blister);
      const baseAlbedo = mix(steelPaint, scorchRust, charPatch.mul(0.62));
      const baseRough = range(0.28, 0.74, charPatch.mul(0.68).add(blister.mul(0.32)));
      const baseMetal = mix(float(0.78), float(0.32), charPatch);
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        baseMetalness: baseMetal,
        dustColor: hex('#aa9c86'),
        dustStrength: 0.50,
        streakStrength: 0.42,
        oilGrimeStrength: 0.42,
        upThreshold: 0.44,
      });
      const height = blister.mul(0.004).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height,
      };
    })(),
    0.9,
  );

  // 10. Corrugated rusty sheet-metal scraps half-buried in debris
  const corrugatedTin = finalizeMaterial(
    {
      id: 'battlefield11r/weathered-corrugated-tin',
      role: 'corrugatedTin',
      class: 'metal',
      roughnessRange: [0.44, 0.88],
      metalness: 0.64,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Dented galvanized corrugated tin sheets weathered with rust streaks and thick battlefield ash dust.',
    },
    (() => {
      const n = n01(lutFbm(P.mul(2.1), 3));
      const rust = smoothstep(0.42, 0.78, n);
      const baseAlbedo = mix(hex('#6d7276'), hex('#72442c'), rust);
      const baseRough = range(0.44, 0.85, rust);
      const baseMetal = mix(float(0.78), float(0.22), rust);
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        baseMetalness: baseMetal,
        dustStrength: 0.56,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height: n.mul(0.0035).add(dust.heightDelta),
      };
    })(),
    0.95,
  );

  // 11. Tactical khaki burlap sandbags
  const sandbagBurlap = finalizeMaterial(
    {
      id: 'battlefield11r/tactical-sandbag-burlap',
      role: 'sandbagBurlap',
      class: 'dielectric',
      roughnessRange: [0.82, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Coarse woven dusty khaki burlap sandbags with crease occlusion and fine fabric cross-weave relief.',
    },
    (() => {
      const weave = sin(P.x.mul(90.0)).mul(sin(P.z.mul(90.0))).mul(0.5).add(0.5).mul(lod(24.0));
      const stain = n01(lutFbm(P.mul(1.9), 3));
      const baseAlbedo = mix(hex('#948468'), hex('#bba989'), stain.mul(0.7).add(aSeed.mul(0.3)));
      const baseRough = range(0.84, 0.98, stain);
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#c7b79c'),
        dustStrength: 0.45,
        oilGrimeStrength: 0.30,
      });
      const height = weave.mul(0.002).add(stain.mul(0.0035)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    0.85,
  );

  // 12. Deep charred soot-black interior cavities inside blown-out windows & garage openings
  const darkInterior = finalizeMaterial(
    {
      id: 'battlefield11r/dark-interior-void',
      role: 'darkInterior',
      class: 'dielectric',
      roughnessRange: [0.86, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: [],
      description: 'Soot-blackened interior rooms behind shattered doorways and windows providing deep architectural contrast.',
    },
    (() => {
      const m = n01(lutFbm(P.mul(0.9), 2));
      const albedo = mix(hex('#17191d'), hex('#26282c'), m).mul(float(0.65).add(aOcc.mul(0.35)));
      const roughness = range(0.86, 0.99, m);
      return { albedo, roughness, metalness: float(0), height: m.mul(0.003) };
    })(),
    0.55,
  );

  // 13. Splintered charred wooden window shutters & structural timber
  const charredTimber = finalizeMaterial(
    {
      id: 'battlefield11r/charred-timber-shutter',
      role: 'charredTimber',
      class: 'dielectric',
      roughnessRange: [0.74, 0.96],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Weathered and fire-singed shutter timber with stretched vertical wood grain and dust accumulation.',
    },
    (() => {
      const grain = n01(lutFbm(vec3(P.x.mul(10.0), P.y.mul(1.2), P.z.mul(10.0)), 3));
      const baseAlbedo = mix(hex('#2d2621'), hex('#56473a'), grain);
      const baseRough = range(0.74, 0.95, float(1).sub(grain));
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustStrength: 0.35,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height: grain.mul(0.004).add(dust.heightDelta),
      };
    })(),
    0.85,
  );

  // 14. Dark rubberized overhead utility cables & draped electrical wires
  const utilityCable = finalizeMaterial(
    {
      id: 'battlefield11r/utility-cable-rubber',
      role: 'utilityCable',
      class: 'dielectric',
      roughnessRange: [0.64, 0.88],
      metalness: 0,
      lutBacked: true,
      q3Ops: [],
      description: 'Matte weathered dark rubber sheathing for sagging overhead power lines, draped lintel wires, and charred tires.',
    },
    (() => {
      const m = n01(lutNoise(P.mul(4.5)));
      const albedo = mix(hex('#1c1e22'), hex('#313337'), m);
      const roughness = range(0.64, 0.88, m);
      return { albedo, roughness, metalness: float(0), height: m.mul(0.002) };
    })(),
    0.5,
  );

  // 15. Smoldering incandescent ember coals along burning building parapets (drives selective MRT bloom)
  const emberCoals = finalizeMaterial(
    {
      id: 'battlefield11r/ember-coals-glow',
      role: 'emberCoals',
      class: 'emissive',
      roughnessRange: [0.78, 0.96],
      metalness: 0,
      lutBacked: true,
      q3Ops: [],
      description: 'Smoldering charred rubble glowing along burning rooftops with animated ember pulse driving selective MRT bloom.',
    },
    (() => {
      const coalN = n01(lutFbm(P.mul(1.8), 3));
      const pulse = sin(BATTLEFIELD_TIME.mul(3.4).add(P.x.mul(1.7)).add(P.z.mul(1.3))).mul(0.22).add(0.88);
      const hotMask = smoothstep(0.32, 0.78, coalN);
      const albedo = mix(hex('#1c1716'), hex('#4d2616'), hotMask);
      const glowCol = mix(hex('#e84a0c'), hex('#ffb844'), smoothstep(0.52, 0.88, coalN));
      const boost = mix(float(2.6), float(4.8), BATTLEFIELD_MOOD_MIX);
      const emissive = glowCol.mul(hotMask).mul(pulse).mul(boost);
      return {
        albedo,
        roughness: range(0.78, 0.96, float(1).sub(hotMask)),
        metalness: float(0),
        height: coalN.mul(0.007),
        emissive,
      };
    })(),
    0.8,
  );

  return {
    stuccoOchre,
    stuccoSlate,
    concreteCore,
    concreteCoping,
    brickMasonry,
    streetRubbleBed,
    rubbleChunk,
    rustedRebar,
    charredVehicle,
    corrugatedTin,
    sandbagBurlap,
    darkInterior,
    charredTimber,
    utilityCable,
    emberCoals,
  };
}

/** Suppress unused warning for abs helper if needed by external consumers. */
export const _tslAbs = abs;
