import * as THREE from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import { buildRecipe } from '@/materials/vice7r/recipes';
import type { BuiltMaterial, RecipeEnv } from '@/materials/vice7r/recipes';

export type Slot = keyof typeof ds.materials;
export type Mode = 'whitebox' | 'blockout' | 'clay' | 'silhouette' | 'pbr';

interface SlotSpec {
  class: 'dielectric' | 'metal' | 'glass' | 'emissive' | 'foliage';
  albedo: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  emissive?: string;
  intensity?: number;
  recipe: string;
  params?: Record<string, number | number[]>;
}

export function slotSpec(slot: Slot): SlotSpec {
  return ds.materials[slot] as SlotSpec;
}

/**
 * One material per slot per mode. The mode is the single switch that turns the same
 * asset geometry into whitebox / L0 blockout / neutral clay / silhouette / full vice7r PBR renders.
 */
export class MaterialLibrary {
  private cache = new Map<Slot, THREE.Material>();
  /** pbr mode: the recipe build record per slot (layers, normal writes, roughness node) for the gates. */
  readonly built = new Map<Slot, BuiltMaterial>();
  constructor(readonly mode: Mode, private readonly env?: RecipeEnv) {}

  get(slot: Slot): THREE.Material {
    let m = this.cache.get(slot);
    if (!m) {
      m = this.create(slot);
      m.name = `${this.mode}:${slot}`;
      this.cache.set(slot, m);
    }
    return m;
  }

  private create(slot: Slot): THREE.Material {
    const s = slotSpec(slot);
    if (this.mode === 'pbr') {
      if (!this.env) throw new Error('pbr MaterialLibrary needs a RecipeEnv');
      const b = buildRecipe(s.recipe, { albedo: s.albedo, emissive: s.emissive, intensity: s.intensity, params: s.params ?? {} }, this.env);
      b.material.userData.recipe = s.recipe;
      b.material.userData.reflective = b.reflective;
      this.built.set(slot, b);
      return b.material;
    }
    const side = s.class === 'foliage' ? THREE.DoubleSide : THREE.FrontSide;
    if (this.mode === 'silhouette') {
      return new THREE.MeshBasicNodeMaterial({ color: ds.modes.silhouette.foreground, side });
    }
    if (this.mode === 'whitebox') {
      return new THREE.MeshStandardNodeMaterial({ color: ds.modes.whitebox.albedo, roughness: ds.modes.whitebox.roughness, metalness: 0, side });
    }
    if (s.class === 'emissive') {
      const intensity = this.mode === 'blockout' ? ds.modes.blockout.emissiveIntensity : (s.intensity ?? 1);
      return new THREE.MeshStandardNodeMaterial({ color: 0x000000, emissive: s.emissive ?? s.albedo, emissiveIntensity: intensity, roughness: 0.4, metalness: 0 });
    }
    if (this.mode === 'clay') {
      const c = ds.modes.clay;
      if (s.class === 'glass') {
        return new THREE.MeshStandardNodeMaterial({ color: c.albedo, roughness: c.roughness, metalness: 0, transparent: true, opacity: c.glassOpacity, depthWrite: false });
      }
      return new THREE.MeshStandardNodeMaterial({ color: c.albedo, roughness: c.roughness, metalness: c.metalness, side });
    }
    // blockout: flat L0 colour, matte, no metal
    const b = ds.modes.blockout;
    if (s.class === 'glass') {
      return new THREE.MeshStandardNodeMaterial({ color: s.albedo, roughness: b.roughness, metalness: 0, transparent: true, opacity: b.glassOpacity, depthWrite: false });
    }
    return new THREE.MeshStandardNodeMaterial({ color: s.albedo, roughness: b.roughness, metalness: b.metalness, side });
  }
}
