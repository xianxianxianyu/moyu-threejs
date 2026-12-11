import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { DirtyPlanarReflector, type MultiReceiverReflectorStats } from '@/runtime';
import type { PlanarReflectionSource } from '@/styles/photoreal-cinematic/ops';
import ds from '@/design-system/hypercar-track-lookdev.json';

export interface TrackReflectorHandle {
  readonly source: PlanarReflectionSource;
  readonly stats: MultiReceiverReflectorStats;
  readonly passesRendered: number;
  collectReceivers(root: THREE.Object3D): void;
  invalidate(): void;
  update(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): boolean;
}

/**
 * WebGL2-safe multi-receiver wet tarmac planar reflector backed by Q1 `DirtyPlanarReflector`.
 * Skips redundant mirror passes when the camera and car are stationary (`idleDelta === 0`)
 * and refreshes live during orbit drags, driving, or style switches (`receiverDrawsInPass === 0`).
 */
export function createTrackReflector(
  camera: THREE.Camera,
  opts: { dirtyCache?: boolean; resolutionScale?: number } = {},
): TrackReflectorHandle {
  const r = ds.reflector;
  const core = new DirtyPlanarReflector(camera, {
    planeY: r.planeY,
    resolutionScale: opts.resolutionScale ?? r.resolutionScale,
    dirtyCache: opts.dirtyCache ?? true,
    idleRefreshFrames: 0,
    motionStride: 1,
    skyDomeName: 'circuitSkyDome',
  });

  const source: PlanarReflectionSource = {
    texture: core.texture,
    spread: r.streakSpread,
    taps: r.streakTaps,
    strength: r.strength,
  };

  return {
    source,
    stats: core.stats,
    get passesRendered() {
      return core.passesRendered;
    },
    collectReceivers(root) {
      core.collectReceivers(root);
    },
    invalidate() {
      core.invalidate();
    },
    update(renderer, scene, cam) {
      return core.update(renderer, scene, cam);
    },
  };
}
