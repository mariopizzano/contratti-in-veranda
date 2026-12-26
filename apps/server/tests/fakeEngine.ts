import type {
  GameCommand,
  GameEvent,
  GamePhase,
  GameState,
  GameView,
  PlayerState,
  PropertyState,
  Theme,
} from '@monopoly/protocol';
import type { CommandResult, CreateGameInput, GameEngineApi } from '../src/engine.js';

/**
 * Motore finto per i test del server: implementa il sottoinsieme del contratto
 * necessario a verificare stanze, privacy, timer e fine partita senza dipendere
 * dallo stato di avanzamento del motore reale (A3).
 *
 * Regole deterministiche:
 * - ogni ROLL_DICE fa avanzare di 2 caselle il primo giocatore (dadi [1,1]) e di 3 il secondo (dadi [1,2]),
 *   senza doppi;
 * - casella 2 = carta "Probabilità" (pending_card, testo visibile a tutti);
 * - caselle 3,4,7,8 = proprietà (prezzi 60/60/100/120), atterraggio su libera → pending_purchase;
 * - le altre caselle concludono il turno (awaiting_end_turn);
 * - DECLARE_BANKRUPTCY è consentito all'attivo in qualsiasi fase (scorciatoia di test) e
 *   chiude la partita quando resta un solo giocatore non fallito.
 */

const PRICES: Record<number, number> = { 3: 60, 4: 60, 7: 100, 8: 120 };
const RENT = 20;
const CARD_AMOUNT = 50;

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;
type EventInput = DistributiveOmit<GameEvent, 'seq'>;

function addEvent(state: GameState, events: GameEvent[], event: EventInput): void {
  state.seq += 1;
  events.push({ ...(event as object), seq: state.seq } as GameEvent);
}

function fail(code: string, message: string): CommandResult {
  return { ok: false, code, message };
}

function fakeNetWorth(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;
  let total = player.cash;
  for (const [key, property] of Object.entries(state.properties)) {
    if (property.owner !== playerId) continue;
    total += PRICES[Number(key)] ?? 100;
  }
  return total;
}

function nextAliveAfter(state: GameState, playerId: string): PlayerState {
  const n = state.players.length;
  const start = state.players.findIndex((p) => p.id === playerId);
  for (let step = 1; step <= n; step++) {
    const candidate = state.players[(start + step) % n]!;
    if (!candidate.bankrupt) return candidate;
  }
  return state.players[start]!;
}

export function createFakeEngine(): GameEngineApi {
  function createGame(input: CreateGameInput): { state: GameState; events: GameEvent[] } {
    if (input.players.length < 2 || input.players.length > 8) {
      throw new Error('fake-engine: numero giocatori non valido');
    }
    const state: GameState = {
      gameId: input.gameId,
      themeId: input.options.themeId,
      options: { ...input.options },
      players: input.players.map((p, index) => ({
        id: p.id,
        name: p.name,
        tokenId: p.tokenId,
        color: p.color,
        seat: index,
        cash: input.options.startingCash,
        position: 0,
        inJail: false,
        jailTurns: 0,
        jailCards: { chance: 0, community: 0 },
        bankrupt: false,
      })),
      properties: {},
      phase: 'awaiting_roll',
      activePlayerId: input.players[0]!.id,
      turnNumber: 1,
      doublesCount: 0,
      lastRoll: null,
      rollAgain: false,
      pendingPurchase: null,
      auction: null,
      pendingCard: null,
      debt: null,
      trades: [],
      pot: 0,
      buildings: { houses: 32, hotels: 12 },
      decks: { chance: ['ch-01'], community: ['cc-01'] },
      winnerId: null,
      seq: 0,
      rngState: 12345,
      nextTradeSeq: 1,
      resume: null,
      debtQueue: [],
    };
    const events: GameEvent[] = [];
    addEvent(state, events, {
      type: 'GameStarted',
      playerIds: state.players.map((p) => p.id),
      startingPlayerId: state.activePlayerId,
      themeId: state.themeId,
      options: state.options,
    });
    addEvent(state, events, {
      type: 'TurnStarted',
      playerId: state.activePlayerId,
      turnNumber: 1,
      rollAgain: false,
      inJail: false,
    });
    return { state, events };
  }

  function land(state: GameState, events: GameEvent[], playerId: string, space: number): void {
    const player = state.players.find((p) => p.id === playerId)!;
    if (space === 2) {
      const text = `Carta segreta per ${playerId}: incassa M${CARD_AMOUNT}`;
      const effect = { type: 'collect' as const, amount: CARD_AMOUNT };
      addEvent(state, events, { type: 'CardDrawn', playerId, deck: 'chance' });
      addEvent(state, events, {
        type: 'CardRevealed',
        playerId,
        deck: 'chance',
        cardId: 'ch-01',
        text,
        effect,
      });
      state.pendingCard = { playerId, deck: 'chance', cardId: 'ch-01', text, effect };
      state.phase = 'pending_card';
      return;
    }
    const price = PRICES[space];
    if (price !== undefined) {
      const property = state.properties[space];
      if (!property || property.owner === null) {
        addEvent(state, events, { type: 'PropertyOffered', playerId, spaceIndex: space, price });
        state.pendingPurchase = { spaceIndex: space, playerId, price };
        state.phase = 'pending_purchase';
        return;
      }
      if (property.owner !== playerId) {
        const owner = state.players.find((p) => p.id === property.owner)!;
        addEvent(state, events, {
          type: 'RentCharged',
          payerId: playerId,
          ownerId: owner.id,
          spaceIndex: space,
          amount: RENT,
          fullGroup: false,
        });
        addEvent(state, events, {
          type: 'MoneyTransferred',
          from: playerId,
          to: owner.id,
          amount: RENT,
          reason: 'rent',
          spaceIndex: space,
        });
        player.cash -= RENT;
        owner.cash += RENT;
        state.phase = 'awaiting_end_turn';
        return;
      }
      state.phase = 'awaiting_end_turn';
      return;
    }
    state.phase = 'awaiting_end_turn';
  }

  function finishTurn(state: GameState, events: GameEvent[], playerId: string): void {
    const next = nextAliveAfter(state, playerId);
    addEvent(state, events, { type: 'TurnEnded', playerId, nextPlayerId: next.id });
    state.activePlayerId = next.id;
    state.turnNumber += 1;
    state.lastRoll = null;
    addEvent(state, events, {
      type: 'TurnStarted',
      playerId: next.id,
      turnNumber: state.turnNumber,
      rollAgain: false,
      inJail: false,
    });
    state.phase = 'awaiting_roll';
  }

  function closeAuction(state: GameState, events: GameEvent[]): void {
    const auction = state.auction!;
    const winnerId = auction.highestBidder;
    const amount = auction.highestBid;
    addEvent(state, events, {
      type: 'AuctionEnded',
      spaceIndex: auction.spaceIndex,
      winnerId,
      amount,
    });
    if (winnerId) {
      const winner = state.players.find((p) => p.id === winnerId)!;
      winner.cash -= amount;
      addEvent(state, events, {
        type: 'MoneyTransferred',
        from: winnerId,
        to: 'bank',
        amount,
        reason: 'auction',
        spaceIndex: auction.spaceIndex,
      });
      addEvent(state, events, {
        type: 'PropertyBought',
        playerId: winnerId,
        spaceIndex: auction.spaceIndex,
        price: amount,
        viaAuction: true,
      });
      state.properties[auction.spaceIndex] = { owner: winnerId, houses: 0, mortgaged: false };
    }
    state.auction = null;
    state.phase = 'awaiting_end_turn';
  }

  function applyCommand(
    state: GameState,
    playerId: string,
    command: GameCommand,
    _theme: Theme,
  ): CommandResult {
    if (state.phase === 'game_over') return fail('WRONG_PHASE', 'La partita è terminata.');
    const draft = structuredClone(state);
    const events: GameEvent[] = [];
    const active = draft.players.find((p) => p.id === draft.activePlayerId);

    switch (command.type) {
      case 'ROLL_DICE': {
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        if (draft.phase !== 'awaiting_roll') return fail('WRONG_PHASE', 'Non puoi tirare ora.');
        const from = active.position;
        // Primo giocatore (seat 0): +2 → casella 2 (carta). Secondo (seat 1): +3 → casella 3 (proprietà).
        const step = active.seat === 0 ? 2 : 3;
        const dice: [number, number] = step === 2 ? [1, 1] : [1, 2];
        const to = (from + step) % 40;
        addEvent(draft, events, {
          type: 'DiceRolled',
          playerId,
          dice,
          total: step,
          doubles: false,
          inJail: false,
        });
        addEvent(draft, events, {
          type: 'TokenMoved',
          playerId,
          from,
          to,
          path: Array.from({ length: step }, (_, index) => (from + index + 1) % 40),
          passedGo: from + step >= 40,
          salary: 0,
          reason: 'dice',
        });
        draft.lastRoll = { dice, total: step, doubles: false };
        active.position = to;
        land(draft, events, playerId, to);
        return { ok: true, state: draft, events };
      }
      case 'RESOLVE_CARD': {
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        if (draft.phase !== 'pending_card' || !draft.pendingCard) {
          return fail('NO_PENDING_CARD', 'Nessuna carta da risolvere.');
        }
        const card = draft.pendingCard;
        addEvent(draft, events, {
          type: 'CardResolved',
          playerId: card.playerId,
          deck: card.deck,
          cardId: card.cardId,
          text: card.text,
          effect: card.effect,
        });
        if (card.effect.type === 'collect') {
          active.cash += card.effect.amount;
          addEvent(draft, events, {
            type: 'MoneyTransferred',
            from: 'bank',
            to: playerId,
            amount: card.effect.amount,
            reason: 'card',
          });
        }
        draft.pendingCard = null;
        draft.phase = 'awaiting_end_turn';
        return { ok: true, state: draft, events };
      }
      case 'BUY_PROPERTY': {
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        if (draft.phase !== 'pending_purchase' || !draft.pendingPurchase) {
          return fail('WRONG_PHASE', 'Nessuna proprietà in acquisto.');
        }
        const offer = draft.pendingPurchase;
        if (active.cash < offer.price) return fail('INSUFFICIENT_FUNDS', 'Contanti insufficienti.');
        active.cash -= offer.price;
        addEvent(draft, events, {
          type: 'MoneyTransferred',
          from: playerId,
          to: 'bank',
          amount: offer.price,
          reason: 'purchase',
          spaceIndex: offer.spaceIndex,
        });
        addEvent(draft, events, {
          type: 'PropertyBought',
          playerId,
          spaceIndex: offer.spaceIndex,
          price: offer.price,
          viaAuction: false,
        });
        draft.properties[offer.spaceIndex] = { owner: playerId, houses: 0, mortgaged: false };
        draft.pendingPurchase = null;
        draft.phase = 'awaiting_end_turn';
        return { ok: true, state: draft, events };
      }
      case 'DECLINE_PROPERTY': {
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        if (draft.phase !== 'pending_purchase' || !draft.pendingPurchase) {
          return fail('WRONG_PHASE', 'Nessuna proprietà in acquisto.');
        }
        const offer = draft.pendingPurchase;
        draft.pendingPurchase = null;
        if (draft.options.auction) {
          const bidders = draft.players.filter((p) => !p.bankrupt).map((p) => p.id);
          addEvent(draft, events, {
            type: 'AuctionStarted',
            spaceIndex: offer.spaceIndex,
            minBid: draft.options.auctionStartBid,
            bidders,
          });
          draft.auction = {
            spaceIndex: offer.spaceIndex,
            highestBid: 0,
            highestBidder: null,
            activeBidders: [...bidders],
            passed: [],
            minBid: draft.options.auctionStartBid,
          };
          draft.phase = 'auction';
        } else {
          draft.phase = 'awaiting_end_turn';
        }
        return { ok: true, state: draft, events };
      }
      case 'PLACE_BID': {
        if (draft.phase !== 'auction' || !draft.auction) return fail('WRONG_PHASE', 'Nessuna asta in corso.');
        const auction = draft.auction;
        const bidder = draft.players.find((p) => p.id === playerId);
        if (!bidder || !auction.activeBidders.includes(playerId)) {
          return fail('NOT_ACTIVE_BIDDER', 'Non partecipi all\'asta.');
        }
        if (auction.highestBidder === playerId) return fail('ALREADY_HIGHEST', 'Sei già il miglior offerente.');
        if (!Number.isInteger(command.amount) || command.amount < auction.minBid) {
          return fail('BID_TOO_LOW', 'Offerta troppo bassa.');
        }
        if (command.amount > bidder.cash) return fail('INSUFFICIENT_FUNDS', 'Offerta superiore ai tuoi contanti.');
        auction.highestBid = command.amount;
        auction.highestBidder = playerId;
        auction.minBid = command.amount + draft.options.auctionMinIncrement;
        addEvent(draft, events, {
          type: 'BidPlaced',
          playerId,
          amount: command.amount,
          spaceIndex: auction.spaceIndex,
        });
        if (auction.activeBidders.every((id) => id === playerId)) closeAuction(draft, events);
        return { ok: true, state: draft, events };
      }
      case 'PASS_BID': {
        if (draft.phase !== 'auction' || !draft.auction) return fail('WRONG_PHASE', 'Nessuna asta in corso.');
        const auction = draft.auction;
        if (!auction.activeBidders.includes(playerId)) {
          return fail('NOT_ACTIVE_BIDDER', 'Non partecipi all\'asta.');
        }
        if (auction.highestBidder === playerId) {
          return fail('CANNOT_PASS_AS_HIGHEST', 'Il miglior offerente non può passare.');
        }
        auction.activeBidders = auction.activeBidders.filter((id) => id !== playerId);
        auction.passed.push(playerId);
        addEvent(draft, events, {
          type: 'BidPassed',
          playerId,
          spaceIndex: auction.spaceIndex,
        });
        const onlyHighestLeft =
          auction.highestBidder !== null &&
          auction.activeBidders.length === 1 &&
          auction.activeBidders[0] === auction.highestBidder;
        if (auction.activeBidders.length === 0 || onlyHighestLeft) closeAuction(draft, events);
        return { ok: true, state: draft, events };
      }
      case 'END_TURN': {
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        if (draft.phase !== 'awaiting_end_turn') return fail('WRONG_PHASE', 'Non puoi terminare ora.');
        finishTurn(draft, events, playerId);
        return { ok: true, state: draft, events };
      }
      case 'DECLARE_BANKRUPTCY': {
        // Scorciatoia di test: il motore reale lo consente solo in pending_debt.
        if (!active || active.id !== playerId) return fail('NOT_YOUR_TURN', 'Non è il tuo turno.');
        active.bankrupt = true;
        active.cash = 0;
        draft.pendingPurchase = null;
        draft.auction = null;
        draft.pendingCard = null;
        draft.debt = null;
        addEvent(draft, events, { type: 'Bankrupt', playerId, creditorId: 'bank' });
        const alive = draft.players.filter((p) => !p.bankrupt);
        if (alive.length <= 1) {
          draft.winnerId = alive[0]?.id ?? null;
          draft.phase = 'game_over';
          const standings = draft.players
            .map((p) => ({ playerId: p.id, cash: p.cash, netWorth: fakeNetWorth(draft, p.id) }))
            .sort((a, b) => b.netWorth - a.netWorth);
          addEvent(draft, events, { type: 'GameEnded', winnerId: draft.winnerId!, standings });
        } else {
          finishTurn(draft, events, playerId);
        }
        return { ok: true, state: draft, events };
      }
      default:
        return fail('WRONG_PHASE', 'Comando non supportato dal motore finto.');
    }
  }

  function viewFor(state: GameState, _viewerId: string | null): GameView {
    const properties: Record<number, PropertyState> = {};
    for (const [key, value] of Object.entries(state.properties)) {
      properties[Number(key)] = { ...value };
    }
    const pendingCard = state.pendingCard
      ? {
          playerId: state.pendingCard.playerId,
          deck: state.pendingCard.deck,
          cardId: state.pendingCard.cardId,
          text: state.pendingCard.text,
          effect: structuredClone(state.pendingCard.effect),
        }
      : null;
    return {
      gameId: state.gameId,
      themeId: state.themeId,
      options: { ...state.options },
      players: state.players.map((p) => ({ ...p, jailCards: { ...p.jailCards } })),
      properties,
      phase: state.phase as GamePhase,
      activePlayerId: state.activePlayerId,
      turnNumber: state.turnNumber,
      doublesCount: state.doublesCount,
      lastRoll: state.lastRoll ? { ...state.lastRoll, dice: [...state.lastRoll.dice] } : null,
      rollAgain: state.rollAgain,
      pendingPurchase: state.pendingPurchase ? { ...state.pendingPurchase } : null,
      auction: state.auction
        ? {
            ...state.auction,
            activeBidders: [...state.auction.activeBidders],
            passed: [...state.auction.passed],
          }
        : null,
      pendingCard,
      debt: state.debt ? { ...state.debt } : null,
      trades: structuredClone(state.trades),
      pot: state.pot,
      buildings: { ...state.buildings },
      winnerId: state.winnerId,
      seq: state.seq,
    };
  }

  function filterEventsForViewer(events: GameEvent[], _viewerId: string | null): GameEvent[] {
    return [...events];
  }

  function netWorth(state: GameState, playerId: string, _theme: Theme): number {
    return fakeNetWorth(state, playerId);
  }

  return { createGame, applyCommand, viewFor, filterEventsForViewer, netWorth };
}
