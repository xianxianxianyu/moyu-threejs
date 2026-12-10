import * as THREE from 'three/webgpu';
import { buildArtDecoHotel, buildClassicCar, buildCafeTerrace, buildPalm, buildStreetLight, buildStreetProp, MaterialLibrary, DEG } from '@/assets/vice7r';
import { brief, hotelParams } from './layout';

/** Silhouette readability lineup: each hero asset in its most characteristic profile, fitted to a 5x2 grid of cells (ortho, 16 x 9 units). */
export function buildSilhouetteLineup(lib: MaterialLibrary): { root: THREE.Group; camera: THREE.OrthographicCamera } {
  const coral = brief.hotels.find((h) => h.id === 'h2_coral_almas')!;
  const belmont = brief.hotels.find((h) => h.id === 'h5_belmont')!;
  const props = new THREE.Group();
  (['hydrant', 'parkingMeter', 'trashBin', 'newsBox', 'bollard'] as const).forEach((k, i) => {
    const p = buildStreetProp(`sil_${k}`, k, lib);
    p.position.x = i * 0.75;
    props.add(p);
  });
  const set = buildCafeTerrace({ id: 'sil_cafe', rowsX: [0], tablesZ: [0], umbrellaRowX: 0, planters: [], menuBoard: { x: 1.6, z: 0 }, seed: 7, chairOffsetZ: brief.furniture.chair.offsetZ, planterDims: brief.furniture.planter }, lib);
  const items: [THREE.Object3D, number][] = [
    [buildArtDecoHotel(hotelParams(coral, 1, false), lib), -55 * DEG],         // 3/4 from south-east: pylon blade + crown, stepped parapet, canopy, eyebrows
    [buildArtDecoHotel(hotelParams(belmont, 4, false), lib), Math.PI - 45 * DEG], // 3/4 from north-east: drum tower + wrapped eyebrows
    [buildPalm({ id: 'sil_coconut', species: 'coconut', height: 11, leanAz: 90, lean: 1.8, seed: 11 }, lib), 0],
    [buildPalm({ id: 'sil_royal', species: 'royal', height: 14, leanAz: 90, lean: 0.3, seed: 12 }, lib), 0],
    [buildClassicCar({ id: 'sil_convertible', variant: 'convertible', paint: 'car_paint_pearl', lightsOn: false }, lib), 0],
    [buildClassicCar({ id: 'sil_coupe', variant: 'coupe', paint: 'car_paint_red', lightsOn: false }, lib), 0],
    [set, -90 * DEG],
    [buildStreetLight('sil_light', 8.5, 1.9, lib), 0],
    [props, 0],
  ];
  const root = new THREE.Group();
  const cellW = 3.2, cellH = 4.5;
  items.forEach(([o, rot], i) => {
    const holder = new THREE.Group();
    o.rotation.y = rot;
    holder.add(o);
    holder.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(holder);
    const size = b.getSize(new THREE.Vector3());
    const s = Math.min((cellW * 0.86) / size.x, (cellH * 0.82) / size.y);
    const col = i % 5, row = Math.floor(i / 5);
    holder.scale.setScalar(s);
    holder.position.set(-8 + cellW * (col + 0.5) - ((b.min.x + b.max.x) / 2) * s, 4.5 - cellH * (row + 1) + 0.35 - b.min.y * s, -b.max.z * s - 1);
    root.add(holder);
  });
  const camera = new THREE.OrthographicCamera(-8, 8, 4.5, -4.5, 0.1, 200);
  camera.position.set(0, 0, 80);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return { root, camera };
}
