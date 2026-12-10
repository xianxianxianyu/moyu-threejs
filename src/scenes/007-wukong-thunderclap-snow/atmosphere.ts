import * as THREE from 'three';
import { SpriteNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs,
  cameraFar,
  cameraNear,
  cameraPosition,
  clamp,
  exp,
  float,
  fog,
  fract,
  hash,
  instanceIndex,
  length,
  linearDepth,
  max,
  positionWorld,
  select,
  sin,
  smoothstep,
  texture3D,
  uniform,
  uv,
  vec3,
  viewportLinearDepth,
} from 'three/tsl';
import ds from '@/design-system/wukong-thunderclap.json';
import { getVolumeNoiseLUT } from '@/runtime';
import { rng } from '@/assets/wukongThunderclap';
import { ensureMaterialAttributes } from '@/materials/wukong7r/attributes';
import { buildThunderclapMaterial } from '@/materials/wukongThunderclap/recipes';
import type { ThunderclapMood } from './lighting';
import { ground } from './scene';

declare module 'three' {
  interface Scene {
    fogNode?: Node | null;
  }
}

export interface ThunderclapAtmosphere {
  group: THREE.Group;
  time: UniformNode<'float', number>;
  stats: { mistBanks: number; snowFlakes: number; dressingRocks: number };
  setMood(mood: ThunderclapMood): void;
  update(t: number): void;
}

function fx<T extends THREE.Object3D>(o: T, kind: string): T {
  o.userData.fx = kind;
  o.castShadow = false;
  o.receiveShadow = false;
  o.raycast = () => {};
  o.frustumCulled = false;
  return o;
}

/**
 * R6 Alpine Winter Atmosphere & Grounded Micro-Dressing:
 *  1. Height-exponential + aerial-perspective mountain fog (`scene.fogNode`) creating crisp
 *     foreground Gate -> midground Mahavira Hall -> background 6-Tier Pagoda -> distant Himalayan Peaks separation.
 *  2. Soft-particle alpine cloud/mist banks drifting gently between the pagoda ridge & mountain flanks.
 *  3. 720 instanced falling & wind-drifting snowflakes (pure TSL, 1 draw call, VolumeNoiseLUT-free).
 *  4. Grounded instanced courtyard frost rubble & small stone chips along the snowy flagstones (`entrance_2.jpg`!).
 */
export function createAtmosphere(
  scene: THREE.Scene,
  initialMood: ThunderclapMood = 'overcastSnow',
): ThunderclapAtmosphere {
  const group = new THREE.Group();
  group.name = 'atmosphere';
  const time = uniform(0);
  const a0 = ds.atmosphere[initialMood];
  const { fbmTex } = getVolumeNoiseLUT();

  // 1. Height-exponential + aerial-perspective alpine snow fog
  const uFogColor = uniform(new THREE.Color(a0.fogColor));
  const uDensity = uniform(a0.fogDensity);
  const uFalloff = uniform(a0.fogFalloff);
  const uBase = uniform(a0.fogBase);
  const uAerial = uniform(a0.aerial);
  const uAerialStart = uniform(a0.aerialStart);
  const uMaxFog = uniform(a0.maxFog);

  const rel = positionWorld.sub(cameraPosition);
  const dist = length(rel);
  const rdy = rel.y.div(max(dist, 1e-3));
  const k = max(uFalloff.mul(rdy).mul(dist), -20);
  const g = select(abs(k).lessThan(1e-3), float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
  const optical = uDensity.mul(exp(uFalloff.negate().mul(cameraPosition.y.sub(uBase)))).mul(dist).mul(g);
  const fh = float(1).sub(exp(optical.negate()));
  const fa = float(1).sub(exp(uAerial.negate().mul(max(dist.sub(uAerialStart), 0))));
  const factor = clamp(float(1).sub(float(1).sub(fh).mul(float(1).sub(fa))), 0, uMaxFog);
  scene.fogNode = fog(uFogColor, factor);

  // 2. Soft-particle alpine mist / cloud banks cradling the pagoda terrace and mountain saddles
  const uMistColor = uniform(new THREE.Color(a0.mistColor));
  const uMistOpacity = uniform(a0.mistOpacity);
  const bankSpecs: Array<[number, number, number, number, number, number]> = [
    [-22, 14, -56, 48, 15, 0.78],
    [24, 13, -54, 46, 14, 0.72],
    [0, 12, -68, 56, 16, 0.68],
    [-38, 22, -84, 62, 20, 0.75],
    [42, 20, -82, 58, 18, 0.7],
    [-16, 6.5, -28, 24, 8, 0.45],
    [17, 6.5, -26, 24, 8, 0.45],
    [-24, 5.0, -6, 20, 7, 0.35],
    [24, 5.0, -8, 20, 7, 0.35],
  ];

  const mistSprites: Array<{ s: THREE.Sprite; base: THREE.Vector3; idx: number }> = [];
  const r = rng(717);
  bankSpecs.forEach(([x, y, z, w, h, op], idx) => {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const centered = uv().sub(0.5).mul(2.0);
    const feather = float(1).sub(smoothstep(0.28, 1.0, length(centered)));
    const drift = time.mul(0.008);
    const nSample = texture3D(fbmTex, vec3(uv().x.mul(0.35).add(drift).add(idx * 0.13), uv().y.mul(0.28), float(idx * 0.17)));
    const n = nSample.b;
    const soft = clamp(viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)).div(5.5), 0, 1);
    mat.colorNode = uMistColor;
    mat.opacityNode = feather.mul(feather).mul(smoothstep(0.24, 0.78, n)).mul(soft).mul(uMistOpacity).mul(op);
    mat.rotationNode = float(r.range(-0.04, 0.04));
    const sp = fx(new THREE.Sprite(mat), 'mist');
    sp.position.set(x, y, z);
    sp.scale.set(w, h, 1);
    sp.renderOrder = 2;
    group.add(sp);
    mistSprites.push({ s: sp, base: sp.position.clone(), idx });
  });

  // 3. Instanced Falling & Wind-Drifting Alpine Snowflakes (1 draw call, pure TSL!)
  const uSnowColor = uniform(new THREE.Color(a0.snowColor));
  {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const i = float(instanceIndex);
    const h1 = hash(i.add(1.3));
    const h2 = hash(i.add(19.7));
    const h3 = hash(i.add(47.1));
    const h4 = hash(i.add(83.9));

    // Continuous cyclic 3D snow volume spanning gate courtyard through Mahavira Hall
    const fallSpeed = h4.mul(0.055).add(0.045);
    const lifeY = fract(h2.sub(time.mul(fallSpeed)));
    const swayX = sin(time.mul(h3.mul(1.2).add(0.7)).add(h1.mul(6.283))).mul(0.65);
    const windDriftX = time.mul(0.55);

    const sx = fract(h1.add(windDriftX.mul(0.025))).sub(0.5).mul(32.0).add(swayX);
    const sy = lifeY.mul(17.5).add(-0.6);
    const sz = h3.mul(44.0).sub(31.5); // z in [-31.5, +12.5]

    mat.positionNode = vec3(sx, sy, sz);
    mat.scaleNode = h4.mul(0.055).add(0.028);

    const rad = length(uv().sub(0.5));
    const disc = float(1).sub(smoothstep(0.12, 0.5, rad));
    const edgeFade = smoothstep(0.0, 0.08, lifeY).mul(float(1).sub(smoothstep(0.9, 1.0, lifeY)));
    mat.colorNode = uSnowColor;
    mat.opacityNode = disc.mul(disc).mul(edgeFade).mul(0.76);

    const snowSprite = fx(new THREE.Sprite(mat), 'snowflakes');
    snowSprite.count = a0.snowFlakes;
    snowSprite.renderOrder = 3;
    group.add(snowSprite);
  }

  // 4. Grounded Instanced Courtyard Frost Stones & Snow-Rimmed Cobble Chips (matches `entrance_2.jpg`)
  const chipCount = 180;
  const chipGeo = new THREE.DodecahedronGeometry(0.11, 0);
  ensureMaterialAttributes(chipGeo, new THREE.Vector3(0, 1, 0));
  const chipMat = buildThunderclapMaterial('graniteDark').material;
  const chips = new THREE.InstancedMesh(chipGeo, chipMat, chipCount);
  chips.name = 'courtyardFrostChips';
  chips.castShadow = false;
  chips.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let c = 0; c < chipCount; c++) {
    const cx = r.range(-8.8, 8.8);
    const cz = r.range(-10.2, 5.8);
    // Cluster naturally along courtyard edges & flagstone seams, leaving center walkway readable
    const cy = ground.surface(cx, cz) - 0.02;
    dummy.position.set(cx, cy, cz);
    dummy.rotation.set(r.range(0, 3.14), r.range(0, 6.28), r.range(0, 3.14));
    dummy.scale.set(r.range(0.6, 2.1), r.range(0.28, 0.72), r.range(0.6, 1.9));
    dummy.updateMatrix();
    chips.setMatrixAt(c, dummy.matrix);
  }
  chips.instanceMatrix.needsUpdate = true;
  group.add(chips);

  scene.add(group);

  const setMood = (mood: ThunderclapMood) => {
    const a = ds.atmosphere[mood];
    uFogColor.value.set(a.fogColor);
    uDensity.value = a.fogDensity;
    uFalloff.value = a.fogFalloff;
    uBase.value = a.fogBase;
    uAerial.value = a.aerial;
    uAerialStart.value = a.aerialStart;
    uMaxFog.value = a.maxFog;
    uMistColor.value.set(a.mistColor);
    uMistOpacity.value = a.mistOpacity;
    uSnowColor.value.set(a.snowColor);
  };

  const update = (t: number) => {
    for (const m of mistSprites) {
      m.s.position.x = m.base.x + Math.sin(t * 0.08 + m.idx * 1.4) * 1.25;
      m.s.position.y = m.base.y + Math.cos(t * 0.06 + m.idx * 0.9) * 0.35;
    }
  };

  return {
    group,
    time,
    stats: { mistBanks: mistSprites.length, snowFlakes: a0.snowFlakes, dressingRocks: chipCount },
    setMood,
    update,
  };
}
