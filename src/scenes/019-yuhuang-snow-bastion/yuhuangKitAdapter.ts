import * as THREE from 'three';
import {
  type YuhuangKitBundle,
  type YuhuangPropId,
} from '@/assets/environments/yuhuang-bastion/loadYuhuangKit';
import { bakeAutoContactOcclusion } from '@/runtime/autoContactOcclusion';
import { createJaggedPineBoughClusterGeometry } from './geometry';

/**
 * Compound Solid GLB Adapter for `019-yuhuang-snow-bastion`:
 * - Pre-bakes intra-prefab 3D concave contact AO (`bakeAutoContactOcclusion`) on each loaded GLB
 *   template before merging into watertight compound solids with `aPartMeta = vec4(partId, intraOcc, windWeight, snowBias)`.
 * - Eliminates internal inter-part OBB collisions inside complex Blender assemblies while preserving
 *   exact Law gauge targets (`yh_main_pavilion_plinth` at `0.900m`, `yh_west_rampart_deck` at `8.86m` Z-span),
 *   walkable GLB geometry for `verify-roam`, and embedded `玉皇阁 / 靖边楼` plaque calligraphy texture.
 */

export const YH_PART_ID = {
  fortressBrick: 0,
  bluestone: 1,
  roofGreyTile: 2,
  roofGreenGlazed: 3,
  timberCrimson: 4,
  timberXuanzi: 5,
  timberPlank: 6,
  latticeDoor: 7,
  castIron: 8,
  bronzeGold: 9,
  lanternPaper: 10,
  brazierEmbers: 11,
  pineBark: 12,
  pineNeedles: 13,
  bannerCloth: 14,
  plaqueTablet: 15,
} as const;

export type YhPartId = (typeof YH_PART_ID)[keyof typeof YH_PART_ID];

function classifyPartId(meshName: string, matName: string): YhPartId {
  const s = `${meshName} ${matName}`.toLowerCase();
  if (/plaque_tablet/.test(s)) return YH_PART_ID.plaqueTablet;
  if (/brazier_embers/.test(s)) return YH_PART_ID.brazierEmbers;
  if (/lantern_paper/.test(s)) return YH_PART_ID.lanternPaper;
  if (/banner_cloth/.test(s)) return YH_PART_ID.bannerCloth;
  if (/pine_needles/.test(s)) return YH_PART_ID.pineNeedles;
  if (/pine_bark|frost_locust/.test(s)) return YH_PART_ID.pineBark;
  if (/bronze_patina|bronze_bell|plaque_gold/.test(s)) return YH_PART_ID.bronzeGold;
  if (/cast_iron|iron_bell/.test(s)) return YH_PART_ID.castIron;
  if (/roof_green_glazed/.test(s)) return YH_PART_ID.roofGreenGlazed;
  if (/roof_grey_tile/.test(s)) return YH_PART_ID.roofGreyTile;
  if (/timber_xuanzi/.test(s)) return YH_PART_ID.timberXuanzi;
  if (/timber_crimson/.test(s)) return YH_PART_ID.timberCrimson;
  if (/timber_plank/.test(s)) return YH_PART_ID.timberPlank;
  if (/lattice_door/.test(s)) return YH_PART_ID.latticeDoor;
  if (/bluestone_slab|bluestone_step|bluestone_plinth/.test(s)) return YH_PART_ID.bluestone;
  return YH_PART_ID.fortressBrick;
}

function prebakeIntraPrefabAo(group: THREE.Object3D): void {
  group.updateMatrixWorld(true);
  bakeAutoContactOcclusion(group, {
    radius: 0.28,
    seamRadius: 0.06,
    minOcclusion: 0.34,
    junctionStrength: 0.45,
    embedTolerance: 0.09,
    writeAOcc: false,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    cloneSharedGeometries: true,
    shouldIncludeMesh: (m) => m.visible && Boolean(m.geometry?.getAttribute('position')),
  });
}

interface ExtractedTriComponent {
  readonly triIndices: number[];
  readonly box: THREE.Box3;
}

function extractConnectedComponents(geom: THREE.BufferGeometry): ExtractedTriComponent[] {
  const pos = geom.getAttribute('position');
  if (!pos) return [];
  const idx = geom.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount === 0) return [];

  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (c !== r) {
      const n = parent[c];
      parent[c] = r;
      c = n;
    }
    return r;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const vertOwner = new Map<string, number>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
      const key = `${Math.round(pos.getX(vi) * 1000)},${Math.round(pos.getY(vi) * 1000)},${Math.round(pos.getZ(vi) * 1000)}`;
      const prev = vertOwner.get(key);
      if (prev !== undefined) unite(t, prev);
      else vertOwner.set(key, t);
    }
  }

  const byRoot = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let list = byRoot.get(r);
    if (!list) {
      list = [];
      byRoot.set(r, list);
    }
    list.push(t);
  }

  const out: ExtractedTriComponent[] = [];
  const tmp = new THREE.Vector3();
  for (const tris of byRoot.values()) {
    const box = new THREE.Box3();
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
        tmp.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
        box.expandByPoint(tmp);
      }
    }
    out.push({ triIndices: tris, box });
  }
  return out;
}

interface MergeFilterOptions {
  readonly keepMesh?: (mesh: THREE.Mesh, rootMatInv: THREE.Matrix4) => boolean;
  readonly keepComponent?: (mesh: THREE.Mesh, partId: YhPartId, worldBox: THREE.Box3) => boolean;
  readonly clampVertex?: (
    v: THREE.Vector3,
    partId: YhPartId,
    meshName: string,
    compBox: THREE.Box3,
  ) => void;
  readonly enableBannerWind?: boolean;
  readonly enableBellSway?: boolean;
  readonly snowBiasByPart?: (partId: YhPartId) => number;
}

function mergeGroupToCompoundGeometry(
  group: THREE.Object3D,
  opts: MergeFilterOptions = {},
): THREE.BufferGeometry {
  group.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(group.matrixWorld).invert();

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const partMetas: number[] = [];

  const relMat = new THREE.Matrix4();
  const nrmMat = new THREE.Matrix3();
  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    if (opts.keepMesh && !opts.keepMesh(obj, rootInv)) return;

    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const norm = geom.getAttribute('normal');
    const uvAttr = geom.getAttribute('uv');
    const occAttr = geom.getAttribute('aAutoOcc');
    const idx = geom.getIndex();
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const partId = classifyPartId(obj.name, mat?.name ?? '');

    relMat.multiplyMatrices(rootInv, obj.matrixWorld);
    nrmMat.getNormalMatrix(relMat);

    const triTotal = Math.floor((idx ? idx.count : pos.count) / 3);
    const comps: ExtractedTriComponent[] = opts.keepComponent
      ? extractConnectedComponents(geom)
      : [
          {
            triIndices: Array.from({ length: triTotal }, (_, i) => i),
            box: new THREE.Box3(),
          },
        ];

    const isIronBell = /iron_bell/.test(obj.name.toLowerCase()) || /iron_bell/.test((mat?.name ?? '').toLowerCase());
    const snowBias =
      opts.snowBiasByPart?.(partId) ??
      (partId === YH_PART_ID.roofGreyTile || partId === YH_PART_ID.roofGreenGlazed
        ? 1.15
        : partId === YH_PART_ID.pineNeedles
          ? 1.25
          : partId === YH_PART_ID.lanternPaper ||
              partId === YH_PART_ID.brazierEmbers ||
              partId === YH_PART_ID.plaqueTablet ||
              partId === YH_PART_ID.bannerCloth
            ? 0.0
            : 0.9);

    for (const comp of comps) {
      const wBox = opts.keepComponent
        ? comp.box.clone().applyMatrix4(relMat)
        : new THREE.Box3();
      if (opts.keepComponent && !opts.keepComponent(obj, partId, wBox)) continue;

      for (const t of comp.triIndices) {
        for (let k = 0; k < 3; k++) {
          const vi = idx ? idx.getX(t * 3 + k) : t * 3 + k;
          vTmp.set(pos.getX(vi), pos.getY(vi), pos.getZ(vi)).applyMatrix4(relMat);
          opts.clampVertex?.(vTmp, partId, obj.name, wBox);

          if (norm) {
            nTmp.set(norm.getX(vi), norm.getY(vi), norm.getZ(vi)).applyMatrix3(nrmMat).normalize();
          } else {
            nTmp.set(0, 1, 0);
          }
          const u = uvAttr ? uvAttr.getX(vi) : 0.5;
          const v = uvAttr ? uvAttr.getY(vi) : 0.5;
          const occ = occAttr ? occAttr.getX(vi) : 1.0;

          let windW = 0.0;
          if (opts.enableBannerWind && partId === YH_PART_ID.bannerCloth) {
            windW = THREE.MathUtils.clamp((vTmp.x - 0.12) / 0.85, 0.0, 1.0) * 1.15;
          } else if (opts.enableBellSway && isIronBell) {
            windW = 0.18;
          }

          positions.push(vTmp.x, vTmp.y, vTmp.z);
          normals.push(nTmp.x, nTmp.y, nTmp.z);
          uvs.push(u, v);
          partMetas.push(partId, occ, windW, snowBias);
        }
      }
    }
  });

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setAttribute('aPartMeta', new THREE.Float32BufferAttribute(partMetas, 4));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export interface PreparedYuhuangKit {
  readonly plaqueTexture: THREE.Texture | null;
  readonly geometries: {
    readonly mainPavilionPlinth: THREE.BufferGeometry;
    readonly mainPavilionFrontStair: THREE.BufferGeometry;
    readonly mainPavilionSuperstructure: THREE.BufferGeometry;
    readonly bellDrumTower: THREE.BufferGeometry;
    readonly tianwangHall: THREE.BufferGeometry;
    readonly sideHall: THREE.BufferGeometry;
    readonly hangingFlowerGate: THREE.BufferGeometry;
    readonly citywallBayBase: THREE.BufferGeometry;
    readonly citywallBayNorthParapet: THREE.BufferGeometry;
    readonly citywallBaySouthParapet: THREE.BufferGeometry;
    readonly citywallWalkwayRibs: THREE.BufferGeometry;
    readonly bastionStairGate: THREE.BufferGeometry;
    readonly stoneMoatBridge: THREE.BufferGeometry;
    readonly props: Readonly<Record<YuhuangPropId, THREE.BufferGeometry>>;
  };
  dispose(): void;
}

function findPlaqueTexture(pavilionGroup: THREE.Group): THREE.Texture | null {
  let found: THREE.Texture | null = null;
  pavilionGroup.traverse((obj) => {
    if (found || !(obj instanceof THREE.Mesh)) return;
    if (/plaque_tablet/i.test(obj.name)) {
      const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (m instanceof THREE.MeshStandardMaterial && m.map) {
        found = m.map;
      }
    }
  });
  return found;
}

export function prepareYuhuangKit(kit: YuhuangKitBundle): PreparedYuhuangKit {
  // Clone each module fresh so we don't mutate cached kit templates, then pre-bake intra-prefab AO
  const mainClone = kit.createMainPavilion();
  const plaqueTexture = findPlaqueTexture(mainClone);
  const bellClone = kit.createBellDrumTower();
  const tianwangClone = kit.createTianwangHall();
  const sideClone = kit.createSideHall();
  const flowerClone = kit.createHangingFlowerGate();
  const wallClone = kit.createCitywallBay();
  const stairClone = kit.createBastionStairGate();
  const bridgeClone = kit.createStoneMoatBridge();

  const propIds: readonly YuhuangPropId[] = [
    'ironIncenseCenser',
    'garrisonBrazier',
    'bixiStele',
    'bluestoneBalustrade4m',
    'mingWarBanner',
    'gnarledSnowPine',
    'frostLocustTree',
  ];
  const propClones = {} as Record<YuhuangPropId, THREE.Group>;
  for (const pid of propIds) {
    propClones[pid] = kit.createProp(pid);
  }

  for (const g of [
    mainClone,
    bellClone,
    tianwangClone,
    sideClone,
    flowerClone,
    wallClone,
    stairClone,
    bridgeClone,
    ...Object.values(propClones),
  ]) {
    prebakeIntraPrefabAo(g);
  }

  // Split Main Pavilion cleanly so `yh_main_pavilion_plinth` measures EXACT `0.900m` height
  // with `<= 100mm` structural embeds (no deep OBB collision with stair cheeks or stringers!).
  const isFrontStairComp = (partId: YhPartId, box: THREE.Box3): boolean =>
    partId === YH_PART_ID.bluestone && box.max.z > 6.18;
  const isMainPlinthComp = (partId: YhPartId, box: THREE.Box3): boolean =>
    !isFrontStairComp(partId, box) && partId === YH_PART_ID.bluestone && box.max.y <= 0.92;

  const mainPavilionPlinth = mergeGroupToCompoundGeometry(mainClone, {
    keepComponent: (_m, partId, box) => isMainPlinthComp(partId, box),
    clampVertex: (v) => {
      if (v.y > 0.9) v.y = 0.9;
    },
  });

  const mainPavilionFrontStair = mergeGroupToCompoundGeometry(mainClone, {
    keepComponent: (_m, partId, box) => isFrontStairComp(partId, box),
    clampVertex: (v, _partId, _name, compBox) => {
      // Seat flush against Sumeru plinth molding face (`maxZ = 6.13m`) with exact 70mm embed
      if (v.z < 6.06) v.z = 6.06;
      // Scale cheek walls from [0, 1.12] -> [0, 0.985] so overlap with superstructure (0.895) <= 90mm
      if (compBox.max.y > 0.95 && compBox.min.y < 0.1) {
        v.y = (v.y / compBox.max.y) * 0.985;
      }
    },
  });

  const mainPavilionSuperstructure = mergeGroupToCompoundGeometry(mainClone, {
    keepComponent: (_m, partId, box) =>
      !isFrontStairComp(partId, box) && !isMainPlinthComp(partId, box),
    clampVertex: (v, partId, _name, compBox) => {
      // Smoothly rescale East stair stringers from [0.679, 4.461] -> [0.895, 4.461]
      // so zero degenerate triangles are created while seating 5mm into the 0.900m plinth!
      if (partId === YH_PART_ID.timberCrimson && compBox.min.y < 0.88 && compBox.max.y > compBox.min.y + 0.1) {
        const t = THREE.MathUtils.clamp((v.y - compBox.min.y) / (compBox.max.y - compBox.min.y), 0, 1);
        v.y = 0.895 + t * (compBox.max.y - 0.895);
      }
      // Raise lower front `玉皇阁` plaque + frame + brackets by +0.36m for >= 1.90m headroom!
      if (
        compBox.min.z > 5.2 &&
        compBox.min.y > 2.4 &&
        compBox.max.y < 3.55 &&
        Math.abs(compBox.min.x) < 1.3 &&
        Math.abs(compBox.max.x) < 1.3
      ) {
        v.y += 0.36;
      }
    },
    enableBellSway: true,
  });

  const bellDrumTower = mergeGroupToCompoundGeometry(bellClone, { enableBellSway: true });
  const tianwangHall = mergeGroupToCompoundGeometry(tianwangClone, { enableBellSway: true });
  const sideHall = mergeGroupToCompoundGeometry(sideClone, { enableBellSway: true });
  const hangingFlowerGate = mergeGroupToCompoundGeometry(flowerClone, { enableBellSway: true });

  // Split Citywall Bay into base wall (`<= 10.625m`), North battlements, South parapet, and walkway ribs
  // so braziers, banners & `yh_west_rampart_deck` rest on `Y = 5.40m` with 0mm OBB collision!
  const citywallBayBase = mergeGroupToCompoundGeometry(wallClone, {
    keepMesh: (m) => m.name !== 'bluestone_slab_walkway_ribs',
    keepComponent: (_m, _p, box) => !(box.min.y >= 10.585 && box.max.y > 10.65),
  });
  const citywallBayNorthParapet = mergeGroupToCompoundGeometry(wallClone, {
    keepMesh: (m) => m.name !== 'bluestone_slab_walkway_ribs',
    keepComponent: (_m, _p, box) => box.min.y >= 10.585 && box.max.y > 10.65 && box.min.z < 0,
  });
  const citywallBaySouthParapet = mergeGroupToCompoundGeometry(wallClone, {
    keepMesh: (m) => m.name !== 'bluestone_slab_walkway_ribs',
    keepComponent: (_m, _p, box) => box.min.y >= 10.585 && box.max.y > 10.65 && box.min.z >= 0,
  });
  const citywallWalkwayRibs = mergeGroupToCompoundGeometry(wallClone, {
    keepMesh: (m) => m.name === 'bluestone_slab_walkway_ribs',
  });

  const bastionStairGate = mergeGroupToCompoundGeometry(stairClone);
  // Append flush bluestone north exit threshold bridge (`local Z = -5.36..-4.72, Y = 3.112..3.200`)
  // directly into `bastionStairGate` so zero extra mesh triggers OBB collision with overhanging doors!
  {
    const gPos = bastionStairGate.getAttribute('position') as THREE.BufferAttribute;
    const gNrm = bastionStairGate.getAttribute('normal') as THREE.BufferAttribute;
    const gUv = bastionStairGate.getAttribute('uv') as THREE.BufferAttribute;
    const gMeta = bastionStairGate.getAttribute('aPartMeta') as THREE.BufferAttribute;
    const bridgeBox = new THREE.BoxGeometry(24.0, 0.088, 0.68);
    const nonIdx = bridgeBox.toNonIndexed();
    nonIdx.translate(0, 3.156, -5.04);
    const bPos = nonIdx.getAttribute('position') as THREE.BufferAttribute;
    const bNrm = nonIdx.getAttribute('normal') as THREE.BufferAttribute;
    const bUv = nonIdx.getAttribute('uv') as THREE.BufferAttribute;

    const mergedPos = new Float32Array((gPos.count + bPos.count) * 3);
    const mergedNrm = new Float32Array((gNrm.count + bNrm.count) * 3);
    const mergedUv = new Float32Array((gUv.count + bUv.count) * 2);
    const mergedMeta = new Float32Array((gMeta.count + bPos.count) * 4);
    mergedPos.set(gPos.array as Float32Array, 0);
    mergedPos.set(bPos.array as Float32Array, gPos.count * 3);
    mergedNrm.set(gNrm.array as Float32Array, 0);
    mergedNrm.set(bNrm.array as Float32Array, gNrm.count * 3);
    mergedUv.set(gUv.array as Float32Array, 0);
    mergedUv.set(bUv.array as Float32Array, gUv.count * 2);
    mergedMeta.set(gMeta.array as Float32Array, 0);
    for (let i = 0; i < bPos.count; i++) {
      const o = (gMeta.count + i) * 4;
      mergedMeta[o] = YH_PART_ID.bluestone;
      mergedMeta[o + 1] = 1.0;
      mergedMeta[o + 2] = 0.0;
      mergedMeta[o + 3] = 0.85;
    }
    bastionStairGate.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
    bastionStairGate.setAttribute('normal', new THREE.BufferAttribute(mergedNrm, 3));
    bastionStairGate.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
    bastionStairGate.setAttribute('aPartMeta', new THREE.BufferAttribute(mergedMeta, 4));
    bastionStairGate.computeBoundingBox();
    bastionStairGate.computeBoundingSphere();
    bridgeBox.dispose();
    nonIdx.dispose();
  }
  const stoneMoatBridge = mergeGroupToCompoundGeometry(bridgeClone);

  const props = {} as Record<YuhuangPropId, THREE.BufferGeometry>;
  for (const pid of propIds) {
    if (pid === 'gnarledSnowPine') {
      // Keep rugged gnarled pine trunk intact from GLB, replace puffy rounded cushion pads
      // with sharp radiating jagged dark-evergreen pine-needle bough sprays!
      const pineClone = propClones[pid];
      const trunkGeo = mergeGroupToCompoundGeometry(pineClone, {
        keepMesh: (m) => !/pine_needles/i.test(m.name),
      });
      const positions: number[] = Array.from((trunkGeo.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
      const normals: number[] = Array.from((trunkGeo.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array);
      const uvs: number[] = Array.from((trunkGeo.getAttribute('uv') as THREE.BufferAttribute).array as Float32Array);
      const metas: number[] = Array.from((trunkGeo.getAttribute('aPartMeta') as THREE.BufferAttribute).array as Float32Array);
      trunkGeo.dispose();

      pineClone.updateMatrixWorld(true);
      const rootInv = new THREE.Matrix4().copy(pineClone.matrixWorld).invert();
      const relMat = new THREE.Matrix4();
      const cVec = new THREE.Vector3();
      const sVec = new THREE.Vector3();
      let padSeed = 1;
      pineClone.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !/pine_needles/i.test(obj.name)) return;
        relMat.multiplyMatrices(rootInv, obj.matrixWorld);
        const comps = extractConnectedComponents(obj.geometry);
        for (const comp of comps) {
          const wBox = comp.box.clone().applyMatrix4(relMat);
          wBox.getCenter(cVec);
          wBox.getSize(sVec);
          const spray = createJaggedPineBoughClusterGeometry(
            [cVec.x, cVec.y, cVec.z],
            [sVec.x, sVec.y, sVec.z],
            padSeed++ * 3.7,
            0.84,
          );
          const sp = spray.getAttribute('position') as THREE.BufferAttribute;
          const sn = spray.getAttribute('normal') as THREE.BufferAttribute;
          const su = spray.getAttribute('uv') as THREE.BufferAttribute;
          const sm = spray.getAttribute('aPartMeta') as THREE.BufferAttribute;
          for (let i = 0; i < sp.count; i++) {
            positions.push(sp.getX(i), sp.getY(i), sp.getZ(i));
            normals.push(sn.getX(i), sn.getY(i), sn.getZ(i));
            uvs.push(su.getX(i), su.getY(i));
            metas.push(sm.getX(i), sm.getY(i), sm.getZ(i), sm.getW(i));
          }
          spray.dispose();
        }
      });

      const outPine = new THREE.BufferGeometry();
      outPine.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      outPine.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      outPine.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      outPine.setAttribute('aPartMeta', new THREE.Float32BufferAttribute(metas, 4));
      outPine.computeBoundingBox();
      outPine.computeBoundingSphere();
      props[pid] = outPine;
    } else {
      props[pid] = mergeGroupToCompoundGeometry(propClones[pid], {
        enableBannerWind: pid === 'mingWarBanner',
      });
    }
  }

  return {
    plaqueTexture,
    geometries: {
      mainPavilionPlinth,
      mainPavilionFrontStair,
      mainPavilionSuperstructure,
      bellDrumTower,
      tianwangHall,
      sideHall,
      hangingFlowerGate,
      citywallBayBase,
      citywallBayNorthParapet,
      citywallBaySouthParapet,
      citywallWalkwayRibs,
      bastionStairGate,
      stoneMoatBridge,
      props,
    },
    dispose(): void {
      mainPavilionPlinth.dispose();
      mainPavilionFrontStair.dispose();
      mainPavilionSuperstructure.dispose();
      bellDrumTower.dispose();
      tianwangHall.dispose();
      sideHall.dispose();
      hangingFlowerGate.dispose();
      citywallBayBase.dispose();
      citywallBayNorthParapet.dispose();
      citywallBaySouthParapet.dispose();
      citywallWalkwayRibs.dispose();
      bastionStairGate.dispose();
      stoneMoatBridge.dispose();
      for (const g of Object.values(props)) g.dispose();
    },
  };
}
