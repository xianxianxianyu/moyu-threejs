import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { BRIEF } from './brief';
import { ground, type BuiltScene } from './scene';
import { noise3, rng, type Rng } from '../../assets/wukong7r/util';
import { buildMaterial } from '../../materials/wukong7r/recipes';
import { ensureMaterialAttributes } from '../../materials/wukong7r/attributes';

/** Instanced micro set-dressing (R6+): leaf litter, pine needles, mossy pebbles and fern tufts. */
export interface DressingStats { leaves: number; needles: number; pebbles: number; ferns: number; rejected: number }

function triGeo(tris: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
  g.computeVertexNormals();
  return ensureMaterialAttributes(g, new THREE.Vector3(0, 0, 1));
}

/** Fallen leaf: a gently cupped lanceolate blade 7 cm long lying in the xz plane (tip toward +z). */
function leafGeo(): THREE.BufferGeometry {
  const rib = (t: number) => [0, 0.004 * Math.sin(t * Math.PI), 0.072 * t];
  const edge = (t: number, s: number) => [s * 0.017 * Math.sin(t * Math.PI) ** 0.8, 0.006 * Math.sin(t * Math.PI) + 0.002, 0.072 * t];
  const tris: number[] = [];
  const N = 5;
  for (let i = 0; i < N; i++) for (const s of [-1, 1]) {
    const a = i / N, b = (i + 1) / N;
    const p = [rib(a), edge(a, s), edge(b, s), rib(b)];
    const q = s > 0 ? [p[0], p[1], p[2], p[0], p[2], p[3]] : [p[0], p[2], p[1], p[0], p[3], p[2]];
    for (const v of q) tris.push(...v);
  }
  return triGeo(tris);
}

/** Small cluster of 5 shed pine needles. */
function needleGeo(r: Rng): THREE.BufferGeometry {
  const tris: number[] = [];
  for (let k = 0; k < 5; k++) {
    const a = r.range(-0.6, 0.6), L = r.range(0.05, 0.08), w = 0.0025;
    const dx = Math.sin(a), dz = Math.cos(a);
    tris.push(-dz * w, 0.002, dx * w, dz * w, 0.002, -dx * w, dx * L, 0.003, dz * L);
  }
  return triGeo(tris);
}

/** Mossy pebble: displaced, flattened low-poly stone (unit size, centred). */
function pebbleGeo(): THREE.BufferGeometry {
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, 2).deleteAttribute('normal').deleteAttribute('uv'));
  const p = g.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    v.multiplyScalar(1 + 0.22 * noise3(v.x * 1.7, v.y * 1.7, v.z * 1.7) + 0.08 * noise3(v.x * 5, v.y * 5, v.z * 5));
    p.setXYZ(i, v.x, v.y * 0.62, v.z);
  }
  g.computeVertexNormals();
  return ensureMaterialAttributes(g);
}

/** Mountain fern tuft: 7 arching fronds, each a rachis with alternating pinnae. ~0.3 m tall. */
function fernGeo(r: Rng): THREE.BufferGeometry {
  const tris: number[] = [];
  const P = (x: number, y: number, z: number) => tris.push(x, y, z);
  for (let f = 0; f < 7; f++) {
    const az = (f / 7) * Math.PI * 2 + r.range(-0.3, 0.3);
    const L = r.range(0.22, 0.34), lift = r.range(0.7, 1.1);
    const dir = new THREE.Vector3(Math.cos(az), 0, Math.sin(az)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const at = (t: number) => dir.clone().multiplyScalar(L * t * 0.9).add(new THREE.Vector3(0, L * lift * Math.sin(t * Math.PI * 0.6) * (1 - 0.45 * t), 0));
    const N = 9;
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N, a = at(t), b = at(Math.min(1, t + 0.08));
      const len = 0.045 * Math.sin((1 - t) * Math.PI * 0.5 + 0.35) * (1 - t * 0.5);
      for (const s of [-1, 1]) {
        const tip = a.clone().addScaledVector(side, s * len).add(new THREE.Vector3(0, -len * 0.35, 0));
        P(a.x, a.y, a.z); P(b.x, b.y, b.z); P(tip.x, tip.y, tip.z);
      }
      const c0 = at(i / N), c1 = at((i + 1) / N);
      P(c0.x - side.x * 0.002, c0.y, c0.z - side.z * 0.002); P(c1.x, c1.y, c1.z); P(c0.x + side.x * 0.002, c0.y, c0.z + side.z * 0.002);
    }
  }
  return triGeo(tris);
}

export function createDressing(built: BuiltScene, seed = 2026): { group: THREE.Group; stats: DressingStats } {
  const r = rng(seed);
  const L = BRIEF.layout, ter = L.terrace, st = L.stairway;
  const group = new THREE.Group();
  group.name = 'dressing';
  built.root.updateMatrixWorld(true);
  const stair = built.placed.find((o) => o.userData.briefId === 'stairway')!;
  const stairMeshes: THREE.Object3D[] = [];
  stair.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.role !== 'puddle') stairMeshes.push(o); });
  const props: THREE.Object3D[] = [];
  for (const o of built.placed) if (o.userData.contact === 'flush') o.traverse((m) => { if ((m as THREE.Mesh).isMesh) props.push(m); });
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  let rejected = 0;

  /** Seat on a stair tread / paver top (not on a prop, not on a riser): position + surface normal. */
  const onMasonry = (x: number, z: number): { p: THREE.Vector3; n: THREE.Vector3 } | null => {
    ray.set(new THREE.Vector3(x, 6, z), down);
    const hit = ray.intersectObjects([...stairMeshes, ...props], false)[0];
    if (!hit || !stairMeshes.includes(hit.object) || !hit.face) { rejected++; return null; }
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (n.y < 0.92) { rejected++; return null; }
    return { p: hit.point, n };
  };
  const terrainNormal = (x: number, z: number) => {
    const e = 0.15;
    return new THREE.Vector3(ground.surface(x - e, z) - ground.surface(x + e, z), 2 * e, ground.surface(x, z - e) - ground.surface(x, z + e)).normalize();
  };
  // keep-outs on the terrain: foot pedestals, pine trunks, culms, the stair mass
  const keepOut: [number, number, number][] = [[-L.footPedestals.x, L.footPedestals.z, 0.55], [L.footPedestals.x, L.footPedestals.z, 0.55]];
  for (const o of built.placed) {
    if (o.userData.briefId === 'pine') keepOut.push([o.position.x, o.position.z, 0.5]);
    if (o.userData.briefId === 'bambooGrove') for (const [x, z] of o.userData.culmBases as number[][]) keepOut.push([x, z, 0.1]);
  }
  const stairHalf = st.width / 2 + st.curbWidth + 0.04;
  const onTerrain = (x: number, z: number, minUp = 0.5): { p: THREE.Vector3; n: THREE.Vector3 } | null => {
    const inStair = Math.abs(x) < stairHalf && z < st.footZ + 0.08 && z > ter.zFront;
    const inTerrace = Math.abs(x) < ter.xMax + 0.02 && z < ter.zFront + 0.02 && z > ter.zBack;
    if (inStair || inTerrace || keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) { rejected++; return null; }
    const n = terrainNormal(x, z);
    if (n.y < minUp) { rejected++; return null; }
    return { p: new THREE.Vector3(x, ground.surface(x, z), z), n };
  };

  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qy = new THREE.Quaternion();
  const mats = (seat: { p: THREE.Vector3; n: THREE.Vector3 }, scale: THREE.Vector3, sink: number, tiltToNormal = true) => {
    qy.setFromAxisAngle(up, r.range(0, Math.PI * 2));
    q.setFromUnitVectors(up, tiltToNormal ? seat.n : up).multiply(qy);
    return new THREE.Matrix4().compose(seat.p.clone().addScaledVector(seat.n, sink), q, scale);
  };
  const instanced = (geo: THREE.BufferGeometry, id: string, variant: string | undefined, list: THREE.Matrix4[], name: string, castShadow: boolean, side: THREE.Side) => {
    const mesh = new THREE.InstancedMesh(geo, buildMaterial(id, { variant, side }).material, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox(); mesh.computeBoundingSphere();
    mesh.name = `dressing/${name}`;
    mesh.castShadow = castShadow; mesh.receiveShadow = true;
    mesh.userData.dressing = name;
    group.add(mesh);
    return list.length;
  };

  // ---- leaf litter + needles on treads (gathered against the curbs) and along terrace edges --------
  const leaves: THREE.Matrix4[] = [], needles: THREE.Matrix4[] = [];
  const tops = stair.userData.stairTops as number[];
  const run = st.totalRun / st.steps;
  for (let i = 0; i < tops.length; i++) {
    for (let k = 0; k < 9; k++) {
      const edge = r.next() < 0.75;
      const x = edge ? r.sign() * r.range(0.95, st.width / 2 - 0.05) : r.range(-1.2, 1.2);
      const z = st.footZ - i * run - r.range(0.12, run - 0.03); // back of the tread, where litter collects
      const seat = onMasonry(x, z);
      if (!seat) continue;
      (r.next() < 0.7 ? leaves : needles).push(mats(seat, new THREE.Vector3(1, 1, 1).multiplyScalar(r.range(0.7, 1.3)), 0.0005));
    }
  }
  const terraceSpots = (n: number, fn: () => [number, number]) => { for (let k = 0; k < n; k++) { const [x, z] = fn(); const seat = onMasonry(x, z); if (seat) (r.next() < 0.6 ? leaves : needles).push(mats(seat, new THREE.Vector3(1, 1, 1).multiplyScalar(r.range(0.7, 1.4)), 0.0005)); } };
  terraceSpots(70, () => [r.sign() * r.range(st.width / 2 + 0.4, ter.xMax - 0.4), ter.zFront - r.range(0.38, 0.9)]); // behind the front kerb
  terraceSpots(60, () => [r.sign() * r.range(ter.xMax - 1.1, ter.xMax - 0.36), r.range(ter.zBack + 0.3, ter.zFront - 0.5)]); // along the side kerbs
  terraceSpots(40, () => [r.range(-1.6, 1.6), r.range(-11.4, -10.95)]); // behind the shrine base
  terraceSpots(26, () => { const a = r.range(0, Math.PI * 2), d = r.range(0.58, 1.0); return [Math.cos(a) * d, -6.6 + Math.sin(a) * d]; }); // round the censer plinth

  // ---- pebbles along the outer curb sides, boulder bases, pedestal skirts ----------------------
  const pebbles: THREE.Matrix4[] = [];
  const pebble = (seat: { p: THREE.Vector3; n: THREE.Vector3 } | null, s: number) => { if (seat) pebbles.push(mats(seat, new THREE.Vector3(s * r.range(0.8, 1.3), s, s * r.range(0.8, 1.2)), -s * 0.25)); };
  for (let k = 0; k < 90; k++) pebble(onTerrain(r.sign() * r.range(stairHalf + 0.02, stairHalf + 0.6), r.range(ter.zFront + 0.2, st.footZ), 0.35), r.range(0.025, 0.07));
  for (const o of built.placed) {
    if (o.userData.briefId !== 'cliffBoulders') continue;
    const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    for (let k = 0; k < 9; k++) { const a = r.range(0, Math.PI * 2), d = 0.5 * Math.max(size.x, size.z) * r.range(0.95, 1.25); pebble(onTerrain(o.position.x + Math.cos(a) * d, o.position.z + Math.sin(a) * d, 0.35), r.range(0.04, 0.12)); }
  }
  for (const sx of [-1, 1]) for (let k = 0; k < 10; k++) { const a = r.range(0, Math.PI * 2); pebble(onTerrain(sx * L.footPedestals.x + Math.cos(a) * r.range(0.56, 0.9), L.footPedestals.z + Math.sin(a) * r.range(0.56, 0.9), 0.5), r.range(0.02, 0.05)); }

  // ---- fern tufts: hillside banks beside the flight, kerb outsides, boulder bases, cliff seams ----
  const ferns: THREE.Matrix4[] = [];
  const fern = (seat: { p: THREE.Vector3; n: THREE.Vector3 } | null, s = r.range(0.75, 1.35)) => { if (seat) ferns.push(mats(seat, new THREE.Vector3(s, s * r.range(0.85, 1.15), s), -0.02, false)); };
  for (let k = 0; k < 70; k++) fern(onTerrain(r.range(stairHalf + 0.15, 5.4), r.range(ter.zFront - 0.2, st.footZ + 0.3)));
  for (let k = 0; k < 40; k++) fern(onTerrain(-r.range(stairHalf + 0.15, 5.4), r.range(ter.zFront - 0.2, st.footZ + 0.3)));
  for (let k = 0; k < 30; k++) fern(onTerrain(r.sign() * r.range(ter.xMax + 0.05, ter.xMax + 0.9), r.range(ter.zBack, ter.zFront)));
  for (const o of built.placed) {
    if (o.userData.briefId !== 'cliffBoulders') continue;
    const size = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    for (let k = 0; k < 4; k++) { const a = r.range(0, Math.PI * 2), d = 0.5 * Math.max(size.x, size.z) * r.range(0.9, 1.15); fern(onTerrain(o.position.x + Math.cos(a) * d, o.position.z + Math.sin(a) * d)); }
  }

  const stats: DressingStats = {
    leaves: instanced(leafGeo(), 'wukong7r/foliage-dark', 'litter', leaves, 'leaves', false, THREE.DoubleSide),
    needles: instanced(needleGeo(rng(9)), 'wukong7r/foliage-dark', 'litter', needles, 'needles', false, THREE.DoubleSide),
    pebbles: instanced(pebbleGeo(), 'wukong7r/mossy-granite', 'dark', pebbles, 'pebbles', true, THREE.FrontSide),
    ferns: instanced(fernGeo(rng(13)), 'wukong7r/foliage-dark', 'fern', ferns, 'ferns', true, THREE.DoubleSide),
    rejected,
  };
  built.root.add(group);
  return { group, stats };
}
