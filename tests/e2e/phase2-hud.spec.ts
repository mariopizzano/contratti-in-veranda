import { test, expect } from '@playwright/test';
import {
  activePlayerNameOnHud,
  clickAndAwaitGameUpdate,
  closeMenu,
  createRoomAsHost,
  eventsOfType,
  expectNoErrors,
  joinRoomViaInvite,
  latestGame,
  openMenu,
  openPlayer,
  startGameFromLobby,
  srOnlyHudText,
  visibleHudText,
  waitForPresentationIdle,
  type PlayerSession,
} from './helpers';

async function dragCanvas(page: import('@playwright/test').Page): Promise<void> {
  const canvas = page.locator('.app-stage canvas').first();
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const cx = box!.x + box!.width / 2;
  const cy = box!.y + box!.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 90, cy + 35, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

test.describe('HUD Fase 2 — risultato dadi ritardato e camera', () => {
  test('il risultato dadi compare solo a coda finita; durante "Azione in corso…" niente totale/espressione/registro visibile né modali; camera Panoramica→Dinamica→Libera e drag', async ({
    browser,
  }) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, { startingCash: 1500, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);
      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);

      // ------------------------------ Camera ------------------------------
      const cameraBtn = alice.page.locator('.hud-actions button[aria-label^="Camera:"]');
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Panoramica/);
      await expect(cameraBtn).toHaveAccessibleName(/^Camera: Panoramica/);
      await expect(alice.page.locator('.app-stage canvas')).toHaveCount(1);
      await expect(alice.page.locator('.app-stage canvas')).toBeVisible();

      await cameraBtn.click();
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Dinamica/);
      await expect(cameraBtn).toHaveAccessibleName(/^Camera: Dinamica/);
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      await cameraBtn.click();
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Libera/);
      await expect(cameraBtn).toHaveAccessibleName(/^Camera: Libera/);
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      await cameraBtn.click();
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Panoramica/);
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      // In Libera il drag sul canvas non genera errori e resta in Libera.
      await cameraBtn.click(); // Dinamica
      await cameraBtn.click(); // Libera
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Libera/);
      await dragCanvas(alice.page);
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Libera/);
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      // Da Panoramica il primo drag passa a Libera senza errori (dopo il tween di rifit ~600ms).
      await cameraBtn.click(); // Libera -> Panoramica
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Panoramica/);
      await alice.page.waitForTimeout(800);
      await dragCanvas(alice.page);
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Libera/);
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();
      // Torna a Panoramica per il resto del test.
      await cameraBtn.click();
      await expect(cameraBtn).toHaveAttribute('aria-label', /^Camera: Panoramica/);

      // ------------------------- Risultato dadi ritardato -------------------------
      const activeName = await activePlayerNameOnHud(alice.page);
      const active: PlayerSession = activeName === 'Alice' ? alice : bob;
      const logs = [alice.socket, bob.socket];
      await waitForPresentationIdle(active.page);
      const seqBefore = latestGame(logs)!.seq;
      const rollBtn = active.page.locator('.hud-dock-wrap button.dock-primary');
      await expect(rollBtn).toBeVisible();
      await expect(rollBtn).toContainText(/Lancia i dadi|Tira per il doppio/);

      await rollBtn.click();
      const busyBar = active.page.locator('.hud-dock-wrap .action-dock--busy');
      await expect(busyBar).toBeVisible({ timeout: 5_000 });
      await expect(busyBar).toContainText('Azione in corso…');

      // Subito (dadi ancora in volo): nessun risultato né in HUD visibile né nella live region.
      await expect(active.page.locator('.roll-summary')).toHaveCount(0);
      const earlyVisible = await visibleHudText(active.page);
      expect(earlyVisible).not.toMatch(/totale/i);
      expect(earlyVisible).not.toMatch(/\d\s*\+\s*\d\s*=\s*\d/);
      await expect(active.page.locator('[role="dialog"]')).toHaveCount(0);
      const earlySr = await srOnlyHudText(active.page);
      expect(earlySr, 'nessun risultato annunciato prima che i dadi si fermino').not.toMatch(
        /\d\s*\+\s*\d\s*=\s*\d/,
      );
      expect(earlySr).not.toMatch(/lancia i dadi/i);

      // Per tutta la durata di "Azione in corso…": nessun totale, nessuna espressione,
      // nessun pulsante nella dock, nessuna voce di registro visibile e nessuna modale.
      let sawBusy = false;
      let samples = 0;
      const deadline = Date.now() + 25_000;
      for (;;) {
        const snap = await active.page.evaluate(() => {
          const parts = Array.from(
            document.querySelectorAll('.ui-hud > .hud-top, .ui-hud > .hud-dock-wrap, .ui-hud > .hud-feedback'),
          );
          const visible = parts
            .map((el) => (el as HTMLElement).innerText || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          const dock = document.querySelector('.hud-dock-wrap');
          return {
            busy: visible.includes('Azione in corso'),
            rollSummary: document.querySelectorAll('.roll-summary').length,
            dialogs: document.querySelectorAll('[role="dialog"]').length,
            visibleText: visible,
            dockButtons: dock ? dock.querySelectorAll('button').length : -1,
            menuVisible: !!document.querySelector('.menu-screen'),
          };
        });
        if (snap.busy) {
          sawBusy = true;
          samples += 1;
          expect(snap.rollSummary, 'RollSummary non deve comparire durante Azione in corso').toBe(0);
          expect(snap.visibleText, 'nessun "Totale" durante Azione in corso').not.toMatch(/totale/i);
          expect(snap.visibleText, 'nessuna espressione dadi durante Azione in corso').not.toMatch(
            /\d\s*\+\s*\d\s*=\s*\d/,
          );
          expect(snap.dialogs, 'nessuna modale di gioco durante Azione in corso').toBe(0);
          expect(snap.dockButtons, 'nessun comando nella barra durante Azione in corso').toBe(0);
          expect(snap.menuVisible, 'nessun registro visibile durante Azione in corso').toBe(false);
          await active.page.waitForTimeout(100);
        } else {
          break;
        }
        if (Date.now() > deadline) throw new Error('Azione in corso non terminata entro il timeout');
      }
      expect(sawBusy, 'barra "Azione in corso…" osservata').toBe(true);
      expect(samples).toBeGreaterThan(0);
      // A coda finita il risultato può già comparire nella dock del turno (awaiting_end_turn) oppure
      // restare nascosto dietro un prompt di fase: l'invariante è che durante il busy non ci fosse.
      expect(await active.page.locator('[role="dialog"]').count()).toBe(0);

      // La voce di registro del tiro esiste nella schermata Menu (Ultime azioni), non nell'HUD.
      await openMenu(active.page);
      await expect(active.page.locator('.menu-log')).toContainText(/lancia i dadi/i);
      await expect(active.page.locator('.menu-log')).toContainText(/\d+\s*\+\s*\d+\s*=\s*\d+/);
      await closeMenu(active.page);

      // Risolve eventuali prompt (acquisto/carta/debito) per arrivare alla barra con RollSummary.
      for (let round = 0; round < 6; round++) {
        await waitForPresentationIdle(active.page);
        const purchaseBar = active.page.locator('.hud-dock-wrap .phase-bar--purchase');
        const cardBar = active.page.locator('.hud-dock-wrap .phase-bar--card');
        const debtBar = active.page.locator('.hud-dock-wrap .phase-bar--debt');
        if (await purchaseBar.isVisible().catch(() => false)) {
          const decline = purchaseBar.getByRole('button', { name: /^Rifiuta/ });
          await clickAndAwaitGameUpdate(active.page, decline, logs, 25_000);
        } else if (await cardBar.isVisible().catch(() => false)) {
          const cont = cardBar.getByRole('button', { name: /Ho letto, continua/ });
          await clickAndAwaitGameUpdate(active.page, cont, logs, 25_000);
        } else if (await debtBar.isVisible().catch(() => false)) {
          const pay = debtBar.getByRole('button', { name: /^Paga €/ });
          if (await pay.isEnabled().catch(() => false)) {
            await clickAndAwaitGameUpdate(active.page, pay, logs, 25_000);
          } else {
            break;
          }
        } else {
          break;
        }
      }
      await waitForPresentationIdle(active.page);

      // A coda finita il risultato compare, coerente con l'evento DiceRolled.
      const rollEvent = eventsOfType(logs, 'DiceRolled').find((e) => e.seq > seqBefore);
      expect(rollEvent, 'evento DiceRolled').toBeTruthy();
      const [d1, d2] = rollEvent!.dice;
      const total = rollEvent!.total;
      expect(total).toBe(d1 + d2);

      const summary = active.page.locator('.hud-dock-wrap .roll-summary');
      await expect(summary).toBeVisible({ timeout: 15_000 });
      const expectedLabel = `Risultato dei dadi: ${d1} più ${d2}, totale ${total}${rollEvent!.doubles ? ', doppio' : ''}`;
      await expect(summary).toHaveAttribute('aria-label', expectedLabel);
      const summaryText = ((await summary.innerText()) || '').replace(/\s+/g, '');
      expect(summaryText).toContain(`${d1}+${d2}=${total}`);
      const exprText = ((await summary.locator('.roll-summary__expr').innerText()) || '').replace(/\s+/g, '');
      expect(exprText).toBe(`${d1}+${d2}=${total}`);
      if (rollEvent!.doubles) {
        await expect(summary.locator('.roll-summary__badge')).toHaveText('Doppio');
      } else {
        await expect(summary.locator('.roll-summary__badge')).toHaveCount(0);
      }
      await expect(active.page.locator('[role="dialog"]')).toHaveCount(0);

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
