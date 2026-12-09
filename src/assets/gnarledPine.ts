import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createGnarledPine() {
    const group = new THREE.Group();
    const barkMat = createMaterial('pine-bark');
    const leafMat = createMaterial('bamboo-leaf'); 

    const trunkPath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.5, 3, 0.5),
        new THREE.Vector3(-1, 6, 1),
        new THREE.Vector3(-0.5, 9, -0.5)
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkPath, 20, 0.4, 8, false);
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    group.add(trunk);

    // Layered flattened pads
    const padGeo = new THREE.CylinderGeometry(2, 2.5, 0.4, 8);
    for (let i = 0; i < 5; i++) {
        const pad = new THREE.Mesh(padGeo, leafMat);
        const pt = trunkPath.getPointAt(0.5 + i * 0.1);
        pad.position.copy(pt);
        pad.position.x += (Math.random() - 0.5) * 3;
        pad.position.z += (Math.random() - 0.5) * 3;
        pad.rotation.x = (Math.random() - 0.5) * 0.2;
        pad.rotation.z = (Math.random() - 0.5) * 0.2;
        pad.castShadow = true;
        group.add(pad);
    }

    return group;
}
