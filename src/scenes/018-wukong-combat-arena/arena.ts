/**
 * 018 · Black Myth: Wukong temple courtyard combat arena (Q4 scene assembly on Q1/Q3 primitives).
 *
 * Every collider-backed element reads its placement from the Q2 `DynamicContract` (pillars, braziers, wall radius),
 * so what you see is exactly what Domain ② and Domain ④ collide against.
 */
import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import {
  abs,
  atan,
  clamp,
  cos,
  float,
  fract,
  length,
  max,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  time,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  ensureContactOcclusion,
  lutCellEdge,
  lutFbm,
  lutNoise,
  surfaceCurvature,
} from '@/runtime';
import { antiqueBronzePatina, reliefCavityGoldPolish, windErodedSandstone } from '@/styles/photoreal-ornate/ops';
import type { DynamicSceneContract } from '@/assets/dynamic/dynamicContract';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

export interface BrazierHandle {
  readonly root: THREE.Group;
  readonly light: THREE.PointLight;
  readonly flame: THREE.Mesh;
  readonly fireUniform: { value: number };
}

export interface ArenaHandle {
  readonly staticRoot: THREE.Group;
  readonly dynamicRoot: THREE.Group;
  readonly braziers: readonly BrazierHandle[];
  update(t: number, dt: number): void;
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

function sandstone(P: V3, opts: { base: string; dark: string; bleach: string; sand: string; crevice: string; strata?: number; flute?: number; heightScale?: number }) {
  return windErodedSandstone({
    P,
    N: normalWorld,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    baseColor: hex(opts.base),
    strataDarkColor: hex(opts.dark),
    bleachedColor: hex(opts.bleach),
    sandColor: hex(opts.sand),
    creviceColor: hex(opts.crevice),
    roughnessRange: [0.7, 0.96],
    strataFreq: opts.strata ?? 1.3,
    strataWarp: 1.1,
    windFluteStrength: opts.flute ?? 0.6,
    sandAccumulation: 0.55,
    bleachStrength: 0.3,
    heightScale: opts.heightScale ?? 1.0,
    detail: true,
  });
}

function createFlagstoneFloorMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/flagstone-courtyard';
  const P = positionWorld;
  const s = sandstone(P.mul(0.9), { base: '#4b4138', dark: '#322a23', bleach: '#73675a', sand: '#665443', crevice: '#100c09', strata: 0.45, flute: 0.15, heightScale: 0.55 });
  const r = length(P.xz);
  const th = atan(P.z, P.x);
  // Polar paving: rings of 1.15 m, segments growing with radius; stones jittered per ring.
  const ringF = r.div(1.15);
  const ring = ringF.floor();
  const segCount = ring.mul(5.0).add(8.0);
  const segF = th.div(Math.PI * 2).add(0.5).mul(segCount).add(ring.mul(0.37));
  const ringEdge = abs(fract(ringF).sub(0.5)).mul(2.0);
  const segEdge = abs(fract(segF).sub(0.5)).mul(2.0);
  const segWidthM = float(1.15);
  const seam = max(smoothstep(0.93, 0.985, ringEdge), smoothstep(float(1).sub(float(0.035).div(segWidthM)), float(1).sub(float(0.008).div(segWidthM)), segEdge));
  // Meditation circle (r < 3.4): concentric carved rings + 16 radial spokes, bronze inlaid.
  const inCircle = float(1).sub(smoothstep(3.3, 3.45, r));
  const rings = smoothstep(0.86, 0.97, abs(sin(r.mul(Math.PI / 0.42))));
  const spokes = smoothstep(0.965, 0.995, abs(cos(th.mul(8.0)))).mul(smoothstep(0.7, 0.9, r));
  const groove = max(rings, spokes).mul(inCircle);
  const outerRing = smoothstep(0.035, 0.0, abs(r.sub(3.4))).add(smoothstep(0.02, 0.0, abs(r.sub(3.62))));
  const inlay = clamp(groove.add(outerRing), 0, 1);
  const chip = smoothstep(0.08, 0.0, lutCellEdge(P.mul(2.3))).mul(0.25);
  const wear = lutFbm(P.mul(0.18), 3).mul(0.5).add(0.5);
  const stoneTone = mix(float(0.78), float(1.12), lutNoise(vec3(ring.mul(1.7), segF.floor().mul(0.61), 0.3)).mul(0.5).add(0.5));
  let albedo: V3 = s.albedo.mul(stoneTone).mul(mix(float(0.86), float(1.06), wear));
  albedo = mix(albedo, hex('#0d0a08'), seam.mul(0.85));
  const bronze = mix(hex('#4a3214'), hex('#8c6a2e'), lutFbm(P.mul(9.0), 2).mul(0.5).add(0.5));
  albedo = mix(albedo, bronze, inlay.mul(0.92));
  mat.colorNode = albedo;
  mat.roughnessNode = clamp(mix(s.roughness, float(0.38), inlay.mul(0.8)).add(seam.mul(0.06)), 0.3, 0.98);
  mat.metalnessNode = inlay.mul(0.85);
  const h = s.height.add(seam.mul(-0.012)).add(groove.mul(-0.006)).add(chip.mul(-0.004));
  mat.normalNode = bumpNormal(h as F);
  return mat;
}

function createPillarStoneMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/pillar-sandstone';
  const s = sandstone(positionWorld.mul(1.0), { base: '#5e4f40', dark: '#3c2f25', bleach: '#8a7764', sand: '#76624a', crevice: '#120d09', strata: 0.75, flute: 0.3, heightScale: 1.2 });
  mat.colorNode = s.albedo;
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;
  mat.normalNode = bumpNormal(s.height);
  return mat;
}

function createStepStoneMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/chipped-step-stone';
  const s = sandstone(positionWorld.mul(1.2), { base: '#463c33', dark: '#2a221c', bleach: '#6c6054', sand: '#5f4f3d', crevice: '#0d0a07', strata: 0.7, flute: 0.2, heightScale: 1.1 });
  mat.colorNode = s.albedo;
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;
  mat.normalNode = bumpNormal(s.height);
  return mat;
}

export function createAntiqueBronzeMaterial(name: string, P: V3 = positionLocal): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = name;
  const r = antiqueBronzePatina({
    P,
    N: normalWorld,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    hammerFreq: 30,
    baseColor: hex('#6e5228'),
    darkColor: hex('#24180b'),
    verdigrisColor: hex('#355047'),
    roughnessRange: [0.26, 0.7],
    metalness: 0.9,
  });
  mat.colorNode = r.albedo;
  mat.roughnessNode = r.roughness;
  mat.metalnessNode = r.metalness;
  mat.normalNode = bumpNormal(r.height);
  return mat;
}

export function createGoldReliefMaterial(name: string, repeat: readonly [number, number]): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = name;
  const r = reliefCavityGoldPolish({
    P: positionLocal,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    kind: 'dragonCloud',
    uvRepeat: repeat,
    cavityColor: vec3(0.012, 0.009, 0.005),
    midBrassColor: vec3(0.11, 0.075, 0.032),
    ridgeGoldColor: vec3(0.42, 0.3, 0.11),
    crestHighlightColor: vec3(0.68, 0.52, 0.22),
    reliefDepth: 0.006,
    hammerFreq: 60,
  });
  mat.colorNode = r.albedo;
  mat.roughnessNode = r.roughness;
  mat.metalnessNode = r.metalness;
  mat.normalNode = bumpNormal(r.height);
  return mat;
}

function createMasonryMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/ruined-ashlar-masonry';
  const P = positionWorld;
  const s = sandstone(P.mul(0.8), { base: '#47443f', dark: '#2a2724', bleach: '#6b675f', sand: '#56504a', crevice: '#0b0a09', strata: 0.25, flute: 0.05, heightScale: 0.8 });
  // Running-bond ashlar courses (0.45 m) with per-course offsets; joints recessed and soot-darkened.
  const course = P.y.div(0.45);
  const row = course.floor();
  const along = P.x.add(P.z).div(0.62).add(row.mul(0.5));
  const jy = abs(fract(course).sub(0.5)).mul(2.0);
  const jx = abs(fract(along).sub(0.5)).mul(2.0);
  const joint = max(smoothstep(0.9, 0.97, jy), smoothstep(0.94, 0.985, jx));
  const blockTone = mix(float(0.75), float(1.1), lutNoise(vec3(row.mul(1.3), along.floor().mul(0.7), 0.2)).mul(0.5).add(0.5));
  const soot = smoothstep(2.5, -0.5, P.y).mul(0.25);
  mat.colorNode = mix(s.albedo.mul(blockTone).mul(float(1).sub(soot)), hex('#0a0806'), joint.mul(0.8));
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = float(0);
  mat.normalNode = bumpNormal(s.height.mul(0.6).sub(joint.mul(0.014)) as F);
  return mat;
}

function createRoofTileMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/glazed-roof-tile';
  const P = positionLocal;
  const rows = abs(fract(P.x.mul(4.2)).sub(0.5)).mul(2.0);
  const tile = smoothstep(0.55, 1.0, rows);
  const n = lutFbm(positionWorld.mul(2.4), 2).mul(0.5).add(0.5);
  mat.colorNode = mix(hex('#141714'), hex('#2a2e26'), n).mul(mix(float(1.0), float(0.55), tile));
  mat.roughnessNode = mix(float(0.42), float(0.78), n);
  mat.metalnessNode = float(0.05);
  mat.normalNode = bumpNormal(tile.mul(-0.01).add(n.mul(0.002)) as F);
  return mat;
}

function createFlameMaterial(fire: { value: number }): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial();
  mat.name = 'arena018/brazier-flame';
  const u = uniform(fire.value);
  // Keep the uniform object reference so `fire.value` updates drive the shader.
  (fire as unknown as { node: typeof u }).node = u;
  const p = positionLocal;
  const v = uv();
  const rise = time.mul(1.9);
  const n = lutFbm(vec3(p.x.mul(5.0), p.y.mul(3.2).sub(rise), p.z.mul(5.0)), 3).mul(0.5).add(0.5);
  const tip = smoothstep(0.0, 0.85, v.y);
  const core = float(1).sub(smoothstep(0.15, 0.62, abs(v.x.sub(0.5)).mul(2.0).add(tip.mul(0.55)).add(n.mul(0.35).sub(0.17))));
  const heat = core.mul(float(1).sub(tip.mul(0.82)));
  const col = mix(hex('#ff4a0a'), hex('#ffd27a'), heat).mul(heat.mul(9.0).mul(u));
  mat.colorNode = vec3(0);
  mat.emissiveNode = col;
  mat.opacityNode = clamp(heat.mul(1.6), 0, 1);
  mat.transparent = true;
  mat.depthWrite = false;
  mat.blending = THREE.AdditiveBlending;
  mat.side = THREE.DoubleSide;
  mat.roughness = 1;
  mat.metalness = 0;
  return mat;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

function chisel(geo: THREE.BufferGeometry, amp: number, freq: number, seed: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * freq + seed) * Math.cos(v.y * freq * 1.3 + seed * 1.7) * Math.sin(v.z * freq * 0.9 + seed * 0.3) +
      0.5 * Math.sin(v.x * freq * 2.7 + v.z * freq * 1.9 + seed);
    const len = v.length() || 1;
    v.addScaledVector(v.clone().divideScalar(len), n * amp);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, name: string, cast = true, receive = true): THREE.Mesh {
  ensureContactOcclusion(geo);
  const m = new THREE.Mesh(geo, mat);
  m.name = name;
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

function ridgeShape(seed: number, width: number, height: number, segments: number): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-width / 2, -height * 0.6);
  for (let i = 0; i <= segments; i++) {
    const x = -width / 2 + (i / segments) * width;
    const t = i / segments;
    const y =
      height *
      (0.35 +
        0.3 * Math.sin(t * 5.1 + seed) +
        0.18 * Math.sin(t * 13.7 + seed * 2.3) +
        0.08 * Math.sin(t * 31.0 + seed * 0.7) +
        0.25 * Math.exp(-Math.pow((t - 0.5 - 0.2 * Math.sin(seed)) * 3.2, 2)));
    s.lineTo(x, y);
  }
  s.lineTo(width / 2, -height * 0.6);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

export function buildCombatArena(contract: DynamicSceneContract): ArenaHandle {
  const staticRoot = new THREE.Group();
  staticRoot.name = 'Arena018_Static';
  const dynamicRoot = new THREE.Group();
  dynamicRoot.name = 'Arena018_Dynamic';

  const floorMat = createFlagstoneFloorMaterial();
  const pillarMat = createPillarStoneMaterial();
  const stepMat = createStepStoneMaterial();
  const bronzeMat = createAntiqueBronzeMaterial('arena018/antique-bronze');
  const goldMat = createGoldReliefMaterial('arena018/pillar-gold-relief', [6, 1]);
  const roofMat = createRoofTileMaterial();
  const masonryMat = createMasonryMaterial();

  // 1. Flagstone courtyard (top at y = 0) out to the step ring.
  const courtR = contract.arena.radius + 0.6;
  {
    const g = new THREE.CircleGeometry(courtR, 128);
    g.rotateX(-Math.PI / 2);
    staticRoot.add(mesh(g, floorMat, 'courtyard_flagstones', false, true));
  }

  // 2. Chipped stone steps descending outward + broken balustrade beyond the camera wall.
  for (let k = 0; k < 3; k++) {
    const r0 = courtR + k * 0.55;
    const g = new THREE.RingGeometry(r0, r0 + 0.6, 128, 1);
    g.rotateX(-Math.PI / 2);
    const m = mesh(g, stepMat, `courtyard_step_${k}`, false, true);
    m.position.y = -0.17 * (k + 1);
    staticRoot.add(m);
    const riser = new THREE.CylinderGeometry(r0, r0, 0.17, 128, 1, true);
    const rm = mesh(riser, stepMat, `courtyard_riser_${k}`, false, true);
    rm.position.y = -0.17 * (k + 1) + 0.085;
    staticRoot.add(rm);
  }
  {
    const outer = new THREE.CircleGeometry(80, 64);
    outer.rotateX(-Math.PI / 2);
    const m = mesh(outer, stepMat, 'outer_ground', false, true);
    m.position.y = -0.52;
    staticRoot.add(m);
  }
  const balR = contract.camera.wallRadiusM + 0.9;
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    if (Math.abs(Math.sin(a * 3.0 + 0.6)) > 0.93) continue; // broken gaps
    const post = new THREE.BoxGeometry(0.34, 1.05, 0.34);
    const m = mesh(post, masonryMat, `balustrade_post_${i}`);
    m.position.set(Math.cos(a) * balR, -0.0, Math.sin(a) * balR);
    m.rotation.y = -a;
    staticRoot.add(m);
    const rail = new THREE.BoxGeometry(0.2, 0.14, (Math.PI * 2 * balR) / 44 - 0.3);
    const rr = mesh(rail, stepMat, `balustrade_rail_${i}`);
    const a2 = a + Math.PI / 44;
    rr.position.set(Math.cos(a2) * balR, 0.36, Math.sin(a2) * balR);
    rr.rotation.y = -a2;
    staticRoot.add(rr);
  }

  // 3. Six monumental carved sandstone pillars at the exact contract collider coordinates.
  for (const pc of contract.pillars) {
    const g = new THREE.Group();
    g.name = `pillar_${pc.id}`;
    g.position.set(pc.center[0], 0, pc.center[2]);
    const shaftH = pc.height - 1.25;
    const shaftGeo = chisel(new THREE.CylinderGeometry(pc.radius * 0.94, pc.radius, shaftH, 28, 18), 0.012, 7, pc.center[0]);
    const shaft = mesh(shaftGeo, pillarMat, `${pc.id}_shaft`);
    shaft.position.y = 0.55 + shaftH / 2;
    g.add(shaft);
    const plinth0 = mesh(chisel(new THREE.CylinderGeometry(pc.cameraRadius - 0.02, pc.cameraRadius, 0.32, 8, 1), 0.015, 8, 3), stepMat, `${pc.id}_plinth0`);
    plinth0.position.y = 0.16;
    g.add(plinth0);
    const plinth1 = mesh(chisel(new THREE.CylinderGeometry(pc.radius + 0.14, pc.cameraRadius - 0.1, 0.24, 8, 1), 0.012, 9, 5), stepMat, `${pc.id}_plinth1`);
    plinth1.position.y = 0.43;
    g.add(plinth1);
    for (const [y, h] of [[1.45, 0.16], [shaftH * 0.62, 0.22], [shaftH + 0.35, 0.18]] as const) {
      const band = mesh(new THREE.CylinderGeometry(pc.radius + 0.03, pc.radius + 0.03, h, 32, 1, true), goldMat, `${pc.id}_band_${y.toFixed(1)}`);
      band.position.y = y;
      g.add(band);
      const lip = mesh(new THREE.TorusGeometry(pc.radius + 0.035, 0.022, 6, 32), bronzeMat, `${pc.id}_lip_${y.toFixed(1)}`);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = y + h / 2;
      g.add(lip);
    }
    const cap0 = mesh(chisel(new THREE.CylinderGeometry(pc.cameraRadius - 0.05, pc.radius + 0.05, 0.42, 8, 1), 0.014, 8, 7), pillarMat, `${pc.id}_capital`);
    cap0.position.y = 0.55 + shaftH + 0.21;
    g.add(cap0);
    const cap1 = mesh(new THREE.BoxGeometry(pc.cameraRadius * 1.7, 0.3, pc.cameraRadius * 1.7), stepMat, `${pc.id}_abacus`);
    cap1.position.y = 0.55 + shaftH + 0.57;
    g.add(cap1);
    staticRoot.add(g);
  }

  // 4. Ruined temple archway (paifang) + side ruins framing the duel axis (-Z backdrop).
  {
    const arch = new THREE.Group();
    arch.name = 'ruined_temple_archway';
    arch.position.set(0, 0, -24);
    for (const x of [-4.2, 4.2]) {
      const col = mesh(new THREE.BoxGeometry(1.1, 8.5, 1.1), masonryMat, `arch_col_${x}`);
      col.position.set(x, 4.25 - 0.52, 0);
      arch.add(col);
      const base = mesh(chisel(new THREE.BoxGeometry(1.8, 1.0, 1.8), 0.03, 5, x + 1), stepMat, `arch_base_${x}`);
      base.position.set(x, 0.0, 0);
      arch.add(base);
    }
    const beam = mesh(new THREE.BoxGeometry(11.5, 0.9, 1.0), masonryMat, 'arch_beam');
    beam.position.set(0, 7.6, 0);
    beam.rotation.z = -0.025;
    arch.add(beam);
    const beam2 = mesh(new THREE.BoxGeometry(9.8, 0.5, 0.8), bronzeMat, 'arch_bronze_lintel');
    beam2.position.set(0, 6.7, 0.05);
    arch.add(beam2);
    const roof = new THREE.CylinderGeometry(0.01, 5.0, 1.6, 4, 1);
    roof.rotateY(Math.PI / 4);
    roof.scale(1.35, 1, 0.35);
    const rf = mesh(roof, roofMat, 'arch_roof');
    rf.position.set(0, 8.85, 0);
    arch.add(rf);
    staticRoot.add(arch);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const h = 2.2 + ((i * 1.7 + side) % 3) * 1.1;
        const w = mesh(new THREE.BoxGeometry(3.2, h, 0.9), masonryMat, `ruin_wall_${side}_${i}`);
        const a = -Math.PI / 2 + side * (0.42 + i * 0.13);
        w.position.set(Math.cos(a) * 23.5, h / 2 - 0.52, Math.sin(a) * 23.5);
        w.rotation.y = -a + Math.PI / 2;
        staticRoot.add(w);
      }
    }
  }

  // Guarantee aOcc on every static mesh before Q1 StaticMergeProxy batching.
  staticRoot.traverse((o) => {
    if (o instanceof THREE.Mesh) ensureContactOcclusion(o.geometry);
  });

  // 5. Night sky dome (moon + nebula of cloud bands) and layered misty mountain ridges (unlit, dynamic root).
  {
    const skyMat = new MeshBasicNodeMaterial();
    skyMat.name = 'arena018/night-sky';
    const d = positionLocal.normalize();
    const elev = d.y;
    const moonDir = vec3(-0.35, 0.42, -0.84).normalize();
    const md = d.dot(moonDir);
    const moonDisc = smoothstep(0.9993, 0.99962, md);
    const halo = smoothstep(0.93, 1.0, md).pow(3.0).mul(0.55).add(smoothstep(0.6, 1.0, md).pow(4.0).mul(0.25));
    const clouds = lutFbm(d.mul(vec3(3.0, 9.0, 3.0)).add(vec3(time.mul(0.004), 0, 0)), 3).mul(0.5).add(0.5);
    const band = smoothstep(0.45, 0.85, clouds).mul(smoothstep(-0.05, 0.35, elev)).mul(float(1).sub(smoothstep(0.35, 0.8, elev)));
    let sky: V3 = mix(hex('#1b2333'), hex('#05070c'), smoothstep(-0.05, 0.6, elev));
    sky = mix(sky, hex('#2c3546'), band.mul(0.45));
    sky = sky.add(hex('#8fa6c8').mul(halo)).add(hex('#e8eefa').mul(moonDisc.mul(3.2)));
    skyMat.colorNode = sky;
    skyMat.side = THREE.BackSide;
    skyMat.depthWrite = false;
    skyMat.fog = false;
    const sky3 = new THREE.Mesh(new THREE.SphereGeometry(300, 48, 24), skyMat);
    sky3.name = 'night_sky_dome';
    sky3.frustumCulled = false;
    sky3.renderOrder = -10;
    dynamicRoot.add(sky3);

    const layers: [number, string, number, number][] = [
      [70, '#1e2634', 26, 1.0],
      [110, '#161d29', 38, 2.4],
      [160, '#11161f', 55, 4.1],
    ];
    layers.forEach(([dist, col, h, seed], li) => {
      for (const ang of [-Math.PI / 2, -Math.PI / 2 - 1.15, -Math.PI / 2 + 1.15, Math.PI / 2 + 0.5]) {
        const m = new MeshBasicNodeMaterial();
        m.name = `arena018/mountain-ridge-${li}`;
        const vy = positionLocal.y.div(h);
        const mist = smoothstep(-0.2, 0.55, vy);
        m.colorNode = mix(hex('#2b3445'), hex(col), mist);
        m.fog = true;
        const geo = ridgeShape(seed + ang * 3.1, dist * 1.6, h, 96);
        const ridge = new THREE.Mesh(geo, m);
        ridge.name = `mountain_ridge_${li}`;
        ridge.position.set(Math.cos(ang) * dist, -2 - li * 2, Math.sin(ang) * dist);
        ridge.lookAt(0, ridge.position.y, 0);
        dynamicRoot.add(ridge);
      }
    });
  }

  // 6. Four physics bronze braziers (dynamic: Domain ② owns their pose).
  const braziers: BrazierHandle[] = [];
  const brazierBronze = createAntiqueBronzeMaterial('arena018/brazier-bronze');
  contract.props.forEach((pc, i) => {
    const root = new THREE.Group();
    root.name = `brazier_${i}`;
    const bowlPts = [
      new THREE.Vector2(0.0, 0.66),
      new THREE.Vector2(0.18, 0.66),
      new THREE.Vector2(0.3, 0.7),
      new THREE.Vector2(0.36, 0.84),
      new THREE.Vector2(0.38, 0.98),
      new THREE.Vector2(0.4, 1.02),
      new THREE.Vector2(0.36, 1.03),
      new THREE.Vector2(0.33, 0.9),
      new THREE.Vector2(0.0, 0.86),
    ];
    root.add(mesh(new THREE.LatheGeometry(bowlPts, 28), brazierBronze, `brazier_${i}_bowl`));
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.3;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(a) * 0.2, 0.7, Math.sin(a) * 0.2),
        new THREE.Vector3(Math.cos(a) * 0.3, 0.35, Math.sin(a) * 0.3),
        new THREE.Vector3(Math.cos(a) * 0.33, 0.0, Math.sin(a) * 0.33),
      ]);
      root.add(mesh(new THREE.TubeGeometry(curve, 10, 0.035, 6), brazierBronze, `brazier_${i}_leg_${k}`));
      const foot = mesh(new THREE.SphereGeometry(0.055, 8, 6), brazierBronze, `brazier_${i}_foot_${k}`);
      foot.position.set(Math.cos(a) * 0.33, 0.04, Math.sin(a) * 0.33);
      root.add(foot);
    }
    const coals = new MeshStandardNodeMaterial();
    coals.name = 'arena018/brazier-coals';
    const cn = lutNoise(positionLocal.mul(28.0)).mul(0.5).add(0.5);
    coals.colorNode = hex('#0d0806');
    coals.emissiveNode = mix(hex('#200400'), hex('#ff5a10'), smoothstep(0.45, 0.85, cn)).mul(sin(time.mul(3.0).add(cn.mul(9.0))).mul(0.25).add(1.0).mul(2.2));
    coals.roughness = 0.9;
    const coal = mesh(new THREE.CylinderGeometry(0.33, 0.28, 0.08, 18), coals, `brazier_${i}_coals`, false, false);
    coal.position.y = 0.93;
    root.add(coal);
    const fire = { value: 1 };
    const flameMat = createFlameMaterial(fire);
    const flame = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 1.05, 1, 1), flameMat);
    flame.name = `brazier_${i}_flame`;
    flame.position.y = 1.45;
    root.add(flame);
    const flame2 = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.85, 1, 1), flameMat);
    flame2.position.y = 1.36;
    flame2.rotation.y = Math.PI / 2;
    root.add(flame2);
    const light = new THREE.PointLight('#ff8a3c', 16, 11, 1.8);
    light.position.y = 1.55;
    light.castShadow = false;
    root.add(light);
    root.position.set(pc.center[0], 0, pc.center[2]);
    dynamicRoot.add(root);
    braziers.push({ root, light, flame, fireUniform: fire });
  });

  let elapsed = 0;
  return {
    staticRoot,
    dynamicRoot,
    braziers,
    update(t: number, dt: number) {
      elapsed += dt;
      void t;
      braziers.forEach((b, i) => {
        const f = 0.82 + 0.12 * Math.sin(elapsed * 11.3 + i * 1.7) + 0.08 * Math.sin(elapsed * 23.9 + i * 3.1) + 0.05 * Math.sin(elapsed * 41.0 + i);
        b.light.intensity = 16 * f;
        const node = (b.fireUniform as unknown as { node?: { value: number } }).node;
        if (node) node.value = f * 1.1;
      });
    },
  };
}
