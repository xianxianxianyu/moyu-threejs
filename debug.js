
import { chromium } from 'playwright';
import { createServer } from 'vite';

(async () => {
    const server = await createServer({
        server: { port: 5173 },
        root: process.cwd()
    });
    await server.listen();

    const browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    
    page.on('console', msg => console.log('LOG:', msg.text()));
    
    await page.goto('http://localhost:5173/?lookdev=soft-clay&capture=1&backend=webgl');
    await page.waitForTimeout(3000);
    
    const info = await page.evaluate(() => {
        const s = window.__SCENE__;
        const c = window.__CAMERA__;
        return {
            children: s ? s.children.map(c => c.type) : 'no scene',
            cameraPos: c ? c.position : 'no camera'
        };
    });
    console.log(info);
    
    await browser.close();
    await server.close();
})();
