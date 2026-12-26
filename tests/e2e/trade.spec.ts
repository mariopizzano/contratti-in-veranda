import { test, expect } from '@playwright/test';
import {
  CLASSIC_PROPERTIES,
  clickAndAwaitGameUpdate,
  createRoomAsHost,
  eventsOfType,
  expectHudToMatch,
  expectNoErrors,
  joinRoomViaInvite,
  latestGame,
  openPlayer,
  openTrade,
  ownedPropertyIndices,
  playGameWithBot,
  playerIdByName,
  startGameFromLobby,
  waitForGame,
  waitForPresentationIdle,
} from './helpers';

test.describe('Scambio fisico 3D (barra TradeBar + bozza + offerte)', () => {
  test('bozza con disclosure DOM e cash, invio proposta, l’altro seleziona e accetta: offerta sparisce e il gioco continua', async ({
    browser,
  }, testInfo) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');

    try {
      const code = await createRoomAsHost(alice, { startingCash: 5000, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);
      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);

      const aliceId = playerIdByName(latestGame([alice.socket])!, 'Alice');
      const bobId = playerIdByName(latestGame([alice.socket])!, 'Bob');
      const botLog: string[] = [];
      const stats = await playGameWithBot([alice, bob], {
        maxActions: 400,
        log: (msg) => botLog.push(msg),
        onPurchase: (info) => (info.canAfford ? 'buy' : 'decline'),
        stopWhen: ({ game, stats: s }) => {
          if (s.gameOver || !game) return s.gameOver;
          if (game.phase !== 'awaiting_roll' && game.phase !== 'awaiting_end_turn') return false;
          return (
            ownedPropertyIndices(game, aliceId).length >= 1 &&
            ownedPropertyIndices(game, bobId).length >= 1
          );
        },
      });

      const setupGame = latestGame([alice.socket, bob.socket])!;
      const aliceProps = ownedPropertyIndices(setupGame, aliceId);
      const bobProps = ownedPropertyIndices(setupGame, bobId);
      if (stats.gameOver || aliceProps.length === 0 || bobProps.length === 0) {
        test.skip(
          true,
          `Setup proprietà non raggiunto: Alice=${aliceProps.length}, Bob=${bobProps.length}, ` +
            `azioni=${stats.botActions}, gameOver=${stats.gameOver}. ${botLog.slice(-6).join(' | ')}`,
        );
        return;
      }

      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);
      const beforeGame = latestGame([alice.socket, bob.socket])!;
      expect(['awaiting_roll', 'awaiting_end_turn']).toContain(beforeGame.phase);
      const giveIndex = aliceProps[0]!;
      const receiveIndex = bobProps[0]!;
      const giveName = CLASSIC_PROPERTIES[giveIndex]?.name;
      const receiveName = CLASSIC_PROPERTIES[receiveIndex]?.name;
      expect(giveName, `nome proprietà ${giveIndex}`).toBeTruthy();
      expect(receiveName, `nome proprietà ${receiveIndex}`).toBeTruthy();

      // --------------------- Alice apre Scambia e compone la bozza ---------------------
      await openTrade(alice.page);
      await expect(alice.page.locator('.trade-bar--offers')).toBeVisible();
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();
      await expect(alice.page.locator('.trade-offers__empty')).toContainText('Nessuna offerta aperta.');
      await expect(alice.page.locator('[role="dialog"]')).toHaveCount(0);

      const bobOpponent = alice.page.locator('.trade-opponent').filter({ hasText: 'Bob' });
      await expect(bobOpponent).toHaveAttribute('aria-label', /Proponi uno scambio a Bob/);
      await bobOpponent.click();

      const draft = alice.page.locator('.trade-bar--draft');
      await expect(draft).toBeVisible();
      await expect(draft.locator('.trade-bar__title')).toContainText('Proposta a Bob');
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      const givePane = draft.locator('.trade-pane--give');
      const receivePane = draft.locator('.trade-pane--receive');
      const giveSummary = givePane.locator('details.trade-picker summary');
      const receiveSummary = receivePane.locator('details.trade-picker summary');
      await expect(giveSummary).toContainText(`Proprietà (0 selezionate di ${aliceProps.length})`);
      await expect(receiveSummary).toContainText(`Proprietà (0 selezionate di ${bobProps.length})`);

      // Controlli cash -50/-10/-1/+1/+10/+50 (scope lato "Dai tu").
      for (const label of [
        'Diminuisci di € 50',
        'Diminuisci di € 10',
        'Diminuisci di € 1',
        'Aumenta di € 1',
        'Aumenta di € 10',
        'Aumenta di € 50',
      ]) {
        await expect(givePane.getByRole('button', { name: label, exact: true })).toBeVisible();
      }
      await givePane.getByRole('button', { name: 'Aumenta di € 50', exact: true }).click();
      await givePane.getByRole('button', { name: 'Aumenta di € 10', exact: true }).click();
      const giveCash = givePane.locator('output[aria-label="Denaro nello scambio"]');
      await expect(giveCash).toHaveText('€ 60');
      await givePane.getByRole('button', { name: 'Diminuisci di € 1', exact: true }).click();
      await expect(giveCash).toHaveText('€ 59');
      await givePane.getByRole('button', { name: 'Aumenta di € 1', exact: true }).click();
      await expect(giveCash).toHaveText('€ 60');

      // Selezione proprietà dal disclosure DOM accessibile.
      await giveSummary.click();
      const givePick = givePane.locator('.trade-pick').filter({ hasText: giveName! });
      await expect(givePick).toHaveCount(1);
      await givePick.click();
      await expect(giveSummary).toContainText(`Proprietà (1 selezionate di ${aliceProps.length})`);
      await expect(givePane.locator('.trade-chips')).toContainText(giveName!);

      await receiveSummary.click();
      const receivePick = receivePane.locator('.trade-pick').filter({ hasText: receiveName! });
      await expect(receivePick).toHaveCount(1);
      await receivePick.click();
      await expect(receiveSummary).toContainText(`Proprietà (1 selezionate di ${bobProps.length})`);
      await expect(receivePane.locator('.trade-chips')).toContainText(receiveName!);

      // Invio proposta.
      const logs = [alice.socket, bob.socket];
      const sendBtn = draft.locator('.trade-bar__foot-actions').getByRole('button', { name: /Invia proposta/ });
      await expect(sendBtn).toBeEnabled();
      await clickAndAwaitGameUpdate(alice.page, sendBtn, logs, 25_000);
      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);
      // Dopo l'invio si torna al gioco (la barra scambio si chiude).
      await expect(alice.page.locator('.trade-bar')).toHaveCount(0);
      await expect(alice.page.locator('.ui-hud')).toBeVisible();

      const proposedGame = latestGame(logs)!;
      expect(proposedGame.trades).toHaveLength(1);
      const offer = proposedGame.trades[0]!;
      expect(offer.fromPlayerId).toBe(aliceId);
      expect(offer.toPlayerId).toBe(bobId);
      expect(offer.give).toMatchObject({ cash: 60, propertyIds: [giveIndex] });
      expect(offer.receive).toMatchObject({ cash: 0, propertyIds: [receiveIndex] });
      expect(eventsOfType(logs, 'TradeProposed').length).toBeGreaterThanOrEqual(1);

      // --------------------- Entrambi vedono l'offerta aperta nella barra ---------------------
      await openTrade(alice.page);
      const aliceOffer = alice.page.locator('.trade-offer');
      await expect(aliceOffer).toHaveCount(1);
      await expect(aliceOffer).toHaveClass(/is-outgoing/);
      await expect(aliceOffer.locator('.tag')).toHaveText('inviata');
      await expect(aliceOffer).toContainText(giveName!);
      await expect(aliceOffer).toContainText('€ 60');
      await expect(aliceOffer).toContainText(receiveName!);
      await expect(aliceOffer.getByRole('button', { name: 'Annulla' })).toBeVisible();
      await expect(aliceOffer.getByRole('button', { name: 'Accetta' })).toHaveCount(0);
      // Selezionando l'offerta si mostra il tavolo 3D (Stage sempre visibile, nessun modale).
      await aliceOffer.locator('.trade-offer__select').click();
      await expect(aliceOffer).toHaveClass(/is-selected/);
      await expect(aliceOffer.locator('.trade-offer__select')).toHaveAttribute('aria-pressed', 'true');
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();
      await expect(alice.page.locator('[role="dialog"]')).toHaveCount(0);

      await openTrade(bob.page);
      const bobOffer = bob.page.locator('.trade-offer');
      await expect(bobOffer).toHaveCount(1);
      await expect(bobOffer).toHaveClass(/is-incoming/);
      await expect(bobOffer.locator('.tag')).toHaveText('in arrivo');
      await expect(bobOffer).toContainText('Alice');
      await expect(bobOffer).toContainText('Bob');
      await expect(bobOffer).toContainText(giveName!);
      await expect(bobOffer).toContainText('€ 60');
      await expect(bobOffer).toContainText(receiveName!);
      const acceptBtn = bobOffer.getByRole('button', { name: 'Accetta' });
      const declineBtn = bobOffer.getByRole('button', { name: 'Rifiuta' });
      await expect(acceptBtn).toBeVisible();
      await expect(declineBtn).toBeVisible();
      await bobOffer.locator('.trade-offer__select').click();
      await expect(bobOffer).toHaveClass(/is-selected/);
      await expect(bobOffer.locator('.trade-offer__select')).toHaveAttribute('aria-pressed', 'true');
      await expect(bob.page.locator('.app-stage canvas').first()).toBeVisible();
      await expect(bob.page.locator('[role="dialog"]')).toHaveCount(0);

      // --------------------- Bob accetta: l'offerta sparisce e lo stato cambia ---------------------
      const seqBeforeAccept = proposedGame.seq;
      await clickAndAwaitGameUpdate(bob.page, acceptBtn, logs, 25_000);
      await waitForPresentationIdle(alice.page);
      await waitForPresentationIdle(bob.page);
      const afterGame = await waitForGame(logs, (g) => g.seq > seqBeforeAccept && g.trades.length === 0, {
        message: 'scambio accettato non riflesso nello stato',
      });
      expect(afterGame.events.some((e) => e.type === 'TradeAccepted')).toBe(true);
      expect(afterGame.game.properties[giveIndex]?.owner).toBe(bobId);
      expect(afterGame.game.properties[receiveIndex]?.owner).toBe(aliceId);
      const aliceBefore = beforeGame.players.find((p) => p.id === aliceId)!;
      const bobBefore = beforeGame.players.find((p) => p.id === bobId)!;
      const aliceAfter = afterGame.game.players.find((p) => p.id === aliceId)!;
      const bobAfter = afterGame.game.players.find((p) => p.id === bobId)!;
      expect(aliceAfter.cash).toBe(aliceBefore.cash - 60);
      expect(bobAfter.cash).toBe(bobBefore.cash + 60);

      // L'offerta sparisce dalle barre di entrambi.
      await expect(alice.page.locator('.trade-offer')).toHaveCount(0);
      await expect(alice.page.locator('.trade-offers__empty')).toContainText('Nessuna offerta aperta.');
      await expect(bob.page.locator('.trade-offer')).toHaveCount(0);
      await expect(bob.page.locator('.trade-offers__empty')).toContainText('Nessuna offerta aperta.');
      await expect(alice.page.locator('.trade-offer.is-selected')).toHaveCount(0);

      // Chiudono la modalità scambio: torna la barra comandi e il gioco prosegue.
      await alice.page.locator('.trade-bar__close').click();
      await bob.page.locator('.trade-bar__close').click();
      await expect(alice.page.locator('.trade-bar')).toHaveCount(0);
      await expect(bob.page.locator('.trade-bar')).toHaveCount(0);
      await expect(alice.page.locator('.ui-hud')).toBeVisible();
      await expect(bob.page.locator('.ui-hud')).toBeVisible();
      await expect(alice.page.locator('.app-stage canvas').first()).toBeVisible();

      const current = latestGame(logs)!;
      const activeSession = current.activePlayerId === aliceId ? alice : bob;
      await waitForPresentationIdle(activeSession.page);
      let nextBtn = activeSession.page.locator('.hud-dock-wrap button.dock-primary');
      if (current.phase === 'awaiting_end_turn') {
        nextBtn = activeSession.page.locator('.hud-dock-wrap').getByRole('button', { name: /^Fine turno$/ });
      }
      await expect(nextBtn).toBeVisible({ timeout: 10_000 });
      await expect(nextBtn).toBeEnabled();
      await clickAndAwaitGameUpdate(activeSession.page, nextBtn, logs, 25_000);
      const continued = await waitForGame(logs, (g) => g.seq > current.seq, {
        message: 'il gioco non è proseguito dopo lo scambio',
      });
      expect(continued.game.seq).toBeGreaterThan(current.seq);
      await expectHudToMatch(activeSession.page, continued.game);
      await expectHudToMatch((activeSession === alice ? bob : alice).page, continued.game);

      testInfo.annotations.push({
        type: 'scambio-3d',
        description: `Scambio accettato: Alice dà ${giveName} + € 60, Bob dà ${receiveName}; offerta rimossa e gioco proseguito.`,
      });

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
