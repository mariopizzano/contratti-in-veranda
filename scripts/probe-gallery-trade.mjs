import { chromium } from '@playwright/test';
import fs from 'node:fs';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = 'test-results';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p1 = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const p2 = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
for (const [name, p] of [['p1', p1], ['p2', p2]]) {
  p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
}
const btns = async (p) => (await p.locator('button:visible').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');

await p1.goto(BASE, { waitUntil: 'domcontentloaded' });
await p1.waitForTimeout(900);
// trova switch/checkbox buildWithoutMonopoly
const labels = await p1.locator('label').allInnerTexts();
console.log('has option label', labels.some((l) => l.includes('Costruzione senza monopolio')));
const sw = p1.getByText('Costruzione senza monopolio', { exact: false }).first();
console.log('switch count', await p1.getByRole('switch').count(), 'checkbox count', await p1.getByRole('checkbox').count());
console.log('switch names', await p1.getByRole('switch').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.closest('label')?.innerText?.replace(/\s+/g, ' ').slice(0, 80))));
// clicca lo switch vicino al testo
const swBox = await sw.boundingBox();
if (swBox) {
  const parentHtml = await sw.evaluate((el) => el.parentElement?.parentElement?.outerHTML?.slice(0, 600) ?? '');
  console.log('option html', parentHtml.replace(/\s+/g, ' ').slice(0, 500));
}
// prova checkbox/switch con nome accessibile
const toggle = p1.getByRole('switch', { name: /Costruzione senza monopolio/i }).or(p1.getByRole('checkbox', { name: /Costruzione senza monopolio/i }));
if (await toggle.count()) { await toggle.first().click(); console.log('toggled option'); } else { console.log('toggle not found via role'); }

await p1.locator('#create-name').fill('Alice');
await p1.getByRole('button', { name: /Crea stanza/i }).click();
await p1.waitForURL(/\/r\/[A-Z0-9]{6}/, { timeout: 15000 });
const code = p1.url().split('/r/')[1];
console.log('room', code);
await p2.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
await p2.waitForTimeout(600);
await p2.locator('#lobby-join-name').fill('Bob');
await p2.getByRole('button', { name: /Entra nella stanza/i }).last().click();
await p2.waitForTimeout(800);
await p1.waitForTimeout(500);
await p1.screenshot({ path: `${OUT}/lobby-option.png` });
await p1.getByRole('button', { name: /Avvia partita/i }).click();
await p1.waitForTimeout(2200);

const pages = { p1, p2 };
const waitIdle = async (p, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (!(await text(p)).includes('Azione in corso')) return true;
    await p.waitForTimeout(150);
  }
  return false;
};
// gioca finché qualcuno ha una proprietà
for (let step = 0; step < 12; step++) {
  let actor = null;
  for (const [name, p] of Object.entries(pages)) {
    if ((await btns(p)).some((x) => /Lancia i dadi|Tira per il doppio/i.test(x))) actor = [name, p];
  }
  if (!actor) break;
  const [, ap] = actor;
  const other = actor[0] === 'p1' ? p2 : p1;
  await ap.getByRole('button', { name: /Lancia i dadi|Tira per il doppio/i }).first().click();
  await waitIdle(ap);
  if (await ap.getByRole('button', { name: /Ho letto, continua/i }).count()) {
    await ap.getByRole('button', { name: /Ho letto, continua/i }).click();
    await waitIdle(ap);
  }
  if (await ap.getByRole('button', { name: /^Compra/i }).count()) {
    await ap.getByRole('button', { name: /^Compra/i }).click();
    await waitIdle(ap);
  }
  if (await ap.getByRole('button', { name: /^Fine turno/i }).count()) {
    await ap.getByRole('button', { name: /^Fine turno/i }).click();
    await waitIdle(ap);
  }
  // se l'altro è in asta, passa
  if (await other.getByRole('button', { name: /^Passa/i }).count()) {
    await other.getByRole('button', { name: /^Passa/i }).click();
    await other.waitForTimeout(300);
  }
  if ((await btns(p1)).includes('Le mie proprietà')) {
    const top = await text(p1);
    if (!/Alice[^€]*€ 1\.[0-9]{3}/.test(top) || true) {
      // controlla se qualcuno ha proprietà: apri gallery e vedi
    }
  }
  if (step >= 5) break;
}
// apri gallery su p1
await p1.getByRole('button', { name: /Le mie proprietà/i }).first().click();
await p1.waitForTimeout(700);
console.log('gallery p1 buttons:', JSON.stringify((await btns(p1)).slice(0, 20)));
console.log('gallery text:', (await text(p1)).slice(0, 380));
await p1.screenshot({ path: `${OUT}/gallery-p1.png` });
// chiudi gallery
const closeBtn = p1.getByRole('button', { name: /Torna al gioco/i }).first();
if (await closeBtn.count()) await closeBtn.click();
await p1.waitForTimeout(500);

// trade draft: clicca Scambia
await p1.getByRole('button', { name: /^Scambia$/i }).first().click();
await p1.waitForTimeout(500);
console.log('trade p1 buttons:', JSON.stringify(await btns(p1)));
console.log('trade p1 text:', (await text(p1)).slice(0, 360));
const bobBtn = p1.getByRole('button', { name: /^Bob$/i }).first();
if (await bobBtn.count()) { await bobBtn.click(); await p1.waitForTimeout(900); }
console.log('draft p1 buttons:', JSON.stringify((await btns(p1)).slice(0, 30)));
console.log('draft p1 text:', (await text(p1)).slice(0, 520));
await p1.screenshot({ path: `${OUT}/trade-draft-p1.png` });
await p2.screenshot({ path: `${OUT}/trade-draft-p2.png` });
console.log('errors', JSON.stringify(errors, null, 2));
await browser.close();
