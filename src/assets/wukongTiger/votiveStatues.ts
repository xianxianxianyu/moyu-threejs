import * as THREE from 'three';
import {
  buildLoftedTube,
  buildWeatheredBlock,
  clamp,
  fbm3,
  makeRoleMesh,
  mergeGeos,
  noise3,
  normalizeGeometry,
  rng,
  sculptDisplace,
  smoothstep,
  tagAsset,
  xform,
} from './util';

/** Sharp ridged rock fracture noise in [0, 1] for chiseled weathered temple sculpture (anti-clay!). */
function ridgedRock(x: number, y: number, z: number): number {
  return 1 - Math.abs(noise3(x, y, z));
}

/**
 * Build a single weathered, chiseled miniature seated votive Buddha/monk figurine
 * with distinct pose, broken/chipped stone facets, angular robe pleats, and ZERO chess-pawn smoothness!
 */
function buildChiseledVotiveFigurine(
  seedVal: number,
  variant: 'seated' | 'headless' | 'hunched' | 'brokenTorso',
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Chipped irregular stone lotus plinth
  const base = buildWeatheredBlock(0.54, 0.12, 0.48, seedVal * 3.1, 0.025);
  xform(base, [0, 0.06, 0]);
  parts.push(base);

  // Broad angular crossed lotus knees (sculpted from icosahedron with sharp chiseled facets)
  const legs = new THREE.IcosahedronGeometry(0.26, 2);
  sculptDisplace(legs, (v) => {
    v.x *= 1.38;
    v.y *= 0.56;
    v.z *= 0.96;
    if (v.y < 0) v.y *= 0.35;
    const pleat = Math.abs(Math.sin(v.x * 16 + seedVal)) * 0.022;
    const chip = (ridgedRock(v.x * 7 + seedVal, v.y * 7, v.z * 7) - 0.5) * 0.038;
    v.x += Math.sign(v.x) * chip * 0.5;
    v.y += pleat + chip * 0.5;
    v.z += chip * 0.6;
  });
  xform(legs, [0, 0.19, 0.02]);
  parts.push(normalizeGeometry(legs, seedVal + 0.05));

  // Chiseled draped monastic torso & broad hunched shoulders (faceted, non-cylindrical!)
  const torsoH = variant === 'brokenTorso' ? 0.24 : variant === 'hunched' ? 0.34 : 0.38;
  const torso = new THREE.IcosahedronGeometry(0.22, 2);
  sculptDisplace(torso, (v) => {
    const yn = clamp((v.y + 0.22) / 0.44, 0, 1);
    v.x *= THREE.MathUtils.lerp(1.18, 0.92, yn);
    v.y *= torsoH / 0.38;
    v.z *= THREE.MathUtils.lerp(0.95, 0.78, yn);
    // Diagonal chiseled monastic shawl folds
    const fold = Math.pow(Math.abs(Math.sin(v.x * 14 - v.y * 12 + seedVal)), 0.6) * 0.026;
    const chip = fbm3(v.x * 8 + seedVal, v.y * 8, v.z * 8, 2) * 0.032;
    v.x += Math.sign(v.x) * (fold + chip);
    v.z += (fold + chip) * 0.85;
    if (variant === 'brokenTorso' && yn > 0.65) {
      // Jagged diagonally sheared stone break
      v.y -= (v.x + 0.18) * 0.45 + ridgedRock(v.x * 10 + seedVal, 1, v.z * 10) * 0.06;
    }
  });
  xform(torso, [0, 0.37, variant === 'hunched' ? 0.03 : -0.01], [variant === 'hunched' ? 0.22 : 0, 0, 0]);
  parts.push(normalizeGeometry(torso, seedVal + 0.14));

  // Folded arms / hands clasped in lap or prayer mudra
  const arms = new THREE.IcosahedronGeometry(0.14, 1);
  sculptDisplace(arms, (v) => {
    v.x *= 1.55;
    v.y *= 0.62;
    v.z *= 0.72;
  });
  xform(arms, [0, 0.34, 0.14]);
  parts.push(normalizeGeometry(arms, seedVal + 0.22));

  if (variant === 'seated' || variant === 'hunched') {
    const head = new THREE.IcosahedronGeometry(0.105, 2);
    sculptDisplace(head, (v) => {
      v.y *= 1.24;
      v.z *= 1.05;
      const chip = fbm3(v.x * 12 + seedVal, v.y * 12, v.z * 12, 2) * 0.02;
      v.addScaledVector(v.clone().normalize(), chip);
    });
    xform(head, [0, variant === 'hunched' ? 0.56 : 0.61, variant === 'hunched' ? 0.08 : 0.01]);
    parts.push(normalizeGeometry(head, seedVal + 0.32));

    // Eroded ushnisha / monk hood crest
    const crest = new THREE.IcosahedronGeometry(0.052, 1);
    sculptDisplace(crest, (v) => {
      v.y *= 1.15;
    });
    xform(crest, [0, variant === 'hunched' ? 0.67 : 0.73, variant === 'hunched' ? 0.06 : 0.0]);
    parts.push(normalizeGeometry(crest, seedVal + 0.42));
  } else if (variant === 'headless') {
    // Jagged broken stone neck stump
    const stump = new THREE.IcosahedronGeometry(0.08, 1);
    sculptDisplace(stump, (v) => {
      v.y *= 0.6;
      if (v.y > 0) v.y += fbm3(v.x * 14 + seedVal, 2, v.z * 14, 2) * 0.04;
    });
    xform(stump, [0, 0.54, 0]);
    parts.push(normalizeGeometry(stump, seedVal + 0.35));
  }

  return mergeGeos(parts);
}

/**
 * Diversified row of weathered, chiseled miniature stone votive figurines perched along the lower wet
 * waterline stone ledge & upper parapet rim (matching `steam_1.jpg` & `blood_pool_4k.jpg`!).
 */
export function createWaterlineFigurines(): THREE.Group {
  const r = rng(808);
  const geos: THREE.BufferGeometry[] = [];

  const waterlineSpecs: Array<{
    x: number;
    y: number;
    z: number;
    scale: number;
    yaw: number;
    tilt: number;
    variant: 'seated' | 'headless' | 'hunched' | 'brokenTorso';
  }> = [
    { x: -6.22, y: 0.24, z: -5.28, scale: 0.88, yaw: 0.24, tilt: -0.06, variant: 'hunched' },
    { x: -5.18, y: 0.24, z: -5.22, scale: 1.14, yaw: -0.15, tilt: 0.04, variant: 'seated' },
    { x: -4.22, y: 0.24, z: -5.26, scale: 0.82, yaw: 0.12, tilt: -0.09, variant: 'brokenTorso' },
    { x: -3.32, y: 0.24, z: -5.22, scale: 1.24, yaw: -0.22, tilt: 0.05, variant: 'seated' },
    { x: -2.68, y: 0.24, z: -5.25, scale: 0.78, yaw: 0.32, tilt: -0.07, variant: 'headless' },
    { x: 2.82, y: 0.24, z: -5.24, scale: 1.06, yaw: -0.18, tilt: 0.06, variant: 'hunched' },
    { x: 3.74, y: 0.24, z: -5.28, scale: 1.18, yaw: 0.09, tilt: -0.04, variant: 'seated' },
    { x: 4.78, y: 0.24, z: -5.26, scale: 0.86, yaw: -0.26, tilt: 0.08, variant: 'brokenTorso' },
    { x: 5.88, y: 0.24, z: -5.3, scale: 0.98, yaw: 0.16, tilt: -0.05, variant: 'headless' },
    // Larger eroded seated shrine figures perched on the upper parapet shelf (visible left/right of stairs in steam_1.jpg!)
    { x: -5.45, y: 0.92, z: -5.88, scale: 1.44, yaw: 0.28, tilt: -0.03, variant: 'seated' },
    { x: -3.95, y: 0.92, z: -5.98, scale: 0.96, yaw: -0.22, tilt: 0.07, variant: 'headless' },
    { x: 4.35, y: 0.92, z: -6.02, scale: 1.28, yaw: -0.3, tilt: -0.04, variant: 'hunched' },
  ];

  waterlineSpecs.forEach((sp, i) => {
    const fig = buildChiseledVotiveFigurine(i * 2.17 + 0.7, sp.variant);
    xform(
      fig,
      [sp.x, sp.y, sp.z],
      [r.range(-0.05, 0.05), sp.yaw, sp.tilt],
      [sp.scale, sp.scale * r.range(0.92, 1.08), sp.scale],
    );
    geos.push(fig);
  });

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(geos), 'votiveStone', 'waterlineFigurinesMesh', '#5b4e40'));
  return tagAsset(group, 'waterlineFigurines', 'flush', [13.0, 0.8, 1.4]);
}

/**
 * Weathered Carved Stone Temple Guardian Tiger / Lion Statue (`createGuardianTigerStatue`)
 * ZERO rectangular cube primitives on the beast! Sculpted with:
 *   - Organic chiseled feline skull (`IcosahedronGeometry(detail=3)`) with overhanging furrowed brow,
 *     tapered roaring snout, recessed open jaws, carved nose bridge & swept feline ears
 *   - 14 overlapping carved stone spiral mane curls ringing the neck & cheekbones
 *   - Muscular arched spine, broad chest, crouched feline haunches, planted forelegs with carved paws,
 *     and curling carved stone tail atop a weathered tiered stone temple plinth
 */
export function createGuardianTigerStatue(id: string, facingYaw: number, seedBase = 1): THREE.Group {
  const plinthGeos: THREE.BufferGeometry[] = [];
  const beastGeos: THREE.BufferGeometry[] = [];

  // 1. Stepped carved temple plinth rising from submerged pool floor (`y = -0.35`) up to `y = 1.18`
  const baseSlab = buildWeatheredBlock(2.25, 0.72, 2.55, seedBase + 1.1, 0.035);
  xform(baseSlab, [0, 0.01, 0]);
  plinthGeos.push(baseSlab);

  const midDado = buildWeatheredBlock(1.85, 0.58, 2.1, seedBase + 2.3, 0.028);
  xform(midDado, [0, 0.65, 0]);
  plinthGeos.push(midDado);

  const topCornice = buildWeatheredBlock(2.14, 0.24, 2.38, seedBase + 3.7, 0.026);
  xform(topCornice, [0, 1.06, 0]);
  plinthGeos.push(topCornice);

  // 2. Sculpted Crouched Feline Haunches & Muscular Arched Torso (ZERO boxes!)
  const spineCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.42, -0.78),
    new THREE.Vector3(0, 1.66, -0.32),
    new THREE.Vector3(0, 1.98, 0.14),
    new THREE.Vector3(0, 2.26, 0.36),
  ]);
  beastGeos.push(
    normalizeGeometry(
      buildLoftedTube(
        spineCurve,
        (t) => {
          // Muscular crouched haunches -> tucked feline waist -> broad powerful chest & shoulders
          const haunch = 0.44 * Math.exp(-Math.pow((t - 0.12) / 0.24, 2));
          const chest = 0.52 * Math.exp(-Math.pow((t - 0.76) / 0.28, 2));
          return 0.28 + haunch * 0.45 + chest * 0.55;
        },
        16,
        20,
        { scaleX: 1.06, scaleY: 0.94, flutes: 5, fluteDepth: 0.07, wobble: 0.09, seed: seedBase + 4.1 },
      ),
      0.24,
    ),
  );

  // Broad carved chest musculature & shoulder blades
  const chestMass = new THREE.IcosahedronGeometry(0.48, 3);
  sculptDisplace(chestMass, (v) => {
    v.x *= 1.12;
    v.y *= 1.05;
    v.z *= 0.95;
    const ridge = (ridgedRock(v.x * 4.5 + seedBase, v.y * 4.5, v.z * 4.5) - 0.5) * 0.06;
    const fur = Math.sin(v.x * 16 + v.y * 10) * 0.018;
    v.addScaledVector(v.clone().normalize(), ridge + fur);
  });
  xform(chestMass, [0, 1.98, 0.24]);
  beastGeos.push(normalizeGeometry(chestMass, 0.31));

  // 3. Sculpted Organic Roaring Feline Skull & Jaw (Icosahedron detail 3 — 100% chiseled stone, ZERO cubes!)
  const skull = new THREE.IcosahedronGeometry(0.36, 3);
  sculptDisplace(skull, (v) => {
    // Organic rounded tiger cranium + flared cheekbones + tapered protruding snout (+Z)
    const isFront = smoothstep(-0.04, 0.28, v.z);
    const isTop = smoothstep(0.02, 0.26, v.y);
    const isBottom = smoothstep(-0.04, -0.26, v.y);

    // Narrow slightly into muzzle forward, flare wide across feline cheeks & brow
    const cheekFlare = 1.0 + 0.24 * Math.exp(-Math.pow((v.z - 0.04) / 0.16, 2)) * (1 - isTop * 0.5);
    const snoutNarrow = THREE.MathUtils.lerp(1.0, 0.62, isFront);
    v.x *= cheekFlare * snoutNarrow;
    v.y *= 0.94;
    v.z *= 1.24;

    // Protruding tapered feline muzzle & nose bridge
    const muzzleMask = smoothstep(0.08, 0.36, v.z) * (1 - smoothstep(0.14, 0.3, Math.abs(v.x)));
    v.z += muzzleMask * 0.18;

    // Heavy furrowed stone brow ridges above deep-set orbital sockets
    const brow = Math.exp(-Math.pow((v.y - 0.13) / 0.07, 2)) * smoothstep(0.04, 0.3, v.z);
    v.z += brow * 0.095;
    v.y += brow * 0.04;
    const eyeSocket = Math.exp(-Math.pow((Math.abs(v.x) - 0.14) / 0.075, 2))
      * Math.exp(-Math.pow((v.y - 0.05) / 0.065, 2))
      * smoothstep(0.06, 0.25, v.z);
    v.z -= eyeSocket * 0.11;

    // Deeply carved roaring open mouth cleft separating upper muzzle & lower roaring jaw
    const mouthCleft = Math.exp(-Math.pow((v.y + 0.09) / 0.055, 2))
      * smoothstep(0.14, 0.38, v.z)
      * (1 - smoothstep(0.14, 0.24, Math.abs(v.x)));
    v.z -= mouthCleft * 0.19;
    // Lower jaw chin projection
    v.y -= isBottom * isFront * 0.06;

    // High-frequency chiseled weathered stone facets
    const chip = (ridgedRock(v.x * 7.5 + seedBase, v.y * 7.5, v.z * 7.5) - 0.5) * 0.042;
    v.addScaledVector(v.clone().normalize(), chip);
  });
  xform(skull, [0, 2.42, 0.46], [0.16, 0, 0]);
  beastGeos.push(normalizeGeometry(skull, 0.44));

  // 4. Ring of 14 Carved Stone Temple Mane Curls & Cheek Ruff Bosses (iconic Chinese Guardian Lion/Tiger!)
  const maneCount = 14;
  for (let i = 0; i < maneCount; i++) {
    const t = i / maneCount;
    const ang = t * Math.PI * 2;
    // Denser, heavier curls around cheeks, throat & crown
    const rx = 0.38 + 0.06 * Math.abs(Math.cos(ang));
    const ry = 0.36 + 0.05 * Math.sin(ang);
    const mx = Math.cos(ang) * rx;
    const my = 2.34 + Math.sin(ang) * ry;
    const mz = 0.26 - 0.09 * Math.sin(ang);
    const curl = new THREE.IcosahedronGeometry(0.145, 2);
    sculptDisplace(curl, (v) => {
      v.x *= 1.1;
      v.y *= 1.05;
      v.z *= 1.25;
      // Spiral stone mane boss ridge
      const spiral = Math.sin(Math.atan2(v.y, v.x) * 3 + v.z * 14) * 0.022;
      v.addScaledVector(v.clone().normalize(), spiral);
    });
    xform(curl, [mx, my, mz], [0.25, Math.cos(ang) * 0.4, ang]);
    beastGeos.push(normalizeGeometry(curl, (i * 0.13 + seedBase) % 1));
  }

  // Secondary lower mane cape draping down the shoulders & nape
  for (let i = 0; i < 7; i++) {
    const ang = -Math.PI * 0.2 + (i / 6) * Math.PI * 1.4;
    const tuft = new THREE.IcosahedronGeometry(0.16, 1);
    sculptDisplace(tuft, (v) => {
      v.y *= 1.35;
      v.z *= 1.1;
    });
    xform(tuft, [Math.cos(ang) * 0.44, 2.08 + Math.sin(ang) * 0.18, 0.08 - Math.sin(ang) * 0.16]);
    beastGeos.push(normalizeGeometry(tuft, (i * 0.19) % 1));
  }

  // 5. Rounded-Triangular Swept Feline Ears (sculpted, never sharp raw cones)
  for (const side of [-1, 1] as const) {
    const ear = new THREE.IcosahedronGeometry(0.11, 2);
    sculptDisplace(ear, (v) => {
      v.x *= 0.72;
      v.y *= 1.45;
      v.z *= 0.65;
      if (v.y > 0) v.x *= 1 - v.y * 2.2;
    });
    xform(ear, [side * 0.24, 2.74, 0.36], [-0.42, side * 0.25, -side * 0.28]);
    beastGeos.push(normalizeGeometry(ear, 0.52));

    // Muscular forelegs planted firmly on front plinth cornice + sculpted clawed stone paws!
    const foreLeg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.38, 1.98, 0.24),
      new THREE.Vector3(side * 0.44, 1.62, 0.5),
      new THREE.Vector3(side * 0.39, 1.24, 0.66),
    ]);
    beastGeos.push(
      normalizeGeometry(
        buildLoftedTube(foreLeg, (t) => 0.2 - 0.045 * t, 12, 14, {
          flutes: 3,
          fluteDepth: 0.08,
          wobble: 0.08,
          seed: seedBase + 10 + side,
        }),
        0.55,
      ),
    );

    const paw = new THREE.IcosahedronGeometry(0.18, 2);
    sculptDisplace(paw, (v) => {
      v.x *= 1.12;
      v.y *= 0.56;
      v.z *= 1.38;
      // 3 carved toe knuckles along front of paw
      if (v.z > 0.05) v.z += Math.cos(v.x * 26) * 0.032;
    });
    xform(paw, [side * 0.39, 1.23, 0.78]);
    beastGeos.push(normalizeGeometry(paw, 0.6));

    // Crouched muscular hind haunches & rear paw
    const hindLeg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.44, 1.66, -0.45),
      new THREE.Vector3(side * 0.5, 1.4, -0.7),
      new THREE.Vector3(side * 0.42, 1.23, -0.34),
    ]);
    beastGeos.push(
      normalizeGeometry(
        buildLoftedTube(hindLeg, (t) => 0.24 - 0.06 * t, 10, 12, {
          wobble: 0.08,
          seed: seedBase + 15 + side,
        }),
        0.66,
      ),
    );
  }

  // Sweeping carved stone tiger tail curling up behind haunches
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.48, -0.82),
    new THREE.Vector3(0.3, 1.84, -1.0),
    new THREE.Vector3(0.24, 2.32, -0.78),
  ]);
  beastGeos.push(
    normalizeGeometry(
      buildLoftedTube(tailCurve, (t) => 0.11 * (1 - 0.35 * t), 8, 12, { wobble: 0.09, seed: seedBase + 22 }),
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
 * stratified sandstone outcrop — chiseled angular rock drapery matching `steam_1.jpg`!
 */
export function createCliffBodhisattva(): THREE.Group {
  const stoneGeos: THREE.BufferGeometry[] = [];
  const plinthGeos: THREE.BufferGeometry[] = [];

  const pedBase = buildWeatheredBlock(2.2, 0.72, 2.0, 71.1, 0.055);
  xform(pedBase, [0, 0.36, 0]);
  plinthGeos.push(pedBase);

  const lotusDrum = new THREE.CylinderGeometry(0.76, 0.96, 0.48, 18, 4);
  sculptDisplace(lotusDrum, (v) => {
    const ang = Math.atan2(v.z, v.x);
    const petal = Math.pow(Math.abs(Math.sin(ang * 8)), 0.65) * 0.08;
    v.x += Math.cos(ang) * petal;
    v.z += Math.sin(ang) * petal;
  });
  xform(lotusDrum, [0, 0.94, 0]);
  plinthGeos.push(normalizeGeometry(lotusDrum, 0.3));

  // Tall chiseled monolithic draped standing Bodhisattva (`y = 1.15..4.55 m`) with sharp faceted pleats
  const figure = new THREE.CylinderGeometry(0.42, 0.88, 3.45, 32, 24);
  sculptDisplace(figure, (v) => {
    const t = smoothstep(-1.72, 1.72, v.y);
    const ang = Math.atan2(v.z, v.x);
    const waist = 1.0 - 0.18 * Math.exp(-Math.pow((t - 0.58) / 0.18, 2));
    const shoulder = 1.0 + 0.36 * Math.exp(-Math.pow((t - 0.84) / 0.12, 2));
    const neckTaper = 1.0 - 0.45 * smoothstep(0.9, 1.0, t);
    const prof = waist * shoulder * neckTaper;

    // Sharp chiseled vertical & diagonal cloak ridges (anti-clay!)
    const pleats = (Math.pow(Math.abs(Math.sin(ang * 10 + t * 2.2)), 0.55) - 0.5) * 0.14 * (1 - 0.25 * t)
      + (ridgedRock(v.x * 2.8, v.y * 2.2, v.z * 2.8) - 0.5) * 0.095;

    v.x = v.x * 1.18 * prof + Math.cos(ang) * pleats + 0.06 * Math.sin(t * Math.PI);
    v.z = v.z * 0.82 * prof + Math.sin(ang) * pleats;
  });
  xform(figure, [0, 2.86, 0]);
  stoneGeos.push(normalizeGeometry(figure, 0.42));

  // Chiseled hanging robe sleeves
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
          flutes: 4,
          fluteDepth: 0.16,
          wobble: 0.08,
          seed: 75 + side,
        }),
        0.65,
      ),
    );
  }

  // Chiseled Bodhisattva head & ornate weathered lotus crown
  const head = new THREE.IcosahedronGeometry(0.24, 2);
  sculptDisplace(head, (v) => {
    v.y *= 1.25;
    v.z *= 1.06;
    v.addScaledVector(v.clone().normalize(), (ridgedRock(v.x * 9, v.y * 9, v.z * 9) - 0.5) * 0.03);
  });
  xform(head, [0, 4.86, 0.05]);
  stoneGeos.push(normalizeGeometry(head, 0.76));

  const crown = new THREE.IcosahedronGeometry(0.18, 1);
  sculptDisplace(crown, (v) => {
    v.y *= 1.65;
    if (v.y > 0) {
      v.x *= 0.65;
      v.z *= 0.65;
    }
  });
  xform(crown, [0, 5.24, 0.03]);
  stoneGeos.push(normalizeGeometry(crown, 0.82));

  // Eroded cliff stele back-slab
  const stele = buildWeatheredBlock(1.52, 3.65, 0.26, 79.4, 0.065);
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
