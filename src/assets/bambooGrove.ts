import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createBambooGrove() {
    const group = new THREE.Group();
    const culmMat = createMaterial('bamboo-culm');

    const count = 60;
    // segmented bamboo
    const culmGeo = new THREE.CylinderGeometry(0.06, 0.08, 12, 6, 12);
    // add slight displacement to geometry for nodes
    const pos = culmGeo.attributes.position;
    for(let i=0; i<pos.count; i++) {
        const y = pos.getY(i);
        // swell at nodes every 1 unit
        if (Math.abs(y % 1) < 0.05) {
            pos.setX(i, pos.getX(i) * 1.15);
            pos.setZ(i, pos.getZ(i) * 1.15);
        }
    }
    culmGeo.computeVertexNormals();

    const culmMesh = new THREE.InstancedMesh(culmGeo, culmMat, count);
    culmMesh.castShadow = true;
    culmMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
        let x = (Math.random() - 0.5) * 25;
        let z = (Math.random() - 0.5) * 20;
        
        // Strictly avoid central corridor |x| < 4
        if (Math.abs(x) < 4.0) {
            x = x > 0 ? x + 4 : x - 4;
        }
        
        dummy.position.set(x, 6, z);
        dummy.rotation.z = (Math.random() - 0.5) * 0.15;
        dummy.rotation.x = (Math.random() - 0.5) * 0.15;
        dummy.updateMatrix();
        culmMesh.setMatrixAt(i, dummy.matrix);
    }
    group.add(culmMesh);

    return group;
}
