import * as THREE from 'three';
import { 
    createKeepersShrine, createStoneCourtyard, createStoneLantern,
    createBronzeCauldron, createTempleGate, createBambooGrove,
    createGnarledPine, createMossyBoulders 
} from '../../../assets';
import { createMaterial } from '../../../core/layerStack';

export function buildScene() {
    const scene = new THREE.Scene();

    // PMREM & Hemisphere light for proper ambient sky fill
    const hemiLight = new THREE.HemisphereLight(0x5b7699, 0x2a221b, 1.0);
    scene.add(hemiLight);

    // Directional moonlight
    const moonLight = new THREE.DirectionalLight(0x8fb2d9, 2.2);
    moonLight.position.set(-15, 25, -15);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.width = 2048;
    moonLight.shadow.mapSize.height = 2048;
    moonLight.shadow.camera.left = -20;
    moonLight.shadow.camera.right = 20;
    moonLight.shadow.camera.top = 20;
    moonLight.shadow.camera.bottom = -20;
    moonLight.shadow.bias = -0.001;
    scene.add(moonLight);

    // Fog
    scene.fog = new THREE.FogExp2(0x1f313d, 0.02);
    scene.background = new THREE.Color(0x1f313d);

    // Assets
    const courtyard = createStoneCourtyard();
    scene.add(courtyard);

    // Shrine at the end of the steps
    const shrine = createKeepersShrine();
    shrine.position.set(0, 2.6, 12);
    scene.add(shrine);

    const gate = createTempleGate();
    gate.position.set(0, 2.6, 18);
    scene.add(gate);

    // Cauldron in midground
    const cauldron = createBronzeCauldron();
    cauldron.position.set(0, 0.1, 2);
    scene.add(cauldron);

    // Lanterns flanking steps
    const lantern1 = createStoneLantern();
    lantern1.position.set(-3.5, 0.3, 6);
    scene.add(lantern1);

    const lantern2 = createStoneLantern();
    lantern2.position.set(3.5, 0.3, 6);
    scene.add(lantern2);

    const lantern3 = createStoneLantern();
    lantern3.position.set(-3.5, 2.0, 10);
    scene.add(lantern3);

    const lantern4 = createStoneLantern();
    lantern4.position.set(3.5, 2.0, 10);
    scene.add(lantern4);

    // Framing bamboo (strictly outside corridor)
    const bamboo = createBambooGrove();
    scene.add(bamboo);

    // Framing pines
    const pine1 = createGnarledPine();
    pine1.position.set(-8, 1, 4);
    scene.add(pine1);

    const pine2 = createGnarledPine();
    pine2.position.set(8, 1, 8);
    scene.add(pine2);

    // Boulders strictly outside corridor
    const boulders = createMossyBoulders();
    boulders.children.forEach(c => {
        if (Math.abs(c.position.x) < 4) {
            c.position.x = c.position.x > 0 ? c.position.x + 5 : c.position.x - 5;
        }
    });
    scene.add(boulders);

    // God rays
    const godRayGeo = new THREE.ConeGeometry(5, 40, 32);
    const godRayMat = new THREE.MeshBasicMaterial({ 
        color: 0xffb347, 
        transparent: true, 
        opacity: 0.1,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const godRay = new THREE.Mesh(godRayGeo, godRayMat);
    godRay.position.set(-10, 20, 0);
    godRay.rotation.set(Math.PI/4, 0, -Math.PI/4);
    scene.add(godRay);

    return scene;
}

export function buildLookdevSheet() {
    const scene = new THREE.Scene();

    const hemiLight = new THREE.HemisphereLight(0x5b7699, 0x2a221b, 1.0);
    scene.add(hemiLight);

    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(5, 5, 5);
    scene.add(light);
    
    const fillLight = new THREE.DirectionalLight(0x8fb2d9, 1.0);
    fillLight.position.set(-5, 3, -5);
    scene.add(fillLight);

    const mats = [
        'weathered-mossy-stone',
        'wet-flagstone',
        'patinated-bronze',
        'aged-temple-wood'
    ];

    const geo = new THREE.SphereGeometry(1, 64, 64);

    mats.forEach((matName, i) => {
        const mat = createMaterial(matName);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.x = (i - 1.5) * 2.5;
        scene.add(mesh);
    });

    return scene;
}
