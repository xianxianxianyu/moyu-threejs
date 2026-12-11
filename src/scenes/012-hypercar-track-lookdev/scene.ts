import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { loadStandardFerrariRig, type StandardCarRig } from '@/assets/hypercar12r/carContract';
import { createRaceCircuit, type RaceCircuitAsset } from '@/assets/hypercar12r/raceCircuit';
import {
  createHypercarMaterials,
  type HypercarCircuitMaterials,
} from '@/materials/hypercar12r/recipes';
import {
  createCarStyleSwitcher,
  type CarStyleSwitcher,
  type HypercarStyleMode,
} from '@/materials/hypercar12r/styleSwitcher';
import type { PaintSwatchId, PlanarReflectionSource } from '@/styles/photoreal-cinematic/ops';

export type SceneRound = 'r1' | 'r2' | 'r3' | 'r5' | 'r6' | 'r7';

export interface BuiltHypercarScene {
  readonly round: SceneRound;
  readonly car: StandardCarRig;
  readonly circuit: RaceCircuitAsset;
  readonly materials: HypercarCircuitMaterials;
  readonly switcher: CarStyleSwitcher;
  readonly underbodyShadow: THREE.Mesh;
  readonly dressingGroup: THREE.Group;
}

/**
 * Create a soft grounded contact-shadow quad under the Ferrari chassis (`y = 0.005 m`)
 * using a startup-baked 128x128 radial DataTexture (0 external images!).
 * Anchors the four tires and low Ferrari diffuser visually onto the wet tarmac.
 */
function createUnderbodyContactShadow(): THREE.Mesh {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size * 2 - 1; // [-1, 1] along car length
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size * 2 - 1; // [-1, 1] along car width
      // Superellipse footprint matching Ferrari 458 body & wheel stance
      const d = Math.pow(Math.abs(nx) / 0.84, 3.2) + Math.pow(Math.abs(ny) / 0.90, 3.6);
      const core = Math.max(0, Math.min(1, 1 - Math.pow(d, 0.72)));
      // Stronger dark contact spots right under the 4 tire contact patches
      const wheelSpots = [
        [-0.58, -0.44],
        [0.58, -0.44],
        [-0.58, 0.54],
        [0.58, 0.54],
      ];
      let tireBoost = 0;
      for (const [wx, wy] of wheelSpots) {
        const wd = Math.hypot((nx - wx) * 3.8, (ny - wy) * 3.2);
        tireBoost = Math.max(tireBoost, Math.max(0, 1 - wd));
      }
      const alpha = Math.min(1, core * 0.78 + tireBoost * 0.48);
      const idx = (y * size + x) * 4;
      data[idx] = 4;
      data[idx + 1] = 5;
      data[idx + 2] = 8;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  const geom = new THREE.PlaneGeometry(2.65, 5.05);
  geom.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'ferrari_contact_shadow';
  mesh.position.set(0, 0.005, 0.04);
  mesh.renderOrder = 1;
  return mesh;
}

/**
 * R6/R7 Grounded Circuit & Pit-Lane Micro-Dressing (`InstancedMesh` cones, pit bollard pylons,
 * telemetry tool cabinets, and glowing apex marker chevrons).
 */
function createTrackDressing(materials: HypercarCircuitMaterials): THREE.Group {
  const group = new THREE.Group();
  group.name = 'hypercar12r_dressing';

  // Pit-lane orange-red motorsport safety bollards lining the pit-lane entrance/exit
  const bollardGeom = new THREE.CylinderGeometry(0.065, 0.11, 0.78, 10);
  bollardGeom.translate(0, 0.39, 0);
  const bollardMat = new MeshStandardNodeMaterial();
  bollardMat.color = new THREE.Color('#ff551a');
  bollardMat.roughness = 0.42;
  bollardMat.metalness = 0.05;
  const bollardCoords: Array<[number, number]> = [];
  for (let z = -34; z <= 32; z += 6.0) {
    bollardCoords.push([-8.6, z]);
  }
  const bollards = new THREE.InstancedMesh(bollardGeom, bollardMat, bollardCoords.length);
  bollards.name = 'pit_safety_bollards';
  bollards.castShadow = true;
  bollards.receiveShadow = true;
  const m = new THREE.Matrix4();
  bollardCoords.forEach(([x, z], i) => {
    m.makeTranslation(x, 0, z);
    bollards.setMatrixAt(i, m);
  });
  bollards.instanceMatrix.needsUpdate = true;
  group.add(bollards);

  // Pit-garage motorsport tool chests & wheel-gun stands inside the LookDev bays
  const chestGeom = new THREE.BoxGeometry(1.15, 0.96, 0.62);
  chestGeom.translate(0, 0.48, 0);
  const chestMat = new MeshStandardNodeMaterial();
  chestMat.color = new THREE.Color('#b8111a');
  chestMat.roughness = 0.28;
  chestMat.metalness = 0.55;
  const chestCoords: Array<[number, number]> = [
    [-14.2, -16.5],
    [-14.2, -8.2],
    [-14.2, 0.2],
    [-14.2, 8.6],
    [-14.2, 16.8],
  ];
  const chests = new THREE.InstancedMesh(chestGeom, chestMat, chestCoords.length);
  chests.name = 'pit_tool_chests';
  chests.castShadow = true;
  chests.receiveShadow = true;
  chestCoords.forEach(([x, z], i) => {
    m.makeTranslation(x, 0, z);
    chests.setMatrixAt(i, m);
  });
  chests.instanceMatrix.needsUpdate = true;
  group.add(chests);

  // Subtle low-profile LED track-edge apex markers along the hero straight right barrier (casts neon reflections!)
  const markerGeom = new THREE.BoxGeometry(0.14, 0.12, 1.35);
  markerGeom.translate(0, 0.22, 0);
  const markerCount = 16;
  const markers = new THREE.InstancedMesh(markerGeom, materials.track.gantryLedCyan, markerCount);
  markers.name = 'track_edge_led_markers';
  for (let i = 0; i < markerCount; i++) {
    const z = -44 + i * 5.6;
    m.makeTranslation(8.92, 0, z);
    markers.setMatrixAt(i, m);
  }
  markers.instanceMatrix.needsUpdate = true;
  group.add(markers);

  return group;
}

/**
 * Assemble the complete `012-hypercar-track-lookdev` scene for any round (`r1`, `r2`, `r3`, `r5`, `r6`, `r7`).
 */
export async function buildHypercarScene(opts: {
  round: SceneRound;
  style?: HypercarStyleMode;
  swatch?: PaintSwatchId;
  reflectionSource?: PlanarReflectionSource | null;
}): Promise<BuiltHypercarScene> {
  const { round } = opts;
  const style = opts.style ?? 'wetNeon';
  const swatch = opts.swatch ?? 'rossoCorsa';

  const materials = createHypercarMaterials({
    swatch,
    reflectionSource: round === 'r5' || round === 'r6' || round === 'r7' ? opts.reflectionSource ?? null : null,
    wetness: style === 'wetNeon' ? 0.92 : 0.10,
  });

  const car = await loadStandardFerrariRig();
  const circuit = createRaceCircuit(materials);
  const switcher = createCarStyleSwitcher(car, materials, style, swatch);
  const underbodyShadow = createUnderbodyContactShadow();
  car.root.add(underbodyShadow);

  const dressingGroup = createTrackDressing(materials);
  dressingGroup.visible = round === 'r6' || round === 'r7';

  // Stage-specific material overrides for R1 (whitebox), R2 (silhouette blockout), and R3 (neutral #9a9a9a clay)
  if (round === 'r1') {
    // R1: Pure whitebox scale blocks for car + circuit silhouette verification
    const wbCar = new THREE.MeshStandardMaterial({ color: '#d85c5c', roughness: 0.85, metalness: 0 });
    const wbTrack = new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.9, metalness: 0 });
    const wbStruct = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.85, metalness: 0 });
    car.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m !== underbodyShadow) m.material = wbCar;
    });
    circuit.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = m.name.includes('tarmac') || m.name.includes('apron') || m.name.includes('ground') ? wbTrack : wbStruct;
    });
    underbodyShadow.visible = false;
  } else if (round === 'r2') {
    // R2: Flat color-coded silhouette blockout (no reflections or micro-shaders yet)
    const flatBody = new THREE.MeshStandardMaterial({ color: '#c81c22', roughness: 0.72, metalness: 0.05 });
    const flatDark = new THREE.MeshStandardMaterial({ color: '#22262e', roughness: 0.85, metalness: 0.05 });
    const flatSilver = new THREE.MeshStandardMaterial({ color: '#9ca3af', roughness: 0.65, metalness: 0.1 });
    const flatGlass = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4, transparent: true, opacity: 0.45 });
    car.applyMaterialPack({
      bodyPaint: flatBody,
      carbonTrim: flatDark,
      glass: flatGlass,
      rim: flatSilver,
      brakeRotor: flatSilver,
      brakeCaliper: new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.6 }),
      tire: flatDark,
      headlight: new THREE.MeshStandardMaterial({ color: '#e2f1ff', roughness: 0.5 }),
      taillight: new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 }),
      interiorLeather: flatDark,
    });
    const flatRoad = new THREE.MeshStandardMaterial({ color: '#2d333d', roughness: 0.88 });
    const flatStruct = new THREE.MeshStandardMaterial({ color: '#525b68', roughness: 0.84 });
    circuit.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.name.includes('tarmac') || m.name.includes('apron')) m.material = flatRoad;
      else if (m.name.includes('ground')) m.material = new THREE.MeshStandardMaterial({ color: '#27362b', roughness: 0.92 });
      else if (m.name.includes('kerbs_red')) m.material = flatBody;
      else if (m.name.includes('kerbs_white')) m.material = flatSilver;
      else m.material = flatStruct;
    });
  } else if (round === 'r3') {
    // R3: Strict neutral clay override (#9a9a9a, roughness 0.78, metalness 0) for physical lighting value study
    const clay = new THREE.MeshStandardMaterial({ color: '#9a9a9a', roughness: 0.78, metalness: 0.0 });
    car.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m !== underbodyShadow) m.material = clay;
    });
    circuit.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      // Preserve glowing LED strips only so practical light accents read in R3 value check
      if (!m.name.includes('led') && !m.name.includes('softbox') && !m.name.includes('windows')) {
        m.material = clay;
      }
    });
  }

  return {
    round,
    car,
    circuit,
    materials,
    switcher,
    underbodyShadow,
    dressingGroup,
  };
}
