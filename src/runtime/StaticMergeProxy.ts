import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface StaticMergeProxyStats {
  sourceDrawables: number;
  sourceTriangles: number;
  proxyDrawables: number;
  proxyTriangles: number;
  merged: { meshes: number; into: number };
  kept: { instanced: number; sprites: number };
  /** Source drawables per user-supplied category. */
  categories: Record<string, number>;
  /** World-space AABB `[minX, minY, minZ, maxX, maxY, maxZ]` of all drawables, source vs proxy (lossless bake check). */
  bounds: { source: number[]; proxy: number[] };
}

export interface StaticMergeProxyOptions {
  /** Classify a drawable into an inventory category for stats and layer/chunk rules. */
  getCategory?: (obj: THREE.Object3D) => string;
  /** Compute the Three.js `layers.mask` bitfield for a drawable (defaults to `obj.layers.mask`). */
  getLayerMask?: (obj: THREE.Mesh | THREE.Sprite, category: string) => number;
  /**
   * Optional spatial chunk key for a static mesh (e.g. street Z-chunk for spot-shadow culling).
   * Return `'all'` or omit to merge all compatible meshes sharing the same material & flags.
   */
  getChunkKey?: (mesh: THREE.Mesh, layerMask: number, worldBounds: THREE.Box3, category: string) => string;
  /** Optional predicate to exclude objects (e.g. dynamic VFX or sky domes) from the proxy. */
  shouldSkip?: (obj: THREE.Mesh | THREE.Sprite) => boolean;
  /**
   * Vertex attribute name written with pre-merge local positions whenever `material.userData.assetLocal` is truthy.
   * Defaults to `'assetLocal'`.
   */
  assetLocalAttribute?: string;
  /**
   * Attributes retained before merging (defaults to `['position', 'normal', 'uv']`).
   * Extra attributes are stripped so geometries with differing vertex layouts still merge cleanly.
   */
  keepAttributes?: ReadonlyArray<string>;
}

function trianglesOf(o: THREE.Mesh | THREE.Sprite): number {
  const g = o.geometry;
  const n = (g.index ? g.index.count : g.attributes.position.count) / 3;
  const count = (o as THREE.InstancedMesh).isInstancedMesh || (o as THREE.Sprite).isSprite
    ? ((o as THREE.InstancedMesh).count ?? 1)
    : 1;
  return n * Math.max(1, count);
}

function bakeGeometry(
  mesh: THREE.Mesh,
  keepSet: ReadonlySet<string>,
  assetLocalAttr: string,
): THREE.BufferGeometry {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
  for (const name of Object.keys(src.attributes)) {
    if (!keepSet.has(name)) src.deleteAttribute(name);
  }
  if (keepSet.has('uv') && !src.attributes.uv) {
    src.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(src.attributes.position.count * 2), 2));
  }
  if ((mesh.material as THREE.Material).userData?.assetLocal) {
    src.setAttribute(assetLocalAttr, src.attributes.position.clone());
  }
  src.applyMatrix4(mesh.matrixWorld);
  return src;
}

/**
 * Non-destructive static mesh merge/batch proxy builder.
 *
 * Leaves the source scene graph untouched (preserving hierarchy, tags, inventory anchors, and verification gates)
 * while producing an optimized render proxy:
 *  - static meshes are baked into world space and merged per `(material, castShadow, receiveShadow, layerMask, renderOrder, chunkKey)`,
 *  - instanced meshes and sprites are cloned in world space with their layer masks preserved,
 *  - materials flagged `userData.assetLocal` retain pre-merge local coordinates in `assetLocalAttribute` so local-space shaders remain lossless.
 */
export class StaticMergeProxy {
  readonly root: THREE.Group;
  readonly stats: StaticMergeProxyStats;

  private constructor(root: THREE.Group, stats: StaticMergeProxyStats) {
    this.root = root;
    this.stats = stats;
  }

  static build(source: THREE.Object3D, opts: StaticMergeProxyOptions = {}): StaticMergeProxy {
    source.updateMatrixWorld(true);
    const assetLocalAttr = opts.assetLocalAttribute ?? 'assetLocal';
    const keepSet = new Set<string>(opts.keepAttributes ?? ['position', 'normal', 'uv']);
    const getCategory = opts.getCategory ?? (() => 'default');
    const getLayerMask = opts.getLayerMask ?? ((o) => o.layers.mask);
    const getChunkKey = opts.getChunkKey ?? (() => 'all');

    const root = new THREE.Group();
    root.name = `${source.name || 'scene'}:proxy`;

    const bins = new Map<string, {
      mat: THREE.Material;
      cast: boolean;
      recv: boolean;
      mask: number;
      order: number;
      geos: THREE.BufferGeometry[];
    }>();

    const stats: StaticMergeProxyStats = {
      sourceDrawables: 0,
      sourceTriangles: 0,
      proxyDrawables: 0,
      proxyTriangles: 0,
      merged: { meshes: 0, into: 0 },
      kept: { instanced: 0, sprites: 0 },
      categories: {},
      bounds: { source: [], proxy: [] },
    };

    const srcBox = new THREE.Box3();
    const tmp = new THREE.Box3();

    const keepDynamicOrInstanced = (o: THREE.Mesh | THREE.Sprite, cat: string) => {
      const c = o.clone(false) as THREE.Mesh | THREE.Sprite;
      const g = c.geometry;
      if ((c.material as THREE.Material).userData?.assetLocal && !g.attributes[assetLocalAttr]) {
        g.setAttribute(assetLocalAttr, g.attributes.position.clone());
      }
      o.matrixWorld.decompose(c.position, c.quaternion, c.scale);
      if ((o as THREE.Sprite).isSprite) {
        (c as THREE.Sprite).count = (o as THREE.Sprite).count;
        stats.kept.sprites++;
      } else {
        stats.kept.instanced++;
      }
      c.layers.mask = getLayerMask(o, cat);
      root.add(c);
    };

    source.traverse((o) => {
      const mesh = o as THREE.Mesh;
      const sprite = o as THREE.Sprite;
      if (!mesh.isMesh && !sprite.isSprite) return;
      if (opts.shouldSkip?.(mesh)) return;

      const cat = getCategory(o);
      stats.sourceDrawables++;
      stats.sourceTriangles += trianglesOf(mesh);
      stats.categories[cat] = (stats.categories[cat] ?? 0) + 1;

      if (mesh.isMesh) {
        tmp.setFromObject(mesh);
        srcBox.union(tmp);
      }

      if (sprite.isSprite || (mesh as THREE.InstancedMesh).isInstancedMesh) {
        keepDynamicOrInstanced(mesh, cat);
        return;
      }

      const mat = mesh.material as THREE.Material;
      const mask = getLayerMask(mesh, cat);
      const chunk = getChunkKey(mesh, mask, tmp, cat);
      const key = `${mat.id}|${+mesh.castShadow}|${+mesh.receiveShadow}|${mask}|${mesh.renderOrder}|${chunk}`;
      let bin = bins.get(key);
      if (!bin) {
        bin = { mat, cast: mesh.castShadow, recv: mesh.receiveShadow, mask, order: mesh.renderOrder, geos: [] };
        bins.set(key, bin);
      }
      bin.geos.push(bakeGeometry(mesh, keepSet, assetLocalAttr));
      stats.merged.meshes++;
    });

    for (const [key, b] of bins) {
      const g = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!g) throw new Error(`StaticMergeProxy merge failed for ${b.mat.name} (${key})`);
      for (const x of b.geos) if (x !== g) x.dispose();
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, b.mat);
      m.name = `proxy:${b.mat.name}`;
      m.castShadow = b.cast;
      m.receiveShadow = b.recv;
      m.renderOrder = b.order;
      m.layers.mask = b.mask;
      m.matrixAutoUpdate = false;
      root.add(m);
      stats.merged.into++;
    }

    const proxyBox = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(o as THREE.Sprite).isSprite) return;
      stats.proxyDrawables++;
      stats.proxyTriangles += trianglesOf(m);
      if (m.isMesh) proxyBox.union(tmp.setFromObject(m));
    });

    stats.bounds = {
      source: [...srcBox.min.toArray(), ...srcBox.max.toArray()].map((v) => +v.toFixed(3)),
      proxy: [...proxyBox.min.toArray(), ...proxyBox.max.toArray()].map((v) => +v.toFixed(3)),
    };

    return new StaticMergeProxy(root, stats);
  }
}

export function buildStaticMergeProxy(
  source: THREE.Object3D,
  opts: StaticMergeProxyOptions = {},
): StaticMergeProxy {
  return StaticMergeProxy.build(source, opts);
}

/** Enable a set of render layers on a viewing camera (e.g. main + mainOnly). */
export function enableCameraLayers(camera: THREE.Camera, layers: ReadonlyArray<number>): void {
  for (const layer of layers) camera.layers.enable(layer);
}
