import * as THREE from 'three';
import { MeshBasicNodeMaterial, SpriteNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs, cameraFar, cameraNear, cameraPosition, clamp, cos, exp, float, fog, fract, hash, instanceIndex, length, linearDepth, max,
  mix, mx_noise_float, positionLocal, positionWorld, select, sin, smoothstep, uniform, uv, vec3, viewportLinearDepth,
} from 'three/tsl';
import ds from '../../design-system/wukong-7r.json';
import { rng } from '../../assets/wukong7r/util';
import { hex } from '../../materials/wukong7r/nodes';

declare module 'three' {
  interface Scene { fogNode?: Node | null }
}

export type Mood = 'twilight' | 'dawn';
type MoodSpec = (typeof ds.atmosphere)['twilight'];

const A = ds.atmosphere;
const lin = (hex: string) => new THREE.Color(hex);

export interface Atmosphere {
  group: THREE.Group;
  /** Seconds; 0 in captures (deterministic frames), advanced by the interactive showcase. */
  time: UniformNode<'float', number>;
  setMood(mood: Mood): void;
  /** Animate CPU-side elements (mist drift); TSL elements follow `time`. */
  update(t: number): void;
}

/** Tag an effect object so gates, raycasts, shadows and merges ignore it. */
function fx<T extends THREE.Object3D>(o: T, kind: string): T {
  o.userData.fx = kind;
  o.castShadow = o.receiveShadow = false;
  o.raycast = () => {};
  o.frustumCulled = false;
  return o;
}

/** Flat ribbon along `curve`, twisting by `twist` turns; uv.x across, uv.y along (0 at the root). */
function ribbon(curve: THREE.Curve<THREE.Vector3>, segs: number, width: (s: number) => number, twist: number): THREE.BufferGeometry {
  const pos: number[] = [], uvs: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3(), t = new THREE.Vector3(), side = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    curve.getPointAt(s, p); curve.getTangentAt(s, t);
    const a = s * twist * Math.PI * 2;
    side.set(Math.cos(a), 0, Math.sin(a)).addScaledVector(t, -t.dot(side.set(Math.cos(a), 0, Math.sin(a)))).normalize().multiplyScalar(width(s) / 2);
    pos.push(p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z);
    uvs.push(0, s, 1, s);
    if (i < segs) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  return g;
}

/**
 * R6 atmosphere: height-exponential + aerial-perspective fog (scene.fogNode), soft-particle valley
 * mist banks, the 引路金光 golden guiding wisp with drifting embers, and incense smoke over the censer.
 */
export function createAtmosphere(scene: THREE.Scene, censerTop: THREE.Vector3, incenseTips: THREE.Vector3[], mood: Mood = 'twilight'): Atmosphere {
  const group = new THREE.Group();
  group.name = 'atmosphere';
  const time = uniform(0);
  const m0: MoodSpec = A[mood];

  // ---- fog ------------------------------------------------------------------------------
  const uFogColor = uniform(lin(m0.fogColor)), uDensity = uniform(m0.fogDensity), uFalloff = uniform(m0.fogFalloff);
  const uBase = uniform(m0.fogBase), uAerial = uniform(m0.aerial), uAerialStart = uniform(m0.aerialStart), uMax = uniform(m0.maxFog);
  const rel = positionWorld.sub(cameraPosition);
  const dist = length(rel);
  const rdy = rel.y.div(max(dist, 1e-3));
  // analytic ∫ density·e^(−falloff·(y − base)) along the view ray (height fog pooling in the ravine)
  const k = max(uFalloff.mul(rdy).mul(dist), -20);
  const g = select(abs(k).lessThan(1e-3), float(1).sub(k.mul(0.5)), float(1).sub(exp(k.negate())).div(k));
  const optical = uDensity.mul(exp(uFalloff.negate().mul(cameraPosition.y.sub(uBase)))).mul(dist).mul(g);
  const fh = float(1).sub(exp(optical.negate()));
  const fa = float(1).sub(exp(uAerial.negate().mul(max(dist.sub(uAerialStart), 0))));
  const factor = clamp(float(1).sub(float(1).sub(fh).mul(float(1).sub(fa))), 0, uMax);
  scene.fogNode = fog(uFogColor, factor);

  // ---- valley mist banks (soft particles: fade where they meet geometry) ------------------
  const uMistColor = uniform(lin(m0.mistColor)), uMistOpacity = uniform(m0.mistOpacity);
  const banks: [number, number, number, number, number, number][] = [
    [-6, 7.5, -21, 22, 6, 0.9], [8, 8.5, -25, 24, 6.5, 0.8], [0, 11, -35, 32, 8, 0.75], [-15, 10, -31, 22, 7, 0.7], [16, 11, -30, 20, 7, 0.65],
    [-11.5, 5, -7, 13, 4, 0.55], [12.5, 5.5, -9, 13, 4, 0.55], [13.5, 4.5, 2.5, 11, 3.5, 0.45], [-12.5, 4, 4, 11, 3.5, 0.45],
    [0, -1.5, 22, 30, 6, 0.85], [-12, -0.5, 16, 18, 5, 0.6], [11, -0.5, 18, 18, 5, 0.6],
  ];
  const mist: { s: THREE.Sprite; base: THREE.Vector3; k: number }[] = [];
  const r = rng(606);
  banks.forEach(([x, y, z, w, h, op], i) => {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const u = uv().sub(0.5).mul(vec3(2, 2, 0).xy);
    const feather = float(1).sub(smoothstep(0.35, 1.0, length(u)));
    const drift = time.mul(0.012);
    const n = mx_noise_float(vec3(uv().x.mul(2.2).add(drift).add(i * 7.3), uv().y.mul(1.4), float(i))).mul(0.5).add(0.5);
    const soft = clamp(viewportLinearDepth.sub(linearDepth()).mul(cameraFar.sub(cameraNear)).div(4.0), 0, 1);
    mat.colorNode = uMistColor;
    mat.opacityNode = feather.mul(feather).mul(smoothstep(0.25, 0.85, n)).mul(soft).mul(uMistOpacity).mul(op);
    mat.rotationNode = float(r.range(-0.05, 0.05));
    const s = fx(new THREE.Sprite(mat), 'mist');
    s.position.set(x, y, z);
    s.scale.set(w, h, 1);
    s.renderOrder = 2;
    group.add(s);
    mist.push({ s, base: s.position.clone(), k: i });
  });

  // ---- 引路金光 golden guiding wisp -------------------------------------------------------
  const gold = hex(A.wisp.gold).mul(A.wisp.intensity);
  const c = censerTop;
  const wispCurve = new THREE.CatmullRomCurve3(Array.from({ length: 9 }, (_, i) => {
    const s = i / 8;
    return new THREE.Vector3(c.x + 0.16 * Math.sin(s * 5.5) * s + 0.12 * s, c.y + 0.05 + s * 2.9, c.z - 0.55 * s ** 1.5 + 0.14 * Math.cos(s * 4.2) * s);
  }));
  {
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const s = uv().y, across = float(1).sub(abs(uv().x.mul(2).sub(1)));
    // broken, wispy filaments: two noise octaves gate the ribbon into drifting strands with gaps,
    // gaussian-ish edges, and a long fade so it never reads as a solid stripe
    const flow = smoothstep(0.42, 0.85, mx_noise_float(vec3(s.mul(9).sub(time.mul(0.35)), uv().x.mul(2.5), 0)).mul(0.35).add(mx_noise_float(vec3(s.mul(23).sub(time.mul(0.6)), uv().x.mul(5), 3)).mul(0.15)).add(0.5));
    const alpha = across.mul(across).mul(across).mul(smoothstep(0.0, 0.2, s)).mul(float(1).sub(smoothstep(0.45, 1.0, s))).mul(flow).mul(0.4);
    // glow lives in the emissive term (black base colour): identical unlit look, and the post pass
    // picks it up through its pass-level `emissive` bloom output
    mat.colorNode = vec3(0);
    // additive: premultiply the glow by alpha in the emissive itself (opacity 1), so the bloom MRT
    // channel sees exactly the light that reaches the frame, not the full-strength quad
    mat.emissiveNode = gold.mul(alpha);
    mat.opacityNode = float(1);
    mat.positionNode = positionLocal.add(vec3(sin(time.mul(0.8).add(s.mul(6))).mul(0.06).mul(s), 0, cos(time.mul(0.6).add(s.mul(5))).mul(0.05).mul(s)));
    const m = fx(new THREE.Mesh(ribbon(wispCurve, 96, (q) => 0.035 + 0.1 * q, 0.6), mat), 'wisp');
    m.userData.fxWidth = 0.135;
    group.add(m);
  }

  // ---- drifting golden embers (instanced sprites, motion fully in TSL) ---------------------
  {
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const i = float(instanceIndex);
    const h1 = hash(i), h2 = hash(i.add(17.3)), h3 = hash(i.add(41.7));
    const life = fract(h1.add(time.mul(h2.mul(0.06).add(0.05))));
    const rad = h3.mul(0.45).mul(life).add(0.1);
    const ang = h2.mul(6.283).add(life.mul(2.5)).add(time.mul(0.2));
    mat.positionNode = vec3(cos(ang).mul(rad).add(c.x), life.mul(3.1).add(c.y + 0.08), sin(ang).mul(rad).add(c.z).sub(life.mul(0.45)));
    mat.scaleNode = h3.mul(0.02).add(0.012).mul(float(1).sub(life.mul(0.6)));
    const col = mix(hex(A.wisp.emberColor), hex(A.wisp.gold), h2).mul(2.5);
    const dot = float(1).sub(smoothstep(0.0, 0.5, length(uv().sub(0.5))));
    const alpha = dot.mul(dot).mul(smoothstep(0.0, 0.1, life)).mul(float(1).sub(smoothstep(0.7, 1.0, life)));
    mat.colorNode = vec3(0);
    mat.emissiveNode = col.mul(alpha);
    mat.opacityNode = float(1);
    const sp = fx(new THREE.Sprite(mat), 'embers');
    sp.count = A.wisp.embers;
    sp.userData.fxWidth = 0.035;
    group.add(sp);
  }

  // ---- incense smoke: 3 thin curling plumes from the stick tips ---------------------------
  incenseTips.forEach((tip, k) => {
    const curve = new THREE.CatmullRomCurve3(Array.from({ length: 8 }, (_, i) => {
      const s = i / 7;
      return new THREE.Vector3(tip.x + 0.1 * Math.sin(s * 6 + k * 2) * s, tip.y + 0.02 + s * 1.5, tip.z + 0.08 * Math.cos(s * 5 + k) * s - 0.2 * s * s);
    }));
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const s = uv().y, across = float(1).sub(abs(uv().x.mul(2).sub(1)));
    const flow = mx_noise_float(vec3(s.mul(5).sub(time.mul(0.25)), uv().x.mul(2), float(k * 3))).mul(0.5).add(0.5);
    mat.colorNode = hex(A.smoke.color);
    mat.opacityNode = smoothstep(0, 0.8, across).mul(smoothstep(0, 0.08, s)).mul(float(1).sub(smoothstep(0.45, 1, s))).mul(flow).mul(A.smoke.opacity);
    mat.positionNode = positionLocal.add(vec3(sin(time.mul(0.9).add(s.mul(7)).add(k)).mul(0.05).mul(s), 0, 0));
    const mesh = fx(new THREE.Mesh(ribbon(curve, 48, (q) => 0.012 + 0.16 * q * q, 1.2), mat), 'smoke');
    group.add(mesh);
  });

  scene.add(group);
  return {
    group, time,
    setMood(mood) {
      const m = A[mood];
      uFogColor.value.set(m.fogColor);
      uDensity.value = m.fogDensity; uFalloff.value = m.fogFalloff; uBase.value = m.fogBase;
      uAerial.value = m.aerial; uAerialStart.value = m.aerialStart; uMax.value = m.maxFog;
      uMistColor.value.set(m.mistColor); uMistOpacity.value = m.mistOpacity;
    },
    update(t) {
      for (const { s, base, k } of mist) s.position.set(base.x + Math.sin(t * 0.03 + k) * 1.6, base.y + Math.sin(t * 0.05 + k * 1.7) * 0.25, base.z);
    },
  };
}
