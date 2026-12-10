import * as THREE from 'three/webgpu';
import { stampAsset, tags } from './kit';
import type { MaterialLibrary } from './materials';

export interface StylizedOceanOptions {
  id: string;
  seaLevelY: number;
  shoreX: number;
  extent: number;
}

/**
 * Sparkling turquoise-cerulean coastal sea extending to the full horizon (0% void rays),
 * paired with a gently sculpted near-shore wave swell ribbon hugging the concrete seawall
 * (no flat opaque white plastic strip — delicate lacy foam streaks are driven in TSL).
 */
export function createStylizedOcean(
  lib: MaterialLibrary,
  opts: StylizedOceanOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;

  const oceanMat = lib.get('ocean_sea');

  // 1. Main horizon ocean plane (covers +-extent on X and Z so zero downward rays ever hit void)
  const seaGeo = new THREE.PlaneGeometry(opts.extent * 2, opts.extent * 2, 72, 72);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMesh = new THREE.Mesh(seaGeo, oceanMat);
  seaMesh.name = `${opts.id}:ocean_sea`;
  seaMesh.position.set(0, opts.seaLevelY, 0);
  seaMesh.receiveShadow = true;
  seaMesh.castShadow = false;
  tags(seaMesh).surface = 'ocean';
  root.add(seaMesh);

  // 2. Sculpted near-shore coastal swell & breaking-ripple band hugging the seawall (-X)
  //    Subtle organic height relief catches glancing turquoise-to-white foam highlights naturally.
  const swellGeo = new THREE.PlaneGeometry(18.0, 96.0, 24, 96);
  swellGeo.rotateX(-Math.PI / 2);
  const pos = swellGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i); // -9 .. +9 (seaward = -9, seawall = +9)
    const lz = pos.getZ(i);
    // Smoothly feather elevation to 0 at outer & far edges so it merges invisibly into main sea plane
    const edgeX = THREE.MathUtils.smoothstep(lx, -9.0, -5.5) * (1.0 - THREE.MathUtils.smoothstep(lx, 8.2, 9.0));
    const edgeZ = THREE.MathUtils.smoothstep(lz, -48.0, -40.0) * (1.0 - THREE.MathUtils.smoothstep(lz, 40.0, 48.0));
    const mask = edgeX * edgeZ;
    const ripple =
      Math.sin(lx * 1.45 + Math.sin(lz * 0.22) * 1.1) * 0.038 +
      Math.cos(lz * 0.65 - lx * 0.85) * 0.022 +
      Math.sin(lz * 1.9 + lx * 2.1) * 0.010;
    pos.setY(i, 0.012 * mask + ripple * mask);
  }
  swellGeo.computeVertexNormals();
  const swellMesh = new THREE.Mesh(swellGeo, oceanMat);
  swellMesh.name = `${opts.id}:nearshore_swell`;
  swellMesh.position.set(opts.shoreX - 9.0, opts.seaLevelY, -21.0);
  swellMesh.receiveShadow = true;
  swellMesh.castShadow = false;
  root.add(swellMesh);

  stampAsset(root, 'anime6r/stylizedOcean', '1.0.0');
  return root;
}
