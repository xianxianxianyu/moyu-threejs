
import * as THREE from 'three';
const renderer = new THREE.WebGLRenderer();
renderer.setSize(800, 600);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('red');
const camera = new THREE.PerspectiveCamera(75, 800/600, 0.1, 1000);
camera.position.z = 5;
const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
scene.add(mesh);
renderer.render(scene, camera);
console.log('RENDERED!');
