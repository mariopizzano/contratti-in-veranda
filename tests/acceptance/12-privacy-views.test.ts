import { describe, expect, it } from 'vitest';
import { filterEventsForViewer, viewFor } from '@monopoly/game-engine';
import type { GameEvent, GameState, GameView } from '@monopoly/protocol';
import {
  CARD,
  assertCleanView,
  cashOf,
  clone,
  err,
  eventTypes,
  fixtureTheme,
  hasKeyDeep,
  ok,
  own,
  patchState,
  placeOn,
  putCardOnTop,
  roll,
  setCash,
  startGame,
} from './helpers';

function base(players = 3, seed = 'privacy'): GameState {
  const { state } = startGame({ players, seed });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

function cardOf(cardId: string) {
  const all = [...fixtureTheme.cards.chance, ...fixtureTheme.cards.community];
  return all.find((c) => c.id === cardId)!;
}

const VIEWERS = ['p1', 'p2', 'p3', null] as const;

describe('Privacy e viste', () => {
  it('viewFor non espone mai decks, rngState, resume, debtQueue, nextTradeSeq e non muta lo stato', () => {
    const state = base(3);
    const snapshot = clone(state);

    for (const viewer of VIEWERS) {
      const view = viewFor(state, viewer);
      assertCleanView(view);
      for (const key of ['decks', 'rngState', 'resume', 'debtQueue', 'nextTradeSeq']) {
        expect(hasKeyDeep(view, key), `chiave ${key} nella vista di ${String(viewer)}`).toBe(false);
        expect(Object.prototype.hasOwnProperty.call(view, key)).toBe(false);
      }
      const json = JSON.stringify(view);
      expect(json).not.toContain('rngState');
      expect(json).not.toContain('"decks"');
      expect(json).not.toContain('debtQueue');
      expect(json).not.toContain('nextTradeSeq');
      expect(json).not.toContain('"resume"');
    }
    expect(state).toEqual(snapshot);
  });

  it('viewFor rispecchia i campi pubblici dello stato (giocatori, proprietà, offerte, scambi, debiti, piatto, scorte, seq)', () => {
    let g = base(3);
    g = own(g, 'p1', [6, 8, 9]);
    g = setCash(g, 'p1', 1234);
    // Proposta di scambio pendente.
    g = ok(g, 'p1', {
      type: 'PROPOSE_TRADE',
      toPlayerId: 'p2',
      give: { cash: 100, propertyIds: [6], jailCards: 0 },
      receive: { cash: 10, propertyIds: [], jailCards: 0 },
    }).state;

    const fields: Array<keyof GameView> = [
      'gameId',
      'themeId',
      'options',
      'players',
      'properties',
      'phase',
      'activePlayerId',
      'turnNumber',
      'doublesCount',
      'lastRoll',
      'rollAgain',
      'pendingPurchase',
      'auction',
      'pendingCard',
      'debt',
      'trades',
      'pot',
      'buildings',
      'winnerId',
      'seq',
    ];
    for (const viewer of VIEWERS) {
      const view = viewFor(g, viewer);
      assertCleanView(view);
      for (const field of fields) {
        expect(view[field], `campo ${field} per ${String(viewer)}`).toEqual(
          (g as unknown as Record<string, unknown>)[field],
        );
      }
      expect(view.trades).toHaveLength(1);
    }
  });

  it('pendingCard: contenuto completo visibile a chi pesca, agli altri giocatori e allo spettatore', () => {
    const card = cardOf(CARD.chance.collect50);
    let g = putCardOnTop(base(3), CARD.chance.collect50);
    g = placeOn(g, 'p1', 0);
    const rolled = roll(g, [3, 4]); // 0 -> 7 (Probabilità), p1 pesca
    const state = rolled.state;
    expect(state.phase).toBe('pending_card');
    expect(state.pendingCard).toEqual({
      playerId: 'p1',
      deck: 'chance',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });

    for (const viewer of VIEWERS) {
      const view = viewFor(state, viewer);
      assertCleanView(view);
      expect(view.pendingCard, `pendingCard per ${String(viewer)}`).toEqual({
        playerId: 'p1',
        deck: 'chance',
        cardId: card.id,
        text: card.text,
        effect: card.effect,
      });
      expect(view.phase).toBe('pending_card');
      expect(view.seq).toBe(state.seq);
      const json = JSON.stringify(view);
      expect(json, `cardId per ${String(viewer)}`).toContain(card.id);
      expect(json, `text per ${String(viewer)}`).toContain(card.text);
    }
  });

  it('filterEventsForViewer restituisce una copia con tutti gli eventi, CardRevealed incluso, e non muta l’input', () => {
    const card = cardOf(CARD.chance.collect50);
    let g = putCardOnTop(base(3), CARD.chance.collect50);
    g = placeOn(g, 'p1', 0);
    const rolled = roll(g, [3, 4]);
    const events = rolled.events;
    expect(eventTypes(events)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    const snapshot = clone(events);

    // Tutti, chi pesca, gli altri e lo spettatore, vedono anche CardRevealed.
    for (const viewer of VIEWERS) {
      const filtered = filterEventsForViewer(events, viewer);
      expect(filtered, `eventi per ${String(viewer)}`).toEqual(events);
      expect(filtered, `copia per ${String(viewer)}`).not.toBe(events);
      expect(filtered.some((e) => e.type === 'CardRevealed')).toBe(true);
      expect(JSON.stringify(filtered)).toContain(card.id);
      expect(JSON.stringify(filtered)).toContain(card.text);
    }
    expect(events).toEqual(snapshot);

    // Dopo la risoluzione CardResolved è pubblico e viene lasciato a tutti.
    const resolved = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    const resolvedEvents = resolved.events;
    expect(eventTypes(resolvedEvents)).toEqual(['CardResolved', 'MoneyTransferred']);
    for (const viewer of VIEWERS) {
      const filtered = filterEventsForViewer(resolvedEvents, viewer);
      expect(filtered).toEqual(resolvedEvents);
      expect(filtered).not.toBe(resolvedEvents);
      expect(filtered.some((e) => e.type === 'CardResolved')).toBe(true);
    }
  });

  it('filterEventsForViewer con più CardRevealed: tutti vedono entrambe le carte', () => {
    let g1 = putCardOnTop(base(3, 'privacy-a'), CARD.chance.collect50);
    g1 = placeOn(g1, 'p1', 0);
    const p1Events = roll(g1, [3, 4]).events;

    let g2 = putCardOnTop(base(3, 'privacy-b'), CARD.chance.pay15);
    g2 = patchState(g2, (draft) => {
      draft.activePlayerId = 'p2';
    });
    g2 = placeOn(g2, 'p2', 0);
    const p2Events = roll(g2, [3, 4]).events;

    const mixed: GameEvent[] = [...p1Events, ...p2Events];
    for (const viewer of ['p1', 'p2', 'p3', null] as const) {
      const seen = filterEventsForViewer(mixed, viewer).filter((e) => e.type === 'CardRevealed');
      expect(seen, `CardRevealed per ${String(viewer)}`).toHaveLength(2);
      expect(seen[0]).toMatchObject({ playerId: 'p1', cardId: CARD.chance.collect50 });
      expect(seen[1]).toMatchObject({ playerId: 'p2', cardId: CARD.chance.pay15 });
    }
    // Tutti gli eventi restano per tutti nell'ordine originale.
    for (const viewer of ['p1', 'p2', 'p3', null] as const) {
      expect(filterEventsForViewer(mixed, viewer)).toEqual(mixed);
    }
  });

  it('CardDrawn non contiene cardId/text/effect, mentre vista ed eventi restituiti per tutti mostrano la carta non ancora risolta', () => {
    const card = cardOf(CARD.chance.collect50);
    let g = putCardOnTop(base(3), CARD.chance.collect50);
    g = placeOn(g, 'p1', 0);
    const rolled = roll(g, [3, 4]);
    const state = rolled.state;

    const drawn = rolled.events.find((e) => e.type === 'CardDrawn')!;
    expect(drawn.type).toBe('CardDrawn');
    expect(hasKeyDeep(drawn, 'cardId')).toBe(false);
    expect(hasKeyDeep(drawn, 'text')).toBe(false);
    expect(hasKeyDeep(drawn, 'effect')).toBe(false);
    expect(JSON.stringify(drawn)).not.toContain(card.id);
    expect(JSON.stringify(drawn)).not.toContain(card.text);

    for (const viewer of ['p2', 'p3', null] as const) {
      const filtered = filterEventsForViewer(rolled.events, viewer);
      expect(filtered.some((e) => e.type === 'CardRevealed')).toBe(true);
      expect(JSON.stringify(filtered)).toContain(card.id);
      expect(JSON.stringify(filtered)).toContain(card.text);
      const view = viewFor(state, viewer);
      expect(JSON.stringify(view)).toContain(card.id);
      expect(JSON.stringify(view)).toContain(card.text);
      expect(view.pendingCard?.cardId).toBe(card.id);
      expect(view.pendingCard?.text).toBe(card.text);
      expect(view.pendingCard?.effect).toEqual(card.effect);
    }

    // Per chi pesca, la vista e gli eventi contengono il contenuto.
    expect(JSON.stringify(viewFor(state, 'p1'))).toContain(card.id);
    expect(filterEventsForViewer(rolled.events, 'p1').some((e) => e.type === 'CardRevealed')).toBe(true);
  });

  it('nessuna vista contiene id di carte nei mazzi quando non c’è una pesca in corso', () => {
    const state = base(3);
    const allCardIds = [
      ...fixtureTheme.cards.chance.map((c) => c.id),
      ...fixtureTheme.cards.community.map((c) => c.id),
    ];
    for (const viewer of VIEWERS) {
      const json = JSON.stringify(viewFor(state, viewer));
      for (const id of allCardIds) {
        expect(json, `carta ${id} nella vista di ${String(viewer)}`).not.toContain(id);
      }
    }
  });

  it('debtQueue e resume non compaiono in nessuna vista (coda collectEach, resume payEach, resume jailMove)', () => {
    // 1) Coda collectEach: 4 giocatori, p3 e p4 non solventi.
    let queue = base(4, 'privacy-queue');
    queue = setCash(queue, 'p2', 100);
    queue = setCash(queue, 'p3', 5);
    queue = setCash(queue, 'p4', 8);
    queue = putCardOnTop(placeOn(queue, 'p1', 0), CARD.chance.collectEach10);
    const queueDrawn = roll(queue, [3, 4]);
    const queueDebt = ok(queueDrawn.state, 'p1', { type: 'RESOLVE_CARD' }).state;
    expect(queueDebt.phase).toBe('pending_debt');
    expect(queueDebt.debtQueue?.length).toBe(1);

    // 2) Resume payEach: 3 giocatori, p1 con cash 30.
    let payEach = base(3, 'privacy-payeach');
    payEach = setCash(payEach, 'p1', 30);
    payEach = putCardOnTop(placeOn(payEach, 'p1', 0), CARD.chance.payEach25);
    const payEachDrawn = roll(payEach, [3, 4]);
    const payEachDebt = ok(payEachDrawn.state, 'p1', { type: 'RESOLVE_CARD' }).state;
    expect(payEachDebt.phase).toBe('pending_debt');
    expect(payEachDebt.resume).toEqual({ type: 'payEach', recipients: ['p2', 'p3'], amount: 25 });

    // 3) Resume jailMove: p1 in prigione al terzo tentativo, cash 30.
    let jail = startGame({ players: 2, seed: 'privacy-jail' }).state;
    jail = patchState(jail, (draft) => {
      draft.activePlayerId = 'p1';
      const p1 = draft.players.find((p) => p.id === 'p1')!;
      p1.position = 10;
      p1.inJail = true;
      p1.jailTurns = 2;
      p1.cash = 30;
      draft.phase = 'awaiting_roll';
    });
    const jailDebt = roll(jail, [4, 6]).state;
    expect(jailDebt.phase).toBe('pending_debt');
    expect(jailDebt.resume).toEqual({ type: 'jailMove', total: 10 });

    for (const [label, state, players] of [
      ['collectEach', queueDebt, ['p1', 'p2', 'p3', 'p4']],
      ['payEach', payEachDebt, ['p1', 'p2', 'p3']],
      ['jailMove', jailDebt, ['p1', 'p2']],
    ] as const) {
      for (const viewer of [...players, null]) {
        const view = viewFor(state, viewer);
        assertCleanView(view);
        expect(hasKeyDeep(view, 'debtQueue'), `${label} debtQueue per ${String(viewer)}`).toBe(false);
        expect(hasKeyDeep(view, 'resume'), `${label} resume per ${String(viewer)}`).toBe(false);
        // Il debito corrente è pubblico.
        expect(view.debt).toEqual(state.debt);
        expect(view.phase).toBe('pending_debt');
        expect(view.seq).toBe(state.seq);
      }
    }
  });

  it('seq è monotono, consecutivo sugli eventi e uguale a state.seq in ogni vista (anche dopo errori)', () => {
    let g = base(3, 'privacy-seq');
    g = own(g, 'p1', [6, 8, 9]);
    g = putCardOnTop(g, CARD.chance.collect50);
    g = placeOn(g, 'p1', 0);
    expect(g.seq).toBe(2);

    const seenSeq: number[] = [];
    const checkViews = (state: GameState) => {
      for (const viewer of VIEWERS) {
        const view = viewFor(state, viewer);
        assertCleanView(view);
        expect(view.seq).toBe(state.seq);
      }
      seenSeq.push(state.seq);
    };
    checkViews(g);

    // Un errore non incrementa seq né produce eventi.
    err(g, 'p2', { type: 'ROLL_DICE' }, 'NOT_YOUR_TURN');
    expect(g.seq).toBe(2);

    const r1 = roll(g, [3, 4]); // 0 -> 7, pesca
    expect(r1.events.map((e) => e.seq)).toEqual([3, 4, 5, 6]);
    expect(r1.state.seq).toBe(6);
    checkViews(r1.state);
    // Anche gli eventi restituiti per il viewer mantengono i loro seq originali.
    expect(filterEventsForViewer(r1.events, 'p2').map((e) => e.seq)).toEqual([3, 4, 5, 6]);

    const r2 = ok(r1.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(r2.events.map((e) => e.seq)).toEqual([7, 8]);
    expect(r2.state.seq).toBe(8);
    checkViews(r2.state);

    const r3 = ok(r2.state, 'p1', { type: 'END_TURN' });
    expect(r3.events.map((e) => e.seq)).toEqual([9, 10]);
    expect(r3.state.seq).toBe(10);
    checkViews(r3.state);

    // p2 tira [1,2] da 0 -> 3 (proprietà libera): pending_purchase, poi rifiuta -> asta.
    const r4 = roll(r3.state, [1, 2]);
    expect(r4.state.phase).toBe('pending_purchase');
    expect(r4.state.seq).toBe(r3.state.seq + r4.events.length);
    checkViews(r4.state);

    const r5 = ok(r4.state, 'p2', { type: 'DECLINE_PROPERTY' });
    expect(eventTypes(r5.events)).toEqual(['AuctionStarted']);
    checkViews(r5.state);

    const r6 = ok(r5.state, 'p1', { type: 'PLACE_BID', amount: 10 });
    checkViews(r6.state);
    const r7 = ok(r6.state, 'p2', { type: 'PASS_BID' });
    checkViews(r7.state);
    const r8 = ok(r7.state, 'p3', { type: 'PASS_BID' });
    expect(eventTypes(r8.events)).toEqual(['BidPassed', 'AuctionEnded', 'MoneyTransferred', 'PropertyBought']);
    expect(r8.state.properties[3]!.owner).toBe('p1');
    expect(r8.state.phase).toBe('awaiting_end_turn');
    checkViews(r8.state);

    for (let i = 1; i < seenSeq.length; i++) {
      expect(seenSeq[i]!, `seq ${i}: ${seenSeq[i - 1]} -> ${seenSeq[i]}`).toBeGreaterThan(
        seenSeq[i - 1]!,
      );
    }
    const finalState = r8.state;
    const finalSeq = finalState.seq;
    expect(finalSeq).toBe(seenSeq.at(-1));
    // Ogni evento dell'ultimo comando ha seq consecutivo e l'ultimo coincide con state.seq.
    expect(r8.events.at(-1)!.seq).toBe(finalSeq);
    for (const viewer of VIEWERS) {
      expect(viewFor(finalState, viewer).seq).toBe(finalSeq);
    }
    // Lo stato finale e le viste non mutano i dati dei giocatori.
    expect(cashOf(finalState, 'p1')).toBe(1550 - 10);
  });

  it('viewFor non lancia su stati con fasi e contenuti diversi (pendingPurchase, auction, pendingCard, pendingDebt, game_over)', () => {
    // pending_purchase
    let g = base(3, 'privacy-fasi');
    g = placeOn(g, 'p1', 0);
    const purchase = roll(g, [1, 2]); // 0 -> 3 (proprietà libera)
    expect(purchase.state.phase).toBe('pending_purchase');
    // auction
    const auction = ok(purchase.state, 'p1', { type: 'DECLINE_PROPERTY' }).state;
    expect(auction.phase).toBe('auction');
    // pending_card
    const drawGame = putCardOnTop(base(3, 'privacy-fasi-2'), CARD.chance.collect50);
    const card = roll(placeOn(drawGame, 'p1', 0), [3, 4]).state;
    expect(card.phase).toBe('pending_card');
    // pending_debt
    let debtGame = base(3, 'privacy-fasi-3');
    debtGame = setCash(debtGame, 'p1', 30);
    debtGame = putCardOnTop(placeOn(debtGame, 'p1', 0), CARD.chance.payEach25);
    const debtCard = roll(debtGame, [3, 4]);
    const debt = ok(debtCard.state, 'p1', { type: 'RESOLVE_CARD' }).state;
    expect(debt.phase).toBe('pending_debt');
    // game_over (stato forzato)
    const over = patchState(base(3, 'privacy-over'), (draft) => {
      draft.phase = 'game_over';
      draft.winnerId = 'p2';
    });

    for (const [label, state, viewers] of [
      ['pending_purchase', purchase.state, ['p1', 'p2', 'p3', null]],
      ['auction', auction, ['p1', 'p2', 'p3', null]],
      ['pending_card', card, ['p1', 'p2', 'p3', null]],
      ['pending_debt', debt, ['p1', 'p2', 'p3', null]],
      ['game_over', over, ['p1', 'p2', 'p3', null]],
    ] as const) {
      for (const viewer of viewers) {
        const view = viewFor(state, viewer);
        assertCleanView(view);
        expect(view.phase, label).toBe(state.phase);
        expect(view.seq, label).toBe(state.seq);
      }
    }
  });
});
