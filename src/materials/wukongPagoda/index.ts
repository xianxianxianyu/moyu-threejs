import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  clamp,
  float,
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
  lod,
  lutCellEdge,
  lutFbm,
  surfaceCurvature,
} from '@/runtime';
import {
  antiqueBronzePatina,
  creviceCavityMask,
  microMineralGrit,
  organicGrainStretch,
  reliefCavityGoldPolish,
  weatheringPits,
  woodGrowthRings,
} from '@/styles/photoreal-ornate/ops';
import {
  carvedScriptRelief,
  prewarmCarvedScriptMaps,
} from '@/styles/photoreal-ornate/ops/carvedScriptRelief';

type V3 = Node<'vec3'>;

function hexVec(h: string): V3 {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
}

/** Live showcase uniforms shared across all Pagoda Realm materials (zero recompile on mood toggle). */
export const pagodaTime = uniform(0);
export const pagodaCurse = uniform(0); // 0 = Cold Chasm Skylight, 1 = Crimson Curse Chant

export type PagodaMaterialRole =
  | 'pagodaBronzeScroll'
  | 'pagodaSutraDrum'
  | 'pagodaCloudFrieze'
  | 'pagodaUpperStupa'
  | 'pagodaGuardianBronze'
  | 'chasmRedRock'
  | 'chasmFloorSlab'
  | 'prisonTimber'
  | 'prisonIron'
  | 'lanternEmissive'
  | 'curseRuneEmissive'
  | 'snowRim';

export interface PagodaMaterialSpec {
  readonly role: PagodaMaterialRole;
  readonly material: MeshStandardNodeMaterial;
  readonly class: 'metal' | 'dielectric' | 'emissive';
}

const CACHE = new Map<string, PagodaMaterialSpec>();

export function prewarmPagodaMaterials(): number {
  return prewarmCarvedScriptMaps();
}

export function clearPagodaMaterialCache(): void {
  CACHE.clear();
}

/**
 * Build (or retrieve cached) Q4 Pagoda Realm TSL PBR material backed 100% by Q1 VolumeNoiseLUT,
 * single-height Mikkelsen `bumpNormal()`, CPU `aOcc`, and Q3 `photoreal-ornate` operators
 * (`carvedScriptRelief`, `reliefCavityGoldPolish`, `antiqueBronzePatina`, `microMineralGrit`,
 * `organicGrainStretch`).
 */
export function buildPagodaMaterial(
  role: PagodaMaterialRole,
  opts: { side?: THREE.Side; uvRepeat?: readonly [number, number] } = {},
): PagodaMaterialSpec {
  const side = opts.side ?? THREE.FrontSide;
  const repKey = opts.uvRepeat ? `${opts.uvRepeat[0]}x${opts.uvRepeat[1]}` : 'def';
  const cacheKey = `${role}|${side}|${repKey}`;
  const hit = CACHE.get(cacheKey);
  if (hit) return hit;

  const P = positionWorld;
  const N = normalWorld;
  const occ = contactOccNode();
  const curv = surfaceCurvature();

  const mat = new MeshStandardNodeMaterial({ side });
  mat.name = `wukongPagoda/${role}`;
  let matClass: PagodaMaterialSpec['class'] = 'dielectric';

  switch (role) {
    case 'pagodaBronzeScroll': {
      // Sculpted monumental cast-bronze openwork cloud-scroll & ruyi plinth arches:
      // Deep brooding antique jade-bronze with crisp cold sky-catching beveled ridges and rich dark shadow pockets!
      matClass = 'metal';
      const rel = reliefCavityGoldPolish({
        P,
        occ,
        curvature: curv,
        kind: 'lotusCloud',
        uvRepeat: opts.uvRepeat ?? [1.5, 1.0],
        cavityColor: hexVec('#080e0e'),
        midBrassColor: hexVec('#192826'),
        ridgeGoldColor: hexVec('#3c514b'),
        crestHighlightColor: hexVec('#7e928b'),
        reliefDepth: 0.011,
        hammerFreq: 34,
        hammerDepth: 0.0009,
        geoCurvatureWeight: 0.90,
        cavityRoughness: 0.90,
        ridgeRoughness: 0.26,
        ridgeMetalness: 0.88,
        cavityMetalness: 0.20,
        reliefStrength: 0.38,
      });
      const pat = antiqueBronzePatina({
        P,
        N,
        occ,
        curvature: curv,
        hammerFreq: 36,
        baseColor: hexVec('#243632'),
        darkColor: hexVec('#0b1212'),
        verdigrisColor: hexVec('#2d524a'),
        roughnessRange: [0.28, 0.78],
        metalness: 0.85,
      });
      const macro = lutFbm(P.mul(0.24), 3);
      const streak = lutFbm(vec3(P.x.mul(0.90), P.y.mul(0.20), P.z.mul(0.90)), 3);
      const upRim = smoothstep(0.55, 0.92, N.y).mul(smoothstep(-0.2, 0.45, macro));
      const col = mix(rel.albedo, pat.albedo, pat.verdigrisMask.mul(0.52).add(0.24))
        .mul(float(0.84).add(macro.mul(0.16)).add(streak.mul(0.10)));
      mat.colorNode = mix(col, hexVec('#6a8288'), upRim.mul(0.24)).mul(mix(float(0.24), float(1.0), occ));
      mat.roughnessNode = mix(clamp(rel.roughness.mul(0.55).add(pat.roughness.mul(0.45)), 0.22, 0.95), float(0.76), upRim.mul(0.22));
      mat.metalnessNode = mix(clamp(rel.metalness.mul(0.6).add(pat.metalness.mul(0.4)), 0.14, 0.90), float(0.14), upRim.mul(0.25));
      mat.normalNode = bumpNormal(rel.height.add(pat.height.mul(0.55)).add(macro.mul(0.008)), 1.2);
      break;
    }

    case 'pagodaSutraDrum': {
      // Hero Inscribed Buddhist Sutra Drum Band powered by NEW Q3 `carvedScriptRelief`!
      matClass = 'metal';
      const sc = carvedScriptRelief({
        P,
        N,
        occ,
        curvature: curv,
        kind: 'sutraDrum',
        uvRepeat: opts.uvRepeat ?? [4, 1],
        recessColor: hexVec('#0f1817'),
        patinaColor: hexVec('#3f685e'),
        bronzeColor: hexVec('#263734'),
        ridgeColor: hexVec('#7c8f88'),
        reliefDepth: 0.026,
        pitFreq: 30,
        cavityRoughness: 0.86,
        ridgeRoughness: 0.28,
        metalness: 0.82,
        frostAmount: 0.12,
      });
      mat.colorNode = sc.albedo;
      mat.roughnessNode = sc.roughness;
      mat.metalnessNode = sc.metalness;
      mat.normalNode = bumpNormal(sc.height, 1.25);
      // In Crimson Curse Chant mood, ONLY the incised Buddhist sutra strokes glow with eerie pulsing crimson!
      const pulse = sin(pagodaTime.mul(2.4).add(P.y.mul(0.65))).mul(0.22).add(0.78);
      mat.emissiveNode = hexVec('#ff1c2e').mul(sc.scriptMask).mul(pagodaCurse).mul(pulse).mul(0.85);
      break;
    }

    case 'pagodaCloudFrieze': {
      // Mid-drum embossed cloud-scroll, lotus & taotie relief frieze
      matClass = 'metal';
      const sc = carvedScriptRelief({
        P,
        N,
        occ,
        curvature: curv,
        kind: 'cloudFrieze',
        uvRepeat: opts.uvRepeat ?? [3, 1],
        recessColor: hexVec('#0e1616'),
        patinaColor: hexVec('#355a52'),
        bronzeColor: hexVec('#243432'),
        ridgeColor: hexVec('#828876'),
        reliefDepth: 0.032,
        pitFreq: 28,
        cavityRoughness: 0.88,
        ridgeRoughness: 0.26,
        metalness: 0.84,
        frostAmount: 0.15,
      });
      mat.colorNode = sc.albedo;
      mat.roughnessNode = sc.roughness;
      mat.metalnessNode = sc.metalness;
      mat.normalNode = bumpNormal(sc.height, 1.3);
      break;
    }

    case 'pagodaUpperStupa': {
      // Towering tapered multi-tier upper stupa studded with recessed miniature Buddha niches
      matClass = 'metal';
      const sc = carvedScriptRelief({
        P,
        N,
        occ,
        curvature: curv,
        kind: 'stupaNiche',
        uvRepeat: opts.uvRepeat ?? [2, 3],
        recessColor: hexVec('#0e1516'),
        patinaColor: hexVec('#395956'),
        bronzeColor: hexVec('#2b3c3d'),
        ridgeColor: hexVec('#8da2a8'),
        reliefDepth: 0.030,
        pitFreq: 24,
        cavityRoughness: 0.84,
        ridgeRoughness: 0.30,
        metalness: 0.78,
        frostAmount: 0.26,
      });
      const { grainN } = microMineralGrit(P.mul(0.5));
      mat.colorNode = sc.albedo.mul(float(0.94).add(grainN.mul(0.08)));
      mat.roughnessNode = clamp(sc.roughness.add(grainN.mul(0.05)), 0.24, 0.94);
      mat.metalnessNode = sc.metalness;
      mat.normalNode = bumpNormal(sc.height.add(grainN.mul(0.002)), 1.25);
      break;
    }

    case 'pagodaGuardianBronze': {
      // Sculpted Vajra Guardian Statues & Halberds: fine cast antique bronze (no oversized polka-dot pits!)
      matClass = 'metal';
      const pat = antiqueBronzePatina({
        P,
        N,
        occ,
        curvature: curv,
        hammerFreq: 48,
        baseColor: hexVec('#344540'),
        darkColor: hexVec('#111919'),
        verdigrisColor: hexVec('#31574f'),
        roughnessRange: [0.26, 0.74],
        metalness: 0.86,
      });
      const macro = lutFbm(P.mul(0.65), 3);
      const { grainN } = microMineralGrit(P.mul(0.8));
      const edgeRim = smoothstep(0.6, 5.2, curv);
      const col = mix(pat.albedo, hexVec('#8a8c76'), edgeRim.mul(0.36)).mul(float(0.92).add(macro.mul(0.14)));
      mat.colorNode = col.mul(mix(float(0.46), float(1.0), occ));
      mat.roughnessNode = clamp(pat.roughness.sub(edgeRim.mul(0.10)).add(grainN.mul(0.04)), 0.22, 0.90);
      mat.metalnessNode = clamp(pat.metalness.add(edgeRim.mul(0.06)), 0.16, 0.94);
      mat.normalNode = bumpNormal(pat.height.mul(0.65).add(macro.mul(0.004)).add(grainN.mul(0.0012)), 1.0);
      break;
    }

    case 'chasmRedRock': {
      // Craggy Fractured Stratified Iron-Red Canyon Cliffs: sharp horizontal bedding steps +
      // Worley cleavage fissures + crisp microMineralGrit normal breakup (3x 3D LUT fetches/px for 70+ FPS Retina!).
      matClass = 'dielectric';
      const macro = lutFbm(P.mul(0.18).add(vec3(4.1, 1.7, 2.3)), 3);
      const strataY = P.y.mul(0.82).add(macro.mul(1.35));
      const strataBand = sin(strataY.mul(3.14159)).mul(0.5).add(0.5);
      // Sharp terraced sedimentary step transition instead of smooth stripes!
      const ledgeStep = smoothstep(0.34, 0.62, strataBand);
      const fineStrata = smoothstep(0.38, 0.68, sin(strataY.mul(17.5).add(macro.mul(2.6))).mul(0.5).add(0.5));

      const macroCrack = lutCellEdge(vec3(P.x.mul(0.48), P.y.mul(1.12), P.z.mul(0.48)));
      const crackMask = smoothstep(0.14, 0.01, macroCrack).mul(0.76);

      const { grainN, fleck, quartz } = microMineralGrit(P.mul(0.55));
      const pit = fleck.mul(0.65);
      const { crev } = creviceCavityMask(occ, curv, macroCrack, pit, macro);

      // Deep dark overhang shadow crevices + weathered iron-oxide terracotta ridges
      const overhangShadow = smoothstep(0.15, -0.55, N.y);
      const deepUmber = hexVec('#110605');
      const ironRed = hexVec('#421912');
      const terracotta = hexVec('#823927');
      const ochreEdge = hexVec('#b86e54');

      let rock = mix(ironRed, terracotta, ledgeStep);
      rock = mix(rock, ochreEdge, fineStrata.mul(smoothstep(-0.1, 0.45, macro)).mul(0.52));
      rock = mix(rock, deepUmber, clamp(crev.mul(0.72).add(crackMask.mul(0.54)).add(overhangShadow.mul(0.50)), 0, 0.90));
      rock = rock.mul(float(0.82).add(macro.mul(0.24)).add(grainN.mul(0.14)));
      rock = mix(rock, hexVec('#140807'), fleck.mul(0.40)).mul(float(1).add(quartz.mul(0.14)));

      // Brooding abyssal darkening near chasm bottom (y < 11 m) + cold winter frost dusting on high upper ledges!
      const abyssFade = smoothstep(-2.0, 11.0, P.y);
      rock = rock.mul(mix(float(0.32), float(1.0), abyssFade));
      const highRim = smoothstep(25.0, 40.0, P.y);
      const snowDust = smoothstep(0.56, 0.88, N.y)
        .mul(highRim.mul(0.76).add(0.06))
        .mul(smoothstep(-0.15, 0.45, macro));
      rock = mix(rock, hexVec('#8c9ca8'), snowDust.mul(0.66));
      rock = rock.mul(mix(float(0.34), float(1.0), occ));

      mat.colorNode = rock;
      mat.roughnessNode = clamp(
        mix(float(0.96), float(0.74), ledgeStep.mul(0.38).add(quartz.mul(0.22)))
          .add(crev.mul(0.05))
          .add(crackMask.mul(0.12))
          .add(snowDust.mul(0.06)),
        0.72,
        0.99,
      );
      mat.metalnessNode = float(0.01);

      // Single crisp multi-scale rock heightfield into Q1 bumpNormal() (smooth non-aliasing crevice gradients!)
      const height = ledgeStep.mul(0.045)
        .add(fineStrata.mul(0.012).mul(lod(4.0)))
        .sub(smoothstep(0.18, 0.02, macroCrack).mul(0.015))
        .add(macro.mul(0.028))
        .add(grainN.mul(0.007))
        .sub(pit.mul(0.006));
      mat.normalNode = bumpNormal(height, 1.25);
      break;
    }

    case 'chasmFloorSlab': {
      // Fractured dark iron-basalt chasm floor & carved prison cliff walkways
      matClass = 'dielectric';
      const macro = lutFbm(P.mul(0.38), 4);
      const slabEdge = lutCellEdge(P.mul(0.72));
      const { grainN, fleck, quartz } = microMineralGrit(P.mul(0.55));
      const pit = weatheringPits(P.mul(0.55));
      const { crev } = creviceCavityMask(occ, curv, slabEdge, pit, macro);

      let col = mix(hexVec('#221311'), hexVec('#3e1f19'), macro.mul(0.5).add(0.5));
      col = mix(col, hexVec('#140f10'), crev.mul(0.68));
      col = mix(col, hexVec('#100c0c'), fleck.mul(0.32)).mul(float(1).add(quartz.mul(0.20)));
      const frost = smoothstep(0.56, 0.86, N.y).mul(smoothstep(0.18, 0.55, lutFbm(P.mul(1.8), 3)));
      col = mix(col, hexVec('#727d87'), frost.mul(0.32));
      col = col.mul(mix(float(0.36), float(1.0), occ));

      const dampPatch = smoothstep(0.05, 0.45, lutFbm(P.mul(0.5).add(vec3(5, 0, 3)), 3));
      mat.colorNode = col.mul(mix(float(1.0), float(0.72), dampPatch.mul(0.5)));
      mat.roughnessNode = clamp(mix(float(0.88), float(0.44), dampPatch).add(crev.mul(0.08)), 0.40, 0.96);
      mat.metalnessNode = float(0.03);

      const height = smoothstep(0.0, 0.14, slabEdge).mul(0.028)
        .add(macro.mul(0.020))
        .add(grainN.mul(0.003))
        .sub(pit.mul(0.006));
      mat.normalNode = bumpNormal(height, 1.30);
      break;
    }

    case 'prisonTimber': {
      // Weathered charred prison walkway planks, corbel struts & upper-left cliff scaffolds
      matClass = 'dielectric';
      const grainDir = vec3(0.0, 1.0, 0.0);
      const fibre = organicGrainStretch(P.mul(2.2), grainDir, 5.5, 0.45);
      const rings = woodGrowthRings(P.mul(3.4), grainDir, 0.35);
      const macro = lutFbm(P.mul(0.85), 3);
      const crack = smoothstep(0.08, 0.0, lutCellEdge(vec3(P.x.mul(3.5), P.y.mul(0.6), P.z.mul(3.5))));

      let col = mix(hexVec('#1f130f'), hexVec('#422a1e'), rings.mul(0.55).add(fibre.mul(0.25)).add(0.2));
      col = col.mul(float(0.85).add(macro.mul(0.24)));
      col = mix(col, hexVec('#0f0a08'), crack.mul(0.62));
      col = col.mul(mix(float(0.40), float(1.0), occ));

      mat.colorNode = col;
      mat.roughnessNode = clamp(float(0.78).add(macro.mul(0.12)).add(crack.mul(0.14)).sub(rings.mul(0.08)), 0.58, 0.96);
      mat.metalnessNode = float(0.02);

      const height = rings.mul(0.006).add(fibre.mul(0.004)).sub(crack.mul(0.012)).add(macro.mul(0.005));
      mat.normalNode = bumpNormal(height, 1.15);
      break;
    }

    case 'prisonIron': {
      // Rusted dark forged iron chains, twisted cell bars & lantern cages
      matClass = 'metal';
      const pat = antiqueBronzePatina({
        P,
        N,
        occ,
        curvature: curv,
        hammerFreq: 38,
        baseColor: hexVec('#363230'),
        darkColor: hexVec('#141111'),
        verdigrisColor: hexVec('#542618'),
        roughnessRange: [0.34, 0.84],
        metalness: 0.82,
      });
      mat.colorNode = pat.albedo.mul(mix(float(0.48), float(1.0), occ));
      mat.roughnessNode = pat.roughness;
      mat.metalnessNode = pat.metalness;
      mat.normalNode = bumpNormal(pat.height.mul(1.2), 1.05);
      break;
    }

    case 'lanternEmissive': {
      // Woven Pagoda Realm prison lantern: warm amber glow in Skylight mood -> blazing crimson in Curse mood!
      matClass = 'emissive';
      const weave = abs(sin(P.y.mul(22)).mul(sin(P.x.mul(18).add(P.z.mul(18)))));
      const flicker = sin(pagodaTime.mul(7.3).add(P.x.mul(1.7))).mul(0.08).add(0.92);
      const warmCol = hexVec('#ffad4c');
      const curseCol = hexVec('#ff1b30');
      const baseGlow = mix(warmCol, curseCol, pagodaCurse);
      const boost = mix(float(3.4), float(6.2), pagodaCurse).mul(flicker);
      mat.colorNode = mix(hexVec('#3d2212'), baseGlow, weave.mul(0.6).add(0.4));
      mat.roughnessNode = float(0.45);
      mat.metalnessNode = float(0.05);
      mat.emissiveNode = baseGlow.mul(boost).mul(weave.mul(0.35).add(0.65));
      break;
    }

    case 'curseRuneEmissive': {
      // Brazier embers & Pagoda Realm crimson curse sigils
      matClass = 'emissive';
      const pulse = sin(pagodaTime.mul(3.2).add(P.y.mul(0.5))).mul(0.22).add(0.78);
      const warmEmber = hexVec('#ff7224');
      const curseRed = hexVec('#ff1428');
      const col = mix(warmEmber, curseRed, pagodaCurse);
      mat.colorNode = hexVec('#240d0b');
      mat.roughnessNode = float(0.55);
      mat.metalnessNode = float(0.08);
      mat.emissiveNode = col.mul(mix(float(1.8), float(5.4), pagodaCurse)).mul(pulse);
      break;
    }

    case 'snowRim': {
      // Wind-packed winter snow drifts crowning the upper chasm rim (inspired by warding_temple.jpg)
      matClass = 'dielectric';
      const macro = lutFbm(P.mul(0.22), 3);
      const sparkle = lutFbm(P.mul(12.0), 2).mul(lod(12));
      const baseSnow = mix(hexVec('#7a8e9f'), hexVec('#b4c5d4'), smoothstep(-0.3, 0.4, macro));
      const curseTint = mix(baseSnow, hexVec('#62353b'), pagodaCurse.mul(0.45));
      mat.colorNode = curseTint.mul(mix(float(0.55), float(1.0), occ));
      mat.roughnessNode = clamp(float(0.84).sub(sparkle.mul(0.14)), 0.62, 0.96);
      mat.metalnessNode = float(0.0);
      mat.normalNode = bumpNormal(macro.mul(0.025).add(sparkle.mul(0.003)), 1.0);
      break;
    }
  }

  const spec: PagodaMaterialSpec = { role, material: mat, class: matClass };
  CACHE.set(cacheKey, spec);
  return spec;
}
