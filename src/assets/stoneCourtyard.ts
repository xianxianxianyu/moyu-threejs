import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createStoneCourtyard() {
    const group = new THREE.Group();
    const wetMat = createMaterial('wet-flagstone');
    const stoneMat = createMaterial('weathered-mossy-stone');
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x111815, roughness: 1.0 });

    // 80x80 terrain
    const floorGeo = new THREE.PlaneGeometry(80, 80, 64, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const pos = floorGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        // create valley, cliffs on sides
        let h = (Math.sin(x * 0.1) * Math.sin(z * 0.1)) * 2;
        if (Math.abs(x) > 10) h += (Math.abs(x) - 10) * 1.5; // rising cliffs
        pos.setY(i, h - 0.5);
    }
    floorGeo.computeVertexNormals();
    const floor = new THREE.Mesh(floorGeo, groundMat);
    floor.receiveShadow = true;
    group.add(floor);

    // Flat courtyard area
    const courtGeo = new THREE.PlaneGeometry(16, 16, 16, 16);
    courtGeo.rotateX(-Math.PI / 2);
    // slightly perturb
    const cpos = courtGeo.attributes.position;
    for(let i=0; i<cpos.count; i++) {
        cpos.setY(i, cpos.getY(i) + (Math.random()-0.5)*0.05);
    }
    courtGeo.computeVertexNormals();
    const court = new THREE.Mesh(courtGeo, wetMat);
    court.position.set(0, 0.05, 0);
    court.receiveShadow = true;
    group.add(court);

    // Uneven stone steps
    for (let i = 0; i < 14; i++) {
        const stepGeo = new THREE.BoxGeometry(6, 0.2, 0.6);
        const step = new THREE.Mesh(stepGeo, stoneMat);
        step.position.set((Math.random()-0.5)*0.1, 0.1 + i * 0.18, 5 + i * 0.5);
        step.rotation.x = (Math.random()-0.5)*0.05;
        step.rotation.z = (Math.random()-0.5)*0.02;
        step.castShadow = true;
        step.receiveShadow = true;
        group.add(step);
    }

    return group;
}
