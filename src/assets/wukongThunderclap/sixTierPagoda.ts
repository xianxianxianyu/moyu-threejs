import * as THREE from 'three';
import {
  Parts,
  T,
  lathe,
  prism,
  rbox,
  roofGeometry,
  roofLine,
  roofSnowPillowGeometry,
  tagAsset,
  taperedTube,
  type RoofFace,
  type RoofOpts,
} from './util';

/**
 * Towering 6-Tier Octagonal Snow-Capped Buddhist Pagoda (六层八角雪檐佛塔):
 * Directly anchored to the monumental central silhouette of `scene_thunderclap.jpg`:
 *  - Stepped octagonal granite Sumeru terrace base (须弥座)
 *  - 6 tapering octagonal stories with carved masonry gallery walls, timber corner pilasters,
 *    recessed arched Buddhist niches, bracket belts (斗拱), upturned 8-sided flying eaves (飞檐),
 *    hanging corner bronze wind-bells (风铎), and crisp white snow-pillow roof caps on every tier
 *  - Slender multi-ring ornate bronze finial spire (相轮塔刹) piercing the winter sky
 * Origin: center bottom of octagonal base at y = 0.
 */
export function createSixTierPagoda(): THREE.Group {
  const p = new Parts();
  const sides = 8;
  const rotOffset = Math.PI / 8;

  // 1. Heavy 2-step octagonal granite Sumeru plinth (须弥座, h = 2.6 m)
  p.add('graniteDark', prism(sides, 5.9, 0.78, 0.04, rotOffset), T(0, 0, 0));
  p.add('graniteCarved', prism(sides, 5.38, 1.15, 0.035, rotOffset), T(0, 0.78, 0));
  p.add('graniteDark', prism(sides, 5.65, 0.4, 0.035, rotOffset), T(0, 1.93, 0));
  p.add('snowDrift', prism(sides, 5.5, 0.12, 0.04, rotOffset), T(0, 2.31, 0));
  p.add('graniteCarved', prism(sides, 4.8, 0.4, 0.03, rotOffset), T(0, 2.33, 0));

  // 2. Exactly 6 tapering octagonal pagoda stories (tier 0..5)
  const tierSpecs = [
    { wallR: 4.25, wallH: 2.65, eaveR: 6.1, roofH: 1.38, lift: 0.54, flare: 0.4 },
    { wallR: 3.85, wallH: 2.45, eaveR: 5.6, roofH: 1.28, lift: 0.5, flare: 0.36 },
    { wallR: 3.46, wallH: 2.28, eaveR: 5.12, roofH: 1.2, lift: 0.46, flare: 0.33 },
    { wallR: 3.1, wallH: 2.12, eaveR: 4.66, roofH: 1.12, lift: 0.42, flare: 0.3 },
    { wallR: 2.76, wallH: 1.98, eaveR: 4.22, roofH: 1.06, lift: 0.39, flare: 0.28 },
    { wallR: 2.42, wallH: 1.85, eaveR: 3.85, roofH: 1.44, lift: 0.48, flare: 0.32 },
  ];

  let curY = 2.7;
  for (let ti = 0; ti < tierSpecs.length; ti++) {
    const spec = tierSpecs[ti];
    const isTop = ti === tierSpecs.length - 1;
    const nextWallR = isTop ? 0.52 : tierSpecs[ti + 1].wallR * 0.98;

    // Octagonal masonry wall core (dark carved stone/brick)
    p.add('graniteDark', prism(sides, spec.wallR, spec.wallH, 0.03, rotOffset), T(0, curY, 0));

    // Corner timber pilasters, bracket bands (斗拱), and recessed dark arched niche reliefs
    const apothem = spec.wallR * Math.cos(Math.PI / sides);
    for (let si = 0; si < sides; si++) {
      const cornerA = rotOffset + (si / sides) * Math.PI * 2;
      const cx = Math.cos(cornerA) * (spec.wallR - 0.06);
      const cz = Math.sin(cornerA) * (spec.wallR - 0.06);
      p.add(
        'timberDark',
        new THREE.CylinderGeometry(0.14, 0.16, spec.wallH, 8),
        T(cx, curY + spec.wallH * 0.5, cz),
      );

      // Mid-face arched window / Buddhist shrine niche frame
      const faceA = cornerA + Math.PI / sides;
      const fx = Math.cos(faceA) * (apothem + 0.02);
      const fz = Math.sin(faceA) * (apothem + 0.02);
      const faceRotY = Math.atan2(fx, fz);
      const nicheW = spec.wallR * 0.34;
      const nicheH = spec.wallH * 0.54;
      p.add('timberDark', rbox(nicheW, nicheH, 0.16, 0.02), T(fx, curY + spec.wallH * 0.18, fz, 0, faceRotY, 0));
      p.add('graniteCarved', rbox(nicheW + 0.24, 0.14, 0.22, 0.015), T(fx, curY + spec.wallH * 0.18 + nicheH, fz, 0, faceRotY, 0));

      // Bracket set belt (斗拱) just below each sweeping eave
      const bx = Math.cos(faceA) * (apothem + 0.26);
      const bz = Math.sin(faceA) * (apothem + 0.26);
      p.add('timberAged', rbox(spec.wallR * 0.56, 0.28, 0.52, 0.02), T(bx, curY + spec.wallH - 0.24, bz, 0, faceRotY, 0));
    }

    // Sweeping 8-sided upturned Chinese flying-eave roof (八角飞檐)
    const eaveBaseY = curY + spec.wallH - 0.16;
    const roofOpts: RoofOpts = {
      baseY: eaveBaseY,
      height: spec.roofH,
      power: isTop ? 1.48 : 1.62,
      lift: spec.lift,
      flare: spec.flare,
      thickness: 0.22,
    };
    const faces: RoofFace[] = [];
    for (let si = 0; si < sides; si++) {
      const a0 = rotOffset + (si / sides) * Math.PI * 2;
      const a1 = rotOffset + ((si + 1) / sides) * Math.PI * 2;
      faces.push({
        P0: new THREE.Vector2(Math.cos(a0) * spec.eaveR, Math.sin(a0) * spec.eaveR),
        P1: new THREE.Vector2(Math.cos(a1) * spec.eaveR, Math.sin(a1) * spec.eaveR),
        Q0: new THREE.Vector2(Math.cos(a0) * nextWallR, Math.sin(a0) * nextWallR),
        Q1: new THREE.Vector2(Math.cos(a1) * nextWallR, Math.sin(a1) * nextWallR),
      });
    }

    const rg = roofGeometry(faces, roofOpts, 8, 6);
    for (const g of rg.tops) p.add('roofSlate', g);
    for (const g of rg.undersides) p.add('timberDark', g);
    for (const g of rg.edges) p.add('timberAged', g);

    // Crisp bright white sculpted snow-pillow cap crowning EVERY SINGLE TIER (6 snow bands!)
    for (const sg of roofSnowPillowGeometry(faces, roofOpts, 0.19 - ti * 0.012, 0.05, 8, 5)) {
      p.add('roofSnow', sg);
    }

    // Corner hip ridges & hanging bronze eave wind-bells (风铎) on all 8 upturned corners
    for (const f of faces) {
      const hipPts = roofLine(f, roofOpts, 1, 0, 1, 0.08, 7);
      p.add('roofSlate', taperedTube(new THREE.CatmullRomCurve3(hipPts), 8, 5, (t) => 0.085 - 0.025 * t));
      const tip = hipPts[0];
      p.add('bronzeAged', new THREE.ConeGeometry(0.075, 0.24, 6), T(tip.x, tip.y - 0.28, tip.z));
    }

    // Slight balcony ledge / collar above roof before next tier wall
    curY = eaveBaseY + spec.roofH - 0.06;
    if (!isTop) {
      p.add('graniteCarved', prism(sides, nextWallR + 0.28, 0.24, 0.02, rotOffset), T(0, curY - 0.08, 0));
    }
  }

  // 3. Tall Ornate Bronze Finial Spire (塔刹 — 覆钵 + 九重相轮 + 宝盖 + 宝珠尖, h = 6.9 m)
  const spireBaseY = curY - 0.05;
  // Inverted lotus dome (覆钵) + octagonal collar
  p.add('graniteCarved', prism(sides, 0.92, 0.34, 0.025, rotOffset), T(0, spireBaseY, 0));
  const fubo = lathe(
    [
      [0.78, 0],
      [0.86, 0.32],
      [0.72, 0.72],
      [0.44, 1.05],
      [0.24, 1.28],
    ],
    16,
  );
  p.add('bronzeAged', fubo, T(0, spireBaseY + 0.32, 0));
  // Central bronze mast piercing upward
  p.add('bronzeAged', new THREE.CylinderGeometry(0.055, 0.14, 5.4, 12), T(0, spireBaseY + 1.2 + 2.7, 0));
  // 9 stacked sacred bronze rings (九重相轮)
  for (let r = 0; r < 9; r++) {
    const ry = spireBaseY + 1.75 + r * 0.36;
    const rad = 0.42 - r * 0.032;
    p.add('bronzeGold', new THREE.TorusGeometry(rad, 0.042, 8, 16), T(0, ry, 0, Math.PI / 2, 0, 0));
  }
  // Lotus canopy disc (宝盖) + crowning flame jewel (宝珠)
  p.add('bronzeGold', lathe([[0.46, 0], [0.54, 0.08], [0.22, 0.24], [0.1, 0.42]], 14), T(0, spireBaseY + 5.12, 0));
  p.add('bronzeGold', lathe([[0.06, 0], [0.2, 0.24], [0.16, 0.56], [0.06, 0.98], [0.01, 1.38]], 14), T(0, spireBaseY + 5.48, 0));

  const root = p.build('sixTierSnowPagoda');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [new THREE.Vector3(0, 0, 0)];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    contacts.push(new THREE.Vector3(Math.cos(a) * 5.6, 0, Math.sin(a) * 5.6));
  }
  return tagAsset(root, { id: 'sixTierSnowPagoda', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}
