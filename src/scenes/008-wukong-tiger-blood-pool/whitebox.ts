import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { abs, color, float, fract, fwidth, max, min, mix, positionWorld, step } from 'three/tsl';
import brief from './brief.json';
import { tagAsset } from '../../assets/wukongTiger';

export interface WhiteboxBuild {
  root: THREE.Group;
  placed: THREE.Object3D[];
}

function createGridMaterial(): THREE.Material {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0 });
  const p = positionWorld;
  const g1 = min(abs(fract(p.x).sub(0.5)), abs(fract(p.z).sub(0.5)));
  const g2 = abs(fract(p.y).sub(0.5));
  const w = max(fwidth(p.x), float(0.015));
  const line = max(float(1).sub(step(w.mul(1.8), g1)), float(1).sub(step(w.mul(1.8), g2)).mul(0.6));
  mat.colorNode = mix(color('#c6c1b8'), color('#847d73'), line.mul(0.55));
  mat.name = 'R1/whitebox-grid';
  return mat;
}

/**
 * R1 Whitebox & Scale Layout:
 * Builds exact metric proxy volumes (`1 unit = 1 m`) straight from `brief.json` elements
 * so R1 gates verify 100% inventory, grounding, scale, camera clearance, and 0% void rays.
 */
export function buildWhiteboxScene(): WhiteboxBuild {
  const root = new THREE.Group();
  root.name = 'tigerWhiteboxRoot';
  const placed: THREE.Object3D[] = [];
  const mat = createGridMaterial();

  for (const el of brief.elements) {
    const [w, h, d] = el.dims as [number, number, number];
    const [x, y, z] = el.pos as [number, number, number];
    const group = new THREE.Group();

    if (el.id === 'sandstoneCanyon') {
      // Surrounding canyon ring walls + floor skirt so 0% void rays in R1 too
      const floor = new THREE.Mesh(new THREE.CircleGeometry(140, 28).rotateX(-Math.PI / 2), mat);
      floor.position.set(0, -0.4, -10);
      floor.receiveShadow = true;
      group.add(floor);

      const wallSpecs: Array<[number, number, number, number, number, number]> = [
        [-14, 14, -26, 28, 30, 14],
        [20, 12, -24, 24, 26, 16],
        [10, 1.8, -12.6, 8, 3.6, 7],
        [-24, 9, -4, 14, 20, 34],
        [24, 9, -4, 14, 20, 34],
        [0, 11, -68, 120, 28, 18],
        [0, 8, 42, 120, 20, 18],
      ];
      for (const [wx, wy, wz, ww, wh, wd] of wallSpecs) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(ww, wh, wd), mat);
        m.position.set(wx, wy, wz);
        m.castShadow = m.receiveShadow = true;
        group.add(m);
      }
    } else if (el.id === 'bloodPool') {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y - h * 0.5, z);
      m.receiveShadow = true;
      group.add(m);
    } else {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(0, h * 0.5, 0);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      group.position.set(x, y, z);
    }

    tagAsset(group, el.id, el.contact as 'flush' | 'rooted', [w, h, d]);
    root.add(group);
    placed.push(group);
  }

  root.updateMatrixWorld(true);
  return { root, placed };
}
