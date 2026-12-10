import * as THREE from 'three';

type ShadowCastingLight = THREE.DirectionalLight | THREE.PointLight | THREE.SpotLight;

export interface StaticShadowBakerOptions {
  /**
   * Optional per-light shadow-camera layer assignment.
   * Return a single layer index or array of layer indices to restrict which scene meshes
   * cast shadows into that light's shadow map, or `undefined` to leave the light's layers untouched.
   */
  layerForLight?: (light: ShadowCastingLight) => number | readonly number[] | undefined;
  /** Optional predicate to include/exclude specific shadow-casting lights (defaults to all `castShadow` lights). */
  includeLight?: (light: ShadowCastingLight) => boolean;
}

export interface StaticShadowBakerHandle {
  readonly lights: ReadonlyArray<ShadowCastingLight>;
  /** Mark every managed static shadow map dirty so it re-bakes on the next frame. */
  rebakeAll(): void;
  /** Mark only directional key lights dirty (e.g. when switching sun/moon time-of-day presets). */
  rebakeKey(): void;
  /** Mark managed lights matching a predicate dirty. */
  rebakeWhere(predicate: (light: ShadowCastingLight) => boolean): void;
}

function isShadowCastingLight(o: THREE.Object3D): o is ShadowCastingLight {
  const l = o as Partial<ShadowCastingLight>;
  return Boolean(l.isLight && l.castShadow && l.shadow);
}

/**
 * Freezes static shadow-casting lights for true single-bake shadow maps on both WebGPURenderer (ShadowNode)
 * and WebGL2, with optional per-light shadow-caster layer filtering.
 *
 * Shadows bake once on the initial frame (0 shadow passes/frame in steady state) and re-bake on demand
 * via `rebakeAll()` or `rebakeKey()`.
 */
export class StaticShadowBaker implements StaticShadowBakerHandle {
  readonly lights: ReadonlyArray<ShadowCastingLight>;

  private constructor(lights: ShadowCastingLight[]) {
    this.lights = lights;
  }

  static install(scene: THREE.Scene, opts: StaticShadowBakerOptions = {}): StaticShadowBaker {
    const managed: ShadowCastingLight[] = [];
    scene.traverse((o) => {
      if (!isShadowCastingLight(o)) return;
      if (opts.includeLight && !opts.includeLight(o)) return;
      o.shadow.autoUpdate = false;
      o.shadow.needsUpdate = true;
      if (opts.layerForLight) {
        const layers = opts.layerForLight(o);
        if (typeof layers === 'number') {
          o.shadow.camera.layers.set(layers);
        } else if (Array.isArray(layers) && layers.length > 0) {
          o.shadow.camera.layers.disableAll();
          for (const layer of layers) o.shadow.camera.layers.enable(layer);
        }
      }
      managed.push(o);
    });
    return new StaticShadowBaker(managed);
  }

  rebakeAll(): void {
    for (const l of this.lights) l.shadow.needsUpdate = true;
  }

  rebakeKey(): void {
    for (const l of this.lights) {
      if ((l as THREE.DirectionalLight).isDirectionalLight) l.shadow.needsUpdate = true;
    }
  }

  rebakeWhere(predicate: (light: ShadowCastingLight) => boolean): void {
    for (const l of this.lights) {
      if (predicate(l)) l.shadow.needsUpdate = true;
    }
  }
}

export function createStaticShadowBaker(
  scene: THREE.Scene,
  opts: StaticShadowBakerOptions = {},
): StaticShadowBakerHandle {
  return StaticShadowBaker.install(scene, opts);
}
