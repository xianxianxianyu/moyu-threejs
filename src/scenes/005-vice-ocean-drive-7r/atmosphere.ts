import * as THREE from 'three/webgpu';
import { uv, vec2, vec3, float, smoothstep, length, mx_fractal_noise_float, time, fract, instancedBufferAttribute } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { tags, rng, stampAsset } from '@/assets/vice7r';
import { ANIMATE } from '@/materials/vice7r/recipes';

const STEAM_PER_VENT = 5;

interface Puff { x: number; y: number; z: number; phase: number; drift: number; seed: number }

/** One puff's look: radial-feathered, noise-eroded billboard that climbs, widens and fades along its life cycle. */
function puffMaterial(m: THREE.SpriteNodeMaterial, p: { x: Node<'float'>; y: Node<'float'>; z: Node<'float'>; phase: Node<'float'>; drift: Node<'float'>; seed: Node<'float'> }) {
  const life = fract(time.mul(0.11).mul(ANIMATE).add(p.phase));
  const q = uv().sub(0.5).mul(2);
  const n = mx_fractal_noise_float(vec3(q.x.mul(1.6), q.y.mul(1.6), life.mul(2.0).add(p.seed)), 3, 2.0, 0.5).mul(0.5).add(0.5);
  const radial = float(1).sub(smoothstep(0.15, 1.0, length(q)));
  m.colorNode = vec3(0.62, 0.6, 0.66).add(vec3(0.33, 0.18, -0.04).mul(n)).mul(0.55);
  m.opacityNode = radial.mul(smoothstep(0.25, 0.75, n)).mul(smoothstep(0.0, 0.18, life)).mul(float(1).sub(smoothstep(0.55, 1.0, life))).mul(0.32);
  m.positionNode = vec3(life.mul(p.drift.mul(0.35)).add(p.x), life.mul(2.6).add(p.y.add(0.25)), life.mul(0.25).add(p.z));
  m.scaleNode = vec2(life.mul(1.4).add(0.45), life.mul(1.7).add(0.55));
  m.name = 'fx:steam';
}

/**
 * R6 rising manhole / grate steam (depthWrite off); the cycle advances only when ANIMATE = 1.
 * R6: one sprite + material per puff. R7 (`instanced`): the same puffs as one instanced sprite (1 draw call),
 * per-puff constants in instance attributes; frustum culling is off because positions live in the node graph.
 */
export function buildSteam(vents: [number, number, number][], seed: number, instanced = false): THREE.Group {
  const rand = rng(seed);
  const g = new THREE.Group();
  g.name = 'steam';
  const puffs: Puff[] = [];
  vents.forEach(([x, y, z], vi) => {
    for (let k = 0; k < STEAM_PER_VENT; k++) {
      const phase = (k + rand() * 0.6) / STEAM_PER_VENT;
      puffs.push({ x, y, z, phase, drift: rand() - 0.3, seed: vi * 3.1 + k });
    }
  });
  if (instanced) {
    const a = new Float32Array(puffs.length * 4), b = new Float32Array(puffs.length * 4);
    puffs.forEach((p, i) => { a.set([p.x, p.y, p.z, p.phase], i * 4); b.set([p.drift, p.seed, 0, 0], i * 4); });
    const A = instancedBufferAttribute(new THREE.InstancedBufferAttribute(a, 4), 'vec4') as unknown as Node<'vec4'>;
    const B = instancedBufferAttribute(new THREE.InstancedBufferAttribute(b, 4), 'vec4') as unknown as Node<'vec4'>;
    const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
    puffMaterial(m, { x: A.x, y: A.y, z: A.z, phase: A.w, drift: B.x, seed: B.y });
    const s = new THREE.Sprite(m);
    s.count = puffs.length;
    s.frustumCulled = false;
    s.renderOrder = 10;
    tags(s).noRaycast = true;
    g.add(s);
  } else {
    for (const p of puffs) {
      const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
      puffMaterial(m, { x: float(p.x), y: float(p.y), z: float(p.z), phase: float(p.phase), drift: float(p.drift), seed: float(p.seed) });
      const s = new THREE.Sprite(m);
      s.renderOrder = 10;
      tags(s).noRaycast = true;
      g.add(s);
    }
  }
  const t = tags(g);
  t.invId = 'steam';
  t.inv = { steamWisp: puffs.length };
  t.noRaycast = true;
  stampAsset(g, 'fx.steam', '1.0.0');
  return g;
}
