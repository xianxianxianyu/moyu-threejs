import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createKeepersShrine() {
    const group = new THREE.Group();
    const stoneMat = createMaterial('weathered-mossy-stone');
    const woodMat = createMaterial('aged-temple-wood');
    const tileMat = createMaterial('glazed-roof-tile');

    const baseGeo = new THREE.BoxGeometry(4, 0.5, 4);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.25;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const pillarGeo = new THREE.CylinderGeometry(0.15, 0.15, 3);
    for (let x of [-1.5, 1.5]) {
        for (let z of [-1.5, 1.5]) {
            const pillar = new THREE.Mesh(pillarGeo, woodMat);
            pillar.position.set(x, 2, z);
            pillar.castShadow = true;
            pillar.receiveShadow = true;
            group.add(pillar);
        }
    }

    const roofGeo = new THREE.ConeGeometry(3.5, 2, 4);
    const roof = new THREE.Mesh(roofGeo, tileMat);
    roof.position.y = 4.5;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    roof.receiveShadow = true;
    group.add(roof);

    return group;
}
