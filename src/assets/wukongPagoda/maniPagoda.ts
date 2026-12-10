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
 * Build a heavy, multi-tiered cast-bronze carved spiral volute coil + stepped fluted medallion
 * rosette (`ExtrudeGeometry` + beveled concentric spiral turns — ZERO smooth spheres/eggs!).
 */
function buildCarvedBronzeVolute(
  cx: number,
  cy: number,
  cz: number,
  outerR: number,
  depth: number,
  spinSign: number,
  tiltY = 0,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Thick extruded beveled bronze backing disc with stepped scalloped rim
  const rimShape = new THREE.Shape();
  const lobes = 12;
  for (let i = 0; i <= lobes * 4; i++) {
    const a = (i / (lobes * 4)) * Math.PI * 2;
    const r = outerR * (0.94 + 0.06 * Math.cos(a * lobes));
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) rimShape.moveTo(px, py);
    else rimShape.lineTo(px, py);
  }
  const backing = new THREE.ExtrudeGeometry(rimShape, {
    depth: depth * 0.52,
    bevelEnabled: true,
    bevelThickness: depth * 0.16,
    bevelSize: outerR * 0.08,
    bevelSegments: 2,
    curveSegments: 8,
  });
  backing.translate(0, 0, -depth * 0.26);
  parts.push(backing);

  // 2. Real 3D carved double-turn Archimedean spiral bronze coil raised proudly out of the backing!
  const spiralPts: THREE.Vector3[] = [];
  const steps = 22;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = spinSign * (0.2 + t * Math.PI * 3.1);
    const rad = outerR * (0.86 * (1 - t * 0.78));
    const zLift = depth * (0.34 + 0.22 * t);
    spiralPts.push(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad, zLift));
  }
  const coil = buildSculptedTube(spiralPts, {
    tubularSegments: 22,
    radialSegments: 8,
    radiusFn: (t) => outerR * (0.22 - 0.08 * t),
    bevelFactor: 0.34,
    aspect: [1.0, 0.85],
    fluted: true,
    uScale: 0.5,
    vScale: 1.8,
  });
  parts.push(coil);

  // 3. Stepped octagonal bronze center jewel boss (faceted relief ring, NOT a smooth egg!)
  const innerRing = new THREE.TorusGeometry(outerR * 0.24, outerR * 0.075, 6, 8);
  innerRing.translate(0, 0, depth * 0.54);
  parts.push(innerRing);

  const centerCap = new THREE.CylinderGeometry(outerR * 0.12, outerR * 0.20, depth * 0.24, 8);
  centerCap.rotateX(Math.PI / 2);
  centerCap.translate(0, 0, depth * 0.58);
  parts.push(centerCap);

  const merged = mergeClean(parts);
  if (tiltY !== 0) merged.rotateY(tiltY);
  merged.translate(cx, cy, cz);
  return merged;
}

/**
 * Build an ornate stepped cast-bronze Ruyi trefoil cloud-rosette keystone (`ExtrudeGeometry`
 * with stepped concentric beveled borders & carved radial lotus petals — zero smooth spheres!).
 */
function buildRuyiKeystoneRosette(cx: number, cy: number, cz: number, scale: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Heavy trefoil Ruyi shield extruded in thick beveled cast bronze
  const shape = new THREE.Shape();
  const pts = 40;
  for (let i = 0; i <= pts; i++) {
    const a = (i / pts) * Math.PI * 2;
    // Classic Chinese 3-lobe Ruyi cloud outline (plump upper crown + twin cheek volutes + tapered waist)
    const r =
      scale *
      (0.86 +
        0.22 * Math.cos(3 * a - Math.PI * 0.5) +
        0.09 * Math.cos(6 * a));
    const px = Math.cos(a) * r * 1.12;
    const py = Math.sin(a) * r * 0.92;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  const shield = new THREE.ExtrudeGeometry(shape, {
    depth: 0.54 * scale,
    bevelEnabled: true,
    bevelThickness: 0.14 * scale,
    bevelSize: 0.11 * scale,
    bevelSegments: 2,
    curveSegments: 10,
  });
  shield.translate(0, 0, -0.22 * scale);
  parts.push(shield);

  // Raised stepped concentric Ruyi inner relief frame + carved spiral eye
  const innerShape = new THREE.Shape();
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    const r = scale * 0.56 * (0.9 + 0.16 * Math.cos(3 * a - Math.PI * 0.5));
    const px = Math.cos(a) * r * 1.08;
    const py = Math.sin(a) * r * 0.90;
    if (i === 0) innerShape.moveTo(px, py);
    else innerShape.lineTo(px, py);
  }
  const innerPlate = new THREE.ExtrudeGeometry(innerShape, {
    depth: 0.34 * scale,
    bevelEnabled: true,
    bevelThickness: 0.10 * scale,
    bevelSize: 0.08 * scale,
    bevelSegments: 2,
    curveSegments: 8,
  });
  innerPlate.translate(0, 0, 0.24 * scale);
  parts.push(innerPlate);

  // Carved radial lotus-petal bezel + stepped octagonal core rosette
  const bezel = new THREE.TorusGeometry(scale * 0.38, scale * 0.09, 6, 12);
  bezel.translate(0, 0, 0.56 * scale);
  parts.push(bezel);

  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const petal = new THREE.BoxGeometry(scale * 0.14, scale * 0.34, scale * 0.16);
    petal.rotateZ(a);
    petal.translate(Math.cos(a + Math.PI * 0.5) * scale * 0.26, Math.sin(a + Math.PI * 0.5) * scale * 0.26, 0.54 * scale);
    parts.push(petal);
  }

  const core = new THREE.CylinderGeometry(scale * 0.16, scale * 0.24, scale * 0.24, 8);
  core.rotateX(Math.PI / 2);
  core.translate(0, 0, 0.62 * scale);
  parts.push(core);

  const merged = mergeClean(parts);
  merged.translate(cx, cy, cz);
  return merged;
}

/**
 * Sculpt one monumental solid cast-bronze openwork cloud-scroll & Ruyi plinth arch bay (`y = 2.6..9.6 m`).
 * Directly modeled on the heavy baroque bronze-stone relief arches in `scene_pagoda_realm.jpg`:
 *   - Thick extruded beveled openwork ogee/cloud-scroll arch spandrel with deep shadow cavity behind
 *   - Heavy fluted double-ridged 3D scrolling bronze volute moldings (NO thin bent sheet ribbons!)
 *   - Real multi-turn carved spiral volute coils & Ruyi rosette keystone (ZERO smooth oval eggs!)
 *   - Heavy stepped architectural cast-bronze buttress piers framing each bay
 */
function buildCloudScrollArchBay(radius: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Solid beveled cast-bronze openwork spandrel arch frame recessed cleanly behind the high-relief scrolls!
  const spandrel = new THREE.Shape();
  spandrel.moveTo(-2.55, 2.65);
  spandrel.lineTo(-2.55, 9.25);
  spandrel.lineTo(2.55, 9.25);
  spandrel.lineTo(2.55, 2.65);
  spandrel.lineTo(1.78, 2.65);
  // Generous lobed openwork cloud-arch void so sweeping bronze scroll ribs cast dramatic shadow depth!
  spandrel.bezierCurveTo(1.85, 5.25, 1.48, 7.05, 0.0, 7.38);
  spandrel.bezierCurveTo(-1.48, 7.05, -1.85, 5.25, -1.78, 2.65);
  spandrel.closePath();

  const archFrame = new THREE.ExtrudeGeometry(spandrel, {
    depth: 0.64,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.12,
    bevelSegments: 2,
    curveSegments: 14,
  });
  archFrame.translate(0, 0, radius - 0.14);
  parts.push(archFrame);

  // Heavy fluted scrolling relief molding helper (chunky architectural bronze, never thin ribbons!)
  const pushFlutedScroll = (
    pts: [number, number, number][],
    r0: number,
    rMid: number,
    r1: number,
  ) => {
    parts.push(
      buildSculptedTube(
        pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
        {
          tubularSegments: 24,
          radialSegments: 12,
          radiusFn: (t) => {
            const bell = Math.sin(t * Math.PI);
            return THREE.MathUtils.lerp(r0, r1, t) + (rMid - (r0 + r1) * 0.5) * bell;
          },
          bevelFactor: 0.34,
          aspect: [1.0, 0.92],
          fluted: true,
          uScale: 0.55,
          vScale: 1.35,
          occFn: (t) => 0.48 + 0.52 * Math.sin(t * Math.PI * 0.85),
        },
      ),
    );
  };

  // 2. Symmetric thick fluted double-volute cast-bronze cloud scrolls proudly projecting in high relief!
  for (const s of [-1, 1]) {
    // Primary colossal sweeping arch molding tracing the openwork arch edge & curling into a tight upper volute
    pushFlutedScroll(
      [
        [s * 2.24, 2.75, radius + 0.98],
        [s * 2.08, 4.55, radius + 1.24],
        [s * 1.62, 6.28, radius + 1.32],
        [s * 0.78, 7.22, radius + 1.26],
        [s * 0.44, 6.65, radius + 1.34],
        [s * 0.94, 6.45, radius + 1.38],
      ],
      0.56,
      0.52,
      0.30,
    );

    // Secondary bold flanking S-scroll cloud wave cresting along the spandrel shoulder
    pushFlutedScroll(
      [
        [s * 2.38, 6.95, radius + 1.05],
        [s * 1.98, 8.12, radius + 1.28],
        [s * 1.28, 8.65, radius + 1.32],
        [s * 0.68, 8.32, radius + 1.22],
      ],
      0.40,
      0.44,
      0.26,
    );

    // Thick projecting lower cloud-foot volute anchoring arch into stepped plinth apron
    pushFlutedScroll(
      [
        [s * 1.72, 2.72, radius + 0.88],
        [s * 1.54, 4.18, radius + 1.46],
        [s * 1.18, 4.78, radius + 1.56],
        [s * 0.98, 4.12, radius + 1.48],
      ],
      0.46,
      0.46,
      0.28,
    );

    // Real carved multi-turn bronze spiral volute medallions (replaces smooth oval eggs!)
    parts.push(buildCarvedBronzeVolute(s * 1.28, 4.46, radius + 1.42, 0.56, 0.48, s, s * 0.18));
    parts.push(buildCarvedBronzeVolute(s * 1.08, 6.68, radius + 1.30, 0.44, 0.42, -s, s * 0.14));
    parts.push(buildCarvedBronzeVolute(s * 1.76, 8.15, radius + 1.24, 0.38, 0.36, s, s * 0.16));
  }

  // 3. Ornate Central Cast-Bronze Ruyi Keystone Rosette crowning the arch!
  parts.push(buildRuyiKeystoneRosette(0, 7.82, radius + 1.18, 0.98));

  // 4. Heavy Stepped Cast-Bronze Architectural Buttress Pier framing bay corner (solid monumental weight!)
  const pierLower = new THREE.BoxGeometry(1.12, 3.2, 1.48);
  pierLower.translate(2.58, 4.2, radius + 0.72);
  parts.push(pierLower);

  const pierUpper = new THREE.BoxGeometry(0.92, 3.6, 1.22);
  pierUpper.translate(2.58, 7.35, radius + 0.64);
  parts.push(pierUpper);

  // Flanged stepped pier capital & molded collar rings
  const pierCap1 = new THREE.BoxGeometry(1.26, 0.38, 1.58);
  pierCap1.translate(2.58, 5.75, radius + 0.76);
  parts.push(pierCap1);

  const pierCap2 = new THREE.BoxGeometry(1.34, 0.46, 1.66);
  pierCap2.translate(2.58, 9.12, radius + 0.78);
  parts.push(pierCap2);

  // Carved bronze volute corbel bracket crowning the corner buttress pier
  parts.push(buildCarvedBronzeVolute(2.58, 7.95, radius + 1.26, 0.44, 0.40, 1, 0));

  return mergeClean(parts);
}

/**
 * Sculpt one monumental 4.2 m Vajra Guardian / Lokapala Warrior Statue perched on a carved cloud pedestal
 * wielding a tall 5.8 m ritual halberd/khakkhara staff jutting dramatically against the pale sky.
 * Uses faceted cast-bronze layered lamellar armor plates & ridged pauldrons (no smooth spheres!).
 */
function buildGuardianStatue(poseSign: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Stepped octagonal carved lotus-cloud pedestal cantilevered outward
  const pedBase = new THREE.CylinderGeometry(0.96, 1.28, 0.76, 10);
  pedBase.translate(0, 0.38, 0);
  parts.push(pedBase);

  const pedRim = new THREE.CylinderGeometry(1.16, 1.04, 0.32, 12);
  pedRim.translate(0, 0.78, 0);
  parts.push(pedRim);

  // 2. Armored warrior legs + layered flared lamellar battle tassets
  for (const s of [-1, 1]) {
    const leg = new THREE.CylinderGeometry(0.24, 0.29, 1.35, 8);
    leg.rotateZ(s * 0.14);
    leg.translate(s * 0.36, 1.38, 0.08);
    parts.push(leg);
  }
  const skirtLower = new THREE.CylinderGeometry(0.68, 0.98, 0.72, 10);
  skirtLower.translate(0, 1.38, 0.04);
  parts.push(skirtLower);

  const skirtUpper = new THREE.CylinderGeometry(0.58, 0.80, 0.62, 10);
  skirtUpper.translate(0, 1.88, 0.05);
  parts.push(skirtUpper);

  // 3. Broad Tang/Song angular cuirass torso + heavy carved waist belt + faceted breastplate & dragon pauldrons
  const torso = new THREE.CylinderGeometry(0.74, 0.56, 1.38, 8);
  torso.scale(1.14, 1.0, 0.82);
  torso.translate(0, 2.68, 0.05);
  parts.push(torso);

  const belt = new THREE.CylinderGeometry(0.76, 0.76, 0.28, 10);
  belt.scale(1.12, 1.0, 0.88);
  belt.translate(0, 2.12, 0.06);
  parts.push(belt);

  const chestPlate = new THREE.CylinderGeometry(0.32, 0.44, 0.48, 6);
  chestPlate.rotateX(Math.PI / 2);
  chestPlate.scale(1.22, 0.96, 0.55);
  chestPlate.translate(0, 2.78, 0.44);
  parts.push(chestPlate);

  for (const s of [-1, 1]) {
    // Tiered angular cast-bronze beast-mask shoulder pauldron (faceted octagons + flanged wing fin)
    const pauldron = new THREE.CylinderGeometry(0.36, 0.54, 0.56, 7);
    pauldron.rotateZ(-s * 0.58);
    pauldron.translate(s * 0.82, 3.16, 0.08);
    parts.push(pauldron);

    const shoulderFang = new THREE.ConeGeometry(0.18, 0.58, 5);
    shoulderFang.rotateZ(-s * 0.82);
    shoulderFang.translate(s * 1.12, 3.40, 0.08);
    parts.push(shoulderFang);
  }

  // 4. Fierce crested warrior head + flared helmet brim + tall horned Buddhist guardian crown
  const head = new THREE.CylinderGeometry(0.30, 0.34, 0.62, 8);
  head.translate(0, 3.66, 0.10);
  parts.push(head);

  const helmBrim = new THREE.CylinderGeometry(0.42, 0.54, 0.24, 8);
  helmBrim.translate(0, 3.86, 0.08);
  parts.push(helmBrim);

  const crown = new THREE.ConeGeometry(0.28, 0.80, 6);
  crown.translate(0, 4.30, 0.06);
  parts.push(crown);

  for (const s of [-1, 1]) {
    const horn = new THREE.ConeGeometry(0.11, 0.54, 5);
    horn.rotateZ(-s * 0.58);
    horn.translate(s * 0.34, 4.06, 0.06);
    parts.push(horn);
  }

  // 5. Raised weapon arm + guard arm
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

  // 6. Iconic billowing celestial ribbon scarf (`飘带`) arching behind the guardian's shoulders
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

  // 7. Towering 5.8 m Ritual Vajra Halberd / Khakkhara Staff angling boldly outward against the sky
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

  const finialRing = new THREE.TorusGeometry(0.36, 0.07, 7, 12);
  finialRing.applyQuaternion(staffQuat);
  finialRing.translate(staffEnd.x, staffEnd.y, staffEnd.z);
  parts.push(finialRing);

  const finialSpike = new THREE.ConeGeometry(0.14, 0.74, 6);
  finialSpike.applyQuaternion(staffQuat);
  const tipPos = staffEnd.clone().addScaledVector(staffDir.clone().normalize(), 0.55);
  finialSpike.translate(tipPos.x, tipPos.y, tipPos.z);
  parts.push(finialSpike);

  return mergeClean(parts);
}

/**
 * Create the monumental 45.2-meter Carved Bronze-Jade Mani-Wheel Pagoda (`浮屠界青铜巨塔`).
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

    // Deeply recessed inner core cylinder behind openwork cloud-scroll arches (dark brooding shadow voids!)
    const innerCore = new THREE.CylinderGeometry(5.25, 5.85, 6.8, 32);
    innerCore.translate(0, 6.2, 0);
    baseParts.push(innerCore);

    const baseGeo = mergeClean(baseParts);
    group.add(tagMesh(baseGeo, 'pagodaBronzeScroll', 'pagoda_plinth_core', { uvRepeat: [3, 2] }));
  }

  // -------------------------------------------------------------------------
  // TIER 1: Monumental Solid Cast-Bronze Openwork Cloud-Scroll & Ruyi Arches (y = 2.6..9.6 m)
  // -------------------------------------------------------------------------
  {
    const singleBay = buildCloudScrollArchBay(6.05);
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
    const lowerLip = new THREE.CylinderGeometry(6.85, 7.12, 0.76, 48);
    lowerLip.translate(0, 9.65, 0);
    corniceParts.push(lowerLip);

    const beadRing = new THREE.TorusGeometry(6.62, 0.25, 10, 48);
    beadRing.rotateX(Math.PI / 2);
    beadRing.translate(0, 10.12, 0);
    corniceParts.push(beadRing);

    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const dent = new THREE.BoxGeometry(0.42, 0.46, 0.62);
      dent.rotateY(-a);
      dent.translate(Math.cos(a) * 6.92, 9.52, Math.sin(a) * 6.92);
      corniceParts.push(dent);
    }

    const upperCap = new THREE.CylinderGeometry(6.68, 6.18, 0.85, 48);
    upperCap.translate(0, 15.05, 0);
    corniceParts.push(upperCap);

    const upperBead = new THREE.TorusGeometry(6.50, 0.26, 10, 48);
    upperBead.rotateX(Math.PI / 2);
    upperBead.translate(0, 15.48, 0);
    corniceParts.push(upperBead);

    group.add(tagMesh(mergeClean(corniceParts), 'pagodaBronzeScroll', 'pagoda_sutra_cornices', { uvRepeat: [4, 1] }));

    // HERO SUTRA INSCRIPTION DRUM — crisp cylindrical UV wrap for Q3 `carvedScriptRelief('sutraDrum')`!
    const drumGeo = normalizeGeo(new THREE.CylinderGeometry(5.96, 6.26, 4.65, 72, 1, true));
    drumGeo.translate(0, 12.48, 0);
    group.add(tagMesh(drumGeo, 'pagodaSutraDrum', 'pagoda_sutra_drum', { uvRepeat: [4, 1] }));
  }

  // -------------------------------------------------------------------------
  // TIER 3: Guardian Statue Gallery + Embossed Cloud Frieze Drum (y = 15.4..22.2 m)
  // -------------------------------------------------------------------------
  {
    const friezeGeo = normalizeGeo(new THREE.CylinderGeometry(5.28, 5.56, 5.15, 64, 1, true));
    friezeGeo.translate(0, 18.25, 0);
    group.add(tagMesh(friezeGeo, 'pagodaCloudFrieze', 'pagoda_cloud_frieze_drum', { uvRepeat: [3, 1] }));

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

    group.add(tagMesh(mergeClean(tier3Trim), 'pagodaBronzeScroll', 'pagoda_tier3_trim', { uvRepeat: [4, 2] }));

    const guardianGeos: THREE.BufferGeometry[] = [];
    const guardianAngles = [
      Math.PI * 0.34,
      Math.PI * 0.04,
      Math.PI * 0.76,
      Math.PI * 1.12,
      Math.PI * 1.46,
      Math.PI * 1.76,
    ];
    for (let i = 0; i < guardianAngles.length; i++) {
      const ang = guardianAngles[i];
      const poseSign = i % 2 === 0 ? 1 : -1;
      const stat = buildGuardianStatue(poseSign);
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

    const shaftGeo = normalizeGeo(new THREE.CylinderGeometry(rTop, rBottom, stupaH, 56, 1, true));
    shaftGeo.translate(0, stupaBaseY + stupaH * 0.5, 0);
    group.add(tagMesh(shaftGeo, 'pagodaUpperStupa', 'pagoda_upper_stupa_shaft', { uvRepeat: [2, 3] }));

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

    group.add(tagMesh(mergeClean(collarParts), 'pagodaBronzeScroll', 'pagoda_stupa_collars', { uvRepeat: [3, 2] }));

    // 11 tiers × 24 radial upcurved carved eave-bracket teeth (InstancedMesh)
    const bracketParts: THREE.BufferGeometry[] = [];
    const arm = new THREE.BoxGeometry(0.34, 0.48, 1.05);
    arm.translate(0, 0.06, 0.48);
    bracketParts.push(arm);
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

    // 11 tiers × 12 miniature projecting Buddha niche canopies (InstancedMesh)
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
