import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const OUT = 'test-results';
import fs from 'node:fs';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p1 = await ctx1.newPage();
const p2 = await ctx2.newPage();
const errors = [];
for (const [name, p] of [['p1', p1], ['p2', p2]]) {
  p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text()}`); });
}
const btns = async (p) => (await p.locator('button:visible').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const bodyText = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');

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
console.log('room', code, 'p1 buttons', JSON.stringify(await btns(p1)), 'p2 buttons', JSON.stringify(await btns(p2)));

const pages = { p1, p2 };
const waitIdle = async (p, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const txt = await bodyText(p);
    if (!txt.includes('Azione in corso')) return true;
    await p.waitForTimeout(150);
  }
  return false;
};

for (let step = 0; step < 20; step++) {
  // attore con Lancia i dadi / Tira per il doppio
  let actor = null;
  for (const [name, p] of Object.entries(pages)) {
    const b = await btns(p);
    if (b.some((x) => /Lancia i dadi|Tira per il doppio/i.test(x))) actor = [name, p];
  }
  if (!actor) {
    console.log('NO ROLL ACTOR. p1:', (await bodyText(p1)).slice(0, 500));
    console.log('p2:', (await bodyText(p2)).slice(0, 500));
    break;
  }
  const [an, ap] = actor;
  console.log(`\n=== step ${step} actor ${an} ===`);
  await ap.getByRole('button', { name: /Lancia i dadi|Tira per il doppio/i }).first().click();
  await ap.waitForTimeout(120);
  const during = await bodyText(ap);
  console.log('during busy:', { hasBusy: during.includes('Azione in corso'), hasTotale: /Totale\s+\d/.test(during), hasDialog: (await ap.locator('[role="dialog"]').count()) });
  const idle = await waitIdle(ap);
  console.log('idle:', idle, 'buttons:', JSON.stringify(await btns(ap)));
  console.log('text:', (await bodyText(ap)).slice(0, 360));
  const other = an === 'p1' ? p2 : p1;
  console.log('other buttons:', JSON.stringify(await btns(other)), '| other text:', (await bodyText(other)).slice(0, 220));
  if (step === 0) {
    await ap.screenshot({ path: `${OUT}/step0-${an}.png` });
    await other.screenshot({ path: `${OUT}/step0-other.png` });
  }
  // azioni
  const clickIf = async (p, re, optional = true) => {
    const b = p.getByRole('button', { name: re }).first();
    if (await b.count()) {
      const t = (await b.innerText().catch(() => '')).replace(/\s+/g, ' ');
      await b.click();
      console.log('clicked:', t);
      await p.waitForTimeout(150);
      return true;
    }
    if (!optional) console.log('NOT FOUND:', String(re));
    return false;
  };
  // carta
  if (await ap.getByRole('button', { name: /Ho letto, continua/i }).count()) {
    await ap.screenshot({ path: `${OUT}/step${step}-card-${an}.png` });
    await clickIf(ap, /Ho letto, continua/i);
    await waitIdle(ap);
  }
  // acquisto
  if (await ap.getByRole('button', { name: /^Compra/i }).count()) {
    await ap.screenshot({ path: `${OUT}/step${step}-purchase-${an}.png` });
    if (step % 4 === 3) await clickIf(ap, /^Rifiuta/i);
    else await clickIf(ap, /^Compra/i);
    await waitIdle(ap);
    console.log('after purchase buttons:', JSON.stringify(await btns(ap)), 'text:', (await bodyText(ap)).slice(0, 240));
  }
  // asta
  if (await ap.getByRole('button', { name: /^Offri/i }).count() || await ap.getByRole('button', { name: /^Passa/i }).count()) {
    await ap.screenshot({ path: `${OUT}/step${step}-auction-${an}.png` });
    const bset = await btns(ap);
    console.log('auction buttons:', JSON.stringify(bset));
    if (await ap.getByRole('button', { name: /^Offri/i }).count()) await clickIf(ap, /^Offri/i);
    else if (await ap.getByRole('button', { name: /^Passa/i }).count()) await clickIf(ap, /^Passa/i);
    else if (await ap.getByRole('button', { name: /miglior offerente/i }).count()) {
      await ap.waitForTimeout(500);
      // prova a passare l'asta con l'altro se può
      if (await other.getByRole('button', { name: /^Passa/i }).count()) await clickIf(other, /^Passa/i);
    }
    await waitIdle(ap);
  }
  // debito
  if (await ap.getByRole('button', { name: /Paga €/i }).count() && (await bodyText(ap)).includes('deve')) {
    await clickIf(ap, /Paga €/i);
    await waitIdle(ap);
  }
  // fine turno
  if (await ap.getByRole('button', { name: /^Fine turno/i }).count()) {
    await clickIf(ap, /^Fine turno/i);
    await waitIdle(ap);
  }
  if (await ap.getByRole('button', { name: /^Esci$/i }).count() && (await bodyText(ap)).includes('Vincitore')) break;
  if (step === 2) await ap.screenshot({ path: `${OUT}/step${step}-${an}.png` });
}
console.log('errors', JSON.stringify(errors, null, 2));
await browser.close();
