import * as THREE from 'three/webgpu';
import { DirtyPlanarReflector, type MultiReceiverReflectorStats } from '@/runtime';

export type ReflectorPassStats = MultiReceiverReflectorStats;

export interface ReflectionSource {
  texture: THREE.Texture;
  strength: number;
}

export interface BoardwalkReflectorOptions {
  /** Enable camera-dirty caching (`true` in showcase so stationary camera costs 0 passes). */
  dirtyCache?: boolean;
  /** Mirror plane world Y (defaults to lower boardwalk deck 2.2 m). */
  planeY?: number;
  /** Resolution scale for the planar reflection RT (default 0.45). */
  resolutionScale?: number;
}

/**
 * WebGPU + WebGL2 safe multi-receiver planar reflector for wet boardwalk & terrace puddles,
 * backed by the unified L1 `DirtyPlanarReflector` runtime core (`@/runtime`).
 */
export class BoardwalkReflector {
  readonly source: ReflectionSource;
  readonly stats: ReflectorPassStats;
  private readonly core: DirtyPlanarReflector;

  constructor(camera: THREE.Camera, opts: BoardwalkReflectorOptions = {}) {
    this.core = new DirtyPlanarReflector(camera, {
      planeY: opts.planeY ?? 2.2,
      resolutionScale: opts.resolutionScale ?? 0.45,
      dirtyCache: opts.dirtyCache ?? false,
      idleRefreshFrames: 0,
      motionStride: 1,
      skyDomeName: 'coastalSkyDome',
    });
    this.stats = this.core.stats;
    this.source = {
      texture: this.core.texture,
      strength: 0.92,
    };
  }

  invalidate(): void {
    this.core.invalidate();
  }

  collectReceivers(root: THREE.Object3D): void {
    this.core.collectReceivers(root);
  }

  update(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    this.core.update(renderer, scene, camera);
  }
}
