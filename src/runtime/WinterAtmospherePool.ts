import * as THREE from 'three';
import { SpriteNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  abs,
  cameraPosition,
  cos,
  exp,
  float,
  floor,
  fract,
  instancedBufferAttribute,
  length,
  max,
  mix,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { prngNext } from './detMath';
import { getVolumeNoiseLUT, lutFbm } from './VolumeNoiseLUT';

type V4 = Node<'vec4'>;

export interface WinterAtmosphereOptions {
  /** Number of wind-drifted snow flurry flakes (default `1800`). */
  readonly snowCount?: number;
  /** Camera-centered wrapping snow volume dimensions in meters `[W, H, D]` (default `[50, 24, 50]`). */
  readonly snowVolumeSize?: readonly [number, number, number];
  /** World-space brazier anchor positions emitting rising `2200K` embers. */
  readonly brazierPositions?: ReadonlyArray<readonly [number, number, number] | THREE.Vector3>;
  /** Total rising ember spark particles distributed across `brazierPositions` (default `240`). */
  readonly emberCount?: number;
  /** World-space incense censer anchor positions (defaults to `brazierPositions` when omitted). */
  readonly incensePositions?: ReadonlyArray<readonly [number, number, number] | THREE.Vector3>;
  /** Total incense smoke wisp billboards (default `64`). */
  readonly smokeCount?: number;
  /** Normalized prevailing wind vector (default `[0.72, -0.18, 0.67]`, Northwest->Southeast). */
  readonly windDirection?: readonly [number, number, number];
  /** Base wind gust strength multiplier (default `1.0`). */
  readonly baseGustStrength?: number;
  /** Deterministic PRNG seed (default `0x19022026`). */
  readonly seed?: number;
  /** Initial volume center position (default `(0, 0, 0)`). */
  readonly initialCenter?: readonly [number, number, number] | THREE.Vector3;
}

export interface WinterAtmosphereCounts {
  readonly snow: number;
  readonly embers: number;
  readonly smoke: number;
}

export interface WinterAtmospherePoolHandle {
  readonly group: THREE.Group;
  readonly snowSprite: THREE.Sprite;
  readonly emberSprite: THREE.Sprite | null;
  readonly smokeSprite: THREE.Sprite | null;
  /** Shared wind simulation clock uniform (seconds) for syncing banners, lanterns & wind-bells. */
  readonly windTimeUniform: UniformNode<'float', number>;
  /** Shared wind gust multiplier uniform for syncing cloth & wind-bells. */
  readonly gustStrengthUniform: UniformNode<'float', number>;
  /** Shared normalized wind direction vector uniform. */
  readonly windDirUniform: UniformNode<'vec3', THREE.Vector3>;
  /** Camera-centered snow wrapping volume center uniform. */
  readonly volumeCenterUniform: UniformNode<'vec3', THREE.Vector3>;
  readonly counts: WinterAtmosphereCounts;
  /** Advance wind simulation clock, gusts, and camera-centered snow wrapping volume (zero-GC). */
  update(dt: number, cameraOrPos?: THREE.Object3D | THREE.Vector3): void;
  setWindDirection(x: number, y: number, z: number): void;
  setBaseGustStrength(strength: number): void;
  dispose(): void;
}

function tagParticleObject(obj: THREE.Object3D): void {
  const ud = obj.userData as Record<string, unknown>;
  ud.skipCouplingField = true;
  ud.skipContactAo = true;
  ud.noCollider = true;
  ud.noRaycast = true;
}

function toTuple3(p: readonly [number, number, number] | THREE.Vector3): readonly [number, number, number] {
  return p instanceof THREE.Vector3 ? [p.x, p.y, p.z] : p;
}

/**
 * Zero-GC pure GPU instanced winter atmosphere pool (WebGPU & WebGL2 TSL `SpriteNodeMaterial`):
 * - `1,800` wind-drifted snow flurry flakes wrapping seamlessly inside a `50m x 24m x 50m` camera-centered volume.
 * - Rising `2200K` brazier ember sparks (`~240` particles, `AdditiveBlending`).
 * - Soft curling incense censer smoke wisps (`~64` billboards, `VolumeNoiseLUT`-backed erosion).
 * Exports shared `windTimeUniform`, `gustStrengthUniform`, and `windDirUniform` for synced banners & wind-bells.
 */
export class WinterAtmospherePool implements WinterAtmospherePoolHandle {
  readonly group: THREE.Group;
  readonly snowSprite: THREE.Sprite;
  readonly emberSprite: THREE.Sprite | null;
  readonly smokeSprite: THREE.Sprite | null;

  readonly windTimeUniform: UniformNode<'float', number>;
  readonly gustStrengthUniform: UniformNode<'float', number>;
  readonly windDirUniform: UniformNode<'vec3', THREE.Vector3>;
  readonly volumeCenterUniform: UniformNode<'vec3', THREE.Vector3>;
  readonly counts: WinterAtmosphereCounts;

  private baseGustStrength: number;
  private readonly disposables: SpriteNodeMaterial[] = [];
  private readonly tmpPos = new THREE.Vector3();

  constructor(opts: WinterAtmosphereOptions = {}) {
    getVolumeNoiseLUT();

    const snowCount = Math.max(0, Math.floor(opts.snowCount ?? 1800));
    const [volW, volH, volD] = opts.snowVolumeSize ?? [50, 24, 50];
    const halfW = volW * 0.5;
    const halfH = volH * 0.5;
    const halfD = volD * 0.5;

    const braziers = (opts.brazierPositions ?? []).map(toTuple3);
    const incenses = (opts.incensePositions ?? opts.brazierPositions ?? []).map(toTuple3);
    const emberCount = braziers.length > 0 ? Math.max(0, Math.floor(opts.emberCount ?? 240)) : 0;
    const smokeCount = incenses.length > 0 ? Math.max(0, Math.floor(opts.smokeCount ?? 64)) : 0;

    const wdRaw = opts.windDirection ?? [0.72, -0.18, 0.67];
    const wdLen = Math.hypot(wdRaw[0], wdRaw[1], wdRaw[2]) || 1;
    this.baseGustStrength = opts.baseGustStrength ?? 1.0;

    const initCenter = opts.initialCenter ? toTuple3(opts.initialCenter) : ([0, 0, 0] as const);

    this.windTimeUniform = uniform(0.0);
    this.gustStrengthUniform = uniform(this.baseGustStrength);
    this.windDirUniform = uniform(
      new THREE.Vector3(wdRaw[0] / wdLen, wdRaw[1] / wdLen, wdRaw[2] / wdLen),
    );
    this.volumeCenterUniform = uniform(
      new THREE.Vector3(initCenter[0], initCenter[1], initCenter[2]),
    );

    const rngState = new Uint32Array(1);
    rngState[0] = (opts.seed ?? 0x19022026) >>> 0;

    this.group = new THREE.Group();
    this.group.name = 'runtime/winter-atmosphere-pool';
    tagParticleObject(this.group);

    // 1. Snow Flurry Pool (1,800 camera-centered wrapping flakes, 1 GPU draw call)
    this.snowSprite = this.buildSnowSprite(
      snowCount,
      volW,
      volH,
      volD,
      halfW,
      halfH,
      halfD,
      rngState,
    );
    this.group.add(this.snowSprite);

    // 2. Brazier 2200K Rising Ember Sparks (~240 particles, 1 GPU draw call)
    this.emberSprite =
      emberCount > 0 ? this.buildEmberSprite(braziers, emberCount, rngState) : null;
    if (this.emberSprite) {
      this.group.add(this.emberSprite);
    }

    // 3. Incense Censer Soft Smoke Wisps (~64 billboards, 1 GPU draw call)
    this.smokeSprite =
      smokeCount > 0 ? this.buildSmokeSprite(incenses, smokeCount, rngState) : null;
    if (this.smokeSprite) {
      this.group.add(this.smokeSprite);
    }

    this.counts = {
      snow: snowCount,
      embers: emberCount,
      smoke: smokeCount,
    };
  }

  private buildSnowSprite(
    count: number,
    volW: number,
    volH: number,
    volD: number,
    halfW: number,
    halfH: number,
    halfD: number,
    rngState: Uint32Array,
  ): THREE.Sprite {
    const safeCount = Math.max(1, count);
    const dataA = new Float32Array(safeCount * 4);
    const dataB = new Float32Array(safeCount * 4);

    for (let i = 0; i < safeCount; i++) {
      const o = i * 4;
      // dataA: [baseX, baseY, baseZ, fallSpeed]
      dataA[o] = prngNext(rngState, 0) * volW - halfW;
      dataA[o + 1] = prngNext(rngState, 0) * volH - halfH;
      dataA[o + 2] = prngNext(rngState, 0) * volD - halfD;
      dataA[o + 3] = 1.15 + prngNext(rngState, 0) * 1.45;
      // dataB: [sizeM, phase, flutterFreq, alphaScale]
      dataB[o] = 0.038 + Math.pow(prngNext(rngState, 0), 1.65) * 0.095;
      dataB[o + 1] = prngNext(rngState, 0) * Math.PI * 2;
      dataB[o + 2] = 0.8 + prngNext(rngState, 0) * 1.65;
      dataB[o + 3] = 0.42 + prngNext(rngState, 0) * 0.48;
    }

    const attrA = new THREE.InstancedBufferAttribute(dataA, 4);
    const attrB = new THREE.InstancedBufferAttribute(dataB, 4);
    const aNode = instancedBufferAttribute(attrA, 'vec4') as unknown as V4;
    const bNode = instancedBufferAttribute(attrB, 'vec4') as unknown as V4;

    const t = this.windTimeUniform;
    const g = this.gustStrengthUniform;
    const wDir = this.windDirUniform;
    const center = this.volumeCenterUniform;
    const boxSize = vec3(volW, volH, volD);
    const halfBox = vec3(halfW, halfH, halfD);

    const basePos = aNode.xyz;
    const fallSpeed = aNode.w;
    const flakeSize = bNode.x;
    const phase = bNode.y;
    const flutterFreq = bNode.z;
    const alphaScale = bNode.w;

    // Cross-wind sinusoidal flutter + wind-driven advection (floor-wrap guarantees identical WGSL/GLSL behavior)
    const flutterX = sin(t.mul(flutterFreq).add(phase)).mul(0.85);
    const flutterZ = cos(t.mul(flutterFreq.mul(0.83)).add(phase.mul(1.7))).mul(0.85);
    const windSpeed = fallSpeed.mul(1.85).mul(g);
    const drift = vec3(
      wDir.x.mul(windSpeed).mul(t).add(flutterX),
      float(-1).mul(fallSpeed).mul(t),
      wDir.z.mul(windSpeed).mul(t).add(flutterZ),
    );
    const rel = basePos.add(drift).sub(center).add(halfBox);
    const wrapped = rel.sub(floor(rel.div(boxSize)).mul(boxSize)).sub(halfBox);
    const worldPos = center.add(wrapped);

    // Edge fade within camera-centered box + near-camera fade so flakes never pop or clip the lens
    const edgeNorm = max(
      abs(wrapped.x).div(halfW),
      max(abs(wrapped.y).div(halfH), abs(wrapped.z).div(halfD)),
    );
    const edgeFade = float(1).sub(smoothstep(0.76, 1.0, edgeNorm));
    const camDist = length(worldPos.sub(cameraPosition));
    const nearFade = smoothstep(0.65, 2.2, camDist);

    const q = uv().sub(0.5).mul(2.0);
    const r = length(q);
    const flakeDisc = exp(r.mul(r).mul(-3.6)).mul(float(1).sub(smoothstep(0.62, 1.0, r)));
    const sparkle = float(0.86).add(sin(t.mul(3.2).add(phase.mul(2.0))).mul(0.14));

    const mat = new SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    mat.name = 'runtime/winter-snow-flurry';
    mat.positionNode = worldPos;
    mat.scaleNode = vec2(flakeSize, flakeSize);
    mat.rotationNode = t.mul(0.55).add(phase);
    mat.colorNode = vec3(0.86, 0.91, 0.98).mul(sparkle);
    mat.opacityNode = count > 0 ? flakeDisc.mul(alphaScale).mul(edgeFade).mul(nearFade) : float(0);

    this.disposables.push(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'runtime/winter-snow-sprite';
    sprite.count = safeCount;
    sprite.frustumCulled = false;
    sprite.renderOrder = 12;
    tagParticleObject(sprite);
    return sprite;
  }

  private buildEmberSprite(
    anchors: ReadonlyArray<readonly [number, number, number]>,
    count: number,
    rngState: Uint32Array,
  ): THREE.Sprite {
    const dataA = new Float32Array(count * 4);
    const dataB = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const a = anchors[i % anchors.length];
      const o = i * 4;
      // dataA: [anchorX, anchorY, anchorZ, phase]
      dataA[o] = a[0] + (prngNext(rngState, 0) - 0.5) * 0.34;
      dataA[o + 1] = a[1] + prngNext(rngState, 0) * 0.14;
      dataA[o + 2] = a[2] + (prngNext(rngState, 0) - 0.5) * 0.34;
      dataA[o + 3] = prngNext(rngState, 0);
      // dataB: [riseSpeed, swirlAmp, sizeM, seed]
      dataB[o] = 0.28 + prngNext(rngState, 0) * 0.38;
      dataB[o + 1] = 0.14 + prngNext(rngState, 0) * 0.32;
      dataB[o + 2] = 0.022 + prngNext(rngState, 0) * 0.032;
      dataB[o + 3] = prngNext(rngState, 0) * 19.37;
    }

    const attrA = new THREE.InstancedBufferAttribute(dataA, 4);
    const attrB = new THREE.InstancedBufferAttribute(dataB, 4);
    const aNode = instancedBufferAttribute(attrA, 'vec4') as unknown as V4;
    const bNode = instancedBufferAttribute(attrB, 'vec4') as unknown as V4;

    const t = this.windTimeUniform;
    const g = this.gustStrengthUniform;
    const wDir = this.windDirUniform;

    const life = fract(t.mul(bNode.x).add(aNode.w));
    const swirlAmp = bNode.y;
    const sparkSize = bNode.z.mul(mix(float(1.1), float(0.45), life));
    const seed = bNode.w;

    const swirlAngle = life.mul(9.2).add(seed).add(t.mul(1.4));
    const driftXZ = life.mul(life).mul(g).mul(1.55);
    const worldPos = vec3(
      aNode.x.add(sin(swirlAngle).mul(swirlAmp).mul(life)).add(wDir.x.mul(driftXZ)),
      aNode.y.add(life.mul(3.4)),
      aNode.z.add(cos(swirlAngle.mul(1.13)).mul(swirlAmp).mul(life)).add(wDir.z.mul(driftXZ)),
    );

    const q = uv().sub(0.5).mul(2.0);
    const r = length(q);
    const core = exp(r.mul(r).mul(-5.8)).mul(float(1).sub(smoothstep(0.65, 1.0, r)));
    const flicker = float(0.72).add(sin(t.mul(18.0).add(seed.mul(5.0))).mul(0.28));
    // 2200K incandescent spark cooling to deep ember crimson
    const hotCol = vec3(2.8, 1.25, 0.28);
    const coolCol = vec3(1.15, 0.26, 0.04);
    const col = mix(hotCol, coolCol, smoothstep(0.15, 0.92, life)).mul(flicker);
    const fadeLife = smoothstep(0.0, 0.1, life).mul(float(1).sub(smoothstep(0.55, 1.0, life)));

    const mat = new SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    mat.name = 'runtime/winter-brazier-embers';
    mat.positionNode = worldPos;
    mat.scaleNode = vec2(sparkSize, sparkSize.mul(1.35));
    mat.colorNode = col;
    mat.opacityNode = core.mul(fadeLife).mul(0.92);

    this.disposables.push(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'runtime/winter-embers-sprite';
    sprite.count = count;
    sprite.frustumCulled = false;
    sprite.renderOrder = 14;
    tagParticleObject(sprite);
    return sprite;
  }

  private buildSmokeSprite(
    anchors: ReadonlyArray<readonly [number, number, number]>,
    count: number,
    rngState: Uint32Array,
  ): THREE.Sprite {
    const dataA = new Float32Array(count * 4);
    const dataB = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const a = anchors[i % anchors.length];
      const o = i * 4;
      // dataA: [anchorX, anchorY, anchorZ, phase]
      dataA[o] = a[0] + (prngNext(rngState, 0) - 0.5) * 0.2;
      dataA[o + 1] = a[1] + 0.12;
      dataA[o + 2] = a[2] + (prngNext(rngState, 0) - 0.5) * 0.2;
      dataA[o + 3] = prngNext(rngState, 0);
      // dataB: [rate, baseScale, driftMul, seed]
      dataB[o] = 0.08 + prngNext(rngState, 0) * 0.06;
      dataB[o + 1] = 0.36 + prngNext(rngState, 0) * 0.28;
      dataB[o + 2] = 0.55 + prngNext(rngState, 0) * 0.75;
      dataB[o + 3] = prngNext(rngState, 0) * 11.13;
    }

    const attrA = new THREE.InstancedBufferAttribute(dataA, 4);
    const attrB = new THREE.InstancedBufferAttribute(dataB, 4);
    const aNode = instancedBufferAttribute(attrA, 'vec4') as unknown as V4;
    const bNode = instancedBufferAttribute(attrB, 'vec4') as unknown as V4;

    const t = this.windTimeUniform;
    const g = this.gustStrengthUniform;
    const wDir = this.windDirUniform;

    const life = fract(t.mul(bNode.x).add(aNode.w));
    const seed = bNode.w;
    const wispDrift = life.mul(life).mul(g).mul(bNode.z).mul(2.1);

    const worldPos = vec3(
      aNode.x.add(wDir.x.mul(wispDrift)).add(sin(life.mul(4.5).add(seed)).mul(0.24).mul(life)),
      aNode.y.add(life.mul(3.6)),
      aNode.z.add(wDir.z.mul(wispDrift)).add(cos(life.mul(3.9).add(seed)).mul(0.24).mul(life)),
    );

    const q = uv().sub(0.5).mul(2.0);
    const r = length(q);
    const radial = float(1).sub(smoothstep(0.18, 1.0, r));
    const erodeNoise = lutFbm(
      vec3(q.x.mul(1.75), q.y.mul(1.75), life.mul(1.35).add(seed)),
      2,
    )
      .mul(0.5)
      .add(0.5);
    const fadeLife = smoothstep(0.0, 0.22, life).mul(float(1).sub(smoothstep(0.5, 1.0, life)));

    const scale = bNode.y.add(life.mul(1.35));
    const baseCol = mix(vec3(0.58, 0.50, 0.44), vec3(0.68, 0.72, 0.79), smoothstep(0.0, 0.45, life));
    const nearCamFade = smoothstep(0.8, 2.6, length(positionWorld.sub(cameraPosition)));

    const mat = new SpriteNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: false,
    });
    mat.name = 'runtime/winter-incense-smoke';
    mat.positionNode = worldPos;
    mat.scaleNode = vec2(scale, scale.mul(1.18));
    mat.rotationNode = life.mul(1.2).add(seed);
    mat.colorNode = baseCol;
    mat.opacityNode = radial
      .mul(smoothstep(0.24, 0.78, erodeNoise))
      .mul(fadeLife)
      .mul(nearCamFade)
      .mul(0.22);

    this.disposables.push(mat);
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'runtime/winter-smoke-sprite';
    sprite.count = count;
    sprite.frustumCulled = false;
    sprite.renderOrder = 11;
    tagParticleObject(sprite);
    return sprite;
  }

  update(dt: number, cameraOrPos?: THREE.Object3D | THREE.Vector3): void {
    const clampedDt = dt < 0 ? 0 : dt > 0.1 ? 0.1 : dt;
    const t = this.windTimeUniform.value + clampedDt;
    this.windTimeUniform.value = t;

    // Multi-harmonic winter wind gusts modulating snow, smoke, embers & synced banners/bells
    const gustWave =
      1.0 +
      0.26 * Math.sin(t * 0.55) +
      0.14 * Math.sin(t * 1.37 + 1.2) +
      0.08 * Math.cos(t * 2.41 + 0.4);
    this.gustStrengthUniform.value = Math.max(0.25, this.baseGustStrength * gustWave);

    if (cameraOrPos) {
      if (cameraOrPos instanceof THREE.Vector3) {
        this.volumeCenterUniform.value.copy(cameraOrPos);
      } else {
        cameraOrPos.getWorldPosition(this.tmpPos);
        this.volumeCenterUniform.value.copy(this.tmpPos);
      }
    }
  }

  setWindDirection(x: number, y: number, z: number): void {
    const len = Math.hypot(x, y, z) || 1;
    this.windDirUniform.value.set(x / len, y / len, z / len);
  }

  setBaseGustStrength(strength: number): void {
    this.baseGustStrength = Math.max(0, strength);
  }

  dispose(): void {
    for (let i = 0; i < this.disposables.length; i++) {
      this.disposables[i].dispose();
    }
    this.disposables.length = 0;
  }
}

export function createWinterAtmospherePool(
  opts?: WinterAtmosphereOptions,
): WinterAtmospherePoolHandle {
  return new WinterAtmospherePool(opts);
}
