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

async function setup() {
  await p1.goto(BASE, { waitUntil: 'domcontentloaded' });
  await p1.waitForTimeout(1200);
  await p1.locator('#create-name').fill('Alice');
  await p1.getByRole('button', { name: /Crea stanza/i }).click();
  await p1.waitForURL(/\/r\/[A-Z0-9]{6}/, { timeout: 15000 });
  const code = p1.url().split('/r/')[1];
  await p2.goto(`${BASE}/r/${code}`, { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(900);
  await p2.locator('#lobby-join-name').fill('Bob');
  await p2.getByRole('button', { name: /Entra nella stanza/i }).last().click();
  await p2.waitForTimeout(1200);
  await p1.waitForTimeout(700);
  await p1.getByRole('button', { name: /Avvia partita/i }).click();
  await p1.waitForTimeout(3500);
  return code;
}

const code = await setup();
console.log('room', code);
for (let turn = 0; turn < 8; turn++) {
  // capisci chi è attivo dal testo dei pulsanti
  let actor = null;
  for (const [name, p] of [['p1', p1], ['p2', p2]]) {
    const btns = await p.locator('button:visible').allInnerTexts();
    if (btns.some((b) => /Lancia i dadi|Tira per il doppio/i.test(b))) actor = [name, p];
  }
  if (!actor) {
    const t1 = (await p1.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600);
    const t2 = (await p2.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600);
    console.log('NO ACTOR. p1:', t1, '\np2:', t2);
    break;
  }
  const [an, ap] = actor;
  console.log(`\n--- step ${turn} actor ${an} ---`);
  await ap.getByRole('button', { name: /Lancia i dadi|Tira per il doppio/i }).first().click();
  await ap.waitForTimeout(4500);
  const dialogText = await ap.locator('[role="dialog"]').allInnerTexts().catch(() => []);
  console.log('dialogs', JSON.stringify(dialogText.map((t) => t.replace(/\s+/g, ' ').slice(0, 220))));
  const btns = (await ap.locator('button:visible').allInnerTexts()).filter(Boolean);
  console.log('buttons', JSON.stringify(btns.slice(0, 24)));
  const other = an === 'p1' ? p2 : p1;
  const otherDialogs = await other.locator('[role="dialog"]').allInnerTexts().catch(() => []);
  console.log('other dialogs', JSON.stringify(otherDialogs.map((t) => t.replace(/\s+/g, ' ').slice(0, 140))));
  if (turn === 0) {
    await ap.screenshot({ path: `${OUT}/turn1-${an}.png` });
    await other.screenshot({ path: `${OUT}/turn1-other.png` });
  }
  // prova a premere il primo pulsante utile nel dialog (Compra / Continua / Passa / Rifiuta / Paga)
  const action = ap.getByRole('button', { name: /^(Compra|Continua|Rifiuta|Passa|Paga|Fine turno)/i }).first();
  if (await action.count()) {
    const txt = await action.innerText().catch(() => '');
    console.log('click action:', txt.replace(/\s+/g, ' '));
    await action.click().catch((e) => console.log('click fail', e.message));
    await ap.waitForTimeout(3000);
  }
  // se dopo l'azione c'è di nuovo da fine turno / lancio, lascia proseguire
  for (const [name, p] of [['p1', p1], ['p2', p2]]) {
    const t = (await p.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 260);
    console.log(name, 'body:', t);
  }
}
console.log('errors', JSON.stringify(errors, null, 2));
await browser.close();
