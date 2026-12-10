import * as THREE from 'three';
import {
  buildLoftedTube,
  buildWeatheredBlock,
  clamp,
  fbm3,
  makeRoleMesh,
  mergeGeos,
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

/**
 * Hero Centerpiece of Scene 008 (`008-wukong-tiger-blood-pool`) — Craft-Upgraded Silhouette:
 * Monumental monolithic weathered headless seated stone Buddha matching `steam_1.jpg` & `blood_pool_4k.jpg`:
 *   - Unified pyramidal carved stone silhouette (broad draped knees flaring to ~14.6 m, sweeping
 *     organically upward into draped monastic shoulders & broad stone mantle — ZERO separate ball blobs!)
 *   - Deeply carved cascading monastic robe drapery pleats built with outward-wound Bishop-frame lofts
 *   - Iconic broken headless weathered stone neck cavity & draped shawl crest
 *   - Deep recessed dark carved chest altar shrine with stepped stone portal, sculpted gilded inner
 *     Bodhisattva statue & blazing sacred golden light spilling down the top stairs
 *   - Tight, gap-free weathered ashlar two-flight central stairway rising directly out of the blood pool
 */
export function createColossalBuddhaComplex(): ColossalBuddhaBuild {
  const buddhaGeos: THREE.BufferGeometry[] = [];
  const carvedReliefGeos: THREE.BufferGeometry[] = [];
  const altarGoldGeos: THREE.BufferGeometry[] = [];
  const bronzeGeos: THREE.BufferGeometry[] = [];

  // =========================================================================
  // 1. MONOLITHIC PYRAMIDAL SEATED BUDDHA MASS (Single sculpted Yungang-style stone form!)
  // =========================================================================
  // Built as a high-res sculpted parametric seated-lotus monolith (`y = 0.8..10.2 m`):
  //   - Bottom (`y = 0.8..4.5 m`): wide heavy crossed lotus knees spanning ±6.8 m with stepped front plinth recess for stairs
  //   - Mid (`y = 4.5..8.4 m`): broad draped seated torso & sweeping monastic sleeves tapering to ±4.8 m,
  //     with a deep carved central architectural chest niche (`|x| < 1.65 m, z > -0.6 m`)
  //   - Top (`y = 8.4..10.4 m`): sloped draped monastic shoulders tapering inward to ±3.1 m around the broken headless neck
  {
    const segU = 64;
    const segV = 42;
    const monolith = new THREE.CylinderGeometry(1, 1, 9.6, segU, segV, false);
    sculptDisplace(monolith, (v) => {
      // yn in [0, 1] from base (y = -4.8 -> 0.9) to crown (y = +4.8 -> 10.5)
      const yn = clamp((v.y + 4.8) / 9.6, 0, 1);
      const ang = Math.atan2(v.x, v.z); // 0 = front (+Z), ±PI/2 = sides (±X), PI = back (-Z)
      const cosA = Math.cos(ang); // +1 front, -1 back
      const sinA = Math.sin(ang); // ±1 left/right

      // Width profile: broad pyramidal lotus knees at base tapering cleanly to draped shoulders & broken neck
      let rx: number;
      if (yn < 0.36) {
        // Massive seated crossed knees
        const t = yn / 0.36;
        rx = THREE.MathUtils.lerp(7.1, 6.2, t * t) + 0.55 * Math.sin(t * Math.PI);
      } else if (yn < 0.82) {
        // Seated torso + heavy draped elbows & upper arms
        const t = (yn - 0.36) / 0.46;
        rx = THREE.MathUtils.lerp(6.2, 4.1, Math.pow(t, 0.92));
      } else {
        // Sloped monastic shoulders tapering sharply into weathered headless neck rim
        const t = (yn - 0.82) / 0.18;
        rx = THREE.MathUtils.lerp(4.1, 1.95, Math.pow(t, 1.15));
      }

      // Depth profile: knees project forward toward the blood pool; upper chest steps back cleanly
      let rzFront = THREE.MathUtils.lerp(4.2, 2.35, smoothstep(0.05, 0.78, yn));
      rzFront *= 1.0 - 0.35 * smoothstep(0.82, 1.0, yn);
      const rzBack = THREE.MathUtils.lerp(3.6, 2.1, smoothstep(0.1, 0.95, yn));
      const rz = cosA >= 0 ? rzFront : rzBack;

      let x = sinA * rx;
      let z = cosA * rz;
      let y = (yn * 9.6) + 0.85;

      // Sculpt two distinct massive forward-projecting knee lobes on left & right (`|ang| ~ 40°..75°`, low yn)
      const kneeMask = Math.exp(-Math.pow((Math.abs(ang) - 0.95) / 0.48, 2)) * (1.0 - smoothstep(0.28, 0.52, yn));
      z += kneeMask * 1.35;
      y += kneeMask * 0.42;

      // Carve deep central stair channel (lower) AND deep dark chest altar recess (mid-upper front!)
      const frontCenter = Math.exp(-Math.pow(ang / 0.28, 2)) * smoothstep(0.35, 0.85, cosA);
      const stairCut = frontCenter * (1.0 - smoothstep(0.32, 0.46, yn));
      const altarCut = frontCenter * smoothstep(0.38, 0.46, yn) * (1.0 - smoothstep(0.76, 0.86, yn));
      z -= stairCut * 2.15;
      z -= altarCut * 2.45;

      // Deep carved diagonal monastic kasaya robe folds wrapping across knees, elbows & shoulders
      const foldPhase1 = Math.abs(x) * 1.15 - y * 0.95 + z * 0.45;
      const foldPhase2 = Math.abs(x) * 2.25 + y * 1.35;
      const robeFolds = (Math.sin(foldPhase1 * 2.2) * 0.16 + Math.sin(foldPhase2 * 1.8) * 0.075)
        * (1.0 - altarCut * 0.85)
        * smoothstep(0.04, 0.18, yn);

      // Horizontal sedimentary stone weathering ledges & carved block erosion
      const strataErode = Math.sin(y * 1.85 + fbm3(x * 0.3, y * 0.35, z * 0.3, 2) * 1.6) * 0.08;
      const rockChip = fbm3(x * 0.55, y * 0.6, z * 0.55, 3) * 0.22;

      const radScale = 1.0 + (robeFolds + strataErode + rockChip) / Math.max(2.0, rx);
      x *= radScale;
      z *= radScale;

      // Jagged broken headless neck rim at very top (`yn > 0.94`)
      if (yn > 0.92) {
        const rimT = smoothstep(0.92, 1.0, yn);
        const jag = 0.42 * Math.sin(ang * 3.0 + 0.5)
          + 0.26 * Math.cos(ang * 5.0 - 0.9)
          + 0.32 * fbm3(x * 0.8, y * 0.9, z * 0.8, 3);
        y += jag * rimT;
        // Hollow fractured depression inside broken neck core
        const rTop = Math.hypot(x, z);
        if (rTop < 1.55) y -= (1.55 - rTop) * 0.55 * rimT;
      }

      v.set(x, y, z);
    });
    buddhaGeos.push(normalizeGeometry(monolith, 0.22));
  }

  // =========================================================================
  // 2. HEAVY SCULPTURAL DRAPED MONASTIC ROBE FOLDS & ARM SLEEVES (Verified Outward Normals!)
  // =========================================================================
  for (const side of [-1, 1] as const) {
    // Broad draped shoulder mantle & heavy outer robe sleeve cascading down into the knee
    const sleeveCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 2.15, 9.65, -0.35),
      new THREE.Vector3(side * 3.85, 8.25, 0.55),
      new THREE.Vector3(side * 4.95, 5.95, 1.35),
      new THREE.Vector3(side * 5.45, 3.65, 2.25),
      new THREE.Vector3(side * 4.55, 1.85, 3.15),
    ]);
    buddhaGeos.push(
      normalizeGeometry(
        buildLoftedTube(
          sleeveCurve,
          (t) => 0.92 + 0.38 * Math.sin(t * Math.PI * 0.85),
          14,
          24,
          { scaleX: 1.25, scaleY: 0.78, flutes: 4, fluteDepth: 0.14, wobble: 0.06, seed: 10.4 + side },
        ),
        side > 0 ? 0.31 : 0.68,
      ),
    );

    // Sweeping front robe sash parting diagonally around the recessed golden chest altar (matches steam_1.jpg!)
    const collarDrape = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 1.65, 9.55, 0.55),
      new THREE.Vector3(side * 2.45, 7.65, 1.55),
      new THREE.Vector3(side * 2.65, 5.45, 2.05),
      new THREE.Vector3(side * 3.55, 3.45, 2.95),
      new THREE.Vector3(side * 4.15, 1.45, 3.65),
    ]);
    buddhaGeos.push(
      normalizeGeometry(
        buildLoftedTube(
          collarDrape,
          (t) => 0.58 + 0.24 * Math.sin(t * Math.PI),
          12,
          22,
          { scaleX: 1.35, scaleY: 0.68, flutes: 3, fluteDepth: 0.15, wobble: 0.05, seed: 21.7 + side },
        ),
        0.44,
      ),
    );

    // Layered cascading robe pleats draping down the outer knee flank onto the stone plinth
    for (let f = 0; f < 3; f++) {
      const s = f / 2;
      const pleatCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * (3.2 + s * 1.9), 4.65 - s * 0.45, 1.55 + (1 - s) * 0.75),
        new THREE.Vector3(side * (4.1 + s * 1.9), 3.15 - s * 0.25, 2.75 - s * 0.45),
        new THREE.Vector3(side * (4.4 + s * 2.1), 1.45, 3.35 - s * 0.85),
      ]);
      buddhaGeos.push(
        normalizeGeometry(
          buildLoftedTube(
            pleatCurve,
            (t) => 0.42 + 0.16 * Math.sin(t * Math.PI),
            10,
            16,
            { scaleX: 1.35, scaleY: 0.62, flutes: 2, fluteDepth: 0.12, wobble: 0.05, seed: 35 + f * 3 + side },
          ),
          (0.18 + f * 0.21) % 1,
        ),
      );
    }

    // Folded stone shin / ankle ridge wrapping horizontally across lower lap toward central stairway
    const shinCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 6.2, 1.65, 1.35),
      new THREE.Vector3(side * 4.4, 1.95, 3.15),
      new THREE.Vector3(side * 2.35, 1.75, 3.55),
      new THREE.Vector3(side * 1.55, 1.45, 3.1),
    ]);
    buddhaGeos.push(
      normalizeGeometry(
        buildLoftedTube(
          shinCurve,
          (t) => 0.88 + 0.26 * Math.sin(t * Math.PI),
          12,
          18,
          { scaleX: 1.15, scaleY: 0.76, flutes: 3, fluteDepth: 0.12, wobble: 0.05, seed: 49 + side },
        ),
        0.58,
      ),
    );
  }

  // Carved stone stepped base plinth anchoring Buddha legs monolithically onto the temple platform
  {
    const basePlinth = buildWeatheredBlock(15.2, 2.15, 9.2, 2.9, 0.055);
    xform(basePlinth, [0, 0.95, -0.35]);
    buddhaGeos.push(basePlinth);
  }

  // =========================================================================
  // 3. DEEP ARCHITECTURAL RECESSED CHEST ALTAR & BLAZING GOLDEN SHRINE CORE
  // =========================================================================
  {
    // Deep recessed dark stone portal frame & carved overhanging temple lintel eaves (`y = 4.55..8.9 m`)
    const dais = buildWeatheredBlock(3.35, 0.58, 2.75, 5.2, 0.025);
    xform(dais, [0, 4.42, 0.85]);
    carvedReliefGeos.push(dais);

    // Recessed side portal jambs & carved cornice lintel
    for (const side of [-1, 1] as const) {
      const jamb = buildWeatheredBlock(0.56, 3.95, 1.45, 6.1 + side, 0.03);
      xform(jamb, [side * 1.52, 6.62, 1.05]);
      carvedReliefGeos.push(jamb);
    }
    const lintel1 = buildWeatheredBlock(4.35, 0.62, 2.25, 7.3, 0.04);
    xform(lintel1, [0, 8.75, 0.85]);
    carvedReliefGeos.push(lintel1);

    const lintel2 = buildWeatheredBlock(3.75, 0.48, 1.95, 7.9, 0.035);
    xform(lintel2, [0, 9.22, 0.65]);
    carvedReliefGeos.push(lintel2);

    // Sculpted weathered inner standing Bodhisattva/guardian relief silhouetted in front of the golden altar fire!
    const innerBase = new THREE.CylinderGeometry(0.66, 0.86, 0.52, 16);
    xform(innerBase, [0, 4.96, 0.72]);
    carvedReliefGeos.push(normalizeGeometry(innerBase, 0.3));

    const innerBody = new THREE.CylinderGeometry(0.38, 0.58, 2.15, 16, 8);
    sculptDisplace(innerBody, (v) => {
      const pleat = Math.sin(Math.atan2(v.z, v.x) * 10) * 0.04;
      v.x += pleat;
      v.z += pleat;
    });
    xform(innerBody, [0, 6.22, 0.72]);
    carvedReliefGeos.push(normalizeGeometry(innerBody, 0.45));

    const innerShoulders = new THREE.SphereGeometry(0.48, 12, 10);
    sculptDisplace(innerShoulders, (v) => {
      v.x *= 1.3;
      v.y *= 0.65;
      v.z *= 0.75;
    });
    xform(innerShoulders, [0, 7.22, 0.74]);
    carvedReliefGeos.push(normalizeGeometry(innerShoulders, 0.5));

    const innerHead = new THREE.SphereGeometry(0.26, 12, 10);
    xform(innerHead, [0, 7.62, 0.76]);
    carvedReliefGeos.push(normalizeGeometry(innerHead, 0.56));

    // Antique bronze incense altar cauldron at the top of the stairs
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
    xform(bowl, [0, 4.71, 1.55]);
    bronzeGeos.push(normalizeGeometry(bowl, 0.6));

    // Blazing sacred golden altar core right at the foot/behind the inner idol (exact visual anchor from steam_1.jpg!)
    const mandorla = new THREE.CircleGeometry(1.18, 24);
    sculptDisplace(mandorla, (v) => {
      v.y *= 1.52;
      if (v.y > 0) v.x *= 1.0 - 0.22 * (v.y / 1.8);
    });
    xform(mandorla, [0, 6.35, -0.05]);
    altarGoldGeos.push(normalizeGeometry(mandorla, 0.1));

    // Intense glowing golden altar fire bed directly behind the threshold bronze bowl
    const altarBlaze = new THREE.SphereGeometry(0.55, 14, 10);
    sculptDisplace(altarBlaze, (v) => {
      v.x *= 1.65;
      v.y *= 1.35;
      v.z *= 0.45;
    });
    xform(altarBlaze, [0, 5.45, 0.32]);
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
  // 4. STEEP CENTRAL CARVED STONE STAIRWAY (Gap-free overlapping chipped ashlar courses!)
  // =========================================================================
  const stairGeos: THREE.BufferGeometry[] = [];
  const stairTops: number[] = [];

  // Solid recessed masonry foundation underneath lower stairs (stays well below all step treads!)
  {
    const lowerCore = buildWeatheredBlock(4.9, 0.72, 2.0, 8.4, 0.015);
    xform(lowerCore, [0, 0.02, -5.45]);
    stairGeos.push(lowerCore);
  }

  // Lower flight: 5 wide chipped ashlar stone steps rising from submerged blood (`y=-0.12`) to landing `y=0.92`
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
      // Slight +0.025 overlap prevents any see-through vertical crack while preserving chipped beveled joints
      const blk = buildWeatheredBlock(bw + 0.025, stepH, treadD, 10 + i * 3 + b, 0.02);
      xform(blk, [bx, stepTop - stepH * 0.5, zCenter]);
      stairGeos.push(blk);
    }
    stairTops.push(stepTop);
  }

  // Mid landing slab
  {
    const landing = buildWeatheredBlock(5.3, 1.3, 1.35, 29.1, 0.022);
    xform(landing, [0, landingY - 1.3 * 0.5, -6.35]);
    stairGeos.push(landing);
  }

  // Upper steep flight: 16 chipped weathered steps ascending between Buddha's knees to `y=4.55`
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
    const bL = buildWeatheredBlock(leftW, stepH, treadD, 40 + i * 2, 0.016);
    xform(bL, [-w * 0.5 + split * 0.5, stepTop - stepH * 0.5, zCenter]);
    stairGeos.push(bL);

    const bR = buildWeatheredBlock(rightW, stepH, treadD, 41 + i * 2, 0.016);
    xform(bR, [w * 0.5 - (w - split) * 0.5, stepTop - stepH * 0.5, zCenter]);
    stairGeos.push(bR);

    stairTops.push(stepTop);
  }

  // Heavy stepped stone cheek walls flanking the steep upper stairs
  for (const side of [-1, 1] as const) {
    for (let s = 0; s < 6; s++) {
      const t = s / 5;
      const h = THREE.MathUtils.lerp(1.5, 4.95, t);
      const z = THREE.MathUtils.lerp(-6.55, -10.1, t);
      const x = side * THREE.MathUtils.lerp(1.98, 1.58, t);
      const cheek = buildWeatheredBlock(0.58, h, 0.92, 80 + s * 2 + side, 0.022);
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
    const upperDeck = buildWeatheredBlock(wingLen, 1.27, 3.8, 100 + side, 0.03);
    xform(upperDeck, [wingCenterX, 0.92 - 1.27 * 0.5, -7.65]);
    parapetGeos.push(upperDeck);

    // Protruding carved stone coping cornice along front edge (`y = 0.80..0.98`)
    const copingBlocks = Math.ceil(wingLen / 1.45);
    const cbw = wingLen / copingBlocks;
    for (let i = 0; i < copingBlocks; i++) {
      const cx = side * (2.65 + (i + 0.5) * cbw);
      const cope = buildWeatheredBlock(cbw + 0.02, 0.22, 0.74, 120 + i + side * 7, 0.018);
      xform(cope, [cx, 0.88, -5.82]);
      parapetGeos.push(cope);
    }

    // Lower wet waterline stone shelf (`y = 0.24 m`) supporting the miniature votive Buddha figurines!
    const lowShelf = buildWeatheredBlock(wingLen * 0.94, 0.62, 0.98, 150 + side, 0.024);
    xform(lowShelf, [side * (2.6 + wingLen * 0.47), 0.24 - 0.62 * 0.5, -5.38]);
    parapetGeos.push(lowShelf);

    // Recessed carved stone pilasters facing the blood pool
    const pilCount = Math.floor(wingLen / 1.65);
    for (let i = 0; i <= pilCount; i++) {
      const px = side * (2.85 + i * ((wingLen * 0.88) / Math.max(1, pilCount)));
      const pil = buildWeatheredBlock(0.32, 0.66, 0.24, 170 + i + side * 5, 0.014);
      xform(pil, [px, 0.54, -5.82]);
      parapetGeos.push(pil);
    }
  }

  // Long carved temple perimeter wall extending diagonally forward along right edge of blood pool (steam_1.jpg right!)
  for (let i = 0; i < 9; i++) {
    const z = -6.5 + i * 2.35;
    const x = 12.6 + i * 0.36;
    const h = i < 6 ? 1.88 : 1.62 - (i - 6) * 0.14;
    const wall = buildWeatheredBlock(1.0, h + 0.45, 2.42, 210 + i, 0.032);
    xform(wall, [x, h * 0.5 - 0.22, z], [0, -0.14, 0]);
    parapetGeos.push(wall);

    const cap = buildWeatheredBlock(1.22, 0.22, 2.44, 230 + i, 0.02);
    xform(cap, [x, h + 0.06, z], [0, -0.14, 0]);
    parapetGeos.push(cap);
  }

  // Left broken boundary wall along the left bank
  for (let i = 0; i < 8; i++) {
    const z = -5.6 + i * 2.45;
    const x = -11.6 - i * 0.42;
    const h = 1.38 + 0.2 * Math.sin(i * 1.2);
    const wall = buildWeatheredBlock(1.08, h + 0.45, 2.5, 260 + i, 0.035);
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
