import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = 'test-results';
const browser = await chromium.launch({
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await ctx1.newPage();
const p2 = await ctx2.newPage();
const errors = [];
for (const [name, p] of [['p1', p1], ['p2', p2]]) {
  p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
}

await p1.goto(BASE, { waitUntil: 'domcontentloaded' });
await p1.waitForTimeout(1200);
await p1.locator('#create-name').fill('Alice');
await p1.getByRole('button', { name: /Crea stanza/i }).click();
await p1.waitForURL(/\/r\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = p1.url().split('/r/')[1];
console.log('room code', code);

await p2.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
await p2.waitForTimeout(1000);
console.log('p2 buttons:', JSON.stringify(await p2.locator('button').allInnerTexts()));
const joinName = p2.locator('#lobby-join-name');
if (await joinName.count()) await joinName.fill('Bob');
const joinBtn = p2.getByRole('button', { name: /Entra nella stanza/i }).last();
await joinBtn.click();
await p2.waitForTimeout(1500);
console.log('p2 url', p2.url());
await p1.waitForTimeout(1200);
console.log('p1 buttons:', JSON.stringify(await p1.locator('button').allInnerTexts()));
await p1.screenshot({ path: `${OUT}/lobby-p1.png` });
await p1.screenshot({ path: `${OUT}/lobby-p1.png` });

const startBtn = p1.getByRole('button', { name: /Avvia partita/i });
console.log('start buttons', await startBtn.count(), await startBtn.first().isDisabled().catch(() => 'n/a'));
await startBtn.first().click();
await p1.waitForTimeout(3500);
await p2.waitForTimeout(1200);
await p1.screenshot({ path: `${OUT}/game-p1.png` });
await p2.screenshot({ path: `${OUT}/game-p2.png` });
console.log('p1 game buttons:', JSON.stringify(await p1.locator('button').allInnerTexts()));
console.log('p2 game buttons:', JSON.stringify(await p2.locator('button').allInnerTexts()));
console.log('errors', JSON.stringify(errors, null, 2));
console.log('READY', code);
await browser.close();
