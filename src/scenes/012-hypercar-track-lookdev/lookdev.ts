import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type WebGPURenderer } from 'three/webgpu';
import {
  automotiveMetallicFlake,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import { createHypercarMaterials } from '@/materials/hypercar12r/recipes';
import { setupHypercarLighting } from './lighting';

export interface LookdevSampleInfo {
  id: string;
  label: string;
  class: string;
  roughnessRange: [number, number];
  metalness: number;
}

/**
 * Isolated R4 Material LookDev Lab for `012-hypercar-track-lookdev`.
 * Displays all 4 new Q3 automotive TSL operators (`automotiveMetallicFlake` across 3 swatches,
 * `carbonFiberWeave`, `anisotropicBrakeRotor`, `rubberTreadWear`) + complementary hypercar &
 * wet-asphalt recipes in a calibrated 2×5 studio grid on spheres, brake discs, and bevel plates.
 */
export async function buildLookdevStudio(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
): Promise<{
  camera: THREE.PerspectiveCamera;
  samples: LookdevSampleInfo[];
}> {
  await setupHypercarLighting(scene, renderer, 'wetNeon');

  // Calibrated dark neutral LookDev floor
  const floorMat = new THREE.MeshStandardMaterial({ color: '#131820', roughness: 0.72, metalness: 0.08 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(32, 18), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.78, 0);
  floor.receiveShadow = true;
  scene.add(floor);

  const pack = createHypercarMaterials({ swatch: 'rossoCorsa', wetness: 0.55, lookdevMode: true });

  const makePaintSwatchMat = (sw: PaintSwatchId): MeshPhysicalNodeMaterial => {
    const op = automotiveMetallicFlake({ swatch: sw, wetness: 0.35, flakeScale: 4.5 });
    const mat = new MeshPhysicalNodeMaterial();
    mat.colorNode = op.albedo;
    mat.roughnessNode = op.roughness;
    mat.metalnessNode = op.metalness;
    mat.normalNode = op.baseNormal;
    mat.clearcoat = op.clearcoat;
    mat.clearcoatRoughnessNode = op.clearcoatRoughness;
    mat.clearcoatNormalNode = op.clearcoatNormal;
    mat.specularIntensityNode = op.specularIntensity;
    mat.specularColorNode = op.specularColor;
    mat.envMapIntensity = 2.0;
    return mat;
  };

  const items: Array<{
    id: string;
    label: string;
    cls: string;
    rough: [number, number];
    metal: number;
    mat: THREE.Material;
    shape: 'sphere' | 'disc' | 'box';
  }> = [
    { id: 'automotive-flake-rosso', label: 'Flake: Rosso Corsa', cls: 'paint', rough: [0.16, 0.28], metal: 0.52, mat: makePaintSwatchMat('rossoCorsa'), shape: 'sphere' },
    { id: 'automotive-flake-sapphire', label: 'Flake: Midnight Sapphire', cls: 'paint', rough: [0.14, 0.26], metal: 0.68, mat: makePaintSwatchMat('midnightSapphire'), shape: 'sphere' },
    { id: 'automotive-flake-gold', label: 'Flake: Solar Gold', cls: 'paint', rough: [0.15, 0.27], metal: 0.74, mat: makePaintSwatchMat('solarGold'), shape: 'sphere' },
    { id: 'carbon-fiber-weave', label: 'Carbon 2x2 Twill', cls: 'carbon', rough: [0.16, 0.42], metal: 0.24, mat: pack.carSlots.carbonTrim, shape: 'sphere' },
    { id: 'anisotropic-brake-rotor', label: 'Cross-Drilled Rotor', cls: 'metal', rough: [0.18, 0.62], metal: 0.90, mat: pack.carSlots.brakeRotor, shape: 'disc' },
    { id: 'rubber-tread-wear', label: 'Vulcanized Tire Tread', cls: 'rubber', rough: [0.22, 0.85], metal: 0.02, mat: pack.carSlots.tire, shape: 'sphere' },
    { id: 'brembo-brake-caliper', label: 'Brembo Giallo Caliper', cls: 'paint', rough: [0.18, 0.28], metal: 0.25, mat: pack.carSlots.brakeCaliper, shape: 'box' },
    { id: 'forged-alloy-rim', label: 'Forged Alloy Rim', cls: 'metal', rough: [0.16, 0.30], metal: 0.94, mat: pack.carSlots.rim, shape: 'sphere' },
    { id: 'laminated-windshield-glass', label: 'Laminated Glass', cls: 'glass', rough: [0.03, 0.06], metal: 0.12, mat: pack.carSlots.glass, shape: 'sphere' },
    { id: 'wet-racing-asphalt', label: 'Wet GP Asphalt', cls: 'asphalt', rough: [0.04, 0.85], metal: 0.03, mat: pack.track.asphalt, shape: 'box' },
  ];

  const sphereGeom = new THREE.SphereGeometry(0.62, 64, 48);
  const discGeom = new THREE.CylinderGeometry(0.58, 0.58, 0.10, 64);
  discGeom.rotateX(Math.PI / 2); // Orient disc face in XY plane toward camera
  const boxGeom = new THREE.BoxGeometry(1.08, 1.08, 0.42, 16, 16, 4);

  const samples: LookdevSampleInfo[] = [];

  items.forEach((item, idx) => {
    const col = idx % 5;
    const row = Math.floor(idx / 5);
    const x = (col - 2) * 1.95;
    const y = row === 0 ? 1.28 : -0.14;
    const z = row === 0 ? -0.35 : 0.45;

    const geom = item.shape === 'disc' ? discGeom : item.shape === 'box' ? boxGeom : sphereGeom;
    const mesh = new THREE.Mesh(geom, item.mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = item.cls !== 'glass';
    mesh.receiveShadow = true;
    scene.add(mesh);

    // Place a subtle reference plinth behind glass so translucency reads unmistakably!
    if (item.cls === 'glass') {
      const inner = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.45, 0.45),
        new THREE.MeshStandardMaterial({ color: '#c80e16', roughness: 0.35, metalness: 0.3 }),
      );
      inner.position.set(x, y, z - 0.15);
      inner.rotation.set(0.4, 0.6, 0.2);
      scene.add(inner);
    }

    samples.push({
      id: item.id,
      label: item.label,
      class: item.cls,
      roughnessRange: item.rough,
      metalness: item.metal,
    });
  });

  const camera = new THREE.PerspectiveCamera(34, 1920 / 1120, 0.1, 100);
  camera.position.set(0, 0.72, 9.25);
  camera.lookAt(0, 0.52, 0);
  camera.updateMatrixWorld(true);

  return { camera, samples };
}
