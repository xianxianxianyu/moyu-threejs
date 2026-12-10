import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { DirtyPlanarReflector, type MultiReceiverReflectorStats } from '@/runtime';
import type { TigerReflectionContext } from '../../materials/wukongTiger';

export interface BloodPoolReflectorOptions {
  /** Enable camera-dirty caching (`true` in showcase so stationary camera costs 0 passes). */
  dirtyCache?: boolean;
  /** Mirror plane world Y (blood pool surface `0.0`). */
  planeY?: number;
  /** Render target resolution scale (default `0.5` for razor-sharp mirror blood reflections). */
  resolutionScale?: number;
}

/**
 * WebGPU + WebGL2 safe planar mirror reflector for the sunken crimson blood pool,
 * backed by Q1 `DirtyPlanarReflector` (`receiverDrawsInPass === 0`).
 */
export class BloodPoolReflector {
  readonly source: TigerReflectionContext;
  readonly stats: MultiReceiverReflectorStats;
  private readonly core: DirtyPlanarReflector;

  constructor(camera: THREE.Camera, opts: BloodPoolReflectorOptions = {}) {
    this.core = new DirtyPlanarReflector(camera, {
      planeY: opts.planeY ?? 0.0,
      resolutionScale: opts.resolutionScale ?? 0.5,
      dirtyCache: opts.dirtyCache ?? true,
      idleRefreshFrames: 0,
      motionStride: 1,
      skyDomeName: 'tigerSkyDome',
    });
    this.stats = this.core.stats;
    this.source = {
      texture: this.core.texture,
      strength: 0.94,
    };
  }

  get passesRendered(): number {
    return this.core.passesRendered;
  }

  get virtualCamera(): THREE.Camera {
    return this.core.reflectorNode.reflector.getVirtualCamera(new THREE.PerspectiveCamera());
  }

  setReflectorLayer(camera: THREE.Camera, layer: number): void {
    this.core.reflectorNode.reflector.getVirtualCamera(camera).layers.set(layer);
  }

  invalidate(): void {
    this.core.invalidate();
  }

  collectReceivers(root: THREE.Object3D): void {
    this.core.collectReceivers(root);
  }

  update(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): boolean {
    return this.core.update(renderer, scene, camera);
  }
}
