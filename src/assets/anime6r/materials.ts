import * as THREE from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';

export type Slot = keyof typeof ds.materials;
export type Mode = 'whitebox' | 'blockout' | 'clay' | 'pbr';

export interface SlotSpec {
  class: 'dielectric' | 'metal' | 'glass' | 'foliage' | 'water' | 'emissive';
  albedo: string;
  roughness: number;
  recipe: string;
  params?: Record<string, number>;
}

export function slotSpec(slot: Slot): SlotSpec {
  return ds.materials[slot] as SlotSpec;
}

export type RecipeBuilderFn = (
  slot: Slot,
  spec: SlotSpec,
) => { material: THREE.Material; recipeId: string; layers: string[]; normalWrites: number };

/**
 * Mode-aware material library for 006-shinkai-coastal-anime:
 * - whitebox (R1): matte pale architectural block colors
 * - blockout (R2): flat matte palette colors matching anime-6r.json slots
 * - clay (R3): neutral matte #9a9a9a roughness 0.78 clay override for pure lighting & shadow value study
 * - pbr (R4+): TSL anime-painterly recipes backed by VolumeNoiseLUT
 */
export class MaterialLibrary {
  readonly mode: Mode;
  private readonly cache = new Map<string, THREE.Material>();
  private readonly recipeBuilder?: RecipeBuilderFn;

  constructor(mode: Mode, recipeBuilder?: RecipeBuilderFn) {
    this.mode = mode;
    this.recipeBuilder = recipeBuilder;
  }

  get(slot: Slot): THREE.Material {
    const existing = this.cache.get(slot);
    if (existing) return existing;

    const spec = slotSpec(slot);
    let mat: THREE.Material;

    if (this.mode === 'clay') {
      const clay = ds.modes.clay;
      mat = new THREE.MeshStandardNodeMaterial({
        color: new THREE.Color(clay.albedo),
        roughness: clay.roughness,
        metalness: clay.metalness,
        side: spec.class === 'foliage' ? THREE.DoubleSide : THREE.FrontSide,
      });
    } else if (this.mode === 'pbr' && this.recipeBuilder) {
      const built = this.recipeBuilder(slot, spec);
      mat = built.material;
      mat.userData.recipe = built.recipeId;
      mat.userData.layers = built.layers;
      mat.userData.normalWrites = built.normalWrites;
    } else {
      const metalness = spec.class === 'metal' ? 0.55 : 0.0;
      const roughness =
        this.mode === 'whitebox'
          ? 0.86
          : spec.class === 'water' || spec.class === 'glass'
            ? 0.16
            : Math.max(0.45, spec.roughness);
      mat = new THREE.MeshStandardNodeMaterial({
        color: new THREE.Color(spec.albedo),
        roughness,
        metalness,
        side: spec.class === 'foliage' ? THREE.DoubleSide : THREE.FrontSide,
      });
    }

    mat.name = `${this.mode}:${slot}`;
    this.cache.set(slot, mat);
    return mat;
  }

  /** Helper for R1 whitebox materials by semantic category. */
  whitebox(kind: keyof typeof ds.modes.whitebox.colors): THREE.Material {
    const key = `wb:${kind}`;
    const existing = this.cache.get(key);
    if (existing) return existing;
    const mat = new THREE.MeshStandardNodeMaterial({
      color: new THREE.Color(ds.modes.whitebox.colors[kind]),
      roughness: 0.85,
      metalness: 0.0,
    });
    mat.name = key;
    this.cache.set(key, mat);
    return mat;
  }

  allMaterials(): THREE.Material[] {
    return [...this.cache.values()];
  }
}
