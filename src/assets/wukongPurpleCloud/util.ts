import * as THREE from 'three';
import { MeshStandardNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ensureMaterialAttributes, longestAxis } from '@/materials/wukong7r/attributes';
import {
  fbm2,
  lathe,
  noise3,
  prism,
  rbox,
  rng,
  roofGeometry,
  roofLine,
  roofPoint,
  smoothstep,
  T,
  tagAsset,
  taperedTube,
  type Rng,
  type RoofFace,
  type RoofOpts,
} from '@/assets/wukong7r/util';
import type { PurpleCloudRecipeId } from '@/materials/wukongPurpleCloud/recipes';
import ds from '@/design-system/wukong-purple-cloud.json';

export {
  fbm2,
  lathe,
  noise3,
  prism,
  rbox,
  rng,
  roofGeometry,
  roofLine,
  roofPoint,
  smoothstep,
  T,
  tagAsset,
  taperedTube,
  type Rng,
  type RoofFace,
  type RoofOpts,
};

const PAL = { ...ds.palette.dominant60, ...ds.palette.secondary30, ...ds.palette.accent10 };

const ROLE_BLOCKOUT_HEX: Record<PurpleCloudRecipeId, string> = {
  courtyardEarth: PAL.courtyardEarth,
  flagstone: PAL.flagstone,
  stoneCarved: PAL.stoneCarved,
  ancientBark: PAL.ancientBark,
  daoistRoofTile: PAL.daoistRoofTile,
  darkPavilionTimber: PAL.pavilionTimber,
  plasterWall: PAL.plasterWall,
  antiqueBronze: PAL.bronze,
  mountainCliff: PAL.mountainCliff,
  waterfallFlow: PAL.waterfall,
  autumnCanopy: PAL.autumnGold,
  autumnCanopyCrimson: PAL.autumnRusset,
  fallenLeaves: PAL.autumnHoney,
  pebbleRock: PAL.pebble,
  lanternGlow: PAL.lanternGlow,
  courtyardPuddle: PAL.puddle,
  fernFoliage: PAL.fern,
};

const blockoutCache = new Map<string, THREE.Material>();

export function blockoutMaterial(role: PurpleCloudRecipeId, doubleSide = false): THREE.Material {
  const key = `${role}|${doubleSide ? 2 : 1}`;
  let m = blockoutCache.get(key);
  if (!m) {
    if (role === 'lanternGlow') {
      const c = new THREE.Color(ROLE_BLOCKOUT_HEX[role]).multiplyScalar(2.4);
      const basic = new MeshBasicNodeMaterial({ color: 0x000000 });
      basic.emissiveNode = vec3(c.r, c.g, c.b);
      m = basic;
    } else {
      m = new MeshStandardNodeMaterial({
        color: ROLE_BLOCKOUT_HEX[role],
        roughness: 0.88,
        metalness: role === 'antiqueBronze' ? 0.8 : 0,
      });
    }
    m.side = doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    m.name = `L0/${role}`;
    blockoutCache.set(key, m);
  }
  return m;
}

/**
 * Multi-role geometry accumulator with automatic `aGrain`, `aSeed`, and `aOcc` attribute injection.
 * Merges parts per (recipeId, doubleSide) cleanly into minimal draw calls.
 */
export class PurpleCloudParts {
  private buckets = new Map<string, { role: PurpleCloudRecipeId; double: boolean; geos: THREE.BufferGeometry[] }>();
  private seed = 0x51a7c93;

  add(role: PurpleCloudRecipeId, geo: THREE.BufferGeometry, m?: THREE.Matrix4, double = false): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    const grainAxis = longestAxis(g, m);
    if (m) g.applyMatrix4(m);
    this.seed = (Math.imul(this.seed ^ (this.seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    g.setAttribute(
      'aSeed',
      new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill((this.seed % 10007) / 10007), 1),
    );
    ensureMaterialAttributes(g, grainAxis);
    g.clearGroups();
    const key = `${role}|${double}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { role, double, geos: [] };
      this.buckets.set(key, b);
    }
    b.geos.push(g);
    return this;
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const { role, double, geos } of this.buckets.values()) {
      const merged = mergeGeometries(geos, false)!;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, blockoutMaterial(role, double));
      mesh.name = `${name}/${role}`;
      mesh.userData.role = role;
      if (role === 'lanternGlow') {
        mesh.userData.emissiveCore = true;
      } else {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      group.add(mesh);
      for (const g of geos) g.dispose();
    }
    return group;
  }
}
