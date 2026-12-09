import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createBambooGrove() {
    const group = new THREE.Group();
    const culmMat = createMaterial('bamboo-culm');

    const count = 50;
    const culmGeo = new THREE.CylinderGeometry(0.05, 0.05, 10, 5);
    const culmMesh = new THREE.InstancedMesh(culmGeo, culmMat, count);
    culmMesh.castShadow = true;
    culmMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
        const x = (Math.random() - 0.5) * 15;
        const z = (Math.random() - 0.5) * 15;
        // avoid center
        if (Math.abs(x) < 3 && Math.abs(z) < 3) continue;
        
        dummy.position.set(x, 5, z);
        dummy.rotation.z = (Math.random() - 0.5) * 0.2;
        dummy.rotation.x = (Math.random() - 0.5) * 0.2;
        dummy.updateMatrix();
        culmMesh.setMatrixAt(i, dummy.matrix);
    }
    group.add(culmMesh);

    return group;
}
