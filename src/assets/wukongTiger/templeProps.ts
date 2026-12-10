import * as THREE from 'three';
import {
  buildWeatheredBlock,
  fbm3,
  makeRoleMesh,
  mergeGeos,
  normalizeGeometry,
  rng,
  sculptDisplace,
  tagAsset,
  xform,
} from './util';

export interface BraziersBuild {
  group: THREE.Group;
  emberAnchors: THREE.Vector3[];
}

/**
 * Carved stone & antique bronze offering braziers flanking the lower parapet terrace (`y = 0.92 m`),
 * adding subtle flickering warm accents & rich bronze silhouette detail.
 */
export function createTempleBraziers(): BraziersBuild {
  const stoneGeos: THREE.BufferGeometry[] = [];
  const bronzeGeos: THREE.BufferGeometry[] = [];
  const glowGeos: THREE.BufferGeometry[] = [];
  const emberAnchors: THREE.Vector3[] = [];

  const placements: Array<[number, number, number]> = [
    [-3.15, 0.92, -6.12],
    [3.25, 0.92, -6.12],
    [-6.85, 0.92, -6.45],
    [6.85, 0.92, -6.35],
  ];

  placements.forEach(([x, y, z], idx) => {
    // Stepped carved stone pedestal (`h = 0.52 m`) flush on terrace
    const ped = buildWeatheredBlock(0.76, 0.52, 0.76, 300 + idx * 3, 0.015);
    xform(ped, [x, y + 0.26, z]);
    stoneGeos.push(ped);

    // Antique bronze lotus cauldron basin atop pedestal
    const cauldron = new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, 0.0),
        new THREE.Vector2(0.24, 0.02),
        new THREE.Vector2(0.18, 0.14),
        new THREE.Vector2(0.38, 0.34),
        new THREE.Vector2(0.42, 0.52),
        new THREE.Vector2(0.36, 0.6),
        new THREE.Vector2(0.29, 0.54),
        new THREE.Vector2(0.27, 0.36),
      ],
      18,
    );
    xform(cauldron, [x, y + 0.52, z]);
    bronzeGeos.push(normalizeGeometry(cauldron, (idx * 0.25) % 1));

    // Twin bronze ring handles
    for (const side of [-1, 1] as const) {
      const ear = new THREE.TorusGeometry(0.09, 0.022, 8, 14);
      xform(ear, [x + side * 0.42, y + 0.92, z], [0, Math.PI / 2, 0]);
      bronzeGeos.push(normalizeGeometry(ear, 0.6));
    }

    // Glowing ember coal bed nested inside cauldron
    const ember = new THREE.SphereGeometry(0.27, 12, 8);
    sculptDisplace(ember, (v) => {
      v.y *= 0.28;
      v.y += 0.03 * fbm3(v.x * 14 + idx, v.y * 10, v.z * 14, 2);
    });
    xform(ember, [x, y + 1.02, z]);
    glowGeos.push(normalizeGeometry(ember, 0.8));

    emberAnchors.push(new THREE.Vector3(x, y + 1.18, z));
  });

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(stoneGeos), 'templeAshlar', 'brazierPedestals', '#796a59'));
  group.add(makeRoleMesh(mergeGeos(bronzeGeos), 'bronze', 'brazierCauldrons', '#7a5e35'));
  group.add(
    makeRoleMesh(mergeGeos(glowGeos), 'altarGold', 'brazierEmbers', '#ff9d3b', {
      castShadow: false,
      receiveShadow: false,
    }),
  );
  tagAsset(group, 'templeBraziers', 'flush', [12.0, 1.35, 2.0]);
  return { group, emberAnchors };
}

/**
 * Woven rope-bound terracotta wine/blood jars perched on the right terrace ledge
 * (exact micro-storytelling detail from `blood_pool_4k.jpg`!).
 */
export function createTempleWineJars(): THREE.Group {
  const jarGeos: THREE.BufferGeometry[] = [];
  const silkGeos: THREE.BufferGeometry[] = [];

  const specs: Array<{ pos: [number, number, number]; scale: number; tilt: [number, number, number] }> = [
    { pos: [5.05, 0.92, -5.85], scale: 1.0, tilt: [0, 0.3, 0] },
    { pos: [5.78, 0.92, -6.12], scale: 0.84, tilt: [0.04, -0.5, -0.03] },
    { pos: [-6.12, 0.92, -6.08], scale: 0.92, tilt: [-0.03, 0.8, 0.02] },
  ];

  specs.forEach((sp, i) => {
    const profile = [
      new THREE.Vector2(0.01, 0.0),
      new THREE.Vector2(0.24, 0.01),
      new THREE.Vector2(0.36, 0.24),
      new THREE.Vector2(0.38, 0.48),
      new THREE.Vector2(0.26, 0.68),
      new THREE.Vector2(0.18, 0.76),
      new THREE.Vector2(0.22, 0.82),
      new THREE.Vector2(0.16, 0.84),
    ];
    const jar = new THREE.LatheGeometry(profile, 18);
    // Subtle hand-thrown pottery irregularity + raised rope bands
    sculptDisplace(jar, (v) => {
      const band = Math.exp(-Math.pow((v.y - 0.36) * 18, 2)) * 0.018
        + Math.exp(-Math.pow((v.y - 0.56) * 18, 2)) * 0.016;
      const r = Math.hypot(v.x, v.z) || 1;
      v.x += (v.x / r) * band;
      v.z += (v.z / r) * band;
    });
    xform(jar, sp.pos, sp.tilt, [sp.scale, sp.scale, sp.scale]);
    jarGeos.push(normalizeGeometry(jar, (i * 0.31) % 1));

    // Red cloth/seal cap knotted over mouth of wine jar (matches crimson accent in blood_pool_4k.jpg!)
    const seal = new THREE.SphereGeometry(0.22, 12, 8);
    sculptDisplace(seal, (v) => {
      v.y *= 0.52;
      if (v.y < 0) v.y *= 1.4;
      const crease = Math.sin(Math.atan2(v.z, v.x) * 7) * 0.018;
      v.x += crease;
      v.z += crease;
    });
    xform(seal, [sp.pos[0], sp.pos[1] + 0.82 * sp.scale, sp.pos[2]], sp.tilt, [sp.scale, sp.scale, sp.scale]);
    silkGeos.push(normalizeGeometry(seal, 0.5));
  });

  const group = new THREE.Group();
  group.add(makeRoleMesh(mergeGeos(jarGeos), 'wineJar', 'templeWineJarsBody', '#5b4434'));
  group.add(makeRoleMesh(mergeGeos(silkGeos), 'crimsonSilk', 'templeWineJarsSeal', '#7b261c'));
  return tagAsset(group, 'templeWineJars', 'flush', [2.4, 0.95, 1.4]);
}

/**
 * Reusable dry golden desert grass tuft geometry for instanced R6 micro-dressing
 * (matching the arid grass tufts along stone ledges in `scene_crouching_tiger.jpg` & `temple_wide.jpg`).
 */
export function buildDryGrassTuftGeometry(seedVal = 404): THREE.BufferGeometry {
  const r = rng(seedVal);
  const blades: THREE.BufferGeometry[] = [];
  const bladeCount = 11;

  for (let i = 0; i < bladeCount; i++) {
    const ang = (i / bladeCount) * Math.PI * 2 + r.range(-0.25, 0.25);
    const h = r.range(0.32, 0.72);
    const lean = r.range(0.14, 0.38);
    const w0 = r.range(0.018, 0.028);
    const segs = 4;

    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    const ox = dx * r.range(0.02, 0.14);
    const oz = dz * r.range(0.02, 0.14);

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = w0 * (1 - t * 0.92);
      const bend = t * t * lean;
      const cx = ox + dx * bend;
      const cy = t * h - t * t * t * lean * 0.25;
      const cz = oz + dz * bend;
      pos.push(cx - px * w, cy, cz - pz * w, cx + px * w, cy, cz + pz * w);
      uvs.push(0, t, 1, t);
      if (s < segs) {
        const k = s * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    blades.push(normalizeGeometry(g, (i * 0.09) % 1));
  }
  return mergeGeos(blades);
}
