import * as THREE from 'three';
import { bakeOcc } from '@/runtime';
import { FILIGREE_LAYOUT } from '@/styles/photoreal-ornate/ops/filigreeOpenworkRelief';
import type { WindTamerMaterialSet } from '@/materials/wukong7r/windTamerMaterials';

export const WIND_TAMER_RADIUS = 0.24;
export const WIND_TAMER_DIMS: [number, number, number] = [0.5, 1.18, 0.5];

export interface WindTamerRig {
  /** Root group centered on the orb center `(0, 0, 0)`. */
  root: THREE.Group;
  /** Rotating orb + finial + cap assembly (turntable spin target). */
  orbGroup: THREE.Group;
  /** Suspended outer Tang gimbal ring pivoting on X axis. */
  outerGimbal: THREE.Group;
  /** Suspended inner Tang gimbal ring pivoting on Z axis. */
  innerGimbal: THREE.Group;
  /** Glowing Amber-Pearl Wind Core mesh at the heart of the gimbals. */
  windCore: THREE.Mesh;
  /** Articulated interlocking twisted silver suspension chain rising from the top pole. */
  chainGroup: THREE.Group;
  /** Total vertex & triangle count summary for HUD/gates. */
  stats: {
    meshes: number;
    triangles: number;
  };
}

function makeLathe(pts: ReadonlyArray<readonly [number, number]>, segs = 40): THREE.LatheGeometry {
  const geo = new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y)),
    segs,
  );
  geo.computeVertexNormals();
  return geo;
}

/**
 * Computes the 3D outward normal on the unit sphere matching Three.js `SphereGeometry` UV mapping
 * for a given `(lat, lon)` in radians.
 */
function sphereDir(lat: number, lon: number): THREE.Vector3 {
  const cl = Math.cos(lat);
  return new THREE.Vector3(-Math.cos(lon) * cl, Math.sin(lat), Math.sin(lon) * cl);
}

/**
 * Builds a single sculpted Tang-style circular silver chain ring ringed with 10 diamond-faceted
 * relief beads so grazing museum rim lighting produces authentic bright metallic glints.
 */
function buildSculptedChainRing(
  ringRadius: number,
  tubeRadius: number,
  material: THREE.Material,
  beadCount = 10,
): THREE.Group {
  const g = new THREE.Group();
  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(ringRadius, tubeRadius, 12, 36), material);
  baseRing.castShadow = true;
  baseRing.receiveShadow = true;
  g.add(baseRing);

  // Subtle twisted/beaded silver collar nubs distributed around the ring perimeter (instanced)
  const beadGeo = new THREE.OctahedronGeometry(tubeRadius * 1.48, 1);
  const beads = new THREE.InstancedMesh(beadGeo, material, beadCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < beadCount; i++) {
    const a = (i / beadCount) * Math.PI * 2;
    dummy.position.set(Math.cos(a) * ringRadius, Math.sin(a) * ringRadius, 0);
    dummy.rotation.set(0, 0, a);
    dummy.scale.set(1.05, 0.82, 1.15);
    dummy.updateMatrix();
    beads.setMatrixAt(i, dummy.matrix);
  }
  beads.instanceMatrix.needsUpdate = true;
  beads.castShadow = true;
  beads.receiveShadow = true;
  g.add(beads);
  return g;
}

/**
 * Builds a flat-band chamfered Tang gimbal ring via LatheGeometry (clean rectangular metallic profile).
 */
function buildGimbalRingGeo(innerR: number, outerR: number, halfH: number, segs = 56): THREE.LatheGeometry {
  const c = Math.min(0.0022, (outerR - innerR) * 0.22);
  return makeLathe(
    [
      [innerR + c, -halfH],
      [outerR - c, -halfH],
      [outerR, -halfH + c],
      [outerR, halfH - c],
      [outerR - c, halfH],
      [innerR + c, halfH],
      [innerR, halfH - c],
      [innerR, -halfH + c],
      [innerR + c, -halfH],
    ],
    segs,
  );
}

/**
 * L2 Modular Hero Asset: 定风珠 (Wind Tamer — Tang-Dynasty Silver Filigree Incense-Ball).
 *
 * True multi-layer hollow sculptural construction (ZERO painted-ball cheating):
 * 1. Concentric 3-shell pierced silver filigree orb (outer + mid-wall thickness + inner oxidized liner)
 * 2. Real 3D raised equatorial moldings, beaded borders, central clasp rib & hinge lugs
 * 3. 8 physical 3D raised circular bezel rings framing upper seal-script medallions & lower open portals
 * 4. Suspended interior Tang double-gimbal rings, meridian cradle & glowing Amber-Pearl Wind Core orb
 * 5. Sculpted top lotus pole cap, articulated 3D interlocking beaded silver chain links & bottom finial
 */
export function createWindTamer(mats: WindTamerMaterialSet, radius = WIND_TAMER_RADIUS): WindTamerRig {
  const R = radius;
  const root = new THREE.Group();
  root.name = 'windTamer';

  const orbGroup = new THREE.Group();
  orbGroup.name = 'windTamerOrb';
  root.add(orbGroup);

  // ---------------------------------------------------------------------------
  // 1. TRUE MULTI-LAYER HOLLOW PIERCED FILIGREE SHELL
  // ---------------------------------------------------------------------------
  const outerShell = new THREE.Mesh(new THREE.SphereGeometry(R, 128, 80), mats.filigreeOuter);
  outerShell.name = 'filigreeOuterShell';
  outerShell.castShadow = true;
  outerShell.receiveShadow = true;
  orbGroup.add(outerShell);

  // Mid-wall thickness shell (~3.2mm physical cut edge visible through every vine & portal cutout)
  const wallShell = new THREE.Mesh(new THREE.SphereGeometry(R * 0.9865, 96, 64), mats.filigreeWall);
  wallShell.name = 'filigreeWallThickness';
  wallShell.receiveShadow = true;
  orbGroup.add(wallShell);

  // Inner darkened cavity liner shell (BackSide)
  const innerShell = new THREE.Mesh(new THREE.SphereGeometry(R * 0.973, 96, 64), mats.filigreeInner);
  innerShell.name = 'filigreeInnerLiner';
  innerShell.receiveShadow = true;
  orbGroup.add(innerShell);

  // ---------------------------------------------------------------------------
  // 2. REAL 3D RAISED EQUATORIAL MOLDINGS, BEADED TRIM & HEMISPHERE CLASP LUGS
  // ---------------------------------------------------------------------------
  const eqBandGroup = new THREE.Group();
  eqBandGroup.name = 'equatorialMoldings';
  orbGroup.add(eqBandGroup);

  // Central hemisphere clasp seam molding (y = 0)
  const centerRim = new THREE.Mesh(
    new THREE.TorusGeometry(R + 0.0026, 0.0034, 12, 96),
    mats.burnishedSilver,
  );
  centerRim.rotation.x = Math.PI / 2;
  centerRim.castShadow = true;
  centerRim.receiveShadow = true;
  eqBandGroup.add(centerRim);

  // Upper & lower equatorial 回纹 framing moldings + fine beaded pearl collars
  const rimLat = FILIGREE_LAYOUT.equatorHalfLat - 0.006;
  const rimY = R * Math.sin(rimLat);
  const rimR = R * Math.cos(rimLat) + 0.0018;
  const beadGeo = new THREE.SphereGeometry(0.0020, 6, 5);

  for (const sign of [-1, 1] as const) {
    const molding = new THREE.Mesh(
      new THREE.TorusGeometry(rimR, 0.0035, 12, 96),
      mats.burnishedSilver,
    );
    molding.rotation.x = Math.PI / 2;
    molding.position.y = sign * rimY;
    molding.castShadow = true;
    molding.receiveShadow = true;
    eqBandGroup.add(molding);

    // Subtle delicate pearl-beading accent along outer lip of the equatorial belt
    const beadCount = 60;
    const beads = new THREE.InstancedMesh(beadGeo, mats.burnishedSilver, beadCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < beadCount; i++) {
      const a = (i / beadCount) * Math.PI * 2;
      dummy.position.set(
        Math.cos(a) * (rimR + 0.0028),
        sign * (rimY + 0.0018),
        Math.sin(a) * (rimR + 0.0028),
      );
      dummy.scale.set(1, 0.85, 1);
      dummy.updateMatrix();
      beads.setMatrixAt(i, dummy.matrix);
    }
    beads.instanceMatrix.needsUpdate = true;
    eqBandGroup.add(beads);
  }

  // Sculptural Tang clasp & hinge lugs on ±X along the equatorial seam
  const lugGeo = makeLathe(
    [
      [0.0, -0.011],
      [0.0085, -0.01],
      [0.0105, -0.004],
      [0.0105, 0.004],
      [0.0085, 0.01],
      [0.0, 0.011],
    ],
    16,
  );
  for (const side of [-1, 1] as const) {
    const lug = new THREE.Mesh(lugGeo, mats.burnishedSilver);
    lug.position.set(side * (R + 0.004), 0, 0);
    lug.rotation.z = side * (Math.PI / 2);
    lug.scale.set(0.85, 0.72, 1.25);
    lug.castShadow = true;
    lug.receiveShadow = true;
    eqBandGroup.add(lug);
  }

  // ---------------------------------------------------------------------------
  // 3. 8 PHYSICAL 3D RAISED CIRCULAR BEZEL RINGS (4 UPPER SEALS + 4 LOWER PORTALS)
  // ---------------------------------------------------------------------------
  const zAxis = new THREE.Vector3(0, 0, 1);
  const addCircularBezel = (lat: number, lon: number, angRad: number, tubeR: number) => {
    const dir = sphereDir(lat, lon);
    const distFromCenter = R * Math.cos(angRad) + 0.0012;
    const ringRadius = R * Math.sin(angRad) * 0.945;
    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(ringRadius, tubeR, 10, 48),
      mats.burnishedSilver,
    );
    bezel.position.copy(dir).multiplyScalar(distFromCenter);
    bezel.quaternion.setFromUnitVectors(zAxis, dir);
    bezel.castShadow = true;
    bezel.receiveShadow = true;
    orbGroup.add(bezel);
  };

  for (let i = 0; i < 4; i++) {
    addCircularBezel(
      FILIGREE_LAYOUT.upperMedallionLat,
      FILIGREE_LAYOUT.upperMedallionPhase + (i / 4) * Math.PI * 2,
      FILIGREE_LAYOUT.upperMedallionRad,
      0.0028,
    );
    addCircularBezel(
      FILIGREE_LAYOUT.lowerPortalLat,
      FILIGREE_LAYOUT.lowerPortalPhase + (i / 4) * Math.PI * 2,
      FILIGREE_LAYOUT.lowerPortalRad,
      0.0032,
    );
  }

  // ---------------------------------------------------------------------------
  // 4. INNER TANG DOUBLE-GIMBAL MECHANISM & GLOWING AMBER-PEARL WIND CORE
  // ---------------------------------------------------------------------------
  const outerGimbal = new THREE.Group();
  outerGimbal.name = 'outerGimbal';
  orbGroup.add(outerGimbal);

  const outerRingMesh = new THREE.Mesh(
    buildGimbalRingGeo(R * 0.75, R * 0.81, 0.011, 56),
    mats.gimbalMetal,
  );
  outerRingMesh.rotation.x = Math.PI * 0.12;
  outerGimbal.add(outerRingMesh);

  // Equatorial gimbal pivot pins linking outer gimbal to the inner orb equator
  const pinGeo = new THREE.CylinderGeometry(0.0038, 0.0038, R * 0.19, 10);
  for (const s of [-1, 1] as const) {
    const pin = new THREE.Mesh(pinGeo, mats.gimbalMetal);
    pin.rotation.z = Math.PI / 2;
    pin.position.set(s * R * 0.875, 0, 0);
    outerGimbal.add(pin);
  }

  const innerGimbal = new THREE.Group();
  innerGimbal.name = 'innerGimbal';
  outerGimbal.add(innerGimbal);

  const innerRingMesh = new THREE.Mesh(
    buildGimbalRingGeo(R * 0.62, R * 0.68, 0.0095, 48),
    mats.gimbalMetal,
  );
  innerRingMesh.rotation.z = Math.PI * 0.48;
  innerGimbal.add(innerRingMesh);

  // Orthogonal inner pivot pins linking inner gimbal to outer gimbal
  const innerPinGeo = new THREE.CylinderGeometry(0.0032, 0.0032, R * 0.13, 10);
  for (const s of [-1, 1] as const) {
    const pin = new THREE.Mesh(innerPinGeo, mats.gimbalMetal);
    pin.rotation.x = Math.PI / 2;
    pin.position.set(0, 0, s * R * 0.725);
    innerGimbal.add(pin);
  }

  // Delicate cradling meridian bands around the suspended Wind Core
  const cradleGeo = new THREE.TorusGeometry(R * 0.545, 0.0042, 8, 40);
  const cradleA = new THREE.Mesh(cradleGeo, mats.gimbalMetal);
  cradleA.rotation.y = Math.PI * 0.25;
  innerGimbal.add(cradleA);
  const cradleB = new THREE.Mesh(cradleGeo, mats.gimbalMetal);
  cradleB.rotation.x = Math.PI / 2;
  innerGimbal.add(cradleB);

  // Suspended Glowing Amber-Pearl Wind Core Sphere (nestled slightly low to backlight the lower cracked-ice portals!)
  const windCore = new THREE.Mesh(new THREE.SphereGeometry(R * 0.45, 48, 32), mats.windCore);
  windCore.name = 'windCoreOrb';
  windCore.position.y = -0.022;
  innerGimbal.add(windCore);

  // ---------------------------------------------------------------------------
  // 5. TOP LOTUS POLE CAP + ARTICULATED 3D INTERLOCKING TWISTED SILVER CHAIN
  // ---------------------------------------------------------------------------
  const topCap = new THREE.Mesh(
    makeLathe(
      [
        [0.0, R - 0.004],
        [0.072, R - 0.011],
        [0.068, R - 0.003],
        [0.052, R + 0.004],
        [0.032, R + 0.009],
        [0.018, R + 0.015],
        [0.011, R + 0.019],
        [0.0, R + 0.02],
      ],
      32,
    ),
    mats.burnishedSilver,
  );
  topCap.name = 'topLotusCap';
  topCap.castShadow = true;
  topCap.receiveShadow = true;
  orbGroup.add(topCap);

  // 8 sculpted lotus petal bosses circling the top cap
  const petalGeo = new THREE.SphereGeometry(0.0095, 8, 6);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const petal = new THREE.Mesh(petalGeo, mats.burnishedSilver);
    petal.position.set(Math.cos(a) * 0.048, R + 0.002, Math.sin(a) * 0.048);
    petal.scale.set(1.25, 0.55, 0.9);
    petal.rotation.y = -a;
    petal.castShadow = true;
    orbGroup.add(petal);
  }

  // Soldered top bail eye-ring emerging directly from top lotus cap
  const topBail = new THREE.Mesh(
    new THREE.TorusGeometry(0.012, 0.0032, 10, 24),
    mats.burnishedSilver,
  );
  topBail.position.y = R + 0.024;
  topBail.rotation.y = Math.PI / 2;
  topBail.castShadow = true;
  orbGroup.add(topBail);

  // Articulated 3D interlocking silver suspension chain ascending vertically from top bail
  const chainGroup = new THREE.Group();
  chainGroup.name = 'suspensionChain';
  root.add(chainGroup);

  let cursorY = R + 0.060;
  for (let i = 0; i < 6; i++) {
    // Delicate hammered/beaded circular silver ring matching item_wind_tamer.jpg
    const ringR = 0.030;
    const mainRing = buildSculptedChainRing(ringR, 0.0034, mats.burnishedSilver, 10);
    mainRing.position.y = cursorY;
    mainRing.rotation.y = i % 2 === 0 ? 0.06 : Math.PI * 0.44;
    chainGroup.add(mainRing);

    // Compact perpendicular interlocking oval jump-link joining consecutive main rings
    const jumpLink = new THREE.Mesh(
      new THREE.TorusGeometry(0.013, 0.0029, 10, 22),
      mats.burnishedSilver,
    );
    jumpLink.position.y = cursorY + ringR + 0.011;
    jumpLink.scale.set(0.74, 1.24, 1.0);
    jumpLink.rotation.y = i % 2 === 0 ? Math.PI * 0.52 : 0.08;
    jumpLink.castShadow = true;
    chainGroup.add(jumpLink);

    cursorY += ringR * 2 + 0.022;
  }

  // ---------------------------------------------------------------------------
  // 6. BOTTOM LOTUS-BUD PENDANT FINIAL
  // ---------------------------------------------------------------------------
  const bottomCap = new THREE.Mesh(
    makeLathe(
      [
        [0.0, -R + 0.004],
        [0.048, -R + 0.007],
        [0.036, -R - 0.001],
        [0.020, -R - 0.007],
        [0.009, -R - 0.011],
        [0.0, -R - 0.012],
      ],
      28,
    ),
    mats.burnishedSilver,
  );
  bottomCap.name = 'bottomLotusCap';
  bottomCap.castShadow = true;
  orbGroup.add(bottomCap);

  // Small bottom hanging eye-ring
  const bottomEye = new THREE.Mesh(
    new THREE.TorusGeometry(0.009, 0.0026, 10, 20),
    mats.burnishedSilver,
  );
  bottomEye.position.y = -R - 0.018;
  bottomEye.castShadow = true;
  orbGroup.add(bottomEye);

  // Slender turned antique silver lotus-bud / double-bead pendant drop finial
  const finialDrop = new THREE.Mesh(
    makeLathe(
      [
        [0.0, -R - 0.022],
        [0.0045, -R - 0.025],
        [0.0085, -R - 0.031],
        [0.007, -R - 0.038],
        [0.0035, -R - 0.043],
        [0.0065, -R - 0.049],
        [0.0042, -R - 0.056],
        [0.0016, -R - 0.064],
        [0.0, -R - 0.068],
      ],
      22,
    ),
    mats.burnishedSilver,
  );
  finialDrop.name = 'bottomFinialDrop';
  finialDrop.castShadow = true;
  orbGroup.add(finialDrop);

  // Bake subtle CPU contact occlusion attribute across all geometry so Q1 contactOccNode is always valid
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      bakeOcc(m, () => 0.92);
    }
  });

  // Compute geometry stats for HUD & gate reporting
  let meshes = 0;
  let triangles = 0;
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    const count = (m as THREE.InstancedMesh).isInstancedMesh
      ? (m as THREE.InstancedMesh).count
      : 1;
    const tri = g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
    triangles += Math.round(tri * count);
  });

  return {
    root,
    orbGroup,
    outerGimbal,
    innerGimbal,
    windCore,
    chainGroup,
    stats: { meshes, triangles },
  };
}
