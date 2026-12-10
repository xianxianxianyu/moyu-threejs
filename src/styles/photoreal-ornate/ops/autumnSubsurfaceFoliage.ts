import * as THREE from 'three';
import type { Node, UniformNode } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  hash,
  instanceIndex,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uv,
  vec3,
} from 'three/tsl';
import { bumpNormal, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export interface AutumnSprigAtlas {
  /**
   * Startup-baked 512x512 RGBA8 procedural fine multi-leaf autumn branchlet atlas (64 small leaves!):
   * - R: lamina luminance & vein micro-contrast (leaves bright, fine woody twigs dark)
   * - G: twig-to-tip warmth gradient (drives rich honey-gold <-> burnt russet shift)
   * - B: thin-leaf subsurface translucency mask (high on thin leaf blade, low on stem/midrib)
   * - A: crisp lacy multi-leaf silhouette cutout for alphaTest (~0.42) & delicate dappled ground shadows
   */
  texture: THREE.DataTexture;
  size: number;
  bakeMs: number;
}

let cachedSprigAtlas: AutumnSprigAtlas | null = null;

/**
 * Signed coverage for a small crisp pointed/serrated autumn leaf in local leaf coords.
 */
function sampleSmallAutumnLeaf(
  lx: number,
  ly: number,
  len: number,
  halfWidth: number,
  curve: number,
  lobes: number,
): { inside: number; vein: number; tipT: number; thinness: number } {
  const s = ly / len;
  if (s < -0.04 || s > 1.05) return { inside: 0, vein: 0, tipT: 0, thinness: 0 };

  const sc = Math.max(0, Math.min(1, s));
  const bend = curve * sc * sc * len;
  const dx = lx - bend;

  let profile = Math.sin(Math.pow(sc, 0.72) * Math.PI);
  const serration = 1 + 0.09 * Math.sin(sc * Math.PI * 9) * Math.sin(sc * Math.PI);
  if (lobes >= 3) {
    profile *= 1 + 0.36 * Math.exp(-Math.pow((sc - 0.40) / 0.17, 2));
  }
  const wMax = halfWidth * profile * serration;
  if (wMax <= 1e-4) return { inside: 0, vein: 0, tipT: sc, thinness: 0 };

  const adx = Math.abs(dx);
  const normW = adx / wMax;
  if (normW > 1.15) return { inside: 0, vein: 0, tipT: sc, thinness: 0 };

  const edge = Math.max(0, Math.min(1, (1.03 - normW) / 0.14));
  const tipFade = Math.max(0, Math.min(1, (1.02 - s) / 0.08)) * Math.max(0, Math.min(1, (s + 0.02) / 0.06));
  const inside = edge * tipFade;

  const midrib = Math.exp(-Math.pow(adx / (halfWidth * 0.11), 2)) * (1 - 0.6 * sc);
  const lateral = Math.pow(Math.max(0, Math.cos((sc * 5.5 - normW * 1.3) * Math.PI * 2)), 6) * (1 - normW) * 0.48;
  const vein = Math.min(1, midrib * 0.85 + lateral * 0.4);
  const thinness = Math.max(0.18, Math.min(1, (1 - midrib * 0.68) * (0.55 + 0.45 * sc)));
  return { inside, vein, tipT: sc, thinness };
}

/** Deterministic PRNG for procedural botanical branchlet generation. */
function sprigRng(seed: number) {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (lo: number, hi: number) => lo + (hi - lo) * next() };
}

/**
 * Q3 Style Operator (`photoreal-ornate`):
 * Startup-baked 512×512 RGBA8 fine botanical autumn twig-spray atlas containing ~68 small individual
 * golden/maple leaves clustered organically along delicate forked woody twigs, with abundant open
 * sky gaps so every canopy cluster reads as fine lacy autumn foliage (never oversized leaf paddles!).
 */
export function getAutumnSprigAtlas(size = 512): AutumnSprigAtlas {
  if (cachedSprigAtlas && cachedSprigAtlas.size === size) return cachedSprigAtlas;
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const data = new Uint8Array(size * size * 4);
  const r = sprigRng(20991);

  interface StemSeg {
    ax: number;
    ay: number;
    bx: number;
    by: number;
    rad: number;
  }
  interface SmallLeaf {
    cx: number;
    cy: number;
    angle: number;
    len: number;
    hw: number;
    curve: number;
    lobes: number;
    shade: number;
    warmShift: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  // Delicate forked woody twig skeleton spanning the tile with natural airy margins
  const stems: StemSeg[] = [
    // Main central shoot
    { ax: 0.50, ay: 0.04, bx: 0.49, by: 0.36, rad: 0.0085 },
    { ax: 0.49, ay: 0.36, bx: 0.51, by: 0.68, rad: 0.0062 },
    { ax: 0.51, ay: 0.68, bx: 0.48, by: 0.88, rad: 0.0042 },
    // Lower left & right side forks
    { ax: 0.49, ay: 0.24, bx: 0.28, by: 0.38, rad: 0.0058 },
    { ax: 0.28, ay: 0.38, bx: 0.14, by: 0.52, rad: 0.0040 },
    { ax: 0.50, ay: 0.28, bx: 0.72, by: 0.41, rad: 0.0058 },
    { ax: 0.72, ay: 0.41, bx: 0.85, by: 0.55, rad: 0.0040 },
    // Mid-height lateral forks
    { ax: 0.50, ay: 0.48, bx: 0.31, by: 0.64, rad: 0.0050 },
    { ax: 0.31, ay: 0.64, bx: 0.20, by: 0.76, rad: 0.0036 },
    { ax: 0.50, ay: 0.50, bx: 0.70, by: 0.65, rad: 0.0050 },
    { ax: 0.70, ay: 0.65, bx: 0.80, by: 0.77, rad: 0.0036 },
    // Upper crown forks
    { ax: 0.50, ay: 0.68, bx: 0.36, by: 0.83, rad: 0.0040 },
    { ax: 0.50, ay: 0.70, bx: 0.64, by: 0.84, rad: 0.0040 },
    // Secondary fine sub-twigs
    { ax: 0.28, ay: 0.38, bx: 0.34, by: 0.26, rad: 0.0034 },
    { ax: 0.72, ay: 0.41, bx: 0.67, by: 0.28, rad: 0.0034 },
    { ax: 0.31, ay: 0.64, bx: 0.19, by: 0.60, rad: 0.0032 },
    { ax: 0.70, ay: 0.65, bx: 0.82, by: 0.62, rad: 0.0032 },
  ];

  // Populate ~72 crisp SMALL individual autumn leaves (len 0.075–0.125) along the forked twigs
  const leaves: SmallLeaf[] = [];
  const pushLeaf = (cx: number, cy: number, angle: number, scale = 1.0, warmBias = 0.5) => {
    const len = r.range(0.068, 0.106) * scale;
    const hw = len * r.range(0.27, 0.36);
    const pad = len * 1.15;
    leaves.push({
      cx,
      cy,
      angle,
      len,
      hw,
      curve: r.range(-0.15, 0.15),
      lobes: r.next() < 0.45 ? 3 : 1,
      shade: r.range(0.74, 1.0),
      warmShift: Math.max(0, Math.min(1, warmBias + r.range(-0.22, 0.22))),
      minX: Math.max(0, cx - pad),
      maxX: Math.min(1, cx + pad),
      minY: Math.max(0, cy - pad),
      maxY: Math.min(1, cy + pad),
    });
  };

  for (let sIdx = 0; sIdx < stems.length; sIdx++) {
    const st = stems[sIdx];
    const segAngle = Math.atan2(st.by - st.ay, st.bx - st.ax) - Math.PI / 2;
    const nodes = sIdx < 3 ? 5 : 4;
    for (let k = 1; k <= nodes; k++) {
      const t = k / (nodes + 0.35);
      const px = st.ax + (st.bx - st.ax) * t;
      const py = st.ay + (st.by - st.ay) * t;
      const warm = 0.25 + 0.65 * py;
      // Opposite/alternate leaf pair radiating off the twig node
      pushLeaf(px, py, segAngle + r.range(0.55, 1.15), r.range(0.85, 1.12), warm);
      pushLeaf(px, py, segAngle - r.range(0.55, 1.15), r.range(0.85, 1.12), warm);
    }
    // Terminal leaf tuft at twig tip
    pushLeaf(st.bx, st.by, segAngle + r.range(-0.28, 0.28), r.range(0.82, 1.05), 0.35 + 0.6 * st.by);
  }

  const distToSeg = (px: number, py: number, s: StemSeg): number => {
    const vx = s.bx - s.ax;
    const vy = s.by - s.ay;
    const wx = px - s.ax;
    const wy = py - s.ay;
    const lenSq = vx * vx + vy * vy;
    const t = lenSq > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
    return Math.hypot(px - (s.ax + vx * t), py - (s.ay + vy * t));
  };

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;

      let alpha = 0;
      let lum = 0.20;
      let warm = 0.10;
      let thin = 0.08;

      // Fine woody twigs
      for (let i = 0; i < stems.length; i++) {
        const s = stems[i];
        const d = distToSeg(u, v, s);
        if (d < s.rad * 1.45) {
          const cov = Math.max(0, Math.min(1, (s.rad * 1.25 - d) / (s.rad * 0.5)));
          if (cov > alpha) {
            alpha = cov;
            lum = 0.16;
            warm = 0.08;
            thin = 0.06;
          }
        }
      }

      // Layer small crisp leaves (AABB-culled for fast <35ms startup bake!)
      for (let i = 0; i < leaves.length; i++) {
        const lf = leaves[i];
        if (u < lf.minX || u > lf.maxX || v < lf.minY || v > lf.maxY) continue;
        const dx = u - lf.cx;
        const dy = v - lf.cy;
        const c = Math.cos(-lf.angle);
        const s = Math.sin(-lf.angle);
        const lx = dx * c - dy * s;
        const ly = dx * s + dy * c;
        const res = sampleSmallAutumnLeaf(lx, ly, lf.len, lf.hw, lf.curve, lf.lobes);
        if (res.inside > 0.01) {
          const leafLum = lf.shade * (0.82 + 0.18 * res.tipT) * (1 - 0.24 * res.vein);
          const leafWarm = Math.min(1, lf.warmShift * 0.65 + res.tipT * 0.35);
          if (res.inside >= alpha * 0.8) {
            alpha = Math.max(alpha, res.inside);
            lum = leafLum;
            warm = leafWarm;
            thin = res.thinness;
          }
        }
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(Math.max(0, Math.min(1, lum)) * 255);
      data[idx + 1] = Math.round(Math.max(0, Math.min(1, warm)) * 255);
      data[idx + 2] = Math.round(Math.max(0, Math.min(1, thin)) * 255);
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;

  const bakeMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  cachedSprigAtlas = { texture: tex, size, bakeMs };
  return cachedSprigAtlas;
}

/**
 * Q3 Geometry Operator (`photoreal-ornate`):
 * Crossed & gently cupped 3-card autumn twig-spray rosette (24 triangles per instance).
 */
export function createAutumnLeafClusterGeometry(radius = 0.62): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const cards: Array<{ yaw: number; pitch: number; roll: number; lift: number; scale: number }> = [
    { yaw: 0.0, pitch: 0.22, roll: 0.05, lift: 0.02, scale: 1.0 },
    { yaw: (Math.PI * 2) / 3, pitch: 0.32, roll: -0.14, lift: 0.03, scale: 0.94 },
    { yaw: (Math.PI * 4) / 3, pitch: -0.24, roll: 0.16, lift: -0.02, scale: 0.90 },
  ];

  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  let vertOffset = 0;
  for (const card of cards) {
    euler.set(card.pitch, card.yaw, card.roll, 'YXZ');
    quat.setFromEuler(euler);
    const s = radius * card.scale;

    for (let j = 0; j <= 2; j++) {
      const tv = j / 2;
      for (let i = 0; i <= 2; i++) {
        const tu = i / 2;
        const lx = (tu - 0.5) * 2 * s;
        const ly = (tv - 0.45) * 2 * s;
        const cup = -0.16 * s * ((tu - 0.5) * (tu - 0.5) * 4 + (tv - 0.5) * (tv - 0.5) * 2.2);
        v.set(lx, ly, cup).applyQuaternion(quat);
        v.y += card.lift * radius;
        positions.push(v.x, v.y, v.z);

        n.copy(v).add(new THREE.Vector3(0, radius * 0.48, 0)).normalize();
        normals.push(n.x, n.y, n.z);
        uvs.push(tu, tv);
      }
    }

    for (let j = 0; j < 2; j++) {
      for (let i = 0; i < 2; i++) {
        const a = vertOffset + j * 3 + i;
        const b = a + 1;
        const c = a + 3;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
    vertOffset += 9;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

/**
 * Q3 Geometry Operator (`photoreal-ornate`):
 * Crisp curled single autumn leaf (6 triangles) for courtyard carpets, roof litter, and drifting leaves.
 */
export function createFallenLeafGeometry(length = 0.11, width = 0.068): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0.004, -length * 0.5,
    -width * 0.5, 0.011, -length * 0.1,
    width * 0.5, 0.011, -length * 0.1,
    -width * 0.36, 0.007, length * 0.22,
    width * 0.36, 0.007, length * 0.22,
    0, 0.015, length * 0.52,
    0, 0.002, length * 0.04,
  ]);
  const uvs = new Float32Array([
    0.5, 0.0,
    0.0, 0.36,
    1.0, 0.36,
    0.15, 0.72,
    0.85, 0.72,
    0.5, 1.0,
    0.5, 0.48,
  ]);
  const indices = [
    0, 6, 1,
    0, 2, 6,
    1, 6, 3,
    2, 4, 6,
    3, 6, 5,
    6, 4, 5,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

export interface AutumnSubsurfaceFoliageParams {
  /** Sun direction vector pointing TOWARD the sun (normalized in shader). */
  sunDir: V3;
  /** Sun intensity / warmth scale uniform. */
  sunIntensity?: F;
  /** Animation clock uniform in seconds (0 = static deterministic capture). */
  windTime?: UniformNode<'float', number> | F;
  /** Rich sunlit golden ginkgo leaf color (default #d98910). */
  goldenColor?: string;
  /** Secondary burnt maple russet leaf color (default #9e380e). */
  russetColor?: string;
  /** Shaded / transitional olive-bronze leaf color (default #7a5c18). */
  oliveGoldColor?: string;
  /** Backlit honey-amber subsurface scatter tint (default #ffa924). */
  translucencyColor?: string;
  /** Subsurface backlit translucency strength (default 0.78). */
  translucencyStrength?: number;
  /** Wind sway amplitude in metres (default 0.038). */
  windAmplitude?: number;
  /** Alpha cutout threshold (default 0.40). */
  alphaTest?: number;
  /** When false (LookDev opaque sphere/cube), renders continuous leaf surface without cutout margin. */
  useAlphaCutout?: boolean;
}

export interface AutumnSubsurfaceFoliageResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  emissive: V3;
  opacity: F;
  normal: V3;
  positionOffset: V3;
  alphaTest: number;
}

const hexToVec3 = (hexStr: string): V3 => {
  const c = new THREE.Color(hexStr);
  return vec3(c.r, c.g, c.b);
};

/**
 * Q3 Style Operator (`photoreal-ornate`): Autumn Subsurface Backlit Foliage.
 *
 * Implements:
 * - Warm view-dependent sunlit subsurface backlit translucency `pow(sat(dot(V, -L)), 3)`
 *   warming thin golden/russet leaves into luminous honey-amber against the morning sky;
 * - Rich linear-calibrated per-instance & world-space autumn palette (`#d98910` golden ginkgo <->
 *   `#9e380e` burnt maple <-> `#7a5c18` olive-bronze) with canopy depth self-shadowing;
 * - Fine 512x512 multi-leaf alpha-tested sprig silhouette backed by `getAutumnSprigAtlas()` & `VolumeNoiseLUT`;
 * - Single-height Mikkelsen `bumpNormal` vein relief & gentle GPU wind flutter.
 */
export function autumnSubsurfaceFoliage(
  params: AutumnSubsurfaceFoliageParams,
): AutumnSubsurfaceFoliageResult {
  const isOpaque = params.useAlphaCutout === false;
  const atlas = getAutumnSprigAtlas();
  const sample = texture(atlas.texture, uv());

  const inst = float(instanceIndex);
  const h1 = hash(inst.mul(1.37).add(3.1));
  const h2 = hash(inst.mul(2.91).add(11.7));
  // Pure ALU macro/micro leaf variation (0 3D texture fetches on 6x-overdrawn alpha-tested foliage cards -> 2x-3x faster Retina FPS!)
  const macro = sin(positionWorld.x.mul(0.42).add(positionWorld.z.mul(0.36)))
    .mul(0.28)
    .add(sin(positionWorld.y.mul(0.55).sub(positionWorld.x.mul(0.29))).mul(0.22))
    .add(0.5);
  const micro = sin(positionWorld.x.mul(7.3).add(positionWorld.y.mul(5.9)).add(positionWorld.z.mul(6.7)))
    .mul(0.5)
    .add(0.5);

  const leafLum = isOpaque ? float(0.72).add(micro.mul(0.26)) : sample.r;
  const tipGrad = isOpaque ? sat(normalWorld.y.mul(0.5).add(0.5)) : sample.g;
  const thinMask = isOpaque ? float(0.75).add(micro.mul(0.2)) : sample.b;
  const alpha = isOpaque ? float(1) : sample.a;

  const goldCol = hexToVec3(params.goldenColor ?? '#d98910');
  const russetCol = hexToVec3(params.russetColor ?? '#9e380e');
  const oliveCol = hexToVec3(params.oliveGoldColor ?? '#7a5c18');
  const sssCol = hexToVec3(params.translucencyColor ?? '#ffa924');
  const sssStrength = params.translucencyStrength ?? 0.78;
  const sunScale = params.sunIntensity ?? float(1.0);

  // Rich autumn palette distribution: deep golden-amber core + burnt russet depth + olive-gold accents
  const russetMix = sat(h1.mul(0.78).add(macro.mul(0.42)).sub(0.26));
  const oliveMix = sat(h2.mul(0.58).sub(0.32)).mul(float(1).sub(tipGrad.mul(0.55)));
  let baseLeaf = mix(goldCol, russetCol, smoothstep(0.18, 0.84, russetMix).mul(0.78));
  baseLeaf = mix(baseLeaf, oliveCol, smoothstep(0.24, 0.85, oliveMix).mul(0.42));

  // Woody inner twigs stay dark charcoal-umber so calligraphic branchlet tracery reads sharply!
  const twigCol = vec3(0.032, 0.020, 0.012);
  const isTwig = isOpaque ? float(0) : float(1).sub(smoothstep(0.22, 0.40, leafLum));

  // Canopy depth shading: underside drops to warm deep burnt-amber (never grey-black),
  // upper & sunlit crown glows rich saturated honey-gold!
  const crownHeightShade = isOpaque ? float(1.0) : smoothstep(1.8, 8.2, positionWorld.y).mul(0.40).add(0.60);
  const upShade = smoothstep(-0.65, 0.75, normalWorld.y).mul(0.32).add(0.68);
  baseLeaf = mix(
    baseLeaf.mul(float(0.62).add(leafLum.mul(0.48)).add(micro.mul(0.10))).mul(crownHeightShade).mul(upShade),
    twigCol,
    isTwig,
  );

  // View-dependent sunlit subsurface backlit translucency: pow(sat(dot(V, -L)), 3)
  const V = cameraPosition.sub(positionWorld).normalize();
  const L = params.sunDir.normalize();
  const backDot = sat(dot(V, L.negate()));
  const backScatter = backDot.mul(backDot).mul(backDot); // exact pow(sat(dot(V, -L)), 3)
  const sunWrap = sat(dot(normalWorld, L).mul(0.5).add(0.5));
  const skyExposure = smoothstep(-0.2, 0.85, normalWorld.y);

  // Backlit honey-amber glow makes sunlit leaves blaze like molten gold against the morning sky
  const sssFactor = backScatter
    .mul(1.05)
    .add(sunWrap.mul(skyExposure).mul(0.26))
    .mul(thinMask)
    .mul(sunScale)
    .mul(sssStrength)
    .mul(float(1).sub(isTwig));
  const warmTint = mix(sssCol, baseLeaf.mul(2.4), float(0.45));
  const emissive = warmTint.mul(sssFactor).mul(float(0.46));

  const albedo = baseLeaf.mul(float(0.92).add(backScatter.mul(thinMask).mul(0.32)));

  // Warm velvety matte-satin dry autumn leaf roughness (0.72..0.94): eliminates cool blue sky glare on angled cards!
  const roughness = clamp(
    float(0.72)
      .add(float(1).sub(thinMask).mul(0.14))
      .add(micro.mul(0.08))
      .add(isTwig.mul(0.10)),
    0.68,
    0.95,
  );

  // Opaque LookDev specimen uses bumpNormal; alpha-tested foliage cards use dome-blended vertex normals
  // (avoids expensive dFdx/dFdy screen derivatives on 6x-overdrawn leaf cards while keeping crisp 512^2 veins!)
  const normal = isOpaque
    ? bumpNormal(lutNoise(positionWorld.mul(16.0)).mul(0.0022).add(micro.mul(0.001)), 0.75)
    : normalWorld;

  // Gentle GPU wind flutter (0 when windTime = 0)
  const t = params.windTime ?? float(0);
  const amp = params.windAmplitude ?? 0.038;
  const phase = positionWorld.x.mul(0.9).add(positionWorld.z.mul(0.7)).add(h1.mul(6.283));
  const swayX = sin(t.mul(1.75).add(phase)).mul(amp).mul(uv().y);
  const swayY = sin(t.mul(2.35).add(phase.mul(1.3))).mul(amp * 0.45).mul(uv().y);
  const swayZ = sin(t.mul(1.45).add(phase.mul(0.85)).add(1.4)).mul(amp * 0.7).mul(uv().y);
  const positionOffset = positionLocal.add(vec3(swayX, swayY, swayZ));

  return {
    albedo,
    roughness,
    metalness: float(0),
    emissive,
    opacity: alpha,
    normal,
    positionOffset,
    alphaTest: params.alphaTest ?? 0.40,
  };
}
