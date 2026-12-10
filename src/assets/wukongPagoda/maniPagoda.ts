import * as THREE from 'three';
import { ensureContactOcclusion } from '@/runtime';
import { buildSculptedTube, mergeClean, normalizeGeo, tagMesh } from './util';

export interface ManiPagodaResult {
  group: THREE.Group;
  totalHeight: number;
  baseRadius: number;
  /** World-local anchor positions for hanging chains connecting cliffs to the pagoda. */
  chainAnchors: THREE.Vector3[];
}

/**
 * Sculpt one monumental openwork 3D Chinese cloud-scroll & ruyi plinth arch bay (`y = 3.2..9.6 m`).
 * Directly inspired by the foreground baroque bronze-stone cloud volutes in `scene_pagoda_realm.jpg`:
 *   - Twin sweeping thick C-volute outer arch ribs curving outward & curling into bold inward spirals
 *   - Sculpted trefoil ruyi crown crest & central lotus-whorl medallion
 *   - Flanking curling scroll tendrils & projecting radial buttress fins
 */
function buildCloudScrollArchBay(radius: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const pushScroll = (
    pts: [number, number, number][],
    r0: number,
    rMid: number,
    r1: number,
    aspect: [number, number] = [1.0, 0.72],
  ) => {
    parts.push(
      buildSculptedTube(
        pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
        {
          tubularSegments: 24,
          radialSegments: 10,
          radiusFn: (t) => {
            const bell = Math.sin(t * Math.PI);
            return THREE.MathUtils.lerp(r0, r1, t) + (rMid - (r0 + r1) * 0.5) * bell;
          },
          bevelFactor: 0.24,
          aspect,
          uScale: 0.65,
          vScale: 1.5,
          occFn: (t) => 0.55 + 0.45 * Math.sin(t * Math.PI * 0.85),
        },
      ),
    );
  };

  // Symmetric left & right primary openwork arch volutes framing a deep hollow archway!
  for (const s of [-1, 1]) {
    // 1. Colossal main outer arch rib sweeping from pedestal foot up to crown and curling into an inner spiral
    pushScroll(
      [
        [s * 2.55, 2.7, radius + 0.55],
        [s * 2.45, 4.6, radius + 1.05],
        [s * 1.95, 6.4, radius + 1.15],
        [s * 1.05, 7.65, radius + 0.85],
        [s * 0.42, 7.35, radius + 1.12],
        [s * 0.72, 6.55, radius + 1.28],
        [s * 1.18, 6.72, radius + 1.24],
      ],
      0.56,
      0.48,
      0.24,
      [1.0, 0.72],
    );

    // 2. Lower outward-flaring cloud-scroll hook curling boldly outward toward the foreground camera!
    pushScroll(
      [
        [s * 2.15, 3.6, radius + 0.95],
        [s * 1.75, 4.95, radius + 1.48],
        [s * 1.25, 5.45, radius + 1.62],
        [s * 0.95, 4.75, radius + 1.58],
        [s * 1.28, 4.35, radius + 1.52],
      ],
      0.42,
      0.44,
      0.22,
      [1.0, 0.74],
    );

    // 3. Secondary upper ruyi flame-scroll flanking the crown cornice
    pushScroll(
      [
        [s * 2.35, 7.35, radius + 0.62],
        [s * 1.95, 8.25, radius + 1.02],
        [s * 1.25, 8.72, radius + 1.08],
        [s * 0.65, 8.48, radius + 0.96],
        [s * 0.82, 8.05, radius + 1.05],
      ],
      0.32,
      0.38,
      0.19,
      [1.0, 0.65],
    );

    // 4. Inner lower strut tying arch volutes cleanly into the dark bronze plinth base
    pushScroll(
      [
        [s * 1.65, 2.5, radius + 0.25],
        [s * 1.55, 3.9, radius + 0.72],
        [s * 1.95, 5.5, radius + 1.02],
      ],
      0.34,
      0.32,
      0.26,
      [0.95, 0.72],
    );

    // Sculpted spiral volute boss medallions at each curl eye
    const boss1 = new THREE.SphereGeometry(0.42, 10, 8);
    boss1.scale(1.0, 1.0, 0.62);
    boss1.translate(s * 1.22, 4.72, radius + 1.54);
    parts.push(boss1);

    const boss2 = new THREE.SphereGeometry(0.32, 10, 8);
    boss2.scale(1.0, 1.0, 0.58);
    boss2.translate(s * 0.96, 6.72, radius + 1.26);
    parts.push(boss2);
  }

  // 5. Central trefoil Ruyi crest & lotus keystone crowning the openwork arch
  const keystone = new THREE.CylinderGeometry(0.72, 0.88, 1.35, 10);
  keystone.scale(1.2, 1.0, 0.68);
  keystone.translate(0, 8.15, radius + 0.82);
  parts.push(keystone);

  const centerBoss = new THREE.SphereGeometry(0.56, 12, 10);
  centerBoss.scale(1.15, 1.05, 0.62);
  centerBoss.translate(0, 8.05, radius + 1.25);
  parts.push(centerBoss);

  // Sculpted curved corner lotus-scroll buttress rib (replaces blocky box pillar!)
  pushScroll(
    [
      [2.62, 2.6, radius + 0.85],
      [2.58, 4.8, radius + 1.12],
      [2.48, 7.0, radius + 0.88],
      [2.32, 8.95, radius + 0.58],
    ],
    0.54,
    0.46,
    0.34,
    [0.9, 1.15],
  );
  const buttressCap = new THREE.SphereGeometry(0.46, 10, 8);
  buttressCap.scale(1.0, 0.72, 1.0);
  buttressCap.translate(2.42, 8.92, radius + 0.68);
  parts.push(buttressCap);

  return mergeClean(parts);
}

/**
 * Sculpt one monumental 4.2 m Vajra Guardian / Lokapala Warrior Statue perched on a cloud pedestal
 * wielding a tall 5.6 m ritual halberd/khakkhara staff jutting dramatically against the pale sky!
 */
function buildGuardianStatue(poseSign: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Carved lotus-cloud pedestal cantilevered outward
  const pedBase = new THREE.CylinderGeometry(0.95, 1.25, 0.75, 12);
  pedBase.translate(0, 0.37, 0);
  parts.push(pedBase);

  const pedRim = new THREE.TorusGeometry(1.02, 0.24, 8, 14);
  pedRim.rotateX(Math.PI / 2);
  pedRim.translate(0, 0.72, 0);
  parts.push(pedRim);

  // 2. Wide armored warrior stance (two armored legs + heavy layered battle tassets/skirt)
  for (const s of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.24, 0.28, 1.35, 8);
    leg.rotateZ(s * 0.14);
    leg.translate(s * 0.36, 1.38, 0.08);
    parts.push(leg);
  }
  const skirt = new THREE.CylinderGeometry(0.58, 0.92, 1.15, 10);
  skirt.translate(0, 1.62, 0.04);
  parts.push(skirt);

  // 3. Broad Tang/Song armored cuirass torso + heavy carved waist belt + layered chest plates & shoulder pauldrons
  const torso = new THREE.CylinderGeometry(0.72, 0.56, 1.38, 12);
  torso.scale(1.14, 1.0, 0.84);
  torso.translate(0, 2.68, 0.05);
  parts.push(torso);

  const belt = new THREE.TorusGeometry(0.66, 0.16, 8, 14);
  belt.rotateX(Math.PI / 2);
  belt.scale(1.12, 0.88, 1.0);
  belt.translate(0, 2.08, 0.06);
  parts.push(belt);

  const chestBoss = new THREE.SphereGeometry(0.36, 10, 8);
  chestBoss.scale(1.25, 0.95, 0.58);
  chestBoss.translate(0, 2.78, 0.48);
  parts.push(chestBoss);

  for (const s of [-1, 1]) {
    const pauldron = new THREE.SphereGeometry(0.48, 10, 8);
    pauldron.scale(1.24, 0.88, 0.98);
    pauldron.translate(s * 0.78, 3.16, 0.08);
    parts.push(pauldron);

    const shoulderFang = new THREE.ConeGeometry(0.16, 0.52, 6);
    shoulderFang.rotateZ(-s * 0.78);
    shoulderFang.translate(s * 1.08, 3.38, 0.08);
    parts.push(shoulderFang);
  }

  // 4. Fierce crested warrior head + flared helmet brim + tall horned Buddhist guardian crown
  const head = new THREE.SphereGeometry(0.36, 10, 8);
  head.scale(0.92, 1.08, 0.98);
  head.translate(0, 3.68, 0.10);
  parts.push(head);

  const helmBrim = new THREE.CylinderGeometry(0.42, 0.50, 0.22, 10);
  helmBrim.translate(0, 3.84, 0.08);
  parts.push(helmBrim);

  const crown = new THREE.ConeGeometry(0.28, 0.76, 8);
  crown.translate(0, 4.26, 0.06);
  parts.push(crown);

  // Crown side fins/horns for crisp sky silhouette
  for (const s of [-1, 1]) {
    const horn = new THREE.ConeGeometry(0.10, 0.48, 6);
    horn.rotateZ(-s * 0.55);
    horn.translate(s * 0.32, 4.02, 0.06);
    parts.push(horn);
  }

  // 5. Raised weapon arm + resting guard arm
  const weaponArm = buildSculptedTube(
    [
      new THREE.Vector3(poseSign * 0.72, 3.12, 0.08),
      new THREE.Vector3(poseSign * 1.15, 3.42, 0.35),
      new THREE.Vector3(poseSign * 1.38, 3.92, 0.48),
    ],
    { tubularSegments: 10, radialSegments: 7, radiusFn: (t) => 0.22 - t * 0.05 },
  );
  parts.push(weaponArm);

  const offArm = buildSculptedTube(
    [
      new THREE.Vector3(-poseSign * 0.72, 3.10, 0.08),
      new THREE.Vector3(-poseSign * 1.02, 2.52, 0.32),
      new THREE.Vector3(-poseSign * 0.78, 2.15, 0.52),
    ],
    { tubularSegments: 10, radialSegments: 7, radiusFn: (t) => 0.21 - t * 0.04 },
  );
  parts.push(offArm);

  // 6. Iconic billowing celestial ribbon scarf (`飘带`) arching behind the guardian's shoulders!
  const scarf = buildSculptedTube(
    [
      new THREE.Vector3(-0.85, 1.55, -0.18),
      new THREE.Vector3(-1.32, 2.85, -0.35),
      new THREE.Vector3(-0.75, 4.18, -0.42),
      new THREE.Vector3(0.0, 4.55, -0.38),
      new THREE.Vector3(0.82, 4.12, -0.35),
      new THREE.Vector3(1.28, 2.75, -0.28),
      new THREE.Vector3(0.88, 1.48, -0.15),
    ],
    {
      tubularSegments: 22,
      radialSegments: 6,
      radiusFn: (t) => 0.14 + 0.08 * Math.sin(t * Math.PI),
      aspect: [1.3, 0.38],
    },
  );
  parts.push(scarf);

  // 7. Towering 5.8 m Ritual Vajra Halberd / Khakkhara Staff angling boldly outward against the sky!
  const staffStart = new THREE.Vector3(poseSign * 0.92, 0.95, 0.25);
  const staffEnd = new THREE.Vector3(poseSign * 2.18, 6.45, 0.78);
  const staffDir = staffEnd.clone().sub(staffStart);
  const staffLen = staffDir.length();
  const staffQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), staffDir.clone().normalize());

  const shaft = new THREE.CylinderGeometry(0.075, 0.085, staffLen, 8);
  shaft.applyQuaternion(staffQuat);
  shaft.translate(
    (staffStart.x + staffEnd.x) * 0.5,
    (staffStart.y + staffEnd.y) * 0.5,
    (staffStart.z + staffEnd.z) * 0.5,
  );
  parts.push(shaft);

  // Ornate crescent-blade / khakkhara ring finial at staff tip
  const finialRing = new THREE.TorusGeometry(0.36, 0.07, 7, 14);
  finialRing.applyQuaternion(staffQuat);
  finialRing.translate(staffEnd.x, staffEnd.y, staffEnd.z);
  parts.push(finialRing);

  const finialSpike = new THREE.ConeGeometry(0.14, 0.72, 6);
  finialSpike.applyQuaternion(staffQuat);
  const tipPos = staffEnd.clone().addScaledVector(staffDir.clone().normalize(), 0.55);
  finialSpike.translate(tipPos.x, tipPos.y, tipPos.z);
  parts.push(finialSpike);

  return mergeClean(parts);
}

/**
 * Create the monumental 44-meter Carved Bronze-Jade Mani-Wheel Pagoda (`浮屠界青铜巨塔`).
 * Composed of 5 distinct architectural tiers anchored cleanly at `y = 0`:
 *   - Tier 0 (`0.0..4.2 m`): Heavy stepped dark bronze-stone foundation plinth
 *   - Tier 1 (`3.2..9.8 m`): 8 colossal openwork 3D cloud-scroll & ruyi plinth arches
 *   - Tier 2 (`9.5..15.2 m`): Carved dentil cornice + Inscribed Buddhist Sutra Drum Band (`carvedScriptRelief`)
 *   - Tier 3 (`15.0..22.2 m`): 6 silhouetted Vajra Guardian Statues w/ ritual halberds + Embossed Cloud Frieze Drum
 *   - Tier 4 (`22.0..44.2 m`): 11-tier tapered upper stupa studded with 264 protruding eave brackets + 132 niche canopies + finial
 */
export function createManiPagoda(): ManiPagodaResult {
  const group = new THREE.Group();
  group.name = 'maniPagoda';
  group.userData.briefId = 'maniPagoda';
  group.userData.contact = 'rooted';

  // -------------------------------------------------------------------------
  // TIER 0: Heavy Stepped Abyssal Plinth Pedestal (y = 0..4.2 m)
  // -------------------------------------------------------------------------
  {
    const baseParts: THREE.BufferGeometry[] = [];
    const step1 = new THREE.CylinderGeometry(8.6, 9.4, 1.4, 16);
    step1.translate(0, 0.7, 0);
    baseParts.push(step1);

    const step2 = new THREE.CylinderGeometry(7.7, 8.3, 1.5, 24);
    step2.translate(0, 2.15, 0);
    baseParts.push(step2);

    // Recessed inner core cylinder behind the openwork cloud-scroll arches (creates dramatic dark shadow voids!)
    const innerCore = new THREE.CylinderGeometry(5.65, 6.25, 6.8, 32);
    innerCore.translate(0, 6.2, 0);
    baseParts.push(innerCore);

    const baseGeo = mergeClean(baseParts);
    group.add(tagMesh(baseGeo, 'pagodaBronzeScroll', 'pagoda_plinth_core', { uvRepeat: [6, 3] }));
  }

  // -------------------------------------------------------------------------
  // TIER 1: Massive Openwork 3D Cloud-Scroll & Ruyi Plinth Arches (y = 3.2..9.8 m)
  // -------------------------------------------------------------------------
  {
    const singleBay = buildCloudScrollArchBay(6.15);
    const allBays: THREE.BufferGeometry[] = [];
    const bayCount = 8;
    for (let i = 0; i < bayCount; i++) {
      const ang = (i / bayCount) * Math.PI * 2 + Math.PI / 8;
      const copy = singleBay.clone();
      copy.rotateY(ang);
      allBays.push(copy);
    }
    singleBay.dispose();
    group.add(tagMesh(mergeClean(allBays), 'pagodaBronzeScroll', 'pagoda_cloud_scroll_arches', { uvRepeat: [1.5, 1.0] }));
  }

  // -------------------------------------------------------------------------
  // TIER 2: Dentil Cornice Molding + Inscribed Buddhist Sutra Drum (y = 9.4..15.2 m)
  // -------------------------------------------------------------------------
  {
    const corniceParts: THREE.BufferGeometry[] = [];
    const lowerLip = new THREE.CylinderGeometry(6.75, 6.95, 0.72, 48);
    lowerLip.translate(0, 9.65, 0);
    corniceParts.push(lowerLip);

    const beadRing = new THREE.TorusGeometry(6.58, 0.24, 10, 48);
    beadRing.rotateX(Math.PI / 2);
    beadRing.translate(0, 10.12, 0);
    corniceParts.push(beadRing);

    // 48 protruding carved bronze dentil teeth encircling the base of the sutra drum
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const dent = new THREE.BoxGeometry(0.42, 0.44, 0.56);
      dent.rotateY(-a);
      dent.translate(Math.cos(a) * 6.82, 9.52, Math.sin(a) * 6.82);
      corniceParts.push(dent);
    }

    const upperCap = new THREE.CylinderGeometry(6.65, 6.18, 0.85, 48);
    upperCap.translate(0, 15.05, 0);
    corniceParts.push(upperCap);

    const upperBead = new THREE.TorusGeometry(6.48, 0.26, 10, 48);
    upperBead.rotateX(Math.PI / 2);
    upperBead.translate(0, 15.48, 0);
    corniceParts.push(upperBead);

    group.add(tagMesh(mergeClean(corniceParts), 'pagodaBronzeScroll', 'pagoda_sutra_cornices', { uvRepeat: [6, 1] }));

    // HERO SUTRA INSCRIPTION DRUM — crisp cylindrical UV wrap for Q3 `carvedScriptRelief('sutraDrum')`!
    const drumGeo = normalizeGeo(new THREE.CylinderGeometry(5.96, 6.26, 4.65, 72, 1, true));
    drumGeo.translate(0, 12.48, 0);
    group.add(tagMesh(drumGeo, 'pagodaSutraDrum', 'pagoda_sutra_drum', { uvRepeat: [4, 1] }));
  }

  // -------------------------------------------------------------------------
  // TIER 3: Guardian Statue Gallery + Embossed Cloud Frieze Drum (y = 15.4..22.2 m)
  // -------------------------------------------------------------------------
  {
    // Embossed Cloud-Scroll & Taotie Frieze Drum
    const friezeGeo = normalizeGeo(new THREE.CylinderGeometry(5.28, 5.56, 5.15, 64, 1, true));
    friezeGeo.translate(0, 18.25, 0);
    group.add(tagMesh(friezeGeo, 'pagodaCloudFrieze', 'pagoda_cloud_frieze_drum', { uvRepeat: [3, 1] }));

    // 12 Heavy vertical carved pilaster ribs + deep stepped triple cornice crowning Tier 3
    const tier3Trim: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const pil = new THREE.BoxGeometry(0.46, 5.2, 0.62);
      pil.rotateY(-a);
      pil.translate(Math.cos(a) * 5.55, 18.25, Math.sin(a) * 5.55);
      tier3Trim.push(pil);
    }
    const eave1 = new THREE.CylinderGeometry(6.05, 5.45, 0.65, 48);
    eave1.translate(0, 21.05, 0);
    tier3Trim.push(eave1);

    const eave2 = new THREE.CylinderGeometry(6.48, 6.08, 0.72, 48);
    eave2.translate(0, 21.65, 0);
    tier3Trim.push(eave2);

    const eaveRing = new THREE.TorusGeometry(6.18, 0.28, 10, 48);
    eaveRing.rotateX(Math.PI / 2);
    eaveRing.translate(0, 22.05, 0);
    tier3Trim.push(eaveRing);

    group.add(tagMesh(mergeClean(tier3Trim), 'pagodaBronzeScroll', 'pagoda_tier3_trim', { uvRepeat: [5, 2] }));

    // 6 Monumental Silhouetted Vajra Guardian Statues perched radially around the ledge!
    // Positioned specifically to mirror `scene_pagoda_realm.jpg`:
    //   - Dramatic left-horizon warrior holding tall halberd silhouetted sharply against the bright winter sky!
    //   - Foreground-right looming guardian + far-right silhouette!
    const guardianGeos: THREE.BufferGeometry[] = [];
    const guardianAngles = [
      Math.PI * 0.34, // foreground center-right looming guardian
      Math.PI * 0.04, // far-right silhouette with spear
      Math.PI * 0.76, // HERO UPPER-LEFT SILHOUETTED GUARDIAN AGAINST BLAZING SKY!
      Math.PI * 1.12,
      Math.PI * 1.46,
      Math.PI * 1.76,
    ];
    for (let i = 0; i < guardianAngles.length; i++) {
      const ang = guardianAngles[i];
      const poseSign = i % 2 === 0 ? 1 : -1;
      const stat = buildGuardianStatue(poseSign);
      // Orient statue outward radially from pagoda center
      stat.rotateY(-ang + Math.PI * 0.5);
      stat.translate(Math.cos(ang) * 6.18, 15.22, Math.sin(ang) * 6.18);
      guardianGeos.push(stat);
    }
    group.add(tagMesh(mergeClean(guardianGeos), 'pagodaGuardianBronze', 'pagoda_guardian_statues'));
  }

  // -------------------------------------------------------------------------
  // TIER 4: Towering 11-Tier Tapered Upper Stupa + 264 Protruding Eave Brackets (y = 22.0..44.2 m)
  // -------------------------------------------------------------------------
  {
    const stupaBaseY = 22.1;
    const stupaH = 19.6;
    const rBottom = 4.92;
    const rTop = 2.25;

    // Tapered carved bronze-stone stupa shaft mapped cleanly with `stupaNiche` miniature Buddha niches!
    const shaftGeo = normalizeGeo(new THREE.CylinderGeometry(rTop, rBottom, stupaH, 56, 1, true));
    shaftGeo.translate(0, stupaBaseY + stupaH * 0.5, 0);
    group.add(tagMesh(shaftGeo, 'pagodaUpperStupa', 'pagoda_upper_stupa_shaft', { uvRepeat: [2, 3] }));

    // 11 stepped horizontal cornice collars + towering multi-ring Buddhist spire finial (刹顶)
    const tiers = 11;
    const collarParts: THREE.BufferGeometry[] = [];
    for (let t = 0; t <= tiers; t++) {
      const f = t / tiers;
      const y = stupaBaseY + f * stupaH;
      const r = THREE.MathUtils.lerp(rBottom, rTop, f);
      const collar = new THREE.CylinderGeometry(r + 0.34, r + 0.22, 0.36, 40);
      collar.translate(0, y, 0);
      collarParts.push(collar);
    }

    // Spire crown & sacred rings at y = 41.7..45.2 m
    const crownCap = new THREE.CylinderGeometry(1.15, rTop + 0.2, 1.3, 32);
    crownCap.translate(0, stupaBaseY + stupaH + 0.65, 0);
    collarParts.push(crownCap);

    for (let k = 0; k < 5; k++) {
      const sr = 1.12 - k * 0.16;
      const ring = new THREE.TorusGeometry(sr, 0.14, 8, 24);
      ring.rotateX(Math.PI / 2);
      ring.translate(0, stupaBaseY + stupaH + 1.45 + k * 0.42, 0);
      collarParts.push(ring);
    }
    const finialNeedle = new THREE.ConeGeometry(0.32, 2.2, 12);
    finialNeedle.translate(0, stupaBaseY + stupaH + 4.0, 0);
    collarParts.push(finialNeedle);

    group.add(tagMesh(mergeClean(collarParts), 'pagodaBronzeScroll', 'pagoda_stupa_collars', { uvRepeat: [4, 2] }));

    // SIGNATURE SPIKY STUPA SILHOUETTE: 11 tiers × 24 radial upcurved carved eave-bracket teeth (InstancedMesh!)
    const bracketParts: THREE.BufferGeometry[] = [];
    const arm = new THREE.BoxGeometry(0.34, 0.48, 1.05);
    arm.translate(0, 0.06, 0.48);
    bracketParts.push(arm);
    // Upcurved upturned dragon-eave tip hook!
    const hook = new THREE.ConeGeometry(0.24, 0.62, 6);
    hook.rotateX(0.42);
    hook.translate(0, 0.36, 0.96);
    bracketParts.push(hook);
    const bracketGeo = mergeClean(bracketParts);
    ensureContactOcclusion(bracketGeo);

    const cols = 24;
    const totalBrackets = tiers * cols;
    const bracketMat = new THREE.MeshStandardMaterial({ color: 0x6b7c78, roughness: 0.55 });
    const brackets = new THREE.InstancedMesh(bracketGeo, bracketMat, totalBrackets);
    brackets.name = 'pagoda_stupa_eave_brackets';
    brackets.castShadow = true;
    brackets.receiveShadow = true;
    brackets.userData.role = 'pagodaBronzeScroll';
    brackets.userData.uvRepeat = [1, 1];

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let t = 0; t < tiers; t++) {
      const f = (t + 0.5) / tiers;
      const y = stupaBaseY + f * stupaH;
      const r = THREE.MathUtils.lerp(rBottom, rTop, f);
      const scale = THREE.MathUtils.lerp(1.12, 0.64, f);
      for (let c = 0; c < cols; c++) {
        const ang = (c / cols) * Math.PI * 2 + (t % 2) * (Math.PI / cols) * 0.15;
        dummy.position.set(Math.cos(ang) * (r + 0.08), y, Math.sin(ang) * (r + 0.08));
        dummy.rotation.set(0, -ang + Math.PI * 0.5, 0);
        dummy.scale.set(scale, scale, scale * 1.15);
        dummy.updateMatrix();
        brackets.setMatrixAt(idx++, dummy.matrix);
      }
    }
    brackets.instanceMatrix.needsUpdate = true;
    group.add(brackets);

    // 11 tiers × 12 miniature projecting Buddha niche canopies (InstancedMesh!)
    const canopyGeo = normalizeGeo(new THREE.ConeGeometry(0.46, 0.55, 6));
    canopyGeo.scale(1.15, 0.85, 0.72);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x5c6e6a, roughness: 0.6 });
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, tiers * 12);
    canopies.name = 'pagoda_niche_canopies';
    canopies.castShadow = false;
    canopies.receiveShadow = true;
    canopies.userData.role = 'pagodaGuardianBronze';
    let cIdx = 0;
    for (let t = 0; t < tiers; t++) {
      const f = (t + 0.72) / tiers;
      const y = stupaBaseY + f * stupaH;
      const r = THREE.MathUtils.lerp(rBottom, rTop, f);
      const scale = THREE.MathUtils.lerp(1.05, 0.58, f);
      for (let c = 0; c < 12; c++) {
        const ang = ((c + 0.5) / 12) * Math.PI * 2;
        dummy.position.set(Math.cos(ang) * (r + 0.18), y, Math.sin(ang) * (r + 0.18));
        dummy.rotation.set(0, -ang + Math.PI * 0.5, 0);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        canopies.setMatrixAt(cIdx++, dummy.matrix);
      }
    }
    canopies.instanceMatrix.needsUpdate = true;
    group.add(canopies);
  }

  // Chain anchor points around Tier 2 & Tier 3 cornices for catenary iron chains
  const chainAnchors: THREE.Vector3[] = [
    new THREE.Vector3(-6.2, 15.2, 2.2),
    new THREE.Vector3(-5.8, 21.8, -1.5),
    new THREE.Vector3(6.1, 15.2, 2.5),
    new THREE.Vector3(5.6, 21.8, -2.4),
    new THREE.Vector3(-2.8, 21.8, -5.6),
    new THREE.Vector3(2.4, 15.2, -5.9),
  ];

  return {
    group,
    totalHeight: 45.2,
    baseRadius: 9.4,
    chainAnchors,
  };
}
