import * as THREE from 'three';
import { intersectRayTriangle, type OrientedBox, type WorldTriangle } from './geometryMath';
import {
  buildCameraDependentBakingFault,
  collectSceneBuilderSources,
  scanSceneSourceForCameraDependentBaking,
  type StyleSourceInput,
} from './styleSourceAudit';
import type {
  DatumSpec,
  Fault,
  LawHorizonClosureAudit,
  LawSceneSourceAudit,
} from './types';

export interface HorizonMeshEntry {
  readonly obb: OrientedBox;
  readonly triangles: readonly WorldTriangle[];
}

const OMNI_PITCH_MIN_DEG = -22.0;
const OMNI_PITCH_MAX_DEG = -1.5;
const ROAM_AZIMUTHS_DEG: readonly number[] = [0, 45, 90, 135, 180, 225, 270, 315];
const ROAM_YAW_OFFSETS_DEG: readonly number[] = [-10, 0, 10];
const ROAM_PITCHES_DEG: readonly number[] = [-22.0, -17.9, -13.8, -9.7, -5.6, -1.5];

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function castRayHitsHorizon(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  horizonRecords: readonly HorizonMeshEntry[],
  rayTmp: THREE.Ray,
): boolean {
  rayTmp.set(origin, dir);
  for (const rec of horizonRecords) {
    if (!rayTmp.intersectsBox(rec.obb.worldAabb)) continue;
    for (const tri of rec.triangles) {
      const t = intersectRayTriangle(origin, dir, tri);
      if (t !== null && t <= maxDist) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Evaluate omnidirectional sub-horizon closure (`OMNIDIRECTIONAL_HORIZON_CLOSURE`) across:
 * 1. `datum.cameras.oblique_45` elevated 45-degree overview frustum (`pitch in [-22deg, -1.5deg]`,
 *    plus an elevated 45-degree orbit fallback ring if `oblique_45` points almost straight down).
 * 2. An 8-azimuth 360-degree roam envelope (`0..315deg`) around platform center (`pitch in [-22deg, -1.5deg]`).
 *
 * Deterministically rejects scenes whose ground terminates as a floating rectangular island slab
 * exposed under 45-degree inspection or 360-degree camera rotation.
 */
export function evaluateOmnidirectionalHorizonClosure(params: {
  readonly root: THREE.Object3D;
  readonly datum: DatumSpec;
  readonly horizonRecords: readonly HorizonMeshEntry[];
  readonly heroTotalRays: number;
  readonly heroMissedRays: number;
}): {
  readonly audit: LawHorizonClosureAudit;
  readonly faults: Fault[];
} {
  const { root, datum, horizonRecords, heroTotalRays, heroMissedRays } = params;
  const obSpec = datum.cameras.oblique_45;
  const obFar = obSpec.far ?? 280;
  const obCam = new THREE.PerspectiveCamera(
    obSpec.fov,
    16 / 9,
    obSpec.near ?? 0.2,
    obFar,
  );
  obCam.position.set(obSpec.pos[0], obSpec.pos[1], obSpec.pos[2]);
  obCam.lookAt(obSpec.target[0], obSpec.target[1], obSpec.target[2]);
  obCam.updateMatrixWorld(true);
  obCam.updateProjectionMatrix();

  const rayOrigin = obCam.position.clone();
  const rayDir = new THREE.Vector3();
  const ndcPt = new THREE.Vector3();
  const testRay = new THREE.Ray();

  let oblique45TotalRays = 0;
  let oblique45MissedRays = 0;

  const gridN = 24;
  for (let gy = 0; gy < gridN; gy++) {
    const ny = 1 - ((gy + 0.5) / gridN) * 2;
    for (let gx = 0; gx < gridN; gx++) {
      const nx = ((gx + 0.5) / gridN) * 2 - 1;
      ndcPt.set(nx, ny, 0.5).unproject(obCam);
      rayDir.subVectors(ndcPt, rayOrigin).normalize();

      const pitchDeg = (Math.asin(Math.max(-1, Math.min(1, rayDir.y))) * 180) / Math.PI;
      if (pitchDeg < OMNI_PITCH_MIN_DEG || pitchDeg > OMNI_PITCH_MAX_DEG) {
        continue;
      }

      oblique45TotalRays++;
      if (!castRayHitsHorizon(rayOrigin, rayDir, obFar, horizonRecords, testRay)) {
        oblique45MissedRays++;
      }
    }
  }

  // Fallback elevated 45-degree orbit ring if declared `oblique_45` happens to look almost straight down
  if (oblique45TotalRays < 12) {
    const target = new THREE.Vector3(obSpec.target[0], obSpec.target[1], obSpec.target[2]);
    const orbitRadius = Math.max(12, Math.hypot(obSpec.pos[0] - target.x, obSpec.pos[2] - target.z));
    const orbitOrigin = new THREE.Vector3();
    for (const azDeg of ROAM_AZIMUTHS_DEG) {
      const az = (azDeg * Math.PI) / 180;
      orbitOrigin.set(
        target.x + Math.sin(az) * orbitRadius,
        target.y + orbitRadius * 0.72,
        target.z + Math.cos(az) * orbitRadius,
      );
      for (const pitchDeg of [-18.0, -10.0, -2.5]) {
        const pRad = (pitchDeg * Math.PI) / 180;
        const cosP = Math.cos(pRad);
        const inwardAz = az + Math.PI;
        rayDir.set(cosP * Math.sin(inwardAz), Math.sin(pRad), cosP * Math.cos(inwardAz)).normalize();
        oblique45TotalRays++;
        if (!castRayHitsHorizon(orbitOrigin, rayDir, obFar, horizonRecords, testRay)) {
          oblique45MissedRays++;
        }
      }
    }
  }

  // Sweep 2: 8-azimuth 360-degree roam envelope from platform center at human eye height
  const platformObj = root.getObjectByName('platform_deck');
  const roamOrigin = new THREE.Vector3();
  if (platformObj) {
    const pBox = new THREE.Box3().setFromObject(platformObj);
    const pCenter = new THREE.Vector3();
    pBox.getCenter(pCenter);
    roamOrigin.set(pCenter.x, pBox.max.y + 1.65, pCenter.z);
  } else {
    roamOrigin.set(
      0.5 * (datum.cameras.hero.pos[0] + datum.cameras.hero.target[0]),
      Math.max(datum.cameras.hero.pos[1], 2.0),
      0.5 * (datum.cameras.hero.pos[2] + datum.cameras.hero.target[2]),
    );
  }

  const roamFar = Math.max(datum.cameras.hero.far ?? 220, obFar);
  let roam360TotalRays = 0;
  let roam360MissedRays = 0;
  const failingAzimuthsDeg: number[] = [];

  for (const azDeg of ROAM_AZIMUTHS_DEG) {
    let azMissed = 0;
    for (const yawOff of ROAM_YAW_OFFSETS_DEG) {
      const azRad = ((azDeg + yawOff) * Math.PI) / 180;
      const sinA = Math.sin(azRad);
      const cosA = Math.cos(azRad);
      for (const pitchDeg of ROAM_PITCHES_DEG) {
        const pRad = (pitchDeg * Math.PI) / 180;
        const cosP = Math.cos(pRad);
        rayDir.set(cosP * sinA, Math.sin(pRad), cosP * cosA).normalize();
        roam360TotalRays++;
        if (!castRayHitsHorizon(roamOrigin, rayDir, roamFar, horizonRecords, testRay)) {
          roam360MissedRays++;
          azMissed++;
        }
      }
    }
    if (azMissed > 0) {
      failingAzimuthsDeg.push(azDeg);
    }
  }

  const oblique45VoidShare =
    oblique45MissedRays > 0 && oblique45TotalRays > 0
      ? Math.max(0.001, round3(oblique45MissedRays / oblique45TotalRays))
      : 0;
  const roam360VoidShare =
    roam360MissedRays > 0 && roam360TotalRays > 0
      ? Math.max(0.001, round3(roam360MissedRays / roam360TotalRays))
      : 0;

  const faults: Fault[] = [];
  if (oblique45MissedRays > 0 || roam360MissedRays > 0) {
    const azPreview = failingAzimuthsDeg.length > 0 ? failingAzimuthsDeg.join('deg,') + 'deg' : 'none';
    faults.push({
      stage: 'LAW',
      rule: 'OMNIDIRECTIONAL_HORIZON_CLOSURE',
      status: 'FAIL',
      mesh: '<scene-horizon-360>',
      measured: {
        oblique45MissedRays,
        oblique45TotalRays,
        oblique45VoidShare,
        roam360MissedRays,
        roam360TotalRays,
        roam360VoidShare,
      },
      expectedBand: { maxOblique45VoidShare: 0, maxRoam360VoidShare: 0 },
      physicalCause:
        `Omnidirectional sub-horizon envelope (pitch [${OMNI_PITCH_MIN_DEG}deg, ${OMNI_PITCH_MAX_DEG}deg]) exposes void outside hero narrow view ` +
        `(oblique_45=${oblique45MissedRays}/${oblique45TotalRays} missed [${(oblique45VoidShare * 100).toFixed(1)}%], ` +
        `360-roam=${roam360MissedRays}/${roam360TotalRays} missed [${(roam360VoidShare * 100).toFixed(1)}%], failing azimuths=[${azPreview}]); ` +
        'close all 360-degree terrain skirts and horizon backdrops instead of building a floating hero-only slab.',
      owner: 'LAYOUT',
    });
  }

  const heroVoidShare =
    heroMissedRays > 0 && heroTotalRays > 0
      ? Math.max(0.001, round3(heroMissedRays / heroTotalRays))
      : 0;

  const audit: LawHorizonClosureAudit = {
    checked: true,
    totalRays: heroTotalRays,
    missedRays: heroMissedRays,
    subHorizonVoidShare: heroVoidShare,
    oblique45TotalRays,
    oblique45MissedRays,
    oblique45VoidShare,
    roam360TotalRays,
    roam360MissedRays,
    roam360VoidShare,
    failingAzimuthsDeg,
    pass: heroMissedRays === 0 && oblique45MissedRays === 0 && roam360MissedRays === 0,
  };

  return { audit, faults };
}

/**
 * Audit all `.ts`/`.tsx` scene source files (`src/scenes/<id>/`) for camera-dependent geometry
 * subdivision or vertex Contact AO baking (`NO_CAMERA_DEPENDENT_SCENE_BAKING`).
 */
export function evaluateSceneSourceCameraInvariance(params: {
  readonly sceneDir?: string;
  readonly sceneSources?: readonly StyleSourceInput[];
}): {
  readonly audits: LawSceneSourceAudit[];
  readonly faults: Fault[];
} {
  const merged = new Map<string, string>();
  if (params.sceneDir) {
    for (const s of collectSceneBuilderSources(params.sceneDir)) {
      merged.set(s.filePath, s.sourceText);
    }
  }
  if (params.sceneSources) {
    for (const s of params.sceneSources) {
      merged.set(s.filePath, s.sourceText);
    }
  }

  const audits: LawSceneSourceAudit[] = [];
  const faults: Fault[] = [];

  for (const [filePath, sourceText] of Array.from(merged.entries()).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const scanRes = scanSceneSourceForCameraDependentBaking(sourceText, filePath);
    audits.push({
      filePath,
      cameraDependentBakeHits: scanRes.hits.length,
      pass: scanRes.pass,
    });
    if (!scanRes.pass) {
      faults.push(buildCameraDependentBakingFault(scanRes));
    }
  }

  return { audits, faults };
}
