// Smoke visivo rapido (lead): apre una URL, cattura console/errori e salva screenshot.
// Uso: node scripts/visual-check.mjs [url] [screenshot.png] [width] [height]
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://localhost:3000/';
const out = process.argv[3] ?? 'test-results/shot.png';
const width = Number(process.argv[4] ?? 1440);
const height = Number(process.argv[5] ?? 900);

const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
const page = await context.newPage();
const logs = [];
page.on('console', (msg) => {
  if (msg.type() === 'error' || msg.type() === 'warning') logs.push(`[${msg.type()}] ${msg.text()}`);
});
page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));
page.on('requestfailed', (req) => logs.push(`[requestfailed] ${req.url()} ${req.failure()?.errorText}`));

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(3500);
await page.screenshot({ path: out, fullPage: false });
const title = await page.title();
const bodyText = (await page.locator('body').innerText()).slice(0, 600).replace(/\s+/g, ' ');
const canvas = await page.locator('canvas').count();
console.log(JSON.stringify({ title, canvas, out, logs: logs.slice(0, 30), bodyText }, null, 2));
await browser.close();
