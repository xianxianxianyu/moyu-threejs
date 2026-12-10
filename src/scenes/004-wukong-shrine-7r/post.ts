import * as THREE from 'three';
import { RenderPipeline, type WebGPURenderer } from 'three/webgpu';
import { clamp, emissive, float, length, luminance, mix, mrt, normalView, output, pass, renderOutput, screenUV, smoothstep, vec4 } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import ds from '../../design-system/wukong-7r.json';
import { hex } from '../../materials/wukong7r/nodes';

/**
 * R6 cinematic post: one MRT scene pass (colour, view normals, emissive) → GTAO contact occlusion →
 * bloom of the emissive channel only (flames, candles, embers, wisp, puddle glints; stone never
 * emits, so it can never bloom) → split-tone grade → AgX → vignette → SMAA.
 *
 * Every glow source writes its light through `emissive` (flame cores and wisp are unlit materials
 * with a black base colour and an emissiveNode), so no material carries its own MRT node. Material
 * MRT nodes break off-pass render targets such as the puddle reflector.
 */
export interface Post {
  readonly enabled: boolean;
  setEnabled(on: boolean): void;
  render(): void;
}

export function createPost(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, enabled = true): Post {
  const P = ds.atmosphere.post;
  const scenePass = pass(scene, camera);
  scenePass.setMRT(mrt({ output, normal: normalView, glow: vec4(emissive, 1) }));
  const color = scenePass.getTextureNode('output');
  const depth = scenePass.getTextureNode('depth');
  const normal = scenePass.getTextureNode('normal');

  const aoPass = ao(depth, normal, camera);
  aoPass.radius.value = P.aoRadius;
  const occlusion = mix(float(1), aoPass.getTextureNode().r, P.aoStrength);
  const glow = bloom(scenePass.getTextureNode('glow'), P.bloomStrength, P.bloomRadius, P.bloomThreshold);

  let c = color.rgb.mul(occlusion).add(glow.rgb);
  // split-tone grade: cool indigo shadows, warm amber highlights
  c = c.mul(mix(hex(P.gradeShadows), hex(P.gradeHighlights), smoothstep(0.02, 0.5, luminance(c))));
  const display = renderOutput(vec4(c, 1));
  const vig = float(1).sub(smoothstep(0.35, 0.95, length(screenUV.sub(0.5)).mul(1.414)).mul(P.vignette));

  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = smaa(vec4(clamp(display.rgb.mul(vig), 0, 1), 1));

  let on = enabled;
  return {
    get enabled() { return on; },
    setEnabled(v) { on = v; },
    render() { if (on) pipeline.render(); else renderer.render(scene, camera); },
  };
}
