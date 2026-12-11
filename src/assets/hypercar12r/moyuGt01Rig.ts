import * as THREE from 'three';
import gt01GlbUrl from './models/moyu-gt01-normalized.glb?url';
import { loadStandardCarRigFromUrl, type StandardCarRig } from './carRigCore';

/**
 * Load our 100% original copyright-free Blender 5.3 Catmull-Clark SubD hypercar
 * **`Moyu GT-01 Apex`** (`moyu-gt01-normalized.glb`, MIT license, ~58K tris, ~1.7 MB)
 * into a fully articulated `StandardCarRig` (`chassisSpringGroup`, Ackermann `steerPivot -> spinHub`,
 * non-spinning sculpted Brembo calipers, articulated `STEER` wheel, and all 15 semantic slots).
 *
 * Imports ZERO third-party assets so standalone GT-01 bundles stay 100% original and ultra-lean!
 */
export async function loadMoyuGt01Rig(): Promise<StandardCarRig> {
  return loadStandardCarRigFromUrl({
    modelId: 'moyu-gt01-apex',
    glbUrl: gt01GlbUrl,
    // Blender STEER column faces +Y in Blender -> -Z in glTF
    steerSpinAxis: new THREE.Vector3(0, 0, 1),
  });
}
