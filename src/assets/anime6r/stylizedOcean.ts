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
 * paired with a subtle shore-hugging stylized wave foam band along the concrete seawall.
 */
export function createStylizedOcean(
  lib: MaterialLibrary,
  opts: StylizedOceanOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;

  // Main horizon ocean plane (covers +-extent on X and Z so zero downward rays ever hit void)
  const seaGeo = new THREE.PlaneGeometry(opts.extent * 2, opts.extent * 2, 64, 64);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMesh = new THREE.Mesh(seaGeo, lib.get('ocean_sea'));
  seaMesh.name = `${opts.id}:ocean_sea`;
  seaMesh.position.set(0, opts.seaLevelY, 0);
  seaMesh.receiveShadow = true;
  seaMesh.castShadow = false;
  tags(seaMesh).surface = 'ocean';
  root.add(seaMesh);

  // Stylized coastal shore foam ribbon hugging the concrete seawall base
  const foamGeo = new THREE.PlaneGeometry(0.85, 76, 4, 40);
  foamGeo.rotateX(-Math.PI / 2);
  const pos = foamGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (x < 0) {
      pos.setX(i, x - 0.25 * Math.sin(z * 0.45) - 0.12 * Math.cos(z * 1.1));
    }
  }
  foamGeo.computeVertexNormals();
  const foamMesh = new THREE.Mesh(foamGeo, lib.get('railing_white'));
  foamMesh.name = `${opts.id}:shore_foam`;
  foamMesh.position.set(opts.shoreX - 0.55, opts.seaLevelY + 0.02, -21);
  foamMesh.receiveShadow = true;
  foamMesh.castShadow = false;
  root.add(foamMesh);

  stampAsset(root, 'anime6r/stylizedOcean', '1.0.0');
  return root;
}
