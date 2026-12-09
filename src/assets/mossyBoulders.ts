import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createMossyBoulders() {
    const group = new THREE.Group();
    const stoneMat = createMaterial('weathered-mossy-stone');

    for (let i = 0; i < 6; i++) {
        const r = 1 + Math.random() * 2;
        const boulderGeo = new THREE.IcosahedronGeometry(r, 1);
        const boulder = new THREE.Mesh(boulderGeo, stoneMat);
        boulder.position.set(
            (Math.random() - 0.5) * 12,
            r * 0.5,
            (Math.random() - 0.5) * 12
        );
        boulder.castShadow = true;
        boulder.receiveShadow = true;
        group.add(boulder);
    }

    return group;
}
