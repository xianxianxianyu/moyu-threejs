import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createBronzeCauldron() {
    const group = new THREE.Group();
    const bronzeMat = createMaterial('patinated-bronze');

    const bowlGeo = new THREE.SphereGeometry(0.8, 16, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    const bowl = new THREE.Mesh(bowlGeo, bronzeMat);
    bowl.position.y = 0.8;
    bowl.rotation.x = Math.PI;
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    group.add(bowl);

    const legGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.8);
    for (let i = 0; i < 3; i++) {
        const leg = new THREE.Mesh(legGeo, bronzeMat);
        const a = (i / 3) * Math.PI * 2;
        leg.position.set(Math.cos(a) * 0.5, 0.4, Math.sin(a) * 0.5);
        leg.castShadow = true;
        leg.receiveShadow = true;
        group.add(leg);
    }

    return group;
}
