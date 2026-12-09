import { MeshStandardNodeMaterial, MeshPhysicalNodeMaterial } from 'three/webgpu';
import { color, texture, normalMap, vec2 } from 'three/tsl';
import manifest from '../materials/manifest.json';
import { lintMaterialRecipe, resolveColor } from '../design-system/lint';
import { microBump, fresnelRim, heightRamp } from '../tsl-layers';
import { worldMoss, wetPuddle, weatheringGrime, bronzePatina } from '../tsl-layers';
import { getProceduralMap } from './proceduralMaps';

export function createMaterial(id: string, overrides: any = {}) {
  const recipeDef = (manifest as any)[id];
  if (!recipeDef) throw new Error(`Material ${id} not found in manifest`);
  
  const recipe = { ...recipeDef };
  recipe.base = { ...recipe.base, ...overrides };

  const { warnings } = lintMaterialRecipe(recipe);
  if (warnings.length > 0) {
    if (typeof window !== 'undefined') {
        (window as any).__LINT_WARNINGS__ = (window as any).__LINT_WARNINGS__ || [];
        (window as any).__LINT_WARNINGS__.push(...warnings);
    }
  }

  const needsPhysical = recipe.base.clearcoat !== undefined || recipe.base.transmission !== undefined || recipe.base.ior !== undefined;
  const mat = needsPhysical ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();

  const resolvedColor = resolveColor(recipe.base.color);
  if (resolvedColor) {
    mat.colorNode = color(resolvedColor);
  }

  if (recipe.base.proceduralMap) {
    const pmap = getProceduralMap(recipe.base.proceduralMap as any);
    
    // Applying repeat wrapping
    const rep = recipe.base.mapRepeat || [1, 1];
    pmap.map.repeat.set(rep[0], rep[1]);
    pmap.normalMap.repeat.set(rep[0], rep[1]);
    pmap.roughnessMap.repeat.set(rep[0], rep[1]);
    
    mat.colorNode = texture(pmap.map);
    const nScale = recipe.base.normalScale !== undefined ? recipe.base.normalScale : 1.0;
    mat.normalNode = normalMap(texture(pmap.normalMap), vec2(nScale, nScale));
    mat.roughnessNode = texture(pmap.roughnessMap);
  } else {
    if (recipe.base.roughness !== undefined) mat.roughness = recipe.base.roughness;
  }
  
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
      if (layer.type === 'worldMoss') {
          const res = worldMoss(mat.colorNode, mat.roughnessNode || mat.roughness);
          mat.colorNode = res.color;
          mat.roughnessNode = res.roughness;
      }
      if (layer.type === 'wetPuddle') {
          const res = wetPuddle(mat.colorNode, mat.roughnessNode || mat.roughness);
          mat.colorNode = res.color;
          mat.roughnessNode = res.roughness;
      }
      if (layer.type === 'weatheringGrime') {
          const res = weatheringGrime(mat.colorNode);
          mat.colorNode = res.color;
      }
      if (layer.type === 'bronzePatina') {
          const res = bronzePatina(mat.colorNode, mat.roughnessNode || mat.roughness);
          mat.colorNode = res.color;
          mat.roughnessNode = res.roughness;
      }
    });
  }

  return mat;
}
