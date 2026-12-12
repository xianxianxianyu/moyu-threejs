/**
 * 018 · Combat VFX (presentation only; reads kernel events and α-interpolated weapon poses, never writes simulation).
 *
 * Zero allocation in the per-frame path: every buffer, pool and scratch object is preallocated here.
 */
import * as THREE from 'three';
import { MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { attribute, float, mix, smoothstep, uniform, uv, vec3 } from 'three/tsl';

type V3 = Node<'vec3'>;
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

function glowMaterial(name: string, col: V3, intensity: number, opacity: Node<'float'>): MeshStandardNodeMaterial {
  const m = new MeshStandardNodeMaterial();
  m.name = name;
  m.colorNode = vec3(0);
  m.emissiveNode = col.mul(intensity).mul(opacity);
  m.opacityNode = opacity;
  m.transparent = true;
  m.depthWrite = false;
  m.blending = THREE.AdditiveBlending;
  m.side = THREE.DoubleSide;
  m.roughness = 1;
  m.metalness = 0;
  return m;
}

// ---------------------------------------------------------------------------
// Crescent slash ribbon
// ---------------------------------------------------------------------------

export class SlashTrail {
  readonly mesh: THREE.Mesh;
  private readonly n: number;
  private readonly ring: Float32Array; // per sample: ax ay az bx by bz age
  private head = 0;
  private count = 0;
  private readonly pos: Float32Array;
  private readonly alpha: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly life: number;

  constructor(name: string, col: string, samples = 26, life = 0.16) {
    this.n = samples;
    this.life = life;
    this.ring = new Float32Array(samples * 7);
    this.pos = new Float32Array(samples * 2 * 3);
    this.alpha = new Float32Array(samples * 2);
    const uvs = new Float32Array(samples * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < samples; i++) {
      uvs[i * 4] = i / (samples - 1);
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = i / (samples - 1);
      uvs[i * 4 + 3] = 1;
      if (i < samples - 1) {
        const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('trailAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(idx);
    const a = attribute<'float'>('trailAlpha');
    const across = uv().y;
    const edge = smoothstep(0.0, 0.25, across).mul(float(1).sub(smoothstep(0.75, 1.0, across)).mul(0.6).add(0.4));
    const core = smoothstep(0.55, 1.0, across);
    const op = a.mul(edge);
    const mat = glowMaterial(name, mix(hex(col), hex('#ffd98a'), core.mul(0.6)), 3.2, op);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  push(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const o = this.head * 7;
    const r = this.ring;
    r[o] = ax; r[o + 1] = ay; r[o + 2] = az; r[o + 3] = bx; r[o + 4] = by; r[o + 5] = bz; r[o + 6] = 0;
    this.head = (this.head + 1) % this.n;
    if (this.count < this.n) this.count++;
  }

  update(dt: number): void {
    const r = this.ring;
    let live = 0;
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - this.count + k + this.n) % this.n;
      r[i * 7 + 6] += dt;
    }
    while (this.count > 0) {
      const oldest = (this.head - this.count + this.n) % this.n;
      if (r[oldest * 7 + 6] > this.life) this.count--;
      else break;
    }
    for (let k = 0; k < this.n; k++) {
      const v = k * 2;
      if (k < this.count) {
        const i = (this.head - this.count + k + this.n) % this.n;
        const o = i * 7;
        this.pos[v * 3] = r[o]; this.pos[v * 3 + 1] = r[o + 1]; this.pos[v * 3 + 2] = r[o + 2];
        this.pos[v * 3 + 3] = r[o + 3]; this.pos[v * 3 + 4] = r[o + 4]; this.pos[v * 3 + 5] = r[o + 5];
        const f = Math.max(0, 1 - r[o + 6] / this.life) * ((k + 1) / this.count);
        this.alpha[v] = f;
        this.alpha[v + 1] = f;
        live++;
      } else {
        // Collapse unused samples onto the newest one (degenerate, invisible).
        const src = this.count > 0 ? ((this.head - 1 + this.n) % this.n) * 7 : 0;
        this.pos[v * 3] = r[src]; this.pos[v * 3 + 1] = r[src + 1]; this.pos[v * 3 + 2] = r[src + 2];
        this.pos[v * 3 + 3] = r[src + 3]; this.pos[v * 3 + 4] = r[src + 4]; this.pos[v * 3 + 5] = r[src + 5];
        this.alpha[v] = 0;
        this.alpha[v + 1] = 0;
      }
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.trailAlpha as THREE.BufferAttribute).needsUpdate = true;
    this.mesh.visible = live > 1;
  }

  clear(): void {
    this.count = 0;
  }
}

// ---------------------------------------------------------------------------
// Impact sparks (instanced pool)
// ---------------------------------------------------------------------------

export class SparkPool {
  readonly mesh: THREE.InstancedMesh;
  private readonly cap: number;
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private next = 0;
  private seed = 0x5a17c0de;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly t = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(cap = 220) {
    this.cap = cap;
    this.p = new Float32Array(cap * 3);
    this.v = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    const geo = new THREE.OctahedronGeometry(0.012, 0);
    geo.scale(1, 5, 1);
    const mat = glowMaterial('vfx018/impact-sparks', hex('#ffc35a'), 7.5, float(1));
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.name = 'vfx018_sparks';
    this.mesh.frustumCulled = false;
    this.mesh.count = cap;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < cap; i++) this.mesh.setMatrixAt(i, this.m);
  }

  private rand(): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  burst(x: number, y: number, z: number, count: number, speed: number): void {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.cap;
      const th = this.rand() * Math.PI * 2;
      const ph = Math.acos(1 - 2 * this.rand() * 0.85);
      const sp = speed * (0.35 + this.rand() * 0.9);
      this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
      this.v[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
      this.v[i * 3 + 1] = Math.cos(ph) * sp + 1.2;
      this.v[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
      this.maxLife[i] = 0.25 + this.rand() * 0.45;
      this.life[i] = this.maxLife[i];
    }
  }

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const o = i * 3;
      this.v[o + 1] -= 9.8 * dt;
      this.v[o] *= 1 - 1.5 * dt;
      this.v[o + 2] *= 1 - 1.5 * dt;
      this.p[o] += this.v[o] * dt;
      this.p[o + 1] += this.v[o + 1] * dt;
      this.p[o + 2] += this.v[o + 2] * dt;
      if (this.p[o + 1] < 0.01) {
        this.p[o + 1] = 0.01;
        this.v[o + 1] *= -0.3;
      }
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      if (this.life[i] <= 0) {
        this.m.makeScale(0, 0, 0);
      } else {
        this.dir.set(this.v[o], this.v[o + 1], this.v[o + 2]);
        const sp = this.dir.length();
        if (sp > 1e-5) this.dir.multiplyScalar(1 / sp);
        else this.dir.set(0, 1, 0);
        this.q.setFromUnitVectors(this.up, this.dir);
        const sc = 0.4 + 0.6 * k;
        this.s.set(sc, sc * (0.6 + Math.min(1.6, sp * 0.18)), sc);
        this.t.set(this.p[o], this.p[o + 1], this.p[o + 2]);
        this.m.compose(this.t, this.q, this.s);
      }
      this.mesh.setMatrixAt(i, this.m);
    }
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Ground shockwave rings
// ---------------------------------------------------------------------------

export class ShockwavePool {
  readonly group = new THREE.Group();
  private readonly rings: { mesh: THREE.Mesh; op: { value: number }; t: number; radius: number }[] = [];

  constructor(count = 4) {
    this.group.name = 'vfx018_shockwaves';
    const geo = new THREE.RingGeometry(0.86, 1.0, 72, 1);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const u = uniform(0);
      const r = uv().x;
      void r;
      const mat = glowMaterial(`vfx018/shockwave-${i}`, hex('#ffb44a'), 5.0, u as unknown as Node<'float'>);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.rings.push({ mesh, op: u as unknown as { value: number }, t: 99, radius: 1 });
    }
  }

  spawn(x: number, z: number, radius: number): void {
    let best = this.rings[0];
    for (const r of this.rings) if (r.t > best.t) best = r;
    best.t = 0;
    best.radius = radius;
    best.mesh.position.set(x, 0.025, z);
    best.mesh.visible = true;
  }

  update(dt: number): void {
    for (const r of this.rings) {
      if (r.t > 0.7) {
        r.mesh.visible = false;
        continue;
      }
      r.t += dt;
      const k = Math.min(1, r.t / 0.6);
      const e = 1 - (1 - k) * (1 - k);
      const s = 0.15 + e * r.radius;
      r.mesh.scale.set(s, 1, s);
      r.op.value = (1 - k) * (1 - k);
    }
  }
}

// ---------------------------------------------------------------------------
// Golden phantom afterimage (Perfect Dodge)
// ---------------------------------------------------------------------------

export class Afterimage {
  readonly root: THREE.Object3D;
  private readonly srcNodes: THREE.Object3D[] = [];
  private readonly dstNodes: THREE.Object3D[] = [];
  private readonly op: { value: number };
  private t = 99;

  constructor(source: THREE.Object3D) {
    const u = uniform(0);
    this.op = u as unknown as { value: number };
    const mat = glowMaterial('vfx018/perfect-dodge-phantom', hex('#ffbf4d'), 0.9, (u as unknown as Node<'float'>).mul(0.22));
    this.root = source.clone(true);
    this.root.name = 'vfx018_afterimage';
    source.traverse((o) => this.srcNodes.push(o));
    this.root.traverse((o) => {
      this.dstNodes.push(o);
      if (o instanceof THREE.Mesh) {
        o.material = mat;
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    this.root.visible = false;
  }

  trigger(): void {
    for (let i = 0; i < this.srcNodes.length && i < this.dstNodes.length; i++) {
      const s = this.srcNodes[i], d = this.dstNodes[i];
      d.position.copy(s.position);
      d.quaternion.copy(s.quaternion);
      d.scale.copy(s.scale);
    }
    this.t = 0;
    this.root.visible = true;
  }

  update(dt: number): void {
    if (this.t > 0.55) {
      this.root.visible = false;
      return;
    }
    this.t += dt;
    const k = Math.min(1, this.t / 0.55);
    this.op.value = (1 - k) * (1 - k);
  }
}

// ---------------------------------------------------------------------------
// Drifting courtyard embers
// ---------------------------------------------------------------------------

export class EmberField {
  readonly mesh: THREE.InstancedMesh;
  private readonly n: number;
  private readonly data: Float32Array; // x0 z0 y0 speed phase radius scale
  private readonly dummy = new THREE.Object3D();

  constructor(n = 140, radius = 15) {
    this.n = n;
    this.data = new Float32Array(n * 7);
    let seed = 0x0018e3be;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * radius;
      const o = i * 7;
      this.data[o] = Math.cos(a) * r;
      this.data[o + 1] = Math.sin(a) * r;
      this.data[o + 2] = rand() * 5.5;
      this.data[o + 3] = 0.15 + rand() * 0.35;
      this.data[o + 4] = rand() * Math.PI * 2;
      this.data[o + 5] = 0.2 + rand() * 0.6;
      this.data[o + 6] = 0.5 + rand();
    }
    const geo = new THREE.OctahedronGeometry(0.012, 0);
    const mat = glowMaterial('vfx018/courtyard-embers', hex('#ff9a3a'), 5.5, float(0.9));
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.name = 'vfx018_embers';
    this.mesh.frustumCulled = false;
  }

  update(t: number): void {
    const d = this.dummy;
    for (let i = 0; i < this.n; i++) {
      const o = i * 7;
      const y = ((this.data[o + 2] + t * this.data[o + 3]) % 5.6) + 0.05;
      const ph = this.data[o + 4];
      const rr = this.data[o + 5];
      d.position.set(this.data[o] + Math.sin(t * 0.6 + ph) * rr, y, this.data[o + 1] + Math.cos(t * 0.5 + ph * 1.3) * rr);
      const s = this.data[o + 6] * (0.35 + 0.65 * Math.sin(Math.min(1, y / 5.6) * Math.PI));
      d.scale.set(s, s * 1.5, s);
      d.rotation.set(t + ph, t * 1.3, 0);
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
