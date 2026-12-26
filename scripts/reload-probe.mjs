import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = 'test-results';
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await ctx1.newPage();
const p2 = await ctx2.newPage();
const errors = [];
for (const [name, p] of [['p1', p1], ['p2', p2]]) {
  p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
  p.on('crash', () => console.log(name, 'PAGE CRASHED'));
}
await p1.goto(BASE, { waitUntil: 'domcontentloaded' });
await p1.waitForTimeout(900);
await p1.locator('#create-name').fill('Alice');
await p1.getByRole('button', { name: /Crea stanza/i }).click();
await p1.waitForURL(/\/r\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = p1.url().split('/r/')[1];
await p2.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
await p2.waitForTimeout(700);
await p2.locator('#lobby-join-name').fill('Bob');
await p2.getByRole('button', { name: /Entra nella stanza/i }).last().click();
await p2.waitForTimeout(900);
await p1.waitForTimeout(600);
await p1.getByRole('button', { name: /Avvia partita/i }).click();
await p1.waitForTimeout(2500);
await p2.waitForTimeout(500);
console.log('before reload p1 buttons', JSON.stringify((await p1.locator('button:visible').allInnerTexts()).filter(Boolean)));

// Ricarica il giocatore attivo (Alice): deve rientrare automaticamente.
await p1.reload({ waitUntil: 'domcontentloaded' });
await p1.waitForTimeout(5000);
console.log('after reload url', p1.url(), 'closed', p1.isClosed());
const safe = async (fn) => {
  try {
    return await Promise.race([
      fn(),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 8s')), 8000)),
    ]);
  } catch (e) {
    return `ERR ${e.message}`;
  }
};
console.log('state', await safe(() => p1.evaluate(() => ({ ready: document.readyState, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 320) }))));
console.log('buttons', await safe(() => p1.locator('button:visible').allInnerTexts()));
console.log('p2 text', await safe(() => p2.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 240))));
try { await safe(() => p1.screenshot({ path: `${OUT}/reload-p1.png`, timeout: 8000 })); } catch {}
console.log('errors', JSON.stringify(errors, null, 2));
await browser.close();
