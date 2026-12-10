import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  float,
  mix,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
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
import { antiqueBronzePatina } from '@/styles/photoreal-ornate/ops/crevicePatinaPolish';
import {
  ebonyCloudInlay,
  porcelainGlazeGilt,
  prewarmPorcelainGiltAtlases,
} from '@/styles/photoreal-ornate/ops/porcelainGlazeGilt';
import type { MedicineGourdMaterialSlot, MedicineGourdParts } from '@/assets/wukong7r/medicineGourd';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

function hex(code: string): V3 {
  const c = new THREE.Color(code);
  return vec3(c.r, c.g, c.b);
}

export interface MedicineGourdMaterialSet {
  materials: Record<MedicineGourdMaterialSlot, THREE.Material>;
  atlasBakeMs: number;
}

/**
 * Build all 8 dual-backend (WebGPU + WebGL2) TSL material recipes for the Medicine Sage Gourd (`药师青花葫芦`).
 * All 3D procedural fields sample object-space `positionLocal` so grain, kiln crazing, hammer dimples,
 * and jade veining remain 100% locked to the prop during 360° turntable rotation.
 */
export function createMedicineGourdMaterials(): MedicineGourdMaterialSet {
  const prewarm = prewarmPorcelainGiltAtlases();

  // Object-space coordinates keep procedural noise completely stationary during turntable rotation
  const Pobj = positionLocal;
  const Nobj = normalLocal;
  const occ = contactOccNode();
  const curv = surfaceCurvature();

  // -------------------------------------------------------------------------
  // 1. LOWER BULB — Imperial Cobalt-Blue Porcelain Glaze + Raised Gold-Leaf Scrollwork
  // -------------------------------------------------------------------------
  const porcelainRes = porcelainGlazeGilt({
    P: Pobj,
    occ,
    cobaltDeep: hex('#233c7c'),
    cobaltLight: hex('#5274c0'),
    giltGold: hex('#e2ba52'),
    giltBright: hex('#fbe38c'),
    inciseColor: hex('#131e3b'),
    crackleFreq: 52.0,
    giltReliefMeters: 0.00062,
  });
  const porcelainLower = new MeshPhysicalNodeMaterial();
  porcelainLower.name = 'wukong7r/cobalt-porcelain-gilt';
  porcelainLower.colorNode = porcelainRes.albedo;
  porcelainLower.roughnessNode = porcelainRes.roughness;
  porcelainLower.metalnessNode = porcelainRes.metalness;
  porcelainLower.clearcoatNode = porcelainRes.clearcoat;
  porcelainLower.clearcoatRoughnessNode = porcelainRes.clearcoatRoughness;
  porcelainLower.ior = 1.54;
  porcelainLower.normalNode = bumpNormal(porcelainRes.height, 1.0);

  // -------------------------------------------------------------------------
  // 2. UPPER BULB — Carved Dark Ebony + Raised Ivory Auspicious Clouds + Silver Huiwen Band
  // -------------------------------------------------------------------------
  const ebonyRes = ebonyCloudInlay({
    P: Pobj,
    occ,
    ebonyBase: hex('#1c1411'),
    ebonyWarm: hex('#30231c'),
    ivoryColor: hex('#dfdcd4'),
    ivoryAged: hex('#9d988f'),
    silverColor: hex('#adaba4'),
    subCarveColor: hex('#58514c'),
    reliefMeters: 0.00098,
  });
  const ebonyUpper = new MeshPhysicalNodeMaterial();
  ebonyUpper.name = 'wukong7r/ebony-cloud-inlay';
  ebonyUpper.colorNode = ebonyRes.albedo;
  ebonyUpper.roughnessNode = ebonyRes.roughness;
  ebonyUpper.metalnessNode = ebonyRes.metalness;
  ebonyUpper.clearcoatNode = ebonyRes.clearcoat;
  ebonyUpper.clearcoatRoughnessNode = ebonyRes.clearcoatRoughness;
  ebonyUpper.ior = 1.52;
  ebonyUpper.normalNode = bumpNormal(ebonyRes.height, 1.0);

  // -------------------------------------------------------------------------
  // 3. WAIST COLLAR — Antique Hammered Brass / Bronze Flared Rim
  // -------------------------------------------------------------------------
  const brassRes = antiqueBronzePatina({
    P: Pobj,
    N: Nobj,
    occ,
    curvature: curv,
    hammerFreq: 52.0,
    baseColor: hex('#caa049'),
    darkColor: hex('#59401a'),
    verdigrisColor: hex('#4a5444'),
    roughnessRange: [0.20, 0.42],
    metalness: 0.90,
  });
  // Slight warm rim polish on convex outer lip so the flared waist rim flashes like antique imperial brass
  const brassLipPolish = smoothstep(4.0, 22.0, curv).mul(0.28);
  const brassWaist = new MeshStandardNodeMaterial();
  brassWaist.name = 'wukong7r/antique-brass-waist';
  brassWaist.colorNode = mix(brassRes.albedo, hex('#e5c36c'), brassLipPolish);
  brassWaist.roughnessNode = sat(brassRes.roughness.sub(brassLipPolish.mul(0.10)));
  brassWaist.metalnessNode = brassRes.metalness;
  brassWaist.normalNode = bumpNormal(brassRes.height, 0.85);

  // -------------------------------------------------------------------------
  // 4. NECK MOUTH COLLAR — Engraved Antique Silver-Pewter Ring
  // -------------------------------------------------------------------------
  const pewterNoise = lutFbm(Pobj.mul(36.0), 3).mul(0.5).add(0.5);
  const pewterDimple = lutCellDist(Pobj.mul(64.0)).mul(lod(64));
  const pewterEdge = smoothstep(5.0, 26.0, curv);
  const silverMouth = new MeshStandardNodeMaterial();
  silverMouth.name = 'wukong7r/engraved-pewter-mouth';
  silverMouth.colorNode = mix(hex('#4e4c49'), hex('#b4b1aa'), sat(occ.mul(0.75).add(pewterEdge.mul(0.35)))).mul(
    mix(float(0.86), float(1.10), pewterNoise),
  );
  silverMouth.roughnessNode = sat(mix(float(0.42), float(0.22), sat(pewterEdge.mul(0.5).add(pewterNoise.mul(0.5)))));
  silverMouth.metalnessNode = mix(float(0.62), float(0.84), sat(occ));
  silverMouth.normalNode = bumpNormal(pewterNoise.mul(0.00018).sub(pewterDimple.mul(0.00012)), 1.0);

  // -------------------------------------------------------------------------
  // 5. STOPPER — 12-Rib Fluted Pale Celadon-Jade / Carved Ivory Finial
  // -------------------------------------------------------------------------
  const jadeVein = lutFbm(Pobj.mul(44.0).add(vec3(3.1, 1.7, 5.2)), 3).mul(0.5).add(0.5);
  const jadeCloud = lutNoise(Pobj.mul(24.0)).mul(0.5).add(0.5);
  const fresnel = pow(sat(float(1).sub(abs(dot(normalView, positionViewDirection)))), float(2.6));
  const jadeBase = mix(hex('#c8cfc6'), hex('#e6eae3'), sat(jadeVein.mul(0.6).add(jadeCloud.mul(0.4))));
  // Deep carved V-flutes pick up authentic dark mineral patina via baked aOcc & concave curvature
  const fluteCrevice = sat(float(1).sub(occ).mul(1.25));
  const jadeAlbedo = mix(jadeBase, hex('#4f5451'), fluteCrevice.mul(0.72)).add(
    hex('#dce8d8').mul(fresnel.mul(0.14).mul(occ)),
  );
  const jadeStopper = new MeshPhysicalNodeMaterial();
  jadeStopper.name = 'wukong7r/fluted-pale-jade';
  jadeStopper.colorNode = jadeAlbedo;
  jadeStopper.roughnessNode = sat(mix(float(0.19), float(0.36), fluteCrevice.mul(0.65).add(jadeVein.mul(0.35))));
  jadeStopper.metalnessNode = float(0.0);
  jadeStopper.clearcoatNode = mix(float(0.65), float(0.18), fluteCrevice);
  jadeStopper.clearcoatRoughnessNode = mix(float(0.12), float(0.28), jadeCloud);
  jadeStopper.ior = 1.62;
  jadeStopper.normalNode = bumpNormal(jadeVein.mul(0.00014).add(jadeCloud.mul(0.00008)), 1.0);

  // -------------------------------------------------------------------------
  // 6. BRAIDED CRIMSON SILK CORD — Crisp Twisted Helical Plies + Deep Cinnabar Silk Sheen
  // -------------------------------------------------------------------------
  const cUv = uv();
  const plyA = sin(cUv.x.mul(Math.PI * 6).add(cUv.y.mul(Math.PI * 4.4))).mul(0.5).add(0.5);
  const plyB = sin(cUv.x.mul(Math.PI * 6).sub(cUv.y.mul(Math.PI * 4.4))).mul(0.5).add(0.5);
  const braidRidge = sat(plyA.mul(0.76).add(plyB.mul(0.24)));
  const braidGroove = smoothstep(0.15, 0.72, braidRidge);
  const silkFuzz = lutFbm(Pobj.mul(92.0), 2).mul(0.5).add(0.5).mul(lod(92));
  const crimsonCord = new MeshPhysicalNodeMaterial();
  crimsonCord.name = 'wukong7r/crimson-braided-silk';
  crimsonCord.colorNode = mix(hex('#340808'), hex('#921b17'), sat(braidGroove.mul(0.84).add(0.14)))
    .mul(mix(float(0.86), float(1.12), silkFuzz))
    .mul(mix(float(0.60), float(1.0), sat(occ)));
  crimsonCord.roughnessNode = sat(mix(float(0.84), float(0.54), braidGroove));
  crimsonCord.metalnessNode = float(0.0);
  crimsonCord.sheenNode = hex('#b8342c').mul(mix(float(0.25), float(0.65), braidGroove));
  crimsonCord.sheenRoughnessNode = float(0.52);
  crimsonCord.normalNode = bumpNormal(braidGroove.mul(0.00095).add(silkFuzz.mul(0.00009)), 1.0);

  // -------------------------------------------------------------------------
  // 7. FLOWING CRIMSON SILK TASSEL STRANDS
  // -------------------------------------------------------------------------
  const tUv = uv();
  const combed = sin(tUv.x.mul(Math.PI * 10)).mul(0.5).add(0.5);
  const tasselVar = lutFbm(Pobj.mul(42.0), 2).mul(0.5).add(0.5);
  const crimsonTassel = new MeshPhysicalNodeMaterial();
  crimsonTassel.name = 'wukong7r/crimson-silk-tassel';
  crimsonTassel.colorNode = mix(hex('#440b0a'), hex('#9e1f19'), sat(combed.mul(0.45).add(tasselVar.mul(0.45)).add(0.14)))
    .mul(mix(float(0.54), float(1.0), sat(occ)));
  crimsonTassel.roughnessNode = sat(mix(float(0.68), float(0.42), combed));
  crimsonTassel.metalnessNode = float(0.0);
  crimsonTassel.sheenNode = hex('#c43c32').mul(0.62);
  crimsonTassel.sheenRoughnessNode = float(0.42);
  crimsonTassel.normalNode = bumpNormal(combed.mul(0.00022).add(tasselVar.mul(0.00007)), 1.0);

  // -------------------------------------------------------------------------
  // 8. TASSEL ANTIQUE GOLD BEAD & BINDING RINGS
  // -------------------------------------------------------------------------
  const beadNoise = lutFbm(Pobj.mul(45.0), 2).mul(0.5).add(0.5);
  const tasselGold = new MeshStandardNodeMaterial();
  tasselGold.name = 'wukong7r/tassel-antique-gold';
  tasselGold.colorNode = mix(hex('#8c6622'), hex('#e8c260'), sat(occ.mul(0.75).add(beadNoise.mul(0.35))));
  tasselGold.roughnessNode = sat(mix(float(0.18), float(0.36), float(1).sub(beadNoise)));
  tasselGold.metalnessNode = float(0.92);
  tasselGold.normalNode = bumpNormal(beadNoise.mul(0.00012), 1.0);

  return {
    materials: {
      porcelainLower,
      ebonyUpper,
      brassWaist,
      silverMouth,
      jadeStopper,
      crimsonCord,
      crimsonTassel,
      tasselGold,
    },
    atlasBakeMs: prewarm.totalMs,
  };
}

/** Bind every material slot on a created Medicine Gourd asset. */
export function applyMedicineGourdMaterials(
  gourd: MedicineGourdParts,
  set: MedicineGourdMaterialSet,
): void {
  (Object.keys(gourd.slots) as MedicineGourdMaterialSlot[]).forEach((slot) => {
    const mat = set.materials[slot];
    for (const mesh of gourd.slots[slot]) {
      mesh.material = mat;
    }
  });
}
