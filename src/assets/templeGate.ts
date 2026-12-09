import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createTempleGate() {
    const group = new THREE.Group();
    const woodMat = createMaterial('faded-vermilion-wood');
    const tileMat = createMaterial('glazed-roof-tile');

    for (let x of [-2, 2]) {
        const pillarGeo = new THREE.CylinderGeometry(0.3, 0.3, 6);
        const pillar = new THREE.Mesh(pillarGeo, woodMat);
        pillar.position.set(x, 3, 0);
        pillar.castShadow = true;
        pillar.receiveShadow = true;
        group.add(pillar);
    }

    const beamGeo = new THREE.BoxGeometry(5, 0.5, 0.6);
    const beam = new THREE.Mesh(beamGeo, woodMat);
    beam.position.y = 5;
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);

    const roofGeo = new THREE.BoxGeometry(6, 0.5, 1.5);
    const roof = new THREE.Mesh(roofGeo, tileMat);
    roof.position.y = 5.5;
    roof.castShadow = true;
    roof.receiveShadow = true;
    group.add(roof);

    return group;
}
