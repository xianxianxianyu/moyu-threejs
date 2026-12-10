import * as THREE from 'three';
import {
  buildLoftedTube,
  buildWeatheredBlock,
  fbm3,
  makeRoleMesh,
  mergeGeos,
  normalizeGeometry,
  rng,
  sculptDisplace,
  smoothstep,
  tagAsset,
  xform,
} from './util';

/** Build a single miniature weathered seated votive Buddha/monk figurine (`h ~ 0.62 m`). */
function buildSingleVotiveFigurine(seedVal: number, headless = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Stepped miniature lotus base
  const base = new THREE.CylinderGeometry(0.24, 0.28, 0.1, 10);
  xform(base, [0, 0.05, 0]);
  parts.push(normalizeGeometry(base, seedVal));

  // Crossed lotus knees
  const legs = new THREE.SphereGeometry(0.24, 12, 8);
  sculptDisplace(legs, (v) => {
    v.x *= 1.28;
    v.y *= 0.52;
    v.z *= 0.92;
    if (v.y < 0) v.y *= 0.4;
    v.addScaledVector(v.clone().normalize(), 0.015 * fbm3(v.x * 6 + seedVal, v.y * 6, v.z * 6, 2));
  });
  xform(legs, [0, 0.15, 0]);
  parts.push(normalizeGeometry(legs, seedVal + 0.05));

  // Draped monastic torso & shoulders (tapered conical-sculpted form)
  const torso = new THREE.CylinderGeometry(0.13, 0.22, 0.34, 12, 5);
  sculptDisplace(torso, (v) => {
    const fold = Math.sin(Math.atan2(v.z, v.x) * 6 + v.y * 9) * 0.016;
    v.x += fold;
    v.z += fold;
  });
  xform(torso, [0, 0.34, -0.01]);
  parts.push(normalizeGeometry(torso, seedVal + 0.1));

  if (!headless) {
    const head = new THREE.SphereGeometry(0.095, 10, 8);
    sculptDisplace(head, (v) => {
      v.y *= 1.22;
      v.addScaledVector(v.clone().normalize(), 0.008 * fbm3(v.x * 10 + seedVal, v.y * 10, v.z * 10, 2));
    });
    xform(head, [0, 0.57, 0.01]);
    parts.push(normalizeGeometry(head, seedVal + 0.3));

    const ushnisha = new THREE.SphereGeometry(0.042, 8, 6);
    xform(ushnisha, [0, 0.68, 0.0]);
    parts.push(normalizeGeometry(ushnisha, seedVal + 0.4));
  }

  return mergeGeos(parts);
}

/**
 * Row of miniature weathered stone seated votive Buddha figurines perched along the lower wet
 * waterline stone ledge & upper parapet rim (matching `steam_1.jpg` & `blood_pool_4k.jpg`!).
 */
export function createWaterlineFigurines(): THREE.Group {
  const r = rng(808);
  const geos: THREE.BufferGeometry[] = [];

  const waterlineSpecs: Array<{ x: number; y: number; z: number; scale: number; yaw: number; headless?: boolean }> = [
    { x: -6.15, y: 0.24, z: -5.26, scale: 0.92, yaw: 0.14 },
    { x: -5.15, y: 0.24, z: -5.22, scale: 1.05, yaw: -0.08 },
    { x: -4.25, y: 0.24, z: -5.25, scale: 0.88, yaw: 0.06, headless: true },
    { x: -3.35, y: 0.24, z: -5.22, scale: 1.15, yaw: -0.12 },
    { x: -2.72, y: 0.24, z: -5.24, scale: 0.84, yaw: 0.18 },
    { x: 2.85, y: 0.24, z: -5.24, scale: 0.98, yaw: -0.14 },
    { x: 3.72, y: 0.24, z: -5.28, scale: 1.08, yaw: 0.05 },
    { x: 4.75, y: 0.24, z: -5.26, scale: 0.9, yaw: -0.1, headless: true },
    { x: 5.85, y: 0.24, z: -5.3, scale: 1.02, yaw: 0.12 },
    // Larger weathered seated figure perched on the upper parapet shelf (visible left of stairs in steam_1.jpg!)
    { x: -5.45, y: 0.92, z: -5.88, scale: 1.38, yaw: 0.22 },
    { x: -3.95, y: 0.92, z: -5.98, scale: 0.95, yaw: -0.16, headless: true },
    { x: 4.35, y: 0.92, z: -6.02, scale: 1.25, yaw: -0.24 },
  ];

  waterlineSpecs.forEach((sp, i) => {
    const fig = buildSingleVotiveFigurine(i * 1.73 + 0.4, Boolean(sp.headless));
    xform(fig, [sp.x, sp.y, sp.z], [r.range(-0.04, 0.04), sp.yaw, r.range(-0.05, 0.05)], [sp.scale, sp.scale, sp.scale]);
    geos.push(fig);
  });

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(geos), 'votiveStone', 'waterlineFigurinesMesh', '#5b4e40'));
  return tagAsset(group, 'waterlineFigurines', 'flush', [13.0, 0.8, 1.4]);
}

/**
 * Fierce Carved Stone Guardian Tiger / Lion Statue on a stepped weathered temple plinth
 * (matches the angular chiseled roaring tiger/lion statue on the left pool edge in `steam_1.jpg`!).
 */
export function createGuardianTigerStatue(id: string, facingYaw: number, seedBase = 1): THREE.Group {
  const plinthGeos: THREE.BufferGeometry[] = [];
  const beastGeos: THREE.BufferGeometry[] = [];

  // Stepped carved temple plinth rising from submerged pool floor (`y = -0.35`) up to `y = 1.18`
  const baseSlab = buildWeatheredBlock(2.25, 0.72, 2.55, seedBase + 1.1, 0.03);
  xform(baseSlab, [0, 0.01, 0]);
  plinthGeos.push(baseSlab);

  const midDado = buildWeatheredBlock(1.85, 0.58, 2.1, seedBase + 2.3, 0.025);
  xform(midDado, [0, 0.65, 0]);
  plinthGeos.push(midDado);

  const topCornice = buildWeatheredBlock(2.12, 0.24, 2.36, seedBase + 3.7, 0.022);
  xform(topCornice, [0, 1.06, 0]);
  plinthGeos.push(topCornice);

  // Muscular arched feline spine & torso lofted from crouched haunches up to broad roaring shoulders!
  const spineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.38, -0.78),
    new THREE.Vector3(0, 1.68, -0.35),
    new THREE.Vector3(0, 2.02, 0.12),
    new THREE.Vector3(0, 2.36, 0.42),
  ]);
  beastGeos.push(
    normalizeGeometry(
      buildLoftedTube(
        spineCurve,
        (t) => (t < 0.4 ? 0.44 + 0.14 * t : 0.54 - 0.16 * (t - 0.4)),
        14,
        18,
        { scaleX: 1.05, scaleY: 0.92, flutes: 4, fluteDepth: 0.08, wobble: 0.07, seed: seedBase + 4.1 },
      ),
      0.24,
    ),
  );

  // Carved angular roaring tiger/lion head with chiseled brow, snout, open jaws & swept-back mane crest
  const skull = buildWeatheredBlock(0.58, 0.52, 0.68, seedBase + 6.2, 0.055);
  sculptDisplace(skull, (v) => {
    // Taper forward into roaring feline snout & flare back into carved mane ruff
    if (v.z > 0.05) {
      v.x *= 0.72;
      v.y *= 0.85;
      v.z += 0.18;
    } else {
      v.x *= 1.24;
      v.y *= 1.18;
    }
    // Carved brow ridge & roaring mouth cleft
    if (v.z > 0.25 && Math.abs(v.y + 0.06) < 0.08) v.z -= 0.14;
  });
  xform(skull, [0, 2.48, 0.56], [0.22, 0, 0]);
  beastGeos.push(skull);

  // Swept-back angular stone ears / mane horns
  for (const side of [-1, 1] as const) {
    const ear = new THREE.ConeGeometry(0.11, 0.28, 6);
    xform(ear, [side * 0.24, 2.74, 0.42], [-0.45, 0, -side * 0.28]);
    beastGeos.push(normalizeGeometry(ear, 0.48));

    // Muscular forelegs planted firmly on front plinth cornice
    const foreLeg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.36, 1.98, 0.22),
      new THREE.Vector3(side * 0.42, 1.62, 0.48),
      new THREE.Vector3(side * 0.38, 1.22, 0.66),
    ]);
    beastGeos.push(
      normalizeGeometry(
        buildLoftedTube(foreLeg, (t) => 0.18 - 0.04 * t, 10, 12, { wobble: 0.07, seed: seedBase + 10 + side }),
        0.55,
      ),
    );

    // Crouched muscular hind haunches
    const hindLeg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.42, 1.66, -0.45),
      new THREE.Vector3(side * 0.48, 1.4, -0.68),
      new THREE.Vector3(side * 0.4, 1.22, -0.35),
    ]);
    beastGeos.push(
      normalizeGeometry(
        buildLoftedTube(hindLeg, (t) => 0.22 - 0.05 * t, 10, 10, { wobble: 0.07, seed: seedBase + 15 + side }),
        0.62,
      ),
    );
  }

  // Sweeping carved stone tiger tail curling up behind haunches
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.48, -0.82),
    new THREE.Vector3(0.28, 1.82, -0.98),
    new THREE.Vector3(0.22, 2.28, -0.78),
  ]);
  beastGeos.push(
    normalizeGeometry(
      buildLoftedTube(tailCurve, (t) => 0.1 * (1 - 0.35 * t), 8, 12, { wobble: 0.08, seed: seedBase + 22 }),
      0.8,
    ),
  );

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(plinthGeos), 'templeAshlar', `${id}Plinth`, '#625445'));
  group.add(makeRoleMesh(mergeGeos(beastGeos), 'votiveStone', `${id}Beast`, '#5b4e40'));
  group.rotation.y = facingYaw;
  return tagAsset(group, id, 'rooted', [2.2, 2.75, 2.6]);
}

/**
 * Tall weathered Standing Bodhisattva Cliff Statue (`h ~ 5.4 m`) perched on the upper-right
 * stratified sandstone outcrop — slender draped monolithic cliff sculpture matching `steam_1.jpg`!
 */
export function createCliffBodhisattva(): THREE.Group {
  const stoneGeos: THREE.BufferGeometry[] = [];
  const plinthGeos: THREE.BufferGeometry[] = [];

  // Rugged weathered stepped stone pedestal (`y = 0..1.15 m` local)
  const pedBase = buildWeatheredBlock(2.2, 0.72, 2.0, 71.1, 0.045);
  xform(pedBase, [0, 0.36, 0]);
  plinthGeos.push(pedBase);

  const lotusDrum = new THREE.CylinderGeometry(0.76, 0.96, 0.48, 18, 4);
  sculptDisplace(lotusDrum, (v) => {
    const ang = Math.atan2(v.z, v.x);
    const petal = Math.abs(Math.sin(ang * 8)) * 0.065;
    v.x += Math.cos(ang) * petal;
    v.z += Math.sin(ang) * petal;
  });
  xform(lotusDrum, [0, 0.94, 0]);
  plinthGeos.push(normalizeGeometry(lotusDrum, 0.3));

  // Tall graceful monolithic draped standing figure (`y = 1.15..4.55 m`) — cohesive sloped shoulders + fluted robe!
  const figure = new THREE.CylinderGeometry(0.42, 0.88, 3.45, 28, 22);
  sculptDisplace(figure, (v) => {
    const t = smoothstep(-1.72, 1.72, v.y); // 0 bottom hem -> 1 shoulders/neck
    const ang = Math.atan2(v.z, v.x);
    // Graceful narrow waist -> flared draped cloak -> broad sloped shoulders -> narrow neck
    const waist = 1.0 - 0.18 * Math.exp(-Math.pow((t - 0.58) / 0.18, 2));
    const shoulder = 1.0 + 0.36 * Math.exp(-Math.pow((t - 0.84) / 0.12, 2));
    const neckTaper = 1.0 - 0.45 * smoothstep(0.9, 1.0, t);
    const prof = waist * shoulder * neckTaper;

    // Deep vertical & diagonal carved stone cloak pleats
    const pleats = Math.sin(ang * 12 + t * 1.8) * (0.065 * (1 - 0.3 * t))
      + Math.sin(ang * 5 - t * 3.2) * 0.045;
    const erode = fbm3(v.x * 2.1, v.y * 1.5, v.z * 2.1, 3) * 0.055;

    v.x = v.x * 1.18 * prof + Math.cos(ang) * (pleats + erode) + 0.07 * Math.sin(t * Math.PI);
    v.z = v.z * 0.82 * prof + Math.sin(ang) * (pleats + erode);
  });
  xform(figure, [0, 2.86, 0]);
  stoneGeos.push(normalizeGeometry(figure, 0.42));

  // Flowing carved side robe sleeves draping from elbows
  for (const side of [-1, 1] as const) {
    const sleeve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.56, 4.15, 0.08),
      new THREE.Vector3(side * 0.74, 3.15, 0.14),
      new THREE.Vector3(side * 0.68, 2.05, 0.04),
      new THREE.Vector3(side * 0.66, 1.25, -0.05),
    ]);
    stoneGeos.push(
      normalizeGeometry(
        buildLoftedTube(sleeve, (t) => 0.16 + 0.06 * Math.sin(t * Math.PI), 10, 14, {
          scaleX: 0.78,
          scaleY: 1.25,
          flutes: 3,
          fluteDepth: 0.12,
          wobble: 0.06,
          seed: 75 + side,
        }),
        0.65,
      ),
    );
  }

  // Serene chiseled stone head & weathered Bodhisattva topknot crown (`y = 4.65..5.4 m`)
  const head = new THREE.SphereGeometry(0.24, 14, 12);
  sculptDisplace(head, (v) => {
    v.y *= 1.25;
    v.z *= 1.06;
    v.addScaledVector(v.clone().normalize(), 0.015 * fbm3(v.x * 8, v.y * 8, v.z * 8, 2));
  });
  xform(head, [0, 4.86, 0.05]);
  stoneGeos.push(normalizeGeometry(head, 0.76));

  const crown = new THREE.ConeGeometry(0.19, 0.46, 10);
  xform(crown, [0, 5.24, 0.03]);
  stoneGeos.push(normalizeGeometry(crown, 0.82));

  // Weathered carved cliff stele / mandorla back-slab behind statue
  const stele = buildWeatheredBlock(1.48, 3.6, 0.24, 79.4, 0.05);
  sculptDisplace(stele, (v) => {
    const yn = smoothstep(0.0, 1.8, v.y);
    v.x *= 1.0 - 0.48 * yn * yn;
  });
  xform(stele, [0, 3.45, -0.44]);
  stoneGeos.push(stele);

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(plinthGeos), 'templeAshlar', 'cliffBodhisattvaPlinth', '#625445'));
  group.add(makeRoleMesh(mergeGeos(stoneGeos), 'votiveStone', 'cliffBodhisattvaStatue', '#6c5d4e'));
  return tagAsset(group, 'cliffBodhisattva', 'flush', [2.2, 5.4, 2.0]);
}
