import * as THREE from 'three';
import { bakeOcc } from '@/runtime';
import { smoothstep, type Role } from '../../assets/wukongTiger';
import {
  buildTigerMaterial,
  ensureTigerAttributes,
  type TigerBuiltMaterial,
  type TigerRecipeId,
  type TigerReflectionContext,
} from '../../materials/wukongTiger';
import type { BuiltTigerScene } from './layout';

const ROLE_RECIPE: Record<Role, TigerRecipeId> = {
  sandstoneCliff: 'wukongTiger/sandstone-cliff',
  sandstoneOutcrop: 'wukongTiger/sandstone-outcrop',
  sandstoneFar: 'wukongTiger/sandstone-far',
  buddhaStone: 'wukongTiger/carved-buddha-stone',
  templeAshlar: 'wukongTiger/temple-ashlar-stone',
  votiveStone: 'wukongTiger/votive-statue-stone',
  bloodPool: 'wukongTiger/blood-pool-water',
  bloodFloor: 'wukongTiger/blood-pool-floor',
  gnarledBark: 'wukongTiger/gnarled-desert-bark',
  desertSand: 'wukongTiger/dry-desert-sand',
  dryGrass: 'wukongTiger/dry-canyon-grass',
  bronze: 'wukongTiger/antique-temple-bronze',
  altarGold: 'wukongTiger/altar-gold-emissive',
  wineJar: 'wukongTiger/woven-wine-jar',
  crimsonSilk: 'wukongTiger/crimson-jar-seal',
};

export interface IntegrationStats {
  meshesBound: number;
  recipesUsed: string[];
  normalOverwriteViolations: number;
}

/**
 * R5 Material Integration:
 *   - Ensures `aOcc`, `aGrain`, `aSeed` attributes on every mesh
 *   - Transforms `aGrain` into world space for oriented bark/stone fibers
 *   - Bakes CPU contact occlusion (`bakeOcc` from `@/runtime`) on waterline plinths, stair risers,
 *     statue bases, and gnarled tree root skirts
 *   - Binds 100% of scene roles to VolumeNoiseLUT-backed `wukongTiger/*` TSL recipes
 */
export function integrateTigerMaterials(
  built: BuiltTigerScene,
  reflection?: TigerReflectionContext,
): IntegrationStats {
  built.root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  built.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !o.userData.isSky) meshes.push(m);
  });

  // 1. Ensure attributes & rotate aGrain into world space
  const rotMat = new THREE.Matrix3();
  const tmp = new THREE.Vector3();
  for (const m of meshes) {
    ensureTigerAttributes(m.geometry);
    const g = m.geometry.attributes.aGrain as THREE.BufferAttribute;
    rotMat.setFromMatrix4(m.matrixWorld);
    for (let i = 0; i < g.count; i++) {
      tmp.fromBufferAttribute(g, i).applyMatrix3(rotMat).normalize();
      g.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
    g.needsUpdate = true;
  }

  // 2. Bake CPU contact occlusion (`aOcc`) per asset grounding semantics
  const levels = [0, ...built.stairTops, 0.92, 4.55].sort((a, b) => a - b);
  for (const obj of built.placed) {
    const id = obj.userData.briefId as string;
    obj.traverse((child) => {
      const m = child as THREE.Mesh;
      if (!m.isMesh || m.userData.role === 'altarGold' || m.userData.role === 'bloodPool') return;

      if (id === 'centralStairway') {
        const n = m.geometry.attributes.normal as THREE.BufferAttribute;
        bakeOcc(m, (p, i) => {
          if (n.getY(i) > 0.72) return 1.0;
          let lv = 0;
          for (const t of levels) if (t <= p.y + 0.01) lv = t;
          return THREE.MathUtils.lerp(0.42, 1.0, smoothstep(0.0, 0.16, p.y - lv));
        });
      } else if (id === 'colossalBuddha') {
        // Darken contact skirt around plinth & deep chest altar recess
        bakeOcc(m, (p) => {
          const baseSkirt = THREE.MathUtils.lerp(0.45, 1.0, smoothstep(0.85, 1.85, p.y));
          const recessDist = Math.hypot(p.x / 1.8, (p.y - 6.3) / 2.2);
          const recessShade = p.z < -11.2 && recessDist < 1.2 ? 0.65 : 1.0;
          return baseSkirt * recessShade;
        });
      } else if (id.startsWith('gnarledTree')) {
        const baseY = obj.position.y;
        bakeOcc(m, (p) => THREE.MathUtils.lerp(0.32, 1.0, smoothstep(0.0, 1.4, p.y - baseY)));
      } else if (id === 'waterlineFigurines' || id === 'templeBraziers' || id === 'templeWineJars') {
        bakeOcc(m, (p) => {
          const refY = p.y < 0.7 ? 0.24 : 0.92;
          return THREE.MathUtils.lerp(0.35, 1.0, smoothstep(0.0, 0.26, p.y - refY));
        });
      } else if (id === 'cliffBodhisattva') {
        bakeOcc(m, (p) => THREE.MathUtils.lerp(0.38, 1.0, smoothstep(0.0, 0.45, p.y - 3.6)));
      } else {
        // General waterline & rock base contact skirt
        bakeOcc(m, (p) => THREE.MathUtils.lerp(0.42, 1.0, smoothstep(-0.1, 0.65, p.y)));
      }
    });
  }

  // 3. Build & cache every material recipe (1 instance per recipe+side)
  const matCache = new Map<string, TigerBuiltMaterial>();
  const getMat = (role: Role, side: THREE.Side): TigerBuiltMaterial => {
    const id = ROLE_RECIPE[role];
    const key = `${id}|${side}`;
    let hit = matCache.get(key);
    if (!hit) {
      hit = buildTigerMaterial(id, {
        side,
        reflection: role === 'bloodPool' ? reflection : undefined,
      });
      matCache.set(key, hit);
    }
    return hit;
  };

  const recipesUsed = new Set<string>();
  let normalOverwriteViolations = 0;

  for (const m of meshes) {
    const role = m.userData.role as Role | undefined;
    if (!role) continue;
    const prevSide = (m.material as THREE.Material).side;
    const builtMat = getMat(role, prevSide);
    m.material = builtMat.material;
    recipesUsed.add(builtMat.id);
    if (builtMat.normalWrites > 1) normalOverwriteViolations++;
  }

  return {
    meshesBound: meshes.length,
    recipesUsed: [...recipesUsed].sort(),
    normalOverwriteViolations,
  };
}
