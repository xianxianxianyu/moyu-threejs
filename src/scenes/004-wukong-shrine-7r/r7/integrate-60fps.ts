import * as THREE from 'three';
import type { ReflectorNode } from 'three/webgpu';
import { reflector } from 'three/tsl';
import { BRIEF } from '../brief';
import { ground, type BuiltScene } from '../scene';
import { buildMaterial, type FloorContact } from '../../../materials/wukong7r/recipes';
import { buildMaterial60 } from '../../../materials/wukong7r/recipes-60fps';
import { bakeOcc, ensureMaterialAttributes } from '../../../materials/wukong7r/attributes';
import { puddleEllipses } from '../../../assets/wukong7r/stoneStairway';
import { smoothstep, type Role } from '../../../assets/wukong7r/util';
import {
  attachDirtyPlanarReflector,
  createStaticShadowBaker,
  type DirtyPlanarReflectorOptions,
  type DirtyReflectorHandle,
  type StaticShadowBakerHandle,
} from '../../../runtime';

const ROLE_RECIPE: Partial<Record<Role, [string, string?]>> = {
  stone: ['wukong7r/mossy-granite'], stoneDark: ['wukong7r/mossy-granite', 'dark'], stoneCarved: ['wukong7r/mossy-granite', 'carved'],
  paver: ['wukong7r/wet-stone-puddle'],
  timber: ['wukong7r/aged-cedar'], incense: ['wukong7r/aged-cedar', 'incense'], lacquer: ['wukong7r/weathered-lacquer'],
  roofTile: ['wukong7r/roof-tile-slate'], bronze: ['wukong7r/antique-bronze'], ash: ['wukong7r/ash-ember'],
  idol: ['wukong7r/idol-stone'], wax: ['wukong7r/idol-stone'], ribbon: ['wukong7r/tattered-silk'], ceramic: ['wukong7r/roof-tile-slate'],
  litter: ['wukong7r/foliage-dark', 'litter'], fern: ['wukong7r/foliage-dark', 'fern'],
  bark: ['wukong7r/pine-bark'], needle: ['wukong7r/foliage-dark'], bamboo: ['wukong7r/bamboo-culm'], bambooLeaf: ['wukong7r/foliage-dark', 'bamboo'],
  terrainMoss: ['wukong7r/mountain-cliff'], boulder: ['wukong7r/mountain-cliff', 'boulder'],
  ridgeNear: ['wukong7r/mountain-cliff', 'far'], ridgeFar: ['wukong7r/mountain-cliff', 'far'],
};

const meshes = (o: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  o.traverse((c) => { if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh); });
  return out;
};
const lerp = THREE.MathUtils.lerp;

function footprint(o: THREE.Object3D): FloorContact {
  const pts = (o.userData.contactPoints as THREE.Vector3[]).map((p) => o.localToWorld(p.clone()));
  const xs = pts.map((p) => p.x), zs = pts.map((p) => p.z);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, r: 0.05 };
}

export interface Integrate60Opts {
  /** Use startup-baked 3D noise/Worley LUT materials (Stage 2+). */
  useLut: boolean;
  /** Puddle planar reflector resolution scale (0.5 original -> 0.35 optimized). */
  reflectScale: number;
  /** Reflector bounces=false sets updateBeforeType to FRAME (max once per frame). */
  reflectBounces: boolean;
}

/**
 * Parallel R7 material integration for the 60fps showcase.
 * Identical geometry, attributes, puddle basins, and floor contacts as integrate.ts — zero detail cut.
 */
export function applyRecipeMaterials60(built: BuiltScene, opts: Integrate60Opts): { mirror: ReflectorNode } {
  const L = BRIEF.layout, ter = L.terrace;
  built.root.updateMatrixWorld(true);
  for (const m of meshes(built.root)) ensureMaterialAttributes(m.geometry);

  const rot = new THREE.Matrix3();
  for (const o of built.placed) for (const m of meshes(o)) {
    const g = m.geometry.attributes.aGrain as THREE.BufferAttribute;
    rot.setFromMatrix4(m.matrixWorld);
    const v = new THREE.Vector3();
    for (let i = 0; i < g.count; i++) { v.fromBufferAttribute(g, i).applyMatrix3(rot).normalize(); g.setXYZ(i, v.x, v.y, v.z); }
  }

  for (const o of built.placed) {
    const id = o.userData.briefId as string;
    if (id !== 'pine' && id !== 'bambooGrove') continue;
    for (const m of meshes(o)) {
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      const sway = m.geometry.attributes.aSway as THREE.BufferAttribute;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
        sway.setX(i, Math.max(0, v.y - (id === 'pine' ? o.position.y : ground.surface(v.x, v.z))));
      }
      sway.needsUpdate = true;
    }
  }

  const stair = built.placed.find((o) => o.userData.briefId === 'stairway')!;
  const levels = [0, ...(stair.userData.stairTops as number[]), ter.topY].sort((a, b) => a - b);
  for (const o of built.placed) {
    const id = o.userData.briefId as string;
    for (const m of meshes(o)) {
      if (m.userData.emissiveCore) continue;
      if (id === 'stairway') {
        const n = m.geometry.attributes.normal as THREE.BufferAttribute;
        bakeOcc(m, (p, i) => {
          if (n.getY(i) > 0.7) return 1;
          const level = Math.max(...levels.filter((t) => t <= p.y + 0.002));
          return lerp(0.45, 1, smoothstep(0, 0.12, p.y - level));
        });
      } else if (o.userData.contact === 'flush') {
        const baseY = o.position.y;
        bakeOcc(m, (p) => lerp(0.35, 1, smoothstep(0, 0.3, p.y - baseY)));
      } else {
        const reach = id === 'cliffBoulders' ? 0.9 : id === 'pine' ? 1.0 : 0.6;
        bakeOcc(m, (p) => lerp(0.3, 1, smoothstep(0, reach, p.y - ground.height(p.x, p.z))));
      }
    }
  }

  const skirts: { x: number; z: number; hx: number; hz: number; r: number; fall: number }[] = [];
  for (const o of built.placed) {
    const id = o.userData.briefId as string;
    if (id === 'cliffBoulders') { const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()); skirts.push({ x: o.position.x, z: o.position.z, hx: 0, hz: 0, r: 0.42 * Math.max(s.x, s.z), fall: 1.1 }); }
    if (id === 'pine') skirts.push({ x: o.position.x, z: o.position.z, hx: 0, hz: 0, r: 0.35, fall: 1.0 });
    if (id === 'bambooGrove') for (const [x, z] of o.userData.culmBases as number[][]) skirts.push({ x, z, hx: 0, hz: 0, r: 0.05, fall: 0.35 });
  }
  const sh = L.stairway.width / 2 + L.stairway.curbWidth;
  skirts.push({ x: 0, z: (L.stairway.footZ + ter.zFront) / 2, hx: sh, hz: (L.stairway.footZ - ter.zFront) / 2, r: 0, fall: 0.6 });
  skirts.push({ x: 0, z: (ter.zFront + ter.zBack) / 2, hx: (ter.xMax - ter.xMin) / 2, hz: (ter.zFront - ter.zBack) / 2, r: 0, fall: 0.7 });
  for (const sx of [-1, 1]) skirts.push({ x: sx * L.footPedestals.x, z: L.footPedestals.z, hx: L.footPedestals.size[0] / 2, hz: L.footPedestals.size[2] / 2, r: 0.03, fall: 0.45 });
  built.root.traverse((o) => {
    if (o.userData.briefId !== 'terrain') return;
    for (const m of meshes(o)) bakeOcc(m, (p) => {
      let f = 1;
      for (const s of skirts) {
        const qx = Math.max(Math.abs(p.x - s.x) - s.hx, 0), qz = Math.max(Math.abs(p.z - s.z) - s.hz, 0);
        const d = Math.hypot(qx, qz) - s.r;
        if (d < s.fall) f *= lerp(0.3, 1, smoothstep(0, s.fall, d));
      }
      return f;
    });
  });

  const contacts: FloorContact[] = built.placed.filter((o) => o.userData.contact === 'flush' && Math.abs(o.position.y - ter.topY) < 0.01).map(footprint);
  const kerbX0 = L.stairway.width / 2 + L.stairway.curbWidth + 0.02;
  for (const sx of [-1, 1]) {
    contacts.push({ x: sx * (kerbX0 + ter.xMax) / 2, z: ter.zFront - 0.15, hx: (ter.xMax - kerbX0) / 2, hz: 0.17, r: 0 });
    contacts.push({ x: sx * (ter.xMax - 0.17), z: (ter.zFront + ter.zBack) / 2, hx: 0.17, hz: (ter.zFront - ter.zBack) / 2, r: 0 });
  }

  const mirror = reflector({ resolutionScale: opts.reflectScale, bounces: opts.reflectBounces });
  mirror.target.rotateX(-Math.PI / 2);
  mirror.target.position.y = ter.topY;
  built.root.add(mirror.target);
  const ctx = { puddles: puddleEllipses(ter), contacts, reflection: mirror };

  const makeMat = opts.useLut ? buildMaterial60 : buildMaterial;
  const drop: THREE.Mesh[] = [];
  for (const m of meshes(built.root)) {
    if (m.userData.emissiveCore || m.userData.isSky) continue;
    const role = m.userData.role as Role;
    if (role === 'ash') m.castShadow = false;
    if (role === 'puddle') { drop.push(m); continue; }
    const r = ROLE_RECIPE[role];
    if (!r) throw new Error(`no wukong7r recipe for role ${role} (${m.name})`);
    const side = (m.material as THREE.Material).side;
    m.material = makeMat(r[0], { variant: r[1], side, ctx: role === 'paver' ? ctx : undefined, ctxKey: role === 'paver' ? 'terrace' : undefined }).material;
  }
  for (const m of drop) m.removeFromParent();
  return { mirror };
}

/** Swap the 4 instanced dressing meshes onto the 3D LUT materials without modifying dressing.ts. */
export function upgradeDressingMaterials60(dressingGroup: THREE.Object3D) {
  dressingGroup.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.Material;
    if (!mat.name?.startsWith('wukong7r/')) return;
    const [id, variant] = mat.name.split(':');
    m.material = buildMaterial60(id, { variant, side: mat.side }).material;
  });
}

/**
 * Freeze all static shadow-casting lights for true single-bake shadows in WebGPURenderer & WebGL2,
 * backed by the unified `StaticShadowBaker` runtime core.
 */
export function installSingleBakeShadows(scene: THREE.Scene): StaticShadowBakerHandle {
  return createStaticShadowBaker(scene);
}

export type SmartReflectorHandle = DirtyReflectorHandle;

/**
 * Camera-dirty + throttled reflection cache for the planar puddle reflector,
 * backed by the unified `DirtyPlanarReflector` runtime core.
 */
export function installSmartReflector(mirror: ReflectorNode, opts: DirtyPlanarReflectorOptions = {}): SmartReflectorHandle {
  return attachDirtyPlanarReflector(mirror, opts);
}
