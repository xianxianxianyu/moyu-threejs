import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  max,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  lod,
  lutCellDist,
  lutFbm,
  lutNoise,
  surfaceCurvature,
} from '@/runtime';
import { iridescentMembrane } from '@/styles/photoreal-ornate/ops/iridescentMembrane';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
/** WebGL2 GLSL ES 3.0 NaN-safe pow helper. */
const safePow = (x: F, e: number): F => pow(max(x, 0.0002), e);

function hex(c: string): V3 {
  const col = new THREE.Color(c);
  return vec3(col.r, col.g, col.b);
}

export interface PlantainFanMaterialSet {
  antiqueSilver: MeshStandardNodeMaterial;
  antiqueSilverDark: MeshStandardNodeMaterial;
  gnarledStem: MeshStandardNodeMaterial;
  gildedWire: MeshStandardNodeMaterial;
  emeraldJade: MeshPhysicalNodeMaterial;
  leafMembrane: MeshPhysicalNodeMaterial;
  silkTassel: MeshStandardNodeMaterial;
  ivoryCharm: MeshStandardNodeMaterial;
  pearlBead: MeshPhysicalNodeMaterial;
  /** Shared live animation time uniform (updated per frame by showcase). */
  time: { value: number };
  /** Iridescence backlight/ember boost uniform (0 = cool moonlit, 1 = warm ember). */
  emberMood: { value: number };
  dispose(): void;
}

/**
 * L2 / Q4 Material Pack for 芭蕉扇 (Plantain Fan).
 * Every material follows the 2x2 Constitution:
 * - Q1 VolumeNoiseLUT + bumpNormal (single normal write) + contactOccNode + surfaceCurvature + lod
 * - Q3 iridescentMembrane for the translucent veined smoked-crystal blade
 * - Dual-backend WebGPU + WebGL2 NaN-safe pure TSL
 */
export function createPlantainFanMaterials(): PlantainFanMaterialSet {
  const time = uniform(0);
  const emberMood = uniform(0);
  const P = positionWorld;
  const Pl = positionLocal;
  const N = normalWorld;
  const V = cameraPosition.sub(P).normalize();

  // ---- 1. Antique Chased Tibetan/Tang Silver Filigree (High-contrast oxidized recesses + burnished crests) ----
  const buildAntiqueSilver = (darkVariant: boolean): MeshStandardNodeMaterial => {
    const mat = new MeshStandardNodeMaterial();
    mat.name = darkVariant ? 'wukong7r/antique-silver:oxidized' : 'wukong7r/antique-silver';
    const o = contactOccNode();
    const k = surfaceCurvature();

    const macro = lutFbm(P.mul(18.0), 3);
    const hammer = lutCellDist(P.mul(74.0));
    const fineGrain = lutNoise(P.mul(150.0)).mul(lod(150));
    const chasedMicro = lutFbm(vec3(P.x.mul(96.0), P.y.mul(22.0), P.z.mul(96.0)), 2).mul(lod(96));

    // Sharp museum-silver contrast: burnished bright scroll crests vs deep oxidized charcoal tarnish in recesses
    const ridgeHighlight = smoothstep(0.12, 3.2, k);
    const cavityDark = sat(
      float(1).sub(o).mul(0.95)
        .add(smoothstep(0.35, 3.6, k.negate()).mul(0.68))
        .add(smoothstep(0.18, -0.34, macro).mul(0.32)),
    );

    const silverBright = hex(darkVariant ? '#949ea8' : '#f4f8fc');
    const silverMid = hex(darkVariant ? '#4b525c' : '#a0aab6');
    const silverTarnish = hex(darkVariant ? '#0a0c10' : '#101318');

    let albedo = mix(silverMid, silverBright, sat(ridgeHighlight.mul(0.82).add(macro.mul(0.18)).add(0.18)));
    albedo = mix(albedo, silverTarnish, cavityDark.mul(darkVariant ? 0.92 : 0.86));
    // Trace aged sepia-pewter oxidation in sheltered corners
    albedo = mix(albedo, hex('#24201a'), cavityDark.mul(smoothstep(-0.08, 0.32, macro)).mul(0.24));

    const roughLo = darkVariant ? 0.26 : 0.14;
    const roughHi = darkVariant ? 0.68 : 0.56;
    const roughness = clamp(
      mix(
        float(roughLo),
        float(roughHi),
        sat(cavityDark.mul(0.76).add(float(1).sub(ridgeHighlight).mul(0.22)).add(chasedMicro.mul(0.14))),
      ),
      roughLo,
      roughHi,
    );
    const metalness = mix(float(darkVariant ? 0.84 : 0.94), float(0.26), cavityDark.mul(0.85));

    const height = hammer.mul(hammer).mul(-0.00034).mul(lod(74))
      .add(macro.mul(0.00032))
      .add(fineGrain.mul(0.00012))
      .add(chasedMicro.mul(0.00016));

    mat.colorNode = albedo;
    mat.roughnessNode = roughness;
    mat.metalnessNode = metalness;
    mat.normalNode = bumpNormal(height, 1.0);
    return mat;
  };

  const antiqueSilver = buildAntiqueSilver(false);
  const antiqueSilverDark = buildAntiqueSilver(true);

  // ---- 2. Gnarled Antique Silver-Bronze Organic Stem Handle & Vine Tendril ----
  const gnarledStem = new MeshStandardNodeMaterial();
  gnarledStem.name = 'wukong7r/gnarled-silver-bronze-stem';
  {
    const o = contactOccNode();
    const k = surfaceCurvature();
    const grainP = vec3(P.x.mul(52.0), P.y.mul(10.5), P.z.mul(52.0));
    const grain = lutFbm(grainP, 3);
    const fineFlute = lutNoise(vec3(P.x.mul(110.0), P.y.mul(18.0), P.z.mul(110.0))).mul(lod(110));
    const macro = lutFbm(P.mul(14.0), 3);

    const ridge = smoothstep(0.18, 3.0, k);
    const recess = sat(
      float(1).sub(o).mul(0.82)
        .add(smoothstep(0.22, -0.34, grain).mul(0.55))
        .add(smoothstep(0.35, 3.5, k.negate()).mul(0.52)),
    );

    const warmBronze = hex('#a49470');
    const silveredBark = hex('#71756e');
    const darkCrevice = hex('#15130f');

    let albedo = mix(silveredBark, warmBronze, sat(ridge.mul(0.68).add(macro.mul(0.26)).add(0.26)));
    albedo = mix(albedo, hex('#d4d2c6'), ridge.mul(0.42));
    albedo = mix(albedo, darkCrevice, recess.mul(0.88));

    const roughness = clamp(
      mix(float(0.24), float(0.72), sat(recess.mul(0.70).add(float(0.5).sub(grain.mul(0.35))).mul(0.65))),
      0.22,
      0.76,
    );
    const metalness = mix(float(0.76), float(0.22), recess.mul(0.82));

    const height = grain.mul(0.00072).add(fineFlute.mul(0.00022)).add(macro.mul(0.00028));
    gnarledStem.colorNode = albedo;
    gnarledStem.roughnessNode = roughness;
    gnarledStem.metalnessNode = metalness;
    gnarledStem.normalNode = bumpNormal(height, 1.0);
  }

  // ---- 3. Gilded Antique Brass Wire Wrap (Lower Stem Collar & Charm Accents) ----
  const gildedWire = new MeshStandardNodeMaterial();
  gildedWire.name = 'wukong7r/gilded-wire-wrap';
  {
    const o = contactOccNode();
    const coil = sin(Pl.y.mul(680.0)).mul(0.5).add(0.5);
    const tarnish = sat(float(1).sub(o).mul(0.68).add(float(1).sub(coil).mul(0.54)));
    const macro = lutFbm(P.mul(24.0), 2);
    const albedo = mix(hex('#c4a15a'), hex('#2c2210'), tarnish.mul(0.84)).mul(float(0.92).add(macro.mul(0.14)));
    const roughness = clamp(mix(float(0.20), float(0.58), tarnish), 0.18, 0.60);
    const metalness = mix(float(0.90), float(0.38), tarnish);
    const height = coil.mul(0.00038).add(macro.mul(0.0001));
    gildedWire.colorNode = albedo;
    gildedWire.roughnessNode = roughness;
    gildedWire.metalnessNode = metalness;
    gildedWire.normalNode = bumpNormal(height, 1.0);
  }

  // ---- 4. Luminous Imperial Emerald-Jade Cabochon Gems ----
  const emeraldJade = new MeshPhysicalNodeMaterial();
  emeraldJade.name = 'wukong7r/emerald-jade-cabochon';
  {
    const ndv = clamp(abs(dot(N, V)), 0.005, 0.999);
    const fres = safePow(float(1).sub(ndv), 2.6);
    const innerCloud = lutFbm(P.mul(42.0), 3);
    const micro = lutNoise(P.mul(95.0)).mul(lod(95));

    const deepJade = hex('#03341f');
    const imperialEmerald = hex('#12945a');
    const rimJade = hex('#4ce69e');

    // Deep glossy translucent imperial jade with internal luminous heart
    const albedo = mix(deepJade, imperialEmerald, sat(innerCloud.mul(0.45).add(0.36).add(ndv.mul(0.28))));
    const jewelGlow = mix(imperialEmerald, rimJade, fres.mul(0.55))
      .mul(float(0.20).add(innerCloud.mul(0.10)).add(fres.mul(0.28)));

    emeraldJade.colorNode = albedo;
    emeraldJade.emissiveNode = jewelGlow;
    emeraldJade.roughnessNode = clamp(float(0.05).add(innerCloud.mul(0.03)).add(0.02), 0.04, 0.14);
    emeraldJade.metalnessNode = float(0.05);
    emeraldJade.clearcoat = 1.0;
    emeraldJade.clearcoatRoughness = 0.05;
    emeraldJade.normalNode = bumpNormal(innerCloud.mul(0.00010).add(micro.mul(0.00004)), 1.0);
  }

  // ---- 5. Q3 Iridescent Veined Smoked-Crystal Leaf Membrane ----
  const leafMembrane = new MeshPhysicalNodeMaterial();
  leafMembrane.name = 'wukong7r/iridescent-leaf-membrane';
  leafMembrane.transparent = true;
  leafMembrane.depthWrite = false;
  leafMembrane.side = THREE.DoubleSide;
  leafMembrane.clearcoat = 0.90;
  leafMembrane.clearcoatRoughness = 0.10;
  {
    const leafUv = uv();
    const symUv = leafUv.mul(vec3(2.0, 1.0, 1.0).xy).sub(vec3(1.0, 0.0, 0.0).xy);

    const irid = iridescentMembrane({
      P,
      localPos: Pl,
      N,
      V,
      uv: symUv,
      time,
      baseTint: mix(hex('#3a424d'), hex('#664d3d'), emberMood.mul(0.6)),
      frostedTint: mix(hex('#c8d5e2'), hex('#edd2b6'), emberMood.mul(0.5)),
      veinColor: mix(hex('#e2ebf4'), hex('#fae4cc'), emberMood.mul(0.42)),
      filmThickness: 1.08,
      iridescenceStrength: 1.42,
      veinDensity: 1.0,
      opacityRange: [0.34, 0.84],
    });

    const emberTint = hex('#ff9448').mul(emberMood.mul(0.22).mul(float(0.35).add(irid.veinMask.mul(0.65))));

    leafMembrane.colorNode = irid.albedo;
    leafMembrane.emissiveNode = irid.emissive.add(emberTint);
    leafMembrane.roughnessNode = irid.roughness;
    leafMembrane.metalnessNode = irid.metalness;
    leafMembrane.opacityNode = irid.opacity;
    leafMembrane.normalNode = bumpNormal(irid.height, 1.0);
  }

  // ---- 6. Raw Golden-Ivory Silk Tassel ----
  const silkTassel = new MeshStandardNodeMaterial();
  silkTassel.name = 'wukong7r/raw-silk-tassel';
  {
    const o = contactOccNode();
    const fiber = lutNoise(vec3(P.x.mul(240.0), P.y.mul(20.0), P.z.mul(240.0))).mul(lod(180));
    const macro = lutFbm(P.mul(24.0), 2);
    const ndv = clamp(abs(dot(N, V)), 0.005, 0.999);
    const sheen = safePow(float(1).sub(ndv), 2.2).mul(0.26);

    const goldSilk = hex('#bda574');
    const warmShadow = hex('#4d3f28');
    const albedo = mix(warmShadow, goldSilk, sat(o.mul(0.78).add(fiber.mul(0.22)).add(sheen).add(0.16)))
      .mul(float(0.92).add(macro.mul(0.14)));

    silkTassel.colorNode = albedo;
    silkTassel.roughnessNode = clamp(float(0.76).sub(sheen.mul(0.30)).add(fiber.mul(0.08)), 0.52, 0.88);
    silkTassel.metalnessNode = float(0.04);
    silkTassel.normalNode = bumpNormal(fiber.mul(0.00038).add(macro.mul(0.00012)), 1.0);
  }

  // ---- 7. Carved Aged Ivory / Bone Talisman Charms ----
  const ivoryCharm = new MeshStandardNodeMaterial();
  ivoryCharm.name = 'wukong7r/carved-ivory-charm';
  {
    const o = contactOccNode();
    const grain = lutFbm(vec3(P.x.mul(52.0), P.y.mul(14.0), P.z.mul(52.0)), 2);
    const albedo = mix(hex('#7d6d54'), hex('#d2c5a8'), sat(o.mul(0.78).add(grain.mul(0.18)).add(0.22)));
    ivoryCharm.colorNode = albedo;
    ivoryCharm.roughnessNode = clamp(float(0.30).add(grain.mul(0.10)), 0.22, 0.44);
    ivoryCharm.metalnessNode = float(0.03);
    ivoryCharm.normalNode = bumpNormal(grain.mul(0.00018), 1.0);
  }

  // ---- 8. Luminous Moonstone Pearl Beads ----
  const pearlBead = new MeshPhysicalNodeMaterial();
  pearlBead.name = 'wukong7r/moonstone-pearl-bead';
  {
    const ndv = clamp(abs(dot(N, V)), 0.005, 0.999);
    const fres = safePow(float(1).sub(ndv), 2.4);
    const sheen = lutNoise(P.mul(45.0));
    pearlBead.colorNode = mix(hex('#bcc6ce'), hex('#f0f4f8'), sat(fres.mul(0.5).add(0.42)));
    pearlBead.emissiveNode = hex('#b8cfe8').mul(fres.mul(0.18).add(0.05));
    pearlBead.roughnessNode = clamp(float(0.12).add(sheen.mul(0.05)), 0.08, 0.22);
    pearlBead.metalnessNode = float(0.12);
    pearlBead.clearcoat = 0.9;
    pearlBead.clearcoatRoughness = 0.08;
    pearlBead.normalNode = bumpNormal(sheen.mul(0.00005), 1.0);
  }

  return {
    antiqueSilver,
    antiqueSilverDark,
    gnarledStem,
    gildedWire,
    emeraldJade,
    leafMembrane,
    silkTassel,
    ivoryCharm,
    pearlBead,
    time,
    emberMood,
    dispose() {
      antiqueSilver.dispose();
      antiqueSilverDark.dispose();
      gnarledStem.dispose();
      gildedWire.dispose();
      emeraldJade.dispose();
      leafMembrane.dispose();
      silkTassel.dispose();
      ivoryCharm.dispose();
      pearlBead.dispose();
    },
  };
}
