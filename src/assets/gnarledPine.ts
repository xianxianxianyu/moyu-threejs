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

    // bend it into a cone-like cluster or use sphere with custom normals
    const clumpGeo = new THREE.SphereGeometry(1.5, 12, 12);
    const pos = clumpGeo.attributes.position;
    for(let j=0; j<pos.count; j++) {
        pos.setY(j, pos.getY(j) * 0.4); // flatten
        pos.setX(j, pos.getX(j) + (Math.random()-0.5)*0.2);
        pos.setZ(j, pos.getZ(j) + (Math.random()-0.5)*0.2);
    }
    clumpGeo.computeVertexNormals();

    for (let i = 0; i < 8; i++) {
        const pad = new THREE.Mesh(clumpGeo, leafMat);
        const pt = trunkPath.getPointAt(0.3 + (i / 8) * 0.7);
        pad.position.copy(pt);
        pad.position.x += (Math.random() - 0.5) * 4;
        pad.position.z += (Math.random() - 0.5) * 4;
        pad.rotation.x = (Math.random() - 0.5) * 0.4;
        pad.rotation.z = (Math.random() - 0.5) * 0.4;
        pad.castShadow = true;
        group.add(pad);
    }

    return group;
}
