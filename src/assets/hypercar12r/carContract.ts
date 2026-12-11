import * as THREE from 'three';
import ferrariGlbUrl from './models/ferrari-normalized.glb?url';
import {
  loadStandardCarRigFromUrl,
  type CarMaterialSlotName,
  type CarMaterialSlots,
  type StandardCarRig,
  type WheelRig,
} from './carRigCore';

export type { CarMaterialSlotName, CarMaterialSlots, StandardCarRig, WheelRig };
export { loadStandardCarRigFromUrl } from './carRigCore';

/**
 * Load and bind the normalized, uncompressed MIT Ferrari 458 Spider GLB into a fully articulated
 * `StandardCarRig` (`chassisSpringGroup`, Ackermann `steerPivot -> spinHub` wheels, non-spinning
 * Brembo calipers, and semantic `CarMaterialSlots`).
 *
 * Works 100% offline over `file://` with ZERO network requests and ZERO Draco WASM fetches.
 */
export async function loadStandardFerrariRig(): Promise<StandardCarRig> {
  return loadStandardCarRigFromUrl({
    modelId: 'ferrari-458-spider',
    glbUrl: ferrariGlbUrl,
    steerSpinAxis: new THREE.Vector3(0, 1, 0),
  });
}
