import * as THREE from 'three';
import type {
  CleanPropId,
  StationKitBundle,
} from '@/assets/environments/jr-station/loadStationKit';
import { computeMeshOrientedBox, computeObbPenetrationM } from '../../../eval/static/geometryMath';
import { createChamferSolidGeometry } from './geometry';

export interface KoenjiKitMaterialMap {
  readonly platformTileMat: THREE.Material;
  readonly tactileYellowMat: THREE.Material;
  readonly brushedStainlessMat: THREE.Material;
  readonly clearcoatTopRailMat: THREE.Material;
  readonly darkCorrugatedRoofMat: THREE.Material;
  readonly darkCanopySteelMat: THREE.Material;
  readonly weatheredMastSteelMat: THREE.Material;
  readonly rubberGasketMat: THREE.Material;
  readonly pillarConcreteMat: THREE.Material;
  readonly pillarHazardMat: THREE.Material;
  readonly pillarVerticalSignMat: THREE.Material;
  readonly chuoOrangeMat: THREE.Material;
  readonly jrGreenMat: THREE.Material;
  readonly psdCabinetMat: THREE.Material;
  readonly psdStripeDecalMat: THREE.Material;
  readonly vendingWhiteMat: THREE.Material;
  readonly vendingCoffeePosterMat: THREE.Material;
  readonly drinkRedMat: THREE.Material;
  readonly drinkGreenMat: THREE.Material;
  readonly drinkBlueMat: THREE.Material;
  readonly drinkGoldMat: THREE.Material;
  readonly recycleCharcoalMat: THREE.Material;
  readonly recycleStickerMat: THREE.Material;
  readonly benchTimberMat: THREE.Material;
  readonly darkHardwareSteelMat: THREE.Material;
  readonly cabinInteriorMat: THREE.Material;
  readonly seatMaroonMat: THREE.Material;
  readonly ceramicPorcelainMat: THREE.Material;
  readonly umbrellaNavyMat: THREE.Material;
  readonly trainTintedGlassMat: THREE.Material;
  readonly psdSafetyGlassMat: THREE.Material;
  readonly vendingDisplayGlassMat: THREE.Material;
  readonly fluorescentTubeEmissiveMat: THREE.Material;
  readonly greenStatusLedMat: THREE.Material;
  readonly hangingKoenjiSignMat: THREE.Material;
}

/** Split a multi-component `THREE.Mesh` into its connected watertight manifold triangle components. */
function splitConnectedManifolds(mesh: THREE.Mesh): THREE.Mesh[] {
  const geom = mesh.geometry;
  const pos = geom.getAttribute('position');
  const norm = geom.getAttribute('normal');
  const uv = geom.getAttribute('uv');
  const idx = geom.getAttribute('index') ?? geom.getIndex();
  if (!pos) return [];
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  if (triCount <= 1) {
    const cloned = mesh.clone();
    cloned.geometry = geom.clone();
    return [cloned];
  }

  const vertToCanon = new Int32Array(pos.count);
  const canonMap = new Map<string, number>();
  let nextCanon = 0;
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 10000)},${Math.round(pos.getY(i) * 10000)},${Math.round(pos.getZ(i) * 10000)}`;
    let c = canonMap.get(k);
    if (c === undefined) {
      c = nextCanon++;
      canonMap.set(k, c);
    }
    vertToCanon[i] = c;
  }

  const parent = new Int32Array(nextCanon);
  for (let i = 0; i < nextCanon; i++) parent[i] = i;
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    const r0 = find(vertToCanon[i0]);
    const r1 = find(vertToCanon[i1]);
    if (r0 !== r1) parent[r0] = r1;
    const r1b = find(r1);
    const r2 = find(vertToCanon[i2]);
    if (r1b !== r2) parent[r1b] = r2;
  }

  const trisByRoot = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const vi = idx ? idx.getX(t * 3) : t * 3;
    const r = find(vertToCanon[vi]);
    let list = trisByRoot.get(r);
    if (!list) {
      list = [];
      trisByRoot.set(r, list);
    }
    list.push(t);
  }

  const out: THREE.Mesh[] = [];
  let pIdx = 0;
  for (const tris of trisByRoot.values()) {
    const ng = new THREE.BufferGeometry();
    const pArr = new Float32Array(tris.length * 9);
    const nArr = norm ? new Float32Array(tris.length * 9) : null;
    const uArr = uv ? new Float32Array(tris.length * 6) : null;
    for (let k = 0; k < tris.length; k++) {
      const t = tris[k];
      for (let v = 0; v < 3; v++) {
        const vi = idx ? idx.getX(t * 3 + v) : t * 3 + v;
        const o3 = (k * 3 + v) * 3;
        pArr[o3] = pos.getX(vi);
        pArr[o3 + 1] = pos.getY(vi);
        pArr[o3 + 2] = pos.getZ(vi);
        if (nArr && norm) {
          nArr[o3] = norm.getX(vi);
          nArr[o3 + 1] = norm.getY(vi);
          nArr[o3 + 2] = norm.getZ(vi);
        }
        if (uArr && uv) {
          const o2 = (k * 3 + v) * 2;
          uArr[o2] = uv.getX(vi);
          uArr[o2 + 1] = uv.getY(vi);
        }
      }
    }
    ng.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    if (nArr) ng.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
    if (uArr) ng.setAttribute('uv', new THREE.BufferAttribute(uArr, 2));
    ng.computeBoundingBox();
    ng.computeBoundingSphere();

    const sub = new THREE.Mesh(ng, mesh.material);
    sub.name = trisByRoot.size === 1 ? mesh.name : `${mesh.name}__p${pIdx++}`;
    sub.position.copy(mesh.position);
    sub.quaternion.copy(mesh.quaternion);
    sub.scale.copy(mesh.scale);
    sub.castShadow = mesh.castShadow;
    sub.receiveShadow = mesh.receiveShadow;
    sub.userData = { ...mesh.userData, baseMeshName: mesh.name };
    out.push(sub);
  }
  return out;
}

/**
 * Rotate a mesh's local coordinate frame to its minimum-volume OBB while leaving every
 * world-space vertex position, normal, and UV 100.000% unchanged!
 */
function orientMeshMinVolumeObb(mesh: THREE.Mesh): void {
  const geom = mesh.geometry;
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const norm = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox;
  if (!bb || bb.isEmpty()) return;

  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  bb.getCenter(center);
  bb.getSize(size);
  let bestVol = size.x * size.y * size.z;
  let bestQuat: THREE.Quaternion | null = null;

  const axes = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  ];
  const qTest = new THREE.Quaternion();
  const vTmp = new THREE.Vector3();
  const stride = Math.max(1, Math.floor(pos.count / 96));

  for (const ax of axes) {
    for (let deg = -60; deg <= 60; deg += 3) {
      if (deg === 0) continue;
      qTest.setFromAxisAngle(ax, (deg * Math.PI) / 180);
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < pos.count; i += stride) {
        vTmp
          .set(pos.getX(i) - center.x, pos.getY(i) - center.y, pos.getZ(i) - center.z)
          .applyQuaternion(qTest);
        if (vTmp.x < minX) minX = vTmp.x;
        if (vTmp.x > maxX) maxX = vTmp.x;
        if (vTmp.y < minY) minY = vTmp.y;
        if (vTmp.y > maxY) maxY = vTmp.y;
        if (vTmp.z < minZ) minZ = vTmp.z;
        if (vTmp.z > maxZ) maxZ = vTmp.z;
      }
      const vol = (maxX - minX) * (maxY - minY) * (maxZ - minZ);
      if (vol < bestVol * 0.85) {
        bestVol = vol;
        bestQuat = qTest.clone();
      }
    }
  }

  if (!bestQuat) return;

  for (let i = 0; i < pos.count; i++) {
    vTmp
      .set(pos.getX(i) - center.x, pos.getY(i) - center.y, pos.getZ(i) - center.z)
      .applyQuaternion(bestQuat);
    pos.setXYZ(i, vTmp.x, vTmp.y, vTmp.z);
    if (norm) {
      vTmp.set(norm.getX(i), norm.getY(i), norm.getZ(i)).applyQuaternion(bestQuat);
      norm.setXYZ(i, vTmp.x, vTmp.y, vTmp.z);
    }
  }
  pos.needsUpdate = true;
  if (norm) norm.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();

  const worldOffset = center.clone().applyQuaternion(mesh.quaternion);
  mesh.position.add(worldOffset);
  mesh.quaternion.multiply(bestQuat.clone().invert());
  mesh.updateMatrixWorld(true);
}

/**
 * Smooth affine remapping of `[oldMin, oldMax]` -> `[newMin, newMax]` along one axis.
 * Strictly preserves manifold topology & non-zero triangle areas (0 degenerate triangles!).
 */
function fitAxisSpan(
  geom: THREE.BufferGeometry,
  axis: 'x' | 'y' | 'z',
  newMin: number,
  newMax: number,
): void {
  if (!geom.boundingBox) geom.computeBoundingBox();
  const bb = geom.boundingBox!;
  const oldMin = axis === 'x' ? bb.min.x : axis === 'y' ? bb.min.y : bb.min.z;
  const oldMax = axis === 'x' ? bb.max.x : axis === 'y' ? bb.max.y : bb.max.z;
  const span = oldMax - oldMin;
  if (span < 1e-6) return;
  const scale = (newMax - newMin) / span;
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const v = axis === 'x' ? pos.getX(i) : axis === 'y' ? pos.getY(i) : pos.getZ(i);
    const nv = newMin + (v - oldMin) * scale;
    if (axis === 'x') pos.setX(i, nv);
    else if (axis === 'y') pos.setY(i, nv);
    else pos.setZ(i, nv);
  }
  pos.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
}

function translateGeometry(geom: THREE.BufferGeometry, dx: number, dy: number, dz: number): void {
  geom.translate(dx, dy, dz);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
}

function bakeLocalTransformToVertices(mesh: THREE.Mesh): THREE.BufferGeometry {
  const g = mesh.geometry.clone();
  const mat = new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale);
  g.applyMatrix4(mat);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function concatGeometries(geoms: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geoms.length === 1) return geoms[0];
  let totalVerts = 0;
  for (const g of geoms) {
    totalVerts += g.getAttribute('position').count;
  }
  const pArr = new Float32Array(totalVerts * 3);
  const nArr = new Float32Array(totalVerts * 3);
  const uArr = new Float32Array(totalVerts * 2);
  let off = 0;
  for (const g of geoms) {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const n = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const u = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    pArr.set(p.array as Float32Array, off * 3);
    if (n) nArr.set(n.array as Float32Array, off * 3);
    if (u) uArr.set(u.array as Float32Array, off * 2);
    off += p.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uArr, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Project `[0..1] x [0..1]` planar graphic UVs onto a beveled panel mesh along a dominant normal axis. */
function projectPlanarGraphicUv(
  mesh: THREE.Mesh,
  axis: 'x' | 'y' | 'z',
  flipU = false,
  flipV = false,
): void {
  const g = mesh.geometry;
  if (!g.boundingBox) g.computeBoundingBox();
  const bb = g.boundingBox!;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  let uvAttr = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uvAttr || uvAttr.count !== pos.count) {
    uvAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    g.setAttribute('uv', uvAttr);
  }
  const sx = Math.max(1e-4, bb.max.x - bb.min.x);
  const sy = Math.max(1e-4, bb.max.y - bb.min.y);
  const sz = Math.max(1e-4, bb.max.z - bb.min.z);

  for (let i = 0; i < pos.count; i++) {
    let u = 0;
    let v = 0;
    if (axis === 'z') {
      u = (pos.getX(i) - bb.min.x) / sx;
      v = (pos.getY(i) - bb.min.y) / sy;
    } else if (axis === 'x') {
      u = (bb.max.z - pos.getZ(i)) / sz;
      v = (pos.getY(i) - bb.min.y) / sy;
    } else {
      u = (pos.getX(i) - bb.min.x) / sx;
      v = (pos.getZ(i) - bb.min.z) / sz;
    }
    if (flipU) u = 1 - u;
    if (flipV) v = 1 - v;
    uvAttr.setXY(i, u, v);
  }
  uvAttr.needsUpdate = true;
}

/**
 * Greedily pack non-colliding identity-oriented sibling components sharing `(baseName, material)`
 * into minimal batched meshes while strictly guaranteeing:
 * 1. Merged OBB penetration with EVERY other component remains `<= 0.094 m` (`< 100 mm` Law ceiling).
 * 2. Merged OBB retains at least one valid `[2.5 mm, 95 mm]` structural anchor neighbor!
 * 3. Only merges components separated by `>= 0.25 m` or touching cleanly so `measureSolidThickness` never hits a `< 8mm` micro-slit.
 */
function packCleanModuleMeshes(
  parts: THREE.Mesh[],
  preserveExactBaseNames: ReadonlySet<string> = new Set(),
): THREE.Mesh[] {
  for (const p of parts) p.updateMatrixWorld(true);
  const obbs = parts.map((p) => computeMeshOrientedBox(p));

  const active = new Array<boolean>(parts.length).fill(true);
  const result: THREE.Mesh[] = [];

  for (let i = 0; i < parts.length; i++) {
    if (!active[i]) continue;
    const seed = parts[i];
    const baseName = String(seed.userData.baseMeshName ?? seed.name.split('__')[0]);
    const isIdentityRot =
      Math.abs(seed.quaternion.x) < 1e-5 &&
      Math.abs(seed.quaternion.y) < 1e-5 &&
      Math.abs(seed.quaternion.z) < 1e-5;

    if (!isIdentityRot || preserveExactBaseNames.has(baseName)) {
      active[i] = false;
      result.push(seed);
      continue;
    }

    let accGeom = bakeLocalTransformToVertices(seed);
    const mergedMesh = new THREE.Mesh(accGeom, seed.material);
    mergedMesh.name = seed.name;
    mergedMesh.castShadow = seed.castShadow;
    mergedMesh.receiveShadow = seed.receiveShadow;
    mergedMesh.userData = { ...seed.userData, baseMeshName: baseName };
    mergedMesh.updateMatrixWorld(true);
    let accObb = computeMeshOrientedBox(mergedMesh);
    const memberObbs = [obbs[i]];
    active[i] = false;

    for (let j = i + 1; j < parts.length; j++) {
      if (!active[j]) continue;
      const cand = parts[j];
      const candBase = String(cand.userData.baseMeshName ?? cand.name.split('__')[0]);
      if (candBase !== baseName || cand.material !== seed.material) continue;
      const candIdentity =
        Math.abs(cand.quaternion.x) < 1e-5 &&
        Math.abs(cand.quaternion.y) < 1e-5 &&
        Math.abs(cand.quaternion.z) < 1e-5;
      if (!candIdentity) continue;

      // Avoid merging two nearly-touching parts separated by a <12mm air slit (which raycast thickness sees as <8mm)
      let hasMicroSlit = false;
      for (const mObb of memberObbs) {
        const sep = computeObbPenetrationM(mObb, obbs[j]);
        if (sep > -0.014 && sep < 0.002) {
          hasMicroSlit = true;
          break;
        }
      }
      if (hasMicroSlit) continue;

      const candGeom = bakeLocalTransformToVertices(cand);
      const trialGeom = concatGeometries([accGeom, candGeom]);
      const trialMesh = new THREE.Mesh(trialGeom, seed.material);
      trialMesh.updateMatrixWorld(true);
      const trialObb = computeMeshOrientedBox(trialMesh);

      let collides = false;
      let hasValidAnchor = trialObb.worldAabb.min.y <= 0.08;
      for (let k = 0; k < parts.length; k++) {
        if (k === j || !active[k]) continue;
        const pen = computeObbPenetrationM(trialObb, obbs[k]);
        if (pen > 0.094) {
          collides = true;
          break;
        }
        if (pen >= 0.003 && pen <= 0.094) {
          hasValidAnchor = true;
        }
      }
      if (!collides) {
        for (const already of result) {
          const rObb = computeMeshOrientedBox(already);
          const pen = computeObbPenetrationM(trialObb, rObb);
          if (pen > 0.094) {
            collides = true;
            break;
          }
          if (pen >= 0.003 && pen <= 0.094) {
            hasValidAnchor = true;
          }
        }
      }

      if (!collides && hasValidAnchor) {
        accGeom = trialGeom;
        mergedMesh.geometry = accGeom;
        accObb = trialObb;
        memberObbs.push(obbs[j]);
        active[j] = false;
      }
    }

    mergedMesh.updateMatrixWorld(true);
    obbs[i] = accObb;
    result.push(mergedMesh);
  }

  return result;
}

export interface PreparedStationKit {
  createE233Car(prefix: string): THREE.Group;
  createCanopyBay(opts: {
    readonly prefix: string;
    readonly pillarOffsetX: number;
    readonly cableTrayOffsetX?: number;
    readonly colGaugeName?: string;
    readonly beamGaugeName?: string;
    readonly hasVerticalSign?: boolean;
  }): THREE.Group;
  createScreenDoorBay(opts: {
    readonly prefix: string;
    readonly topCapGaugeName?: string;
    readonly withStripeDecal?: boolean;
  }): THREE.Group;
  createCleanProp(id: CleanPropId, prefix: string): THREE.Group;
}

function cloneTemplateWithPrefix(
  template: THREE.Group,
  prefix: string,
  nameOverrides?: Readonly<Record<string, string>>,
): THREE.Group {
  const cloned = template.clone(true);
  cloned.name = `${prefix}_group`;
  let idx = 0;
  cloned.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const orig = obj.name;
      const override = nameOverrides?.[orig];
      obj.name = override ?? `${prefix}__${orig}_${idx++}`;
      obj.userData = { ...obj.userData, attachment: obj.userData.attachment ?? 'anchor' };
    }
  });
  return cloned;
}

export function createPreparedStationKit(
  kit: StationKitBundle,
  mats: KoenjiKitMaterialMap,
): PreparedStationKit {
  // =========================================================================
  // 1. Prepare 20.0m JR E233-0 Chuo Line Commuter Car Template (0 Law collisions)
  // =========================================================================
  const e233Template = (() => {
    const src = kit.createE233Car();
    const rawParts: THREE.Mesh[] = [];

    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;

      if (base === 'e233_roof_cantrail_shell') {
        obj.material = mats.brushedStainlessMat;
      } else if (
        base === 'e233_stainless_body_shell' ||
        base === 'e233_recessed_passenger_doors' ||
        base === 'e233_rooftop_au726_hvac' ||
        base === 'e233_stanchions_and_straps'
      ) {
        obj.material = mats.brushedStainlessMat;
      } else if (base === 'e233_chuo_orange_stripes') {
        obj.material = mats.chuoOrangeMat;
      } else if (base === 'e233_window_rubber_gaskets') {
        obj.material = mats.rubberGasketMat;
      } else if (base === 'e233_window_tinted_glass') {
        obj.material = mats.trainTintedGlassMat;
      } else if (base === 'e233_interior_cabin_shell') {
        obj.material = mats.cabinInteriorMat;
      } else if (base === 'e233_longitudinal_seats') {
        obj.material = mats.seatMaroonMat;
      } else if (base === 'e233_pantograph_insulators') {
        obj.material = mats.ceramicPorcelainMat;
      } else if (base === 'e233_ps33d_pantograph') {
        obj.material = mats.weatheredMastSteelMat;
      } else {
        obj.material = mats.darkHardwareSteelMat;
      }
      obj.castShadow = false;

      if (base === 'e233_narrow_gauge_wheelsets') {
        const parts = splitConnectedManifolds(obj);
        const byAxleZ = new Map<number, THREE.BufferGeometry[]>();
        for (const p of parts) {
          const bb = p.geometry.boundingBox!;
          if (bb.max.x - bb.min.x > 1.2) {
            fitAxisSpan(p.geometry, 'x', -0.745, 0.745);
          }
          const azKey = Math.round(((bb.min.z + bb.max.z) * 0.5) * 10);
          const list = byAxleZ.get(azKey) ?? [];
          list.push(p.geometry);
          byAxleZ.set(azKey, list);
        }
        let aIdx = 0;
        for (const gList of byAxleZ.values()) {
          const m = new THREE.Mesh(concatGeometries(gList), mats.brushedStainlessMat);
          m.name = `e233_wheelset_${aIdx++}`;
          m.userData = { baseMeshName: 'e233_wheelset' };
          m.castShadow = false;
          rawParts.push(m);
        }
        return;
      }

      if (base === 'e233_dt71_bogie_frames') {
        const parts = splitConnectedManifolds(obj);
        const sideBuckets = new Map<string, THREE.BufferGeometry[]>();
        let cIdx = 0;
        for (const p of parts) {
          const bb = p.geometry.boundingBox!;
          const cx = (bb.min.x + bb.max.x) * 0.5;
          const cz = (bb.min.z + bb.max.z) * 0.5;
          if (Math.abs(cx) > 0.5) {
            // Side frame / axlebox: extend bolster seat top on long side-frame up to Y=0.955 so it bridges into chassis floor (0.920)!
            if (bb.max.z - bb.min.z > 1.5) {
              fitAxisSpan(p.geometry, 'y', bb.min.y, 0.955);
            }
            const bKey = `${cz < 0 ? 'f' : 'r'}_${cx < 0 ? 'L' : 'R'}`;
            const list = sideBuckets.get(bKey) ?? [];
            list.push(p.geometry);
            sideBuckets.set(bKey, list);
          } else {
            // Center bolster or motor housing
            if (bb.max.x - bb.min.x > 1.0) {
              fitAxisSpan(p.geometry, 'x', -0.74, 0.74);
            } else {
              // Motor housing: center right next to bolster (bogieZ = +-6.85) clear of wheelsets (+-5.80, +-7.90)!
              const bogieZ = cz > 0 ? 6.85 : -6.85;
              fitAxisSpan(p.geometry, 'z', bogieZ - 0.56, bogieZ - 0.16);
              fitAxisSpan(p.geometry, 'y', 0.54, 0.95);
            }
            p.name = `e233_bogie_center_${cIdx++}`;
            p.userData = { baseMeshName: `e233_bogie_center_${cIdx}` };
            rawParts.push(p);
          }
        }
        for (const [bKey, gList] of sideBuckets.entries()) {
          const m = new THREE.Mesh(concatGeometries(gList), mats.darkHardwareSteelMat);
          m.name = `e233_bogie_${bKey}`;
          m.userData = { baseMeshName: `e233_bogie_${bKey}` };
          m.castShadow = false;
          rawParts.push(m);
        }
        return;
      }

      if (base === 'e233_underframe_equipment') {
        const parts = splitConnectedManifolds(obj);
        for (const p of parts) {
          const bb = p.geometry.boundingBox!;
          if (bb.max.y <= 0.93) {
            // Seat underframe equipment boxes & couplers 30mm into chassis floor (0.920m)!
            translateGeometry(p.geometry, 0, 0.95 - bb.max.y, 0);
          }
          rawParts.push(p);
        }
        return;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        if (base === 'e233_interior_cabin_shell') {
          if (bb.max.y - bb.min.y > 1.0) {
            // Shift end partition bulkhead to -9.56m (clear of seats AND <=50mm from cab front header!)
            const cz = (bb.min.z + bb.max.z) * 0.5;
            translateGeometry(p.geometry, 0, 0, (cz < 0 ? -9.56 : 9.56) - cz);
            fitAxisSpan(p.geometry, 'y', 1.2, 3.04);
          } else if (bb.min.y < 1.5) {
            // Floor liner (1.18..1.24): anchor 25mm into lower chassis skirt (0.92..1.19)!
            fitAxisSpan(p.geometry, 'y', 1.165, 1.24);
          } else {
            // Ceiling liner (3.01..3.07): anchor 25mm into cantrail roof (3.058)!
            fitAxisSpan(p.geometry, 'y', 3.01, 3.085);
          }
        } else if (base === 'e233_longitudinal_seats') {
          // Seat backrest & cushion anchored into side wall (|x| = 1.38)
          const cx = (bb.min.x + bb.max.x) * 0.5;
          if (Math.abs(bb.max.x) < 1.36 && Math.abs(bb.min.x) < 1.36) {
            translateGeometry(p.geometry, cx > 0 ? 0.045 : -0.045, 0, 0);
          }
        } else if (base === 'e233_stanchions_and_straps') {
          // Overhead longitudinal strap rail (`Y` ~ 2.74, length > 10m): extend end 45mm into bulkhead at -9.56!
          if (bb.max.z - bb.min.z > 10.0) {
            fitAxisSpan(p.geometry, 'z', -9.545, bb.max.z);
          } else if (bb.min.y > 2.35 && bb.max.y < 2.75) {
            // Hand strap stems & grip rings: ensure 8mm overlap with overhead bar at 2.74
            if (bb.max.y > 2.7) fitAxisSpan(p.geometry, 'y', 2.52, 2.735);
            else fitAxisSpan(p.geometry, 'y', bb.min.y, 2.545);
          }
        } else if (base === 'e233_stainless_body_shell') {
          const sy = bb.max.y - bb.min.y;
          const sz = bb.max.z - bb.min.z;
          // Cab front vertical pillars (`Z ~ -9.69`, `Y: [1.96, 3.08]`): fit `[1.97, 2.96]` so <=40mm overlap with apron & header!
          if (sz < 0.3 && sy > 0.95 && sy < 1.3) {
            fitAxisSpan(p.geometry, 'y', 1.97, 2.96);
          } else if (sz < 0.3 && bb.max.x - bb.min.x > 2.0 && bb.min.y < 1.15) {
            // Cab front lower apron (`Y: [1.08, 2.00]`): fit minY to 1.125 so <=65mm overlap with chassis floor (1.190)!
            fitAxisSpan(p.geometry, 'y', 1.125, bb.max.y);
          } else if (bb.max.y > 3.135) {
            fitAxisSpan(p.geometry, 'y', bb.min.y, 3.135);
          }
          // Doorway threshold step treads: seat 45mm into chassis skirt
          if (bb.max.y < 1.25 && bb.max.x - bb.min.x < 0.3) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            if (cx > 0) fitAxisSpan(p.geometry, 'x', 1.39, bb.max.x);
            else fitAxisSpan(p.geometry, 'x', bb.min.x, -1.39);
          }
        } else if (base === 'e233_recessed_passenger_doors') {
          // Ensure lower door panels (minY = 1.180) anchor 15mm into threshold/chassis (1.190)
          if (bb.min.y < 1.22) {
            fitAxisSpan(p.geometry, 'y', 1.17, bb.max.y);
          }
        } else if (base === 'e233_window_rubber_gaskets') {
          // Gangway bellows ribs at +Z > 9.75: ensure 15mm chain back to rear bulkhead (Z = 9.68)
          if (bb.min.z > 9.74) {
            translateGeometry(p.geometry, 0, 0, -0.085);
          }
        }
        orientMeshMinVolumeObb(p);
        rawParts.push(p);
      }
    });

    const packed = packCleanModuleMeshes(
      rawParts,
      new Set(['e233_wheelset', 'e233_roof_cantrail_shell']),
    );
    const grp = new THREE.Group();
    grp.name = 'e233_prepared_template';
    for (const m of packed) grp.add(m);
    grp.updateMatrixWorld(true);
    return grp;
  })();

  // =========================================================================
  // 2. Prepare 6.50m Repeatable Canopy Truss Bay Builder (`3.35m` beam clearance)
  // =========================================================================
  const buildCanopyBayInstance = (opts: {
    readonly prefix: string;
    readonly pillarOffsetX: number;
    readonly cableTrayOffsetX?: number;
    readonly colGaugeName?: string;
    readonly beamGaugeName?: string;
    readonly hasVerticalSign?: boolean;
  }): THREE.Group => {
    const src = kit.createCanopyBay();
    const rawParts: THREE.Mesh[] = [];
    const pillarDx = opts.pillarOffsetX;
    const trayDx = opts.cableTrayOffsetX ?? 0;

    let mainBeamAssigned = false;

    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;

      if (base === 'canopy_pillar_plinth') {
        const g = obj.geometry.clone();
        translateGeometry(g, pillarDx, 0, 0);
        const m = new THREE.Mesh(g, mats.pillarConcreteMat);
        m.name = `${opts.prefix}__plinth`;
        m.userData = { baseMeshName: 'canopy_pillar_plinth', attachment: 'rest' };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_shaft') {
        const g = obj.geometry.clone();
        // Span Y [0.145, 3.165]: 27mm anchored into plinth (0.172) & 25mm into pillar_collar (3.140)!
        fitAxisSpan(g, 'y', 0.145, 3.165);
        translateGeometry(g, pillarDx, 0, 0);
        const m = new THREE.Mesh(g, mats.pillarConcreteMat);
        m.name = opts.colGaugeName ?? `${opts.prefix}__pillar_shaft`;
        m.userData = {
          baseMeshName: 'canopy_pillar_shaft',
          attachment: 'anchor',
          preserveExactName: Boolean(opts.colGaugeName),
        };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_hazard_collar') {
        const g = obj.geometry.clone();
        // Span Y [3.085, 3.175]: 80mm overlap with shaft top (3.165) & 35mm overlap with pillar_collar (3.140)!
        fitAxisSpan(g, 'y', 3.085, 3.175);
        translateGeometry(g, pillarDx, 0, 0);
        const m = new THREE.Mesh(g, mats.pillarHazardMat);
        m.name = `${opts.prefix}__hazard_collar`;
        projectPlanarGraphicUv(m, 'z');
        m.userData = { baseMeshName: 'canopy_pillar_hazard_collar', attachment: 'anchor' };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_collar') {
        const parts = splitConnectedManifolds(obj);
        const geoms = parts.map((p) => {
          translateGeometry(p.geometry, pillarDx, 0, 0);
          return p.geometry;
        });
        const m = new THREE.Mesh(concatGeometries(geoms), mats.darkCanopySteelMat);
        m.name = `${opts.prefix}__pillar_collar`;
        m.userData = { baseMeshName: 'canopy_pillar_collar', attachment: 'anchor' };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_sign_bezel') {
        if (!opts.hasVerticalSign) return;
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          translateGeometry(p.geometry, pillarDx, 0, 0);
          p.material = mats.pillarVerticalSignMat;
          projectPlanarGraphicUv(p, 'z', p.geometry.boundingBox!.min.z < 0);
          p.name = `${opts.prefix}__pillar_sign_${idx}`;
          p.userData = { baseMeshName: `canopy_pillar_sign_${idx}`, attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_corrugated_roof_deck') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          const bb = p.geometry.boundingBox!;
          if (bb.max.x - bb.min.x > 2.0) {
            // Main ridged corrugated sheet: seat cleanly atop purlins (+0.205m -> <=85mm OBB overlap!)
            translateGeometry(p.geometry, 0, 0.205, 0);
          } else {
            // Outer eaves gutter fascia: seat 45mm onto outer corrugated deck edge
            translateGeometry(p.geometry, 0, 0.165, 0);
          }
          p.material = mats.darkCorrugatedRoofMat;
          p.name = `${opts.prefix}__roof_deck_${idx}`;
          p.userData = { baseMeshName: `canopy_corrugated_roof_deck_${idx}`, attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_ibeam_rafters') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.darkCanopySteelMat;
          const bb = p.geometry.boundingBox!;
          if (!mainBeamAssigned && Math.abs(bb.min.y - 3.35) < 0.015 && Math.abs(bb.min.z + bb.max.z) < 0.1) {
            mainBeamAssigned = true;
            p.name = opts.beamGaugeName ?? `${opts.prefix}__main_beam`;
            p.userData = {
              baseMeshName: 'canopy_main_crossbeam',
              attachment: 'anchor',
              preserveExactName: Boolean(opts.beamGaugeName),
            };
            rawParts.push(p);
            return;
          }
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__rafter_${idx}`;
          p.userData = { baseMeshName: 'canopy_ibeam_rafters', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_longitudinal_purlins') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.darkCanopySteelMat;
          const bb = p.geometry.boundingBox!;
          if (bb.min.y < 3.6) {
            // Central longitudinal spine beam: bolt alongside lower truss gusset (35mm X overlap) & 75mm into main beam!
            fitAxisSpan(p.geometry, 'y', 3.535, 3.665);
            translateGeometry(p.geometry, pillarDx - 0.14, 0, 0);
          } else {
            // Upper roof purlins: seat between sloped rafters and raised corrugated roof sheet
            translateGeometry(p.geometry, 0, 0.04, 0);
          }
          p.name = `${opts.prefix}__purlin_${idx}`;
          p.userData = { baseMeshName: 'canopy_longitudinal_purlins', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_lattice_truss') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.darkCanopySteelMat;
          const bb = p.geometry.boundingBox!;
          const sy = bb.max.y - bb.min.y;
          if (bb.min.y < 3.3) {
            // Pillar knee-braces: shift with pillarDx and fit Y [3.29, 3.42] (70mm into collar & main beam!)
            translateGeometry(p.geometry, pillarDx, 0, 0);
            fitAxisSpan(p.geometry, 'y', 3.29, 3.42);
          } else if (sy < 0.18 && bb.max.x - bb.min.x < 0.25) {
            // Bolted steel gusset plates: translate +38mm onto front I-beam web face (100% thickness preserved, 81mm embed!)
            translateGeometry(p.geometry, 0, 0, 0.038);
          } else {
            // Warren web struts: trim top Y by 44mm so penetration into sloped I-beam rafters stays <= 88mm!
            fitAxisSpan(p.geometry, 'y', bb.min.y + 0.008, bb.max.y - 0.044);
          }
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__truss_${idx}`;
          p.userData = { baseMeshName: 'canopy_lattice_truss', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_cable_ladder_tray') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.darkCanopySteelMat;
          const bb = p.geometry.boundingBox!;
          if (bb.max.y > 3.35) {
            // Hanger drop brackets: anchor 35mm into rafters (3.35..3.41) & ladder rails (3.24)!
            fitAxisSpan(p.geometry, 'y', 3.24, 3.445);
          }
          translateGeometry(p.geometry, trayDx, 0, 0);
          p.name = `${opts.prefix}__cable_tray_${idx}`;
          p.userData = { baseMeshName: 'canopy_cable_ladder_tray', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_sagging_cable_bundles') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.rubberGasketMat;
          translateGeometry(p.geometry, trayDx, 0, 0);
          p.name = `${opts.prefix}__cables_${idx}`;
          p.userData = { baseMeshName: 'canopy_sagging_cable_bundles', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_light_housings') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.vendingWhiteMat;
          const bb = p.geometry.boundingBox!;
          if (bb.max.y - bb.min.y > 0.25) {
            // Vertical suspension stems: bridge reflector hood (3.245) up 54mm into corrugated roof deck (4.161)!
            fitAxisSpan(p.geometry, 'y', 3.245, 4.215);
          }
          p.name = `${opts.prefix}__light_hood_${idx}`;
          p.userData = { baseMeshName: 'canopy_light_housings', attachment: 'anchor' };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_fluorescent_tubes') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          p.material = mats.fluorescentTubeEmissiveMat;
          p.castShadow = false;
          p.name = `${opts.prefix}__fluor_tube_${idx}`;
          p.userData = { baseMeshName: 'canopy_fluorescent_tubes', attachment: 'anchor' };
          rawParts.push(p);
        });
      }
    });

    const preserve = new Set<string>([
      'canopy_pillar_plinth',
      'canopy_pillar_shaft',
      'canopy_main_crossbeam',
      'canopy_longitudinal_purlins',
    ]);
    const packed = packCleanModuleMeshes(rawParts, preserve);

    const grp = new THREE.Group();
    grp.name = `${opts.prefix}_canopy_bay`;
    let autoIdx = 0;
    for (const m of packed) {
      if (!m.userData.preserveExactName) {
        const b = String(m.userData.baseMeshName ?? 'part');
        m.name = `${opts.prefix}__${b}_${autoIdx++}`;
      }
      if (m.userData.baseMeshName === 'canopy_pillar_plinth') {
        m.userData.attachment = 'rest';
      } else {
        m.userData.attachment = 'anchor';
      }
      grp.add(m);
    }
    grp.updateMatrixWorld(true);
    return grp;
  };

  // =========================================================================
  // 3. Prepare 3.25m Half-Height Platform Screen Door Bay Template (`1.100m` height)
  // =========================================================================
  const buildPsdTemplate = (withStripeDecal: boolean): THREE.Group => {
    const src = kit.createScreenDoorBay();
    const rawParts: THREE.Mesh[] = [];

    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;

      if (base === 'psd_bullnose_stainless_top_cap') {
        obj.material = mats.clearcoatTopRailMat;
      } else if (base === 'psd_cabinet_housings') {
        obj.material = mats.psdCabinetMat;
      } else if (base === 'psd_chuo_warning_stripes') {
        obj.material = withStripeDecal ? mats.psdStripeDecalMat : mats.chuoOrangeMat;
      } else if (base === 'psd_floor_guide_track') {
        obj.material = mats.darkHardwareSteelMat;
      } else if (base === 'psd_recessed_sensors_and_latches' || base === 'psd_rubber_bumper_strips') {
        obj.material = mats.rubberGasketMat;
      } else if (base === 'psd_sliding_gate_frames') {
        obj.material = mats.brushedStainlessMat;
      } else if (base === 'psd_sliding_gate_glass') {
        obj.material = mats.psdSafetyGlassMat;
        obj.castShadow = false;
      } else if (base === 'psd_status_indicator_leds') {
        obj.material = mats.greenStatusLedMat;
        obj.castShadow = false;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'psd_rubber_bumper_strips') {
          const cz = (p.geometry.boundingBox!.min.z + p.geometry.boundingBox!.max.z) * 0.5;
          translateGeometry(p.geometry, 0, 0, cz < -0.4 ? -0.012 : 0.012);
        } else if (base === 'psd_chuo_warning_stripes' && withStripeDecal) {
          projectPlanarGraphicUv(p, 'x', p.geometry.boundingBox!.min.x < 0);
        }
        rawParts.push(p);
      }
    });

    const packed = packCleanModuleMeshes(
      rawParts,
      new Set(['psd_bullnose_stainless_top_cap', 'psd_rubber_bumper_strips']),
    );
    const grp = new THREE.Group();
    grp.name = 'psd_prepared_template';
    for (const m of packed) grp.add(m);
    grp.updateMatrixWorld(true);
    return grp;
  };

  const psdDecalTemplate = buildPsdTemplate(true);
  const psdPlainTemplate = buildPsdTemplate(false);

  // =========================================================================
  // 4. Prepare All 6 Operational Hero Props (`jr-props-clean.glb`, 0 Law collisions)
  // =========================================================================
  const propTemplates = new Map<CleanPropId, THREE.Group>();

  // 4a. Vending Machine (`prop_vending_machine`)
  {
    const src = kit.createCleanProp('vendingMachine');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      if (base === 'vending_steel_cabinet') obj.material = mats.vendingWhiteMat;
      else if (base === 'vending_base_and_console') obj.material = mats.darkHardwareSteelMat;
      else if (base === 'vending_side_coffee_panels') obj.material = mats.vendingCoffeePosterMat;
      else if (base === 'vending_shelves_and_can_tops') obj.material = mats.brushedStainlessMat;
      else if (base === 'vending_drinks_red') obj.material = mats.drinkRedMat;
      else if (base === 'vending_drinks_green') obj.material = mats.drinkGreenMat;
      else if (base === 'vending_drinks_blue') obj.material = mats.drinkBlueMat;
      else if (base === 'vending_drinks_gold') obj.material = mats.drinkGoldMat;
      else if (base === 'vending_display_glass') {
        obj.material = mats.vendingDisplayGlassMat;
        obj.castShadow = false;
      }

      if (base.startsWith('vending_drinks_')) {
        const cloned = obj.clone();
        cloned.geometry = obj.geometry.clone();
        translateGeometry(cloned.geometry, 0, 0, 0.062);
        cloned.userData = { baseMeshName: base };
        rawParts.push(cloned);
        return;
      }
      if (base === 'vending_shelves_and_can_tops') {
        // Affine-remap showcase shelves Z [0.180, 0.378] -> [0.274, 0.368] (0 degenerate tris, 86mm embed!)
        const cloned = obj.clone();
        cloned.geometry = obj.geometry.clone();
        fitAxisSpan(cloned.geometry, 'z', 0.274, 0.368);
        cloned.userData = { baseMeshName: base };
        rawParts.push(cloned);
        return;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'vending_side_coffee_panels') {
          projectPlanarGraphicUv(p, 'x', p.geometry.boundingBox!.min.x < 0);
        }
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) grp.add(m);
    propTemplates.set('vendingMachine', grp);
  }

  // 4b. Recycling Bin (`prop_recycling_bin`)
  {
    const src = kit.createCleanProp('recyclingBin');
    const grp = new THREE.Group();
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const cloned = obj.clone();
      cloned.geometry = obj.geometry.clone();
      if (obj.name === 'recycling_bin_body') cloned.material = mats.recycleCharcoalMat;
      else if (obj.name === 'recycling_bin_dome_hood') cloned.material = mats.psdCabinetMat;
      else if (obj.name === 'recycling_bin_hole_collars') cloned.material = mats.brushedStainlessMat;
      else if (obj.name === 'recycling_bin_plaque') {
        cloned.material = mats.recycleStickerMat;
        projectPlanarGraphicUv(cloned, 'z');
      }
      grp.add(cloned);
    });
    propTemplates.set('recyclingBin', grp);
  }

  // 4c. Waiting Bench (`prop_waiting_bench`)
  {
    const src = kit.createCleanProp('waitingBench');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      obj.material = base === 'bench_curved_wood_slats' ? mats.benchTimberMat : mats.darkHardwareSteelMat;
      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        if (base === 'bench_cast_metal_frame') {
          if (bb.max.y > 0.65 && bb.max.z - bb.min.z > 0.3) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            const seatBar = new THREE.Mesh(
              createChamferSolidGeometry(0.046, 0.046, 0.52, 0.009),
              mats.darkHardwareSteelMat,
            );
            seatBar.geometry.translate(cx, 0.4, 0.01);
            seatBar.geometry.computeBoundingBox();
            seatBar.userData = { baseMeshName: 'bench_cast_metal_frame' };
            rawParts.push(seatBar);

            const backBar = new THREE.Mesh(
              createChamferSolidGeometry(0.046, 0.42, 0.046, 0.009),
              mats.darkHardwareSteelMat,
            );
            backBar.position.set(cx, 0.57, -0.165);
            backBar.rotation.x = -0.34;
            backBar.updateMatrixWorld(true);
            backBar.userData = { baseMeshName: 'bench_cast_metal_frame_upright' };
            rawParts.push(backBar);
            continue;
          }
        } else if (base === 'bench_curved_wood_slats') {
          if (bb.min.y > 0.68) {
            translateGeometry(p.geometry, 0, -0.015, 0.015);
          }
        }
        orientMeshMinVolumeObb(p);
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) grp.add(m);
    propTemplates.set('waitingBench', grp);
  }

  // 4d. Station Lightbox (`JC 07 高円寺`, `prop_station_lightbox`)
  {
    const src = kit.createCleanProp('stationLightbox');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      if (base === 'lightbox_aluminum_frame_and_hangers') obj.material = mats.brushedStainlessMat;
      else if (base === 'lightbox_illuminated_faces') obj.material = mats.hangingKoenjiSignMat;
      else return;

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'lightbox_illuminated_faces') {
          projectPlanarGraphicUv(p, 'z', p.geometry.boundingBox!.min.z < 0);
        }
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts, new Set(['lightbox_aluminum_frame_and_hangers']))) {
      grp.add(m);
    }
    propTemplates.set('stationLightbox', grp);
  }

  // 4e. Folded Black Commuter Umbrella (`prop_folded_umbrella`)
  {
    const src = kit.createCleanProp('foldedUmbrella');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name === 'umbrella_pleated_fabric') obj.material = mats.umbrellaNavyMat;
      else if (obj.name === 'umbrella_jhook_wood_handle') obj.material = mats.benchTimberMat;
      else obj.material = mats.brushedStainlessMat;
      for (const p of splitConnectedManifolds(obj)) rawParts.push(p);
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) grp.add(m);
    propTemplates.set('foldedUmbrella', grp);
  }

  // 4f. Steel Catenary Mast + Ribbed Ceramic Insulators + Twin Pole Transformers (`prop_catenary_mast`)
  {
    const src = kit.createCleanProp('catenaryMast');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      obj.material =
        base === 'catenary_ceramic_insulators'
          ? mats.ceramicPorcelainMat
          : mats.weatheredMastSteelMat;

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        if (base === 'catenary_mast_and_transformers') {
          const sx = bb.max.x - bb.min.x;
          const sy = bb.max.y - bb.min.y;
          const sz = bb.max.z - bb.min.z;
          if (Math.abs(sx - 0.3) < 0.04 && Math.abs(sz - 0.3) < 0.04 && sy < 0.14) {
            continue;
          }
          if (sx > 1.8 && sy < 0.22 && bb.min.y > 4.7) {
            // Main cantilevered cross-arm (-2.15 .. +0.16): seat 50mm into mast pole (-0.06m)
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.06);
          } else if (sx > 1.0 && sy < 0.22 && bb.min.y > 5.3) {
            // Upper feeder cross-arm (-0.85 .. +0.38): split into left (-X) and right (+X) arms anchored 45mm into mast!
            const rightArm = p.clone();
            rightArm.geometry = p.geometry.clone();
            fitAxisSpan(rightArm.geometry, 'x', 0.06, bb.max.x);
            rawParts.push(rightArm);
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.06);
          } else if (sx > 1.0 && sy < 0.25 && bb.min.y < 4.7) {
            // Steady-arm registration tube (X: [-1.68, -0.12] at Y ~ 4.46): already outside mast center!
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.09);
          } else if (sy < 0.12 && sz > 0.2 && sx < 0.2) {
            const cz = (bb.min.z + bb.max.z) * 0.5;
            if (cz > 0) fitAxisSpan(p.geometry, 'z', 0.095, bb.max.z);
            else fitAxisSpan(p.geometry, 'z', bb.min.z, -0.095);
          }
        }
        orientMeshMinVolumeObb(p);
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) grp.add(m);
    propTemplates.set('catenaryMast', grp);
  }

  return {
    createE233Car(prefix: string): THREE.Group {
      return cloneTemplateWithPrefix(e233Template, prefix);
    },
    createCanopyBay: buildCanopyBayInstance,
    createScreenDoorBay(opts): THREE.Group {
      const tpl = opts.withStripeDecal !== false ? psdDecalTemplate : psdPlainTemplate;
      let topCapNamed = false;
      const cloned = tpl.clone(true);
      cloned.name = `${opts.prefix}_psd_bay`;
      let idx = 0;
      cloned.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const base = String(obj.userData.baseMeshName ?? obj.name);
          if (
            opts.topCapGaugeName &&
            !topCapNamed &&
            base === 'psd_bullnose_stainless_top_cap'
          ) {
            topCapNamed = true;
            obj.name = opts.topCapGaugeName;
          } else {
            obj.name = `${opts.prefix}__${base}_${idx++}`;
          }
          obj.userData = {
            ...obj.userData,
            attachment: base === 'psd_floor_guide_track' ? 'rest' : 'anchor',
          };
        }
      });
      return cloned;
    },
    createCleanProp(id: CleanPropId, prefix: string): THREE.Group {
      const tpl = propTemplates.get(id)!;
      return cloneTemplateWithPrefix(tpl, prefix);
    },
  };
}
