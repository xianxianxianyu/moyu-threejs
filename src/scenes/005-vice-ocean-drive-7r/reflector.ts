import * as THREE from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import type { ReflectionSource } from '@/materials/vice7r/recipes';
import { DirtyPlanarReflector, type MultiReceiverReflectorStats } from '@/runtime';

export type ReflectorPassStats = MultiReceiverReflectorStats;

export interface RoadReflectorOpts {
  /** Enable camera-dirty caching (`true` in interactive showcase to skip stationary passes; `false` for deterministic still gates). */
  dirtyCache?: boolean;
  /** Optional resolution scale override (defaults to `ds.modes.pbr.reflector.resolutionScale`). */
  resolutionScale?: number;
}

/**
 * WebGL2-safe planar mirror for the wet carriageway, backed by the unified `DirtyPlanarReflector` runtime core.
 */
export class RoadReflector {
  readonly source: ReflectionSource;
  readonly stats: ReflectorPassStats;
  private readonly core: DirtyPlanarReflector;

  constructor(camera: THREE.Camera, opts: RoadReflectorOpts = {}) {
    const r = ds.modes.pbr.reflector;
    this.core = new DirtyPlanarReflector(camera, {
      planeY: r.planeY,
      resolutionScale: opts.resolutionScale ?? r.resolutionScale,
      dirtyCache: opts.dirtyCache ?? false,
      idleRefreshFrames: 0,
      motionStride: 1,
      skyDomeName: 'twilightSky',
    });
    this.stats = this.core.stats;
    this.source = {
      texture: this.core.texture,
      spread: r.streakSpread,
      taps: r.streakTaps,
      strength: r.strength,
    };
  }

  invalidate() {
    this.core.invalidate();
  }

  /** Every mesh whose material samples the mirror (tagged by the recipe builder). */
  collectReceivers(root: THREE.Object3D) {
    this.core.collectReceivers(root);
  }

  update(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.core.update(renderer, scene, camera);
  }
}
