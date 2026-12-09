import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createGnarledPine() {
    const group = new THREE.Group();
    const barkMat = createMaterial('pine-bark');
    const leafMat = createMaterial('bamboo-leaf'); // reuse leaf mat for pine needles roughly

    const trunkGeo = new THREE.CylinderGeometry(0.4, 0.6, 8, 7);
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.position.y = 4;
    trunk.rotation.z = 0.2;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    for (let i = 0; i < 3; i++) {
        const canopyGeo = new THREE.SphereGeometry(2.5, 8, 8);
        const canopy = new THREE.Mesh(canopyGeo, leafMat);
        canopy.position.set(
            (Math.random() - 0.5) * 4,
            6 + i * 2,
            (Math.random() - 0.5) * 4
        );
        canopy.scale.y = 0.5;
        canopy.castShadow = true;
        group.add(canopy);
    }

    return group;
}
