import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  fract,
  length,
  mix,
  positionLocal,
  pow,
  screenUV,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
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
} from '@/styles/photoreal-ornate/ops';
import { windErodedSandstone } from '@/styles/photoreal-ornate/ops/windErodedSandstone';
import { grain, hex, N, n01, occ, P, range, sat, seed, tigerTime, type F, type V3 } from './nodes';

export interface TigerReflectionContext {
  texture: THREE.Texture;
  strength?: number;
}

export interface TigerBuiltMaterial {
  id: string;
  material: THREE.Material;
  albedo: V3;
  roughness: F;
  metalness: F;
  normalWrites: number;
}

export type TigerRecipeId =
  | 'wukongTiger/sandstone-cliff'
  | 'wukongTiger/sandstone-outcrop'
  | 'wukongTiger/sandstone-far'
  | 'wukongTiger/carved-buddha-stone'
  | 'wukongTiger/temple-ashlar-stone'
  | 'wukongTiger/votive-statue-stone'
  | 'wukongTiger/blood-pool-water'
  | 'wukongTiger/blood-pool-floor'
  | 'wukongTiger/gnarled-desert-bark'
  | 'wukongTiger/dry-desert-sand'
  | 'wukongTiger/dry-canyon-grass'
  | 'wukongTiger/antique-temple-bronze'
  | 'wukongTiger/altar-gold-emissive'
  | 'wukongTiger/woven-wine-jar'
  | 'wukongTiger/crimson-jar-seal';

interface SurfaceOut {
  albedo: V3;
  roughness: F;
  metalness: F;
  height?: F;
  emissive?: V3;
  sheen?: V3;
  sheenRoughness?: number;
  clearcoat?: F;
  clearcoatRoughness?: F;
  specularIntensity?: F;
  reflective?: boolean;
  sway?: boolean;
}

/**
 * Waterline capillary blood-wicking darkening right above `Y = 0.0` (matches `blood_pool_4k.jpg`!).
 */
function applyBloodWaterlineWicking(albedo: V3, roughness: F): [V3, F] {
  const wickNoise = lutFbm(P.mul(2.4).add(vec3(5.1, 0, 2.3)), 2).mul(0.11);
  const wetBand = float(1).sub(smoothstep(0.02, 0.48, P.y.add(wickNoise)));
  const crimsonTint = hex('#240604');
  const darkCol = mix(albedo.mul(0.38), crimsonTint, float(0.52));
  const outAlbedo = mix(albedo, darkCol, wetBand.mul(0.92));
  const outRough = mix(roughness, float(0.24), wetBand.mul(0.78));
  return [outAlbedo, outRough];
}

function buildSurface(id: TigerRecipeId, refl?: TigerReflectionContext): SurfaceOut {
  switch (id) {
    case 'wukongTiger/sandstone-cliff': {
      const s = windErodedSandstone({
        P,
        N,
        occ: occ(),
        curvature: curvature(),
        baseColor: hex('#7c6044'),
        strataDarkColor: hex('#422f20'),
        bleachedColor: hex('#a68a67'),
        sandColor: hex('#9c7b4f'),
        creviceColor: hex('#1e140d'),
        roughnessRange: [0.74, 0.96],
        strataFreq: 1.05,
        strataWarp: 1.35,
        windFluteStrength: 0.85,
        sandAccumulation: 0.68,
        bleachStrength: 0.36,
        heightScale: 1.35,
        detail: true,
      });
      return { albedo: s.albedo, roughness: s.roughness, metalness: s.metalness, height: s.height };
    }

    case 'wukongTiger/sandstone-outcrop': {
      const s = windErodedSandstone({
        P,
        N,
        occ: occ(),
        curvature: curvature(),
        baseColor: hex('#70563c'),
        strataDarkColor: hex('#3b2a1c'),
        bleachedColor: hex('#997e5c'),
        sandColor: hex('#96754b'),
        creviceColor: hex('#1b120b'),
        roughnessRange: [0.72, 0.96],
        strataFreq: 1.45,
        strataWarp: 1.05,
        windFluteStrength: 0.78,
        sandAccumulation: 0.72,
        bleachStrength: 0.34,
        heightScale: 1.25,
        detail: true,
      });
      const [albedo, roughness] = applyBloodWaterlineWicking(s.albedo, s.roughness);
      return { albedo, roughness, metalness: s.metalness, height: s.height };
    }

    case 'wukongTiger/sandstone-far': {
      const s = windErodedSandstone({
        P,
        N,
        occ: occ(),
        curvature: curvature(),
        baseColor: hex('#82674a'),
        strataDarkColor: hex('#4f3a28'),
        bleachedColor: hex('#a88e6c'),
        sandColor: hex('#9a7b52'),
        creviceColor: hex('#2b1e15'),
        roughnessRange: [0.78, 0.96],
        strataFreq: 0.78,
        strataWarp: 1.5,
        windFluteStrength: 0.55,
        sandAccumulation: 0.55,
        bleachStrength: 0.32,
        heightScale: 1.0,
        detail: false,
      });
      return { albedo: s.albedo, roughness: s.roughness, metalness: s.metalness, height: s.height };
    }

    case 'wukongTiger/carved-buddha-stone': {
      // Monumental weathered temple sandstone Buddha: crisp chiseled stone pitting, fractured joints,
      // deep desert-dust crevice occlusion & dry sun-bleached chisel edges (anti-clay!)
      const sd = seed();
      const Ps = P.add(vec3(sd.mul(13.1), sd.mul(4.7), sd.mul(9.3)));
      const s = windErodedSandstone({
        P: Ps,
        N,
        occ: occ(),
        curvature: curvature(),
        baseColor: hex('#6c5e4f'),
        strataDarkColor: hex('#3e3329'),
        bleachedColor: hex('#9e8e78'),
        sandColor: hex('#96774e'),
        creviceColor: hex('#160f0a'),
        roughnessRange: [0.68, 0.96],
        strataFreq: 1.15,
        strataWarp: 0.78,
        windFluteStrength: 0.56,
        sandAccumulation: 0.62,
        bleachStrength: 0.54,
        heightScale: 1.45,
        detail: true,
      });
      const chisel = lutCellEdge(P.mul(2.8));
      const seam = float(1).sub(smoothstep(0.0, 0.055, chisel)).mul(lod(2.8));
      const albedo = mix(s.albedo, hex('#18110c'), seam.mul(0.52));
      const [wickedAlbedo, wickedRough] = applyBloodWaterlineWicking(albedo, s.roughness);
      return {
        albedo: wickedAlbedo,
        roughness: wickedRough,
        metalness: float(0),
        height: s.height.sub(seam.mul(0.0085)),
      };
    }

    case 'wukongTiger/temple-ashlar-stone': {
      // Chipped fractured ashlar stairs, parapet walls, altar shrine & plinths (`blood_pool_4k.jpg`!)
      const o = occ();
      const k = curvature();
      const sd = seed();
      const Ps = P.add(vec3(sd.mul(21.7), sd.mul(7.3), sd.mul(17.9)));
      const macro = lutFbm(Ps.mul(1.4), 3);
      const { grainN, fleck, quartz } = microMineralGrit(P);
      const { sand } = granularSandFuzz(P);
      const pit = weatheringPits(P);
      const chisel = lutCellEdge(P.mul(3.4));
      const { crev } = creviceCavityMask(o, k, chisel, pit, macro);

      const courseY = abs(fract(P.y.mul(2.85)).sub(0.5)).mul(2.0);
      const mortar = float(1).sub(smoothstep(0.0, 0.075, float(1).sub(courseY))).mul(lod(2.85));
      const crackLine = float(1).sub(smoothstep(0.0, 0.045, chisel)).mul(lod(3.4));

      const tone = float(0.82).add(sd.mul(0.28)).mul(float(0.9).add(macro.mul(0.2)).add(grainN.mul(0.2)));
      let col = hex('#635445').mul(tone);
      col = mix(col, hex('#211811'), fleck.mul(0.45)).mul(float(1).add(quartz.mul(0.28)));
      col = mix(col, hex('#140d09'), sat(crev.mul(0.82).add(mortar.mul(0.62)).add(crackLine.mul(0.52))));
      // Warm desert ochre sand settling in stair corners & horizontal ledges
      const dustPocket = smoothstep(0.55, 0.92, N.y).mul(sat(float(1).sub(o).mul(0.95).add(n01(macro).mul(0.5))));
      col = mix(col, hex('#9e7d50').mul(float(0.92).add(sand.mul(0.18))), dustPocket.mul(0.64));
      // Crisp chipped sun-bleached stair-nosing & corner bevel highlights
      const edgeWear = smoothstep(0.65, 4.8, k);
      col = mix(col, hex('#a59279'), edgeWear.mul(0.48));

      const dryRough = range([0.64, 0.96], n01(macro).mul(0.5).add(crev.mul(0.32)).add(dustPocket.mul(0.24)).sub(edgeWear.mul(0.18)));
      const [albedo, roughness] = applyBloodWaterlineWicking(col, dryRough);
      const height = macro.mul(0.0085)
        .add(smoothstep(0, 0.12, chisel).mul(0.0055))
        .add(grainN.mul(0.0022))
        .add(sand.mul(0.0018))
        .sub(pit.mul(0.0042))
        .sub(mortar.mul(0.008))
        .sub(crackLine.mul(0.0065));

      return { albedo, roughness, metalness: float(0), height };
    }

    case 'wukongTiger/votive-statue-stone': {
      // Waterline figurines, Guardian Tigers, Standing Cliff Bodhisattva — crisp chiseled pitted canyon stone!
      const o = occ();
      const k = curvature();
      const sd = seed();
      const macro = lutFbm(P.mul(2.1).add(vec3(sd.mul(9), 0, sd.mul(13))), 3);
      const { grainN, fleck, quartz } = microMineralGrit(P);
      const pit = weatheringPits(P);
      const chisel = lutCellEdge(P.mul(4.2));
      const { crev } = creviceCavityMask(o, k, chisel, pit, macro);
      const crackLine = float(1).sub(smoothstep(0.0, 0.045, chisel)).mul(lod(4.2));

      let col = hex('#5c4d3e').mul(float(0.84).add(sd.mul(0.26)).add(macro.mul(0.2)).add(grainN.mul(0.18)));
      col = mix(col, hex('#1d150f'), fleck.mul(0.42)).mul(float(1).add(quartz.mul(0.26)));
      col = mix(col, hex('#130c08'), sat(crev.mul(0.85).add(crackLine.mul(0.45))));
      // Crisp eroded rim wear + dry desert dust on upward shoulders
      const edgeWear = smoothstep(0.75, 5.2, k);
      col = mix(col, hex('#9b8870'), edgeWear.mul(0.4));
      const shoulderDust = smoothstep(0.48, 0.9, N.y).mul(float(0.4).add(n01(macro).mul(0.38)));
      col = mix(col, hex('#9a7b52'), shoulderDust.mul(0.48));
      const rough = range([0.64, 0.96], n01(macro).mul(0.48).add(crev.mul(0.34)).add(shoulderDust.mul(0.2)).sub(edgeWear.mul(0.16)));
      const [albedo, finalRough] = applyBloodWaterlineWicking(col, rough);
      const height = macro.mul(0.0075)
        .add(smoothstep(0, 0.12, chisel).mul(0.0045))
        .add(grainN.mul(0.002))
        .sub(pit.mul(0.0038))
        .sub(crackLine.mul(0.005));
      return { albedo, roughness: finalRough, metalness: float(0), height };
    }

    case 'wukongTiger/blood-pool-water': {
      // Deep, glassy, dark oxidized crimson blood-water pool (matches `steam_1.jpg` & `blood_pool_4k.jpg`!):
      //   - Rich dark blood-wine absorption (#120101 -> #2e0604)
      //   - Organic wind-warped water ripples + gentle arena wavelets via VolumeNoiseLUT (no dartboard rings!)
      //   - Crisp DirtyPlanarReflector mirror with soft HDR tone roll-off so sky reflection stays golden-crimson, never flat white!
      //   - Subtle warm sunlit golden specular highlights glinting across the ripple crests!
      const t = tigerTime;
      const warpW = lutFbm(vec3(P.x.mul(0.42), float(0.2), P.z.mul(0.42)), 2).mul(1.65);
      const c1 = length(vec2(P.x.sub(0.5), P.z.sub(2.2))).add(warpW);
      const ring1 = sin(c1.mul(3.4).sub(t.mul(1.4))).mul(float(1).sub(smoothstep(1.5, 11.5, c1))).mul(0.55);
      const cap1 = lutFbm(vec3(P.x.mul(1.35).add(t.mul(0.14)), float(0.2), P.z.mul(2.4).sub(t.mul(0.11))), 2);
      const cap2 = lutNoise(vec3(P.x.mul(3.8).sub(t.mul(0.2)), float(1.7), P.z.mul(5.8).add(t.mul(0.17)))).mul(lod(5.0));
      const rippleH = ring1.mul(0.0038).add(cap1.mul(0.0042)).add(cap2.mul(0.0018));

      const swirl = n01(lutFbm(vec3(P.x.mul(0.26), float(0.1), P.z.mul(0.26)), 2));
      const bloodBase = mix(hex('#0e0101'), hex('#2c0503'), swirl.mul(0.75).add(0.15));

      const V = cameraPosition.sub(P).normalize();
      const ndv = sat(dot(vec3(0, 1, 0), V));
      const fres = float(0.04).add(pow(float(1).sub(ndv), 3.4).mul(0.96));

      const roughness = clamp(float(0.028).add(abs(cap2).mul(0.042)).add(swirl.mul(0.02)), 0.02, 0.12);

      if (!refl) {
        return {
          albedo: bloodBase,
          roughness,
          metalness: float(0),
          height: rippleH,
          reflective: true,
        };
      }

      const dx = cos(c1.mul(3.4).sub(t.mul(1.4))).mul(0.0035).mul(float(1).sub(smoothstep(1.5, 11.5, c1)))
        .add(cap1.mul(0.0095))
        .add(cap2.mul(0.0045));
      const dz = sin(c1.mul(3.4).sub(t.mul(1.4))).mul(0.0028).mul(float(1).sub(smoothstep(1.5, 11.5, c1)))
        .add(cap2.mul(0.008))
        .sub(cap1.mul(0.005));
      const reflUv = clamp(
        vec2(float(1).sub(screenUV.x), screenUV.y).add(vec2(dx, dz)),
        vec2(0.002, 0.002),
        vec2(0.998, 0.998),
      );
      const rawMirror = texture(refl.texture, reflUv).rgb;
      // Tighter HDR roll-off & richer oxidized crimson tint so even the sunlit canyon-gap reflection on the
      // lower-right pool corner stays rich dark-crimson blood with warm golden ripple sheen (zero white washout!)
      const mirrorSample = rawMirror.div(rawMirror.add(vec3(0.62))).mul(0.92);

      const reflStrength = float(refl.strength ?? 0.9);
      const bloodMirrorTint = mix(vec3(0.56, 0.14, 0.09), vec3(0.78, 0.34, 0.21), smoothstep(0.15, 0.82, fres));
      const reflWeight = clamp(fres.mul(0.62).add(0.24), 0.24, 0.80).mul(reflStrength);

      // Subtle warm golden desert sun glints catching organic wave slopes (matches bottom ripples in steam_1.jpg!)
      const rippleSlope = vec3(dx.mul(28.0), float(1.0), dz.mul(28.0)).normalize();
      const sunDir = vec3(0.62, 0.44, 0.28).normalize();
      const halfVec = sunDir.add(V).normalize();
      const sunSparkle = pow(sat(dot(rippleSlope, halfVec)), float(88.0)).mul(0.95);
      const glintColor = hex('#ffcf78').mul(sunSparkle);

      const reflectedGlow = mirrorSample.mul(bloodMirrorTint).mul(reflWeight).add(glintColor);

      return {
        albedo: bloodBase,
        roughness,
        metalness: float(0),
        height: rippleH,
        emissive: reflectedGlow,
        specularIntensity: float(0.04),
        reflective: true,
      };
    }

    case 'wukongTiger/blood-pool-floor': {
      const m = n01(lutFbm(P.mul(0.6), 2));
      return {
        albedo: mix(hex('#0a0101'), hex('#1c0403'), m),
        roughness: range([0.75, 0.95], m),
        metalness: float(0),
      };
    }

    case 'wukongTiger/gnarled-desert-bark': {
      // Deep charred charcoal-umber dead desert tree bark for crisp dark silhouette against golden cliffs
      const o = occ();
      const g = grain();
      const plates = lutCellEdge(stretchAlongGrain(P, g, 7.5, 1.8));
      const fibers = organicGrainStretch(P, g, 28, 3.2, 2);
      const fiss = float(1).sub(smoothstep(0.0, 0.18, plates));
      const macro = lutFbm(P.mul(0.9), 2);
      const upDust = smoothstep(0.55, 0.94, N.y).mul(float(1).sub(fiss)).mul(0.32);

      let col = hex('#211711').mul(float(0.84).add(fibers.mul(0.22)).add(macro.mul(0.18)));
      col = mix(col, hex('#0c0705'), fiss.mul(0.88));
      col = mix(col, hex('#7a6042'), upDust);
      col = col.mul(float(1).sub(sat(float(1).sub(o)).mul(0.48)));

      const rough = range([0.78, 0.96], fiss.mul(0.6).add(n01(fibers).mul(0.25)).add(upDust.mul(0.2)));
      const height = float(1).sub(fiss).mul(0.011).add(fibers.mul(0.0014));
      return { albedo: col, roughness: rough, metalness: float(0), height };
    }

    case 'wukongTiger/dry-desert-sand': {
      const { grainN, fleck, quartz } = microMineralGrit(P);
      const { sand } = granularSandFuzz(P);
      const macro = lutFbm(P.mul(0.55), 3);
      const ripple = sin(P.x.mul(9.5).add(P.z.mul(4.5)).add(macro.mul(3.2))).mul(0.5).add(0.5);
      let col = mix(hex('#7d5f3b'), hex('#a88454'), n01(macro).mul(0.6).add(ripple.mul(0.35)));
      col = col.mul(float(0.92).add(sand.mul(0.14)).add(grainN.mul(0.1)))
        .mul(float(1).sub(fleck.mul(0.2)))
        .mul(float(1).add(quartz.mul(0.24)));
      const rough = range([0.82, 0.98], n01(macro).mul(0.5).add(float(1).sub(ripple).mul(0.35)).add(grainN.mul(0.15)));
      const height = ripple.mul(0.0065).mul(lod(9.5)).add(sand.mul(0.001)).add(grainN.mul(0.0005));
      return { albedo: col, roughness: rough, metalness: float(0), height };
    }

    case 'wukongTiger/dry-canyon-grass': {
      const m = lutFbm(P.mul(1.8), 2);
      const tip = smoothstep(0.1, 0.9, positionLocal.y.mul(1.8));
      const col = mix(hex('#47331d'), hex('#967647'), tip.mul(0.75).add(n01(m).mul(0.25)));
      return {
        albedo: col,
        roughness: range([0.62, 0.88], n01(m).mul(0.6).add(float(1).sub(tip).mul(0.35))),
        metalness: float(0),
        sway: true,
      };
    }

    case 'wukongTiger/antique-temple-bronze': {
      const res = antiqueBronzePatina({
        P,
        N,
        occ: occ(),
        curvature: curvature(),
        hammerFreq: 26,
        baseColor: hex('#7a5d32'),
        darkColor: hex('#2d1f10'),
        verdigrisColor: hex('#3e5445'),
        roughnessRange: [0.24, 0.68],
        metalness: 0.92,
      });
      return { albedo: res.albedo, roughness: res.roughness, metalness: res.metalness, height: res.height };
    }

    case 'wukongTiger/altar-gold-emissive': {
      const shimmer = sin(P.y.mul(3.5).sub(tigerTime.mul(1.4))).mul(0.08).add(0.92);
      const noise = n01(lutNoise(P.mul(2.8)));
      const core = mix(hex('#ffa638'), hex('#fff1c7'), noise.mul(0.65).add(0.25));
      return {
        albedo: hex('#ffd57a'),
        roughness: range([0.18, 0.36], noise),
        metalness: float(0.1),
        emissive: core.mul(float(6.8).mul(shimmer)),
      };
    }

    case 'wukongTiger/woven-wine-jar': {
      const o = occ();
      const macro = lutFbm(P.mul(2.5), 2);
      const rope = sin(P.y.mul(52.0)).mul(0.5).add(0.5).mul(lod(52));
      const col = mix(hex('#4a3628'), hex('#755a3e'), rope.mul(0.35).add(n01(macro).mul(0.35)))
        .mul(float(0.75).add(o.mul(0.25)));
      return {
        albedo: col,
        roughness: range([0.65, 0.92], n01(macro).mul(0.5).add(rope.mul(0.35))),
        metalness: float(0),
        height: rope.mul(0.0025).add(macro.mul(0.001)),
      };
    }

    case 'wukongTiger/crimson-jar-seal': {
      const m = lutFbm(P.mul(8.0), 2);
      const col = mix(hex('#4d140e'), hex('#7a241a'), n01(m));
      return {
        albedo: col,
        roughness: range([0.55, 0.85], n01(m)),
        metalness: float(0),
        height: m.mul(0.0008),
        sheen: hex('#a63c2d').mul(0.45),
        sheenRoughness: 0.55,
      };
    }
  }
}

export function buildTigerMaterial(
  id: TigerRecipeId,
  opts: { side?: THREE.Side; reflection?: TigerReflectionContext } = {},
): TigerBuiltMaterial {
  const s = buildSurface(id, opts.reflection);
  const needsPhysical = Boolean(s.sheen || s.clearcoat || s.specularIntensity);
  const mat = needsPhysical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  mat.colorNode = s.albedo;
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;

  let normalWrites = 0;
  if (s.height) {
    mat.normalNode = bumpNormal(s.height);
    normalWrites = 1;
  }
  if (s.emissive) {
    mat.emissiveNode = s.emissive;
  }
  if (s.sway) {
    const h = clamp(positionLocal.y, 0, 1);
    const gust = sin(tigerTime.mul(1.8).add(P.x.mul(0.7)).add(P.z.mul(0.5))).mul(0.065).mul(h).mul(h);
    mat.positionNode = positionLocal.add(vec3(gust, float(0), gust.mul(0.5)));
  }
  if (mat instanceof MeshPhysicalNodeMaterial) {
    if (s.sheen) {
      mat.sheenNode = s.sheen;
      mat.sheenRoughnessNode = float(s.sheenRoughness ?? 0.5);
    }
    if (s.specularIntensity) {
      mat.specularIntensityNode = s.specularIntensity;
    }
  }
  if (s.reflective) {
    mat.userData.reflective = true;
  }
  mat.userData.normalWrites = normalWrites;
  mat.side = opts.side ?? THREE.FrontSide;
  mat.name = id;

  return {
    id,
    material: mat,
    albedo: s.albedo,
    roughness: s.roughness,
    metalness: s.metalness,
    normalWrites,
  };
}

export const ALL_TIGER_RECIPES: ReadonlyArray<TigerRecipeId> = [
  'wukongTiger/sandstone-cliff',
  'wukongTiger/sandstone-outcrop',
  'wukongTiger/sandstone-far',
  'wukongTiger/carved-buddha-stone',
  'wukongTiger/temple-ashlar-stone',
  'wukongTiger/votive-statue-stone',
  'wukongTiger/blood-pool-water',
  'wukongTiger/blood-pool-floor',
  'wukongTiger/gnarled-desert-bark',
  'wukongTiger/dry-desert-sand',
  'wukongTiger/dry-canyon-grass',
  'wukongTiger/antique-temple-bronze',
  'wukongTiger/altar-gold-emissive',
  'wukongTiger/woven-wine-jar',
  'wukongTiger/crimson-jar-seal',
];
