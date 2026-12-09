import * as THREE from 'three';
import { 
    createKeepersShrine, createStoneCourtyard, createStoneLantern,
    createBronzeCauldron, createTempleGate, createBambooGrove,
    createGnarledPine, createMossyBoulders 
} from '../../../assets';
import { createMaterial } from '../../../core/layerStack';

export function buildScene() {
    const scene = new THREE.Scene();

    // Lighting setup
    const ambientLight = new THREE.AmbientLight(0x88abc2, 0.5); // moonlight ambient
    scene.add(ambientLight);

    const moonLight = new THREE.DirectionalLight(0x88abc2, 1.5);
    moonLight.position.set(-10, 15, -10);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.width = 2048;
    moonLight.shadow.mapSize.height = 2048;
    moonLight.shadow.camera.left = -15;
    moonLight.shadow.camera.right = 15;
    moonLight.shadow.camera.top = 15;
    moonLight.shadow.camera.bottom = -15;
    moonLight.shadow.bias = -0.001;
    scene.add(moonLight);

    // Assets
    const courtyard = createStoneCourtyard();
    scene.add(courtyard);

    const shrine = createKeepersShrine();
    shrine.position.set(0, 1.1, -2);
    scene.add(shrine);

    const gate = createTempleGate();
    gate.position.set(0, 1.1, -8);
    scene.add(gate);

    const cauldron = createBronzeCauldron();
    cauldron.position.set(0, 1.1, 1);
    scene.add(cauldron);

    const lantern1 = createStoneLantern();
    lantern1.position.set(-3, 1.1, 2);
    scene.add(lantern1);

    const lantern2 = createStoneLantern();
    lantern2.position.set(3, 1.1, 2);
    scene.add(lantern2);

    const bamboo = createBambooGrove();
    scene.add(bamboo);

    const pine1 = createGnarledPine();
    pine1.position.set(-6, 0, -4);
    scene.add(pine1);

    const pine2 = createGnarledPine();
    pine2.position.set(6, 0, -2);
    scene.add(pine2);

    const boulders = createMossyBoulders();
    scene.add(boulders);

    // God rays (volumetric cones)
    const godRayGeo = new THREE.ConeGeometry(3, 20, 32);
    const godRayMat = new THREE.MeshBasicMaterial({ 
        color: 0x88abc2, 
        transparent: true, 
        opacity: 0.15,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const godRay = new THREE.Mesh(godRayGeo, godRayMat);
    godRay.position.set(-5, 10, -5);
    godRay.rotation.set(Math.PI/4, 0, -Math.PI/4);
    scene.add(godRay);

    return scene;
}

export function buildLookdevSheet() {
    const scene = new THREE.Scene();

    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(5, 5, 5);
    scene.add(light);
    scene.add(new THREE.AmbientLight(0xffffff, 0.5));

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
