import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createStoneCourtyard() {
    const group = new THREE.Group();
    const wetMat = createMaterial('wet-flagstone');
    const stoneMat = createMaterial('weathered-mossy-stone');

    const floorGeo = new THREE.PlaneGeometry(20, 20, 10, 10);
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, wetMat);
    floor.receiveShadow = true;
    group.add(floor);

    for (let i = 0; i < 5; i++) {
        const stepGeo = new THREE.BoxGeometry(6, 0.2, 1);
        const step = new THREE.Mesh(stepGeo, stoneMat);
        step.position.set(0, 0.1 + i * 0.2, 4 + i * 1);
        step.castShadow = true;
        step.receiveShadow = true;
        group.add(step);
    }

    return group;
}
