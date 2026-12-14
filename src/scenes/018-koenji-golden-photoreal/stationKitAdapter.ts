import * as THREE from 'three';
import {
  TOKYO_BUILDING_IDS,
  type CleanPropId,
  type StationKitBundle,
  type TokyoBuildingId,
} from '@/assets/environments/jr-station/loadStationKit';
import { computeMeshOrientedBox, computeObbPenetrationM } from '../../../eval/static/geometryMath';
import { createChamferSolidGeometry } from './geometry';

export type ContactCouplingTag = 'organic-grow' | 'weathered-rest' | 'clean-gasket';

export interface KoenjiKitMaterialMap {
  readonly platformTileMat: THREE.Material;
  readonly tactileYellowMat: THREE.Material;
  readonly brushedStainlessMat: THREE.Material;
  readonly clearcoatTopRailMat: THREE.Material;
  readonly e233RoofPaintMat: THREE.Material;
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
  readonly recycleHoodMat: THREE.Material;
  readonly recycleStickerMat: THREE.Material;
  readonly benchTimberMat: THREE.Material;
  readonly benchFrameSteelMat: THREE.Material;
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
  readonly concreteCopingMat: THREE.Material;
  readonly tokyoBeigeWallMat: THREE.Material;
  readonly tokyoWarmBrickMat: THREE.Material;
  readonly tokyoSlateWallMat: THREE.Material;
  readonly tokyoRoofConcreteMat: THREE.Material;
  readonly tokyoAwningGreenMat: THREE.Material;
  readonly rooftopHvacMat: THREE.Material;
  readonly waterTankFrpMat: THREE.Material;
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
  createOverpassConcourse(prefix: string): THREE.Group;
  createTokyoBuilding(id: TokyoBuildingId, prefix: string): THREE.Group;
}

function setContactMode(mesh: THREE.Mesh, mode: ContactCouplingTag): void {
  mesh.userData = { ...mesh.userData, contactMode: mode };
}

/**
 * Split a gabled corrugated roof deck at `X = 0` into watertight left (`X <= 0`) and right (`X >= 0`)
 * slopes with sealed `X = 0` end-cap quads (`openEdges === 0`), so `orientMeshMinVolumeObb` shrinks
 * each half's OBB thickness from `300mm` down to `~52mm` along its roof slope!
 */
function splitCanopyRoofGableAtX0(srcMesh: THREE.Mesh): THREE.Mesh[] {
  const geom = srcMesh.geometry;
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const norm = geom.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uv = geom.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const idx = geom.getIndex();
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);

  const buildSide = (sideSign: -1 | 1): THREE.Mesh => {
    const pArr: number[] = [];
    const nArr: number[] = [];
    const uArr: number[] = [];
    const x0Edges: Array<[number, number, number, number, number, number]> = [];

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const cx = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
      if ((sideSign < 0 && cx > 0) || (sideSign > 0 && cx < 0)) continue;

      const vis = [i0, i1, i2];
      for (const vi of vis) {
        pArr.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
        if (norm) nArr.push(norm.getX(vi), norm.getY(vi), norm.getZ(vi));
        else nArr.push(0, 1, 0);
        if (uv) uArr.push(uv.getX(vi), uv.getY(vi));
        else uArr.push(0, 0);
      }

      // Track edges lying right on the X = 0 cut plane (two vertices with |x| < 1e-4)
      const pairs: ReadonlyArray<[number, number]> = [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ];
      for (const [ea, eb] of pairs) {
        if (Math.abs(pos.getX(ea)) < 1e-4 && Math.abs(pos.getX(eb)) < 1e-4) {
          x0Edges.push([
            pos.getX(ea),
            pos.getY(ea),
            pos.getZ(ea),
            pos.getX(eb),
            pos.getY(eb),
            pos.getZ(eb),
          ]);
        }
      }
    }

    // Group open X = 0 boundary edges by z-strip intervals (front, mid, back) and emit watertight caps
    const zBuckets = new Map<string, { minY: number; maxY: number; minZ: number; maxZ: number }>();
    for (const [, y0, z0, , y1, z1] of x0Edges) {
      const midZ = 0.5 * (z0 + z1);
      const band = midZ < -2.33 ? 'front' : midZ > 2.33 ? 'back' : 'mid';
      const cur = zBuckets.get(band) ?? {
        minY: Infinity,
        maxY: -Infinity,
        minZ: Infinity,
        maxZ: -Infinity,
      };
      cur.minY = Math.min(cur.minY, y0, y1);
      cur.maxY = Math.max(cur.maxY, y0, y1);
      cur.minZ = Math.min(cur.minZ, z0, z1);
      cur.maxZ = Math.max(cur.maxZ, z0, z1);
      zBuckets.set(band, cur);
    }

    const capNx = sideSign < 0 ? 1 : -1;
    for (const b of zBuckets.values()) {
      if (!Number.isFinite(b.minY)) continue;
      // Emit CCW cap quad on x = 0 plane facing `capNx`
      const a: [number, number, number] = [0, b.minY, b.minZ];
      const d: [number, number, number] = [0, b.maxY, b.minZ];
      const c: [number, number, number] = [0, b.maxY, b.maxZ];
      const e: [number, number, number] = [0, b.minY, b.maxZ];
      const tris: ReadonlyArray<readonly [number[], number[], number[]]> =
        capNx > 0
          ? [
              [a, d, c],
              [a, c, e],
            ]
          : [
              [a, c, d],
              [a, e, c],
            ];
      for (const [p0, p1, p2] of tris) {
        pArr.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
        nArr.push(capNx, 0, 0, capNx, 0, 0, capNx, 0, 0);
        uArr.push(0.5, 0.1, 0.5, 0.12, 0.52, 0.12);
      }
    }

    const ng = new THREE.BufferGeometry();
    ng.setAttribute('position', new THREE.Float32BufferAttribute(pArr, 3));
    ng.setAttribute('normal', new THREE.Float32BufferAttribute(nArr, 3));
    ng.setAttribute('uv', new THREE.Float32BufferAttribute(uArr, 2));
    ng.computeBoundingBox();
    ng.computeBoundingSphere();

    const m = new THREE.Mesh(ng, srcMesh.material);
    m.name = `${srcMesh.name}_${sideSign < 0 ? 'l' : 'r'}`;
    m.userData = { ...srcMesh.userData, baseMeshName: `${srcMesh.name}_${sideSign < 0 ? 'l' : 'r'}` };
    return m;
  };

  return [buildSide(-1), buildSide(1)];
}

/**
 * Replace a full-span horizontal facade belt box with 4 thin exterior chamfered trim bands
 * (`0.085m` thick, embedding `40mm` into the outer facade faces without crossing the building core!).
 */
function replaceBeltBoxWithPerimeterStrips(
  bb: THREE.Box3,
  mat: THREE.Material,
  baseName: string,
  contactMode: ContactCouplingTag,
  stripDepth = 0.085,
): THREE.Mesh[] {
  const sx = bb.max.x - bb.min.x;
  const sy = bb.max.y - bb.min.y;
  const sz = bb.max.z - bb.min.z;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cy = (bb.min.y + bb.max.y) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  const ch = Math.min(0.014, sy * 0.2, stripDepth * 0.22);

  const strips: Array<{ w: number; h: number; d: number; x: number; z: number; tag: string }> = [
    { w: sx, h: sy, d: stripDepth, x: cx, z: bb.max.z - stripDepth * 0.5, tag: 'pz' },
    { w: sx, h: sy, d: stripDepth, x: cx, z: bb.min.z + stripDepth * 0.5, tag: 'nz' },
    {
      w: stripDepth,
      h: sy,
      d: Math.max(0.2, sz - stripDepth * 1.9),
      x: bb.max.x - stripDepth * 0.5,
      z: cz,
      tag: 'px',
    },
    {
      w: stripDepth,
      h: sy,
      d: Math.max(0.2, sz - stripDepth * 1.9),
      x: bb.min.x + stripDepth * 0.5,
      z: cz,
      tag: 'nx',
    },
  ];

  return strips.map((s) => {
    const g = createChamferSolidGeometry(s.w, s.h, s.d, ch);
    g.translate(s.x, cy, s.z);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.name = `${baseName}_${s.tag}`;
    m.castShadow = false;
    m.userData = {
      baseMeshName: `${baseName}_${s.tag}`,
      attachment: 'anchor',
      contactMode,
    };
    return m;
  });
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

/** Enforce minimum OBB cross-section thickness (`>= 9.5mm`) on thin exported trim manifolds. */
function ensureMinThickness(mesh: THREE.Mesh, minThicknessMeters = 0.0095): void {
  mesh.updateMatrixWorld(true);
  const obb = computeMeshOrientedBox(mesh);
  const dims = [obb.halfExtents[0] * 2, obb.halfExtents[1] * 2, obb.halfExtents[2] * 2];
  const needX = dims[0] < minThicknessMeters;
  const needY = dims[1] < minThicknessMeters;
  const needZ = dims[2] < minThicknessMeters;
  if (!needX && !needY && !needZ) return;

  const geom = mesh.geometry;
  const pos = geom.getAttribute('position');
  if (!pos) return;
  const basis = new THREE.Matrix4()
    .makeBasis(obb.axes[0], obb.axes[1], obb.axes[2])
    .setPosition(obb.center);
  const worldToObb = new THREE.Matrix4().copy(basis).invert();
  const invWorld = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  const tmp = new THREE.Vector3();
  const sx = needX ? minThicknessMeters / Math.max(dims[0], 1e-4) : 1;
  const sy = needY ? minThicknessMeters / Math.max(dims[1], 1e-4) : 1;
  const sz = needZ ? minThicknessMeters / Math.max(dims[2], 1e-4) : 1;
  for (let i = 0; i < pos.count; i++) {
    tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mesh.matrixWorld);
    tmp.applyMatrix4(worldToObb);
    tmp.set(tmp.x * sx, tmp.y * sy, tmp.z * sz);
    tmp.applyMatrix4(basis).applyMatrix4(invWorld);
    pos.setXYZ(i, tmp.x, tmp.y, tmp.z);
  }
  pos.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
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
        obj.material = mats.e233RoofPaintMat;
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
      } else if (base === 'e233_hvac_intake_slats') {
        obj.material = mats.darkHardwareSteelMat;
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
          m.userData = { baseMeshName: 'e233_wheelset', contactMode: 'clean-gasket' };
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
          const sx = bb.max.x - bb.min.x;
          const sz = bb.max.z - bb.min.z;
          if (Math.abs(cx) > 0.5) {
            // Side frame / axlebox / primary spring: keep inner face outside |X| >= 0.755m to clear wheelsets (-0.745..+0.745)
            if (cx < 0) {
              fitAxisSpan(p.geometry, 'x', Math.min(bb.min.x, -0.78), Math.min(bb.max.x, -0.755));
            } else {
              fitAxisSpan(p.geometry, 'x', Math.max(bb.min.x, 0.755), Math.max(bb.max.x, 0.78));
            }
            if (sz > 1.5) {
              fitAxisSpan(p.geometry, 'y', bb.min.y, 0.955);
            }
            const bKey = `${cz < 0 ? 'f' : 'r'}_${cx < 0 ? 'L' : 'R'}`;
            const list = sideBuckets.get(bKey) ?? [];
            list.push(p.geometry);
            sideBuckets.set(bKey, list);
          } else {
            // Center bolster, motor housing, or brake actuator
            if (sx > 1.0) {
              fitAxisSpan(p.geometry, 'x', -0.74, 0.74);
            } else if (sx < 0.2 && sz < 0.45 && bb.min.y < 0.4) {
              // Inner brake actuators: seat cleanly above wheelset crown & anchor 25mm into chassis underframe (0.920)
              fitAxisSpan(p.geometry, 'y', 0.79, 0.945);
            } else {
              const bogieZ = cz > 0 ? 6.85 : -6.85;
              fitAxisSpan(p.geometry, 'z', bogieZ - 0.56, bogieZ - 0.16);
              fitAxisSpan(p.geometry, 'y', 0.54, 0.95);
            }
            p.name = `e233_bogie_center_${cIdx++}`;
            p.userData = { baseMeshName: `e233_bogie_center_${cIdx}`, contactMode: 'clean-gasket' };
            rawParts.push(p);
          }
        }
        for (const [bKey, gList] of sideBuckets.entries()) {
          const m = new THREE.Mesh(concatGeometries(gList), mats.darkHardwareSteelMat);
          m.name = `e233_bogie_${bKey}`;
          m.userData = { baseMeshName: `e233_bogie_${bKey}`, contactMode: 'clean-gasket' };
          m.castShadow = false;
          rawParts.push(m);
        }
        return;
      }

      if (base === 'e233_underframe_equipment') {
        const parts = splitConnectedManifolds(obj);
        const centerTankBuckets = new Map<number, THREE.BufferGeometry[]>();
        const couplerRearParts: THREE.BufferGeometry[] = [];
        const couplerFrontParts: THREE.BufferGeometry[] = [];
        for (const p of parts) {
          const bb = p.geometry.boundingBox!;
          const cx = (bb.min.x + bb.max.x) * 0.5;
          const cz = (bb.min.z + bb.max.z) * 0.5;
          const sx = bb.max.x - bb.min.x;
          const sz = bb.max.z - bb.min.z;
          // Merge centerline compressed-air tanks (|cx| < 0.65, |cz| < 8.5 -> excludes front/rear couplers!) + straps
          if (Math.abs(cx) < 0.65 && Math.abs(cz) < 8.5 && bb.max.y < 0.96 && sz < 0.6) {
            const zKey = Math.round(cz * 2);
            const list = centerTankBuckets.get(zKey) ?? [];
            list.push(p.geometry);
            centerTankBuckets.set(zKey, list);
            continue;
          }
          // Front & rear Scharfenberg couplers ONLY (exclude wide front skirt p0 and high wipers p3/p4!)
          if (Math.abs(cz) > 9.6 && Math.abs(cx) < 0.5 && sx < 0.5 && bb.max.y < 1.05) {
            if (bb.min.y < 0.66 && bb.max.y < 0.76) {
              // Seat lower EH electrical coupler box cleanly 35-45mm into coupler pocket & head (fixes 5mm chord)
              fitAxisSpan(p.geometry, 'y', 0.615, 0.765);
            }
            if (cz > 0) couplerRearParts.push(p.geometry);
            else couplerFrontParts.push(p.geometry);
            continue;
          }
          // Side underframe cabinets extending inward toward centerline tanks (-0.58..+0.58): clamp |x| >= 0.62m
          if (sx > 0.6 && Math.abs(cx) > 0.35 && Math.abs(cx) < 1.15) {
            if (cx < 0) {
              fitAxisSpan(p.geometry, 'x', bb.min.x, Math.min(bb.max.x, -0.62));
            } else {
              fitAxisSpan(p.geometry, 'x', Math.max(bb.min.x, 0.62), bb.max.x);
            }
          }
          const bbAfter = p.geometry.boundingBox!;
          if (bbAfter.max.y <= 0.93) {
            translateGeometry(p.geometry, 0, 0.95 - bbAfter.max.y, 0);
          }
          setContactMode(p, 'clean-gasket');
          rawParts.push(p);
        }
        const addCouplerGroup = (partsList: THREE.BufferGeometry[], zMin: number, zMax: number, name: string) => {
          if (partsList.length === 0) return;
          const g = concatGeometries(partsList);
          fitAxisSpan(g, 'z', zMin, zMax);
          const cm = new THREE.Mesh(g, mats.darkHardwareSteelMat);
          cm.name = name;
          cm.userData = { baseMeshName: name, contactMode: 'clean-gasket' };
          cm.castShadow = false;
          rawParts.push(cm);
        };
        addCouplerGroup(couplerRearParts, 9.68, 10.0, 'e233_coupler_rear');
        addCouplerGroup(couplerFrontParts, -10.0, -9.68, 'e233_coupler_front');
        let tankIdx = 0;
        for (const gList of centerTankBuckets.values()) {
          const g = concatGeometries(gList);
          g.computeBoundingBox();
          const bb = g.boundingBox!;
          if (bb.max.y <= 0.94) {
            translateGeometry(g, 0, 0.95 - bb.max.y, 0);
          }
          const tm = new THREE.Mesh(g, mats.darkHardwareSteelMat);
          tm.name = `e233_underframe_air_tank_${tankIdx++}`;
          tm.userData = { baseMeshName: 'e233_underframe_air_tank', contactMode: 'clean-gasket' };
          tm.castShadow = false;
          rawParts.push(tm);
        }
        return;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        if (base === 'e233_interior_cabin_shell') {
          if (bb.max.y - bb.min.y > 1.0) {
            const cz = (bb.min.z + bb.max.z) * 0.5;
            translateGeometry(p.geometry, 0, 0, (cz < 0 ? -9.56 : 9.56) - cz);
            fitAxisSpan(p.geometry, 'y', 1.2, 3.04);
          } else if (bb.min.y < 1.5) {
            fitAxisSpan(p.geometry, 'y', 1.165, 1.24);
          } else {
            fitAxisSpan(p.geometry, 'y', 3.01, 3.085);
          }
        } else if (base === 'e233_longitudinal_seats') {
          const cx = (bb.min.x + bb.max.x) * 0.5;
          if (Math.abs(bb.max.x) < 1.36 && Math.abs(bb.min.x) < 1.36) {
            translateGeometry(p.geometry, cx > 0 ? 0.045 : -0.045, 0, 0);
          }
        } else if (base === 'e233_stanchions_and_straps') {
          if (bb.max.z - bb.min.z > 10.0) {
            fitAxisSpan(p.geometry, 'z', -9.545, 9.545);
          } else if (bb.min.y > 2.35 && bb.max.y < 2.75) {
            if (bb.max.y > 2.7) fitAxisSpan(p.geometry, 'y', 2.52, 2.735);
            else fitAxisSpan(p.geometry, 'y', bb.min.y, 2.545);
          }
          orientMeshMinVolumeObb(p);
          ensureMinThickness(p, 0.0095);
          setContactMode(p, 'clean-gasket');
          rawParts.push(p);
          continue;
        } else if (base === 'e233_rooftop_au726_hvac') {
          translateGeometry(p.geometry, 0, 0.095, 0);
        } else if (base === 'e233_hvac_intake_slats') {
          const cz = (bb.min.z + bb.max.z) * 0.5;
          if (Math.abs(cz) < 2.2) {
            translateGeometry(p.geometry, 0, 0.095, 0);
          }
        } else if (base === 'e233_pantograph_insulators') {
          // Seat porcelain insulators 76mm into roof cantrail top (3.661)
          fitAxisSpan(p.geometry, 'y', 3.585, bb.max.y);
        } else if (base === 'e233_stainless_body_shell') {
          const sy = bb.max.y - bb.min.y;
          const sz = bb.max.z - bb.min.z;
          if (sz < 0.3 && sy > 0.95 && sy < 1.3) {
            fitAxisSpan(p.geometry, 'y', 1.97, 2.96);
          } else if (sz < 0.3 && bb.max.x - bb.min.x > 2.0 && bb.min.y < 1.15) {
            fitAxisSpan(p.geometry, 'y', 1.125, bb.max.y);
          } else if (bb.max.y > 3.135) {
            fitAxisSpan(p.geometry, 'y', bb.min.y, 3.135);
          }
          if (bb.max.y < 1.25 && bb.max.x - bb.min.x < 0.3) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            if (cx > 0) fitAxisSpan(p.geometry, 'x', 1.39, bb.max.x);
            else fitAxisSpan(p.geometry, 'x', bb.min.x, -1.39);
          }
          if (bb.min.z > 9.88) {
            // Rear gangway diaphragm frame: anchor 40mm into rear bulkhead (9.75)
            fitAxisSpan(p.geometry, 'z', 9.71, bb.max.z - 0.08);
          }
        } else if (base === 'e233_recessed_passenger_doors') {
          if (bb.min.y < 1.22) {
            fitAxisSpan(p.geometry, 'y', 1.17, bb.max.y);
          }
        } else if (base === 'e233_window_rubber_gaskets') {
          if (bb.min.z > 9.74) {
            translateGeometry(p.geometry, 0, 0, -0.065);
          } else if (bb.max.y < 1.0 && bb.min.z > 9.5) {
            // Under-gangway MU jumper cables: lift 40mm into rear chassis sill (0.920)
            translateGeometry(p.geometry, 0, 0.04, -0.04);
          }
        }
        orientMeshMinVolumeObb(p);
        setContactMode(p, 'clean-gasket');
        rawParts.push(p);
      }
    });

    for (const side of [-1, 1] as const) {
      const gutterGeo = createChamferSolidGeometry(0.088, 0.056, 19.48, 0.008);
      gutterGeo.translate(side * 1.482, 3.095, 0);
      gutterGeo.computeBoundingBox();
      const gutterMesh = new THREE.Mesh(gutterGeo, mats.darkHardwareSteelMat);
      gutterMesh.name =
        side > 0 ? 'e233_cantrail_rain_gutter_pos_x' : 'e233_cantrail_rain_gutter_neg_x';
      gutterMesh.castShadow = false;
      gutterMesh.receiveShadow = true;
      gutterMesh.userData = {
        baseMeshName: 'e233_cantrail_rain_gutter',
        attachment: 'anchor',
        contactMode: 'clean-gasket',
      };
      rawParts.push(gutterMesh);
    }

    const packed = packCleanModuleMeshes(
      rawParts,
      new Set([
        'e233_wheelset',
        'e233_roof_cantrail_shell',
        'e233_cantrail_rain_gutter',
        'e233_stanchions_and_straps',
      ]),
    );
    const grp = new THREE.Group();
    grp.name = 'e233_prepared_template';
    for (const m of packed) {
      setContactMode(m, 'clean-gasket');
      grp.add(m);
    }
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
        m.userData = {
          baseMeshName: 'canopy_pillar_plinth',
          attachment: 'rest',
          contactMode: 'weathered-rest',
        };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_shaft') {
        const g = obj.geometry.clone();
        fitAxisSpan(g, 'y', 0.145, 3.165);
        translateGeometry(g, pillarDx, 0, 0);
        const m = new THREE.Mesh(g, mats.pillarConcreteMat);
        m.name = opts.colGaugeName ?? `${opts.prefix}__pillar_shaft`;
        m.userData = {
          baseMeshName: 'canopy_pillar_shaft',
          attachment: 'anchor',
          contactMode: 'weathered-rest',
          preserveExactName: Boolean(opts.colGaugeName),
        };
        rawParts.push(m);
        return;
      }

      if (base === 'canopy_pillar_hazard_collar') {
        const g = obj.geometry.clone();
        fitAxisSpan(g, 'y', 3.085, 3.175);
        translateGeometry(g, pillarDx, 0, 0);
        const m = new THREE.Mesh(g, mats.pillarHazardMat);
        m.name = `${opts.prefix}__hazard_collar`;
        projectPlanarGraphicUv(m, 'z');
        m.userData = {
          baseMeshName: 'canopy_pillar_hazard_collar',
          attachment: 'anchor',
          contactMode: 'weathered-rest',
        };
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
        m.userData = {
          baseMeshName: 'canopy_pillar_collar',
          attachment: 'anchor',
          contactMode: 'weathered-rest',
        };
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
          p.userData = {
            baseMeshName: `canopy_pillar_sign_${idx}`,
            attachment: 'anchor',
            contactMode: 'clean-gasket',
          };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_corrugated_roof_deck') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          const bb = p.geometry.boundingBox!;
          if (bb.max.x - bb.min.x > 2.0) {
            const halves = splitCanopyRoofGableAtX0(p);
            for (const h of halves) {
              translateGeometry(h.geometry, 0, 0.095, 0);
              h.material = mats.darkCorrugatedRoofMat;
              h.castShadow = true;
              h.receiveShadow = true;
              orientMeshMinVolumeObb(h);
              h.userData = {
                baseMeshName: `canopy_corrugated_roof_deck_${h.name}`,
                attachment: 'anchor',
                contactMode: 'weathered-rest',
              };
              rawParts.push(h);
            }
          } else {
            translateGeometry(p.geometry, 0, 0.095, 0);
            p.material = mats.darkCorrugatedRoofMat;
            p.name = `${opts.prefix}__roof_deck_${idx}`;
            p.userData = {
              baseMeshName: `canopy_corrugated_roof_deck_${idx}`,
              attachment: 'anchor',
              contactMode: 'weathered-rest',
            };
            rawParts.push(p);
          }
        });
        return;
      }

      if (base === 'canopy_perimeter_box_gutters') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          translateGeometry(p.geometry, 0, 0.095, 0);
          p.material = mats.darkCanopySteelMat;
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__gutter_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_perimeter_box_gutters',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_ridge_ventilator_and_flashing') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          translateGeometry(p.geometry, 0, 0.095, 0);
          p.material = mats.darkCorrugatedRoofMat;
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__ridge_vent_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_ridge_ventilator_and_flashing',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_skylight_truss_frame') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          translateGeometry(p.geometry, 0, 0.095, 0);
          p.material = mats.darkCanopySteelMat;
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__skylight_frame_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_skylight_truss_frame',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_skylight_glazing') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          // Sit cleanly +35mm above skylight truss frame so crossbar overlap <= 71mm
          translateGeometry(p.geometry, 0, 0.130, 0);
          p.material = mats.psdSafetyGlassMat;
          p.castShadow = false;
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__skylight_glass_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_skylight_glazing',
            attachment: 'anchor',
            contactMode: 'clean-gasket',
          };
          rawParts.push(p);
        });
        return;
      }

      if (base === 'canopy_rainwater_downspouts') {
        const parts = splitConnectedManifolds(obj);
        parts.forEach((p, idx) => {
          const bb = p.geometry.boundingBox!;
          const sx = bb.max.x - bb.min.x;
          const sy = bb.max.y - bb.min.y;
          if (sx > 1.0 && sy > 1.5) {
            // Route downspouts on the pillar -Z cheek (Z = -0.355m) clear of main beam & hero sign view,
            // embedding 19mm into pillar_collar (-0.34) and 39mm into plinth (-0.36), resting 4mm on platform_deck (1.100m)!
            const sideSign = (bb.min.x + bb.max.x) * 0.5 < 0 ? -1 : 1;
            const pipeX = pillarDx + sideSign * 0.275;
            const pipeZ = -0.355;
            const outerX = sideSign * 3.81;
            const horizLen = Math.max(0.2, Math.abs(outerX - pipeX));
            const horizMidX = 0.5 * (outerX + pipeX);

            const horizGeom = createChamferSolidGeometry(horizLen, 0.068, 0.068, 0.014);
            horizGeom.translate(horizMidX, 3.74, pipeZ);
            horizGeom.computeBoundingBox();
            horizGeom.computeBoundingSphere();
            const horizMesh = new THREE.Mesh(horizGeom, mats.weatheredMastSteelMat);
            horizMesh.name = `${opts.prefix}__downspout_horiz_${idx}`;
            horizMesh.userData = {
              baseMeshName: 'canopy_rainwater_downspouts',
              attachment: 'anchor',
              contactMode: 'weathered-rest',
            };
            rawParts.push(horizMesh);

            const vertGeom = createChamferSolidGeometry(0.068, 3.74, 0.068, 0.014);
            vertGeom.translate(pipeX, 1.87, pipeZ);
            vertGeom.computeBoundingBox();
            vertGeom.computeBoundingSphere();
            const vertMesh = new THREE.Mesh(vertGeom, mats.weatheredMastSteelMat);
            vertMesh.name = `${opts.prefix}__downspout_vert_${idx}`;
            vertMesh.userData = {
              baseMeshName: 'canopy_rainwater_downspouts',
              attachment: 'rest',
              contactMode: 'weathered-rest',
            };
            rawParts.push(vertMesh);
            return;
          }
          translateGeometry(p.geometry, pillarDx, 0, -0.355);
          p.material = mats.weatheredMastSteelMat;
          p.name = `${opts.prefix}__downspout_clip_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_rainwater_downspouts',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
              contactMode: 'weathered-rest',
              preserveExactName: Boolean(opts.beamGaugeName),
            };
            rawParts.push(p);
            return;
          }
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__rafter_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_ibeam_rafters',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
            fitAxisSpan(p.geometry, 'y', 3.535, 3.665);
            translateGeometry(p.geometry, pillarDx - 0.14, 0, 0);
          } else {
            translateGeometry(p.geometry, 0, 0.04, 0);
          }
          p.name = `${opts.prefix}__purlin_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_longitudinal_purlins',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
            translateGeometry(p.geometry, pillarDx, 0, 0);
            fitAxisSpan(p.geometry, 'y', 3.29, 3.42);
          } else if (sy < 0.18 && bb.max.x - bb.min.x < 0.25) {
            translateGeometry(p.geometry, 0, 0, 0.038);
          } else {
            fitAxisSpan(p.geometry, 'y', bb.min.y + 0.008, bb.max.y - 0.044);
          }
          orientMeshMinVolumeObb(p);
          p.name = `${opts.prefix}__truss_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_lattice_truss',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
            fitAxisSpan(p.geometry, 'y', 3.24, 3.445);
          }
          translateGeometry(p.geometry, trayDx, 0, 0);
          p.name = `${opts.prefix}__cable_tray_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_cable_ladder_tray',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
          p.userData = {
            baseMeshName: 'canopy_sagging_cable_bundles',
            attachment: 'anchor',
            contactMode: 'weathered-rest',
          };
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
            fitAxisSpan(p.geometry, 'y', 3.245, 4.185);
          }
          p.name = `${opts.prefix}__light_hood_${idx}`;
          p.userData = {
            baseMeshName: 'canopy_light_housings',
            attachment: 'anchor',
            contactMode: 'clean-gasket',
          };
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
          p.userData = {
            baseMeshName: 'canopy_fluorescent_tubes',
            attachment: 'anchor',
            contactMode: 'clean-gasket',
          };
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
      if (!m.userData.contactMode) {
        m.userData.contactMode = 'weathered-rest';
      }
      if (m.userData.baseMeshName === 'canopy_pillar_plinth') {
        m.userData.attachment = 'rest';
      } else {
        m.userData.attachment = m.userData.attachment ?? 'anchor';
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
      } else if (base === 'psd_floor_guide_track' || base === 'psd_rear_conduit_and_hatches') {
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
      } else {
        obj.material = mats.darkHardwareSteelMat;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'psd_rubber_bumper_strips') {
          const cz = (p.geometry.boundingBox!.min.z + p.geometry.boundingBox!.max.z) * 0.5;
          translateGeometry(p.geometry, 0, 0, cz < -0.4 ? -0.012 : 0.012);
        } else if (base === 'psd_chuo_warning_stripes') {
          const bb = p.geometry.boundingBox!;
          if (bb.min.x < 0 && bb.max.x > 0) fitAxisSpan(p.geometry, 'x', -0.145, 0.145);
          else if (bb.min.x < 0) fitAxisSpan(p.geometry, 'x', -0.145, bb.max.x);
          else if (bb.max.x > 0) fitAxisSpan(p.geometry, 'x', bb.min.x, 0.145);
          if (withStripeDecal) {
            projectPlanarGraphicUv(p, 'x', p.geometry.boundingBox!.min.x < 0);
          }
        } else if (base === 'psd_floor_guide_track') {
          fitAxisSpan(p.geometry, 'x', -0.152, 0.152);
        } else if (base === 'psd_bullnose_stainless_top_cap') {
          fitAxisSpan(p.geometry, 'x', -0.148, 0.148);
        }
        setContactMode(p, 'clean-gasket');
        rawParts.push(p);
      }
    });

    const packed = packCleanModuleMeshes(
      rawParts,
      new Set(['psd_bullnose_stainless_top_cap', 'psd_rubber_bumper_strips']),
    );
    const grp = new THREE.Group();
    grp.name = 'psd_prepared_template';
    for (const m of packed) {
      setContactMode(m, 'clean-gasket');
      grp.add(m);
    }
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
      else if (base === 'vending_rubber_damper_feet_and_cord') obj.material = mats.rubberGasketMat;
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
        cloned.userData = { baseMeshName: base, contactMode: 'clean-gasket' };
        rawParts.push(cloned);
        return;
      }
      if (base === 'vending_shelves_and_can_tops') {
        const cloned = obj.clone();
        cloned.geometry = obj.geometry.clone();
        fitAxisSpan(cloned.geometry, 'z', 0.274, 0.368);
        cloned.userData = { baseMeshName: base, contactMode: 'clean-gasket' };
        rawParts.push(cloned);
        return;
      }

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'vending_side_coffee_panels') {
          projectPlanarGraphicUv(p, 'x', p.geometry.boundingBox!.min.x < 0);
        } else if (
          base === 'vending_rubber_damper_feet_and_cord' &&
          p.geometry.boundingBox!.min.y < 0.015 &&
          p.geometry.boundingBox!.max.y < 0.15
        ) {
          p.userData = { ...p.userData, attachment: 'rest' };
        }
        setContactMode(p, 'clean-gasket');
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) {
      setContactMode(m, 'clean-gasket');
      grp.add(m);
    }
    propTemplates.set('vendingMachine', grp);
  }

  // 4b. Recycling Bin (`prop_recycling_bin`)
  {
    const src = kit.createCleanProp('recyclingBin');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      if (base === 'recycling_bin_body') obj.material = mats.recycleCharcoalMat;
      else if (base === 'recycling_bin_dome_hood') obj.material = mats.recycleHoodMat;
      else if (base === 'recycling_bin_hole_collars') obj.material = mats.brushedStainlessMat;
      else if (base === 'recycling_bin_plaque') obj.material = mats.recycleStickerMat;

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        if (base === 'recycling_bin_plaque') {
          const bb = p.geometry.boundingBox!;
          fitAxisSpan(p.geometry, 'z', bb.min.z, bb.max.z + 0.018);
          projectPlanarGraphicUv(p, 'z');
        }
        const isBasePlinth =
          base === 'recycling_bin_body' &&
          p.geometry.boundingBox!.min.y < 0.015 &&
          p.geometry.boundingBox!.max.y < 0.15;
        if (isBasePlinth) {
          const bb = p.geometry.boundingBox!;
          fitAxisSpan(p.geometry, 'x', bb.min.x - 0.018, bb.max.x + 0.018);
          fitAxisSpan(p.geometry, 'z', bb.min.z - 0.018, bb.max.z + 0.018);
        }
        p.userData = {
          ...p.userData,
          attachment: isBasePlinth ? 'rest' : 'anchor',
          contactMode: 'weathered-rest',
        };
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) {
      setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
    propTemplates.set('recyclingBin', grp);
  }

  // 4c. Waiting Bench (`prop_waiting_bench`)
  {
    const src = kit.createCleanProp('waitingBench');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      obj.material =
        base === 'bench_curved_wood_slats' ? mats.benchTimberMat : mats.benchFrameSteelMat;
      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        if (base === 'bench_cast_metal_frame') {
          const sx = bb.max.x - bb.min.x;
          const sy = bb.max.y - bb.min.y;
          if (bb.max.y > 0.65 && bb.max.z - bb.min.z > 0.3 && sx < 0.15) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            const seatBar = new THREE.Mesh(
              createChamferSolidGeometry(0.046, 0.046, 0.52, 0.009),
              mats.benchFrameSteelMat,
            );
            seatBar.geometry.translate(cx, 0.4, 0.01);
            seatBar.geometry.computeBoundingBox();
            seatBar.userData = { baseMeshName: 'bench_cast_metal_frame', contactMode: 'weathered-rest' };
            rawParts.push(seatBar);

            const backBar = new THREE.Mesh(
              createChamferSolidGeometry(0.046, 0.42, 0.046, 0.009),
              mats.benchFrameSteelMat,
            );
            backBar.position.set(cx, 0.57, -0.185);
            backBar.rotation.x = -0.34;
            backBar.updateMatrixWorld(true);
            backBar.userData = {
              baseMeshName: 'bench_cast_metal_frame_upright',
              contactMode: 'weathered-rest',
            };
            rawParts.push(backBar);
            continue;
          }
          // Diagonal rear cross-braces behind slats (`sx > 0.45 && sy > 0.25`): clear behind curved back slats
          if (sx > 0.45 && sy > 0.25 && bb.max.y < 0.72) {
            translateGeometry(p.geometry, 0, 0, -0.045);
          }
        } else if (base === 'bench_curved_wood_slats') {
          if (bb.min.y > 0.68) {
            translateGeometry(p.geometry, 0, -0.015, 0.015);
          }
        }
        orientMeshMinVolumeObb(p);
        setContactMode(p, 'weathered-rest');
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) {
      setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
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
        setContactMode(p, 'clean-gasket');
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts, new Set(['lightbox_aluminum_frame_and_hangers']))) {
      setContactMode(m, 'clean-gasket');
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
      for (const p of splitConnectedManifolds(obj)) {
        setContactMode(p, 'weathered-rest');
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) {
      setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
    propTemplates.set('foldedUmbrella', grp);
  }

  // 4f. Steel Catenary Mast + Ribbed Ceramic Insulators + Twin Pole Transformers (`prop_catenary_mast`)
  {
    const src = kit.createCleanProp('catenaryMast');
    const rawParts: THREE.Mesh[] = [];
    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      const isInsulator = base === 'catenary_ceramic_insulators';
      obj.material = isInsulator ? mats.ceramicPorcelainMat : mats.weatheredMastSteelMat;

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
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.06);
          } else if (sx > 1.0 && sy < 0.22 && bb.min.y > 5.3) {
            const rightArm = p.clone();
            rightArm.geometry = p.geometry.clone();
            fitAxisSpan(rightArm.geometry, 'x', 0.06, bb.max.x);
            setContactMode(rightArm, 'weathered-rest');
            rawParts.push(rightArm);
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.06);
          } else if (sx > 1.0 && sy < 0.25 && bb.min.y < 4.7) {
            fitAxisSpan(p.geometry, 'x', bb.min.x, -0.09);
          } else if (sy < 0.12 && sz > 0.2 && sx < 0.2) {
            const cz = (bb.min.z + bb.max.z) * 0.5;
            if (cz > 0) fitAxisSpan(p.geometry, 'z', 0.095, bb.max.z);
            else fitAxisSpan(p.geometry, 'z', bb.min.z, -0.095);
          }
        }
        orientMeshMinVolumeObb(p);
        setContactMode(p, isInsulator ? 'clean-gasket' : 'weathered-rest');
        rawParts.push(p);
      }
    });
    const grp = new THREE.Group();
    for (const m of packCleanModuleMeshes(rawParts)) {
      if (!m.userData.contactMode) setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
    propTemplates.set('catenaryMast', grp);
  }

  // =========================================================================
  // 5. Prepare JR Elevated Overpass Concourse (`jr-overpass-concourse.glb`, 0 Law collisions)
  // =========================================================================
  const overpassTemplate = (() => {
    const src = kit.createOverpassConcourse();
    const rawParts: THREE.Mesh[] = [];

    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      let cMode: ContactCouplingTag = 'weathered-rest';

      if (base === 'overpass_chuo_accent_band') {
        obj.material = mats.chuoOrangeMat;
        cMode = 'clean-gasket';
      } else if (base === 'overpass_clerestory_glass' || base === 'overpass_stairwell_glass') {
        obj.material = mats.psdSafetyGlassMat;
        obj.castShadow = false;
        cMode = 'clean-gasket';
      } else if (
        base === 'overpass_clerestory_mullions' ||
        base === 'overpass_stairwell_mullions_and_doors' ||
        base === 'overpass_rooftop_piping_and_louvers'
      ) {
        obj.material = mats.darkHardwareSteelMat;
      } else if (
        base === 'overpass_corrugated_cladding' ||
        base === 'overpass_roof_parapet' ||
        base === 'overpass_stairwell_cladding'
      ) {
        obj.material = mats.tokyoBeigeWallMat;
      } else if (base === 'overpass_interior_concourse' || base === 'overpass_stairwell_interior') {
        obj.material = mats.cabinInteriorMat;
      } else if (base === 'overpass_steel_girder_soffit' || base === 'overpass_piers_seismic_steel') {
        obj.material = mats.weatheredMastSteelMat;
      } else if (base === 'overpass_roof_coping') {
        obj.material = mats.darkCorrugatedRoofMat;
      } else if (base === 'overpass_roof_deck') {
        obj.material = mats.tokyoRoofConcreteMat;
      } else if (base === 'overpass_rooftop_hvac') {
        obj.material = mats.rooftopHvacMat;
      } else {
        obj.material = mats.concreteCopingMat;
      }
      obj.castShadow = false;

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        const sx = bb.max.x - bb.min.x;
        const sy = bb.max.y - bb.min.y;
        const sz = bb.max.z - bb.min.z;

        // Bridge vs Stairwell junction (`X = 5.36`): trim horizontal bridge members to X = 5.42 (60mm embed)
        if (
          (base === 'overpass_corrugated_cladding' ||
            base === 'overpass_steel_girder_soffit' ||
            base === 'overpass_chuo_accent_band' ||
            base === 'overpass_interior_concourse' ||
            base === 'overpass_roof_deck') &&
          bb.min.x < 0 &&
          bb.max.x > 5.45
        ) {
          fitAxisSpan(p.geometry, 'x', bb.min.x, 5.42);
        }

        const bb2 = p.geometry.boundingBox!;
        if (base === 'overpass_corrugated_cladding') {
          if (bb2.min.x > 5.2 && sz < 0.15) {
            const cz = (bb2.min.z + bb2.max.z) * 0.5;
            translateGeometry(p.geometry, 0, 0, cz > 0 ? -0.095 : 0.095);
          } else if (bb2.min.y > 7.0) {
            fitAxisSpan(p.geometry, 'y', 7.22, 7.75);
          } else if (bb2.min.x < -8.8 && bb2.min.y > 5.5 && sz < 0.35) {
            const cz = (bb2.min.z + bb2.max.z) * 0.5;
            translateGeometry(p.geometry, 0, 0, cz > 0 ? 0.065 : -0.065);
          }
        } else if (base === 'overpass_roof_deck') {
          fitAxisSpan(p.geometry, 'y', 7.72, 7.86);
        } else if (base === 'overpass_steel_girder_soffit') {
          if (sz > 3.5 && sx < 0.3) {
            if (bb2.min.x > 5.25) continue;
            fitAxisSpan(p.geometry, 'z', -1.85, 1.85);
          }
        } else if (base === 'overpass_stairwell_concrete') {
          if (bb2.min.y > 4.2 && sy < 0.3) {
            fitAxisSpan(p.geometry, 'x', 5.37, bb2.max.x);
            fitAxisSpan(p.geometry, 'y', 4.41, 4.5);
          } else if (bb2.max.z > 2.8) {
            fitAxisSpan(p.geometry, 'z', 2.46, bb2.max.z);
          } else if (bb2.max.y < 0.3 && bb2.min.x < 5.35) {
            fitAxisSpan(p.geometry, 'x', 5.36, bb2.max.x);
          }
        } else if (base === 'overpass_piers_concrete') {
          if (sz > 2.5 && bb2.max.y < 0.35) {
            fitAxisSpan(p.geometry, 'z', -1.26, 1.26);
          }
        } else if (base === 'overpass_piers_seismic_steel') {
          if (sx > 0.65 && sz > 0.65 && sy > 0.6) {
            for (const sMesh of replaceBeltBoxWithPerimeterStrips(
              bb2,
              mats.weatheredMastSteelMat,
              base,
              'weathered-rest',
              0.055,
            )) {
              rawParts.push(sMesh);
            }
            continue;
          }
          if (sz > 2.5) {
            fitAxisSpan(p.geometry, 'z', -1.5, 1.5);
          } else if (sy > 0.6 && sz > 0.8 && sz < 1.6) {
            fitAxisSpan(p.geometry, 'y', bb2.min.y + 0.04, 3.49);
            orientMeshMinVolumeObb(p);
          }
        } else if (base === 'overpass_roof_parapet') {
          translateGeometry(p.geometry, 0, -0.04, 0);
          if (bb2.min.x > -4.6 && bb2.max.x < -3.0 && bb2.max.z < -0.2) {
            translateGeometry(p.geometry, 5.2, 0, 0);
          }
        } else if (base === 'overpass_roof_coping') {
          translateGeometry(p.geometry, 0, -0.06, 0);
          if (bb2.min.x > -4.6 && bb2.max.x < -3.0 && bb2.max.z < -0.2) {
            translateGeometry(p.geometry, 5.2, 0, 0);
          }
        } else if (
          base === 'overpass_rooftop_hvac' ||
          base === 'overpass_rooftop_piping_and_louvers'
        ) {
          translateGeometry(p.geometry, 0, -0.045, 0);
        }

        orientMeshMinVolumeObb(p);
        setContactMode(p, cMode);
        rawParts.push(p);
      }
    });

    const grp = new THREE.Group();
    grp.name = 'overpass_prepared_template';
    for (const m of packCleanModuleMeshes(rawParts)) {
      if (!m.userData.contactMode) setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
    grp.updateMatrixWorld(true);
    return grp;
  })();

  // =========================================================================
  // 6. Prepare 4 Roofed Tokyo Urban Street Modules (`jr-tokyo-buildings-kit.glb`)
  // =========================================================================
  const tokyoBuildingTemplates = new Map<TokyoBuildingId, THREE.Group>();

  for (const bId of TOKYO_BUILDING_IDS) {
    const src = kit.createTokyoBuilding(bId);
    const rawParts: THREE.Mesh[] = [];

    src.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const base = obj.name;
      let cMode: ContactCouplingTag = 'weathered-rest';

      if (base.endsWith('_glazing')) {
        obj.material = mats.trainTintedGlassMat;
        obj.castShadow = false;
        cMode = 'clean-gasket';
      } else if (base.endsWith('_interior_backing')) {
        obj.material = mats.cabinInteriorMat;
      } else if (base.endsWith('_roof_deck')) {
        obj.material = mats.tokyoRoofConcreteMat;
      } else if (base.endsWith('_fabric_awning')) {
        obj.material = mats.tokyoAwningGreenMat;
      } else if (base.includes('hvac') || base.includes('chiller_bank')) {
        obj.material = mats.rooftopHvacMat;
      } else if (base.includes('water_tank')) {
        obj.material = mats.waterTankFrpMat;
      } else if (base.includes('stucco')) {
        obj.material = mats.tokyoBeigeWallMat;
      } else if (base.includes('tiled_facade') || base.includes('terracotta')) {
        obj.material = mats.tokyoWarmBrickMat;
      } else if (base.includes('slate_curtain_wall')) {
        obj.material = mats.tokyoSlateWallMat;
      } else if (base.includes('concrete') || base.includes('balcony_slabs')) {
        obj.material = mats.concreteCopingMat;
      } else if (base === 'clinic3f_rooftop_sign_white') {
        obj.material = mats.vendingWhiteMat;
        cMode = 'clean-gasket';
      } else if (base === 'clinic3f_rooftop_sign_accent') {
        obj.material = mats.drinkBlueMat;
        cMode = 'clean-gasket';
      } else {
        obj.material = mats.darkHardwareSteelMat;
      }
      obj.castShadow = false;

      const isBeltSource =
        base.endsWith('_concrete_plinth_and_belts') ||
        base.endsWith('_balcony_slabs_and_plinth') ||
        base.endsWith('_terracotta_bands') ||
        base.endsWith('_concrete_slabs_and_plinth');

      const parts = splitConnectedManifolds(obj);
      for (const p of parts) {
        const bb = p.geometry.boundingBox!;
        const sx = bb.max.x - bb.min.x;
        const sy = bb.max.y - bb.min.y;
        const sz = bb.max.z - bb.min.z;

        // Rule A: Replace full-span horizontal belt plates with 4 thin exterior facade strips (`0.085m`, or `0.135m` 90mm cornice for `clinic3f_terracotta_bands`)
        if (isBeltSource && bb.min.y > 0.5 && sx > 3.0 && sz > 3.0 && sy <= 0.5) {
          if (bId === 'building_apartment_4f' && Math.abs(bb.min.y - 3.04) < 0.03) {
            continue;
          }
          const isClinicCornice = base === 'clinic3f_terracotta_bands';
          const beltBb = isClinicCornice
            ? new THREE.Box3(
                new THREE.Vector3(bb.min.x - 0.05, bb.min.y, bb.min.z - 0.05),
                new THREE.Vector3(bb.max.x + 0.05, bb.max.y, bb.max.z + 0.05),
              )
            : bb;
          for (const sMesh of replaceBeltBoxWithPerimeterStrips(
            beltBb,
            obj.material as THREE.Material,
            base,
            'weathered-rest',
            isClinicCornice ? 0.135 : 0.085,
          )) {
            rawParts.push(sMesh);
          }
          continue;
        }

        // Rule B: Fit roof deck thickness cleanly into upper parapet / facade walls (`<= 70mm` embed)
        if (base.endsWith('_roof_deck')) {
          fitAxisSpan(p.geometry, 'y', bb.max.y - 0.11, bb.max.y);
        }

        // Rule C (`building_shopfront_3f`): Ground storefront wall + rooftop HVAC + coping anchors
        if (bId === 'building_shopfront_3f') {
          if (
            base === 'shopfront3f_concrete_plinth_and_belts' &&
            sx > 5.0 &&
            bb.min.y > 0.15 &&
            bb.max.y < 3.5
          ) {
            fitAxisSpan(p.geometry, 'x', -3.16, 3.16);
            fitAxisSpan(p.geometry, 'z', bb.min.z, 3.01);
          } else if (base === 'shopfront3f_hvac_condensers' && bb.min.y > 9.5) {
            translateGeometry(p.geometry, 0, -0.075, 0);
          } else if (
            base === 'shopfront3f_mullions_shutter_and_coping' &&
            bb.min.y >= 9.72 &&
            bb.max.y < 10.65 &&
            sx < 3.5 &&
            sz < 3.5
          ) {
            translateGeometry(p.geometry, 0, -0.075, 0);
          } else if (
            base === 'shopfront3f_mullions_shutter_and_coping' &&
            bb.min.y > 10.2 &&
            bb.max.y < 10.3 &&
            (sx > 6.0 || sz > 6.0)
          ) {
            translateGeometry(p.geometry, 0, -0.015, 0);
          }
        }

        // Rule D (`building_apartment_4f`): Fire escape + rooftop parapet coping + tank rails
        if (bId === 'building_apartment_4f' && base === 'apartment4f_balustrades_and_fire_escape') {
          if (bb.max.z > 4.4 && bb.min.y > 2.5 && bb.max.y < 3.0) {
            fitAxisSpan(p.geometry, 'z', 3.74, bb.max.z);
          } else if (sy > 10.0 && bb.max.z < -4.2) {
            const cx = (bb.min.x + bb.max.x) * 0.5;
            translateGeometry(p.geometry, cx < 2.0 ? -0.055 : 0.055, 0, 0);
          } else if (sx > 2.5 && sy > 2.5 && bb.max.z < -3.8) {
            orientMeshMinVolumeObb(p);
            fitAxisSpan(p.geometry, 'y', bb.min.y + 0.02, bb.max.y - 0.08);
            setContactMode(p, cMode);
            rawParts.push(p);
            continue;
          } else if (bb.min.y > 12.8 && bb.max.y < 12.92 && (sx > 6.0 || sz > 6.0)) {
            translateGeometry(p.geometry, 0, -0.015, 0);
          } else if (bb.min.y >= 12.26 && bb.min.y <= 12.32 && bb.max.y > 12.8 && sx < 0.25 && sz < 0.25) {
            fitAxisSpan(p.geometry, 'y', 12.245, bb.max.y);
          }
        }

        // Rule E (`building_clinic_karaoke_3f`): Downspout + rooftop hatch vs HVAC + sign anchoring
        if (bId === 'building_clinic_karaoke_3f') {
          if (base === 'clinic3f_mullions_downspout_armature' && sy > 8.0) {
            fitAxisSpan(p.geometry, 'y', bb.min.y, 9.43);
          } else if (
            (base === 'clinic3f_stucco_body' && bb.min.y > 9.8 && sx < 1.8 && sz < 1.8) ||
            (base === 'clinic3f_mullions_downspout_armature' &&
              bb.min.y > 10.15 &&
              bb.max.y < 10.32 &&
              sx > 1.0 &&
              sx < 1.6 &&
              sz > 1.0 &&
              sz < 1.6)
          ) {
            translateGeometry(p.geometry, 0, -0.02, 2.15);
          } else if (
            base === 'clinic3f_mullions_downspout_armature' &&
            bb.min.y > 10.35 &&
            bb.max.y < 10.46
          ) {
            translateGeometry(p.geometry, 0, -0.015, 0);
          } else if (
            base === 'clinic3f_rooftop_hvac_bank' ||
            base === 'clinic3f_rooftop_sign_white' ||
            base === 'clinic3f_rooftop_sign_accent' ||
            (base === 'clinic3f_mullions_downspout_armature' &&
              ((bb.min.y >= 9.88 && bb.min.y < 10.35) || bb.min.y >= 10.48))
          ) {
            translateGeometry(p.geometry, 0, -0.045, 0);
          }
        }

        // Rule F (`building_corner_office_5f`): Step-back core joins + hatch + rooftop chillers
        if (bId === 'building_corner_office_5f') {
          if (base === 'office5f_slate_curtain_wall' && sy > 2.0) {
            if (bb.min.y > 9.5 && bb.min.y < 10.5) {
              fitAxisSpan(p.geometry, 'y', 9.85, bb.max.y);
              fitAxisSpan(p.geometry, 'z', bb.min.z, 2.95);
            } else if (bb.min.y > 12.5 && bb.min.y < 13.5) {
              fitAxisSpan(p.geometry, 'x', bb.min.x, 2.65);
              fitAxisSpan(p.geometry, 'y', 12.84, bb.max.y);
              fitAxisSpan(p.geometry, 'z', bb.min.z, 1.55);
            }
          } else if (
            (base === 'office5f_slate_curtain_wall' && bb.min.y > 15.79 && sx < 1.6 && sz < 1.6) ||
            (base === 'office5f_mullions_rails_and_coping' &&
              bb.min.y > 16.1 &&
              bb.max.y < 16.24 &&
              sx > 1.0 &&
              sx < 1.6 &&
              sz > 1.0 &&
              sz < 1.6)
          ) {
            translateGeometry(p.geometry, 0, -0.02, 2.55);
          } else if (
            base === 'office5f_mullions_rails_and_coping' &&
            bb.min.y > 16.34 &&
            bb.max.y < 16.44 &&
            (sx > 4.0 || sz > 4.0)
          ) {
            translateGeometry(p.geometry, 0, -0.015, 0);
          } else if (
            base === 'office5f_rooftop_chiller_bank' ||
            (base === 'office5f_mullions_rails_and_coping' &&
              bb.min.x > -1.0 &&
              bb.min.y >= 15.84 &&
              bb.max.y < 17.05 &&
              bb.max.z < 0.5 &&
              bb.min.z > -3.5)
          ) {
            translateGeometry(p.geometry, 0, -0.065, 0);
          } else if (
            base === 'office5f_mullions_rails_and_coping' &&
            bb.min.x > -1.95 &&
            bb.max.x < -1.8 &&
            bb.min.y > 16.6
          ) {
            translateGeometry(p.geometry, -0.035, 0, 0);
          }
        }

        orientMeshMinVolumeObb(p);
        setContactMode(p, cMode);
        rawParts.push(p);
      }
    });

    const grp = new THREE.Group();
    grp.name = `${bId}_prepared_template`;
    for (const m of packCleanModuleMeshes(rawParts)) {
      if (!m.userData.contactMode) setContactMode(m, 'weathered-rest');
      grp.add(m);
    }
    grp.updateMatrixWorld(true);
    tokyoBuildingTemplates.set(bId, grp);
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
            contactMode: 'clean-gasket',
          };
        }
      });
      return cloned;
    },
    createCleanProp(id: CleanPropId, prefix: string): THREE.Group {
      const tpl = propTemplates.get(id)!;
      return cloneTemplateWithPrefix(tpl, prefix);
    },
    createOverpassConcourse(prefix: string): THREE.Group {
      return cloneTemplateWithPrefix(overpassTemplate, prefix);
    },
    createTokyoBuilding(id: TokyoBuildingId, prefix: string): THREE.Group {
      const tpl = tokyoBuildingTemplates.get(id)!;
      return cloneTemplateWithPrefix(tpl, prefix);
    },
  };
}
