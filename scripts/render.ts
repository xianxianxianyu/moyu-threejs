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

    // Use WebGL fallback explicitly for Playwright rendering if WebGPU is flaky headless on macOS
    const backend = 'webgl'; 

    const browser = await chromium.launch({
        args: [
            '--use-gl=angle',
            '--use-angle=metal'
        ]
    });
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();

    page.on('console', msg => console.log('PAGE LOG:', msg.text()));
    page.on('pageerror', err => console.error('PAGE ERROR:', err));

    async function capture(url: string, outPath: string) {
        console.log(`Rendering ${url} to ${outPath}`);
        await page.goto(url);
        
        // Wait for ready flag
        await page.waitForFunction(() => (window as any).__RENDER_READY__ === true, { timeout: 30000 });
        // Give it a little more time to ensure swapchain presented
        await page.waitForTimeout(1000);
        
        const dir = path.dirname(outPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        
        const buffer = await page.screenshot({ path: outPath });
        
        // Basic non-blank check (if < 10KB it's likely just white background with text)
        if (buffer.length < 10000) {
            console.error(`ERROR: ${outPath} is too small (${buffer.length} bytes), likely blank!`);
            process.exit(1);
        }
        
        const meta = await page.evaluate(() => (window as any).__RENDER_META__);
        return meta;
    }

    if (lookdevIdx >= 0) {
        const mat = args[lookdevIdx + 1];
        await capture(`http://localhost:5173/?lookdev=${mat}&capture=1&backend=${backend}`, `renders/lookdev/${mat}.png`);
    } else if (sceneIdx >= 0 && roundIdx >= 0) {
        const scene = args[sceneIdx + 1];
        const round = args[roundIdx + 1];
        const base = `src/scenes/${scene}/${round}/renders`;
        
        const views = ['hero', 'top45', 'closeup'];
        let lastMeta: any;
        for (const v of views) {
            lastMeta = await capture(`http://localhost:5173/?scene=${scene}&round=${round}&view=${v}&capture=1&backend=${backend}`, `${base}/${v}.png`);
        }
        
        // Ensure hero and top45 are not byte identical
        const heroBuf = fs.readFileSync(`${base}/hero.png`);
        const top45Buf = fs.readFileSync(`${base}/top45.png`);
        if (heroBuf.equals(top45Buf)) {
            console.error(`ERROR: hero.png and top45.png are byte-identical!`);
            process.exit(1);
        }

        await capture(`http://localhost:5173/?lookdevSheet=1&capture=1&backend=${backend}`, `${base}/lookdev-sheet.png`);
        
        // Create overview.png using a temporary HTML layout
        const overviewHtml = `
        <!DOCTYPE html>
        <html>
        <head>
        <style>
            body { margin: 0; background: #222; color: #fff; font-family: sans-serif; }
            .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px; }
            .cell { display: flex; flex-direction: column; align-items: center; }
            img { max-width: 100%; border: 2px solid #555; }
            .label { margin-top: 5px; font-weight: bold; }
        </style>
        </head>
        <body>
            <div class="grid">
                <div class="cell"><img src="file://${process.cwd()}/${base}/hero.png"><div class="label">Hero</div></div>
                <div class="cell"><img src="file://${process.cwd()}/${base}/top45.png"><div class="label">Top 45</div></div>
                <div class="cell"><img src="file://${process.cwd()}/${base}/closeup.png"><div class="label">Close-up</div></div>
                <div class="cell"><img src="file://${process.cwd()}/${base}/lookdev-sheet.png"><div class="label">LookDev</div></div>
            </div>
        </body>
        </html>
        `;
        const tempHtml = path.join(process.cwd(), 'temp-overview.html');
        fs.writeFileSync(tempHtml, overviewHtml);
        
        await page.setViewportSize({ width: 2048, height: 1536 });
        await page.goto(`file://${tempHtml}`);
        // wait for images to load
        await page.waitForTimeout(1000);
        await page.screenshot({ path: `${base}/overview.png`, fullPage: true });
        fs.unlinkSync(tempHtml);

        fs.writeFileSync(`${base}/metrics.json`, JSON.stringify(lastMeta, null, 2));
    }

    await browser.close();
    await server.close();
}

run().catch(e => {
    console.error(e);
    process.exit(1);
});
