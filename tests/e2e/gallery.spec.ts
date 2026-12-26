import { test, expect } from '@playwright/test';
import {
  closeGallery,
  createRoomAsHost,
  expectNoErrors,
  findIncompleteStreetFor,
  joinRoomViaInvite,
  latestGame,
  openGallery,
  openPlayer,
  playGameWithBot,
  startGameFromLobby,
  waitForPresentationIdle,
} from './helpers';

interface Target {
  playerName: string;
  spaceIndex: number;
  name: string;
  group: number[];
  houseCost: number;
}

test.describe('Galleria "Le mie proprietà" a carte (opzione OFF)', () => {
  test('dopo un acquisto mostra carte contratto con immagini, dettaglio con azioni e messaggio di gruppo incompleto', async ({
    browser,
  }, testInfo) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, { startingCash: 5000, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);

      let target: Target | null = null;
      const botLog: string[] = [];
      const stats = await playGameWithBot([alice, bob], {
        maxActions: 400,
        log: (msg) => botLog.push(msg),
        onPurchase: (info) => (info.canAfford ? 'buy' : 'decline'),
        stopWhen: ({ game, stats: s }) => {
          if (s.gameOver || !game) return s.gameOver;
          if (game.phase !== 'awaiting_end_turn') return false;
          const active = game.players.find((p) => p.id === game.activePlayerId);
          if (!active || active.bankrupt) return false;
          const street = findIncompleteStreetFor(game, active.id);
          if (!street) return false;
          target = { playerName: active.name, ...street };
          return true;
        },
      });

      if (!target || stats.gameOver) {
        test.skip(
          true,
          `Nessuna strada in gruppo incompleto per il giocatore attivo entro ${stats.botActions} azioni ` +
            `(turni: ${stats.turnEnded}, acquisti: ${stats.purchases}, gameOver: ${stats.gameOver}). ` +
            botLog.slice(-6).join(' | '),
        );
        return;
      }

      const chosen = target as Target;
      const activeSession = chosen.playerName === 'Alice' ? alice : bob;
      await waitForPresentationIdle(activeSession.page);
      const game = latestGame([alice.socket, bob.socket])!;
      expect(game.options.buildWithoutMonopoly).toBe(false);

      await openGallery(activeSession.page);
      const gallery = activeSession.page.locator('.gallery-screen');
      await expect(gallery).toBeVisible();
      await expect(gallery.locator('#gallery-title')).toHaveText('Le mie proprietà');
      await expect(gallery).toContainText(/PATRIMONIO\s*·\s*CONTRATTI/);
      await expect(gallery).toContainText('Gli altri giocatori');

      const mySection = gallery.locator('.gallery-section').first();
      const tile = mySection.locator(`.deed-tile[aria-label^="${chosen.name},"]`);
      await expect(tile).toHaveCount(1);
      // Carte contratto con immagini theme-art, non una semplice lista.
      const myImages = mySection.locator('.deed-card__img');
      expect(await myImages.count()).toBeGreaterThanOrEqual(1);
      expect(await myImages.first().getAttribute('src')).toMatch(/^data:image\/png;base64,/);
      await expect(tile.locator('.deed-card__img')).toBeVisible();
      await expect(gallery.locator('.prop-item')).toHaveCount(0);

      // Dettaglio carta: azioni presenti, costruzione bloccata perché gruppo incompleto (OFF).
      await tile.click();
      const detail = gallery.locator('.gallery-detail-view');
      await expect(detail).toBeVisible();
      await expect(detail.locator('#gallery-detail-title')).toHaveText(chosen.name);
      const actions = detail.locator('.action-card__btn');
      await expect(actions).toHaveCount(4);
      const buildBtn = actions.filter({ hasText: /Costruisci casa/ });
      await expect(buildBtn).toBeDisabled();
      const reason = detail.locator('.action-card__reason').filter({
        hasText: /Devi possedere tutte le strade del gruppo per costruire/,
      });
      await expect(reason).toBeVisible();
      await expect(detail).toContainText('Per costruire devi possedere tutte le strade del gruppo.');
      await expect(detail).not.toContainText('Variante attiva');
      await expect(actions.filter({ hasText: /Vendi edificio/ })).toBeDisabled();
      await expect(actions.filter({ hasText: /Ipoteca proprietà/ })).toBeEnabled();
      await expect(actions.filter({ hasText: /Riscatta ipoteca/ })).toBeDisabled();

      await detail.getByRole('button', { name: 'Chiudi dettaglio' }).click();
      await expect(detail).toHaveCount(0);
      await closeGallery(activeSession.page);

      // Riapertura e chiusura con Esc.
      await openGallery(activeSession.page);
      await expect(activeSession.page.locator('.gallery-screen')).toBeVisible();
      await activeSession.page.keyboard.press('Escape');
      await expect(activeSession.page.locator('.gallery-screen')).toHaveCount(0);
      await expect(activeSession.page.locator('.ui-hud')).toBeVisible();

      testInfo.annotations.push({
        type: 'galleria-carte',
        description: `Galleria verificata per ${activeSession.name} (${chosen.name}, gruppo incompleto): immagini contratto, dettaglio e blocco costruzione con opzione OFF.`,
      });

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
