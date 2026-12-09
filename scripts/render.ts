import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'fs';
import path from 'path';

async function run() {
    const args = process.argv.slice(2);
    const lookdevIdx = args.indexOf('--lookdev');
    const sceneIdx = args.indexOf('--scene');
    const roundIdx = args.indexOf('--round');

    const server = await createServer({
        server: { port: 5173 },
        root: process.cwd()
    });
    await server.listen();

    const browser = await chromium.launch({
        args: [
            '--enable-unsafe-webgpu',
            '--use-vulkan=swiftshader',
            '--enable-features=Vulkan',
            '--use-angle=swiftshader',
            '--disable-gpu' // Force software fallback for headless consistency on mac
        ]
    });
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const page = await context.newPage();

    async function capture(url: string, outPath: string) {
        console.log(`Rendering ${url} to ${outPath}`);
        await page.goto(url);
        await page.waitForFunction(() => (window as any).__RENDER_READY__ === true, { timeout: 10000 });
        
        const dir = path.dirname(outPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        
        await page.screenshot({ path: outPath });
        
        const meta = await page.evaluate(() => (window as any).__RENDER_META__);
        return meta;
    }

    if (lookdevIdx >= 0) {
        const mat = args[lookdevIdx + 1];
        await capture(`http://localhost:5173/?lookdev=${mat}&capture=1`, `renders/lookdev/${mat}.png`);
    } else if (sceneIdx >= 0 && roundIdx >= 0) {
        const scene = args[sceneIdx + 1];
        const round = args[roundIdx + 1];
        const base = `src/scenes/${scene}/${round}/renders`;
        
        const views = ['hero', 'top45', 'closeup'];
        let lastMeta: any;
        for (const v of views) {
            lastMeta = await capture(`http://localhost:5173/?scene=${scene}&round=${round}&view=${v}&capture=1`, `${base}/${v}.png`);
        }
        await capture(`http://localhost:5173/?lookdevSheet=1&capture=1`, `${base}/lookdev-sheet.png`);
        
        // Mock overview composition for MVP
        fs.copyFileSync(`${base}/hero.png`, `${base}/overview.png`);
        
        fs.writeFileSync(`${base}/metrics.json`, JSON.stringify(lastMeta, null, 2));
    }

    await browser.close();
    await server.close();
}

run().catch(e => {
    console.error(e);
    process.exit(1);
});
