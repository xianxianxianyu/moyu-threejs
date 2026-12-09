import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createStoneLantern() {
    const group = new THREE.Group();
    const stoneMat = createMaterial('weathered-mossy-stone');

    const baseGeo = new THREE.CylinderGeometry(0.4, 0.5, 0.4, 6);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.2;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const postGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.2, 6);
    const post = new THREE.Mesh(postGeo, stoneMat);
    post.position.y = 1.0;
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);

    const capGeo = new THREE.ConeGeometry(0.8, 0.6, 6);
    const cap = new THREE.Mesh(capGeo, stoneMat);
    cap.position.y = 1.9;
    cap.castShadow = true;
    cap.receiveShadow = true;
    group.add(cap);

    const light = new THREE.PointLight(0xff8833, 1, 10);
    light.position.y = 1.5;
    group.add(light);

    return group;
}
