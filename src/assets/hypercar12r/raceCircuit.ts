import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeOcc, ensureContactOcclusion } from '@/runtime';
import type { HypercarCircuitMaterials } from '@/materials/hypercar12r/recipes';

export interface TrackSample {
  readonly point: THREE.Vector3;
  readonly tangent: THREE.Vector3;
  /** Right-hand lateral unit vector (`tangent × up`). */
  readonly right: THREE.Vector3;
  /** Arc length from start/finish line in metres. */
  readonly s: number;
  /** Signed curvature (rad/m) — used to place apex kerbs automatically. */
  readonly curvature: number;
}

export interface TrackProjection {
  readonly closest: THREE.Vector3;
  readonly tangent: THREE.Vector3;
  readonly right: THREE.Vector3;
  /** Signed lateral offset from centerline (`+` = right side, `-` = left side). */
  readonly lateralOffset: number;
  /** Safe drivable half-width at this track station (expands into pit apron beside start grid). */
  readonly maxLateralRight: number;
  readonly maxLateralLeft: number;
  /** Normalized lap progress in `[0, 1)`. */
  readonly lapFraction: number;
  readonly s: number;
}

export interface RaceCircuitAsset {
  readonly root: THREE.Group;
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples: ReadonlyArray<TrackSample>;
  readonly totalLength: number;
  readonly trackWidth: number;
  /** Real-world footprint `[width, height, length]` in metres. */
  readonly realDims: [number, number, number];
  /** Start grid pose at `(0, 0, 0)` facing `-Z`. */
  readonly startPose: { position: THREE.Vector3; heading: number };
  /** Fast polyline projection for barrier clamping, kerb rumble & lap telemetry. */
  projectOntoTrack(x: number, z: number): TrackProjection;
  /** World-space positions of major overhead light sources for dynamic lighting placement. */
  readonly gantryPositions: ReadonlyArray<{ pos: THREE.Vector3; yaw: number; isStart: boolean }>;
  readonly floodlightPositions: ReadonlyArray<THREE.Vector3>;
}

/**
 * Normalize geometry attributes before merging so `mergeGeometries` never fails
 * on mixed indexed/non-indexed or missing UV/aOcc attributes.
 */
function normalizeForMerge(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  ensureContactOcclusion(g);
  // Strip any extra attributes not in {position, normal, uv, aOcc}
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'aOcc') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

function mergeNormalized(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normed = geoms.map(normalizeForMerge);
  const merged = mergeGeometries(normed, false);
  for (const g of normed) g.dispose();
  if (!merged) throw new Error('raceCircuit: mergeGeometries returned null');
  return merged;
}

/**
 * Build closed Grand Prix / Coastal Night Circuit spline (~235 m × 155 m, 14 m wide).
 * Start/finish hero straight runs dead straight along `X = 0` from `Z = +52` to `Z = -92`
 * (car spawns at `(0, 0, 0)` facing `-Z` toward Start Gantry at `Z = -14` and Tunnel at `Z = -58..-82`).
 */
function createCircuitSpline(): THREE.CatmullRomCurve3 {
  const pts: Array<[number, number]> = [
    [0, 48],     // Exit final turn onto main straight
    [0, 18],     // Start grid approach
    [0, -18],    // Under Start/Finish LED gantry
    [0, -56],    // Tunnel entry
    [0, -90],    // Tunnel exit
    [16, -122],  // Turn 1 braking zone
    [54, -132],  // Turn 1-2 sweeping right apex
    [98, -118],  // Coastal chicane entry
    [126, -84],  // Fast east coastal sweeper
    [130, -34],  // East back straight north
    [114, 14],   // Technical esses entry
    [126, 60],   // Stadium corner wide entry
    [96, 94],    // South hairpin apex
    [48, 96],    // South exit straight
    [12, 82],    // Final fast chicane onto main straight
  ];
  return new THREE.CatmullRomCurve3(
    pts.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    true,
    'centripetal',
    0.5,
  );
}

function sampleCircuit(curve: THREE.CatmullRomCurve3, count: number): { samples: TrackSample[]; totalLength: number } {
  const up = new THREE.Vector3(0, 1, 0);
  const rawPts = curve.getSpacedPoints(count);
  // getSpacedPoints(N) returns N+1 points with last == first for closed curves
  const n = count;
  const pts = rawPts.slice(0, n);

  const samples: TrackSample[] = [];
  let accumS = 0;

  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    if (i > 0) accumS += curr.distanceTo(prev);

    const t1 = new THREE.Vector3().subVectors(curr, prev).normalize();
    const t2 = new THREE.Vector3().subVectors(next, curr).normalize();
    const tangent = new THREE.Vector3().addVectors(t1, t2).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();

    const segLen = Math.max(0.01, prev.distanceTo(next) * 0.5);
    const crossY = t1.x * t2.z - t1.z * t2.x;
    const dotT = Math.max(-1, Math.min(1, t1.dot(t2)));
    const angle = Math.atan2(crossY, dotT);
    const curvature = angle / segLen;

    samples.push({
      point: curr.clone(),
      tangent,
      right,
      s: accumS,
      curvature,
    });
  }
  const totalLength = accumS + pts[0].distanceTo(pts[n - 1]);
  return { samples, totalLength };
}

/** Build a continuous ribbon mesh following the closed track spline. */
function buildTrackRibbon(samples: ReadonlyArray<TrackSample>, halfWidth: number): THREE.BufferGeometry {
  const n = samples.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= n; i++) {
    const smp = samples[i % n];
    const vCoord = i === n ? samples[n - 1].s + samples[0].point.distanceTo(samples[n - 1].point) : smp.s;

    const leftX = smp.point.x - smp.right.x * halfWidth;
    const leftZ = smp.point.z - smp.right.z * halfWidth;
    const rightX = smp.point.x + smp.right.x * halfWidth;
    const rightZ = smp.point.z + smp.right.z * halfWidth;

    const vi = i * 2;
    positions[vi * 3] = leftX;
    positions[vi * 3 + 1] = 0;
    positions[vi * 3 + 2] = leftZ;

    positions[(vi + 1) * 3] = rightX;
    positions[(vi + 1) * 3 + 1] = 0;
    positions[(vi + 1) * 3 + 2] = rightZ;

    normals[vi * 3 + 1] = 1;
    normals[(vi + 1) * 3 + 1] = 1;

    uvs[vi * 2] = 0;
    uvs[vi * 2 + 1] = vCoord * 0.12;
    uvs[(vi + 1) * 2] = 1;
    uvs[(vi + 1) * 2 + 1] = vCoord * 0.12;

    if (i < n) {
      const a = vi;
      const b = vi + 1;
      const c = vi + 2;
      const d = vi + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  ensureContactOcclusion(geom);
  return geom;
}

/** Build a raised box segment aligned between two track-offset points. */
function makeAlignedSegmentBox(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  width: number,
  height: number,
  baseY = 0,
): THREE.BufferGeometry {
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.hypot(dx, dz) + 0.04;
  const yaw = Math.atan2(dx, dz);
  const geom = new THREE.BoxGeometry(width, height, len);
  geom.translate(0, baseY + height * 0.5, 0);
  geom.rotateY(yaw);
  geom.translate((p0.x + p1.x) * 0.5, 0, (p0.z + p1.z) * 0.5);
  return geom;
}

/**
 * Create the complete `012-hypercar-track-lookdev` closed-loop Grand Prix / Coastal Night Circuit
 * with pit-lane LookDev garage, LED gantries, illuminated concrete tunnel, SAFER barriers,
 * serrated kerbs, stadium floodlights, and 360° illuminated coastal skyline.
 */
export function createRaceCircuit(materials: HypercarCircuitMaterials): RaceCircuitAsset {
  const root = new THREE.Group();
  root.name = 'hypercar12r_race_circuit';

  const trackWidth = 14.0;
  const halfWidth = trackWidth * 0.5;
  const barrierOffset = halfWidth + 2.2; // 9.2 m from centerline

  const curve = createCircuitSpline();
  const { samples, totalLength } = sampleCircuit(curve, 260);

  // 1. CONTINUOUS CIRCUIT TARMAC RIBBON (Y = 0.000, planar mirror receiver)
  const ribbonGeom = buildTrackRibbon(samples, halfWidth);
  const trackMesh = new THREE.Mesh(ribbonGeom, materials.track.asphalt);
  trackMesh.name = 'circuit_tarmac_ribbon';
  trackMesh.receiveShadow = true;
  root.add(trackMesh);

  // 2. PIT-LANE APRON & RUN-OFF SHOULDERS (Y = -0.004 so zero Z-fighting with main ribbon)
  const pitApronGeom = new THREE.PlaneGeometry(24, 90);
  pitApronGeom.rotateX(-Math.PI / 2);
  pitApronGeom.translate(-18.5, -0.004, -2);
  ensureContactOcclusion(pitApronGeom);
  const pitApronMesh = new THREE.Mesh(pitApronGeom, materials.track.pitApron);
  pitApronMesh.name = 'pit_lane_apron';
  pitApronMesh.receiveShadow = true;
  root.add(pitApronMesh);

  // 3. CONTINUOUS INFIELD & OUTER GROUND SKIRT (Y = -0.035, 1100m × 1100m -> 0% void rays)
  const groundGeom = new THREE.PlaneGeometry(1100, 1100);
  groundGeom.rotateX(-Math.PI / 2);
  groundGeom.translate(55, -0.035, -10);
  ensureContactOcclusion(groundGeom);
  const groundMesh = new THREE.Mesh(groundGeom, materials.track.infieldTurf);
  groundMesh.name = 'circuit_infield_ground';
  groundMesh.receiveShadow = true;
  root.add(groundMesh);

  // 4. RED-WHITE SERRATED APEX KERBS + CONCRETE SAFER BARRIERS + CATCH-FENCE POSTS
  const kerbRedGeoms: THREE.BufferGeometry[] = [];
  const kerbWhiteGeoms: THREE.BufferGeometry[] = [];
  const barrierGeoms: THREE.BufferGeometry[] = [];
  const fenceMetalGeoms: THREE.BufferGeometry[] = [];

  const n = samples.length;
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const s0 = samples[i];
    const s1 = samples[(i + 1) % n];

    // Check if segment borders the open pit-lane garage bay (left side on hero straight Z in [-38, +34])
    const midX = (s0.point.x + s1.point.x) * 0.5;
    const midZ = (s0.point.z + s1.point.z) * 0.5;
    const isPitOpening = Math.abs(midX) < 3.5 && midZ > -38 && midZ < 34;

    // Concrete SAFER barriers on both sides (skip left barrier across pit-lane bay)
    for (const side of [-1, 1] as const) {
      if (side === -1 && isPitOpening) continue;
      p0.copy(s0.point).addScaledVector(s0.right, side * barrierOffset);
      p1.copy(s1.point).addScaledVector(s1.right, side * barrierOffset);
      barrierGeoms.push(makeAlignedSegmentBox(p0, p1, 0.48, 1.12, 0));

      // Catch-fence top rail + vertical posts every 3 segments
      fenceMetalGeoms.push(makeAlignedSegmentBox(p0, p1, 0.08, 0.08, 2.55));
      fenceMetalGeoms.push(makeAlignedSegmentBox(p0, p1, 0.05, 0.05, 1.85));
      if (i % 3 === 0) {
        const post = new THREE.BoxGeometry(0.10, 2.75, 0.10);
        post.translate(p0.x, 1.375, p0.z);
        fenceMetalGeoms.push(post);
      }
    }

    // Serrated Red/White apex kerbs along corners AND subtle chicane borders along the main straight approach
    const curvAbs = Math.abs(s0.curvature);
    const placeLeftKerb = curvAbs > 0.008 || (Math.abs(midX) < 3.5 && midZ > -42 && midZ < 38);
    const placeRightKerb = curvAbs > 0.008 || (Math.abs(midX) < 3.5 && midZ > -52 && midZ < 44);

    if (placeLeftKerb) {
      p0.copy(s0.point).addScaledVector(s0.right, -(halfWidth + 0.55));
      p1.copy(s1.point).addScaledVector(s1.right, -(halfWidth + 0.55));
      const box = makeAlignedSegmentBox(p0, p1, 1.15, 0.075, 0);
      if (i % 2 === 0) kerbRedGeoms.push(box);
      else kerbWhiteGeoms.push(box);
    }
    if (placeRightKerb) {
      p0.copy(s0.point).addScaledVector(s0.right, halfWidth + 0.55);
      p1.copy(s1.point).addScaledVector(s1.right, halfWidth + 0.55);
      const box = makeAlignedSegmentBox(p0, p1, 1.15, 0.075, 0);
      if (i % 2 === 0) kerbRedGeoms.push(box);
      else kerbWhiteGeoms.push(box);
    }
  }

  const kerbRedMesh = new THREE.Mesh(mergeNormalized(kerbRedGeoms), materials.track.kerbRed);
  kerbRedMesh.name = 'circuit_kerbs_red';
  kerbRedMesh.receiveShadow = true;
  bakeOcc(kerbRedMesh, (_x, y) => Math.min(1, 0.45 + y * 6.0));
  root.add(kerbRedMesh);

  const kerbWhiteMesh = new THREE.Mesh(mergeNormalized(kerbWhiteGeoms), materials.track.kerbWhite);
  kerbWhiteMesh.name = 'circuit_kerbs_white';
  kerbWhiteMesh.receiveShadow = true;
  bakeOcc(kerbWhiteMesh, (_x, y) => Math.min(1, 0.45 + y * 6.0));
  root.add(kerbWhiteMesh);

  const barrierMesh = new THREE.Mesh(mergeNormalized(barrierGeoms), materials.track.saferBarrier);
  barrierMesh.name = 'circuit_safer_barriers';
  barrierMesh.castShadow = true;
  barrierMesh.receiveShadow = true;
  bakeOcc(barrierMesh, (_x, y) => Math.min(1, 0.38 + y * 0.62));
  root.add(barrierMesh);

  const fenceMesh = new THREE.Mesh(mergeNormalized(fenceMetalGeoms), materials.track.catchFenceMetal);
  fenceMesh.name = 'circuit_catch_fence';
  fenceMesh.castShadow = true;
  root.add(fenceMesh);

  // 5. GLOWING OVERHEAD LED START/FINISH & SECTOR LIGHT GANTRIES
  const gantryFrameGeoms: THREE.BufferGeometry[] = [];
  const gantryCyanGeoms: THREE.BufferGeometry[] = [];
  const gantryAmberGeoms: THREE.BufferGeometry[] = [];
  const gantryRedGeoms: THREE.BufferGeometry[] = [];
  const gantryPositions: Array<{ pos: THREE.Vector3; yaw: number; isStart: boolean }> = [];

  const addGantryAt = (center: THREE.Vector3, yaw: number, isStart: boolean): void => {
    gantryPositions.push({ pos: center.clone(), yaw, isStart });
    const span = 19.6;
    const height = isStart ? 7.2 : 6.6;
    const m = new THREE.Matrix4()
      .makeTranslation(center.x, 0, center.z)
      .multiply(new THREE.Matrix4().makeRotationY(yaw));

    const pushBox = (
      target: THREE.BufferGeometry[],
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      g.applyMatrix4(m);
      target.push(g);
    };

    // Left & right tapered portal columns + concrete footings
    for (const sx of [-1, 1]) {
      pushBox(gantryFrameGeoms, 0.72, height, 0.95, sx * (span * 0.5), height * 0.5, 0);
      pushBox(gantryFrameGeoms, 1.15, 0.9, 1.35, sx * (span * 0.5), 0.45, 0);
      // Vertical cyan accent LED strip facing oncoming traffic (+Z local)
      pushBox(gantryCyanGeoms, 0.14, height - 1.4, 0.10, sx * (span * 0.5 - 0.36), height * 0.5 + 0.2, 0.48);
      pushBox(gantryCyanGeoms, 0.14, height - 1.4, 0.10, sx * (span * 0.5 - 0.36), height * 0.5 + 0.2, -0.48);
    }

    // Overhead bridge fascia box
    pushBox(gantryFrameGeoms, span + 1.2, 1.55, 1.25, 0, height - 0.35, 0);
    // Upper cyan LED trim bar + lower amber LED trim bar on both faces (casts reflections onto wet tarmac!)
    pushBox(gantryCyanGeoms, span - 0.8, 0.22, 0.12, 0, height + 0.18, 0.65);
    pushBox(gantryCyanGeoms, span - 0.8, 0.22, 0.12, 0, height + 0.18, -0.65);
    pushBox(gantryAmberGeoms, span - 0.8, 0.18, 0.12, 0, height - 0.92, 0.65);
    pushBox(gantryAmberGeoms, span - 0.8, 0.18, 0.12, 0, height - 0.92, -0.65);
    // Underside linear downlight bar illuminating the track ribbon
    pushBox(gantryCyanGeoms, span - 2.4, 0.08, 0.38, 0, height - 1.14, 0);

    if (isStart) {
      // 5 iconic F1 start-light pods centered under the Start/Finish bridge
      for (let p = -2; p <= 2; p++) {
        pushBox(gantryFrameGeoms, 0.48, 0.68, 0.36, p * 1.15, height - 1.55, 0.35);
        pushBox(gantryRedGeoms, 0.32, 0.26, 0.12, p * 1.15, height - 1.55, 0.56);
      }
    }
  };

  // Hero Start/Finish Gantry dead ahead of the car on the main straight!
  addGantryAt(new THREE.Vector3(0, 0, -14.5), 0, true);
  // Secondary straight timing gantry behind the car (creates reflections behind/around the car when orbiting!)
  addGantryAt(new THREE.Vector3(0, 0, 26.0), 0, false);
  // Sector 1, 2, 3 gantries placed cleanly along circuit stations
  for (const frac of [0.34, 0.60, 0.84]) {
    const idx = Math.floor(frac * n) % n;
    const smp = samples[idx];
    const yaw = Math.atan2(smp.tangent.x, smp.tangent.z);
    addGantryAt(smp.point, yaw, false);
  }

  // 6. ILLUMINATED CONCRETE TUNNEL ARCH ON HERO STRAIGHT (Z = -52..-82 m)
  // Frames the Hero 3/4 horizon AND gives an exhilarating immediate blast-through when driving!
  const tunnelConcreteGeoms: THREE.BufferGeometry[] = [];
  const tunnelStartZ = -52;
  const tunnelEndZ = -82;
  const tunnelHalfW = 9.4;
  const tunnelH = 6.8;

  // Tunnel side walls + vaulted upper roof deck
  for (const sx of [-1, 1]) {
    const wall = new THREE.BoxGeometry(1.4, tunnelH, Math.abs(tunnelEndZ - tunnelStartZ));
    wall.translate(sx * (tunnelHalfW + 0.5), tunnelH * 0.5, (tunnelStartZ + tunnelEndZ) * 0.5);
    tunnelConcreteGeoms.push(wall);
  }
  const roof = new THREE.BoxGeometry((tunnelHalfW + 1.2) * 2, 1.3, Math.abs(tunnelEndZ - tunnelStartZ));
  roof.translate(0, tunnelH + 0.65, (tunnelStartZ + tunnelEndZ) * 0.5);
  tunnelConcreteGeoms.push(roof);

  // Structural concrete portal ribs & interior cyan/amber chevron LED strips every 6 m
  for (let z = tunnelStartZ; z >= tunnelEndZ; z -= 6.0) {
    const ribTop = new THREE.BoxGeometry((tunnelHalfW + 1.4) * 2, 0.7, 0.9);
    ribTop.translate(0, tunnelH - 0.15, z);
    tunnelConcreteGeoms.push(ribTop);

    for (const sx of [-1, 1]) {
      const ribSide = new THREE.BoxGeometry(0.65, tunnelH, 0.9);
      ribSide.translate(sx * (tunnelHalfW - 0.15), tunnelH * 0.5, z);
      tunnelConcreteGeoms.push(ribSide);

      // Diagonal-feel LED accent tubes lining tunnel interior
      const sideLed = new THREE.BoxGeometry(0.14, 0.18, 4.4);
      sideLed.translate(sx * (tunnelHalfW - 0.25), 3.6, z - 2.5);
      if (z > tunnelEndZ) gantryAmberGeoms.push(sideLed);
    }

    if (z > tunnelEndZ) {
      const ceilLedL = new THREE.BoxGeometry(0.28, 0.12, 4.6);
      ceilLedL.translate(-3.6, tunnelH - 0.08, z - 2.5);
      gantryCyanGeoms.push(ceilLedL);
      const ceilLedR = new THREE.BoxGeometry(0.28, 0.12, 4.6);
      ceilLedR.translate(3.6, tunnelH - 0.08, z - 2.5);
      gantryCyanGeoms.push(ceilLedR);
    }
  }
  // Dramatic bright portal outline around tunnel entrance at Z = -52
  const portalTopLed = new THREE.BoxGeometry(tunnelHalfW * 2, 0.22, 0.18);
  portalTopLed.translate(0, tunnelH - 0.35, tunnelStartZ + 0.55);
  gantryCyanGeoms.push(portalTopLed);

  const tunnelMesh = new THREE.Mesh(mergeNormalized(tunnelConcreteGeoms), materials.track.tunnelConcrete);
  tunnelMesh.name = 'circuit_tunnel_arch';
  tunnelMesh.castShadow = true;
  tunnelMesh.receiveShadow = true;
  bakeOcc(tunnelMesh, (_x, y) => Math.min(1, 0.40 + y * 0.18));
  root.add(tunnelMesh);

  // 7. PIT-LANE GLASS & STEEL LOOKDEV GARAGE BAY (X = -11..-27, Z = -26..+24)
  const garageConcreteGeoms: THREE.BufferGeometry[] = [];
  const garageGlassGeoms: THREE.BufferGeometry[] = [];
  const garageSoftboxGeoms: THREE.BufferGeometry[] = [];
  const tireStackGeoms: THREE.BufferGeometry[] = [];

  // Cantilevered steel roof canopy reaching toward pit lane (X = -10.5..-27)
  const canopyRoof = new THREE.BoxGeometry(16.5, 0.75, 50.0);
  canopyRoof.translate(-18.75, 5.4, -1.0);
  gantryFrameGeoms.push(canopyRoof);

  // Front fascia cyan & amber accent trims along the pit garage roof edge (reflect beautifully on the Ferrari!)
  const fasciaCyan = new THREE.BoxGeometry(0.16, 0.22, 49.6);
  fasciaCyan.translate(-10.42, 5.65, -1.0);
  gantryCyanGeoms.push(fasciaCyan);
  const fasciaAmber = new THREE.BoxGeometry(0.16, 0.16, 49.6);
  fasciaAmber.translate(-10.42, 5.10, -1.0);
  gantryAmberGeoms.push(fasciaAmber);

  // Back concrete structural wall + upper race-control mezzanine deck
  const backWall = new THREE.BoxGeometry(1.2, 9.2, 50.0);
  backWall.translate(-26.8, 4.6, -1.0);
  garageConcreteGeoms.push(backWall);

  const mezzFloor = new THREE.BoxGeometry(11.5, 0.65, 48.0);
  mezzFloor.translate(-21.0, 9.0, -1.0);
  gantryFrameGeoms.push(mezzFloor);

  // Upper VIP race-control glass curtain wall (recessed behind mullions, zero cardboard!)
  const upperGlass = new THREE.BoxGeometry(0.16, 3.1, 46.0);
  upperGlass.translate(-15.5, 7.25, -1.0);
  garageGlassGeoms.push(upperGlass);

  // 6 Structural steel bays, mullions, glass partitions & bright overhead LookDev LED softboxes!
  for (let b = 0; b < 6; b++) {
    const bz = -22 + b * 8.4;
    // Steel H-columns along front pit edge & mid bay
    const colFront = new THREE.BoxGeometry(0.45, 5.4, 0.45);
    colFront.translate(-11.2, 2.7, bz);
    gantryFrameGeoms.push(colFront);

    const colMid = new THREE.BoxGeometry(0.45, 9.0, 0.45);
    colMid.translate(-15.5, 4.5, bz);
    gantryFrameGeoms.push(colMid);

    if (b < 5) {
      const bayMidZ = bz + 4.2;
      // Overhead linear LookDev LED softbox fixtures inside each pit bay + under overhang
      const softboxOuter = new THREE.BoxGeometry(2.6, 0.10, 5.4);
      softboxOuter.translate(-13.2, 4.98, bayMidZ);
      garageSoftboxGeoms.push(softboxOuter);

      const softboxInner = new THREE.BoxGeometry(5.5, 0.10, 5.2);
      softboxInner.translate(-21.2, 4.98, bayMidZ);
      garageSoftboxGeoms.push(softboxInner);

      // Rear bay interior wall strip light (gives crisp luminous depth inside garage!)
      const wallGlow = new THREE.BoxGeometry(0.12, 0.32, 6.2);
      wallGlow.translate(-26.1, 2.8, bayMidZ);
      garageSoftboxGeoms.push(wallGlow);

      // Recessed side glass bay window
      const bayGlass = new THREE.BoxGeometry(0.12, 4.4, 6.4);
      bayGlass.translate(-17.2, 2.2, bayMidZ);
      garageGlassGeoms.push(bayGlass);
    }
  }

  // Grounded pit-lane rubber tire barrier stacks near pit entry & exit
  const tireProto = new THREE.TorusGeometry(0.32, 0.13, 8, 16);
  tireProto.rotateX(Math.PI / 2);
  for (const [tx, tz] of [
    [-9.6, -34], [-9.6, -33.1], [-9.6, -32.2],
    [-9.6, 30], [-9.6, 30.9], [-9.6, 31.8],
    [8.2, -26], [8.2, -25.1], [8.2, 20], [8.2, 20.9],
  ]) {
    for (let layer = 0; layer < 3; layer++) {
      const g = tireProto.clone();
      g.translate(tx, 0.13 + layer * 0.25, tz);
      tireStackGeoms.push(g);
    }
  }
  tireProto.dispose();

  const garageWallMesh = new THREE.Mesh(mergeNormalized(garageConcreteGeoms), materials.track.saferBarrier);
  garageWallMesh.name = 'pit_garage_concrete';
  garageWallMesh.castShadow = true;
  garageWallMesh.receiveShadow = true;
  bakeOcc(garageWallMesh, (_x, y) => Math.min(1, 0.45 + y * 0.2));
  root.add(garageWallMesh);

  const garageGlassMesh = new THREE.Mesh(mergeNormalized(garageGlassGeoms), materials.track.garageGlass);
  garageGlassMesh.name = 'pit_garage_glass';
  garageGlassMesh.renderOrder = 2;
  root.add(garageGlassMesh);

  const garageSoftboxMesh = new THREE.Mesh(mergeNormalized(garageSoftboxGeoms), materials.track.garageSoftbox);
  garageSoftboxMesh.name = 'pit_garage_softboxes';
  root.add(garageSoftboxMesh);

  const tireStackMesh = new THREE.Mesh(mergeNormalized(tireStackGeoms), materials.track.tireStack);
  tireStackMesh.name = 'pit_tire_stacks';
  tireStackMesh.castShadow = true;
  tireStackMesh.receiveShadow = true;
  root.add(tireStackMesh);

  // 7B. MAIN-STRAIGHT GRANDSTAND OPPOSITE PIT GARAGE (X = +15..+27, Z = -26..+24)
  // Grounds the overview & chase views with real FIA circuit spectator architecture!
  for (let tier = 0; tier < 5; tier++) {
    const step = new THREE.BoxGeometry(1.75, 0.72, 46.0);
    step.translate(15.2 + tier * 1.65, 0.36 + tier * 0.72, -1.0);
    garageConcreteGeoms.push(step);
  }
  const standRoof = new THREE.BoxGeometry(9.6, 0.45, 48.0);
  standRoof.rotateZ(0.14);
  standRoof.translate(19.0, 7.6, -1.0);
  gantryFrameGeoms.push(standRoof);
  const standRoofLed = new THREE.BoxGeometry(0.16, 0.16, 47.4);
  standRoofLed.translate(14.3, 6.95, -1.0);
  gantryAmberGeoms.push(standRoofLed);
  for (let sz = -22; sz <= 20; sz += 10.5) {
    const strut = new THREE.BoxGeometry(0.38, 7.8, 0.38);
    strut.translate(22.8, 3.9, sz);
    gantryFrameGeoms.push(strut);
  }

  // 8. STADIUM FLOODLIGHT TOWERS AROUND THE CIRCUIT
  const floodlightPositions: THREE.Vector3[] = [];
  const towerCoords: Array<[number, number, number]> = [
    [16, -24, Math.PI * 0.55],
    [16, 22, Math.PI * 0.45],
    [-28, -42, -Math.PI * 0.4],
    [48, -148, 0.1],
    [144, -95, -Math.PI * 0.6],
    [146, -15, -Math.PI * 0.5],
    [136, 78, -Math.PI * 0.3],
    [46, 114, Math.PI],
  ];
  for (const [fx, fz, fyaw] of towerCoords) {
    floodlightPositions.push(new THREE.Vector3(fx, 21.5, fz));
    const m = new THREE.Matrix4()
      .makeTranslation(fx, 0, fz)
      .multiply(new THREE.Matrix4().makeRotationY(fyaw));
    const pole = new THREE.CylinderGeometry(0.28, 0.48, 22.0, 8);
    pole.translate(0, 11.0, 0);
    pole.applyMatrix4(m);
    gantryFrameGeoms.push(pole);

    const headFrame = new THREE.BoxGeometry(4.6, 1.8, 0.55);
    headFrame.rotateX(0.32);
    headFrame.translate(0, 21.8, 0.45);
    headFrame.applyMatrix4(m);
    gantryFrameGeoms.push(headFrame);

    const headLamp = new THREE.BoxGeometry(4.1, 1.35, 0.16);
    headLamp.rotateX(0.32);
    headLamp.translate(0, 21.75, 0.76);
    headLamp.applyMatrix4(m);
    garageSoftboxGeoms.push(headLamp);
  }

  // Merge all gantry frames + glowing LED strips into 4 crisp low-draw-call meshes!
  const gantryFrameMesh = new THREE.Mesh(mergeNormalized(gantryFrameGeoms), materials.track.gantryFrame);
  gantryFrameMesh.name = 'circuit_gantry_frames';
  gantryFrameMesh.castShadow = true;
  gantryFrameMesh.receiveShadow = true;
  root.add(gantryFrameMesh);

  const gantryCyanMesh = new THREE.Mesh(mergeNormalized(gantryCyanGeoms), materials.track.gantryLedCyan);
  gantryCyanMesh.name = 'circuit_gantry_led_cyan';
  root.add(gantryCyanMesh);

  const gantryAmberMesh = new THREE.Mesh(mergeNormalized(gantryAmberGeoms), materials.track.gantryLedAmber);
  gantryAmberMesh.name = 'circuit_gantry_led_amber';
  root.add(gantryAmberMesh);

  const gantryRedMesh = new THREE.Mesh(mergeNormalized(gantryRedGeoms), materials.track.gantryLedRed);
  gantryRedMesh.name = 'circuit_gantry_led_red';
  root.add(gantryRedMesh);

  // 9. 360° ILLUMINATED COASTAL NIGHT SKYLINE RING (0% void rays from every camera!)
  const skylineBodyGeoms: THREE.BufferGeometry[] = [];
  const skylineCyanGeoms: THREE.BufferGeometry[] = [];
  const skylineAmberGeoms: THREE.BufferGeometry[] = [];

  const towerCount = 46;
  for (let i = 0; i < towerCount; i++) {
    const a = (i / towerCount) * Math.PI * 2;
    // Deterministic seeded variation
    const s1 = Math.sin(i * 12.9898) * 43758.5453;
    const r1 = s1 - Math.floor(s1);
    const s2 = Math.sin(i * 78.233 + 1.7) * 23421.631;
    const r2 = s2 - Math.floor(s2);

    const dist = 210 + r1 * 135;
    const cx = 55 + Math.cos(a) * dist;
    const cz = -12 + Math.sin(a) * dist;
    const w = 14 + r2 * 22;
    const d = 14 + r1 * 20;
    const h = 34 + Math.pow(r1 * 0.6 + r2 * 0.4, 1.3) * 86;

    const body = new THREE.BoxGeometry(w, h, d);
    body.rotateY(a + r2 * 0.5);
    body.translate(cx, h * 0.5 - 0.5, cz);
    skylineBodyGeoms.push(body);

    // Subtle glowing window façade inset slightly proud of tower shell
    const winBox = new THREE.BoxGeometry(w + 0.35, h * 0.86, d + 0.35);
    winBox.rotateY(a + r2 * 0.5);
    winBox.translate(cx, h * 0.52, cz);
    if (i % 2 === 0) skylineCyanGeoms.push(winBox);
    else skylineAmberGeoms.push(winBox);
  }

  const skylineBodyMesh = new THREE.Mesh(mergeNormalized(skylineBodyGeoms), materials.track.skylineTower);
  skylineBodyMesh.name = 'coastal_skyline_towers';
  root.add(skylineBodyMesh);

  const skylineCyanMesh = new THREE.Mesh(mergeNormalized(skylineCyanGeoms), materials.track.skylineWindowsCyan);
  skylineCyanMesh.name = 'coastal_skyline_windows_cyan';
  root.add(skylineCyanMesh);

  const skylineAmberMesh = new THREE.Mesh(mergeNormalized(skylineAmberGeoms), materials.track.skylineWindowsAmber);
  skylineAmberMesh.name = 'coastal_skyline_windows_amber';
  root.add(skylineAmberMesh);

  // Analytic polyline projection for smooth 120 Hz barrier clamping & lap telemetry
  const projectOntoTrack = (x: number, z: number): TrackProjection => {
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < n; i++) {
      const p = samples[i].point;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }

    const curr = samples[bestIdx];
    const next = samples[(bestIdx + 1) % n];
    const prev = samples[(bestIdx - 1 + n) % n];

    // Refine projection along the better adjacent segment
    const segNextX = next.point.x - curr.point.x;
    const segNextZ = next.point.z - curr.point.z;
    const segNextLen2 = Math.max(1e-6, segNextX * segNextX + segNextZ * segNextZ);
    const tNext = Math.max(0, Math.min(1, ((x - curr.point.x) * segNextX + (z - curr.point.z) * segNextZ) / segNextLen2));
    const pxNext = curr.point.x + segNextX * tNext;
    const pzNext = curr.point.z + segNextZ * tNext;
    const dNext2 = (x - pxNext) * (x - pxNext) + (z - pzNext) * (z - pzNext);

    const segPrevX = curr.point.x - prev.point.x;
    const segPrevZ = curr.point.z - prev.point.z;
    const segPrevLen2 = Math.max(1e-6, segPrevX * segPrevX + segPrevZ * segPrevZ);
    const tPrev = Math.max(0, Math.min(1, ((x - prev.point.x) * segPrevX + (z - prev.point.z) * segPrevZ) / segPrevLen2));
    const pxPrev = prev.point.x + segPrevX * tPrev;
    const pzPrev = prev.point.z + segPrevZ * tPrev;
    const dPrev2 = (x - pxPrev) * (x - pxPrev) + (z - pzPrev) * (z - pzPrev);

    let closestX = pxNext;
    let closestZ = pzNext;
    let segS = curr.s + tNext * Math.sqrt(segNextLen2);
    const tangent = curr.tangent.clone();
    const right = curr.right.clone();

    if (dPrev2 < dNext2) {
      closestX = pxPrev;
      closestZ = pzPrev;
      segS = prev.s + tPrev * Math.sqrt(segPrevLen2);
      tangent.lerpVectors(prev.tangent, curr.tangent, tPrev).normalize();
      right.lerpVectors(prev.right, curr.right, tPrev).normalize();
    } else {
      tangent.lerpVectors(curr.tangent, next.tangent, tNext).normalize();
      right.lerpVectors(curr.right, next.right, tNext).normalize();
    }

    const dx = x - closestX;
    const dz = z - closestZ;
    const lateralOffset = dx * right.x + dz * right.z;

    // Allow driving smoothly into the pit-lane apron beside the start grid (`X` down to `-10.0`)
    const inPitBayZone = Math.abs(closestX) < 3.5 && closestZ > -32 && closestZ < 28;
    const maxLateralRight = barrierOffset - 1.25;
    const maxLateralLeft = inPitBayZone ? 10.2 : barrierOffset - 1.25;

    return {
      closest: new THREE.Vector3(closestX, 0, closestZ),
      tangent,
      right,
      lateralOffset,
      maxLateralRight,
      maxLateralLeft,
      lapFraction: ((segS % totalLength) + totalLength) % totalLength / totalLength,
      s: segS,
    };
  };

  return {
    root,
    curve,
    samples,
    totalLength,
    trackWidth,
    realDims: [240.0, 22.0, 232.0],
    startPose: {
      position: new THREE.Vector3(0, 0, 0),
      heading: 0, // Facing -Z along the hero start/finish straight
    },
    projectOntoTrack,
    gantryPositions,
    floodlightPositions,
  };
}
