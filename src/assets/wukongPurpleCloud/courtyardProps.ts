import * as THREE from 'three';
import { PurpleCloudParts, lathe, noise3, prism, rbox, rng, T, tagAsset, taperedTube } from './util';

export interface StoneLanternResult {
  group: THREE.Group;
  flameLocalPos: THREE.Vector3;
}

/**
 * Carved Daoist Cloud-Scroll Stone Courtyard Lantern (紫云山石灯笼) — modeled on `petalfall_hamlet.jpg`.
 * Real-world height: 1.92 m, origin = bottom center of stepped stone plinth.
 */
export function createDaoistStoneLantern(): StoneLanternResult {
  const p = new PurpleCloudParts();

  // Stepped hexagonal plinth with carved cloud-scroll cornice
  p.add('stoneCarved', prism(6, 0.44, 0.16, 0.02), T(0, 0, 0));
  p.add('stoneCarved', prism(6, 0.34, 0.14, 0.02), T(0, 0.16, 0));
  p.add(
    'stoneCarved',
    lathe(
      [
        [0, 0],
        [0.24, 0],
        [0.16, 0.14],
        [0.13, 0.56],
        [0.18, 0.70],
        [0.34, 0.78],
        [0.36, 0.88],
        [0, 0.88],
      ],
      18,
    ),
    T(0, 0.30, 0),
  );

  // Pierced 6-pillar lantern chamber (火袋)
  const chamberBot = 1.18;
  const chamberH = 0.36;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    p.add('stoneCarved', new THREE.BoxGeometry(0.052, chamberH, 0.052), T(Math.cos(a) * 0.21, chamberBot + chamberH / 2, Math.sin(a) * 0.21, 0, -a, 0));
  }
  // Warm paper-lantern / oil flame core inside pierced chamber
  p.add('lanternGlow', new THREE.CylinderGeometry(0.11, 0.09, 0.26, 10), T(0, chamberBot + 0.18, 0));

  // Curved hexagonal pagoda cap (笠) + lotus-bud finial (宝珠)
  p.add('stoneCarved', prism(6, 0.46, 0.09, 0.02), T(0, chamberBot + chamberH, 0));
  p.add(
    'stoneCarved',
    lathe(
      [
        [0, 0],
        [0.44, 0],
        [0.32, 0.08],
        [0.18, 0.18],
        [0.09, 0.24],
        [0.11, 0.30],
        [0.07, 0.38],
        [0.0, 0.44],
      ],
      18,
    ),
    T(0, chamberBot + chamberH + 0.07, 0),
  );

  const group = p.build('daoistStoneLantern');
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  group.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-0.38, 0, -0.38), new THREE.Vector3(0.38, 1.95, 0.38))];
  tagAsset(group, { id: 'daoistStoneLantern', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.32, 0, 0),
    new THREE.Vector3(-0.32, 0, 0),
    new THREE.Vector3(0, 0, 0.32),
    new THREE.Vector3(0, 0, -0.32),
  ]);
  return { group, flameLocalPos: new THREE.Vector3(0, chamberBot + 0.18, 0) };
}

export interface BronzeBrazierResult {
  group: THREE.Group;
  emberLocalPos: THREE.Vector3;
}

/**
 * Ornate Antique Bronze Tripod Daoist Incense Brazier (青铜三足鼎炉).
 * Real-world height: 1.18 m (0.38 m carved stone plinth + 0.80 m hammered bronze tripod cauldron).
 */
export function createBronzeIncenseBrazier(): BronzeBrazierResult {
  const p = new PurpleCloudParts();

  // Carved octagonal stone pedestal
  p.add('stoneCarved', prism(8, 0.56, 0.14, 0.02), T(0, 0, 0));
  p.add('stoneCarved', prism(8, 0.48, 0.24, 0.02), T(0, 0.14, 0));

  // 3 sturdy curved bronze tripod legs
  const legBaseY = 0.38;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const legCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * 0.34, legBaseY, s * 0.34),
      new THREE.Vector3(c * 0.31, legBaseY + 0.16, s * 0.31),
      new THREE.Vector3(c * 0.24, legBaseY + 0.34, s * 0.24),
    ]);
    p.add('antiqueBronze', taperedTube(legCurve, 12, 8, (t) => 0.068 * (1 - 0.25 * t)));
  }

  // Deep belly cauldron bowl with embossed rim bands
  p.add(
    'antiqueBronze',
    lathe(
      [
        [0, 0],
        [0.18, 0.02],
        [0.34, 0.12],
        [0.39, 0.26],
        [0.35, 0.40],
        [0.41, 0.45],
        [0.40, 0.49],
        [0.33, 0.49],
        [0.31, 0.38],
        [0, 0.34],
      ],
      28,
    ),
    T(0, legBaseY + 0.24, 0),
  );

  // Paired upright dragon-ear handles (立耳)
  for (const sx of [-1, 1]) {
    const ear = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.37, legBaseY + 0.58, 0),
      new THREE.Vector3(sx * 0.48, legBaseY + 0.74, 0),
      new THREE.Vector3(sx * 0.42, legBaseY + 0.88, 0),
      new THREE.Vector3(sx * 0.34, legBaseY + 0.72, 0),
    ]);
    p.add('antiqueBronze', taperedTube(ear, 14, 7, () => 0.032));
  }

  // Glowing ember / incense ash bed inside cauldron rim
  p.add('lanternGlow', new THREE.CylinderGeometry(0.28, 0.26, 0.05, 16), T(0, legBaseY + 0.66, 0));

  const group = p.build('bronzeIncenseBrazier');
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  group.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-0.52, 0, -0.52), new THREE.Vector3(0.52, 1.25, 0.52))];
  tagAsset(group, { id: 'bronzeIncenseBrazier', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.45, 0, 0),
    new THREE.Vector3(-0.45, 0, 0),
    new THREE.Vector3(0, 0, 0.45),
    new THREE.Vector3(0, 0, -0.45),
  ]);
  return { group, emberLocalPos: new THREE.Vector3(0, legBaseY + 0.72, 0) };
}

/**
 * Stratified angular weathered mountain granite boulder (smooth welded geometry — zero flat facets!).
 */
export function createWeatheredBoulder(rx: number, ry: number, rz: number, seed: number): THREE.Group {
  const r = rng(seed);
  // Indexed SphereGeometry keeps shared vertices welded during displacement so computeVertexNormals()
  // yields smooth organic rock ridges rather than faceted low-poly triangles!
  const geo = new THREE.SphereGeometry(1, 32, 22);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const o1 = r.range(0, 40);
  const o2 = r.range(0, 40);
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const dir = v.clone().normalize();
    const n1 = noise3(dir.x * 1.55 + o1, dir.y * 2.15 + o2, dir.z * 1.55 + o1);
    const n2 = noise3(dir.x * 3.8 + o2, dir.y * 3.8, dir.z * 3.8 + o1);
    const strata = 0.075 * Math.sin(dir.y * 8.5 + n1 * 2.2);
    // Subtle angular bevel flattening along 3 natural rock cleavage directions
    const cleave = Math.abs(dir.x * 0.6 + dir.y * 0.8) * 0.14;
    const disp = 1 + 0.30 * n1 + 0.12 * n2 + strata - cleave;
    v.copy(dir).multiplyScalar(disp);
    if (v.y < -0.22) v.y = -0.22 + (v.y + 0.22) * 0.38;
    pos.setXYZ(i, v.x * rx, (v.y + 0.42) * ry, v.z * rz);
  }
  geo.computeVertexNormals();

  const p = new PurpleCloudParts();
  p.add('flagstone', geo);
  const group = p.build(`boulder_${seed}`);
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  group.userData.embedMax = 0.75;
  group.userData.organic = true;
  tagAsset(group, { id: `boulder_${seed}`, version: 1, realDims: [size.x, size.y, size.z] }, [new THREE.Vector3(0, 0, 0)]);
  return group;
}

/**
 * Dry-laid mountain cobblestone retaining wall (乱石墙) — modeled on `cloudnest_peak.jpg`.
 */
export function createDryStoneWall(length: number, height: number, seed: number): THREE.Group {
  const r = rng(seed);
  const p = new PurpleCloudParts();

  // Solid recessed stone core preventing light leaks between cobbles
  p.add('flagstone', rbox(length, height * 0.92, 0.56, 0.03), T(0, -0.05, 0));

  // Layered irregular cobbles protruding across front and top crest
  const rows = Math.max(3, Math.round(height / 0.26));
  const rowH = height / rows;
  for (let row = 0; row < rows; row++) {
    let x = -length / 2 + 0.15;
    while (x < length / 2 - 0.15) {
      const w = r.range(0.32, 0.58);
      const h = rowH * r.range(0.84, 1.12);
      const d = r.range(0.62, 0.74);
      const cx = Math.min(length / 2 - w / 2, x + w / 2);
      p.add(
        row % 2 === 0 ? 'flagstone' : 'stoneCarved',
        rbox(w, h, d, 0.045),
        T(cx, row * rowH - 0.02 + r.range(-0.02, 0.02), r.range(-0.04, 0.05), r.range(-0.05, 0.05), r.range(-0.08, 0.08), r.range(-0.05, 0.05)),
      );
      x += w * 0.92;
    }
  }
  // Flat coping capstones along wall top
  const caps = Math.max(3, Math.round(length / 0.95));
  for (let i = 0; i < caps; i++) {
    const cx = -length / 2 + ((i + 0.5) * length) / caps;
    p.add('stoneCarved', rbox(length / caps + 0.04, 0.10, 0.78, 0.025), T(cx, height - 0.04, 0));
  }

  const group = p.build(`dryStoneWall_${seed}`);
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  group.userData.embedMax = 0.45;
  tagAsset(group, { id: `dryStoneWall_${seed}`, version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(-length * 0.4, 0, 0),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(length * 0.4, 0, 0),
  ]);
  return group;
}

/**
 * Traditional Dark Timber Daoist Courtyard Balustrade with lotus-bud finials (望柱) — modeled on `valley_blooms.jpg`.
 */
export function createTimberBalustrade(length: number, bays = 3): THREE.Group {
  const p = new PurpleCloudParts();
  const H = 0.96;

  // Posts with carved lotus-bud cap finials
  for (let i = 0; i <= bays; i++) {
    const x = -length / 2 + (i / bays) * length;
    p.add('stoneCarved', rbox(0.22, 0.14, 0.22, 0.015), T(x, -0.04, 0));
    p.add('darkPavilionTimber', rbox(0.14, H, 0.14, 0.012), T(x, 0.08, 0));
    p.add(
      'darkPavilionTimber',
      lathe(
        [
          [0, 0],
          [0.08, 0],
          [0.095, 0.06],
          [0.065, 0.14],
          [0.0, 0.19],
        ],
        12,
      ),
      T(x, H + 0.08, 0),
    );
  }
  // Top handrail, middle & bottom horizontal rails + vertical balusters
  p.add('darkPavilionTimber', rbox(length + 0.12, 0.09, 0.12, 0.014), T(0, H - 0.06, 0));
  p.add('darkPavilionTimber', rbox(length, 0.06, 0.07, 0.01), T(0, H * 0.56, 0));
  p.add('darkPavilionTimber', rbox(length, 0.08, 0.09, 0.01), T(0, 0.18, 0));

  const bayLen = length / bays;
  for (let b = 0; b < bays; b++) {
    const x0 = -length / 2 + b * bayLen;
    for (let k = 1; k <= 3; k++) {
      p.add('darkPavilionTimber', new THREE.BoxGeometry(0.045, H - 0.24, 0.045), T(x0 + (k / 4) * bayLen, 0.18 + (H - 0.24) / 2, 0));
    }
  }

  const group = p.build('timberBalustrade');
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  group.userData.embedMax = 0.4;
  tagAsset(group, { id: 'timberBalustrade', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(-length * 0.45, 0, 0),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(length * 0.45, 0, 0),
  ]);
  return group;
}
