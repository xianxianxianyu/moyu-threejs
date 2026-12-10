import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  clamp,
  float,
  mix,
  positionLocal,
  positionWorld,
  smoothstep,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  lod,
  lutCellDist,
  lutCellEdge,
  lutFbm,
  surfaceCurvature,
} from '@/runtime';
import {
  creviceCavityMask,
  microMineralGrit,
  weatheringPits,
} from '@/styles/photoreal-ornate/ops';
import {
  getOrBakeReliefMaps,
  reliefCavityGoldPolish,
} from '@/styles/photoreal-ornate/ops/reliefCavityGoldPolish';
import type { JingubangMaterials } from '@/assets/wukong7r/jingubang';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

function hexVec(hex: string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

export interface BuiltJingubangMaterials extends JingubangMaterials {
  readonly reliefBakeMs: number;
}

/**
 * Build all 5 L2 photoreal-ornate TSL materials for 如意金箍棒 (Ruyi Jingu Bang).
 * Powered by Q1 (`VolumeNoiseLUT`, `bumpNormal`, `contactOccNode`, `surfaceCurvature`)
 * and Q3 (`reliefCavityGoldPolish`). Local-space anchored so turntable rotation never swims.
 */
export function createJingubangMaterials(): BuiltJingubangMaterials {
  const cloudBundle = getOrBakeReliefMaps('dragonCloud');
  const scaleBundle = getOrBakeReliefMaps('dragonScale');
  const lotusBundle = getOrBakeReliefMaps('lotusCloud');
  const shaftBundle = getOrBakeReliefMaps('shaftEngraving');
  const reliefBakeMs = Math.round(
    (cloudBundle.bakeMs + scaleBundle.bakeMs + lotusBundle.bakeMs + shaftBundle.bakeMs) * 10,
  ) / 10;

  const Ploc = positionLocal;
  const occ = contactOccNode();
  const curv = surfaceCurvature();

  // 1. Ornate Coiled-Dragon Sleeve & Cloud Drum Relief Gold (deep espresso-bronze basin -> pale antique gold volutes)
  const sleeveRelief = new MeshStandardNodeMaterial();
  sleeveRelief.name = 'wukong7r/jingubang-sleeve-relief';
  {
    const res = reliefCavityGoldPolish({
      P: Ploc,
      occ,
      curvature: curv,
      bundle: cloudBundle,
      uvRepeat: [1, 1],
      cavityColor: hexVec('#19140f'),
      midBrassColor: hexVec('#7b6a3e'),
      ridgeGoldColor: hexVec('#d3bd72'),
      crestHighlightColor: hexVec('#f0df9c'),
      reliefDepth: 0.0052,
      hammerFreq: 54,
      hammerDepth: 0.00034,
      geoCurvatureWeight: 0.42,
      cavityRoughness: 0.89,
      ridgeRoughness: 0.25,
      cavityMetalness: 0.20,
      ridgeMetalness: 0.94,
    });
    sleeveRelief.colorNode = res.albedo;
    sleeveRelief.roughnessNode = res.roughness;
    sleeveRelief.metalnessNode = res.metalness;
    sleeveRelief.normalNode = bumpNormal(res.height, 1.0);
  }

  // 2. Sculpted 3D Coiled Dragon Body (imbricated dragon scale relief + champagne imperial gold ridge polish)
  const coiledDragon = new MeshStandardNodeMaterial();
  coiledDragon.name = 'wukong7r/jingubang-coiled-dragon';
  {
    const res = reliefCavityGoldPolish({
      P: Ploc,
      occ,
      curvature: curv,
      bundle: scaleBundle,
      uvRepeat: [1, 1],
      cavityColor: hexVec('#1b150e'),
      midBrassColor: hexVec('#8c7844'),
      ridgeGoldColor: hexVec('#dec87c'),
      crestHighlightColor: hexVec('#f6e7a6'),
      reliefDepth: 0.0040,
      hammerFreq: 68,
      hammerDepth: 0.00024,
      geoCurvatureWeight: 0.56,
      cavityRoughness: 0.85,
      ridgeRoughness: 0.22,
      cavityMetalness: 0.28,
      ridgeMetalness: 0.95,
    });
    coiledDragon.colorNode = res.albedo;
    coiledDragon.roughnessNode = res.roughness;
    coiledDragon.metalnessNode = res.metalness;
    coiledDragon.normalNode = bumpNormal(res.height, 1.0);
  }

  // 3. Sculpted 3D Trim: Openwork Flared Dragon Arches, Dorsal Studs, Cupped Lotus Petals, Beads & Fluted Cuff
  const sculptedTrim = new MeshStandardNodeMaterial();
  sculptedTrim.name = 'wukong7r/jingubang-sculpted-trim';
  {
    const res = reliefCavityGoldPolish({
      P: Ploc,
      occ,
      curvature: curv,
      bundle: lotusBundle,
      uvRepeat: [1.5, 1.5],
      cavityColor: hexVec('#1c1610'),
      midBrassColor: hexVec('#867342'),
      ridgeGoldColor: hexVec('#d6c076'),
      crestHighlightColor: hexVec('#f2e2a0'),
      reliefDepth: 0.0018,
      reliefStrength: 0.24, // Broad muscular sculpted antique-gold arches, lotus petals, studs & ribs!
      hammerFreq: 62,
      hammerDepth: 0.00030,
      geoCurvatureWeight: 0.86,
      cavityRoughness: 0.82,
      ridgeRoughness: 0.24,
      cavityMetalness: 0.34,
      ridgeMetalness: 0.95,
    });
    sculptedTrim.colorNode = res.albedo;
    sculptedTrim.roughnessNode = res.roughness;
    sculptedTrim.metalnessNode = res.metalness;
    sculptedTrim.normalNode = bumpNormal(res.height, 1.0);
  }

  // 4. Recessed Dark Antique Bronze Core (inside openwork dragon-arch waist)
  const darkBronzeCore = new MeshStandardNodeMaterial();
  darkBronzeCore.name = 'wukong7r/jingubang-dark-bronze-core';
  {
    const ham = lutCellDist(Ploc.mul(52)).mul(lod(52));
    const macro = lutFbm(Ploc.mul(9.0), 3);
    const edgeHi = smoothstep(1.2, 8.5, curv).mul(sat(occ));
    const darkBase = hexVec('#17120d');
    const oiledBronze = hexVec('#3d301e');
    const rubGold = hexVec('#8d7038');

    let albedo = mix(darkBase, oiledBronze, macro.mul(0.35).add(0.45).mul(sat(occ)));
    albedo = mix(albedo, rubGold, edgeHi.mul(0.45));
    const roughness = clamp(
      float(0.68).sub(edgeHi.mul(0.28)).add(float(1).sub(sat(occ)).mul(0.16)).add(macro.mul(0.08)),
      0.34,
      0.90,
    );
    const metalness = clamp(float(0.72).add(edgeHi.mul(0.20)).sub(float(1).sub(sat(occ)).mul(0.25)), 0.38, 0.92);
    const height = ham.mul(ham).mul(-0.0005).add(macro.mul(0.0004));

    darkBronzeCore.colorNode = albedo;
    darkBronzeCore.roughnessNode = roughness;
    darkBronzeCore.metalnessNode = metalness;
    darkBronzeCore.normalNode = bumpNormal(height, 1.0);
  }

  // 5. Central Dark Patinated Iron-Bronze Grip Shaft with Inlaid Antique-Gold "如意金箍棒" Seal Script
  const ironShaft = new MeshStandardNodeMaterial();
  ironShaft.name = 'wukong7r/jingubang-iron-shaft';
  {
    const res = reliefCavityGoldPolish({
      P: Ploc,
      occ,
      curvature: curv,
      bundle: shaftBundle,
      uvRepeat: [1, 1],
      reliefDepth: 0.0024,
      hammerFreq: 46,
      hammerDepth: 0.00042,
      geoCurvatureWeight: 0.25,
    });

    // Subtle hand-worn palm polish centered along the grip (|y| < 0.24 m)
    const gripWear = float(1).sub(smoothstep(0.08, 0.30, abs(Ploc.y)));
    const macro = lutFbm(Ploc.mul(7.5), 3);
    const micro = lutFbm(Ploc.mul(44.0), 2).mul(lod(44));
    const inlayMask = smoothstep(0.38, 0.72, res.reliefSample.a);
    const moatDark = smoothstep(0.50, 0.14, res.reliefSample.r);

    // Deep aged wine-iron / blackened gunmetal bronze patina (authentic to full model sheet Ref #2!)
    const darkIron = hexVec('#1b1412');
    const warmIronPatina = hexVec('#3b2620');
    const palmRubbedBronze = hexVec('#543d2c');
    const goldInlay = hexVec('#d8b458');
    const goldInlayHi = hexVec('#eed17e');

    let baseIron = mix(darkIron, warmIronPatina, macro.mul(0.45).add(0.48));
    baseIron = mix(baseIron, palmRubbedBronze, gripWear.mul(0.42).add(micro.mul(0.08)));
    // Darken chiseled engraving trench moat & ferrule contact occlusion
    baseIron = baseIron.mul(float(1).sub(moatDark.mul(0.55))).mul(mix(float(0.42), float(1.0), sat(occ)));

    const inlayCol = mix(goldInlay, goldInlayHi, res.reliefSample.b.mul(0.6).add(0.25));
    const albedo = mix(baseIron, inlayCol, inlayMask.mul(0.92));

    const ironRough = clamp(
      float(0.64).sub(gripWear.mul(0.22)).add(macro.mul(0.09)).add(moatDark.mul(0.22)).add(micro.mul(0.06)),
      0.34,
      0.90,
    );
    const roughness = mix(ironRough, float(0.27), inlayMask);
    const metalness = mix(clamp(float(0.64).add(gripWear.mul(0.16)).sub(moatDark.mul(0.30)), 0.32, 0.84), float(0.94), inlayMask);

    ironShaft.colorNode = albedo;
    ironShaft.roughnessNode = roughness;
    ironShaft.metalnessNode = metalness;
    ironShaft.normalNode = bumpNormal(res.height, 1.0);
  }

  return {
    sleeveRelief,
    coiledDragon,
    sculptedTrim,
    darkBronzeCore,
    ironShaft,
    reliefBakeMs,
  };
}

// ---------------------------------------------------------------------------
// Museum Obsidian-Basalt Pedestal & Gallery Cradle Materials
// ---------------------------------------------------------------------------

export interface MuseumPedestalMaterials {
  obsidianStone: MeshStandardNodeMaterial;
  brassInlay: MeshStandardNodeMaterial;
  cradleBronze: MeshStandardNodeMaterial;
}

export function createMuseumPedestalMaterials(): MuseumPedestalMaterials {
  const Pw = positionWorld;
  const occ = contactOccNode();
  const curv = surfaceCurvature();

  // Carved dark museum obsidian-basalt plinth (Q1 VolumeNoiseLUT + Q3 microMineralGrit + creviceCavityMask)
  const obsidianStone = new MeshStandardNodeMaterial();
  obsidianStone.name = 'wukong7r/museum-obsidian-stone';
  {
    const macro = lutFbm(Pw.mul(2.4), 4);
    const chisel = lutCellEdge(Pw.mul(4.5));
    const { grainN, fleck, quartz } = microMineralGrit(Pw);
    const pit = weatheringPits(Pw);
    const { crev } = creviceCavityMask(occ, curv, chisel, pit, macro);

    const baseSlate = hexVec('#1c1f26');
    const warmVein = hexVec('#2a2d35');
    const edgeBuff = hexVec('#3c404a');
    const creviceCol = hexVec('#0d0f13');

    let albedo = mix(baseSlate, warmVein, macro.mul(0.45).add(0.5));
    albedo = albedo.mul(float(0.92).add(grainN.mul(0.12))).mul(float(1).add(quartz.mul(0.22)));
    albedo = mix(albedo, creviceCol, fleck.mul(0.35).add(crev.mul(0.58)));
    albedo = mix(albedo, edgeBuff, smoothstep(1.5, 9.0, curv).mul(0.32));

    const roughness = clamp(
      float(0.46).add(macro.mul(0.16)).add(crev.mul(0.28)).add(grainN.mul(0.06)).sub(quartz.mul(0.10)),
      0.28,
      0.92,
    );
    const height = macro
      .mul(0.0022)
      .add(smoothstep(0, 0.14, chisel).mul(0.0009))
      .add(grainN.mul(0.0004))
      .sub(pit.mul(0.0008));

    obsidianStone.colorNode = albedo;
    obsidianStone.roughnessNode = roughness;
    obsidianStone.metalnessNode = float(0.06);
    obsidianStone.normalNode = bumpNormal(height, 1.0);
  }

  // Subtle brushed antique-gold museum plaque & plinth bezel trim
  const brassInlay = new MeshStandardNodeMaterial();
  brassInlay.name = 'wukong7r/museum-brass-inlay';
  {
    const brush = lutFbm(vec3(Pw.x.mul(32), Pw.y.mul(8), Pw.z.mul(32)), 2).mul(lod(24));
    const macro = lutFbm(Pw.mul(4.0), 3);
    brassInlay.colorNode = mix(hexVec('#9c7d3b'), hexVec('#cfa956'), macro.mul(0.4).add(0.55));
    brassInlay.roughnessNode = clamp(float(0.30).add(brush.mul(0.10)).add(macro.mul(0.06)), 0.20, 0.55);
    brassInlay.metalnessNode = float(0.94);
    brassInlay.normalNode = bumpNormal(brush.mul(0.00025), 1.0);
  }

  // Minimal matte blackened-bronze museum armature cradle holding the staff
  const cradleBronze = new MeshStandardNodeMaterial();
  cradleBronze.name = 'wukong7r/museum-cradle-bronze';
  {
    const macro = lutFbm(Pw.mul(6.0), 3);
    const edgeHi = smoothstep(1.5, 10.0, curv);
    cradleBronze.colorNode = mix(hexVec('#191714'), hexVec('#4c3e28'), edgeHi.mul(0.45).add(macro.mul(0.12).add(0.12)));
    cradleBronze.roughnessNode = clamp(float(0.56).sub(edgeHi.mul(0.22)).add(macro.mul(0.08)), 0.28, 0.80);
    cradleBronze.metalnessNode = float(0.84);
    cradleBronze.normalNode = bumpNormal(macro.mul(0.00035), 1.0);
  }

  return { obsidianStone, brassInlay, cradleBronze };
}
