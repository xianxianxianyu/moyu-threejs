import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  clamp,
  color,
  float,
  length,
  mix,
  positionWorld,
  smoothstep,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise } from '@/runtime';

/**
 * Dark Brutalist Architectural Portrait Gallery Studio for `016-character-optics-lab`.
 * Intimately scaled for 85mm-135mm portrait & 20cm macro photography:
 * - Matte-satin dark poured-concrete gallery deck (`Y = 0`) with warm focal spotlight falloff
 * - Fluted architectural concrete gallery backdrop wall + warm grazing floor-cove light reveal
 * - Dark-steel overhead studio softbox frame (cleanly batched via Q1 `StaticMergeProxy`)
 */
export function buildPortraitStudioEnvironment(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'portrait_studio_environment';

  // 1. Dark Troweled Museum Concrete Gallery Deck (`Y = 0`)
  const floorMat = new MeshPhysicalNodeMaterial();
  floorMat.name = 'char016/studio-concrete-deck';
  {
    const P = positionWorld;
    const macro = lutFbm(vec3(P.x.mul(0.85), float(0.15), P.z.mul(0.85)), 3).mul(0.5).add(0.5);
    const fine = lutNoise(vec3(P.x.mul(14.0), float(0.4), P.z.mul(14.0))).mul(0.5).add(0.5);
    const radial = length(vec2(P.x, P.z));
    const vig = smoothstep(0.55, 3.6, radial);

    let col = mix(color('#08090d'), color('#11141b'), macro.mul(0.6).add(fine.mul(0.4)));
    col = col.mul(float(1.0).sub(vig.mul(0.75)));

    floorMat.colorNode = col;
    floorMat.roughnessNode = clamp(mix(float(0.46), float(0.78), macro.mul(0.65).add(fine.mul(0.35))), 0.40, 0.88);
    floorMat.metalness = 0.04;
    floorMat.clearcoat = 0.08;
    floorMat.clearcoatRoughness = 0.46;
    floorMat.normalNode = bumpNormal(fine.sub(0.5).mul(0.0010).mul(aaFactor(160)));
    floorMat.envMapIntensity = 0.28;
  }

  const floorGeo = new THREE.PlaneGeometry(11.0, 11.0);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.name = 'studio_deck_floor';
  floor.receiveShadow = true;
  root.add(floor);

  // Subtle dark-slate inlaid gallery display mat beneath the bust & bench (adds grounded architectural framing)
  const matStone = new MeshStandardNodeMaterial();
  matStone.name = 'char016/studio-slate-runner';
  {
    const P = positionWorld;
    const g = lutFbm(P.mul(4.5), 2).mul(0.5).add(0.5);
    matStone.colorNode = mix(color('#0a0c10'), color('#14171f'), g);
    matStone.roughnessNode = mix(float(0.46), float(0.68), g);
    matStone.metalness = 0.06;
    matStone.envMapIntensity = 0.45;
  }
  const runner = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.008, 0.68), matStone);
  runner.position.set(0, -0.0038, 0.0);
  runner.receiveShadow = true;
  root.add(runner);

  // 2. Deep Velvety Charcoal Portrait Gallery Cyclorama Wall (NO blotchy noise — pure Leica studio mood!)
  const wallMat = new MeshStandardNodeMaterial();
  wallMat.name = 'char016/studio-backdrop-concrete';
  {
    const P = positionWorld;
    const grit = lutNoise(P.mul(14.0)).mul(0.5).add(0.5);
    const floorAo = smoothstep(0.0, 0.45, P.y).mul(0.30).add(0.70);
    // Subtle dark gallery vignette: warm-charcoal halo behind portrait fading into deep obsidian corners
    const distCenter = length(vec2(P.x.mul(0.55), P.y.sub(0.50).mul(0.80)));
    const spotLift = float(1.0).sub(smoothstep(0.25, 2.2, distCenter)).mul(0.22);

    const base = mix(color('#030407'), color('#090b11'), grit.mul(0.18).add(spotLift.mul(0.8)));
    wallMat.colorNode = base.mul(floorAo);
    wallMat.roughnessNode = clamp(mix(float(0.88), float(0.98), grit), 0.85, 0.99);
    wallMat.metalness = 0.0;
    wallMat.envMapIntensity = 0.08;
  }

  // Enclosed architectural studio cyclorama drum (radius 3.8m -> clean 360° orbit backdrop, zero void rays!)
  const drumGeo = new THREE.CylinderGeometry(3.8, 3.8, 4.2, 48, 1, true);
  // Flip cylinder faces inward cleanly
  drumGeo.scale(-1, 1, 1);
  const drum = new THREE.Mesh(drumGeo, wallMat);
  drum.position.set(0, 2.05, 0);
  drum.receiveShadow = true;
  root.add(drum);

  // Subtle architectural concrete fluted ribs along rear portrait wall (Z ~ -1.85m, gentle depth behind bokeh!)
  const ribGeo = new THREE.BoxGeometry(0.14, 3.2, 0.09);
  for (let i = -5; i <= 5; i++) {
    const x = i * 0.44;
    const z = -1.95 - Math.abs(i) * 0.04;
    const rib = new THREE.Mesh(ribGeo, wallMat);
    rib.position.set(x, 1.6, z);
    rib.receiveShadow = true;
    root.add(rib);
  }

  // Dark anodized steel studio softbox bezel overhead + warm grazing floor cove strip behind pedestal
  const steelMat = new MeshStandardNodeMaterial();
  steelMat.name = 'char016/studio-steel';
  steelMat.color = new THREE.Color('#14171e');
  steelMat.roughness = 0.44;
  steelMat.metalness = 0.82;

  const softboxMat = new MeshStandardNodeMaterial();
  softboxMat.name = 'char016/studio-softbox-opal';
  softboxMat.color = new THREE.Color('#f6f4ef');
  softboxMat.roughness = 0.24;
  softboxMat.emissiveNode = color('#fff7eb').mul(float(1.18));

  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.08, 1.05), steelMat);
  frame.position.set(0, 2.22, 0.15);
  root.add(frame);

  const opal = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.92), softboxMat);
  opal.rotation.x = Math.PI / 2;
  opal.position.set(0, 2.176, 0.15);
  root.add(opal);

  // Subtle recessed low architectural cove accent behind ribs (kept very soft so it never cuts across portrait!)
  const coveMat = new MeshStandardNodeMaterial();
  coveMat.name = 'char016/studio-cove-strip';
  coveMat.color = new THREE.Color('#8a5a32');
  coveMat.emissiveNode = color('#995826').mul(float(0.38));
  const coveStrip = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.012, 0.02), coveMat);
  coveStrip.position.set(0, 0.008, -2.02);
  root.add(coveStrip);

  // Subtle physical contact AO shadow directly under the obsidian museum plinth (zero floating plinth!)
  const aoGeo = new THREE.CircleGeometry(0.245, 48);
  aoGeo.rotateX(-Math.PI / 2);
  const aoMat = new MeshStandardNodeMaterial();
  aoMat.name = 'char016/plinth-contact-ao';
  {
    const r = length(vec2(positionWorld.x, positionWorld.z));
    const core = float(1.0).sub(smoothstep(0.145, 0.242, r));
    aoMat.colorNode = vec3(0.002, 0.002, 0.003);
    aoMat.opacityNode = clamp(core.mul(0.86), 0.0, 0.88);
    aoMat.transparent = true;
    aoMat.depthWrite = false;
    aoMat.polygonOffset = true;
    aoMat.polygonOffsetFactor = -2;
    aoMat.polygonOffsetUnits = -2;
  }
  const aoDisc = new THREE.Mesh(aoGeo, aoMat);
  aoDisc.position.set(0, 0.0014, 0);
  aoDisc.renderOrder = 1;
  root.add(aoDisc);

  return root;
}
