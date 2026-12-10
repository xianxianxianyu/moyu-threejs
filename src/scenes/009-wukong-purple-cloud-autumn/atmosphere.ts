import * as THREE from 'three';
import { MeshStandardNodeMaterial, SpriteNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  cos,
  exp,
  float,
  fog,
  fract,
  hash,
  instanceIndex,
  length,
  max,
  mix,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import { createFallenLeafGeometry } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { rng } from '@/assets/wukongPurpleCloud/util';
import ds from '@/design-system/wukong-purple-cloud.json';

declare module 'three' {
  interface Scene {
    fogNode?: Node | null;
  }
}

export type PurpleCloudMood = 'goldenSun' | 'crimsonDusk';

export interface PurpleCloudAtmosphere {
  group: THREE.Group;
  time: UniformNode<'float', number>;
  setMood(mood: PurpleCloudMood): void;
  update(t: number): void;
}

function tagFx<T extends THREE.Object3D>(o: T, kind: string): T {
  o.userData.fx = kind;
  o.castShadow = false;
  o.receiveShadow = false;
  o.raycast = () => {};
  o.frustumCulled = false;
  return o;
}

const col = (h: string) => new THREE.Color(h);

/**
 * R6 Atmosphere for Purple Cloud Mountain:
 * - Analytic height-exponential + aerial-perspective mountain mist (`scene.fogNode`) preserving
 *   foreground > midground > background Weber contrast separation;
 * - Soft-particle gorge & waterfall valley mist banks (backed by VolumeNoiseLUT);
 * - Sunlit drifting falling golden & crimson autumn leaves (`InstancedMesh`, animated purely in TSL,
 *   deterministic at `time = 0`).
 * - ZERO additive light-cone hacks.
 */
export function createPurpleCloudAtmosphere(
  scene: THREE.Scene,
  mood: PurpleCloudMood = 'goldenSun',
): PurpleCloudAtmosphere {
  const group = new THREE.Group();
  group.name = 'purpleCloudAtmosphere';
  const time = uniform(0.0);
  const A = ds.atmosphere;
  const m0 = A[mood];

  // ---- 1. Height-exponential + aerial-perspective fog (scene.fogNode) ----
  const uFogColor = uniform(col(m0.fogColor));
  const uDensity = uniform(m0.fogDensity);
  const uFalloff = uniform(m0.fogFalloff);
  const uBase = uniform(m0.fogBase);
  const uAerial = uniform(m0.aerial);
  const uAerialStart = uniform(m0.aerialStart);
  const uMaxFog = uniform(m0.maxFog);

  const rel = positionWorld.sub(cameraPosition);
  const dist = length(rel);
  const rdy = rel.y.div(max(dist, 1e-3));
  const k = max(uFalloff.mul(rdy).mul(dist), -20);
  const g = select(abs(k).lessThan(1e-3), float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
  const optical = uDensity.mul(exp(uFalloff.negate().mul(cameraPosition.y.sub(uBase)))).mul(dist).mul(g);
  const fh = float(1).sub(exp(optical.negate()));
  const fa = float(1).sub(exp(uAerial.negate().mul(max(dist.sub(uAerialStart), 0))));
  const fogFactor = clamp(float(1).sub(float(1).sub(fh).mul(float(1).sub(fa))), 0, uMaxFog);
  scene.fogNode = fog(uFogColor, fogFactor);

  // ---- 2. Valley & waterfall spray mist banks (pure radial Gaussian feather — avoids WebGL2 full-res depth copy!) ----
  const uMistColor = uniform(col(m0.mistColor));
  const uMistOpacity = uniform(m0.mistOpacity);
  const banks: Array<[number, number, number, number, number, number]> = [
    [-12.5, 0.8, -11.5, 11.0, 4.8, 0.90], // Lower waterfall splash mist!
    [-17.0, 7.5, -26.0, 20.0, 8.5, 0.78],
    [-4.0, 9.2, -32.0, 24.0, 9.0, 0.68],
    [13.5, 10.0, -28.0, 20.0, 8.0, 0.64],
    [-20.5, 12.0, -38.0, 26.0, 11.0, 0.74], // Upper cliff waterfall mist veil
  ];

  const mistSprites: Array<{ sprite: THREE.Sprite; base: THREE.Vector3; idx: number }> = [];
  const r = rng(9606);
  banks.forEach(([x, y, z, w, h, op], idx) => {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const uCentered = uv().sub(0.5).mul(2);
    const feather = float(1).sub(smoothstep(0.22, 1.0, length(uCentered)));
    const drift = time.mul(0.09);
    const n = sin(uv().x.mul(7.0).add(drift).add(idx * 2.1))
      .mul(cos(uv().y.mul(5.2).sub(drift.mul(0.6)).add(idx)))
      .mul(0.28)
      .add(0.68);
    mat.colorNode = uMistColor;
    mat.opacityNode = feather.mul(feather).mul(n).mul(uMistOpacity).mul(op);
    mat.rotationNode = float(r.range(-0.06, 0.06));
    const sp = tagFx(new THREE.Sprite(mat), 'mist');
    sp.position.set(x, y, z);
    sp.scale.set(w, h, 1);
    sp.renderOrder = 2;
    group.add(sp);
    mistSprites.push({ sprite: sp, base: sp.position.clone(), idx });
  });

  // ---- 3. Slowly drifting sunlit falling autumn leaves (InstancedMesh, GPU-animated!) ----
  const leafCount = A.driftingLeaves.count;
  const leafGeo = createFallenLeafGeometry(0.19, 0.125);
  const leafMat = new MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  leafMat.name = 'wukongPurpleCloud/driftingLeaves';
  const i = float(instanceIndex);
  const h1 = hash(i.add(1.7));
  const h2 = hash(i.add(13.3));
  const h3 = hash(i.add(29.1));
  const h4 = hash(i.add(53.7));

  // Cycle life in [0, 1] drifting downward from canopy (y = 7.8) to courtyard (y = 0.25)
  const speed = h2.mul(0.032).add(0.028);
  const life = fract(h1.add(time.mul(speed)));
  const startX = h3.mul(13.5).sub(7.5);
  const startZ = h4.mul(11.0).sub(4.5);
  const swayPhase = time.mul(1.25).add(h1.mul(6.283)).add(life.mul(5.2));
  const driftX = startX.add(life.mul(3.6)).add(sin(swayPhase).mul(0.65));
  const driftY = float(7.8).sub(life.mul(7.45));
  const driftZ = startZ.add(life.mul(2.1)).add(cos(swayPhase.mul(0.82)).mul(0.55));

  // Gentle fluttering tumble on local vertex coordinates
  const spin = time.mul(1.8).add(h2.mul(6.283)).add(life.mul(9.0));
  const cS = cos(spin);
  const sS = sin(spin);
  const lp = positionLocal;
  const rotLocal = vec3(
    lp.x.mul(cS).sub(lp.z.mul(sS)),
    lp.y.mul(cS).add(lp.x.mul(sS).mul(0.5)),
    lp.x.mul(sS).add(lp.z.mul(cS)),
  );
  leafMat.positionNode = rotLocal.add(vec3(driftX, driftY, driftZ));

  const goldC = col(A.driftingLeaves.gold);
  const crimC = col(A.driftingLeaves.crimson);
  const leafColor = mix(vec3(goldC.r, goldC.g, goldC.b), vec3(crimC.r, crimC.g, crimC.b), smoothstep(0.35, 0.85, h4));
  leafMat.colorNode = leafColor;
  leafMat.roughnessNode = float(0.45);
  leafMat.metalnessNode = float(0);
  // Subtle sunlit translucency on airborne leaves catching morning sunlight (like steam_2.jpg!)
  leafMat.emissiveNode = leafColor.mul(0.28);

  const drifting = tagFx(new THREE.InstancedMesh(leafGeo, leafMat, leafCount), 'driftingLeaves');
  const ident = new THREE.Matrix4();
  for (let kIdx = 0; kIdx < leafCount; kIdx++) drifting.setMatrixAt(kIdx, ident);
  drifting.instanceMatrix.needsUpdate = true;
  group.add(drifting);

  scene.add(group);

  return {
    group,
    time,
    setMood(nextMood: PurpleCloudMood) {
      const m = A[nextMood];
      uFogColor.value.set(m.fogColor);
      uDensity.value = m.fogDensity;
      uFalloff.value = m.fogFalloff;
      uBase.value = m.fogBase;
      uAerial.value = m.aerial;
      uAerialStart.value = m.aerialStart;
      uMaxFog.value = m.maxFog;
      uMistColor.value.set(m.mistColor);
      uMistOpacity.value = m.mistOpacity;
    },
    update(t: number) {
      time.value = t;
      for (const m of mistSprites) {
        m.sprite.position.x = m.base.x + Math.sin(t * 0.08 + m.idx * 1.4) * 0.95;
      }
    },
  };
}
