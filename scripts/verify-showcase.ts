import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';

async function run() {
    const browser = await chromium.launch({
        args: [
            '--use-gl=angle',
            '--use-angle=metal'
        ]
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    let errCount = 0;
    let externalReqCount = 0;

    page.on('console', msg => {
        if (msg.type() === 'error') {
            console.error('PAGE ERROR LOG:', msg.text());
            errCount++;
        }
    });
    page.on('pageerror', err => {
        console.error('PAGE EXCEPTION:', err);
        errCount++;
    });
    page.on('request', req => {
        const url = req.url();
        if (!url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
            console.error('EXTERNAL REQUEST DETECTED:', url);
            externalReqCount++;
        }
    });

    const htmlPath = path.resolve('dist-showcase/showcase.html');
    await page.goto(`file://${htmlPath}`);
    
    // Give time to render
    await page.waitForTimeout(3000);

    const outPath = 'src/scenes/002-wukong-blackwind-shrine/v3/renders/standalone-verify.png';
    const dir = path.dirname(outPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await page.screenshot({ path: outPath });

    // Test a click
    await page.click('text=青铜香炉 / Censer');
    await page.waitForTimeout(1000);
    
    await browser.close();

    if (errCount > 0) {
        console.error(`FAILED: ${errCount} errors.`);
        process.exit(1);
    }
    if (externalReqCount > 0) {
        console.error(`FAILED: ${externalReqCount} external requests.`);
        process.exit(1);
    }

    const stat = fs.statSync(outPath);
    if (stat.size < 100000) {
        console.error(`FAILED: standalone-verify.png too small (${stat.size} bytes).`);
        process.exit(1);
    }
    
    console.log(`SUCCESS: Standalone verified. Screenshot: ${stat.size} bytes.`);
}

run().catch(e => {
    console.error(e);
    process.exit(1);
});
