/**
 * 018 · Stone Vanguard Guardian (石先锋 · 青铜镇狱傀儡) — procedural ~2.7 m weathered sandstone + oxidized bronze boss.
 *
 * The node hierarchy mirrors `HUMANOID_BONE_ORDER` with the exact joint offsets of the contract's boss skeleton,
 * so Domain ③ local rotations drive it 1:1. Surfaces use Q3 `photoreal-ornate` operators on object-space
 * coordinates (no texture swimming while the boss moves): `windErodedSandstone`, `antiqueBronzePatina`,
 * `reliefCavityGoldPolish`, all with exactly one `bumpNormal` write.
 */
import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { clamp, float, mix, normalWorld, positionLocal, smoothstep, time, uniform, vec3 } from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  ensureContactOcclusion,
  lutCellEdge,
  lutFbm,
  surfaceCurvature,
} from '@/runtime';
import { windErodedSandstone } from '@/styles/photoreal-ornate/ops';
import { HUMANOID_BONE_ORDER, HUMANOID_BONE_PARENT, type FighterSpec, type Vec3T } from '@/assets/dynamic/dynamicContract';
import { createAntiqueBronzeMaterial, createGoldReliefMaterial } from './arena';

type V3 = Node<'vec3'>;
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

export interface BossGuardianHandle {
  readonly root: THREE.Group;
  readonly weapon: THREE.Group;
  readonly bones: ReadonlyMap<string, THREE.Object3D>;
  readonly runeGlow: { value: number };
  readonly triangles: number;
}

function createGuardianStone(runeGlow: Node<'float'>, tone: number): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = `boss018/vanguard-sandstone-${tone}`;
  const P = positionLocal.mul(1.1);
  const s = windErodedSandstone({
    P,
    N: normalWorld,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    baseColor: hex(tone === 0 ? '#6c5946' : '#5b4b3c'),
    strataDarkColor: hex('#3a2c21'),
    bleachedColor: hex('#9b866d'),
    sandColor: hex('#80684a'),
    creviceColor: hex('#120c08'),
    roughnessRange: [0.66, 0.95],
    strataFreq: 0.9,
    strataWarp: 1.9,
    windFluteStrength: 0.18,
    sandAccumulation: 0.45,
    bleachStrength: 0.35,
    heightScale: 1.4,
    detail: true,
  });
  // Glowing golden rune fissures: Worley cell edges in object space, brightened by the windup telegraph.
  const edge = lutCellEdge(positionLocal.mul(3.4));
  const crack = float(1).sub(smoothstep(0.0, 0.055, edge)).mul(smoothstep(0.52, 0.72, lutFbm(positionLocal.mul(1.3), 2).mul(0.5).add(0.5)));
  const pulse = time.mul(2.4).sin().mul(0.18).add(0.82);
  mat.colorNode = mix(s.albedo, hex('#1a0f05'), crack.mul(0.8));
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;
  mat.emissiveNode = hex('#ffb347').mul(crack.mul(runeGlow).mul(pulse).mul(2.6));
  mat.normalNode = bumpNormal(s.height.sub(crack.mul(0.008)));
  return mat;
}

function createEyeGlow(runeGlow: Node<'float'>): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = 'boss018/ember-eyes';
  m.colorNode = vec3(0.02, 0.01, 0.0);
  m.emissiveNode = hex('#ffae3a').mul(clamp(runeGlow.mul(1.6).add(1.4), 0, 9));
  m.roughness = 0.6;
  return m;
}

function chiselGeo(geo: THREE.BufferGeometry, amp: number, freq: number, seed: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const n0 = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k =
      Math.sin(v.x * freq + seed) * Math.cos(v.y * freq * 1.21 + seed * 1.3) +
      0.6 * Math.sin((v.x + v.z) * freq * 2.3 + seed * 0.7) * Math.cos(v.y * freq * 1.9);
    n0.copy(v).normalize();
    v.addScaledVector(n0, k * amp);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function hornCurve(side: number, scale: number): THREE.TubeGeometry {
  const pts = [
    new THREE.Vector3(side * 0.12, 0.1, 0.0),
    new THREE.Vector3(side * 0.3, 0.2, -0.05),
    new THREE.Vector3(side * 0.42, 0.42, -0.12),
    new THREE.Vector3(side * 0.38, 0.62, -0.2),
    new THREE.Vector3(side * 0.26, 0.72, -0.18),
  ].map((p) => p.multiplyScalar(scale));
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, 24, 0.06 * scale, 8, false);
  // taper toward the tip
  const pos = g.attributes.position as THREE.BufferAttribute;
  const segs = 24;
  const ring = 9;
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    curve.getPointAt(i / segs, c);
    const s = 1 - 0.85 * (i / segs);
    for (let j = 0; j < ring; j++) {
      const idx = i * ring + j;
      v.fromBufferAttribute(pos, idx).sub(c).multiplyScalar(s).add(c);
      pos.setXYZ(idx, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

export function buildStoneVanguard(spec: FighterSpec): BossGuardianHandle {
  const sk = spec.skeleton;
  const runeUniform = uniform(0.8);
  const runeGlow = runeUniform as unknown as { value: number };
  const runeNode = runeUniform as unknown as Node<'float'>;
  const stone = createGuardianStone(runeNode, 0);
  const stoneDark = createGuardianStone(runeNode, 1);
  const bronze = createAntiqueBronzeMaterial('boss018/oxidized-bronze');
  const gold = createGoldReliefMaterial('boss018/gold-relief-trim', [3, 1]);
  const eyes = createEyeGlow(runeNode);

  const root = new THREE.Group();
  root.name = 'StoneVanguard_Root';
  const bones = new Map<string, THREE.Object3D>();
  const offsets: Record<string, Vec3T> = {
    Hips: [0, sk.hipsRestY, 0],
    Spine: sk.spineOffset,
    Chest: sk.chestOffset,
    Neck: sk.neckOffset,
    Head: sk.headOffset,
    Shoulder_L: sk.shoulderOffsetL,
    UpperArm_L: sk.upperArmOffsetL,
    Forearm_L: [0, -sk.upperArmLen, 0],
    Hand_L: [0, -sk.forearmLen, 0],
    Shoulder_R: [-sk.shoulderOffsetL[0], sk.shoulderOffsetL[1], sk.shoulderOffsetL[2]],
    UpperArm_R: [-sk.upperArmOffsetL[0], sk.upperArmOffsetL[1], sk.upperArmOffsetL[2]],
    Forearm_R: [0, -sk.upperArmLen, 0],
    Hand_R: [0, -sk.forearmLen, 0],
    UpperLeg_L: sk.hipOffsetL,
    LowerLeg_L: [0, -sk.thighLen, 0],
    Foot_L: [0, -sk.shinLen, 0],
    UpperLeg_R: [-sk.hipOffsetL[0], sk.hipOffsetL[1], sk.hipOffsetL[2]],
    LowerLeg_R: [0, -sk.thighLen, 0],
    Foot_R: [0, -sk.shinLen, 0],
  };
  HUMANOID_BONE_ORDER.forEach((name, i) => {
    const b = new THREE.Group();
    b.name = name;
    b.position.set(...offsets[name]);
    const p = HUMANOID_BONE_PARENT[i];
    (p < 0 ? root : (bones.get(HUMANOID_BONE_ORDER[p]) as THREE.Object3D)).add(b);
    bones.set(name, b);
  });
  let tris = 0;
  const add = (bone: string, geo: THREE.BufferGeometry, mat: THREE.Material, pos: Vec3T, rot: Vec3T = [0, 0, 0], scale: Vec3T = [1, 1, 1]) => {
    ensureContactOcclusion(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.scale.set(...scale);
    m.castShadow = true;
    m.receiveShadow = true;
    (bones.get(bone) as THREE.Object3D).add(m);
    tris += (geo.index ? geo.index.count : (geo.attributes.position as THREE.BufferAttribute).count) / 3;
    return m;
  };

  // Pelvis + bronze war-belt
  add('Hips', chiselGeo(new THREE.IcosahedronGeometry(0.36, 2), 0.035, 7, 1), stoneDark, [0, -0.02, 0], [0, 0, 0], [1.3, 0.75, 0.95]);
  add('Hips', new THREE.TorusGeometry(0.42, 0.06, 8, 28), bronze, [0, 0.12, 0], [Math.PI / 2, 0, 0], [1.05, 0.85, 1]);
  add('Hips', new THREE.CylinderGeometry(0.16, 0.16, 0.06, 20), gold, [0, 0.12, 0.38], [Math.PI / 2, 0, 0]);
  // Boulder torso (Spine + Chest) with rune fissures
  add('Spine', chiselGeo(new THREE.IcosahedronGeometry(0.4, 2), 0.04, 6, 2), stone, [0, 0.14, 0.02], [0.1, 0, 0], [1.25, 0.8, 0.95]);
  add('Chest', chiselGeo(new THREE.IcosahedronGeometry(0.55, 3), 0.05, 5, 3), stone, [0, 0.16, 0.04], [0, 0, 0], [1.28, 0.95, 0.9]);
  add('Chest', new THREE.TorusGeometry(0.5, 0.045, 8, 32, Math.PI * 1.15), bronze, [0, 0.0, 0.06], [Math.PI / 2 - 0.25, 0, Math.PI * -0.075], [1.2, 1, 1]);
  add('Chest', new THREE.CylinderGeometry(0.2, 0.22, 0.08, 6), gold, [0, 0.22, 0.48], [Math.PI / 2 - 0.15, 0, 0]);
  // Head + horned bronze mask
  add('Neck', chiselGeo(new THREE.CylinderGeometry(0.17, 0.22, 0.24, 10), 0.02, 9, 4), stoneDark, [0, 0.06, 0.02]);
  add('Head', chiselGeo(new THREE.IcosahedronGeometry(0.26, 2), 0.03, 8, 5), stone, [0, 0.2, 0.0], [0, 0, 0], [1.0, 1.1, 1.0]);
  add('Head', chiselGeo(new THREE.BoxGeometry(0.42, 0.34, 0.16, 3, 3, 1), 0.012, 12, 6), bronze, [0, 0.2, 0.2], [-0.08, 0, 0]);
  add('Head', new THREE.BoxGeometry(0.11, 0.035, 0.02), eyes, [0.085, 0.24, 0.285], [0, 0, -0.18]);
  add('Head', new THREE.BoxGeometry(0.11, 0.035, 0.02), eyes, [-0.085, 0.24, 0.285], [0, 0, 0.18]);
  add('Head', new THREE.BoxGeometry(0.46, 0.06, 0.2), gold, [0, 0.39, 0.16], [-0.1, 0, 0]);
  add('Head', hornCurve(1, 1.05), bronze, [0.0, 0.25, 0.12]);
  add('Head', hornCurve(-1, 1.05), bronze, [0.0, 0.25, 0.12]);
  // Shoulders: heavy horned bronze pauldrons
  for (const side of ['L', 'R'] as const) {
    const s = side === 'L' ? 1 : -1;
    const sh = `Shoulder_${side}`;
    add(sh, chiselGeo(new THREE.SphereGeometry(0.33, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), 0.018, 10, 31 + s), bronze, [s * 0.1, 0.05, 0], [0, 0, -s * 0.42], [1.25, 0.62, 1.12]);
    for (let k = 0; k < 3; k++) {
      add(sh, new THREE.CylinderGeometry(0.36 + k * 0.035, 0.4 + k * 0.035, 0.085, 20, 1, true), bronze, [s * (0.16 + k * 0.035), -0.06 - k * 0.075, 0], [0, 0, -s * (0.55 + k * 0.08)], [1.0, 1.0, 0.95]);
    }
    add(sh, new THREE.TorusGeometry(0.28, 0.035, 6, 24), gold, [s * 0.1, -0.02, 0], [Math.PI / 2, 0, -s * 0.35], [1.1, 1.0, 1.0]);
    add(sh, new THREE.ConeGeometry(0.07, 0.34, 8), bronze, [s * 0.24, 0.22, -0.02], [0, 0, -s * 0.7]);
    // Upper arm boulder
    add(`UpperArm_${side}`, chiselGeo(new THREE.CapsuleGeometry(0.17, 0.3, 4, 10), 0.025, 8, 7 + s), stone, [0, -0.26, 0]);
    // Forearm + bronze bracer
    add(`Forearm_${side}`, chiselGeo(new THREE.CapsuleGeometry(0.15, 0.28, 4, 10), 0.022, 9, 9 + s), stoneDark, [0, -0.24, 0]);
    add(`Forearm_${side}`, new THREE.CylinderGeometry(0.175, 0.16, 0.22, 16, 1, true), bronze, [0, -0.3, 0]);
    add(`Forearm_${side}`, new THREE.TorusGeometry(0.17, 0.02, 6, 20), gold, [0, -0.19, 0], [Math.PI / 2, 0, 0]);
    // Fist
    add(`Hand_${side}`, chiselGeo(new THREE.BoxGeometry(0.2, 0.24, 0.22, 2, 2, 2), 0.018, 10, 11 + s), stone, [s * -0.02, -0.12, 0.01]);
    // Legs
    add(`UpperLeg_${side}`, chiselGeo(new THREE.CapsuleGeometry(0.2, 0.32, 4, 10), 0.028, 7, 13 + s), stone, [0, -0.28, 0]);
    add(`LowerLeg_${side}`, chiselGeo(new THREE.CapsuleGeometry(0.17, 0.3, 4, 10), 0.024, 8, 15 + s), stoneDark, [0, -0.27, 0]);
    add(`LowerLeg_${side}`, new THREE.CylinderGeometry(0.19, 0.16, 0.3, 16, 1, true), bronze, [0, -0.2, 0.02]);
    add(`LowerLeg_${side}`, new THREE.SphereGeometry(0.12, 12, 8), bronze, [0, 0.0, 0.1], [0, 0, 0], [1, 0.8, 0.7]);
    // Foot slab: sole exactly at ankle - ankleHeight (y = 0 when planted flat)
    const footH = sk.ankleHeight;
    add(`Foot_${side}`, chiselGeo(new THREE.BoxGeometry(0.3, footH, 0.48, 2, 1, 3), 0.008, 12, 17 + s), stoneDark, [0, -footH / 2 + 0.004, 0.1], [0, 0, 0], [1, 0.95, 1]);
  }

  // Bronze tassel plates (Domain ③ PBD chain nodes, nested so presentation can re-orient them)
  {
    const chain = spec.secondaryChains[0];
    let parent: THREE.Object3D = bones.get(chain.parentBone) as THREE.Object3D;
    let prev: Vec3T = [0, 0, 0];
    chain.nodeNames.forEach((nm, i) => {
      const n = new THREE.Group();
      n.name = nm;
      const p = chain.restPoints[i];
      n.position.set(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
      parent.add(n);
      const next = chain.restPoints[i + 1];
      const len = Math.hypot(next[0] - p[0], next[1] - p[1], next[2] - p[2]);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.3 - i * 0.03, len * 0.92, 0.035), i % 2 === 0 ? bronze : gold);
      ensureContactOcclusion(plate.geometry);
      plate.position.set(0, -len / 2, 0);
      plate.castShadow = true;
      n.add(plate);
      parent = n;
      prev = p;
    });
  }

  // Massive bronze-stone cleaver maul (shaft along +Y, striking head at +Y, edge facing local +Z = the kernel weapon
  // basis' swing direction during the overhead slam).
  const weapon = new THREE.Group();
  weapon.name = 'StoneVanguard_CleaverMaul';
  const wAdd = (geo: THREE.BufferGeometry, mat: THREE.Material, pos: Vec3T, rot: Vec3T = [0, 0, 0]) => {
    ensureContactOcclusion(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = true;
    m.receiveShadow = true;
    weapon.add(m);
    tris += (geo.index ? geo.index.count : (geo.attributes.position as THREE.BufferAttribute).count) / 3;
  };
  wAdd(new THREE.CylinderGeometry(0.055, 0.06, 1.55, 14), bronze, [0, -0.25, 0]);
  for (const y of [-0.95, -0.72, -0.55, -0.38]) wAdd(new THREE.TorusGeometry(0.064, 0.016, 6, 16), gold, [0, y, 0], [Math.PI / 2, 0, 0]);
  wAdd(new THREE.SphereGeometry(0.1, 12, 8), bronze, [0, -1.04, 0]);
  wAdd(chiselGeo(new THREE.BoxGeometry(0.34, 0.62, 0.42, 3, 4, 3), 0.025, 7, 21), stone, [0, 0.62, 0.02]);
  {
    const s = new THREE.Shape();
    s.moveTo(0, 0.0);
    s.quadraticCurveTo(-0.32, 0.12, -0.46, 0.5);
    s.quadraticCurveTo(-0.5, 0.82, -0.3, 1.02);
    s.lineTo(0, 0.86);
    s.closePath();
    const blade = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1 });
    blade.translate(0, 0, -0.025);
    blade.rotateY(Math.PI / 2);
    wAdd(blade, bronze, [0, 0.12, 0.2]);
  }
  wAdd(new THREE.BoxGeometry(0.38, 0.08, 0.46), gold, [0, 0.32, 0.02]);
  wAdd(new THREE.BoxGeometry(0.38, 0.08, 0.46), gold, [0, 0.92, 0.02]);

  root.traverse((o) => {
    if (o instanceof THREE.Mesh) ensureContactOcclusion(o.geometry);
  });
  return { root, weapon, bones, runeGlow, triangles: Math.round(tris) };
}

/** Rune telegraph intensity by FSM state (presentation token; never feeds simulation). */
export function runeGlowForState(state: string, progress: number, t: number): number {
  switch (state) {
    case 'WINDUP_SLAM':
      return 0.8 + 5.5 * progress;
    case 'OVERHEAD_SLAM':
      return progress < 0.3 ? 6.0 : 6.0 * (1 - progress) + 0.8;
    case 'SWEEP_STRIKE':
      return 1.6 + 2.5 * Math.sin(Math.PI * progress);
    case 'STAGGERED':
      return 0.25 + 0.35 * Math.abs(Math.sin(t * 17));
    default:
      return 0.8;
  }
}
