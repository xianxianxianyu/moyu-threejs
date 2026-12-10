import * as THREE from 'three';
import { MeshBasicNodeMaterial, NodeFrame, type ReflectorNode, type WebGPURenderer } from 'three/webgpu';
import { reflector } from 'three/tsl';

export interface DirtyPlanarReflectorOptions {
  /**
   * When camera is stationary, optionally re-render every N frames (e.g. for animated emissives).
   * `0` (default) = pure camera-dirty caching (0 reflection passes while camera is stationary).
   */
  idleRefreshFrames?: number;
  /** When camera is moving, render every N frames (`1` = every frame for zero reflection lag). */
  motionStride?: number;
}

export interface DirtyReflectorHandle {
  /** Force a fresh planar reflection render on the next frame (e.g. after lighting/mood change). */
  invalidate(): void;
  /** Total reflection passes rendered so far. */
  readonly passesRendered: number;
}

class CameraDirtyTracker {
  private readonly lastWorld = new Float32Array(16);
  private readonly lastProj = new Float32Array(16);
  private readonly size = new THREE.Vector2();
  private lastW = -1;
  private lastH = -1;
  private dirty = true;
  private idleFrames = 0;
  private motionFrames = 0;
  private readonly idleStride: number;
  private readonly motionStride: number;

  constructor(opts: DirtyPlanarReflectorOptions = {}) {
    this.idleStride = opts.idleRefreshFrames ?? 0;
    this.motionStride = opts.motionStride ?? 1;
  }

  invalidate(): void {
    this.dirty = true;
  }

  private matChanged(a: Float32Array, b: ArrayLike<number>): boolean {
    for (let i = 0; i < 16; i++) {
      if (Math.abs(a[i] - b[i]) > 1e-5) return true;
    }
    return false;
  }

  shouldRender(camera: THREE.Camera, renderer: { getDrawingBufferSize(target: THREE.Vector2): THREE.Vector2 }, hasOutput: boolean): boolean {
    renderer.getDrawingBufferSize(this.size);
    const resized = this.size.width !== this.lastW || this.size.height !== this.lastH;
    const moved =
      this.matChanged(this.lastWorld, camera.matrixWorld.elements) ||
      this.matChanged(this.lastProj, camera.projectionMatrix.elements);

    let renderNow = this.dirty || resized || !hasOutput;
    if (!renderNow && moved) {
      this.motionFrames++;
      if (this.motionFrames >= this.motionStride) {
        renderNow = true;
        this.motionFrames = 0;
      }
    } else if (!renderNow && this.idleStride > 0) {
      this.idleFrames++;
      if (this.idleFrames >= this.idleStride) {
        renderNow = true;
        this.idleFrames = 0;
      }
    }

    if (!renderNow) return false;

    this.dirty = false;
    this.idleFrames = 0;
    this.lastW = this.size.width;
    this.lastH = this.size.height;
    this.lastWorld.set(camera.matrixWorld.elements);
    this.lastProj.set(camera.projectionMatrix.elements);
    return true;
  }
}

/**
 * Attach a camera-dirty planar reflection cache directly to an existing TSL `ReflectorNode`.
 * Re-renders live on every frame while orbiting/tweening, on viewport resize, or after `invalidate()`,
 * and skips redundant reflection passes while the camera is stationary.
 */
export function attachDirtyPlanarReflector(
  mirror: ReflectorNode,
  opts: DirtyPlanarReflectorOptions = {},
): DirtyReflectorHandle {
  const base = mirror.reflector;
  const origUpdateBefore = base.updateBefore.bind(base);
  const tracker = new CameraDirtyTracker(opts);
  let passesRendered = 0;

  base.updateBefore = ((frame: Parameters<typeof origUpdateBefore>[0]) => {
    const { camera, renderer } = frame;
    if (!camera || !renderer) return origUpdateBefore(frame);
    if (!tracker.shouldRender(camera, renderer, Boolean(base.hasOutput))) return;
    passesRendered++;
    return origUpdateBefore(frame);
  }) as typeof base.updateBefore;

  return {
    invalidate() {
      tracker.invalidate();
    },
    get passesRendered() {
      return passesRendered;
    },
  };
}

export interface MultiReceiverReflectorOptions extends DirtyPlanarReflectorOptions {
  /** Mirror plane world Y coordinate (default `0`). */
  planeY?: number;
  /** Mirror render target resolution scale (default `0.5`). */
  resolutionScale?: number;
  /** Enable camera-dirty caching (`true` = skip stationary re-renders; `false` = render every `update()` call). */
  dirtyCache?: boolean;
  /** Optional scene object name for a sky dome hidden during the oblique mirror pass (swapped to `scene.environment`). */
  skyDomeName?: string;
}

export interface MultiReceiverReflectorStats {
  receivers: number;
  receiverDrawsInPass: number;
  receiverDrawsMain: number;
  passes: number;
}

/**
 * WebGL2-safe multi-receiver planar reflector with optional camera-dirty caching.
 *
 * Unlike embedding a `ReflectorNode` directly inside multiple materials (which causes GL feedback loops
 * when >1 receiver material samples the same render target), receivers sample `this.texture` through plain
 * texture nodes while `update()` hides all registered receiver meshes during the mirror pass.
 */
export class DirtyPlanarReflector implements DirtyReflectorHandle {
  readonly texture: THREE.Texture;
  readonly stats: MultiReceiverReflectorStats = {
    receivers: 0,
    receiverDrawsInPass: 0,
    receiverDrawsMain: 0,
    passes: 0,
  };

  private readonly node: ReflectorNode;
  private readonly frame = new NodeFrame();
  private readonly dummy = new MeshBasicNodeMaterial();
  private readonly tracker: CameraDirtyTracker;
  private readonly dirtyCache: boolean;
  private readonly skyDomeName?: string;
  private receivers: THREE.Mesh[] = [];
  private inPass = false;
  private hasRenderedOnce = false;

  constructor(camera: THREE.Camera, opts: MultiReceiverReflectorOptions = {}) {
    this.node = reflector({ resolutionScale: opts.resolutionScale ?? 0.5, bounces: false });
    this.dirtyCache = opts.dirtyCache ?? true;
    this.skyDomeName = opts.skyDomeName;
    this.tracker = new CameraDirtyTracker(opts);

    const target = this.node.target;
    target.rotation.x = -Math.PI / 2;
    target.position.y = opts.planeY ?? 0;
    target.updateMatrixWorld(true);

    const base = this.node.reflector;
    this.texture = base.getRenderTarget(base.getVirtualCamera(camera)).texture;
  }

  get reflectorNode(): ReflectorNode {
    return this.node;
  }

  get passesRendered(): number {
    return this.stats.passes;
  }

  invalidate(): void {
    this.tracker.invalidate();
  }

  /** Collect every mesh whose material has `userData.reflective` (or matches a custom predicate). */
  collectReceivers(root: THREE.Object3D, predicate?: (mesh: THREE.Mesh) => boolean): void {
    this.receivers = [];
    const match = predicate ?? ((m: THREE.Mesh) => Boolean((m.material as THREE.Material).userData?.reflective));
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !match(m)) return;
      this.receivers.push(m);
      m.onBeforeRender = () => {
        if (this.inPass) this.stats.receiverDrawsInPass++;
        else this.stats.receiverDrawsMain++;
      };
    });
    this.stats.receivers = this.receivers.length;
  }

  update(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): boolean {
    if (this.dirtyCache && !this.tracker.shouldRender(camera, renderer, this.hasRenderedOnce)) {
      return false;
    }

    const prev = this.receivers.map((m) => m.visible);
    for (const m of this.receivers) m.visible = false;

    const sky = this.skyDomeName ? scene.getObjectByName(this.skyDomeName) : undefined;
    const bg = scene.background;
    if (sky && scene.environment) {
      sky.visible = false;
      scene.background = scene.environment;
    }

    this.frame.renderer = renderer;
    this.frame.scene = scene;
    this.frame.camera = camera;
    this.frame.material = this.dummy;
    this.inPass = true;
    this.node.reflector.updateBefore(this.frame);
    this.inPass = false;

    this.receivers.forEach((m, i) => {
      m.visible = prev[i];
    });
    if (sky) sky.visible = true;
    scene.background = bg;

    this.hasRenderedOnce = true;
    this.stats.passes++;
    return true;
  }
}
