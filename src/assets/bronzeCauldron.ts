import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createBronzeCauldron() {
    const group = new THREE.Group();
    const bronzeMat = createMaterial('patinated-bronze');

    // Rounded belly
    const bowlGeo = new THREE.SphereGeometry(0.8, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.7);
    const bowl = new THREE.Mesh(bowlGeo, bronzeMat);
    bowl.position.y = 1.0;
    bowl.rotation.x = Math.PI;
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    group.add(bowl);

    // Raised collar
    const collarGeo = new THREE.TorusGeometry(0.78, 0.05, 16, 32);
    const collar = new THREE.Mesh(collarGeo, bronzeMat);
    collar.position.y = 1.0;
    collar.rotation.x = Math.PI / 2;
    collar.castShadow = true;
    group.add(collar);

    // Handles
    const handleGeo = new THREE.TorusGeometry(0.2, 0.05, 16, 32, Math.PI);
    for (let i of [-1, 1]) {
        const handle = new THREE.Mesh(handleGeo, bronzeMat);
        handle.position.set(i * 0.8, 1.1, 0);
        handle.rotation.z = Math.PI / 2;
        handle.castShadow = true;
        group.add(handle);
    }

    // Cabriole legs
    const legPath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.2, 0.4, 0),
        new THREE.Vector3(0, 0.8, 0)
    ]);
    const legGeo = new THREE.TubeGeometry(legPath, 10, 0.08, 8, false);
    for (let i = 0; i < 3; i++) {
        const leg = new THREE.Mesh(legGeo, bronzeMat);
        const a = (i / 3) * Math.PI * 2;
        leg.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
        leg.lookAt(0, 0.4, 0);
        leg.castShadow = true;
        leg.receiveShadow = true;
        group.add(leg);
    }

    // Glowing ash & incense
    const ashGeo = new THREE.CylinderGeometry(0.7, 0.7, 0.1, 32);
    const ashMat = createMaterial('ember-charcoal');
    const ash = new THREE.Mesh(ashGeo, ashMat);
    ash.position.y = 0.95;
    group.add(ash);

    const stickGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.8);
    const stickMat = new THREE.MeshBasicMaterial({ color: 0xff3300 });
    for (let i = 0; i < 3; i++) {
        const stick = new THREE.Mesh(stickGeo, stickMat);
        stick.position.set((Math.random()-0.5)*0.2, 1.3, (Math.random()-0.5)*0.2);
        stick.rotation.set((Math.random()-0.5)*0.2, 0, (Math.random()-0.5)*0.2);
        group.add(stick);
    }

    // Golden wisp light
    const light = new THREE.PointLight(0xffb347, 1.5, 5);
    light.position.y = 1.5;
    group.add(light);

    // Wisp
    const wispGeo = new THREE.CylinderGeometry(0.1, 0.3, 3, 16, 1, true);
    const wispMat = new THREE.MeshBasicMaterial({ color: 0xffcc44, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false });
    const wisp = new THREE.Mesh(wispGeo, wispMat);
    wisp.position.y = 2.5;
    group.add(wisp);

    return group;
}
