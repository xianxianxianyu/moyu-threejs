import * as THREE from 'three';
import {
  createCatenaryCable,
  createJaggedSlabGeometry,
  createRebarCluster,
  makeRng,
  makeRoleMesh,
} from './util';

/**
 * Modular L2 Asset: Tactical Concrete Barrier & Sandbag Cover Cluster (`concreteBarrierCluster`).
 * Directly echoes the heavy angled precast concrete barrier slab + tangled rebar + sandbag cover
 * in the mid-left street of `hero-ref.jpg` / `ref-rubble-street.png`.
 */
export function createConcreteBarrierCluster(seed = 5101): THREE.Group {
  const root = new THREE.Group();
  root.name = 'concreteBarrierCluster';
  const rng = makeRng(seed);

  // 1. Heavy precast concrete Jersey / T-wall barrier (2.85 m long × 1.05 m tall × 0.56 m base)
  const shape = new THREE.Shape();
  shape.moveTo(-0.30, 0);
  shape.lineTo(0.30, 0);
  shape.lineTo(0.28, 0.22);
  shape.lineTo(0.16, 0.44);
  shape.lineTo(0.13, 1.05);
  shape.lineTo(-0.13, 1.05);
  shape.lineTo(-0.16, 0.44);
  shape.lineTo(-0.28, 0.22);
  shape.closePath();

  const extrudeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 2.85,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
    steps: 6,
  });
  extrudeGeo.center();
  // Rotate so length lies along X, height along Y, bottom at y = -0.10 for slope embedding
  extrudeGeo.rotateY(Math.PI / 2);
  const bPos = extrudeGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < bPos.count; i++) {
    const px = bPos.getX(i);
    const py = bPos.getY(i);
    // Chip top corners slightly for battlefield wear
    const chip = py > 0.35 ? (Math.sin(px * 7.3 + seed) * 0.025) : 0;
    bPos.setY(i, py + 0.48 + chip);
  }
  extrudeGeo.computeVertexNormals();

  root.add(
    makeRoleMesh(extrudeGeo, 'concreteCoping', {
      pos: [0, 0, 0],
      name: 'jerseyBarrierMain',
      seed: 0.46,
      occ: 0.85,
    }),
  );

  // 2. Secondary knocked-over broken concrete slab leaning beside the barrier
  const fallenSlab = createJaggedSlabGeometry(1.45, 0.24, 1.15, seed + 5, 0.22, 4, 2, 4);
  root.add(
    makeRoleMesh(fallenSlab, 'concreteCore', {
      pos: [1.55, 0.36, -0.35],
      rot: [0.32, 0.28, -0.45],
      seed: 0.58,
    }),
  );

  // 3. Tangled bent rebar / wire scrap heap in front of the barrier (matches ref-rubble-street.png!)
  const wireTangle = createRebarCluster(11, seed + 12, {
    spreadX: 1.55,
    spreadY: 0.38,
    spreadZ: 0.85,
    dir: new THREE.Vector3(0.3, 0.55, 0.65),
    lengthRange: [0.65, 1.45],
    radius: 0.013,
  });
  wireTangle.position.set(-0.25, 0.22, 0.68);
  root.add(wireTangle);

  // 4. Stacked dusty burlap sandbags wedged along the flank (10 staggered pillows)
  const bagGeo = new THREE.CapsuleGeometry(0.14, 0.36, 4, 8);
  bagGeo.rotateZ(Math.PI / 2);
  bagGeo.scale(1.0, 0.62, 1.15);
  for (let row = 0; row < 3; row++) {
    const cols = 4 - Math.floor(row / 2);
    for (let c = 0; c < cols; c++) {
      const bx = -1.65 - c * 0.46 + (row % 2) * 0.2;
      const by = 0.09 + row * 0.16;
      const bz = -0.18 + (rng() - 0.5) * 0.18;
      root.add(
        makeRoleMesh(bagGeo, 'sandbagBurlap', {
          pos: [bx, by, bz],
          rot: [(rng() - 0.5) * 0.12, (rng() - 0.5) * 0.28, (rng() - 0.5) * 0.1],
          seed: 0.2 + rng() * 0.6,
          occ: 0.72 + row * 0.1,
        }),
      );
    }
  }

  return root;
}

/**
 * Modular L2 Asset: Urban Steel Streetlamp Pole & Overhead Sagging Power Wires (`streetlampUtilityLine`).
 * Recreates the stark vertical dark steel pole & horizontal luminaire arm framing the left sky
 * in `hero-ref.jpg` / `ref-smoke-fire.png`, plus secondary street poles and sagging overhead cables.
 */
export function createStreetlampUtilityLine(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'streetlampUtilityLine';

  const makePole = (x: number, z: number, height: number, armDirX: number, tiltZ: number) => {
    const p = new THREE.Group();
    p.position.set(x, -0.25, z);
    p.rotation.z = tiltZ;

    // Concrete base plinth
    p.add(
      makeRoleMesh(new THREE.CylinderGeometry(0.20, 0.24, 0.75, 8), 'concreteCore', {
        pos: [0, 0.35, 0],
        occ: 0.72,
      }),
    );
    // Tapered weathered steel shaft
    p.add(
      makeRoleMesh(new THREE.CylinderGeometry(0.065, 0.115, height, 8), 'rustedRebar', {
        pos: [0, height * 0.5 + 0.2, 0],
        seed: 0.35,
      }),
    );
    // Crossbar insulator bracket
    p.add(
      makeRoleMesh(new THREE.BoxGeometry(0.85, 0.06, 0.06), 'rustedRebar', {
        pos: [armDirX * 0.15, height - 0.95, 0],
      }),
    );
    // Horizontal curved luminaire outreach arm reaching into street
    const armLen = 1.95;
    p.add(
      makeRoleMesh(new THREE.CylinderGeometry(0.036, 0.048, armLen, 6), 'rustedRebar', {
        pos: [armDirX * (armLen * 0.5), height + 0.12, 0],
        rot: [0, 0, Math.PI / 2 - armDirX * 0.08],
      }),
    );
    // Cobra-head streetlamp fixture housing
    p.add(
      makeRoleMesh(new THREE.BoxGeometry(0.56, 0.13, 0.24), 'charredVehicle', {
        pos: [armDirX * (armLen + 0.12), height + 0.18, 0],
      }),
    );
    root.add(p);
  };

  // Pole 1: Hero foreground-left utility pole hugging the left curb cleanly (matching hero-ref.jpg!)
  makePole(-4.85, 8.2, 7.85, 1, 0.015);
  // Pole 2: Midground-left streetlamp framing the burning block skyline
  makePole(-4.65, -5.8, 7.65, 1, -0.025);
  // Pole 3: Far-left corridor pole fading into smoke haze
  makePole(-4.35, -20.5, 7.45, 1, 0.04);

  // Sagging overhead utility wires connecting the left poles and crossing diagonally to right buildings
  root.add(createCatenaryCable([-4.75, 6.75, 8.2], [-4.55, 6.55, -5.8], 0.72, 0.015, 14));
  root.add(createCatenaryCable([-4.45, 6.70, 8.2], [-4.25, 6.50, -5.8], 0.88, 0.013, 14));
  root.add(createCatenaryCable([-4.55, 6.55, -5.8], [-4.25, 6.35, -20.5], 0.78, 0.014, 14));
  // Cross-street sagging power lines cutting across the bright hazy corridor sky!
  root.add(createCatenaryCable([-4.55, 6.65, 8.2], [3.35, 5.85, 3.2], 0.92, 0.014, 14));
  root.add(createCatenaryCable([-4.35, 6.50, -5.8], [3.25, 5.45, -10.8], 1.05, 0.013, 14));
  // One snapped loose power cable dangling downward from Pole 2
  root.add(createCatenaryCable([-4.45, 6.45, -5.8], [-3.85, 0.55, -7.4], 0.45, 0.012, 10));

  return root;
}
