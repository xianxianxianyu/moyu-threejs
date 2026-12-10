import * as THREE from 'three';
import { ensureContactOcclusion } from '@/runtime';

/** Real-world bounding dimensions [width, height, depth] in metres (origin = base foot center y=0). */
export const MEDICINE_GOURD_DIMS: [number, number, number] = [0.255, 0.358, 0.235];

export type MedicineGourdMaterialSlot =
  | 'porcelainLower'
  | 'ebonyUpper'
  | 'brassWaist'
  | 'silverMouth'
  | 'jadeStopper'
  | 'crimsonCord'
  | 'crimsonTassel'
  | 'tasselGold';

export interface MedicineGourdParts {
  root: THREE.Group;
  slots: Record<MedicineGourdMaterialSlot, THREE.Mesh[]>;
  /** Key world-local anchor heights for camera framing & inspection. */
  anchors: {
    waistY: number;
    lowerCenterY: number;
    upperCenterY: number;
    stopperTopY: number;
    tasselTip: THREE.Vector3;
  };
}

/** Smooth Catmull-Rom profile evaluation returning densely sampled [r, y] pairs + arc-length v in [0, 1]. */
function sampleProfile(controlPts: [number, number][], samples: number): { r: number; y: number; v: number }[] {
  const curve = new THREE.SplineCurve(controlPts.map(([r, y]) => new THREE.Vector2(r, y)));
  const pts = curve.getPoints(samples);
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += pts[i].distanceTo(pts[i - 1]);
    cumLen.push(total);
  }
  return pts.map((p, i) => ({
    r: Math.max(0, p.x),
    y: p.y,
    v: total > 1e-6 ? cumLen[i] / total : 0,
  }));
}

/**
 * Build a high-resolution custom lathe BufferGeometry with:
 * - Arc-length parameterized V coordinates (zero texture squashing on bulb curves),
 * - Optional subtle organic asymmetry or radial fluting `radiusMod(theta, v, r)`,
 * - Smooth analytical/vertex normals and custom per-vertex contact occlusion `aOcc`.
 */
function buildSculptedLathe(
  profile: { r: number; y: number; v: number }[],
  radialSegs: number,
  radiusMod?: (theta: number, v: number, baseR: number) => number,
  occFn?: (theta: number, v: number, y: number, r: number) => number,
): THREE.BufferGeometry {
  const rows = profile.length;
  const cols = radialSegs + 1;
  const vertCount = rows * cols;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const occ = new Float32Array(vertCount);
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const { r: baseR, y, v } = profile[i];
    for (let j = 0; j < cols; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const r = radiusMod ? radiusMod(theta, v, baseR) : baseR;
      const idx = i * cols + j;
      positions[idx * 3] = Math.cos(theta) * r;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = Math.sin(theta) * r;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      occ[idx] = occFn ? THREE.MathUtils.clamp(occFn(theta, v, y, r), 0.12, 1.0) : 1.0;
    }
  }

  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      // Outward winding for +X = cos(theta), +Z = sin(theta), +Y = increasing i: (+Y) x (+Z) = +X
      indices.push(a, c, d, a, d, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.BufferAttribute(occ, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Stitch seam normals between j=0 and j=radialSegs so there is zero lighting crease at u=0/1
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < rows; i++) {
    const i0 = i * cols;
    const i1 = i * cols + radialSegs;
    const nx = norm.getX(i0) + norm.getX(i1);
    const ny = norm.getY(i0) + norm.getY(i1);
    const nz = norm.getZ(i0) + norm.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i0, nx / len, ny / len, nz / len);
    norm.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;

  return ensureContactOcclusion(geo);
}

/**
 * Build a custom smooth braided/tapered tube along a 3D curve with arc-length V coordinates
 * (in metres) so braided silk ply shaders stay uniform regardless of curve length.
 */
function buildArcTube(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegs: number,
  radialSegs: number,
  radiusFn: (t: number, theta: number) => number,
  occFn?: (t: number) => number,
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const lengthM = curve.getLength();
  const cols = radialSegs + 1;
  const rows = tubularSegs + 1;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const occ = new Float32Array(rows * cols);
  const indices: number[] = [];

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, P);
    N.copy(frames.normals[i]);
    B.copy(frames.binormals[i]);
    const oVal = occFn ? THREE.MathUtils.clamp(occFn(t), 0.2, 1.0) : 1.0;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const r = radiusFn(t, theta);
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);
      const idx = i * cols + j;
      positions[idx * 3] = P.x + r * (cs * N.x + sn * B.x);
      positions[idx * 3 + 1] = P.y + r * (cs * N.y + sn * B.y);
      positions[idx * 3 + 2] = P.z + r * (cs * N.z + sn * B.z);
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t * lengthM * 18.0; // world-scaled braid repeats
      occ[idx] = oVal;
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      // Outward winding for right-handed Frenet (T, N, B): B x T = +N
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.BufferAttribute(occ, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return ensureContactOcclusion(geo);
}

/** Query interpolated radius along a sampled profile at height y (for exact zero-clip cord routing). */
function profileRadiusAtY(profile: { r: number; y: number }[], y: number): number {
  if (y <= profile[0].y) return profile[0].r;
  const last = profile[profile.length - 1];
  if (y >= last.y) return last.r;
  for (let i = 0; i < profile.length - 1; i++) {
    const a = profile[i];
    const b = profile[i + 1];
    if (y >= a.y && y <= b.y) {
      const k = (y - a.y) / Math.max(1e-6, b.y - a.y);
      return a.r + (b.r - a.r) * k;
    }
  }
  return last.r;
}

/**
 * Build the complete modular Medicine Sage Gourd (`药师青花葫芦`, Black Myth: Wukong).
 * Origin `(0, 0, 0)` rests flush on the base porcelain foot ring; total height `0.358 m`.
 */
export function createMedicineGourd(): MedicineGourdParts {
  const root = new THREE.Group();
  root.name = 'wukong7r/medicineGourd';

  const slots: Record<MedicineGourdMaterialSlot, THREE.Mesh[]> = {
    porcelainLower: [],
    ebonyUpper: [],
    brassWaist: [],
    silverMouth: [],
    jadeStopper: [],
    crimsonCord: [],
    crimsonTassel: [],
    tasselGold: [],
  };

  const addPart = (slot: MedicineGourdMaterialSlot, name: string, geo: THREE.BufferGeometry, pos?: [number, number, number], rot?: [number, number, number]): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo);
    mesh.name = name;
    mesh.userData.materialSlot = slot;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (pos) mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    root.add(mesh);
    slots[slot].push(mesh);
    return mesh;
  };

  // =========================================================================
  // 1. LOWER BULB — Imperial Cobalt-Blue Glazed Porcelain with Raised Gold Scrollwork
  // =========================================================================
  const lowerCtrl: [number, number][] = [
    [0.0005, 0.002], // slightly recessed porcelain base center
    [0.036, 0.001],  // foot ring inner edge
    [0.044, 0.000],  // flush resting ceramic foot pad (y = 0)
    [0.052, 0.004],  // turned foot bevel
    [0.072, 0.016],  // sweeping lower underbelly
    [0.095, 0.038],  // plump lower curve
    [0.111, 0.068],  // lower equator swell
    [0.115, 0.098],  // maximum belly fullness (230 mm diameter)
    [0.109, 0.130],  // upper porcelain shoulder
    [0.093, 0.158],  // graceful gourd taper
    [0.072, 0.178],  // converging into waist collar
    [0.057, 0.194],  // seats tightly inside antique brass waist collar
  ];
  const lowerProfile = sampleProfile(lowerCtrl, 48);

  const lowerGeo = buildSculptedLathe(
    lowerProfile,
    96,
    (theta, v, baseR) => {
      // Subtle hand-thrown organic gourd fullness (±1.4% mid-belly, fading cleanly to 0 at foot & waist ring)
      const envelope = Math.sin(THREE.MathUtils.clamp((v - 0.1) / 0.82, 0, 1) * Math.PI);
      const organic = 1 + envelope * (0.013 * Math.sin(theta * 2 + 0.4) + 0.006 * Math.cos(theta * 3 - 0.8));
      return baseR * organic;
    },
    (_theta, v, y) => {
      // Soft contact occlusion at pedestal contact (y < 0.025) & tucked right under the flared brass waist rim (v > 0.90)
      const baseOcc = THREE.MathUtils.lerp(0.45, 1.0, THREE.MathUtils.smoothstep(y, 0.0, 0.032));
      const waistOcc = THREE.MathUtils.lerp(1.0, 0.48, THREE.MathUtils.smoothstep(v, 0.88, 1.0));
      return baseOcc * waistOcc;
    },
  );
  addPart('porcelainLower', 'lowerCobaltPorcelainBulb', lowerGeo);

  // =========================================================================
  // 2. WAIST COLLAR — Antique Hammered Flared Brass Ring (Cradles Upper Bulb)
  // =========================================================================
  const waistCtrl: [number, number][] = [
    [0.056, 0.184],  // inner seat gripping lower porcelain neck
    [0.064, 0.186],  // lower rolled brass bead lip
    [0.066, 0.190],  // lower ring crest
    [0.060, 0.195],  // cinched waist channel (where crimson silk cord wraps!)
    [0.063, 0.200],  // rising flared skirt
    [0.0725, 0.206], // proud flared brass saucer rim (iconic silhouette from ref!)
    [0.0745, 0.209], // rolled brass outer bevel
    [0.070, 0.213],  // upper rim top lip
    [0.062, 0.212],  // inner cup collar cradling ebony upper bulb
    [0.057, 0.205],  // tucked inner seat
  ];
  const waistProfile = sampleProfile(waistCtrl, 32);

  const waistGeo = buildSculptedLathe(
    waistProfile,
    96,
    (theta, v, baseR) => {
      // Subtle hand-hammered repousse rim undulation along the flared brass flange
      const rimFactor = Math.sin(THREE.MathUtils.clamp((v - 0.35) / 0.45, 0, 1) * Math.PI);
      const flute = 1 + rimFactor * 0.008 * Math.cos(theta * 24);
      return baseR * flute;
    },
    (_theta, v) => {
      // Darken concave cord channel and inner cup seat
      const channel = 1 - 0.35 * Math.exp(-Math.pow((v - 0.34) / 0.12, 2));
      const cup = THREE.MathUtils.lerp(1.0, 0.55, THREE.MathUtils.smoothstep(v, 0.82, 1.0));
      return channel * cup;
    },
  );
  addPart('brassWaist', 'antiqueBrassWaistCollar', waistGeo);

  // Decorative brass waist-cord cinch eyelet boss on the right-front flank
  const eyeletGeo = new THREE.TorusGeometry(0.0062, 0.0022, 12, 24);
  ensureContactOcclusion(eyeletGeo);
  addPart('brassWaist', 'waistCordEyelet', eyeletGeo, [0.064, 0.197, 0.008], [0, Math.PI * 0.45, 0]);

  // =========================================================================
  // 3. UPPER BULB — Dark Carved Ebony / Satin Lacquer with Ivory Clouds & Silver Huiwen
  // =========================================================================
  const upperCtrl: [number, number][] = [
    [0.058, 0.206],  // seated snugly inside brass waist collar
    [0.067, 0.214],  // lower carved dark-cloud skirt rising out of brass cup
    [0.076, 0.228],  // plump ebony lower cheek
    [0.0805, 0.246], // maximum upper dome fullness (161 mm diameter; 1.43:1 lower/upper ratio)
    [0.0775, 0.264], // upper cloud dome
    [0.068, 0.281],  // converging toward Huiwen shoulder band
    [0.054, 0.295],  // Huiwen Greek-key collar bevel
    [0.039, 0.305],  // silver-rimmed shoulder ring
    [0.029, 0.311],  // gourd neck transition
  ];
  const upperProfile = sampleProfile(upperCtrl, 44);

  const upperGeo = buildSculptedLathe(
    upperProfile,
    96,
    (theta, v, baseR) => {
      // Very subtle organic hand-turned gourd character on mid-dome (zero distortion on collar bands)
      const env = Math.sin(THREE.MathUtils.clamp((v - 0.08) / 0.72, 0, 1) * Math.PI);
      return baseR * (1 + env * 0.009 * Math.sin(theta * 2 - 0.5));
    },
    (_theta, v) => {
      // Contact occlusion where upper ebony sits down inside the brass waist cup & under the silver neck collar
      const waistCup = THREE.MathUtils.lerp(0.42, 1.0, THREE.MathUtils.smoothstep(v, 0.0, 0.14));
      const neckRim = THREE.MathUtils.lerp(1.0, 0.65, THREE.MathUtils.smoothstep(v, 0.92, 1.0));
      return waistCup * neckRim;
    },
  );
  addPart('ebonyUpper', 'upperEbonyCloudBulb', upperGeo);

  // Turned engraved silver-pewter mouth collar framing the stopper socket
  const mouthCtrl: [number, number][] = [
    [0.0305, 0.308],
    [0.0315, 0.312],
    [0.0265, 0.317],
    [0.0225, 0.321],
    [0.0235, 0.3245], // subtle rolled mouth lip
    [0.0195, 0.3255],
    [0.0170, 0.321],  // inner socket wall
    [0.0165, 0.312],
  ];
  const mouthProfile = sampleProfile(mouthCtrl, 20);
  const mouthGeo = buildSculptedLathe(mouthProfile, 64, undefined, (_t, v) =>
    THREE.MathUtils.lerp(0.65, 1.0, Math.sin(v * Math.PI)),
  );
  addPart('silverMouth', 'silverMouthCollar', mouthGeo);

  // =========================================================================
  // 4. STOPPER — 12-Rib Fluted Pale-Jade / Carved Ivory Finial Plug
  // =========================================================================
  const stopperCtrl: [number, number][] = [
    [0.0155, 0.314], // plug base seated inside silver mouth
    [0.0175, 0.323], // lower stopper neck
    [0.0150, 0.328], // pinched neck waist (where crimson cord wraps!)
    [0.0205, 0.333], // flaring into fluted melon-cap bud
    [0.0242, 0.340], // widest fluted jade cap belly
    [0.0215, 0.347], // upper fluted shoulder
    [0.0130, 0.352], // crown convergence
    [0.0075, 0.3535], // tiny carved finial button collar
    [0.0080, 0.356], // top button rim
    [0.0035, 0.3578], // softly domed jade crown apex
    [0.0004, 0.3582],
  ];
  const stopperProfile = sampleProfile(stopperCtrl, 36);

  const stopperGeo = buildSculptedLathe(
    stopperProfile,
    96,
    (theta, v, baseR) => {
      // Sculptural 12-rib melon fluting across the domed jade cap (v in [0.24, 0.88])
      const fluteEnv =
        THREE.MathUtils.smoothstep(v, 0.22, 0.38) * (1 - THREE.MathUtils.smoothstep(v, 0.78, 0.90));
      const ribWave = Math.pow(Math.abs(Math.cos(theta * 6)), 0.72); // 12 plump ribs with sharp V-grooves!
      return baseR * (1 + fluteEnv * (ribWave * 0.14 - 0.08));
    },
    (theta, v) => {
      // Darken inside the 12 carved V-flutes & at the neck cord seat so flutes read crisp like reference!
      const fluteEnv =
        THREE.MathUtils.smoothstep(v, 0.22, 0.38) * (1 - THREE.MathUtils.smoothstep(v, 0.78, 0.90));
      const ribWave = Math.pow(Math.abs(Math.cos(theta * 6)), 0.72);
      const fluteOcc = 1 - fluteEnv * (1 - ribWave) * 0.62;
      const neckOcc = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(v, 0.12, 0.32));
      return fluteOcc * neckOcc;
    },
  );
  addPart('jadeStopper', 'flutedJadeStopper', stopperGeo);

  // =========================================================================
  // 5. BRAIDED CRIMSON SILK CORD, CHINESE NECK KNOT & FLOWING TASSEL
  // =========================================================================
  const braidRadius = (baseR: number) => (t: number, theta: number) => {
    // Crisp 3-strand twisted rope silhouette baked directly into tube cross-section
    const twist = Math.sin(theta * 3 + t * 68) * 0.15;
    return baseR * (1 + twist);
  };

  // 5a. Multi-coil crimson silk wrap snugly around the stopper neck (y = 0.320 -> 0.330)
  const neckCoilPts: THREE.Vector3[] = [];
  const coilTurns = 3.2;
  const coilSamples = 84;
  for (let i = 0; i <= coilSamples; i++) {
    const k = i / coilSamples;
    const ang = k * coilTurns * Math.PI * 2 + 0.15;
    const y = 0.3185 + k * 0.0105;
    const r = 0.0235 - 0.0042 * Math.sin(k * Math.PI * 0.85) + 0.0012 * (1 - k);
    neckCoilPts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
  }
  const neckCoilCurve = new THREE.CatmullRomCurve3(neckCoilPts);
  addPart('crimsonCord', 'crimsonNeckCoils', buildArcTube(neckCoilCurve, 96, 10, braidRadius(0.0029), () => 0.82));

  // 5b. Sculpted Chinese decorative knot (盘长结 / double-looped tie) on right-front neck shoulder
  const knotAngle = -0.18; // right-front side (matching reference!)
  const knotOrigin = new THREE.Vector3(Math.cos(knotAngle) * 0.0275, 0.317, Math.sin(knotAngle) * 0.0275);
  for (const sgn of [-1, 1]) {
    const kLoopPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const lx = Math.cos(a) * 0.0068;
      const ly = Math.sin(a) * 0.0052 + sgn * 0.0025;
      const lz = Math.sin(a * 2) * 0.0026;
      const v = new THREE.Vector3(lx, ly, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), -knotAngle);
      kLoopPts.push(knotOrigin.clone().add(v));
    }
    const kCurve = new THREE.CatmullRomCurve3(kLoopPts, true);
    addPart('crimsonCord', `crimsonNeckKnot_${sgn > 0 ? 'a' : 'b'}`, buildArcTube(kCurve, 32, 8, braidRadius(0.0025), () => 0.78));
  }

  // 5c. Sweeping crimson silk cord descending from neck knot along upper ebony bulb -> brass waist -> lower porcelain belly -> tassel!
  // Compute exact clearance radii from the real gourd profiles so there is ZERO clipping!
  const upperR = (y: number) => profileRadiusAtY(upperProfile, y);
  const lowerR = (y: number) => profileRadiusAtY(lowerProfile, y);

  const sweepPts: THREE.Vector3[] = [
    new THREE.Vector3(Math.cos(-0.18) * 0.029, 0.315, Math.sin(-0.18) * 0.029),
    new THREE.Vector3(Math.cos(-0.14) * (upperR(0.300) + 0.0055), 0.300, Math.sin(-0.14) * (upperR(0.300) + 0.0055)),
    new THREE.Vector3(Math.cos(-0.08) * (upperR(0.278) + 0.0055), 0.278, Math.sin(-0.08) * (upperR(0.278) + 0.0055)),
    new THREE.Vector3(Math.cos(-0.02) * (upperR(0.252) + 0.0055), 0.252, Math.sin(-0.02) * (upperR(0.252) + 0.0055)),
    new THREE.Vector3(Math.cos(0.05) * (upperR(0.226) + 0.0065), 0.226, Math.sin(0.05) * (upperR(0.226) + 0.0065)),
    // Clears the flared brass rim gracefully, then tucks into waist groove eyelet
    new THREE.Vector3(Math.cos(0.10) * 0.0785, 0.209, Math.sin(0.10) * 0.0785),
    new THREE.Vector3(Math.cos(0.14) * 0.0675, 0.196, Math.sin(0.14) * 0.0675),
    // Sweeps out & down along the cobalt porcelain lower belly to the hanging crimson tassel
    new THREE.Vector3(Math.cos(0.20) * (lowerR(0.168) + 0.0085), 0.168, Math.sin(0.20) * (lowerR(0.168) + 0.0085)),
    new THREE.Vector3(Math.cos(0.26) * (lowerR(0.132) + 0.0085), 0.132, Math.sin(0.26) * (lowerR(0.132) + 0.0085)),
    new THREE.Vector3(Math.cos(0.31) * (lowerR(0.100) + 0.0095), 0.100, Math.sin(0.31) * (lowerR(0.100) + 0.0095)),
  ];
  const sweepCurve = new THREE.CatmullRomCurve3(sweepPts);
  addPart('crimsonCord', 'crimsonMainCord', buildArcTube(sweepCurve, 96, 10, braidRadius(0.0033), () => 0.90));

  // 5d. Double-wrapped braided crimson waist-cinch cord snugly coiled inside the brass waist groove + sculpted waist tie knot!
  for (const [yOff, phase, rOff] of [
    [-0.0018, 0.14, 0.0],
    [0.0022, 1.25, 0.0008],
  ] as const) {
    const waistCinchPts: THREE.Vector3[] = [];
    const cinchSegs = 72;
    for (let i = 0; i <= cinchSegs; i++) {
      const k = i / cinchSegs;
      const ang = k * Math.PI * 2 + phase;
      const r = 0.0644 + rOff + 0.0009 * Math.sin(ang * 2);
      const y = 0.1955 + yOff + 0.0008 * Math.cos(ang);
      waistCinchPts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
    }
    const waistCinchCurve = new THREE.CatmullRomCurve3(waistCinchPts, true);
    addPart('crimsonCord', `crimsonWaistCinch_${yOff > 0 ? 'top' : 'bot'}`, buildArcTube(waistCinchCurve, 96, 12, braidRadius(0.0028), () => 0.80));
  }

  // Sculpted Chinese waist knot cinching the descending cord right at the brass eyelet (zero stiff floating loop!)
  const wKnotOrigin = new THREE.Vector3(Math.cos(0.14) * 0.0695, 0.196, Math.sin(0.14) * 0.0695);
  for (const sgn of [-1, 1]) {
    const wkPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const lx = Math.sin(a * 2) * 0.0025;
      const ly = Math.sin(a) * 0.0068 + sgn * 0.0028;
      const lz = Math.cos(a) * 0.0064;
      const v = new THREE.Vector3(lx, ly, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.14);
      wkPts.push(wKnotOrigin.clone().add(v));
    }
    const wkCurve = new THREE.CatmullRomCurve3(wkPts, true);
    addPart('crimsonCord', `crimsonWaistKnot_${sgn > 0 ? 'a' : 'b'}`, buildArcTube(wkCurve, 32, 10, braidRadius(0.0026), () => 0.82));
  }

  // 5e. Flowing Crimson Silk Tassel Assembly hanging beside right-front lower flank
  const tasselTop = sweepPts[sweepPts.length - 1].clone();
  // Antique gilded tassel bead right above the silk wrap cap
  const beadGeo = new THREE.SphereGeometry(0.0056, 20, 14);
  beadGeo.scale(1.0, 0.88, 1.0);
  ensureContactOcclusion(beadGeo);
  addPart('tasselGold', 'tasselGoldBead', beadGeo, [tasselTop.x, tasselTop.y - 0.004, tasselTop.z]);

  // Wrapped crimson silk tassel collar cap (banded barrel, bottom -> top for outward normals)
  const capCtrl: [number, number][] = [
    [0.0062, -0.020],
    [0.0080, -0.018],
    [0.0074, -0.011],
    [0.0064, -0.004],
    [0.0038, 0.000],
  ];
  const capProfile = sampleProfile(capCtrl, 16);
  const capGeo = buildSculptedLathe(capProfile, 28, undefined, (_t, v) =>
    THREE.MathUtils.lerp(0.85, 0.65, v),
  );
  addPart('crimsonCord', 'tasselWrapCap', capGeo, [tasselTop.x, tasselTop.y - 0.007, tasselTop.z]);

  // Fine gold binding rings around the tassel cap
  for (const dy of [-0.011, -0.021]) {
    const ringGeo = new THREE.TorusGeometry(0.0074, 0.0011, 10, 24);
    ensureContactOcclusion(ringGeo);
    addPart('tasselGold', `tasselGoldRing_${dy}`, ringGeo, [tasselTop.x, tasselTop.y + dy, tasselTop.z], [Math.PI / 2, 0, 0]);
  }

  // 28 individual sculptural fanned & softly undulating crimson silk tassel strands (zero solid-cone cheat!)
  const strandOrigin = new THREE.Vector3(tasselTop.x, tasselTop.y - 0.023, tasselTop.z);
  const strandCount = 28;
  for (let i = 0; i < strandCount; i++) {
    const ring = i < 16 ? 0 : 1; // outer lush curtain + inner dense core
    const idxInRing = ring === 0 ? i : i - 16;
    const ringCount = ring === 0 ? 16 : 12;
    const a = (idxInRing / ringCount) * Math.PI * 2 + ring * 0.25;
    const r0 = ring === 0 ? 0.0056 : 0.0028;
    const rFlare = ring === 0 ? 0.0128 : 0.0068;
    const len = 0.068 + 0.008 * Math.sin(i * 2.3); // graceful varied silk fringe tips (staying above y = 0.004!)
    const sway = 0.0038 * Math.sin(i * 1.7 + 0.5);
    const outX = 0.008; // gentle outward drift away from porcelain belly

    const sPts = [0, 0.28, 0.62, 1.0].map((k) => {
      const rr = THREE.MathUtils.lerp(r0, rFlare, Math.pow(k, 1.15));
      const y = Math.max(0.0045, strandOrigin.y - k * len);
      const sx = strandOrigin.x + Math.cos(a) * rr + outX * k * k + sway * Math.sin(k * Math.PI);
      const sz = strandOrigin.z + Math.sin(a) * rr + sway * 0.6 * Math.cos(k * Math.PI);
      return new THREE.Vector3(sx, y, sz);
    });
    const sCurve = new THREE.CatmullRomCurve3(sPts);
    const sGeo = buildArcTube(
      sCurve,
      14,
      6,
      (t) => THREE.MathUtils.lerp(0.00155, 0.00075, t),
      (t) => THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(t, 0, 0.45)),
    );
    addPart('crimsonTassel', `tasselStrand_${i}`, sGeo);
  }

  const tasselTip = new THREE.Vector3(strandOrigin.x + 0.008, Math.max(0.005, strandOrigin.y - 0.072), strandOrigin.z);

  return {
    root,
    slots,
    anchors: {
      waistY: 0.200,
      lowerCenterY: 0.098,
      upperCenterY: 0.252,
      stopperTopY: 0.358,
      tasselTip,
    },
  };
}
