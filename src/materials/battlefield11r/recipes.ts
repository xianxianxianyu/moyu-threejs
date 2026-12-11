import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  float,
  mix,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  vec2,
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
  getGrittyMicroTextures,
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
 * Backed by Q1 `VolumeNoiseLUT` + Q3 startup-baked 1024x1024 procedural micro-detail DataTextures
 * (`concreteMicroTex`, `brickCoreTex`, `streetGravelTex`) — 0 external images, 0 runtime ALU noise loops.
 */
export function createBattlefieldMaterials(): Record<BattlefieldRole, BuiltBattlefieldMaterial> {
  getVolumeNoiseLUT();
  const { concreteMicroTex, brickCoreTex, streetGravelTex } = getGrittyMicroTextures();
  const curv = surfaceCurvature();
  const aOcc = occ();
  const aSeed = seed();

  const wallUv = vec2(P.x.add(P.z), P.y);
  const topUv = vec2(P.x, P.z);
  const topBlend = smoothstep(0.42, 0.78, abs(N.y));

  // 1. Sunlit warm ochre/sandstone spalled Mediterranean stucco (dry pitted plaster -> concrete -> brick core)
  const stuccoOchre = finalizeMaterial(
    {
      id: 'battlefield11r/spalled-stucco-ochre',
      role: 'stuccoOchre',
      class: 'dielectric',
      roughnessRange: [0.76, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'grittyMicroTextures'],
      description: 'Dry millimeter-pitted warm-ochre urban plaster flaking into chipped concrete, exposed damaged brick core, bullet pocks, and blast soot.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#a8957a').mul(float(0.92).add(aSeed.mul(0.16))),
        concreteColor: hex('#716b61'),
        aggregateColor: hex('#3a3732'),
        damageIntensity: 0.60,
        sootIntensity: 0.36,
        bulletPockIntensity: 0.52,
        brickCoreExposure: 0.74,
        splashGrimeHeight: 1.4,
        roughnessRange: [0.76, 0.98],
      });
      return {
        albedo: sp.albedo,
        roughness: sp.roughness,
        metalness: sp.metalness,
        height: sp.height,
      };
    })(),
    1.55,
  );

  // 2. Cool weathered grey-slate concrete/stucco (left shadowed facade, blasted corner flank, burning block)
  const stuccoSlate = finalizeMaterial(
    {
      id: 'battlefield11r/spalled-stucco-slate',
      role: 'stuccoSlate',
      class: 'dielectric',
      roughnessRange: [0.76, 0.98],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'grittyMicroTextures'],
      description: 'Blast-scorched cool slate-grey dry stucco and concrete facade with sharp flaking spalls, exposed brick cavities, and heavy vertical rain/soot streaks.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#666b72').mul(float(0.9).add(aSeed.mul(0.18))),
        concreteColor: hex('#505152'),
        aggregateColor: hex('#2d2c2b'),
        damageIntensity: 0.66,
        sootIntensity: 0.52,
        bulletPockIntensity: 0.48,
        brickCoreExposure: 0.78,
        splashGrimeHeight: 1.55,
        roughnessRange: [0.76, 0.98],
      });
      return {
        albedo: sp.albedo,
        roughness: sp.roughness,
        metalness: sp.metalness,
        height: sp.height,
      };
    })(),
    1.65,
  );

  // 3. Heavy blasted reinforced concrete slabs, jagged broken parapets & corner pilasters
  const concreteCore = finalizeMaterial(
    {
      id: 'battlefield11r/exposed-concrete-core',
      role: 'concreteCore',
      class: 'dielectric',
      roughnessRange: [0.78, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'rubbleDustAccumulation', 'grittyMicroTextures'],
      description: 'Raw fractured reinforced concrete core with 1024px pitted aggregate pores, rebar rust flecks, and pulverized khaki dust accumulation.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#787268'),
        concreteColor: hex('#615c54'),
        aggregateColor: hex('#34322e'),
        damageIntensity: 0.82,
        sootIntensity: 0.42,
        bulletPockIntensity: 0.54,
        brickCoreExposure: 0.34,
        splashGrimeHeight: 1.1,
        roughnessRange: [0.78, 0.98],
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
        dustStrength: 0.60,
        streakStrength: 0.34,
        oilGrimeStrength: 0.32,
        gravelScale: 0.85,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height: sp.height.add(dust.heightDelta),
      };
    })(),
    1.75,
  );

  // 4. Precast concrete coping caps, window lintels, stringcourses & Jersey barriers
  const concreteCoping = finalizeMaterial(
    {
      id: 'battlefield11r/concrete-coping-cap',
      role: 'concreteCoping',
      class: 'dielectric',
      roughnessRange: [0.74, 0.97],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['spalledConcreteRebar', 'rubbleDustAccumulation', 'grittyMicroTextures'],
      description: 'Dry precast concrete coping ledges, sills, and Jersey barricades with pitted pores, chipped beveled edges, rain streaks, and dust settling.',
    },
    (() => {
      const sp = spalledConcreteRebar({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        stuccoColor: hex('#a0988b'),
        concreteColor: hex('#807a70'),
        aggregateColor: hex('#48443e'),
        damageIntensity: 0.46,
        sootIntensity: 0.28,
        bulletPockIntensity: 0.42,
        brickCoreExposure: 0.0,
        splashGrimeHeight: 0.65,
        roughnessRange: [0.74, 0.96],
      });
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo: sp.albedo,
        baseRoughness: sp.roughness,
        dustColor: hex('#bfb096'),
        dustStrength: 0.56,
        streakStrength: 0.40,
        oilGrimeStrength: 0.26,
        gravelScale: 0.8,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height: sp.height.add(dust.heightDelta),
      };
    })(),
    1.5,
  );

  // 5. Exposed damaged brickwork & mortar masonry (1024px brickCoreTex — crisp chipped bricks & eroded mortar!)
  const brickMasonry = finalizeMaterial(
    {
      id: 'battlefield11r/exposed-brick-masonry',
      role: 'brickMasonry',
      class: 'dielectric',
      roughnessRange: [0.80, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation', 'grittyMicroTextures'],
      description: '1024px procedural damaged terracotta brickwork and eroded lime mortar exposed inside blasted wall cores and broken masonry clusters.',
    },
    (() => {
      const bSamp = mix(
        texture(brickCoreTex, wallUv.mul(0.56)),
        texture(brickCoreTex, topUv.mul(0.56)),
        topBlend,
      );
      const bH = bSamp.r;
      const bMask = bSamp.g;
      const bTone = bSamp.b;
      const bRough = bSamp.a;

      const brickCol = mix(hex('#5e4235'), hex('#875d49'), bTone);
      const mortarCol = hex('#958a7a').mul(float(0.84).add(bTone.mul(0.24)));
      const plasterRemnant = smoothstep(0.58, 0.84, n01(lutFbm(P.mul(0.9), 3)));
      const baseAlbedo = mix(mix(mortarCol, brickCol, bMask), hex('#988b77'), plasterRemnant.mul(0.45));
      const baseRough = clamp(bRough.mul(0.25).add(0.76), 0.78, 0.98);

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#baa98e'),
        dustStrength: 0.65,
        streakStrength: 0.26,
        oilGrimeStrength: 0.34,
        gravelScale: 0.9,
      });
      const height = bH.sub(0.5).mul(0.018).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.6,
  );

  // 6. Continuous pulverized war-zone gravel & brick-dust streetbed (1024px streetGravelTex — kills smooth sand look!)
  const streetRubbleBed = finalizeMaterial(
    {
      id: 'battlefield11r/dusty-rubble-streetbed',
      role: 'streetRubbleBed',
      class: 'dielectric',
      roughnessRange: [0.78, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation', 'grittyMicroTextures'],
      description: 'Pulverized war-zone gravel, crushed concrete grit, and brick dust carpet over worn scorched asphalt driven by 1024px procedural gravel micro-bump.',
    },
    (() => {
      const warp = lutWarpVec3(P.mul(0.26)).mul(0.5);
      const Pw = P.add(warp);
      const macro = n01(lutFbm(Pw.mul(0.20), 3));
      const mid = n01(lutFbm(Pw.mul(1.05), 3));

      // Two overlapping frequencies of 1024px streetGravelTex -> zero tiling, razor-sharp gravel crunch!
      const gFine = texture(streetGravelTex, topUv.mul(0.72));
      const gCoarse = texture(streetGravelTex, topUv.mul(0.26).add(vec2(0.37, 0.61)));
      const gravH = gFine.r.mul(0.65).add(gCoarse.r.mul(0.35));
      const gravTone = gFine.g.mul(0.62).add(gCoarse.g.mul(0.38));
      const gravBrick = gFine.b.mul(0.6).add(gCoarse.b.mul(0.4));
      const gravAo = gFine.a;

      const asphaltCol = hex('#3d3b39').mul(float(0.82).add(gravTone.mul(0.34)));
      const crushedPlaster = mix(hex('#8c7e6a'), hex('#c4b49a'), gravTone);
      const brickDustMix = mix(crushedPlaster, hex('#91725d'), gravBrick.mul(0.40));
      const dustCover = smoothstep(0.10, 0.54, macro.mul(0.58).add(mid.mul(0.42)));
      const baseAlbedo = mix(asphaltCol, brickDustMix, dustCover).mul(float(0.76).add(gravAo.mul(0.34)));
      const baseRough = clamp(range(0.80, 0.99, dustCover.mul(0.55).add(gravAo.mul(0.45))), 0.78, 0.99);

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#bfb096'),
        grimeColor: hex('#2d2925'),
        dustStrength: 0.68,
        streakStrength: 0.14,
        oilGrimeStrength: 0.36,
        upThreshold: 0.18,
        gravelScale: 0.95,
      });

      const height = gravH.sub(0.5).mul(0.026).add(mid.mul(0.004)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.85,
  );

  // 7. Instanced multi-scale fractured concrete & masonry rubble chunks (1024px concreteMicroTex + brickCoreTex!)
  const rubbleChunk = finalizeMaterial(
    {
      id: 'battlefield11r/rubble-concrete-chunk',
      role: 'rubbleChunk',
      class: 'dielectric',
      roughnessRange: [0.80, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation', 'grittyMicroTextures'],
      description: 'Granular fractured concrete slabs, hollow cinderblocks, and masonry rubble chunks with 1024px pitted aggregate micro-bump breaking up every planar facet.',
    },
    (() => {
      const mSamp = mix(
        texture(concreteMicroTex, wallUv.mul(1.15)),
        texture(concreteMicroTex, topUv.mul(1.15)),
        topBlend,
      );
      const bSamp = texture(brickCoreTex, wallUv.mul(0.85));
      const nMacro = n01(lutFbm(P.mul(0.75), 3));
      const brickBit = smoothstep(0.68, 0.86, nMacro).mul(float(1).sub(topBlend));

      const rawConc = mix(hex('#645e56'), hex('#a69882'), nMacro).mul(float(0.70).add(mSamp.b.mul(0.54)));
      const brickCol = mix(hex('#8c8273'), hex('#765241'), bSamp.g).mul(float(0.78).add(bSamp.b.mul(0.32)));
      const baseAlbedo = mix(rawConc, brickCol, brickBit.mul(0.65));
      const baseRough = clamp(range(0.80, 0.99, mSamp.a.mul(0.6).add(nMacro.mul(0.4))), 0.80, 0.99);

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#c2b298'),
        dustStrength: 0.72,
        streakStrength: 0.22,
        oilGrimeStrength: 0.34,
        upThreshold: 0.30,
        gravelScale: 1.15,
      });
      const height = mSamp.r
        .sub(0.5)
        .mul(0.018)
        .add(mSamp.g.sub(0.5).mul(0.012))
        .add(brickBit.mul(bSamp.r.sub(0.5)).mul(0.012))
        .add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    1.8,
  );

  // 8. Oxidized dark gunmetal steel rebar rods, wrought-iron balcony grilles, lamp poles & drainpipes
  const rustedRebar = finalizeMaterial(
    {
      id: 'battlefield11r/rusted-rebar-steel',
      role: 'rustedRebar',
      class: 'metal',
      roughnessRange: [0.42, 0.86],
      metalness: 0.74,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Dark oxidized gunmetal steel rebar, wrought-iron railings, and weathered lamp poles with subtle rust patina and dust film.',
    },
    (() => {
      const rustFbm = n01(lutFbm(P.mul(4.5), 3));
      const rustMask = smoothstep(0.54, 0.86, rustFbm);
      const darkSteel = hex('#222529');
      const rustOxide = mix(hex('#3d251a'), hex('#593320'), n01(lutNoise(P.mul(14.0))));
      const baseAlbedo = mix(darkSteel, rustOxide, rustMask.mul(0.65));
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
        dustStrength: 0.22,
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

  // 9. Burned-out wrecked vehicle hull (deep charred dark steel + blistered paint + fire-oxidized rust + dusty tops)
  const charredVehicle = finalizeMaterial(
    {
      id: 'battlefield11r/charred-vehicle-hull',
      role: 'charredVehicle',
      class: 'metal',
      roughnessRange: [0.28, 0.90],
      metalness: 0.72,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation', 'grittyMicroTextures'],
      description: 'Fire-scorched sedan steel panels with blistered charcoal paint, fire-oxidized rust patches, crisp metallic rim highlights, and settled khaki dust.',
    },
    (() => {
      const mSamp = mix(
        texture(concreteMicroTex, wallUv.mul(1.4)),
        texture(concreteMicroTex, topUv.mul(1.4)),
        topBlend,
      );
      const blister = n01(lutFbm(P.mul(2.8), 3));
      const charPatch = smoothstep(0.38, 0.76, n01(lutFbm(P.mul(0.95), 3)));
      const rustFire = smoothstep(0.58, 0.84, n01(lutFbm(P.mul(1.9).add(vec3(2.4, 0.5, 1.3)), 3)));

      // Deep charred slate-black automotive body (kills brown plastic look!)
      const darkCharPaint = mix(hex('#1c2026'), hex('#2f353d'), blister);
      const blisterSoot = hex('#141416').mul(float(0.8).add(mSamp.b.mul(0.35)));
      const oxidizedRust = mix(hex('#4e2b1b'), hex('#6b3a22'), mSamp.g);

      let baseAlbedo: V3 = mix(darkCharPaint, blisterSoot, charPatch.mul(0.70));
      baseAlbedo = mix(baseAlbedo, oxidizedRust, rustFire.mul(0.55));
      const baseRough = clamp(
        range(0.26, 0.78, charPatch.mul(0.55).add(rustFire.mul(0.35)).add(mSamp.a.mul(0.25))),
        0.24,
        0.88,
      );
      const baseMetal = mix(float(0.84), float(0.28), sat(charPatch.mul(0.5).add(rustFire.mul(0.65))));

      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        baseMetalness: baseMetal,
        dustColor: hex('#9c8e78'),
        grimeColor: hex('#141416'),
        dustStrength: 0.44,
        streakStrength: 0.48,
        oilGrimeStrength: 0.52,
        upThreshold: 0.52,
        gravelScale: 1.2,
      });
      const height = mSamp.r.sub(0.5).mul(0.008).add(blister.mul(0.004)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height,
      };
    })(),
    1.15,
  );

  // 10. Corrugated rusty sheet-metal scraps & weathered AC casings
  const corrugatedTin = finalizeMaterial(
    {
      id: 'battlefield11r/weathered-corrugated-tin',
      role: 'corrugatedTin',
      class: 'metal',
      roughnessRange: [0.44, 0.88],
      metalness: 0.64,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Dented galvanized corrugated tin sheets and metal housings weathered with rust streaks and thick battlefield ash dust.',
    },
    (() => {
      const n = n01(lutFbm(P.mul(2.1), 3));
      const rust = smoothstep(0.42, 0.78, n);
      const baseAlbedo = mix(hex('#646a6e'), hex('#6e4028'), rust);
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
        dustStrength: 0.54,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: dust.metalness,
        height: n.mul(0.004).add(dust.heightDelta),
      };
    })(),
    1.0,
  );

  // 11. Tactical khaki burlap sandbags
  const sandbagBurlap = finalizeMaterial(
    {
      id: 'battlefield11r/tactical-sandbag-burlap',
      role: 'sandbagBurlap',
      class: 'dielectric',
      roughnessRange: [0.84, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Coarse woven dusty khaki burlap sandbags with crease occlusion and fine fabric cross-weave relief.',
    },
    (() => {
      const weave = sin(P.x.mul(90.0)).mul(sin(P.z.mul(90.0))).mul(0.5).add(0.5).mul(lod(24.0));
      const stain = n01(lutFbm(P.mul(1.9), 3));
      const baseAlbedo = mix(hex('#8f7f64'), hex('#b5a384'), stain.mul(0.7).add(aSeed.mul(0.3)));
      const baseRough = range(0.84, 0.98, stain);
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustColor: hex('#c2b298'),
        dustStrength: 0.45,
        oilGrimeStrength: 0.30,
      });
      const height = weave.mul(0.0022).add(stain.mul(0.0035)).add(dust.heightDelta);
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height,
      };
    })(),
    0.9,
  );

  // 12. Deep charred soot-black interior cavities inside blown-out windows & garage openings
  const darkInterior = finalizeMaterial(
    {
      id: 'battlefield11r/dark-interior-void',
      role: 'darkInterior',
      class: 'dielectric',
      roughnessRange: [0.88, 0.99],
      metalness: 0,
      lutBacked: true,
      q3Ops: [],
      description: 'Soot-blackened interior rooms behind shattered doorways and windows providing deep architectural contrast.',
    },
    (() => {
      const m = n01(lutFbm(P.mul(0.9), 2));
      const albedo = mix(hex('#17191d'), hex('#26282c'), m).mul(float(0.65).add(aOcc.mul(0.35)));
      const roughness = range(0.88, 0.99, m);
      return { albedo, roughness, metalness: float(0), height: m.mul(0.003) };
    })(),
    0.55,
  );

  // 13. Splintered charred wooden window shutters, broken mullions & debris planks
  const charredTimber = finalizeMaterial(
    {
      id: 'battlefield11r/charred-timber-shutter',
      role: 'charredTimber',
      class: 'dielectric',
      roughnessRange: [0.76, 0.96],
      metalness: 0,
      lutBacked: true,
      q3Ops: ['rubbleDustAccumulation'],
      description: 'Weathered and fire-singed shutter timber and broken mullions with stretched wood grain and dust accumulation.',
    },
    (() => {
      const grain = n01(lutFbm(vec3(P.x.mul(10.0), P.y.mul(1.2), P.z.mul(10.0)), 3));
      const baseAlbedo = mix(hex('#28221d'), hex('#4e4034'), grain);
      const baseRough = range(0.76, 0.95, float(1).sub(grain));
      const dust = rubbleDustAccumulation({
        P,
        N,
        occ: aOcc,
        curvature: curv,
        baseAlbedo,
        baseRoughness: baseRough,
        dustStrength: 0.38,
      });
      return {
        albedo: dust.albedo,
        roughness: dust.roughness,
        metalness: float(0),
        height: grain.mul(0.0045).add(dust.heightDelta),
      };
    })(),
    0.9,
  );

  // 14. Dark rubberized overhead utility cables, draped wires & charred deflated tires
  const utilityCable = finalizeMaterial(
    {
      id: 'battlefield11r/utility-cable-rubber',
      role: 'utilityCable',
      class: 'dielectric',
      roughnessRange: [0.68, 0.92],
      metalness: 0,
      lutBacked: true,
      q3Ops: [],
      description: 'Matte weathered dark rubber sheathing for sagging overhead power lines, draped lintel wires, and charred tires.',
    },
    (() => {
      const m = n01(lutNoise(P.mul(4.5)));
      const albedo = mix(hex('#181a1d'), hex('#2c2e32'), m);
      const roughness = range(0.68, 0.92, m);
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
      const hotMask = smoothstep(0.34, 0.80, coalN);
      const albedo = mix(hex('#1c1716'), hex('#4d2616'), hotMask);
      const glowCol = mix(hex('#e84a0c'), hex('#ffb844'), smoothstep(0.54, 0.88, coalN));
      const boost = mix(float(2.4), float(4.6), BATTLEFIELD_MOOD_MIX);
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

export const _tslAbs = abs;
