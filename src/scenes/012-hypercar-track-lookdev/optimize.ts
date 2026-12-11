import type * as THREE from 'three';
import { buildStaticMergeProxy, type StaticMergeProxy } from '@/runtime';

/**
 * Losslessly batch all static circuit & pit-garage geometry via Q1 `StaticMergeProxy`
 * while keeping the animated Ferrari 458 rig and drift-smoke `InstancedMesh` untouched!
 */
export function buildCircuitProxy(circuitRoot: THREE.Object3D): StaticMergeProxy {
  return buildStaticMergeProxy(circuitRoot, {
    keepAttributes: ['position', 'normal', 'uv', 'aOcc'],
    getCategory: (mesh) => {
      const n = mesh.name;
      if (n.includes('skyline')) return 'skyline';
      if (n.includes('gantry') || n.includes('softbox')) return 'gantry';
      if (n.includes('pit_')) return 'pit';
      if (n.includes('tunnel')) return 'tunnel';
      if (n.includes('barrier') || n.includes('fence') || n.includes('kerb')) return 'trackEdge';
      return 'track';
    },
  });
}
