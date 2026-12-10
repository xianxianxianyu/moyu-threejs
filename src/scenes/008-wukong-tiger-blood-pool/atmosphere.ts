import * as THREE from 'three';
import { SpriteNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs,
  cameraFar,
  cameraNear,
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
  linearDepth,
  max,
  mix,
  select,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
  viewportLinearDepth,
} from 'three/tsl';
import { lutNoise } from '@/runtime';
import ds from '../../design-system/wukong-tiger.json';
import { rng } from '../../assets/wukongTiger';
import { hex } from '../../materials/wukongTiger';
import type { TigerMood } from './lighting';

declare module 'three' {
  interface Scene {
    fogNode?: Node | null;
  }
}

type AtmoMoodSpec = (typeof ds.atmosphere)['noon'];

export interface TigerAtmosphere {
  group: THREE.Group;
  time: UniformNode<'float', number>;
  setMood(mood: TigerMood): void;
  update(t: number): void;
}

function tagFx<T extends THREE.Object3D>(o: T, kind: string): T {
  o.userData.fx = kind;
  o.castShadow = o.receiveShadow = false;
  o.raycast = () => {};
  o.frustumCulled = false;
  return o;
}

/**
 * R6 Yellow Wind Ridge Desert Atmosphere:
 *   - Height-exponential + aerial-perspective backlit sandstone dust fog (`scene.fogNode`)
 *   - Depth-faded soft backlit canyon dust haze banks (`SpriteNodeMaterial`, LUT-driven, zero additive cones!)
 *   - Drifting sunlit desert dust motes & warm golden altar sparks (`Sprite` instanced in TSL)
 */
export function createTigerAtmosphere(
  scene: THREE.Scene,
  altarAnchor: THREE.Vector3,
  mood: TigerMood = 'noon',
): TigerAtmosphere {
  const group = new THREE.Group();
  group.name = 'tigerAtmosphere';
  const time = uniform(0);
  const m0: AtmoMoodSpec = ds.atmosphere[mood];

  // 1. Height-exponential + aerial-perspective desert dust fog
  const uFogColor = uniform(new THREE.Color(m0.fogColor));
  const uDensity = uniform(m0.fogDensity);
  const uFalloff = uniform(m0.fogFalloff);
  const uBase = uniform(m0.fogBase);
  const uAerial = uniform(m0.aerial);
  const uAerialStart = uniform(m0.aerialStart);
  const uMax = uniform(m0.maxFog);

  const rel = vec3(
    // inline positionWorld via standard node import avoided? Wait: import positionWorld cleanly below!
    float(0),
  );
  void rel;

  // Compute analytic height + aerial optical depth cleanly using TSL positionWorld
  const { fogNode } = buildFogNode({
    uFogColor,
    uDensity,
    uFalloff,
    uBase,
    uAerial,
    uAerialStart,
    uMax,
  });
  scene.fogNode = fogNode;

  // 2. Soft depth-faded backlit sandstone canyon dust haze banks (alpha-blended, zero additive light cones!)
  const uHazeColor = uniform(new THREE.Color(m0.hazeColor));
  const uHazeOpacity = uniform(m0.hazeOpacity);
  const hazeSpecs: Array<[number, number, number, number, number, number]> = [
    [6.5, 9.5, -24.0, 24, 10, 0.85],
    [-5.5, 11.0, -26.0, 22, 9.5, 0.72],
    [13.5, 8.0, -20.5, 18, 8.5, 0.78],
    [8.0, 12.5, -38.0, 34, 13, 0.9],
    [-14.0, 7.5, -18.0, 18, 8, 0.58],
  ];
  const hazeSprites: Array<{ sprite: THREE.Sprite; base: THREE.Vector3; k: number }> = [];
  const r = rng(8602);
  hazeSpecs.forEach(([x, y, z, w, h, op], idx) => {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const centered = uv().sub(0.5).mul(2.0);
    const feather = float(1).sub(smoothstep(0.28, 1.0, length(centered)));
    const n = lutNoise(vec3(uv().x.mul(2.6).add(time.mul(0.015)).add(idx * 3.1), uv().y.mul(1.8), float(idx * 0.7))).mul(0.5).add(0.5);
    const soft = clamp(viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)).div(5.0), 0, 1);
    mat.colorNode = uHazeColor;
    mat.opacityNode = feather.mul(feather).mul(smoothstep(0.18, 0.88, n)).mul(soft).mul(uHazeOpacity).mul(op);
    mat.rotationNode = float(r.range(-0.08, 0.08));
    const sp = tagFx(new THREE.Sprite(mat), 'dustHaze');
    sp.position.set(x, y, z);
    sp.scale.set(w, h, 1);
    sp.renderOrder = 2;
    group.add(sp);
    hazeSprites.push({ sprite: sp, base: sp.position.clone(), k: idx });
  });

  // 3. Drifting sunlit desert dust motes across the blood pool arena (`Sprite` instanced in TSL)
  const uDustColor = uniform(new THREE.Color(m0.dustColor));
  const uDustOpacity = uniform(m0.dustOpacity);
  {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const idx = float(instanceIndex);
    const h1 = hash(idx.add(3.1));
    const h2 = hash(idx.add(19.7));
    const h3 = hash(idx.add(47.3));
    const life = fract(h1.add(time.mul(h2.mul(0.035).add(0.025))));
    const px = h1.mul(26.0).sub(13.0).add(sin(time.mul(0.25).add(h2.mul(6.28))).mul(1.4));
    const py = h3.mul(8.5).add(0.6).add(life.mul(1.6));
    const pz = h2.mul(18.0).sub(13.5).add(cos(time.mul(0.2).add(h1.mul(6.28))).mul(0.9));
    mat.positionNode = vec3(px, py, pz);
    mat.scaleNode = h3.mul(0.042).add(0.022);
    const disc = float(1).sub(smoothstep(0.0, 0.5, length(uv().sub(0.5))));
    const fade = smoothstep(0.0, 0.15, life).mul(float(1).sub(smoothstep(0.75, 1.0, life)));
    mat.colorNode = uDustColor;
    mat.emissiveNode = uDustColor.mul(0.45);
    mat.opacityNode = disc.mul(disc).mul(fade).mul(uDustOpacity).mul(0.65);
    const motes = tagFx(new THREE.Sprite(mat), 'dustMotes');
    motes.count = 140;
    group.add(motes);
  }

  // 4. Rising warm golden sacred sparks inside/above the Buddha's glowing chest altar
  {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const idx = float(instanceIndex);
    const h1 = hash(idx.add(71.2));
    const h2 = hash(idx.add(93.8));
    const h3 = hash(idx.add(115.4));
    const life = fract(h1.add(time.mul(h2.mul(0.09).add(0.06))));
    const ang = h2.mul(6.283).add(life.mul(2.4));
    const rad = h3.mul(0.85).add(0.12);
    mat.positionNode = vec3(
      cos(ang).mul(rad).add(altarAnchor.x),
      life.mul(3.4).add(altarAnchor.y - 0.6),
      sin(ang).mul(rad.mul(0.6)).add(altarAnchor.z + 0.9),
    );
    mat.scaleNode = h3.mul(0.036).add(0.018).mul(float(1).sub(life.mul(0.55)));
    const disc = float(1).sub(smoothstep(0.0, 0.5, length(uv().sub(0.5))));
    const fade = smoothstep(0.0, 0.12, life).mul(float(1).sub(smoothstep(0.68, 1.0, life)));
    const gold = mix(hex('#ff9538'), hex('#ffe499'), h2).mul(3.2);
    mat.colorNode = vec3(0);
    mat.emissiveNode = gold.mul(disc).mul(fade);
    mat.opacityNode = disc.mul(fade);
    const sparks = tagFx(new THREE.Sprite(mat), 'altarSparks');
    sparks.count = 64;
    group.add(sparks);
  }

  scene.add(group);

  return {
    group,
    time,
    setMood(nextMood: TigerMood) {
      const m = ds.atmosphere[nextMood];
      uFogColor.value.set(m.fogColor);
      uDensity.value = m.fogDensity;
      uFalloff.value = m.fogFalloff;
      uBase.value = m.fogBase;
      uAerial.value = m.aerial;
      uAerialStart.value = m.aerialStart;
      uMax.value = m.maxFog;
      uHazeColor.value.set(m.hazeColor);
      uHazeOpacity.value = m.hazeOpacity;
      uDustColor.value.set(m.dustColor);
      uDustOpacity.value = m.dustOpacity;
    },
    update(t: number) {
      for (const { sprite, base, k } of hazeSprites) {
        sprite.position.set(
          base.x + Math.sin(t * 0.04 + k * 1.3) * 1.8,
          base.y + Math.sin(t * 0.06 + k * 1.9) * 0.3,
          base.z,
        );
      }
    },
  };
}

import { positionWorld } from 'three/tsl';

function buildFogNode(u: {
  uFogColor: UniformNode<'color', THREE.Color>;
  uDensity: UniformNode<'float', number>;
  uFalloff: UniformNode<'float', number>;
  uBase: UniformNode<'float', number>;
  uAerial: UniformNode<'float', number>;
  uAerialStart: UniformNode<'float', number>;
  uMax: UniformNode<'float', number>;
}) {
  const rel = positionWorld.sub(cameraPosition);
  const dist = length(rel);
  const rdy = rel.y.div(max(dist, 1e-3));
  const k = max(u.uFalloff.mul(rdy).mul(dist), -20);
  const g = select(abs(k).lessThan(1e-3), float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
  const optical = u.uDensity.mul(exp(u.uFalloff.negate().mul(cameraPosition.y.sub(u.uBase)))).mul(dist).mul(g);
  const fh = float(1).sub(exp(optical.negate()));
  const fa = float(1).sub(exp(u.uAerial.negate().mul(max(dist.sub(u.uAerialStart), 0))));
  const factor = clamp(float(1).sub(float(1).sub(fh).mul(float(1).sub(fa))), 0, u.uMax);
  return { fogNode: fog(u.uFogColor, factor) };
}
