
import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'fs';

fs.writeFileSync('src/main_debug.ts', `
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
`);

fs.writeFileSync('index_debug.html', `
<!DOCTYPE html>
<html>
  <head><style>body { margin: 0; }</style></head>
  <body><script type="module" src="/src/main_debug.ts"></script></body>
</html>
`);

(async () => {
    const server = await createServer({
        server: { port: 5174 },
        root: process.cwd()
    });
    await server.listen();

    const browser = await chromium.launch({
        headless: true,
        args: [
            '--use-gl=angle',
            '--use-angle=swiftshader'
        ]
    });
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('console', msg => console.log('LOG:', msg.text()));
    
    await page.goto('http://localhost:5174/index_debug.html');
    await page.waitForTimeout(3000);
    await page.screenshot({ path: 'debug2.png' });
    await browser.close();
    await server.close();
})();
