import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createKeepersShrine() {
    const group = new THREE.Group();
    const stoneMat = createMaterial('weathered-mossy-stone');
    const woodMat = createMaterial('aged-temple-wood');
    const tileMat = createMaterial('glazed-roof-tile');

    // Pedestal
    const baseGeo = new THREE.BoxGeometry(4.2, 0.3, 4.2);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.15;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const stepGeo = new THREE.BoxGeometry(3.8, 0.4, 3.8);
    const step = new THREE.Mesh(stepGeo, stoneMat);
    step.position.y = 0.5;
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);

    // Columns & Dougong
    const pillarGeo = new THREE.CylinderGeometry(0.12, 0.12, 3.5, 8);
    for (let x of [-1.6, 1.6]) {
        for (let z of [-1.6, 1.6]) {
            const pillar = new THREE.Mesh(pillarGeo, woodMat);
            pillar.position.set(x, 2.45, z);
            pillar.castShadow = true;
            pillar.receiveShadow = true;
            group.add(pillar);

            // Simple Dougong bracket
            const bracketGeo = new THREE.BoxGeometry(0.6, 0.2, 0.6);
            const bracket = new THREE.Mesh(bracketGeo, woodMat);
            bracket.position.set(x, 4.1, z);
            bracket.castShadow = true;
            bracket.receiveShadow = true;
            group.add(bracket);
        }
    }
    
    // Back wall
    const wallGeo = new THREE.BoxGeometry(3.2, 3.4, 0.2);
    const wall = new THREE.Mesh(wallGeo, woodMat);
    wall.position.set(0, 2.4, -1.6);
    wall.castShadow = true;
    wall.receiveShadow = true;
    group.add(wall);

    // Curved Roof
    // Create a sweep or use a deformed box/cone
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-2.5, 0);
    roofShape.quadraticCurveTo(0, 1.5, 2.5, 0);
    roofShape.lineTo(2.5, 0.2);
    roofShape.quadraticCurveTo(0, 1.7, -2.5, 0.2);
    
    const extrudeSettings = { depth: 4, bevelEnabled: true, bevelSegments: 2, steps: 2, bevelSize: 0.1, bevelThickness: 0.1 };
    const roofGeo = new THREE.ExtrudeGeometry(roofShape, extrudeSettings);
    roofGeo.translate(0, 0, -2);
    
    const roof = new THREE.Mesh(roofGeo, tileMat);
    roof.position.y = 4.3;
    roof.castShadow = true;
    roof.receiveShadow = true;
    group.add(roof);

    // Main ridge beam
    const ridgeGeo = new THREE.BoxGeometry(4.8, 0.4, 0.4);
    const ridge = new THREE.Mesh(ridgeGeo, tileMat);
    ridge.position.set(0, 5.8, 0);
    ridge.castShadow = true;
    ridge.receiveShadow = true;
    group.add(ridge);
    
    // Altar shrine key light
    const shrineLight = new THREE.PointLight(0xffb347, 1.5, 8);
    shrineLight.position.set(0, 2, 0);
    group.add(shrineLight);

    return group;
}
