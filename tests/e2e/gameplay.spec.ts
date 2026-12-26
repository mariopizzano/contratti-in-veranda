import { test, expect } from '@playwright/test';
import {
  assertCardObservationsPublic,
  assertPendingCardPublic,
  closeGallery,
  createRoomAsHost,
  eventsOfType,
  expectHudToMatch,
  expectNoErrors,
  joinRoomViaInvite,
  latestGame,
  openGallery,
  openPlayer,
  ownedPropertyIndices,
  playGameWithBot,
  playerIdByName,
  startGameFromLobby,
  waitForGame,
  waitForPresentationIdle,
  type CardObservation,
  type PlayerSession,
} from './helpers';

test.describe('Partita reale via UI "Solo carte"', () => {
  test('bot gioca più turni: acquisto, asta completa, carte, fine turno e galleria carte proprietà', async ({
    browser,
  }) => {
    // Partita reale con bot su due browser: il numero di turni necessari dipende dai dadi
    // (aste/carte), quindi serve margine oltre i 180s globali per evitare timeout casuali.
    test.setTimeout(300_000);
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');
    const acceptedBuys: Array<{ propertyName: string; buyerName: string }> = [];
    const botLog: string[] = [];

    try {
      const code = await createRoomAsHost(alice, { startingCash: 5000 });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);

      const initial = await waitForGame([alice.socket], (g) => g.turnNumber === 1);
      expect(initial.game.themeId).toBe('classic');
      expect(initial.game.phase).toBe('awaiting_roll');
      expect(initial.game.players.map((p) => p.cash)).toEqual([5000, 5000]);

      const stats = await playGameWithBot([alice, bob], {
        maxActions: 450,
        log: (msg) => botLog.push(msg),
        onPurchase: (info) => {
          if (!info.canAfford) return 'decline';
          // Prima offerta acquistabile: compra. Seconda: rifiuta per far partire l'asta.
          if (info.stats.directBuys === 0) {
            acceptedBuys.push({ propertyName: info.propertyName, buyerName: info.buyer.name });
            return 'buy';
          }
          if (info.stats.botDeclines === 0) return 'decline';
          if (info.stats.directBuys < 3) {
            acceptedBuys.push({ propertyName: info.propertyName, buyerName: info.buyer.name });
            return 'buy';
          }
          return 'decline';
        },
        stopWhen: ({ stats: s }) =>
          s.gameOver ||
          (s.directBuys >= 1 &&
            s.auctionsEnded >= 1 &&
            s.cardsResolved >= 1 &&
            s.turnEnded >= 8),
      });

      // -------------------- Copertura dei casi richiesti --------------------
      expect(stats.gameOver, `partita finita prematuramente: ${botLog.join(' | ')}`).toBe(false);
      expect(stats.directBuys, 'acquisti diretti').toBeGreaterThanOrEqual(1);
      expect(stats.auctionsEnded, 'aste concluse').toBeGreaterThanOrEqual(1);
      expect(stats.cardDrawn, 'carte pescate').toBeGreaterThanOrEqual(1);
      expect(stats.cardsResolved, 'carte risolte con "Ho letto, continua"').toBeGreaterThanOrEqual(1);
      expect(stats.turnEnded, 'turni chiusi con Fine turno').toBeGreaterThanOrEqual(8);
      expect(acceptedBuys.length).toBeGreaterThanOrEqual(1);

      // -------------------- Eventi pubblici dai frame WS --------------------
      expect(eventsOfType([alice.socket], 'PropertyBought').some((e) => !e.viaAuction)).toBe(true);
      expect(eventsOfType([alice.socket], 'PropertyBought').some((e) => e.viaAuction)).toBe(true);
      const startedAuctions = eventsOfType([alice.socket], 'AuctionStarted');
      const bids = eventsOfType([alice.socket], 'BidPlaced');
      const passes = eventsOfType([alice.socket], 'BidPassed');
      const endedAuctions = eventsOfType([alice.socket], 'AuctionEnded');
      expect(startedAuctions.length).toBeGreaterThanOrEqual(1);
      expect(bids.length, 'offerte in asta').toBeGreaterThanOrEqual(2);
      expect(passes.length, 'passi in asta').toBeGreaterThanOrEqual(1);
      expect(endedAuctions.length).toBeGreaterThanOrEqual(startedAuctions.length);
      const firstAuction = endedAuctions[0]!;
      expect(firstAuction.winnerId).not.toBeNull();
      expect(firstAuction.amount).toBeGreaterThanOrEqual(10);

      // -------------------- Coerenza saldi su acquisto diretto --------------------
      const hostUpdates = alice.socket.gameUpdates;
      const directBuyIdx = hostUpdates.findIndex(
        (u, i) => i > 0 && u.events.some((e) => e.type === 'PropertyBought' && !e.viaAuction),
      );
      expect(directBuyIdx, 'update con acquisto diretto').toBeGreaterThan(0);
      const directBuyPayload = hostUpdates[directBuyIdx]!;
      const directBuyEvent = directBuyPayload.events.find(
        (e) => e.type === 'PropertyBought' && !e.viaAuction,
      );
      if (!directBuyEvent || directBuyEvent.type !== 'PropertyBought') throw new Error('evento mancante');
      const beforeBuy = hostUpdates[directBuyIdx - 1]!.game;
      const afterBuy = directBuyPayload.game;
      const buyerBefore = beforeBuy.players.find((p) => p.id === directBuyEvent.playerId)!;
      const buyerAfter = afterBuy.players.find((p) => p.id === directBuyEvent.playerId)!;
      expect(buyerAfter.cash, 'cash dopo acquisto = cash prima - prezzo').toBe(
        buyerBefore.cash - directBuyEvent.price,
      );
      expect(beforeBuy.properties[directBuyEvent.spaceIndex]!.owner).toBeNull();
      expect(afterBuy.properties[directBuyEvent.spaceIndex]!.owner).toBe(directBuyEvent.playerId);
      expect(directBuyEvent.price).toBeGreaterThan(0);
      expect(
        directBuyPayload.events.some(
          (e) =>
            e.type === 'MoneyTransferred' &&
            e.from === directBuyEvent.playerId &&
            e.to === 'bank' &&
            e.amount === directBuyEvent.price &&
            e.reason === 'purchase',
        ),
      ).toBe(true);

      // -------------------- Coerenza saldi su asta vinta --------------------
      const auctionWinIdx = hostUpdates.findIndex((u) =>
        u.events.some((e) => e.type === 'AuctionEnded' && e.winnerId !== null),
      );
      expect(auctionWinIdx).toBeGreaterThan(0);
      const auctionPayload = hostUpdates[auctionWinIdx]!;
      const auctionEnd = auctionPayload.events.find(
        (e) => e.type === 'AuctionEnded' && e.winnerId !== null,
      );
      const auctionBuy = auctionPayload.events.find(
        (e) => e.type === 'PropertyBought' && e.viaAuction,
      );
      if (!auctionEnd || auctionEnd.type !== 'AuctionEnded' || !auctionBuy || auctionBuy.type !== 'PropertyBought') {
        throw new Error('eventi asta mancanti');
      }
      const beforeAuction = hostUpdates[auctionWinIdx - 1]!.game;
      const afterAuction = auctionPayload.game;
      const winnerBefore = beforeAuction.players.find((p) => p.id === auctionEnd.winnerId)!;
      const winnerAfter = afterAuction.players.find((p) => p.id === auctionEnd.winnerId)!;
      expect(winnerAfter.cash, 'cash vincitore asta = cash prima - offerta').toBe(
        winnerBefore.cash - auctionEnd.amount,
      );
      expect(beforeAuction.properties[auctionEnd.spaceIndex]!.owner).toBeNull();
      expect(afterAuction.properties[auctionEnd.spaceIndex]!.owner).toBe(auctionEnd.winnerId);
      expect(auctionBuy.price).toBe(auctionEnd.amount);
      expect(
        auctionPayload.events.some(
          (e) =>
            e.type === 'MoneyTransferred' &&
            e.from === auctionEnd.winnerId &&
            e.to === 'bank' &&
            e.amount === auctionEnd.amount &&
            e.reason === 'auction',
        ),
      ).toBe(true);

      // -------------------- Turni e HUD aggiornati --------------------
      const turnEndedEvents = eventsOfType([alice.socket], 'TurnEnded');
      expect(turnEndedEvents.length).toBeGreaterThanOrEqual(8);
      for (let i = 1; i < turnEndedEvents.length; i++) {
        expect(turnEndedEvents[i]!.seq).toBeGreaterThan(turnEndedEvents[i - 1]!.seq);
      }
      const latest = latestGame([alice.socket, bob.socket])!;
      expect(latest.turnNumber).toBeGreaterThanOrEqual(9);
      expect(latest.players.map((p) => p.bankrupt)).toEqual([false, false]);
      await expectHudToMatch(alice.page, latest);
      await expectHudToMatch(bob.page, latest);

      // -------------------- Galleria "Le mie proprietà" a carte --------------------
      const firstBuy = acceptedBuys[0]!;
      const buyerSession: PlayerSession = firstBuy.buyerName === 'Alice' ? alice : bob;
      const otherSession: PlayerSession = buyerSession === alice ? bob : alice;
      const buyerId = playerIdByName(latest, buyerSession.name);
      const ownedFromState = ownedPropertyIndices(latest, buyerId);
      expect(ownedFromState.length, 'il compratore possiede almeno una proprietà').toBeGreaterThanOrEqual(1);
      const ownedPropertyName = firstBuy.propertyName;

      await waitForPresentationIdle(buyerSession.page);
      await openGallery(buyerSession.page);
      const gallery = buyerSession.page.locator('.gallery-screen');
      await expect(gallery).toBeVisible();
      await expect(gallery.locator('#gallery-title')).toHaveText('Le mie proprietà');
      await expect(gallery).toContainText(/PATRIMONIO\s*·\s*CONTRATTI/);
      await expect(gallery).toContainText('Gli altri giocatori');
      await expect(gallery.locator('.prop-item')).toHaveCount(0); // niente vecchia lista

      const mySection = gallery.locator('.gallery-section').first();
      const myTiles = mySection.locator('.deed-tile');
      await expect(myTiles).toHaveCount(ownedFromState.length);
      const boughtTile = mySection.locator(`.deed-tile[aria-label^="${ownedPropertyName},"]`);
      await expect(boughtTile).toHaveCount(1);

      // Le carte sono immagini contratto reali (theme-art), non solo testo/lista.
      const cardImages = mySection.locator('.deed-card__img');
      expect(await cardImages.count()).toBeGreaterThanOrEqual(1);
      const imgSrc = await cardImages.first().getAttribute('src');
      expect(imgSrc, 'immagine contratto da theme-art').toMatch(/^data:image\/png;base64,/);
      expect(await cardImages.first().evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);

      // Dettaglio carta con pulsanti azione.
      await boughtTile.click();
      const detail = gallery.locator('.gallery-detail-view');
      await expect(detail).toBeVisible();
      await expect(detail.locator('#gallery-detail-title')).toHaveText(ownedPropertyName);
      const actionButtons = detail.locator('.action-card__btn');
      await expect(actionButtons).toHaveCount(4);
      await expect(actionButtons.nth(0)).toContainText(/Costruisci (casa|albergo)/);
      await expect(actionButtons.nth(1)).toContainText('Vendi edificio');
      await expect(actionButtons.nth(2)).toContainText('Ipoteca proprietà');
      await expect(actionButtons.nth(3)).toContainText('Riscatta ipoteca');
      await detail.getByRole('button', { name: 'Chiudi dettaglio' }).click();
      await expect(detail).toHaveCount(0);

      await closeGallery(buyerSession.page);

      // Il compratore vede la proprietà anche nel conteggio HUD; l'altro no.
      await expectHudToMatch(buyerSession.page, latest);
      await expectHudToMatch(otherSession.page, latest);

      // -------------------- Carte risolte --------------------
      expect(eventsOfType([alice.socket], 'CardDrawn').length).toBeGreaterThanOrEqual(1);
      expect(eventsOfType([alice.socket], 'CardResolved').length).toBeGreaterThanOrEqual(1);
      expect(eventsOfType([alice.socket, bob.socket], 'CardRevealed').length).toBeGreaterThanOrEqual(1);

      // Nessun errore tecnico durante tutta la partita.
      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });

  test('carte pubbliche e lettura 3D: CardRevealed a tutti, "Ho letto, continua" solo a chi pesca, "sta leggendo…" agli altri, testo in 3D e sr-only', async ({
    browser,
  }) => {
    const alice = await openPlayer(browser, 'Alice');
    const bob = await openPlayer(browser, 'Bob');
    const observations: CardObservation[] = [];
    const botLog: string[] = [];

    try {
      const code = await createRoomAsHost(alice, { startingCash: 5000, auction: false });
      await joinRoomViaInvite(bob, code);
      await startGameFromLobby(alice, [bob]);

      const stats = await playGameWithBot([alice, bob], {
        maxActions: 500,
        log: (msg) => botLog.push(msg),
        // Nessun acquisto: si resta su rendite zero e il gioco prosegue finché non esce una carta.
        onPurchase: () => 'decline',
        onCardPending: async (info) => {
          await assertPendingCardPublic(info, observations);
        },
        stopWhen: ({ stats: s }) =>
          s.gameOver || (s.cardDrawn >= 1 && s.cardsResolved >= 1 && s.turnEnded >= 6),
      });

      expect(stats.gameOver, `partita finita prima di pescare: ${botLog.join(' | ')}`).toBe(false);
      expect(stats.cardDrawn, 'almeno una carta pescata').toBeGreaterThanOrEqual(1);
      expect(stats.cardsResolved, 'almeno una carta risolta').toBeGreaterThanOrEqual(1);
      expect(stats.turnEnded, 'turni giocati').toBeGreaterThanOrEqual(6);
      expect(observations.length, 'osservazioni di pesca').toBeGreaterThanOrEqual(1);

      // Verifica completa su tutti i frame registrati.
      assertCardObservationsPublic(observations);

      // In tutte le viste della partita la carta pendente è leggibile, chiunque l'abbia pescata.
      for (const session of [alice, bob]) {
        const pending = session.socket.gameUpdates.filter((u) => u.game.phase === 'pending_card');
        expect(pending.length, `viste con carta per ${session.name}`).toBeGreaterThan(0);
        expect(pending.every((u) => Boolean(u.game.pendingCard?.cardId && u.game.pendingCard.text))).toBe(true);
      }

      // I frame WS sono stati effettivamente catturati per entrambi.
      expect(alice.socket.frames.length).toBeGreaterThan(3);
      expect(bob.socket.frames.length).toBeGreaterThan(3);

      // Dopo la conferma il gioco è proseguito: nessuna modale, HUD coerente.
      const latest = latestGame([alice.socket, bob.socket])!;
      expect(latest.phase).not.toBe('pending_card');
      await expect(alice.page.locator('[role="dialog"]')).toHaveCount(0);
      await expect(bob.page.locator('[role="dialog"]')).toHaveCount(0);
      await expectHudToMatch(alice.page, latest);
      await expectHudToMatch(bob.page, latest);

      expectNoErrors(alice.diagnostics, bob.diagnostics);
    } finally {
      await bob.close();
      await alice.close();
    }
  });
});
