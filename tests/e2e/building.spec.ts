import { test, expect } from '@playwright/test';
import {
  CLASSIC_PROPERTIES,
  closeGallery,
  createRoomAsHost,
  ensureLobbyAdvancedOpen,
  eventsOfType,
  expectHudToMatch,
  expectNoErrors,
  expectLobbyPlayers,
  findIncompleteStreetFor,
  joinRoomViaInvite,
  latestGame,
  latestGameUpdate,
  openGallery,
  openPlayer,
  parseMoney,
  playGameWithBot,
  startGameFromLobby,
  updateCounts,
  waitForNextGameUpdates,
  waitForPresentationIdle,
} from './helpers';

interface StreetTarget {
  playerName: string;
  spaceIndex: number;
  name: string;
  group: number[];
  houseCost: number;
}

test.describe('Costruzione senza monopolio (variante Fase 2)', () => {
  test('con opzione ON: costruisce su una strada senza gruppo completo dalla galleria, casa visibile e saldo ridotto', async ({
    browser,
  }, testInfo) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, {
        startingCash: 5000,
        auction: false,
        buildWithoutMonopoly: true,
      });
      // L'opzione è attiva nella lobby dell'host (dentro details) e nel riepilogo regole dell'ospite.
      await ensureLobbyAdvancedOpen(alice.page);
      await expect(alice.page.locator('#lobby-build-without-monopoly')).toBeVisible();
      await expect(alice.page.locator('#lobby-build-without-monopoly')).toHaveAttribute('aria-checked', 'true');
      await joinRoomViaInvite(bob, code);
      await expectLobbyPlayers(alice.page, ['Alice', 'Bob']);
      const rules = bob.page.locator('.rules-list');
      await expect(rules).toContainText('Costruzione senza monopolio');
      await expect(rules).toContainText('Attiva (variante non ufficiale)');

      await startGameFromLobby(alice, [bob]);
      const first = await latestGame([alice.socket, bob.socket]);
      expect(first?.options.buildWithoutMonopoly).toBe(true);

      let target: StreetTarget | null = null;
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

      const chosen = target as StreetTarget;
      const activeSession = chosen.playerName === 'Alice' ? alice : bob;
      const otherSession = activeSession === alice ? bob : alice;
      const activeId = activeSession === alice
        ? latestGame([alice.socket])!.players.find((p) => p.name === 'Alice')!.id
        : latestGame([bob.socket])!.players.find((p) => p.name === 'Bob')!.id;

      await waitForPresentationIdle(activeSession.page);
      const beforeUpdate = latestGameUpdate([activeSession.socket])!.payload;
      const beforeGame = beforeUpdate.game;
      expect(beforeGame.phase).toBe('awaiting_end_turn');
      expect(beforeGame.activePlayerId).toBe(activeId);
      expect(beforeGame.properties[chosen.spaceIndex]?.owner).toBe(activeId);
      // Verifica che il gruppo NON sia completo per il giocatore.
      expect(chosen.group.every((idx) => beforeGame.properties[idx]?.owner === activeId)).toBe(false);

      await openGallery(activeSession.page);
      const gallery = activeSession.page.locator('.gallery-screen');
      const mySection = gallery.locator('.gallery-section').first();
      const tile = mySection.locator(`.deed-tile[aria-label^="${chosen.name},"]`);
      await expect(tile).toHaveCount(1);
      await expect(gallery.locator('.deed-card__img').first()).toBeVisible();
      await tile.click();

      const detail = gallery.locator('.gallery-detail-view');
      await expect(detail).toBeVisible();
      await expect(detail.locator('#gallery-detail-title')).toHaveText(chosen.name);
      await expect(detail).toContainText('Variante attiva');
      await expect(detail).toContainText('costruzione senza monopolio consentita');

      const buildBtn = detail.locator('.action-card__btn').filter({ hasText: /Costruisci casa/ });
      await expect(buildBtn).toHaveCount(1);
      await expect(buildBtn).toBeEnabled();
      const buildLabel = (await buildBtn.innerText()).replace(/\s+/g, ' ').trim();
      const costMatch = buildLabel.match(/€\s*([\d.]+)/);
      expect(costMatch, `costo non trovato in "${buildLabel}"`).not.toBeNull();
      const houseCost = parseMoney(costMatch![0]);
      expect(houseCost).toBeGreaterThan(0);
      expect(houseCost).toBe(CLASSIC_PROPERTIES[chosen.spaceIndex]?.houseCost);

      // Costruzione: evento, stato, casa visibile in galleria, saldo diminuito.
      const countsBefore = updateCounts([alice.socket, bob.socket]);
      await buildBtn.click();
      await waitForNextGameUpdates([alice.socket, bob.socket], countsBefore, 20_000);
      await waitForPresentationIdle(activeSession.page);

      const afterGame = latestGame([alice.socket, bob.socket])!;
      expect(afterGame.properties[chosen.spaceIndex]?.houses).toBe(1);
      const builtEvents = eventsOfType([alice.socket, bob.socket], 'BuildingBuilt');
      const built = builtEvents[builtEvents.length - 1];
      expect(built, 'evento BuildingBuilt').toBeTruthy();
      if (built && built.type === 'BuildingBuilt') {
        expect(built.playerId).toBe(activeId);
        expect(built.spaceIndex).toBe(chosen.spaceIndex);
        expect(built.level).toBe(1);
      }
      const cashBefore = beforeGame.players.find((p) => p.id === activeId)!.cash;
      const cashAfter = afterGame.players.find((p) => p.id === activeId)!.cash;
      expect(cashAfter, 'saldo diminuito del costo casa').toBe(cashBefore - houseCost);
      expect(afterGame.buildings.houses, 'una casa in meno in banca').toBe(beforeGame.buildings.houses - 1);

      // Il dettaglio live mostra la casa; anche la carta in griglia ha il badge/livello.
      await expect(detail.locator('.gallery-pill').filter({ hasText: '1 casa' })).toBeVisible();
      await expect(detail.locator('.deed-card .deed-pips__slot.is-on')).toHaveCount(1);
      await detail.getByRole('button', { name: 'Chiudi dettaglio' }).click();
      await expect(detail).toHaveCount(0);
      const updatedTile = mySection.locator(`.deed-tile[aria-label^="${chosen.name},"]`);
      await expect(updatedTile).toHaveAttribute('aria-label', /1 casa/);
      await expect(updatedTile.locator('.deed-pips__slot.is-on')).toHaveCount(1);

      // Vista del gruppo: "Uno su ogni strada" pianifica, la conferma invia un comando per edificio.
      await mySection.locator('.gallery-group').filter({ hasText: chosen.name }).locator('[data-build-group]').click();
      const planner = gallery.locator('.build-planner');
      await expect(planner).toBeVisible();
      const confirm = planner.locator('.build-planner__confirm');
      await expect(confirm).toBeDisabled();
      await planner.getByRole('button', { name: 'Uno su ogni strada' }).click();
      const plannedCards = await planner.locator('.build-card.is-planned').evaluateAll((els) =>
        els.map((el) => Number(el.getAttribute('data-build-space'))),
      );
      expect(plannedCards.length).toBeGreaterThan(0);
      await expect(confirm).toContainText(`Costruisci ${plannedCards.length}`);
      await confirm.click();
      await expect(planner.locator('.build-planner__sum')).toContainText('Fatto:', { timeout: 60_000 });
      await waitForPresentationIdle(activeSession.page);
      const finalGame = latestGame([alice.socket, bob.socket])!;
      for (const idx of plannedCards) {
        expect(finalGame.properties[idx]?.houses, `edifici su ${idx}`).toBe(
          (afterGame.properties[idx]?.houses ?? 0) + 1,
        );
      }
      expect(finalGame.players.find((p) => p.id === activeId)!.cash).toBe(
        cashAfter - houseCost * plannedCards.length,
      );
      // Esc chiude prima la vista di costruzione, poi la galleria.
      await activeSession.page.keyboard.press('Escape');
      await expect(planner).toHaveCount(0);
      await expect(gallery).toBeVisible();

      await closeGallery(activeSession.page);
      await expectHudToMatch(activeSession.page, finalGame);
      await expectHudToMatch(otherSession.page, finalGame);

      testInfo.annotations.push({
        type: 'casa-costruita-senza-monopolio',
        description: `${activeSession.name} ha costruito su ${chosen.name} (gruppo ${chosen.group.join(',')}) senza gruppo completo pagando € ${houseCost}.`,
      });

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
