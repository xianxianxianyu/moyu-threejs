import * as THREE from 'three';
import ferrariGlbUrl from './models/ferrari-normalized.glb?url';
import ferrariArticulatedGlbUrl from './models/ferrari-articulated.glb?url';
import ferrariArticulatedJointsJson from './models/ferrari-articulated.joints.json';
import {
  assertIndustrialAssemblyManifest,
  type IndustrialAssemblyManifest,
} from '@/assets/vehicles/contract/industrialAssembly';
import {
  loadStandardCarRigFromUrl,
  type CarMaterialSlotName,
  type CarMaterialSlots,
  type StandardCarRig,
  type WheelRig,
} from './carRigCore';

export type { CarMaterialSlotName, CarMaterialSlots, StandardCarRig, WheelRig };
export { loadStandardCarRigFromUrl } from './carRigCore';

export interface ArticulatedFerrariRigBundle {
  readonly rig: StandardCarRig;
  readonly manifest: IndustrialAssemblyManifest;
}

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

/**
 * Load and bind the Level 2 Surgically Articulated MIT Ferrari 458 Spider GLB (`ferrari-articulated.glb`)
 * alongside its validated Q2 `IndustrialAssemblyManifest` (`ferrari-articulated.joints.json`)
 * containing opening `DOOR_L`, `DOOR_R`, `HOOD`, `ENGINE_DECK`, `WING_ACTIVE`, sculpted `ENGINE_V8`,
 * and 4-corner double-wishbone `SUSPENSION_FL..RR`.
 */
export async function loadArticulatedFerrariRig(): Promise<ArticulatedFerrariRigBundle> {
  assertIndustrialAssemblyManifest(ferrariArticulatedJointsJson);
  const rig = await loadStandardCarRigFromUrl({
    modelId: 'ferrari-458-spider-l2',
    glbUrl: ferrariArticulatedGlbUrl,
    steerSpinAxis: new THREE.Vector3(0, 1, 0),
  });
  return {
    rig,
    manifest: ferrariArticulatedJointsJson,
  };
}
