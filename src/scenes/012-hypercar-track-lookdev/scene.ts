import { loadStandardFerrariRig } from '@/assets/hypercar12r/carContract';
import { loadMoyuGt01Rig } from '@/assets/hypercar12r/moyuGt01Rig';
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';
import type { PaintSwatchId, PlanarReflectionSource } from '@/styles/photoreal-cinematic/ops';
import {
  buildHypercarSceneWithCar,
  type BuiltHypercarScene,
  type SceneRound,
} from './sceneCore';

export type { BuiltHypercarScene, SceneRound };
export { buildHypercarSceneWithCar, createUnderbodyContactShadow } from './sceneCore';
export type HypercarVehicleId = 'ferrari' | 'gt01';

/**
 * Assemble the complete `012-hypercar-track-lookdev` scene for any round (`r1`, `r2`, `r3`, `r5`, `r6`, `r7`)
 * using either the MIT Ferrari 458 (`ferrari`) or our 100% original Blender SubD `Moyu GT-01 Apex` (`gt01`).
 */
export async function buildHypercarScene(opts: {
  round: SceneRound;
  style?: HypercarStyleMode;
  swatch?: PaintSwatchId;
  vehicle?: HypercarVehicleId;
  reflectionSource?: PlanarReflectionSource | null;
}): Promise<BuiltHypercarScene> {
  const car = opts.vehicle === 'gt01' ? await loadMoyuGt01Rig() : await loadStandardFerrariRig();
  return buildHypercarSceneWithCar({
    car,
    round: opts.round,
    style: opts.style,
    swatch: opts.swatch,
    reflectionSource: opts.reflectionSource,
  });
}
