import { MeshStandardNodeMaterial, MeshPhysicalNodeMaterial } from 'three/webgpu';
import { color } from 'three/tsl';
import manifest from '../materials/manifest.json';
import { lintMaterialRecipe, resolveColor } from '../design-system/lint';
import { microBump, fresnelRim, heightRamp } from '../tsl-layers';

export function createMaterial(id: string, overrides: any = {}) {
  const recipeDef = (manifest as any)[id];
  if (!recipeDef) throw new Error(`Material ${id} not found in manifest`);
  
  // Clone recipe base
  const recipe = { ...recipeDef };
  recipe.base = { ...recipe.base, ...overrides };

  // Lint
  const { warnings } = lintMaterialRecipe(recipe);
  if (warnings.length > 0) {
    if (typeof window !== 'undefined') {
        (window as any).__LINT_WARNINGS__ = (window as any).__LINT_WARNINGS__ || [];
        (window as any).__LINT_WARNINGS__.push(...warnings);
    }
  }

  // Check if we need Physical or Standard
  const needsPhysical = recipe.base.clearcoat !== undefined || recipe.base.transmission !== undefined;
  const mat = needsPhysical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();

  const resolvedColor = resolveColor(recipe.base.color);
  if (resolvedColor) {
    mat.colorNode = color(resolvedColor);
  }

  if (recipe.base.roughness !== undefined) mat.roughness = recipe.base.roughness;
  if (recipe.base.metalness !== undefined) mat.metalness = recipe.base.metalness;
  
  if (needsPhysical) {
    const physMat = mat as MeshPhysicalNodeMaterial;
    if (recipe.base.clearcoat !== undefined) physMat.clearcoat = recipe.base.clearcoat;
    if (recipe.base.clearcoatRoughness !== undefined) physMat.clearcoatRoughness = recipe.base.clearcoatRoughness;
    if (recipe.base.transmission !== undefined) physMat.transmission = recipe.base.transmission;
    if (recipe.base.ior !== undefined) physMat.ior = recipe.base.ior;
    if (recipe.base.thickness !== undefined) physMat.thickness = recipe.base.thickness;
  }

  if (recipe.base.transparent) {
    mat.transparent = true;
    mat.opacity = recipe.base.opacity ?? 1.0;
  }

  // Apply Layers
  if (recipe.layers) {
    recipe.layers.forEach((layer: any) => {
      if (layer.type === 'microBump') {
         mat.normalNode = microBump(layer.scale, layer.strength);
      }
      if (layer.type === 'fresnelRim' && mat.colorNode) {
         mat.colorNode = fresnelRim(mat.colorNode, resolveColor(layer.color) || '#ffffff', layer.intensity);
      }
      if (layer.type === 'heightRamp' && mat.colorNode) {
         mat.colorNode = heightRamp(mat.colorNode, resolveColor(layer.bottomColor) || '#000000', layer.bottomY, layer.topY);
      }
    });
  }

  return mat;
}
