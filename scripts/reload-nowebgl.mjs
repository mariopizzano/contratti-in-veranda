import { chromium } from '@playwright/test';
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await ctx1.newPage();
const p2 = await ctx2.newPage();
const logs = [];
let reloadPhase = false;
for (const [name, p] of [['p1', p1], ['p2', p2]]) {
  p.on('pageerror', (e) => logs.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' || (reloadPhase && name === 'p1' && m.type() === 'log')) logs.push(`${name} console[${m.type()}]: ${m.text().slice(0, 200)}`); });
  p.on('crash', () => logs.push(`${name} CRASH`));
}
await p1.goto(BASE, { waitUntil: 'domcontentloaded' });
await p1.waitForTimeout(800);
await p1.locator('#create-name').fill('Alice');
await p1.getByRole('button', { name: /Crea stanza/i }).click();
await p1.waitForURL(/\/r\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = p1.url().split('/r/')[1];
await p2.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
await p2.waitForTimeout(600);
await p2.locator('#lobby-join-name').fill('Bob');
await p2.getByRole('button', { name: /Entra nella stanza/i }).last().click();
await p2.waitForTimeout(800);
await p1.waitForTimeout(500);
await p1.getByRole('button', { name: /Avvia partita/i }).click();
await p1.waitForTimeout(2500);
console.log('started, disable webgl on p1 for next load');
await p1.addInitScript(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    if (typeof type === 'string' && type.toLowerCase().includes('webgl')) return null;
    return orig.call(this, type, ...args);
  };
});
reloadPhase = true;
await p1.reload({ waitUntil: 'domcontentloaded' });
for (let i = 0; i < 6; i++) {
  await new Promise((r) => setTimeout(r, 2000));
  const res = await Promise.race([
    p1.evaluate(() => ({ ready: document.readyState, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 280) })),
    new Promise((r) => setTimeout(() => r('TIMEOUT'), 3000)),
  ]);
  console.log('t+' + (i + 1) * 2 + 's', typeof res === 'string' ? res : res.text);
  if (typeof res !== 'string' && res.text.includes('Lancia i dadi')) break;
}
console.log('logs', JSON.stringify(logs));
await browser.close();
