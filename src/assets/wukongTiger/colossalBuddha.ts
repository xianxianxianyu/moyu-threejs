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
  sculptDisplace,
  smoothstep,
  tagAsset,
  xform,
} from './util';

export interface ColossalBuddhaBuild {
  buddhaGroup: THREE.Group;
  stairGroup: THREE.Group;
  parapetGroup: THREE.Group;
  altarAnchor: THREE.Vector3;
  stairTops: number[];
}

/** Sharp ridged chiseled stone fracture noise in [0, 1] (eliminates smooth clay-dough look). */
function ridged(x: number, y: number, z: number): number {
  return 1 - Math.abs(noise3(x, y, z));
}

/**
 * Hero Centerpiece of Scene 008 (`008-wukong-tiger-blood-pool`) — Anti-Clay Sculpt Upgrade:
 * Monumental weathered headless seated stone Buddha matching `steam_1.jpg` & `blood_pool_4k.jpg`:
 *   - Broad, heavily chiseled folded sandstone robe pleats (multi-layered sharp terraced drapery
 *     ridges + carved Buddhist mala/necklace beads + recessed broken-neck collar + fractured stone cuts)
 *   - Multi-part carved sandstone seated meditation Bodhisattva shrine relief on a stepped lotus
 *     altar pedestal with ribbed carved stone mandorla & warm flickering sacrificial glow (ZERO bowling-pin cylinder!)
 *   - Steep 21-step gap-free chipped ashlar central stairway with heavy stepped balustrade cheek walls
 */
export function createColossalBuddhaComplex(): ColossalBuddhaBuild {
  const buddhaGeos: THREE.BufferGeometry[] = [];
  const carvedReliefGeos: THREE.BufferGeometry[] = [];
  const altarGoldGeos: THREE.BufferGeometry[] = [];
  const bronzeGeos: THREE.BufferGeometry[] = [];

  // =========================================================================
  // 1. MONOLITHIC CHISELED PYRAMIDAL SEATED BUDDHA MASS (Sharp terraced folds, ZERO smooth dough!)
  // =========================================================================
  {
    const segU = 84;
    const segV = 54;
    const monolith = new THREE.CylinderGeometry(1, 1, 9.8, segU, segV, false);
    sculptDisplace(monolith, (v) => {
      const yn = clamp((v.y + 4.9) / 9.8, 0, 1);
      const ang = Math.atan2(v.x, v.z);
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      // Monumental broad pyramidal lotus-seat profile tapering cleanly to sloped broad shoulders
      let rx: number;
      if (yn < 0.36) {
        const t = yn / 0.36;
        rx = THREE.MathUtils.lerp(7.35, 6.35, t * t) + 0.55 * Math.sin(t * Math.PI);
      } else if (yn < 0.80) {
        const t = (yn - 0.36) / 0.44;
        rx = THREE.MathUtils.lerp(6.35, 4.35, Math.pow(t, 0.92));
      } else {
        const t = (yn - 0.80) / 0.20;
        rx = THREE.MathUtils.lerp(4.35, 2.05, Math.pow(t, 1.1));
      }

      let rzFront = THREE.MathUtils.lerp(4.35, 2.45, smoothstep(0.05, 0.78, yn));
      rzFront *= 1.0 - 0.34 * smoothstep(0.82, 1.0, yn);
      const rzBack = THREE.MathUtils.lerp(3.65, 2.15, smoothstep(0.1, 0.95, yn));
      const rz = cosA >= 0 ? rzFront : rzBack;

      let x = sinA * rx;
      let z = cosA * rz;
      let y = yn * 9.8 + 0.82;

      // Project two massive crossed knee buttresses forward toward the blood pool
      const kneeMask = Math.exp(-Math.pow((Math.abs(ang) - 0.94) / 0.46, 2)) * (1.0 - smoothstep(0.28, 0.54, yn));
      z += kneeMask * 1.48;
      y += kneeMask * 0.46;

      // Carve deep crisp central stair channel & deep architectural chest altar cavern
      const frontCenter = Math.exp(-Math.pow(ang / 0.29, 2)) * smoothstep(0.32, 0.82, cosA);
      const stairCut = frontCenter * (1.0 - smoothstep(0.32, 0.45, yn));
      const altarCut = frontCenter * smoothstep(0.38, 0.46, yn) * (1.0 - smoothstep(0.76, 0.86, yn));
      z -= stairCut * 2.2;
      z -= altarCut * 2.65;

      // CRISP TERRACED CHISELED DRAPERY PLEATS (sharp asymmetric sawtooth/ridged folds, NOT round sine waves!)
      const p1 = Math.abs(x) * 1.38 - y * 1.15 + z * 0.52;
      const saw1 = p1 - Math.floor(p1);
      // Sharp upper lip + steep carved undercut shadow crease!
      const terracedPleat1 = (smoothstep(0.0, 0.22, saw1) * (1 - smoothstep(0.72, 0.98, saw1)) - 0.42) * 0.34;
      const p2 = Math.abs(x) * 2.6 + y * 1.65;
      const ridgePleat2 = (Math.pow(Math.abs(Math.sin(p2 * 1.9)), 0.48) - 0.5) * 0.16;

      // Weathered horizontal geological sandstone fractures & angular chisel spall cuts
      const fracture = (ridged(x * 0.65, y * 1.15, z * 0.65) - 0.5) * 0.28;
      const strataCut = (Math.sin(y * 2.6 + fbm3(x * 0.35, y * 0.4, z * 0.35, 2) * 2.1) > 0.55 ? -0.11 : 0.04);
      const rockChip = fbm3(x * 1.15, y * 1.25, z * 1.15, 3) * 0.18;

      const delta = (terracedPleat1 + ridgePleat2) * (1 - altarCut * 0.88) * smoothstep(0.05, 0.18, yn)
        + fracture + strataCut + rockChip;

      const radScale = 1.0 + delta / Math.max(2.0, rx);
      x *= radScale;
      z *= radScale;

      // Recessed jagged broken-neck collar & fractured stone cliff-break at crown (`yn > 0.89`)
      if (yn > 0.89) {
        const rimT = smoothstep(0.89, 1.0, yn);
        const jag = 0.52 * Math.sin(ang * 3.0 + 0.5)
          + 0.34 * Math.cos(ang * 5.0 - 0.9)
          + 0.45 * (ridged(x * 0.9, y * 1.1, z * 0.9) - 0.45);
        y += jag * rimT;
        const rTop = Math.hypot(x, z);
        if (rTop < 1.85) {
          // Deep stepped broken hollow neck socket
          y -= (1.85 - rTop) * 0.72 * rimT;
        }
      }

      v.set(x, y, z);
    });
    buddhaGeos.push(normalizeGeometry(monolith, 0.22));
  }

  // =========================================================================
  // 2. MULTI-LAYERED SHARP CHISELED ROBE PLEATS, CARVED NECKLACE BEADS & BROKEN NECK RIM
  // =========================================================================
  for (const side of [-1, 1] as const) {
    // 6 layered, flattened, sharp-creased chiseled stone robe drapery tiers cascading over shoulders & knees
    // (Replaces the 2 smooth doughy arches with crisp stepped Yungang-grotto stone cloth folds!)
    for (let tier = 0; tier < 6; tier++) {
      const s = tier / 5;
      const foldCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * (1.72 + s * 1.55), 9.45 - s * 0.85, 0.52 - s * 0.22),
        new THREE.Vector3(side * (2.45 + s * 1.95), 7.45 - s * 0.65, 1.62 - s * 0.25),
        new THREE.Vector3(side * (2.88 + s * 2.15), 5.15 - s * 0.48, 2.28 - s * 0.22),
        new THREE.Vector3(side * (3.65 + s * 2.1), 3.15 - s * 0.28, 3.15 - s * 0.48),
        new THREE.Vector3(side * (4.15 + s * 2.0), 1.35, 3.65 - s * 0.75),
      ]);
      const geo = buildLoftedTube(
        foldCurve,
        (t) => (0.28 + 0.14 * Math.sin(t * Math.PI)) * (1.05 - 0.18 * s),
        8, // 8-sided chiseled angular cross-section for sharp carved cloth-ridge highlights!
        22,
        {
          scaleX: 1.75,
          scaleY: 0.42, // Flat-chiseled stepped drapery blade, NEVER a round sausage!
          flutes: 3,
          fluteDepth: 0.22,
          wobble: 0.08,
          seed: 14.2 + tier * 3.7 + side,
        },
      );
      // Add subtle angular chisel fractures along the robe rib
      sculptDisplace(geo, (v) => {
        const chip = (ridged(v.x * 2.1, v.y * 2.1, v.z * 2.1) - 0.5) * 0.08;
        v.x += chip * 0.7;
        v.y += chip * 0.5;
        v.z += chip * 0.7;
      });
      buddhaGeos.push(normalizeGeometry(geo, (0.12 + tier * 0.14) % 1));
    }

    // Angular stepped carved lap / folded knee hem ledges wrapping horizontally into central stairway
    for (let k = 0; k < 2; k++) {
      const kneeFold = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 5.8, 1.55 + k * 0.72, 0.75 + k * 0.15),
        new THREE.Vector3(side * 4.3, 1.9 + k * 0.76, 2.75 - k * 0.12),
        new THREE.Vector3(side * 2.45, 1.72 + k * 0.65, 3.05 - k * 0.18),
        new THREE.Vector3(side * 1.45, 1.48 + k * 0.55, 2.25 - k * 0.15),
      ]);
      const g = buildLoftedTube(
        kneeFold,
        (t) => (0.46 - k * 0.1) + 0.14 * Math.sin(t * Math.PI),
        8,
        18,
        { scaleX: 1.35, scaleY: 0.56, flutes: 3, fluteDepth: 0.18, wobble: 0.07, seed: 52 + k * 7 + side },
      );
      buddhaGeos.push(normalizeGeometry(g, 0.52 + k * 0.15));
    }
  }

  // Carved Stone Buddhist Mala / Necklace Beads draping heavily across upper chest & collar rim!
  {
    const beadCount = 15;
    for (let i = 0; i < beadCount; i++) {
      const u = (i / (beadCount - 1)) * 2 - 1; // -1..+1 across chest collar
      const bx = u * 2.75;
      const by = 8.95 - (1 - u * u) * 0.42;
      const bz = 1.42 + (1 - u * u) * 0.48;
      const bead = new THREE.IcosahedronGeometry(0.24 - Math.abs(u) * 0.04, 1);
      sculptDisplace(bead, (v) => {
        v.x *= 1.05;
        v.y *= 0.92;
        v.z *= 0.82;
        v.addScaledVector(v.clone().normalize(), fbm3(v.x * 6 + i, v.y * 6, v.z * 6, 2) * 0.03);
      });
      xform(bead, [bx, by, bz]);
      buddhaGeos.push(normalizeGeometry(bead, (i * 0.07) % 1));
    }

    // Broken carved collar stone fragments & fractured rim slabs around headless neck opening
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2 + 0.25;
      const slab = buildWeatheredBlock(0.95, 0.65 + (s % 3) * 0.22, 0.72, 91 + s * 2.3, 0.075);
      xform(slab, [Math.cos(ang) * 1.95, 10.15 + (s % 2) * 0.18, Math.sin(ang) * 1.55 - 0.15], [0.12 * Math.sin(ang), -ang, 0.14 * Math.cos(ang)]);
      buddhaGeos.push(slab);
    }
  }

  // Carved stone stepped base plinth anchoring Buddha monolithically onto the temple platform
  {
    const basePlinth = buildWeatheredBlock(15.2, 2.15, 9.2, 2.9, 0.065);
    xform(basePlinth, [0, 0.95, -0.35]);
    buddhaGeos.push(basePlinth);
  }

  // =========================================================================
  // 3. DEEP CARVED CHEST ALTAR SHRINE & SEATED MEDITATION BODHISATTVA RELIEF (ZERO BOWLING PIN!)
  // =========================================================================
  {
    // Stepped 3-tier carved stone lotus altar pedestal rooted solidly into top of central stairs (`y = 4.0..5.45`)
    const dais1 = buildWeatheredBlock(3.35, 0.96, 2.75, 5.2, 0.03);
    xform(dais1, [0, 4.22, 0.85]);
    carvedReliefGeos.push(dais1);

    const dais2 = buildWeatheredBlock(2.25, 0.34, 1.85, 5.7, 0.025);
    xform(dais2, [0, 4.86, 0.68]);
    carvedReliefGeos.push(dais2);

    // Carved 12-petal stone lotus throne atop dais (`y = 5.02..5.34`)
    for (let p = 0; p < 12; p++) {
      const ang = (p / 12) * Math.PI * 2;
      const petal = new THREE.IcosahedronGeometry(0.24, 1);
      sculptDisplace(petal, (v) => {
        v.x *= 1.15;
        v.y *= 0.72;
        v.z *= 0.75;
      });
      xform(petal, [Math.cos(ang) * 0.72, 5.14, 0.62 + Math.sin(ang) * 0.56], [0.22, -ang, 0]);
      carvedReliefGeos.push(normalizeGeometry(petal, (p * 0.11) % 1));
    }

    // Crisp carved stone portal jambs, ribbed shrine columns & tiered temple eaves lintels framing the glowing recess
    for (const side of [-1, 1] as const) {
      const jamb = buildWeatheredBlock(0.58, 3.95, 1.48, 6.1 + side, 0.04);
      xform(jamb, [side * 1.54, 6.62, 1.05]);
      carvedReliefGeos.push(jamb);

      // Inner carved relief rib columns silhouetted dramatically against the golden altar fire!
      const innerRib = buildWeatheredBlock(0.26, 3.45, 0.36, 6.6 + side, 0.025);
      xform(innerRib, [side * 1.08, 6.48, 0.42]);
      carvedReliefGeos.push(innerRib);

      // Stepped carved corner bracket corbels under upper lintel
      const bracket = buildWeatheredBlock(0.55, 0.36, 0.92, 6.9 + side, 0.025);
      xform(bracket, [side * 1.28, 8.28, 0.95]);
      carvedReliefGeos.push(bracket);
    }

    const lintel1 = buildWeatheredBlock(4.45, 0.58, 2.25, 7.3, 0.05);
    xform(lintel1, [0, 8.72, 0.88]);
    carvedReliefGeos.push(lintel1);

    const lintel2 = buildWeatheredBlock(3.85, 0.48, 1.95, 7.9, 0.045);
    xform(lintel2, [0, 9.18, 0.68]);
    carvedReliefGeos.push(lintel2);

    // ---- MULTI-PART CARVED SANDSTONE SEATED MEDITATION BODHISATTVA IDOL (Replaces bowling-pin!) ----
    // 1. Broad crossed-leg lotus lap (`width ~ 1.45 m`, seated firmly on lotus throne at `y = 5.26..5.72`)
    const idolLap = new THREE.IcosahedronGeometry(0.56, 2);
    sculptDisplace(idolLap, (v) => {
      v.x *= 1.42;
      v.y *= 0.52;
      v.z *= 0.88;
      if (v.y < 0) v.y *= 0.38;
      const pleat = Math.abs(Math.sin(v.x * 11 + v.z * 9)) * 0.045;
      v.y += pleat;
    });
    xform(idolLap, [0, 5.42, 0.66]);
    carvedReliefGeos.push(normalizeGeometry(idolLap, 0.32));

    // 2. Sculpted seated torso with narrowed waist & draped monastic shoulders (`y = 5.65..6.85`)
    const idolTorso = new THREE.IcosahedronGeometry(0.46, 3);
    sculptDisplace(idolTorso, (v) => {
      const yn = clamp((v.y + 0.46) / 0.92, 0, 1);
      const waist = 1.0 - 0.24 * Math.exp(-Math.pow((yn - 0.32) / 0.22, 2));
      const shoulder = 1.0 + 0.34 * Math.exp(-Math.pow((yn - 0.82) / 0.16, 2));
      v.x *= 1.14 * waist * shoulder;
      v.y *= 1.38;
      v.z *= 0.72 * waist;
      const sash = Math.pow(Math.abs(Math.sin(v.x * 9 - v.y * 8)), 0.55) * 0.038;
      v.z += sash;
    });
    xform(idolTorso, [0, 6.26, 0.62]);
    carvedReliefGeos.push(normalizeGeometry(idolTorso, 0.44));

    // 3. Sculpted draped upper arms & forearms folded in dhyana meditation mudra in lap!
    for (const side of [-1, 1] as const) {
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.52, 6.72, 0.6),
        new THREE.Vector3(side * 0.62, 6.18, 0.68),
        new THREE.Vector3(side * 0.44, 5.76, 0.86),
        new THREE.Vector3(side * 0.14, 5.72, 0.94),
      ]);
      carvedReliefGeos.push(
        normalizeGeometry(
          buildLoftedTube(armCurve, (t) => 0.15 - 0.03 * t, 8, 12, {
            scaleX: 1.15,
            scaleY: 0.85,
            flutes: 3,
            fluteDepth: 0.12,
            wobble: 0.06,
            seed: 44 + side,
          }),
          0.5,
        ),
      );
    }

    // 4. Serene chiseled Bodhisattva head, elongated ears & ornate 3-spire lotus tiara crown (`y = 6.95..7.82`)
    const idolHead = new THREE.IcosahedronGeometry(0.24, 2);
    sculptDisplace(idolHead, (v) => {
      v.y *= 1.24;
      v.z *= 1.04;
      v.addScaledVector(v.clone().normalize(), (ridged(v.x * 8, v.y * 8, v.z * 8) - 0.5) * 0.025);
    });
    xform(idolHead, [0, 7.16, 0.66]);
    carvedReliefGeos.push(normalizeGeometry(idolHead, 0.58));

    // Ornate 3-lobe Bodhisattva crown tiara + tall ushnisha crest
    for (const cx of [-0.14, 0, 0.14]) {
      const lobe = new THREE.IcosahedronGeometry(cx === 0 ? 0.14 : 0.1, 1);
      sculptDisplace(lobe, (v) => {
        v.y *= cx === 0 ? 1.85 : 1.45;
        v.z *= 0.6;
      });
      xform(lobe, [cx, 7.46 + (cx === 0 ? 0.12 : 0), 0.72], [0, 0, -cx * 1.4]);
      carvedReliefGeos.push(normalizeGeometry(lobe, 0.64));
    }

    // 5. Ribbed Carved Stone Mandorla Relief Arch behind the seated Bodhisattva (creates crisp backlit stone ribs!)
    for (let r = -3; r <= 3; r++) {
      const ang = r * 0.34;
      const rib = buildWeatheredBlock(0.11, 1.35, 0.14, 77 + r, 0.015);
      xform(rib, [Math.sin(ang) * 0.88, 6.72 + Math.cos(ang) * 0.72, 0.24], [0, 0, -ang]);
      carvedReliefGeos.push(rib);
    }

    // Antique bronze sacrificial altar cauldron directly in front of the lotus throne
    const bowl = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, 0),
        new THREE.Vector2(0.28, 0.02),
        new THREE.Vector2(0.23, 0.14),
        new THREE.Vector2(0.36, 0.3),
        new THREE.Vector2(0.4, 0.46),
        new THREE.Vector2(0.34, 0.52),
        new THREE.Vector2(0.26, 0.46),
        new THREE.Vector2(0.24, 0.28),
      ],
      18,
    );
    xform(bowl, [0, 4.71, 1.56]);
    bronzeGeos.push(normalizeGeometry(bowl, 0.6));

    // Blazing warm golden sacred firelight recess BEHIND the carved stone ribs & lotus throne!
    const mandorla = new THREE.CircleGeometry(1.18, 24);
    sculptDisplace(mandorla, (v) => {
      v.y *= 1.52;
      if (v.y > 0) v.x *= 1.0 - 0.22 * (v.y / 1.8);
    });
    xform(mandorla, [0, 6.38, -0.14]);
    altarGoldGeos.push(normalizeGeometry(mandorla, 0.1));

    // Glowing golden ember fire bed inside the bronze altar cauldron & hearth niche
    const altarBlaze = new THREE.SphereGeometry(0.48, 14, 10);
    sculptDisplace(altarBlaze, (v) => {
      v.x *= 1.55;
      v.y *= 1.15;
      v.z *= 0.45;
    });
    xform(altarBlaze, [0, 5.25, 0.12]);
    altarGoldGeos.push(normalizeGeometry(altarBlaze, 0.2));
  }

  const buddhaGroup = new THREE.Group();
  buddhaGroup.add(makeRoleMesh(mergeGeos(buddhaGeos), 'buddhaStone', 'colossalBuddhaBody', '#726352'));
  buddhaGroup.add(makeRoleMesh(mergeGeos(carvedReliefGeos), 'templeAshlar', 'colossalBuddhaAltarFrame', '#625445'));
  buddhaGroup.add(makeRoleMesh(mergeGeos(bronzeGeos), 'bronze', 'colossalBuddhaAltarBronze', '#7a5e35'));
  buddhaGroup.add(
    makeRoleMesh(mergeGeos(altarGoldGeos), 'altarGold', 'colossalBuddhaAltarGlow', '#ffd478', {
      castShadow: false,
      receiveShadow: false,
      side: THREE.DoubleSide,
    }),
  );
  buddhaGroup.position.set(0, 0, -11.8);
  tagAsset(buddhaGroup, 'colossalBuddha', 'rooted', [14.8, 11.4, 9.6]);

  // =========================================================================
  // 4. STEEP CENTRAL CARVED STONE STAIRWAY (Chipped nosing bevels, gap-free courses!)
  // =========================================================================
  const stairGeos: THREE.BufferGeometry[] = [];
  const stairTops: number[] = [];

  {
    const lowerCore = buildWeatheredBlock(4.9, 0.72, 2.0, 8.4, 0.015);
    xform(lowerCore, [0, 0.02, -5.45]);
    stairGeos.push(lowerCore);
  }

  const lowerSteps = 5;
  const lowerZ0 = -4.2;
  const lowerZ1 = -5.95;
  const landingY = 0.92;
  for (let i = 0; i < lowerSteps; i++) {
    const t0 = i / lowerSteps;
    const t1 = (i + 1) / lowerSteps;
    const stepTop = -0.08 + t1 * (landingY + 0.08);
    const stepH = stepTop + 0.38;
    const zCenter = THREE.MathUtils.lerp(lowerZ0, lowerZ1, (t0 + t1) * 0.5);
    const treadD = Math.abs(lowerZ1 - lowerZ0) / lowerSteps + 0.14;
    const w = 5.4 - i * 0.18;
    const blocks = 3;
    const bw = w / blocks;
    for (let b = 0; b < blocks; b++) {
      const bx = -w * 0.5 + bw * (b + 0.5);
      // Higher chipAmp (0.032) gives visibly chipped weathered stair nosings!
      const blk = buildWeatheredBlock(bw + 0.025, stepH, treadD, 10 + i * 3 + b, 0.032);
      xform(blk, [bx, stepTop - stepH * 0.5, zCenter]);
      stairGeos.push(blk);
    }
    stairTops.push(stepTop);
  }

  {
    const landing = buildWeatheredBlock(5.3, 1.3, 1.35, 29.1, 0.03);
    xform(landing, [0, landingY - 1.3 * 0.5, -6.35]);
    stairGeos.push(landing);
  }

  const upperSteps = 16;
  const upperZ0 = -6.72;
  const upperZ1 = -10.35;
  const topY = 4.55;
  for (let i = 0; i < upperSteps; i++) {
    const t0 = i / upperSteps;
    const t1 = (i + 1) / upperSteps;
    const stepTop = landingY + t1 * (topY - landingY);
    const prevTop = landingY + t0 * (topY - landingY);
    const rise = stepTop - prevTop;
    const zCenter = THREE.MathUtils.lerp(upperZ0, upperZ1, (t0 + t1) * 0.5);
    const treadD = Math.abs(upperZ1 - upperZ0) / upperSteps + 0.18;
    const w = THREE.MathUtils.lerp(3.55, 2.85, t1);
    const stepH = Math.max(rise + 0.45, stepTop - 0.35);

    const split = (i % 2 === 0 ? 0.44 : 0.56) * w;
    const leftW = split + 0.03;
    const rightW = w - split + 0.03;
    const bL = buildWeatheredBlock(leftW, stepH, treadD, 40 + i * 2, 0.028);
    xform(bL, [-w * 0.5 + split * 0.5, stepTop - stepH * 0.5, zCenter]);
    stairGeos.push(bL);

    const bR = buildWeatheredBlock(rightW, stepH, treadD, 41 + i * 2, 0.028);
    xform(bR, [w * 0.5 - (w - split) * 0.5, stepTop - stepH * 0.5, zCenter]);
    stairGeos.push(bR);

    stairTops.push(stepTop);
  }

  for (const side of [-1, 1] as const) {
    for (let s = 0; s < 6; s++) {
      const t = s / 5;
      const h = THREE.MathUtils.lerp(1.5, 4.95, t);
      const z = THREE.MathUtils.lerp(-6.55, -10.1, t);
      const x = side * THREE.MathUtils.lerp(1.98, 1.58, t);
      const cheek = buildWeatheredBlock(0.58, h, 0.92, 80 + s * 2 + side, 0.034);
      xform(cheek, [x, h * 0.5 - 0.25, z]);
      stairGeos.push(cheek);
    }
  }

  const stairGroup = new THREE.Group();
  stairGroup.add(makeRoleMesh(mergeGeos(stairGeos), 'templeAshlar', 'centralStairwayMesh', '#625445'));
  tagAsset(stairGroup, 'centralStairway', 'rooted', [5.8, 4.6, 6.0]);

  // =========================================================================
  // 5. FRONT WATERLINE PARAPET, CARVED RELIEF PLINTH & POOL PERIMETER WALLS
  // =========================================================================
  const parapetGeos: THREE.BufferGeometry[] = [];

  for (const side of [-1, 1] as const) {
    const wingLen = side < 0 ? 7.6 : 10.4;
    const wingCenterX = side * (2.6 + wingLen * 0.5);
    const upperDeck = buildWeatheredBlock(wingLen, 1.27, 3.8, 100 + side, 0.036);
    xform(upperDeck, [wingCenterX, 0.92 - 1.27 * 0.5, -7.65]);
    parapetGeos.push(upperDeck);

    const copingBlocks = Math.ceil(wingLen / 1.45);
    const cbw = wingLen / copingBlocks;
    for (let i = 0; i < copingBlocks; i++) {
      const cx = side * (2.65 + (i + 0.5) * cbw);
      const cope = buildWeatheredBlock(cbw + 0.02, 0.22, 0.74, 120 + i + side * 7, 0.026);
      xform(cope, [cx, 0.88, -5.82]);
      parapetGeos.push(cope);
    }

    const lowShelf = buildWeatheredBlock(wingLen * 0.94, 0.62, 0.98, 150 + side, 0.03);
    xform(lowShelf, [side * (2.6 + wingLen * 0.47), 0.24 - 0.62 * 0.5, -5.38]);
    parapetGeos.push(lowShelf);

    const pilCount = Math.floor(wingLen / 1.65);
    for (let i = 0; i <= pilCount; i++) {
      const px = side * (2.85 + i * ((wingLen * 0.88) / Math.max(1, pilCount)));
      const pil = buildWeatheredBlock(0.32, 0.66, 0.24, 170 + i + side * 5, 0.02);
      xform(pil, [px, 0.54, -5.82]);
      parapetGeos.push(pil);
    }
  }

  for (let i = 0; i < 9; i++) {
    const z = -6.5 + i * 2.35;
    const x = 12.6 + i * 0.36;
    const h = i < 6 ? 1.88 : 1.62 - (i - 6) * 0.14;
    const wall = buildWeatheredBlock(1.0, h + 0.45, 2.42, 210 + i, 0.04);
    xform(wall, [x, h * 0.5 - 0.22, z], [0, -0.14, 0]);
    parapetGeos.push(wall);

    const cap = buildWeatheredBlock(1.22, 0.22, 2.44, 230 + i, 0.025);
    xform(cap, [x, h + 0.06, z], [0, -0.14, 0]);
    parapetGeos.push(cap);
  }

  for (let i = 0; i < 8; i++) {
    const z = -5.6 + i * 2.45;
    const x = -11.6 - i * 0.42;
    const h = 1.38 + 0.2 * Math.sin(i * 1.2);
    const wall = buildWeatheredBlock(1.08, h + 0.45, 2.5, 260 + i, 0.042);
    xform(wall, [x, h * 0.5 - 0.22, z], [0, 0.16, 0]);
    parapetGeos.push(wall);
  }

  const parapetGroup = new THREE.Group();
  parapetGroup.add(makeRoleMesh(mergeGeos(parapetGeos), 'templeAshlar', 'frontParapetMesh', '#625445'));
  tagAsset(parapetGroup, 'frontParapet', 'rooted', [26.0, 1.8, 4.4]);

  const altarAnchor = new THREE.Vector3(0, 5.55, -11.35);

  return {
    buddhaGroup,
    stairGroup,
    parapetGroup,
    altarAnchor,
    stairTops: stairTops.sort((a, b) => a - b),
  };
}
